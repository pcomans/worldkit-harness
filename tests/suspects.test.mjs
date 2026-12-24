// The suspect finder (pipeline/lib/suspects.mjs; docs/SUSPECTS.md) on small
// made-up rasters, maps and lists: each signal finds what it is for and
// leaves alone what it is not; a move a declaration covers is listed as
// explained, with its numbers and the declaration, never dropped; the stage
// sets apart what it answers, up to a measured size and no further; every
// member of a group measured and listed; suspects joined only with their own
// kind, ranked within their family, the top taken in turns across families;
// the lists in the world tree are generated files (digest, hand edits
// refused, a missing cell named, recomputed alike).

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";

import { pointInRing } from "../pipeline/lib/geometry.mjs";
import { sliceDraws } from "../pipeline/lib/slice-draws.mjs";
import {
  SURFACE, SURVEY_KINDS, SUSPECT_DEFAULTS, barrierLine, kindTable, kindTableLines, addTriangle, apartGroups, barrierCutSuspects, barrierGapSuspects, buildingSuspects, classify3, createRaster, declare, groundOverBuildingSuspects, groundSuspects, groupTouching,
  heightAt, heightSuspects, interiorPoint, joinSuspects, openingWay, knownMissingFor, knownSuspects, mappedDecks, markLessSure, orderSuspects, rasterIndex, roadSuspects, stepSuspects, surfaceOf, tagSuspects, topLists, unactedTags, validateStage,
} from "../pipeline/lib/suspects.mjs";
import { prettyJson, sortJson } from "../pipeline/lib/util.mjs";
import { markStaleSuspectLists, readGenerated, scanTree, writeSuspectSummaries, writeSuspects } from "../pipeline/lib/world-tree.mjs";
import { temporaryDir } from "./helpers.mjs";

const NO_STRUCTURES = { ways: new Map(), walls: new Set() };

// A raster of 0 … n−1 metres each way, survey and drawn ground from functions of plan (east, north).
function raster(n, survey, drawn = survey, surface = () => SURFACE.ground) {
  const r = createRaster(1, [0, 0, n - 1, n - 1]);
  for (let j = 0; j < n; j += 1) {
    for (let i = 0; i < n; i += 1) {
      const k = rasterIndex(r, i, j);
      r.survey[k] = survey(i, j);
      r.drawn[k] = drawn(i, j);
      r.surface[k] = surface(i, j);
    }
  }
  return r;
}
const square = (x0, y0, x1, y1) => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];

test("the drawn ground on the grid: a triangle fills the vertices in it, the higher where two meet; heights between vertices on the survey's triangles", () => {
  const r = createRaster(1, [0, 0, 4, 4]);
  addTriangle(r, [[0, 0, 1], [4, 0, 1], [0, 4, 1]], SURFACE.ground);
  addTriangle(r, [[4, 0, 3], [4, 4, 3], [0, 4, 3]], SURFACE.vehicle_road);
  assert.equal(r.drawn[rasterIndex(r, 0, 0)], 1);
  assert.equal(r.drawn[rasterIndex(r, 2, 2)], 3, "on the shared edge: the higher (a step seen from above)");
  assert.equal(r.surface[rasterIndex(r, 4, 4)], SURFACE.vehicle_road);
  for (let k = 0; k < r.survey.length; k += 1) r.survey[k] = 10;
  assert.equal(heightAt(r, "survey", [1.5, 0.25]), 10);
  assert.ok(Number.isNaN(heightAt(r, "drawn", [10, 10])), "off the raster: no height");
  assert.equal(surfaceOf("sea:outside", "water"), null, "the sea outside the place's outline is not the place");
  assert.equal(surfaceOf("area:w1", "area_water"), SURFACE.water);
});

test("signal 1: drawn ground off the survey past ground_m is one finding a patch; a move a declaration covers is listed as explained, with its numbers and the declaration; a move past it stays open", () => {
  const raised = (i, j) => (i >= 5 && i < 9 && j >= 5 && j < 9 ? 2 : i === 15 && j === 15 ? 0.4 : 0);
  const [one, ...rest] = groundSuspects(raster(20, () => 0, raised));
  assert.equal(rest.length, 0, "0.4 m off is under ground_m");
  assert.deepEqual([one.kind, one.signal, one.magnitude_m, one.area_m2, one.explained_by], ["ground_off_survey", 1, 2, 16, undefined]);
  const r = raster(20, () => 0, raised);
  declare(r, { kind: "piece", id: "p", text: "the piece p", rings: [square(4, 4, 10, 10)], allowance_m: 2.5 });
  const [explained, ...none] = groundSuspects(r);
  assert.equal(none.length, 0);
  assert.deepEqual([explained.magnitude_m, explained.area_m2, explained.explained_by.id, explained.explained_by.allowance_m], [2, 16, "p", 2.5], "kept, with its own numbers and what covers it");
  assert.match(explained.text, /within the 2.5 m that the piece p declares/u);
  const small = raster(20, () => 0, raised);
  declare(small, { kind: "piece", id: "q", text: "the piece q", rings: [square(4, 4, 10, 10)], allowance_m: 1 });
  assert.deepEqual(groundSuspects(small).map((s) => s.explained_by), [undefined], "past its allowance: not explained");
  const hidden = raster(20, () => 0, raised);
  hidden.building.fill(1);
  assert.deepEqual(groundSuspects(hidden), [], "under a drawn building nothing is compared");
});

test("signal 3: a step the drawn ground has and the survey does not; one inside a declaration listed as explained, with its size", () => {
  const cliff = (i) => (i >= 10 ? 3 : 0);
  const [step] = stepSuspects(raster(20, () => 0, (i) => cliff(i)));
  assert.deepEqual([step.kind, step.magnitude_m, step.explained_by], ["ground_step", 3, undefined]);
  assert.deepEqual(stepSuspects(raster(20, (i) => cliff(i), (i) => cliff(i))), [], "the survey has the same step");
  assert.deepEqual(stepSuspects(raster(20, () => 0, (i) => 0.8 * i)), [], "a slope under 1 in 1 is no step");
  const r = raster(20, () => 0, (i) => cliff(i));
  declare(r, { kind: "piece", id: "p", text: "the piece p", rings: [square(-1, -1, 21, 21)], allowance_m: 5 });
  const [inside] = stepSuspects(r);
  assert.deepEqual([inside.magnitude_m, inside.explained_by.id], [3, "p"]);
  // A step taller than the move the declaration allows: ranked, as a move
  // that large is.
  const tall = raster(20, () => 0, (i) => cliff(i));
  declare(tall, { kind: "piece", id: "q", text: "the piece q", rings: [square(-1, -1, 21, 21)], allowance_m: 2 });
  assert.deepEqual(stepSuspects(tall).map((x) => [x.magnitude_m, x.explained_by]), [[3, undefined]]);
});

test("signal 3: a vehicle road drawn steeper than road_grade over the long or the short window, the worst counted; half where the survey is as steep; tilted across", () => {
  const road = { key: "w7", line: [[0, 20], [60, 20]], width_m: 6 };
  const ramp = (i) => (i < 10 ? 0 : i < 20 ? (i - 10) * 0.3 : 3);
  const [steep] = roadSuspects([road], raster(61, () => 0, (i) => ramp(i)));
  assert.equal(steep.kind, "road_steep");
  assert.ok(Math.abs(steep.magnitude_m - 0.3) < 1e-6, `${steep.magnitude_m}`);
  const [agreed] = roadSuspects([road], raster(61, (i) => ramp(i), (i) => ramp(i)));
  assert.ok(Math.abs(agreed.score - steep.score / 2) < 1e-6, "the survey as steep: half");
  // A 1.2 m hump with 20 % flanks: the 10 m window averages it to 12 %,
  // the 4 m window reads its flank.
  const hump = (i) => Math.max(0, 1.2 - 0.2 * Math.abs(i - 30));
  const humped = roadSuspects([road], raster(61, () => 0, (i) => hump(i)));
  assert.ok(humped.some((s) => s.kind === "road_steep" && Math.abs(s.magnitude_m - 0.2) < 1e-6 && s.numbers.over_window_m === 4), JSON.stringify(humped.map((s) => s.numbers)));
  const tilted = roadSuspects([road], raster(61, () => 0, (i, j) => 0.2 * j));
  assert.deepEqual([...new Set(tilted.map((s) => s.kind))], ["road_tilted"]);
  assert.deepEqual(roadSuspects([road], raster(61, () => 0, (i, j) => 0.05 * j)), [], "under every bound: nothing");
});

