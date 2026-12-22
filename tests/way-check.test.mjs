// The check reads the drawn road, not its triangulation or its stations
// (docs/GRADING.md, The check): measured against independent readings of
// travel lines on the drawn triangles and on the true ground (way-helpers
// changeAlong: every chord up to the base length, every 2 cm), never
// against the model's unknowns.

import assert from "node:assert/strict";
import test from "node:test";

import { DEFAULT_LIMITS } from "../pipeline/lib/pavement-ways.mjs";
import { measureRibbon } from "../pipeline/lib/way-check.mjs";
import { changedStretches, fitWays } from "../pipeline/lib/way-fit.mjs";
import { Surface } from "../pipeline/lib/way-surface.mjs";
import { TOLERANCE } from "../pipeline/lib/way-lines.mjs";
import { changeAlong, drawnHeight, sweep } from "./way-helpers.mjs";

const SURVEY = { surveyM: 0.25, noiseM: 0.02 };
const FREE = { ...DEFAULT_LIMITS, grade_change: 100, crossfall: 100 };
const BASE = DEFAULT_LIMITS.grade_change_base_m;
// What independent readings every 2 cm can differ from the check's exact
// corners by, on the curves here.
const SAMPLING = 0.005;
const read = (fit) => measureRibbon(fit.mesh(), DEFAULT_LIMITS, SURVEY);

test("a ruled twisted surface, every travel line along it straight, reads the same at every grid, what the drawn triangles hold, and passes unmoved", () => {
  const failures = [];
  for (const width of [3, 8]) {
    for (const k of [0.002, 0.004, 0.008]) {
      const readings = [];
      for (const gridM of [0.5, 1, 2]) {
        const way = { source_key: "w1", line: [[0.37, -0.21], [60.37, -0.21]], width_m: width, road_class: "residential" };
        const ground = (x, y) => 10 + 0.01 * x + k * (x - 30) * (y + 0.21);
        const free = fitWays([way], ground, { gridM, limits: FREE, ...SURVEY });
        const result = read(free);
        const value = result.ways[0].grade_change_along.value;
        readings.push(value);
        // Independently, along travel lines on the drawn triangles.
        const drawn = drawnHeight(free.mesh());
        let independent = 0;
        for (const v of [-0.4999, -0.25, 0, 0.25, 0.4999]) independent = Math.max(independent, changeAlong(drawn, [[0.38, -0.21 + v * width], [60.36, -0.21 + v * width]]).value);
        const fit = fitWays([way], ground, { gridM, limits: DEFAULT_LIMITS, ...SURVEY });
        let moved = 0;
        for (let x = 0.5; x < 60; x += 0.5) for (const y of [-width / 2 + 0.01, 0, width / 2 - 0.01]) moved = Math.max(moved, Math.abs(fit.heightAt("w1", [x, y - 0.21]) - ground(x, y - 0.21)));
        if (result.failures.length || moved > 0.002 || Math.abs(value - independent) > 0.001) failures.push(`width ${width}, twist ${k}, grid ${gridM}: reads ${value.toFixed(4)}, the drawn triangles ${independent.toFixed(4)}, moved ${moved.toFixed(4)} m`);
      }
      // The drawing's creases read their own size, k · width / 2 at the
      // lines halfway to the edges, the same at every grid.
      if (Math.max(...readings) - Math.min(...readings) > 0.001 || Math.max(...readings) > (k * width) / 2 + 0.001) failures.push(`width ${width}, twist ${k}: reads ${readings.map((v) => v.toFixed(4)).join(", ")} at grids 0.5, 1, 2`);
    }
  }
  assert.deepEqual(failures, []);
});

