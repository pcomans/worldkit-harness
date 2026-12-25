// The start cell (pipeline/build-slice.mjs): without --start the car starts
// in the middle of the place's cells taken in sorted order, the same order
// whether or not the place has a sea area and whatever order the cells are
// given in; with --start, in the cell given. The build prints one line
// naming the start cell and why, and world.json car_start.cell records it.
//
// A made-up land-only place (no sea area, no water level) on the synthetic
// origin (open ocean), its outline over four cells of one x4 block: SW
// (x 0–213, y 0–278 in plan metres), E east of it, N north of it, NE. A
// street crosses each row, a stretch of it inside every cell. Sorted, the
// cells are SW, E, N, NE (a code reads the row before the column inside a
// block), so the middle is N; taken column by column (west to east, south
// to north inside each) the middle would be E.

import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

import { cellOf, lineLat, lineLon } from "../pipeline/lib/quad-grid.mjs";
import { createProjection } from "../pipeline/lib/projection.mjs";
const ORIGIN={lon:lineLon(16,54614),lat:lineLat(16,47442)};
import { writeTerrain } from "./fixtures/synthetic/terrain.mjs";
import { temporaryDir } from "./helpers.mjs";
import { markMadeUp } from "./fixtures/made-up.mjs";

const BUILD = fileURLToPath(new URL("../pipeline/build-slice.mjs", import.meta.url));
const projection = createProjection(ORIGIN);
const lonLat = (p) => projection.toLonLat(p).map((v) => Number(v.toFixed(7)));
const cellAt = (p) => {
  const [lon, lat] = lonLat(p);
  return cellOf(lat, lon);
};
const CELLS = { SW: cellAt([100, 100]), E: cellAt([300, 100]), N: cellAt([100, 400]), NE: cellAt([300, 400]) };
const STREETS = [
  [[40, 120], [180, 120], [250, 120], [380, 120]],
  [[40, 420], [180, 420], [250, 420], [380, 420]],
];

function writePlace(dir, highway = "residential") {
  mkdirSync(dir, { recursive: true });
  const outline = [[15, 15], [400, 15], [400, 540], [15, 540]].map(lonLat);
  writeFileSync(join(dir, "place.json"), JSON.stringify({
    id: "start-test", display_name: "Synthetic start-cell place", origin: ORIGIN, clip_polygon: outline,
    osm: "place.osm", terrain: "terrain.tif", terrain_grid_m: 2, water_level_m: "none",
  }));
  markMadeUp(dir, "tests/start-cell.test.mjs");
  const nodes = STREETS.flat();
  let id = 0;
  const refs = STREETS.map((street) => street.map(() => (id += 1)));
  writeFileSync(join(dir, "place.osm"), [
    '<?xml version="1.0" encoding="UTF-8"?>',
    "<!-- Synthetic start-cell test place: hand-written, not real map data. -->",
    '<osm version="0.6" generator="hand-written">',
    ...nodes.map((p, k) => {
      const [lon, lat] = lonLat(p);
      return `  <node id="${k + 1}" lat="${lat}" lon="${lon}"/>`;
    }),
    ...refs.flatMap((r, k) => [`  <way id="${k + 1}">`, ...r.map((ref) => `    <nd ref="${ref}"/>`), `    <tag k="highway" v="${highway}"/>`, "  </way>"]),
    "</osm>",
    "",
  ].join("\n"));
  const [lon, lat] = projection.toLonLat([213, 278]);
  writeTerrain(join(dir, "terrain.tif"), (east, north) => 20 + 0.01 * east + 0.005 * north, { origin: { lon, lat }, extent: { halfEastM: 430, halfNorthM: 490, pixelM: 4 } });
  return join(dir, "place.json");
}

const build = (place, out, extra = []) => new Promise((done) => {
  execFile(process.execPath, [BUILD, place, out, ...extra], { maxBuffer: 64 * 2 ** 20 }, (error, stdout, stderr) => done({ code: error ? error.code : 0, stdout, output: `${stdout}${stderr}` }));
});
const startLines = (stdout) => stdout.split("\n").filter((line) => line.startsWith("start cell"));
const carStart = (out) => JSON.parse(readFileSync(join(out, "world.json"), "utf8")).car_start;

