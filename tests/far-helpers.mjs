// Far-level test helpers shared by tests/far-levels.test.mjs and
// tests/far-bound.test.mjs.

import { intersect } from "../pipeline/lib/booleans.mjs";
import { FAR_LEVELS, levelLayers, levelSea } from "../pipeline/lib/far-levels.mjs";
import { EDGE_BAND_MM } from "../pipeline/lib/far-mesh.mjs";
import { area, bounds, canonicalMultiPolygon } from "../pipeline/lib/geometry.mjs";
import { buildQuarters } from "../pipeline/lib/slice.mjs";
import { keepOffMm } from "../pipeline/lib/tiles3d-write.mjs";
import { round3 } from "../pipeline/lib/util.mjs";
import { meshTriangles } from "./reader.mjs";

/**
 * A far level's tiles from the meshing code the real build's coarse levels
 * share (build-slice.mjs, levels 3 and 4), for tests of that code on
 * hand-made grounds. Not the real build's driver: its own square tiles,
 * the plain survey and the settings given; the driver itself is checked on
 * the real build (tests/synthetic-build.test.mjs). The level's layers (levelLayers, its
 * sea a layer of its own, cut to the place), one partition and shared
 * borders over every tile, each tile meshed as a group of one unit
 * (slice.mjs buildQuarters), its borders simplified by the level's own
 * tolerance. Tiles are squares of the level's tile_chunks × chunkCells
 * survey cells on a grid from the plan's origin, every one the place's box
 * meets. Calls write(tile) with { number, x, z, tile_chunks, size_m,
 * palette, mesh: { vertices: [{ point (mm from the tile's south-west
 * corner), height }], triangles: [{ palette, corners }] } } for each tile
 * with ground in the place (the sea outside the place, which the real
 * build draws flat, and its skirt left out: what lies inside the place is
 * what the checks read). Returns { worst }: the farthest a tile's ground
 * lies off the survey, in vertical tolerances. level: a far level's
 * settings (FAR_LEVELS); number: its number; clip: the place (plan
 * metres); layers: levelLayers'; gridM: the survey's spacing; chunkCells:
 * survey cells per chunk; surface: { vertexElevation(i, j) }; water: the
 * water level or null; keepOffOf(rect): a tile's keep-off [west, south,
 * east, north] mm (its rectangle's own lines' by default: a made-up square
 * has no tile address).
 */
export function buildLevelTiles({ level, number, clip, layers, gridM, chunkCells, surface, water, write, keepOffOf = (rect) => keepOffMm(rect, rect) }) {
  const size = Math.round(level.tile_chunks * chunkCells * gridM * 1000);
  const box = bounds(clip);
  const squares = [];
  for (let y = Math.floor((box.min_y * 1000) / size); y * size < box.max_y * 1000; y += 1) {
    for (let x = Math.floor((box.min_x * 1000) / size); x * size < box.max_x * 1000; x += 1) squares.push([x, y]);
  }
  const units = squares.map(([x, y]) => ({ name: `${x},${y}`, rect: [x * size, y * size, (x + 1) * size, (y + 1) * size] }));
  // Made-up squares with no tile address: each its own lines (tiles3d-write.mjs keepOffMm), or keepOffOf's.
  const groups = units.map((unit, k) => ({ name: unit.name, rect: unit.rect, keepOff: keepOffOf(unit.rect), members: [{ unit: k, label: "full" }], levels: [{ ...level, level: number }] }));
  const sliced = layers.filter((layer) => !layer.bands).map((layer) => ({ id: layer.id, polygons: layer.parts.flat() }));
  const sea = layers.find((layer) => layer.bands);
  if (sea) sliced.unshift({ id: "sea", polygons: intersect([...sea.bands].flatMap((band) => band.parts.flat()), clip) });
  const summary = { worst: 0 };
  buildQuarters({
    quarters: units, clip, gridM, surface, water, layers: sliced, levels: [], borderVerticalM: level.vertical_tolerance_m, groups,
    onGroup: (k, [built]) => {
      const part = built.parts.full;
      if (!part) return;
      summary.worst = Math.max(summary.worst, part.worst);
      const [x, y] = squares[k];
      const kept = part.triangles.filter((t) => t.key !== "sea:outside" && t.key !== "skirt");
      if (kept.length === 0) return;
      const used = [...new Set(kept.map((t) => t.key))].sort();
      const index = new Map();
      const vertices = [];
      const triangles = kept.map(({ key, corners }) => ({
        palette: used.indexOf(key),
        corners: corners.map((v) => {
          if (!index.has(v)) {
            index.set(v, vertices.length);
            const { point, height } = part.vertices[v];
            vertices.push({ point: [point[0] - x * size, point[1] - y * size], height });
          }
          return index.get(v);
        }),
      }));
      write({ number, x, z: -y - 1, tile_chunks: level.tile_chunks, size_m: size / 1000, palette: used.map((key) => ({ key, material: key })), mesh: { vertices, triangles } });
    },
  });
  return summary;
}

