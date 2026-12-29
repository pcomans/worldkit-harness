// Loads and checks a place.json (docs/PLACE.md). Relative paths resolve
// against the place file's directory. Validation happens once, here; the
// pipeline trusts a place that passed validatePlace.

import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

import { ClipType, combine } from "./booleans.mjs";
import { FAR_LEVEL_DEFAULTS, FAR_LEVEL_NOT_READ, FAR_LEVEL_SETTINGS_READ } from "./far-levels.mjs";
import { ROAD_CLASSES } from "./classify.mjs";
import { checkInventoryField } from "./deck-inventory.mjs";
import { OBJECT_KINDS } from "./object-kinds.mjs";
import { canonicalMultiPolygon } from "./geometry.mjs";
import { invariant } from "./util.mjs";

const FIELDS = ["id", "display_name", "origin", "clip_polygon", "areas", "osm", "terrain", "terrain_grid_m", "chunk_size_m", "terrain_survey", "survey_heights", "water_level_m", "survey_water_level_m", "sea_area", "far_levels", "graded_road_classes", "grading", "world", "road_limits", "road_surveys", "structure_inventory", "structures", "object_palette", "paint_shares", "building_cuteness"];
// The grading settings a place may set (docs/PLACE.md, grading), each a
// positive number: the check's change-of-grade and cross-fall limits
// (pavement-ways.mjs, DEFAULT_LIMITS), the farthest grading may move a
// road's centre line before the build fails (way-check.mjs, MAX_MOVE_M) and the bounds the
// shipped road must meet to be drivable (way-check.mjs, DRIVABLE).
export const GRADING_FIELDS = Object.freeze(["grade_change", "crossfall", "max_move_m", "drivable_grade_change", "drivable_crossfall"]);
// Values for the optional fields, filled in by loadPlace.
export const PLACE_DEFAULTS = Object.freeze({ terrain_grid_m: 1, chunk_size_m: 128 });
const isLonLat = (point) => Array.isArray(point) && point.length === 2 && point.every(Number.isFinite);
const isLonLatObject = (value) => Number.isFinite(value?.lon) && Number.isFinite(value?.lat);

// The place's water level in metres, or null when it says "none" (no
// water drawn): the one reading of the field the pipeline uses.
export function placeWater(place) {
  return place.water_level_m === "none" ? null : place.water_level_m;
}

// The survey's flattened water can differ from the playable water plane.
export function surveyWater(place) {
  return place.survey_water_level_m ?? placeWater(place);
}

export function loadPlace(path) {
  let place;
  try {
    place = JSON.parse(readFileSync(path, "utf8"));
  } catch (error) {
    throw new Error(`place file ${path}: ${error.message}`, { cause: error });
  }
  const base = dirname(resolve(path));
  for (const [key, value] of Object.entries(PLACE_DEFAULTS)) place[key] ??= value;
  for (const key of ["osm", "terrain", "world"]) {
    if (typeof place[key] === "string") place[key] = resolve(base, place[key]);
  }
  if (typeof place.structure_inventory?.file === "string") place.structure_inventory = { ...place.structure_inventory, file: resolve(base, place.structure_inventory.file) };
  return place;
}

// { files: false } checks the fields only, for a place whose data is not
// fetched yet. path: the place file's, said in every refusal ("place file
// <path>: ...").
export function validatePlace(place, { files = true, path = null } = {}) {
  try {
    checkPlace(place, files);
    const surveys = terrainAreas(place);
    if (surveys.length > 1) {
      invariant(place.terrain_survey, "a default terrain_survey is required with area surveys");
      invariant(new Set(surveys.map(s => s.place.terrain)).size === surveys.length, "terrain export paths must be distinct");
      if (files && path) {
        const { sources } = placeSources(path, "each area needs a recorded survey");
        for (const { name, place: region } of surveys) {
          const record = name ? sources.terrain?.areas?.[name] : sources.terrain;
          invariant(existsSync(region.terrain), `terrain file missing: ${region.terrain}`);
          invariant(record?.survey?.name === region.terrain_survey, `expected recorded terrain survey ${region.terrain_survey} for ${name ?? "default"}`);
          invariant(record.vertical_datum && record.vertical_datum === sources.terrain.vertical_datum, `terrain datum mismatch for ${name ?? "default"}`);
        }
      }
    }
  } catch (error) {
    if (path == null) throw error;
    throw new Error(`place file ${path}: ${error.message}`, { cause: error });
  }
}

