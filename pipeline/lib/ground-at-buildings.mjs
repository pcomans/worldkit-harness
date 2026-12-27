// The survey beside a building (docs/GRADING.md, The survey beside a building).
// A survey's bare-earth grid is drawn between the points where its laser hit
// the ground. Some of those hits are a building's own: the deck or loading
// dock it stands on, taken for ground. The grid carries that height out
// through the wall, and the ground climbs the house. Here the building's own
// hits are left out, and the pixels they reached are drawn again from the
// ground hits round them. Every other pixel stays as surveyed: a terrace, a
// cut or a passage at a wall is real where the laser hit it.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { openBeneath } from "./building-parts.mjs";
import { belowGround, classify } from "./classify.mjs";
import { pointInMultiPolygon } from "./geometry.mjs";
import { doorsAndRoads, doorsAtFoot, groundBehindDoors } from "./ground-behind-doors.mjs";
import { reach } from "./reach.mjs";
import { round3 } from "./util.mjs";
import { BoxIndex, boxOf } from "./way-geometry.mjs";

export const AT_BUILDINGS = Object.freeze({
  // A mapped outline is off by up to this much, so a hit as near may be the building's.
  outline_m: 2.5,
  // Hits this far inside are the building's floor, roof deck or court.
  within_m: 1,
  // Heights this near each other are one surface,
  same_m: 0.5,
  // looked for this far round a hit,
  round_m: 4,
  // and this far for the building's floor, which the laser seldom hits near its edge.
  floor_m: 8,
  // A step: over same_m, and steeper than earth stands.
  steepest: 1,
  // Pixels are drawn again up to this far outside a wall and inside it,
  outside_m: 5,
  inside_m: 2,
  // from ground hits no farther than this.
  from_m: 8,
});
// Too few hits to tell a surface by.
const FEW = 4;
// At most this share of the hits past the outline's own error may go on at a deck's height.
const GOES_ON = 0.15;
// A podium's edge with no floor hit behind it: this share of the strip at the wall lies within LEVEL_M of one height,
const MOSTLY = 0.8, LEVEL_M = 0.2;
// at least so many hits past it lie within EVEN_M of each other (a street, not a slope with terraces),
const OPEN = 20, EVEN_M = 1.5;
// and at most this share of those up to floor_m away lie at its height: a tower's terrace is wide somewhere.
const WIDE = 0.05;
// Nor does the strip, followed from hit to hit (this far apart, this much up or down) for so many metres, lead out past
// the outline's error: a narrow footpath over a street does.
const HIT_M = 1, RISE_M = 0.2, FOLLOW_M = 12;
// A surface known for a building's is its own this far on.
const SPREAD_M = 1.5;
// A surface ends where a lower one lies this near.
const END_M = 2;
// The grid is spoilt where a building's hit is no more than this farther than one on the ground.
const MARGIN_M = 1.5;
// The grid and the hits are one survey: half of all pixels lie this near the hits on them.
const AGREE_M = 0.2;

// From a pixel to a hit, along that hit's surface to what tells whose it is, and from there to a wall.
export const AT_BUILDINGS_REACH_M = AT_BUILDINGS.from_m + MARGIN_M + SPREAD_M + Math.max(AT_BUILDINGS.floor_m, FOLLOW_M) + END_M + AT_BUILDINGS.from_m;

/** The buildings that hide the ground under them from a survey: drawn, and not open beneath. */
export const hidesGround = ({ area, tags }) => area != null && tags.building != null && tags.building !== "no" && !openBeneath(tags) && !belowGround(tags)?.underground;

/** Corrects a place's loaded survey (terrain-raster.mjs loadPlaceTerrain) in place; hits: where it hit
 * the ground round the buildings that hide theirs (ground-hits.mjs), or null: { written: each grid's corrected
 * pixels, [column, row, height, ...] (writeCorrections()), beside (their moves beside buildings: { moved, most_m }),
 * ground (the hits on the ground round buildings), open (those and the ones far from any), raised (groundBehindDoors()), atFoot (doorsAtFoot()) }. */
