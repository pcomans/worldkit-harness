// Cesium's WGS84, longitude-range, tiling-neighbour and attribute
// dequantization tests, translated to the code of ours that does each
// job: the writer's placement of a tile (pipeline/lib/tiles3d-write.mjs
// placementMatrix: east, up and south axes at the tile's north-west corner
// on WGS84, under 3D Tiles' y-up turn), the grid's and T2 cells'
// reduction of longitudes (pipeline/lib/quad-grid.mjs tileAt,
// pipeline/lib/quad-grid.mjs cellIndexOf), the place projection's
// radians to degrees and back (pipeline/lib/projection.mjs), neighbours on
// the grid (tileAt across a side; the writer's sideMismatches pairs) and
// the writer's normalized normals as the build's reader decodes them
// (pipeline/lib/glb-read.mjs readTile). The reference for WGS84 is
// tests/cesium/geodesy.mjs (Cesium's own formulas, checked against the
// specs' values by tests/cesium-geodesy.test.mjs). Every point is a
// made-up grid corner on an edge line (the 180° line, the prime meridian,
// the equator, a pole, the band's 84° edges); Cesium's generic heights are
// kept (100 km, 330 km, ±3 km), two more are made up. Earth-centred to
// geodetic conversions (PHP-268) are rows of the inventory in
// docs/CESIUM_TESTS.md, not tests here. The UNSIGNED_BYTE and SHORT
// dequantizations are quant.attribute-types-refused (cesium-tileset-glb):
// our reader refuses such attributes.
//
// Translated from CesiumJS 1.148 (packages/core/Specs/Cartesian3Spec.js,
// CartographicSpec.js, EllipsoidSpec.js, GeographicProjectionSpec.js, MathSpec.js,
// AttributeCompressionSpec.js; packages/engine/Specs/Core/
// GeographicTilingSchemeSpec.js, Scene/QuadtreeTileSpec.js) and
// cesium-native v0.67.0 (CesiumGeospatial/test/
// TestBoundingRegionBuilder.cpp, CesiumUtility/test/TestMath.cpp): Apache
// License 2.0; sources, copyright and changes in tests/cesium/support.mjs.
// Each test's comment names what it changes from Cesium and what it leaves
// out.

import assert from "node:assert/strict";
import test from "node:test";

import { readTile } from "../pipeline/lib/glb-read.mjs";
import { cellIndexOf } from "../pipeline/lib/quad-grid.mjs";
import { createProjection, metresPerDegree } from "../pipeline/lib/projection.mjs";
import { childTiles, parentTile, tileAt, tileBounds } from "../pipeline/lib/quad-grid.mjs";
import { placementMatrix, sideMismatches } from "../pipeline/lib/tiles3d-write.mjs";
import { WGS84, column, normalCartographic, toCartesian, yUpToZUp } from "./cesium/geodesy.mjs";
import { P, buildingWithNormals, groundFan, ringOf, tileWith } from "./cesium/maths-tiles.mjs";
import { EPS, cesiumTest, near, nearAll } from "./cesium/support.mjs";
import { cleanup } from "./cesium/world.mjs";

test.after(cleanup);

const DEG = Math.PI / 180;
const C3 = "packages/core/Specs/Cartesian3Spec.js";
const CS = "packages/core/Specs/CartographicSpec.js";
const ES = "packages/core/Specs/EllipsoidSpec.js";
const MS = "packages/core/Specs/MathSpec.js";
const GP = "packages/core/Specs/GeographicProjectionSpec.js";
const AC = "packages/core/Specs/AttributeCompressionSpec.js";
const TS = "packages/engine/Specs/Core/GeographicTilingSchemeSpec.js";
const QT = "packages/engine/Specs/Scene/QuadtreeTileSpec.js";
const NT = "cesium-native CesiumUtility/test/TestMath.cpp";

