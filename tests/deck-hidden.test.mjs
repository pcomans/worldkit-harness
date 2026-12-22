// A deck way hidden under a higher deck (docs/DECKS.md, A way hidden under
// a deck), on a made-up stacked place in plan metres: an upper deck w1
// (layer 2) from (0, 0) to (100, 0), 12 m wide, its top at 20 m rising 3 %;
// under it ways on lower layers reading its top where it covers them, and
// their own surface where it does not. Each station of a way covered by a
// higher deck (its line within that deck's drawn half width, in a run of
// such stations that reaches no node the two ways share) whose reading lies
// within STACKED_M of that deck's own reading there is "hidden": not
// measured. A way with hidden stations and none measured of its own is not
// drawn, listed with why.

import assert from "node:assert/strict";
import test from "node:test";

import { DECK_GRADE, DECK_THICKNESS_M, STACKED_M, STATION_M, clearanceOf, deckText, deckWays, decksBetween, guessedDecksOverPassages, hiddenUnder, judgeStations, layerOf, lineDigest, planDecks } from "../pipeline/lib/decks.mjs";
import { limitsFor } from "../pipeline/lib/road-limits.mjs";
import { findStructures } from "../pipeline/lib/structures.mjs";

const UPPER = (x) => 20 + 0.03 * x;
const feature = (key, line, tags = {}) => ({ source_key: key, line, tags: { highway: "primary", bridge: "yes", width: "12", ...tags } });
// A way's decks-file entry: a reading every STATION_M along its line, z(s, p) the deck's median there (dense, one level),
// { ground } for ground-class returns only there; keep(s) false drops the station (the record ends).
function entryOf(f, z, keep = () => true) {
  const S = [0];
  for (let k = 1; k < f.line.length; k += 1) S.push(S[k - 1] + Math.hypot(f.line[k][0] - f.line[k - 1][0], f.line[k][1] - f.line[k - 1][1]));
  const at = (s) => {
    let k = 1;
    while (k < f.line.length - 1 && S[k] < s) k += 1;
    const t = (s - S[k - 1]) / (S[k] - S[k - 1]);
    return [f.line[k - 1][0] + t * (f.line[k][0] - f.line[k - 1][0]), f.line[k - 1][1] + t * (f.line[k][1] - f.line[k - 1][1])];
  };
  const rows = [];
  for (let s = 0; s <= S.at(-1) + 1e-9; s += STATION_M) {
    if (!keep(s)) continue;
    const v = z(s, at(s));
    if (v === null) rows.push([s, 0, null, null, null, 0, null]);
    else if (typeof v === "object" && v.deck != null) {
      // Two classes at one station: a deck's top over it (deck class) and a surface under it (ground class, v.n returns, else 400).
      const h = Math.round(v.deck * 1000) / 1000;
      rows.push([s, 400, h, h - 0.05, h + 0.05, v.n ?? 400, Math.round(v.ground * 1000) / 1000]);
    } else if (typeof v === "object") rows.push([s, 0, null, null, null, 400, Math.round(v.ground * 1000) / 1000]);
    else {
      const h = Math.round(v * 1000) / 1000;
      rows.push([s, 400, h, h - 0.05, h + 0.05, 0, null]);
    }
  }
  return { source_key: f.source_key, line_digest: lineDigest(f.line), width_m: Number(f.tags.width), corridor_m: 16, stations: rows, unseen: [], unchecked_sources: [], beyond: [] };
}
// The made-up stacked place: the features, their entries, the plans (no roads, flat ground at 0).
function build(features, readings, { keeps = {}, inPlace = () => true } = {}) {
  const structures = findStructures(features);
  const entries = new Map(features.filter((f) => readings[f.source_key]).map((f) => [f.source_key, entryOf(f, readings[f.source_key], keeps[f.source_key])]));
  const judged = hiddenUnder(features, structures, entries);
  const decks = deckWays(features, structures);
  const plans = planDecks({ decks, entries: judged, flown: "2024-01-01", groundAt: () => 0, surveyAt: () => 0, inPlace }).decks;
  return { entries: judged, decks, plan: (key) => plans.find((p) => p.key === key) };
}
const U = feature("w1", [[0, 0], [100, 0]], { layer: "2" });
const top = (s, p) => UPPER(p[0]);

