// Where a ground road's survey is not its ground (docs/GRADING.md, Under a
// structure and at a tunnel's mouth): the fit reads the road's own grade
// there instead of the survey.
//
// - Under a structure: where a graded ground way's centre line crosses a
//   structure way's (a bridge, deck or approach; not a tunnel or a tube's way) between
//   their nodes, a bare-earth survey under the deck is interpolated from
//   the ground round it or carries the deck itself, often as a hump that
//   reaches metres past the deck's side. The structure's footprint along
//   the ground way is its half width either side of the crossing (over the
//   sine of the angle they cross at, at most MAX_SKEW times it).
// - At a tunnel's mouth: where a graded ground way ends on a node of a
//   tunnel way (or a tube's way), the survey over the first metres is the hillside over the
//   headwall, not the road. Its footprint is the mouth itself.
//
// From each footprint the stretch is widened along the way, end by end,
// until it ends on open ground (trustedEnd): the survey's centre line from
// a base back inside the end to RUN_BASES change-of-grade bases beyond it
// reads as a road may (every change of grade over the road's base length,
// the end's own included, within the road's grade_change limit), and, between two such ends, the road's grade
// beyond each end meets the straight grade across the stretch within that
// limit too. So a hump's flank, curved or straight, is not taken for open
// ground. No end is widened more than MAX_WIDEN_M past the footprint: an
// end that finds no open ground by then is kept there and named (its
// stretch fails the build until accepted, unsolved.mjs); an end that meets
// the way's own end first is the way's end, and the stretch reads the
// grade from its other end. A way with no open ground on it at all (a
// short way at a mouth) keeps its survey, and is named too.
//
// Covered stretches of a way that overlap are one. Across a covered
// stretch with ground at both ends the fit reads the survey interpolated
// along the way between its two ends, each read at the sample's own offset
// from the centre line (so the road keeps its crossfall); at a way's end
// (a mouth) the survey's grade over the run of open ground beyond its
// other end (read_m), carried on.
// A covered stretch longer than COVER_LIMIT_M is not carried silently: the
// build fails and names it (road_under_structure in todo.json) until a
// decision accepts it.

// The run of open ground read beyond an end, in change-of-grade bases.
export const RUN_BASES = 2;
// No end is widened farther than this past the structure's footprint.
export const MAX_WIDEN_M = 20;
// Ends are tried every this far.
const STEP_M = 0.5;
// A crossing at a glancing angle covers at most this times the half width.
const MAX_SKEW = 4;
// Longer covered stretches fail the build until accepted.
export const COVER_LIMIT_M = 60;

// The cumulative lengths of a line's points.
const along = (line) => {
  const s = [0];
  for (let k = 1; k < line.length; k += 1) s.push(s[k - 1] + Math.hypot(line[k][0] - line[k - 1][0], line[k][1] - line[k - 1][1]));
  return s;
};

// The point at s along a line, offset `off` to its left.
function pointOn(line, S, s, off = 0) {
  let k = 1;
  while (k < line.length - 1 && S[k] < s) k += 1;
  const [a, b] = [line[k - 1], line[k]];
  const length = S[k] - S[k - 1] || 1;
  const t = (s - S[k - 1]) / length;
  const n = [-(b[1] - a[1]) / length, (b[0] - a[0]) / length];
  return [a[0] + t * (b[0] - a[0]) + off * n[0], a[1] + t * (b[1] - a[1]) + off * n[1]];
}

/**
 * Whether the survey's profile z(s) over [a, b] reads as open ground: every
 * change of grade over `base` (sampled every half metre) at most `limit`.
 * False where the survey is missing.
 */
export function openRun(z, a, b, base, limit) {
  if (b - a < 2 * base) return false;
  for (let x = a + base; x <= b - base + 1e-9; x += 0.5) {
    const [lo, mid, hi] = [z(x - base), z(x), z(x + base)];
    if (lo == null || mid == null || hi == null) return false;
    if (Math.abs((hi - mid) / base - (mid - lo) / base) > limit + 1e-9) return false;
  }
  return true;
}

/**
 * One end of a covered stretch, widened from `from` outward (direction
 * −1: toward the way's start, +1: toward its end) along a way of length
 * `total` until the run beyond it is open ground. Returns { at_m, end }:
 * end "open" (open ground found), "way" (the way's own end came first) or
 * "none" (none within MAX_WIDEN_M of `footprint`, the footprint's end on
 * that side; the end is kept there).
 */
