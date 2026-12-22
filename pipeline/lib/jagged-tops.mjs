// Jagged barrier tops (docs/SHAPES.md, Barrier tops: how a top is found
// wrong). Right is a top that runs smooth along its line, at a steady
// height over the ground smoothed along it, its foot under the ground. A
// detector, not a fix: it reads each barrier line as a build's tiles draw
// it (its boxes, chained into lines) over the tiles' own ground, and names
// each line that is not right with its numbers, where, and a cause.
//
// Per line, every SAMPLE_M along it (through its corners, so a corner on
// an even top is no bend):
//   bend_m    the largest second difference over BEND_STEP_M steps of the
//             top's height over the ground smoothed along the line (a
//             straight line fitted within SMOOTH_M either side, read at s):
//             |r(s-d) - 2 r(s) + r(s+d)|, r = top - smoothed ground. How
//             sharply its grade turns within a metre, in excess of the
//             hill's own: a top that follows a round hill evenly bends
//             little; a saw-tooth turns by its tooth's whole rise at every
//             tooth.
//   float_m   the highest the drawn foot stands over the ground.
//   step_m    the ground's step across the line, net of a uniform cross
//             slope: |2 (g(+1.5) - g(-1.5)) - (g(+3) - g(-3))| either side,
//             its 90th percentile along the line. A vertical face the 1 m
//             survey smears over a metre or two reads its height; a
//             hillside reads none.
// A line whose ground is missing anywhere is not measured, and is listed
// as such (never a pass).

export const SAMPLE_M = 0.25;
export const BEND_STEP_M = 1;
export const SMOOTH_M = 4;
export const PROFILE_M = 0.5;
// Float is read this far in from either end: a line's end on a shore or a
// cut edge reads the ground beyond it.
export const END_M = 0.5;
// A drawn line shorter than this (a stub a tile's side or an opening
// leaves) is not judged; it is counted.
export const MIN_LINE_M = 1;
export const ACROSS_M = [1.5, 3];
// A face is under a line when its step_m reaches this (the survey's smear of a face at least this tall).
export const FACE_M = 1;
// The bars (docs/SHAPES.md, Barrier tops: the measured distribution).
export const BARS = Object.freeze({ bend_m: 0.5, float_m: 0.05 });

const round3 = (v) => Math.round(v * 1000) / 1000;

/**
 * One line's numbers. points: the drawn line [[east, north, top, foot]],
 * straight between; groundAt(e, n): the ground, null without data.
 * Returns null where the ground is missing anywhere along it. With
 * options.profile, returns instead its profile: [s, ground, top, foot]
 * every PROFILE_M along it and at its end (null where it has no ground).
 */
