// What the fit along each way must do (docs/GRADING.md, Requirements),
// measured on the fitted ribbon (fit.heightAt, fit.surfaceAt, fit.mesh)
// with exact synthetic elevation sources, never on the model's own
// unknowns. Where a requirement is a number, an independent measurement or
// an independent solver gives it.

import assert from "node:assert/strict";
import test from "node:test";

import { DEFAULT_LIMITS, pavementWays } from "../pipeline/lib/pavement-ways.mjs";
import { measureRibbon } from "../pipeline/lib/way-check.mjs";
import { SPAN_M, fitWays as fitClassed } from "../pipeline/lib/way-fit.mjs";
import { tiltTarget } from "../pipeline/lib/way-solve.mjs";
import { QUANTUM_M } from "../pipeline/lib/way-geometry.mjs";
import { Surface } from "../pipeline/lib/way-surface.mjs";
import { changeAlong as changeOn, drawnHeight, sweep, uncovered, unchanged, walk } from "./way-helpers.mjs";

// The change of grade along a path on a height function.
const changeAlong = (height, path) => changeOn(height, path).value;

const SURVEY = { surveyM: 0.25, noiseM: 0.01 };
// A way here is a residential street unless it says otherwise.
const fitWays = (ways, ground, settings) => fitClassed(ways.map((way) => ({ road_class: "residential", ...way })), ground, settings);
const check = (fit, limits = DEFAULT_LIMITS) => measureRibbon(fit.mesh(), limits, SURVEY);
// The drawn stations with every point, each [way, right, …, left] point
// ids (the travel lines' offsets in order), and the mesh.
function sectionsOf(fit) {
  const mesh = fit.mesh();
  return { mesh, sections: mesh.stations.filter(({ ids }) => ids.every((id) => id >= 0)).map(({ way, ids }) => [way, ...ids]) };
}
const SETTINGS = { gridM: 1, limits: DEFAULT_LIMITS, ...SURVEY };
const ANGLES = [5, 17, 33, 52, 80];
const LIMITS = [0.05, 0.08, 0.1, 0.15, 0.2];
const GRIDS = [0.5, 1, 2];
const withLimit = (limit, extra = {}) => ({ ...SETTINGS, limits: { ...DEFAULT_LIMITS, grade_change: limit }, ...extra });
// What independent readings every few centimetres can differ from the
// check's exact corners by, on the curves here.
const SAMPLING = 0.005;
// Heights the reference solver's residuals (1e-10) leave it within.
const MOVE_M = 1e-5;

// A straight way of `length` through `centre` heading `deg` (from east), and
// its frame: plan point of (s, d), s along from the start, d to the left.
function straight(key, width, deg, { centre = [0.37, -0.21], length = 60, cls = "residential" } = {}) {
  const u = [Math.cos((deg * Math.PI) / 180), Math.sin((deg * Math.PI) / 180)];
  const start = [centre[0] - (u[0] * length) / 2, centre[1] - (u[1] * length) / 2];
  const at = (s, d) => [start[0] + u[0] * s - u[1] * d, start[1] + u[1] * s + u[0] * d];
  const frame = (x, y) => [(x - start[0]) * u[0] + (y - start[1]) * u[1], (y - start[1]) * u[0] - (x - start[0]) * u[1]];
  return { way: { source_key: key, line: [at(0, 0), at(length, 0)], width_m: width, road_class: cls }, at, frame, length };
}

// The largest |ribbon − reference| over points strictly inside a straight
// way, every 0.25 m along and 0.05 m across (a point the ribbon does not
// cover counts as infinitely far).
function largestDeparture(fit, w, reference, { from = 0, to = w.length, dFrom = -w.way.width_m / 2, dTo = w.way.width_m / 2 } = {}) {
  let worst = 0;
  const inset = 1e-6;
  const n = Math.max(1, Math.round((dTo - dFrom) / 0.05));
  for (let s = from + inset; s <= to - inset; s += 0.25) {
    for (let k = 0; k <= n; k += 1) {
      const p = w.at(s, dFrom + inset + ((dTo - dFrom - 2 * inset) * k) / n);
      const h = fit.heightAt(w.way.source_key, p);
      worst = Math.max(worst, h == null ? Infinity : Math.abs(h - reference(...p)));
    }
  }
  return worst;
}

// The polylines of a way's centre line and edges, from its drawn
// cross-sections, the edges inset towards the centre by `inset`.
function sectionLines(fit, key, inset = 1e-6) {
  const { mesh, sections } = sectionsOf(fit);
  const lines = [[], [], []];
  for (const [way, ir, , ic, , il] of sections) {
    if (way !== key) continue;
    const [l, c, r] = [il, ic, ir].map((id) => [mesh.x[id], mesh.y[id]]);
    const toward = (p) => {
      const d = Math.hypot(c[0] - p[0], c[1] - p[1]);
      return [p[0] + ((c[0] - p[0]) * inset) / d, p[1] + ((c[1] - p[1]) * inset) / d];
    };
    lines[0].push(c);
    lines[1].push(toward(l));
    lines[2].push(toward(r));
  }
  return lines;
}

// A plane with a 6 % grade one way and a 2 % fall the other.
const plane = (x, y) => 10 + 0.06 * x + 0.02 * y;

