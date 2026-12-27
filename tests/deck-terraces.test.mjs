// The level around a raised walkway, drawn (docs/DECKS.md, The level around a
// raised walkway). Made up: w1 a walkway 2 m wide from (0, 0) to (40, 0)
// rising from 10 to 12 m, on a terrace 5 m to each side with an open court in it, a building
// half a metre past the terrace's cells to the north.
import assert from "node:assert/strict";
import test from "node:test";

import { deckTerraces, solidOf } from "../pipeline/lib/deck-terraces.mjs";
import { area, pointInMultiPolygon, rectangle } from "../pipeline/lib/geometry.mjs";
import { closedSolidFaults } from "../pipeline/lib/solid-checks.mjs";

const plan = (key, line, z) => {
  const stations = line.map((p, k) => ({ p, z: z[k] }));
  return { key, line, width_m: 2, reason: "raised", stations, parts: [stations.map((_, k) => k)], lists: {} };
};
const W1 = plan("w1", [[0, 0], [10, 0], [20, 0], [30, 0], [40, 0]], [10, 10.5, 11, 11.5, 12]);
// Rows of cells from x = 0 to 40, open where the court (24 to 32, 2 to 4) is.
const LEVEL = Array.from({ length: 10 }, (_, k) => k - 5).flatMap((j) => (j === 2 || j === 3 ? [[j, 0, 23], [j, 32, 39]] : [[j, 0, 39]]));
const HOUSE = rectangle(-5, 5.5, 45, 15);
const draw = (plans = [W1], levels = { w1: LEVEL }) => deckTerraces({ plans, levelOf: (key) => levels[key], buildings: [HOUSE] });

// The terraces' top at a point.
function topAt(terraces, x, y) {
  for (const { positions, groups: [{ triangles }] } of terraces.flatMap(({ solids }) => solids)) for (const t of triangles) {
    const [a, b, c] = t.map((k) => positions[k]), at = -y, d = (b[0] - a[0]) * (c[2] - a[2]) - (c[0] - a[0]) * (b[2] - a[2]);
    const v = ((x - a[0]) * (c[2] - a[2]) - (c[0] - a[0]) * (at - a[2])) / d, w = ((b[0] - a[0]) * (at - a[2]) - (x - a[0]) * (b[2] - a[2])) / d;
    if (v >= -1e-9 && w >= -1e-9 && v + w <= 1 + 1e-9) return a[1] + v * (b[1] - a[1]) + w * (c[1] - a[1]);
  }
}

test("the terrace fills its cells beside the walkway, up to the wall, round the court", () => {
  const [terrace] = draw();
  const on = (p) => pointInMultiPolygon(p, terrace.area);
  assert.ok(on([5, 3]) && on([5, -4]) && on([28, 1.5]));
  assert.ok(on([20, 5.4]), "the gap to the wall is closed");
  assert.ok(!on([20, 5.6]) && !on([28, 3]) && !on([20, -5.5]), "no more than that");
  assert.ok(!on([20, 0]), "the walkway draws its own slab");
  assert.ok(Math.abs(area(terrace.area) - (400 - 80 - 16 + 20)) < 12);
});

test("its top is the walkway's, a centimetre under it, and it is closed", () => {
  const [terrace] = draw();
  for (const solid of terrace.solids) assert.deepEqual(closedSolidFaults({ positions: solid.positions, triangles: solid.groups.flatMap((g) => g.triangles) }), []);
  const tops = terrace.solids.flatMap((s) => [...new Set(s.groups[0].triangles.flat())].map((k) => s.positions[k]));
  for (const [x, z] of tops) assert.ok(Math.abs(z - (10 + Math.max(0, Math.min(40, x)) / 20 - 0.01)) < 0.005, `${x} ${z}`);
});

