// Suspected retaining walls (docs/GRADING.md, Walls): where the surveyed
// ground steps across a mapped barrier line. The build changes no
// geometry for them; it lists them (todo.json, retaining_wall) for an
// artist to model the wall later (owner, 2026-11-13).
//
// The step at a station along the line is the survey's discontinuity
// there: on each side, a straight line fitted (least squares) to the
// survey across the barrier from NEAR_M to FAR_M out, both extrapolated to
// the barrier's line, the difference of the two. A 1 m bare-earth survey
// smears a vertical wall over a metre or two, so the ground within NEAR_M
// is not read; a hillside's slope is fitted on each side, so a wall on a
// uniform slope reads no step however steep the slope, and a garden
// terrace's step reads as the step alone.
//
// The step is decided per stretch of several metres, never per station:
// along the line the stations' steps are smoothed by a running median over
// WINDOW_M, and a stretch begins where the smoothed step reaches ON_M and
// ends where it falls below half that (hysteresis), so a stretch neither
// starts nor stops on one station's noise. Stretches shorter than
// MIN_STRETCH_M are dropped. A barrier=retaining_wall is drawn by OSM's
// convention with its low side on the right of the way's direction (the
// OSM wiki, barrier=retaining_wall): where its step agrees, ON_M is
// lowered to PRIOR_ON_M. A barrier is a suspected wall where its stretches
// add up to at least MIN_WALL_M.

import { compareSourceKeys } from "./util.mjs";

// Stations every this along a line.
const STATION_M = 0.5;
// The survey read on each side from this far out to this far, every SAMPLE_M.
export const NEAR_M = 1.5;
export const FAR_M = 4;
const SAMPLE_M = 0.5;
// The running median's length along the line.
export const WINDOW_M = 4;
// A stretch begins at a smoothed step of this, and ends below half of it.
export const ON_M = 1;
// For a barrier=retaining_wall whose low side is on its right, as OSM draws it.
export const PRIOR_ON_M = 0.5;
export const MIN_STRETCH_M = 2;
export const MIN_WALL_M = 3;

const median = (values) => {
  const sorted = [...values].sort((a, b) => a - b);
  const m = sorted.length >> 1;
  return sorted.length % 2 ? sorted[m] : (sorted[m - 1] + sorted[m]) / 2;
};

// The step across a line at point c with unit normal n (towards its left):
// the survey extrapolated from the left to the line less from the right,
// or null where the survey is missing.
export function stepAcross(survey, c, n) {
  const ends = [];
  for (const side of [1, -1]) {
    let [sw, sd, sh, sdd, sdh] = [0, 0, 0, 0, 0];
    for (let d = NEAR_M; d <= FAR_M + 1e-9; d += SAMPLE_M) {
      const h = survey(c[0] + side * n[0] * d, c[1] + side * n[1] * d);
      if (h == null) return null;
      [sw, sd, sh, sdd, sdh] = [sw + 1, sd + d, sh + h, sdd + d * d, sdh + d * h];
    }
    const slope = (sw * sdh - sd * sh) / (sw * sdd - sd * sd);
    ends.push((sh - slope * sd) / sw);
  }
  return ends[0] - ends[1];
}

/**
 * barriers: [{ source_key, barrier_class, line ([[east, north]]) }];
 * survey(x, y): the bare-earth survey (plan metres → metres, null without
 * data). Returns the suspected walls, and every barrier=retaining_wall
 * whatever its step: [{ source_key, barrier_class, length_m (the line's),
 * retaining_m (its stretches' total), stretches [[from_m, to_m]],
 * suspected (its stretches add up to MIN_WALL_M), step_m (the largest
 * smoothed step: over its stretches, or for a mapped retaining wall not
 * suspected over its whole line; 0 where the survey is missing), at
 * (where, plan), high_side ("left" or "right" of the way's direction
 * there, or null), agrees_with_osm (a retaining_wall whose high side is on
 * its left, or null) }], in the barriers' order.
 */
