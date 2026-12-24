#!/usr/bin/env node
// Fuzz of the ground partition, adapted from an independent review: random
// clip polygons, road ribbons and areas on 1 and 4 m grids with 64 and
// 128 m chunks, many of their vertices a hair off grid lines. Each trial
// checks that every chunk's ground tiles its part of the clip polygon (no
// overlap, no crack, the right area) and that each layer shows the area
// precedence gives it, measured without a polygon library (shownAreas,
// tests/helpers.mjs), to within the millimetre rounding along the outlines
// it can have. That is too loose to see a whole cell taken by the wrong side of
// a boundary under a millimetre inside it; tests/coverage.test.mjs checks
// that case exactly. A second fuzz (fuzzDenseWays) draws densely noded
// ways: arcs with nodes 0.1 to 1 m apart and millimetre jitter, and
// zigzags, whose many nearly collinear ribbon parts overlap in every cell.
// Every trial's partition is also meshed as far tiles (far-mesh.mjs, one
// tile per chunk, each on its own) and checked: counter-clockwise
// triangles, and each owner's area kept to within its boundary times the
// outline tolerance. (Neighbouring tiles share their edges through the
// shared borders of slice.mjs buildQuarters, checked on its own path:
// tests/far-*.test.mjs, tests/slice.test.mjs.)
// npm test runs a few trials of one seed of each (tests/fuzz.test.mjs);
// npm run fuzz runs more. It also builds every far level of noisy places
// of each kind of ground (tests/far-helpers.mjs, GROUND_KINDS) and checks
// their vertical bound (assertWithinTolerance); npm test builds one seed
// of the noisy kind (tests/far-bound.test.mjs) and the first level of one
// of each wet kind (tests/far-shore.test.mjs):
//
//   node tests/bench/fuzz.mjs [seed] [trials]     default: 1 20 (and a
//                                                 quarter as many dense;
//                                                 far seeds 3, 7, 9, 12
//                                                 from seed 1, else seed
//                                                 to seed + 3)

import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";

import { canonicalMultiPolygon, rectangle, ribbonParts } from "../../pipeline/lib/geometry.mjs";
import { OUTSIDE, createSurvey, meshTile } from "../../pipeline/lib/far-mesh.mjs";
import { partitionGround } from "../../pipeline/lib/ground-partition.mjs";
import { round3 } from "../../pipeline/lib/util.mjs";
import { tiledUnionArea } from "../area-check.mjs";
import { GROUND_KINDS, assertWithinTolerance, buildNoisy } from "../far-helpers.mjs";
import { assertTiles, inConvex, outlineLength, partitionChunkTriangles, shownAreas } from "../helpers.mjs";

const OFFSETS = [0, 1e-9, -1e-9, 2e-8, 1e-7, -1e-7, 5e-7, -9e-7, 1.1e-6, 4e-4, -4e-4, 6e-4, -6e-4, 9.9e-4, 1e-3, -1.4e-3];
const doubledArea = ([a, b, c]) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);

function generator(seed) {
  let state = seed;
  const random = () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 2 ** 32;
  };
  return { random, pick: (values) => values[Math.floor(random() * values.length)] };
}

// Partitions the layers and checks that every chunk's ground tiles its
// part of the clip polygon; returns the area each layer shows.
function tiledAreas(label, { clip, layers, g, S }) {
  const result = partitionGround({ clip, layers, gridM: g, chunkCells: S / g });
  meshChecks(label, result, g, S);
  const shown = new Map();
  for (const [chunkKey, chunk] of result.chunks) {
    const triangles = partitionChunkTriangles(chunk, g).map(({ id, mm }) => ({ id, corners: mm.map((point) => point.map((value) => value / 1000)) }));
    assertTiles(triangles.map(({ corners }) => corners), inConvex(clip, rectangle(chunk.x * S, -(chunk.z + 1) * S, (chunk.x + 1) * S, -chunk.z * S)[0][0]), `${label} chunk ${chunkKey}`);
    for (const { id, corners } of triangles) shown.set(id, (shown.get(id) ?? 0) + doubledArea(corners) / 2);
  }
  return shown;
}

