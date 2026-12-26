// Ground left climbing a building's wall (climbing-ground.mjs).
import assert from "node:assert/strict";
import test from "node:test";

import { climbingGround } from "../pipeline/lib/climbing-ground.mjs";
import { rectangle } from "../pipeline/lib/geometry.mjs";

const HOUSE = rectangle(0, 0, 20, 10);
const south = (rise) => (x, y) => rise(-y);
const none = () => false;

test("ground that climbs a wall, or falls away from it, is found where it does", () => {
  for (const sign of [1, -1]) {
    const found = climbingGround(HOUSE, south((d) => (d > 0 ? sign * Math.max(0, 2 - d) : 0)), none);
    assert.equal(Math.sign(found.climb_m), sign);
    assert.ok(Math.abs(found.climb_m) > 1.5 && found.length_m === 20 && found.at[1] < 0, JSON.stringify(found));
  }
});

test("a hillside, a quay's edge near a wall, a short heap and ground under a neighbour are none", () => {
  for (const slope of [0.4, 0.7, 1]) assert.equal(climbingGround(HOUSE, (x, y) => slope * y, none), null, `${slope}`);
  assert.equal(climbingGround(HOUSE, south((d) => (d < 5 ? 4 : -1)), none), null);
  assert.equal(climbingGround(HOUSE, (x, y) => (y < 0 && x < 3 ? Math.max(0, 2 + y) : 0), none), null);
  assert.equal(climbingGround(HOUSE, south((d) => (d > 0 ? Math.max(0, 2 - d) : 0)), (x, y) => y < -2), null);
});

test("a courtyard's walls and a round tower's are read like any other", () => {
  const court = [[...rectangle(0, 0, 40, 40)[0], [[10, 10], [10, 30], [30, 30], [30, 10]]]];
  const inCourt = (x, y) => (x > 10 && x < 30 && y > 10 && y < 30 ? Math.max(0, 3 - 2 * Math.min(x - 10, 30 - x, y - 10, 30 - y)) : 0);
  assert.ok(climbingGround(court, inCourt, none)?.climb_m > 1.5);
  const round = [[Array.from({ length: 60 }, (_, k) => [9 * Math.cos(k * Math.PI / 30), 9 * Math.sin(k * Math.PI / 30)])]];
  assert.ok(climbingGround(round, (x, y) => Math.max(0, 3 - 2 * (Math.hypot(x, y) - 9)), none)?.length_m > 50);
});
