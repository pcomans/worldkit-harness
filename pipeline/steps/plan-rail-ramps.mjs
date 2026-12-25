import { intersect } from "../lib/booleans.mjs";
import { belowGround } from "../lib/classify.mjs";
import { ribbonParts } from "../lib/geometry.mjs";
import { pieceMesh } from "../lib/pieces.mjs";
import { round3 } from "../lib/util.mjs";

// Where a railway in an open cutting goes underground (docs/STRUCTURES.md,
// A rail ramp). The survey holds the ramp's floor; its sides are walled as a
// road's banks are (bank-walls.mjs). This closes its low end with a tunnel
// mouth.
const RAIL = ["rail", "light_rail", "subway", "tram", "narrow_gauge"];
const TRACK_M = 3;
// How far from the mapped joint the ground may close, each way, and how far
// to each side the trench's edge is looked for.
const REACH_M = 45, SIDE_M = 20, STEP_M = 0.5;
// The bank beside a track may start past a second track's room.
const BANK_REACH_M = 8;
// Lower banks on both sides than this are no trench.
const OPEN_M = 0.5;
// Steeper than this over GRADE_M metres is no track, but the end of the open ground.
const GRADE = 0.1, GRADE_M = 4;
// A shallower end is no tunnel a train fits in.
const DEPTH_M = 2.5;

const railWay = (f) => f.line && RAIL.includes(f.tags.railway);
const inCutting = (f) => railWay(f) && f.tags.cutting != null && f.tags.cutting !== "no" && !belowGround(f.tags);

/** The cuttings as planBankWalls takes roads. */
export const cuttingRoads = (features) => features.filter(inCutting)
  .map((feature) => ({ feature, road_class: "vehicle", width_m: TRACK_M, reach_m: BANK_REACH_M, parts: ribbonParts(feature.line, TRACK_M, feature.source_key) }));

/**
 * Returns the mouths ([{ footprint, report, solids }]) and the joints of a
 * cutting and a tunnel that got none, each with why.
 */
export function planRailRamps({ features, height, inPlace, buildings, roads, openings }) {
  const tunnelEnds = new Set(features.filter((f) => railWay(f) && f.tags.tunnel && f.tags.tunnel !== "no").flatMap((f) => [String(f.line[0]), String(f.line.at(-1))]));
  const mouths = [], refused = [];
  for (const f of features.filter(inCutting)) {
    for (const line of [f.line, f.line.toReversed()]) {
      if (!tunnelEnds.has(String(line[0])) || !inPlace(line[0])) continue;
      const mouth = mouthOf(line, { height, inPlace, roadAt: (ring) => roads.some((road) => road.parts.some((shape) => shape.length > 0 && intersect([[ring]], shape).length > 0)) });
      const overlaps = (shape) => shape.length > 0 && intersect([mouth.footprint], shape).length > 0;
      const same = mouth.footprint && mouths.find((m) => overlaps([m.footprint]));
      if (same) {
        same.report.ways.push(f.source_key);
        continue;
      }
      const why = mouth.why ?? (buildings.some((b) => overlaps(b.drawn)) ? "a building stands there"
        : openings.some((o) => overlaps([o.polygon])) ? "another opening is there" : null);
      if (why) refused.push({ way: f.source_key, end: line === f.line ? "start" : "end", at: [round3(line[0][0]), round3(-line[0][1])], why });
      else mouths.push({ footprint: mouth.footprint, solids: mouth.solids, report: { ways: [f.source_key], at: [round3(line[0][0]), round3(-line[0][1])], depth_m: round3(mouth.depth), width_m: round3(mouth.width), invented: "closed tunnel mouth and concrete frame" } });
    }
  }
  return { mouths, refused };
}

/** The joints left without a mouth, as unsolved spots (unsolved.mjs): each fails
 * the build, unless a hand-made piece stands at it (onPiece(p)). */
export const railSpots = ({ refused }, features, onPiece) => refused.map(({ way, end, why }) => {
  const { line } = features.find((f) => f.source_key === way);
  const at = line.at(end === "start" ? 0 : -1);
  return { id: `tunnel_mouth:${way}:${end}`, kind: "tunnel_mouth", at, line: end === "start" ? line : line.toReversed(),
    did: "left the end of the rail ramp open: no tunnel mouth is built", size_m: 0, size: "the largest ground move within its reach",
    ...(onPiece(at) ? {} : { problem: `the rail ramp ends without a tunnel mouth: ${why}` }) };
});