test("a lower way partly under a higher deck: the stations reading the top are hidden; its own surface beside it measured, drawn; the hidden run, open on one side, not drawn", () => {
  // w2 (layer 1) 4 m off w1's line, from x 0 to 160: under w1 to x 100 (reading its top + 0.1 m), open after it at 8 m under.
  const L = feature("w2", [[0, 4], [160, 4]], { layer: "1" });
  const { entries, plan } = build([U, L], { w1: top, w2: (s, p) => (p[0] <= 100 ? UPPER(p[0]) + 0.1 : UPPER(p[0]) - 8) });
  const hidden = entries.get("w2").hidden;
  assert.equal(hidden.size, 51, "x 0 to 100: every station under w1 reading its top");
  assert.deepEqual(hidden.get(50000), { by: "w1", layers: [1, 2], over_m: UPPER(50) });
  assert.equal(entries.get("w1").hidden, undefined, "the upper deck is not under anything");
  const p = plan("w2");
  assert.equal(p.status, "measured");
  assert.equal(p.measurement.failures.hidden, 51);
  assert.deepEqual(p.measurement.hidden_under, ["w1"]);
  // The hidden stretch takes no reading, and with nothing of its own before it, no height: not drawn, listed.
  assert.ok(p.stations.filter((x) => x.s <= 100).every((x) => x.z == null && x.cut), "no station of the hidden run drawn");
  assert.ok(p.stations.filter((x) => x.s >= 102).every((x) => x.kind === "measured"));
  assert.deepEqual(p.lists.hidden_not_drawn.map((c) => [c.end, c.from_m, c.to_m, c.hidden]), [["start", 0, 100, 51]]);
  assert.match(deckText(p), /stations not trusted: 51 hidden/u);
  // The upper deck itself: measured, untouched.
  assert.equal(plan("w1").status, "measured");
});

test("a lower way under a higher deck along all of it: hidden, not measured: not drawn, listed with why", () => {
  const L = feature("w3", [[0, -3], [100, -3]], { layer: "1" });
  const { plan } = build([U, L], { w1: top, w3: (s, p) => UPPER(p[0]) + 0.05 });
  const p = plan("w3");
  assert.equal(p.status, "not_drawn");
  assert.equal(p.why, "hidden: not measured: at 51 of its 51 stations in the place it lies under the deck w1 on a higher layer (layer 2 over 1) and reads that deck's surface (within STACKED_M, 1 m), and no station of its own is measured: the survey sees only the top");
  assert.equal(p.parts, undefined, "nothing drawn of it");
  assert.match(deckText(p), /^primary w3: not drawn: hidden: not measured/u);
});

test("a lower way crossing under a higher deck: only the stations under it are hidden, joined straight across; never hidden along its whole length", () => {
  // w4 (layer 1) crosses under w1 at x 50, at 14 m (its own surface) but where w1 covers it (|y| ≤ 6) reading w1's top.
  const C = feature("w4", [[50, -40], [50, 40]], { layer: "1" });
  const { entries, plan } = build([U, C], { w1: top, w4: (s, p) => (Math.abs(p[1]) <= 6 ? UPPER(50) : 14) });
  assert.deepEqual([...entries.get("w4").hidden.keys()].map((mm) => mm / 1000), [34, 36, 38, 40, 42, 44, 46]);
  const p = plan("w4");
  assert.equal(p.status, "measured");
  assert.ok(p.stations.filter((x) => x.s >= 34 && x.s <= 46).every((x) => x.kind === "joined" && Math.abs(x.z - 14) < 1e-6));
  assert.equal(p.why, undefined);
});

