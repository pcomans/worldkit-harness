// Jagged barrier tops (jagged-tops.mjs; docs/SHAPES.md, Barrier tops: how
// a top is found wrong): read from a build's tiles, a wall's or fence's top
// should run smooth along its line, at a steady height over the ground
// smoothed along it, its foot under the ground. Made-up lines, boxes and
// grounds only.

import assert from "node:assert/strict";
import test from "node:test";

import { BARS, END_M, JOIN_M, MIN_LINE_M, PROFILE_M, boxEnds, boxesOfTriangles, causeOf, chainBoxes, groundSurface, jaggedTops, measureTop, nameLines } from "../pipeline/lib/jagged-tops.mjs";

// Ground rising 1 in 10 eastward, smooth; the same with ±0.5 m bumps every 1.7 m.
const slope = (x) => 10 + 0.1 * x;
const noisy = (x) => slope(x) + 0.5 * Math.sin((2 * Math.PI * x) / 1.7);
const along = (f) => (x) => f(x);

// A drawn line along y = 0 from its tops: [[x, top, foot]] -> [[x, 0, top, foot]].
const drawn = (list) => list.map(([x, top, foot]) => [x, 0, top, foot]);
const even = (f, x0, x1, h, below = 0.3) => drawn([[x0, f(x0) + h, f(x0) - below], [x1, f(x1) + h, f(x1) - below]]);
const draped = (f, x0, x1, h) => {
  const out = [];
  for (let x = x0; x <= x1 + 1e-9; x += 0.25) out.push([x, f(x) + h, f(x)]);
  return drawn(out);
};

test("a fence on a smooth slope with an even top: nothing wrong, its numbers small", () => {
  const m = measureTop({ points: even(slope, 0, 40, 1.5) }, along(slope));
  assert.ok(m.bend_m < 0.01, `bend ${m.bend_m}`);
  assert.ok(m.float_m < 0, `float ${m.float_m}`);
  assert.equal(m.length_m, 40);
  assert.deepEqual(jaggedTops([{ barrier_class: "fence", points: even(slope, 0, 40, 1.5) }], along(slope)).failing, []);
});

test("a saw-toothed top (up and down every metre) is caught by its bend", () => {
  const list = [];
  for (let x = 0; x <= 30; x += 1) list.push([x, slope(x) + 1.5 + (x % 2 ? 0.3 : -0.3), slope(x) - 0.3]);
  const m = measureTop({ points: drawn(list) }, along(slope));
  assert.ok(m.bend_m > BARS.bend_m, `bend ${m.bend_m}`);
  const { failing } = jaggedTops([{ barrier_class: "fence", points: drawn(list) }], along(slope));
  assert.equal(failing.length, 1);
  assert.ok(failing[0].why.includes("bend_m"), failing[0].why.join());
  assert.equal(failing[0].at.length, 2);
});

test("one bend where the ground changes grade (a crest) is not a saw: the bar sits above an ordinary grade change", () => {
  const crest = (x) => 10 + 0.125 * Math.min(x, 40 - x);
  const m = measureTop({ points: drawn([[0, crest(0) + 2, crest(0) - 0.3], [20, crest(20) + 2, crest(20) - 0.3], [40, crest(40) + 2, crest(40) - 0.3]]) }, along(crest));
  assert.ok(m.bend_m < BARS.bend_m, `bend ${m.bend_m}`);
});

test("a top that copies a noisy ground (draped) is caught by its bend", () => {
  const m = measureTop({ points: draped(noisy, 0, 40, 2) }, along(noisy));
  assert.ok(m.bend_m > BARS.bend_m, `bend ${m.bend_m}`);
});

test("the same noisy ground under an even top: not bent (what is left of the bumps in the smoothed ground stays well under the bar), its foot under every bump", () => {
  const m = measureTop({ points: even(slope, 0, 40, 2.2, 0.9) }, along(noisy));
  assert.ok(m.bend_m < BARS.bend_m / 4, `bend ${m.bend_m}`);
  assert.ok(m.float_m < 0, `float ${m.float_m}`);
});

test("a foot standing over the ground is floating", () => {
  const m = measureTop({ points: drawn([[0, slope(0) + 2, slope(0) + 0.6], [20, slope(20) + 2, slope(20) + 0.6]]) }, along(slope));
  assert.ok(Math.abs(m.float_m - 0.6) < 1e-6, `float ${m.float_m}`);
  assert.ok(jaggedTops([{ barrier_class: "wall", points: drawn([[0, 12, 10.6], [20, 14, 12.6]]) }], along(slope)).failing[0].why.includes("float_m"));
});

