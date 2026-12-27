// Concrete walls beside roads (docs/STRUCTURES.md, A wall beside a road).
// The graded ground joins a road to the survey in one sheet, so a drop the
// survey holds with a wall nobody mapped is drawn as a bank of earth no
// earth could stand at. Such a bank gets a wall along the road's edge, deep
// enough to cover the slope. The ground and the road are not touched.
import { intersect } from "./booleans.mjs";
import { STEPS_WIDTH_M, belowGround, classify } from "./classify.mjs";
import { lineCrossings, pointInMultiPolygon, ribbonParts } from "./geometry.mjs";
import { reach } from "./reach.mjs";
import { compareSourceKeys, round3 } from "./util.mjs";
import { BoxIndex } from "./way-geometry.mjs";

export const BANK_WALLS = Object.freeze({
  station_m: 1,
  // How far from the road's edge a bank is looked for, and how finely.
  reach_m: 4,
  sample_m: 0.25,
  // A bank at least this high, rising at least this much in some metre of
  // it (45°, steeper than loose earth stands), starts a wall; the wall goes
  // on while the bank keeps half of both.
  height_m: 1,
  rise_per_m: 1,
  // A shorter run is left as it is.
  length_m: 4,
  // A wall is a step in the survey, a bank of soil or rock a slope: at least
  // this share of the drop lies in its steepest metre, at the middle of the
  // stations judged together. Set against dated street photos (docs/STRUCTURES.md).
  step_share: 0.38,
  // A spot is judged on its run this far each way along the road, no farther:
  // how a wall goes on out of a block's sight may not decide what stands in it.
  evidence_m: 100,
});
// Clear of the road's surface, over the bank's crest, and below its foot.
export const CLEAR_M = 0.05;
const CREST_M = 0.05, FOOT_M = 0.5;
// A bank this near an underground garage's door is the side of its ramp, as far
// along the road as a ramp takes to climb (plan-vehicle-entrances.mjs).
const DOOR_M = 8, RAMP_M = 30;
// A wall that starts this near the door stands against its frame, and may be this short.
const FRAME_M = 3, AT_FRAME_M = 2;
// A deck this far over a road passes over it: with less room under it, the road meets it.
const UNDER_M = 3;
// Its walls go on this far past it along the road, and stand this far out at most: behind a sidewalk.
const WING_M = 20, UNDER_REACH_M = 12;
// A road this far up such a wall lies on top of it: the wall holds it up, and ends this far under it.
const ON_TOP = 0.6, UNDER_TOP_M = 0.02;
// A sidewalk within this of the road's own direction runs beside it (a cosine).
const BESIDE = 0.8;
// Ground this flat over this far ends one bank: what rises past it is another.
const TERRACE_M = 1.5, TERRACE_RISE_M = 0.15;
// The most an evened crest stands over the ground behind it.
const LIP_M = 0.3;
// How far into its own road a wall may stand, inside a bend drawn with corners.
const OWN_ROAD_M = 0.3;
// Two walls over one bank hold about the same height, and rough ground would let
// now one stand, now the other: this much more counts as a higher bank.
const HIGHER_M = 0.5;
// The width of the concrete seen from above; behind it lies ground.
export const COPING_M = 0.4;
// Beside a ramp down to an entrance in the open, the wall goes on this far
// over the ground: a guard, as high as people need one.
export const GUARD_M = 1.05;
// None where a building stands this near behind it.
const HOUSED_M = 1;
// Lengths along a road are summed from where its line starts, so they may differ in their last digits.
const SUM_M = 1e-6;
// Towards a free end a wall into a rising bank gets this much less deep in a
// metre, down to its coping, and as low as what of the bank it still covers.
const TAPER = 1;
const [CONCRETE, CAP, GROUND] = [[175, 169, 158], [214, 209, 198], [102, 99, 93]];

