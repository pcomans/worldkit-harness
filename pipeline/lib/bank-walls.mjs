// Concrete walls beside roads (docs/STRUCTURES.md, A wall beside a road).
// The graded ground joins a road to the survey in one sheet, so a drop the
// survey holds with a wall nobody mapped is drawn as a bank of earth no
// earth could stand at. Such a bank gets a wall along the road's edge, deep
// enough to cover the slope. The ground and the road are not touched.
import { intersect } from "./booleans.mjs";
import { STEPS_WIDTH_M, belowGround, classify } from "./classify.mjs";
import { lineCrossings, ribbonParts } from "./geometry.mjs";
import { round3 } from "./util.mjs";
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
  // run's stations. Set against dated street photos (docs/STRUCTURES.md).
  step_share: 0.38,
});
// Clear of the road's surface, over the bank's crest, and below its foot.
const CLEAR_M = 0.05, CREST_M = 0.05, FOOT_M = 0.5;
// A bank this near an underground garage's door is the side of its ramp, as far
// along the road as a ramp takes to climb (plan-vehicle-entrances.mjs).
const DOOR_M = 8, RAMP_M = 30;
// The most an evened crest stands over the ground behind it.
const LIP_M = 0.3;
// How far into its own road a wall may stand, inside a bend drawn with corners.
const OWN_ROAD_M = 0.3;
// The width of the concrete seen from above; behind it lies ground.
const COPING_M = 0.4;
const [CONCRETE, CAP, GROUND] = [[175, 169, 158], [214, 209, 198], [102, 99, 93]];

// Points every station along a line, each with its unit normal to the left.
function stationsOf(line, step) {
  const points = line.filter((p, k) => k === 0 || Math.hypot(p[0] - line[k - 1][0], p[1] - line[k - 1][1]) > 1e-6);
  const out = [];
  let along = 0;
  for (let k = 1; k < points.length; k += 1) {
    const [a, b] = [points[k - 1], points[k]];
    const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const n = [-(b[1] - a[1]) / length, (b[0] - a[0]) / length];
    const count = Math.max(1, Math.ceil(length / step));
    for (let m = k === 1 ? 0 : 1; m <= count; m += 1) out.push({ s: along + (m / count) * length, p: [a[0] + ((b[0] - a[0]) * m) / count, a[1] + ((b[1] - a[1]) * m) / count], n });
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
// width_m, reach_m, parts, ways: [{ key, from_m, reversed }] }, along the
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
      const way = { key: road.feature.source_key, from_m: along, reversed: line !== road.feature.line };
      along += line.slice(1).reduce((sum, p, k) => sum + Math.hypot(p[0] - line[k][0], p[1] - line[k][1]), 0);
      return way;
    });
    return [{ line: chain.flatMap(({ line }, k) => (k ? line.slice(1) : line)), width_m: first.width_m, reach_m: first.reach_m, parts: chain.flatMap(({ road }) => road.parts), ways }];
  });
}

const distanceTo = (line, [x, y]) => Math.min(...line.slice(1).map((b, k) => {
  const a = line[k], d = [b[0] - a[0], b[1] - a[1]];
  const t = Math.max(0, Math.min(1, ((x - a[0]) * d[0] + (y - a[1]) * d[1]) / (d[0] ** 2 + d[1] ** 2 || 1)));
  return Math.hypot(x - a[0] - t * d[0], y - a[1] - t * d[1]);
}));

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
/** The plan an open flight of the map's steps keeps clear of invented walls: its width and half a metre each side. */
export const flightsKept = (features) => features.filter((f) => onGround(f) && f.tags.highway === "steps")
  .flatMap((f) => ribbonParts(f.line, (classify(f)?.width_m ?? STEPS_WIDTH_M) + 1));

/**
 * What a wall keeps out of, from the build's own lists: the mapped features,
 * the drawn buildings, the water, the pieces' footprints, and the openings
 * and entrances as their planners return them (each one polygon).
 */
export function inTheWay({ features, buildings, water, pieces, openings }) {
  const above = features.filter(onGround);
  return {
    obstacles: [...buildings, ...water, ...pieces, ...openings.map((polygon) => [polygon]), ...flightsKept(features)].filter((shape) => shape.length),
    barriers: above.filter((f) => ["wall", "retaining_wall"].includes(f.tags.barrier)).map((f) => f.line),
    rails: above.filter((f) => ["rail", "light_rail", "tram"].includes(f.tags.railway)).map((f) => f.line),
  };
}