test("the top is read along the line through its corners: a corner is no bend when the top is even", () => {
  const m = measureTop({ points: [[0, 0, 6.5, 4.7], [15, 0, 6.5, 4.7], [15, 15, 6.5, 4.7]] }, () => 5);
  assert.equal(m.length_m, 30);
  assert.ok(m.bend_m < 1e-9, JSON.stringify(m));
});

test("no ground under part of a line: not measured, said so, never a pass", () => {
  const out = jaggedTops([{ barrier_class: "fence", points: even(() => 10, 0, 20, 1.5) }], (x) => (x > 5 && x < 8 ? null : 10));
  assert.equal(out.failing.length, 0);
  assert.equal(out.unmeasured.length, 1);
  assert.match(out.unmeasured[0].why, /no ground/);
  assert.equal(out.measured, 0);
});

test("a step in the ground across the line (a vertical face the survey smears) is read as step_m; a uniform cross slope is not", () => {
  // The ground steps 3 m up northward across y = 0, smeared over ±1.2 m; on a 1 in 5 cross slope.
  const smeared = (x, y) => 10 + 0.2 * y + 3 * Math.max(0, Math.min(1, (y + 1.2) / 2.4));
  const hillside = (x, y) => 10 + 0.2 * y;
  const points = [[0, 0, 13, 10], [30, 0, 13, 10]];
  assert.ok(Math.abs(measureTop({ points }, smeared).step_m - 3) < 0.3, `${measureTop({ points }, smeared).step_m}`);
  assert.ok(measureTop({ points }, hillside).step_m < 0.05);
});

test("causes: a smeared face under the line, else the even top following bumps", () => {
  assert.equal(causeOf({ step_m: 1.2 }), "smeared_face");
  assert.equal(causeOf({ step_m: 0.3 }), "bumps");
  assert.equal(causeOf({ step_m: null }), "bumps");
});

// A box as tile-meshes.mjs barrierBoxes draws it: from a to c (plan e, n, its
// foot's height), `height` tall, `thickness` thick, running half its
// thickness past each end, sides vertical. Its eight corners as [x, y, z] (z = -north).
function box(a, c, height, thickness) {
  const along = [c[0] - a[0], c[2] - a[2], -(c[1] - a[1])];
  const len = Math.hypot(...along);
  const s = (len + thickness) / len;
  const flat = Math.hypot(along[0], along[2]);
  const across = [along[2] / flat, 0, -along[0] / flat];
  const mid = [(a[0] + c[0]) / 2, (a[2] + c[2]) / 2 + height / 2, -(a[1] + c[1]) / 2];
  const out = [];
  for (const i of [-0.5, 0.5]) for (const j of [-0.5, 0.5]) for (const k of [-0.5, 0.5]) out.push([0, 1, 2].map((q) => mid[q] + along[q] * s * i + [0, height, 0][q] * j + across[q] * thickness * k));
  return out;
}

test("a box's ends read back from its corners: the line's points, the top and foot there, the overrun taken off", () => {
  const [p, q] = boxEnds(box([2, 3, 10], [8, 11, 11], 1.6, 0.3));
  const ok = (u, v) => Math.abs(u - v) < 1e-9;
  assert.ok(ok(p[0], 2) && ok(p[1], 3) && ok(q[0], 8) && ok(q[1], 11), JSON.stringify([p, q]));
  assert.ok(ok(p[2], 11.6) && ok(p[3], 10) && ok(q[2], 12.6) && ok(q[3], 11), JSON.stringify([p, q]));
});

