// Roof shapes (PHP-361; docs/HEIGHTS.md, Roof shapes): what the survey's
// roof cells say a roof's shape is, the file the derive step writes them
// in, which shape the build draws, and the roof's planes on any outline.
//
// One way each (PHP-361 step one, STUDY.md, method B):
// - The reading: each roof cell's highest roof return over the lowest
//   outline ground (the cells the height derive step reads on). Fitted:
//   flat (the median), one plane (a skillion), a gable and a hip along the
//   outline's long axis (its minimum-area rectangle's long side, through
//   its middle: the roof the build draws), and a gable free in direction
//   (every 2 degrees), which only says where the ridge runs. A shape is
//   read where its fit passes the checks below; else none, with its reason.
// - The choice: the map's roof:shape wins; else the survey's; else flat.
//   On plain boxes only a gable is drawn: a hip or a skillion,
//   read or tagged, is drawn flat, said, never as a gable. Every flat roof
//   is listed with its reason; every value read or guessed.
// - The planes (OSM2World's method): the ridge on the long axis, where the
//   survey read it across the axis (else through the rectangle's middle),
//   the roof falling with the distance from it at its pitch, over the whole
//   outline whatever its shape; the ridge at the building's drawn top (the
//   one height it has), the eaves lower by the rise.
//
// The looks' catalogue field pitched_roof does not drive any of this
// (docs/LOOKS.md). Decorated buildings can use roof_shape below.

import Delaunator from "delaunator";
import Constrainautor from "@kninnug/constrainautor";
import { distanceToLine, pointInRing, segmentsIntersect, signedRingArea } from "./geometry.mjs";
import { offsetGables } from "./offset-gables.mjs";
import { invariant, round3 } from "./util.mjs";
import { CELL_M, MAP_TOLERANCE_M, MIN_ROOF_M, validateSurvey } from "./roof-heights.mjs";

export const ROOF_SHAPES_FORMAT = "world-harness/roof-shapes";
export const ROOF_SHAPES_VERSION = 1;
export const ROOF_METHOD_VERSION = 4;
export const ROOF_SHAPES_FILE = "roof-shapes.json";

// --- The reading's rules (one place) ---------------------------------------
/** Fewer roof cells than this: not read. */
export const MIN_ROOF_CELLS = 20;
/** A sloped fit's rise from eave to ridge, at least: the heights' own tolerance (roof-heights.mjs MAP_TOLERANCE_M), set from no roof's reading. */
export const MIN_RISE_M = MAP_TOLERANCE_M;
export const PITCH_MIN_DEG = 8;
export const PITCH_MAX_DEG = 60;
/** A sloped fit's RMS at most this share of the flat fit's. */
export const GAIN_MAX = 0.6;
/** And its median absolute residual at most this. */
export const MAD_MAX_M = 0.4;
/** A flat roof: its cells' median absolute deviation from their median at most this. */
export const FLAT_MAD_M = 0.25;
/** A skillion: one plane at least this steep, fitting at least as well as the free gable (within this share). */
export const SKILLION_MIN_DEG = 5;
export const SKILLION_OVER_GABLE = 1.15;
/**
 * Roof cells on or near one line do not fix the roof's fall across it (a
 * narrow outline leaves one row of cells, or a row and a few beside it,
 * and those few alone would set the fall): not read. Near one line: the
 * cells' squared distances from their best line, each counted to at most
 * one cell's spacing squared (a cell far off the line is still one cell,
 * with one cell's say), sum to less than this (square metres). A scale
 * set from the rules above, not from any roof: cells that scatter as far
 * as a flat roof's may (FLAT_MAD_M) fix a fall across the line to about
 * FLAT_MAD_M over the root of that sum, and under this sum that is a
 * skillion's least pitch (SKILLION_MIN_DEG) or more. About 8.2: some 9
 * cells off a long row, or two rows of 16, are under it; cells on one line
 * give 0 but for rounding. It asks that enough cells stand off the line,
 * not what they say: cells enough that stand a step higher still read as
 * a fall.
 */
export const MIN_ACROSS_LINE_M2 = (FLAT_MAD_M / Math.tan((SKILLION_MIN_DEG * Math.PI) / 180)) ** 2;
/** A hip: its fit's RMS under this share of the long-axis gable's. */
export const HIP_OVER_GABLE = 0.8;
/** A ridge read further than this from the long axis: not drawn (the build draws ridges on the long axis only). */
export const AXIS_MAX_DEG = 10;
/** A gable's fall under this (metres a metre: a nanometre) is rounding, not a roof's: on cells at one height its sign changes with where the building stands. */
const ROUNDING_FALL = 1e-9;
/** Cells subsampled to at most this many for the free gable's direction scan. */
const SCAN_CELLS = 2500;
/** The pitch the build draws a map-tagged sloped roof the survey does not read with: a guess. */
export const DEFAULT_PITCH_DEG = 30;
/** The eaves stay at least this over the building's base (roof-heights.mjs MIN_ROOF_M), else the roof is drawn flat, said. */
export const MIN_EAVE_M = MIN_ROOF_M;

