// The room a street has between the sidewalks mapped along it
// (docs/CHUNK_FORMAT.md, Road widths). Where the map leaves a street's
// parking or lanes untagged, the lane rule draws it too narrow; its
// sidewalks still show where it ends.
import { classify, roadWidth, SIDEWALK_ROOM } from "./classify.mjs";
import { MAX_MOVE_M } from "./way-check.mjs";
import { BoxIndex, boxOf } from "./way-geometry.mjs";

const STATION_M = 10;
const REACH_M = 25;
// Steeper than any street: a bank, a wall or a drop.
const BANK_SLOPE = 0.5;
// A planter in the street can be this short.
const MOUND_STATION_M = 2;

const grounded = ({ bridge, tunnel, layer }) => [bridge, tunnel].every((v) => v == null || v === "no") && (layer == null || Number(layer) === 0);

// The points every `step` metres along a line, each with the street's direction there.
function* stationsOf(line, step) {
  let next = step / 2, from = 0;
  for (let i = 1; i < line.length; i++) {
    const [a, b] = [line[i - 1], line[i]], length = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const u = [(b[0] - a[0]) / length, (b[1] - a[1]) / length];
    for (; next < from + length; next += step) yield { p: [a[0] + (next - from) * u[0], a[1] + (next - from) * u[1]], u };
    from += length;
  }
}

// How far along the unit vector `n` from `p` the nearest line of `index`
// lies that runs along the street, not across it.
function reach(index, p, n) {
  const end = [p[0] + REACH_M * n[0], p[1] + REACH_M * n[1]];
  let nearest = Infinity;
  for (const [a, b] of index.near(boxOf([p, end]))) {
    const d = [b[0] - a[0], b[1] - a[1]], q = [a[0] - p[0], a[1] - p[1]];
    const across = n[0] * d[1] - n[1] * d[0];
    if (Math.abs(across) < 0.8 * Math.hypot(...d)) continue;
    const m = (q[0] * d[1] - q[1] * d[0]) / across, along = (q[0] * n[1] - q[1] * n[0]) / across;
    if (m > 0.3 && m <= REACH_M && along >= 0 && along <= 1) nearest = Math.min(nearest, m);
  }
  return nearest;
}

/**
 * Tags each street with the room between its two sidewalks' lines (m), the
 * median over its length, where at least half of it has both. A piece of a
 * named street without its own takes that of a measured piece it joins, or
 * its curb would jump there; not one of two carriageways, which share that
 * room. `ways` carry the map's tags and their line in metres.
 */
export function measureStreetRoom(ways) {
  const sidewalks = new BoxIndex(), others = new BoxIndex(), streets = [];
  for (const { tags, line } of ways) {
    if (!line || !tags.highway) continue;
    const street = !["service", "track"].includes(tags.highway) && classify({ tags, line })?.road_class === "vehicle";
    const index = tags.footway === "sidewalk" ? sidewalks : street ? others : null;
    if (!index || !grounded(tags)) continue;
    if (street) streets.push({ tags, line });
    for (let i = 1; i < line.length; i++) index.add(boxOf([line[i - 1], line[i]]), [line[i - 1], line[i]]);
  }
  const measured = [], unmeasured = [];
  for (const { tags, line } of streets) {
    const rooms = [];
    let stations = 0, shared = 0;
    for (const { p, u } of stationsOf(line, STATION_M)) {
      const sides = [[-u[1], u[0]], [u[1], -u[0]]].map((n) => ({ walk: reach(sidewalks, p, n), other: reach(others, p, n) }));
      stations++;
      if (sides.some(({ walk, other }) => other < walk)) shared++;
      else if (sides.every(({ walk }) => walk < Infinity)) rooms.push(sides[0].walk + sides[1].walk);
    }
    const ends = [line[0], line.at(-1)].map((p) => `${p} ${tags.name}`);
    if (rooms.length && rooms.length * 2 >= stations) {
      tags[SIDEWALK_ROOM] = Math.round(rooms.sort((a, b) => a - b)[rooms.length >> 1] * 10) / 10;
      measured.push({ tags, ends });
    } else if (shared * 2 <= stations) unmeasured.push({ tags, ends });
  }

  const roomsAt = new Map();
  for (const { tags, ends } of measured) for (const end of ends) roomsAt.set(end, [...(roomsAt.get(end) ?? []), tags[SIDEWALK_ROOM]]);
  for (const { tags, ends } of unmeasured) {
    const rooms = ends.flatMap((end) => roomsAt.get(end) ?? []);
    if (tags.name && rooms.length) tags[SIDEWALK_ROOM] = Math.min(...rooms);
  }
}

/**
 * Takes the room back from each street it would widen into a bank or over a
 * drop, along its sides or round its ends, or where the ground it adds beside
 * the street lies farther from the street's middle than the build may move it: the build levels a street's
 * whole width, so it would cut the hill or fill the drop. `heightAt` is the survey's
 * height at a point of the plan, or null where it holds none; no ground is
 * built there.
 */
export function keepOffBanks(ways, heightAt) {
  for (const { tags, line } of ways) {
    if (tags[SIDEWALK_ROOM] === undefined) continue;
    const { [SIDEWALK_ROOM]: _, ...mapped } = tags;
    const [today, wide] = [mapped, tags].map((t) => roadWidth(t).width_m / 2);
    // Over a metre at least: less is the survey's own noise.
    const inner = Math.min(today, wide - 1);
    const bank = (p, n) => {
      const [a, b] = [inner, wide].map((m) => heightAt([p[0] + m * n[0], p[1] + m * n[1]]));
      return a != null && b != null && Math.abs(b - a) > BANK_SLOPE * (wide - inner);
    };
    // A mound's foot can lie inside today's edge, with no step at the new one.
    // Only beside the street: ahead, a steep hill climbs as far.
    const mound = (p, n) => {
      const street = heightAt(p);
      for (let m = wide; street != null && m >= inner; m -= 0.5) {
        const h = heightAt([p[0] + m * n[0], p[1] + m * n[1]]);
        if (h != null && Math.abs(h - street) > MAX_MOVE_M) return true;
      }
      return false;
    };
    const beside = (inWay, step) => [...stationsOf(line, step)].some(({ p, u }) => inWay(p, [-u[1], u[0]]) || inWay(p, [u[1], -u[0]]));
    const ahead = [[line[0], line[1]], [line.at(-1), line.at(-2)]].some(([end, before]) => {
      const out = Math.atan2(end[1] - before[1], end[0] - before[0]);
      return [-90, -60, -30, 0, 30, 60, 90].some((turn) => bank(end, [Math.cos(out + turn * Math.PI / 180), Math.sin(out + turn * Math.PI / 180)]));
    });
    if (beside(bank, STATION_M) || beside(mound, MOUND_STATION_M) || ahead) delete tags[SIDEWALK_ROOM];
  }
}
