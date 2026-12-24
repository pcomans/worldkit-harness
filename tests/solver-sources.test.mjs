import assert from "node:assert/strict";
import { mkdirSync, renameSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { temporaryDir } from "./helpers.mjs";
import { solverSources } from "../pipeline/lib/solver-sources.mjs";

test("solver dependencies follow imports, reexports, cycles and the wall subprocess", () => {
  const root = temporaryDir();
  function put(name, text = "") {
    mkdirSync(dirname(join(root, name)), { recursive: true });
    writeFileSync(join(root, name), text);
  }
  for (const name of ["assets/materials.json","package-lock.json","node_modules/pkg/index.js",
    "pipeline/build-slice.mjs","tools/lib/point-cloud-fetch.mjs",
    "pipeline/walls/transfer/source.mjs","pipeline/walls/transfer/survey-plan.mjs",
    "pipeline/steps/read-site.mjs","pipeline/steps/read-world.mjs","pipeline/steps/map-layers.mjs",
    "pipeline/steps/fit-mapped-walls.mjs","pipeline/lib/classify.mjs"]) put(name);
  put("pipeline/walls/fit/class.mjs", 'await import(process.env.R + "/pipeline/lib/classify.mjs")');
  put("pipeline/steps/grade-ground.mjs", 'export * from "../lib/roads.mjs"');
  put("pipeline/lib/roads.mjs", 'import "../steps/grade-ground.mjs"');
  put("package.json", "{}");
  const grading = () => solverSources(root, "grading");
  const walls = () => solverSources(root, "walls");
  const g = grading(), w = walls();
  put("pipeline/lib/look-facade.mjs", "// new finish");
  assert.equal(grading().version, g.version);
  assert.equal(walls().version, w.version);
  put("pipeline/lib/classify.mjs", "// changed");
  assert.notEqual(walls().version, w.version);
  assert.equal(grading().version, g.version);
  put("pipeline/lib/roads.mjs", "// changed");
  assert.notEqual(grading().version, g.version);
  assert.throws(g.check, /changed/);
  const edited = grading();
  put("node_modules/pkg/index.js", "// patched dependency");
  assert.throws(edited.check, /changed/);
  assert.notEqual(grading().version, edited.version);
  const beforeLink = grading();
  renameSync(join(root, "node_modules"), join(root, "installed"));
  symlinkSync(join(root, "installed"), join(root, "node_modules"));
  beforeLink.check();
  put("assets/materials.json", "{}");
  assert.throws(beforeLink.check, /changed/);
  put("pipeline/lib/roads.mjs", "await import(path)");
  assert.throws(grading, /roads.mjs/);
  put("pipeline/lib/roads.mjs", 'import "pkg"');
  put("package.json", '{"dependencies":{"pkg":"1"}}');
  put("installed/pkg/package.json", "{}");
  const direct = grading();
  put("pipeline/node_modules/pkg/package.json", "{}");
  assert.throws(direct.check, /shadow/);
});

test("window producers ignore facade edits and bind mesher dependencies", () => {
  const root = temporaryDir();
  function put(name, text = "") {
    mkdirSync(dirname(join(root, name)), { recursive: true });
    writeFileSync(join(root, name), text);
  }
  for (const file of ["package-lock.json","assets/materials.json","pipeline/build-slice.mjs",
    "node_modules/pkg/index.js","pipeline/lib/far-mesh.mjs"]) put(file);
  put("package.json","{}");
  put("pipeline/lib/mesh-window.mjs",'import "./far-mesh.mjs"');
  const version = () => solverSources(root,"window");
  const loaded = version();
  put("pipeline/lib/look-facade.mjs","// facade edit");
  assert.equal(loaded.version,version().version);
  put("pipeline/lib/far-mesh.mjs","// mesher edit");
  assert.notEqual(loaded.version,version().version);
  assert.throws(loaded.check,/changed/);
});

for (const field of ["version","platform","arch"]) {
  test("injected change to " + field + " prevents cross-runtime reuse", t => {
    const groups = ["window","walls","grading"];
    const before = groups.map(group=>solverSources(join(import.meta.dirname,".."),group));
    t.mock.property(process,field,"synthetic-change");
    for (const [i,group] of groups.entries()) {
      assert.notEqual(solverSources(join(import.meta.dirname,".."),group).version,before[i].version);
      assert.throws(before[i].check,/changed/);
    }
  });
}
