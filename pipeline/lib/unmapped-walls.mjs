// Walls the map lacks (docs/MAPPED_WALLS.md, A wall the map lacks). Where the
// survey's laser hit level ground above and level ground below, with nothing
// between them, there stands a vertical face. The survey's grid smears it into
// a bank. Each such face becomes a line, as a mapped retaining wall is one, and
// is fitted with those. What is drawn there is invented: only the step is measured.
import { belowGround, classify } from "./classify.mjs";
import { pointInMultiPolygon } from "./geometry.mjs";
import { AT_BUILDINGS_REACH_M, hidesGround, hitIndex, wallDistance } from "./ground-at-buildings.mjs";
import { reach } from "./reach.mjs";
import { round3 } from "./util.mjs";
import { BoxIndex, boxOf, grow, nearestOn, segmentsMeet } from "./way-geometry.mjs";

// Set against dated aerial and street photos (docs/MAPPED_WALLS.md).
export const FACES = Object.freeze({
  // The ground hits this far round a spot are parted into an upper and a lower level,
  round_m: 3,
  // at least this far apart, with no hit in at least half of that.
  height_m: 1.5,
  // Each is ground one can stand on: no steeper, and no rougher, than this,
  slope: 0.7,
  rough_m: 0.35,
  // and they come this near each other in plan. A bank's foot and crest lie farther apart.
  apart_m: 1.3,
  // A shorter face is left as it is.
  length_m: 3,
  // The map's own walls, piers and bridges, and hand-made pieces, explain a step this near them.
  explained_m: 3,
  // A face runs straight on to a building this near its end, if no hit there speaks against it.
  run_on_m: 2.5,
});
// Spots half a metre apart, at the same places in every block.
const GRID_M = 0.5;
// Too few hits to tell a level by, and round a spot.
const FEW = 6, FEW_ROUND = 16;
// The survey's grid says where to look: where it drops by this share of a face's height over round_m.
const SMEARED = 0.7;
// A face stands across a path where the way over it runs more than this along the path (a cosine).
const ACROSS = 0.6;
// How far off its traced run a line may be drawn.
const STRAIGHT_M = 0.3;
// The way a face runs on is that of its last metres.
const TOWARD_M = 2;
// The survey's grid is drawn again this far off a face, from ground hits as near,
const ASIDE_M = 4;
// where it lies more than this off the ground on its side, towards the other level.
const OFF_M = 0.5;
// A line this near a building is at it.
const TOUCHES_M = 0.02;
// A line is cut at the borders of squares this many spots a side: its bends are chosen inside one alone.
const SQUARE = 56;
// The squares hits are asked for by.
export const STEEP_M = 4;
// Squares lie this many each way of the place's middle, at most.
const HALF = 2 ** 15;
// How far from a wall its fit changes the ground, and the cut end of another wall changes it (transfer/observe.py near_walls).
const FIT_M = 57;

const key = (i, j) => i * 0x4000000 + j;
const centre = (i) => (i + 0.5) * GRID_M;

/** Whether the ground drops at spot (i, j), as `height(i, j)` smears it. */
function steepAt(height, i, j) {
  const half = FACES.round_m / GRID_M / 2, across = Math.round(half / Math.SQRT2);
  return [[half, 0], [0, half], [across, across], [across, -across]].some(([a, b]) => Math.abs(height(i + a, j + b) - height(i - a, j - b)) >= SMEARED * FACES.height_m);
}

/** The steep spots of some grid cells (rects: [west, south, east, north], metres), by the survey's grid as it came: [i, j, ...]. */
export function steepSpots(rects, heightAt) {
  const spots = [], by = FACES.round_m / GRID_M / 2;
  for (const rect of rects) {
    const [w, s, e, n] = rect.map((v) => Math.floor(v / GRID_M)), across = e - w + 2 + 2 * by, heights = new Float64Array(across * (n - s + 2 + 2 * by));
    for (let k = 0; k < heights.length; k += 1) heights[k] = heightAt(centre(w - by + (k % across)), centre(s - by + Math.floor(k / across))) ?? NaN;
    const height = (i, j) => heights[(j - s + by) * across + i - w + by];
    // One more to the east and north: a square of four spots is its south-west one's.
    for (let j = s; j <= n + 1; j += 1) for (let i = w; i <= e + 1; i += 1) if (steepAt(height, i, j)) spots.push(i, j);
  }
  return spots;
}