test("boxes chained into lines: joined end to end (in any order, either way round), split where three meet", () => {
  const ends = [[[0, 0, 2, 0], [5, 0, 2, 0]], [[10, 0, 2, 0], [5, 0, 2, 0]], [[10, 0, 2, 0], [15, 0, 2, 0]], [[40, 0, 2, 0], [45, 0, 2, 0]]];
  const lines = chainBoxes(ends.map((e) => ({ barrier_class: "fence", ends: e })));
  assert.equal(lines.length, 2);
  const long = lines.find((l) => l.points.length === 4);
  assert.deepEqual(long.points.map((p) => p[0]).sort((a, b) => a - b), [0, 5, 10, 15]);
  // A T: three boxes meeting at one point are three lines.
  const t = chainBoxes([[[0, 0, 2, 0], [5, 0, 2, 0]], [[5, 0, 2, 0], [10, 0, 2, 0]], [[5, 0, 2, 0], [5, 5, 2, 0]]].map((e) => ({ barrier_class: "wall", ends: e })));
  assert.equal(t.length, 3);
  // Different classes never join.
  assert.equal(chainBoxes([{ barrier_class: "wall", ends: [[0, 0, 2, 0], [5, 0, 2, 0]] }, { barrier_class: "fence", ends: [[5, 0, 2, 0], [9, 0, 2, 0]] }]).length, 2);
});

test("lines named by the map way of their class they lie on; one on none is named as such", () => {
  const ways = [{ key: "w7", barrier_class: "fence", line: [[0, 0], [20, 0]] }, { key: "w8", barrier_class: "wall", line: [[0, 0.1], [20, 0.1]] }, { key: "w9", barrier_class: "fence", line: [[0, 30], [20, 30]] }];
  const named = nameLines([{ barrier_class: "fence", points: [[2, 0.05, 2, 0], [9, 0.05, 2, 0]] }, { barrier_class: "fence", points: [[2, 15, 2, 0], [9, 15, 2, 0]] }], ways);
  assert.deepEqual(named.map((l) => l.key), ["w7", null]);
});

test("a failing line carries its profile (the ground, the top and the foot every PROFILE_M) and its drawn points; a passing one neither", () => {
  const list = [];
  for (let x = 0; x <= 10; x += 1) list.push([x, 11.5 + (x % 2 ? 0.5 : 0), 9.5]);
  const out = jaggedTops([{ barrier_class: "fence", points: drawn(list) }, { barrier_class: "fence", points: even(() => 10, 0, 10, 1.5) }], () => 10);
  const [saw] = out.failing;
  assert.equal(saw.profile.length, 10 / PROFILE_M + 1);
  assert.deepEqual(saw.profile[2], [1, 10, 12, 9.5]);
  // and its drawn points, where its top's breaks lie.
  assert.deepEqual(saw.points, drawn(list));
  assert.equal(out.lines.find((l) => l.why.length === 0).profile, undefined);
  assert.equal(out.lines.find((l) => l.why.length === 0).points, undefined);
});

// A box's triangles as a tile stores them: two triangles a face, its
// vertices welded as the writer welds them (tiles3d-write.mjs: on position
// and normal; here the normal's line, either way), so faces of two boxes
// in one plane meeting at a corner share a vertex.
const welded = new WeakMap();
function boxMesh(corners, positions, triangles) {
  // corners in box() order: i (along) bit 2, j (up) bit 1, k (across) bit 0.
  const faces = [[0, 1, 3, 2], [4, 5, 7, 6], [0, 1, 5, 4], [2, 3, 7, 6], [0, 2, 6, 4], [1, 3, 7, 5]];
  for (const f of faces) {
    const [a, b, c] = f.map((k) => corners[k]);
    const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    const l = Math.hypot(...n);
    const nk = n.map((x) => Math.abs(Math.round((x / l) * 1000))).join(",");
    const at = f.map((k) => {
      const key = `${corners[k].map((x) => x.toFixed(6)).join(",")}|${nk}`;
      if (!welded.has(positions)) welded.set(positions, new Map());
      const own = welded.get(positions);
      if (!own.has(key)) {
        own.set(key, positions.length);
        positions.push(corners[k]);
      }
      return own.get(key);
    });
    triangles.push([at[0], at[1], at[2]], [at[0], at[2], at[3]]);
  }
}

test("boxes told apart from a tile's triangles in any order: each box's eight corners and its twelve triangles, by its two long sides", () => {
  const positions = [];
  const triangles = [];
  const a = box([0, 0, 10], [5, 0, 10.5], 1.6, 0.1);
  const b = box([5, 0, 10.5], [9, 3, 10.2], 1.8, 0.1);
  boxMesh(a, positions, triangles);
  boxMesh(b, positions, triangles);
  const shuffled = triangles.map((t, i) => [(i * 7919) % 101, t]).sort((x, y) => x[0] - y[0]).map(([, t]) => t);
  const { boxes, unread } = boxesOfTriangles(positions, shuffled, 0.1);
  assert.equal(unread, 0);
  assert.equal(boxes.length, 2);
  const key = (cs) => cs.map((p) => p.map((v) => v.toFixed(6)).join(",")).sort().join("|");
  assert.deepEqual(boxes.map((x) => key(x.corners)).sort(), [key(a), key(b)].sort());
  assert.deepEqual(boxes.map((x) => x.triangles.length), [12, 12]);
  assert.deepEqual(boxes.flatMap((x) => x.triangles).sort((p, q) => p - q), shuffled.map((_, i) => i));
});