export function trustedEnd(z, from, direction, total, footprint, { base, limit }) {
  const run = RUN_BASES * base;
  const farthest = footprint + direction * MAX_WIDEN_M;
  for (let e = from; direction < 0 ? e >= farthest - 1e-9 : e <= farthest + 1e-9; e += direction * STEP_M) {
    // The run beyond, cut short at the way's end (a junction is open
    // ground the other ways read too), and a base back inside, so the end
    // itself is on open ground; less than a base left to the way's end
    // cannot be judged, and the stretch runs to it.
    const beyond = Math.max(0, Math.min(total, e + direction * run));
    if (Math.abs(beyond - e) < base) return { at_m: direction < 0 ? 0 : total, end: "way" };
    const behind = e - direction * base;
    if (openRun(z, Math.min(behind, beyond), Math.max(behind, beyond), base, limit)) return { at_m: e, end: "open" };
  }
  return { at_m: Math.max(0, Math.min(total, farthest)), end: "none" };
}

// A stretch's ends widened until both are trusted and meet the grade across it.
function widen(z, stretch, total, settings) {
  const { base, limit } = settings;
  let [lo, hi] = [stretch.lo, stretch.hi];
  // An end already open, at the way's end or at a mouth stays (widened again after a merge).
  if (lo.end == null) lo = trustedEnd(z, lo.at_m, -1, total, stretch.footprint[0], settings);
  if (hi.end == null) hi = trustedEnd(z, hi.at_m, 1, total, stretch.footprint[1], settings);
  // Between two open ends, each end's own grade beyond it meets the grade
  // across the stretch within the limit, or that end moves on.
  for (let round = 0; round < 4 * MAX_WIDEN_M / STEP_M && lo.end === "open" && hi.end === "open"; round += 1) {
    const across = (z(hi.at_m) - z(lo.at_m)) / (hi.at_m - lo.at_m);
    const [low, high] = [(z(lo.at_m) - z(lo.at_m - base)) / base, (z(hi.at_m + base) - z(hi.at_m)) / base];
    const [badLow, badHigh] = [Math.abs(low - across) > limit + 1e-9, Math.abs(high - across) > limit + 1e-9];
    if (!badLow && !badHigh) break;
    if (badLow) lo = trustedEnd(z, lo.at_m - STEP_M, -1, total, stretch.footprint[0], settings);
    if (badHigh) hi = trustedEnd(z, hi.at_m + STEP_M, 1, total, stretch.footprint[1], settings);
  }
  return { ...stretch, lo, hi };
}

/**
 * ways: the graded ground ways ({ source_key, line, width_m }); features:
 * readOsmFeatures'; structures: findStructures'; widthOf(feature): a
 * structure way's width in metres; survey(x, y): the bare-earth survey
 * (null without data); limits: { grade_change, grade_change_base_m } (the
 * road's, pavement-ways.mjs DEFAULT_LIMITS). Returns Map source key →
 * [{ from_m, to_m, kind: "under" | "mouth", by: [structure source keys],
 * footprint: [from, to] (the structures' own reach along the way), ends:
 * [low, high] each { at_m, end: "open" | "way" | "none" | "mouth" },
 * read_m (how far beyond an open end its grade is read, to carry it to a
 * way's end: its run of open ground) }],
 * each way's stretches sorted and merged. A mouth whose survey is open
 * ground at once has no stretch.
 */