function checkPlace(place, files) {
  invariant(place != null && typeof place === "object" && !Array.isArray(place), "place must be an object");
  // decisions and pieces live in the world tree (docs/WORLD.md), one
  // folder each, no longer in the place file.
  for (const key of ["decisions", "pieces"]) {
    invariant(place[key] === undefined, `place.${key}: decisions and pieces now live in the world tree, one folder each (docs/WORLD.md): move them there and point "world" at the tree; the build no longer reads them from the place file`);
  }
  // spawn was removed (the car starts in a cell the build is given, --start).
  invariant(place.spawn === undefined, "place has field \"spawn\", which was removed (the car starts in a cell the build is given, --start): delete it");
  // sea_cells, the hand-typed list, was replaced by sea_area.
  invariant(place.sea_cells === undefined, "place.sea_cells was replaced by sea_area (docs/PLACE.md): state the area whose water is in scope as one ring of [lon, lat] points; the build finds its sea cells from the map's coastline");
  for (const key of Object.keys(place)) invariant(FIELDS.includes(key), `place has unknown field "${key}"`);
  if (place.building_cuteness !== undefined) {
    invariant(Number.isFinite(place.building_cuteness) && place.building_cuteness >= 0 && place.building_cuteness <= 1,
      "place.building_cuteness must be a number from 0 to 1");
  }
  invariant(place.survey_heights === undefined || place.survey_heights === "defaults_only", 'place.survey_heights must be "defaults_only" when set');
  // The water level: every place states it, in metres (the heights'
  // datum), or "none" (no water drawn); there is no default.
  if (Object.hasOwn(place, "survey_water_level_m")) {
    invariant(Number.isFinite(place.water_level_m) && Number.isFinite(place.survey_water_level_m),
      "place.survey_water_level_m requires numeric survey and water levels");
  }
  invariant(place.water_level_m !== undefined, 'place.water_level_m is required: the water level in metres, or "none" (no water drawn)');
  invariant(place.water_level_m === "none" || Number.isFinite(place.water_level_m), `place.water_level_m must be the water level in metres, or "none", not ${JSON.stringify(place.water_level_m)}`);
  // road_limits (docs/DRIVE-CHECK.md, Limits): a road class's grade or
  // design speed changed for this place, each with its reason.
  if (place.road_limits !== undefined) {
    invariant(place.road_limits != null && typeof place.road_limits === "object" && !Array.isArray(place.road_limits), "place.road_limits must be an object of road classes");
    for (const [cls, o] of Object.entries(place.road_limits)) {
      invariant(o != null && typeof o === "object" && Object.keys(o).every((k) => ["grade", "deck_grade", "speed_mph", "crossfall", "reason"].includes(k)), `place.road_limits.${cls} takes grade, deck_grade, speed_mph, crossfall and reason`);
      invariant(typeof o.reason === "string" && o.reason.trim() !== "", `place.road_limits.${cls} needs its reason`);
      invariant(o.grade === undefined || (Number.isFinite(o.grade) && o.grade > 0 && o.grade < 1), `place.road_limits.${cls}.grade is a fraction (0.12 for 12 %)`);
      invariant(o.deck_grade === undefined || (Number.isFinite(o.deck_grade) && o.deck_grade > 0 && o.deck_grade < 1), `place.road_limits.${cls}.deck_grade is a fraction (0.1 for 10 %)`);
      invariant(o.speed_mph === undefined || (Number.isFinite(o.speed_mph) && o.speed_mph >= 10 && o.speed_mph <= 70), `place.road_limits.${cls}.speed_mph is a design speed in mph`);
      invariant(o.crossfall === undefined || (Number.isFinite(o.crossfall) && o.crossfall > 0 && o.crossfall < 1), `place.road_limits.${cls}.crossfall is a fraction (0.06 for 6 %)`);
    }
  }
  invariant(typeof place.id === "string" && /^[a-z0-9][a-z0-9-]*$/u.test(place.id), "place.id must be lowercase letters, digits and hyphens");
  invariant(typeof place.display_name === "string" && place.display_name.trim() !== "", "place.display_name is required");
  invariant(isLonLatObject(place.origin) && Math.abs(place.origin.lat) < 85, "place.origin needs numeric lon and lat (|lat| < 85)");
  // The outline: clip_polygon (one ring) or areas (named rings), not both.
  invariant((place.clip_polygon === undefined) !== (place.areas === undefined), "place needs clip_polygon or areas, not both");
  const isRing = (ring) => Array.isArray(ring) && ring.length >= 3 && ring.every(isLonLat);
  if (place.areas === undefined) invariant(isRing(place.clip_polygon), "place.clip_polygon needs at least three [lon, lat] points");
  else {
    invariant(Array.isArray(place.areas) && place.areas.length > 0, "place.areas must be a non-empty array");
    const names = new Set();
    place.areas.forEach((area, index) => {
      const label = `place.areas[${index}]`;
      invariant(area != null && typeof area === "object" && ["name,outline", "name,outline,terrain_survey"].includes(Object.keys(area).sort().join()), `${label} needs name and outline, optionally terrain_survey`);
      invariant(typeof area.name === "string" && /^[a-z0-9][a-z0-9-]*$/u.test(area.name), `${label}.name must be lowercase letters, digits and hyphens`);
      invariant(!names.has(area.name), `${label}.name "${area.name}" is used twice`);
      if ("terrain_survey" in area) {
        invariant(typeof area.terrain_survey === "string" && /^[A-Za-z0-9_-]+$/u.test(area.terrain_survey),
          `${label}.terrain_survey must be a 3DEP survey name`);
      }
      names.add(area.name);
      invariant(isRing(area.outline), `${label}.outline needs at least three [lon, lat] points`);
    });
  }
  // The ground partition cuts on whole millimetres from a cell's corner
  // (CHUNK_FORMAT.md, Chunk grid): the grid step is whole millimetres. At
  // most 65 535 of them: the retired chunk format stored them in 16 bits;
  // kept as it was.
  const gridMm = place.terrain_grid_m * 1000;
  invariant(
    Number.isFinite(gridMm) && Math.abs(gridMm - Math.round(gridMm)) < 1e-9 && gridMm >= 1 && gridMm < 2 ** 16,
    "place.terrain_grid_m must be whole millimetres between 0.001 and 65.535",
  );
  // Chunk seams must fall on grid lines: square chunks of whole grid cells.
  const cells = place.chunk_size_m / place.terrain_grid_m;
  invariant(
    Number.isFinite(place.chunk_size_m) && place.chunk_size_m > 0 && Math.abs(cells - Math.round(cells)) < 1e-9,
    `place.chunk_size_m must be a whole multiple of terrain_grid_m (${place.terrain_grid_m} m)`,
  );
  if (place.far_levels !== undefined) validateFarLevels(place.far_levels);
  // sea_area (docs/PLACE.md): one ring, the area whose water is in scope;
  // its cells off the outline that the map's coastline says are water,
  // with nothing else mapped in them, are built as the water at
  // water_level_m (the build finds them: sea-area.mjs).
  if (place.sea_area !== undefined) {
    invariant(isRing(place.sea_area), "place.sea_area needs at least three [lon, lat] points (one ring, not closed)");
    invariant(place.water_level_m !== "none", 'place.sea_area: a sea cell is built as the water at water_level_m, which the place says is "none"');
  }
  invariant(
    place.terrain_survey === undefined || (typeof place.terrain_survey === "string" && /^[A-Za-z0-9_-]+$/u.test(place.terrain_survey)),
    "place.terrain_survey must be a 3DEP survey name: letters, digits, _ and -",
  );
  invariant(
    place.graded_road_classes === undefined || (Array.isArray(place.graded_road_classes) && place.graded_road_classes.every((value) => ROAD_CLASSES.vehicle[value] != null)),
    `place.graded_road_classes must list highway values of vehicle roads: ${Object.keys(ROAD_CLASSES.vehicle).join(", ")}`,
  );
  if (place.grading !== undefined) {
    invariant(place.grading != null && typeof place.grading === "object" && !Array.isArray(place.grading), "place.grading must be an object");
    for (const [key, value] of Object.entries(place.grading)) {
      invariant(GRADING_FIELDS.includes(key), `place.grading has unknown field "${key}" (known: ${GRADING_FIELDS.join(", ")})`);
      invariant(Number.isFinite(value) && value > 0, `place.grading.${key} must be a positive number`);
    }
  }
  invariant(place.world === undefined || (typeof place.world === "string" && place.world !== ""), "place.world must be the world tree's folder (docs/WORLD.md)");
  // structure_inventory (docs/PLACE.md): a public inventory of structures,
  // fetched and pinned by the fetch (docs/FETCH.md); the build checks its
  // file against the pin (deck-inventory.mjs readPlaceInventory).
  if (place.structure_inventory !== undefined) checkInventoryField(place.structure_inventory);
  if (place.structures !== undefined) {
    invariant(Array.isArray(place.structures), "place.structures must be a list");
    for (const [i, member] of place.structures.entries()) {
      invariant(member && /^w[0-9]+$/u.test(member.id) && typeof member.variant === "string" &&
        Number.isFinite(member.heading_deg) && typeof member.evidence === "string" &&
        (member.bench === undefined || /^n[0-9]+$/u.test(member.bench)),
      `place.structures[${i}]: expected a mapped way, variant, heading_deg, evidence and optional bench node`);
    }
  }
  // object_palette (docs/PLACE.md; docs/CHUNK_FORMAT.md, Street objects): which variant of a
  // street object's kind stands in an area of the place, from the place's
  // evidence: [{ name, outline, <kind>: <variant>, ... }].
  if (place.object_palette !== undefined) {
    invariant(Array.isArray(place.object_palette) && place.object_palette.length > 0, "place.object_palette must be a non-empty array of areas");
    const names = new Set();
    place.object_palette.forEach((area, index) => {
      const label = `place.object_palette[${index}]`;
      invariant(area != null && typeof area === "object" && !Array.isArray(area), `${label} must be an object`);
      invariant(typeof area.name === "string" && /^[a-z0-9][a-z0-9-]*$/u.test(area.name), `${label}.name must be lowercase letters, digits and hyphens`);
      invariant(!names.has(area.name), `${label}.name "${area.name}" is used twice`);
      names.add(area.name);
      invariant(isRing(area.outline), `${label}.outline needs at least three [lon, lat] points`);
      const kinds = Object.keys(area).filter((key) => key !== "name" && key !== "outline");
      invariant(kinds.length > 0, `${label} names no kind's variant`);
      for (const key of kinds) {
        if (key === "wood") {
          const variants = OBJECT_KINDS.find((k) => k.kind === "tree").variants.map((v) => v.name), shares = Object.entries(area.wood ?? {});
          invariant(shares.length > 0 && shares.every(([variant, share]) => variants.includes(variant) && Number.isFinite(share) && share > 0), `${label}.wood must give kinds of tree their shares, each a number above 0: { "<one of ${variants.join(", ")}>": 3, ... }`);
          continue;
        }
        const kind = OBJECT_KINDS.find((k) => k.kind === key && k.model);
        invariant(kind, `${label}.${key} is not a street object's kind with a model (${OBJECT_KINDS.filter((k) => k.model).map((k) => k.kind).join(", ")})`);
        invariant(kind.variants.some((v) => v.name === area[key]), `${label}.${key} "${area[key]}" is not one of its variants (${kind.variants.map((v) => v.name).join(", ")})`);
      }
    });
  }
  // paint_shares (docs/PLACE.md; docs/LOOKS.md, Inferred looks): how many of the
  // place's painted buildings wear each colour. The colours are the buildings' to
  // check: the land does not read the catalogue.
  if (place.paint_shares !== undefined) {
    invariant(place.paint_shares != null && typeof place.paint_shares === "object" && !Array.isArray(place.paint_shares) && Object.keys(place.paint_shares).length > 0, "place.paint_shares must be a non-empty object: a colour and how many buildings wear it");
    for (const [colour, count] of Object.entries(place.paint_shares)) invariant(Number.isInteger(count) && count > 0, `place.paint_shares.${colour} must be a whole number above 0`);
  }
  invariant(!files || place.world === undefined || existsSync(place.world), `place.world not found: ${place.world}`);
  for (const key of ["osm", "terrain"]) {
    invariant(typeof place[key] === "string" && place[key] !== "", `place.${key} is required`);
    invariant(!files || existsSync(place[key]), `place.${key} not found: ${place[key]}`);
  }
}

