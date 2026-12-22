// Cesium's implicit-tiling coordinate tests (the "implicit" group),
// translated to our halving grid (pipeline/lib/quad-grid.mjs: parseTileId,
// parentTile, childTiles, rootOf, contentUri, subtreeUri, tileBounds) and the
// world tree the build's writer lays out (pipeline/lib/tiles3d-write.mjs
// writeWorld: subtrees of 7 levels at grid levels 0, 7 and 14, per root,
// the east root's implicit x the grid's less 2^L): a tile's coordinates,
// its parent, children and descendants, its place in its subtree, the
// subtree it is in and the one above that, Morton indices and URI
// templates. Cesium's subtreeLevels (2, 4, 5, 6) become our 7: each case
// says how its numbers were moved. Made-up cells only, on edge lines (the
// 180° line, the prime meridian between the two roots, the built band's
// southern rows).
//
// Translated from CesiumJS 1.148 (packages/engine/Specs/Scene/
// ImplicitTileCoordinatesSpec.js, ImplicitSubdivisionSchemeSpec.js) and
// cesium-native v0.67.0 (Cesium3DTiles/test/TestImplicitTilingUtilities.cpp):
// Apache License 2.0; sources, copyright and changes in
// tests/cesium/support.mjs. Each test's comment names what it changes
// from Cesium and what it leaves out. Octree, S2, box and cylinder tiling
// (PHP-271) are rows of the inventory in docs/CESIUM_TESTS.md, not tests
// here.

import assert from "node:assert/strict";
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";

import { readSubtree } from "../pipeline/lib/glb-read.mjs";
import { childTiles, contentUri, parentTile, parseTileId, rootOf, subtreeUri, tileBounds } from "../pipeline/lib/quad-grid.mjs";
import { bitsOfBytes, partsOf } from "./cesium/subtree-bytes.mjs";
import { cesiumTest, same } from "./cesium/support.mjs";
import { cleanup, writeCells } from "./cesium/world.mjs";

test.after(cleanup);

const IC = "packages/engine/Specs/Scene/ImplicitTileCoordinatesSpec.js";
const ISS = "packages/engine/Specs/Scene/ImplicitSubdivisionSchemeSpec.js";
const TIU = "Cesium3DTiles/test/TestImplicitTilingUtilities.cpp";

/**
 * The made-up world of these tests: whole cells (grid level 16) on the
 * 180° line (the west root's first columns) in the band's northern half,
 * and one far south (81.6° S, inside the built band).
 * - (10, 35852) and (11, 35855): T4 (14, 2, 8963) and T3 (15, 5, 17926),
 *   (15, 5, 17927): relative (1, 1, 0) and (1, 1, 1) in the T4's subtree.
 * - (8, 35855): T0 (18, 32..35, 143420..143423), with (17, 16, 71711):
 *   relative (3, 0, 7) in the T4's subtree.
 * - (2048, 3072): under the level-6 tile (6, 2, 3), in the root subtree.
 * The level-7 subtree over them is (7, 0, 70); the T4's child bit there is
 * Morton (2, 3) = 14.
 */
const CELLS = [[10, 35852], [11, 35855], [8, 35855], [2048, 3072]];
let world;
const W = () => (world ??= writeCells("implicit", CELLS));
/** readSubtree of a written subtree file at grid (L, x, y). */
const subtreeAt = (L, x, y) => readSubtree(W().read(subtreeUri(L, x, y)));

cesiumTest("implicit.coords-in-range", `${IC}:45,82`, () => {
  // Cesium: a coordinate is made with level, x, y in range; a negative
  // level, a negative x or y, or x or y past the level's width (4 at level
  // 0) is refused. Ours: a tile id "L/x/y" is read by parseTileId; level 0
  // has two columns (the two roots) and one row, so x 2 and y 1 are the
  // first past it there.
  assert.deepEqual(parseTileId("4/3/2"), { L: 4, x: 3, y: 2 });
  assert.deepEqual(parseTileId("0/1/0"), { L: 0, x: 1, y: 0 }, "the east root");
  assert.deepEqual(parseTileId(`18/${2 ** 19 - 1}/${2 ** 18 - 1}`), { L: 18, x: 2 ** 19 - 1, y: 2 ** 18 - 1 }, "the last tile at the finest level (180°, the north pole's row)");
  for (const id of ["-1/0/0", "0/-1/0", "0/0/-1", "0/4/0", "0/0/4", "0/2/0", "0/0/1", `18/${2 ** 19}/0`, `18/0/${2 ** 18}`]) {
    assert.throws(() => parseTileId(id), /not L\/x\/y on the grid/, `tile id ${id}`);
  }
});

