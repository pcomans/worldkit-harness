// Decks (docs/DECKS.md): the stations and the derive step's accumulator on
// made-up points; every trust rule at and just past its boundary; the
// build's plan (measured, joined, a road's end, the guess rule and its
// clearance, free ends, shared nodes, on the ground, the map newer, a line
// changed, unchecked sources, needs design, landmarks); the slab as a
// closed solid; smears and the judged moves; the decks file and the tree;
// the finder's family; a tile without decks byte for byte as before.

import assert from "node:assert/strict";
import test from "node:test";

import { mkdirSync } from "node:fs";
import { join } from "node:path";

import { readDecks, scanTree, writeDecksFiles } from "../pipeline/lib/world-tree.mjs";
import { temporaryDir } from "./helpers.mjs";
import {
  CLEARANCE_M, DECKS_FORMAT, DECK_GRADE, DECK_METHOD_VERSION, SMOOTH_M, END_JOIN_M, FADE_M, JOINT_STEP_M, ON_GROUND_MIN_STATIONS, ON_GROUND_SHARE, SEEN_MARGIN_M, UNDER_GROUND_M, DECK_THICKNESS_M, END_ABOVE_M, END_BLEND_M, JOIN_MAX_M, MIN_DECK_DENSITY, MIN_GROUND_DENSITY, SMEAR_M, STACKED_M, STATION_M, TRANSITION_MARGIN, UNSUPPORTED_M,
  clearanceOf, corridorCells, createDeckAccumulator, deckMesh, deckText, decksOnGround, findSmears, groundSeenIndex, judgeStations, lineDigest, planDecks, smearAt, stationsOf, validateDecks,
} from "../pipeline/lib/decks.mjs";
import { deckSuspects, joinSuspects } from "../pipeline/lib/suspects.mjs";

const near = (a, b, tol = 1e-6, why = "") => assert.ok(Math.abs(a - b) <= tol, `${why}: ${a}, not ${b}`);

// A station row as the decks file holds it: [s, deck returns, deck median, p10, p90, ground returns, ground median].
const row = (s, { deck = null, n = 0, spread = 0.1, ground = null, g = 0 } = {}) => [s, n, n ? deck : null, n ? deck - spread / 2 : null, n ? deck + spread / 2 : null, g, g ? ground : null];
const AREA = STATION_M * 6; // a station's strip on a 6 m way
const entryOf = (line, rows, over = {}) => ({ source_key: "w1", line_digest: lineDigest(line), width_m: 6, corridor_m: 13, stations: rows, unseen: [], unchecked_sources: [], ...over });

test("stations: every STATION_M and the end; extras (shared nodes, crossings) added, never replacing a measured one", () => {
  const st = stationsOf([[0, 0], [5, 0]]);
  assert.deepEqual(st.map((x) => x.s), [0, 2, 4, 5]);
  assert.deepEqual(st[1].p, [2, 0]);
  assert.deepEqual(st[1].dir, [1, 0]);
  assert.deepEqual(stationsOf([[0, 0], [5, 0]], [2.1, 4, 9]).map((x) => x.s), [0, 2, 2.1, 4, 5]);
  assert.deepEqual(stationsOf([[0, 0], [3, 0], [3, 4]]).map((x) => [x.s, ...x.p]), [[0, 0, 0], [2, 2, 0], [4, 3, 1], [6, 3, 3], [7, 3, 4]]);
  // The corridor: cells whose middle lies within the distance.
  assert.deepEqual(corridorCells([[0, 0.5], [3, 0.5]], 0.5).map(([i, j]) => `${i},${j}`), ["-1,0", "0,0", "1,0", "2,0", "3,0"]);
  assert.deepEqual(corridorCells([[0, 0.5], [3, 0.5]], 0.49).map(([i, j]) => `${i},${j}`), ["0,0", "1,0", "2,0"]);
});

test("the accumulator: deck and ground returns per station strip, the corridor's cells with no ground return, sources", () => {
  const line = [[0, 0], [10, 0]];
  const acc = createDeckAccumulator([{ key: "w1", line, width_m: 4, inPlace: () => true }], 2);
  // A deck over x 0 to 10 at 5 m; ground everywhere round it but x 4 to 6 under it.
  for (let x = 0.25; x < 10; x += 0.5) for (let y = -1.75; y < 2; y += 0.5) acc.add(x, y, 5, 17, 0);
  for (let x = -12.75; x < 23; x += 0.5) for (let y = -12.75; y < 13; y += 0.5) if (x < 4 || x > 6 || Math.abs(y) > 2) acc.add(x, y, 1, 2, 1);
  acc.add(5, 2.5, 9, 17, 0); // outside the strip (half width 2): not read
  acc.add(5, 0, 9, 1, 0); // another class: not read
  const [e] = acc.measure({ unchecked: [{ index: 1, name: "tile-b" }] });
  assert.equal(e.source_key, "w1");
  assert.deepEqual(e.stations.map((r) => r[0]), [0, 2, 4, 6, 8, 10]);
  // Station 4 reads x 3 to 5: 4 columns × 8 rows of deck returns, ground at x 3.25 and 3.75 only.
  const s4 = e.stations[2];
  assert.deepEqual(s4.slice(0, 7), [4, 32, 5, 5, 5, 16, 1]);
  // At the line's start half a strip: x 0 to 1.
  assert.equal(e.stations[0][1], 16);
  // Unseen: the cells x 4 and 5 (middles 4.5, 5.5) of the rows -2 to 1 (under the deck).
  assert.deepEqual(e.unseen, [[-2, 4, 5], [-1, 4, 5], [0, 4, 5], [1, 4, 5]]);
  assert.deepEqual(e.unchecked_sources, ["tile-b"]);
  assert.equal(e.corridor_m, 12);
  validateDecks({ format: "world-harness/decks", version: 1, method: { version: DECK_METHOD_VERSION }, survey: { id: "s", flown: "2024-01-01", vertical_datum: "NAVD88", credit: "c" }, square: "", station_fields: ["s", "deck_returns", "deck_m", "deck_p10_m", "deck_p90_m", "ground_returns", "ground_m"], decks: [{ ...e, beyond: [] }] }, "file");
});

