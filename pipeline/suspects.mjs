#!/usr/bin/env node
// [Check a build] Finds the spots of a build that are likely drawn wrong.
//
// The suspect finder (docs/SUSPECTS.md): reads a built place as the game
// reads it and lists, ranked, the places where the drawn world is likely
// wrong, by measurement alone. It never fails a build and changes nothing
// the build wrote but its own lists.
//
//   node pipeline/suspects.mjs <place.json> <build-dir> [--world=<tree>]
//     [--stage=<file>] [--signals=1,2,3,4,5] [--no-explain] [--set=<name>=<value>,...]
//
// <build-dir>: the output of pipeline/build-slice.mjs for this place (run
// with --grade when the place has pieces). --world: the world tree (by
// default the place's `world`): the pieces and accepts that explain moves
// of the ground, the stage (stage.json at its root: what is known to be
// missing), and where the lists are written (suspects.json and suspects.md
// in each cell the build built, suspects-summary.json and .md above). A
// place without a tree gets the flat list only, with --stage for its stage.
// --signals: which signals to run (1 survey, 2 map tags, 3 shapes, 4 roof
// heights against the survey's measurement, 5 what the build already lists). --no-explain: no declaration explains a move
// (every move off the survey a suspect). --set: thresholds
// (suspects.mjs SUSPECT_DEFAULTS). Always writes <build-dir>/suspects.json:
// every suspect, ranked, with those the stage answers apart.

import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { treeTiles } from "../tests/reader.mjs";
import {
  DECK_SETTINGS, FAMILIES, barrierLine, footprintNames, ROOF_SETTINGS, buildIdentity, deckSuspects, driveSuspects, kindTable, kindTableLines, SUSPECT_DEFAULTS, SUSPECTS_FORMAT, addTriangle, apartGroups, barrierCutSuspects, barrierGapSuspects, buildingSuspects, classify3, createRaster, declare, eachInside,
  groundOverBuildingSuspects, groundSuspects, openingWay, groupTouching, heightSuspects, knownSuspects, joinSuspects, mappedDecks, markLessSure, orderSuspects, roadSuspects, roofSuspects, stepSuspects, surfaceOf, tagSuspects, topLists, unactedTags, validateStage,
} from "./lib/suspects.mjs";
import { canonicalMultiPolygon, centroid, circle, clipLine, distanceToLine, pointInMultiPolygon, pointInRing } from "./lib/geometry.mjs";
import { barrierCrossings, barrierOpenings } from "./lib/lines-and-points.mjs";
import { classify, structureWidth } from "./lib/classify.mjs";
import { indexOf } from "./lib/quad-grid.mjs";
import { loadPlace, placeWater, surveyWater, validatePlace } from "./lib/place.mjs";
import { placeLand } from "./lib/piers.mjs";
import { createProjection } from "./lib/projection.mjs";
import { readOsmFeatures } from "./lib/osm.mjs";
import { readAsDrawn } from "./lib/passages.mjs";
import { findStructures } from "./lib/structures.mjs";
import { sliceDraws } from "./lib/slice-draws.mjs";
import { createTerrainSurface } from "./lib/terrain-surface.mjs";
import { correctSurvey } from "./lib/ground-at-buildings.mjs";
import { loadPlaceTerrain } from "./lib/terrain-raster.mjs";
import { MOVE_TOLERANCE_M, readPiece } from "./lib/pieces.mjs";
import { LEVEL0 } from "./lib/slice.mjs";
import { ACCEPT_MARGIN_M, MATCH_M } from "./lib/unsolved.mjs";
import { refuseStagedBuild } from "./lib/staged-build.mjs";
import { cellOfPlan, loadWorldTree, locationOfPlan, readStage, writeSuspects } from "./lib/world-tree.mjs";
import { round3, stableJson } from "./lib/util.mjs";

const args = process.argv.slice(2);
const option = (name) => args.find((arg) => arg.startsWith(`--${name}=`))?.slice(name.length + 3);
const [placePath, buildDir] = args.filter((arg) => !arg.startsWith("--"));
if (!placePath || !buildDir) {
  console.error("usage: node pipeline/suspects.mjs <place.json> <build-dir> [--world=<tree>] [--stage=<file>] [--signals=1,2,3,4,5] [--no-explain] [--set=<name>=<value>,...]");
  process.exit(2);
}
const started = performance.now();
const seconds = () => round3((performance.now() - started) / 1000);
const settings = { ...SUSPECT_DEFAULTS };
for (const pair of (option("set") ?? "").split(",").filter(Boolean)) {
  const [name, value] = pair.split("=");
  if (!(name in settings) || !Number.isFinite(Number(value))) throw new Error(`--set: ${pair}: a setting is one of ${Object.keys(settings).join(", ")}, a number`);
  settings[name] = Number(value);
}
const signals = new Set((option("signals") ?? "1,2,3,4,5").split(",").map(Number));
const asked = new Set(signals);
for (const s of signals) if (![1, 2, 3, 4, 5].includes(s)) throw new Error(`--signals: ${s} is no signal (1 survey, 2 map tags, 3 shapes, 4 roof heights against the survey, 5 the build's own lists)`);
const explain = !args.includes("--no-explain");

