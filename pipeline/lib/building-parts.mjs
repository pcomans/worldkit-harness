import { pierUnder } from "./pier-decks.mjs";
// A building drawn in parts (docs/SHAPES.md, Buildings: parts, overlaps and
// raised bases, rules a and e). A building is one object: its outline and
// the parts lying inside it (building-rules.mjs partsInside), solved whole
// and drawn by the one tile that owns the outline. Each member spans heights
// over the building's foot (its outline's lowest ground): the outline from
// its base to its top where no part covers it, each part from its min height
// to its height, a roof as a slab under its top. The building is cut at every
// member's base and top into height bands; each band is drawn as one box
// (one a polygon) over the union of the members spanning it, the lowest from
// the ground, the rest raised. So no two boxes of one building share a
// volume or a face facing the same way, and a part never hollows out the
// building it stands in.

import { ClipType, combine, intersect, shrunkBy } from "./booleans.mjs";
import { CLIP_PIECE_MIN_M2, PART_INSIDE_SHARE, buildingOnLand, cleanPolygons, raisedBase } from "./building-rules.mjs";
import { boxOnSlope, groundProfile } from "./buildings.mjs";
import { buildingHeight } from "./classify.mjs";
import { farBuilding } from "./far-levels.mjs";
import { slabsUnder } from "./passages.mjs";
import { MIN_EAVE_M, SKILLION_MIN_DEG } from "./roof-shapes.mjs";
import { area, bounds, boundsOverlap, centroid, pointInMultiPolygon } from "./geometry.mjs";
import { compareSourceKeys, round3 } from "./util.mjs";

// A roof (building=roof, building:part=roof): a roof on posts, no walls.
// Drawn as a slab this thick under its top, on its posts (roofPosts);
// PROVISIONAL: no roof's thickness is measured.
export const ROOF_SLAB_M = 0.3;

// Standalone open roof only. The same vertical displacement applies to
// both faces of the slab and the post tops, never to the post feet.
export function canopySlope({ measurement: m, digest, bands, foot, high, surface }) {
  // Limit plane error to half a decimetre (half a stored height step).
  if (m?.shape !== "skillion" || m.outline_digest !== digest || !Number.isFinite(m.rms_m?.plane) || m.rms_m.plane < 0 || m.rms_m.plane > 0.05) return null;
  if (!(m.pitch_deg >= SKILLION_MIN_DEG && m.pitch_deg < 90) || !Number.isFinite(m.downhill_bearing_deg)) return null;
  const [posts, slab] = bands;
  if (bands.length !== 2 || !posts.plan.length || posts.lo_m !== 0 || posts.hi_m !== slab.lo_m || slab.plan.length !== 1 || slab.plan[0].length !== 1 || Math.abs(slab.hi_m - slab.lo_m - ROOF_SLAB_M) > 1e-6) return null;
  const angle = m.downhill_bearing_deg * Math.PI / 180;
  const gradient = Math.tan(m.pitch_deg * Math.PI / 180);
  const east = gradient * Math.sin(angle), north = gradient * Math.cos(angle);
  const heights = slab.plan[0][0].map(([x, y]) => east * x + north * y);
  const start = Math.min(...heights);
  const rise_m = Math.max(...heights) - start;
  // Bound the graded ground using every vertex of every grid cell under
  // the slab. Also allow for band height quantization.
  const limit = foot + slab.lo_m - rise_m - MIN_EAVE_M - 0.051;
  if (!(rise_m > 0 && high <= limit)) return null;
  const { min_x, min_y, max_x, max_y } = bounds(slab.plan);
  const g = surface.gridM;
  for (let i = Math.floor(min_x / g); i <= Math.ceil(max_x / g); i++) {
    for (let j = Math.floor(min_y / g); j <= Math.ceil(max_y / g); j++) {
      const z = surface.vertexElevation(i, j);
      if (!Number.isFinite(z) || z > limit) return null;
    }
  }
  return { east, north, start, rise_m };
}

// A roof stands on a row of posts along its long axis, through its middle
// (docs/SHAPES.md, rule e: the evidence). The posts are INVENTED: no post
// is in the map. Square, this wide, at most this far apart; both
// PROVISIONAL (not measured).
export const ROOF_POST_M = 0.4;
export const ROOF_POST_SPACING_M = 8;

