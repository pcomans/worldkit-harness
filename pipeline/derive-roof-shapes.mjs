#!/usr/bin/env node
// [Get a place's data] Reads every building's roof shape from the survey's point cloud.
//
// The roof-shape derive step (docs/HEIGHTS.md, Roof shapes): run
// once per place (and again when the survey, the method or the map's
// outlines change). Reads a survey's point cloud from a folder on disk as
// the roof-height derive step does (the same cells and checks), reads each
// building's roof shape from its roof cells (roof-shapes.mjs
// measureRoofShape), and writes them into the place's world tree, one
// roof-shapes.json per square holding buildings. The build reads roof
// shapes from those files. This command stays offline.
//
//   node pipeline/derive-roof-shapes.mjs <place.json> <point-cloud-folder> --survey=<survey.json>
//     [--world=<tree>] [--crs=<file holding WKT>]
//
// The arguments as derive-heights.mjs takes them. The point files are data
// only: nothing in their folder is run.

import { readFileSync } from "node:fs";

import { deriveRoofShapes } from "./lib/derive-heights.mjs";
import { buildInputs } from "./lib/shared-cache.mjs";
import { placeOutlines, surveyWater, validatePlace } from "./lib/place.mjs";
import { readOsmFeatures } from "./lib/osm.mjs";
import { placeLand } from "./lib/piers.mjs";
import { eptDatumOf, findSources } from "./lib/point-cloud.mjs";
import { createProjection } from "./lib/projection.mjs";
import { validateSurvey } from "./lib/roof-heights.mjs";
import { createTerrainSurface } from "./lib/terrain-surface.mjs";
import { loadPlaceTerrain, terrainVerticalOf } from "./lib/terrain-raster.mjs";
import { round3 } from "./lib/util.mjs";
import { cellsTouched, loadWorldTree, writeRoofShapesFiles } from "./lib/world-tree.mjs";

const args = process.argv.slice(2);
const option = (name) => args.find((arg) => arg.startsWith(`--${name}=`))?.slice(name.length + 3);
const [recipe, sourceFolder] = args.filter((arg) => !arg.startsWith("--"));
const known = ["survey", "world", "crs"];
const unknown = args.filter((arg) => arg.startsWith("--") && !known.includes(arg.slice(2).split("=")[0]));
if (!recipe || !sourceFolder || !option("survey") || unknown.length) {
  console.error(`usage: node pipeline/derive-roof-shapes.mjs <place.json> <point-cloud-folder> --survey=<survey.json> [--world=<tree>] [--crs=<file holding WKT>]${unknown.length ? `\n(unknown: ${unknown.join(" ")})` : ""}`);
  process.exit(2);
}
const started = performance.now();
const seconds = () => round3((performance.now() - started) / 1000);
using inputs = buildInputs();
const { placePath, place, input } = inputs.recipe(recipe);
const folder = input(sourceFolder);
validatePlace(place, { path: placePath });
const projection = createProjection(place.origin);
// The place's land: its outline and accepted pier coverage
// (piers.mjs placeLand), as the build reads it.
const { land: clip, piers } = placeLand(place, projection, readOsmFeatures(place.osm, projection), placePath);
const survey = validateSurvey(JSON.parse(readFileSync(input(option("survey")), "utf8")), option("survey"));
const root = option("world") ?? place.world;
if (!root) throw new Error(`${placePath} has no world tree (its "world"), and no --world was given: the roof shapes are written into the tree`);
// The place's cells: those its outline and piers touch (the squares a heights
// file of this place may lie in, and those a run clears of old ones).
const placeCells = cellsTouched(projection, { rings: [...placeOutlines(place).map((ring) => ring.map((p) => projection.toPlan(p))), ...piers.land.flatMap((pier) => pier.area.flat())] });
const tree = loadWorldTree(root, { origin: place.origin, placeId: place.id, placeCells });
const sources = findSources(folder);
console.log(`point cloud ${folder}: ${sources.tiles.length} LAS/LAZ tile${sources.tiles.length === 1 ? "" : "s"}${sources.ept ? `, an EPT of ${sources.ept.nodes.length} nodes (${sources.ept.path})` : ""}; survey ${survey.id}, flown ${survey.flown}`);
// The terrain's vertical datum: its fetch's record (refused without one),
// NAVD88 as every source's here (pipeline/lib/datum.mjs).
terrainVerticalOf(placePath);
const surface = createTerrainSurface({ raster: loadPlaceTerrain(place, surveyWater(place)), projection, gridM: place.terrain_grid_m });
let derived;
try {
  derived = await deriveRoofShapes({
    place, projection, surface, clip, decks: piers.decks, sources, survey,
    crs: option("crs") ? readFileSync(input(option("crs")), "utf8").trim() : null,
    eptDatum: sources.ept ? eptDatumOf(placePath, folder) : null,
    log: (line) => console.log(`  ${line} [${seconds()} s]`),
  });
} catch (error) {
  if (!error.offTerrain) throw error;
  console.log(`fails: ${error.message}`);
  process.exit(1);
}
const { files, readings } = derived;
const { failures, written, removed } = writeRoofShapesFiles(tree.selection, files, { placeSquares: tree.scope });
for (const why of failures) console.log(`fails: ${why}`);
if (failures.length) process.exit(1);
const count = (list) => Object.entries(list.reduce((m, k) => ({ ...m, [k]: (m[k] ?? 0) + 1 }), {})).sort().map(([k, n]) => `${k} ${n}`).join(", ") || "none";
console.log(`roof shapes read: ${readings.length} buildings; ${count(readings.filter((r) => r.shape !== "none").map((r) => r.shape))}; not read: ${count(readings.filter((r) => r.shape === "none").map((r) => r.why))}`);
console.log(`roof-shapes files written in ${written.length} square${written.length === 1 ? "" : "s"} of ${tree.root}${removed.length ? `; removed from ${removed.length} square${removed.length === 1 ? "" : "s"} left with no building: ${removed.join(" ")}` : ""} (${seconds()} s)`);
