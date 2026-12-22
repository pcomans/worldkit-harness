// A hand deck profile (docs/DECKS.md, A hand deck profile), on the made-up
// stacked place of deck-hidden.test.mjs: an upper deck w1 (layer 2) from
// (0, 0) to (100, 0) at 20 m rising 3 %; w2 (layer 1) under it to x 100
// (reading its top: hidden) and open beyond it to x 160 (its own surface 8
// m under the top). A profile replaces the way's derived reading, never
// merged with it; it is refused by name when it does not fit the map, the
// words, its own order or the stations the derive step truly measured.

import assert from "node:assert/strict";
import test from "node:test";

import { DECK_PROFILE_FORMAT, DECK_PROFILE_VERSION, applyDeckProfiles, groundedRuns, validateDeckProfile } from "../pipeline/lib/deck-profile.mjs";
import { JOIN_MAX_M, STACKED_M, STATION_M, deckText, deckWays, hiddenUnder, lineDigest, planDecks } from "../pipeline/lib/decks.mjs";
import { findStructures } from "../pipeline/lib/structures.mjs";

const UPPER = (x) => 20 + 0.03 * x;
const OWN = (x) => UPPER(x) - 8;
const feature = (key, line, tags = {}) => ({ source_key: key, line, tags: { highway: "primary", bridge: "yes", width: "12", ...tags } });
// A decks-file entry along a straight way: z(s, p) the deck's median, { ground } ground-class returns only, null no return; keep(s) false drops the station (the record ends).
function entryOf(f, z, keep = () => true) {
  const rows = [];
  const [a, b] = [f.line[0], f.line.at(-1)];
  const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
  for (let s = 0; s <= L + 1e-9; s += STATION_M) {
    if (!keep(s)) continue;
    const p = [a[0] + ((b[0] - a[0]) * s) / L, a[1] + ((b[1] - a[1]) * s) / L];
    const v = z(s, p);
    const r = (x) => Math.round(x * 1000) / 1000;
    if (v === null) rows.push([s, 0, null, null, null, 0, null]);
    else if (typeof v === "object") rows.push([s, 0, null, null, null, 400, r(v.ground)]);
    else rows.push([s, 400, r(v), r(v) - 0.05, r(v) + 0.05, 0, null]);
  }
  return { source_key: f.source_key, line_digest: lineDigest(f.line), width_m: Number(f.tags.width), corridor_m: 16, stations: rows, unseen: [], unchecked_sources: [], beyond: [] };
}
const U = feature("w1", [[0, 0], [100, 0]], { layer: "2" });
const L = feature("w2", [[0, 4], [160, 4]], { layer: "1" });
const H = feature("w3", [[0, -3], [100, -3]], { layer: "1" });
const G = { source_key: "w9", line: [[0, 50], [50, 50]], tags: { highway: "primary" } };
const C = feature("w8", [[0, 80], [40, 80]], { highway: "construction", construction: "primary" });
const FEATURES = [U, L, H, G, C];
const READINGS = { w1: (s, p) => UPPER(p[0]), w2: (s, p) => (p[0] <= 100 ? UPPER(p[0]) + 0.1 : OWN(p[0])), w3: (s, p) => UPPER(p[0]) };
// A profile body: stations [s, z, evidence, basis].
const body = (way, line, stations, over = {}) => ({ format: DECK_PROFILE_FORMAT, version: DECK_PROFILE_VERSION, way, line_digest: lineDigest(line), stations, sources: ["a made-up long section of a made-up place"], ...over });
// w2's profile: its own surface along all of it, measured beyond x 100 where the derive step measures it too, guessed under the deck.
const W2 = (z = OWN, over = {}) => body("w2", L.line, Array.from({ length: 81 }, (_, k) => [2 * k, Math.round(z(2 * k) * 1000) / 1000, 2 * k > 100 ? "measured" : "guess", 2 * k > 100 ? "its own surface beside the deck" : "the deck's top less 8 m"]), over);
// As the build: every way with a profile in the tree is profiled (a ground road with one is planned as a deck).
function judge(profiles, { features = FEATURES, readings = READINGS, inPlace = () => true, keeps = {} } = {}) {
  const structures = findStructures(features, { profiled: new Set(Object.keys(profiles)) });
  const entries = hiddenUnder(features, structures, new Map(features.filter((f) => readings[f.source_key]).map((f) => [f.source_key, entryOf(f, readings[f.source_key], keeps[f.source_key])])));
  const decks = deckWays(features, structures);
  const applied = applyDeckProfiles({ decks, features, entries, profiles: new Map(Object.entries(profiles).map(([key, b]) => [key, { folder: `9C/decks/${key}`, body: b }])), inPlace });
  const plans = applied.failures.length ? null : planDecks({ decks, entries: applied.entries, flown: "2024-01-01", groundAt: () => 0, surveyAt: () => 0, inPlace });
  return { ...applied, plan: (key) => plans.decks.find((p) => p.key === key) };
}