export const road = (key, roadClass, width, line) => ({ road_class: roadClass, width_m: width, feature: { source_key: key, line } });

export const orient = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);

// A written tile's triangles as the reader gives them: { key, mm, points }.
export function trianglesOf(tile) {
  const sizeMm = Math.round(tile.size_m * 1000);
  const positions = tile.mesh.vertices.map(({ point: [east, north], height }) => [east, Math.round(height * 1000), sizeMm - north]);
  const groups = tile.palette.map((_, entry) => tile.mesh.triangles.filter((triangle) => triangle.palette === entry).length);
  const indices = [...tile.mesh.triangles].sort((a, b) => a.palette - b.palette).map((triangle) => triangle.corners);
  return meshTriangles({ positions, groups, indices }, tile.x, tile.z, tile.size_m).map((triangle) => ({ ...triangle, key: tile.palette[triangle.palette].key }));
}

// Grounds for buildNoisy, from the seed's phases and slope and a tile
// edge E (a multiple of 32 m: every level's tiles have one there or
// nearby): (i, j) -> the survey at grid vertex (i, j), around a water level
// of 0. The first five are the reviewer's; the rest are the third
// re-check's, set to break the far mesher at the water and at tile edges.
const noise = (i, j, phase = 0) => (Math.sin(i * 12.9898 + j * 78.233 + phase) * 43758.5453) % 1;
const GROUNDS = {
  // A sloping, rippled survey with lidar-like noise.
  noisy: (phase, slope) => (i, j) => -3 + slope * i + 1.5 * Math.sin(i / 11 + phase[0]) * Math.cos(j / 13 + phase[1]) + 0.3 * noise(i, j, phase[2]),
  // A steep valley whose rippled sides run in and out of the water.
  steep: (phase) => (i, j) => -20 + 0.8 * Math.abs(i - 128) * (1 + 0.3 * Math.sin(j / 9 + phase[0])) * 0.3 + 6 * Math.sin(i / 7 + phase[1]) * Math.cos(j / 5) + 0.3 * noise(i, j, phase[2]),
  // The noisy ground in terraces 2 m apart, with a little noise.
  stepped: (phase, slope) => (i, j) => 2 * Math.floor((GROUNDS.noisy(phase, slope)(i, j) * 1.5) / 2) + 0.05 * noise(i, j),
  // A cliff dropping 15 m straight into the water along a winding foot.
  cliff: (phase) => (i, j) => (i < 140 + 25 * Math.sin(j / 23 + phase[0]) ? -6 + 0.3 * noise(i, j, phase[2]) : 9 + 0.05 * i + 1.5 * Math.sin(j / 17 + phase[1]) + 0.3 * noise(i, j, phase[2])),
  // Flat made ground behind a straight seawall 4.5 m high, the water at its foot.
  seawall: (phase) => (i, j) => (i + 0.35 * j < 150 + 10 * Math.sin(phase[0]) ? -2.5 + 0.1 * noise(i, j, phase[2]) : 2 + 0.002 * j + 0.05 * noise(i, j, phase[2])),
  // A cliff whose foot runs exactly along the tile edge x = E.
  edgecliff: (phase, slope, E) => (i, j) => (i < E ? -5 + 0.3 * noise(i, j, phase[2]) : 8 + 0.3 * noise(i, j, phase[2]) + 0.02 * j),
  // A shore exactly along the tile edge x = E: the survey there is at the water.
  edgeshore: (phase, slope, E) => (i, j) => (i - E) * (0.3 + 0.2 * Math.sin(j / 7 + phase[0])) + (i === E ? 0 : 0.05 * noise(i, j, phase[2])),
  // A seawall along the tile edge y = E.
  edgewall: (phase, slope, E) => (i, j) => (j <= E ? -3 + 0.1 * noise(i, j, phase[2]) : 4 + 0.1 * noise(i, j, phase[2])),
  // Steep-sided ponds about 12 m across centred on the tile corners.
  cornerpond: (phase) => (i, j) => {
    const r = Math.hypot(((i + 16) % 32) - 16, ((j + 16) % 32) - 16);
    return r < 6 + 2 * Math.sin(phase[0] + i) ? -4 + 0.2 * noise(i, j, phase[2]) : 3 + 0.1 * r + 0.3 * noise(i, j, phase[2]);
  },
  // Ponds of one or a few survey vertices everywhere, some a centimetre deep.
  tinyponds: (phase) => (i, j) => {
    const v = noise(i, j, phase[2]);
    return v > 0.93 ? -1.5 : v < -0.97 ? -0.01 : 1 + 0.5 * Math.sin(i / 9 + phase[0]) + 0.2 * v;
  },
  // Ground at the water: many survey vertices exactly at it, many a
  // millimetre or a few above or below.
  zeroflat: (phase) => (i, j) => {
    const v = noise(i, j, phase[2]);
    return v > 0.5 ? 0 : v > 0 ? 0.001 * Math.round(v * 10) : v > -0.3 ? -0.001 : 2 * v + 0.6 * Math.sin(i / 10);
  },
  // Shallow water with 12 m lidar spikes.
  spikes: (phase) => (i, j) => (noise(i, j, phase[2]) > 0.97 ? 12 : -0.2 + 0.4 * Math.sin(i / 5 + phase[0]) * Math.cos(j / 6)),
};
export const GROUND_KINDS = Object.keys(GROUNDS);