/** The squares, STEEP_M a side, that hold what decides about some steep spots: [i, j, ...]. */
export function steepSquares(spots) {
  const squares = new Map(), by = FACES.round_m;
  for (let k = 0; k < spots.length; k += 2) for (const x of [-by, 0, by]) for (const y of [-by, 0, by]) {
    const [a, b] = [Math.floor((centre(spots[k]) + x) / STEEP_M), Math.floor((centre(spots[k + 1]) + y) / STEEP_M)];
    squares.set(key(a, b), [a, b]);
  }
  return [...squares.values()].flat();
}

// A plane through some hits (their indices), held towards level where they say little: { at (its height at the spot), slope, rough }.
function level(own, hits, x, y) {
  const n = own.length, held = n * 0.1;
  let [xx, xy, yy, sx, sy, xz, yz, sz] = [held, 0, held, 0, 0, 0, 0, 0];
  for (const k of own) {
    const a = hits[3 * k] - x, b = hits[3 * k + 1] - y, z = hits[3 * k + 2];
    xx += a * a; xy += a * b; yy += b * b; sx += a; sy += b; xz += a * z; yz += b * z; sz += z;
  }
  const A = xx - (sx * sx) / n, B = xy - (sx * sy) / n, C = yy - (sy * sy) / n, D = xz - (sx * sz) / n, E = yz - (sy * sz) / n, det = A * C - B * B;
  const p = (D * C - E * B) / det, q = (A * E - B * D) / det, at = (sz - p * sx - q * sy) / n;
  const off = Float64Array.from(own, (k) => Math.abs(p * (hits[3 * k] - x) + q * (hits[3 * k + 1] - y) + at - hits[3 * k + 2])).sort();
  return { at, slope: Math.hypot(p, q), rough: off[n >> 1] };
}

/** How near two levels come in plan: the mean of the three nearest pairs, each of another upper hit. */
function apart(low, high, hits) {
  const nearest = Float64Array.from(high, (k) => {
    let least = Infinity;
    for (const q of low) { const a = hits[3 * k] - hits[3 * q], b = hits[3 * k + 1] - hits[3 * q + 1], d = a * a + b * b; if (d < least) least = d; }
    return least;
  }).sort();
  return (Math.sqrt(nearest[0]) + Math.sqrt(nearest[1]) + Math.sqrt(nearest[2])) / 3;
}

/** What the hits round a spot show: a face { step, middle, uphill (a unit vector) }, or why none ("left"). */
function faceAt(x, y, index, hits) {
  const near = [], z = (k) => hits[3 * k + 2];
  index.near(x, y, FACES.round_m, (k) => near.push(k));
  if (near.length < FEW_ROUND) return { left: "few hits" };
  near.sort((a, b) => z(a) - z(b));
  let gap = 0, at = 0;
  for (let k = FEW; k + FEW < near.length; k += 1) if (z(near[k]) - z(near[k - 1]) > gap) { gap = z(near[k]) - z(near[k - 1]); at = k; }
  if (gap < FACES.height_m / 2) return { left: "no gap" };
  const low = near.slice(0, at), high = near.slice(at), below = level(low, hits, x, y), above = level(high, hits, x, y), step = above.at - below.at;
  if (step < FACES.height_m) return { left: "low" };
  if (gap < step / 2) return { left: "no gap" };
  if (Math.max(below.slope, above.slope) > FACES.slope) return { left: "slope" };
  if (Math.max(below.rough, above.rough) > FACES.rough_m) return { left: "rough" };
  if (apart(low, high, hits) > FACES.apart_m) return { left: "far apart" };
  const mean = (own, c) => own.reduce((sum, k) => sum + hits[3 * k + c], 0) / own.length, up = [0, 1].map((c) => mean(high, c) - mean(low, c)), size = Math.hypot(...up);
  return { step, middle: (z(near[at]) + z(near[at - 1])) / 2, uphill: up.map((v) => v / size) };
}

