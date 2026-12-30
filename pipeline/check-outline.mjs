#!/usr/bin/env node
// [Get a place's data] Checks a whole place's outline against its survey, before any block of it is built.
// docs/CHUNK_FORMAT.md, No data in the survey: a build refuses land without
// heights, each block its own. This asks the same of every land cell at once,
// some minutes for a city, and names the water cells the outline touches,
// which no build makes (docs/PLACE.md, Sea cells: known limits).
//
//   node pipeline/check-outline.mjs <place.json>

import { readOsmFeatures } from "./lib/osm.mjs";
import { placeLand } from "./lib/piers.mjs";
import { placeWater } from "./lib/place.mjs";
import { placeGridCells, readSeaRecord } from "./lib/place-cells.mjs";
import { createProjection } from "./lib/projection.mjs";
import { buildInputs } from "./lib/shared-cache.mjs";
import { levelsOutlineShiftM, surveyGaps, surveyGapsText } from "./lib/survey-gaps.mjs";
import { loadPlaceTerrain } from "./lib/terrain-raster.mjs";
import { createTerrainSurface } from "./lib/terrain-surface.mjs";

const recipe = process.argv[2];
if (!recipe) {
  console.error("usage: node pipeline/check-outline.mjs <place.json>");
  process.exit(2);
}
using inputs = buildInputs();
const { placePath, place } = inputs.recipe(recipe);
const [projection, gridM, water] = [createProjection(place.origin), place.terrain_grid_m, placeWater(place)];
const features = [...readOsmFeatures(place.osm, projection, place.road_surveys)];
const { land: clip, openWater } = placeLand(place, projection, features, placePath);
const { landGridCells, seaArea, seaCodes } = placeGridCells({ place, projection, clip, features, seaRecord: readSeaRecord(place, placePath, projection) });
console.log(`outline: ${landGridCells.length} land cells, ${seaCodes.length} sea cells; ${openWater.squares} squares of open water without a survey, ${Math.round(openWater.area_m2)} m², taken as sea`);
for (const { key, kind } of openWater.standing) console.log(`outline: ${key} (${kind}) stands in that water: not land`);
for (const { code, why } of openWater.kept) console.log(`outline: square ${code} by a hole in the survey stays land: ${why}`);
if (seaArea?.touched.length) console.log(`outline: it touches ${seaArea.touched.length} water cells, which are not built: ${seaArea.touched.join(", ")}`);
const { land, marginM } = surveyGaps({
  surface: createTerrainSurface({ raster: loadPlaceTerrain(place), projection, gridM }), gridM, clip, water, projection,
  cells: landGridCells.map(({ id, rect }) => ({ code: id, rect: rect.map((v) => v / 1000) })), outlineShiftM: levelsOutlineShiftM(place.far_levels),
});
if (land.length) {
  console.error(`REFUSED: ${surveyGapsText(land, { water, marginM })}`);
  process.exit(1);
}
console.log("outline: every land cell has its heights");