test("signal 3: a building whose drawn ground is raised over the survey round it; one whose wall foot stands over the drawn ground is no suspect (building_floats unshipped: the owner, 2026-12-12)", () => {
  const box = { key: "w20", rings: [square(8, 8, 12, 12)], base_m: 1 };
  assert.deepEqual(buildingSuspects([box], raster(21, () => 0)), [], "a wall foot 1 m over the drawn ground: no kind reports it");
  assert.ok(!SURVEY_KINDS.includes("building_floats") && !("float_m" in SUSPECT_DEFAULTS), "building_floats and its float_m are gone");
  assert.deepEqual(buildingSuspects([{ ...box, base_m: 0 }], raster(21, () => 0)), [], "on the ground: nothing");
  assert.deepEqual(buildingSuspects([{ ...box, base_m: 0 }], raster(21, () => 0, () => 2)).map((s) => [s.kind, s.magnitude_m]), [["building_buried", 2]]);
});

const way = (key, tags, line = [[0, 0], [10, 0]]) => ({ source_key: key, tags, line, area: null, point: null });
const area = (key, tags, ring) => ({ source_key: key, tags, line: [...ring, ring[0]], area: [[ring]], point: null });

test("signal 2: the tags the build acts on are read from its code: a tag that changes nothing drawn is listed, one that changes the drawing is not; a bridge outline's own tags are the bridge's", () => {
  const features = [
    way("w1", { highway: "service", covered: "yes" }),
    way("w2", { highway: "steps" }),
    way("w3", { highway: "residential", layer: "1" }),
    way("w4", { highway: "residential", bridge: "yes" }),
    area("w5", { building: "yes", "building:levels": "4" }, square(0, 0, 10, 10)),
    area("w6", { building: "yes", "roof:shape": "gabled" }, square(20, 0, 30, 10)),
    way("w7", { highway: "footway", tunnel: "yes" }),
    area("w8", { man_made: "bridge", layer: "1" }, square(40, 0, 50, 10)),
    { source_key: "n9", tags: { man_made: "street_cabinet" }, line: null, area: null, point: [5, 5] },
  ];
  assert.equal(sliceDraws(features[1], { kind: "steps" }, NO_STRUCTURES), null, "the slice draws no steps");
  const structures = { ways: new Map([["w4", "bridge"]]), walls: new Set() };
  assert.deepEqual(unactedTags(features, structures).map((e) => [e.feature.source_key, e.key, e.why, e.group]), [
    ["w1", "covered", "not drawn", "covered=yes"],
    ["w2", "highway", "not drawn", "highway=steps"],
    ["w3", "layer", "not drawn", "layer=1"],
    ["w4", "bridge", "structure", "bridge"],
    ["w6", "roof:shape", "not drawn", "roof:shape=gabled"],
    ["w7", "tunnel", "structure", "tunnel"],
    ["w8", "man_made", "structure", "bridge"],
    ["n9", "man_made", "not drawn", "man_made=street_cabinet (points)"],
  ], "w5's levels change its drawn height: acted on, not listed; w8's layer is the bridge's");
});

