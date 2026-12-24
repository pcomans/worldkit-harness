// One run's heights (docs/GRADING.md, The fit): least squares to the
// surveyed ground (way-sample.mjs), subject to the check's limits less the
// margin the shipped heights' rounding needs (way-lines.mjs, targetAt).
// The run's unknowns are its free points' heights; every other point of it
// is a blend of them and of its hosts' fitted points.
//
// Only the limits that bind are imposed: from the unconstrained least
// squares, each round reads every travel line's change of grade at every
// corner it is read at (way-lines.mjs) and every cross-section part's
// tilt; along each line the worst broken corner, and every broken corner
// more than two base lengths from one already taken, and every broken
// tilt, join the limits, and the least squares under them is solved again
// (LeastSquares, limited-least-squares.mjs), until nothing is broken. Each
// round adds a limit and there are finitely many, so the rounds end; a
// result under some of the limits that meets the others is the result
// under all of them.
//
// Where the limits cannot all be met (a road held between two hosts whose
// heights leave it no room), each is raised by its slack e, with the least
// total slack over the limits imposed (leastSlack), and the least squares
// solved under the raised limits; the lines over the limit are reported.
//
// What the limits moved, the fitted heights less the unconstrained least
// squares', is reported where it is more than `report` (spots).

import { LeastSquares, leastSlack } from "./limited-least-squares.mjs";
import { NotPositiveDefinite, SymmetricMatrix } from "./sparse-cholesky.mjs";
import { BoxIndex, ON_EDGE_M, QUANTUM_M, THINNEST_M, boxOf, cross, depthIn, distance, grow, lerp, sub } from "./way-geometry.mjs";
import { MERGE_M, OFFSETS, TOLERANCE, cellsMeet, changeAt, changeTerms, forEachRow, locate, nextOf, readsJoint, targetAt } from "./way-lines.mjs";
import { Undrawable } from "./way-surface.mjs";

// A cross-section's tilt target: the limit less what the shipped rounding
// can add to the tilt. Each end's height lies within q / 2 of the fit's (q
// on the difference) and its plan position within q / 2 on each axis (the
// width up to √2 q shorter), so a tilt d / w at the target reads at most
// (d + q) / (w − √2 q), the limit (a trial place, 2026-11-13: with
// the heights' q alone a service road's section read 0.40006 as shipped,
// and its stretch was left on the survey above a cliff).
export const tiltTarget = (limit, width) => Math.max(0, limit - (QUANTUM_M * (1 + Math.SQRT2 * limit)) / width);

// Σ coefficient · expression, as one expression. A coefficient that
// cancels to below √ε of the parts that formed it has lost at least half
// its digits: it is rounding, and zero. So a change of grade along a line
// whose points all lie on one straight piece of a free point's reach is a
// constant, not a row with a coefficient of 1e-12 that only absurd heights
// could move.
const ROUNDING = Math.sqrt(Number.EPSILON);
function combine(list) {
  let constant = 0;
  const terms = new Map();
  for (const [value, c] of list) {
    if (c === 0) continue;
    constant += c * value.constant;
    for (const [u, k] of value.terms) {
      const [sum, size] = terms.get(u) ?? [0, 0];
      terms.set(u, [sum + c * k, size + Math.abs(c * k)]);
    }
  }
  return { constant, terms: [...terms].filter(([, [sum, size]]) => Math.abs(sum) > ROUNDING * size).map(([u, [sum]]) => [u, sum]).sort((a, b) => a[0] - b[0]) };
}

