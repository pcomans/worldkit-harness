// Cesium's rectangle tests (Rectangle, GlobeRectangle, the planar
// Rectangle), translated to the code of ours that does each job: the
// halving grid (pipeline/lib/quad-grid.mjs: a tile is a rectangle; lineLon
// and lineLat at fractions are its subsections; tileAt finds the columns
// of a rectangle), the plan geometry
// (pipeline/lib/geometry.mjs: rectangle, bounds as the union,
// clipToConvex and boundsOverlap as the intersection), a place's box on
// whole T2 cells from points (tools/lib/fetch-plan.mjs snapToCells:
// fromCartographicArray), the writer's rectangle checks (pipeline/lib/
// tiles3d-write.mjs tileGlb: the tile's rectangle, ground on it) and the place
// projection (pipeline/lib/projection.mjs). The game's side (the frame
// across 180°, a place's box) is game/tests/cesium_maths_test.gd. Cesium's
// radians are made-up numbers and are kept (as degrees or metres where
// ours takes those); every place is made up, on the edge lines (the 180°
// line, the prime meridian, the equator).
//
// Translated from CesiumJS 1.148 (packages/core/Specs/RectangleSpec.js,
// CartographicSpec.js, MathSpec.js) and cesium-native v0.67.0
// (CesiumGeometry/test/TestRectangle.cpp, CesiumGeospatial/test/
// TestBoundingRegionBuilder.cpp): Apache License
// 2.0; sources, copyright and changes in tests/cesium/support.mjs.
// Each test's comment names what it changes from Cesium and what it leaves
// out. maths.rect-equality and maths.rect-split-at-180 are contract tests
// (no Cesium counterpart of ours).

import assert from "node:assert/strict";
import test from "node:test";

import { area, bounds, boundsOverlap, clipToConvex, rectangle } from "../pipeline/lib/geometry.mjs";
import { cellIndexOf, codeAt } from "../pipeline/lib/quad-grid.mjs";
import { createProjection, metresPerDegree } from "../pipeline/lib/projection.mjs";
import { lineLat, lineLon, rootOf, tileAt, tileBounds, tileSizeM } from "../pipeline/lib/quad-grid.mjs";
import { tileGlb } from "../pipeline/lib/tiles3d-write.mjs";
import { snapToCells } from "../tools/lib/fetch-plan.mjs";
import { flatTile } from "./cesium/make-worlds.mjs";
import { MATERIALS, groundFan, tileFrame, tileWith } from "./cesium/maths-tiles.mjs";
import { cesiumTest, near } from "./cesium/support.mjs";

const STEP = 180 / 65536;
const RS = "packages/core/Specs/RectangleSpec.js";
const BR = "cesium-native CesiumGeospatial/test/TestBoundingRegionBuilder.cpp";
const PR = "cesium-native CesiumGeometry/test/TestRectangle.cpp";
const DEG = Math.PI / 180;

/** A plan rectangle [w, s, e, n] as geometry's multipolygon. */
const rect = ([w, s, e, n]) => rectangle(w, s, e, n);
/** The intersection of two plan rectangles by clipToConvex: [w, s, e, n] and its area (0: none). */
function intersect(a, b) {
  const ring = clipToConvex(rect(a)[0][0], rect(b)[0][0]);
  if (ring.length < 3) return { box: null, area: 0 };
  const box = bounds([[ring]]);
  return { box: [box.min_x, box.min_y, box.max_x, box.max_y], area: area([[ring]]) };
}
const boxOf = (mp) => {
  const b = bounds(mp);
  return [b.min_x, b.min_y, b.max_x, b.max_y];
};

