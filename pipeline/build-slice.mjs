#!/usr/bin/env node
// [Build the world] Builds a place's tiles at every tile level (npm run build).
//
// Builds a tile tree on the global halving grid (docs/TILES3D_FORMAT.md).
// node pipeline/build-slice.mjs <place.json> <output-dir> [--cells=16/<x>/<y>,...] [--start=<code>,...]
//   [--grade[=<tolerance m>]]
//
// --grade: the ground is the graded field (ground-field.mjs, docs/GRADING.md
// Heights only): the survey, the vehicle roads moved to the fit along each
// way (way-fit.mjs) and the ground beside them brushed to meet them. Every
// level reads it (levels 3 and 4 at the survey's own vertices); the
// vehicle roads' level-0 ground is held to the tolerance (default 0.01 m),
// the rest to its level's. fit.json beside the tiles: the fit's settings,
// conflicts, spots, unbuilt stretches and time, and the field's counts.
// The whole-ground check (ground-check.mjs) runs on levels 0 to 4 of
// every build, written to ground-check.json; the build fails on it. With
// --grade the gate on the shipped road (way-check.mjs gradeGate) reads the
// graded roads on level 0 and on the field: the build fails on its faults
// and on any shipped reading over the drivability bounds, written to
// fit.json (gate) with the field's own excess over the limits and the 20
// worst ways, each with a view to look at it from. It also fails where the
// fit moves a graded road's centre line farther off the survey than the
// place's max_move_m (way-check.mjs movesOverLimit), naming each such way
// with a view (fit.json move_limit).
//
// --cells=16/<x>/<y>,...: a cut-down build of the halving grid's cells
// named (T2, grid level 16; the "grid cells" line names a build's), its
// units. Without it, build every land cell and accepted sea cell.
// --start selects a T2 land cell with a vehicle road. See docs/WORLD.md for how the
// selection determines which authored lists are updated.
// Writes:
//   tiles/                the world tree (docs/TILES3D_FORMAT.md):
//                         tileset.json, library.json, w/ and e/ (each root's subtrees and
//                         tiles), on the halving grid: T0 sixteenths (grid
//                         level 18), T1 quarters (17), T2 cells (16), T3 (15),
//                         T4 (14)
//   world.json            the frame, water level, levels, car starts (the
//                         build's own record; the game reads tiles/)
//   drive.json            the drive test's runs across cell borders
//   walls.json            connected wall coverage, seating and terrain edits on surveyed graded builds
//   stats.json            counts per tile and level, border vertices, sizes,
//                         times, memory, the worst vertical error
import { relative } from "node:path";
import { buildInputs } from "./lib/shared-cache.mjs";
import { prepareGame } from "../tools/world-assets.mjs";
import { readSite, UsageError } from "./steps/read-site.mjs";
import { readWorld } from "./steps/read-world.mjs";
import { mapLayers } from "./steps/map-layers.mjs";
import { resolveBuildingFiles } from "./steps/resolve-building-files.mjs";
import { gradeGround } from "./steps/grade-ground.mjs";
import { fitMappedWalls } from "./steps/fit-mapped-walls.mjs";
import { planStructures } from "./steps/plan-structures.mjs";
import { buildDecks } from "./steps/build-decks.mjs";
import { planBarriers } from "./steps/plan-barriers.mjs";
import { createTileWriter } from "./steps/create-tile-writer.mjs";
import { shapeBuildings } from "./steps/shape-buildings.mjs";
import { buildBuildings } from "./steps/build-buildings.mjs";
import { listBuildings } from "./steps/list-buildings.mjs";
import { tileBuildings } from "./steps/tile-buildings.mjs";
import { placeObjects } from "./steps/place-objects.mjs";
import { meshNear } from "./steps/mesh-near.mjs";
import { meshFar } from "./steps/mesh-far.mjs";
import { placeMappedWalls } from "./steps/place-mapped-walls.mjs";
import { meshWallTerrain } from "./steps/mesh-wall-terrain.mjs";
import { checkRoads } from "./steps/check-roads.mjs";
import { writeWorldTree } from "./steps/write-world-tree.mjs";
import { findIssues } from "./steps/find-issues.mjs";
import { reviewIssues } from "./steps/review-issues.mjs";
import { checkDrive } from "./steps/check-drive.mjs";
import { writeTodo } from "./steps/write-todo.mjs";
import { writeStats } from "./steps/write-stats.mjs";
import { buildResult } from "./steps/build-result.mjs";

