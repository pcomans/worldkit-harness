import assert from "node:assert/strict";
import { test } from "node:test";

import { floodRoads, obstacleIndex } from "../pipeline/lib/road-flood.mjs";
import { roadsToDrive } from "../pipeline/lib/drive-run.mjs";

// A made-up place: flat ground at height 0 from (0, 0) to (100, 100), a road
// 8 m wide along north = 50, another crossing it at east = 50.
const flat = (e0, n0, e1, n1, z = 0) => [[[e0, n0, z], [e1, n0, z], [e1, n1, z]], [[e0, n0, z], [e1, n1, z], [e0, n1, z]]];
const wall = (a, b, lo, hi) => [[[...a, lo], [...b, lo], [...b, hi]], [[...a, lo], [...b, hi], [...a, hi]]];
const road = (key, line, width_m = 8) => ({ key, line, width_m });
const MAIN = road("w1", [[5, 50], [50, 50], [95, 50]]);
const SIDE = road("w2", [[50, 5], [50, 50], [50, 95]]);
const flood = (roads, faces, { solids = [], start = [5, 50, 0], inPlace } = {}) => floodRoads({ roads, index: obstacleIndex({ faces, solids }), start: { p: start.slice(0, 2), z: start[2] }, inPlace });
const GROUND = flat(0, 0, 100, 100);
const keys = (list) => list.map((s) => s.key);

test("open roads are all reached", () => {
  const r = flood([MAIN, SIDE], GROUND);
  assert.deepEqual([r.stops, r.edges, r.islands], [[], [], []]);
  assert.ok(Math.abs(r.reached_m - 180) <= 2);
});

test("a wall across the whole road stops the car, and is named with where it stands", () => {
  const r = flood([MAIN], [...GROUND, ...wall([70, 40], [70, 60], 0, 1)]);
  assert.deepEqual(r.stops.map((s) => [s.key, s.why]), [["w1", "wall"]]);
  assert.ok(Math.abs(r.stops[0].at[0] - 70) < 1);
});

test("a wall across part of a road is driven round", () => {
  assert.deepEqual(flood([MAIN], [...GROUND, ...wall([70, 40], [70, 50], 0, 1)]).stops, []);
});

test("a wall that crosses the lane slantwise leaves no way past", () => {
  assert.deepEqual(keys(flood([MAIN], [...GROUND, ...wall([60, 45], [80, 55], 0, 1)]).stops), ["w1"]);
});

test("a low edge across the road is told, and the road beyond it is reached", () => {
  const r = flood([MAIN], [...GROUND, ...wall([70, 40], [70, 60], 0, 0.1)]);
  assert.deepEqual([keys(r.stops), keys(r.edges), r.reached_m], [[], ["w1"], 91]);
});

test("an edge the car can drive round is not told", () => {
  assert.deepEqual(flood([MAIN], [...GROUND, ...wall([70, 40], [70, 50], 0, 0.1)]).edges, []);
});

test("a building on the road stops the car", () => {
  const ring = [[69, 44], [72, 44], [72, 56], [69, 56]];
  assert.deepEqual(keys(flood([MAIN], GROUND, { solids: [{ rings: [ring], base_m: 0, top_m: 9 }] }).stops), ["w1"]);
});

test("a road with no ground is a gap, one that drops away is a step", () => {
  assert.equal(flood([MAIN], [...flat(0, 0, 70, 100), ...flat(74, 0, 100, 100)]).stops[0].why, "gap");
  assert.equal(flood([MAIN], [...flat(0, 0, 70, 100), ...flat(70, 0, 100, 100, -0.5)]).stops[0].why, "step");
});

test("a bridge over a road is not in its way, and each is driven at its own height", () => {
  const r = flood([MAIN, road("w3", [[30, 5], [30, 95]])], [...GROUND, ...flat(25, 0, 35, 100, 6)]);
  assert.deepEqual(r.stops, []);
});

test("roads the start cannot get to are named as an island", () => {
  const far = [road("w4", [[5, 20], [95, 20]])];
  const r = flood([MAIN, ...far], GROUND);
  assert.deepEqual(r.islands.map((i) => [i.ways, i.length_m]), [[["w4"], 91]]);
});

test("a wall along the middle of a road is not hopped over at a junction", () => {
  // The wall runs down the middle through the junction; the left half is closed at 25, the right at 60.
  const r = flood([MAIN, SIDE], [...GROUND, ...wall([20, 50], [80, 50], 0, 1), ...wall([25, 50], [25, 60], 0, 1), ...wall([60, 40], [60, 50], 0, 1)]);
  assert.equal(r.islands.length, 1);
  assert.ok(r.islands[0].ways.includes("w1"));
});