// An independent least-squares solver for a straight way on ground that does
// not vary across it: by symmetry the fitted ribbon is level across, so the
// fit reduces to heights h at its stations (evenly spaced, as the ribbon
// places them), sampled as the ribbon is (every survey step along each
// cell, at the middle of each part), under the change of grade read over
// every chord b from the least chord to the base length, each within the
// fit's limit less its margin (q / 2 times its weights' sizes), at every
// centre s: here every s and b a whole number of half station intervals
// with s ± b on a station (all the corners, and more), the profile going
// on at its last grade past either end. Solved by over-relaxed ADMM (Boyd et al. 2011, §3.4.3, α
// 1.6) until its residuals fall below 1e-10 (not the fit's method).
function referenceProfile(length, profile, { gridM, limit, surveyM }) {
  const base = DEFAULT_LIMITS.grade_change_base_m;
  const spacing = Math.min(gridM, SPAN_M / 4);
  const cells = Math.ceil(length / spacing);
  const d = length / cells;
  const n = cells + 1;
  const nt = Math.ceil(d / surveyM);
  const A = Array.from({ length: n }, () => new Float64Array(n));
  const b = new Float64Array(n);
  const objective = (h) => {
    let sum = 0;
    for (let c = 0; c < cells; c += 1) {
      for (let a = 0; a < nt; a += 1) {
        const t = (a + 0.5) / nt;
        sum += (d / nt) * ((1 - t) * h[c] + t * h[c + 1] - profile((c + t) * d)) ** 2;
      }
    }
    return sum;
  };
  for (let c = 0; c < cells; c += 1) {
    for (let a = 0; a < nt; a += 1) {
      const t = (a + 0.5) / nt;
      const f = [1 - t, t];
      for (let i = 0; i < 2; i += 1) {
        b[c + i] += (d / nt) * f[i] * profile((c + t) * d);
        for (let j = 0; j < 2; j += 1) A[c + i][c + j] += (d / nt) * f[i] * f[j];
      }
    }
  }
  // The height at x as weights on the stations.
  const at = (x) => {
    const i = Math.min(n - 2, Math.max(0, Math.floor(x / d)));
    const t = x / d - i;
    return [[i, 1 - t], [i + 1, t]];
  };
  const rows = [];
  for (let k = 0; k <= 2 * cells; k += 1) {
    for (let j = 2 - (k % 2); j * (d / 2) <= base + 1e-9; j += 2) {
      const [x, chord] = [(k * d) / 2, (j * d) / 2];
      if (chord < DEFAULT_LIMITS.grade_change_least_m - 1e-9) continue;
      const row = new Map();
      for (const [place, w] of [[x + chord, 1], [x, -2], [x - chord, 1]]) for (const [i, c] of at(place)) row.set(i, (row.get(i) ?? 0) + (w * c) / chord);
      // Within the limit less the most heights rounded to q / 2 add to it.
      const terms = [...row].filter(([, c]) => Math.abs(c) > 1e-12);
      rows.push({ terms, bound: limit - (QUANTUM_M / 2) * terms.reduce((sum, [, c]) => sum + Math.abs(c), 0) });
    }
  }
  const value = (row, h) => row.terms.reduce((sum, [i, c]) => sum + c * h[i], 0);
  // The system's half bandwidth.
  const band = Math.max(1, ...rows.map(({ terms }) => Math.max(...terms.map(([i]) => i)) - Math.min(...terms.map(([i]) => i))));
  let rho = 1;
  let L;
  const factor = () => {
    const M = A.map((r) => Float64Array.from(r));
    for (const { terms } of rows) for (const [i, ci] of terms) for (const [j, cj] of terms) M[i][j] += rho * ci * cj;
    L = Array.from({ length: n }, () => new Float64Array(n));
    for (let j = 0; j < n; j += 1) {
      let sum = M[j][j];
      for (let k = Math.max(0, j - band); k < j; k += 1) sum -= L[j][k] ** 2;
      L[j][j] = Math.sqrt(sum);
      for (let i = j + 1; i <= Math.min(n - 1, j + band); i += 1) {
        let v = M[i][j];
        for (let k = Math.max(0, i - band); k < j; k += 1) v -= L[i][k] * L[j][k];
        L[i][j] = v / L[j][j];
      }
    }
  };
  const solve = (rhs) => {
    const y = Float64Array.from(rhs);
    for (let i = 0; i < n; i += 1) {
      for (let k = Math.max(0, i - band); k < i; k += 1) y[i] -= L[i][k] * y[k];
      y[i] /= L[i][i];
    }
    for (let i = n - 1; i >= 0; i -= 1) {
      for (let k = i + 1; k <= Math.min(n - 1, i + band); k += 1) y[i] -= L[k][i] * y[k];
      y[i] /= L[i][i];
    }
    return y;
  };
  factor();
  const z = new Float64Array(rows.length);
  const u = new Float64Array(rows.length);
  let h = solve(b);
  for (let step = 0; step < 200000; step += 1) {
    const rhs = Float64Array.from(b);
    rows.forEach(({ terms }, r) => {
      for (const [i, c] of terms) rhs[i] += rho * c * (z[r] - u[r]);
    });
    h = solve(rhs);
    let [primal, dual] = [0, 0];
    rows.forEach((row, r) => {
      const v = value(row, h);
      const relaxed = 1.6 * v - 0.6 * z[r];
      const next = Math.max(-row.bound, Math.min(row.bound, relaxed + u[r]));
      dual = Math.max(dual, rho * Math.abs(next - z[r]));
      z[r] = next;
      u[r] += relaxed - next;
      primal = Math.max(primal, Math.abs(v - next));
    });
    if (primal < 1e-10 && dual < 1e-10) break;
    // ρ is rebalanced (Boyd et al. 2011, §3.4.1) when the primal and dual
    // residuals drift ten times apart.
    if (step % 50 === 49 && (primal > 10 * dual || dual > 10 * primal)) {
      const scale = primal > dual ? 2 : 0.5;
      rho *= scale;
      for (let r = 0; r < u.length; r += 1) u[r] /= scale;
      factor();
    }
  }
  return { h, d, objective };
}

test("a point added on a host's edge and taken back (Surface.rollback) is forgotten: the point later given its id is not taken for it, inside a run's mark or alone", () => {
  for (const nested of [false, true]) {
    const surface = new Surface();
    const [a, b] = [surface.point([0, 0], null, 0), surface.point([2, 0], null, 0)];
    const outer = nested ? surface.mark() : null;
    const mark = surface.mark();
    const taken = surface.hostPoint([1, 0], [a, b], [0.5, 0.5], 1);
    surface.rollback(mark);
    // The id comes back for a point of the run's own at the same place.
    const free = surface.point([1, 0], null, 1);
    assert.equal(free, taken);
    const again = surface.hostPoint([1, 0], [a, b], [0.5, 0.5], 1);
    assert.notEqual(again, free);
    assert.deepEqual(surface.def[again], [[a, 0.5], [b, 0.5]]);
    if (outer) surface.keep();
    assert.equal(surface.journal, null);
  }
});

test("1. ground that already passes the check comes back as it is, at every limit and angle", () => {
  const failures = [];
  LIMITS.forEach((limit, li) => {
    const deg = ANGLES[li];
    for (const width of [2, 7]) {
      // An undulation, a crest and a sag that pass as drawn (a curvature k
      // drawn with stations Δ apart reads up to (SPAN + Δ) k), a kink of
      // 0.8 of the limit and a 25 % grade. The bound is what such a strip
      // cannot draw: k Δ² / 8 for curvature k, an eighth of a kink's grade
      // change in a station interval.
      const lambda = 10 + 10 * li;
      const k = (2 * Math.PI) / lambda;
      const amplitude = (0.9 * limit) / ((SPAN_M + 1) * k * k);
      const R = (1.25 * (SPAN_M + 1)) / limit;
      const curve = (s) => (Math.min(15, Math.abs(s - 30)) ** 2) / (2 * R) + (Math.max(0, Math.abs(s - 30) - 15) * 15) / R;
      const grounds = {
        undulation: [(s) => amplitude * Math.sin(k * s), (amplitude * k * k) / 8],
        crest: [(s) => -curve(s), 1 / R / 8],
        "crest of 100 m": [(s) => -((Math.min(15, Math.abs(s - 30)) ** 2) / 200) - (Math.max(0, Math.abs(s - 30) - 15) * 15) / 100, 1 / 100 / 8],
        sag: [curve, 1 / R / 8],
        kink: [(s) => 0.8 * limit * Math.max(0, s - 30.3), (0.8 * limit) / 8],
        steep: [(s) => 0.25 * s, 0],
      };
      for (const [label, [profile, drawn]] of Object.entries(grounds)) {
        const w = straight("w1", width, deg);
        const ground = (x, y) => 5 + profile(w.frame(x, y)[0]) + 0.03 * w.frame(x, y)[1];
        const fit = fitWays([w.way], ground, withLimit(limit));
        const moved = largestDeparture(fit, w, ground);
        if (!(moved <= drawn + 1e-4)) failures.push(`${label}, ${width} m at ${deg}°, limit ${limit}: moved ${moved.toFixed(4)} m (bound ${(drawn + 1e-4).toFixed(4)})`);
      }
    }
  });
  assert.deepEqual(failures, []);
});

