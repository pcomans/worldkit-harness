// The check on the drawn ribbons (docs/GRADING.md, The check), read from
// the drawn result alone (fit.mesh()): what it measures is defined once
// (way-lines.mjs: the travel lines, the change of grade along them and the
// corners where it is read), and it measures that on the drawn triangles
// with its own arithmetic: where each travel line crosses a triangle's
// edge, and the heights there.
//
// - grade_change_along: along each travel line (the centre, halfway to
//   each edge and both edges, over the hosts where it runs onto them), the
//   largest change of grade over any chord up to the base length, at a
//   place on the way's own drawn triangles;
// - crossfall: the tilt across each straight part of a cross-section;
// - overlap: two ways' triangles covering the same ground at heights more
//   than the band apart;
// - unread: a travel line the check cannot read, a stretch of it lying on
//   nothing drawn (beyond READ_M of every triangle of its run and hosts);
// - and, reported, never failed: each travel line's largest step over a
//   chord shorter than the least (steps), which the measure leaves to it.
//
// A reading fails where it is over its limit by more than the
// arithmetic's rounding (way-lines.mjs, TOLERANCE). Every failure names the
// way and the place of its largest change.

import { ON_EDGE_M, QUANTUM_M, THINNEST_M, partsIn } from "./way-geometry.mjs";
import { TOLERANCE, cellsMeet, changeAt, forEachRow, locate, nextOf, readsJoint } from "./way-lines.mjs";
const CELL_M = 8;
// Two cuts of a segment closer than this are one, as two breakpoints of a
// profile are (way-lines.mjs, MERGE_M).
const SAME_M = 1e-6;
// How far outside its triangles a travel line may run and still be read
// on the nearest: an outline snapped up to THINNEST_M across the line
// (way-clip.mjs, onHostEdge, ontoEdges), and then, on the mesh as it
// ships, its corners and the line's points each rounded to the millimetre
// (by up to √2 / 2 of one each: √2 q more). Read on the unrounded mesh, a
// line runs no more than THINNEST_M outside.
export const READ_M = THINNEST_M + Math.SQRT2 * QUANTUM_M;

// `overlaps`: false leaves the overlap reading out (way-fit.mjs reads one
// run's lines at a time; overlaps are reported, never at fault).
// `profiles` and `sectionHeight` (measureShipped) read the lines and the
// cross-sections' ends on another surface than the mesh's own triangles.
export function measureRibbon(mesh, limits, { noiseM, overlaps: withOverlaps = true, profiles = null, sectionHeight = (id) => mesh.z[id] }) {
  const band = 2 * noiseM;
  const results = new Map();
  const result = (key) => {
    if (!results.has(key)) results.set(key, { source_key: key, grade_change_along: { value: 0, at: null }, crossfall: { value: 0, at: null } });
    return results.get(key);
  };
  const failures = [];
  const steps = [];
  // Every travel line's and cross-section's own reading, in mesh order
  // (null: unread, or nothing read): { source_key, value, at, chord } and
  // { source_key, value, at }, failing or not.
  const readings = { lines: [], sections: [] };
  const triangles = trianglesOf(mesh);
  for (const line of mesh.travel) {
    const profile = profiles ? profiles(line) : profileOf(line, triangles, { base: limits.grade_change_base_m });
    // A reading on a stretch the line's `segments` leave out (its height
    // unknown) is a fault of the caller's window, never a pass.
    const known = (value) => {
      if (Number.isNaN(value)) throw new Error(`a reading of a line of run ${line.run} falls outside the stretch it is read on`);
      return value;
    };
    if (profile.unread) {
      failures.push({ source_key: profile.unread.way, measure: "unread", value: null, limit: null, at: profile.unread.at });
      readings.lines.push(null);
      continue;
    }
    const { h } = profile;
    const placeOf = (s) => {
      const [i, f] = locate(profile, s);
      const [p, q] = [profile.at[i], profile.at[nextOf(profile, i)]];
      return { at: [p[0] + (q[0] - p[0]) * f, p[1] + (q[1] - p[1]) * f], way: profile.way[i] };
    };
    // Reported, not failed: the largest step over a chord shorter than the
    // least, |h(s + b) − 2 h(s) + h(s − b)| for 0 < b ≤ b_min (a step of
    // height H reads H), read at the same corners.
    let step = null;
    forEachRow(profile, 0, limits.grade_change_least_m, (s, b) => {
      const value = b > 0 ? known(Math.abs(changeAt(profile, h, s, b))) * b : 0;
      if (!step || value > step.value) step = { value, s };
    });
    if (step) steps.push({ source_key: placeOf(step.s).way, offset: line.u, value_m: step.value, at: placeOf(step.s).at });
    let worst = null;
    forEachRow(profile, limits.grade_change_least_m, limits.grade_change_base_m, (s, b) => {
      const value = known(Math.abs(changeAt(profile, h, s, b)));
      if (!worst || value > worst.value) worst = { value, s, b };
    });
    if (!worst) {
      readings.lines.push(null);
      continue;
    }
    const { at, way } = placeOf(worst.s);
    readings.lines.push({ source_key: way, value: worst.value, at, chord: worst.b });
    const entry = result(way).grade_change_along;
    if (worst.value > entry.value) Object.assign(entry, { value: worst.value, at });
    if (worst.value > limits.grade_change + TOLERANCE) failures.push({ source_key: way, measure: "grade_change_along", value: worst.value, limit: limits.grade_change, at });
  }
  for (const { ids: [a, b], way } of mesh.sections) {
    if (sectionHeight(a) === null || sectionHeight(b) === null) {
      failures.push({ source_key: way, measure: "unread", value: null, limit: null, at: [mesh.x[a], mesh.y[a]] });
      readings.sections.push(null);
      continue;
    }
    const tilt = Math.abs(sectionHeight(a) - sectionHeight(b)) / Math.hypot(mesh.x[a] - mesh.x[b], mesh.y[a] - mesh.y[b]);
    if (Number.isNaN(tilt)) throw new Error(`a cross-section of ${way} is read on a point the mesh does not list`);
    readings.sections.push({ source_key: way, value: tilt, at: [mesh.x[a], mesh.y[a]] });
    const entry = result(way).crossfall;
    if (tilt > entry.value) Object.assign(entry, { value: tilt, at: [mesh.x[a], mesh.y[a]] });
    if (tilt > limits.crossfall + TOLERANCE) failures.push({ source_key: way, measure: "crossfall", value: tilt, limit: limits.crossfall, at: [mesh.x[a], mesh.y[a]] });
  }
  if (withOverlaps) {
    const drawn = drawnOf(mesh);
    failures.push(...overlaps(drawn, gridOf(drawn), band));
  }
  return { ways: [...results.values()], failures, steps, readings };
}

