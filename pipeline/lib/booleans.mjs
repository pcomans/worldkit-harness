// Polygon booleans: Clipper2 (clipper2-ts), the build's only polygon
// library (docs/VERSIONS.md). Clipper works on integer coordinates: a point
// is put in a frame whose origin is a whole metre and scaled by
// UNITS_PER_METRE. Only Clipper's predicates are exact on those integers
// (the library computes products of coordinates with BigInt where doubles
// would round). A point it computes where two edges cross is not: it takes
// a float parameter t along one edge and truncates the result to integers
// (Math.trunc, clipper2-ts Core.js, getLineIntersectPt), so each coordinate
// can be up to one unit off and the point up to √2 units off either edge
// (an independent re-check measured 1.405). A crossing computed on a
// segment that itself ends at a computed point (free − layer, then the next
// layer, ground-partition.mjs) is up to √2 off that segment, so about 2√2
// off the original edge. The ground partition makes the regions that share
// such a point share it exactly (ground-partition.mjs, joinCrossings).
//
// The scale is a power of two and every origin a whole metre, so a frame's
// integers convert to metres and back exactly: a result fed into a later
// call, in any frame, is the same integers again, and a float point given
// twice, in two frames, lands on the same lattice point in both. A
// coordinate is an exact integer while it stays below 2⁵³ units, so a frame
// spans up to 131 km at 2³⁶ per metre (toPaths stops on anything farther).
// 2³⁶ was kept by measurement: coarser scales, down to 2²⁰, built the 700 m
// benchmark place no faster.
//
// Fill rule NonZero, rings oriented on the way in (outer counter-clockwise,
// holes clockwise): a multipolygon's overlapping polygons count as one
// region inside a call, so a layer's overlapping parts need no union first,
// and a hole stays a hole whichever way its ring was given.

import { ClipType, ClipperOffset, EndType, FillRule, JoinType, PolyTree64, booleanOpWithPolyTree, isPositive } from "clipper2-ts";

import { signedRingArea } from "./geometry.mjs";

export const UNITS_PER_METRE = 2 ** 36;

// The frame of some multipolygons: the whole metre at or below their
// smallest coordinates on each axis, or null when they hold no point.
export function frameOf(multiPolygons) {
  let [x, y] = [Infinity, Infinity];
  for (const multiPolygon of multiPolygons) {
    for (const polygon of multiPolygon) {
      for (const ring of polygon) {
        for (const point of ring) {
          if (point[0] < x) x = point[0];
          if (point[1] < y) y = point[1];
        }
      }
    }
  }
  return x === Infinity ? null : [Math.floor(x), Math.floor(y)];
}

// A multipolygon in metres as Clipper paths in `frame`, each ring oriented
// for its role: the first of a polygon outer (counter-clockwise), the rest
// holes (clockwise). Every point must lie within 2⁵³ units of the frame's
// origin, where its integers are exact.
export function toPaths(multiPolygon, [ox, oy]) {
  const paths = [];
  for (const polygon of multiPolygon) {
    for (const [index, ring] of polygon.entries()) {
      const path = ring.map(([x, y]) => ({ x: Math.round((x - ox) * UNITS_PER_METRE), y: Math.round((y - oy) * UNITS_PER_METRE) }));
      if (!path.every(({ x, y }) => Number.isSafeInteger(x) && Number.isSafeInteger(y))) {
        throw new Error(`a polygon reaches more than ${2 ** 53 / UNITS_PER_METRE / 1000} km from the frame at ${ox}, ${oy}: its Clipper integers would not be exact`);
      }
      paths.push((signedRingArea(ring) > 0) === (index === 0) ? path : path.reverse());
    }
  }
  return paths;
}

// One boolean operation on paths in one frame: its result as polygons
// [[outer path, ...hole paths], ...], outer rings counter-clockwise (but
// for a turned-over sliver, polygonsOf), holes clockwise (a hole Clipper
// left at the top of its tree put back in its polygon, polygonsOf). An
// island inside a hole is a polygon of its own.
export function clipPaths(type, subject, clip) {
  const tree = new PolyTree64();
  booleanOpWithPolyTree(type, subject, clip, tree, FillRule.NonZero);
  return polygonsOf(tree);
}

