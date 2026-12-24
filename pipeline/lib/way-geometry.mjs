// Plan geometry the way fit's modules share: boxes and a box index, cell
// outlines, and closed-polygon predicates, every one with the same
// tolerance for a point on an edge.

// Two places closer than this are one: far above the rounding of the
// intersections that put them there, far below a millimetre.
export const ON_EDGE_M = 1e-6;
// The place ships plan positions and heights in whole millimetres
// (docs/CHUNK_FORMAT.md): rounding moves a point by at most √2 / 2 of one
// in plan, and so a triangle's corner towards the line of the edge
// opposite by at most √2 of one (its own move and the edge's). No drawn
// triangle is that thin or thinner (its least height, twice its area over
// its longest edge): rounded, none flips or flattens.
export const QUANTUM_M = 0.001;
export const THINNEST_M = Math.SQRT2 * QUANTUM_M;
// How far beyond a drawn outline a crack is looked for, by the drawing
// (way-clip.mjs, faultOf) and by the tests' own scan (way-helpers.mjs,
// cracks). 5 mm was chosen when the tests' scan was added (4cba6a3), not
// derived: 3.5 times THINNEST_M, so the sliver a dropped triangle no
// thicker than that leaves is found with room to spare.
export const CRACK_M = 0.005;
// How far inside triangle P the point p lies: its least distance to the
// line of an edge, negative outside.
export const depthIn = (P, p) => {
  const turn = Math.sign(cross(sub(P[1], P[0]), sub(P[2], P[0])));
  return Math.min(...[0, 1, 2].map((k) => (turn * cross(sub(P[(k + 1) % 3], P[k]), sub(p, P[k]))) / distance(P[k], P[(k + 1) % 3])));
};
export const heightOf = (a, b, c) => Math.abs(cross(sub(b, a), sub(c, a))) / Math.max(distance(a, b), distance(b, c), distance(c, a));

// Plan cells for finding items near a point; speed only.
const INDEX_M = 8;

export const cross = (a, b) => a[0] * b[1] - a[1] * b[0];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1];
export const sub = (a, b) => [a[0] - b[0], a[1] - b[1]];
export const lerp = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
export const distance = (a, b) => Math.hypot(b[0] - a[0], b[1] - a[1]);
export const boxOf = (points) => [Math.min(...points.map((p) => p[0])), Math.min(...points.map((p) => p[1])), Math.max(...points.map((p) => p[0])), Math.max(...points.map((p) => p[1]))];
export const boxesMeet = (a, b) => a[0] <= b[2] && b[0] <= a[2] && a[1] <= b[3] && b[1] <= a[3];
export const grow = (box, by) => [box[0] - by, box[1] - by, box[2] + by, box[3] + by];

// Items with plan boxes, found by box.
export class BoxIndex {
  constructor() {
    this.grid = new Map();
    this.items = [];
  }

  add(box, item) {
    const k = this.items.length;
    this.items.push({ box, item });
    for (let i = Math.floor(box[0] / INDEX_M); i <= Math.floor(box[2] / INDEX_M); i += 1) {
      for (let j = Math.floor(box[1] / INDEX_M); j <= Math.floor(box[3] / INDEX_M); j += 1) {
        const key = `${i},${j}`;
        if (!this.grid.has(key)) this.grid.set(key, []);
        this.grid.get(key).push(k);
      }
    }
  }

  // Only the first k items kept: a cell's later entries are skipped (or
  // name a later item, which near() tests by its own box).
  truncate(k) {
    this.items.length = k;
  }

  // The items whose boxes meet `box`, in the order they were added.
  near(box) {
    const found = new Set();
    for (let i = Math.floor(box[0] / INDEX_M); i <= Math.floor(box[2] / INDEX_M); i += 1) {
      for (let j = Math.floor(box[1] / INDEX_M); j <= Math.floor(box[3] / INDEX_M); j += 1) {
        for (const k of this.grid.get(`${i},${j}`) ?? []) {
          if (k >= this.items.length) continue;
          const b = this.items[k].box;
          if (!(b[0] > box[2] || b[2] < box[0] || b[1] > box[3] || b[3] < box[1])) found.add(k);
        }
      }
    }
    return [...found].sort((a, b) => a - b).map((k) => this.items[k].item);
  }
}