/**
 * taken(x, y, uphill): whether the map says what is there: a building, a vehicle road on the ground (beside one
 * bank-walls.mjs puts a wall at its edge), water, or, within explained_m, a wall, a pier, a bridge (deckWays()), a cliff, the shore or a hand-made piece or the site of a building that is gone (pieces: their footprints). With
 * the way uphill over a face: also a path or steps the face would stand across. Along one it stands: a path's width is a guess.
 */
export function takenByMap(features, deckWays, pieces) {
  const index = new BoxIndex(), decks = new Map(deckWays.map((d) => [d.key, d.width_m]));
  const add = (lines, area, within, path = false) => { if (lines.length) index.add(grow(boxOf(lines.flat()), within), { lines, area, within, path }); };
  const closed = (area) => area.flat().map((ring) => [...ring, ring[0]]);
  for (const area of pieces) add(closed(area), area, FACES.explained_m);
  for (const f of features) {
    const { line, area, tags } = f, rings = (area && closed(area)) ?? (line?.length > 1 ? [line] : []);
    if (belowGround(tags)) continue;
    if (["wall", "retaining_wall"].includes(tags.barrier) || ["pier", "bridge"].includes(tags.man_made)) add(rings, area, FACES.explained_m);
    else if (["coastline", "cliff"].includes(tags.natural)) add(rings, null, FACES.explained_m);
    else if (decks.has(f.source_key)) add(rings, null, decks.get(f.source_key) / 2 + FACES.explained_m);
    else if (hidesGround(f)) add(rings, area, 0);
    else {
      const drawn = classify(f);
      if (line && (drawn?.kind === "road" || drawn?.kind === "steps")) add(rings, null, drawn.width_m / 2, drawn.road_class !== "vehicle");
      else if (area && drawn?.material === "area_water") add(rings, area, FACES.explained_m);
    }
  }
  const across = ([a, b], [c, d], [x, y]) => Math.abs((c - a) * x + (d - b) * y) > ACROSS * Math.hypot(c - a, d - b);
  return (x, y, uphill = null) => index.near([x, y, x, y]).some(({ lines, area, within, path }) => (!path || uphill) && ((area && pointInMultiPolygon([x, y], area))
    || lines.some((line) => line.some((p, k) => k > 0 && nearestOn([x, y], line[k - 1], p).d < within && (!path || across(line[k - 1], p, uphill))))));
}

/** Drops the bends of a line that lie within STRAIGHT_M of it without them. */
function straightened(line) {
  if (line.length < 3) return line;
  const [a, b] = [line[0], line.at(-1)], off = line.map((p) => nearestOn(p, a, b).d), far = off.indexOf(Math.max(...off));
  return off[far] <= STRAIGHT_M ? [a, b] : [...straightened(line.slice(0, far + 1)), ...straightened(line.slice(far)).slice(1)];
}

/** Runs of segments { from, to (the grid's edges they cross), square, ... } that follow one another. */
function runsOf(segments) {
  const [starts, ends] = [new Map(segments.map((s) => [s.from, s])), new Set(segments.map((s) => s.to))], runs = [], used = new Set();
  const follow = (first) => {
    const run = [];
    for (let s = first; s && !used.has(s); s = starts.get(s.to)) { used.add(s); run.push(s); }
    if (run.length) runs.push(run);
  };
  for (const s of segments) if (!ends.has(s.from)) follow(s);
  // What is left goes round: from where it enters a square, or else from its first edge.
  const left = segments.filter((s) => !used.has(s)), before = new Map(left.map((s) => [s.to, s]));
  for (const s of left) if (before.get(s.from).square !== s.square) follow(s);
  for (const s of left.sort((a, b) => (a.from < b.from ? -1 : 1))) follow(s);
  return runs;
}