export function measureTop({ points }, groundAt, options = {}) {
  const cumulative = [0];
  for (let e = 1; e < points.length; e += 1) cumulative.push(cumulative[e - 1] + Math.hypot(points[e][0] - points[e - 1][0], points[e][1] - points[e - 1][1]));
  const length = cumulative.at(-1);
  let e = 1;
  const readAt = (s) => {
    if (cumulative[e - 1] > s) e = 1;
    while (e < points.length - 1 && cumulative[e] < s) e += 1;
    const [a, b] = [points[e - 1], points[e]];
    const span = cumulative[e] - cumulative[e - 1];
    const t = span === 0 ? 0 : Math.max(0, Math.min(1, (s - cumulative[e - 1]) / span));
    const at = (k) => a[k] + t * (b[k] - a[k]);
    const p = [at(0), at(1)];
    const ground = groundAt(p[0], p[1]);
    if (ground == null) return null;
    const u = span === 0 ? [1, 0] : [(b[0] - a[0]) / span, (b[1] - a[1]) / span];
    return { s, p, u, ground, top: at(2), foot: at(3) };
  };
  if (options.profile) {
    const list = [];
    for (let k = 0; k * PROFILE_M < length - 1e-9; k += 1) list.push(k * PROFILE_M);
    list.push(length);
    return list.map((s) => {
      const q = readAt(s);
      return q && [round3(s), round3(q.ground), round3(q.top), round3(q.foot)];
    });
  }
  const n = Math.max(1, Math.ceil(length / SAMPLE_M));
  const samples = [];
  for (let k = 0; k <= n; k += 1) {
    const q = readAt((k / n) * length);
    if (!q) return null;
    samples.push(q);
  }
  // The ground smoothed along the line: a straight line fitted to it within
  // SMOOTH_M either side (clipped at the line's ends), read at s; fitted,
  // not averaged, so a slope reads its own height also near an end.
  const step = length / n;
  const w = Math.max(1, Math.round(SMOOTH_M / step));
  const sums = [[0, 0, 0, 0]];
  for (const q of samples) {
    const [a, b, c, d] = sums.at(-1);
    sums.push([a + q.s, b + q.ground, c + q.s * q.s, d + q.s * q.ground]);
  }
  const over = samples.map((q, k) => {
    const [i, j] = [Math.max(0, k - w), Math.min(samples.length - 1, k + w)];
    const m = j - i + 1;
    const [S, G, SS, SG] = sums[j + 1].map((v, x) => v - sums[i][x]);
    const det = m * SS - S * S;
    const slope = det > 1e-12 ? (m * SG - S * G) / det : 0;
    return q.top - (G / m + slope * (q.s - S / m));
  });
  const d = Math.round(BEND_STEP_M / step);
  let bend = { v: 0, at: samples[0].p };
  if (d >= 1) for (let k = d; k + d < samples.length; k += 1) {
    const v = Math.abs(over[k - d] - 2 * over[k] + over[k + d]);
    if (v > bend.v) bend = { v, at: samples[k].p };
  }
  let float = { v: -Infinity, at: samples[0].p };
  for (const q of samples) if (q.s >= END_M && q.s <= length - END_M && q.foot - q.ground > float.v) float = { v: q.foot - q.ground, at: q.p };
  // The step across, every sample (where the ground across is there).
  const [near, far] = ACROSS_M;
  const steps = [];
  for (const q of samples) {
    const nrm = [-q.u[1], q.u[0]];
    const g = (k) => groundAt(q.p[0] + k * nrm[0], q.p[1] + k * nrm[1]);
    const [a, b, c, dd] = [g(near), g(-near), g(far), g(-far)];
    if ([a, b, c, dd].every((v) => v != null)) steps.push(Math.abs(2 * (a - b) - (c - dd)));
  }
  steps.sort((x, y) => x - y);
  return {
    length_m: round3(length),
    bend_m: round3(bend.v),
    float_m: round3(Number.isFinite(float.v) ? float.v : 0),
    step_m: steps.length ? round3(steps[Math.min(steps.length - 1, Math.floor(0.9 * steps.length))]) : null,
    where: { bend_m: bend.at, float_m: float.at },
  };
}

/**
 * A failing line's cause: "smeared_face" where the ground steps across it
 * by FACE_M or more (a vertical face the survey smears, the even top
 * following it), else "bumps" (the even top breaking to follow bumps and
 * dips along it). Every barrier has even tops (barrier-tops.mjs): the
 * drape the build once fell back to is deleted.
 */
export function causeOf({ step_m }) {
  if (step_m != null && step_m >= FACE_M) return "smeared_face";
  return "bumps";
}

/**
 * A barrier box's two ends from its eight corners [x, y, z] (z = -north;
 * tile-meshes.mjs barrierBoxes: sides vertical, running half its
 * thickness past each end): [[east, north, top, foot], [...]], the
 * overrun taken off.
 */
export function boxEnds(corners) {
  // Its four plan corners, each with its foot and top.
  const plan = [];
  for (const [x, y, z] of corners) {
    const c = plan.find((q) => Math.hypot(q.e - x, q.n + z) < 1e-4);
    if (c) [c.foot, c.top] = [Math.min(c.foot, y), Math.max(c.top, y)];
    else plan.push({ e: x, n: -z, foot: y, top: y });
  }
  if (plan.length !== 4) throw new Error(`a barrier box with ${plan.length} plan corners, not 4`);
  // The ends: of the three ways to pair the four, the one whose pairs are
  // shortest (a box runs its segment plus its thickness along, its
  // thickness across; the diagonals are longer still).
  const pairings = [[[0, 1], [2, 3]], [[0, 2], [1, 3]], [[0, 3], [1, 2]]];
  let best = null;
  for (const [[a, b], [c, d]] of pairings) {
    const [p, q, r, s] = [plan[a], plan[b], plan[c], plan[d]];
    const across = Math.hypot(q.e - p.e, q.n - p.n) + Math.hypot(s.e - r.e, s.n - r.n);
    if (!best || across < best.across) best = { across, ends: [[p, q], [r, s]], len: Math.hypot((r.e + s.e - p.e - q.e) / 2, (r.n + s.n - p.n - q.n) / 2), thick: Math.hypot(q.e - p.e, q.n - p.n) };
  }
  const end = ([p, q]) => [(p.e + q.e) / 2, (p.n + q.n) / 2, (p.top + q.top) / 2, (p.foot + q.foot) / 2];
  const [A, B] = best.ends.map(end);
  // Take the overrun off: the box runs thick/2 past each end along its own
  // 3-D direction, so that share of its whole 3-D length at each end.
  const whole = Math.hypot(best.len, B[2] - A[2]);
  const f = whole > best.thick ? best.thick / 2 / whole : 0;
  const pull = (P, Q) => P.map((v, k) => v + f * (Q[k] - v));
  return [pull(A, B), pull(B, A)];
}

