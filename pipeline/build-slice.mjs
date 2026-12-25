#!/usr/bin/env node
// [Build the world] Builds a place's tiles at every tile level (npm run build).
//
// Builds a tile tree on the global halving grid (docs/TILES3D_FORMAT.md).
// node pipeline/build-slice.mjs <place.json> <output-dir> [--cells=16/<x>/<y>,...] [--start=<code>,...] | --block=14/<x>/<y>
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
// --block=14/<x>/<y>: one block, a T4 tile's cells and those round it, for
// join-blocks.mjs (docs/WORLD.md, Building in blocks).
// The car starts on a road the build picks (lib/start-stretch.mjs); --start
// names other cells of a whole place. See docs/WORLD.md for how the cells
// selected determine which authored lists are updated.
// Writes:
//   tiles/                the world tree (docs/TILES3D_FORMAT.md):
//                         tileset.json, library.json, w/ and e/ (each root's subtrees and
//                         tiles), on the halving grid: T0 sixteenths (grid
//                         level 18), T1 quarters (17), T2 cells (16), T3 (15),
//                         T4 (14)
//   world.json            the frame, water level, levels, car starts (the
//                         build's own record; the player reads tiles/)
//   walls.json            connected wall coverage, seating and terrain edits on surveyed graded builds
//   stats.json            counts per tile and level, border vertices, sizes,
//                         times, memory, the worst vertical error
import { join, relative } from "node:path";
import { pathToFileURL } from "node:url";
import { copyCode } from "./lib/code-copy.mjs";

/** One complete build (build-world.mjs), run from a private copy of this
 * checkout's code as it is now: an edit made while it runs changes neither
 * the build nor what it saves. Only the CLI owns the exit status. */
export async function buildWorld(args, observer = {}, command = ["node", relative(process.cwd(), import.meta.filename), ...args]) {
  using code = copyCode();
  const build = await import(pathToFileURL(join(code.path, "pipeline/build-world.mjs")).href);
  return await build.buildWorld(args, observer, command);
}

export async function buildCli(args, observer) {
  try {
    const command = ["node", relative(process.cwd(), process.argv[1]), ...process.argv.slice(2)];
    const result = await buildWorld(args, observer, command);
    if (result.failures.length) process.exitCode = 1;
  } catch (error) {
    // (By name: the build threw it from its own copy of the code.)
    if (error?.name !== "UsageError") throw error;
    console.error(error.message);
    process.exitCode = 2;
  }
}

if (import.meta.main) await buildCli(process.argv.slice(2));
