// Suspected retaining walls (wall-steps.mjs; docs/GRADING.md, Walls): the
// survey's step across a barrier, read past the survey's smear and net of
// the slope either side, decided per stretch with hysteresis.

import assert from "node:assert/strict";
import test from "node:test";

import { MIN_WALL_M, suspectedWalls, wallGroups } from "../pipeline/lib/wall-steps.mjs";

// A 1 m survey, read between its vertices as the mesher does (south-west to
// north-east halves), of `height(i, j)`.
const surveyOf = (height) => (x, y) => {
  const [i, j] = [Math.floor(x), Math.floor(y)];
  const [u, v] = [x - i, y - j];
  return u >= v ? (1 - u) * height(i, j) + (u - v) * height(i + 1, j) + v * height(i + 1, j + 1) : (1 - v) * height(i, j) + (v - u) * height(i, j + 1) + u * height(i + 1, j + 1);
};
const smooth = (t) => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));
// The ground steps up `rise` m northward across y = 0, smeared over 2 m as a
// 1 m survey smears a wall, on a slope of `grade` rising northward.
const stepped = (rise, grade = 0, from = -Infinity, to = Infinity) => surveyOf((i, j) => 10 + grade * j + (i >= from && i <= to ? rise * smooth((j + 1) / 2) : 0));
const wall = (line, kind = "wall") => ({ source_key: "w1", barrier_class: kind, line });

test("a wall across a step in the survey is a suspected wall, its height the step, its high side named", () => {
  const [found] = suspectedWalls([wall([[0, 0], [40, 0]])], stepped(3));
  assert.ok(found, "not found");
  assert.ok(Math.abs(found.step_m - 3) < 0.05, `${found.step_m}`);
  assert.equal(found.high_side, "left");
  assert.ok(found.retaining_m > 35, `${found.retaining_m}`);
  assert.equal(suspectedWalls([wall([[40, 0], [0, 0]])], stepped(3))[0].high_side, "right");
});

test("a wall on a steep uniform slope, or on level ground, is no suspected wall", () => {
  // 1 in 2 across the wall: 4 m over the 8 m the step is read across.
  assert.deepEqual(suspectedWalls([wall([[0, 0], [40, 0]])], stepped(0, 0.5)), []);
  assert.deepEqual(suspectedWalls([wall([[0, 0], [40, 0]])], stepped(0)), []);
  // The same slope with a 1.5 m step in it: the step alone.
  const [found] = suspectedWalls([wall([[0, 0], [40, 0]])], stepped(1.5, 0.5));
  assert.ok(found && Math.abs(found.step_m - 1.5) < 0.05, JSON.stringify(found));
});

test("a step under a short stretch of a wall, or one that comes and goes station by station, is no suspected wall", () => {
  // The step under 2 m of a 40 m wall.
  assert.deepEqual(suspectedWalls([wall([[0, 0], [40, 0]])], stepped(3, 0, 20, 21)), []);
  // A step of 1.2 m alternating side every metre: the median along the wall is none.
  const zigzag = surveyOf((i, j) => 10 + (i % 2 ? 1.2 : -1.2) * smooth((j + 1) / 2));
  assert.deepEqual(suspectedWalls([wall([[0, 0], [40, 0]])], zigzag), []);
  // A real stretch of 8 m: found, its stretch about where the step is.
  const [found] = suspectedWalls([wall([[0, 0], [40, 0]])], stepped(3, 0, 10, 18));
  assert.ok(found && found.retaining_m >= MIN_WALL_M && found.stretches.length === 1 && found.stretches[0][0] > 7 && found.stretches[0][1] < 21, JSON.stringify(found));
});

test("one station's dip does not break a stretch: a 1.5 m step with a metre of level ground every 6 m is one stretch", () => {
  const dips = surveyOf((i, j) => 10 + (i % 6 === 0 ? 0 : 1.5) * smooth((j + 1) / 2));
  const [found] = suspectedWalls([wall([[0, 0], [40, 0]])], dips);
  assert.ok(found && found.stretches.length === 1 && found.retaining_m > 35, JSON.stringify(found));
});

test("hysteresis: a step hovering about the threshold makes one stretch, not many", () => {
  // 0.8-1.2 m, rising and falling every 3 m: begins at 1 m, holds above 0.5 m.
  const hover = surveyOf((i, j) => 10 + (1 + 0.2 * Math.sin(i)) * smooth((j + 1) / 2));
  const [found] = suspectedWalls([wall([[0, 0], [40, 0]])], hover);
  assert.ok(found && found.stretches.length === 1, JSON.stringify(found));
});

test("a retaining wall drawn with its low side on its right (OSM's convention) is found from a smaller step; against it, only a large one", () => {
  const small = stepped(0.7);
  // Drawn west to east, the high side (north) is on its left: OSM's way.
  const [agrees] = suspectedWalls([wall([[0, 0], [40, 0]], "retaining_wall")], small);
  assert.ok(agrees && agrees.agrees_with_osm === true, JSON.stringify(agrees));
  assert.deepEqual(suspectedWalls([wall([[0, 0], [40, 0]], "wall")], small), []);
  // Against it, the small step is no suspected wall; the mapped retaining
  // wall is listed all the same, its step and high side read.
  const [listed] = suspectedWalls([wall([[40, 0], [0, 0]], "retaining_wall")], small);
  assert.ok(listed && listed.suspected === false && listed.retaining_m === 0 && Math.abs(listed.step_m - 0.7) < 0.05 && listed.agrees_with_osm === false, JSON.stringify(listed));
  // On level ground too.
  const [plain] = suspectedWalls([wall([[0, 0], [40, 0]], "retaining_wall")], stepped(0));
  assert.ok(plain && plain.suspected === false && plain.step_m < 0.01, JSON.stringify(plain));
  const [against] = suspectedWalls([wall([[40, 0], [0, 0]], "retaining_wall")], stepped(2));
  assert.equal(against.agrees_with_osm, false);
});

test("where the survey is missing no step is read", () => {
  const holed = (x, y) => (x > 1 && x < 39 ? null : stepped(3)(x, y));
  assert.deepEqual(suspectedWalls([wall([[0, 0], [40, 0]])], holed), []);
});

// A wall the map splits across ways joined end to end is one wall; walls
// apart, or meeting only mid-way, are not.
test("wall groups: ways joined end to end are one wall", () => {
  const lines = new Map([["w1", [[0, 0], [10, 0]]], ["w12", [[10, 0], [20, 5]]], ["w3", [[20, 5], [30, 5]]], ["w4", [[50, 0], [60, 0]]], ["w5", [[5, 0], [5, -10]]]]);
  const found = [...lines.keys()].map((key) => ({ source_key: key }));
  const groups = wallGroups(found, lines).map((g) => g.ways);
  assert.deepEqual(groups, [["w1", "w3", "w12"], ["w4"], ["w5"]]);
});
