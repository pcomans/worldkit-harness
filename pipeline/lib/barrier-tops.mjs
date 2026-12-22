// Even barrier tops (docs/SHAPES.md, Barriers): a wall's or fence's top as
// straight runs, its foot below the ground. Drawing only: the ground field
// and the barrier's plan line are unchanged.
//
// Draped on the ground with its class height, a barrier's top would copy every
// bump of the ground under it. Along each barrier (a piece between its
// openings) the ground plus the class height is read every STEP_M and at
// every map vertex, and the top is the fewest straight runs between map
// vertices (each vertex a break, so corners stay corners) that keep within
// BELOW_M under it and ABOVE_M over it everywhere: the top is never lower
// than the ground plus the class height less BELOW_M (it does not sink
// into a hump), and over a dip deeper than ABOVE_M it breaks and follows
// down rather than standing as a tall slab. Each run is drawn as its own
// line, as tall as the most its top stands over the ground along it plus
// FOOT_M, rounded up to the decimetre the file stores, so its foot lies
// under the ground everywhere and the ground hides it.
//
// The runs are made per barrier before any tile cuts it: a barrier
// crossing a tile's side has the same top on both sides (quarterBarriers
// reads the top at the cut from the run's straight line).

import { clipLine } from "./geometry.mjs";

export const STEP_M = 0.25;
export const BELOW_M = 0.15;
export const ABOVE_M = 0.4;
export const FOOT_M = 0.1;

/**
 * line: plan points [[east, north]]; groundAt(x, y): the ground (null
 * without data); height: the class height; name: the barrier's (its map
 * way's key). Returns the runs [{ line: [[east, north, top], [east, north,
 * top]], height_m }]. Where the ground is missing anywhere along it, the
 * barrier is refused, named and where: it has no other way to be drawn.
 */
export function barrierTops(line, groundAt, height, name, clip = null) {
  // Complete map ways may continue beyond the survey. Fit each in-place
  // stretch once, before cutting its runs at tile boundaries.
  if (clip) return clipLine(line, clip).flatMap(part => barrierTops(part, groundAt, height, name));
  const runs = [];
  for (let e = 1; e < line.length; e += 1) {
    const [a, b] = [line[e - 1], line[e]];
    const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (length === 0) continue;
    const n = Math.max(1, Math.ceil(length / STEP_M));
    const samples = [];
    for (let k = 0; k <= n; k += 1) {
      const t = k / n;
      const p = [a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])];
      const ground = groundAt(p[0], p[1]);
      if (ground == null) throw new Error(`barrier ${name}: no ground under it at ${p[0]}, ${p[1]}: no even top, and no other way to draw it`);
      samples.push({ s: t * length, p, ground, target: ground + height });
    }
    // The fewest breaks keeping every sample within the band (split at the worst).
    const breaks = new Set([0, n]);
    const split = (i, j) => {
      let [worst, at] = [0, -1];
      for (let k = i + 1; k < j; k += 1) {
        const top = samples[i].target + ((samples[k].s - samples[i].s) / (samples[j].s - samples[i].s)) * (samples[j].target - samples[i].target);
        const off = top - samples[k].target;
        const over = Math.max(off - ABOVE_M, -BELOW_M - off);
        if (over > worst) [worst, at] = [over, k];
      }
      if (at < 0) return;
      breaks.add(at);
      split(i, at);
      split(at, j);
    };
    split(0, n);
    const ks = [...breaks].sort((x, y) => x - y);
    for (let m = 1; m < ks.length; m += 1) {
      const [i, j] = [ks[m - 1], ks[m]];
      let tallest = 0;
      for (let k = i; k <= j; k += 1) {
        const top = samples[i].target + ((samples[k].s - samples[i].s) / (samples[j].s - samples[i].s)) * (samples[j].target - samples[i].target);
        tallest = Math.max(tallest, top - samples[k].ground);
      }
      runs.push({
        line: [[...samples[i].p, samples[i].target], [...samples[j].p, samples[j].target]],
        height_m: Math.ceil((tallest + FOOT_M) * 10 - 1e-9) / 10,
      });
    }
  }
  return runs;
}

// The top at plan point p on a run's straight line (p on it, or the nearest point of it).
export function topAt([a, b], p) {
  const d = [b[0] - a[0], b[1] - a[1]];
  const l2 = d[0] ** 2 + d[1] ** 2;
  const t = l2 === 0 ? 0 : Math.max(0, Math.min(1, ((p[0] - a[0]) * d[0] + (p[1] - a[1]) * d[1]) / l2));
  return a[2] + t * (b[2] - a[2]);
}