// A PolyTree64's rings as polygons (clipPaths).
//
// clipper2-ts 2.0.1-19 nests a result ring under the first ring of its
// owner chain whose bounds contain its bounds and which contains it by
// path1InsidePath2 (Engine.js, recursiveCheckOwners), and a node is a hole
// by depth alone: PolyPath64.isHole is true at even levels, the tree's own
// children being level 1 (Engine.js, getIsHole), whatever the ring's
// orientation. Where two pieces of one region share an edge and Clipper
// did not join them, every vertex of one lies on the other's outline but
// one outside it, so path1InsidePath2 cannot decide and falls back to
// whether the middle of the piece's bounds, rounded to the integers, lies
// inside the other or on its outline (Core.js, path2ContainsPath1); when
// it does, the piece is nested in the other as if a hole, though its ring
// is counter-clockwise like an outer one (a sliver of one layer's two
// triangles at a cell's corner; a road's bend cut by a grid row,
// tests/corpus/cells-nesting.json.gz; tests/booleans.test.mjs). So:
// - a ring at a hole's depth is a hole only if it is clockwise; a
//   counter-clockwise one is a polygon of its own, its children its holes;
// - a ring at an outer's depth (the top of the tree, or in a hole) is a
//   polygon of its own whatever its orientation, with one exception: a
//   clockwise ring at the top of the tree whose inside lies in a polygon
//   of the result (a point strictly inside the ring lies inside that
//   polygon's outer ring and outside its holes, exactly) is a hole that
//   lost its outer, and becomes that polygon's hole. The polygons of one
//   result do not overlap, so such a ring can be nothing else; two
//   polygons holding the point refuse. Clipper leaves a hole at the top
//   where it touches its outer ring (a ground cell of the joined place on
//   the ellipsoid frame, 2026-12-05: a road's sliver, held as a hole of
//   the free part of a terrain triangle, came back at the top of an
//   intersection with an area, which then held the sliver too;
//   tests/corpus/cells-lost-hole.json.gz, tests/booleans.test.mjs), and
//   such a hole need not lie within its outer exactly: there the two
//   rings' tips were rounded apart and the hole's pokes 72 units past the
//   outer's, so the test is the ring's inside, not its vertices. A
//   clockwise ring at the top whose inside lies in no polygon is kept as
//   Clipper gives it, as before: the build's differences return such rings
//   alone, slivers of a few square micrometres that Clipper's truncated
//   crossings (above) turned over (tests/booleans.test.mjs). A clockwise
//   ring at the top with rings under it is read as before (a polygon, its
//   clockwise children its holes): put back as a hole, its children would
//   be islands to read again, and none has been seen. A clockwise ring in a
//   hole is still a polygon of its own: none has been seen there either.
// This depends on ring orientation: outer rings counter-clockwise (Clipper
// writes them so unless ReverseSolution is set, which this never sets).
export function polygonsOf(tree) {
  const polygons = [];
  const walk = (outer) => {
    const polygon = [outer.poly];
    for (let index = 0; index < outer.count; index += 1) {
      const hole = outer.child(index);
      if (isPositive(hole.poly)) {
        walk(hole);
        continue;
      }
      polygon.push(hole.poly);
      for (let island = 0; island < hole.count; island += 1) walk(hole.child(island));
    }
    polygons.push(polygon);
  };
  const orphans = [];
  for (let index = 0; index < tree.count; index += 1) {
    const child = tree.child(index);
    if (isPositive(child.poly) || child.count > 0) walk(child);
    else {
      const orphan = [child.poly];
      polygons.push(orphan);
      orphans.push(orphan);
    }
  }
  const adopted = new Set();
  for (const orphan of orphans) {
    const ring = orphan[0];
    const point = insidePoint(ring);
    const homes = polygons.filter(([outer, ...holes]) => isPositive(outer)
      && locate(point, outer) === 1 && holes.every((hole) => locate(point, hole) === -1));
    if (homes.length > 1) throw new Error(`polygonsOf: a clockwise ring at the top of Clipper's tree (${bounds(ring)}) lies in ${homes.length} polygons of the result, which should not overlap`);
    if (homes.length === 0) continue;
    homes[0].push(ring);
    adopted.add(orphan);
  }
  return adopted.size === 0 ? polygons : polygons.filter((polygon) => !adopted.has(polygon));
}

// Where a ring of Clipper's integer points lies, for a refusal: its
// bounding box in metres from the corner of the call's frame.
function bounds(ring) {
  const m = (v) => (v / UNITS_PER_METRE).toFixed(9);
  const xs = ring.map(({ x }) => x);
  const ys = ring.map(({ y }) => y);
  return `bounds x ${m(Math.min(...xs))}..${m(Math.max(...xs))}, y ${m(Math.min(...ys))}..${m(Math.max(...ys))} m from the frame's corner`;
}