// A noisy place in the reviewer's fuzz style: a survey around a water level
// of 0 (`ground`, one of GROUND_KINDS), a few random roads and areas, and a
// road and an area edge along the tile edge x = E, built through
// buildLevelTiles (the shared coarse-level mesher). Returns per
// level { level, tiles, layers, report } (report: buildLevelTiles'), plus
// the survey.
export function buildNoisy(seed, { levels = FAR_LEVELS, ground = "noisy" } = {}) {
  let state = seed;
  const random = () => ((state = (state * 1103515245 + 12345) % 2147483648) / 2147483648);
  const phase = [random() * 9, random() * 9, random() * 9];
  const slope = 0.02 + random() * 0.1;
  const E = 32 * (1 + (seed % 4));
  const heights = new Map();
  const at = GROUNDS[ground](phase, slope, E);
  const vertex = (i, j) => {
    const key = `${i},${j}`;
    if (!heights.has(key)) heights.set(key, round3(at(i, j)));
    return heights.get(key);
  };
  const place = canonicalMultiPolygon([[[[1.3, 2.7], [250.1, 0.4], [255.3, 250.8], [3.1, 248.2]]]]);
  const noisyRoads = Array.from({ length: 6 }, (_, r) => {
    const line = [[random() * 260 - 5, random() * 260 - 5]];
    for (let k = 0; k < 4; k += 1) line.push([line.at(-1)[0] + random() * 80 - 40, line.at(-1)[1] + random() * 80 - 40]);
    return road(`w${r}`, random() < 0.5 ? "vehicle" : "pedestrian", [2, 3, 4, 6, 8][Math.floor(random() * 5)], line);
  });
  noisyRoads.push(road("wshore", "vehicle", 6, [[2, E + 0.0004], [120, E - 0.0003], [250, E + 7]]), road("wedge", "pedestrian", 3, [[E, 3], [E, 247]]));
  const areas = Array.from({ length: 6 }, (_, a) => {
    const [cx, cy, radius] = [random() * 240, random() * 240, 3 + random() * 40];
    return { feature: { source_key: `a${a}` }, shape: canonicalMultiPolygon([[Array.from({ length: 7 }, (_, k) => [cx + radius * (0.6 + 0.4 * random()) * Math.cos((k * 2 * Math.PI) / 7), cy + radius * (0.6 + 0.4 * random()) * Math.sin((k * 2 * Math.PI) / 7)])]]) };
  });
  areas.push({ feature: { source_key: "aedge" }, shape: canonicalMultiPolygon([[[[E - 20, 10], [E, 10], [E, 200], [E - 20, 200]]]]) });
  areas.forEach((entry) => (entry.size = area(entry.shape)));
  areas.sort((a, b) => a.size - b.size);
  const noisySurface = { vertexElevation: vertex };
  return {
    vertex,
    levels: levels.map((level, index) => {
      const tiles = [];
      const layers = levelLayers(level, { turning: new Set(), sea: levelSea(noisySurface, place, 1, 0, 16, level, 32 * level.tile_chunks), roads: noisyRoads, areas });
      const report = buildLevelTiles({
        level, number: index + 1, clip: place, layers, gridM: 1, chunkCells: 32, surface: noisySurface, water: 0, write: (tile) => tiles.push(tile),
      });
      return { level, tiles, layers, report };
    }),
  };
}

