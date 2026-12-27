// The sea area's cells (docs/PLACE.md, sea_area; pipeline/lib/sea-area.mjs),
// classified from the map alone, on the synthetic places of
// tests/fixtures/sea-place.mjs read through osmium as the build reads them:
// which cells are water only by the coastline (land on its left), which
// hold shore or land, and which water cells hold a mapped object and are
// refused, counted and listed by kind. The build's own use of it, and the
// sea cells as built, are tests/sea-cells.test.mjs.

import assert from "node:assert/strict";
import { join } from "node:path";
import test from "node:test";

import { readOsmFeatures } from "../pipeline/lib/osm.mjs";
import { loadPlace } from "../pipeline/lib/place.mjs";
import { placeGridCells } from "../pipeline/lib/place-cells.mjs";
import { cellBounds } from "../pipeline/lib/quad-grid.mjs";
import { createProjection } from "../pipeline/lib/projection.mjs";
import { nonPhysicalKey, seaAreaCells } from "../pipeline/lib/sea-area.mjs";
import { clipGeoJson } from "../tools/lib/fetch-plan.mjs";
import { CELLS, LINE_X, OPEN, writeSeaPlace } from "./fixtures/sea-place.mjs";
import { ORIGIN } from "./fixtures/sea-place.mjs";
import { temporaryDir } from "./helpers.mjs";

const projection = createProjection(ORIGIN);
const toPlan = (ring) => ring.map((p) => projection.toPlan(p));
// A cell's rectangle in plan metres (its corners projected).
const rectOf = (code) => {
  const { west, south, east, north } = cellBounds(code);
  return [...projection.toPlan([west, south]), ...projection.toPlan([east, north])];
};
// What the build hands the classifier: the cells, the map, and where the
// extract holds the whole map (its record's polygon, in plan).
function classify(dir, options, codes) {
  const place = loadPlace(writeSeaPlace(dir, options));
  const features = readOsmFeatures(place.osm, projection);
  const reach = clipGeoJson(place).features[0].geometry;
  const rings = reach.type === "Polygon" ? [reach.coordinates] : reach.coordinates;
  return seaAreaCells({ cells: codes.map((code) => ({ code, rect: rectOf(code) })), features, reach: rings.map((polygon) => polygon.map(toPlan)), within: () => true });
}
const at = (list) => list.map((k) => OPEN.cells[k]);

test("a key describes nothing physical when its first or last part is a name, a reference, an identifier, a source, a wiki link, an operator, a note or an address, in any case; never a seamark's", () => {
  for (const key of ["name", "name:es", "alt_name", "official_name", "ref", "ref:nrhp", "nat_ref", "gnis:feature_id", "id", "source", "source:geometry", "wikidata", "wikipedia", "wikimedia_commons", "subject:wikidata", "operator", "note", "note:en", "fixme", "FIXME", "NOTE", "addr:street", "description"]) {
    assert.equal(nonPhysicalKey(key), true, key);
  }
  for (const key of ["natural", "water", "salt", "depth", "seamark:type", "seamark:name", "seamark:light:colour", "man_made", "bridge", "material", "tower:type", "area", "layer", "highway", "names_of_things_built"]) {
    assert.equal(nonPhysicalKey(key), false, key);
  }
});

test("the open row: water two blocks from the land and an island's neighbours are sea; the island's cell and the mainland's shore are shore, the cell past it land; water with only non-physical keys besides is sea; a bridge's and a buoy's cells are sea, the objects listed with their kind; water of an unknown physical key is refused", () => {
  const found = classify(join(temporaryDir(), "open"), { layout: "open" }, OPEN.cells.slice(1));
  assert.deepEqual(found.sea, at(OPEN.sea).sort());
  assert.deepEqual(found.shore, at(OPEN.shore).sort());
  assert.deepEqual(found.land, at(OPEN.land).sort());
  assert.deepEqual(found.undecided, []);
  assert.deepEqual(found.refused.map((r) => r.code), at(OPEN.refused).sort());
  assert.deepEqual(found.refused.map((r) => r.features.map((f) => `${f.key} ${f.kind}`)), [["w41 landuse=industrial + natural=water"]]);
  assert.deepEqual(found.standing.map((s) => s.code), at(OPEN.standing).sort());
  const kinds = Object.fromEntries(found.standing.map((s) => [s.code, s.features.map((f) => `${f.key} ${f.kind}`)]));
  assert.deepEqual(kinds[OPEN.cells[8]], ["w42 bridge=yes + highway=primary"]);
  assert.deepEqual(kinds[OPEN.cells[9]], ["w42 bridge=yes + highway=primary"]);
  assert.deepEqual(kinds[OPEN.cells[10]], ["n9200 seamark:type=buoy_lateral"]);
  // Every key not known to be water or non-physical is listed with it
  // (layer is a power line's known key, the name non-physical).
  assert.deepEqual(found.standing.find((s) => s.code === OPEN.cells[8]).features[0].keys, ["bridge=yes", "highway=primary"]);
});

