// Independent measurements of a way fit's drawn result, shared by the way
// tests: they read the drawn mesh (points, heights, triangles) and the
// fit's lists, never the model's unknowns, and use their own geometry.

import { DEFAULT_LIMITS } from "../pipeline/lib/pavement-ways.mjs";
import { CRACK_M } from "../pipeline/lib/way-geometry.mjs";

export const lerp = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
export const polar = (deg, r) => [r * Math.cos((deg * Math.PI) / 180), r * Math.sin((deg * Math.PI) / 180)];

// A frame turned by `deg` and moved off the axes: plan point of (u, v).
export function frame(deg, origin = [0.37, -0.21]) {
  const [c, s] = [Math.cos((deg * Math.PI) / 180), Math.sin((deg * Math.PI) / 180)];
  const at = (u, v) => [origin[0] + u * c - v * s, origin[1] + u * s + v * c];
  const back = (x, y) => [(x - origin[0]) * c + (y - origin[1]) * s, -(x - origin[0]) * s + (y - origin[1]) * c];
  return { at, back, ground: (f) => (x, y) => f(...back(x, y)) };
}

export const keysOf = (failures) => [...new Set(failures.map((failure) => failure.source_key ?? failure.ways?.join("+")))].sort();

// Each drawn triangle's plan outline and its way.
export function triangleOutlines(mesh) {
  return mesh.triangleWay.map((way, t) => ({ ring: [0, 1, 2].map((k) => [mesh.x[mesh.triangles[3 * t + k]], mesh.y[mesh.triangles[3 * t + k]]]), ids: [0, 1, 2].map((k) => mesh.triangles[3 * t + k]), way }));
}

const cross = (a, b) => a[0] * b[1] - a[1] * b[0];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1]];

// The parts [from, to] (fractions) of segment ab that lie in a closed ring,
// within `tolerance` metres of it counting as in.
function partsIn(a, b, ring, tolerance) {
  const d = sub(b, a);
  const length = Math.hypot(d[0], d[1]);
  const cuts = [0, 1];
  for (let i = 0; i < ring.length; i += 1) {
    const [p, q] = [ring[i], ring[(i + 1) % ring.length]];
    const e = sub(q, p);
    const det = cross(d, e);
    if (det === 0) continue;
    const w = sub(p, a);
    const s = cross(w, e) / det;
    const u = cross(w, d) / det;
    if (s > 0 && s < 1 && u >= -1e-12 && u <= 1 + 1e-12) cuts.push(s);
    // A corner on the segment, within the tolerance, cuts it too.
    const t = ((p[0] - a[0]) * d[0] + (p[1] - a[1]) * d[1]) / (d[0] ** 2 + d[1] ** 2);
    if (t > 0 && t < 1 && Math.abs(cross(sub(p, a), d)) / length <= tolerance) cuts.push(t);
  }
  cuts.sort((x, y) => x - y);
  const inside = (p) => {
    let odd = false;
    for (let i = 0, k = ring.length - 1; i < ring.length; k = i, i += 1) {
      const [u, v] = [ring[k], ring[i]];
      if ((u[1] > p[1]) !== (v[1] > p[1]) && p[0] < u[0] + ((p[1] - u[1]) * (v[0] - u[0])) / (v[1] - u[1])) odd = !odd;
    }
    if (odd) return true;
    for (let i = 0; i < ring.length; i += 1) {
      const [u, v] = [ring[i], ring[(i + 1) % ring.length]];
      const e = sub(v, u);
      const t = Math.max(0, Math.min(1, ((p[0] - u[0]) * e[0] + (p[1] - u[1]) * e[1]) / (e[0] ** 2 + e[1] ** 2 || 1)));
      if (Math.hypot(p[0] - u[0] - t * e[0], p[1] - u[1] - t * e[1]) <= tolerance) return true;
    }
    return false;
  };
  const parts = [];
  for (let i = 0; i + 1 < cuts.length; i += 1) {
    if (cuts[i + 1] - cuts[i] <= 0) continue;
    if (inside(lerp(a, b, (cuts[i] + cuts[i + 1]) / 2))) parts.push([cuts[i] * length, cuts[i + 1] * length]);
  }
  return parts;
}