test("a level that runs on past where it was read is said to", () => {
  assert.equal(draw()[0].runs_on, false);
  const far = [...LEVEL, ...Array.from({ length: 20 }, (_, k) => [-6 - k, 10, 20])];
  assert.equal(draw([W1], { w1: far })[0].runs_on, true);
  // Not where another walkway's terrace goes on.
  const W2 = plan("w2", [[10, -30], [20, -30]], [10.5, 11]);
  assert.equal(draw([W1, W2], { w1: far, w2: Array.from({ length: 12 }, (_, k) => [-36 + k, 10, 20]) })[0].runs_on, false);
});

test("two stations at one point are no fault, and a bridge without a level has no terrace", () => {
  const twice = plan("w1", [[0, 0], [20, 0], [40, 0], [40, 0]], [10, 11, 12, 12]);
  assert.ok(Math.abs(draw([twice])[0].area_m2 - draw()[0].area_m2) < 0.1);
  assert.deepEqual(draw([twice], {}), []);
});

test("strips too narrow to stand on are left out, and two walkways share one terrace", () => {
  assert.deepEqual(draw([W1], { w1: [[-1, 0, 39], [0, 0, 39], [-2, 5, 5]] }), []);
  const W2 = plan("w2", [[0, -4], [40, -4]], [10, 12]);
  const both = draw([W1, W2], { w1: LEVEL, w2: LEVEL });
  const covered = both.reduce((sum, t) => sum + area(t.area), 0);
  assert.ok(Math.abs(covered - (400 - 80 - 80 - 16 + 20)) < 14, String(covered));
});

test("a ragged level, as a survey gives it, makes closed solids of few triangles", () => {
  // Cells on a grid, with gaps at a planter, a lamp and a stair; a walkway across them at an angle.
  const slant = plan("w1", [[-15, -3], [0, 0], [15, 5], [40, 11]], [10, 10.2, 10.4, 10.7]);
  const gone = (i, j) => (i * 7 + j * 13) % 29 === 0 || (i > 8 && i < 13 && j > 7 && j < 10) || i + j < -14;
  const ragged = Array.from({ length: 34 }, (_, k) => k - 14).flatMap((j) => Array.from({ length: 56 }, (_, k) => k - 16).filter((i) => !gone(i, j)).map((i) => [j, i, i]));
  const [terrace] = deckTerraces({ plans: [slant], levelOf: () => ragged, buildings: [[[[[-10, 12.3], [31, 21.7], [28, 40], [-14, 31]]]]] });
  assert.ok(terrace.area_m2 > 1200);
  const triangles = terrace.solids.flatMap((solid) => solid.groups.flatMap((g) => g.triangles));
  assert.ok(triangles.length < 1500, `${triangles.length} triangles`);
});

test("a free edge runs straight, not in the steps of the cells it was read in", () => {
  // The plaza's far edge runs at 1 in 3: read in cells it is a flight of steps.
  const slanted = Array.from({ length: 18 }, (_, k) => 3 + k).flatMap((j) => [[j, 0, Math.min(29, 12 + 3 * (20 - j))]]).filter(([, a, b]) => b >= a);
  const [{ area: [[outer]] }] = deckTerraces({ plans: [plan("w1", [[0, 0], [30, 0]], [10, 10])], levelOf: () => [[1, 0, 29], [2, 0, 29], ...slanted], buildings: [] });
  assert.deepEqual(outer.filter(([x, y]) => x > 14 && x < 28.5 && y > 3), [], "no point on the slanted edge between its corners");
});

test("its top follows the walkway's all along it, also where only the walkway's slope changes", () => {
  const p = plan("w1", [[0, 0], [10, 0], [20, 0], [30, 0]], [10, 10, 10.6, 10.6]);
  const [{ solids }] = deckTerraces({ plans: [p], levelOf: () => Array.from({ length: 12 }, (_, j) => [j, 0, 29]), buildings: [] });
  const zAt = (x, y) => topAt([{ solids }], x, y);
  for (let x = 1; x < 30; x += 1) assert.ok(Math.abs(zAt(x, 1.05) - (x < 10 ? 10 : x > 20 ? 10.6 : 10 + 0.06 * (x - 10))) < 0.03, `${x}: ${zAt(x, 1.05)}`);
});