// The survey surface (vertex(i, j) at grid vertices 1 m apart, split from
// south-west to north-east) at a plan point.
export function surveyAt(vertex, east, north) {
  const [i, j] = [Math.floor(east), Math.floor(north)];
  const [u, v] = [east - i, north - j];
  return u >= v ? (1 - u) * vertex(i, j) + (u - v) * vertex(i + 1, j) + v * vertex(i + 1, j + 1)
    : (1 - v) * vertex(i, j) + (v - u) * vertex(i, j + 1) + u * vertex(i + 1, j + 1);
}

// The worst distance, in the level's vertical tolerances, between a level's
// ground and the survey, sampled every quarter of a survey cell inside each
// triangle, and along its edges every eighth and wherever they cross a
// survey edge (where the survey bends): points between survey vertices,
// where a long thin triangle can stray. { inside, edge }: farther than
// EDGE_BAND_MM from the tile's square, and nearer.
export function worstError(tiles, level, vertex) {
  const worst = { inside: { ratio: 0 }, edge: { ratio: 0 }, points: 0 };
  const band = EDGE_BAND_MM / 1000;
  for (const tile of tiles) {
    for (const { key, mm, points } of trianglesOf(tile)) {
      // Water lies flat at the water level, not on the survey.
      if (key === "sea") continue;
      const [a, b, c] = mm.map((p) => p.map((value) => value / 1000));
      const y = points.map((p) => p[1]);
      const area2 = orient(a, b, c);
      const size = tile.size_m;
      const check = (p) => {
        const w = [orient(b, c, p), orient(c, a, p), orient(a, b, p)];
        if (w.some((value) => value < -1e-9)) return;
        const error = Math.abs((w[0] * y[0] + w[1] * y[1] + w[2] * y[2]) / area2 - surveyAt(vertex, ...p));
        const near = [p[0] - tile.x * size, p[1] + (tile.z + 1) * size].some((value) => value < band || value > size - band);
        const which = near ? worst.edge : worst.inside;
        worst.points += 1;
        if (error / level.vertical_tolerance_m > which.ratio) Object.assign(which, { ratio: error / level.vertical_tolerance_m, at: p });
      };
      const [xs, ys] = [[a[0], b[0], c[0]], [a[1], b[1], c[1]]];
      for (let i = Math.ceil(Math.min(...xs) * 4); i <= Math.max(...xs) * 4; i += 1) {
        for (let j = Math.ceil(Math.min(...ys) * 4); j <= Math.max(...ys) * 4; j += 1) check([i / 4, j / 4]);
      }
      for (const [p, q] of [[a, b], [b, c], [c, a]]) {
        const steps = Math.ceil(Math.hypot(q[0] - p[0], q[1] - p[1]) * 8);
        const at = (t) => [p[0] + t * (q[0] - p[0]), p[1] + t * (q[1] - p[1])];
        for (let k = 0; k <= steps; k += 1) check(at(k / steps));
        // Its crossings with the survey's grid lines and diagonals.
        for (const [from, to] of [[p[0], q[0]], [p[1], q[1]], [p[0] - p[1], q[0] - q[1]]]) {
          for (let line = Math.ceil(Math.min(from, to)); line <= Math.max(from, to) && from !== to; line += 1) check(at((line - from) / (to - from)));
        }
      }
    }
  }
  return worst;
}