// One complete build. Steps exchange named products. Only the CLI owns the
// exit status. An optional synchronous observer can record authoring data
// before encoding and read the exact bytes sent to the world tree.
export function buildWorld(args, observer = {}, command = ["node", relative(process.cwd(), import.meta.filename), ...args]) {
  using inputs = buildInputs();
  const site = readSite({ args, observer, command, inputs });
  site.game = prepareGame(site.out);
  const world = readWorld({ site });
  const layers = mapLayers({ site, world });
  const files = resolveBuildingFiles({ site, world, layers });
  // The wall survey reads the original map and raster. Fail on invalid
  // observations before the whole-place road solve. Seating still runs last.
  using fit = fitMappedWalls({ site });
  const terrain = gradeGround({ site, world, layers });
  const plans = planStructures({ site, world, layers, terrain });
  const walls = planBarriers({ site, layers, plans });
  const decks = buildDecks({ site, world, layers, plans });
  const writer = createTileWriter({ site, plans, fit, observer });
  const shapes = shapeBuildings({ site, world, layers, files, terrain, plans });
  const buildings = buildBuildings({ site, world, layers, files, plans, decks, shapes });
  const buildingLists = listBuildings({ site, world, layers, decks, shapes, buildings });
  const boxes = tileBuildings({ site, files, shapes });
  const objects = placeObjects({ site, world, layers, decks });
  const nearTiles = meshNear({ site, world, layers, files, terrain, plans, walls, decks, writer, shapes, buildings, boxes, objects });
  meshFar({ site, world, layers, terrain, decks, writer, shapes, buildings, boxes, nearTiles });
  const placement = placeMappedWalls({ fit, site, layers, plans, walls, writer });
  const placedWalls = meshWallTerrain({ fit, placement, walls, site, world, terrain, writer, nearTiles, observer });
  const roadChecks = checkRoads({ site, world, terrain, plans, decks, writer });
  const treeOutput = writeWorldTree({ site, world, layers, decks, writer, nearTiles, objects });
  const issues = findIssues({ site, world, layers, terrain, plans, walls: placedWalls, decks });
  const review = reviewIssues({ site, world, layers, terrain, plans, decks, buildings, buildingLists, objects, issues });
  const drive = checkDrive({ site, layers, plans, decks });
  writeTodo({ site, world, layers, files, plans, walls: placedWalls, decks, buildings, buildingLists, objects, nearTiles, issues, review, drive });
  const stats = writeStats({ site, world, terrain, writer, treeOutput });
  const verdict = buildResult({ site, world, layers, terrain, decks, buildings, boxes, roadChecks, issues, review, drive, stats });
  // A completed build may report failures. An interrupted one never seals a capture.
  observer.finish?.({
    origin: site.place.origin, clip: site.clip, barrierLines: walls.barrierLines,
    openings: layers.openings, materials: writer.materials,
  }, treeOutput.output, fit?.scene);
  return verdict;
}

export function buildCli(args, observer) {
  try {
    const command = ["node", relative(process.cwd(), process.argv[1]), ...process.argv.slice(2)];
    const result = buildWorld(args, observer, command);
    if (result.failures.length) process.exitCode = 1;
  } catch (error) {
    if (!(error instanceof UsageError)) throw error;
    console.error(error.message);
    process.exitCode = 2;
  }
}

if (import.meta.main) buildCli(process.argv.slice(2));
