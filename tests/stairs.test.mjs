// Outdoor stairs from the map's flights (stairs.mjs).
import assert from "node:assert/strict";
import test from "node:test";

import { RISER_M, planStairs } from "../pipeline/lib/stairs.mjs";
import { area } from "../pipeline/lib/geometry.mjs";
import { closedSolidFaults } from "../pipeline/lib/solid-checks.mjs";

const flight = (line, tags = {}) => ({ feature: { source_key: "w1", line, tags: { highway: "steps", ...tags } }, width_m: 2 });
const plan = (height, line = [[0, 0], [12, 0]], tags) => planStairs({ flights: [flight(line, tags)], height, inPlace: () => true, obstacles: [] });
const hill = (x) => Math.max(0, Math.min(12, x)) * 0.4;
const closed = (solid) => closedSolidFaults({ positions: solid.positions, triangles: solid.groups.flatMap((g) => g.triangles) });
// The top of the stairs over a point of the line.
const topAt = (solid, x) => {
  const tops = solid.positions.filter((p) => Math.abs(p[0] - x) < 0.6).map((p) => p[1]);
  return Math.max(...tops);
};

test("a flight climbs its slope in even risers, over the ground and never far off it", () => {
  for (const line of [[[0, 0], [12, 0]], [[12, 0], [0, 0]]]) {
    const { stairs: [stair], left } = plan(hill, line);
    assert.deepEqual(left, []);
    assert.deepEqual(closed(stair.solid), []);
    assert.equal(stair.report.steps, Math.round(4.8 / RISER_M));
    assert.ok(Math.abs(stair.report.riser_m - RISER_M) < 0.02);
    for (let x = 1; x < 12; x += 1) assert.ok(topAt(stair.solid, x) >= hill(x) && topAt(stair.solid, x) < hill(x) + 0.75, `${x}`);
  }
});

test("level ground along a flight becomes a landing", () => {
  const terrace = (x) => (x < 5 ? 0.4 * x : x < 9 ? 2 : 2 + 0.4 * (x - 9));
  const { stairs: [stair] } = plan(terrace, [[0, 0], [14, 0]]);
  assert.ok(stair.report.longest_tread_m > 3, JSON.stringify(stair.report));
});

test("a flight turns with its line and stays closed", () => {
  for (const line of [[[0, 0], [6, 0], [6, 6]], [[6, 6], [6, 0], [0, 0]], [[0, 0], [5.3, 0], [9, 4]]]) for (const slope of [0.3, 0.4, 0.55]) {
    const { stairs: [stair] } = plan((x, y) => slope * (x + y), line);
    assert.deepEqual(closed(stair.solid), []);
    // No tread lies over another.
    const laid = stair.bays.reduce((sum, ring) => sum + area([[ring]]), 0);
    assert.ok(Math.abs(laid - area([stair.footprint])) < 0.01, `${laid} ${area([stair.footprint])}`);
  }
});

test("no stairs on level ground, up a cliff, indoors, on a bridge or for an escalator; each left out says why", () => {
  for (const [height, tags] of [[() => 3, {}], [(x) => (x > 6 ? 9 : 0), {}], [hill, { indoor: "yes" }], [hill, { bridge: "yes" }], [hill, { conveying: "forward" }], [hill, { tunnel: "yes" }], [hill, { layer: "1" }], [hill, { level: "-1;0" }], [() => null, {}]]) {
    const { stairs, left } = plan(height, undefined, tags);
    assert.equal(stairs.length, 0, JSON.stringify(tags));
    assert.ok(left.length === 1 && left[0].why, JSON.stringify(tags));
  }
});

test("a building in the way leaves the flight out", () => {
  const { stairs, left } = planStairs({ flights: [flight([[0, 0], [12, 0]])], height: hill, inPlace: () => true, obstacles: [{ what: "the building w2", shape: [[[[5, -3], [7, -3], [7, 3], [5, 3]]]] }] });
  assert.equal(stairs.length, 0);
  assert.match(left[0].why, /the building w2/u);
});