export function coveredStretches(ways, features, structures, widthOf, survey, limits) {
  const settings = { base: limits.grade_change_base_m, limit: limits.grade_change };
  // A tunnel, or a tube's way (structures.mjs reason "tube": in the hill, docs/STRUCTURES.md, A tube), covers nothing.
  const decks = features.filter((f) => f.line && f.line.length >= 2 && structures.ways.has(f.source_key) && !["tunnel", "tube"].includes(structures.ways.get(f.source_key)));
  // A tunnel's or a tube's way: a ground way ending on its node meets it at a mouth (a tube's too: the survey
  // over the road's first metres is the hillside over the headwall; review F2, 2026-12-10).
  const BORED = ["tunnel", "tube"];
  const tunnelNodes = new Set(features.filter((f) => f.line && BORED.includes(structures.ways.get(f.source_key))).flatMap((f) => f.line.map((p) => `${p[0]},${p[1]}`)));
  const out = new Map();
  for (const way of ways) {
    const { line } = way;
    const S = along(line);
    const total = S.at(-1);
    const z = (s) => (s < 0 || s > total ? null : survey(...pointOn(line, S, s)));
    const found = [];
    for (let e = 1; e < line.length; e += 1) {
      const [p, q] = [line[e - 1], line[e]];
      const d = [q[0] - p[0], q[1] - p[1]];
      const length = Math.hypot(...d);
      if (length === 0) continue;
      for (const deck of decks) {
        for (let k = 1; k < deck.line.length; k += 1) {
          const [a, b] = [deck.line[k - 1], deck.line[k]];
          const f = [b[0] - a[0], b[1] - a[1]];
          const den = d[0] * f[1] - d[1] * f[0];
          if (den === 0) continue;
          const t = ((a[0] - p[0]) * f[1] - (a[1] - p[1]) * f[0]) / den;
          const u = ((a[0] - p[0]) * d[1] - (a[1] - p[1]) * d[0]) / den;
          // Between the nodes of both: a way that ends on the structure is not under it.
          if (!(t > 0 && t < 1 && u > 0 && u < 1)) continue;
          const sine = Math.abs(den) / (length * Math.hypot(...f));
          const half = widthOf(deck) / 2;
          const reach = Math.min(half / sine, MAX_SKEW * half);
          const s = S[e - 1] + t * length;
          const footprint = [Math.max(0, s - reach), Math.min(total, s + reach)];
          found.push({ footprint, lo: { at_m: footprint[0] }, hi: { at_m: footprint[1] }, kind: "under", by: [deck.source_key] });
        }
      }
    }
    for (const [end, p] of [["start", line[0]], ["end", line.at(-1)]]) {
      if (!tunnelNodes.has(`${p[0]},${p[1]}`) || structures.ways.has(way.source_key)) continue;
      const tunnels = features.filter((f) => f.line && BORED.includes(structures.ways.get(f.source_key)) && f.line.some((x) => x[0] === p[0] && x[1] === p[1])).map((f) => f.source_key);
      found.push(end === "start"
        ? { footprint: [0, 0], lo: { at_m: 0, end: "mouth" }, hi: { at_m: 0 }, kind: "mouth", by: tunnels }
        : { footprint: [total, total], lo: { at_m: total }, hi: { at_m: total, end: "mouth" }, kind: "mouth", by: tunnels });
    }
    if (found.length === 0) continue;
    // Widen, merge what overlaps, and widen the merged again until none do.
    let stretches = found;
    for (;;) {
      stretches = stretches.map((r) => widen(z, r, total, settings)).sort((x, y) => x.lo.at_m - y.lo.at_m);
      const merged = [];
      for (const r of stretches) {
        const last = merged.at(-1);
        if (last && r.lo.at_m <= last.hi.at_m) {
          if (r.hi.at_m > last.hi.at_m || r.hi.end === "mouth") last.hi = r.hi;
          last.footprint = [Math.min(last.footprint[0], r.footprint[0]), Math.max(last.footprint[1], r.footprint[1])];
          last.by = [...new Set([...last.by, ...r.by])].sort();
          if (r.kind === "mouth") last.kind = "mouth";
          last.merged = true;
        } else merged.push({ ...r, by: [...r.by] });
      }
      const again = merged.some((r) => r.merged);
      stretches = merged.map(({ merged: _, ...r }) => r);
      if (!again) break;
    }
    const kept = stretches.filter((r) => r.hi.at_m > r.lo.at_m).map((r) => ({ from_m: r.lo.at_m, to_m: r.hi.at_m, kind: r.kind, by: r.by, footprint: r.footprint, ends: [r.lo, r.hi], read_m: RUN_BASES * settings.base }));
    if (kept.length > 0) out.set(way.source_key, kept);
  }
  return out;
}

/**
 * What a covered stretch leaves unsolved, or null: an end with no open
 * ground within MAX_WIDEN_M, no open ground on the way at all, or a stretch
 * longer than COVER_LIMIT_M.
 */
