// A check of partitionGround's whole output without a polygon library,
// adapted from an independent review's harness. It runs the production
// entry point (row cuts, whole cells, neighbours' hot pixels, the join
// check) and judges what it ships, across all chunks at once:
//
// - every triangle counter-clockwise from above, no directed edge twice
//   (an overlap);
// - no T-junction: no vertex strictly inside any triangle's edge (exact,
//   integer millimetres), within a chunk or across chunks;
// - every edge without a partner lies on the clip polygon's outline (within
//   1 mm): no crack;
// - ownership by precedence: random sample points farther than 3 mm from
//   every input boundary lie in exactly one triangle, of the first layer
//   that holds them (a polygon holds a point by the even-odd rule over its
//   rings, so a hole is a hole whichever way it turns), or the terrain
//   inside the clip polygon, and in none outside it.
//
// checkPartition returns the problems found, [] when there are none.

import { partitionGround } from "../pipeline/lib/ground-partition.mjs";
import { partitionChunkTriangles } from "./helpers.mjs";

const orient = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
const keyOf = (p) => `${p[0]},${p[1]}`;

// The partition's triangles in integer millimetres: [{ id, corners }].
const trianglesOf = (chunks, gridM) => [...chunks.values()].flatMap((chunk) => partitionChunkTriangles(chunk, gridM).map(({ id, mm }) => ({ id, corners: mm })));

// Points (mm) bucketed on a grid of `size` mm, for nearby lookups.
function buckets(points, size) {
  const grid = new Map();
  for (const p of points) {
    const key = `${Math.floor(p[0] / size)},${Math.floor(p[1] / size)}`;
    if (!grid.has(key)) grid.set(key, []);
    grid.get(key).push(p);
  }
  return grid;
}

function tJunctions(triangles) {
  const vertices = new Map(triangles.flatMap(({ corners }) => corners.map((p) => [keyOf(p), p])));
  const size = 50;
  const grid = buckets(vertices.values(), size);
  const found = [];
  const seen = new Set();
  for (const { corners } of triangles) {
    for (let edge = 0; edge < 3; edge += 1) {
      const [a, b] = [corners[edge], corners[(edge + 1) % 3]];
      const key = [keyOf(a), keyOf(b)].sort().join(">");
      if (seen.has(key)) continue;
      seen.add(key);
      for (let gx = Math.floor(Math.min(a[0], b[0]) / size); gx <= Math.floor(Math.max(a[0], b[0]) / size); gx += 1) {
        for (let gy = Math.floor(Math.min(a[1], b[1]) / size); gy <= Math.floor(Math.max(a[1], b[1]) / size); gy += 1) {
          for (const p of grid.get(`${gx},${gy}`) ?? []) {
            if (keyOf(p) === keyOf(a) || keyOf(p) === keyOf(b) || orient(a, b, p) !== 0) continue;
            const along = (p[0] - a[0]) * (b[0] - a[0]) + (p[1] - a[1]) * (b[1] - a[1]);
            if (along > 0 && along < (b[0] - a[0]) ** 2 + (b[1] - a[1]) ** 2) found.push(`T-junction: ${keyOf(p)} inside edge ${keyOf(a)}>${keyOf(b)}`);
          }
        }
      }
    }
  }
  return found;
}

const segmentDistance = (p, a, b) => {
  const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
  const length2 = dx * dx + dy * dy;
  const t = length2 > 0 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / length2)) : 0;
  return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy);
};
const segmentsOf = (multiPolygon) => multiPolygon.flat().flatMap((ring) => ring.map((p, at) => [p, ring[(at + 1) % ring.length]]));

function edgeProblems(triangles, clip) {
  const problems = [];
  const directed = new Map();
  for (const { corners } of triangles) {
    if (orient(...corners) <= 0) problems.push(`triangle ${corners.map(keyOf).join(" ")} is not counter-clockwise`);
    for (let edge = 0; edge < 3; edge += 1) {
      const [a, b] = [corners[edge], corners[(edge + 1) % 3]];
      const key = `${keyOf(a)}>${keyOf(b)}`;
      if (directed.has(key)) problems.push(`edge ${key} is used twice in one direction`);
      directed.set(key, [a, b]);
    }
  }
  const outline = segmentsOf(clip).map((segment) => segment.map(([x, y]) => [x * 1000, y * 1000]));
  for (const [key, [a, b]] of directed) {
    if (directed.has(`${keyOf(b)}>${keyOf(a)}`)) continue;
    const middle = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    if (Math.min(...outline.map(([p, q]) => segmentDistance(middle, p, q))) > 1) problems.push(`crack: edge ${key} has no partner off the outline`);
  }
  return problems;
}