test("two boxes side by side, of the same heights and their facing sides a thickness apart, are two boxes each its own sides, never a box of the facing pair", () => {
  for (const order of [0, 1]) {
    const positions = [];
    const triangles = [];
    const a = box([0, 0, 10], [5, 0, 10], 1.6, 0.1);
    const b = box([0, 0.2, 10], [5, 0.2, 10], 1.6, 0.1);
    for (const c of order ? [b, a] : [a, b]) boxMesh(c, positions, triangles);
    const { boxes, unread } = boxesOfTriangles(positions, triangles, 0.1);
    assert.equal(unread, 0);
    const key = (cs) => cs.map((p) => p.map((v) => v.toFixed(6)).join(",")).sort().join("|");
    assert.deepEqual(boxes.map((x) => key(x.corners)).sort(), [key(a), key(b)].sort());
  }
});

test("boxes chained where their ends meet within a centimetre or two, also across a rounding line (the tiles' 16-bit steps)", () => {
  const lines = chainBoxes([{ barrier_class: "fence", ends: [[0, 0, 2, 0], [5.0099, 3.0099, 2, 0]] }, { barrier_class: "fence", ends: [[5.0101, 3.0101, 2, 0], [9, 3, 2, 0]] }]);
  assert.equal(lines.length, 1);
  assert.equal(lines[0].points.length, 3);
});

test("float is read from END_M in from either end (a line's end on a shore or cut edge reads the ground beyond it); a line under MIN_LINE_M is not judged, and counted", () => {
  const cliff = (x) => (x > 19.8 ? 5 : 10);
  const m = measureTop({ points: drawn([[0, 12, 9.7], [20, 12, 9.7]]) }, along(cliff));
  assert.ok(m.float_m < 0, `float ${m.float_m}`);
  const out = jaggedTops([{ barrier_class: "fence", points: drawn([[0, 12, 9.7], [0.4, 14, 9.7]]) }], () => 10);
  assert.equal(out.failing.length, 0);
  assert.equal(out.short, 1);
  assert.ok(MIN_LINE_M >= 1 && END_M > 0);
});

test("two boxes at a corner whose faces share a welded vertex (a side and the next box's end in one plane) are still two boxes, none unread", () => {
  const positions = [];
  const triangles = [];
  // A east along y = 0; B north from (5, 0.1): B's end face, run half its thickness back, lies in A's north side's plane.
  const a = box([0, 0, 10], [5, 0, 10], 1.6, 0.1);
  const b = box([5, 0.1, 10], [5, 6, 10], 1.6, 0.1);
  boxMesh(a, positions, triangles);
  boxMesh(b, positions, triangles);
  assert.ok(positions.length < 48, "the test's boxes share no welded vertex");
  const { boxes, unread } = boxesOfTriangles(positions, triangles, 0.1);
  assert.equal(unread, 0);
  assert.equal(boxes.length, 2);
});

test("long sides no end joins are unread, never paired with a like side (two lone sides a metre apart): every triangle of theirs counted", () => {
  const positions = [];
  const triangles = [];
  const a = box([0, 0, 10], [5, 0, 10], 1.6, 0.1);
  const b = box([0, 1, 10], [5, 1, 10], 1.6, 0.1);
  // Only each box's k = 0 side (faces [0, 2, 6, 4]).
  for (const c of [a, b]) {
    const base = positions.length;
    for (const k of [0, 2, 6, 4]) positions.push(c[k]);
    triangles.push([base, base + 1, base + 2], [base, base + 2, base + 3]);
  }
  const { boxes, unread } = boxesOfTriangles(positions, triangles, 0.1);
  assert.equal(boxes.length, 0);
  assert.equal(unread, 4);
});

