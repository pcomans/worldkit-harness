// The ribbons the fit along each way works on and the check measures
// (docs/GRADING.md, The ribbon): ways of one class joined end to end into
// runs, and each run's stations with their straight cross-sections.
//
// A run is a polyline, the ways' OSM polylines unchanged, with stations at
// every vertex and evenly between. Each station has a cross-section, a
// straight line from the left edge through the centre line to the right
// edge: perpendicular to the way, along the bisector at a corner. At a
// corner the inner edge is the mitre point (where the two segments' inner
// edges meet) and the cross-sections near it turn to pass through it; the
// outer edge stays at the half width, so the strip never reaches beyond the
// mapped width or past an end node. Between two stations (a cell) the strip
// is drawn in triangles (way-clip.mjs).

import { DEFAULT_LIMITS, classRank } from "./pavement-ways.mjs";

// The default base length of the check's change of grade (docs/GRADING.md,
// The check): stations are spaced by it, and spots joined within it.
export const SPAN_M = DEFAULT_LIMITS.grade_change_base_m;

// Stations are no further apart than the terrain grid, and at least four to
// a span: a steady vertical curve of radius R drawn with stations Δ apart
// reads within Δ² / (4 SPAN R) of SPAN / R (docs/GRADING.md, Constants).
const stationSpacing = (gridM) => Math.min(gridM, SPAN_M / 4);

// No step of any line of a drawn ribbon is shorter than half the station
// spacing: a station closer than that to its neighbour is dropped, as is a
// way's end that close to its host's edge (docs/GRADING.md, Spacing).
export const minimumSpacing = (gridM) => stationSpacing(gridM) / 2;

// A segment a whole number of spacings long, to within rounding, takes that
// many intervals, not one more.
const ROUNDING_FRACTION = 1e-9;

const cross = (a, b) => a[0] * b[1] - a[1] * b[0];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1]];
const unit = (v) => {
  const length = Math.hypot(v[0], v[1]);
  return [v[0] / length, v[1] / length];
};
const samePoint = (p, q) => p[0] === q[0] && p[1] === q[1];

export function cleanLine(line) {
  const out = [line[0]];
  for (const p of line.slice(1)) if (!samePoint(p, out.at(-1))) out.push(p);
  return out;
}

// Ways (in key order, each { line, width_m, road_class }) joined end to end
// where ways of one class end at the same node: the ends of a class at a
// node are paired, the two that continue each other most nearly straight
// first; the ends in `apart` ("way,end", end 0 or 1, each mapped to the end
// it was cut from) are not paired, and no end is at a point in `inserted`,
// where a stretch of a way ends and no node is (way-spans.mjs). Returns { runs: [{ parts: [{ way,
// reversed }], cyclic, cut (the end each of its ends was cut from, or
// undefined) }] in the order of their first way, lines (each way's
// line without repeated points), empty (ways with no length), and through
// (for each node key "x,y", the ways whose run passes through it: an inner
// vertex of the way, or an end paired with another).
export function joinRuns(ways, apart = new Map(), inserted = new Set()) {
  const lines = ways.map((way) => cleanLine(way.line));
  const empty = [];
  const ends = new Map();
  const through = new Map();
  const passes = (key, way) => {
    if (inserted.has(key)) return;
    if (!through.has(key)) through.set(key, new Set());
    through.get(key).add(way);
  };
  lines.forEach((line, way) => {
    if (line.length < 2) {
      empty.push(way);
      return;
    }
    for (const p of line.slice(1, -1)) passes(`${p[0]},${p[1]}`, way);
    for (const end of [0, 1]) {
      const [p, q] = end === 0 ? [line[0], line[1]] : [line.at(-1), line.at(-2)];
      const key = `${p[0]},${p[1]}`;
      if (inserted.has(key)) continue;
      if (!ends.has(key)) ends.set(key, []);
      ends.get(key).push({ way, end, out: unit(sub(q, p)) });
    }
  });
  const partner = new Map();
  for (const [key, list] of ends) {
    const pairs = [];
    for (let i = 0; i < list.length; i += 1) {
      for (let j = i + 1; j < list.length; j += 1) if (classRank(ways[list[i].way]) === classRank(ways[list[j].way]) && ![list[i], list[j]].some((e) => apart.has(`${e.way},${e.end}`))) pairs.push([list[i].out[0] * list[j].out[0] + list[i].out[1] * list[j].out[1], i, j]);
    }
    pairs.sort((x, y) => x[0] - y[0] || x[1] - y[1] || x[2] - y[2]);
    const used = new Set();
    for (const [, i, j] of pairs) {
      if (used.has(i) || used.has(j)) continue;
      used.add(i).add(j);
      partner.set(`${list[i].way},${list[i].end}`, list[j]);
      partner.set(`${list[j].way},${list[j].end}`, list[i]);
      passes(key, list[i].way);
      passes(key, list[j].way);
    }
  }
  const runs = [];
  const visited = new Uint8Array(ways.length);
  for (let start = 0; start < ways.length; start += 1) {
    if (visited[start] || lines[start].length < 2) continue;
    // Back to the run's first way, entered at its end `entry`, or round a
    // cycle to `start` again.
    let [way, entry, cyclic] = [start, 0, false];
    for (;;) {
      const before = partner.get(`${way},${entry}`);
      if (!before) break;
      if (before.way === start && before.end === 1) {
        [way, entry, cyclic] = [start, 0, true];
        break;
      }
      [way, entry] = [before.way, 1 - before.end];
    }
    const parts = [];
    const first = { way, entry };
    for (;;) {
      visited[way] = 1;
      parts.push({ way, reversed: entry === 1 });
      const next = partner.get(`${way},${1 - entry}`);
      if (!next || (next.way === first.way && next.end === first.entry)) break;
      [way, entry] = [next.way, next.end];
    }
    const last = parts.at(-1);
    runs.push({ parts, cyclic, cut: [apart.get(`${parts[0].way},${parts[0].reversed ? 1 : 0}`), apart.get(`${last.way},${last.reversed ? 0 : 1}`)] });
  }
  return { runs, lines, empty, through };
}