test("the boundaries: within STACKED_M of the top hidden, past it the way's own surface; its line within the upper's half width hidden, past it not", () => {
  const reading = (dz) => build([U, feature("w2", [[0, 4], [100, 4]], { layer: "1" })], { w1: top, w2: (s, p) => UPPER(p[0]) - dz }).entries.get("w2").hidden?.size ?? 0;
  assert.equal(reading(STACKED_M), 51);
  assert.equal(reading(STACKED_M + 0.01), 0);
  const offset = (y) => build([U, feature("w2", [[0, y], [100, y]], { layer: "1" })], { w1: top, w2: (s, p) => UPPER(p[0]) }).entries.get("w2").hidden?.size ?? 0;
  assert.equal(offset(6), 51, "on the edge of w1's 12 m");
  assert.equal(offset(6.01), 0);
});

test("a way crossing under the deck and running onto it at a node: the run under it hidden, the run reaching the shared node not", () => {
  // w2 (layer 1) crosses under w1 at x 50 (s 34 to 46), then climbs and meets w1 at its end node (100, 0).
  const loop = feature("w2", [[50, -40], [50, 40], [100, 40], [100, 0]], { layer: "1" });
  const z = (s, p) => (Math.abs(p[1]) <= 6 && p[0] < 99 ? UPPER(p[0]) : 12);
  const a = build([U, loop], { w1: top, w2: (s, p) => (p[0] > 99 && p[1] <= 6 ? UPPER(100) : z(s, p)) });
  assert.deepEqual([...a.entries.get("w2").hidden.keys()].map((mm) => mm / 1000), [34, 36, 38, 40, 42, 44, 46]);
  assert.ok(a.plan("w2").stations.filter((x) => x.s >= 34 && x.s <= 46).every((x) => x.z < UPPER(50) - STACKED_M), "nothing under the deck drawn at its top");
  // A second, different case: a ramp starting at w1's end node, turning north and back, crossing under w1 at x 60.
  const back = feature("w2", [[100, 0], [100, 40], [60, 40], [60, -40]], { layer: "1" });
  const b = build([U, back], { w1: top, w2: (s, p) => (p[0] > 99 && p[1] <= 6 ? UPPER(100) : Math.abs(p[1]) <= 6 ? UPPER(p[0]) : 12) });
  assert.deepEqual([...b.entries.get("w2").hidden.keys()].map((mm) => mm / 1000), [114, 116, 118, 120, 122, 124, 126]);
});

test("not hidden: the same layer, a lower layer over it, a way sharing a node with the deck over it, an upper deck with no reading there", () => {
  const same = build([U, feature("w2", [[0, 4], [100, 4]], { layer: "2" })], { w1: top, w2: top });
  assert.equal(same.entries.get("w2").hidden, undefined);
  // The lower one of the two is w1 here: w2 (layer 3) over it reads its own top; w1 (layer 2) under w2 reads... w2's top: hidden.
  const over = build([U, feature("w2", [[0, 4], [100, 4]], { layer: "3" })], { w1: top, w2: top });
  assert.equal(over.entries.get("w2").hidden, undefined);
  assert.equal(over.entries.get("w1").hidden.size, 51);
  // A ramp (layer 1) running onto w1's start node, reading w1's height there: it meets the deck, it is not under it.
  const ramp = build([U, feature("w2", [[-30, 4], [0, 0]], { layer: "1" })], { w1: top, w2: () => UPPER(0) });
  assert.equal(ramp.entries.get("w2").hidden, undefined);
  // The upper deck not measured (no entry): nothing to compare, the lower reading stands.
  const unread = build([U, feature("w2", [[0, 4], [100, 4]], { layer: "1" })], { w2: top });
  assert.equal(unread.entries.get("w2").hidden, undefined);
  assert.equal(unread.plan("w2").status, "measured");
});