test("signal 2: a building part is looked up by a point inside it, not by its corners on the outline's edge; every member measured, the group led by its worst and each member's own number listed", () => {
  // An outline 67 m tall; a tower part as tall, and a podium part of 5
  // levels inside it, their corners on the map's outline. The drawn ring is
  // the outline rounded to the millimetre: a part's corner can fall a hair
  // outside it.
  const outline = square(0.0004, 0.0004, 19.9996, 19.9996);
  const box = { key: "w1", rings: [outline], base_m: 0, top_m: 67 };
  const buildingAt = (p) => (pointInRing(p, outline) ? box : null);
  assert.equal(buildingAt([0, 0]), null, "a corner on the outline's edge is no answer: the reason for a point inside");
  const tower = area("w2", { "building:part": "yes", height: "67" }, square(0, 0, 10, 20));
  const podium = area("w3", { "building:part": "yes", "building:levels": "5" }, square(10, 0, 20, 20));
  const groups = groupTouching(unactedTags([tower, podium], NO_STRUCTURES));
  assert.equal(groups.length, 1);
  const [s] = tagSuspects(groups, { raster: raster(21, () => 0), buildingAt });
  assert.deepEqual([s.magnitude_m, s.measured, s.numbers.members.map((m) => [m.osm, m.size_m])], [52, true, [["w3", 52], ["w2", 0]]]);
  assert.match(s.text, /^the map's building:part=yes here .*: w3: the build draws the plain box round it .*under the drawn box round it \(67 m high, w1\) by 52 m; the others: w2 0 m/u);
  assert.ok(pointInRing(interiorPoint(square(0, 0, 10, 20)), square(0, 0, 10, 20)));
});

test("signal 2: a tunnel's face at its mouth, a flight's rise; a way on another layer's sag only a hint, its size not measured; otherwise a nominal size said to be a guess", () => {
  const r = raster(41, (i) => Math.max(0, i - 10), (i) => Math.max(0, i - 10));
  const tunnel = way("w1", { highway: "residential", tunnel: "yes" }, [[10, 5], [30, 5]]);
  const steps = way("w2", { highway: "steps" }, [[12, 20], [16, 20]]);
  const cabinet = { source_key: "n4", tags: { man_made: "street_cabinet" }, line: null, area: null, point: [5, 5] };
  const structures = { ways: new Map([["w1", "tunnel"]]), walls: new Set() };
  const out = tagSuspects(groupTouching(unactedTags([tunnel, steps, cabinet], structures)), { raster: r, roadNodes: new Set(["10,5"]) });
  const by = Object.fromEntries(out.map((s) => [s.osm[0], s]));
  assert.deepEqual([by.w1.kind, by.w1.tag, by.w1.magnitude_m, by.w1.measured, by.w1.at], ["structure_not_drawn", "tunnel", 10, true, [10, 5]]);
  assert.deepEqual([by.w2.tag, by.w2.magnitude_m], ["highway=steps", 4]);
  assert.deepEqual([by.n4.magnitude_m, by.n4.measured, by.n4.point], [0.2, false, true]);
  assert.match(by.n4.text, /not measured: a nominal 0.2 m/u);
  // A road on layer 1 drawn over a 3 m dip: it sags 3 m under its ends,
  // said as a hint; its size is not measured (a deck over flat ground
  // would read 0), so it can meet no stage limit.
  const dip = raster(41, (i) => (i > 15 && i < 25 ? -3 : 0));
  const [deck] = tagSuspects(groupTouching(unactedTags([way("w5", { highway: "residential", layer: "1" }, [[5, 20], [35, 20]])], NO_STRUCTURES)), { raster: dip });
  assert.deepEqual([deck.tag, deck.magnitude_m, deck.measured, deck.numbers.members[0].hint_m], ["layer=1", 0.5, false, 3]);
  assert.match(deck.text, /sagging up to 3 m .*not a measured size/u);
});

test("ways of one structure within reach of each other are one group; apart, two; a point never joins a line", () => {
  const e = (key, line, group = "bridge") => ({ feature: { source_key: key, tags: {}, line, area: null, point: null }, group });
  assert.deepEqual(groupTouching([e("w1", [[0, 0], [10, 0]]), e("w2", [[10, 1], [20, 1]]), e("w3", [[100, 0], [110, 0]])]).map((g) => g.map((x) => x.feature.source_key)), [["w1", "w2"], ["w3"]]);
  assert.equal(groupTouching([e("w1", [[0, 0], [10, 0]], "man_made=tower"), e("n2", [[5, 0], [5, 0]], "man_made=tower (points)")]).length, 2);
});

test("building heights: the drawn height against the tags', and the map's height against its levels", () => {
  const out = heightSuspects([
    { key: "w1", tags: { building: "yes", height: "12" }, height_m: 12, top_m: 12, at: [0, 0] },
    { key: "w2", tags: { building: "yes", height: "12" }, height_m: 9, top_m: 9, at: [0, 0] },
    { key: "w3", tags: { building: "yes", height: "30", "building:levels": "3" }, height_m: 30, top_m: 30, at: [0, 0] },
  ]);
  assert.deepEqual(out.map((s) => [s.osm[0], s.kind, s.magnitude_m]), [["w2", "building_height_differs", 3], ["w3", "building_heights_disagree", 21]]);
});

test("signal 5: the build's spots by their size, a decided one explained by its decision; a piece's guessed parts not measured", () => {
  const todo = {
    failing: [{ id: "retaining_wall:w9" }],
    items: [
      { id: "retaining_wall:w9", kind: "retaining_wall", at: [10, -20], size_m: 3, did: "x", failing: "past the limit", view: { at: [10, 5, -20], from: [1, 3], heading: 90, player: "1.5,2.5,ground,90" } },
      { id: "bridge_end:w8", kind: "bridge_end", at: [0, 0], size_m: 1, did: "a gap" },
      { id: "tunnel_mouth:w7:end", kind: "tunnel_mouth", at: [5, 5], size_m: 0.01, size_before_piece_m: 8, did: "a piece", decision: { decision: "piece", piece: "p" } },
    ],
    photos_needed: [{ piece: "p", part: "ground[0]", kind: "ground", index: 0, label: "guess", guess: "its level", settle: "a photo", at: [1, -1] }],
  };
  const out = knownSuspects(todo);
  assert.deepEqual(out.map((s) => [s.spot, s.magnitude_m, s.measured, s.explained_by?.id ?? null]), [
    ["retaining_wall:w9", 3, true, null], ["bridge_end:w8", 1, true, null], ["tunnel_mouth:w7:end", 8, true, "tunnel_mouth:w7:end"], ["piece_part:p:ground0", 1, false, null],
  ]);
  assert.deepEqual(out[0].at, [10, 20], "world z is plan −north");
});

const STAGE = {
  format: "world-harness/stage", version: 1, judged: "the shapes", not_judged: ["colour"],
  known_missing: [
    { id: "boxes", text: "buildings are plain boxes", covers: [{ kind: "map_tag_not_drawn", tag: "building:part", up_to_m: 3 }, { kind: "map_tag_not_drawn", tag: "roof:shape", any_size: true }] },
    { id: "bridges", text: "bridges are not drawn", covers: [{ kind: "structure_not_drawn", tag: "bridge", any_size: true }] },
  ],
};

test("the stage: every cover states its size rule; an item answers its kinds and tags (a key answering its values), up to a measured size and no further; a size not measured never meets a limit", () => {
  assert.equal(validateStage(STAGE), STAGE);
  assert.throws(() => validateStage({ ...STAGE, known_missing: [{ id: "a", text: "x", covers: [{ kind: "spot" }] }] }), /state its size rule/u);
  assert.throws(() => validateStage({ ...STAGE, known_missing: [{ id: "a", text: "x", covers: [{ kind: "spot", up_to_m: 2, any_size: true }] }] }), /one of them/u);
  assert.throws(() => validateStage({ ...STAGE, extra: 1 }), /unknown field "extra"/u);
  // Ground measured against the survey, the ground over a building and a
  // barrier the build cut are never answered at any size.
  for (const kind of ["ground_off_survey", "ground_step", "building_buried", "ground_over_building", "barrier_cut"]) {
    assert.throws(() => validateStage({ ...STAGE, known_missing: [{ id: "a", text: "x", covers: [{ kind, any_size: true }] }] }), /never answered at any size: cover it with up_to_m/u);
    assert.ok(validateStage({ ...STAGE, known_missing: [{ id: "a", text: "x", covers: [{ kind, up_to_m: 1 }] }] }));
  }
  assert.equal(knownMissingFor({ kind: "map_tag_not_drawn", tag: "building:part=yes", magnitude_m: 2, measured: true }, STAGE), "boxes");
  assert.equal(knownMissingFor({ kind: "map_tag_not_drawn", tag: "building:part=yes", magnitude_m: 20, measured: true }, STAGE), null, "off its box by 20 m: still a suspect");
  assert.equal(knownMissingFor({ kind: "map_tag_not_drawn", tag: "building:part=yes", magnitude_m: 0.5, measured: false }, STAGE), null, "a guessed size never meets a limit");
  assert.equal(knownMissingFor({ kind: "map_tag_not_drawn", tag: "roof:shape=gabled", magnitude_m: 0.5, measured: false }, STAGE), "boxes", "any size, said outright");
  assert.equal(knownMissingFor({ kind: "structure_not_drawn", tag: "tunnel", magnitude_m: 1, measured: true }, STAGE), null);
  // A fence's gap in the map is a flag: its length measured, whether it is
  // a fault not; a stage may answer it outright, never by a size.
  assert.ok(validateStage({ ...STAGE, known_missing: [{ id: "a", text: "x", covers: [{ kind: "barrier_gap", any_size: true }] }] }));
  const gapStage = { ...STAGE, known_missing: [{ id: "small-gaps", text: "x", covers: [{ kind: "barrier_gap", up_to_m: 5 }] }] };
  assert.equal(knownMissingFor({ kind: "barrier_gap", tag: "barrier=fence", magnitude_m: 2, measured: false, flag: true }, gapStage), null, "a flag never meets a size limit");
});

const raw = (kind, at, score, extra = {}) => ({ signal: 1, kind, at, score, magnitude_m: score, measured: true, height_m: 0, text: `${kind} ${score}`, numbers: {}, ...extra });
const place = ([x]) => ({ cell: x < 100 ? "16/2/10" : "16/3/10", location: `16/2/10+${Math.round(x)}`, lat: 30, lon: -140 });

test("classes and joining: explained, set apart and ranked each kept; only one kind joins, each member with its own numbers; a point never leads lines; kinds near each other named", () => {
  const raws = classify3([
    raw("ground_off_survey", [0, 0], 4),
    raw("ground_off_survey", [10, 0], 2.5),
    raw("ground_step", [5, 0], 2),
    raw("ground_off_survey", [30, 30], 3, { explained_by: { kind: "piece", id: "p", text: "the piece p" } }),
    raw("map_tag_not_drawn", [50, 0], 0.2, { signal: 2, tag: "man_made=mast", point: true, measured: false }),
    raw("map_tag_not_drawn", [52, 0], 0.5, { signal: 2, tag: "man_made=mast", measured: false }),
    raw("structure_not_drawn", [200, 0], 9, { signal: 2, tag: "bridge", osm: ["w5"] }),
    raw("road_steep", [210, 0], 0.4, { signal: 3, osm: ["w6"], metres: 4 }),
    raw("ground_step", [220, 0], 20, { signal: 3 }),
  ], { stage: STAGE, pieceAt: (p) => (p[0] > 205 ? { kind: "piece", id: "q", text: "the piece q", allowance_m: 15 } : null) });
  assert.deepEqual(raws.map((r) => r.class), ["ranked", "ranked", "ranked", "explained", "ranked", "ranked", "set_apart", "explained", "ranked"], "a 20 m step inside a piece declaring 15 m: ranked");
  const all = orderSuspects(joinSuspects(raws, { place, name: () => ({ osm: [] }), settings: SUSPECT_DEFAULTS }));
  const by = Object.fromEntries(all.map((s) => [s.id, s]));
  const ground = by["ground_off_survey:16/2/10+0"];
  assert.deepEqual(ground.members.map((m) => m.size_m), [4, 2.5], "the 2.5 m patch 10 m away kept with its own numbers");
  assert.equal(ground.score, 4 + 2.5 / 4);
  assert.ok(by["ground_step:16/2/10+5"], "another kind is its own suspect");
  assert.deepEqual(ground.near.map((n) => n.id), ["ground_step:16/2/10+5"]);
  assert.equal(by["ground_off_survey:16/2/10+30"].class, "explained");
  const mast = all.find((s) => s.tag === "man_made=mast");
  assert.deepEqual([mast.members.length, mast.members[0].reason], [2, "map_tag_not_drawn 0.5"], "the line leads, not the point");
  assert.equal(by["structure_not_drawn:w5"].known_missing, "bridges");
  assert.equal(by["road_steep:w6"].explained_by.id, "q", "inside a piece's footprint: explained by the piece");
});

test("the top lists: each family ranked on its own, measured first, the top taken in turns across families, sizes not measured apart; a cut by the cell cap names the worst left out", () => {
  const s = (id, family, score, cell = "A", measured = true) => ({ id, family, score, cell, measured, size_m: score, look_at: { location: id } });
  const suspects = [s("g1", "ground", 9), s("g2", "ground", 8), s("g3", "ground", 7, "A"), s("r1", "roads", 0.5), s("t1", "structures", 50), s("t2", "structures", 0.5, "B", false)];
  const lists = topLists(suspects, { perCell: 2, top: 10 });
  assert.deepEqual(lists.top.map((x) => x.id), ["g1", "t1", "r1", "g2"], "turns: the first of each family, then the second");
  assert.deepEqual(lists.unmeasured.map((x) => x.id), ["t2"]);
  // A failure of the build leads its family, never among the guesses.
  const withFailure = topLists([s("k1", "known", 3), { ...s("pf", "known", 1, "A", false), failure: true }], { perCell: 5, top: 10 });
  assert.deepEqual([withFailure.families.known.measured.map((x) => x.id), withFailure.unmeasured.map((x) => x.id)], [["pf", "k1"], []]);
  assert.deepEqual(lists.cut, [{ family: "ground", cell: "A", not_shown: 1, worst: { id: "g3", score: 7, size_m: 7 } }]);
  assert.deepEqual(lists.families.ground.largest_not_shown, { id: "g3", size_m: 7, cell: "A", location: "g3" }, "cut by the cap: still named");
  // A family shows every measured suspect at or above its stated size, not
  // a fixed ten: twelve roads at 30 % all shown, one at 10 % named apart.
  // The order is by score, the size rule by size: a large size with a low
  // score past the tenth is shown all the same.
  const roads = [...Array.from({ length: 12 }, (_, k) => s(`r${k}`, "roads", 1, `C${k}`)), s("late", "roads", 0.2, "E"), s("small", "roads", 0.1, "D")].map((x) => ({ ...x, size_m: x.id === "small" ? 0.1 : 0.3 }));
  const many = topLists(roads, { perCell: 5, top: 40 });
  assert.equal(many.families.roads.measured.length, 13);
  assert.ok(many.families.roads.measured.some((x) => x.id === "late"));
  assert.deepEqual(many.families.roads.largest_not_shown.id, "small");
  assert.deepEqual(apartGroups([s("b1", "structures", 53), s("b2", "structures", 0.5, "A", false), s("b3", "structures", 4)], () => "bridges")[0], {
    by: "bridges", count: 3, largest_m: 53, not_measured: 1,
    largest: [{ id: "b1", size_m: 53, measured: true, cell: "A", location: "b1" }, { id: "b3", size_m: 4, measured: true, cell: "A", location: "b3" }, { id: "b2", size_m: 0.5, measured: false, cell: "A", location: "b2" }],
  });
});

test("each kind stated: in all, ranked (and of them on a less sure survey), explained, set apart, the share of that kind set apart, the largest set apart", () => {
  const x = (id, kind, cls, size, measured = true, extra = {}) => ({ id, kind, class: cls, size_m: size, measured, ...extra });
  const deck = { less_sure: { deck: "w9", distance_m: 0 } };
  const rows = kindTable([x("a", "spot", "ranked", 3), x("b", "spot", "set_apart", 1.9), x("c", "spot", "set_apart", 0.5), x("d", "map_tag_not_drawn", "set_apart", 0.2, false), x("e", "spot", "explained", 7),
    x("f", "ground_off_survey", "ranked", 6.8, true, deck), x("g", "ground_off_survey", "ranked", 1.2), x("h", "ground_off_survey", "explained", 2, true, deck)]);
  assert.deepEqual(rows, [
    { kind: "ground_off_survey", total: 3, ranked: 2, less_sure: 1, explained: 1, set_apart: 0, set_apart_share: 0, largest_set_apart: null },
    { kind: "map_tag_not_drawn", total: 1, ranked: 0, less_sure: 0, explained: 0, set_apart: 1, set_apart_share: 100, largest_set_apart: { id: "d", size_m: null } },
    { kind: "spot", total: 4, ranked: 1, less_sure: 0, explained: 1, set_apart: 2, set_apart_share: 50, largest_set_apart: { id: "b", size_m: 1.9 } },
  ]);
  assert.match(kindTableLines(rows).join("\n"), /\| spot \| 4 \| 1 \| 0 \| 1 \| 2 \| 50 % \| `b` 1.9 m \|/u);
  assert.match(kindTableLines(rows).join("\n"), /\| ground off survey \| 3 \| 2 \| 1 \| 1 \| 0 \| 0 % \| — \|/u, "the less sure tier counted, in the table");
  // Each kind's size in its own unit: a road's grade in %, not metres.
  assert.match(kindTableLines(kindTable([x("r", "road_steep", "set_apart", 0.245)])).join("\n"), /`r` 24.5 % \|/u);
});

test("the lists in the world tree: classes and families per cell, pointers to findings filed elsewhere, summaries with the stage, the turns, what is explained and set apart with their largest; a hand edit refused with its pair; a missing cell named; the tree's scan accepts them", () => {
  const root = temporaryDir();
  writeFileSync(join(root, "frame.json"), "{}");
  writeFileSync(join(root, "stage.json"), JSON.stringify(STAGE));
  const cells = ["16/2/10", "16/3/10"];
  const sus = (id, cell, score, extra = {}) => ({ id, kind: "ground_off_survey", family: "ground", class: "ranked", cell, score, measured: true, size_m: score, reason: id, osm: [], near: [],
    look_at: { x: 0, z: 0, height_m: 0, lat: 30, lon: -140, location: `${cell}+22` }, view: null, members: [{ kind: "ground_off_survey", size_m: score, measured: true, location: `${cell}+22`, cell, look_at: [0, 0], reason: id }], ...extra });
  const suspects = orderSuspects([
    sus("a", cells[0], 5, { members: [{ kind: "ground_off_survey", size_m: 5, measured: true, location: "x", cell: cells[0], look_at: [0, 0], reason: "a" }, { kind: "ground_off_survey", size_m: 2.5, measured: true, location: "y", cell: cells[1], look_at: [9, 0], reason: "a2" }] }),
    sus("b", cells[0], 4), sus("c", cells[0], 3), sus("d", cells[1], 1),
    sus("k", cells[1], 9, { class: "set_apart", known_missing: "bridges", kind: "structure_not_drawn", family: "structures" }),
    sus("e", cells[1], 3, { class: "explained", explained_by: { kind: "piece", id: "p", text: "the piece p" } }),
    sus("f", cells[1], 6.8, { less_sure: { deck: "w40", distance_m: 0.6 } }),
    sus("g", cells[1], 2.8, { kind: "barrier_gap", family: "barriers", measured: false, flag: true }),
  ]);
  assert.deepEqual(writeSuspects(root, { cells, suspects, build: "sha256:one", stage: STAGE, settings: { per_cell: 2, top: 10 } }), []);
  const cell = readGenerated(join(root, "16/2/10/suspects.json"));
  assert.deepEqual(cell.ranked.map((x) => [x.id, x.cell_rank]), [["a", 1], ["b", 2], ["c", 3]]);
  const other = readGenerated(join(root, "16/3/10/suspects.json"));
  assert.deepEqual([other.set_apart.map((x) => x.id), other.explained.map((x) => x.id), other.pointers.map((p) => [p.id, p.in_cell, p.size_m])], [["k"], ["e"], [["a", cells[0], 2.5]]]);
  const top = readGenerated(join(root, "suspects-summary.json"));
  assert.deepEqual(top.top.map((x) => [x.rank, x.id]), [[1, "f"], [2, "a"], [3, "b"], [4, "d"]], "at most two from one cell; the one marked less sure ranked by its size with the rest");
  assert.deepEqual(top.cut_by_cell_cap.map((c) => [c.cell, c.worst.id]), [[cells[0], "c"]]);
  assert.deepEqual(top.set_apart_by.map((g) => [g.by, g.count, g.largest_m]), [["bridges", 1, 9]]);
  assert.deepEqual(top.explained_by.map((g) => [g.by, g.count, g.largest_m]), [["the piece p", 1, 3]]);
  assert.equal(top.build, "sha256:one");
  const md = readFileSync(join(root, "suspects-summary.md"), "utf8");
  assert.match(md, /taking turns across the families/u);
  assert.match(md, /Set apart by the stage[\s\S]*bridges: 1; the largest 9 m/u);
  // The mark and the flags, each said as what it is; no tier apart.
  assert.deepEqual([top.families.ground.measured.map((x) => x.id), top.families.ground.counts.less_sure, top.top_unmeasured.map((x) => [x.id, x.flag])], [["f", "a", "b", "d"], 1, [["g", true]]]);
  assert.ok(!/less sure tier|Measured where the survey is less sure/u.test(md));
  assert.match(md, /\*\*6.8\*\* \(survey less sure here: 0.6 m beside a mapped deck, w40\) `f`/u);
  assert.match(md, /\*\*worth a look, not known to be a fault\*\* \(2.8 m measured\) `g`/u);
  assert.match(md, /\| ground off survey \| 6 \| 5 \| 1 \| 1 \|/u, "the tier counted in the table");
  assert.match(readFileSync(join(root, "16/3/10/suspects.md"), "utf8"), /listed with a suspect in another cell[\s\S]*with `a`/u);
  assert.deepEqual(scanTree(root).problems, [], "suspect lists and stage.json are the tree's own files");
  // Recomputed from the cells' lists: the same files.
  const before = readFileSync(join(root, "14/0/2/suspects-summary.json"), "utf8");
  assert.deepEqual(writeSuspectSummaries(root), []);
  assert.equal(readFileSync(join(root, "14/0/2/suspects-summary.json"), "utf8"), before);
  // Another build: both cells marked stale in their own lists; a marked
  // list is not marked again.
  assert.deepEqual(markStaleSuspectLists(root, "sha256:newer"), { stale: cells, unmarked: [] });
  assert.equal(readGenerated(join(root, "16/2/10/suspects.json")).stale.current_build, "sha256:newer");
  assert.match(readFileSync(join(root, "16/2/10/suspects.md"), "utf8"), /\*\*STALE: this suspect list is from an older build/u);
  writeSuspects(root, { cells, suspects, build: "sha256:one", stage: STAGE, settings: { per_cell: 2, top: 10 } });
  // A hand edit: named; neither file of its pair replaced.
  const cellMd = join(root, "16/3/10/suspects.md");
  writeFileSync(cellMd, `${readFileSync(cellMd, "utf8")}\nmy note\n`);
  const cellJson = readFileSync(join(root, "16/3/10/suspects.json"), "utf8");
  // Marking stale leaves an edited pair as it is, and does not count it as
  // marked.
  assert.deepEqual(markStaleSuspectLists(root, "sha256:newer"), { stale: [cells[0]], unmarked: [cells[1]] });
  assert.match(readFileSync(cellMd, "utf8"), /my note/u);
  const failures = writeSuspects(root, { cells: [cells[1]], suspects: [], build: "sha256:two", stage: STAGE });
  assert.ok(failures.some((f) => /16\/3\/10\/suspects\.md was edited by hand/u.test(f)), failures.join("\n"));
  assert.ok(!failures.some((f) => /or delete it/u.test(f)));
  assert.equal(readFileSync(join(root, "16/3/10/suspects.json"), "utf8"), cellJson, "its JSON left as it was too");
  // A missing cell list: named, a failure.
  rmSync(cellMd);
  rmSync(join(root, "16/3/10/suspects.json"));
  const gone = writeSuspectSummaries(root);
  assert.ok(gone.some((f) => /built the cell 16\/3\/10, and it has no suspects list/u.test(f)), gone.join("\n"));
  assert.deepEqual(readGenerated(join(root, "suspects-summary.json")).missing_cells, ["16/3/10"]);
  // A list of the finder's first format (version 1, intact): named as of
  // another format, left out, no crash.
  writeSuspects(root, { cells, suspects, build: "sha256:one", stage: STAGE, settings: { per_cell: 2, top: 10 } });
  const by = "Generated by the suspect finder (world-harness pipeline/suspects.mjs; summaries also by pipeline/world-lists.mjs). Do not edit: the next run overwrites it, and a run that reads it fails on a hand edit.";
  const digest = (text) => `sha256:${createHash("sha256").update(text).digest("hex")}`;
  const body = prettyJson(sortJson({ format: "world-harness/suspects-cell", version: 1, cell: cells[1], suspects: [] }));
  writeFileSync(join(root, "16/3/10/suspects.json"), `{"generated": ${JSON.stringify(by)}, "digest": "${digest(body)}",\n${body.slice(2)}`);
  writeFileSync(join(root, "16/3/10/suspects.md"), `<!-- ${by} digest ${digest("# old\n")} -->\n# old\n`);
  const old = writeSuspectSummaries(root);
  assert.ok(old.some((f) => /16\/3\/10\/suspects\.json is of another format .*version 1/u.test(f)), old.join("\n"));
  assert.deepEqual(readGenerated(join(root, "suspects-summary.json")).left_out.map((l) => l.cell), [cells[1]]);
  // A generated list at the wrong level is said to be one.
  writeFileSync(join(root, "16/2/10/suspects-summary.json"), "{}");
  assert.ok(scanTree(root).problems.some((p) => /a generated list at the wrong level/u.test(p)));
  mkdirSync(join(root, "16/2/10/extra"), { recursive: true });
  assert.ok(scanTree(root).problems.some((p) => p.includes("extra")));
});

test("signal 3: a building not fitting its ground: the ground up its box or over its roof, read inside at vertices off its edges; its size how far up the box it reaches; its cause named from the survey; less than half a wall: nothing; ground raised over the survey: building_buried's alone, the roof said", () => {
  const box = { key: "w30", rings: [square(8, 8, 14, 14)], base_m: 0, top_m: 3 };
  assert.deepEqual(groundOverBuildingSuspects([box], raster(23, () => 0)), [], "a box on flat ground: nothing");
  // A mound the survey has too, through the box: 5 m inside it, 2 m over
  // its 3 m roof. The survey round it is 0, so its foot is on the lowest
  // ground and the mound is the slope it does not fit: "slope".
  const mound = (i, j) => (i >= 9 && i <= 13 && j >= 9 && j <= 13 ? 5 : 0);
  const [over, ...none] = groundOverBuildingSuspects([box], raster(23, mound, mound));
  assert.equal(none.length, 0, "one finding a building");
  assert.deepEqual([over.kind, over.osm[0], over.magnitude_m, over.numbers.reach_m, over.numbers.over_roof_m, over.numbers.box_m, over.numbers.inside_points, over.numbers.ground_minus_survey_m, over.numbers.footprint_rise_m, over.numbers.cause],
    ["ground_over_building", "w30", 5, 5, 2, 3, 25, 0, 5, "slope"]);
  assert.match(over.text, /w30 does not fit its slope: the ground there is the survey's \(drawn 0 m off it\) and the survey rises 5 m across its footprint; .*5 m up its 3 m box at its worst, 2 m over its flat roof .*the cause is how the box is placed, not the ground/u);
  // Vertices on its outline are never read as inside: a ridge of drawn
  // ground exactly on the walls (nothing drawn outside) gives nothing.
  const onEdge = (i, j) => (i < 8 || i > 14 || j < 8 || j > 14 ? Number.NaN : i === 8 || i === 14 || j === 8 || j === 14 ? 10 : 0);
  assert.deepEqual(groundOverBuildingSuspects([box], raster(23, () => 0, onEdge)), []);
  // A slope the survey has too, under a 6 m box on its lowest corner: a
  // rise of 4.4 m over 10 m reaches 4.51 m up the uphill wall 0.25 m out
  // (75 %); a rise of 2.6 m (2.67 m up, 44 %), under half the wall:
  // nothing; 3.0 m (3.08 m up, 51 %): a finding.
  const tall = (top) => ({ key: "w31", rings: [square(8, 8, 18, 18)], base_m: 0, top_m: top });
  const slope = (rise) => (i) => (rise / 10) * Math.max(0, i - 8);
  const [wall] = groundOverBuildingSuspects([tall(6)], raster(27, slope(4.4), slope(4.4)));
  assert.ok(Math.abs(wall.magnitude_m - 4.51) < 0.01 && wall.numbers.cause === "slope" && !("over_roof_m" in wall.numbers), JSON.stringify(wall.numbers));
  assert.match(wall.text, /4.51 m up its 6 m box at its worst \(75 % of its wall\)/u);
  assert.deepEqual(groundOverBuildingSuspects([tall(6)], raster(27, slope(2.6), slope(2.6))), [], "under half the wall: nothing");
  assert.equal(groundOverBuildingSuspects([tall(6)], raster(27, slope(3.0), slope(3.0))).length, 1, "past half the wall: a finding");
  // One point over the roof among points up the wall: the size is the
  // worst point's, over the roof, never dropped for being one.
  const spike = (i, j) => slope(5.6)(i) + (i === 19 && j === 13 ? 4 : 0);
  const [spiked] = groundOverBuildingSuspects([tall(6)], raster(27, spike, spike));
  assert.ok(spiked.numbers.over_roof_m > 0 && Math.abs(spiked.magnitude_m - spiked.numbers.reach_m) < 1e-3 && spiked.magnitude_m > 6, JSON.stringify(spiked.numbers));
  // A box whose foot lies under the ground all round: set into it, said so.
  const tiny = { key: "w32", rings: [square(10.2, 10.2, 10.8, 10.8)], base_m: 0, top_m: 1 };
  const [sunk] = groundOverBuildingSuspects([tiny], raster(23, () => 4, () => 4));
  assert.deepEqual([sunk.numbers.cause, sunk.numbers.foot_under_ground_m, sunk.magnitude_m], ["box_sunk", 4, 4]);
  assert.match(sunk.text, /w32's box is set into the ground: its foot lies 4 m under the lowest point of its footprint .*over its roof at the one point read inside it/u);
  // Ground off the survey by more than ground_m but within bury_m: this
  // kind's, its cause the moved ground.
  const [moved] = groundOverBuildingSuspects([box], raster(23, (i, j) => mound(i, j) - 0.8, mound));
  assert.equal(moved.numbers.cause, "ground_moved");
  assert.match(moved.text, /the ground at w30 lies 0.8 m over the survey/u);
  // No survey at the worst point: the cause unknown, said so.
  const [blind] = groundOverBuildingSuspects([box], raster(23, () => Number.NaN, mound));
  assert.equal(blind.numbers.cause, "unknown");
  assert.match(blind.text, /the survey has no data at that point, so whether the ground or the box is the cause is not known/u);
  // A box whose foot stands over the survey's lowest point is said so.
  const [high] = groundOverBuildingSuspects([{ ...box, base_m: 0.8, top_m: 3.8 }], raster(23, mound, mound));
  assert.match(high.text, /its foot 0.8 m over the lowest point of its footprint and its roof flat/u);
  // Ground raised over a flat survey all round and over the roof: one
  // cause, one report: building_buried's, saying the roof.
  const shed = { key: "w33", rings: [square(10, 10, 20, 20)], base_m: 0, top_m: 6 };
  const up9 = (i, j) => (i >= 4 && i <= 26 && j >= 4 && j <= 26 ? 9 : 0);
  assert.deepEqual(groundOverBuildingSuspects([shed], raster(31, () => 0, up9)), []);
  const buried = buildingSuspects([shed], raster(31, () => 0, up9));
  assert.deepEqual(buried.map((x) => [x.kind, x.magnitude_m, x.numbers.over_roof_m]), [["building_buried", 9, 3]]);
  assert.match(buried[0].text, /raised 9 m over the survey .*the ground so raised stands 3 m over its roof \(its box 6 m high\)/u);
  // The same ground raised only beside a flat survey's slope: no double.
  assert.deepEqual(groundOverBuildingSuspects([tall(6)], raster(27, () => 0, slope(4.4))), []);
  assert.ok(buildingSuspects([tall(6)], raster(27, () => 0, slope(4.4))).some((x) => x.kind === "building_buried"));
});

test("decks: a ground finding under or beside a mapped deck is marked less sure, with its numbers, and ranked as any other; a road's grade, one far from a deck, one in a deck's hole, under a tunnel or a building on a layer: not marked", () => {
  const way = (key, tags, line) => ({ source_key: key, tags, line, area: null, point: null });
  const decks = mappedDecks([
    way("w40", { highway: "primary", bridge: "yes", layer: "1" }, [[0, 0], [100, 0]]),
    { source_key: "w41", tags: { man_made: "bridge" }, line: null, area: [[[[200, -10], [260, -10], [260, 50], [200, 50]], [[220, 10], [240, 10], [240, 30], [220, 30]]]], point: null },
    way("w42", { highway: "primary", layer: "0" }, [[0, 50], [100, 50]]),
    way("w43", { highway: "footway", bridge: "no" }, [[0, 80], [100, 80]]),
    way("w44", { highway: "primary", tunnel: "yes", layer: "-1" }, [[0, 120], [100, 120]]),
    way("w45", { highway: "service", layer: "1;2" }, [[0, 160], [100, 160]]),
    way("w46", { railway: "rail", layer: "2" }, [[0, 190], [100, 190]]),
    { source_key: "w47", tags: { building: "roof", layer: "1" }, line: null, area: [[[[300, 0], [320, 0], [320, 20], [300, 20]]]], point: null },
    { source_key: "w48", tags: { man_made: "tower", layer: "1" }, line: null, area: [[[[330, 0], [340, 0], [340, 10], [330, 10]]]], point: null },
    { source_key: "w49", tags: { power: "generator", layer: "1" }, line: null, area: [[[[350, 0], [360, 0], [360, 10], [350, 10]]]], point: null },
  ], (f) => (f.tags.highway === "primary" ? 8 : 0));
  assert.deepEqual(decks.map((d) => d.key), ["w40", "w41", "w45", "w46"], "bridges, a deck's outline, a road or railway on a layer above 0 (any of 1;2); not layer 0, -1, bridge=no, a building, a tower, a generator");
  assert.equal(decks.find((d) => d.key === "w46").half_m, 0, "a way the build draws no width for: its centre line");
  const marked = markLessSure([
    raw("ground_off_survey", [50, 8], 6.8), // 4 m beside the deck's edge (its half width 4 m)
    raw("ground_step", [205, 0], 5, { signal: 3 }), // under the deck's outline
    raw("ground_off_survey", [230, 20], 3), // in its outline's hole: 10 m from its edge
    raw("ground_off_survey", [50, 30], 2), // 26 m from it
    raw("road_steep", [50, 0], 0.3, { signal: 3 }), // a road's grade: drawn data only
    raw("ground_off_survey", [310, 10], 1), // under a building on layer 1
  ], decks);
  assert.deepEqual(marked.map((r) => r.less_sure ?? null), [{ deck: "w40", distance_m: 4 }, { deck: "w41", distance_m: 0 }, null, null, null, null]);
  assert.equal(marked[0].magnitude_m, 6.8, "its number kept");
  assert.match(marked[0].text, /survey less sure here: 4 m beside a mapped deck \(w40\)/u);
  // Ranked by size with the sure ones, in the same lists and the top.
  const classed = classify3([...marked, raw("ground_off_survey", [60, 9], 7.5), raw("map_tag_not_drawn", [300, 300], 0.5, { measured: false, tag: "man_made=mast" })]);
  assert.ok(classed.every((r) => r.class === "ranked"));
  const all = orderSuspects(joinSuspects(classed, { place, settings: SUSPECT_DEFAULTS }));
  const ground = all.filter((x) => x.family === "ground");
  assert.deepEqual(ground.map((x) => [x.size_m, !!x.less_sure]), [[7.5, false], [6.8, true], [5, true], [3, false], [1, false]], "by score, marked or not (the 2 m joined the sure 7.5 m near it; the 6.8 m beside it, marked, joins neither)");
  const lists = topLists(all, { perCell: 9, top: 10 });
  assert.deepEqual([lists.families.ground.measured.map((x) => x.size_m), lists.families.ground.counts.less_sure], [[7.5, 6.8, 5, 3, 1], 2]);
  assert.deepEqual(lists.top.filter((x) => x.family === "ground").map((x) => x.size_m), [7.5, 6.8, 5, 3, 1], "the top holds them in turn with the rest");
  assert.equal(kindTable(all).find((r) => r.kind === "ground_off_survey").less_sure, 1);
});

test("signal 2: a fence whose ends nearly close is worth a look (its gap measured, whether it is a fault not known); a gate or a path in the gap, an end touching another barrier, an open line, a retaining wall: nothing", () => {
  const fence = (key, line, barrier_class = "fence") => ({ key, line, barrier_class });
  const yard = [[0, 2], [0, 30], [30, 30], [30, 0], [2, 0]]; // a loop, 2.83 m open at a corner
  const { raws: [loop, ...more], not_flagged } = barrierGapSuspects([fence("w50", yard)]);
  assert.deepEqual([more.length, not_flagged.length], [0, 0]);
  assert.deepEqual([loop.kind, loop.tag, loop.measured, loop.flag, loop.osm, Math.round(loop.magnitude_m * 100) / 100, loop.numbers.to], ["barrier_gap", "barrier=fence", false, true, ["w50"], 2.83, "its own other end (a loop left open)"]);
  assert.match(loop.text, /worth a look\. The gap is in the map data itself .*whether it is a fault is not known/u);
  // A gate in the gap, or a path through it: not a finding, counted.
  const gated = barrierGapSuspects([fence("w50", yard)], { openings: [{ point: [1, 1], width_m: 1.5 }] });
  assert.deepEqual([gated.raws.length, gated.not_flagged.map((n) => n.why)], [0, ["a mapped gate or entrance in the gap"]]);
  const pathed = barrierGapSuspects([fence("w50", yard)], { ways: [{ line: [[-10, -10], [10, 10]], width_m: 2 }] });
  assert.deepEqual([pathed.raws.length, pathed.not_flagged.map((n) => n.why)], [0, ["a road, path or steps crossing the gap"]]);
  // An end heading for a building 3 m off; the same fence running beside
  // it (not heading for it): only the first.
  const house = { key: "w60", rings: [square(20, -5, 30, 5)] };
  const towards = barrierGapSuspects([fence("w51", [[0, 0], [17, 0]])], { buildings: [house] });
  assert.deepEqual(towards.raws.map((r) => [r.osm, r.magnitude_m, r.numbers.to]), [[["w51", "w60"], 3, "the building w60"]]);
  assert.deepEqual(barrierGapSuspects([fence("w51", [[0, 8], [25, 8]])], { buildings: [house] }).raws, [], "running beside it 3 m off: not heading for it");
  // Ends touching another barrier (one way of a loop of two): nothing; a
  // closed loop: nothing; an open line along a cliff: nothing; a gap under
  // gap_min_m: nothing; a retaining wall's end: never asked about.
  assert.deepEqual(barrierGapSuspects([fence("w52", [[0, 0], [0, 30], [30, 30]]), fence("w53", [[30, 30], [30, 0], [0, 0]])]).raws, []);
  assert.deepEqual(barrierGapSuspects([fence("w54", [[0, 0], [0, 30], [30, 30], [0, 0]])]).raws, []);
  assert.deepEqual(barrierGapSuspects([fence("w55", [[0, 0], [100, 0], [200, 5]])]).raws, [], "an open line by design");
  assert.deepEqual(barrierGapSuspects([fence("w56", [[0, 0.1], [0, 30], [30, 30], [30, 0], [0.05, 0]])]).raws, [], "0.11 m: under gap_min_m");
  assert.deepEqual(barrierGapSuspects([fence("w57", yard, "retaining_wall")]).raws, []);
  // Two fences' ends 4 m apart: one finding, not two.
  const pair = barrierGapSuspects([fence("w58", [[0, 0], [20, 0]]), fence("w59", [[24, 0], [44, 0]])]);
  assert.deepEqual(pair.raws.map((r) => [r.osm, r.magnitude_m]), [[["w58", "w59"], 4]]);
  // Joined and ordered: a flag never outranks a measured fault.
  const all = orderSuspects(joinSuspects(classify3([loop, raw("barrier_cut", [500, 0], 0.6, { signal: 3, tag: "barrier=fence", osm: ["w70"] })]), { place, settings: SUSPECT_DEFAULTS }));
  assert.deepEqual(all.map((x) => [x.kind, x.family, x.class, x.measured]), [["barrier_cut", "barriers", "ranked", true], ["barrier_gap", "barriers", "ranked", false]]);
  const lists = topLists(all, { perCell: 5, top: 10 });
  assert.deepEqual([lists.top.map((x) => x.kind), lists.unmeasured.map((x) => x.kind), lists.families.barriers.counts.flags], [["barrier_cut"], ["barrier_gap"], 1]);
});


test("a way meeting a barrier where the build opens it: through it at any angle; lying along it at least max(3 m, twice its width); ending on a gate, or where a drawn area goes on beyond, not reported; a dead end; followed along joined ways until clear", () => {
  const fence = [[0, 0], [100, 0]];
  const meet = (way, points, opts = {}) => openingWay(fence, way, points, 1, { widthM: 2, ...opts });
  assert.equal(meet([[20, -10], [20, 10]], [[20, 0]]).kind, "through", "square");
  assert.equal(meet([[10, -10], [30, 10]], [[20, 0]]).kind, "through", "at 45°");
  assert.equal(meet([[0, -3], [100, 3]], [[50, 0]]).kind, "through", "at 3.4°, reaching the other side, though it lies on it for 50 m");
  const dip = meet([[10, 3], [15, -0.2], [35, -0.2], [40, 3]], [[14.9, 0], [35.1, 0]]);
  assert.equal(dip.kind, "along", "lying on it for 20 m and leaving on its side");
  assert.ok(dip.overlap_m > 20 && dip.overlap_m < 26, `${dip.overlap_m}`);
  assert.equal(meet([[10, 3], [12, -0.2], [14, -0.2], [16, 3]], [[11.9, 0], [14.1, 0]]).kind, "touches", "on it for 2 m, under the least: not along");
  // In through one gate and out through another 4 m away: clear on the far
  // side between them, so through.
  assert.equal(meet([[20, 5], [20, -5], [24, -5], [24, 5]], [[20, 0], [24, 0]]).kind, "through");
  // Ending on it: at a gate, with a garden beyond, or a dead end.
  const end = [[20, 10], [20, 0]];
  assert.equal(meet(end, [[20, 0]], { gateAt: (p) => p[0] === 20 && p[1] === 0 }).kind, "gate");
  assert.equal(meet(end, [[20, 0]], { beyondAt: (p, dir) => dir[1] < 0 }).kind, "continues");
  assert.deepEqual(meet(end, [[20, 0]]), { kind: "dead_end", end: [20, 0] });
  // A path split at the fence's node: the other half goes on through it.
  const on = [[20, 0], [20, -10]];
  assert.equal(meet(end, [[20, 0]], { connected: (p) => (p[0] === 20 && p[1] === 0 ? [{ line: on, src: on }] : []) }).kind, "through");
  // Five short ways along it before one leads away: followed past the
  // fourth (no fixed number of ways), until clear.
  const chain = [[[20, 0.2], [21, 0.2]], [[21, 0.2], [22, 0.2]], [[22, 0.2], [23, 0.2]], [[23, 0.2], [24, 0.2]], [[24, 0.2], [24, -10]]];
  const connected = (p) => chain.filter((l) => l[0][0] === p[0] && l[0][1] === p[1]).map((l) => ({ line: l, src: l }));
  assert.equal(meet([[20, 10], [20, 0.2]], [[20, 0.2]], { connected }).kind, "through");
});

test("signal 3: barriers the build opens where it should not: a stretch drawn for nothing, and the opening over the stretch a way lies along (measured faults); a way ending on it with nothing beyond (a flag); a long opening for true crossings (a flag); every other way not reported; inside a piece: explained; where nothing was built: nothing", () => {
  const expected = [{ key: "w80", barrier_class: "fence", lines: [[[0, 0], [8, 0]], [[12, 0], [20, 0]]], openings: [] }];
  const cut = barrierCutSuspects(expected, [[[0, 0], [5, 0]], [[12, 0], [20, 0]]]);
  assert.deepEqual(cut.map((x) => [x.kind, x.measured, x.osm, x.explained_by, Math.round(x.magnitude_m)]), [["barrier_cut", true, ["w80"], undefined, 3]]);
  assert.match(cut[0].text, /the build draws none of it for 3 m, where no gate is mapped and no road, path or steps meet it: a gap the build introduced/u);
  assert.deepEqual(barrierCutSuspects(expected, [[[0, 0], [8, 0]], [[12, 0], [20, 0]]]), [], "drawn all along");
  assert.deepEqual(barrierCutSuspects(expected, [[[0, 0], [7.5, 0]], [[12, 0], [20, 0]]]), [], "under cut_min_m");
  assert.deepEqual(barrierCutSuspects(expected, [], { built: (p) => p[0] > 30 }), [], "nothing built there");
  const piece = { kind: "piece", id: "p", text: "the piece p" };
  assert.ok(barrierCutSuspects(expected, [], { pieceAt: () => piece }).every((x) => x.explained_by.id === "p"));
  const way = (key, kind, extra = {}) => ({ key, width_m: 2, angles_deg: [90], kind, ...extra });
  const opening = (from, to, ways, through = []) => [{ key: "w81", barrier_class: "fence", lines: [], openings: [{ line: [[from, 0], [to, 0]], through, ways }] }];
  // Not reported: through (any length short of a flag), a gate, an area beyond, touching, undecided.
  for (const kind of ["through", "gate", "continues", "touches", "undecided"]) assert.deepEqual(barrierCutSuspects(opening(9, 11, [way("w90", kind)]), []), [], kind);
  // Lying along it: the opening over that stretch, measured.
  const along = barrierCutSuspects(opening(6, 14, [way("w92", "along", { overlap: [[4, 0], [12, 0]], overlap_m: 8 })]), []);
  assert.deepEqual(along.map((x) => [x.kind, x.measured, x.osm, Math.round(x.magnitude_m)]), [["barrier_cut", true, ["w81", "w92"], 6]]);
  assert.match(along[0].text, /^a way runs along the map's fence w81 for 8 m and the build opened [\d.]+ m of it: w92 \(2 m wide\)$/u);
  assert.deepEqual(barrierCutSuspects(opening(6, 14, [way("w92", "along", { overlap: [[4, 0], [12, 0]], overlap_m: 8 })]), [[[0, 0], [20, 0]]]), [], "drawn after all");
  // With a way going through in the same opening: its gap not counted.
  const gap = [[[9, -1], [11, -1], [11, 1], [9, 1]]];
  const mixed = barrierCutSuspects(opening(6, 14, [way("w93", "through"), way("w94", "along", { overlap: [[0, 0], [20, 0]], overlap_m: 20 })], [gap]), []);
  assert.ok(mixed.length === 1 && Math.abs(mixed[0].magnitude_m - 6) < 0.5, JSON.stringify(mixed.map((x) => x.numbers)));
  assert.match(mixed[0].text, /the openings of w93, which goes through it here, not counted/u);
  // A dead end: a flag, never a measured fault.
  const dead = barrierCutSuspects(opening(9, 11, [way("w95", "dead_end", { end: [10, 0] })]), []);
  assert.deepEqual(dead.map((x) => [x.kind, x.measured, x.flag]), [["barrier_opened_for_dead_end", false, true]]);
  assert.match(dead[0].text, /w95 \(2 m wide\) ends on or just short of the map's fence w81, .* worth a look; whether that is wrong is not known/u);
  // Only true crossings, the opening 38 m longer than their widths: a flag.
  const shallow = barrierCutSuspects(opening(0, 40, [way("w91", "through", { angles_deg: [3] })]), []);
  assert.deepEqual(shallow.map((x) => [x.kind, x.measured, x.flag, Math.round(x.magnitude_m)]), [["barrier_wide_opening", false, true, 40]]);
  assert.deepEqual(barrierCutSuspects(opening(4.35, 15.65, [way("w90", "through", { width_m: 8, angles_deg: [45] })]), []), [], "an 8 m way at 45°: neither");
});

// A thin box read back from a tile: its corners on the 16-bit step, so its
// diagonal (longer than its long side by thickness² / 2·length, 0.5 mm
// here) can read shorter than the long side. The line must run along the
// box's middle all the same, not corner to corner across it. The corners
// of a 10 cm fence box of a made-up build (the synthetic place, round no
// real place), as read back.
test("barrierLine: a thin box whose diagonal reads shorter than its long side still gives its middle line", () => {
  const box = [[83.9397, 6.0259], [83.9746, 5.9316], [94.3274, 9.8126], [94.3596, 9.7184]];
  const dist = (a, b) => Math.hypot(b[0] - a[0], b[1] - a[1]);
  assert.ok(dist(box[0], box[3]) < dist(box[0], box[2]), "the guard: the diagonal reads shorter, as the case is for");
  const mid = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  const [m0, m1] = [mid(box[0], box[1]), mid(box[2], box[3])];
  const off = (q) => Math.abs((q[0] - m0[0]) * (m1[1] - m0[1]) - (q[1] - m0[1]) * (m1[0] - m0[0])) / dist(m0, m1);
  for (const end of barrierLine(box, "made-up")) assert.ok(off(end) < 0.005, `an end ${end} lies ${off(end)} m off the box's middle line`);
});

// The independent review of the ellipsoid frame (2026-12-05,
// review/barrier-line.mjs): thin boxes of every direction, their corners on
// a T0 tile's 16-bit step (about 1.1 mm), in any order. Their line must lie
// on the box's middle line (each end within 5 mm of it) and be the drawn
// line's length (the box runs half its thickness past each end), within
// 5 mm. Made-up boxes, a fixed seed.
test("barrierLine: thin boxes on a 1.1 mm step, any direction and corner order, give their middle line and its length", () => {
  const STEP = 0.0011;
  let seed = 7;
  const rnd = () => (seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31;
  const q = (v) => Math.round(v / STEP) * STEP;
  const bad = [];
  for (const t of [0.2, 0.1, 0.05, 0.03]) for (const L of [3, 11, 30]) for (let i = 0; i < 500; i += 1) {
    const ang = rnd() * Math.PI;
    const c = [rnd() * 100, rnd() * 100];
    const d = [Math.cos(ang), Math.sin(ang)];
    const n = [-d[1], d[0]];
    const len = L + t;
    const corners = [[-1, -1], [-1, 1], [1, 1], [1, -1]].map(([s, u]) => [q(c[0] + (s * len) / 2 * d[0] + (u * t) / 2 * n[0]), q(c[1] + (s * len) / 2 * d[1] + (u * t) / 2 * n[1])]);
    for (let k = 3; k > 0; k -= 1) {
      const j = Math.floor(rnd() * (k + 1));
      [corners[k], corners[j]] = [corners[j], corners[k]];
    }
    const line = barrierLine(corners, "made-up");
    const off = line.map((e) => Math.abs((e[0] - c[0]) * n[0] + (e[1] - c[1]) * n[1]));
    const length = Math.hypot(line[1][0] - line[0][0], line[1][1] - line[0][1]);
    if (off.some((o) => o > 0.005) || Math.abs(length - L) > 0.005) bad.push(`${t} m by ${L} m at ${(ang * 180 / Math.PI).toFixed(1)}°: ends ${off.map((o) => (o * 1000).toFixed(1))} mm off, length ${length.toFixed(4)} m`);
  }
  assert.deepEqual(bad.slice(0, 5), [], `${bad.length} of 6000 boxes`);
});
