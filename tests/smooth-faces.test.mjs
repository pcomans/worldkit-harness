// Steep faces that people lined, found from how smooth the survey's laser hits lie on them (smooth-faces.mjs).
import assert from "node:assert/strict";
import test from "node:test";

import { classify } from "../pipeline/lib/classify.mjs";
import { area, pointInMultiPolygon, rectangle } from "../pipeline/lib/geometry.mjs";
import { findSmoothFaces, rockOrMade } from "../pipeline/lib/smooth-faces.mjs";
import { steepSpots } from "../pipeline/lib/unmapped-walls.mjs";

const RECT = [0, 0, 60, 40];
/** The same numbers on every run, spread as a survey's errors are. */
function errors(metres) {
  let seed = 7;
  const next = () => { seed = (Math.imul(seed, 1103515245) + 12345) >>> 0; return seed / 2 ** 32 || 0.5; };
  return () => metres * Math.sqrt(-2 * Math.log(next())) * Math.cos(2 * Math.PI * next());
}
/** What the laser hit of some ground, about 30 on a square metre: ground(x, y) is its height, or null where nothing came back; stray(x, y) how far a hit lies off it. */
function hitsOf(ground, stray, east) {
  const hits = [], off = errors(1);
  for (let x = -8; x < east + 8; x += 0.18) for (let y = -8; y < 48; y += 0.18) { const z = ground(x, y), by = off(); if (z != null) hits.push(x, y, z + by * stray(x, y)); }
  return Float32Array.from(hits);
}
const find = (ground, stray, { rect = RECT, east = 60, taken = () => false } = {}) => findSmoothFaces({ spots: steepSpots([rect], (x, y) => ground(x, y) ?? 0), hits: hitsOf(ground, stray, east), taken });
const metres2 = ({ faces }) => faces.reduce((sum, f) => sum + area(f.area), 0);
const covers = ({ faces }, p) => faces.some((f) => pointInMultiPolygon(p, f.area));

/** A bank from y = 15 to 23 that climbs 12 m, about 56°. Its hits lie as far off it, straight out, as `cm` says. */
const bank = (x, y) => Math.max(0, Math.min(12, (y - 15) * 1.5));
const straightOut = (cm) => () => (cm / 100) * Math.hypot(1, 1.5);

test("a steep face as smooth as concrete is found, from its foot to its crest", () => {
  const found = find(bank, straightOut(1.8));
  assert.ok(Math.abs(metres2(found) - 60 * 8) < 60 * 1.5, `${metres2(found)} m²`);
  for (const p of [[10, 16.2], [30, 19], [50, 21.8]]) assert.ok(covers(found, p), `${p}`);
  for (const p of [[30, 13], [30, 25]]) assert.ok(!covers(found, p), `${p}`);
  for (const { source_key, tags, line, found: { height_m } } of found.faces) {
    assert.match(source_key, /^r-[1-9]\d*$/u);
    assert.equal(line, null);
    assert.ok(height_m > 8 && height_m < 13, `${height_m} m high`);
    assert.equal(classify({ source_key, tags, line, area: rectangle(0, 0, 1, 1), point: null }).material, "area_concrete");
  }
  assert.equal(new Set(found.faces.map((f) => f.source_key)).size, found.faces.length);
});

test("rock and soil are rougher, and are left as they are", () => {
  const { faces, left } = find(bank, straightOut(4));
  assert.deepEqual(faces, []);
  assert.ok(left.rough > 300, JSON.stringify(left));
});

test("earth that a machine dressed is as smooth, but stands no steeper than one in one", () => {
  const heap = (x, y) => Math.max(0, Math.min(8, y - 15)), { faces, left } = find(heap, () => 0.018 * Math.SQRT2);
  assert.deepEqual(faces, []);
  assert.ok(left["gentle enough for earth"] > 300, JSON.stringify(left));
});

test("on one bank, the lined part alone is found", () => {
  const found = find(bank, (x) => straightOut(x < 30 ? 1.8 : 4.5)());
  assert.ok(covers(found, [15, 19]) && covers(found, [25, 19]));
  assert.ok(!covers(found, [35, 19]) && !covers(found, [50, 19]));
});

test("a worn patch in a lining is lined too, though none is found from so rough a face alone", () => {
  const worn = (x) => x > 25 && x < 33, found = find(bank, (x) => straightOut(worn(x) ? 2.7 : 1.8)());
  for (const y of [16.5, 19, 21.5]) assert.ok(covers(found, [29, y]), `29, ${y}`);
  assert.deepEqual(find(bank, straightOut(2.7)).faces, []);
});

test("no face grows from a smooth band too narrow for one, in a rougher bank", () => {
  const smoothOver = (along, up) => (x, y) => (Math.abs(x - 30) < along && Math.abs(y - 19) < up ? straightOut(1.8)() : straightOut(2.7)());
  assert.deepEqual(find(bank, smoothOver(12, 0.8)).faces, []);
  assert.ok(covers(find(bank, smoothOver(12, 3)), [30, 19]));
});