export const SHAPES = Object.freeze(["gabled", "hipped", "skillion", "flat", "none"]);
/** The sloped shapes the reading tells apart (so that a hip or a skillion is never taken for a gable). */
const READ_SLOPED = new Set(["gabled", "hipped", "skillion"]);
export const NOT_READ = Object.freeze({
  few_cells: `fewer than ${MIN_ROOF_CELLS} roof cells`,
  cells_on_one_line: "its roof cells lie on or near one line, too few off it to fix its roof's fall across that line",
  off_axis: `its ridge runs more than ${AXIS_MAX_DEG} degrees off the outline's long axis`,
  no_single_shape: "no one shape fits its roof (several ridges, a roof of parts, or a roof neither flat nor sloped: clutter, parapets, steps)",
});
/** The shapes the build draws (PHP-361: gables first; hips wait for a straight skeleton, skillions for their own check). */
const DRAWN = new Set(["gabled"]);

const rad = (d) => (d * Math.PI) / 180;
const deg = (r) => (r * 180) / Math.PI;
const median = (a) => {
  const s = [...a].sort((x, y) => x - y);
  const n = s.length;
  return n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2;
};
const fitStats = (res) => ({ rms: Math.sqrt(res.reduce((s, r) => s + r * r, 0) / res.length), mad: median(res.map(Math.abs)) });
/** A compass bearing (0 north, clockwise) of a plan direction [east, north], in [0, 360). */
const bearingOf = ([e, n]) => ((deg(Math.atan2(e, n)) % 360) + 360) % 360;

// --- The outline's long axis -------------------------------------------------

function hull(points) {
  const p = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cr = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lo = [];
  const up = [];
  for (const q of p) {
    while (lo.length >= 2 && cr(lo.at(-2), lo.at(-1), q) <= 0) lo.pop();
    lo.push(q);
  }
  for (const q of p.reverse()) {
    while (up.length >= 2 && cr(up.at(-2), up.at(-1), q) <= 0) up.pop();
    up.push(q);
  }
  return lo.slice(0, -1).concat(up.slice(0, -1));
}

/**
 * The outline's long axis: its minimum-area rectangle (rotating calipers
 * over the outer rings' hull), { angle (radians from east, of the long
 * side), bearing_deg (its compass bearing, 0 to 180), L, W (the long and
 * short sides), centre [east, north] }.
 */
export function longAxis(footprint) {
  const h = hull(footprint.flatMap((polygon) => polygon[0]));
  invariant(h.length >= 3, "longAxis: an outline with fewer than 3 corners");
  let best = null;
  for (let k = 0; k < h.length; k += 1) {
    const [a, b] = [h[k], h[(k + 1) % h.length]];
    const th = Math.atan2(b[1] - a[1], b[0] - a[0]);
    const [c, s] = [Math.cos(th), Math.sin(th)];
    let [u0, u1, v0, v1] = [Infinity, -Infinity, Infinity, -Infinity];
    for (const q of h) {
      const u = q[0] * c + q[1] * s;
      const v = -q[0] * s + q[1] * c;
      [u0, u1, v0, v1] = [Math.min(u0, u), Math.max(u1, u), Math.min(v0, v), Math.max(v1, v)];
    }
    const area = (u1 - u0) * (v1 - v0);
    if (!best || area < best.area - 1e-9) {
      const [uc, vc] = [(u0 + u1) / 2, (v0 + v1) / 2];
      const long = u1 - u0 >= v1 - v0;
      best = { area, angle: long ? th : th + Math.PI / 2, L: Math.max(u1 - u0, v1 - v0), W: Math.min(u1 - u0, v1 - v0), centre: [uc * c - vc * s, uc * s + vc * c] };
    }
  }
  const angle = ((best.angle % Math.PI) + Math.PI) % Math.PI;
  return { angle, bearing_deg: bearingOf([Math.cos(angle), Math.sin(angle)]) % 180, L: best.L, W: best.W, centre: best.centre };
}

// --- The fits ------------------------------------------------------------------

