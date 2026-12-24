// What a drawn building box rests on (PHP-317; docs/SHAPES.md, Buildings,
// Nothing floats). Every box a build draws at level 0 rests on something:
// the ground, the top of another box, or a box beside it, wall to wall,
// reaching over its whole height (a bridge between two buildings, a
// passage opening's slab between its building's walls), or against the wall
// of a building drawn from its file. A box resting on
// nothing (a roof slab with no posts, a raised base standing alone) is
// what a player sees floating: it fails the build, each one said.

import { intersect, shrunkBy } from "./booleans.mjs";
import { CLIP_PIECE_MIN_M2 } from "./building-rules.mjs";
import { area, bounds, boundsOverlap } from "./geometry.mjs";
import { storedSpan } from "./tile-meshes.mjs";

// Two boxes are wall to wall where one grown by this overlaps the other by
// more than CLIP_PIECE_MIN_M2 (a shared stretch of wall over half a metre
// long). Outlines mapped on shared nodes meet to the millimetre once
// rounded; a gap under 2 cm is none a player sees. A corner holds nothing.
export const TOUCH_M = 0.02;
// A building drawn from its file has no box: it holds one where its drawn
// faces lie along the box's side for more than this (metres of wall, as the
// shared stretch above).
const HOLD_M = CLIP_PIECE_MIN_M2 / TOUCH_M;
// The side of the squares boxes are found near one another by (an index only).
const CELL_M = 50;

/**
 * boxes: every drawn box at level 0 ([{ key (its building), footprint,
 * base_elevation_m, height_m }]); lowestGround(footprint, box): the lowest
 * ground under a footprint (metres); tolerance: level 0's vertical
 * tolerance (the drawn ground lies within it of the ground read). Heights
 * as the tiles store them (tile-meshes.mjs storedSpan). Support reaches
 * down to the ground: a box is held where its base is at most `tolerance`
 * over the lowest ground under it; on a held box whose top is its base to
 * the millimetre (the one height both are drawn at), their plans
 * overlapping by more than CLIP_PIECE_MIN_M2 (an edge holds nothing); at
 * its side by a held box wall to wall with it (TOUCH_M) reaching from at
 * or under its base to at or over its top; at its side by a building file's
 * solids (`solids`: their drawn meshes, { positions: [world x, height, z],
 * groups: [{ triangles }] }, each standing on its own base) reaching, as a
 * box must, from at or under its base to at or over its top, where faces
 * drawn within TOUCH_M of the box's wall, between its base and top, run
 * along more than HOLD_M of it. So two floating boxes do not
 * hold each other up. Returns the boxes not held, each { ...box, ground_m
 * (the lowest ground under it) }, in the order given.
 */
export function boxesOnNothing(boxes, { lowestGround, tolerance, solids = [] }) {
  const read = boxes.map((box) => ({ box, ...storedSpan(box), plan: bounds(box.footprint), ground: lowestGround(box.footprint, box) }));
  const held = new Set(read.filter((r) => r.base_mm <= Math.round((r.ground + tolerance) * 1000)));
  const drawn = solids.map(solidBounds);
  for (const r of read) if (!held.has(r) && drawn.some((s) => boundsOverlap(grownBox(r.plan), s.plan) && s.low_mm <= r.base_mm && s.high_mm >= r.top_mm && alongWall(r, s.solid) > HOLD_M)) held.add(r);
  // The boxes by CELL_M squares of their plans, to find those near one another.
  const cells = new Map();
  const cellsOf = (b, margin) => {
    const out = [];
    for (let i = Math.floor((b.min_x - margin) / CELL_M); i <= Math.floor((b.max_x + margin) / CELL_M); i += 1) for (let j = Math.floor((b.min_y - margin) / CELL_M); j <= Math.floor((b.max_y + margin) / CELL_M); j += 1) out.push(`${i},${j}`);
    return out;
  };
  for (const r of read) for (const c of cellsOf(r.plan, 0)) {
    if (!cells.has(c)) cells.set(c, []);
    cells.get(c).push(r);
  }
  // Who could hold a box not on the ground: o under r (o's top r's base, their plans overlapping), or o beside r over r's height, wall to wall.
  const holders = read.map((r) => {
    if (held.has(r)) return [];
    const grown = shrunkBy(r.box.footprint, -TOUCH_M);
    const near = new Set(cellsOf(r.plan, TOUCH_M).flatMap((c) => cells.get(c) ?? []));
    return [...near].filter((o) => o !== r && boundsOverlap(grownBox(r.plan), o.plan) && (
      (o.top_mm === r.base_mm && area(intersect(o.box.footprint, r.box.footprint)) > CLIP_PIECE_MIN_M2)
      || (o.base_mm <= r.base_mm && o.top_mm >= r.top_mm && area(intersect(grown, o.box.footprint)) > CLIP_PIECE_MIN_M2)));
  });
  for (let grew = true; grew;) {
    grew = false;
    read.forEach((r, k) => {
      if (!held.has(r) && holders[k].some((o) => held.has(o))) {
        held.add(r);
        grew = true;
      }
    });
  }
  return read.filter((r) => !held.has(r)).map((r) => ({ ...r.box, ground_m: r.ground }));
}