// A staged build (deleted 2026-12-04) is refused by name: its lists would
// be the steps it left out.
refuseStagedBuild(buildDir, "the suspect finder");
const place = loadPlace(placePath);
validatePlace(place, { path: placePath });
const projection = createProjection(place.origin);
// The place's land: its outline and accepted pier coverage
// (piers.mjs placeLand), as the build reads it.
const mapFeatures = [...readOsmFeatures(place.osm, projection, place.road_surveys)];
const { land: clip } = placeLand(place, projection, mapFeatures, placePath);
const G = place.terrain_grid_m;
// The survey as the build reads it.
const survey = loadPlaceTerrain(place, surveyWater(place));
const corrected = correctSurvey({ raster: survey, projection, mapFeatures, water: placeWater(place) });
const surface = createTerrainSurface({ raster: survey, projection, gridM: G });

// The build as the game reads it: world.json and the world tree's T0 tiles
// (tests/reader.mjs treeTiles: the build's own reader of the tile format).
const readJson = (file) => JSON.parse(readFileSync(join(buildDir, file), "utf8"));
const world = readJson("world.json");
if (world.format !== "world-harness/world") throw new Error(`${buildDir}/world.json is not a built place`);
if (Math.abs(world.coordinate_system.origin_lon - place.origin.lon) > 1e-12 || Math.abs(world.coordinate_system.origin_lat - place.origin.lat) > 1e-12) throw new Error(`${buildDir} was built for another origin than ${placePath}'s`);
if (!Array.isArray(world.cells) || world.cells.length === 0) throw new Error(`${buildDir}/world.json names no cells built (world.json cells): built before the build wrote them: build it again`);
const todoText = readFileSync(join(buildDir, "todo.json"), "utf8");
const todo = JSON.parse(todoText);
if (todo.version !== 2) throw new Error(`${buildDir}/todo.json is version ${todo.version}, not 2: build it again`);
// The build read, by its content (suspects.mjs buildIdentity).
const build = buildIdentity(buildDir);
// The hand work's cells the build built (world.json cells).
const fullCells = [...world.cells].sort();
const quarters = treeTiles(buildDir, { projection }).map((t) => ({ ...t, rect: t.rect.map((v) => v / 1000) }));
const box = [Math.min(...quarters.map((q) => q.rect[0])) - 2, Math.min(...quarters.map((q) => q.rect[1])) - 2, Math.max(...quarters.map((q) => q.rect[2])) + 2, Math.max(...quarters.map((q) => q.rect[3])) + 2];
const raster = createRaster(G, box);
const drawnBuildings = [];
const drawnBarriers = []; // every drawn barrier's plan segments [[a, b]]
let triangles = 0;
for (const tile of quarters) {
  // The ground and water drawn, without the skirts under the tile's edges.
  for (const t of tile.triangles) {
    if (t.skirt) continue;
    const code = surfaceOf(t.key, t.material);
    if (code == null) continue;
    addTriangle(raster, t.points.map(([x, h, z]) => [x, -z, h]), code);
    triangles += 1;
  }
  for (const b of tile.buildings) drawnBuildings.push({ rings: b.rings.map((ring) => ring.map(([x, z]) => [x, -z])), plan: b.plan.map(([x, z]) => [x, -z]), base_m: b.base_m, height_m: b.top_m - b.base_m, top_m: b.top_m });
  for (const b of tile.barriers) drawnBarriers.push(barrierLine(b.plan.map(([x, z]) => [x, -z]), tile.id));
}
// Whether the build built the ground at a plan point: a T0 tile holds it.
const quarterBuckets = new Map();
for (const q of quarters) {
  for (let i = Math.floor(q.rect[0] / 50); i <= Math.floor(q.rect[2] / 50); i += 1) for (let j = Math.floor(q.rect[1] / 50); j <= Math.floor(q.rect[3] / 50); j += 1) {
    if (!quarterBuckets.has(`${i},${j}`)) quarterBuckets.set(`${i},${j}`, []);
    quarterBuckets.get(`${i},${j}`).push(q.rect);
  }
}
const builtAt = (p) => (quarterBuckets.get(`${Math.floor(p[0] / 50)},${Math.floor(p[1] / 50)}`) ?? []).some((r) => p[0] >= r[0] && p[0] <= r[2] && p[1] >= r[1] && p[1] <= r[3]);
let surveyed = 0;
for (let k = 0; k < raster.drawn.length; k += 1) {
  if (Number.isNaN(raster.drawn[k])) continue;
  const h = surface.vertexElevation(raster.i0 + (k % raster.nx), raster.j0 + Math.floor(k / raster.nx));
  if (h != null) {
    raster.survey[k] = h;
    surveyed += 1;
  }
}
for (const b of drawnBuildings) eachInside(raster, b.rings, (k) => { raster.building[k] = 1; });
console.log(`read ${quarters.length} T0 tiles of ${fullCells.length} cells: ${triangles} ground triangles, ${drawnBuildings.length} buildings; ${surveyed} grid vertices drawn and surveyed (${seconds()} s)`);