/**
 * roads: the drawn roads ([{ feature, road_class, width_m, parts, reach_m (how
 * far out a bank is looked for, where not the usual) }]);
 * height(x, y): the drawn ground, survey(x, y): the survey itself, at its own
 * resolution (the build's 1 m grid smears a wall into a slope),
 * each null without any; inPlace(p); obstacles:
 * multipolygons a wall keeps out of; barriers: the map's walls, which take
 * the place of one here also where they stand inside the road's guessed
 * width; rails: lines it does not cross; doors: the garage doors below the
 * ground ({ way, at }), whose ramps are cut between walls, so there a bank
 * needs no step in the survey. Returns [{ report, footprint,
 * solid (a closed mesh, world axes) }].
 */
export function planBankWalls({ roads, height, survey, inPlace, obstacles, barriers, rails, doors = [], settings = BANK_WALLS }) {
  const boxOf = (points) => points.reduce(([a, b, c, d], [x, y]) => [Math.min(a, x), Math.min(b, y), Math.max(c, x), Math.max(d, y)], [Infinity, Infinity, -Infinity, -Infinity]);
  const [shapes, walled, railed] = [new BoxIndex(), new BoxIndex(), new BoxIndex()];
  const addShape = (shape, own = null) => shapes.add(boxOf(shape.flat(2)), { shape, own });
  for (const shape of obstacles) addShape(shape);
  const joined = joinedRoads(roads.filter((road) => road.road_class === "vehicle"));
  for (const road of [...roads.filter((r) => r.road_class !== "vehicle"), ...joined]) for (const part of road.parts) if (part.length) addShape(part, road);
  for (const [index, lines] of [[walled, barriers], [railed, rails]]) for (const line of lines) if (line.length > 1) index.add(boxOf(line), line);
  const crosses = (index, ring) => index.near(boxOf(ring)).some((line) => lineCrossings(line, [...ring, ring[0]]).length > 0);
  const walls = [];
  for (const road of joined) {
    const stations = stationsOf(road.line, settings.station_m);
    const reach_m = road.reach_m ?? settings.reach_m;
    for (const sign of [1, -1]) {
      const at = ({ p, n }, d) => [p[0] + sign * n[0] * (road.width_m / 2 + d), p[1] + sign * n[1] * (road.width_m / 2 + d)];
      const banks = stations.map((st) => inPlace(at(st, 0)) && inPlace(at(st, reach_m)) ? bankAt((d) => at(st, d), height, { ...settings, reach_m }) : null);
      const holds = (b, part) => b != null && b.rise >= settings.height_m * part && b.steep >= settings.rise_per_m * part;
      let run = [];
      const close = () => {
        let found = run;
        run = [];
        if (found.length < 2 || !found.some((k) => holds(banks[k], 1)) || stations[found.at(-1)].s - stations[found[0]].s < settings.length_m) return;
        const shares = found.map((k) => stepShare((d) => at(stations[k], d - road.width_m / 2), road.width_m / 2, survey, banks[k].up)).filter((v) => v != null).sort((a, b) => a - b);
        if (!(shares[Math.floor(shares.length / 2)] >= settings.step_share)) {
          if (banks[found[0]].up < 0) return;
          const by = found.filter((k) => doors.some(({ way, at: [x, y] }) => road.ways.some(({ key }) => key === way) && Math.hypot(stations[k].p[0] - x, stations[k].p[1] - y) < DOOR_M));
          found = found.filter((k) => by.some((d) => Math.abs(stations[k].s - stations[d].s) <= RAMP_M - DOOR_M));
          if (found.length < 2 || !found.some((k) => holds(banks[k], 1)) || stations[found.at(-1)].s - stations[found[0]].s < settings.length_m) return;
        }
        walls.push(wallOf({ road, sign, at, stations, banks, run: found }));
        addShape([walls.at(-1).footprint]);
      };
      // One bay of wall, from station a to b, or null where something stands in it.
      const clear = (a, b) => {
        // As deep as wallOf may make it, evened over the banks nearby.
        const depth = Math.max(0.3, ...banks.slice(Math.max(0, a - 3), b + 4).map((bank) => bank?.depth ?? 0));
        const start = Math.max(CLEAR_M, Math.min(...banks.slice(Math.max(0, a - 3), b + 4).map((bank) => bank?.start ?? Infinity)));
        const ring = [at(stations[a], start), at(stations[b], start), at(stations[b], depth), at(stations[a], depth)];
        // Inside a tight bend the outer edge runs backwards.
        const [u, v] = [[ring[1][0] - ring[0][0], ring[1][1] - ring[0][1]], [ring[2][0] - ring[3][0], ring[2][1] - ring[3][1]]];
        if (u[0] * v[0] + u[1] * v[1] <= 0) return false;
        // Between the legs of a sharp turn it would stand on the other leg.
        for (let d = start; d < depth + 0.5; d += 0.5) if ([a, b].some((k) => distanceTo(road.line, at(stations[k], Math.min(d, depth))) < road.width_m / 2 - OWN_ROAD_M)) return false;
        if (shapes.near(boxOf(ring)).some((o) => o.own !== road && intersect([[ring]], o.shape).length > 0)) return false;
        const inner = -road.width_m / 4;
        return !crosses(railed, ring) && !crosses(walled, [at(stations[a], inner), at(stations[b], inner), ring[2], ring[3]]);
      };
      for (let k = 0; k < stations.length; k += 1) {
        if (!holds(banks[k], 0.5)) close();
        else {
          if (run.length && (banks[k].up !== banks[k - 1].up || !clear(k - 1, k))) close();
          run.push(k);
        }
      }
      close();
    }
  }
  return walls;
}

