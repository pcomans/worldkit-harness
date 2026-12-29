// Building records: footprint, base and height, and the ground profile the
// bake input keeps for families.
//
// Ground profile rule (CHUNK_FORMAT.md, "Ground profiles"): every footprint
// edge is sampled at its two end vertices and at every point where it crosses
// an edge of the terrain triangulation. Between consecutive samples the
// terrain under the edge is a single plane, so linear interpolation of the
// profile is the terrain itself. Families read these numbers and never sample
// terrain on their own.

import { METRES_PER_LEVEL, buildingHeight } from "./classify.mjs";
import { round3 } from "./util.mjs";

// footprint: canonical, millimetre-rounded plan multipolygon.
export function groundProfile(footprint, surface) {
  let base = Infinity;
  let max = -Infinity;
  const polygons = footprint.map((polygon) => polygon.map((ring) => {
    const edges = ring.map((a, index) => surface.profileAlong(a, ring[(index + 1) % ring.length]));
    for (const edge of edges) {
      for (const [, y] of edge) {
        base = Math.min(base, y);
        max = Math.max(max, y);
      }
    }
    return { vertex_elevations_m: edges.map((edge) => edge[0][1]), edges };
  }));
  return { base_elevation_m: base, max_elevation_m: max, polygons };
}

/** The ground a building stands on: the survey's exact profile, or the
 * finished ground where grading moved it along the segment. */
export const finishedGround = (survey, heightAt) => ({
  profileAlong(a, b) {
    const n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 0.25));
    const drawn = Array.from({ length: n + 1 }, (_, i) => {
      const [x, y] = [a[0] + ((b[0] - a[0]) * i) / n, a[1] + ((b[1] - a[1]) * i) / n];
      return [x, heightAt(x, y), -y];
    });
    return drawn.every(([x, h, z]) => h == null || Math.abs(h - survey.elevationAt(x, -z)) < 0.001) ? survey.profileAlong(a, b) : drawn;
  },
});

// --- The box on its ground: a building is never buried ----------------------
//
// A building is drawn as a flat-roofed box. Its foot is the lowest ground
// point of its outline, so its walls reach the ground all round. Its roof is
// that foot plus the height the map gives (OSM `height`, else
// `building:levels` × 3 m, else a default guess), measured as OSM measures
// it, from the lowest ground. On a slope the uphill ground can then reach up
// the box, or past its roof. The safety net: where the wall left standing on
// the uphill side (the roof minus the highest ground point of the outline)
// would be shorter than UPHILL_WALL_SHARE of the given height, the roof is
// lifted to that highest ground point plus that share of the height, but no
// higher than the survey's laser saw the building's top, where it saw the
// given roof or more: then the short uphill wall is real. The outline, the foot and the ground are never changed, and the map is not
// overridden in silence: every lift is recorded (liftRecord) and the build
// lists it (docs/WORLD.md, The generated lists).
//
// A single inferred commercial storey has just 3 m in all. Half a storey
// would put the lintel under head height on the high street. Leave room
// for a door and a header where there is no observed roof. This is about
// the shell, so a vacant shop has exactly the same mass as an occupied one.
const COMMERCIAL_WALL_M = 2.8;

// The least share of its given height a building's uphill wall keeps. A
// chosen value, not a measured one: tested on one place (the first test
// place), where it lifted 22 of its 301 buildings and left the rest as the
// map gives them.
export const UPHILL_WALL_SHARE = 0.5;
// A lifted building whose highest outline ground comes within this of the
// roof its given height makes (or passes it) is listed as "height and
// ground disagree": the given height cannot stand on that ground.
export const GROUND_REACHES_ROOF_M = 0.5;
// The laser saw the given roof where its top is no more than this under it.
const SEEN_ROOF_M = 1;

// The tiles store a building's height in decimetres (tile-meshes.mjs): a
// smaller lift may not show in the drawn box, and its sentence says so.
export const TILE_HEIGHT_STEP_M = 0.1;

// What each height rule is, in the lists' words.
// "survey": a measured roof the build took instead of the map's height
// (roof-heights.mjs chooseHeight; docs/HEIGHTS.md).
export const HEIGHT_SOURCES = Object.freeze({ osm_height: "the map's height tag", osm_levels: "the map's building:levels tag", default: "the default guess (no height in the map)", survey: "the survey's measured roof" });

/**
 * The box a building is drawn as: profile (groundProfile: its lowest and
 * highest outline ground), given ({ height_m, height_rule }: buildingHeight;
 * seen_top_m: the building's top as the laser saw it, where it did:
 * roof-heights.mjs chooseHeight).
 * Returns { base_elevation_m (the lowest outline ground), height_m (the
 * box's, roof − foot), lift (null, or the numbers of the lift: liftRecord's
 * fields without the building's key) }. A box the net does not lift has the
 * given height exactly, as before the net.
 */
