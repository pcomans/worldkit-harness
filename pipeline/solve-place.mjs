// The build's first steps: the place read, and what is solved for the whole
// of it and saved (the mapped walls, the roads, the ground). Every saved
// solution is bound to this file (lib/solver-sources.mjs), which hands those
// steps what they read, and to none of the rest of the build
// (build-world.mjs), so a change there solves nothing again.
import { prepareAssets } from "../tools/world-assets.mjs";
import { refuseRoadless } from "./lib/start-stretch.mjs";
import { fitMappedWalls } from "./steps/fit-mapped-walls.mjs";
import { gradeGround } from "./steps/grade-ground.mjs";
import { mapLayers } from "./steps/map-layers.mjs";
import { readSite } from "./steps/read-site.mjs";
import { readWorld } from "./steps/read-world.mjs";
import { resolveBuildingFiles } from "./steps/resolve-building-files.mjs";

/** `fit` (null without mapped walls) is the caller's to dispose of. */
export function solvePlace({ args, observer, command, inputs, took }) {
  const site = readSite({ args, observer, command, inputs });
  site.assets = prepareAssets(site.out);
  const world = readWorld({ site });
  took("the place and its world read");
  const layers = mapLayers({ site, world });
  refuseRoadless(site, layers.roads, world.startCodes);
  const files = resolveBuildingFiles({ site, world, layers });
  using held = new DisposableStack();
  // The wall survey reads the original map and raster. Fail on invalid
  // observations before the whole-place road solve. Seating still runs last.
  const fit = held.use(fitMappedWalls({ site }));
  took("the map laid out and mapped walls fitted");
  const terrain = gradeGround({ site, world, layers });
  took("the ground graded");
  held.move();
  return { site, world, layers, files, fit, terrain };
}