function lsq(rows, z) {
  const k = rows[0].length;
  const A = Array.from({ length: k }, () => new Float64Array(k));
  const b = new Float64Array(k);
  for (let r = 0; r < rows.length; r += 1) for (let i = 0; i < k; i += 1) {
    b[i] += rows[r][i] * z[r];
    for (let j = 0; j < k; j += 1) A[i][j] += rows[r][i] * rows[r][j];
  }
  for (let i = 0; i < k; i += 1) {
    let p = i;
    for (let r = i + 1; r < k; r += 1) if (Math.abs(A[r][i]) > Math.abs(A[p][i])) p = r;
    [A[i], A[p]] = [A[p], A[i]];
    [b[i], b[p]] = [b[p], b[i]];
    if (Math.abs(A[i][i]) < 1e-12) return null;
    for (let r = i + 1; r < k; r += 1) {
      const f = A[r][i] / A[i][i];
      for (let j = i; j < k; j += 1) A[r][j] -= f * A[i][j];
      b[r] -= f * b[i];
    }
  }
  const x = new Float64Array(k);
  for (let i = k - 1; i >= 0; i -= 1) {
    let s = b[i];
    for (let j = i + 1; j < k; j += 1) s -= A[i][j] * x[j];
    x[i] = s / A[i][i];
  }
  return x;
}

// z = a - s·f: a roof falling at slope s with f (the distance from its ridge).
function fallFit(f, z) {
  const P = lsq(f.map((x) => [1, x]), z);
  if (!P) return null;
  const res = z.map((v, k) => v - (P[0] + P[1] * f[k]));
  const far = Math.max(...f);
  const near = Math.min(...f);
  return { ...fitStats(res), fall: -P[1], ridge_m: P[0] + P[1] * near, pitch_deg: deg(Math.atan(-P[1])), rise_m: -P[1] * (far - near) };
}

// The free gable: z = a - s·|d - c| over every direction (2 degrees) and offset (0.5 m).
function freeGable(cells) {
  const step = Math.max(1, Math.ceil(cells.length / SCAN_CELLS));
  const pick = cells.filter((_, k) => k % step === 0);
  let best = null;
  for (let tdeg = 0; tdeg < 180; tdeg += 2) {
    const [c, s] = [Math.cos(rad(tdeg)), Math.sin(rad(tdeg))];
    const d = pick.map((p) => -p.e * s + p.n * c);
    const lo = Math.min(...d);
    const hi = Math.max(...d);
    for (let cc = lo + 1; cc <= hi - 1; cc += 0.5) {
      let [n, sx, sy, sxx, sxy] = [d.length, 0, 0, 0, 0];
      for (let k = 0; k < n; k += 1) {
        const x = Math.abs(d[k] - cc);
        sx += x;
        sy += pick[k].z;
        sxx += x * x;
        sxy += x * pick[k].z;
      }
      const den = n * sxx - sx * sx;
      if (den <= 1e-9) continue;
      const slope = (n * sxy - sx * sy) / den;
      const a = (sy - slope * sx) / n;
      let sse = 0;
      for (let k = 0; k < n; k += 1) sse += (pick[k].z - (a + slope * Math.abs(d[k] - cc))) ** 2;
      if (slope < -ROUNDING_FALL && (!best || sse < best.sse)) best = { sse, tdeg, cc };
    }
  }
  if (!best) return null;
  const [c, s] = [Math.cos(rad(best.tdeg)), Math.sin(rad(best.tdeg))];
  const fit = fallFit(cells.map((p) => Math.abs(-p.e * s + p.n * c - best.cc)), cells.map((p) => p.z));
  return fit && fit.fall > ROUNDING_FALL ? { ...fit, angle: rad(best.tdeg) } : null;
}

const sloped = (fit, flat) => fit != null && fit.rise_m >= MIN_RISE_M && fit.pitch_deg >= PITCH_MIN_DEG && fit.pitch_deg <= PITCH_MAX_DEG && fit.rms <= GAIN_MAX * flat.rms && fit.mad <= MAD_MAX_M;
const offAxis = (a, b) => {
  const d = Math.abs(deg(a - b)) % 180;
  return Math.min(d, 180 - d);
};

/**
 * What a building's roof cells say its shape is. cells: [{ e, n, z }]
 * (plan east and north of each roof cell's middle; its highest roof return
 * over the building's lowest outline ground); footprint: its plan
 * multipolygon. Returns { shape (gabled, hipped, skillion, flat or none),
 * why (none's reason, NOT_READ; else null; under MIN_ROOF_CELLS cells or
 * with its cells on or near one line nothing is fitted, rms_m null), roof_cells, axis_bearing_deg,
 * ridge_vs_axis_deg (the free gable's ridge against the long axis; null
 * where the free gable is no sloped fit: its direction says nothing. Null
 * does not say the roof is level: a gable or a hip read along the long
 * axis has none where the coarser free gable narrowly fails its checks), pitch_deg, downhill_bearing_deg (a skillion's), ridge_m, eave_m
 * (over the lowest ground: the sloped shape's fit), rms_m { flat, plane,
 * gable, hip, free } }.
 */
