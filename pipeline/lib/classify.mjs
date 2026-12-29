// Turns OSM tags into what the pipeline emits. Unknown tags emit nothing.

import { objectKind } from "./object-kinds.mjs";
import { compareSourceKeys } from "./util.mjs";

// Highway values drawn as road ribbons. A vehicle road's value is the
// width of one of its lanes (m), from which roadWidth reads the road's
// width by the lane rule; a path's is its width (m). Each is used when the
// way has no usable `width` tag. Two of the vehicle values are
// PROVISIONAL classes, inferred, not read from a source:
// - `busway`, a roadway for buses only (OSM wiki Tag:highway=busway, which
//   gives no width): a lane of an ordinary road;
// - `road`, "a road of unknown type" (OSM wiki Key:highway, a placeholder
//   until someone classifies it): the map says a road is there, so it is
//   drawn as the least important road, with an ordinary road's lanes.
// The lane widths and the edges (EDGE_M) are the road-widths trial's
// (world-harness-data/world-test-plan/trial-road-widths, NOTES.md §5:
// round numbers between the constants tuned on each half of 18 stretches
// measured on an aerial photo): 3.0 m a lane, 3.6 m on a motorway and its
// link, 2.5 m on a track.
export const ROAD_CLASSES = Object.freeze({
  vehicle: Object.freeze({
    motorway: 3.6, trunk: 3, primary: 3, secondary: 3, tertiary: 3,
    motorway_link: 3.6, trunk_link: 3, primary_link: 3, secondary_link: 3, tertiary_link: 3,
    busway: 3, unclassified: 3, residential: 3, road: 3, living_street: 3, service: 3, track: 2.5,
  }),
  pedestrian: Object.freeze({
    pedestrian: 4, platform: 3, footway: 2, path: 2, cycleway: 2, bridleway: 2,
  }),
});
// The lane rule's other parts (the trial's, as the lane widths; the parking
// and bike lane widths set from street design practice, not tuned): the
// road's two edges together (gutters or edge strips), one parking lane by
// its orientation, a car half on the kerb, and a painted bike lane (on the
// carriageway: OSM wiki Key:width counts cycle lanes in a road's width).
export const EDGE_M = 2;
export const PARKING_M = Object.freeze({ parallel: 2.2, diagonal: 4.5, perpendicular: 5 });
export const HALF_ON_KERB_M = 1;
export const BIKE_LANE_M = 1.5;
// An untagged one-way road's lanes by class, else one: the length-weighted
// median lane count of the tagged one-way ways of that class in the three
// measured places (downtown, Treasure Island, Yerba Buena Island; 2026-12-10,
// world-harness-data scratch/road-widths-lanes/scripts/oneway-lanes.py):
// primary 2 (73 % of 4.5 km), secondary 3 (35 % of 6.0 km; 2 or fewer
// 18 %), tertiary 2 (65 % of 5.7 km); residential, unclassified, busway,
// service and every link 1. A motorway or trunk carriageway keeps two (no
// untagged one in the places; the tagged motorway's 5 is one bridge's).
export const ONE_WAY_LANES = Object.freeze({ motorway: 2, trunk: 2, primary: 2, secondary: 3, tertiary: 2 });
// A SECOND PATH, until PHP-141 (the owner, 2026-12-10: "Yes, until
// PHP-141"): a structure way (structures.mjs: a bridge, a deck, an
// approach, a tube, a building passage: its width the opening's, not its
// lanes') is drawn and read at the width every road had before
// the lane rule, its class's (structureWidth), and so is the ground road a
// deck is read along beyond its end or between two decks (decks.mjs
// roadNetwork). A deck's width is a different quantity with better sources
// (the structure inventory, then the survey's deck edges: PHP-141,
// docs/DECKS.md); the lane rule on a deck widened its reading strip onto
// the decks beside it. This table and structureWidth go when PHP-141 lands
// (still open for every deck but the Bay Bridge's, which a places structure
// file draws at its inventory widths: Board msg_5882fb32, docs/DECKS.md).
export const STRUCTURE_WIDTHS_M = Object.freeze({
  motorway: 12, trunk: 10, primary: 10, secondary: 9, tertiary: 8,
  motorway_link: 6, trunk_link: 6, primary_link: 6, secondary_link: 6, tertiary_link: 6,
  busway: 6, unclassified: 6, residential: 6, road: 6, living_street: 5, service: 4, track: 3,
});
// Exclusive upper bound on mapped and lane-derived road widths.
export const MAX_ROAD_WIDTH_M = 50;
export const SURVEY_WIDTH = "measured width, m";
// What the survey says a steep face is like (smooth-faces.mjs).
export const SURVEY_FACE = "measured face";
// And that water stands in a basin (basin-water.mjs).
export const SURVEY_WATER = "measured water";
// The room between the sidewalks mapped on both sides (street-room.mjs), and
// how far before a sidewalk's line the curb lies. Tried on the curb lines
// two cities publish, one with planting between curb and sidewalk.
export const SIDEWALK_ROOM = "room between sidewalks, m";
export const CURB_BEFORE_SIDEWALK_M = 2;
export const STEPS_WIDTH_M = 2;

