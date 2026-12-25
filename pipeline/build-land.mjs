// The land's steps, in order: the ground, roads, structures, walls and street
// objects, every tile of them meshed. A building is its basic massing here
// (mass-buildings.mjs), so no building file can change the land.
import { checkpoints } from "./lib/checkpoints.mjs";
import { workerPool } from "./lib/worker-pool.mjs";
import { chooseStarts } from "./lib/start-stretch.mjs";
import { solvePlace } from "./solve-place.mjs";
import { planStructures } from "./steps/plan-structures.mjs";
import { buildDecks } from "./steps/build-decks.mjs";
import { planBarriers } from "./steps/plan-barriers.mjs";
import { createTileWriter } from "./steps/create-tile-writer.mjs";
import { massBuildings } from "./steps/mass-buildings.mjs";
import { placePieces } from "./steps/place-pieces.mjs";
import { placeObjects } from "./steps/place-objects.mjs";
import { meshNear } from "./steps/mesh-near.mjs";
import { meshFar } from "./steps/mesh-far.mjs";
import { restoreTiles, saveTiles } from "./steps/tile-checkpoint.mjs";
import { placeMappedWalls } from "./steps/place-mapped-walls.mjs";
import { meshWallTerrain } from "./steps/mesh-wall-terrain.mjs";
import { checkRoads } from "./steps/check-roads.mjs";
import { findIssues } from "./steps/find-issues.mjs";

/** Makes the land in `land` (lib/saved-land.mjs). `held` disposes of the wall
 * fit, whose scene is returned (null without mapped walls). */
export async function buildLand({ run, observer, inputs, land, held, took }) {
  const done = checkpoints(process.env.WK_CHECKPOINTS);
  const { site, world, layers, terrain, ...solved } = solvePlace({ run, inputs, took });
  const fit = held.use(solved.fit);
  const plans = planStructures({ site, world, layers, terrain });
  const walls = planBarriers({ site, layers, plans });
  const decks = buildDecks({ site, world, layers, plans });
  const starts = chooseStarts(site, decks.drawnRoads, world.startCodes);
  console.log(`car start: ${[...starts.keys()].join(", ") || "none: no road in this block for the car"}`);
  took("structures, barriers and decks built");
  const writer = createTileWriter({ site, plans, fit, land, observer });
  const massing = fit && massBuildings({ site, world, layers, terrain, plans, decks });
  const pieces = placePieces({ site, world, decks });
  took("the basic massing made");
  const objects = placeObjects({ site, world, layers, decks });
  took("street objects placed");
  // The tiles are meshed on every core (worker-pool.mjs).
  await using workers = workerPool({ answer: ({ name, key }) => writer.windows.lookup(name, key) });
  const tiles = fit && done.saved("tiles");
  let nearTiles;
  if (tiles) nearTiles = restoreTiles(tiles, { writer, fit, objects });
  else {
    nearTiles = await meshNear({ workers, site, world, starts, layers, terrain, plans, walls, decks, writer, massing, pieces, objects });
    took("the near tiles made");
    await meshFar({ workers, site, world, layers, terrain, decks, writer, nearTiles });
    if (fit) done.save("tiles", (folder) => saveTiles(folder, { writer, fit, nearTiles, objects }));
  }
  writer.checkFarGround();
  took(tiles ? "the tiles read back" : "the far tiles made");
  const placement = await placeMappedWalls({ workers, fit, site, layers, plans, walls, writer });
  const placedWalls = await meshWallTerrain({ workers, fit, placement, walls, site, world, terrain, writer, nearTiles, land });
  took("walls placed");
  const roadChecks = await checkRoads({ workers, site, world, terrain, plans, decks, writer, done });
  took("the shipped roads checked");
  const issues = findIssues({ site, world, layers, terrain, plans, walls: placedWalls, decks });
  took("unsolved spots found");
  land.save({ site, world, layers, terrain, plans, walls: { ...walls, ...placedWalls }, decks, starts, pieces, objects, nearTiles, writer, roadChecks, issues });
  took("the land saved");
  return fit?.scene ?? null;
}
