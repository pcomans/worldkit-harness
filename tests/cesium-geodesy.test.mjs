// Cesium's WGS84 and local-frame tests, translated to the writer's tile
// placement (pipeline/lib/tiles3d-write.mjs placementMatrix; docs/
// TILES3D_FORMAT.md, Node tree and placement: P = C + x·E + y·U − z·N at
// the tile's north-west corner, under 3D Tiles' y-up turn). Cesium's specs
// test its conversions at points that are not on our grid (25° E is on no
// grid line), so a reference translated from Cesium's own source
// (tests/cesium/geodesy.mjs) is first checked against the specs' values (a
// plain test: the reference is test code, not ours), and that reference
// then checks the writer at grid corners on the edge lines: the equator,
// the prime meridian, the 180° line and the poles. Made-up places only.
//
// Translated from CesiumJS 1.148 (packages/core/Specs/EllipsoidSpec.js,
// CartographicSpec.js, FixedFrameTransformsSpec.js) and cesium-native
// v0.67.0 (CesiumGeospatial/test/TestLocalHorizontalCoordinateSystem.cpp):
// Apache License 2.0; sources, copyright and changes in
// tests/cesium/support.mjs.
//
// Each case says what it changes from Cesium and what it leaves out.

import assert from "node:assert/strict";
import test from "node:test";

import { tileBounds } from "../pipeline/lib/quad-grid.mjs";
import { placementMatrix } from "../pipeline/lib/tiles3d-write.mjs";
import { EPS, cesiumTest, near, nearAll } from "./cesium/support.mjs";
import { WGS84, column, equalsEpsilon, normalCartesian, normalCartographic, toCartesian, toCartographic, yUpToZUp } from "./cesium/geodesy.mjs";

const ES = "packages/core/Specs/EllipsoidSpec.js";
const CS = "packages/core/Specs/CartographicSpec.js";
const FT = "packages/core/Specs/FixedFrameTransformsSpec.js";
const DEG = Math.PI / 180;

// The specs' values (computed by Cesium with STK Components).
const SPACE_CARTESIAN = [4582719.8827300891, -4582719.8827300882, 1725510.4250797231];
const SPACE_CARTOGRAPHIC = [-45 * DEG, 15 * DEG, 330000];
const SPACE_CARTOGRAPHIC_NORMAL = [0.68301270189221941, -0.6830127018922193, 0.25881904510252074];
const SPACE_CARTESIAN_NORMAL = [0.6829975339864266, -0.68299753398642649, 0.25889908678270795];
const SURFACE_CARTESIAN = [4094327.7921465295, 1909216.4044747739, 4487348.4088659193];
const SURFACE_CARTOGRAPHIC = [25 * DEG, 45 * DEG, 0];

/** Cesium's toEqualEpsilon for a vector: every component equalsEpsilon. */
function vecEpsilon(got, want, eps, what) {
  for (let i = 0; i < 3; i += 1) if (!equalsEpsilon(got[i], want[i], eps)) throw new Error(`${what}[${i}]: ${got[i]} not within ${eps} of ${want[i]} (got ${JSON.stringify(got)}, want ${JSON.stringify(want)})`);
}

/** The placement of tile (L, x, y) in Earth-centred coordinates: { E, U, N, C, west, north } (after the y-up turn). */
function frameOf(L, x, y) {
  const m = placementMatrix(L, x, y);
  assert.equal(m.length, 16);
  assert.deepEqual([m[3], m[7], m[11], m[15]], [0, 0, 0, 1], "an affine matrix");
  const [E, U, minusN, C] = [0, 1, 2, 3].map((k) => yUpToZUp(column(m, k)));
  const b = tileBounds(L, x, y);
  return { E, U, N: minusN.map((c) => -c), C, west: b.west * DEG, north: b.north * DEG };
}

// Grid tiles whose north-west corners sit on the edge lines (made-up, not places).
const EDGE_TILES = {
  "equator at the prime meridian": [16, 2 ** 16, 2 ** 15 - 1],
  "equator at 180° W": [16, 0, 2 ** 15 - 1],
  "equator, the last column (west of 180°)": [16, 2 ** 17 - 1, 2 ** 15 - 1],
  "north pole at the prime meridian": [16, 2 ** 16, 2 ** 16 - 1],
  "north pole at 180° W": [18, 0, 2 ** 18 - 1],
  "a row from the south pole": [18, 2 ** 18 + 5, 0],
  "made-up mid-latitude north": [14, 12_345, 12_000],
  "made-up mid-latitude south, east root": [17, 2 ** 17 + 77_777, 20_000],
  "84° N band edge": [16, 40_000, 63_350],
  "84° S band edge": [16, 90_000, 2_185],
};

test(`the reference (tests/cesium/geodesy.mjs) gives Cesium's spec values (${ES}:110,134,163,218 ${CS}:164,176)`, () => {
  // Not a translation (it runs no code of ours): the reference translated
  // from Cesium's source gives the specs' STK values at the specs'
  // tolerances, and round-trips heights above and below the surface (at a
  // made-up point on the 180° line and the 84° band edge, not the spec's
  // real one).
  vecEpsilon(normalCartographic(SPACE_CARTOGRAPHIC[0], SPACE_CARTOGRAPHIC[1]), SPACE_CARTOGRAPHIC_NORMAL, EPS(15), "geodeticSurfaceNormalCartographic");
  vecEpsilon(normalCartesian(SPACE_CARTESIAN), SPACE_CARTESIAN_NORMAL, EPS(15), "geodeticSurfaceNormal");
  assert.equal(normalCartesian([0, 0, 0]), undefined, "no normal at the centre");
  vecEpsilon(toCartesian(...SPACE_CARTOGRAPHIC), SPACE_CARTESIAN, EPS(7), "cartographicToCartesian");
  const c = toCartographic(SURFACE_CARTESIAN);
  vecEpsilon([c.lon, c.lat, c.h], SURFACE_CARTOGRAPHIC, EPS(8), "cartesianToCartographic");
  assert.equal(toCartographic([0, 0, 0]), undefined, "no cartographic at the centre");
  for (const h of [3000, -3000]) {
    const made = [180 * DEG, 84 * DEG, h];
    const back = toCartographic(toCartesian(...made));
    vecEpsilon([back.lon, back.lat, back.h], made, EPS(8), `round trip at ${h} m`);
  }
});

