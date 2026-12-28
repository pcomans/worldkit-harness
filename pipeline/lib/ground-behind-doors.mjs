// The survey behind an underground garage's door (docs/GRADING.md, The survey
// behind a garage's door). A ramp dug below the street ends at its door, and
// the ground over the garage starts right behind it. A survey's bare-earth
// grid smears that drop over the first metres, and the ground sinks into a
// hollow behind the door. Here it is raised to the level it settles at.
import { belowGround, classify } from "./classify.mjs";
import { distanceToLine } from "./geometry.mjs";
import { BoxIndex } from "./way-geometry.mjs";
import { reach } from "./reach.mjs";

export const BEHIND_DOORS = Object.freeze({
  // The survey's smear is over this far behind the door,
  smear_m: 4,
  // and the level is read from there to here.
  level_m: 8,
  // Ground still this far under its level by then climbs on its own.
  settled_m: 0.2,
  // A hollow is at least this deep, and the smear has climbed as much halfway: a yard lies level.
  hollow_m: 0.5,
  // Raised this far past the road's edges, and eased out over as much again.
  side_m: 1,
});
// Raised from here and a pixel back, so the road still reads its own height at the door.
const BEHIND_M = 0.3;
// The road's end this near its door is held low by the ramp, and moves no ground behind it.
const END_M = 1.5;
// Only the end itself lies there: the same road may loop round behind its door.
const PAST_M = 1;

/** A garage's ramp (plan-vehicle-entrances.mjs): this wide, at least this long,
 * and it first stands DROP_M over its door CLIMB_M along the road from it. */
export const RAMP_WIDTH_M = [3, 9], RAMP_MIN_M = 8, RAMP_DROP_M = 1.5, RAMP_CLIMB_M = [6, 30];

/** The door faces the road's direction this far out: past the frame's own depth. */
export const FACING_M = 2;

// The survey smears a door's step this far in front of it too, and a step is at least this high.
const FOOT_M = 2, STEP_M = 0.5;

const PATH_HALF_M = 1.5;
const onGround = (f) => f.line && (f.tags.highway || f.tags.railway) && !belowGround(f.tags);
const halfOf = (f) => (classify(f)?.width_m ?? 2 * PATH_HALF_M) / 2;

const lengthOf = (line) => line.slice(1).reduce((sum, p, k) => sum + Math.hypot(p[0] - line[k][0], p[1] - line[k][1]), 0);
/** The line from `from` metres along it on, or null. */
function after(line, from) {
  let gone = 0;
  for (let k = 1; k < line.length; k += 1) {
    const [a, b] = [line[k - 1], line[k]], length = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (gone + length > from) { const t = (from - gone) / length; return [[a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t], ...line.slice(k)]; }
    gone += length;
  }
  return null;
}

/** The mapped entrances where a service road on the ground ends:
 * [{ way, at, out: the unit vector along the road from the door, half_m, line }]. */
export function doorsOf(mapFeatures) {
  const ends = new Map();
  for (const { point, tags } of mapFeatures) if (point && (tags.amenity === "parking_entrance" || (tags.entrance === "service" && tags.level === "-1"))) ends.set(String(point), []);
  if (!ends.size) return [];
  for (const f of mapFeatures) if (f.line && f.tags.highway) for (const p of f.line) ends.get(String(p))?.push(f);
  return [...ends.values()].flatMap((ways) => {
    const [f] = ways;
    if (ways.length !== 1 || f.tags.highway !== "service" || !onGround(f) || classify(f)?.road_class !== "vehicle" || (f.tags.bridge && f.tags.bridge !== "no")) return [];
    if (2 * halfOf(f) < RAMP_WIDTH_M[0] || 2 * halfOf(f) > RAMP_WIDTH_M[1] || lengthOf(f.line) < RAMP_MIN_M) return [];
    return [f.line, f.line.toReversed()].filter(([p]) => ends.get(String(p)) === ways).map((line) => {
      const [a] = line, [b] = after(line, FACING_M), length = Math.hypot(b[0] - a[0], b[1] - a[1]);
      return { way: f.source_key, at: a, out: [(b[0] - a[0]) / length, (b[1] - a[1]) / length], half_m: halfOf(f), line };
    });
  });
}

/** How far along the line the road first stands RAMP_DROP_M over `sill`, where that makes it a ramp; else null. */
function rampFrom(line, sill, heightAt) {
  for (let m = 1; m <= RAMP_CLIMB_M[1]; m += 1) {
    const rest = after(line, m);
    if (!rest) return null;
    if ((heightAt(rest[0]) ?? -Infinity) >= sill + RAMP_DROP_M) return m < RAMP_CLIMB_M[0] ? null : m;
  }
  return null;
}

/** A door mapped up to FOOT_M behind its ramp's foot, on the step the survey smears, stands at the foot:
 * the road ends there and the entrance moves with it. Returns Map of source key to the moved feature. */
