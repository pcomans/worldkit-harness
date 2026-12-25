// Ways through buildings (pipeline/lib/passages.mjs; docs/SHAPES.md, Ways
// through buildings): which passages are drawn, their ground from their
// portals, their openings cut in pieces each with its own ceiling (with and
// without maxheight, capped, under a raised base, side by side and
// crossing), ways above the ground not drawn inside a building; the one
// reader every program shares; the drive check's headroom and portals
// (docs/DRIVE-CHECK.md, Passages); and end to end on the synthetic
// world-tree place (a deck over a passage left as it is, a failure; the
// drive check run alone agreeing with the build's). Made-up outlines and ways only.

import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

import { passageGroundOf } from "../pipeline/lib/road-ground.mjs";
import { MIN_WALL_M, OPENING_MARGIN_M, OVER_GUESS_M, PIECE_M, PORTAL_READ_M, SLAB_M, aboveGroundReason, asDrawn, openingBoxes, openingCeilings, openingPlan, overGuess, wallsAcrossWays, passageGround, passageGrounds, passageLevel, planPassages, readAsDrawn, throughBuildings } from "../pipeline/lib/passages.mjs";
import { CLEARANCE_M, decksAcrossWays, maxheightNotRead, maxheightOf } from "../pipeline/lib/decks.mjs";
import { checkPassages, passageRoutes } from "../pipeline/lib/drive-routes.mjs";
import { surfaceIndex } from "../pipeline/lib/drive-check.mjs";
import { findStructures } from "../pipeline/lib/structures.mjs";
import { classify } from "../pipeline/lib/classify.mjs";
import { pavementWays } from "../pipeline/lib/pavement-ways.mjs";
import { area, bounds, canonicalMultiPolygon, clipLine, lineLength, pointInMultiPolygon } from "../pipeline/lib/geometry.mjs";
import { ClipType, combine, difference, intersect } from "../pipeline/lib/booleans.mjs";
import { limitsFor } from "../pipeline/lib/road-limits.mjs";
import { treeTiles } from "./reader.mjs";
import { EAST_CELL, PROJECTION, plane, writeWorldPlace } from "./fixtures/world-place.mjs";
import { temporaryDir } from "./helpers.mjs";

const near = (a, b, tol, why = "") => assert.ok(Math.abs(a - b) <= tol, `${why}: ${a}, not ${b}`);
const box = (x0, y0, x1, y1) => [[[[x0, y0], [x1, y0], [x1, y1], [x0, y1]]]];
const outline = (key, footprint) => ({ key, footprint, box: bounds(footprint) });
const way = (id, line, tags) => ({ source_key: `w${id}`, tags, point: null, line, area: null });
const union = (multis) => multis.reduce((u, m) => combine(ClipType.Union, u, m), []);

test("a passage's level: absent or 0 is street level; above 0 (any of a list) upper; only under 0 below; not a number unknown", () => {
  for (const level of [undefined, "0", " 0 ", "0;0"]) assert.equal(passageLevel(level == null ? {} : { level }), "ground", String(level));
  for (const level of ["1", "2", "0;1", "1.5"]) assert.equal(passageLevel({ level }), "upper", level);
  for (const level of ["-1", "-2;-1"]) assert.equal(passageLevel({ level }), "below", level);
  assert.equal(passageLevel({ level: "ground" }), "unknown");
});

test("rule f: above the ground by layer or level above 0, without a bridge or tunnel tag", () => {
  assert.equal(aboveGroundReason({ highway: "footway", layer: "2" }), "layer=2");
  assert.equal(aboveGroundReason({ highway: "footway", level: "3" }), "level=3");
  assert.equal(aboveGroundReason({ highway: "footway", level: "0;1" }), "level=0;1");
  for (const tags of [{ layer: "2", bridge: "yes" }, { layer: "1", tunnel: "building_passage" }, { layer: "0" }, { layer: "-1" }, { level: "0" }, {}]) assert.equal(aboveGroundReason({ highway: "footway", ...tags }), null, JSON.stringify(tags));
});

test("the ground through a building: its portals' survey (a metre outside), straight between two portals, level from one; none where no portal is reached", () => {
  const B = box(0, 0, 20, 10);
  const survey = (x) => 10 + 0.1 * x; // rises 0.1 a metre east
  // Straight through, west to east: portals at x 0 and 20, read at -1 and 21.
  const g = passageGround([{ key: "w1", line: [[-5, 5], [0, 5], [10, 5], [20, 5], [25, 5]] }], B, survey);
  const zs = g.ways.get("w1").nodes.map((n) => n.z);
  near(zs[1], survey(-PORTAL_READ_M), 1e-9, "the west portal");
  near(zs[3], survey(20 + PORTAL_READ_M), 1e-9, "the east portal");
  near(zs[2], (survey(-1) + survey(21)) / 2, 1e-6, "halfway, straight between them");
  assert.deepEqual(g.portals.map((p) => p.read_at), [[-1, 5], [21, 5]]);
  // Its ground for the fit: inside, interpolated; outside, the caller's (null).
  const of = passageGroundOf([g.ways.get("w1").nodes]);
  near(of(15, 5.4), survey(-1) + ((15 + 1) / 22) * (survey(21) - survey(-1)), 0.06, "at x 15");
  assert.equal(of(-4, 5), null);
  // Several points inside between the portals (each a weighted mean of
  // neighbours not yet settled at the first sweep): straight between the
  // portals at every one, not the first sweep's guess repeated.
  const chain = passageGround([{ key: "w8", line: [[-5, 5], [2, 5], [6, 5], [11, 5], [15, 5], [19, 5], [25, 5]] }], B, survey).ways.get("w8").nodes;
  const straight = (x) => survey(-1) + ((x - 0) / 20) * (survey(21) - survey(-1));
  for (const n of chain.filter((m) => m.inside)) near(n.z, straight(n.p[0]), 1e-4, `at x ${n.p[0]}`);
  // A way crossing the outline between its nodes: the crossing inserted, a portal.
  const across = passageGround([{ key: "w2", line: [[-5, 5], [25, 5]] }], B, survey);
  assert.equal(across.ways.get("w2").nodes.filter((n) => n.portal).length, 2);
  // A branch from the way's middle to a dead end inside: level with where it leaves.
  const branch = passageGround([{ key: "w1", line: [[0, 5], [10, 5], [20, 5]] }, { key: "w3", line: [[10, 5], [10, 8]] }], B, survey);
  near(branch.ways.get("w3").nodes.at(-1).z, branch.ways.get("w1").nodes[1].z, 1e-6, "the dead end");
  // One portal only: level from it.
  const one = passageGround([{ key: "w4", line: [[0, 5], [8, 5]] }], B, survey);
  near(one.ways.get("w4").nodes[1].z, survey(-1), 1e-9, "level from its one portal");
  // A long chain inside, its points listed far from their portal first (a point with no neighbour's height
  // yet waits for the next sweep): every one with a height, straight between the portals.
  const deep = Array.from({ length: 9 }, (_, k) => [18 - k, 5]);
  const far = passageGround([{ key: "w6", line: deep }, { key: "w7", line: [[-10, 5], [10, 5]] }], B, survey).ways.get("w6").nodes;
  assert.ok(far.every((n) => Number.isFinite(n.z)), JSON.stringify(far.map((n) => n.z)));
  near(far[0].z, survey(-1), 1e-4, "a dead end reached through others: level from its one portal");
  // No portal: nothing reached.
  const none = passageGround([{ key: "w5", line: [[5, 5], [8, 5]] }], B, survey);
  assert.ok(none.ways.get("w5").nodes.every((n) => n.z == null));
});