export function coveredProblem(stretch, total) {
  const [lo, hi] = stretch.ends;
  const length = stretch.to_m - stretch.from_m;
  const none = stretch.ends.filter((e) => e.end === "none");
  if (none.length) return `no open ground within ${MAX_WIDEN_M} m of the structure at ${none.map((e) => `${Math.round(e.at_m * 10) / 10} m`).join(" and ")} along the way: the survey there was read as the road's ground`;
  if (stretch.from_m <= 0 && stretch.to_m >= total && lo.end !== "open" && hi.end !== "open") return "no open ground on the way: the way is shorter than the stretch and its run of open ground, and keeps its survey";
  if (length > COVER_LIMIT_M) return `longer than ${COVER_LIMIT_M} m`;
  return null;
}

/**
 * The ground the fit reads along a way with covered stretches: survey(x, y)
 * outside them; inside, the survey at the stretch's ends at the point's own
 * offset from the centre line, interpolated along the way (or carried on
 * from beyond the stretch at a way's end). The survey where a stretch has
 * no ground at either end (coveredProblem names it).
 */
export function coveredElevation(line, stretches, survey) {
  const S = along(line);
  const total = S.at(-1);
  // The nearest point of the line: { s, off (signed, to the left) }.
  const locate = (p) => {
    let best = null;
    for (let k = 1; k < line.length; k += 1) {
      const [a, b] = [line[k - 1], line[k]];
      const d = [b[0] - a[0], b[1] - a[1]];
      const l2 = d[0] ** 2 + d[1] ** 2;
      if (l2 === 0) continue;
      const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * d[0] + (p[1] - a[1]) * d[1]) / l2));
      const x = [a[0] + t * d[0], a[1] + t * d[1]];
      const dist = Math.hypot(p[0] - x[0], p[1] - x[1]);
      if (!best || dist < best.dist) best = { dist, s: S[k - 1] + t * Math.sqrt(l2), off: (d[0] * (p[1] - a[1]) - d[1] * (p[0] - a[0])) / Math.sqrt(l2) };
    }
    return best;
  };
  return (x, y) => {
    const here = survey(x, y);
    const at = locate([x, y]);
    if (!at) return here;
    const stretch = stretches.find((r) => at.s >= r.from_m && at.s <= r.to_m);
    if (!stretch) return here;
    const read = (s) => survey(...pointOn(line, S, s, at.off));
    let value;
    if (stretch.from_m > 0 && stretch.to_m < total) {
      const [za, zb] = [read(stretch.from_m), read(stretch.to_m)];
      value = za == null || zb == null ? null : za + ((at.s - stretch.from_m) / (stretch.to_m - stretch.from_m)) * (zb - za);
    } else if (stretch.from_m > 0 || stretch.to_m < total) {
      // At a way's end: the grade beyond the stretch, carried on.
      const far = stretch.read_m ?? 8;
      const [edge, beyond] = stretch.from_m > 0 ? [stretch.from_m, Math.max(0, stretch.from_m - far)] : [stretch.to_m, Math.min(total, stretch.to_m + far)];
      const [ze, zb] = [read(edge), read(beyond)];
      value = ze == null || zb == null || edge === beyond ? null : ze + ((at.s - edge) / (beyond - edge)) * (zb - ze);
    }
    return value ?? here;
  };
}

/**
 * The survey coveredElevation reads for a way's stretches, as plain data:
 * the grid heights round each stretch's ends, and round the places beyond
 * them it carries a grade on from, across the way (`width_m` either side of
 * the centre line, twice the drawn half width). A change in them moves the
 * whole stretch, wherever along it a height is asked for.
 */
export function coveredReads(line, stretches, width_m, gridM, survey) {
  const S = along(line);
  const heights = [];
  for (const { from_m, to_m, read_m } of stretches) for (const s of [from_m - read_m, from_m, to_m, to_m + read_m]) {
    const at = Math.max(0, Math.min(S.at(-1), s));
    const [a, b] = [pointOn(line, S, at, width_m), pointOn(line, S, at, -width_m)];
    for (let i = Math.floor(Math.min(a[0], b[0]) / gridM); i <= Math.floor(Math.max(a[0], b[0]) / gridM) + 1; i += 1) for (let j = Math.floor(Math.min(a[1], b[1]) / gridM); j <= Math.floor(Math.max(a[1], b[1]) / gridM) + 1; j += 1) heights.push(survey(i * gridM, j * gridM));
  }
  return heights;
}
