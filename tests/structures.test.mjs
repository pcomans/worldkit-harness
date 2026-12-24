// Structures are not ground (structures.mjs, docs/GRADING.md): on synthetic
// features, a bridge with its outline, the ways that run onto it untagged,
// a road under it, a tunnel, the walls on its deck; and what the ground
// does at a road's end on a structure.

import assert from "node:assert/strict";
import test from "node:test";

import { canonicalMultiPolygon, pointInMultiPolygon, ribbonParts } from "../pipeline/lib/geometry.mjs";
import { gradedField } from "../pipeline/lib/ground-field.mjs";
import { DEFAULT_LIMITS, pavementWays } from "../pipeline/lib/pavement-ways.mjs";
import { findStructures } from "../pipeline/lib/structures.mjs";
import { MAX_MOVE_M } from "../pipeline/lib/way-check.mjs";
import { fitWays } from "../pipeline/lib/way-fit.mjs";

const way = (key, tags, line) => ({ source_key: key, tags, point: null, line, area: null });
// A bridge outline from x = 100 to 300 along y = 0, 30 m wide.
const outline = { source_key: "w900", tags: { man_made: "bridge", layer: "1" }, point: null, line: null, area: [[[[100, -15], [300, -15], [300, 15], [100, 15]]]] };
const features = [
  outline,
  // The deck, tagged.
  way("w1", { highway: "motorway", bridge: "yes", layer: "1" }, [[150, 0], [300, 0]]),
  // Its approach, untagged, inside the outline, ending on the deck; and the next one on, off the outline.
  way("w2", { highway: "motorway" }, [[110, 0], [150, 0]]),
  way("w3", { highway: "motorway" }, [[0, 0], [110, 0]]),
  // A road under the bridge, inside its outline, crossing it.
  way("w4", { highway: "residential" }, [[200, -40], [200, 40]]),
  // On a layer above 0, untagged, inside the outline: a deck.
  way("w5", { highway: "service", layer: "1" }, [[160, 10], [290, 10]]),
  // A tunnel, and a road ending at its portal.
  way("w6", { highway: "primary", tunnel: "yes", layer: "-1" }, [[0, 100], [100, 100]]),
  way("w7", { highway: "primary" }, [[100, 100], [200, 100]]),
  // Walls: a parapet inside the outline, untagged; a ground wall outside it; a wall tagged bridge.
  way("w8", { barrier: "wall", height: "0.5" }, [[110, 7], [300, 7]]),
  way("w9", { barrier: "retaining_wall" }, [[0, 30], [80, 30]]),
  way("w10", { barrier: "wall", bridge: "yes" }, [[0, -30], [20, -30]]),
];

test("bridges, tunnels, decks and approaches are structures; a road under a bridge and the way onto an approach are ground", () => {
  const { ways, walls, capsOf } = findStructures(features);
  assert.deepEqual(Object.fromEntries(ways), { w1: "bridge", w2: "approach", w5: "deck", w6: "tunnel" });
  assert.deepEqual([...walls].sort(), ["w10", "w8"]);
  const byKey = Object.fromEntries(features.map((f) => [f.source_key, f]));
  // The ground way onto the approach ends square there, the road from the
  // tunnel's portal at the portal; their other ends, and both of the road
  // under the bridge, meet no other way: dead ends, square too.
  assert.deepEqual(capsOf(byKey.w3), [false, false]);
  assert.deepEqual(capsOf(byKey.w7), [false, false]);
  assert.deepEqual(capsOf(byKey.w4), [false, false]);
  // With a street meeting each at its other end, that end is round; the
  // structure's end stays square.
  const met = findStructures([...features, way("w11", { highway: "residential" }, [[-50, 0], [0, 0]]), way("w12", { highway: "residential" }, [[200, 100], [250, 100]])]);
  assert.deepEqual(met.capsOf(byKey.w3), [true, false]);
  assert.deepEqual(met.capsOf(byKey.w7), [false, true]);
  // The fit grades none of them.
  const { ways: graded, skipped } = pavementWays(features, undefined, ways);
  assert.deepEqual(graded.map((w) => w.source_key), ["w3", "w4", "w7"]);
  assert.deepEqual(skipped.map((s) => `${s.source_key}:${s.reason}`), ["w1:bridge", "w2:approach", "w5:deck", "w6:tunnel"]);
});

