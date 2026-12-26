// The strip between a street's deck and its sidewalk's own (deck-joints.mjs).
import assert from "node:assert/strict";
import test from "node:test";

import { deckJoints, jointTopAt } from "../pipeline/lib/deck-joints.mjs";
import { closedSolidFaults } from "../pipeline/lib/solid-checks.mjs";

const deck = (key, y, width_m, { z = 10, x = [0, 40], back = false } = {}) => {
  const xs = Array.from({ length: (x[1] - x[0]) / 2 + 1 }, (_, k) => x[0] + 2 * k);
  if (back) xs.reverse();
  return { key, width_m, stations: xs.map((v) => ({ p: [v, y], z, in: true })), parts: [xs.map((_, k) => k)] };
};
const tags = { street: { highway: "secondary" }, walk: { highway: "footway", footway: "sidewalk" }, walk2: { highway: "footway", footway: "sidewalk" }, path: { highway: "footway" }, cycle: { highway: "cycleway" }, street2: { highway: "secondary" }, freeway: { highway: "motorway" } };
const joints = (...plans) => deckJoints({ plans, tagsOf: (key) => tags[key] });
const spanX = ({ solid }) => { const x = solid.positions.map((p) => p[0]); return [Math.min(...x), Math.max(...x)]; };
const skew = (key, width_m, z) => ({ key, width_m, stations: Array.from({ length: 21 }, (_, k) => ({ p: [8 + 1.1 * k, -20 + 2.5 * k], z, in: true })), parts: [Array.from({ length: 21 }, (_, k) => k)] });
const spanY = ({ solid }) => { const y = solid.positions.map((p) => -p[2]); return [Math.min(...y), Math.max(...y)]; };
const volume = ({ positions: p, groups }) => groups.flatMap((g) => g.triangles).reduce((sum, [a, b, c]) => sum + (p[a][0] * (p[b][1] * p[c][2] - p[b][2] * p[c][1]) - p[a][1] * (p[b][0] * p[c][2] - p[b][2] * p[c][0]) + p[a][2] * (p[b][0] * p[c][1] - p[b][1] * p[c][0])) / 6, 0);

test("the open strip between a street's deck and its sidewalk's is filled, on either side and whichever way each is drawn", () => {
  for (const y of [11, -11]) for (const back of [false, true]) {
    const [joint, ...more] = joints(deck("street", 0, 9), deck("walk", y, 2, { back }));
    assert.equal(more.length, 0);
    assert.deepEqual([joint.key, joint.beside], ["walk", ["street"]]);
    // From the street's edge at 4.5 m to the sidewalk's at 10 m, running in a little under both.
    const [low, high] = spanY(joint).map(Math.abs).sort((a, b) => a - b);
    assert.ok(low > 4.3 && low < 4.5 && high > 10 && high < 10.2, `${low} ${high}`);
    assert.deepEqual(closedSolidFaults({ positions: joint.solid.positions, triangles: joint.solid.groups.flatMap((g) => g.triangles) }), []);
    assert.ok(volume(joint.solid) > 0, "its faces point out");
  }
});

test("the strip slopes from the one deck's height to the other's", () => {
  const [joint] = joints(deck("street", 0, 9), deck("walk", 11, 2, { z: 10.4 }));
  const topAt = (near) => Math.max(...joint.solid.positions.filter((p) => Math.abs(-p[2] - near) < 0.3).map((p) => p[1]));
  assert.ok(Math.abs(topAt(4.5) - 10) < 0.02 && Math.abs(topAt(10) - 10.4) < 0.02);
});

test("nothing is filled to a path that is no sidewalk, a deck far off or at another height, or past another sidewalk", () => {
  assert.deepEqual(joints(deck("street", 0, 9), deck("path", 11, 2)), []);
  assert.deepEqual(joints(deck("street", 0, 9), deck("walk", 20, 2)), []);
  assert.deepEqual(joints(deck("street", 0, 9), deck("walk", 11, 2, { z: 16 })), []);
  assert.equal(joints(deck("street", 0, 9), deck("walk", 8, 2), deck("walk2", 11, 2)).length, 1);
});