test("a kink of grade Δ under the limit along every travel line, at 0–75° across the road, with the place's real settings: the check reads what independent readings along the travel lines on the drawn triangles read, Δ to within Δ Δs / 2B, at every heading, grid and place among the stations; the fit moves nothing and reports nothing", () => {
  const failures = [];
  for (const D of sweep([0.05, 0.08], [1])) {
    for (const deg of sweep([0, 37, 90], [1])) {
      for (const gridM of [0.5, 1, 2]) {
        for (const phi of sweep([0, 15, 30, 45, 60, 75], [0, 2, 5])) {
          for (const shift of phi ? [0.13, 0.5] : [0, 0.13, 0.25, 0.5, 0.77]) {
            const [c, s] = [Math.cos((deg * Math.PI) / 180), Math.sin((deg * Math.PI) / 180)];
            const at = (u, v) => [0.37 + u * c - v * s, -0.21 + u * s + v * c];
            const back = (x, y) => [(x - 0.37) * c + (y + 0.21) * s, -(x - 0.37) * s + (y + 0.21) * c];
            const n = [Math.cos((phi * Math.PI) / 180), Math.sin((phi * Math.PI) / 180)];
            const ground = (x, y) => {
              const [u, v] = back(x, y);
              return 10 + 0.02 * u + (D / n[0]) * Math.max(0, (u - 30 - shift) * n[0] + v * n[1]);
            };
            const way = { source_key: "w1", line: [at(0, 0), at(60, 0)], width_m: 6, road_class: "residential" };
            const fit = fitWays([way], ground, { gridM, limits: DEFAULT_LIMITS, ...SURVEY });
            const free = fitWays([way], ground, { gridM, limits: FREE, ...SURVEY });
            const value = read(fit).ways[0].grade_change_along.value;
            const label = `kink ${D} at ${phi}° across, heading ${deg}°, grid ${gridM}, ${shift} m on`;
            // Within Δ Δs / 2B of Δ either way (Δs the station interval, at
            // most 1 m): drawn across one interval, a kink reads at least Δ
            // (1 − Δs / 2B) over the chord B; the least squares leaves the
            // stations either side of it up to Δ Δs / 8 off the ground
            // (requirement 1), which the chord B reads as Δ Δs / 2B.
            if (!(Math.abs(value - D) <= D / (2 * BASE))) failures.push(`${label}: reads ${value.toFixed(4)}`);
            // Independently, along the travel lines (the centre, halfway to
            // each edge, the edges inset a micrometre) on the drawn triangles.
            const drawn = drawnHeight(fit.mesh());
            const independent = Math.max(...[-2.999999, -1.5, 0, 1.5, 2.999999].map((v) => changeAlong(drawn, [at(0.01, v), at(59.99, v)]).value));
            if (!(Math.abs(independent - value) <= SAMPLING)) failures.push(`${label}: the check reads ${value.toFixed(4)}, the drawn travel lines ${independent.toFixed(4)}`);
            const [m, f] = [fit.mesh(), free.mesh()];
            const moved = m.z.reduce((most, z, i) => Math.max(most, Math.abs(z - f.z[i])), 0);
            if (moved > 0 || fit.spots.length) failures.push(`${label}: the limits moved it ${moved} m, ${fit.spots.length} spots`);
            // On the true ground, independently, every line reads Δ (to
            // where its 2 cm readings fall about the kink).
            if (deg === 37 && gridM === 1) {
              for (const v of [-2.99, 0, 2.99]) {
                const truth = changeAlong((p) => ground(...p), [at(0.01, v), at(59.99, v)]).value;
                if (Math.abs(truth - D) > (D * 0.02) / BASE) failures.push(`${label}: the ground reads ${truth}`);
              }
            }
          }
        }
      }
    }
  }
  assert.deepEqual(failures, []);
});