/**
 * A tile's barrier boxes told apart from its triangles (the one reader of
 * them: tests/reader.mjs readTreeTile uses it), in whatever order they
 * come.
 * positions: [[x, y, z]] (z = -north); triangles: [[i, j, k]] indices into
 * them; thickness: the class's. A face is its upright triangles standing
 * on the same two plan points; a box is its two long sides (upright faces
 * longer in plan than its thickness) that its ends join. Returns { boxes:
 * [{ corners: its eight, triangles: indices of those on it }], unread: the
 * triangles on no box, or on more than one }: a tile's barrier triangles
 * are all on one box each, so any unread is a box this cannot read.
 */
export function boxesOfTriangles(positions, triangles, thickness) {
  // Upright faces by their plan segment: an upright triangle stands on two
  // plan points, and both triangles of a box's face on the same two. Read
  // from the points, not the welding: the writer welds on position and
  // normal, so faces of two boxes in one plane can share vertices and edges.
  const planKey = (p) => `${p[0].toFixed(4)},${p[2].toFixed(4)}`;
  const faces = new Map();
  for (const t of triangles) {
    const pts = t.map((v) => positions[v]);
    const keys = [...new Set(pts.map(planKey))].sort();
    if (keys.length !== 2) continue; // a top or a bottom
    const key = keys.join("|");
    if (!faces.has(key)) faces.set(key, new Map());
    for (const p of pts) faces.get(key).set(p.join(","), p);
  }
  // The long sides: two plan points, each with a foot and a top; the ends.
  const sides = [];
  const ends = [];
  for (const points of faces.values()) {
    const plan = [];
    for (const p of points.values()) {
      const q = plan.find((u) => Math.hypot(u.x - p[0], u.z - p[2]) < 1e-3);
      if (q) [q.lo, q.hi] = [Math.min(q.lo, p[1]), Math.max(q.hi, p[1])];
      else plan.push({ x: p[0], z: p[2], lo: p[1], hi: p[1] });
    }
    if (plan.length !== 2 || plan.some((u) => u.hi - u.lo < 1e-6)) continue;
    const length = Math.hypot(plan[1].x - plan[0].x, plan[1].z - plan[0].z);
    if (Math.abs(length - thickness) < 0.005) {
      ends.push(plan);
      continue;
    }
    sides.push({ plan, points: [...points.values()] });
  }
  // Pairs: two sides both of the box's ends join (an end: an upright face
  // from an end point of one side to an end point of the other). Two
  // fences side by side a thickness apart are not one box: no end joins
  // their facing sides; at a corner the next box's end joins a side of
  // this one at one end only.
  const at = new Map(); // a side's end point (plan and heights) -> sides
  const endKey = (u) => `${u.x.toFixed(4)},${u.z.toFixed(4)},${u.lo.toFixed(2)},${u.hi.toFixed(2)}`;
  sides.forEach((f, i) => {
    for (const u of f.plan) {
      const k = endKey(u);
      if (!at.has(k)) at.set(k, []);
      at.get(k).push(i);
    }
  });
  const links = sides.map(() => new Map()); // side -> other side -> ends joining them
  for (const e of ends) {
    for (const i of at.get(endKey(e[0])) ?? []) for (const j of at.get(endKey(e[1])) ?? []) {
      if (i === j) continue;
      links[i].set(j, (links[i].get(j) ?? 0) + 1);
      links[j].set(i, (links[j].get(i) ?? 0) + 1);
    }
  }
  const partners = links.map((m) => new Set([...m].filter(([, n]) => n === 2).map(([j]) => j)));
  const boxes = [];
  sides.forEach((f, i) => {
    const [j] = partners[i];
    if (partners[i].size !== 1 || j < i || partners[j].size !== 1) return;
    boxes.push({ corners: [...f.points, ...sides[j].points], triangles: [] });
  });
  // Each triangle on the one box whose corners are all three of its points.
  const owner = new Map();
  boxes.forEach((box, b) => {
    for (const c of box.corners) {
      const k = c.join(",");
      if (!owner.has(k)) owner.set(k, new Set());
      owner.get(k).add(b);
    }
  });
  let unread = 0;
  triangles.forEach((t, i) => {
    const sets = t.map((v) => owner.get(positions[v].join(",")) ?? new Set());
    const on = [...sets[0]].filter((b) => sets[1].has(b) && sets[2].has(b));
    if (on.length === 1) boxes[on[0]].triangles.push(i);
    else unread += 1;
  });
  return { boxes, unread };
}

