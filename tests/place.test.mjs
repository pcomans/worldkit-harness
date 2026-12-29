import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { loadPlace, placeClip, placeOutlines, validatePlace } from "../pipeline/lib/place.mjs";
import { area } from "../pipeline/lib/geometry.mjs";
import { createProjection } from "../pipeline/lib/projection.mjs";
import { PLACE_PATH } from "./fixtures/synthetic/place.mjs";
import { syntheticPlace, temporaryDir } from "./helpers.mjs";
import { markMadeUp } from "./fixtures/made-up.mjs";

test("survey heights can be restricted to missing heights only", () => {
  const place = syntheticPlace(temporaryDir());
  validatePlace({ ...place, survey_heights: "defaults_only" });
  for (const invalid of [null, true, "defaults"]) {
    assert.throws(() => validatePlace({ ...place, survey_heights: invalid }), /survey_heights.*defaults_only/u);
  }
});

test("decisions and pieces in a place file are refused, naming the world tree", () => {
  const place = syntheticPlace(temporaryDir());
  assert.throws(() => validatePlace({ ...place, decisions: {} }), /place\.decisions: decisions and pieces now live in the world tree/u);
  assert.throws(() => validatePlace({ ...place, pieces: {} }), /place\.pieces: decisions and pieces now live in the world tree/u);
});

test("the synthetic place.json loads with paths resolved next to it", () => {
  const place = loadPlace(PLACE_PATH);
  assert.equal(place.id, "synthetic");
  assert.equal(place.osm, PLACE_PATH.replace(/place\.json$/u, "place.osm"));
  validatePlace(syntheticPlace(temporaryDir()));
  // chunk_size_m is optional: 128 m when the file leaves it out.
  assert.equal(place.chunk_size_m, 128);
});

test("a place's road limits: a class's grade, grade on a deck, design speed and crossfall, each with a reason", () => {
  const place = syntheticPlace(temporaryDir());
  validatePlace({ ...place, road_limits: { residential: { crossfall: 0.08, grade: 0.2, reason: "steep town" } } });
  validatePlace({ ...place, road_limits: { busway: { deck_grade: 0.08, reason: "a place's own" } } });
  assert.throws(() => validatePlace({ ...place, road_limits: { residential: { crossfall: 1.5, reason: "x" } } }), /crossfall is a fraction/u);
  assert.throws(() => validatePlace({ ...place, road_limits: { busway: { deck_grade: 10, reason: "x" } } }), /deck_grade is a fraction/u);
  assert.throws(() => validatePlace({ ...place, road_limits: { residential: { crossfall: 0.08 } } }), /needs its reason/u);
  assert.throws(() => validatePlace({ ...place, road_limits: { residential: { camber: 0.08, reason: "x" } } }), /takes grade, deck_grade, speed_mph, crossfall and reason/u);
});

test("far_levels: each entry gives any of the settings the build reads from it, the rest default; one it does not read is refused, saying why", () => {
  const place = syntheticPlace(temporaryDir());
  validatePlace({ ...place, far_levels: [{ min_area_m2: 40 }, { building_tolerance_m: 2, barrier_tolerance_m: null }, { min_path_width_m: 1 }, { open_areas: false }] });
  validatePlace({ ...place, far_levels: [{}] });
  // Level 2 keeps every area and way (it shares exact borders with levels 0 and 1).
  for (const field of ["min_path_width_m", "min_road_width_m", "min_area_m2", "open_areas", "tile_chunks"]) {
    assert.throws(() => validatePlace({ ...place, far_levels: [{}, { [field]: field === "open_areas" ? true : 1 }] }),
      new RegExp(`^Error: place\\.far_levels\\[1\\]\\.${field} is not read by the build: level 2 is meshed from the same partition and shared borders as levels 0 and 1, so it keeps every area and way`, "u"), field);
  }
  // far_levels[0] sets only the sea levels 0 and 1 are cut from.
  for (const field of ["min_path_width_m", "open_areas", "building_tolerance_m", "min_building_m2", "barrier_tolerance_m", "min_road_width_m"]) {
    assert.throws(() => validatePlace({ ...place, far_levels: [{ [field]: field === "open_areas" ? true : 1 }] }),
      new RegExp(`^Error: place\\.far_levels\\[0\\]\\.${field} is not read by the build: far_levels\\[0\\] sets only the sea`, "u"), field);
  }
});