test("1. ground over the limit moves by the least possible amount: kinks of 8–40 %, crests and sags of radius 20–100 m and undulations, at every limit, grid and angle", () => {
  const cases = [];
  for (const G of [0.08, 0.12, 0.2, 0.25, 0.3, 0.4]) {
    const below = LIMITS.filter((limit) => limit < G);
    for (const limit of new Set([below[0], below.at(-1)])) cases.push({ label: `kink ${G}`, limit, profile: (s) => G * Math.max(0, s - 40) });
  }
  // (A crest of 100 m reads 0.04 and passes at every limit here.)
  [20, 30, 50].forEach((R, k) => {
    const limit = LIMITS.filter((value) => value < SPAN_M / R)[k % 2];
    const shape = (s) => (Math.min(12, Math.abs(s - 40)) ** 2) / (2 * R) + (Math.max(0, Math.abs(s - 40) - 12) * 12) / R;
    cases.push({ label: `sag R ${R}`, limit, profile: shape });
    cases.push({ label: `crest R ${R}`, limit, profile: (s) => -shape(s) });
  });
  for (const [lambda, limit] of [[12, 0.05], [20, 0.2]]) {
    const k = (2 * Math.PI) / lambda;
    const amplitude = (1.5 * limit) / (SPAN_M * k * k);
    cases.push({ label: `undulation λ ${lambda}`, limit, profile: (s) => amplitude * Math.sin(k * s) });
  }
  const failures = [];
  // A kink, a sag, a crest and an undulation under npm test.
  sweep(cases.map((item, index) => ({ ...item, index })), [0, 13, 16, 18]).forEach(({ label, limit, profile, index }) => {
    const gridM = GRIDS[index % 3];
    const deg = ANGLES[index % ANGLES.length];
    const length = 80;
    const w = straight("w1", 4, deg, { length });
    const ground = (x, y) => 5 + profile(w.frame(x, y)[0]);
    const fit = fitWays([w.way], ground, withLimit(limit, { gridM }));
    const reference = referenceProfile(length, profile, { gridM, limit, surveyM: SURVEY.surveyM });
    const fitted = Array.from(reference.h, (_, i) => fit.heightAt("w1", w.at(Math.min(length - 1e-9, i * reference.d), 0)) - 5);
    const differs = Math.max(...fitted.map((h, i) => Math.abs(h - reference.h[i])));
    const move = Math.max(...fitted.map((h, i) => Math.abs(h - profile(i * reference.d))));
    // Heights within MOVE_M (root mean square) of the reference's: squares
    // within 2 √(least · length) MOVE_M + length MOVE_M² of the least.
    const [own, least] = [reference.objective(fitted), reference.objective(reference.h)];
    const change = Math.max(...[-1.999, 0, 1.999].map((d) => changeAlong((p) => fit.heightAt("w1", p), [w.at(1e-9, d), w.at(length - 1e-9, d)])));
    if (!(differs <= 0.001 + 0.001 * move && own <= least + 2 * Math.sqrt(least * length) * MOVE_M + length * MOVE_M ** 2 && change <= limit)) {
      failures.push(`${label}, limit ${limit}, grid ${gridM}, ${deg}°: ${differs.toFixed(4)} m from the least move, squares ${own.toExponential(6)} against ${least.toExponential(6)}, change of grade ${change.toFixed(3)}`);
    }
  });
  assert.deepEqual(failures, []);
});

test("1. a steep side street meeting a level one takes the whole change of grade itself: the level street does not move, and the side street passes", () => {
  const failures = [];
  for (const [G, limit] of sweep([[0.08, 0.1], [0.12, 0.15], [0.25, 0.1], [0.25, 0.05], [0.4, 0.2]], [2, 4])) {
    for (const deg of sweep([90, 52, 33], [1])) {
      const a = (deg * Math.PI) / 180;
      const ways = [
        { source_key: "w1", line: [[-40, 0.2], [0.3, 0.2], [40, 0.2]], width_m: 8 },
        { source_key: "w2", line: [[0.3, 0.2], [0.3 + 40 * Math.cos(a), 0.2 + 40 * Math.sin(a)]], width_m: 6 },
      ];
      // Level, then the side street climbing G along itself from the main
      // street's edge.
      const ground = (x, y) => 3 + G * Math.max(0, (y - 4.2) / Math.sin(a));
      const limits = { ...DEFAULT_LIMITS, grade_change: limit };
      const fit = fitWays(ways, ground, { ...SETTINGS, limits });
      let moved = 0;
      for (let x = -38; x <= 38; x += 0.25) for (const y of [-3.79, 0.2, 4.19]) moved = Math.max(moved, Math.abs(fit.heightAt("w1", [x, y]) - 3));
      const result = check(fit, limits);
      if (!(moved <= 0.001 && result.failures.length === 0 && fit.conflicts.length === 0)) failures.push(`side ${G} at ${deg}°, limit ${limit}: main street moved ${moved.toFixed(4)} m; ${result.failures.length} failures`);
    }
  }
  assert.deepEqual(failures, []);
});

test("1. a limit a lower way cannot meet between its hosts' fitted heights is reported, not exceeded silently", () => {
  // A 6 m service road 8 m long between two level streets 1 m apart in
  // height.
  const ways = [
    { source_key: "w1", line: [[-40, 0], [40, 0]], width_m: 10 },
    { source_key: "w2", line: [[-40, 13], [40, 13]], width_m: 10 },
    { source_key: "w3", line: [[0.3, 0], [0.3, 13]], width_m: 6, road_class: "service" },
  ];
  const ground = (x, y) => 3 + Math.min(1, Math.max(0, (y - 5) / 3));
  const fit = fitWays(ways, ground, SETTINGS);
  assert.ok(fit.conflicts.length > 0 && fit.conflicts.every((spot) => spot.source_key === "w3"));
  assert.ok(check(fit).failures.length > 0 && check(fit).failures.every((failure) => failure.source_key === "w3"));
});

test("2. the ribbon is its drawn triangles: every station's points lie straight across it in plan, every travel line runs along the triangles' edges, and it lies within the mapped width and between the end nodes", () => {
  const failures = [];
  const shapes = {
    straight: (deg) => straight("w1", 5, deg).way,
    corners: (deg) => {
      const t = (deg * Math.PI) / 180;
      return { source_key: "w1", line: [[-30.3, 0.4], [0.2, 0.4], [0.2 + 30 * Math.cos(t), 0.4 + 30 * Math.sin(t)], [10.2 + 30 * Math.cos(t), 3.4 + 30 * Math.sin(t)]], width_m: 7 };
    },
    curve: (deg) => {
      const line = [];
      for (let i = 0; i <= 20; i += 1) line.push([12 * Math.cos((i * Math.PI) / 20 + deg / 50), 12 * Math.sin((i * Math.PI) / 20 + deg / 50)]);
      return { source_key: "w1", line, width_m: 3, road_class: "service" };
    },
  };
  const rough = (x, y) => 4 + 0.2 * x - 0.12 * y + 0.4 * Math.sin(x / 5) * Math.cos(y / 7);
  for (const [label, make] of Object.entries(shapes)) {
    for (const deg of [17, 80, 135]) {
      const way = make(deg);
      const fit = fitWays([way], rough, SETTINGS);
      const { mesh, sections } = sectionsOf(fit);
      // The surface is its triangles: at each triangle's middle, the
      // triangle's own height.
      let drawn = 0;
      for (let t = 0; t < mesh.triangles.length; t += 3) {
        const [a, b, c] = [0, 1, 2].map((k) => mesh.triangles[t + k]);
        const p = [(mesh.x[a] + mesh.x[b] + mesh.x[c]) / 3, (mesh.y[a] + mesh.y[b] + mesh.y[c]) / 3];
        drawn = Math.max(drawn, Math.abs(fit.heightAt("w1", p) - (mesh.z[a] + mesh.z[b] + mesh.z[c]) / 3));
      }
      if (!(drawn <= 1e-9)) failures.push(`${label} ${deg}: the surface leaves its triangles by ${drawn}`);
      // Each station's points straight across in plan; each pair of
      // neighbouring stations' points at one offset an edge of a triangle.
      const edges = new Set();
      for (let t = 0; t < mesh.triangles.length; t += 3) for (let e = 0; e < 3; e += 1) edges.add([mesh.triangles[t + e], mesh.triangles[t + ((e + 1) % 3)]].sort((u, v) => u - v).join());
      let bent = 0;
      let off = 0;
      sections.forEach(([, ...ids], k) => {
        const [r, l] = [ids[0], ids.at(-1)];
        const width = Math.hypot(mesh.x[l] - mesh.x[r], mesh.y[l] - mesh.y[r]);
        for (const id of ids) bent = Math.max(bent, Math.abs((mesh.x[l] - mesh.x[r]) * (mesh.y[id] - mesh.y[r]) - (mesh.y[l] - mesh.y[r]) * (mesh.x[id] - mesh.x[r])) / width);
        const next = sections[k + 1];
        if (next) ids.forEach((id, i) => id !== next[i + 1] && !edges.has([id, next[i + 1]].sort((u, v) => u - v).join()) && (off += 1));
      });
      if (!(bent <= 1e-9)) failures.push(`${label} ${deg}: a cross-section bends by ${bent}`);
      if (off) failures.push(`${label} ${deg}: ${off} steps of travel lines are no triangle's edge`);
      const hw = way.width_m / 2;
      const segments = way.line.slice(1).map((b, k) => [way.line[k], b]);
      for (let i = 0; i < mesh.x.length; i += 1) {
        const p = [mesh.x[i], mesh.y[i]];
        const distances = segments.map(([a, b]) => {
          const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
          const t = Math.max(0, Math.min(len, ((p[0] - a[0]) * (b[0] - a[0]) + (p[1] - a[1]) * (b[1] - a[1])) / len));
          return Math.hypot(p[0] - a[0] - ((b[0] - a[0]) * t) / len, p[1] - a[1] - ((b[1] - a[1]) * t) / len);
        });
        const distance = Math.min(...distances);
        const nearest = distances.indexOf(distance);
        const [first, last] = [segments[0], segments.at(-1)];
        const before = nearest > 0 ? 0 : (p[0] - first[0][0]) * (first[1][0] - first[0][0]) + (p[1] - first[0][1]) * (first[1][1] - first[0][1]);
        const after = nearest < segments.length - 1 ? 0 : (p[0] - last[1][0]) * (last[1][0] - last[0][0]) + (p[1] - last[1][1]) * (last[1][1] - last[0][1]);
        if (!(distance <= hw + 1e-9 && before >= -1e-9 && after <= 1e-9)) {
          failures.push(`${label} ${deg}: point ${p.map((v) => v.toFixed(2))} lies ${distance.toFixed(3)} m from the line or past an end`);
          break;
        }
      }
    }
  }
  assert.deepEqual(failures, []);
});

