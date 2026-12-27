// The build's first steps: the place read, and what is solved for the whole
// of it and saved (the mapped walls, the roads, the ground). Every saved
// solution is bound to this file (lib/solver-sources.mjs), which hands those
// steps what they read, and to none of the rest of the build
// (build-world.mjs), so a change there solves nothing again.
import { refuseRoadless } from "./lib/start-stretch.mjs";
import { fitMappedWalls } from "./steps/fit-mapped-walls.mjs";
import { gradeGround } from "./steps/grade-ground.mjs";
import { mapLayers } from "./steps/map-layers.mjs";
import { readSite } from "./steps/read-site.mjs";
import { readWorld } from "./steps/read-world.mjs";

/** `fit` (null without mapped walls) is the caller's to dispose of. */
export async function solvePlace({ run, inputs, took }) {
  const site = await readSite({ run, inputs });
  const world = readWorld({ site });
  took("the place and its world read");
  const layers = mapLayers({ site, world });
  refuseRoadless(site, layers.roads, world.startCodes);
  using held = new DisposableStack();
  // The wall survey reads the original map and raster. Fail on invalid
  // observations before the whole-place road solve. Seating still runs last.
  const fit = held.use(fitMappedWalls({ site }));
  took("the map laid out and mapped walls fitted");
  const terrain = gradeGround({ site, world, layers });
  took("the ground graded");
  held.move();
  return { site, world, layers, fit, terrain };
}