test("a structure inventory: its reader, its publisher's URL and its file, resolved next to the place file", () => {
  const dir = temporaryDir();
  const place = syntheticPlace(dir);
  place.structure_inventory = { reader: "fhwa-nbi-delimited", url: "https://www.fhwa.dot.gov/bridge/nbi/2099/delimited/XX99.txt", file: "data/XX99.txt" };
  validatePlace(place);
  const path = join(dir, "place.json");
  writeFileSync(path, JSON.stringify({ ...place, osm: "place.osm", terrain: "terrain.tif" }));
  assert.equal(loadPlace(path).structure_inventory.file, join(dir, "data", "XX99.txt"));
});

test("a place with a wrong or unknown field is rejected", () => {
  const dir = temporaryDir();
  const cases = {
    "unknown field": (place) => { place.output_dir = "x"; },
    "id": (place) => { place.id = "Example Park"; },
    "display_name": (place) => { place.display_name = " "; },
    "terrain_grid_m": (place) => { place.terrain_grid_m = 0; },
    "terrain_grid_m that is not whole millimetres": (place) => { place.terrain_grid_m = 0.0005; },
    "terrain_grid_m too large for uint16 millimetres": (place) => { place.terrain_grid_m = 66; },
    "chunk_size_m that is not a whole multiple of the grid": (place) => { place.chunk_size_m = 130; },
    "chunk_size_m": (place) => { place.chunk_size_m = 0; },
    "chunk_size_m not a multiple of the grid": (place) => { place.chunk_size_m = 37; },
    "far level tiles of no chunks": (place) => { place.far_levels = [{ tile_chunks: 0 }]; },
    "a far level with an unknown field": (place) => { place.far_levels = [{ colour: "red" }]; },
    "a far level without a vertical tolerance": (place) => { place.far_levels = [{ vertical_tolerance_m: 0 }]; },
    "no far levels": (place) => { place.far_levels = []; },
    "five far levels": (place) => { place.far_levels = [{}, {}, {}, {}, {}]; },
    "terrain_survey with a quote": (place) => { place.terrain_survey = "CA_X' OR '1'='1"; },
    "water_level_m": (place) => { place.water_level_m = "0"; },
    "graded_road_classes naming a footway": (place) => { place.graded_road_classes = ["residential", "footway"]; },
    "graded_road_classes not a list": (place) => { place.graded_road_classes = "residential"; },
    "spawn, a field no longer read (the car starts by --start)": (place) => { place.spawn = { lon: place.origin.lon, lat: place.origin.lat }; },
    "osm not found": (place) => { place.osm = join(dir, "missing.osm"); },
    "clip_polygon": (place) => { place.clip_polygon = place.clip_polygon.slice(0, 2); },
    "neither clip_polygon nor areas": (place) => { delete place.clip_polygon; },
    "both clip_polygon and areas": (place) => { place.areas = [{ name: "a", outline: place.clip_polygon }]; },
    "no areas": (place) => { place.areas = []; delete place.clip_polygon; },
    "an area without a name": (place) => { place.areas = [{ outline: place.clip_polygon }]; delete place.clip_polygon; },
    "an area with an unknown field": (place) => { place.areas = [{ name: "a", outline: place.clip_polygon, colour: "red" }]; delete place.clip_polygon; },
    "two areas of one name": (place) => { place.areas = [{ name: "a", outline: place.clip_polygon }, { name: "a", outline: place.clip_polygon }]; delete place.clip_polygon; },
    "an area's outline of two points": (place) => { place.areas = [{ name: "a", outline: place.clip_polygon.slice(0, 2) }]; delete place.clip_polygon; },
    "grading with an unknown field": (place) => { place.grading = { grade_change: 0.2, slope: 1 }; },
    "grading with a limit of 0": (place) => { place.grading = { max_move_m: 0 }; },
    "grading not an object": (place) => { place.grading = 0.2; },
    // Decisions and pieces live in the world tree (docs/WORLD.md); their
    // own checks are tests/world-tree.test.mjs's.
    "decisions in the place file": (place) => { place.decisions = { "road_moved_too_far:w1": { decision: "accept", size_m: 3 } }; },
    "pieces in the place file": (place) => { place.pieces = { mouth: "pieces/mouth.json" }; },
    "a world that is not a path": (place) => { place.world = 3; },
    "a world tree not found": (place) => { place.world = join(dir, "no-such-tree"); },
    // A public inventory of structures (deck-inventory.mjs): a reader the harness has, on its publisher's host, a file.
    "a structure inventory of a reader the harness has not": (place) => { place.structure_inventory = { reader: "made-up-reader", url: "https://www.fhwa.dot.gov/x.txt", file: "data/x.txt" }; },
    "a structure inventory on another host than its publisher's": (place) => { place.structure_inventory = { reader: "fhwa-nbi-delimited", url: "https://example.org/x.txt", file: "data/x.txt" }; },
    "a structure inventory over http": (place) => { place.structure_inventory = { reader: "fhwa-nbi-delimited", url: "http://www.fhwa.dot.gov/x.txt", file: "data/x.txt" }; },
    "a structure inventory with its pin in the place file": (place) => { place.structure_inventory = { reader: "fhwa-nbi-delimited", url: "https://www.fhwa.dot.gov/x.txt", file: "data/x.txt", sha256: "0" }; },
    "a structure inventory without a file": (place) => { place.structure_inventory = { reader: "fhwa-nbi-delimited", url: "https://www.fhwa.dot.gov/x.txt" }; },
  };
  for (const [name, mutate] of Object.entries(cases)) {
    const place = syntheticPlace(dir);
    mutate(place);
    assert.throws(() => validatePlace(place), Error, name);
  }
});