// The run's centre line: its points, the way of each segment, the arc of
// each segment's ends along its way's own polyline, and the half width at
// each vertex (the narrower of the two ways at a joint).
function runLine(run, ways, lines) {
  const points = [];
  const segWay = [];
  const segArc = [];
  const hw = [];
  run.parts.forEach(({ way, reversed }, k) => {
    const line = reversed ? [...lines[way]].reverse() : lines[way];
    const own = ways[way].width_m / 2;
    const arcs = [0];
    for (let i = 1; i < line.length; i += 1) arcs.push(arcs[i - 1] + Math.hypot(line[i][0] - line[i - 1][0], line[i][1] - line[i - 1][1]));
    const at = (i) => (reversed ? arcs.at(-1) - arcs[i] : arcs[i]);
    if (k > 0) hw[hw.length - 1] = Math.min(hw.at(-1), own);
    for (let i = k > 0 ? 1 : 0; i < line.length; i += 1) {
      points.push(line[i]);
      hw.push(own);
      if (i > 0) {
        segWay.push(way);
        segArc.push([at(i - 1), at(i)]);
      }
    }
  });
  if (run.cyclic) {
    points.pop();
    hw[0] = Math.min(hw[0], hw.pop());
  }
  return { points, segWay, segArc, hw };
}

// The stretches of ways a run's segments cover: [{ way, from_m, to_m }]
// along each way's own polyline, one per way.
function spansOf(segments, segWay, segArc) {
  const spans = new Map();
  for (const k of segments) {
    const [a, b] = segArc[k];
    const span = spans.get(segWay[k]) ?? { way: segWay[k], from_m: Infinity, to_m: -Infinity };
    span.from_m = Math.min(span.from_m, a, b);
    span.to_m = Math.max(span.to_m, a, b);
    spans.set(segWay[k], span);
  }
  return [...spans.values()].sort((x, y) => x.way - y.way || x.from_m - y.from_m);
}

// A run that turns back within its width between vertices from..to
// (indices past the end on a cyclic run): the segments touching them are
// listed, and the rest drawn either side.
class Unbuildable extends Error {
  constructor(reason, from, to) {
    super(reason);
    this.from = from;
    this.to = to;
  }
}

