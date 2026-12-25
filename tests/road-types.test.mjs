// Road types (docs/CHUNK_FORMAT.md, Road types): what the build makes of
// each highway value on a line. A bus carriageway (busway) is a vehicle
// road by the same rules as the others: drawn, graded, a deck where it is
// a bridge, ranked, judged by its own limits; the player's car does not
// start on it (its implied access). A value with no class is counted,
// named and fails the build; a value drawn as nothing by rule is counted
// with its reason. End to end on the synthetic world-tree place.

import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

import { buildVerdict } from "../pipeline/lib/build-verdict.mjs";
import { AREA_NOT_DRAWN, ROAD_CLASSES, ROAD_TYPES_NOT_DRAWN, areaAboveGround, carMayUse, classify, roadType, roadTypeCounts, unclassifiedRoadFailures } from "../pipeline/lib/classify.mjs";
import { deckWays, planDecks } from "../pipeline/lib/decks.mjs";
import { CLASS_ORDER, DEFAULT_GRADED_CLASSES, pavementWays } from "../pipeline/lib/pavement-ways.mjs";
import { limitsFor } from "../pipeline/lib/road-limits.mjs";
import { findStructures } from "../pipeline/lib/structures.mjs";
import { EAST_CELL, PROJECTION, cellAt, writeWorldPlace } from "./fixtures/world-place.mjs";
import { temporaryDir } from "./helpers.mjs";
import { treeTiles } from "./reader.mjs";

const way = (id, tags, line = [[0, 0], [100, 0]]) => ({ source_key: `w${id}`, tags, point: null, line, area: null });
const SQUARE = [[[[0, 0], [10, 0], [10, 10], [0, 10], [0, 0]]]];
// A closed way as osmium gives it: its line and its area.
const closed = (id, tags) => ({ source_key: `w${id}`, tags, point: null, line: SQUARE[0][0], area: SQUARE });
const relation = (id, tags) => ({ source_key: `r${id}`, tags, point: null, line: null, area: SQUARE });

// Every value the OSM wiki's Key:highway documents for a way (checked
// 2026-11-19, https://wiki.openstreetmap.org/wiki/Key:highway), with the
// group the build puts it in: none may fail a build.
const WIKI_WAY_VALUES = {
  classified: ["motorway", "trunk", "primary", "secondary", "tertiary", "unclassified", "residential", "motorway_link", "trunk_link", "primary_link", "secondary_link", "tertiary_link",
    "living_street", "service", "pedestrian", "track", "busway", "road", "footway", "bridleway", "path", "cycleway", "platform"],
  not_drawn: ["steps", "bus_guideway", "escape", "raceway", "corridor", "via_ferrata", "proposed", "construction", "elevator", "emergency_bay", "ladder"],
  area: ["services", "rest_area"],
};

test("every value the map's wiki documents for a way has a group by a stated rule; only a value outside the list has no class", () => {
  for (const [group, values] of Object.entries(WIKI_WAY_VALUES)) for (const value of values) {
    const type = roadType({ highway: value });
    assert.equal(type.status, group, `highway=${value}`);
    if (group === "not_drawn") assert.ok(ROAD_TYPES_NOT_DRAWN[value].length > 20, `highway=${value} says why`);
  }
  assert.deepEqual(roadType({ highway: "test_unknown_type" }), { status: "unclassified" });
  assert.equal(roadType({ building: "yes" }), null);
  // None of them fails a build, on a line or a closed way.
  const all = Object.values(WIKI_WAY_VALUES).flat().flatMap((value, k) => [way(k, { highway: value }), closed(1000 + k, { highway: value })]);
  assert.deepEqual(unclassifiedRoadFailures(roadTypeCounts(all)), []);
  // A road of unknown type is drawn as the least important road, ranked and judged with it.
  assert.deepEqual(classify(way(1, { highway: "road" })), { kind: "road", road_class: "vehicle", width_m: classify(way(2, { highway: "unclassified" })).width_m });
  assert.equal(limitsFor("road").grade, limitsFor("unclassified").grade);
  assert.ok(CLASS_ORDER.some((names) => names.includes("road") && names.includes("unclassified")));
});