// Points every station along a line, each with its unit normal to the left:
// the same points, to the last digit, from either end.
function stationsOf(line, step) {
  const points = line.filter((p, k) => k === 0 || Math.hypot(p[0] - line[k - 1][0], p[1] - line[k - 1][1]) > 1e-6);
  const out = [];
  let along = 0;
  for (let k = 1; k < points.length; k += 1) {
    const [a, b] = [points[k - 1], points[k]];
    const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const n = [-(b[1] - a[1]) / length, (b[0] - a[0]) / length];
    const count = Math.max(1, Math.ceil(length / step));
    const [low, high] = a[0] < b[0] || (a[0] === b[0] && a[1] < b[1]) ? [a, b] : [b, a];
    for (let m = k === 1 ? 0 : 1; m <= count; m += 1) {
      const part = low === a ? m : count - m;
      const p = part === 0 ? low : part === count ? high : [0, 1].map((c) => low[c] + ((high[c] - low[c]) * part) / count);
      out.push({ s: along + (m / count) * length, p, n });
    }
    // At a corner both sides' normals count, so the wall turns with the road.
    if (k + 1 < points.length) {
      const c = points[k + 1], next = Math.hypot(c[0] - b[0], c[1] - b[1]);
      const sum = [n[0] - (c[1] - b[1]) / next, n[1] + (c[0] - b[0]) / next], size = Math.hypot(...sum);
      if (size > 1e-6) out.at(-1).n = sum.map((v) => v / size);
    }
    along += length;
  }
  return out;
}

// The map splits a road wherever a tag changes. Roads of one width that meet
// end to end, with no third vehicle road there, are walled as one: { line,
// width_m, reach_m, ways: [{ key, from_m, to_m, reversed, parts }] }, along the
// first of them.
function joinedRoads(roads) {
  const at = new Map();
  for (const road of roads) for (const p of road.feature.line) at.set(String(p), [...(at.get(String(p)) ?? []), road]);
  const taken = new Set();
  const nextOf = (road, p) => {
    const here = at.get(String(p)), other = here.length === 2 ? here.find((o) => o !== road) : null;
    const line = other?.feature.line;
    return line && !taken.has(other) && other.width_m === road.width_m && other.reach_m === road.reach_m
      && [line[0], line.at(-1)].some((q) => String(q) === String(p)) ? other : null;
  };
  return roads.flatMap((first) => {
    if (taken.has(first)) return [];
    taken.add(first);
    const chain = [{ road: first, line: first.feature.line }];
    for (let next; (next = nextOf(chain.at(-1).road, chain.at(-1).line.at(-1)));) {
      taken.add(next);
      const l = next.feature.line;
      chain.push({ road: next, line: String(l[0]) === String(chain.at(-1).line.at(-1)) ? l : l.toReversed() });
    }
    for (let next; (next = nextOf(chain[0].road, chain[0].line[0]));) {
      taken.add(next);
      const l = next.feature.line;
      chain.unshift({ road: next, line: String(l.at(-1)) === String(chain[0].line[0]) ? l : l.toReversed() });
    }
    let along = 0;
    const ways = chain.map(({ road, line }) => {
      const from_m = along;
      along += line.slice(1).reduce((sum, p, k) => sum + Math.hypot(p[0] - line[k][0], p[1] - line[k][1]), 0);
      return { key: road.feature.source_key, from_m, to_m: along, reversed: line !== road.feature.line, parts: road.parts, line: road.feature.line };
    });
    return [{ line: chain.flatMap(({ line }, k) => (k ? line.slice(1) : line)), width_m: first.width_m, reach_m: first.reach_m, ways }];
  });
}

const nearestOn = (line, [x, y]) => line.slice(1).map((b, k) => {
  const a = line[k], d = [b[0] - a[0], b[1] - a[1]];
  const t = Math.max(0, Math.min(1, ((x - a[0]) * d[0] + (y - a[1]) * d[1]) / (d[0] ** 2 + d[1] ** 2 || 1)));
  return [a[0] + t * d[0], a[1] + t * d[1]];
}).reduce((best, q) => (Math.hypot(x - q[0], y - q[1]) < Math.hypot(x - best[0], y - best[1]) ? q : best));
const distanceTo = (line, p) => Math.hypot(...nearestOn(line, p).map((v, c) => v - p[c]));