// Highway values on a line deliberately drawn as nothing, each with why
// (docs/CHUNK_FORMAT.md, Road types): every value the OSM wiki's Key:highway
// lists for a way (checked 2026-11-19) is a road class, one of these or an
// area value (ROAD_TYPE_AREAS). Any other value a line carries is
// unclassified: drawn as nothing too, but counted and failing the build
// (roadTypeCounts), never dropped unsaid.
export const ROAD_TYPES_NOT_DRAWN = Object.freeze({
  construction: "not built: the map says it is under construction",
  proposed: "not built: the map says it is only planned",
  corridor: "a hallway inside a building: no outdoor surface",
  elevator: "a lift between levels: no surface to drive or walk along",
  ladder: "a ladder: no surface to drive or walk along",
  via_ferrata: "a climbing route with fixed cables: no surface to drive or walk along",
  bus_guideway: "a guided track for buses only, between kerbs a car cannot drive: a track, like a railway, which the build does not draw either; its ground stays the survey's",
  escape: "an arrester bed for runaway trucks: loose gravel beside a road, not a road surface; its ground stays the survey's",
  raceway: "a racing course, from a kart track to a dirt circuit: no width or surface to default to; its ground stays the survey's",
  emergency_bay: "a bay to stop in beside a carriageway, mapped as a line along its edge: the carriageway is drawn; mapped as an area, the area rules draw it",
  steps: "a flight of steps: drawn as stairs where it lies in the open on the ground (stairs.mjs), as nothing on a structure, indoors or in a tunnel; the ground under one stays the survey's (a flight still opens a barrier it crosses)",
});
// Highway values that name an area, not a line (OSM wiki Key:highway:
// documented for areas and nodes only): a closed way or multipolygon with
// one is drawn by the area rules (AREA_RULES, as land use: the parking,
// grass and buildings inside it draw over it); a way that does not close
// draws nothing, said (roadTypeCounts).
export const ROAD_TYPE_AREAS = Object.freeze(["rest_area", "services"]);
// Why a highway feature that is not a road draws nothing (roadTypeCounts).
export const AREA_NOT_DRAWN = Object.freeze({
  unclosed: "an area (area=yes, or an area value) on a way that does not close: no area to draw",
  tunnel: "an area in a tunnel: underground, not drawn",
  underground: "an area the map puts underground (location=underground): not drawn",
});

// The map's access keys a private car obeys, most specific first
// (OSM wiki Key:access): the first one a way carries decides.
const CAR_ACCESS_KEYS = Object.freeze(["motorcar", "motor_vehicle", "vehicle", "access"]);
// The values of that key that close a road to the player's car: no;
// private (only with the owner's leave); permit (only with a permit the
// player has none of); agricultural and forestry (OSM wiki Key:access:
// only for farm or forestry vehicles; decided 2026-11-20: the player's car
// is neither, so a farm or forest track so tagged is closed to it, as a
// private one is). Others leave it open: yes, designated, permissive,
// destination and delivery (the public may drive there to reach or serve a
// place on it), customers, and any value not listed.
const CAR_CLOSED = Object.freeze(["no", "private", "permit", "agricultural", "forestry"]);
// The access a road class implies when the way carries none of those keys
// (OSM wiki Tag:highway=busway: access=no, bus=designated).
const IMPLIED_ACCESS = Object.freeze({ busway: "no" });

// Whether the player's car may use a vehicle road: not when the first of
// the access keys the way carries, else what its class implies, is one of
// CAR_CLOSED. So a busway is closed unless its own tags open it
// (access=yes, motorcar=yes, ...). Only where the car starts reads it
// (build-slice.mjs); the drawn road is the same either way.
export function carMayUse(tags) {
  const key = CAR_ACCESS_KEYS.find((k) => tags[k] != null);
  return !CAR_CLOSED.includes(key ? tags[key] : IMPLIED_ACCESS[tags.highway]);
}

/**
 * What the build makes of a line's highway value: { status: "classified"
 * (a road class: drawn, unless in a tunnel or on a structure, counted
 * apart), "area" (ROAD_TYPE_AREAS), "not_drawn"
 * (ROAD_TYPES_NOT_DRAWN, with why) or "unclassified" }; null for tags
 * without a highway value.
 */
export function roadType(tags) {
  const value = tags.highway;
  if (value == null) return null;
  if (Object.values(ROAD_CLASSES).some((widths) => widths[value] != null)) return { status: "classified" };
  if (ROAD_TYPE_AREAS.includes(value)) return { status: "area" };
  if (ROAD_TYPES_NOT_DRAWN[value]) return { status: "not_drawn", why: ROAD_TYPES_NOT_DRAWN[value] };
  return { status: "unclassified" };
}

