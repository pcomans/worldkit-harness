// A synthetic benchmark place: a square of row-house blocks on a 25 % hill,
// 700 m wide with 7 × 7 blocks by default. Blocks between 10 m streets with
// 2 m sidewalks on both sides, about 50 row houses around each block, the
// middle block a park with paths, and a residential landuse polygon under
// everything. The street grid is turned 12° from north, as real grids are,
// so no boundary runs along a terrain grid line.

import { writeFileSync } from "node:fs";
import { join } from "node:path";

import { createProjection } from "../../pipeline/lib/projection.mjs";
import { writeTerrain } from "../fixtures/synthetic/terrain.mjs";

const ORIGIN = Object.freeze({ lon: -30, lat: 40 });
const STREET_WIDTH_M = 10;
const SIDEWALK_WIDTH_M = 2;
const HOUSE_WIDTH_M = 5.6;
const HOUSE_DEPTH_M = 14;
const TURN = (12 * Math.PI) / 180;

// A 25 % slope rising to the north-east with a round hill on it.
export function rowHouseElevation(east, north) {
  return 60 + 0.25 * (east * 0.8 + north * 0.6) + 12 * Math.exp(-((east - 120) ** 2 + (north + 80) ** 2) / (2 * 140 ** 2));
}

// Street-grid coordinates (u along the streets, v across) to plan metres.
const plan = ([u, v]) => [u * Math.cos(TURN) - v * Math.sin(TURN), u * Math.sin(TURN) + v * Math.cos(TURN)];
const rectangle = (u0, v0, u1, v1) => [[u0, v0], [u1, v0], [u1, v1], [u0, v1]].map(plan);

