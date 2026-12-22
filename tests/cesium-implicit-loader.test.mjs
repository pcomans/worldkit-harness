// Cesium's implicit-loader tests, translated to what a 3D Tiles viewer derives from the world tree
// the build's writer writes (pipeline/lib/tiles3d-write.mjs writeWorld,
// tileGlb) and the build's tile reader (pipeline/lib/glb-read.mjs
// readTile): the two roots' implicit tiling, the region of each implicit
// tile, the file a tile's content is at, no file for a tile without
// content, and garbage content refused. The game's reader (TreeSource)
// has its side in game/tests/cesium_implicit_test.gd. Made-up cells only,
// on the 180° line, the prime meridian (the two roots' shared side) and
// the equator.
//
// Cesium's loader has one implicit root over the whole globe (2 tiles
// across at level 1); ours has two (WorldCRS84Quad's two level-0 tiles,
// docs/TILES3D_FORMAT.md), so Cesium's level-1 tiles are our level-0
// roots' halves: each case says how its numbers were moved.
//
// Translated from cesium-native v0.67.0 (Cesium3DTilesSelection/test/TestImplicitQuadtreeLoader.cpp,
// Cesium3DTiles/test/TestImplicitTilingUtilities.cpp): Apache License 2.0;
// sources, copyright and changes in tests/cesium/support.mjs. Each case
// says what it changes from Cesium. implicit-loader.tileset-parse and
// implicit-loader.content-unavailable-not-written are contract tests of our
// writer. The octree loader (PHP-271) is a row of the inventory in
// docs/CESIUM_TESTS.md, not a test here.

import assert from "node:assert/strict";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";

import { readSubtree, readTile } from "../pipeline/lib/glb-read.mjs";
import { contentUri, gridX, subtreeUri, tileBounds } from "../pipeline/lib/quad-grid.mjs";
import { writeFlatWorld } from "./cesium/make-worlds.mjs";
import { cesiumTest } from "./cesium/support.mjs";
import { cleanup, cellsTiles, scratchDir, writeCells } from "./cesium/world.mjs";

test.after(cleanup);

const TIQL = "Cesium3DTilesSelection/test/TestImplicitQuadtreeLoader.cpp";
const TIU = "Cesium3DTiles/test/TestImplicitTilingUtilities.cpp";
const PI = Math.PI;

/** Cells on the edge lines: the 180° line (both roots' outer columns), the prime meridian (both roots' inner ones), the equator. */
const EDGE_CELLS = [[0, 36000], [2 ** 17 - 1, 36000], [2 ** 16 - 1, 2 ** 15 - 1], [2 ** 16, 2 ** 15]];

/** The region a viewer derives for implicit tile (L, ix, iy) of a root: its root's region split 2^L ways each way (3D Tiles 1.1, implicit tiling). */
function derived(root, L, ix, iy) {
  const [w, s, e, n, lo, hi] = root.boundingVolume.region;
  const k = 2 ** L;
  return [w + (ix * (e - w)) / k, s + (iy * (n - s)) / k, w + ((ix + 1) * (e - w)) / k, s + ((iy + 1) * (n - s)) / k, lo, hi];
}
const nearAll = (got, want, what) => got.forEach((v, i) => assert.ok(Math.abs(v - want[i]) <= 1e-15, `${what}[${i}]: ${v}, not ${want[i]}`));