test("a station reading the deck's top that the survey classes as ground is hidden: under a deck-class top, and under a top the survey classes as ground too", () => {
  // w2 (layer 1) 4 m off w1's line: ground-class returns only, at w1's top + 0.1 m, all along (from both its ends).
  const L = feature("w2", [[0, 4], [100, 4]], { layer: "1" });
  const onTop = (s, p) => ({ ground: UPPER(p[0]) + 0.1 });
  const a = build([U, L], { w1: top, w2: onTop });
  assert.equal(a.entries.get("w2").hidden?.size, 51, "every station reads w1's top");
  assert.equal(a.plan("w2").status, "not_drawn", "not the road measured on the ground at the deck's top");
  assert.match(a.plan("w2").why, /^hidden: not measured: at 51 of its 51 stations/u);
  // w1's own top classed as ground too (no deck return): the same surface, hidden.
  const b = build([U, L], { w1: (s, p) => ({ ground: UPPER(p[0]) }), w2: onTop });
  assert.equal(b.entries.get("w2").hidden?.size, 51);
  assert.equal(b.plan("w2").status, "not_drawn");
  // A second, different case: a way crossing under w1, on the ground either side (8 m under the top), ground-class at w1's top where w1 covers it.
  const X = feature("w4", [[50, -40], [50, 40]], { layer: "1" });
  const c = build([U, X], { w1: (s, p) => (p[0] > 40 && p[0] < 60 ? { ground: UPPER(p[0]) } : UPPER(p[0])), w4: (s, p) => ({ ground: Math.abs(p[1]) <= 6 ? UPPER(50) : UPPER(50) - 8 }) });
  assert.deepEqual([...c.entries.get("w4").hidden.keys()].map((mm) => mm / 1000), [34, 36, 38, 40, 42, 44, 46]);
  // Not hidden: its own surface more than STACKED_M under a top the survey classes as ground.
  const own = build([U, L], { w1: (s, p) => ({ ground: UPPER(p[0]) }), w2: (s, p) => ({ ground: UPPER(p[0]) - STACKED_M - 0.01 }) });
  assert.equal(own.entries.get("w2").hidden, undefined);
});

test("the deck over it has no reading at a station's foot (its record ends, or no return): compared with its reading nearest within STACKED_M / DECK_GRADE along it; hidden at the top, its own surface below kept", () => {
  // The upper deck's record ends at s 58 (the place's edge for it); w2 (layer 1, 3 m off w1's line) reads the top all along, to x 60 in the place.
  const L = feature("w2", [[0, 3], [100, 3]], { layer: "1" });
  const c = build([U, L], { w1: top, w2: top }, { keeps: { w1: (s) => s <= 58, w2: (s) => s <= 60 }, inPlace: (p) => p[0] <= 60.5 });
  assert.deepEqual(c.entries.get("w2").hidden.get(60000), { by: "w1", layers: [1, 2], over_m: UPPER(58), read_at_m: 58 });
  assert.equal(c.plan("w2").status, "not_drawn");
  assert.match(c.plan("w2").why, /^hidden: not measured: at 31 of its 31 stations in the place .*, 1 of them where that deck has no reading at its foot, against its reading nearest within 6\.667 m/u);
  // A second case: w1 with no return at all from x 95 (a row with no returns): w2's stations there hidden too.
  const d = build([U, L], { w1: (s, p) => (p[0] >= 95 ? null : UPPER(p[0])), w2: top });
  assert.deepEqual([...d.entries.get("w2").hidden.entries()].filter(([, h]) => h.read_at_m != null).map(([mm, h]) => [mm / 1000, h.read_at_m]), [[96, 94], [98, 94], [100, 94]]);
  // Its own surface seen through a hole in the deck's record (8 m under the top) stays its own.
  const hole = build([U, L], { w1: (s, p) => (Math.abs(p[0] - 50) < 1 ? null : UPPER(p[0])), w2: (s, p) => (Math.abs(p[0] - 50) < 1 ? UPPER(50) - 8 : UPPER(p[0])) });
  assert.equal(hole.entries.get("w2").hidden.has(50000), false);
  assert.equal(hole.entries.get("w2").hidden.size, 50);
  // R1 (the review's): w1 rising 3 %, its record ending at s 40; w2 reads its top to x 100. Within STACKED_M / DECK_GRADE
  // (6.667 m) of w1's last reading its stations are hidden, compared; past that nothing is compared, but the top it reads
  // there is out of its reach from where it lies under w1 (its clearance and w1's thickness under the top at x 46, its
  // grade on a deck since): hidden too, out of reach.
  const r1 = build([U, L], { w1: top, w2: top }, { keeps: { w1: (s) => s <= 40 } });
  const r1Marks = [...r1.entries.get("w2").hidden];
  assert.deepEqual(r1Marks.filter(([mm, h]) => mm > 40000 && !h.reach).map(([mm]) => mm / 1000), [42, 44, 46]);
  assert.equal(r1Marks.filter(([, h]) => !h.reach).length, 24, "x 0 to 46 compared with w1's reading");
  assert.deepEqual(r1Marks.filter(([, h]) => h.reach).map(([mm, h]) => [mm / 1000, h.reach.from_m]), Array.from({ length: 27 }, (_, k) => [48 + 2 * k, 46]), "x 48 to 100 out of reach from x 46");
  assert.equal(STACKED_M / DECK_GRADE, 6.666666666666667);
  // Not hidden where it is not covered: past w1's drawn half width.
  assert.equal(build([U, feature("w2", [[0, 6.01], [100, 6.01]], { layer: "1" })], { w1: top, w2: top }, { keeps: { w1: (s) => s <= 58 } }).entries.get("w2").hidden?.has(80000) ?? false, false);
});