// A polygon's middle (its outer ring's centroid) and the direction of its
// long axis (the major axis of the ring's second moments of area).
function longAxis(ring) {
  let [a2, cx, cy, xx, yy, xy] = [0, 0, 0, 0, 0, 0];
  ring.forEach(([x0, y0], k) => {
    const [x1, y1] = ring[(k + 1) % ring.length];
    const c = x0 * y1 - x1 * y0;
    a2 += c;
    cx += (x0 + x1) * c;
    cy += (y0 + y1) * c;
    xx += (x0 * x0 + x0 * x1 + x1 * x1) * c;
    yy += (y0 * y0 + y0 * y1 + y1 * y1) * c;
    xy += (x0 * y1 + 2 * x0 * y0 + 2 * x1 * y1 + x1 * y0) * c;
  });
  const [mx, my] = [cx / (3 * a2), cy / (3 * a2)];
  const [sxx, syy, sxy] = [xx / (6 * a2) - mx * mx, yy / (6 * a2) - my * my, xy / (12 * a2) - mx * my];
  const angle = Math.atan2(2 * sxy, sxx - syy) / 2;
  return { middle: [mx, my], along: [Math.cos(angle), Math.sin(angle)] };
}

/**
 * A roof's posts (rule e): plan, the roof's slab as drawn (a multipolygon);
 * ways, the drawn ways' openings under it (passages.mjs openingPlan's
 * pieces inside it, a multipolygon; a roof is open beneath, the way runs
 * under its slab: no post stands in it); deck, the area of the pier the
 * roof stands on (null on land: its posts start at the pier's top, so none
 * stands past the pier's edge, over the water). Under each polygon of the
 * plan on the deck, less the ways, a row along its long axis through its middle: the
 * polygon's reach along that line cut into equal stretches of at most
 * ROOF_POST_SPACING_M, a square post ROOF_POST_M a side in the middle of
 * each, turned with the axis; a post not wholly under it is not drawn.
 * { posts: [polygon], bare: how many polygons of the plan have none (the
 * caller does not draw such a roof, said) }.
 */
export function roofPosts(plan, ways = [], deck = null) {
  const posts = [];
  let bare = 0;
  const half = ROOF_POST_M / 2;
  for (const whole of plan) {
    let under = 0;
    const standing = deck ? intersect([whole], deck) : [whole];
    for (const polygon of ways.length ? combine(ClipType.Difference, standing, ways) : standing) {
      const { middle: [mx, my], along: [ux, uy] } = longAxis(polygon[0]);
      const reach = polygon[0].map(([x, y]) => (x - mx) * ux + (y - my) * uy);
      const [from, to] = [Math.min(...reach), Math.max(...reach)];
      const count = Math.max(1, Math.ceil((to - from) / ROOF_POST_SPACING_M - 1e-9));
      for (let k = 0; k < count; k += 1) {
        const t = from + ((k + 0.5) * (to - from)) / count;
        const [px, py] = [mx + t * ux, my + t * uy];
        const post = [[[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, b]) => [px + half * (a * ux - b * uy), py + half * (a * uy + b * ux)])];
        if (area(intersect([post], [polygon])) < ROOF_POST_M ** 2 - 1e-6) continue;
        posts.push(post);
        under += 1;
      }
    }
    if (!under) bare += 1;
  }
  return { posts, bare };
}

// The tiles store a box's base in millimetres and its height in decimetres
// (tile-meshes.mjs rounds it so): a band's top is moved to a whole number of decimetres
// over the lowest box's base, so each band stands exactly on the one below.
const DM = 100;

/**
 * A roof's span over its foot: tags, its map tags; taken, its height as the
 * build takes it (buildingHeight, or for an outline the survey's by the
 * precedence; docs/HEIGHTS.md). { lo_m, hi_m, by, drawable, note }: a slab
 * ROOF_SLAB_M under its top; with no height but the default guess, not drawn
 * (a roof's height is never guessed), said.
 */
export function roofSpan(tags, taken = buildingHeight(tags)) {
  if (taken.height_rule === "default") return { lo_m: null, hi_m: null, by: "default", drawable: false, note: "a roof with no height in the map, and none measured that the build takes: not drawn (a roof's height is never guessed)" };
  return { lo_m: round3(taken.height_m - ROOF_SLAB_M), hi_m: round3(taken.height_m), by: taken.height_rule, drawable: true, note: null };
}

// A height's state, as the lists give it (the owner's three: measured,
// invented, unknown): "invented" where the build made the number up (the
// default guess, DEFAULT_BUILDING_HEIGHT_M, on an outline or inherited by
// its part), else "measured" (the map's tag or levels, or the survey's).
export const heightState = (by) => (by === "default" || by === "outline_guess" ? "invented" : "measured");

