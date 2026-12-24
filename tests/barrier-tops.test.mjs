// Even barrier tops (barrier-tops.mjs; docs/SHAPES.md, Barriers): a wall
// over bumpy ground has a top of few straight runs, never lower than the
// ground and its class height less BELOW_M nor higher by more than
// ABOVE_M, its foot under the ground, the same top either side of a
// quarter's side.

import assert from "node:assert/strict";
import test from "node:test";

import { ABOVE_M, BELOW_M, barrierTops, topAt } from "../pipeline/lib/barrier-tops.mjs";
import { quarterBarriers } from "../pipeline/lib/slice.mjs";
import { planBarriers } from "../pipeline/steps/plan-barriers.mjs";

// Ground rising 1 in 20, with bumps of ±8 cm every 1.3 m and a 1 m dip at x 30-33.
const ground = (x) => 10 + 0.05 * x + 0.08 * Math.sin((2 * Math.PI * x) / 1.3) - Math.max(0, Math.min(1, (x - 29.5) / 0.5, (33.5 - x) / 0.5));
const groundAt = (x) => ground(x);
const line = [[0, 0], [20, 0], [40, 0]];

test("a wall over bumpy ground: a top of few straight runs within its band, its foot under the ground", () => {
  const runs = barrierTops(line, groundAt, 2);
  // Breaks: the map's middle vertex, and where the top follows down into the dip and out (not a tall slab over it).
  assert.ok(runs.length >= 2 && runs.length <= 10, `${runs.length} runs: ${JSON.stringify(runs)}`);
  const tops = [];
  for (let x = 0; x <= 40; x += 0.05) {
    const run = runs.find((r) => x >= r.line[0][0] - 1e-9 && x <= r.line[1][0] + 1e-9);
    const top = topAt(run.line, [x, 0]);
    tops.push(top);
    const over = top - ground(x);
    assert.ok(over >= 2 - BELOW_M - 1e-9 && over <= 2 + ABOVE_M + 1e-9, `${x}: the top stands ${over} m over the ground`);
    assert.ok(top - run.height_m < ground(x), `${x}: the foot ${top - run.height_m} is not under the ground ${ground(x)}`);
  }
  // Its slope changes only at a few breaks: second differences over 5 cm steps vanish but at as many points as runs meet.
  const bends = tops.slice(2).filter((t, k) => Math.abs(t - 2 * tops[k + 1] + tops[k]) > 1e-6).length;
  assert.ok(bends <= 2 * (runs.length - 1), `${bends} bends for ${runs.length} runs`);
  // Draped (the ground plus 2 m), the top bends at every bump.
  const draped = [];
  for (let x = 0; x <= 40; x += 0.05) draped.push(ground(x) + 2);
  assert.ok(draped.slice(2).filter((t, k) => Math.abs(t - 2 * draped[k + 1] + draped[k]) > 1e-6).length > 400);
});

test("a wall crossing a quarter's side has the same top either side", () => {
  const runs = barrierTops(line, groundAt, 2);
  const barrier = { barrier_class: "wall", height_m: 2, thickness_m: 0.3, lines: [line], runs };
  const quarter = (x0, x1) => ({ bounds: [x0 * 1000, -5000, x1 * 1000, 5000], vertices: [], triangles: [] });
  const west = quarterBarriers([barrier], quarter(-10, 13.7), 0.05);
  const east = quarterBarriers([barrier], quarter(13.7, 50), 0.05);
  const at = (records, x) => records.flatMap((r) => r.lines.flatMap((l) => l.filter((p) => Math.abs(p[0] - x) < 1e-6).map((p) => +(p[1] + r.height_m).toFixed(4))));
  const [w, e] = [at(west, 13.7), at(east, 13.7)];
  assert.ok(w.length === 1 && e.length === 1 && w[0] === e[0], `${w} | ${e}`);
  // The top there is the run's.
  const run = runs.find((r) => r.line[0][0] <= 13.7 && r.line[1][0] >= 13.7);
  assert.ok(Math.abs(w[0] - topAt(run.line, [13.7, 0])) < 1e-3, `${w[0]}`);
});

test("without ground all along, the barrier is refused, named and where: never draped, never dropped", () => {
  assert.throws(() => barrierTops(line, (x) => (x > 35 ? null : ground(x)), 2, "w7"), /w7: no ground under it at 35\.\d+, 0/);
});

test("a quarter's barrier without its even tops is refused by name (there is no drape path)", () => {
  const quarter = { bounds: [-10000, -5000, 50000, 5000], vertices: [], triangles: [] };
  assert.throws(() => quarterBarriers([{ source_key: "w9", barrier_class: "wall", height_m: 2, thickness_m: 0.3, lines: [line] }], quarter), /w9: no even tops/);
});

test("a fence can continue past the survey outside the place, but needs ground throughout the drawn stretch", () => {
  const clip = [[[ [0,-1], [10,-1], [10,1], [0,1] ]]];
  const fence = [[-90,0],[30,0]];
  const runs = barrierTops(fence, x => x >= -1 && x <= 11 ? 5 : null, 2, "long", clip);
  assert.deepEqual(runs.map(r => r.line), [[[0,0,7],[10,0,7]]]);
  assert.throws(() => barrierTops(fence, x => x > 4 && x < 6 ? null : 5, 2, "long", clip), /long: no ground/u);
});

test("a mapped wall running past the place is planned only inside it: the tiles do not cut it to the place again", () => {
  const { barrierLines } = planBarriers({
    site: { clip: [[[[0, -1], [10, -1], [10, 1], [0, 1]]]], piers: { decks: [] } },
    layers: { openings: [], crossers: [], replaced: { barriers: new Map() },
      barriers: [{ feature: { source_key: "w3", line: [[-20, 0], [30, 0]] }, classified: { barrier_class: "wall", height_m: 2, thickness_m: 0.3 } }] },
    plans: { groundHeight: () => 5, facesReplaced: { barriers: new Map() } },
  });
  assert.deepEqual(barrierLines[0].runs.map((r) => r.line), [[[0, 0, 7], [10, 0, 7]]]);
});
