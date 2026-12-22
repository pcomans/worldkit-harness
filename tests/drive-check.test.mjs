// The drive check (docs/DRIVE-CHECK.md) on drawn surfaces made up here:
// each criterion at and just past its limit, and each failing case failing
// for its own reason only.

import assert from "node:assert/strict";
import test from "node:test";

import { SEE_THROUGH_SAMPLE_M, groundOverSlabs, judgeRoute, surfaceIndex } from "../pipeline/lib/drive-check.mjs";
import { limitsFor } from "../pipeline/lib/road-limits.mjs";

// Plan (east, north) to world [x, y, z].
const W = (e, n, h) => [e, h, -n];
// Ground: a 1 m grid over [x0, x1] × [n0, n1], height fn(east, north); key its palette key.
function ground(fn, [x0, x1] = [-60, 160], [n0, n1] = [-12, 12], key = "terrain") {
  const out = [];
  for (let e = x0; e < x1; e += 1) for (let n = n0; n < n1; n += 1) {
    const [a, b, c, d] = [[e, n], [e + 1, n], [e + 1, n + 1], [e, n + 1]].map(([x, y]) => W(x, y, fn(x, y)));
    out.push(up({ kind: "ground", key, points: [a, b, c] }), up({ kind: "ground", key, points: [a, c, d] }));
  }
  return out;
}
// A slab along a plan line: its top at zAt(s) (s along the line), width w, 1 m thick, mitred.
function slab(line, zAt, w = 6, solid = "s") {
  const pts = [];
  let s = 0;
  for (let k = 1; k < line.length; k += 1) {
    const [a, b] = [line[k - 1], line[k]];
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const ts = [];
    for (let t = k === 1 ? 0 : 0.5; t < l - 1e-6; t += 0.5) ts.push(t);
    ts.push(l);
    for (const t of ts) pts.push({ p: [a[0] + ((b[0] - a[0]) * t) / l, a[1] + ((b[1] - a[1]) * t) / l], s: s + t, k });
    s += l;
  }
  const dirAt = (i) => { const [a, b] = [pts[Math.max(0, i - 1)].p, pts[Math.min(pts.length - 1, i + 1)].p]; const l = Math.hypot(b[0] - a[0], b[1] - a[1]); return [(b[0] - a[0]) / l, (b[1] - a[1]) / l]; };
  const rows = pts.map((q, i) => { const d = dirAt(i); const n = [-d[1], d[0]]; const z = zAt(q.s); return { l: W(q.p[0] + (n[0] * w) / 2, q.p[1] + (n[1] * w) / 2, z), r: W(q.p[0] - (n[0] * w) / 2, q.p[1] - (n[1] * w) / 2, z), z }; });
  const out = [];
  for (let i = 1; i < rows.length; i += 1) {
    const [a, b] = [rows[i - 1], rows[i]];
    out.push(up({ kind: "deck", solid, points: [a.l, a.r, b.r] }), up({ kind: "deck", solid, points: [a.l, b.r, b.l] }));
    const low = (q) => [q[0], q[1] - 1, q[2]];
    out.push(down({ kind: "deck", solid, points: [low(a.l), low(a.r), low(b.r)] }), down({ kind: "deck", solid, points: [low(a.l), low(b.r), low(b.l)] }));
  }
  return out;
}
const ny = ([a, b, c]) => (b[2] - a[2]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[2] - a[2]);
const up = (t) => (ny(t.points) >= 0 ? t : { ...t, points: [t.points[0], t.points[2], t.points[1]] });
const down = (t) => (ny(t.points) <= 0 ? t : { ...t, points: [t.points[0], t.points[2], t.points[1]] });

const road = (line, key = "w1") => ({ key, highway: "residential", deck: false, width_m: 6, line });
const deck = (line, key = "w2") => ({ key, highway: "residential", deck: true, width_m: 6, line });
const judge = (tris, segments, extra = {}) => judgeRoute(surfaceIndex(tris), { id: "r", segments, start: {}, end: {}, crossings: [], ...extra }, extra.options ?? {});
const faults = (r) => [...new Set(r.failures.filter((f) => !f.flag).map((f) => f.criterion))].sort();
const straight = (lim = 0) => [road([[-40, 0], [0, 0]]), deck([[0, 0], [100, 0]]), road([[100, 0], [140 + lim, 0]])];

test("the limits come from the stated standards: a ramp 7 %, a crest K of 19 ft at 30 mph, a 231 ft radius, clearance 16 ft over a freeway", () => {
  const ramp = limitsFor("motorway_link");
  assert.deepEqual([ramp.grade, ramp.speed_mph], [0.07, 30]);
  assert.ok(Math.abs(ramp.curve - 1 / (100 * 19 * 0.3048)) < 1e-12);
  assert.ok(Math.abs(ramp.turn - 1 / (231 * 0.3048)) < 1e-12);
  assert.ok(Math.abs(limitsFor("motorway").clearance_m - 4.8768) < 1e-9);
  assert.ok(Math.abs(limitsFor("residential").clearance_m - 4.2672) < 1e-9);
  // A place's override, with its reason.
  const steep = limitsFor("residential", { residential: { grade: 0.25, reason: "steep city" } });
  assert.equal(steep.grade, 0.25);
  assert.match(steep.source, /the place overrides it: steep city/u);
});

test("a smooth ramp passes; its comfort number is reported", () => {
  const flat = ground(() => 0);
  const r = judge([...flat, ...slab([[0, 0], [100, 0]], (s) => Math.sin((Math.PI * s) / 100) ** 2)], straight());
  assert.deepEqual(faults(r), [], JSON.stringify(r.failures));
  assert.ok(r.comfort.peak_ms2 > 0 && r.comfort.peak_ms2 < 0.3, JSON.stringify(r.comfort));
});

test("a 5 m drop at a deck's end fails for steps only", () => {
  const tris = [...ground((e) => (e <= 0 ? 5 : 0)), ...slab([[0, 0], [50, 0]], () => 5)];
  const r = judge(tris, [road([[-40, 0], [0, 0]]), deck([[0, 0], [50, 0]]), road([[50, 0], [90, 0]], "w3")]);
  assert.deepEqual(faults(r), ["steps"]);
  const step = r.failures.find((f) => f.criterion === "steps");
  assert.ok(Math.abs(step.value - 5) < 0.01 && Math.abs(step.s - 90) < 0.5, JSON.stringify(step));
});

