#!/usr/bin/env node
// Runs Cesium's 3D Tiles validator (3d-tiles-validator: tileset.json, its
// implicit tiling and subtrees, and each tile's content through the glTF
// validator) and the Khronos glTF validator itself over every GLB of a
// world tree (docs/TILES3D_FORMAT.md, format version 5: the folder holding
// tileset.json, a build's <out>/tiles), and lists every distinct message
// with its severity and count:
//
//   node tools/validate/validate.mjs <world tree> [--report=<file.json>]
//
// Writes nothing into the tree (the 3D Tiles validator's own report goes to
// a temporary folder, removed after). Exit 0 when no validator reports an
// error, 1 otherwise, 2 a wrong command or no tileset.json. Needs `npm ci`
// in tools/validate (docs/VERSIONS.md).

import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const HERE = dirname(fileURLToPath(import.meta.url));
const USAGE = "usage: node tools/validate/validate.mjs <world tree: the folder holding tileset.json> [--report=<file.json>]";
let parsed;
try {
  parsed = parseArgs({ allowPositionals: true, options: { report: { type: "string" } } });
} catch (e) {
  console.error(`${e.message}\n${USAGE}`);
  process.exit(2);
}
const { values: opt, positionals } = parsed;
if (positionals.length !== 1) {
  console.error(USAGE);
  process.exit(2);
}
const tree = resolve(positionals[0]);
const tileset = join(tree, "tileset.json");
if (!existsSync(tileset)) {
  console.error(`${tree}: no tileset.json (give the world tree's folder, a build's <out>/tiles)\n${USAGE}`);
  process.exit(2);
}
const main = join(HERE, "node_modules", "3d-tiles-validator", "build", "main");
if (!existsSync(main) || !existsSync(join(HERE, "node_modules", "gltf-validator"))) {
  console.error(`the validators are not installed in ${HERE}: run npm ci --ignore-scripts && npm rebuild sharp there (docs/VERSIONS.md)`);
  process.exit(1);
}
const { validateBytes } = await import("gltf-validator");

const SEVERITY = ["ERROR", "WARNING", "INFO", "HINT"];
/** A message with its numbers as N, its JSON pointers' indices as * and tile paths as <tile>, so like messages count together. */
const general = (m) => m.replace(/[^ '"]*\.glb/gu, "<tile>").replace(/\/\d+(?=\/|'|$| )/gu, "/*").replace(/\b\d+(\.\d+)?\b/gu, "N");

// The 3D Tiles validator, its report in a temporary folder.
const scratch = mkdtempSync(join(tmpdir(), "worldkit-validate-"));
const reportFile = join(scratch, "validate-3dtiles.json");
try {
  execFileSync(process.execPath, [main, "--tilesetFile", tileset, "--reportFile", reportFile], { stdio: "pipe" });
} catch (e) {
  // It exits non-zero on errors and its report says which; one that wrote
  // no report did not run.
  if (!existsSync(reportFile)) {
    console.error(`the 3D Tiles validator did not run (no report): ${String(e.stderr ?? e.message).trim().split("\n").slice(-12).join("\n")}`);
    rmSync(scratch, { recursive: true, force: true });
    process.exit(1);
  }
}
const r = JSON.parse(readFileSync(reportFile, "utf8"));
rmSync(scratch, { recursive: true, force: true });
const tiles = {};
const contents = new Set();
const leaf = (issue) => {
  if (issue.type?.startsWith("CONTENT_VALIDATION") && issue.path?.endsWith(".glb")) contents.add(issue.path);
  if (issue.causes?.length) {
    for (const c of issue.causes) leaf(c);
    return;
  }
  const key = `${issue.severity} ${issue.type}: ${general(issue.message)}`;
  tiles[key] = (tiles[key] ?? 0) + 1;
};
for (const issue of r.issues ?? []) leaf(issue);

// The glTF validator over every GLB of the tree.
const gltf = {};
let gltfErrors = 0;
const glbs = readdirSync(tree, { recursive: true }).filter((f) => f.endsWith(".glb")).sort();
for (const f of glbs) {
  const res = await validateBytes(new Uint8Array(readFileSync(join(tree, f))), { maxIssues: 0 });
  gltfErrors += res.issues.numErrors;
  for (const m of res.issues.messages) {
    const key = `${SEVERITY[m.severity]} ${m.code}: ${general(m.message)}`;
    gltf[key] = (gltf[key] ?? 0) + 1;
  }
}
const summary = {
  tree,
  // contents_seen: the tile contents the 3D Tiles validator reported on (it
  // reports a content only when the glTF validator has something to say).
  "3d-tiles-validator": { errors: r.numErrors, warnings: r.numWarnings, infos: r.numInfos, contents_seen: contents.size, messages: tiles },
  "gltf-validator": { files: glbs.length, errors: gltfErrors, messages: gltf },
};
console.log(JSON.stringify(summary, null, 1));
if (opt.report) writeFileSync(resolve(opt.report), `${JSON.stringify(summary, null, 1)}\n`);
const errors = r.numErrors + gltfErrors;
console.log(errors === 0 ? "OK: no validator errors" : `FAIL: ${errors} errors`);
process.exit(errors === 0 ? 0 : 1);
