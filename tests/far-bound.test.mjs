import assert from "node:assert/strict";
import test from "node:test";

import { OUTSIDE, createSurvey, meshTile } from "../pipeline/lib/far-mesh.mjs";
import { rectangle } from "../pipeline/lib/geometry.mjs";
import { partitionGround } from "../pipeline/lib/ground-partition.mjs";
import { assertWithinTolerance, buildNoisy } from "./far-helpers.mjs";

// The far levels' vertical bound (docs/SHAPES.md, Meshing a tile) on one
// more of the reviewer's noisy places than tests/far-levels.test.mjs
// builds: a file of its own, so the two run side by side. npm run fuzz
// builds more seeds, and every kind of ground (tests/bench/fuzz.mjs).
test("far ground lies within its level's vertical tolerance of the survey but along tile edges, where the build reports it (seed 3)", () => {
  assertWithinTolerance(3, buildNoisy(3), assert);
});

test("a boundary a millimetre off a steep survey crease still meets the height bound", () => {
  // A six-metre tile. Along y = 3 m the survey drops to zero. A boundary
  // vertex at (1499, 2999) mm can pull the mesh off that line, missing
  // the bottom by 48 mm where a triangle edge crosses it near x = 1495.
  const ring = [[1.1, 2.99965], [4.7, 2.99245], [5, 4.6], [1.1, 4.6]];
  const { chunks } = partitionGround({
    clip: rectangle(0, 0, 6, 6), layers: [{ id: "road", parts: [[[ring]]] }], gridM: 1, chunkCells: 6,
  });
  const heights = Float64Array.from({ length: 13 ** 2 }, (_, k) => {
    const [i, j] = [k % 13, Math.floor(k / 13)];
    return j === 6 ? 0 : 12 + 4 * Math.sin(i + j);
  });
  const mesh = meshTile({
    tile: chunks.get("0,-1"), cells: 6, G: 1000, survey: createSurvey(heights, 12, 500),
    isGround: (owner) => owner !== OUTSIDE, keepsShape: () => false, outlineMm: 0, verticalM: 0.03,
  });
  // Read the crease independently. The height is linear between each
  // pair of crossings with triangle sides.
  const crossings = [];
  for (const { corners } of mesh.triangles) {
    for (let k = 0; k < 3; k += 1) {
      const [a, b] = [mesh.vertices[corners[k]], mesh.vertices[corners[(k + 1) % 3]]];
      if (a.point[1] > 3000 || b.point[1] <= 3000) continue;
      const t = (3000 - a.point[1]) / (b.point[1] - a.point[1]);
      crossings.push(a.height + t * (b.height - a.height));
    }
  }
  assert.ok(crossings.length > 0);
  assert.ok(crossings.every((z) => Math.abs(z) <= 0.03));
  assert.ok(mesh.worst <= 1, `worst error ${mesh.worst * 30} mm`);
});

test("a tile whose land cannot be brought within the bound is meshed whole and says where it lies off the survey", () => {
  // A six-metre tile with its border at 1 and 5 m, and a ridge 10 m high
  // along x = 1.5 m, inside the 0.9 m along the border no point may be
  // added in: nothing the mesher may add reaches the ridge's top.
  const { chunks } = partitionGround({ clip: rectangle(1, 1, 5, 5), layers: [], gridM: 1, chunkCells: 6 });
  const mesh = (ridge) => meshTile({
    tile: chunks.get("0,-1"), cells: 6, G: 1000, isGround: (owner) => owner !== OUTSIDE, keepsShape: () => false, outlineMm: 0, verticalM: 0.03,
    survey: createSurvey(Float64Array.from({ length: 13 ** 2 }, (_, k) => (k % 13 === 3 && k > 13 * 4 && k < 13 * 8 ? ridge : 0)), 12, 500),
    border: { rect: [1000, 1000, 5000, 5000], keepOff: [900, 900, 900, 900] },
  });
  assert.equal(mesh(0).beyond, null);
  const { beyond, triangles } = mesh(10);
  assert.ok(beyond.error_m > 0.06, `${beyond.error_m} m`);
  assert.ok(Math.abs(beyond.at_mm[0] - 1500) <= 500 && beyond.at_mm[1] > 1500 && beyond.at_mm[1] < 4500, beyond.at_mm.join());
  assert.match(beyond.text, /m off the survey at .* beyond the bound \(tolerance 0\.03 m\)$/u);
  const area = triangles.reduce((sum, { corners }) => {
    const [a, b, c] = corners.map((i) => mesh(10).vertices[i].point);
    return sum + ((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])) / 2e6;
  }, 0);
  assert.ok(Math.abs(area - 16) < 1e-6, `${area} m² meshed of 16`);
});