// The bank beside one station: how high, how steep, and how far out its
// crest lies, or null where the ground is not known all the way.
function bankAt(point, height, { reach_m, sample_m, rise_per_m }) {
  const count = Math.round(reach_m / sample_m), levels = [];
  for (let k = 0; k <= count; k += 1) {
    const h = height(...point(k * sample_m));
    if (!Number.isFinite(h)) return null;
    levels.push(h);
  }
  const window = Math.round(1 / sample_m);
  // Which way the steepest metre goes: up from the road, or down.
  let steepest = 0, steepestAt = 0;
  for (let k = 0; k + window <= count; k += 1) {
    const rise = levels[k + window] - levels[k];
    if (Math.abs(rise) > Math.abs(steepest)) [steepest, steepestAt] = [rise, k];
  }
  const up = Math.sign(steepest) || 1;
  // The bank ends with the last metre too steep for earth; past it the
  // ground stands by itself. Where none is, with its steepest.
  const held = Math.min(rise_per_m, Math.abs(steepest)) - 1e-9;
  let last = 0;
  for (let k = 0; k + window <= count; k += 1) if (up * (levels[k + window] - levels[k]) >= held) last = k + window;
  while (last > 1 && up * (levels[last] - levels[last - 1]) <= 0.02) last -= 1;
  // Its foot: in from the steepest metre, as long as it rises at half of
  // what earth cannot hold.
  let first = steepestAt;
  while (first > 0 && up * (levels[first] - levels[first - 1]) * window > held / 2) first -= 1;
  return { up, start: first * sample_m, rise: up > 0 ? Math.max(...levels) - levels[0] : levels[0] - Math.min(...levels), steep: Math.abs(steepest), depth: last * sample_m, levels, sample_m };
}

// Whether level ground parts a bank that starts so far out from what rises behind it.
function terraced({ levels, depth, sample_m }, start) {
  const span = Math.round(TERRACE_M / sample_m);
  for (let k = Math.round(start / sample_m); k + span <= depth / sample_m; k += 1) if (levels[k + span] - levels[k] < TERRACE_RISE_M) return true;
  return false;
}

// Whether a sidewalk runs beside a bay of wall (ring, its road's direction
// along), every spot of its line there where it is asked for: at the foot of the bank, or on top.
function runsBeside(line, ring, along, where) {
  const [w, s, e, n] = boxOf(ring), size = Math.hypot(...along);
  return line.slice(1).every((b, k) => {
    const a = line[k], d = [b[0] - a[0], b[1] - a[1]], length = Math.hypot(...d);
    const inside = Array.from({ length: Math.ceil(length / 0.25) + 1 }, (_, m, t = Math.min(1, (m * 0.25) / length)) => [a[0] + d[0] * t, a[1] + d[1] * t])
      .filter(([x, y]) => x >= w - 1 && x <= e + 1 && y >= s - 1 && y <= n + 1);
    return !inside.length || (Math.abs(d[0] * along[0] + d[1] * along[1]) >= BESIDE * length * size && inside.every(where));
  });
}

// How much of the drop beside a road the survey puts in its steepest metre,
// the drop taken from 2 m before that metre to 2 m past it; null where the
// survey has no height. at(d): the plan point d metres from the centre line;
// half: the road's half width. A wide road's banks lie farther out.
const [NEAR_M, FAR_M, PAST_M, FINE_M, ROUND_M] = [1, 14, 8, 0.5, 2];
function stepShare(at, half, survey, up) {
  const levels = [];
  for (let d = NEAR_M; d <= Math.max(FAR_M, half + PAST_M); d += FINE_M) levels.push(survey(...at(d)));
  if (!levels.every(Number.isFinite)) return null;
  const metre = 1 / FINE_M, round = ROUND_M / FINE_M;
  let steepest = -Infinity, from = 0;
  for (let k = 0; k + metre < levels.length; k += 1) {
    const rise = up * (levels[k + metre] - levels[k]);
    if (rise > steepest) [steepest, from] = [rise, k];
  }
  const drop = up * (levels[Math.min(from + metre + round, levels.length - 1)] - levels[Math.max(from - round, 0)]);
  return steepest / Math.max(drop, 0.1);
}

const onGround = ({ line, tags }) => line && !belowGround(tags) && (!tags.bridge || tags.bridge === "no");
// The plan an open flight of the map's steps keeps clear of invented walls: its width and half a metre each side.
const flightsKept = (features) => features.filter((f) => onGround(f) && f.tags.highway === "steps")
  .flatMap((f) => ribbonParts(f.line, (classify(f)?.width_m ?? STEPS_WIDTH_M) + 1));

/** The lines of the map's walls that stand on the ground. */
export const mappedWalls = (features) => features.filter((f) => f.line?.length > 1 && onGround(f) && ["wall", "retaining_wall"].includes(f.tags.barrier)).map((f) => f.line);

/**
 * What a wall keeps out of, from the build's own lists: the mapped features,
 * the drawn buildings, the water, the pieces' footprints, and the openings
 * and entrances as their planners return them (each one polygon).
 */
export function inTheWay({ features, buildings, water, pieces, openings }) {
  const above = features.filter(onGround);
  return {
    buildings, obstacles: [...water, ...pieces, ...openings.map((polygon) => [polygon]), ...flightsKept(features)].filter((shape) => shape.length),
    barriers: mappedWalls(features),
    rails: above.filter((f) => ["rail", "light_rail", "tram"].includes(f.tags.railway)).map((f) => f.line),
  };
}