test("an edge that crosses the lane slantwise is told, though the car slips over it bit by bit", () => {
  const r = flood([MAIN], [...GROUND, ...wall([60, 45], [80, 55], 0, 0.1)]);
  assert.deepEqual([keys(r.stops), keys(r.edges)], [[], ["w1"]]);
});

const ACROSS = { inPlace: ([e]) => e >= 20 && e <= 80, start: [30, 50, 0] };

test("a road whose ends lie outside what was built is driven all the same", () => {
  const r = flood([MAIN], [...GROUND, ...wall([50, 40], [50, 60], 0, 1)], ACROSS);
  assert.deepEqual([keys(r.stops), r.islands.map((i) => i.open)], [["w1"], [true]]);
});

test("a road that leaves what was built and comes back is driven on both sides", () => {
  const r = flood([MAIN], [...GROUND, ...wall([70, 40], [70, 60], 0, 1)], { inPlace: ([e]) => e < 30 || e > 40 });
  assert.deepEqual(keys(r.stops), ["w1"]);
});

test("two walls on one road are two stops", () => {
  const r = flood([MAIN], [...GROUND, ...wall([40, 40], [40, 60], 0, 1), ...wall([70, 40], [70, 60], 0, 1)]);
  assert.deepEqual(r.stops.map((s) => Math.round(s.at[0] / 10)), [4, 7]);
});

test("a wall on a deck is not missed for the open ground below", () => {
  const deck = flat(25, 0, 35, 100, 6);
  const w3 = road("w3", [[30, 5], [30, 95]]);
  for (const faces of [[...GROUND, ...deck], [...deck, ...GROUND]]) {
    const r = flood([MAIN, w3], [...faces, ...wall([20, 60], [40, 60], 6, 7)]);
    assert.deepEqual(keys(r.stops), ["w3"]);
  }
});

test("a car penned in at its start reaches only its pen", () => {
  const r = flood([MAIN, SIDE], [...GROUND, ...wall([30, 40], [30, 60], 0, 1)]);
  assert.ok(Math.abs(r.reached_m - 25) <= 2);
  assert.deepEqual(r.islands.map((i) => i.ways), [["w1", "w2"]]);
});

test("a side road is turned into beside a wall along the middle of the main road", () => {
  const r = flood([MAIN, road("w2", [[50, 5], [50, 50]])], [...GROUND, ...wall([20, 50], [80, 50], 0, 1)]);
  assert.deepEqual([r.stops, r.islands], [[], []]);
});

test("a driveway that ends at a building is an end, not a stop", () => {
  const ring = [[45, 80], [55, 80], [55, 95], [45, 95]];
  const r = flood([MAIN, road("d", [[50, 50], [50, 82]])], GROUND, { solids: [{ rings: [ring], base_m: 0, top_m: 9 }] });
  assert.deepEqual([keys(r.stops), keys(r.ends)], [[], ["d"]]);
});

test("a road with no ground anywhere is a gap", () => {
  const r = flood([MAIN, road("w4", [[5, 150], [95, 150]])], GROUND);
  assert.deepEqual(r.stops.map((s) => [s.key, s.why, Math.round(s.dry_m)]), [["w4", "gap", 91]]);
});

test("a road that leans far to one side is open, and told", () => {
  const lean = [[[0, 40, -4], [100, 40, -4], [100, 60, 4]], [[0, 40, -4], [100, 60, 4], [0, 60, 4]]];
  const r = flood([MAIN], lean);
  assert.deepEqual([keys(r.stops), r.tilts.map((t) => [t.key, Math.round(t.slope * 10)])], [[], [["w1", 4]]]);
});

test("a road up a steep hill has no edges", () => {
  const hill = [[[0, 0, 0], [100, 0, 30], [100, 100, 30]], [[0, 0, 0], [100, 100, 30], [0, 100, 0]]];
  const r = flood([MAIN], [...hill, ...wall([50, 40], [50, 60], 14, 15)]);
  assert.deepEqual([r.stops, r.edges], [[], []]);
});