// The map, as the build reads it (passages.mjs readAsDrawn: a drawn
// building passage is a road on the ground, not a tunnel).
const features = readAsDrawn(corrected.mapFeatures, clip).features;
// As the build: a structure way its decks list measured on the ground is a
// ground road, a ground way it measured as a deck between two decks a deck,
// and a ground way it planned as a deck from its hand profile a deck.
const structureOf = (word) => new Set((todo.decks?.decks ?? []).filter((d) => d.structure === word).map((d) => d.key));
const structures = findStructures(features, { onGround: new Set((todo.decks?.decks ?? []).filter((d) => d.status === "on_ground").map((d) => d.key)), between: structureOf("between"), profiled: structureOf("profile") });
const inPlace = (f) => (f.line ?? (f.area ? f.area.flatMap((polygon) => polygon[0]) : f.point ? [f.point] : [])).some((p) => pointInMultiPolygon(p, clip));
const placed = features.filter(inPlace);
const drawnRoads = [];
const roadNodes = new Set();
const mapBuildings = []; // { key, tags, rings }: each drawn map building's footprint
const oneFeatureLines = [];
for (const f of placed) {
  const classified = classify(f);
  const draws = sliceDraws(f, classified, structures);
  // A road, steps or barrier whose line has one point is drawn as nothing
  // (slice-draws.mjs): said, never silent.
  if (classified && ["road", "steps", "barrier"].includes(classified.kind) && !(f.line?.length >= 2)) oneFeatureLines.push(f.source_key);
  if (draws === "road") {
    for (const p of f.line) roadNodes.add(`${p[0]},${p[1]}`);
    if (classified.road_class === "vehicle") drawnRoads.push({ key: f.source_key, line: f.line, width_m: classified.width_m });
  }
  if (draws === "building") {
    const footprint = canonicalMultiPolygon(f.area, { label: f.source_key, round: true, validate: true });
    mapBuildings.push({ key: f.source_key, tags: f.tags, rings: footprint.flat() });
  }
}
if (oneFeatureLines.length) console.log(`not drawn, their line one point long: ${oneFeatureLines.join(" ")}`);
// Each drawn building named by its map object: its footprint, every point
// within the tiles' quantization (suspects.mjs footprintNames,
// FOOTPRINT_TOLERANCE_M). Two map buildings of one footprint are both
// named, and the box is not given either's tags.
const unnamed = [];
const namesOf = footprintNames(mapBuildings);
for (const b of drawnBuildings) {
  const match = namesOf(b.plan);
  b.key = match.length === 1 ? match[0].key : null;
  b.tags = match.length === 1 ? match[0].tags : null;
  if (match.length > 1) b.ambiguous = match.map((m) => m.key);
  if (match.length !== 1) unnamed.push(match.length ? `one footprint, ${match.length} map buildings: ${b.ambiguous.join(", ")}` : `no map building with its footprint at ${b.rings[0][0].map(round3).join(", ")}`);
}
for (const why of unnamed) console.log(`a drawn building not named: ${why}`);
// The build's list of the buildings its never-buried net lifted (todo.json
// buildings_lifted; buildings.mjs boxOnSlope): each drawn one carries its
// lift, so the ground up its box is listed as explained by the net and its
// height compared by the height it was given.
const liftOf = new Map((todo.buildings_lifted ?? []).map((l) => [l.source_key, l]));
for (const b of drawnBuildings) if (b.key && liftOf.has(b.key)) Object.assign(b, { lifted: liftOf.get(b.key), foot_allowance_m: LEVEL0.vertical_tolerance_m });
// The build's measured roof heights (todo.json building_heights;
// docs/HEIGHTS.md): a height it took from the survey is the one it should
// draw; every measurement is signal 4's.
const heightEntries = todo.building_heights?.buildings ?? [];
const heightOf = new Map(heightEntries.map((h) => [h.source_key, h]));
// A build without measured heights has nothing for signal 4: it is not run,
// and its settings are not recorded, so the finder's output is as it was
// before the heights (said only where signal 4 was asked for by name).
// The same for a build without decks (todo.json decks; docs/DECKS.md).
if (!todo.decks) for (const name of DECK_SETTINGS) delete settings[name];
if (!todo.building_heights) {
  if (!todo.decks) signals.delete(4);
  for (const name of ROOF_SETTINGS) delete settings[name];
  if (option("signals")?.split(",").includes("4")) console.log("signal 4: this build lists no measured roof heights (todo.json building_heights): nothing to compare");
}
if (todo.building_heights) console.log(`the build measured ${heightEntries.length} roofs with the survey ${todo.building_heights.survey.id} (flown ${todo.building_heights.survey.flown}; todo.json building_heights): ${heightEntries.filter((h) => h.used === "survey").length} drawn with the survey's height`);
{
  const read = drawnBuildings.filter((b) => b.lifted).length;
  console.log(Array.isArray(todo.buildings_lifted)
    ? `the build's never-buried net lifted ${liftOf.size} building${liftOf.size === 1 ? "" : "s"} (todo.json buildings_lifted); ${read} of them drawn in the level-0 tiles read${liftOf.size > read ? ` (the rest in context cells, or not named by their footprint)` : ""}`
    : "this build's todo.json lists no lifted buildings (buildings_lifted): it is from before the never-buried net; every building's box is read as drawn");
}
console.log(`map: ${features.length} objects, ${placed.length} in the place; ${drawnRoads.length} vehicle roads drawn; ${drawnBuildings.filter((b) => b.key).length} of ${drawnBuildings.length} drawn buildings named (${seconds()} s)`);
if (todo.inferred_looks?.drawn.length) console.log(`buildings with a guessed front (todo.json inferred_looks): ${todo.inferred_looks.drawn.length}, no boxes at level 0: NOT compared with their ground or heights`);