// The far mesher on a partition, each chunk a tile, on a rippled slope:
// throws on a triangle that is not counter-clockwise, or an owner whose
// area moves more than its boundary's length times the outline tolerance
// (OUTLINE_MM) from the partition's.
const OUTLINE_MM = 500;
function meshChecks(label, { chunks }, g, S) {
  const [cells, G] = [S / g, Math.round(g * 1000)];
  const isGround = (owner) => owner !== OUTSIDE;
  const height = (i, j) => round3(30 + 0.1 * i * g + 2 * Math.sin((i * g) / 9) * Math.cos((j * g) / 7));
  for (const [at, tile] of chunks) {
    const heights = new Float64Array((cells + 1) ** 2);
    const [i0, j0] = [tile.x * cells, -(tile.z + 1) * cells];
    for (let j = 0; j <= cells; j += 1) for (let i = 0; i <= cells; i += 1) heights[j * (cells + 1) + i] = height(i0 + i, j0 + j);
    const mesh = meshTile({ tile, cells, G, isGround, keepsShape: () => false, survey: createSurvey(heights, cells, G), outlineMm: OUTLINE_MM, verticalM: 0.15 });
    if (mesh.beyond) throw new Error(`${label} tile ${at}: ${mesh.beyond.text}`);
    // Areas (doubled mm²) and boundary lengths (mm) by owner, mesh and partition.
    const meshArea = new Map();
    const edges = new Map();
    for (const { owner, corners } of mesh.triangles) {
      const [a, b, c] = corners.map((i) => mesh.vertices[i].point);
      const doubled = doubledArea([a, b, c]);
      if (doubled <= 0) throw new Error(`${label} tile ${at}: a triangle not counter-clockwise`);
      meshArea.set(owner, (meshArea.get(owner) ?? 0) + doubled);
      for (const [p, q] of [[a, b], [b, c], [c, a]]) edges.set(`${p}>${q}`, { p, q, owner });
    }
    const boundary = new Map();
    for (const { p, q, owner } of edges.values()) {
      if (edges.get(`${q}>${p}`)?.owner === owner) continue;
      boundary.set(owner, (boundary.get(owner) ?? 0) + Math.hypot(q[0] - p[0], q[1] - p[1]));
    }
    const partitionArea = new Map();
    for (const { id, mm } of partitionChunkTriangles(tile, g)) {
      const index = tile.owners.indexOf(id);
      partitionArea.set(index, (partitionArea.get(index) ?? 0) + doubledArea(mm));
    }
    for (const [owner, doubled] of partitionArea) {
      const moved = Math.abs((meshArea.get(owner) ?? 0) - doubled) / 2;
      if (moved > OUTLINE_MM * (boundary.get(owner) ?? 0) + 1) throw new Error(`${label} tile ${at}: ${tile.owners[owner]} moved ${moved / 1e6} m²`);
    }
  }
}

