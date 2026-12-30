// Small synthetic coastal places with a sea area (docs/PLACE.md, sea_area),
// for tests/sea-cells.test.mjs and tests/sea-area.test.mjs. Made-up
// coordinates: the origin is the synthetic place's (open ocean), on
// the south-west corner of an x4 block; its cells are about 213 m east to
// west and 278 m south to north:
//   SW (x 0–213, y 0–278), the block's corner; E, east of it;
//   N, north of SW; NE, north of E.
// The ground falls 0.04 m a metre eastward, from 6 m at x 0 below the
// water (−1 m) east of x 175, so each place's outline holds a shore of
// its own. The map's coastline (natural=coastline, land on its left) runs
// round each layout's land, inside its land cell; the sea area is drawn
// to take in the sea cells whole and to reach the coastline. Layouts:
// - "beside": land in SW (outline x 15–200, y 15–260), the sea area E.
//   Over E the survey lies 0.5 m, above the water (as a raster reads open
//   water at 0 m), with a 30 m hill in it: drawn from the survey, E would
//   be land. With { seaSurvey: "none" } the raster has a hole over E,
//   enclosed by data; with { seaSurvey: "cell" } no data at all under E:
//   every pixel centred inside it, so every survey vertex of E (on its
//   lines too) reads none and every vertex outside it reads data.
// - "reach": as "beside", the outline reaching over open water the survey
//   does not cover (see the layout). { hole: [x, y, r] } makes one more,
//   { rock: [x, y, r] } ground 2 m above the water.
// - "cliff": as "beside", but the land stands 4 m high (5 m above the
//   water) up to the line between SW and E, the outline 0.8 m short of it.
// - "wharf": as "cliff", the outline on the line itself, and a pier across
//   it (x 180-330, y 95-135, its deck 4 m in the survey), so E is built.
// - "corner": land in N (outline x 15–200, y 290–540), the sea area SW
//   (the block's corner) and E (meeting the land only at a corner); the
//   raster starts at y 279: no data over either sea cell.
// - "open": land as "beside", the sea area the row of cells east of it,
//   OPEN.cells[1] (E) to OPEN.cells[13], 2.9 km, three x4 blocks: open
//   water two blocks from the land and off the raster (it ends at x 480);
//   an island in cells[5]; a mainland coast through cells[12], land east
//   of it (cells[13]); a water area over cells[2] and [3] with keys that
//   describe nothing physical; water also mapped as a land use
//   in cells[7] (refused); a bridge over cells[8] and [9] and a buoy in
//   cells[10] (sea, the objects standing in it listed).
// - "span": two shores 1.3 km apart (two areas, SPAN_AREAS), the sea area
//   between them, a bridge across it (see the layout).
// Beside place.json, data/clip.geojson: the record of what the map extract
// was cut to, as the fetch writes it (tools/lib/fetch-plan.mjs clipGeoJson,
// the outline and the sea area, and the extract's SHA-256);
// { record: "outline" } records the outline only, { record: "none" }
// writes none, and a function of the fetch's record gives the record to
// write (an object, or the file's text).

import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { createProjection } from "../../pipeline/lib/projection.mjs";
import { cellBounds, cellOf } from "../../pipeline/lib/quad-grid.mjs";
import { clipGeoJson } from "../../tools/lib/fetch-plan.mjs";
import { lineLat, lineLon } from "../../pipeline/lib/quad-grid.mjs";
export const ORIGIN = {lon:lineLon(16,54612), lat:lineLat(16,47332)};
import { NO_DATA, writeTerrain } from "./synthetic/terrain.mjs";
import { markMadeUp } from "./made-up.mjs";