// Mapped in E, the "beside" layout's only cell in the sea area (x 213–426,
// y 0–278), each listed with the keys that are not known to describe water
// or nothing physical, and its role (sea-area.mjs ROLES): what may STAND in
// the sea (a bridge and what is on it, a tunnel or tube, a breakwater or
// groyne, a seamark, buoy or lighthouse: the cell is sea, the object
// listed); what REFUSES the cell (a pier or quay, water also mapped
// as something else, water with a hole in it); and LAND evidence, everything
// else physical (an islet, rock, a wetland, a land use, a building, a road
// or path not on a bridge or in a tunnel, a power tower): the cell is
// undecided. A boundary of any kind is a line on the map: nothing listed.
const square = (x, y, s) => [[x, y], [x + s, y], [x + s, y + s], [x, y + s], [x, y]];
const LAND = {
  building: { ways: [{ id: 7, points: square(300, 100, 10), tags: { building: "yes" } }], why: "building=yes", role: "land" },
  barrier: { ways: [{ id: 8, points: [[190, 200], [LINE_X + 10, 200]], tags: { barrier: "wall" } }], why: "barrier=wall", role: "land" },
  road: { ways: [{ id: 9, points: [[150, 230], [250, 230]], tags: { highway: "residential" } }], why: "highway=residential", role: "land" },
  bridge: { ways: [{ id: 10, points: [[150, 230], [420, 230]], tags: { highway: "primary", bridge: "yes", layer: "1" } }], why: "bridge=yes, highway=primary", role: "stands" },
  bridge_support: { nodes: [{ id: 9010, point: [330, 150], tags: { "bridge:support": "pier" } }], why: "bridge:support=pier", role: "stands" },
  tunnel: { ways: [{ id: 25, points: [[150, 250], [420, 250]], tags: { highway: "primary", tunnel: "yes", layer: "-1" } }], why: "highway=primary, tunnel=yes", role: "stands" },
  steps: { ways: [{ id: 11, points: [[300, 50], [305, 50]], tags: { highway: "steps" } }], why: "highway=steps", role: "land" },
  landuse: { ways: [{ id: 12, points: square(330, 150, 20), tags: { landuse: "grass" } }], why: "landuse=grass", role: "land" },
  island: { ways: [{ id: 14, points: square(330, 150, 20), tags: { place: "islet" } }], why: "place=islet", role: "land" },
  island_water: { ways: [{ id: 29, points: square(330, 150, 20), tags: { place: "islet", natural: "water" } }], why: "place=islet", role: "refuses" },
  islet_node: { nodes: [{ id: 9001, point: [330, 150], tags: { place: "islet", name: "a rock" } }], why: "place=islet", role: "land" },
  rock_node: { nodes: [{ id: 9002, point: [330, 150], tags: { natural: "rock" } }], why: "natural=rock", role: "land" },
  beach: { ways: [{ id: 44, points: square(330, 150, 20), tags: { natural: "beach" } }], why: "natural=beach", role: "land" },
  lighthouse_node: { nodes: [{ id: 9003, point: [330, 150], tags: { man_made: "lighthouse", "seamark:type": "light_major" } }], why: "man_made=lighthouse, seamark:type=light_major", role: "stands" },
  seamark_rock: { nodes: [{ id: 9004, point: [330, 150], tags: { "seamark:type": "rock", "seamark:rock:water_level": "awash" } }], why: "seamark:rock:water_level=awash, seamark:type=rock", role: "stands" },
  seamark_buoy: { nodes: [{ id: 9005, point: [350, 60], tags: { "seamark:type": "buoy_lateral" } }], why: "seamark:type=buoy_lateral", role: "stands" },
  seamark_bare: { nodes: [{ id: 9006, point: [350, 60], tags: { seamark: "yes" } }], why: "seamark=yes", role: "stands" },
  // A seamark's name alone still marks something in the water.
  seamark_named: { nodes: [{ id: 9011, point: [350, 60], tags: { "seamark:name": "a rock" } }], why: "seamark:name=a rock", role: "stands" },
  power_tower: { nodes: [{ id: 9007, point: [350, 60], tags: { power: "tower" } }], why: "power=tower", role: "land" },
  bare_rock: { ways: [{ id: 15, points: square(330, 150, 20), tags: { natural: "bare_rock" } }], why: "natural=bare_rock", role: "land" },
  wetland: { ways: [{ id: 16, points: square(330, 150, 20), tags: { natural: "wetland" } }], why: "natural=wetland", role: "land" },
  pier: { ways: [{ id: 17, points: [[300, 60], [340, 60]], tags: { man_made: "pier" } }], why: "man_made=pier", role: "stands" },
  pier_edge: { ways: [{ id: 30, points: [[205, 60], [LINE_X + 3, 60]], tags: { man_made: "pier" } }], why: "man_made=pier", role: "stands" },
  jetty: { ways: [{ id: 45, points: [[300, 60], [340, 60]], tags: { man_made: "jetty" } }], why: "man_made=jetty", role: "stands" },
  quay: { ways: [{ id: 46, points: [[300, 60], [340, 60]], tags: { man_made: "quay" } }], why: "man_made=quay", role: "refuses" },
  ruined_pier: { ways: [{ id: 47, points: [[300, 60], [340, 60]], tags: { "ruins:man_made": "pier" } }], why: "ruins:man_made=pier", role: "refuses" },
  disused_pier: { ways: [{ id: 48, points: [[300, 60], [340, 60]], tags: { "disused:man_made": "pier" } }], why: "disused:man_made=pier", role: "refuses" },
  // Its kind is its main feature key's tag only (the material is listed, not the kind).
  breakwater: { ways: [{ id: 18, points: [[250, 30], [400, 30]], tags: { man_made: "breakwater", material: "rock" } }], why: "man_made=breakwater, material=rock", kind: "man_made=breakwater", role: "stands" },
  groyne: { ways: [{ id: 19, points: [[250, 30], [300, 30]], tags: { man_made: "groyne" } }], why: "man_made=groyne", role: "stands" },
  road_boundary: { ways: [{ id: 31, points: [[150, 230], [420, 230]], tags: { highway: "residential", boundary: "administrative", admin_level: "8" } }], why: "highway=residential", role: "land" },
  ferry_road: { ways: [{ id: 32, points: [[150, 230], [420, 230]], tags: { route: "ferry", highway: "service" } }], why: "highway=service", role: "land" },
  // A ferry route carrying a key of a main key's family or of the ground's own.
  ferry_part: { ways: [{ id: 49, points: [[150, 230], [420, 230]], tags: { route: "ferry", "building:part": "yes", embankment: "yes" } }], why: "building:part=yes, embankment=yes", role: "land" },
  building_tunnel: { ways: [{ id: 33, points: square(300, 100, 10), tags: { building: "yes", tunnel: "yes" } }], why: "building=yes, tunnel=yes", role: "stands" },
  passage: { ways: [{ id: 34, points: [[300, 60], [340, 60]], tags: { highway: "footway", tunnel: "building_passage" } }], why: "highway=footway, tunnel=building_passage", role: "land" },
  water_building: { ways: [{ id: 35, points: square(300, 100, 20), tags: { building: "yes", water: "pond" } }], why: "building=yes", role: "refuses" },
  water_hole: {
    ways: [{ id: 37, points: [[205, -10], [440, -10], [440, 290], [205, 290], [205, -10]], tags: {} }, { id: 38, points: square(320, 120, 30), tags: {} }],
    relations: [{ id: 380, members: [["way", 37, "outer"], ["way", 38, "inner"]], tags: { type: "multipolygon", natural: "water" } }],
    key: "r380", why: "a hole in it inside the cell", role: "refuses",
  },
};
test("anything mapped in a water cell that is not known to be water or to describe nothing physical is listed with its keys not known and its role: standing in a sea cell, refusing it, or land evidence making it undecided", () => {
  const dir = temporaryDir();
  for (const [name, { why, key, kind, role, ...options }] of Object.entries(LAND)) {
    const found = classify(join(dir, name), { layout: "beside", ...options }, [CELLS.E]);
    const source = key ?? (options.ways ? `w${options.ways[0].id}` : `n${options.nodes[0].id}`);
    const got = found.sea.length ? "sea" : found.refused.length ? "refused" : found.undecided.length ? "undecided" : "other";
    assert.equal(got, { stands: "sea", refuses: "refused", land: "undecided" }[role], `${name}: ${JSON.stringify(found)}`);
    const list = { stands: found.standing, refuses: found.refused, land: found.undecided }[role];
    const listed = list[0].features.find((f) => f.key === source);
    assert.ok(listed, `${name}: ${JSON.stringify(list[0])}`);
    assert.equal(listed.keys?.join(", ") ?? listed.why, why, name);
    assert.equal(listed.role, role, name);
    if (role === "land") assert.match(found.undecided[0].why, new RegExp(`^land evidence in a water cell: ${source} \\(`, "u"), name);
    if (kind) assert.equal(listed.kind, kind, name);
  }
});

