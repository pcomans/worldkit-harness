// The survey beside a building (ground-at-buildings.mjs).
import assert from "node:assert/strict";
import test from "node:test";

import { AT_BUILDINGS, correctSurvey, groundAtBuildings } from "../pipeline/lib/ground-at-buildings.mjs";
import { rectangle } from "../pipeline/lib/geometry.mjs";

// A made-up survey of 80 m by 80 m, half a metre a pixel, its frame the plan's own.
const SIDE = 160, STEP = 0.5;
function surveyed(heightAt) {
  const h = Float64Array.from({ length: SIDE * SIDE }, (_, k) => heightAt((k % SIDE + 0.5) * STEP, 80 - (Math.floor(k / SIDE) + 0.5) * STEP));
  const inIt = (c, r) => c >= 0 && r >= 0 && c < SIDE && r < SIDE;
  return { left: 0, top: 80, width: SIDE, height: SIDE, dx: STEP, dy: STEP, value: (c, r) => (inIt(c, r) ? h[r * SIDE + c] : null), correct: (c, r, v) => { h[r * SIDE + c] = v; },
    at: (x, y) => h[Math.floor((80 - y) / STEP) * SIDE + Math.floor(x / STEP)] };
}
const same = (p) => p;
const correct = (raster, footprints, water = null) => groundAtBuildings({ raster, toPlan: same, toLonLat: same, footprints, water });
const HOUSE = rectangle(30, 30, 50, 50);
/** Metres outside the house. */
const off = (x, y) => Math.hypot(Math.max(30 - x, 0, x - 50), Math.max(30 - y, 0, y - 50));
/** Open ground, with the guess the survey holds under the house bleeding `reach` metres out of it. */
const bled = (ground, guess, reach = 2) => (x, y) => ground(x, y) + Math.max(0, 1 - off(x, y) / reach) * guess;

test("ground that climbs a wall, or falls away from it, is held to the ground a few metres out", () => {
  for (const guess of [4, -4]) {
    const raster = surveyed(bled(() => 5, guess));
    assert.ok(Math.abs(raster.at(29.75, 40) - 5) > 2, "the survey's own climb");
    correct(raster, [HOUSE]);
    for (const [x, y] of [[29.75, 40], [29.25, 31], [40, 50.25], [50.25, 50.25], [30.75, 40]]) assert.ok(Math.abs(raster.at(x, y) - 5) <= AT_BUILDINGS.keep_m + 0.15, `${x}, ${y}: ${raster.at(x, y)}`);
    // Open ground, and what lies deep under the house, stay the survey's.
    assert.equal(raster.at(20, 40), 5);
    assert.equal(raster.at(40, 40), 5 + guess);
  }
});

test("a hillside keeps its slope up to the wall, and the guess on it goes", () => {
  const hill = (x, y) => 0.25 * x + 0.1 * y, clean = surveyed(hill), raster = surveyed(bled(hill, 4));
  correct(clean, [HOUSE]);
  correct(raster, [HOUSE]);
  for (const [x, y] of [[29.75, 40.25], [50.25, 40.25], [40.25, 29.75], [40.25, 50.25]]) {
    assert.ok(Math.abs(clean.at(x, y) - hill(x, y)) < 0.02, `${x}, ${y}: ${clean.at(x, y)} for ${hill(x, y)}`);
    assert.ok(Math.abs(raster.at(x, y) - hill(x, y)) < AT_BUILDINGS.keep_m + 0.4, `${x}, ${y}: ${raster.at(x, y)} for ${hill(x, y)}`);
  }
});

test("a hill as steep as earth stands is left as surveyed at a building on it", () => {
  for (const slope of [0.4, 0.8, 1]) for (const house of [HOUSE, rectangle(30, 30, 36, 50)]) {
    const hill = (x) => slope * Math.max(0, x - 20), raster = surveyed(hill);
    correct(raster, [house]);
    for (let x = 20.25; x < 60; x += 0.5) for (let y = 25.25; y < 55; y += 0.5) assert.ok(Math.abs(raster.at(x, y) - hill(x)) < 0.1, `${slope}: ${x}, ${y}: ${raster.at(x, y)} for ${hill(x)}`);
  }
});

