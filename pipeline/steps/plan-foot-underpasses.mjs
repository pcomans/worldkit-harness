import { intersect } from "../lib/booleans.mjs";
import { classify } from "../lib/classify.mjs";
import { distanceToLine } from "../lib/geometry.mjs";
import { reach } from "../lib/reach.mjs";
import { CLEARANCE_PATH_M, ROAD_CLASSES } from "../lib/road-limits.mjs";
import { alongFace } from "../lib/tunnel-front.mjs";
import { round3 } from "../lib/util.mjs";

// A short mapped foot tunnel through a bank, open at both ends, is built to
// be walked through (docs/STRUCTURES.md, A foot underpass). The ground over it
// stays as it is.
const SHORTEST_M = 5, LONGEST_M = 40, STRAIGHT_M = 0.5;
// A way through is wider than the path on open ground, as built ones are.
const NARROWEST_M = 3, WALL_M = 0.3, ROOF_M = 0.3, FLOOR_M = 0.3;
// An end stands no farther than OUT_M past the mapped one. Over LANDING_M in front
// of it the ground falls and rises no more than this, and is this level across.
const LANDING_M = 2, OUT_M = 6, FALL_M = 0.2, RISE_M = 0.5, LEVEL_M = 0.3;
const APRON_M = 1.5;
// The ground is opened no farther in than this: a gentler bank would need a trench.
const CUT_M = 6;
// How far a portal reaches in past its opening, and the marks stand out.
const SEAT_M = 0.05;
// How far the portal stands over the ground round it, and the shell reaches under it.
const LIP_M = 0.15, UNDER_M = 0.5;
const STEP_M = 0.25;
const PATHS = new Set(["footway", "path", "cycleway", "pedestrian", "bridleway"]);
const STONE = "#b2b0a5", LINING = "#8f8b82", MARK = "#ff8000";

/**
 * Returns the underpasses ([{ way, openings, aprons, footprint, solids, report }])
 * and the foot tunnels left as they were, each with why. structures:
 * findStructures'; taken: [{ what, shape }] an open end may not stand in.
 */
export function planFootUnderpasses({ features, structures, height, inPlace, roads, taken }) {
  reach(LONGEST_M + 2 * (OUT_M + LANDING_M), "A foot underpass");
  const highways = features.filter((f) => f.line?.length >= 2 && f.tags.highway != null && f.tags.area !== "yes");
  const atNode = Map.groupBy(highways.flatMap((f) => f.line.map((p) => ({ f, p }))), ({ p }) => String(p));
  const underpasses = [], refused = [];
  for (const f of highways) {
    if (!PATHS.has(f.tags.highway) || structures.ways.get(f.source_key) !== "tunnel" || f.tags.tunnel === "building_passage" || !f.line.some(inPlace)) continue;
    const others = (p) => atNode.get(String(p)).map((o) => o.f).filter((o) => o !== f);
    const planned = underpass(f, { others, structures, height, inPlace, blocks: [
      ...taken, ...underpasses.map((u) => ({ what: `the underpass ${u.way}`, shape: [u.footprint] })),
      ...roads.filter((r) => r.road_class === "vehicle").flatMap((r) => r.parts.map((shape) => ({ what: `the road ${r.feature.source_key}`, shape }))),
    ] });
    if (planned.why) refused.push({ way: f.source_key, why: planned.why });
    else underpasses.push(planned);
  }
  return { underpasses, refused };
}