// An unknown field in a place file is refused naming the file and the
// field, as the build says it; spawn (removed: the car starts in a cell
// the build is given, --start) says to delete it.
test("an unknown field in a place file: the build names the file and the field; spawn says to delete it", () => {
  const dir = temporaryDir();
  markMadeUp(dir, "tests/place.test.mjs");
  const build = fileURLToPath(new URL("../pipeline/build-slice.mjs", import.meta.url));
  const escaped = (text) => text.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
  for (const [field, value, said] of [
    ["spawn", { lon: 0, lat: 0 }, "place has field \"spawn\", which was removed (the car starts in a cell the build is given, --start): delete it"],
    ["colour", "red", "place has unknown field \"colour\""],
  ]) {
    const path = join(dir, `${field}.json`);
    writeFileSync(path, JSON.stringify({ ...JSON.parse(readFileSync(PLACE_PATH, "utf8")), [field]: value }));
    const run = spawnSync(process.execPath, [build, path, join(dir, "out")], { encoding: "utf8" });
    assert.notEqual(run.status, 0, field);
    assert.match(run.stderr, new RegExp(`Error: place file ${escaped(path)}: ${escaped(said)}`, "u"), run.stderr);
  }
});

// The water level (docs/PLACE.md, water_level_m): every place file states
// it, in metres, or says "none" (no water drawn); a place file without it
// is refused by the build, naming the file and the field; "none" passes.
test("a place file without water_level_m: the build names the file and the field; \"none\" and a number pass, anything else is refused", () => {
  const dir = temporaryDir();
  markMadeUp(dir, "tests/place.test.mjs");
  const build = fileURLToPath(new URL("../pipeline/build-slice.mjs", import.meta.url));
  const { water_level_m: stated, ...without } = JSON.parse(readFileSync(PLACE_PATH, "utf8"));
  assert.ok(stated !== undefined, "the synthetic place states its water level");
  const path = join(dir, "no-water.json");
  writeFileSync(path, JSON.stringify(without));
  const run = spawnSync(process.execPath, [build, path, join(dir, "out")], { encoding: "utf8" });
  assert.notEqual(run.status, 0);
  const escaped = path.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
  assert.match(run.stderr, new RegExp(`Error: place file ${escaped}: place.water_level_m is required: the water level in metres, or "none"`, "u"), run.stderr);
  const place = syntheticPlace(dir);
  for (const ok of ["none", 0, -1.07]) validatePlace({ ...place, water_level_m: ok });
  for (const bad of [undefined, null, "None", "0", "", NaN]) assert.throws(() => validatePlace({ ...place, water_level_m: bad }), /place\.water_level_m/u, String(bad));
  assert.throws(() => validatePlace({ ...place, water_level_m: "none", sea_area: place.clip_polygon }), /place\.sea_area: a sea cell is built as the water at water_level_m, which the place says is "none"/u);
});