// Solves run `run` of the surface: its pieces, lines and cross-section
// pieces are those from `first` ({ pieces, travel, sections } counts
// before it was drawn). Sets its points' heights and returns its
// conflicts, its spots, and its points' heights by place, `heights`.
//
// `given`: a joint's strip (way-spans.mjs) takes the heights its context's
// fit found at the same places. A point of it with none (the context's
// ground there could not be drawn) is refused.
export function solveRun(surface, run, first, { ways, limits, sample, totals, hostRuns, beside, report, given = null }) {
  const local = new Map();
  for (let id = first.points; id < surface.x.length; id += 1) if (surface.run[id] === run && surface.def[id] === null) local.set(id, local.size);
  const n = local.size;
  if (!n && first.travel === surface.travel.length) return { conflicts: [], spots: [], heights: [] };
  const memo = new Map();
  const expression = (g) => {
    if (memo.has(g)) return memo.get(g);
    let value;
    if (surface.z[g] !== undefined) value = { constant: surface.z[g], terms: [] };
    else if (local.has(g)) value = { constant: 0, terms: [[local.get(g), 1]] };
    else value = combine(surface.def[g].map(([id, c]) => [expression(id), c]));
    memo.set(g, value);
    return value;
  };
  const linear = (terms) => combine(terms.map(([g, c]) => [expression(g), c]));

  // The data: each piece's samples as normal equations on the two points
  // of the travel line each lies on (a cell) or on the corners of the
  // triangle each lies in (a region's; the one it lies least outside of, as
  // rounding decides on an edge).
  const P = new SymmetricMatrix(n);
  const q = new Float64Array(n);
  const where = new Map();
  for (let k = first.pieces; k < surface.pieces.length; k += 1) {
    const piece = surface.pieces[k];
    const { draw, travel, s, part, way } = piece;
    const parts = (travel ? OFFSETS.map((_, i) => [travel.ids[0][i], travel.ids[1][i]]) : draw).map((T) => ({ T, A: T.map((id) => surface.at(id)), G: new Float64Array(T.length ** 2), h: new Float64Array(T.length) }));
    sample(piece, ({ p, z, weight, lane, t }) => {
      totals.samples += 1;
      let [best, weights] = travel ? [parts[lane], [1 - t, t]] : [null, null];
      for (const candidate of travel ? [] : parts) {
        const w = weightsIn(candidate.A, p);
        if (!best || Math.min(...w) > Math.min(...weights)) [best, weights] = [candidate, w];
      }
      const m = weights.length;
      for (let a = 0; a < m; a += 1) {
        best.h[a] += weight * weights[a] * z;
        for (let b = 0; b < m; b += 1) best.G[m * a + b] += weight * weights[a] * weights[b];
      }
    });
    // Each free point's way and place along its part, for the spots.
    for (const [i, ids] of (travel ? travel.ids : draw).entries()) for (const id of ids) if (local.has(id) && !where.has(id)) where.set(id, { way, part, s: travel ? s[i] : (s[0] + s[1]) / 2 });
    for (const { T, G, h } of parts) {
      const m = T.length;
      const corners = T.map(expression);
      for (let a = 0; a < m; a += 1) {
        let rhs = h[a];
        for (let b = 0; b < m; b += 1) rhs -= G[m * a + b] * corners[b].constant;
        for (const [i, ci] of corners[a].terms) {
          q[i] += ci * rhs;
          for (let b = 0; b < m; b += 1) for (const [k2, ck] of corners[b].terms) if (i <= k2 && G[m * a + b] !== 0) P.add(i, k2, G[m * a + b] * ci * ck);
        }
      }
    }
  }
  const data = P.done();
  const givenAt = given && heightsByPlace(given);
  const givenOf = new Map(given ? [...local.keys()].map((g) => [g, givenAt(surface.at(g))]) : []);
  // Every unknown a corner of some sampled triangle, and the samples
  // determining every unknown (their matrix positive definite). Where they
  // do not (a corner of the ground drawn beyond the mapped width, where
  // nothing is read), the cells of its part with that point are refused
  // (way-fit.mjs): Undrawable.
  const unread = (g, reason) => {
    const cells = [];
    let part;
    for (let k = first.pieces; k < surface.pieces.length; k += 1) {
      if (!surface.pieces[k].draw.some((T) => T.includes(g))) continue;
      part = surface.pieces[k].part;
      cells.push(surface.pieces[k].cell);
    }
    return new Undrawable(reason, Math.min(...cells), { last: Math.max(...cells), part });
  };
  const globalOf = [...local.keys()];
  for (const [g, height] of givenOf) if (height === null) throw unread(g, "a point of a joint lies where its context is not fitted");
  for (const [g, u] of local) {
    if (!(data.idx[data.ptr[u]] === u && data.val[data.ptr[u]] > 0)) throw unread(g, "a point of its ground lies where no survey is read");
  }
  let solver = null;
  try {
    if (n && !given) solver = new LeastSquares(data, q);
  } catch (error) {
    if (!(error instanceof NotPositiveDefinite)) throw error;
    throw unread(globalOf[error.unknown], "the survey read does not determine its ground's heights");
  }
  totals.unknowns += n;
  totals.largest_run = Math.max(totals.largest_run, n);

  // The limits: every travel line's change of grade at every corner it is
  // read at, every cross-section part's tilt, each with its target.
  const profiles = given ? [] : travelProfiles(surface, run, first, { hostRuns, beside, base: limits.grade_change_base_m }, expression, linear);
  const [least, base] = [limits.grade_change_least_m, limits.grade_change_base_m];
  const tilts = [];
  for (let k = first.sections; k < surface.sections.length; k += 1) {
    const { ids: [a, b] } = surface.sections[k];
    const width = Math.hypot(surface.x[a] - surface.x[b], surface.y[a] - surface.y[b]);
    tilts.push({ k, row: linear([[a, 1 / width], [b, -1 / width]]), target: tiltTarget(limits.crossfall, width) });
  }
  const imposed = [];
  const seen = new Set();
  const impose = ({ constant, terms }, target, tilt = false) => {
    if (!terms.length) return;
    const row = { idx: Int32Array.from(terms, ([u]) => u), val: Float64Array.from(terms, ([, c]) => c), d: constant, t: target, tilt };
    imposed.push(row);
    for (const sign of [1, -1]) solver.limit(row.idx, row.val.map((v) => sign * v), target - sign * constant);
  };
  const valueOf = (e, v) => e.terms.reduce((sum, [u, c]) => sum + c * v[u], e.constant);
  const heightsOf = (profile, v) => profile.h.map((e) => valueOf(e, v));
  // Once the limits cannot all be met, every broken corner joins at once:
  // the least slack moves from round to round, and a corner or two at a
  // time would take a round each.
  let conflicting = false;
  // How far the least-slack programme stopped short of the least total
  // slack (its duality gap), where it did: reported with the conflicts.
  let short = 0;
  let x = given ? Float64Array.from(givenOf.values()) : solver?.x;
  for (let added = Infinity; solver && added;) {
    added = 0;
    profiles.forEach((profile, p) => {
      const h = heightsOf(profile, x);
      const broken = [];
      forEachRow(profile, least, base, (s, b) => {
        totals.rows += 1;
        const over = Math.abs(changeAt(profile, h, s, b)) - targetAt(profile, limits.grade_change, s, b);
        if (over > TOLERANCE && !seen.has(`${p} ${s} ${b}`)) broken.push({ s, b, over });
      });
      broken.sort((u, v) => v.over - u.over || u.s - v.s || u.b - v.b);
      const taken = [];
      for (const { s, b } of broken) {
        if (!conflicting && taken.some((t) => Math.abs(t - s) < 2 * base)) continue;
        taken.push(s);
        seen.add(`${p} ${s} ${b}`);
        impose(combine(changeTerms(profile, s, b).map(([i, w]) => [profile.h[i], w])), targetAt(profile, limits.grade_change, s, b));
        added += 1;
      }
    });
    for (const tilt of tilts) {
      if (tilt.imposed || !(Math.abs(valueOf(tilt.row, x)) > tilt.target + TOLERANCE)) continue;
      tilt.imposed = true;
      impose(tilt.row, tilt.target, true);
      added += 1;
    }
    if (!added) break;
    if (conflicting || !solver.solve(TOLERANCE)) {
      // Each change of grade raised by its excess where the least total
      // slack is found, the cross-fall held: the slack goes where the road
      // is read along.
      // The least-slack programme starts from the least squares under half
      // each tilt's limit; where even the tilts cannot all be met (a part
      // of a cross-section held between two hosts), every limit takes
      // slack. Every limit is raised by the tolerance too, so that the
      // limits so raised have room the arithmetic cannot close.
      conflicting = true;
      const start = new LeastSquares(data, q);
      for (const { idx, val, d, t, tilt } of imposed) if (tilt) for (const sign of [1, -1]) start.limit(idx, val.map((v) => sign * v), t / 2 - sign * d);
      const hard = start.solve(TOLERANCE);
      const { x: least, gap } = leastSlack(imposed.map((row) => ({ ...row, hard: hard && row.tilt, t: row.t + (hard && row.tilt ? 2 * TOLERANCE : 0) })), hard ? start.x : solver.x, TOLERANCE);
      short = gap > TOLERANCE ? gap : 0;
      imposed.forEach((row, r) => {
        const e = Math.max(0, Math.abs(valueOf({ constant: row.d, terms: [...row.idx].map((u, k) => [u, row.val[k]]) }, least)) - row.t);
        solver.limits[2 * r].h = row.t + e + TOLERANCE - row.d;
        solver.limits[2 * r + 1].h = row.t + e + TOLERANCE + row.d;
      });
      // The least squares under the raised limits, or, where the arithmetic
      // cannot find it (a held piece's limits nearly dependent, their
      // multipliers up to 1e11), the least-slack programme's own point,
      // which meets them all.
      solver.reset();
      if (!solver.solve(TOLERANCE)) solver.x = least;
    }
    x = solver.x;
  }
  totals.imposed += imposed.length;
  x ??= new Float64Array(0);
  for (const [g, u] of local) surface.z[g] = x[u];

  // Conflicts: each travel line's worst change of grade over the limit,
  // each cross-section part's tilt over the cross-fall, with the slack.
  const keyOf = (way) => ways[way].source_key;
  const hostsOf = (pieces) => [...new Set(pieces.filter((k) => k >= 0).map((k) => keyOf(surface.pieces[k].way)))].sort();
  const conflicts = [];
  profiles.forEach((profile) => {
    const h = heightsOf(profile, x);
    let worst = null;
    forEachRow(profile, least, base, (s, b) => {
      const value = Math.abs(changeAt(profile, h, s, b));
      if (value > limits.grade_change + TOLERANCE && !(worst && worst.value >= value)) worst = { value, s };
    });
    if (!worst) return;
    const [i, f] = locate(profile, worst.s);
    conflicts.push({ source_key: keyOf(profile.way[i]), measure: "grade_change", value: worst.value, limit: limits.grade_change, slack: worst.value - limits.grade_change, at: placeOn(profile, i, f), hosts: hostsOf(profile.host), ...(short && { short_of_least: short }) });
  });
  for (const { k, row } of tilts) {
    const value = Math.abs(valueOf(row, x));
    if (!(value > limits.crossfall + TOLERANCE)) continue;
    const { ids, way, hosts } = surface.sections[k];
    conflicts.push({ source_key: keyOf(way), measure: "crossfall", value, limit: limits.crossfall, slack: value - limits.crossfall, at: surface.at(ids[0]), hosts: hostsOf(hosts), ...(short && { short_of_least: short }) });
  }
  return { conflicts, spots: solver ? spotsOf(surface, local, where, imposed, solver.x0, x, report, base, keyOf) : [], heights: [...local].map(([g, u]) => [surface.at(g), x[u]]) };
}

