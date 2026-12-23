import assert from "node:assert/strict";
import test from "node:test";
import { roadCoverage } from "../pipeline/steps/check-roads.mjs";

// Independent reference: scan all closed T0 rectangles in plan metres.
function compare(rectangles, points) {
  const contains = roadCoverage(rectangles.map(rect => ({ rect })));
  const boxes = rectangles.map(rect => rect.map(v => v / 1000));
  for (const p of points) {
    const expected = boxes.some(([x0, y0, x1, y1]) =>
      p[0] >= x0 && p[0] <= x1 && p[1] >= y0 && p[1] <= y1);
    assert.equal(contains(p), expected, JSON.stringify(p));
  }
}

test("road coverage includes exterior and shared edges without filling missing tiles", () => {
  const rects = [
    [-256000, -128001, -128000, 0], [-128000, -128001, 0, 0],
    [0, 0, 128000, 128000], [128000, 0, 256001, 128000],
  ];
  const points = [[-30, 20], [10, -10], [NaN, 0], [Infinity, 0]];
  for (const [x0, y0, x1, y1] of rects) {
    for (const x of [x0, x1, (x0 + x1) / 2]) for (const y of [y0, y1, (y0 + y1) / 2]) {
      const m = x / 1000, n = y / 1000;
      const dx = Math.abs(m) * Number.EPSILON || Number.MIN_VALUE;
      const dy = Math.abs(n) * Number.EPSILON || Number.MIN_VALUE;
      points.push([m,n], [m + dx,n], [m - dx,n], [m,n + dy], [m,n - dy]);
    }
  }
  compare([], points);
  compare(rects, points);
});

test("road coverage agrees with exhaustive search on a sparse selection", () => {
  let seed = 123;
  const next = () => (seed = Math.imul(seed, 1664525) + 1013904223 >>> 0) % 2000000 - 1000000;
  const rects = Array.from({ length: 150 }, () => {
    const x = next(), y = next();
    return [x, y, x + 73252, y + 76291];
  });
  compare(rects, Array.from({ length: 4000 }, () => [next() / 1000, next() / 1000]));
});