export function measureRoofShape(cells, footprint) {
  const axis = longAxis(footprint);
  const base = { roof_cells: cells.length, axis_bearing_deg: round3(axis.bearing_deg), ridge_vs_axis_deg: null, ridge_offset_m: null, pitch_deg: null, downhill_bearing_deg: null, ridge_m: null, eave_m: null, rms_m: null };
  if (cells.length < MIN_ROOF_CELLS) return { shape: "none", why: "few_cells", ...base };
  const z = cells.map((p) => p.z);
  const zMid = median(z);
  const flat = fitStats(z.map((v) => v - zMid));
  // The cells' places from their middle, so that the plane's fit does not
  // depend on where the building stands (plan coordinates can run to
  // millions of metres, and their squares swamp the fit's sums).
  const [eMid, nMid] = [cells.reduce((sum, p) => sum + p.e, 0) / cells.length, cells.reduce((sum, p) => sum + p.n, 0) / cells.length];
  const [de, dn] = [cells.map((p) => p.e - eMid), cells.map((p) => p.n - nMid)];
  // Their squared distances from their best line (the long direction of
  // their places' scatter), summed, each to at most one cell's spacing squared.
  let [see, sen, snn] = [0, 0, 0];
  for (let i = 0; i < cells.length; i += 1) [see, sen, snn] = [see + de[i] * de[i], sen + de[i] * dn[i], snn + dn[i] * dn[i]];
  const along = Math.atan2(2 * sen, see - snn) / 2;
  const [lineE, lineN] = [Math.cos(along), Math.sin(along)];
  let acrossLine = 0;
  for (let i = 0; i < cells.length; i += 1) acrossLine += Math.min((dn[i] * lineE - de[i] * lineN) ** 2, CELL_M ** 2);
  if (acrossLine < MIN_ACROSS_LINE_M2) return { shape: "none", why: "cells_on_one_line", ...base };
  // One plane.
  const P = lsq(cells.map((_, i) => [1, de[i], dn[i]]), z);
  invariant(P, `measureRoofShape: no plane through ${cells.length} roof cells ${acrossLine} m2 off their best line`);
  const planeRes = z.map((v, i) => v - (P[0] + P[1] * de[i] + P[2] * dn[i]));
  const plane = { ...fitStats(planeRes), pitch_deg: deg(Math.atan(Math.hypot(P[1], P[2]))), downhill_bearing_deg: bearingOf([-P[1], -P[2]]) };
  // Along the long axis: u along, v across, from the rectangle's middle.
  const [c, s] = [Math.cos(axis.angle), Math.sin(axis.angle)];
  const u = cells.map((p) => (p.e - axis.centre[0]) * c + (p.n - axis.centre[1]) * s);
  const v = cells.map((p) => -(p.e - axis.centre[0]) * s + (p.n - axis.centre[1]) * c);
  const k = (axis.L - axis.W) / 2;
  // The gable along the long axis, its ridge's place across it read (every 0.25 m).
  let gable = null;
  let offset = 0;
  const [vLo, vHi] = [Math.min(...v), Math.max(...v)];
  for (let c0 = vLo + 0.5; c0 <= vHi - 0.5; c0 += 0.25) {
    const fit = fallFit(v.map((vv) => Math.abs(vv - c0)), z);
    if (fit && fit.fall > ROUNDING_FALL && (!gable || fit.rms < gable.rms)) [gable, offset] = [fit, c0];
  }
  const hip = fallFit(v.map((vv, i) => Math.max(Math.abs(vv), Math.abs(u[i]) - k)), z);
  const free = freeGable(cells);
  const r3 = (x) => (x == null ? null : round3(x));
  const rms_m = { flat: r3(flat.rms), plane: r3(plane.rms), gable: r3(gable?.rms), hip: r3(hip?.rms), free: r3(free?.rms) };
  // Where the ridge runs: read only from a free gable that is a sloped fit.
  // On a level roof every direction fits alike, and the best is noise (the
  // cells' own, or on cells at one height the rounding's, which changes
  // with where the building stands).
  const freeSloped = sloped(free, flat);
  const ridgeVsAxis = freeSloped ? round3(offAxis(free.angle, axis.angle)) : null;
  const out = (shape, why, fit = null) => ({
    shape, why, ...base, ridge_vs_axis_deg: ridgeVsAxis, rms_m,
    ...(fit ? { pitch_deg: round3(fit.pitch_deg), ridge_m: round3(fit.ridge_m), eave_m: round3(fit.ridge_m - fit.rise_m) } : {}),
    ridge_offset_m: shape === "gabled" ? round3(offset) : null,
  });
  const skillion = plane.pitch_deg >= SKILLION_MIN_DEG && plane.rms <= GAIN_MAX * flat.rms && plane.mad <= MAD_MAX_M && (!free || plane.rms <= SKILLION_OVER_GABLE * free.rms);
  if (skillion) {
    const t = cells.map((p) => p.e * Math.sin(rad(plane.downhill_bearing_deg)) + p.n * Math.cos(rad(plane.downhill_bearing_deg)));
    const fall = fallFit(t.map((x) => x - Math.min(...t)), z);
    return { ...out("skillion", null, fall), downhill_bearing_deg: round3(plane.downhill_bearing_deg) };
  }
  const hipFits = sloped(hip, flat) && (!sloped(gable, flat) || hip.rms < HIP_OVER_GABLE * gable.rms);
  if (freeSloped && ridgeVsAxis > AXIS_MAX_DEG && !(hipFits && hip.rms < HIP_OVER_GABLE * free.rms)) return out("none", "off_axis");
  if (hipFits) return out("hipped", null, hip);
  if (sloped(gable, flat)) return out("gabled", null, gable);
  if (flat.mad <= FLAT_MAD_M) return out("flat", null);
  return out("none", "no_single_shape");
}