test("a step where two roads meet cuts one from the other", () => {
  const r = flood([road("a", [[5, 50], [50, 50]]), road("b", [[50, 50], [95, 50]])], [...flat(0, 0, 50, 100), ...flat(50, 0, 100, 100, -1)]);
  assert.deepEqual(r.stops.map((s) => s.why), ["step"]);
  assert.ok(Math.abs(r.stops[0].at[0] - 50) <= 1);
  assert.deepEqual(r.islands.map((i) => i.ways), [["b"]]);
});

test("a wall across a road is told though both its sides are reached another way", () => {
  const round = road("w5", [[5, 50], [5, 80], [95, 80], [95, 50]]);
  const r = flood([MAIN, round], [...GROUND, ...wall([70, 45], [73, 55], 0, 1)]);
  assert.deepEqual([keys(r.stops), r.islands], [["w1"], []]);
  const low = flood([MAIN, round], [...GROUND, ...wall([60, 45], [80, 55], 0, 0.1)]);
  assert.deepEqual([keys(low.stops), keys(low.edges)], [[], ["w1"]]);
});

test("an edge is told where it stands, not where the way round it ends", () => {
  const faces = [...GROUND, ...wall([50, 50], [50, 60], 0, 0.1), ...wall([50, 50], [90, 50], 0, 1), ...wall([90, 40], [90, 50], 0, 1)];
  const r = flood([MAIN], faces);
  assert.equal(r.edges.length, 1);
  assert.ok(Math.abs(r.edges[0].at[0] - 50) <= 1);
});

test("the ground beside a narrow deck is not taken for the road", () => {
  const cliff = [[[0, 0, -30], [100, 0, 0], [100, 100, 0]], [[0, 0, -30], [100, 100, 0], [0, 100, -30]]];
  const r = flood([MAIN], [...cliff, ...flat(0, 47, 100, 53, 6)], { start: [5, 50, 6] });
  assert.deepEqual([r.stops, r.islands], [[], []]);
});

test("a wall across the mouth of a side road is told, and so is an edge", () => {
  const side = road("w2", [[50, 50], [50, 95]], 5);
  const round = road("w5", [[95, 50], [95, 95], [50, 95]], 5);
  for (const n of [54, 58, 62]) {
    const at = (hi) => flood([MAIN, side, round], [...GROUND, ...wall([44, n], [56, n], 0, hi)]);
    assert.deepEqual([keys(at(1).stops), at(1).islands], [["w2"], []], `wall at ${n}`);
    assert.deepEqual([keys(at(0.1).stops), keys(at(0.1).edges)], [[], ["w2"]], `edge at ${n}`);
  }
});

test("what stands on the middle of a junction is driven round over the other road", () => {
  const side = road("w2", [[50, 50], [50, 95]], 5);
  assert.deepEqual(flood([MAIN, side], [...GROUND, ...wall([47, 51], [53, 51], 0, 1)]).stops, []);
});

test("a wall just past a bend is not got round on the outside of it", () => {
  for (const turn of [13, 20, 30, 45, 90]) {
    const [c, s] = [Math.cos((turn * Math.PI) / 180), Math.sin((turn * Math.PI) / 180)];
    const at = (x, y) => [50 + x * c - y * s, 50 + x * s + y * c];
    for (const past of [0.1, 0.35, 0.6, 1]) {
      const r = flood([road("w1", [[5, 50], [50, 50], at(40, 0)])], [...GROUND, ...wall(at(past, -9), at(past, 9), 0, 1)]);
      assert.deepEqual(keys(r.stops), ["w1"], `${turn} degrees, ${past} m past it`);
    }
    // Square to the road before the bend, and so slantwise to the road after it:
    // at a right angle it runs along that road, and is passed.
    if (turn === 90) continue;
    const r = flood([road("w1", [[5, 50], [50, 50], at(40, 0)])], [...GROUND, ...wall([50.6, 30], [50.6, 70], 0, 1)]);
    assert.deepEqual(keys(r.stops), ["w1"], `${turn} degrees, slantwise`);
  }
});

test("a step with a face is told wherever it falls between two places", () => {
  for (const e of [69.9, 70, 70.1, 70.2, 70.3, 70.45]) {
    const step = (z) => flood([MAIN], [...flat(0, 0, e, 100), ...flat(e, 0, 100, 100, z), ...wall([e, 0], [e, 100], 0, z)]);
    for (const z of [0.2, 0.25, 0.29]) assert.deepEqual(keys(step(z).stops), ["w1"], `${z} m at ${e}`);
    assert.deepEqual([keys(step(0.1).stops), keys(step(0.1).edges)], [[], ["w1"]], `0.1 m at ${e}`);
  }
});

