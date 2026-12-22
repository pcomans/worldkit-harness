import assert from "node:assert/strict";
import test from "node:test";

import { fuzzDenseWays, fuzzGround } from "./bench/fuzz.mjs";

// A few trials of the ground partition fuzz (tests/bench/fuzz.mjs) from one
// fixed seed; npm run fuzz runs more, from any seed.
test("the ground partition tiles random clip polygons, roads and areas, and the far mesher meshes each tile (fuzz, seed 2028)", () => {
  assert.deepEqual(fuzzGround(2028, 5), []);
});

// Seed 100's densely noded ways failed the build before a cell united a
// layer's parts in one call ("Unable to complete output ring").
test("the ground partition tiles densely noded ways, and the far mesher meshes them (fuzz, seed 100)", () => {
  assert.deepEqual(fuzzDenseWays(100, 1), []);
});
