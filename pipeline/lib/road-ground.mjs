// The ground each graded road reads (docs/GRADING.md, The ground the fit
// sees), from plain data. A saved road section is bound to its key, to the
// fit (way-fit.mjs) and to this file (solver-sources.mjs, `section`):
// every formula between the survey's heights and the fit is here or in
// covered.mjs.

import { coveredElevation } from "./covered.mjs";
import { ownSideElevation } from "./own-side.mjs";

/** The survey's ground at a plan point (the mesher's triangles), null off it. */
export function surveyHeightOf(surface, G) {
  return (x, y) => {
    const [i, j] = [Math.floor(x / G), Math.floor(y / G)];
    const [u, v] = [x / G - i, y / G - j];
    const corners = u >= v ? [[1 - u, i, j], [u - v, i + 1, j], [v, i + 1, j + 1]] : [[1 - v, i, j], [v - u, i, j + 1], [u, i + 1, j + 1]];
    let sum = 0;
    for (const [w, a, b] of corners) {
      if (w === 0) continue;
      const h = surface.vertexElevation(a, b);
      if (h == null) return null;
      sum += w * h;
    }
    return sum;
  };
}

/**
 * The ground the fit reads along a passage way: (x, y) → the passage's
 * ground where the point's nearest stretch of the way runs inside a
 * building between two points with a ground (interpolated along it, the
 * same across it: under a building there is no crossfall to keep), else
 * null (the caller's ground). pieces: per building passageGround's nodes
 * of this way.
 */
export function passageGroundOf(pieces) {
  // Every stretch of the way, inside (both ends with a ground, one inside)
  // or not: a point reads the passage's ground only where its nearest
  // stretch is one inside.
  const segs = [];
  for (const nodes of pieces) for (let k = 1; k < nodes.length; k += 1) {
    const [a, b] = [nodes[k - 1], nodes[k]];
    segs.push({ a, b, inside: a.z != null && b.z != null && (a.inside || b.inside || b.from_inside) });
  }
  if (!segs.some((g) => g.inside)) return null;
  return (x, y) => {
    let best = null;
    for (const { a, b, inside } of segs) {
      const d = [b.p[0] - a.p[0], b.p[1] - a.p[1]];
      const l2 = d[0] ** 2 + d[1] ** 2;
      if (l2 === 0) continue;
      const t = Math.max(0, Math.min(1, ((x - a.p[0]) * d[0] + (y - a.p[1]) * d[1]) / l2));
      const dist = Math.hypot(a.p[0] + t * d[0] - x, a.p[1] + t * d[1] - y);
      if (!best || dist < best.dist - 1e-9 || (dist <= best.dist + 1e-9 && inside && !best.inside)) best = { dist, inside, z: inside ? a.z + t * (b.z - a.z) : null };
    }
    return Number.isFinite(best?.z) ? best.z : null;
  };
}

// The profile's height at s, straight between its stations (s within them).
export function profileAt(stations, s) {
  let k = 1;
  while (k < stations.length - 1 && stations[k][0] < s) k += 1;
  if (stations.length === 1) return stations[0][1];
  const [a, b] = [stations[k - 1], stations[k]];
  return a[1] + ((b[1] - a[1]) * (s - a[0])) / (b[0] - a[0]);
}

/** The profile's height under plan point p: at p's foot on the way's line (the profile is level across). */
export function profileGroundOf(line, stations) {
  const S = [0];
  for (let k = 1; k < line.length; k += 1) S.push(S[k - 1] + Math.hypot(line[k][0] - line[k - 1][0], line[k][1] - line[k - 1][1]));
  return (x, y) => {
    let best = { s: 0, d: Infinity };
    for (let k = 1; k < line.length; k += 1) {
      const [a, b] = [line[k - 1], line[k]];
      const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
      const l2 = dx * dx + dy * dy;
      if (l2 === 0) continue;
      const t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / l2));
      const d = Math.hypot(x - a[0] - t * dx, y - a[1] - t * dy);
      if (d < best.d) best = { s: S[k - 1] + t * Math.sqrt(l2), d };
    }
    return profileAt(stations, best.s);
  };
}

/**
 * The ground the fit reads: (x, y, source key) → metres, or null off the
 * survey. Per way at most one ground of its own, by its key: `profiles`
 * (profileGroundOf), `passages` (passageGroundOf; null outside the
 * building), `covered` (its stretches, coveredElevation); else the survey on
 * its own side of a drop (ownSideElevation). lines: every way's, by its key.
 * Without a key: the survey itself.
 */
export function roadGround({ survey, lines, profiles, passages, covered }) {
  const under = new Map([...lines].map(([key, line]) => {
    const ownSide = ownSideElevation(line, survey);
    return [key, covered.has(key) ? coveredElevation(line, covered.get(key), ownSide) : ownSide];
  }));
  return (x, y, key) => profiles.get(key)?.(x, y) ?? passages.get(key)?.(x, y) ?? (under.get(key) ?? survey)(x, y);
}