/**
 * Where a face that ends near a building meets it, or null. Beside a building the laser hits too little to
 * part the ground into two levels, so a face is lost on its last metres, and the ground above runs out through
 * the gap. points: the face's, from that end; onLeft: whether the upper ground is on the left of the way on;
 * middle: the height between its levels; toBuilding: wallDistance(); all: every ground hit, seen: their index;
 * taken: takenByMap(). What was hit inside the building, its floor, says nothing.
 */
function meetsBuilding({ points, onLeft, middle }, { toBuilding, all, seen, taken }) {
  const [x, y] = points[0], back = points.find((p) => Math.hypot(p[0] - x, p[1] - y) >= TOWARD_M);
  if (!back) return null;
  const size = Math.hypot(x - back[0], y - back[1]), way = [(x - back[0]) / size, (y - back[1]) / size], at = (metres) => [x + metres * way[0], y + metres * way[1]];
  let metres = 0;
  for (let more; (more = toBuilding(...at(metres))) > TOUCHES_M;) if ((metres += more) > FACES.run_on_m) return null;
  if (metres <= TOUCHES_M) return null;
  for (let m = 0; m < metres; m += GRID_M) if (taken(...at(m), [-way[1], way[0]])) return null;
  // Low ground on the upper side is a passage, high ground on the lower side a terrace that goes on.
  let against = false;
  seen.near(...at(metres / 2), metres / 2 + FACES.apart_m, (k) => {
    const [a, b] = [all[3 * k] - x, all[3 * k + 1] - y], along = a * way[0] + b * way[1], beside = b * way[0] - a * way[1];
    if (along > 0 && along < metres && Math.abs(beside) > STRAIGHT_M && Math.abs(beside) < FACES.apart_m && (beside > 0 === onLeft) !== (all[3 * k + 2] > middle)
      && toBuilding(all[3 * k], all[3 * k + 1]) > 0) against = true;
  });
  return against ? null : at(metres).map(round3);
}

/**
 * The faces at some steep spots (steepSpots()):
 * { walls: [{ source_key, tags, line, area, point, found: { height_m, length_m } }], left: { why: spots } }.
 * heightAt(x, y): the survey's grid, corrected; hits: where its laser hit open ground
 * ([x, y, z, ...]), and all it hit, a building's own deck too; taken: takenByMap(); toBuilding: wallDistance().
 * found.run_on_m: how much of the length was not seen, but runs on to a building.
 * A spot is judged by what lies round it, and a line is cut at the borders of
 * fixed squares: two blocks that hold a square and what is near it find the same.
 */