// The check read on another mesh than the fit's own (docs/GRADING.md; the
// study's step A): the ground as it ships, `shipped` { triangles: [{ corners:
// [[east, north, height] × 3] }] } in plan metres, the ground a graded way
// lies on. Every travel line and cross-section of the fit's mesh (fit.mesh())
// is read as measureRibbon reads it, with what is read where taken from the
// fit's mesh (its breakpoints, which stretches are a line's own, the way at
// each place) and the heights from the shipped triangles: a line's profile
// has the breakpoints of both, the shipped surface being linear between its
// own. A line or a section end on no shipped triangle (beyond READ_M) is
// unread (sectionHeight: null). Overlaps are not read: the shipped ground is one surface.
//
// `ground(p, way)`: where the shipped ground is the ground the check is about
// (a build's: inside the place and its tiles; beyond them the fitted ways
// run on over nothing built, or over the flat sea outside the place), for
// the way of the fit read there (a line's piece's, a section's way; none
// for a point of a shipped triangle, gradeGate). A
// line is read only where every reading's chord stays on it: a stretch of
// line off it, and the base length either side, is not read, and is
// listed in `off_ground` ({ source_key, at }, once per line or section),
// not failed. Unread is then a line on the ground with nothing drawn under
// it. Without `ground`, everywhere is.
export function measureShipped(fitMesh, shipped, limits, { noiseM, ground = null }) {
  const fitTriangles = trianglesOf(fitMesh);
  const grid = new Map();
  for (const { corners } of shipped.triangles) {
    const item = { corners, run: -1, part: -2, cells: [0, 0] };
    const xs = corners.map((c) => c[0]);
    const ys = corners.map((c) => c[1]);
    for (let i = Math.floor(Math.min(...xs) / 2); i <= Math.floor(Math.max(...xs) / 2); i += 1) {
      for (let j = Math.floor(Math.min(...ys) / 2); j <= Math.floor(Math.max(...ys) / 2); j += 1) {
        const key = `${i},${j}`;
        if (!grid.has(key)) grid.set(key, []);
        grid.get(key).push(item);
      }
    }
  }
  const near = (box) => {
    const found = new Set();
    for (let i = Math.floor((box[0] - READ_M) / 2); i <= Math.floor((box[2] + READ_M) / 2); i += 1) {
      for (let j = Math.floor((box[1] - READ_M) / 2); j <= Math.floor((box[3] + READ_M) / 2); j += 1) for (const item of grid.get(`${i},${j}`) ?? []) found.add(item);
    }
    return [...found];
  };
  const offGround = [];
  const profiles = (line) => {
    const fit = profileOf(line, fitTriangles, { base: limits.grade_change_base_m });
    if (fit.unread) return fit;
    // The shipped triangles, none the line's own, read at the deepest.
    const ship = profileOf({ ...line, hosts: [-1], segments: undefined }, near, { lenient: ground != null });
    if (ship.unread) return ship;
    const s = [...new Set([...fit.s, ...ship.s])].sort((a, b) => a - b).filter((v, k, all) => k === 0 || v - all[k - 1] > MERGE_S);
    const pieceOf = (profile, v) => locate(profile, v)[0];
    const at = (v) => {
      const [i, f] = locate(fit, v);
      const [p, q] = [fit.at[i], fit.at[nextOf(fit, i)]];
      return [p[0] + (q[0] - p[0]) * f, p[1] + (q[1] - p[1]) * f];
    };
    const index = (v) => s.findIndex((w) => Math.abs(w - v) <= MERGE_S);
    const pieces = fit.cyclic ? s.length : s.length - 1;
    const middle = (k) => (k + 1 < s.length ? (s[k] + s[k + 1]) / 2 : s[k] + (s[0] + fit.length - s[k]) / 2);
    const h = Float64Array.from(s, (v) => {
      const [i, f] = locate(ship, v);
      return (1 - f) * ship.h[i] + f * ship.h[nextOf(ship, i)];
    });
    const own = Uint8Array.from({ length: pieces }, (_, k) => fit.own[pieceOf(fit, middle(k))] ?? 0);
    if (ground) {
      // Pieces on the ground with nothing drawn are unread (a shipped piece
      // on no triangle starts at an unknown height). Pieces off it are not
      // read; a piece before one off it ends at that piece's height (the
      // profile is one height per breakpoint, and where the ground ends, at
      // the place's outline, the ground off it may lie a step away: the sea
      // outside the place), which no reading takes in: every reading
      // within the base length of a piece off the ground is left out below.
      const isOff = Uint8Array.from({ length: pieces }, (_, k) => (ground(at(middle(k)), fit.way[pieceOf(fit, middle(k))]) ? 0 : 1));
      const off = [];
      let first = null;
      for (let k = 0; k < pieces; k += 1) {
        const span = [s[k], k + 1 < s.length ? s[k + 1] : s[0] + fit.length];
        if (isOff[k]) {
          first ??= middle(k);
          off.push(span);
        } else if (Number.isNaN(ship.h[pieceOf(ship, middle(k))])) return { unread: { way: fit.way[pieceOf(fit, middle(k))], at: at(middle(k)) } };
        else if (Number.isNaN(h[k]) || Number.isNaN(h[k + 1 < s.length ? k + 1 : 0])) off.push(span);
      }
      if (first != null) offGround.push({ source_key: fit.way[pieceOf(fit, first)], at: at(first) });
      if (off.length > 0) {
        // No reading's chord (up to the base length) reaches off the ground.
        const reach = limits.grade_change_base_m;
        const apart = (a, b) => (fit.cyclic ? Math.min(Math.abs(a - b), fit.length - Math.abs(a - b)) : Math.abs(a - b));
        for (let k = 0; k < pieces; k += 1) {
          if (!own[k]) continue;
          const [a, b] = [s[k], k + 1 < s.length ? s[k + 1] : s[0] + fit.length];
          if (off.some(([c, d]) => !(d + reach < a || b + reach < c) || apart(a, d) <= reach || apart(c, b) <= reach)) own[k] = 0;
        }
      }
    }
    return {
      s: Float64Array.from(s),
      own,
      cyclic: fit.cyclic,
      length: fit.length,
      ends: fit.cyclic ? fit.ends : [index(fit.s[fit.ends[0]]), index(fit.s[fit.ends[1]])],
      h,
      at: s.map(at),
      way: s.map((v) => fit.way[pieceOf(fit, v)]),
    };
  };
  const heightAt = (p) => {
    let best = null;
    for (const item of near([p[0], p[1], p[0], p[1]])) {
      const w = weights(item.corners, p);
      // How far inside (negative: outside) the triangle p lies, in metres.
      const C = item.corners;
      const doubled = Math.abs((C[1][0] - C[0][0]) * (C[2][1] - C[0][1]) - (C[2][0] - C[0][0]) * (C[1][1] - C[0][1]));
      const depth = Math.min(...w.map((weight, k) => (weight * doubled) / Math.hypot(C[(k + 2) % 3][0] - C[(k + 1) % 3][0], C[(k + 2) % 3][1] - C[(k + 1) % 3][1])));
      if (!best || depth > best.depth) best = { depth, h: w.reduce((sum, weight, k) => sum + weight * item.corners[k][2], 0) };
    }
    return best && best.depth >= -READ_M ? best.h : null;
  };
  // A cross-section with an end off the ground is not read.
  const sections = ground == null ? fitMesh.sections : fitMesh.sections.filter(({ ids, way }) => {
    const end = ids.find((id) => !ground([fitMesh.x[id], fitMesh.y[id]], way));
    if (end !== undefined) offGround.push({ source_key: way, at: [fitMesh.x[end], fitMesh.y[end]] });
    return end === undefined;
  });
  const sectionHeight = (id) => heightAt([fitMesh.x[id], fitMesh.y[id]]);
  const result = measureRibbon({ ...fitMesh, sections }, limits, { noiseM, overlaps: false, profiles, sectionHeight });
  return { ...result, off_ground: offGround };
}
// Breakpoints of the two profiles closer than this are one.
const MERGE_S = 1e-6;