// A map import's own numbers, how salt or deep the water is: the water's own.
test("a water body is water whatever else it says of itself; a tag naming another thing refuses the cell", () => {
  const tags = { natural: "bay", "import:OBJECTID": "12", "import:SHAPE_AREA": "3.5", ele: "0", salt: "yes", tidal: "yes", depth: "5" };
  const run = (extra) => classify(temporaryDir(), { layout: "beside", ways: [{ id: 43, points: square(300, 100, 60), tags: { ...tags, ...extra } }] }, [CELLS.E]);
  assert.deepEqual(run({}).sea, [CELLS.E]);
  assert.equal(run({ "disused:man_made": "pier" }).refused.length, 1);
  assert.deepEqual(run({ embankment: "yes" }).refused[0].features[0].keys, ["embankment=yes"]);
});

// Labels and lines on the map, nothing built: a boundary of any kind, a
// place's label that is no island, an address, notes in upper case.
test("a boundary of any kind, a region's label, an address and an upper-case FIXME in a water cell leave it sea with nothing listed", () => {
  const found = classify(temporaryDir(), { layout: "beside", ways: [
    { id: 50, points: square(300, 100, 60), tags: { boundary: "national_park" } },
    { id: 51, points: [[300, 0], [300, 270]], tags: { boundary: "political", area: "yes" } },
    { id: 52, points: square(330, 150, 20), tags: { natural: "water", FIXME: "check", NOTE: "x", "addr:state": "XX" } },
  ], nodes: [{ id: 9300, point: [350, 80], tags: { place: "region", name: "a region" } }] }, [CELLS.E]);
  assert.deepEqual([found.sea, found.standing, found.refused, found.undecided], [[CELLS.E], [], [], []]);
});

// What a boundary says of itself (an import's mark, who may enter, who owns
// it) is the boundary's, not the ground's; a nature reserve is a boundary too,
// with boundary=protected_area or alone. What is mapped with it is not.
test("a boundary or a nature reserve leaves a water cell sea whatever it says of itself, never what else it is", () => {
  const limit = { boundary: "administrative", "import:reviewed": "no", border_type: "city", website: "https://example.invalid/" };
  const reserve = { leisure: "nature_reserve", access: "yes", opening_hours: "24/7", protect_class: "4", ownership: "public" };
  const run = (tags) => classify(temporaryDir(), { layout: "beside", ways: [{ id: 53, points: square(300, 100, 60), tags }] }, [CELLS.E]);
  for (const tags of [limit, reserve, { ...reserve, boundary: "protected_area" }]) assert.deepEqual([run(tags).sea, run(tags).undecided], [[CELLS.E], []]);
  for (const more of [{ natural: "wetland" }, { landuse: "grass" }, { embankment: "yes" }, { leisure: "park" }, { landcover: "trees" }, { surface: "sand" }]) assert.equal(run({ ...reserve, boundary: "protected_area", ...more }).undecided.length, 1, JSON.stringify(more));
  assert.equal(run({ boundary: "marker", marker: "stone" }).undecided.length, 1);
});

