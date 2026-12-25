// Family heroes in the build (docs/FAMILIES.md, The port, step 1): a
// member.json in a building's folder of the world tree is an input; the
// build runs its family on the build's own base and height and draws the
// generated building file as a unique hero's is drawn, near and far.
// Made-up ids, coordinates and members only (tests/fixtures/world-place.mjs).

import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

import { PALETTE } from "../pipeline/lib/look-file.mjs";
import { scanTree } from "../pipeline/lib/world-tree.mjs";
import { housingConfig } from "./fixtures/housing-member.mjs";
import { readTile } from "../pipeline/lib/glb-read.mjs";
import { contentUri, tileAt } from "../pipeline/lib/quad-grid.mjs";
import { PROJECTION, EAST_CELL, squareDir, writeWorldPlace } from "./fixtures/world-place.mjs";
import { temporaryDir } from "./helpers.mjs";
import { pieceTriangles, readTreeTile } from "./reader.mjs";

const run = (args) => new Promise((done) => {
  execFile(process.execPath, [fileURLToPath(new URL("../pipeline/build-slice.mjs", import.meta.url)), ...args], { maxBuffer: 64 * 2 ** 20 }, (error, stdout, stderr) => done({ code: error ? error.code : 0, output: `${stdout}${stderr}` }));
});
const readJson = (path) => JSON.parse(readFileSync(path, "utf8"));
const json = (value) => `${JSON.stringify(value, null, 2)}\n`;
const colourOf = (id) => PALETTE.swatches.find((s) => s.id === id).colour;

// w300 of the fixture's looks: a block from (66, 66) to (84, 80), on the gentle plane, here a
// one-block housing row: e0 its rear, e2 its front, e1 and e3 its ends.
const W300 = (family = { name: "housing", version: 2 }) => ({
  format: "worldkit/member", version: 1,
  key: { map_id: "w300", snapshot: "2026-01-15" },
  family,
  written: { model: "made-up-model", date: "2026-01-20", description: "description of w300, revision 1 (made up)" },
  fit: { outline: { lengths_m: [18, 14, 18, 14], turns_deg: [90, 90, 90, 90], e0_bearing_deg: 90, ev: "measured: the map's outline (made up)" }, members: [], stands_on: "ground" },
  membership: { photos: ["p1"], matches: "a two-storey row under a shallow gable (made up)", differs: "none seen (made up)", reviewed: { model: "made-up-reviewer", date: "2026-01-21" } },
  config: housingConfig({ rear: ["e0"], front: [["e2", "e2"]], ends: ["e3", "e1"] }),
});
const placeWith = (dir, member) => {
  const written = writeWorldPlace(dir, { buildingFile: "drawn", looks: "set", lookFiles: {} });
  const folder = join(squareDir(written.root, EAST_CELL), "buildings", "w300");
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, "member.json"), json(member));
  return { ...written, folder };
};

test("the world tree: a building's folder holds one of building.json, look.json and member.json, and names which", () => {
  const root = join(temporaryDir(), "world");
  const folder = (key, files) => {
    const d = join(squareDir(root, EAST_CELL), "buildings", key);
    mkdirSync(d, { recursive: true });
    for (const f of files) writeFileSync(join(d, f), "{}\n");
  };
  folder("w300", ["member.json"]);
  folder("w310", ["member.json", "look.json"]);
  folder("w320", ["member.json", "building.json"]);
  const scan = scanTree(root);
  assert.deepEqual(scan.buildings.map((b) => [b.key, b.input]), [["w300", "member.json"]]);
  for (const key of ["w310", "w320"]) assert.ok(scan.problems.some((p) => new RegExp(`buildings/${key}: holds .*member\\.json.*: one input a building`, "u").test(p)), scan.problems.join("\n"));
});