// The failures of the check that are faults of the drawing, given the
// fit's reported conflicts (way-solve.mjs): a line it cannot read, and a
// limit failed on a way the fit reports no conflict for. (An overlap is
// reported, never at fault.)
export const atFault = (failures, conflicts) => failures.filter((f) => f.measure === "unread" || (f.measure !== "overlap" && !conflicts.some((c) => c.source_key === f.source_key)));

// The drawn triangles in plan cells: each { corners (plan, with heights),
// run }.
function trianglesOf(mesh) {
  const cells = new Map();
  const T = mesh.triangles;
  for (let t = 0; t < T.length / 3; t += 1) {
    const corners = [0, 1, 2].map((k) => [mesh.x[T[3 * t + k]], mesh.y[T[3 * t + k]], mesh.z[T[3 * t + k]]]);
    const xs = corners.map((c) => c[0]);
    const ys = corners.map((c) => c[1]);
    const item = { corners, run: mesh.triangleRun[t], part: mesh.trianglePart[t], cells: [mesh.triangleCells[2 * t], mesh.triangleCells[2 * t + 1]] };
    for (let i = Math.floor(Math.min(...xs) / 2); i <= Math.floor(Math.max(...xs) / 2); i += 1) {
      for (let j = Math.floor(Math.min(...ys) / 2); j <= Math.floor(Math.max(...ys) / 2); j += 1) {
        const key = `${i},${j}`;
        if (!cells.has(key)) cells.set(key, []);
        cells.get(key).push(item);
      }
    }
  }
  return (box) => {
    const found = new Set();
    for (let i = Math.floor((box[0] - THINNEST_M) / 2); i <= Math.floor((box[2] + THINNEST_M) / 2); i += 1) {
      for (let j = Math.floor((box[1] - THINNEST_M) / 2); j <= Math.floor((box[3] + THINNEST_M) / 2); j += 1) for (const item of cells.get(`${i},${j}`) ?? []) found.add(item);
    }
    return [...found];
  };
}