test("2. the fit's time grows in proportion to the way's length, not faster", () => {
  const time = (n) => {
    const line = [];
    for (let i = 0; i <= n; i += 1) line.push([i * 2, 3 * Math.sin(i / 7)]);
    const start = performance.now();
    fitWays([{ source_key: "w1", line, width_m: 5 }], (x) => 0.05 * x, SETTINGS);
    return performance.now() - start;
  };
  time(50);
  const [small, large] = [time(200), time(1600)];
  assert.ok(large / small < 16, `8 × the segments took ${(large / small).toFixed(1)} × the time`);
});

test("3. the check reads each way's own line: on narrow roads round curves of radius 6–20 m it reads what an independent measurement along the centre and both edges reads, and after the fit both are within the limit", () => {
  const failures = [];
  for (const K of [0.3, 0.5]) {
    for (const [R, segment, width] of [[6, 1, 1.5], [6, 2, 1.5], [10, 1, 1], [20, 4, 2]]) {
      const n = Math.round((Math.PI * R) / segment);
      const line = [];
      for (let i = 0; i <= n; i += 1) line.push([R * Math.cos((Math.PI * i) / n) + 0.13, R * Math.sin((Math.PI * i) / n) - 0.29]);
      // A kink of grade K along the arc, the same at every radius.
      const angleS = (x, y) => {
        let a = Math.atan2(y + 0.29, x - 0.13);
        if (a < -Math.PI / 2) a += 2 * Math.PI;
        return a * R;
      };
      const ground = (x, y) => 5 + K * Math.max(0, angleS(x, y) - (Math.PI * R) / 2);
      const fit = fitWays([{ source_key: "w1", line, width_m: width, road_class: "service" }], ground, SETTINGS);
      const measured = Math.max(...sectionLines(fit, "w1").map((path) => changeAlong((p) => fit.heightAt("w1", p), path)));
      const read = check(fit).ways[0].grade_change_along.value;
      if (!(Math.abs(read - measured) <= SAMPLING && measured <= DEFAULT_LIMITS.grade_change)) failures.push(`R ${R}, ${segment} m segments, ${width} m path, kink ${K}: the check reads ${read.toFixed(3)}, measured ${measured.toFixed(3)}`);
    }
  }
  assert.deepEqual(failures, []);
});

// A small network on rough, hilly ground: a street with sharp corners and
// short segments, a closed loop, narrow roads crossing them and one joined to
// another end to end.
const NETWORK = [
  { source_key: "w10", line: [[-60, -20], [-10, -20], [-10, 15], [-30, 35], [-31, 36.5], [10, 40]], width_m: 7 },
  { source_key: "w11", line: [[-40, -45], [-38, 50]], width_m: 2, road_class: "service" },
  { source_key: "w12", line: [[20, 10], [40, 10], [40, 30], [20, 30], [20, 10]], width_m: 4 },
  { source_key: "w13", line: [[-10, 0], [30, 20]], width_m: 1.5, road_class: "service" },
  { source_key: "w14", line: [[30, 20], [45, 40]], width_m: 1.5, road_class: "service" },
];
const rolling = (x, y) => 20 + 0.08 * x + 0.05 * y + 1.5 * Math.sin(x / 13) * Math.cos(y / 11) + 0.02 * Math.sin(x * 2.3 + y * 3.1);

test("3. every point of every way's centre line is drawn or listed with the reason", () => {
  const ways = [...NETWORK, { source_key: "w20", line: [[60, 0], [70, 0], [61, 1]], width_m: 4 }];
  const fit = fitWays(ways, rolling, SETTINGS);
  assert.deepEqual(uncovered(fit, ways), []);
  assert.deepEqual([...new Set(fit.unbuilt.map((way) => `${way.source_key} ${way.reason}`))], ["w20 turns back within its width at its start"]);
  assert.deepEqual(check(fit).failures, []);
  assert.ok(fit.junctions.length >= 3);
});

test("4. a road and a separately mapped narrow road beside it are not tied: the kerb between them, beside each, survives exactly, at every gap, height and angle, and so does the step between dual carriageways", () => {
  const failures = [];
  for (const deg of sweep(ANGLES, [2])) {
    // (A kerb on a road's mapped edge is read by its edge's travel line, and
    // followed: docs/GRADING.md, What following the survey gives up.)
    for (const gap of sweep([0.1, 0.25, 0.5], [0, 1])) {
      for (const kerb of sweep([0.1, 0.15, 0.2], [1])) {
        const c = Math.cos((deg * Math.PI) / 180);
        const s = Math.sin((deg * Math.PI) / 180);
        const turn = (x, y) => [x * c - y * s, x * s + y * c];
        const back = (x, y) => [x * c + y * s, -x * s + y * c];
        for (const [label, other, cls] of [["service road", 2, "service"], ["dual carriageway", 7, "residential"]]) {
          const offset = 3.5 + gap + other / 2;
          const ways = [
            { source_key: "w1", line: [turn(-40, 0), turn(40, 0)], width_m: 7 },
            { source_key: "w2", line: [turn(-30, offset), turn(30, offset)], width_m: other, road_class: cls },
          ];
          const ground = (x, y) => {
            const [u, v] = back(x, y);
            return 10 + 0.04 * u + (v > 3.5 + gap / 2 ? kerb : 0);
          };
          const fit = fitWays(ways, ground, SETTINGS);
          let worst = 0;
          for (let u = -25; u <= 25; u += 0.5) {
            for (let v = -3.49; v <= 3.49; v += 0.249) worst = Math.max(worst, Math.abs(fit.heightAt("w1", turn(u, v)) - ground(...turn(u, v))));
            for (let v = offset - other / 2 + 0.01; v <= offset + other / 2 - 0.01; v += 0.249) worst = Math.max(worst, Math.abs(fit.heightAt("w2", turn(u, v)) - ground(...turn(u, v))));
          }
          if (!(worst <= 0.001 && fit.junctions.length === 0)) failures.push(`${label} ${deg}°, gap ${gap}, kerb ${kerb}: moved ${worst.toFixed(4)} m, ${fit.junctions.length} junctions`);
        }
      }
    }
  }
  assert.deepEqual(failures, []);
});

