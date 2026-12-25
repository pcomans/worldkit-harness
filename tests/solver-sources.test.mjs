import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, renameSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import test from "node:test";
import { checkout } from "./fixtures/checkout.mjs";
import { temporaryDir } from "./helpers.mjs";
import { solverSources } from "../pipeline/lib/solver-sources.mjs";

test("solver dependencies follow imports, reexports, cycles and the wall subprocess", () => {
  const root = temporaryDir();
  function put(name, text = "") {
    mkdirSync(dirname(join(root, name)), { recursive: true });
    writeFileSync(join(root, name), text);
  }
  for (const name of ["assets/materials.json","package-lock.json","node_modules/pkg/index.js",
    "pipeline/solve-place.mjs","tools/lib/point-cloud-fetch.mjs",
    "pipeline/walls/transfer/source.mjs","pipeline/walls/transfer/survey-plan.mjs",
    "pipeline/steps/read-site.mjs","pipeline/steps/read-world.mjs","pipeline/steps/map-layers.mjs",
    "pipeline/steps/fit-mapped-walls.mjs","pipeline/lib/classify.mjs","pipeline/lib/solution-archive.mjs"]) put(name);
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
  const beforeLink = grading();
  renameSync(join(root, "node_modules"), join(root, "installed"));
  symlinkSync(join(root, "installed"), join(root, "node_modules"));
  assert.equal(grading().version, beforeLink.version);
  put("assets/materials.json", "{}");
  assert.notEqual(grading().version, beforeLink.version);
  put("pipeline/lib/roads.mjs", "await import(path)");
  assert.throws(grading, /roads.mjs/);
  put("pipeline/lib/roads.mjs", 'import "pkg"');
  put("package.json", '{"dependencies":{"pkg":"1"}}');
  put("installed/pkg/package.json", "{}");
  const direct = grading();
  put("installed/pkg/index.js", "// patched dependency");
  assert.notEqual(grading().version, direct.version);
  put("installed/pkg/index.js");
  assert.equal(grading().version, direct.version);
  put("pipeline/node_modules/pkg/package.json", "{}");
  assert.throws(grading, /shadow/);
});

const repository = join(import.meta.dirname, "..");

// A checkout with what a key test does to it.
function editable() {
  const root = checkout();
  const edit = (name) => {
    const [path, bytes] = [join(root, name), readFileSync(join(root, name))];
    writeFileSync(path, name.endsWith("package.json") ? bytes.toString().replace("{", '{"edited":1,') : `${bytes}\n// edited\n`);
    return () => writeFileSync(path, bytes);
  };
  return { root, edit, version: (group) => solverSources(root, group).version };
}

// The files Node itself loads for a module, whatever the key's own reading
// of the imports says.
function loadedFor(root, entries) {
  const child = spawnSync(process.execPath, ["--input-type=module", "-e", `
    import { registerHooks } from "node:module";
    const loaded = [];
    registerHooks({ load(url, context, next) { loaded.push(url); return next(url, context); } });
    for (const entry of ${JSON.stringify(entries.map((name) => pathToFileURL(join(root, name)).href))}) await import(entry);
    console.log(JSON.stringify(loaded));
  `], { cwd: root, encoding: "utf8" });
  assert.equal(child.status, 0, child.stderr);
  const base = pathToFileURL(join(root, "/")).href;
  return JSON.parse(child.stdout.trim().split("\n").at(-1)).filter((url) => url.startsWith(base)).map((url) => decodeURI(url.slice(base.length)));
}

const steps = (...names) => names.map((name) => `pipeline/steps/${name}.mjs`);
for (const [group, entries, least] of [["window", ["pipeline/lib/mesh-inputs.mjs"], 8], ["partition", ["pipeline/lib/cut-band.mjs"], 6], ["section", ["pipeline/lib/way-fit.mjs", "pipeline/lib/road-ground.mjs"], 20], ["grading", steps("read-site", "read-world", "map-layers", "grade-ground"), 60]]) {
  test(`every file Node loads for the ${group} solver is bound by its key`, () => {
    const loaded = loadedFor(repository, entries).filter((name) => !name.endsWith(".json"));
    assert.ok(loaded.length >= least && loaded.some((name) => name.startsWith("node_modules/")), `${loaded.length} files`);
    const bound = new Map(solverSources(repository, group).files);
    assert.deepEqual(loaded.filter((name) => !bound.has(name)), []);
  });
}