cesiumTest("maths.rect-size", `${RS}:34,45`, () => {
  // Cesium: width = east − west (2.3), height = north − south (0.5),
  // exact. Ours: a tile's sides are 180°/2^L apart both ways, and its size
  // in metres (tileSizeM, the writer's) is those degrees times the metres a
  // degree east and north at its middle latitude, on the edge tiles: the first and last
  // columns (on the 180° line), either side of the prime meridian and of
  // the equator. (Across 180° the width is the game's frame's job:
  // game/tests/cesium_maths_test.gd maths.rect-width-across-180.)
  for (const L of [14, 16, 18]) {
    const cols = 2 ** (L + 1);
    const rows = 2 ** L;
    for (const [x, y] of [[0, rows / 2], [cols - 1, rows / 2 - 1], [cols / 2 - 1, rows / 2], [cols / 2, rows / 2 - 1], [12345 % cols, 3 * (rows / 4)]]) {
      const b = tileBounds(L, x, y);
      assert.equal(b.east - b.west, 180 / 2 ** L, `${L}/${x}/${y}: width`);
      assert.equal(b.north - b.south, 180 / 2 ** L, `${L}/${x}/${y}: height`);
      const { W, H } = tileSizeM(L, y);
      const [east, north] = metresPerDegree((b.south + b.north) / 2);
      near(H, north * (b.north - b.south), 1e-9 * H, `${L}/${x}/${y}: H`);
      near(W, east * (b.east - b.west), 1e-9 * W, `${L}/${x}/${y}: W`);
    }
    assert.equal(tileBounds(L, cols - 1, 0).east, 180, `L${L}: the last column ends on 180° exactly`);
    assert.equal(tileBounds(L, 0, 0).west, -180, `L${L}: the first column starts on −180° exactly`);
  }
});

cesiumTest("maths.rect-from-points", `${RS}:108`, () => {
  // Cesium: the rectangle of four points is their extremes, exactly.
  // Ours: a place's box from points (snapToCells) is their extremes grown
  // out to whole T2 cells: points on cell edges give exactly their
  // extremes (Cesium's numbers as degrees: about the prime meridian and the
  // equator), others the cell edges at or past them (Cesium's radians as
  // degrees, made up).
  const box = snapToCells([[0,-80],[-40,120],[80,160],[120,-40]].map(pair=>pair.map(n=>n*STEP)));
  assert.deepEqual(box.clip_polygon, [[-40,-80],[120,-80],[120,160],[-40,160]].map(pair=>pair.map(n=>n*STEP)));
  assert.deepEqual([box.cells.columns, box.cells.rows], [160, 240]);
  const pts = [[0, -0.2], [-0.1, 0.3], [0.2, 0.4], [0.3, -0.1]].map(([lon, lat]) => [lon / DEG, lat / DEG]);
  const grown = snapToCells(pts);
  const [[w, s], , [e, n]] = grown.clip_polygon;
  const [minLon, maxLon] = [Math.min(...pts.map((p) => p[0])), Math.max(...pts.map((p) => p[0]))];
  const [minLat, maxLat] = [Math.min(...pts.map((p) => p[1])), Math.max(...pts.map((p) => p[1]))];
  assert.ok(w <= minLon && minLon - w < STEP, `west ${w} is the cell edge at or west of ${minLon}`);
  assert.ok(e >= maxLon && e - maxLon < STEP, `east ${e} is the cell edge at or east of ${maxLon}`);
  assert.ok(s <= minLat && minLat - s < STEP, `south ${s} is the cell edge at or south of ${minLat}`);
  assert.ok(n >= maxLat && n - maxLat < STEP, `north ${n} is the cell edge at or north of ${maxLat}`);
  for (const v of [w, s, e, n]) near(v / STEP, Math.round(v / STEP), 1e-6, `${v} on a cell edge`);
});

cesiumTest("maths.rect-out-of-range-refused", `${RS}:452,460,468,476`, () => {
  // Cesium: a rectangle with a side of 2π (west, south, east or north) is
  // refused. Ours: a place's box from points with a longitude or latitude
  // of 360° (2π) is refused by name, never a box of codes for another
  // place.
  for (const [what, pts] of [["west 360° (2π)", [[360, 10], [361, 11]]], ["east 360° (2π)", [[10, 10], [360, 11]]], ["south 360° (2π)", [[10, 360], [11, 361]]], ["north 360° (2π)", [[10, 10], [11, 360]]]]) {
    assert.throws(() => snapToCells(pts), /longitude|latitude/, what);
  }
});