// The tree: its pieces and accepts (what explains a move off the survey),
// its stage.
const treeRoot = option("world") ?? place.world ?? null;
const tree = treeRoot ? loadWorldTree(treeRoot, { origin: place.origin, placeId: place.id, placeCells: fullCells }) : null;
if (tree && option("stage")) throw new Error("--stage: a tree's stage is its own stage.json (docs/SUSPECTS.md); --stage is for a place without a tree");
const stage = tree ? readStage(tree.selection, validateStage) : option("stage") ? validateStage(JSON.parse(readFileSync(option("stage"), "utf8")), option("stage")) : null;
const explanations = [];
const pieceDeclarations = [];
if (explain && tree) {
  for (const [id, file] of Object.entries(tree.pieceFiles)) {
    const piece = readPiece(file, projection);
    const ring = piece.footprint.map(([x, z]) => [x, -z]);
    const declaration = { kind: "piece", id, text: `the piece ${id}`, rings: [ring], allowance_m: (piece.max_move_m ?? 0) + MOVE_TOLERANCE_M };
    declare(raster, declaration);
    pieceDeclarations.push(declaration);
    explanations.push(`the piece ${id}: its footprint, moves up to ${piece.max_move_m} m (declared)`);
  }
  for (const [spot, decision] of Object.entries(tree.decisions)) {
    if (decision.decision !== "accept") continue;
    for (const p of decision.patches ?? []) {
      const [x0, z0, x1, z1] = p.box;
      const ring = [[x0 - MATCH_M, -z1 - MATCH_M], [x1 + MATCH_M, -z1 - MATCH_M], [x1 + MATCH_M, -z0 + MATCH_M], [x0 - MATCH_M, -z0 + MATCH_M]];
      declare(raster, { kind: "accept", id: spot, text: `the accept of ${spot} (its patch at ${p.at.join(", ")})`, rings: [ring], allowance_m: p.size_m + ACCEPT_MARGIN_M });
      explanations.push(`the accept of ${spot}: its patch at ${p.at.join(", ")}, up to ${p.size_m} m`);
    }
  }
}
const pieceAt = (p) => pieceDeclarations.find((d) => pointInRing(p, d.rings[0])) ?? null;
console.log(`explained moves: ${explain ? (explanations.length ? explanations.join("; ") : "none declared") : "none (--no-explain)"}; stage: ${stage ? `${stage.known_missing.length} items known to be missing` : "none declared"}`);

