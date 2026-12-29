// Water that stands in a mapped basin, told from a dry one by the survey's laser hits (pipeline/lib/basin-water.mjs). Made-up basins.
import assert from "node:assert/strict";
import test from "node:test";

import { basinSquares, findBasinWater } from "../pipeline/lib/basin-water.mjs";
import { classify } from "../pipeline/lib/classify.mjs";
import { area, pointInMultiPolygon, rectangle } from "../pipeline/lib/geometry.mjs";
import { STEEP_M } from "../pipeline/lib/unmapped-walls.mjs";

const basin = (shape, tags = {}) => ({ source_key: "w501", tags: { natural: "water", water: "basin", ...tags }, line: null, area: shape, point: null });
/** Nine hits to the square metre from (-40, -40) to (80, 80), at height(x, y), none where it is null. */
function hitsOn(height) {
  const hits = [];
  for (let k = 0; k < 360 * 360; k += 1) {
    const x = -40 + ((k % 360) + 0.5) / 3, y = -40 + (Math.floor(k / 360) + 0.5) / 3, z = height(x, y);
    if (z != null) hits.push(x, y, z);
  }
  return Float32Array.from(hits);
}
const pool = (x, y) => Math.hypot(x - 20, y - 20) < 12;
/** A pit, its pool at 5 m, its sides rising from there. */
const pit = (x, y) => (pool(x, y) ? null : 5 + Math.min(6, 1.5 * (Math.hypot(x - 20, y - 20) - 12)));
const map = rectangle(4, 4, 32, 32);
/** over(x, y): whether something other than the ground sent the laser back there: a roof, a shrub. */
const find = (height, basins = [basin(map)], over = () => false) => {
  const hits = hitsOn(height), returns = [];
  for (let k = 0; k < hits.length; k += 3) returns.push(hits[k], hits[k + 1]);
  const above = hitsOn((x, y) => (over(x, y) ? 9 : null));
  for (let k = 0; k < above.length; k += 3) returns.push(above[k], above[k + 1]);
  return findBasinWater({ basins, hits, returns: Float32Array.from(returns) });
};

test("water stands where no hit came back from a basin and the ground round it is level", () => {
  const { waters } = find(pit);
  assert.equal(waters.length, 1);
  assert.equal(classify(waters[0]).material, "area_water");
  assert.ok(Math.abs(waters[0].found.rim_m - 5) < 0.4, JSON.stringify(waters[0].found));
  assert.ok(Math.abs(area(waters[0].area) - Math.PI * 144) < 45, `${area(waters[0].area)}`);
});

test("the pool has the survey's outline where the map is off it", () => {
  const [water] = find(pit, [basin(rectangle(-6, 4, 22, 32))]).waters;
  assert.ok(pointInMultiPolygon([30, 20], water.area), "in the pool, outside the map's outline");
  assert.ok(!pointInMultiPolygon([2, 20], water.area), "in the map's outline, on the bank");
});

test("a dry basin stays ground, whatever its tags say", () => {
  const dry = (x, y) => (pool(x, y) ? 5 : pit(x, y));
  assert.deepEqual(find(dry).waters, []);
  assert.deepEqual(find(dry, [basin(map, { intermittent: "no" })]).waters, []);
});

test("a shed or a thicket on the dry floor of a basin is no pool, though no ground was hit under it", () => {
  const shed = (x, y) => x > 14 && x < 24 && y > 14 && y < 24;
  assert.deepEqual(find((x, y) => (shed(x, y) ? null : 5), [basin(map)], shed), { waters: [], left: { dry: 1 } });
});

test("a survey too thin to tell a pool from its own gaps finds none", () => {
  // One hit in each 1.4 m, on a level floor.
  const line = (v) => Math.floor((v + 40) / 1.4) !== Math.floor((v + 40 - 1 / 3) / 1.4), thin = (x, y) => (line(x) && line(y) ? 5 : null);
  assert.deepEqual(find(thin), { waters: [], left: { "survey too thin": 1 } });
});

test("two pools of one basin are two waters, each with its own level", () => {
  const [low, high] = [(x, y) => Math.hypot(x - 11, y - 18) < 5, (x, y) => Math.hypot(x - 25, y - 18) < 5];
  const { waters } = find((x, y) => (low(x, y) || high(x, y) ? null : x < 18 ? 5 : 6));
  assert.deepEqual(waters.map((w) => Math.round(w.found.rim_m)), [5, 6]);
  assert.equal(new Set(waters.map((w) => w.source_key)).size, 2);
});

test("a basin mapped twice holds its water once", () => {
  const { waters } = find(pit, [basin(map), { ...basin(rectangle(2, 2, 34, 34)), source_key: "r501", tags: { landuse: "basin" } }]);
  assert.equal(waters.length, 1);
});

test("a hole is no pool where the ground round it is not level, where it is small, or where the survey ends", () => {
  assert.deepEqual(find((x, y) => (pool(x, y) ? null : 5 + 0.2 * x)), { waters: [], left: { "rim not level": 1 } });
  assert.deepEqual(find((x, y) => (Math.hypot(x - 20, y - 20) < 2.5 ? null : 5)), { waters: [], left: { dry: 1 } });
  assert.deepEqual(find((x, y) => (x > 12 && y > 5 && y < 31 ? null : 5)), { waters: [], left: { "no rim": 1 } });
});

test("a hole beside a basin is not its water", () => {
  assert.deepEqual(find(pit, [basin(rectangle(-20, -20, 0, 0))]).waters, []);
});

test("a basin too long for two blocks to see alike is left", () => {
  assert.deepEqual(find(pit, [basin(rectangle(0, 0, 140, 60))]), { waters: [], left: { "too long": 1 } });
});

test("the hits that decide are asked for: over the basin and round it", () => {
  const squares = basinSquares([basin(map)]), held = new Set();
  for (let k = 0; k < squares.length; k += 2) held.add(`${squares[k]},${squares[k + 1]}`);
  for (const [x, y] of [[20, 20], [-5, 20], [41, 41]]) assert.ok(held.has(`${Math.floor(x / STEEP_M)},${Math.floor(y / STEEP_M)}`), `${x}, ${y}`);
});
