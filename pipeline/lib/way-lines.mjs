// What the check measures along each way, defined once (docs/GRADING.md,
// The check): the fit holds it as limits, the check measures it on the
// drawn triangles with its own arithmetic.
//
// A travel line is a path a wheel takes along a ribbon: through every
// station at one offset across it (OFFSETS: the centre, halfway to each
// edge, and both edges), from the run's start to its end, over its hosts
// where the run runs onto them. Its profile is the height of the drawn
// triangles under it by arc length, a polyline in (s, h); past either end
// it goes on at the grade of its end step (spanAt).
//
// The change of grade at s over a chord b is the grade of the chord from s
// to s + b less that of the chord from s − b to s:
//
//   c(s, b) = (h(s + b) − 2 h(s) + h(s − b)) / b,
//
// the break-over a vehicle with axles 2b apart feels with its middle at s.
// The measure is its largest size over every chord b from the least chord
// b_min to the base length B (place settings; by default 0.5 m and 4 m):
// break-over for every wheelbase from 2 b_min to 2 B. A kink of grade Δ
// reads Δ wherever it lies, over every chord; a steady vertical curve of
// radius R reads B / R; a step of height H reads H / b_min.
//
// On a polyline profile c(s, b) · b is piecewise linear in (s, b): each
// breakpoint k adds Δ_k (b − |s − s_k|)₊, Δ_k the change of grade there,
// and the limit's λ b and the margin (below) are linear in b. So |c| ≤ λ
// holds over the whole region the measure covers (s on the line's own
// drawn stretches, a stretch on a host being the host's; b_min ≤ b ≤ B)
// if it holds at the corners where the pieces of that function meet: s
// the middle of two breakpoints and b half their distance; s a breakpoint
// and b its distance from another, b_min or B; s a breakpoint ± b_min and
// b = b_min, ± B and b = B; s an end of an own stretch and b its distance
// from a breakpoint, b_min or B (forEachRow). The check is exact, not
// sampled.

import { QUANTUM_M } from "./way-geometry.mjs";

// The heights the place ships are whole millimetres (QUANTUM_M, q):
// each within q / 2 of the fitted one, so a change of grade over a chord b
// read on them is within 2q / b of the fitted one, and a tilt across w
// within q / w. The fit holds each limit less the most the shipped heights' rounding can
// add to a reading (margin), so that the check passes the shipped heights
// too: over a chord b, the limit less 2q / b.
export const gradeTarget = (limit, b) => limit - (2 * QUANTUM_M) / b;

// A reading this far over its limit is the arithmetic's rounding, not the
// road: the check passes it and the fit holds every limit to within it.
// Heights of a thousand metres carry 1e-13 m of rounding, a grade over the
// least chord 1e-12; the shipped heights resolve 2q / B = 5e-4.
export const TOLERANCE = 1e-9;

// The offsets of the travel lines across a ribbon: from its centre (0)
// towards its left edge (1) and its right edge (−1).
export const OFFSETS = Object.freeze([-1, -0.5, 0, 0.5, 1]);

// A station's point at offset u (its centre and edges themselves).
export function travelPoint({ c, L, R }, u) {
  const e = u >= 0 ? L : R;
  const f = Math.abs(u);
  return f === 0 ? c : f === 1 ? e : [c[0] + (e[0] - c[0]) * f, c[1] + (e[1] - c[1]) * f];
}

// A travel line's segment reads the run's own triangles only where they
// are drawn for the cells it crosses (so where a run's ribbon crosses
// itself, each pass reads its own surface): whether cells [a0, a1) and
// [b0, b1) of a part of `size` stations meet (round a cyclic part).
export function cellsMeet([a0, a1], [b0, b1], size, cyclic) {
  for (let c = a0; c < a1; c += 1) for (const shift of cyclic ? [-size, 0, size] : [0]) if (c + shift >= b0 && c + shift < b1) return true;
  return false;
}

// Two breakpoints of a profile closer than this along it are one: far
// below a millimetre, far above the rounding of the crossings that put
// them there.
export const MERGE_M = 1e-6;

// A profile: { s (ascending breakpoints, at least two, none closer than
// MERGE_M), own (one flag per piece: the piece lies on the line's own drawn
// triangles), cyclic, length (a cyclic profile's; its last piece runs from
// the last breakpoint round to the first), ends (an open profile's: the
// breakpoints where its first step ends and its last begins, a step being
// the line between two of its stations' points) }.
//
// A line running over a joint of its run (way-spans.mjs) reads the joint's
// ground as its own: a chord across the seam is read by the span it reaches
// into. Within the base length of the line's end on the joint the chord
// would reach past what this span knows, and the other span reads it.
export const readsJoint = (from, to, length, base) => from >= base - MERGE_M && to <= length - base + MERGE_M;

// Where s lies on the profile: [i, f], s at S_i + f (S_j − S_i), j the
// breakpoint after i (nextOf); past an end, f beyond [0, 1] on the end
// piece.
export function locate({ s: S, cyclic, length }, s) {
  const n = S.length;
  if (cyclic) s -= Math.floor((s - S[0]) / length) * length;
  let [lo, hi] = [0, cyclic ? n - 1 : n - 2];
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (S[mid] <= s) lo = mid;
    else hi = mid - 1;
  }
  const next = lo + 1 < n ? S[lo + 1] : S[0] + length;
  return [lo, (s - S[lo]) / (next - S[lo])];
}

