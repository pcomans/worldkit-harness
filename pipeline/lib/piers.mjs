// Piers are land (owner, 2026-11-25; docs/PLACE.md, Piers): a pier drawn
// in the map is ground at its deck height, and what stands on it is the
// place's. A pier is one object, decided whole, never cell by cell.
//
// The deck's height is the survey's. A pier joins the place's land when
// the survey holds it, by two tests on the survey as it is (no water fill):
// - the build's own survey check (survey-gaps.mjs surveyGaps, the one
//   function the build runs on all its land) passes on the pier and the
//   margin round it: every survey vertex the build would mesh for it has
//   data (one past the fetched raster says so, apart);
// - the survey shows its deck: of the raster's own pixels whose middle lies
//   in the pier's mapped area, at least PIER_DECK_SHARE stand more than the
//   band above the water level. Read on the raster's pixels, not the build's
//   grid, so the decision is the same at every grid; no reach inside the
//   edge, so a narrow pier is read like a wide one. The band is half the
//   coarsest level's vertical tolerance (pierBandM): a deck above it is
//   land at every level (docs/SHAPES.md, The land outline and the
//   waterline). Where the mapped pier's pixels show the water (its rim, the
//   map lying off the survey), the build draws the water there, as the
//   survey says, inside the land, as at any shore; each held pier lists how
//   many of its pixels do (water_pixels).
// And, for a pier reaching past the outline, the map extract must hold it
// (its record, extract-record.mjs): past the extract's polygon what stands
// on it is not in the map.
//
// The place's land is then its outline and those piers (landOf): every
// cell it meets is built, its ground the survey there, the water round it
// drawn as at any shore (the outside of the land is the sea, a skirt down
// to it from the land's edge).
//
// A pier not held, one mapped as a line or a point (no area), one with no
// pixel of the survey in it, or one past the extract is not given a height:
// it is listed with why and left as it was (a water cell holding it is
// refused, sea-area.mjs; in a built cell it is the water). Only with a
// water level: without one every cell built is meshed as the survey, piers
// and all, and the outline alone is the land.

import { ClipType, combine, difference, intersect } from "./booleans.mjs";
import { buildingOnLand } from "./building-rules.mjs";
import { readExtractRecord } from "./extract-record.mjs";
import { farLevelSettings } from "./far-levels.mjs";
import { area, bounds, boundsOverlap, canonicalMultiPolygon, clipLine, distanceToLine, lineLength, pointInMultiPolygon } from "./geometry.mjs";
import { placeClip, placeWater } from "./place.mjs";
import { metresPerDegree } from "./projection.mjs";
import { LEVELS } from "./slice.mjs";
import { levelsOutlineShiftM, surveyGaps } from "./survey-gaps.mjs";
import { loadPlaceTerrain } from "./terrain-raster.mjs";
import { createTerrainSurface } from "./terrain-surface.mjs";
import { compareSourceKeys, invariant, round3 } from "./util.mjs";

const PIER_VALUES = ["pier", "jetty", "quay"];
// A pier's key, and behind a lifecycle prefix (a disused or ruined pier is
// still mapped where it stands; whether its deck is there is the survey's
// to say).
const PIER_KEYS = ["man_made", ...["disused", "abandoned", "ruins", "demolished", "was"].map((p) => `${p}:man_made`)];

/** A pier's tag as the map has it ("man_made=pier", "disused:man_made=jetty"), or null: not a pier. */
export const pierTag = (tags) => {
  const key = PIER_KEYS.find((k) => PIER_VALUES.includes(tags[k]));
  return key ? `${key}=${tags[key]}` : null;
};

// Fit against all mapped pier areas, independently of which decks the survey holds.
export function mappedSupport(features) {
  const piers = features.filter((f) => f.area && pierTag(f.tags));
  return (footprint) => {
    const on = piers.filter((f) => buildingOnLand(footprint, f.area)).map((f) => f.source_key);
    if (on.length > 1) return { error: `its outline's centroid lies in ${on.length} of the map's piers (${on.join(", ")}): what it stands on cannot be told` };
    return { stands_on: on[0] ?? "ground" };
  };
}

/** Half the coarsest level's vertical tolerance (docs/SHAPES.md: levels 1 to 4, far_levels' entries). */
export const pierBandM = (farLevels) => Math.max(LEVELS[1].vertical_tolerance_m, ...[0, 1, 2, 3].map((k) => farLevelSettings(farLevels, k).vertical_tolerance_m)) / 2;

