// Where a deck meets its road (docs/DECKS.md): the road a deck end runs
// on into (carryPath), the map-only transition at the class's grade, the
// survey's deck running on beyond the map's bridge, every boundary (the
// join tolerance, the grade, the reach, a junction, no fit, below the
// road, two transitions on one road), the road's pieces left drawn, the
// decks file's method version (only the current one read), the finder's entries; and the drive check
// following a slab drawn on along a road.

import assert from "node:assert/strict";
import test from "node:test";

import {
  CARRY_REACH_M, CARRY_TURN_DEG, DECK_GRADE, DECK_METHOD_VERSION, END_JOIN_M, LAND_GRADE_MAX, SMOOTH_M, STATION_M, TRANSITION_MARGIN,
  DECK_THICKNESS_M, END_FACE_M, MIN_HEADROOM_M, carryPath, deckMesh, deckTopAt, deckText, joinText, lineDigest, planDecks, roadPieces, stationsOf, validateDecks,
} from "../pipeline/lib/decks.mjs";
import { judgeRoute, surfaceIndex } from "../pipeline/lib/drive-check.mjs";
import { limitsFor } from "../pipeline/lib/road-limits.mjs";
import { deckSuspects } from "../pipeline/lib/suspects.mjs";

const near = (a, b, tol = 1e-6, why = "") => assert.ok(Math.abs(a - b) <= tol, `${why}: ${a}, not ${b}`);
const row = (s, { deck = null, n = 0, spread = 0.1, ground = null, g = 0 } = {}) => [s, n, n ? deck : null, n ? deck - spread / 2 : null, n ? deck + spread / 2 : null, g, g ? ground : null];
const entryOf = (key, line, rows, over = {}) => ({ source_key: key, line_digest: lineDigest(line), width_m: 6, corridor_m: 13, stations: rows, unseen: [], unchecked_sources: [], ...over });
const deckWay = (key, line, highway = "residential") => ({ feature: { source_key: key, line, tags: { highway, bridge: "yes" } }, key, reason: "bridge", width_m: 6, drawn: true, road_class: "vehicle" });
const key = (p) => `${p[0]},${p[1]}`;
// A road network as roadNetwork makes it: roads Map, roadAt every node, structure nodes.
function network(roads, structures = []) {
  const map = new Map(roads.map(([k, line, highway = "residential"]) => [k, { line, highway, width_m: 6 }]));
  const roadAt = new Map();
  for (const [k, { line }] of map) for (const p of line) roadAt.set(key(p), [...new Set([...(roadAt.get(key(p)) ?? []), k])]);
  return { roads: map, roadAt, structureNodes: new Set(structures.flatMap((line) => line.map(key))) };
}
// The deck w1 from (0, 0) to (40, 0), measured flat at `deck` m; its road
// w2 running on east to x `to` (and more roads given); the ground flat at 0
// (or groundAt).
const DECK = [[0, 0], [40, 0]];
function setup({ deck = 3, to = 200, highway = "residential", roads = null, groundAt = () => 0, beyond = undefined, entryOver = {}, inPlace = () => true, structures = [], underAlong = () => [] } = {}) {
  const net = network(roads ?? [["w2", [[40, 0], [to, 0]], highway]], [DECK, ...structures]);
  const rows = stationsOf(DECK).map((x) => row(x.s, { deck, n: 200 }));
  const entry = entryOf("w1", DECK, rows, { ...(beyond !== undefined ? { beyond } : {}), ...entryOver });
  const result = planDecks({
    decks: [deckWay("w1", DECK, highway)], entries: new Map([["w1", entry]]), flown: "2024-01-01", groundAt, surveyAt: groundAt, inPlace,
    roadAt: net.roadAt, network: net, roadLimits: {}, underAlong,
  });
  const plan = result.decks[0];
  return { plan, end: plan.lists?.joins?.find((j) => j.end === "end"), carried: result.carried };
}
const G = (highway) => limitsFor(highway).grade - TRANSITION_MARGIN;

test("the road a deck end runs on into: through a way split, stopping at a junction, a structure, the road's end, a sharp turn, the reach and the place's edge", () => {
  const before = [0, 0];
  const end = [10, 0];
  // On through a split (w2 ends where w3 begins, nothing else there), to w3's end.
  let n = network([["w2", [[10, 0], [30, 0]]], ["w3", [[30, 0], [50, 0], [60, 5]]]]);
  let p = carryPath({ end, before, ...n });
  assert.deepEqual([p.legs.map((l) => l.key), p.stop, p.length_m], [["w2", "w3"], "road_end", 40 + Math.hypot(10, 5)]);
  assert.deepEqual(p.legs.map((l) => [l.from_m, l.to_m]), [[0, 20], [0, 20 + Math.hypot(10, 5)]]);
  // A road leaving through a node it shares with another road: a junction, there.
  n = network([["w2", [[10, 0], [30, 0], [50, 0]]], ["w4", [[30, 0], [30, 20]]]]);
  p = carryPath({ end, before, ...n });
  assert.deepEqual([p.stop, p.length_m, p.path.at(-1)], ["junction", 20, [30, 0]]);
  // Three ways at a way's end: a junction.
  n = network([["w2", [[10, 0], [30, 0]]], ["w3", [[30, 0], [50, 0]]], ["w4", [[30, 0], [30, 20]]]]);
  assert.equal(carryPath({ end, before, ...n }).stop, "junction");
  // A structure way's node on the road: it stops there.
  n = network([["w2", [[10, 0], [30, 0], [50, 0]]]], [[[30, 0], [30, -20]]]);
  assert.deepEqual([carryPath({ end, before, ...n }).stop, carryPath({ end, before, ...n }).length_m], ["structure", 20]);
  // A split turning more than CARRY_TURN_DEG: it stops at the split.
  const turn = (deg) => network([["w2", [[10, 0], [30, 0]]], ["w3", [[30, 0], [30 + 20 * Math.cos((deg * Math.PI) / 180), 20 * Math.sin((deg * Math.PI) / 180)]]]]);
  assert.deepEqual([carryPath({ end, before, ...turn(CARRY_TURN_DEG - 1) }).stop, carryPath({ end, before, ...turn(CARRY_TURN_DEG + 1) }).stop], ["road_end", "turn"]);
  // The reach, and the place's edge (read every metre).
  n = network([["w2", [[10, 0], [500, 0]]]]);
  p = carryPath({ end, before, ...n });
  assert.deepEqual([p.stop, p.length_m, p.path.at(-1)], ["reach", CARRY_REACH_M, [10 + CARRY_REACH_M, 0]]);
  p = carryPath({ end, before, ...n, inPlace: (q) => q[0] <= 60.5 });
  assert.deepEqual([p.stop, p.path.at(-1)], ["place_edge", [60, 0]]);
  // No road runs on: none, two roads at the end, a road passing through it, a turn off the deck.
  assert.match(carryPath({ end, before, ...network([]) }).none, /no ground road/u);
  assert.match(carryPath({ end, before, ...network([["w2", [[10, 0], [30, 0]]], ["w3", [[10, 0], [10, 20]]]]) }).none, /2 ground roads meet at its end/u);
  assert.match(carryPath({ end, before, ...network([["w2", [[0, 5], [10, 0], [30, 0]]]]) }).none, /passes through its end/u);
  assert.match(carryPath({ end, before, ...network([["w2", [[10, 0], [10, 20]]]]) }).none, /turning 90°/u);
});

test("map only: a deck end over its road by more than the join tolerance is carried on at the class's grade until it meets the road, a guess; within it, joined", () => {
  // Joined at the tolerance; past it, carried (nothing read beyond the end).
  assert.equal(setup({ deck: END_JOIN_M }).end.status, "joined");
  const { plan, end, carried } = setup({ deck: 3 });
  assert.equal(end.status, "guessed_transition", JSON.stringify(end));
  near(end.length_m, 3 / G("residential"), 0.01, "3 m at the residential grade");
  assert.deepEqual([end.measured_m, end.grade, end.road_m, end.deck_m, end.apart_m], [0, Math.round(G("residential") * 1000) / 1000, 0, 3, 3]);
  assert.match(end.guess, /nothing read beyond this end/u);
  // Its stations: on along w2 every STATION_M at the transition's height, the last at the road's.
  const st = plan.stations.filter((x) => x.carried);
  assert.ok(st.every((x, k) => k === st.length - 1 || Math.abs(x.z - (3 - G("residential") * (x.s - 40))) < 1e-9), `deck w1's guessed transition: not straight at the class's grade (a guess must not be smoothed), ${JSON.stringify(st.map((x) => [x.s, x.z]))}`);
  assert.deepEqual([st.at(-1).z, st.at(-1).kind, st.at(-1).meets], [0, "transition", true]);
  assert.deepEqual(st.slice(0, 3).map((x) => x.s), [42, 44, 46]);
  // Drawn in one part with the deck; the stretch of w2 it replaces handed back for the ribbon.
  assert.equal(plan.parts.length, 1);
  assert.ok(plan.parts[0].includes(plan.stations.length - 1));
  assert.deepEqual(carried.map((c) => [c.key, c.from_m, Math.round(c.to_m * 100) / 100, c.deck, c.end]), [["w2", 0, Math.round(end.length_m * 100) / 100, "w1", "end"]]);
  // The deck's own lists are its mapped length; the carried length beside them.
  assert.deepEqual([plan.lists.length_m, plan.lists.carried_m], [40, end.length_m]);
  assert.match(deckText(plan), /\(and [\d.]+ m carried on along its roads\).*its end \(world 40, 0\) stood 3 m over its road.*carried on [\d.]+ m along w2 as deck until it meets the road.*a transition of [\d.]+ m at a grade of 0\.148, a guess/u);
  // deckTopAt reads the carried stretch.
  const top = deckTopAt([plan]);
  near(top([45, 0]), 3 - G("residential") * 5, 1e-6, "the carried slab's top");
  assert.equal(top([40 + end.length_m + 4, 0]), null);
});