test("a busway is a vehicle road: an ordinary road's lanes unless its width says otherwise (PROVISIONAL); a tunnel draws nothing", () => {
  assert.deepEqual(classify(way(1, { highway: "busway" })), { kind: "road", road_class: "vehicle", width_m: 8 });
  assert.equal(classify(way(1, { highway: "busway", width: "3.5" })).width_m, 3.5);
  assert.equal(classify(way(1, { highway: "busway", tunnel: "building_passage" })), null);
  assert.equal(classify(way(1, { highway: "busway", area: "yes" })), null, "area=yes on a line that does not close: no area to draw");
  assert.equal(ROAD_CLASSES.vehicle.busway, ROAD_CLASSES.vehicle.residential);
});

test("areas: a multipolygon or a closed way with area=yes or an area value is drawn by the area rules; in a tunnel, or not closed, nothing", () => {
  assert.deepEqual(classify(relation(1, { highway: "pedestrian" })), { kind: "area", material: "area_paved" });
  assert.deepEqual(classify(relation(1, { highway: "pedestrian", area: "yes" })), { kind: "area", material: "area_paved" });
  assert.equal(classify(closed(1, { highway: "pedestrian" })).kind, "road", "a closed way without area=yes is a road");
  assert.deepEqual(classify(closed(1, { highway: "pedestrian", area: "yes" })), { kind: "area", material: "area_paved" });
  assert.deepEqual(classify(closed(1, { highway: "services" })), { kind: "area", material: "area_landuse" }, "an area value on a closed way, as land use");
  assert.deepEqual(classify(relation(1, { highway: "rest_area" })), { kind: "area", material: "area_landuse" });
  assert.equal(classify(way(1, { highway: "services" })), null);
  assert.equal(classify(relation(1, { highway: "pedestrian", tunnel: "yes" })), null);
  assert.equal(classify(closed(1, { highway: "pedestrian", area: "yes", tunnel: "yes" })), null);
});

test("a busway is graded by default, ranked under the classified roads and over local streets; a link road's 7 % on the ground, the transit 10 % on a deck, both PROVISIONAL", () => {
  assert.ok(DEFAULT_GRADED_CLASSES.includes("busway"));
  const { ways } = pavementWays([way(1, { highway: "busway" }), way(2, { highway: "test_unknown_type" })]);
  assert.deepEqual(ways.map((w) => [w.source_key, w.road_class, w.width_m]), [["w1", "busway", 8]]);
  // Every vehicle class has a rank: a class without one would sort as undefined.
  const ranked = CLASS_ORDER.flat();
  for (const value of Object.keys(ROAD_CLASSES.vehicle)) assert.ok(ranked.includes(value), `${value} has no rank in CLASS_ORDER`);
  const rank = (value) => CLASS_ORDER.findIndex((names) => names.includes(value));
  assert.ok(rank("tertiary_link") < rank("busway") && rank("busway") < rank("residential"));
  const lim = limitsFor("busway");
  assert.deepEqual([lim.class, lim.grade, lim.deck_grade, lim.speed_mph], ["busway", limitsFor("motorway_link").grade, 0.1, 25]);
  assert.match(lim.source, /^RAMPS: .*PROVISIONAL/u);
  assert.match(lim.deck_source, /^TRANSIT: .*short ramps up to 10 %.*PROVISIONAL/u);
  assert.equal(lim.clearance_m, limitsFor("residential").clearance_m);
  // Every other class: its deck grade is its grade.
  for (const value of Object.keys(ROAD_CLASSES.vehicle).filter((v) => v !== "busway")) assert.equal(limitsFor(value).deck_grade, limitsFor(value).grade, value);
  assert.equal(limitsFor("busway", { busway: { deck_grade: 0.08, reason: "a place's own" } }).deck_grade, 0.08);
});