// The signals.
const raws = [];
const counted = {};
const add = (signal, list) => {
  raws.push(...list);
  counted[signal] = (counted[signal] ?? 0) + list.length;
};
if (signals.has(1)) add("1 survey", groundSuspects(raster, settings));
if (signals.has(2)) {
  const buckets = new Map();
  for (const b of drawnBuildings) {
    const xs = b.rings[0].map((p) => Math.floor(p[0] / 50));
    const ys = b.rings[0].map((p) => Math.floor(p[1] / 50));
    for (let i = Math.min(...xs); i <= Math.max(...xs); i += 1) for (let j = Math.min(...ys); j <= Math.max(...ys); j += 1) {
      if (!buckets.has(`${i},${j}`)) buckets.set(`${i},${j}`, []);
      buckets.get(`${i},${j}`).push(b);
    }
  }
  const buildingAt = (p) => (buckets.get(`${Math.floor(p[0] / 50)},${Math.floor(p[1] / 50)}`) ?? []).find((b) => b.rings.reduce((n, ring) => n + (pointInRing(p, ring) ? 1 : 0), 0) % 2 === 1) ?? null;
  // A structure way the build draws as a deck (todo.json decks) is not a
  // structure left undrawn: the decks' family lists it (signal 4).
  const drawnDecks = new Set((todo.decks?.decks ?? []).filter((d) => d.status === "measured" || d.status === "guess").map((d) => d.key));
  const unacted = unactedTags(placed, structures).filter((e) => !(e.why === "structure" && drawnDecks.has(e.feature.source_key)));
  const byGroup = new Map();
  for (const e of unacted) {
    if (!byGroup.has(e.group)) byGroup.set(e.group, []);
    byGroup.get(e.group).push(e);
  }
  add("2 map tags", tagSuspects([...byGroup.values()].flatMap((list) => groupTouching(list)), { raster, roadNodes, buildingAt }));
  add("2 building heights", heightSuspects(drawnBuildings.filter((b) => b.tags).map((b) => ({ key: b.key, tags: b.tags, height_m: b.height_m - LEVEL0.vertical_tolerance_m, top_m: b.top_m, at: centroid([b.rings]), ...(b.lifted ? { lifted: b.lifted } : {}), ...(heightOf.has(b.key) ? { heights: heightOf.get(b.key) } : {}) }))));
}
// The map's barriers, as the build reads them: every barrier line it draws,
// the gates that open them and the roads, paths and steps that cross them
// (build-slice.mjs: openings from every feature; crossers not on a bridge,
// a layer or a structure).
const openings = [];
const crossers = [];
const ways = [];
for (const f of features) {
  const classified = classify(f);
  if (!classified) continue;
  if (classified.kind === "opening") openings.push({ point: f.point, width_m: classified.width_m });
  if (f.line?.length >= 2 && (classified.kind === "road" || classified.kind === "steps")) {
    // A structure way at its class's width (classify.mjs structureWidth, until PHP-141), as the build draws it.
    ways.push({ line: f.line, width_m: classified.kind === "road" && structures.ways.has(f.source_key) ? structureWidth(f.tags).width_m : classified.width_m });
    const t = f.tags;
    if (!((t.bridge != null && t.bridge !== "no") || (t.layer != null && Number(t.layer) !== 0) || structures.ways.has(f.source_key))) crossers.push({ key: f.source_key, line: f.line, width_m: classified.width_m });
  }
}
const mapBarriers = placed.filter((f) => sliceDraws(f, classify(f), structures) === "barrier").map((f) => ({ key: f.source_key, line: f.line, barrier_class: classify(f).barrier_class }));
if (signals.has(2)) {
  const mapBuildings = placed.filter((f) => sliceDraws(f, classify(f), structures) === "building").map((f) => ({ key: f.source_key, rings: f.area.flatMap((polygon) => polygon) }));
  const gaps = barrierGapSuspects(mapBarriers, { buildings: mapBuildings, openings, ways }, settings);
  add("2 barrier gaps", gaps.raws);
  const why = {};
  for (const n of gaps.not_flagged) why[n.why] = (why[n.why] ?? 0) + 1;
  console.log(`barrier ends stopping ${settings.gap_min_m} to ${settings.gap_max_m} m short of a barrier, a building or their own other end: ${gaps.raws.length} flagged (worth a look, not known to be faults)${gaps.not_flagged.length ? `; not flagged: ${Object.entries(why).map(([w, n]) => `${n} with ${w}`).join(", ")}` : ""}`);
}
if (signals.has(4) && todo.building_heights) add("4 roof heights", roofSuspects(heightEntries, settings));
// The build's decks (todo.json decks; docs/DECKS.md): one entry per deck.
if (signals.has(4) && todo.decks) add("4 decks", deckSuspects(todo.decks, settings));
if (signals.has(4) && todo.drive_check) add("4 drive check", driveSuspects(todo.drive_check));
if (signals.has(3)) {
  add("3 steps", stepSuspects(raster, settings));
  add("3 roads", roadSuspects(drawnRoads, raster, settings));
  add("3 buildings", buildingSuspects(drawnBuildings, raster, settings));
  add("3 buildings not fitting their ground", groundOverBuildingSuspects(drawnBuildings, raster, settings));
  // What the build should draw of each barrier: its line less the openings
  // it cuts for a gate on it or a way meeting it, inside the place; and each
  // stretch it cuts for ways meeting it, each way told apart by what it
  // does there (openingWay): both against what the tiles hold.
  // The roads, paths and steps with a node at a point, each way's line on
  // from that node both ways: a way split at a barrier's node goes on in
  // the next, a way passing through a node goes on both ways.
  const nodes = new Map();
  for (const w of ways) {
    w.line.forEach((p, k) => {
      const key = `${p[0]},${p[1]}`;
      if (!nodes.has(key)) nodes.set(key, []);
      if (k < w.line.length - 1) nodes.get(key).push({ line: w.line.slice(k), src: w.line });
      if (k > 0) nodes.get(key).push({ line: w.line.slice(0, k + 1).reverse(), src: w.line });
    });
  }
  const joinedAt = (p) => nodes.get(`${p[0]},${p[1]}`) ?? [];
  // A mapped gate or entrance at a point (within its half width).
  const gateAt = (p) => openings.some((o) => Math.hypot(o.point[0] - p[0], o.point[1] - p[1]) <= o.width_m / 2);
  // A drawn area that a way ending on a barrier goes on into: one holding
  // the point just beyond the end (the way it ran) and not the point just
  // before it (it starts at the barrier). Not a land-use outline (a
  // landuse=* drawn as generic land use: it says what the land is for, not
  // that a way goes on).
  const areaBuckets = new Map();
  for (const f of placed) {
    const c = classify(f);
    if (sliceDraws(f, c, structures) !== "area" || c.material === "area_landuse") continue;
    const pts = f.area.flat(2);
    const [x0, x1] = [Math.min(...pts.map((q) => q[0])), Math.max(...pts.map((q) => q[0]))];
    const [y0, y1] = [Math.min(...pts.map((q) => q[1])), Math.max(...pts.map((q) => q[1]))];
    for (let i = Math.floor(x0 / 50); i <= Math.floor(x1 / 50); i += 1) for (let j = Math.floor(y0 / 50); j <= Math.floor(y1 / 50); j += 1) {
      if (!areaBuckets.has(`${i},${j}`)) areaBuckets.set(`${i},${j}`, []);
      areaBuckets.get(`${i},${j}`).push(f.area);
    }
  }
  const areasAt = (q) => (areaBuckets.get(`${Math.floor(q[0] / 50)},${Math.floor(q[1] / 50)}`) ?? []).filter((area) => pointInMultiPolygon(q, area));
  const areaBeyond = (p, dir, reach) => {
    const before = areasAt([p[0] - dir[0] * reach, p[1] - dir[1] * reach]);
    return areasAt([p[0] + dir[0] * reach, p[1] + dir[1] * reach]).some((area) => !before.includes(area));
  };
  const notReported = {};
  const expected = mapBarriers.map((b) => {
    const gates = barrierOpenings(b.line, openings, []);
    const ungated = gates.length > 0 ? clipLine(b.line, gates, { outside: true }) : [b.line];
    const crossings = barrierCrossings(b.line, crossers);
    const circles = crossings.flatMap((c) => circle(c.point, c.radius_m));
    const lines = (circles.length ? ungated.flatMap((line) => clipLine(line, circles, { outside: true })) : ungated).flatMap((line) => clipLine(line, clip));
    const cut = circles.length ? ungated.flatMap((line) => clipLine(line, circles)).flatMap((line) => clipLine(line, clip)) : [];
    const cutOpenings = cut.map((line) => {
      const by = crossings.filter((c) => distanceToLine(c.point, line) <= c.radius_m + 1e-6);
      const found = [];
      for (const c of by) {
        const angle = (Math.asin(Math.min(1, c.sine)) * 180) / Math.PI;
        const w = found.find((x) => x.key === c.crosser.key);
        if (w) {
          w.angles_deg.push(angle);
          w.crossings.push(c);
        } else found.push({ key: c.crosser.key, width_m: c.crosser.width_m, angles_deg: [angle], crossings: [c], line: c.crosser.line });
      }
      for (const w of found) {
        const half = w.width_m / 2;
        Object.assign(w, openingWay(b.line, w.line, w.crossings.map((c) => c.point), half, {
          connected: joinedAt, gateAt, widthM: w.width_m,
          beyondAt: (p, dir) => areaBeyond(p, dir, half + 1),
        }));
        if (!["along", "dead_end"].includes(w.kind)) (notReported[w.kind] ??= []).push(`${w.key} at ${b.key}`);
      }
      // The gaps the ways that go through need: the build's own openings
      // for their crossings (their footprint on it), never counted.
      const through = found.filter((w) => w.kind === "through").flatMap((w) => w.crossings.flatMap((c) => circle(c.point, c.radius_m)));
      return { line, through, ways: found.map(({ key, width_m, angles_deg, kind, overlap, overlap_m, end }) => ({ key, width_m, angles_deg, kind, overlap, overlap_m, end })) };
    });
    return { ...b, lines, openings: cutOpenings };
  });
  console.log(`ways meeting a barrier where the build opens it, not reported: ${Object.entries(notReported).sort().map(([k, list]) => `${list.length} ${{ through: "going through it", gate: "ending at a mapped gate", continues: "ending where a drawn area goes on beyond", touches: "touching it and leaving on the side they came from", undecided: `not decided (followed 100 m without coming clear of it)` }[k] ?? k}${k === "through" ? "" : ` (${list.join(", ")})`}`).join("; ") || "none"}`);
  add("3 barriers cut", barrierCutSuspects(expected, drawnBarriers, { built: builtAt, pieceAt }, settings));
}
if (signals.has(5)) {
  // A piece the build fails on is listed at its footprint's middle; one of
  // no piece the tree holds here is said, not dropped.
  const centres = new Map(tree ? Object.entries(tree.pieceFiles).map(([id, file]) => [id, centroid([[readPiece(file, projection).footprint.map(([x, z]) => [x, -z])]])]) : []);
  for (const p of todo.pieceFailing ?? []) if (!centres.has(p.piece)) console.log(`the build fails on the piece ${p.piece} (no footprint here to list it at): ${p.why}`);
  add("5 the build's lists", knownSuspects(todo, { pieceAt: (id) => centres.get(id) ?? null }));
}
// Ground findings read against the survey under or beside a mapped deck:
// marked less sure (the survey may have measured the deck or been filled in
// under it), said so, ranked as any other: never dropped, demoted or
// explained.
const decks = mappedDecks(placed, (f) => {
  // A deck at its class's width (classify.mjs structureWidth, until PHP-141), as the build draws it.
  const c = classify(f);
  return c?.kind === "road" ? structureWidth(f.tags).width_m : c?.kind === "steps" ? c.width_m : 0;
});
raws.splice(0, raws.length, ...markLessSure(raws, decks, settings));
console.log(`decks over the ground in the map: ${decks.length}; ground findings under or beside one (survey less sure): ${raws.filter((r) => r.less_sure).length}`);
console.log(`raw suspects: ${Object.entries(counted).map(([k, n]) => `${k} ${n}`).join("; ")} (${seconds()} s)`);

