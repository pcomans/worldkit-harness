// Mapped sidewalks over a hole in the ground (sidewalk-holes.mjs): an open
// pit is found with its depth; hills, cuttings, sunken roads and sidewalks
// on or under something are not; a piece that fills the pit resolves it.

import assert from "node:assert/strict";
import test from "node:test";

import { holeAlong, sidewalkHoles } from "../pipeline/lib/sidewalk-holes.mjs";
import { unsolvedSpots } from "../pipeline/lib/unsolved.mjs";

const line = [[0, 0], [60, 0], [120, 0]];
const sidewalk = (tags = {}, key = "w1") => ({ source_key: key, tags: { highway: "footway", footway: "sidewalk", ...tags }, line });
// Level ground at 4 m with a pit 5 m deep, 20 m long and 8 m wide on the sidewalk.
const pit = (x, y) => (x > 40 && x < 60 && Math.abs(y) < 4 ? -1 : 4);

test("a sidewalk over an open pit is found, with the pit's depth, place and length", () => {
  const [hole, ...rest] = sidewalkHoles([sidewalk()], pit);
  assert.equal(rest.length, 0);
  assert.equal(hole.source_key, "w1");
  assert.equal(hole.depth_m, 5);
  assert.ok(hole.at[0] > 40 && hole.at[0] < 60);
  assert.ok(Math.abs(hole.length_m - 20) <= 2, `${hole.length_m}`);
});

test("a pit on a hill reads against its lower rim, and the hill alone is no hole", () => {
  const hill = (x) => 4 + 0.1 * x;
  assert.deepEqual(sidewalkHoles([sidewalk()], hill), []);
  const [hole] = sidewalkHoles([sidewalk()], (x, y) => hill(x) - (x > 40 && x < 60 && Math.abs(y) < 4 ? 5 : 0));
  assert.ok(hole.depth_m > 3 && hole.depth_m <= 5, `${hole.depth_m}`);
});

test("low ground a street can have is no hole: a dip the road shares, a cutting open at one end, a shallow dip, missing ground", () => {
  // The street beside it (y < 0) dips with it: no rim on that side.
  assert.deepEqual(sidewalkHoles([sidewalk()], (x, y) => (x > 40 && x < 60 && y < 4 ? -1 : 4)), []);
  assert.deepEqual(sidewalkHoles([sidewalk()], (x, y) => (x > 40 && Math.abs(y) < 4 ? -1 : 4)), []);
  assert.deepEqual(sidewalkHoles([sidewalk()], (x, y) => (pit(x, y) < 0 ? 3 : 4)), []);
  assert.deepEqual(sidewalkHoles([sidewalk()], () => null), []);
});

test("only sidewalks on the ground are read", () => {
  for (const tags of [{ tunnel: "yes" }, { tunnel: "building_passage" }, { bridge: "yes" }, { layer: "1" }, { layer: "-1" }, { covered: "yes" }, { footway: "crossing" }]) {
    assert.deepEqual(sidewalkHoles([sidewalk(tags)], pit), [], JSON.stringify(tags));
  }
  assert.deepEqual(sidewalkHoles([sidewalk()], pit, { skip: new Set(["w1"]) }), []);
});

test("a hole past the move limit fails the build until a person decides it; a piece resolves it only where the ground is filled", () => {
  const item = (size_m) => ({ id: "sidewalk_in_hole:w1", kind: "sidewalk_in_hole", at: [50, 0], size_m, size_before_piece_m: 5 });
  assert.match(unsolvedSpots([item(5)], {}, 2).failing[0].failing, /sidewalk.*5 m deep/u);
  assert.deepEqual(unsolvedSpots([item(1.8)], {}, 2).failing, []);
  assert.deepEqual(unsolvedSpots([item(5)], { "sidewalk_in_hole:w1": { decision: "accept", size_m: 5 } }, 2).failing, []);
  const decision = { "sidewalk_in_hole:w1": { decision: "piece", piece: "fill", max_move_m: 6 } };
  const pieces = { fill: { touched: ["sidewalk_in_hole:w1"], touches: [] } };
  assert.equal(holeAlong(line, (x, y) => (x < 50 ? 4 : pit(x, y))).depth_m, 5);
  assert.equal(holeAlong(line, () => 4), null);
  assert.deepEqual(unsolvedSpots([item(0)], decision, 2, { pieces }).failing, []);
  assert.equal(unsolvedSpots([item(5)], decision, 2, { pieces }).failing.length, 1);
});