// --- The choice ------------------------------------------------------------------

export const ROOF_REASONS = Object.freeze({
  survey: "the survey reads it",
  map: "the map's roof:shape",
  map_flat: "the map's roof:shape is flat",
  map_shape_not_drawn: "the map's roof:shape is one the build does not draw",
  read_flat: "the survey reads it flat",
  not_measured: "the survey did not read its roof shape",
  outline_changed: "the outline changed since its roof was read",
  hipped_not_drawn: "a hipped roof: not drawn yet (PHP-361: gables first)",
  skillion_not_drawn: "a skillion: not drawn yet (PHP-361: gables first)",
  ...NOT_READ,
});
/**
 * Which roof the build draws (docs/HEIGHTS.md, Roof shapes). key; tags:
 * the map's; m: its entry in the roof-shapes file, or null; digest: its
 * outline's digest now (roof-heights.mjs outlineDigest). Returns { shape
 * (gabled or flat), shape_by (map, survey or none), reason (ROOF_REASONS),
 * pitch_deg, pitch_by (survey or guess), ridge_offset_m, ridge_offset_by
 * (survey or guess), text }.
 */
export function chooseRoof({ key, tags, m, digest }) {
  const tagged = tags["roof:shape"] ?? null;
  const read = m && m.outline_digest === digest ? m : null;
  const flat = (reason, by = "none") => ({ shape: "flat", shape_by: by, reason, pitch_deg: null, pitch_by: null, ridge_offset_m: null, ridge_offset_by: null, text: `${key}: drawn flat: ${ROOF_REASONS[reason]}` });
  let shape;
  let by;
  if (tagged != null) {
    if (tagged === "flat") return flat("map_flat", "map");
    if (tagged === "hipped" || tagged === "skillion") return flat(`${tagged}_not_drawn`, "map");
    if (!DRAWN.has(tagged)) return { ...flat("map_shape_not_drawn", "map"), text: `${key}: drawn flat: ${ROOF_REASONS.map_shape_not_drawn} (${tagged})` };
    [shape, by] = [tagged, "map"];
  } else if (m && !read) return flat("outline_changed");
  else if (!read) return flat("not_measured");
  else if (read.shape === "none") return flat(read.why);
  else if (read.shape === "flat") return flat("read_flat", "survey");
  else if (!DRAWN.has(read.shape)) return flat(`${read.shape}_not_drawn`, "survey");
  else [shape, by] = [read.shape, "survey"];
  const readSame = read && read.shape === shape && read.pitch_deg != null;
  const [pitch, pitchBy] = readSame ? [read.pitch_deg, "survey"] : [DEFAULT_PITCH_DEG, "guess"];
  // A gable's ridge across the long axis: where the survey read it, else in the middle (a guess).
  const [ridgeOffset, offsetBy] = read?.shape === "gabled" && read.ridge_offset_m != null ? [read.ridge_offset_m, "survey"] : [0, "guess"];
  return {
    shape, shape_by: by, reason: by, pitch_deg: pitch, pitch_by: pitchBy, ridge_offset_m: ridgeOffset, ridge_offset_by: offsetBy,
    text: `${key}: drawn ${shape} (${ROOF_REASONS[by]}), pitch ${pitch} degrees (${pitchBy === "survey" ? "read" : "a guess"}), its ridge ${ridgeOffset} m across the long axis (${offsetBy === "survey" ? "read" : "a guess"})`,
  };
}

// --- The planes ------------------------------------------------------------------

/**
 * A chosen gable's planes over its outline: { planes: [{ a, b, c }]
 * (z = a + b·east + c·north, metres under the ridge: 0 at the ridge, the
 * roof the lower of the two), rise_m (the ridge over the lowest eave, at
 * the outline's corners), axis }. The ridge on the long axis
 * (OSM2World's method), ridge_offset_m across it from the minimum-area
 * rectangle's middle.
 */