test("the strip lies only where the two run side by side", () => {
  const [joint] = joints(deck("street", 0, 9, { x: [10, 30] }), deck("walk", 11, 2));
  const x = joint.solid.positions.map((p) => p[0]);
  assert.deepEqual([Math.min(...x), Math.max(...x)], [10, 30]);
});

test("a sidewalk whose slab already runs into its street's gets no strip, on that side or the other", () => {
  for (const [width, y] of [[6, 3.8], [8, 4.8], [4, 2.5]]) assert.deepEqual(joints(deck("street", 0, width), deck("walk", y, 2)), []);
  for (const width of [6, 9, 12]) assert.deepEqual(joints(deck("street", 0, width), deck("walk", width / 2 + 0.8, 2), deck("freeway", width / 2 + 11.8, 10)), []);
});

test("a street or a sidewalk mapped as two ways leaves no hole where they meet", () => {
  const [streets, ...more] = joints(deck("street", 0, 9, { x: [0, 20] }), deck("street2", 0, 9, { x: [20, 40] }), deck("walk", 8, 2));
  assert.equal(more.length, 0);
  assert.deepEqual([spanX(streets), streets.beside], [[0, 40], ["street", "street2"]]);
  const walks = joints(deck("street", 0, 9), deck("walk", 8, 2, { x: [0, 20] }), deck("walk2", 8, 2, { x: [20, 40] }));
  assert.deepEqual(walks.map(spanX), [[0, 20], [20, 40]]);
});

test("a bridge of its own off a sidewalk's outer side is not joined, nor a path between it and its street", () => {
  for (const other of [deck("freeway", 18, 10), deck("cycle", 14, 3)]) {
    const [joint, ...more] = joints(deck("street", 0, 9), deck("walk", 6.5, 2), other);
    assert.deepEqual([joint.beside, more.length], [["street"], 0]);
  }
  assert.deepEqual(joints(deck("street", 0, 9), deck("walk", 12, 2), deck("cycle", 8, 2)), []);
  // Nor is the bridge on the outer side its street then, being the farther of the two.
  for (const between of [deck("cycle", 7, 2), deck("walk2", 7, 2)]) assert.deepEqual(joints(deck("street", 0, 9), deck("walk", 10, 2), between, deck("freeway", 23, 10)).filter((j) => j.key === "walk"), []);
  assert.deepEqual(deckJoints({ plans: [deck("street", 0, 9), deck("walk", 11, 2)], tagsOf: (key) => tags[key], keepsEdges: (key) => key === "street" }), []);
});

test("a road passing far below does not break the strip", () => {
  const [joint, ...more] = joints(deck("street", 0, 9), deck("walk", 9, 2), skew("freeway", 7, 3));
  assert.deepEqual([spanX(joint), more.length], [[0, 40], 0]);
});

test("over a narrow gap between two heights the strip stays under both slabs' tops", () => {
  const [joint] = joints(deck("street", 0, 9), deck("walk", 6, 2, { z: 10.9 }));
  // Level under each slab, so all of its slope lies between their edges at 4.5 m and 5 m.
  const topAt = (y) => Math.max(...joint.solid.positions.filter((p) => Math.abs(-p[2] - y) < 0.001).map((p) => p[1]));
  assert.ok(topAt(4.5) < 10 && topAt(4.5) > 9.9 && topAt(5) < 10.9 && topAt(5) > 10.8);
});

test("what lies under a strip is told its height", () => {
  const top = jointTopAt(joints(deck("street", 0, 9), deck("walk", 11, 2, { z: 10.4 })));
  // As drawn, level along the street and rising evenly to the sidewalk: also right beside an edge, between two rows.
  for (const y of [4.7, 7.25, 9.8]) for (const x of [20.3, 21, 21.7]) assert.ok(Math.abs(top([x, y]) - (10 + (0.4 * (y - 4.5)) / 5.5)) < 0.001, `${x}, ${y}: ${top([x, y])}`);
  assert.deepEqual([top([20, 0]), top([20, 14]), top([60, 7])], [null, null, null]);
});
