// Measured roof heights (docs/HEIGHTS.md): the numbers a one-time derive
// step (pipeline/derive-heights.mjs) reads off a survey's point cloud for
// each building, the file it writes into the world tree, and the rules by
// which the build takes a measured height instead of the map's.
//
// The height rules read the filed measurements. A measured height is
// used when it passes the trust checks below. Every
// height the build takes from the survey, and every measurement it does not
// use, is listed with both numbers, the reason and the survey's flight date.
// No measurement fails a build, whatever it says; the build fails only on a
// heights file it cannot read as written (edited by hand, of another place,
// square, survey or method, outside the place's squares, a building in two
// files) and on a declaration with no measurement to keep the map against.

import { createHash } from "node:crypto";

import { METRES_PER_LEVEL } from "./classify.mjs";
import { requireVertical } from "./datum.mjs";
import { invariant, round3 } from "./util.mjs";

export const HEIGHTS_FILE = "roof-heights.json";
export const HEIGHTS_FORMAT = "world-harness/roof-heights";
// The heights file's version: 2 digests each outline over the map's
// lon/lat (outlineDigest); 1 digested plan x, z and is refused.
export const HEIGHTS_VERSION = 2;
// The measuring method's version: a change of how a number is read off the
// points is a new version, so a file of another one is refused, never
// misread. Version 6 stores no overhang counts (overhung_over,
// overhung_under: the overhang check is deleted, the owner 2026-12-05);
// version 5 held them, and is refused: derive the heights again. Coverage
// is read off the cells with a roof return (roof_cells).
export const METHOD_VERSION = 6;

// --- How a roof is measured (the derive step) -----------------------------
//
// From the study on the first test place (a survey with no building or
// vegetation class: roofs, trees, cranes and a bridge's parts share one
// class). Each is a chosen value, tested on that one place.

// The side of the square cells a roof is read on, in metres.
export const CELL_M = 1;
// The outline is shrunk this far inward before reading, so a wall's
// returns and a horizontal misfit of the outline (the study found the map
// about 1 m off the points) stay out of the roof; where that leaves under
// SHRINK_KEEP_SHARE of the outline, half of it; where even that leaves
// nothing, the outline as it is.
export const SHRINK_M = 1;
export const SHRINK_FALLBACK_M = 0.5;
export const SHRINK_KEEP_SHARE = 0.25;
// A roof return lies at least this far over the lowest ground of the
// outline (what is lower is ground, a car, a fence).
export const ROOF_ABOVE_GROUND_M = 1;
// The classes read as roof: never classified (0), unclassified (1),
// building (6). Ground is 2 (and 20, ignored ground); 7 and 18 are noise
// and never read; withheld points are never read. Vegetation (3, 4, 5),
// water (9) and bridge decks (17) are read as neither.
export const ROOF_CLASSES = Object.freeze([0, 1, 6]);
export const GROUND_CLASSES = Object.freeze([2, 20]);
export const NOISE_CLASSES = Object.freeze([7, 18]);
/** The share of a measurement's cells holding a roof return, read off its counts. */
export const coverageOf = (m) => round3(m.roof_cells / m.cells);
// The roof (roof_m) is the median over the cells of each cell's LOWEST
// roof return; its top (top_m) the 95th percentile of the same. The lowest
// return per cell reads a roof under a tree or a deck, where the highest
// would read the tree. The median of each cell's HIGHEST roof return
// (roof_high_m) is kept beside it: on a roof the two agree; where they do
// not, some cells' lowest returns are not the roof (below).
export const TOP_PERCENTILE = 95;
// The spread (spread_m) is read on the same returns as the roof, the
// lowest: the (100 − STEP_SHARE)th less the STEP_SHAREth percentile, so a
// level counts towards a step only where it covers at least that share of
// the outline (an eave, a porch or a corner of clutter does not). On the
// first test place, 3 m or more: 74 roofs by this; 143 by the 90th less
// the 10th of the lowest returns; 69 by that of the highest (method 1).
export const STEP_SHARE = 20;
// The middle of the roof (middle_spread_m): the 60th less the 40th
// percentile of the lowest returns, how far apart the cells round the
// median lie. On one roof they lie together; where they do not, the
// median falls between two levels and reads neither.
export const MIDDLE_LOW = 40;
export const MIDDLE_HIGH = 60;