test("ground folded at 15–75° across a road, its change of grade along every travel line 0.08 (passing), with the place's real settings: every point comes back on it within what a station interval draws of a kink, the limits move nothing, nothing is reported, and it passes", () => {
  const failures = [];
  for (const width of sweep([3, 5, 8], [0, 2])) {
    for (const phi of sweep([15, 30, 45, 60, 75], [0, 2, 4])) {
      for (const gridM of sweep([0.5, 1, 2], [0, 2])) {
        const n = [Math.cos((phi * Math.PI) / 180), Math.sin((phi * Math.PI) / 180)];
        const ground = (x, y) => 5 + 0.03 * x + (0.08 / n[0]) * Math.max(0, n[0] * (x - 30.37) + n[1] * (y + 0.21));
        const way = { source_key: "w1", line: [[0.13, 0.07], [60.29, 0.07]], width_m: width, road_class: "residential" };
        const label = `${width} m, fold at ${phi}°, grid ${gridM}`;
        const free = fitWays([way], ground, { gridM, limits: FREE, ...SURVEY });
        const fit = fitWays([way], ground, { gridM, limits: DEFAULT_LIMITS, ...SURVEY });
        const [m, f] = [fit.mesh(), free.mesh()];
        let [moved, off] = [0, 0];
        for (let i = 0; i < m.x.length; i += 1) {
          moved = Math.max(moved, Math.abs(m.z[i] - f.z[i]));
          off = Math.max(off, Math.abs(m.z[i] - ground(m.x[i], m.y[i])));
        }
        // A kink of 0.08 along each line, drawn by stations Δs apart (at
        // most 1 m): an eighth of the kink over an interval (requirement
        // 1), and a tenth of a millimetre.
        const bound = (0.08 * Math.min(gridM, 1)) / 8 + 1e-4;
        const result = measureRibbon(m, DEFAULT_LIMITS, SURVEY);
        if (moved > 0 || off > bound || fit.spots.length || result.failures.length) failures.push(`${label}: the limits moved it ${moved} m, ${off.toFixed(4)} m off the ground (bound ${bound.toFixed(4)}), ${fit.spots.length} spots, ${result.failures.length} failures`);
      }
    }
  }
  assert.deepEqual(failures, []);
});

test("a step across a road reads its height over the shortest chord, so a staircase of steps each within the limit over the base length fails; the fit grades it through", () => {
  const failures = [];
  // Steps of 0.3 m every 4 m: over the chord B alone each reads 0.3 / 4 =
  // 0.075, under the limit.
  const ground = (x) => 10 + 0.3 * [22.5, 26.5, 30.5, 34.5, 38.5].filter((t) => x > t).length;
  const way = { source_key: "w1", line: [[0, 0.1], [60, 0.1]], width_m: 6, road_class: "residential" };
  for (const gridM of [0.5, 1]) {
    const free = fitWays([way], (x) => ground(x), { gridM, limits: FREE, ...SURVEY });
    if (!read(free).failures.length) failures.push(`grid ${gridM}: the staircase passes`);
    const fit = fitWays([way], (x) => ground(x), { gridM, limits: DEFAULT_LIMITS, ...SURVEY });
    const result = read(fit);
    const independent = changeAlong(drawnHeight(fit.mesh()), [[0.01, 0.1], [59.99, 0.1]]).value;
    if (result.failures.length || independent > DEFAULT_LIMITS.grade_change + TOLERANCE) failures.push(`grid ${gridM}: after the fit ${result.failures.length} failures, the drawn centre line reads ${independent.toFixed(3)}`);
  }
  assert.deepEqual(failures, []);
});

test("a T junction warped as built, from the main street's surface to the side street's own over 4–12 m: where every travel line of the ground passes, the check passes it and the side street is not moved", () => {
  const failures = [];
  let qualifying = 0;
  for (const mainGrade of [0, 0.03, 0.06]) {
    for (const blend of [4, 8, 12]) {
      const ways = [
        { source_key: "w1", line: [[-60, 0], [0.3, 0], [60, 0]], width_m: 10, road_class: "tertiary" },
        { source_key: "w2", line: [[0.3, 0], [0.3, 50]], width_m: 7, road_class: "residential" },
      ];
      const main = (x, y) => 5 + mainGrade * x - 0.02 * y;
      const own = (x) => main(0.3, 5) - 0.02 * (x - 0.3);
      const ground = (x, y) => {
        if (y <= 5 || Math.abs(x - 0.3) > 3.5) return main(x, y);
        const t = Math.min(1, (y - 5) / blend);
        const w = t * t * (3 - 2 * t);
        return (1 - w) * main(x, 5) + w * own(x);
      };
      // Every travel line along the side street, on the ground itself,
      // from the main street's middle.
      let worst = 0;
      for (let d = -3.49; d <= 3.49; d += 0.349) worst = Math.max(worst, changeAlong((p) => ground(...p), [[0.3 + d, 0], [0.3 + d, 49]]).value);
      if (worst > DEFAULT_LIMITS.grade_change) continue;
      qualifying += 1;
      const fit = fitWays(ways, ground, { gridM: 1, limits: DEFAULT_LIMITS, ...SURVEY });
      const result = read(fit);
      let moved = 0;
      for (let y = 5.2; y < 49; y += 0.25) for (const x of [-3.19, 0.3, 3.79]) moved = Math.max(moved, Math.abs(fit.heightAt("w2", [x, y]) - ground(x, y)));
      // What patches a station interval (1 m) long cannot draw of the warp:
      // its curvature along, at most (main − own across the half width) ·
      // 6 / blend², times 1 m² / 8; and a millimetre.
      const drawable = ((mainGrade + 0.02) * 3.5 * 6) / blend ** 2 / 8 + 0.001;
      if (result.failures.length || moved > drawable) failures.push(`main ${mainGrade}, warp over ${blend} m: travel lines read ${worst.toFixed(3)}, ${result.failures.length} failures, moved ${moved.toFixed(4)} m (bound ${drawable.toFixed(4)})`);
    }
  }
  assert.ok(qualifying >= 6, `${qualifying} cases`);
  assert.deepEqual(failures, []);
});