cesiumTest("maths.rect-points-across-180", `${RS}:126; ${BR}:78`, () => {
  // Cesium: the rectangle of points either side of the 180° line goes the
  // short way across it ((−178°, 3°), (−179°, −4°), (178°, 3°), (179°, 4°)
  // give west 178°, east −178°), and a builder grows that way too
  // (expandToIncludePosition and expandToIncludeGlobeRectangle wrap when
  // that is shorter). Ours: a place's box from points (snapToCells): the
  // same points give a box 4° wide (1600 cells), not 358°; the corners of
  // Cesium's rectangles give its unions: a simple one kept, and with one
  // inside it unchanged; (170°, 175°) with (176°, −175°) from the west and
  // (−175°, −170°) with (175°, −176°) from the east; a crossing one with a
  // simple one west of it, east of it, and with another crossing one.
  // Left out: the builder's empty start, its first rectangles wider than
  // half the circle ((175°, 173°) and the like), and expandToIncludePosition
  // (TestBoundingRegionBuilder.cpp:14: its points span half the circle):
  // ours holds a place, never that wide.
  // :78 (not across 180°, so run before the known red's first check), Cesium's degrees (its radians (0.1, 0.2, 0.3, 0.4) as degrees, on cell edges).
  const corners = (...rects) => rects.flatMap(([w, s, e, n]) => [[w, s], [e, n]]);
  assert.deepEqual(snapToCells(corners([40,80,120,160].map(n=>n*STEP))).clip_polygon, [[40,80],[120,80],[120,160],[40,160]].map(pair=>pair.map(n=>n*STEP)), "a simple rectangle: kept");
  assert.deepEqual(snapToCells(corners([40,80,120,160].map(n=>n*STEP), [0.15, 0.25, 0.25, 0.35])).clip_polygon, [[40,80],[120,80],[120,160],[40,160]].map(pair=>pair.map(n=>n*STEP)), "one inside it: unchanged");
  const box = snapToCells([[-179, -4], [-178, 3], [179, 4], [178, 3]]);
  assert.equal(box.cells.columns, 2*Math.ceil(2/STEP), "points 2° either side of 180°: the box is 4° wide (1600 columns)");
  assert.equal(box.cells.rows, 2*Math.ceil(4/STEP));
  assert.equal(box.cells.south_west, codeAt(...cellIndexOf(-4, 178)));
  assert.equal(box.cells.north_east, codeAt(...cellIndexOf(4, -178)));
  near(box.width_m, metresPerDegree(0)[0] * box.cells.columns * STEP, 1, "width at the box's middle latitude (0°)");
  for (const [rects, [w, s, e, n], what] of [
    [[[170, -10, 175, 20], [176, -10, -175, 20]], [170, -10, -175, 20], "from the west"],
    [[[-175, -10, -170, 20], [175, -10, -176, 20]], [175, -10, -170, 20], "from the east"],
    [[[175, -10, -170, 20], [165, -20, 170, 30]], [165, -20, -170, 30], "a crossing one with a simple one west of it"],
    [[[175, -10, -170, 20], [-165, -20, -160, 30]], [175, -20, -160, 30], "a crossing one with a simple one east of it"],
    [[[175, -10, -170, 20], [170, -20, -160, 30]], [170, -20, -160, 30], "two crossing ones"],
  ]) {
    const union = snapToCells(corners(...rects));
    assert.equal(union.cells.columns, Math.ceil((e+180)/STEP)+Math.ceil((180-w)/STEP), `${what}: ${w}° to ${e}°, ${e - w + 360}° wide`);
    assert.equal(union.cells.rows, Math.ceil(n/STEP)-Math.floor(s/STEP), `${what}: rows`);
    assert.equal(union.cells.south_west, codeAt(...cellIndexOf(s, w)), `${what}: the south-west cell`);
  }
});