// The corner on WGS84 (EllipsoidSpec.js:163) is maths.geo-height-along-normal's
// (tests/cesium-maths-geo.test.mjs), at height 0 and above.

cesiumTest("placement.up-is-geodetic-normal", `${ES}:110`, () => {
  // Cesium: the geodetic surface normal from a cartographic agrees with
  // STK (EPSILON15). Ours: the placement's up (U) is the reference's
  // normal at the tile's corner (which gives STK's value at Cesium's point,
  // the plain test above); E, N, U orthonormal and right-handed (E × N =
  // U). Left out: the normal from an Earth-centred point
  // (EllipsoidSpec.js:134): no code of ours (an inventory row, PHP-268).
  for (const [name, [L, x, y]] of Object.entries(EDGE_TILES)) {
    const f = frameOf(L, x, y);
    vecEpsilon(f.U, normalCartographic(f.west, f.north), EPS(15), `${name}: U is the normal from the cartographic`);
    const cross = [f.E[1] * f.N[2] - f.E[2] * f.N[1], f.E[2] * f.N[0] - f.E[0] * f.N[2], f.E[0] * f.N[1] - f.E[1] * f.N[0]];
    nearAll(cross, f.U, EPS(14), `${name}: E × N = U`);
    for (const [v, w] of [[f.E, "E"], [f.N, "N"], [f.U, "U"]]) near(Math.hypot(...v), 1, EPS(15), `${name}: |${w}|`);
    near(f.E[0] * f.N[0] + f.E[1] * f.N[1] + f.E[2] * f.N[2], 0, EPS(15), `${name}: E · N`);
  }
});

cesiumTest("placement.enu-equator-prime-meridian", `${FT}:20; cesium-native CesiumGeospatial/test/TestLocalHorizontalCoordinateSystem.cpp:19`, () => {
  // Cesium (unit sphere, origin (1, 0, 0)): east +Y, north +Z, up +X,
  // translation the origin; and on WGS84 at (0°, 0°), the Earth-centred
  // points 1 m along +Y, +Z, +X from it are local (1, 0, 0), (0, 1, 0),
  // (0, 0, 1) east-north-up (absolute 1e-10). Ours on WGS84 at (0°, 0°):
  // the same axes, C (a, 0, 0). Ours has no Earth-centred to local of its
  // own (a viewer inverts the placement): the axes are what it inverts.
  const f = frameOf(...EDGE_TILES["equator at the prime meridian"]);
  nearAll(f.E, [0, 1, 0], EPS(15), "east");
  nearAll(f.N, [0, 0, 1], EPS(15), "north");
  nearAll(f.U, [1, 0, 0], EPS(15), "up");
  nearAll(f.C, [WGS84.a, 0, 0], 1e-9, "C");
  // At 180° W on the equator: east −Y, up −X (the antimeridian is the far side).
  const g = frameOf(...EDGE_TILES["equator at 180° W"]);
  nearAll(g.E, [0, -1, 0], EPS(15), "east at 180°");
  nearAll(g.U, [-1, 0, 0], EPS(15), "up at 180°");
  nearAll(g.C, [-WGS84.a, 0, 0], 1e-6, "C at 180°");
});

cesiumTest("placement.enu-north-pole", `${FT}:77`, () => {
  // Cesium at the north pole: east +Y, north −X, up +Z (the frame of
  // longitude 0). Ours at a corner on the pole with west side at 0°: the
  // same; with another west side the frame turns with it, up still +Z.
  const f = frameOf(...EDGE_TILES["north pole at the prime meridian"]);
  nearAll(f.E, [0, 1, 0], EPS(15), "east");
  nearAll(f.N, [-1, 0, 0], EPS(15), "north");
  nearAll(f.U, [0, 0, 1], EPS(15), "up");
  nearAll(f.C, [0, 0, WGS84.b], 1e-6, "C");
  const g = frameOf(...EDGE_TILES["north pole at 180° W"]);
  nearAll(g.U, [0, 0, 1], EPS(15), "up at 180° W");
  nearAll(g.E, [0, -1, 0], EPS(15), "east at 180° W (the frame of longitude 180°)");
  nearAll(g.N, [1, 0, 0], EPS(15), "north at 180° W");
});

cesiumTest("placement.enu-near-south-pole", `${FT}:107`, () => {
  // Cesium at the south pole: east +Y, north +X, up −Z. A tile's
  // north-west corner is never on the south pole (its north side is north
  // of it); the southernmost row's corner at the prime meridian is
  // 180°/2^18 from it: the frame is Cesium's turned by that angle.
  const [L, , y] = EDGE_TILES["a row from the south pole"];
  const f = frameOf(L, 2 ** 18, y);
  const angle = (180 / 2 ** 18) * DEG;
  nearAll(f.E, [0, 1, 0], EPS(15), "east");
  nearAll(f.N, [1, 0, 0], angle * 1.01, "north");
  nearAll(f.U, [0, 0, -1], angle * 1.01, "up");
});