// A chain of untagged approaches onto a deck: the far one listed first,
// so it ends on a node of a structure only once the near one is found.
test("an approach on an approach is an approach, in whatever order the ways are listed", () => {
  const chain = [
    outline,
    way("w21", { highway: "motorway" }, [[110, 0], [130, 0]]),
    way("w22", { highway: "motorway" }, [[130, 0], [150, 0]]),
    way("w1", { highway: "motorway", bridge: "yes", layer: "1" }, [[150, 0], [300, 0]]),
    way("w23", { highway: "motorway" }, [[0, 0], [110, 0]]),
  ];
  const { ways, capsOf } = findStructures([...chain, way("w24", { highway: "motorway" }, [[-50, 0], [0, 0]])]);
  assert.deepEqual(Object.fromEntries(ways), { w1: "bridge", w21: "approach", w22: "approach" });
  assert.deepEqual(capsOf(chain[4]), [true, false]);
});

test("a ribbon ends square at an end without a cap", () => {
  const line = [[0, 0], [20, 0]];
  const inside = (parts, p) => parts.some((part) => pointInMultiPolygon(p, part));
  const round = ribbonParts(line, 6);
  const square = ribbonParts(line, 6, "w", { caps: [true, false] });
  assert.ok(inside(round, [21.5, 0]) && !inside(square, [21.5, 0]));
  assert.ok(inside(round, [-1.5, 0]) && inside(square, [-1.5, 0]));
  assert.ok(inside(square, [19.9, 2.9]));
});

// A road running up to a bridge's end on rising ground (the trial's
// 7.4 m fill beside a motorway bridge in a trial place): with a round cap
// the fit's height is carried 3 m past the road's end onto ground the road
// does not reach; ended square there, the fit stops at the end.
test("the fit stops at a road's end on a structure: no anchor past it", () => {
  const ground = (x, y) => 0.4 * Math.max(0, x - 50) + 0.01 * y; // a 1 in 2.5 rise past x = 50
  const vertex = (i, j) => Math.round(ground(i, j) * 1000) / 1000;
  const line = [[0, 0], [50, 0]];
  const fit = fitWays([{ source_key: "w1", line, width_m: 6, road_class: "residential" }], (x, y) => ground(x, y), { gridM: 1, limits: DEFAULT_LIMITS, surveyM: 1, noiseM: 0.02 });
  const clip = canonicalMultiPolygon([[[[-40, -40], [120, -40], [120, 40], [-40, 40]]]], { round: true });
  const field = (caps) => gradedField({ surface: { vertexElevation: vertex }, gridM: 1, fit, lines: { w1: line }, roads: ribbonParts(line, 6, "w1", { caps }).flat(), clip });
  const [round, square] = [field([true, true]), field([true, false])];
  assert.equal(round.kindAt([52.5, 0]), "fit");
  assert.ok(Math.abs(round.moveAt([52.5, 0])) > 0.5, `${round.moveAt([52.5, 0])}`);
  for (let x = 51; x <= 56; x += 0.5) assert.notEqual(square.kindAt([x, 0]), "fit", `${x}`);
  assert.equal(square.kindAt([48, 0]), "fit");
});

