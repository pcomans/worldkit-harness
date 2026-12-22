import assert from "node:assert/strict";
import test from "node:test";

import { FAR_LEVELS } from "../pipeline/lib/far-levels.mjs";
import { assertSharedEdges, assertWithinTolerance, buildNoisy } from "./far-helpers.mjs";

// Ground meeting the water and tile edges (docs/SHAPES.md, The bound):
// far land is the survey but at the waterline, which lies at the water
// level on survey within half the tolerance of it, so each holds the bound
// like any other ground. Each threw or broke the bound when far ground was
// lifted above the water (round 2): steep wet sides needed water crossings
// split into the mesh, and a road edge along a survey grid line made a
// break parallel to it, whose crossing was no number. Each runs at the
// level where it failed. npm run fuzz builds every level of more seeds,
// and every kind of ground (tests/bench/fuzz.mjs).
for (const [ground, seed, what, level = 1] of [
  ["steep", 2, "a steep valley's wet sides"],
  ["cornerpond", 3, "ponds at tile corners"],
  ["spikes", 5, "12 m lidar spikes in shallow water, a road edge on a grid line"],
  // A simplified waterline cut off a bay past its islet without crossing
  // it: the islet's water side lay on land (far-mesh.mjs, One owner per
  // triangle).
  ["noisy", 5, "a bay simplified away past its islet", 2],
]) {
  test(`far ground keeps its bound on ${what} (${ground} seed ${seed}, level ${level})`, () => {
    assertWithinTolerance(seed, buildNoisy(seed, { ground, levels: FAR_LEVELS.slice(level - 1, level) }), assert);
  });
}

// Where the waterline ends on a tile's edge, the tile holding the water
// pins that seam vertex at the water level, and so must its neighbour,
// though it has only land there (docs/SHAPES.md, Seams within a level):
// each of these cracked by up to 0.2 m when it drew it on the survey.
// The spikes case's level-3 tiles 0,-2 and 1,-2 once differed on their
// shared side, one with a vertex at the water 4 mm along a stretch of sea
// the other drew as one edge (a T-junction); the neighbour now keeps every
// point where a tile ends a border chain (far-mesh.mjs borderEdges, ends).
for (const [ground, seed] of [["spikes", 2], ["cliff", 2], ["steep", 2], ["cornerpond", 1]]) {
  test(`whole built levels share identical tile edges, heights included, where the waterline meets them (${ground} seed ${seed})`, () => {
    let compared = 0;
    for (const { level, tiles } of buildNoisy(seed, { ground }).levels) compared += assertSharedEdges(assert, tiles, `${ground} seed ${seed}, level tolerance ${level.vertical_tolerance_m}`);
    assert.ok(compared > 1000, `${compared} shared edge vertices compared`);
  });
}
