// Buildings that overlap, and buildings on a raised base (docs/SHAPES.md,
// Buildings: parts, overlaps and raised bases). The slice build draws each
// building of the map as a box over its outline (buildings.mjs); these rules
// decide which outlines are drawn, over what ground, from what height. Each
// rule acts on the map's data alone and every case it acts on is listed by
// the build (todo.json buildings), never dropped unsaid.
//
// 0. Which buildings are the place's (buildingOnLand): one whose
//    footprint's centroid stands on the place's land, its outline or a
//    pier with coverage (piers.mjs), is drawn whole; any other is not
//    the place's. Every program reads it through this one function.
// a. A part inside its building. A polygon tagged building:part (whatever
//    else it carries: a part is often tagged building=* too, or nothing
//    else) lying inside another drawn building's outline is a part of that
//    building, not a building of its own: it is drawn with it, as a part
//    (building-parts.mjs: parts replace the outline's volume where they
//    stand, the rest of the outline keeps its own box).
// b. No ground point belongs to two buildings. Where two drawn buildings'
//    outlines overlap, the smaller is clipped by the larger (by area; equal
//    areas by key): drawn as its outline less every larger outline it
//    overlaps. Every clip is listed with its area and both keys. A part
//    of another building (rule a) is never clipped against, nor clips: it
//    is drawn inside its outline as drawn.
// c. A raised base. An outline with its own min_height, or
//    building:min_level, stands on that base above its ground, open
//    beneath (a building bridging a street). min_height is used as given;
//    building:min_level × METRES_PER_LEVEL (3 m, a storey nobody measured:
//    PROVISIONAL). The base is measured from the outline's lowest ground,
//    as its height is.

import { ClipType, combine, intersect } from "./booleans.mjs";
import { METRES_PER_LEVEL, DEFAULT_BUILDING_HEIGHT_M, parseMetres } from "./classify.mjs";
import { area, bounds, boundsOverlap, canonicalMultiPolygon, centroid, pointInMultiPolygon, pointInRing, signedRingArea } from "./geometry.mjs";
import { compareSourceKeys, round3 } from "./util.mjs";

/** Rule 0: whether a building (its footprint, plan) is the place's: its centroid on the land (piers.mjs placeLand). */
export const buildingOnLand = (footprint, land) => pointInMultiPolygon(centroid(footprint), land);

// Rule a: a part lies inside an outline when at least this share of its
// area does (the rest is the rounding of two outlines mapped on shared
// nodes, or a hair's overlap of their walls).
export const PART_INSIDE_SHARE = 0.99;
// Rule b: what a clip leaves of a building is drawn where a piece of it is
// larger than this; a smaller piece (a sliver along the larger's wall) is
// dropped, its area said in the clip's entry.
export const CLIP_PIECE_MIN_M2 = 0.01;
// Rule c: a raised building whose top stands less than this over its base
// cannot be drawn (its tags put its top at or under its base): listed.
export const RAISED_MIN_THICKNESS_M = 0.5;

const tagged = (value) => value != null && value !== "no";

// A footprint a rule makes is drawn as the map's are, from millimetres:
// its points rounded; a point within CLEAN_M / 2 of the one before it
// dropped; a point where the ring runs on almost straight (turning under
// CLEAN_TURN_DEG) within CLEAN_M of the line between its neighbours
// dropped (the many short chords of a round join), and so is a spike (the
// ring turning back past 180° − CLEAN_TURN_DEG) whose neighbours lie within
// CLEAN_M of each other (a sliver's); so the game's triangulation and convex
// pieces of it never meet a ring touching itself. Each ring is then
// checked simple. A corner is never cut, an acute one neither.
export const CLEAN_M = 0.01;
export const CLEAN_TURN_DEG = 10;

// The distance from a point to a ring's edges.
function ringDistance(p, ring) {
  let best = Infinity;
  for (let k = 0; k < ring.length; k += 1) {
    const [a, b] = [ring[k], ring[(k + 1) % ring.length]];
    const d = [b[0] - a[0], b[1] - a[1]];
    const l2 = d[0] ** 2 + d[1] ** 2;
    const t = l2 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * d[0] + (p[1] - a[1]) * d[1]) / l2)) : 0;
    best = Math.min(best, Math.hypot(a[0] + t * d[0] - p[0], a[1] + t * d[1] - p[1]));
  }
  return best;
}