/**
 * Every map feature with a highway value (not a point) whose line or area
 * `inPlace(feature)` keeps, counted by what the build makes of it, values
 * sorted: { classified: { value: { ways, ground, deck, tunnel,
 * building_passage } } (a road class on a line: on the ground, on
 * a structure (structureOf(key) gives a reason other than "tunnel": the
 * decks list each), in a tunnel, or in a building passage
 * (tunnel=building_passage); counts of zero left out), areas: { value:
 * features } (drawn by the area rules: area=yes, a multipolygon, an area
 * value), not_drawn: { value: { why: features } } (by a stated rule, an
 * area with no area to draw, an area in a tunnel or the map puts
 * underground: belowGround), unclassified: { value:
 * { ways, keys } } (a line with a value no rule knows: failing the build) }.
 */
export function roadTypeCounts(features, inPlace = () => true, structureOf = () => undefined) {
  const out = { classified: {}, areas: {}, not_drawn: {}, unclassified: {}, steps: 0 };
  const add = (group, value, key, n = 1) => {
    out[group][value] ??= {};
    out[group][value][key] = (out[group][value][key] ?? 0) + n;
  };
  for (const f of features) {
    const value = f.tags.highway;
    if (value == null || f.point || !(f.line || f.area) || !inPlace(f)) continue;
    const type = roadType(f.tags);
    // As the area rules draw it (classify): area=yes, an area value, or a
    // feature with no line (a multipolygon).
    const asArea = f.tags.area === "yes" || type.status === "area" || !f.line;
    if (asArea) {
      if (!f.area) add("not_drawn", value, AREA_NOT_DRAWN.unclosed);
      else if (belowGround(f.tags)?.tunnel) add("not_drawn", value, AREA_NOT_DRAWN.tunnel);
      else if (belowGround(f.tags)?.underground) add("not_drawn", value, AREA_NOT_DRAWN.underground);
      else out.areas[value] = (out.areas[value] ?? 0) + 1;
      continue;
    }
    if (type.status === "classified") {
      const structure = structureOf(f.source_key);
      const form = f.tags.tunnel === "building_passage" ? "building_passage" : belowGround(f.tags)?.tunnel ? "tunnel" : structure && structure !== "tunnel" ? "deck" : "ground";
      add("classified", value, "ways");
      add("classified", value, form);
    } else if (value === "steps") out.steps += 1; // each built or left out with why: todo.json stairs, stairs_left_out
    else if (type.status === "not_drawn") add("not_drawn", value, type.why);
    else {
      add("unclassified", value, "ways");
      out.unclassified[value].keys = [...(out.unclassified[value].keys ?? []), f.source_key];
    }
  }
  const sorted = (o) => Object.fromEntries(Object.keys(o).sort().map((k) => [k, o[k]]));
  return { classified: sorted(out.classified), areas: sorted(out.areas), not_drawn: sorted(out.not_drawn), unclassified: sorted(out.unclassified), steps: out.steps };
}

/** The build's failures for the road types it has no class for: one per value, its ways named (the first ten). */
export function unclassifiedRoadFailures(counts) {
  return Object.entries(counts.unclassified).map(([value, { ways, keys }]) => `road type highway=${value} has no class (classify.mjs): ${ways} way${ways === 1 ? "" : "s"} drawn as nothing (${keys.slice(0, 10).join(" ")}${keys.length > 10 ? ` and ${keys.length - 10} more` : ""})`);
}

// Why an area drawn on the ground stands above it in the map, or null: a
// layer above 0, a level above 0 (the first of a "3;4" list), or on a
// roof. The build draws every area draped on the ground and lists these
// (docs/CHUNK_FORMAT.md, Areas above the ground).
export function areaAboveGround(tags) {
  const layer = Number(tags.layer);
  if (Number.isFinite(layer) && layer > 0) return `layer=${tags.layer}`;
  const level = Number.parseFloat(String(tags.level ?? "").split(";")[0]);
  if (Number.isFinite(level) && level > 0) return `level=${tags.level}`;
  if (["roof", "rooftop"].includes(tags.location)) return `location=${tags.location}`;
  return null;
}

// Whether the map puts a feature below the ground, and why, or null: the
// one answer to that question (PHP-324; docs/SHAPES.md, Buildings (h)),
// which every rule below reads; what a kind does with it is the kind's
// own. { underground: location=underground, the map's tag for "mainly
// under ground" (OSM wiki Key:location); tunnel: tunnel other than no
// (Key:tunnel); why: the tags, as "location=underground tunnel=yes" }.
// - A building, barrier, steps or area (not a road) with underground is
//   drawn as nothing; the build lists it (belowGroundDrops).
// - A barrier or steps in a tunnel is drawn as nothing, as before; a road
//   or road area in a tunnel keeps its tunnel path (road types, structures,
//   tunnel mouths), and a road line with underground alone is drawn as a
//   road, as before (a road is not changed by this rule).
// - A tunnel tag on a building, a non-road area or a point is not read, as
//   before.
// Not below the ground: a negative layer (Key:layer: negative values "do
// not imply" underground; it orders crossing features) and negative level,
// min_level or max_level values (Key:level: floor numbers, 0 only
// "usually" the ground floor; a building with a basement carries a
// min_level below 0). Both measured on a real map (PHP-324's record): tall
// buildings at street level carry layer=-1.
export function belowGround(tags) {
  const underground = tags.location === "underground";
  const tunnel = tags.tunnel != null && tags.tunnel !== "no";
  if (!underground && !tunnel) return null;
  return { underground, tunnel, why: [underground ? "location=underground" : null, tunnel ? `tunnel=${tags.tunnel}` : null].filter(Boolean).join(" ") };
}

