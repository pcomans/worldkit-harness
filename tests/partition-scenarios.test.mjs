import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";

import { checkPartition } from "./partition-check.mjs";

// Multi-cell, multi-layer scenarios through partitionGround, adapted from an
// independent review's attack set, judged by partition-check.mjs without a
// polygon library. Unlike the cell corpus (docs/CORPUS.md), they run the
// whole production path: row cuts, whole cells, neighbours' hot pixels and
// the join check.

const rectangle = (x0, y0, x1, y1) => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
const turned = (points, angle, [cx, cy]) => points.map(([x, y]) => [cx + (x - cx) * Math.cos(angle) - (y - cy) * Math.sin(angle), cy + (x - cx) * Math.sin(angle) + (y - cy) * Math.cos(angle)]);
const generator = (seed) => {
  let state = seed;
  return () => (state = (state * 1664525 + 1013904223) >>> 0) / 2 ** 32;
};

// [name, layers] in a 7 m square clip polygon from (−0.5, −0.5); each layer
// [id, multipolygon].
function attackCases() {
  const cases = [];
  // Near-coincident edges of two layers, 1 µm to 2 mm apart (or
  // overlapping), along an axis, turned, and turned by 1e-7 rad.
  for (const d of [1e-6, 3e-6, 1e-5, 1e-4, 4.9e-4, 5e-4, 5.1e-4, 1e-3, 2e-3, -1e-6, -5e-4]) {
    const a = rectangle(0.3, 0.3, 2.7, 4.7);
    const b = rectangle(2.7 + d, 0.2, 5.3, 4.9);
    cases.push([`coincident edges d=${d}`, [["road:a", [[a]]], ["area:b", [[b]]]]]);
    for (const angle of [0.3, Math.PI / 4, 1e-7]) {
      cases.push([`coincident edges turned ${angle} d=${d}`, [["road:a", [[turned(a, angle, [3, 3])]]], ["area:b", [[turned(b, angle, [3, 3])]]]]]);
    }
  }
  // Forty ribbons 2 to 32 mm wide crossing in one cell, in one and in four layers.
  const random = generator(5);
  const ribbons = Array.from({ length: 40 }, () => {
    const [angle, width, cx, cy] = [random() * Math.PI, 0.002 + random() * 0.03, 2.5 + (random() - 0.5) * 0.4, 2.5 + (random() - 0.5) * 0.4];
    const [dx, dy, nx, ny] = [Math.cos(angle) * 3, Math.sin(angle) * 3, -Math.sin(angle) * width, Math.cos(angle) * width];
    return [[[cx - dx - nx, cy - dy - ny], [cx + dx - nx, cy + dy - ny], [cx + dx + nx, cy + dy + ny], [cx - dx + nx, cy - dy + ny]]];
  });
  cases.push(["40 ribbons in one layer", [["road:a", ribbons]]]);
  cases.push(["40 ribbons in four layers", [0, 1, 2, 3].map((k) => [`layer:${k}`, ribbons.slice(k * 10, k * 10 + 10)])]);
  const one = (...rings) => [rings];
  cases.push(["a hole touching its outer ring at a vertex", [["area:a", one(rectangle(0.5, 0.5, 5.5, 5.5), [[0.5, 0.5], [2, 3], [3, 2]])]]]);
  cases.push(["a hole touching its outer ring along an edge", [["area:a", one(rectangle(0.5, 0.5, 5.5, 5.5), rectangle(1.5, 0.5, 3.5, 2.5))]]]);
  cases.push(["a ring touching itself", [["area:a", one([[0.5, 0.5], [3, 0.5], [3, 3], [5.5, 3], [5.5, 5.5], [3, 5.5], [3, 3], [0.5, 3]])]]]);
  cases.push(["a zero-area spike", [["area:a", one([[0.5, 0.5], [3, 0.5], [3, 2], [5.9, 2.37], [3, 2], [3, 3], [0.5, 3]])]]]);
  cases.push(["two layers, each exactly a terrain triangle", [["area:a", one([[2, 2], [3, 2], [3, 3]])], ["area:b", one([[2, 2], [3, 3], [2, 3]])]]]);
  cases.push(["a layer exactly a terrain triangle", [["area:a", one([[2, 2], [3, 2], [3, 3]])]]]);
  cases.push(["vertices on and beside a diagonal", [["area:a", one([[1.25, 1.25], [3.5, 2.1], [4.75, 4.75], [2.2, 3.123456789]])], ["road:b", one([[1.0004, 1.0004], [5.9996, 5.9996], [5.9996, 6.2], [1.0004, 1.2]])]]]);
  cases.push(["repeated and collinear points", [["area:a", one([[0.5, 0.5], [0.5, 0.5], [1.5, 0.5], [2.5, 0.5], [2.5, 0.5], [4.5, 0.5], [4.5, 3.5], [4.5, 2], [4.5, 4.5], [0.5, 4.5]])]]]);
  cases.push(["an outer ring and its hole wound the wrong way", [["area:a", one([[0.5, 0.5], [0.5, 5.5], [5.5, 5.5], [5.5, 0.5]], rectangle(2, 2, 4, 4))]]]);
  cases.push(["an island in a hole", [["area:a", [[rectangle(0.5, 0.5, 5.5, 5.5), rectangle(1.5, 1.5, 4.5, 4.5)], [rectangle(2.5, 2.5, 3.5, 3.5)]]], ["road:b", [[rectangle(2.9, 0, 3.1, 6)]]]]]);
  cases.push(["overlapping holes in one polygon", [["area:a", one(rectangle(0.5, 0.5, 5.5, 5.5), rectangle(1.5, 1.5, 3.5, 3.5), rectangle(2.5, 2.5, 4.5, 4.5))]]]);
  cases.push(["a terrain triangle and a neighbour 0.5 µm off it", [["area:a", one([[2, 2], [3, 2], [3, 3]])], ["area:b", one([[2, 2.0000005], [2.9999995, 3], [2, 3]])]]]);
  return cases;
}