/**
 * A multipolygon cleaned for drawing (CLEAN_M): { polygons (canonical,
 * rounded to the millimetre; polygons and holes under CLIP_PIECE_MIN_M2
 * left out), ok (false where a ring is still not simple after cleaning:
 * the caller draws the building as it was, and says so) }.
 */
export function cleanPolygons(multiPolygon) {
  const cleanRing = (ring) => {
    let pts = ring;
    pts = pts.filter((p, k) => k === 0 || Math.hypot(p[0] - pts[k - 1][0], p[1] - pts[k - 1][1]) >= CLEAN_M / 2);
    while (pts.length > 3 && Math.hypot(pts[0][0] - pts.at(-1)[0], pts[0][1] - pts.at(-1)[1]) < CLEAN_M / 2) pts.pop();
    const cosTurn = Math.cos((CLEAN_TURN_DEG * Math.PI) / 180);
    for (let changed = true; changed && pts.length > 3;) {
      changed = false;
      for (let k = 0; k < pts.length && pts.length > 3; k += 1) {
        const [a, b, c] = [pts[(k + pts.length - 1) % pts.length], pts[k], pts[(k + 1) % pts.length]];
        const [u, v] = [[b[0] - a[0], b[1] - a[1]], [c[0] - b[0], c[1] - b[1]]];
        const [lu, lv] = [Math.hypot(...u), Math.hypot(...v)];
        const cos = lu && lv ? (u[0] * v[0] + u[1] * v[1]) / (lu * lv) : 1;
        const base = Math.hypot(c[0] - a[0], c[1] - a[1]);
        const off = base > 1e-9 ? Math.abs(u[0] * (c[1] - a[1]) - u[1] * (c[0] - a[0])) / base : 0;
        if (lu < CLEAN_M / 2 || (cos > cosTurn && off < CLEAN_M) || (cos < -cosTurn && base < CLEAN_M)) {
          pts.splice(k, 1);
          changed = true;
          k -= 1;
        }
      }
    }
    return pts;
  };
  // A ring the boolean library returns touching itself at a point (two
  // loops pinched together, or so once rounded) is split there into its
  // loops: a loop turning the ring's way is a polygon of its own, one
  // turning the other way a hole.
  const rounded = (ring) => ring.map(([x, y]) => [Math.round(x * 1000) / 1000, Math.round(y * 1000) / 1000]);
  const splitPinches = (ring) => {
    const seen = new Map();
    for (let k = 0; k < ring.length; k += 1) {
      const key = `${ring[k][0]},${ring[k][1]}`;
      if (seen.has(key) && k - seen.get(key) > 1) {
        const i = seen.get(key);
        return [...splitPinches(ring.slice(i, k)), ...splitPinches([...ring.slice(k), ...ring.slice(0, i)])];
      }
      seen.set(key, k);
    }
    return [ring];
  };
  const out = [];
  try {
    for (const polygon of multiPolygon) {
      const sign = Math.sign(signedRingArea(polygon[0]));
      const loops = polygon.flatMap((ring) => splitPinches(rounded(ring))).map(cleanRing).filter((ring) => ring.length >= 3 && area([[ring]]) > CLIP_PIECE_MIN_M2);
      const outers = loops.filter((ring) => Math.sign(signedRingArea(ring)) === sign);
      const holes = loops.filter((ring) => Math.sign(signedRingArea(ring)) !== sign);
      for (const outer of outers) {
        // A concave hole's centroid may fall outside even its enclosing wall.
        // Locate the ring itself, then reject touching rings below.
        const own = holes.filter((h) => pointInRing(h[0], outer) && outers.every((o) => o === outer || !pointInRing(h[0], o) || area([[o]]) > area([[outer]])));
        // A hole touching its outer ring, or another hole (within CLEAN_M /
        // 2), cannot be drawn (the game cuts a roof's holes in by slits):
        // refused, as a ring that is not simple is.
        const rings = [outer, ...own];
        for (let i = 1; i < rings.length; i += 1) for (let j = 0; j < rings.length; j += 1) {
          if (i !== j && rings[i].some((p) => ringDistance(p, rings[j]) < CLEAN_M / 2)) throw new Error("a hole touches another ring");
        }
        out.push(...canonicalMultiPolygon([[outer, ...own]], { label: "a footprint a rule made", validate: true }));
      }
    }
  } catch {
    return { polygons: [], ok: false };
  }
  return { polygons: out, ok: true };
}

