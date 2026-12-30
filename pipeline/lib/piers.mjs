// The coverage envelope includes supported structures for selection and
// ownership. Only terrainClip determines where the ground is meshed.
import { FREEBOARD_M, pierDeck, pierSolids } from "./pier-decks.mjs";
import { ClipType, combine, difference, intersect } from "./booleans.mjs";
import { positiveMetres } from "./classify.mjs";
import { buildingOnLand } from "./building-rules.mjs";
import { readExtractRecord } from "./extract-record.mjs";
import { farLevelSettings } from "./far-levels.mjs";
import { area, bounds, boundsOverlap, canonicalMultiPolygon, clipLine, distanceToLine, lineLength, orient, pointInMultiPolygon, ribbonParts } from "./geometry.mjs";
import { placeClip, placeWater, surveyWater } from "./place.mjs";
import { metresPerDegree } from "./projection.mjs";
import { LEVELS } from "./slice.mjs";
import { NO_OPEN_WATER, withoutOpenWater } from "./uncovered-water.mjs";
import { levelsOutlineShiftM, surveyGaps, surveyMarginM } from "./survey-gaps.mjs";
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

// A pier mapped as a line is a narrow one, most often a marina's finger dock:
// it is drawn this wide where the map gives no width, and stands in the water.
export const DOCK_WIDTH_M = 2;
export const isLinePier = (feature) => feature.line?.length >= 2 && !feature.area && ["pier", "jetty"].includes(feature.tags.man_made);
const isBridge = ({ tags }) => tags.highway != null && tags.bridge != null && tags.bridge !== "no";

// The longest part of a line over the survey's water, or null: a float ends where the shore begins.
const STEP_M = 1;
function lineBetween(line, from, to) {
  const out = [];
  let s = 0;
  line.slice(1).forEach((b, i) => {
    const a = line[i], length = lineLength([a, b]);
    if (length > 0 && s + length > from && s < to) for (const at of [Math.max(from, s), Math.min(to, s + length)]) out.push([0, 1].map((k) => a[k] + ((b[k] - a[k]) * (at - s)) / length));
    s += length;
  });
  return out.filter((q, i) => i === 0 || q[0] !== out[i - 1][0] || q[1] !== out[i - 1][1]);
}
function afloat(line, width, survey, dryAbove) {
  const total = lineLength(line), n = Math.max(1, Math.round(total / Math.max(STEP_M, survey.pixelM)));
  let best = [0, 0], from = 0;
  for (let i = 0; i < n; i += 1) {
    const heights = survey.pixelsIn(ribbonParts(lineBetween(line, (total * i) / n, (total * (i + 1)) / n), width, "dock", { caps: [false, false] }).flat());
    if (!heights.length || heights.filter((h) => h != null && h > dryAbove).length * 2 > heights.length) from = i + 1;
    else if (i + 1 - from > best[1] - best[0]) best = [from, i + 1];
  }
  return best[1] ? lineBetween(line, (total * best[0]) / n, (total * best[1]) / n) : null;
}

/**
 * The decks of the piers mapped as lines: where the survey shows one, at its
 * height and off the outline, else a float on the water, unless the map says it does not float.
 * Where two overlap the first by key keeps the ground, and a mapped area's deck
 * keeps it before any. One tagged a bridge is the bridge's own deck (decks.mjs).
 */
