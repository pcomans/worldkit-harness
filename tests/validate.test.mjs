// tools/validate/validate.mjs on a format-v3 world tree (docs/TILES3D_FORMAT.md):
// Cesium's 3d-tiles-validator over tileset.json (its implicit tiling, subtrees
// and tile contents) and the Khronos glTF validator over every tile's GLB.
// Needs `npm ci` in tools/validate; without it the tool refuses, and so does
// this test (a check that did not run is a failure).

import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { temporaryDir } from "./helpers.mjs";

const REPO = fileURLToPath(new URL("..", import.meta.url));
const run = (args) => new Promise((done) => {
  execFile(process.execPath, args, { cwd: REPO, maxBuffer: 64 * 2 ** 20 }, (error, stdout, stderr) => done({ code: error ? error.code : 0, output: `${stdout}${stderr}` }));
});
const glbsIn = (dir) => readdirSync(dir, { recursive: true }).filter((f) => f.endsWith(".glb")).sort();

async function madeUpTree() {
  const tree = join(temporaryDir(), "world");
  const w = await run(["tests/made-up-world-tree.mjs", tree]);
  assert.equal(w.code, 0, w.output.slice(-2000));
  return tree;
}

test("a v3 world tree passes both validators, every GLB read by the glTF validator and the tileset by the 3D Tiles validator", { timeout: 900_000 }, async () => {
  const tree = await madeUpTree();
  const glbs = glbsIn(tree);
  assert.ok(glbs.length > 20, `GLBs: ${glbs.length}`);
  const report = join(temporaryDir(), "report.json");
  const v = await run(["tools/validate/validate.mjs", tree, `--report=${report}`]);
  assert.equal(v.code, 0, v.output.slice(-4000));
  assert.match(v.output, /OK: no validator errors/u);
  const r = JSON.parse(readFileSync(report, "utf8"));
  assert.equal(r["3d-tiles-validator"].errors, 0);
  // The 3D Tiles validator walked the implicit tree to every tile: each
  // content reported on (each uses extensions the glTF validator lists as
  // not validated, so each has an info).
  assert.equal(r["3d-tiles-validator"].contents_seen, glbs.length, JSON.stringify(r["3d-tiles-validator"]));
  assert.equal(r["gltf-validator"].files, glbs.length, "every GLB of the tree read by the glTF validator");
  assert.equal(r["gltf-validator"].errors, 0);
  // Nothing written into the tree.
  assert.deepEqual(readdirSync(tree, { recursive: true }).filter((f) => f.includes("validate")), []);
});

test("a broken GLB in the tree fails, counted by both validators; a folder without tileset.json is refused by name", { timeout: 900_000 }, async () => {
  const tree = await madeUpTree();
  const [first] = glbsIn(tree);
  const file = join(tree, first);
  const bytes = readFileSync(file);
  // The GLB header's declared length one byte short of the file: an invalid GLB.
  bytes.writeUInt32LE(bytes.length - 1, 8);
  writeFileSync(file, bytes);
  const report = join(temporaryDir(), "report.json");
  const v = await run(["tools/validate/validate.mjs", tree, `--report=${report}`]);
  assert.equal(v.code, 1, v.output.slice(-4000));
  assert.match(v.output, /FAIL: \d+ errors/u);
  const r = JSON.parse(readFileSync(report, "utf8"));
  assert.ok(r["gltf-validator"].errors > 0, JSON.stringify(r["gltf-validator"]));
  assert.ok(r["3d-tiles-validator"].errors > 0, JSON.stringify(r["3d-tiles-validator"]));

  rmSync(join(tree, "tileset.json"));
  const none = await run(["tools/validate/validate.mjs", tree]);
  assert.equal(none.code, 2, none.output);
  assert.match(none.output, /tileset\.json/u);
});
