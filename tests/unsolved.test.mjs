// The unsolved spots (unsolved.mjs, docs/GRADING.md Unsolved spots): each
// kind found on a synthetic case, a place's decision flipping a status, a
// decision for a spot no longer found reported, an accepted road move no
// longer failing the build.

import assert from "node:assert/strict";
import test from "node:test";

import { canonicalMultiPolygon, ribbonParts } from "../pipeline/lib/geometry.mjs";
import { gradedField } from "../pipeline/lib/ground-field.mjs";
import { DEFAULT_LIMITS } from "../pipeline/lib/pavement-ways.mjs";
import { findStructures } from "../pipeline/lib/structures.mjs";
import { ACCEPT_MARGIN_M, KINDS, failReason, structureSpots, unsolvedSpots } from "../pipeline/lib/unsolved.mjs";
import { movesOverLimit } from "../pipeline/lib/way-check.mjs";
import { suspectedWalls } from "../pipeline/lib/wall-steps.mjs";
import { fitWays } from "../pipeline/lib/way-fit.mjs";

const way = (key, tags, line) => ({ source_key: key, tags, point: null, line, area: null });

test("tunnel mouths, and one item per connected structure: where its ends meet the ground or stop in mid-air, the roads under it", () => {
  const features = [
    way("w1", { highway: "primary", tunnel: "yes" }, [[0, 0], [100, 0]]),
    way("w2", { highway: "primary" }, [[100, 0], [150, 0], [200, 0]]),
    way("w10", { highway: "residential" }, [[150, 0], [150, 50]]),
    // A viaduct of two bridges and a ramp off it: one structure.
    way("w3", { highway: "primary", bridge: "yes", name: "Viaduct" }, [[200, 0], [300, 0]]),
    way("w4", { highway: "primary", bridge: "yes", name: "Viaduct" }, [[300, 0], [400, 0]]),
    way("w8", { highway: "primary_link", bridge: "yes" }, [[300, 0], [320, 30]]),
    // A footbridge apart: another.
    way("w5", { highway: "footway", bridge: "yes" }, [[0, 50], [10, 50]]),
    // A ground road under the viaduct.
    way("w9", { highway: "residential" }, [[250, -40], [250, 40]]),
  ];
  const structures = findStructures(features);
  const covered = new Map([["w9", [{ from_m: 31, to_m: 49, kind: "under", by: ["w3"] }]], ["w2", [{ from_m: 0, to_m: 6, kind: "mouth", by: ["w1"] }]]]);
  const spots = structureSpots(features, structures, ([x]) => x < 350, covered);
  assert.deepEqual(spots.map((s) => s.id).sort(), ["bridge_end:w3", "bridge_end:w5", "tunnel_mouth:w1:end", "tunnel_mouth:w1:start"]);
  const byId = Object.fromEntries(spots.map((s) => [s.id, s]));
  assert.deepEqual(byId["bridge_end:w3"].ways, ["w3", "w4", "w8"]);
  assert.equal(byId["bridge_end:w3"].name, "Viaduct");
  // Its ends in the place: w3's start on the ground, the ramp's end in mid-air (w4's end lies outside the place).
  assert.match(byId["bridge_end:w3"].did, /Of its 2 ends in the place, 1 meets a ground road.*1 stops with nothing on the ground/u);
  assert.match(byId["bridge_end:w3"].did, /w9 \(18 m graded on its own grade/u);
  // Its length in the place (x < 350): w3, w4's first half, the ramp; its
  // size (what an accept binds to) is the ground moved near it, filled in
  // by the build (ground-moves.mjs), not its length.
  assert.ok(Math.abs(byId["bridge_end:w3"].length_m - (100 + 50 + Math.hypot(20, 30))) < 1, `${byId["bridge_end:w3"].length_m}`);
  assert.equal(byId["bridge_end:w3"].size_m, 0);
  assert.match(byId["bridge_end:w5"].did, /2 stop with nothing on the ground/u);
  // The mouth whose node no ground road meets names none.
  assert.doesNotMatch(byId["tunnel_mouth:w1:start"].did, /graded on its own grade/u);
  assert.match(byId["tunnel_mouth:w1:end"].did, /ground road ends square.*last 6 m \(w2\) graded on its own grade/u);
  assert.deepEqual([byId["tunnel_mouth:w1:start"].size_m, byId["tunnel_mouth:w1:start"].length_m], [0, 100]);
  // The same data in another order gives the same ids.
  assert.deepEqual(structureSpots([...features].reverse(), findStructures([...features].reverse()), ([x]) => x < 350, covered).map((s) => s.id).sort(), spots.map((s) => s.id).sort());
});

// A road over a hump the fit moves about 1.2 m; the move limit at half a metre.
const hump = (i, j) => 5 + 2.4 * Math.exp(-((i - 40) ** 2 + (j - 0) ** 2) / 12);
const lines = { w1: [[-10, 0], [90, 0]] };
const fit = fitWays([{ source_key: "w1", line: lines.w1, width_m: 6, road_class: "residential" }], hump, { gridM: 1, limits: DEFAULT_LIMITS, surveyM: 1, noiseM: 0.02 });

test("every kind of unsolved spot is listed; a decision flips its status; a stale decision fails the build, to be removed; an accepted move no longer fails", () => {
  const over = movesOverLimit(fit, lines, hump, 0.5);
  assert.equal(over.length, 1);
  // A wall across a 3 m step in the survey, and a water on a slope.
  const bank = (i, j) => (j < 20 ? 5 : j < 21 ? 5 + 3 * (j - 20) : 8 + 0.6 * (j - 21));
  const square = canonicalMultiPolygon([[[[-40, -40], [120, -40], [120, 60], [-40, 60]]]], { round: true });
  const slopeWater = canonicalMultiPolygon([[[[50, -20], [60, -20], [60, -10], [50, -10]]]], { round: true });
  const field = gradedField({ surface: { vertexElevation: (i, j) => bank(i, j) + 0.25 * Math.max(0, i - 49) * (j < 0 ? 1 : 0) }, gridM: 1, fit, lines, roads: ribbonParts(lines.w1, 6).flat(), clip: square,
    water: [{ source_key: "w9", shape: slopeWater }] });
  const banked = suspectedWalls([{ source_key: "w8", barrier_class: "wall", line: [[0, 20.5], [30, 20.5]] }], (x, y) => bank(x, y));
  assert.equal(banked.length, 1);
  const odd = field.waters.filter((w) => !w.flattened);
  assert.equal(odd.length, 1);
  const items = [
    ...structureSpots([way("w6", { highway: "primary", tunnel: "yes" }, [[0, 0], [-10, 0]])], findStructures([way("w6", { highway: "primary", tunnel: "yes" }, [[0, 0], [-10, 0]])]), () => true).slice(0, 1),
    ...structureSpots([way("w7", { highway: "primary", bridge: "yes" }, [[90, 0], [100, 0]])], findStructures([way("w7", { highway: "primary", bridge: "yes" }, [[90, 0], [100, 0]])]), () => true).slice(0, 1),
    ...over.map((w) => ({ id: `road_moved_too_far:${w.source_key}`, kind: "road_moved_too_far", at: w.at, size_m: Math.abs(w.largest_move_m) })),
    { id: "ground_moved_too_far:w12", kind: "ground_moved_too_far", at: [5, 5], size_m: 2.5 },
    { id: "road_under_structure:w11:w3", kind: "road_under_structure", at: [0, 0], size_m: 1.5, length_m: 75, problem: "longer than 60 m" },
    ...banked.map((r) => ({ id: `retaining_wall:${r.source_key}`, kind: "retaining_wall", at: r.at, size_m: 0, step_m: r.step_m })),
    ...odd.map((w) => ({ id: `odd_water:${w.source_key}`, kind: "odd_water", at: w.at, size_m: w.edge_range_m })),
    { id: "sidewalk_in_hole:w13", kind: "sidewalk_in_hole", at: [5, 5], size_m: 0.4 },
    { id: "ground_on_wall:w14", kind: "ground_on_wall", at: [5, 5], size_m: 0.4 },
    { id: "ground_on_stairs:w15", kind: "ground_on_stairs", at: [5, 5], size_m: 0.4 },
    { id: "solid_on_stairs:w17", kind: "solid_on_stairs", at: [5, 5], size_m: 2 },
    { id: "stairs_too_low:w16", kind: "stairs_too_low", at: [5, 5], size_m: 5.9, rise_m: 1.3, step_count: 40 },
  ];
  const open = unsolvedSpots(items, {}, 0.5);
  assert.deepEqual(KINDS.filter((kind) => open.counts[kind].open > 0), KINDS);
  assert.ok(open.items.every((i) => i.status === "open"));
  // Open, the road moved too far fails the build.
  assert.deepEqual(open.failing.map((i) => i.id), ["road_moved_too_far:w1", "ground_moved_too_far:w12", "road_under_structure:w11:w3", "ground_on_stairs:w15", "solid_on_stairs:w17", "stairs_too_low:w16"]);
  assert.ok(open.failing.every((i) => typeof i.failing === "string" && i.failing.length > 0), JSON.stringify(open.failing));
  // Decisions: accepting the move lets it pass; a decision on the water flips its status; one for a spot gone is reported.
  const decisions = {
    "road_moved_too_far:w1": { decision: "accept", reason: "the road was rebuilt since the survey", date: "2026-11-13", size_m: Math.abs(over[0].largest_move_m) },
    "ground_on_stairs:w15": { decision: "accept", reason: "made up", date: "2026-11-13", size_m: 0.4 },
    "solid_on_stairs:w17": { decision: "accept", reason: "made up", date: "2026-11-13", size_m: 2 },
    "stairs_too_low:w16": { decision: "accept", reason: "made up", date: "2026-11-13", size_m: 5.9 },
    "odd_water:w9": { decision: "leave as ground", reason: "test", date: "2026-11-13" },
    "odd_water:w404": { decision: "flatten", reason: "test", date: "2026-11-13" },
    "road_under_structure:w11:w3": { decision: "accept", size_m: 1.5 },
    "ground_moved_too_far:w12": { decision: "accept", size_m: 2.5 },
  };
  const decided = unsolvedSpots(items, decisions, 0.5);
  assert.deepEqual(decided.failing, []);
  assert.equal(decided.items.find((i) => i.id === "odd_water:w9").status, "decided");
  assert.equal(decided.items.find((i) => i.id === "road_moved_too_far:w1").decision.decision, "accept");
  assert.deepEqual(decided.stale.map((d) => d.id), ["odd_water:w404"]);
  // It fails the build (build-slice.mjs exits on a stale decision with `failing`), to be removed; a build that does not grade only reports it.
  assert.match(decided.stale[0].failing, /the build no longer finds this spot .*: remove the decision \(its folder in the world tree\)/u);
  assert.equal(unsolvedSpots(items, decisions, 0.5, { graded: false }).stale[0].failing, undefined);
  // Any other decision on the road keeps it failing: only an accepted move passes.
  const fails = (list, d) => unsolvedSpots(list, d, 0.5).failing.filter((i) => i.kind === "road_moved_too_far").length;
  assert.equal(fails(items, { "road_moved_too_far:w1": { decision: "look again" } }), 1);
  // An accept without a size, or a move grown past the accepted size by more than the margin, fails again.
  assert.equal(fails(items, { "road_moved_too_far:w1": { decision: "accept" } }), 1);
  const grown = items.map((i) => (i.kind === "road_moved_too_far" ? { ...i, size_m: i.size_m + ACCEPT_MARGIN_M + 0.01 } : i));
  assert.equal(fails(grown, decisions), 1);
  const within = items.map((i) => (i.kind === "road_moved_too_far" ? { ...i, size_m: i.size_m + ACCEPT_MARGIN_M - 0.01 } : i));
  assert.equal(fails(within, decisions), 0);
  // A covered stretch with a problem fails the same way.
  const long = [{ id: "road_under_structure:w2:w3", kind: "road_under_structure", at: [0, 0], size_m: 3, length_m: 80, problem: "longer than 60 m" }];
  assert.equal(unsolvedSpots(long).failing.length, 1);
  assert.equal(unsolvedSpots(long, { "road_under_structure:w2:w3": { decision: "accept", size_m: 3 } }).failing.length, 0);
  assert.equal(unsolvedSpots([{ ...long[0], size_m: 3.2 }], { "road_under_structure:w2:w3": { decision: "accept", size_m: 3 } }).failing.length, 1);
});

// Large moves (docs/GRADING.md): a tunnel's mouth, a structure's end, a
// retaining wall or a covered stretch under a structure whose ground the
// build moves past the move limit fails the build until accepted with that
// size, like a road moved too far (a covered stretch's own cut is no
// exception: a real crest cut 8 m under a deck fails). A decision that is
// not exactly "accept" says so.
test("an item whose ground moves past the limit fails until accepted with its size, a covered stretch under a structure too; a mistyped accept says why", () => {
  const items = [
    { id: "tunnel_mouth:w1:end", kind: "tunnel_mouth", at: [0, 0], size_m: 7.8, length_m: 300 },
    { id: "bridge_end:w2", kind: "bridge_end", at: [0, 0], size_m: 1.9, length_m: 500 },
    { id: "retaining_wall:w3", kind: "retaining_wall", at: [0, 0], size_m: 2.4, step_m: 4 },
    { id: "road_under_structure:w4:w2", kind: "road_under_structure", at: [0, 0], size_m: 8, length_m: 47 },
    { id: "road_under_structure:w6:w2", kind: "road_under_structure", at: [0, 0], size_m: 1.5, length_m: 20 },
    { id: "odd_water:w5", kind: "odd_water", at: [0, 0], size_m: 9 },
  ];
  const open = unsolvedSpots(items, {}, 2);
  assert.deepEqual(open.failing.map((i) => i.id), ["tunnel_mouth:w1:end", "road_under_structure:w4:w2", "retaining_wall:w3"]);
  assert.match(open.failing[0].failing, /lies 7\.8 m off the survey, past the move limit of 2 m/u);
  assert.match(open.failing[1].failing, /lies 8 m off the survey/u);
  // The limit is the place's.
  assert.deepEqual(unsolvedSpots(items, {}, 8).failing, []);
  // An accept binds to the size.
  const accepted = { "tunnel_mouth:w1:end": { decision: "accept", size_m: 7.8 }, "retaining_wall:w3": { decision: "accept", size_m: 2.4 }, "road_under_structure:w4:w2": { decision: "accept", size_m: 8 } };
  assert.deepEqual(unsolvedSpots(items, accepted, 2).failing, []);
  assert.deepEqual(unsolvedSpots(items.map((i) => (i.kind === "tunnel_mouth" ? { ...i, size_m: 8 } : i)), accepted, 2).failing.map((i) => i.id), ["tunnel_mouth:w1:end"]);
  assert.deepEqual(unsolvedSpots(items.map((i) => (i.id === "road_under_structure:w4:w2" ? { ...i, size_m: 8.2 } : i)), accepted, 2).failing.map((i) => i.id), ["road_under_structure:w4:w2"]);
  // "Accept" is not "accept".
  const typo = unsolvedSpots(items, { ...accepted, "retaining_wall:w3": { decision: "Accept", size_m: 2.4 } }, 2).failing;
  assert.deepEqual(typo.map((i) => i.id), ["retaining_wall:w3"]);
  assert.match(typo[0].failing, /its decision is "Accept", and only "accept" \(in lower case\) lets the build pass/u);
  // Two items with one id are a bug, not a list.
  assert.throws(() => unsolvedSpots([items[0], { ...items[0] }]), /listed twice/u);
});

test("ground on a building's wall past the move limit fails until accepted; less is only listed", () => {
  const climb = (size_m, decisions = {}) => unsolvedSpots([{ id: "ground_on_wall:w1", kind: "ground_on_wall", at: [0, 0], size_m }], decisions, 2).failing.map((item) => item.id);
  assert.deepEqual(climb(3.2), ["ground_on_wall:w1"]);
  assert.deepEqual(unsolvedSpots([{ id: "ground_on_stairs:w1", kind: "ground_on_stairs", at: [0, 0], size_m: 0.4 }], {}, 2).failing.map((item) => item.id), ["ground_on_stairs:w1"], "any ground on stairs fails");
  assert.deepEqual(climb(1.9), []);
  assert.deepEqual(climb(3.2, { "ground_on_wall:w1": { decision: "accept", size_m: 3.2 } }), []);
});

test("a sidewalk in a hole deeper than the move limit fails until decided; a shallower one is only listed", () => {
  const hole = (size_m) => unsolvedSpots([{ id: "sidewalk_in_hole:w1", kind: "sidewalk_in_hole", at: [0, 0], size_m }], {}, 2).failing.map((item) => item.id);
  assert.deepEqual(hole(4.9), ["sidewalk_in_hole:w1"]);
  assert.deepEqual(hole(1.9), []);
});

test("a flight too low for its mapped steps always fails, and says both", () => {
  const item = { id: "stairs_too_low:w1", kind: "stairs_too_low", at: [0, 0], size_m: 5.9, rise_m: 1.3, step_count: 40 };
  assert.match(failReason(item, 8), /1\.3 m.*40 steps/u);
});
