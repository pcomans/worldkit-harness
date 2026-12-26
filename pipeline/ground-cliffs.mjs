#!/usr/bin/env node
// [Check a build] Finds ground stretched into cliffs in a build.
//
// Ground stretched into cliffs, on a build already made (docs/GRADING.md,
// Ground stretched into cliffs): its T0 tiles against the place's survey,
// written to ground-cliffs.json beside its todo.json and printed. A build
// does not run it (it holds every T0 tile's ground at once).
//   node pipeline/ground-cliffs.mjs <place.json> <build output dir> [--write=<file>]
// --write: the record to that file instead (a build that is not yours).
// A real place is read only under the machine lock.

import { buildCliffs, cliffLines } from "./lib/build-cliffs.mjs";
import { loadPlace, placeOutlines, placeWater, surveyWater, validatePlace } from "./lib/place.mjs";
import { createProjection } from "./lib/projection.mjs";
import { correctSurvey } from "./lib/ground-at-buildings.mjs";
import { readOsmFeatures } from "./lib/osm.mjs";
import { loadPlaceTerrain } from "./lib/terrain-raster.mjs";
import { createTerrainSurface } from "./lib/terrain-surface.mjs";
import { refuseUnlessMadeUp } from "../tools/machine-lock.mjs";

const [placePath, out] = process.argv.slice(2).filter((a) => !a.startsWith("--"));
const write = process.argv.find((a) => a.startsWith("--write="))?.slice(8);
if (!placePath || !out) {
  console.error("usage: node pipeline/ground-cliffs.mjs <place.json> <build output dir>");
  process.exit(2);
}
refuseUnlessMadeUp(placePath);
const place = loadPlace(placePath);
validatePlace(place, { path: placePath });
const projection = createProjection(place.origin);
// The survey as the build reads it.
const raster = loadPlaceTerrain(place, surveyWater(place));
correctSurvey({ raster, projection, mapFeatures: [...readOsmFeatures(place.osm, projection, place.road_surveys)], water: placeWater(place) });
const surface = createTerrainSurface({ raster, projection, gridM: place.terrain_grid_m });
for (const line of cliffLines(buildCliffs({ out, surface, projection, gridM: place.terrain_grid_m, outline: placeOutlines(place).map((ring) => ring.map((q) => projection.toPlan(q))), ...(write ? { write } : {}) }))) console.log(line);