test("the decks file: refused when a station is out of order, a count disagrees with its heights, a field is missing or extra", () => {
  const line = [[0, 0], [10, 0]];
  const body = (decks) => ({ format: "world-harness/decks", version: 1, method: { version: DECK_METHOD_VERSION }, survey: { id: "s", flown: "2024-01-01", vertical_datum: "NAVD88", credit: "c" }, square: "", station_fields: ["s", "deck_returns", "deck_m", "deck_p10_m", "deck_p90_m", "ground_returns", "ground_m"], decks });
  const good = entryOf(line, [row(0, { deck: 5, n: 50 }), row(2, { deck: 5, n: 50 })], { beyond: [] });
  validateDecks(body([good]), "f");
  assert.throws(() => validateDecks(body([{ ...good, stations: [good.stations[1], good.stations[0]] }]), "f"), /its along position in order/u);
  assert.throws(() => validateDecks(body([{ ...good, stations: [[0, 3, null, null, null, 0, null]] }]), "f"), /measured together with its returns/u);
  assert.throws(() => validateDecks(body([{ ...good, stations: [[0, 0, null, null, null, 4, null]] }]), "f"), /the ground's height is measured with its returns/u);
  assert.throws(() => validateDecks(body([{ ...good, stations: [[0, 3, 5, 6, 7, 0, null]] }]), "f"), /p10 ≤ median ≤ p90/u);
  const { unseen: _, ...missing } = good;
  assert.throws(() => validateDecks(body([missing]), "f"), /needs exactly/u);
  assert.throws(() => validateDecks(body([{ ...good, extra: 1 }]), "f"), /needs exactly/u);
  assert.throws(() => validateDecks({ ...body([good]), method: { version: 2 } }, "f"), /method version 2/u);
  assert.throws(() => validateDecks(body([{ ...good, source_key: "n1" }]), "f"), /a way's map key/u);
});

test("trust: returns per square metre, one level, a spike, the ground from an end only; each at its boundary", () => {
  const atDensity = (d) => Math.ceil(d * AREA);
  const judge = (rows) => judgeStations({ width_m: 6, stations: rows });
  // MIN_DECK_DENSITY: at it measured, one return less not (few returns).
  const enough = judge([row(0, { deck: 5, n: atDensity(MIN_DECK_DENSITY) })]);
  assert.deepEqual([enough[0].status, enough[0].z], ["deck", 5]);
  const few = judge([row(0, { deck: 5, n: atDensity(MIN_DECK_DENSITY) - 1 })]);
  assert.deepEqual([few[0].status, few[0].why], ["none", "few returns"]);
  // STACKED_M: at it one level, past it two.
  assert.equal(judge([row(0, { deck: 5, n: 200, spread: STACKED_M })])[0].status, "deck");
  const stacked = judge([row(0, { deck: 5, n: 200, spread: STACKED_M + 0.002 })]);
  assert.deepEqual([stacked[0].status, stacked[0].why], ["none", "stacked"]);
  // A spike: off its neighbours' median by more than DECK_GRADE × STATION_M.
  const flat = (k, z = 5) => row(2 * k, { deck: z, n: 200 });
  const ok = judge([flat(0), flat(1), flat(2), flat(3, 5 + DECK_GRADE * STATION_M), flat(4), flat(5), flat(6)]);
  assert.ok(ok.every((r) => r.status === "deck"));
  const spike = judge([flat(0), flat(1), flat(2), flat(3, 5 + DECK_GRADE * STATION_M + 0.01), flat(4), flat(5), flat(6)]);
  assert.deepEqual(spike.map((r) => r.status), ["deck", "deck", "deck", "none", "deck", "deck", "deck"]);
  assert.equal(spike[3].why, "spike");
  // A steady grade is no spike.
  assert.ok(judge([0, 1, 2, 3, 4, 5, 6].map((k) => flat(k, 5 + 0.14 * 2 * k))).every((r) => r.status === "deck"));
  // The ground: no deck return, MIN_GROUND_DENSITY of ground, from an end of the way.
  const ground = (s, g = atDensity(MIN_GROUND_DENSITY)) => row(s, { ground: 1, g });
  const ends = judge([ground(0), ground(2), flat(2), flat(3), ground(8), flat(5), ground(12)]);
  assert.deepEqual(ends.map((r) => r.status), ["ground", "ground", "deck", "deck", "none", "deck", "ground"]);
  assert.equal(ends[4].why, "no deck returns");
  assert.equal(judge([ground(0, atDensity(MIN_GROUND_DENSITY) - 1)])[0].status, "none");
  // Any deck return: not the ground.
  assert.equal(judge([row(0, { deck: 5, n: 1, ground: 1, g: 500 })])[0].status, "none");
});

// A small network: w10 a ground street from (-20, 0) to (0, 0); w11 a deck
// way from (0, 0) to (100, 0); w12 a ground street from (100, 0) to (120,
// 0); w13 a ground street under w11 at x 50, from (50, -20) to (50, 20).
// The ground is flat at 10 m.
const feature = (key, line, tags) => ({ source_key: key, line, tags });
const deckWay = (key, line, tags = { highway: "residential", bridge: "yes" }, width = 6) => ({ feature: feature(key, line, tags), key, reason: "bridge", width_m: width, drawn: true, road_class: "vehicle" });
const flatGround = () => 10;
const plan = (decks, over = {}) => planDecks({ decks, groundAt: flatGround, surveyAt: flatGround, inPlace: () => true, ...over });

test("a long guessed deck is the same past an end's reach, whatever its road was moved by there; a short one is straight between its roads", () => {
  // Two ways of one bridge. A block holds the road at one end only: at the
  // other it has the survey, not what the fit makes of the road.
  const heights = (length, moved) => {
    const lines = [[[0, 0], [length / 2, 0]], [[length / 2, 0], [length, 0]]];
    const roadAt = new Map([["0,0", ["w8"]], [`${length},0`, ["w9"]]]);
    const surveyAt = ([x]) => 10 + x / 100;
    const { decks } = plan(lines.map((line, k) => deckWay(`w${k + 1}`, line)), { roadAt, surveyAt, groundAt: (p) => surveyAt(p) + (p[0] === 0 ? moved[0] : p[0] === length ? moved[1] : 0) });
    return new Map(decks.flatMap((d) => d.stations.map((st) => [st.p[0], st.z])));
  };
  const [west, east] = [heights(1000, [0.4, 0]), heights(1000, [0, -0.6])];
  for (const [x, z] of west) if (x >= FADE_M + STATION_M && x <= 1000 - FADE_M - STATION_M) near(z, east.get(x), 1e-6, `at ${x} m`);
  near(west.get(0), 10.4);
  near(west.get(1000), 20);
  near(east.get(1000), 19.4);
  const short = heights(FADE_M - 10, [0.4, -0.6]);
  const last = short.get(FADE_M - 10);
  for (const [x, z] of short) near(z, 10.4 + ((last - 10.4) * x) / (FADE_M - 10), 1e-6, `at ${x} m of the short one`);
});
test("where a road's move ends, no other moves it on: a viaduct with a ramp every 50 m, and a network elsewhere", () => {
  // Through the ramps' joints one end's move would run on from ramp to ramp.
  const viaduct = (x0, id) => {
    const at = (k) => [x0 + 50 * k, 0];
    const ways = Array.from({ length: 12 }, (_, k) => [`w${id + k}`, [at(k), at(k + 1)]]).concat(Array.from({ length: 11 }, (_, k) => [`w${id + 20 + k}`, [at(k + 1), [at(k + 1)[0], 40]]]));
    return { ways, ends: [at(0), at(12), ...Array.from({ length: 11 }, (_, k) => [at(k + 1)[0], 40])] };
  };
  const [here, there] = [viaduct(0, 100), viaduct(5000, 200)];
  const heights = (moved) => {
    const roadAt = new Map([...here.ends, ...there.ends].map((p, k) => [`${p[0]},${p[1]}`, [`w${k + 1}`]]));
    const { decks } = plan([...here.ways, ...there.ways].map(([key, line]) => deckWay(key, line)), { roadAt, surveyAt: ([x]) => 10 + x / 300, groundAt: (p) => 10 + p[0] / 300 + moved(p) });
    return decks.flatMap((d) => d.stations.filter((st) => st.p[0] <= 100).map((st) => [d.key, st.p, st.z]));
  };
  const own = ([x]) => 0.3 + (x % 70) / 100;
  assert.deepEqual(heights((p) => (p[0] < 300 ? own(p) : 0)), heights((p) => (p[0] < 300 ? own(p) : 1)));
});
const ROADS = new Map([["0,0", ["w10"]], ["100,0", ["w12"]]]);
const W11 = [[0, 0], [100, 0]];

test("the guess rule: ends at the ground roads they meet, straight between, raised to clear the way under it", () => {
  const under = new Map([["w11", [{ s: 50, key: "w13", ground_m: 10, clearance_m: CLEARANCE_M.vehicle, maxheight: null }]]]);
  const [p] = plan([deckWay("w11", W11)], { roadAt: ROADS, under }).decks;
  assert.equal(p.status, "guess");
  const z = (s) => p.stations.find((x) => Math.abs(x.s - s) < 1e-9).z;
  // Its ends at the roads' 10 m; over w13 the clearance and the slab.
  near(z(0), 10, 1e-9, "start");
  near(z(100), 10, 1e-9, "end");
  near(z(50), 10 + CLEARANCE_M.vehicle + DECK_THICKNESS_M, 1e-9, "over the way");
  // Falling from there at the class's grade (residential 15 %, less the margin) until it meets the straight line.
  near(z(40), 10 + CLEARANCE_M.vehicle + DECK_THICKNESS_M - (0.15 - TRANSITION_MARGIN) * 10, 1e-9, "10 m off");
  assert.equal(z(10), 10, "deck w11 (a guess raised over w13): its station 10 m along moved off the straight line between its road ends (a guess must not be smoothed)");
  assert.equal(p.lists.raised, true);
  assert.deepEqual(p.lists.clearances.map((c) => [c.key, c.underside_m]), [["w13", CLEARANCE_M.vehicle]]);
  assert.equal(p.lists.shares.guess, Math.round((1 - 2 / p.stations.length) * 1000) / 1000);
  assert.equal(p.lists.needs_design, "unsupported");
  assert.match(deckText(p), /a guess \(no measurement\): its ends at the ground road they meet, straight between, raised to clear the ways under it; unsupported, needs design/u);
  // A maxheight is the way's own clearance.
  assert.equal(clearanceOf({ highway: "residential", maxheight: "3.2" }), 3.2);
  assert.equal(clearanceOf({ highway: "residential" }), CLEARANCE_M.vehicle);
  assert.equal(clearanceOf({ highway: "footway" }), CLEARANCE_M.other);
  // Without the way under it: flat at its ends' height, nothing raised, not above the ground: no design needed.
  const [flat] = plan([deckWay("w11", W11)], { roadAt: ROADS }).decks;
  assert.ok(flat.stations.every((x) => x.z === 10) && flat.lists.raised === false && flat.lists.needs_design === null);
});

test("the network: shared nodes take one height; an end with nothing fixed keeps its neighbour's; a part with nothing fixed reads the survey at its free ends", () => {
  // w11 from (0, 0) to (50, 0), w14 from (50, 0) to (100, 0): one deck in two ways; roads at 0 (height 10) and 100 (height 14).
  const ground = (p) => (p[0] >= 100 ? 14 : 10);
  const decks = plan([deckWay("w11", [[0, 0], [50, 0]]), deckWay("w14", [[50, 0], [100, 0]])], { roadAt: ROADS, groundAt: ground }).decks;
  const [a, b] = decks;
  near(a.stations.at(-1).z, 12, 1e-6, "the shared node: straight from 10 to 14");
  near(b.stations[0].z, 12, 1e-6, "the same node in the other way");
  // One end on a road, the other free: flat at the road's height.
  const [free] = plan([deckWay("w11", W11)], { roadAt: new Map([["0,0", ["w10"]]]) }).decks;
  assert.ok(free.stations.every((x) => Math.abs(x.z - 10) < 1e-6));
  // Nothing fixed: its free ends read the survey (a guess), straight between.
  const [loose] = plan([deckWay("w11", W11)], { surveyAt: (p) => 10 + p[0] / 10 }).decks;
  near(loose.stations[0].z, 10, 1e-9, "survey at its start");
  near(loose.stations.at(-1).z, 20, 1e-9, "survey at its end");
  near(loose.stations[25].z, 15, 1e-6, "straight between");
  // No survey either: not drawn, said.
  const [none] = plan([deckWay("w11", W11)], { surveyAt: () => null, groundAt: () => null }).decks;
  assert.deepEqual([none.status, none.why], ["not_drawn", "no height: nothing measured, and no ground road or survey at its ends"]);
});

test("a measured deck: the trusted stations hold, gaps joined straight, a road's end gives its height and lets the measured stations near it go; listed", () => {
  // 51 stations every 2 m; the deck at 10 + 4 sin; station 30 m stacked, 60–90 m few returns (a 30 m gap: a guess, not joined).
  const top = (s) => 10 + 4 * Math.sin((Math.PI * s) / 100);
  const rows = Array.from({ length: 51 }, (_, k) => {
    const s = 2 * k;
    if (s === 30) return row(s, { deck: top(s), n: 200, spread: 3 });
    if (s > 60 && s < 92) return row(s, { deck: top(s), n: 3 });
    return row(s, { deck: top(s), n: 200 });
  });
  const entries = new Map([["w11", entryOf(W11, rows, { source_key: "w11" })]]);
  const [p] = plan([deckWay("w11", W11)], { entries, flown: "2024-01-01", roadAt: new Map([["0,0", ["w10"]]]), groundAt: () => 10.5 }).decks;
  assert.equal(p.status, "measured");
  const at = (s) => p.stations.find((x) => Math.abs(x.s - s) < 1e-9);
  // Its measured height, within SMOOTH_M (smoothProfiles).
  assert.equal(at(20).kind, "measured");
  near(at(20).z, top(20), SMOOTH_M + 1e-9, "measured");
  assert.equal(at(30).kind, "joined");
  near(at(30).z, (top(28) + top(32)) / 2, SMOOTH_M + 1e-9, "joined straight (within SMOOTH_M)");
  assert.equal(at(70).kind, "guess", "a gap longer than JOIN_MAX_M");
  assert.ok(92 - 60 > JOIN_MAX_M);
  // The road's end: 10.5 m, the measured stations within END_BLEND_M let go.
  assert.deepEqual([at(0).kind, at(0).z, at(0).measured_m], ["road_end", 10.5, top(0)]);
  assert.ok([2, 4, 6, 8].every((s) => at(s).kind === "joined" && at(s).let_go_m === top(s)));
  assert.equal(at(END_BLEND_M).kind, "measured");
  assert.equal(p.lists.let_go.stations, 4);
  assert.deepEqual(p.measurement.failures, { stacked: 1, "few returns": 15 });
  assert.match(deckText(p), /measured \(the survey's bridge-deck returns, flown 2024-01-01\)/u);
  assert.match(deckText(p), /stations not trusted: 1 stacked, 15 few returns/u);
  assert.match(deckText(p), /4 measured stations within 10 m of a road's end let go/u);
  // Its ends: at the road on the ground, the free one (100 m) measured under the ground there (10.5): neither listed above it.
  assert.deepEqual(p.lists.ends.map((e) => e.over_ground_m), [0, -0.5]);
  assert.deepEqual(p.lists.ends_above, []);
  // With the ground lower, the free end stands over it, listed past END_ABOVE_M.
  const [high] = plan([deckWay("w11", W11)], { entries, flown: "2024-01-01", roadAt: new Map([["0,0", ["w10"]]]), groundAt: (q) => (q[0] > 99 ? 10 - END_ABOVE_M - 0.01 : 10.5) }).decks;
  assert.deepEqual(high.lists.ends_above.map((e) => e.over_ground_m), [END_ABOVE_M + 0.01]);
});

test("a measurement not read: the line or width changed, a source not checked, the map newer with no deck there; the ground measured along the whole way: a ground road", () => {
  const rows = Array.from({ length: 51 }, (_, k) => row(2 * k, { deck: 15, n: 200 }));
  const read = (entry, way = deckWay("w11", W11), over = {}) => plan([way], { entries: new Map([["w11", entry]]), flown: "2024-01-01", ...over }).decks[0];
  assert.equal(read(entryOf(W11, rows)).status, "measured");
  const moved = read(entryOf(W11, rows), deckWay("w11", [[0, 0], [100, 1]]));
  assert.deepEqual([moved.status, moved.measurement.unread], ["guess", "its line changed since it was measured"]);
  assert.match(read(entryOf(W11, rows, { width_m: 4 })).measurement.unread, /its width changed since it was measured \(4 m then, 6 m now\)/u);
  assert.match(read(entryOf(W11, rows, { unchecked_sources: ["tile-x.las"] })).measurement.unread, /measured with points of tile-x\.las, whose ground could not be checked/u);
  // The map newer: with no deck return, not measured; with deck returns the measurement stands.
  const newer = () => "its start_date 2030 is after the survey was flown (2024-01-01)";
  const groundRows = Array.from({ length: 51 }, (_, k) => row(2 * k, { ground: 10, g: 100 }));
  const n = read(entryOf(W11, groundRows), deckWay("w11", W11), { newer });
  assert.deepEqual([n.status, n.measurement.unread], ["guess", "the map says it is newer than the survey (its start_date 2030 is after the survey was flown (2024-01-01)), and the survey has no deck there"]);
  assert.equal(read(entryOf(W11, rows), deckWay("w11", W11), { newer }).status, "measured");
  // The ground along it: a ground road, the same in decksOnGround (which the build reads before its structures).
  const g = read(entryOf(W11, groundRows));
  assert.equal(g.status, "on_ground");
  assert.deepEqual([...decksOnGround([deckWay("w11", W11)], new Map([["w11", entryOf(W11, groundRows)]]), { flown: "2024-01-01" }).keys()], ["w11"]);
  // Under ON_GROUND_SHARE of its stations on the ground (the rest nothing): a guess.
  const mostly = groundRows.map((r, k) => (k > 25 && k < 51 ? row(r[0]) : r));
  assert.equal(read(entryOf(W11, mostly)).status, "guess");
});

test("not drawn: a class the build draws as nothing, a way outside the place; needs design: unsupported, a landmark", () => {
  const construction = { ...deckWay("w11", W11, { highway: "construction", bridge: "yes" }), drawn: false };
  const [c] = plan([construction]).decks;
  assert.deepEqual([c.status, c.why], ["not_drawn", "highway=construction is drawn as nothing (classify.mjs)"]);
  const [out] = plan([deckWay("w11", W11)], { inPlace: () => false }).decks;
  assert.deepEqual([out.status, out.why], ["not_drawn", "it lies outside the place"]);
  // Over the ground by more than UNSUPPORTED_M: unsupported; at it, not.
  const at = (h) => plan([deckWay("w11", W11)], { surveyAt: () => 10 + h }).decks[0].lists.needs_design;
  assert.equal(at(UNSUPPORTED_M), null);
  assert.equal(at(UNSUPPORTED_M + 0.01), "unsupported");
  const landmark = plan([deckWay("w11", W11)], { surveyAt: () => 10 + 0.5, landmarks: new Map([["w11", { reason: "the island's bridge", folder: "x/spots/deck.w11" }]]) }).decks[0];
  assert.equal(landmark.lists.needs_design, "landmark");
  assert.match(deckText(landmark), /a landmark, needs design \(x\/spots\/deck\.w11: the island's bridge\)/u);
});

test("the slab: a closed solid of the deck's width and thickness, ends capped where asked, drawn over the ground where it lies on it", () => {
  const [p] = plan([deckWay("w11", [[0, 0], [10, 0], [20, 5]])], { surveyAt: () => 20, groundAt: () => 10 }).decks;
  const mesh = deckMesh(p);
  const volume = (m) => m.groups.flatMap((g) => g.triangles).reduce((sum, [a, b, c]) => {
    const [p0, p1, p2] = [a, b, c].map((v) => m.positions[v]);
    return sum + (p0[0] * (p1[1] * p2[2] - p1[2] * p2[1]) - p0[1] * (p1[0] * p2[2] - p1[2] * p2[0]) + p0[2] * (p1[0] * p2[1] - p1[1] * p2[0])) / 6;
  }, 0);
  const length = 10 + Math.hypot(10, 5);
  // Mitred at the bend: the volume of the strip along its centre line, within the bend's error.
  near(Math.abs(volume(mesh)), length * 6 * DECK_THICKNESS_M, 2, "volume");
  assert.ok(volume(mesh) > 0, "wound outwards (a closed solid's signed volume is its volume)");
  // Every edge shared by exactly two triangles: closed.
  const edges = new Map();
  for (const [a, b, c] of mesh.groups.flatMap((g) => g.triangles)) for (const [u, v] of [[a, b], [b, c], [c, a]]) {
    const k = `${Math.min(u, v)},${Math.max(u, v)}`;
    edges.set(k, (edges.get(k) ?? 0) + 1);
  }
  assert.ok([...edges.values()].every((n) => n === 2));
  // Without its caps: open at both ends.
  const open = deckMesh(p, { caps: [false, false] });
  assert.equal(open.groups.flatMap((g) => g.triangles).length, mesh.groups.flatMap((g) => g.triangles).length - 4);
  // A deck at the ground's height is drawn DRAW_OVER_GROUND_M over it.
  const [low] = plan([deckWay("w11", W11)], { surveyAt: () => 10, groundAt: () => 10 }).decks;
  assert.ok(Math.min(...deckMesh(low).positions.map((q) => q[1])) > 10 - DECK_THICKNESS_M);
  assert.ok(deckMesh(low).positions.some((q) => Math.abs(q[1] - 10.05) < 1e-9));
});

test("smears: a run with no ground return between measured ground, rising more than SMEAR_M towards a deck over it; judged against the line", () => {
  const way = { key: "w13", line: [[50, -20], [50, 20]], half_m: 3, from_m: 0, to_m: 40, by: ["w11"] };
  // Unseen within |y| < 4; the survey a hump of 4 m there over 10 m elsewhere.
  const seenAt = (p) => (Math.abs(p[1]) < 4 ? false : true);
  const hump = (h) => (p) => 10 + h * Math.max(0, 1 - Math.abs(p[1]) / 4);
  const [m] = findSmears([way], { seenAt, surveyAt: hump(4), deckOver: () => 16 });
  assert.deepEqual([m.key, m.worst.excess_m, m.worst.line_m, m.worst.survey_m], ["w13", 4, 10, 14]);
  near(m.excess(20), 4, 1e-9, "at the middle");
  near(m.excess(19), 3, 1e-9, "a metre off");
  // At SMEAR_M not a smear; just past it, one.
  assert.equal(findSmears([way], { seenAt, surveyAt: hump(SMEAR_M), deckOver: () => 16 }).length, 0);
  assert.equal(findSmears([way], { seenAt, surveyAt: hump(SMEAR_M + 0.01), deckOver: () => 16 }).length, 1);
  // No deck over it, or the deck under the survey's top, or the ground seen: none.
  assert.equal(findSmears([way], { seenAt, surveyAt: hump(4), deckOver: () => null }).length, 0);
  assert.equal(findSmears([way], { seenAt, surveyAt: hump(4), deckOver: () => 9 }).length, 0, "the deck under the survey all along the run");
  assert.equal(findSmears([way], { seenAt, surveyAt: hump(4), deckOver: (p) => (Math.abs(p[1] - 3) < 0.3 ? 12 : null) }).length, 1, "a deck over the survey near the run's edge, not at its worst point");
  assert.equal(findSmears([way], { seenAt: () => true, surveyAt: hump(4), deckOver: () => 16 }).length, 0);
  // Not bounded by measured ground on both sides (unknown past one end): none.
  assert.equal(findSmears([way], { seenAt: (p) => (p[1] >= 4 ? null : Math.abs(p[1]) < 4 ? false : true), surveyAt: hump(4), deckOver: () => 16 }).length, 0);
  // The judged amount: the excess at the point's place along the way, within its half width and the brush's reach.
  const at = smearAt([m], 5);
  near(at([50, 0]), 4, 1e-9, "on the centre line");
  near(at([57.9, 0]), 4, 1e-9, "within half width and reach");
  assert.equal(at([58.1, 0]), 0);
  assert.equal(at([50, 30]), 0);
});

test("the ground seen: inside a deck's corridor seen or not, outside unknown; a changed line read as unknown", () => {
  const line = [[0, 0], [10, 0]];
  const entry = { source_key: "w1", line_digest: lineDigest(line), corridor_m: 3, unseen: [[0, 4, 5], [-1, 4, 5]] };
  const seen = groundSeenIndex([entry], () => line);
  assert.equal(seen([4.5, 0.5]), false);
  assert.equal(seen([3.5, 0.5]), true);
  assert.equal(seen([4.5, 5]), null);
  assert.equal(groundSeenIndex([entry], () => [[0, 0], [10, 1]])([4.5, 0.5]), null);
});

test("the finder's decks: one entry per deck; measured faults ranked, guesses and needs design flags", () => {
  const lists = (over = {}) => ({ shares: { measured: 0.9, on_ground: 0, joined: 0.1, road_end: 0, guess: 0 }, raised: false, length_m: 100, above_ground_m: 12, ends: [], ends_above: [{ over_ground_m: 3 }], let_go: null, clearances: [], needs_design: "unsupported", ...over });
  const decks = {
    decks: [
      { key: "w1", name: "A Bridge", highway: "residential", status: "measured", at: [10, -20], measurement: { unread: null }, lists: lists({ let_go: { stations: 3, largest_m: 1.2 }, clearances: [{ key: "w9", underside_m: 3, clearance_m: 4.5, maxheight: null }] }) },
      { key: "w2", name: null, highway: "service", status: "guess", at: [0, 0], measurement: null, lists: lists({ needs_design: null, above_ground_m: 1, ends_above: [] }) },
      { key: "w3", name: null, highway: "footway", status: "on_ground", why: "the survey has no deck", at: [0, 0] },
      { key: "w4", name: null, highway: "construction", status: "not_drawn", why: "drawn as nothing", at: [0, 0] },
    ],
    smears: [{ way: "w9", under: ["w1"], excess_m: 4, drawn_m: 10, line_m: 10 }],
  };
  const out = deckSuspects(decks, { deck_off_m: 0.5 });
  const by = (kind, key) => out.filter((s) => s.kind === kind && s.osm[0] === key);
  const [off] = by("deck_off_measured", "w1");
  assert.deepEqual([off.measured, off.magnitude_m], [true, 1.5]);
  assert.match(off.text, /1\.2 m off the deck the survey measured there; w9 under it has 3 m under the deck's slab, 1\.5 m less than its clearance/u);
  const [design] = by("deck_needs_design", "w1");
  assert.deepEqual([design.flag, design.measured, design.tag, design.magnitude_m], [true, false, "unsupported", 12]);
  assert.match(design.text, /unsupported, needs design: it stands up to 12 m over the ground with nothing drawn under it; deck end above ground by 3 m; under it the survey rises 4 m over the measured ground along w9/u);
  assert.equal(by("deck_off_measured", "w2").length, 0, "a guess is never a measured fault");
  assert.match(by("deck_needs_design", "w2")[0].text, /a guess: no measurement used/u);
  assert.equal(by("deck_on_ground", "w3")[0].flag, true);
  assert.equal(out.filter((s) => s.osm[0] === "w4").length, 0);
  assert.equal(out.length, 4, "one entry per deck and kind");
});

test("a road's end: joined within END_JOIN_M of the measured deck there, else not joined and listed; joints and the place's edge are not ends", () => {
  const rows = Array.from({ length: 51 }, (_, k) => row(2 * k, { deck: 14, n: 200 }));
  const entries = new Map([["w11", entryOf(W11, rows, { source_key: "w11" })]]);
  const at = (ground) => plan([deckWay("w11", W11)], { entries, flown: "2024-01-01", roadAt: new Map([["0,0", ["w10"]]]), groundAt: () => ground }).decks[0];
  const joined = at(14 - END_JOIN_M);
  assert.deepEqual([joined.stations[0].kind, joined.stations[0].z, joined.lists.ends_not_joined.length], ["road_end", 14 - END_JOIN_M, 0]);
  const apart = at(14 - END_JOIN_M - 0.01);
  assert.deepEqual([apart.stations[0].kind, apart.stations[0].z], ["measured", 14]);
  // (No road network given: the road does not run on, so nothing is carried.)
  assert.deepEqual(apart.lists.ends_not_joined.map((e) => e.not_joined), [{ roads: ["w10"], ground_m: 12.99, deck_m: 14, apart_m: 1.01, why: "the road does not run on from it: no ground road meets it" }]);
  assert.match(deckText(apart), /a ground road \(w10\) meets its start at world 0, 0 1\.01 m below the deck \(deck 14 m, road 12\.99 m\): not joined: the road does not run on from it/u);
  // Two deck ways joined at a node, the place ending at x 80: their shared node a joint, x 80 the place's edge; the free start an end.
  const decks = plan([deckWay("w11", [[0, 0], [50, 0]]), deckWay("w14", [[50, 0], [100, 0]])], { surveyAt: () => 20, groundAt: () => 10, inPlace: (p) => p[0] <= 80 }).decks;
  assert.deepEqual(decks.map((p) => p.lists.ends.map((e) => e.what)), [["end", "joint"], ["joint", "place_edge"]]);
  assert.deepEqual(decks.map((p) => p.lists.ends_above.length), [1, 0]);
  assert.deepEqual(decks.map((p) => p.lists.leaves_place), [0, 1]);
});

test("a short deck with nothing measured is a guess all along, raised over the road beneath it at the crossing; where the grade cannot hold, it gives way, listed", () => {
  // 20 m between two road ends at 0 m, a road crossing under it at 10 m.
  const under = new Map([["w1", [{ s: 10, key: "w4", ground_m: 0, clearance_m: 4.5, maxheight: null }]]]);
  const [p] = plan([deckWay("w1", [[0, 0], [20, 0]])], { roadAt: new Map([["0,0", ["w2"]], ["20,0", ["w3"]]]), under, groundAt: () => 0, surveyAt: () => 0 }).decks;
  assert.equal(p.status, "guess");
  assert.ok(p.stations.filter((x) => x.kind !== "road_end").every((x) => x.kind === "guess"), p.stations.map((x) => x.kind).join());
  assert.equal(p.lists.shares.joined, 0);
  const at = (s) => p.stations.find((x) => Math.abs(x.s - s) < 1e-9).z;
  assert.equal(at(10), 4.5 + DECK_THICKNESS_M, "the clearance and the slab, at the crossing");
  // Its road ends cannot be reached at the class's grade: let go of the roads' heights, the deck falling at it to its ends
  // (carried on along the roads where they run on: with no road network here, not joined, listed).
  const G = 0.15 - TRANSITION_MARGIN;
  near(at(0), 5.5 - G * 10, 1e-9, "its start let go");
  near(at(20), 5.5 - G * 10, 1e-9, "its end let go");
  assert.deepEqual(p.lists.raise, [{ key: "w4", s: 10, need_m: 5.5, grade: G, limit: G, freed: ["start", "end"] }]);
  assert.deepEqual(p.lists.joins.map((j) => j.status), ["not_joined", "not_joined"]);
  assert.equal(p.lists.clearances[0].underside_m, 4.5);
  assert.match(deckText(p), /raised over w4, falling at 0\.148: its start and end let go of the road's height there \(carried on along the road\)/u);
  // Held by joints with other deck ways (not a road's height alone): the grade gives way, listed.
  const chain = plan([deckWay("w0", [[-20, 0], [0, 0]]), deckWay("w1", [[0, 0], [20, 0]]), deckWay("w5", [[20, 0], [40, 0]])], { roadAt: new Map([["-20,0", ["w2"]], ["40,0", ["w3"]]]), under, groundAt: () => 0, surveyAt: () => 0 }).decks;
  const j1 = chain.find((d) => d.key === "w1");
  assert.deepEqual(j1.lists.raise, [{ key: "w4", s: 10, need_m: 5.5, grade: 0.55, limit: G, gave_way: "grade", by_m: Math.round((0.55 - G) * 1000) / 1000 }]);
  assert.equal(j1.lists.steepest_grade, 0.55);
  assert.match(deckText(j1), /raised over w4 at a grade of 0\.55 \(0\.402 over the drivable 0\.148\): the grade gave way to the clearance/u);
  // A crossing between stations: a station is put there, the clearance met exactly where the road is.
  const off = new Map([["w1", [{ s: 11.3, key: "w4", ground_m: 0, clearance_m: 4.5, maxheight: null }]]]);
  const [q] = plan([deckWay("w1", [[0, 0], [60, 0]])], { roadAt: new Map([["0,0", ["w2"]], ["60,0", ["w3"]]]), under: off, groundAt: () => 0, surveyAt: () => 0 }).decks;
  assert.ok(q.stations.some((x) => x.s === 11.3));
  assert.equal(q.lists.clearances[0].underside_m, 4.5);
  // A crossing off the millimetre on a steep raise: the crossing is put on the station grid (to the mm, as
  // stationsOf puts every station), and the raise and the clearance check read that one station. Between two
  // joints 8 m apart the raise falls at 1.375; read at the exact crossing, 0.4 mm down that fall, the slab's
  // underside was 4.4989 m, listed as 4.499 under a 4.5 m clearance, and the guess not drawn.
  const steep = (s) => plan([deckWay("w0", [[-20, 0], [0, 0]]), deckWay("w1", [[0, 0], [8, 0]]), deckWay("w5", [[8, 0], [28, 0]])], { roadAt: new Map([["-20,0", ["w2"]], ["28,0", ["w3"]]]), under: new Map([["w1", [{ s, key: "w4", ground_m: 0, clearance_m: 4.5, maxheight: null }]]]), groundAt: () => 0, surveyAt: () => 0 }).decks.find((d) => d.key === "w1");
  for (const [s, grid] of [[4.0004, 4], [4.0006, 4.001]]) {
    const d = steep(s);
    assert.ok(d.stations.some((x) => x.s === grid) && !d.stations.some((x) => x.s === s), `${s}: one station, on the grid at ${grid}`);
    assert.equal(d.stations.find((x) => x.s === grid).z, 5.5, `${s}: the clearance and the slab at the crossing's station`);
    assert.deepEqual([d.lists.raise[0].s, d.lists.clearances[0].s, d.lists.clearances[0].underside_m], [grid, grid, 4.5], `${s}: raised and checked at the same station`);
    assert.equal(d.status, "guess", `${s}: drawn`);
  }
  // A drivable grade where it can hold: no giving way listed.
  const [r] = plan([deckWay("w1", [[0, 0], [100, 0]])], { roadAt: new Map([["0,0", ["w2"]], ["100,0", ["w3"]]]), under: new Map([["w1", [{ s: 50, key: "w4", ground_m: 0, clearance_m: 4.5, maxheight: null }]]]), groundAt: () => 0, surveyAt: () => 0 }).decks;
  assert.deepEqual(r.lists.raise, [{ key: "w4", s: 50, need_m: 5.5, grade: 0.15 - TRANSITION_MARGIN, limit: 0.15 - TRANSITION_MARGIN }]);
});

test("the guess rule's raise falls at the class's grade on a deck (deck_grade): a busway's 10 %, not its road's 7 %; a place's own deck_grade", () => {
  // A 100 m guessed deck between road ends at 10 m, a road under it at 50 m: raised to 15.5 m, falling to its held ends.
  const under = new Map([["w11", [{ s: 50, key: "w13", ground_m: 10, clearance_m: CLEARANCE_M.vehicle, maxheight: null }]]]);
  const raised = (tags, over = {}) => plan([deckWay("w11", W11, tags)], { roadAt: ROADS, under, ...over }).decks[0];
  const bus = raised({ highway: "busway", bridge: "yes" });
  const G = Math.round((0.1 - TRANSITION_MARGIN) * 1000) / 1000;
  assert.equal(bus.lists.raise[0].limit, G, "a busway's deck grade, 10 % less the margin");
  const z = (p, s) => p.stations.find((x) => Math.abs(x.s - s) < 1e-9).z;
  // 5.5 m over 50 m is 11 %: its road ends are let go, the deck falling from the crossing at the busway's 9.8 % (a ramp's would be 6.8 %).
  near((z(bus, 50) - z(bus, 40)) / 10, G, 1e-6, "the busway deck's fall");
  assert.deepEqual(bus.lists.raise[0].freed, ["start", "end"]);
  // A rise of 1.5 m over 20 m each side (7.5 %): a busway's deck holds its road ends at it; a ramp's (7 % less
  // the margin) cannot, and lets its road ends go.
  const short = new Map([["w11", [{ s: 20, key: "w13", ground_m: 10, clearance_m: 1.5 - DECK_THICKNESS_M, maxheight: null }]]]);
  const shortOf = (highway) => plan([deckWay("w11", [[0, 0], [40, 0]], { highway, bridge: "yes" })], { roadAt: new Map([["0,0", ["w10"]], ["40,0", ["w12"]]]), under: short }).decks[0];
  assert.deepEqual(shortOf("busway").lists.raise.map((r) => [r.limit, r.gave_way ?? null, r.freed ?? null]), [[G, null, null]], "within the busway's deck grade: its road ends held");
  assert.deepEqual(shortOf("motorway_link").lists.raise.map((r) => [r.limit, r.freed]), [[Math.round((0.07 - TRANSITION_MARGIN) * 1000) / 1000, ["start", "end"]]], "a ramp's: let go");
  // A place's own deck_grade for the class.
  const own = raised({ highway: "busway", bridge: "yes" }, { roadLimits: { busway: { deck_grade: 0.08, reason: "a test place's own" } } });
  assert.equal(own.lists.raise[0].limit, Math.round((0.08 - TRANSITION_MARGIN) * 1000) / 1000);
});

test("the clearance at a held station gives way, listed; joined stations of a measured deck are never raised", () => {
  // Two ways meeting at (10, 0), a road crossing under the joint.
  const under = new Map([["w1", [{ s: 10, key: "w4", ground_m: 0, clearance_m: 4.5, maxheight: null }]]]);
  const decks = plan([deckWay("w1", [[0, 0], [10, 0]]), deckWay("w2", [[10, 0], [20, 0]])], { roadAt: new Map([["0,0", ["w8"]], ["20,0", ["w9"]]]), under, groundAt: () => 0, surveyAt: () => 0 }).decks;
  assert.deepEqual(decks[0].lists.raise, [{ key: "w4", s: 10, need_m: 5.5, limit: 0.15 - TRANSITION_MARGIN, gave_way: "clearance", by_m: 5.5 }]);
  assert.match(deckText(decks[0]), /over w4 it cannot be raised \(a held station there\): the clearance gave way by 5\.5 m/u);
  // A measured deck at 3 m, its stations 8 to 12 m stacked (joined across): the road under at 10 m is not raised over.
  const rows = Array.from({ length: 11 }, (_, k) => (k >= 4 && k <= 6 ? row(2 * k, { deck: 3, n: 200, spread: 3 }) : row(2 * k, { deck: 3, n: 200 })));
  const [m] = plan([deckWay("w1", [[0, 0], [20, 0]])], { entries: new Map([["w1", entryOf([[0, 0], [20, 0]], rows)]]), flown: "2024-01-01", under, groundAt: () => 0, surveyAt: () => 0 }).decks;
  assert.equal(m.stations.find((x) => x.s === 10).kind, "joined");
  assert.ok(m.stations.every((x) => x.z === 3), "not raised");
  assert.equal(m.lists.clearances[0].underside_m, 2);
});

test("the drawn ground over a deck: within UNDER_GROUND_M drawn on it, counted; past it drawn at its own height and listed with both numbers", () => {
  const line = [[0, 0], [40, 0]];
  const rows = stationsOf(line).map((x) => [x.s, 200, 10, 9.95, 10.05, 0, null]);
  const groundAt = (p) => (p[0] > 15 && p[0] < 25 ? 13 : p[0] > 30 ? 10 + UNDER_GROUND_M - 0.01 : 0);
  const [p] = plan([deckWay("w1", line)], { entries: new Map([["w1", entryOf(line, rows)]]), flown: "2024-01-01", groundAt, surveyAt: groundAt }).decks;
  assert.equal(p.status, "measured");
  assert.deepEqual(p.lists.under_ground, { by_m: 3, deck_m: 10, ground_m: 13, kind: "measured", at: [16, 0], stations: 5 });
  const ys = new Set(deckMesh(p).positions.map((q) => q[1]));
  assert.ok(ys.has(10) && !ys.has(13.05), [...ys].join());
  // Within the tolerance: drawn on the ground, counted.
  assert.ok([...ys].some((y) => Math.abs(y - (10 + UNDER_GROUND_M - 0.01 + 0.05)) < 1e-6));
  assert.equal(p.lists.lifted_onto_ground, 5);
  assert.match(deckText(p), /the drawn ground stands up to 3 m over its measured top at 5 stations \(deck 10 m, ground 13 m/u);
});

test("a deck crossing the place with no vertex in it is drawn (stations, not vertices)", () => {
  const [p] = plan([deckWay("w1", [[-50, 0], [50, 0]])], { inPlace: (q) => Math.abs(q[0]) < 10 && Math.abs(q[1]) < 10, surveyAt: () => 0 }).decks;
  assert.equal(p.status, "guess");
  assert.equal(p.lists.leaves_place, 2);
});

test("two held heights at a shared node are averaged and the step listed past JOINT_STEP_M; a free end reads the survey only where it has one link", () => {
  const rowsA = stationsOf([[0, 0], [10, 0]]).map((x) => row(x.s, { deck: 10, n: 200 }));
  const rowsB = stationsOf([[10, 0], [20, 0]]).map((x) => row(x.s, { deck: 10 + JOINT_STEP_M + 0.2, n: 200 }));
  const entries = new Map([["w1", entryOf([[0, 0], [10, 0]], rowsA, { source_key: "w1" })], ["w2", entryOf([[10, 0], [20, 0]], rowsB, { source_key: "w2" })]]);
  const [a, b] = plan([deckWay("w1", [[0, 0], [10, 0]]), deckWay("w2", [[10, 0], [20, 0]])], { entries, flown: "2024-01-01" }).decks;
  near(a.stations.at(-1).z, 10 + (JOINT_STEP_M + 0.2) / 2, 1e-9, "averaged");
  assert.deepEqual(a.lists.joint_steps.map((x) => x.step_m), [JOINT_STEP_M + 0.2]);
  assert.match(deckText(a), /a 0\.7 m step where it meets w2/u);
  const close = new Map([["w1", entries.get("w1")], ["w2", entryOf([[10, 0], [20, 0]], rowsB.map((r) => row(r[0], { deck: 10 + JOINT_STEP_M, n: 200 })), { source_key: "w2" })]]);
  assert.deepEqual(plan([deckWay("w1", [[0, 0], [10, 0]]), deckWay("w2", [[10, 0], [20, 0]])], { entries: close, flown: "2024-01-01" }).decks[0].lists.joint_steps, []);
  // Nothing held: the free ends read the survey; the joint between them does not (it has two links).
  const survey = (q) => (q[0] === 10 ? 100 : q[0]);
  const [c, d] = plan([deckWay("w1", [[0, 0], [10, 0]]), deckWay("w2", [[10, 0], [20, 0]])], { surveyAt: survey, groundAt: () => 0 }).decks;
  near(c.stations.at(-1).z, 10, 1e-6, "the joint straight between the free ends, not the survey there");
  assert.deepEqual([c.stations[0].z, d.stations.at(-1).z], [0, 20]);
});

test("on the ground needs ON_GROUND_MIN_STATIONS stations; the road's end joins the nearest measured station, not a farther one", () => {
  const groundRows = (n) => Array.from({ length: n }, (_, k) => row(2 * k, { ground: 1, g: 100 }));
  const line = (n) => [[0, 0], [2 * (n - 1), 0]];
  const read = (n) => plan([deckWay("w1", line(n))], { entries: new Map([["w1", entryOf(line(n), groundRows(n))]]), flown: "2024-01-01", surveyAt: () => 1 }).decks[0].status;
  assert.equal(read(ON_GROUND_MIN_STATIONS), "on_ground");
  assert.equal(read(ON_GROUND_MIN_STATIONS - 1), "guess");
  // Measured 0.5 m over the road at 2 m, 3 m over it at 8 m: the nearest agrees, so joined.
  const rows = Array.from({ length: 11 }, (_, k) => (k === 1 ? row(2, { deck: 10.5, n: 200 }) : k === 4 ? row(8, { deck: 13, n: 200 }) : row(2 * k)));
  const [p] = plan([deckWay("w1", [[0, 0], [20, 0]])], { entries: new Map([["w1", entryOf([[0, 0], [20, 0]], rows)]]), flown: "2024-01-01", roadAt: new Map([["0,0", ["w9"]]]), groundAt: () => 10 }).decks;
  assert.deepEqual([p.stations[0].kind, p.lists.ends_not_joined.length], ["road_end", 0]);
});

test("the spike rule: a step is no spike (the neighbours off it in opposite ways); a run's end steep to a neighbour that is itself steep is no spike", () => {
  const judge = (zs) => judgeStations({ width_m: 6, stations: zs.map((z, k) => row(2 * k, { deck: z, n: 200 })) }).map((r) => r.status);
  assert.deepEqual(judge([5, 5, 5, 6, 7, 7, 7]), ["deck", "deck", "deck", "deck", "deck", "deck", "deck"]);
  assert.deepEqual(judge([5, 6, 7, 7, 7]), ["deck", "deck", "deck", "deck", "deck"]);
  assert.deepEqual(judge([6, 5, 5, 5]), ["none", "deck", "deck", "deck"], "an end off a neighbour that runs on level");
  // Every station not trusted is named, the empty ones too.
  const rows = judgeStations({ width_m: 6, stations: [row(0), row(2, { ground: 1, g: 2 }), row(4, { deck: 5, n: 3 })] });
  assert.deepEqual(rows.map((r) => r.why), ["no returns", "no deck returns", "few returns"]);
});

test("the boundaries: ON_GROUND_SHARE, END_BLEND_M, JOIN_MAX_M, SEEN_MARGIN_M", () => {
  // ON_GROUND_SHARE: 8 of 10 on the ground (the other 2 empty) is on the ground; 7 of 10 not.
  const line = [[0, 0], [18, 0]];
  const status = (n) => plan([deckWay("w1", line)], { entries: new Map([["w1", entryOf(line, Array.from({ length: 10 }, (_, k) => (k < n ? row(2 * k, { ground: 1, g: 100 }) : row(2 * k))))]]), flown: "2024-01-01", surveyAt: () => 1 }).decks[0].status;
  assert.equal(10 * ON_GROUND_SHARE, 8);
  assert.deepEqual([status(8), status(7)], ["on_ground", "guess"]);
  // END_BLEND_M: a measured station at it from a joined road's end stays held; nearer, let go.
  const rows = Array.from({ length: 11 }, (_, k) => row(2 * k, { deck: 10, n: 200 }));
  const [p] = plan([deckWay("w1", [[0, 0], [20, 0]])], { entries: new Map([["w1", entryOf([[0, 0], [20, 0]], rows)]]), flown: "2024-01-01", roadAt: new Map([["0,0", ["w9"]]]), groundAt: () => 10 }).decks;
  assert.deepEqual(p.stations.filter((x) => x.let_go_m != null).map((x) => x.s), [2, 4, 6, 8]);
  assert.equal(p.stations.find((x) => x.s === END_BLEND_M).kind, "measured");
  // JOIN_MAX_M: a gap of 20 m between measured stations is joined; 22 m a guess.
  const gap = (n) => {
    const r = Array.from({ length: 15 }, (_, k) => (k > 1 && k < 2 + n ? row(2 * k) : row(2 * k, { deck: 10, n: 200 })));
    return plan([deckWay("w1", [[0, 0], [28, 0]])], { entries: new Map([["w1", entryOf([[0, 0], [28, 0]], r)]]), flown: "2024-01-01" }).decks[0].stations.find((x) => x.s === 6).kind;
  };
  assert.deepEqual([gap(9), gap(10)], ["joined", "guess"]);
  // SEEN_MARGIN_M: the corridor read is the half width and the margin.
  const acc = createDeckAccumulator([{ key: "w1", line: [[0, 0], [10, 0]], width_m: 4, inPlace: () => true }]);
  const [e] = acc.measure();
  assert.equal(e.corridor_m, 2 + SEEN_MARGIN_M);
  assert.ok(e.unseen.some(([j]) => j === 2 + SEEN_MARGIN_M - 1) && !e.unseen.some(([j]) => j >= 2 + SEEN_MARGIN_M));
});

test("decks files: one generic reader and writer; a deck in two files, a file of another survey, a hand edit are each refused", () => {
  const root = temporaryDir();
  const survey = { id: "s", flown: "2024-01-01", vertical_datum: "NAVD88", credit: "c" };
  const body = (square, keys, sv = survey) => ({ format: DECKS_FORMAT, version: 1, place: "p", square, survey: sv, method: { version: DECK_METHOD_VERSION }, station_fields: ["s", "deck_returns", "deck_m", "deck_p10_m", "deck_p90_m", "ground_returns", "ground_m"], checks: {}, decks: keys.map((k) => entryOf([[0, 0], [2, 0]], [row(0, { deck: 5, n: 50 })], { source_key: k, beyond: [] })) });
  for (const d of ["15/1/5", "16/2/10"]) mkdirSync(join(root, d), { recursive: true });
  const placeSquares = new Set(["", "15/1/5", "16/2/10"]);
  const read = () => {
    const decks = scanTree(root).decks;
    return readDecks({ decks, decksOutside: [] }, "p");
  };
  assert.deepEqual(writeDecksFiles(root, [body("15/1/5", ["w1"]), body("16/2/10", ["w2"])], { placeSquares }).failures, []);
  assert.deepEqual(read().failures, []);
  assert.deepEqual([...read().entries.keys()].sort(), ["w1", "w2"]);
  writeDecksFiles(root, [body("15/1/5", ["w1"]), body("16/2/10", ["w1"])], { placeSquares });
  assert.match(read().failures.join(), /w1 is measured in .* too/u);
  writeDecksFiles(root, [body("15/1/5", ["w1"]), body("16/2/10", ["w2"], { ...survey, id: "t" })], { placeSquares });
  assert.match(read().failures.join(), /measured on another survey \([st], flown 2024-01-01\) than .*\([st], flown/u);
});

test("the finder: a measured deck's end not joined (its own entry), and the ground over its measured top, are measured faults ranked by size; a built deck the map calls unfinished is a flag", () => {
  const base = { shares: { measured: 1, on_ground: 0, joined: 0, road_end: 0, guess: 0 }, raised: false, length_m: 30, above_ground_m: 5, ends: [], ends_above: [], let_go: null, clearances: [], needs_design: "unsupported" };
  const decks = { decks: [
    { key: "w1", name: null, highway: "residential", status: "measured", at: [0, 0], measurement: { unread: null }, lists: { ...base, joins: [{ end: "end", at: [30, 0], status: "not_joined", roads: ["w9"], road_m: 47, deck_m: 52.1, apart_m: 5.1, why: "no transition fits" }], under_ground: { by_m: 3, deck_m: 10, ground_m: 13, kind: "measured", stations: 5, at: [0, 0] } } },
    { key: "w2", name: null, highway: "construction", status: "not_drawn", why: "drawn as nothing; the survey shows a built deck", built_in_survey: { stations: 30, of: 40 }, at: [0, 0] },
    { key: "w3", name: null, highway: "residential", status: "guess", at: [0, 0], measurement: null, lists: { ...base, joins: [{ end: "end", at: [30, 0], status: "not_joined", roads: ["w9"], road_m: 0, deck_m: 3, apart_m: 3, why: "no transition fits" }] } },
  ], smears: [] };
  const out = deckSuspects(decks, { deck_off_m: 0.5 });
  const [off] = out.filter((s) => s.kind === "deck_off_measured");
  assert.deepEqual([off.osm[0], off.measured, off.magnitude_m], ["w1", true, 3]);
  assert.match(off.text, /the drawn ground stands 3 m over its measured top/u);
  const [end] = out.filter((s) => s.kind === "deck_end" && s.osm[0] === "w1");
  assert.deepEqual([end.measured, end.magnitude_m, end.tag], [true, 5.1, "not_joined"]);
  assert.match(end.text, /meets its end at world 30, 0 5\.1 m below the deck \(deck 52\.1 m, road 47 m\): not joined: no transition fits/u);
  const [guessEnd] = out.filter((s) => s.kind === "deck_end" && s.osm[0] === "w3");
  assert.deepEqual([guessEnd.measured, guessEnd.flag], [false, true], "a guess is never a measured fault");
  const [built] = out.filter((s) => s.kind === "deck_not_drawn");
  assert.deepEqual([built.osm[0], built.flag], ["w2", true]);
});

test("the fitted thresholds by behaviour at their stated values (docs/DECKS.md): a change of any is a decision, and fails here", () => {
  const judge = (rows) => judgeStations({ width_m: 6, stations: rows }).map((r) => r.status);
  // 10 deck returns a square metre of a 2 × 6 m strip: 120 measured, 119 not.
  assert.deepEqual(judge([row(0, { deck: 5, n: 120 })]), ["deck"]);
  assert.deepEqual(judge([row(0, { deck: 5, n: 119 })]), ["none"]);
  // One level: a spread of 1 m, not 1.01.
  assert.deepEqual(judge([row(0, { deck: 5, n: 200, spread: 1 })]), ["deck"]);
  assert.deepEqual(judge([row(0, { deck: 5, n: 200, spread: 1.01 })]), ["none"]);
  // A spike: 0.3 m off both neighbours 2 m away is drivable, 0.31 m not.
  const three = (z) => judge([row(0, { deck: 5, n: 200 }), row(2, { deck: z, n: 200 }), row(4, { deck: 5, n: 200 })])[1];
  assert.deepEqual([three(5.3), three(5.31)], ["deck", "none"]);
  // The ground: 60 ground returns (5 a square metre), not 59.
  assert.deepEqual(judge([row(0, { ground: 1, g: 60 })]), ["ground"]);
  assert.deepEqual(judge([row(0, { ground: 1, g: 59 })]), ["none"]);
  // A road's end joins a measured deck 1 m over it, not 1.01 m.
  const rows = (z) => Array.from({ length: 11 }, (_, k) => row(2 * k, { deck: z, n: 200 }));
  const end = (z) => plan([deckWay("w1", [[0, 0], [20, 0]])], { entries: new Map([["w1", entryOf([[0, 0], [20, 0]], rows(z))]]), flown: "2024-01-01", roadAt: new Map([["0,0", ["w9"]]]), groundAt: () => 10 }).decks[0].stations[0].kind;
  assert.deepEqual([end(11), end(11.01)], ["road_end", "measured"]);
  // A smear: the survey 1 m over the line is not one, 1.01 m is.
  const way = { key: "w13", line: [[50, -20], [50, 20]], half_m: 3, from_m: 0, to_m: 40, by: ["w11"] };
  const smears = (h) => findSmears([way], { seenAt: (p) => !(Math.abs(p[1]) < 4), surveyAt: (p) => 10 + h * Math.max(0, 1 - Math.abs(p[1]) / 4), deckOver: () => 20 }).length;
  assert.deepEqual([smears(1), smears(1.01)], [0, 1]);
  // Unsupported past 2 m over the ground.
  const over = (h) => plan([deckWay("w1", [[0, 0], [20, 0]])], { surveyAt: () => h, groundAt: () => 0 }).decks[0].lists.needs_design;
  assert.deepEqual([over(2), over(2.01)], [null, "unsupported"]);
  // The drawn ground over a deck: 0.3 m drawn on it, 0.31 m listed.
  const under = (g) => plan([deckWay("w1", [[0, 0], [20, 0]])], { surveyAt: () => 10, groundAt: () => g }).decks[0].lists.under_ground;
  assert.equal(under(10.3), null);
  assert.equal(under(10.31).by_m, 0.31);
  // A joint step: 0.5 m averaged quietly, 0.51 m listed.
  const joint = (dz) => {
    const a = stationsOf([[0, 0], [10, 0]]).map((x) => row(x.s, { deck: 10, n: 200 }));
    const b = stationsOf([[10, 0], [20, 0]]).map((x) => row(x.s, { deck: 10 + dz, n: 200 }));
    return plan([deckWay("w1", [[0, 0], [10, 0]]), deckWay("w2", [[10, 0], [20, 0]])], { entries: new Map([["w1", entryOf([[0, 0], [10, 0]], a, { source_key: "w1" })], ["w2", entryOf([[10, 0], [20, 0]], b, { source_key: "w2" })]]), flown: "2024-01-01" }).decks[0].lists.joint_steps.length;
  };
  assert.deepEqual([joint(0.5), joint(0.51)], [0, 1]);
});

test("a way leaving the place: its stations on the ground at the place's edge are not an end of it (no deck returns there)", () => {
  // The way runs 0 to 40 m; the place holds 10 to 40 m; ground at 10 to 18 m, a deck after.
  const line = [[0, 0], [40, 0]];
  const rows = stationsOf(line).filter((x) => x.s >= 10).map((x) => (x.s <= 18 ? row(x.s, { ground: 1, g: 100 }) : row(x.s, { deck: 9, n: 200 })));
  const judged = judgeStations({ width_m: 6, stations: rows }, 40);
  assert.ok(judged.filter((r) => r.s <= 18).every((r) => r.status === "none" && r.why === "no deck returns"), JSON.stringify(judged.slice(0, 5)));
  assert.ok(judged.filter((r) => r.s > 18).every((r) => r.status === "deck"));
});

test("the bridge spot says at how many ends the deck takes the road's height, and how many are not joined", async () => {
  const { structureSpots } = await import("../pipeline/lib/unsolved.mjs");
  const features = [
    { source_key: "w1", line: [[0, 0], [50, 0]], tags: { highway: "residential", bridge: "yes" } },
    { source_key: "w2", line: [[-20, 0], [0, 0]], tags: { highway: "residential" } },
    { source_key: "w3", line: [[50, 0], [70, 0]], tags: { highway: "residential" } },
  ];
  const structures = { ways: new Map([["w1", "bridge"]]), walls: new Set(), capsOf: () => [true, true] };
  const [item] = structureSpots(features, structures, () => true, new Map(), new Map([["w1", "measured"]]), new Map([["50,0", "not_joined"], ["0,0", "joined"]]));
  assert.match(item.did, /2 meet a ground road, which ends square there \(the deck taking the road's height at 1; 1 not joined, the road and the deck apart: todo\.json decks\)/u);
  // An end carried on along its road (decks.mjs carryEnds) is said so.
  const [carried] = structureSpots(features, structures, () => true, new Map(), new Map([["w1", "measured"]]), new Map([["50,0", "measured_continuation"], ["0,0", "joined"]]));
  assert.match(carried.did, /\(the deck taking the road's height at 1; 1 carried on along the road as deck to meet it, the road's ribbon ending square there instead: todo\.json decks\)/u);
});

test("a deck steeper than drivable is said: measured either side a ranked fault, near a branch the neighbouring deck named; a guess a flag; smoothed only within SMOOTH_M", () => {
  // Two ramps branching at (20, 0): w2's first stations read w1's deck (10 m), its own deck 2 m from s 6 on.
  const l1 = [[0, 0], [20, 0]];
  const l2 = [[20, 0], [40, 0]];
  const r1 = stationsOf(l1).map((x) => row(x.s, { deck: 10, n: 200 }));
  const r2 = stationsOf(l2).map((x) => row(x.s, { deck: x.s < 5 ? 10 : 2, n: 200 }));
  const decks = plan([deckWay("w1", l1), deckWay("w2", l2)], { entries: new Map([["w1", entryOf(l1, r1, { source_key: "w1" })], ["w2", entryOf(l2, r2, { source_key: "w2" })]]), flown: "2024-01-01", groundAt: () => 0, surveyAt: () => 0 }).decks;
  const w2 = decks.find((d) => d.key === "w2");
  const t = w2.lists.too_steep;
  // As measured, each height within SMOOTH_M (smoothProfiles): the 8 m drop over 2 m stays.
  assert.deepEqual([t.over_m, t.from_s, t.to_s, t.measured, t.near_branch], [2, 4, 6, true, ["w1"]]);
  near(t.drop_m, 8, 2 * SMOOTH_M + 1e-6, "the drop");
  near(t.grade, 4, SMOOTH_M + 1e-6, "its grade");
  near(t.excess_m, 7.7, 2 * SMOOTH_M + 1e-6, "past the drivable grade");
  assert.equal(decks.find((d) => d.key === "w1").lists.too_steep, null);
  // Drawn as measured (within SMOOTH_M): the 8 m drop stays.
  near(w2.stations[2].z, 10, SMOOTH_M + 1e-9, "above the drop");
  near(w2.stations[3].z, 2, SMOOTH_M + 1e-9, "below the drop");
  assert.match(deckText(w2), new RegExp(`drawn steeper than drivable: a grade of ${t.grade} \\(past 0\\.15\\), ${t.drop_m} m over 2 m between its stations at 4 and 6 m \\(measured or joined either side\\) at world 24, 0; stations near a branch may read the neighbouring deck \\(w1 meets it within 10 m\\)`, "u"));
  const [fault] = deckSuspects({ decks: [{ key: "w2", name: null, highway: "residential", status: "measured", at: [20, 0], measurement: { unread: null }, lists: w2.lists }] }, { deck_off_m: 0.5 }).filter((s) => s.kind === "deck_too_steep");
  assert.deepEqual([fault.measured, fault.flag, fault.magnitude_m, fault.osm, fault.tag], [true, undefined, t.excess_m, ["w2", "w1"], "measured either side"]);
  // A guess reading the survey at its free ends 5 m apart over 4 m: a flag, no branch.
  const [g] = plan([deckWay("w3", [[0, 0], [4, 0]])], { surveyAt: (p) => (p[0] > 2 ? 15 : 10), groundAt: () => 0 }).decks;
  assert.deepEqual([g.status, g.lists.too_steep.measured, g.lists.too_steep.near_branch], ["guess", false, []]);
  assert.match(deckText(g), /\(guess and guess: not measured or joined both sides\) at world 0, 0, 2 stretches past 0\.15 in all/u);
  const [flag] = deckSuspects({ decks: [{ key: "w3", name: null, highway: "residential", status: "guess", at: [0, 0], measurement: null, lists: g.lists }] }, { deck_off_m: 0.5 }).filter((s) => s.kind === "deck_too_steep");
  assert.deepEqual([flag.measured, flag.flag, flag.tag], [false, true, "a guess there"]);
  // Near each other, the flag does not join the ranked one.
  const joined = joinSuspects([fault, { ...flag, at: [fault.at[0] + 1, fault.at[1]] }], { place: () => ({ cell: "c", location: "p", lat: 0, lon: 0 }), settings: { near_m: 25 } });
  assert.equal(joined.length, 2);
  // At the drivable grade: not listed; just past it, listed.
  const slope = (g) => plan([deckWay("w4", [[0, 0], [20, 0]])], { surveyAt: (p) => 10 + g * p[0], groundAt: () => 0 }).decks[0].lists.too_steep;
  assert.equal(slope(0.15), null);
  assert.equal(slope(0.152).grade, 0.152);
  // Measured on one side, a guess on the other: a flag.
  // (Measured to s 4, a guess beyond, raised over a way crossing at s 5 standing 10 m up.)
  const l5 = [[0, 0], [40, 0]];
  const r5 = stationsOf(l5).map((x) => (x.s <= 4 ? row(x.s, { deck: 10, n: 200 }) : row(x.s)));
  const [w5] = plan([deckWay("w5", l5)], { entries: new Map([["w5", entryOf(l5, r5, { source_key: "w5" })]]), flown: "2024-01-01", under: new Map([["w5", [{ s: 5, key: "w6", ground_m: 10, clearance_m: 4.5, maxheight: null }]]]), groundAt: () => 0, surveyAt: () => 0 }).decks;
  // (The measured station at 4 m may move up within SMOOTH_M, so the steepest pair is 4 to 5 m or the raise's 5 to 6 m: a flag either way.)
  assert.equal(w5.lists.too_steep.measured, false, JSON.stringify(w5.lists.too_steep));
  assert.ok(w5.lists.too_steep.kinds.includes("guess") && w5.lists.too_steep.from_s >= 4 && w5.lists.too_steep.to_s <= 6, JSON.stringify(w5.lists.too_steep));
});

test("a short footbridge measured on the ground: below the minimum for on the ground, said so; a one-station deck too short to draw; the stations drawn on the ground counted in its text", () => {
  const line = [[0, 0], [2, 0]];
  const rows = stationsOf(line).map((x) => row(x.s, { ground: 5, g: 200 }));
  const [p] = plan([deckWay("w1", line, { highway: "footway", bridge: "yes" })], { entries: new Map([["w1", entryOf(line, rows)]]), flown: "2024-01-01", groundAt: () => 5, surveyAt: () => 5 }).decks;
  assert.equal(p.status, "guess");
  assert.match(deckText(p), /its measurement not used: the survey has no deck along it and the ground at 2 of its 2 stations in the place, but 2 stations are below the 5-station minimum for "on the ground"/u);
  assert.match(deckText(p), /2 stations drawn on the ground \(the deck within 0\.3 m under it, or less than 0\.05 m over it\)/u);
  // No ground and no deck: said so.
  const none = stationsOf(line).map((x) => row(x.s));
  const [q] = plan([deckWay("w1", line)], { entries: new Map([["w1", entryOf(line, none)]]), flown: "2024-01-01" }).decks;
  assert.match(deckText(q), /the survey has no deck at any of its 2 stations in the place \(the ground at 0\)/u);
  // One station in the place.
  const [one] = plan([deckWay("w1", [[0, 0], [20, 0]])], { inPlace: (pt) => pt[0] > 19, surveyAt: () => 5 }).decks;
  assert.deepEqual([one.status, one.why], ["not_drawn", "one station of it in the place: too short to draw"]);
});

test("the drawn ground over a deck: worded by what holds the deck there (measured, measured on the ground, a guess)", () => {
  const lists = (kind) => ({ shares: { measured: 1, on_ground: 0, joined: 0, road_end: 0, guess: 0 }, raised: false, length_m: 20, above_ground_m: 1, ends: [], ends_above: [], ends_not_joined: [], let_go: null, clearances: [], needs_design: null, under_ground: { by_m: 0.8, deck_m: 10, ground_m: 10.8, kind, at: [0, 0], stations: 2 } });
  const text = (kind) => deckSuspects({ decks: [{ key: "w1", name: null, highway: "footway", status: "measured", at: [0, 0], measurement: { unread: null }, lists: lists(kind) }] }, { deck_off_m: 0.5 }).map((x) => x.text).join(" | ");
  assert.match(text("measured_ground"), /the drawn ground stands 0\.8 m over its top measured on the ground \(deck 10 m/u);
  assert.match(text("measured"), /the drawn ground stands 0\.8 m over its measured top \(deck 10 m/u);
  assert.match(text("guess"), /the drawn ground stands 0\.8 m over its guessed top/u);
});

// The slab's mesh (docs/DECKS.md, What is drawn): pieces at tile sides,
// near stations, joints.
const measured = (key, line, z = 50) => [key, entryOf(line, stationsOf(line).map((x) => row(x.s, { deck: z, n: 200 })), { source_key: key })];

test("a slab cut into pieces at a tile's side is meshed from the whole part: the pieces' rows are the whole slab's, and they meet", () => {
  const arc = Array.from({ length: 21 }, (_, k) => [20 * Math.sin(k / 20), 20 - 20 * Math.cos(k / 20)]);
  const [p] = plan([deckWay("w1", arc)], { entries: new Map([measured("w1", arc)]), flown: "2024-01-01", groundAt: () => 40 }).decks;
  const part = p.parts[0];
  const whole = new Set(deckMesh(p).positions.map((q) => q.join()));
  const cut = Math.floor(part.length / 2);
  const pieces = [[0, cut], [cut, part.length - 1]].map((span) => deckMesh({ width_m: p.width_m, stations: p.stations, parts: [part] }, { span, caps: [span[0] === 0, span[1] === part.length - 1] }));
  for (const piece of pieces) assert.ok(piece.positions.every((q) => whole.has(q.join())));
  const [a, b] = pieces.map((m) => new Set(m.positions.map((q) => q.join())));
  assert.ok([...a].filter((k) => b.has(k)).length >= 4);
});

test("a station within half a metre of the last one kept (a crossing's) makes no row of its own; pieces cut there still cover the deck", async () => {
  const { surfaceIndex } = await import("../pipeline/lib/drive-check.mjs");
  const l = [[0, 0], [20, 0]];
  const [p] = plan([deckWay("w1", l)], { entries: new Map([measured("w1", l)]), flown: "2024-01-01", groundAt: () => 40, under: new Map([["w1", [{ s: 10.2, key: "w9", ground_m: 40, clearance_m: 4.5, maxheight: null }]]]) }).decks;
  assert.ok(p.stations.some((x) => Math.abs(x.s - 10.2) < 1e-6), "the crossing's station");
  const xs = new Set(deckMesh(p).positions.map((q) => Math.round(q[0] * 100) / 100));
  assert.ok(!xs.has(10.2) && xs.has(10));
  const part = p.parts[0];
  const cut = part.findIndex((k) => Math.abs(p.stations[k].s - 10.2) < 1e-6);
  const pieces = [[0, cut], [cut, part.length - 1]].map((span) => deckMesh({ width_m: p.width_m, stations: p.stations, parts: [part] }, { span, caps: [span[0] === 0, span[1] === part.length - 1] }));
  const index = surfaceIndex(pieces.flatMap((m, i) => m.groups.flatMap((g) => g.triangles.map((t) => ({ kind: "deck", solid: `p${i}`, points: t.map((v) => m.positions[v]) })))));
  for (let x = 0.5; x < 20; x += 0.25) assert.ok(index.at([x, 0]).some((q) => q.up), `uncovered at ${x}`);
});

test("two deck ways meeting end to end at an angle end on one row: their slabs meet edge to edge", () => {
  const la = [[0, 0], [30, 0]], lb = [[30, 0], [55, 12]];
  const decks = plan([deckWay("wa", la), deckWay("wb", lb)], { entries: new Map([measured("wa", la), measured("wb", lb)]), flown: "2024-01-01", groundAt: () => 40 }).decks;
  const [a, b] = ["wa", "wb"].map((k) => deckMesh(decks.find((d) => d.key === k)));
  const top = (m) => m.positions.filter((q) => Math.abs(q[1] - 50) < 0.5 && Math.hypot(q[0] - 30, q[2]) < 5);
  const shared = top(a).filter((p) => top(b).some((q) => Math.hypot(p[0] - q[0], p[2] - q[2]) < 1e-3));
  assert.ok(shared.length >= 2, JSON.stringify({ a: top(a), b: top(b) }));
});

test("two deck ways forking from one node keep their own ends (no shared row across the fork)", () => {
  const la = [[0, 0], [30, 0]], lb = [[0, 0], [28, 8]];
  const decks = plan([deckWay("wa", la), deckWay("wb", lb)], { entries: new Map([measured("wa", la), measured("wb", lb)]), flown: "2024-01-01", groundAt: () => 40 }).decks;
  assert.ok(decks.every((d) => d.stations.every((x) => x.joint_dir == null)));
});

test("a tight turn's rows that would cross are left out (each row four vertices: fewer rows than stations there)", () => {
  // A right angle turned within a metre and a half, tighter than the slab's half width.
  const l = [[0, 0], [10, 0], [11, 1], [11, 10]];
  const [p] = plan([deckWay("w1", l)], { entries: new Map([measured("w1", l)]), flown: "2024-01-01", groundAt: () => 40 }).decks;
  const rows = deckMesh(p, { caps: [false, false] }).positions.length / 4;
  const spaced = p.stations.filter((x, k, all) => k === 0 || Math.hypot(x.p[0] - all[k - 1].p[0], x.p[1] - all[k - 1].p[1]) >= 0.5).length;
  assert.ok(rows < spaced, `${rows} rows of ${spaced} stations`);
});

// The slab's drawn edges across a line (slabEdgesAcross): read from its
// rows (slabRows), the one reading of where a slab lies, which a tube's
// levels use (tube.mjs; the review of the island tunnel, 2026-12-10).
test("slabEdgesAcross: the drawn edges where a line crosses the slab, from its rows: shifted by u_m to the slab's left, mitred at a turn, null past its ends", async () => {
  const { slabEdgesAcross, slabRows } = await import("../pipeline/lib/decks.mjs");
  const stationsOn = (pts) => pts.map((p, k) => ({ s: k, p, z: 0 }));
  // Straight east, 9 m wide, 1.4 m to its left (north).
  const line = [[0, 0], [10, 0], [20, 0], [30, 0]];
  const rows = slabRows({ width_m: 9, stations: stationsOn(line) }, [0, 1, 2, 3], { u_m: 1.4 });
  const near = (a, b) => a.every((x, k) => Math.abs(x - b[k]) < 1e-9);
  assert.ok(near(slabEdgesAcross(rows, [15, 0], [0, 1]), [-3.1, 5.9]), JSON.stringify(slabEdgesAcross(rows, [15, 0], [0, 1])));
  // Read looking the other way (n turned): its left is that frame's right.
  assert.ok(near(slabEdgesAcross(rows, [15, 0], [0, -1]), [-5.9, 3.1]));
  // Past its ends: null; within reach of its end rows (read on along them): the edges there.
  assert.equal(slabEdgesAcross(rows, [31, 0], [0, 1]), null);
  assert.equal(slabEdgesAcross(rows, [30.4, 0], [0, 1]), null);
  assert.ok(near(slabEdgesAcross(rows, [30.4, 0], [0, 1], { reach: 0.5 }), [-3.1, 5.9]));
  assert.ok(near(slabEdgesAcross(rows, [-0.4, 0], [0, 1], { reach: 0.5 }), [-3.1, 5.9]));
  assert.equal(slabEdgesAcross(rows, [30.6, 0], [0, 1], { reach: 0.5 }), null);
  // A turn of 90° at [10, 0] (east, then north): the row there mitred along 45°, each edge half the width / cos 45° out along it.
  const bent = slabRows({ width_m: 9, stations: stationsOn([[0, 0], [10, 0], [10, 10]]) }, [0, 1, 2]);
  const m = [-Math.SQRT1_2, Math.SQRT1_2];
  const e = slabEdgesAcross(bent, [10, 0], m);
  assert.ok(near(e, [-4.5 / Math.SQRT1_2, 4.5 / Math.SQRT1_2]), JSON.stringify(e));
});

test("a dense elevated walking surface is distinct from the terrain below a footbridge", () => {
  function scan(gap, walkway) {
    const acc = createDeckAccumulator([{ key:"w5", line:[[0,0],[8,0]], width_m:2, inPlace:()=>true, walkway }]);
    for (let x=0;x<=8;x+=2) {
      for (let k=0;k<60;k++) {
        const y=(k-30)/50;
        if (x!==gap) acc.add(x,y,12-0.05*x,1);
        acc.add(x,y,3,2);
      }
    }
    return acc.measure()[0];
  }
  const raised = scan(null, true);
  assert.deepEqual(judgeStations(raised).map(r=>r.z),[12,11.9,11.8,11.7,11.6]);
  assert.equal(raised.surface_class, 1);
  assert.ok(raised.stations.every(s=>s[6]===3));
  for(const other of [scan(4,true),scan(null,false)]) {
    assert.ok(judgeStations(other).every(r=>r.status==="ground"));
  }
});
