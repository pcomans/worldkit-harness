// Measured roof heights (docs/HEIGHTS.md): the derive step reading a
// synthetic point cloud (flat roof, roof under a tree, stepped roof, an
// outline with only ground, a tiny outline, an EPT in Web Mercator beside
// LAS tiles in a made-up Transverse Mercator, noise and withheld returns);
// every trust threshold at and around its boundary; the precedence (the
// default guess always replaced, a tag kept within 1 m, a stepped roof, a
// declaration "keep the map's height", a changed outline, the map newer
// than the survey); the build's lists; the finder's three kinds; a build
// without a heights file as one before them.

import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

import { boxOnSlope, liftText } from "../pipeline/lib/buildings.mjs";
import { createAccumulator, gpsDay, percentile, readingAreas } from "../pipeline/lib/derive-heights.mjs";
import { canonicalMultiPolygon } from "../pipeline/lib/geometry.mjs";
import { lasHeader, planTransform, readEptBinary, readEpt, readLas } from "../pipeline/lib/point-cloud.mjs";
import { createProjection } from "../pipeline/lib/projection.mjs";
import { readTerrainGrid } from "../pipeline/lib/terrain-raster.mjs";
import { NO_DATA, writeGeoTiff } from "../tools/lib/terrain-pieces.mjs";
import {
  GROUND_MOVED_M, MAP_TOLERANCE_M, MAX_GROUND_SHARE, MIN_COVERAGE, MIN_OUTLINE_M2, MIN_ROOF_M, MIN_ROOF_POINTS, STEPPED_M, TWO_LEVELS_M,
  HEIGHTS_FORMAT, METHOD_VERSION, chooseHeight, coverageOf, mapNewerThanSurvey, measurementFlags, outlineDigest, trustFailures, validateHeights,
} from "../pipeline/lib/roof-heights.mjs";
import { roofSuspects } from "../pipeline/lib/suspects.mjs";
import { LEVEL0 } from "../pipeline/lib/slice.mjs";
import { loadWorldTree, readGenerated, writeHeightsFiles } from "../pipeline/lib/world-tree.mjs";
import { ORIGIN } from "./fixtures/world-place.mjs";
import { SYNTHETIC_TM, WEB_MERCATOR, gpsTimeOf, toSource, writeEpt, writeLas } from "./fixtures/point-cloud.mjs";
import { FLOWN, writeRoofPlace } from "./fixtures/roof-place.mjs";
import { EAST_CELL, EAST_GRID, ROOF_BUILDINGS, WEST_CELL, cellAt, roofsMovedOsm, squareDir } from "./fixtures/world-place.mjs";
import { temporaryDir } from "./helpers.mjs";
import { injectFaults } from "./fixtures/inject-tiles.mjs";
import { treeTiles } from "./reader.mjs";

const run = (script, args, env = process.env) => new Promise((done) => {
  execFile(process.execPath, [fileURLToPath(new URL(`../pipeline/${script}`, import.meta.url)), ...args], { env, maxBuffer: 64 * 2 ** 20 }, (error, stdout, stderr) => done({ code: error ? error.code : 0, output: `${stdout}${stderr}` }));
});

// --- Trust and precedence -----------------------------------------------------

// A measurement that passes every check, on flat ground at 10 m, its roof
// 12 m over it; and a building whose map gives 9 m by a height tag.
const GOOD = Object.freeze({ source_key: "w1", outline_digest: "sha256:0123456789abcdef0123456789abcdef", outline_m2: 100, shrink_m: 1, cells: 1000, ground_m: 10, points: 1000, roof_points: 900, ground_share: 0.1, roof_cells: 900, roof_m: 12, roof_high_m: 12.3, middle_spread_m: 0.2, top_m: 12.4, spread_m: 0.5, low_level_m: 11.8, unchecked_sources: [], flags: [] });
const measured = (over = {}) => {
  // The highest returns' median follows a roof given, unless given too.
  const m = { ...GOOD, ...(over.roof_m != null && over.roof_high_m === undefined ? { roof_high_m: over.roof_m + 0.3 } : {}), ...over };
  return { ...m, flags: measurementFlags(m) };
};
const choose = (over = {}, { tags = { building: "yes", height: "9" }, base = 10, digest = GOOD.outline_digest, declared = null, given, surveyed } = {}) => chooseHeight({
  key: "w1", given: given ?? (tags.height ? { height_m: Number(tags.height), height_rule: "osm_height" } : tags["building:levels"] ? { height_m: 3 * Number(tags["building:levels"]), height_rule: "osm_levels" } : { height_m: 6, height_rule: "default" }),
  m: measured(over), base, surveyed, digest, tags, flown: "2024-05-02", declared,
});

test("defaults only keeps mapped metres and levels, including on stepped roofs, and respects trust and declarations", () => {
  const pick = (height_rule, over = {}, declared = null) => chooseHeight({
    key: "w1", given: { height_rule, height_m: 6 }, m: measured(over),
    base: 10, digest: GOOD.outline_digest, tags: {}, flown: "2024-05-02", declared, defaultsOnly: true,
  });
  for (const over of [{}, { spread_m: STEPPED_M, low_level_m: 10 }]) {
    for (const rule of ["osm_height", "osm_levels"]) {
      const c = pick(rule, over);
      assert.deepEqual([c.reason, c.height_m, c.height_rule, c.survey_height_m], ["mapped_height", 6, rule, 12]);
    }
    assert.equal(pick("default", over).height_m, 12);
  }
  assert.equal(pick("default", { roof_cells: 2 }).reason, "not_trusted");
  assert.equal(pick("default", {}, { reason: "newer photo", folder: "example" }).reason, "declared");
});