// --- Trust: when the build uses a measured height ------------------------
//
// Each tested on one place (the first test place): of its 221 heights the
// map tags, 193 lay within 1 m of the measurement; of 59 default boxes, 3.

// Share of the outline's cells holding a roof return, at least.
export const MIN_COVERAGE = 0.8;
// Roof returns, at least.
export const MIN_ROOF_POINTS = 200;
// The outline's area, at least (m²): smaller ones are sheds and kiosks a
// few returns across, often off their outline.
export const MIN_OUTLINE_M2 = 20;
// Share of the outline's returns that are ground, under: half or more
// means the survey saw mostly ground inside it.
export const MAX_GROUND_SHARE = 0.5;
// A roof spread (spread_m) of this or more is a stepped roof: a box at one
// height cannot be it.
export const STEPPED_M = 3;
// A roof at two levels: the median of the highest returns this far from
// that of the lowest, or the middle of the roof spanning this much. The
// typical roof is then not one roof (a small outline on a slope reading
// ground clutter on its low half, eaves over a lower level): not trusted.
// On the first test place it catches 67 of 301 roofs, 10 of them among the
// 44 the build drew with the survey's height under method 1.
export const TWO_LEVELS_M = 1;
// A measured roof under this is not trusted: a carport, a shelter or the
// clutter on the ground under an open roof reads so, just over the
// ROOF_ABOVE_GROUND_M a roof return must clear (27 of the first test
// place's 299 roofs; 5 of them drawn under method 1, 1 to 1.9 m).
export const MIN_ROOF_M = 2;

// --- Precedence -----------------------------------------------------------

// A trusted measurement within this of the map's height (tag or levels)
// leaves the map's: the map is not overridden for noise.
export const MAP_TOLERANCE_M = 1;
// The lowest outline ground the build reads, this far off the ground the
// measurement was read on, means the terrain changed under it: the
// measurement is not used.
export const GROUND_MOVED_M = 0.5;

/**
 * A digest of a building's outline (plan, as the build reads it) over the
 * map's [lon, lat] (heights file version 2): each point through the place's
 * `projection` to 7 decimals, the map's own (OpenStreetMap's; the build's
 * millimetre rounding of the plan, under 1e-8°, is undone), each ring
 * started at its least point, holes and polygons in the order of their
 * text. So it changes with any change of the map's outline, and never with
 * the place's origin or projection, whose plan order the build's own
 * canonical rings follow.
 */
export function outlineDigest(footprint, projection) {
  invariant(projection?.toLonLat, "outlineDigest: the place's projection (the digest is over the outline's lon/lat)");
  const ringText = (ring) => {
    const points = ring.map((p) => projection.toLonLat(p).map((v) => v.toFixed(7)));
    const least = (a, b) => Number(a[0]) - Number(b[0]) || Number(a[1]) - Number(b[1]);
    const k = points.reduce((best, q, i) => (least(q, points[best]) < 0 ? i : best), 0);
    return [...points.slice(k), ...points.slice(0, k)].map((q) => q.join(",")).join(";");
  };
  const text = footprint.map(([outer, ...holes]) => [ringText(outer), ...holes.map(ringText).sort()].join("|")).sort().join("||");
  return `sha256:${createHash("sha256").update(text).digest("hex").slice(0, 32)}`;
}

/** The flags of a measurement (the derive step writes them; the build reads the numbers). */
export function measurementFlags(m) {
  const flags = [];
  if (m.roof_m == null) flags.push("no_roof");
  if (m.spread_m != null && m.spread_m >= STEPPED_M) flags.push("stepped");
  if (twoLevels(m)) flags.push("two_levels");
  if (m.roof_m != null && m.roof_m < MIN_ROOF_M) flags.push("low_roof");
  if (coverageOf(m) < MIN_COVERAGE) flags.push("low_coverage");
  if (m.roof_points < MIN_ROOF_POINTS) flags.push("few_points");
  if (m.ground_share != null && m.ground_share >= MAX_GROUND_SHARE) flags.push("mostly_ground");
  if (m.outline_m2 < MIN_OUTLINE_M2) flags.push("tiny_outline");
  if (m.unchecked_sources.length) flags.push("unchecked_source");
  return flags;
}