// far_levels (docs/SHAPES.md, The levels): up to four objects, one per
// entry, each giving any of the settings the build reads from that entry
// (far-levels.mjs FAR_LEVEL_SETTINGS_READ), the rest its default. A
// setting the build does not read there is refused, saying why: never
// taken and ignored. A setting that may be null drops what it governs.
function validateFarLevels(levels) {
  invariant(Array.isArray(levels) && levels.length > 0 && levels.length <= FAR_LEVEL_DEFAULTS.length, `place.far_levels must be an array of 1 to ${FAR_LEVEL_DEFAULTS.length} entries`);
  const nullable = ["min_path_width_m", "min_road_width_m", "barrier_tolerance_m"];
  levels.forEach((level, index) => {
    const label = `place.far_levels[${index}]`;
    invariant(level != null && typeof level === "object" && !Array.isArray(level), `${label} must be an object`);
    const read = FAR_LEVEL_SETTINGS_READ[index];
    for (const field of Object.keys(level)) {
      invariant(field in FAR_LEVEL_DEFAULTS[0], `${label} has unknown field "${field}"`);
      invariant(read.includes(field), `${label}.${field} is not read by the build: ${FAR_LEVEL_NOT_READ[index]} (${read.join(", ")})`);
    }
    const has = (field) => level[field] !== undefined;
    if (has("tile_chunks")) invariant(Number.isInteger(level.tile_chunks) && level.tile_chunks > 0, `${label}.tile_chunks must be a whole number of chunks, at least 1`);
    for (const field of ["vertical_tolerance_m", "outline_tolerance_m"]) if (has(field)) invariant(Number.isFinite(level[field]) && level[field] > 0, `${label}.${field} must be positive`);
    if (has("open_areas")) invariant(typeof level.open_areas === "boolean", `${label}.open_areas must be true or false`);
    for (const field of ["min_area_m2", "min_path_width_m", "min_road_width_m", "building_tolerance_m", "min_building_m2", "barrier_tolerance_m"].filter(has)) {
      invariant((nullable.includes(field) && level[field] === null) || (Number.isFinite(level[field]) && level[field] >= 0), `${label}.${field} must be a number of at least 0${nullable.includes(field) ? " or null" : ""}`);
    }
  });
}