// Made-up tiles whose north-west corners lie on the edge lines (no places): [L, x, y].
const CORNERS = {
  "the prime meridian on the equator": [16, 2 ** 16, 2 ** 15 - 1],
  "the 180° line on the equator": [16, 0, 2 ** 15 - 1],
  "the last column (west of 180°), a row south of the equator": [16, 2 ** 17 - 1, 2 ** 15 - 2],
  "the north pole, east root": [16, 2 ** 16 + 4321, 2 ** 16 - 1],
  "the 180° line at the 84° N band edge": [16, 0, 63_350],
  "the prime meridian at the 84° N band edge": [16, 2 ** 16, 63_350],
  "the prime meridian at the 84° S band edge": [16, 2 ** 16, 2_184],
  "the 84° S band edge, west root": [16, 4321, 2_184],
};
// Heights (m): Cesium's generic ones (the surface, 100 km, 330 km, ±3 km) and two made up (a few hundred metres up, a little under the surface).
const HEIGHTS = [0, 100000, 330000, 3000, -3000, 250.5, -12.5];

/** The tile's placement applied to its local (x, y, z) (glTF y-up), turned to 3D Tiles' z-up: an Earth-centred point. */
function placed(m, [x, y, z]) {
  return yUpToZUp([0, 1, 2].map((r) => m[r] * x + m[4 + r] * y + m[8 + r] * z + m[12 + r]));
}

cesiumTest("maths.geo-height-along-normal", `${C3}:1204,1215,1268,1279; ${CS}:38; ${ES}:163,180`, () => {
  // Cesium: (lon, lat, h) in degrees or radians gives exactly
  // cartographicToCartesian's point, on the surface and 100 km up;
  // (−45°, 15°, 330 km) gives its STK value; two points at once give each
  // one's. Ours: a point h metres up a tile's local y (the writer's
  // placement: the corner on WGS84 plus h along the geodetic normal) is
  // the reference's cartographicToCartesian of the corner at h, within a
  // micrometre, at made-up corners on the edge lines. Left out: the way
  // back (Earth-centred to longitude and latitude) is no code of ours (an
  // inventory row, PHP-268).
  for (const [name, [L, x, y]] of Object.entries(CORNERS)) {
    const m = placementMatrix(L, x, y);
    const b = tileBounds(L, x, y);
    for (const h of HEIGHTS) {
      nearAll(placed(m, [0, h, 0]), toCartesian(b.west * DEG, b.north * DEG, h), 1e-6, `${name} (${b.west}°, ${b.north}°) at ${h} m`);
    }
    // Two points at once (cartographicArrayToCartesianArray): the corner and one 330 km up.
    const both = [0, 330000].map((h) => placed(m, [0, h, 0]));
    nearAll(both[1].map((c, i) => c - both[0][i]), normalCartographic(b.west * DEG, b.north * DEG).map((c) => c * 330000), 1e-6, `${name}: 330 km along the normal`);
  }
});

// The geodetic normal from longitude and latitude (EllipsoidSpec.js:110) is
// placement.up-is-geodetic-normal's (tests/cesium-geodesy.test.mjs), and the
// east-north-up frame at (0°, 0°) (FixedFrameTransformsSpec.js:20,
// TestLocalHorizontalCoordinateSystem.cpp:19) is
// placement.enu-equator-prime-meridian's: one test each.

