// Plan-space polygon helpers. A multipolygon is [polygon, ...], a polygon is
// [outer, ...holes], a ring is [[east, north], ...] without a closing point.
// Canonical rings: outer counter-clockwise, holes clockwise (seen from above),
// rotated to start at their smallest point, so equal shapes serialize equally.

import { invariant, round3 } from "./util.mjs";

const EPSILON = 1e-10;

function samePoint(a, b) {
  return a[0] === b[0] && a[1] === b[1];
}

function comparePoint(a, b) {
  return a[0] - b[0] || a[1] - b[1];
}

function compareRings(a, b) {
  for (let index = 0; index < Math.min(a.length, b.length); index += 1) {
    const order = comparePoint(a[index], b[index]);
    if (order !== 0) return order;
  }
  return a.length - b.length;
}

export function signedRingArea(ring) {
  let doubled = 0;
  for (let index = 0; index < ring.length; index += 1) {
    const next = ring[(index + 1) % ring.length];
    doubled += ring[index][0] * next[1] - next[0] * ring[index][1];
  }
  return doubled / 2;
}

// Twice the signed area of triangle abc: positive when it turns
// counter-clockwise. Exact for the ground partition's integer millimetres.
export const orient = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);

// orient's sign, 0 within EPSILON: the point-on-segment and ring-crossing
// tests below take float coordinates (projected OSM points, clipped lines),
// where a point on a line seldom computes as exactly on it.
function orientation(a, b, c) {
  const value = orient(a, b, c);
  if (Math.abs(value) <= EPSILON) return 0;
  return value > 0 ? 1 : -1;
}

function pointOnSegment(point, start, end) {
  return orientation(start, end, point) === 0 &&
    point[0] >= Math.min(start[0], end[0]) - EPSILON &&
    point[0] <= Math.max(start[0], end[0]) + EPSILON &&
    point[1] >= Math.min(start[1], end[1]) - EPSILON &&
    point[1] <= Math.max(start[1], end[1]) + EPSILON;
}

export function segmentsIntersect(a, b, c, d) {
  const abC = orientation(a, b, c);
  const abD = orientation(a, b, d);
  const cdA = orientation(c, d, a);
  const cdB = orientation(c, d, b);
  if (abC !== abD && cdA !== cdB) return true;
  return (abC === 0 && pointOnSegment(c, a, b)) ||
    (abD === 0 && pointOnSegment(d, a, b)) ||
    (cdA === 0 && pointOnSegment(a, c, d)) ||
    (cdB === 0 && pointOnSegment(b, c, d));
}

function assertSimpleRing(ring, label) {
  for (let left = 0; left < ring.length; left += 1) {
    const leftNext = (left + 1) % ring.length;
    for (let right = left + 1; right < ring.length; right += 1) {
      const rightNext = (right + 1) % ring.length;
      if (leftNext === right || rightNext === left) continue;
      invariant(
        !segmentsIntersect(ring[left], ring[leftNext], ring[right], ring[rightNext]),
        `${label} self-intersects at edges ${left} and ${right}`,
      );
    }
  }
}

function canonicalRing(input, counterClockwise, label, { round, validate }) {
  const cleaned = [];
  for (const raw of input) {
    const point = round ? [round3(raw[0]), round3(raw[1])] : [Number(raw[0]), Number(raw[1])];
    invariant(Number.isFinite(point[0]) && Number.isFinite(point[1]), `${label} has non-finite data`);
    if (cleaned.length === 0 || !samePoint(cleaned.at(-1), point)) cleaned.push(point);
  }
  if (cleaned.length > 1 && samePoint(cleaned[0], cleaned.at(-1))) cleaned.pop();
  invariant(cleaned.length >= 3, `${label} has fewer than three distinct vertices`);
  const area = signedRingArea(cleaned);
  invariant(Math.abs(area) > EPSILON, `${label} has zero area`);
  const oriented = (area > 0) === counterClockwise ? cleaned : [...cleaned].reverse();
  let best = oriented;
  for (let index = 1; index < oriented.length; index += 1) {
    if (comparePoint(oriented[index], best[0]) > 0) continue;
    const candidate = [...oriented.slice(index), ...oriented.slice(0, index)];
    if (compareRings(candidate, best) < 0) best = candidate;
  }
  if (validate) assertSimpleRing(best, label);
  return best;
}

// Orients, deduplicates and orders a multipolygon. `round` rounds its
// points to the millimetre first; `validate` checks that every ring is
// simple, for footprints read from OSM.
export function canonicalMultiPolygon(input, { label = "multipolygon", round = false, validate = false } = {}) {
  invariant(Array.isArray(input), `${label} is not an array`);
  const polygons = input.map((polygon, index) => {
    const outer = canonicalRing(polygon[0], true, `${label}[${index}].outer`, { round, validate });
    const holes = polygon.slice(1)
      .map((ring, hole) => canonicalRing(ring, false, `${label}[${index}].hole[${hole}]`, { round, validate }))
      .sort((a, b) => compareRings(a, b));
    return [outer, ...holes];
  });
  return polygons.sort((a, b) => compareRings(a[0], b[0]));
}

