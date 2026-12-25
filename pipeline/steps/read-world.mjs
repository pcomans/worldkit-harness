import { readWallPurposes } from "../walls/purposes.mjs";
import { intersect } from "../lib/booleans.mjs";
import { area } from "../lib/geometry.mjs";
import { tileId, tilesUnder } from "../lib/quad-grid.mjs";
import { createTerrainSurface } from "../lib/terrain-surface.mjs";
import { levelsOutlineShiftM, surveyGaps, surveyGapsText } from "../lib/survey-gaps.mjs";
import { loadPlaceTerrain } from "../lib/terrain-raster.mjs";
import { compareSourceKeys } from "../lib/util.mjs";
import { checkFootprints, pieceGround, pieceMesh, readPiece } from "../lib/pieces.mjs";
import { readDecks, readRoofShapes, readTrees, loadWorldTree, readHeights } from "../lib/world-tree.mjs";

/** Resolve hand work, derived inputs, start cells and the build extent. */
export function readWorld({
  site: {
    gradeTolerance, option, place, water, projection, surface, cellIndex, terrainClip: clip, placeCodes, lattice, seaCodes, seaRects, isSea,
    keepOffOf, gridCells, codes, startable,
  },
}) {
  // The world tree (docs/WORLD.md): the place's decisions and pieces, one
  // folder each, in T2 squares; --world=<folder> stands in for the
  // place's `world` (a scratch copy of the tree).
  const worldRoot = option("world") ?? place.world ?? null;
  const tree = worldRoot ? loadWorldTree(worldRoot, { origin: place.origin, placeId: place.id, placeCells: [...placeCodes,...seaCodes] }) : null;
  const decisions = tree?.decisions ?? {};
  const wallPurposes = tree ? readWallPurposes(tree.root, place, [...placeCodes,...seaCodes]) : [];
  // The measured roof heights (docs/HEIGHTS.md): the tree's heights files,
  // written once by the derive step; null without any (the build as before).
  // Files the build refuses (heightsRead.failures) fail it; with none of
  // them readable there are no measurements to use.
  const heightsRead = tree ? readHeights(tree, place.id) : null;
  const heights = heightsRead?.survey ? heightsRead : null;
  // With a roof-shapes file, list each non-hero roof together. Without one,
  // plain boxes stay flat and decorated buildings list their own roof choices.
  // Map shapes take precedence over the survey, then a look's photo picks.
  const roofsRead = tree ? readRoofShapes(tree, place.id) : null;
  const roofShapes = roofsRead?.survey ? roofsRead : null;
  const roofChoices = new Map(); // map key -> the roof chosen, and why
  // The measured decks (docs/DECKS.md): the tree's decks files, written once
  // by the deck derive step; null without any. Files the build refuses
  // (decksRead.failures) fail it.
  const decksRead = tree ? readDecks(tree, place.id) : null;
  const decksMeasured = decksRead?.survey ? decksRead : null;
  // The decks and the roof heights of a place read one survey; where they
  // read two, it is said (todo.json decks survey_differs), not refused.
  const decksSurveyDiffers = decksMeasured && heights && JSON.stringify(decksMeasured.survey) !== JSON.stringify(heights.survey)
    ? { decks: decksMeasured.survey, heights: heights.survey } : null;
  if (decksSurveyDiffers) console.log(`decks: measured on the survey ${decksSurveyDiffers.decks.id} (flown ${decksSurveyDiffers.decks.flown}), the roof heights on ${decksSurveyDiffers.heights.id} (flown ${decksSurveyDiffers.heights.flown}): two surveys`);
  // The place's trees (docs/CHUNK_FORMAT.md, Trees): the tree's trees files,
  // written once by the tree derive step; null without any. Files the build
  // refuses (treesRead.failures) fail it.
  const treesRead = tree ? readTrees(tree, place.id) : null;
  // The place's hand-made pieces (docs/PIECES.md): each owns the ground in
  // its footprint (the graded field takes its ground there) and ships its
  // solids in the tile of the quarter holding its footprint's centroid.
  const everyPiece = Object.entries(tree?.pieceFiles ?? {}).map(([id, file]) => {
    const piece = readPiece(file, projection);
    if (piece.id !== id) throw new Error(`${tree.pieceFolders.get(id).folder}: its piece.json is the piece "${piece.id}" (a piece's folder is named by its id)`);
    return { piece, ground: pieceGround(piece), mesh: pieceMesh(piece) };
  });
  checkFootprints(everyPiece.map((p) => p.piece));
  // A block (read-site.mjs) takes the pieces on its own land; the others are known for the spots they touch.
  const here = (p) => option("block") == null || area(intersect(p.ground.footprint, clip)) > 0;
  const [pieces, piecesElsewhere] = [everyPiece.filter(here), everyPiece.filter((p) => !here(p))];
  if (pieces.length > 0 && gradeTolerance == null) throw new Error("the place has pieces: their ground is laid in the graded field, so build it with --grade");
  // --start=<code>[,<code>...]: the car starts, the first the default
  // (world.json car_start; every one in car_starts, picked by the game's
  // ?start=<code>); without it, the middle of the T2 cells with land
  // in the grid cells built (a sea cell holds none: its ground is the water).
  const landCodes = startable;
  if (landCodes.length === 0) throw new Error(`the grid cells built (${gridCells.map((cell) => cell.id).join(", ")}) hold none of the place's land: no land to start the car on; build a cell with land too`);
  const startCodes = option("start") ? option("start").split(",") : [landCodes[Math.floor(landCodes.length / 2)]];
  for (const code of startCodes) if (!startable.includes(code)) throw new Error(`the start cell ${code} has no land in the grid cells built${option("cells") == null ? " (it is not one of the place's cells)" : ` (--cells=${option("cells")})`}: pass --start=<a cell with land in them>`);
  const startCode = startCodes[0];
  // Said, so a change in it shows: the tests that run round the start cover
  // the ground round this cell.
  console.log(option("start")
    ? `start cell${startCodes.length > 1 ? "s" : ""}: ${startCodes.join(", ")} (given by --start${startCodes.length > 1 ? "; the first is world.json car_start" : ""})`
    : `start cell: ${startCode} (the default: the middle of the ${landCodes.length} cell${landCodes.length === 1 ? "" : "s"} built${option("cells") == null ? "" : " (with land in the grid cells built)"}, sorted; --start=<code> picks another)`);
  const kindOf = new Map();
  {
    const beyond = option("context-beyond") == null ? Infinity : Number(option("context-beyond"));
    const [ci, cj] = cellIndex(option("context-centre") ?? startCode);
    for (const code of codes) {
      const [i, j] = cellIndex(code);
      kindOf.set(code, Math.max(Math.abs(i - ci), Math.abs(j - cj)) > beyond ? "context" : "full");
    }
  }
  const fullCodes = codes.filter((code) => kindOf.get(code) === "full");
  // The partition's units (slice.mjs buildQuarters' "quarters"): the grid
  // cells' sixteenths, T0 tiles (grid level 18), each named by its grid id.
  const quarters = gridCells.flatMap((cell) => tilesUnder(16, cell.x, cell.y, 18).map(({ L, x, y }) => ({ name: tileId(L, x, y), L, x, y, cell: cell.id, rect: lattice.rect(L, x, y), keepOff: keepOffOf(L, x, y) })));
  // No data in the survey (survey-gaps.mjs; docs/CHUNK_FORMAT.md, No data in the
  // survey), read once before any meshing: every survey vertex the build
  // meshes as land must have a height, or the build is refused here, naming
  // each cell, the first spot and the counts. Land: inside the outline and
  // its margin; without a water level every cell built, whole, and its
  // margin. With a water level, no data outside the outline (drawn as sea)
  // is counted per cell (todo.json no_data_outside_outline).
  // Read on the raster as it is: a water level's fill of no data that runs
  // off the raster's edge (terrain-raster.mjs) is no height either. A sea
  // cell is read as it is too: land within the margin of one needs its
  // survey there (the refusal names the sea cell); a sea cell's own no data
  // is known sea, not counted (knownSea).
  const rawSurface = water == null ? surface : createTerrainSurface({ raster: loadPlaceTerrain(place), projection, gridM: place.terrain_grid_m });
  // The farthest a level moves the outline (survey-gaps.mjs).
  const outlineShiftM = levelsOutlineShiftM(place.far_levels);
  const surveyGapsFound = surveyGaps({ surface: rawSurface, gridM: place.terrain_grid_m, cells: gridCells.map((cell) => ({ code: cell.id, rect: cell.rect.map((v) => v / 1000) })), clip, water, projection, outlineShiftM, knownSea: seaCodes.map((code) => seaRects.get(code).map((v) => v / 1000)) });
  if (surveyGapsFound.land.length) throw new Error(surveyGapsText(surveyGapsFound.land, { water, marginM: surveyGapsFound.marginM, seaCells: isSea }));
  const noDataOutside = Object.values(surveyGapsFound.outside).reduce((sum, n) => sum + n, 0);
  if (noDataOutside) console.log(`no data in the survey outside the outline, drawn as sea (todo.json no_data_outside_outline): ${noDataOutside} vertices in ${Object.keys(surveyGapsFound.outside).length} cells`);
  // The x2 and x4 blocks with data: every cell of each a unit of the coarse
  // levels' partitions, labelled by kind ("pad" for a cell without data).
  // The T3 and T4 tiles (grid levels 15 and 14) over the grid cells built.
  const blocksOf = (L) => {
    const blocks = new Map();
    const n = 2 ** (16 - L);
    for (const cell of gridCells) {
      const [x, y] = [Math.floor(cell.x / n), Math.floor(cell.y / n)];
      const id = tileId(L, x, y);
      if (!blocks.has(id)) blocks.set(id, { id, L, x, y });
    }
    return [...blocks.values()].sort((a, b) => compareSourceKeys(a.id, b.id));
  };
  const x2Blocks = blocksOf(15);
  const x4Blocks = blocksOf(14);
  // The box round some rectangles (plan mm), 50 m wider. `near`, round the
  // T4 tiles built: what is read for the meshes. `whole`, round every
  // T2 cell of the place (as their x4 blocks) and `near`: what the
  // spots are found and measured on, in every build, so a cut-down build
  // (--cells) finds the same spots, with the same sizes, as a full one
  // (docs/WORLD.md, Cut-down builds).
  const boxRound = (rects) => {
    const box = [Math.min(...rects.map((r) => r[0])), Math.min(...rects.map((r) => r[1])), Math.max(...rects.map((r) => r[2])), Math.max(...rects.map((r) => r[3]))].map((v) => v / 1000);
    return { min_x: box[0] - 50, min_y: box[1] - 50, max_x: box[2] + 50, max_y: box[3] + 50 };
  };
  const nearRects = x4Blocks.map((b) => lattice.rect(14, b.x, b.y));
  const near = boxRound(nearRects);
  const whole = boxRound([...nearRects, ...seaRects.values(), ...[...new Set(placeCodes.map((code) => cellIndex(code).map((v) => v - (v % 4)).join(",")))].map((ij) => {
    const [i, j] = ij.split(",").map(Number);
    return lattice.rect(14, i/4, j/4);
  })]);

  return {
    tree, decisions, wallPurposes, heightsRead, heights, roofsRead, roofShapes, roofChoices, decksRead, decksMeasured, decksSurveyDiffers, treesRead, pieces, piecesElsewhere,
    startCodes, kindOf, fullCodes, quarters, surveyGapsFound, noDataOutside, x2Blocks, x4Blocks, near, whole,
  };
}
