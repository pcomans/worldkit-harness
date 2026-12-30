import assert from "node:assert/strict";
import test from "node:test";

import { FAR_LEVELS, levelSea } from "../pipeline/lib/far-levels.mjs";
import { area, bounds, rectangle } from "../pipeline/lib/geometry.mjs";
import { dryPit, openSea } from "../pipeline/lib/open-sea.mjs";

// A level town at 5 m, the sea along its west side, and holes dug to -2 m:
// the water stands at 0. A hole is a dry pit unless it reaches the sea or
// the map says it holds water (docs/SHAPES.md, The land outline and the
// waterline).
const clip = rectangle(0, 0, 200, 160);
const shore = [-20, -20, 30, 180];
const ramp = [70, 20, 130, 90]; // crosses the bands' lines
const pond = [100, 100, 185, 145];
const holds = ([x0, y0, x1, y1], x, y) => x >= x0 && x <= x1 && y >= y0 && y <= y1;
const surfaceOf = (holes) => ({ vertexElevation: (i, j) => (holes.some((h) => holds(h, i, j)) ? -2 : 5) });
const seaOf = (level, holes) => [...levelSea(surfaceOf(holes), clip, 1, 0, 4 * level.outline_tolerance_m, level, 32 * level.tile_chunks).bands].flatMap((band) => band.parts.flat());
const wetAt = (polygons, [x0, y0, x1, y1]) => polygons.some((p) => {
  const b = bounds([p]);
  return b.min_x < x1 && b.max_x > x0 && b.min_y < y1 && b.max_y > y0;
});

for (const [index, level] of FAR_LEVELS.entries()) {
  test(`level ${index + 1}: a pit below the water that the sea does not reach is no water`, () => {
    const all = seaOf(level, [shore, ramp, pond]);
    assert.ok(wetAt(all, ramp), "the shore rule alone calls the ramp water");
    const { sea, pits } = openSea(all, clip, [rectangle(110, 105, 175, 140)]);
    assert.ok(!wetAt(sea, ramp), "the ramp is dry");
    assert.equal(pits.length, 1, "one pit, whole across the bands");
    assert.ok(wetAt(sea, [0, 0, 25, 160]), "the sea stays");
    assert.ok(wetAt(sea, pond), "water the map holds stays");
    assert.ok(Math.abs(area(sea) + area(pits) - area(all)) < 0.01, "nothing else changed");
  });

  test(`level ${index + 1}: an inlet the sea runs into stays water`, () => {
    const all = seaOf(level, [shore, [20, 60, 124, 100]]);
    const { sea, pits } = openSea(all, clip, []);
    assert.deepEqual(pits, []);
    assert.deepEqual(sea, all);
  });
}

test("a harbour behind a narrow channel, just below the water, is water at every level", () => {
  const place = rectangle(0, 0, 500, 400);
  const holes = [[-20, -20, 60, 420], [60, 190, 160, 200], [160, 75, 410, 325]];
  const surface = { vertexElevation: (i, j) => (holes.some((h) => holds(h, i, j)) ? -0.1 : 3) };
  const wet = (level) => [...levelSea(surface, place, 1, 0, 4 * level.outline_tolerance_m, level, 32 * level.tile_chunks).bands].flatMap((band) => band.parts.flat());
  const near = openSea(wet(FAR_LEVELS[0]), place, []);
  assert.deepEqual(near.pits, []);
  const alone = FAR_LEVELS.map((level) => openSea(wet(level), place, []).pits.length);
  assert.ok(alone.some((n) => n > 0), "a coarse level alone calls the harbour a pit");
  for (const level of FAR_LEVELS) assert.deepEqual(openSea(wet(level), place, near.sea.map((p) => [p])).pits, []);
});

test("a dry pit that is a mere line is named by a corner of it", () => {
  assert.match(dryPit([[[7, 3], [9, 3], [8, 3]]]), /joined to no water: 0 m² at plan 7, 3 m$/);
  assert.match(dryPit(rectangle(...ramp)[0]), /4200 m² at plan /);
});