test("a busway on a bridge is a deck way the build draws; an unknown type's bridge is listed with no class, never as not finished", () => {
  const features = [way(1, { highway: "busway", bridge: "yes", layer: "1" }), way(2, { highway: "test_unknown_type", bridge: "yes" }, [[0, 10], [100, 10]]), way(3, { highway: "construction", bridge: "yes" }, [[0, 20], [100, 20]]), way(4, { highway: "raceway", bridge: "yes" }, [[0, 30], [100, 30]])];
  const decks = deckWays(features, findStructures(features));
  // A deck keeps its class's width until PHP-141 (classify.mjs structureWidth): a busway's 6 m, as a link road's.
  assert.deepEqual(decks.map((d) => [d.key, d.drawn, d.road_class, d.width_m]), [["w1", true, "vehicle", 6], ["w2", false, null, 6], ["w3", false, null, 6], ["w4", false, null, 6]]);
  const flat = () => 0;
  const planned = new Map(planDecks({ decks, groundAt: flat, surveyAt: flat, inPlace: () => true }).decks.map((p) => [p.key, p]));
  assert.notEqual(planned.get("w1").status, "not_drawn");
  assert.deepEqual([planned.get("w2").status, planned.get("w2").why], ["not_drawn", "highway=test_unknown_type is drawn as nothing (classify.mjs: no class for it)"]);
  assert.equal(planned.get("w3").why, "highway=construction is drawn as nothing (classify.mjs)");
  assert.equal(planned.get("w4").why, `highway=raceway is drawn as nothing (classify.mjs: ${ROAD_TYPES_NOT_DRAWN.raceway})`);
});

test("the player's car: closed by no, private, permit, agricultural or forestry on the most specific access key, else by the class's implied access (a busway's no)", () => {
  assert.equal(carMayUse({ highway: "busway" }), false);
  assert.equal(carMayUse({ highway: "busway", access: "no", bus: "designated" }), false);
  assert.equal(carMayUse({ highway: "busway", access: "yes" }), true, "a busway its tags open");
  assert.equal(carMayUse({ highway: "busway", access: "no", motorcar: "yes" }), true, "the most specific key decides");
  assert.equal(carMayUse({ highway: "residential" }), true);
  assert.equal(carMayUse({ highway: "residential", motor_vehicle: "no" }), false);
  for (const v of ["private", "permit"]) assert.equal(carMayUse({ highway: "service", access: v }), false, v);
  // Farm and forestry vehicles only (decided 2026-11-20): the player's car is neither.
  for (const v of ["agricultural", "forestry"]) {
    assert.equal(carMayUse({ highway: "track", access: v }), false, v);
    assert.equal(carMayUse({ highway: "track", motor_vehicle: v }), false, `motor_vehicle=${v}`);
  }
  assert.equal(carMayUse({ highway: "track", access: "agricultural", motorcar: "yes" }), true, "the most specific key opens it");
  for (const v of ["destination", "delivery", "customers", "permissive", "designated", "yes"]) assert.equal(carMayUse({ highway: "service", access: v }), true, v);
  assert.equal(carMayUse({ highway: "service", vehicle: "no", motor_vehicle: "yes" }), true);
});

