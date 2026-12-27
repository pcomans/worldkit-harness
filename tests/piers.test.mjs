// Pier coverage, support and structural geometry on a synthetic survey.
import assert from "node:assert/strict";
import test from "node:test";

import { buildingOnLand } from "../pipeline/lib/building-rules.mjs";
import { intersect } from "../pipeline/lib/booleans.mjs";
import { area, bounds, pointInMultiPolygon, rectangle } from "../pipeline/lib/geometry.mjs";
import { readAsDrawn } from "../pipeline/lib/passages.mjs";
import { pierSolids } from "../pipeline/lib/pier-decks.mjs";
import { DOCK_WIDTH_M, PIER_DECK_SHARE, landOf, pierBandM, pierTag, placePiers } from "../pipeline/lib/piers.mjs";
import { createProjection } from "../pipeline/lib/projection.mjs";
import { levelsOutlineShiftM } from "../pipeline/lib/survey-gaps.mjs";
import { ORIGIN } from "./fixtures/synthetic/place.mjs";

const WATER = -1;
const BAND = pierBandM(undefined);
const PIXEL = 0.5;
const projection = createProjection(ORIGIN);
// The outline: land x 0–100, y 0–100. The sea area: x 100–300.
const OUTLINE = rectangle(0, 0, 100, 100);
const SEA = [[[[100, 0], [300, 0], [300, 100], [100, 100]]]];
// The extract's polygon: all of it.
const EXTRACT = { polygons: rectangle(-1000, -1000, 1000, 1000) };
const box = (x0, y0, x1, y1) => [[[[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]]]];
const inBox = (x, y, [x0, y0, x1, y1]) => x >= x0 && x <= x1 && y >= y0 && y <= y1;
// A survey: `at(x, y)` metres or null (no data), read at the grid's
// vertices and at the raster's pixels; the raster x, y −500 to 500.
const survey = (at, gridM, extent = [-500, -500, 500, 500]) => ({
  surface: { vertexElevation: (i, j) => (inBox(i * gridM, j * gridM, extent) ? at(i * gridM, j * gridM) : null), extent },
  pixelsIn: (shape) => {
    const b = bounds(shape);
    const out = [];
    for (let y = (Math.floor(b.min_y / PIXEL) + 0.5) * PIXEL; y <= b.max_y; y += PIXEL) {
      for (let x = (Math.floor(b.min_x / PIXEL) + 0.5) * PIXEL; x <= b.max_x; x += PIXEL) if (pointInMultiPolygon([x, y], shape)) out.push(inBox(x, y, extent) ? at(x, y) : null);
    }
    return out;
  },
  pixelM: PIXEL,
});
const pier = (id, shape, tags = { man_made: "pier" }) => ({ source_key: `w${id}`, tags, area: shape, line: null, point: null });
const run = (features, at, { gridM = 1, outline = OUTLINE, seaArea = SEA, extract = EXTRACT, extent, surveyWater } = {}) => placePiers({
  features, outline, seaArea, survey: survey(at, gridM, extent), gridM, water: WATER, surveyWater, bandM: BAND, projection, outlineShiftM: levelsOutlineShiftM(undefined), extract,
});
const GRIDS = [0.5, 1, 2];

test("the band a pier's deck must stand above is half the coarsest level's vertical tolerance, as a place's far_levels set it; the deck must show on a majority of its pixels", () => {
  assert.equal(BAND, 0.8);
  assert.equal(pierBandM([{}, {}, {}, { vertical_tolerance_m: 3 }]), 1.5);
  assert.equal(PIER_DECK_SHARE, 0.5);
});

test("a pier's tag: man_made pier, jetty or quay, behind a lifecycle prefix too; nothing else", () => {
  assert.equal(pierTag({ man_made: "pier" }), "man_made=pier");
  assert.equal(pierTag({ man_made: "jetty" }), "man_made=jetty");
  assert.equal(pierTag({ man_made: "quay" }), "man_made=quay");
  assert.equal(pierTag({ "disused:man_made": "pier" }), "disused:man_made=pier");
  assert.equal(pierTag({ "ruins:man_made": "jetty" }), "ruins:man_made=jetty");
  assert.equal(pierTag({ man_made: "breakwater" }), null);
  assert.equal(pierTag({ man_made: "bridge" }), null);
  assert.equal(pierTag({ leisure: "slipway" }), null);
});