// Whether a measured roof is at two levels (TWO_LEVELS_M).
const twoLevels = (m) => m.roof_m != null && (Math.abs(m.roof_high_m - m.roof_m) > TWO_LEVELS_M || m.middle_spread_m > TWO_LEVELS_M);
const pct = (v) => `${round3(v * 100)} %`;
/**
 * The trust checks a measurement fails, in words (the spread apart: a
 * stepped roof has its own rule). Empty when it passes.
 */
export function trustFailures(m) {
  const out = [];
  if (m.roof_m == null) out.push("no roof measured (no roof return over its lowest ground + 1 m)");
  if (m.unchecked_sources.length) out.push(`measured with points of ${m.unchecked_sources.join(", ")}, whose ground could not be checked against the terrain (too few ground returns on the place): its heights may be on another datum`);
  if (twoLevels(m)) out.push(`a roof at two levels: the median of its cells' lowest returns ${m.roof_m} m, of their highest ${m.roof_high_m} m, its middle spanning ${m.middle_spread_m} m (either more than ${TWO_LEVELS_M} m apart: the typical roof reads neither level)`);
  if (m.roof_m != null && m.roof_m < MIN_ROOF_M) out.push(`a roof of ${m.roof_m} m, under ${MIN_ROOF_M} m (a carport, a shelter or clutter on the ground reads so)`);
  if (coverageOf(m) < MIN_COVERAGE) out.push(`coverage ${pct(coverageOf(m))} of its cells, under ${pct(MIN_COVERAGE)}`);
  if (m.roof_points < MIN_ROOF_POINTS) out.push(`${m.roof_points} roof returns, under ${MIN_ROOF_POINTS}`);
  if (m.outline_m2 < MIN_OUTLINE_M2) out.push(`a tiny outline (${m.outline_m2} m², under ${MIN_OUTLINE_M2})`);
  if (m.ground_share != null && m.ground_share >= MAX_GROUND_SHARE) out.push(`mostly ground inside the outline (${pct(m.ground_share)} of its returns)`);
  return out;
}

// A map date (start_date, opening_date) as the days it may stand for:
// YYYY, YYYY-MM or YYYY-MM-DD; anything else (~1940, 1940s, C19, before
// 1950) is not read.
function dateSpan(value) {
  const m = /^(\d{4})(?:-(0[1-9]|1[0-2])(?:-(0[1-9]|[12]\d|3[01]))?)?$/u.exec(String(value ?? "").trim());
  if (!m) return null;
  const [, y, mo, d] = m;
  if (d) return [`${y}-${mo}-${d}`, `${y}-${mo}-${d}`];
  if (mo) return [`${y}-${mo}-01`, `${y}-${mo}-31`];
  return [`${y}-01-01`, `${y}-12-31`];
}

/**
 * Whether the map says the building is newer than the survey: under
 * construction in the map (building=construction, any construction=*), or
 * a start_date or opening_date that may lie after the flight (a year or a
 * month holding days after it counts: the map then wins, since it cannot
 * be told). Returns the reason in words, or null. Element timestamps are
 * not read: they say when the map was edited, not when the building was
 * built.
 */
export function mapNewerThanSurvey(tags, flown) {
  if (tags.building === "construction") return "the map tags it building=construction (not finished)";
  if (tags.construction != null && tags.construction !== "no") return `the map tags it construction=${tags.construction} (not finished)`;
  for (const key of ["start_date", "opening_date"]) {
    const span = dateSpan(tags[key]);
    if (span && span[1] > flown) return `its ${key} ${tags[key]} ${span[0] > flown ? "is" : "may be"} after the survey was flown (${flown})`;
  }
  return null;
}

const mapWords = (given) => (given.height_rule === "osm_levels" ? `the map's building:levels tag (${round3(given.height_m / METRES_PER_LEVEL)} levels at ${METRES_PER_LEVEL} m) gives ${given.height_m} m`
  : given.height_rule === "default" ? `the map gives no height (the default guess is ${given.height_m} m)` : `the map's height tag gives ${given.height_m} m`);