// Every stretch of every way's centre line (its OSM polyline) longer than
// a micrometre that no drawn triangle covers and `fit.unbuilt` does not list
// ({ source_key, from_m, to_m } along the way's polyline): [{ key, from_m,
// to_m, at }]. Independent of fit.surfaceAt.
export function uncovered(fit, ways, tolerance = 1e-6) {
  const outlines = triangleOutlines(fit.mesh());
  const gaps = [];
  for (const way of ways) {
    let arc = 0;
    const listed = fit.unbuilt.filter((u) => u.source_key === way.source_key && Number.isFinite(u.from_m)).map((u) => [u.from_m, u.to_m]);
    for (let i = 0; i + 1 < way.line.length; i += 1) {
      const [a, b] = [way.line[i], way.line[i + 1]];
      const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
      const box = [Math.min(a[0], b[0]) - 1, Math.min(a[1], b[1]) - 1, Math.max(a[0], b[0]) + 1, Math.max(a[1], b[1]) + 1];
      const covered = listed.map(([from, to]) => [from - arc, to - arc]);
      for (const { ring } of outlines) {
        if (ring.every((p) => p[0] < box[0]) || ring.every((p) => p[0] > box[2]) || ring.every((p) => p[1] < box[1]) || ring.every((p) => p[1] > box[3])) continue;
        covered.push(...partsIn(a, b, ring, tolerance));
      }
      covered.sort((x, y) => x[0] - y[0]);
      let reach = 0;
      for (const [from, to] of covered) {
        if (from > reach + tolerance) gaps.push({ key: way.source_key, from_m: arc + reach, to_m: arc + Math.min(from, length), at: lerp(a, b, reach / length) });
        reach = Math.max(reach, to);
        if (reach >= length) break;
      }
      if (reach < length - tolerance) gaps.push({ key: way.source_key, from_m: arc + reach, to_m: arc + length, at: lerp(a, b, reach / length) });
      arc += length;
    }
  }
  return gaps.filter((gap) => gap.to_m - gap.from_m > tolerance);
}

// The thinnest drawn triangle of the ways `keys`, with no exception: its
// least height (twice its area over its longest edge), the way and where.
export function thinnest(fit, keys) {
  let worst = { value: Infinity };
  for (const { ring, way } of triangleOutlines(fit.mesh())) {
    if (!keys.includes(way)) continue;
    const longest = Math.max(...[0, 1, 2].map((i) => Math.hypot(ring[(i + 1) % 3][0] - ring[i][0], ring[(i + 1) % 3][1] - ring[i][1])));
    const value = Math.abs(cross(sub(ring[1], ring[0]), sub(ring[2], ring[0]))) / longest;
    if (value < worst.value) worst = { value, way, at: ring[0] };
  }
  return worst;
}

// Walking the place's surface from a to b every centimetre: the largest
// step (a rise between two points unlike the rise on either side), and how
// many points between the first and last covered point nothing covers.
// Where two creases a centimetre apart look so, the walk there is read
// again every millimetre: a step stays its height, a crease's rise shrinks
// with the spacing.
export function walk(fit, a, b) {
  const stepOf = (z) => {
    const rise = (i) => (z[i] == null || z[i + 1] == null ? null : z[i + 1] - z[i]);
    let step = 0;
    for (let i = 1; i + 2 < z.length; i += 1) {
      const [before, here, after] = [rise(i - 1), rise(i), rise(i + 1)];
      if (before != null && here != null && after != null) step = Math.max(step, Math.min(Math.abs(here - before), Math.abs(here - after)));
    }
    return step;
  };
  const n = Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 0.01);
  const z = Array.from({ length: n + 1 }, (_, i) => fit.surfaceAt(lerp(a, b, i / n)));
  const covered = z.flatMap((value, i) => (value == null ? [] : [i]));
  let [step, gaps] = [0, 0];
  for (let i = covered[0]; i < covered.at(-1); i += 1) {
    if (z[i] == null) gaps += 1;
    if (i < 1 || stepOf(z.slice(i - 1, i + 3)) <= step) continue;
    step = Math.max(step, stepOf(Array.from({ length: 31 }, (_, k) => fit.surfaceAt(lerp(a, b, (i - 1 + k / 10) / n)))));
  }
  return { step, gaps };
}

// Points every `step` metres over a box, shifted off any grid.
export function boxPoints(at, [u0, u1], [v0, v1], step = 0.37) {
  const out = [];
  for (let u = u0 + 0.013; u < u1; u += step) for (let v = v0 + 0.011; v < v1; v += step) out.push(at(u, v));
  return out;
}