/**
 * The drawn ground as a height function of plan (east, north), from a
 * reader's triangles ([{ kind, skirt, points: [[x, y, z]] }], z = -north):
 * "ground" only, not its skirts; water and anything else is no ground
 * (null), so a line over it is not measured. One tile's or many tiles'.
 */
export function groundSurface(triangles, cellM = 2) {
  const buckets = new Map();
  for (const t of triangles) {
    if (t.kind !== "ground" || t.skirt) continue;
    const tri = t.points.map(([e, h, z]) => [e, -z, h]);
    const xs = tri.map((p) => p[0]);
    const ys = tri.map((p) => p[1]);
    for (let i = Math.floor(Math.min(...xs) / cellM); i <= Math.floor(Math.max(...xs) / cellM); i += 1) {
      for (let j = Math.floor(Math.min(...ys) / cellM); j <= Math.floor(Math.max(...ys) / cellM); j += 1) {
        const key = `${i},${j}`;
        if (!buckets.has(key)) buckets.set(key, []);
        buckets.get(key).push(tri);
      }
    }
  }
  return (e, n) => {
    for (const [a, b, c] of buckets.get(`${Math.floor(e / cellM)},${Math.floor(n / cellM)}`) ?? []) {
      const det = (b[1] - c[1]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[1] - c[1]);
      if (Math.abs(det) < 1e-12) continue;
      const l1 = ((b[1] - c[1]) * (e - c[0]) + (c[0] - b[0]) * (n - c[1])) / det;
      const l2 = ((c[1] - a[1]) * (e - c[0]) + (a[0] - c[0]) * (n - c[1])) / det;
      const l3 = 1 - l1 - l2;
      if (l1 >= -1e-9 && l2 >= -1e-9 && l3 >= -1e-9) return l1 * a[2] + l2 * b[2] + l3 * c[2];
    }
    return null;
  };
}

export const JOIN_M = 0.02;

/**
 * Boxes joined end to end into lines: boxes [{ barrier_class, ends }];
 * ends within JOIN_M of each other (in plan) are one point, joined where
 * exactly two ends of one class meet there. Returns [{ barrier_class,
 * points }].
 */
export function chainBoxes(boxes) {
  // The ends clustered: each end joined to any end of its class within JOIN_M.
  const ends = boxes.flatMap((b, i) => [0, 1].map((k) => ({ i, k, p: b.ends[k], c: b.barrier_class })));
  const parent = ends.map((_, n) => n);
  const find = (n) => (parent[n] === n ? n : (parent[n] = find(parent[n])));
  const grid = new Map();
  const cell = (p) => [Math.floor(p[0] / JOIN_M), Math.floor(p[1] / JOIN_M)];
  ends.forEach((e, n) => {
    const [cx, cy] = cell(e.p);
    for (let dx = -1; dx <= 1; dx += 1) for (let dy = -1; dy <= 1; dy += 1) {
      for (const m of grid.get(`${cx + dx},${cy + dy}`) ?? []) {
        const f = ends[m];
        if (f.c === e.c && Math.hypot(f.p[0] - e.p[0], f.p[1] - e.p[1]) <= JOIN_M) parent[find(n)] = find(m);
      }
    }
    const key = `${cx},${cy}`;
    if (!grid.has(key)) grid.set(key, []);
    grid.get(key).push(n);
  });
  const members = new Map();
  ends.forEach((_, n) => {
    const r = find(n);
    if (!members.has(r)) members.set(r, []);
    members.get(r).push(n);
  });
  const used = new Set();
  const lines = [];
  const next = (i, k) => {
    const list = members.get(find(2 * i + k));
    if (list.length !== 2) return null;
    const other = ends[list[0] === 2 * i + k ? list[1] : list[0]];
    return used.has(other.i) ? null : [other.i, other.k];
  };
  boxes.forEach((b, i) => {
    if (used.has(i)) return;
    used.add(i);
    const points = [b.ends[0], b.ends[1]];
    // Forward from end 1, then backward from end 0.
    for (const [start, push] of [[1, (p) => points.push(p)], [0, (p) => points.unshift(p)]]) {
      let cur = [i, start];
      for (;;) {
        const n = next(...cur);
        if (!n) break;
        used.add(n[0]);
        const far = 1 - n[1];
        push(boxes[n[0]].ends[far]);
        cur = [n[0], far];
      }
    }
    lines.push({ barrier_class: b.barrier_class, points });
  });
  return lines;
}