// The reasons, in the order the build tells them apart, and in words.
export const HEIGHT_REASONS = Object.freeze({
  // The survey's height drawn:
  default_replaced: { used: "survey", words: "replaces the default guess" },
  map_differs: { used: "survey", words: `differs from the map's by more than ${MAP_TOLERANCE_M} m` },
  stepped_default: { used: "survey", words: "stepped roof, one box (no height in the map)" },
  stepped_map_under: { used: "survey", words: "stepped roof: the map's height lies under every level the survey measured" },
  // The map's height drawn, the measurement listed:
  agrees: { used: "map", words: `within ${MAP_TOLERANCE_M} m of the map's` },
  outline_changed: { used: "map", words: "the outline changed since it was measured" },
  ground_changed: { used: "map", words: "the ground under it is not the ground it was measured on" },
  reviewed: { used: "survey", words: "reviewed roof measurement replacing a default guess" },
  declared: { used: "map", words: "declared: keep the map's height" },
  mapped_height: { used: "map", words: "survey limited to default guesses, mapped height or levels kept" },
  map_newer: { used: "map", words: "the map says the building is newer than the survey" },
  not_trusted: { used: "map", words: "the measurement is not trusted" },
  stepped_map_kept: { used: "map", words: "stepped roof: the map's height kept" },
});

/**
 * Which height the build draws a building with (docs/HEIGHTS.md, The
 * precedence). given: buildingHeight(tags) ({ height_m, height_rule });
 * m: its measurement from the heights file, or null; base: the lowest
 * ground of its outline as the build reads it; surveyed: the same in the
 * survey as it is, before the ground beside buildings is corrected
 * (ground-at-buildings.mjs), as the measurement read it; digest: outlineDigest of
 * its footprint now; tags: the map's; flown: the survey's flight date
 * (YYYY-MM-DD); declared: the declaration "keep the map's height" on it
 * ({ reason, folder }), or null. Returns null without a measurement (the
 * map's height, as before), else { height_m, height_rule, used, reason,
 * survey_height_m, …, text }.
 */