function wallOf({ road, sign, at, stations, banks, run }) {
  // The depth covers every bank near it, and the crest the ground over that
  // depth, evened out a little, so a rough survey does not make a rough wall.
  const nearby = (list, k, fn) => fn(list.slice(Math.max(0, k - 3), k + 4));
  const most = (list) => Math.max(...list);
  const depths = run.map((k) => banks[k].depth);
  const starts = run.map((k) => banks[k].start);
  const from = starts.map((_, k) => Math.max(CLEAR_M, nearby(starts, k, (l) => Math.min(...l))));
  const deep = depths.map((_, k) => Math.max(nearby(depths, k, most), from[k] + 0.25));
  const covered = run.map((k, m) => banks[k].levels.slice(Math.floor(from[m] / banks[k].sample_m), Math.ceil(deep[m] / banks[k].sample_m) + 1));
  const tops = covered.map(most), lows = covered.map((l) => Math.min(...l));
  // Held ground below the road ends at the height of the ground above it.
  const falls = banks[run[0]].up < 0;
  const crest = tops.map((top, k) => (falls ? top : Math.max(top, Math.min(top + LIP_M, nearby(tops, k, (l) => l.reduce((a, b) => a + b, 0) / l.length)))) + CREST_M);
  const foot = lows.map((_, k) => nearby(lows, k, (list) => Math.min(...list)) - FOOT_M);
  const positions = [], inner = [], outer = [];
  run.forEach((k, m) => {
    inner.push(at(stations[k], from[m]));
    outer.push(at(stations[k], deep[m]));
    const coping = Math.min(COPING_M, (deep[m] - from[m]) / 2);
    const seam = at(stations[k], falls ? deep[m] - coping : from[m] + coping);
    for (const [[x, y], h] of [[inner[m], foot[m]], [inner[m], crest[m]], [seam, crest[m]], [outer[m], crest[m]], [outer[m], foot[m]]]) positions.push([x, h, -y].map((v) => Math.round(v * 10000) / 10000));
  });
  const face = [], near = [], far = [];
  const quad = (list, a, b, c, d) => (sign > 0 ? list.push([a, b, c], [a, c, d]) : list.push([a, c, b], [a, d, c]));
  for (let m = 0; m + 1 < run.length; m += 1) {
    const [a, b] = [5 * m, 5 * m + 5];
    quad(face, a, b, b + 1, a + 1);
    quad(near, a + 1, b + 1, b + 2, a + 2);
    quad(far, a + 2, b + 2, b + 3, a + 3);
    quad(face, a + 3, b + 3, b + 4, a + 4);
    quad(face, a + 4, b + 4, b, a);
  }
  const end = 5 * (run.length - 1);
  for (const [list, k] of [[[0, 1, 2], 0], [[0, 2, 3], 0], [[0, 3, 4], 0], [[2, 1, 0], end], [[3, 2, 0], end], [[4, 3, 0], end]]) face.push((sign > 0 ? list : list.toReversed()).map((v) => k + v));
  // The coping is on the side that is open to the air.
  const [coping, ground] = falls ? [far, near] : [near, far];
  const [begin, finish] = [stations[run[0]].s, stations[run.at(-1)].s];
  const way = road.ways.findLast((w) => w.from_m <= (begin + finish) / 2);
  return {
    footprint: [[...inner, ...outer.toReversed()]],
    report: { way: way.key, side: (sign > 0) !== way.reversed ? "left" : "right", bank: falls ? "falls" : "rises", length_m: round3(finish - begin), height_m: round3(most(run.map((k, m) => (falls ? banks[k].levels[0] - lows[m] : tops[m] - banks[k].levels[0])))), depth_m: round3(most(deep)), at: [round3(inner[inner.length >> 1][0]), round3(-inner[inner.length >> 1][1])], invented: "concrete wall over a bank steeper than earth stands" },
    solid: { positions, groups: [{ colour: CONCRETE, triangles: face }, { colour: CAP, triangles: coping }, { colour: GROUND, triangles: ground }] },
  };
}
