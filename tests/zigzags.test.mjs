import assert from "node:assert/strict";
import test from "node:test";
import { zigzags } from "../pipeline/lib/zigzags.mjs";

const line = (...heights) => heights.map((h, i) => [i, 0, h, 0]);

test("each peak and dip once, including flat tops, without ground", () => {
  const turns = zigzags(line(1, 3, 3, 1, 4, 2));
  assert.deepEqual(turns.map((t) => [t.kind, t.swing_m]), [["peak", 2], ["dip", 2], ["peak", 2]]);
  assert.deepEqual(zigzags(line(1, 2, 3, 3, 5)), []);
  assert.deepEqual(zigzags(line(1, 1.49, 1)), []);
});

test("measure both sides along the line, clipping long slopes at four metres", () => {
  assert.equal(zigzags([[0, 0, 0], [8, 0, 2], [8, 16, 0]])[0].swing_m, 0.5);
  assert.deepEqual(zigzags([[0, 0, 0], [8, 0, 2], [8, 17, 0]]), []);
});

test("the join in a closed fence is also checked", () => {
  const points = [[0, 0, 3], [2, 0, 1], [2, 2, 2], [0, 0, 3]];
  assert.deepEqual(zigzags(points).map((t) => t.kind), ["peak", "dip"]);
});

test("flat tops have the same swing in either direction", () => {
  const path = [[0, 0, 0], [1, 0, 1], [3, 0, 1], [7, 0, 0]];
  assert.equal(zigzags(path)[0].swing_m, zigzags(path.reverse())[0].swing_m);
});