/**
 * Every feature `inPlace(feature)` keeps that a rule draws as nothing
 * because the map puts it below the ground (belowGround), other than a
 * road's (road types count those: roadTypeCounts), with what it would have
 * been drawn as: its kind with its below-the-ground tags (location,
 * tunnel) left out. [{ key, kind, tag (belowGround's why), feature }],
 * sorted by key.
 */
export function belowGroundDrops(features, inPlace = () => true) {
  const out = [];
  for (const f of features) {
    const below = belowGround(f.tags);
    if (!below || f.tags.highway != null || classify(f) != null) continue;
    const { location: _, tunnel: __, ...tags } = f.tags;
    const kind = classify({ ...f, tags })?.kind;
    if (kind == null || !inPlace(f)) continue;
    out.push({ key: f.source_key, kind, tag: below.why, feature: f });
  }
  return out.sort((a, b) => compareSourceKeys(a.key, b.key));
}

// barrier=* lines that block walking: default height and thickness (m).
export const BARRIER_CLASSES = Object.freeze({
  fence: Object.freeze({ height_m: 1.5, thickness_m: 0.1 }),
  wall: Object.freeze({ height_m: 2, thickness_m: 0.3 }),
  retaining_wall: Object.freeze({ height_m: 1, thickness_m: 0.4 }),
  hedge: Object.freeze({ height_m: 1.2, thickness_m: 0.8 }),
  guard_rail: Object.freeze({ height_m: 0.8, thickness_m: 0.1 }),
});

// barrier=* nodes that open a gap in a barrier line they lie on.
export const OPENING_BARRIERS = Object.freeze(["gate", "lift_gate", "swing_gate", "sliding_gate", "kissing_gate", "entrance"]);
export const DEFAULT_OPENING_WIDTH_M = 1.5;


// What a play surface (leisure=pitch, playground, dog_park, track) is made
// of, by the map's `surface`. A value not listed says nothing.
const PLAY_SURFACES = Object.freeze({
  grass: "area_leisure",
  artificial_turf: "area_turf",
  asphalt: "area_paved", concrete: "area_paved", paved: "area_paved", paving_stones: "area_paved", acrylic: "area_court", hard: "area_paved",
  tartan: "area_rubber", rubber: "area_rubber", rubbercrumb: "area_rubber",
  sand: "area_sand",
  dirt: "area_earth", earth: "area_earth", ground: "area_earth", gravel: "area_earth", fine_gravel: "area_earth", compacted: "area_earth",
  clay: "area_earth", woodchips: "area_earth", mulch: "area_earth",
});
// What a game is played on where the map does not say. A court is a hard
// surface painted for its game.
const PLAYED_ON = Object.freeze({
  ...Object.fromEntries(["tennis", "basketball", "netball", "pickleball", "padel", "badminton", "four_square", "hopscotch", "shuffleboard", "futsal"].map((game) => [game, "area_court"])),
  skateboard: "area_paved", roller_skating: "area_paved",
  boules: "area_earth", horseshoes: "area_earth", horse_racing: "area_earth", equestrian: "area_earth",
  beachvolleyball: "area_sand",
});
const listed = (value) => (value ?? "").split(/[;/]/u).map((v) => v.trim()).filter(Boolean);
/**
 * The material of a play surface: its `surface`, else what its games are
 * played on, else a track's or a playground's rubber, else grass. A field of
 * dirt and grass is a field of grass with a dirt infield. A track drawn as one
 * loop (`line`, a closed way not said to be an area) holds a field, unless it
 * is a rink.
 */
function playSurface({ leisure, surface, sport, area }, line) {
  const games = [...new Set(listed(sport).map((game) => PLAYED_ON[game] ?? "area_leisure"))];
  const game = games.length === 1 ? games[0] : games.length ? "area_leisure" : null;
  if (leisure === "track" && line && area !== "yes" && game !== "area_paved") return "area_leisure";
  const made = listed(surface).map((s) => PLAY_SURFACES[s]).filter(Boolean);
  if (made.includes("area_leisure")) return "area_leisure";
  if (made.length) return made[0] === "area_paved" && game === "area_court" ? game : made[0];
  if (leisure === "track" || leisure === "playground") return game == null || game === "area_leisure" ? "area_rubber" : game;
  return game ?? "area_leisure";
}

// Covered water (a reservoir under a deck or a roof) is the ground on top of
// it, as man_made=reservoir_covered.
const standingWater = ({ covered }) => (covered === "yes" ? "area_yard" : "area_water");

