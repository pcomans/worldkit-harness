// A made-up place for the street objects' build test
// (tests/street-objects-build.test.mjs; docs/CHUNK_FORMAT.md, Street objects): the synthetic
// place's origin (open ocean, no real place), two cells either side of its
// meridian, ground rising gently east and north with a bump under the
// two-way street that its grading cuts.
//
// In plan metres (east, north):
// - w1, a two-way residential street along y 60 (6 m: 57 to 63);
// - w2 and w3, a divided street: two one-way residential carriageways along
//   y 100 and y 108, 8 m apart (a 2 m median from y 103 to 105);
// - w4, a footway along y 50; w12, a footway bridge (a deck) from (60, 20)
//   to (60, 40); w10, a building (30, 70) to (45, 85); w11, a pond (-60,
//   70) to (-40, 90);
// - the objects (OBJECTS), each a node with its tags, and one palette area
//   (PALETTE) over the street's east end: lamps L2, hydrants ochre.

import { writeFileSync } from "node:fs";
import { join } from "node:path";

import { createProjection } from "../../pipeline/lib/projection.mjs";
import { cellOf } from "../../pipeline/lib/quad-grid.mjs";
import { lineLat, lineLon } from "../../pipeline/lib/quad-grid.mjs";
export const ORIGIN = {lon:lineLon(16,54614), lat:lineLat(16,47332)};
import { writeTerrain } from "./synthetic/terrain.mjs";
import { markMadeUp } from "./made-up.mjs";

const projection = createProjection(ORIGIN);
const lonLat = (p) => projection.toLonLat(p).map((v) => Number(v.toFixed(8)));
/** The cell (T2 address) a plan point lies in. */
export const cellAt = (p) => {
  const [lon, lat] = lonLat(p);
  return cellOf(lat, lon);
};
export const EAST_CELL = cellAt([100, 100]);
export const WEST_CELL = cellAt([-100, 100]);
// The survey (its lowest, 16.3 m at the outline's south-west corner, over the water level): a gentle plane and a ridge 1 m high across the street at x 50,
// which its grading cuts; a hollow at (-70, 25) under the water level
// (a dry pit: no water reaches it and the map holds none); a steep hill at (85, 30), rippled, so
// that level 1's ground differs from level 0's on it.
export const WATER_LEVEL_M = 15.8;
const ridge = (east, north) => 1 * Math.exp(-((east - 50) ** 2) / (2 * 6 ** 2) - ((north - 60) ** 2) / (2 * 10 ** 2));
const hollow = (east, north) => -4 * Math.exp(-((east + 70) ** 2 + (north - 25) ** 2) / (2 * 4 ** 2));
const hill = (east, north) => {
  const g = Math.exp(-((east - 85) ** 2 + (north - 30) ** 2) / (2 * 6 ** 2));
  return 6 * g + 0.4 * Math.sin(1.3 * east) * Math.sin(1.1 * north) * g;
};
export const SURVEY = (east, north) => 20 + 0.04 * east + 0.03 * north + ridge(east, north) + hollow(east, north) + hill(east, north);
// North of the hollow's middle, where the survey stands 0.3 m over the water level: a bench's 0.9 m disc there reaches over ground under the water level.
const DRY_EDGE = (() => {
  let [lo, hi] = [0, 6];
  for (let k = 0; k < 60; k += 1) {
    const mid = (lo + hi) / 2;
    if (SURVEY(-70, 25 + mid) < WATER_LEVEL_M + 0.3) lo = mid;
    else hi = mid;
  }
  return Math.round((25 + hi) * 1000) / 1000;
})();
const box = (x0, y0, x1, y1) => [[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]];

