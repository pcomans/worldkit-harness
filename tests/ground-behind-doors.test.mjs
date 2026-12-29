// The survey behind an underground garage's door (ground-behind-doors.mjs).
import assert from "node:assert/strict";
import test from "node:test";

import { gradedField } from "../pipeline/lib/ground-field.mjs";
import { rectangle, ribbonParts } from "../pipeline/lib/geometry.mjs";
import { DEFAULT_LIMITS } from "../pipeline/lib/pavement-ways.mjs";
import { createTerrainSurface } from "../pipeline/lib/terrain-surface.mjs";
import { fitWays } from "../pipeline/lib/way-fit.mjs";
import { doorsAndRoads, groundBehindDoors, doorsAtFoot } from "../pipeline/lib/ground-behind-doors.mjs";

// A made-up survey of 80 m by 80 m, half a metre a pixel, its frame the plan's own.
const SIDE = 160, STEP = 0.5;
function surveyed(heightAt) {
  const h = Float64Array.from({ length: SIDE * SIDE }, (_, k) => heightAt((k % SIDE + 0.5) * STEP, 80 - (Math.floor(k / SIDE) + 0.5) * STEP));
  const inIt = (c, r) => c >= 0 && r >= 0 && c < SIDE && r < SIDE;
  return { left: 0, top: 80, width: SIDE, height: SIDE, dx: STEP, dy: STEP, value: (c, r) => (inIt(c, r) ? h[r * SIDE + c] : null), correct: (c, r, v) => { h[r * SIDE + c] = v; return true; },
    at: (x, y) => h[Math.floor((80 - y) / STEP) * SIDE + Math.floor(x / STEP)] };
}
const same = (p) => p;
const bilinear = (raster) => (x, y) => {
  const [c, r] = [x / STEP - 0.5, (80 - y) / STEP - 0.5], [i, j] = [Math.floor(c), Math.floor(r)], [u, v] = [c - i, r - j];
  if (raster.value(i, j) == null || raster.value(i + 1, j + 1) == null) return null;
  return (raster.value(i, j) * (1 - u) + raster.value(i + 1, j) * u) * (1 - v) + (raster.value(i, j + 1) * (1 - u) + raster.value(i + 1, j + 1) * u) * v;
};
// A ramp comes down eastward along y = 40 to its door at x = 40.
const DOOR = { source_key: "n1", point: [40, 40], tags: { amenity: "parking_entrance" } };
const RAMP = { source_key: "w1", line: [[0, 40], [40, 40]], tags: { highway: "service" } };
const raise = (raster, features, built = () => false) => groundBehindDoors({ raster, toPlan: same, toLonLat: same, built, ...doorsAndRoads(features) });
/** The street at 5 m, the ramp down to 1 m at its door, and the drop there smeared over `smear` metres behind it. */
const dug = (smear) => (x, y) => (Math.abs(y - 40) > 4 ? 5 : x < 40 ? 5 - Math.max(0, x - 20) / 5 : 1 + Math.min(1, (x - 40) / smear) * 4);

test("the smeared ground behind a garage's door is raised to the level it settles at", () => {
  const raster = surveyed(dug(3));
  assert.ok(raster.at(41.25, 40.25) < 3, "the survey's hollow");
  const [{ way, level_m }] = raise(raster, [DOOR, RAMP]);
  assert.deepEqual([way, level_m], ["w1", 5]);
  for (const x of [41.25, 42.75, 44.25]) for (const y of [37.75, 40.25, 42.25]) assert.ok(Math.abs(raster.at(x, y) - 5) < 0.01, `${x}, ${y}: ${raster.at(x, y)}`);
  // The ramp stays, its foot at the door too.
  for (const x of [39.75, 38.25, 30.25]) assert.equal(raster.at(x, 40.25), dug(3)(x, 40.25));
});

test("a ramp's end is held though a sharp survey has no hollow to fill", () => {
  const height = (x, y) => (x > 40.5 ? 5 : dug(3)(Math.min(x, 40), y));
  const raster = surveyed(height);
  const [{ way, most_m, end }, ...more] = raise(raster, [DOOR, RAMP]);
  assert.deepEqual([way, most_m, end.way, end.polygon[0].length, more.length], ["w1", 0, "w1", 4, 0]);
  for (const x of [38.25, 40.75, 41.25, 43.25]) assert.equal(raster.at(x, 40.25), height(x, 40.25));
});

test("ground that climbs on its own, a door on level ground and a road that goes on are left alone", () => {
  for (const [height, features] of [[dug(12), [DOOR, RAMP]], [() => 5, [DOOR, RAMP]], [dug(3), [DOOR, RAMP, { source_key: "w2", line: [[40, 40], [60, 40]], tags: { highway: "service" } }]], [dug(3), [RAMP]]]) {
    const raster = surveyed(height);
    assert.deepEqual(raise(raster, features), []);
    assert.equal(raster.at(41.25, 40.25), height(41.25, 40.25));
  }
});