export function correctSurvey({ raster, projection, mapFeatures: mapped, hits }) {
  const { toPlan, toLonLat } = projection, footprints = mapped.filter(hidesGround).map((f) => f.area);
  const written = raster.grids.map(() => new Map()), beside = { moved: 0, most_m: 0 };
  const grids = raster.grids.map((grid, k) => ({ ...grid, correct(column, row, height) { grid.correct(column, row, height); written[k].set(row * grid.width + column, [column, row, height]); } }));
  const toWall = hits && wallDistance(footprints, AT_BUILDINGS.from_m), parted = hits && partHits(hits, toWall);
  if (hits) for (const grid of grids) {
    const done = groundAtBuildings({ raster: grid, toPlan, toLonLat, toWall, hits, parted });
    beside.moved += done.moved;
    beside.most_m = Math.max(beside.most_m, done.most_m);
  }
  // After the buildings: their deck's edge is no step at a door.
  const atFoot = doorsAtFoot(mapped, (p) => raster.sampleLonLat(...toLonLat(p)));
  const mapFeatures = atFoot.size ? mapped.map((f) => atFoot.get(f.source_key) ?? f) : mapped;
  const { doors, roads } = doorsAndRoads(mapFeatures), index = new BoxIndex();
  const wet = doors.length ? mapFeatures.filter((f) => f.area && classify(f)?.material === "area_water").map((f) => f.area) : [];
  if (doors.length) for (const area of [...footprints, ...wet]) index.add(boxOf(area.flat(2)), area);
  const built = (p) => index.near([p[0], p[1], p[0], p[1]]).some((area) => pointInMultiPolygon(p, area));
  const raised = grids.flatMap((grid) => groundBehindDoors({ raster: grid, toPlan, toLonLat, doors, roads, built }));
  const only = (list) => Float32Array.from(list.flatMap((k) => [hits[3 * k], hits[3 * k + 1], hits[3 * k + 2]]));
  return { written: written.map((pixels) => [...pixels.values()].flat()), beside, raised, atFoot,
    ground: parted && only(parted.ground), open: parted && only([...parted.ground, ...parted.away].sort((a, b) => a - b)) };
}

const FILE = "survey-corrected.json";
/** Keeps a build's corrected pixels beside it, and the doors it moved. */
export const writeCorrections = (out, raster, { written, atFoot }) => writeFileSync(join(out, FILE), JSON.stringify({ version: 1, grids: raster.grids.map((grid, k) => ({ ...frame(grid), pixels: written[k] })), at_foot: [...atFoot].map(([key, { line, point }]) => [key, line ? { line } : { point }]) }) + "\n");
const frame = ({ left, top, dx, dy, width, height }) => ({ left, top, dx, dy, width, height });
/** Corrects a place's survey as the build in `out` did: Map of source key to { line } or { point }, what it moved with its doors. */
export function correctAsBuilt(raster, out) {
  const file = join(out, FILE);
  if (!existsSync(file)) throw Error(`${file} is missing: only a build's own folder can be held against its survey`);
  const { version, grids, at_foot } = JSON.parse(readFileSync(file, "utf8"));
  if (version !== 1 || !isDeepStrictEqual(grids.map(frame), raster.grids.map(frame))) throw Error(`${file}: written for another survey`);
  grids.forEach(({ pixels }, k) => { for (let i = 0; i < pixels.length; i += 3) raster.grids[k].correct(pixels[i], pixels[i + 1], pixels[i + 2]); });
  return new Map(at_foot);
}

/** Items by the squares of `side` metres they lie in: at(x, y) those of one square. */
class Squares {
  constructor(side) { this.side = side; this.grid = new Map(); }
  key(i, j) { return i * 0x4000000 + j; }
  add(i, j, item) { const key = this.key(i, j), own = this.grid.get(key); if (own) own.push(item); else this.grid.set(key, [item]); }
  at(x, y) { return this.grid.get(this.key(Math.floor(x / this.side), Math.floor(y / this.side))); }
}