// Runs `trials` trials from `seed`; returns a message per failed trial.
export function fuzzGround(seed, trials) {
  const { random, pick } = generator(seed);
  const onGrid = (g, width) => Math.round((random() * width) / g) * g + pick(OFFSETS);

  const randomLine = (g, width) => {
    if (random() < 0.3) { // shallow, nearly along a grid line
      const y = onGrid(g, width);
      const [x0, x1] = [random() * width * 0.3, width * (0.6 + random() * 0.4)];
      const slope = pick([0, 1e-6, 1e-4, 3e-3, 0.02]);
      return random() < 0.5 ? [[x0, y], [x1, y + slope * (x1 - x0)]] : [[y, x0], [y + slope * (x1 - x0), x1]];
    }
    const point = () => [onGrid(g, width), onGrid(g, width)];
    return [point(), point(), ...(random() < 0.5 ? [point()] : [])];
  };

  const randomArea = (g, width) => {
    const kind = random();
    const c = [onGrid(g, width), onGrid(g, width)];
    if (kind < 0.25) { // tiny
      const size = pick([0.002, 0.01, 0.3]);
      return [[[c, [c[0] + size, c[1] + pick(OFFSETS)], [c[0] + size / 2, c[1] + size]]]];
    }
    if (kind < 0.5) { // grid-aligned rectangle with near-grid offsets
      const w = Math.round(1 + random() * 10) * g + pick(OFFSETS);
      const h = Math.round(1 + random() * 10) * g + pick(OFFSETS);
      return rectangle(c[0], c[1], c[0] + w, c[1] + h);
    }
    const n = 3 + Math.floor(random() * 5);
    const radius = 2 + (random() * width) / 4;
    return [[Array.from({ length: n }, (_, k) => {
      const angle = (k / n) * 2 * Math.PI + random() * 0.3;
      return [c[0] + radius * Math.cos(angle), c[1] + radius * Math.sin(angle)];
    })]];
  };

  const failures = [];
  for (let trial = 0; trial < trials; trial += 1) {
    const g = pick([1, 4]);
    const S = pick([64, 128]);
    const width = g === 1 ? 140 : 300;
    // An irregular clip polygon on millimetres, some vertices near grid lines.
    const n = 5 + Math.floor(random() * 4);
    const ring = Array.from({ length: n }, (_, k) => {
      const angle = (k / n) * 2 * Math.PI;
      const radius = width * (0.35 + random() * 0.15);
      const point = [width / 2 + radius * Math.cos(angle), width / 2 + radius * Math.sin(angle)];
      return (random() < 0.5 ? [Math.round(point[0] / g) * g + pick(OFFSETS), point[1]] : point).map(round3);
    });
    const clip = canonicalMultiPolygon([[ring]]);
    const layers = [
      { id: "road:vehicle", parts: Array.from({ length: 2 + Math.floor(random() * 4) }, () => ribbonParts(randomLine(g, width), pick([2, 4, 6, 0.8]))).flat() },
      { id: "road:pedestrian", parts: Array.from({ length: 1 + Math.floor(random() * 3) }, () => ribbonParts(randomLine(g, width), 2)).flat() },
    ];
    for (let k = 0; k < 2 + Math.floor(random() * 6); k += 1) layers.push({ id: `area:w${k}`, parts: [randomArea(g, width)] });
    const label = `seed ${seed} trial ${trial} (grid ${g} m, chunks ${S} m)`;
    try {
      const shown = tiledAreas(label, { clip, layers, g, S });
      const expected = shownAreas(layers, clip);
      let outline = outlineLength(clip);
      for (const layer of layers) {
        outline += outlineLength(layer.parts.flat());
        const difference = Math.abs((shown.get(layer.id) ?? 0) - expected.get(layer.id));
        if (difference > outline * 0.001 + 1e-6) throw new Error(`${label}: ${layer.id} shows ${shown.get(layer.id) ?? 0} m², precedence gives ${expected.get(layer.id)} m²`);
      }
    } catch (error) {
      failures.push(`${label}: ${error.message.slice(0, 300)}`);
    }
  }
  return failures;
}

