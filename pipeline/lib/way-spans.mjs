// Long runs cut into spans that are fitted independently (docs/GRADING.md,
// Spans and joints). A run fitted whole couples every height along it, so
// an edit at one end of a highway could move every street that meets it.
// Cut, the run is a row of spans with a joint between each two:
//
// - a joint is a short strip of the road, fitted before any span with
//   CONTEXT_M of the same road either side of it. The context is read, and
//   not drawn. The joint depends on what lies in that reach alone;
// - a span runs over the joints at its ends, which are its hosts. It reads
//   the limits on over them, so a change of grade across the seam is held
//   as anywhere else. It never reads the span beyond.
//
// So a change in a span moves that span, and the joints whose context it
// lies in, and through a joint the span beyond it, and no further along the
// road. Where a run is cut depends on its own line and the roads it gives
// way to within reach of the cut: a road added elsewhere, or one it hosts,
// moves no cut here.

import { DEFAULT_LIMITS, classRank } from "./pavement-ways.mjs";
import { distance, lerp } from "./way-geometry.mjs";

// Runs are cut near each line of a plan grid this far apart that they
// cross: the x lines where the road heads mostly along x, the y lines
// elsewhere. A road that follows a grid line crosses the other family, and
// is not cut again and again along the one it follows.
const PITCH_M = 256;
// How far along the road a cut may move from the line to a clear place.
const SLIDE_M = 60;
const STEP_M = 2;
// The road either side of a joint that its fit reads. The influence of a
// survey height falls off along the fit: at 40 m a crossing fitted apart
// from the road beyond it differed by 0.2 mm on a trial road.
export const CONTEXT_M = 40;
// A joint stays this far from a node where its road gives way to another.
const CLEAR_M = 10;
// Clearance beyond this is no better.
const ENOUGH_M = 25;

// The joint's length either side of its middle. A reading of the change of
// grade in it reaches the base length either way, so at two base lengths
// and a station's step either end, each reading touches one span at most.
const halfOf = (base) => base + 2;

// Where a cut falls is rounded to this, far below what the drawing tells
// apart (ON_EDGE_M): a place read off the road's length from its start
// carries that length's rounding, and an edit there would show here.
const GRAIN = 2 ** 30;
const settled = (p) => p.map((v) => Math.round(v * GRAIN) / GRAIN);

const reversedLine = (line, reversed) => (reversed ? line.toReversed() : line);

// A run's line: its points, each with its arc, each segment's part, and
// each part's arcs [from, to] along the run.
function measured(run, lines) {
  const [points, arc, segPart, spans] = [[], [], [], []];
  run.parts.forEach(({ way, reversed }, k) => {
    const from = arc.at(-1) ?? 0;
    reversedLine(lines[way], reversed).forEach((p, i) => {
      if (k > 0 && i === 0) return;
      arc.push(points.length ? arc.at(-1) + distance(points.at(-1), p) : 0);
      if (points.length) segPart.push(k);
      points.push(p);
    });
    spans.push([from, arc.at(-1)]);
  });
  return { points, arc, segPart, spans };
}