export const WAYS = [
  // The streets carry a mapped width (classify.mjs roadWidth reads it as the
  // width): the objects' distances below are measured from 6 m ribbons.
  { id: 1, points: [[-90, 60], [30, 60], [90, 60]], tags: { highway: "residential", name: "Made-up Street", width: "6" } },
  { id: 2, points: [[-90, 100], [90, 100]], tags: { highway: "residential", oneway: "yes", width: "6" } },
  { id: 3, points: [[90, 108], [-90, 108]], tags: { highway: "residential", oneway: "yes", width: "6" } },
  { id: 4, points: [[-90, 50], [90, 50]], tags: { highway: "footway" } },
  { id: 10, points: box(30, 70, 45, 85), tags: { building: "yes" } },
  { id: 11, points: box(-60, 70, -40, 90), tags: { natural: "water" } },
  { id: 12, points: [[60, 20], [60, 40]], tags: { highway: "footway", bridge: "yes", layer: "1" } },
  // A building over the two-way street's north edge (y 62 to 68; the ribbon to y 63).
  { id: 13, points: box(-75, 62, -70, 68), tags: { building: "yes" } },
];
// Each object: its node id, plan point, tags, and what the build makes of it (stands: where, if it is moved: a hydrant, to its curb).
export const OBJECTS = [
  { id: 101, at: [20, 52.5], tags: { amenity: "bench" }, drawn: { kind: 1, variant: 0, heading: 180, flags: 3 } },
  { id: 102, at: [-20, 45], tags: { amenity: "bench", direction: "37", backrest: "no", material: "wood" }, drawn: { kind: 1, variant: 3, heading: 37, flags: 0 } },
  { id: 103, at: [-37, 80], tags: { amenity: "bench" }, drawn: { kind: 1, variant: 0, heading: 270, flags: 3 } },
  { id: 104, at: [37, 77], tags: { amenity: "bench" }, listed: "inside_building" },
  { id: 105, at: [0, 59], tags: { emergency: "fire_hydrant" }, stands: [0, 56.45], drawn: { kind: 2, variant: 0, heading: 0, flags: 3 } },
  { id: 106, at: [10, 104.5], tags: { highway: "street_lamp", lamp_mount: "bent_mast" }, drawn: { kind: 0, variant: 0, heading: 0, flags: 1 } },
  { id: 107, at: [-20, 66], tags: { highway: "street_lamp", lamp_mount: "straight_mast" }, drawn: { kind: 0, variant: 0, heading: 180, flags: 3 } },
  { id: 108, at: [-50, 80], tags: { emergency: "fire_hydrant" }, listed: "on_water" },
  { id: 109, at: [60, 30], tags: { amenity: "bench" }, listed: "on_deck" },
  { id: 110, at: [-80, 30], tags: { amenity: "bench", indoor: "yes" }, listed: "indoor" },
  { id: 111, at: [0, 30], tags: { tourism: "information", information: "board" }, listed: "no_model" },
  { id: 112, at: [5, 30], tags: { man_made: "surveillance" } },
  { id: 113, at: [-0.5, 40], tags: { amenity: "bench" }, drawn: { kind: 1, variant: 0, heading: 0, flags: 3 }, cell: WEST_CELL },
  { id: 114, at: [0.5, 40], tags: { amenity: "bench" }, drawn: { kind: 1, variant: 0, heading: 0, flags: 3 }, cell: EAST_CELL },
  { id: 115, at: [50, 64], tags: { emergency: "fire_hydrant" }, stands: [50, 63.55], drawn: { kind: 2, variant: 0, heading: 180, flags: 3 } },
  { id: 116, at: [80, 65], tags: { emergency: "fire_hydrant" }, stands: [80, 63.55], drawn: { kind: 2, variant: 1, heading: 180, flags: 1 } },
  { id: 117, at: [80, 113.5], tags: { highway: "street_lamp" }, drawn: { kind: 0, variant: 1, heading: 180, flags: 1 } },
  { id: 118, at: [52, 66], tags: { amenity: "bench", backrest: "yes", material: "metal" }, drawn: { kind: 1, variant: 0, heading: 180, flags: 1 } },
  // In the building over the street's edge: both checks hold; the building is first.
  { id: 119, at: [-72.5, 62.5], tags: { highway: "street_lamp" }, listed: "inside_building" },
  // 0.5 m outside the pond: its disc reaches the water.
  { id: 120, at: [-39.5, 75], tags: { amenity: "bench" }, listed: "on_water" },
  // In the hollow under the water level, a dry pit: on its ground.
  { id: 121, at: [-70, 25], tags: { emergency: "fire_hydrant" }, drawn: { kind: 2, variant: 0, heading: 0, flags: 3 }, pit: true },
  // On the hollow's side, 0.3 m over the water level: dry round it too.
  { id: 122, at: [-70, DRY_EDGE], tags: { amenity: "bench" }, drawn: { kind: 1, variant: 0, heading: 0, flags: 3 } },
  // On the steep hill (over 1 in 2 here): its level-0 and level-1 heights each its own tile's ground.
  { id: 123, at: [80, 30], tags: { highway: "street_lamp", lamp_mount: "bent_mast" }, drawn: { kind: 0, variant: 0, heading: 0, flags: 1 }, steep: true },
  // In the roadway, as the map says: not moved to the curb.
  { id: 124, at: [-30, 60.5], tags: { emergency: "fire_hydrant", "fire_hydrant:position": "lane" }, listed: "on_carriageway" },
];
export const PALETTE = [{ name: "east-end", outline: box(70, 55, 95, 115).slice(0, -1), street_lamp: "L2", fire_hydrant: "ochre" }];

