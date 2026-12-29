// Steep faces that people lined (docs/MAPPED_WALLS.md, A lined slope): the walls of a
// reservoir, a slope under sprayed concrete. The survey's laser hits lie within some
// 2 cm of such a face, and stray 4 cm or more from soil and from rock. Each becomes an
// area of the ground, as a mapped one is. The ground's height stays the survey's. How
// smooth it is is measured; that it is concrete is inferred.
import { ClipType, combine } from "./booleans.mjs";
import { SURVEY_FACE, classify } from "./classify.mjs";
import { AT_BUILDINGS_REACH_M, hitIndex } from "./ground-at-buildings.mjs";
import { area, pointInMultiPolygon } from "./geometry.mjs";
import { reach } from "./reach.mjs";
import { round3 } from "./util.mjs";
import { BoxIndex, boxOf } from "./way-geometry.mjs";

// Set against dated aerial and street photos (docs/MAPPED_WALLS.md). stray_m holds for the survey it was set on.
export const SMOOTH = Object.freeze({
  // Round each metre of ground at least this steep (39°),
  slope: 0.8,
  // a gently curved patch is laid through the hits this near, and how far they stray from it is taken.
  patch_m: 1.25,
  // A spot is smooth where, of the steep metres this near, the smoother third strays no more than this: at
  // its crest and its foot a patch takes in the ground beside the face.
  within_m: 3,
  share: 0.35,
  stray_m: 0.023,
  // From there a face runs on over this many metres of the same slope that stray a little more: a worn or patched part of it. Rock starts at 3.6 cm.
  on_m: 4,
  worn_m: 0.03,
  // Machines dress earth as smooth, up to one in one (45°): of the steep metres this near, the middle one is steeper.
  stands: 1.2,
  // A face is at least this large and rises at least this much, within so many metres of each of its spots.
  round_m: 5,
  least_m2: 20,
  rise_m: 2,
});
// Too few hits to lay a patch through, and too few steep metres to judge a spot by.
const FEW_HITS = 14, FEW_SPOTS = 8;
// A face is cut at the borders of squares this many metres a side.
const SQUARE_M = 32;
// Squares lie this many each way of the place's middle, at most.
const HALF = 2 ** 15;
// Over how much of a slope an outline runs from one metre to the next.
const SOFT_SLOPE = 0.3;

const key = (i, j) => i * 0x4000000 + j;

/** Solves a small symmetric system in place (Gauss, the largest pivot first). */
function solve(A, b) {
  const n = b.length;
  for (let k = 0; k < n; k += 1) {
    let p = k;
    for (let r = k + 1; r < n; r += 1) if (Math.abs(A[r][k]) > Math.abs(A[p][k])) p = r;
    if (Math.abs(A[p][k]) < 1e-12) return null;
    [A[k], A[p]] = [A[p], A[k]]; [b[k], b[p]] = [b[p], b[k]];
    for (let r = k + 1; r < n; r += 1) {
      const by = A[r][k] / A[k][k];
      for (let c = k; c < n; c += 1) A[r][c] -= by * A[k][c];
      b[r] -= by * b[k];
    }
  }
  for (let k = n - 1; k >= 0; k -= 1) {
    for (let c = k + 1; c < n; c += 1) b[k] -= A[k][c] * b[c];
    b[k] /= A[k][k];
  }
  return b;
}

/** The least squares of some rows ([values..., what they give]). */
function fitted(rows, n) {
  const A = Array.from({ length: n }, () => new Float64Array(n)), b = new Float64Array(n);
  for (const row of rows) for (let r = 0; r < n; r += 1) { b[r] += row[r] * row[n]; for (let c = 0; c < n; c += 1) A[r][c] += row[r] * row[c]; }
  return solve(A, b);
}

