// Where a car can start (pipeline/lib/start-stretch.mjs), on one made-up cell.

import assert from "node:assert/strict";
import test from "node:test";

import { refuseRoadless, startStretch } from "../pipeline/lib/start-stretch.mjs";

// A cell 100 m wide, all of it land and built.
const site = {
  option: () => null, cellIndex: () => [0, 0], cellRect: () => [0, 0, 100_000, 100_000],
  clip: [[[[-100, -100], [200, -100], [200, 200], [-100, 200], [-100, -100]]]], inBuilt: () => true,
};
const road = (line) => ({ road_class: "vehicle", feature: { line, tags: { highway: "residential" } } });

test("a start cell is not refused early for a road that a bridge later cuts to a stretch inside it", () => {
  const whole = [road([[-20, 50], [60, 50]])];
  const cut = [road([[20, 50], [60, 50]])]; // the bridge carries its first 40 m
  assert.deepEqual(startStretch(site, cut)("made-up"), [[20, 50], [60, 50]]);
  assert.doesNotThrow(() => refuseRoadless(site, whole, ["made-up"]));
});

test("a start cell no road enters is refused early", () => {
  assert.throws(() => refuseRoadless(site, [road([[-20, 150], [60, 150]])], ["made-up"]), /the start cell made-up has no stretch of vehicle road/);
});
