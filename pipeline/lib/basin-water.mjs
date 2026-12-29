// Water that stands in a basin (docs/GRADING.md, Inland water). The map calls a dry stormwater
// basin and a full reservoir by the same name. The survey tells them apart: still water swallows the
// laser, so nothing at all comes back from over a pool, and the ground round it lies at one height. The pool
// takes its outline from that hole, not from the map, and is flattened as any mapped water is.
import { ClipType, combine } from "./booleans.mjs";
import { SURVEY_WATER, classify } from "./classify.mjs";
import { AT_BUILDINGS_REACH_M } from "./ground-at-buildings.mjs";
import { pointInMultiPolygon } from "./geometry.mjs";
import { reach } from "./reach.mjs";
import { partOver } from "./smooth-faces.mjs";
import { STEEP_M } from "./unmapped-walls.mjs";
import { compareSourceKeys, round3 } from "./util.mjs";
import { boxOf, grow } from "./way-geometry.mjs";

export const POOL = Object.freeze({
  // A pool is looked for this far round a basin's outline, which can lie off it,
  round_m: 16,
  // of a basin no longer than this: two blocks that draw it both see it whole.
  long_m: 90,
  // It is at least this large, and so much of it lies in the outline.
  least_m2: 40,
  inside: 0.5,
  // The lower half of the ground at its edge lies within this. A wall can rise from the rest.
  level_m: 0.3,
  // Off the holes, the laser came back from this share of the square metres, or the survey's own gaps could pass for pools.
  seen: 0.9,
});
// What a pool found in basin N is called: below zero, as OSM numbers what is not in the map, and past every square of smooth-faces.mjs.
const NAMED = 2 ** 45, POOLS = 2 ** 10;

/** Every basin the map has: ground, unless water stands in it. */
export const basinsOf = (features) => features.filter((f) => f.area && classify(f)?.material === "area_basin").sort((a, b) => compareSourceKeys(a.source_key, b.source_key));
const windowOf = ({ area }) => grow(boxOf(area.flat(2)), POOL.round_m);
const tooLong = ({ area }) => { const [w, s, e, n] = boxOf(area.flat(2)); return Math.hypot(e - w, n - s) > POOL.long_m; };

/** The squares, STEEP_M a side, whose hits decide about some basins: [i, j, ...]. */
export function basinSquares(basins) {
  const squares = [];
  for (const basin of basins) if (!tooLong(basin)) {
    const [w, s, e, n] = windowOf(basin).map((v) => Math.floor(v / STEEP_M));
    for (let i = w; i <= e; i += 1) for (let j = s; j <= n; j += 1) squares.push(i, j);
  }
  return squares;
}