// First matching rule wins: [tag, accepted values (null = any value),
// material, or a function of the tags and the closed way that gives it].
// Stormwater basins (water=basin, landuse=basin) are ground, mostly dry,
// not standing water: their own class, draped on the ground like any area
// (docs/GRADING.md, Inland water).
// What a kind of land is made of where the map names only its use
// (area_yard, area_bare) is inferred, and so is what grows on area_scrub:
// the player marks them (docs/CHUNK_FORMAT.md, Ground materials).
const AREA_RULES = Object.freeze([
  [SURVEY_FACE, ["smooth"], "area_concrete"],
  [SURVEY_WATER, ["still"], "area_water"],
  ["man_made", ["reservoir_covered"], "area_yard"],
  ["water", ["basin"], "area_basin"],
  ["landuse", ["basin"], "area_basin"],
  ["natural", ["water"], standingWater],
  ["water", null, standingWater],
  ["landuse", ["reservoir"], standingWater],
  ["golf", ["bunker"], "area_sand"],
  ["golf", ["green", "tee", "fairway"], "area_turf"],
  ["natural", ["wood"], "area_wood"],
  ["landuse", ["forest"], "area_wood"],
  ["natural", ["sand", "beach", "shingle"], "area_sand"],
  ["natural", ["bare_rock", "scree"], "area_rock"],
  ["man_made", ["breakwater", "groyne"], "area_rock"],
  ["wetland", ["swamp", "mangrove"], "area_wood"],
  ["wetland", ["tidalflat"], "area_earth"],
  ["natural", ["wetland"], "area_wetland"],
  ["natural", ["scrub", "heath", "shrubbery"], "area_scrub"],
  ["natural", ["grassland"], "area_grassland"],
  ["leisure", ["pitch", "playground", "dog_park", "track"], playSurface],
  ["leisure", ["park", "garden", "common", "nature_reserve"], "area_park"],
  ["landuse", ["grass", "meadow", "village_green", "recreation_ground", "cemetery"], "area_grass"],
  ["leisure", ["golf_course"], "area_grass"],
  ["golf", ["rough", "driving_range", "practice"], "area_grass"],
  ["amenity", ["parking"], "area_paved"],
  ["place", ["square"], "area_paved"],
  ["amenity", ["school"], "area_yard"],
  ["highway", ROAD_TYPE_AREAS, "area_landuse"],
  ["highway", null, "area_paved"],
  ["landuse", ["industrial", "retail", "commercial", "garages", "depot", "port"], "area_yard"],
  ["landuse", ["construction", "brownfield", "landfill", "railway", "quarry"], "area_bare"],
  ["landuse", null, "area_landuse"],
]);

/** Of those, what land is made of where the map says only what it is for. */
export const LAND_USE = Object.freeze(["area_landuse", "area_yard", "area_bare"]);
/** Every material the rules can give an area. */
export const AREA_MATERIALS = Object.freeze([...new Set(["area_water", ...AREA_RULES.map((rule) => rule[2]).filter((m) => typeof m === "string"), ...Object.values(PLAY_SURFACES), ...Object.values(PLAYED_ON)])].sort());

// A length in metres as the map gives it ("12", "12.5", "12 m", or in feet
// and inches the map's way, "12'6\"" or "14'": 0.3048 m a foot, 0.0254 m
// an inch, the inches under 12), or null: the one parser the build reads
// lengths with (no other units or spellings), so every length tag read
// through it (maxheight, a building's height and min_height, widths) reads
// feet too.
export const FOOT_M = 0.3048;
export const INCH_M = 0.0254;
export function parseMetres(value) {
  const match = /^\s*(\d+(?:\.\d+)?)\s*(?:m)?\s*$/u.exec(value ?? "");
  if (match) return Number(match[1]);
  // Feet, and inches under 12, more than nothing in all; anything else
  // (12'99", 0', 12'6 without its closing mark) is not read: null, so its
  // caller lists it as not read.
  const imperial = /^\s*(\d+)'(?:\s*(\d+(?:\.\d+)?)")?\s*$/u.exec(value ?? "");
  if (!imperial) return null;
  const [feet, inches] = [Number(imperial[1]), Number(imperial[2] ?? 0)];
  if (inches >= 12 || feet * FOOT_M + inches * INCH_M <= 0) return null;
  return Math.round((feet * FOOT_M + inches * INCH_M) * 1e6) / 1e6;
}

// OSM `height` (metres), else `building:levels` × 3 m, else 6 m.
export const METRES_PER_LEVEL = 3;
export const DEFAULT_BUILDING_HEIGHT_M = 6;

export function buildingHeight(tags) {
  const height = parseMetres(tags.height);
  if (height > 0) return { height_m: height, height_rule: "osm_height" };
  const levels = parseMetres(tags["building:levels"]);
  if (levels > 0) return { height_m: levels * METRES_PER_LEVEL, height_rule: "osm_levels" };
  return { height_m: DEFAULT_BUILDING_HEIGHT_M, height_rule: "default" };
}

export const positiveMetres = (value, low, high) => {
  const metres = parseMetres(value);
  return metres > low && metres < high ? metres : null;
};

function classifyPoint({ tags }) {
  if (tags.natural === "tree") return { kind: "tree" };
  if (OPENING_BARRIERS.includes(tags.barrier)) {
    return { kind: "opening", width_m: positiveMetres(tags.width, 0.3, 20) ?? DEFAULT_OPENING_WIDTH_M };
  }
  // A street object (object-kinds.mjs OBJECT_KINDS, the one kind table):
  // drawn or listed by the build's own judgement of it (judgeObjects).
  const object = objectKind(tags);
  return object ? { kind: "object", object_kind: object.kind } : null;
}