// Where a point lies in a triangle: its weights on the corners.
function weights([A, B, C], p) {
  const det = (B[0] - A[0]) * (C[1] - A[1]) - (C[0] - A[0]) * (B[1] - A[1]);
  const b = ((p[0] - A[0]) * (C[1] - A[1]) - (C[0] - A[0]) * (p[1] - A[1])) / det;
  const c = ((B[0] - A[0]) * (p[1] - A[1]) - (p[0] - A[0]) * (B[1] - A[1])) / det;
  return [1 - b - c, b, c];
}

// A travel line's profile on the drawn triangles (way-lines.mjs): each
// segment cut where it crosses an edge of a triangle of its run or its
// hosts, each part read on the triangle under its middle (its own part's,
// drawn for the cells the segment crosses, before its hosts'), heights
// from that triangle's corners.
//
// A line may carry `segments` ({ read, need }, a flag per segment): it is
// then read only with the middle of a chord on a segment flagged `read`,
// and its profile drawn only over segments flagged `need` (a segment left
// out is one breakpoint at its start, its height unknown), so that a
// caller reads the stretches of a line that changed without the rest
// (way-fit.mjs). Every reading is at a corner the whole line's reading
// has too, with the same value, as long as `need` covers every segment
// within the base length of a `read` one and the segment after each
// needed one (where a segment's profile ends; an open line's start goes
// on at its first step's grade, which ends there).
//
// With `lenient`, a part on no triangle is a breakpoint whose height is
// unknown (NaN) instead of leaving the whole line unread.
function profileOf({ run, part, size, hosts, joints, points, segWay, segCells, cyclic, segments }, near, { base = Infinity, lenient = false } = {}) {
  const m = points.length;
  const breaks = [];
  let arc = 0;
  // Where its first step ends and its last begins (way-lines.mjs, spanAt).
  const ends = [];
  for (let k = 0; k < (cyclic ? m : m - 1); k += 1) {
    if (k === 1) ends[0] = breaks.length;
    if (k === m - 2) ends[1] = breaks.length;
    const [p, q] = [points[k], points[(k + 1) % m]];
    const length = Math.hypot(q[0] - p[0], q[1] - p[1]);
    if (segments && !segments.need[k]) {
      breaks.push({ s: arc, from: p, item: null, own: false, way: segWay[k] });
      arc += length;
      continue;
    }
    const box = [Math.min(p[0], q[0]), Math.min(p[1], q[1]), Math.max(p[0], q[0]), Math.max(p[1], q[1])];
    const candidates = near(box).filter((item) => item.run === run || hosts.includes(item.run));
    const cuts = [0, 1];
    for (const { corners } of candidates) {
      for (let e = 0; e < 3; e += 1) {
        // Where the segment crosses edge uv.
        const [u, v] = [corners[e], corners[(e + 1) % 3]];
        const d = [q[0] - p[0], q[1] - p[1]];
        const g = [v[0] - u[0], v[1] - u[1]];
        const det = d[0] * g[1] - d[1] * g[0];
        if (det === 0) continue;
        const w = [u[0] - p[0], u[1] - p[1]];
        const t = (w[0] * g[1] - w[1] * g[0]) / det;
        const r = (w[0] * d[1] - w[1] * d[0]) / det;
        if (t > 0 && t < 1 && r >= -SAME_M / Math.hypot(g[0], g[1]) && r <= 1 + SAME_M / Math.hypot(g[0], g[1])) cuts.push(t);
      }
    }
    cuts.sort((a, b) => a - b);
    const kept = [0];
    for (const t of cuts) if ((t - kept.at(-1)) * length > SAME_M) kept.push(t);
    kept[kept.length - 1] = 1;
    for (let c = 1; c < kept.length; c += 1) {
      const mid = [p[0] + ((q[0] - p[0]) * (kept[c - 1] + kept[c])) / 2, p[1] + ((q[1] - p[1]) * (kept[c - 1] + kept[c])) / 2];
      const from = [p[0] + (q[0] - p[0]) * kept[c - 1], p[1] + (q[1] - p[1]) * kept[c - 1]];
      // How far inside a triangle the middle lies (negative: outside): its
      // least distance to the line of an edge, each a corner's weight times
      // that corner's height over the edge opposite.
      const depth = ({ corners }) => {
        const w = weights(corners, mid);
        const doubled = Math.abs((corners[1][0] - corners[0][0]) * (corners[2][1] - corners[0][1]) - (corners[2][0] - corners[0][0]) * (corners[1][1] - corners[0][1]));
        return Math.min(...w.map((weight, k) => (weight * doubled) / Math.hypot(corners[(k + 2) % 3][0] - corners[(k + 1) % 3][0], corners[(k + 2) % 3][1] - corners[(k + 1) % 3][1])));
      };
      // Within a micrometre, the line's own triangles first; then, within
      // READ_M (an outline snapped across the line, then rounded),
      // whichever it lies least outside of.
      let item = null;
      for (const [own, reach] of [[true, SAME_M], [false, SAME_M], [null, READ_M]]) {
        for (const it of candidates) if ((own === null || (own ? it.part === part && cellsMeet(it.cells, segCells[k], size, cyclic) : it.run !== run)) && depth(it) >= -reach && (!item || depth(it) > depth(item))) item = it;
        if (item) break;
      }
      if (!item && !lenient) return { unread: { way: segWay[k], at: mid } };
      breaks.push({ s: arc + kept[c - 1] * length, from, item, own: item != null && item.part === part && (!segments || segments.read[k] === 1), joint: item != null && joints.includes(item.run) && (!segments || segments.read[k] === 1), way: segWay[k] });
    }
    arc += length;
  }
  const kept = breaks;
  if (!cyclic) kept.push({ s: arc, from: points[m - 1], item: kept.at(-1).item, way: kept.at(-1).way });
  ends[0] ??= kept.length - 1;
  const pieces = cyclic ? kept.length : kept.length - 1;
  const heightOf = ({ item, from }) => (item ? weights(item.corners, from).reduce((sum, w, k) => sum + w * item.corners[k][2], 0) : NaN);
  return {
    s: Float64Array.from(kept, (b) => b.s),
    own: Uint8Array.from(kept.slice(0, pieces), (b, k) => (b.own || (b.joint && readsJoint(b.s, kept[k + 1]?.s ?? arc, arc, base)) ? 1 : 0)),
    cyclic,
    length: arc,
    ends,
    h: Float64Array.from(kept, heightOf),
    at: kept.map((b) => b.from),
    way: kept.map((b) => b.way),
  };
}