export function chooseHeight({ key, given, m, base, surveyed = base, digest, tags, flown, declared = null, defaultsOnly = false }) {
  if (!m) return null;
  const survey = m.roof_m == null ? null : round3(m.ground_m + m.roof_m - base);
  const failures = trustFailures(m);
  const stepped = m.spread_m != null && m.spread_m >= STEPPED_M;
  const newer = mapNewerThanSurvey(tags, flown);
  const tagged = given.height_rule !== "default";
  // The roof's lowest level (low_level_m) over the build's own lowest ground.
  const lowLevel = m.low_level_m == null ? null : round3(m.ground_m + m.low_level_m - base);
  let reason;
  let why = "";
  if (m.outline_digest !== digest) reason = "outline_changed";
  else if (Math.abs(surveyed - m.ground_m) > GROUND_MOVED_M) {
    reason = "ground_changed";
    why = `its lowest outline ground is ${round3(surveyed)} m, the measurement's ${m.ground_m} m (more than ${GROUND_MOVED_M} m apart)`;
  } else if (declared && declared.decision !== "reviewed_roof_height") {
    reason = "declared";
    why = `${declared.folder}: ${declared.reason}`;
  } else if (newer) {
    reason = "map_newer";
    why = newer;
  } else if (failures.length) {
    // A manual reading can resolve noisy returns only on a missing height.
    // Stale outlines, changed ground, newer mapping and trusted automatic
    // readings all keep their precedence.
    const reviewed = declared?.decision === "reviewed_roof_height" && !tagged &&
      tags.height == null && tags["building:levels"] == null &&
      Number.isFinite(declared.size_m) && declared.size_m > 0;
    reason = reviewed ? "reviewed" : "not_trusted";
    why = failures.join("; ");
  } else if (defaultsOnly && tagged) {
    reason = "mapped_height";
  } else if (stepped) {
    // One-sided: a map height under the roof's lowest level is contradicted
    // by the survey; one over it may be a building newer than the survey.
    reason = !tagged ? "stepped_default" : given.height_m < lowLevel - MAP_TOLERANCE_M ? "stepped_map_under" : "stepped_map_kept";
  }
  else if (!tagged) reason = "default_replaced";
  else reason = Math.abs(survey - given.height_m) > MAP_TOLERANCE_M ? "map_differs" : "agrees";
  const { used } = HEIGHT_REASONS[reason];
  const height = reason === "reviewed" ? declared.size_m : used === "survey" ? survey : given.height_m;
  const numbers = {
    used, reason, map_height_m: given.height_m, map_rule: given.height_rule,
    survey_height_m: reason === "reviewed" ? height : survey,
    ...(reason === "reviewed" ? { automatic_height_m: survey, difference_m: round3(height - given.height_m) }
      : survey != null ? { difference_m: round3(survey - given.height_m) } : {}),
    trust_failures: failures,
    measured: { unchecked_sources: m.unchecked_sources, roof_m: m.roof_m, roof_high_m: m.roof_high_m, middle_spread_m: m.middle_spread_m, top_m: m.top_m, spread_m: m.spread_m, low_level_m: m.low_level_m, ground_m: m.ground_m, coverage: coverageOf(m), roof_points: m.roof_points, ground_share: m.ground_share, outline_m2: m.outline_m2 },
    flags: m.flags, flown, ...(declared ? { declared: { reason: declared.reason, folder: declared.folder, ...(declared.decision === "reviewed_roof_height" ? { decision: declared.decision, size_m: declared.size_m, date: declared.date } : {}) } } : {}),
  };
  const surveyWords = survey == null ? `the survey (flown ${flown}) measured no roof` : `the survey (flown ${flown}) measures its roof at ${survey} m${m.top_m != null ? `, its top at ${round3(m.ground_m + m.top_m - base)} m` : ""}${stepped ? `, its roof spreading ${m.spread_m} m` : ""}, ${round3(Math.abs(survey - given.height_m))} m ${survey >= given.height_m ? "over" : "under"} the map's`;
  const text = used === "survey"
    ? `${key}: height from the survey, ${height} m: ${HEIGHT_REASONS[reason].words}${reason === "reviewed" ? ` (${declared.folder}: ${declared.reason})` : ""}; ${mapWords(given)}; ${surveyWords}${reason === "stepped_default" ? "; drawn as one box at its typical roof" : ""}${reason === "stepped_map_under" ? `; drawn as one box at its typical roof: the map's ${given.height_m} m lies more than ${MAP_TOLERANCE_M} m under its lowest level, ${lowLevel} m (the level under a fifth of its cells)` : ""}`
    : `${key}: the map's height kept, ${given.height_m} m: ${HEIGHT_REASONS[reason].words}${why ? ` (${why})` : ""}; ${mapWords(given)}; ${surveyWords}`;
  // The building's top as the laser saw it (absolute), for the never-buried net: whatever its roof is trusted for, if the laser saw this building there: a roof on nearly all of it, not a shrub on open ground.
  const seen = m.top_m == null || coverageOf(m) < MIN_COVERAGE || declared || reason === "outline_changed" || newer ? null : round3(m.ground_m + m.top_m);
  return { height_m: height, height_rule: used === "survey" ? "survey" : given.height_rule, seen_top_m: seen, ...numbers, text };
}

// --- The heights file -------------------------------------------------------

const DAY = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/u;
const SURVEY_FIELDS = ["id", "flown", "vertical_datum", "credit"];
const BUILDING_FIELDS = ["source_key", "outline_digest", "outline_m2", "shrink_m", "cells", "ground_m", "points", "roof_points", "ground_share", "roof_cells", "roof_m", "roof_high_m", "middle_spread_m", "top_m", "spread_m", "low_level_m", "unchecked_sources", "flags"];