function lineDocks(lines, decks, { outline, survey, gridM, water, threshold, bandM }) {
  const docks = [], refused = [], taken = decks.map(({ area: shape, box }) => ({ shape, box }));
  for (const feature of lines.filter((f) => !isBridge(f)).sort((a, b) => compareSourceKeys(a.source_key, b.source_key))) {
    const key = feature.source_key, tags = feature.tags, tag = pierTag(tags), width = positiveMetres(tags.width, 0.5, 20) ?? DOCK_WIDTH_M;
    const strip = (line) => ribbonParts(line, width, key, { caps: [false, false] }).reduce((all, part) => combine(ClipType.Union, all, part), []);
    const add = (shape, make) => {
      const box = bounds(shape), beside = taken.filter((o) => boundsOverlap(o.box, box)).flatMap((o) => o.shape);
      const own = onCentimetres(beside.length ? difference(shape, beside) : shape).filter((polygon) => area([polygon]) >= SPECK_M2);
      if (!own.length) return;
      const dock = make(own);
      try {
        pierSolids(dock);
      } catch (error) {
        refused.push({ key, tag, why: `what other docks leave of it is no solid: ${error.message}` });
        return;
      }
      docks.push(dock);
      taken.push({ shape: own, box });
    };
    const whole = strip(feature.line);
    if (whole.flat(2).some((p) => survey.surface.vertexElevation(...p.map((v) => Math.round(v / gridM))) == null)) {
      refused.push({ key, tag, why: "mapped as a line that reaches where the survey has no data" });
      continue;
    }
    // On the land the survey's height is as likely the ground's.
    const off = difference(whole, outline), heights = survey.pixelsIn(area(off) > SPECK_M2 ? off : whole);
    const high = tags.floating !== "yes" && pierDeck(key, off.length ? off : whole, heights, water, bandM, tags, threshold);
    // One no higher than a float over the water drawn floated on the survey's lower water.
    const deck = high && (tags.floating === "no" || high.top > water + FREEBOARD_M) ? high : null;
    const wet = deck ? null : afloat(feature.line, width, survey, high ? water + FREEBOARD_M : threshold + bandM);
    if (deck && area(off) <= SPECK_M2) refused.push({ key, tag, why: "mapped as a line inside the outline: the survey's height there may be a deck's or the ground's" });
    else if (deck) add(off, (shape) => ({ ...deck, area: shape, box: bounds(shape) }));
    else if (tags.floating === "no") refused.push({ key, tag, why: "mapped as a line that does not float, and the survey shows no deck along it: its height is not known" });
    else if (!wet) refused.push({ key, tag, why: "mapped as a line that floats, and the survey shows no water along it" });
    else add(strip(wet), (shape) => ({ ...pierDeck(key, shape, [], water, bandM, { ...tags, floating: "yes" }, threshold), evidence: "inferred: mapped as a line, no deck over the water in the survey: a float, assumed 0.6 m freeboard" }));
  }
  return { docks, refused };
}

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
// Less of a dock than this beside another is a sliver, not a dock.
const SPECK_M2 = 0.05;
// A shape with its corners on whole centimetres and no ring that crosses
// itself: corners finer than that, at a dock's bends, cross once rounded.
function onCentimetres(shape) {
  // A point on a straight edge gives a triangle without area.
  const corners = (ring) => ring.filter((p, i) => Math.abs(orient(ring.at(i - 1), p, ring[(i + 1) % ring.length])) > 1e-6);
  const snap = (of) => of.map((polygon) => polygon.filter((ring) => area([[ring]]) >= SPECK_M2).map((ring) => corners(ring.map((p) => p.map((v) => Math.round(v * 100) / 100)))));
  for (let turn = 0, last = ""; turn < 10 && JSON.stringify(shape) !== last; turn += 1) {
    last = JSON.stringify(shape);
    shape = snap(combine(ClipType.Union, snap(shape), []));
  }
  return shape;
}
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
  if (deck >= PIER_DECK_SHARE * heights.length) return { held: true, ...counts, heights };
  return { held: false, why: `the survey shows its deck on ${deck} of the ${heights.length} survey pixels in it off the outline (${round3((100 * deck) / heights.length)} %, under ${100 * PIER_DECK_SHARE} %): the rest stand within ${round3(bandM)} m of the water level (${water} m) or under it, the survey's water (a floating pier, one under a bridge, a deck the survey left out)`, ...counts };
}

