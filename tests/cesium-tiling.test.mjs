// Cesium's tiling-scheme, implicit-coordinate and Morton-order tests,
// translated to our halving grid (pipeline/lib/quad-grid.mjs) and the world
// tree the build's writer lays out (pipeline/lib/tiles3d-write.mjs,
// writeWorld): tile rectangles, which tile holds a point, parents and
// children, subtree files and the bit each tile has in them, and the URI
// templates. Our conventions differ from Cesium's GeographicTilingScheme in
// two named ways, and each translated check says which it uses: y counts
// from the south (3D Tiles' implicit order; Cesium's tiling scheme counts
// rows from the north), and a point on a line belongs to the tile east and
// north of it (Cesium's: east and south). Made-up places only.
//
// Translated from CesiumJS 1.148 (packages/engine/Specs/Core/
// GeographicTilingSchemeSpec.js, Core/MortonOrderSpec.js,
// Scene/ImplicitTileCoordinatesSpec.js) and cesium-native v0.67.0: Apache
// License 2.0; sources, copyright and changes in tests/cesium/support.mjs.
//
// Each case says what it changes from Cesium and what it leaves out.
// ImplicitTileCoordinatesSpec's descendants and subtree coordinates are
// implicit.descendant and implicit.subtree-of-tile in
// tests/cesium-implicit.test.mjs, not repeated here.

import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";

import { childTiles, columns, contentUri, parentTile, rootOf, subtreeUri, tileAt, tileBounds } from "../pipeline/lib/quad-grid.mjs";
import { cesiumTest, near, EPS } from "./cesium/support.mjs";
import { cleanup, writeCells } from "./cesium/world.mjs";

test.after(cleanup);

const TS = "packages/engine/Specs/Core/GeographicTilingSchemeSpec.js";
const MO = "packages/engine/Specs/Core/MortonOrderSpec.js";
const IC = "packages/engine/Specs/Scene/ImplicitTileCoordinatesSpec.js";

/** A subtree file's bit i of `field` read straight from its bytes (3D Tiles 1.1: bit i in byte i/8 at bit i mod 8). */
function subtreeBit(bytes, field, i) {
  const jsonLength = Number(bytes.readBigUInt64LE(8));
  const json = JSON.parse(bytes.toString("utf8", 24, 24 + jsonLength));
  const entry = field === "content" ? json.contentAvailability[0] : json[field];
  if (entry.constant !== undefined) return entry.constant === 1;
  const view = json.bufferViews[entry.bitstream];
  return ((bytes[24 + jsonLength + view.byteOffset + (i >> 3)] >> (i & 7)) & 1) === 1;
}

cesiumTest("tiling.roots-cover-world", `${TS}:16`, () => {
  // Cesium: one root tile is the whole scheme's rectangle. Ours has two
  // level-0 roots (WorldCRS84Quad): together, the whole world, edges exact.
  const w = tileBounds(0, 0, 0);
  const e = tileBounds(0, 1, 0);
  for (const [got, want, what] of [[w.west, -180, "west root's west"], [w.south, -90, "west root's south"], [w.east, 0, "west root's east"], [w.north, 90, "west root's north"], [e.west, 0, "east root's west"], [e.east, 180, "east root's east"], [e.south, -90, "east root's south"], [e.north, 90, "east root's north"]]) near(got, want, EPS(10), what);
});

cesiumTest("tiling.numbered-from-southwest", `${TS}:68`, () => {
  // Cesium numbers from the north-west corner; ours (3D Tiles' implicit
  // order) from the south-west: same rows share north and south, same
  // columns share west and east, y grows northward, x eastward.
  const sw = tileBounds(1, 0, 0);
  const se = tileBounds(1, 1, 0);
  const nw = tileBounds(1, 0, 1);
  const ne = tileBounds(1, 1, 1);
  assert.equal(ne.north, nw.north);
  assert.equal(ne.south, nw.south);
  assert.equal(se.north, sw.north);
  assert.equal(se.south, sw.south);
  assert.equal(nw.west, sw.west);
  assert.equal(nw.east, sw.east);
  assert.equal(ne.west, se.west);
  assert.equal(ne.east, se.east);
  assert.ok(ne.north > se.north && ne.south > se.south && nw.north > sw.north && nw.south > sw.south, "y = 1 is north of y = 0");
  assert.ok(ne.east > nw.east && ne.west > nw.west && se.east > sw.east && se.west > sw.west, "x = 1 is east of x = 0");
});