test("a river's, a tidal channel's, a fairway's or a flow line in a water cell is water; a stream or a dam is not", () => {
  const run = (waterway) => classify(temporaryDir(), { layout: "beside", ways: [{ id: 54, points: [[300, 0], [300, 270]], tags: { waterway, tidal: "yes", canoe: "discouraged", intermittent: "no" } }] }, [CELLS.E]);
  for (const kind of ["river", "tidal_channel", "fairway", "flowline", "dock"]) assert.deepEqual([run(kind).sea, run(kind).refused, run(kind).undecided], [[CELLS.E], [], []], kind);
  for (const kind of ["stream", "dam"]) assert.equal(run(kind).undecided.length, 1, kind);
});

test("a fairway with its seamark and a river in a culvert stand in the sea; a reserve's hole says nothing of the ground", () => {
  const run = (map) => classify(temporaryDir(), { layout: "beside", ...map }, [CELLS.E]);
  for (const tags of [{ waterway: "fairway", "seamark:type": "fairway" }, { waterway: "river", tunnel: "culvert" }]) {
    const found = run({ ways: [{ id: 55, points: [[300, 0], [300, 270]], tags }] });
    assert.deepEqual([found.sea, found.standing.length, found.refused], [[CELLS.E], 1, []], JSON.stringify(tags));
  }
  const holed = run({ ways: [{ id: 56, points: square(300, 100, 80), tags: {} }, { id: 57, points: square(320, 120, 20), tags: {} }],
    relations: [{ id: 381, members: [["way", 56, "outer"], ["way", 57, "inner"]], tags: { type: "multipolygon", leisure: "nature_reserve", access: "yes" } }] });
  assert.deepEqual([holed.sea, holed.refused, holed.undecided], [[CELLS.E], [], []]);
});

// Known not to be land in a water cell, every key of each: water (a water
// area, a basin), a ferry route, an administrative boundary, a power cable,
// each with its usual keys, and a label. And what only comes near: a road
// and a land use whose boxes overlap the cell but which do not reach into it.
test("water, a basin, a ferry route, a boundary, a power cable and a label in a water cell, and a road and an area beside it, leave it sea", () => {
  const found = classify(temporaryDir(), { layout: "beside", ways: [
    { id: 20, points: square(330, 150, 20), tags: { natural: "water", water: "bay", name: "a bay" } },
    { id: 21, points: square(360, 150, 20), tags: { landuse: "basin" } },
    // A ferry route is a service over the water: every key of its own is known.
    { id: 22, points: [[150, 200], [420, 200]], tags: { route: "ferry", name: "a ferry", duration: "00:10", motor_vehicle: "no", foot: "yes", operator: "an operator", fee: "yes", "payment:cash": "yes", website: "https://example.invalid/ferry", vehicle: "no", wheelchair: "yes" } },
    { id: 23, points: [[300, 0], [300, 270]], tags: { boundary: "administrative", admin_level: "8", "source:geometry": "a survey" } },
    { id: 24, points: [[150, 240], [420, 240]], tags: { power: "cable", location: "underwater", voltage: "115000", layer: "-1" } },
    { id: 26, points: [[180, 260], [220, 300]], tags: { highway: "service" } },
    { id: 27, points: [[190, 250], [210, 250], [210, 315], [250, 315], [250, 330], [190, 330], [190, 250]], tags: { landuse: "grass" } },
  ], nodes: [
    { id: 9101, point: [350, 80], tags: { name: "a label", "name:es": "una etiqueta", wikidata: "Q0" } },
  ] }, [CELLS.E]);
  assert.deepEqual(found.sea, [CELLS.E]);
  assert.deepEqual([found.refused, found.standing], [[], []]);
});

// The coastline nearest E's middle is a corner of a square in SW (x 100–190,
// y 200–270), south-west of it. Drawn counter-clockwise the square is an
// island (land on the left, inside it): E is water. Drawn clockwise it is
// a lake in the land (the land outside it): E is land. A cell whose
// coastline crossing is along it, and nothing else, is shore.
test("the side of the coastline is read at its nearest point, a corner too: E is water beside an island, undecided beside a ring wound clockwise; a coastline through the cell or along its side makes it shore", () => {
  const dir = temporaryDir();
  const reaching = { sea_area: [[150, -1], [475, -1], [475, 310], [150, 310]].map((p) => projection.toLonLat(p)) };
  const island = [[100, 200], [190, 200], [190, 270], [100, 270], [100, 200]];
  const water = classify(join(dir, "island"), { layout: "beside", fields: reaching, coast: [island] }, [CELLS.E]);
  assert.deepEqual([water.sea, water.land], [[CELLS.E], []]);
  // Clockwise, the ring has water inside and land outside: a data error
  // (a coastline closes round land counter-clockwise), said, not believed.
  const lake = classify(join(dir, "lake"), { layout: "beside", fields: reaching, coast: [[...island].reverse()] }, [CELLS.E]);
  assert.deepEqual([lake.sea, lake.land, lake.undecided.map((u) => u.code)], [[], [], [CELLS.E]]);
  assert.match(lake.undecided[0].why, /is a closed ring wound clockwise \(w500\): water inside, land outside, a data error in the map/u);
  assert.deepEqual(lake.clockwise_rings, [["w500"]]);
  const shore = classify(join(dir, "shore"), { layout: "beside", coast: [[[250, 400], [250, -100]]] }, [CELLS.E]);
  assert.deepEqual([shore.sea, shore.shore], [[], [CELLS.E]]);
  // Along its west side exactly (the line between SW and E).
  const edge = seaAreaCells({ within: () => true, cells: [{ code: "CELL", rect: [100, 0, 300, 200] }], features: [{ source_key: "w1", tags: { natural: "coastline" }, point: null, line: [[100, 900], [100, -900]], area: null }], reach: [[[[-1000, -1000], [1000, -1000], [1000, 1000], [-1000, 1000]]]] });
  assert.deepEqual([edge.sea, edge.land, edge.shore], [[], [], ["CELL"]]);
  // And along its south side (which the cell's own rectangle misses).
  const south = seaAreaCells({ within: () => true, cells: [{ code: "CELL", rect: [100, 0, 300, 200] }], features: [{ source_key: "w1", tags: { natural: "coastline" }, point: null, line: [[-900, 0], [900, 0]], area: null }], reach: [[[[-1000, -1000], [1000, -1000], [1000, 1000], [-1000, 1000]]]] });
  assert.deepEqual([south.sea, south.land, south.shore], [[], [], ["CELL"]]);
});