cesiumTest("implicit.coords-outside-grid-refused", `${IC}:82`, () => {
  // Cesium refuses a coordinate outside its level (x = 4 at level 0). Ours
  // must refuse it wherever a tile is given by (L, x, y), never name a file
  // or a parent for it: level 0 has columns 0 and 1 and row 0 only.
  const refused = (fn, what) => {
    let answer;
    try {
      answer = fn();
    } catch (e) {
      assert.ok(!(e instanceof TypeError || e instanceof RangeError), `${what}: a crash, not a refusal: ${e.message}`);
      return;
    }
    assert.fail(`${what}: answered ${JSON.stringify(answer)}, not refused`);
  };
  refused(() => contentUri(0, 4, 0), "contentUri(0, 4, 0): x 4 at level 0 (two columns)");
  refused(() => subtreeUri(0, 0, 4), "subtreeUri(0, 0, 4): y 4 at level 0 (one row)");
  refused(() => parentTile(1, -1, 0), "parentTile(1, -1, 0): x -1");
  refused(() => childTiles(1, 0, 2), "childTiles(1, 0, 2): y 2 at level 1 (two rows)");
  refused(() => tileBounds(2, 8, 0), "tileBounds(2, 8, 0): x 8 at level 2 (eight columns)");
});

cesiumTest("implicit.descendant", `${IC}:147`, () => {
  // Cesium: (0,0,0) + offset (0,0,0) = (0,0,0); + (1,1,1) = (1,1,1);
  // (1,1,1) + (2,3,3) = (3,7,7): x = (x0 << d) + dx. Ours: walking down
  // childTiles by the offset's bits (x the low bit of the child index) lands
  // on the same tile, in either root. Left out: the offset (0,0,0), a walk
  // of no steps, which asks nothing of ours.
  const walk = (t, d, dx, dy) => {
    for (let k = d - 1; k >= 0; k -= 1) t = childTiles(t.L, t.x, t.y)[((dx >> k) & 1) + 2 * ((dy >> k) & 1)];
    return t;
  };
  assert.deepEqual(walk({ L: 0, x: 0, y: 0 }, 1, 1, 1), { L: 1, x: 1, y: 1 });
  assert.deepEqual(walk({ L: 1, x: 1, y: 1 }, 2, 3, 3), { L: 3, x: 7, y: 7 });
  // The east root (0, 1, 0): its implicit (1,1,1) is grid (1, 3, 1).
  assert.deepEqual(walk({ L: 0, x: 1, y: 0 }, 1, 1, 1), { L: 1, x: 3, y: 1 });
  // The formula and the walk agree at our tile levels, on the 180° line (both roots' outer columns) and the prime meridian.
  for (const [L0, x0, y0, d, dx, dy] of [[14, 0, 8963, 4, 15, 15], [14, 2 ** 15 - 1, 8963, 4, 15, 0], [11, 2 ** 11 - 1, 1000, 7, 127, 5], [11, 2 ** 11, 1000, 7, 0, 127]]) {
    assert.deepEqual(walk({ L: L0, x: x0, y: y0 }, d, dx, dy), { L: L0 + d, x: (x0 << d) + dx, y: (y0 << d) + dy }, `${L0}/${x0}/${y0} + (${d}, ${dx}, ${dy})`);
  }
});

cesiumTest("implicit.parent-chain", `${TIU}:151; ${IC}:187`, () => {
  // cesium-native: (2,1,2) → (1,0,1) → (0,0,0) → none (a root has no
  // parent). CesiumJS: (0,0,0).getAncestorCoordinates(1) throws (above the
  // tileset's root). Ours: parentTile refuses a level-0 tile by name, both
  // roots.
  assert.deepEqual(parentTile(2, 1, 2), { L: 1, x: 0, y: 1 });
  assert.deepEqual(parentTile(1, 0, 1), { L: 0, x: 0, y: 0 });
  assert.throws(() => parentTile(0, 0, 0), /level-0 tile has no parent/);
  assert.throws(() => parentTile(0, 1, 0), /level-0 tile has no parent/, "the east root");
  // The east root's grid tiles go up to (0, 1, 0), never to the west root.
  assert.deepEqual(parentTile(1, 2, 1), { L: 0, x: 1, y: 0 });
});