/**
 * roads: the drawn roads ([{ feature, road_class, width_m, parts, reach_m (how
 * far out a bank is looked for, where not the usual) }]);
 * height(x, y): the drawn ground, survey(x, y): the survey itself, at its own
 * resolution (the build's 1 m grid smears a wall into a slope),
 * each null without any; inPlace(p); buildings: the drawn buildings'
 * multipolygons, which may stand on a ramp's bank behind its wall; obstacles:
 * multipolygons a wall keeps out of; barriers: the map's walls, which take
 * the place of one here also where they stand inside the road's guessed
 * width; rails: lines it does not cross; doors: the garage doors below the
 * ground ({ way, at, open: no building over it }), whose ramps are cut between walls, so there a bank
 * needs no step in the survey, and one to an open entrance carries a guard; deckOver(p): the top of the bridge deck over a
 * point, or null: a survey cannot see the ground under one, so there a bank
 * needs no step either, and is looked for farther out, behind a sidewalk,
 * and its wall ends in the slab. Where two walls want one place, the one that
 * holds the clearly higher bank there has it, or of two alike the one of the way with the
 * lower number. Returns [{ report, footprint, solid (a
 * closed mesh, world axes), guards (the same, on top of it) }], a wall for each way it runs along, end to end.
 */
export function planBankWalls({ roads, height, survey, inPlace, buildings = [], obstacles, barriers, rails, doors = [], deckOver = () => null, settings = BANK_WALLS }) {
  const [shapes, walled, railed] = [new BoxIndex(), new BoxIndex(), new BoxIndex()];
  const addShape = (shape, own = null) => shapes.add(boxOf(shape.flat(2)), { shape, own });
  for (const shape of obstacles) addShape(shape);
  const housed = new BoxIndex();
  for (const shape of buildings) if (shape.length) housed.add(boxOf(shape.flat(2)), shape);
  const joined = joinedRoads(roads.filter((road) => road.road_class === "vehicle"));
  for (const way of [...roads.filter((r) => r.road_class !== "vehicle").map((r) => ({ key: r.feature.source_key, parts: r.parts, line: r.feature.line, sidewalk: r.feature.tags.footway === "sidewalk" ? r.feature.line : null })), ...joined.flatMap((road) => road.ways)]) for (const part of way.parts) if (part.length) addShape(part, way);
  for (const [index, lines] of [[walled, barriers], [railed, rails]]) for (const line of lines) if (line.length > 1) index.add(boxOf(line), line);
  const crosses = (index, ring) => index.near(boxOf(ring)).some((line) => lineCrossings(line, [...ring, ring[0]]).length > 0);
  // A bank that far along the road is read by the bridge near it in turn.
  // A wall's end is felt along it as far as it tapers, and the three stations it is evened over.
  reach(settings.evidence_m + WING_M + UNDER_REACH_M + UNDER_REACH_M / TAPER + 3 * settings.station_m, "a wall beside a road");
  const evidence_m = settings.evidence_m + SUM_M;
  const found = [];
  for (const road of joined) {
    const stations = stationsOf(road.line, settings.station_m);
    for (const sign of [1, -1]) {
      const at = ({ p, n }, d) => [p[0] + sign * n[0] * (road.width_m / 2 + d), p[1] + sign * n[1] * (road.width_m / 2 + d)];
      const under = stations.filter((st) => {
        const [deck, ground] = [deckOver(at(st, 0)), height(...at(st, 0))];
        return deck != null && ground != null && deck >= ground + UNDER_M;
      });
      const holds = (b, part) => b != null && b.rise >= settings.height_m * part && b.steep >= settings.rise_per_m * part;
      const byDeck = stations.map((st) => under.some((d) => Math.abs(d.s - st.s) <= WING_M));
      const banks = stations.map((st, k) => {
        const within = (reach_m) => (inPlace(at(st, 0)) && inPlace(at(st, reach_m)) ? bankAt((d) => at(st, d), height, { ...settings, reach_m }) : null);
        const near = within(road.reach_m ?? settings.reach_m), far = byDeck[k] ? within(UNDER_REACH_M) : null;
        // A bank at the road's edge is the road's own, however far up the next one goes.
        return far?.up > 0 && !(holds(near, 1) && (near.up < 0 || terraced(far, near.start))) ? far : near;
      });
      const own = (way, k) => way.from_m <= stations[k].s + evidence_m && way.to_m >= stations[k].s - evidence_m;
      // A ramp is cut down to its door: what lies beside it lies on top of its banks.
      const rampsAt = stations.map(({ p }, k) => (banks[k]?.up > 0 ? doors.filter(({ way, at: [x, y] }) => Math.hypot(p[0] - x, p[1] - y) < RAMP_M && road.ways.some((w) => w.key === way && own(w, k))) : []));
      const byRamp = rampsAt.map((near) => near.length > 0);
      const guarded = (k) => {
        const start = Math.max(CLEAR_M, banks[k].start), across = [0, 0.25, 0.5, 0.75, 1].map((t) => at(stations[k], start + t * (COPING_M + HOUSED_M)));
        return rampsAt[k].some((door) => door.open) && deckOver(across[0]) == null
          && !housed.near(boxOf(across)).some((shape) => across.some((p) => pointInMultiPolygon(p, shape)));
      };
      const cut = stations.map((_, k) => byDeck[k] || byRamp[k]);
      // A wall's own road is what of it lies near: where the road goes on to may be out of a block's sight.
      const apart = (j, k) => Math.abs(stations[j].s - stations[k].s);
      let run = [];
      const close = () => {
        const all = run;
        run = [];
        const shares = new Map(all.map((k) => [k, stepShare((d) => at(stations[k], d - road.width_m / 2), road.width_m / 2, survey, banks[k].up)]));
        const atDoor = (k, far) => banks[k].up > 0 && doors.some(({ way, at: [x, y] }) => road.ways.some((w) => w.key === way && own(w, k)) && Math.hypot(stations[k].p[0] - x, stations[k].p[1] - y) < far);
        const byDoor = all.filter((k) => atDoor(k, DOOR_M));
        const kept = all.filter((k) => {
          const near = all.filter((j) => apart(j, k) <= evidence_m);
          if (!near.some((j) => holds(banks[j], 1))) return false;
          const known = near.map((j) => shares.get(j)).filter((v) => v != null).sort((a, b) => a - b);
          if (banks[k].up > 0 && byDeck[k]) return true;
          return known[known.length >> 1] >= settings.step_share || byDoor.some((d) => apart(d, k) <= RAMP_M - DOOR_M);
        });
        const framed = byDoor.filter((k) => atDoor(k, FRAME_M)).map((k) => stations[k].s);
        // Free where the bank itself gives out, or goes on as earth can hold it: not where another wall or an obstacle takes over.
        const free = (k) => all.includes(k) || (banks[k] != null && !holds(banks[k], 0.5));
        for (const stretch of unbroken(kept, (j, k) => k === j + 1)) {
          const ends = [[stretch[0], -1], [stretch.at(-1), 1]].filter(([k, on]) => free(k + on) && !framed.includes(stations[k].s)).map(([k]) => stations[k].s);
          found.push({ road, sign, falls: banks[stretch[0]].up < 0, framed, rows: rowsOf({ at, stations, banks, run: stretch, deckOver, height, ends }).map((row, m) => ({ ...row, guard: guarded(stretch[m]) })) });
        }
      };
      // One bay of wall, from station a to b, or null where something stands in it.
      const clear = (a, b) => {
        // As deep as rowsOf may make it, evened over the banks nearby.
        const depth = Math.max(0.3, ...banks.slice(Math.max(0, a - 3), b + 4).map((bank) => bank?.depth ?? 0));
        const start = Math.max(CLEAR_M, Math.min(...banks.slice(Math.max(0, a - 3), b + 4).map((bank) => bank?.start ?? Infinity)));
        const ring = [at(stations[a], start), at(stations[b], start), at(stations[b], depth), at(stations[a], depth)];
        // Inside a tight bend the outer edge runs backwards.
        const [u, v] = [[ring[1][0] - ring[0][0], ring[1][1] - ring[0][1]], [ring[2][0] - ring[3][0], ring[2][1] - ring[3][1]]];
        if (u[0] * v[0] + u[1] * v[1] <= 0) return false;
        // Between the legs of a sharp turn it would stand on the other leg.
        for (let d = start; d < depth + 0.5; d += 0.5) if ([a, b].some((k) => distanceTo(road.line, at(stations[k], Math.min(d, depth))) < road.width_m / 2 - OWN_ROAD_M)) return false;
        const along = [ring[1][0] - ring[0][0], ring[1][1] - ring[0][1]];
        const crest = ({ levels, depth, sample_m }) => Math.max(...levels.slice(0, Math.round(depth / sample_m) + 1));
        const least = Math.min(...[a, b].map((k) => (banks[k] ? banks[k].levels[0] + ON_TOP * (crest(banks[k]) - banks[k].levels[0]) : Infinity)));
        for (const o of shapes.near(boxOf(ring))) {
          if (road.ways.includes(o.own) && own(o.own, a)) continue;
          const shared = intersect([[ring]], o.shape);
          if (!shared.length) continue;
          // Under a bridge the bank starts at the back of the street's sidewalk, whose mapped line and width are only near it.
          const line = cut[a] && cut[b] && o.own?.sidewalk, high = (p) => height(...p) >= least;
          if (line && runsBeside(line, ring, along, (p) => height(...p) < least)) continue;
          if (!o.own || !cut[a] || !cut[b] || !(shared.flat(2).every(high) || (line && runsBeside(line, ring, along, high)))) return false;
          // Its middle: its mapped width is a guess, and may hang over the slope.
          const low = height(...nearestOn(o.own.line, [0, 1].map((c) => (ring[2][c] + ring[3][c]) / 2))) ?? Infinity;
          if (low < least) return false;
          for (const k of [a, b]) banks[k].holds = Math.min(low, banks[k].holds ?? Infinity);
        }
        // Behind a ramp's wall a building may stand on top of the bank: only the wall's face keeps clear of it.
        const face = Math.min(depth, start + COPING_M), front = byRamp[a] && byRamp[b] ? [ring[0], ring[1], at(stations[b], face), at(stations[a], face)] : ring;
        if (housed.near(boxOf(ring)).some((shape) => intersect([[front]], shape).length || !intersect([[ring]], shape).flat(2).every((p) => height(...p) >= least))) return false;
        const inner = -road.width_m / 4;
        return !crosses(railed, ring) && !crosses(walled, [at(stations[a], inner), at(stations[b], inner), ring[2], ring[3]]);
      };
      // Two banks, one behind the other: a wall over both would bury what lies between.
      const apartOut = (p, q) => p.start > q.depth || q.start > p.depth;
      for (let k = 0; k < stations.length; k += 1) {
        if (!holds(banks[k], 0.5)) close();
        else {
          if (run.length && (banks[k].up !== banks[k - 1].up || apartOut(banks[k - 1], banks[k]) || !clear(k - 1, k))) close();
          run.push(k);
        }
      }
      close();
    }
  }
  return standing(found, settings);
}

