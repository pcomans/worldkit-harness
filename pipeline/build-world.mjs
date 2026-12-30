// One build: the land, then the buildings and street objects on it. build-slice.mjs makes a private
// copy of the code (lib/code-copy.mjs) and runs this file from it.
import { facadeInventory } from "./lib/facade-inventory.mjs";
import { readStructures, isFacade } from "./lib/structure-models.mjs";
import { buildInputs } from "./lib/shared-cache.mjs";
import { workerPool } from "./lib/worker-pool.mjs";
import { resolveBuildingFiles } from "./steps/resolve-building-files.mjs";
import { shapeBuildings } from "./steps/shape-buildings.mjs";
import { recordBuildings } from "./steps/record-buildings.mjs";
import { buildBuildings } from "./steps/build-buildings.mjs";
import { listBuildings } from "./steps/list-buildings.mjs";
import { tileBuildings } from "./steps/tile-buildings.mjs";
import { placeObjects } from "./steps/place-objects.mjs";
import { finishRoofs } from "./roofs/assemble.mjs";
import { objectLibrary } from "./lib/object-models.mjs";
import { addBuildings } from "./steps/add-buildings.mjs";
import { measureTiles } from "./steps/measure-tiles.mjs";
import { writeWorldTree } from "./steps/write-world-tree.mjs";
import { reviewIssues } from "./steps/review-issues.mjs";
import { checkDrive } from "./steps/check-drive.mjs";
import { checkStairs } from "./steps/check-stairs.mjs";
import { writeTodo } from "./steps/write-todo.mjs";
import { writeStats } from "./steps/write-stats.mjs";
import { buildResult } from "./steps/build-result.mjs";
import { landFolder } from "./lib/saved-land.mjs";
import { buildLand } from "./build-land.mjs";
import { readArgs } from "./steps/read-site.mjs";
import { prepareAssets } from "../tools/world-assets.mjs";

// Says how long the steps since the last call took: where a build's time goes, and how far a stopped one got.
function stepClock() {
  let from = performance.now();
  return (steps) => {
    const now = performance.now();
    console.log(`step: ${steps} in ${((now - from) / 1000).toFixed(1)} s`);
    from = now;
  };
}

// One complete build. The buildings' steps read the land from its folder, so a
// land an earlier build kept gives the same world as one made just now. Only
// the CLI owns the exit status. An optional synchronous observer can record
// authoring data before encoding and read the exact bytes sent to the world tree.
export async function buildWorld(args, observer, command) {
  const took = stepClock();
  const run = readArgs({ args, observer, command });
  run.assets = prepareAssets(run.out);
  using inputs = buildInputs();
  using folder = landFolder();
  using held = new DisposableStack();
  const scene = folder.made ? null : await buildLand({ run, observer, inputs, land: folder, held, took });
  const { site, world, layers, terrain, plans, walls, decks, starts, pieces, nearTiles, writer, roadChecks, issues } = folder.open(run);
  took(folder.made ? "the land an earlier build made read" : "the land read back");
  await using workers = workerPool();

  const files = resolveBuildingFiles({ site, world, layers });
  took("the building files read");
  const inventory = facadeInventory();
  const structures = readStructures(site.assets, inventory);
  const shapes = shapeBuildings({ runtime: structures.some(isFacade), decks, site, world, layers, files, terrain, plans });
  const quarterRecords = recordBuildings({ site, layers, files, decks, shapes });
  const buildings = buildBuildings({ site, world, layers, files, plans, decks, shapes, quarterRecords });
  for (const { facade } of buildings.runtimeOf.values()) inventory.check(facade);
  const buildingLists = listBuildings({ site, world, layers, decks, shapes, buildings });
  const boxes = tileBuildings({ files, quarterRecords, shapes, layers });
  took("buildings shaped");
  const landscape = [...files.fileBuildings.values()].flatMap((f) => f.solids?.landscape ?? []);
  const objects = await placeObjects({ workers, land: folder, site, world, layers, plans, decks, structures, landscape });
  took("street objects placed");
  const materials = await addBuildings({ workers, site, files, land: folder, writer, observer, quarterRecords, buildings, boxes, objects, landscape });
  took("buildings and street objects put on the land");
  const library = objectLibrary(objects.treeModels, objects.structures, objects.solids);
  // Blocks overlap. Only the join knows which copy of each triangle survives.
  if (site.option("block") == null) {
    finishRoofs({ ...site, tiles: writer.worldTiles, statsRows: writer.statsRows, library, features: () => site.mapFeatures });
    took("flat roofs finished");
  }
  await measureTiles({ workers, writer });
  took("the tiles measured");
  const treeOutput = writeWorldTree({ site, starts, layers, writer, nearTiles, library });
  took("the world tree written");
  const { blockedItems } = checkStairs({ site, layers, plans });
  const review = reviewIssues({ site, world, layers, terrain, plans, decks, buildings, buildingLists, objects, issues, blockedItems });
  const drive = checkDrive({ site, layers, plans, decks });
  took("issues reviewed and the drive checked");
  writeTodo({ site, world, layers, files, plans, walls, decks, pieces, buildings, buildingLists, objects, issues, review, drive });
  const stats = writeStats({ site, world, writer, treeOutput });
  const verdict = buildResult({ site, world, layers, terrain, decks, buildings, boxes, writer, roadChecks, issues, review, drive, stats });
  // A completed build may report failures. An interrupted one never seals a capture.
  observer.finish?.({
    origin: site.place.origin, clip: site.clip, barrierLines: walls.barrierLines,
    openings: layers.openings, materials,
  }, treeOutput.output, scene);
  return verdict;
}