/**
 * A part's span over its building's foot: tags, its map tags; outlineTop_m,
 * its outline's top over the foot as the build takes it, outlineBy, how its
 * outline's height was read (classify.mjs buildingHeight's rule, or
 * "survey"). Its height, building:levels and min_height or
 * building:min_level are read as a building's are (classify.mjs
 * buildingHeight; building-rules.mjs raisedBase, rule c). With no height and
 * no levels it is drawn at its outline's top (`by` "outline"); where that
 * top is itself the default guess, the part inherits the guess (`by`
 * "outline_guess": invented, heightState), said. Parts take the map's
 * values: the survey's roofs are measured on outlines. { lo_m, hi_m, by,
 * note, drawable }.
 */
export function partSpan(tags, outlineTop_m, outlineBy) {
  let given = buildingHeight(tags);
  const notes = [];
  if (given.height_rule === "default") {
    const guess = outlineBy === "default";
    given = { height_m: outlineTop_m, height_rule: guess ? "outline_guess" : "outline" };
    notes.push(guess
      ? `no height of its own: drawn at its building's top (${round3(outlineTop_m)} m), itself the default guess (its building has no height in the map): INVENTED`
      : `no height of its own: drawn at its building's top (${round3(outlineTop_m)} m)`);
  }
  const raised = raisedBase(tags, given);
  if (raised?.provisional) notes.push(`its base by building:min_level × 3 m = ${raised.base_m} m (PROVISIONAL: a storey's height nobody measured)`);
  if (raised?.note) notes.push(raised.note);
  const [lo, hi] = raised ? [raised.base_m, raised.height_m] : [0, given.height_m];
  return { lo_m: round3(lo), hi_m: round3(hi), by: given.height_rule, note: notes.length ? notes.join("; ") : null, drawable: raised ? raised.drawable : hi > 0 };
}

// What is left of an outline where no part stands: a piece of it narrower
// than this everywhere (nothing left of it shrunk by half this) is where the
// map's parts and outline do not quite meet, no room of the building: not
// drawn, its area listed. PROVISIONAL: on a real test block the one such
// piece (1.5 m²) was under 0.1 m wide.
export const SLIVER_M = 0.5;

/**
 * An outline less its parts: drawn (the outline as drawn, rule b), parts
 * (their footprints). { polygons (cleaned for drawing; slivers left out),
 * slivers_m2, ok (false where it will not clean into simple polygons) }.
 */
export function outlineRest(drawn, parts) {
  if (!parts.length) return { polygons: drawn, slivers_m2: 0, ok: true };
  let covered = [];
  for (const p of parts) covered = combine(ClipType.Union, covered, p);
  const rest = cleanPolygons(combine(ClipType.Difference, drawn, covered));
  if (!rest.ok) return { polygons: [], slivers_m2: 0, ok: false };
  const kept = rest.polygons.filter((polygon) => area(shrunkBy([polygon], SLIVER_M / 2)) > 0);
  return { polygons: kept, slivers_m2: round3(area(rest.polygons) - area(kept)), ok: true };
}

// Two plans the same where they differ by less than this (the rounding of
// two outlines mapped on shared nodes).
export const samePlan = (a, b) => area(combine(ClipType.Xor, a, b)) < CLIP_PIECE_MIN_M2;

/**
 * The building's height bands. members: [{ key, plan (multipolygon, may be
 * empty), lo_m, hi_m }] (metres over the foot); drawn: the outline as drawn
 * (rule b), every band kept inside it. Returns [{ lo_m, hi_m, plan }] from
 * the lowest up, no two sharing a height: between each two consecutive
 * heights where a member starts or ends, the union of the members spanning
 * it, cleaned for drawing (building-rules.mjs cleanPolygons); a band with
 * nothing in it left out; two touching bands with one plan merged. Throws
 * (`notSimple`) where a band's plan will not clean into simple polygons.
 */
export function stackBands(members, drawn) {
  const live = members.filter((m) => m.plan.length && m.hi_m > m.lo_m);
  const heights = [...new Set(live.flatMap((m) => [m.lo_m, m.hi_m]))].sort((a, b) => a - b);
  const bands = [];
  for (let k = 0; k + 1 < heights.length; k += 1) {
    const [lo, hi] = [heights[k], heights[k + 1]];
    const spanning = live.filter((m) => m.lo_m <= lo && m.hi_m >= hi);
    if (!spanning.length) continue;
    let union = [];
    for (const m of spanning) union = combine(ClipType.Union, union, m.plan);
    const cleaned = cleanPolygons(intersect(union, drawn));
    if (!cleaned.ok) throw Object.assign(new Error(`its band from ${lo} to ${hi} m is not a simple polygon once rounded to the millimetre`), { notSimple: true });
    if (!cleaned.polygons.length) continue;
    const last = bands.at(-1);
    if (last && last.hi_m === lo && samePlan(last.plan, cleaned.polygons)) last.hi_m = hi;
    else bands.push({ lo_m: lo, hi_m: hi, plan: cleaned.polygons });
  }
  return bands;
}