cesiumTest("maths.rect-intersection", `${RS}:622,692,699,706,713,720,751,758`, () => {
  // Cesium: (0.5, 0.1, 0.75, 0.9) ∩ (0, 0.25, 1, 0.8) is (0.5, 0.25,
  // 0.75, 0.8); rectangles that only touch (a corner, a side) or are apart
  // have none; an inverted one has none. Ours, in the plan (metres, Cesium's
  // numbers × 1000): clipToConvex gives the intersection (bounds within a
  // nanometre), boundsOverlap says no for rectangles that touch or are
  // apart, and for an inverted one.
  const got = intersect([500, 100, 750, 900], [0, 250, 1000, 800]);
  got.box.forEach((v, i) => near(v, [500, 250, 750, 800][i], 1e-9, `side ${i}`));
  assert.deepEqual(intersect([0, 250, 1000, 800], [500, 100, 750, 900]).box.map((v) => Math.round(v * 1e6) / 1e6), [500, 250, 750, 800], "the other order");
  assert.ok(boundsOverlap({ min_x: 500, min_y: 100, max_x: 750, max_y: 900 }, { min_x: 0, min_y: 250, max_x: 1000, max_y: 800 }));
  const A = [-900, 500, 1400, 1000];
  for (const [what, B] of [["a corner", [1400, 1000, 1500, 1100]], ["the north side", [-900, 1000, 1400, 1100]], ["the east side", [1400, 500, 1500, 1000]], ["the west side", [-1000, 500, -900, 1000]], ["apart north", [-900, 1100, 1400, 1200]], ["apart east", [1500, 500, 1600, 1000]]]) {
    for (const [a, b] of [[A, B], [B, A]]) {
      const box = (r) => ({ min_x: r[0], min_y: r[1], max_x: r[2], max_y: r[3] });
      assert.equal(boundsOverlap(box(a), box(b)), false, `touching at ${what}: no overlap`);
      assert.equal(intersect(a, b).area, 0, `touching at ${what}: no area in common`);
    }
  }
  // :706: (west, south + 0.1, east, south): north below south, no intersection either way.
  const box = (r) => ({ min_x: r[0], min_y: r[1], max_x: r[2], max_y: r[3] });
  for (const [a, b] of [[A, [-900, 600, 1400, 500]], [[-900, 600, 1400, 500], A]]) assert.equal(boundsOverlap(box(a), box(b)), false, "an inverted rectangle: no overlap");
});

cesiumTest("maths.rect-union", `${RS}:765; ${PR}:74`, () => {
  // Cesium: the union of two rectangles is their extremes, exactly, in
  // either order (one inside the other, one past it to each side, apart).
  // Ours: bounds of the two as one multipolygon (the plan's union box).
  assert.deepEqual(boxOf([...rect([0.5, 0.1, 0.75, 0.9]), ...rect([0.4, 0, 0.85, 0.8])]), [0.4, 0, 0.85, 0.9]);
  const a = [1, 2, 3, 4];
  for (const [b, want] of [[[0, 0, 10, 10], [0, 0, 10, 10]], [[1.5, 2.5, 3.5, 4.5], [1, 2, 3.5, 4.5]], [[0.5, 1.5, 2.5, 3.5], [0.5, 1.5, 3, 4]], [[10, 11, 12, 13], [1, 2, 12, 13]]]) {
    assert.deepEqual(boxOf([...rect(a), ...rect(b)]), want, `a ∪ ${b}`);
    assert.deepEqual(boxOf([...rect(b), ...rect(a)]), want, `${b} ∪ a`);
  }
});

cesiumTest("maths.rect-union-globe", `${RS}:807`, () => {
  // Cesium: the southern and the northern hemisphere's rectangles unite to
  // the globe. Ours: the grid's southern and northern level-1 rows unite to
  // (−180, −90, 180, 90), and a place's box from the two hemispheres'
  // corners is every cell of the globe.
  const tiles = [];
  for (let y = 0; y < 2; y += 1) for (let x = 0; x < 4; x += 1) tiles.push(tileBounds(1, x, y));
  const south = tiles.filter((t) => t.north === 0);
  const north = tiles.filter((t) => t.south === 0);
  assert.equal(south.length, 4);
  assert.equal(north.length, 4);
  assert.deepEqual(boxOf([...south, ...north].flatMap((t) => rect([t.west, t.south, t.east, t.north]))), [-180, -90, 180, 90]);
  const globe = snapToCells([[-180, -90], [180, 0], [-180, 0], [180, 90]]);
  assert.deepEqual(globe.clip_polygon, [[-180, -90], [180, -90], [180, 90], [-180, 90]]);
  assert.deepEqual([globe.cells.columns, globe.cells.rows], [2 ** 17, 2 ** 16]);
});