// The run's stations, in pieces: where the run turns back within its width,
// the vertices of that turn are left out and the run goes on either side of
// them as pieces of its own (each gap listed with the reason). Returns
// { pieces: [{ cyclic, stations, spans, segments, without }], gaps: [{ spans,
// reason, at }] }: each station { c, L, R, way, fan, corner (the fan of
// corners it is in, { a, b, tIn, tOut }: its first and last vertex and how
// far its reach runs back from a and on from b; or null), vertex (its
// vertex, or −1), k (its segment) }, spaced (see spaced); spans the stretches of ways
// (spansOf) a piece or a gap covers; segments each segment's ends and its
// way's half width. A vertex whose station spacing drops is a gap too.
export function runPieces(run, ways, lines, gridM) {
  const { points, segWay, segArc, hw } = runLine(run, ways, lines);
  // At an end cut from another way's (a joint, way-order.mjs): that way's
  // next point and half width.
  const cut = (run.cut ?? []).map((key) => {
    if (!key) return null;
    const [way, end] = key.split(",").map(Number);
    return { next: end === 0 ? lines[way][1] : lines[way].at(-2), half: ways[way].width_m / 2 };
  });
  const floor = minimumSpacing(gridM);
  const visit = (out, P, sw, sa, h, cyclic, ends = cut) => {
    // The polyline Q (its segments' ways qw and arcs qa, its vertices' half
    // widths qh) without its vertices from..to (from = to + 1: segment to
    // alone), the segments touching them listed with the reason, at `at`;
    // the vertices either side drawn as open polylines, an end's half width
    // its own segment's.
    const omit = (into, reason, [Q, qw, qa, qh], from, to, at = Q.at(from % Q.length)) => {
      const n = Q.length;
      const mod = (i) => ((i % n) + n) % n;
      const touched = [];
      for (let k = from - 1; k <= to; k += 1) if (cyclic || (k >= 0 && k < n - 1)) touched.push(mod(k));
      into.gaps.push({ spans: spansOf(touched, qw, qa), reason, at });
      const open = (indices) => {
        if (indices.length < 2) return;
        const segs = indices.slice(0, -1).map((v) => qw[v]);
        const arcs = indices.slice(0, -1).map((v) => qa[v]);
        const halves = indices.map((v) => qh[v]);
        halves[0] = ways[segs[0]].width_m / 2;
        halves[halves.length - 1] = ways[segs.at(-1)].width_m / 2;
        visit(into, indices.map((v) => Q[v]), segs, arcs, halves, false, [indices[0] === 0 && ends[0], indices.at(-1) === n - 1 && ends[1]]);
      };
      const range = (a, b) => Array.from({ length: Math.max(0, b - a + 1) }, (_, k) => mod(a + k));
      if (cyclic) open(range(to + 1, from - 1 + n));
      else {
        open(range(0, from - 1));
        open(range(to + 1, n - 1));
      }
      return into;
    };
    const line = [P, sw, sa, h];
    try {
      const all = stationsOf(P, sw, h, cyclic, ways, gridM, ends);
      const stations = spaced(all, cyclic, floor);
      // without(reason, a, b): the piece again without its stretch from its
      // station a on to its station b (none given: the whole piece), as {
      // pieces, gaps }, for ground drawn faulty (way-fit.mjs). A station not
      // at a vertex is made one first, so that only the stretch between
      // them is left out. The same fault gives the same pieces, so a run
      // drawn again draws them again (way-fit.mjs).
      const memo = new Map();
      const without = (reason, a, b) => {
        const key = `${reason} ${stations.indexOf(a)} ${stations.indexOf(b)}`;
        if (!memo.has(key)) memo.set(key, a ? stretchOmitted(reason, a, b) : omit({ pieces: [], gaps: [] }, reason, line, 0, P.length - 1));
        return memo.get(key);
      };
      const stretchOmitted = (reason, ...ends) => {
        const n = P.length;
        // A stretch that would end in a corner's fan takes the whole fan
        // and the minimum step beyond it: a piece ending inside the fan
        // could not turn the corner within its width, or would reach across
        // the other's ground, and two ending where its reach does would
        // meet at the fan's point.
        const length = (k) => Math.hypot(P[(k + 1) % n][0] - P[k][0], P[(k + 1) % n][1] - P[k][1]);
        const along = (k, t) => (t >= length(k) ? { c: P[(k + 1) % n], vertex: (k + 1) % n } : t <= 0 ? { c: P[k], vertex: k } : { c: [P[k][0] + ((P[(k + 1) % n][0] - P[k][0]) * t) / length(k), P[k][1] + ((P[(k + 1) % n][1] - P[k][1]) * t) / length(k)], k, vertex: -1 });
        const [a, b] = ends.map((s, i) => {
          if (!s.corner) return s;
          const { a: first, b: last, tIn, tOut } = s.corner;
          return i ? along(last, tOut + floor) : along((first - 1 + n) % n, length((first - 1 + n) % n) - tIn - floor);
        });
        const place = (s) => (s.vertex >= 0 ? { s, k: s.vertex, t: 0 } : { s, k: s.k, t: Math.hypot(s.c[0] - P[s.k][0], s.c[1] - P[s.k][1]) });
        const [A, B] = [place(a), place(b)];
        const before = (x, y) => x.k < y.k || (x.k === y.k && x.t < y.t);
        const [Q, qw, qa, qh] = [[...P], [...sw], [...sa], [...h]];
        // The later first, so that the earlier's index stands.
        for (const x of before(A, B) ? [B, A] : [A, B]) {
          if (x.t === 0) continue;
          const [s0, s1] = sa[x.k];
          const arc = s0 + ((s1 - s0) * x.t) / Math.hypot(P[(x.k + 1) % n][0] - P[x.k][0], P[(x.k + 1) % n][1] - P[x.k][1]);
          Q.splice(x.k + 1, 0, x.s.c);
          qw.splice(x.k + 1, 0, sw[x.k]);
          qa.splice(x.k, 1, [qa[x.k][0], arc], [arc, qa[x.k][1]]);
          qh.splice(x.k + 1, 0, ways[sw[x.k]].width_m / 2);
        }
        const index = (x, y) => x.k + (x.t > 0 ? 1 : 0) + (y.t > 0 && before(y, x) ? 1 : 0);
        const [from, to] = [index(A, B) + 1, index(B, A) - 1];
        return omit({ pieces: [], gaps: [] }, reason, [Q, qw, qa, qh], from, to < from - 1 ? to + Q.length : to, a.c);
      };
      out.pieces.push({ cyclic, stations, spans: spansOf(Array.from({ length: sw.length }, (_, k) => k), sw, sa), segments: sw.map((way, k) => [P[k], P[(k + 1) % P.length], ways[way].width_m / 2]), without });
      // A vertex whose station spacing drops: the ribbon cuts that corner,
      // tighter than its width allows; the segments either side are listed.
      // (A piece left with one station is not drawn at all, and is listed
      // as shorter than the minimum step.)
      const kept = new Set(stations);
      for (const station of stations.length > 1 ? all : []) {
        if (station.vertex < 0 || kept.has(station)) continue;
        const v = station.vertex;
        out.gaps.push({ spans: spansOf([v - 1, v].filter((k) => cyclic || (k >= 0 && k < sw.length)).map((k) => (k + sw.length) % sw.length), sw, sa), reason: "turns tighter than its width", at: P[v] });
      }
    } catch (error) {
      if (!(error instanceof Unbuildable)) throw error;
      omit(out, error.message, line, error.from, error.to);
    }
  };
  const out = { pieces: [], gaps: [] };
  visit(out, points, segWay, segArc, hw, run.cyclic);
  return out;
}

