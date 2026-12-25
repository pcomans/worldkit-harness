// The survey as a road reads it where the ground drops inside its mapped
// width (docs/GRADING.md, The ground the fit sees). A mapped width is a
// guess, so a road's edge can reach over a wall or a cliff beside it. The
// ground past such a drop is not the road's: read, it pulls the whole road
// between the two levels. The survey is read outwards from the centre line,
// and past a drop the last height before it is read instead.

// A drop: at least this much over STEP_RUN_M of ground, across the road.
// Steeper than 45°, more than twice the steepest cross-fall a road is given.
export const STEP_M = 1;
const STEP_RUN_M = 1;
const SAMPLE_M = 0.5;

/** survey(x, y): metres, null without data. Returns such a reading for the
 * road along `line`. */
export function ownSideElevation(line, survey) {
  return (x, y) => {
    const here = survey(x, y);
    if (here == null) return here;
    let foot = null, nearest = Infinity;
    for (let k = 1; k < line.length; k += 1) {
      const [a, b] = [line[k - 1], line[k]], d = [b[0] - a[0], b[1] - a[1]], l2 = d[0] ** 2 + d[1] ** 2;
      if (l2 === 0) continue;
      const t = Math.max(0, Math.min(1, ((x - a[0]) * d[0] + (y - a[1]) * d[1]) / l2));
      const p = [a[0] + t * d[0], a[1] + t * d[1]], far = Math.hypot(x - p[0], y - p[1]);
      if (far < nearest) [foot, nearest] = [p, far];
    }
    if (!foot || nearest < SAMPLE_M) return here;
    // Heights every SAMPLE_M from the centre line out, the last at the point.
    const at = (s) => survey(foot[0] + ((x - foot[0]) * s) / nearest, foot[1] + ((y - foot[1]) * s) / nearest);
    const levels = [];
    for (let s = 0; s < nearest; s += SAMPLE_M) levels.push(at(s));
    levels.push(here);
    const window = STEP_RUN_M / SAMPLE_M;
    for (let k = 1; k < levels.length; k += 1) {
      const from = Math.max(0, k - window);
      if (levels[k] != null && levels[from] != null && Math.abs(levels[k] - levels[from]) >= STEP_M) return levels[from];
    }
    return here;
  };
}

/** Where along a way's edges its reading differs most from the survey, a
 * station a metre: { largest_m, at (plan), length_m (of edge) }. */
export function ownSideDifference({ line, width_m }, survey, read) {
  const found = { largest_m: 0, at: null, length_m: 0 };
  for (let k = 1; k < line.length; k += 1) {
    const [a, b] = [line[k - 1], line[k]], length = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const count = Math.ceil(length);
    for (let m = 0; m < count; m += 1) for (const side of [1, -1]) {
      const t = (m + 0.5) / count, d = (side * width_m) / 2 / length;
      const p = [a[0] + t * (b[0] - a[0]) - d * (b[1] - a[1]), a[1] + t * (b[1] - a[1]) + d * (b[0] - a[0])];
      const [raw, own] = [survey(p), read(...p)];
      if (raw == null || raw === own) continue;
      found.length_m += length / count;
      if (Math.abs(raw - own) > found.largest_m) [found.largest_m, found.at] = [Math.abs(raw - own), p];
    }
  }
  return found;
}