test("4. ways that share ground: where a way runs onto a higher one it stops at that way's edge, the ground is drawn once, and the place's surface has no seam", () => {
  const hillside = (x, y) => 3 + 0.25 * Math.max(0, y) + 0.04 * Math.sin(x / 7);
  const cases = {};
  for (const deg of [33, 63, 90]) {
    const a = (deg * Math.PI) / 180;
    cases[`T at ${deg}°`] = [
      { source_key: "w1", line: [[-40, 0.2], [0.3, 0.2], [40, 0.2]], width_m: 8 },
      { source_key: "w2", line: [[0.3, 0.2], [0.3 + 40 * Math.cos(a), 40 * Math.sin(a)]], width_m: 6 },
    ];
    cases[`X at ${deg}°`] = [
      { source_key: "w1", line: [[-40, -0.4], [40, -0.4]], width_m: 8 },
      { source_key: "w2", line: [[-20 * Math.cos(a), -20 * Math.sin(a)], [30 * Math.cos(a), 30 * Math.sin(a)]], width_m: 6 },
    ];
  }
  cases["a 1.5 m service road leaving a street at 27°"] = [
    { source_key: "w1", line: [[-10, -30], [-10, 30]], width_m: 7 },
    { source_key: "w2", line: [[-10, 0], [30, 20]], width_m: 1.5, road_class: "service" },
  ];
  cases["a 1.5 m service road crossing at 17°"] = [
    { source_key: "w1", line: [[-40, -0.4], [40, -0.4]], width_m: 8 },
    { source_key: "w2", line: [[-30, -9.5], [30, 8.8]], width_m: 1.5, road_class: "service" },
  ];
  cases["a service road along a street for 30 m"] = [
    { source_key: "w1", line: [[-40, 0.1], [40, 0.1]], width_m: 8 },
    { source_key: "w2", line: [[-15, 3.4], [15, 3.4], [25, 12]], width_m: 2, road_class: "service" },
  ];
  const failures = [];
  for (const [label, ways] of Object.entries(cases).flatMap(([name, list]) => [[`${name} on a hillside`, list, hillside], [`${name} on rolling ground`, list, rolling]]).map(([name, list, ground]) => [name, { list, ground }])) {
    const fit = fitWays(ways.list, ways.ground, SETTINGS);
    // Nowhere drawn twice.
    let twice = 0;
    for (let x = -20; x <= 30; x += 0.37) for (let y = -10; y <= 20; y += 0.41) if (fit.heightAt("w1", [x, y]) != null && fit.heightAt("w2", [x, y]) != null) twice += 1;
    // Walking the place's surface every centimetre: no step (way-helpers,
    // walk).
    let step = 0;
    for (let y = -10; y <= 20; y += 0.5) step = Math.max(step, walk(fit, [-20, y], [30, y]).step);
    if (!(twice === 0 && step <= 0.001 && fit.junctions.length >= 1)) failures.push(`${label}: ${twice} points drawn twice, a step of ${step.toFixed(4)} m, ${fit.junctions.length} junctions`);
  }
  assert.deepEqual(failures, []);
});

test("4. two ribbons that overlap at different heights without sharing ground are reported, not averaged", () => {
  // A service road overlapping a road's edge by 0.3 m, a 15 cm kerb in the
  // overlap: each follows the kerb as its travel lines read it, so the two
  // surfaces part there.
  const ways = [
    { source_key: "w1", line: [[-40, 0], [40, 0]], width_m: 7 },
    { source_key: "w2", line: [[-30, 4.2], [30, 4.2]], width_m: 2, road_class: "service" },
  ];
  const ground = (x, y) => 10 + 0.04 * x + (y > 3.35 ? 0.15 : 0);
  const fit = fitWays(ways, ground, SETTINGS);
  assert.equal(fit.junctions.length, 0);
  let apart = 0;
  for (let x = -25; x <= 25; x += 0.25) for (let y = 3.2 + 1e-6; y < 3.5; y += 0.01) apart = Math.max(apart, Math.abs(fit.heightAt("w1", [x, y]) - fit.heightAt("w2", [x, y])));
  const overlaps = check(fit).failures.filter((failure) => failure.measure === "overlap");
  assert.equal(overlaps.length, 1);
  assert.ok(Math.abs(overlaps[0].value) > 2 * SURVEY.noiseM && Math.abs(overlaps[0].value) <= apart + 1e-9, `difference ${overlaps[0].value}, apart by up to ${apart}`);
  assert.ok(Math.abs(fit.heightAt("w1", [0, 0]) - ground(0, 0)) <= 0.001);
  assert.ok(Math.abs(fit.heightAt("w2", [0, 4.2]) - ground(0, 4.2)) <= 0.001);
  assert.deepEqual(check(fit).failures.map((failure) => failure.measure), ["overlap"]);
});

test("5. the ground is sampled inside each way: no sample lies beyond its mapped width (its edges' travel lines read the ground on it) or past its end nodes, and a wall, a kerb or a bank there does not move it and reports nothing", () => {
  const failures = [];
  for (const way of [straight("w1", 1, 17).way, straight("w1", 7, 80).way, NETWORK[0], NETWORK[2]]) {
    const outside = [];
    const segments = way.line.slice(1).map((b, k) => [way.line[k], b]);
    const record = (x, y) => {
      const distances = segments.map(([a, b]) => {
        const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
        const t = ((x - a[0]) * (b[0] - a[0]) + (y - a[1]) * (b[1] - a[1])) / len;
        const clamped = Math.max(0, Math.min(len, t));
        return { d: Math.hypot(x - a[0] - ((b[0] - a[0]) * clamped) / len, y - a[1] - ((b[1] - a[1]) * clamped) / len), t, len };
      });
      const best = distances.reduce((m, e) => (e.d < m.d ? e : m));
      const closed = way.line[0][0] === way.line.at(-1)[0] && way.line[0][1] === way.line.at(-1)[1];
      const past = !closed && ((distances[0] === best && best.t < 0) || (distances.at(-1) === best && best.t > best.len));
      if (!(best.d <= way.width_m / 2 + 1e-9) || past) outside.push([x, y]);
      return plane(x, y);
    };
    fitWays([way], record, SETTINGS);
    if (outside.length) failures.push(`${way.source_key}: ${outside.length} samples outside, e.g. ${outside[0].map((v) => v.toFixed(3))}`);
  }
  for (const width of [1, 2, 7]) {
    for (const deg of ANGLES) {
      const w = straight("w1", width, deg);
      // A wall 0.2 m past the end node, and banks rising one in one from the
      // end and from each edge (a bank's near foot is within the band of
      // the way, so only where the samples lie keeps it out).
      const walls = {
        "a 3 m wall a centimetre beyond the left edge": (s, d) => (d > width / 2 + 0.01 ? 3 : 0),
        "a 15 cm kerb a centimetre beyond the right edge": (s, d) => (-d > width / 2 + 0.01 ? 0.15 : 0),
        "a wall past the end": (s) => (s > w.length + 0.2 ? 3 : 0),
        "a bank past the end": (s) => Math.max(0, s - w.length),
        "a bank beyond the left edge": (s, d) => Math.max(0, d - width / 2),
        "a bank beyond the right edge": (s, d) => Math.max(0, -d - width / 2),
      };
      for (const [label, wall] of Object.entries(walls)) {
        const ground = (x, y) => plane(x, y) + wall(...w.frame(x, y));
        const fit = fitWays([w.way], ground, SETTINGS);
        const moved = largestDeparture(fit, w, plane);
        if (!(moved <= 0.001 && fit.spots.length === 0)) failures.push(`${width} m at ${deg}°, ${label}: moved ${moved.toFixed(4)} m, ${fit.spots.length} spots`);
      }
    }
  }
  assert.deepEqual(failures, []);
});