function stationsOf(P, segWay, hwV, cyclic, ways, gridM, ends = []) {
  const n = P.length;
  const segCount = cyclic ? n : n - 1;
  const wrap = (i) => ((i % n) + n) % n;
  const seg = Array.from({ length: segCount }, (_, k) => {
    const [a, b] = [P[k], P[wrap(k + 1)]];
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const u = [(b[0] - a[0]) / len, (b[1] - a[1]) / len];
    return { a, len, u, n: [-u[1], u[0]], way: segWay[k] };
  });
  const segAt = (k) => seg[cyclic ? wrap(k) : k];
  const isCorner = (k) => cyclic || (k > 0 && k < n - 1);
  const turn = (k) => {
    const [u0, u1] = [segAt(k - 1).u, segAt(k).u];
    return Math.atan2(cross(u0, u1), u0[0] * u1[0] + u0[1] * u1[1]);
  };

  // Corner fans, in vertex order. A fan covers the vertices a..b (unrolled
  // past n on a cyclic run): one corner, or several whose inner edges meet
  // before the segments between them end. Its point M is where the inner
  // edges of the segment before a and the segment after b meet; tIn and
  // tOut are how far back from vertex a and on from vertex b M's foot lies
  // on those segments.
  let fans = [];
  for (let k = 0; k < n; k += 1) {
    if (!isCorner(k)) continue;
    const theta = turn(k);
    if (theta !== 0) fans.push({ a: k, b: k, side: Math.sign(theta) });
  }
  const place = (f) => {
    let total = 0;
    let half = Infinity;
    for (let k = f.a; k <= f.b; k += 1) {
      total += turn(k);
      half = Math.min(half, hwV[wrap(k)]);
    }
    if (f.side * total >= Math.PI || f.b - f.a >= n - 1) throw new Unbuildable("turns back within its width", f.a, f.b);
    const [s0, s1, pa, pb] = [segAt(f.a - 1), segAt(f.b), P[wrap(f.a)], P[wrap(f.b)]];
    if (f.a === f.b) [f.M, f.tIn] = mitre(pa, s0.u, s1.u, total, ways[s0.way].width_m / 2, ways[s1.way].width_m / 2);
    else {
      // Several corners': where the inner edges of the segments either side
      // meet, at the narrowest half width among them.
      const A0 = [pa[0] + f.side * half * s0.n[0], pa[1] + f.side * half * s0.n[1]];
      const A1 = [pb[0] + f.side * half * s1.n[0], pb[1] + f.side * half * s1.n[1]];
      const t = cross(sub(A1, A0), s1.u) / cross(s0.u, s1.u);
      [f.M, f.tIn] = [[A0[0] + t * s0.u[0], A0[1] + t * s0.u[1]], -t];
    }
    f.tOut = (f.M[0] - pb[0]) * s1.u[0] + (f.M[1] - pb[1]) * s1.u[1];
  };
  fans.forEach(place);
  // Merge until no fan reaches past its segments or into its neighbour.
  for (let changed = true; changed;) {
    changed = false;
    for (let i = 0; i < fans.length && !changed; i += 1) {
      const f = fans[i];
      const prev = fans.length > 1 || cyclic ? fans[(i - 1 + fans.length) % fans.length] : null;
      const next = fans.length > 1 || cyclic ? fans[(i + 1) % fans.length] : null;
      // The neighbour's vertex range unrolled next to f's.
      const before = prev && prev !== f ? (i === 0 ? { a: prev.a - n, b: prev.b - n } : prev) : null;
      const after = next && next !== f ? (i === fans.length - 1 ? { a: next.a + n, b: next.b + n } : next) : null;
      let take = null;
      if (f.tIn > segAt(f.a - 1).len) {
        if (!cyclic && f.a - 1 <= 0) throw new Unbuildable("turns back within its width at its start", 0, f.b);
        take = before && before.b === f.a - 1 ? [prev, before] : "back";
      } else if (f.tOut > segAt(f.b).len) {
        if (!cyclic && f.b + 1 >= n - 1) throw new Unbuildable("turns back within its width at its end", f.a, n - 1);
        take = after && after.a === f.b + 1 ? [next, after] : "on";
      } else if (after && after.a === f.b + 1 && next.side === f.side && f.tOut + next.tIn > segAt(f.b).len) {
        take = [next, after];
      }
      if (!take) continue;
      if (take === "back") f.a -= 1;
      else if (take === "on") f.b += 1;
      else {
        const [g, range] = take;
        if (g.side !== f.side) throw new Unbuildable("turns both ways within its width", Math.min(f.a, range.a), Math.max(f.b, range.b));
        [f.a, f.b] = [Math.min(f.a, range.a), Math.max(f.b, range.b)];
        fans = fans.filter((other) => other !== g);
      }
      if (f.a < 0) [f.a, f.b] = [f.a + n, f.b + n];
      place(f);
      fans.sort((x, y) => x.a - y.a);
      changed = true;
    }
  }

  // Stations: every vertex and evenly between, each segment divided evenly.
  const Δ = stationSpacing(gridM);
  const raw = [];
  for (let k = 0; k < segCount; k += 1) {
    const { a, u, len } = seg[k];
    const count = Math.ceil(len / Δ - ROUNDING_FRACTION);
    for (let i = 0; i < count; i += 1) {
      const t = (len * i) / count;
      raw.push({ c: i === 0 ? a : [a[0] + u[0] * t, a[1] + u[1] * t], k, t, vertex: i === 0 ? k : -1 });
    }
  }
  if (!cyclic) raw.push({ c: P[n - 1], k: n - 2, t: seg[n - 2].len, vertex: n - 1 });

  // A station is in a fan if it is one of its vertices, lies on a segment
  // between them, or lies within tIn of vertex a on the segment before or
  // within tOut of vertex b on the segment after. A station in fans on both
  // sides is dropped; a vertex there cannot be.
  const inFan = (station, f) => {
    for (const shift of [-n, 0, n]) {
      if (station.vertex >= 0) {
        const k = station.vertex + shift;
        if (k >= f.a && k <= f.b) return true;
        continue;
      }
      const k = station.k + shift;
      if (k >= f.a && k < f.b) return true;
      if (k === f.a - 1 && segAt(k).len - station.t <= f.tIn) return true;
      if (k === f.b && station.t <= f.tOut) return true;
    }
    return false;
  };
  // A cut end (way-order.mjs) is a joined run's corner seen from one side:
  // it ends on the joint's cross-section, and its stations within the
  // corner's reach turn to pass through that section's inner edge, as a
  // fan's do.
  const cuts = cyclic ? [] : [0, 1].map((i) => ends[i] && { i, k: i ? n - 2 : 0, ...jointSection(P[i ? n - 1 : 0], P[i ? n - 2 : 1], ends[i], ways[seg[i ? n - 2 : 0].way].width_m / 2, seg[i ? n - 2 : 0].n) });
  const cutFan = (station) => cuts.find((e) => e && (station.vertex === (e.i ? n - 1 : 0) || (station.vertex < 0 && station.k === e.k && (e.i ? seg[e.k].len - station.t : station.t) <= e.reach)));
  const stations = [];
  for (const station of raw) {
    const hits = fans.filter((f) => inFan(station, f));
    if (new Set(hits.map((f) => f.side)).size > 1) {
      if (station.vertex >= 0) throw new Unbuildable("turns both ways within its width", Math.min(...hits.map((f) => f.a)), Math.max(...hits.map((f) => f.b)));
      continue;
    }
    const half = station.vertex >= 0 ? hwV[station.vertex] : ways[segAt(station.k).way].width_m / 2;
    let L;
    let R;
    const cut = hits.length > 0 ? null : cutFan(station);
    if (hits.length > 0 || cut) {
      const [M, side] = cut ? [cut.inner, cut.inner === cut.L ? 1 : -1] : [hits[0].M, hits[0].side];
      const toward = unit(sub(M, station.c));
      const far = [station.c[0] - half * toward[0], station.c[1] - half * toward[1]];
      [L, R] = side > 0 ? [M, far] : [far, M];
      if (cut && station.vertex >= 0) [L, R] = [cut.L, cut.R];
    } else {
      const v = station.vertex;
      const normal = v >= 0 && isCorner(v) ? unit([segAt(v - 1).n[0] + segAt(v).n[0], segAt(v - 1).n[1] + segAt(v).n[1]]) : segAt(station.k).n;
      L = [station.c[0] + half * normal[0], station.c[1] + half * normal[1]];
      R = [station.c[0] - half * normal[0], station.c[1] - half * normal[1]];
    }
    stations.push({ c: station.c, L, R, way: segAt(station.k).way, fan: hits.length > 0 || !!cut, corner: hits[0] ? { a: wrap(hits[0].a), b: wrap(hits[0].b), tIn: hits[0].tIn, tOut: hits[0].tOut } : null, vertex: station.vertex, k: station.k });
  }
  return stations;
}