const FAR = Infinity;
/** toWall(x, y): metres to the nearest wall, inside a building negative; Infinity past `far` metres from every wall. */
export function wallDistance(footprints, far) {
  const edges = new Squares(4), within = new Squares(16);
  for (const polygon of footprints.flat()) {
    const xs = polygon[0].map((p) => p[0]), ys = polygon[0].map((p) => p[1]);
    for (let i = Math.floor(Math.min(...xs) / 16); i <= Math.floor(Math.max(...xs) / 16); i += 1) for (let j = Math.floor(Math.min(...ys) / 16); j <= Math.floor(Math.max(...ys) / 16); j += 1) within.add(i, j, polygon);
    for (const ring of polygon) for (let k = 0, p = ring.length - 1; k < ring.length; p = k++) {
      const [a, b] = [ring[p], ring[k]], edge = [a[0], a[1], b[0] - a[0], b[1] - a[1], (b[0] - a[0]) ** 2 + (b[1] - a[1]) ** 2 || 1];
      for (let i = Math.floor((Math.min(a[0], b[0]) - far) / 4); i <= Math.floor((Math.max(a[0], b[0]) + far) / 4); i += 1) for (let j = Math.floor((Math.min(a[1], b[1]) - far) / 4); j <= Math.floor((Math.max(a[1], b[1]) + far) / 4); j += 1) edges.add(i, j, edge);
    }
  }
  const inside = (x, y) => (within.at(x, y) ?? []).some((polygon) => {
    let odd = false;
    for (const ring of polygon) for (let k = 0, p = ring.length - 1; k < ring.length; p = k++) if ((ring[k][1] > y) !== (ring[p][1] > y) && x < ((ring[p][0] - ring[k][0]) * (y - ring[k][1])) / (ring[p][1] - ring[k][1]) + ring[k][0]) odd = !odd;
    return odd;
  });
  return (x, y) => {
    let least = FAR;
    for (const [ax, ay, dx, dy, l2] of edges.at(x, y) ?? []) {
      const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / l2));
      least = Math.min(least, (x - ax - t * dx) ** 2 + (y - ay - t * dy) ** 2);
    }
    least = Math.sqrt(least);
    if (least > far) return FAR;
    return inside(x, y) ? -least : least;
  };
}

/** Hits ([x, y, z, ...]) by where they lie; only those `kept` (indices) are found. */
export function hitIndex(hits, kept) {
  const squares = new Squares(1);
  for (const k of kept) squares.add(Math.floor(hits[3 * k]), Math.floor(hits[3 * k + 1]), k);
  const { grid } = squares;
  /** Calls visit(k, metres) for every hit within r metres. */
  function near(x, y, r, visit) {
    for (let i = Math.floor(x - r); i <= Math.floor(x + r); i += 1) for (let j = Math.floor(y - r); j <= Math.floor(y + r); j += 1) for (const k of grid.get(squares.key(i, j)) ?? []) {
      const d = Math.hypot(hits[3 * k] - x, hits[3 * k + 1] - y);
      if (d <= r) visit(k, d);
    }
  }
  /** The nearest hit within `most` metres: [k, metres], or null. */
  function nearest(x, y, most) {
    let [best, least] = [-1, most];
    for (let r = Math.min(1, most); ; r = Math.min(most, r * 2)) {
      near(x, y, r, (k, d) => { if (d < least || (d === least && best < 0)) [best, least] = [k, d]; });
      if (best >= 0) return [best, least];
      if (r >= most) return null;
    }
  }
  return { near, nearest };
}

/**
 * Parts the ground hits round some buildings: { ground (hits on the ground),
 * wrong (a building's own, and those under it on another level), away (farther
 * from every wall than toWall() looks) }, indices of
 * hits ([x, y, z, ...], plan metres). A hit outside a wall is the
 * building's own when it lies on a surface that goes on inside at the same
 * height, ends in a step, and does not go on past what an outline is off by.
 * Where nothing was hit inside, a level strip over open, even ground is it too.
 */