// A road's drawn width and where it comes from, the one rule every ground
// reader takes (docs/CHUNK_FORMAT.md, Road widths); a structure way, until
// PHP-141, structureWidth instead. The map's `width` (read as
// metres, over 0.5, inclusive for paths, and under MAX_ROAD_WIDTH_M) is the width. Else a
// path takes its class's width (ROAD_CLASSES.pedestrian) and a vehicle
// road the lane rule: lanes × its class's lane width (ROAD_CLASSES.vehicle)
// + EDGE_M, plus each side's parking on the carriageway and painted bike
// lane. { road_class, width_m, from, not_read } or null for a highway
// value with no class; not_read names each tag the rule could not read
// (said in `from` too, and failing the build: roadWidthsNotRead,
// roadWidthFailures): that tag adds nothing.
export function roadWidth(tags) {
  const roadClass = Object.keys(ROAD_CLASSES).find((c) => ROAD_CLASSES[c][tags.highway] != null);
  if (!roadClass) return null;
  if (tags[SURVEY_WIDTH] != null) return { road_class: roadClass, width_m: tags[SURVEY_WIDTH], from: "local road survey", not_read: [] };
  const notRead = [];
  if (tags.width != null) {
    const tagged = parseMetres(tags.width);
    if ((tagged > 0.5 || (roadClass === "pedestrian" && tagged === 0.5)) && tagged < MAX_ROAD_WIDTH_M) return { road_class: roadClass, width_m: tagged, from: `the map's width=${tags.width}`, not_read: [] };
    notRead.push(`width=${tags.width}`);
  }
  const said = () => (notRead.length ? `; ${notRead.join(", ")} not read` : "");
  if (roadClass === "pedestrian") return { road_class: roadClass, width_m: ROAD_CLASSES.pedestrian[tags.highway], from: `the class's width (highway=${tags.highway})${said()}`, not_read: notRead };
  const laneM = ROAD_CLASSES.vehicle[tags.highway];
  const park = parkingSides(tags, notRead);
  const bike = bikeSides(tags);
  const extra = park + bike;
  let lanes = laneCount(tags, notRead);
  // A tagged count giving a width a mapped width could not have is not read.
  if (lanes.tagged && lanes.n * laneM + EDGE_M + extra >= MAX_ROAD_WIDTH_M) {
    notRead.push(...lanes.keys.map((k) => `${k}=${tags[k]}`));
    lanes = untaggedLanes(tags);
  }
  const laned = lanes.n * laneM + EDGE_M + extra;
  // The lanes say how narrow it can be; what more its sidewalks leave is
  // untagged parking, one lane a side at most.
  const room = tags[SIDEWALK_ROOM] - 2 * CURB_BEFORE_SIDEWALK_M;
  const widened = room > laned;
  const width = round3(widened ? Math.min(room, laned + 2 * PARKING_M.parallel) : laned);
  const from = `${lanes.n} lane${lanes.n === 1 ? "" : "s"} (${lanes.from}) × ${laneM} m + ${EDGE_M} m${park ? ` + parking ${round3(park)} m` : ""}${bike ? ` + bike lanes ${round3(bike)} m` : ""}${widened ? `, widened to the room between its sidewalks (${tags[SIDEWALK_ROOM]} m less ${2 * CURB_BEFORE_SIDEWALK_M} m)` : ""}${said()}`;
  return { road_class: roadClass, width_m: width, from, not_read: notRead };
}

const round3 = (v) => Math.round(v * 1000) / 1000;

// A structure way's width until PHP-141 (STRUCTURE_WIDTHS_M, the second
// path): a survey's or the map's width as roadWidth reads it, else its class's; its
// lanes, parking and bike lanes are not read. { road_class, width_m, from,
// not_read } or null for a highway value with no class.
export function structureWidth(tags) {
  const ground = roadWidth(tags);
  if (!ground) return null;
  if (ground.road_class === "pedestrian" || tags[SURVEY_WIDTH] != null || ground.from.startsWith("the map's width=")) return ground;
  const notRead = tags.width != null ? [`width=${tags.width}`] : [];
  return { road_class: "vehicle", width_m: STRUCTURE_WIDTHS_M[tags.highway], from: `the class's width (highway=${tags.highway}; a structure way: STRUCTURE_WIDTHS_M until PHP-141, lanes not read)${notRead.length ? `; ${notRead.join(", ")} not read` : ""}`, not_read: notRead };
}

// One-way (OSM wiki Key:oneway): oneway yes, 1, true, -1, reversible or
// alternating; a roundabout; a motorway or its link unless oneway says no.
function isOneway(tags) {
  if (["no", "false", "0"].includes(tags.oneway)) return false;
  if (["yes", "1", "true", "-1", "reversible", "alternating"].includes(tags.oneway)) return true;
  return tags.junction === "roundabout" || tags.junction === "circular" || tags.highway === "motorway" || tags.highway === "motorway_link";
}