// Names: the map objects nearest a suspect's place (a drawn vehicle road
// first, within its half width and 3 m; then any drawn or special object
// within 10 m), for one with none of its own.
const nameable = [];
for (const f of placed) {
  const classified = classify(f);
  const draws = sliceDraws(f, classified, structures);
  const special = structures.ways.has(f.source_key) || structures.walls.has(f.source_key) || f.tags.man_made != null || f.tags["building:part"] != null;
  if (!draws && !special) continue;
  const lines = f.line ? [f.line] : f.area ? f.area.flatMap((polygon) => polygon.map((ring) => [...ring, ring[0]])) : [];
  if (!lines.length) continue;
  nameable.push({ key: f.source_key, lines, road: draws === "road" && classified.road_class === "vehicle", half: draws === "road" ? classified.width_m / 2 : 0 });
}
const nameBuckets = new Map();
for (const n of nameable) {
  const pts = n.lines.flat();
  const [i0, i1] = [Math.floor((Math.min(...pts.map((p) => p[0])) - 10) / 25), Math.floor((Math.max(...pts.map((p) => p[0])) + 10) / 25)];
  const [j0, j1] = [Math.floor((Math.min(...pts.map((p) => p[1])) - 10) / 25), Math.floor((Math.max(...pts.map((p) => p[1])) + 10) / 25)];
  for (let i = i0; i <= i1; i += 1) for (let j = j0; j <= j1; j += 1) {
    if (!nameBuckets.has(`${i},${j}`)) nameBuckets.set(`${i},${j}`, []);
    nameBuckets.get(`${i},${j}`).push(n);
  }
}
const nearObjects = (p) => (nameBuckets.get(`${Math.floor(p[0] / 25)},${Math.floor(p[1] / 25)}`) ?? [])
  .map((n) => ({ n, d: Math.min(...n.lines.map((line) => distanceToLine(p, line))) - n.half }));