/**
 * Rule a. buildings: [{ key, tags, footprint, host }] (the drawn buildings,
 * and the polygons tagged only building:part, `host: false`: never a
 * building of their own, so never a host). Returns Map key → { host (the
 * building it belongs to: never a part), share (of its area inside the
 * outline it lies in), area_m2 } for each part of another building. Larger candidates are tried first and a host
 * must itself stay a building, so of two identical polygons each tagged a
 * part one is kept.
 */
export function partsInside(buildings) {
  const parts = new Map();
  const box = new Map(buildings.map((b) => [b.key, bounds(b.footprint)]));
  const size = new Map(buildings.map((b) => [b.key, area(b.footprint)]));
  const candidates = buildings.filter((b) => tagged(b.tags["building:part"]))
    .sort((a, b) => size.get(b.key) - size.get(a.key) || compareSourceKeys(a.key, b.key));
  for (const part of candidates) {
    let best = null;
    for (const host of buildings) {
      if (host.host === false || host.key === part.key || parts.has(host.key) || !boundsOverlap(box.get(host.key), box.get(part.key))) continue;
      const share = area(intersect(part.footprint, host.footprint)) / size.get(part.key);
      if (share >= PART_INSIDE_SHARE && (!best || share > best.share || (share === best.share && compareSourceKeys(host.key, best.host) < 0))) best = { host: host.key, share };
    }
    if (best) parts.set(part.key, { host: best.host, share: Math.round(best.share * 10000) / 10000, area_m2: round3(size.get(part.key)) });
  }
  // A part's host is never a part: a part that lies in another part belongs
  // to the building that part belongs to (the chain ends at a building: a
  // host is no part when it is chosen).
  for (const p of parts.values()) while (parts.has(p.host)) p.host = parts.get(p.host).host;
  return parts;
}

/**
 * Rule b. buildings: [{ key, footprint }] (the drawn buildings, rule a's
 * parts left out). Returns { drawn: Map key → the multipolygon drawn for
 * each building a clip changed (empty: nothing left to draw), clips: [{
 * small, large, area_m2 (their overlap), small_m2, large_m2, at (plan, the
 * overlap's middle) }] sorted by area, largest first, left: Map key → {
 * area_m2, pieces, dropped_m2 } }.
 */
export function clipOverlaps(buildings) {
  const size = new Map(buildings.map((b) => [b.key, area(b.footprint)]));
  const box = new Map(buildings.map((b) => [b.key, bounds(b.footprint)]));
  // Larger first: by area, then key.
  const larger = (a, b) => size.get(a.key) > size.get(b.key) || (size.get(a.key) === size.get(b.key) && compareSourceKeys(a.key, b.key) < 0);
  // Buildings by 50 m cells, for the pairs to try.
  const cells = new Map();
  const cellKeys = (bx) => {
    const keys = [];
    for (let i = Math.floor(bx.min_x / 50); i <= Math.floor(bx.max_x / 50); i += 1) for (let j = Math.floor(bx.min_y / 50); j <= Math.floor(bx.max_y / 50); j += 1) keys.push(`${i},${j}`);
    return keys;
  };
  for (const b of buildings) for (const k of cellKeys(box.get(b.key))) {
    if (!cells.has(k)) cells.set(k, []);
    cells.get(k).push(b);
  }
  const clips = [];
  const by = new Map(); // small key → the larger outlines it overlaps
  const seen = new Set();
  for (const a of buildings) {
    for (const k of cellKeys(box.get(a.key))) for (const b of cells.get(k)) {
      if (a.key === b.key || !larger(b, a)) continue;
      const pair = `${a.key}|${b.key}`;
      if (seen.has(pair)) continue;
      seen.add(pair);
      if (!boundsOverlap(box.get(a.key), box.get(b.key))) continue;
      const overlap = intersect(a.footprint, b.footprint);
      const shared = area(overlap);
      if (!(shared > 0)) continue;
      clips.push({ small: a.key, large: b.key, area_m2: round3(shared), small_m2: round3(size.get(a.key)), large_m2: round3(size.get(b.key)), at: centroid(overlap).map(round3) });
      if (!by.has(a.key)) by.set(a.key, []);
      by.get(a.key).push(b);
    }
  }
  const drawn = new Map();
  const left = new Map();
  for (const a of buildings) {
    const over = by.get(a.key);
    if (!over) continue;
    let rest = a.footprint;
    for (const b of over) rest = combine(ClipType.Difference, rest, b.footprint);
    const pieces = rest.filter((polygon) => area([polygon]) > CLIP_PIECE_MIN_M2);
    const cleaned = cleanPolygons(pieces);
    // (A clip whose pieces will not clean into simple rings: the building drawn whole, said.)
    if (!cleaned.ok) {
      left.set(a.key, { area_m2: round3(area(a.footprint)), pieces: a.footprint.length, dropped_m2: 0, not_clipped: "what the clip leaves is not a simple polygon once rounded to the millimetre: drawn whole, the overlap left" });
      continue;
    }
    const kept = cleaned.polygons;
    drawn.set(a.key, kept);
    left.set(a.key, { area_m2: round3(area(kept)), pieces: kept.length, dropped_m2: round3(area(rest) - area(kept)) });
  }
  clips.sort((p, q) => q.area_m2 - p.area_m2 || compareSourceKeys(p.small, q.small) || compareSourceKeys(p.large, q.large));
  return { drawn, clips, left };
}