cesiumTest("tiling.adjacent-share-sides", `${TS}:99`, () => {
  // Cesium: neighbours' shared sides within EPSILON15 at level 1. Ours at
  // every tile level and the coarsest ones, including the pair across the
  // 180° line (the last column's east side is the first column's west
  // side, 360° round) and the pair across the prime meridian (the two
  // roots' shared side).
  for (const L of [1, 2, 14, 15, 16, 17, 18]) {
    const cols = 2 ** (L + 1);
    const rows = 2 ** L;
    for (const [x, y] of [[0, 0], [cols / 2 - 1, rows / 2 - 1], [columns(L, rows - 1) - 2, rows - 1], [Math.min(7, cols - 2), Math.min(5, rows - 1)]]) {
      const a = tileBounds(L, x, y);
      const east = tileBounds(L, x + 1, y);
      near(a.east, east.west, EPS(15), `L${L} ${x}/${y} east side`);
      if (y + 1 < rows) near(a.north, tileBounds(L, x, y + 1).south, EPS(15), `L${L} ${x}/${y} north side`);
    }
    near(tileBounds(L, columns(L, 0) - 1, 0).east - 360, tileBounds(L, 0, 0).west, EPS(12), `L${L} the 180° line`);
    near(tileBounds(L, columns(L, 0) / 2 - 1, 0).east, tileBounds(L, columns(L, 0) / 2, 0).west, EPS(15), `L${L} the prime meridian`);
    assert.equal(rootOf(L, cols / 2 - 1, rows / 2).root, "w", `L${L}: the column west of the prime meridian is the west root's`);
    assert.equal(rootOf(L, cols / 2, rows / 2).root, "e", `L${L}: the column east of it the east root's`);
  }
});

cesiumTest("tiling.outside-refused", `${TS}:187`, () => {
  // Cesium: a position outside the scheme's rectangle has no tile. Ours
  // covers the whole world: a latitude past either pole (too far north or
  // south) or not a number is refused by name. Left out: too far west or
  // east (our scheme spans every longitude).
  for (const lat of [90.000001, -90.000001, 135, -1000]) assert.throws(() => tileAt(16, 0, lat), /off the Earth/, `latitude ${lat}`);
  assert.throws(() => tileAt(16, Number.NaN, 0), /not a number/);
  assert.throws(() => tileAt(16, 0, Number.POSITIVE_INFINITY), /not a number/);
});

cesiumTest("tiling.tile-of-tile-centre", `${TS}:202`, () => {
  // Cesium: the centre of the western root (−π/2, 0) is tile (0, 0) at
  // level 0; (3π/4, π/2) is (3, 0) at level 1 counted from the north, so
  // (3, 1) counted from the south (the north pole row is the last).
  assert.deepEqual(tileAt(0, -90, 0), { x: 0, y: 0 });
  assert.deepEqual(tileAt(1, 135, 90), { x: 3, y: 1 });
  // And the centre of every tile at a fine level maps back to it.
  for (const [L, x, y] of [[18, 0, 0], [18, 2 ** 16 - 1, 2 ** 18 - 1], [16, 2 ** 16, 2 ** 15], [14, 12_345, 6_789]]) {
    const b = tileBounds(L, x, y);
    assert.deepEqual(tileAt(L, (b.west + b.east) / 2, (b.south + b.north) / 2), { x, y }, `centre of ${L}/${x}/${y}`);
  }
});