// A driveway off a street that ends, as the map ends it, at the foot of a
// bank: 4 m up over the metre past its end (a wall the 1 m survey smears).
// A round cap paved half the road's width past the mapped end, up the
// bank, and the field held the road's height there (in a real place,
// 2026-12-03: a dozen driveways and service roads ending at a wall or a
// garage, the ground 2 to 5.5 m off the survey just past their ends). An
// end that meets no other way ends square at its node; one on another
// way's node stays round.
test("a road's dead end ends square at its mapped end: no anchor past it on the bank beyond", () => {
  const street = way("w31", { highway: "residential" }, [[-30, 0], [0, 0], [30, 0]]);
  const drive = way("w32", { highway: "service" }, [[0, 0], [0, 20]]);
  const { capsOf } = findStructures([street, drive]);
  assert.deepEqual(capsOf(drive), [true, false], "round where it meets the street, square at its dead end");
  assert.deepEqual(capsOf(street), [false, false], "the street's ends meet no other way");
  const ground = (x, y) => 4 * Math.max(0, Math.min(1, y - 20.5));
  const vertex = (i, j) => Math.round(ground(i, j) * 1000) / 1000;
  const ways = [{ source_key: "w31", line: street.line, width_m: 6, road_class: "residential" }, { source_key: "w32", line: drive.line, width_m: 4, road_class: "service" }];
  const fit = fitWays(ways, (x, y) => ground(x, y), { gridM: 1, limits: DEFAULT_LIMITS, surveyM: 1, noiseM: 0.02 });
  const clip = canonicalMultiPolygon([[[[-60, -40], [60, -40], [60, 60], [-60, 60]]]], { round: true });
  const roads = [...ribbonParts(street.line, 6, "w31", { caps: capsOf(street) }), ...ribbonParts(drive.line, 4, "w32", { caps: capsOf(drive) })].flat();
  const field = gradedField({ surface: { vertexElevation: vertex }, gridM: 1, fit, lines: { w31: street.line, w32: drive.line }, roads, clip });
  for (let y = 21; y <= 24; y += 0.5) assert.notEqual(field.kindAt([0, y]), "fit", `${y} m along: road past the mapped end`);
  // Past the end only the cell the square end touches carries the road (its
  // far corners half a metre on, where the survey smears the bank 1 m up).
  for (let y = 20; y <= 26; y += 0.5) for (let x = -3; x <= 3; x += 0.5) assert.ok(Math.abs(field.moveAt([x, y])) < MAX_MOVE_M, `the ground at ${x}, ${y} moved ${field.moveAt([x, y])} m`);
  assert.equal(field.kindAt([0, 19.5]), "fit");
});

test("a vehicle ribbon stops at steps or a footway, including where several paths meet", () => {
  const street = way("w50", { highway: "residential" }, [[0, 0], [20, 0]]);
  const steps = way("w51", { highway: "steps" }, [[-10, 0], [0, 0]]);
  const path = way("w52", { highway: "footway" }, [[20, 0], [40, 0]]);
  const fork = way("w53", { highway: "path" }, [[20, 0], [30, 10]]);
  const features = [street, steps, path, fork];
  const { capsOf } = findStructures(features);
  const paved = ribbonParts(street.line, 8, street.source_key, { caps: capsOf(street) }).flat();
  for (const x of [-3, 23]) assert.ok(!pointInMultiPolygon([x, 0], paved), `vehicle pavement extends to ${x}`);
  assert.deepEqual(capsOf(path), [true, false]);
  const crossing = way("w54", { highway: "service" }, [[20, -20], [20, 0], [20, 20]]);
  assert.deepEqual(findStructures([...features, crossing]).capsOf(street), [false, true]);
});

// The map can say a dead end ends round: a node tagged highway=turning_circle
// or turning_loop at the end (a real place, 2026-12-04: two such ends cut
// square at their node). Such an end keeps its round cap, unless a
// structure meets it there; another point at a dead end (a gate) does not.
test("a dead end the map marks as a turning circle or loop stays round", () => {
  const point = (key, tags, at) => ({ source_key: key, tags, point: at, line: null, area: null });
  const street = way("w41", { highway: "residential" }, [[-30, 0], [0, 0], [30, 0], [60, 0], [70, 0]]);
  const circled = way("w42", { highway: "service" }, [[0, 0], [0, 20]]);
  const looped = way("w43", { highway: "residential" }, [[30, 0], [30, -25]]);
  const gated = way("w44", { highway: "service" }, [[60, 0], [60, 15]]);
  const bridge = way("w45", { highway: "service", bridge: "yes", layer: "1" }, [[-30, 0], [-30, 40]]);
  const { capsOf } = findStructures([
    street, circled, looped, gated, bridge,
    point("n1", { highway: "turning_circle" }, [0, 20]),
    point("n2", { highway: "turning_loop" }, [30, -25]),
    point("n3", { barrier: "gate" }, [60, 15]),
    point("n4", { highway: "turning_circle" }, [-30, 0]),
  ]);
  assert.deepEqual(capsOf(circled), [true, true], "a turning circle at the dead end: round");
  assert.deepEqual(capsOf(looped), [true, true], "a turning loop at the dead end: round");
  assert.deepEqual(capsOf(gated), [true, false], "a gate at the dead end: square");
  assert.deepEqual(capsOf(street), [false, false], "a turning circle on a structure's node: square, as at every structure end; the plain dead end square");
});