test("the join distance is JOIN_M, 2 cm: ends 1.5 cm apart join, 3 cm apart do not", () => {
  assert.equal(JOIN_M, 0.02);
  const two = (gap) => chainBoxes([{ barrier_class: "fence", ends: [[0, 0, 2, 0], [5, 0, 2, 0]] }, { barrier_class: "fence", ends: [[5 + gap, 0, 2, 0], [9, 0, 2, 0]] }]).length;
  assert.equal(two(0.015), 1);
  assert.equal(two(0.03), 2);
});

test("nothing to measure is refused: no barrier line read", () => {
  assert.throws(() => jaggedTops([], () => 10), /no barrier line read: nothing measured/);
});

test("the failing list is worst first", () => {
  const saw = (h) => drawn([0, 1, 2, 3, 4, 5, 6, 7, 8].map((x) => [x, 12 + (x % 2 ? h : 0), 9.5]));
  const { failing } = jaggedTops([{ key: "small", barrier_class: "fence", points: saw(0.6) }, { key: "big", barrier_class: "fence", points: saw(1.5) }], () => 10);
  assert.deepEqual(failing.map((l) => l.key), ["big", "small"]);
});

test("step_m is the 90th percentile along the line: a face under the last fifth of it reads, a face under a tenth does not dominate", () => {
  const face = (from) => (x, y) => 10 + (x >= from ? 3 * Math.max(0, Math.min(1, (y + 1.2) / 2.4)) : 0);
  const points = [[0, 0, 13, 10], [30, 0, 13, 10]];
  assert.ok(measureTop({ points }, face(24)).step_m > 2.5);
  assert.ok(measureTop({ points }, face(28)).step_m < 0.5);
});

test("the bend is the top's in excess of the ground's own, smoothed along the line: an even top over a round hill that turns by more than the bar passes, the same hill with a saw top does not", () => {
  // A round hill 9 m high over 12 m, turning 0.62 m within a metre: more than the bar.
  const hill = (x) => 10 + 9 * Math.sin((Math.PI * x) / 12);
  assert.ok(Math.abs(hill(5) - 2 * hill(6) + hill(7)) > BARS.bend_m);
  const list = [];
  for (let x = 0; x <= 24; x += 1) list.push([x, hill(x) + 1.5, hill(x) - 0.3]);
  const m = measureTop({ points: drawn(list) }, along(hill));
  assert.ok(m.bend_m < BARS.bend_m, `bend ${m.bend_m}`);
  const saw = list.map(([x, top, foot], k) => [x, top + (k % 2 ? BARS.bend_m : 0), foot]);
  assert.ok(measureTop({ points: drawn(saw) }, along(hill)).bend_m > BARS.bend_m);
});

test("the drawn surface is the ground only: water, and a tile's skirts, are no ground", () => {
  const tri = (kind, skirt, h) => ({ kind, skirt, points: [[0, h, 0], [4, h, 0], [0, h, -4]] });
  const at = groundSurface([tri("water", false, -1), tri("ground", true, 3)]);
  assert.equal(at(1, 1), null);
  assert.equal(groundSurface([tri("ground", false, 3)])(1, 1), 3);
});

test("a short box, its sides little longer than its ends (a 0.3 m segment of a 0.1 m fence), is read by its long sides", () => {
  const positions = [];
  const triangles = [];
  const a = box([0, 0, 10], [0.3, 0, 10], 1.6, 0.1);
  boxMesh(a, positions, triangles);
  const { boxes, unread } = boxesOfTriangles(positions, triangles, 0.1);
  assert.equal(unread, 0);
  assert.equal(boxes.length, 1);
  assert.deepEqual(boxEnds(boxes[0].corners).map((p) => p.map((v) => Math.round(v * 1000) / 1000 + 0)), [[0, 0, 11.6, 10], [0.3, 0, 11.6, 10]]);
});

test("a triangle on two boxes is on neither, counted unread: two boxes end to end sharing one end face", () => {
  const positions = [];
  const triangles = [];
  // A spans x -0.05 to 5.05, B 5.05 to 10.05: one end face between them.
  const a = box([0, 0, 10], [5, 0, 10], 1.6, 0.1);
  const b = box([5.1, 0, 10], [10, 0, 10], 1.6, 0.1);
  boxMesh(a, positions, triangles);
  boxMesh(b, positions, triangles);
  const { boxes, unread } = boxesOfTriangles(positions, triangles, 0.1);
  assert.equal(boxes.length, 2);
  assert.equal(unread, 4);
  assert.deepEqual(boxes.map((x) => x.triangles.length), [10, 10]);
});
