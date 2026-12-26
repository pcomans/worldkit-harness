// One deck where a street's sidewalk is mapped as a bridge of its own
// (docs/DECKS.md, A sidewalk beside its street). Both slabs are drawn at the
// width of their class, which leaves open air between them where the real
// deck is one. The strip between their edges is filled.
import { DECK_COLOUR_SIDE, DECK_COLOUR_TOP, DECK_THICKNESS_M, slabRows } from "./decks.mjs";
import { reach } from "./reach.mjs";
import { BoxIndex } from "./way-geometry.mjs";

// The widest strip filled: a sidewalk's own width, a lane and a shoulder not drawn.
export const JOINT_M = 8;
// Slabs farther apart in height than this are two decks, not one.
const STEP_M = DECK_THICKNESS_M;
// How far the strip runs in under both slabs' edges, and how far below their tops there.
const LAP_M = 0.1, SINK_M = 0.01;
// Slabs nearer than this touch: nothing to fill.
const TOUCH_M = 0.01;

// A bridge for these is one of its own, never a sidewalk's street.
const PATHS = new Set(["footway", "cycleway", "path", "pedestrian", "steps", "bridleway", "corridor"]);

const edgesOf = (plan) => plan.parts.map((part) => {
  const rows = slabRows(plan, part);
  return { rows, sides: [["l", "tl", 1], ["r", "tr", -1]].map(([edge, tilt, sign]) => ({ sign, line: rows.map((row) => row[edge]), tops: rows.map((row) => row.zTop + row[tilt]) })) };
});

// The road deck nearest the point p along the unit vector n, within far metres
// and STEP_M of the height own: { d, top, slab, blocked }, blocked where a path
// lies before it. d is 0 where p is on that deck already. A deck at another
// level is passed over or under.
function nearestRoad(p, n, own, far, slabs) {
  let road = null, path = Infinity;
  const level = (top) => Math.abs(top - own) <= STEP_M;
  for (const slab of slabs) for (const { rows, sides } of slab.parts) {
    if (slab.street && rows.some((row, k) => k > 0 && level(row.zTop) && within(p, [rows[k - 1].l, rows[k - 1].r, row.r, row.l]))) return { d: 0, slab };
    for (const { line, tops } of sides) for (let k = 1; k < line.length; k += 1) {
      const [a, b] = [line[k - 1], line[k]], u = [b[0] - a[0], b[1] - a[1]];
      const cross = n[0] * u[1] - n[1] * u[0];
      if (Math.abs(cross) < 1e-9) continue;
      const v = [a[0] - p[0], a[1] - p[1]];
      const d = (v[0] * u[1] - v[1] * u[0]) / cross, t = (v[0] * n[1] - v[1] * n[0]) / cross;
      if (d < 0 || d > far || t < 0 || t > 1) continue;
      const top = tops[k - 1] + (tops[k] - tops[k - 1]) * t;
      if (!level(top)) continue;
      if (slab.street) {
        if (!road || d < road.d) road = { d, top, slab };
      // The sidewalk's own next way starts where this one ends.
      } else if (d > LAP_M) path = Math.min(path, d);
    }
  }
  return road && { ...road, blocked: path < road.d };
}
// Whether p lies in the convex ring, its edge included.
const within = (p, ring) => {
  const turns = ring.map((a, k) => { const b = ring[(k + 1) % ring.length]; return (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]); });
  return turns.every((v) => v >= -1e-9) || turns.every((v) => v <= 1e-9);
};

/** plans: the drawn decks; tagsOf(key): the map's tags; keepsEdges(key): a deck
 * never joined, one an artist draws. Returns [{ key, beside, length_m, widest_m,
 * solid }], beside the street's ways, each solid closed. */