// A ribbon's bends and ends follow the true offset curve (geometry.mjs
// ribbonParts): on the outer side of a bend and round an end, every point
// of the circle of half the width, 1 cm in, is covered, and every vertex
// there lies on that circle within 1 cm. A fixed 12-gon at each vertex fell
// short by up to r (1 − cos 15°), 13.6 cm on an 8 m road.
test("a ribbon's bends and ends lie on the circle of half its width, within a centimetre", () => {
  let checked = 0;
  for (const width of [3, 6, 8, 12]) {
    const r = width / 2;
    for (const degrees of [3, 10, 25, 50, 90, 140, -7, -35, -120]) {
      const turn = (degrees * Math.PI) / 180;
      const V = [20, 5];
      const line = [[0, 5], V, [V[0] + 20 * Math.cos(turn), V[1] + 20 * Math.sin(turn)]];
      const parts = ribbonParts(line, width);
      const inside = (p) => parts.some((part) => pointInMultiPolygon(p, part));
      // The outer side's arc: from the incoming normal to the outgoing one, away from the turn.
      const start = turn > 0 ? -Math.PI / 2 : Math.PI / 2;
      // ... and the end cap at the line's start: from its left normal round the back.
      for (const [centre, from, sweep] of [[V, start, turn], [line[0], Math.PI / 2, Math.PI]]) {
        for (let k = 0; k <= 200; k += 1) {
          const a = from + (sweep * k) / 200;
          const p = [centre[0] + (r - 0.01) * Math.cos(a), centre[1] + (r - 0.01) * Math.sin(a)];
          assert.ok(inside(p), `width ${width}, turn ${degrees}°: a dent at ${p.map((v) => v.toFixed(3))}`);
          checked += 1;
        }
        for (const part of parts) {
          for (const p of part[0][0]) {
            const d = Math.hypot(p[0] - centre[0], p[1] - centre[1]);
            const a = Math.atan2(p[1] - centre[1], p[0] - centre[0]) - from;
            const within = ((sweep > 0 ? a : -a) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI) <= Math.abs(sweep) + 1e-9;
            if (d > r / 2 && d < r + 0.5 && within) assert.ok(d >= r - 0.01 && d <= r + 1e-9, `width ${width}, turn ${degrees}°: a vertex ${d - r} m off the circle`);
          }
        }
      }
    }
  }
  assert.ok(checked > 7000);
});

// A bend whose outer arc is under a millimetre draws no sector (its gap is
// finer than the partition's millimetre); one of a few millimetres does.
test("a ribbon draws no sector for a bend whose arc is under a millimetre", () => {
  const parts = (turn) => ribbonParts([[0, 0], [20, 0], [20 + 20 * Math.cos(turn), 20 * Math.sin(turn)]], 6).length;
  const plain = 2 + 2; // two rectangles, two caps
  for (const turn of [1e-9, 1e-7, 1e-5, -1e-5, 0.0003]) assert.equal(parts(turn), plain, `${turn}`);
  for (const turn of [0.001, -0.001, 0.01]) assert.equal(parts(turn), plain + 1, `${turn}`);
});

test("a walkway alone does not carry a vehicle ribbon past the kerb", () => {
  const street = way("w80", { highway: "residential" }, [[1, 0], [11, 0]]);
  const walk = way("w81", { highway: "footway" }, [[1, 0], [-3, 0]]);
  const steps = way("w82", { highway: "steps" }, [[11, 0], [13, 0]]);
  const cross = way("w83", { highway: "footway" }, [[1, 0], [1, 4]]);
  const { capsOf } = findStructures([street, walk, steps, cross]);
  assert.deepEqual(capsOf(street), [false, false]);
  assert.deepEqual(capsOf(walk), [true, false]);
  const lane = way("w84", { highway: "service" }, [[11, 0], [11, 3]]);
  assert.deepEqual(findStructures([street, walk, steps, cross, lane]).capsOf(street), [false, true]);
});