export function findUnmappedWalls({ spots: steep, heightAt, hits, all, taken, toBuilding }) {
  // Along a line through its square and as far as tells its length, round its last spot, to what tells whose
  // a hit there is; on to a building; from there to the pixels it has drawn again; and from those to the ground a fit shapes, and blends (transfer/observe.py).
  reach(Math.hypot(SQUARE, SQUARE) * GRID_M + FACES.length_m + FACES.round_m + FACES.run_on_m + AT_BUILDINGS_REACH_M + ASIDE_M + FIT_M, "a wall the map lacks");
  const [index, seen] = [hits, all].map((some) => hitIndex(some, Array.from({ length: some.length / 3 }, (_, k) => k))), left = {}, spots = new Map();
  for (let k = 0; k < steep.length; k += 2) {
    const [i, j] = [steep[k], steep[k + 1]];
    if (spots.has(key(i, j))) continue;
    const [x, y] = [centre(i), centre(j)], height = heightAt(x, y);
    let face = taken(x, y) ? { left: "mapped" } : height == null ? { left: "no survey" } : faceAt(x, y, index, hits);
    if (!face.left && taken(x, y, face.uphill)) face = { left: "mapped" };
    if (face.left) left[face.left] = (left[face.left] ?? 0) + 1;
    spots.set(key(i, j), face.left ? null : { i, j, over: height - face.middle, middle: face.middle, step: face.step });
  }
  const segments = [];
  for (const spot of spots.values()) {
    if (!spot) continue;
    const { i, j } = spot, corners = [[i, j], [i + 1, j], [i + 1, j + 1], [i, j + 1]].map(([a, b]) => spots.get(key(a, b)));
    if (!corners.every(Boolean)) continue;
    // Where the ground passes the middle of the step, along the square's four sides, each read the same from both.
    const crossed = corners.flatMap((a, k) => {
      const b = corners[(k + 1) % 4];
      if (a.over > 0 === b.over > 0) return [];
      const [p, q] = key(a.i, a.j) < key(b.i, b.j) ? [a, b] : [b, a], t = p.over / (p.over - q.over);
      return [{ id: `${p.i},${p.j},${p.j === q.j ? "x" : "y"}`, at: [round3(centre(p.i + t * (q.i - p.i))), round3(centre(p.j + t * (q.j - p.j)))], falls: a.over > 0 }];
    });
    if (crossed.length !== 2) continue;
    // The upper ground on its left, as the map draws a retaining wall.
    const [from, to] = crossed[0].falls ? crossed : crossed.toReversed();
    segments.push({ from: from.id, to: to.id, line: [from.at, to.at], square: (Math.floor(i / SQUARE) + HALF) * 2 * HALF + Math.floor(j / SQUARE) + HALF, place: (i - Math.floor(i / SQUARE) * SQUARE) * SQUARE + j - Math.floor(j / SQUARE) * SQUARE, step: spot.step, middle: spot.middle });
  }
  const length = (line) => line.slice(1).reduce((sum, p, k) => sum + Math.hypot(p[0] - line[k][0], p[1] - line[k][1]), 0), walls = [];
  for (const run of runsOf(segments)) {
    const points = [run[0].line[0], ...run.map((s) => s.line[1])], round = run[0].from === run.at(-1).to;
    if (length(points) < FACES.length_m) { left.short = (left.short ?? 0) + run.length; continue; }
    const [before, after] = round ? [] : [{ points, onLeft: false, middle: run[0].middle }, { points: points.toReversed(), onLeft: true, middle: run.at(-1).middle }]
      .map((end) => meetsBuilding(end, { toBuilding, all, seen, taken }));
    for (let k = 0, from = 0; k < run.length; k += 1) {
      if (run[k + 1]?.square === run[k].square) continue;
      const part = run.slice(from, k + 1), line = straightened([part[0].line[0], ...part.map((s) => s.line[1])].filter((p, m, all) => !m || String(p) !== String(all[m - 1])));
      const measured_m = length(line);
      if (from === 0 && before) line.unshift(before);
      if (k === run.length - 1 && after) line.push(after);
      from = k + 1;
      // Named by where it starts, below zero: OSM's own ids for what is not in the map.
      if (line.length > 1) walls.push({ source_key: `w-${part[0].square * SQUARE ** 2 + part[0].place}`, tags: { barrier: "retaining_wall" }, line, area: null, point: null,
        found: { height_m: round3(part.map((s) => s.step).sort((a, b) => a - b)[part.length >> 1]), length_m: round3(length(line)), run_on_m: round3(length(line) - measured_m) } });
    }
  }
  return { walls: walls.sort((a, b) => Number(b.source_key.slice(1)) - Number(a.source_key.slice(1))), left };
}

/**
 * Draws the survey's grid again beside the walls found. Where few ground hits lie near a face, the grid runs from
 * its foot to its crest as a ramp, and would lie against the wall as a bank. A pixel on that ramp takes the height
 * of the ground hits on its own side: those the way to crosses no wall, found or mapped, and no building. Past a
 * wall's free end pixels stay, for nothing tells how the levels meet.
 * raster and written: the place's survey and its corrected pixels (correctSurvey()), both added to; walls:
 * findUnmappedWalls(); hits: the open ground hits; features: the map's; gone: the sites of buildings that are
 * gone, drawn already. Returns { moved (pixels, over 0.1 m), most_m }.
 */