test("a fold (the grade changing at once, within the grade limit) fails for smoothness only", () => {
  const z = (s) => (s < 20 ? 0 : s < 40 ? 0.1 * (s - 20) : 2);
  const tris = [...ground((e) => (e >= 60 ? 2 : 0)), ...slab([[0, 0], [60, 0]], z)];
  const r = judge(tris, [road([[-40, 0], [0, 0]]), deck([[0, 0], [60, 0]]), road([[60, 0], [100, 0]], "w3")]);
  assert.deepEqual(faults(r), ["smoothness"]);
  assert.ok(r.comfort.peak_ms2 > 0.3);
});

test("a deck ending over the ground with nothing beyond fails for dangling only; at the place's edge or a declared end it does not", () => {
  const tris = [...ground((e) => (e <= 0 ? 5 : 0)), ...slab([[0, 0], [40, 0]], () => 5)];
  const segs = [road([[-40, 0], [0, 0]]), deck([[0, 0], [40, 0]])];
  assert.deepEqual(faults(judge(tris, segs)), ["dangling"]);
  assert.deepEqual(faults(judge(tris, segs, { end: { declared: "a tunnel's mouth" } })), []);
  // At any height: on the ground too, nothing drivable beyond is a dead end.
  const at = (h) => judge([...ground((e) => (e <= 0 ? h : 0)), ...slab([[0, 0], [40, 0]], () => h)], segs);
  assert.match(at(0.6).failures[0].text, /stands 0\.6 m over the ground with nothing beyond it/u);
  assert.match(at(0).failures[0].text, /ends with nothing drivable beyond it \(the ground 0 m under its top\)/u);
  // Ending against a wall of ground, no road beyond.
  const wall = judge([...ground((e) => (e <= 0 ? 5 : e > 40 ? 9 : 0)), ...slab([[0, 0], [40, 0]], () => 5)], segs);
  assert.deepEqual(faults(wall), ["dangling"]);
});

test("a zigzag in plan fails for plan only; a gentle curve passes", () => {
  const zig = [[0, 0], [5, 0.5], [10, -0.5], [15, 0.5], [20, -0.5], [25, 0.5], [30, -0.5], [35, 0.5], [40, 0]];
  const tris = [...ground(() => 0), ...slab(zig, () => 0)];
  const r = judge(tris, [road([[-40, 0], [0, 0]]), deck(zig), road([[40, 0], [80, 0]], "w3")]);
  assert.deepEqual(faults(r), ["plan"]);
  // An arc of 100 m radius (residential: at least 144 ft, 43.9 m): passes; of 30 m: fails.
  const arc = (R) => Array.from({ length: 31 }, (_, k) => [R * Math.sin(k / R), R - R * Math.cos(k / R)]);
  const curve = (R) => faults(judge([...ground(() => 0, [-60, 120], [-40, 40]), ...slab(arc(R), () => 0)], [road([[-40, 0], [0, 0]]), deck(arc(R))], { end: { declared: "test" } }));
  assert.deepEqual([curve(100), curve(30)], [[], ["plan"]]);
});

test("plan and width are not read at a sample standing on its slab only by the seam allowance (a hair past its end): no false width", () => {
  // A 2 m footway slab cut obliquely at its end (its end edge from (3.9, -1) to (4.0999, 1)): the sample 4 m along lies 0.05 mm past it.
  const flat = (x0, x1) => [[x0, -1], [x1, -1], [x1, 1], [x0, 1]];
  const quad = ([a, b, c, d]) => [[a, b, c], [a, c, d]].map((t) => ({ kind: "deck", solid: "s", points: t.map(([x, y]) => [x, 0.05, -y]) }));
  const tris = [...Array.from({ length: 7 }, (_, k) => quad(flat(0.5 * k, 0.5 * k + 0.5))).flat(), ...quad([[3.5, -1], [3.9, -1], [4.0999, 1], [3.5, 1]])];
  const r = judgeRoute(surfaceIndex(tris), { id: "r", segments: [{ key: "w2", highway: "footway", deck: true, width_m: 2, line: [[0, 0], [10, 0]] }], start: { declared: "test" }, end: { declared: "test" }, crossings: [] });
  assert.deepEqual(r.failures.filter((f) => f.criterion === "width").map((f) => f.text), [], "deck w2 (a 2 m footway): width read at a sample past its end");
});


test("plan reads the drawn slab's own radius, its edges read exactly (no seam allowance) to EDGE_FIND_M: a true 300 m arc passes whether the route follows the slab's line or the map's 20 m chords; kinks of 2, 5 and 10° fail", () => {
  // A motorway's least radius is 254 m. The slab is drawn on an arc
  // sampled every metre; the map's coarser line cuts it every 20 m, up to
  // 0.17 m off its middle.
  const R = 300;
  const at = (s) => [R * Math.sin(s / R), R - R * Math.cos(s / R)];
  const fine = Array.from({ length: 121 }, (_, k) => at(k));
  const plan = (slabLine, routeLine) => judgeRoute(surfaceIndex([...ground(() => 0, [-60, 180], [-40, 80]), ...slab(slabLine, () => 0, 12)]), { id: "r", segments: [{ key: "w2", highway: "motorway", deck: true, width_m: 12, line: routeLine }], start: { declared: "test" }, end: { declared: "test" }, crossings: [] }).failures.filter((f) => f.criterion === "plan");
  assert.deepEqual(plan(fine, fine).map((f) => f.text), [], "deck w2 on a 300 m arc, its route on the slab's own line: plan");
  assert.deepEqual(plan(fine, Array.from({ length: 7 }, (_, k) => at(20 * k))).map((f) => f.text), [], "deck w2 on a 300 m arc, its route the map's 20 m chords: plan");
  for (const deg of [2, 5, 10]) {
    const t = (deg * Math.PI) / 180;
    const kink = [[0, 0], [60, 0], [60 + 60 * Math.cos(t), 60 * Math.sin(t)]];
    assert.ok(plan(kink, kink).length > 0, `deck w2 kinked ${deg}° at one vertex: plan must fail (a radius under 254 m)`);
  }
});


test("a step between two decks fails for steps only, past STEP_M and the grade's rise", () => {
  const two = (h) => {
    const tris = [...ground((e) => (e <= 0 ? 3 : e >= 60 ? 3 + h : 0)), ...slab([[0, 0], [30, 0]], () => 3, 6, "a"), ...slab([[30, 0], [60, 0]], () => 3 + h, 6, "b")];
    return faults(judge(tris, [road([[-40, 0], [0, 0]]), deck([[0, 0], [30, 0]]), deck([[30, 0], [60, 0]], "w3"), road([[60, 0], [100, 0]], "w4")]));
  };
  // The threshold: STEP_M (0.05) and the grade's rise over a sample (0.15 × 0.25): 0.0875 m.
  assert.deepEqual([two(0.08), two(0.09), two(0.3)], [[], ["steps"], ["steps"]]);
});