const projection = createProjection(ORIGIN);
export const lonLat = (p) => projection.toLonLat(p).map((v) => Number(v.toFixed(7)));
// The cell (T2 address) a plan point lies in.
export const cellAt = (p) => {
  const [lon, lat] = lonLat(p);
  return cellOf(lat, lon);
};
export const WATER = -1;
export const CELLS = { SW: cellAt([100, 100]), E: cellAt([300, 100]), N: cellAt([100, 400]), NE: cellAt([300, 400]) };
const shore = (east) => 6 - 0.04 * east;
// The line between SW and E: its longitude, and its plan x in metres.
export const LINE_LON = cellBounds(CELLS.E).west;
export const LINE_X = projection.toPlan([LINE_LON, ORIGIN.lat])[0];
// E's rectangle in plan metres: west, south, east, north.
const CELL_E = (({ west, south, east, north }) => [...projection.toPlan([west, south]), ...projection.toPlan([east, north])])(cellBounds(CELLS.E));

// Rings in plan metres. The coastline round the land of SW (beside, cliff,
// open) and of N (corner), counter-clockwise: land on its left.
const ccw = (x0, y0, x1, y1) => [[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]];
const COAST_SW = ccw(5, 5, LINE_X - 0.4, 270);
const COAST_N = ccw(5, 310, 208, 550);
// The open row: cell k east of SW is x CELL_W*k to CELL_W*(k+1), y 0–305.
const CELL_W = LINE_X;
export const OPEN = {
  cells: Array.from({ length: 14 }, (_, k) => cellAt([CELL_W * k + 100, 100])),
  // What each cell of the row is (docs/PLACE.md, sea_area).
  // Sea: open water; the bridge's cells and the buoy's (objects standing
  // in the sea, listed); refused: water also mapped as a land use.
  sea: [1, 2, 3, 4, 6, 8, 9, 10, 11], standing: [8, 9, 10], shore: [5, 12], land: [13], refused: [7],
};
// The open row's east end: cells[13]'s east line, in plan metres.
const OPEN_EAST = projection.toPlan([cellBounds(OPEN.cells[13]).east, ORIGIN.lat])[0];
const OPEN_MAP = {
  coast: [
    COAST_SW,
    // An island in cells[5].
    ccw(5 * CELL_W + 80, 100, 5 * CELL_W + 120, 140),
    // A mainland coast running south through cells[12]: land east of it.
    [[12 * CELL_W + 100, 400], [12 * CELL_W + 100, -100]],
  ],
  ways: [
    // Water whose keys beyond the water's describe nothing physical.
    { id: 40, points: ccw(2 * CELL_W - 10, -20, 4 * CELL_W + 10, 300), tags: { natural: "water", water: "bay", name: "a bay", "name:es": "una bahía", alt_name: "the bay", "gnis:feature_id": "0", wikimedia_commons: "Category:A bay", wikidata: "Q0" } },
    // Water also mapped as a land use.
    { id: 41, points: ccw(7 * CELL_W + 50, 100, 7 * CELL_W + 110, 160), tags: { natural: "water", landuse: "industrial" } },
    // A bridge over cells[8] and [9].
    { id: 42, points: [[8 * CELL_W + 100, 60], [9 * CELL_W + 100, 60]], tags: { highway: "primary", bridge: "yes", layer: "1", name: "a bridge" } },
  ],
  nodes: [{ id: 9200, point: [10 * CELL_W + 100, 60], tags: { "seamark:type": "buoy_lateral", "seamark:name": "a buoy" } }],
};