test("road types: per value its forms (ground, deck, tunnel, building passage), areas, drawn as nothing with each reason, no class; only the place's", () => {
  const features = [
    way(1, { highway: "busway" }), way(2, { highway: "busway", tunnel: "yes" }), way(3, { highway: "busway", tunnel: "building_passage" }),
    way(4, { highway: "busway", bridge: "yes" }), way(5, { highway: "footway" }),
    way(6, { highway: "corridor" }), way(7, { highway: "proposed" }), way(8, { highway: "elevator" }), closed(9, { highway: "elevator" }),
    way(10, { highway: "test_unknown_type" }), way(11, { highway: "test_unknown_type" }),
    way(12, { highway: "test_unknown_type" }, [[900, 0], [1000, 0]]), // outside the place
    way(13, { highway: "pedestrian", area: "yes" }), closed(14, { highway: "pedestrian", area: "yes" }), relation(15, { highway: "pedestrian" }),
    relation(16, { highway: "pedestrian", tunnel: "yes" }), closed(17, { highway: "services" }), way(18, { highway: "rest_area" }), way(20, { highway: "steps" }), way(21, { highway: "steps", tunnel: "yes" }),
    { source_key: "n19", tags: { highway: "street_lamp" }, point: [0, 0], line: null, area: null },
  ];
  const counts = roadTypeCounts(features, (f) => (f.line ?? f.area[0][0])[0][0] < 500, (key) => (key === "w4" ? "bridge" : key === "w2" ? "tunnel" : undefined));
  assert.deepEqual(counts, {
    classified: { busway: { ways: 4, ground: 1, tunnel: 1, building_passage: 1, deck: 1 }, footway: { ways: 1, ground: 1 } },
    areas: { pedestrian: 2, services: 1 },
    not_drawn: {
      corridor: { [ROAD_TYPES_NOT_DRAWN.corridor]: 1 }, elevator: { [ROAD_TYPES_NOT_DRAWN.elevator]: 2 }, proposed: { [ROAD_TYPES_NOT_DRAWN.proposed]: 1 },
      pedestrian: { [AREA_NOT_DRAWN.unclosed]: 1, [AREA_NOT_DRAWN.tunnel]: 1 }, rest_area: { [AREA_NOT_DRAWN.unclosed]: 1 },
    },
    unclassified: { test_unknown_type: { ways: 2, keys: ["w10", "w11"] } },
    steps: 2,
  });
  const failures = unclassifiedRoadFailures(counts);
  assert.deepEqual(failures, ["road type highway=test_unknown_type has no class (classify.mjs): 2 ways drawn as nothing (w10 w11)"]);
  const many = roadTypeCounts(Array.from({ length: 12 }, (_, k) => way(k + 1, { highway: "x_y" })));
  assert.match(unclassifiedRoadFailures(many)[0], /: 12 ways drawn as nothing \(w1 w2 w3 w4 w5 w6 w7 w8 w9 w10 and 2 more\)$/u);
  assert.deepEqual(buildVerdict({ items: [], maxMove: 2, graded: true, roads: failures }).failures, failures);
  assert.deepEqual(buildVerdict({ items: [], maxMove: 2, graded: true, roads: unclassifiedRoadFailures(roadTypeCounts([way(1, { highway: "busway" })])) }).failures, []);
});

test("an area the map puts above the ground (a layer or level above 0, a roof) is named; one on the ground or below it is not", () => {
  assert.equal(areaAboveGround({ leisure: "park", layer: "3" }), "layer=3");
  assert.equal(areaAboveGround({ highway: "pedestrian", level: "3;4" }), "level=3;4");
  assert.equal(areaAboveGround({ landuse: "grass", location: "roof" }), "location=roof");
  for (const tags of [{ leisure: "park" }, { layer: "0" }, { layer: "-1" }, { level: "0;1;2;3" }, { level: "-1" }]) assert.equal(areaAboveGround(tags), null, JSON.stringify(tags));
});

const run = (script, args) => new Promise((done) => {
  execFile(process.execPath, [fileURLToPath(new URL(`../pipeline/${script}`, import.meta.url)), ...args], { maxBuffer: 64 * 2 ** 20 }, (error, stdout, stderr) => done({ code: error ? error.code : 0, output: `${stdout}${stderr}` }));
});
const readJson = (path) => JSON.parse(readFileSync(path, "utf8"));
// The level-0 triangles of a build whose plan footprint holds the plan point (x east, n north), by palette key.
function keysAt(out, [x, n]) {
  const keys = new Set();
  const inside = (tri) => {
    const s = tri.map(([px, , pz], k) => {
      const [qx, , qz] = tri[(k + 1) % 3];
      return (qx - px) * (-n - pz) - (qz - pz) * (x - px);
    });
    return s.every((v) => v >= 0) || s.every((v) => v <= 0);
  };
  // The world tree's T0 tiles (tests/reader.mjs), the skirts left out.
  for (const tile of treeTiles(out, { projection: PROJECTION })) for (const t of tile.triangles) if (!t.skirt && inside(t.points)) keys.add(t.key);
  return [...keys].sort();
}