export function clipToConvex(ring, window) {
  let points = ring;
  window.forEach((a, edge) => {
    const b = window[(edge + 1) % window.length];
    const side = (p) => orient(a, b, p);
    const clipped = [];
    points.forEach((q, index) => {
      const p = points[(index + points.length - 1) % points.length];
      const [sp, sq] = [side(p), side(q)];
      const crossing = () => {
        const t = sp / (sp - sq);
        return [p[0] + t * (q[0] - p[0]), p[1] + t * (q[1] - p[1])];
      };
      if (sq >= 0) {
        if (sp < 0) clipped.push(crossing());
        clipped.push(q);
      } else if (sp >= 0) clipped.push(crossing());
    });
    points = clipped;
  });
  return points;
}

export function rectangle(minX, minY, maxX, maxY) {
  invariant(minX < maxX && minY < maxY, "Invalid rectangle bounds");
  return [[[[minX, minY], [maxX, minY], [maxX, maxY], [minX, maxY]]]];
}

export function area(multiPolygon) {
  return multiPolygon.reduce((total, polygon) => total + polygon.reduce(
    (sum, ring, index) => sum + (index === 0 ? 1 : -1) * Math.abs(signedRingArea(ring)), 0), 0);
}

export function bounds(multiPolygon) {
  const box = { min_x: Infinity, min_y: Infinity, max_x: -Infinity, max_y: -Infinity };
  for (const polygon of multiPolygon) {
    for (const ring of polygon) {
      for (const [x, y] of ring) {
        box.min_x = Math.min(box.min_x, x);
        box.min_y = Math.min(box.min_y, y);
        box.max_x = Math.max(box.max_x, x);
        box.max_y = Math.max(box.max_y, y);
      }
    }
  }
  invariant(Number.isFinite(box.min_x), "Cannot bound an empty multipolygon");
  return box;
}

export function boundsOverlap(a, b) {
  return a.min_x < b.max_x && b.min_x < a.max_x && a.min_y < b.max_y && b.min_y < a.max_y;
}

export function centroid(multiPolygon) {
  let weightedX = 0;
  let weightedY = 0;
  let total = 0;
  for (const polygon of multiPolygon) {
    for (const [index, ring] of polygon.entries()) {
      let cross = 0;
      let x = 0;
      let y = 0;
      for (let vertex = 0; vertex < ring.length; vertex += 1) {
        const a = ring[vertex];
        const b = ring[(vertex + 1) % ring.length];
        const term = a[0] * b[1] - b[0] * a[1];
        cross += term;
        x += (a[0] + b[0]) * term;
        y += (a[1] + b[1]) * term;
      }
      const sign = index === 0 ? 1 : -1;
      const ringArea = Math.abs(cross / 2);
      weightedX += sign * ringArea * (x / (3 * cross));
      weightedY += sign * ringArea * (y / (3 * cross));
      total += sign * ringArea;
    }
  }
  invariant(total > EPSILON, "Cannot find the centroid of an empty multipolygon");
  return [weightedX / total, weightedY / total];
}

export function pointInRing(point, ring) {
  let inside = false;
  for (let current = 0, previous = ring.length - 1; current < ring.length; previous = current, current += 1) {
    const a = ring[previous];
    const b = ring[current];
    if (pointOnSegment(point, a, b)) return true;
    if ((a[1] > point[1]) !== (b[1] > point[1]) &&
      point[0] < ((b[0] - a[0]) * (point[1] - a[1])) / (b[1] - a[1]) + a[0]) inside = !inside;
  }
  return inside;
}

function pointInPolygon(point, polygon) {
  return pointInRing(point, polygon[0]) && polygon.slice(1).every((hole) => !pointInRing(point, hole));
}

export function pointInMultiPolygon(point, multiPolygon) {
  return multiPolygon.some((polygon) => pointInPolygon(point, polygon));
}