// The waterfront ("pier"): land in SW as "beside" (outline x 15–200,
// y 15–260), a terrace 3 m high to x 170, a seawall down to −2 m (under
// the water, −1 m) by x 180; the sea area E and NE. On the water:
// - PIER.main, a pier (man_made=pier, area=yes) from the terrace (x 160)
//   across the line into E to x 330, y 95–135, its deck 3 m in the survey;
//   a service road along it from the street's end (y 125) and a building
//   on it (PIER.building, x 240–300, y 100–118, in E): its centroid on the
//   water side of the coastline (x 212.6) and of the outline (x 200).
// - PIER.jetty, a jetty tagged the old way (man_made=jetty, no area=yes)
//   from the terrace (x 165) past the outline to x 210, y 222–232, deck 3 m.
// - PIER.unheld, a pier in NE (x 300–340, y 380–400), off the raster (it
//   ends at y 300): outside the fetched terrain, a shed on it (PIER.shed).
// - PIER.floating, a floating pier in E (x 240–300, y 160–185) the survey
//   shows as the water, with a shed on it (PIER.floatingShed): refused, in
//   a cell that is built.
// - PIER.offDeck, a building on the pier's south side reaching off it
//   over the water (x 305–325, y 88–108): its centroid on the deck, its
//   lowest ground the water's survey.
// - PIER.inner, a pier from the terrace over the survey's water out of the
//   outline (x 160–210, y 40–60): refused; a hut on its terrace end
//   (PIER.hut, the outline's, on land: drawn) and a kiosk on its water part
//   inside the outline (PIER.kiosk: its ground the water, not drawn).
// - PIER.empty, a pier wholly inside the outline over the survey's water
//   (x 183–197, y 195–215), nothing on it: listed as inside the outline.
// - PIER.boathouse, a building over the water inside the outline, no pier
//   (x 186–196, y 70–80): its ground the water, not drawn.
// - PIER.bankHouse, a building on the terrace reaching down the seawall over
//   the water (x 150–196, y 240–250): its centroid on land (1.5 m), drawn,
//   its base more than a storey below that ground.
// The sea area reaches west over the outline (x 190), so the extract's
// polygon, the outline's and the sea area's, takes the piers in whole.
const NE_RECT = (({ west, south, east, north }) => [...projection.toPlan([west, south]), ...projection.toPlan([east, north])])(cellBounds(CELLS.NE));
export const PIER = {
  main: { id: 60, rect: [160, 95, 330, 135], deck: 3 },
  jetty: { id: 61, rect: [165, 222, 210, 232], deck: 3 },
  unheld: { id: 62, rect: [300, 380, 340, 400] },
  building: { id: 63, rect: [240, 100, 300, 118], height: 8 },
  shed: { id: 64, rect: [310, 385, 330, 395] },
  road: { id: 65, points: [[140, 120], [170, 125], [320, 125]] },
  floating: { id: 66, rect: [240, 160, 300, 185] },
  floatingShed: { id: 67, rect: [255, 165, 285, 180] },
  offDeck: { id: 68, rect: [305, 88, 325, 108] },
  inner: { id: 69, rect: [160, 40, 210, 60] },
  kiosk: { id: 70, rect: [185, 45, 195, 55] },
  boathouse: { id: 71, rect: [186, 70, 196, 80] },
  bankHouse: { id: 72, rect: [150, 240, 196, 250] },
  hut: { id: 73, rect: [162, 45, 168, 55] },
  empty: { id: 74, rect: [183, 195, 197, 215] },
};
const inRect = (e, n, [x0, y0, x1, y1]) => e >= x0 && e <= x1 && n >= y0 && n <= y1;
const LAYOUTS = {
  beside: {
    outline: [[15, 15], [200, 15], [200, 260], [15, 260]],
    area: [[205, -1], [475, -1], [475, 310], [205, 310]],
    coast: [COAST_SW],
    ground: (e, n) => (e < LINE_X ? shore(e) : 0.5 + 30 * Math.exp(-((e - 320) ** 2 + (n - 140) ** 2) / (2 * 40 ** 2))),
    extent: { halfEastM: 480, halfNorthM: 300, pixelM: 2 },
    rasterOrigin: ORIGIN,
    street: [[40, 120], [140, 120]],
  },
  // Land as "beside", the outline reaching over the water to x 700, past E
  // and across the next cell; the survey ends at x 280, 67 m off the coast.
  reach: {
    outline: [[15, 15], [700, 15], [700, 260], [15, 260]],
    area: [[-1, -1], [860, -1], [860, 310], [-1, 310]],
    coast: [COAST_SW],
    ground: (e) => (e < LINE_X ? shore(e) : e < 280 ? -2 : NO_DATA),
    extent: { halfEastM: 900, halfNorthM: 300, pixelM: 2 },
    rasterOrigin: ORIGIN,
    street: [[40, 120], [140, 120]],
  },
  cliff: {
    outline: [[15, 15], [LINE_X - 0.8, 15], [LINE_X - 0.8, 260], [15, 260]],
    area: [[205, -1], [475, -1], [475, 310], [205, 310]],
    coast: [COAST_SW],
    ground: (e) => (e < LINE_X ? 4 : 0.5),
    extent: { halfEastM: 480, halfNorthM: 300, pixelM: 2 },
    rasterOrigin: ORIGIN,
    street: [[40, 120], [140, 120]],
  },
  wharf: {
    outline: [[15, 15], [LINE_X, 15], [LINE_X, 260], [15, 260]],
    area: [[205, -1], [475, -1], [475, 310], [205, 310]],
    coast: [COAST_SW],
    ways: [{ id: 60, points: ccw(180, 95, 330, 135), tags: { man_made: "pier", area: "yes" } }],
    ground: (e, n) => (e < LINE_X || (e < 330 && n > 95 && n < 135) ? 4 : -2),
    extent: { halfEastM: 480, halfNorthM: 300, pixelM: 2 },
    rasterOrigin: ORIGIN,
    street: [[40, 120], [140, 120]],
  },
  corner: {
    outline: [[15, 320], [200, 320], [200, 540], [15, 540]],
    area: [[-1, -1], [475, -1], [475, 310], [-1, 310]],
    coast: [COAST_N],
    ground: (e) => shore(e),
    // Centred at y 420, 141 m either side: rows from y 279 north.
    extent: { halfEastM: 480, halfNorthM: 141, pixelM: 2 },
    rasterOrigin: (() => {
      const [lon, lat] = projection.toLonLat([0, 420]);
      return { lon, lat };
    })(),
    street: [[40, 420], [140, 420]],
  },
  pier: {
    outline: [[15, 15], [200, 15], [200, 260], [15, 260]],
    area: [[190, -1], [NE_RECT[2] + 1, -1], [NE_RECT[2] + 1, NE_RECT[3] + 1], [190, NE_RECT[3] + 1]],
    coast: [COAST_SW],
    ways: [
      { id: PIER.main.id, points: ccw(...PIER.main.rect), tags: { man_made: "pier", area: "yes" } },
      { id: PIER.jetty.id, points: ccw(...PIER.jetty.rect), tags: { man_made: "jetty" } },
      { id: PIER.unheld.id, points: ccw(...PIER.unheld.rect), tags: { man_made: "pier", area: "yes" } },
      { id: PIER.building.id, points: ccw(...PIER.building.rect), tags: { building: "shed", height: String(PIER.building.height) } },
      { id: PIER.shed.id, points: ccw(...PIER.shed.rect), tags: { building: "shed" } },
      { id: PIER.road.id, points: PIER.road.points, tags: { highway: "service" } },
      { id: PIER.floating.id, points: ccw(...PIER.floating.rect), tags: { man_made: "pier", area: "yes", floating: "yes" } },
      { id: PIER.floatingShed.id, points: ccw(...PIER.floatingShed.rect), tags: { building: "shed" } },
      { id: PIER.offDeck.id, points: ccw(...PIER.offDeck.rect), tags: { building: "shed", height: "6" } },
      { id: PIER.inner.id, points: ccw(...PIER.inner.rect), tags: { man_made: "pier", area: "yes" } },
      { id: PIER.kiosk.id, points: ccw(...PIER.kiosk.rect), tags: { building: "kiosk" } },
      { id: PIER.boathouse.id, points: ccw(...PIER.boathouse.rect), tags: { building: "boathouse" } },
      { id: PIER.bankHouse.id, points: ccw(...PIER.bankHouse.rect), tags: { building: "house", height: "6" } },
      { id: PIER.hut.id, points: ccw(...PIER.hut.rect), tags: { building: "hut" } },
      { id: PIER.empty.id, points: ccw(...PIER.empty.rect), tags: { man_made: "pier", area: "yes" } },
    ],
    ground: (e, n) => {
      if (inRect(e, n, PIER.main.rect)) return PIER.main.deck;
      if (inRect(e, n, PIER.jetty.rect)) return PIER.jetty.deck;
      return e < 170 ? 3 : e < 180 ? 3 - 0.5 * (e - 170) : -2;
    },
    extent: { halfEastM: 480, halfNorthM: 300, pixelM: 2 },
    rasterOrigin: ORIGIN,
    street: [[40, 120], [140, 120]],
  },
  // Two shores 1.3 km apart: land in SW (the outline x 15–200, y 15–260)
  // and an island east (its coastline x 1490–1710, y 5–270), a sea area
  // between them taking in whole grid cells (T2, about 241 m by 305 m here)
  // and reaching both coastlines; a primary bridge (w61, layer 1) from the
  // street's end over the water to the island's street (w60). The island's
  // outline is the place's second area: built with
  // fields { clip_polygon: undefined, areas: SPAN_AREAS }.
  span: {
    outline: [[15, 15], [200, 15], [200, 260], [15, 260]],
    area: [[205, -400], [1495, -400], [1495, 700], [205, 700]],
    coast: [COAST_SW, ccw(1490, 5, 1710, 270)],
    ways: [
      { id: 60, points: [[1520, 120], [1680, 120]], tags: { highway: "residential" } },
      { id: 61, points: [[140, 120], [830, 120], [1520, 120]], tags: { highway: "primary", bridge: "yes", layer: "1", name: "a span" } },
    ],
    ground: (e) => (e < LINE_X ? shore(e) : e > 1495 && e < 1705 ? 3 : -2),
    extent: { halfEastM: 1800, halfNorthM: 420, pixelM: 2 },
    rasterOrigin: ORIGIN,
    street: [[40, 120], [140, 120]],
  },
  open: {
    outline: [[15, 15], [200, 15], [200, 260], [15, 260]],
    area: [[205, -1], [OPEN_EAST + 1, -1], [OPEN_EAST + 1, 310], [205, 310]],
    ...OPEN_MAP,
    ground: (e) => shore(e),
    extent: { halfEastM: 480, halfNorthM: 300, pixelM: 2 },
    rasterOrigin: ORIGIN,
    street: [[40, 120], [140, 120]],
  },
};