// A list in stretches, each as long as goesOn(one, the next).
function unbroken(list, goesOn) {
  const out = [];
  list.forEach((item, k) => (k && goesOn(list[k - 1], item) ? out.at(-1).push(item) : out.push([item])));
  return out;
}

// The walls that stand, of those found: no bay of one in a bay of another.
// Which gives way is read off the two bays alone, not off what else was built
// before them: a wall far away would then move one here. They come
// in the order of their ways, and along each.
function standing(found, { length_m }) {
  const index = new BoxIndex();
  const bays = found.map((wall) => wall.rows.slice(1).map((b, m) => {
    const a = wall.rows[m], way = wall.road.ways.findLast((w) => w.from_m <= (a.s + b.s) / 2);
    const ring = [a.inner, b.inner, b.outer, a.outer];
    const bay = { wall, way, m, ring, height: Math.max(a.height, b.height), side: (wall.sign > 0) !== way.reversed ? "left" : "right", box: boxOf(ring) };
    index.add(bay.box, bay);
    return bay;
  }));
  const inOrder = (a, b) => compareSourceKeys(a.way.key, b.way.key) || (a.side < b.side ? -1 : a.side > b.side ? 1 : 0);
  const along = ({ wall: { rows }, way, m }) => (way.reversed ? way.to_m - rows[m].s : rows[m].s - way.from_m);
  // The wall that holds the clearly higher bank stands.
  const higher = (a, b) => (Math.abs(b.height - a.height) > HIGHER_M ? b.height - a.height : 0);
  const before = (a, b) => (higher(a, b) || inOrder(a, b) || a.box[0] - b.box[0] || a.box[1] - b.box[1]) < 0;
  const stands = (bay) => !index.near(bay.box).some((other) => other.wall !== bay.wall && before(other, bay) && intersect([[bay.ring]], [[other.ring]]).length > 0);
  return bays.flatMap((own) => unbroken(own.filter(stands), (a, b) => b.m === a.m + 1)
    .filter((stretch) => {
      const { rows, framed } = stretch[0].wall, [from, to] = [rows[stretch[0].m].s, rows[stretch.at(-1).m + 1].s];
      return to - from >= (framed.includes(from) || framed.includes(to) ? AT_FRAME_M : length_m) - SUM_M;
    })
    .flatMap((stretch) => unbroken(stretch, (a, b) => a.way === b.way)))
    .sort(([a], [b]) => inOrder(a, b) || along(a) - along(b)).map(wallOf);
}

