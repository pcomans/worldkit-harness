// No data in the survey (pipeline/lib/survey-gaps.mjs; docs/CHUNK_FORMAT.md, No
// data in the survey), on the real build of the synthetic place: every
// survey vertex the build meshes as land must have a height, read once
// before any meshing, or the build is refused, naming each cell, the first
// spot and the counts. Land: inside the outline and its 10 m margin; without
// a water level, every cell built, whole, and its margin. With a water
// level, no data outside the outline is drawn as sea and counted.
//
// The synthetic outline reaches x -115 to 120 m, north -90 to 100 m; the
// cells built are its two grid cells (T2, 16/54612/47331 and
// 16/54613/47331: x -312.3 to -78.1 to 156.1 m, north -169.9 to 135.9 m);
// the raster here ±330 m, ±300 m (SLICE_EXTENT).

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";

import { createProjection } from "../pipeline/lib/projection.mjs";
import { tileAt, tileId } from "../pipeline/lib/quad-grid.mjs";
import { createTerrainSurface } from "../pipeline/lib/terrain-surface.mjs";
import { loadTerrainRaster } from "../pipeline/lib/terrain-raster.mjs";
import { loadPlace } from "../pipeline/lib/place.mjs";
import { buildSlice, writeSliceSynthetic } from "./fixtures/slice-synthetic.mjs";
import { ORIGIN } from "./fixtures/synthetic/place.mjs";
import { NO_DATA, hill } from "./fixtures/synthetic/terrain.mjs";
import { temporaryDir } from "./helpers.mjs";

