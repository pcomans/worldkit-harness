// Outdoor stairs (docs/STRUCTURES.md, Stairs): each flight the map draws
// (highway=steps) built as one solid, climbing the drawn ground between its
// two ends. The ground is not touched: the flight covers it.
import { belowGround } from "./classify.mjs";
import { intersect } from "./booleans.mjs";
import { area, bounds, boundsOverlap, pointInMultiPolygon, signedRingArea } from "./geometry.mjs";
import { closedSolidFaults } from "./solid-checks.mjs";
import { round3 } from "./util.mjs";

// The subway entrances' flights use the same riser (plan-entrances.mjs).
export const RISER_M = 0.18;
// Steeper than this (a 0.2 m tread) is a cliff in the survey, not a flight.
const STEEPEST = 0.9;
// Ground this far under the way up is a crest crossed or a pit, not a landing.
const DIP_M = 1;
const LEAST_RISE_M = 0.3, SAMPLE_M = 0.25, FOOT_M = 0.4, OVER_M = 0.02;
// Less of an obstacle than this is a shared corner, not something in the way.
const SLIVER_M2 = 0.05;
// How much of the inside corner a turning flight's treads share.
const WINDER_M = 0.1;
const COLOURS = { wood: [139, 111, 78], brick: [150, 90, 74] };
const CONCRETE = [186, 181, 171];

// Why a mapped flight is not an open one on the ground, or null.
function notOutdoors(tags) {
  const below = belowGround(tags);
  if (below) return below.why;
  if (tags.indoor != null && tags.indoor !== "no") return `indoor=${tags.indoor}`;
  if (tags.bridge != null && tags.bridge !== "no") return `bridge=${tags.bridge}`;
  if (tags.conveying != null && tags.conveying !== "no") return `an escalator (conveying=${tags.conveying})`;
  if (tags.layer != null && Number(tags.layer) !== 0) return `layer=${tags.layer}`;
  // A list ("0;-1") or a range ("-2--1"): its minus signs after a number are dashes.
  if (/(?:^|[;,\s-])-\d/u.test(tags.level ?? "")) return `level=${tags.level}`;
  return null;
}

// The map takes a flight on to a road's centre line or a building's door.
// The line without what lies in an obstacle at either end, or, where that is
// more than half of it, the obstacle.
function trimmed(line, width, obstacles) {
  const parts = line.slice(1).map((b, k) => ({ a: line[k], b, length: Math.hypot(b[0] - line[k][0], b[1] - line[k][1]) })).filter((part) => part.length > 1e-3);
  const cut = (parts) => {
    let gone = 0, by = null;
    for (const [k, { a, b, length }] of parts.entries()) {
      const count = Math.ceil(length / SAMPLE_M), d = [(b[0] - a[0]) / length, (b[1] - a[1]) / length];
      for (let m = 0; m <= count; m += 1) {
        const s = (m / count) * length, p = [a[0] + d[0] * s, a[1] + d[1] * s];
        const across = [-0.5, 0, 0.5].map((side) => [p[0] - d[1] * side * width, p[1] + d[0] * side * width]);
        const hit = obstacles.find(({ shape }) => across.some((q) => pointInMultiPolygon(q, shape)));
        by = hit ?? by;
        if (!hit) return { by, gone: gone + s, rest: [{ a: p, b, length: length - s }, ...parts.slice(k + 1)] };
      }
      gone += length;
    }
    return { by, gone, rest: [] };
  };
  const turned = (list) => list.toReversed().map(({ a, b, length }) => ({ a: b, b: a, length }));
  const total = parts.reduce((sum, part) => sum + part.length, 0);
  const start = cut(parts), end = cut(turned(start.rest)), rest = turned(end.rest);
  if (!rest.length || start.gone + end.gone > total / 2) return { by: start.gone > end.gone ? start.by : end.by };
  return { line: [rest[0].a, ...rest.map((part) => part.b)] };
}

/**
 * flights: [{ feature, width_m }]; height(x, y): the drawn ground, null
 * without any; obstacles: [{ what, shape (a multipolygon) }] no flight is
 * built through.
 * Returns { stairs: [{ report, footprint, solid }], left: [{ way, why }] }:
 * every flight is in one of the two.
 */