export function partHits(hits, toWall) {
  const { outline_m, within_m, same_m, round_m, floor_m, steepest } = AT_BUILDINGS;
  const count = hits.length / 3, off = new Float32Array(count), all = [], away = [];
  for (let k = 0; k < count; k += 1) { off[k] = toWall(hits[3 * k], hits[3 * k + 1]); (off[k] === FAR ? away : all).push(k); }
  const z = (k) => hits[3 * k + 2], spot = (k) => [hits[3 * k], hits[3 * k + 1]];
  const index = hitIndex(hits, all);
  // Where a surface ends: a much lower hit just farther out.
  const ends = new Uint8Array(count);
  const close = all.filter((k) => off[k] > 0 && off[k] <= outline_m);
  for (const k of close) index.near(...spot(k), END_M, (q, d) => { if (off[q] > off[k] && z(k) - z(q) > same_m + steepest * d) ends[k] = 1; });
  const drops = hitIndex(hits, close.filter((k) => ends[k]));
  const leadsOut = (from) => {
    const seen = new Set([from]), [x, y] = spot(from);
    let out = 0;
    for (const p of seen) {
      index.near(...spot(p), HIT_M, (q) => {
        if (seen.has(q) || off[q] <= 0 || Math.abs(z(q) - z(p)) > RISE_M || Math.hypot(hits[3 * q] - x, hits[3 * q + 1] - y) > FOLLOW_M) return;
        seen.add(q);
        if (off[q] > outline_m) out += 1;
      });
      if (out >= FEW) return true;
    }
    return false;
  };
  const sure = close.filter((k) => {
    let [end, past, on, strip, flat, low, high] = [false, 0, 0, 0, 0, Infinity, -Infinity], [around, wide] = [0, 0];
    const same = (q) => Math.abs(z(q) - z(k)) < same_m, near = { floor: 0, level: 0 }, far = { floor: 0, level: 0 };
    drops.near(...spot(k), round_m, (q) => { end ||= same(q); });
    if (!end) return false;
    index.near(...spot(k), floor_m, (q, d) => {
      const up = z(q) - z(k);
      if (off[q] > outline_m) { around += 1; wide += same(q); }
      if (off[q] <= -within_m) for (const seen of d <= round_m ? [near, far] : [far]) { seen.floor += 1; seen.level += same(q); }
      else if (d > round_m) return;
      else if (off[q] > outline_m) { past += 1; if (up > -same_m) on += 1; else { low = Math.min(low, z(q)); high = Math.max(high, z(q)); } }
      else if (off[q] > 0 && up > -2 * same_m) { strip += 1; flat += Math.abs(up) < LEVEL_M; }
    });
    if (past < FEW || on > past * GOES_ON) return false;
    if ([near, far].some(({ floor, level }) => level >= FEW && level >= floor / 2)) return true;
    return far.floor < FEW && strip >= FEW && flat >= strip * MOSTLY && past >= OPEN && high - low < EVEN_M && wide <= around * WIDE && !leadsOut(k);
  });
  // The rest of that surface: few hits inside are near its far edge, and a street may climb past its end.
  const own = new Uint8Array(count);
  for (const k of sure) index.near(...spot(k), SPREAD_M, (q) => { if (Math.abs(z(q) - z(k)) < same_m / 2) own[q] = 1; });
  const ground = all.filter((k) => off[k] > 0 && !own[k]), outside = hitIndex(hits, ground), wrong = all.filter((k) => own[k]);
  for (const k of all) {
    if (off[k] > 0 || own[k]) continue;
    const beside = outside.nearest(...spot(k), round_m);
    if (!beside) continue;
    // Over a step from the ground outside it is the building's; just inside the outline, else, the same ground goes on.
    if (Math.abs(z(k) - z(beside[0])) > same_m + steepest * beside[1]) wrong.push(k);
    else if (off[k] >= -within_m) ground.push(k);
  }
  return { ground, wrong, away };
}

