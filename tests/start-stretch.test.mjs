// Where a car can start (pipeline/lib/start-stretch.mjs), on made-up cells.

import assert from "node:assert/strict";
import test from "node:test";

import { tileId } from "../pipeline/lib/quad-grid.mjs";
import { chooseStarts, firstOnGround, refuseRoadless } from "../pipeline/lib/start-stretch.mjs";

// A row of eight cells 100 m wide, two blocks of four, all of it land and built.
const row = Array.from({ length: 8 }, (_, x) => tileId(16, x, 0));
const site = (block, codes = row) => ({
  codes, option: (name) => (name === "block" ? block : null), cellIndex: (code) => [Number(code.split("/")[1])], cellRect: (x) => [x * 100_000, 0, (x + 1) * 100_000, 100_000],
  clip: [[[[-100, -100], [900, -100], [900, 200], [-100, 200], [-100, -100]]]], inBuilt: () => true,
});
const road = (line, tags = {}) => ({ road_class: "vehicle", feature: { line, tags: { highway: "residential", ...tags } } });
const street = (x, tags) => road([[100 * x + 20, 50], [100 * x + 60, 50]], tags);
const chosen = (...args) => [...chooseStarts(...args).keys()];

test("the build starts the car on the usable road nearest the middle, whatever the middle cell itself has", () => {
  assert.deepEqual(chosen(site(), [street(0), street(3), street(7)], null), [row[3]]);
  assert.deepEqual(chosen(site(), [street(4, { access: "private" }), street(7)], null), [row[7]]);
  assert.throws(() => chooseStarts(site(), [street(4, { access: "private" })], null), /no cell built has a stretch of vehicle road/);
});

test("a block starts the car in its own cells, never in the ring's, and has no start where they have no road", () => {
  const held = row.slice(3); // the second block, and a cell of the first round it
  assert.deepEqual(chosen(site("14/1/0", held), [street(3), street(7)], null), [row[7]]);
  assert.deepEqual(chosen(site("14/1/0", held), [street(3)], null), []);
  assert.doesNotThrow(() => refuseRoadless(site("14/1/0", held), [street(3)], null));
});

test("a start cell given is used, and refused before the long steps where no road enters it", () => {
  assert.deepEqual(chosen(site(), [street(3), street(7)], [row[7]]), [row[7]]);
  assert.throws(() => refuseRoadless(site(), [street(3)], [row[7]]), new RegExp(`the start cell ${row[7]} has no stretch of vehicle road`));
  assert.throws(() => chooseStarts(site(), [street(3)], [row[7]]), new RegExp(`the start cell ${row[7]} has no stretch of vehicle road`));
});

test("a start cell is not refused early for a road that a bridge later cuts to a stretch inside it", () => {
  assert.doesNotThrow(() => refuseRoadless(site(), [road([[-20, 50], [60, 50]])], [row[0]]));
  const cut = [road([[20, 50], [60, 50]])]; // the bridge carries its first 40 m
  assert.deepEqual(chooseStarts(site(), cut, [row[0]]).get(row[0]), [[[20, 50], [60, 50]]]);
});

test("the car starts on the longest stretch with ground under its middle: a road out on a pier has none", () => {
  const pier = road([[10, 80], [90, 80]]), quay = road([[20, 50], [60, 50]]), lane = road([[20, 20], [40, 20]]);
  const found = chooseStarts(site(), [lane, pier, quay], [row[0]]).get(row[0]);
  assert.deepEqual(found, [pier, quay, lane].map(({ feature }) => feature.line));
  const land = (line) => line.map(([x, y]) => (y < 70 ? [x, 3, -y] : null));
  assert.deepEqual(firstOnGround(found, land), { from: [20, 50], to: [60, 50], at: [40, 3, -50] });
  assert.equal(firstOnGround([pier.feature.line], land), undefined);
});
