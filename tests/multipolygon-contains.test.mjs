import assert from "node:assert/strict";
import test from "node:test";

import { multiPolygonContains, pointInMultiPolygon } from "../pipeline/lib/geometry.mjs";

// multiPolygonContains (geometry.mjs) is pointInMultiPolygon with each
// polygon's bounding box worked out once, so a point outside the box skips
// the polygon. It must give exactly pointInMultiPolygon's answer for every
// point whose differences to the coordinates stay finite: on edges and vertices (the boundary counts as inside, within the
// 1e-10 slack pointOnSegment allows), in holes, and just outside the box.
// The shapes here are made up.

// Half the slack pointOnSegment allows: a point this far beyond a vertex,
// on the line of its edge, is on the boundary (inside) though outside the
// polygon's exact bounding box.
const HALF_SLACK = 5e-11;

const square = (x0, y0, x1, y1) => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
const shapes = {
  // A square with a square hole.
  holed: [[square(0, 0, 10, 10), square(3, 3, 7, 7).reverse()]],
  // A concave L and, apart from it, a triangle with a triangular hole.
  two: [
    [[[20, 0], [30, 0], [30, 4], [24, 4], [24, 10], [20, 10]]],
    [[[40, 0], [50, 0], [45, 8]], [[44, 1], [45, 3], [46, 1]]],
  ],
  // Overlapping polygons, a tiny one (edges shorter than a millimetre),
  // and a slanted one.
  overlapping: [
    [square(0, 0, 4, 4)],
    [square(2, 2, 6, 6)],
    [square(1, 1, 1.0005, 1.0005)],
    [[[-3, -1], [-1, -3], [1, -1], [-1, 1]]],
  ],
  // Far from the origin, where a float's spacing is coarser.
  far: [[square(1e5, 2e5, 1e5 + 7, 2e5 + 3), square(1e5 + 2, 2e5 + 1, 1e5 + 3, 2e5 + 2).reverse()]],
};

function points(multiPolygon) {
  const out = [];
  const xs = multiPolygon.flatMap((polygon) => polygon.flatMap((ring) => ring.map((p) => p[0])));
  const ys = multiPolygon.flatMap((polygon) => polygon.flatMap((ring) => ring.map((p) => p[1])));
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  // A grid over and past the whole: inside, outside, in holes.
  for (let i = -4; i <= 44; i += 1) {
    for (let j = -4; j <= 44; j += 1) out.push([x0 + ((x1 - x0) * i) / 40, y0 + ((y1 - y0) * j) / 40]);
  }
  for (const polygon of multiPolygon) {
    for (const ring of polygon) {
      ring.forEach((a, k) => {
        const b = ring[(k + 1) % ring.length];
        const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
        const [ux, uy] = [(b[0] - a[0]) / length, (b[1] - a[1]) / length];
        out.push(a, [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]); // a vertex, an edge's middle
        // On the edge's line just past each end (inside: on the boundary)
        // and further past (outside).
        for (const d of [HALF_SLACK, 2 * HALF_SLACK, 3 * HALF_SLACK, 1e-6]) out.push([b[0] + ux * d, b[1] + uy * d], [a[0] - ux * d, a[1] - uy * d]);
        // Just off the vertex square to the box.
        for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, -1]]) {
          for (const d of [HALF_SLACK, 3 * HALF_SLACK]) out.push([a[0] + dx * d, a[1] + dy * d]);
        }
      });
    }
  }
  // Just outside and on each side of the bounding box.
  for (const d of [0, HALF_SLACK, 3 * HALF_SLACK, 1e-9]) {
    for (const t of [0, 0.25, 0.5, 1]) {
      const [x, y] = [x0 + (x1 - x0) * t, y0 + (y1 - y0) * t];
      out.push([x0 - d, y], [x1 + d, y], [x, y0 - d], [x, y1 + d]);
    }
  }
  out.push([NaN, y0], [x0, NaN]);
  return out;
}

for (const [name, multiPolygon] of Object.entries(shapes)) {
  test(`multiPolygonContains gives pointInMultiPolygon's answer everywhere: ${name}`, () => {
    const contains = multiPolygonContains(multiPolygon);
    const all = points(multiPolygon);
    const differ = all.filter((p) => contains(p) !== pointInMultiPolygon(p, multiPolygon));
    assert.deepEqual(differ, [], `${differ.length} of ${all.length} points answered differently`);
    // The points reach both answers.
    const inside = all.filter((p) => pointInMultiPolygon(p, multiPolygon)).length;
    assert.ok(inside > 100 && all.length - inside > 100, `${inside} of ${all.length} inside`);
  });
}

test("a point on the boundary just outside the exact bounding box is inside, and the fast test agrees", () => {
  const [[outer]] = shapes.holed;
  const past = [outer[2][0] + HALF_SLACK, outer[2][1]]; // beyond the corner (10, 10) along the top edge's line
  const beyond = [10, 10 + HALF_SLACK]; // beyond (10, 10) along the right edge's line
  for (const p of [past, beyond]) {
    assert.equal(pointInMultiPolygon(p, shapes.holed), true, `${p} is on the boundary`);
    assert.equal(multiPolygonContains(shapes.holed)(p), true, `${p} is on the boundary`);
  }
  assert.equal(multiPolygonContains(shapes.holed)([10 + 1e-6, 10]), false);
  assert.equal(multiPolygonContains(shapes.holed)([5, 5]), false, "in the hole");
  assert.equal(multiPolygonContains(shapes.holed)([3, 5]), false, "on the hole's edge (the hole holds it)");
  assert.equal(multiPolygonContains([])([0, 0]), false, "an empty multipolygon holds nothing");
});

test("a ring with a vertex that is not a number is never skipped: the same answers as pointInMultiPolygon", () => {
  const multiPolygon = [[[[0, 0], [NaN, 0], [10, 10], [0, 10]]]];
  const all = [];
  for (let x = -2; x <= 12; x += 0.5) for (let y = -2; y <= 12; y += 0.5) all.push([x, y]);
  assert.ok(all.some((p) => pointInMultiPolygon(p, multiPolygon)), "pointInMultiPolygon holds some point");
  const contains = multiPolygonContains(multiPolygon);
  const differ = all.filter((p) => contains(p) !== pointInMultiPolygon(p, multiPolygon));
  assert.deepEqual(differ, [], `${differ.length} of ${all.length} points answered differently`);
});

test("the box is widened for the ring-crossing test's rounding at large coordinates", () => {
  // The crossing's x rounds past the ring's largest x by more than 1e-10
  // here: a box widened by that slack alone leaves this point out.
  const multiPolygon = [[[[-2145852041244.507, 0.13846755027770996], [1017300009727.478, 3.807781957089901], [-2145852041244.507, 8.807781957089901]]]];
  const point = [1017300009727.4781, 3.8077819570899005];
  assert.equal(pointInMultiPolygon(point, multiPolygon), true);
  assert.equal(multiPolygonContains(multiPolygon)(point), true);
});