test("a road beside the door and the ground under a building keep their heights", () => {
  for (const tags of [{ highway: "service" }, { highway: "footway" }, { highway: "steps" }, { railway: "rail" }]) {
  const beside = { source_key: "w3", line: [[42, 43], [42, 70]], tags };
  const raster = surveyed(dug(3));
  assert.equal(raise(raster, [DOOR, RAMP, beside], ([x, y]) => x > 41 && x < 42 && y < 39).length, 1);
  assert.equal(raster.at(42.25, 42.75), dug(3)(42.25, 42.75));
  assert.equal(raster.at(41.25, 38.25), dug(3)(41.25, 38.25));
  assert.ok(raster.at(42.75, 38.75) > 4.9, `${raster.at(42.75, 38.75)}`);
  }
});

test("ground under a path that runs over the garage is raised with the rest; under one that comes in low, or ends there, it stays", () => {
  const paths = (...lines) => lines.map((line, k) => ({ source_key: `w${k + 3}`, line, tags: { highway: "footway" } }));
  const low = (x, y) => dug(3)(x, y) - (y > 44 && x > 40 && x < 43 ? 1 : 0), across = [[41.5, 20], [41.5, 60]];
  for (const [height, ways, over] of [
    [dug(3), paths(across), ["w3"]],
    [dug(3), paths([[48.5, 28], [41.5, 40], [34.5, 52]].map(([x, y]) => [x + 2, y])), ["w3"]], // aslant
    [dug(3), paths([[41.5, 20], [41.5, 40]], [[41.5, 40], [50, 44]]), ["w3", "w4"]], // mapped in two pieces
    [dug(3), paths([[41.5, 20], [41.5, 46]], [[41.5, 46], [41.5, 60]]), ["w3", "w4"]], // the pieces meet beside the ramp
    [dug(3), paths(across, [[20, 47], [60, 47]]), ["w3"]], // one alongside the ramp
    [low, paths(across), []],
    [dug(3), paths([[41.5, 20], [41.5, 42]]), []],
    [dug(3), paths([[41.5, 20], [41.5, 40]], [[41.5, 40], [38, 40]]), []], // on down to the ramp
    [dug(3), paths([[41.5, 60], [41.5, 30], [36, 30], [36, 60]]), []], // and back in front of the door
  ]) {
    const raster = surveyed(height), [raised] = raise(raster, [DOOR, RAMP, ...ways]);
    assert.deepEqual(raised.over, over);
    for (const x of [41.25, 42.25]) assert.equal(raster.at(x, 40.25) > 4.9, over.length > 0, `${JSON.stringify(ways[0].line)}, ${x}: ${raster.at(x, 40.25)}`);
  }
});

test("the walls' fit holds no ground beside the raised strip that the survey still smears", () => {
  const wide = (x, y) => dug(3)(x, Math.abs(y - 40) > 9 ? y : 40), raster = surveyed(wide), [{ behind }] = raise(raster, [DOOR, RAMP]);
  const side = Math.max(...behind[0].map(([, y]) => y));
  // It holds all of it up to half a metre past the area, and fades out over 2 m (walls/transfer/patch.py).
  assert.ok(raster.at(41.75, side + 0.25) > 4.9, `${raster.at(41.75, side + 0.25)}`);
  assert.ok(raster.at(41.75, side + 1.75) > wide(41.75, side + 1.75), `held as the survey has it at ${side + 1.75}`);
});

test("on a slope across the ramp the ground keeps its slope, and a cliff at the door is no ramp", () => {
  const raster = surveyed((x, y) => dug(3)(x, y) + (y - 40) * 0.2);
  assert.equal(raise(raster, [DOOR, RAMP]).length, 1);
  for (const y of [38.25, 40.25, 41.75]) assert.ok(Math.abs(raster.at(42.25, y) - 5 - (y - 40) * 0.2) < 0.25, `${y}: ${raster.at(42.25, y)}`);
  assert.deepEqual(raise(surveyed((x, y) => (x > 37 && x < 40 ? 1 : dug(3)(x, y) + (x < 40 ? 4 : 0))), [DOOR, RAMP]), []);
});