cesiumTest("tiling.point-on-line", `${TS}:222`, () => {
  // Cesium: (0, 0) at level 1 is in the tile south-east of it, (2, 1)
  // counted from the north. Ours: east and north of it (docs/
  // TILES3D_FORMAT.md; quad-grid tileAt), (2, 1) counted from the south:
  // the same numbers but another tile (the north-east one, not the
  // south-east). The east-of-the-line rule is shared; the row rule differs
  // by design.
  assert.deepEqual(tileAt(1, 0, 0), { x: 2, y: 1 });
  // The equator and the prime meridian at a fine level: the cell east of
  // the meridian (the east root's first) and north of the equator.
  assert.deepEqual(tileAt(16, 0, 0), { x: 2 ** 16, y: 2 ** 15 });
  // The 180° line: −180 and +180 are the same line; the tile east of it is column 0.
  assert.deepEqual(tileAt(16, -180, 0), { x: 0, y: 2 ** 15 });
  assert.deepEqual(tileAt(16, 180, 0), { x: 0, y: 2 ** 15 });
});

cesiumTest("tiling.corner-in-range", `${TS}:231`, () => {
  // Cesium: the scheme's south-east corner (π, −π/2) gives a tile within the
  // range: (1, 0) at level 0, the last column (it clamps). Ours: within
  // range too, but another tile: the first column (180° E is 180° W, the
  // west root) and the first row (the south pole's).
  for (const L of [0, 1, 16, 18]) {
    const t = tileAt(L, 180, -90);
    assert.ok(t.x >= 0 && t.x < 2 ** (L + 1) && t.y >= 0 && t.y < 2 ** L, `L${L}: ${JSON.stringify(t)} in range`);
    assert.deepEqual(t, { x: 0, y: 0 });
    // And the north-east corner: the last row (the north pole is in no row north of it).
    assert.deepEqual(tileAt(L, 180, 90), { x: 0, y: 2 ** L - 1 });
  }
});

cesiumTest("coords.ancestors", `${IC}:204`, () => {
  // Cesium: (2,3,3) up 1 is (1,1,1), up 2 is (0,0,0); (1,0,0) and (1,1,1)
  // up 1 are (0,0,0). Ours: parentTile, as often as asked. Left out: up 0
  // (the tile itself, no call of ours).
  const up = (t, n) => (n === 0 ? t : up(parentTile(t.L, t.x, t.y), n - 1));
  assert.deepEqual(up({ L: 2, x: 3, y: 3 }, 1), { L: 1, x: 1, y: 1 });
  assert.deepEqual(up({ L: 2, x: 3, y: 3 }, 2), { L: 0, x: 0, y: 0 });
  assert.deepEqual(up({ L: 1, x: 0, y: 0 }, 1), { L: 0, x: 0, y: 0 });
  assert.deepEqual(up({ L: 1, x: 1, y: 1 }, 1), { L: 0, x: 0, y: 0 });
  // The east root: grid x of the east half has the east root (0, 1, 0) as its level-0 ancestor.
  assert.deepEqual(up({ L: 18, x: 2 ** 18, y: 2 ** 17 + 7 }, 18), { L: 0, x: 1, y: 0 });
  assert.deepEqual(up({ L: 18, x: 2 ** 18 - 1, y: 2 ** 17 + 7 }, 18), { L: 0, x: 0, y: 0 });
});

cesiumTest("coords.child-order", `${IC}:370,699`, () => {
  // Cesium: children 0..3 of (1,0,0) are (2,0,0), (2,1,0), (2,0,1), (2,1,1):
  // Morton order, x in the low bit. Our childTiles keeps that order
  // (south-west, south-east, north-west, north-east).
  assert.deepEqual(childTiles(1, 0, 0), [{ L: 2, x: 0, y: 0 }, { L: 2, x: 1, y: 0 }, { L: 2, x: 0, y: 1 }, { L: 2, x: 1, y: 1 }]);
  // childIndex (:699): (4, 3, 2) is child 1 of its parent.
  const p = parentTile(4, 3, 2);
  assert.equal(childTiles(p.L, p.x, p.y).findIndex((c) => c.x === 3 && c.y === 2), 1);
});