// The last point at or before arc s.
function indexAt(arc, s) {
  let [lo, hi] = [0, arc.length - 2];
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (arc[mid] <= s) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

const placeAt = ({ points, arc }, s) => {
  const i = indexAt(arc, s);
  return lerp(points[i], points[i + 1], (s - arc[i]) / (arc[i + 1] - arc[i]));
};

// Where to cut a run: the middles of its joints, as arcs along it.
function cutsOf(line, givesWay, widths, half) {
  const { points, arc, segPart, spans } = line;
  const reach = half + CONTEXT_M;
  const total = arc.at(-1);
  if (total < 2 * reach) return [];
  // A corner's stations turn over its reach (way-ribbon.mjs, fans), and a
  // joint ends square: no corner turns within a station's step of an end.
  const blocked = [];
  const nodes = [];
  for (let i = 1; i + 1 < points.length; i += 1) {
    const [u, v] = [[points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]], [points[i + 1][0] - points[i][0], points[i + 1][1] - points[i][1]]];
    const turn = Math.abs(Math.atan2(u[0] * v[1] - u[1] * v[0], u[0] * v[0] + u[1] * v[1]));
    blocked.push([arc[i], (Math.max(widths[segPart[i - 1]], widths[segPart[i]]) / 2) * Math.tan(turn / 2) + 1]);
    if (givesWay(points[i])) nodes.push(arc[i]);
  }
  const candidate = (s) => {
    if (s < reach || s > total - reach) return null;
    const [from, to] = spans[segPart[indexAt(arc, s)]];
    if (s - half < from + 1 || s + half > to - 1) return null;
    if (blocked.some(([at, by]) => Math.abs(at - (s - half)) < by || Math.abs(at - (s + half)) < by)) return null;
    const clear = nodes.reduce((least, at) => Math.min(least, Math.abs(at - s) - half), ENOUGH_M);
    return clear < CLEAR_M ? null : clear;
  };
  const found = [];
  for (let i = 0; i + 1 < points.length; i += 1) {
    const [a, b] = [points[i], points[i + 1]];
    const axis = Math.abs(b[0] - a[0]) >= Math.abs(b[1] - a[1]) ? 0 : 1;
    const [low, high] = [Math.min(a[axis], b[axis]), Math.max(a[axis], b[axis])];
    for (let k = Math.floor(low / PITCH_M) + 1; k * PITCH_M <= high; k += 1) {
      const line = arc[i] + ((k * PITCH_M - a[axis]) / (b[axis] - a[axis])) * (arc[i + 1] - arc[i]);
      let best = null;
      for (let d = 0; d <= SLIDE_M; d += STEP_M) for (const s of d ? [line - d, line + d] : [line]) {
        const clear = candidate(s);
        if (clear === null) continue;
        // A place decides a tie, never which way round the run is walked:
        // roads elsewhere can turn it.
        const [score, at] = [Math.round((clear - d / 4) * 1e6) / 1e6, placeAt({ points, arc }, s)];
        if (!best || score > best.score || (score === best.score && (at[0] - best.at[0] || at[1] - best.at[1]) < 0)) best = { s, score, at };
      }
      if (best) found.push(best);
    }
  }
  // Of two cuts whose contexts would meet the better goes ahead, decided
  // between the two alone. A place decides a tie.
  const better = (p, q) => p.score - q.score || q.at[0] - p.at[0] || q.at[1] - p.at[1];
  return found.filter((p) => !found.some((q) => q !== p && Math.abs(q.s - p.s) < 2 * reach && better(q, p) > 0))
    .sort((p, q) => p.s - q.s).filter((p, i, all) => !i || p.s - all[i - 1].s >= 2 * reach).map(({ s }) => s);
}

/**
 * The runs of `joined` (joinRuns over `ways`, in key order) cut into spans
 * and joints. Returns { ways, own, inserted, joints }:
 * ways: what the fit draws and reads, each a stretch of a mapped way { ...way,
 *   line, from_m (where it starts along the way) }: `own` of them in key
 *   order, then the joints' contexts, which no run is made of;
 * inserted: the points put in to end a stretch, "x,y": no node of the map;
 * joints: [{ way (the joint's own stretch), over (the two spans' stretches
 *   that run over it), context (a run's parts), middle, half }].
 */