// Decide complete polygons before selecting cells. land contains extensions
// of the selection envelope. decks also includes interior structures.
export function placePiers({ features, outline, seaArea = null, survey, gridM, water, surveyWater: threshold = water, bandM, projection, outlineShiftM, extract }) {
  const decks = [];
  const land = [];
  const refused = [];
  const insideOutline = [];
  const lines = [];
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
    if (isLinePier(feature)) {
      lines.push(feature);
      continue;
    }
    if (!shape) {
      refused.push({ key, tag, why: `mapped as a ${feature.line ? "line" : "point"}: the map gives no footprint` });
      continue;
    }
    const structural = tag === "man_made=pier" || tag === "man_made=jetty";
    const off = difference(shape, outline);
    if (area(off) <= ROUNDING_M2) {
      const heights = survey.pixelsIn(shape);
      const deck = structural && pierDeck(key, shape, heights, water, bandM, feature.tags, threshold);
      if (deck) decks.push(deck);
      insideOutline.push({ key, tag, pixels: heights.length, water_pixels: heights.filter((h) => !(h != null && h > threshold + bandM)).length });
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
    const floating = structural && feature.tags.floating === "yes";
    const { held: holds, heights, ...read } = surveyHolds(key, shape, off, { survey, gridM, water: threshold, bandM, projection, outlineShiftM });
    if (holds || (floating && read.pixels > 0)) {
      const deck = structural && pierDeck(key, shape, heights ?? [], water, bandM, feature.tags, threshold);
      held.push({ key, tag, area: shape, deck, pixels: read.pixels, water_pixels: read.water_pixels });
    }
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
        refused.push({ key: pier.key, tag: pier.tag, why: `it meets the land (the outline and the accepted pier extensions) at a point only, at plan ${at.map(round3).join(", ")}: the land would meet itself there, and the ground is not meshed through a point; draw the outline to take the pier in, or off it`, at: at.map(round3) });
        continue;
      }
    }
    made = combine(ClipType.Union, made, pier.area);
    if (pier.deck) decks.push(pier.deck);
    const { deck, ...extension } = pier;
    land.push(extension);
  }
  const line = lineDocks(lines, decks, { outline, survey, gridM, water, threshold, bandM });
  decks.push(...line.docks);
  refused.push(...line.refused);
  return { decks: decks.sort(byKey), land: land.sort(byKey), refused: refused.sort(byKey), inside_outline: insideOutline.sort(byKey) };
}

/** The land: the outline and the held piers' areas, one multipolygon to the millimetre. */
export function landOf(outline, piers) {
  if (piers.length === 0) return outline;
  const union = piers.reduce((shape, pier) => combine(ClipType.Union, shape, pier.area), outline);
  return canonicalMultiPolygon(union, { label: "the coverage envelope", round: true, validate: true });
}

// All derive steps use land for feature ownership. The bake uses terrainClip
// for the survey mesh and piers.decks for the independent surfaces above it.
// apart: what of the map the caller keeps out of `features`; it still says
// where water is not open, so that all find the same land.
export function placeLand(place, projection, features, placePath, apart = []) {
  const drawn = placeClip(place, projection, { round: true, validate: true });
  if (placeWater(place) == null) return { outline: drawn, terrainClip: drawn, land: drawn, piers: { decks: [], land: [], refused: [], inside_outline: [] }, openWater: NO_OPEN_WATER };
  const raster = loadPlaceTerrain(place);
  const surface = createTerrainSurface({ raster, projection, gridM: place.terrain_grid_m });

  const seaArea = place.sea_area ? canonicalMultiPolygon([[place.sea_area.map((p) => projection.toPlan(p))]], { label: "sea_area" }) : null;
  invariant(typeof placePath === "string", "placeLand: the place file's path is required (the map extract's record lies beside it)");
  const read = readExtractRecord(placePath, place.osm);
  const extract = read.missing ? { missing: read.path } : read.error ? { error: read.error } : { polygons: read.polygons.map((polygon) => polygon.map((ring) => ring.map((p) => projection.toPlan(p)))) };
  // Water the outline takes in and the survey does not cover is no land.
  const gridM = place.terrain_grid_m;
  const { outline, ...openWater } = seaArea && extract.polygons ? withoutOpenWater({
    outline: drawn, seaArea, surface, gridM, reach: extract.polygons, projection, water: surveyWater(place),
    features: [...new Set([...features, ...apart])],
    marginM: surveyMarginM({ gridM, outlineShiftM: levelsOutlineShiftM(place.far_levels) }),
  }) : { outline: drawn, ...NO_OPEN_WATER };
  const survey = { surface, pixelsIn: (shape) => rasterPixelsIn(raster.gridAt(...projection.toLonLat(shape[0][0][0])), projection, shape), pixelM: raster.pixelSize[1] * metresPerDegree(projection.origin.lat)[1] };
  const piers = placePiers({ features, outline, seaArea, survey, gridM: place.terrain_grid_m, water: placeWater(place), surveyWater: surveyWater(place), bandM: pierBandM(place.far_levels), projection, outlineShiftM: levelsOutlineShiftM(place.far_levels), extract });
  const land = landOf(outline, piers.land);
  const terrainClip = piers.decks.length ? difference(land, piers.decks.flatMap((deck) => deck.area)) : land;
  return { outline, land, terrainClip, piers, openWater };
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