test("a land-only place starts in the middle of its sorted cells, in any order given, or in the cell --start gives; one line says which and why", { timeout: 300_000 }, async () => {
  const sorted = Object.values(CELLS).sort();
  const middle = sorted[Math.floor(sorted.length / 2)];
  // The case tells the two orders apart: sorted, the middle is N; column by
  // column it would be E.
  assert.equal(middle, CELLS.E);
  assert.notEqual([CELLS.SW, CELLS.E, CELLS.N, CELLS.NE][2], middle);

  const dir = temporaryDir();
  const place = writePlace(join(dir, "place"));
  const [plain, given] = await Promise.all([
    build(place, join(dir, "plain")),
    build(place, join(dir, "given"), [`--start=${CELLS.N}`]),
  ]);
  // The grid cells a full build builds (world.json grid_cells, in the
  // grid's order: south to north, west to east), listed to --cells in
  // another order.
  const gridCells = JSON.parse(readFileSync(join(dir, "plain", "world.json"), "utf8")).grid_cells;
  assert.ok(gridCells.length > 1, JSON.stringify(gridCells));
  assert.deepEqual(gridCells, [...gridCells].sort((a, b) => a.split("/")[2] - b.split("/")[2] || a.split("/")[1] - b.split("/")[1]));
  const listed = await build(place, join(dir, "listed"), [`--cells=${[...gridCells].reverse().join(",")}`]);
  for (const [name, run] of Object.entries({ plain, listed, given })) assert.equal(run.code, 0, `${name}: ${run.output.slice(-3000)}`);

  // Without --start: the middle of the four sorted cells, said, and in world.json.
  assert.equal(carStart(join(dir, "plain")).cell, middle);
  assert.deepEqual(startLines(plain.stdout), [`start cell: ${middle} (the default: the middle of the 4 cells built, sorted; --start=<code> picks another)`]);
  // The same cells listed in another order: the same start.
  assert.equal(carStart(join(dir, "listed")).cell, middle);
  assert.deepEqual(startLines(listed.stdout), [`start cell: ${middle} (the default: the middle of the 4 cells built (with land in the grid cells built), sorted; --start=<code> picks another)`]);
  // With --start: that cell.
  assert.equal(carStart(join(dir, "given")).cell, CELLS.N);
  assert.deepEqual(startLines(given.stdout), [`start cell: ${CELLS.N} (given by --start)`]);
  // world.json cells: the hand work's cells built, sorted, without the "+" (what the suspect finder files its lists by).
  for (const name of ["plain", "listed", "given"]) assert.deepEqual(JSON.parse(readFileSync(join(dir, name, "world.json"), "utf8")).cells, sorted.map((c) => c.replace("+", "")), name);
  // world.json grid_cells: the grid cells built, the same in each.
  for (const name of ["listed", "given"]) assert.deepEqual(JSON.parse(readFileSync(join(dir, name, "world.json"), "utf8")).grid_cells, gridCells, name);
});

test("a place with no vehicle road gets no start: the build refuses, naming the start cell, and writes no world tree (no walking start, nothing guessed)", { timeout: 300_000 }, async () => {
  const dir = temporaryDir();
  // The same place, its streets footways: nothing a car may drive on.
  const place = writePlace(join(dir, "place"), "footway");
  const run = await build(place, join(dir, "out"));
  assert.notEqual(run.code, 0, run.output.slice(-3000));
  assert.match(run.output, new RegExp(`Error: the start cell ${CELLS.E} has no stretch of vehicle road on the ground the car may use: pass --start=<a cell with one>`, "u"));
  assert.doesNotMatch(run.stdout, /^step: the ground graded/m, "refused only after the long steps");
  assert.equal(existsSync(join(dir, "out", "tiles", "tileset.json")), false, "a world tree was written");
  assert.equal(existsSync(join(dir, "out", "world.json")), false, "world.json was written");
});