cesiumTest("maths.rect-contains", `${RS}:880`, () => {
  // Cesium: a rectangle contains its four corners and its centre (every
  // side inclusive) and not a point 0.1 (of its sides' length here) west,
  // north, south or east of it. Ours: the writer's rectangle check (tileGlb:
  // ground lies on the tile's rectangle, its sides included): ground over
  // the four corners, fanned from the centre, is written; the same ground
  // with one corner moved a tenth of a side out, in each of Cesium's four
  // ways, is refused by name. A made-up T0 tile with its south-west corner
  // on the prime meridian and the equator.
  const [L, x, y] = [18, 2 ** 18, 2 ** 17];
  const corners = ([w, s, e, n]) => [[w, s], [e, s], [e, n], [w, n]];
  assert.ok(tileWith(L, x, y, (r) => [groundFan(r, corners(r))]).length > 0, "the four corners and the centre: written");
  for (const [k, move, what] of [[0, ([w, s], d) => [w - d, s], "west of it"], [3, ([w, n], d) => [w, n + d], "north of it"], [1, ([e, s], d) => [e, s - d], "south of it"], [2, ([e, n], d) => [e + d, n], "east of it"]]) {
    const ring = (r) => corners(r).map((c, i) => (i === k ? move(c, Math.round(0.1 * (r[2] - r[0]))) : c));
    assert.throws(() => tileWith(L, x, y, (r) => [groundFan(r, ring(r))]), /lies outside the tile's rectangle/, what);
  }
});

cesiumTest("maths.rect-subsection", `${RS}:1071,1142,1176`, () => {
  // Cesium: subsection of (0, 0, 0.5, 0.5) at 0.25/0.75 is (0.125, 0.125,
  // 0.375, 0.375); at 0 it is (west, south, west, south); at 0 and 1 the
  // rectangle itself. Ours: a
  // tile's lines at fractions (lineLon, lineLat with k + f) are its
  // subsections, exactly the sides of its grandchildren at quarters (the
  // writer's and the game's tiles), on a tile with its south-west corner
  // on the prime meridian and the equator and tiles on the 180° line.
  // Left out: a zero-area rectangle's subsection (:1210): no tile of ours
  // has zero area.
  const sub = (L, x, y, [fw, fs, fe, fn]) => [lineLon(L, x + fw), lineLat(L, y + fs), lineLon(L, x + fe), lineLat(L, y + fn)];
  const t = tileBounds(2, 4, 2);
  assert.deepEqual([t.west, t.south, t.east, t.north], [0, 0, 45, 45]);
  const quarter = sub(2, 4, 2, [0.25, 0.25, 0.75, 0.75]);
  assert.deepEqual(quarter, [11.25, 11.25, 33.75, 33.75]);
  assert.deepEqual(quarter, [tileBounds(4, 17, 9).west, tileBounds(4, 17, 9).south, tileBounds(4, 18, 10).east, tileBounds(4, 18, 10).north], "the inner grandchildren's sides");
  assert.deepEqual(sub(2, 4, 2, [0, 0, 0, 0]), [t.west, t.south, t.west, t.south], "empty range: the south-west corner");
  for (const [L, x, y] of [[2, 4, 2], [2, 0, 1], [2, 7, 1], [16, 0, 40000], [16, 2 ** 17 - 1, 40000]]) {
    const b = tileBounds(L, x, y);
    assert.deepEqual(sub(L, x, y, [0, 0, 1, 1]), [b.west, b.south, b.east, b.north], `full range of ${L}/${x}/${y}`);
  }
  assert.equal(sub(2, 0, 1, [0, 0, 1, 1])[0], -180, "a tile on the 180° line starts on −180° exactly");
  assert.equal(sub(2, 7, 1, [0, 0, 1, 1])[2], 180, "and the last column ends on 180° exactly");
});

test("maths.rect-equality (a contract test: the writer takes a tile's rectangle within half a millimetre)", () => {
  // Not a translation: Cesium's GlobeRectangle equality
  // (TestGlobeRectangle.cpp:23,115) has no counterpart of ours (no
  // rectangle type with an equality); its rows are untranslated. This
  // checks the writer's own rule: it takes a tile's rectangle (plan mm)
  // only if it is the tile's under the place's projection within half a
  // millimetre (tileGlb), on each side; off by more is refused by name
  // (offsets from the tile's exact lines). A made-up T0 tile at the prime
  // meridian and the equator.
  const [L, x, y] = [18, 2 ** 18, 2 ** 17];
  const { projection, exactMm: rectMm } = tileFrame(L, x, y);
  const write = (r) => tileGlb(flatTile(0, r), { L, x, y, rectMm: r, projection, materials: MATERIALS });
  assert.ok(write([...rectMm]).length > 0, "the tile's own rectangle");
  for (let k = 0; k < 4; k += 1) {
    for (const off of [0.4, -0.4]) {
      const r = [...rectMm];
      r[k] += off;
      assert.ok(write(r).length > 0, `side ${k} off by ${off} mm: equal within half a millimetre`);
    }
    for (const off of [0.6, -0.6, 10]) {
      const r = [...rectMm];
      r[k] += off;
      assert.throws(() => write(r), /is not tile 18\//, `side ${k} off by ${off} mm: refused`);
    }
  }
});

test("maths.rect-split-at-180 (a contract test: the grid's columns of a rectangle across 180°)", () => {
  // Not a translation: Cesium's GlobeRectangle.splitAtAntiMeridian
  // (TestGlobeRectangle.cpp:49) has no counterpart of ours (no rectangle
  // type); its row is untranslated. This checks the grid's own rule: the
  // columns of a rectangle (tileAt of its sides) run without a wrap when it
  // does not cross 180°, and as two runs when it does: the east root's last
  // columns, ending on 180° exactly, and the west root's first, starting on
  // −180° exactly. The roots also part at the prime meridian, so (−10°,
  // 30°) spans both roots in one run.
  const L = 16;
  const cols = 2 ** (L + 1);
  assert.equal(rootOf(L, tileAt(L, 0, 0).x).root, "e", "the prime meridian starts the east root");
  assert.equal(rootOf(L, tileAt(L, -1e-9, 0).x).root, "w", "just west of the prime meridian: the west root");
  assert.equal(tileBounds(L, cols - 1, 0).east, 180, "the first piece ends on 180° (+π)");
  assert.equal(tileBounds(L, 0, 0).west, -180, "the second starts on −180° (−π)");
  assert.equal(rootOf(L, cols - 1).root, "e");
  assert.equal(rootOf(L, 0).root, "w");
  for (const [w, s, e, n, crosses] of [[-10, -20, 30, 40, false], [10, -20, 30, 40, false], [160, -20, -170, 40, true], [170, -20, -160, 40, true], [-10, -20, -160, 40, true]]) {
    const first = tileAt(L, w, s).x;
    const last = tileAt(L, e, n).x;
    assert.equal(first > last, crosses, `(${w}°, ${e}°) ${crosses ? "crosses" : "does not cross"} 180°`);
    if (crosses) near(cols - first + last + 1, (e - w + 360) / (180 / 2 ** L), 1, `(${w}°, ${e}°): the two runs' columns`);
  }
});

cesiumTest("maths.projection-rect-across-180", `${RS}:34,644,652,660,668,727,739,783,791,799,1246,1280,1314`, () => {
  // Cesium: a rectangle across the IDL is e − w + 2π wide; its
  // intersections with rectangles across or beside the line are Cesium's
  // expected rectangles (a tile flush on −180° included, its −π kept), ones
  // that only touch it at the line have none; its union with a rectangle,
  // or of two across the line, is the extremes the short way (one crossing,
  // the other or both); a subsection of it across, past or over the whole
  // of it is as expected. Ours: a place across 180° is projected by the
  // place projection; the same rectangles, scaled to a place, in plan
  // metres and back (the intersection by clipToConvex, the union by bounds)
  // must give the same. Scaled: the 270°-wide rectangle (45° to −45°) as
  // 179.9° to −179.9° and Cesium's 10° as 0.1° (:644..:739, :1246..:1314);
  // the unions' radians as offsets from 180° at 0.1° a radian (:783..:799).
  const P = createProjection({ lon: 179.95, lat: 0 });
  const plan = ([w, s, e, n]) => [P.toPlan([w, s])[0], P.toPlan([w, s])[1], P.toPlan([e, n])[0], P.toPlan([e, n])[1]];
  const wrap = (v) => ((((v + 180) % 360) + 360) % 360) - 180;
  const back = ([x0, y0, x1, y1]) => [...P.toLonLat([x0, y0]), ...P.toLonLat([x1, y1])].map(wrap);
  const [w, s, e, n] = plan([179.9, -0.1, -179.9, 0.1]);
  assert.ok(e - w > 0 && Math.abs(e - w - metresPerDegree(0)[0] * 0.2) < 1, `projection across 180°: 179.9° E to 179.9° W is ${e - w} m wide, not about ${(metresPerDegree(0)[0] * 0.2).toFixed(0)} m`);
  const A = [179.9, -0.1, -179.9, 0.1];
  for (const [B, want] of [[[-179.95, 0.05, -179.8, 0.15], [-179.95, 0.05, -179.9, 0.1]], [[179.8, 0.05, 179.95, 0.15], [179.9, 0.05, 179.95, 0.1]], [[179.95, 0.05, -179.95, 0.15], [179.95, 0.05, -179.95, 0.1]], [[-180, -0.45, -179.5, 0.45], [-180, -0.1, -179.9, 0.1]]]) {
    const got = intersect(plan(A), plan(B));
    back(got.box).forEach((v, i) => near(v, want[i], 1e-9, `${A} ∩ ${B}: side ${i}`));
  }
  for (const B of [[-179.9, -0.1, -179.8, 0.1], [179.8, -0.1, 179.9, 0.1]]) assert.ok(intersect(plan(A), plan(B)).area < 1e-6, `${B} touches ${A} at its side: none in common (under a square millimetre)`);
  // Unions (Cesium's radians: a longitude λ at 180° + (λ − π, into [−π, π)) · 0.1°, a latitude φ at φ · 0.1°).
  const place = ([lw, ls, le, ln]) => [wrap(180 + ((((lw % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI)) - Math.PI) * 0.1), ls * 0.1, wrap(180 + ((((le % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI)) - Math.PI) * 0.1), ln * 0.1];
  for (const [a, b, want, what] of [[[0.5, 0.1, -0.5, 0.9], [-0.85, 0, -0.4, 0.8], [0.5, 0, -0.4, 0.9], "the first crosses"], [[0.5, 0.1, 0.75, 0.9], [0.6, 0, -0.2, 0.8], [0.5, 0, -0.2, 0.9], "the second crosses"], [[0.5, 0.1, -0.4, 0.9], [0.4, 0, -0.5, 0.8], [0.4, 0, -0.4, 0.9], "both cross"]]) {
    back(boxOf([...rect(plan(place(a))), ...rect(plan(place(b)))])).forEach((v, i) => near(v, place(want)[i], 1e-9, `union, ${what}: side ${i}`));
  }
  const sub = (f0, f1) => back([w + f0 * (e - w), s, w + f1 * (e - w), n]);
  sub(0.25, 0.75).forEach((v, i) => near(v, [179.95, -0.1, -179.95, 0.1][i], 1e-9, `subsection 0.25..0.75 side ${i}`)); // :1246
  sub(0.75, 1).forEach((v, i) => near(v, [-179.95, -0.1, -179.9, 0.1][i], 1e-9, `subsection 0.75..1 side ${i}`)); // :1280
  sub(0, 1).forEach((v, i) => near(v, A[i], 1e-9, `subsection 0..1 side ${i}`)); // :1314
});
