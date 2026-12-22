import test from "node:test";
import assert from "node:assert/strict";
import { bridgeDips } from "../pipeline/lib/retaining-profile.mjs";

function run(tops, width = 10, blocked = () => false) {
  const rows = tops.map((top, t) => ({ t, p: [t, 0], n: [0, 1], walls: [{ top, a: 5, b: 6 }] }));
  const changes = bridgeDips(rows, 0, width, blocked);
  return [rows.map((g) => g.walls[0].top), changes];
}

test("bridge small dips without lowering an intervening high point", () => {
  const [tops, changes] = run([4.8, 4.2, 5, 4.2, 4.8]);
  assert.deepEqual(tops, [4.8, 4.9, 5, 4.9, 4.8]);
  assert.equal(changes.length, 2);
  assert.ok(changes.every((c) => !c.review && c.proposed_lift_m === 0.7));
  assert.deepEqual(run([3, 2.001, 3])[0], [3, 3, 3]);
});

test("a metre or more leaves the whole span intact for the environment artist", () => {
  for (const low of [5, 1]) {
    const original = [6, 5.5, low, 5.5, 6];
    const [tops, changes] = run(original);
    assert.deepEqual(tops, original);
    assert.equal(changes.length, 1);
    assert.equal(changes[0].review, "environment_artist");
    assert.equal(changes[0].proposed_lift_m, 6 - low);
    assert.ok(changes[0].profile.every(([, before, after]) => before === after));
  }
});

test("a large dip and a small dip can share a shoulder", () => {
  const [tops, changes] = run([4, 1, 4, 3.4, 4]);
  assert.deepEqual(tops, [4, 1, 4, 4, 4]);
  assert.deepEqual(changes.map((c) => c.review), ["environment_artist", null]);
});

test("leave open ends, steep spans, shallow variations, broad valleys and crossings alone", () => {
  for (const tops of [[1, 2, 4], [4, 3.8, 4], [4, 1, 1, 1, 4], [4, 3.5, 4.5]]) assert.deepEqual(run(tops, 3)[0], tops);
  const [top, changes] = run([4, 3.4, 4], 5, () => true);
  assert.deepEqual(top, [4, 3.4, 4]);
  assert.equal(changes[0].blocked, true);
  assert.equal(changes[0].review, "environment_artist");
});

test("only the newly raised top panels carry the invented colour", async () => {
  const { roomSolids, FACE_COLOUR } = await import("../pipeline/lib/tube.mjs");
  const rows = [4, 3.4, 4, 2, 4].map((top, t) => ({
    p: [t, 0], d: [1, 0], n: [0, 1], t, floor: 0, uL: -5, uR: 5,
    walls: [{ a: 5, b: 6, bottom: -1, top }, { a: -6, b: -5, bottom: -1, top: 4 }],
  }));
  const edits = bridgeDips(rows, 0, 10, () => false);
  assert.deepEqual(edits.map((e) => e.side), ["right", "right"]);
  assert.deepEqual(edits[1].at, [3, 2, -5.5]);
  const solids = roomSolids({ rows, wall: 1, crossWalls: [] }, [90, 90, 90], [80, 80, 80]);
  const marked = solids.flatMap((s) => s.groups.filter((g) => g.colour === FACE_COLOUR)
    .flatMap((g) => g.triangles.map((f) => f.map((i) => s.positions[i]))));
  assert.equal(marked.length, 4);
  assert.ok(marked.flat().every(([x, y, z]) => x <= 2 && y === 4 && z <= -5));
});