const boxOf = (points) => points.reduce(([a, b, c, d], [x, y]) => [Math.min(a, x), Math.min(b, y), Math.max(c, x), Math.max(d, y)], [Infinity, Infinity, -Infinity, -Infinity]);

// A wall's shape at each station of its run.
function rowsOf({ at, stations, banks, run, deckOver, height, ends }) {
  // The depth covers every bank near it, and the crest the ground over that
  // depth, evened out a little, so a rough survey does not make a rough wall.
  const nearby = (list, k, fn) => fn(list.slice(Math.max(0, k - 3), k + 4));
  const most = (list) => Math.max(...list);
  const depths = run.map((k) => banks[k].depth);
  const starts = run.map((k) => banks[k].start);
  const from = starts.map((_, k) => Math.max(CLEAR_M, nearby(starts, k, (l) => Math.min(...l))));
  // Held ground below the road ends at the height of the ground above it.
  const falls = banks[run[0]].up < 0;
  const taper = run.map((k, m) => (falls ? Infinity : from[m] + COPING_M + TAPER * Math.min(...ends.map((end) => Math.abs(stations[k].s - end)))));
  const deep = depths.map((_, k) => Math.max(Math.min(nearby(depths, k, most), taper[k]), from[k] + 0.25));
  const covered = run.map((k, m) => banks[k].levels.slice(Math.floor(from[m] / banks[k].sample_m), Math.ceil(deep[m] / banks[k].sample_m) + 1));
  const tops = covered.map(most), lows = covered.map((l) => Math.min(...l));
  // What lies on top of it is held up, not walled in.
  const holds = run.map((_, k) => nearby(run, k, (l) => Math.min(...l.map((j) => banks[j].holds ?? Infinity))) - UNDER_TOP_M);
  const tapers = depths.map((_, k) => taper[k] < nearby(depths, k, most)), evened = tops.map((top, k) => Math.min(holds[k], (falls || tapers[k] ? top : Math.max(top, Math.min(top + LIP_M, nearby(tops, k, (l) => l.reduce((a, b) => a + b, 0) / l.length)))) + CREST_M));
  // Where it tapers, the ground between two rows may stand over the line from one to the next.
  // A row rises for it, no higher than the rows beside it.
  const over = run.slice(1).map((_, m) => (!tapers[m] && !tapers[m + 1] ? 0 : Math.max(0, ...[0.25, 0.5, 0.75].flatMap((t) => {
    const mix = (list) => list[m] * (1 - t) + list[m + 1] * t, [a, b, near, far] = [stations[run[m]], stations[run[m + 1]], mix(from), mix(deep)];
    return Array.from({ length: Math.ceil((far - near) / 0.25) + 1 }, (_, d) => {
      const out = Math.min(near + d * 0.25, far), [p, q] = [at(a, out), at(b, out)];
      return (height(p[0] * (1 - t) + q[0] * t, p[1] * (1 - t) + q[1] * t) ?? -Infinity) + CREST_M - mix(evened);
    });
  }))));
  const crest = evened.map((top, m) => Math.min(holds[m], most(evened.slice(Math.max(0, m - 1), m + 2)), top + Math.max(over[m - 1] ?? 0, over[m] ?? 0)));
  const foot = lows.map((_, k) => nearby(lows, k, (list) => Math.min(...list)) - FOOT_M);
  // Under a deck over the road it ends inside the slab, not through the road on it; the deck's edge may lie short of the next row.
  const slab = run.map((k, m) => Math.min(...[k - 1, k, k + 1].filter((j) => stations[j]).flatMap((j) => banks[k].levels.map((_, d) => d * banks[k].sample_m).filter((d) => d <= deep[m]).map((d) => deckOver(at(stations[j], d))))
    .filter((top) => top != null && top >= banks[k].levels[0] + UNDER_M)) - UNDER_TOP_M);
  return run.map((k, m) => {
    const coping = Math.min(COPING_M, (deep[m] - from[m]) / 2);
    return { s: stations[k].s, inner: at(stations[k], from[m]), seam: at(stations[k], falls ? deep[m] - coping : from[m] + coping), outer: at(stations[k], deep[m]), foot: foot[m], crest: Math.min(crest[m], slab[m]),
      height: falls ? banks[k].levels[0] - lows[m] : tops[m] - banks[k].levels[0], depth: deep[m] };
  });
}