const name = (raw) => {
  const near = nearObjects(raw.at);
  const road = near.filter(({ n, d }) => n.road && d <= 3).sort((a, b) => a.d - b.d || (a.n.key < b.n.key ? -1 : 1));
  const other = near.filter(({ n, d }) => !road.some((r) => r.n === n) && d <= 10).sort((a, b) => a.d - b.d || (a.n.key < b.n.key ? -1 : 1));
  return { osm: [...road, ...other].slice(0, 3).map(({ n }) => n.key) };
};
const where = (p) => {
  const [lon, lat] = projection.toLonLat(p);
  return { cell: cellOfPlan(projection, p), location: locationOfPlan(projection, p), lat, lon };
};
const compass = ([de, dn]) => ((Math.atan2(de, dn) * 180) / Math.PI + 360) % 360;
// A suggested view: along a road (15 m back), at a wall or into a mouth
// (its direction, from 15 m), or from the nearest drawn vehicle road within
// 60 m, looking at the place; none otherwise.
const view = (raw) => {
  if (raw.dir) {
    const from = [raw.at[0] - 15 * raw.dir[0], raw.at[1] - 15 * raw.dir[1]];
    return { from_x: round3(from[0]), from_z: round3(-from[1]), heading_deg: round3(compass(raw.dir)) };
  }
  let best = null;
  for (const road of drawnRoads) {
    for (let e = 1; e < road.line.length; e += 1) {
      const [a, b] = [road.line[e - 1], road.line[e]];
      if (Math.min(a[0], b[0]) > raw.at[0] + 60 || Math.max(a[0], b[0]) < raw.at[0] - 60 || Math.min(a[1], b[1]) > raw.at[1] + 60 || Math.max(a[1], b[1]) < raw.at[1] - 60) continue;
      const d = [b[0] - a[0], b[1] - a[1]];
      const t = Math.max(0, Math.min(1, ((raw.at[0] - a[0]) * d[0] + (raw.at[1] - a[1]) * d[1]) / (d[0] ** 2 + d[1] ** 2 || 1)));
      const p = [a[0] + t * d[0], a[1] + t * d[1]];
      const dist = Math.hypot(raw.at[0] - p[0], raw.at[1] - p[1]);
      if (dist <= 60 && (!best || dist < best.dist)) best = { p, dist };
    }
  }
  if (!best || best.dist < 2) return null;
  return { from_x: round3(best.p[0]), from_z: round3(-best.p[1]), heading_deg: round3(compass([raw.at[0] - best.p[0], raw.at[1] - best.p[1]])) };
};
// Explained, set apart, ranked; joined; ordered within each family.
const all = orderSuspects(joinSuspects(classify3(raws, { stage, pieceAt }), { name, place: where, view, settings }));
const built = new Set(fullCells);
// A suspect whose look-at point lies in no cell the build built (a map
// object reaching past them) is filed in the nearest built cell's list,
// under "outside", and every summary above it names it.
const cellCentre = new Map(fullCells.map((c) => {
  const [i, j] = indexOf(c);
  return [c, projection.toPlan([(i + 0.5) * 180 / 65536 - 180, (j + 0.5) * 180 / 65536 - 90])];
}));
for (const s of all) {
  if (built.has(s.cell)) continue;
  const p = [s.look_at.x, -s.look_at.z];
  s.outside = s.cell;
  s.cell = fullCells.reduce((best, c) => (!best || Math.hypot(cellCentre.get(c)[0] - p[0], cellCentre.get(c)[1] - p[1]) < Math.hypot(cellCentre.get(best)[0] - p[0], cellCentre.get(best)[1] - p[1]) ? c : best), null);
}
const ranked = all.filter((s) => s.class === "ranked");
const lists = topLists(ranked, { perCell: settings.per_cell, top: settings.top });
const explainedGroups = apartGroups(all.filter((s) => s.class === "explained"), (s) => s.explained_by.text);
const setApartGroups = apartGroups(all.filter((s) => s.class === "set_apart"), (s) => s.known_missing);
const byKind = kindTable(all);