test("a pier over water the survey holds (its deck 3 m, the water round it) extends coverage, crossing the outline and the sea area, at every grid; its rim where the survey shows the water is counted (drawn as the water)", () => {
  const p = [90, 40, 180, 60];
  // The survey's deck stops 2.3 m short of the mapped edge past the outline
  // (the map lying off the survey); the water round it and under that rim.
  const deck = [90, 40 + 2.3, 180 - 2.3, 60 - 2.3];
  for (const gridM of GRIDS) {
    const found = run([pier(1, box(...p))], (x, y) => (x < 100 ? 3 : inBox(x, y, deck) ? 3 : WATER - 2), { gridM });
    assert.deepEqual(found.refused, [], `grid ${gridM}`);
    assert.deepEqual(found.land.map((l) => [l.key, l.tag]), [["w1", "man_made=pier"]]);
    const [held] = found.land;
    // Its pixels off the outline only (x 100–180, 80 × 20 m of 0.5 m
    // pixels); the deck's: x 100–177.7 and y 42.3–57.7.
    assert.equal(held.pixels, 160 * 40);
    assert.equal(held.water_pixels, held.pixels - 155 * 30);
    const land = landOf(OUTLINE, found.land);
    assert.ok(pointInMultiPolygon([170, 50], land), "the pier's tip is land");
    assert.ok(!pointInMultiPolygon([170, 70], land), "the water beside it is not");
    assert.ok(Math.abs(area(land) - (100 * 100 + 80 * 20)) < 1e-6, `land ${area(land)} m2`);
  }
});

test("a narrow pier (3 m) the survey holds extends coverage like a wide one, at every grid: no reach inside its edge, nothing too small to read", () => {
  for (const gridM of GRIDS) {
    const found = run([pier(2, box(110, 10, 160, 13))], (x, y) => (inBox(x, y, [110, 10, 160, 13]) ? 2.5 : WATER - 2), { gridM });
    assert.deepEqual(found.land.map((l) => l.key), ["w2"], `grid ${gridM}: ${JSON.stringify(found.refused)}`);
    assert.equal(found.land[0].water_pixels, 0);
  }
});

test("a jetty tagged the old way (man_made=jetty) and a disused pier the survey holds extend coverage", () => {
  const found = run([pier(2, box(110, 10, 130, 20), { man_made: "jetty" }), pier(3, box(150, 70, 170, 80), { "disused:man_made": "pier" })], () => 2.5);
  assert.deepEqual(found.land.map((l) => [l.key, l.tag]), [["w2", "man_made=jetty"], ["w3", "disused:man_made=pier"]]);
  assert.deepEqual(found.refused, []);
});

test("a pier over the survey's flattened water, or showing its deck on under half its pixels, is refused with why and its counts; it is not land, at every grid", () => {
  for (const gridM of GRIDS) {
    const flat = box(150, 10, 180, 30);
    const half = box(200, 10, 260, 30);
    const found = run([pier(5, flat), pier(6, half)], (x, y) => (inBox(x, y, [200, 10, 225, 30]) ? 3 : inBox(x, y, [150, 10, 180, 30]) ? WATER + 0.01 : WATER - 2), { gridM });
    assert.deepEqual(found.land, [], `grid ${gridM}`);
    const byKey = Object.fromEntries(found.refused.map((r) => [r.key, r]));
    assert.match(byKey.w5.why, /deck on 0 of the 2400 survey pixels/);
    assert.equal(byKey.w5.water_pixels, 2400);
    assert.match(byKey.w6.why, /deck on 2000 of the 4800 survey pixels/);
    assert.equal(landOf(OUTLINE, found.land), OUTLINE);
  }
});