const holeAt = (east, north, r = 5) => (e, n) => (Math.hypot(e - east, n - north) < r ? NO_DATA : hill(e, n));
// No data north of 112 m, all the way to the raster's north edge: outside
// the outline and its 10 m margin (its north corner at 100 m), within the
// cells built for 24 m (to 135.9 m).
const northSea = (e, n) => (n > 112 ? NO_DATA : hill(e, n));
// A 6 m band of no data from inside the outline (x 60) east to the raster's
// edge: joined to the edge, so a water level would fill it.
const trench = (e, n) => (e > 60 && Math.abs(n - 10) < 3 ? NO_DATA : hill(e, n));
const WATER = { water_level_m: 1.25 };
const CASES = {
  voidInside: { elevation: holeAt(-40, 40) },
  voidInsideWater: { elevation: holeAt(-40, 40), settings: WATER },
  // In the west grid cell built, outside the outline (its west side at -110 to -115 m) and its margin.
  voidInCellOutside: { elevation: holeAt(-200, -130) },
  voidInCellOutsideWater: { elevation: holeAt(-200, -130), settings: WATER },
  // East of the cells built (156.1 m) and their 10 m margin.
  voidBeyondCells: { elevation: holeAt(234, 0, 4) },
  // 6 m north of the outline's northern corner (0, 100), outside it, in its 10 m margin.
  voidInMarginWater: { elevation: holeAt(0, 106, 2), settings: WATER },
  // Across the grid cells' border x = -78.1 m, inside the outline: both cells hold some.
  voidOnCellBorder: { elevation: holeAt(-78, 40, 7) },
  seaNoWater: { elevation: northSea },
  seaWater: { elevation: northSea, settings: WATER },
  trenchWater: { elevation: trench, settings: WATER },
};
const root = temporaryDir();
const built = {};
for (const [name, options] of Object.entries(CASES)) {
  const dir = join(root, name);
  const run = await buildSlice(writeSliceSynthetic(dir, options), join(dir, "out"));
  built[name] = { ...run, out: join(dir, "out"), dir };
}
const refused = (name) => {
  const { code, output } = built[name];
  assert.notEqual(code, 0, `${name} built`);
  const match = output.match(/the terrain raster has no data at (\d+) survey vertices the build meshes as land, (.*?): (.*?); the first in (\S+) at plan (-?[\d.]+), (-?[\d.]+) \(lon (-?[\d.]+), lat (-?[\d.]+)\)/u);
  assert.ok(match, `${name}: ${output.slice(-1500)}`);
  assert.doesNotMatch(output, /quarters 1 \//u, `${name}: refused before any meshing`);
  const [, total, where, cells, first, east, north, lon, lat] = match;
  return { total: Number(total), where, cells, first, at: [Number(east), Number(north)], lonLat: [Number(lon), Number(lat)] };
};
// A vertex reads the pixels round it: one with no data within a pixel and
// a grid step (4 m here) of a gap.
const near = ([x, y], [east, north], r) => Math.hypot(x - east, y - north) <= r + 4 + 2;

test("no data inside the outline refuses the build up front, with or without a water level, naming the cell, the spot and the count", () => {
  for (const name of ["voidInside", "voidInsideWater"]) {
    const found = refused(name);
    assert.ok(near(found.at, [-40, 40], 5), `${name}: ${found.at}`);
    // A 5 m void on a 4 m grid, each vertex reading the pixels round it: a
    // handful of vertices, all in one cell.
    assert.ok(found.total >= 3 && found.total <= 16, `${name}: ${found.total}`);
    assert.equal(found.cells, `${found.first} ${found.total}`);
    // The lon/lat named is the spot named.
    const [lon, lat] = createProjection(ORIGIN).toLonLat(found.at);
    assert.ok(Math.abs(lon - found.lonLat[0]) < 1e-6 && Math.abs(lat - found.lonLat[1]) < 1e-6);
  }
  assert.match(refused("voidInsideWater").where, /inside the place's outline and 10 m round it/u);
  assert.match(refused("voidInside").where, /in the cells built and 10 m round them \(the place has no water level/u);
});

test("without a water level every cell built is land, whole: no data anywhere in it, or its margin, refuses; beyond them it is not read", () => {
  assert.ok(near(refused("voidInCellOutside").at, [-200, -130], 5));
  const seaWithout = refused("seaNoWater");
  // From north 112 m (that row reads the pixels north of it) across both
  // cells built and their margin (488 m wide) to their margin's north
  // (145.9 m), on the 4 m grid: 9 rows of 122 vertices.
  assert.ok(seaWithout.at[1] >= 112 && seaWithout.total > 1000, JSON.stringify(seaWithout));
  assert.equal(built.voidBeyondCells.code, 0, built.voidBeyondCells.output.slice(-1500));
});

test("with a water level, no data outside the outline is the sea's: built, and counted per cell in todo.json", () => {
  for (const name of ["voidInCellOutsideWater", "seaWater"]) {
    assert.equal(built[name].code, 0, `${name}: ${built[name].output.slice(-1500)}`);
    const { no_data_outside_outline: listed } = JSON.parse(readFileSync(join(built[name].out, "todo.json"), "utf8"));
    assert.ok(listed && listed.vertices > 0, `${name}: ${JSON.stringify(listed)}`);
    assert.equal(Object.values(listed.cells).reduce((sum, n) => sum + n, 0), listed.vertices);
    assert.match(built[name].output, new RegExp(`no data in the survey outside the outline, drawn as sea \\(todo\\.json no_data_outside_outline\\): ${listed.vertices} vertices`, "u"));
  }
  // A place with no gap lists none.
  assert.equal(JSON.parse(readFileSync(join(built.voidBeyondCells.out, "todo.json"), "utf8")).no_data_outside_outline, undefined);
});

test("no data joined to the raster's edge is no sea inside the outline: a water level does not make it land or sea, the build refuses", () => {
  const found = refused("trenchWater");
  assert.ok(found.at[0] >= 56 && Math.abs(found.at[1] - 10) <= 6, JSON.stringify(found));
  // From x 60 to the outline's east edge and its 10 m margin: all in the
  // east grid cell built (16/54613/47331).
  assert.ok(found.total > 20 && found.cells === `${found.first} ${found.total}`, JSON.stringify(found));
});

test("the margin round the outline is land: no data 6 m outside it, with a water level, refuses up front (else it reaches the mesher)", () => {
  const found = refused("voidInMarginWater");
  assert.match(found.where, /inside the place's outline and 10 m round it/u);
  assert.ok(near(found.at, [0, 106], 2), JSON.stringify(found));
});

test("each vertex is counted once, in the grid cell built holding it: the counts are exactly the raster's no-data vertices there", () => {
  const found = refused("voidOnCellBorder");
  // Counted here from the raster alone, in a box round the void, each in
  // the grid cell (T2) holding it.
  const place = loadPlace(join(built.voidOnCellBorder.dir, "place.json"));
  const projection = createProjection(place.origin);
  const surface = createTerrainSurface({ raster: loadTerrainRaster(place.terrain), projection, gridM: place.terrain_grid_m });
  const g = place.terrain_grid_m;
  const expected = {};
  for (let j = Math.floor(20 / g); j * g <= 60; j += 1) {
    for (let i = Math.floor(-98 / g); i * g <= -58; i += 1) {
      if (surface.vertexElevation(i, j) != null) continue;
      const { x, y } = tileAt(16, ...projection.toLonLat([i * g, j * g]));
      const code = tileId(16, x, y);
      expected[code] = (expected[code] ?? 0) + 1;
    }
  }
  assert.equal(Object.keys(expected).length, 2, JSON.stringify(expected));
  const counted = Object.fromEntries(found.cells.split(", ").map((entry) => entry.split(" ")).map(([code, n]) => [code, Number(n)]));
  assert.deepEqual(counted, expected);
  assert.equal(found.total, Object.values(expected).reduce((sum, n) => sum + n, 0));
});