/**
 * raster: one survey's grid (terrain-raster.mjs gridAt()); toPlan([lon,
 * lat]) and toLonLat([x, y]); toWall: wallDistance() of the buildings that
 * hide their ground, from_m far; hits: where the survey's laser hit the
 * ground round them ([x, y, z, ...], plan metres), parted by partHits(). Writes the
 * corrected heights into the raster and returns { moved (pixels, over 0.1 m), most_m }.
 */
export function groundAtBuildings({ raster, toPlan, toLonLat, toWall, hits, parted }) {
  const { outside_m, inside_m, from_m } = AT_BUILDINGS, { ground, wrong } = parted;
  reach(AT_BUILDINGS_REACH_M, "the survey beside a building");
  const good = hitIndex(hits, ground), bad = hitIndex(hits, wrong);
  const pixelOf = (x, y) => { const [lon, lat] = toLonLat([x, y]); return [Math.floor((lon - raster.left) / raster.dx), Math.floor((raster.top - lat) / raster.dy)]; };
  const at = (c, r) => toPlan([raster.left + (c + 0.5) * raster.dx, raster.top - (r + 0.5) * raster.dy]);
  const apart = [];
  for (const k of ground) { const h = raster.value(...pixelOf(hits[3 * k], hits[3 * k + 1])); if (h != null) apart.push(Math.abs(h - hits[3 * k + 2])); }
  const middle = apart.sort((a, b) => a - b)[apart.length >> 1] ?? 0;
  if (middle > AGREE_M) throw Error(`the point cloud is not the survey the terrain was made from: half its ground hits lie over ${round3(middle)} m off the terrain`);
  // The pixels a building's hits can have reached.
  const asked = new Set();
  const [p, q] = [at(0, 0), at(1, 1)], across = Math.ceil((from_m + MARGIN_M) / Math.abs(q[0] - p[0])), down = Math.ceil((from_m + MARGIN_M) / Math.abs(q[1] - p[1]));
  const seen = new Set();
  for (const k of wrong) {
    const [c0, r0] = pixelOf(hits[3 * k], hits[3 * k + 1]);
    if (seen.has(r0 * raster.width + c0)) continue;
    seen.add(r0 * raster.width + c0);
    for (let r = Math.max(0, r0 - down); r <= Math.min(raster.height - 1, r0 + down); r += 1) for (let c = Math.max(0, c0 - across); c <= Math.min(raster.width - 1, c0 + across); c += 1) asked.add(r * raster.width + c);
  }
  const writes = [];
  for (const id of [...asked].sort((a, b) => a - b)) {
    const c = id % raster.width, r = (id - c) / raster.width, own = raster.value(c, r), [x, y] = at(c, r), off = toWall(x, y);
    if (own == null || off > outside_m || off < -inside_m) continue;
    const near = good.nearest(x, y, from_m);
    if (!near) continue;
    const other = bad.nearest(x, y, near[1] + MARGIN_M);
    if (!other) continue;
    let [sum, weight] = [0, 0];
    good.near(x, y, near[1] + 1, (k, d) => { const w = 1 / (d + 0.35) ** 4; sum += w * hits[3 * k + 2]; weight += w; });
    const height = own + Math.min(1, near[1] + MARGIN_M - other[1]) * (sum / weight - own);
    if (Math.abs(height - own) > 0.005) writes.push([c, r, height, Math.abs(height - own)]);
  }
  for (const [c, r, height] of writes) raster.correct(c, r, height);
  return { moved: writes.filter(([, , , move]) => move > 0.1).length, most_m: writes.reduce((most, [, , , move]) => Math.max(most, move), 0) };
}

/** The lowest height a survey reads along an outline, every half metre. */
export function lowestAlong(area, raster, projection) {
  let low = Infinity;
  for (const ring of area.flat()) for (let k = 0, j = ring.length - 1; k < ring.length; j = k++) {
    const [a, b] = [ring[j], ring[k]], n = Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 0.5);
    for (let m = 0; m < n; m += 1) low = Math.min(low, raster.sampleLonLat(...projection.toLonLat([a[0] + ((b[0] - a[0]) * m) / n, a[1] + ((b[1] - a[1]) * m) / n])) ?? Infinity);
  }
  return low;
}