/** The pools in one basin: { pools: [{ area, rim_m, area_m2 }] }, or why there is none. taken: the square metres of the pools found before, and of these. */
function poolsIn(basin, hits, returns, taken) {
  const [w, s, e, n] = windowOf(basin).map(Math.floor), across = e - w, down = n - s, lowest = new Float64Array(across * down).fill(Infinity), empty = new Uint8Array(across * down).fill(1);
  const at = (i, j) => j * across + i, held = (i, j) => i >= 0 && j >= 0 && i < across && j < down;
  for (let k = 0; k < hits.length; k += 3) {
    const [i, j] = [Math.floor(hits[k]) - w, Math.floor(hits[k + 1]) - s];
    if (held(i, j)) lowest[at(i, j)] = Math.min(lowest[at(i, j)], hits[k + 2]);
  }
  for (let k = 0; k < returns.length; k += 2) {
    const [i, j] = [Math.floor(returns[k]) - w, Math.floor(returns[k + 1]) - s];
    if (held(i, j)) empty[at(i, j)] = 0;
  }
  // Of the nine square metres round each, how many nothing came back from, less half: a stray return or a stray gap alone makes no edge.
  const bare = new Float64Array(across * down).fill(-1);
  for (let j = 1; j + 1 < down; j += 1) for (let i = 1; i + 1 < across; i += 1) {
    let count = 0;
    for (let b = -1; b <= 1; b += 1) for (let a = -1; a <= 1; a += 1) count += empty[at(i + a, j + b)];
    bare[at(i, j)] = count / 9 - 0.5;
  }
  let [off, back] = [0, 0];
  for (let k = 0; k < bare.length; k += 1) if (bare[k] <= 0) { off += 1; back += 1 - empty[k]; }
  if (back < POOL.seen * off) return { why: "survey too thin" };
  const seen = new Uint8Array(across * down), pools = [];
  let why = "dry";
  for (let from = 0; from < bare.length; from += 1) {
    if (seen[from] || bare[from] <= 0) continue;
    const pool = [from], rim = new Set();
    seen[from] = 1;
    let open = false;
    for (let k = 0; k < pool.length; k += 1) {
      const [i, j] = [pool[k] % across, Math.floor(pool[k] / across)];
      if (i < 3 || j < 3 || i + 3 >= across || j + 3 >= down) open = true;
      for (const [a, b] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) if (held(i + a, j + b)) {
        const next = at(i + a, j + b);
        if (bare[next] <= 0) rim.add(next); else if (!seen[next]) { seen[next] = 1; pool.push(next); }
      }
    }
    const inside = pool.filter((k) => pointInMultiPolygon([w + (k % across) + 0.5, s + Math.floor(k / across) + 0.5], basin.area)).length;
    if (pool.length < POOL.least_m2 || inside < POOL.inside * pool.length) continue;
    if (open) { why = "no rim"; continue; }
    const heights = [...rim].map((k) => lowest[k]).filter(Number.isFinite).sort((a, b) => a - b), level = heights[Math.floor(0.05 * heights.length)];
    if (heights.length < rim.size / 2 || heights[heights.length >> 1] - level > POOL.level_m) { why = "rim not level"; continue; }
    const names = pool.map((k) => `${w + (k % across)},${s + Math.floor(k / across)}`);
    if (names.some((name) => taken.has(name))) { why = "mapped twice"; continue; }
    for (const name of names) taken.add(name);
    pools.push({ cells: new Set(pool), level });
  }
  if (!pools.length) return { why };
  return { pools: pools.map(({ cells, level }) => {
    const parts = [];
    for (const k of new Set([...cells].flatMap((c) => [c, c - 1, c - across, c - across - 1]))) {
      const values = [k, k + 1, k + across + 1, k + across].map((c) => (cells.has(c) ? bare[c] : Math.min(bare[c], -1 / 18)));
      for (const ring of partOver(w + (k % across), s + Math.floor(k / across), values)) parts.push([ring]);
    }
    return { area: combine(ClipType.Union, parts, []), rim_m: round3(level), area_m2: cells.size };
  }) };
}

/** The pools in some basins (basinsOf()): { waters: [{ source_key, tags, line, area, point, found: { basin, rim_m, area_m2 } }], left: { why: basins } }.
 * hits: where the survey's laser hit open ground ([x, y, z, ...]); returns: where it came back from anything but water ([x, y, ...]; ground-hits.mjs). */
export function findBasinWater({ basins, hits, returns }) {
  reach(POOL.long_m + POOL.round_m + AT_BUILDINGS_REACH_M, "water in a basin");
  const waters = [], left = {}, taken = new Set();
  for (const basin of basins) {
    const { why, pools } = tooLong(basin) ? { why: "too long" } : poolsIn(basin, hits, returns, taken);
    if (why) { left[why] = (left[why] ?? 0) + 1; continue; }
    const first = NAMED * (basin.source_key[0] === "w" ? 1 : 2) + Number(basin.source_key.slice(1)) * POOLS;
    pools.forEach(({ area, ...found }, n) => waters.push({ source_key: `r-${first + n}`, tags: { [SURVEY_WATER]: "still" }, line: null, area, point: null, found: { basin: basin.source_key, ...found } }));
  }
  return { waters, left };
}
