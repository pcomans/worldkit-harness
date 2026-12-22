// Library-free area checks for tests: the area a set of multipolygons
// covers, measured without a polygon library, and the checks of a boolean
// result built on it. The build uses one polygon library (Clipper2,
// pipeline/lib/booleans.mjs); these are how the tests judge it.

import { area, bounds, signedRingArea } from "../pipeline/lib/geometry.mjs";

// Areas from different computations of one shape agree to within this.
export const areaSlack = (expected) => 1e-9 * Math.abs(expected) + 1e-6;

// The area covered by any of the multipolygons, computed without a boolean
// library; they may overlap. A polygon covers the points inside an odd
// number of its rings: inside its outer ring and outside its holes. The
// plane is cut into vertical slabs at every x where an edge starts, ends or
// crosses another edge. Within a slab each edge is one straight line and no
// two change order, so the covered length of a vertical line through the
// slab changes linearly with x: the slab's covered area is its width times
// that length at its middle. Exact up to float rounding, which shifting the
// coordinates to the first point keeps small; a crossing of two nearly
// parallel edges may land off its true x, but the edges are then nearly
// together, so the length it misplaces is as small as their gap. Its cost
// grows fast with the E edges it sees: the crossing search is O(E²), and
// each of the O(E + crossings) slabs sorts the edges it cuts, so dense
// input (up to E² crossings) costs O(E³ log E). tiledUnionArea keeps E
// small by measuring one 1 m tile at a time.
export function unionArea(multiPolygons) {
  const edges = []; // [x0, y0, x1, y1, polygon], x0 < x1; vertical edges add no length
  let origin = null;
  let polygons = 0;
  for (const multiPolygon of multiPolygons) {
    for (const polygon of multiPolygon) {
      for (const ring of polygon) {
        origin ??= ring[0];
        for (let index = 0; index < ring.length; index += 1) {
          const [ax, ay] = [ring[index][0] - origin[0], ring[index][1] - origin[1]];
          const next = ring[(index + 1) % ring.length];
          const [bx, by] = [next[0] - origin[0], next[1] - origin[1]];
          if (ax < bx) edges.push([ax, ay, bx, by, polygons]);
          else if (bx < ax) edges.push([bx, by, ax, ay, polygons]);
        }
      }
      polygons += 1;
    }
  }
  edges.sort((a, b) => a[0] - b[0]);
  const yAt = (edge, x) => edge[1] + ((x - edge[0]) * (edge[3] - edge[1])) / (edge[2] - edge[0]);
  const cuts = edges.flatMap((edge) => [edge[0], edge[2]]);
  for (let first = 0; first < edges.length; first += 1) {
    const e = edges[first];
    for (let second = first + 1; second < edges.length && edges[second][0] < e[2]; second += 1) {
      const f = edges[second];
      const [low, high] = [f[0], Math.min(e[2], f[2])];
      const [atLow, atHigh] = [yAt(e, low) - yAt(f, low), yAt(e, high) - yAt(f, high)];
      if ((atLow < 0 && atHigh > 0) || (atLow > 0 && atHigh < 0)) cuts.push(low + ((high - low) * atLow) / (atLow - atHigh));
    }
  }
  cuts.sort((a, b) => a - b);
  let total = 0;
  let active = [];
  let next = 0;
  for (let index = 1; index < cuts.length; index += 1) {
    const [x0, x1] = [cuts[index - 1], cuts[index]];
    if (!(x1 > x0)) continue;
    const middle = (x0 + x1) / 2;
    while (next < edges.length && edges[next][0] < middle) active.push(edges[next++]);
    active = active.filter((edge) => edge[2] > middle);
    // Each polygon's stretches of the line x = middle: its crossings, sorted, in pairs.
    const crossings = active.map((edge) => [edge[4], yAt(edge, middle)]).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    const stretches = [];
    for (let at = 0; at + 1 < crossings.length; at += 2) stretches.push([crossings[at][1], crossings[at + 1][1]]);
    stretches.sort((a, b) => a[0] - b[0]);
    let length = 0;
    let [from, to] = [null, null];
    for (const [low, high] of stretches) {
      if (to === null || low > to) {
        if (to !== null) length += to - from;
        [from, to] = [low, high];
      } else to = Math.max(to, high);
    }
    if (to !== null) length += to - from;
    total += (x1 - x0) * length;
  }
  return total;
}