cesiumTest("maths.lon-convert-range", `${NT}:50; ${MS}:166,172,179`, () => {
  // Cesium: convertLongitudeRange(270°) = −90°, 3π/2 → −π/2, −π → −π,
  // +π → −π (the range is [−π, π)). Ours: the grid (tileAt) and the plus
  // codes (cellIndexOf) reduce a longitude the same way: 270° is −90°'s
  // column and cell, and 180° is −180°'s, column 0.
  for (const L of [0, 14, 18]) {
    assert.deepEqual(tileAt(L, 270, 10), tileAt(L, -90, 10), `L${L}: 270° is −90°`);
    assert.deepEqual(tileAt(L, (3 * Math.PI) / 2 / DEG, -10), tileAt(L, -90, -10), `L${L}: 3π/2 is −π/2`);
    const b = tileBounds(L, tileAt(L, 270, 10).x, tileAt(L, 270, 10).y);
    assert.ok(b.west <= -90 && -90 < b.east && b.west >= -180, `L${L}: the column of 270° holds −90° (${b.west}° to ${b.east}°), within [−180°, 180°)`);
    assert.equal(tileAt(L, 180, 0).x, 0, `L${L}: +π is column 0 (−π)`);
    assert.equal(tileAt(L, -180, 0).x, 0, `L${L}: −π is column 0`);
  }
  assert.deepEqual(cellIndexOf(10, 270), cellIndexOf(10, -90));
  assert.deepEqual(cellIndexOf(10, 180), cellIndexOf(10, -180));
  assert.equal(cellIndexOf(10, 180)[0], 0);
});

cesiumTest("maths.lon-zero-to-two-pi", `${MS}:245; ${NT}:103`, () => {
  // Cesium: zeroToTwoPi of 0, ±π, π ± 1, π ± 0.1 and ±2π..±6π (2π kept for
  // multiples of 2π). Ours: the grid's column is the longitude's offset
  // east of 180° W reduced into [0°, 360°): the same, except that 2π is
  // column 0 again (the 180° line, one meridian), not a column past the
  // last.
  const L = 18;
  const step = 180 / 2 ** L;
  const PI = Math.PI;
  for (const [theta, want] of [[0, 0], [PI, PI], [-PI, PI], [PI - 1, PI - 1], [-PI + 1, PI + 1], [PI - 0.1, PI - 0.1], [-PI + 0.1, PI + 0.1], [PI + 0.1, PI + 0.1], [-PI - 0.1, PI - 0.1], [2 * PI, 2 * PI], [-2 * PI, 2 * PI], [3 * PI, PI], [-3 * PI, PI], [4 * PI, 2 * PI], [-4 * PI, 2 * PI], [5 * PI, PI], [-5 * PI, PI], [6 * PI, 2 * PI], [-6 * PI, 2 * PI]]) {
    const ours = want === 2 * PI ? 0 : want;
    const lon = theta / DEG - 180;
    assert.equal(tileAt(L, lon, 0).x, Math.floor(ours / DEG / step + 1e-9), `offset ${theta} rad east of 180° W: column of ${ours} rad`);
    assert.equal(cellIndexOf(0, lon)[0], Math.floor((ours / DEG) * (65536 / 180) + 1e-9), `offset ${theta} rad: grid column of ${ours} rad`);
  }
});

cesiumTest("maths.lon-mod", `${MS}:283; ${NT}:129`, () => {
  // Cesium: mod(a, 1) takes the divisor's sign: 0, 0.1, 0.5, 1 → 0, 1.1 →
  // 0.1, −0.1 → 0.9, −0.5 → 0.5, −1 → 0, −1.1 → 0.9. Ours: the grid's and
  // the T2 cells' wrap of a longitude a turns east of 180° W
  // (((k % n) + n) % n) lands at mod(a, 1) of a turn. Our divisor is the
  // circle, never negative: Cesium's negative-divisor cases have no
  // counterpart.
  const L = 18;
  const step = 180 / 2 ** L;
  for (const [a, want] of [[0, 0], [0.1, 0.1], [0.5, 0.5], [1, 0], [1.1, 0.1], [-0, 0], [-0.1, 0.9], [-0.5, 0.5], [-1, 0], [-1.1, 0.9]]) {
    const lon = -180 + 360 * a + 1e-7;
    assert.equal(tileAt(L, lon, 0).x, Math.floor((360 * want + 1e-7) / step), `${a} turns: ${want} of a turn`);
    assert.equal(cellIndexOf(0, lon)[0], Math.floor((360 * want + 1e-7) * (65536 / 180)), `${a} turns (T2 cells): ${want} of a turn`);
  }
});