// The heights h (data d, weights w) nearest in least squares under |h_{k+1}
// − h_k| ≤ c, found by enumerating every pattern of limits held (each
// free, held up or held down) and keeping the least of the feasible
// equality-constrained minimisers: an exact solve independent of the fit's.
function heldAcross(d, w, c) {
  const n = d.length;
  let best = null;
  for (let pattern = 0; pattern < 3 ** (n - 1); pattern += 1) {
    // Points held together form groups; each group's heights are its first
    // plus the held steps; its first is the weighted mean that fits best.
    const step = [];
    for (let k = 0, p = pattern; k < n - 1; k += 1, p = Math.floor(p / 3)) step.push([null, c, -c][p % 3]);
    const h = new Array(n);
    for (let k = 0; k < n;) {
      let j = k;
      const offset = [0];
      while (j < n - 1 && step[j] !== null) offset.push(offset.at(-1) + step[j++]);
      const weight = offset.reduce((sum, _, i) => sum + w[k + i], 0);
      const base = offset.reduce((sum, o, i) => sum + w[k + i] * (d[k + i] - o), 0) / weight;
      offset.forEach((o, i) => (h[k + i] = base + o));
      k = j + 1;
    }
    if (!h.every((v, k) => k === 0 || Math.abs(v - h[k - 1]) <= c + 1e-12)) continue;
    const cost = h.reduce((sum, v, k) => sum + w[k] * (v - d[k]) ** 2, 0);
    if (!best || cost < best.cost) best = { h, cost };
  }
  return best.h;
}

test("6. a wall 0.3 m inside a 7 m road's width is followed as far as the cross-fall lets the road: its surface is the least squares of each cross-section's travel lines under the cross-fall, never below the road's own ground nor above the wall, and the move is reported", () => {
  const failures = [];
  const [width, inside, wall] = [7, 0.3, 3];
  for (const [deg, gridM] of [[17, 1], [52, 0.5]]) {
    const w = straight("w1", width, deg);
    const road = (x, y) => 5 + 0.02 * w.frame(x, y)[0];
    const ground = (x, y) => road(x, y) + (w.frame(x, y)[1] > width / 2 - inside ? wall : 0);
    const fit = fitWays([w.way], ground, { ...SETTINGS, gridM });
    // The travel lines (right edge to left), the ground under each (the
    // left edge lies on the wall), and the share of the width each stands
    // for; the cross-fall less its margin between neighbours a quarter of
    // the width apart.
    const lane = width / 4;
    const held = heldAcross([0, 0, 0, 0, wall], [1 / 8, 1 / 4, 1 / 4, 1 / 4, 1 / 8], DEFAULT_LIMITS.crossfall * lane - QUANTUM_M);
    let [off, low, high] = [0, 0, 0];
    for (let s = 2; s <= w.length - 2; s += 0.5) {
      [-2, -1, 0, 1, 2].forEach((k, i) => {
        const p = w.at(s, k * lane - Math.sign(k) * 1e-6);
        off = Math.max(off, Math.abs(fit.heightAt("w1", p) - road(...p) - held[i]));
      });
      for (let d = -width / 2 + 1e-6; d < width / 2; d += 0.05) {
        const h = fit.heightAt("w1", w.at(s, d)) - road(...w.at(s, d));
        [low, high] = [Math.min(low, h), Math.max(high, h)];
      }
    }
    const spot = fit.spots.find((s) => s.limit === "crossfall");
    const label = `${deg}°, grid ${gridM}`;
    if (!(off <= 0.001)) failures.push(`${label}: ${off.toFixed(4)} m from the least squares under the cross-fall (${held.map((v) => v.toFixed(3)).join(", ")})`);
    if (!(low >= -0.001 && high <= wall + 0.001)) failures.push(`${label}: the surface runs from ${low.toFixed(3)} to ${high.toFixed(3)} m about the road's ground`);
    const most = Math.max(...held.map((h, i) => Math.abs(h - (i === 4 ? wall : 0))));
    if (!spot || !(Math.abs(Math.abs(spot.move_m) - most) <= 0.001)) failures.push(`${label}: spots ${JSON.stringify(fit.spots.slice(0, 2))}, the largest move ${most.toFixed(3)} m`);
    if (check(fit).failures.length) failures.push(`${label}: fails the check`);
  }
  assert.deepEqual(failures, []);
});

test("6. a crowned road (2 % each way from its centre, 6–12 m wide) comes back as it is, with nothing reported", () => {
  const failures = [];
  for (const width of [6, 8, 10, 12]) {
    for (const deg of [17, 80]) {
      const w = straight("w1", width, deg);
      const ground = (x, y) => 5 + 0.03 * w.frame(x, y)[0] - 0.02 * Math.abs(w.frame(x, y)[1]);
      const fit = fitWays([w.way], ground, SETTINGS);
      const moved = largestDeparture(fit, w, ground);
      if (!(moved <= 1e-4 && fit.spots.length === 0)) failures.push(`${width} m at ${deg}°: moved ${moved.toFixed(4)} m, ${fit.spots.length} spots`);
    }
  }
  assert.deepEqual(failures, []);
});

test("7. survey noise is followed, not reported: the strip is the noisy ground's own least-squares fit (an independent solver's, within a tenth of the noise: measured 0.043 ×), within 1.05 × the noise of the true surface, and nothing is reported", () => {
  const failures = [];
  const length = 60;
  for (const noise of [0.005, 0.01, 0.02, 0.04]) {
    for (const [deg, pattern] of [[17, (s) => Math.sin(s * 3.7) * Math.cos(s * 1.1)], [52, (s) => Math.sin(s * 7.1)]]) {
      const w = straight("w1", 3, deg, { length });
      // A 6 % grade along with noise on it, and a 2 % fall across.
      const profile = (s) => 0.06 * s + noise * pattern(s);
      const ground = (x, y) => 10 + profile(w.frame(x, y)[0]) + 0.02 * w.frame(x, y)[1];
      const fit = fitWays([w.way], ground, { ...SETTINGS, noiseM: noise });
      // The fit of the noisy ground as it is, limits and all: a survey
      // smoothed before the fit reads it moves the strip off this by a
      // third of the noise or more.
      const reference = referenceProfile(length, profile, { gridM: SETTINGS.gridM, limit: DEFAULT_LIMITS.grade_change, surveyM: SURVEY.surveyM });
      const differs = Math.max(...Array.from(reference.h, (h, i) => Math.abs(fit.heightAt("w1", w.at(Math.min(length - 1e-9, i * reference.d), 0)) - 10 - h)));
      const moved = largestDeparture(fit, w, (x, y) => 10 + 0.06 * w.frame(x, y)[0] + 0.02 * w.frame(x, y)[1]);
      if (!(differs <= 0.1 * noise && moved <= 1.05 * noise && fit.spots.length === 0)) failures.push(`noise ${noise} at ${deg}°: ${(differs / noise).toFixed(3)} × the noise from the noisy ground's fit, ${(moved / noise).toFixed(3)} × the noise from the true surface, ${fit.spots.length} spots`);
    }
  }
  assert.deepEqual(failures, []);
});