export function deckJoints({ plans, tagsOf, keepsEdges = () => false }) {
  const far = reach(JOINT_M, "a sidewalk's strip to its street");
  const slabs = plans.filter((plan) => plan.parts?.length).map((plan) => {
    const tags = tagsOf(plan.key) ?? {};
    return { plan, parts: edgesOf(plan), walk: tags.footway === "sidewalk", street: !PATHS.has(tags.highway), kept: keepsEdges(plan.key) };
  });
  const joints = [];
  for (const walk of slabs.filter((s) => s.walk && !s.kept)) {
    const others = slabs.filter((s) => s !== walk);
    for (const { rows, sides } of walk.parts) {
      const runs = sides.map(() => []);
      const close = (side) => {
        if (runs[side].length > 1) joints.push(jointOf(walk.plan.key, sides[side].sign, runs[side]));
        runs[side] = [];
      };
      rows.forEach((row, k) => {
        // Its street is the nearer road of its two sides: what stands off the other is a bridge of its own.
        const hits = sides.map(({ sign, line, tops }) => nearestRoad(line[k], [row.n[0] * sign, row.n[1] * sign], tops[k], far, others));
        const [left, right] = hits.map((hit) => hit?.d ?? Infinity), nearer = left <= right ? 0 : 1;
        sides.forEach(({ sign, line, tops }, side) => {
          const hit = hits[side];
          if (side !== nearer || !hit || hit.blocked || hit.slab.kept || hit.d < TOUCH_M) return close(side);
          const n = [row.n[0] * sign, row.n[1] * sign], out = (m) => [line[k][0] + n[0] * m, line[k][1] + n[1] * m];
          runs[side].push({ key: hit.slab.plan.key, d: hit.d, at: line[k], across: [[out(-LAP_M), tops[k]], [out(0), tops[k]], [out(hit.d), hit.top], [out(hit.d + LAP_M), hit.top]] });
        });
      });
      close(0);
      close(1);
    }
  }
  return joints;
}

function jointOf(key, sign, run) {
  // Round each row: its top across, level where it runs in under a slab, and back along its underside.
  const positions = run.flatMap(({ across }) => [...across.map(([p, h]) => [p, h - SINK_M]), ...across.map(([p, h]) => [p, h - DECK_THICKNESS_M]).reverse()])
    .map(([[x, y], h]) => [x, h, -y].map((v) => Math.round(v * 10000) / 10000));
  const ROUND = 8, top = [], side = [];
  // Looking along the sidewalk its left side's strip lies to the left.
  const quad = (list, a, b, c, d) => list.push(...(sign > 0 ? [[a, c, b], [a, d, c]] : [[a, b, c], [a, c, d]]));
  for (let m = 0; m + 1 < run.length; m += 1) {
    const [p, q] = [ROUND * m, ROUND * m + ROUND];
    for (let e = 0; e < ROUND; e += 1) quad(e < 3 ? top : side, p + e, p + ((e + 1) % ROUND), q + ((e + 1) % ROUND), q + e);
  }
  const last = ROUND * (run.length - 1);
  for (let e = 0; e < 3; e += 1) {
    quad(side, 7 - e, 6 - e, e + 1, e);
    quad(side, last + e, last + e + 1, last + 6 - e, last + 7 - e);
  }
  const length_m = run.slice(1).reduce((sum, r, k) => sum + Math.hypot(r.at[0] - run[k].at[0], r.at[1] - run[k].at[1]), 0);
  return { key, rows: run.map((r) => r.across), beside: [...new Set(run.map((r) => r.key))], length_m, widest_m: Math.max(...run.map((r) => r.d)), solid: { positions, groups: [{ colour: DECK_COLOUR_TOP, triangles: top }, { colour: DECK_COLOUR_SIDE, triangles: side }] } };
}

/** The top of the strips at a plan point, as drawn, or null: what lies under them reads it as it does a deck's (decks.mjs deckTopAt). */
export function jointTopAt(joints) {
  const triangles = new BoxIndex();
  for (const { rows } of joints) for (let m = 1; m < rows.length; m += 1) for (let k = 1; k < rows[m].length; k += 1) {
    const [a, b, c, d] = [rows[m - 1][k - 1], rows[m - 1][k], rows[m][k], rows[m][k - 1]];
    for (const triangle of [[a, b, c], [a, c, d]]) {
      const [x, y] = [0, 1].map((axis) => triangle.map(([p]) => p[axis]));
      triangles.add([Math.min(...x), Math.min(...y), Math.max(...x), Math.max(...y)], triangle);
    }
  }
  return ([x, y]) => {
    let top = null;
    for (const [[a, za], [b, zb], [c, zc]] of triangles.near([x, y, x, y])) {
      const area = (b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1]);
      const u = ((x - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (y - a[1])) / area, v = ((b[0] - a[0]) * (y - a[1]) - (x - a[0]) * (b[1] - a[1])) / area;
      if (!(u >= -1e-9 && v >= -1e-9 && u + v <= 1 + 1e-9)) continue;
      const z = za + u * (zb - za) + v * (zc - za);
      if (top == null || z > top) top = z;
    }
    return top;
  };
}