// Two shapes (plan, to the millimetre) touch where their boundaries come
// within half a millimetre: a point where they do, or null.
const TOUCH_M = 0.0005;
function touchAt(a, b) {
  const [ba, bb] = [bounds(a), bounds(b)];
  const grown = { min_x: bb.min_x - TOUCH_M, min_y: bb.min_y - TOUCH_M, max_x: bb.max_x + TOUCH_M, max_y: bb.max_y + TOUCH_M };
  if (!boundsOverlap(ba, grown)) return null;
  for (const [from, to] of [[a, b], [b, a]]) {
    const box = bounds(to);
    const rings = to.flat().map((ring) => [...ring, ring[0]]);
    for (const p of from.flat(2)) {
      if (p[0] < box.min_x - TOUCH_M || p[0] > box.max_x + TOUCH_M || p[1] < box.min_y - TOUCH_M || p[1] > box.max_y + TOUCH_M) continue;
      if (rings.some((ring) => distanceToLine(p, ring) <= TOUCH_M)) return p;
    }
  }
  return null;
}
// Whether a pier (a point or a line, as mapped; an area to the millimetre)
// lies in a plan multipolygon: a point in it, a line with length in it, an
// area with area in it or touching it (on its side or a corner).
function meets(feature, shape, area_) {
  const box = bounds(shape);
  if (feature.point) return pointInMultiPolygon(feature.point, shape);
  if (area_) return touchAt(area_, shape) != null || (boundsOverlap(bounds(area_), box) && area(intersect(area_, shape)) > 0);
  return feature.line?.length >= 2 && boundsOverlap(bounds([[feature.line]]), box) && clipLine(feature.line, shape).some((piece) => lineLength(piece) > 0);
}

/**
 * The share of a pier's survey pixels off the outline that must show its
 * deck: a majority (the owner confirmed it, 2026-11-26). Measured on 40
 * readings of 36 piers on four rasters of one survey (two waterfronts,
 * 2026-11-26; 4 readings wholly inside an outline, not the rule's), those
 * the survey check passes: every decision is the same for any share from
 * 0.26 to 0.93 (the held piers' shares off the outline 0.93 to 1, the
 * others' 0 to 0.26); read on the whole mapped area instead, one refused
 * pier read 0.30 (0.18 off the outline), so the half is not fitted to them.
 */
export const PIER_DECK_SHARE = 0.5;
// Under a square millimetre of a pier off a polygon (the outline, the
// extract's) is the rounding of its outline to the millimetre, not the pier.
const ROUNDING_M2 = 1e-6;

// Whether the survey holds a pier's area (the file's comment): the survey
// check on the pier, the deck share on its part off the outline (`off`:
// what it would add to the land; its pixels on the land are the land's,
// never its deck). survey: { surface (vertexElevation, extent),
// pixelsIn(shape) -> [height or null], pixelM }. Returns { held, why?,
// pixels, water_pixels, at? }.
function surveyHolds(key, shape, off, { survey, gridM, water, bandM, projection, outlineShiftM }) {
  const b = bounds(shape);
  const gaps = surveyGaps({ surface: survey.surface, gridM, cells: [{ code: key, rect: [b.min_x, b.min_y, b.max_x, b.max_y] }], clip: shape, water, projection, outlineShiftM });
  const missing = gaps.land.reduce((n, g) => n + g.count, 0);
  if (missing) {
    const at = gaps.land[0].at;
    const [w, s, e, n] = survey.surface.extent ?? [-Infinity, -Infinity, Infinity, Infinity];
    const m = gaps.marginM;
    if (b.min_x - m < w || b.min_y - m < s || b.max_x + m > e || b.max_y + m > n) {
      return { held: false, why: `outside the fetched terrain: the pier and the ${round3(m)} m round it reach past the raster's edge (the raster ends at plan ${[w, s, e, n].map(round3).join(", ")}), so the survey under it was not fetched; ${missing} survey vertices the build would mesh for it have no data, the first at plan ${at.join(", ")}`, survey_gaps: missing, at };
    }
    return { held: false, why: `the survey has no data at ${missing} survey vertices of the pier and the ${round3(m)} m round it (the build's own survey check, survey-gaps.mjs), the first at plan ${at.join(", ")}: the build would refuse its land there`, survey_gaps: missing, at };
  }
  const heights = survey.pixelsIn(off);
  if (heights.length === 0) return { held: false, why: `no pixel of the survey lies in it off the outline (the raster's pixels are ${round3(survey.pixelM)} m)`, pixels: 0 };
  const deck = heights.filter((h) => h != null && h > water + bandM).length;
  const counts = { pixels: heights.length, water_pixels: heights.length - deck };
  if (deck >= PIER_DECK_SHARE * heights.length) return { held: true, ...counts };
  return { held: false, why: `the survey shows its deck on ${deck} of the ${heights.length} survey pixels in it off the outline (${round3((100 * deck) / heights.length)} %, under ${100 * PIER_DECK_SHARE} %): the rest stand within ${round3(bandM)} m of the water level (${water} m) or under it, the survey's water (a floating pier, one under a bridge, a deck the survey left out)`, ...counts };
}