cesiumTest("maths.to-degrees", `${MS}:156; ${TS}:135; ${GP}:30`, () => {
  // Cesium: toDegrees(π) = 180 exactly; a rectangle (0.1, 0.2, 0.3, 0.4)
  // in radians is × 180/π in degrees (EPSILON13); the geographic
  // projection of (π, π/2) is (π·a, π/2·a), a the equator's radius
  // (GeographicProjectionSpec.js:30; ours is its inverse, below). Ours: the place
  // projection turns plan metres (radians × the metres a radian at the
  // origin: east N·cos, which on the equator is Cesium's a, north M) into
  // degrees: π·a east of an origin on the prime meridian and the equator is
  // the 180° line, which ours gives in [-180, 180) (PHP-251; within 1e-12 of
  // it, on whichever side the rounding falls; the build reads longitudes to 1e-9°, pipeline/lib/world-tree.mjs
  // lonLatOf), π/2·M north is 90°, and (0.1, 0.2, 0.3, 0.4) radians of
  // those metres are Cesium's degrees.
  const p = createProjection({ lon: 0, lat: 0 });
  const [RE, RN] = metresPerDegree(0).map((m) => (m * 180) / Math.PI);
  near(RE, WGS84.a, 1e-6, "a radian east on the equator is a (Cesium's WGS84 reference)");
  const line = p.toLonLat([RE * Math.PI, 0])[0];
  assert.ok(line >= -180 && line < 180 && Math.abs(Math.abs(line) - 180) <= 1e-12, `π east is ${line}, not the 180° line in [-180, 180)`);
  near(p.toLonLat([0, (RN * Math.PI) / 2])[1], 90, 1e-12, "π/2 north");
  for (const r of [0.1, 0.2, 0.3, 0.4]) {
    const [lon, lat] = p.toLonLat([RE * r, RN * r]);
    near(lon, (r * 180) / Math.PI, EPS(13), `${r} rad east`);
    near(lat, (r * 180) / Math.PI, EPS(13), `${r} rad north`);
  }
});

cesiumTest("maths.to-radians", `${MS}:146; ${CS}:93; ${GP}:69`, () => {
  // Cesium: toRadians(360) = 2π exactly; fromDegrees(90°, 45°, 100 m) is
  // (π/2, π/4) and 100 m exactly; (π/2, π/4, 12 m) projected and back is
  // itself (GeographicProjectionSpec.js:69: projected, a·(π/2, π/4)). Ours: the place projection turns degrees
  // into plan metres (radians × the metres a radian east, a on the equator,
  // and north, M there): from an origin on the prime meridian and the
  // equator, (90°, 45°) is (a·π/2, M·π/4) (within a nanometre: ours
  // multiplies by the degrees), and 360° east is the prime meridian
  // again, plan 0 (ours wraps longitudes into [−180, 180), PHP-251), not
  // R·2π. Left out: the height (ours projects longitude and latitude only;
  // a height is carried as it is).
  const p = createProjection({ lon: 0, lat: 0 });
  const [RE, RN] = metresPerDegree(0).map((m) => (m * 180) / Math.PI);
  const [x, y] = p.toPlan([90, 45]);
  near(x, RE * (Math.PI / 2), 1e-9, "90° east");
  near(y, RN * (Math.PI / 4), 1e-9, "45° north");
  assert.deepEqual(p.toPlan([360, 0]), [0, 0], "360°: the prime meridian again");
});