test("saved roads, ground and walls outlive edits to the build after them, and none to the steps before", () => {
  const { edit, version } = editable();
  const before = ["grading", "walls"].map(version);
  const changed = (name) => {
    const restore = edit(name);
    const now = ["grading", "walls"].map(version);
    restore();
    return now.map((v, k) => v !== before[k]);
  };
  for (const name of ["pipeline/build-world.mjs", "pipeline/tile-worker.mjs", "pipeline/lib/checkpoints.mjs", "pipeline/lib/grade-gate-areas.mjs", "pipeline/steps/check-roads.mjs", "pipeline/steps/build-decks.mjs"])
    assert.deepEqual(changed(name), [false, false], name);
  assert.deepEqual(changed("pipeline/solve-place.mjs"), [true, false]);
  // What prepares the map for the wall fit: its key holds the result instead.
  for (const name of ["pipeline/lib/decks.mjs", "pipeline/lib/place.mjs", "pipeline/lib/osm.mjs", "pipeline/lib/structures.mjs"])
    assert.deepEqual(changed(name), [true, false], name);
  for (const name of ["pipeline/walls/transfer/survey-plan.mjs", "pipeline/steps/fit-mapped-walls.mjs", "tools/lib/point-cloud-fetch.mjs"])
    assert.equal(changed(name)[1], false, name);
  for (const name of ["pipeline/walls/transfer/observe.py", "pipeline/walls/fit/crest.py", "pipeline/walls/kernels/skin.cpp", "pipeline/walls/fit/class.mjs", "pipeline/lib/barrier-tops.mjs", "pipeline/lib/solution-archive.mjs"])
    assert.equal(changed(name)[1], true, name);
});

test("a saved window outlives edits to the build round it, and none to how it is meshed or stored", () => {
  const { edit, version } = editable();
  const before = version("window");
  const changed = (name) => {
    const restore = edit(name);
    const same = version("window") === before;
    restore();
    return !same;
  };
  for (const name of ["pipeline/build-world.mjs", "pipeline/tile-worker.mjs", "pipeline/lib/mesh-window.mjs", "pipeline/lib/slice.mjs", "pipeline/lib/ground-partition.mjs", "pipeline/lib/solve-cache.mjs",
    "pipeline/lib/place.mjs", "pipeline/lib/look-facade.mjs", "pipeline/lib/way-fit.mjs", "assets/materials.json", "package-lock.json", "package.json", "node_modules/proj4/package.json"])
    assert.equal(changed(name), false, name);
  for (const name of ["pipeline/lib/solution-archive.mjs", "pipeline/lib/far-mesh.mjs", "pipeline/lib/mesh-inputs.mjs", "pipeline/lib/util.mjs",
    "node_modules/robust-predicates/esm/orient2d.js", "node_modules/robust-predicates/package.json"]) assert.equal(changed(name), true, name);
});

test("a saved road section outlives edits to what is placed beside roads, and none to how it is fitted", () => {
  const { edit, version } = editable();
  const before = version("section");
  const changed = (name) => {
    const restore = edit(name);
    const same = version("section") === before;
    restore();
    return !same;
  };
  for (const name of ["street-objects", "tree-models", "building-rules", "roof-shapes", "passages", "deck-profile", "slice", "ground-field", "place"]) assert.equal(changed(`pipeline/lib/${name}.mjs`), false, name);
  for (const name of ["map-layers", "grade-ground", "read-world", "read-site"]) assert.equal(changed(`pipeline/steps/${name}.mjs`), false, name);
  for (const name of ["way-fit", "way-solve", "road-ground", "covered", "classify", "solution-archive"]) assert.equal(changed(`pipeline/lib/${name}.mjs`), true, name);
});

test("the terrain mesher may not reach past a window's key", () => {
  const { root, edit, version } = editable();
  const path = join(root, "pipeline/lib/util.mjs");
  const restore = edit("pipeline/lib/util.mjs");
  writeFileSync(path, `import { readFileSync } from "node:fs";\n${readFileSync(path)}`);
  assert.throws(() => version("window"), /util\.mjs: the terrain mesher must not import node:fs/u);
  restore();
  version("window");
});

test("a dependency of a dependency is bound, wherever Node finds it, and a missing one stops", () => {
  const root = temporaryDir();
  const put = (name, text = "") => {
    mkdirSync(dirname(join(root, name)), { recursive: true });
    writeFileSync(join(root, name), text);
  };
  put("package.json", '{"dependencies":{"outer":"1"}}');
  put("pipeline/lib/mesh-inputs.mjs", 'import "outer"');
  put("pipeline/lib/solution-archive.mjs");
  put("node_modules/outer/package.json", '{"dependencies":{"beside":"1","within":"1"},"optionalDependencies":{"absent":"1"}}');
  put("node_modules/outer/node_modules/within/package.json", "{}");
  put("node_modules/beside/package.json", '{"dependencies":{"deeper":"1"}}');
  put("node_modules/within/package.json", "{}");
  const version = () => solverSources(root, "window").version;
  assert.throws(version, /beside: its dependency deeper is not installed/u);
  put("node_modules/deeper/package.json", "{}");
  let last = version();
  put("node_modules/within/index.js", "// not the one outer loads");
  assert.equal(version(), last);
  for (const name of ["outer/node_modules/within/index.js", "beside/index.js", "deeper/index.js", "absent/package.json"]) {
    put(`node_modules/${name}`, "{}");
    assert.notEqual(version(), last, name);
    last = version();
  }
});

for (const field of ["version","platform","arch"]) {
  test("injected change to " + field + " prevents cross-runtime reuse", t => {
    const groups = ["window","walls","section","grading"];
    const before = groups.map(group=>solverSources(join(import.meta.dirname,".."),group));
    t.mock.property(process,field,"synthetic-change");
    for (const [i,group] of groups.entries()) {
      assert.notEqual(solverSources(join(import.meta.dirname,".."),group).version,before[i].version);
    }
  });
}