test("results are identical whatever order the ways come in", () => {
  // Two narrow roads of w13's class crossing it.
  const ways = [...NETWORK, { source_key: "w15", line: [[0, -10], [12, 25]], width_m: 1.5, road_class: "service" }, { source_key: "w9", line: [[20, -5], [5, 20]], width_m: 1.5, road_class: "service" }];
  const first = fitWays(ways, rolling, SETTINGS);
  const shuffled = fitWays([ways[2], ways[6], ways[4], ways[0], ways[5], ways[3], ways[1]], rolling, SETTINGS);
  for (let x = -60; x <= 50; x += 0.73) {
    for (let y = -50; y <= 50; y += 0.81) assert.equal(shuffled.surfaceAt([x, y]), first.surfaceAt([x, y]));
  }
  assert.deepEqual(shuffled.stats, first.stats);
});

test("a way steeper across than the cross-fall is tilted no more than it, and the move is reported", () => {
  const w = straight("w1", 2, 27, { cls: "service" });
  const fit = fitWays([w.way], (x, y) => 0.5 * w.frame(x, y)[1], SETTINGS);
  const result = check(fit);
  assert.deepEqual(result.failures, []);
  assert.ok(result.ways[0].crossfall.value <= DEFAULT_LIMITS.crossfall + 0.0005);
  assert.ok(fit.spots.some((spot) => spot.limit === "crossfall"));
});

test("bridges and tunnels are not graded: they are skipped and listed", () => {
  const line = [[0, 0], [10, 0]];
  const features = [
    { source_key: "w1", tags: { highway: "residential" }, line },
    { source_key: "w2", tags: { highway: "residential", bridge: "yes" }, line },
    { source_key: "w3", tags: { highway: "service", tunnel: "yes" }, line },
    { source_key: "w4", tags: { highway: "service", layer: "-1" }, line },
    { source_key: "w5", tags: { highway: "service", service: "driveway" }, line },
  ];
  const { ways, skipped } = pavementWays(features);
  assert.deepEqual(ways.map((way) => [way.source_key, way.road_class]), [["w1", "residential"], ["w4", "service"], ["w5", "service:driveway"]]);
  assert.deepEqual(skipped, [{ source_key: "w2", reason: "bridge" }, { source_key: "w3", reason: "tunnel" }]);
});

// ---------------------------------------------------------------------------
// Narrow roads, short ways, ways not graded, and a steep city's corners.

test("a way shorter than the minimum step is listed as unbuilt with the reason, and the build goes on", () => {
  const failures = [];
  for (const [length, gridM] of [[0.2, 1], [0.4, 1], [0.49, 1], [0.2, 0.5], [0.001, 2]]) {
    const w = straight("w1", 4, 23, { length });
    const other = straight("w2", 6, 0, { centre: [50, 50] });
    let fit;
    try {
      fit = fitWays([w.way, other.way], plane, { ...SETTINGS, gridM });
    } catch (error) {
      failures.push(`${length} m at grid ${gridM}: the build stopped: ${error.message}`);
      continue;
    }
    const listed = fit.unbuilt.filter((u) => u.source_key === "w1");
    if (listed.length !== 1 || !(listed[0].from_m <= 0 && listed[0].to_m >= length - 1e-9) || !listed[0].reason) failures.push(`${length} m at grid ${gridM}: unbuilt ${JSON.stringify(fit.unbuilt)}`);
    if (check(fit).failures.length) failures.push(`${length} m at grid ${gridM}: the check fails`);
  }
  assert.deepEqual(failures, []);
});

test("a sidewalk, a crossing and a cycleway beside a road are not graded: nothing is drawn for them, and no ground beyond the road's mapped width is read", () => {
  const line = (v) => [[-40.3, v], [40.3, v]];
  const features = [
    { source_key: "w1", tags: { highway: "residential", width: "6" }, line: line(0.2) },
    { source_key: "w2", tags: { highway: "footway", footway: "sidewalk" }, line: line(4.4) },
    { source_key: "w3", tags: { highway: "footway", footway: "sidewalk" }, line: line(-4) },
    { source_key: "w4", tags: { highway: "footway", footway: "crossing" }, line: [[5.1, -4], [5.1, 4.4]] },
    { source_key: "w5", tags: { highway: "cycleway" }, line: line(7) },
    { source_key: "w6", tags: { highway: "pedestrian" }, line: line(10) },
  ];
  const { ways } = pavementWays(features);
  assert.deepEqual(ways.map((w) => w.source_key), ["w1"]);
  const read = [];
  const kerb = (x, y) => 10 + 0.02 * x + (Math.abs(y - 0.2) > 3 ? 0.15 : 0);
  const fit = fitClassed(ways, (x, y) => {
    read.push([x, y]);
    return kerb(x, y);
  }, SETTINGS);
  assert.deepEqual(read.filter(([x, y]) => Math.abs(y - 0.2) > 3 + 1e-9 || Math.abs(x) > 40.3 + 1e-9), []);
  assert.deepEqual([...new Set(fit.mesh().triangleWay)], ["w1"]);
  for (const p of [[0, 4.4], [5.1, -4], [0, 7], [0, 10]]) assert.equal(fit.surfaceAt(p), null);
});

test("a steep street of 20–30 % meeting a level one: the level street does not move, the steep one is regraded over the length its limit needs and the move reported as a spot, and it passes", () => {
  const failures = [];
  for (const grade of sweep([0.2, 0.25, 0.3], [1])) {
    for (const gridM of GRIDS) {
      const ground = (x, y) => 10 + grade * Math.max(0, y - 4.2);
      const ways = [
        { source_key: "w1", line: [[-40, 0.2], [0.3, 0.2], [40, 0.2]], width_m: 8 },
        { source_key: "w2", line: [[0.3, 0.2], [0.3, 60]], width_m: 6 },
      ];
      const fit = fitWays(ways, ground, { ...SETTINGS, gridM });
      const alone = fitWays([ways[0]], ground, { ...SETTINGS, gridM });
      const label = `${grade * 100} %, grid ${gridM}`;
      // Its points bit for bit (unchanged), its surface to 1e-9 m where its
      // triangles are split at the steep street's edge.
      failures.push(...unchanged(fit, alone, ["w1"], Array.from({ length: 113 }, (_, i) => [-3.6, 0.2, 3.9].map((y) => [-39 + 0.7 * i, y])).flat()).map((fault) => `${label}: ${fault}`));
      if (check(fit).failures.length || fit.conflicts.length) failures.push(`${label}: fails the check`);
      // The changes of grade, at most the limit within any span, add up to
      // the grade: they spread over more than (⌈grade / limit⌉ − 1) spans.
      const least = (Math.ceil(grade / DEFAULT_LIMITS.grade_change - 1e-9) - 1) * SPAN_M;
      if (!fit.spots.some((s) => s.source_key === "w2" && s.limit === "grade_change")) failures.push(`${label}: no spot reported`);
      let [first, last] = [null, null];
      for (let y = 4.25; y < 59; y += 0.05) {
        const h = fit.heightAt("w2", [0.3, y]);
        if (h != null && Math.abs(h - ground(0.3, y)) > 2 * SURVEY.noiseM) [first, last] = [first ?? y, y];
      }
      if (first == null || !(last - first >= least / 2)) failures.push(`${label}: regraded from ${first} to ${last}, the limit needs more than ${least} m of changes`);
    }
  }
  assert.deepEqual(failures, []);
});