test("implicit-loader.tileset-parse (a contract test: the two roots' implicit tiling as written)", () => {
  // Not a translation (ImplicitTilesetSpec.js:72 reads Cesium's own root,
  // subtreeLevels 3, ADD, geometricError 500, which TreeSource does not
  // take; untranslated). CesiumJS reads an implicit root: QUADTREE, subtreeLevels 3,
  // availableLevels 5, its region, refine, geometricError 500, content and
  // subtree templates resolved against the tileset's URL. Ours, written:
  // two roots, each QUADTREE, subtreeLevels 7, availableLevels 19, its
  // half of the world as a region, REPLACE, geometricError 26214.4, and
  // templates relative to tileset.json under which every built tile and
  // every subtree is found.
  const w = writeCells("tileset", EDGE_CELLS);
  const [west, east] = w.tileset.root.children;
  for (const [r, name, region] of [[west, "w", [-PI, -PI / 2, 0, PI / 2, -4096, 12288]], [east, "e", [0, -PI / 2, PI, PI / 2, -4096, 12288]]]) {
    assert.deepEqual(r.implicitTiling, { subdivisionScheme: "QUADTREE", subtreeLevels: 7, availableLevels: 19, subtrees: { uri: `${name}/s/{level}/{x}/{y}.subtree` } });
    assert.deepEqual(r.boundingVolume, { region });
    assert.equal(r.refine, "REPLACE");
    assert.equal(r.geometricError, 26214.4);
    assert.deepEqual(r.content, { uri: `${name}/t/{level}/{x}/{y}.glb` });
  }
  const fill = (tpl, L, x, y) => tpl.replace("{level}", L).replace("{x}", x).replace("{y}", y);
  for (const t of cellsTiles(EDGE_CELLS)) {
    const r = t.x < 2 ** t.L ? west : east;
    const ix = t.x - (r === east ? 2 ** t.L : 0);
    assert.ok(existsSync(join(w.dir, fill(r.content.uri, t.L, ix, t.y))), `${t.L}/${t.x}/${t.y} at ${fill(r.content.uri, t.L, ix, t.y)}`);
    const sL = t.L - (t.L % 7);
    assert.ok(existsSync(join(w.dir, fill(r.implicitTiling.subtrees.uri, sL, ix >> (t.L - sL), t.y >> (t.L - sL)))), `${t.L}/${t.x}/${t.y}: its subtree`);
  }
});

cesiumTest("implicit-loader.derived-regions", `${TIQL}:381; ${TIU}:897`, () => {
  // cesium-native: one root over the globe, region (−π, −π/2, π, π/2),
  // heights 0 to 100: its level-1 tiles are the four quarters, (1,1,0)
  // (0, −π/2)..(π, 0); the children of (1,1,0): (2,2,0) (0, −π/2)..(π/2,
  // −π/4), (2,3,0) (π/2, −π/2)..(π, −π/4), (2,2,1) (0, −π/4)..(π/2, 0),
  // (2,3,1) (π/2, −π/4)..(π, 0); heights the root's throughout. And
  // (TestImplicitTilingUtilities.cpp:897) the region part of a volume
  // splits alike. Ours: the two roots are cesium-native's level-0 halves
  // (west −π..0, east 0..π), our level 1 its level 2 cut once more
  // east-west. Each case: the region a viewer derives from our written
  // root (3D Tiles' rule) and our grid's own tileBounds of that tile are
  // both the expected rectangle; heights −4096..12288 throughout. Left
  // out: :897's box and S2 parts (our roots' volume is a region alone).
  const w = writeCells("regions", [[0, 36000]]);
  const [west, east] = w.tileset.root.children;
  for (const r of [west, east]) assert.deepEqual(Object.keys(r.boundingVolume), ["region"]);
  const H = [-4096, 12288];
  const D = PI / 180;
  const cases = [
    ["w", west, 0, 0, 0, [-PI, -PI / 2, 0, PI / 2], "west (0, 0, 0)"],
    ["e", east, 1, 0, 0, [0, -PI / 2, PI / 2, 0], "east (1, 0, 0)"],
    ["e", east, 1, 1, 1, [PI / 2, 0, PI, PI / 2], "east (1, 1, 1): 180° and the north pole"],
    ["w", west, 1, 0, 0, [-PI, -PI / 2, -PI / 2, 0], "west (1, 0, 0): 180° and the south pole"],
    ["e", east, 2, 0, 0, [0, -PI / 2, PI / 4, -PI / 4], "east (2, 0, 0)"],
    ["e", east, 2, 1, 0, [PI / 4, -PI / 2, PI / 2, -PI / 4], "east (2, 1, 0)"],
    ["e", east, 2, 0, 1, [0, -PI / 4, PI / 4, 0], "east (2, 0, 1)"],
    ["e", east, 2, 1, 1, [PI / 4, -PI / 4, PI / 2, 0], "east (2, 1, 1)"],
    ["w", west, 2, 3, 3, [-PI / 4, PI / 4, 0, PI / 2], "west (2, 3, 3): the prime meridian and the north pole"],
  ];
  for (const [name, root, L, ix, iy, rect, what] of cases) {
    nearAll(derived(root, L, ix, iy), [...rect, ...H], `${what}, derived`);
    const b = tileBounds(L, gridX(name, L, ix), iy);
    nearAll([b.west * D, b.south * D, b.east * D, b.north * D], rect, `${what}, tileBounds`);
  }
});