export function roofPlanes({ shape, pitch_deg: pitch, ridge_offset_m: offset, ridge_axis }, footprint) {
  invariant(DRAWN.has(shape), `roofPlanes: a ${shape} roof has no planes`);
  invariant(pitch > 0 && pitch < 90, `roofPlanes: a pitch of ${pitch} degrees`);
  invariant(Number.isFinite(offset), `roofPlanes: a gable's ridge offset of ${offset}`);
  const t = Math.tan(rad(pitch));
  const axis = longAxis(footprint);
  const corners = footprint.flatMap((polygon) => polygon[0]);
  // The plane z = -t·(g · (p - q)): falling at t along g from the line through q.
  const falling = ([ge, gn], [qe, qn]) => ({ a: t * (ge * qe + gn * qn), b: -t * ge, c: -t * gn });
  const angle = axis.angle + (ridge_axis === "short_axis" ? Math.PI / 2 : 0);
  const along = [Math.cos(angle), Math.sin(angle)];
  const across = [-along[1], along[0]];
  const ridge = [axis.centre[0] + offset * across[0], axis.centre[1] + offset * across[1]];
  const planes = [falling(across, ridge), falling([-across[0], -across[1]], ridge)];
  const rise = Math.max(...corners.map(([e, n]) => -roofHeightAt(planes, e, n)));
  return { planes, rise_m: rise, axis };
}

/** The roof's height at a plan point, under its ridge (≤ 0 inside the roof): the lowest of its planes. */
export function roofHeightAt(planes, e, n) {
  let z = Infinity;
  for (const p of planes) z = Math.min(z, p.a + p.b * e + p.c * n);
  return z;
}

// --- The roof-shapes file ------------------------------------------------------------------

const BUILDING_FIELDS = ["source_key", "outline_digest", "cells", "roof_cells", "shape", "why", "axis_bearing_deg", "ridge_vs_axis_deg", "ridge_offset_m", "pitch_deg", "downhill_bearing_deg", "ridge_m", "eave_m", "rms_m"];

/** Checks a roof-shapes file's body; throws naming `label`. */
export function validateRoofShapes(body, label) {
  invariant(body?.format === ROOF_SHAPES_FORMAT, `${label}: not a roof-shapes file (${ROOF_SHAPES_FORMAT})`);
  invariant(body.version === ROOF_SHAPES_VERSION, `${label}: version ${body.version} of the roof-shapes file; this harness reads version ${ROOF_SHAPES_VERSION}`);
  invariant(body.method?.version === ROOF_METHOD_VERSION, `${label}: measured by method version ${body.method?.version}; this harness reads version ${ROOF_METHOD_VERSION}: derive the roof shapes again (node pipeline/derive-roof-shapes.mjs)`);
  validateSurvey(body.survey, `${label} survey`);
  invariant(typeof body.square === "string" && Array.isArray(body.buildings), `${label}: needs square and buildings`);
  const num = (v) => typeof v === "number" && Number.isFinite(v);
  const numOrNull = (v) => v === null || num(v);
  body.buildings.forEach((b, k) => {
    const at = `${label} buildings[${k}]`;
    invariant(b != null && typeof b === "object" && Object.keys(b).sort().join() === [...BUILDING_FIELDS].sort().join(), `${at}: needs exactly ${BUILDING_FIELDS.join(", ")}`);
    invariant(typeof b.source_key === "string" && /^[nwr]\d+$/u.test(b.source_key), `${at}.source_key: a map key (w123, r45)`);
    invariant(typeof b.outline_digest === "string" && /^sha256:[0-9a-f]{32}$/u.test(b.outline_digest), `${at}.outline_digest`);
    invariant(Number.isInteger(b.cells) && b.cells >= 1 && Number.isInteger(b.roof_cells) && b.roof_cells >= 0 && b.roof_cells <= b.cells, `${at}: cells and roof_cells, whole numbers, roof_cells at most cells`);
    invariant(SHAPES.includes(b.shape), `${at}.shape: one of ${SHAPES.join(", ")}, not ${JSON.stringify(b.shape)}`);
    invariant(b.shape === "none" ? Object.hasOwn(NOT_READ, b.why) : b.why === null, `${at}.why: a reason (${Object.keys(NOT_READ).join(", ")}) exactly when its shape is none`);
    for (const f of ["axis_bearing_deg"]) invariant(num(b[f]), `${at}.${f}: a number`);
    for (const f of ["ridge_vs_axis_deg", "pitch_deg", "downhill_bearing_deg", "ridge_m", "eave_m"]) invariant(numOrNull(b[f]), `${at}.${f}: a number or null`);
    invariant(READ_SLOPED.has(b.shape) === (b.pitch_deg !== null), `${at}.pitch_deg: read exactly for a sloped shape`);
    invariant((b.shape === "skillion") === (b.downhill_bearing_deg !== null), `${at}.downhill_bearing_deg: read exactly for a skillion`);
    invariant((b.shape === "gabled") === num(b.ridge_offset_m), `${at}.ridge_offset_m: read exactly for a gable`);
    invariant(b.rms_m === null || (typeof b.rms_m === "object" && Object.values(b.rms_m).every(numOrNull)), `${at}.rms_m: the fits' RMS, or null where not fitted`);
  });
  return body;
}

