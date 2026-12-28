import assert from "node:assert/strict";
import test from "node:test";
import { profile } from "../tools/landmark-ground.mjs";

test("a rotated site keeps short sides and separates wall from street elevations", () => {
  const site = { now: { outline: [[8, 2], [8, 6], [7, 6], [7, 2]] } };
  const rows = profile(site, ([e, n]) => e + n);
  assert.deepEqual(rows.map(r => r.edge), [0, 0, 1, 2, 2, 3]);
  assert.deepEqual(rows[0], { edge: 0, u: 1, v: 0, wall_m: 11, outside_m: 12.5 });
  assert.deepEqual(rows[3], { edge: 2, u: 3, v: 1, wall_m: 12, outside_m: 10.5 });
  assert.throws(() => profile(site, () => null), /edge 0/);
});