/**
 * The place's piers, decided whole (docs/PLACE.md, Piers). features:
 * osm.mjs readOsmFeatures (plan metres); outline: the place's outline (plan
 * multipolygon); seaArea: the sea area (plan multipolygon) or null;
 * survey: { surface (the raster as it is at the build's grid: vertexElevation,
 * extent), pixelsIn(shape), pixelM }; gridM, water (the water level), bandM
 * (pierBandM), projection, outlineShiftM (survey-gaps.mjs); extract: the
 * map extract's record, { polygons (plan) } or { missing: path } or
 * { error } (extract-record.mjs). A pier is the place's when it meets the
 * outline (overlaps or touches it) or the sea area. A held pier that would
 * meet the land made so far (the outline, then the held piers by key) at a
 * point only, touching it without sharing a side or any area, is refused:
 * the land would meet itself at a point, through which the ground is not
 * meshed (the ground check fails there). Returns { land: [{ key, tag, area
 * (canonical, to the millimetre), pixels, water_pixels }], refused: [{ key,
 * tag, why, ... }], inside_outline: [{ key, tag, pixels, water_pixels }]:
 * those wholly inside the outline, not decided }, each by key.
 */
export function placePiers({ features, outline, seaArea = null, survey, gridM, water, bandM, projection, outlineShiftM, extract }) {
  const land = [];
  const refused = [];
  const insideOutline = [];
  const byKey = (a, b) => compareSourceKeys(a.key, b.key);
  const held = [];
  for (const feature of features) {
    const tag = pierTag(feature.tags);
    if (!tag) continue;
    const key = feature.source_key;
    let shape = null;
    let invalid = null;
    if (feature.area) {
      try {
        shape = canonicalMultiPolygon(feature.area, { label: key, round: true, validate: true });
      } catch (error) {
        invalid = error.message;
      }
    }
    const tested = shape ? feature : { ...feature, area: null, line: feature.line ?? (feature.area ? feature.area[0][0] : null) };
    if (!(meets(tested, outline, shape) || (seaArea && meets(tested, seaArea, shape)))) continue;
    if (invalid) {
      refused.push({ key, tag, why: `its area is not a valid polygon: ${invalid}` });
      continue;
    }
    if (!shape) {
      refused.push({ key, tag, why: `mapped as a ${feature.line ? "line" : "point"}: the map has no area of it to make land` });
      continue;
    }
    // Wholly inside the outline, it adds nothing to the land: not decided
    // (the outline is the land there, whatever the survey shows), but listed
    // with its pixels and how many show no deck (no pier area is drawn, so
    // nothing else would say a pier is mapped there).
    const off = difference(shape, outline);
    if (area(off) <= ROUNDING_M2) {
      const heights = survey.pixelsIn(shape);
      insideOutline.push({ key, tag, pixels: heights.length, water_pixels: heights.filter((h) => !(h != null && h > water + bandM)).length });
      continue;
    }
    // Past the outline, the extract must hold it.
    if (extract.missing) {
      refused.push({ key, tag, why: `no record of what the map extract was cut to (${extract.missing}): what stands on the pier past the outline may not be in the map` });
      continue;
    }
    if (extract.error) {
      refused.push({ key, tag, why: extract.error });
      continue;
    }
    const outside = area(difference(shape, extract.polygons));
    if (outside > ROUNDING_M2) {
      refused.push({ key, tag, why: `it runs past the map extract's edge (${round3(outside)} m² of it outside the polygon the extract was cut to): what stands on it there is not in the map; fetch the place with a sea area that takes it in`, outside_extract_m2: round3(outside) });
      continue;
    }
    const { held: holds, ...read } = surveyHolds(key, shape, off, { survey, gridM, water, bandM, projection, outlineShiftM });
    if (holds) held.push({ key, tag, area: shape, ...read });
    else refused.push({ key, tag, ...read });
  }
  // The land made so far, a held pier at a time by key: one that would
  // touch it at a point only is refused.
  let made = outline;
  for (const pier of held.sort(byKey)) {
    const at = area(intersect(pier.area, made)) > 0 ? null : touchAt(pier.area, made);
    if (at) {
      const union = combine(ClipType.Union, made, pier.area);
      if (union.length === made.length + pier.area.length) {
        refused.push({ key: pier.key, tag: pier.tag, why: `it meets the land (the outline and the piers made land) at a point only, at plan ${at.map(round3).join(", ")}: the land would meet itself there, and the ground is not meshed through a point; draw the outline to take the pier in, or off it`, at: at.map(round3) });
        continue;
      }
    }
    made = combine(ClipType.Union, made, pier.area);
    land.push(pier);
  }
  return { land: land.sort(byKey), refused: refused.sort(byKey), inside_outline: insideOutline.sort(byKey) };
}