test("a wall near the side of what was built is a stop where the road goes on outside", () => {
  const inPlace = (p) => p[0] < 78;
  const r = flood([road("w1", [[5, 50], [80, 50]]), road("w6", [[80, 50], [95, 50]])], [...GROUND, ...wall([72, 40], [72, 60], 0, 1)], { inPlace });
  assert.deepEqual([keys(r.stops), r.ends], [["w1"], []]);
});

test("a strip of ground narrower than the car does not carry it", () => {
  const r = flood([MAIN], [...flat(0, 0, 40, 100), ...flat(40, 49.5, 60, 50.5), ...flat(60, 0, 100, 100)]);
  assert.deepEqual(r.stops.map((s) => [s.key, s.why]), [["w1", "gap"]]);
});

test("the car starts on the level it stands on", () => {
  const upper = road("w3", [[5, 50], [95, 50]], 6);
  const faces = [...GROUND, ...flat(0, 40, 100, 60, 6), ...wall([50, 40], [50, 60], 6, 7)];
  const r = flood([upper], faces, { start: [5, 50, 6] });
  assert.equal(r.reached_m < 50, true);
});

test("a block the car does not start in is flooded all the same", () => {
  const index = obstacleIndex({ faces: [...GROUND, ...wall([70, 40], [70, 60], 0, 1)], solids: [] });
  const r = floodRoads({ roads: [MAIN], index, start: null });
  assert.deepEqual([keys(r.stops), r.reached_m], [["w1"], 0]);
});

test("a slanting wall near a junction is told: its near side is not the way past", () => {
  const cross = road("w2", [[50, 5], [50, 50], [50, 95]]);
  const round = road("w5", [[95, 50], [95, 95], [50, 95]]);
  const slant = [...wall([54.5, 54.6], [57.5, 45.4], 0, 1), ...wall([54.5, 54.6], [54.5, 70], 0, 1), ...wall([57.5, 45.4], [57.5, 30], 0, 1)];
  const r = flood([MAIN, cross, round], [...GROUND, ...slant]);
  assert.deepEqual([keys(r.stops), r.islands], [["w1"], []]);
});

test("a wall near the point where one road goes on as another is told once", () => {
  for (const turn of [0, 20, 45, 75]) {
    const [c, s] = [Math.cos((turn * Math.PI) / 180), Math.sin((turn * Math.PI) / 180)];
    const [mc, ms] = [Math.cos((turn * Math.PI) / 360), Math.sin((turn * Math.PI) / 360)];
    for (const width of [8, 12]) for (const past of [-1.5, -1, 0, 1, 1.5, 3]) {
      const at = (y) => [50 + past * mc - y * ms, 50 + past * ms + y * mc];
      const r = flood([road("a", [[5, 50], [50, 50]], width), road("b", [[50, 50], [50 + 40 * c, 50 + 40 * s]], width)], [...GROUND, ...wall(at(-20), at(20), 0, 1)]);
      assert.equal(r.stops.length, 1, `${width} m wide, ${turn} degrees, ${past} m past it: ${JSON.stringify(r.stops)}`);
    }
  }
});

test("roads that meet just inside the side of what was built are not cut from each other", () => {
  const inPlace = (p) => p[0] < 53;
  const r = flood([MAIN, SIDE], GROUND, { inPlace });
  assert.deepEqual([r.stops, r.islands], [[], []]);
  const joined = flood([road("a", [[5, 50], [50, 50]]), road("b", [[50, 50], [95, 50]])], GROUND, { inPlace });
  assert.deepEqual([joined.stops, joined.islands], [[], []]);
});

// Roads leaving (50, 50) at an angle, 45 m long.
const N = [50, 50];
const ray = (deg, len = 45) => [50 + len * Math.cos((deg * Math.PI) / 180), 50 + len * Math.sin((deg * Math.PI) / 180)];
const RING = road("ring", [[5, 50], [5, 95], [95, 95], [95, 50]]);

test("a wall through a junction with two roads on each side is told, with and without a way round", () => {
  for (const w of [8, 4, 3]) for (const x of [50, 50.4]) {
    const roads = [road("a", [[5, 50], N], w), road("d", [ray(192), N], w), road("s", [N, [95, 50]], w), road("c", [N, ray(12)], w)];
    const faces = [...GROUND, ...wall([x, 20], [x, 80], 0, 1)];
    assert.equal(flood(roads, faces).stops.length, 1, `width ${w}, wall at ${x}`);
    assert.equal(flood([...roads, RING], faces).stops.length, 1, `width ${w}, wall at ${x}, a ring round it`);
  }
  const tracks = [road("a", [[5, 50], N]), road("s", [N, ray(45)], 3), road("c", [N, ray(35)], 3)];
  assert.equal(flood(tracks, [...GROUND, ...wall([50.55, 0], [50.55, 100], 0, 1)]).stops.length, 1);
});