test("which passages are drawn: at street level through a drawn building with a portal (the map alone deciding); each other one left out as before and listed with why", () => {
  const buildings = [outline("w100", box(0, 0, 20, 10))];
  const features = [
    way(1, [[0, 5], [20, 5]], { highway: "residential", tunnel: "building_passage" }),
    way(2, [[0, 2], [20, 2]], { highway: "busway", tunnel: "building_passage", level: "2" }),
    way(3, [[0, 8], [20, 8]], { highway: "footway", tunnel: "building_passage", level: "-1" }),
    way(4, [[40, 5], [60, 5]], { highway: "service", tunnel: "building_passage" }),
    way(5, [[5, 4], [8, 4]], { highway: "footway", tunnel: "building_passage" }),
    way(6, [[0, 7], [20, 7]], { highway: "elevator", tunnel: "building_passage" }),
    way(7, [[0, 3], [20, 3]], { highway: "service", tunnel: "yes" }),
  ];
  const plan = planPassages({ features, buildings });
  assert.deepEqual(plan.passages.map((p) => [p.key, p.status]), [["w1", "drawn"], ["w2", "upper"], ["w3", "below"], ["w4", "no_building"], ["w5", "no_portal"]]);
  assert.deepEqual([...plan.drawn], ["w1"]);
  // Its ground on the survey, apart from which are drawn.
  const grounds = passageGrounds(plan, buildings, (x) => 1 + x);
  assert.deepEqual([...grounds.groundOf.keys()], ["w1"]);
  near(grounds.groundOf.get("w1")(10, 5), 11, 1e-6, "halfway between its portals' 0 and 22");
  // Read as the road it is drawn as: classified, a ground way, graded; the others as before.
  const read = asDrawn(features, plan.drawn);
  assert.deepEqual(classify(read[0]), { kind: "road", road_class: "vehicle", width_m: 6 });
  assert.equal(read[0].passage, "building_passage");
  assert.equal(classify(features[0]), null, "the map's own: a tunnel, drawn as nothing");
  const structures = findStructures(read);
  assert.deepEqual([...structures.ways].sort(), [["w2", "tunnel"], ["w3", "tunnel"], ["w4", "tunnel"], ["w5", "tunnel"], ["w6", "tunnel"], ["w7", "tunnel"]]);
  assert.deepEqual(pavementWays(read, undefined, structures.ways).ways.map((w) => w.source_key), ["w1"]);
  // Through: at least a metre inside.
  assert.deepEqual(throughBuildings([[19.5, 5], [30, 5]], buildings), []);
  assert.deepEqual(throughBuildings([[18, 5], [30, 5]], buildings), [{ key: "w100", inside_m: 2 }]);
});

test("the one reader: the buildings as drawn (a part inside another not drawn, overlaps clipped, one outside the place left out), the passages planned on them, the features read as drawn", () => {
  const building = (id, ring, tags = { building: "yes" }) => ({ source_key: `w${id}`, tags, point: null, line: null, area: [[ring]] });
  const map = [
    building(100, [[0, 0], [20, 0], [20, 10], [0, 10]]),
    building(101, [[2, 2], [8, 2], [8, 8], [2, 8]], { building: "yes", "building:part": "yes" }),
    building(102, [[100, 0], [120, 0], [120, 10], [100, 10]]),
    way(1, [[-5, 5], [25, 5]], { highway: "residential", tunnel: "building_passage" }),
    way(2, [[95, 5], [125, 5]], { highway: "residential", tunnel: "building_passage" }),
  ];
  const asRead = readAsDrawn(map, box(-50, -50, 50, 50));
  assert.deepEqual(asRead.outlines.map((o) => o.key), ["w100"], "the part not drawn; the one outside the place not either");
  assert.deepEqual([...asRead.partsNotDrawn.keys()], ["w101"]);
  assert.deepEqual(asRead.plan.passages.map((p) => [p.key, p.status]), [["w1", "drawn"], ["w2", "no_building"]]);
  assert.deepEqual(asRead.plan, planPassages({ features: map, buildings: asRead.outlines }));
  assert.deepEqual(asRead.features.map((f) => f.tags.tunnel ?? null), [null, null, null, null, "building_passage"]);
});

