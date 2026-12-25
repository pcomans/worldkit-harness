// The whole-ground check (docs/GRADING.md, The whole-ground check): the
// ground of one level, every tile of it as it ships, read as one surface.
//
//   1. Every triangle edge is shared by exactly two triangles, but an edge on
//      the world's outer boundary (the outline of the tiles' rectangles),
//      shared by one.
//   2. No corner of one triangle lies inside a neighbour's edge (a T-junction:
//      the edge would be open on one side).
//   3. In plan the triangles' areas add up to the tiles' area, none turned
//      over: nothing drawn twice, nothing missing.
//   4. Every step (one plan point at two or more heights) is listed with its
//      height; a step is built when the mesh has an edge from each height to
//      the next (a face down to it, as the sea's skirt), and open otherwise.
//   5. Every edge shared by two triangles runs one way in one and the other
//      way in the other: the surface faces one way throughout, so with the
//      ground facing up (3) a face down a step (the sea's skirt) faces away
//      from the ground it hangs from.
//   6. No two upright triangles sharing an edge are folded onto each other
//      (in one upright plane, on the same side of their edge): a face down
//      a step whose top crosses its foot (land crossing the water level
//      beside the sea's skirt) is a bowtie, and 3 and 5 do not see it.
//
// Vertices are read as they ship: plan millimetres and heights in tenths of
// a millimetre (slice-stats.mjs). Vertical triangles (no area in plan: the
// skirts) count for 1 and 4, not 3.

import { HEIGHT_UNITS } from "./slice-stats.mjs";

const orient = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);

// What one check holds. Its edges are keyed in Maps, and V8 holds at most
// 2^24 entries in a Map (the next throws "Map maximum size exceeded"); its
// vertices too (by position), numbered from 0. An edge's key is its lower
// vertex number times VERTEX_LIMIT plus its higher: exact (below 2^48) and
// one edge's alone for every number below the limit. The vertex or edge
// past its limit is refused by name (throws) as it comes, before it is
// counted: no level is half-checked. Lower limits only for tests.
export const EDGE_LIMIT = 2 ** 24;
export const VERTEX_LIMIT = 2 ** 24;
export const edgeKey = (a, b) => (a < b ? a * VERTEX_LIMIT + b : b * VERTEX_LIMIT + a);
export const edgeEnds = (key) => [Math.floor(key / VERTEX_LIMIT), key % VERTEX_LIMIT];

// Edge use, the core of items 1 and 5, for any triangle mesh whose vertices
// are numbered (the ground here; a building's solid, solid-checks.mjs): per
// undirected edge, how many triangles run it (`count`) and how many run it
// from its lower vertex number to its higher less those running it back
// (`turns`: 0 when its triangles run it both ways). `onLimit(size)` is
// called before an edge past `edgeLimit` is counted, and must throw.
export function edgeUse({ edgeLimit = EDGE_LIMIT, onLimit }) {
  const count = new Map(); // edgeKey(lo, hi) -> triangles on it
  const turns = new Map(); // edgeKey(lo, hi) -> the triangles running it lo -> hi, less those running it hi -> lo
  return {
    count,
    turns,
    // One triangle's edge, run from vertex p to q; its key.
    add(p, q) {
      const key = edgeKey(p, q);
      const used = count.get(key);
      if (used === undefined && count.size + 1 > edgeLimit) onLimit(count.size + 1);
      count.set(key, (used ?? 0) + 1);
      turns.set(key, (turns.get(key) ?? 0) + (p < q ? 1 : -1));
      return key;
    },
  };
}