const distanceToLine = (p, line) => {
  let best = Infinity;
  for (let k = 1; k < line.length; k += 1) {
    const [a, b] = [line[k - 1], line[k]];
    const l2 = (b[0] - a[0]) ** 2 + (b[1] - a[1]) ** 2;
    const t = l2 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * (b[0] - a[0]) + (p[1] - a[1]) * (b[1] - a[1])) / l2)) : 0;
    best = Math.min(best, Math.hypot(p[0] - a[0] - t * (b[0] - a[0]), p[1] - a[1] - t * (b[1] - a[1])));
  }
  return best;
};
export const NAME_M = 0.5;

/**
 * Each line named by the map way of its class it lies on: the way nearest
 * its middle (half way along its points), within NAME_M of it; else key
 * null. ways: [{ key, barrier_class, line: [[east, north]] }].
 */
export function nameLines(lines, ways) {
  return lines.map((l) => {
    const k = Math.floor((l.points.length - 1) / 2);
    const [a, b] = [l.points[k], l.points[k + 1] ?? l.points[k]];
    const probe = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    let best = { key: null, d: NAME_M };
    for (const w of ways) {
      if (w.barrier_class !== l.barrier_class) continue;
      const d = distanceToLine(probe, w.line);
      if (d <= best.d) best = { key: w.key, d };
    }
    return { ...l, key: best.key };
  });
}

/**
 * Every line measured. lines: [{ key?, barrier_class, points }]; groundAt
 * as measureTop's. Returns { measured, lines, failing, unmeasured }: lines
 * every measured line with its numbers and cause; failing those over a
 * bar, worst first (by how far past its bar), each with `why` (the bars it
 * passes), `at` (plan [east, north] of its worst), `profile`
 * (measureTop's, to plot) and `points` (as drawn); unmeasured the lines with no ground somewhere; short the number under MIN_LINE_M, not judged.
 */
export function jaggedTops(input, groundAt, bars = BARS) {
  if (input.length === 0) throw new Error("no barrier line read: nothing measured");
  const lines = [];
  const unmeasured = [];
  let short = 0;
  input.forEach((l, index) => {
    let run = 0;
    for (let k = 1; k < l.points.length; k += 1) run += Math.hypot(l.points[k][0] - l.points[k - 1][0], l.points[k][1] - l.points[k - 1][1]);
    if (run < MIN_LINE_M) {
      short += 1;
      return;
    }
    const m = measureTop(l, groundAt);
    if (!m) {
      unmeasured.push({ key: l.key ?? null, barrier_class: l.barrier_class, at: l.points[0].slice(0, 2), why: "no ground under part of it" });
      return;
    }
    const why = Object.keys(bars).filter((k) => m[k] > bars[k]);
    const worst = why.reduce((best, k) => (best == null || m[k] / bars[k] > m[best] / bars[best] ? k : best), null);
    const { where, ...numbers } = m;
    lines.push({ key: l.key ?? null, barrier_class: l.barrier_class, ...numbers, why, cause: why.length ? causeOf(m) : null, at: where[worst ?? "bend_m"].map(round3), excess: worst ? m[worst] / bars[worst] : 0, index });
  });
  for (const l of lines) if (l.why.length > 0) {
    l.profile = measureTop(input[l.index], groundAt, { profile: true });
    l.points = input[l.index].points.map((p) => p.map(round3));
  }
  const failing = lines.filter((l) => l.why.length > 0).sort((a, b) => b.excess - a.excess || a.index - b.index);
  for (const l of lines) delete l.index;
  return { measured: lines.length, short, lines, failing, unmeasured };
}