function mouthOf(line, { height, inPlace, roadAt }) {
  // The track near the joint is straight enough to stand for its line.
  const far = line.find((p) => Math.hypot(p[0] - line[0][0], p[1] - line[0][1]) >= 10) ?? line.at(-1);
  const length = Math.hypot(far[0] - line[0][0], far[1] - line[0][1]);
  const [x, y] = [(far[0] - line[0][0]) / length, (far[1] - line[0][1]) / length];
  const at = (s, u) => [line[0][0] + s * x - u * y, line[0][1] + s * y + u * x];
  const ground = (s, u) => {
    const p = at(s, u), h = inPlace(p) ? height(...p) : null;
    return Number.isFinite(h) ? h : null;
  };
  // The trench's edge on one side: where a steep bank, at least OPEN_M
  // high, stops rising. The street's level is the ground there.
  const edgeAt = (s, sign, floor) => {
    let steep = false;
    for (let u = STEP_M; u <= SIDE_M; u += STEP_M) {
      const h = ground(s, sign * u), next = ground(s, sign * (u + 1));
      if (h == null || next == null) return null;
      steep ||= h - ground(s, sign * (u - STEP_M)) >= 0.15;
      if (steep && h - floor >= OPEN_M && next - h < 0.3) return { u, level: h };
    }
    return null;
  };
  const trenchAt = (s) => {
    const floor = ground(s, 0);
    if (floor == null) return null;
    const [right, left] = [-1, 1].map((sign) => edgeAt(s, sign, floor));
    return right && left ? { s, floor, street: Math.min(right.level, left.level), levels: [right.level, left.level], right: right.u, left: left.u } : null;
  };
  // The open trench nearest the joint, from where the ground closes it.
  const deep = (t) => t && t.street - t.floor >= DEPTH_M;
  let near = null;
  for (let d = 0; d <= REACH_M && !near; d += STEP_M) near = [d, -d].find((s) => deep(trenchAt(s))) ?? null;
  const why = `the ground shows no end at least ${DEPTH_M} m deep within ${REACH_M} m`;
  if (near == null) return { why };
  const trench = [];
  let closed = near;
  for (let t; closed >= -REACH_M && (t = trenchAt(closed)); closed -= STEP_M) trench.unshift(t);
  if (closed < -REACH_M) return { why };
  for (let s = near + STEP_M, t; s <= REACH_M && (t = trenchAt(s)); s += STEP_M) trench.push(t);
  // The tunnel starts at the first floor from there a track could run out on.
  const mouth = trench.find((t, k) => deep(t) && t.floor - trench[Math.min(trench.length - 1, k + GRADE_M / STEP_M)].floor <= GRADE * GRADE_M);
  if (!mouth) return { why };
  const { s, floor, street } = mouth, back = s - closed;
  // Beside another track's half that runs on, only as wide as the ground
  // closes behind, by the street's own slope from edge to edge.
  const slope = (mouth.levels[1] - mouth.levels[0]) / (mouth.right + mouth.left);
  const [right, left] = [[-1, mouth.right], [1, mouth.left]].map(([sign, edge]) => {
    let u = 0;
    while (u < edge && (ground(closed, sign * (u + STEP_M)) ?? -Infinity) >= ground(closed, 0) + sign * slope * u - 1) u += STEP_M;
    return u;
  });
  if (Math.min(right, left) < TRACK_M / 2) return { why: "the ground does not close across the track" };
  const FRONT_M = 0.6;
  // The cover goes in short lengths, back to where the ground closes or a
  // road runs over the tunnel.
  const strip = (from, to) => [at(from, -right), at(to, -right), at(to, left), at(from, left)];
  const lengths = Math.max(1, Math.ceil(back / 2)), step = back / lengths;
  if (roadAt(strip(s - step, s + FRONT_M))) return { why: "a road runs over it" };
  let covered = 1;
  while (covered < lengths && !roadAt(strip(s - (covered + 1) * step, s - covered * step))) covered += 1;
  const footprint = [strip(s - covered * step, s + FRONT_M)];
  const solids = [];
  const box = (from, to, low, high, bottom, lid, colour) => solids.push({ ...pieceMesh({ solids: [{ prism: { ring: [at(from, low), at(to, low), at(to, high), at(from, high)].map(([i, j]) => [i, -j]), bottom, top: lid }, colour }] }), support: true, through: 2 });
  const foot = floor - 0.5, lintel = Math.min(floor + 4.6, street - 0.4), jamb = 0.6;
  // It follows the street, over all the ground below it.
  for (let k = covered; k > 0; k -= 1) {
    const [from, to] = [s - k * step, s - (k - 1) * step];
    const here = Math.max(...trench.filter((t) => t.s >= from - STEP_M && t.s <= to + STEP_M).map((t) => t.street));
    let top = here;
    for (let a = from; a <= to; a += STEP_M) for (let u = -right; u <= left; u += STEP_M) top = Math.max(top, Math.min(here + 0.5, ground(a, u) ?? here));
    box(from, to, -right, left, foot, top + 0.03, "#66635d");
  }
  // The dark is a face, not a hole: there is no tunnel behind it.
  box(s, s + 0.1, -right + jamb, left - jamb, foot, lintel, "#17191c");
  box(s, s + FRONT_M, -right, -right + jamb, foot, lintel, "#afa99e");
  box(s, s + FRONT_M, left - jamb, left, foot, lintel, "#afa99e");
  box(s, s + FRONT_M, -right, left, lintel, street + 0.9, "#b3afa6");
  box(s + FRONT_M, s + FRONT_M + 0.05, -right + jamb, left - jamb, lintel, lintel + 0.1, "#ff8000");
  return { footprint, solids, depth: street - floor, width: left + right };
}