test("a wall through a crossing is told once, however close the side of what was built is", () => {
  const faces = [...GROUND, ...wall([20, 80], [80, 20], 0, 1)];
  const roads = [road("a", [[5, 50], N]), road("d", [[50, 5], N]), road("s", [N, [95, 50]]), road("c", [N, [50, 95]])];
  assert.equal(flood(roads, faces).stops.length, 1);
  for (const side of [51, 51.5, 52, 52.5, 53, 54, 56, 60]) assert.equal(flood(roads, faces, { inPlace: (p) => p[0] < side }).stops.length, 1, `side at ${side}`);
});

test("a blocked mouth got past over low edges is told as an edge", () => {
  const faces = [...GROUND, ...wall([47, 50.4], [53, 50.4], 0, 1), ...wall([30, 51.6], [70, 51.6], 0, 0.1), ...wall([30, 53.5], [70, 53.5], 0, 0.1)];
  const r = flood([MAIN, road("w2", [N, [50, 95]], 5)], faces);
  assert.deepEqual([keys(r.stops), keys(r.edges)], [[], ["w2"]]);
});

test("a road leaving what was built slantwise, with no ground beyond, is no gap", () => {
  const inPlace = (p) => p[0] < 53;
  for (const w of [8, 6, 4, 3]) for (const deg of [0, 20, 45, 70, 80]) {
    const r = flood([road("a", [[5, 50], N], w), road("b", [N, ray(deg)], w)], flat(0, 0, 53, 100), { inPlace });
    assert.deepEqual(keys(r.stops), [], `width ${w}, ${deg} degrees`);
  }
});

test("a wall across a side road is told once, however far from the junction", () => {
  for (let y = 54.25; y < 64; y += 0.25) assert.deepEqual(keys(flood([MAIN, road("w2", [N, [50, 95]])], [...GROUND, ...wall([40, y], [60, y], 0, 1)]).stops), ["w2"], `wall at ${y}`);
});

test("a wall under a deck is told once, and cuts off nothing by itself", () => {
  for (const x of [27, 30, 33]) {
    const r = flood([MAIN, road("w3", [[30, 5], [30, 95]])], [...GROUND, ...flat(25, 0, 35, 100, 6), ...wall([x, 40], [x, 60], 0, 1)]);
    assert.deepEqual([keys(r.stops), r.islands.map((i) => i.ways.join()).sort()], [["w1"], ["w1", "w3"]], `wall at ${x}`);
  }
});

test("a wall slantwise across a short road between two junctions is told", () => {
  const roads = [MAIN, road("top", [[5, 60], [50, 60], [95, 60]]), road("link", [N, [50, 60]])];
  assert.deepEqual(flood(roads, GROUND).stops, []);
  assert.deepEqual(keys(flood([...roads, road("ring", [[95, 50], [95, 60]])], [...GROUND, ...wall([40, 54.2], [60, 55.8], 0, 1)]).stops), ["link"]);
});

test("a road that is a loop of its own is driven round", () => {
  const r = flood([road("loop", [[20, 50], [80, 50], [80, 80], [20, 80], [20, 50]])], GROUND, { start: [40, 50, 0] });
  assert.deepEqual([r.stops, r.islands], [[], []]);
});

test("a wide road the wall runs along does not join its two sides", () => {
  const wide = flat(-100, -100, 200, 200);
  for (const w of [18, 12, 8]) {
    const r = flood([road("south", [[50, 10], N]), road("west", [N, [10, 50]]), road("east", [N, [70, 50]], w)], [...wide, ...wall([-50, 37], [150, 57], 0, 1)], { start: [50, 10, 0] });
    assert.equal(r.stops.length, 1, `east road ${w} m wide`);
    assert.deepEqual([r.stops[0].why, r.stops[0].key], ["wall", "south"], `east road ${w} m wide`);
  }
});