// The height at a place, of `heights` ([[place, height]]), within ON_EDGE_M;
// null where there is none.
function heightsByPlace(heights) {
  const index = new BoxIndex();
  for (const [at, height] of heights) index.add(boxOf([at]), { at, height });
  return (p) => index.near(grow(boxOf([p]), ON_EDGE_M)).find(({ at }) => distance(at, p) <= ON_EDGE_M)?.height ?? null;
}

// Spots: the points the limits moved, their fitted heights x less the
// unconstrained least squares' x0, by more than `report`; those of one
// way's part within a base length of each other along it one spot, with
// its largest move, where, and the measure of the limit binding nearest
// it (a limit binds where it holds its reading at its target).
function spotsOf(surface, local, where, imposed, x0, x, report, base, keyOf) {
  const at = [];
  for (const [g, u] of local) at[u] = { g, ...where.get(g) };
  const binding = imposed.filter(({ idx, val, d, t }) => Math.abs(idx.reduce((sum, u, k) => sum + val[k] * x[u], d)) >= t - TOLERANCE);
  const moved = at.filter(({ g }, u) => Math.abs(x[u] - x0[u]) > report).sort((a, b) => a.part - b.part || a.way - b.way || a.s - b.s);
  const spots = [];
  let open = null;
  for (const point of moved) {
    const u = local.get(point.g);
    const move = x[u] - x0[u];
    if (!open || open.part !== point.part || open.way !== point.way || point.s - open.to_m > base) {
      open = { part: point.part, way: point.way, from_m: point.s, to_m: point.s, move_m: 0 };
      spots.push(open);
    }
    open.to_m = point.s;
    if (Math.abs(move) > Math.abs(open.move_m)) Object.assign(open, { move_m: move, at: surface.at(point.g), s: point.s });
  }
  return spots.map(({ part, way, from_m, to_m, move_m, at: place, s }) => {
    let nearest = null;
    for (const row of binding) {
      for (const u of row.idx) {
        const gap = (at[u].part === part ? 0 : Infinity) + Math.abs(at[u].s - s);
        if (!nearest || gap < nearest.gap) nearest = { gap, row };
      }
    }
    return { source_key: keyOf(way), limit: nearest.row.tilt ? "crossfall" : "grade_change", from_m, to_m, at: place, move_m };
  });
}