/**
 * A banded building's boxes at a level: bands (stackBands), foot_m (its
 * outline's lowest ground), tolerance (the level's vertical tolerance).
 * Every box as the tiles store it (a millimetre base, a decimetre height):
 * the lowest band from `tolerance` under the foot where it starts on the
 * ground (so its walls reach the level's mesh), else from its own base;
 * every other base and top moved to a whole number of decimetres over that
 * lowest base, so each band's base is the top of the one below to the
 * millimetre. A band left under a decimetre by it is not drawn. One box a
 * polygon: [{ band (its index), footprint ([polygon]), base_elevation_m,
 * height_m }].
 */
export function bandBoxes(bands, foot_m, tolerance) {
  if (!bands.length) return [];
  const mm = (v) => Math.round(v * 1000);
  const bottom = bands[0].lo_m === 0 ? mm(foot_m - tolerance) : mm(foot_m + bands[0].lo_m);
  const grid = (z) => bottom + DM * Math.round((mm(foot_m + z) - bottom) / DM);
  const out = [];
  bands.forEach((band, k) => {
    // Keep the original height grid. Extend only the grounded walls,
    // in whole tile height steps, to reach any lower exposed returns.
    const extra = k === 0 && band.lo_m === 0 && band.ground_m != null
      ? Math.max(0, Math.ceil((bottom - mm(band.ground_m - tolerance)) / DM)) * DM : 0;
    const base = k === 0 ? bottom - extra : grid(band.lo_m);
    const top = grid(band.hi_m);
    if (top - base < DM) return;
    for (const polygon of band.plan) out.push({ band: k, footprint: [polygon], base_elevation_m: base / 1000, height_m: (top - base) / 1000 });
  });
  return out;
}

/** Open beneath: a roof on posts, or a mass on a raised base. Its ground stays in sight. */
export const openBeneath = (tags) => roofTagged(tags) || raisedBase(tags, { height_m: 0, height_rule: "osm_height" }) != null;
export const roofTagged = (tags) => tags.building === "roof" || tags["building:part"] === "roof";
const worldAt = (p) => [round3(p[0]), round3(-p[1])];
// A point inside a multipolygon (its centroid, where that lies inside),
// else null: where the game's tests stand to look at it.
const insidePoint = (shape) => {
  const c = centroid(shape);
  return pointInMultiPolygon(c, shape) ? worldAt(c) : null;
};

// A roof's span with its posts (roofPosts): where a polygon of its slab has
// no post wholly under it, the roof is not drawn, said. [posts or null, span].
const roofStands = (posts, span) => (posts.bare
  ? [null, { ...span, drawable: false, note: `${posts.bare} polygon${posts.bare === 1 ? "" : "s"} of its slab with no post wholly under ${posts.bare === 1 ? "it" : "them"} (a row along its long axis through its middle runs outside it, or a drawn way under it, or the edge of the pier it stands on, leaves no room): not drawn` }]
  : [posts, span]);
// A drawn roof's posts as its entry lists them: invented (no post is in the map).
const postsListed = (posts) => ({ posts: { count: posts.posts.length, side_m: ROOF_POST_M, spacing_m: ROOF_POST_SPACING_M, state: "invented" } });
const postsText = (posts) => `on ${posts.posts.length} post${posts.posts.length === 1 ? "" : "s"} of ${ROOF_POST_M} m along its long axis, at most ${ROOF_POST_SPACING_M} m apart, from its ground to the slab (INVENTED: no post is in the map; size and spacing PROVISIONAL)`;

/**
 * Rule e: every building with parts (rule a) and every roof, solved whole.
 * buildings: the drawn outlines ([{ feature, footprint, drawn }]); partsOf:
 * rule a's Map part key → { host }; partShapes: Map key → { feature,
 * footprint } of every part; boxOf, footOf, highOf, takenOf, raisedOf: per
 * outline key, its box as the build takes it, its foot and highest ground
 * (its outline's lowest and highest), its height as taken (the map's or the
 * survey's) and its raised base (rule c); surfaceOf(key): the terrain (a part's own
 * highest ground); clip: the place's land (rule 0: a part of no building is
 * listed where a building there would be the place's). Every part of a
 * building and every polygon tagged only building:part on the land is
 * listed, drawn or not, with why: none is left out unsaid; drawnBy (Map
 * key -> what draws it instead, as its building file) names what draws a
 * building left out of `buildings` in its parts' entries; ribbonsUnder (a
 * plan -> the drawn ribbons of the ways on the ground there, a
 * multipolygon) where no roof's post stands; outlines: every building drawn,
 * by its parts or otherwise. Returns {
 * bandsOf (Map key → { foot_m, bands }), listed ({ parts, roofs,
 * lone_parts, refused, counts }), lines (for the console) }.
 */