// One corner's mitre point at c, the segments either side along u0 then u1
// turning by θ: where the two ways' inner edges, each at its own half width,
// meet, if that lies alongside both segments (behind c on the first, past
// it on the second); otherwise, as where the widths are equal, at the
// narrower half width, half · tan(θ / 2) back from the offset vertex (the
// edges' crossing loses every digit as θ nears zero). Returns [M, tIn], how
// far back along u0 M's foot lies.
function mitre(c, u0, u1, theta, h0, h1) {
  const side = Math.sign(theta);
  const at = (h, n, t, u) => [c[0] + side * h * n[0] + t * u[0], c[1] + side * h * n[1] + t * u[1]];
  const [n0, n1] = [[-u0[1], u0[0]], [-u1[1], u1[0]]];
  if (h0 !== h1) {
    const t = cross(sub(at(h1, n1, 0, u1), at(h0, n0, 0, u0)), u1) / cross(u0, u1);
    const M = at(h0, n0, t, u0);
    if (t <= 0 && (M[0] - c[0]) * u1[0] + (M[1] - c[1]) * u1[1] >= 0) return [M, -t];
  }
  const t = -Math.min(h0, h1) * Math.tan(Math.abs(theta) / 2);
  return [at(Math.min(h0, h1), n0, t, u0), -t];
}