// The span layout's two areas (place.json `areas`): the west shore's and the island's.
export const SPAN_AREAS = [
  { name: "west", outline: [[15, 15], [200, 15], [200, 260], [15, 260]].map(lonLat) },
  { name: "east", outline: [[1500, 15], [1700, 15], [1700, 260], [1500, 260]].map(lonLat) },
];

const json = (value) => `${JSON.stringify(value, null, 1)}\n`;

// Writes a place into dir; returns its place.json's path. Options: the
// layout, place fields to set or (as undefined) leave out, extra ways
// ({ id, points (plan), tags }), tagged nodes ({ id, point, tags }) and
// relations ({ id, members: [[type, ref, role]], tags }) for the map, the
// coastline ways (plan lines; the layout's when not given), and the
// extract's record. `extent`: the raster's extent (the layout's when not given).
export function writeSeaPlace(dir, { layout = "beside", fields = {}, ways = [], nodes = [], relations = [], coast = null, seaSurvey = "hill", record = "fetch", extent = null, hole = null, rock = null } = {}) {
  const l = LAYOUTS[layout];
  mkdirSync(dir, { recursive: true });
  const place = {
    id: `sea-${layout}`, display_name: "Synthetic sea-cell place", origin: ORIGIN, clip_polygon: l.outline.map(lonLat),
    osm: "place.osm", terrain: "terrain.tif", terrain_grid_m: 2, water_level_m: WATER, sea_area: l.area.map(lonLat),
    ...fields,
  };
  for (const [key, value] of Object.entries(fields)) if (value === undefined) delete place[key];
  writeFileSync(join(dir, "place.json"), json(place));
  markMadeUp(dir, "tests/fixtures/sea-place.mjs");
  const coastWays = (coast ?? l.coast).map((points, k) => ({ id: 500 + k, points, tags: { natural: "coastline" } }));
  writeFileSync(join(dir, "place.osm"), osm([{ id: 1, points: l.street, tags: { highway: "residential" } }, ...coastWays, ...(l.ways ?? []), ...ways], [...(l.nodes ?? []), ...nodes], relations));
  if (record !== "none") {
    mkdirSync(join(dir, "data"), { recursive: true });
    const sha256 = createHash("sha256").update(readFileSync(join(dir, "place.osm"))).digest("hex");
    const clip = clipGeoJson(record === "outline" ? { ...place, sea_area: undefined } : place, sha256);
    const written = typeof record === "function" ? record(clip) : clip;
    writeFileSync(join(dir, "data", "clip.geojson"), typeof written === "string" ? written : json(written));
  }
  const holes = {
    hill: () => false,
    none: (e, n) => e > 216 && e < 424 && n > 1 && n < 277,
    cell: (e, n) => e > LINE_X && e < CELL_E[2] && n > CELL_E[1] && n < CELL_E[3],
  };
  const ground = (e, n) => (holes[seaSurvey](e, n) || (hole && Math.hypot(e - hole[0], n - hole[1]) < hole[2]) ? NO_DATA : rock && Math.hypot(e - rock[0], n - rock[1]) < rock[2] ? WATER + 2 : l.ground(e, n));
  writeTerrain(join(dir, "terrain.tif"), ground, { origin: l.rasterOrigin, extent: extent ?? l.extent });
  return join(dir, "place.json");
}

