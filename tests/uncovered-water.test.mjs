// Open water inside the outline that the survey does not cover
// (pipeline/lib/uncovered-water.mjs): sea where the map's coastline says so,
// land everywhere else, where the build's own check still refuses the hole.

import assert from "node:assert/strict";
import { execFile, spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

import { readOsmFeatures } from "../pipeline/lib/osm.mjs";
import { placeLand } from "../pipeline/lib/piers.mjs";
import { loadPlace, placeClip } from "../pipeline/lib/place.mjs";
import { placeGridCells, readSeaRecord } from "../pipeline/lib/place-cells.mjs";
import { createProjection } from "../pipeline/lib/projection.mjs";
import { levelsOutlineShiftM, surveyGaps } from "../pipeline/lib/survey-gaps.mjs";
import { loadPlaceTerrain } from "../pipeline/lib/terrain-raster.mjs";
import { createTerrainSurface } from "../pipeline/lib/terrain-surface.mjs";
import { bounds } from "../pipeline/lib/geometry.mjs";
import { checkBuiltPlace } from "./built-place-check.mjs";
import { CELLS, ORIGIN, WATER, cellAt, writeSeaPlace } from "./fixtures/sea-place.mjs";
import { temporaryDir } from "./helpers.mjs";

const projection = createProjection(ORIGIN);
const NEXT = cellAt([550, 100]);

// The place's land and its cells as the build finds them, and the land cells
// its survey check would refuse.
function read(options) {
  const path = writeSeaPlace(join(temporaryDir(), "place"), { layout: "reach", ...options });
  const place = loadPlace(path);
  const features = [...readOsmFeatures(place.osm, projection)];
  const found = placeLand(place, projection, features, path);
  const cells = placeGridCells({ place, projection, clip: found.land, features, seaRecord: readSeaRecord(place, path, projection) });
  const surface = createTerrainSurface({ raster: loadPlaceTerrain(place), projection, gridM: place.terrain_grid_m });
  const gaps = surveyGaps({
    surface, gridM: place.terrain_grid_m, cells: cells.landGridCells.map(({ id, rect }) => ({ code: id, rect: rect.map((v) => v / 1000) })),
    clip: found.land, water: WATER, projection, outlineShiftM: levelsOutlineShiftM(undefined),
  });
  return { ...found, cells, refused: gaps.land.map(({ code }) => code) };
}

test("water past the survey's end is sea: the land keeps its shore and the survey's band, and a cell left with no land is a sea cell", () => {
  const found = read();
  assert.deepEqual(found.refused, []);
  const box = bounds(found.land);
  assert.ok(box.max_x > 230 && box.max_x < 270, `the land ends at ${box.max_x}: the survey at 280, less its margin`);
  assert.deepEqual([box.min_x, box.min_y, box.max_y].map(Math.round), [15, 15, 260]);
  assert.deepEqual(found.cells.landGridCells.map(({ id }) => id).sort(), [CELLS.SW, CELLS.E].sort());
  assert.ok(found.cells.seaCodes.includes(NEXT), found.cells.seaCodes.join(" "));
  assert.deepEqual(found.cells.seaArea.touched, []);
  assert.deepEqual(found.openWater.kept, []);
});

test("a hole in the survey on land, or at the coast, stays land and is refused", () => {
  for (const hole of [[100, 100, 6], [205, 100, 6]]) assert.deepEqual(read({ hole }).refused, [CELLS.SW], hole.join(" "));
});

test("what the map cannot call open water stays land and is refused, and is said", () => {
  const box = (x, y, r) => [[x - r, y - r], [x + r, y - r], [x + r, y + r], [x - r, y + r], [x - r, y - r]];
  const islet = read({ ways: [{ id: 80, points: box(550, 100, 8), tags: { natural: "bare_rock" } }] });
  assert.deepEqual(islet.refused, [NEXT]);
  assert.match(islet.openWater.kept[0].why, /w80 \(natural=bare_rock\)/u);
  // Ground the survey shows over the water, just before it ends.
  const rock = read({ rock: [272, 100, 5] });
  assert.deepEqual(rock.refused, [CELLS.E]);
  assert.ok(rock.openWater.kept.some(({ why }) => why === "the survey has ground 2 m over the water there"), JSON.stringify(rock.openWater.kept));
  // A coastline that runs both ways round says nothing.
  const wrong = read({ coast: [[[5, 5], [5, 270], [212, 270], [212, 5], [5, 5]]] });
  assert.ok(wrong.refused.includes(NEXT));
});

test("what stands in the water taken is named, and what the caller keeps apart still says where land is", () => {
  const breakwater = { id: 81, points: [[500, 60], [560, 60]], tags: { man_made: "breakwater" } };
  const found = read({ ways: [breakwater] });
  assert.deepEqual([found.refused, found.openWater.standing], [[], [{ key: "w81", kind: "man_made=breakwater" }]]);
  const path = writeSeaPlace(temporaryDir(), { layout: "reach", ways: [{ id: 80, points: [[540, 90], [560, 90], [560, 110], [540, 110], [540, 90]], tags: { building: "yes" } }] });
  const place = loadPlace(path);
  const all = [...readOsmFeatures(place.osm, projection)];
  const [rest, apart] = [all.filter((f) => f.source_key !== "w80"), all.filter((f) => f.source_key === "w80")];
  assert.deepEqual(placeLand(place, projection, rest, path, apart).land, placeLand(place, projection, all, path).land);
  assert.notDeepEqual(placeLand(place, projection, rest, path).land, placeLand(place, projection, all, path).land);
});

test("where the survey covers the outline, it stays exactly as drawn", () => {
  const covered = read({ layout: "beside" });
  assert.equal(covered.openWater.squares, 0);
  const place = loadPlace(writeSeaPlace(temporaryDir(), { layout: "beside" }));
  assert.deepEqual(covered.outline, placeClip(place, projection, { round: true, validate: true }));
});

test("the check of a whole place passes an outline over uncovered water, and refuses a hole on land by its cell", () => {
  const check = (options) => spawnSync(process.execPath, [fileURLToPath(new URL("../pipeline/check-outline.mjs", import.meta.url)), writeSeaPlace(temporaryDir(), { layout: "reach", ...options })], { encoding: "utf8" });
  const good = check();
  assert.equal(good.status, 0, good.stderr);
  assert.match(good.stdout, /every land cell has its heights/u);
  const bad = check({ hole: [100, 100, 6] });
  assert.equal(bad.status, 1);
  assert.ok(bad.stderr.includes(`REFUSED: the terrain raster has no data at`) && bad.stderr.includes(CELLS.SW), bad.stderr);
});

test("the build stands the place on its shore, every tile side matching, and counts the water it took as sea", async () => {
  const dir = temporaryDir();
  const out = join(dir, "out");
  const { code, output } = await new Promise((done) => {
    execFile(process.execPath, [fileURLToPath(new URL("../pipeline/build-slice.mjs", import.meta.url)), writeSeaPlace(dir, { layout: "reach" }), out, `--start=${CELLS.SW}`],
      { maxBuffer: 1 << 26 }, (error, stdout, stderr) => done({ code: error?.code ?? 0, output: stdout + stderr }));
  });
  assert.equal(code, 0, output.slice(-3000));
  assert.ok(existsSync(join(out, "world.json")));
  const todo = JSON.parse(readFileSync(join(out, "todo.json"), "utf8"));
  assert.ok(todo.open_water_without_survey.squares > 50);
  assert.ok(todo.sea_area.sea.includes(NEXT));
  const { problems, report } = checkBuiltPlace(out, projection);
  assert.deepEqual(problems, []);
  assert.deepEqual(Object.values(report.side_mismatches).flat().filter((n) => n !== 0), [], JSON.stringify(report.side_mismatches));
});
