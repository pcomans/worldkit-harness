// The build's exit status (build-verdict.mjs, as build-slice.mjs uses it):
// the graded flag passed through to the unsolved spots, and every check
// that fails the build.

import assert from "node:assert/strict";
import test from "node:test";

import { buildVerdict } from "../pipeline/lib/build-verdict.mjs";
import { withCovers } from "../pipeline/lib/unsolved.mjs";

// A wall whose ground the build moves 4 m over a row of field vertices x0..x1 at y = 0.
const row = (x0, x1) => Array.from({ length: x1 - x0 + 1 }, (_, k) => [x0 + k, 0]).flat();
const wall = (x1) => ({ id: "retaining_wall:w8", kind: "retaining_wall", at: [0, 8], size_m: 4, patches: [
  withCovers({ at: [0, 0], move_m: 4, area_m2: x1 + 1, excess_m3: 2 * (x1 + 1), box: [0, 0, x1, 0], by: [{ key: "a", move_m: 4 }] }, row(0, x1)),
] });
const accept = { decision: "accept", size_m: 4, patches: [{ at: [0, 0], size_m: 4, box: [0, 0, 10, 0], excess_m3: 22, by: ["a"] }] };
const verdict = (args) => buildVerdict({ maxMove: 2, graded: true, ...args });

test("the build passes with every spot accepted and nothing else failing; the graded flag must be given", () => {
  assert.deepEqual(verdict({ items: [wall(10)], decisions: { "retaining_wall:w8": accept } }).failures, []);
  assert.throws(() => buildVerdict({ items: [], maxMove: 2 }), /graded must be true or false/u);
});

test("an unaccepted spot, a patch past its accept, an accepted patch matching nothing, or a stale decision fails a graded build", () => {
  const failing = verdict({ items: [wall(10)] });
  assert.deepEqual(failing.failures.map((f) => f.split(":").slice(0, 2).join(":")), ["unsolved spot retaining_wall:w8"]);
  assert.match(verdict({ items: [wall(14)], decisions: { "retaining_wall:w8": accept } }).failures.join(), /reaches outside its accepted box/u);
  // The wall's ground now within the limit: its accepted patch matches nothing.
  const fixed = { ...wall(10), size_m: 1.5, patches: [] };
  assert.match(verdict({ items: [fixed], decisions: { "retaining_wall:w8": accept } }).failures.join(), /lies on no patch the build finds/u);
  // A decision for a spot the build no longer finds.
  const stale = verdict({ items: [], decisions: { "retaining_wall:w8": accept } });
  assert.deepEqual([stale.todo.stale.map((d) => d.id), stale.failures.length], [["retaining_wall:w8"], 1]);
  assert.match(stale.failures[0], /^the decision for retaining_wall:w8: the build no longer finds this spot/u);
});

test("a build that does not grade only reports a stale decision or an accepted patch it does not find", () => {
  const stale = verdict({ items: [], decisions: { "retaining_wall:w8": accept }, graded: false });
  assert.deepEqual([stale.todo.stale.map((d) => d.id), stale.failures], [["retaining_wall:w8"], []]);
  const fixed = { ...wall(10), size_m: 1.5, patches: [] };
  assert.deepEqual(verdict({ items: [fixed], decisions: { "retaining_wall:w8": accept }, graded: false }).failures, []);
});

test("the build's other checks fail it: the ground check, the gate's faults or undrivable roads, a box resting on nothing", () => {
  const clean = { items: [] };
  assert.deepEqual(verdict(clean).failures, []);
  assert.equal(verdict({ ...clean, checked: [{ level: 0, failures: [] }, { level: 1, failures: ["open edges"] }] }).failures.length, 1);
  assert.equal(verdict({ ...clean, gate: { faults: [{}], undrivable: [] } }).failures.length, 1);
  assert.equal(verdict({ ...clean, gate: { faults: [], undrivable: [{}] } }).failures.length, 1);
  assert.deepEqual(verdict({ ...clean, checked: [{ level: 0, failures: [] }], gate: { faults: [], undrivable: [] } }).failures, []);
  // A drawn building box resting on nothing (rests-on.mjs, PHP-317): each one a failure, as said.
  assert.deepEqual(verdict({ ...clean, boxes: ["the building w1: a box rests on nothing"] }).failures, ["the building w1: a box rests on nothing"]);
  // A tile whose land lies beyond its level's bound (far-mesh.mjs, beyond): drawn, and a failure, as said.
  assert.deepEqual(verdict({ ...clean, tiles: ["level 1, tile a: off the survey"] }).failures, ["level 1, tile a: off the survey"]);
});

test("a skirt too deep is gone (skirts hang at each level's own depth, PHP-218): deepSkirts is refused by name", () => {
  assert.throws(() => verdict({ items: [], deepSkirts: [] }), /deepSkirts/);
});

test("a suspected wall with nothing built fails past the limit until an accept names its step", () => {
  const missing = { id: "retaining_wall:w9", kind: "retaining_wall", at: [0, 9], size_m: 0, missing_wall_m: 4.1 };
  const judged = (decision, item = missing) => verdict({ items: [item], ...(decision && { decisions: { "retaining_wall:w9": decision } }) });
  const open = judged();
  assert.match(open.failures.join(), /the survey steps 4\.1 m .* nothing is built/u);
  assert.deepEqual(open.todo.failing[0].to_accept, { decision: "accept", step_m: 4.1, patches: [] });
  assert.deepEqual(judged(open.todo.failing[0].to_accept).failures, []);
  assert.match(judged({ decision: "accept", size_m: 9 }).failures.join(), /states no step_m/u);
  assert.match(judged({ decision: "accept", step_m: 3 }).failures.join(), /past the accepted 3 m/u);
  assert.deepEqual(judged(null, { ...missing, missing_wall_m: 1.9 }).failures, []);
});

test("an accept of moved ground does not cover a missing wall at the same spot", () => {
  const both = { ...wall(10), missing_wall_m: 5 };
  assert.match(verdict({ items: [both], decisions: { "retaining_wall:w8": accept } }).failures.join(), /states no step_m/u);
  assert.deepEqual(verdict({ items: [both], decisions: { "retaining_wall:w8": { ...accept, step_m: 5 } } }).failures, []);
});

test("an accepted step left over once the wall stands fails: it would cover a wall that goes missing later", () => {
  const standing = { id: "retaining_wall:w9", kind: "retaining_wall", at: [0, 9], size_m: 0 };
  const args = { items: [standing], decisions: { "retaining_wall:w9": { decision: "accept", step_m: 9, patches: [] } } };
  assert.match(verdict(args).failures.join(), /no wall is missing here now/u);
  assert.deepEqual(verdict({ ...args, graded: false }).failures, []);
});