// Every drawn triangle: its corners (plan, with heights), its way, its
// outline and box.
function drawnOf(mesh) {
  const T = mesh.triangles;
  return mesh.triangleWay.map((way, t) => {
    const corners = [0, 1, 2].map((k) => [mesh.x[T[3 * t + k]], mesh.y[T[3 * t + k]], mesh.z[T[3 * t + k]]]);
    const xs = corners.map((c) => c[0]);
    const ys = corners.map((c) => c[1]);
    return { way, corners, ring: corners.map((c) => [c[0], c[1]]), box: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)] };
  });
}

function gridOf(drawn) {
  const grid = new Map();
  drawn.forEach((triangle, k) => {
    for (let i = Math.floor(triangle.box[0] / CELL_M); i <= Math.floor(triangle.box[2] / CELL_M); i += 1) {
      for (let j = Math.floor(triangle.box[1] / CELL_M); j <= Math.floor(triangle.box[3] / CELL_M); j += 1) {
        const key = `${i},${j}`;
        if (!grid.has(key)) grid.set(key, []);
        grid.get(key).push(k);
      }
    }
  });
  return grid;
}

// Ground two ways' triangles both cover, at heights more than the band
// apart: read at the middle of each quarter of every triangle (its corner
// weights 2/3, 1/6, 1/6 each way round, and a third each).
function overlaps(drawn, grid, band) {
  const pairs = new Map();
  const height = ({ corners }, w) => w.reduce((sum, weight, k) => sum + weight * corners[k][2], 0);
  for (const triangle of drawn) {
    for (const at of [[1 / 3, 1 / 3, 1 / 3], [2 / 3, 1 / 6, 1 / 6], [1 / 6, 2 / 3, 1 / 6], [1 / 6, 1 / 6, 2 / 3]]) {
      const p = [0, 1].map((i) => at.reduce((sum, weight, k) => sum + weight * triangle.corners[k][i], 0));
      for (const k of grid.get(`${Math.floor(p[0] / CELL_M)},${Math.floor(p[1] / CELL_M)}`) ?? []) {
        const other = drawn[k];
        if (other.way >= triangle.way) continue;
        const w = weights(other.corners, p);
        const scale = Math.max(...other.corners.map((v) => Math.hypot(v[0] - p[0], v[1] - p[1])));
        if (!w.every((weight) => weight >= -1e-9 / scale)) continue;
        const difference = height(triangle, at) - height(other, w);
        const key = `${other.way} ${triangle.way}`;
        if (Math.abs(difference) > band && Math.abs(difference) > Math.abs(pairs.get(key)?.value ?? 0)) pairs.set(key, { ways: [other.way, triangle.way], measure: "overlap", value: difference, at: p });
      }
    }
  }
  return [...pairs.values()];
}