test("on roads round curves of radius at least twice their width, the check reads at least what independent readings along true arcs at the travel lines' offsets read, a spiral ramp reads its true nothing, and after the fit the check passes", () => {
  const failures = [];
  const centre = [0.13, -0.29];
  for (const [R, segment, width] of sweep([[6, 1, 2.5], [6, 1, 3], [10, 1, 2.5], [20, 2, 3], [5, 0.5, 2.5], [8, 0.5, 4], [12, 1, 6]], [0, 4, 6])) {
    const n = Math.round((Math.PI * R) / segment);
    const line = [];
    for (let i = 0; i <= n; i += 1) line.push([R * Math.cos((Math.PI * i) / n) + centre[0], R * Math.sin((Math.PI * i) / n) + centre[1]]);
    const angle = (x, y) => {
      let a = Math.atan2(y - centre[1], x - centre[0]);
      if (a < -Math.PI / 2) a += 2 * Math.PI;
      return a;
    };
    // A true arc of radius r across the width, clear of the square ends.
    const arc = (r) => {
      const skip = segment / R + 0.01;
      const points = [];
      for (let k = 0; k <= 400; k += 1) {
        const a = skip + ((Math.PI - 2 * skip) * k) / 400;
        points.push([centre[0] + r * Math.cos(a), centre[1] + r * Math.sin(a)]);
      }
      return points;
    };
    // The travel lines' offsets, an edge's arc inset a centimetre.
    const radii = [R - 0.5 * width + 0.01, R - 0.25 * width, R, R + 0.25 * width, R + 0.5 * width - 0.01];
    // A spiral ramp: 6 % along the centre line, every true arc at its own
    // steady grade.
    const ramp = (x, y) => 5 + 0.06 * R * angle(x, y);
    const free = fitWays([{ source_key: "w1", line, width_m: width, road_class: "service" }], ramp, { gridM: 1, limits: FREE, ...SURVEY });
    const spiral = read(free).ways[0].grade_change_along.value;
    if (!(spiral <= SAMPLING)) failures.push(`R ${R}, ${segment} m segments, ${width} m: a spiral ramp reads ${spiral.toFixed(4)}`);
    for (const K of [0.3, 0.5]) {
      // A kink of grade K along the arc, at the same angle at every radius:
      // as drawn, the check reads at least what the true arcs read; after
      // the fit it passes (the true arcs then read up to 30 % more than the
      // chords beside them, docs/GRADING.md, Known limits).
      const ground = (x, y) => 5 + K * R * Math.max(0, angle(x, y) - Math.PI / 2);
      const way = { source_key: "w1", line, width_m: width, road_class: "service" };
      const drawnFree = fitWays([way], ground, { gridM: 1, limits: FREE, ...SURVEY });
      const value = read(drawnFree).ways[0].grade_change_along.value;
      const drawn = drawnHeight(drawnFree.mesh());
      const arcs = Math.max(...radii.map((r) => changeAlong(drawn, arc(r)).value));
      const fitted = read(fitWays([way], ground, { gridM: 1, limits: DEFAULT_LIMITS, ...SURVEY }));
      if (!(value >= arcs - SAMPLING && fitted.failures.length === 0)) failures.push(`R ${R}, ${segment} m segments, ${width} m path, kink ${K}: the check reads ${value.toFixed(3)}, the arcs ${arcs.toFixed(3)}; after the fit ${fitted.failures.length} failures`);
    }
  }
  assert.deepEqual(failures, []);
});