test("two parallel decks side by side on different layers at one height: neither hidden; where their slabs overlap at one height, one surface (the survey reads one height, whatever the layers)", () => {
  // 13 m apart: their 12 m slabs do not meet.
  const apart = build([feature("w5", [[0, 200], [100, 200]], { layer: "1" }), feature("w6", [[0, 213], [100, 213]], { layer: "2" })], { w5: () => 15, w6: () => 15 });
  assert.equal(apart.entries.get("w5").hidden, undefined);
  assert.deepEqual([apart.plan("w5").status, apart.plan("w6").status], ["measured", "measured"]);
  // 8 m apart: the slabs overlap by 4 m; w5's line lies outside w6's half width: not hidden; read 0.2 m apart: one surface.
  const close = build([feature("w5", [[0, 200], [100, 200]], { layer: "1" }), feature("w6", [[0, 208], [100, 208]], { layer: "2" })], { w5: () => 15, w6: () => 15.2 });
  assert.equal(close.entries.get("w5").hidden, undefined);
  assert.deepEqual([close.plan("w5").lists.overlaps.map((o) => o.key), close.plan("w6").lists.overlaps.map((o) => o.key)], [["w6"], ["w5"]]);
});

test("a ramp on a lower layer leaving a deck at a shared node, both read at one height near the split: one surface where their slabs overlap", () => {
  // w7 (layer 1) leaves w1 (layer 2) at its node (60, 0), turning away 10°, read at w1's height.
  const away = [60 + 60 * Math.cos(Math.PI / 18), -60 * Math.sin(Math.PI / 18)];
  const U2 = feature("w1", [[0, 0], [60, 0], [100, 0]], { layer: "2" });
  const g = build([U2, feature("w7", [[60, 0], away], { layer: "1" })], { w1: top, w7: (s, p) => UPPER(p[0]) });
  assert.equal(g.entries.get("w7").hidden, undefined, "it runs onto the deck at the node: not under it");
  assert.deepEqual([g.plan("w1").lists.overlaps.map((o) => o.key), g.plan("w7").lists.overlaps.map((o) => o.key)], [["w7"], ["w1"]]);
});