const xmlTags = (tags) => Object.entries(tags).map(([k, v]) => `    <tag k="${k}" v="${v}"/>`);
function osm(source) {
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
  const ways = source.map((w) => ({ ...w, refs: w.points.map(ref) }));
  const node = (id, p, tags = {}) => {
    const [lon, lat] = lonLat(p);
    const lines = xmlTags(tags);
    return lines.length ? [`  <node id="${id}" lat="${lat}" lon="${lon}">`, ...lines, "  </node>"].join("\n") : `  <node id="${id}" lat="${lat}" lon="${lon}"/>`;
  };
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    "<!-- Made-up place for the street objects' tests: hand-written, not real map data. -->",
    '<osm version="0.6" generator="hand-written">',
    ...nodes.map((p, k) => node(k + 1, p)),
    ...OBJECTS.map((o) => node(o.id, o.at, o.tags)),
    ...ways.flatMap((w) => [`  <way id="${w.id}">`, ...w.refs.map((r) => `    <nd ref="${r}"/>`), ...xmlTags(w.tags), "  </way>"]),
    "</osm>",
    "",
  ].join("\n");
}

/** Writes the place into dir (place.json, place.osm, terrain.tif); returns the place file's path. With { palette: false }, no object_palette. */
export function writeObjectsPlace(dir, { palette = true, ways = WAYS } = {}) {
  const place = {
    id: "objects-test", display_name: "Made-up street objects place", origin: ORIGIN,
    clip_polygon: box(-100, 10, 100, 125).slice(0, -1).map(lonLat),
    osm: "place.osm", terrain: "terrain.tif", terrain_grid_m: 1, water_level_m: WATER_LEVEL_M,
    ...(palette ? { object_palette: PALETTE.map((a) => ({ ...a, outline: a.outline.map(lonLat) })) } : {}),
  };
  writeFileSync(join(dir, "place.json"), `${JSON.stringify(place, null, 1)}\n`);
  markMadeUp(dir, "tests/fixtures/objects-place.mjs");
  writeFileSync(join(dir, "place.osm"), osm(ways));
  writeTerrain(join(dir, "terrain.tif"), SURVEY, { origin: ORIGIN, extent: { halfEastM: 240, halfNorthM: 300, pixelM: 1 } });
  return join(dir, "place.json");
}