export function boxOnSlope(profile, given, tags = {}) {
  const low = profile.base_elevation_m;
  const high = profile.max_elevation_m;
  const height = given.height_m;
  const givenRoof = low + height;
  const commercial = given.height_rule === "osm_levels" && height === METRES_PER_LEVEL && given.seen_top_m == null &&
    (tags.building === "retail" || tags.building === "commercial");
  const least = commercial ? COMMERCIAL_WALL_M : UPHILL_WALL_SHARE * height;
  if (givenRoof >= high + least) return { base_elevation_m: low, height_m: height, lift: null };
  const seen = given.seen_top_m ?? null;
  const held = seen == null || seen < givenRoof - SEEN_ROOF_M ? Infinity : Math.max(givenRoof, seen, high + GROUND_REACHES_ROOF_M);
  const roof = Math.min(high + least, held);
  // The map's own height (a tag or levels), not a guess or a measurement.
  const tagged = given.height_rule === "osm_height" || given.height_rule === "osm_levels";
  const disagree = high >= givenRoof - GROUND_REACHES_ROOF_M;
  return {
    base_elevation_m: low,
    height_m: roof - low,
    lift: {
      class: disagree ? "height_and_ground_disagree" : "lifted",
      height_m: height, height_rule: given.height_rule, tagged,
      ...(commercial ? { commercial_wall_m: least } : {}),
      lowest_ground_m: round3(low), highest_ground_m: round3(high), rise_m: round3(high - low),
      // The uphill wall the given height leaves: negative where the ground
      // passes the roof.
      given_uphill_wall_m: round3(givenRoof - high),
      given_roof_m: round3(givenRoof), roof_m: round3(roof), lift_m: round3(roof - givenRoof), ...(held < high + least ? { seen_top_m: round3(seen) } : {}),
    },
  };
}

/**
 * A lift in plain words: what the map gives, what the ground does, what the
 * build drew. key: the building's map key; lift: boxOnSlope's lift.
 */
export function liftText(key, lift) {
  const source = lift.height_rule === "osm_levels" ? `${HEIGHT_SOURCES.osm_levels} (${round3(lift.height_m / METRES_PER_LEVEL)} levels at ${METRES_PER_LEVEL} m)` : HEIGHT_SOURCES[lift.height_rule];
  const ground = `the ground along its outline rises ${lift.rise_m} m (from ${lift.lowest_ground_m} to ${lift.highest_ground_m} m)`;
  const small = lift.lift_m < TILE_HEIGHT_STEP_M / 2 ? ` (a lift below the tiles' resolution of ${TILE_HEIGHT_STEP_M} m: the drawn box may not show it)` : "";
  const minimum = lift.commercial_wall_m == null ? `${UPHILL_WALL_SHARE * 100} % of its height` : `${lift.commercial_wall_m} m for a single inferred commercial storey`;
  const drawn = `the build draws its roof at ${lift.roof_m} m (${lift.seen_top_m == null ? `the highest outline ground + ${minimum}` : `held down where the survey's laser saw its top, ${lift.seen_top_m} m: no higher than that, its given roof or ${GROUND_REACHES_ROOF_M} m over the highest outline ground`}), ${lift.lift_m} m over the ${lift.given_roof_m} m the given height makes from its lowest ground${small}; its outline, foot and ground are as they were, and the map is not changed`;
  if (lift.class === "height_and_ground_disagree") {
    const reach = lift.given_uphill_wall_m <= 0 ? `${round3(-lift.given_uphill_wall_m)} m over` : `to within ${lift.given_uphill_wall_m} m of`;
    const whose = lift.tagged ? "a conflict in the map's data: the height it gives cannot stand on this ground"
      : lift.height_rule === "survey" ? "the survey's measured roof stands at or near the highest ground of its outline (a building set into its slope, or the outline or its ground off); not a conflict in the map, whose height the build did not use"
        : "the default guess is too low for this ground; not a conflict in the map, which gives no height";
    return `${key}: height and ground disagree: ${source} gives ${lift.height_m} m and ${ground}, ${reach} the roof that height makes (${lift.given_roof_m} m): ${whose}; ${drawn}`;
  }
  return `${key}: lifted: ${source} gives ${lift.height_m} m and ${ground}, which would leave its uphill wall ${lift.given_uphill_wall_m} m, under ${minimum}; that roof was still above the ground; ${drawn}`;
}

// A lifted building's entry in the build's list (todo.json
// buildings_lifted, and each cell's open.json in a world tree): its key,
// where it is (world x, z of its outline's middle, its latitude and longitude), the
// lift's numbers and the sentence.
export const liftRecord = (key, lift, place) => ({ source_key: key, ...place, ...lift, text: liftText(key, lift) });
