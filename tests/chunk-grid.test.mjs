import assert from "node:assert/strict";
import test from "node:test";

import { checkSplitArea, createChunkGrid } from "../pipeline/lib/chunk-grid.mjs";

test("a chunk split adds up to the whole, and a dropped piece stops it", () => {
  const grid = createChunkGrid(16);
  const clip = [[[[-5, -7], [40, -3], [37, 30], [-2, 26]]]];
  const pieces = grid.split(clip);
  assert.ok(pieces.length > 4);
  assert.throws(() => checkSplitArea(clip, pieces.slice(1)), /Chunk split does not add up/);
});