// pointInMultiPolygon as a test for many points against one multipolygon:
// the same answer for every point (for coordinates whose differences stay
// finite: near Number.MAX_VALUE the ring tests' own arithmetic overflows),
// each polygon's outer ring's bounding box worked out once and a polygon
// skipped for a point outside it. A ring with a coordinate that is not a
// finite number is never skipped. The box is
// widened by EPSILON (pointOnSegment counts a point that far past a vertex,
// on its edge's line, as on the boundary) and by a few float spacings at
// the ring's largest coordinate (the ring-crossing test's rounding), so
// outside it no edge holds the point and the ray crosses the ring an even
// number of times: pointInRing is false there.
export function multiPolygonContains(multiPolygon) {
  const boxes = multiPolygon.map(([outer]) => {
    let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
    for (const [x, y] of outer) {
      x0 = Math.min(x0, x);
      y0 = Math.min(y0, y);
      x1 = Math.max(x1, x);
      y1 = Math.max(y1, y);
    }
    const slack = EPSILON + 8 * Number.EPSILON * Math.max(Math.abs(x0), Math.abs(y0), Math.abs(x1), Math.abs(y1));
    // A ring with a coordinate that is not a finite number is never skipped.
    if (!Number.isFinite(slack)) return [-Infinity, -Infinity, Infinity, Infinity];
    return [x0 - slack, y0 - slack, x1 + slack, y1 + slack];
  });
  return (point) => multiPolygon.some((polygon, index) => {
    const [x0, y0, x1, y1] = boxes[index];
    return point[0] >= x0 && point[0] <= x1 && point[1] >= y0 && point[1] <= y1 && pointInPolygon(point, polygon);
  });
}

function distanceToSegment(point, [ax, ay], [bx, by]) {
  const lengthSquared = (bx - ax) ** 2 + (by - ay) ** 2;
  const t = lengthSquared === 0 ? 0
    : Math.max(0, Math.min(1, ((point[0] - ax) * (bx - ax) + (point[1] - ay) * (by - ay)) / lengthSquared));
  return Math.hypot(point[0] - (ax + t * (bx - ax)), point[1] - (ay + t * (by - ay)));
}

// The distance from a point to a polyline.
export function distanceToLine(point, line) {
  let nearest = Infinity;
  for (let index = 1; index < line.length; index += 1) nearest = Math.min(nearest, distanceToSegment(point, line[index - 1], line[index]));
  return nearest;
}

export function lineLength(line) {
  let total = 0;
  for (let index = 1; index < line.length; index += 1) {
    total += Math.hypot(line[index][0] - line[index - 1][0], line[index][1] - line[index - 1][1]);
  }
  return total;
}

// Clipped pieces shorter than this are numerical leftovers, not lines.
const MIN_PIECE_M = 0.01;