test("a deck's top is known at the last node of a line that ends between two millimetres", () => {
  const plan = { width_m: 2, line: [[0, 0], [2.1183, 0]], parts: [[0, 1, 2]], stations: [0, 2, 2.118].map((s) => ({ s, in: true, z: 8 })) };
  assert.equal(deckTopAt([plan])([2.1183, 0]), 8);
});

test("the transition's grade is the stricter class's; a road rising to meet it shortens it", () => {
  // A ramp (7 %): the deck carried farther.
  near(setup({ deck: 3, highway: "motorway_link" }).end.length_m, 3 / G("motorway_link"), 0.01, "a ramp");
  // The deck a residential way, its road a ramp: the ramp's grade.
  const mixed = setup({ deck: 3, roads: [["w2", [[40, 0], [200, 0]], "motorway_link"]] }).end;
  assert.equal(mixed.grade, Math.round(G("motorway_link") * 1000) / 1000);
  // The road rising at 2 % to meet it: they close at the sum.
  const rising = setup({ deck: 3, groundAt: (p) => Math.max(0, 0.02 * (p[0] - 40)) }).end;
  near(rising.length_m, 3 / (G("residential") + 0.02), 0.02, "rising road");
  assert.ok(Math.abs(rising.meets.height_m - 0.02 * rising.length_m) < 0.01, JSON.stringify(rising.meets));
});

test("the transition's grade is the classes' grade on a deck (deck_grade): a busway's 10 %, the stricter where its road's is less; a place's own", () => {
  const GD = (h) => limitsFor(h).deck_grade - TRANSITION_MARGIN;
  assert.ok(GD("busway") > G("busway"), "a busway's deck grade is over its road's");
  // A busway deck on a busway road: carried at 10 % less the margin, not at 7 %.
  const bus = setup({ deck: 3, highway: "busway" }).end;
  assert.equal(bus.grade, Math.round(GD("busway") * 1000) / 1000);
  near(bus.length_m, 3 / GD("busway"), 0.01, "a busway's transition");
  // A busway deck running on into a residential road (15 %, its deck grade too): the busway's, the stricter.
  assert.equal(setup({ deck: 3, highway: "busway", roads: [["w2", [[40, 0], [200, 0]], "residential"]] }).end.grade, Math.round(GD("busway") * 1000) / 1000);
  // A residential deck running on into a busway: the busway's deck grade, the stricter.
  assert.equal(setup({ deck: 3, roads: [["w2", [[40, 0], [200, 0]], "busway"]] }).end.grade, Math.round(GD("busway") * 1000) / 1000);
});

test("map only, a guessed deck raised over a road under it: a road end it cannot reach at the class's grade is let go and carried on along its road", () => {
  // The deck w1 (0 to 60), no measurement, its ends on w0 and w2 at 0 m; a road under it at 50 m needing 5.5 m.
  const line = [[0, 0], [60, 0]];
  const net = network([["w0", [[-100, 0], [0, 0]]], ["w2", [[60, 0], [200, 0]]]], [line]);
  const under = new Map([["w1", [{ s: 50, key: "w9", ground_m: 0, clearance_m: 4.5, maxheight: null }]]]);
  const result = planDecks({ decks: [deckWay("w1", line)], groundAt: () => 0, surveyAt: () => 0, inPlace: () => true, roadAt: net.roadAt, under, network: net, underAlong: () => [] });
  const [plan] = result.decks;
  const g = G("residential");
  // The start (50 m off: 5.5 / 50 < g) holds the road's height; the end (10 m off) cannot: let go, at 5.5 - 10 g.
  const [start, end] = plan.lists.joins;
  assert.equal(start.status, "joined");
  assert.equal(end.status, "guessed_transition", JSON.stringify(end));
  near(end.deck_m, 5.5 - 10 * g, 1e-3, "the freed end");
  near(end.length_m, (5.5 - 10 * g) / g, 0.01, "carried on at the grade");
  assert.match(end.guess, /a guessed deck raised to clear w9 under it, falling at 0\.148, does not reach the road's height \(0 m\) by its end: its end let go of it/u);
  assert.deepEqual(plan.lists.raise, [{ key: "w9", s: 50, need_m: 5.5, grade: Math.round(g * 1000) / 1000, limit: Math.round(g * 1000) / 1000, freed: ["end"] }]);
  // Never steeper than the grade from the crossing on.
  const st = plan.stations.filter((x) => x.s >= 50);
  assert.ok(st.slice(1).every((x, k) => (st[k].z - x.z) / (x.s - st[k].s) <= g + 1e-9), JSON.stringify(st.map((x) => [x.s, x.z])));
});

test("a freed end is no lower than its deck's other end falling to it at the grade: the deck between never steeper than the grade", () => {
  // As before, the start's road 15 m up: falling from it at the grade reaches the end higher than the crossing's fall does.
  const line = [[0, 0], [60, 0]];
  const net = network([["w0", [[-100, 0], [0, 0]]], ["w2", [[60, 0], [200, 0]]]], [line]);
  const under = new Map([["w1", [{ s: 50, key: "w9", ground_m: 0, clearance_m: 4.5, maxheight: null }]]]);
  const groundAt = (p) => (p[0] <= 0 ? 15 : 0);
  const [plan] = planDecks({ decks: [deckWay("w1", line)], groundAt, surveyAt: groundAt, inPlace: () => true, roadAt: net.roadAt, under, network: net, underAlong: () => [] }).decks;
  const g = G("residential");
  const own = plan.stations.filter((x) => !x.carried);
  near(own.at(-1).z, 15 - 60 * g, 1e-9, "the end, from the start at the grade");
  assert.ok(own.slice(1).every((x, k) => Math.abs(x.z - own[k].z) / (x.s - own[k].s) <= g + 1e-9), JSON.stringify(own.map((x) => [x.s, x.z])));
  assert.equal(plan.lists.joins[1].status, "guessed_transition");
});

test("an end the survey measures at its road's height is never let go by a raise: the grade gives way there, listed", () => {
  // Measured at 0.5 m at its first stations and its end; a guess between; a road under it 4 m from its end.
  const rows = stationsOf(DECK).filter((x) => x.s <= 4 || x.s === 40).map((x) => row(x.s, { deck: 0.5, n: 200 }));
  const net = network([["w2", [[40, 0], [200, 0]]]], [DECK]);
  const under = new Map([["w1", [{ s: 36, key: "w9", ground_m: 0, clearance_m: 4.5, maxheight: null }]]]);
  const [plan] = planDecks({ decks: [deckWay("w1", DECK)], entries: new Map([["w1", entryOf("w1", DECK, rows)]]), flown: "2024-01-01", groundAt: () => 0, surveyAt: () => 0, inPlace: () => true, roadAt: net.roadAt, under, network: net, underAlong: () => [] }).decks;
  assert.equal(plan.lists.joins[1].status, "joined");
  assert.equal(plan.lists.raise[0].gave_way, "grade");
  assert.equal(plan.lists.raise[0].freed, undefined);
});

test("the carried end row is tilted to the road's crossfall where they meet: what a level end would leave is listed, and what is left", () => {
  // The road beyond tilted across, 5 % (north up, under the 6 % cap): its left edge 0.15 m over its middle, its right 0.15 m under.
  const tilted = (p) => (p[0] > 40 ? 0.05 * p[1] : 0);
  const { plan, end } = setup({ deck: 3, groundAt: tilted });
  assert.equal(end.status, "guessed_transition");
  const f = end.end_face;
  assert.deepEqual([f.road_left_m, f.road_right_m, f.crossfall, f.capped_at], [0.15, -0.15, 0.05, undefined]);
  // A level end: 0.2 m over the road at its right edge (0.15 + the 5 cm lift), 0.1 m under it at its left.
  assert.deepEqual([f.level.over_m, f.level.under_m], [0.2, 0.1]);
  // Tilted: the lift alone left.
  assert.deepEqual([f.left.over_m, f.left.under_m, f.past_m], [0.05, 0, undefined]);
  // The tilt grows from none at the deck's mapped end; the mesh's end row follows it.
  const st = plan.stations.filter((x) => x.carried);
  assert.deepEqual(st.at(-1).tilt.map((v) => Math.round(v * 1e6) / 1e6), [0.15, -0.15]);
  near(st[0].tilt[0], 0.15 * (st[0].s - 40) / end.length_m, 1e-5, "the first carried station");
  const mesh = deckMesh(plan);
  const endRow = mesh.positions.filter((q) => Math.abs(q[0] - (40 + end.length_m)) < 1e-3);
  assert.deepEqual([...new Set(endRow.map((q) => Math.round((q[1] - st.at(-1).draw_z) * 100) / 100))].sort((a, b) => a - b), [-1.15, -1, -0.85, -0.15, 0, 0.15]);
  // Still a closed solid; its line at the stations' heights (a middle vertex in every row).
  const edges = new Map();
  for (const [a, b, c] of mesh.groups.flatMap((g) => g.triangles)) for (const [u, v] of [[a, b], [b, c], [c, a]]) {
    const k = `${Math.min(u, v)},${Math.max(u, v)}`;
    edges.set(k, (edges.get(k) ?? 0) + 1);
  }
  assert.ok([...edges.values()].every((n) => n === 2), "closed");
  for (const x of st.filter((y) => y.meets || st.at(-1).s - y.s >= 0.5)) assert.ok(mesh.positions.some((q) => Math.abs(q[0] - x.p[0]) < 1e-3 && Math.abs(q[2] + x.p[1]) < 1e-3 && Math.abs(q[1] - (x.draw_z ?? x.z)) < 1e-3), `the line at ${x.s}`);
  assert.match(joinText(end), /its end row tilted to the road's crossfall \(the road's edges 0\.15 and -0\.15 m off its middle, a crossfall of 0\.05: a level end would stand 0\.2 m over the road at one edge and 0\.1 m under it at the other\), leaving 0\.05 m over and 0 m under/u);
});