cesiumTest("implicit.is-ancestor", `${IC}:577`, () => {
  // CesiumJS: (0,0,0) is (1,1,1)'s ancestor; (0,0,0) is (3,7,7)'s; (1,0,0)
  // is not (2,3,3)'s. Ours: an ancestor is reached by parentTile, level by
  // level; the two roots are no tile's common ancestor. Left out: "a tile is
  // not its own ancestor" and "(1,1,1) is not (0,0,0)'s": ours has no
  // isAncestor, and here only this test's level comparison answers them.
  const isAncestor = (a, b) => {
    if (b.L <= a.L) return false;
    let t = b;
    while (t.L > a.L) t = parentTile(t.L, t.x, t.y);
    return t.x === a.x && t.y === a.y;
  };
  const T = (L, x, y) => ({ L, x, y });
  assert.equal(isAncestor(T(0, 0, 0), T(1, 1, 1)), true);
  assert.equal(isAncestor(T(0, 0, 0), T(3, 7, 7)), true);
  assert.equal(isAncestor(T(1, 0, 0), T(2, 3, 3)), false);
  // The east root's tiles: (0, 1, 0) is the ancestor of (3, 15, 7), the west root (0, 0, 0) not; across the prime meridian.
  assert.equal(isAncestor(T(0, 1, 0), T(3, 15, 7)), true);
  assert.equal(isAncestor(T(0, 0, 0), T(3, 8, 7)), false);
  assert.equal(isAncestor(T(0, 0, 0), T(3, 7, 7)), true);
});

cesiumTest("implicit.child-order", `${TIU}:28`, () => {
  // cesium-native: (11,2,3) has exactly the four children (12,4,6),
  // (12,5,6), (12,4,7), (12,5,7), x fastest (Morton order). Ours:
  // childTiles gives the four in that order, in either root.
  assert.deepEqual(childTiles(11, 2, 3), [{ L: 12, x: 4, y: 6 }, { L: 12, x: 5, y: 6 }, { L: 12, x: 4, y: 7 }, { L: 12, x: 5, y: 7 }]);
  assert.deepEqual(childTiles(11, 2 + 2 ** 11, 3).map((c) => rootOf(c.L, c.x)), Array(4).fill(null).map((_, k) => ({ root: "e", ix: 4 + (k & 1) })), "the east root's: implicit x 4 and 5");
});

cesiumTest("implicit.subdivision-scheme", `${ISS}:4`, () => {
  // Cesium: a QUADTREE's branching factor is 4. Ours: every tile has four
  // children, and the writer's two roots say QUADTREE. (Cesium's OCTREE, 8,
  // is not ours: octrees have no plan, inventory rows (PHP-271). The game refuses
  // BINARY_TREE as Cesium does, implicit-loader.scheme-refused; its
  // TreeSource also refuses OCTREE, which no test asks.)
  for (const [L, x, y] of [[0, 0, 0], [0, 1, 0], [13, 2 ** 14 - 1, 4000], [17, 0, 2 ** 17 - 1]]) assert.equal(childTiles(L, x, y).length, 4);
  for (const r of W().tileset.root.children) assert.equal(r.implicitTiling.subdivisionScheme, "QUADTREE");
});

cesiumTest("implicit.level-denominator", `${TIU}:236`, () => {
  // cesium-native: level 0, 1, 2 divide the root by 1, 2, 4. Ours: a tile's
  // side is its root's side over 2^L, in degrees, at every level.
  for (const [L, denominator] of [[0, 1], [1, 2], [2, 4], [18, 2 ** 18]]) {
    const b = tileBounds(L, 0, 0);
    assert.equal(b.east - b.west, 180 / denominator, `level ${L}: width`);
    assert.equal(b.north - b.south, 180 / denominator, `level ${L}: height`);
  }
});

