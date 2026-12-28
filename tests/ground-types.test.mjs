// What the ground of a mapped area is drawn as, from its tags (pipeline/lib/classify.mjs, AREA_RULES).
// Areas of a made-up place.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { AREA_MATERIALS, classify } from "../pipeline/lib/classify.mjs";

const SQUARE = [[[[0, 0], [10, 0], [10, 10], [0, 10], [0, 0]]]];
const ground = (tags) => classify({ source_key: "w1", tags, point: null, line: null, area: SQUARE })?.material;

test("a play surface is what the map says it is made of, whatever is played on it", () => {
  assert.equal(ground({ leisure: "pitch", sport: "soccer", surface: "artificial_turf" }), "area_turf");
  assert.equal(ground({ leisure: "pitch", sport: "soccer", surface: "asphalt" }), "area_paved");
  assert.equal(ground({ leisure: "pitch", sport: "tennis", surface: "asphalt" }), "area_court", "painted for its game");
  assert.equal(ground({ leisure: "pitch", sport: "skateboard", surface: "concrete" }), "area_paved");
  assert.equal(ground({ leisure: "pitch", sport: "tennis", surface: "clay" }), "area_earth");
  assert.equal(ground({ leisure: "pitch", sport: "tennis", surface: "grass" }), "area_leisure");
  assert.equal(ground({ leisure: "playground", surface: "sand" }), "area_sand");
  assert.equal(ground({ leisure: "track", surface: "dirt" }), "area_earth");
  assert.equal(ground({ leisure: "pitch", sport: "baseball", surface: "dirt;grass" }), "area_leisure", "a field of grass with a dirt infield");
});

test("where the map does not say, a court game is played on a court, a run on a track, and a field is grass", () => {
  for (const sport of ["tennis", "basketball", "basketball;tennis"]) assert.equal(ground({ leisure: "pitch", sport }), "area_court", sport);
  for (const sport of ["soccer", "baseball", "basketball;soccer", undefined]) assert.equal(ground({ leisure: "pitch", sport }), "area_leisure", `${sport}`);
  assert.equal(ground({ leisure: "track", sport: "running" }), "area_rubber");
  assert.equal(ground({ leisure: "track", sport: "horse_racing" }), "area_earth");
  assert.equal(ground({ leisure: "playground" }), "area_rubber");
  assert.equal(ground({ leisure: "dog_park" }), "area_leisure");
  assert.equal(ground({ leisure: "pitch", surface: "a_new_word", sport: "tennis" }), "area_court", "an unknown surface says nothing");
});

test("a track drawn as one loop holds a field of grass; one with a hole in it, or said to be an area, is all track", () => {
  const loop = (tags, line = SQUARE[0][0]) => classify({ source_key: "w1", tags, point: null, line, area: SQUARE })?.material;
  assert.equal(loop({ leisure: "track", sport: "running", surface: "tartan" }), "area_leisure");
  for (const sport of ["athletics", "horse_racing", "cycling"]) assert.equal(loop({ leisure: "track", sport }), "area_leisure", sport);
  assert.equal(loop({ leisure: "track" }), "area_leisure");
  assert.equal(loop({ leisure: "track", sport: "running", area: "yes" }), "area_rubber");
  assert.equal(loop({ leisure: "track", sport: "running" }, null), "area_rubber", "a multipolygon");
  assert.equal(loop({ leisure: "track", sport: "roller_skating", surface: "asphalt" }), "area_paved", "a rink");
});

test("a golf course is grass, kept even where the ball is played", () => {
  assert.equal(ground({ leisure: "golf_course" }), "area_grass");
  assert.equal(ground({ golf: "rough" }), "area_grass");
  for (const golf of ["green", "tee", "fairway"]) assert.equal(ground({ golf }), "area_turf", golf);
  assert.equal(ground({ golf: "bunker", natural: "sand" }), "area_sand");
  assert.equal(ground({ golf: "bunker" }), "area_sand");
  assert.equal(ground({ golf: "hole" }), undefined);
});

test("wild ground, working land and yards are not lawns", () => {
  for (const [tags, material] of [
    [{ natural: "scrub" }, "area_scrub"], [{ natural: "heath" }, "area_scrub"], [{ natural: "grassland" }, "area_grassland"],
    [{ natural: "bare_rock" }, "area_rock"], [{ natural: "scree" }, "area_rock"], [{ man_made: "breakwater" }, "area_rock"],
    [{ natural: "shingle" }, "area_sand"], [{ natural: "wetland" }, "area_wetland"],
    [{ landuse: "construction" }, "area_bare"], [{ landuse: "railway" }, "area_bare"],
    [{ landuse: "industrial" }, "area_yard"], [{ landuse: "retail" }, "area_yard"], [{ amenity: "school" }, "area_yard"],
    [{ man_made: "reservoir_covered" }, "area_yard"], [{ man_made: "reservoir_covered", landuse: "reservoir" }, "area_yard"],
    [{ natural: "wetland", wetland: "tidalflat" }, "area_earth"], [{ natural: "wetland", wetland: "swamp" }, "area_wood"],
    [{ leisure: "nature_reserve", natural: "heath" }, "area_scrub"],
    [{ landuse: "residential" }, "area_landuse"], [{ landuse: "grass" }, "area_grass"], [{ natural: "wood" }, "area_wood"],
  ]) assert.equal(ground(tags), material, JSON.stringify(tags));
});

// A reservoir under a roof or a deck: what is seen and walked on is the
// cover, not the water below it.
test("water the map says is covered is the ground on top of it", () => {
  for (const water of [{ natural: "water", water: "reservoir" }, { natural: "water" }, { water: "pond" }, { landuse: "reservoir" }]) {
    assert.equal(ground({ ...water, covered: "yes" }), "area_yard", JSON.stringify(water));
    for (const open of [{}, { covered: "no" }, { covered: "roof" }]) assert.equal(ground({ ...water, ...open }), "area_water", JSON.stringify({ ...water, ...open }));
  }
  assert.equal(ground({ natural: "water", water: "basin", covered: "yes" }), "area_basin");
  assert.equal(ground({ amenity: "parking", covered: "yes" }), "area_paved");
});

test("every ground the rules name has its material", () => {
  const { materials } = JSON.parse(readFileSync(new URL("../assets/materials.json", import.meta.url), "utf8"));
  for (const name of ["area_court", "area_water"]) assert.ok(AREA_MATERIALS.includes(name), name);
  assert.deepEqual(AREA_MATERIALS.filter((name) => !materials[name]), []);
});