test("end to end: a member drawn from its family as a family hero, near and far, in its swatches; counted apart from the unique hero", { timeout: 1_200_000 }, async () => {
  const dir = temporaryDir();
  const { place } = placeWith(join(dir, "member"), W300());
  const out = join(dir, "member", "out");
  const built = await run([place, out, "--grade", `--start=${EAST_CELL}`]);
  assert.equal(built.code, 0, built.output.slice(-4000));
  const todo = readJson(join(out, "todo.json"));
  assert.deepEqual(todo.fidelity.configured, []);
  assert.deepEqual(todo.fidelity.family_hero, ["w300"]);
  assert.deepEqual(todo.fidelity.unique_hero, ["w200"]);
  assert.deepEqual(todo.fidelity.counts, { configured: 0, family_hero: 1, unique_hero: 1, inferred: 2, massing: 4 });
  const entry = todo.building_files.find((f) => f.key === "w300");
  assert.ok(entry, JSON.stringify(todo.building_files.map((f) => f.key)));
  assert.deepEqual(entry.family, { name: "housing", version: 2 });
  assert.deepEqual(entry.membership, { photos: ["p1"], reviewed: { model: "made-up-reviewer", date: "2026-01-21" } });
  assert.deepEqual(entry.listed.map((l) => l.what), ["swatches"], "the swatches left out: the family's defaults, listed");
  assert.match(entry.generated_sha256, /^[0-9a-f]{64}$/u, "the generated building file's hash, to see which members a family change moved");
  assert.ok(entry.triangles.near > 0 && entry.triangles.far > 0, JSON.stringify(entry.triangles));
  for (const swatch of ["painted_smooth.13", "painted_smooth.8"]) assert.ok(entry.colours.near.includes(colourOf(swatch)), `${swatch}: ${JSON.stringify(entry.colours)}`);
  assert.equal(entry.replaces.box, "w300");
  const hero = todo.building_files.find((f) => f.key === "w200");
  assert.ok(hero && !("family" in hero), "the unique hero names no family");
  assert.match(built.output, /member file w300 \(16\/54614\/47331\/buildings\/w300\): drawn by the housing family, version 2/u);
});

test("a member of an unknown family stops the build, naming the file and the families there are", { timeout: 600_000 }, async () => {
  const dir = temporaryDir();
  const { place } = placeWith(join(dir, "unknown"), W300({ name: "terrace", version: 1 }));
  const built = await run([place, join(dir, "unknown", "out"), "--grade", `--start=${EAST_CELL}`]);
  assert.notEqual(built.code, 0);
  assert.match(built.output, /16\/54614\/47331\/buildings\/w300\/member\.json: family\.name: "terrace" is not a family of this harness \(housing, garage-court, screened-row, stair-slab, canted-bays\)/u);
});

test("detached parking ships roof solids and a partitioned parking surface in the member build", { timeout: 600000 }, async () => {
  const dir = temporaryDir(), m = W300();
  m.attachments = [{ kind: "detached_parking", axis: [1,0], offset_m: [3,18], length_m: 12.4, depth_m: 6.3, roof_m: 25.4,
    slope: [0,-0.01], stalls: 4, pavement_m: [0.5,7,1.5], ev: "inferred: p1, surveyed roof, guessed supports" }];
  const { place } = placeWith(join(dir, "parking"), m);
  const out = join(dir, "parking", "out");
  const built = await run([place, out, "--grade", "--start=" + EAST_CELL]);
  assert.equal(built.code, 0, built.output.slice(-2500));
  const entry = readJson(join(out, "todo.json")).building_files.find(f => f.key === "w300");
  assert.equal(entry.parking[0].posts, 6);
  assert.ok(entry.parking[0].triangles > 100);
  const { x, y } = tileAt(18, ...PROJECTION.toLonLat([75, 87]));
  const tile = readTile(readFileSync(join(out, "tiles", contentUri(18, x, y))), { L: 18, x, y });
  for (const suffix of ["lines", "walk", "pad"]) {
    assert.ok(tile.features.some(f => f.key === "area:w300-parking-0-" + suffix), JSON.stringify(tile.features));
  }
  const [L, ox, oy] = entry.owner.split("/").map(Number);
  const owner = readTreeTile(readFileSync(join(out, "tiles", contentUri(L, ox, oy))), { L, x: ox, y: oy, projection: PROJECTION, kinds: ["pieces"] });
  const triangles = pieceTriangles(owner, entry.key);
  assert.equal(triangles.length, entry.triangles.near + entry.parking[0].triangles);
  assert.ok(triangles.some(t => t.points.some(([, y]) => Math.abs(y - 25.4) < 0.01)));
});
