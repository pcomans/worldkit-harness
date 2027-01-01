import { createHash } from "node:crypto";
import { intersect } from "../lib/booleans.mjs";
import { area, centroid, pointInMultiPolygon, rectangle } from "../lib/geometry.mjs";
import { readPlaceMap } from "../lib/osm.mjs";
import { placeWater, surveyWater, validatePlace } from "../lib/place.mjs";
import { placeLand } from "../lib/piers.mjs";
import { blockCells, placeGridCells, readSeaRecord } from "../lib/place-cells.mjs";
import { columns, indexOf as cellIndex } from "../lib/quad-grid.mjs";
import { keepOffMm, tileLinesMm } from "../lib/tiles3d-write.mjs";
import { createProjection } from "../lib/projection.mjs";
import { round3 } from "../lib/util.mjs";
import { correctSurvey, goneBuilding, hidesGround, lowestAlong, openHits, wallDistance } from "../lib/ground-at-buildings.mjs";
import { groundHits, joined } from "../lib/ground-hits.mjs";
import { createTerrainSurface } from "../lib/terrain-surface.mjs";
import { deckWays, raisedWays } from "../lib/decks.mjs";
import { aboutBlock } from "../lib/reach.mjs";
import { retainForLand } from "../lib/structure-models.mjs";
import { findStructures } from "../lib/structures.mjs";
import { loadPlaceTerrain } from "../lib/terrain-raster.mjs";
import { basinSquares, basinsOf, findBasinWater } from "../lib/basin-water.mjs";
import { findSmoothFaces, rockOrMade } from "../lib/smooth-faces.mjs";
import { FACES, findUnmappedWalls, groundAtFaces, steepSpots, steepSquares, takenByMap } from "../lib/unmapped-walls.mjs";
import { compareSourceKeys } from "../lib/util.mjs";
import { readPlaceInventory } from "../lib/deck-inventory.mjs";
import { checkFootprints, pieceGround, pieceMesh, readPiece } from "../lib/pieces.mjs";
import { readTree } from "./read-world.mjs";
import { placeLockRefusal } from "../../tools/machine-lock.mjs";

export class UsageError extends Error {
  name = "UsageError";
}

/** given(name): the value of the option --name=, or undefined. */
export const givenIn = (args) => (name) => args.find((arg) => arg.startsWith(`--${name}=`))?.slice(name.length + 3);

/** What is asked of the place's plan points and outlines. clip: its land as
 * built from; wholeLand: all of it. */
export function siteQueries({ clip, wholeLand }) {
  return {
    // A plan point on the place's land: inside its outline.
    inPlace: (p) => pointInMultiPolygon(p, clip),
    // A mapped building of the place that is another block's: what the world
    // tree holds for it is not judged here.
    elsewhere: ({ area: footprint }) => pointInMultiPolygon(centroid(footprint), wholeLand) && !pointInMultiPolygon(centroid(footprint), clip),
  };
}

/** What a build is asked for: { args, given, gradeTolerance, recipe, out,
 * started, assets: the world's own asset folder, or undefined for the checkout's }. */