export function groundCheck({ vertexLimit = VERTEX_LIMIT, edgeLimit = EDGE_LIMIT } = {}) {
  if (!(vertexLimit <= VERTEX_LIMIT && edgeLimit <= EDGE_LIMIT)) throw new Error(`ground check: limits ${vertexLimit} vertices and ${edgeLimit} edges, over what it can hold (${VERTEX_LIMIT} and ${EDGE_LIMIT})`);
  const refuse = (count, what, limit, tile) => {
    throw new Error(`ground check: ${count} ${what} in one level (at tile ${tile ?? "unnamed"}), over the ${limit} one check can hold (a Map's entries; the edge key's vertex numbers); refused, not checked`);
  };
  const ids = new Map(); // "X,Y,h" -> vertex id
  const plan = []; // id -> [X, Y]
  const heightOf = []; // id -> h (units)
  const atPoint = new Map(); // "X,Y" -> ids there
  let tileNow = null; // the tile being added (said when an edge is refused)
  const use = edgeUse({ edgeLimit, onLimit: (size) => refuse(size, "edges", edgeLimit, tileNow) });
  const [edges, turns] = [use.count, use.turns];
  const upright = new Map(); // edge key -> [{ third: the triangle's other corner, tile }] of the upright triangles on it
  const rects = [];
  const turnedOver = []; // the first 20 triangles turned over: { tile, at: their first corner }
  let [triangles, vertical, flipped, area2] = [0, 0, 0, 0];
  const vertexId = ([X, Y], height, tile) => {
    const h = Math.round(height * HEIGHT_UNITS);
    const key = `${X},${Y},${h}`;
    let id = ids.get(key);
    if (id === undefined) {
      id = plan.length;
      if (id + 1 > vertexLimit) refuse(id + 1, "vertices", vertexLimit, tile);
      ids.set(key, id);
      plan.push([X, Y]);
      heightOf.push(h);
      const at = `${X},${Y}`;
      if (!atPoint.has(at)) atPoint.set(at, []);
      atPoint.get(at).push(id);
    }
    return id;
  };
  return {
    // One tile: { name (said where a fault is), bounds: [west, south,
    // east, north] mm (or a list of them: the rectangles it covers),
    // vertices: [{ point: [east, north] mm, height }], triangles: [{
    // corners }] }.
    add({ name = null, bounds, vertices, triangles: list }) {
      rects.push(...(Array.isArray(bounds[0]) ? bounds : [bounds]));
      // Only the vertices a triangle uses (a tile may keep others).
      const local = new Map();
      const idOf = (v) => {
        if (!local.has(v)) local.set(v, vertexId(vertices[v].point, vertices[v].height, name));
        return local.get(v);
      };
      for (const { corners } of list) {
        const [a, b, c] = corners.map(idOf);
        triangles += 1;
        const turn = orient(plan[a], plan[b], plan[c]);
        if (turn === 0) vertical += 1;
        else if (turn < 0) {
          flipped += 1;
          if (turnedOver.length < 20) turnedOver.push({ tile: name, at: [plan[a][0] / 1000, plan[a][1] / 1000] });
        }
        area2 += turn;
        for (const [p, q, r] of [[a, b, c], [b, c, a], [c, a, b]]) {
          tileNow = name;
          const key = use.add(p, q);
          if (turn !== 0) continue;
          if (!upright.has(key)) upright.set(key, []);
          upright.get(key).push({ third: r, tile: name });
        }
      }
    },
    // The findings: counts, and up to `listed` examples of each fault, in
    // plan metres; steps: every one, { at, step_m, built }.
    result({ listed = 20 } = {}) {
      // The outer boundary: an edge along a rectangle's side with no
      // rectangle on its other side.
      // The rectangles by plan square, as wide as the widest of them.
      const square = rects.reduce((w, [x0, y0, x1, y1]) => Math.max(w, x1 - x0, y1 - y0), 1);
      const bySquare = new Map();
      for (const rect of rects) {
        for (let i = Math.floor(rect[0] / square); i <= Math.floor(rect[2] / square); i += 1) for (let j = Math.floor(rect[1] / square); j <= Math.floor(rect[3] / square); j += 1) {
          const key = `${i},${j}`;
          if (!bySquare.has(key)) bySquare.set(key, []);
          bySquare.get(key).push(rect);
        }
      }
      const squareAt = (x, y) => bySquare.get(`${Math.floor(x / square)},${Math.floor(y / square)}`) ?? [];
      const inside = ([x, y]) => squareAt(x, y).some(([x0, y0, x1, y1]) => x > x0 && x < x1 && y > y0 && y < y1);
      const outer = (p, q) => {
        // A vertical edge (one plan point): on the outline when the point is.
        if (p[0] === q[0] && p[1] === q[1]) {
          const around = [[-0.5, -0.5], [0.5, -0.5], [-0.5, 0.5], [0.5, 0.5]].filter(([dx, dy]) => inside([p[0] + dx, p[1] + dy])).length;
          return around > 0 && around < 4;
        }
        if (p[0] !== q[0] && p[1] !== q[1]) return false;
        // Along x (axis 0) or y: on the outline wherever exactly one side
        // is inside, checked between every rectangle corner along it (a
        // tile of several rectangles, a coarse level's, has outline edges
        // longer than one of them).
        const axis = p[1] === q[1] ? 0 : 1;
        const [lo, hi] = [Math.min(p[axis], q[axis]), Math.max(p[axis], q[axis])];
        // Only a rectangle within half a millimetre of the edge can hold a point tried below.
        const beside = [];
        for (let i = Math.floor(lo / square); i <= Math.floor(hi / square); i += 1) for (const off of [-0.5, 0.5]) {
          const [u, v] = [i * square, p[1 - axis] + off];
          beside.push(...(axis === 0 ? squareAt(u, v) : squareAt(v, u)));
        }
        const cuts = [lo, ...new Set(beside.flatMap((r) => [r[axis], r[axis + 2]]).filter((v) => v > lo && v < hi))].sort((a, b) => a - b);
        cuts.push(hi);
        return cuts.slice(1).every((b, k) => {
          const m = axis === 0 ? [(cuts[k] + b) / 2, p[1]] : [p[0], (cuts[k] + b) / 2];
          const n = axis === 0 ? [[m[0], m[1] - 0.5], [m[0], m[1] + 0.5]] : [[m[0] - 0.5, m[1]], [m[0] + 0.5, m[1]]];
          return n.filter(inside).length === 1;
        });
      };
      const where = (id) => [plan[id][0] / 1000, plan[id][1] / 1000];
      // Vertices by plan cell, for T-junctions.
      const cell = 4000;
      const byCell = new Map();
      plan.forEach(([X, Y], id) => {
        const key = `${Math.floor(X / cell)},${Math.floor(Y / cell)}`;
        if (!byCell.has(key)) byCell.set(key, []);
        byCell.get(key).push(id);
      });
      const pointsOn = (a, b) => {
        const [p, q] = [plan[a], plan[b]];
        const found = [];
        for (let i = Math.floor(Math.min(p[0], q[0]) / cell); i <= Math.floor(Math.max(p[0], q[0]) / cell); i += 1) {
          for (let j = Math.floor(Math.min(p[1], q[1]) / cell); j <= Math.floor(Math.max(p[1], q[1]) / cell); j += 1) {
            for (const id of byCell.get(`${i},${j}`) ?? []) {
              const r = plan[id];
              if (orient(p, q, r) !== 0 || (r[0] === p[0] && r[1] === p[1]) || (r[0] === q[0] && r[1] === q[1])) continue;
              if ((r[0] - p[0]) * (q[0] - p[0]) + (r[1] - p[1]) * (q[1] - p[1]) > 0 && (r[0] - q[0]) * (p[0] - q[0]) + (r[1] - q[1]) * (p[1] - q[1]) > 0) found.push(id);
            }
          }
        }
        return found;
      };
      // Two upright triangles on edge p q (vertex ids), their other corners
      // r and s: folded when all four lie in one upright plane and r and s
      // on the same side of p q in it. Exact: plan millimetres and height
      // units are integers, the plane's coordinate along its plan line a
      // dot product with an integer direction.
      const folded = (p, q, r, s) => {
        const P = [p, q, r, s].map((id) => plan[id]);
        const same = (u, v) => u[0] === v[0] && u[1] === v[1];
        const from = same(P[0], P[1]) ? P[2] : P[1];
        if (same(P[0], from) || orient(P[0], from, P[3]) !== 0 || orient(P[0], from, P[2]) !== 0) return false;
        const [dx, dy] = [BigInt(from[0] - P[0][0]), BigInt(from[1] - P[0][1])];
        const [t, h] = [P.map((u) => BigInt(u[0] - P[0][0]) * dx + BigInt(u[1] - P[0][1]) * dy), [p, q, r, s].map((id) => BigInt(heightOf[id]))];
        const side = (k) => {
          const d = (t[1] - t[0]) * (h[k] - h[0]) - (h[1] - h[0]) * (t[k] - t[0]);
          return d > 0n ? 1 : d < 0n ? -1 : 0;
        };
        return side(2) !== 0 && side(2) === side(3);
      };
      const [open, overShared, tJunctions, sameWay, folds] = [[], [], [], [], []];
      let [outerEdges, openCount, overCount, tCount, sameWayCount, foldCount] = [0, 0, 0, 0, 0, 0];
      for (const [key, list] of upright) {
        if (list.length !== 2) continue;
        const [a, b] = edgeEnds(key);
        if (!folded(a, b, list[0].third, list[1].third)) continue;
        foldCount += 1;
        if (folds.length < listed) folds.push({ tile: list[0].tile, at: where(a), to: where(b), heights: [heightOf[a], heightOf[b]].map((h) => h / HEIGHT_UNITS) });
      }
      for (const [key, count] of edges) {
        if (count === 2) {
          if (turns.get(key) !== 0) {
            sameWayCount += 1;
            if (sameWay.length < listed) {
              const [a, b] = edgeEnds(key);
              sameWay.push({ at: where(a), to: where(b) });
            }
          }
          continue;
        }
        const [a, b] = edgeEnds(key);
        if (count > 2) {
          overCount += 1;
          if (overShared.length < listed) overShared.push({ at: where(a), to: where(b), triangles: count });
          continue;
        }
        if (outer(plan[a], plan[b])) {
          outerEdges += 1;
          continue;
        }
        const on = pointsOn(a, b);
        if (on.length > 0) {
          tCount += 1;
          if (tJunctions.length < listed) tJunctions.push({ at: where(on[0]), edge: [where(a), where(b)] });
        } else {
          openCount += 1;
          if (open.length < listed) open.push({ at: where(a), to: where(b), heights: [heightOf[a], heightOf[b]].map((h) => h / HEIGHT_UNITS) });
        }
      }
      const steps = [];
      for (const list of atPoint.values()) {
        if (list.length < 2) continue;
        const sorted = [...list].sort((p, q) => heightOf[p] - heightOf[q]);
        const built = sorted.every((id, k) => k === 0 || edges.has(edgeKey(sorted[k - 1], id)));
        steps.push({ at: where(sorted[0]), step_m: (heightOf[sorted.at(-1)] - heightOf[sorted[0]]) / HEIGHT_UNITS, built });
      }
      steps.sort((p, q) => q.step_m - p.step_m || p.at[0] - q.at[0] || p.at[1] - q.at[1]);
      const expected = rects.reduce((sum, [x0, y0, x1, y1]) => sum + (x1 - x0) * (y1 - y0), 0) / 1e6;
      const unbuilt = steps.filter((s) => !s.built);
      const over = (m, list) => list.filter((s) => s.step_m > m).length;
      return {
        tiles: rects.length, triangles, vertices: plan.length, vertical_triangles: vertical, flipped_triangles: flipped,
        edges: edges.size, outer_edges: outerEdges, open_edges: openCount, over_shared_edges: overCount, t_junctions: tCount, same_way_edges: sameWayCount, folded_edges: foldCount,
        plan_area_m2: area2 / 2e6, tiles_area_m2: expected, area_difference_m2: area2 / 2e6 - expected,
        steps: steps.length, built_steps: steps.length - unbuilt.length, open_steps: unbuilt.length,
        open_steps_over: { "0.02": over(0.02, unbuilt), "0.05": over(0.05, unbuilt), "0.1": over(0.1, unbuilt) },
        worst_open_step_m: unbuilt[0]?.step_m ?? 0,
        examples: { open, over_shared: overShared, t_junctions: tJunctions, same_way: sameWay, folded: folds, turned_over: turnedOver.slice(0, listed), open_steps: unbuilt.slice(0, listed), built_steps: steps.filter((s) => s.built).slice(0, 5) },
        all_steps: steps,
      };
    },
  };
}