// A cell's outline in plan (P its corners [L0, R0, L1, R1]): right edge,
// then left edge back, a point shared by two corners once. { points, ids }
// (ids the corners' point ids, where given).
export function outline(P, corners = [-1, -1, -1, -1]) {
  const points = [];
  const ids = [];
  for (const k of [1, 3, 2, 0]) {
    if (points.length && points.at(-1)[0] === P[k][0] && points.at(-1)[1] === P[k][1]) continue;
    points.push(P[k]);
    ids.push(corners[k]);
  }
  if (points.length > 1 && points[0][0] === points.at(-1)[0] && points[0][1] === points.at(-1)[1]) {
    points.pop();
    ids.pop();
  }
  return { points, ids };
}

function inside(p, poly) {
  let odd = false;
  for (let i = 0, k = poly.length - 1; i < poly.length; k = i, i += 1) {
    const [a, b] = [poly[k], poly[i]];
    if ((a[1] > p[1]) !== (b[1] > p[1]) && p[0] < a[0] + ((p[1] - a[1]) * (b[0] - a[0])) / (b[1] - a[1])) odd = !odd;
  }
  return odd;
}

// The place of p on segment ab, clamped, and its distance from it.
export function nearestOn(p, a, b) {
  const d = sub(b, a);
  const length2 = dot(d, d);
  const t = length2 > 0 ? Math.max(0, Math.min(1, dot(sub(p, a), d) / length2)) : 0;
  return { t, d: distance(p, lerp(a, b, t)) };
}

// Whether p lies in a closed polygon: inside it, or within ON_EDGE_M of its
// edge.
export function covered(p, poly) {
  if (inside(p, poly)) return true;
  for (let i = 0, k = poly.length - 1; i < poly.length; k = i, i += 1) if (nearestOn(p, poly[k], poly[i]).d <= ON_EDGE_M) return true;
  return false;
}

// Whether segments pq and rs meet, ends and touching included.
export function segmentsMeet(p, q, r, s) {
  const orient = (a, b, c) => cross(sub(b, a), sub(c, a));
  const [d1, d2, d3, d4] = [orient(p, q, r), orient(p, q, s), orient(r, s, p), orient(r, s, q)];
  return d1 * d2 <= 0 && d3 * d4 <= 0 && Math.min(p[0], q[0]) <= Math.max(r[0], s[0]) && Math.min(r[0], s[0]) <= Math.max(p[0], q[0]) && Math.min(p[1], q[1]) <= Math.max(r[1], s[1]) && Math.min(r[1], s[1]) <= Math.max(p[1], q[1]);
}

// Whether two closed polygons (a segment is a polygon of two points) meet:
// their edges meet, or one lies inside the other.
export const polygonsMeet = (a, b) => a.some((p, i) => b.some((r, k) => segmentsMeet(p, a[(i + 1) % a.length], r, b[(k + 1) % b.length]))) || inside(a[0], b) || inside(b[0], a);

// The parts of segment ab in a closed polygon, as [from, to] fractions. It
// is cut where it crosses an edge and where a corner lies on it (a corner
// within ON_EDGE_M), so each part between cuts lies wholly in or wholly out
// and is judged by its middle.
export function partsIn(a, b, poly) {
  const d = sub(b, a);
  const length = Math.hypot(d[0], d[1]);
  const cuts = [0, 1];
  for (let i = 0, k = poly.length - 1; i < poly.length; k = i, i += 1) {
    const e = sub(poly[i], poly[k]);
    const det = cross(d, e);
    if (det !== 0) {
      const w = sub(poly[k], a);
      const s = cross(w, e) / det;
      const u = cross(w, d) / det;
      if (s > 0 && s < 1 && u >= 0 && u <= 1) cuts.push(s);
    }
    const on = nearestOn(poly[i], a, b);
    if (on.d <= ON_EDGE_M && on.t > 0 && on.t < 1) cuts.push(on.t);
  }
  cuts.sort((x, y) => x - y);
  const parts = [];
  for (let i = 0; i + 1 < cuts.length; i += 1) {
    if (!((cuts[i + 1] - cuts[i]) * length > ON_EDGE_M) || !covered(lerp(a, b, (cuts[i] + cuts[i + 1]) / 2), poly)) continue;
    if (parts.length && (cuts[i] - parts.at(-1)[1]) * length <= ON_EDGE_M) parts.at(-1)[1] = cuts[i + 1];
    else parts.push([cuts[i], cuts[i + 1]]);
  }
  return parts;
}