test("the file: refused by name when its format or version is not the one read, evidence is not one of the words, stations are not in order", () => {
  const good = W2();
  assert.equal(validateDeckProfile(good, "f"), good);
  assert.throws(() => validateDeckProfile({ ...good, format: "world-harness/artist-deck-profile" }, "f"), /^Error: f: not a deck profile \(world-harness\/deck-profile\)/u);
  assert.throws(() => validateDeckProfile({ ...good, version: 2 }, "f"), /f: version 2 of the deck profile; this harness reads version 1 only/u);
  assert.throws(() => validateDeckProfile({ ...good, version: 0 }, "f"), /version 0 of the deck profile/u);
  const words = structuredClone(good);
  words.stations[3][2] = "joined";
  assert.throws(() => validateDeckProfile(words, "f"), /f stations\[3\] \(at 6 m\): evidence "joined" is not one of measured, seen, guess/u);
  const order = structuredClone(good);
  [order.stations[4], order.stations[5]] = [order.stations[5], order.stations[4]];
  assert.throws(() => validateDeckProfile(order, "f"), /f stations\[5\] \(at 8 m\): not after the station before it \(10 m\): stations in order along the way/u);
  const twice = structuredClone(good);
  twice.stations[5][0] = 8;
  assert.throws(() => validateDeckProfile(twice, "f"), /f stations\[5\] \(at 8 m\): not after the station before it \(8 m\)/u);
  assert.throws(() => validateDeckProfile({ ...good, extra: 1 }, "f"), /f: needs exactly format, version, way, line_digest, stations, sources/u);
  assert.throws(() => validateDeckProfile({ ...good, sources: [] }, "f"), /f sources: at least one/u);
  const basis = structuredClone(good);
  basis.stations[0][3] = "";
  assert.throws(() => validateDeckProfile(basis, "f"), /f stations\[0\] \(at 0 m\): \[s, z, evidence, basis\]/u);
});

test("one source a way: the profile replaces the derived reading, never merged; the replaced reading listed; evidence carried to the deck's stations", () => {
  const { failures, entries, plan } = judge({ w2: W2() });
  assert.deepEqual(failures, []);
  assert.ok(entries.get("w2").profile);
  const p = plan("w2");
  assert.equal(p.status, "measured");
  const m = p.measurement;
  assert.deepEqual([m.source, m.profile.folder, m.profile.stations, m.profile.measured, m.profile.seen, m.profile.guess], ["profile", "9C/decks/w2", 81, 30, 0, 51]);
  // The derived reading it replaces, listed: 51 hidden, 30 measured (x 102 to 160).
  assert.deepEqual([m.replaced.deck, m.replaced.failures], [30, { hidden: 51 }]);
  // Every station at the profile's height (measured ones within the smoothing's 5 cm); none at the top.
  for (const st of p.stations) assert.ok(Math.abs(st.z - OWN(st.p[0])) < 0.051, `w2 at ${st.s}: ${st.z}`);
  // Measured where the profile says measured; a guess where it says guess, beyond JOIN_MAX_M of a measured one; joined within it.
  const at = (s) => p.stations.find((x) => Math.abs(x.s - s) < 1e-9);
  assert.deepEqual([at(120).kind, at(120).profile], ["measured", "measured"]);
  assert.deepEqual([at(40).kind, at(40).profile], ["guess", "guess"]);
  assert.match(deckText(p), /from the hand profile 9C\/decks\/w2 \(81 stations: 30 measured, 0 seen, 51 guessed\), replacing the derived reading \(30 of its 81 stations a trusted deck; not trusted: 51 hidden\)/u);
  // A guessed stretch of the profile between two measured stations no more than JOIN_MAX_M apart is joined.
  const gap = W2();
  gap.stations[70][2] = "guess";
  const j = judge({ w2: gap }).plan("w2");
  assert.ok(142 - 138 <= JOIN_MAX_M);
  assert.equal(j.stations.find((x) => Math.abs(x.s - 140) < 1e-9).kind, "joined");
  // Seen is not measured by the survey: a guess (or joined), its evidence kept.
  const seen = W2();
  for (const st of seen.stations) if (st[2] === "guess") st[2] = "seen";
  const sp = judge({ w2: seen }).plan("w2");
  assert.deepEqual([sp.measurement.profile.seen, sp.stations.find((x) => Math.abs(x.s - 40) < 1e-9).kind, sp.stations.find((x) => Math.abs(x.s - 40) < 1e-9).profile], [51, "guess", "seen"]);
  // Without the profile, the same way: measured from its own surface beyond x 100, guessed flat under the deck (as before).
  assert.equal(judge({}).plan("w2").measurement.source, undefined);
});