test("past a line's end, where it goes on at its last grade, the fit's margin covers the rounding drawn out with it: heights rounded half a millimetre apart at the last step of every line still pass where the limit binds there", () => {
  const failures = [];
  for (const [at, K] of [[58.5, 0.3], [59.2, 0.25], [1.3, 0.3]]) {
    const way = { source_key: "w1", line: [[0.37, -0.21], [60.37, -0.21]], width_m: 6, road_class: "residential" };
    const ground = (x) => 10 + K * Math.max(0, x - 0.37 - at);
    const fit = fitWays([way], ground, { gridM: 1, limits: DEFAULT_LIMITS, ...SURVEY });
    const mesh = fit.mesh();
    for (const sign of [1, -1]) {
      // Each line's last two stations (or first two) rounded half a
      // millimetre apart, the one way and the other.
      const z = Float64Array.from(mesh.z);
      for (const { ids } of [mesh.stations.at(at > 30 ? -1 : 0)]) for (const id of ids) z[id] += (sign * 0.0005);
      for (const { ids } of [mesh.stations.at(at > 30 ? -2 : 1)]) for (const id of ids) z[id] -= (sign * 0.0005);
      const result = measureRibbon({ ...mesh, z }, DEFAULT_LIMITS, SURVEY);
      if (result.failures.length) failures.push(`a kink of ${K} ${at} m along, rounded ${sign > 0 ? "up" : "down"} at the end: ${result.failures[0].measure} ${result.failures[0].value}`);
    }
  }
  assert.deepEqual(failures, []);
});

test("a lip shorter than the least chord, which the change of grade may pass, is reported on every travel line it crosses as what independent readings of the drawn line read (its largest |h(s + b) − 2 h(s) + h(s − b)| for b up to the least chord), at least its height; a plane reads nothing", () => {
  const failures = [];
  const least = DEFAULT_LIMITS.grade_change_least_m;
  // Independently, every 1 cm along a line on the drawn triangles.
  const stepAlong = (height, a, b) => {
    const n = Math.round(Math.hypot(b[0] - a[0], b[1] - a[1]) / 0.01);
    const z = Array.from({ length: n + 1 }, (_, i) => height([a[0] + ((b[0] - a[0]) * i) / n, a[1] + ((b[1] - a[1]) * i) / n]));
    let most = 0;
    for (let i = 0; i <= n; i += 1) for (let k = 1; k <= Math.round(least / 0.01) && i - k >= 0 && i + k <= n; k += 1) most = Math.max(most, Math.abs(z[i + k] - 2 * z[i] + z[i - k]));
    return most;
  };
  for (const [lip, over] of [[0.04, 0.1], [0.02, 0.05]]) {
    const way = { source_key: "w1", line: [[0.37, -0.21], [60.37, -0.21]], width_m: 6, road_class: "residential" };
    const ground = (x) => 10 + 0.02 * x + lip * Math.min(1, Math.max(0, (x - 30.6) / over));
    const fit = fitWays([way], ground, { gridM: 0.5, limits: FREE, ...SURVEY });
    const { steps } = read(fit);
    const drawn = drawnHeight(fit.mesh());
    const independent = [-2.999999, -1.5, 0, 1.5, 2.999999].map((v) => stepAlong(drawn, [0.38, -0.21 + v], [60.36, -0.21 + v]));
    if (!(steps.length === 5 && steps.every((s, k) => Math.abs(s.value_m - independent[k]) <= 0.001 && s.value_m >= lip - 0.001))) failures.push(`a lip of ${lip} m: steps ${steps.map((s) => s.value_m.toFixed(4))}, read ${independent.map((v) => v.toFixed(4))}`);
  }
  const smooth = read(fitWays([{ source_key: "w1", line: [[0.37, -0.21], [60.37, -0.21]], width_m: 6, road_class: "residential" }], (x) => 10 + 0.02 * x, { gridM: 1, limits: FREE, ...SURVEY }));
  if (!smooth.steps.every((s) => s.value_m <= 1e-9)) failures.push(`a plane reads steps ${smooth.steps.map((s) => s.value_m)}`);
  assert.deepEqual(failures, []);
});