export function cutRuns(ways, joined, base = DEFAULT_LIMITS.grade_change_base_m) {
  const half = halfOf(base);
  // Each node's runs: whether each passes through it or ends there, and the
  // lowest key of its ways there. A run's lowest anywhere hangs on how far
  // it is followed, and a block follows it no farther than its ring.
  const at = new Map();
  const level = joined.runs.map((run) => classRank(ways[run.parts[0].way]));
  joined.runs.forEach((run, r) => {
    const { points, segPart } = measured(run, joined.lines);
    points.forEach((p, i) => {
      const node = `${p[0]},${p[1]}`;
      if (!at.has(node)) at.set(node, []);
      const key = Math.min(...[segPart[i - 1], segPart[i]].filter((k) => k !== undefined).map((k) => run.parts[k].way));
      at.get(node).push({ r, key, passes: run.cyclic || (i > 0 && i + 1 < points.length) });
    });
  });
  // Whether run r, passing through a node, gives way there: to a higher
  // class, or to a road of its class that passes too and has the lower key
  // there. A road it hosts never moves its cuts.
  const givesWay = (r) => (p) => {
    const here = at.get(`${p[0]},${p[1]}`);
    const own = Math.min(...here.filter((entry) => entry.r === r).map(({ key }) => key));
    return here.some((other) => other.r !== r && (level[other.r] < level[r] || (level[other.r] === level[r] && other.passes && other.key < own)));
  };
  const inserted = new Set();
  const drawn = [];
  const contexts = [];
  const joints = [];
  // Each span's stretch that runs over a joint -> the joints' stretches.
  const runsOver = new Map();
  const whole = new Set(ways.keys());
  for (const [r, run] of joined.runs.entries()) {
    const line = measured(run, joined.lines);
    const cuts = cutsOf(line, givesWay(r), run.parts.map(({ way }) => ways[way].width_m), half);
    // Round a closed road one cut parts nothing.
    if (cuts.length < (run.cyclic ? 2 : 1)) continue;
    for (const { way } of run.parts) whole.delete(way);
    const put = new Map();
    const pointAt = (s) => {
      if (!put.has(s)) put.set(s, settled(placeAt(line, s)));
      return put.get(s);
    };
    // The stretches of the run's ways from arc s0 to s1, with a vertex at
    // each of `stops` between, each stretch in its way's own direction.
    const stretch = (s0, s1, stops) => run.parts.flatMap(({ way, reversed }, k) => {
      const [from, to] = line.spans[k];
      const [a, b] = [Math.max(from, s0), Math.min(to, s1)];
      if (!(b > a)) return [];
      const inner = line.points.map((p, i) => [line.arc[i], p]).filter(([s]) => s > a && s < b);
      const ends = [a, b].map((s) => [s, s === from || s === to ? line.points[line.arc.indexOf(s)] : pointAt(s)]);
      const stop = stops.filter((s) => s > a && s < b).map((s) => [s, pointAt(s)]);
      const points = [...ends, ...inner, ...stop].sort((p, q) => p[0] - q[0]).map(([, p]) => p);
      return [{ from: a, to: b, part: { reversed }, way: { ...ways[way], line: reversedLine(points, reversed), from_m: (ways[way].from_m ?? 0) + (reversed ? to - b : a - from) } }];
    });
    const strips = cuts.map((s) => [s - half, s + half]);
    for (const [a, b] of strips) for (const s of [a, b]) inserted.add(pointAt(s).join());
    const total = line.arc.at(-1);
    // Each span from its first joint's start to its last joint's end.
    // Round a closed road the last span runs on to the first joint.
    const spans = [];
    if (!run.cyclic) spans.push([[0, strips[0][1]]]);
    for (let i = 0; i + 1 < strips.length; i += 1) spans.push([[strips[i][0], strips[i + 1][1]]]);
    if (run.cyclic) spans.push([[strips.at(-1)[0], total], [0, strips[0][1]]]);
    else spans.push([[strips.at(-1)[0], total]]);
    const pieces = spans.flatMap((span) => span.flatMap(([a, b]) => stretch(a, b, strips.flat())));
    drawn.push(...pieces.map(({ way }) => way));
    strips.forEach(([a, b], i) => {
      const [strip] = stretch(a, b, []);
      drawn.push(strip.way);
      for (const piece of pieces) if (piece.from <= a && piece.to >= b) runsOver.set(piece.way, [...(runsOver.get(piece.way) ?? []), strip.way]);
      // Walked the way the joint's own road is drawn, whichever way round the run goes.
      const along = stretch(a - CONTEXT_M, b + CONTEXT_M, [a, b]);
      const context = strip.part.reversed ? along.toReversed().map((c) => ({ ...c, part: { ...c.part, reversed: !c.part.reversed } })) : along;
      joints.push({ way: strip.way, context: context.map(({ way, part }) => ({ way: contexts.push(way) - 1, ...part })), middle: pointAt(cuts[i]), half });
    });
  }
  drawn.push(...[...whole].map((way) => ({ from_m: 0, ...ways[way] })));
  // In key order, a way's stretches along it. A joint starts within the
  // stretch before it and is the shorter.
  const rank = new Map(ways.map((way, i) => [way.source_key, i]));
  drawn.sort((p, q) => rank.get(p.source_key) - rank.get(q.source_key) || p.from_m - q.from_m || p.line.length - q.line.length);
  const index = new Map(drawn.map((way, i) => [way, i]));
  const overs = new Map(joints.map(({ way }) => [way, []]));
  for (const [way, stops] of runsOver) for (const strip of stops) overs.get(strip).push(index.get(way));
  return {
    ways: [...drawn, ...contexts],
    own: drawn.length,
    inserted,
    joints: joints.map((joint) => ({ ...joint, way: index.get(joint.way), over: overs.get(joint.way), context: joint.context.map((part) => ({ ...part, way: drawn.length + part.way })) })),
  };
}