// The breakpoint after i.
export const nextOf = ({ s, cyclic }, i) => (cyclic && i + 1 === s.length ? 0 : i + 1);

// The height at a place as a blend of two breakpoints [i, j, f]: (1 − f)
// h_i + f h_j. Past an end the line goes on at the grade of its end step
// (not of its end piece, which a triangle's edge may cut a hair long).
export function spanAt(profile, place) {
  const { s: S, cyclic, ends } = profile;
  const n = S.length;
  if (!cyclic && place < S[0]) return [0, ends[0], (place - S[0]) / (S[ends[0]] - S[0])];
  if (!cyclic && place > S[n - 1]) return [ends[1], n - 1, (place - S[ends[1]]) / (S[n - 1] - S[ends[1]])];
  const [i, f] = locate(profile, place);
  return [i, nextOf(profile, i), f];
}

// The change of grade at (s, b) as weights on the profile's breakpoints,
// [[i, weight], ...] (a breakpoint may repeat). A place within MERGE_M of a
// breakpoint is that breakpoint.
export function changeTerms(profile, s, b) {
  const out = [];
  for (const [place, weight] of [[s + b, 1 / b], [s, -2 / b], [s - b, 1 / b]]) {
    let [i, j, f] = spanAt(profile, place);
    const length = (j ? profile.s[j] : profile.s[0] + profile.length) - profile.s[i];
    if (Math.abs(f * length) <= MERGE_M) f = 0;
    else if (Math.abs((1 - f) * length) <= MERGE_M) f = 1;
    out.push([i, weight * (1 - f)], [j, weight * f]);
  }
  return out;
}

// The change of grade at (s, b) on a profile with breakpoint heights h.
export function changeAt(profile, h, s, b) {
  let sum = 0;
  for (const [place, weight] of [[s + b, 1], [s, -2], [s - b, 1]]) {
    const [i, j, f] = spanAt(profile, place);
    sum += weight * ((1 - f) * h[i] + f * h[j]);
  }
  return sum / b;
}

// The fit's target at the corner (s, b) of a profile: the limit less the
// most the shipped heights' rounding (each within q / 2) can add to its
// reading, q / 2 times the sizes of its weights on the breakpoints. That is
// 2q / b (gradeTarget) where s ± b lie on the profile; past an end, a
// height is its end step drawn out (spanAt), and its rounding with it.
export function targetAt(profile, limit, s, b) {
  const { s: S, cyclic } = profile;
  if (cyclic || (s - b >= S[0] && s + b <= S[S.length - 1])) return gradeTarget(limit, b);
  const sum = new Map();
  for (const [i, w] of changeTerms(profile, s, b)) sum.set(i, (sum.get(i) ?? 0) + w);
  let size = 0;
  for (const w of sum.values()) size += Math.abs(w);
  return limit - (QUANTUM_M / 2) * size;
}

// Calls visit(s, b) at every corner (above) where the change of grade is
// read: s on the line's own stretches, least ≤ b ≤ base. A corner may be
// visited more than once.
export function forEachRow(profile, least, base, visit) {
  const { s: S, own, cyclic, length } = profile;
  const n = S.length;
  // Breakpoints by unrolled index: a cyclic profile's repeat round it.
  const at = cyclic ? (i) => S[((i % n) + n) % n] + Math.floor(i / n) * length : (i) => S[i];
  const [lo, hi] = cyclic ? [-n, 2 * n] : [0, n];
  const ownAt = (s) => {
    const [i, f] = locate(profile, s);
    if (!cyclic && (f < 0 || f > 1)) return false;
    if (own[i]) return true;
    if (f !== 0) return false;
    return cyclic ? own[(i - 1 + n) % n] === 1 : i > 0 && own[i - 1] === 1;
  };
  const read = (s, b) => {
    if (b >= least - MERGE_M && b <= base + MERGE_M && ownAt(s)) visit(s, Math.min(base, Math.max(least, b)));
  };
  const ends = (s) => {
    read(s, least);
    read(s, base);
  };
  for (let i = 0; i < n; i += 1) {
    const si = S[i];
    ends(si);
    for (const b of [least, base]) {
      read(si - b, b);
      read(si + b, b);
    }
    for (let j = i + 1; j < (cyclic ? i + hi : hi) && at(j) - si <= 2 * base + MERGE_M; j += 1) {
      const d = at(j) - si;
      if (j >= i + 2) read(si + d / 2, d / 2);
      read(si, d);
      read(at(j), d);
    }
  }
  const pieces = own.length;
  for (let k = 0; k <= pieces; k += 1) {
    const before = k > 0 ? own[k - 1] : cyclic ? own[pieces - 1] : 0;
    const after = k < pieces ? own[k] : cyclic ? own[0] : 0;
    if (before === after || (cyclic && k === pieces)) continue;
    const e = k < n ? S[k] : S[0] + length;
    ends(e);
    for (let j = lo; j < hi; j += 1) read(e, Math.abs(at(j) - e));
  }
}