// The place's outlines, [lon, lat] rings: its areas', or its one clip_polygon.
export const placeOutlines = (place) => (place.areas ? place.areas.map((area) => area.outline) : [place.clip_polygon]);

// The place's outline in plan metres, one multipolygon (canonicalMultiPolygon
// with `options`): a single outline as it is, several areas as their union
// (areas that touch or overlap become one polygon).
export function placeClip(place, projection, options = {}) {
  const rings = placeOutlines(place).map((ring) => ring.map((point) => projection.toPlan(point)));
  if (rings.length === 1) return canonicalMultiPolygon([[rings[0]]], { label: "clip_polygon", ...options });
  const shapes = rings.map((ring, index) => canonicalMultiPolygon([[ring]], { label: `areas[${index}].outline`, ...options }));
  return canonicalMultiPolygon(shapes.slice(1).reduce((union, shape) => combine(ClipType.Union, union, shape), shapes[0]), { label: "areas", ...options });
}

/**
 * The fetch's record beside a place file (sources.json, docs/FETCH.md):
 * { path, sources (parsed) }. None readable is refused, saying `what` was
 * to be read from it.
 */
export function placeSources(placePath, what) {
  const path = join(dirname(resolve(placePath)), "sources.json");
  let sources;
  try {
    sources = JSON.parse(readFileSync(path, "utf8"));
  } catch (error) {
    throw new Error(`${path}: no sources.json beside the place file: ${what} (${error.code ?? error.message})`, { cause: error });
  }
  return { path, sources };
}

// Each separately surveyed area gets its own export. Keep the original
// file and request bounds for the areas still using the default.
export function terrainAreas(place) {
  const separate = place.areas?.filter(a => a.terrain_survey && a.terrain_survey !== place.terrain_survey);
  if (!separate?.length) return [{ name: null, place }];
  const areas = place.areas.filter(a => !separate.includes(a));
  invariant(areas.length, "at least one area must use the default terrain survey");
  return [
    { name: null, place: { ...place, areas } },
    ...separate.map(area => ({
      name: area.name,
      place: { ...place, areas: [area], terrain_survey: area.terrain_survey,
        terrain: join(dirname(place.terrain), `terrain-${area.name}.tif`) },
    })),
  ];
}