// A whole count from `min` up; undefined when the tag is absent, null when not read.
const wholeCount = (value, min) => {
  if (value == null) return undefined;
  const m = /^\s*(\d+)\s*$/u.exec(value);
  return m && Number(m[1]) >= min ? Number(m[1]) : null;
};

const DIRECTION_LANE_KEYS = Object.freeze(["lanes:forward", "lanes:backward", "lanes:both_ways"]);

// The lane count (OSM wiki Key:lanes): `lanes`; else `lanes:forward` +
// `lanes:backward` (+ `lanes:both_ways`), a direction not tagged one lane
// on a two-way road; else untaggedLanes. { n, tagged, from, keys }.
function laneCount(tags, notRead) {
  const lanes = wholeCount(tags.lanes, 1);
  if (lanes) return { n: lanes, tagged: true, from: `lanes=${tags.lanes}`, keys: ["lanes"] };
  if (lanes === null) notRead.push(`lanes=${tags.lanes}`);
  const present = DIRECTION_LANE_KEYS.filter((k) => tags[k] != null);
  if (present.some((k) => k !== "lanes:both_ways")) {
    const [forward, backward, both] = DIRECTION_LANE_KEYS.map((k) => wholeCount(tags[k], 0));
    const unread = present.filter((k) => wholeCount(tags[k], 0) == null);
    if (unread.length) notRead.push(...unread.map((k) => `${k}=${tags[k]}`));
    else {
      const n = (forward ?? 1) + (backward ?? (isOneway(tags) ? 0 : 1)) + (both ?? 0);
      if (n >= 1) return { n, tagged: true, from: present.map((k) => `${k}=${tags[k]}`).join(" + "), keys: present };
      notRead.push(...present.map((k) => `${k}=${tags[k]}`));
    }
  }
  return untaggedLanes(tags);
}

// No lane count read: one lane for a service road or a track; a one-way
// road its class's ONE_WAY_LANES, else one; else one a direction.
function untaggedLanes(tags) {
  const untagged = (n, from) => ({ n, tagged: false, from, keys: [] });
  if (tags.highway === "service" || tags.highway === "track") return untagged(1, `untagged ${tags.highway}`);
  if (!isOneway(tags)) return untagged(2, "untagged two-way");
  const n = ONE_WAY_LANES[tags.highway];
  return n ? untagged(n, `untagged one-way ${tags.highway}`) : untagged(1, "untagged one-way");
}

// The parking on the carriageway, both sides together (m), in the map's
// forms (OSM wiki Key:parking): a direct orientation on each side, or
// parking:<side|both>=lane|half_on_kerb with :orientation; the older
// parking:lane:<side|both>=parallel|diagonal|perpendicular|marked with its
// position parking:lane:<side>:<orientation>; and the misspelt
// parking:lanes:* read as the older. The current form wins on a side, a
// side's own key over both. Parking off the carriageway (street_side,
// on_kerb, a lay-by, separate) and none add nothing.
const OFF_CARRIAGEWAY = Object.freeze(["street_side", "on_kerb", "shoulder", "lay_by", "separate", "no"]);
const NO_PARKING = Object.freeze(["no", "no_parking", "no_stopping", "no_standing", "fire_lane", "separate"]);
function parkingSides(tags, notRead) {
  let sum = 0;
  for (const side of ["left", "right"]) {
    const key = [`parking:${side}`, "parking:both"].find((k) => tags[k] != null);
    if (key) {
      const v = tags[key];
      if (v === "lane") {
        const orientationKey = [`parking:${side}:orientation`, "parking:both:orientation"].find((k) => tags[k] != null);
        const orientation = orientationKey ? tags[orientationKey] : "parallel";
        if (PARKING_M[orientation] != null) sum += PARKING_M[orientation];
        else if (!notRead.includes(`${orientationKey}=${orientation}`)) notRead.push(`${orientationKey}=${orientation}`);
      } else if (Object.hasOwn(PARKING_M, v)) sum += PARKING_M[v];
      else if (v === "half_on_kerb") sum += HALF_ON_KERB_M;
      else if (!OFF_CARRIAGEWAY.includes(v) && !notRead.includes(`${key}=${v}`)) notRead.push(`${key}=${v}`);
      continue;
    }
    const old = [`parking:lane:${side}`, "parking:lane:both", `parking:lanes:${side}`, "parking:lanes:both"].find((k) => tags[k] != null);
    if (!old) continue;
    const v = tags[old];
    const orientation = v === "marked" ? "parallel" : v;
    if (PARKING_M[orientation] == null) {
      if (!NO_PARKING.includes(v) && !notRead.includes(`${old}=${v}`)) notRead.push(`${old}=${v}`);
      continue;
    }
    const stem = old.replace(/:(left|right|both)$/u, "");
    const positionKey = [`${stem}:${side}:${orientation}`, `${stem}:both:${orientation}`].find((k) => tags[k] != null);
    // (A position that repeats the orientation gives none.)
    const position = positionKey && tags[positionKey] !== orientation ? tags[positionKey] : "on_street";
    if (position === "on_street" || position === "painted_area_only") sum += PARKING_M[orientation];
    else if (position === "half_on_kerb") sum += HALF_ON_KERB_M;
    else if (!OFF_CARRIAGEWAY.includes(position) && !notRead.includes(`${positionKey}=${position}`)) notRead.push(`${positionKey}=${position}`);
  }
  return sum;
}