// Whether a level's ground passes: no open or over-shared edge, no
// T-junction, no edge run the same way by both its triangles, nothing turned
// over or folded, the plan area the tiles' (to a square millimetre per
// tile, the rounding of their corners), no open step.
export function groundCheckFailures(result) {
  const failures = [];
  if (result.open_edges) failures.push(`${result.open_edges} open edges`);
  if (result.over_shared_edges) failures.push(`${result.over_shared_edges} edges shared by more than two triangles`);
  if (result.t_junctions) failures.push(`${result.t_junctions} T-junctions`);
  if (result.same_way_edges) failures.push(`${result.same_way_edges} edges run the same way by both their triangles`);
  if (result.flipped_triangles) {
    const [first] = result.examples.turned_over;
    failures.push(`${result.flipped_triangles} triangles turned over (the first in tile ${first.tile ?? "unnamed"} at ${first.at.join(", ")} m)`);
  }
  if (result.folded_edges) {
    const [first] = result.examples.folded;
    failures.push(`${result.folded_edges} edges where two upright triangles fold onto each other (the first in tile ${first.tile ?? "unnamed"} at ${first.at.join(", ")} m, heights ${first.heights.join(" and ")} m)`);
  }
  if (Math.abs(result.area_difference_m2) > 1e-6 * result.tiles) failures.push(`plan area off the tiles' by ${result.area_difference_m2} m²`);
  if (result.open_steps) failures.push(`${result.open_steps} open steps (worst ${result.worst_open_step_m} m)`);
  return failures;
}