export function readArgs({ args, observer, command }) {
  // The options the build knows: refused, named, before anything is read
  // when one is not among them or one that takes a value has none (never
  // ignored: an option ignored gives a build other than the one asked for).
  const VALUED = ["cells", "block", "start", "context-beyond", "context-centre", "world"];
  for (const arg of args.filter((a) => a.startsWith("--"))) {
    const name = arg.slice(2).split("=")[0];
    if (name === "grade") continue;
    if (!VALUED.includes(name)) {
      throw new UsageError(`build-slice: unknown option --${name}: the options are ${[...VALUED.slice(0, 5).map((v) => `--${v}=`), "--grade[=]", ...VALUED.slice(5).map((v) => `--${v}=`)].join(", ")}`);
    }
    if (!arg.includes("=")) {
      throw new UsageError(`build-slice: --${name} takes a value: --${name}=<value>`);
    }
  }
  const grade = args.find((arg) => arg === "--grade" || arg.startsWith("--grade="));
  const gradeTolerance = grade == null ? null : grade.includes("=") ? Number(grade.slice(8)) : 0.01;
  if (grade && !(gradeTolerance > 0)) throw new Error(`--grade: the tolerance must be positive, not ${grade.slice(8)}`);
  const given = givenIn(args);
  if (given("cells") != null && given("block") != null) throw new UsageError("build-slice: --cells or --block, not both");
  if (given("start") != null && given("block") != null) throw new UsageError("build-slice: --start is for a whole place: a block's build finds a road to start on itself");
  const [recipe, out] = args.filter((arg) => !arg.startsWith("--"));
  // A real place is built only under the machine lock (docs/PRACTICES.md, Running the tests).
  const refusal = recipe && placeLockRefusal(recipe, command);
  if (refusal) throw new UsageError(refusal);
  const started = performance.now();
  observer.begin?.(recipe);
  return { args, given, gradeTolerance, recipe, out, started };
}