test("once the ramp is graded, its low end does not pull down the ground behind the door", () => {
  let sank = 0;
  for (let k = 0; k < 6; k += 1) {
    // Ramps from all sides, their doors anywhere on the ground's grid.
    const turn = 0.4 + k * 1.1, at = [40 + (k * 0.137) % 1, 40 + (k * 0.271) % 1], out = [Math.cos(turn), Math.sin(turn)];
    const door = { ...DOOR, point: at }, ramp = { ...RAMP, line: [[at[0] + 30 * out[0], at[1] + 30 * out[1]], at] };
    const raster = surveyed((x, y) => { const [dx, dy] = [x - at[0], y - at[1]]; return dug(3)(40 - dx * out[0] - dy * out[1], 40 + dx * out[1] - dy * out[0]); });
    const [{ end }] = raise(raster, [door, ramp]);
    const surface = createTerrainSurface({ raster: { sampleLonLat: bilinear(raster) }, projection: { toLonLat: same, toPlan: same }, gridM: 1 });
    const fit = fitWays([{ source_key: "w1", line: ramp.line, width_m: 5, road_class: "service" }], (x, y) => surface.elevationAt(x, y), { gridM: 1, limits: DEFAULT_LIMITS, surveyM: 1, noiseM: 0.02 });
    const graded = (ends) => {
      const field = gradedField({ surface, gridM: 1, fit, lines: { w1: ramp.line }, roads: ribbonParts(ramp.line, 5, "w1", { caps: [false, false] }).flat(), clip: rectangle(3, 3, 77, 77), ends });
      return (back) => field.vertexElevation(...[0, 1].map((axis) => Math.round((at[axis] - back * out[axis]) / field.gridM)));
    };
    const [held, spread] = [graded([end]), graded([])];
    if ([4, 6, 8].some((back) => spread(back) < 4.6)) sank += 1;
    for (const back of [4, 6, 8, 10, 14]) assert.ok(held(back) > 4.9, `turned ${turn}, ${back} m behind: ${held(back)}`);
    assert.ok(held(-1) < 2, `the ramp's own foot: ${held(-1)}`);
  }
  assert.ok(sank >= 3, `${sank}`); // what the road's end does unless told
});

test("a yard behind a door, a bank and ground hardly over the door are real; a bent start turns the door only near it", () => {
  const behind = (z) => (x, y) => (x < 40 ? dug(3)(x, y) : z(x - 40));
  for (const [name, z] of [["a level yard with a terrace behind it", (d) => (d < 3 ? 1 : 5)], ["a yard a step over the door", (d) => (d < 3.4 ? 2 : 5)], ["a bank", (d) => 3 + d / 5], ["a low shelf", (d) => Math.min(2.2, 1 + d / 2)]]) {
    const raster = surveyed(behind(z));
    raise(raster, [DOOR, RAMP]);
    for (const x of [40.75, 41.25, 42.25, 43.75]) assert.equal(raster.at(x, 40.25), behind(z)(x, 40.25), `${name}, ${x}`);
  }
  const facing = (far) => doorsAndRoads([DOOR, { ...RAMP, line: [[40, 40], [39, 40.5], [39 - far, 40.5]] }]).doors[0].out;
  assert.deepEqual(facing(30), facing(400));
});

test("two ramps side by side leave no pit between their doors, and a ramp that turns back behind its door stays", () => {
  const second = [{ ...DOOR, source_key: "n2", point: [40, 45] }, { ...RAMP, source_key: "w2", line: [[0, 45], [40, 45]] }];
  const wide = (x, y) => (y < 36 || y > 49 ? 5 : dug(3)(x, 40));
  const raster = surveyed(wide);
  assert.equal(raise(raster, [DOOR, RAMP, ...second]).length, 2);
  for (const x of [41.25, 42.25]) for (let y = 38.25; y < 47; y += 0.5) assert.ok(raster.at(x, y) > 4.9, `${x}, ${y}: ${raster.at(x, y)}`);
  const hairpin = { ...RAMP, line: [[60, 45], [43, 45], [30, 45], [22, 42.5], [30, 40], [40, 40]] };
  const turned = surveyed(dug(3));
  assert.equal(raise(turned, [DOOR, hairpin]).length, 1);
  assert.equal(turned.at(42.25, 42.25), dug(3)(42.25, 42.25));
});