cesiumTest("maths.dequantize-byte", `${AC}:1179`, () => {
  // Cesium: normalized BYTE −127, 0, 127 is −1, 0, 1 (EPSILON2). Ours: the
  // writer stores normals as normalized BYTE (octahedral meshopt filter);
  // a made-up building with walls and roofs facing ±east, ±up, ±south
  // reads back (glb-read) as int8 ±127 and 0, i.e. ±1 and 0, on a T0 tile at
  // the 180° line and the equator.
  const dirs = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];
  const [L, x, y] = [18, 0, 2 ** 17];
  const t = readTile(tileWith(L, x, y, (r) => [groundFan(r, ringOf(r)), buildingWithNormals(r, dirs)]), { L, x, y });
  const building = t.meshes().find((m) => m.kind === "buildings");
  assert.ok(building, "a buildings mesh");
  const seen = new Set();
  for (const p of building.points) {
    for (const c of p.stored_normal) assert.ok([-1, 0, 1].some((v) => Math.abs(c - v) <= EPS(2)), `a stored normal component ${c} is not −1, 0 or 1`);
    // Axis normals are stored as int8 −127, 0, 127 exactly: read back as exactly −1, 0, 1.
    for (const c of p.stored_normal) assert.ok([-1, 0, 1].includes(c), `a stored normal component ${c} is not exactly −1, 0 or 1 (int8 ±127, 0)`);
    seen.add(p.stored_normal.map((c) => Math.round(c)).join(","));
  }
  for (const d of dirs) assert.ok(seen.has(d.join(",")), `normal ${d} read back`);
  const acc = t.json.accessors[t.json.meshes[t.json.nodes.find((n) => n.name === "buildings_0").mesh].primitives[0].attributes.NORMAL];
  assert.deepEqual([acc.componentType, acc.normalized], [5120, true], "NORMAL is normalized BYTE");
});

/** The tile across a side of (L, x, y): tileAt of a point just past the side's middle; null past a pole. */
function neighbour(L, x, y, side) {
  const b = tileBounds(L, x, y);
  const d = (b.east - b.west) * 1e-6;
  const [mx, my] = [(b.west + b.east) / 2, (b.south + b.north) / 2];
  const at = { west: [b.west - d, my], east: [b.east + d, my], south: [mx, b.south - d], north: [mx, b.north + d] }[side];
  if (at[1] > 90 || at[1] < -90) {
    assert.throws(() => tileAt(L, at[0], at[1]), /off the Earth/, `${L}/${x}/${y}: past the pole refused`);
    return null;
  }
  const t = tileAt(L, at[0], at[1]);
  return [t.x, t.y];
}