// The plan point at [i, f] on a profile.
function placeOn(profile, i, f) {
  const [p, q] = [profile.at[i], profile.at[nextOf(profile, i)]];
  return [p[0] + (q[0] - p[0]) * f, p[1] + (q[1] - p[1]) * f];
}

// Where the segment p + t d, 0 < t < 1, crosses an edge of triangle P (an
// edge's end within MERGE_M of it counting): the t of each crossing.
function crossings(p, d, P) {
  const out = [];
  for (let i = 0; i < 3; i += 1) {
    const [a, b] = [P[i], P[(i + 1) % 3]];
    const e = sub(b, a);
    const det = cross(d, e);
    if (det === 0) continue;
    const w = sub(a, p);
    const t = cross(w, e) / det;
    const r = cross(w, d) / det;
    const slack = MERGE_M / Math.hypot(e[0], e[1]);
    if (t > 0 && t < 1 && r >= -slack && r <= 1 + slack) out.push(t);
  }
  return out;
}

// p's weights on triangle P's corners. A point within MERGE_M of an edge
// lies on it: its weight on the corner opposite is zero, not the rounding
// of its place (a coefficient of 1e-13 that only absurd heights could
// use).
function weightsIn(P, p) {
  const det = cross(sub(P[1], P[0]), sub(P[2], P[0]));
  const b = cross(sub(p, P[0]), sub(P[2], P[0])) / det;
  const c = cross(sub(P[1], P[0]), sub(p, P[0])) / det;
  const w = [1 - b - c, b, c].map((weight, k) => (Math.abs(weight * det) <= MERGE_M * distance(P[(k + 1) % 3], P[(k + 2) % 3]) ? 0 : weight));
  const sum = w[0] + w[1] + w[2];
  return w.map((weight) => weight / sum);
}