test("a lane behind the door keeps its own bank", () => {
  const lane = [[43.2, 10], [43.2, 70]], ramp = [[8, 40], [40, 40]], raster = surveyed((x, y) => (x < 40 && Math.abs(y - 40) < 4 ? dug(3)(x, y) : 5 + 1.5 * Math.max(0, 1 - Math.abs(y - 40) / 3)));
  const surface = createTerrainSurface({ raster: { sampleLonLat: bilinear(raster) }, projection: { toLonLat: same, toPlan: same }, gridM: 1 });
  const ways = [{ source_key: "w1", line: ramp, width_m: 5, road_class: "service" }, { source_key: "w2", line: lane, width_m: 3, road_class: "service" }];
  const fit = fitWays(ways, (x, y) => surface.elevationAt(x, y), { gridM: 1, limits: DEFAULT_LIMITS, surveyM: 1, noiseM: 0.02 });
  const [polygon] = rectangle(38.5, 35.5, 46, 44.5);
  const graded = (ends) => gradedField({ surface, gridM: 1, fit, lines: { w1: ramp, w2: lane }, roads: ways.flatMap((w) => ribbonParts(w.line, w.width_m, w.source_key, { caps: [false, false] }).flat()), clip: rectangle(3, 3, 77, 77), ends });
  const [all, held, wrong] = [graded([]), graded([{ way: "w1", polygon }]), graded([{ way: "w2", polygon }])];
  const at = (field, x, y) => field.vertexElevation(Math.round(x / field.gridM), Math.round(y / field.gridM));
  const beside = [46, 47].flatMap((x) => [38, 40, 42].map((y) => [x, y]));
  for (const [x, y] of beside) assert.ok(Math.abs(at(held, x, y) - at(all, x, y)) < 0.01, `${x}, ${y}: ${at(held, x, y)}, ${at(all, x, y)}`);
  assert.ok(beside.some(([x, y]) => Math.abs(at(wrong, x, y) - at(all, x, y)) > 0.05), "the lane's anchors do move the ground there");
});

test("a ramp that turns back beside another's door keeps its lane, though it ends at a door of its own", () => {
  const second = [{ ...DOOR, source_key: "n2", point: [40, 50] }, { ...RAMP, source_key: "w2", line: [[70, 43], [30, 43], [22, 46], [30, 50], [40, 50]] }];
  const raster = surveyed(dug(3)), before = surveyed(dug(3));
  assert.ok(raise(raster, [DOOR, RAMP, ...second]).some(({ way, most_m }) => way === "w1" && most_m > 1));
  for (const x of [41.25, 42.25]) assert.equal(raster.at(x, 42.25), before.at(x, 42.25), `${x}`);
});

test("the end held at a door is the end alone, not where its road loops round behind it", () => {
  const [{ end: { way, polygon: [[...ring]] } }] = raise(surveyed(dug(3)), [DOOR, RAMP]);
  assert.equal(way, "w1");
  assert.deepEqual([Math.min(...ring.map((p) => p[0])), Math.max(...ring.map((p) => p[0]))], [38.5, 41]);
});

test("a hollow too shallow to see is not filled", () => {
  const raster = surveyed((x, y) => (x < 40.5 ? dug(3)(Math.min(x, 40), y) : 5 - 0.4 * Math.max(0, 1 - (x - 40) / 3)));
  assert.equal(raise(raster, [DOOR, RAMP])[0].most_m, 0);
  assert.equal(raster.at(41.25, 40.25), 5 - 0.4 * (1 - 1.25 / 3));
});

test("a door mapped on the smeared step moves to its ramp's foot, with its road's end; one at the foot or on a slope stays", () => {
  const step = (x) => (x < 38.5 ? 5 - Math.min(4, Math.max(0, x - 18) / 5) : 1 + Math.min(4, (x - 38.5) * 1.3));
  for (const line of [RAMP.line, RAMP.line.toReversed()]) {
    const moved = doorsAtFoot([DOOR, { ...RAMP, line }], ([x]) => step(x));
    assert.deepEqual([...moved.keys()].sort(), ["n1", "w1"]);
    const [x, y] = moved.get("n1").point, road = moved.get("w1").line;
    assert.ok(x >= 38 && x <= 38.5 && y === 40, `${x}`);
    assert.deepEqual(line === RAMP.line ? road : road.toReversed(), [[0, 40], [x, 40]]);
  }
  // Off the grid, and on a slant, the road still ends on the entrance.
  for (let k = 1; k < 60; k += 1) {
    const [c, n] = [Math.cos(k), Math.sin(k)], on = (s) => [40.123 + s * c, 40.377 + s * n], node = { ...DOOR, point: on(0) };
    const moved = doorsAtFoot([node, { ...RAMP, line: [on(0), on(7.3), on(31.7)] }], (p) => step(40 - Math.hypot(p[0] - node.point[0], p[1] - node.point[1])));
    assert.equal(doorsAndRoads([...moved.values()]).doors.length, 1, `${k}`);
  }
  for (const [name, z] of [["on a kerb over the foot", (x) => (x < 39.5 ? dug(3)(x, 40) : 1.4)], ["at the foot", (x) => dug(3)(x, 40)], ["on a street that falls from the door", (x) => 5 + (x - 40) * 0.4], ["on level ground", () => 5]])
    assert.equal(doorsAtFoot([DOOR, RAMP], ([x]) => z(x)).size, 0, name);
});