const inRing = (p, ring) => {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i, i += 1) {
    const [[xi, yi], [xj, yj]] = [ring[i], ring[j]];
    if ((yi > p[1]) !== (yj > p[1]) && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
};
const inMultiPolygon = (p, multiPolygon) => multiPolygon.some((polygon) => polygon.reduce((inside, ring) => inside !== inRing(p, ring), false));

function ownershipProblems(triangles, clip, layers, box, samples, seed) {
  let state = seed >>> 0;
  const random = () => (state = (state * 1664525 + 1013904223) >>> 0) / 2 ** 32;
  const boundaries = [clip, ...layers.flatMap((layer) => layer.parts)].flatMap(segmentsOf);
  const near = new Map();
  for (const [a, b] of boundaries) {
    for (let gx = Math.floor(Math.min(a[0], b[0])) - 1; gx <= Math.floor(Math.max(a[0], b[0])) + 1; gx += 1) {
      for (let gy = Math.floor(Math.min(a[1], b[1])) - 1; gy <= Math.floor(Math.max(a[1], b[1])) + 1; gy += 1) {
        if (!near.has(`${gx},${gy}`)) near.set(`${gx},${gy}`, []);
        near.get(`${gx},${gy}`).push([a, b]);
      }
    }
  }
  const byMetre = new Map();
  for (const triangle of triangles) {
    const [xs, ys] = [0, 1].map((axis) => triangle.corners.map((p) => p[axis] / 1000));
    for (let gx = Math.floor(Math.min(...xs)); gx <= Math.floor(Math.max(...xs)); gx += 1) {
      for (let gy = Math.floor(Math.min(...ys)); gy <= Math.floor(Math.max(...ys)); gy += 1) {
        if (!byMetre.has(`${gx},${gy}`)) byMetre.set(`${gx},${gy}`, []);
        byMetre.get(`${gx},${gy}`).push(triangle);
      }
    }
  }
  const problems = [];
  for (let k = 0; k < samples; k += 1) {
    const p = [box[0] + random() * (box[2] - box[0]), box[1] + random() * (box[3] - box[1])];
    const cell = `${Math.floor(p[0])},${Math.floor(p[1])}`;
    if ((near.get(cell) ?? []).some(([a, b]) => segmentDistance(p, a, b) < 0.003)) continue;
    const want = inMultiPolygon(p, clip) ? (layers.find((layer) => layer.parts.some((part) => inMultiPolygon(p, part)))?.id ?? "terrain") : null;
    const mm = [p[0] * 1000, p[1] * 1000];
    const got = (byMetre.get(cell) ?? []).filter(({ corners: [a, b, c] }) => orient(a, b, mm) > 0 && orient(b, c, mm) > 0 && orient(c, a, mm) > 0).map(({ id }) => id);
    if (want === null ? got.length > 0 : got.length !== 1 || got[0] !== want) problems.push(`point ${p.join(",")}: shows ${got.join(", ") || "nothing"}, precedence gives ${want ?? "nothing"}`);
  }
  return problems;
}

// Partitions the layers on a flat grid and checks the result; box [x0, y0,
// x1, y1] (metres) is where ownership is sampled.
export function checkPartition({ clip, layers, box, gridM = 1, chunkCells = 4, samples = 5000, seed = 1 }) {
  let chunks;
  try {
    ({ chunks } = partitionGround({ clip, layers, gridM, chunkCells }));
  } catch (error) {
    return [`throws: ${error.message}`];
  }
  const triangles = trianglesOf(chunks, gridM);
  return [...edgeProblems(triangles, clip), ...tJunctions(triangles), ...ownershipProblems(triangles, clip, layers, box, samples, seed)];
}
