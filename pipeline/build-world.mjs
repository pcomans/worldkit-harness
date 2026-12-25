// The steps of one build, in order. build-slice.mjs makes a private copy of the
// code (lib/code-copy.mjs) and runs this file from it.
import { buildInputs } from "./lib/shared-cache.mjs";
import { checkpoints } from "./lib/checkpoints.mjs";
import { workerPool } from "./lib/worker-pool.mjs";
import { prepareAssets } from "../tools/world-assets.mjs";
import { refuseRoadless } from "./lib/start-stretch.mjs";
import { readSite } from "./steps/read-site.mjs";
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
import { restoreTiles, saveTiles } from "./steps/tile-checkpoint.mjs";
import { placeMappedWalls } from "./steps/place-mapped-walls.mjs";
import { meshWallTerrain } from "./steps/mesh-wall-terrain.mjs";
import { measureTiles } from "./steps/measure-tiles.mjs";
import { checkRoads } from "./steps/check-roads.mjs";
import { writeWorldTree } from "./steps/write-world-tree.mjs";
import { findIssues } from "./steps/find-issues.mjs";
import { reviewIssues } from "./steps/review-issues.mjs";
import { checkDrive } from "./steps/check-drive.mjs";
import { writeTodo } from "./steps/write-todo.mjs";
import { writeStats } from "./steps/write-stats.mjs";
import { buildResult } from "./steps/build-result.mjs";

// Says how long the steps since the last call took: where a build's time goes, and how far a stopped one got.
function stepClock() {
  let from = performance.now();
  return (steps) => {
    const now = performance.now();
    console.log(`step: ${steps} in ${((now - from) / 1000).toFixed(1)} s`);
    from = now;
  };
}

// One complete build. Steps exchange named products. Only the CLI owns the
// exit status. An optional synchronous observer can record authoring data
// before encoding and read the exact bytes sent to the world tree.
export async function buildWorld(args, observer, command) {
  const took = stepClock();
  const done = checkpoints(process.env.WK_CHECKPOINTS);
  using inputs = buildInputs();
  const site = readSite({ args, observer, command, inputs });
  site.assets = prepareAssets(site.out);
  const world = readWorld({ site });
  took("the place and its world read");
  const layers = mapLayers({ site, world });
  refuseRoadless(site, layers.roads, world.startCodes);
  const files = resolveBuildingFiles({ site, world, layers });
  // The wall survey reads the original map and raster. Fail on invalid
  // observations before the whole-place road solve. Seating still runs last.
  using fit = fitMappedWalls({ site });
  took("the map laid out and mapped walls fitted");
  const terrain = gradeGround({ site, world, layers });
  took("the ground graded");
  const plans = planStructures({ site, world, layers, terrain });
  const walls = planBarriers({ site, layers, plans });
  const decks = buildDecks({ site, world, layers, plans });
  took("structures, barriers and decks built");
  const writer = createTileWriter({ site, plans, fit, observer });
  const shapes = shapeBuildings({ site, world, layers, files, terrain, plans });
  const buildings = buildBuildings({ site, world, layers, files, plans, decks, shapes });
  const buildingLists = listBuildings({ site, world, layers, decks, shapes, buildings });
  const boxes = tileBuildings({ site, files, shapes, layers });
  took("buildings shaped");
  const objects = placeObjects({ site, world, layers, decks });
  took("street objects placed");
  // The tiles are meshed on every core (worker-pool.mjs).
  await using workers = workerPool({ answer: ({ name, key }) => writer.windows.lookup(name, key) });
  const tiles = fit && done.saved("tiles");
  let nearTiles;
  if (tiles) nearTiles = restoreTiles(tiles, { writer, fit, objects });
  else {
    nearTiles = await meshNear({ workers, site, world, layers, files, terrain, plans, walls, decks, writer, shapes, buildings, boxes, objects });
    took("the near tiles made");
    await meshFar({ workers, site, world, layers, terrain, decks, writer, shapes, buildings, boxes, nearTiles });
    if (fit) done.save("tiles", (folder) => saveTiles(folder, { writer, fit, nearTiles, objects }));
  }
  writer.checkFarGround();
  took(tiles ? "the tiles read back" : "the far tiles made");
  const placement = placeMappedWalls({ fit, site, layers, plans, walls, writer });
  const placedWalls = meshWallTerrain({ fit, placement, walls, site, world, terrain, writer, nearTiles, observer });
  await measureTiles({ workers, writer });
  took("walls placed and tiles measured");
  const roadChecks = checkRoads({ site, world, terrain, plans, decks, writer, done });
  took("the shipped roads checked");
  const treeOutput = writeWorldTree({ site, world, layers, decks, writer, nearTiles, objects });
  took("the world tree written");
  const issues = findIssues({ site, world, layers, terrain, plans, walls: placedWalls, decks });
  took("unsolved spots found");
  const review = reviewIssues({ site, world, layers, terrain, plans, decks, buildings, buildingLists, objects, issues });
  const drive = checkDrive({ site, layers, plans, decks });
  took("issues reviewed and the drive checked");
  writeTodo({ site, world, layers, files, plans, walls: placedWalls, decks, buildings, buildingLists, objects, nearTiles, issues, review, drive });
  const stats = writeStats({ site, world, terrain, writer, treeOutput });
  const verdict = buildResult({ site, world, layers, terrain, decks, buildings, boxes, writer, roadChecks, issues, review, drive, stats });
  // A completed build may report failures. An interrupted one never seals a capture.
  observer.finish?.({
    origin: site.place.origin, clip: site.clip, barrierLines: walls.barrierLines,
    openings: layers.openings, materials: writer.materials,
  }, treeOutput.output, fit?.scene);
  return verdict;
}