// The profiles of a run's travel lines (way-lines.mjs) on the drawn
// triangles, the run's own where they lie, its hosts' elsewhere: each
// profile's breakpoints (where a line crosses a triangle's edge or turns),
// which pieces are its own, each breakpoint's height as an expression,
// plan place, and each piece's way and host piece (−1 on its own).
function travelProfiles(surface, run, first, { hostRuns, beside, base }, expression, linear) {
  const CELL = 2;
  const grid = new Map();
  const add = (T, own, piece) => {
    const P = T.map((id) => surface.at(id));
    if (cross(sub(P[1], P[0]), sub(P[2], P[0])) === 0) return;
    const item = { T, P, own, piece, part: surface.pieces[piece].part, cells: surface.pieces[piece].cells };
    const box = boxOf(P);
    for (let i = Math.floor(box[0] / CELL); i <= Math.floor(box[2] / CELL); i += 1) {
      for (let j = Math.floor(box[1] / CELL); j <= Math.floor(box[3] / CELL); j += 1) {
        const key = `${i},${j}`;
        if (!grid.has(key)) grid.set(key, []);
        grid.get(key).push(item);
      }
    }
  };
  for (let k = first.pieces; k < surface.pieces.length; k += 1) for (const T of surface.pieces[k].draw) add(T, true, k);
  const hostTriangles = new Map();
  const near = (box) => {
    const found = new Set();
    for (let i = Math.floor((box[0] - THINNEST_M) / CELL); i <= Math.floor((box[2] + THINNEST_M) / CELL); i += 1) {
      for (let j = Math.floor((box[1] - THINNEST_M) / CELL); j <= Math.floor((box[3] + THINNEST_M) / CELL); j += 1) for (const item of grid.get(`${i},${j}`) ?? []) found.add(item);
    }
    for (const { run: r, piece } of surface.index.near(grow(box, THINNEST_M))) {
      if (!hostRuns.has(r)) continue;
      if (!hostTriangles.has(piece)) hostTriangles.set(piece, surface.pieces[piece].draw.map((T) => ({ T, P: T.map((id) => surface.at(id)), own: false, piece })).filter(({ P }) => cross(sub(P[1], P[0]), sub(P[2], P[0])) !== 0));
      for (const item of hostTriangles.get(piece)) found.add(item);
    }
    return [...found];
  };
  const profiles = [];
  for (const line of surface.travel.slice(first.travel)) {
    const { points, segWay, segCells, part, size, cyclic } = line;
    const m = points.length;
    const pieces = [];
    let arc = 0;
    const ends = [];
    for (let k = 0; k < (cyclic ? m : m - 1); k += 1) {
      if (k === 1) ends[0] = pieces.length;
      if (k === m - 2) ends[1] = pieces.length;
      const [p, q] = [points[k], points[(k + 1) % m]];
      const d = sub(q, p);
      const length = Math.hypot(d[0], d[1]);
      const candidates = near(boxOf([p, q]));
      const cuts = [0, 1];
      for (const item of candidates) for (const t of crossings(p, d, item.P)) cuts.push(t);
      // Cuts closer than MERGE_M are one; the segment's end stays.
      cuts.sort((a, b) => a - b);
      const kept = [0];
      for (const t of cuts) if ((t - kept.at(-1)) * length > MERGE_M) kept.push(t);
      kept[kept.length - 1] = 1;
      for (let c = 1; c < kept.length; c += 1) {
        const mid = lerp(p, q, (kept[c - 1] + kept[c]) / 2);
        // The triangle the middle lies deepest in, its run's before its hosts'.
        const depth = (item) => depthIn(item.P, mid);
        const mine = (item) => item.part === part && cellsMeet(item.cells, segCells[k], size, cyclic);
        // Within MERGE_M, its own triangles first, then its hosts'; within
        // THINNEST_M (an outline snapped that far, way-clip.mjs), whichever
        // it lies least outside of.
        const under = (keep, reach) => candidates.filter((item) => keep(item) && depth(item) >= -reach).reduce((best, item) => (!best || depth(item) > depth(best) ? item : best), null);
        const item = under((item) => item.own && mine(item), MERGE_M) ?? under((item) => !item.own, MERGE_M) ?? under(() => true, THINNEST_M);
        if (!item) throw new Undrawable("a line of its ground lies on nothing drawn", segCells[k][0], { last: segCells[k][1] - 1, part });
        pieces.push({ s: arc + kept[c - 1] * length, from: lerp(p, q, kept[c - 1]), item, way: segWay[k] });
      }
      arc += length;
    }
    const kept = pieces;
    if (!cyclic) kept.push({ s: arc, from: points[m - 1], item: kept.at(-1).item, way: kept.at(-1).way, end: true });
    ends[0] ??= kept.length - 1;
    const heightAt = ({ item, from }) => linear(weightsIn(item.P, from).map((w, k) => [item.T[k], w]));
    const pieceCount = cyclic ? kept.length : kept.length - 1;
    profiles.push({
      s: Float64Array.from(kept, (piece) => piece.s),
      own: Uint8Array.from(kept.slice(0, pieceCount), (piece, k) => (piece.item.own || (beside.has(surface.pieces[piece.item.piece].run) && readsJoint(piece.s, kept[k + 1]?.s ?? arc, arc, base)) ? 1 : 0)),
      cyclic,
      length: arc,
      ends,
      h: kept.map(heightAt),
      at: kept.map((piece) => piece.from),
      way: kept.map((piece) => piece.way),
      host: kept.slice(0, pieceCount).map((piece) => (piece.item.own ? -1 : piece.item.piece)),
    });
  }
  return profiles;
}