/** Checks a survey description ({ id, flown, vertical_datum (a datum.mjs code: NAVD88), credit }); throws naming `label`. */
export function validateSurvey(survey, label) {
  invariant(survey != null && typeof survey === "object" && SURVEY_FIELDS.every((k) => k in survey), `${label}: needs ${SURVEY_FIELDS.join(", ")}`);
  for (const k of Object.keys(survey)) invariant(SURVEY_FIELDS.includes(k), `${label}: unknown field "${k}" (a survey is ${SURVEY_FIELDS.join(", ")})`);
  invariant(typeof survey.id === "string" && survey.id.trim() !== "", `${label}.id: the survey's own name`);
  invariant(typeof survey.flown === "string" && DAY.test(survey.flown), `${label}.flown: the day it was flown, YYYY-MM-DD (the last day, for a survey flown over several)`);
  // Its heights' vertical datum as a code the harness handles (datum.mjs: NAVD88), the place's terrain's.
  requireVertical(survey.vertical_datum, `${label}.vertical_datum`);
  invariant(typeof survey.credit === "string" && survey.credit.trim() !== "", `${label}.credit: the credit line its producer asks for`);
  return survey;
}

/**
 * Checks a heights file's body (without its generated header): its format,
 * method, survey and every building's numbers; throws naming `label`.
 */
export function validateHeights(body, label) {
  invariant(body?.format === HEIGHTS_FORMAT, `${label}: not a heights file (${HEIGHTS_FORMAT})`);
  invariant(body.version !== 1, `${label}: version 1 of the heights file, its outline digests over plan x, z; this harness reads version ${HEIGHTS_VERSION} (over the map's lon/lat): derive the heights again`);
  invariant(body.version === HEIGHTS_VERSION, `${label}: version ${body.version} of the heights file; this harness reads version ${HEIGHTS_VERSION}`);
  invariant(body.method?.version === METHOD_VERSION, `${label}: measured by method version ${body.method?.version}; this harness reads version ${METHOD_VERSION}: derive the heights again`);
  validateSurvey(body.survey, `${label} survey`);
  invariant(typeof body.square === "string" && Array.isArray(body.buildings), `${label}: needs square and buildings`);
  const num = (v) => typeof v === "number" && Number.isFinite(v);
  body.buildings.forEach((b, k) => {
    const at = `${label} buildings[${k}]`;
    invariant(b != null && typeof b === "object" && Object.keys(b).sort().join() === [...BUILDING_FIELDS].sort().join(), `${at}: needs exactly ${BUILDING_FIELDS.join(", ")}`);
    invariant(typeof b.source_key === "string" && /^[nwr]\d+$/u.test(b.source_key), `${at}.source_key: a map key (w123, r45)`);
    invariant(typeof b.outline_digest === "string" && /^sha256:[0-9a-f]{32}$/u.test(b.outline_digest), `${at}.outline_digest`);
    for (const f of ["outline_m2", "shrink_m", "ground_m", "points", "roof_points", "ground_share"]) invariant(num(b[f]), `${at}.${f}: a number`);
    // The counts coverage is read off (coverageOf).
    invariant(Number.isInteger(b.cells) && b.cells >= 1, `${at}.cells: a whole number, at least 1`);
    invariant(Number.isInteger(b.roof_cells) && b.roof_cells >= 0 && b.roof_cells <= b.cells, `${at}.roof_cells: a whole number, at most its ${b.cells} cells`);
    invariant((b.roof_cells === 0) === (b.roof_m === null), `${at}: roof_cells ${b.roof_cells} with ${b.roof_m === null ? "no roof" : "a roof"} measured (a roof is measured exactly where a cell holds a roof return)`);
    const together = ["roof_m", "roof_high_m", "middle_spread_m", "top_m", "spread_m", "low_level_m"];
    for (const f of together) invariant(b[f] === null || num(b[f]), `${at}.${f}: a number or null`);
    invariant(together.every((f) => (b[f] === null) === (b.roof_m === null)), `${at}: ${together.join(", ")} are measured together`);
    invariant(Array.isArray(b.unchecked_sources) && b.unchecked_sources.every((n) => typeof n === "string" && n !== ""), `${at}.unchecked_sources: the names of the sources with a point in it whose ground could not be checked`);
    invariant(Array.isArray(b.flags) && b.flags.join() === measurementFlags(b).join(), `${at}.flags: not the flags its numbers give (${measurementFlags(b).join(", ") || "none"})`);
  });
  return body;
}