// Whether the ways listed come out as in `alone` at the points: their
// surface to within the rounding of a triangle split where a lower way
// meets it (a nanometre), and every point of their triangles in `alone`
// bit for bit.
export function unchanged(fit, alone, keys, points) {
  const out = [];
  for (const key of keys) {
    for (const p of points) {
      const [h, g] = [fit.heightAt(key, p), alone.heightAt(key, p)];
      if (!(h === g || Math.abs(h - g) <= 1e-9)) {
        out.push(`${key} at ${p.map((v) => v.toFixed(2))}: ${h} against ${g}`);
        break;
      }
    }
    const [mesh, before] = [fit.mesh(), alone.mesh()];
    for (let t = 0; t < before.triangleWay.length; t += 1) {
      if (before.triangleWay[t] !== key) continue;
      for (let k = 0; k < 3; k += 1) {
        const id = before.triangles[3 * t + k];
        if (mesh.x[id] !== before.x[id] || mesh.y[id] !== before.y[id] || mesh.z[id] !== before.z[id]) {
          out.push(`${key}'s point ${id} moved`);
          return out;
        }
      }
    }
  }
  return out;
}

// Points where two ways' surfaces both lie (the place's ground drawn twice).
export const doubleCover = (fit, a, b, points) => points.filter((p) => fit.heightAt(a, p) != null && fit.heightAt(b, p) != null).length;

// The shortest step of a drawn line (mesh.lines: each line's points in
// order, which of them lie on a host's edge, and which on their line's
// straight step) against its floor, each step measured as it is: the
// centre's and the edges' `floor`, a lane's (halfway between the centre and
// an edge, which moves half as far at a fan) half of it. Steps between two
// points on hosts' edges (their heights are the hosts') are left out, and
// points on their line's straight step stepped over. { step, floor, side }
// of the step furthest under its floor by more than `slack` (on a mesh
// rounded to millimetres, THINNEST_M: each end moved by up to √2 / 2 of
// one), or null.
export function spacingBroken(mesh, floor, slack = 1e-9) {
  let worst = null;
  for (const line of mesh.lines) {
    const least = Math.abs(line.side) === 0.5 ? floor / 2 : floor;
    let last = -1;
    for (let i = 0; i < line.points.length; i += 1) {
      if (line.along[i]) continue;
      if (last >= 0 && !(line.onHost[i] && line.onHost[last])) {
        const [a, b] = [line.points[last], line.points[i]];
        const step = Math.hypot(mesh.x[b] - mesh.x[a], mesh.y[b] - mesh.y[a]);
        if (step > 0 && step < least - slack && !(worst && step / least >= worst.step / worst.floor)) worst = { step, floor: least, side: line.side };
      }
      last = i;
    }
  }
  return worst;
}

// Whether the fit and the check agree: the ways the fit reports as
// conflicts are the ways the check fails on grade or cross-fall.
export function disagreement(fit, result) {
  const fitted = keysOf(fit.conflicts).join();
  const read = keysOf(result.failures.filter((failure) => failure.measure !== "overlap")).join();
  return fitted === read ? null : `the fit reports ${fitted || "nothing"}, the check fails ${read || "nothing"}`;
}

// The change of grade along a path (docs/GRADING.md, The check), read
// independently of way-lines.mjs: heights every q of arc length along the
// polyline `path` (null where nothing is drawn), and at each of them the
// largest |h(s + b) − 2 h(s) + h(s − b)| / b over every chord b a whole
// number of q from `least` to `base` with both ends read. { value, at }
// (at: the arc length).
export function changeAlong(height, path, { least = DEFAULT_LIMITS.grade_change_least_m, base = DEFAULT_LIMITS.grade_change_base_m, q = 0.02, from = 0, to = Infinity } = {}) {
  const arcs = [0];
  for (let i = 1; i < path.length; i += 1) arcs.push(arcs[i - 1] + Math.hypot(path[i][0] - path[i - 1][0], path[i][1] - path[i - 1][1]));
  const z = [];
  let seg = 1;
  const end = Math.min(to, arcs.at(-1));
  for (let k = 0; from + k * q <= end + 1e-9; k += 1) {
    const s = Math.min(from + k * q, end);
    while (seg < path.length - 1 && arcs[seg] < s) seg += 1;
    z.push(height(lerp(path[seg - 1], path[seg], (s - arcs[seg - 1]) / (arcs[seg] - arcs[seg - 1]))));
  }
  const chords = Math.round(base / q);
  let worst = { value: 0, at: null };
  for (let i = 0; i < z.length; i += 1) {
    if (z[i] == null) continue;
    for (let k = Math.ceil(least / q - 1e-9); k <= chords && i - k >= 0 && i + k < z.length; k += 1) {
      if (z[i - k] == null || z[i + k] == null) break;
      const value = Math.abs(z[i + k] - 2 * z[i] + z[i - k]) / (k * q);
      if (value > worst.value) worst = { value, at: from + i * q };
    }
  }
  return worst;
}