test("a flight over a crest is left out, not built level into the air; a small dip is a landing", () => {
  const over = plan((x) => (x < 6 ? 0.8 * x : 4.8 - 0.7 * (x - 6)));
  assert.equal(over.stairs.length, 0);
  assert.match(over.left[0].why, /falls more than 1 m/u);
  assert.equal(plan((x) => hill(x) - (x > 5 && x < 6 ? 0.6 : 0)).stairs.length, 1);
});

test("a flight mapped into a road or up to a door ends at the edge; one mostly in the way is left out", () => {
  const box = (a, b) => [[[[a, -5], [b, -5], [b, 5], [a, 5], [a, -5]]]];
  const built = (obstacles, line = [[0, 0], [12, 0]]) => planStairs({ flights: [flight(line)], height: hill, inPlace: () => true, obstacles: obstacles.map((shape, k) => ({ what: `the road w${k + 2}`, shape })) });
  for (const line of [[[0, 0], [12, 0]], [[12, 0], [0, 0]]]) {
    const { stairs: [stair], left } = built([box(-4, 2), box(11.99, 20)], line);
    assert.deepEqual(left, []);
    assert.deepEqual(closed(stair.solid), []);
    const xs = stair.solid.positions.map((p) => p[0]);
    assert.ok(Math.min(...xs) >= 2 && Math.min(...xs) < 2.5 && Math.max(...xs) <= 12 && Math.max(...xs) > 11.5, `${Math.min(...xs)} ${Math.max(...xs)}`);
  }
  for (const shapes of [[box(-4, 7)], [box(5, 6)]]) {
    const { stairs, left } = built(shapes);
    assert.equal(stairs.length, 0);
    assert.match(left[0].why, /the road w2/u);
  }
});

test("a slope across the flight does not make it too steep", () => {
  const wide = { ...flight([[0, 0], [12, 0]]), width_m: 4 };
  const { stairs, left } = planStairs({ flights: [wide], height: (x, y) => hill(x) + 0.25 * y, inPlace: () => true, obstacles: [] });
  assert.deepEqual(left, []);
  assert.ok(Math.abs(stairs[0].report.rise_m - 4.8) < 0.5);
});

test("any level below the ground leaves a flight out, in whatever order they are written", () => {
  for (const level of ["-1;0", "0;-1", "-2--1"]) assert.equal(plan(hill, undefined, { level }).stairs.length, 0, level);
  for (const level of ["0", "0;1", "1-2"]) assert.equal(plan(hill, undefined, { level }).stairs.length, 1, level);
});

test("two bends close together: each side fans round its own, and what cannot be laid is left out with why", () => {
  const close = (line, width_m, height = (x, y) => 0.4 * (x + y)) => planStairs({ flights: [{ ...flight(line), width_m }], height, inPlace: () => true, obstacles: [] });
  for (const [line, width] of [[[[0, 0], [5, 0], [5, 1.5], [10, 1.5]], 2], [[[0, 0], [6, 0], [6, 2.5], [12, 2.5]], 4]]) {
    const { stairs: [stair] } = close(line, width);
    assert.deepEqual(closed(stair.solid), []);
    const signed = (ring) => ring.reduce((sum, [x, y], k) => sum + x * ring[(k + 1) % ring.length][1] - ring[(k + 1) % ring.length][0] * y, 0);
    assert.equal(new Set(stair.bays.map((ring) => Math.sign(signed(ring)))).size, 1);
  }
  // Back on itself: the two inside corners are one place.
  const { stairs, left } = close([[0, 0], [5, 0], [5, 2], [0, 2.2]], 3, (x, y) => y + 0.05 * x);
  assert.equal(stairs.length, 0);
  assert.match(left[0].why, /bends/u);
});
