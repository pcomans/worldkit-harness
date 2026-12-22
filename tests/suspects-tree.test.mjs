// The suspect finder reading the world tree (PHP-218): a drawn barrier box
// back to its line, and a drawn building named by its map footprint within
// the tiles' quantization (pipeline/lib/suspects.mjs barrierLine,
// footprintNames). Made-up shapes only.
import assert from "node:assert/strict";
import test from "node:test";

import { FOOTPRINT_TOLERANCE_M, barrierLine, footprintNames } from "../pipeline/lib/suspects.mjs";

test("barrierLine: a barrier box's four plan corners back to the line it was drawn on (its ends in by half its thickness); any other count refused", () => {
  // A 10 m fence from (2, 3) east, 0.2 m thick: its box runs 0.1 m past each end.
  const corners = [[1.9, 2.9], [12.1, 2.9], [12.1, 3.1], [1.9, 3.1]];
  const [a, b] = barrierLine(corners, "made-up");
  const ends = [a, b].sort((p, q) => p[0] - q[0]);
  for (const [got, want] of [[ends[0], [2, 3]], [ends[1], [12, 3]]]) assert.ok(Math.hypot(got[0] - want[0], got[1] - want[1]) < 1e-9, `${got} against ${want}`);
  // Slanted, in another corner order.
  const s = barrierLine([[0, 0], [0.6, 0.8], [-0.8 * 0.2 + 0.6, 0.6 * 0.2 + 0.8], [-0.8 * 0.2, 0.6 * 0.2]].reverse(), "made-up");
  assert.ok(Math.abs(Math.hypot(s[1][0] - s[0][0], s[1][1] - s[0][1]) - 0.8) < 1e-9, "1 m box, 0.2 m thick: a 0.8 m line");
  assert.throws(() => barrierLine([[0, 0], [1, 0], [1, 1]], "tile 18/1/2"), /^Error: tile 18\/1\/2: a barrier box on 3 plan points, not its 4 corners$/u);
});

test("footprintNames: a drawn building is its map building when every map point has a drawn point within the tolerance and the counts agree; two map buildings of one footprint both", () => {
  assert.equal(FOOTPRINT_TOLERANCE_M, 0.01);
  const square = (x, y, d) => [[[x, y], [x + d, y], [x + d, y + d], [x, y + d]]];
  const names = footprintNames([
    { key: "w1", tags: { building: "yes" }, rings: square(0, 0, 10) },
    { key: "w2", tags: { building: "house" }, rings: square(20, 0, 10) },
    { key: "w3", tags: { building: "shed" }, rings: square(20, 0, 10) },
  ]);
  // Off by the quantization (a few millimetres): named.
  assert.deepEqual(names([[0.003, -0.002], [10.004, 0], [10, 10.003], [0, 9.996]]).map((m) => m.key), ["w1"]);
  // Off by 2 cm: not.
  assert.deepEqual(names([[0.02, 0], [10, 0], [10, 10], [0, 10]]), []);
  // A point more (a footprint not the map's): not.
  assert.deepEqual(names([[0, 0], [5, 0], [10, 0], [10, 10], [0, 10]]), []);
  // One footprint, two map buildings: both.
  assert.deepEqual(names([[20, 0], [30, 0], [30, 10], [20, 10]]).map((m) => m.key).sort(), ["w2", "w3"]);
});
