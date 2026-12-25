// Where the gate on the shipped roads reads them (docs/GRADING.md): made
// from plain data, so each of the build's threads can make its own.
import { multiPolygonContains } from "./geometry.mjs";

// The road check includes both sides of every T0 rectangle. A lattice
// lookup alone would lose the east and north edges of a sparse selection.
// Bucket the same metre values we compare, including each upper bucket.
export function roadCoverage(quarters) {
  const rows = new Map();
  const bucket = metres => Math.floor(metres / 128);
  for (const { rect } of quarters) {
    const box = rect.map(v => v / 1000);
    const [left, bottom, right, top] = box.map(bucket);
    for (let j = bottom; j <= top; j++) {
      if (!rows.has(j)) rows.set(j, new Map());
      const row = rows.get(j);
      for (let i = left; i <= right; i++) {
        if (!row.has(i)) row.set(i, []);
        row.get(i).push(box);
      }
    }
  }
  return ([x, y]) => {
    const candidates = rows.get(bucket(y))?.get(bucket(x));
    if (!candidates) return false;
    for (const box of candidates) {
      if (x >= box[0] && x <= box[2] && y >= box[1] && y <= box[3]) return true;
    }
    return false;
  };
}

/** The gate's `ground` (way-check.mjs measureShipped): the place less its
 * water, on the full quarters. `left`: the points asked for and not read,
 * under a deck carried on along its road (`carried`: build-decks.mjs
 * carriedZones), where the road is not shipped, and on the ways graded at a
 * hand profile (`profiled`), whose deck is drawn there and no ribbon. */
export function gateGround({ quarters, clip, sea, carried, profiled }) {
  const left = { carried: 0, profiled: 0 };
  const inSelection = roadCoverage(quarters);
  // The clip and the sea as tests with each polygon's box worked out once
  // (geometry.mjs multiPolygonContains, pointInMultiPolygon's answers).
  const [inClip, inSea] = [multiPolygonContains(clip), multiPolygonContains(sea)];
  const underCarried = (p) => carried.some(({ line, half, box }) => p[0] >= box[0] && p[0] <= box[2] && p[1] >= box[1] && p[1] <= box[3] && line.slice(1).some((b, k) => {
    const a = line[k];
    const d = [b[0] - a[0], b[1] - a[1]];
    const l2 = d[0] ** 2 + d[1] ** 2;
    const t = l2 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * d[0] + (p[1] - a[1]) * d[1]) / l2)) : 0;
    return Math.hypot(a[0] + t * d[0] - p[0], a[1] + t * d[1] - p[1]) <= half;
  }));
  const ground = (p, way) => {
    if (!(inSelection(p) && inClip(p) && !inSea(p))) return false;
    if (underCarried(p)) {
      left.carried += 1;
      return false;
    }
    if (profiled.has(way)) {
      left.profiled += 1;
      return false;
    }
    return true;
  };
  return { ground, left };
}