// The height of the drawn triangles at a plan point (the first covering
// it, of the way `key` if given), or null.
export function drawnHeight(mesh, key) {
  const cells = new Map();
  const T = mesh.triangles;
  const list = [];
  for (let t = 0; t < T.length / 3; t += 1) {
    if (key && mesh.triangleWay[t] !== key) continue;
    const P = [0, 1, 2].map((k) => [mesh.x[T[3 * t + k]], mesh.y[T[3 * t + k]], mesh.z[T[3 * t + k]]]);
    list.push(P);
    const xs = P.map((p) => p[0]);
    const ys = P.map((p) => p[1]);
    for (let i = Math.floor(Math.min(...xs)); i <= Math.floor(Math.max(...xs)); i += 1) {
      for (let j = Math.floor(Math.min(...ys)); j <= Math.floor(Math.max(...ys)); j += 1) {
        if (!cells.has(`${i},${j}`)) cells.set(`${i},${j}`, []);
        cells.get(`${i},${j}`).push(P);
      }
    }
  }
  return (p) => {
    for (const [a, b, c] of cells.get(`${Math.floor(p[0])},${Math.floor(p[1])}`) ?? []) {
      const det = (b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1]);
      if (det === 0) continue;
      const u = ((p[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (p[1] - a[1])) / det;
      const v = ((b[0] - a[0]) * (p[1] - a[1]) - (p[0] - a[0]) * (b[1] - a[1])) / det;
      if (u >= -1e-9 && v >= -1e-9 && u + v <= 1 + 1e-9) return (1 - u - v) * a[2] + u * b[2] + v * c[2];
    }
    return null;
  };
}

// Where the drawn triangles of a run and its hosts (mesh.travel names each
// run's hosts) do not conform: two of their corners at one plan point
// (within `near`) that are not one point, and a corner lying inside an
// edge of a triangle it is no corner of. Read with its own geometry.
export function nonConforming(mesh, near = 1e-6) {
  const hosts = new Map();
  for (const { run, hosts: list } of mesh.travel) hosts.set(run, new Set(list));
  const related = (a, b) => a === b || hosts.get(a)?.has(b) || hosts.get(b)?.has(a);
  const T = mesh.triangles;
  const runsOf = new Map();
  for (let t = 0; t < T.length / 3; t += 1) {
    for (let k = 0; k < 3; k += 1) {
      if (!runsOf.has(T[3 * t + k])) runsOf.set(T[3 * t + k], new Set());
      runsOf.get(T[3 * t + k]).add(mesh.triangleRun[t]);
    }
  }
  const relatedTo = (id, run) => [...runsOf.get(id)].some((r) => related(r, run));
  const cells = new Map();
  for (const id of runsOf.keys()) {
    const key = `${Math.floor(mesh.x[id] / 2)},${Math.floor(mesh.y[id] / 2)}`;
    if (!cells.has(key)) cells.set(key, []);
    cells.get(key).push(id);
  }
  const around = (x0, y0, x1, y1) => {
    const out = [];
    for (let i = Math.floor((x0 - near) / 2); i <= Math.floor((x1 + near) / 2); i += 1) for (let j = Math.floor((y0 - near) / 2); j <= Math.floor((y1 + near) / 2); j += 1) out.push(...(cells.get(`${i},${j}`) ?? []));
    return out;
  };
  const faults = [];
  for (const [id, runs] of runsOf) {
    for (const other of around(mesh.x[id], mesh.y[id], mesh.x[id], mesh.y[id])) {
      if (other > id && Math.hypot(mesh.x[other] - mesh.x[id], mesh.y[other] - mesh.y[id]) <= near && [...runs].some((run) => relatedTo(other, run))) faults.push(`points ${id} and ${other} at ${mesh.x[id].toFixed(3)}, ${mesh.y[id].toFixed(3)}, ${(mesh.z[id] - mesh.z[other]).toFixed(4)} m apart in height`);
    }
  }
  for (let t = 0; t < T.length / 3; t += 1) {
    for (let e = 0; e < 3; e += 1) {
      const [a, b] = [T[3 * t + e], T[3 * t + ((e + 1) % 3)]];
      const [ax, ay, bx, by] = [mesh.x[a], mesh.y[a], mesh.x[b], mesh.y[b]];
      const length = Math.hypot(bx - ax, by - ay);
      for (const id of around(Math.min(ax, bx), Math.min(ay, by), Math.max(ax, bx), Math.max(ay, by))) {
        if (id === a || id === b || !relatedTo(id, mesh.triangleRun[t])) continue;
        const [px, py] = [mesh.x[id], mesh.y[id]];
        const along = ((px - ax) * (bx - ax) + (py - ay) * (by - ay)) / length;
        const off = Math.abs((px - ax) * (by - ay) - (py - ay) * (bx - ax)) / length;
        if (off <= near && along > near && along < length - near) faults.push(`point ${id} at ${px.toFixed(3)}, ${py.toFixed(3)} inside an edge of a triangle of ${mesh.triangleWay[t]}`);
      }
    }
  }
  return faults;
}

// The mesh with every height rounded to `q` metres, as the place ships it.
export const rounded = (mesh, q) => ({ ...mesh, z: Float64Array.from(mesh.z, (z) => Math.round(z / q) * q) });

// The mesh with every plan position (its points' and its travel lines') and
// every height rounded to `q` metres; and how many of its triangles that
// flattens or flips.
export function quantised(mesh, q) {
  const round = (v) => Math.round(v / q) * q;
  const out = { ...mesh, x: mesh.x.map(round), y: mesh.y.map(round), z: mesh.z.map(round), travel: mesh.travel.map((line) => ({ ...line, points: line.points.map((p) => p.map(round)) })) };
  const T = mesh.triangles;
  const area = (m, t) => (m.x[T[t + 1]] - m.x[T[t]]) * (m.y[T[t + 2]] - m.y[T[t]]) - (m.x[T[t + 2]] - m.x[T[t]]) * (m.y[T[t + 1]] - m.y[T[t]]);
  let degenerate = 0;
  for (let t = 0; t < T.length; t += 3) if (!(Math.sign(area(out, t)) === Math.sign(area(mesh, t)))) degenerate += 1;
  return { mesh: out, degenerate };
}

// One list of cases, two tiers: `npm run sweep` (WAY_SWEEP=1, the gate
// before merging) runs all of them; `npm test` those at the indices
// `fast`, a subset of the sweep by construction.
export const sweep = (all, fast) => (process.env.WAY_SWEEP === "1" ? all : fast.map((i) => all[i]));

// Cracks: places just outside a boundary edge of the drawn mesh (an edge of
// one triangle only) that no triangle covers, with drawn ground again
// within `depth` metres further out, the gap's middle inside some way's
// mapped strip (`ways`: { line, width_m }): a gap between a host and a
// lower way, or within a way. (Where two ways' edges meet at a point, the
// ground between them near it is as narrow, but it is no way's: not a
// crack. A way's mapped strip ends flat at its own ends, as it is drawn:
// with round ends, the wedge between two ways' edges just past a node
// where both end read as inside one of them.) Probed at a quarter, half and three quarters of each edge: [{ at,
// gap_m, edge_m, way, other }], `gap_m` the crack's width there, `other`
// the way across it. Read with its own geometry. `slack`: on a mesh rounded
// to millimetres (THINNEST_M), the gap must be that much under `depth` and
// its middle that much inside a mapped strip: rounding moves an outline by
// up to √2 / 2 q, and turns an edge a few millimetres long by as much as
// that, so a wedge where two ways' edges meet at a point (no way's ground)
// can read as a gap just inside a strip's edge, or one just over `depth`
// just under it. Rounding a conforming mesh opens no crack.
export function cracks(mesh, ways, depth = CRACK_M, slack = 0) {
  const mapped = (p) => ways.some((way) => way.line.some((a, i) => {
    const b = way.line[i + 1];
    if (!b) return false;
    const e = sub(b, a);
    const along = ((p[0] - a[0]) * e[0] + (p[1] - a[1]) * e[1]) / (e[0] ** 2 + e[1] ** 2 || 1);
    // Flat at the way's own ends, as its strip is drawn there; round at
    // its inner vertices, where its ribbon turns.
    if ((along < 0 && i === 0) || (along > 1 && i === way.line.length - 2)) return false;
    const t = Math.max(0, Math.min(1, along));
    return Math.hypot(p[0] - a[0] - t * e[0], p[1] - a[1] - t * e[1]) < way.width_m / 2 - slack;
  }));
  const T = mesh.triangles;
  const [X, Y] = [mesh.x, mesh.y];
  const size = 4;
  const cells = new Map();
  for (let t = 0; t < T.length / 3; t += 1) {
    const xs = [0, 1, 2].map((k) => X[T[3 * t + k]]);
    const ys = [0, 1, 2].map((k) => Y[T[3 * t + k]]);
    for (let i = Math.floor(Math.min(...xs) / size); i <= Math.floor(Math.max(...xs) / size); i += 1) {
      for (let j = Math.floor(Math.min(...ys) / size); j <= Math.floor(Math.max(...ys) / size); j += 1) {
        const key = `${i},${j}`;
        if (!cells.has(key)) cells.set(key, []);
        cells.get(key).push(t);
      }
    }
  }
  const inside = (t, p) => {
    const [a, b, c] = [T[3 * t], T[3 * t + 1], T[3 * t + 2]];
    const d = (X[b] - X[a]) * (Y[c] - Y[a]) - (X[c] - X[a]) * (Y[b] - Y[a]);
    const u = ((p[0] - X[a]) * (Y[c] - Y[a]) - (X[c] - X[a]) * (p[1] - Y[a])) / d;
    const v = ((X[b] - X[a]) * (p[1] - Y[a]) - (p[0] - X[a]) * (Y[b] - Y[a])) / d;
    return u >= -1e-9 && v >= -1e-9 && 1 - u - v >= -1e-9;
  };
  const under = (p) => (cells.get(`${Math.floor(p[0] / size)},${Math.floor(p[1] / size)}`) ?? []).filter((t) => inside(t, p));
  const uses = new Map();
  for (let t = 0; t < T.length / 3; t += 1) {
    for (let e = 0; e < 3; e += 1) {
      const [a, b] = [T[3 * t + e], T[3 * t + ((e + 1) % 3)]];
      const key = a < b ? `${a},${b}` : `${b},${a}`;
      uses.set(key, (uses.get(key) ?? 0) + 1);
    }
  }
  const probes = [];
  for (let d = 0.0005; d <= depth - slack + 1e-12; d += 0.0005) probes.push(d);
  const found = [];
  for (let t = 0; t < T.length / 3; t += 1) {
    for (let e = 0; e < 3; e += 1) {
      const [a, b, c] = [T[3 * t + e], T[3 * t + ((e + 1) % 3)], T[3 * t + ((e + 2) % 3)]];
      if (uses.get(a < b ? `${a},${b}` : `${b},${a}`) !== 1) continue;
      const length = Math.hypot(X[b] - X[a], Y[b] - Y[a]);
      let n = [-(Y[b] - Y[a]) / length, (X[b] - X[a]) / length];
      if ((X[c] - X[a]) * n[0] + (Y[c] - Y[a]) * n[1] > 0) n = [-n[0], -n[1]];
      for (const f of [0.25, 0.5, 0.75]) {
        const q = [X[a] + (X[b] - X[a]) * f, Y[a] + (Y[b] - Y[a]) * f];
        const off = (d) => [q[0] + n[0] * d, q[1] + n[1] * d];
        if (under(off(1e-5)).length) continue;
        const far = probes.find((d) => under(off(d)).length);
        if (far == null) continue;
        let [lo, hi] = [1e-5, far];
        for (let k = 0; k < 40; k += 1) {
          const mid = (lo + hi) / 2;
          if (under(off(mid)).length) hi = mid;
          else lo = mid;
        }
        if (!mapped(off(hi / 2))) continue;
        found.push({ at: q, gap_m: hi, edge_m: length, way: mesh.triangleWay[t], other: mesh.triangleWay[under(off(hi + 1e-6))[0]] });
        break;
      }
    }
  }
  return found;
}

// Ground drawn twice: for each pair of ways whose triangles overlap in
// plan, the overlap of each pair of their triangles (convex polygons
// clipped one by the other) as its area and thickness (twice its area over
// its perimeter, a strip's width), every overlap thicker than `sliver`
// metres summed: [{ ways, area_m2, at, fold }]. A run's triangles against
// another run's only: one run's own (a loop crossing itself, the inside of
// a turn at a joint) are its own surface, each pass read on its own
// triangles. `fold`: every overlap of the pair involves a triangle turned
// against the rest of its run's (the inside of a turn folding over), so
// that the host's outlines there wind both ways. Read with its own
// geometry.
export function drawnTwice(mesh, sliver = CRACK_M) {
  const T = mesh.triangles;
  const signed = (t) => {
    const P = [0, 1, 2].map((k) => [mesh.x[T[3 * t + k]], mesh.y[T[3 * t + k]]]);
    return cross(sub(P[1], P[0]), sub(P[2], P[0]));
  };
  const turn = new Map();
  for (let t = 0; t < T.length / 3; t += 1) turn.set(mesh.triangleRun[t], (turn.get(mesh.triangleRun[t]) ?? 0) + signed(t));
  const flipped = (t) => Math.sign(signed(t)) !== Math.sign(turn.get(mesh.triangleRun[t]));
  const ring = (t) => {
    const P = [0, 1, 2].map((k) => [mesh.x[T[3 * t + k]], mesh.y[T[3 * t + k]]]);
    return cross(sub(P[1], P[0]), sub(P[2], P[0])) < 0 ? P.reverse() : P;
  };
  const size = 4;
  const cells = new Map();
  const boxes = [];
  for (let t = 0; t < T.length / 3; t += 1) {
    const P = ring(t);
    const box = [Math.min(...P.map((p) => p[0])), Math.min(...P.map((p) => p[1])), Math.max(...P.map((p) => p[0])), Math.max(...P.map((p) => p[1]))];
    boxes.push(box);
    for (let i = Math.floor(box[0] / size); i <= Math.floor(box[2] / size); i += 1) {
      for (let j = Math.floor(box[1] / size); j <= Math.floor(box[3] / size); j += 1) {
        const key = `${i},${j}`;
        if (!cells.has(key)) cells.set(key, []);
        cells.get(key).push(t);
      }
    }
  }
  // Sutherland–Hodgman: convex `subject` clipped by convex `clip`, both
  // counter-clockwise.
  const clipped = (subject, clip) => {
    let out = subject;
    for (let e = 0; e < clip.length && out.length; e += 1) {
      const [a, b] = [clip[e], clip[(e + 1) % clip.length]];
      const side = (p) => cross(sub(b, a), sub(p, a));
      const next = [];
      out.forEach((p, k) => {
        const q = out[(k + 1) % out.length];
        const [sp, sq] = [side(p), side(q)];
        if (sp >= 0) next.push(p);
        if ((sp >= 0) !== (sq >= 0)) next.push(lerp(p, q, sp / (sp - sq)));
      });
      out = next;
    }
    return out;
  };
  const pairs = new Map();
  const seen = new Set();
  for (const list of cells.values()) {
    for (let i = 0; i < list.length; i += 1) {
      for (let k = i + 1; k < list.length; k += 1) {
        const [s, t] = list[i] < list[k] ? [list[i], list[k]] : [list[k], list[i]];
        if (mesh.triangleRun[s] === mesh.triangleRun[t] || seen.has(s * 2 ** 26 + t)) continue;
        seen.add(s * 2 ** 26 + t);
        const [a, b] = [boxes[s], boxes[t]];
        if (a[0] >= b[2] || b[0] >= a[2] || a[1] >= b[3] || b[1] >= a[3]) continue;
        const P = clipped(ring(s), ring(t));
        if (P.length < 3) continue;
        let [area, perimeter] = [0, 0];
        P.forEach((p, n) => {
          const q = P[(n + 1) % P.length];
          area += cross(p, q) / 2;
          perimeter += Math.hypot(q[0] - p[0], q[1] - p[1]);
        });
        if (!(perimeter > 0) || (2 * area) / perimeter <= sliver) continue;
        const key = [mesh.triangleWay[s], mesh.triangleWay[t]].sort().join(" ");
        if (!pairs.has(key)) pairs.set(key, { ways: key.split(" "), area_m2: 0, at: P[0], fold: true });
        pairs.get(key).area_m2 += area;
        if (!flipped(s) && !flipped(t)) pairs.get(key).fold = false;
      }
    }
  }
  return [...pairs.values()];
}