cesiumTest("coords.morton-and-tile-index-in-written-subtrees", `${IC}:714,763,784; ${MO}:28`, () => {
  // Cesium: mortonIndex(5, 11) = 155, tileIndex(4, 5, 11) = 85 + 155 = 240;
  // fromTileIndex(63) = level 3 (0, 7); encode2D(7, 5) = 55 (x in the low
  // bit). The writer must set exactly those bits. A made-up T4 subtree on
  // the 180° line (the west root's first column), (14, 0, 9000): its T0
  // tile at relative (4, 5, 11) and T1 tiles at relative (3, 0, 7) and
  // (3, 7, 5) are built (cells (1, 36002), (0, 36003) and (3, 36002));
  // (4, 0, 0) and (3, 5, 7) (x and y swapped, bit 21 + 59) are not. Left
  // out: encode2D's other cases (0..7 one bit at a time, the 65535
  // extremes): no subtree of ours is that deep or wide.
  const w = writeCells("morton", [[1, 36002], [0, 36003], [3, 36002]]);
  const bytes = w.read("w/s/14/0/9000.subtree");
  assert.equal(subtreeBit(bytes, "tileAvailability", 240), true, "tile bit 240, relative (4, 5, 11)");
  assert.equal(subtreeBit(bytes, "content", 240), true, "content bit 240");
  assert.equal(subtreeBit(bytes, "tileAvailability", 63), true, "tile bit 63, relative (3, 0, 7)");
  assert.equal(subtreeBit(bytes, "tileAvailability", 21 + 55), true, "tile bit 21 + 55, relative (3, 7, 5)");
  assert.equal(subtreeBit(bytes, "tileAvailability", 21 + 59), false, "relative (3, 5, 7) not built");
  assert.equal(subtreeBit(bytes, "tileAvailability", 85), false, "relative (4, 0, 0) not built");
  assert.equal(subtreeBit(bytes, "tileAvailability", 0), true, "the subtree's root tile");
});

cesiumTest("coords.template-values", `${IC}:822`, () => {
  // Cesium: (4, 3, 2) gives template values { level: 4, x: 3, y: 2 }. Ours:
  // each root's template takes its implicit coordinates; the east root's x
  // is the grid's less 2^L, so grid tile (4, 3 + 16, 2) is e/…/4/3/2.
  const w = writeCells("templates", [[2 ** 17 - 1, 40000]]);
  const [west, east] = w.tileset.root.children;
  const fill = (tpl, v) => tpl.replace("{level}", v.level).replace("{x}", v.x).replace("{y}", v.y);
  assert.equal(fill(east.content.uri, { level: 4, x: 3, y: 2 }), contentUri(4, 3 + 16, 2));
  assert.equal(fill(west.content.uri, { level: 4, x: 3, y: 2 }), contentUri(4, 3, 2));
  assert.equal(fill(east.implicitTiling.subtrees.uri, { level: 14, x: 3, y: 8002 }), subtreeUri(14, 3 + 2 ** 14, 8002));
  assert.notEqual(contentUri(4, 3, 2), contentUri(4, 3 + 16, 2), "two tiles, two files");
  // And every tile the writer wrote is at its root's template filled with its implicit coordinates.
  for (const L of [14, 15, 16, 17, 18]) {
    const x = L <= 16 ? (2 ** 17 - 1) >> (16 - L) : ((2 ** 17 - 1) << (L - 16)) + 1;
    const y = L <= 16 ? 40000 >> (16 - L) : 40000 << (L - 16);
    const { root, ix } = rootOf(L, x, y);
    const tpl = (root === "w" ? west : east).content.uri;
    assert.ok(existsSync(join(w.dir, fill(tpl, { level: L, x: ix, y }))), `${L}/${x}/${y} at ${fill(tpl, { level: L, x: ix, y })}`);
  }
});