// The cross-section at a joint cut apart (c, between this run's point p, its
// way `own` half wide, and the cut way's next point, that way `half` wide),
// as a run joined there draws its corner: from the mitre point through c to
// the narrower half width beyond (a straight joint: across, at the narrower
// half width). Both runs compute it from the same points in the same order,
// so their ends coincide exactly. Returns { L, R } by `normal`, this run's
// left; inner, the mitre point; reach, how far back along this run its foot
// lies (a fan's tIn).
function jointSection(c, p, { next, half }, own, normal) {
  const first = p[0] < next[0] || (p[0] === next[0] && p[1] < next[1]);
  const [a, b, h0, h1] = first ? [p, next, own, half] : [next, p, half, own];
  const [u0, u1] = [unit(sub(c, a)), unit(sub(b, c))];
  const theta = Math.atan2(cross(u0, u1), u0[0] * u1[0] + u0[1] * u1[1]);
  const narrow = Math.min(h0, h1);
  const [M, tIn] = theta === 0 ? [[c[0] - narrow * u0[1], c[1] + narrow * u0[0]], 0] : mitre(c, u0, u1, theta, h0, h1);
  const toward = unit(sub(M, c));
  const far = [c[0] - narrow * toward[0], c[1] - narrow * toward[1]];
  const reach = first ? tIn : (M[0] - c[0]) * u1[0] + (M[1] - c[1]) * u1[1];
  return { ...(toward[0] * normal[0] + toward[1] * normal[1] >= 0 ? { L: M, R: far } : { L: far, R: M }), inner: M, reach };
}