// The stretches of each way's centre line (`ways`: { source_key, line },
// its OSM polyline) longer than a micrometre that no drawn triangle covers and that
// `unbuilt` ({ source_key, from_m, to_m } along the way's polyline) does
// not list: [{ source_key, from_m, to_m, at }]. Each segment's parts in
// each triangle (way-geometry.mjs, partsIn: within ON_EDGE_M of an outline
// counts as on it).
export function uncovered(mesh, ways, unbuilt) {
  const NEAR = ON_EDGE_M;
  const drawn = drawnOf(mesh);
  const grid = gridOf(drawn);
  const out = [];
  for (const way of ways) {
    const listed = unbuilt.filter((u) => u.source_key === way.source_key);
    let arc = 0;
    for (let i = 0; i + 1 < way.line.length; i += 1) {
      const [a, b] = [way.line[i], way.line[i + 1]];
      const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
      const parts = listed.map((u) => [u.from_m - arc, u.to_m - arc]);
      const seen = new Set();
      for (let gx = Math.floor((Math.min(a[0], b[0]) - NEAR) / CELL_M); gx <= Math.floor((Math.max(a[0], b[0]) + NEAR) / CELL_M); gx += 1) {
        for (let gy = Math.floor((Math.min(a[1], b[1]) - NEAR) / CELL_M); gy <= Math.floor((Math.max(a[1], b[1]) + NEAR) / CELL_M); gy += 1) {
          for (const k of grid.get(`${gx},${gy}`) ?? []) {
            if (seen.has(k)) continue;
            seen.add(k);
            parts.push(...partsIn(a, b, drawn[k].ring).map(([from, to]) => [from * length, to * length]));
          }
        }
      }
      parts.sort((x, y) => x[0] - y[0]);
      let reach = 0;
      for (const [from, to] of parts) {
        if (from > reach + NEAR) out.push({ source_key: way.source_key, from_m: arc + reach, to_m: arc + Math.min(from, length), at: [a[0] + ((b[0] - a[0]) * reach) / length, a[1] + ((b[1] - a[1]) * reach) / length] });
        reach = Math.max(reach, to);
      }
      if (reach < length - NEAR) out.push({ source_key: way.source_key, from_m: arc + reach, to_m: arc + length, at: [a[0] + ((b[0] - a[0]) * reach) / length, a[1] + ((b[1] - a[1]) * reach) / length] });
      arc += length;
    }
  }
  // Stretches meeting at a vertex are one.
  const joined = [];
  for (const gap of out) {
    const last = joined.at(-1);
    if (last && last.source_key === gap.source_key && gap.from_m <= last.to_m + NEAR) last.to_m = Math.max(last.to_m, gap.to_m);
    else joined.push({ ...gap });
  }
  return joined.filter((gap) => gap.to_m - gap.from_m > NEAR);
}

// Heights ship in tenths of a millimetre (slice-stats.mjs HEIGHT_UNITS).
const HEIGHT_QUANTUM_M = 0.0001;

// The move limit (docs/GRADING.md, The move limit): the farthest the fit
// may move a graded road's centre line off the survey, up or down, before
// the build fails and names the way, for a person to judge case by case (a
// cutting the survey smooths, a road rebuilt since, a turn tighter than the
// fit holds, or a road really cut that deep). Nothing is changed on the
// road: the fit's surface is what ships, or the build fails.
export const MAX_MOVE_M = 2;

// Along each fitted way's centre line, every `step` metres (the field's
// half grid, so the survey's bends at its vertices are read), the fit's
// move off the survey (fit.heightAt less survey(x, y)); only the centre line
// is judged (a large move at an edge alone is the cut or fill of a road
// across a side slope). fit: fitWays' result; lines: { [source_key]: centre
// line }. Returns, largest first, every way whose centre line moves farther
// than `limit`: { source_key, largest_move_m, at (plan, where it is largest),
// stretches: [[from_m, to_m]] along the line where it is over }.
export function movesOverLimit(fit, lines, survey, limit = MAX_MOVE_M, step = 0.25) {
  const out = [];
  for (const { source_key: key } of fit.ways) {
    const line = lines[key];
    if (!line || line.length < 2) continue;
    let [along, worst, run] = [0, null, null];
    const stretches = [];
    for (let e = 1; e < line.length; e += 1) {
      const [a, b] = [line[e - 1], line[e]];
      const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (length === 0) continue;
      const steps = Math.max(1, Math.ceil(length / step));
      for (let n = e === 1 ? 0 : 1; n <= steps; n += 1) {
        const t = (n / steps) * length;
        const c = [a[0] + ((b[0] - a[0]) * t) / length, a[1] + ((b[1] - a[1]) * t) / length];
        const fitted = fit.heightAt(key, c);
        const ground = fitted == null ? null : survey(c[0], c[1], key);
        const move = ground == null ? null : fitted - ground;
        if (move != null && Math.abs(move) > limit) {
          if (!run) stretches.push((run = [along + t, along + t]));
          run[1] = along + t;
          if (!worst || Math.abs(move) > Math.abs(worst.move)) worst = { move, at: c };
        } else run = null;
      }
      along += length;
    }
    if (worst) out.push({ source_key: key, largest_move_m: worst.move, at: worst.at, stretches });
  }
  return out.sort((a, b) => Math.abs(b.largest_move_m) - Math.abs(a.largest_move_m) || (a.source_key < b.source_key ? -1 : 1));
}