test("a wall between a junction and all its roads is told", () => {
  for (const deg of [15, 40, 90]) {
    const m = [Math.cos((deg * Math.PI) / 360), Math.sin((deg * Math.PI) / 360)];
    const c = [50 + 3 * m[0], 50 + 3 * m[1]];
    const r = flood([road("a", [N, [95, 50]]), road("b", [N, ray(deg)])], [...GROUND, ...wall([c[0] + 40 * m[1], c[1] - 40 * m[0]], [c[0] - 40 * m[1], c[1] + 40 * m[0]], 0, 1)], { start: [90, 50, 0] });
    assert.deepEqual(r.stops.map((s) => s.why), ["wall"], `${deg} degrees apart`);
  }
});

test("a wall a little before a junction is told where it stands", () => {
  for (const w of [6, 12]) for (const d of [4, 6, 9]) {
    const r = flood([road("a", [[5, 50], N], w), road("b", [N, [95, 50]], w)], [...GROUND, ...wall([50 - d, 0], [50 - d, 100], 0, 1)]);
    assert.deepEqual(r.stops.map((s) => [s.key, s.why, Math.abs(s.at[0] - 50 + d) <= 1]), [["a", "wall", true]], `width ${w}, ${d} m before it`);
  }
});

test("a sliver of a short wide road that leads nowhere is no way through", () => {
  // The wall runs through the second of two junctions, over the wide roads there.
  const line = (p, d) => wall([p[0] - 90 * d[0], p[1] - 90 * d[1]], [p[0] + 90 * d[0], p[1] + 90 * d[1]], 0, 1);
  const wide = flat(-100, -100, 100, 100);
  const roads = [road("r0", [[0, 0], [54.2, 0.5]], 18), road("r2", [[3.5, -10.3], [0, 0]], 17.5), road("r4", [[3.5, -10.3], [-12.9, -53.2]], 6.5), road("r5", [[3.5, -10.3], [10.7, -10]], 19)];
  assert.equal(flood(roads, [...wide, ...line([3.5, -10.3], [-0.882, 0.471])], { start: [40, 0.4, 0] }).stops.length, 1);
  // It runs just past the first, across all its roads.
  const star = [road("r0", [[0, 0], [-7.8, -21.3]], 12.5), road("r1", [[-43, -22.2], [0, 0]], 14.5), road("r2", [[0, 0], [3.4, -12.4]], 13.5), road("r3", [[3.4, -12.4], [0.9, -19.7]], 13), road("r5", [[3.4, -12.4], [12.2, -12.3]], 9.5)];
  assert.equal(flood(star, [...wide, ...line([-2.8, -1.9], [-0.926, 0.378])], { start: [-40, -20.6, 0] }).stops.length, 1);
});

test("what cuts a junction apart beside a road's line is told where it stands", () => {
  const p = [-46.2, -44.2];
  const d = [0.2164, 0.9763];
  const roads = [road("r1", [[0, 0], [-56.5, -35]], 15.5), road("r4", [[-56.5, -35], [-3.2, 2.7]], 6.5)];
  const r = flood(roads, [...flat(-150, -150, 100, 100), ...wall([p[0] - 90 * d[0], p[1] - 90 * d[1]], [p[0] + 90 * d[0], p[1] + 90 * d[1]], 0, 1)], { start: [-10, -6.2, 0] });
  assert.ok(r.stops.length > 0);
  for (const s of r.stops) assert.deepEqual([s.why, Math.abs((s.at[0] - p[0]) * d[1] - (s.at[1] - p[1]) * d[0]) <= 2], ["wall", true], `${s.key} at ${s.at}`);
});

test("a road in a tunnel is named as not judged, where it lies in the place", () => {
  const way = (key, tags, line = [[0, 0], [50, 0]]) => ({ source_key: key, tags, line });
  const { roads, tunnels } = roadsToDrive([
    way("w1", { highway: "tertiary" }),
    way("w2", { highway: "tertiary", tunnel: "yes" }, [[-20, 0], [50, 0]]),
    way("w3", { highway: "tertiary", tunnel: "yes" }, [[-90, 0], [-50, 0]]),
    way("w6", { highway: "tertiary", tunnel: "yes" }, [[-40, 0], [140, 0]]),
    way("w4", { highway: "footway", tunnel: "yes" }),
    way("w5", { highway: "service", tunnel: "yes", access: "no" }),
  ], ([x]) => x >= 0 && x <= 60);
  assert.deepEqual(roads.map((r) => r.key), ["w1"]);
  assert.deepEqual(tunnels.map((t) => t.key), ["w2", "w6"]);
});