function underpass(f, { others, structures, height, inPlace, blocks }) {
  const [a, b] = [f.line[0], f.line.at(-1)], length = Math.hypot(b[0] - a[0], b[1] - a[1]);
  if (length < SHORTEST_M || length > LONGEST_M) return { why: `it is ${round3(length)} m long, not ${SHORTEST_M} to ${LONGEST_M} m` };
  if (f.line.some((p) => distanceToLine(p, [a, b]) > STRAIGHT_M)) return { why: "it bends" };
  if (f.line.slice(1, -1).some((p) => others(p).length)) return { why: "another way joins it inside" };
  if ([a, b].some((p) => !others(p).some((o) => (PATHS.has(o.tags.highway) || o.tags.highway === "steps") && !structures.ways.has(o.source_key)))) return { why: "no path or stairs in the open go on from both its ends" };
  const { tunnel: _, layer: __, ...open } = f.tags;
  const half = Math.max(NARROWEST_M, classify({ ...f, tags: open }).width_m) / 2, outer = half + WALL_M;
  const [x, y] = [(b[0] - a[0]) / length, (b[1] - a[1]) / length];
  const at = (s, u) => [a[0] + s * x - u * y, a[1] + s * y + u * x];
  const across = (s, wide) => [-1, -0.5, 0, 0.5, 1].map((k) => { const p = at(s, k * wide); return inPlace(p) ? height(...p) : null; });
  const ground = (s, wide = outer) => { const h = across(s, wide); return h.every(Number.isFinite) ? { low: Math.min(...h), high: Math.max(...h) } : null; };
  // Each end stands at the foot of the bank: the first place, going out from
  // under the cover, from which the ground falls no further than a path may.
  const landing = (from, way) => {
    for (let out = 0; out <= length / 2 + OUT_M; out += STEP_M) {
      const rows = [];
      for (let d = 0; d <= LANDING_M; d += STEP_M) rows.push(ground(from + way * (out + d), half));
      if (rows.includes(null)) return null;
      const [floor, ...ahead] = rows.map((r) => (r.low + r.high) / 2);
      if (low(rows[0]) && rows[0].high - rows[0].low <= LEVEL_M && floor - Math.min(...ahead) <= FALL_M && Math.max(...ahead) - floor <= RISE_M) return { s: from + way * out, floor };
    }
    return null;
  };
  const middle = length / 2, top = ground(middle);
  if (!top) return { why: "the place ends there" };
  const low = (row) => top.low - row.high >= CLEARANCE_PATH_M + ROOF_M;
  const [start, end] = [landing(middle, -1), landing(middle, 1)];
  if (!start || !end) return { why: `the ground at its ends does not lie ${round3(CLEARANCE_PATH_M + ROOF_M)} m under the ground over its middle, or the place ends there` };
  const run = end.s - start.s, grade = (end.floor - start.floor) / run;
  if (Math.abs(grade) > ROAD_CLASSES.path.grade) return { why: `it would climb 1 in ${round3(1 / Math.abs(grade))}` };
  const floor = (s) => start.floor + grade * (s - start.s), roof = (s) => floor(s) + CLEARANCE_PATH_M + ROOF_M;
  const covered = (s) => (ground(s)?.low ?? -Infinity) >= roof(s);
  const cover = (from, way) => { let s = from; while (Math.abs(s - from) < run && !covered(s)) s += way * SEAT_M; return s; };
  const inner = [cover(start.s, 1), cover(end.s, -1)];
  if (inner[0] >= inner[1]) return { why: "nothing covers it" };
  for (let s = inner[0]; s < inner[1]; s += STEP_M) if (!covered(s)) return { why: `the ground over it comes down to its roof ${round3(s)} m along` };
  const strip = (from, to, wide = outer) => [[at(from, -wide), at(to, -wide), at(to, wide), at(from, wide)]];
  // The path goes on from each end to the mapped one.
  const zones = [["start", start, inner[0], -1, Math.min(0, start.s - APRON_M)], ["end", end, inner[1], 1, Math.max(length, end.s + APRON_M)]];
  const footprint = strip(zones[0][4], zones[1][4]);
  for (const [name, { s }, cut, , out] of zones) {
    if (Math.abs(cut - s) > CUT_M) return { why: `the bank at its ${name} is so gentle that the way in would be a trench ${round3(Math.abs(cut - s))} m long` };
    const shape = [strip(...[out, cut].sort((p, q) => p - q))];
    const block = blocks.find((t) => t.shape.length > 0 && intersect(shape, t.shape).length > 0);
    if (block) return { why: `${block.what} is at its ${name}` };
  }
  // The portal's block rises over the ground round its opening.
  const rims = zones.map(([, { s }, cut]) => { let high = -Infinity; for (let k = 0; k <= 20; k += 1) high = Math.max(high, ground(s + (cut - s) * k / 20).high); return Math.max(high, roof(cut)) + LIP_M; });
  const lows = zones.map(([, { s }]) => ground(s).low), under = Math.min(start.floor, end.floor, ...lows) - FLOOR_M - UNDER_M;
  const [s0, s1, c0, c1] = [start.s, end.s, inner[0] + SEAT_M, inner[1] - SEAT_M];
  const over = [[s1, rims[1]], [c1, rims[1]], [c1, roof(c1)], [c0, roof(c0)], [c0, rims[0]], [s0, rims[0]]];
  const solid = (lo, hi, outline, colour) => alongFace(at, lo, hi, outline, colour);
  const lined = (lo, hi, from, to) => solid(lo, hi, [[from, floor(from) + CLEARANCE_PATH_M - 0.1], [to, floor(to) + CLEARANCE_PATH_M - 0.1], [to, floor(to) + CLEARANCE_PATH_M], [from, floor(from) + CLEARANCE_PATH_M]], MARK);
  const solids = [
    solid(-outer, -half, [[s0, under], [s1, under], ...over], STONE),
    solid(half, outer, [[s0, under], [s1, under], ...over], STONE),
    solid(-half, half, [[s0, floor(s0) + CLEARANCE_PATH_M], [s1, floor(s1) + CLEARANCE_PATH_M], ...over], STONE),
    solid(-half, half, [[s0, floor(s0) - FLOOR_M], [s1, floor(s1) - FLOOR_M], [s1, floor(s1)], [s0, floor(s0)]], LINING),
    // What the map does not show is marked: the passage's size.
    lined(-half, half, s0 - SEAT_M, s0), lined(-half, half, s1, s1 + SEAT_M),
  ];
  return {
    way: f.source_key, footprint, solids,
    openings: zones.map(([name, { s }, cut]) => ({ id: `opening:underpass:${f.source_key}:${name}`, polygon: strip(...[s, cut].sort((p, q) => p - q)) })),
    aprons: zones.map(([name, { s, floor: level }, , way, out]) => ({
      pavement: { id: `road:apron:${f.source_key}:${name}`, polygon: strip(...[s, out].sort((p, q) => p - q)) },
      blend: { origin: at(s, 0), n: [way * x, way * y], d: [-way * y, way * x], top: level, s: [-0.01, 0, 0.3, APRON_M], u: [half, outer] },
    })),
    report: { way: f.source_key, length_m: round3(run), width_m: round3(2 * half), clear_m: CLEARANCE_PATH_M, floor_m: [round3(start.floor), round3(end.floor)],
      from_mapped_end_m: [round3(-start.s), round3(end.s - length)], invented: "its section, floor, walls and portals: the map gives its line, the survey the ground at both ends and over it" },
  };
}

/** What the build did at each end of a foot tunnel, on its tunnel_mouth spot (unsolved.mjs). */
export function noteFootUnderpasses(items, { underpasses }) {
  const built = new Set(underpasses.map((u) => u.way));
  for (const item of items) if (item.kind === "tunnel_mouth" && built.has(item.id.split(":")[1])) item.did = "built an underpass to walk through";
}