// Keep the perimeter fixed. A hip has one or two interior high points,
// a skillion has a constant slope over the perimeter triangulation.
function roofFacets(ring, peaks, drop) {
  const points = [...ring, ...peaks];
  const del = new Delaunator(points.flat());
  const edges = new Constrainautor(del);
  ring.forEach((_, i) => edges.constrainOne(i, (i + 1) % ring.length));
  if (peaks.length === 2) edges.constrainOne(ring.length, ring.length + 1);
  const facets = [];
  for (let i = 0; i < del.triangles.length; i += 3) {
    const face = Array.from(del.triangles.subarray(i, i + 3), j => points[j]);
    const centre = [0, 1].map(k => (face[0][k] + face[1][k] + face[2][k]) / 3);
    if (!pointInRing(centre, ring)) continue;
    const area = signedRingArea(face);
    if (Math.abs(area) < 1e-9) continue;
    if (area < 0) face.reverse();
    facets.push(face.map(p => [...p, -drop(p)]));
  }
  invariant(facets.length === ring.length + 2 * peaks.length - 2, "incomplete roof triangulation");
  return { facets };
}

// Estimate a branching ridge from the inside diagonals of the constrained
// triangulation. Shared midpoints join neighbouring wings. The clearance
// to the nearest eave sets the height, so a narrow wing has a lower ridge.
function compoundHip(ring) {
  const line = [...ring, ring[0]];
  const index = new Map(ring.map((p, i) => [String(p), i]));
  const facets = [];
  const ridge = p => [...p, distanceToLine(p, line)];
  for (const face of roofFacets(ring, [], () => 0).facets) {
    const corners = face.map(([x, y]) => index.get(String([x, y])));
    const mid = face.map(([x, y], i) => {
      const j = (i + 1) % 3;
      const gap = Math.abs(corners[i] - corners[j]);
      if (gap === 1 || gap === ring.length - 1) return null;
      return ridge([(x + face[j][0]) / 2, (y + face[j][1]) / 2]);
    });
    if (mid.filter(Boolean).length === 2) {
      // Join both ridge points directly across a run.
      const i = mid.indexOf(null), j = (i + 1) % 3, k = (i + 2) % 3;
      facets.push([face[i], face[j], mid[j]], [face[i], mid[j], mid[k]], [mid[j], face[k], mid[k]]);
    } else {
      // At a junction or a hip end, meet at the triangle's incentre.
      const length = face.map((_, i) => {
        const a = face[(i + 1) % 3], b = face[(i + 2) % 3];
        return Math.hypot(a[0] - b[0], a[1] - b[1]);
      });
      const perimeter = length.reduce((a, b) => a + b);
      const centre = ridge([0, 1].map(d => face.reduce((s, p, i) => s + p[d] * length[i], 0) / perimeter));
      face.forEach((a, i) => {
        const b = face[(i + 1) % 3];
        if (mid[i]) facets.push([a, mid[i], centre], [mid[i], b, centre]);
        else facets.push([a, b, centre]);
      });
    }
  }
  const run = Math.max(...facets.flat().map(p => p[2]));
  return { run, facets: facets.map(f => f.map(([x, y, h]) => [x, y, h / run - 1])) };
}

/** Decorated buildings share one roof across all viewing distances.
 * Use a photo only when neither the map nor the survey picked a shape. */