cesiumTest("implicit.uri-template", `${TIU}:97`, () => {
  // cesium-native: "tiles/{level}/{x}/{y}" for (11,2,3) gives tiles/11/2/3
  // under the base. Ours: each root's template, relative to tileset.json,
  // filled with its implicit coordinates; grid (11, 2, 3) is the west
  // root's, (11, 2 + 2^11, 3) the east root's with the same implicit ones.
  const [west, east] = W().tileset.root.children;
  const fill = (tpl, L, x, y) => tpl.replaceAll("{level}", L).replaceAll("{x}", x).replaceAll("{y}", y);
  assert.equal(fill(west.content.uri, 11, 2, 3), "w/t/11/2/3.glb");
  assert.equal(fill(west.content.uri, 11, 2, 3), contentUri(11, 2, 3));
  assert.equal(fill(east.content.uri, 11, 2, 3), contentUri(11, 2 + 2 ** 11, 3));
  assert.equal(fill(west.implicitTiling.subtrees.uri, 14, 2, 8963), subtreeUri(14, 2, 8963));
  assert.ok(existsSync(join(W().dir, fill(west.implicitTiling.subtrees.uri, 14, 2, 8963))), "the subtree file is at the template filled, under the tileset's folder");
});

cesiumTest("implicit.morton-relative", `${TIU}:117,133; ${IC}:729`, () => {
  // cesium-native: the Morton index of (11,2,3) is Morton(2,3) = 14 (level
  // not used); relative to root (11,2,3), tile (12,5,6) is 1. CesiumJS:
  // Morton 42 at level 3 is (0, 7). Ours, the bits the writer wrote and
  // readSubtree reads, in the written subtrees:
  // - the root subtree holds levels 0 to 6 with absolute coordinates:
  //   tile (6, 2, 3) is bit (4^6 − 1)/3 + 14 = 1379, its mirror (6, 3, 2)
  //   (bit 1378) is not built;
  // - in the level-7 subtree (7, 0, 70), child subtree (14, 2, 8963) is at
  //   relative (2, 3): child bit 14;
  // - in the T4's subtree (14, 2, 8963), (15, 5, 17926) is relative
  //   (1, 1, 0): Morton 1, bit 2; (17, 16, 71711) is relative (3, 0, 7):
  //   Morton 42, bit 21 + 42 = 63.
  /** Bit i of a written subtree's bitstream `which`, as stored (bit i in byte i/8 at bit i mod 8). */
  const storedBit = (L, x, y, which, i) => {
    const { json, body } = partsOf(W().read(subtreeUri(L, x, y)));
    const v = json.bufferViews[json[which].bitstream];
    assert.ok(v, `${which} of ${L}/${x}/${y} is a bitstream`);
    return bitsOfBytes(body.subarray(v.byteOffset, v.byteOffset + v.byteLength), i + 1)[i];
  };
  const root = subtreeAt(0, 0, 0);
  assert.equal(root.available(6, 2, 3), true, "(6, 2, 3) in the root subtree");
  assert.equal(root.available(6, 3, 2), false, "(6, 3, 2) is not built");
  assert.deepEqual([1379, 1378].map((i) => storedBit(0, 0, 0, "tileAvailability", i)), ["1", "0"], "tile bits 1379 (6, 2, 3) and 1378 (6, 3, 2)");
  const l7 = subtreeAt(7, 0, 70);
  assert.equal(l7.childSubtree(2, 3), true, "child subtree (14, 2, 8963)");
  assert.equal(l7.childSubtree(3, 2), false, "x and y the other way, not built");
  assert.deepEqual([14, 13].map((i) => storedBit(7, 0, 70, "childSubtreeAvailability", i)), ["1", "0"], "child bits 14 (2, 3) and 13 (3, 2)");
  const t4 = subtreeAt(14, 2, 8963);
  assert.equal(t4.available(1, 1, 0), true, "(15, 5, 17926): relative (1, 1, 0)");
  assert.equal(t4.available(3, 0, 7), true, "(17, 16, 71711): relative (3, 0, 7)");
  assert.equal(t4.content(3, 0, 7), true);
  assert.equal(t4.available(3, 7, 0), false, "(3, 7, 0) is not built");
  assert.deepEqual([2, 63, 21 + 21].map((i) => storedBit(14, 2, 8963, "tileAvailability", i)), ["1", "1", "0"], "tile bits 2 (Morton 1 at level 1), 63 (Morton 42 at level 3), 42 ((3, 7, 0))");
});