// A noisy place's levels within their vertical tolerance of the survey
// everywhere farther than EDGE_BAND_MM from a tile's square, and within
// twice it nearer (docs/SHAPES.md, The bound), as the build reports.
export function assertWithinTolerance(seed, { vertex, levels }, assert) {
  for (const { level, tiles, report } of levels) {
    const tolerance = level.vertical_tolerance_m;
    const { inside, edge, points } = worstError(tiles, level, vertex);
    // A level with no land measured is no check.
    assert.ok(tiles.length > 0 && points > 1000, `seed ${seed}: ${tiles.length} tiles, ${points} points measured`);
    // The heights are whole millimetres (and the ratio a double).
    assert.ok(inside.ratio * tolerance <= tolerance + 0.0005 + 1e-9, `seed ${seed}: ${(inside.ratio * tolerance).toFixed(3)} m off the survey at ${inside.at}, tolerance ${tolerance} m`);
    assert.ok(edge.ratio * tolerance <= 2 * tolerance + 0.0005 + 1e-9, `seed ${seed}: ${(edge.ratio * tolerance).toFixed(3)} m off the survey at ${edge.at}, by the tile's edge`);
    assert.ok(report.worst <= 2, `seed ${seed}: the build reports ${report.worst} tolerances`);
  }
}

// The vertices of a tile's triangle edges that lie on one of its square's
// sides, in absolute plan millimetres along that side: Map "axis:line" ->
// { spans: [[from, to]], heights: Map position -> height }.
export function sideLines(tile) {
  const size = Math.round(tile.size_m * 1000);
  const [west, south] = [tile.x * size, -(tile.z + 1) * size];
  const lines = new Map();
  for (const { corners } of tile.mesh.triangles) {
    for (let k = 0; k < 3; k += 1) {
      const [p, q] = [corners[k], corners[(k + 1) % 3]].map((i) => tile.mesh.vertices[i]);
      for (const [axis, along, origin, other] of [[0, 1, west, south], [1, 0, south, west]]) {
        if (p.point[axis] !== q.point[axis] || (p.point[axis] !== 0 && p.point[axis] !== size)) continue;
        const id = `${axis}:${origin + p.point[axis]}`;
        if (!lines.has(id)) lines.set(id, { spans: [], heights: new Map() });
        const line = lines.get(id);
        const [a, b] = [other + p.point[along], other + q.point[along]];
        line.spans.push([Math.min(a, b), Math.max(a, b)]);
        line.heights.set(a, p.height);
        line.heights.set(b, q.height);
      }
    }
  }
  return lines;
}

// Every vertex one tile has on a side it shares with another tile, where
// the other has ground along that side, is a vertex of the other too, at
// the same height to the bit: no T-junction, no crack. Returns how many
// vertices were compared.
export function assertSharedEdges(assert, tiles, label) {
  let compared = 0;
  const lines = tiles.map((tile) => ({ tile, lines: sideLines(tile) }));
  for (const a of lines) {
    for (const b of lines) {
      if (a === b) continue;
      for (const [id, mine] of a.lines) {
        const theirs = b.lines.get(id);
        if (!theirs) continue;
        for (const [position, height] of mine.heights) {
          if (!theirs.spans.some(([from, to]) => position > from && position < to) && !theirs.heights.has(position)) continue;
          compared += 1;
          assert.ok(theirs.heights.has(position), `${label}: tile ${a.tile.x},${a.tile.z} has a vertex at ${position} on ${id} inside an edge of tile ${b.tile.x},${b.tile.z}`);
          assert.equal(theirs.heights.get(position), height, `${label}: tiles ${a.tile.x},${a.tile.z} and ${b.tile.x},${b.tile.z} differ in height at ${position} on ${id}`);
        }
      }
    }
  }
  return compared;
}