export function buildingsInParts({ decks = [], buildings, partsOf, partShapes, boxOf, footOf, highOf, takenOf, raisedOf, surfaceOf, clip, drawnBy = new Map(), ribbonsUnder = () => [], outlines = buildings }) {
  const hostParts = new Map();
  for (const [key, p] of partsOf) {
    if (!hostParts.has(p.host)) hostParts.set(p.host, []);
    hostParts.get(p.host).push(key);
  }
  const bandsOf = new Map();
  const listed = { parts: [], roofs: [], lone_parts: [], refused: [] };
  const drawnKeys = new Set(buildings.map((b) => b.feature.source_key));
  // A roof whose slab's underside lies at or under the highest ground of its
  // outline is buried, at least in part: not drawn, said.
  const roofOnGround = (span, foot, high) => {
    if (!span.drawable || foot + span.lo_m > high) return span;
    return { ...span, drawable: false, note: `its slab's underside (${round3(foot + span.lo_m)} m: its top ${span.hi_m} m over its ground, less ${ROOF_SLAB_M} m) lies at or under the highest ground of its outline (${round3(high)} m): buried, not drawn` };
  };
  // Clipping can leave no slab at all, e.g. where parts fill an
  // outline. There is then no plan to survey for roads or support posts.
  const supportedRoof = (plan, span, deck) => {
    if (!plan.length) return [null, { ...span, drawable: false, note: "no slab remains inside the outline after fitting the parts" }];
    return roofStands(roofPosts(plan, ribbonsUnder(plan), deck), span);
  };
  for (const b of buildings) {
    const key = b.feature.source_key;
    const partKeys = (hostParts.get(key) ?? []).sort(compareSourceKeys);
    const roof = roofTagged(b.feature.tags);
    if (!partKeys.length && !roof) continue;
    const box = boxOf.get(key);
    const foot = footOf.get(key);
    const deck = pierUnder(b.footprint, decks)?.area ?? null;
    let outline = roof ? roofOnGround(roofSpan(b.feature.tags, takenOf.get(key)), foot, highOf.get(key))
      : { lo_m: round3(box.base_elevation_m - foot), hi_m: round3(box.base_elevation_m + box.height_m - foot), by: takenOf.get(key).height_rule, drawable: raisedOf.get(key)?.drawable !== false, note: null };
    const parts = partKeys.map((pk) => {
      const { feature, footprint } = partShapes.get(pk);
      const ownHeight = buildingHeight(feature.tags).height_rule !== "default";
      const isRoof = roofTagged(feature.tags);
      const high = pierUnder(footprint, decks)?.top ?? groundProfile(footprint, surfaceOf(key)).max_elevation_m;
      let span = isRoof ? roofOnGround(roofSpan(feature.tags), foot, high)
        : !ownHeight && outline.hi_m == null ? { lo_m: null, hi_m: null, by: "default", drawable: false, note: "no height of its own, and its building has none: not drawn" }
          : partSpan(feature.tags, outline.hi_m, outline.by);
      // A roof part stands on its posts, under it as drawn (inside its outline).
      let posts = null;
      if (isRoof && span.drawable) [posts, span] = supportedRoof(intersect(footprint, b.drawn), span, deck);
      // The never-buried net (buildings.mjs boxOnSlope), as for a box: over the building's foot, up to the part's own highest ground.
      let lift = null;
      if (span.drawable && span.lo_m === 0 && !isRoof) {
        const net = boxOnSlope({ base_elevation_m: foot, max_elevation_m: high }, { height_m: span.hi_m, height_rule: span.by, seen_top_m: takenOf.get(key).seen_top_m });
        if (net.lift) [lift, span] = [net.lift, { ...span, hi_m: round3(net.height_m) }];
      }
      // A part reaching past its outline (inside by PART_INSIDE_SHARE): drawn inside it only, the rest said.
      const outside = round3(area(footprint) - area(intersect(footprint, b.footprint)));
      return { key: pk, footprint, span, lift, roof: isRoof, posts, outside_m2: outside > CLIP_PIECE_MIN_M2 ? outside : 0 };
    });
    const drawnParts = parts.filter((p) => p.span.drawable);
    const rest = outlineRest(b.drawn, drawnParts.map((p) => p.footprint));
    const at = insidePoint(b.footprint);
    const refuse = (why) => listed.refused.push({ key, at, why, parts: partKeys, text: `${key}: ${why}: drawn as its outline's one box, its parts (${partKeys.join(", ") || "none"}) not drawn` });
    if (!rest.ok) {
      refuse("its outline less its parts is not a simple polygon once rounded to the millimetre");
      continue;
    }
    // A roof stands on its posts, under its slab as drawn.
    let outlinePosts = null;
    if (roof && outline.drawable) [outlinePosts, outline] = supportedRoof(rest.polygons, outline, deck);
    const postsOf = (posts, span) => (posts ? [{ key: `${key} posts`, plan: posts.posts, lo_m: 0, hi_m: span.lo_m }] : []);
    const members = [{ key, plan: outline.drawable ? rest.polygons : [], lo_m: outline.lo_m, hi_m: outline.hi_m }, ...postsOf(outlinePosts, outline),
      ...drawnParts.flatMap((p) => [{ key: p.key, plan: p.footprint, lo_m: p.span.lo_m, hi_m: p.span.hi_m }, ...postsOf(p.posts, p.span)])];
    let bands;
    try {
      bands = stackBands(members, b.drawn);
    } catch (error) {
      if (!error.notSimple) throw error;
      refuse(error.message);
      continue;
    }
    // Cutting the lowest band to the drawn parts can expose edges
    // inside the mapped outline, below every point of its perimeter.
    // The outline remains the datum for all mapped heights.
    if (bands[0]?.lo_m === 0 && !pierUnder(b.footprint, decks)) {
      const ground = groundProfile(bands[0].plan, surfaceOf(key)).base_elevation_m;
      if (ground < foot) bands[0].ground_m = ground;
    }
    bandsOf.set(key, { foot_m: foot, bands });
    const abs = (z) => (z == null ? null : round3(foot + z));
    const spanText = (s) => (s.drawable ? `${s.lo_m}–${s.hi_m} m (${s.by})` : "not drawn");
    if (roof) listed.roofs.push({ key, at, underside_m: abs(outline.lo_m), top_m: abs(outline.hi_m), by: outline.by, height_state: heightState(outline.by), drawn: outline.drawable && rest.polygons.length > 0, ...(outline.note ? { note: outline.note } : {}),
      ...(outline.drawable ? postsListed(outlinePosts) : {}),
      text: `${key}: a roof (building=roof): ${outline.drawable ? `a slab of ${ROOF_SLAB_M} m (PROVISIONAL) under its top at ${outline.hi_m} m over its ground (${outline.by}), ${postsText(outlinePosts)}` : outline.note}` });
    for (const p of parts.filter((x) => x.roof)) listed.roofs.push({ key: p.key, host: key, at: insidePoint(p.footprint), underside_m: abs(p.span.lo_m), top_m: abs(p.span.hi_m), by: p.span.by, height_state: heightState(p.span.by), drawn: p.span.drawable, ...(p.span.note ? { note: p.span.note } : {}),
      ...(p.span.drawable ? postsListed(p.posts) : {}),
      text: `${p.key}: a roof part of ${key} (building:part=roof): ${p.span.drawable ? `a slab of ${ROOF_SLAB_M} m (PROVISIONAL) under its top at ${p.span.hi_m} m over its building's foot, ${postsText(p.posts)}` : p.span.note}` });
    if (!partKeys.length) continue;
    const restM2 = round3(area(rest.polygons));
    const outsideText = (p) => (p.outside_m2 ? ` (${p.outside_m2} m² of it outside its outline, not drawn)` : "");
    listed.parts.push({
      key, at, foot_m: round3(foot),
      outline: { lo_m: outline.lo_m, hi_m: outline.hi_m, by: outline.by, height_state: heightState(outline.by), drawn_m2: outline.drawable ? restM2 : 0, ...(rest.slivers_m2 ? { slivers_m2: rest.slivers_m2 } : {}),
        ...(outline.drawable && restM2 > 0 ? { at: insidePoint(rest.polygons), top_m: abs(outline.hi_m) } : {}) },
      parts: parts.map((p) => ({ key: p.key, at: insidePoint(p.footprint), area_m2: round3(area(p.footprint)), lo_m: p.span.lo_m, hi_m: p.span.hi_m, base_m: abs(p.span.lo_m), top_m: abs(p.span.hi_m), by: p.span.by, height_state: heightState(p.span.by), roof: p.roof, drawn: p.span.drawable,
        ...(p.outside_m2 ? { outside_m2: p.outside_m2 } : {}), ...(p.span.note ? { note: p.span.note } : {}), ...(p.lift ? { lift: p.lift } : {}) })),
      bands: bands.map((x) => ({ lo_m: x.lo_m, hi_m: x.hi_m, area_m2: round3(area(x.plan)), polygons: x.plan.length })),
      text: `${key}: drawn in ${bands.length} band${bands.length === 1 ? "" : "s"} from its ${parts.length} part${parts.length === 1 ? "" : "s"}: its outline ${spanText(outline)} where no part stands (${restM2} m²${rest.slivers_m2 ? `; ${rest.slivers_m2} m² of it in pieces under ${SLIVER_M} m wide, where its parts and it do not quite meet, not drawn` : ""}); ${parts.map((p) => `${p.key} ${spanText(p.span)}${outsideText(p)}${p.span.note ? ` (${p.span.note})` : ""}${p.lift?.lift_m ? ` (lifted ${p.lift.lift_m} m: never buried)` : ""}`).join("; ")}`,
    });
  }
  // A part whose building this build does not draw (a piece replaces it, its ground is water): listed with it.
  for (const [key, p] of [...partsOf].sort(([a], [b]) => compareSourceKeys(a, b))) {
    if (drawnKeys.has(p.host) || !buildingOnLand(partShapes.get(key).footprint, clip)) continue;
    const by = drawnBy.get(p.host);
    listed.lone_parts.push({ key, host: p.host, at: insidePoint(partShapes.get(key).footprint), area_m2: round3(area(partShapes.get(key).footprint)), ...(by ? { drawn_by: by } : {}),
      text: by ? `${key}: a part of ${p.host}, which ${by} draws whole in its place: not drawn` : `${key}: a part of ${p.host}, which this build does not draw (a piece replaces it, or its ground is water, or it is not the place's): not drawn` });
  }
  // A polygon tagged only building:part in no outline by PART_INSIDE_SHARE: no building of its own, not drawn, listed with how far it lies in the outline it overlaps most.
  for (const [key, { feature, footprint }] of [...partShapes].sort(([a], [b]) => compareSourceKeys(a, b))) {
    if (partsOf.has(key) || (feature.tags.building != null && feature.tags.building !== "no") || !buildingOnLand(footprint, clip)) continue;
    const box = bounds(footprint);
    let best = null;
    for (const o of outlines) {
      if (!boundsOverlap(bounds(o.footprint), box)) continue;
      const share = area(intersect(footprint, o.footprint)) / area(footprint);
      if (share > 0 && (!best || share > best.share)) best = { key: o.feature.source_key, share };
    }
    const where = best ? `lies ${Math.round((1 - best.share) * 1000) / 10} % outside the outline of ${best.key} (a part lies inside by ${PART_INSIDE_SHARE * 100} %)` : "lies in no drawn outline";
    listed.lone_parts.push({ key, at: insidePoint(footprint), area_m2: round3(area(footprint)), ...(best ? { overlaps: best.key, share_inside: Math.round(best.share * 10000) / 10000 } : {}), text: `${key}: tagged building:part (and not building) and ${where}: a part of no building, not drawn` });
  }
  const all = listed.parts.flatMap((p) => p.parts);
  listed.counts = {
    buildings_in_parts: listed.parts.length, parts: all.length, parts_drawn: all.filter((p) => p.drawn).length, parts_no_height: all.filter((p) => p.by === "outline" || p.by === "outline_guess").length,
    parts_invented: all.filter((p) => p.height_state === "invented").length, parts_left_out: all.filter((p) => !p.drawn).length, parts_outside: all.filter((p) => p.outside_m2).length,
    parts_lifted: all.filter((p) => p.lift).length, bands: listed.parts.reduce((n, p) => n + p.bands.length, 0),
    roofs: listed.roofs.length, roofs_not_drawn: listed.roofs.filter((r) => !r.drawn).length, roof_posts: listed.roofs.reduce((n, r) => n + (r.posts?.count ?? 0), 0), lone_parts: listed.lone_parts.length, refused: listed.refused.length,
  };
  const c = listed.counts;
  const lines = [`buildings in parts and roofs (todo.json buildings parts, roofs, lone_parts): ${c.buildings_in_parts} buildings drawn from their parts in ${c.bands} height bands; ${c.parts} parts, ${c.parts_drawn} drawn (${c.parts_no_height} with no height of their own, drawn at their building's top, ${c.parts_invented} of them at the default guess: INVENTED; ${c.parts_outside} reaching past their outline, drawn inside it; ${c.parts_lifted} lifted so none is buried), ${c.parts_left_out} left out (each with why); ${c.roofs} roofs (${c.roofs_not_drawn} not drawn: no height, buried, no slab left, or no post fits under them; ${c.roof_posts} posts under those drawn: INVENTED); ${c.lone_parts} parts of no building drawn here, not drawn; ${c.refused} buildings drawn as one box, their parts not (refused)`,
    ...[...listed.parts, ...listed.roofs, ...listed.lone_parts, ...listed.refused].map((e) => `  ${e.text}`)];
  return { bandsOf, listed, lines };
}

/**
 * The polygons a building is drawn as, each a box of its own: every band's
 * (rule e), or its outline's as drawn.
 */
export function polysOf({ drawn }, banded = null) {
  return (banded ? banded.bands.flatMap((b) => b.plan) : drawn).map((polygon) => [polygon]);
}

/**
 * A banded record's boxes at levels 0 and 1 (build-slice.mjs nearBoxes):
 * its bands (bandBoxes); with openings (passages.mjs, rule d, cut in its
 * lowest band), that band's boxes are its plan less its openings and the
 * slabs over them, each slab's base moved up to a whole number of the
 * tiles' decimetres under the band's stored top, as for a building. Each
 * box keeps its band (the openings' boxes band 0) for paintBoxes.
 */
export function bandedNearBoxes(record, tolerance) {
  const boxes = bandBoxes(record.bands, record.base_elevation_m, tolerance);
  const first = boxes.find((b) => b.band === 0);
  if (!record.near || !first) return boxes;
  const top = Math.round(first.base_elevation_m * 1000) + Math.round(first.height_m * 10) * 100;
  return [...record.near.rest.map((footprint) => ({ band: 0, footprint, base_elevation_m: first.base_elevation_m, height_m: first.height_m })), ...slabsUnder(record.near.slabs, top).map((b) => ({ band: 0, ...b })),
    ...boxes.filter((b) => b.band !== 0)];
}

/**
 * A banded record's shells at a far level (2 to 4): the building drawn or
 * dropped whole, by its outline's area as drawn against the level's
 * min_building_m2 (so no band of a building drawn there drops out: a tower
 * never pops in over its podium); each band's polygon simplified by the
 * level's building tolerance as a building's footprint is (far-levels.mjs
 * farBuilding: kept as it was where it would cross itself or reach into
 * another building; `others`, the footprints near it, its own bands left
 * out), its base and top as bandBoxes stacks them at the level's tolerance.
 * Openings are not cut there (closed, as every building's far shell).
 */
export function bandedShells(record, level, others) {
  if (area(record.footprint) < level.min_building_m2) return [];
  // Keep the high corner and the contacts of each post on the same plane.
  if (record.canopy) return bandBoxes(record.bands, record.base_elevation_m, level.vertical_tolerance_m);
  const own = others.filter((o) => o.key !== record.source_key);
  return bandBoxes(record.bands, record.base_elevation_m, level.vertical_tolerance_m).map((box) => {
    const shell = farBuilding({ footprint: box.footprint, base_elevation_m: box.base_elevation_m, height_m: box.height_m, raised: true }, { ...level, min_building_m2: 0 }, own);
    return { ...box, footprint: shell.footprint };
  });
}

/**
 * A record's boxes as a tile draws them (build-slice.mjs nearBoxes and
 * shellsAt, every level): each box less its band, in the record's own
 * surface where it has one (record.surfaces: a decorated building's far
 * form, docs/LOOKS.md, From afar: one { colour [r, g, b], roughness,
 * metallic } per band of a banded record, one for an unbanded record's
 * every box), else as it was (the building material). The one place a box
 * takes its colour: a banded record's box comes with the band it was cut
 * from (bandBoxes, bandedNearBoxes, bandedShells keep it), and one without
 * it, or with a band the record does not have, is refused, so no step
 * between the bands and the tile can drop a colour unseen.
 */
export function paintBoxes(record, boxes) {
  const key = record.source_key;
  const surfaces = record.surfaces ?? null;
  if (surfaces && surfaces.length !== (record.bands ? record.bands.length : 1)) {
    throw new Error(`${key}: ${surfaces.length} surface${surfaces.length === 1 ? "" : "s"} for ${record.bands ? `${record.bands.length} bands` : "a building not in bands (one)"}`);
  }
  return boxes.map(({ band, ...box }) => {
    if (record.bands) {
      if (band === undefined) throw new Error(`${key}: a box without its band (base ${box.base_elevation_m} m): its colour would be lost`);
      if (!record.bands[band]) throw new Error(`${key}: a box of band ${band}, which it does not have (${record.bands.length} bands)`);
    } else if (band !== undefined) {
      throw new Error(`${key}: a box of band ${band}, but it is not in bands`);
    }
    if (record.canopy) box.canopy = { ...record.canopy, slab: band === 1 };
    return surfaces ? { ...box, ...surfaces[record.bands ? band : 0] } : box;
  });
}