test("a step at a door stays, and between two close houses the middle of the alley decides", () => {
  const step = surveyed((x, y) => 5 + (off(x, y) < 1 ? 0.3 : 0));
  correct(step, [HOUSE]);
  assert.ok(Math.abs(step.at(29.75, 40) - 5.3) < 0.05, `${step.at(29.75, 40)}`);
  const next = rectangle(54, 30, 70, 50), alley = surveyed((x) => 5 + (x > 30 && x < 70 ? Math.max(0, 1 - Math.min(Math.abs(x - 50), Math.abs(x - 54)) / 1.5 * (x > 50 && x < 54 ? 1 : 0)) * 3 : 0));
  assert.ok(alley.at(50.25, 40) > 7);
  correct(alley, [HOUSE, next]);
  // The guess has bled into most of the strip, so some of it stays.
  assert.ok(alley.at(50.25, 40) < 6 && alley.at(53.75, 40) < 6, `${alley.at(50.25, 40)} ${alley.at(53.75, 40)}`);
});

test("a quay a few metres from a shed stays level to its edge", () => {
  const shore = surveyed((x) => (x > 24.5 ? 4 : -1));
  correct(shore, [HOUSE]);
  for (const [x, y] of [[29.75, 40], [28.25, 40], [27.25, 33]]) assert.equal(shore.at(x, y), 4, `${x}, ${y}`);
});

test("a quay narrower than what is trusted keeps its height, and the water beside it its own", () => {
  for (const wide of [1, 2, 3, 4, 5]) {
    // As surveyed the edge is no step but a slope, metres wide.
    for (const smear of [0.01, 2.5]) {
      const shore = surveyed((x) => Math.max(-0.3, Math.min(4, 4 - (4.3 * (30 - wide - x)) / smear)));
      correct(shore, [HOUSE], 1);
      for (let x = 30.25 - wide; x < 32; x += 0.5) assert.ok(Math.abs(shore.at(x, 40) - 4) < 0.05, `${wide} m wide over ${smear} m, at ${x}: ${shore.at(x, 40)}`);
      assert.ok(Math.abs(shore.at(29.75 - wide - smear, 40) + 0.3) < 1e-6);
    }
  }
});

test("a building mapped twice hides its ground as one does", () => {
  const [once, twice] = [surveyed(bled(() => 5, 4)), surveyed(bled(() => 5, 4))];
  correct(once, [HOUSE]);
  correct(twice, [HOUSE, rectangle(30, 30, 50, 50)]);
  for (let x = 25.25; x < 33; x += 0.5) assert.equal(twice.at(x, 40), once.at(x, 40));
});

test("a pixel's height does not depend on the buildings far from it", () => {
  const ground = bled((x, y) => 0.1 * x + Math.sin(x / 5) + Math.cos(y / 4), 3), [alone, both] = [surveyed(ground), surveyed(ground)];
  correct(alone, [HOUSE]);
  correct(both, [rectangle(66, 60, 78, 78), HOUSE]);
  for (let x = 25.25; x < 55; x += 0.5) for (let y = 25.25; y < 55; y += 0.5) assert.equal(both.at(x, y), alone.at(x, y));
});

test("a garage door in a building's face stays there; one on the step in open ground moves, and the map with it", () => {
  const door = { source_key: "n1", point: [30, 40], tags: { amenity: "parking_entrance" } };
  const ramp = { source_key: "w1", line: [[0, 40], [30, 40]], tags: { highway: "service" } };
  const house = { source_key: "w2", area: HOUSE, tags: { building: "yes" } };
  const down = (x) => 5 - Math.min(30, x) / 8;
  const run = (heightAt, mapFeatures) => {
    const grid = surveyed(heightAt);
    const sampleLonLat = (x, y) => {
      const [c, r] = [x / STEP - 0.5, (SIDE * STEP - y) / STEP - 0.5], [i, j] = [Math.floor(c), Math.floor(r)], [u, v] = [c - i, r - j];
      return (grid.value(i, j) * (1 - u) + grid.value(i + 1, j) * u) * (1 - v) + (grid.value(i, j + 1) * (1 - u) + grid.value(i + 1, j + 1) * u) * v;
    };
    return correctSurvey({ raster: { grids: [grid], sampleLonLat }, projection: { toPlan: same, toLonLat: same }, mapFeatures, water: null });
  };
  assert.equal(run(bled(down, 4), [door, ramp, house]).atFoot.size, 0);
  const open = run((x) => (x < 28.5 ? down(x) : Math.min(5, down(28.5) + (x - 28.5) * 1.5)), [door, ramp]);
  assert.equal(open.atFoot.size, 2);
  assert.ok(open.mapFeatures[1].line[1][0] < 29 && open.raised.length === 1);
});