writeFileSync(join(buildDir, "suspects.json"), stableJson({
  format: SUSPECTS_FORMAT, version: 1, build, settings, signals: [...signals].sort(), explained: explain ? explanations : null, stage,
  counts: { ranked: ranked.length, explained: all.length - ranked.length - all.filter((s) => s.class === "set_apart").length, set_apart: all.filter((s) => s.class === "set_apart").length, outside_cells_built: all.filter((s) => s.outside).length, raw: counted },
  by_kind: byKind, families: Object.fromEntries(Object.entries(lists.families).map(([f, l]) => [f, { counts: l.counts, measured: l.measured.map((s) => s.id), unmeasured: l.unmeasured.map((s) => s.id), largest_not_shown: l.largest_not_shown }])),
  top: lists.top.map((s) => s.id), top_unmeasured: lists.unmeasured.map((s) => s.id), cut_by_cell_cap: lists.cut,
  explained_by: explainedGroups, set_apart_by: setApartGroups, suspects: all,
}));
if (tree) {
  const failures = writeSuspects(tree.selection, { cells: fullCells, suspects: all, build, stage, settings });
  for (const why of failures) console.log(`  not written: ${why}`);
  // A list edited by hand is not overwritten: the run says so and exits 1
  // (as pipeline/world-lists.mjs does). The build is never failed by it.
  if (failures.length) process.exitCode = 1;
  console.log(`world tree ${tree.root}: suspect lists written for ${fullCells.length} cells${failures.length ? `; ${failures.length} problems (above)` : ""}`);
}
const line = (s, k) => `${String(k + 1).padStart(3)}. ${s.failure ? "(fails the build)" : s.measured ? `${String(s.score).padStart(8)}${s.less_sure ? " (survey less sure here: a deck)" : ""}` : s.flag ? "(worth a look)" : "  (guess)"}  ${s.id}  ${s.look_at.location}: ${s.reason}`;
const bySurvey = all.filter((s) => s.class === "explained" && s.explained_by?.kind === "survey").length;
console.log(`${ranked.length} ranked, ${all.filter((s) => s.class === "explained").length} explained (${all.filter((s) => s.class === "explained" && s.explained_by?.kind === "net").length} of them by the build's never-buried net,${bySurvey ? ` ${bySurvey} by the survey's height the build drew,` : ""} the rest by a declaration), ${all.filter((s) => s.class === "set_apart").length} set apart by the stage, ${all.filter((s) => s.outside).length} outside the cells built; ${seconds()} s`);
// What happened to each kind of finding: a statement, printed every run.
for (const line of kindTableLines(byKind)) console.log(line);
for (const s of all.filter((x) => x.outside)) console.log(`  outside the cells built (in cell ${s.outside}; listed with cell ${s.cell}): ${s.id} (${s.class}): ${s.reason}`);
for (const [family, l] of Object.entries(lists.families)) {
  console.log(`${FAMILIES[family].words} (${family}): ${l.counts.measured} measured${l.counts.less_sure ? ` (${l.counts.less_sure} of them where the survey is less sure: under or beside a mapped deck)` : ""}, ${l.counts.unmeasured} not measured${l.counts.flags ? ` (${l.counts.flags} of them worth a look, not known to be faults)` : ""}`);
  l.measured.forEach((s, k) => console.log(line(s, k)));
  const flags = l.unmeasured.filter((s) => s.flag);
  const guesses = l.unmeasured.filter((s) => !s.flag);
  if (flags.length) console.log(`  worth a look, not known to be faults: ${flags.map((s) => `${s.id} (${s.size_m} m)`).join(", ")}${l.counts.flags > flags.length ? `, … (${l.counts.flags} in all)` : ""}`);
  if (guesses.length) console.log(`  size not measured, a guess: ${guesses.map((s) => s.id).join(", ")}${l.counts.unmeasured - l.counts.flags > guesses.length ? `, … (${l.counts.unmeasured - l.counts.flags} in all)` : ""}`);
  if (l.largest_not_shown) console.log(`  the largest not shown above: ${l.largest_not_shown.id}, ${l.largest_not_shown.size_m}, in ${l.largest_not_shown.cell}`);
}
console.log("explained by a declaration or by the never-buried net:");
for (const g of explainedGroups) console.log(`  ${g.by}: ${g.count}, the largest ${g.largest_m != null ? `${g.largest_m} m` : "not measured"}: ${g.largest.map((s) => `${s.id} ${s.measured ? `${s.size_m} m` : "(not measured)"}`).join(", ")}`);
console.log("set apart by the stage:");
for (const g of setApartGroups) console.log(`  ${g.by}: ${g.count}, the largest ${g.largest_m != null ? `${g.largest_m} m` : "not measured"}${g.not_measured ? ` (${g.not_measured} not measured)` : ""}: ${g.largest.map((s) => `${s.id} ${s.measured ? `${s.size_m} m` : "(not measured)"}`).join(", ")}`);
for (const c of lists.cut) console.log(`  cut by the cap of ${settings.per_cell} a cell: ${c.not_shown} in ${c.cell} (${c.family}), the worst not shown ${c.worst.id} (${c.worst.score})`);
console.log(`top ${lists.top.length}, taking turns across the families (no score is compared across them):`);
lists.top.forEach((s, k) => console.log(line(s, k)));
