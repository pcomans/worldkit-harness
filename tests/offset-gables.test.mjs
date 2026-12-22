import assert from "node:assert/strict";
import test from "node:test";
import { offsetGables } from "../pipeline/lib/offset-gables.mjs";

const step = [[0, 0], [19, 0], [19, 3], [34, 3], [34, 13], [18, 13], [18, 10], [0, 10]];
const row = [[0, 0], [12, 0], [12, -2], [26, -2], [26, 0], [40, 0],
  [40, 10], [26, 10], [26, 9], [12.5, 9], [12.5, 10], [0, 10]];

function area2(ring) {
  return ring.reduce((sum, [x, y], i) => {
    const [u, v] = ring[(i + 1) % ring.length];
    return sum + x * v - y * u;
  }, 0);
}

function check(ring, direction, count) {
  const { facets, wings } = offsetGables(ring, direction);
  assert.equal(wings, count);
  let area = 0;
  const boundary = new Map(), peakLines = [];
  for (const tri of facets) {
    assert.equal(tri.length, 3);
    assert.ok(area2(tri) > 1e-6);
    area += area2(tri);
    for (const [i, a] of tri.entries()) {
      assert.ok(a[2] >= -1 && a[2] <= 0);
      const b = tri[(i + 1) % 3];
      if (a[2] === 0 && b[2] === 0 && (b[0] - a[0]) * direction[0] + (b[1] - a[1]) * direction[1] > 0) {
        const cross = (b[1] - a[1]) * direction[0] - (b[0] - a[0]) * direction[1];
        if (Math.abs(cross) < 1e-7) peakLines.push(a[1] * direction[0] - a[0] * direction[1]);
      }
      if (!boundary.delete([b, a].join())) boundary.set([a, b].join(), [a, b]);
    }
  }
  assert.ok(Math.abs(area - area2(ring)) < 1e-6);
  assert.equal(peakLines.length, count);
  assert.ok(Math.max(...peakLines) - Math.min(...peakLines) > 1);
  // Only the two gable ends gain vertices. Shared seams cancel as 3D edges.
  assert.equal(boundary.size, ring.length + 2);
  for (const [x, y] of ring) assert.ok([...boundary.values()].some(([[u, v, z]]) => x === u && y === v && z === -1));
  for (const [a, b] of boundary.values()) {
    assert.ok(ring.some((p, i) => {
      const q = ring[(i + 1) % ring.length];
      return Math.abs(area2([p, q, a])) < 1e-6 && Math.abs(area2([p, q, b])) < 1e-6;
    }));
  }
}

test("two stepped wings keep their own peaks", () => check(step, [1, 0], 2));
test("vertices along a measured eave stay in the roof boundary without adding wings", () => {
  const split = [step[0], [8, 0.02], ...step.slice(1, 5), [28, 13.04], [22, 12.99], ...step.slice(5)];
  for (let i = 0; i < split.length; i++) {
    check(split.slice(i).concat(split.slice(0, i)), [1, 0], 2);
  }
});
test("slightly skew walls keep the measured corners and parallel ridges", () => {
  const measured = step.map(([x, y], i) => [x + Math.cos(i) * 0.04, y + Math.sin(i) * 0.03]);
  check(measured, [1, 0], 2);
  check(measured, [-1, 0], 2);
});
test("an inset middle wing has two clean seams regardless of start corner and axis sign", () => {
  const u = [0.6, 0.8];
  const ring = row.map(([x, y]) => [200 + 0.6 * x - 0.8 * y, 800 + 0.8 * x + 0.6 * y]);
  for (let i = 0; i < ring.length; i++) check(ring.slice(i).concat(ring.slice(0, i)), i % 2 ? u : [-0.6, -0.8], 3);
});
test("decline rectangles, perpendicular wings, deep opposing cuts and unpaired steps", () => {
  for (const r of [
    [[0, 0], [20, 0], [20, 10], [0, 10]],
    [[0, 0], [20, 0], [20, 20], [15, 20], [15, 6], [5, 6], [5, 20], [0, 20]],
    [[0, 0], [19, 0], [19, 9], [34, 9], [34, 19], [18, 19], [18, 10], [0, 10]],
    [[0, 0], [19, 0], [19, 3], [34, 3], [34, 13], [0, 13]],
  ]) assert.equal(offsetGables(r, [1, 0]), null);
  assert.equal(offsetGables(step, [0, 1]), null);
});