export function doorsAtFoot(mapFeatures, heightAt) {
  const moved = new Map();
  for (const { way, at, line } of doorsOf(mapFeatures)) {
    let foot = null;
    const own = heightAt(at);
    for (let s = 0.5; s <= FOOT_M; s += 0.5) { const rest = after(line, s), h = rest && heightAt(rest[0]); if (h != null && !(h >= foot?.h)) foot = { h, line: rest }; }
    if (own == null || !foot || own - foot.h < STEP_M || lengthOf(foot.line) < RAMP_MIN_M || rampFrom(foot.line, foot.h, heightAt) == null) continue;
    const road = moved.get(way) ?? mapFeatures.find((f) => f.source_key === way);
    const ahead = String(road.line[0]) === String(at), rest = after(ahead ? road.line : road.line.toReversed(), lengthOf(line) - lengthOf(foot.line));
    // The very point the entrance moves to: an end is found by its node.
    const cut = [foot.line[0], ...rest.slice(1)];
    moved.set(way, { ...road, line: ahead ? cut : cut.toReversed() });
    for (const f of mapFeatures) if (f.point && String(f.point) === String(at)) moved.set(f.source_key, { ...f, point: foot.line[0] });
  }
  return moved;
}

/** Of `ways`, those that run over the garage behind a door, so that the smear dips them too: they pass behind the door
 * and not in front of it, and wherever they leave the smear they are as high as the ground over the garage. One that
 * ends in the smear goes on in another of them. */
function waysOver(ways, { inSmear, inWay, placed, level }) {
  const joined = (a, b) => a.line.some((p) => inSmear(placed(p)) && b.line.some((q) => String(q) === String(p)));
  const stations = new Map(ways.map((road) => [road, road.line.flatMap((q, k, { [k - 1]: p }) => {
    const n = p ? Math.max(1, Math.ceil(Math.hypot(q[0] - p[0], q[1] - p[1]) / 0.5)) : 1;
    return Array.from({ length: n }, (_, i) => (i === n - 1 ? q : [p[0] + ((q[0] - p[0]) * (i + 1)) / n, p[1] + ((q[1] - p[1]) * (i + 1)) / n]));
  })]));
  const goesOn = (road, among) => {
    const line = stations.get(road), spots = line.map(placed), within = spots.map(inSmear);
    return line.every((p, k) => !within[k] || (!(spots[k][0] <= 0 && inWay(spots[k])) && [k - 1, k + 1].every((n) => (
      line[n] ? within[n] || level(line[n]) : among.some((other) => other !== road && other.line.some((q) => String(q) === String(p)))))));
  };
  for (let n = Infinity; ways.length < n;) { n = ways.length; ways = ways.filter((road, _, among) => goesOn(road, among)); }
  // Of a path in pieces, one at least crosses the ramp's own width: the others may lie beside it.
  const over = new Set(ways.filter((road) => stations.get(road).map(placed).some((s) => inSmear(s) && inWay(s))));
  for (const road of over) for (const other of ways) if (joined(road, other)) over.add(other);
  return [...over];
}

/** Raises one survey's grid (terrain-raster.mjs gridAt()) behind the doors;
 * roads: the ways and rails on the ground, { way, line, half_m }, raised only where they cross over the garage;
 * built(p): whether a building or water is there. Returns [{ way, level_m, most_m (0: nothing raised),
 * end: { way, polygon }, where that road's end moves no ground (ground-field.mjs), behind: the raised area as
 * wide as the ramp, which the walls' fit leaves as it is, fading out where the raising does (walls/transfer/patch.py), over: the ways that run over the garage }]. */