test("a hidden way between two decks is refused as a deck (a hidden station is no trusted deck station); a hidden way over a passage is no conflict", () => {
  const L = feature("w7", [[0, 4], [40, 4]], { layer: "1", bridge: undefined });
  const ends = [feature("w8", [[-30, 4], [0, 4]], { layer: "1" }), feature("w9", [[40, 4], [70, 4]], { layer: "1" })];
  const features = [U, L, ...ends];
  const structures = findStructures(features);
  const entries = new Map([["w1", entryOf(U, top)], ["w7", entryOf(L, (s, p) => UPPER(p[0]))], ["w8", entryOf(ends[0], (s, p) => UPPER(Math.max(0, p[0])))], ["w9", entryOf(ends[1], (s, p) => UPPER(Math.min(100, p[0])))]]);
  const judged = hiddenUnder(features, structures, entries);
  const deck = (f) => ({ key: f.source_key, feature: f, width_m: 12 });
  const stretch = { ways: [deck(L)], decks: [["w8", "end"], ["w9", "start"]], ends: [[{ key: "w8", end: "end", deck: deck(ends[0]) }], [{ key: "w9", end: "start", deck: deck(ends[1]) }]] };
  const between = decksBetween([stretch], judged, { surveyAt: () => 0, flown: "2024-01-01" });
  assert.equal(between.decks.size, 0);
  assert.match(between.not[0].why, /^w7: 21 of its 21 stations not a trusted deck station \(hidden at 0 m, hidden at 2 m/u);
  // A passage under a hidden way: the way is not drawn for being hidden, not a guess crossing it.
  const H = feature("w3", [[0, -3], [100, -3]], { layer: "1" });
  const f2 = [U, H];
  const e2 = hiddenUnder(f2, findStructures(f2), new Map([["w1", entryOf(U, top)], ["w3", entryOf(H, (s, p) => UPPER(p[0]))]]));
  const over = guessedDecksOverPassages(deckWays(f2, findStructures(f2)), [{ key: "w20", line: [[50, -20], [50, 20]] }], { entries: e2, flown: "2024-01-01" });
  assert.deepEqual(over.conflicts.filter((c) => c.deck === "w3"), []);
});

test("a layer that is not a whole number is refused by name", () => {
  assert.equal(layerOf(feature("w1", [[0, 0], [1, 0]])), 0);
  assert.equal(layerOf(feature("w1", [[0, 0], [1, 0]], { layer: "-1" })), -1);
  assert.throws(() => layerOf(feature("w12", [[0, 0], [1, 0]], { layer: "1;2" })), /w12: its layer tag "1;2" is not a whole number/u);
  assert.throws(() => build([U, feature("w12", [[0, 4], [100, 4]], { layer: "high" })], { w1: top, w12: top }), /w12: its layer tag "high"/u);
});

test("how far a covered run reaches a shared node: its last station 2 m (STATION_M) from the node is the way running onto the deck; 4 m from it, under the deck", () => {
  // w2 (layer 1) runs under w1 along y 3 and meets it at its end node (100, 0), 102 m along w2; its readings stop short of the node (its stretch in the place ends there).
  const W = feature("w2", [[-1, 3], [96, 3], [100, 0]], { layer: "1" });
  const structures = findStructures([U, W]);
  const upTo = (last) => {
    const e = new Map([["w1", entryOf(U, top)], ["w2", entryOf(W, (s, p) => UPPER(Math.max(0, p[0])))]]);
    e.set("w2", { ...e.get("w2"), stations: e.get("w2").stations.filter((r) => r[0] <= last + 1e-9) });
    return hiddenUnder([U, W], structures, e).get("w2").hidden?.size ?? 0;
  };
  assert.equal(upTo(100), 0, "its last station 2 m from the node: running onto the deck");
  assert.equal(upTo(98), 50, "its last station 4 m from the node: under the deck, every station of it hidden");
});

// Out of reach (docs/DECKS.md, A way hidden under a deck: out of reach): a
// way under a deck lies at least its clearance and the deck's thickness
// under the deck's top there; along the way, at x m from such a station,
// its own surface lies at most that much under the top plus its class's
// grade times x. A reading above that bound is not the way's: hidden.
// The made-up ramp w20 (layer 0, a ground road: no bridge tag) runs 4 m off
// w1's line for 50 m (covered: within w1's 6 m half width), then turns away
// from it, 48 m east and 14 m north, to s 100: past s 56 outside w1's drawn
// width, while the survey's deck over it is wider and still read on it.
const RAMP = [[0, 4], [50, 4], [98, 18]];
const xAt = (s) => (s <= 50 ? s : 50 + ((s - 50) * 48) / 50);
const ground = (tags = {}) => feature("w20", RAMP, { layer: "0", bridge: undefined, width: "6", ...tags });
// The reach from the ramp's last covered station (s 56) to s, as the rule takes it.
const reachAt = (f, over, s) => over - (clearanceOf(f.tags) + DECK_THICKNESS_M) + limitsFor(f.tags.highway).deck_grade * (s - 56);

test("out of reach: past its covered run, the stations reading the deck's (wider) top above what the way can reach are hidden; its own surface under the deck's edge, in the ground class, is the road measured on the ground", () => {
  const f = ground();
  // To s 90 the survey reads the deck's top over it; from s 92 the deck's top in the deck class and the ramp's own surface 7 m under it in the ground class.
  const { entries } = build([U, f], { w1: top, w20: (s) => (s <= 90 ? UPPER(xAt(s)) : { deck: UPPER(xAt(s)), ground: UPPER(xAt(s)) - 7 }) });
  const hidden = entries.get("w20").hidden;
  const at = (s) => hidden.get(Math.round(s * 1000));
  const covered = [...hidden.keys()].map((mm) => mm / 1000).filter((s) => !at(s).reach);
  const reached = [...hidden.keys()].map((mm) => mm / 1000).filter((s) => at(s).reach && !at(s).own_ground);
  assert.deepEqual([...hidden.keys()].map((mm) => mm / 1000).filter((s) => at(s).own_ground), [92, 94, 96, 98, 100], "its own surface within reach in the ground class, under the top");
  assert.deepEqual(covered, Array.from({ length: 29 }, (_, k) => 2 * k), "s 0 to 56: covered by w1, reading its top");
  assert.deepEqual(reached, Array.from({ length: 17 }, (_, k) => 58 + 2 * k), "s 58 to 90 read the top, out of the way's reach; s 92 on hold their own surface under it");
  assert.equal(at(90).by, "w1");
  assert.deepEqual(at(90).reach.from_m, 56);
  assert.ok(Math.abs(at(90).reach.bound_m - reachAt(f, UPPER(xAt(56)), 90)) < 0.06, `the bound from s 56: ${at(90).reach.bound_m}`);
  const judged = judgeStations(entries.get("w20"), 100);
  assert.ok(judged.filter((r) => r.s <= 90).every((r) => r.status === "none" && r.why === "hidden"), "nothing to s 90 is the ramp's");
  const own = judged.filter((r) => r.s >= 92);
  assert.deepEqual(own.map((r) => r.status), ["ground", "ground", "ground", "ground", "ground"]);
  assert.ok(own.every((r) => Math.abs(r.z - (UPPER(xAt(r.s)) - 7)) < 1e-3), "its own surface, the ground class's");
});

test("out of reach: the bound itself; a reading the way can reach past its covered run stays its own", () => {
  const f = ground();
  const flat = () => 20;
  const reading = (eps) => (s) => (s <= 56 ? 20 : reachAt(f, 20, s) + eps);
  const below = build([feature("w1", [[0, 0], [100, 0]], { layer: "2" }), f], { w1: flat, w20: reading(-0.01) }).entries.get("w20").hidden;
  assert.equal([...below.values()].filter((h) => h.reach).length, 0, "within reach: its own");
  const above = build([feature("w1", [[0, 0], [100, 0]], { layer: "2" }), f], { w1: flat, w20: reading(0.01) }).entries.get("w20").hidden;
  assert.equal([...above.values()].filter((h) => h.reach).length, 22, "s 58 to 100, each 0.01 m past the bound: hidden");
});

test("out of reach on a deck way: the ground class under a hidden station is the terrain, not its surface: it stays hidden", () => {
  const f = ground({ bridge: "yes" });
  const { entries } = build([U, f], { w1: top, w20: (s) => (s <= 90 ? UPPER(xAt(s)) : { deck: UPPER(xAt(s)), ground: UPPER(xAt(s)) - 7 }) });
  const judged = judgeStations(entries.get("w20"), 100);
  assert.ok(judged.every((r) => r.status === "none" && r.why === "hidden"), "every station hidden, none read on the ground");
});

test("no covered station, nothing out of reach: a way beside a deck at its height, never within its drawn width, is its own", () => {
  const f = feature("w21", [[0, 9], [100, 9]], { layer: "0", bridge: undefined, width: "6" });
  const { entries } = build([U, f], { w1: top, w21: top });
  assert.equal(entries.get("w21").hidden, undefined);
});

// The ramp's readings: the deck's top over it to s 90, from s 92 the top and a ground class reading g(s) under it.
const rampReadings = (g) => (s) => (s <= 90 ? UPPER(xAt(s)) : { deck: UPPER(xAt(s)), ...g(s) });

test("out of reach backwards: the ramp mapped the other way (its covered run at its end) is hidden and read the same, mirrored", () => {
  // w20 drawn from its far end: s' = 100 - s; covered s' 44 to 100, out of reach s' 10 to 42 (from s' 44), its own s' 0 to 8.
  const f = feature("w20", [...RAMP].reverse(), { layer: "0", bridge: undefined, width: "6" });
  const z = rampReadings((s) => ({ ground: UPPER(xAt(s)) - 7 }));
  const { entries } = build([U, f], { w1: top, w20: (s) => z(100 - s) });
  const hidden = entries.get("w20").hidden;
  const list = (pick) => [...hidden].filter(([, h]) => pick(h)).map(([mm]) => mm / 1000).sort((a, b) => a - b);
  assert.deepEqual(list((h) => !h.reach), Array.from({ length: 29 }, (_, k) => 44 + 2 * k), "s' 44 to 100: covered");
  assert.deepEqual(list((h) => h.reach && !h.own_ground), Array.from({ length: 17 }, (_, k) => 10 + 2 * k), "s' 10 to 42: out of reach, towards lower s");
  assert.ok([...hidden.values()].filter((h) => h.reach).every((h) => h.reach.from_m === 44), "each from s' 44, the covered station nearest");
  assert.deepEqual(list((h) => h.own_ground), [0, 2, 4, 6, 8]);
  const judged = judgeStations(entries.get("w20"), 100);
  assert.deepEqual(judged.filter((r) => r.status === "ground").map((r) => r.s), [0, 2, 4, 6, 8]);
});

test("its own surface only within reach and only where dense: a ground class at the deck's top, or too sparse, stays hidden", () => {
  const judgedOf = (g) => judgeStations(build([U, ground()], { w1: top, w20: rampReadings(g) }).entries.get("w20"), 100);
  // The survey classing the deck's top as ground (DECKS.md) at s 92 on: above the bound, not the way's own.
  const atTop = judgedOf((s) => ({ ground: UPPER(xAt(s)) }));
  assert.ok(atTop.every((r) => r.status === "none" && r.why === "hidden"), "a ground class at the top: hidden, not read on the ground");
  // Its own surface within reach but 10 returns a station (under MIN_GROUND_DENSITY over the way's 2 m x 6 m): hidden.
  const sparse = judgedOf((s) => ({ ground: UPPER(xAt(s)) - 7, n: 10 }));
  assert.ok(sparse.every((r) => r.status === "none" && r.why === "hidden"), "too sparse: hidden");
});