cesiumTest("maths.neighbours", `${QT}:120,201,224,296`, () => {
  // Cesium (3 × 3 level-zero tiles): west of the first column is the
  // last, east of the last the first; nothing north of the top row or south
  // of the bottom; children's neighbours within a parent and across
  // parents; nothing past the poles. Ours: the tile across a side (tileAt
  // just past it) on our level 1 (4 × 2, the two roots' children): the same
  // wrap at 180° and none past the poles (refused, off the Earth); the
  // children of a root and of neighbouring parents (childTiles: south-west,
  // south-east, north-west, north-east; y from the south).
  const cols = 4;
  for (let y = 0; y < 2; y += 1) {
    for (let x = 0; x < cols; x += 1) {
      assert.deepEqual(neighbour(1, x, y, "west"), [(x + cols - 1) % cols, y], `west of 1/${x}/${y}`);
      assert.deepEqual(neighbour(1, x, y, "east"), [(x + 1) % cols, y], `east of 1/${x}/${y}`);
      assert.deepEqual(neighbour(1, x, y, "north"), y === 1 ? null : [x, 1], `north of 1/${x}/${y}`);
      assert.deepEqual(neighbour(1, x, y, "south"), y === 0 ? null : [x, 0], `south of 1/${x}/${y}`);
    }
  }
  // :201: the four children of the east root (0, 1, 0).
  const [sw, se, nw, ne] = childTiles(0, 1, 0).map((c) => [c.x, c.y]);
  assert.deepEqual(neighbour(1, ...sw, "east"), se);
  assert.deepEqual(neighbour(1, ...sw, "north"), nw);
  assert.deepEqual(neighbour(1, ...se, "west"), sw);
  assert.deepEqual(neighbour(1, ...se, "north"), ne);
  assert.deepEqual(neighbour(1, ...nw, "east"), ne);
  assert.deepEqual(neighbour(1, ...nw, "south"), sw);
  assert.deepEqual(neighbour(1, ...ne, "west"), nw);
  assert.deepEqual(neighbour(1, ...ne, "south"), se);
  // :224: Cesium's four level-zero parents are our level-1 tiles (1, 0, 1) north-west, (1, 1, 1) north-east, (1, 0, 0) south-west, (1, 1, 0) south-east.
  const kids = (px, py) => childTiles(1, px, py).map((c) => [c.x, c.y]); // [sw, se, nw, ne]
  const [NW, NE, SW, SE] = [kids(0, 1), kids(1, 1), kids(0, 0), kids(1, 0)];
  for (const [from, side, to, what] of [
    [NW[1], "east", NE[0], "nwse → nesw"], [NW[1], "south", SW[3], "nwse → swne"], [NW[3], "east", NE[2], "nwne → nenw"], [NW[0], "south", SW[2], "nwsw → swnw"],
    [NE[0], "west", NW[1], "nesw → nwse"], [NE[0], "south", SE[2], "nesw → senw"], [NE[2], "west", NW[3], "nenw → nwne"], [NE[1], "south", SE[3], "nese → sene"],
    [SW[3], "east", SE[2], "swne → senw"], [SW[3], "north", NW[1], "swne → nwse"], [SW[2], "north", NW[0], "swnw → nwsw"], [SW[1], "east", SE[0], "swse → sesw"],
    [SE[2], "west", SW[3], "senw → swne"], [SE[2], "north", NE[0], "senw → nesw"], [SE[3], "north", NE[1], "sene → nese"], [SE[0], "west", SW[1], "sesw → swse"],
  ]) {
    assert.deepEqual(neighbour(2, ...from, side), to, what);
    assert.notDeepEqual(parentTile(2, ...from), parentTile(2, ...to), `${what}: another parent`);
  }
  // :296: nothing north of the north pole or south of the south pole, at level 1 and at T0.
  const [wsw, , wnw] = childTiles(0, 0, 0);
  assert.equal(neighbour(1, wnw.x, wnw.y, "north"), null, "north of the west root's north-west child");
  assert.equal(neighbour(1, wsw.x, wsw.y, "south"), null, "south of the west root's south-west child");
  assert.equal(neighbour(18, 12345, 2 ** 18 - 1, "north"), null);
  assert.equal(neighbour(18, 54321, 0, "south"), null);
});

cesiumTest("maths.neighbours-across-180-in-writer", `${QT}:273`, () => {
  // Cesium (2 × 1 level-zero tiles): west of the west root's south-west
  // child is the east root's south-east child, and the reverse. Ours: the
  // writer's side check (sideMismatches) pairs a tile with its east
  // neighbour round the 180° line: the east root's last T4 column with the
  // west root's first (and, beside it, the two roots' shared side at the
  // prime meridian); a point on the shared side that only one of them has
  // is found there (on flat ground: gap 0 mm), and nothing is paired with a tile that is not beside
  // it.
  const L = 14;
  const cols = 2 ** (L + 1);
  const y = 9000;
  const withExtra = (x) => ({ L, x, y, glb: tileWith(L, x, y, (r) => [groundFan(r, ringOf(r, [Math.round(r[1] + (r[3] - r[1]) / 4)]))]) });
  const plain = (x) => ({ L, x, y, glb: tileWith(L, x, y, (r) => [groundFan(r, ringOf(r))]) });
  // Each T4 tile's sixteen cells built: their T2 tiles (grid level 16), plain fans, go with it (the side check
  // reads which cells are built from them; the neighbour's cells across 180° are column 0's).
  const cells = (x) => Array.from({ length: 16 }, (_, i) => [4 * x + (i % 4), 4 * y + Math.floor(i / 4)]).map(([cx, cy]) => ({ L: 16, x: cx, y: cy, glb: tileWith(16, cx, cy, (r) => [groundFan(r, ringOf(r))]) }));
  const [last, zero, one, west, east] = [cells(cols - 1), cells(0), cells(1), cells(cols / 2 - 1), cells(cols / 2)];
  assert.deepEqual(sideMismatches([withExtra(cols - 1), plain(0), ...last, ...zero]), [{ a: `${L}/${cols - 1}/${y}`, b: `${L}/0/${y}`, side: "east", only_a: 1, only_b: 0, apart: 0, gap_mm: 0 }], "across 180°");
  assert.deepEqual(sideMismatches([withExtra(cols / 2 - 1), plain(cols / 2), ...west, ...east]), [{ a: `${L}/${cols / 2 - 1}/${y}`, b: `${L}/${cols / 2}/${y}`, side: "east", only_a: 1, only_b: 0, apart: 0, gap_mm: 0 }], "across the prime meridian");
  assert.deepEqual(sideMismatches([withExtra(cols - 1), plain(1), ...last, ...one]), [], "column 1 is not beside the last");
  assert.deepEqual(sideMismatches([plain(cols - 1), plain(0), ...last, ...zero]), [], "matching sides across 180°");
});