test("the drawn ground over a deck's top fails for ground only, past 0.05 m", () => {
  const hump = (h) => (e) => (e > 20 && e < 30 ? h : 0);
  const at = (h) => faults(judge([...ground(hump(h)), ...slab([[0, 0], [100, 0]], () => 0)], straight()));
  assert.deepEqual([at(0.05), at(0.07), at(1)], [[], ["ground"], ["ground"]]);
});

test("grade: on a deck past the class's limit a fault; on the ground, where the survey is as steep, a flag naming the survey", () => {
  const at = (g) => {
    const tris = [...ground((e) => g * e), ...slab([[0, 0], [100, 0]], (s) => g * s)];
    return judge(tris, straight(), { options: { surveyAt: (p) => g * p[0] } });
  };
  assert.deepEqual(faults(at(0.15)), []);
  const steep = at(0.16);
  assert.deepEqual(faults(steep), ["grade"]);
  assert.ok(steep.failures.some((f) => f.criterion === "grade_survey" && f.flag && /the survey's ground there 0\.16/u.test(f.text)));
  // A road drawn steeper than its survey: a fault.
  const drawn = judge([...ground((e) => (e < 0 ? 0.2 * e : 0))], [road([[-40, 0], [0, 0]])], { options: { surveyAt: () => 0 } });
  assert.deepEqual(faults(drawn), ["grade"]);
});

test("a busway: on its deck the transit allowance for short ramps (10 %), on the ground a link road's 7 %", () => {
  const bus = (seg) => ({ ...seg, highway: "busway" });
  const busRoute = () => straight().map(bus);
  const at = (g) => judge([...ground((e) => g * e), ...slab([[0, 0], [100, 0]], (s) => g * s)], busRoute(), { options: { surveyAt: (p) => g * p[0] } });
  assert.deepEqual(faults(at(0.09)), [], "9 % on the deck: within the 10 %");
  const steep = at(0.11);
  assert.deepEqual(faults(steep), ["grade"]);
  assert.ok(steep.failures.some((f) => f.criterion === "grade" && /on a deck .*at most 0\.1, TRANSIT: /u.test(f.text)));
  // On the ground, drawn at 9 % where the survey is flat: past a link road's 7 %; a residential street's 15 % lets it be.
  const drawnAt = (highway) => judge([...ground((e) => (e < 0 ? 0.09 * e : 0))], [{ ...road([[-40, 0], [0, 0]]), highway }], { options: { surveyAt: () => 0 } });
  assert.deepEqual(faults(drawnAt("busway")), ["grade"]);
  assert.match(drawnAt("busway").failures.find((f) => f.criterion === "grade").text, /at most 0\.07, RAMPS: /u);
  assert.deepEqual(faults(drawnAt("residential")), []);
});

test("smoothness at the class's change of grade passes, just past it fails", () => {
  const c0 = limitsFor("residential").curve;
  const at = (c) => {
    const z = (e) => (c / 2) * e * e;
    return faults(judge([...ground(z, [-60, 60]), ...slab([[-25, 0], [25, 0]], (s) => z(s - 25))], [road([[-50, 0], [-25, 0]]), deck([[-25, 0], [25, 0]]), road([[25, 0], [50, 0]], "w3")]));
  };
  assert.deepEqual([at(0.95 * c0), at(1.1 * c0)], [[], ["smoothness"]]);
});

test("clearance over a road crossing beneath: under the class's height a fault, over it none", () => {
  const at = (h) => {
    const g = (e) => (e <= 0 || e >= 50 ? h : 0);
    const tris = [...ground(g), ...ground(() => 0, [24, 27], [-12, 12], "road:vehicle"), ...slab([[0, 0], [50, 0]], () => h)];
    return faults(judge(tris, [road([[-40, 0], [0, 0]]), deck([[0, 0], [50, 0]]), road([[50, 0], [90, 0]], "w3")], { crossings: [{ s: 65, key: "w9", highway: "residential" }] }));
  };
  // A 1 m slab: 4.8 m over the road leaves 3.8 m, 0.47 m short of 4.27 m; 5.4 m leaves 4.4 m.
  assert.deepEqual([at(4), at(4.8), at(5.4)], [["clearance"], ["clearance"], []]);
});

test("a hole in a deck fails for steps; a hole at the place's edge does not", () => {
  const tris = [...ground(() => 0), ...slab([[0, 0], [40, 0]], () => 0), ...slab([[45, 0], [100, 0]], () => 0, 6, "b")];
  assert.deepEqual(faults(judge(tris, straight())), ["steps"]);
  const edge = judge([...ground(() => 0), ...slab([[0, 0], [98, 0]], () => 0)], straight(), { options: { inPlace: (p) => p[0] < 99.5 } });
  assert.deepEqual(faults(edge), []);
});

test("a steep but continuous slab is a grade (and smoothness) failure, never a step", () => {
  const z = (s) => (s < 40 ? 0 : s < 46 ? 0.5 * (s - 40) : 3);
  const tris = [...ground((e) => (e >= 100 ? 3 : 0)), ...slab([[0, 0], [100, 0]], z)];
  const r = judge(tris, [road([[-40, 0], [0, 0]]), deck([[0, 0], [100, 0]]), road([[100, 0], [140, 0]], "w3")]);
  assert.deepEqual(faults(r), ["grade", "smoothness"]);
});

test("a slab drawn wider than its road (a flare) fails for width only", () => {
  // Drawn 9 m wide over a 6 m road: rows of its own width.
  const wide = (w) => slab([[0, 0], [100, 0]], () => 0, w);
  const r = judge([...ground(() => 0), ...wide(9)], straight());
  assert.deepEqual(faults(r), ["width"]);
  assert.deepEqual(faults(judge([...ground(() => 0), ...wide(7.4)], straight())), []);
});

test("the routes: a deck way counts as drawn where a deck's top is under half its line; what continues it heads on within 60°", async () => {
  const { bridgeRoutes } = await import("../pipeline/lib/drive-routes.mjs");
  const f = (key, line, tags) => ({ source_key: key, line, tags });
  const features = [
    f("w1", [[-40, 0], [0, 0]], { highway: "residential" }),
    f("w2", [[0, 0], [100, 0]], { highway: "residential", bridge: "yes" }),
    f("w3", [[100, 0], [140, 0]], { highway: "residential" }),
    // A fork doubling back from the deck's end.
    f("w4", [[100, 0], [60, 5]], { highway: "residential" }),
  ];
  const structures = { ways: new Map([["w2", "bridge"]]) };
  const index = (to) => surfaceIndex([...ground(() => 0), ...slab([[0, 0], [to, 0]], () => 0)]);
  const [b] = bridgeRoutes({ features, structures, index: index(100), inPlace: () => true });
  assert.deepEqual(b.routes.map((r) => r.id), ["w2 from w1 to w3"]);
  // A deck drawn under 55 % of the line: drawn; under 45 %: no bridge.
  assert.equal(bridgeRoutes({ features, structures, index: index(55), inPlace: () => true }).length, 1);
  assert.equal(bridgeRoutes({ features, structures, index: index(45), inPlace: () => true }).length, 0);
  // The other slab a "through" names: a drawn deck way within its half width (3 m: a deck keeps its class's 6 m until PHP-141) of the point, not the route's own.
  const routes = bridgeRoutes({ features, structures, index: index(100), inPlace: () => true });
  assert.deepEqual([routes.deckWaysAt([50, 2.9], "w9"), routes.deckWaysAt([50, 3.1], "w9"), routes.deckWaysAt([50, 0], "w2")], [["w2"], [], []]);
  // A ground road within its own half width (4 m, a two-lane street's 8 m by the lane rule).
  assert.deepEqual([routes.roadsAt([120, 3.9], "w9"), routes.roadsAt([120, 4.1], "w9"), routes.roadsAt([50, 0], "w9")], [["w3"], [], []]);
  // A lower deck's class, for its clearance: read within the deck's own half width (3 m), not a fixed one.
  assert.deepEqual([routes.deckClassAt([50, 2.9], "w9"), routes.deckClassAt([50, 3.1], "w9"), routes.deckClassAt([50, 0], "w2")], ["residential", null, null]);
});

test("a ramp branching off a viaduct from one point: each route stays on its own slab (no false step)", () => {
  const viaduct = [[0, 0], [100, 0]];
  const ramp = [[0, 0], [20, 0.6], [40, 2.5], [60, 6], [80, 11]];
  const tris = [...ground(() => 0, [-60, 160], [-12, 20]), ...slab(viaduct, (s) => 5 + 0.02 * s, 12, "v"), ...slab(ramp, (s) => 5 - 0.04 * s, 6, "r")];
  const emb = (e) => (e <= 0 ? 5 : 0);
  const all = [...ground(emb, [-60, 160], [-12, 20]), ...tris.filter((t) => t.kind === "deck")];
  const on = (line, z) => judge(all, [road([[-40, 0], [0, 0]]), { ...deck(line), width_m: line === viaduct ? 12 : 6 }], { end: { declared: "test" } });
  for (const [line] of [[viaduct], [ramp]]) {
    const r = on(line);
    assert.ok(!r.failures.some((f) => f.criterion === "steps"), JSON.stringify(r.failures.filter((f) => f.criterion === "steps")));
  }
});

test("the readings across the line are taken whatever the approach's length: an approach of 40.3 m finds what one of 40 m does", () => {
  // A route's samples lie SAMPLE_M apart from its start; after an approach of odd length none falls on a 0.5 m grid of the route's distance.
  for (const L of [40, 40.3, 40.1, 39.9]) {
    const flat = ground((e) => (e <= 0 || e >= 60 ? 5 : 0), [-Math.ceil(L) - 20, 160]);
    const segs = [road([[-L, 0], [0, 0]]), deck([[0, 0], [60, 0]]), road([[60, 0], [100, 0]], "w3")];
    // Through (a slab 0.5 m under its top), the clearance to a deck beneath, sideways, plan width.
    assert.deepEqual(faults(judge([...flat, ...slab([[0, 0], [60, 0]], () => 5, 6, "a"), ...slab([[20, 1], [40, 1]], () => 4.5, 6, "c")], segs)), ["through"], `through, approach ${L} m`);
    assert.deepEqual(faults(judge([...flat, ...slab([[0, 0], [60, 0]], () => 5, 6, "a"), ...slab([[20, 1], [40, 1]], () => 3.8, 6, "c")], segs)), ["clearance"], `clearance, approach ${L} m`);
    assert.deepEqual(faults(judge([...flat, ...slab([[0, 0], [30, 0]], () => 5, 6, "a"), ...slab([[30, 0.6], [60, 0.6]], () => 5, 6, "b")], segs)), ["steps"], `sideways, approach ${L} m`);
    assert.deepEqual(faults(judge([...flat, ...slab([[0, 0], [60, 0]], () => 5, 12, "a")], segs)), ["width"], `width, approach ${L} m`);
  }
});

test("two slabs offset sideways at a joint or a tile's cut fail for steps (sideways); slabs running through each other fail for through", () => {
  const flat = ground((e) => (e <= 0 || e >= 60 ? 5 : 0));
  // The second slab 2.5 m to the side (its own way's line, or the same way cut at a tile's side).
  const off = [...flat, ...slab([[0, 0], [30, 0]], () => 5, 6, "a"), ...slab([[30, 2.5], [60, 2.5]], () => 5, 6, "b")];
  const segs = [road([[-40, 0], [0, 0]]), deck([[0, 0], [30, 0]]), deck([[30, 0], [60, 0]], "w4"), road([[60, 0], [100, 0]], "w3")];
  assert.deepEqual(faults(judge(off, segs)), ["steps"]);
  const one = [road([[-40, 0], [0, 0]]), deck([[0, 0], [60, 0]]), road([[60, 0], [100, 0]], "w3")];
  assert.deepEqual(faults(judge(off, one)), ["steps"]);
  // 0.3 m sideways passes, 0.4 m fails.
  const by = (d) => faults(judge([...flat, ...slab([[0, 0], [30, 0]], () => 5, 6, "a"), ...slab([[30, d], [60, d]], () => 5, 6, "b")], one));
  assert.deepEqual([by(0.25), by(0.4)], [[], ["steps"]]);
  // Another deck's slab 0.5 m under this one's top over 20 m, not at a joint: through.
  const through = [...flat, ...slab([[0, 0], [60, 0]], () => 5, 6, "a"), ...slab([[20, 1], [40, 1]], () => 4.5, 6, "c")];
  assert.deepEqual(faults(judge(through, one)), ["through"]);
  // 1.2 m under: clear of its 1 m thickness, not of a deck's clearance beneath it (0.2 m of 4.27 m).
  assert.deepEqual(faults(judge([...flat, ...slab([[0, 0], [60, 0]], () => 5, 6, "a"), ...slab([[20, 1], [40, 1]], () => 3.8, 6, "c")], one)), ["clearance"]);
  // An offset of 0.2 m is through too (two tops 0.2 m apart are two slabs, not one).
  assert.deepEqual(faults(judge([...flat, ...slab([[0, 0], [60, 0]], () => 5, 6, "a"), ...slab([[20, 1], [40, 1]], () => 4.8, 6, "c")], one)), ["through"]);
  // Through two slab widths from a joint with a deck beyond: not exempt.
  const nearJoint = [...flat, ...slab([[0, 0], [30, 0]], () => 5, 6, "a"), ...slab([[30, 0], [60, 0]], () => 5, 6, "b"), ...slab([[8, 1], [17, 1]], () => 4.5, 6, "c")];
  assert.deepEqual(faults(judge(nearJoint, segs)), ["through"]);
});

test("through names the other slab's way from the map: one, several, or none mapped there", () => {
  const flat = ground((e) => (e <= 0 || e >= 60 ? 5 : 0));
  const tris = [...flat, ...slab([[0, 0], [60, 0]], () => 5, 6, "a"), ...slab([[20, 1], [40, 1]], () => 4.5, 6, "c")];
  const one = [road([[-40, 0], [0, 0]]), deck([[0, 0], [60, 0]]), road([[60, 0], [100, 0]], "w3")];
  const through = (ways) => judge(tris, one, { options: { deckWaysAt: (p, key) => (key === "w2" ? ways : []) } }).failures.find((f) => f.criterion === "through");
  assert.match(through(["w9"]).text, /another deck's slab \(of w9\) stands 0\.5 m under this one's top/u);
  assert.deepEqual(through(["w9"]).other_ways, ["w9"]);
  assert.match(through(["w8", "w9"]).text, /\(of one of w8, w9\)/u);
  assert.match(through([]).text, /\(of no deck way the map has here\)/u);
  // No deck way there: the roads there, along which a deck may be carried on.
  const carried = judge(tris, one, { options: { deckWaysAt: () => [], roadsAt: (p, key) => (key === "w2" ? ["w7"] : []) } }).failures.find((f) => f.criterion === "through");
  assert.match(carried.text, /\(of no deck way the map has here; a deck carried on along w7, the road here\)/u);
});

test("every mapped structure way is accounted for: judged, failed as not drawn, or listed as not drawn with the build's reason", async () => {
  const { bridgeRoutes, checkBridges } = await import("../pipeline/lib/drive-routes.mjs");
  const f = (key, line, tags) => ({ source_key: key, line, tags });
  const features = [
    f("w1", [[-40, 0], [0, 0]], { highway: "residential" }),
    f("w2", [[0, 0], [60, 0]], { highway: "residential", bridge: "yes" }),
    f("w3", [[60, 0], [100, 0]], { highway: "residential" }),
  ];
  const structures = { ways: new Map([["w2", "bridge"]]) };
  const run = (tris, opts = {}) => checkBridges(surfaceIndex(tris), bridgeRoutes({ features, structures, index: surfaceIndex(tris), inPlace: () => true, ...opts }));
  const flat = ground(() => 0);
  // Nothing drawn, no reason: a failure, counted.
  const none = run(flat);
  assert.deepEqual([none.summary.bridges, none.summary.failing, none.bridges[0].criteria], [1, 1, ["not_drawn"]]);
  // Drawn under 25 of 60 m: failing, said.
  assert.match(run([...flat, ...slab([[0, 0], [25, 0]], () => 0)]).bridges[0].failures[0].text, /a deck drawn under only 4\d % of its line/u);
  // The build says it draws it: judged, its missing stretch a hole.
  const half = run([...flat, ...slab([[0, 0], [25, 0]], () => 0)], { intended: new Set(["w2"]) });
  assert.ok(half.bridges[0].failures.some((x) => x.criterion === "steps" && /a hole/u.test(x.text)));
  // The build's reason: listed, not failing.
  const why = run(flat, { reasons: new Map([["w2", "highway=construction is drawn as nothing"]]) });
  assert.deepEqual([why.bridges[0].verdict, why.summary.not_drawn, why.summary.failing], ["NOT DRAWN", 1, 0]);
});

test("the measuring chord is half of 3 K: a fold of 1.8 % in grade fails a residential deck, 1.2 % passes; the comfort number is v² times the change of grade", () => {
  const lim = limitsFor("residential");
  assert.ok(Math.abs(lim.window_m - 3 * 12 * 0.3048) < 1e-9);
  const fold = (dg) => {
    const z = (s) => (s < 50 ? 0 : dg * (s - 50));
    return judge([...ground((e) => (e >= 100 ? dg * 50 : 0)), ...slab([[0, 0], [100, 0]], z)], [road([[-40, 0], [0, 0]]), deck([[0, 0], [100, 0]]), { ...road([[100, 0], [140, 0]], "w3") }]);
  };
  // dg / (half the window) against the limit: 0.018 / 5.49 = 1.2 × limit fails; 0.012 / 5.49 = 0.8 × passes.
  assert.ok(faults(fold(0.018)).includes("smoothness"));
  assert.ok(!faults(fold(0.012)).includes("smoothness"));
  // A parabola of 0.002 a metre at 25 mph: 11.18² × 0.002 = 0.25 m/s².
  const z = (e) => 0.001 * e * e;
  const r = judge([...ground(z, [-60, 60]), ...slab([[-25, 0], [25, 0]], (s) => z(s - 25))], [road([[-50, 0], [-25, 0]]), deck([[-25, 0], [25, 0]]), road([[25, 0], [50, 0]], "w3")]);
  assert.ok(Math.abs(r.comfort.peak_ms2 - 11.176 ** 2 * 0.002) < 0.01, JSON.stringify(r.comfort));
});

test("paths have their own limits (not a car's): a footway deck at 10 % fails its 1:12, a residential one passes", () => {
  const at = (highway) => faults(judge([...ground((e) => 0.1 * e), ...slab([[0, 0], [100, 0]], (s) => 0.1 * s)], [{ ...road([[-40, 0], [0, 0]]), highway }, { ...deck([[0, 0], [100, 0]]), highway }, { ...road([[100, 0], [140, 0]], "w3"), highway }], { options: { surveyAt: (p) => 0.1 * p[0] } }));
  assert.deepEqual([at("footway"), at("residential")], [["grade"], []]);
  assert.equal(limitsFor("steps").grade, Infinity);
});

test("what continues a bridge heads on within 60°: a road leaving its end square to it does not", async () => {
  const { bridgeRoutes } = await import("../pipeline/lib/drive-routes.mjs");
  const f = (key, line, tags) => ({ source_key: key, line, tags });
  const features = [f("w1", [[-40, 0], [0, 0]], { highway: "residential" }), f("w2", [[0, 0], [100, 0]], { highway: "residential", bridge: "yes" }), f("w3", [[100, 0], [140, 0]], { highway: "residential" }), f("w5", [[100, 0], [100, 40]], { highway: "residential" })];
  const [b] = bridgeRoutes({ features, structures: { ways: new Map([["w2", "bridge"]]) }, index: surfaceIndex([...ground(() => 0, [-60, 160], [-12, 50]), ...slab([[0, 0], [100, 0]], () => 0)]), inPlace: () => true });
  assert.deepEqual(b.routes.map((r) => r.id), ["w2 from w1 to w3"]);
});

test("clearance says what is nearest below: another deck's slab between the road and this one", () => {
  const g = (e) => (e <= 0 || e >= 50 ? 8 : 0);
  const tris = [...ground(g), ...ground(() => 0, [24, 27], [-12, 12], "road:vehicle"), ...slab([[0, 0], [50, 0]], () => 8, 6, "a"), ...slab([[25, -20], [25, 20]], () => 4, 6, "low")];
  const r = judge(tris, [road([[-40, 0], [0, 0]]), deck([[0, 0], [50, 0]]), road([[50, 0], [90, 0]], "w3")], { crossings: [{ s: 65, key: "w9", highway: "residential" }] });
  const c = r.failures.find((f) => f.criterion === "clearance" && /over w9/u.test(f.text));
  assert.match(c.text, /another deck's slab \(its top 4 m\), over w9 \(residential\) crossing beneath, has 3 m to the slab's underside/u);
});

test("clearance between two decks: another deck's slab under this one, less than its class's clearance below the underside, fails; a deck way's class from the map", () => {
  const flat = ground((e) => (e <= 0 || e >= 60 ? 8 : 0));
  const one = [road([[-40, 0], [0, 0]]), deck([[0, 0], [60, 0]]), road([[60, 0], [100, 0]], "w3")];
  const at = (z, cls) => judge([...flat, ...slab([[0, 0], [60, 0]], () => 8, 6, "a"), ...slab([[30, -20], [30, 20]], () => z, 6, "c")], one, { options: { deckClassAt: () => cls } });
  // Underside 7 m, another deck's top at 4 m: 3 m clear, short of a residential deck's 4.27 m.
  const r = at(4, "residential");
  assert.deepEqual(faults(r), ["clearance"]);
  assert.match(r.failures[0].text, /another deck's slab \(residential\) under it has 3 m to this slab's underside, 1\.27 m less than 4\.27 m/u);
  // 2.5 m clear: enough over a path (2.4 m), not over a motorway (4.88 m).
  assert.deepEqual([faults(at(4.5, "footway")), faults(at(4.5, "motorway"))], [[], ["clearance"]]);
});

test("a structure way crossing the place with no vertex inside is still accounted for", async () => {
  const { bridgeRoutes, checkBridges } = await import("../pipeline/lib/drive-routes.mjs");
  const features = [{ source_key: "w2", line: [[0, 0], [100, 0]], tags: { highway: "residential", bridge: "yes" } }];
  const index = surfaceIndex(ground(() => 0));
  const result = checkBridges(index, bridgeRoutes({ features, structures: { ways: new Map([["w2", "bridge"]]) }, index, inPlace: (p) => p[0] > 40 && p[0] < 60 }));
  assert.deepEqual([result.summary.bridges, result.bridges[0].id], [1, "w2"]);
});

test("through is ranked by the offset of the two tops itself", () => {
  const flat = ground((e) => (e <= 0 || e >= 60 ? 5 : 0));
  const one = [road([[-40, 0], [0, 0]]), deck([[0, 0], [60, 0]]), road([[60, 0], [100, 0]], "w3")];
  const f = judge([...flat, ...slab([[0, 0], [60, 0]], () => 5, 6, "a"), ...slab([[20, 1], [40, 1]], () => 4.7, 6, "c")], one).failures.find((x) => x.criterion === "through");
  assert.ok(Math.abs(f.size_m - 0.3) < 0.01, JSON.stringify(f));
});

test("the plan and sideways readings stop where the slab's width reaches past the place (or a cut-down build's cells)", () => {
  // The place's edge 1 m beside the line from 40 m on: the slab beyond it is not drawn.
  const tris = [...ground(() => 0), ...slab([[0, 0], [40, 0]], () => 0), ...rect2([[40, -3], [100, 1]])];
  const r = judge(tris, straight(), { options: { inPlace: (p) => p[0] < 40 || p[1] < 1 } });
  assert.deepEqual(faults(r), []);
});
// A flat deck patch of top triangles between two corners [x0, y0], [x1, y1].
function rect2([[x0, y0], [x1, y1]]) {
  const a = W(x0, y0, 0), b = W(x1, y0, 0), c = W(x1, y1, 0), d = W(x0, y1, 0);
  return [up({ kind: "deck", solid: "s", points: [a, b, c] }), up({ kind: "deck", solid: "s", points: [a, c, d] })];
}

// See-through (the owner's review of the island tunnel's mouth): the ground's
// underside is not drawn (back faces culled), so ground standing over a
// slab's top with nothing drawn between shows the world beyond through the
// hill. Read over the whole top, not only along a route's line.
test("see-through: the ground over a slab's top anywhere across it is found, once, with its size; nothing under a roof, under the ground's tolerance or over the ground", () => {
  assert.equal(SEE_THROUGH_SAMPLE_M, 0.5);
  // A cut beside the road: flat at 0 up to 4 m north, the hill at 10 from 5 m on.
  const cut = ground((e, n) => (n <= 4 ? 0 : n >= 5 ? 10 : 10 * (n - 4)), [-10, 50], [-12, 12]);
  // The slab 12 m wide (north -6 to 6), its top at 1: its northern 2 m under the hill.
  const road = slab([[0, 0], [40, 0]], () => 1, 12, "a");
  const found = groundOverSlabs(surfaceIndex([...cut, ...road]));
  assert.equal(found.length, 1, JSON.stringify(found));
  const [f] = found;
  assert.equal(f.solid, "a");
  assert.ok(Math.abs(f.over_m - 9) < 0.01, JSON.stringify(f));
  assert.ok(f.at[1] > 4 && f.at[1] <= 6 + 1e-6 && f.at[0] >= 0 && f.at[0] <= 40, JSON.stringify(f));
  // About 1.9 m by 40 m, read every 0.5 m.
  assert.ok(f.area_m2 > 60 && f.area_m2 < 90, JSON.stringify(f));
  // The same with a roof drawn over the road (its underside at 2, its top at 11 over the hill's 10, 16 m wide): hidden, nothing found.
  const roof = [...slab([[-1, 0], [41, 0]], () => 11, 16, "roof").filter((t) => ny(t.points) > 0), ...slab([[-1, 0], [41, 0]], () => 3, 16, "roof").filter((t) => ny(t.points) < 0)];
  assert.deepEqual(groundOverSlabs(surfaceIndex([...cut, ...road, ...roof])), []);
  // The slab over the ground (a bridge), and the ground 0.04 m over a slab's top (within THROUGH_GROUND_M): nothing.
  assert.deepEqual(groundOverSlabs(surfaceIndex([...cut, ...slab([[0, -3], [40, -3]], () => 5, 6, "b")])), []);
  assert.deepEqual(groundOverSlabs(surfaceIndex([...ground(() => 1.04, [-10, 50], [-12, 12]), ...slab([[0, 0], [40, 0]], () => 1, 6, "c")])), []);
  // Two separate spots on one slab are two.
  const two = ground((e, n) => (n >= 5 && (e < 10 || e > 30) ? 10 : n > 4 && (e < 10 || e > 30) ? 10 * (n - 4) : 0), [-10, 50], [-12, 12]);
  assert.equal(groundOverSlabs(surfaceIndex([...two, ...road])).length, 2);
});

// The review of the see-through check (2026-12-10): a slot narrower than
// two grid steps, under the tolerance of a coarser rule; a deck over the
// hill, above the ground, hides nothing under the hill; where two ground
// layers stand over a point, the highest is read.
test("see-through: a slot about 1 m wide with the ground 1 m over is found; a bridge deck over the hill hides nothing; of two ground layers the highest is read", () => {
  // A ridge 1 m over the slab's top at 5 m north only, falling to the slab's height 1 m either side: over by more than 0.05 m for about 0.95 m across.
  const ridge = ground((e, n) => (n === 5 ? 2 : 0), [-10, 50], [-12, 12]);
  const road = slab([[0, 0], [40, 0]], () => 1, 12, "a");
  const slot = groundOverSlabs(surfaceIndex([...ridge, ...road]));
  assert.equal(slot.length, 1, JSON.stringify(slot));
  assert.ok(Math.abs(slot[0].over_m - 1) < 0.01 && slot[0].at[1] === 5, JSON.stringify(slot));
  // The cut beside the road (the hill at 10 from 5 m north), and a bridge deck over all of it (its underside at 14, over the hill): the slot under the hill is found as without it.
  const cut = ground((e, n) => (n <= 4 ? 0 : n >= 5 ? 10 : 10 * (n - 4)), [-10, 50], [-12, 12]);
  const bridge = slab([[-1, 3], [41, 3]], () => 15, 20, "bridge");
  const under = groundOverSlabs(surfaceIndex([...cut, ...road, ...bridge])).filter((x) => x.solid === "a");
  assert.deepEqual(under, groundOverSlabs(surfaceIndex([...cut, ...road])), JSON.stringify(under));
  assert.equal(under.length, 1);
  // Two ground layers: the ground at 0 under the slab, and a second layer at 5 over its northern 2 m (an overhang): found there, 4 m over.
  const shelf = [];
  for (let e = 0; e < 40; e += 1) for (let n = 4; n < 8; n += 1) {
    const [a, b, c, d] = [[e, n], [e + 1, n], [e + 1, n + 1], [e, n + 1]].map(([x, y]) => W(x, y, 5));
    shelf.push(up({ kind: "ground", key: "terrain", points: [a, b, c] }), up({ kind: "ground", key: "terrain", points: [a, c, d] }));
  }
  const two = groundOverSlabs(surfaceIndex([...ground(() => 0, [-10, 50], [-12, 12]), ...shelf, ...road]));
  assert.equal(two.length, 1, JSON.stringify(two));
  assert.ok(Math.abs(two[0].over_m - 4) < 0.01, JSON.stringify(two));
});

test("a deck way a structure file bears is judged at its roadway's width, along the stretch it bears (Board msg_5882fb32, was PHP-141): the Bay Bridge's 17.7 m levels on 12 m motorway ways", async () => {
  const { bridgeRoutes, checkBridges } = await import("../pipeline/lib/drive-routes.mjs");
  const { borneWidths } = await import("../pipeline/lib/drive-run.mjs");
  const f = (key, line, tags) => ({ source_key: key, line, tags });
  const features = [
    f("w1", [[-40, 0], [0, 0]], { highway: "residential" }),
    f("w2", [[0, 0], [100, 0]], { highway: "residential", bridge: "yes" }),
    f("w3", [[100, 0], [140, 0]], { highway: "residential" }),
  ];
  const structures = { ways: new Map([["w2", "bridge"]]) };
  // w2's class width is 6 m (STRUCTURE_WIDTHS_M); a roadway draws it 12 m wide from 0 to 60, the build 6 m on.
  const tris = [...ground(() => 0, [-60, 160], [-20, 20]), ...slab([[0, 0], [60, 0]], () => 0, 12, "a"), ...slab([[60, 0], [100, 0]], () => 0, 6, "b")];
  // The listing as todo.json structures holds it (one roadway bearing w2 from 0 to 60 m; a file outside the build bears nothing here).
  const listing = [{ id: "bay", roadways: [{ id: "road", width_m: 12, ways: [{ key: "w2", s: [0, 60], plan: "measured" }] }] }, { id: "far", outside_this_build: true }];
  const borne = borneWidths(listing);
  assert.deepEqual([...borne], [["w2", [{ from: 0, to: 60, width_m: 12 }]]]);
  const mapLines = new Map(features.map((x) => [x.source_key, x.line]));
  const run = (opts) => checkBridges(surfaceIndex(tris), bridgeRoutes({ features, structures, index: surfaceIndex(tris), inPlace: () => true, mapLines, ...opts }));
  const widthFails = (r) => r.bridges.flatMap((b) => b.failures).filter((x) => x.criterion === "width");
  // Read at the class's 6 m, the 12 m slab is a width failure; read at the roadway's, none (and the 6 m stretch the build draws still read at 6 m).
  assert.ok(widthFails(run({})).length > 0, "at the class's width the borne slab fails for width");
  assert.deepEqual(widthFails(run({ borne })).map((x) => x.text), []);
  // A roadway drawn 12 m that the listing says is 9 m: a width failure again (the check reads the listing, not the slab).
  assert.ok(widthFails(run({ borne: borneWidths([{ id: "bay", roadways: [{ id: "road", width_m: 9, ways: [{ key: "w2", s: [0, 60] }] }] }]) })).length > 0);
  // The other slab a "through" names and a lower deck's class: within the borne half width (6 m) where it is borne, the class's (3 m) beyond.
  const routes = bridgeRoutes({ features, structures, index: surfaceIndex(tris), inPlace: () => true, borne, mapLines });
  assert.deepEqual([routes.deckWaysAt([30, 5.9], "w9"), routes.deckWaysAt([30, 6.1], "w9"), routes.deckWaysAt([80, 2.9], "w9"), routes.deckWaysAt([80, 3.1], "w9")], [["w2"], [], ["w2"], []]);
  assert.deepEqual([routes.deckClassAt([30, 5.9], "w9"), routes.deckClassAt([80, 3.1], "w9")], ["residential", null]);
  // A listed way with no range, its whole line; a range listed twice for one way, refused (one width a station).
  assert.deepEqual([...borneWidths([{ id: "t", roadways: [{ id: "r", width_m: 17.7, ways: [{ key: "w2", s: [0, 100] }] }] }])], [["w2", [{ from: 0, to: 100, width_m: 17.7 }]]]);
  assert.throws(() => borneWidths([{ id: "t", roadways: [{ id: "r", width_m: 9, ways: [{ key: "w2", s: [0, 60] }] }, { id: "q", width_m: 10, ways: [{ key: "w2", s: [50, 100] }] }] }]), /w2.*borne twice/u);
});

test("a borne way the drive check drives along its drawn stretch only (hidden at its start) reads its ranges on the map's own line, not the cut one", async () => {
  const { bridgeRoutes } = await import("../pipeline/lib/drive-routes.mjs");
  const f = (key, line, tags) => ({ source_key: key, line, tags });
  // w2 on the map from 0 to 100; drawn (and so driven) from 20 (drive-run.mjs drawnStretch cuts its line there).
  const mapLine = [[0, 0], [100, 0]];
  const features = [f("w2", [[20, 0], [100, 0]], { highway: "residential", bridge: "yes" })];
  const structures = { ways: new Map([["w2", "bridge"]]) };
  const tris = [...ground(() => 0, [-60, 160], [-20, 20]), ...slab([[20, 0], [60, 0]], () => 0, 12, "a"), ...slab([[60, 0], [100, 0]], () => 0, 6, "b")];
  const borne = new Map([["w2", [{ from: 0, to: 60, width_m: 12 }]]]);
  const routes = bridgeRoutes({ features, structures, index: surfaceIndex(tris), inPlace: () => true, intended: new Set(["w2"]), borne, mapLines: new Map([["w2", mapLine]]) });
  // At 70 m on the map (50 m along the cut line) the build draws it 6 m wide: 5 m off its line is off it.
  assert.deepEqual([routes.deckWaysAt([30, 5], "w9"), routes.deckWaysAt([70, 5], "w9")], [["w2"], []]);
  // A borne way with no map line given is refused, naming it (never read on the cut line).
  assert.throws(() => bridgeRoutes({ features, structures, index: surfaceIndex(tris), inPlace: () => true, intended: new Set(["w2"]), borne }), /w2.*map line/u);
});

test("a route beginning under another deck follows the continuous level across tile cuts and still reports a real step", () => {
  const line = (a, b) => [[a, 0], [b, 0]];
  const walk = (rise) => judge([
    ...ground(() => 0),
    ...slab(line(0, 40), () => 19, 6, "overhead"),
    ...slab(line(0, 20), () => 10, 6, "first"),
    ...slab(line(20, 60), () => 10, 6, "next"),
    ...slab(line(60, 100), () => 10 + rise, 6, "last"),
  ], [deck(line(0, 100))]).failures.filter(f => f.criterion === "steps");
  assert.deepEqual(walk(0), []);
  assert.ok(walk(0.4).some(f => Math.abs(f.value - 0.4) < 0.001));
});

test("a short portal roof above two continuous levels does not become the starting road", () => {
  const line = (b) => [[0, 0], [b, 0]];
  const result = judge([
    ...ground(() => 0),
    ...slab(line(4), () => 29, 6, "roof"),
    ...slab(line(100), () => 19, 6, "upper"),
    ...slab(line(100), () => 10, 6, "lower"),
  ], [deck(line(100))]);
  assert.deepEqual(result.failures.filter(f => f.criterion === "steps"), []);
});

test("a smooth lower level cannot hide a step on a stacked upper roadway", () => {
  const line = (a, b) => [[a, 0], [b, 0]];
  const result = judge([
    ...ground(() => 0),
    ...slab(line(0, 50), () => 19, 6, "upper-a"),
    ...slab(line(50, 100), () => 19.4, 6, "upper-b"),
    ...slab(line(0, 100), () => 10, 6, "lower"),
  ], [deck(line(0, 100))]);
  assert.ok(result.failures.some(f => f.criterion === "steps" && Math.abs(f.value - 0.4) < 0.001));
  assert.ok(result.failures.some(f => f.flag && f.criterion === "ambiguous_level"));
});

test("width skips a longitudinal cut only when the deck continues in the next tile", () => {
  const line = [[0,0],[50,0]];
  const part = (y, width, height, tile) =>
    slab([[0,y],[50,y]], () => height, width, tile).map(t => ({...t,tile}));
  const first = part(-1,4,5,"18/5/1");
  const widthFails = other => judge([...first,...other], [deck(line)]).failures.some(f => f.criterion === "width");
  assert.equal(widthFails([]),true);
  assert.equal(widthFails(part(2,2,9,"18/5/2")),true);
  assert.equal(widthFails(part(2.1,2,5,"18/5/2")),true);
  assert.equal(widthFails(part(2,2,5,"18/5/2")),false);
});