function osmXml(projection, halfSizeM, blocks) {
  const pitchM = (2 * halfSizeM) / blocks; // street centre to street centre
  const parkBlock = Math.floor(blocks / 2);
  const nodes = [];
  const ways = [];
  const node = (point, tags = {}) => {
    const [lon, lat] = projection.toLonLat(point);
    nodes.push({ id: nodes.length + 1, lon, lat, tags });
    return nodes.length;
  };
  const way = (points, tags, closed = false) => {
    const refs = points.map((point) => node(point));
    ways.push({ id: ways.length + 1, refs: closed ? [...refs, refs[0]] : refs, tags });
  };

  // Streets run past the place's edge, as real ones do.
  const reach = halfSizeM + 30;
  const lines = Array.from({ length: blocks + 1 }, (_, k) => -halfSizeM + k * pitchM);
  const along = (fixed, axis) => [-reach, ...lines, reach].map((t) => (axis === "u" ? [t, fixed] : [fixed, t]));
  for (const axis of ["u", "v"]) {
    for (const line of lines) {
      way(along(line, axis).map(plan), { highway: "residential", width: String(STREET_WIDTH_M) });
      for (const side of [-1, 1]) {
        const offset = line + side * (STREET_WIDTH_M + SIDEWALK_WIDTH_M) / 2;
        way(along(offset, axis).map(plan), { footway: "sidewalk", highway: "footway" });
      }
    }
  }

  way(rectangle(-reach, -reach, reach, reach), { landuse: "residential" }, true);

  const inner = STREET_WIDTH_M / 2 + SIDEWALK_WIDTH_M;
  for (let bu = 0; bu < blocks; bu += 1) {
    for (let bv = 0; bv < blocks; bv += 1) {
      const [u0, v0] = [lines[bu] + inner, lines[bv] + inner];
      const [u1, v1] = [lines[bu + 1] - inner, lines[bv + 1] - inner];
      if (bu === parkBlock && bv === parkBlock) {
        way(rectangle(u0, v0, u1, v1), { leisure: "park", name: "Square" }, true);
        const [mu, mv] = [(u0 + u1) / 2, (v0 + v1) / 2];
        way([[u0, v0], [u1, v1]].map(plan), { highway: "footway" });
        way([[u0, v1], [u1, v0]].map(plan), { highway: "footway" });
        const ring = Array.from({ length: 24 }, (_, step) => {
          const angle = (step * Math.PI) / 12;
          return plan([mu + 25 * Math.cos(angle), mv + 25 * Math.sin(angle)]);
        });
        way(ring, { highway: "path" }, true);
        continue;
      }
      // Houses along the u sides span the block; the v sides fit between them.
      const across = Math.floor((u1 - u0) / HOUSE_WIDTH_M);
      const between = Math.floor((v1 - v0 - 2 * HOUSE_DEPTH_M) / HOUSE_WIDTH_M);
      for (let n = 0; n < across; n += 1) {
        const a = u0 + n * HOUSE_WIDTH_M;
        way(rectangle(a, v0, a + HOUSE_WIDTH_M, v0 + HOUSE_DEPTH_M), { building: "house", "building:levels": "3" }, true);
        way(rectangle(a, v1 - HOUSE_DEPTH_M, a + HOUSE_WIDTH_M, v1), { building: "house", "building:levels": "3" }, true);
      }
      for (let n = 0; n < between; n += 1) {
        const b = v0 + HOUSE_DEPTH_M + n * HOUSE_WIDTH_M;
        way(rectangle(u0, b, u0 + HOUSE_DEPTH_M, b + HOUSE_WIDTH_M), { building: "house", "building:levels": "2" }, true);
        way(rectangle(u1 - HOUSE_DEPTH_M, b, u1, b + HOUSE_WIDTH_M), { building: "house", "building:levels": "2" }, true);
      }
    }
  }

  const tags = (entries) => Object.entries(entries).map(([k, v]) => `<tag k="${k}" v="${v}"/>`).join("");
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<osm version="0.6" generator="worldkit benchmark">',
    ...nodes.map(({ id, lon, lat, tags: t }) => `  <node id="${id}" lat="${lat.toFixed(9)}" lon="${lon.toFixed(9)}">${tags(t)}</node>`),
    ...ways.map(({ id, refs, tags: t }) => `  <way id="${id}">${refs.map((ref) => `<nd ref="${ref}"/>`).join("")}${tags(t)}</way>`),
    "</osm>",
    "",
  ].join("\n");
}

// Writes place.json, place.osm and terrain.tif into `dir`; returns the
// place.json path and the number of buildings. sizeM: the side of the
// square; blocks: how many blocks along it.
export function writeRowHousePlace(dir, { terrainGridM, chunkSizeM, sizeM = 700, blocks = 7 }) {
  const halfSizeM = sizeM / 2;
  const projection = createProjection(ORIGIN);
  const xml = osmXml(projection, halfSizeM, blocks);
  writeFileSync(join(dir, "place.osm"), xml);
  // 330 m past the place: wide enough for every chunk it touches (up to
  // 128 m chunks), plus the margin.
  const halfExtentM = halfSizeM + 330;
  writeTerrain(join(dir, "terrain.tif"), rowHouseElevation, { origin: ORIGIN, extent: { halfEastM: halfExtentM, halfNorthM: halfExtentM, pixelM: 1 } });
  const clip = rectangle(-halfSizeM, -halfSizeM, halfSizeM, halfSizeM)
    .map((point) => projection.toLonLat(point).map((value) => Number(value.toFixed(9))));
  const place = {
    id: "row-house-benchmark",
    display_name: "Row-house benchmark",
    origin: ORIGIN,
    clip_polygon: clip,
    osm: "place.osm",
    terrain: "terrain.tif",
    terrain_grid_m: terrainGridM,
    chunk_size_m: chunkSizeM,
    water_level_m: "none",
  };
  const path = join(dir, "place.json");
  writeFileSync(path, `${JSON.stringify(place, null, 2)}\n`);
  return { path, buildings: (xml.match(/k="building"/gu) ?? []).length };
}