test("a steep street meeting a level one held as fitted moves by the least amount the limit allows: B Σ_k max(0, Δg − k λ), for grades of 10–31 % and limits of 0.05–0.25, wherever the level street's edge falls among the stations", () => {
  const failures = [];
  const base = DEFAULT_LIMITS.grade_change_base_m;
  for (const [grade, limit] of sweep([[0.1, 0.05], [0.2, 0.1], [0.25, 0.1], [0.31, 0.1], [0.31, 0.15], [0.25, 0.2], [0.31, 0.25]], [0, 3, 6])) {
    for (const shift of sweep([0, 0.3, 0.55], [0, 2])) {
      // The level street's edge at y = 4.2 + shift; the side street's
      // stations a metre apart from y = 0.2.
      const edge = 4.2 + shift;
      const ground = (x, y) => 10 + grade * Math.max(0, y - edge);
      const ways = [
        { source_key: "w1", line: [[-40, 0.2 + shift], [0.3, 0.2 + shift], [40, 0.2 + shift]], width_m: 8 },
        { source_key: "w2", line: [[0.3, 0.2 + shift], [0.3, 60]], width_m: 6 },
      ];
      const fit = fitWays(ways, ground, { ...SETTINGS, limits: { ...DEFAULT_LIMITS, grade_change: limit } });
      let move = 0;
      for (let y = edge; y < 59; y += 0.05) move = Math.max(move, Math.abs(fit.heightAt("w2", [0.3, y]) - ground(0.3, y)));
      let least = 0;
      for (let k = 1; k * limit < grade; k += 1) least += base * (grade - k * limit);
      // Least squares need not hold the bound to the last station interval
      // Δ (1 m): it may keep one grade a limit less over one interval more.
      const label = `${grade * 100} % at limit ${limit}, the edge ${shift} m past a station`;
      if (!(move >= least - 0.001 && move <= least + limit * 1 + 0.001)) failures.push(`${label}: moved ${move.toFixed(3)} m, the least ${least.toFixed(3)} m`);
      if (check(fit, { ...DEFAULT_LIMITS, grade_change: limit }).failures.length) failures.push(`${label}: fails the check`);
    }
  }
  assert.deepEqual(failures, []);
});

// A cross-section fitted at its tilt target reads within the crossfall
// limit as shipped, whatever the rounding of its ends' heights (each
// within q / 2) and plan positions (q / 2 on each axis) does, and the
// target leaves no more room than that (way-solve.mjs, tiltTarget). With
// the heights' rounding alone (the limit less q / w) a section shortened
// by the plan's rounding read over the limit, and its stretch was left on
// the survey (a trial place, 2026-11-13).
test("the crossfall target covers the shipped rounding of the section's heights and plan positions, and no more", () => {
  const q = QUANTUM_M;
  const limit = DEFAULT_LIMITS.crossfall;
  let worst = 0;
  for (const width of [1.5, 4, 6.3, 12]) {
    const target = tiltTarget(limit, width);
    for (const angle of [0, 0.3, Math.PI / 4, 1.1]) {
      const [ux, uy] = [Math.cos(angle), Math.sin(angle)];
      // The ends rounded each way on each axis and in height, the worst of all.
      for (const [ax, ay, bx, by, az, bz] of [[1, 1, -1, -1, -1, 1], [-1, -1, 1, 1, -1, 1], [1, -1, -1, 1, -1, 1], [-1, 1, 1, -1, -1, 1]]) {
        const a = [(ax * q) / 2, (ay * q) / 2, (az * q) / 2];
        const b = [width * ux + (bx * q) / 2, width * uy + (by * q) / 2, target * width + (bz * q) / 2];
        worst = Math.max(worst, (b[2] - a[2]) / Math.hypot(b[0] - a[0], b[1] - a[1]));
      }
    }
    // The heights' rounding alone is not enough.
    const short = limit - q / width;
    assert.ok((short * width + q) / (width - Math.SQRT2 * q) > limit, `${width}`);
  }
  assert.ok(worst <= limit + 1e-12 && worst > limit - 1e-6, `${worst}`);
  // The solver holds each cross-section part to that target: on ground
  // tilted 0.6 across, every part of a fitted road's sections tilts exactly
  // the target for its own plan width (with the heights' rounding alone,
  // limit − q / width, it tilted more).
  for (const width of [3, 4, 6, 9]) {
    const mesh = fitClassed([{ source_key: "w1", line: [[0, 0.3], [60, 0.3]], width_m: width, road_class: "residential" }], (x, y) => 10 + 0.6 * y + 0.01 * x, { gridM: 1, limits: DEFAULT_LIMITS, surveyM: 1, noiseM: 0.02 }).mesh();
    assert.ok(mesh.sections.length > 20, `${mesh.sections.length} sections`);
    for (const { ids: [a, b] } of mesh.sections) {
      const across = Math.hypot(mesh.x[a] - mesh.x[b], mesh.y[a] - mesh.y[b]);
      const tilt = Math.abs(mesh.z[a] - mesh.z[b]) / across;
      assert.ok(Math.abs(tilt - tiltTarget(limit, across)) < 1e-9, `width ${width}: a part ${across} m wide tilts ${tilt}, its target ${tiltTarget(limit, across)}`);
    }
  }
});

// A way running on past the survey's edge (a place's outline crosses it and
// the survey ends past it): where no survey is read the fit reads nothing.
// Read as 0 m (a null taken for a number), the fit dropped the road to sea
// level past the edge and the move limit failed the build on the step down
// (a real place, 2026-12-03: 3.8 m at the survey's edge, 87 m outside the
// place). Its points there are read by no sample: the stretch is left out
// and listed, as any ground the fit cannot read.
test("where the survey reads nothing the fit reads nothing: the stretch past the survey's edge is left out and listed, not drawn to 0 m", () => {
  const edge = 40;
  const ground = (x) => (x <= edge ? 10 + 0.02 * x : null);
  const fit = fitWays([{ source_key: "w1", line: [[0, 0], [70, 0]], width_m: 6 }], (x) => ground(x), { gridM: 1, limits: DEFAULT_LIMITS, ...SURVEY });
  for (let x = 0; x <= edge - 5; x += 1) assert.ok(Math.abs(fit.heightAt("w1", [x, 0]) - ground(x)) < 0.01, `${x}: ${fit.heightAt("w1", [x, 0])}`);
  for (let x = edge + 2; x <= 70; x += 1) assert.equal(fit.heightAt("w1", [x, 0]), null, `${x} m: drawn where no survey is read`);
  // Listed, cell by cell as the fit takes them back, from the edge to the way's end.
  const listed = fit.unbuilt.filter((u) => u.source_key === "w1").sort((a, b) => a.from_m - b.from_m);
  assert.ok(listed.length > 0 && listed.every((u) => u.reason === "a point of its ground lies where no survey is read"), JSON.stringify(listed));
  assert.ok(listed[0].from_m <= edge + 2 && listed.at(-1).to_m >= 70 - 1e-9, JSON.stringify(listed));
  listed.slice(1).forEach((u, k) => assert.ok(u.from_m <= listed[k].to_m + 1e-9, `a gap in what is listed at ${listed[k].to_m} m`));
});

test("a tight reverse turn across the start of a loop records the wrapped vertex", () => {
  const line = [[0, 0], [8, 0], [8, 8], [-8, 8], [-8, -1], [0, -1], [0, 0]];
  const fit = fitWays([{ source_key: "w1", line, width_m: 4 }], () => 0, SETTINGS);
  const gap = fit.unbuilt.find((entry) => entry.reason === "turns both ways within its width");
  assert.deepEqual(gap.at, [0, -1]);
});