/** Read and validate the place, survey, map and requested grid. */
export async function readSite({ run: { args, given, gradeTolerance, recipe, out, started, assets }, inputs }) {
  // --block names its cells once the place's are known (below).
  let cellsNamed = given("cells");
  const option = (name) => (name === "cells" ? cellsNamed : given(name));
  const { placePath, downloadId, place } = inputs.recipe(recipe);
  validatePlace(place, { files:false, path:placePath });
  validatePlace(place, { path: placePath });
  // The water level in metres, or null where the place says "none" (no water drawn).
  const water = placeWater(place);
  const projection = createProjection(place.origin);
  // Not yet on the halving grid (PHP-218), refused by name rather than built
  // another way: context cells.
  for (const name of ["context-beyond", "context-centre"]) if (option(name) != null) throw new Error(`--${name}: context cells are NOT YET BUILT on the halving grid (PHP-218)`);
  // The place's public inventory of structures (docs/DECKS.md, The inventory
  // of structures): read at its pin (refused when the file is not the one
  // pinned), listed against the decks below; it draws nothing.
  const inventory = place.structure_inventory ? readPlaceInventory(place, placePath) : null;
  // The place's land, its outline (place.json) and the piers the survey
  // holds (piers.mjs, docs/PLACE.md Piers), is `clip` below, read once the
  // map is.
  // Fingerprint exactly the bytes used for grading, even for a place
  // without a fetch receipt. Separate surveys have separate rasters.
  const terrainHashes = [];
  const observe = gradeTolerance != null
    ? data => terrainHashes.push(createHash("sha256").update(data).digest("hex")) : undefined;
  const raster = loadPlaceTerrain(place, surveyWater(place), observe);
  const surface = createTerrainSurface({ raster, projection, gridM: place.terrain_grid_m });
  // The place's sea cells (docs/PLACE.md, sea_area): the halving grid's cells
  // (T2, grid level 16, each 16/<x>/<y>) the sea area takes in whole, off the
  // place's land (a grid cell meeting the land is a land cell), that the
  // map's coastline says are water and in which nothing is mapped but water
  // and what may stand in the sea (sea-area.mjs). Each is built as the water
  // at the water level at every tile level (outside the outline, all of it is
  // the sea outside, slice.mjs); a deck standing in one is drawn (deckInPlace,
  // below), nothing else standing in it is. A water cell holding anything that
  // refuses it (an unresolved pier, water with a key not known) is refused:
  // not built, so unknown ground, and listed by kind (todo.json sea_area);
  // what such a cell becomes is the owner's decision. A cell the map cannot
  // place on either side of the coastline is undecided: not built either, and
  // listed with why (a shore cell that is mostly water is built as sea too,
  // with no deck); so is one whose nearest coastline lies past the map
  // extract's edge (a coastline the extract left out could be nearer). The
  // map extract must have been cut to take the whole sea area in (its record,
  // below), so the cells' map is all in it.
  // An outline touching a water cell (on its line, under a millimetre off)
  // would stand the land's ground on the line, with a skirt down to the
  // water, where a sea cell's tiles have only the water: the border the two
  // cells' tiles share would not match (tests/slice-check.mjs; the build's
  // own ground check passes it, the skirt closing the step); such a cell is
  // not built, said and listed (todo.json sea_area.touched). The
  // outline's vertices and the cell lines are whole millimetres in plan
  // (placeClip rounds, lineX/lineY round), but a slanted edge between two
  // vertices can pass a cell's corner at any distance: the cell grown by
  // half a millimetre refuses an outline on its line or passing within half
  // a millimetre of it.
  // The map extract's record (place-cells.mjs readSeaRecord; docs/FETCH.md),
  // refused before the map is read when it does not take the sea area in.
  const seaRecord = readSeaRecord(place, placePath, projection);
  // The map, read once (after the record says it is the one cut to take the
  // sea area in): the place's piers and the sea area's cells are found on
  // it, and every shape the build draws comes from it.
  // Reserve reviewed outlines before the terrain and massing steps. Carry
  // the source features through the land cache, never an asset index.
  const reserved = new Set((place.structures ?? []).flatMap(({ id, bench }) => [id, bench]));
  const structureFeatures = [];
  let mapFeatures = [];
  for (const f of readPlaceMap(place, projection, raster)) {
    const selected = reserved.has(f.source_key);
    if (selected) structureFeatures.push(f);
    if (!selected || retainForLand(f.tags)) mapFeatures.push(f);
  }
  // Coverage selects features and cells. Terrain excludes structural decks.
  let { land: clip, terrainClip, piers, openWater } = placeLand(place, projection, mapFeatures, placePath, structureFeatures);
  if (openWater.squares) console.log(`open water inside the outline without a survey, drawn as sea (todo.json open_water_without_survey): ${openWater.squares} squares, ${Math.round(openWater.area_m2)} m²`);
  for (const { key, kind } of openWater.standing) console.log(`open water without a survey: ${key} (${kind}) stands in it: not land`);
  for (const { code, why } of openWater.kept) console.log(`open water without a survey: square ${code} stays land: ${why}`);
  if (water != null) console.log(`piers: ${piers.decks.length} decks, ${piers.refused.length} unresolved outside or without geometry (todo.json piers)`);
  for (const { key, tag, why } of piers.refused) console.log(`piers: ${key} (${tag}) unresolved: ${why}`);
  // The place's grid cells, land and sea, and where a deck is in the place
  // (place-cells.mjs placeGridCells, the one meaning the derive step reads
  // too); the halving grid's plan lattice, its lines whole millimetres,
  // computed once, shared by neighbours and by every level.
  const { lattice, landGridCells, seaArea, seaCodes, seaRects, gridIdAt, deckInPlace } = placeGridCells({ place, projection, clip, features: mapFeatures, seaRecord });
  if (seaArea) {
    // Said loud, each refused cell with what is mapped in it, and counted by
    // kind (todo.json sea_area).
    const byKind = (list) => {
      const n = {};
      for (const { features } of list) for (const kind of new Set(features.filter((f) => f.role !== "land").map((f) => f.kind))) n[kind] = (n[kind] ?? 0) + 1;
      return Object.fromEntries(Object.entries(n).sort(([a], [b]) => (a < b ? -1 : 1)));
    };
    seaArea.refused_by_kind = byKind(seaArea.refused.map(({ features }) => ({ features: features.filter((f) => f.role === "refuses") })));
    seaArea.standing = seaArea.standing.filter(({ code }) => seaArea.sea.includes(code));
    seaArea.standing_by_kind = byKind(seaArea.standing);
    // Each standing object once, with the sea cells it stands in: the steps
    // that will draw it work on the object, not the cell.
    const objects = new Map();
    for (const { code, features } of seaArea.standing) {
      for (const f of features) {
        if (!objects.has(f.key)) objects.set(f.key, { key: f.key, kind: f.kind, cells: [], ...(f.leaves_extract ? { leaves_extract: true } : {}) });
        objects.get(f.key).cells.push(code);
      }
    }
    seaArea.standing_objects = [...objects.values()].sort((a, b) => compareSourceKeys(a.key, b.key));
    console.log(`sea area: ${seaArea.cells} cells off the outline: ${seaArea.sea.length} sea, ${seaArea.shore.length} shore (${seaArea.shore_built.length} of them mostly water, built as sea), ${seaArea.land.length} land, ${seaArea.undecided.length} UNDECIDED, ${seaArea.touched.length} water cells TOUCHED by the outline, ${seaArea.refused.length} water cells REFUSED, not built (todo.json sea_area): ${Object.entries(seaArea.refused_by_kind).map(([kind, n]) => `${kind} in ${n}`).join("; ") || "none"}`);
    // The objects standing in sea cells (owner, 2026-11-25: "sea, plus what
    // stands on it"): the cell is sea; a structure is one object for the
    // whole place, solved by the steps that draw it, never cell by cell. A
    // deck is drawn there by the deck planner (deckInPlace, below; its listing
    // in todo.json decks); nothing else standing in a sea cell is drawn yet.
    console.log(`sea area: objects standing in ${seaArea.standing.length} sea cells (todo.json sea_area.standing; a deck among them is drawn, todo.json decks; nothing else standing there is): ${Object.entries(seaArea.standing_by_kind).map(([kind, n]) => `${kind} in ${n}`).join("; ") || "none"}`);
    for (const { key, kind, cells: standsIn } of seaArea.standing_objects) console.log(`sea area: ${key} (${kind}) stands in the sea cells ${standsIn.join(", ")}`);
    for (const { key, kind } of seaArea.standing_objects.filter((o) => o.leaves_extract)) console.log(`sea area: structure incomplete in the extract: ${key} (${kind}) runs past the map extract's edge; parts of it lying wholly outside are not in the map`);
    for (const ring of seaArea.clockwise_rings) console.log(`sea area: COASTLINE DATA ERROR: the closed ring ${ring.join(", ")} is wound clockwise (water inside, land outside); the cells it decides are undecided`);
    for (const code of seaArea.touched) console.log(`sea area: cell ${code} is water and TOUCHED by the outline (not built, unknown ground): the outline lies on its line, or under a millimetre off; the land's tiles would stand ground on the line, skirted down to the water, where a sea cell's tiles have only the water, so the border the two cells' tiles share would not match; keep the outline at least a millimetre off the line`);
    for (const { code, why } of seaArea.undecided) console.log(`sea area: cell ${code} is UNDECIDED (not built, unknown ground): ${why}`);
    for (const { code, features } of seaArea.refused) console.log(`sea area: cell ${code} is water and REFUSED (not built, unknown ground): ${features.filter((f) => f.role === "refuses").map((f) => `${f.key} (${f.keys?.join(", ") ?? f.why})`).join("; ")}`);
  }
  // The place's cells in code order, a sea area or not: the default start
  // (below) is the middle of this list, so it must not hang on the order the
  // cells were found in.
  const placeCodes = landGridCells.map(cell => cell.id).sort();
  const cellRect = (i,j) => lattice.rect(16,i,j);
  // The sea cells by grid id (16/<x>/<y>).
  const isSea = new Set(seaCodes);
  // The halving grid's cells built (T2, grid level 16): those --cells names,
  // each refused by name unless it is one (16/<x>/<y>, named once) meeting
  // the place's land or a sea cell; without it, every one whose rectangle
  // meets the place's land, and every sea cell. Their lines are the plan
  // lattice's (above).
  // Per tile side [west, south, east, north], how far ground stays off it so
  // the writer stores it off the side (tiles3d-write.mjs keepOffMm, D25): the
  // mesher's band (far-mesh.mjs) and offSides take it.
  const keepOffOf = (L, x, y) => keepOffMm(lattice.rect(L, x, y), tileLinesMm(L, x, y, projection));
  const rectM = (rectMm) => rectangle(...rectMm.map((v) => v / 1000));
  const gridCells = [];
  if (given("block") != null) cellsNamed = blockCells(given("block"), new Set([...landGridCells.map((cell) => cell.id), ...seaCodes]), lattice).join(",");
  if (option("cells") != null) {
    const refuse = (why) => {
      throw new Error(`--cells=${option("cells")}: ${why}`);
    };
    const form = "--cells names the halving grid's cells (T2, grid level 16), each 16/<x>/<y>, as the build's \"grid cells\" line names them";
    const named = new Set();
    for (const id of option("cells").split(",")) {
      if (/^[23456789CFGHJMPQRVWX]{8}\+?$/u.test(id)) refuse(`${id} is a plus-code cell, no longer a unit the build builds: ${form}`);
      const m = /^16\/(\d+)\/(\d+)$/u.exec(id);
      if (!m || id !== `16/${Number(m[1])}/${Number(m[2])}` || Number(m[2]) >= 2 ** 16 || Number(m[1]) >= columns(16, Number(m[2]))) refuse(`${id} is not a grid cell: ${form}`);
      if (named.has(id)) refuse(`${id} is named twice`);
      named.add(id);
      const [x, y] = [Number(m[1]), Number(m[2])];
      const rect = lattice.rect(16, x, y);
      if (!isSea.has(id) && !(area(intersect(rectM(rect), clip)) > 0)) refuse(`the grid cell ${id} does not meet the place's land: nothing of it to build`);
      gridCells.push({ id, x, y, rect });
    }
    gridCells.sort((a, b) => a.y - b.y || a.x - b.x);
  } else {
    gridCells.push(...landGridCells);
    if (gridCells.length === 0) throw new Error("no cell of the halving grid meets the place's land");
    for (const id of seaCodes) {
      const [x, y] = id.split("/").slice(1).map(Number);
      gridCells.push({ id, x, y, rect: seaRects.get(id) });
    }
    gridCells.sort((a, b) => a.y - b.y || a.x - b.x);
  }
  console.log(`grid cells (T2, grid level 16): ${gridCells.length}, from ${gridCells[0].id} to ${gridCells.at(-1).id}${option("cells") == null ? "" : " (given by --cells)"}`);
  // A block is solved from the place inside its cells and the ring round
  // them alone: what lies past the ring is another block's to solve. The
  // ring's outer side is then the edge of a place, so what is drawn there
  // is not what its own block draws; the join leaves the ring out.
  const [wholeLand, outline] = [clip, terrainClip];
  if (given("block") != null) {
    const held = gridCells.flatMap((cell) => rectM(cell.rect));
    [clip, terrainClip] = [intersect(clip, held), intersect(terrainClip, held)];
  }
  const mapped = findStructures(mapFeatures), decks = deckWays(mapFeatures, mapped);
  const about = given("block") == null ? mapFeatures : aboutBlock(mapFeatures, gridCells.map((cell) => cell.rect.map((v) => v / 1000)), [...decks, ...raisedWays(mapFeatures, mapped)].map((d) => d.feature));
  // Each building's lowest ground as the survey reads it: what a roof was measured over (roof-heights.mjs).
  const surveyBases = new Map(about.filter(hidesGround).map((f) => [f.source_key, lowestAlong(f.area, raster, projection)]));
  // The buildings' own part of the survey, kept from the ground beside them. What is saved from it is another survey's.
  // The land is made without the buildings' folders: none of them can change it.
  const { buildingFolders: _, buildingFiles: __, lookFiles: ___, memberFiles: ____, ...land } = readTree({ option, place, placeCodes, seaCodes }) ?? {};
  const tree = land.root ? land : null;
  // The place's hand-made pieces (docs/PIECES.md): each owns the ground in
  // its footprint (the graded field takes its ground there) and ships its
  // solids in the tile of the quarter holding its footprint's centroid.
  const everyPiece = Object.entries(tree?.pieceFiles ?? {}).map(([id, file]) => {
    const piece = readPiece(file, projection);
    if (piece.id !== id) throw new Error(`${tree.pieceFolders.get(id).folder}: its piece.json is the piece "${piece.id}" (a piece's folder is named by its id)`);
    return { piece, ground: pieceGround(piece), mesh: pieceMesh(piece) };
  });
  checkFootprints(everyPiece.map((p) => p.piece));
  // Walls the map lacks are looked for where they are fitted: in a graded build.
  const surveyAt = (x, y) => raster.sampleLonLat(...projection.toLonLat([x, y]));
  const steep = gradeTolerance == null ? null : steepSpots(gridCells.filter((cell) => !isSea.has(cell.id)).map((cell) => cell.rect.map((v) => v / 1000)), surveyAt);
  const basins = basinsOf(about);
  const standing = about.filter(hidesGround).map((f) => f.area);
  const { hits = null, fine, returns, reason } = await groundHits({ placePath, downloadId, origin: place.origin, footprints: [...standing, ...about.filter(goneBuilding).map((f) => f.area)], steep: steepSquares(steep ?? []), basins: steep ? basinSquares(basins) : [] });
  const { open, built, ...corrected } = correctSurvey({ raster, projection, mapFeatures: about, hits });
  if (corrected.atFoot.size) mapFeatures = mapFeatures.map((f) => corrected.atFoot.get(f.source_key) ?? f);
  for (const [key, { line }] of corrected.atFoot) if (line) console.log(`the garage door at the end of ${key} (docs/GRADING.md): set at its ramp's foot, up to 2 m in front of its mapped place`);
  console.log(`the survey beside buildings (docs/GRADING.md): ${hits ? `${corrected.beside.moved} of its pixels moved over 0.1 m, the most ${round3(corrected.beside.most_m)} m, by ${hits.length / 3} ground hits` : `left as it is (${reason})`}`);
  for (const { source_key, moved, most_m, left } of corrected.gone) console.log(`the survey where ${source_key} stood (docs/GRADING.md; todo.json gone_buildings): the map says it is gone; ${moved} pixels INVENTED from the ground round it, by ${round3(most_m)} m at most${left ? `; ${left} left as surveyed, too far from any ground hit` : ""}`);
  if (corrected.goneTooLong.length) console.log(`buildings the map says are gone, longer than two blocks both see, their ground LEFT as surveyed (docs/GRADING.md): ${corrected.goneTooLong.join(", ")}`);
  for (const { way, level_m, most_m, over } of corrected.raised) console.log(`the survey behind the garage door of ${way} (docs/GRADING.md): ${most_m ? `raised to ${round3(level_m)} m, by ${round3(most_m)} m at most${over.length ? `, under ${over.join(", ")} too` : ""}` : `stands at ${round3(level_m)} m, nothing raised`}`);
  const pieceSites = [...everyPiece.map(({ ground }) => ground.footprint), ...corrected.gone.map(({ area }) => area)];
  const unmapped = hits && steep ? findUnmappedWalls({ spots: steep, heightAt: surveyAt, hits: open, all: hits, toBuilding: wallDistance(standing, FACES.run_on_m), taken: takenByMap(about, decks, pieceSites) }) : { walls: [], left: {} };
  const lined = hits && steep ? findSmoothFaces({ spots: steep, hits: joined([open, openHits(fine, { open, built }, standing)]), taken: rockOrMade(about, pieceSites) }) : { faces: [], left: {} };
  const pools = hits && steep ? findBasinWater({ basins, hits: open, returns }) : { waters: [], left: {} };
  mapFeatures.push(...unmapped.walls, ...lined.faces, ...pools.waters);
  const atFaces = unmapped.walls.length ? groundAtFaces({ raster, written: corrected.written, projection, walls: unmapped.walls, hits: open, features: about, gone: corrected.gone.map(({ area }) => area) }) : { moved: 0, most_m: 0 };
  console.log(`walls the map lacks (docs/MAPPED_WALLS.md; todo.json unmapped_walls): ${hits && steep ? `${unmapped.walls.length} lines, ${round3(unmapped.walls.reduce((sum, w) => sum + w.found.length_m, 0))} m, INVENTED on measured steps; steep spots left as they are: ${Object.entries(unmapped.left).map(([why, n]) => `${n} ${why}`).join(", ") || "none"}; the ground beside them drawn again from the hits on its own side: ${atFaces.moved} pixels, by ${round3(atFaces.most_m)} m at most` : `not looked for (${reason ?? "not a graded build"})`}`);
  console.log(`lined slopes (docs/MAPPED_WALLS.md; todo.json lined_slopes): ${hits && steep ? `${lined.faces.length} faces, ${round3(lined.faces.reduce((sum, f) => sum + f.found.area_m2, 0))} m2 in plan, as smooth as concrete by the survey, their concrete INFERRED; steep ground left as it is, m2: ${Object.entries(lined.left).map(([why, n]) => `${n} ${why}`).join(", ") || "none"}` : `not looked for (${reason ?? "not a graded build"})`}`);
  console.log(`water in basins (docs/GRADING.md, Inland water; todo.json basin_water): ${hits && steep ? `${new Set(pools.waters.map((w) => w.found.basin)).size} of ${basins.length} mapped basins hold water, in ${pools.waters.length} pools, by the survey; the others: ${Object.entries(pools.left).map(([why, n]) => `${n} ${why}`).join(", ") || "none"}` : `not looked for (${reason ?? "not a graded build"})`}`);
  if (observe) terrainHashes.push(createHash("sha256").update(JSON.stringify([corrected.written, [...corrected.atFoot]])).digest("hex"));
  const { inPlace, elsewhere } = siteQueries({ clip, wholeLand });
  // A plan point (metres) in a grid cell built: by the lattice's lines.
  const builtIds = new Set(gridCells.map((cell) => cell.id));
  const inBuilt = (p) => builtIds.has(gridIdAt(p));
  // Where a deck is planned and drawn (docs/DECKS.md, Where a deck is drawn):
  // deckInPlace (above), anywhere in the place's grid cells, built here or
  // not. A deck leaving them ends at the place's edge. Its square in the
  // world tree is still read on the outline (inPlace, deckSquare below).
  // The land the build builds: the place's, within the grid cells built.
  const builtLand = given("cells") == null ? clip : intersect(clip, gridCells.flatMap((cell) => rectM(cell.rect)));
  const codes = placeCodes.filter(code => builtIds.has(code));
  const startable = codes;

  return {
    assets, structureFeatures, downloadId, args, gradeTolerance, option, out, started, placePath, builtLand, place, water, projection, inventory, raster, surface, surveyBases, garageEnds: corrected.raised.map((r) => r.end), garages: corrected.raised.filter((r) => r.most_m), surveyCorrected: corrected, groundSeen: corrected.ground, unmappedWalls: unmapped.walls, linedSlopes: lined.faces, basinWater: pools.waters, goneBuildings: corrected.gone, terrainHashes, cellRect, cellIndex, mapFeatures, clip,
    elsewhere, wholeLand, outline, terrainClip, piers, openWater, placeCodes, lattice, seaArea, seaCodes, seaRects, gridIdAt, deckInPlace, isSea, keepOffOf, rectM, gridCells, builtIds,
    inBuilt, inPlace, codes, startable, tree, everyPiece,
  };
}