export function groundBehindDoors({ raster, toPlan, toLonLat, doors, roads, built, settings = BEHIND_DOORS }) {
  const { smear_m, level_m, settled_m, hollow_m, side_m } = settings;
  reach(level_m + RAMP_CLIMB_M[1], "the survey behind a garage's door");
  const pixelOf = (p) => { const [lon, lat] = toLonLat(p); return [Math.floor((lon - raster.left) / raster.dx), Math.floor((raster.top - lat) / raster.dy)]; };
  const survey = (p) => raster.value(...pixelOf(p));
  const [p0, p1] = [[0.5, 0.5], [1.5, 1.5]].map(([c, r]) => toPlan([raster.left + c * raster.dx, raster.top - r * raster.dy]));
  const behind_m = BEHIND_M + Math.max(Math.abs(p1[0] - p0[0]), Math.abs(p1[1] - p0[1]));
  const index = new BoxIndex();
  for (const road of roads) {
    const [xs, ys] = [0, 1].map((axis) => road.line.map((p) => p[axis])), out = road.half_m + 1;
    index.add([Math.min(...xs) - out, Math.min(...ys) - out, Math.max(...xs) + out, Math.max(...ys) + out], road);
  }
  // Two ramps side by side: a road is not behind its own door, but where it turned back before it.
  const loopOf = ({ line, half_m }) => after(line, half_m + smear_m + 2);
  const onLoop = (d, p) => { const loop = loopOf(d); return loop != null && distanceToLine(p, loop) < d.half_m + 1; };
  const behindDoor = (way, p) => doors.some((d) => d.way === way && (p[0] - d.at[0]) * d.out[0] + (p[1] - d.at[1]) * d.out[1] < 0 && !onLoop(d, p));
  const raised = [], writes = new Map();
  for (const door of doors) {
    const { way, at, out, half_m, line } = door;
    const spot = (back, u) => [at[0] - back * out[0] - u * out[1], at[1] - back * out[1] + u * out[0]];
    const sill = survey(at);
    if (sill == null) continue;
    if (rampFrom(line, sill, survey) == null) continue;
    const middle = (from, to, left = -half_m, right = half_m) => {
      const z = [];
      for (let back = from; back <= to; back += 0.5) for (let u = left; u <= right; u += 0.5) { const p = spot(back, u), h = survey(p); if (h != null && !built(p)) z.push(h); }
      return z.length < 6 ? null : z.sort((a, b) => a - b)[z.length >> 1];
    };
    // Across a slope each strip of a metre or two has its own level.
    const levels = new Map();
    const levelAt = (u) => { const k = Math.round(u); if (!levels.has(k)) levels.set(k, middle(smear_m + 1, level_m, k - 1, k + 1)); return levels.get(k); };
    const [half, by, level] = [middle(smear_m / 2 - 0.5, smear_m / 2 + 0.5), middle(smear_m - 0.5, smear_m + 0.5), middle(smear_m + 1, level_m)];
    if (half == null || by == null || level == null || level < sill + RAMP_DROP_M || half < sill + hollow_m || by < level - settled_m) continue;
    // Halfway, a smear is still climbing. Level ground there is a yard.
    const near = middle(0.5, 1);
    if (near != null && half < level - settled_m && half - near < hollow_m / 2) continue;
    const placed = (p) => [-((p[0] - at[0]) * out[0] + (p[1] - at[1]) * out[1]), (p[1] - at[1]) * out[0] - (p[0] - at[0]) * out[1]];
    const wide = half_m + 2 * side_m;
    const far = wide + smear_m, box = [at[0] - far, at[1] - far, at[0] + far, at[1] + far];
    const over = waysOver(index.near(box).filter((road) => road.way !== way), {
      inSmear: ([back, u]) => back > -far && back < smear_m + 1 && Math.abs(u) < far, inWay: ([, u]) => Math.abs(u) < wide, placed,
      level: (p) => (survey(p) ?? -Infinity) >= (levelAt(placed(p)[1]) ?? Infinity) - hollow_m,
    });
    const corners = [[0, -wide], [0, wide], [smear_m + 1, -wide], [smear_m + 1, wide]].map(([s, u]) => pixelOf(spot(s, u)));
    const [cs, rs] = [0, 1].map((axis) => corners.map((c) => c[axis]));
    let most = 0;
    const own = [];
    for (let r = Math.min(...rs); r <= Math.max(...rs); r += 1) for (let c = Math.min(...cs); c <= Math.max(...cs); c += 1) {
      const p = toPlan([raster.left + (c + 0.5) * raster.dx, raster.top - (r + 0.5) * raster.dy]), h = raster.value(c, r);
      const [back, u] = placed(p), aside = Math.abs(u);
      if (h == null || back < behind_m || back > smear_m + 1 || aside >= wide || built(p)) continue;
      if (onLoop(door, p)) continue;
      if (index.near([p[0], p[1], p[0], p[1]]).some((road) => road.way !== way && !over.includes(road) && !behindDoor(road.way, p) && distanceToLine(p, road.line) < road.half_m + 1)) continue;
      const top = levelAt(u);
      if (top == null || h >= top) continue;
      const to = h + (top - h) * Math.min(1, (wide - aside) / side_m, smear_m + 1 - back);
      own.push([c, r, to]);
      most = Math.max(most, to - h);
    }
    // Where the survey is sharp there is no hollow to fill, and the road's end is held all the same.
    if (most < hollow_m) [own.length, most] = [0, 0];
    for (const [c, r, to] of own) { const key = `${c},${r}`; if (!(writes.get(key)?.[2] >= to)) writes.set(key, [c, r, to]); }
    raised.push({ way, level_m: level, most_m: most, end: { way, polygon: [[spot(-END_M, -wide), spot(PAST_M, -wide), spot(PAST_M, wide), spot(-END_M, wide)]] },
      behind: [[spot(behind_m, -half_m), spot(smear_m + 1, -half_m), spot(smear_m + 1, half_m), spot(behind_m, half_m)]], over: over.map((road) => road.way) });
  }
  for (const [c, r, to] of writes.values()) raster.correct(c, r, to);
  return raised;
}

/** What groundBehindDoors() reads of the map: the doors, and the ways it leaves alone. */
export const doorsAndRoads = (mapFeatures) => {
  const doors = doorsOf(mapFeatures);
  return { doors, roads: !doors.length ? [] : mapFeatures.filter(onGround).map((f) => ({ way: f.source_key, line: f.line, half_m: halfOf(f) })) };
};