/**
 * Rule c. tags: a building's; given: its height from the ground as the
 * build takes it ({ height_m, height_rule }: buildingHeight, or the
 * survey's). Null without min_height or building:min_level above 0. Else {
 * base_m (over the outline's lowest ground), by ("min_height" or
 * "building:min_level"), provisional (building:min_level: 3 m a storey,
 * unmeasured), height_m (its top over that ground: the given height; for a
 * height from building:levels not over its base, the levels read as
 * standing on it; for the default guess, the guess stood on the base),
 * note (how the top was read, where not as given), drawable (false where
 * its top stands less than RAISED_MIN_THICKNESS_M over its base) }.
 */
export function raisedBase(tags, given) {
  const minHeight = parseMetres(tags.min_height);
  const minLevel = parseMetres(tags["building:min_level"]);
  let raised = null;
  if (minHeight > 0) raised = { base_m: minHeight, by: "min_height", provisional: false };
  else if (minLevel > 0) raised = { base_m: minLevel * METRES_PER_LEVEL, by: "building:min_level", provisional: true };
  if (!raised) return null;
  let [height, note] = [given.height_m, null];
  if (given.height_rule === "osm_levels" && height <= raised.base_m) {
    height = raised.base_m + height;
    note = `its building:levels (${round3(given.height_m / METRES_PER_LEVEL)}) are not more than the levels its base skips: read as the levels standing on its base`;
  } else if (given.height_rule === "default") {
    height = raised.base_m + DEFAULT_BUILDING_HEIGHT_M;
    note = `no height in the map: the default guess of ${DEFAULT_BUILDING_HEIGHT_M} m stood on its base`;
  }
  return { ...raised, base_m: round3(raised.base_m), height_m: round3(height), height_rule: given.height_rule, note, drawable: height - raised.base_m >= RAISED_MIN_THICKNESS_M };
}

/**
 * The base tags a building carries that the one parser (classify.mjs
 * parseMetres) cannot read: [{ tag, value }] (a min_height in feet, say);
 * the build lists each with its building and draws it as if the tag were
 * not there.
 */
export function unreadBaseTags(tags) {
  return ["min_height", "building:min_level"].filter((tag) => tags[tag] != null && parseMetres(tags[tag]) == null).map((tag) => ({ tag, value: tags[tag] }));
}

/** A raised building's entry, in words. */
export function raisedText(key, r, box) {
  const base = r.by === "min_height" ? `its min_height of ${r.base_m} m, used as given` : `its building:min_level × ${METRES_PER_LEVEL} m = ${r.base_m} m (PROVISIONAL: a storey's height nobody measured)`;
  if (!r.drawable) return `${key}: a raised base by ${base}; its top (${r.height_m} m over its ground, ${r.height_rule.replace("_", " ")}) is not ${RAISED_MIN_THICKNESS_M} m over it: not drawn`;
  return `${key}: drawn from a raised base by ${base}: its underside at ${round3(box.base_elevation_m)} m, its top at ${round3(box.base_elevation_m + box.height_m)} m${r.note ? ` (${r.note})` : ""}; open beneath${box.ground_over_base_m > 0 ? `; its outline's ground rises ${round3(box.ground_over_base_m)} m over its underside (a slope under it: the box reaches into the ground there)` : ""}`;
}