// The parts of a polyline inside a multipolygon (boundary included), or
// with { outside: true } the parts outside it, as polylines of at least two
// points and 1 cm. The polygons may overlap: a point is inside if any
// contains it.
export function clipLine(line, multiPolygon, { outside = false } = {}) {
  const edges = multiPolygon.flatMap((polygon) => polygon.flatMap((ring) =>
    ring.map((point, index) => [point, ring[(index + 1) % ring.length]])));
  const pieces = [];
  let current = null;
  for (let index = 1; index < line.length; index += 1) {
    const a = line[index - 1];
    const b = line[index];
    const at = (t) => (t === 0 ? a : t === 1 ? b : [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
    const cuts = [0, 1];
    for (const [c, d] of edges) {
      const denominator = (b[0] - a[0]) * (d[1] - c[1]) - (b[1] - a[1]) * (d[0] - c[0]);
      if (Math.abs(denominator) <= EPSILON) continue;
      const t = ((c[0] - a[0]) * (d[1] - c[1]) - (c[1] - a[1]) * (d[0] - c[0])) / denominator;
      const u = ((c[0] - a[0]) * (b[1] - a[1]) - (c[1] - a[1]) * (b[0] - a[0])) / denominator;
      if (t > 0 && t < 1 && u >= 0 && u <= 1) cuts.push(t);
    }
    cuts.sort((x, y) => x - y);
    for (let cut = 1; cut < cuts.length; cut += 1) {
      const [t0, t1] = [cuts[cut - 1], cuts[cut]];
      if (t1 - t0 <= EPSILON || pointInMultiPolygon(at((t0 + t1) / 2), multiPolygon) === outside) {
        current = null;
        continue;
      }
      if (!current) {
        current = [at(t0)];
        pieces.push(current);
      }
      current.push(at(t1));
    }
  }
  return pieces.filter((piece) => lineLength(piece) >= MIN_PIECE_M);
}

// Where two polylines cross: [{ point, sine }], sine = |sin| of the angle
// between the crossing segments.
export function lineCrossings(first, second) {
  const crossings = [];
  for (let i = 1; i < first.length; i += 1) {
    const [a, b] = [first[i - 1], first[i]];
    for (let j = 1; j < second.length; j += 1) {
      const [c, d] = [second[j - 1], second[j]];
      const r = [b[0] - a[0], b[1] - a[1]];
      const q = [d[0] - c[0], d[1] - c[1]];
      const denominator = r[0] * q[1] - r[1] * q[0];
      if (Math.abs(denominator) <= EPSILON) continue;
      const t = ((c[0] - a[0]) * q[1] - (c[1] - a[1]) * q[0]) / denominator;
      const u = ((c[0] - a[0]) * r[1] - (c[1] - a[1]) * r[0]) / denominator;
      if (t < 0 || t > 1 || u < 0 || u > 1) continue;
      crossings.push({ point: [a[0] + t * r[0], a[1] + t * r[1]], sine: Math.abs(denominator) / (Math.hypot(...r) * Math.hypot(...q)) });
    }
  }
  return crossings;
}

export function circle([x, y], radius, sides = 32) {
  return [[Array.from({ length: sides }, (_, step) => {
    const angle = (step * 2 * Math.PI) / sides;
    return [x + Math.cos(angle) * radius, y + Math.sin(angle) * radius];
  })]];
}

// A line buffered to a ribbon, as convex parts: one rectangle per segment,
// a sector at each bend on its outer side and a half disc at each end, each
// a multipolygon of one counter-clockwise ring. A sector's and a half
// disc's arc runs from one rectangle's corner to the next's with its points
// on the circle of half the width, close enough that no chord falls more
// than ARC_CHORD_M inside it (a fixed 12-gon at each vertex fell short of
// the circle by up to r (1 − cos 15°), 13.6 cm on an 8 m road: a dent at
// every gentle bend). The inner side of a bend is the rectangles' own. The
// parts overlap and are never united: the ground partition's operations
// count a layer's overlapping polygons as one region (ground-partition.mjs).
// caps: [start, end], false to end the ribbon square at that end of the
// line (a road that ends where a bridge or tunnel begins, or at a dead end:
// structures.mjs capsOf).
export const ARC_CHORD_M = 0.01;
// A bend whose outer arc is shorter than this draws no sector: the gap it
// leaves between the two rectangles is under a millimetre wide, finer than
// the partition's millimetre, and a sector of a turn just over nothing is
// a degenerate sliver (turns of 1e-9 rad drew parts of under 1e-6 m²).
const MIN_ARC_M = 0.001;
export function ribbonParts(line, width, label = "line", { caps = [true, true] } = {}) {
  invariant(Number.isFinite(width) && width > 0, `${label} has invalid width ${width}`);
  const radius = width / 2;
  const parts = [];
  const segments = [];
  for (let index = 1; index < line.length; index += 1) {
    const [x0, y0] = line[index - 1];
    const [x1, y1] = line[index];
    const length = Math.hypot(x1 - x0, y1 - y0);
    if (length <= EPSILON) continue;
    const [ux, uy] = [(x1 - x0) / length, (y1 - y0) / length];
    const [nx, ny] = [-uy * radius, ux * radius];
    parts.push([[[[x0 + nx, y0 + ny], [x0 - nx, y0 - ny], [x1 - nx, y1 - ny], [x1 + nx, y1 + ny]]]]);
    segments.push({ from: [x0, y0], to: [x1, y1], angle: Math.atan2(uy, ux) });
  }
  invariant(parts.length > 0, `${label} has no non-zero segment`);
  // The arc round centre c from angle a by `sweep` (counter-clockwise when
  // positive), its points on the circle, as a counter-clockwise ring with
  // the centre when it is a bend's sector.
  const step = radius > ARC_CHORD_M ? 2 * Math.acos(1 - ARC_CHORD_M / radius) : Math.PI / 2;
  const arc = ([x, y], a, sweep) => {
    const n = Math.max(1, Math.ceil(Math.abs(sweep) / step));
    return Array.from({ length: n + 1 }, (_, k) => [x + Math.cos(a + (sweep * k) / n) * radius, y + Math.sin(a + (sweep * k) / n) * radius]);
  };
  // Bends: from the incoming rectangle's outer corner to the outgoing one's.
  for (let k = 1; k < segments.length; k += 1) {
    const [before, after] = [segments[k - 1], segments[k]];
    const turn = Math.atan2(Math.sin(after.angle - before.angle), Math.cos(after.angle - before.angle));
    if (Math.abs(turn) * radius < MIN_ARC_M) continue;
    // The outer side: right of a left turn, left of a right turn.
    const start = before.angle + (turn > 0 ? -Math.PI / 2 : Math.PI / 2);
    const points = arc(after.from, start, turn);
    parts.push([[turn > 0 ? [after.from, ...points] : [after.from, ...points.reverse()]]]);
  }
  // End caps: a half disc from one corner round the end to the other.
  if (caps[0]) {
    const first = segments[0];
    parts.push([[arc(first.from, first.angle + Math.PI / 2, Math.PI)]]);
  }
  if (caps[1]) {
    const last = segments.at(-1);
    parts.push([[arc(last.to, last.angle - Math.PI / 2, Math.PI)]]);
  }
  return parts;
}