cesiumTest("maths.region-heights-grow", `cesium-native CesiumGeospatial/test/TestBoundingRegionBuilder.cpp:188`, () => {
  // Cesium: a region (rectangle, heights −1 to 2) grows only for what it
  // does not hold: a contained rectangle or a min height of −0.5 or max
  // of 1.5 leaves it; a wider rectangle, −1.5 or 2.5 grows it. Ours: the
  // writer's range of a mesh (its 16-bit heights' translation and scale,
  // what a reader decodes them over) is its heights' extremes, negative
  // ones too; horizontally, a record inside the tile keeps the tile's
  // rectangle (n = 0) and one past its side grows it by a whole tile each
  // way (n = 1). On a made-up T0 tile east of the prime meridian on the
  // equator.
  const [L, x, y] = [18, 2 ** 18 + 5, 2 ** 17];
  const range = (heights) => {
    const t = readTile(tileWith(L, x, y, (r) => [groundFan(r, ringOf(r), (k) => heights[k] ?? 0)]), { L, x, y });
    const g = t.meshes().find((m) => m.kind === "ground");
    return [g.translation[1], g.translation[1] + g.scale[1] * 65535];
  };
  for (const [heights, want, what] of [[{ 0: -1, 4: 2 }, [-1, 2], "−1 to 2"], [{ 0: -1, 4: 2, 2: -0.5, 6: 1.5 }, [-1, 2], "with −0.5 and 1.5 inside it"], [{ 0: -1, 4: 2, 2: -1.5 }, [-1.5, 2], "with −1.5"], [{ 0: -1, 4: 2, 6: 2.5 }, [-1, 2.5], "with 2.5"]]) {
    const got = range(heights);
    near(got[0], want[0], 1e-9, `${what}: lowest`);
    near(got[1], want[1], 1e-6, `${what}: highest`);
  }
  const building = (pastEast) => (r) => {
    const [, s, e, n] = r;
    const part = buildingWithNormals(r, [[0, 1, 0]]);
    if (pastEast) {
      const base = part.positions.length / 3;
      for (const p of [P(e - 1000, (s + n) / 2, 5), P(e + (e - r[0]) * 0.1, (s + n) / 2, 5), P(e - 1000, (s + n) / 2 + 1000, 5)]) part.positions.push(...p), part.normals.push(0, 1, 0);
      part.indices.push(base, base + 1, base + 2);
    }
    return [groundFan(r, ringOf(r)), part];
  };
  for (const [past, n] of [[false, 0], [true, 1]]) {
    const t = readTile(tileWith(L, x, y, building(past)), { L, x, y });
    assert.equal(t.meshes().find((m) => m.kind === "buildings").n, n, past ? "a record 10 % of a tile past the east side: grown by a whole tile" : "a record inside: the tile's rectangle");
    assert.equal(t.meshes().find((m) => m.kind === "ground").n, 0, "the ground: the tile's rectangle");
  }
});