test("what of the level is left out is said", () => {
  // The strip between the court and the wall is too narrow to walk on; a row of cells alone far off too.
  const [strip] = draw(), [and] = draw([W1], { w1: [...LEVEL, [24, 0, 19]] });
  assert.ok(strip.left_out_m2 > 4 && strip.left_out_m2 < 6, String(strip.left_out_m2));
  assert.ok(Math.abs(and.left_out_m2 - strip.left_out_m2 - 20) < 1, String(and.left_out_m2));
});

test("a small gap is floored over, also where a wall closes it; a court is not", () => {
  // Nothing read at a planter 3 m by 2 m against the wall and at one in the open.
  const gone = (i, j) => (i >= 8 && i < 11 && j > 2) || (i >= 14 && i < 17 && (j === -3 || j === -2));
  const level = LEVEL.flatMap(([j, a, b]) => Array.from({ length: b - a + 1 }, (_, k) => a + k).filter((i) => !gone(i, j)).map((i) => [j, i, i]));
  const [{ area: drawn }] = draw([W1], { w1: level });
  assert.ok(pointInMultiPolygon([9.5, 4.2], drawn) && pointInMultiPolygon([15.5, -2], drawn));
  assert.ok(!pointInMultiPolygon([28, 3], drawn));
});

test("between two walkways of different height the terraces slope evenly from one to the other", () => {
  // Each level ends halfway, where the other's begins.
  const plans = [plan("w1", [[0, 0], [30, 0]], [10, 10]), plan("w2", [[0, 20], [30, 20]], [10.9, 10.9])];
  const terraces = deckTerraces({ plans, levelOf: (key) => Array.from({ length: 9 }, (_, k) => [(key === "w1" ? 1 : 10) + k, 0, 29]), buildings: [] });
  assert.equal(terraces.length, 2);
  for (let y = 1.2; y < 18.9; y += 0.25) {
    const z = topAt(terraces, 15.3, y);
    assert.ok(Math.abs(z - (9.99 + (0.9 * (y - 1)) / 18)) < 0.06, `${y}: ${z}`);
  }
});

test("a mapped flight of steps stays open where the level is not read, however narrow that is", () => {
  const without = (rows) => LEVEL.flatMap(([j, a, b]) => Array.from({ length: b - a + 1 }, (_, k) => a + k).filter((i) => !(i >= 14 && i < 18 && rows.includes(j))).map((i) => [j, i, i]));
  const open = (rows, y, steps) => !pointInMultiPolygon([16, y], deckTerraces({ plans: [W1], levelOf: () => without(rows), buildings: [HOUSE], steps })[0].area);
  const flight = (y) => [{ line: [[13, y], [17.5, y]], width_m: 1.5 }];
  assert.deepEqual([open([-3, -2], -2, []), open([-3, -2], -2, flight(-2))], [false, true]);
  assert.deepEqual([open([-3], -2.5, []), open([-3], -2.5, flight(-2.5))], [false, true], "one cell wide");
  assert.equal(open([], -2.5, flight(-2.5)), false, "steps under a level read whole");
});

test("a corner exactly on a line across the outline is no hole in the top", () => {
  const rings = [[[12.383, 15.079], [13.388, 15.803], [14.522, 13.836], [16.588, 15.643], [19.312, 29.858]], [[14.393, 16.527], [15.964, 15.193], [15.561, 14.904]]];
  assert.ok(solidOf("w1", rings, () => 10).positions.length >= 2 * rings.flat().length);
});