test("a deck standing within the band of the water is not held: the band is the line", () => {
  const shape = box(110, 10, 140, 30);
  assert.equal(run([pier(7, shape)], () => WATER + BAND).refused.length, 1, "on the band");
  assert.equal(run([pier(7, shape)], () => WATER + BAND + 0.001).land.length, 1, "a millimetre above it");
});

test("one survey vertex with no data in a pier that shows its deck refuses it: the build's own survey check, named with the count and the first spot", () => {
  for (const gridM of GRIDS) {
    const found = run([pier(8, box(110, 10, 140, 30))], (x, y) => (x === 120 && y === 20 ? null : inBox(x, y, [110, 10, 140, 30]) ? 3 : WATER - 2), { gridM });
    assert.deepEqual(found.land, [], `grid ${gridM}`);
    assert.match(found.refused[0].why, /the survey has no data at 1 survey vertices of the pier and the 10 m round it \(the build's own survey check, survey-gaps\.mjs\), the first at plan 120, 20/);
    assert.equal(found.refused[0].survey_gaps, 1);
  }
});

test("no data in the water round a pier, within the build's survey margin, refuses it too: the build would refuse the land there", () => {
  const found = run([pier(9, box(110, 10, 140, 30))], (x, y) => (inBox(x, y, [110, 10, 140, 30]) ? 3 : x > 145 && x < 148 ? null : WATER - 2));
  assert.deepEqual(found.land, []);
  assert.match(found.refused[0].why, /no data at \d+ survey vertices of the pier and the 10 m round it/);
});

test("a pier reaching past the fetched raster is refused in its own words: outside the fetched terrain", () => {
  const found = run([pier(10, box(110, 10, 160, 30))], (x, y) => (inBox(x, y, [110, 10, 160, 30]) ? 3 : WATER - 2), { extent: [-500, -500, 150, 500] });
  assert.deepEqual(found.land, []);
  assert.match(found.refused[0].why, /^outside the fetched terrain: the pier and the 10 m round it reach past the raster's edge/);
});

test("a pier past the outline must lie in the map extract: past its polygon, or with no record of it, it is refused, named; one inside the outline needs no record", () => {
  const deck = (x, y) => (inBox(x, y, [110, 10, 160, 30]) ? 3 : x < 100 ? 3 : WATER - 2);
  const past = run([pier(11, box(110, 10, 160, 30))], deck, { extract: { polygons: rectangle(-1000, -1000, 150, 1000) } });
  assert.deepEqual(past.land, []);
  assert.match(past.refused[0].why, /runs past the map extract's edge \(200 m² of it outside/);
  const none = run([pier(11, box(110, 10, 160, 30))], deck, { extract: { missing: "/x/data/clip.geojson" } });
  assert.match(none.refused[0].why, /^no record of what the map extract was cut to \(\/x\/data\/clip\.geojson\)/);
  const bad = run([pier(11, box(110, 10, 160, 30))], deck, { extract: { error: "the record is not the extract's" } });
  assert.equal(bad.refused[0].why, "the record is not the extract's");
  const inside = run([pier(12, box(20, 20, 40, 30))], () => 3, { extract: { missing: "/x/data/clip.geojson" } });
  assert.deepEqual([inside.land, inside.refused, inside.inside_outline.map((i) => i.key)], [[], [], ["w12"]]);
});

const linePier = (id, line, tags = {}) => ({ source_key: `w${id}`, tags: { man_made: "pier", ...tags }, line, area: null, point: null });

test("piers mapped as lines are docks: a float over water, a deck where the survey shows one, no land and no overlap", () => {
  const spine = linePier(1, [[150, 50], [250, 50]]), finger = linePier(2, [[200, 50], [200, 80]], { width: "1" });
  const { decks, land, refused } = run([finger, spine], () => WATER);
  assert.deepEqual([land, refused], [[], []]);
  assert.deepEqual(decks.map((d) => [d.key, d.floating, Math.round((d.top - WATER) * 100) / 100]), [["w1", true, 0.6], ["w2", true, 0.6]]);
  assert.ok(Math.abs(area(decks[0].area) - 100 * DOCK_WIDTH_M) < 5);
  assert.ok(Math.abs(area(decks[1].area) - 29) < 1, "less what the first one covers");
  assert.equal(area(intersect(decks[0].area, decks[1].area)), 0);
  // Bends and crossings at angles leave corners finer than a millimetre: every dock is still a closed solid.
  const bent = Array.from({ length: 40 }, (_, k) => linePier(10 + k, [[150, 40], [170 + k / 7, 45.0003 + k / 11], [171 + k / 7, 45.001 + k / 11], [200, 60 + k / 3]]));
  for (const dock of bent) {
    const marina = run([linePier(1, [[160, 20], [161.3, 80]]), dock], () => WATER);
    assert.ok(marina.decks.length === 2 && marina.decks.every((d) => pierSolids(d).length), JSON.stringify(marina.refused));
  }
  const shore = run([linePier(3, [[150, 50], [250, 50]])], (x) => (x < 170 ? 2 : WATER)).decks[0];
  assert.ok(shore.floating && shore.box.min_x > 168 && shore.box.min_x < 171, "a float ends where the shore begins");
  const pond = run([linePier(4, [[5, 50], [180, 50]])], (x) => (x >= 10 && x < 90 ? 4 : WATER)).decks[0];
  assert.ok(pond.box.min_x > 88 && pond.box.max_x > 179, "land between two waters is left as it is");
  const ashore = run([linePier(5, [[20, 50], [180, 50]])], (x) => (x < 90 ? 6 : 2)).decks[0];
  assert.ok(ashore.top === 2 && ashore.box.min_x >= 99.9, "a deck starts at the land's outline, at its own height");
  const low = run([spine], () => WATER + 0.2, { surveyWater: WATER - 1 }).decks[0];
  assert.ok(low.floating && low.top > WATER + 0.59, "a float on the survey's lower water floats on the water drawn");
  const [high] = run([spine], () => 3).decks;
  assert.deepEqual([high.floating, high.top], [false, 3]);
});

test("a line pier that does not float and shows no deck, or lies on the land, is not drawn and says why; a bridge's is the bridge's", () => {
  assert.match(run([linePier(1, [[150, 50], [250, 50]], { floating: "no" })], () => WATER).refused[0].why, /does not float/u);
  assert.match(run([linePier(1, [[10, 50], [80, 50]])], () => 3).refused[0].why, /inside the outline/u);
  assert.match(run([linePier(1, [[250, 50], [600, 50]])], () => WATER).refused[0].why, /no data/u);
  const bridge = (tags) => run([linePier(1, [[150, 50], [250, 50]], { bridge: "yes", ...tags })], () => WATER);
  assert.deepEqual([bridge({ highway: "footway" }).decks.length, bridge({}).decks.length], [0, 1], "the deck planner draws only ways with a highway");
});

test("a pier mapped as a point, a quay as a line, or one with no pixel of the survey in it, is refused, saying so", () => {
  const line = { source_key: "w8", tags: { man_made: "quay" }, line: [[110, 50], [200, 50]], area: null, point: null };
  const point = { source_key: "n9", tags: { man_made: "pier" }, point: [150, 50], line: null, area: null };
  // 0.2 m square, between the pixels' middles.
  const found = run([line, point, pier(10, box(220.05, 50.05, 220.2, 50.2))], () => 3);
  assert.deepEqual(found.land, []);
  const why = Object.fromEntries(found.refused.map((r) => [r.key, r.why]));
  assert.match(why.w8, /line/);
  assert.match(why.n9, /point/);
  assert.match(why.w10, /no pixel of the survey lies in it/);
});

test("a pier sharing a side with the outline, off the sea area, is the place's and extends coverage as one polygon; one meeting the land at a point only is refused, the land not pinched", () => {
  const outline = rectangle(0, 0, 100, 100);
  const flat = (features) => run(features, () => 3, { outline, seaArea: null });
  // Along the outline's east side, y 40–60.
  const side = flat([pier(30, box(100, 40, 160, 60))]);
  assert.deepEqual(side.land.map((l) => l.key), ["w30"]);
  assert.equal(landOf(outline, side.land).length, 1);
  // Its corner on the outline's corner (100, 100) only.
  const corner = flat([pier(31, box(100, 100, 160, 130))]);
  assert.deepEqual(corner.land, []);
  assert.equal(corner.refused[0].key, "w31");
  assert.match(corner.refused[0].why, /at a point only/);
  assert.deepEqual(corner.refused[0].at, [100, 100]);
});

test("a pier meeting neither the outline nor the sea area is not the place's: neither land nor listed", () => {
  const found = run([pier(11, box(400, 10, 420, 20)), { source_key: "w12", tags: { man_made: "pier" }, line: [[400, 50], [450, 50]], area: null, point: null }], () => 3);
  assert.deepEqual(found, { decks: [], land: [], refused: [], inside_outline: [] });
});

test("interior inventory preserves the pixel counts independently of deck planning", () => {
  const water = run([pier(13, box(20, 20, 40, 30))], () => WATER);
  assert.deepEqual([water.land, water.refused], [[], []]);
  assert.deepEqual(water.inside_outline, [{ key: "w13", tag: "man_made=pier", pixels: 800, water_pixels: 800 }]);
  const deck = run([pier(13, box(20, 20, 40, 30))], () => 3);
  assert.deepEqual(deck.inside_outline, [{ key: "w13", tag: "man_made=pier", pixels: 800, water_pixels: 0 }]);
});

test("only a pier's pixels off the outline are read: a floating pier with half its mapped area on the land is refused, its land half not counted as deck", () => {
  for (const gridM of GRIDS) {
    // x 50–150: x 50–100 on the land (3 m), x 100–150 the survey's water.
    const found = run([pier(14, box(50, 10, 150, 30))], (x) => (x < 100 ? 3 : WATER - 2), { gridM });
    assert.deepEqual(found.land, [], `grid ${gridM}`);
    assert.match(found.refused[0].why, /deck on 0 of the 4000 survey pixels in it off the outline/);
    assert.deepEqual([found.refused[0].pixels, found.refused[0].water_pixels], [4000, 4000]);
  }
});

// The one rule for which buildings are the place's, as both programs read it.
test("a building whose centroid stands on a held pier, off the outline, is the place's: both readers keep it; on land without the pier, both drop it", () => {
  const found = run([pier(1, box(90, 40, 180, 60))], () => 3);
  const land = landOf(OUTLINE, found.land);
  // The building: x 130–170 on the pier, centroid (150, 50), off the outline.
  const footprint = box(130, 42, 170, 58);
  assert.equal(buildingOnLand(footprint, land), true);
  assert.equal(buildingOnLand(footprint, OUTLINE), false);
  const building = { source_key: "w20", tags: { building: "yes" }, area: footprint, line: null, point: null };
  assert.deepEqual(readAsDrawn([building], land).buildings.map((b) => b.feature.source_key), ["w20"]);
  assert.deepEqual(readAsDrawn([building], OUTLINE).buildings, []);
});

test("fixed and floating decks inside the outline share the same structural path", () => {
  const fixed = pier(101, box(10, 10, 50, 20));
  const floating = pier(102, box(10, 30, 50, 40), { man_made: "pier", floating: "yes" });
  const result = run([floating, fixed], (x, y) => y > 25 || x < 15 ? WATER : 3);
  assert.deepEqual(result.decks.map(({key, floating, top}) => [key, floating, top]),
    [["w101", false, 3], ["w102", true, WATER + 0.6]]);
});

test("a deck with a berth cutout stays closed, leaves the berth unsupported and clips across a seam", async () => {
  const { pierDeck, pierSolids, pierUnder, pierContact } = await import("../pipeline/lib/pier-decks.mjs");
  const { clipSolidToRect } = await import("../pipeline/lib/decks.mjs");
  const { signedVolume } = await import("../pipeline/lib/solid-checks.mjs");
  const shape = [[box(0, 0, 20, 10)[0][0], box(7, 3, 13, 7)[0][0].toReversed()]];
  const d = pierDeck("w1", shape, [3, 3, 3, 30, WATER], WATER, BAND, {});
  const [solid] = pierSolids(d);
  assert.ok(Math.abs(signedVolume({positions:solid.positions, triangles:solid.groups.flatMap(g => g.triangles)}) - 176 * d.thickness) < 1e-6);
  assert.equal(pierUnder(box(1, 1, 4, 4), [d]), d);
  assert.equal(pierUnder(box(6, 1, 14, 9), [d]), null);
  // An overhanging piece can touch its host deck even if its own center is outside.
  assert.equal(pierContact(box(-4, 1, 2, 4), d), true);
  assert.equal(pierContact(box(8, 4, 12, 6), d), false);
  const edge = (x) => clipSolidToRect(solid, [x, 0, x+10000, 10000]).positions.filter(p => p[0] === 10);
  assert.ok(edge(0).length > 0);
  assert.deepEqual(new Set(edge(0).map(String)), new Set(edge(10000).map(String)));
});

test("survey detection stays fixed when the sea and floating dock rise", async () => {
  const { writeSeaPlace } = await import("./fixtures/sea-place.mjs");
  const { temporaryDir } = await import("./helpers.mjs");
  const { loadPlace, validatePlace } = await import("../pipeline/lib/place.mjs");
  const wet = { water_level_m: 1, survey_water_level_m: WATER };
  const place = loadPlace(writeSeaPlace(temporaryDir(), { fields: wet }));
  validatePlace(place, {files:false});
  for (const value of [null, "none", "0"]) {
    assert.throws(() => validatePlace({...place, survey_water_level_m:value}, {files:false}), /survey_water_level_m/);
  }
  const { decks } = placePiers({ features: [pier(1, box(10,10,20,20)), pier(2, box(40,10,50,20), { man_made:"pier", floating:"yes" })],
    outline: OUTLINE, survey: survey(() => 1.5, 1), gridM: 1, water: 1, surveyWater: WATER, bandM: BAND, projection });
  assert.deepEqual(decks.map(d => d.top), [1.5, 1.6]);
});

test("a footbridge meets both landings over water in either direction", async () => {
  const { pierDeck } = await import("../pipeline/lib/pier-decks.mjs");
  const { planDecks, deckMesh, decksAcrossWays } = await import("../pipeline/lib/decks.mjs");
  const piers = [pierDeck("w1", rectangle(-10,-5,0,5), [3], 1, BAND, {}),
    pierDeck("w2", rectangle(30,-5,40,5), [], 1, BAND, {floating:"yes"})];
  const span = (line, options={}) => planDecks({ decks: [{ feature: { tags: {highway:"footway",bridge:"yes"}, line, source_key:"w3" },
    key:"w3", reason:"bridge", road_class:"pedestrian", width_m:2, drawn:true }], inPlace:()=>true, groundAt:()=>-1,
    surveyAt:()=>-1, roadAt:new Map([["0,0",["w4"]],["30,0",["w5"]]]), piers, water:1, ...options }).decks[0];
  for (const line of [[[0,0],[30,0]], [[30,0],[0,0]]]) {
    const plan = span(line);
    for (const st of plan.stations) assert.ok(Math.abs((st.draw_z ?? st.z) - (3 - st.p[0]*1.4/30)) < 0.001);
    assert.ok(Math.abs(Math.min(...deckMesh(plan).positions.map(p => p[1])) - 1.38) < 0.001);
    assert.equal(plan.lists.gangway.landings.length, 2);
  }
  const conflict = span([[0,0],[30,0]], { under: new Map([["w3", [{key:"w6",s:25,ground_m:1.8,clearance_m:2.5}]]]) });
  assert.deepEqual([conflict.stations[0].z, conflict.stations.at(-1).z], [3, 1.6]);
  assert.equal(decksAcrossWays([conflict], {groundAt:()=>1.8}).length, 1);
  assert.equal(conflict.status, "not_drawn");
  const shore = span([[0,0],[30,0]], { piers:piers.slice(1),groundAt:([x])=>x===0?3.4:-1 });
  assert.equal(shore.stations[0].draw_z,3.4);
  assert.equal(span([[0,0],[30,0]], {piers:piers.slice(1)}).status,"not_drawn");
});