export function planStairs({ flights, height, inPlace, obstacles }) {
  const stairs = [], left = [];
  const boxed = obstacles.filter(({ shape }) => shape.length).map((o) => ({ ...o, box: bounds(o.shape) }));
  for (const { feature, width_m: width } of flights) {
    const { min_x, min_y, max_x, max_y } = bounds([[feature.line]]);
    const reach = { min_x: min_x - width, min_y: min_y - width, max_x: max_x + width, max_y: max_y + width };
    const { line, by } = trimmed(feature.line, width, boxed.filter((o) => boundsOverlap(o.box, reach)));
    const stair = notOutdoors(feature.tags) ?? (line ? flightOf({ ...feature, line }, width, height, inPlace) : `${by.what} is in its way`);
    if (typeof stair === "string") left.push({ way: feature.source_key, why: stair });
    else {
      const box = bounds([stair.footprint]);
      const hit = boxed.find((o) => boundsOverlap(o.box, box) && stair.bays.some((ring) => area(intersect([[ring]], o.shape)) > SLIVER_M2));
      if (hit) left.push({ way: feature.source_key, why: `${hit.what} is in its way` });
      else stairs.push(stair);
    }
  }
  return { stairs, left };
}

// One flight, its line turned to run uphill, or why there is none.
function flightOf(feature, width, height, inPlace) {
  const ends = [feature.line[0], feature.line.at(-1)].map((p) => (inPlace(p) ? height(...p) : null));
  if (ends.some((h) => !Number.isFinite(h))) return "an end lies outside the place or on no ground";
  const line = (ends[0] <= ends[1] ? feature.line : feature.line.toReversed()).filter((p, k, all) => k === 0 || Math.hypot(p[0] - all[k - 1][0], p[1] - all[k - 1][1]) > 1e-3);
  if (Math.abs(ends[1] - ends[0]) < LEAST_RISE_M) return "the ground climbs less than two steps along it";
  const S = [0];
  for (let k = 1; k < line.length; k += 1) S.push(S[k - 1] + Math.hypot(line[k][0] - line[k - 1][0], line[k][1] - line[k - 1][1]));
  const total = S.at(-1);
  // Where the line turns, the inside of the flight has no room for a tread
  // square to it: from `reach` before the corner to as far after it the treads
  // fan round the inside corner, WINDER_M of it on each side.
  const corners = line.slice(1, -1).flatMap((p, m) => {
    const j = m + 1, [a, b] = [line[j - 1], line[j + 1]], [la, lb] = [S[j] - S[j - 1], S[j + 1] - S[j]];
    const [d, e] = [[(p[0] - a[0]) / la, (p[1] - a[1]) / la], [(b[0] - p[0]) / lb, (b[1] - p[1]) / lb]];
    const dot = d[0] * e[0] + d[1] * e[1], turn = d[0] * e[1] - d[1] * e[0];
    const reach = (width / 2) * (Math.abs(turn) / (1 + dot)) + WINDER_M;
    if (dot < -0.5 || Math.abs(turn) < 0.01 || reach > Math.min(la, lb)) return [];
    const inner = Math.sign(turn), size = ((width / 2) * inner) / (1 + dot);
    return [{ s: S[j], reach, inner, d, e, at: [p[0] - (d[1] + e[1]) * size, p[1] + (d[0] + e[0]) * size] }];
  });
  // The two sides at `s`, square to the line, mitred where it turns.
  const sidesAt = (s) => {
    let k = 1;
    while (k < S.length - 1 && s > S[k] + 1e-9) k += 1;
    const normal = (j) => [-(line[j][1] - line[j - 1][1]) / (S[j] - S[j - 1]), (line[j][0] - line[j - 1][0]) / (S[j] - S[j - 1])];
    const t = (s - S[k - 1]) / (S[k] - S[k - 1]);
    const p = [0, 1].map((i) => line[k - 1][i] + t * (line[k][i] - line[k - 1][i]));
    let n = normal(k);
    if (Math.abs(s - S[k]) < 1e-6 && k + 1 < S.length) {
      const m = normal(k + 1), dot = n[0] * m[0] + n[1] * m[1];
      n = [0, 1].map((i) => (n[i] + m[i]) / Math.max(1 + dot, 0.5));
    }
    return [-1, 1].map((sign) => {
      const corner = corners.find((c) => c.inner === sign && Math.abs(s - c.s) < c.reach);
      if (!corner) return [p[0] + (sign * n[0] * width) / 2, p[1] + (sign * n[1] * width) / 2];
      const past = ((s - corner.s) / corner.reach) * WINDER_M, along = past < 0 ? corner.d : corner.e;
      return [corner.at[0] + along[0] * past, corner.at[1] + along[1] * past];
    });
  };
  // The ground along the flight at each sample, up to a riser higher where a
  // side of it is, never falling on the way up, and no steeper than a flight
  // can be.
  const count = Math.max(2, Math.ceil(total / SAMPLE_M));
  const samples = [];
  for (let k = 0; k <= count; k += 1) {
    const s = (k / count) * total, [a, b] = sidesAt(s);
    const across = [a, [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], b].map((p) => height(...p));
    if (across.some((h) => !Number.isFinite(h))) return "part of it lies on no ground";
    samples.push({ s, high: Math.min(Math.max(...across), across[1] + RISER_M), low: Math.min(...across) });
  }
  for (let k = 1; k <= count; k += 1) {
    if (samples[k - 1].high - samples[k].high > DIP_M) return `the ground falls more than ${DIP_M} m again on its way up`;
    samples[k].high = Math.max(samples[k].high, samples[k - 1].high);
  }
  for (let k = count - 1; k >= 0; k -= 1) samples[k].high = Math.max(samples[k].high, samples[k + 1].high - (STEEPEST * total) / count);
  const base = ends[0] <= ends[1] ? ends[0] : ends[1], rise = samples[count].high - base;
  if (samples[0].high - base > 2 * RISER_M + 0.1) return `the ground climbs ${round3(rise)} m, too steep for stairs over its ${round3(total)} m`;
  const steps = Math.max(1, Math.round(rise / RISER_M)), riser = rise / steps;
  // Each tread starts where the ground reaches the tread below it.
  const treads = [];
  let from = 0;
  for (let k = 1; k <= steps; k += 1) {
    const next = k === steps ? count : samples.findIndex((x) => x.high > base + k * riser - 1e-9);
    const s = k === steps ? total : Math.max(from, samples[Math.max(next, 0)].s);
    if (s > from + 1e-6) treads.push({ from, to: s, h: base + k * riser });
    from = s;
  }
  // A tread over a corner of the line is cut there, so its sides turn.
  const cuts = treads.flatMap((t) => {
    const inner = S.filter((s) => s > t.from + 1e-3 && s < t.to - 1e-3);
    return [t.from, ...inner].map((a, k) => ({ from: a, to: [...inner, t.to][k], h: t.h }));
  });
  const lowAt = (s) => Math.min(...samples.filter((x) => Math.abs(x.s - s) <= 2 * SAMPLE_M).map((x) => x.low), base) - FOOT_M;
  const rows = [...cuts.map((c) => c.from), total].map((s) => ({ sides: sidesAt(s), foot: lowAt(s) }));
  const positions = [], triangles = [];
  const vertex = ([x, y], h) => positions.push([x, h + OVER_M, -y].map((v) => Math.round(v * 10000) / 10000)) - 1;
  // Per row and side: foot, the tread below's height, the tread above's.
  const ids = rows.map(({ sides, foot }, k) => sides.map((p) => {
    const below = k > 0 ? cuts[k - 1].h : null, above = k < cuts.length ? cuts[k].h : null;
    const f = vertex(p, foot), lower = below == null ? f : vertex(p, below);
    return { foot: f, lower, upper: above == null || above === below ? lower : vertex(p, above) };
  }));
  const tri = (a, b, c) => { if (a !== b && b !== c && a !== c) triangles.push([a, b, c]); };
  const quad = (a, b, c, d) => { tri(a, b, c); tri(a, c, d); };
  // Side 0 lies right of the way up, side 1 left. A riser faces downhill.
  const riserAt = ([r, l], a, b) => quad(r[a], r[b], l[b], l[a]);
  riserAt(ids[0], "foot", "upper");
  for (let k = 0; k < cuts.length; k += 1) {
    const [r0, l0] = ids[k], [r1, l1] = ids[k + 1];
    quad(r0.upper, r1.lower, l1.lower, l0.upper);
    quad(l0.foot, l1.foot, r1.foot, r0.foot);
    for (const [a, b, flip] of [[r0, r1, false], [l0, l1, true]]) {
      const out = [b.foot, b.lower, a.upper, ...(a.lower !== a.foot && a.lower !== a.upper ? [a.lower] : []), a.foot];
      for (let m = 1; m + 1 < out.length; m += 1) flip ? tri(out[0], out[m + 1], out[m]) : tri(out[0], out[m], out[m + 1]);
    }
    if (k + 1 < cuts.length) riserAt(ids[k + 1], "lower", "upper");
  }
  const [r, l] = ids.at(-1);
  quad(r.foot, l.foot, l.lower, r.lower);
  const bays = rows.slice(1).map((row, k) => [rows[k].sides[0], row.sides[0], row.sides[1], rows[k].sides[1]]);
  // Two bends inside each other's reach can fold a tread over the next.
  if (bays.some((ring) => signedRingArea(ring) <= 0) || closedSolidFaults({ positions, triangles }).length) return "its bends lie too close together for its width";
  const longest = Math.max(...treads.map((t) => t.to - t.from));
  return {
    bays,
    footprint: [[...rows.map((row) => row.sides[0]), ...rows.map((row) => row.sides[1]).toReversed()]],
    report: { way: feature.source_key, steps, riser_m: round3(riser), rise_m: round3(rise), length_m: round3(total), longest_tread_m: round3(longest), invented: "its treads: the map gives the flight's line, the ground its height" },
    solid: { positions, groups: [{ colour: COLOURS[feature.tags.surface] ?? CONCRETE, triangles }] },
  };
}