test("a way hidden along all of it is drawn from its profile; a profile with no measured station is a guess all along, said so", () => {
  const p = judge({ w3: body("w3", H.line, Array.from({ length: 51 }, (_, k) => [2 * k, UPPER(2 * k) - 8, "guess", "the deck's top less 8 m"])) }).plan("w3");
  assert.equal(p.status, "guess");
  assert.equal(p.lists.shares.guess, 1);
  assert.ok(p.stations.every((x) => Math.abs(x.z - (UPPER(x.p[0]) - 8)) < 1e-6), "a guess is held at the profile's height, never smoothed");
  assert.match(deckText(p), /from the hand profile 9C\/decks\/w3 \(51 stations: 0 measured, 0 seen, 51 guessed\), replacing the derived reading \(0 of its 51 stations a trusted deck; not trusted: 51 hidden\)/u);
});

test("refused by name: the line changed, a station outside the way, the way in the place not covered, not a deck way the build draws", () => {
  const fails = (profiles) => judge(profiles).failures;
  assert.deepEqual(fails({ w2: W2(OWN, { line_digest: lineDigest([[0, 4], [161, 4]]) }) }), [`9C/decks/w2/profile.json: w2's line in the map is not the line the profile was made on (the map's digest ${lineDigest(L.line)}, the profile's ${lineDigest([[0, 4], [161, 4]])}): the way changed since; make the profile again on its line now`]);
  const past = W2();
  past.stations.push([160.5, 15, "guess", "past the end"]);
  assert.match(fails({ w2: past })[0], /^9C\/decks\/w2\/profile\.json: its station at 160\.5 m is outside the way w2 \(0 to 160 m along its line\)$/u);
  const before = W2();
  before.stations.unshift([-0.5, 15, "guess", "before the start"]);
  assert.match(fails({ w2: before })[0], /its station at -0\.5 m is outside the way w2/u);
  const short = W2();
  short.stations = short.stations.slice(0, 70);
  assert.match(fails({ w2: short })[0], /^9C\/decks\/w2\/profile\.json: its stations run from 0 to 138 m, but w2 runs from 0 to 160 m in the place: a profile gives the way's heights all along it in the place$/u);
  // In the place only from x 20 to 150: a profile from 20 to 150 is enough.
  assert.deepEqual(judge({ w2: { ...W2(), stations: W2().stations.slice(10, 76) } }, { inPlace: (p) => p[0] >= 19.99 && p[0] <= 150.01 }).failures, []);
  assert.match(fails({ w9: body("w9", G.line, [[0, 1, "guess", "x"], [50, 1, "guess", "x"]]) })[0], /^9C\/decks\/w9\/profile\.json: w9 is a ground road in the map that no deck on a higher layer covers: a profile gives the heights of a deck, or of a ground road under one; this road's are the ground's$/u);
  assert.match(fails({ w8: body("w8", C.line, [[0, 1, "guess", "x"], [40, 1, "guess", "x"]]) })[0], /^9C\/decks\/w8\/profile\.json: w8 is not a deck way the build draws \(highway=construction, drawn as nothing\)/u);
  assert.match(fails({ w77: body("w77", [[0, 0], [1, 0]], [[0, 1, "guess", "x"]]) })[0], /^9C\/decks\/w77\/profile\.json: the map has no way w77 in the place/u);
});

test("measured geometry is never bent to a hand profile: a station the derive step truly measured must agree within STACKED_M, else refused, the station named", () => {
  // Beyond x 100 the derive step measures w2's own surface: the profile 1 m off it passes, a little more is refused.
  const off = (dz) => W2((x) => OWN(x) + (x > 130 ? dz : 0));
  assert.deepEqual(judge({ w2: off(STACKED_M) }).failures, []);
  const refused = judge({ w2: off(STACKED_M + 0.01) }).failures;
  assert.equal(refused.length, 1);
  assert.match(refused[0], /^9C\/decks\/w2\/profile\.json: where the derive step truly measured w2, the profile must agree within STACKED_M \(1 m\): at 132 m measured 15\.96 m \(its deck\), the profile 16\.97 m: 1\.01 m apart; at 134 m /u);
  assert.equal(refused[0].match(/ m apart/gu).length, 15, "every station past it named (x 132 to 160)");
  // Under the deck its stations are hidden, not measured: a profile far from the top there is no disagreement.
  assert.deepEqual(judge({ w2: W2((x) => (x <= 100 ? UPPER(x) - 3 : OWN(x))) }).failures, []);
  // A second case: a way crossing under the deck, its own surface either side; the profile off at the crossing only passes, off on its own surface not.
  const X = feature("w4", [[50, -40], [50, 40]], { layer: "1" });
  const crossing = { ...READINGS, w4: (s, p) => (Math.abs(p[1]) <= 6 ? UPPER(50) : 14) };
  const xs = (z) => body("w4", X.line, Array.from({ length: 41 }, (_, k) => [2 * k, z(2 * k), "measured", "made up"]));
  assert.deepEqual(judge({ w4: xs((s) => (s >= 34 && s <= 46 ? 13 : 14)) }, { features: [...FEATURES, X], readings: crossing }).failures, []);
  assert.match(judge({ w4: xs((s) => (s === 10 ? 15.5 : 14)) }, { features: [...FEATURES, X], readings: crossing }).failures[0], /at 10 m measured 14 m \(its deck\), the profile 15\.5 m: 1\.5 m apart/u);
});

test("where a road meets a profiled deck's end, the profile's stations stand as measured ones do: joined within END_JOIN_M (those near the end let go), else not joined, listed", () => {
  const structures = findStructures(FEATURES);
  const decks = deckWays(FEATURES, structures).filter((d) => d.key === "w3");
  const profile = body("w3", H.line, Array.from({ length: 51 }, (_, k) => [2 * k, 12, "guess", "made up"]));
  const { entries } = applyDeckProfiles({ decks, features: FEATURES, entries: new Map(), profiles: new Map([["w3", { folder: "9C/decks/w3", body: profile }]]) });
  const planAt = (ground) => planDecks({ decks, entries, flown: null, groundAt: () => ground, surveyAt: () => ground, inPlace: () => true, roadAt: new Map([["0,-3", ["w30"]]]) }).decks[0];
  const near = planAt(11.5);
  assert.deepEqual([near.stations[0].kind, near.stations[0].z, near.stations[0].measured_m], ["road_end", 11.5, 12]);
  assert.deepEqual(near.stations.filter((x) => x.let_go_m != null).map((x) => x.s), [2, 4, 6, 8]);
  const far = planAt(10.9);
  assert.deepEqual([far.stations[0].kind, far.stations[0].z, far.stations[0].not_joined.deck_m], ["guess", 12, 12]);
  // No decks file at all: the profile alone gives the way's heights; nothing replaced.
  assert.equal(near.measurement.replaced, null);
  assert.match(deckText(near), /replacing the derived reading \(none: the derive step did not measure it\)/u);
});

test("never merged: between a profile's stations the heights are the profile's, not the derive step's readings there; a station off the 2 m grid is a station of the deck", () => {
  // Every 4 m, and one at 101 m; 0.5 m over the derived reading beyond x 100 (within STACKED_M of it).
  const z = (x) => Math.round((x > 100 ? OWN(x) + 0.5 : OWN(x)) * 1000) / 1000;
  const stations = [...Array.from({ length: 26 }, (_, k) => 4 * k), 101, ...Array.from({ length: 15 }, (_, k) => 104 + 4 * k)].sort((a, b) => a - b).map((s) => [s, z(s), s > 100 ? "measured" : "guess", "made up"]);
  const p = judge({ w2: body("w2", L.line, stations) }).plan("w2");
  const at = (s) => p.stations.find((x) => Math.abs(x.s - s) < 1e-9);
  assert.deepEqual([at(101).profile, at(101).kind], ["measured", "measured"]);
  // The derive step read OWN at 102, 106, ...: the deck stands at the profile there, 0.5 m over it.
  for (const s of [102, 106, 130, 150]) assert.ok(Math.abs(at(s).z - (OWN(s) + 0.5)) < 0.051, `w2 at ${s}: ${at(s).z}, the profile ${OWN(s) + 0.5}, the derived reading ${OWN(s)}`);
});

test("a way whose end is off the 2 m grid: a profile stopping at the last whole 2 m is refused; with the end station it is read there", () => {
  // w11 (layer 1, nothing over it) is 161 m long: its stations every 2 m and its end at 161 m.
  const W = feature("w11", [[0, 400], [161, 400]], { layer: "1" });
  const readings = { ...READINGS, w11: () => 15 };
  const grid = Array.from({ length: 81 }, (_, k) => [2 * k, 15, "measured", "made up"]);
  const short = judge({ w11: body("w11", W.line, grid) }, { features: [...FEATURES, W], readings });
  assert.match(short.failures[0], /its stations run from 0 to 160 m, but w11 runs from 0 to 161 m in the place/u);
  const whole = judge({ w11: body("w11", W.line, [...grid, [161, 15.5, "measured", "made up"]]) }, { features: [...FEATURES, W], readings });
  assert.deepEqual(whole.failures, []);
  const end = whole.plan("w11").stations.at(-1);
  assert.deepEqual([end.s, end.profile], [161, "measured"]);
  assert.ok(Math.abs(end.z - 15.5) < 1e-6, `w11's end at ${end.z}`);
});

test("the agreement is checked at the stations in the place only; the readings beyond the way's ends stay the derive step's", () => {
  // In the place to x 150: a profile 3 m off w2's reading at x 152 to 160 (outside it) is no disagreement; at 140 it is.
  const inPlace = (p) => p[0] <= 150.01;
  const off = (from) => W2((x) => OWN(x) + (x >= from ? 3 : 0));
  assert.deepEqual(judge({ w2: off(152) }, { inPlace }).failures, []);
  assert.match(judge({ w2: off(140) }, { inPlace }).failures[0], /at 140 m measured 16\.2 m \(its deck\), the profile 19\.2 m: 3 m apart; .*at 150 m measured 16\.5 m \(its deck\), the profile 19\.5 m: 3 m apart$/u, "named to x 150, the place's edge, and no further");
  // The readings beyond its ends (the road's) carried into the profile's entry.
  const structures = findStructures(FEATURES);
  const beyond = [{ end: "end", roads: ["w30"], line_digest: `sha256:${"3".repeat(32)}`, width_m: 6, stations: [], unchecked_sources: [] }];
  const derived = new Map([["w2", { ...entryOf(L, READINGS.w2), beyond }], ["w1", entryOf(U, READINGS.w1)]]);
  const { entries } = applyDeckProfiles({ decks: deckWays(FEATURES, structures), features: FEATURES, entries: hiddenUnder(FEATURES, structures, derived), profiles: new Map([["w2", { folder: "9C/decks/w2", body: W2() }]]) });
  assert.equal(entries.get("w2").beyond, beyond);
});

test("a station with more or fewer than four fields is refused", () => {
  const five = W2();
  five.stations[2] = [...five.stations[2], "extra"];
  assert.throws(() => validateDeckProfile(five, "f"), /f stations\[2\] \(at 4 m\): \[s, z, evidence, basis\]/u);
  const three = W2();
  three.stations[2] = three.stations[2].slice(0, 3);
  assert.throws(() => validateDeckProfile(three, "f"), /f stations\[2\] \(at 4 m\): \[s, z, evidence, basis\]/u);
});

test("the Nov 30 refusal does not recur: a lower way's station reading the deck over it, where that deck has no reading to compare or the survey classes the top as ground, is no truly measured station", () => {
  // w12 (layer 1, 3 m off w1's line) reads w1's top all along; in the place to x 60.5, where w1's record ends at s 58.
  const W = feature("w12", [[0, 3], [100, 3]], { layer: "1" });
  const features = [U, W];
  const own = (to) => body("w12", W.line, Array.from({ length: to / 2 + 1 }, (_, k) => [2 * k, Math.round(OWN(2 * k) * 1000) / 1000, "guess", "the deck's top less 8 m (published)"]));
  const edge = judge({ w12: own(100) }, { features, readings: { w1: (s, p) => UPPER(p[0]), w12: (s, p) => UPPER(p[0]) }, keeps: { w1: (s) => s <= 58, w12: (s) => s <= 60 }, inPlace: (p) => p[0] <= 60.5 });
  assert.deepEqual(edge.failures, []);
  assert.equal(edge.plan("w12").measurement.source, "profile");
  // A second, different case: from x 80 to its end w12 has ground-class returns only at w1's top, and w1's top there is classed as ground too.
  const ground = judge({ w12: own(100) }, { features, readings: { w1: (s, p) => (p[0] >= 80 ? { ground: UPPER(p[0]) } : UPPER(p[0])), w12: (s, p) => (p[0] >= 80 ? { ground: UPPER(p[0]) + 0.1 } : UPPER(p[0])) } });
  assert.deepEqual(ground.failures, []);
  // Its own surface truly measured beside the top is still checked: 8 m under a ground-classed top, the profile 2 m off it is refused.
  const seen = judge({ w12: body("w12", W.line, Array.from({ length: 51 }, (_, k) => [2 * k, OWN(2 * k) + (2 * k >= 80 ? 2 : 0), "guess", "x"])) }, { features, readings: { w1: (s, p) => (p[0] >= 80 ? { ground: UPPER(p[0]) } : UPPER(p[0])), w12: (s, p) => (p[0] >= 80 ? OWN(p[0]) : UPPER(p[0])) } });
  assert.match(seen.failures[0] ?? "", /where the derive step truly measured w12, the profile must agree within STACKED_M \(1 m\): at 80 m measured 14\.4 m \(its deck\), the profile 16\.4 m: 2 m apart/u);
});

test("a ground road under a deck with a profile is planned as a deck: drawn at the profile, joined to the decks at both its ends; an open ground road's profile refused", () => {
  // w6: a ground road in the map (no bridge, no layer) from x 0 to 60 under w1, between the lower decks w5 (x -60 to 0) and w7 (x 60 to 120), all 3 m off w1's line.
  const A = feature("w5", [[-60, 3], [0, 3]], { layer: "1" });
  const R = { source_key: "w6", line: [[0, 3], [60, 3]], tags: { highway: "primary", width: "12" } };
  const C = feature("w7", [[60, 3], [120, 3]], { layer: "1" });
  const features = [U, A, R, C, G];
  const readings = { w1: (s, p) => UPPER(p[0]), w5: (s, p) => OWN(p[0]), w7: (s, p) => OWN(p[0]) };
  const profile = body("w6", R.line, Array.from({ length: 31 }, (_, k) => [2 * k, Math.round(OWN(2 * k) * 1000) / 1000, "seen", "the deck's top less 8 m (a published separation)"]));
  const r = judge({ w6: profile }, { features, readings });
  assert.deepEqual(r.failures, []);
  const p = r.plan("w6");
  assert.deepEqual([p.reason, p.measurement.source, p.status], ["profile", "profile", "guess"]);
  assert.ok(p.parts?.flat().length === p.stations.length, "drawn all along");
  for (const x of p.stations) assert.ok(Math.abs(x.z - OWN(x.p[0])) < 1e-6, `w6 at ${x.s}: ${x.z}, the profile ${OWN(x.p[0])}`);
  assert.deepEqual(p.joins.map((j) => j.status), ["joint", "joint"], JSON.stringify(p.joins));
  // The decks it joins meet it at its height: no step at either joint.
  const endOf = (key, side) => (side ? r.plan(key).stations.at(-1) : r.plan(key).stations[0]);
  assert.ok(Math.abs(endOf("w5", 1).z - p.stations[0].z) < 0.06, `w5 ${endOf("w5", 1).z}, w6 ${p.stations[0].z}`);
  assert.ok(Math.abs(endOf("w7", 0).z - p.stations.at(-1).z) < 0.06, `w7 ${endOf("w7", 0).z}, w6 ${p.stations.at(-1).z}`);
  // Without its profile it stays a ground road: no deck planned for it.
  const none = judge({}, { features, readings });
  assert.equal(none.plan("w6"), undefined);
  // An open ground road's profile (w9, under nothing) refused beside it, by name.
  const open = judge({ w6: profile, w9: body("w9", G.line, [[0, 1, "guess", "x"], [50, 1, "guess", "x"]]) }, { features, readings });
  assert.deepEqual(open.failures, ["9C/decks/w9/profile.json: w9 is a ground road in the map that no deck on a higher layer covers: a profile gives the heights of a deck, or of a ground road under one; this road's are the ground's"]);
});

test("covered as the hidden rule says: a ground road only running onto a deck at its end node (R3), or under a deck on its own layer, or only outside the place, is not under a deck: its profile refused", () => {
  // R3 (the review's): an open road (layer 0) from x -80 running onto w1 (layer 2) at w1's first node.
  const R = { source_key: "w20", line: [[-80, 0], [0, 0]], tags: { highway: "primary", width: "12" } };
  const r3 = judge({ w20: body("w20", R.line, Array.from({ length: 41 }, (_, k) => [2 * k, 5, "guess", "x"])) }, { features: [U, R], readings: { w1: (s, p) => UPPER(p[0]) } });
  assert.match(r3.failures[0] ?? "accepted", /^9C\/decks\/w20\/profile\.json: w20 is a ground road in the map that no deck on a higher layer covers/u);
  // A ground road (layer 0) under a deck on layer 0 (a bridge with no layer tag) all along: not a higher layer.
  const D0 = feature("w21", [[0, 200], [100, 200]]);
  const R0 = { source_key: "w22", line: [[10, 203], [90, 203]], tags: { highway: "primary", width: "12" } };
  const same = judge({ w22: body("w22", R0.line, [[0, 1, "guess", "x"], [80, 1, "guess", "x"]]) }, { features: [D0, R0], readings: { w21: () => 9 } });
  assert.match(same.failures[0] ?? "accepted", /w22 is a ground road in the map that no deck on a higher layer covers/u);
  // The same road under it on layer -1: accepted.
  const lower = judge({ w22: body("w22", R0.line, [[0, 1, "guess", "x"], [80, 1, "guess", "x"]]) }, { features: [D0, { ...R0, tags: { ...R0.tags, layer: "-1" } }], readings: { w21: () => 9 } });
  assert.deepEqual(lower.failures, []);
  // The same road on layer -1 running on to x 190, the place only from x 120: covered only outside the place, refused.
  const long = { ...R0, line: [[10, 203], [190, 203]], tags: { ...R0.tags, layer: "-1" } };
  assert.match(judge({ w22: body("w22", long.line, [[0, 1, "guess", "x"], [180, 1, "guess", "x"]]) }, { features: [D0, long], readings: { w21: () => 9 }, inPlace: (p) => p[0] >= 120 }).failures[0] ?? "accepted", /w22 is a ground road in the map that no deck on a higher layer covers/u);
});

// Where a ground road with a hand profile lies on the ground (docs/DECKS.md,
// Graded where it lies on the ground): made-up lines over a flat survey at 10 m.
test("groundedRuns: from an end while within [survey − move limit, survey + 0.05]; never mid-way; both ends apart refused by name", () => {
  const line = [[0, 0], [100, 0]];
  const surveyAt = () => 10;
  const runs = (z) => groundedRuns({ key: "w1", line, stations: Array.from({ length: 51 }, (_, k) => [2 * k, z(2 * k)]), surveyAt, moveLimit: 2 });
  // On the ground, then a cut 1.5 m deep, then up onto a deck from s 60 (back over the survey + 0.05 past s 67.75): graded 0 to 66.
  assert.deepEqual(runs((s) => (s <= 60 ? 10 - 1.5 * Math.min(1, s / 20) : 8.5 + (s - 60) * 0.2)), [{ from_m: 0, to_m: 66 }]);
  // A raised way crossing the band mid-way only (up from 14 m, down to 5 m and up again): none.
  assert.deepEqual(runs((s) => 14 - 9 * Math.max(0, 1 - Math.abs(s - 50) / 20)), []);
  // Deeper than the move limit at its start: none.
  assert.deepEqual(runs((s) => 7.5 + s * 0.1), []);
  // Within it all along: the whole line.
  assert.deepEqual(runs(() => 10.02), [{ from_m: 0, to_m: 100 }]);
  // On the ground at both ends, raised between: refused, named.
  assert.throws(() => runs((s) => 10 + 5 * Math.max(0, 1 - Math.abs(s - 50) / 30)), /w1: a ground road with a hand profile on the ground at both ends/u);
});