const grownBox = (a) => ({ min_x: a.min_x - TOUCH_M, min_y: a.min_y - TOUCH_M, max_x: a.max_x + TOUCH_M, max_y: a.max_y + TOUCH_M });

function solidBounds(solid) {
  const plan = { min_x: Infinity, min_y: Infinity, max_x: -Infinity, max_y: -Infinity };
  let [low, high] = [Infinity, -Infinity];
  for (const [x, h, z] of solid.positions) {
    plan.min_x = Math.min(plan.min_x, x);
    plan.max_x = Math.max(plan.max_x, x);
    plan.min_y = Math.min(plan.min_y, -z);
    plan.max_y = Math.max(plan.max_y, -z);
    low = Math.min(low, h);
    high = Math.max(high, h);
  }
  return { solid, plan, low_mm: Math.round(low * 1000), high_mm: Math.round(high * 1000) };
}

// How many metres of a box's walls the faces of a drawn mesh lie along: per
// wall, the part of each triangle within TOUCH_M of its plane, over its
// length and between the box's base and top, read along the wall.
function alongWall({ box, plan, base_mm, top_mm }, { positions, groups }) {
  const [base, top] = [base_mm / 1000, top_mm / 1000];
  const triangles = groups.flatMap((group) => group.triangles).map((t) => t.map((v) => [positions[v][0], -positions[v][2], positions[v][1]]))
    .filter((t) => {
      const [low, high] = [0, 1, 2].map((axis) => t.map((p) => p[axis])).reduce(([l, h], v) => [[...l, Math.min(...v)], [...h, Math.max(...v)]], [[], []]);
      return low[0] <= plan.max_x + TOUCH_M && high[0] >= plan.min_x - TOUCH_M && low[1] <= plan.max_y + TOUCH_M && high[1] >= plan.min_y - TOUCH_M && low[2] < top && high[2] > base;
    });
  let metres = 0;
  for (const polygon of box.footprint) for (const ring of polygon) ring.forEach((a, k) => {
    const b = ring[(k + 1) % ring.length];
    const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (length === 0) return;
    const [ux, uy] = [(b[0] - a[0]) / length, (b[1] - a[1]) / length];
    // Along the wall, off its plane, height.
    const spans = triangles.map((t) => {
      let part = t.map(([x, y, h]) => [(x - a[0]) * ux + (y - a[1]) * uy, (y - a[1]) * ux - (x - a[0]) * uy, h]);
      for (const [axis, sign, limit] of [[0, 1, 0], [0, -1, -length], [1, 1, -TOUCH_M], [1, -1, -TOUCH_M], [2, 1, base], [2, -1, -top]]) part = cut(part, axis, sign, limit);
      return part.length ? [Math.min(...part.map((p) => p[0])), Math.max(...part.map((p) => p[0]))] : null;
    }).filter(Boolean).sort((p, q) => p[0] - q[0]);
    let reached = -Infinity;
    for (const [from, to] of spans) {
      metres += Math.max(0, to - Math.max(from, reached));
      reached = Math.max(reached, to);
    }
  });
  return metres;
}
// The part of a polygon where sign · its coordinate on `axis` is at least `limit`.
function cut(polygon, axis, sign, limit) {
  const out = [];
  polygon.forEach((p, k) => {
    const q = polygon[(k + 1) % polygon.length];
    const [dp, dq] = [sign * p[axis] - limit, sign * q[axis] - limit];
    if (dp >= 0) out.push(p);
    if ((dp < 0) !== (dq < 0)) out.push(p.map((v, m) => v + ((q[m] - v) * dp) / (dp - dq)));
  });
  return out;
}
