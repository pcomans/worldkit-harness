// A stretch of ground road between two decks that the survey measures as
// deck (docs/DECKS.md, Between two decks): the mirror of the on-ground
// rule. On a made-up map: w20 a ground street from (-30, 0) to (0, 0); w21
// a bridge from (0, 0) to (40, 0); w22 a ground road from (40, 0) to (80,
// 0), no bridge tag (the stretch); w23 a bridge from (80, 0) to (120, 0);
// w24 a ground street from (120, 0) to (150, 0). The survey's ground is
// flat at 10 m; the decks' entries read their deck at 20 m.

import assert from "node:assert/strict";
import test from "node:test";

import { CARRY_REACH_M, DECK_GRADE, END_BLEND_M, END_JOIN_M, STATION_M, deckText, deckWays, decksBetween, decksOnGround, lineDigest, planDecks, roadNetwork, stationsOf, stretchesBetween } from "../pipeline/lib/decks.mjs";
import { findStructures } from "../pipeline/lib/structures.mjs";

const row = (s, { deck = null, n = 0, spread = 0.1, ground = null, g = 0 } = {}) => [s, n, n ? deck : null, n ? deck - spread / 2 : null, n ? deck + spread / 2 : null, g, g ? ground : null];
const feature = (key, line, tags) => ({ source_key: key, line, tags });
const street = { highway: "residential" };
const bridge = { highway: "residential", bridge: "yes", layer: "1" };
const SURVEY = () => 10;
const FLOWN = "2024-01-01";

// The map; `stretch` the stretch's ways (default w22 alone), `extra` more features.
function map({ stretchTags = street, stretch = [["w22", [[40, 0], [80, 0]]]], extra = [] } = {}) {
  return [
    feature("w20", [[-30, 0], [0, 0]], street),
    feature("w21", [[0, 0], [40, 0]], bridge),
    ...stretch.map(([key, line]) => feature(key, line, stretchTags)),
    feature("w23", [[80, 0], [120, 0]], bridge),
    feature("w24", [[120, 0], [150, 0]], street),
    ...extra,
  ];
}
// A way's entry as the derive step files it: its stations every STATION_M, each read by `at(s)`.
function entryOf(key, line, at = (s) => row(s, { deck: 20, n: 200 })) {
  return { source_key: key, line_digest: lineDigest(line), width_m: 6, corridor_m: 13, stations: stationsOf(line).map((st) => at(st.s)), unseen: [], unchecked_sources: [], beyond: [] };
}
// The bridges' entries, each read flat at its height in `decks` (key → m; 20 m by default).
const deckEntries = (features, decks = {}) => new Map(features.filter((f) => f.tags.bridge).map((f) => [f.source_key, entryOf(f.source_key, f.line, (s) => row(s, { deck: decks[f.source_key] ?? 20, n: 200 }))]));
// The rule's verdict on a map with these entries for its stretch (over.decks: the bridges' heights).
function verdict(features, stretchEntries, { decks = {}, ...over } = {}) {
  const structures = findStructures(features);
  const stretches = stretchesBetween(features, structures, { inPlace: () => true });
  const entries = new Map([...deckEntries(features, decks), ...stretchEntries]);
  return { stretches, ...decksBetween(stretches, entries, { surveyAt: SURVEY, flown: FLOWN, ...over }) };
}
const W22 = [[40, 0], [80, 0]];
const clean = () => new Map([["w22", entryOf("w22", W22)]]);