export function groundAtFaces({ raster: { grids }, written, projection: { toPlan, toLonLat }, walls, hits, features, gone }) {
  const standing = features.filter(hidesGround).map((f) => f.area), toBuilding = wallDistance(standing, ASIDE_M + 1), seen = hitIndex(hits, Array.from({ length: hits.length / 3 }, (_, k) => k));
  const faces = new BoxIndex(), bars = new BoxIndex(), ends = new Map(), moves = [];
  const bar = (line) => line.forEach((b, k) => { if (k) bars.add(boxOf([line[k - 1], b]), [line[k - 1], b]); }), barRound = (areas) => { for (const ring of areas.flat(2)) bar([...ring, ring[0]]); };
  barRound(standing);
  for (const { line, area, tags } of features) if (["wall", "retaining_wall"].includes(tags.barrier) && !belowGround(tags)) { if (line) bar(line); else if (area) barRound([area]); }
  for (const { line } of walls) for (const end of [line[0], line.at(-1)]) ends.set(String(end), (ends.get(String(end)) ?? 0) + 1);
  const free = (p) => ends.get(String(p)) === 1 && toBuilding(...p) > TOUCHES_M;
  for (const { line } of walls) {
    bar(line);
    line.slice(1).forEach((b, k) => faces.add(boxOf([line[k], b]), [line[k], b]));
  }
  /** The height of the ground on p's side of the nearest face, if `own` lies on the ramp; or null. */
  const level = (p, own) => {
    let [near, face, at] = [ASIDE_M, null, 0];
    for (const one of faces.near(grow([...p, ...p], ASIDE_M))) { const { d, t } = nearestOn(p, ...one); if (d < near) [near, face, at] = [d, one, t]; }
    if (!face || (at === 0 && free(face[0])) || (at === 1 && free(face[1]))) return null;
    const between = bars.near(grow([...p, ...p], ASIDE_M));
    let [sum, weight] = [0, 0];
    seen.near(...p, ASIDE_M, (k, d) => { if (!between.some((bar) => segmentsMeet(p, [hits[3 * k], hits[3 * k + 1]], ...bar))) { const w = 1 / (d + 0.35) ** 4; sum += w * hits[3 * k + 2]; weight += w; } });
    if (!weight) return null;
    // The upper ground is on a face's left.
    const [a, b] = face, upper = (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]) > 0, off = (upper ? -1 : 1) * (own - sum / weight);
    return off > OFF_M ? sum / weight : null;
  };
  grids.forEach((grid, which) => {
    const pixelOf = (x, y) => { const [lon, lat] = toLonLat([x, y]); return [Math.floor((lon - grid.left) / grid.dx), Math.floor((grid.top - lat) / grid.dy)]; };
    const asked = new Set(), writes = new Map();
    for (const { line } of walls) {
      const [w, s, e, n] = grow(boxOf(line), ASIDE_M), [[c0, r0], [c1, r1]] = [pixelOf(w, n), pixelOf(e, s)];
      for (let r = Math.max(0, r0); r <= Math.min(grid.height - 1, r1); r += 1) for (let c = Math.max(0, c0); c <= Math.min(grid.width - 1, c1); c += 1) asked.add(r * grid.width + c);
    }
    for (const id of [...asked].sort((a, b) => a - b)) {
      const c = id % grid.width, r = (id - c) / grid.width, own = grid.value(c, r), p = toPlan([grid.left + (c + 0.5) * grid.dx, grid.top - (r + 0.5) * grid.dy]);
      if (own == null || toBuilding(...p) < 0 || gone.some((area) => pointInMultiPolygon(p, area))) continue;
      const height = level(p, own);
      if (height != null) writes.set(id, height);
    }
    for (const [id, height] of writes) {
      const c = id % grid.width, r = (id - c) / grid.width;
      const move = Math.abs(height - grid.value(c, r));
      if (!grid.correct(c, r, height)) continue;
      moves.push(move);
      written[which].push(c, r, height);
    }
  });
  return { moved: moves.filter((move) => move > 0.1).length, most_m: moves.reduce((most, move) => Math.max(most, move), 0) };
}