test("implicit-loader.content-unavailable-not-written (a contract test: no file for a tile without content)", () => {
  // Not a translation (TestImplicitQuadtreeLoader.cpp:98 is cesium-native's
  // loader giving empty content without a request; untranslated).
  // cesium-native: a tile available without content gets empty content at
  // once, with no request. Ours: the levels above 14 are available without
  // content and have no file, so a viewer requests exactly the tiles with
  // content bits, and each of those has its file.
  const w = writeCells("no-content", [[0, 36000]]);
  const files = new Set();
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      const p = join(dir, name);
      if (statSync(p).isDirectory()) walk(p);
      else if (name.endsWith(".glb")) files.add(p.slice(w.dir.length + 1));
    }
  };
  walk(w.dir);
  const want = new Set(cellsTiles([[0, 36000]]).map((t) => contentUri(t.L, t.x, t.y)));
  assert.deepEqual([...files].sort(), [...want].sort(), "a file for each tile with content, no other");
  // Every tile available in the subtrees down the cell's line: with content (and a file) at 14 to 18, without (and no file) above.
  const t4 = readSubtree(w.read(subtreeUri(14, 0, 9000)));
  const l7 = readSubtree(w.read(subtreeUri(7, 0, 70)));
  const root = readSubtree(w.read(subtreeUri(0, 0, 0)));
  for (let L = 0; L <= 18; L += 1) {
    const x = 0;
    const y = L <= 16 ? 36000 >> (16 - L) : 36000 << (L - 16);
    const [s, d] = L < 7 ? [root, L] : L < 14 ? [l7, L - 7] : [t4, L - 14];
    const sx = L < 7 ? 0 : 0;
    const sy = L < 7 ? 0 : L < 14 ? 70 : 9000;
    const rx = x - (sx << d);
    const ry = y - (sy << d);
    assert.equal(s.available(d, rx, ry), true, `${L}/${x}/${y} available`);
    assert.equal(s.content(d, rx, ry), L >= 14, `${L}/${x}/${y}: content only at 14 to 18`);
    assert.equal(existsSync(join(w.dir, contentUri(L, x, y))), L >= 14, `${L}/${x}/${y}: a file only with content`);
  }
});

cesiumTest("implicit-loader.content-at-template", `${TIQL}:134`, () => {
  // cesium-native: content available, tile (2,1,1) fetches
  // content/2.1.1.b3dm, a model. Ours: the writer's meshopt tile at its
  // root's template filled with its implicit coordinates reads as that
  // tile (readTile), in either root: a cell east of the prime meridian
  // (the east root's first column, implicit x 0) and its T4.
  const dir = join(scratchDir("template"), "world");
  mkdirSync(dir);
  writeFlatWorld(dir, { cells: [[2 ** 16, 30000]], start: [2 ** 16, 30000] });
  const tileset = JSON.parse(readFileSync(join(dir, "tileset.json"), "utf8"));
  const east = tileset.root.children[1];
  for (const [L, ix, y] of [[16, 0, 30000], [14, 0, 7500], [18, 3, 120003]]) {
    const rel = east.content.uri.replace("{level}", L).replace("{x}", ix).replace("{y}", y);
    const tile = readTile(readFileSync(join(dir, rel)), { L, x: gridX("e", L, ix), y });
    assert.equal(tile.json.asset.extras.tile, `${L}/${gridX("e", L, ix)}/${y}`, rel);
    assert.ok(tile.meshes().length > 0, `${rel}: a mesh`);
  }
});

cesiumTest("implicit-loader.garbage-content-refused", `${TIQL}:187`, () => {
  // cesium-native: 20 zero bytes as a tile's content: the load fails. Ours: readTile refuses them by name.
  assert.throws(() => readTile(Buffer.alloc(20), { L: 16, x: 2 ** 16, y: 30000 }), /not a glTF 2 binary/);
});