// A point strictly inside a ring of Clipper's integer points, exactly, as
// { x, y, d } (BigInt): the point (x / d, y / d), d > 0. It is the middle of
// the first stretch inside the ring along the line halfway between its two
// lowest vertex heights, which passes through no vertex.
function insidePoint(ring) {
  const heights = [...new Set(ring.map(({ y }) => y))].sort((a, b) => a - b);
  if (heights.length < 2) throw new Error(`polygonsOf: a clockwise ring at the top of Clipper's tree with no area (${bounds(ring)})`);
  const twiceY = BigInt(heights[0]) + BigInt(heights[1]);
  const crossings = [];
  for (let k = 0; k < ring.length; k += 1) {
    const [p, q] = [ring[k], ring[(k + 1) % ring.length]];
    const [px, py, qx, qy] = [BigInt(p.x), BigInt(p.y), BigInt(q.x), BigInt(q.y)];
    if ((2n * py < twiceY) === (2n * qy < twiceY)) continue;
    // x = px + (twiceY / 2 - py) (qx - px) / (qy - py), as n / d with d > 0.
    let [n, d] = [2n * px * (qy - py) + (twiceY - 2n * py) * (qx - px), 2n * (qy - py)];
    if (d < 0n) [n, d] = [-n, -d];
    crossings.push({ n, d });
  }
  crossings.sort((a, b) => { const diff = a.n * b.d - b.n * a.d; return diff < 0n ? -1 : diff > 0n ? 1 : 0; });
  const [first, second] = crossings;
  const d = 2n * first.d * second.d;
  return { x: first.n * second.d + second.n * first.d, y: twiceY * first.d * second.d, d };
}

// Where a point { x, y, d } (insidePoint) lies against a ring of Clipper's
// integer points: 1 inside, 0 on its outline, -1 outside, exactly (the
// winding number, its sign ignored).
function locate({ x, y, d }, ring) {
  let winding = 0;
  for (let k = 0; k < ring.length; k += 1) {
    const [p, q] = [ring[k], ring[(k + 1) % ring.length]];
    const [ax, ay, bx, by] = [BigInt(p.x) * d, BigInt(p.y) * d, BigInt(q.x) * d, BigInt(q.y) * d];
    const cross = (bx - ax) * (y - ay) - (by - ay) * (x - ax);
    if (cross === 0n && (x - ax) * (x - bx) <= 0n && (y - ay) * (y - by) <= 0n) return 0;
    if (ay <= y) {
      if (by > y && cross > 0n) winding += 1;
    } else if (by <= y && cross < 0n) winding -= 1;
  }
  return winding === 0 ? -1 : 1;
}

export { ClipType };

// The intersection of two multipolygons in metres, rings without a closing
// point, in the frame of both.
export function intersect(a, b) {
  const frame = frameOf([a, b]);
  if (frame === null) return [];
  const toMetres = (path) => path.map(({ x, y }) => [frame[0] + x / UNITS_PER_METRE, frame[1] + y / UNITS_PER_METRE]);
  return clipPaths(ClipType.Intersection, toPaths(a, frame), toPaths(b, frame)).map((polygon) => polygon.map(toMetres));
}

// Multipolygons in metres combined by `type` (ClipType), each counted as
// one region (NonZero), in the frame of both.
export function combine(type, a, b) {
  const frame = frameOf([a, b]);
  if (frame === null) return [];
  const toMetres = (path) => path.map(({ x, y }) => [frame[0] + x / UNITS_PER_METRE, frame[1] + y / UNITS_PER_METRE]);
  return clipPaths(type, toPaths(a, frame), toPaths(b, frame)).map((polygon) => polygon.map(toMetres));
}

// A multipolygon in metres grown (radius > 0) or shrunk (radius < 0) by
// |radius|, with round corners: Clipper2's offset, its arcs within a 500th
// of the radius (its default). openedBy(m, r) is m shrunk then grown by r,
// without its parts narrower than 2r; closedBy, grown then shrunk, without
// its gaps narrower than 2r.
function offsetBy(paths, delta) {
  const offset = new ClipperOffset();
  offset.addPaths(paths, JoinType.Round, EndType.Polygon);
  const out = [];
  offset.execute(delta * UNITS_PER_METRE, out);
  return out;
}
function morphology(multiPolygon, first, second) {
  const frame = frameOf([multiPolygon]);
  if (frame === null) return [];
  const toMetres = (path) => path.map(({ x, y }) => [frame[0] + x / UNITS_PER_METRE, frame[1] + y / UNITS_PER_METRE]);
  return clipPaths(ClipType.Union, offsetBy(offsetBy(toPaths(multiPolygon, frame), first), second), []).map((polygon) => polygon.map(toMetres));
}
export const openedBy = (multiPolygon, radius) => morphology(multiPolygon, -radius, radius);
export const closedBy = (multiPolygon, radius) => morphology(multiPolygon, radius, -radius);
// A multipolygon shrunk by radius alone (an outline read inward, derive-heights.mjs).
export function shrunkBy(multiPolygon, radius) {
  const frame = frameOf([multiPolygon]);
  if (frame === null) return [];
  const toMetres = (path) => path.map(({ x, y }) => [frame[0] + x / UNITS_PER_METRE, frame[1] + y / UNITS_PER_METRE]);
  return clipPaths(ClipType.Union, offsetBy(toPaths(multiPolygon, frame), -radius), []).map((polygon) => polygon.map(toMetres));
}

// The difference a − b of two multipolygons in metres (way-clip.mjs).
export const difference = (a, b) => combine(ClipType.Difference, a, b);