// The painted bike lanes, both sides together (m): cycleway:<side|both>=lane
// or opposite_lane, or a bare cycleway=lane|opposite_lane on both sides of a
// two-way road, one of a one-way road. A track, a separate way or a shared
// lane adds nothing.
function bikeSides(tags) {
  const lane = (v) => v === "lane" || v === "opposite_lane";
  const sided = ["left", "right"].map((side) => tags[`cycleway:${side}`] ?? tags["cycleway:both"]);
  if (sided.some((v) => v != null)) return sided.filter(lane).length * BIKE_LANE_M;
  return lane(tags.cycleway) ? (isOneway(tags) ? 1 : 2) * BIKE_LANE_M : 0;
}

/**
 * The roads in the place with a width tag the rule could not read (roadWidth
 * not_read; a structure way's, structures.mjs's, structureWidth's), by key:
 * [{ key, highway, not_read, width_m, text }].
 */
export function roadWidthsNotRead(features, inPlace = () => true, structures = { ways: new Map() }) {
  return features.filter((f) => f.line && f.tags.highway != null && inPlace(f))
    .map((f) => ({ f, w: structures.ways.has(f.source_key) || f.tags.tunnel === "building_passage" || f.passage === "building_passage" ? structureWidth(f.tags) : roadWidth(f.tags) })).filter(({ w }) => w?.not_read.length)
    .sort((a, b) => compareSourceKeys(a.f.source_key, b.f.source_key))
    .map(({ f, w }) => ({ key: f.source_key, highway: f.tags.highway, not_read: w.not_read, width_m: w.width_m, text: `${f.source_key} (${f.tags.highway}): ${w.not_read.join(", ")} not read: ${w.width_m} m (${w.from})` }));
}

// Each road width tag not read fails the build, named (the map says
// something about the width that the build could not use: fix the tag or
// teach the parser; never drawn quietly at another width).
export function roadWidthFailures(notRead) {
  return notRead.map((m) => `road width tags not read (classify.mjs roadWidth): ${m.text}`);
}

// Returns { kind, ...attributes } or null. Kinds: building, area, road,
// steps, barrier (records); tree (a point, not drawn); object (a street
// object's point: street-objects.mjs); opening (a gate node that cuts
// barrier lines, not a record).
export function classify(feature) {
  const { tags } = feature;
  if (feature.point) return classifyPoint(feature);
  // Below the ground (belowGround): each kind's own use of the one answer.
  const below = belowGround(tags);
  // A building the map puts underground draws nothing, as a building or by
  // the area rules.
  if (tags.building != null && tags.building !== "no" && feature.area) return below?.underground ? null : { kind: "building" };
  if (feature.line && BARRIER_CLASSES[tags.barrier] && !below) {
    const defaults = BARRIER_CLASSES[tags.barrier];
    const sheet = tags.barrier === "fence" && new Map([
      ["chain_link", "fence_chain_link"], ["screened_chainlink", "fence_screened"],
      ["barbed_wire", "fence_barbed"], ["banner", "fence_banner"],
    ]).get(tags.fence_type);
    const tagged = positiveMetres(tags.height, 0, 50);
    return {
      kind: "barrier",
      barrier_class: tags.barrier,
      ...(sheet && { fence_finish: sheet }),
      height_m: tagged ?? defaults.height_m,
      height_rule: tagged ? "osm_height" : "default",
      thickness_m: defaults.thickness_m,
    };
  }
  if (tags.highway === "steps" && feature.line && !below) {
    return { kind: "steps", width_m: positiveMetres(tags.width, 0.5, 50) ?? STEPS_WIDTH_M };
  }
  // A highway value on a feature that is only an area (a multipolygon
  // relation: an area by definition, with or without area=yes), or an area
  // value (services, rest_area) on a closed way, is drawn by the area
  // rules, as area=yes is. In a tunnel, a highway feature draws nothing,
  // line or area (counted, roadTypeCounts).
  const areaValue = ROAD_TYPE_AREAS.includes(tags.highway);
  if (tags.highway != null && (below?.tunnel || (tags.area !== "yes" && ((feature.line && !areaValue) || !feature.area)))) {
    if (!feature.line || below?.tunnel) return null;
    // A building passage (passages.mjs asDrawn) keeps its class's width, as a structure way, until PHP-141.
    const width = feature.passage === "building_passage" ? structureWidth(tags) : roadWidth(tags);
    return width && { kind: "road", road_class: width.road_class, width_m: width.width_m };
  }
  if (!feature.area || below?.underground) return null;
  const material = areaMaterial(feature);
  return material && { kind: "area", material };
}

/** What an area is drawn as, by the first of AREA_RULES that matches its tags; null when none does. */
function areaMaterial({ tags, line }) {
  const material = AREA_RULES.find(([key, values]) => tags[key] != null && (values == null || values.includes(tags[key])))?.[2] ?? null;
  return typeof material === "function" ? material(tags, line) : material;
}
