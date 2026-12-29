// The land's steps, in order: the ground, roads, structures and walls, every
// tile of them meshed. A building is its basic massing here
// (mass-buildings.mjs), so no building file can change the land.
import { checkpoints } from "./lib/checkpoints.mjs";
import { writeCorrections } from "./lib/ground-at-buildings.mjs";
import { workerPool } from "./lib/worker-pool.mjs";
import { chooseStarts } from "./lib/start-stretch.mjs";
import { solvePlace } from "./solve-place.mjs";
import { planStructures } from "./steps/plan-structures.mjs";
import { buildDecks } from "./steps/build-decks.mjs";
import { planBarriers } from "./steps/plan-barriers.mjs";
import { createTileWriter } from "./steps/create-tile-writer.mjs";
import { massBuildings } from "./steps/mass-buildings.mjs";
import { placePieces } from "./steps/place-pieces.mjs";
import { surveyRock } from "./steps/survey-rock.mjs";
import { meshNear } from "./steps/mesh-near.mjs";
import { meshFar } from "./steps/mesh-far.mjs";
import { restoreTiles, saveTiles } from "./steps/tile-checkpoint.mjs";
import { placeMappedWalls } from "./steps/place-mapped-walls.mjs";
import { meshWallTerrain } from "./steps/mesh-wall-terrain.mjs";
import { checkRoads } from "./steps/check-roads.mjs";
import { findIssues } from "./steps/find-issues.mjs";
import { groundOnStairs } from "./lib/stairs.mjs";

/** Makes the land in `land` (lib/saved-land.mjs). `held` disposes of the wall
 * fit, whose scene is returned (null without mapped walls). */
export async function buildLand({ run, observer, inputs, land, held, took }) {
  const done = checkpoints(process.env.WK_CHECKPOINTS);
  const { site, world, layers, terrain, ...solved } = await solvePlace({ run, inputs, took });
  const fit = held.use(solved.fit);
  const plans = planStructures({ site, world, layers, terrain });
  const walls = planBarriers({ site, layers, plans });
  const decks = buildDecks({ site, world, layers, plans });
  const starts = chooseStarts(site, decks.drawnRoads, world.startCodes);
  console.log(`car start: ${[...starts.keys()].join(", ") || "none: no road in this block for the car"}`);
  took("structures, barriers and decks built");
  const writer = createTileWriter({ site, plans, fit, land, observer });
  writeCorrections(site.out, site.raster, site.surveyCorrected);
  const massing = fit && massBuildings({ site, world, layers, terrain, plans, decks });
  const pieces = placePieces({ site, world, decks });
  took("the basic massing made");
  // The tiles are meshed on every core (worker-pool.mjs).
  await using workers = workerPool({ answer: ({ name, key }) => writer.windows.lookup(name, key) });
  const tiles = fit && done.saved("tiles");
  let nearTiles;
  if (tiles) nearTiles = restoreTiles(tiles, { writer, fit });
  else {
    const rock = await surveyRock({ site, world, layers, terrain, plans, decks });
    took("mapped rock measured");
    nearTiles = await meshNear({ workers, site, world, starts, layers, terrain, rock, plans, walls, decks, writer, massing, pieces });
    took("the near tiles made");
    await meshFar({ workers, site, world, layers, terrain, decks, writer, nearTiles });
    if (fit) done.save("tiles", (folder) => saveTiles(folder, { writer, fit, nearTiles }));
  }
  writer.checkFarGround();
  took(tiles ? "the tiles read back" : "the far tiles made");
  const placement = await placeMappedWalls({ workers, fit, site, layers, plans, walls, writer });
  const placedWalls = await meshWallTerrain({ workers, fit, placement, walls, site, world, terrain, writer, nearTiles, land });
  took("walls placed");
  // Before checkRoads lets the finished ground go.
  const stairsBuried = terrain.graded ? groundOnStairs(plans.stairs, terrain.graded.shipped) : [];
  if (!terrain.graded && plans.stairs.length) console.log("ground on the stairs' treads: not read (the build is not graded)");
  const roadChecks = await checkRoads({ workers, site, world, terrain, plans, decks, writer, done });
  took("the shipped roads checked");
  const issues = findIssues({ site, world, layers, terrain, plans, walls: placedWalls, decks, stairsBuried });
  took("unsolved spots found");
  land.save({ site, world, layers, terrain, plans, walls: { ...walls, ...placedWalls }, decks, starts, pieces, nearTiles, writer, roadChecks, issues });
  took("the land saved");
  return fit?.scene ?? null;
}