for (const [ox, oy] of [[0, 0], [200000, -150000]]) {
  test(`the review's attack cases tile with the right owners (origin ${ox}, ${oy})`, () => {
    const shift = (multiPolygon) => multiPolygon.map((polygon) => polygon.map((ring) => ring.map(([x, y]) => [x + ox, y + oy])));
    const clip = [[rectangle(ox - 0.5, oy - 0.5, ox + 6.5, oy + 6.5)]];
    const box = [ox - 0.5, oy - 0.5, ox + 6.5, oy + 6.5];
    const problems = attackCases().flatMap(([name, layers]) => checkPartition({ clip, layers: layers.map(([id, shape]) => ({ id, parts: [shift(shape)] })), box }).slice(0, 3).map((problem) => `${name}: ${problem}`));
    assert.deepEqual(problems, []);
  });
}

test("collinear points on cell edges, and edges a hair off them, tile with the right owners", () => {
  const problems = [];
  for (const off of [0, 1e-7, 4e-4, 5e-4, -5e-4, 1e-3]) {
    const x = 4 + off;
    // Two areas sharing a north-south edge with different collinear points on it, a road along y = 4.
    const a = [[[[1, 0.5], [x, 0.5], [x, 1.37], [x, 2], [x, 2.999], [x, 5.5], [x, 7.5], [1, 7.5]]]];
    const b = [[[[x, 0.2], [7, 0.2], [7, 7.7], [x, 7.7], [x, 6.01], [x, 4.4444], [x, 3], [x, 1]]]];
    const road = [[[[0.5, 4 - off], [7.5, 4 - off], [7.5, 4.003], [6.2, 4.003], [0.5, 4.003]]]];
    for (const chunkCells of [1, 2, 4]) {
      const layers = [{ id: "road:r", parts: [road] }, { id: "area:a", parts: [a] }, { id: "area:b", parts: [b] }];
      problems.push(...checkPartition({ clip: [[rectangle(0, 0, 8, 8)]], layers, box: [0, 0, 8, 8], chunkCells }).map((p) => `off ${off}, ${chunkCells} cells a chunk: ${p}`));
      // A clip polygon with collinear points on cell edges and a diagonal stretch.
      const clip = [[[[0, 0], [2, 0], [3, 0], [8, 0], [8, 3.5], [8, 8], [4, 8], [0, 4], [0, 2]]]];
      problems.push(...checkPartition({ clip, layers: layers.slice(1), box: [0, 0, 8, 8], chunkCells }).map((p) => `clip, off ${off}, ${chunkCells} cells a chunk: ${p}`));
    }
  }
  assert.deepEqual(problems.slice(0, 5), []);
});

test("random polygons with vertices on and a hair off grid lines and diagonals tile with the right owners", () => {
  const random = generator(11);
  const problems = [];
  for (let trial = 0; trial < 30; trial += 1) {
    const layers = [];
    for (let k = 0; k < 4; k += 1) {
      const polygons = [];
      for (let q = 0; q < 3; q += 1) {
        const [cx, cy, radius, n] = [1 + random() * 8, 1 + random() * 8, 0.5 + random() * 4, 3 + Math.floor(random() * 6)];
        const ring = [];
        for (let at = 0; at < n; at += 1) {
          let [x, y] = [cx + radius * Math.cos((at / n) * 6.283 + random() * 0.4), cy + radius * Math.sin((at / n) * 6.283 + random() * 0.4)];
          const [kind, d] = [random(), [0, 1e-7, 3e-4, 5e-4, 1e-3][Math.floor(random() * 5)] * (random() < 0.5 ? -1 : 1)];
          if (kind < 0.25) x = Math.round(x) + d;
          else if (kind < 0.5) y = Math.round(y) + d;
          else if (kind < 0.7) y = Math.floor(y) + (x - Math.floor(x)) + d;
          ring.push([x, y]);
        }
        polygons.push([ring]);
      }
      layers.push({ id: `layer:${k}`, parts: [polygons] });
    }
    problems.push(...checkPartition({ clip: [[rectangle(0, 0, 10, 10)]], layers, box: [0, 0, 10, 10], chunkCells: [1, 2, 3][trial % 3] }).map((p) => `trial ${trial}: ${p}`));
  }
  assert.deepEqual(problems.slice(0, 5), []);
});

// Two inputs from an independent re-check's attack (thin quads a few
// Clipper units apart along a diagonal, crossed by ribbons, in four
// layers): without joinCrossings their cells do not tile and the build
// stops; with it they tile with the right owners.
const JOIN_CASES = JSON.parse(readFileSync(join(import.meta.dirname, "fixtures", "join-cases.json"), "utf8"));

test("near-coincident diagonal edges in stacked layers tile with the right owners", () => {
  const problems = Object.entries(JOIN_CASES).flatMap(([name, input]) => checkPartition(input).slice(0, 3).map((p) => `${name}: ${p}`));
  assert.deepEqual(problems, []);
});