test("a travel line run off its triangles: within READ_M (an outline snapped THINNEST_M across it, then rounded to millimetres) it is read on the nearest, beyond it it is a failure of its way (`unread`) at its place, never a throw (up to 63299d9, the check threw past THINNEST_M)", () => {
  const way = { source_key: "w1", line: [[0.37, -0.21], [40.37, -0.21]], width_m: 6, road_class: "residential" };
  const fit = fitWays([way], (x, y) => 10 + 0.01 * x + 0.002 * y, { gridM: 1, limits: DEFAULT_LIMITS, ...SURVEY });
  const mesh = fit.mesh();
  // The left edge's line (u = 1, at y = 2.79) moved out by `d` along a
  // stretch of its middle.
  const moved = (d) => ({ ...mesh, travel: mesh.travel.map((line) => (line.u === 1 ? { ...line, points: line.points.map((p) => (p[0] > 15 && p[0] < 25 ? [p[0], p[1] + d] : p)) } : line)) });
  const outcome = (d) => {
    try {
      return measureRibbon(moved(d), DEFAULT_LIMITS, SURVEY).failures.map((f) => [f.measure, f.source_key]);
    } catch (error) {
      return `threw: ${error.message}`;
    }
  };
  assert.deepEqual(outcome(0.0025), []);
  assert.deepEqual(outcome(0.01), [["unread", "w1"]]);
});

// The net's reading of a run (docs/GRADING.md, The check as the net): what
// a run changed is found from what it did, and every travel line is read
// over each stretch that passes over a changed triangle and the base
// length either side.
test("the net reads what a run changed: a split's triangles through the cascade, every line passing within reach of one, over the base length either side, its profile drawn the base length further", () => {
  // Two runs' pieces sharing the edge AB; a point at its middle splits the
  // first, and the cascade the second, which no host relation names.
  const surface = new Surface();
  const [A, B, C, D] = [[0, 0], [10, 0], [5, 5], [5, -5]].map((p, k) => surface.point(p, null, k < 3 ? 0 : 1));
  const at = { way: 0, s: [0, 1], part: 0, cells: [0, 1], cell: 0, reach: [] };
  surface.piece([[A, B, C]], [A, B, C, C], { ...at, run: 0 });
  surface.piece([[A, D, B]], [A, D, B, B], { ...at, run: 1, part: 1 });
  const mark = surface.mark();
  const P = surface.point([5, 0], null, 2);
  surface.split(P, [0]);
  const changed = surface.changedSince(2, mark).map((T) => [...T].sort((a, b) => a - b).join());
  assert.deepEqual(changed.sort(), [[A, P, C], [P, B, C], [A, D, P], [D, B, P]].map((T) => T.sort((a, b) => a - b).join()).sort(), "the split triangles of both pieces");
  surface.rollback(mark);

  // A line along x from 0 to 40 m, a point every metre; a changed
  // triangle over its segment 20 (x 20–21).
  const plan = new Surface();
  const ids = [[20.2, -0.5], [20.8, -0.5], [20.5, 0.5]].map((p) => plan.point(p, null, 0));
  const line = (y) => ({ points: Array.from({ length: 41 }, (_, k) => [k, y]), cyclic: false });
  const [over, beside, apart] = [line(0), line(0.5 + 0.002), line(0.5 + 0.01)];
  const found = changedStretches(plan, [ids], [over, beside, apart], BASE);
  const segments = found.get(over);
  const flagged = (flags) => [...flags.keys()].filter((k) => flags[k]);
  // Read: the segments within 4 m along the line of segment 20 (from
  // 15–16 m to 25–26 m); needed: those within 4 m of a segment read (from
  // 10–11 m to 30–31 m), and the one after each (31–32 m).
  assert.deepEqual(flagged(segments.read), Array.from({ length: 11 }, (_, k) => 15 + k));
  assert.deepEqual(flagged(segments.need), Array.from({ length: 22 }, (_, k) => 10 + k));
  assert.ok(found.has(beside), "a line passing 2 mm beside a changed triangle (within READ_M) is read");
  assert.ok(!found.has(apart), "a line passing 1 cm beside one is not");
});
