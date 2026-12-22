import { test } from "node:test";
import assert from "node:assert/strict";
import { lettering, fontOutlines } from "../pipeline/lib/hero-lettering.mjs";
import { signedVolume, closedSolidFaults, coplanarOverlapFaults, triangleArea } from "../pipeline/lib/solid-checks.mjs";

const square = (r) => [
  [-r, -r],
  [r, -r],
  [r, r],
  [-r, r],
];
// A square O with an island. Winding and ring order are not significant.
const rings = [square(1), square(2).reverse(), square(0.5)];
const valid = (mesh) => {
  assert.deepEqual(closedSolidFaults(mesh), []);
  assert.deepEqual(coplanarOverlapFaults(mesh), []);
};
test("raised type keeps counters, islands, outward winding and metric depth", () => {
  const mesh = lettering(rings, { height: 4, depth: 0.05 });
  valid(mesh);
  assert.ok(Math.abs(signedVolume(mesh) - 13 * 0.05) < 1e-8);
  assert.equal(mesh.inkCount, mesh.triangles.length);
});
test("printed type shares a closed board face without overlapping it", () => {
  const mesh = lettering(rings, { height: 4, depth: 0.2, board: [6, 5] });
  valid(mesh);
  assert.ok(Math.abs(signedVolume(mesh) - 6) < 1e-8);
  assert.ok(Math.abs(mesh.triangles.slice(0, mesh.inkCount).reduce((s, t) => s + triangleArea(mesh, t), 0) - 13) < 1e-8);
  assert.ok(mesh.triangles.slice(0, mesh.inkCount).every((t) => t.every((k) => mesh.positions[k][2] === 0.2)));
});
test("refuse empty, malformed, oversized and zero depth type", () => {
  const options = { height: 1, depth: 0.05 };
  for (const bad of [
    [],
    [
      [
        [0, 0],
        [1, 1],
      ],
    ],
    [square(NaN)],
    [
      [
        [0, 0],
        [1, 1],
        [0, 1],
        [1, 0],
      ],
    ],
  ])
    assert.throws(() => lettering(bad, options));
  for (const changed of [{ height: 0 }, { depth: 0 }, { board: [1, 1] }, { tolerance: -1 }])
    assert.throws(() => lettering(rings, { ...options, ...changed }));
});

test("the authoring batch shapes actual glyphs once and covers every numeral", () => {
  const signs = ["GATE 08", ...Array.from({ length: 10 }, (_, i) => String(i))];
  const batch = fontOutlines([...signs, ...signs]);
  assert.deepEqual([...batch.keys()], signs);
  const title = lettering(batch.get(signs[0]), { height: 0.6, depth: 0.08 });
  valid(title);
  const eight = batch.get("8");
  assert.equal(eight.length, 3);
  for (const digit of signs.slice(1)) {
    const plate = lettering(batch.get(digit), { height: 0.3, depth: 0.1, board: [0.6, 0.4], tolerance: 0.0045 });
    valid(plate);
    assert.ok(plate.inkCount > 0 && plate.inkCount < plate.triangles.length);
  }
});
test("a board contains its whole label and tracking is explicit", () => {
  assert.throws(() => fontOutlines([""]), /nonempty/);
  assert.throws(() => fontOutlines(["A\nB"]), /single-line/);
  assert.throws(() => fontOutlines(["A"], { tracking: -1 }), /Tracking/);
  assert.throws(() => lettering([square(1)], { height: 0.4, depth: 0.1, board: [0.8, 0.4] }), /inside board/);
});
