// Evaluate a continuous stretch between openings before cutting any tiles.
// See docs/SHAPES.md, Severe bends in mapped barriers.
import { barrierInclines } from "./barrier-inclines.mjs";
import { BARRIER_CLASSES } from "./classify.mjs";
import { clipLine } from "./geometry.mjs";
import { round3 } from "./util.mjs";
import { BEND_STEP_M } from "./jagged-tops.mjs";
import { REACH_M, zigzags } from "./zigzags.mjs";

const SEVERE_M = 1;

// clipLine follows source order. A closed way can start in the middle
// of a surviving stretch, so rejoin it before evaluating the profile.
export function barrierStretches(line, gaps, replacements) {
  const opened = gaps.length ? clipLine(line, gaps, { outside: true }) : [line];
  const parts = replacements.length
    ? opened.flatMap((part) => clipLine(part, replacements, { outside: true }))
    : opened;
  const same = (a, b) => a[0] === b[0] && a[1] === b[1];
  if (parts.length > 1 && same(line[0], line.at(-1)) && same(parts[0][0], parts.at(-1).at(-1))) {
    parts[0] = parts.pop().concat(parts[0].slice(1));
  }
  return parts;
}

export function trimBarrier(runs, kind, groundAt) {
  const keep = { runs, omitted: [], flagged: [] };
  if (!runs.length || !["wall", "retaining_wall", "fence"].includes(kind)) return keep;
  const points = [runs[0].line[0], ...runs.map((r) => r.line[1])];
  let worst = null;
  function consider(reason, severity_m, profile) {
    if (severity_m >= SEVERE_M && (!worst || severity_m > worst.severity_m)) {
      worst = { reason, severity_m, profile, whole_stretch: points };
    }
  }
  // Only the tile audit needs a tolerance for quantised endpoints.
  const turns = zigzags(points, { join: 0, maxSpan: 2 * REACH_M });
  for (const t of turns) consider(t.kind, t.swing_m, t.profile);

  const stations = [0];
  for (const { line: [a, b] } of runs) stations.push(stations.at(-1) + Math.hypot(b[0] - a[0], b[1] - a[1]));
  const length = stations.at(-1);
  const closed = points[0].every((v, k) => v === points.at(-1)[k]);
  function at(s) {
    if (s < 0) s += length;
    if (s > length) s -= length;
    let lo = 0, hi = runs.length;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (stations[mid] <= s) lo = mid;
      else hi = mid;
    }
    const t = (s - stations[lo]) / (stations[hi] - stations[lo]);
    return points[lo].map((x, k) => x + t * (points[hi][k] - x));
  }
  // Chord error is piecewise linear. Its extrema occur when the
  // centre or either endpoint passes a vertex.
  const d = BEND_STEP_M;
  if (length >= 2 * d) for (const s of stations) {
    for (let c of [s - d, s, s + d]) {
      if (closed) c = c < 0 ? c + length : c >= length ? c - length : c;
      else if (c < d || c + d > length) continue;
      const a = at(c - d), p = at(c), b = at(c + d);
      consider("bend", Math.abs(p[2] - (a[2] + b[2]) / 2), [a, p, b]);
    }
  }
  if (worst) return { runs: [], omitted: [worst], flagged: [] };

  const incline = barrierInclines(points, BARRIER_CLASSES[kind].thickness_m, groundAt);
  const steep = [...incline.climbs, ...incline.banks];
  if (!steep.length) return keep;

  // A bank alone may be the reason the wall exists. Require two nearby
  // opposing turns, one centred on that climb or bank. Use the middle
  // of a plateau so reversing the map way does not change this decision.
  const centres = turns.map((t) => {
    const s = stations[t.index] + t.plateau_m / 2;
    return closed ? s % length : s;
  });
  const onSlope = (s) => steep.some((span) =>
    round3(s) >= span.from_m && round3(s - span.from_m) <= span.length_m);
  const record = { whole_stretch: points, ...incline };
  for (const [i, turn] of turns.entries()) {
    if (!onSlope(centres[i]) && !(closed && onSlope(centres[i] + length))) continue;
    for (const [j, other] of turns.entries()) {
      if (turn.kind === other.kind) continue;
      const gap = Math.abs(centres[i] - centres[j]);
      if (gap > REACH_M && (!closed || length - gap > REACH_M)) continue;
      const severity_m = Math.min(turn.swing_m, other.swing_m);
      if (!worst || severity_m > worst.severity_m) {
        worst = { ...record, reason: "steep_zigzag", severity_m, profile: turn.profile, other_profile: other.profile };
      }
    }
  }
  if (worst) return { runs: [], omitted: [worst], flagged: [] };
  return { ...keep, flagged: [{ ...record, reason: "steep" }] };
}