test("openings in plan: the way's width and a margin each side, through the facade, cut along the way in pieces of at most PIECE_M; side by side ones kept apart", () => {
  const B = outline("w100", box(0, 0, 30, 20));
  const p = (key, line, width_m) => ({ key, line, width_m, buildings: [{ key: "w100" }] });
  // A 6 m road along y 10: 30 m inside, so 8 pieces of 3.75 m; together an opening 7 m wide, the facade cut whole.
  const pieces = openingPlan([p("w1", [[0, 10], [30, 10]], 6)], [B]).get("w100");
  assert.deepEqual(pieces.map((x) => [x.way, x.n]), Array.from({ length: 8 }, (_, n) => ["w1", n]));
  for (const x of pieces) near(area(x.inside), 3.75 * (6 + 2 * OPENING_MARGIN_M), 0.01, `piece ${x.n}`);
  for (const x of pieces.slice(1, -1)) assert.ok(lineLength(x.line) <= PIECE_M + 1e-9);
  const cut = union(pieces.map((x) => x.ribbon));
  near(area(intersect(B.footprint, cut)), 30 * (6 + 2 * OPENING_MARGIN_M), 0.01, "together");
  // No sliver of wall left across a portal: the building less them is the two sides only.
  const rest = difference(B.footprint, cut);
  assert.equal(rest.length, 2);
  assert.ok(rest.every((polygon) => polygon[0].every(([, y]) => y <= 6.5 + 0.002) || polygon[0].every(([, y]) => y >= 13.5 - 0.002)), JSON.stringify(rest));
  // A slanted facade met by the way's end: still cut whole across it.
  const slant = outline("w101", [[[[0, 0], [30, 0], [30, 20], [5, 20]]]]);
  const s = openingPlan([{ ...p("w2", [[2.5, 10], [30, 10]], 6), buildings: [{ key: "w101" }] }], [slant]).get("w101");
  assert.ok(pointInMultiPolygon([3.5, 13.4], union(s.map((x) => x.ribbon))), "the corner by the slanted wall is open");
  // A footway beside it 0.2 m away: its own pieces, nothing merged.
  const both = openingPlan([p("w1", [[0, 10], [30, 10]], 6), p("w3", [[0, 15.2], [30, 15.2]], 2)], [B]).get("w100");
  assert.deepEqual([...new Set(both.map((x) => x.way))], ["w1", "w3"]);
});

test("the building less its openings and the slabs over them: cut cleanly through a slanted facade at odd coordinates, no wall across a portal, no hole, the pieces sharing their edges", () => {
  // A building turned 37° about an odd point, a passage across it at another angle.
  const turn = (x, y) => { const a = (37 * Math.PI) / 180; return [123.4567 + x * Math.cos(a) - y * Math.sin(a), -87.6543 + x * Math.sin(a) + y * Math.cos(a)]; };
  const footprint = [[[[0, 0], [41.3, 0], [41.3, 23.7], [0, 23.7]].map(([x, y]) => turn(x, y))]];
  const B = outline("w100", footprint);
  const line = [turn(-3, 9.1), turn(20.2, 11.9), turn(44.4, 14.3)];
  const planned = openingPlan([{ key: "w1", line, width_m: 6, buildings: [{ key: "w100" }] }], [B]).get("w100");
  const opened = openingCeilings(planned, new Map([["w1", { line, width_m: 6, tags: { highway: "residential" } }]]), () => 0, { top_m: 20, underside_m: null });
  const { rest, slabs, opened_m2, thin_walls } = openingBoxes(footprint, opened);
  assert.equal(rest.length, 2, "the two sides, no wall across the portals");
  assert.ok(rest.every((r) => r[0].length === 1), "no hole");
  assert.ok(slabs.length >= planned.length);
  // Together the outline, to the cleaning's slivers (each polygon's points
  // within CLEAN_M of its edges: a few hundredths of a square metre here).
  const all = [...rest, ...slabs.map((x) => x.footprint)];
  near(area(union(all)), area(footprint), 0.05, "together the outline");
  near(area(all.flat()), area(footprint), 0.15, "summed");
  near(opened_m2, area(slabs.flatMap((x) => x.footprint)), 0.15, "what is opened, the slabs'");
  assert.deepEqual(thin_walls, []);
  for (const [k, x] of all.entries()) for (const y of all.slice(k + 1)) assert.ok(area(intersect(x, y)) < 0.05, "no two overlapping past a sliver");
  // Just inside each portal, on the way: under a slab only.
  for (const [p, q] of [[line[0], line[1]], [line[2], line[1]]]) {
    const portal = clipLine([p, q], footprint)[0][0];
    const d = [q[0] - p[0], q[1] - p[1]], l = Math.hypot(...d);
    const inside = [portal[0] + (d[0] / l) * 0.05, portal[1] + (d[1] / l) * 0.05];
    assert.ok(!rest.some((r) => pointInMultiPolygon(inside, r)) && slabs.some((x) => pointInMultiPolygon(inside, x.footprint)), `just inside the portal at ${portal}`);
  }
});