cesiumTest("implicit.offset-in-subtree", `${IC}:305; ${TIU}:205`, () => {
  // CesiumJS: (0,0,0) → (2,3,3) is offset (2,3,3); (1,1,1) → (2,2,2) is
  // (1,0,0). cesium-native: root (0,0,0) and (11,2,3) → (11,2,3); (11,2,3)
  // and itself → (0,0,0); (11,2,3) and (12,5,7) → (1,1,1). Ours: a tile's
  // bit is in its own subtree, at its offset from the subtree's root.
  // Left out: CesiumJS's (1,1,1) → (2,2,2) = (1,0,0), an offset from a tile
  // that is not a subtree's root (ours has offsets only from a subtree's
  // root). Not translated: CesiumJS's :268 (an offset to a tile that is not
  // a descendant throws): ours has no offset function; readSubtree takes
  // coordinates relative to its root and does not check them (PHP-246).
  const t4 = subtreeAt(14, 2, 8963);
  assert.equal(t4.available(0, 0, 0), true, "the T4 itself: offset (0, 0, 0), bit 0");
  assert.equal(t4.available(1, 1, 1), true, "(15, 5, 17927): offset (1, 1, 1) (cesium-native's (12, 5, 7) from (11, 2, 3))");
  assert.equal(t4.available(2, 3, 3), true, "(16, 11, 35855): offset (2, 3, 3) (CesiumJS's (0,0,0) → (2,3,3))");
  assert.equal(t4.available(2, 2, 0), true, "(16, 10, 35852): offset (2, 2, 0)");
  assert.equal(t4.available(1, 0, 0), false, "(15, 4, 17926): offset (1, 0, 0), not built");
  // In the root subtree the offset is the tile's own coordinates.
  assert.equal(subtreeAt(0, 0, 0).available(6, 2, 3), true);
});

cesiumTest("implicit.subtree-of-tile", `${IC}:426,490,679,685,692; ${TIU}:183`, () => {
  // CesiumJS (subtreeLevels 2): levels 0 and 2 are subtree roots (1 and 3
  // the bottoms); (3,7,7) is in subtree (2,3,3), (1,1,1) in (0,0,0); the
  // parent subtree of (4,15,15) is (2,3,3), of (2,x,y) the root (0,0,0);
  // only (0,0,0) is the tileset's root. Not translated: :478 (the parent
  // subtree of a tile in the root subtree throws): ours has no
  // parent-subtree function. cesium-native: (10,2,3) is its own subtree's root at
  // subtreeLevels 5, in (8,0,0) at 4. Ours, subtreeLevels 7: subtree files
  // at levels 0, 7 and 14 only; a tile at L is in the subtree at L − L mod
  // 7, (x, y) >> (L mod 7); the bottom of a subtree (levels 6 and 13) has
  // its children in the next subtree, named by the child bits.
  const w = W();
  for (const root of ["w", "e"]) assert.deepEqual(readdirSync(join(w.dir, root, "s")).map(Number).sort((a, b) => a - b), root === "w" ? [0, 7, 14] : [0], `${root}: subtree files at levels 0, 7, 14 only`);
  assert.equal(w.tileset.root.children.length, 2, "two implicit roots, each the level-0 tile of its half");
  // (10, 2, 3) → ours (14, 2, 8963): its own subtree's root. (10, 0, 560) (cesium-native's (10,2,3) at 4 levels) is in (7, 0, 70), 3 levels down.
  assert.equal(subtreeAt(14, 2, 8963).available(0, 0, 0), true);
  assert.equal(existsSync(join(w.dir, subtreeUri(10, 0, 560))), false, "no subtree file at level 10");
  assert.equal(subtreeAt(7, 0, 70).available(3, 0, 560 - (70 << 3)), true, "(10, 0, 560) in (7, 0, 70) at offset (3, 0, 0)");
  // (8, 0, 140) (CesiumJS's (3,7,7) moved) is in (7, 0, 70); (6, 2, 3) (CesiumJS's (1,1,1)) in the root subtree.
  assert.equal(subtreeAt(7, 0, 70).available(1, 0, 0), true);
  assert.equal(subtreeAt(0, 0, 0).available(6, 2, 3), true);
  // Parent subtrees: (14, 2, 8963)'s is (7, 0, 70) (child bit Morton(2, 3)); (7, 0, 70)'s is the root subtree (child bit Morton(0, 70)).
  assert.equal(subtreeAt(7, 0, 70).childSubtree(2, 3), true);
  assert.equal(subtreeAt(0, 0, 0).childSubtree(0, 70), true);
  // The bottom of the level-7 subtree, (13, 1, 4481): its children are not tile bits there but the child subtree (14, 2, 8963).
  assert.equal(subtreeAt(7, 0, 70).available(6, 1, 4481 - (70 << 6)), true, "(13, 1, 4481) at the subtree's bottom");
});