test("trust: each threshold at its boundary and just past it", () => {
  // At the boundary the measurement is trusted (the tag 9 m, 3 m off: the survey's 12 m drawn); just past it, the map's kept, the check named.
  const cases = [
    ["coverage", { roof_cells: MIN_COVERAGE * 1000 }, { roof_cells: MIN_COVERAGE * 1000 - 1 }, /coverage 79\.9 % of its cells, under 80 %/u],
    ["roof returns", { roof_points: MIN_ROOF_POINTS }, { roof_points: MIN_ROOF_POINTS - 1 }, /199 roof returns, under 200/u],
    ["outline", { outline_m2: MIN_OUTLINE_M2 }, { outline_m2: MIN_OUTLINE_M2 - 0.01 }, /a tiny outline \(19\.99 m², under 20\)/u],
    ["ground", { ground_share: MAX_GROUND_SHARE - 0.001 }, { ground_share: MAX_GROUND_SHARE }, /mostly ground inside the outline \(50 % of its returns\)/u],
    ["two levels, the medians", { roof_high_m: 12 + TWO_LEVELS_M }, { roof_high_m: 13.001 }, /a roof at two levels: the median of its cells' lowest returns 12 m, of their highest 13\.001 m/u],
    ["two levels, the medians below", { roof_high_m: 12 - TWO_LEVELS_M }, { roof_high_m: 10.999 }, /a roof at two levels/u],
    ["two levels, the middle", { middle_spread_m: TWO_LEVELS_M }, { middle_spread_m: 1.001 }, /its middle spanning 1\.001 m/u],
    ["a source not checked", { unchecked_sources: [] }, { unchecked_sources: ["tile-x.laz"] }, /measured with points of tile-x\.laz, whose ground could not be checked against the terrain/u],
  ];
  for (const [name, at, past, why] of cases) {
    const ok = choose(at);
    assert.deepEqual([ok.used, ok.reason, ok.height_m, ok.height_rule], ["survey", "map_differs", 12, "survey"], name);
    assert.deepEqual(trustFailures(measured(at)), [], name);
    const not = choose(past);
    assert.deepEqual([not.used, not.reason, not.height_m, not.height_rule], ["map", "not_trusted", 9, "osm_height"], name);
    assert.match(not.text, why, name);
  }
  // A roof under MIN_ROOF_M: not trusted, never drawn (a 9 m tag kept).
  const low = choose({ roof_m: MIN_ROOF_M, roof_high_m: MIN_ROOF_M, top_m: MIN_ROOF_M });
  assert.deepEqual([low.used, low.reason, low.height_m], ["survey", "map_differs", MIN_ROOF_M]);
  const lower = choose({ roof_m: MIN_ROOF_M - 0.001, roof_high_m: MIN_ROOF_M, top_m: MIN_ROOF_M });
  assert.deepEqual([lower.used, lower.reason, lower.height_m], ["map", "not_trusted", 9]);
  assert.match(lower.text, /a roof of 1\.999 m, under 2 m/u);
  assert.deepEqual(measurementFlags(measured({ roof_m: 1.999 })), ["low_roof"]);
  // The spread: under STEPPED_M one roof; at it, stepped (its lowest level, 9 m, at the map's: kept).
  assert.equal(choose({ spread_m: STEPPED_M - 0.001 }).reason, "map_differs");
  assert.equal(choose({ spread_m: STEPPED_M, low_level_m: 9 }).reason, "stepped_map_kept");
  assert.deepEqual(measurementFlags(measured({ spread_m: STEPPED_M })), ["stepped"]);
  // No roof at all: not trusted, said so.
  assert.match(choose({ roof_m: null, roof_high_m: null, middle_spread_m: null, top_m: null, spread_m: null, roof_cells: 0, roof_points: 0 }).text, /no roof measured/u);
});

test("precedence: the default guess always replaced; a tag or levels kept within 1 m, replaced past it; stepped roofs; the ground moved", () => {
  // The default guess: replaced however close.
  for (const roof of [6.05, 6.5, 12]) {
    const c = choose({ roof_m: roof }, { tags: { building: "yes" } });
    assert.deepEqual([c.used, c.reason, c.height_m], ["survey", "default_replaced", roof]);
  }
  // A height tag of 9 m: 10 m (1 m off) kept, 10.001 m replaced; under it alike.
  assert.deepEqual([choose({ roof_m: 9 + MAP_TOLERANCE_M }).reason, choose({ roof_m: 9 + MAP_TOLERANCE_M }).height_m], ["agrees", 9]);
  assert.deepEqual([choose({ roof_m: 10.001 }).reason, choose({ roof_m: 10.001 }).height_m], ["map_differs", 10.001]);
  assert.deepEqual([choose({ roof_m: 8 }).reason, choose({ roof_m: 7.999 }).reason], ["agrees", "map_differs"]);
  // Levels count as the map's: 3 levels (9 m) and a roof of 9.5 m kept.
  const levels = choose({ roof_m: 9.5 }, { tags: { building: "yes", "building:levels": "3" } });
  assert.deepEqual([levels.reason, levels.height_m, levels.height_rule], ["agrees", 9, "osm_levels"]);
  // A stepped roof: the map's height kept where it has one at or over its
  // lowest level (here 8 m), the measured roof where it has none ("stepped roof, one box").
  const steppedTag = choose({ spread_m: 8, roof_m: 20, low_level_m: 8 });
  assert.deepEqual([steppedTag.used, steppedTag.reason, steppedTag.height_m], ["map", "stepped_map_kept", 9]);
  const steppedNone = choose({ spread_m: 8, roof_m: 20 }, { tags: { building: "yes" } });
  assert.deepEqual([steppedNone.used, steppedNone.reason, steppedNone.height_m], ["survey", "stepped_default", 20]);
  assert.match(steppedNone.text, /stepped roof, one box/u);
  // A stepped roof not trusted otherwise stays the map's.
  assert.equal(choose({ spread_m: 8, roof_cells: 500 }, { tags: { building: "yes" } }).reason, "not_trusted");
  // A stepped roof whose map height lies under every level the survey
  // measured over a fifth of it (its lowest level, low_level_m, less
  // MAP_TOLERANCE_M): the map's height is contradicted, the measured
  // typical roof drawn as one box. At the tolerance the map's is kept.
  const atLow = choose({ spread_m: 8, roof_m: 20, low_level_m: 9 + MAP_TOLERANCE_M });
  assert.deepEqual([atLow.used, atLow.reason, atLow.height_m], ["map", "stepped_map_kept", 9]);
  const under = choose({ spread_m: 8, roof_m: 20, low_level_m: 9 + MAP_TOLERANCE_M + 0.001 });
  assert.deepEqual([under.used, under.reason, under.height_m, under.height_rule], ["survey", "stepped_map_under", 20, "survey"]);
  assert.match(under.text, /w1: height from the survey, 20 m: stepped roof: the map's height lies under every level the survey measured; .*; drawn as one box at its typical roof: the map's 9 m lies more than 1 m under its lowest level, 10\.001 m \(the level under a fifth of its cells\)/u);
  assert.equal(under.measured.low_level_m, 10.001);
  // Below the map newer and a declaration: the same measurement keeps the map's height for either.
  const steppedUnder = { spread_m: 8, roof_m: 20, low_level_m: 9 + MAP_TOLERANCE_M + 0.001 };
  assert.equal(choose(steppedUnder, { tags: { building: "yes", height: "9", start_date: "2030" } }).reason, "map_newer");
  assert.equal(choose(steppedUnder, { declared: { reason: "a storey added since", folder: "8422/22/22/spots/building_height.w1" } }).reason, "declared");
  // Levels count as the map's height alike (3 levels, 9 m).
  assert.equal(choose({ spread_m: 8, roof_m: 20, low_level_m: 14 }, { tags: { building: "yes", "building:levels": "3" } }).reason, "stepped_map_under");
  // One-sided: a map height over the top is kept (it may be a building
  // newer than the survey; not decided here).
  assert.equal(choose({ spread_m: 8, roof_m: 12, low_level_m: 4, top_m: 12.4 }, { tags: { building: "yes", height: "40" } }).reason, "stepped_map_kept");
  // The lowest level stands where it was measured: read from the build's own lowest ground (0.4 m higher: 0.4 m less).
  assert.equal(choose({ spread_m: 8, roof_m: 20, low_level_m: 10.3 }, { base: 10.4 }).reason, "stepped_map_kept");
  assert.equal(choose({ spread_m: 8, roof_m: 20, low_level_m: 10.3 }, { base: 10 }).reason, "stepped_map_under");
  // Not trusted, or no map height: as before.
  assert.equal(choose({ spread_m: 8, roof_m: 20, low_level_m: 15, roof_cells: 500 }).reason, "not_trusted");
  assert.equal(choose({ spread_m: 8, roof_m: 20, low_level_m: 15 }, { tags: { building: "yes" } }).reason, "stepped_default");
  // The measured roof stands where it was measured: the height is drawn
  // from the build's own lowest ground (here 0.4 m higher: 0.4 m less).
  assert.equal(choose({}, { base: 10.4 }).height_m, 11.6);
  assert.equal(choose({}, { base: 10 + GROUND_MOVED_M }).reason, "map_differs");
  const moved = choose({}, { base: 10 + GROUND_MOVED_M + 0.001 });
  assert.deepEqual([moved.used, moved.reason, moved.height_m], ["map", "ground_changed", 9]);
});

test("precedence: a changed outline, a declaration and a map newer than the survey keep the map's height, each said", () => {
  const changed = choose({}, { digest: "sha256:ffffffffffffffffffffffffffffffff" });
  assert.deepEqual([changed.used, changed.reason, changed.height_m], ["map", "outline_changed", 9]);
  assert.match(changed.text, /the outline changed since it was measured/u);
  // A declaration wins over a trusted measurement 3 m off, and says its reason and folder.
  const declared = choose({}, { declared: { reason: "a storey added since", folder: "8422/22/22/spots/building_height.w1" } });
  assert.deepEqual([declared.used, declared.reason, declared.height_m, declared.declared.reason], ["map", "declared", 9, "a storey added since"]);
  assert.match(declared.text, /declared: keep the map's height \(8422\/22\/22\/spots\/building_height\.w1: a storey added since\)/u);
  // Without the declaration the same measurement is drawn.
  assert.equal(choose({}).used, "survey");
  // The map newer than the survey (flown 2024-05-02).
  for (const tags of [{ building: "construction" }, { building: "yes", construction: "apartments" }, { building: "yes", start_date: "2025" }, { building: "yes", start_date: "2024" }, { building: "yes", opening_date: "2024-06" }, { building: "yes", start_date: "2024-05-03" }]) {
    const c = choose({}, { tags });
    assert.deepEqual([c.used, c.reason, c.height_m], ["map", "map_newer", 6], JSON.stringify(tags));
  }
  for (const tags of [{ building: "yes", start_date: "2023" }, { building: "yes", start_date: "2024-04" }, { building: "yes", start_date: "2024-05-02" }, { building: "yes", start_date: "~2030" }, { building: "yes", construction: "no" }]) {
    assert.equal(mapNewerThanSurvey(tags, "2024-05-02"), null, JSON.stringify(tags));
  }
  assert.match(mapNewerThanSurvey({ start_date: "2024" }, "2024-05-02"), /may be after/u);
  assert.match(mapNewerThanSurvey({ start_date: "2030" }, "2024-05-02"), /is after/u);
  // The order: a changed outline before a declaration (the measurement is
  // not of this building); the map newer before the trust rules (said as
  // the reason the map wins, whatever the measurement's own doubts).
  assert.equal(choose({}, { digest: "sha256:ffffffffffffffffffffffffffffffff", declared: { reason: "x", folder: "f" } }).reason, "outline_changed");
  assert.equal(choose({ roof_cells: 100 }, { tags: { building: "yes", height: "9", start_date: "2030" } }).reason, "map_newer");
  // The ground moved either way: higher or lower than it was measured on.
  assert.equal(choose({}, { base: 10 - GROUND_MOVED_M - 0.001 }).reason, "ground_changed");
  assert.equal(choose({}, { base: 10 - GROUND_MOVED_M }).reason, "map_differs");
  // The ground beside a building is corrected after it was measured: the survey is still the same one.
  assert.equal(choose({}, { base: 8, surveyed: 10 }).reason, "map_differs");
  // The top the laser saw, for the never-buried net: none where it measured another building, or open ground.
  const top = (...a) => choose(...a).seen_top_m;
  assert.equal(top({ top_m: 7.5 }), 17.5);
  assert.equal(top({ top_m: 7.5, middle_spread_m: 9 }), 17.5, "whatever its roof is trusted for");
  assert.equal(top({ top_m: 7.5, ground_share: 0.6 }), 17.5, "a roof all over it, many of whose returns are called ground");
  assert.equal(top({ top_m: 7.5, roof_cells: 100 }), null, "a shrub on open ground is no roof");
  assert.equal(top({ top_m: null }), null);
  assert.equal(top({ top_m: 7.5 }, { digest: "sha256:ffffffffffffffffffffffffffffffff" }), null);
  assert.equal(top({ top_m: 7.5 }, { tags: { building: "yes", start_date: "2030" } }), null);
  assert.equal(top({ top_m: 7.5 }, { declared: { reason: "a storey added since", folder: "f" } }), null);
  // A lift of a survey height is no conflict in the map.
  const lifted = boxOnSlope({ base_elevation_m: 10, max_elevation_m: 14.8 }, { height_m: 5, height_rule: "survey" });
  assert.equal(lifted.lift.tagged, false);
  assert.match(liftText("w1", lifted.lift), /the survey's measured roof gives 5 m .*not a conflict in the map, whose height the build did not use/u);
  assert.doesNotMatch(liftText("w1", lifted.lift), /a conflict in the map's data/u);
  // No measurement: nothing to choose (the map's, as before).
  assert.equal(chooseHeight({ key: "w1", given: { height_m: 9, height_rule: "osm_height" }, m: null, base: 10, digest: "x", tags: {}, flown: "2024-05-02" }), null);
});

// --- The measuring -------------------------------------------------------------

test("the measuring: the lowest return per cell reads a roof under a tree; median, top and spread; noise never read; percentiles as numpy's", () => {
  assert.equal(percentile([1, 2, 3, 4], 50), 2.5);
  assert.equal(percentile([1, 2, 3, 4, 5], 95), 4.8);
  assert.equal(percentile([], 50), null);
  assert.equal(gpsDay(gpsTimeOf("2024-05-02")), "2024-05-02");
  const surface = { profileAlong: (a, b) => [[a[0], 10, -a[1]], [b[0], 10, -b[1]]] };
  const square = (x0, y0, x1, y1) => [[[[x0, y0], [x1, y0], [x1, y1], [x0, y1]]]];
  const [a, tiny] = readingAreas([{ key: "w1", tags: {}, footprint: square(0, 0, 10, 10) }, { key: "w2", tags: {}, footprint: square(20, 0, 22.5, 2.5) }], surface, createProjection(ORIGIN));
  assert.deepEqual([a.shrink_m, a.cells.length, a.ground_m], [1, 64, 10]);
  assert.deepEqual([tiny.shrink_m, tiny.outline_m2], [0.5, 6.25], "a tiny outline shrunk half as far");
  const acc = createAccumulator([a, tiny]);
  for (let i = 1; i < 9; i += 1) for (let j = 1; j < 9; j += 1) {
    // A roof at 12 m (2 m over the ground), the east half at 13 m.
    acc.add(i + 0.5, j + 0.5, i < 5 ? 12 : 13, 1);
    // A tree 9 m over the roof in two cells: their highest returns, never their lowest.
    if (i === 2 && j < 3) acc.add(i + 0.6, j + 0.6, 21, 1);
    // Ground and a return under the roof's threshold: counted, never roof.
    acc.add(i + 0.4, j + 0.4, 10.5, 1);
  }
  acc.add(1.5, 1.5, 10, 2);
  acc.add(99, 99, 50, 1); // outside every building
  const [m, t] = acc.measure();
  assert.deepEqual([m.roof_m, m.top_m, m.spread_m, m.roof_cells, coverageOf(m), m.roof_points, m.points], [2.5, 3, 1, 64, 1, 66, 131]);
  // Its lowest level: the STEP_SHARE-th percentile of the lowest returns (half the roof at 2 m).
  assert.equal(m.low_level_m, 2);
  assert.equal(t.low_level_m, null);
  // Read on each cell's lowest return, never its highest: every cell's
  // lowest at 2 m, its highest (a rail, a tree) at 3.5 m.
  const railed = createAccumulator([a]);
  for (let i = 1; i < 9; i += 1) for (let j = 1; j < 9; j += 1) { railed.add(i + 0.5, j + 0.5, 12, 1); railed.add(i + 0.6, j + 0.6, 13.5, 1); }
  const [r] = railed.measure();
  assert.deepEqual([r.low_level_m, r.roof_high_m], [2, 3.5]);
  assert.equal(m.ground_share, round(1 / 131));
  assert.deepEqual([t.roof_m, t.points, t.flags], [null, 0, ["no_roof", "low_coverage", "few_points", "tiny_outline"]]);
});
const round = (v) => Math.round(v * 1000) / 1000;

test("no overhang rule: a roof read clean under a tree over a quarter of it takes the survey's height; the measurement keeps no overhang counts", () => {
  const surface = { profileAlong: (a, b) => [[a[0], 10, -a[1]], [b[0], 10, -b[1]]] };
  const square = (x0, y0, x1, y1) => [[[[x0, y0], [x1, y0], [x1, y1], [x0, y1]]]];
  const [a] = readingAreas([{ key: "w1", tags: {}, footprint: square(0, 0, 10, 10) }], surface, createProjection(ORIGIN));
  // A roof 20 m over its ground (64 cells, 4 returns each: over MIN_ROOF_POINTS); a tree 9 m over it in 16 of
  // them (a quarter: over 5 %, the old overhang share, its only fault).
  const acc = createAccumulator([a]);
  for (let i = 1; i < 9; i += 1) for (let j = 1; j < 9; j += 1) {
    for (const d of [0.2, 0.4, 0.5, 0.7]) acc.add(i + d, j + 0.5, 30, 1);
    if (i <= 4 && j <= 4) acc.add(i + 0.6, j + 0.6, 39, 1);
  }
  const [m] = acc.measure();
  assert.deepEqual([m.roof_m, m.roof_high_m, m.spread_m, m.middle_spread_m, m.roof_cells], [20, 20, 0, 0, 64]);
  assert.deepEqual([m.flags, trustFailures(m)], [[], []], "nothing but the tree over it: trusted");
  assert.ok(!Object.keys(m).some((k) => /overhang|overhung/u.test(k)), `no overhang counts stored: ${Object.keys(m).join(", ")}`);
  const pick = (tags, given) => chooseHeight({ key: "w1", given, m, base: 10, digest: m.outline_digest, tags, flown: "2024-05-02" });
  // The map's height tag 31 m, more than 1 m off: the survey's 20 m drawn.
  const tagged = pick({ building: "yes", height: "31" }, { height_m: 31, height_rule: "osm_height" });
  assert.deepEqual([tagged.used, tagged.reason, tagged.height_m], ["survey", "map_differs", 20]);
  // No height in the map: the default guess replaced.
  const guessed = pick({ building: "yes" }, { height_m: 6, height_rule: "default" });
  assert.deepEqual([guessed.used, guessed.reason, guessed.height_m], ["survey", "default_replaced", 20]);
});

test("the heights file: a file measured by method version 5 refused (it holds the deleted overhang counts); the counts add up; low_level_m needed, and measured with the roof", () => {
  const b = measured();
  const body = (method, buildings) => ({ format: HEIGHTS_FORMAT, version: 2, method, survey: { id: "s", flown: FLOWN, vertical_datum: "NAVD88", credit: "c" }, square: "sq", buildings });
  assert.equal(validateHeights(body({ version: METHOD_VERSION }, [b]), "f").buildings.length, 1);
  assert.equal(METHOD_VERSION, 6);
  // A method 5 file, its overhang counts and an "overhang" flag in it: refused by its method, before any field is read.
  const five = { ...b, overhung_over: 0, overhung_under: 60, flags: ["overhang"] };
  assert.throws(() => validateHeights(body({ version: 5 }, [five]), "f"), /f: measured by method version 5; this harness reads version 6: derive the heights again/u);
  // The overhang counts in a file claiming method 6: refused by name, never read past.
  assert.throws(() => validateHeights(body({ version: METHOD_VERSION }, [{ ...b, overhung_over: 0, overhung_under: 0 }]), "f"), /needs exactly .*low_level_m, unchecked_sources, flags$/u);
  // An "overhang" flag is no flag its numbers give.
  assert.throws(() => validateHeights(body({ version: METHOD_VERSION }, [{ ...b, flags: ["overhang"] }]), "f"), /flags: not the flags its numbers give \(none\)/u);
  // The counts: whole numbers, the roof's within the outline's, none without a roof.
  const ok = (over) => validateHeights(body({ version: METHOD_VERSION }, [measured(over)]), "f");
  assert.throws(() => ok({ roof_cells: 1001 }), /roof_cells: a whole number, at most its 1000 cells/u);
  assert.throws(() => ok({ roof_cells: 0 }), /roof_cells 0 with a roof measured/u);
  const { low_level_m: _, ...without } = b;
  assert.throws(() => validateHeights(body({ version: METHOD_VERSION }, [without]), "f"), /needs exactly .*low_level_m/u);
  assert.throws(() => validateHeights(body({ version: METHOD_VERSION }, [{ ...b, low_level_m: null }]), "f"), /are measured together/u);
  assert.throws(() => validateHeights(body({ version: METHOD_VERSION }, [{ ...b, low_level_m: "11.8" }]), "f"), /low_level_m: a number or null/u);
});

test("the point files: LAS with its WKT in a VLR or an EVLR, a binary EPT; Web Mercator taken to the plan within 5 mm of proj4", async () => {
  const dir = temporaryDir();
  const projection = createProjection(ORIGIN);
  const gps = gpsTimeOf(FLOWN);
  const plan = [{ east: 10, north: 20, z: 5, cls: 1, gps }, { east: -30.5, north: 40.25, z: 6, cls: 2, gps, withheld: true }, { east: 300, north: -200, z: 7, cls: 7, gps }];
  for (const evlr of [false, true]) {
    const path = join(dir, `t${evlr}.las`);
    writeLas(path, toSource(plan, projection, SYNTHETIC_TM), { wkt: SYNTHETIC_TM, evlr });
    const h = lasHeader(readFileSync(path), path);
    assert.deepEqual([h.version, h.format, h.length, h.count, h.wkt, h.compressed, h.adjustedGps], ["1.4", 6, 30, 3, SYNTHETIC_TM, false, true]);
    const read = [];
    let t;
    await readLas(path, (header) => {
      t = planTransform(header.wkt, "WGS 84", projection, { min: [header.min[0] - 1, header.min[1] - 1], max: [header.max[0] + 1, header.max[1] + 1] });
      return (p) => read.push({ ...p, plan: [...t.toPlan(p.x, p.y, [0, 0])] });
    });
    assert.deepEqual(read.map((p) => [p.cls, p.withheld, p.z, p.gps === gps]), [[1, false, 5, true], [2, true, 6, true], [7, false, 7, true]]);
    read.forEach((p, k) => assert.ok(Math.hypot(p.plan[0] - plan[k].east, p.plan[1] - plan[k].north) < 0.012, JSON.stringify(p)));
  }
  // EPT: the same points in Web Mercator, where a metre is not a metre
  // (1 / cos 40°): read as the plan it came from, not as metres from it.
  writeEpt(join(dir, "ept"), toSource(plan, projection, WEB_MERCATOR));
  const ept = readEpt(join(dir, "ept", "ept.json"));
  const t = planTransform(ept.srs.wkt, "WGS 84", projection, { min: ept.bounds.slice(0, 2), max: ept.bounds.slice(3, 5) });
  assert.ok(t.error_m <= 0.005);
  const got = [];
  for (const node of readdirSync(join(dir, "ept", "ept-data")).sort()) readEptBinary(join(dir, "ept", "ept-data", node), ept, (p) => got.push({ cls: p.cls, withheld: p.withheld, z: p.z, plan: [...t.toPlan(p.x, p.y, [0, 0])] }));
  assert.deepEqual(got.map((p) => [p.cls, p.withheld, p.z]), [[1, false, 5], [2, true, 6], [7, false, 7]]);
  got.forEach((p, k) => assert.ok(Math.hypot(p.plan[0] - plan[k].east, p.plan[1] - plan[k].north) < 0.012, JSON.stringify(p)));
  // Read as the made-up TM instead, it lands kilometres away: the
  // coordinate system is the file's, not a guess.
  const wrong = planTransform(SYNTHETIC_TM, "WGS 84", projection, { min: ept.bounds.slice(0, 2), max: ept.bounds.slice(3, 5) });
  assert.ok(Math.hypot(...wrong.toPlan(...toSource([plan[0]], projection, WEB_MERCATOR).map((p) => [p.x, p.y])[0], [0, 0])) > 1000);
});

// --- End to end -------------------------------------------------------------------

// Every building's drawn height (T0 tiles of the world tree, tests/reader.mjs) by its key, read by
// the box its footprint's middle lies in.
function drawnHeights(out) {
  const heights = {};
  for (const tile of treeTiles(out, { projection: createProjection(ORIGIN) })) {
    for (const b of tile.buildings) {
      const ring = b.rings[0];
      const [x, n] = [ring.reduce((s, p) => s + p[0], 0) / ring.length, -ring.reduce((s, p) => s + p[1], 0) / ring.length];
      const hit = ROOF_BUILDINGS.find(({ box }) => x > box[0] && x < box[2] && n > box[1] && n < box[3]);
      if (hit) heights[`w${hit.id}`] = Math.round((b.top_m - b.base_m - LEVEL0.vertical_tolerance_m) * 10) / 10;
    }
  }
  return heights;
}
// Every file under a folder, relative path → bytes.
function filesUnder(dir) {
  const out = new Map();
  const walk = (d) => {
    for (const name of readdirSync(d).sort()) {
      const p = join(d, name);
      if (statSync(p).isDirectory()) walk(p);
      else out.set(relative(dir, p), readFileSync(p));
    }
  };
  walk(dir);
  return out;
}
const heightsFiles = (root) => [...filesUnder(root).keys()].filter((p) => p.endsWith("roof-heights.json")).sort();
const writeDeclaration = (root, cell, key, decision) => {
  const d = join(squareDir(root, cell), "spots", `building_height.${key}`);
  mkdirSync(d, { recursive: true });
  writeFileSync(join(d, "decision.json"), JSON.stringify({ spot: `building_height:${key}`, ...decision }, null, 1));
};

test("first measurements initialize an empty or new local world, never repair a selection", async () => {
  const dir = temporaryDir();
  const { place, points, survey } = writeRoofPlace(dir);
  const recipe = JSON.parse(readFileSync(place));
  const expected = { format: "world-harness/world-frame", version: 1, place: recipe.id, origin: recipe.origin };
  const measure = (args = [], shared = "") => run("derive-heights.mjs", [place, points, `--survey=${survey}`, ...args], { ...process.env, WK_WORLD_ROOT: shared });
  const shared = join(dir, "shared");
  mkdirSync(shared);
  const link = join(dir, "link");
  symlinkSync(shared, link);
  for (const result of [await measure([`--world=${link}/`]), await measure([`--world=${shared}`], dir)]) {
    assert.notEqual(result.code, 0, result.output);
    assert.match(result.output, /no frame.json/u);
    assert.deepEqual(readdirSync(shared), []);
  }
  for (const world of ["empty", "fresh"]) {
    const root = join(dir, world);
    if (world === "empty") mkdirSync(root);
    writeFileSync(place, JSON.stringify({ ...recipe, world }));
    const derived = await measure();
    assert.equal(derived.code, 0, derived.output);
    const selection = join(root, "selections", recipe.id);
    const frame = join(selection, "frame.json");
    assert.deepEqual(JSON.parse(readFileSync(frame)), expected);
    assert.equal(heightsFiles(selection).length, 2);
  }
  const frame = join(dir, "fresh", "selections", recipe.id, "frame.json");
  rmSync(frame);
  const missing = await measure();
  assert.notEqual(missing.code, 0);
  assert.ok(missing.output.includes(JSON.stringify(expected)), missing.output);
  assert.ok(!existsSync(frame));
  for (const changed of [{ place: "another" }, { origin: { ...recipe.origin, lon: 1 } }]) {
    const wrong = JSON.stringify({ ...expected, ...changed });
    writeFileSync(frame, wrong);
    const mismatch = await measure();
    assert.notEqual(mismatch.code, 0);
    assert.match(mismatch.output, /expected selection|is not the place's/u);
    assert.equal(readFileSync(frame, "utf8"), wrong);
  }
});

test("end to end: derived from LAS tiles and an EPT, the same bytes twice, filed by square; drawn by the precedence; listed on the console, in todo.json and the tree; the finder's three kinds", { timeout: 300_000 }, async () => {
  const dir = temporaryDir();
  const a = join(dir, "a");
  const { place, root, points, survey, counts } = writeRoofPlace(a);
  const derived = await run("derive-heights.mjs", [place, points, `--survey=${survey}`]);
  assert.equal(derived.code, 0, derived.output);
  assert.match(derived.output, /2 LAS\/LAZ tiles, an EPT of 2 nodes/u);
  assert.match(derived.output, /90 withheld or noise, 2240 EPT points inside a tile read/u);
  assert.match(derived.output, /its dated points taken 2024-05-02 to 2024-05-02/u);
  assert.match(derived.output, /14 buildings measured, 13 with a roof; .*; not measured, no return of the survey inside them \(outside what it covers\): w9/u);
  assert.match(derived.output, /each source's ground against the terrain: 3 checked/u);
  // One file per square holding buildings: the east cell's, the west cell's.
  assert.deepEqual(heightsFiles(join(root,"selections/world-test")), [join(squareDir("", WEST_CELL), "roof-heights.json"), join(squareDir("", EAST_CELL), "roof-heights.json")].sort());
  const east = readGenerated(join(squareDir(join(root,"selections/world-test"), EAST_CELL), "roof-heights.json"));
  const west = readGenerated(join(squareDir(join(root,"selections/world-test"), WEST_CELL), "roof-heights.json"));
  validateHeights(east, "east");
  assert.deepEqual([east.square, east.survey.flown, east.method.version, east.checks.point_days], [EAST_CELL, FLOWN, 6, [FLOWN, FLOWN]]);
  const m = Object.fromEntries([...east.buildings, ...west.buildings].map((b) => [b.source_key, b]));
  const near = (v, want, at) => assert.ok(Math.abs(v - want) < 0.02, `${at}: ${v}, not ${want}`);
  near(m.w50.roof_m, 9, "flat roof");
  assert.equal(m.w50.roof_points, counts.w50, "w50 read once: its EPT copy inside tile a not read again, its noise and withheld returns never");
  assert.deepEqual(m.w50.flags, []);
  near(m.w51.roof_m, 8.5, "roof under a small tree");
  assert.deepEqual(m.w51.flags, []);
  near(m.w52.roof_m, 10, "roof under a big tree");
  assert.deepEqual(m.w52.flags, [], "the tree is over the roof: the lowest returns, the roof's, do not step; nothing else is wrong with it");
  near(m.w52.roof_high_m, 10, "the tree over a quarter of its cells: their highest returns' median still the roof");
  // At two levels: the median of its lowest returns falls between them.
  assert.deepEqual([m.w62.roof_high_m, m.w62.flags], [8, ["stepped", "two_levels"]]);
  assert.ok(Math.abs(m.w62.roof_m - 8) > 1 && m.w62.middle_spread_m > 1, JSON.stringify(m.w62));
  assert.deepEqual([m.w63.roof_m, m.w63.flags], [1.6, ["low_roof"]]);
  assert.deepEqual([m.w53.roof_m, m.w53.roof_high_m, m.w53.middle_spread_m, m.w53.spread_m, m.w53.flags], [12, 12, 0, 8, ["stepped"]]);
  // The lowest level each stepped roof holds over a fifth of it: w53's and w54's 4 m; a flat roof's is the roof.
  near(m.w53.low_level_m, 4, "w53's lowest level");
  near(m.w54.low_level_m, 4, "w54's lowest level (its 2 levels' 6 m lies over it: kept)");
  near(m.w50.low_level_m, 9, "a flat roof's lowest level");
  assert.deepEqual([m.w55.roof_m, m.w55.ground_share, m.w55.flags], [null, 1, ["no_roof", "low_coverage", "few_points", "mostly_ground"]]);
  assert.deepEqual(m.w56.flags, ["few_points", "tiny_outline"]);
  near(m.w61.roof_m, 7.5, "the west building, from the EPT (Web Mercator)");
  assert.ok(m.w61.roof_cells === m.w61.cells && m.w61.roof_points === counts.w61);
  assert.equal(m.w9, undefined, "no return inside it: no measurement");
  // The same bytes again.
  const once = filesUnder(root);
  assert.equal((await run("derive-heights.mjs", [place, points, `--survey=${survey}`])).code, 0);
  assert.deepEqual(filesUnder(root), once);

  // The place declares w58's map height kept; w59's outline is moved after it was measured.
  writeDeclaration(root, EAST_CELL, "w58", { decision: "keep_map_height", reason: "a storey added after the survey", date: "2026-01-02" });
  writeFileSync(join(a, "place.osm"), roofsMovedOsm());
  const out = join(a, "out");
  const built = await run("build-slice.mjs", [place, out, "--grade"]);
  assert.equal(built.code, 0, built.output.slice(-3000));
  assert.match(built.output, /building heights measured by the survey \(SYNTHETIC_SURVEY_A, flown 2024-05-02; 2 heights files; todo\.json building_heights and the tree's cell lists\): 13 of the place's 13 buildings measured; 5 drawn with the survey's height \(3 replaces the default guess, 1 differs from the map's by more than 1 m, 1 stepped roof, one box \(no height in the map\)\); 8 with the map's kept \(1 within 1 m of the map's, 1 the outline changed since it was measured, 1 declared: keep the map's height, 1 the map says the building is newer than the survey, 3 the measurement is not trusted, 1 stepped roof: the map's height kept\); 1 measured but not drawn now: w56 \(no longer a building of the place in the map\)/u);
  assert.match(built.output, /\n {2}w51: height from the survey, 8\.5 m: differs from the map's by more than 1 m; the map's height tag gives 6 m; the survey \(flown 2024-05-02\) measures its roof at 8\.5 m/u);
  assert.match(built.output, /\n {2}w58: the map's height kept, 20 m: declared: keep the map's height \([^)]*building_height\.w58: a storey added after the survey\); the map's height tag gives 20 m; the survey \(flown 2024-05-02\) measures its roof at 14 m/u);
  const todo = JSON.parse(readFileSync(join(out, "todo.json"), "utf8"));
  const why = Object.fromEntries(todo.building_heights.buildings.map((h) => [h.source_key, [h.used, h.reason]]));
  assert.deepEqual(why, {
    w50: ["survey", "default_replaced"], w51: ["survey", "map_differs"], w52: ["survey", "default_replaced"], w53: ["survey", "stepped_default"], w54: ["map", "stepped_map_kept"], w55: ["map", "not_trusted"],
    w57: ["map", "agrees"], w58: ["map", "declared"], w59: ["map", "outline_changed"], w60: ["map", "map_newer"], w61: ["survey", "default_replaced"], w62: ["map", "not_trusted"], w63: ["map", "not_trusted"],
  });
  for (const h of todo.building_heights.buildings) assert.ok(h.flown === FLOWN && Number.isFinite(h.map_height_m) && "survey_height_m" in h && h.text.includes(h.source_key), JSON.stringify(h));
  assert.deepEqual(todo.building_heights.measured_not_drawn.map((m) => [m.source_key, m.why]), [["w56", "no longer a building of the place in the map"]]);
  assert.match(todo.building_heights.buildings.find((h) => h.source_key === "w62").text, /the measurement is not trusted \(a roof at two levels/u);
  assert.match(todo.building_heights.buildings.find((h) => h.source_key === "w63").text, /the measurement is not trusted \(a roof of 1\.6 m, under 2 m/u);
  // Drawn: the survey's where it is used, the map's elsewhere.
  assert.deepEqual(drawnHeights(out), { w50: 9, w51: 8.5, w52: 10, w53: 12, w54: 6, w55: 6, w57: 10, w58: 20, w59: 6, w60: 6, w61: 7.5, w62: 6, w63: 6 });
  // The tree's lists: each cell the buildings it touches, the survey once; the summaries count by reason.
  const eastList = readGenerated(join(squareDir(join(root,"selections/world-test"), EAST_CELL), "open.json"));
  assert.equal(eastList.survey.id, "SYNTHETIC_SURVEY_A");
  assert.deepEqual(eastList.building_heights.map((h) => h.source_key), ["w50", "w51", "w52", "w53", "w54", "w55", "w57", "w58", "w59", "w60", "w62", "w63"]);
  assert.deepEqual(readGenerated(join(squareDir(join(root,"selections/world-test"), WEST_CELL), "open.json")).building_heights.map((h) => [h.source_key, h.used, h.filed_here]), [["w61", "survey", true]]);
  const top = readGenerated(join(root, "selections/world-test/summary.json"));
  assert.deepEqual(top.height_counts, { from_survey: { default_replaced: 3, map_differs: 1, stepped_default: 1 }, map_kept: { agrees: 1, outline_changed: 1, declared: 1, map_newer: 1, not_trusted: 3, stepped_map_kept: 1 } });
  assert.equal(top.heights_not_listed, undefined);
  const md = readFileSync(join(squareDir(join(root,"selections/world-test"), EAST_CELL), "open.md"), "utf8");
  assert.match(md, /## Building heights measured by the survey\n\nSurvey: SYNTHETIC_SURVEY_A, flown 2024-05-02/u);
  assert.match(md, /### Heights taken from the survey: 4\n/u);
  assert.match(md, /\| `w53` \| stepped roof, one box \(no height in the map\) \| 6 \| default guess \| 12 \| 6 \| stepped \|/u);
  // Every measurement not used, in words too: those not trusted among them.
  for (const key of ["w55", "w62", "w63"]) assert.match(md, new RegExp(`\\n- ${key}: the map's height kept, 6 m: the measurement is not trusted \\(`, "u"), key);

  // The finder: map and survey apart by more than 3 m (explained where
  // the build drew the survey's or a declaration keeps the map's; a flag
  // where the map's is drawn against a measurement not trusted, of a
  // building the map says is newer, or of a stepped roof; not measured
  // where the outline changed); no roof in the survey (a flag); a stepped
  // roof (ranked where the measurement is trusted, a flag where not). No
  // height difference for the survey's heights.
  const found = await run("suspects.mjs", [place, out]);
  assert.equal(found.code, 0, found.output);
  assert.match(found.output, /the build measured 13 roofs with the survey SYNTHETIC_SURVEY_A \(flown 2024-05-02; todo\.json building_heights\): 5 drawn with the survey's height/u);
  const list = JSON.parse(readFileSync(join(out, "suspects.json"), "utf8"));
  const roofs = list.suspects.filter((s) => s.family === "roofs").flatMap((s) => s.members.map((mem) => [mem.kind, mem.reason.split(":")[0], s.class, mem.measured, !!mem.flag, s.explained_by?.kind ?? null])).sort();
  assert.deepEqual(roofs, [
    ["map_survey_disagree", "w52", "explained", true, false, "survey"],
    ["map_survey_disagree", "w53", "explained", true, false, "survey"],
    ["map_survey_disagree", "w54", "ranked", false, true, null],
    ["map_survey_disagree", "w58", "explained", true, false, "decision"],
    ["map_survey_disagree", "w59", "ranked", false, false, null],
    ["map_survey_disagree", "w60", "ranked", false, true, null],
    ["map_survey_disagree", "w63", "ranked", false, true, null],
    ["stepped_roof", "w53", "ranked", false, true, null],
    ["stepped_roof", "w54", "ranked", true, false, null],
    ["stepped_roof", "w62", "ranked", false, true, null],
    ["survey_no_roof", "w55", "ranked", false, true, null],
  ]);
  const w54 = list.suspects.find((s) => s.members.some((mem) => mem.kind === "map_survey_disagree" && mem.reason.startsWith("w54")));
  assert.match(w54.members.find((mem) => mem.reason.startsWith("w54")).reason, /w54: the map gives 6 m \(its levels × 3 m\), the survey measured 12 m \(flown 2024-05-02\): 6 m apart; the build draws the map's 6 m \(stepped roof: the map's height kept\)/u);
  const reasonOf = (kind, key) => list.suspects.flatMap((s) => s.members).find((mem) => mem.kind === kind && mem.reason.startsWith(`${key}:`)).reason;
  assert.match(reasonOf("map_survey_disagree", "w54"), /a stepped roof: its typical level is not the building's height: worth a look, not known to be a fault$/u);
  assert.match(reasonOf("map_survey_disagree", "w60"), /the map says the building is newer than the survey: worth a look, not known to be a fault$/u);
  assert.match(reasonOf("stepped_roof", "w62"), /the build did not trust the measurement \(a roof at two levels/u);
  assert.match(reasonOf("map_survey_disagree", "w59"), /so its size is not a measurement of the building now$/u);
  assert.ok(!list.suspects.some((s) => s.kind === "building_height_differs"), "the survey's heights are the build's own, not differences");
  // A survey height drawn other than the build's list says (w50 drawn 2 m
  // taller in the tiles), or dropped from the list (w50 again, in a second
  // copy): a difference, ranked.
  const taller = join(a, "taller");
  cpSync(out, taller, { recursive: true });
  assert.deepEqual(injectFaults(taller, [{ op: "height", x: 34, z: -108, dh: 2 }], createProjection(ORIGIN)).map((f) => f.moved), [1]);
  assert.equal((await run("suspects.mjs", [place, taller, "--signals=2"])).code, 0);
  const differs = JSON.parse(readFileSync(join(taller, "suspects.json"), "utf8")).suspects.filter((s) => s.kind === "building_height_differs");
  assert.deepEqual(differs.map((s) => [s.class, s.members.length]), [["ranked", 1]]);
  // Drawn 11 m (the tiles' 0.03 m at level 0 less, as the finder reads them).
  assert.match(differs[0].members[0].reason, /^w50 is drawn 10\.97 m high; the build's list gives the survey's measured 9 m \(todo\.json building_heights\)$/u);
  const silent = join(a, "silent");
  cpSync(out, silent, { recursive: true });
  writeFileSync(join(silent, "todo.json"), JSON.stringify({ ...todo, building_heights: { ...todo.building_heights, buildings: todo.building_heights.buildings.filter((h) => h.source_key !== "w50") } }));
  assert.equal((await run("suspects.mjs", [place, silent, "--signals=2"])).code, 0);
  const hidden = JSON.parse(readFileSync(join(silent, "suspects.json"), "utf8"));
  assert.deepEqual(hidden.suspects.filter((s) => s.kind === "building_height_differs").flatMap((s) => s.members.map((mem) => mem.reason.split(" ")[0])), ["w50"]);
});

test("the tree's rules: a hand-edited heights file, a stale declaration, a declaration in another spot's folder, one without a reason; the derive refusing another datum or another day", { timeout: 300_000 }, async () => {
  const dir = temporaryDir();
  const a = join(dir, "a");
  const { place, root, points, survey } = writeRoofPlace(a);
  assert.equal((await run("derive-heights.mjs", [place, points, `--survey=${survey}`])).code, 0);
  const file = join(squareDir(join(root,"selections/world-test"), EAST_CELL), "roof-heights.json");
  const good = readFileSync(file, "utf8");
  // A hand edit: the build fails, naming the file.
  writeFileSync(file, good.replace('"roof_m": 9,', '"roof_m": 19,'));
  const edited = await run("build-slice.mjs", [place, join(a, "out"), "--grade"]);
  assert.notEqual(edited.code, 0);
  assert.match(edited.output, /fails the build: .*roof-heights\.json was edited by hand \(its digest does not match\): a heights file is written by the derive step only/u);
  // ... and the derive step will not overwrite it.
  const over = await run("derive-heights.mjs", [place, points, `--survey=${survey}`]);
  assert.notEqual(over.code, 0);
  assert.match(over.output, /fails: .*roof-heights\.json was edited by hand/u);
  // Every heights file edited: nothing to use, each named, no crash.
  const westFile = join(squareDir(join(root,"selections/world-test"), WEST_CELL), "roof-heights.json");
  const westGood = readFileSync(westFile, "utf8");
  writeFileSync(westFile, westGood.replace('"roof_m": 7.5,', '"roof_m": 8.5,'));
  const both = await run("build-slice.mjs", [place, join(a, "out"), "--grade"]);
  assert.notEqual(both.code, 0);
  assert.equal(both.output.match(/fails the build: [^\n]*roof-heights\.json was edited by hand/gu)?.length, 2, both.output.slice(-2000));
  assert.doesNotMatch(both.output, /TypeError|building heights measured by the survey/u);
  writeFileSync(westFile, westGood);
  writeFileSync(file, good);
  // A declaration on a building with no measurement (w9: none): stale, the build fails.
  writeDeclaration(root, EAST_CELL, "w9", { decision: "keep_map_height", reason: "a shed" });
  const stale = await run("build-slice.mjs", [place, join(a, "out"), "--grade"]);
  assert.notEqual(stale.code, 0);
  assert.match(stale.output, /fails the build: the folder .*building_height\.w9: its declaration "keep the map's height" is on w9, which has no measurement/u);
  rmSync(join(squareDir(root, EAST_CELL), "spots", "building_height.w9"), { recursive: true });
  // keep_map_height in a spot's folder, an accept in a height folder, a declaration without its reason: refused when the tree is read.
  for (const [key, decision, why] of [
    ["w50", { decision: "accept", reason: "x" }, /a building's height folder holds "decision": "keep_map_height"/u],
    ["w50", { decision: "keep_map_height" }, /"keep_map_height" needs a reason/u],
  ]) {
    writeDeclaration(root, EAST_CELL, key, decision);
    assert.throws(() => loadWorldTree(root, { origin: ORIGIN, placeId: "world-test", placeCells: [EAST_CELL, WEST_CELL] }), why);
    rmSync(join(squareDir(root, EAST_CELL), "spots", `building_height.${key}`), { recursive: true });
  }
  const spot = join(squareDir(root, EAST_CELL), "spots", "retaining_wall.w4");
  writeFileSync(join(spot, "decision.json"), JSON.stringify({ spot: "retaining_wall:w4", decision: "keep_map_height", reason: "x" }));
  assert.throws(() => loadWorldTree(root, { origin: ORIGIN, placeId: "world-test", placeCells: [EAST_CELL, WEST_CELL] }), /"keep_map_height" is a building's decision, in its folder building_height\.<its map key>/u);
  rmSync(join(spot, "decision.json"));
  // A declaration filed in another square than its building's: the build names the right one.
  writeDeclaration(root, WEST_CELL, "w50", { decision: "keep_map_height", reason: "x" });
  const misfiled = await run("build-slice.mjs", [place, join(a, "out"), "--grade"]);
  assert.notEqual(misfiled.code, 0);
  assert.match(misfiled.output, new RegExp(`the folder .*building_height\\.w50 is in the wrong square: building_height:w50's fixed geometry lies in the cell square ${EAST_CELL}; move it to [^ ]*building_height\\.w50`, "u"));
  rmSync(join(squareDir(root, WEST_CELL), "spots", "building_height.w50"), { recursive: true });

  // Heights files the build will not take, each written whole by the derive
  // step's own writer (their digests hold): w50 measured in the west cell's
  // file too; a file of another place in the east cell's parent square; a
  // file in a square outside the place. Each fails the build, named.
  const eastBody = readGenerated(file);
  const westBody = readGenerated(join(squareDir(join(root,"selections/world-test"), WEST_CELL), "roof-heights.json"));
  const area6 = "15/27307/23665";
  const far = cellAt([5000, 5000]);
  const placeSquares = new Set([WEST_CELL, area6, far]);
  assert.deepEqual(writeHeightsFiles(join(root,"selections/world-test"), [{ ...westBody, buildings: [...westBody.buildings, eastBody.buildings.find((b) => b.source_key === "w50")] }, { ...westBody, square: area6, place: "another-place", buildings: [] }, { ...westBody, square: far }], { placeSquares }).failures, []);
  const refused = await run("build-slice.mjs", [place, join(a, "out"), "--grade"]);
  assert.notEqual(refused.code, 0);
  assert.match(refused.output, /fails the build: [^\n]*roof-heights\.json: w50 is measured in [^\n]*roof-heights\.json too: derive the heights again/u);
  assert.match(refused.output, /fails the build: [^\n]*roof-heights\.json: the heights of the place "another-place", not "world-test"/u);
  assert.match(refused.output, new RegExp(`fails the build: ${squareDir("", far)}/roof-heights\\.json: a heights file outside this place's squares`, "u"));
  assert.doesNotMatch(refused.output, /w61 is measured in/u, "the file outside the place is named, never read (its w61 is no second measurement)");
  // The derive step writes the place's files again and clears the place's
  // squares of any other (the parent square's); one outside the place it
  // leaves (not this place's to clear), so the build still names it.
  const again = await run("derive-heights.mjs", [place, points, `--survey=${survey}`]);
  assert.equal(again.code, 0, again.output);
  assert.match(again.output, new RegExp(`removed from 1 square left with no building: ${area6}`, "u"));
  assert.deepEqual(heightsFiles(join(root,"selections/world-test")), [join(squareDir("", far), "roof-heights.json"), join(squareDir("", WEST_CELL), "roof-heights.json"), join(squareDir("", EAST_CELL), "roof-heights.json")].sort());
  rmSync(join(squareDir(join(root,"selections/world-test"), far), "roof-heights.json"));

  // The survey 1 m off the terrain's datum; its EPT alone 30 m off beside
  // good tiles (the pooled ground passes; the EPT's own does not); a fifth
  // of the EPT's points 1.6 m off (its median passes; its spread does not);
  // a flight on another day: nothing written.
  const cases = [
    [{ shift: 1 }, /the survey's ground lies 0\.998 m off the place's terrain .*nothing is written/u],
    [{ eptShift: 30 }, /the ground of EPT lies 29\.99\d m off the place's terrain \(median of \d+; 5th to 95th percentile .*nothing is written/u],
    // Its EPT 30 m off with 30 ground returns on the place: too few for a
    // sample of 20 (one in 50), so every one is checked: refused.
    [{ eptShift: 30, eptGround: 30 }, /the ground of EPT lies (29\.99\d|30) m off the place's terrain \(median of (2\d|30);/u],
    [{ eptShift: (k) => (k % 5 === 0 ? 1.6 : 0) }, /the ground of EPT lies -?0\.00\d m off the place's terrain \(median of \d+; 5th to 95th percentile -?0\.00\d to 1\.59\d m\).*within 1\.5 m/u],
    [{ flown: "2024-05-09" }, /the survey says it was flown on 2024-05-09; its dated points were taken from 2024-05-02 to 2024-05-02/u],
  ];
  for (const [n, [opts, why]] of cases.entries()) {
    const b = join(dir, `b${n}`);
    const p = writeRoofPlace(b, opts);
    const refused = await run("derive-heights.mjs", [p.place, p.points, `--survey=${p.survey}`]);
    assert.notEqual(refused.code, 0);
    assert.match(refused.output, why);
    assert.deepEqual(heightsFiles(p.root), []);
  }
});

// The terrain must hold every building the place draws, whole: one that
// runs past the raster's edge is refused before a point is read, named,
// with how far it runs past which edge; a refusal, not a stack trace.
test("a building the terrain does not hold whole is refused, named with how far it runs past the raster's edge, before any point is read", { timeout: 300_000 }, async () => {
  const dir = temporaryDir();
  const { place, root, points, survey } = writeRoofPlace(dir);
  const tif = join(dir, JSON.parse(readFileSync(place, "utf8")).terrain);
  const grid = readTerrainGrid(tif);
  // The raster cut 3 m inside w61's west side (x = -100), on its own pixels.
  const [cutLon] = createProjection(ORIGIN).toLonLat([-97, 0]);
  const c0 = Math.ceil((cutLon - grid.left) / grid.dx);
  const width = grid.width - c0;
  const values = new Float32Array(width * grid.height);
  for (let r = 0; r < grid.height; r += 1) for (let c = 0; c < width; c += 1) values[r * width + c] = grid.value(c0 + c, r) ?? NO_DATA;
  writeGeoTiff(tif, { width, height: grid.height, left: grid.left + c0 * grid.dx, top: grid.top, dx: grid.dx, dy: grid.dy, values });
  const refused = await run("derive-heights.mjs", [place, points, `--survey=${survey}`]);
  assert.notEqual(refused.code, 0);
  // The raster's pixels are 4 m: its west edge falls at -96.
  assert.match(refused.output, /fails: the terrain raster does not hold the ground of 1 building the place draws .*: w61: no terrain at east -10\d, north 1\d\d \(lon -?\d+\.\d+, lat -?\d+\.\d+\); its outline spans east -99\.998 to -86\.002, north 101\.996 to 113\.999, reaching 3\.998 m past its west edge \(the raster: east -96 to 480, north -460 to 460\)/u);
  assert.doesNotMatch(refused.output, /^\s+at /mu, "no stack trace");
  assert.doesNotMatch(refused.output, /points read|nodes read/u, "refused before the survey is read");
  assert.deepEqual(heightsFiles(join(root,"selections/world-test")), []);
});

test("a source too thin to check: its EPT 30 m off with 5 ground returns on the place is not checked, and the building measured with its points not trusted, named in the heights file and the build's list, never drawn", { timeout: 300_000 }, async () => {
  const dir = temporaryDir();
  const { place, root, points, survey } = writeRoofPlace(join(dir, "a"), { eptShift: 30, eptGround: 5 });
  const derived = await run("derive-heights.mjs", [place, points, `--survey=${survey}`]);
  assert.equal(derived.code, 0, derived.output);
  assert.match(derived.output, /not checked, too few ground returns on the place: EPT \([0-5]\)/u);
  assert.match(derived.output, /unchecked_source 1/u);
  const west = readGenerated(join(squareDir(join(root,"selections/world-test"), WEST_CELL), "roof-heights.json"));
  const w61 = west.buildings.find((b) => b.source_key === "w61");
  assert.deepEqual([w61.unchecked_sources, w61.flags.includes("unchecked_source")], [["EPT"], true]);
  assert.ok(Math.abs(w61.roof_m - 37.5) < 0.02, "its roof read 30 m too high: why it must not be drawn");
  const epts = west.checks.ground.sources.find((g) => g.source === "EPT");
  assert.deepEqual([epts.checked, epts.every_return], [false, true]);
  // The tiles' buildings are not touched by it (w50's EPT copy lies in a tile and is not read, its points on the tile's edge included).
  const east = readGenerated(join(squareDir(join(root,"selections/world-test"), EAST_CELL), "roof-heights.json"));
  assert.ok(east.buildings.every((b) => b.unchecked_sources.length === 0));
  const out = join(dir, "a", "out");
  const built = await run("build-slice.mjs", [place, out, "--grade"]);
  assert.equal(built.code, 0, built.output.slice(-2000));
  const h = JSON.parse(readFileSync(join(out, "todo.json"), "utf8")).building_heights.buildings.find((e) => e.source_key === "w61");
  assert.deepEqual([h.used, h.reason, h.measured.unchecked_sources], ["map", "not_trusted", ["EPT"]]);
  assert.match(h.trust_failures.join("; "), /measured with points of EPT, whose ground could not be checked against the terrain/u);
  assert.match(built.output, /\n {2}w61: the map's height kept, 6 m: the measurement is not trusted \(measured with points of EPT/u);
  assert.equal(drawnHeights(out).w61, 6);
});

test("without a heights file the build is as before: no new field in todo.json or the tree's lists; heights removed, a rebuild is byte for byte a build that never had them", { timeout: 300_000 }, async () => {
  const dir = temporaryDir();
  const a = join(dir, "a");
  const { place, root, points, survey } = writeRoofPlace(a);
  const never = join(dir, "never");
  cpSync(a, never, { recursive: true });
  const plain = await run("build-slice.mjs", [join(never, "place.json"), join(never, "out"), "--grade"]);
  assert.equal(plain.code, 0, plain.output.slice(-2000));
  assert.doesNotMatch(plain.output, /building heights measured/u);
  const todo = JSON.parse(readFileSync(join(never, "out", "todo.json"), "utf8"));
  assert.equal(todo.building_heights, undefined);
  const list = readGenerated(join(squareDir(join(never, "world/selections/world-test"), EAST_CELL), "open.json"));
  assert.deepEqual([list.building_heights, list.survey], [undefined, undefined]);
  const summary = readGenerated(join(never, "world/selections/world-test", "summary.json"));
  assert.deepEqual([summary.building_heights, summary.height_counts, summary.survey], [undefined, undefined, undefined]);
  assert.doesNotMatch(readFileSync(join(never, "world/selections/world-test", "summary.md"), "utf8"), /measured by the survey/u);
  // The map's heights drawn.
  assert.deepEqual(drawnHeights(join(never, "out")), { w50: 6, w51: 6, w52: 6, w53: 6, w54: 6, w55: 6, w56: 6, w57: 10, w58: 20, w59: 6, w60: 6, w61: 6, w62: 6, w63: 6 });
  // The finder on it (in a copy): no roofs family, none of the roofs'
  // settings: its output as before the heights. (Signal 4 runs: the
  // place's bridge w5 is drawn as a deck, and the decks are signal 4's,
  // docs/DECKS.md.)
  const quiet = join(dir, "quiet");
  cpSync(never, quiet, { recursive: true });
  const found = await run("suspects.mjs", [join(quiet, "place.json"), join(quiet, "out")]);
  assert.equal(found.code, 0, found.output);
  assert.doesNotMatch(found.output, /roof heights|roofs\)|signal 4/u);
  const suspects = JSON.parse(readFileSync(join(quiet, "out", "suspects.json"), "utf8"));
  assert.deepEqual([suspects.signals, suspects.families.roofs, suspects.settings.survey_disagree_m, suspects.settings.stepped_m, suspects.settings.no_roof_coverage], [[1, 2, 3, 4, 5], undefined, undefined, undefined, undefined]);
  assert.equal(readGenerated(join(quiet, "world/selections/world-test", "suspects-summary.json")).families.roofs, undefined);
  assert.doesNotMatch(readFileSync(join(quiet, "world/selections/world-test", "suspects-summary.md"), "utf8"), /roof heights against the survey/u);
  // Asked for by name, signal 4 says it has nothing to read.
  assert.match((await run("suspects.mjs", [join(quiet, "place.json"), join(quiet, "out"), "--signals=4"])).output, /signal 4: this build lists no measured roof heights/u);
  // Derived, built, the heights files removed, built again: as never.
  assert.equal((await run("derive-heights.mjs", [place, points, `--survey=${survey}`])).code, 0);
  assert.equal((await run("build-slice.mjs", [place, join(a, "out"), "--grade"])).code, 0);
  for (const f of heightsFiles(root)) rmSync(join(root, f));
  // A cut-down build of the east grid columns without them (the east cell
  // and the third cell east of it built whole, their lists rewritten; the
  // west cell in part, its list not): their lists have none, the west's
  // still has its, and the summaries name the two cells.
  assert.equal((await run("build-slice.mjs", [place, join(a, "out"), "--grade", `--cells=${EAST_GRID.join(",")}`, `--start=${EAST_CELL}`])).code, 0);
  assert.equal(readGenerated(join(squareDir(join(root,"selections/world-test"), EAST_CELL), "open.json")).building_heights, undefined);
  assert.deepEqual(readGenerated(join(root, "selections/world-test/summary.json")).heights_not_listed, [EAST_CELL]);
  assert.match(readFileSync(join(root, "selections/world-test/summary.md"), "utf8"), new RegExp(`\\*\\*Not complete: the lists of 1 cell \\(${EAST_CELL}\\) list no measured heights`, "u"));
  assert.equal((await run("build-slice.mjs", [place, join(a, "out"), "--grade"])).code, 0);
  // Every file the build wrote, but the two that carry its times (stats.json, fit.json).
  const timed = (files) => new Map([...files].filter(([path]) => !["stats.json", "fit.json"].includes(path)));
  assert.deepEqual(timed(filesUnder(join(a, "out"))), timed(filesUnder(join(never, "out"))));
  assert.deepEqual(filesUnder(root), filesUnder(join(never, "world")));
  assert.ok(!existsSync(join(squareDir(join(root,"selections/world-test"), EAST_CELL), "roof-heights.json")));
});

test("the finder's kinds on their own: thresholds at 3 m and 20 % coverage; a measurement the build did not trust or use never a measured fault", () => {
  // A trusted measurement the build drew (explained), and the same not trusted, of a building the map says is newer, or of a stepped roof whose map height is kept (each a flag).
  const entry = (over) => ({ source_key: "w7", at: [0, 0], used: "survey", reason: "default_replaced", trust_failures: [], map_height_m: 6, map_rule: "default", survey_height_m: 9, difference_m: 3, flown: FLOWN, flags: [], measured: { roof_m: 9, top_m: 9, spread_m: 0, coverage: 0.9, roof_points: 500, ground_share: 0 }, ...over });
  const settings = { survey_disagree_m: 3, no_roof_coverage: 0.2, stepped_m: STEPPED_M, stepped_off_m: 1 };
  const kinds = (over) => roofSuspects([entry(over)], settings).map((s) => [s.kind, s.measured, !!s.flag, s.explained_by?.kind ?? null]);
  assert.deepEqual(kinds({}), [], "3 m apart: not more than 3");
  const apart = { survey_height_m: 9.01, difference_m: 3.01 };
  assert.deepEqual(kinds(apart), [["map_survey_disagree", true, false, "survey"]]);
  assert.deepEqual(kinds({ ...apart, used: "map", reason: "not_trusted", trust_failures: ["a roof at two levels"] }), [["map_survey_disagree", false, true, null]]);
  assert.deepEqual(kinds({ ...apart, used: "map", reason: "map_newer" }), [["map_survey_disagree", false, true, null]]);
  assert.deepEqual(kinds({ ...apart, used: "map", reason: "stepped_map_kept" }), [["map_survey_disagree", false, true, null]]);
  assert.deepEqual(kinds({ ...apart, used: "map", reason: "outline_changed" }), [["map_survey_disagree", false, false, null]]);
  assert.deepEqual(kinds({ ...apart, used: "map", reason: "declared", declared: { reason: "x", folder: "f" } }), [["map_survey_disagree", true, false, "decision"]]);
  assert.deepEqual(kinds({ measured: { ...entry({}).measured, coverage: 0.2 } }), [], "20 % of its cells: a roof");
  const none = roofSuspects([entry({ used: "map", reason: "not_trusted", trust_failures: ["coverage"], survey_height_m: 6, difference_m: 0, measured: { ...entry({}).measured, coverage: 0.199 } })], settings);
  assert.deepEqual(none.map((s) => [s.kind, s.measured, s.flag, s.magnitude_m]), [["survey_no_roof", false, true, 6]]);
  const stepped = (over) => ({ measured: { ...entry({}).measured, spread_m: STEPPED_M }, ...over });
  assert.deepEqual(kinds({ measured: { ...entry({}).measured, spread_m: STEPPED_M - 0.001 } }), []);
  // Drawn at its main level (the survey's 9 m): one box a building, a flag.
  assert.deepEqual(kinds(stepped({})), [["stepped_roof", false, true, null]]);
  // The survey's roof drawn over a map height under its lowest level: the difference explained by the build's
  // measured height, the stepped roof at its main level a flag, as for a stepped roof with no height in the map.
  assert.deepEqual(kinds(stepped({ ...apart, map_rule: "osm_levels", reason: "stepped_map_under" })), [["map_survey_disagree", true, false, "survey"], ["stepped_roof", false, true, null]]);
  // The map's height kept: a measured fault only more than 1 m off the main level.
  assert.deepEqual(kinds(stepped({ used: "map", reason: "stepped_map_kept", map_height_m: 8, difference_m: 1 })), [["stepped_roof", false, true, null]], "1 m off: at its main level");
  const off = roofSuspects([entry(stepped({ used: "map", reason: "stepped_map_kept", map_height_m: 7.999, difference_m: 1.001 }))], settings);
  assert.deepEqual(off.map((s) => [s.kind, s.measured, !!s.flag, s.magnitude_m]), [["stepped_roof", true, false, 1.001]]);
  assert.match(off[0].text, /drawn as one box: the build draws the map's 7\.999 m \(stepped roof: the map's height kept\), 1\.001 m off its main level$/u);
  assert.deepEqual(kinds(stepped({ used: "map", reason: "not_trusted", trust_failures: ["a roof at two levels"] })), [["stepped_roof", false, true, null]], "not trusted: worth a look only");
  assert.deepEqual(kinds(stepped({ used: "map", reason: "map_newer" })), [["stepped_roof", false, true, null]]);
});

// A building's outline digest is over the map's [lon, lat] (the projection
// design, ticket 1), not over plan x, z: so an origin or a projection
// changed later leaves a measurement matched to its building. The heights
// file is version 2; a version-1 file (its digests over plan x, z) is
// refused by name.
test("the outline digest is over lon/lat: one outline read at two origins gives one digest, another outline another; a version-1 heights file (digests over plan x, z) is refused by name", () => {
  const a = createProjection(ORIGIN);
  const b = createProjection({ lon: ORIGIN.lon + 0.013, lat: ORIGIN.lat - 0.008 });
  // A made-up outline with a courtyard, as map nodes (seven decimals),
  // planned as the build reads it (canonicalMultiPolygon, to the millimetre).
  const ring = (pts) => pts.map(([e, n]) => a.toLonLat([e, n]).map((v) => Number(v.toFixed(7))));
  const outline = [ring([[100, 100], [140, 100], [140, 130], [100, 130]]), ring([[110, 110], [110, 120], [120, 120], [120, 110]])];
  const footprintOf = (projection, rings = outline) => canonicalMultiPolygon([rings.map((r) => r.map((p) => projection.toPlan(p)))], { round: true });
  assert.notDeepEqual(footprintOf(a), footprintOf(b), "the two origins put the outline at other plan numbers");
  assert.equal(outlineDigest(footprintOf(a), a), outlineDigest(footprintOf(b), b));
  // Its rings started elsewhere, not rounded, in another plan order: the same outline.
  const turned = [[...outline[0].slice(2), ...outline[0].slice(0, 2)], [...outline[1].slice(1), outline[1][0]]];
  assert.equal(outlineDigest([turned.map((r) => r.map((p) => b.toPlan(p)))], b), outlineDigest(footprintOf(a), a));
  assert.match(outlineDigest(footprintOf(a), a), /^sha256:[0-9a-f]{32}$/u);
  const moved = [[outline[0].map(([lon, lat]) => [lon, lat + 1e-7]), outline[1]].map((r) => r.map((p) => a.toPlan(p)))];
  assert.notEqual(outlineDigest(moved, a), outlineDigest(footprintOf(a), a), "a node moved by its last decimal is another outline");
  const body = (version) => ({ format: HEIGHTS_FORMAT, version, method: { version: METHOD_VERSION }, survey: { id: "s", flown: FLOWN, vertical_datum: "NAVD88", credit: "c" }, square: "sq", buildings: [measured()] });
  assert.equal(validateHeights(body(2), "f").buildings.length, 1);
  assert.throws(() => validateHeights(body(1), "f"), /f: version 1 of the heights file, its outline digests over plan x, z; this harness reads version 2 \(over the map's lon\/lat\): derive the heights again/u);
});

test("a reviewed roof can resolve only an inconclusive measurement of an untagged building", () => {
  const declared = { decision: "reviewed_roof_height", reason: "ridge section clear of trees", date: "2026-12-13", size_m: 3.75, folder: "example" };
  const read = (tags = {}, m = { roof_cells: 2 }, extra = {}) => choose(m, { given: { height_rule: "default", height_m: 6 }, tags, declared, ...extra });
  const r = read();
  assert.deepEqual([r.reason, r.height_m, r.automatic_height_m], ["reviewed", 3.75, 12]);
  assert.match(r.text, /ridge section/);
  for (const tags of [{ height: "9" }, { "building:levels": "2" }]) assert.equal(read(tags).height_m, 6);
  assert.equal(read({}, {}).height_m, 12);
  assert.equal(read({}, undefined, { digest: "other" }).reason, "outline_changed");
  assert.equal(read({}, undefined, { base: 20 }).reason, "ground_changed");
  assert.equal(read({ start_date: "2025" }).reason, "map_newer");
});