// Whether segments pq and rs cross, other than at an end point.
function segmentsCross(p, q, r, s) {
  const d1 = cross(sub(q, p), sub(r, p));
  const d2 = cross(sub(q, p), sub(s, p));
  const d3 = cross(sub(s, r), sub(p, r));
  const d4 = cross(sub(s, r), sub(q, r));
  return d1 * d2 < 0 && d3 * d4 < 0;
}

// Stations dropped one at a time where the centre line or an edge has a
// step shorter than `floor` from the one before (a fan's shared edge point
// is no step), or their cross-sections cross (a lane, halfway between the
// centre and an edge, then steps at least floor / 2): the
// later one, unless it is the run's end or belongs to a corner's fan where
// the earlier does not (the fan is the corner), and then the earlier unless
// that is the run's start.
function spaced(input, cyclic, floor) {
  const conflicting = (a, b) => segmentsCross(a.L, a.R, b.L, b.R) || ["c", "L", "R"].some((side) => {
    const d = Math.hypot(a[side][0] - b[side][0], a[side][1] - b[side][1]);
    return d > 0 && d < floor;
  });
  const end = cyclic ? null : input.at(-1);
  const kept = [];
  for (const station of input) {
    while (kept.length > 1 && conflicting(kept.at(-1), station) && (station === end || (station.fan && !kept.at(-1).fan))) kept.pop();
    if (!kept.length || !conflicting(kept.at(-1), station)) kept.push(station);
  }
  while (cyclic && kept.length > 2 && conflicting(kept.at(-1), kept[0])) kept.pop();
  return kept;
}