test("the end tilt is capped at the class's crossfall (6 %, a path's 1:48; a place may override it), the rest listed; a crown gives no tilt", () => {
  const cap = (0.06 - TRANSITION_MARGIN) * 3;
  // 10 % across: the tilt stops at the cap, the rest left (and past END_FACE_M: an end face).
  const steep = setup({ deck: 3, groundAt: (p) => (p[0] > 40 ? 0.1 * p[1] : 0) });
  const f = steep.end.end_face;
  assert.deepEqual([f.crossfall, f.capped_at], [0.1, 0.06]);
  near(steep.plan.stations.at(-1).tilt[0], cap, 1e-9, "capped");
  near(f.left.under_m, 0.3 - cap - 0.05, 1e-3, "left under the road at its high edge");
  assert.equal(f.past_m, END_FACE_M);
  assert.match(joinText(steep.end), /a crossfall of 0\.1, the tilt capped at 0\.06: .*an end face left; the road's ground is tilted 10 % across, past its limit of 6 %: the road's ground is at fault, not the deck/u);
  assert.equal(f.ground_past_limit, true);
  const blamed = deckSuspects({ decks: [{ key: "w1", name: null, highway: "residential", status: "measured", at: [20, 0], measurement: { unread: null }, lists: { ...steep.plan.lists } }] }, { deck_off_m: 0.5 }).find((x) => x.kind === "deck_end");
  assert.deepEqual([blamed.numbers.end_face.ground_at_fault, /the road's ground is at fault/u.test(blamed.text)], [true, true]);
  // Just under the cap: not capped, the ground not blamed; a place's own limit; a path's 1:48.
  const under = setup({ deck: 3, groundAt: (p) => (p[0] > 40 ? 0.057 * p[1] : 0) }).end;
  assert.deepEqual([under.end_face.capped_at, under.end_face.ground_past_limit], [undefined, undefined]);
  assert.doesNotMatch(joinText(under), /at fault/u);
  const own = (crossfall) => planDecks({ decks: [deckWay("w1", DECK)], entries: new Map([["w1", entryOf("w1", DECK, stationsOf(DECK).map((x) => row(x.s, { deck: 3, n: 200 })))]]), flown: "2024-01-01", groundAt: (p) => (p[0] > 40 ? 0.1 * p[1] : 0), surveyAt: () => 0, inPlace: () => true, roadAt: network([["w2", [[40, 0], [200, 0]]]], [DECK]).roadAt, network: network([["w2", [[40, 0], [200, 0]]]], [DECK]), roadLimits: { residential: { crossfall, reason: "test" } } }).decks[0].lists.joins[1].end_face;
  assert.deepEqual([own(0.12).capped_at, own(0.12).past_m], [undefined, undefined]);
  const path = setup({ deck: 3, highway: "footway", roads: [["w2", [[40, 0], [200, 0]], "footway"]], groundAt: (p) => (p[0] > 40 ? 0.05 * p[1] : 0) }).end.end_face;
  assert.equal(path.capped_at, Math.round(1000 / 48) / 1000);
  // A road deck carried on along a path: the stricter class's, the path's.
  const mixed = setup({ deck: 3, roads: [["w2", [[40, 0], [200, 0]], "footway"]], groundAt: (p) => (p[0] > 40 ? 0.05 * p[1] : 0) }).end.end_face;
  assert.equal(mixed.capped_at, Math.round(1000 / 48) / 1000);
  // A crown (both edges 0.2 m below the middle): no tilt; the crown left, listed.
  const crown = setup({ deck: 3, groundAt: (p) => (p[0] > 40 ? -0.2 * (Math.abs(p[1]) / 3) : 0) });
  assert.deepEqual(crown.plan.stations.at(-1).tilt, [0, 0]);
  assert.deepEqual([crown.end.end_face.crossfall, crown.end.end_face.left.over_m, crown.end.end_face.past_m], [0, 0.25, END_FACE_M]);
});

test("a deck end joined at its road's height has its end row tilted to the road's crossfall too, fading over END_BLEND_M into the deck", () => {
  // The ground tilted 5 % across everywhere; the deck measured at the road's height (joined).
  const tilted = (p) => 0.05 * p[1];
  const { plan, end } = setup({ deck: 0.5, groundAt: tilted });
  assert.equal(end.status, "joined");
  assert.deepEqual([end.end_face.road_left_m, end.end_face.road_right_m, end.end_face.level.over_m, end.end_face.left.over_m], [0.15, -0.15, 0.2, 0.05]);
  const at = (s) => plan.stations.find((x) => Math.abs(x.s - s) < 1e-9).tilt ?? [0, 0];
  assert.deepEqual([at(40), at(36), at(30), at(20)].map((t) => Math.round(t[0] * 1000) / 1000), [0.15, 0.09, 0, 0]);
  assert.match(joinText(end), /joined to w2 at its height, 0 m \(the measured deck 0\.5 m\); its end row tilted to the road's crossfall/u);
});

test("a deck way crossing over the carried stretch is listed with the room under it; within the slab's thickness, no room: not carried", () => {
  const cross = (z) => {
    const O = [[50, -30], [50, 30]];
    const net = network([["w2", [[40, 0], [200, 0]]]], [DECK, O]);
    const entries = new Map([["w1", entryOf("w1", DECK, stationsOf(DECK).map((x) => row(x.s, { deck: 3, n: 200 })))], ["wo", entryOf("wo", O, stationsOf(O).map((x) => row(x.s, { deck: z, n: 200 })))]]);
    const result = planDecks({ decks: [deckWay("w1", DECK), deckWay("wo", O)], entries, flown: "2024-01-01", groundAt: () => 0, surveyAt: () => 0, inPlace: () => true, roadAt: net.roadAt, network: net, underAlong: () => [] });
    return result.decks.find((d) => d.key === "w1").lists.joins.find((j) => j.end === "end");
  };
  const g = G("residential");
  const high = cross(8);
  assert.equal(high.status, "guessed_transition");
  assert.deepEqual(high.over.map((o) => [o.key, o.s, o.over]), [["wo", 10, true]]);
  near(high.over[0].clearance_m, 8 - 1 - (3 - 10 * g), 1e-3, "the room under it");
  assert.match(joinText(high), /under wo \(its deck 8 m\) with [\d.]+ m to its slab's underside/u);
  // Low enough to leave less than its clearance: said.
  assert.match(joinText(cross(6)), /under wo \(its deck 6 m\) with [\d.]+ m to its slab's underside, [\d.]+ m less than 4\.267 m/u);
  // Under MIN_HEADROOM_M (a path's 2.4 m) between the two slabs: no room, not carried; just over it: carried, listed short.
  const z0 = 3 - 10 * g + DECK_THICKNESS_M + MIN_HEADROOM_M;
  assert.equal(cross(z0 + 0.02).status, "guessed_transition");
  const tight = cross(z0 - 0.02);
  assert.equal(tight.status, "not_joined");
  assert.match(tight.why, /no room: wo crosses over its road 10 m along at [\d.]+ m, 2\.38 m from the deck carried on there \([\d.]+ m\), less than the 2\.4 m headroom of a path/u);
  const none = cross(2);
  assert.equal(none.status, "not_joined");
  assert.match(none.why, /no room: wo crosses over its road 10 m along at 2 m, within the slab's 1 m/u);
});

test("never carried along steps", () => {
  assert.match(carryPath({ end: [10, 0], before: [0, 0], ...network([["w2", [[10, 0], [30, 0]], "steps"]]) }).none, /w2 is steps/u);
  const p = carryPath({ end: [10, 0], before: [0, 0], ...network([["w2", [[10, 0], [30, 0]]], ["w3", [[30, 0], [50, 0]], "steps"]]) });
  assert.deepEqual([p.stop, p.length_m], ["steps", 20]);
});

test("the road stops just before the deck meets it: within the join tolerance there the deck lands on it, steeper than its class and listed so; nothing is left in the air", () => {
  // Past the junction the deck would stand 0.4 m over the road at the class's grade.
  const at = (3 - 0.4) / G("residential");
  const { plan, end } = setup({ deck: 3, roads: [["w2", [[40, 0], [40 + at, 0], [200, 0]]], ["w9", [[40 + at, 0], [40 + at, 30]]]] });
  assert.equal(end.status, "guessed_transition", JSON.stringify(end));
  near(end.length_m, at, 1e-3, "carried to the junction");
  near(plan.stations.at(-1).z, 0, 1e-9, "the road's height there");
  near(end.grade, 3 / at, 1e-3, "the grade as drawn");
  near(end.past_grade, G("residential"), 1e-3, "the grade it passes");
  assert.equal(end.step, undefined);
  assert.match(joinText(end), /at a grade of 0\.171 \(past its class's 0\.148: the road stops at a junction\)/u);
  // At every stop where the street ends for the deck, not only a junction or its end.
  const [x, line] = [40 + at, [[40, 0], [40 + at, 0]]];
  const stops = {
    structure: { roads: [["w2", [...line, [200, 0]]]], structures: [[[x, 0], [x, 30]]] },
    steps: { roads: [["w2", line], ["w9", [[x, 0], [x + 20, 0]], "steps"]] },
    turn: { roads: [["w2", line], ["w9", [[x, 0], [x, 30]]]] },
  };
  for (const [stop, given] of Object.entries(stops)) {
    const landed = setup({ deck: 3, ...given }).end;
    assert.deepEqual([landed.status, landed.stop], ["guessed_transition", stop]);
  }
  // Straight down: no station off the line from the deck's end to the road.
  for (const x of plan.stations.filter((q) => q.carried)) near(x.z, 3 - (3 * (x.s - 40)) / at, SMOOTH_M + 1e-9, `at s ${x.s}`);
  // After a measured run too: from its last height.
  const over = { line_digest: lineDigest([[40, 0], [46, 0]]) };
  const run = setup({ deck: 3, to: 46, beyond: beyondOf(falling(3, 0, 2), over) });
  assert.deepEqual([run.end.status, run.end.measured_m], ["not_joined", undefined], "2.4 m over at the road's end: past the tolerance");
  const longer = { line_digest: lineDigest([[40, 0], [50, 0]]) };
  const measured = setup({ deck: 1.5, to: 50, beyond: beyondOf(falling(1.5, 0, 2), longer) });
  assert.deepEqual([measured.end.status, measured.end.measured_m, measured.end.guessed_m, measured.end.grade], ["measured_continuation", 2, 8, 0.188]);
  // The finder gives both grades with the entry.
  const [entry] = deckSuspects({ decks: [{ key: "w1", name: null, highway: "residential", status: "measured", at: [20, 0], measurement: { unread: null }, lists: plan.lists }] }, { deck_off_m: 0.5 }).filter((x) => x.kind === "deck_end" && x.numbers.end === "end");
  assert.deepEqual([entry.numbers.grade, entry.numbers.past_grade], [end.grade, end.past_grade]);
});

test("never landed past the steepest grade, nor where the road goes on: not joined, listed", () => {
  // 1.2 m over, the road's end 2 m on: 60 % to land on it.
  const steep = setup({ deck: 1.2, to: 42 });
  assert.deepEqual([steep.end.status, steep.carried.length], ["not_joined", 0]);
  assert.match(steep.end.why, /would still stand 0\.9\d* m over it, and landing there takes a grade of 0\.6, past 0\.25/u);
  // Just within it, and just past it.
  const at = (grade) => setup({ deck: 1.5, to: 40 + 1.5 / grade }).end.status;
  assert.deepEqual([at(LAND_GRADE_MAX - 0.01), at(LAND_GRADE_MAX + 0.01)], ["guessed_transition", "not_joined"]);
  // The road humps up under the deck and falls away just before its end: the
  // straight line down to its end would run under the hump.
  const g = G("residential");
  const hump = (over) => ([x]) => (x <= 40 || x >= 57 ? 0 : Math.max(0, 3 - g * (x - 40) - over) * Math.min(1, 57 - x));
  const buried = setup({ deck: 3, to: 57, groundAt: hump(0.05) });
  assert.deepEqual([buried.end.status, buried.carried.length, buried.plan.lists.under_ground], ["not_joined", 0, null]);
  assert.match(buried.end.why, /landing there would run under the ground on the way/u);
  assert.equal(setup({ deck: 3, to: 57, groundAt: hump(2) }).end.status, "guessed_transition", "a hump the line clears");
  // The place's edge and the reach cut a road that goes on: what is drawn
  // may not depend on where the place is cut.
  const edge = setup({ deck: 2.4, inPlace: ([x]) => x <= 51 });
  assert.deepEqual([edge.end.status, edge.end.stop, edge.carried.length], ["not_joined", "place_edge", 0]);
  const reach = setup({ deck: G("residential") * CARRY_REACH_M + 0.5 });
  assert.deepEqual([reach.end.status, reach.end.stop, reach.carried.length], ["not_joined", "reach", 0]);
});

test("no fit: the road stops (its end, a junction, a structure, the reach) more than the join tolerance below the deck: not joined, listed; nothing carried", () => {
  const need = (3 - END_JOIN_M) / G("residential");
  // The road ending just short of the tolerance, and just long enough.
  const short = setup({ deck: 3, to: 40 + need - 0.5 });
  assert.equal(short.end.status, "not_joined");
  assert.match(short.end.why, /no transition fits: the road runs [\d.]+ m to the road's end, where the deck carried on at a grade of 0\.148 would still stand 1\.0\d+ m over it/u);
  assert.deepEqual([short.carried.length, short.plan.stations.some((x) => x.carried)], [0, false]);
  assert.equal(setup({ deck: 3, to: 40 + need + 0.5 }).end.status, "guessed_transition");
  // A junction before it meets: not joined; past it, carried.
  const junction = (at) => setup({ deck: 3, roads: [["w2", [[40, 0], [40 + at, 0], [200, 0]]], ["w9", [[40 + at, 0], [40 + at, 30]]]] }).end;
  assert.deepEqual([junction(need - 1).status, junction(need - 1).stop, junction(need + 1).status], ["not_joined", "junction", "guessed_transition"]);
  // A structure's node on the road: the same.
  assert.equal(setup({ deck: 3, roads: [["w2", [[40, 0], [45, 0], [200, 0]]]], structures: [[[45, 0], [45, -30]]] }).end.stop, "structure");
  // The reach: a freeway's 5 % needs 100 m for 5 m; 6 m does not fit.
  assert.equal(setup({ deck: 4.5, highway: "motorway", to: 400 }).end.status, "guessed_transition");
  const far = setup({ deck: 6, highway: "motorway", to: 400 }).end;
  assert.deepEqual([far.status, far.stop, far.reach_m], ["not_joined", "reach", CARRY_REACH_M]);
  // A junction at the end itself: the road does not run on.
  assert.match(setup({ deck: 3, roads: [["w2", [[40, 0], [200, 0]]], ["w3", [[40, 0], [40, 50]]]] }).end.why, /does not run on from it: 2 ground roads/u);
});

test("a deck end below its road is not carried (it would go under the drawn ground) and the road is not lowered: not joined, listed", () => {
  const { end, carried } = setup({ deck: -3 });
  assert.equal(end.status, "not_joined");
  assert.match(end.why, /lies 3 m below its road: carrying it on would put it under the drawn ground, and lowering the road would move the ground/u);
  assert.equal(carried.length, 0);
  assert.match(joinText(end), /meets its end at world 40, 0 3 m above the deck \(deck -3 m, road 0 m\): not joined/u);
});

test("two decks over one road between them: their transitions would overlap, so neither is drawn; both listed", () => {
  const A = [[0, 0], [40, 0]];
  const B = [[60, 0], [100, 0]];
  const net = network([["w2", [[40, 0], [60, 0]]]], [A, B]);
  const entries = new Map([["wa", entryOf("wa", A, stationsOf(A).map((x) => row(x.s, { deck: 2, n: 200 })))], ["wb", entryOf("wb", B, stationsOf(B).map((x) => row(x.s, { deck: 2, n: 200 })))]]);
  // (A structure node at each road end is the deck itself: each transition stops at the other deck.)
  net.structureNodes.delete("60,0");
  net.structureNodes.delete("40,0");
  const result = planDecks({ decks: [deckWay("wa", A), deckWay("wb", B)], entries, flown: "2024-01-01", groundAt: () => 0, surveyAt: () => 0, inPlace: () => true, roadAt: net.roadAt, network: net });
  const joins = result.decks.map((p) => p.lists.joins.find((j) => j.status !== "no_road"));
  assert.deepEqual(joins.map((j) => j.status), ["not_joined", "not_joined"]);
  assert.match(joins[0].why, /overlaps it/u);
  assert.equal(result.carried.length, 0);
});

// The survey's deck running on beyond the end: readings along w2 every STATION_M.
const beyondOf = (rows, over = {}) => [{ end: "end", roads: ["w2"], line_digest: lineDigest([[40, 0], [40 + CARRY_REACH_M, 0]]), width_m: 6, stations: rows, unchecked_sources: [], ...over }];
const falling = (from, grade, until) => stationsOf([[40, 0], [40 + CARRY_REACH_M, 0]]).map((x) => (x.s <= until ? row(x.s, { deck: from - grade * x.s, n: 200, ground: -5, g: 20 }) : row(x.s, { ground: 0, g: 200 })));

test("with a point cloud: the survey's deck running on along the road is carried at its measured heights until it meets the road; a guessed tail only where the reading stops short", () => {
  // The deck runs on 30 m beyond the map's end, falling 3 m to 0 there (the study's short ramp, as a case).
  const { plan, end } = setup({ deck: 3, to: 40 + CARRY_REACH_M, beyond: beyondOf(falling(3, 0.1, 30)) });
  assert.equal(end.status, "measured_continuation", JSON.stringify(end));
  near(end.length_m, 30, 1e-6, "met where the measured deck reaches the road");
  assert.deepEqual([end.measured_m, end.guessed_m, end.steepest_measured_grade, end.guess], [30, 0, 0.1, undefined]);
  // At its measured heights, within SMOOTH_M (decks.mjs smoothProfiles).
  assert.ok(plan.stations.filter((x) => x.carried && !x.meets).every((x) => x.kind === "continued" && Math.abs(x.z - (3 - 0.1 * (x.s - 40))) <= SMOOTH_M + 1e-9));
  assert.match(joinText(end), /the survey's deck running on 30 m beyond the map's bridge, measured \(steepest 0\.1\)/u);
  // The reading stops 0.6 m over the road (its last deck station at 24 m): a
  // guessed tail at the grade after it (a transition fits: the run's end is
  // not joined to the road, though within the join tolerance; below).
  const tail = setup({ deck: 3, to: 40 + CARRY_REACH_M, beyond: beyondOf(falling(3, 0.1, 25)) }).end;
  assert.equal(tail.status, "measured_continuation");
  assert.equal(tail.measured_m, 24);
  near(tail.guessed_m, 0.6 / G("residential"), 0.02, "the tail");
  assert.equal(tail.blend, undefined);
  assert.match(tail.guess, /the survey's deck running on stops 24 m along \(the ground\) before it meets the road$/u);
});

test("a deck measured on to the end of a road that ends between two millimetres: the ways under it are looked for along the whole stretch", () => {
  const road = [[40, 0], [50.0006, 0]];
  const beyond = beyondOf(stationsOf(road).map((x) => row(x.s, { deck: 1.3 - 0.1 * x.s, n: 200 })), { line_digest: lineDigest(road) });
  const lines = [];
  const { end } = setup({ deck: 1.3, to: 50.0006, beyond, underAlong: (line) => (lines.push(line), []) });
  assert.equal(end.status, "measured_continuation", JSON.stringify(end));
  assert.deepEqual(lines, [road]);
});

test("the measured run ends where it crosses the drawn road (a road rising to meet it), not beyond; the meeting station at the road's own height", () => {
  // The deck runs on falling 10 % for 40 m; the road rises 5 % from 0: they cross at 20 m.
  const rising = (p) => Math.max(0, 0.05 * (p[0] - 40));
  const { plan, end } = setup({ deck: 3, to: 40 + CARRY_REACH_M, groundAt: rising, beyond: beyondOf(falling(3, 0.1, 40)) });
  assert.equal(end.status, "measured_continuation");
  near(end.length_m, 20, 1e-6, "met where they cross");
  assert.deepEqual([end.measured_m, end.guessed_m], [20, 0]);
  // A curved road: the last station exactly on it (the slab meets the ribbon), not on the deck's line.
  const curved = (p) => 0.002 * Math.max(0, p[0] - 40) ** 2;
  const c = setup({ deck: 3, to: 40 + CARRY_REACH_M, groundAt: curved });
  const last = c.plan.stations.at(-1);
  assert.equal(last.z, curved(last.p));
  // The deck's own shares and length are its mapped stretch's: all measured.
  assert.deepEqual([plan.lists.shares.measured, plan.lists.shares.guess, plan.lists.length_m], [1, 0, 40]);
  assert.deepEqual([c.plan.lists.shares.measured, c.plan.lists.shares.guess], [1, 0]);
});

test("the trust rules beyond the end: few returns, two levels, a jump (another deck) stop the measured run; a changed road, unchecked points, nothing read beyond: the map-only transition", () => {
  const rows = falling(3, 0.1, 30);
  const stop = (k, r) => setup({ deck: 3, to: 40 + CARRY_REACH_M, beyond: beyondOf(rows.map((x, m) => (m === k ? r(x) : x))) }).end;
  // Station 5 (10 m): too few returns, stacked, an overpass 5 m over it.
  for (const [what, r, why] of [["few", (x) => row(x[0], { deck: x[2], n: 3 }), "few returns"], ["stacked", (x) => row(x[0], { deck: x[2], n: 200, spread: 2 }), "stacked"], ["jump", (x) => row(x[0], { deck: x[2] + 5, n: 200 }), "a deck 4\\.8 m off it \\(another deck\\)"]]) {
    const e = stop(5, r);
    assert.equal(e.measured_m, 8, `${what}: ${JSON.stringify(e)}`);
    assert.equal(e.status, "measured_continuation");
    // The rest a guessed tail, saying where and why the measured run stopped.
    assert.match(e.guess, new RegExp(`stops 8 m along \\(${why}\\) before it meets the road`, "u"), what);
  }
  // At the first station: no measured run at all: the transition, saying why.
  const none = stop(1, (x) => row(x[0], { ground: 0, g: 200 }));
  assert.equal(none.status, "guessed_transition");
  assert.match(none.guess, /the survey shows no deck running on along the road \(beyond the end: the ground\)/u);
  // The road changed since it was read; points of an unchecked source; no reading beyond this end.
  assert.match(setup({ deck: 3, to: 40 + CARRY_REACH_M, beyond: beyondOf(rows, { line_digest: lineDigest([[40, 0], [41, 0]]) }) }).end.guess, /changed since it was measured/u);
  assert.match(setup({ deck: 3, to: 40 + CARRY_REACH_M, beyond: beyondOf(rows, { unchecked_sources: ["tile-x"] }) }).end.guess, /whose ground could not be checked/u);
  assert.match(setup({ deck: 3, to: 40 + CARRY_REACH_M }).end.guess, /nothing read beyond this end/u);
});

// The measured run ending within the join tolerance over its road, the
// road falling faster than the class's grade beyond (a made-up ramp): the
// ground flat at 0 to `flat` m past the map's end, then falling at `fall`.
const fallingRoad = (flat, fall) => (p) => (p[0] - 40 <= flat ? 0 : -fall * (p[0] - 40 - flat));
const ramp = (deck, grade, until, groundAt) => setup({ deck, highway: "motorway_link", to: 40 + CARRY_REACH_M, groundAt, beyond: beyondOf(falling(deck, grade, until)) });

// Every drawn station of the deck (its mapped stretch flat at `deck`, its
// carried stretch the measured run): never away from its measured height by
// more than the smoothing's SMOOTH_M (decks.mjs smoothProfiles).
function keepsMeasured(plan, deck, grade, why) {
  for (const x of plan.stations) {
    const want = x.carried ? deck - grade * (x.s - 40) : deck;
    near(x.z, want, SMOOTH_M + 1e-9, `${why}: the deck drawn away from its measured height at s ${x.s}`);
  }
}

test("no transition fits, and the survey's deck running on ends within the join tolerance over its road: it ends there at its measured height, the step to the road left and listed; the measured deck never bent", () => {
  // Measured 52 m on at 10 %, its last station 0.23 m over the road, the
  // road falling 9 % from there: the ramp's transition (6.8 %) never meets it.
  const { plan, end } = ramp(5.43, 0.1, 52, fallingRoad(52, 0.09));
  assert.equal(end.status, "measured_continuation", `a step in the air: ${JSON.stringify(end)}`);
  assert.deepEqual([end.length_m, end.measured_m, end.guessed_m, end.guess], [52, 52, 0, undefined]);
  keepsMeasured(plan, 5.43, 0.1, "T1");
  // The step listed: the deck's last measured height, the road's, between.
  assert.deepEqual(end.step, { deck_m: 0.23, road_m: 0, step_m: 0.23 });
  near(end.meets.height_m, 0.23, 1e-9, "the slab's end at its measured height");
  const last = plan.stations.at(-1);
  assert.deepEqual([last.s, last.meets], [92, true]);
  near(last.z, 0.23, 1e-9, "the last station measured, not the road's");
  assert.equal(plan.lists.let_go, null);
  assert.match(joinText(end), /until it meets the road \(a 0\.23 m step\) at world 92, 0, 0\.23 m: the survey's deck running on 52 m beyond the map's bridge, measured \(steepest 0\.1\), ending at its last measured height 0\.23 m, 0\.23 m over the road \(0 m\): a step left \(within the join tolerance, 1 m; no transition fits\)/u);
  // The road tilted 4 % across: a step end does not meet it, so its slab is
  // not tilted toward it (level across: the reading holds one height a
  // station); no end face listed, the step is.
  const across = ramp(5.43, 0.1, 52, (p) => fallingRoad(52, 0.09)(p) + 0.04 * p[1]);
  assert.deepEqual([across.end.step, across.end.end_face], [{ deck_m: 0.23, road_m: 0, step_m: 0.23 }, undefined]);
  assert.ok(across.plan.stations.every((x) => !x.tilt || (x.tilt[0] === 0 && x.tilt[1] === 0)), `tilted toward the road: ${JSON.stringify(across.plan.stations.filter((x) => x.tilt).map((x) => x.tilt).at(-1))}`);
  keepsMeasured(across.plan, 5.43, 0.1, "T1 across");
  // The finder's entry: sized by the step left, not by how far the map's end stood over the road.
  const found = deckSuspects({ decks: [{ key: "w1", name: null, highway: "motorway_link", status: "measured", at: [20, 0], measurement: { unread: null }, lists: plan.lists }] }, { deck_off_m: 0.5 }).find((x) => x.kind === "deck_end" && x.numbers.end === "end");
  assert.deepEqual([found.magnitude_m, found.numbers.step_m, found.numbers.apart_m], [0.23, 0.23, 5.43]);
  // The same run over a road that stays flat: the transition fits and is
  // kept (a guessed tail at the ramp's grade), no step.
  const flat = ramp(5.43, 0.1, 52, () => 0);
  assert.deepEqual([flat.end.status, flat.end.measured_m, flat.end.step, flat.end.meets.height_m], ["measured_continuation", 52, undefined, 0]);
  near(flat.end.guessed_m, 0.23 / (limitsFor("motorway_link").deck_grade - TRANSITION_MARGIN), 0.02, "the tail");
});

test("the run's end more than the join tolerance over its road is not joined by it: not joined where no transition fits, a guessed tail where one does (as before)", () => {
  // 1.2 m over a road falling 9 %: listed, the step left in the air.
  const over = ramp(6.4, 0.1, 52, fallingRoad(52, 0.09)).end;
  assert.equal(over.status, "not_joined", JSON.stringify(over));
  assert.match(over.why, /no transition fits: the road runs 100 m to the road's end \(the survey's deck running on 52 m of it\)/u);
  assert.equal(over.step, undefined);
  // 1.2 m over at a gentle 2 %, the road then falling 20 %: not joined either.
  const gentle = ramp(1.6, 0.02, 20, fallingRoad(20, 0.2)).end;
  assert.deepEqual([gentle.status, gentle.step], ["not_joined", undefined], JSON.stringify(gentle));
  // 1.2 m over a flat road: the transition after it at the ramp's grade.
  const tail = ramp(6.4, 0.1, 52, () => 0).end;
  assert.deepEqual([tail.status, tail.measured_m, tail.step], ["measured_continuation", 52, undefined]);
  near(tail.guessed_m, 1.2 / (limitsFor("motorway_link").deck_grade - TRANSITION_MARGIN), 0.02, "the tail");
});

test("a run that meets its road by going below it is unchanged: it meets where it crosses, not at its first station within the join tolerance", () => {
  // 10 % from 3 m over a flat road: within 1 m from 22 m on, crossing at 30 m.
  const { plan, end } = setup({ deck: 3, to: 40 + CARRY_REACH_M, beyond: beyondOf(falling(3, 0.1, 40)) });
  assert.deepEqual([end.status, end.length_m, end.measured_m, end.guessed_m, end.step], ["measured_continuation", 30, 30, 0, undefined]);
  assert.equal(plan.lists.let_go, null);
});

test("a run ending within the join tolerance over a road that keeps falling steeply: the deck keeps every measured height, whatever its grade; the step, at most END_JOIN_M, listed", () => {
  // 5 %, 14 % (as steep as a measured run may step) and a run of 4 m from
  // 1.5 m over: each ends 0.9 to 0.94 m over a road then falling 20 %.
  for (const [deck, grade, until, stepM] of [[1.9, 0.05, 20, 0.9], [3.7, 0.14, 20, 0.9], [1.5, 0.14, 4, 0.94]]) {
    const { plan, end } = ramp(deck, grade, until, fallingRoad(until, 0.2));
    assert.equal(end.status, "measured_continuation", JSON.stringify(end));
    keepsMeasured(plan, deck, grade, `${grade} to ${until} m`);
    assert.equal(end.length_m, until);
    assert.deepEqual(end.step, { deck_m: stepM, road_m: 0, step_m: stepM });
    assert.ok(end.step.step_m <= END_JOIN_M);
  }
});

test("the road's pieces left drawn: the carried stretches cut out, the cut ends square", () => {
  const line = [[0, 0], [10, 0], [30, 0]];
  assert.deepEqual(roadPieces(line, [{ from_m: 0, to_m: 12 }]), [{ line: [[12, 0], [30, 0]], start: false, end: true }]);
  assert.deepEqual(roadPieces(line, [{ from_m: 25, to_m: 30 }]), [{ line: [[0, 0], [10, 0], [25, 0]], start: true, end: false }]);
  assert.deepEqual(roadPieces(line, [{ from_m: 0, to_m: 5 }, { from_m: 25, to_m: 30 }]).map((p) => p.line), [[[5, 0], [10, 0], [25, 0]]]);
  assert.deepEqual(roadPieces(line, [{ from_m: 0, to_m: 30 }]), []);
  assert.deepEqual(roadPieces(line, []), [{ line, start: true, end: true }]);
});

test("the decks file: only the current method (DECK_METHOD_VERSION) read; an older or other one refused, naming the file, its method, the method needed and the command; a reading beyond checked", () => {
  const line = [[0, 0], [4, 0]];
  const body = (version, decks) => ({ format: "world-harness/decks", version: 1, place: "p", square: "", survey: { id: "s", flown: "2024-01-01", vertical_datum: "NAVD88", credit: "c" }, method: { version, text: "t" }, station_fields: ["s", "deck_returns", "deck_m", "deck_p10_m", "deck_p90_m", "ground_returns", "ground_m"], checks: {}, decks });
  const e = entryOf("w1", line, [row(0, { deck: 1, n: 50 }), row(2, { deck: 1, n: 50 })]);
  assert.equal(DECK_METHOD_VERSION, 9);
  assert.doesNotThrow(() => validateDecks(body(9, [{ ...e, beyond: [] }]), "v9"));
  assert.throws(() => validateDecks(body(9, [e]), "v9"), /needs exactly .*beyond/u);
  // 3 too: an unmerged branch's files carry it with other contents; 4: stations and digests in the
  // sphere's plan frame (before projection.mjs moved to the ellipsoid's two radii); 5: read on the
  // outline only (before place-cells.mjs: a deck over a sea area's cells has no stations there).
  for (const old of [1, 2, 3, 4, 5, 6, 7, 8]) {
    assert.throws(() => validateDecks(body(old, [{ ...e, beyond: [] }]), "849V/QJ/decks.json"), new RegExp(`^Error: 849V/QJ/decks\\.json: decks of method version ${old}; this harness reads method version 9 only: derive the decks again \\(node pipeline/derive-decks\\.mjs <place\\.json> <point-cloud-folder> --survey=<survey\\.json>\\)$`, "u"));
  }
  assert.throws(() => validateDecks(body(9, [{ ...e, beyond: beyondOf([row(0)], { end: "middle" }) }]), "v9"), /"start" or "end"/u);
  assert.throws(() => validateDecks(body(9, [{ ...e, beyond: [...beyondOf([row(0)]), ...beyondOf([row(0)])] }]), "v9"), /one reading beyond each end/u);
});

test("the finder: one entry per deck end carried or not joined; not joined on a measured deck ranked, the rest flags", () => {
  const entry = (j) => ({ key: "w1", name: null, highway: "residential", status: "measured", at: [20, 0], measurement: { unread: null }, lists: { ...setup({ deck: 3 }).plan.lists, joins: j } });
  const joins = [setup({ deck: 3 }).end, setup({ deck: -3 }).end, setup({ deck: 3, to: 40 + CARRY_REACH_M, beyond: beyondOf(falling(3, 0.1, 30)) }).end];
  const ends = deckSuspects({ decks: [entry(joins)] }, { deck_off_m: 0.5 }).filter((s) => s.kind === "deck_end");
  assert.deepEqual(ends.map((s) => [s.tag, s.measured, !!s.flag]), [["guessed_transition", false, true], ["not_joined", true, false], ["measured_continuation", false, true]]);
  assert.ok(ends.every((s) => s.osm[0] === "w1" && s.osm.includes("w2")));
  // A joined end: listed only where an end face is left past its tolerance.
  const face = (past) => ({ end: "start", at: [0, 0], status: "joined", roads: ["w0"], road_m: 0, deck_m: 0, end_face: { road_left_m: 0.3, road_right_m: -0.3, level: { over_m: 0.35, under_m: 0.25 }, left: { over_m: past ? 0.2 : 0.05, under_m: 0 }, ...(past ? { past_m: END_FACE_M } : {}) } });
  const joined = deckSuspects({ decks: [entry([face(true), face(false)])] }, { deck_off_m: 0.5 }).filter((s) => s.kind === "deck_end");
  assert.deepEqual(joined.map((s) => [s.tag, !!s.flag, s.numbers.end_face.over_m]), [["joined", true, 0.2]]);
  assert.match(joined[0].text, /an end face left/u);
  // Not listed again under the deck's other entries.
  const rest = deckSuspects({ decks: [entry(joins)] }, { deck_off_m: 0.5 }).filter((s) => s.kind !== "deck_end");
  assert.ok(rest.every((s) => !/not joined/u.test(s.text)), JSON.stringify(rest.map((s) => s.text)));
});

// --- The drive check following a slab drawn on along a road -----------------

const W = (e, n, h) => [e, h, -n];
const ny = ([a, b, c]) => (b[2] - a[2]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[2] - a[2]);
const up = (t) => (ny(t.points) >= 0 ? t : { ...t, points: [t.points[0], t.points[2], t.points[1]] });
function ground(fn, [x0, x1] = [-60, 200]) {
  const out = [];
  for (let e = x0; e < x1; e += 1) for (let n = -10; n < 10; n += 1) {
    const [a, b, c, d] = [[e, n], [e + 1, n], [e + 1, n + 1], [e, n + 1]].map(([x, y]) => W(x, y, fn(x, y)));
    out.push(up({ kind: "ground", key: "road:vehicle", points: [a, b, c] }), up({ kind: "ground", key: "road:vehicle", points: [a, c, d] }));
  }
  return out;
}
function slab(x0, x1, zAt, solid = "s", off = 0, tilt = () => 0) {
  const out = [];
  for (let e = x0; e < x1 - 1e-9; e += 0.5) {
    const f = Math.min(e + 0.5, x1);
    const [a, b, c, d] = [W(e, off + 3, zAt(e) + tilt(e)), W(e, off - 3, zAt(e) - tilt(e)), W(f, off - 3, zAt(f) - tilt(f)), W(f, off + 3, zAt(f) + tilt(f))];
    out.push(up({ kind: "deck", solid, points: [a, b, c] }), up({ kind: "deck", solid, points: [a, c, d] }));
  }
  return out;
}
const seg = (line, k, deck) => ({ key: k, highway: "residential", deck, width_m: 6, line });
const judgeOn = (tris, segments, extra = {}) => judgeRoute(surfaceIndex(tris), { id: "r", segments, start: {}, end: {}, crossings: [], ...extra });
const crit = (r) => [...new Set(r.failures.filter((f) => !f.flag).map((f) => f.criterion))].sort();

test("the drive check follows a slab drawn on along the road past the bridge's end, both ways, and steps off it onto the road where it meets it", () => {
  // The bridge x 0 to 40 at 3 m, drawn on along both roads at 12 % to meet the flat road at x -25 and 65.
  const z = (e) => Math.min(3, Math.max(0, 3 - 0.12 * Math.max(-e, e - 40)));
  const tris = [...ground(() => 0), ...slab(-25, 65, z)];
  const r = judgeOn(tris, [seg([[-150, 0], [0, 0]], "w0", false), seg([[0, 0], [40, 0]], "w1", true), seg([[40, 0], [190, 0]], "w2", false)]);
  // No step, hole or dead end; its grade within 15 %; the corners of a straight transition are not smooth (judged, not hidden).
  assert.deepEqual(crit(r), ["smoothness"], JSON.stringify(r.failures));
  assert.ok(r.failures.filter((f) => f.criterion === "smoothness").every((f) => [0, 40, -25, 65].some((x) => Math.abs(f.at[0] - x) < 6)), JSON.stringify(r.failures));
  // Judged to APPROACH_M (40 m) past where it leaves the slab, each way: 25 + 40 + 40 + 25 + 40.
  near(r.length_m, 170, 0.5, "the route's judged length");
  // Without the slab drawn on: a 3 m step at each end.
  const bare = judgeOn([...ground(() => 0), ...slab(0, 40, () => 3)], [seg([[-150, 0], [0, 0]], "w0", false), seg([[0, 0], [40, 0]], "w1", true), seg([[40, 0], [190, 0]], "w2", false)]);
  assert.deepEqual(crit(bare), ["steps"]);
  // A slab drawn on too steeply along the road: a grade fault on a deck (not a road's survey flag).
  const steep = judgeOn([...ground(() => 0), ...slab(0, 50, (e) => (e <= 40 ? 3 : 3 - 0.3 * (e - 40)))], [seg([[0, 0], [40, 0]], "w1", true), seg([[40, 0], [190, 0]], "w2", false)], { start: { declared: "test" } });
  const g = steep.failures.find((f) => f.criterion === "grade");
  assert.ok(g && !g.flag && /on a deck/u.test(g.text), JSON.stringify(steep.failures));
  // Read past the bridge's own stretch too: on the slab drawn on along w2, a deck's fault.
  const later = judgeOn([...ground(() => 0), ...slab(0, 60, (e) => (e <= 45 ? 3 : 3 - 0.3 * (e - 45)))], [seg([[0, 0], [40, 0]], "w1", true), seg([[40, 0], [190, 0]], "w2", false)], { start: { declared: "test" } });
  assert.match(later.failures.find((f) => f.criterion === "grade").text, /on a deck drawn on along w2/u);
  // A slab drawn on to where the road read ends, standing over the ground: dangling.
  const hanging = judgeOn([...ground(() => 0), ...slab(0, 80, () => 3)], [seg([[0, 0], [40, 0]], "w1", true), seg([[40, 0], [60, 0]], "w2", false)], { start: { declared: "test" } });
  assert.ok(hanging.failures.some((f) => f.criterion === "dangling" && /stands 3 m over the ground/u.test(f.text)), JSON.stringify(hanging.failures));
  // An overpass crossing the road beyond: the traveller on the ground stays on it.
  const over = judgeOn([...ground(() => 0), ...slab(0, 40, () => 0.05), ...slab(70, 80, () => 6, "o")], [seg([[0, 0], [40, 0]], "w1", true), seg([[40, 0], [190, 0]], "w2", false)], { start: { declared: "test" } });
  assert.deepEqual(crit(over), [], JSON.stringify(over.failures));
});

test("a slab followed along the road is followed within its class's step on a deck (deck_grade): a busway's 10 % allowance, not its road's 7 %", () => {
  // A busway bridge x 0 to 40 at 3 m, its slab drawn on along w2 with a drop of `d` m over half a metre at x 50, then
  // down at 9 % to the flat road. The traveller's first sample on the drop lies about d / 2 off where its grade takes it:
  // within a busway's deck step (0.1 × 0.25 + 0.05 = 0.075 m) it stays on the slab; past it, it falls to the ground.
  const zOf = (d) => (e) => (e <= 50 ? 3 : Math.max(0, 3 - d - 0.09 * Math.max(0, e - 50.5)));
  const busSeg = (line, k, deck) => ({ ...seg(line, k, deck), highway: "busway" });
  const run = (d, highway = "busway") => judgeOn([...ground(() => 0), ...slab(0, 50, zOf(d)), ...slab(50, 50.5, zOf(d)), ...slab(50.5, 90, zOf(d))],
    [{ ...busSeg([[0, 0], [40, 0]], "w1", true), highway }, { ...busSeg([[40, 0], [190, 0]], "w2", false), highway }], { start: { declared: "test" } });
  const within = run(0.144);
  assert.ok(!crit(within).includes("steps"), JSON.stringify(within.failures));
  const past = run(0.16);
  assert.ok(past.failures.some((f) => f.criterion === "steps" && /onto the ground/u.test(f.text)), JSON.stringify(past.failures));
  // A ramp's deck step is its grade's (7 %: 0.0675 m): the same drop of 0.144 m is not followed.
  assert.ok(run(0.144, "motorway_link").failures.some((f) => f.criterion === "steps" && /onto the ground/u.test(f.text)));
});

test("the drive check reads a slab's end across the line: level against a road tilted across it fails steps at the edge; tilted to it passes", () => {
  const road = (p0, p1) => (p0 >= 40 ? 0.1 * p1 : 0);
  const segs = [seg([[0, 0], [40, 0]], "w1", true), seg([[40, 0], [190, 0]], "w2", false)];
  const level = judgeOn([...ground(road), ...slab(0, 40, () => 0.05)], segs, { start: { declared: "test" } });
  const edge = level.failures.find((f) => f.criterion === "steps");
  // The road's ground beyond at 10 % across, past the 6 % limit: the ground blamed.
  assert.ok(edge.ground_at_fault && /the road's ground is tilted 10 % across, past its limit of 6 %: the road's ground is at fault, not the deck/u.test(edge.text), edge.text);
  // At 5 % (within the limit) a level slab's edge still steps (0.14 m), the ground not blamed.
  const mild = judgeOn([...ground((p0, p1) => (p0 >= 40 ? 0.05 * p1 : 0)), ...slab(0, 40, () => 0.05)], segs, { start: { declared: "test" } }).failures.find((f) => f.criterion === "steps");
  assert.ok(mild && !mild.ground_at_fault && !/at fault/u.test(mild.text), JSON.stringify(mild));
  assert.ok(edge && /at the slab's end, 2\.75 m (left|right) of the line, its top stands 0\.(22|33) m (under|over) the road beyond/u.test(edge.text), JSON.stringify(level.failures));
  // The slab's last 10 m tilted to the road's 10 % across: no step.
  const tilted = judgeOn([...ground(road), ...slab(0, 40, () => 0.05, "s", 0, (e) => 0.3 * Math.max(0, (e - 30) / 10))], segs, { start: { declared: "test" } });
  assert.ok(!tilted.failures.some((f) => f.criterion === "steps"), JSON.stringify(tilted.failures));
});

test("the drive check judges a slab tilted across: past the class's crossfall (6 %) a fault, at it passes; a place's own limit", () => {
  const segs = [seg([[0, 0], [40, 0]], "w1", true), seg([[40, 0], [190, 0]], "w2", false)];
  const on = (fall, options) => judgeRoute(surfaceIndex([...ground((e) => (e >= 40 ? 0 : -5)), ...slab(0, 40, () => 0.05, "s", 0, () => fall * 3)]), { id: "r", segments: segs, start: { declared: "test" }, end: {}, crossings: [] }, options);
  const steep = on(0.08).failures.find((f) => f.criterion === "crossfall");
  assert.ok(steep && Math.abs(steep.value - 0.08) < 1e-3 && !steep.flag, JSON.stringify(on(0.08).failures));
  assert.equal(on(0.059).failures.find((f) => f.criterion === "crossfall"), undefined);
  assert.equal(on(0.08, { overrides: { residential: { crossfall: 0.1, reason: "test" } } }).failures.find((f) => f.criterion === "crossfall"), undefined);
});

test("crossfall is read along the slab's own rows: a slab twisted at a joint fails, level rows turned at a bend pass (read across the line they would not)", () => {
  // Two deck ways meeting at 30 m; the second tilted 15 % or 30 % across over its first 5 m.
  const two = [seg([[-40, 0], [0, 0]], "w1", false), seg([[0, 0], [30, 0]], "w2", true), seg([[30, 0], [60, 0]], "w4", true), seg([[60, 0], [100, 0]], "w3", false)];
  for (const c of [0.15, 0.3]) {
    const r = judgeOn([...ground((e) => (e < 0 || e > 60 ? 5 : 0)), ...slab(0, 30, () => 5, "a"), ...slab(30, 60, () => 5, "b", 0, (e) => (e <= 35 ? c * 3 : 0))], two);
    const f = r.failures.find((x) => x.criterion === "crossfall");
    assert.ok(f && Math.abs(f.value - c) < 0.01, `${c}: ${JSON.stringify(r.failures)}`);
  }
  // Steep crossfall (40 %, 60 %) is named crossfall, not only steps or width.
  for (const c of [0.4, 0.6]) {
    const r = judgeOn([...ground((e) => (e < 0 || e > 60 ? 5 : 0)), ...slab(0, 60, () => 5, "a", 0, (e) => (e >= 20 && e <= 40 ? c * 3 : 0))], [seg([[-40, 0], [0, 0]], "w1", false), seg([[0, 0], [60, 0]], "w2", true), seg([[60, 0], [100, 0]], "w3", false)]);
    assert.ok(r.failures.some((x) => x.criterion === "crossfall" && Math.abs(x.value - c) < 0.01), `${c}: ${JSON.stringify(r.failures.map((x) => x.criterion))}`);
    // (Its width and middle read across the tilted top too, not cut short: no width or sideways step.)
    assert.ok(!r.failures.some((x) => x.criterion === "width" || x.criterion === "sideways"), `${c}: ${JSON.stringify(r.failures.map((x) => x.criterion))}`);
  }
  // A slab level across rising steeply along (80 %): its top triangles' diagonals run across the line too, rising; its rows do not: no crossfall.
  const steepAlong = judgeOn([...ground((e) => (e < 0 || e > 60 ? 5 : 0)), ...slab(0, 10, (e) => 5 + 0.8 * e, "a")], [seg([[0, 0], [10, 0]], "w2", true)], { start: { declared: "test" }, end: { declared: "test" } });
  assert.equal(steepAlong.failures.find((x) => x.criterion === "crossfall"), undefined, JSON.stringify(steepAlong.failures.filter((x) => x.criterion === "crossfall")));
  // A deck rising 15 % through a 60° bend at a joint, its rows level across (deckMesh), mitred at the bend.
  const bend = [[0, 0], [20, 0], [20 + 20 * Math.cos(Math.PI / 3), 20 * Math.sin(Math.PI / 3)]];
  const plan = { width_m: 6, stations: stationsOf(bend).map((x) => ({ ...x, z: 5 + 0.15 * x.s, in: true })) };
  plan.parts = [plan.stations.map((x, k) => k)];
  const mesh = deckMesh(plan);
  const tris = mesh.groups.flatMap((g) => g.triangles.map((t) => ({ kind: "deck", solid: "d", points: t.map((v) => mesh.positions[v]) })));
  const flat = ground(() => 0, [-60, 80]);
  const route = [seg([[0, 0], [20, 0]], "w2", true), seg([bend[1], bend[2]], "w4", true)];
  const r = judgeOn([...flat, ...tris], route, { start: { declared: "test" }, end: { declared: "test" } });
  assert.equal(r.failures.find((x) => x.criterion === "crossfall"), undefined, JSON.stringify(r.failures.filter((x) => x.criterion === "crossfall")));
  // Read across the second way's line at the bend instead (the first version): the rise along the slab between its turned rows reads as crossfall past 6 %.
  const index = surfaceIndex([...flat, ...tris]);
  const d = [Math.cos(Math.PI / 3), Math.sin(Math.PI / 3)];
  const at = [20 + 0.25 * d[0], 0.25 * d[1]];
  const top = (o) => Math.max(...index.at([at[0] - d[1] * o, at[1] + d[0] * o]).filter((q) => q.kind === "deck" && q.up).map((q) => q.z));
  assert.ok(Math.abs(top(2.75) - top(-2.75)) / 5.5 > 0.06, `${top(2.75)} ${top(-2.75)}`);
});

test("crossfall on a grade is read along the row, not a quad's diagonal: both signs of grade and tilt, a 12 m deck; and at its edges, not only on its line", () => {
  // A slab in 2 m quads (the diagonal 18° off square on 6 m, 9.5° on 12 m), rising or falling along, tilted either way across.
  const quads = (width, f, solid = "q") => {
    const out = [];
    for (let e = 0; e < 60; e += 2) for (const [n0, n1] of [[-width / 2, width / 2]]) {
      const P = (x, n) => W(x, n, f(x, n));
      const [a, b, c, d] = [P(e, n0), P(e + 2, n0), P(e + 2, n1), P(e, n1)];
      out.push(up({ kind: "deck", solid, points: [a, b, c] }), up({ kind: "deck", solid, points: [a, c, d] }));
    }
    return out;
  };
  const on = (width, g, c) => {
    const segs = [{ ...seg([[0, 0], [60, 0]], "w2", true), width_m: width }];
    const r = judgeOn([...ground(() => -20), ...quads(width, (x, n) => 5 + g * x + c * n)], segs, { start: { declared: "test" }, end: { declared: "test" } });
    return r.failures.find((x) => x.criterion === "crossfall")?.value ?? 0;
  };
  for (const g of [0.15, -0.15]) for (const c of [0.1, -0.1]) near(on(6, g, c), 0.1, 0.002, `grade ${g}, tilt ${c}`);
  near(on(12, -0.07, 0.07), 0.07, 0.002, "a 12 m deck tilted 7 % on a -7 % ramp");
  assert.equal(on(6, 0.15, 0.05), 0, "5 % on a 15 % grade passes");
  // Tilted only in its outer strips (its middle 3 m level): read 0.25 m inside each edge, not on its line.
  const strips = [];
  for (let e = 0; e < 60; e += 2) for (const [n0, n1, f] of [[-3, -1.5, (n) => 0.2 * (n + 1.5)], [-1.5, 1.5, () => 0], [1.5, 3, (n) => -0.2 * (n - 1.5)]]) {
    const P = (x, n) => W(x, n, 5 + f(n));
    const [a, b, c, d] = [P(e, n0), P(e + 2, n0), P(e + 2, n1), P(e, n1)];
    strips.push(up({ kind: "deck", solid: "s", points: [a, b, c] }), up({ kind: "deck", solid: "s", points: [a, c, d] }));
  }
  const edges = judgeOn([...ground(() => -20), ...strips], [seg([[0, 0], [60, 0]], "w2", true)], { start: { declared: "test" }, end: { declared: "test" } });
  near(edges.failures.find((x) => x.criterion === "crossfall")?.value ?? 0, 0.2, 0.002, "the outer strips");
});

test("the drive check never steps onto a slab from the ground along a road: a slab lying on the road farther on is not followed", () => {
  const tris = [...ground(() => 0), ...slab(0, 40, () => 0.05), ...slab(100, 110, () => 0.05, "o")];
  const r = judgeOn(tris, [seg([[0, 0], [40, 0]], "w1", true), seg([[40, 0], [190, 0]], "w2", false)], { start: { declared: "test" } });
  // Judged to 40 m past the bridge's slab, not past the other one.
  near(r.length_m, 80, 0.5, "the judged length");
  // Nor a slab beside the road (a carriageway alongside, 2 m off its line, over half the road) running on from the bridge's end.
  const beside = judgeOn([...ground(() => 0), ...slab(0, 40, () => 0.05), ...slab(30, 120, () => 0.05, "c", 2)], [seg([[0, 0], [40, 0]], "w1", true), seg([[40, 0], [190, 0]], "w2", false)], { start: { declared: "test" } });
  near(beside.length_m, 80, 0.5, "beside");
});

test("a route's approach runs on through a way split, and the roads crossing under any of its stretches are listed", async () => {
  const { bridgeRoutes } = await import("../pipeline/lib/drive-routes.mjs");
  const f = (k, line, tags) => ({ source_key: k, line, tags });
  const features = [
    f("w1", [[0, 0], [40, 0]], { highway: "residential", bridge: "yes" }),
    f("w2", [[40, 0], [50, 0]], { highway: "residential" }),
    f("w3", [[50, 0], [300, 0]], { highway: "residential" }),
    // A road crossing under w3 (no shared node).
    f("w9", [[80, -20], [80, 20]], { highway: "residential" }),
  ];
  const structures = { ways: new Map([["w1", "bridge"]]) };
  const [b] = bridgeRoutes({ features, structures, index: surfaceIndex([...ground(() => 0), ...slab(0, 40, () => 0)]), inPlace: () => true });
  const route = b.routes.find((r) => r.id.includes("to w2"));
  assert.deepEqual(route.segments.map((x) => x.key), ["w1", "w2", "w3"]);
  near(route.segments.slice(1).reduce((sum, x) => sum + Math.hypot(x.line.at(-1)[0] - x.line[0][0], x.line.at(-1)[1] - x.line[0][1]), 0), 150, 1e-6, "read 150 m on");
  assert.deepEqual(route.crossings.map((c) => [c.key, Math.round(c.s)]), [["w9", 80]]);
});

test("constants as documented", () => {
  // The crossfall limits ([CROSSFALL]: 6 %, a path's 1:48, steps none) and the headroom (a path's clearance).
  assert.deepEqual([limitsFor("motorway").crossfall, limitsFor("residential").crossfall, limitsFor("footway").crossfall, limitsFor("steps").crossfall, MIN_HEADROOM_M], [0.06, 0.06, 1 / 48, Infinity, 2.4]);
  assert.deepEqual([CARRY_REACH_M, CARRY_TURN_DEG, LAND_GRADE_MAX, TRANSITION_MARGIN, END_JOIN_M, STATION_M, DECK_GRADE], [100, 60, 0.25, 0.002, 1, 2, 0.15]);
});