export function chooseLookRoof({ key, choice, look, footprint, height, levels, parts, changed, openings, measurement, tags = {} }) {
  const photo = choice.shape_by === "none";
  const shape = photo ? look.picks.roof_shape[0] :
    choice.reason === "hipped_not_drawn" ? "hipped" :
    choice.reason === "skillion_not_drawn" ? "skillion" : choice.shape;
  const by = photo ? "photo" : choice.shape_by;
  const flat = why => ({ roof: null, decision: {
    ...choice, shape, shape_by: by, drawn: "flat", ...(why ? { not_sloped: why } : {}),
    text: why ? `${key}: drawn flat (${shape}, ${by}): ${why}` : photo ? `${key}: flat in photo` : choice.text,
  } });
  if (shape === "cannot_tell") return { roof: null, decision: { ...choice, drawn: "flat" } };
  if (shape === "flat") return flat();
  const compound = shape === "complex" && look.roof?.material === "tile";
  if (!compound && !["gabled", "stepped_gable", "hipped", "skillion"].includes(shape)) return flat("no supported roof shape");
  if (parts) return flat("in_parts");
  if (changed) return flat("outline_changed_by_rule");
  if (openings) return flat("openings");
  if (footprint.length !== 1 || footprint[0].length !== 1) return flat("requires one outline without holes");
  let [[ring]] = footprint;
  if (ring[0].every((v, i) => v === ring.at(-1)[i])) ring = ring.slice(0, -1);
  if (signedRingArea(ring) < 0) ring = [...ring].reverse();
  const axis = longAxis(footprint);
  const survey = !photo && measurement?.shape === shape ? measurement : null;
  const pickedAxis = look.picks.ridge_axis[0];
  if (photo && shape !== "skillion" && pickedAxis === "oblique") return flat("oblique ridge without a bearing");
  const short = photo && pickedAxis === "short_axis";
  const ridge_axis = compound || shape === "skillion" ? null : short ? "short_axis" : "long_axis";
  const angle = axis.angle + (short ? Math.PI / 2 : 0);
  const along = [Math.cos(angle), Math.sin(angle)];
  const offset = choice.ridge_offset_m ?? 0;
  const hip = compound ? compoundHip(ring) : null;
  let run = hip?.run ?? (short ? axis.L : axis.W) / 2 + Math.abs(offset);
  let downhill, high, bearing;
  if (shape === "skillion") {
    const direction = tags["roof:direction"];
    bearing = direction != null && String(direction).trim() && Number.isFinite(Number(direction)) ? Number(direction) : survey?.downhill_bearing_deg;
    const a = bearing == null ? angle + Math.PI / 2 : rad(90 - bearing);
    downhill = ([x, y]) => x * Math.cos(a) + y * Math.sin(a);
    high = Math.min(...ring.map(downhill));
    run = Math.max(...ring.map(downhill)) - high;
  }
  const measured = survey?.pitch_deg ?? (choice.pitch_by === "survey" ? choice.pitch_deg : null);
  let rise = run * Math.tan(rad(measured ?? 15));
  const useMeasurement = measured != null && height - rise >= MIN_EAVE_M;
  if (!useMeasurement) {
    // Leave space for the facade's 5 cm cap and 2.4 m per mapped floor.
    const reserved = levels > 0 && height >= levels * 2.4 ? levels * 2.4 + 0.1 : height * 0.75;
    rise = Math.min(rise, height - Math.max(MIN_EAVE_M + 0.1, reserved));
    if (!(rise >= 0.05)) return flat("eave_low");
  }
  const pitch_deg = useMeasurement ? measured : deg(Math.atan(rise / run));
  let planes, wings;
  let drawn = shape;
  if (hip) {
    planes = { facets: hip.facets.map(face => face.map(([x, y, z]) => [x, y, z * rise])) };
  } else if (shape === "gabled" || shape === "stepped_gable") {
    const stepped = photo && offsetGables(ring, along);
    if (stepped) {
      wings = stepped.wings;
      planes = { facets: stepped.facets.map(face => face.map(([x, y, z]) => [x, y, z * rise])) };
    } else {
      // The photo establishes the gable even if the outline cannot locate
      // paired steps. Report that difference instead of inventing a split.
      drawn = "gabled";
      ({ planes, rise_m: rise } = roofPlanes({ shape: drawn, pitch_deg, ridge_axis, ridge_offset_m: offset }, footprint));
    }
  } else if (shape === "hipped") {
    const half = (axis.L - axis.W) / 2 * (short ? axis.W / axis.L : 1);
    const peaks = (half < 0.05 ? [0] : [-half, half]).map(d => axis.centre.map((v, i) => v + d * along[i]));
    if (peaks.some(p => !pointInRing(p, ring)) ||
        (peaks.length === 2 && ring.some((a, i) => segmentsIntersect(...peaks, a, ring[(i + 1) % ring.length])))) return flat("hip ridge outside outline");
    planes = roofFacets(ring, peaks, p => peaks.includes(p) ? 0 : rise);
  } else {
    planes = roofFacets(ring, [], p => rise * (downhill(p) - high) / run);
  }
  const pitch_by = useMeasurement ? "survey" : "guess";
  const decision = {
    shape, shape_by: by, drawn, reason: by, ridge_axis,
    ...(wings ? { wings } : {}),
    ...(compound ? { ridges_by: "guess" } : ridge_axis ? { ridge_axis_by: photo && pickedAxis === ridge_axis ? "photo" : survey || useMeasurement ? "survey" : "guess" } :
      { downhill_bearing_deg: bearing ?? (360 - deg(angle)) % 360, downhill_by: bearing == null ? "guess" : tags["roof:direction"] != null ? "map" : "survey" }),
    pitch_deg: round3(pitch_deg), pitch_by, rise_m: round3(rise), eave_over_base_m: round3(height - rise),
    ridge_offset_m: drawn === "gabled" && !wings ? offset : null,
    ridge_offset_by: drawn === "gabled" && !wings ? choice.ridge_offset_by ?? "guess" : null,
    text: `${key}: drawn ${drawn} (${by})${compound ? ", ridge layout (guess)" : ""}${wings ? ", " + wings + " wings" : ""}, rise ${round3(rise)} m (${pitch_by})${drawn !== shape ? ", no matching paired steps in the outline" : ""}`,
  };
  return { roof: { shape: drawn, ridge_axis, planes, rise_m: rise }, decision };
}