test("its top follows the walkway's in its middle too, not only along its edge", () => {
  // Up and down again: a triangle from end to end would cut under the hump.
  const p = plan("w1", [[0, 0], [15, 0], [30, 0]], [10, 11, 10]);
  const terraces = deckTerraces({ plans: [p], levelOf: () => Array.from({ length: 12 }, (_, j) => [j, 0, 29]), buildings: [] });
  for (let x = 1; x < 29.5; x += 1) for (const y of [1.2, 4, 8, 11]) assert.ok(Math.abs(topAt(terraces, x, y) - (10.99 - Math.abs(x - 15) / 15)) < 0.04, `${x},${y}: ${topAt(terraces, x, y)}`);
});

test("where the walkway goes down a flight of stairs the terrace ends, and does not go down with it", () => {
  const p = plan("w1", [[0, 0], [20, 0], [26, 0]], [10, 10, 6]);
  const terraces = deckTerraces({ plans: [p], levelOf: () => Array.from({ length: 12 }, (_, j) => [j, 0, 25]), buildings: [] });
  assert.ok(terraces[0].solids.flatMap(({ positions, groups: [{ triangles }] }) => [...new Set(triangles.flat())].map((k) => positions[k][1])).every((z) => z > 9.98));
  assert.deepEqual([[18, 5], [24, 5]].map(([x, y]) => pointInMultiPolygon([x, y], terraces[0].area)), [true, false]);
});

test("a plaza across a gap does not lift this one", () => {
  const plans = [plan("w1", [[0, 0], [30, 0]], [10, 10]), plan("w2", [[0, 16], [30, 16]], [10.9, 10.9])];
  const terraces = deckTerraces({ plans, levelOf: (key) => Array.from({ length: 9 }, (_, k) => [(key === "w1" ? 1 : 13) + k, 0, 29]), buildings: [] });
  for (const y of [1.5, 5, 9.5]) assert.ok(Math.abs(topAt(terraces, 15.3, y) - 9.99) < 0.001, `${y}: ${topAt(terraces, 15.3, y)}`);
});

test("a few steps in the walkway cut no slot across the plaza, and what stairs leave out is said", () => {
  const level = Array.from({ length: 12 }, (_, j) => [j, 0, 29]), run = (z) => deckTerraces({ plans: [plan("w1", [[0, 0], [14, 0], [16, 0], [30, 0]], z)], levelOf: () => level, buildings: [] })[0];
  const few = run([10, 10, 10.6, 10.6]), stairs = run([10, 10, 12, 12]);
  assert.deepEqual([few, stairs].map(({ area }) => pointInMultiPolygon([15, 6], area)), [true, false]);
  assert.ok(few.left_out_m2 < 1 && stairs.left_out_m2 > 15, `${few.left_out_m2} ${stairs.left_out_m2}`);
});

test("a neck that steps leave only centimetres wide is not drawn: its outline would cross itself", () => {
  const w1 = { ...plan("w1", [[14.3, 14.7], [14.9, 8.8], [14.4, 2.8], [14.1, -3.2], [15.1, -9.1]], [10, 10, 10, 10, 10]), width_m: 2.1 };
  const steps = [
    { line: [[6.83, 24.66], [29, 6.13]], width_m: 2.62 },
    { line: [[12.25, 24.9], [6.22, 12.87]], width_m: 1.66 },
    { line: [[5.27, 27.22], [27.48, 5.62]], width_m: 2.7 },
  ];
  const buildings = [[[13.5, -0.6], [17.6, 5.1], [11.9, 9.2], [7.8, 3.5]], [[10.8, 15.6], [8.1, 22.1], [1.6, 19.4], [4.3, 12.8]], [[16.6, 3.5], [23.6, 2.7], [24.4, 9.7], [17.4, 10.5]]].map((ring) => [[ring]]);
  const terraces = deckTerraces({ plans: [w1], levelOf: () => [[15, 13, 14], [16, 13, 14], [18, 11, 13], [19, 11, 13], [20, 11, 11]], buildings, steps });
  for (const { area } of terraces) for (const [ring] of area) assert.ok(ring.length < 40);
});
