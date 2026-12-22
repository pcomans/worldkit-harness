// A single outer shell with open courts. Store offsets from the fitted
// outer start in east/north metres, so a different map origin is harmless
// but moving one light well within a building makes the look stale.
import { pointInRing, segmentsIntersect } from "./geometry.mjs";
import { ringFault } from "./pieces.mjs";
import { round3 } from "./util.mjs";

function cross(a, b) {
  return a.some((p, i) => b.some((q, j) => segmentsIntersect(p, a[(i + 1) % a.length], q, b[(j + 1) % b.length])));
}

export function insideShell(shell, court) {
  return pointInRing(court[0], shell) && !cross(shell, court);
}

export function checkCourts(rings, where, outer = null) {
  if (!Array.isArray(rings)) throw new Error(`${where}: courtyards must be a list of open rings`);
  for (const [i, ring] of rings.entries()) {
    const label = `${where}: courtyard ${i}`;
    if (!Array.isArray(ring) || ring.length < 3 || !ring.every(p => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite))) {
      throw new Error(`${label} needs at least three finite [east, north] points`);
    }
    const fault = ringFault(ring);
    if (fault) throw new Error(`${label}: ${fault}`);
    if (outer && !insideShell(outer, ring)) throw new Error(`${label} is not strictly inside the outer ring`);
    for (let j = 0; j < i; j++) {
      const other = rings[j];
      if (cross(ring, other) || pointInRing(ring[0], other) || pointInRing(other[0], ring)) {
        throw new Error(`${label} touches, crosses or nests with courtyard ${j}`);
      }
    }
  }
}

export function courtOffsets(rings, [x, y]) {
  return rings.map(ring => ring.map(([e, n]) => [round3(e - x), round3(n - y)]));
}

// No numbered faces on a courtyard. Permit a different first point,
// winding and order of the rings, never reuse a ring for a second match.
export function sameCourts(record, current, tolerance) {
  const rest = [...current];
  for (const ring of record) {
    const matches = rest.filter(other => other.length === ring.length && other.some((_, start) =>
      [1, -1].some(dir => ring.every(([x, y], i) => {
        const [e, n] = other[(start + dir * i + ring.length) % ring.length];
        return Math.hypot(x - e, y - n) <= tolerance;
      }))));
    if (matches.length !== 1) return false;
    rest.splice(rest.indexOf(matches[0]), 1);
  }
  return !rest.length;
}