// The build's gate on the graded roads as shipped (docs/GRADING.md, The
// gate on the shipped road): every line and cross-section of the fit read
// on the shipped level-0 ground (measureShipped) and on the graded field's
// own triangles (its grid of `g`, `fieldAt(i, j)`, over every field cell a
// fit triangle touches), both with `ground`. The mesher holds the road to
// `toleranceM` of the field (twice it within 2 mm of a tile's side), so a
// reading over a chord b can lie off the field's by up to 4 · 2 ·
// toleranceM / b, a cross-section's tilt by 2 · 2 · toleranceM over its
// width. Faults of the mesh, which fail the build: a line or section end
// on the ground with nothing drawn under it (unread); a reading over the
// limit by more than that past the field's own reading there (a step, a
// hole, a tolerance blown). The field's own readings over the limit (its
// 0.5 m grid cannot follow the fit's bends inside a cell) are counted and
// listed, not failed by that test.
//
// Whatever the cause, the shipped road must be drivable: a line reading a
// change of grade over `drivable.grade_change`, or a cross-section a tilt
// over `drivable.crossfall`, on the shipped ground fails the build
// (`undrivable`), the field's own reading no excuse. `worst_ways`: the
// `worst` ways by their worst reading over its bound (grade change or
// crossfall, whichever is the larger part of its bound), each with that
// reading and where it is, so every build shows its worst roads.
export const DRIVABLE = Object.freeze({ grade_change: 0.3, crossfall: 0.6 });
export function gradeGate({ fitMesh, shipped, fieldAt, g, limits, noiseM, ground, toleranceM, drivable = DRIVABLE, worst = 20, ribbons = null }) {
  // The field's cells under the fit's triangles.
  const cells = new Set();
  const fieldTriangles = [];
  const T = fitMesh.triangles;
  for (let t = 0; t < T.length / 3; t += 1) {
    const xs = [0, 1, 2].map((k) => fitMesh.x[T[3 * t + k]]);
    const ys = [0, 1, 2].map((k) => fitMesh.y[T[3 * t + k]]);
    for (let i = Math.floor(Math.min(...xs) / g) - 1; i <= Math.floor(Math.max(...xs) / g) + 1; i += 1) {
      for (let j = Math.floor(Math.min(...ys) / g) - 1; j <= Math.floor(Math.max(...ys) / g) + 1; j += 1) {
        const key = i * 4194304 + j;
        if (cells.has(key)) continue;
        cells.add(key);
        const c = (a, b) => [a * g, b * g, fieldAt(a, b)];
        const corners = [c(i, j), c(i + 1, j), c(i + 1, j + 1), c(i, j + 1)];
        if (corners.some((p) => p[2] == null)) continue;
        fieldTriangles.push({ corners: [corners[0], corners[1], corners[2]] }, { corners: [corners[0], corners[2], corners[3]] });
      }
    }
  }
  // The road as shipped against the field, point by point: the mesher
  // holds it within the tolerance (twice it near a tile's side), so a road
  // triangle farther off at a vertex, the middle of an edge or its centre
  // is a tolerance blown (a step or a bump smaller than the readings can tell).
  const fieldHeight = (x, y) => {
    const [i, j] = [Math.floor(x / g), Math.floor(y / g)];
    const [u, v] = [x / g - i, y / g - j];
    const corners = u >= v ? [[1 - u, i, j], [u - v, i + 1, j], [v, i + 1, j + 1]] : [[1 - v, i, j], [v - u, i, j + 1], [u, i + 1, j + 1]];
    let sum = 0;
    for (const [w, a, b] of corners) {
      if (w === 0) continue;
      const h = fieldAt(a, b);
      if (h == null) return null;
      sum += w * h;
    }
    return sum;
  };
  const faults = [];
  const W = [[1, 0, 0], [0, 1, 0], [0, 0, 1], [0.5, 0.5, 0], [0, 0.5, 0.5], [0.5, 0, 0.5], [1 / 3, 1 / 3, 1 / 3]];
  let worstOff = 0;
  for (const { key, corners } of shipped.triangles) {
    if (key !== "road:vehicle") continue;
    for (const w of W) {
      const p = [0, 1].map((axis) => w.reduce((sum, x, k) => sum + x * corners[k][axis], 0));
      if (ground && !ground(p)) continue;
      const f = fieldHeight(p[0], p[1]);
      if (f == null) continue;
      const off = Math.abs(w.reduce((sum, x, k) => sum + x * corners[k][2], 0) - f);
      worstOff = Math.max(worstOff, off);
      if (off > 2 * toleranceM + HEIGHT_QUANTUM_M) faults.push({ source_key: null, measure: "off_field", value: off, bound: 2 * toleranceM + HEIGHT_QUANTUM_M, at: p });
    }
  }
  const options = { noiseM, ground };
  const onShipped = measureShipped(fitMesh, shipped, limits, options);
  const onField = measureShipped(fitMesh, { triangles: fieldTriangles }, limits, options);
  faults.push(...onShipped.failures.filter((f) => f.measure === "unread"));
  const excess = { grade_change_along: [], crossfall: [] };
  const read = (measure, own, field, limit, allowance) => {
    own.forEach((s, k) => {
      const f = field[k];
      if (f && f.value > limit + TOLERANCE) excess[measure].push(f);
      if (!s || !(s.value > limit + TOLERANCE)) return;
      const bound = Math.max(limit, f?.value ?? 0) + allowance(s, k);
      if (s.value > bound) faults.push({ source_key: s.source_key, measure, value: s.value, field: f?.value ?? null, bound, at: s.at });
    });
  };
  read("grade_change_along", onShipped.readings.lines, onField.readings.lines, limits.grade_change, (s) => (8 * toleranceM) / s.chord);
  const sections = fitMesh.sections.filter(({ ids, way }) => ids.every((id) => !ground || ground([fitMesh.x[id], fitMesh.y[id]], way)));
  read("crossfall", onShipped.readings.sections, onField.readings.sections, limits.crossfall, (s, k) => {
    const [a, b] = sections[k].ids;
    return (4 * toleranceM) / Math.hypot(fitMesh.x[a] - fitMesh.x[b], fitMesh.y[a] - fitMesh.y[b]);
  });
  // Drivable, whatever the cause; the worst ways. The cross-sections are
  // also read out to the ribbon's outline (ribbons: { lines, widths } by
  // way), where the field carries the fit past its side: the outermost
  // field cell of each, from the outline g inward.
  const outer = ribbons ? measureShipped(outerSections(fitMesh, ribbons, g), shipped, limits, options).readings.sections : [];
  const undrivable = [];
  const worstOf = new Map();
  for (const [measure, list, bound] of [["grade_change_along", onShipped.readings.lines, drivable.grade_change], ["crossfall", [...onShipped.readings.sections, ...outer], drivable.crossfall]]) {
    for (const r of list) {
      if (!r) continue;
      if (r.value > bound + TOLERANCE) undrivable.push({ source_key: r.source_key, measure, value: r.value, bound, at: r.at });
      const known = worstOf.get(r.source_key);
      if (!known || r.value / bound > known.value / known.bound) worstOf.set(r.source_key, { source_key: r.source_key, measure, value: r.value, bound, at: r.at });
    }
  }
  const worstWays = [...worstOf.values()].sort((a, b) => b.value / b.bound - a.value / a.bound || (a.source_key < b.source_key ? -1 : 1)).slice(0, worst);
  const summary = (list) => {
    const worst = list.reduce((w, f) => (!w || f.value > w.value ? f : w), null);
    const ways = {};
    for (const f of list) ways[f.source_key] = Math.max(ways[f.source_key] ?? 0, f.value);
    return { count: list.length, worst: worst && { source_key: worst.source_key, value: worst.value, at: worst.at }, ways };
  };
  return {
    faults,
    undrivable,
    drivable,
    worst_ways: worstWays,
    shipped_failures: Object.fromEntries(["unread", "grade_change_along", "crossfall"].map((m) => [m, onShipped.failures.filter((f) => f.measure === m).length])),
    field_excess: { grade_change_along: summary(excess.grade_change_along), crossfall: summary(excess.crossfall) },
    field_triangles: fieldTriangles.length,
    outer_sections: outer.filter(Boolean).length,
    // The stretches whose outline is not read (outerSections: the fit
    // leaves them unbuilt, on the survey), listed.
    outline_unread: (ribbons?.unbuilt ?? []).filter((u) => u.to_m > u.from_m).map(({ source_key, from_m, to_m, reason }) => ({ source_key, from_m, to_m, length_m: to_m - from_m, reason })),
    road_off_field_m: worstOff,
  };
}