test("an opening's ceiling follows its passage: each piece its maxheight, else the decks' clearance (4.5 m, 2.5 m on foot), over its own highest ground; capped under the roof; none under a raised base or with no room", () => {
  const B = outline("w100", box(0, 0, 30, 20));
  const plan = (ways) => openingPlan(ways.map(([key, line, width_m]) => ({ key, line, width_m, buildings: [{ key: "w100" }] })), [B]).get("w100");
  const ground = (x) => 10 + 0.02 * x; // 10 to 10.6 m along it
  const ways = (tags) => new Map([["w1", { line: [[0, 10], [30, 10]], width_m: 6, tags }]]);
  const at = (tags, building) => openingCeilings(plan([["w1", [[0, 10], [30, 10]], 6]]), ways(tags), (x) => ground(x), building);
  // Piece n runs from x 3.75 n to 3.75 (n + 1): its ceiling over the ground at its east end.
  const road = at({ highway: "residential" }, { top_m: 30, underside_m: null });
  road.forEach((x, n) => {
    near(x.ceiling_m, ground(3.75 * (n + 1)) + CLEARANCE_M.vehicle, 0.002, `piece ${n}`);
    near(x.floor_m[0], ground(3.75 * n), 0.002, `piece ${n}'s low ground`);
  });
  assert.ok(road.at(-1).ceiling_m - road[0].ceiling_m > 0.5, "the ceiling rises with the ground, not held at its highest");
  assert.match(road[0].height_source, /PROVISIONAL: the clearance the decks' guess rule leaves over a vehicle road \(4\.5 m\)/u);
  assert.ok(road.every((x) => x.cut && !x.capped));
  const tagged = at({ highway: "residential", maxheight: "3.2" }, { top_m: 30, underside_m: null });
  near(tagged.at(-1).ceiling_m, ground(30) + 3.2, 0.002, "its maxheight");
  assert.equal(tagged[0].height_source, "its maxheight tag (3.2)");
  const foot = at({ highway: "footway" }, { top_m: 30, underside_m: null });
  near(foot.at(-1).ceiling_m, ground(30) + CLEARANCE_M.other, 0.002, "on foot");
  // Capped a slab under the roof: listed, each piece.
  const low = at({ highway: "residential" }, { top_m: 14, underside_m: null });
  assert.ok(low.every((x) => x.cut && x.capped && x.ceiling_m === 14 - SLAB_M), JSON.stringify(low.map((x) => [x.cut, x.capped, x.ceiling_m])));
  // Under a raised base high enough: no opening.
  const under = at({ highway: "residential" }, { top_m: 30, underside_m: 20 });
  assert.ok(under.every((x) => !x.cut && /passes under the building's raised base/u.test(x.why)));
  // No room under the roof at all.
  assert.ok(at({ highway: "residential" }, { top_m: 10.5, underside_m: null }).every((x) => !x.cut && /no room/u.test(x.why)));
  // A maxheight in feet and inches, the map's way: read (12'6" is 3.81 m).
  const feet = at({ highway: "residential", maxheight: "12'6\"" }, { top_m: 30, underside_m: null });
  near(feet.at(-1).ceiling_m, ground(30) + 3.81, 0.002, "12'6\" read as 3.81 m");
  for (const [value, metres] of [["12'6\"", 3.81], ["14'", 4.2672], ["13'10\"", 4.2164]]) {
    assert.equal(maxheightOf({ maxheight: value }), metres, `way with maxheight=${value}: read as ${maxheightOf({ maxheight: value })}, not ${metres} m`);
    assert.equal(maxheightNotRead({ maxheight: value }), null, `way with maxheight=${value}: listed as not read`);
  }
  // Malformed feet are not read: listed, the guess used.
  for (const value of ["12'99\"", "0'", "12'6"]) assert.equal(maxheightNotRead({ maxheight: value }), value, `way with maxheight=${value}: not listed as not read`);
  // A maxheight the one parser cannot read: the guess, said.
  const odd = at({ highway: "residential", maxheight: "below_default" }, { top_m: 30, underside_m: null });
  near(odd.at(-1).ceiling_m, ground(30) + CLEARANCE_M.vehicle, 0.002, "the guess");
  assert.match(odd[0].height_source, /PROVISIONAL: .*; its maxheight=below_default cannot be read as metres/u);
  assert.deepEqual([maxheightOf({ maxheight: "3.2 m" }), maxheightOf({ maxheight: "default" }), maxheightNotRead({ maxheight: "3.2" }), maxheightNotRead({})], [3.2, null, null, null]);
  // Known values with no number: the guess, not listed; anything else unread, listed.
  assert.deepEqual(["default", "none", "below_default", "12 ft", "3,2", "0"].map((v) => maxheightNotRead({ maxheight: v })), [null, null, "below_default", "12 ft", "3,2", "0"]);
  const legal = at({ highway: "residential", maxheight: "default" }, { top_m: 30, underside_m: null });
  near(legal.at(-1).ceiling_m, ground(30) + CLEARANCE_M.vehicle, 0.002, "the guess for default");
  assert.doesNotMatch(legal[0].height_source, /cannot be read/u);
  // Gentle ground: no piece over its guess. A steep footway (0.5 a metre): each 3.75 m piece 1.875 m over its guess at its low end, listed.
  assert.ok(road.every((x) => overGuess(x) == null));
  const steep = openingCeilings(plan([["w1", [[0, 10], [30, 10]], 6]]), ways({ highway: "footway" }), (x) => 10 + 0.5 * x, { top_m: 60, underside_m: null });
  assert.ok(steep.every((x) => Math.abs(overGuess(x) - 1.875) < 0.01), JSON.stringify(steep.map(overGuess)));
  assert.ok(OVER_GUESS_M < 1.875);
});

test("a deck across a way: a guessed deck with too little room over a drawn road is not drawn, a measured one stays drawn; each a failure naming both ways", () => {
  const plan = (status, underside_m) => ({ key: "w1", status, line: [[0, 0], [20, 0]], lists: { clearances: [{ key: "w9", s: 10, underside_m, clearance_m: 4.5 }] } });
  const guess = plan("guess", 3);
  const [g] = decksAcrossWays([guess], { groundAt: () => 0 });
  assert.deepEqual([g.deck, g.way, g.kind, g.deck_height, g.drawn, g.at, g.room_m, g.need_m], ["w1", "w9", "road", "guess", false, [10, 0], 3, 4.5]);
  assert.match(g.text, /the deck w1 \(its height a guess, not measured\) would stand across the road w9 .* the deck is not drawn/u);
  assert.equal(guess.status, "not_drawn");
  assert.match(guess.why, /its height is a guess, and drawn it would stand across the road w9/u);
  const measured = plan("measured", 3);
  const [m] = decksAcrossWays([measured], { groundAt: () => 0 });
  assert.deepEqual([m.deck_height, m.drawn, measured.status], ["measured", true, "measured"]);
  // Room enough: nothing.
  assert.deepEqual(decksAcrossWays([plan("guess", 4.6)], { groundAt: () => 0 }), []);
});

test("side by side and crossing: each way keeps its own ceiling, the higher holding where they overlap; a wall thinner than MIN_WALL_M between two openings stands and is listed", () => {
  const B = outline("w100", box(0, 0, 30, 20));
  const flat = () => 10;
  const ways = new Map([
    ["w1", { line: [[0, 10], [30, 10]], width_m: 6, tags: { highway: "residential" } }],
    ["w3", { line: [[0, 15.2], [30, 15.2]], width_m: 2, tags: { highway: "footway" } }],
    ["w4", { line: [[15, 0], [15, 20]], width_m: 2, tags: { highway: "footway" } }],
  ]);
  const opened = (keys) => {
    const planned = openingPlan(keys.map((key) => ({ key, ...ways.get(key), buildings: [{ key: "w100" }] })), [B]).get("w100");
    return openingBoxes(B.footprint, openingCeilings(planned, ways, flat, { top_m: 30, underside_m: null }));
  };
  const slabAt = (boxes, pt) => boxes.slabs.filter((x) => pointInMultiPolygon(pt, x.footprint)).map((x) => x.ceiling_m);
  // Side by side: 0.2 m of wall between them, standing and listed.
  const side = opened(["w1", "w3"]);
  assert.deepEqual([slabAt(side, [16, 10]), slabAt(side, [16, 15.2])], [[10 + CLEARANCE_M.vehicle], [10 + CLEARANCE_M.other]]);
  assert.ok(side.rest.some((r) => pointInMultiPolygon([16, 13.6], r)), "the wall between them stands");
  assert.ok(MIN_WALL_M > 0.2);
  assert.equal(side.thin_walls.length, 1, JSON.stringify(side.thin_walls));
  near(side.thin_walls[0].area_m2, 30 * 0.2, 0.05, "its area");
  near(side.thin_walls[0].at[1], 13.6, 0.01, "where");
  // 2 m apart: no thin wall.
  const apart = openingPlan([{ key: "w1", ...ways.get("w1"), buildings: [{ key: "w100" }] }, { key: "w5", line: [[0, 17], [30, 17]], width_m: 2, buildings: [{ key: "w100" }] }], [B]).get("w100");
  const apartWays = new Map([...ways, ["w5", { line: [[0, 17], [30, 17]], width_m: 2, tags: { highway: "footway" } }]]);
  assert.deepEqual(openingBoxes(B.footprint, openingCeilings(apart, apartWays, flat, { top_m: 30, underside_m: null })).thin_walls, []);
  // Crossing: the vehicle road's ceiling holds the crossing; the footway beyond it keeps its own.
  const cross = opened(["w1", "w4"]);
  assert.deepEqual([slabAt(cross, [15.5, 10]), slabAt(cross, [15, 17.9]), slabAt(cross, [15, 2.1])], [[10 + CLEARANCE_M.vehicle], [10 + CLEARANCE_M.other], [10 + CLEARANCE_M.other]]);
});

test("a piece whose slab will not clean is not cut, returned, and the rest cut again without it; the building less its openings not cleaning draws it closed", () => {
  const B = outline("w100", box(0, 0, 30, 20));
  const ways = new Map([["w1", { line: [[0, 10], [30, 10]], width_m: 6, tags: { highway: "residential" } }]]);
  const good = openingCeilings(openingPlan([{ key: "w1", ...ways.get("w1"), buildings: [{ key: "w100" }] }], [B]).get("w100"), ways, () => 10, { top_m: 30, underside_m: null });
  // A made-up piece whose part of the building has a hole 2 mm off its outer ring: no simple polygon once rounded.
  const odd = { way: "w9", n: 0, cut: true, ceiling_m: 13, ribbon: [[[[2, 1], [6, 1], [6, 5], [2, 5]], [[2.002, 2], [2.002, 4], [5, 4], [5, 2]]]] };
  const boxes = openingBoxes(B.footprint, [...good, odd]);
  assert.deepEqual(boxes.refused, [odd]);
  // Listed as a wall across its way, a failure of the build.
  const [wall] = wallsAcrossWays([...good, { ...odd, inside: intersect(B.footprint, odd.ribbon), building: "w100", refused: true }], new Map([["w9", { highway: "footway" }]]));
  assert.deepEqual([wall.way, wall.building, wall.n, wall.highway], ["w9", "w100", 0, "footway"]);
  assert.match(wall.text, /the passage w9 \(footway\) runs into a wall inside w100 at world [\d.]+, -[\d.]+: its opening's piece 0 would not clean/u);
  assert.ok(boxes.rest.some((r) => pointInMultiPolygon([4, 1.5], r)), "its part of the building left standing");
  assert.ok(!boxes.slabs.some((x) => x.way === "w9"));
  assert.equal(boxes.slabs.filter((x) => x.way === "w1").length, good.length);
  // The building less its openings itself not simple (a hole 2 mm off its outline): drawn closed.
  assert.equal(openingBoxes(B.footprint, [{ ...odd, ribbon: [[[[0.002, 0.002], [10, 0.002], [10, 10], [0.002, 10]]]] }]), null);
  // No piece left once refused: drawn closed too.
  assert.equal(openingBoxes(B.footprint, [odd]), null);
});

// The drive check's surfaces: flat ground, a road ribbon's palette key.
const W = (e, n, h) => [e, h, -n];
function ground(fn, [x0, x1], [n0, n1]) {
  const out = [];
  for (let e = x0; e < x1; e += 1) for (let n = n0; n < n1; n += 1) {
    const [a, b, c, d] = [[e, n], [e + 1, n], [e + 1, n + 1], [e, n + 1]].map(([x, y]) => W(x, y, fn(x, y)));
    out.push({ kind: "ground", key: "road:vehicle", points: [a, c, b] }, { kind: "ground", key: "road:vehicle", points: [a, d, c] });
  }
  return out;
}
const indexWith = (tris, boxes) => Object.assign(surfaceIndex(tris), { buildingsAt: (p) => boxes.filter((b) => pointInMultiPolygon(p, [b.rings])) });

test("the drive check through a passage: headroom under its ceiling, the road running into a solid, a portal meeting no street", () => {
  const features = [
    way(1, [[-40, 5], [0, 5]], { highway: "residential" }),
    way(2, [[0, 5], [20, 5]], { highway: "residential" }),
    way(3, [[20, 5], [60, 5]], { highway: "residential" }),
  ];
  const structures = findStructures(features);
  const outlines = new Map([["w100", box(0, 0, 20, 10)]]);
  const [route] = passageRoutes({ features, structures, passages: [{ key: "w2", buildings: ["w100"] }], outlines });
  assert.deepEqual(route.portals.map((q) => [q.end, q.open]), [["start", true], ["end", true]]);
  const tris = ground(() => 0, [-45, 65], [0, 11]);
  const rest = (y0, y1) => ({ rings: box(0, y0, 20, y1)[0], base_m: -0.1, top_m: 12 });
  const slab = (base) => ({ rings: box(0, 1.5, 20, 8.5)[0], base_m: base, top_m: 12 });
  const judge = (boxes, r = route) => checkPassages(indexWith(tris, boxes), [r]).passages[0];
  const ok = judge([rest(0, 1.5), rest(8.5, 10), slab(4.5)]);
  assert.deepEqual([ok.verdict, ok.headroom_min_m, ok.need_m], ["PASS", 4.5, limitsFor("residential").clearance_m]);
  const low = judge([rest(0, 1.5), rest(8.5, 10), slab(3.5)]);
  assert.deepEqual(low.criteria, ["headroom"]);
  assert.match(low.failures[0].text, /3\.5 m from the drawn road to the box over it \(an opening's ceiling or a raised building\), 0\.77 m less than 4\.2672 m \(residential's clearance\)/u);
  // No opening drawn: the road runs into the building's solid.
  const shut = judge([rest(0, 10)]);
  assert.deepEqual(shut.criteria, ["headroom"]);
  assert.match(shut.failures[0].text, /runs into the building's solid/u);
  // Its maxheight tag is what it needs.
  const tagged = passageRoutes({ features: [features[0], way(2, [[0, 5], [20, 5]], { highway: "residential", maxheight: "3" }), features[2]], structures, passages: [{ key: "w2", buildings: ["w100"] }], outlines })[0];
  assert.deepEqual(judge([rest(0, 1.5), rest(8.5, 10), slab(3.5)], tagged).verdict, "PASS");
  // A portal with no road beyond it: a failure, said, with the cell it lies in.
  const alone = passageRoutes({ features: features.slice(0, 2), structures, passages: [{ key: "w2", buildings: ["w100"] }], outlines })[0];
  assert.deepEqual(alone.portals.map((q) => [q.end, q.open]), [["start", true], ["end", false]]);
  const r = checkPassages(indexWith(tris, [rest(0, 1.5), rest(8.5, 10), slab(4.5)]), [alone], { cellOf: ([x, y]) => `cell ${x},${y}` }).passages[0];
  assert.deepEqual(r.criteria, ["portal"]);
  assert.match(r.failures[0].text, /its end is a portal of its building with no drawn road running on beyond it/u);
  assert.equal(r.failures[0].cell, "cell 20,5");
  // A deck's slab (as the build's tiles hold one: its top faces up, its underside down), read by
  // clearanceOver as the bridges' clearance reads it: over the road in the passage, its headroom short;
  // standing across the road, the road runs into it; across the street beyond a portal, the portal fails.
  const deckSlab = (x0, x1, bottom, top, solid) => {
    const out = [];
    for (let e = x0; e < x1; e += 1) for (let n = 0; n < 11; n += 1) {
      const at = (h) => [[e, n], [e + 1, n], [e + 1, n + 1], [e, n + 1]].map(([x, y]) => W(x, y, h));
      const [a, b, c, d] = at(top);
      const [a2, b2, c2, d2] = at(bottom);
      out.push({ kind: "deck", solid, points: [a, b, c] }, { kind: "deck", solid, points: [a, c, d] }, { kind: "deck", solid, points: [a2, c2, b2] }, { kind: "deck", solid, points: [a2, d2, c2] });
    }
    return out;
  };
  const passageBoxes = [rest(0, 1.5), rest(8.5, 10), slab(4.5)];
  const over = checkPassages(indexWith([...tris, ...deckSlab(9, 11, 3, 4, "d1")], passageBoxes), [route]).passages[0];
  assert.ok(over.criteria.includes("headroom"), JSON.stringify(over.failures));
  assert.equal(over.headroom_min_m, 3);
  assert.match(over.failures.find((f) => f.criterion === "headroom").text, /3 m from the drawn road to a deck's slab over it, 1\.27 m less than 4\.2672 m/u);
  const across = checkPassages(indexWith([...tris, ...deckSlab(9, 11, -0.5, 0.5, "d2")], passageBoxes), [route]).passages[0];
  assert.match(across.failures.find((f) => f.criterion === "headroom").text, /the drawn road runs into a deck's slab standing across it/u);
  const beyond = checkPassages(indexWith([...tris, ...deckSlab(30, 32, -0.5, 0.5, "d3")], passageBoxes), [route]).passages[0];
  assert.ok(!beyond.criteria.includes("headroom"));
  assert.match(beyond.failures.find((f) => f.criterion === "portal").text, /the street beyond a portal \(w3\) runs into a deck's slab standing across it 10 m from it/u);
  // A step at a portal (the ground in the passage 0.3 m under the street): steps.
  const sunk = [...ground(() => 0, [-45, 0], [0, 11]), ...ground(() => -0.3, [0, 20], [0, 11]), ...ground(() => 0, [20, 65], [0, 11])];
  const stepped = checkPassages(indexWith(sunk, [rest(0, 1.5), rest(8.5, 10), slab(4.5)]), [route]).passages[0];
  assert.ok(stepped.criteria.includes("steps"), JSON.stringify(stepped.failures));
});

// --- End to end, on the synthetic world-tree place ---------------------------

const run = (script, args) => new Promise((done) => {
  execFile(process.execPath, [fileURLToPath(new URL(`../pipeline/${script}`, import.meta.url)), ...args], { maxBuffer: 64 * 2 ** 20 }, (error, stdout, stderr) => done({ code: error ? error.code : 0, output: `${stdout}${stderr}` }));
});
const readJson = (path) => JSON.parse(readFileSync(path, "utf8"));
// The T0 tiles of a build's world tree (tests/reader.mjs): their ground without the skirts, their
// buildings as the old records were (base_elevation_m), their decks' points.
const level0 = (out) => treeTiles(out, { projection: PROJECTION }).map((t) => ({
  ...t,
  triangles: t.triangles.filter((tri) => !tri.skirt),
  buildings: t.buildings.map((b) => ({ ...b, base_elevation_m: b.base_m })),
  decks: t.decks.map((d) => ({ ...d, positions: d.triangles.flatMap((tri) => tri.points) })),
}));
const inTri = (tri, [x, n]) => {
  const s = tri.points.map(([px, , pz], k) => {
    const [qx, , qz] = tri.points[(k + 1) % 3];
    return (qx - px) * (-n - pz) - (qz - pz) * (x - px);
  });
  return s.every((v) => v >= 0) || s.every((v) => v <= 0);
};

test("end to end: a street drawn through its building's opening (graded on its portals' ground, the building boxes less it and slabs over it following it), the openings listed as guesses, a deck over it left as it is and failed, the drive check judging them alike run alone", { timeout: 300_000 }, async () => {
  const dir = temporaryDir();
  const { place } = writeWorldPlace(join(dir, "a"), { passages: true });
  const out = join(dir, "a", "out");
  const built = await run("build-slice.mjs", [place, out, "--grade", `--start=${EAST_CELL}`]);
  const todo = readJson(join(out, "todo.json"));
  const p = todo.passages;
  assert.ok(p, built.output.slice(-2000));
  assert.deepEqual(p.passages.map((x) => [x.key, x.status]), [["w102", "drawn"], ["w104", "drawn"], ["w106", "drawn"], ["w110", "upper"], ["w114", "no_portal"], ["w116", "drawn"]]);
  assert.deepEqual(p.counts, { above_ground_not_drawn: 1, below: 0, building_passages: 6, buildings_opened: 3, covered_through: 1, drawn: 4, no_building: 0, no_portal: 1, opening_pieces: 19, openings: 4, pieces_capped: 3, pieces_not_cut: 0, pieces_over_guess: 0, thin_walls: 1, under_decks: 2, unknown_level: 0, untagged_through: 1, upper: 1, upper_meeting_deck_ends: 0, walls_across: 0 });
  // Every opening a guess, every number with where it came from; its ceilings following its ground.
  const opening = (wayKey) => p.openings.find((o) => o.way === wayKey);
  const w102 = opening("w102");
  assert.deepEqual([w102.building, w102.guess, w102.capped, w102.pieces, w102.cut, w102.width_m, w102.opening_width_m, w102.clearance_m], ["w100", true, 0, 5, 5, 6, 7, 4.5]);
  assert.ok(w102.ceiling_m[1] - w102.ceiling_m[0] > 0.2, `its ceilings ${w102.ceiling_m} follow its ground ${w102.floor_m}`);
  // A passage keeps its class's width until PHP-141 (classify.mjs structureWidth), not the lane rule.
  assert.match(w102.width_source, /^the class's width \(highway=residential; a structure way: STRUCTURE_WIDTHS_M until PHP-141, lanes not read\)$/u);
  assert.match(w102.width_margin, /PROVISIONAL: 0\.5 m a side/u);
  assert.match(w102.levels, /levels 2 to 4 draw the building closed/u);
  assert.deepEqual([opening("w104").clearance_m, opening("w106").clearance_m, opening("w106").height_source], [2.5, 2, "its maxheight tag (2)"]);
  assert.equal(opening("w116").capped, 3);
  // Per building, the area opened and its share; the thin wall between the street and the footway, listed.
  const w100 = p.buildings_opened.find((b) => b.building === "w100");
  near(w100.share, 1 / 3, 0.002, "w100's share opened");
  assert.equal(w100.thin_walls.length, 1);
  assert.match(built.output, /opened in w100: 200 m² of its 600 m² \(33 %\), 10 pieces; 1 walls left thinner than 1 m/u);
  assert.deepEqual(p.above_ground_not_drawn.map((a) => [a.key, a.why, a.buildings.map((b) => b.key)]), [["w111", "layer=2", ["w100"]]]);
  assert.deepEqual([p.covered_through.map((c) => c.key), p.untagged_through.map((c) => c.key)], [["w112"], ["w113"]]);
  assert.match(p.passages.find((x) => x.key === "w102").ground, /the ground under a building is not measured/u);
  assert.equal(p.portals.filter((q) => q.building === "w100").length, 4);
  assert.match(built.output, /ways through buildings \(todo\.json passages\): 6 building passages in the place: 4 drawn through their building/u);
  // The deck w120 over both passages, its height a guess: not raised to clear them, not drawn; each conflict a failure of the build.
  const deck = todo.decks.decks.find((d) => d.key === "w120");
  assert.deepEqual([deck.status, deck.lists?.raise ?? []], ["not_drawn", []]);
  assert.match(deck.why, /its height is a guess, and it crosses over the passage w102 and the passage w104, which moves no deck: not drawn \(decided before the fit/u);
  assert.deepEqual(p.under_decks.map((u) => [u.way, u.deck, u.deck_height, u.drawn]), [["w102", "w120", "guess", false], ["w104", "w120", "guess", false]]);
  // A deck end at a way not drawn on the ground inside a building (rule f): its join and its end name it.
  const w121 = todo.decks.decks.find((d) => d.key === "w121");
  const start = w121.lists.joins.find((j) => j.end === "start");
  assert.deepEqual([start.status, start.ways_not_drawn], ["no_road", [{ key: "w111", why: "layer=2", buildings: ["w100"] }]]);
  assert.deepEqual(w121.lists.ends.find((e) => e.s === 0).ways_not_drawn, start.ways_not_drawn);
  assert.match(built.output, /its start \(world 75\.003, -125[.\d]*\) joins nothing: the way it meets, w111 \(layer=2\), is not drawn on the ground inside w100/u);
  const deckPoints = level0(out).flatMap((t) => t.decks.flatMap((d) => d.positions));
  assert.ok(deckPoints.length, "the place's other deck drawn");
  assert.ok(!deckPoints.some(([x, , z]) => x > 64 && x < 68 && -z > 107 && -z < 125), "no slab where w120 runs");
  assert.notEqual(built.code, 0);
  assert.match(built.output, /fails the build: the deck w120 \(its height a guess, not measured\) crosses over the passage w102 at world [\d.-]+, [\d.-]+: a passage moves no deck, so the guess rule cannot raise it clear: the deck is not drawn \(decided before the fit/u);
  // Decided before the fit: nothing graded as covered by the deck not drawn (the passage on its portals' ground, its streets on the survey).
  const fitted = readJson(join(out, "fit.json"));
  assert.ok(fitted.covered.length, "the place's other covered stretches");
  assert.ok(!fitted.covered.some((c) => c.by.includes("w120")), JSON.stringify(fitted.covered.map((c) => [c.source_key, c.by])));
  assert.doesNotMatch(built.output, /covered: \S+ under w120/u);
  // No tunnel mouth where a street meets a drawn passage.
  assert.ok(!todo.items.some((i) => i.id.startsWith("tunnel_mouth:w102") || i.id.startsWith("tunnel_mouth:w101")), todo.items.map((i) => i.id).join(" "));
  // The passage graded: in the fit, on its portals' ground (the plane a metre outside each).
  const fit = readJson(join(out, "fit.json"));
  assert.ok(!fit.skipped.some((s) => s.source_key === "w102"));
  const tiles = level0(out);
  const under = (pt) => tiles.flatMap((t) => t.triangles.filter((tri) => inTri(tri, pt)));
  const road = under([70, 115]).filter((t) => t.key === "road:vehicle");
  assert.ok(road.length, "the street drawn through the building");
  // The height on the triangle at the point (x east, n north; points world x, y, z).
  const heightOn = (tri, [x, n]) => {
    const [a, b, c] = tri.points.map(([px, py, pz]) => [px, -pz, py]);
    const d = (b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1]);
    const u = ((x - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (n - a[1])) / d;
    const v = ((b[0] - a[0]) * (n - a[1]) - (x - a[0]) * (b[1] - a[1])) / d;
    return a[2] + u * (b[2] - a[2]) + v * (c[2] - a[2]);
  };
  const zMid = heightOn(road[0], [70, 115]);
  near(zMid, (plane(59, 115) + plane(81, 115)) / 2, 0.15, "its ground halfway, between its portals'");
  // The layer-2 footway: drawn outside the building, not inside it.
  assert.ok(under([50, 125]).some((t) => t.key === "road:pedestrian"));
  assert.ok(!under([70, 125]).some((t) => t.key === "road:pedestrian"));
  // The building: boxes less the opening, slabs over it at each piece's ceiling, none overlapping.
  const boxes = tiles.flatMap((t) => t.buildings.map((b) => ({ ...b, plan: [b.rings.map((r) => r.map(([x, z]) => [x, -z]))] })));
  const over = (pt) => boxes.filter((b) => pointInMultiPolygon(pt, b.plan));
  // Every box a simple polygon (the game triangulates its roof and cuts it into convex pieces).
  for (const b of boxes) assert.doesNotThrow(() => canonicalMultiPolygon(b.plan, { validate: true }), JSON.stringify(b.plan));
  const slabOver = (x) => {
    const found = over([x, 115]);
    assert.equal(found.length, 1, `one box over the street at x ${x}: ${JSON.stringify(found.map((b) => b.base_elevation_m))}`);
    return found[0].base_elevation_m;
  };
  const [west, east] = [slabOver(62), slabOver(78)];
  assert.ok(west >= w102.ceiling_m[0] - 1e-9 && east <= w102.ceiling_m[1] + 0.1001, `${west} ${east} within ${w102.ceiling_m}`);
  assert.notEqual(west, east, "the ceiling follows the passage");
  for (const pt of [[70, 105], [70, 126]]) assert.ok(over(pt).every((b) => b.base_elevation_m < plane(...pt)), `a box standing on the ground at ${pt}`);
  // No wall left across a portal: just inside each, only a slab well over the road.
  for (const q of p.portals) {
    const [at, outside] = [[q.at[0], -q.at[1]], [q.read_at[0], -q.read_at[1]]];
    const l = Math.hypot(outside[0] - at[0], outside[1] - at[1]);
    const inside = [at[0] - ((outside[0] - at[0]) / l) * 0.2, at[1] - ((outside[1] - at[1]) / l) * 0.2];
    assert.ok(over(inside).every((b) => b.base_elevation_m > q.z_m + 1.5), `a wall across the portal at ${q.at}: ${JSON.stringify(over(inside).map((b) => b.base_elevation_m))}`);
  }
  const top = (b) => Math.round((b.base_elevation_m + b.height_m) * 1000);
  assert.equal(new Set([...over([70, 105]), ...over([62, 115]), ...over([78, 115]), ...over([70, 126])].map(top)).size, 1, "one roof");
  // The drive check: the street through w100 passes; w106's west portal meets no street; w116 short of headroom.
  const dc = todo.drive_check;
  const verdict = (id) => dc.passages.find((x) => x.id === id);
  assert.deepEqual([verdict("w102").verdict, verdict("w106").criteria, verdict("w116").criteria], ["PASS", ["portal"], ["headroom"]], JSON.stringify(dc.passages.map((x) => [x.id, x.failures])));
  assert.deepEqual(dc.summary.passages, { passages: 3, passing: 1, failing: 2, by_criterion: { headroom: 1, portal: 1 } });
  // The drive check run alone reads the map as the build does: the same passages, the same verdicts; it fails.
  const alone = await run("check-decks.mjs", [place, out, `--json=${join(dir, "alone.json")}`]);
  assert.equal(alone.code, 1, alone.output.slice(-2000));
  const separate = readJson(join(dir, "alone.json"));
  const brief = (list) => list.map((x) => [x.id, x.verdict, x.criteria]);
  assert.deepEqual(brief(separate.passages), brief(dc.passages));
});