test("an outline has no teeth", () => {
  const { faces } = find(bank, straightOut(1.8)), length = faces.reduce((sum, f) => sum + f.area.flat().reduce((all, ring) => all + ring.reduce((l, p, k) => l + Math.hypot(p[0] - ring[(k + 1) % ring.length][0], p[1] - ring[(k + 1) % ring.length][1]), 0), 0), 0);
  // Two long sides of 62 m (a spot past the rectangle at each end), and the borders of the squares it is cut at and its ends: 8 m each.
  assert.ok(length < 1.06 * (2 * 62 + 4 * 8), `${length} m`);
});

test("where a face only just reaches into a square it is cut at, it is listed there too", () => {
  // The inner corner of a basin's floor, at each place round one where four squares meet.
  for (let e = 31; e <= 34; e += 0.25) for (let n = 31; n <= 34; n += 0.25) {
    const { faces } = find((x, y) => 1.5 * Math.max(0, Math.min(8, Math.max(x - e, n - y))), straightOut(1.8), { rect: [20, 20, 45, 45] });
    for (const { found } of faces) assert.ok(Object.values(found).every(Number.isFinite), `${e}, ${n}: ${JSON.stringify(found)}`);
  }
});

test("what is listed adds up: a face's area is its outline's, and worn metres it took in are not left", () => {
  const { faces, left } = find(bank, (x) => straightOut(x > 25 && x < 33 ? 2.7 : 1.8)());
  for (const f of faces) assert.ok(Math.abs(f.found.area_m2 - area(f.area)) < 0.01, `${f.found.area_m2} for ${area(f.area)} m²`);
  assert.ok(!("rough" in left), JSON.stringify(left));
});

test("a lined face may bend", () => {
  // A round pit, 9 m across at its floor, its sides at 56°.
  const pit = (x, y) => Math.max(0, Math.min(12, (Math.hypot(x - 30, y - 20) - 9) * 1.5));
  const found = find(pit, straightOut(1.8));
  for (let turn = 0; turn < 12; turn += 1) { const a = (turn * Math.PI) / 6; assert.ok(covers(found, [30 + 13 * Math.cos(a), 20 + 13 * Math.sin(a)]), `at ${turn * 30}°`); }
  assert.ok(!covers(found, [30, 20]));
});

test("smooth ground that is gentle, low or small is no wall", () => {
  const cases = {
    gentle: (x, y) => y * 0.7, // 35°
    low: (x, y) => Math.max(0, Math.min(1.5, (y - 15) * 1.5)),
    small: (x, y) => Math.max(0, Math.min(12, (y - 15) * 1.5)) * Math.max(0, 1 - Math.max(0, Math.abs(x - 30) - 1) / 1.5),
  };
  for (const [what, ground] of Object.entries(cases)) assert.deepEqual(find(ground, () => 0.015).faces.filter(({ area: a }) => pointInMultiPolygon([30, 16], a)), [], what);
});

test("where nothing came back there is no face", () => {
  const found = find((x, y) => (x > 25 && x < 35 ? null : bank(x, y)), straightOut(1.8));
  assert.ok(covers(found, [15, 19]) && covers(found, [45, 19]) && !covers(found, [30, 19]));
});

test("what the map calls rock is rock, and a hand-made piece is what it is", () => {
  const rock = { source_key: "w1", tags: { natural: "bare_rock" }, line: null, point: null, area: rectangle(0, 0, 30, 40) };
  const found = find(bank, straightOut(1.8), { taken: rockOrMade([rock], [rectangle(45, 0, 60, 40)]) });
  assert.ok(!covers(found, [15, 19]) && covers(found, [38, 19]) && !covers(found, [52, 19]));
});

test("no face lies on water the map has: its ground is held flat", () => {
  const pond = { source_key: "w2", tags: { natural: "water" }, line: null, point: null, area: rectangle(0, 0, 30, 40) };
  const found = find(bank, straightOut(1.8), { taken: rockOrMade([pond], []) });
  assert.ok(!covers(found, [15, 19]) && covers(found, [45, 19]));
});

test("two blocks that meet find the same face on both sides of their border", () => {
  const at = (rect) => new Map(find(bank, straightOut(1.8), { rect, east: 110 }).faces.map((f) => [f.source_key, JSON.stringify(f)]));
  const [west, east] = [at([0, 0, 80, 40]), at([20, 0, 110, 40])];
  // The square from x = 32 to 64 lies in both.
  const shared = [...west].filter(([, face]) => JSON.parse(face).area.flat(2).every(([x]) => x > 31 && x < 66));
  assert.equal(shared.length, 1);
  for (const [k, face] of shared) assert.equal(face, east.get(k));
});