/** The ground round (x, y): { height, slope, stray (metres, where it is steep) }, or null for too few hits. */
function patchAt(x, y, index, hits) {
  const near = [];
  index.near(x, y, SMOOTH.patch_m, (k) => near.push([hits[3 * k] - x, hits[3 * k + 1] - y, hits[3 * k + 2]]));
  if (near.length < FEW_HITS) return null;
  const base = near[0][2], plane = fitted(near.map(([a, b, z]) => [1, a, b, z - base]), 3);
  if (!plane) return null;
  const [at, p, q] = plane, slope = Math.hypot(p, q), long = Math.hypot(1, slope), height = base + at;
  if (slope < SMOOTH.slope) return { height, slope };
  // Along the face, up it, and straight out of it.
  const rows = near.map(([a, b, z]) => {
    const c = z - height, u = (p * a + q * b + slope * slope * c) / (slope * long), v = (-q * a + p * b) / slope;
    return [1, u, v, u * u, v * v, u * v, (c - p * a - q * b) / long];
  }).filter(([, u, v]) => Math.hypot(u, v) < 1.2 * SMOOTH.patch_m);
  const curved = rows.length < FEW_HITS ? null : fitted(rows, 6);
  if (!curved) return { height, slope };
  const off = Float64Array.from(rows, (row) => Math.abs(row[6] - curved.reduce((sum, v, n) => sum + v * row[n], 0))).sort();
  // The middle one, as the standard error that would give it.
  return { height, slope, stray: 1.4826 * off[off.length >> 1] * Math.sqrt(rows.length / (rows.length - 6)) };
}

/** taken(x, y): whether it is known what the ground there is: rock or water on the map (water is held flat), or a hand-made piece or the site of a building that is gone (pieces: their footprints). */
export function rockOrMade(features, pieces) {
  const index = new BoxIndex();
  for (const site of [...pieces, ...features.filter((f) => f.area && ["area_rock", "area_water"].includes(classify(f)?.material)).map((f) => f.area)]) index.add(boxOf(site.flat(2)), site);
  return (x, y) => index.near([x, y, x, y]).some((area) => pointInMultiPolygon([x, y], area));
}

/** The part of the square between four spots (their values, from the south-west round by the south-east) that is over zero. */
export function partOver(i, j, values) {
  const corners = [[i, j], [i + 1, j], [i + 1, j + 1], [i, j + 1]].map(([a, b]) => [a + 0.5, b + 0.5]), rings = [];
  // Where the outline crosses a side, reckoned the same from both squares beside it.
  const cross = (a, b) => {
    const [m, n] = corners[a][0] < corners[b][0] || corners[a][1] < corners[b][1] ? [a, b] : [b, a], t = values[m] / (values[m] - values[n]);
    return [0, 1].map((c) => round3(corners[m][c] + t * (corners[n][c] - corners[m][c])));
  };
  const over = values.map((v) => v > 0);
  // Two corners that face each other, and only those, are two parts.
  if (over[0] === over[2] && over[1] === over[3] && over[0] !== over[1]) {
    for (const k of over[0] ? [0, 2] : [1, 3]) rings.push([cross((k + 3) % 4, k), corners[k], cross(k, (k + 1) % 4)]);
    return rings;
  }
  const ring = [];
  for (let k = 0; k < 4; k += 1) { if (over[k]) ring.push(corners[k]); if (over[k] !== over[(k + 1) % 4]) ring.push(cross(k, (k + 1) % 4)); }
  return ring.length > 2 ? [ring] : [];
}

/**
 * The lined faces at some steep spots (unmapped-walls.mjs steepSpots()):
 * { faces: [{ source_key, tags, line, area, point, found: { height_m, slope_deg, stray_m, area_m2 } }], left: { why: square metres } }.
 * hits: where the survey's laser hit open ground ([x, y, z, ...]); taken: rockOrMade().
 * A spot is judged by what lies round it, and a face is cut at the borders of fixed
 * squares: two blocks that hold a square and what is near it find the same.
 */