export function suspectedWalls(barriers, survey) {
  const found = [];
  for (const { source_key: key, barrier_class: kind, line } of barriers) {
    const stations = [];
    let along = 0;
    for (let e = 1; e < line.length; e += 1) {
      const [a, b] = [line[e - 1], line[e]];
      const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (length === 0) continue;
      const u = [(b[0] - a[0]) / length, (b[1] - a[1]) / length];
      const n = [-u[1], u[0]];
      const count = Math.max(1, Math.ceil(length / STATION_M));
      for (let k = stations.length === 0 ? 0 : 1; k <= count; k += 1) {
        const t = (k / count) * length;
        const c = [a[0] + u[0] * t, a[1] + u[1] * t];
        stations.push({ s: along + t, c, step: stepAcross(survey, c, n) });
      }
      along += length;
    }
    if (stations.length === 0) continue;
    // The running median of the known steps within WINDOW_M / 2 either side.
    let [lo, hi] = [0, 0];
    const smooth = stations.map((station) => {
      while (stations[lo].s < station.s - WINDOW_M / 2) lo += 1;
      while (hi + 1 < stations.length && stations[hi + 1].s <= station.s + WINDOW_M / 2) hi += 1;
      const window = stations.slice(lo, hi + 1);
      const known = window.filter((x) => x.step != null).map((x) => x.step);
      return known.length > 0 && known.length * 2 >= window.length ? median(known) : null;
    });
    const on = (v) => (kind === "retaining_wall" && v >= PRIOR_ON_M ? PRIOR_ON_M : ON_M);
    const stretches = [];
    let open = null;
    smooth.forEach((v, k) => {
      const size = v == null ? 0 : Math.abs(v);
      if (open == null && v != null && size >= on(v)) open = { from: k, threshold: on(v), sign: Math.sign(v) };
      else if (open != null && (v == null || Math.sign(v) !== open.sign || size < open.threshold / 2)) {
        stretches.push([open.from, k - 1]);
        open = null;
      }
    });
    if (open != null) stretches.push([open.from, stations.length - 1]);
    const kept = stretches.filter(([a, b]) => stations[b].s - stations[a].s >= MIN_STRETCH_M);
    const retaining = kept.reduce((sum, [a, b]) => sum + stations[b].s - stations[a].s, 0);
    const suspected = retaining >= MIN_WALL_M;
    // A mapped retaining wall is listed whatever its step.
    if (!suspected && kind !== "retaining_wall") continue;
    let best = null;
    for (const [a, b] of suspected ? kept : [[0, stations.length - 1]]) for (let k = a; k <= b; k += 1) if (smooth[k] != null && (best == null || Math.abs(smooth[k]) > Math.abs(smooth[best]))) best = k;
    const high = best == null ? null : smooth[best] > 0 ? "left" : "right";
    found.push({
      source_key: key, barrier_class: kind, length_m: along, retaining_m: retaining, stretches: kept.map(([a, b]) => [stations[a].s, stations[b].s]), suspected,
      step_m: best == null ? 0 : Math.abs(smooth[best]), at: stations[best ?? 0].c, high_side: high, agrees_with_osm: kind === "retaining_wall" && high ? high === "left" : null,
    });
  }
  return found;
}

/**
 * One wall per run of listed barrier lines joined end to end (a wall the
 * map splits across ways that share an end node): found, suspectedWalls';
 * lines, Map source key → line. Returns [{ ways (source keys, sorted),
 * walls (their entries) }], in the order of each group's first way.
 */
export function wallGroups(found, lines) {
  const key = (p) => `${p[0]},${p[1]}`;
  const byEnd = new Map();
  for (const w of found) {
    const line = lines.get(w.source_key);
    for (const p of [line[0], line.at(-1)]) {
      if (!byEnd.has(key(p))) byEnd.set(key(p), []);
      byEnd.get(key(p)).push(w);
    }
  }
  const seen = new Set();
  const groups = [];
  for (const start of found) {
    if (seen.has(start)) continue;
    const walls = [];
    const queue = [start];
    seen.add(start);
    while (queue.length) {
      const w = queue.pop();
      walls.push(w);
      const line = lines.get(w.source_key);
      for (const p of [line[0], line.at(-1)]) for (const o of byEnd.get(key(p))) if (!seen.has(o)) (seen.add(o), queue.push(o));
    }
    walls.sort((a, b) => compareSourceKeys(a.source_key, b.source_key));
    groups.push({ ways: walls.map((w) => w.source_key), walls });
  }
  return groups;
}