// The outermost strip of each cross-section of the fit (fitMesh.sections),
// out to its way's ribbon outline: at each outer end of a section (the end
// farther from the way's centre line, ribbons.lines; both where they are as
// far), a section from the outline (half the way's width, ribbons.widths,
// off the centre line: that end carried on along the section where the
// fit stops short of it) to g inside it, but where the outline lies within
// reach of a stretch the fit leaves unbuilt. A mesh of those sections
// alone, for measureShipped.
export function outerSections(fitMesh, { lines, widths, unbuilt = [] }, g) {
  const [x, y, sections] = [[], [], []];
  // The stretches the fit leaves unbuilt (on the survey, listed): an
  // outline within half the way's width and a cell's diagonal of one is
  // not read, as the field carries no fit there (ground-field.mjs).
  const pieces = [];
  for (const { source_key: key, from_m: from, to_m: to } of unbuilt) {
    const line = lines[key];
    if (!line || !(to > from)) continue;
    let along = 0;
    for (let e = 1; e < line.length; e += 1) {
      const [a, b] = [line[e - 1], line[e]];
      const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
      const [s, t] = [Math.max(from, along), Math.min(to, along + length)];
      const at = (u) => [a[0] + ((u - along) / length) * (b[0] - a[0]), a[1] + ((u - along) / length) * (b[1] - a[1])];
      if (t >= s && length > 0) pieces.push({ line: [at(s), at(t)], reach: (widths[key] ?? 0) / 2 + g * Math.SQRT2 });
      along += length;
    }
  }
  const offCentre = (line, p) => {
    let best = Infinity;
    for (let k = 1; k < line.length; k += 1) {
      const [a, b] = [line[k - 1], line[k]];
      const length2 = (b[0] - a[0]) ** 2 + (b[1] - a[1]) ** 2;
      const t = length2 === 0 ? 0 : Math.max(0, Math.min(1, ((p[0] - a[0]) * (b[0] - a[0]) + (p[1] - a[1]) * (b[1] - a[1])) / length2));
      best = Math.min(best, Math.hypot(p[0] - a[0] - t * (b[0] - a[0]), p[1] - a[1] - t * (b[1] - a[1])));
    }
    return best;
  };
  for (const { ids, way } of fitMesh.sections) {
    const line = lines[way];
    const half = (widths[way] ?? 0) / 2;
    if (!line || !(half > 0)) continue;
    const P = ids.map((id) => [fitMesh.x[id], fitMesh.y[id]]);
    const d = P.map((p) => offCentre(line, p));
    const length = Math.hypot(P[1][0] - P[0][0], P[1][1] - P[0][1]);
    if (length === 0) continue;
    for (const [end, other] of [[0, 1], [1, 0]]) {
      if (d[end] < d[other] - 1e-3) continue;
      const u = [(P[end][0] - P[other][0]) / length, (P[end][1] - P[other][1]) / length];
      const out = Math.max(0, half - d[end]);
      const edge = [P[end][0] + out * u[0], P[end][1] + out * u[1]];
      if (pieces.some((piece) => offCentre(piece.line, edge) <= piece.reach)) continue;
      x.push(edge[0], edge[0] - g * u[0]);
      y.push(edge[1], edge[1] - g * u[1]);
      sections.push({ ids: [x.length - 2, x.length - 1], way });
    }
  }
  return { x: Float64Array.from(x), y: Float64Array.from(y), z: new Float64Array(x.length), triangles: new Uint32Array(0), travel: [], sections };
}