export function findSmoothFaces({ spots: steep, hits, taken }) {
  reach(Math.hypot(SQUARE_M, SQUARE_M) + 2 * SMOOTH.round_m + SMOOTH.on_m + 1 + SMOOTH.within_m + SMOOTH.patch_m + AT_BUILDINGS_REACH_M, "a lined slope");
  const index = hitIndex(hits, Array.from({ length: hits.length / 3 }, (_, k) => k)), left = {}, spots = new Map();
  for (let k = 0; k < steep.length; k += 2) {
    const [i, j] = [steep[k] >> 1, steep[k + 1] >> 1];
    if (spots.has(key(i, j))) continue;
    const patch = taken(i + 0.5, j + 0.5) ? null : patchAt(i + 0.5, j + 0.5, index, hits);
    spots.set(key(i, j), patch && { i, j, ...patch, over: Math.max(-1, Math.min(1, (patch.slope - SMOOTH.slope) / SOFT_SLOPE)) });
  }
  const round = ({ i, j }, metres, visit) => {
    const r = Math.ceil(metres);
    for (let a = -r; a <= r; a += 1) for (let b = -r; b <= r; b += 1) if (a * a + b * b <= metres * metres) { const other = spots.get(key(i + a, j + b)); if (other) visit(other); }
  };
  const leave = (spot, why) => { left[why] = (left[why] ?? 0) + 1; spot.over = -1; };
  const judged = [...spots.values()].filter((s) => s && s.over > 0), worn = [];
  for (const spot of judged) {
    const strays = [], slopes = [];
    round(spot, SMOOTH.within_m, (s) => { if (s.stray != null) { strays.push(s.stray); slopes.push(s.slope); } });
    if (strays.length < FEW_SPOTS) continue;
    spot.strays = strays.sort((a, b) => a - b)[Math.floor(SMOOTH.share * (strays.length - 1))];
    spot.stands = slopes.sort((a, b) => a - b)[slopes.length >> 1];
  }
  for (const spot of judged) {
    if (spot.strays == null) leave(spot, "few hits");
    else if (spot.strays > SMOOTH.worn_m) leave(spot, "rough");
    else if (spot.stands < SMOOTH.stands) leave(spot, "gentle enough for earth");
    else if (spot.strays > SMOOTH.stray_m) { worn.push([spot, spot.over]); spot.over = -1; }
  }
  const smooth = judged.filter((s) => s.over > 0), small = [];
  for (const spot of smooth) {
    let [count, low, high] = [0, Infinity, -Infinity];
    round(spot, SMOOTH.round_m, (s) => { if (s.over > 0) { count += 1; low = Math.min(low, s.height); high = Math.max(high, s.height); } });
    if (count < SMOOTH.least_m2) small.push([spot, "small"]); else if (high - low < SMOOTH.rise_m) small.push([spot, "low"]);
  }
  for (const [spot, why] of small) leave(spot, why);
  // A few that pass at the middle of a small patch are no face for the rest to run on from.
  const few = smooth.filter((spot) => { let count = 0; if (spot.over > 0) round(spot, SMOOTH.round_m, (s) => { count += s.over > 0; }); return spot.over > 0 && count < SMOOTH.least_m2 / 2; });
  for (const spot of few) leave(spot, "small");
  for (let metre = 0; metre < SMOOTH.on_m; metre += 1) {
    const joins = worn.filter(([spot]) => { let beside = false; if (spot.over < 0) round(spot, Math.SQRT2, (s) => { beside ||= s.over > 0; }); return beside; });
    for (const [spot, over] of joins) spot.over = over;
  }
  for (const [spot] of worn) if (spot.over < 0) leave(spot, "rough");
  // Of the nine square metres round one: single ones neither stick out nor are missing. own: takes those of the face.
  const even = (i, j, own) => {
    if (spots.get(key(i, j)) === null) return -1;
    let sum = 0;
    for (let a = -1; a <= 1; a += 1) for (let b = -1; b <= 1; b += 1) { const s = spots.get(key(i + a, j + b)); sum += s?.over ?? -1; if (s?.over > 0) own.add(s); }
    return sum / 9;
  };
  const squares = new Map();
  for (const spot of spots.values()) if (spot?.over > 0) for (let a = -2; a <= 1; a += 1) for (let b = -2; b <= 1; b += 1) {
    const [i, j] = [spot.i + a, spot.j + b], [m, n] = [Math.floor(i / SQUARE_M), Math.floor(j / SQUARE_M)], square = (m + HALF) * 2 * HALF + n + HALF;
    if (!squares.has(square)) squares.set(square, new Map());
    squares.get(square).set(key(i, j), [i, j]);
  }
  const faces = [];
  for (const [square, cells] of [...squares].sort(([a], [b]) => a - b)) {
    const parts = [], faced = new Set();
    for (const [i, j] of cells.values()) {
      const values = [[i, j], [i + 1, j], [i + 1, j + 1], [i, j + 1]].map(([a, b]) => even(a, b, faced));
      for (const ring of partOver(i, j, values)) parts.push([ring]);
    }
    if (!parts.length) continue;
    const own = [...faced], outline = combine(ClipType.Union, parts, []), middle = (of) => own.map(of).sort((a, b) => a - b)[own.length >> 1], heights = own.map((s) => s.height);
    // Named by its square, below zero: OSM's own ids for what is not in the map.
    faces.push({ source_key: `r-${square}`, tags: { [SURVEY_FACE]: "smooth" }, line: null, area: outline, point: null,
      found: { height_m: round3(Math.max(...heights) - Math.min(...heights)), slope_deg: Math.round((Math.atan(middle((s) => s.slope)) * 180) / Math.PI), stray_m: round3(middle((s) => s.strays)), area_m2: round3(area(outline)) } });
  }
  return { faces, left };
}
