#!/usr/bin/env node
// [Get a place's data] Measures every building's roof height from the survey's point cloud.
//
// The roof-height derive step (docs/HEIGHTS.md): run once per place (and
// again when the survey, the method or the map's outlines change). Reads a
// survey's point cloud from a folder on disk, measures every building's
// roof, and writes the measurements into the place's world tree, one
// roof-heights.json per square holding buildings. Roof placement reads
// these files. The wall fit reads the cloud separately (docs/MAPPED_WALLS.md).
// This command stays offline. Fetches require approval (docs/FETCH.md).
//
//   node pipeline/derive-heights.mjs <place.json> <point-cloud-folder> --survey=<survey.json>
//     [--world=<tree>] [--crs=<file holding WKT>]
//
// <point-cloud-folder>: LAS or LAZ tiles in it, and/or an EPT (its
// ept.json in it or one folder down, its nodes in ept-data beside the
// ept.json or in the folder): point-cloud.mjs findSources. Where both are
// given, the EPT's points inside a tile already read are not read again.
// The points' datum (pipeline/lib/datum.mjs): a LAS file's from its WKT; an
// EPT's from its fetch's record, sources.json beside the place file
// (point_cloud.datum, for this folder), never from its own WKT.
// --survey: { "id", "flown" (YYYY-MM-DD), "vertical_datum" (a code: NAVD88), "credit" }:
// the survey's own description, written into every heights file; checked
// against the points (their GPS days) and the place's terrain (their
// ground). --world: the tree (by default the place's `world`). --crs: the
// files' coordinate system as WKT, where they carry none (only GeoTIFF keys).
//
// The point files are data only: nothing in their folder is run.

import { readFileSync } from "node:fs";

import { deriveHeights } from "./lib/derive-heights.mjs";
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
import { cellsTouched, loadWorldTree, writeHeightsFiles } from "./lib/world-tree.mjs";

const args = process.argv.slice(2);
const option = (name) => args.find((arg) => arg.startsWith(`--${name}=`))?.slice(name.length + 3);
const [recipe, sourceFolder] = args.filter((arg) => !arg.startsWith("--"));
const known = ["survey", "world", "crs"];
const unknown = args.filter((arg) => arg.startsWith("--") && !known.includes(arg.slice(2).split("=")[0]));
if (!recipe || !sourceFolder || !option("survey") || unknown.length) {
  console.error(`usage: node pipeline/derive-heights.mjs <place.json> <point-cloud-folder> --survey=<survey.json> [--world=<tree>] [--crs=<file holding WKT>]${unknown.length ? `\n(unknown: ${unknown.join(" ")})` : ""}`);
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
if (!root) throw new Error(`${placePath} has no world tree (its "world"), and no --world was given: the heights are written into the tree`);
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
  derived = await deriveHeights({
    place, projection, surface, clip, decks: piers.decks, sources, survey,
    crs: option("crs") ? readFileSync(input(option("crs")), "utf8").trim() : null,
    // An EPT's datum: its fetch's record beside the place file.
    eptDatum: sources.ept ? eptDatumOf(placePath, folder) : null,
    log: (line) => console.log(`  ${line} [${seconds()} s]`),
  });
} catch (error) {
  // A building the terrain does not hold: refused, named, before any point is read.
  if (!error.offTerrain) throw error;
  console.log(`fails: ${error.message}`);
  process.exit(1);
}
const { files, checks, measurements } = derived;
const { failures, written, removed } = writeHeightsFiles(tree.selection, files, { placeSquares: tree.scope });
for (const why of failures) console.log(`fails: ${why}`);
if (failures.length) process.exit(1);
const flagged = {};
for (const m of measurements) for (const f of m.flags) flagged[f] = (flagged[f] ?? 0) + 1;
console.log(`read ${checks.points_read} points (${checks.points_withheld_or_noise} withheld or noise${sources.ept && sources.tiles.length ? `, ${checks.ept_points_in_tiles} EPT points inside a tile read` : ""}); coordinates interpolated within ${checks.lattice_error_mm} mm of proj4`);
console.log(`the survey's ground against the place's terrain: median ${checks.ground.median_m} m, 5th to 95th percentile ${checks.ground.p05_m} to ${checks.ground.p95_m} m (${checks.ground.sampled} ground returns)${checks.point_days ? `; its dated points taken ${checks.point_days.join(" to ")}` : "; no point's GPS time is dated (adjusted standard GPS time): the flight day is not checked"}${checks.undated_sources ? ` (${checks.undated_sources} file${checks.undated_sources === 1 ? "" : "s"} or nodes with undated times not read for it)` : ""}`);
{
  const unchecked = checks.ground.sources.filter((g) => !g.checked);
  const checked = checks.ground.sources.filter((g) => g.checked);
  console.log(`each source's ground against the terrain: ${checked.length} checked (medians ${Math.min(...checked.map((g) => g.median_m))} to ${Math.max(...checked.map((g) => g.median_m))} m, the widest 5th to 95th percentile ${Math.max(...checked.map((g) => round3(g.p95_m - g.p05_m)))} m)${unchecked.length ? `; not checked, too few ground returns on the place: ${unchecked.map((g) => `${g.source} (${g.sampled})`).join(", ")}` : ""}`);
}
console.log(`${measurements.length} buildings measured, ${measurements.filter((m) => m.roof_m != null).length} with a roof; flags: ${Object.entries(flagged).sort().map(([f, n]) => `${f} ${n}`).join(", ") || "none"}${checks.not_covered.length ? `; not measured, no return of the survey inside them (outside what it covers): ${checks.not_covered.join(" ")}` : ""}`);
console.log(`heights files written in ${written.length} square${written.length === 1 ? "" : "s"} of ${tree.root}${removed.length ? `; removed from ${removed.length} square${removed.length === 1 ? "" : "s"} left with no building: ${removed.join(" ")}` : ""} (${seconds()} s)`);