// Which side of the coastline a cell lies on is read from the coastline
// nearest it, which the extract must hold: the straight way from the
// cell's middle to that coastline must lie inside the extract's polygon
// (the outline and the sea area), or a coastline the extract left out
// could lie nearer. And a coastline that ends next to the cell says
// nothing. Each such cell is undecided: not built, listed with why. No
// coastline at all is refused outright.
test("a cell whose nearest coastline is not reached inside the extract, or whose nearest coastline ends there, is undecided, listed with why; no coastline at all is refused", () => {
  const dir = temporaryDir();
  // The sea area drawn 8 m short of the coastline (it ends at x 213 − 8).
  const short = classify(join(dir, "short"), { layout: "beside", fields: { sea_area: [[LINE_X + 8, -1], [475, -1], [475, 310], [LINE_X + 8, 310]].map((p) => projection.toLonLat(p)) } }, [CELLS.E]);
  assert.deepEqual([short.sea, short.undecided.map((u) => u.code)], [[], [CELLS.E]]);
  assert.match(short.undecided[0].why, /^the coastline nearest its middle \(w500, \d+ m off\) lies past the map extract's edge on the way there/u);
  // The coastline round SW stops short: its last point lies at x 150 in
  // SW, the nearest coastline to E's middle a loose end.
  const loose = classify(join(dir, "loose"), { layout: "beside", coast: [[[5, 5], [150, 5]]] }, [CELLS.E]);
  assert.deepEqual([loose.sea, loose.undecided], [[], [{ code: CELLS.E, why: "the coastline nearest its middle ends there (w500)" }]]);
  assert.throws(() => classify(join(dir, "none"), { layout: "beside", coast: [] }, [CELLS.E]),
    /sea area: the map has no coastline \(natural=coastline\)/u);
});

// The point of the coastline nearest a cell's middle may be one of its
// nodes; it is that node exactly, whatever the arithmetic of the segment
// gives: here a node at x 73.07811304572976, reached from x −249.15679686619907,
// where a + 1 × (b − a) is not b in binary floating point. A cell south-east
// of an island's corner there is water, of a lake's corner land.
test("a cell whose nearest coastline point is a node the segment's arithmetic does not land on exactly is decided", () => {
  const [a, b] = [-249.15679686619907, 73.07811304572976];
  assert.notEqual(a + 1 * (b - a), b);
  const ring = [[a, 400], [a, 300], [b, 300], [b, 400], [a, 400]];
  const coast = (line) => ({ source_key: "w1", tags: { natural: "coastline" }, point: null, line, area: null });
  const cells = [{ code: "CELL", rect: [100, 100, 300, 280] }];
  const reach = [[[[-300, 0], [400, 0], [400, 500], [-300, 500]]]];
  const island = seaAreaCells({ within: () => true, cells, features: [coast(ring)], reach });
  assert.deepEqual([island.sea, island.undecided], [["CELL"], []]);
  // Reversed, the ring is wound clockwise: a data error, undecided.
  const lake = seaAreaCells({ within: () => true, cells, features: [coast([...ring].reverse())], reach });
  assert.deepEqual([lake.land, lake.undecided.map((u) => u.code)], [[], ["CELL"]]);
});

// At a sharp turn of the coastline the middle nearest its node can lie
// left of one segment and right of the other. A thin peninsula pointing
// east, its tip at x 100: the land is the inside of the turn (left of
// both); a cell beyond the tip is water. The same line reversed is a thin
// inlet into the land, the cell beyond its end land (left of either).
test("beyond the tip of a sharp turn of the coastline: water past a thin peninsula, land past a thin inlet", () => {
  const peninsula = [[-500, 0], [100, 10], [-500, 20]];
  const coast = (line) => ({ source_key: "w1", tags: { natural: "coastline" }, point: null, line, area: null });
  const cells = [{ code: "CELL", rect: [150, 0, 350, 200] }];
  const reach = [[[[-600, -300], [400, -300], [400, 300], [-600, 300]]]];
  // Not water by the land's side of one segment alone: the middle (250, 100)
  // is left of the way back west and right of the way out east.
  const water = seaAreaCells({ within: () => true, cells, features: [coast(peninsula)], reach });
  assert.deepEqual([water.sea, water.undecided], [["CELL"], []]);
  const land = seaAreaCells({ within: () => true, cells, features: [coast([...peninsula].reverse())], reach });
  assert.deepEqual([land.land, land.undecided], [["CELL"], []]);
});

// Two side-by-side cells the coastline puts on opposite sides with none in
// either: the coastline is wrong or missing between them. A at x 0–100, B
// at x 100–200: one way runs south at x −50 (land east of it: A's middle
// is land), another south at x 250 (land east: B's middle, west of it, is
// water). Neither crosses A or B, and the line between them has none.
test("side-by-side cells the coastline puts on opposite sides, with no coastline in either, are both undecided", () => {
  const coast = (key, line) => ({ source_key: key, tags: { natural: "coastline" }, point: null, line, area: null });
  const reach = [[[[-5000, -5000], [5000, -5000], [5000, 5000], [-5000, 5000]]]];
  const cells = [{ code: "A", rect: [0, 0, 100, 100] }, { code: "B", rect: [100, 0, 200, 100] }];
  const found = seaAreaCells({ within: () => true, cells, features: [coast("w1", [[-50, 900], [-50, -900]]), coast("w2", [[250, 900], [250, -900]])], reach });
  assert.deepEqual([found.sea, found.land, found.undecided.map((u) => u.code)], [[], [], ["A", "B"]]);
  assert.match(found.undecided[0].why, /^the coastline puts it on the land side and its neighbour B on the other, with no coastline in either: the coastline is wrong or missing between them$/u);
});

// A standing structure that runs past the extract's edge is said to: ways
// of it lying wholly outside are not in the map.
test("a standing structure that runs past the extract's edge is marked so", () => {
  // Land west of x −900 (the coast running north).
  const coast = { source_key: "w1", tags: { natural: "coastline" }, point: null, line: [[-900, -900], [-900, 900]], area: null };
  const bridge = { source_key: "w2", tags: { highway: "motorway", bridge: "yes" }, point: null, line: [[-500, 50], [2000, 50]], area: null };
  const found = seaAreaCells({ within: () => true, cells: [{ code: "C", rect: [0, 0, 100, 100] }], features: [coast, bridge], reach: [[[[-1000, -1000], [1000, -1000], [1000, 1000], [-1000, 1000]]]] });
  assert.deepEqual(found.sea, ["C"]);
  assert.equal(found.standing[0].features[0].leaves_extract, true);
});

// What lies, inside the cell, on a bridge's outline (man_made=bridge) is
// on its deck and stands with the bridge, though its own tags say nothing
// of a bridge: a wall along the deck running on past the outline onto the
// land, a bench on the deck. The same wall beside the outline is land
// evidence.
test("a wall and a bench on a bridge's outline stand with the bridge; the wall beside it is land evidence", () => {
  const dir = temporaryDir();
  const outline = { id: 60, points: [[150, 90], [440, 90], [440, 130], [150, 130], [150, 90]], tags: { man_made: "bridge" } };
  const on = classify(join(dir, "on"), { layout: "beside", ways: [outline, { id: 61, points: [[100, 110], [430, 110]], tags: { barrier: "wall" } }], nodes: [{ id: 9400, point: [300, 120], tags: { amenity: "bench" } }] }, [CELLS.E]);
  assert.deepEqual(on.sea, [CELLS.E], JSON.stringify(on));
  assert.deepEqual(on.standing[0].features.map((f) => `${f.key} ${f.role}`), ["n9400 stands", "w60 stands", "w61 stands"]);
  const beside = classify(join(dir, "beside"), { layout: "beside", ways: [outline, { id: 61, points: [[100, 200], [430, 200]], tags: { barrier: "wall" } }] }, [CELLS.E]);
  assert.deepEqual(beside.undecided.map((u) => u.code), [CELLS.E]);
  assert.match(beside.undecided[0].why, /^land evidence in a water cell: w61 \(barrier=wall\)/u);
});

// On the bridge is the bridge (owner, 2026-12-09: "On the bridge = bridge"):
// whatever is mapped on or under a bridge's deck (its part in the cell
// meeting a bridge's outline, man_made=bridge, or under a deck way's own
// line, the lead's reading of the ruling; a point in the deck's strip) is part of the bridge, never land evidence and never a refusal: it stands
// with the bridge, and the cell is sea. Under a 40 m bridge outline with a
// 10 m deck road along it, ground and land evidence, deck furniture, a
// raised walkway and a pier all stand; water under the deck is still water.
const BRIDGE = (() => {
  const coast = { source_key: "w1", tags: { natural: "coastline" }, point: null, line: [[-9000, 0], [9000, 0]], area: null };
  const cells = [{ code: "C", rect: [-50, -550, 50, -450] }];
  const reach = [[[[-10000, -10000], [10000, -10000], [10000, 10000], [-10000, 10000]]]];
  const box = (x0, y0, x1, y1) => [[[[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]]]];
  const outline = { source_key: "w2", tags: { man_made: "bridge" }, point: null, line: null, area: box(-20, -2000, 20, -100) };
  const deckRoad = { source_key: "w3", tags: { highway: "primary", bridge: "yes", layer: "1" }, point: null, line: [[0, -2000], [0, -100]], area: null };
  const run = (extra, bridge = [outline, deckRoad]) => seaAreaCells({ within: () => true, cells, features: [coast, ...bridge, { source_key: "w9", point: null, line: null, area: null, ...extra }], reach });
  const what = (r) => (r.sea.length ? "sea" : r.refused.length ? "refused" : r.undecided.length ? "undecided" : "?");
  const role = (r) => r.standing[0]?.features.find((f) => f.key === "w9")?.role;
  return { box, outline, deckRoad, run, what, role };
})();

test("on the bridge is the bridge: whatever is mapped on or under a bridge's outline and deck stands with it, the cell sea", () => {
  const { box, run, what, role } = BRIDGE;
  const on = {
    "islet area": { tags: { place: "islet" }, area: box(-10, -510, 10, -490) },
    "bare rock": { tags: { natural: "bare_rock" }, area: box(-10, -510, 10, -490) },
    building: { tags: { building: "yes" }, area: box(-10, -510, 10, -490) },
    "land use": { tags: { landuse: "industrial" }, area: box(-15, -540, 15, -460) },
    "islet node": { tags: { place: "islet", name: "a rock" }, point: [5, -500] },
    "road without a bridge tag": { tags: { highway: "residential" }, line: [[0, -600], [0, -400]] },
    "monitoring station": { tags: { man_made: "monitoring_station" }, point: [5, -500] },
    wall: { tags: { barrier: "wall" }, line: [[-15, -600], [-15, -400]] },
    bench: { tags: { amenity: "bench" }, point: [5, -500] },
    "raised walkway": { tags: { man_made: "walkway", layer: "1" }, line: [[-10, -600], [-10, -400]] },
    "pier line": { tags: { man_made: "pier" }, line: [[0, -520], [0, -480]] },
    // Its part in the cell is what counts: the beach runs on past the cell (onto the land), the deck and outline over its part here.
    "beach running on outside the cell": { tags: { natural: "beach" }, area: box(-15, -540, 15, 2000) },
  };
  for (const [name, extra] of Object.entries(on)) {
    const r = run(extra);
    assert.equal(what(r), "sea", `${name}: ${JSON.stringify(r)}`);
    assert.equal(role(r), "stands", name);
  }
  // Water under the deck is still water: a water body also mapped as another thing refuses the cell.
  assert.equal(what(run({ tags: { natural: "water", landuse: "industrial" }, area: box(-15, -540, 15, -460) })), "refused");
});

test("on the bridge: a pier area under a deck way, partly beyond its strip and with no bridge outline, stands; the cell is sea", () => {
  const { box, deckRoad, run, what, role } = BRIDGE;
  // A foundation 60 m across under a 10 m deck: most of it lies outside the deck's strip, as a real bridge pier does.
  const r = run({ tags: { man_made: "pier", area: "yes", ref: "D" }, area: box(-30, -520, 30, -480) }, [deckRoad]);
  assert.equal(what(r), "sea", JSON.stringify(r));
  assert.equal(role(r), "stands");
});

test("on the bridge: a point station on a bridge's outline, off the deck's strip, stands; the cell is sea", () => {
  const { outline, run, what, role } = BRIDGE;
  // 15 m off the deck's middle line, past its 10 m strip, inside the 40 m outline; no deck way at all.
  const r = run({ tags: { man_made: "monitoring_station", "monitoring:air_gap": "yes" }, point: [15, -500] }, [outline]);
  assert.equal(what(r), "sea", JSON.stringify(r));
  assert.equal(role(r), "stands");
});

test("on the bridge, with no outline: an area or a line the deck way's own line passes over stands, and a point in the deck's strip", () => {
  const { box, deckRoad, run, what, role } = BRIDGE;
  const over = {
    // The owner's rule: the whole islet stands with the bridge, though 90% of it lies beside the 10 m deck.
    "islet filling the cell, the deck over its middle": { tags: { place: "islet" }, area: box(-50, -550, 50, -450) },
    "pier line across under the deck": { tags: { man_made: "pier" }, line: [[-30, -500], [30, -500]] },
    "road without a bridge tag along under the deck": { tags: { highway: "residential" }, line: [[0, -600], [0, -400]] },
    "bench in the deck's strip": { tags: { amenity: "bench" }, point: [3, -500] },
  };
  for (const [name, extra] of Object.entries(over)) {
    const r = run(extra, [deckRoad]);
    assert.equal(what(r), "sea", `${name}: ${JSON.stringify(r)}`);
    assert.equal(role(r), "stands", name);
  }
  // A deck way is any bridge value but no (the deck planner's, decks.mjs deckWays): a viaduct's too.
  const viaduct = run({ tags: { man_made: "pier", area: "yes" }, area: box(-30, -520, 30, -480) }, [{ ...deckRoad, tags: { ...deckRoad.tags, bridge: "viaduct" } }]);
  assert.equal(what(viaduct), "sea", JSON.stringify(viaduct));
  assert.equal(role(viaduct), "stands");
});

// Beside the bridge is not the bridge: what only meets the deck's strip,
// its edge drawn from a guessed width, is not on the deck: a pier, a
// building or a wetland beside it is read by its own role (the review of
// S2, 2026-12-09). A boardwalk (bridge=boardwalk) is a walkway on the
// ground: the one deck way left out, so a boardwalk over a wetland does not turn the wetland into water.
test("beside the bridge: a pier or a building beside the deck meeting only its strip's edge, and a wetland under a boardwalk, keep their own role", () => {
  const { box, deckRoad, run, what } = BRIDGE;
  const beside = {
    "pier 45 m wide beside the deck, overlapping its strip by 0.5 m": [{ tags: { man_made: "pier" }, area: box(4.5, -550, 49, -450) }, "refused"],
    "quay line alongside, its end 1 m into the strip": [{ tags: { man_made: "quay" }, line: [[40, -540], [4, -500], [4, -499]] }, "refused"],
    "building beside, touching the strip by 0.2 m": [{ tags: { building: "yes" }, area: box(4.8, -520, 44.8, -480) }, "undecided"],
    "station just past the strip": [{ tags: { man_made: "monitoring_station" }, point: [6, -500] }, "undecided"],
  };
  for (const [name, [extra, want]] of Object.entries(beside)) {
    const r = run(extra, [deckRoad]);
    assert.equal(what(r), want, `${name}: ${JSON.stringify(r)}`);
  }
  const boardwalk = { source_key: "w4", tags: { highway: "footway", bridge: "boardwalk" }, point: null, line: [[0, -2000], [0, -100]], area: null };
  const wetland = run({ tags: { natural: "wetland" }, area: box(-50, -550, 50, -450) }, [boardwalk]);
  assert.equal(what(wetland), "undecided", JSON.stringify(wetland));
  assert.match(wetland.undecided[0].why, /w9 \(natural=wetland\)/u);
});

test("off the bridge: the same pier area with no deck over it refuses its cell; the station off the bridge is land evidence", () => {
  const { box, run, what } = BRIDGE;
  const pier = run({ tags: { man_made: "pier", area: "yes", ref: "D" }, area: box(-30, -520, 30, -480) }, []);
  assert.equal(what(pier), "refused", JSON.stringify(pier));
  // The deck passing beside it, 40 m off, does not make it the bridge's.
  const beside = run({ tags: { man_made: "pier", area: "yes", ref: "D" }, area: box(-30, -520, 30, -480) }, [{ ...BRIDGE.deckRoad, line: [[75, -2000], [75, -100]] }]);
  assert.equal(what(beside), "refused", JSON.stringify(beside));
  const station = run({ tags: { man_made: "monitoring_station" }, point: [15, -500] }, []);
  assert.equal(what(station), "undecided", JSON.stringify(station));
});

// A mainland east of a straight coast (its land on the left going north), over
// squares 100 m a side; the sea area ends 20 m short of the first one's west side.
test("a square the coastline runs through is built as sea when most of it is water inside the sea area, and only then", () => {
  const coast = { source_key: "w1", tags: { natural: "coastline" }, line: [[230, 500], [230, 90], [170, 90], [170, -500]] };
  const cell = (x, y, more) => ({ code: `${x},${y}`, rect: [x * 100, y * 100, x * 100 + 100, y * 100 + 100], ...more });
  const run = (cells, west = -1000) => seaAreaCells({
    cells, features: [coast], reach: [[[[-9000, -9000], [9000, -9000], [9000, 9000], [-9000, 9000]]]],
    within: ([x]) => x > west,
  });
  const found = run([cell(0, 0), cell(1, 0), cell(2, 1), cell(3, 1)]);
  assert.deepEqual([found.sea, found.shore, found.shore_built, found.land], [["0,0"], ["1,0", "2,1"], ["1,0"], ["3,1"]]);
  // A square the sea area takes in only partly is read for its coast alone.
  const partly = run([cell(0, 0, { partly: true }), cell(1, 0, { partly: true }), cell(3, 1, { partly: true })]);
  assert.deepEqual([partly.sea, partly.shore, partly.shore_built, partly.land], [[], ["1,0"], ["1,0"], []]);
  assert.deepEqual(run([cell(1, 0, { partly: true })], 160).shore_built, []);
  // An island wound the wrong way says nothing about its cell's water.
  const ring = [[210, 10], [290, 10], [290, 90], [210, 90], [210, 10]];
  const island = (line) => seaAreaCells({
    cells: [cell(2, 0)], features: [{ ...coast, line }], within: () => true, reach: [[[[-9000, -9000], [9000, -9000], [9000, 9000], [-9000, 9000]]]],
  }).shore_built;
  assert.deepEqual([island(ring), island([...ring].reverse())], [[], []]);
});

test("a mostly wet shore square the sea area's ring cuts is built, with no deck planned in it, unless the outline touches it", () => {
  const [x, y] = CELLS.E.split("/").slice(1).map(Number);
  // A plan point `u` squares east and `v` north of E's south-west corner.
  const { west, south, east, north } = cellBounds(CELLS.E);
  const lonLat = (u, v) => [west + u * (east - west), south + v * (north - south)];
  const plan = (u, v) => projection.toPlan(lonLat(u, v));
  const all = [[[[-9000, -9000], [9000, -9000], [9000, 9000], [-9000, 9000]]]];
  // Sea west of a coast at u 1.8; the ring takes in E whole and the next square to u 1.7.
  const run = (clip) => placeGridCells({
    place: { sea_area: [lonLat(-0.1, -0.1), lonLat(1.7, -0.1), lonLat(1.7, 1.1), lonLat(-0.1, 1.1)] }, projection, seaRecord: all,
    features: [{ source_key: "w1", tags: { natural: "coastline" }, point: null, area: null, line: [plan(1.8, 9), plan(1.8, -9)] }],
    clip: [[clip]],
  });
  const box = (x0, y0, x1, y1) => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
  const [shore, land] = [`16/${x + 1}/${y}`, `16/${x + 2}/${y}`];
  const found = run(box(...plan(2.2, 0.2), ...plan(2.8, 0.8)));
  assert.deepEqual([found.seaArea.sea, found.seaArea.shore_built, found.seaCodes], [[CELLS.E], [shore], [CELLS.E, shore]]);
  assert.deepEqual([0.5, 1.5, 2.5].map((u) => found.deckInPlace(plan(u, 0.5))), [true, false, true]);
  const [x0, y0, x1, y1] = found.lattice.rect(16, x + 2, y).map((v) => v / 1000);
  const touched = run(box(x0, y0 + 50, x1, y1 - 50));
  assert.deepEqual([touched.landGridCells.map((c) => c.id), touched.seaArea.touched, touched.seaCodes], [[land], [shore], [CELLS.E]]);
});
