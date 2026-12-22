import assert from "node:assert/strict";
import test from "node:test";
import { trimBarrier } from "../pipeline/lib/severe-barriers.mjs";

const runs = (points) => points.slice(1).map((p, i) => ({ line: [points[i], p], height_m: 2 }));
const trim = (ps, kind = "wall") => trimBarrier(runs(ps.map(([x, z]) => [x, 0, z])), kind, () => 0);

test("leave steady grades, small dips, long plateaus and hedges alone", () => {
  for (const path of [[[0, 1], [1, 5], [3, 13]], [[0, 2], [1, 1.01], [2, 2]], [[0, 0], [3, 2], [30, 2], [33, 0]]]) {
    assert.equal(trim(path).omitted.length, 0);
  }
  assert.equal(trim([[0, 1], [1, 5], [2, 1]], "hedge").omitted.length, 0);
});

test("a severe dip omits even a long fence between openings", () => {
  const { runs, omitted } = trim([[0, 3], [8, 1], [32, 7]], "fence");
  assert.deepEqual(runs, []);
  assert.equal(omitted.length, 1);
  assert.equal(omitted[0].reason, "dip");
});

test("sharp one-way kink and overlapping bends leave no slivers", () => {
  const result = trim([[0, 1], [1, 1], [2, 5], [3, 5]], "retaining_wall");
  assert.equal(result.runs.length, 0);
  assert.ok(result.omitted.some(x => x.reason === "bend"));
});

test("closed fence with a peak at the join is omitted", () => {
  const ps = [[0, 0, 2], [2, 0, 0], [2, 18, 0], [0, 18, 0], [0, 2, 0], [0, 0, 2]];
  const result = trimBarrier(runs(ps), "fence", () => 0);
  assert.deepEqual(result.runs, []);
});

test("a short gap is an opening, even when the endpoints are close", () => {
  const ps = [[0, 0, 2], [2, 0, 0], [2, 18, 0], [0, 18, 0], [0, 2, 0], [0, 0.01, 2]];
  assert.deepEqual(trimBarrier(runs(ps), "fence", () => 0).runs, runs(ps));
});

test("omit the entire short stretch and record its original outline for review", () => {
  const result = trim([[0, 1], [8, 3], [16, 1], [30, 1]]);
  assert.deepEqual(result.runs, []);
  assert.equal(result.omitted[0].reason, "peak");
  assert.deepEqual(result.omitted[0].whole_stretch, [[0, 0, 1], [8, 0, 3], [16, 0, 1], [30, 0, 1]]);
});

const bank = (x, y) => 2 * y;
const ripple = [[0, 0, 1], [1, 0, 1.6], [2, 0, 1], [3, 0, 1.6]];

test("smooth steep walls and isolated dips stay solid and get review records", () => {
  for (const [ps, ground] of [
    [[[0, 0, 1], [1, 0, 3]], () => 0],
    [[[0, 0, 1], [3, 0, 1]], bank],
    [[[0, 0, 2], [1, 0, 1.2], [3, 0, 2]], bank],
  ]) {
    const result = trimBarrier(runs(ps), "wall", ground);
    assert.deepEqual(result.runs, runs(ps));
    assert.equal(result.flagged.length, 1);
    assert.deepEqual(result.flagged[0].whole_stretch, ps);
  }
});

test("a smaller peak and dip on a steep bank remove the whole fence in either direction", () => {
  for (const ps of [ripple, ripple.slice().reverse()]) {
    const result = trimBarrier(runs(ps), "fence", bank);
    assert.deepEqual(result.runs, []);
    assert.equal(result.omitted[0].reason, "steep_zigzag");
    assert.deepEqual(result.flagged, []);
  }
});

test("a distant bank or missing terrain cannot turn a small ripple into an omission", () => {
  const ps = [...ripple, [12, 0, 1.6]];
  for (const ground of [() => 0, () => null, (x, y) => x >= 8 ? bank(x, y) : 0]) {
    assert.deepEqual(trimBarrier(runs(ps), "wall", ground).runs, runs(ps));
  }
});

test("a flat peak spanning the join uses its centre on the first bank", () => {
  const ps = [[0, 0, 1.6], [2, 0, 1.6], [3, 0, 1], [4, 0, 1.6], [4, 3, 1.6], [-1, 3, 1], [-1, 0, 1.6], [0, 0, 1.6]];
  const result = trimBarrier(runs(ps), "wall", (x, y) => x >= 0 && x <= 2 ? bank(x, y) : 0);
  assert.equal(result.omitted[0]?.reason, "steep_zigzag");
});

test("only actual openings split a closed fence", async () => {
  const { barrierStretches } = await import("../pipeline/lib/severe-barriers.mjs");
  const ring = [[0, 0], [6, 0], [6, 6], [0, 6], [0, 0]];
  const gap = [[[[2, -1], [4, -1], [4, 1], [2, 1]]]];
  const expected = [[[4, 0], [6, 0], [6, 6], [0, 6], [0, 0], [2, 0]]];
  assert.deepEqual(barrierStretches(ring, gap, []), expected);
  assert.deepEqual(barrierStretches(ring, [], gap), expected);
  assert.equal(barrierStretches([...ring.slice(0, -1), [0, 0.01]], gap, []).length, 2);
});

test("a steep bank crossing the first node counts in full", () => {
  const ps = [[1, 0, 1.6], [2, 0, 1], [3, 0, 1.6], [3, 4, 1], [0, 4, 1], [0, 0, 1], [1, 0, 1.6]];
  const ground = (x, y) => x >= 0 && x <= 2 && Math.abs(y) < 0.1 ? 2 * y : 0;
  const result = trimBarrier(runs(ps), "fence", ground);
  assert.equal(result.omitted[0]?.reason, "steep_zigzag");
  assert.equal(result.omitted[0].banks[0].length_m, 2);
});
