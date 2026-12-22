#!/usr/bin/env node
// [Get a place's data] Files what the survey holds along each bridge and other structure way.
//
// The deck derive step (docs/DECKS.md): run once per place (and again when
// the survey, the method or the map's structure ways change). Reads a
// survey's point cloud from a folder on disk, and files, for every mapped
// structure way in the place, what the survey holds along it (its deck,
// the ground under it, and where no ground return was read), one
// decks.json per square holding decks in the place's world tree. The deck
// planner reads those files. This command stays offline.
//
//   node pipeline/derive-decks.mjs <place.json> <point-cloud-folder> --survey=<survey.json>
//     [--world=<tree>] [--crs=<file holding WKT>]
//
// The folder, --survey, --world and --crs as for pipeline/derive-heights.mjs
// (the same reading and the same checks of the survey against the place's
// terrain). The point files are data only: nothing in their folder is run.

import { readFileSync } from "node:fs";

import { deriveDecks } from "./lib/derive-decks.mjs";
import { buildInputs } from "./lib/shared-cache.mjs";
import { placeOutlines, placeWater, validatePlace } from "./lib/place.mjs";
import { readOsmFeatures } from "./lib/osm.mjs";
import { placeLand } from "./lib/piers.mjs";
import { placeGridCells, readSeaRecord } from "./lib/place-cells.mjs";
import { eptDatumOf, findSources } from "./lib/point-cloud.mjs";
import { createProjection } from "./lib/projection.mjs";
import { validateSurvey } from "./lib/roof-heights.mjs";
import { createTerrainSurface } from "./lib/terrain-surface.mjs";
import { loadPlaceTerrain, terrainVerticalOf } from "./lib/terrain-raster.mjs";
import { round3 } from "./lib/util.mjs";
import { cellsTouched, loadWorldTree, writeDecksFiles } from "./lib/world-tree.mjs";
import { refuseUnlessMadeUp } from "../tools/machine-lock.mjs";

const args = process.argv.slice(2);
const option = (name) => args.find((arg) => arg.startsWith(`--${name}=`))?.slice(name.length + 3);
const [recipe, sourceFolder] = args.filter((arg) => !arg.startsWith("--"));
const known = ["survey", "world", "crs"];
const unknown = args.filter((arg) => arg.startsWith("--") && !known.includes(arg.slice(2).split("=")[0]));
if (!recipe || !sourceFolder || !option("survey") || unknown.length) {
  console.error(`usage: node pipeline/derive-decks.mjs <place.json> <point-cloud-folder> --survey=<survey.json> [--world=<tree>] [--crs=<file holding WKT>]${unknown.length ? `\n(unknown: ${unknown.join(" ")})` : ""}`);
  process.exit(2);
}
// A real place is derived only under the machine lock (docs/PRACTICES.md, Running the tests).
refuseUnlessMadeUp(recipe);
const started = performance.now();
const seconds = () => round3((performance.now() - started) / 1000);
using inputs = buildInputs();
const { placePath, place, input } = inputs.recipe(recipe);
const folder = input(sourceFolder);
validatePlace(place, { path: placePath });
const projection = createProjection(place.origin);
// The place's land: its outline and the piers the survey holds
// (piers.mjs placeLand), as the build reads it.
const seaRecord = readSeaRecord(place, placePath, projection);
const mapFeatures = [...readOsmFeatures(place.osm, projection)];
const { land: clip, piers } = placeLand(place, projection, mapFeatures, placePath);
// Where a deck is in the place: the build's own (place-cells.mjs), so a deck
// is read wherever it is drawn, over a sea cell too.
const { deckInPlace, landGridCells, seaCodes } = placeGridCells({ place, projection, clip, features: mapFeatures, seaRecord });
const survey = validateSurvey(JSON.parse(readFileSync(input(option("survey")), "utf8")), option("survey"));
const root = option("world") ?? place.world;
if (!root) throw new Error(`${placePath} has no world tree (its "world"), and no --world was given: the decks are written into the tree`);
const placeCells = [...landGridCells.map(cell => cell.id), ...seaCodes];
const tree = loadWorldTree(root, { origin: place.origin, placeId: place.id, placeCells });
const sources = findSources(folder);
console.log(`point cloud ${folder}: ${sources.tiles.length} LAS/LAZ tile${sources.tiles.length === 1 ? "" : "s"}${sources.ept ? `, an EPT of ${sources.ept.nodes.length} nodes (${sources.ept.path})` : ""}; survey ${survey.id}, flown ${survey.flown}`);
// The terrain's vertical datum: its fetch's record (refused without one),
// NAVD88 as every source's here (pipeline/lib/datum.mjs).
terrainVerticalOf(placePath);
const surface = createTerrainSurface({ raster: loadPlaceTerrain(place, placeWater(place)), projection, gridM: place.terrain_grid_m });
const { files, checks, entries, between } = await deriveDecks({
  place, projection, surface, clip, inPlace: deckInPlace, sources, survey,
  crs: option("crs") ? readFileSync(input(option("crs")), "utf8").trim() : null,
  // An EPT's datum: its fetch's record beside the place file.
  eptDatum: sources.ept ? eptDatumOf(placePath, folder) : null,
  log: (line) => console.log(`  ${line} [${seconds()} s]`),
});
const { failures, written, removed } = writeDecksFiles(tree.selection, files, { placeSquares: tree.scope });
for (const why of failures) console.log(`fails: ${why}`);
if (failures.length) process.exit(1);
const unchecked = checks.ground.sources.filter((g) => !g.checked);
console.log(`read ${checks.points_read} points (${checks.points_withheld_or_noise} withheld or noise); the survey's ground against the place's terrain: median ${checks.ground.median_m} m, 5th to 95th percentile ${checks.ground.p05_m} to ${checks.ground.p95_m} m${unchecked.length ? `; not checked, too few ground returns on the place: ${unchecked.map((g) => `${g.source} (${g.sampled})`).join(", ")}` : ""}`);
const stations = entries.reduce((n, e) => n + e.stations.length, 0);
const withDeck = entries.reduce((n, e) => n + e.stations.filter((s) => s[1] > 0).length, 0);
console.log(`${entries.length - between} structure ways and ${between} ground road${between === 1 ? "" : "s"} between two decks measured, ${stations} stations in the place, ${withDeck} with a deck return; decks files written in ${written.length} square${written.length === 1 ? "" : "s"} of ${tree.root}${removed.length ? `; removed from ${removed.length} square${removed.length === 1 ? "" : "s"} left with no deck: ${removed.join(" ")}` : ""} (${seconds()} s)`);