/** The land: the outline and the held piers' areas, one multipolygon to the millimetre. */
export function landOf(outline, piers) {
  if (piers.length === 0) return outline;
  const union = piers.reduce((shape, pier) => combine(ClipType.Union, shape, pier.area), outline);
  return canonicalMultiPolygon(union, { label: "the place's land (its outline and piers)", round: true, validate: true });
}

/**
 * The place's land as every program reads it (the build, the derive steps,
 * the drive check, the suspect finder): { outline (placeClip), land (the
 * outline and the piers the survey holds; the outline alone without a
 * water level), piers ({ land, refused }: placePiers) }. features:
 * readOsmFeatures'; placePath: the place file (its extract's record lies
 * beside it). Reads the place's raster as it is.
 */
export function placeLand(place, projection, features, placePath) {
  const outline = placeClip(place, projection, { round: true, validate: true });
  if (placeWater(place) == null) return { outline, land: outline, piers: { land: [], refused: [], inside_outline: [] } };
  const raster = loadPlaceTerrain(place);
  const surface = createTerrainSurface({ raster, projection, gridM: place.terrain_grid_m });

  const seaArea = place.sea_area ? canonicalMultiPolygon([[place.sea_area.map((p) => projection.toPlan(p))]], { label: "sea_area" }) : null;
  invariant(typeof placePath === "string", "placeLand: the place file's path is required (the map extract's record lies beside it)");
  const read = readExtractRecord(placePath, place.osm);
  const extract = read.missing ? { missing: read.path } : read.error ? { error: read.error } : { polygons: read.polygons.map((polygon) => polygon.map((ring) => ring.map((p) => projection.toPlan(p)))) };
  const survey = { surface, pixelsIn: (shape) => rasterPixelsIn(raster.gridAt(...projection.toLonLat(shape[0][0][0])), projection, shape), pixelM: raster.pixelSize[1] * metresPerDegree(projection.origin.lat)[1] };
  const piers = placePiers({ features, outline, seaArea, survey, gridM: place.terrain_grid_m, water: placeWater(place), bandM: pierBandM(place.far_levels), projection, outlineShiftM: levelsOutlineShiftM(place.far_levels), extract });
  return { outline, land: landOf(outline, piers.land), piers };
}

/** The heights (null: no data) of a raster's pixels (readTerrainGrid) whose middle lies in a plan multipolygon. */
export function rasterPixelsIn(grid, projection, shape) {
  const b = bounds(shape);
  const corners = [[b.min_x, b.min_y], [b.max_x, b.min_y], [b.min_x, b.max_y], [b.max_x, b.max_y]].map((p) => projection.toLonLat(p));
  const [lon0, lon1] = [Math.min(...corners.map((p) => p[0])), Math.max(...corners.map((p) => p[0]))];
  const [lat0, lat1] = [Math.min(...corners.map((p) => p[1])), Math.max(...corners.map((p) => p[1]))];
  const out = [];
  for (let r = Math.floor((grid.top - lat1) / grid.dy) - 1; r <= Math.ceil((grid.top - lat0) / grid.dy) + 1; r += 1) {
    for (let c = Math.floor((lon0 - grid.left) / grid.dx) - 1; c <= Math.ceil((lon1 - grid.left) / grid.dx) + 1; c += 1) {
      if (!pointInMultiPolygon(projection.toPlan([grid.left + (c + 0.5) * grid.dx, grid.top - (r + 0.5) * grid.dy]), shape)) continue;
      out.push(c >= 0 && r >= 0 && c < grid.width && r < grid.height ? grid.value(c, r) : null);
    }
  }
  return out;
}