// Densely noded ways: the vehicle layer is one or two of them, an arc of
// 4 to 25 m radius with nodes 0.1 to 1 m apart, or a zigzag of 0.05 to
// 0.5 m amplitude, each node jittered by up to ±5 mm, inside a square clip
// polygon; a pedestrian path and an area cross them. Such parts broke the
// polygon libraries the build used before Clipper2 (docs/LEARNINGS.md).
// The areas are checked without a polygon library (tiledUnionArea): the
// vehicle layer, on top, shows the area of its parts' union, and the three
// layers together that of all their parts' union. Runs `trials` trials from `seed`; returns a message
// per failed trial.
export function fuzzDenseWays(seed, trials) {
  const { random, pick } = generator(seed);
  const jitter = () => (random() - 0.5) * 0.01;
  const denseLine = (c) => {
    const spacing = pick([0.1, 0.15, 0.2, 0.3, 0.5, 1]);
    const length = 6 + random() * 14;
    if (random() < 0.6) {
      const radius = 4 + random() * 21;
      const [start, sweep] = [random() * 2 * Math.PI, (Math.min(Math.PI * radius, length) / radius) * (random() < 0.5 ? 1 : -1)];
      const count = Math.max(3, Math.floor((Math.abs(sweep) * radius) / spacing));
      return Array.from({ length: count + 1 }, (_, k) => {
        const angle = start + (sweep * k) / count;
        return [c[0] + radius * Math.cos(angle) + jitter(), c[1] + radius * Math.sin(angle) + jitter()];
      });
    }
    const [angle, amplitude] = [random() * Math.PI, pick([0.05, 0.2, 0.5])];
    const [dx, dy] = [Math.cos(angle), Math.sin(angle)];
    const count = Math.floor(length / spacing);
    return Array.from({ length: count }, (_, k) => {
      const [along, across] = [(k - count / 2) * spacing, (k % 2) * amplitude];
      return [c[0] + along * dx - across * dy + jitter(), c[1] + along * dy + across * dx + jitter()];
    });
  };
  const failures = [];
  for (let trial = 0; trial < trials; trial += 1) {
    const g = pick([1, 4]);
    const S = 64;
    const c = [40 + random() * 4, 40 + random() * 4];
    const clip = rectangle(0, 0, 88, 88);
    const layers = [
      { id: "road:vehicle", parts: Array.from({ length: 1 + Math.floor(random() * 2) }, () => ribbonParts(denseLine(c), pick([2, 4, 6, 12]))).flat() },
      { id: "road:pedestrian", parts: ribbonParts([[c[0] - 35 + jitter(), c[1] - 30], [c[0] + 33, c[1] + 31 + jitter()]], 2) },
      { id: "area:w1", parts: [rectangle(c[0] - 20.0004, c[1] - 7.3, c[0] + 9.6, c[1] + 18.0007)] },
    ];
    const label = `dense seed ${seed} trial ${trial} (grid ${g} m)`;
    try {
      const shown = tiledAreas(label, { clip, layers, g, S });
      const total = layers.reduce((sum, layer) => sum + (shown.get(layer.id) ?? 0), 0);
      // Shown areas are rounded to the millimetre along each layer's outline.
      const slack = 0.001 * layers.reduce((sum, layer) => sum + outlineLength(layer.parts.flat()), 0) / 4 + 1e-6;
      for (const [what, actual, expected] of [
        ["road:vehicle shows", shown.get("road:vehicle") ?? 0, tiledUnionArea(layers[0].parts)],
        ["the layers together show", total, tiledUnionArea(layers.flatMap((layer) => layer.parts))],
      ]) {
        if (Math.abs(actual - expected) > slack) throw new Error(`${label}: ${what} ${actual} m², unionArea gives ${expected} m²`);
      }
    } catch (error) {
      failures.push(`${label}: ${error.message.slice(0, 300)}`);
    }
  }
  return failures;
}

// The far levels' vertical bound on noisy places of every kind of ground,
// every level, from these seeds: the failures.
export function fuzzFarBound(seeds) {
  const failures = [];
  for (const ground of GROUND_KINDS) {
    for (const seed of seeds) {
      try {
        assertWithinTolerance(seed, buildNoisy(seed, { ground }), assert);
      } catch (error) {
        failures.push(`far bound, ${ground} seed ${seed}: ${error.message.slice(0, 300)}`);
      }
    }
  }
  return failures;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [seed, trials] = [Number(process.argv[2] ?? 1), Number(process.argv[3] ?? 20)];
  const dense = Math.ceil(trials / 4);
  const far = seed === 1 ? [3, 7, 9, 12] : [seed, seed + 1, seed + 2, seed + 3];
  const failures = [...fuzzGround(seed, trials), ...fuzzDenseWays(seed, dense), ...fuzzFarBound(far)];
  for (const failure of failures) console.log("FAIL", failure);
  console.log(`seed ${seed}: ${trials} trials, ${dense} dense-way trials and ${far.length * GROUND_KINDS.length} far-bound places, ${failures.length} failures`);
  process.exitCode = failures.length > 0 ? 1 : 0;
}