// unionArea of many multipolygons, one 1 m tile at a time, as its cost
// grows with the cube of the edges it sees: each ring is clipped to the
// tile one side at a time (Sutherland–Hodgman), whose doubled edges along
// the tile's sides add no area. A tile one polygon covers whole is whole.
export function tiledUnionArea(multiPolygons) {
  const clip = (ring, axis, at, keep) => {
    const out = [];
    ring.forEach((q, index) => {
      const p = ring[(index + ring.length - 1) % ring.length];
      if (keep(p[axis]) !== keep(q[axis])) {
        const t = (at - p[axis]) / (q[axis] - p[axis]);
        out.push(axis === 0 ? [at, p[1] + t * (q[1] - p[1])] : [p[0] + t * (q[0] - p[0]), at]);
      }
      if (keep(q[axis])) out.push(q);
    });
    return out;
  };
  const toTile = (ring, x0, y0) => [[0, x0, (v) => v >= x0], [0, x0 + 1, (v) => v <= x0 + 1], [1, y0, (v) => v >= y0], [1, y0 + 1, (v) => v <= y0 + 1]]
    .reduce((points, [axis, at, keep]) => (points.length < 3 ? [] : clip(points, axis, at, keep)), ring);
  // The polygons that may reach each tile, by "x0,y0".
  const tiles = new Map();
  for (const multiPolygon of multiPolygons) {
    for (const polygon of multiPolygon) {
      const box = bounds([polygon]);
      for (let x0 = Math.floor(box.min_x); x0 < box.max_x; x0 += 1) {
        for (let y0 = Math.floor(box.min_y); y0 < box.max_y; y0 += 1) {
          const key = `${x0},${y0}`;
          if (!tiles.has(key)) tiles.set(key, { x0, y0, polygons: [] });
          tiles.get(key).polygons.push(polygon);
        }
      }
    }
  }
  let total = 0;
  for (const { x0, y0, polygons } of tiles.values()) {
    const pieces = [];
    for (const polygon of polygons) {
      const [outer, ...holes] = polygon.map((ring) => toTile(ring, x0, y0));
      if (outer.length >= 3) pieces.push([[outer, ...holes.filter((ring) => ring.length >= 3)]]);
    }
    total += pieces.some((piece) => Math.abs(area(piece) - 1) < 1e-12) ? 1 : unionArea(pieces);
  }
  return total;
}

// The ways a boolean result R of `op` on `args` (as booleans.mjs takes them)
// can be wrong, judged by unionArea alone: [] when it is right. m(·) being
// the area unionArea measures:
// - R's ring area is m(R) (its rings are valid and oriented);
// - a union covers m(parts) and nothing outside them: m(R ∪ parts) = m(parts);
// - an intersection of two lies inside both, with m(A) + m(B) − m(A ∪ B);
// - a difference lies inside the subject and off every clip, with
//   m(A ∪ B) − m(B).
export function booleanErrors(op, args, result) {
  const why = [];
  const operands = op === "difference" ? args : args.filter((multiPolygon) => multiPolygon.length > 0);
  const m = (list) => unionArea(list.filter((multiPolygon) => multiPolygon.length > 0));
  const covered = m([result]);
  let expected = null;
  if (op === "union") expected = m(operands);
  else if (op === "intersect" && operands.length === 2) expected = m([operands[0]]) + m([operands[1]]) - m(operands);
  else if (op === "difference") expected = m(operands) - m(operands.slice(1));
  const slack = areaSlack(Math.max(Math.abs(expected ?? covered), covered));
  const near = (a, b, s = slack) => Math.abs(a - b) <= s;
  const ringArea = result.flat().reduce((sum, ring) => sum + signedRingArea(ring), 0);
  if (!near(ringArea, covered)) why.push(`signed ring area ${ringArea}, covered ${covered} (rings wrong or misoriented)`);
  if (expected != null && !near(covered, expected)) why.push(`covers ${covered}, expected ${expected}`);
  if (op === "union" && !near(m([result, ...operands]), expected)) why.push("covers area outside its parts, or misses a part");
  if (op === "intersect") {
    for (const [index, operand] of operands.entries()) {
      const mo = m([operand]);
      if (!near(m([result, operand]), mo, areaSlack(mo))) why.push(`not inside operand ${index}`);
    }
  }
  if (op === "difference") {
    const subject = m([operands[0]]);
    if (!near(m([result, operands[0]]), subject, areaSlack(subject))) why.push("not inside the subject");
    const clips = m(operands.slice(1));
    if (!near(m([result, ...operands.slice(1)]), covered + clips, areaSlack(covered + clips))) why.push("overlaps a clip");
  }
  return why;
}