test("end to end: the busway drawn as a vehicle road and graded, no car start on it; an unknown road type and a width tag not read listed in todo.json and failing the build, named", { timeout: 300_000 }, async () => {
  const dir = temporaryDir();
  const { place } = writeWorldPlace(join(dir, "a"), { roadTypes: true });
  // The busway lies whole in the start cell, 5 m in from its edges: a car start ignoring access would take it.
  assert.ok([[25, 165], [170, 175]].every((p) => cellAt(p) === EAST_CELL));
  const out = join(dir, "a", "out");
  const built = await run("build-slice.mjs", [place, out, "--grade", `--start=${EAST_CELL}`]);
  assert.equal(built.code, 1);
  const todo = readJson(join(out, "todo.json"));
  assert.deepEqual(todo.road_types.classified.busway, { ways: 1, ground: 1 });
  assert.deepEqual(todo.road_types.areas, { rest_area: 1 });
  assert.deepEqual(todo.road_types.not_drawn, { corridor: { [ROAD_TYPES_NOT_DRAWN.corridor]: 1 }, pedestrian: { [AREA_NOT_DRAWN.unclosed]: 1 } });
  // w84, outside the place, is not counted.
  assert.deepEqual(todo.road_types.unclassified, { test_unknown_type: { ways: 2, keys: ["w81", "w82"] } });
  assert.ok(built.output.includes("  fails the build: road type highway=test_unknown_type has no class (classify.mjs): 2 ways drawn as nothing (w81 w82)"), built.output.slice(-3000));
  // A width tag the parser cannot read: listed, and failing the build, named.
  assert.deepEqual(todo.road_types.width_not_read.map((m) => [m.key, m.not_read]), [["w88", ["width=wide"]]]);
  assert.ok(built.output.includes("  fails the build: road width tags not read (classify.mjs roadWidth): w88 (footway): width=wide not read: 2 m (the class's width (highway=footway); width=wide not read)"), built.output.slice(-3000));
  assert.match(built.output, /road types in the place \(todo\.json road_types\): with a class busway 1, footway 1, residential 2, service 2 \(1 tunnel, 1 deck\); areas rest_area 1; drawn as nothing corridor 1 \([^)]*\), pedestrian 1 \(an area \(area=yes, or an area value\) on a way that does not close: no area to draw\); flights of steps 0 \(todo\.json stairs, stairs_left_out\); no class test_unknown_type 2\n/u);
  // The park on layer 1: drawn on the ground, listed with why.
  assert.deepEqual(todo.areas_above_ground.map((a) => [a.key, a.material, a.why]), [["w87", "area_park", "drawn on the ground; the map puts it above it (layer=1)"]]);
  assert.match(built.output, /areas drawn on the ground that the map puts above it \(todo\.json areas_above_ground; does not fail the build\): 1: w87 \(layer=1\)/u);
  // Drawn: the busway's middle is vehicle road; the unknown type's is not road at all.
  assert.ok(keysAt(out, [100, 170]).includes("road:vehicle"), "the busway is drawn as a vehicle road");
  assert.ok(!keysAt(out, [45, 185]).some((k) => k.startsWith("road:")), "the unknown type is drawn as nothing");
  // Graded (pavementWays, above): not among the ways the fit skips.
  const fit = readJson(join(out, "fit.json"));
  assert.ok(!fit.skipped.some((s) => s.source_key === "w80"));
  // The car starts on a road it may use, not on the longer busway.
  const start = readJson(join(out, "world.json")).car_start;
  assert.ok(Math.abs(start.position[2] - -170) > 3, `the car starts on the busway: ${start.position}`);
});