// The wall along one way, drawn in that way's own direction, wherever its road was joined from.
function wallOf(bays) {
  const [{ wall: { rows: all, falls }, way, side }] = bays, most = (list) => Math.max(...list);
  const rows = all.slice(bays[0].m, bays.at(-1).m + 2);
  if (way.reversed) rows.reverse();
  const sign = side === "left" ? 1 : -1, inner = rows.map((row) => row.inner), outer = rows.map((row) => row.outer);
  const positions = rows.flatMap((row) => [[row.inner, row.foot], [row.inner, row.crest], [row.seam, row.crest], [row.outer, row.crest], [row.outer, row.foot]]
    .map(([[x, y], h]) => [x, h, -y].map((v) => Math.round(v * 10000) / 10000)));
  const face = [], near = [], far = [];
  const quad = (list, a, b, c, d) => (sign > 0 ? list.push([a, b, c], [a, c, d]) : list.push([a, c, b], [a, d, c]));
  for (let m = 0; m + 1 < rows.length; m += 1) {
    const [a, b] = [5 * m, 5 * m + 5];
    quad(face, a, b, b + 1, a + 1);
    quad(near, a + 1, b + 1, b + 2, a + 2);
    quad(far, a + 2, b + 2, b + 3, a + 3);
    quad(face, a + 3, b + 3, b + 4, a + 4);
    quad(face, a + 4, b + 4, b, a);
  }
  const end = 5 * (rows.length - 1);
  for (const [list, k] of [[[0, 1, 2], 0], [[0, 2, 3], 0], [[0, 3, 4], 0], [[2, 1, 0], end], [[3, 2, 0], end], [[4, 3, 0], end]]) face.push((sign > 0 ? list : list.toReversed()).map((v) => k + v));
  // The coping is on the side that is open to the air.
  const [coping, ground] = falls ? [far, near] : [near, far];
  const guarded = unbroken(rows, (a, b) => a.guard && b.guard).filter((stretch) => stretch.length > 1);
  const guard_m = round3(guarded.reduce((sum, stretch) => sum + Math.abs(stretch.at(-1).s - stretch[0].s), 0));
  return {
    footprint: [[...inner, ...outer.toReversed()]],
    report: { way: way.key, side, bank: falls ? "falls" : "rises", length_m: round3(Math.abs(rows.at(-1).s - rows[0].s)), height_m: round3(most(rows.map((row) => row.height))), depth_m: round3(most(rows.map((row) => row.depth))), at: [round3(inner[inner.length >> 1][0]), round3(-inner[inner.length >> 1][1])], ...(guard_m ? { guard_m } : {}), invented: `concrete wall over a bank steeper than earth stands${guard_m ? ", and a guard on it" : ""}` },
    solid: { positions, groups: [{ colour: CONCRETE, triangles: face }, { colour: CAP, triangles: coping }, { colour: GROUND, triangles: ground }] },
    guards: guarded.map((stretch) => guardOf(stretch, sign)),
  };
}

// The guard on a wall: its coping, carried on over the ground.
function guardOf(rows, sign) {
  const positions = rows.flatMap(({ inner, seam, crest }) => [[inner, crest], [inner, crest + GUARD_M], [seam, crest + GUARD_M], [seam, crest]]
    .map(([[x, y], h]) => [x, h, -y].map((v) => Math.round(v * 10000) / 10000)));
  const face = [], cap = [], out = (list, a, b, c) => list.push(sign > 0 ? [a, b, c] : [a, c, b]);
  for (let k = 0; k + 4 < positions.length; k += 4) for (let j = 0; j < 4; j += 1) {
    const [a, b] = [k + j, k + ((j + 1) % 4)];
    for (const [p, q, r] of [[a, a + 4, b + 4], [a, b + 4, b]]) out(j === 1 ? cap : face, p, q, r);
  }
  const end = positions.length - 4;
  for (const [p, q, r] of [[0, 1, 2], [0, 2, 3], [end + 2, end + 1, end], [end + 3, end + 2, end]]) out(face, p, q, r);
  return { positions, groups: [{ colour: CONCRETE, triangles: face }, { colour: CAP, triangles: cap }] };
}