// A place file that is not valid JSON: the build names the file and keeps
// the parser's reason, with its position.
test("a place file that is not valid JSON: the build names the file and the parser's reason", () => {
  const dir = temporaryDir();
  markMadeUp(dir, "tests/place.test.mjs");
  const build = fileURLToPath(new URL("../pipeline/build-slice.mjs", import.meta.url));
  const path = join(dir, "broken.json");
  writeFileSync(path, readFileSync(PLACE_PATH, "utf8").replace(",", ";"));
  const run = spawnSync(process.execPath, [build, path, join(dir, "out")], { encoding: "utf8" });
  assert.notEqual(run.status, 0);
  const escaped = path.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
  assert.match(run.stderr, new RegExp(`Error: place file ${escaped}: .*JSON at position \\d+`, "u"), run.stderr);
});

// A place of several areas (docs/PLACE.md, areas): named outlines, one world;
// their union is the place's outline; grading settings of its own.
test("a place of several areas: each validated, their union the outline; a one-outline place is as before", () => {
  const dir = temporaryDir();
  const one = syntheticPlace(dir);
  const ring = one.clip_polygon;
  const shifted = (dLon) => ring.map(([lon, lat]) => [lon + dLon, lat]);
  const width = Math.max(...ring.map((p) => p[0])) - Math.min(...ring.map((p) => p[0]));
  const projection = createProjection(one.origin);
  const two = { ...one, areas: [{ name: "west", outline: ring }, { name: "far-east", outline: shifted(3 * width) }], grading: { grade_change: 0.2, max_move_m: 1.5, drivable_grade_change: 0.25, drivable_crossfall: 0.5 } };
  delete two.clip_polygon;
  validatePlace(two);
  assert.deepEqual(placeOutlines(two), [ring, shifted(3 * width)]);
  assert.deepEqual(placeOutlines(one), [ring]);
  const single = placeClip(one, projection, { round: true });
  const apart = placeClip(two, projection, { round: true });
  assert.equal(single.length, 1);
  assert.equal(apart.length, 2);
  assert.ok(Math.abs(area(apart) - 2 * area(single)) < 1e-3 * area(single));
  // Overlapping areas are one polygon, counted once.
  const overlapping = { ...two, areas: [{ name: "a", outline: ring }, { name: "b", outline: shifted(width / 2) }] };
  const union = placeClip(overlapping, projection, { round: true });
  assert.equal(union.length, 1);
  assert.ok(area(union) > area(single) * 1.4 && area(union) < area(single) * 1.6, `${area(union)} vs ${area(single)}`);
});

test("an area can select its own named terrain survey", () => {
  const { clip_polygon: outline, ...base } = syntheticPlace(temporaryDir());
  const area = { name: "east", outline };
  const check = (terrain_survey) => validatePlace({ ...base, terrain_survey: "West", areas: [
    { name: "west", outline }, { ...area, terrain_survey },
  ] });
  check("East_2021");
  assert.throws(() => check("../other"), /terrain_survey/u);
});

test("building cuteness is optional and uses the closed unit interval", () => {
  const place = syntheticPlace(temporaryDir());
  for (const n of [0, 0.55, 1]) validatePlace({ ...place, building_cuteness: n });
  for (const n of [null, "0.1", false, NaN, -0.01, 1.01]) {
    assert.throws(() => validatePlace({ ...place, building_cuteness: n }), /building_cuteness.*0.*1/u);
  }
});