// osmium reads a file ordered by id: nodes, then ways, then relations.
function osm(unsorted, tagged, relations) {
  const ways = [...unsorted].sort((a, b) => a.id - b.id);
  const nodes = [];
  const index = new Map();
  const ref = (p) => {
    const key = `${p[0]},${p[1]}`;
    if (!index.has(key)) {
      index.set(key, nodes.length + 1);
      nodes.push(p);
    }
    return index.get(key);
  };
  const refs = ways.map((w) => w.points.map(ref));
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    "<!-- Synthetic sea-cell test place: hand-written, not real map data. -->",
    '<osm version="0.6" generator="hand-written">',
    ...nodes.map((p, k) => {
      const [lon, lat] = lonLat(p);
      return `  <node id="${k + 1}" lat="${lat}" lon="${lon}"/>`;
    }),
    ...tagged.map((n) => {
      const [lon, lat] = lonLat(n.point);
      return [`  <node id="${n.id}" lat="${lat}" lon="${lon}">`, ...Object.entries(n.tags).map(([key, v]) => `    <tag k="${key}" v="${v}"/>`), "  </node>"].join("\n");
    }),
    ...ways.flatMap((w, k) => [`  <way id="${w.id}">`, ...refs[k].map((r) => `    <nd ref="${r}"/>`), ...Object.entries(w.tags).map(([key, v]) => `    <tag k="${key}" v="${v}"/>`), "  </way>"]),
    ...relations.flatMap((r) => [`  <relation id="${r.id}">`, ...r.members.map(([type, ref, role]) => `    <member type="${type}" ref="${ref}" role="${role}"/>`), ...Object.entries(r.tags).map(([key, v]) => `    <tag k="${key}" v="${v}"/>`), "  </relation>"]),
    "</osm>",
    "",
  ].join("\n");
}