test("between two decks, the survey's one clean deck along the whole stretch: drawn as a measured deck, listed by way, no bridge tag in the map", () => {
  const features = map();
  const v = verdict(features, clean());
  assert.deepEqual(v.stretches.map((s) => [s.ways.map((w) => w.key), s.decks]), [[["w22"], [["w21", "end"], ["w23", "start"]]]]);
  assert.deepEqual([...v.decks.keys()], ["w22"]);
  assert.match(v.decks.get("w22"), /no bridge tag in the map, but the survey \(flown 2024-01-01\) measures one deck along the whole of it \(21 stations, 20 to 20 m, 10 to 10 m over the survey's ground\) between the decks w21 and w23: drawn as a measured deck/u);
  assert.deepEqual(v.not, []);
  // As a structure (findStructures' between): a deck way, planned as a measured deck joined to both its neighbours.
  const structures = findStructures(features, { between: new Set(v.decks.keys()) });
  assert.equal(structures.ways.get("w22"), "between");
  // The ground ribbons meeting it end square there, as at any structure
  // (w20's other end, the made-up map's edge, is a dead end: square too).
  assert.deepEqual(structures.capsOf(features.find((f) => f.source_key === "w20")), [false, false]);
  const decks = deckWays(features, structures);
  assert.deepEqual(decks.map((d) => [d.key, d.reason]), [["w21", "bridge"], ["w22", "between"], ["w23", "bridge"]]);
  const roadAt = new Map([["-30,0", ["w20"]], ["0,0", ["w20"]], ["120,0", ["w24"]], ["150,0", ["w24"]]]);
  const planned = planDecks({ decks, entries: new Map([...deckEntries(features), ...clean()]), flown: FLOWN, groundAt: SURVEY, surveyAt: SURVEY, inPlace: () => true, roadAt, between: v.decks, network: roadNetwork(features, structures) });
  const w22 = planned.decks.find((p) => p.key === "w22");
  assert.deepEqual([w22.status, w22.reason], ["measured", "between"]);
  assert.equal(w22.why, v.decks.get("w22"));
  assert.ok(w22.stations.every((st) => Math.abs(st.z - 20) < 1e-6));
  assert.match(deckText(w22), /measured .*; no bridge tag in the map, but the survey/u);
  // Its neighbours' ends meet it: joints, no longer hanging over a ground road.
  const w21 = planned.decks.find((p) => p.key === "w21");
  const w23 = planned.decks.find((p) => p.key === "w23");
  assert.equal(w21.lists.joins.find((j) => j.end === "end").status, "joint");
  assert.equal(w23.lists.joins.find((j) => j.end === "start").status, "joint");
  // Without the rule, the same two ends hang over w22, not joined.
  const mapped = findStructures(features);
  const before = planDecks({ decks: deckWays(features, mapped), entries: deckEntries(features), flown: FLOWN, groundAt: SURVEY, surveyAt: SURVEY, inPlace: () => true, roadAt: new Map([...roadAt, ["40,0", ["w22"]], ["80,0", ["w22"]]]), network: roadNetwork(features, mapped) });
  assert.equal(before.decks.find((p) => p.key === "w21").lists.joins.find((j) => j.end === "end").status, "not_joined");
});

test("one station of the stretch not trusted (few returns, a spike): nothing changes", () => {
  const few = new Map([["w22", entryOf("w22", W22, (s) => row(s, { deck: 20, n: s === 20 ? 3 : 200 }))]]);
  const v = verdict(map(), few);
  assert.equal(v.decks.size, 0);
  assert.deepEqual(v.not.map((n) => [n.ways, n.why]), [[["w22"], "w22: 1 of its 21 stations not a trusted deck station (few returns at 20 m): the rule needs every one"]]);
  const spike = new Map([["w22", entryOf("w22", W22, (s) => row(s, { deck: s === 20 ? 21 : 20, n: 200 }))]]);
  assert.match(verdict(map(), spike).not[0].why, /spike at 20 m/u);
});

test("two levels at a station of the stretch (stacked decks): nothing changes", () => {
  const stacked = new Map([["w22", entryOf("w22", W22, (s) => row(s, { deck: 20, n: 200, spread: s === 30 ? 9 : 0.1 }))]]);
  const v = verdict(map(), stacked);
  assert.equal(v.decks.size, 0);
  assert.match(v.not[0].why, /stacked at 30 m/u);
});

test("a stretch with a ground road at one side is no stretch between decks: nothing read, nothing changes; a merge at a deck's end is no junction on the way", () => {
  // w22 ends on the ground street w24 (w23 not mapped): it runs from one deck to a ground road.
  const toStreet = map().filter((f) => f.source_key !== "w23").map((f) => (f.source_key === "w24" ? feature("w24", [[80, 0], [150, 0]], street) : f));
  assert.deepEqual(verdict(toStreet, clean()).stretches, []);
  // Another ground road ending at the second deck's end (a merge there, not on the way): still the stretch, found from the first deck's end.
  const merge = verdict(map({ extra: [feature("w25", [[80, 30], [80, 0]], street)] }), clean());
  assert.deepEqual(merge.stretches.map((s) => [s.ways.map((w) => w.key), s.decks]), [[["w22"], [["w21", "end"], ["w23", "start"]]]]);
  assert.deepEqual([...merge.decks.keys()], ["w22"]);
  // Ground roads at both decks' ends: no deck end with it alone, so no stretch is found (carryPath starts at a deck end one road meets).
  assert.deepEqual(verdict(map({ extra: [feature("w25", [[80, 30], [80, 0]], street), feature("w27", [[40, 30], [40, 0]], street)] }), clean()).stretches, []);
  // The road running on through the second deck's end (it ends beyond it): not whole ways, no stretch.
  assert.deepEqual(verdict(map({ stretch: [["w22", [[40, 0], [80, 0], [80, 30]]]] }), clean()).stretches, []);
  // A ground road meeting it in its middle: a junction on the way.
  const split = [["w22", [[40, 0], [60, 0], [80, 0]]]];
  assert.deepEqual(verdict(map({ stretch: split, extra: [feature("w25", [[60, 0], [60, 30]], street)] }), clean()).stretches, []);
});

test("the surface near the ground (within END_JOIN_M of the survey's) is no deck between decks: nothing changes; just past it, it is", () => {
  // The whole stretch low (one low station alone would be a spike too).
  const low = (over) => new Map([["w22", entryOf("w22", W22, (s) => row(s, { deck: 10 + over, n: 200 }))]]);
  const v = verdict(map(), low(END_JOIN_M));
  assert.equal(v.decks.size, 0);
  assert.match(v.not[0].why, /w22: its deck stands 1 m over the survey's ground at 0 m, not more than END_JOIN_M \(1 m\)/u);
  assert.equal(verdict(map(), low(END_JOIN_M + 0.01), { decks: { w21: 10 + END_JOIN_M + 0.01, w23: 10 + END_JOIN_M + 0.01 } }).decks.size, 1);
  // Low at one end only (a ramp coming down along it): not either.
  const ramp = new Map([["w22", entryOf("w22", W22, (s) => row(s, { deck: 10.5 + (s / 40) * 9.5, n: 200 }))]]);
  assert.match(verdict(map(), ramp).not[0].why, /w22: its deck stands 0\.5 m over the survey's ground at 0 m/u);
});

test("the tags of the stretch are not read: an embankment tag and none give the same verdict", () => {
  const plain = verdict(map(), clean());
  const embankment = verdict(map({ stretchTags: { ...street, embankment: "yes" } }), clean());
  assert.deepEqual([...embankment.decks], [...plain.decks]);
  assert.deepEqual(embankment.not, plain.not);
  const stacked = new Map([["w22", entryOf("w22", W22, (s) => row(s, { deck: 20, n: 200, spread: s === 30 ? 9 : 0.1 }))]]);
  assert.deepEqual(verdict(map({ stretchTags: { ...street, embankment: "yes" } }), stacked).not, verdict(map(), stacked).not);
});

test("a stretch in two ways (a way split): both or neither; not measured, or measured on another line: nothing changes", () => {
  const two = [["w22", [[40, 0], [60, 0]]], ["w26", [[60, 0], [80, 0]]]];
  const both = new Map([["w22", entryOf("w22", [[40, 0], [60, 0]])], ["w26", entryOf("w26", [[60, 0], [80, 0]])]]);
  const v = verdict(map({ stretch: two }), both);
  assert.deepEqual(v.stretches.map((s) => s.ways.map((w) => w.key)), [["w22", "w26"]]);
  assert.deepEqual([...v.decks.keys()], ["w22", "w26"]);
  // One of the two with a station of two levels: neither.
  const one = new Map([...both, ["w26", entryOf("w26", [[60, 0], [80, 0]], (s) => row(s, { deck: 20, n: 200, spread: s === 10 ? 9 : 0.1 }))]]);
  const n = verdict(map({ stretch: two }), one);
  assert.equal(n.decks.size, 0);
  assert.match(n.not[0].why, /^w26: .*stacked at 10 m/u);
  // Not measured (a decks file of an earlier method): said, nothing changes.
  const none = verdict(map(), new Map());
  assert.equal(none.decks.size, 0);
  assert.match(none.not[0].why, /^w22: not measured \(no entry in the decks files: the derive step did not read it as a stretch, the map having changed since, or the stretch running through a structure the survey puts on the ground\)$/u);
  // Its line changed since it was measured: not read.
  assert.match(verdict(map(), new Map([["w22", entryOf("w22", [[40, 0], [80, 1]])]])).not[0].why, /w22: its line changed since it was measured/u);
  assert.equal(STATION_M, 2);
});

// The stretch's height profile (docs/DECKS.md, Between two decks): from
// the first end deck's trusted deck station nearest the shared node,
// through every station of the stretch, to the second end deck's nearest
// one, one height per place (where an end deck's station lies on the node,
// its reading is the height there and the stretch's own node station is
// left out), every consecutive pair within DECK_GRADE times its distance.
// The end deck must have a trusted deck station within END_BLEND_M of the
// node. Made-up cases of a ground road under a viaduct running along it
// (the review's A1a, A1b, A7), of decks at two heights (A2), and of a
// higher deck read over the middle (A12).
const flat = (z, extra = {}) => new Map([["w22", entryOf("w22", W22, (s) => row(s, { deck: z, n: 200, ...extra }))]]);
const along = (at) => new Map([["w22", entryOf("w22", W22, (s) => row(s, { deck: at(s), n: 200 }))]]);
// The verdict with w23's entry read by `at(s)` (null: no returns there), the rest as `verdict` gives.
function withW23(at, stretch = flat(20)) {
  const features = map();
  const stretches = stretchesBetween(features, findStructures(features), { inPlace: () => true });
  const w23 = entryOf("w23", [[80, 0], [120, 0]], (s) => (at(s) == null ? row(s) : row(s, { deck: at(s), n: 200 })));
  return decksBetween(stretches, new Map([["w21", deckEntries(features).get("w21")], ["w23", w23], ...stretch]), { surveyAt: SURVEY, flown: FLOWN });
}

test("a stretch reading an overhead deck 13 m over its end decks (a ground road under a viaduct, with dense ground returns under it): refused, said where the profile steps", () => {
  // A1a: the end decks at 12 m, every station of w22 a clean deck at 25 m, the ground (10 m) dense under it.
  const v = verdict(map(), flat(25, { ground: 10, g: 50 }), { decks: { w21: 12, w23: 12 } });
  assert.deepEqual([...v.decks.keys()], []);
  assert.deepEqual(v.not.map((n) => [n.ways, n.decks]), [[["w22"], [["w21", "end"], ["w23", "start"]]]]);
  assert.equal(v.not[0].why, "the height profile from the deck w21 to the deck w23 steps 13 m over 2 m, from w21 at 40 m to w22 at 2 m: steeper than DECK_GRADE (0.15) allows");
  // A1b: the same with no ground returns under it.
  assert.equal(verdict(map(), flat(25), { decks: { w21: 12, w23: 12 } }).not[0].why, v.not[0].why);
});

test("a stretch flat between decks at two heights (12 m and 30 m): refused at its first end; agreeing at one end only is not enough", () => {
  // A2: steps of 8 m and 10 m at the joints.
  const v = verdict(map(), flat(20), { decks: { w21: 12, w23: 30 } });
  assert.equal(v.decks.size, 0);
  assert.match(v.not[0].why, /^the height profile from the deck w21 to the deck w23 steps 8 m over 2 m, from w21 at 40 m to w22 at 2 m:/u);
  // Matching w21 (20 m) but 10 m off w23: refused at w23 (w22's own station on the node left out: w23's reading is the height there).
  const one = verdict(map(), flat(20), { decks: { w23: 30 } });
  assert.equal(one.decks.size, 0);
  assert.match(one.not[0].why, /^the height profile from the deck w21 to the deck w23 steps 10 m over 2 m, from w22 at 38 m to w23 at 0 m:/u);
});

test("a stretch under a mapped viaduct along it (the viaduct a deck way too, 13 m over the end decks): the stretch refused, the viaduct untouched", () => {
  // A7: w30, a bridge 1 m beside w22 along it, measured at 25 m.
  const viaduct = [[30, 1], [90, 1]];
  const features = map({ extra: [feature("w30", viaduct, { highway: "residential", bridge: "yes", layer: "2" })] });
  const v = verdict(features, flat(25, { ground: 10, g: 50 }), { decks: { w21: 12, w23: 12, w30: 25 } });
  assert.deepEqual([...v.decks.keys()], []);
  assert.match(v.not.find((n) => n.ways.includes("w22")).why, /^the height profile from the deck w21 to the deck w23 steps 13 m over 2 m/u);
});

test("a higher deck read over the middle of a stretch continuous with both its decks (a jump inside it): refused, said", () => {
  // A12: 20 m at both ends, 30 m (one clean level) from 12 to 26 m along it.
  const v = verdict(map(), along((s) => (s >= 12 && s <= 26 ? 30 : 20)));
  assert.equal(v.decks.size, 0);
  assert.equal(v.not[0].why, "the height profile from the deck w21 to the deck w23 steps 10 m over 2 m, from w22 at 10 m to w22 at 12 m: steeper than DECK_GRADE (0.15) allows");
});

test("the profile at the drivable grade: at DECK_GRADE, drawn; just past it, refused", () => {
  // w22 rising at the grade from w21's 20 m; w23 flat at w22's height at its start.
  const at = (g) => withW23(() => 20 + g * 40, along((s) => 20 + g * s));
  assert.deepEqual([...at(DECK_GRADE).decks.keys()], ["w22"]);
  const past = at(DECK_GRADE + 0.001);
  assert.equal(past.decks.size, 0);
  assert.match(past.not[0].why, /^the height profile from the deck w21 to the deck w23 steps 0\.302 m over 2 m, from w21 at 40 m to w22 at 2 m:/u);
});

test("the end deck's nearest station read away from the node: judged by the grade over that distance (8 m away and 1.1 m off, drawn; 2 m away and 0.5 m off, refused)", () => {
  // The end check before (within END_JOIN_M, 1 m, of it) refused the first and drew the second; the profile does the opposite.
  assert.deepEqual([...withW23((s) => (s < 8 ? null : 21.1)).decks.keys()], ["w22"]);
  const near = withW23((s) => (s < 2 ? null : 20.5));
  assert.equal(near.decks.size, 0);
  assert.match(near.not[0].why, /^the height profile from the deck w21 to the deck w23 steps 0\.5 m over 2 m, from w22 at 40 m to w23 at 2 m:/u);
});

test("two readings of one node 0.01 m apart (the end deck's and the stretch's own): the end deck's is the height there, drawn", () => {
  // The downtown shape: the stretch's last station 20 m, w23's station on the same node 20.01 m.
  assert.deepEqual([...withW23(() => 20.01).decks.keys()], ["w22"]);
  // At a way split inside the stretch, two readings of the split node: the first way's is the height there.
  const two = [["w22", [[40, 0], [60, 0]]], ["w26", [[60, 0], [80, 0]]]];
  const both = new Map([["w22", entryOf("w22", [[40, 0], [60, 0]])], ["w26", entryOf("w26", [[60, 0], [80, 0]], (s) => row(s, { deck: s === 0 ? 20.01 : 20, n: 200 }))]]);
  assert.deepEqual([...verdict(map({ stretch: two }), both).decks.keys()], ["w22", "w26"]);
});

test("an end deck not measured near its end (no entry, measured on the ground, its nearest trusted station 12 m off): refused, said", () => {
  const features = map();
  const stretches = stretchesBetween(features, findStructures(features), { inPlace: () => true });
  const W23 = [[80, 0], [120, 0]];
  // No entry for w23 (a guess; a deck over a passage is not drawn then).
  const none = decksBetween(stretches, new Map([["w21", deckEntries(features).get("w21")], ...clean()]), { surveyAt: SURVEY, flown: FLOWN });
  assert.equal(none.decks.size, 0);
  assert.equal(none.not[0].why, "the end deck w23 is not measured near its start: no entry in the decks files");
  // w23 measured on the ground all along (drawn as a road on the ground): no deck station.
  const of = (w23) => decksBetween(stretches, new Map([...deckEntries(features), ["w23", w23], ...clean()]), { surveyAt: SURVEY, flown: FLOWN });
  const ground = of(entryOf("w23", W23, (s) => row(s, { ground: 10, g: 200 })));
  assert.equal(ground.decks.size, 0);
  assert.equal(ground.not[0].why, `the end deck w23 is not measured near its start: no trusted deck station within END_BLEND_M (${END_BLEND_M} m) of the node it shares with the stretch`);
  // Its deck read only from 12 m on (past END_BLEND_M), however gentle the grade to it: the same.
  assert.equal(withW23((s) => (s < 12 ? null : 20)).not[0].why, ground.not[0].why);
  // Read from 10 m on (at END_BLEND_M): its nearest station there anchors the profile.
  assert.deepEqual([...withW23((s) => (s < 10 ? null : 20)).decks.keys()], ["w22"]);
});

// What finds a stretch and what reads it, each case one way a check could
// be undone (the review's deliberate breaks B5, B8, B11 to B14).
const found = (features, inPlace = () => true) => stretchesBetween(features, findStructures(features), { inPlace }).map((s) => [s.ways.map((w) => w.key), s.decks]);

test("a stretch with a station of the regular ones missing from its reading: refused, said (every station is needed)", () => {
  const rows = stationsOf(W22).map((st) => row(st.s, { deck: 20, n: 200 })).filter((r) => r[0] !== 20);
  const v = verdict(map(), new Map([["w22", { ...entryOf("w22", W22), stations: rows }]]));
  assert.equal(v.decks.size, 0);
  assert.equal(v.not[0].why, "w22: 20 of its 21 stations measured: the rule needs every one");
});

test("no survey ground under a station of the stretch: refused, said (never read as 0)", () => {
  const v = verdict(map(), clean(), { surveyAt: () => null });
  assert.equal(v.decks.size, 0);
  assert.equal(v.not[0].why, "w22: the survey has no ground at 0 m: its height over the ground cannot be checked");
  // At one station only.
  const one = verdict(map(), clean(), { surveyAt: (p) => (p[0] === 60 ? null : 10) });
  assert.equal(one.not[0].why, "w22: the survey has no ground at 20 m: its height over the ground cannot be checked");
});

test("a deck end outside the place starts no stretch, whatever lies beyond it", () => {
  // Only w21's end node (40, 0) outside: from it nothing is read; from w23's start the road leaves the place at it.
  assert.deepEqual(found(map(), (p) => !(p[0] === 40 && p[1] === 0)), []);
  assert.deepEqual(found(map()), [[["w22"], [["w21", "end"], ["w23", "start"]]]]);
});

test("a road leaving a deck's end and coming back to that same end is no stretch between two decks", () => {
  const loop = [feature("w20", [[-30, 0], [0, 0]], street), feature("w21", [[0, 0], [40, 0]], bridge), feature("w22", [[40, 0], [60, 0], [60, 20], [40, 20], [40, 0]], street)];
  assert.deepEqual(found(loop), []);
});

test("a stretch longer than the carry reach (CARRY_REACH_M) is found whole: the reach does not limit it", () => {
  const long = [feature("w20", [[-30, 0], [0, 0]], street), feature("w21", [[0, 0], [40, 0]], bridge), feature("w22", [[40, 0], [40 + CARRY_REACH_M + 60, 0]], street), feature("w23", [[200, 0], [240, 0]], bridge), feature("w24", [[240, 0], [270, 0]], street)];
  assert.deepEqual(found(long), [[["w22"], [["w21", "end"], ["w23", "start"]]]]);
});

test("a deck way the build does not draw (highway=construction) ends no stretch", () => {
  const features = map().map((f) => (f.source_key === "w23" ? feature("w23", f.line, { highway: "construction", construction: "residential", bridge: "yes" }) : f));
  assert.deepEqual(found(features), []);
});

test("the end deck's height compared is its measured station nearest the shared node: a deck rising away from the stretch", () => {
  // w23 rising 0.15 m a metre from its start (20 m there, 21.5 m 10 m on): the stretch at 20 m meets it; at 21.5 m it does not.
  const rising = (z) => {
    const features = map();
    const stretches = stretchesBetween(features, findStructures(features), { inPlace: () => true });
    const w23 = entryOf("w23", [[80, 0], [120, 0]], (s) => row(s, { deck: 20 + 0.15 * s, n: 200 }));
    return decksBetween(stretches, new Map([["w21", entryOf("w21", [[0, 0], [40, 0]], (s) => row(s, { deck: z, n: 200 }))], ["w23", w23], ...flat(z)]), { surveyAt: SURVEY, flown: FLOWN });
  };
  assert.deepEqual([...rising(20).decks.keys()], ["w22"]);
  assert.match(rising(21.5).not[0].why, /^the height profile from the deck w21 to the deck w23 steps -1\.5 m over 2 m, from w22 at 38 m to w23 at 0 m:/u);
});

// Second review round (the review's A9, N7, N3b, N6).
test("a deck the build draws on the ground is no stretch's end: an approach found only through a bridge measured on the ground (stretches read on the structures after the on-ground rule)", () => {
  // A9: w21 a bridge, w22 the ground road, wA (w31) an approach inside w33's outline, w32 the bridge the survey puts on the ground.
  const outline = { source_key: "w33", tags: { man_made: "bridge" }, area: [[[[78, -6], [132, -6], [132, 6], [78, 6], [78, -6]]]] };
  const features = [feature("w20", [[-30, 0], [0, 0]], street), feature("w21", [[0, 0], [40, 0]], bridge), feature("w22", W22, street), feature("w31", [[80, 0], [90, 0]], street), feature("w32", [[90, 0], [130, 0]], bridge), feature("w34", [[130, 0], [150, 0]], street), outline];
  const mapped = findStructures(features);
  assert.equal(mapped.ways.get("w31"), "approach");
  // On the map as mapped, w22 runs from w21 to the approach w31: a stretch.
  assert.deepEqual(stretchesBetween(features, mapped).map((s) => s.decks), [[["w21", "end"], ["w31", "start"]]]);
  // The survey has w32 on the ground (decks.mjs decksOnGround): after the on-ground rule w31 is a ground road with it, so no stretch.
  const entries = new Map([["w32", entryOf("w32", [[90, 0], [130, 0]], (s) => row(s, { ground: 10, g: 200 }))]]);
  const onGround = decksOnGround(deckWays(features, mapped), entries, { flown: FLOWN });
  assert.deepEqual([...onGround.keys()], ["w32"]);
  const after = findStructures(features, { onGround: new Set(onGround.keys()) });
  assert.equal(after.ways.has("w31"), false);
  assert.deepEqual(stretchesBetween(features, after), []);
});

test("a sloped stretch between decks at two heights: each end's height is the stretch's station at that end", () => {
  // w21 at 20 m, w23 at 24 m, w22 rising from 20 to 24 m along its 40 m (10 %).
  const sloped = new Map([["w22", entryOf("w22", W22, (s) => row(s, { deck: 20 + s / 10, n: 200 }))]]);
  assert.deepEqual([...verdict(map(), sloped, { decks: { w21: 20, w23: 24 } }).decks.keys()], ["w22"]);
  // The same stretch reversed in the map (it runs from w23's start to w21's end): its stations read from the other end.
  const W22R = [[80, 0], [40, 0]];
  const reversed = new Map([["w22", entryOf("w22", W22R, (s) => row(s, { deck: 24 - s / 10, n: 200 }))]]);
  assert.deepEqual([...verdict(map({ stretch: [["w22", W22R]] }), reversed, { decks: { w21: 20, w23: 24 } }).decks.keys()], ["w22"]);
});

test("the end deck's height compared at its END is its station nearest the node, not the first in the window", () => {
  // w21 falling 0.25 m a metre towards its end (20 m at its end, 17.5 m 10 m before it, steeper than the grade allows over those 10 m): the stretch at 20 m meets it at its end.
  const features = map();
  const stretches = stretchesBetween(features, findStructures(features), { inPlace: () => true });
  const w21 = entryOf("w21", [[0, 0], [40, 0]], (s) => row(s, { deck: 20 - 0.25 * (40 - s), n: 200 }));
  const v = decksBetween(stretches, new Map([["w21", w21], ["w23", deckEntries(features).get("w23")], ...flat(20)]), { surveyAt: SURVEY, flown: FLOWN });
  assert.deepEqual([...v.decks.keys()], ["w22"]);
});

test("an end deck whose measurement is not read (its line changed since): refused, said", () => {
  const features = map();
  const stretches = stretchesBetween(features, findStructures(features), { inPlace: () => true });
  const moved = entryOf("w23", [[80, 0], [121, 0]], (s) => row(s, { deck: 20, n: 200 }));
  const v = decksBetween(stretches, new Map([["w21", deckEntries(features).get("w21")], ["w23", moved], ...clean()]), { surveyAt: SURVEY, flown: FLOWN });
  assert.equal(v.not[0].why, "the end deck w23 is not measured near its start: its line changed since it was measured");
});

// Third review (F6, Q1, Q6): two drawn decks ending at one node of the
// stretch, and the first deck's anchor read away from its node.
function twoAtNode(other, otherAt, w23At = 20) {
  const line = [[80, 0], [80, -40]];
  const features = map({ extra: [feature(other, line, { highway: "primary", bridge: "yes", layer: "1" })] });
  const structures = findStructures(features);
  const width = deckWays(features, structures).find((d) => d.key === other).width_m;
  const entries = new Map([...deckEntries(features, { w23: w23At }), [other, { ...entryOf(other, line, (s) => row(s, { deck: otherAt, n: 200 })), width_m: width }], ...flat(20)]);
  return decksBetween(stretchesBetween(features, structures, { inPlace: () => true }), entries, { surveyAt: SURVEY, flown: FLOWN });
}

test("two drawn decks end at the stretch's node (w23 at 20 m, another at 30 m): drawn whatever the other's map key, anchored on the deck it runs on with", () => {
  for (const other of ["w25", "w05"]) {
    const v = twoAtNode(other, 30);
    assert.deepEqual([...v.decks.keys()], ["w22"], other);
    assert.match(v.decks.get("w22"), /between the decks w21 and w23: drawn as a measured deck$/u, other);
  }
});

test("two drawn decks end at the stretch's node and the profile runs on with neither: refused, naming both", () => {
  for (const other of ["w25", "w05"]) {
    const v = twoAtNode(other, 30, 32);
    assert.equal(v.decks.size, 0, other);
    const step = (k, z) => `w21 end and ${k} start: the height profile from the deck w21 to the deck ${k} steps ${z} m over 2 m, from w22 at 38 m to ${k} at 0 m: steeper than DECK_GRADE (0.15) allows`;
    const tried = [[other, 10], ["w23", 12]].sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, z]) => step(k, z));
    assert.equal(v.not[0].why, `no pair of the drawn decks at its two ends gives one drivable run: ${tried.join("; ")}`, other);
  }
});

test("the first end deck's nearest station read away from its node: judged by the grade over that distance, as at the second", () => {
  // w21 read only up to 8 m before its end, at 21.1 m: 1.1 m over 8 m to the stretch's 20 m, drawn; 2 m before it at 20.5 m, refused.
  const of = (at) => {
    const features = map();
    const stretches = stretchesBetween(features, findStructures(features), { inPlace: () => true });
    const w21 = entryOf("w21", [[0, 0], [40, 0]], (s) => (at(s) == null ? row(s) : row(s, { deck: at(s), n: 200 })));
    return decksBetween(stretches, new Map([["w21", w21], ["w23", deckEntries(features).get("w23")], ...flat(20)]), { surveyAt: SURVEY, flown: FLOWN });
  };
  assert.deepEqual([...of((s) => (s > 32 ? null : 21.1)).decks.keys()], ["w22"]);
  const near = of((s) => (s > 38 ? null : 20.5));
  assert.equal(near.decks.size, 0);
  assert.match(near.not[0].why, /^the height profile from the deck w21 to the deck w23 steps -0\.5 m over 2 m, from w21 at 38 m to w22 at 0 m:/u);
});

test("two drawn decks end at the stretch's first node (w21 at 20 m, another at 30 m): drawn whatever the other's map key", () => {
  for (const other of ["w25", "w05"]) {
    const line = [[40, -40], [40, 0]];
    const features = map({ extra: [feature(other, line, { highway: "primary", bridge: "yes", layer: "1" })] });
    const structures = findStructures(features);
    const width = deckWays(features, structures).find((d) => d.key === other).width_m;
    const entries = new Map([...deckEntries(features), [other, { ...entryOf(other, line, (s) => row(s, { deck: 30, n: 200 })), width_m: width }], ...flat(20)]);
    const v = decksBetween(stretchesBetween(features, structures, { inPlace: () => true }), entries, { surveyAt: SURVEY, flown: FLOWN });
    assert.deepEqual([...v.decks.keys()], ["w22"], other);
    assert.deepEqual(v.listed.map((x) => [x.ways, x.decks, x.drawn]), [[["w22"], [["w21", "end"], ["w23", "start"]], true]], other);
  }
});
