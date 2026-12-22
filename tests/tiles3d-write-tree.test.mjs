// Contract tests of the writer's world tree (pipeline/lib/tiles3d-write.mjs
// writeWorld; docs/TILES3D_FORMAT.md): its tileset.json, its availability
// and its child subtrees, read back by the build's subtree reader
// (pipeline/lib/glb-read.mjs readSubtree). Each test's comment says what
// Cesium does with such a tree (CesiumJS 1.148 Implicit3DTileContentSpec.js,
// Cesium3DTilesetSpec.js, Cesium3DTileSpec.js; cesium-native v0.67.0
// TestTilesetJsonLoader.cpp, TestTilesetReader.cpp, TestBoundingVolume.cpp,
// TestTileBoundingVolumes.cpp): those rows are not translated here, since
// nothing of ours reads a tileset.json on this side (the game's TreeSource
// does: game/tests/cesium_tileset_test.gd). Every cell is made up.

import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";

import { readSubtree } from "../pipeline/lib/glb-read.mjs";
import { subtreeUri } from "../pipeline/lib/quad-grid.mjs";
import { cleanup, writeCells } from "./cesium/world.mjs";

test.after(cleanup);

const ROOT_ERROR = 26214.4;
/** A made-up cell either side of the prime meridian and one by the 180° line. */
const CELLS = [[2 ** 16 - 1, 40000], [2 ** 16, 40000], [2 ** 17 - 1, 25000]];

/** Every key path in a JSON value. */
function keysOf(v, path = "", out = []) {
  if (Array.isArray(v)) v.forEach((x, i) => keysOf(x, `${path}[${i}]`, out));
  else if (v && typeof v === "object") for (const [k, x] of Object.entries(v)) out.push(`${path}.${k}`), keysOf(x, `${path}.${k}`, out);
  return out;
}

test("tileset.tree-from-writer (a contract test: the writer's tileset.json is the contract's tree)", () => {
  // Cesium reads a tileset.json into a tree: asset version, the tileset's
  // and each tile's geometricError, refine, a region bounding volume as
  // [west, south, east, north, minimum height, maximum height] in radians
  // (negative heights kept: [-1.2, -1.2, 0, 0, -34, -30]), children; an
  // implicit root may be the child of an explicit root, its subtree at
  // (0, 0, 0) the template's "subtrees/0/0/0.subtree". Ours, read from the
  // file the writer wrote: version 1.1, the explicit root without content
  // over the two implicit roots (west, east), every number exactly the
  // contract's, no gltfUpAxis (Y up, glTF's own: Cesium's loader's up axis
  // Y). Left out: Cesium's box and sphere volumes, ADD refinement and
  // tileset properties (ours has none of them).
  const w = writeCells("tree", CELLS);
  const t = JSON.parse(readFileSync(join(w.dir, "tileset.json"), "utf8"));
  assert.equal(t.asset.version, "1.1");
  assert.equal(t.asset.gltfUpAxis, undefined, "no gltfUpAxis: Y up");
  assert.deepEqual(Object.keys(t).sort(), ["asset", "geometricError", "metadata", "root", "schema"], "no other top-level field (no extensions, extensionsUsed, extensionsRequired, properties)");
  assert.equal(t.geometricError, 2 * ROOT_ERROR);
  const r = t.root;
  assert.equal(r.geometricError, 2 * ROOT_ERROR);
  assert.equal(r.refine, "REPLACE");
  assert.equal(r.content, undefined, "the explicit root has no content");
  assert.deepEqual(r.boundingVolume.region, [-Math.PI, -Math.PI / 2, Math.PI, Math.PI / 2, -4096, 12288]);
  assert.equal(r.children.length, 2);
  const [west, east] = r.children;
  assert.deepEqual(west.boundingVolume.region, [-Math.PI, -Math.PI / 2, 0, Math.PI / 2, -4096, 12288], "west: [W, S, E, N, minH, maxH]");
  assert.deepEqual(east.boundingVolume.region, [0, -Math.PI / 2, Math.PI, Math.PI / 2, -4096, 12288], "east");
  for (const [name, k] of [["west", west], ["east", east]]) {
    const [, , , , lo, hi] = k.boundingVolume.region;
    assert.ok(lo < 0 && lo < hi, `${name}: a negative minimum height below the maximum`);
    assert.equal(k.geometricError, ROOT_ERROR, `${name}: geometricError`);
    assert.equal(k.refine, "REPLACE", `${name}: refine`);
    assert.equal(k.children, undefined, `${name}: an implicit root has no explicit children`);
    const p = name[0];
    assert.equal(k.content.uri, `${p}/t/{level}/{x}/{y}.glb`);
    assert.deepEqual(k.implicitTiling, { subdivisionScheme: "QUADTREE", subtreeLevels: 7, availableLevels: 19, subtrees: { uri: `${p}/s/{level}/{x}/{y}.subtree` } });
    // The implicit root at (0, 0, 0): its subtree file is the template filled so.
    assert.ok(existsSync(join(w.dir, k.implicitTiling.subtrees.uri.replace("{level}", 0).replace("{x}", 0).replace("{y}", 0))), `${name}: its subtree at (0, 0, 0)`);
  }
  assert.ok(Object.is(west.boundingVolume.region[0], -Math.PI) && Object.is(east.boundingVolume.region[2], Math.PI), "±π exactly");
  // No transform anywhere (the contract: metres, no transform in the tileset).
  assert.deepEqual(keysOf(t).filter((k) => /\.transform$/.test(k)), []);
});

/** Eight made-up cells, one in each of the west root's level-2 tiles (0,0) (1,0) (0,1) (1,1) (0,2) (1,2) (0,3) (1,3). */
const L2_TILES = [[0, 0], [1, 0], [0, 1], [1, 1], [0, 2], [1, 2], [0, 3], [1, 3]];
const L2_CELLS = L2_TILES.map(([x, y]) => [x * 2 ** 14 + 3000, y * 2 ** 14 + 8000]);
const preorder = (s, maxD) => {
  const out = [];
  const walk = (d, x, y) => {
    if (!s.available(d, x, y)) return;
    out.push([d, x, y]);
    if (d < maxD) for (const [dx, dy] of [[0, 0], [1, 0], [0, 1], [1, 1]]) walk(d + 1, 2 * x + dx, 2 * y + dy);
  };
  walk(0, 0, 0);
  return out;
};

test("implicit.tree-from-availability (a contract test: the writer's availability gives the tree its cells make)", () => {
  // Cesium (subtreeLevels 2, tiles 11010, content 01010): the root has two
  // children, L1 (0,0) and (0,1), each with four child-subtree roots at L2;
  // preorder [0,0,0] [1,0,0] [2,0,0] [2,1,0] [2,0,1] [2,1,1] [1,0,1] [2,0,2]
  // [2,1,2] [2,0,3] [2,1,3]; a tile without its content bit has no content.
  // Ours: eight made-up cells, one under each of those L2 tiles of the west
  // root, give the same tree in the west root's level-0 subtree (its first
  // three levels; ours go on to level 6), Morton order within each level,
  // the root's 2 children and each L1 tile's 4, and no content above grid
  // level 14. Left out: Cesium's 0 children at L2 (there its subtree ends
  // and child subtrees begin; ours goes on, so each L2 tile has a child),
  // and :519's content URIs (nothing of ours fills a template on this side:
  // the game's uri.templates).
  const w = writeCells("tree8", L2_CELLS);
  const s = readSubtree(w.read("w/s/0/0/0.subtree"));
  const got = preorder(s, 2);
  assert.deepEqual(got, [[0, 0, 0], [1, 0, 0], [2, 0, 0], [2, 1, 0], [2, 0, 1], [2, 1, 1], [1, 0, 1], [2, 0, 2], [2, 1, 2], [2, 0, 3], [2, 1, 3]]);
  const kids = got.filter(([d]) => d < 2).map(([d, x, y]) => [[0, 0], [1, 0], [0, 1], [1, 1]].filter(([dx, dy]) => s.available(d + 1, 2 * x + dx, 2 * y + dy)).length);
  assert.deepEqual(kids, [2, 4, 4], "the children of the root and of the two L1 tiles");
  for (let d = 0; d < 7; d += 1) for (let x = 0; x < 2 ** d; x += 1) for (let y = 0; y < 2 ** d; y += 1) assert.equal(s.content(d, x, y), false, `no content at level ${d} (${x}, ${y})`);
  // Content exactly where the built tiles are (level 14 to 18): a T4 subtree.
  const [cx, cy] = L2_CELLS[5];
  const t4 = readSubtree(w.read(subtreeUri(14, cx >> 2, cy >> 2)));
  assert.equal(t4.content(0, 0, 0), true, "the T4 tile has content");
  assert.equal(t4.content(2, cx & 3, cy & 3), true, "its cell has content");
  assert.equal(t4.available(2, (cx & 3) ^ 1, cy & 3), false, "the cell beside it is not built");
});

test("implicit.child-subtrees (a contract test: the writer's child subtrees are where the template says)", () => {
  // Cesium: the root subtree is the template filled at (0, 0, 0)
  // (".../0/0/0.subtree"); a subtree's child-subtree bits name the child
  // subtrees (8 at L2: (0,0) (1,0) (0,1) (1,1) (0,2) (1,2) (0,3) (1,3)),
  // each fetched at its template URI. Ours (subtreeLevels 7): the west
  // root's level-0 subtree names exactly the eight cells' level-7 tiles,
  // each written at its root's subtree template, and no other level-7
  // subtree exists; both roots' level-0 subtrees are the templates at
  // (0, 0, 0). Left out: :242's child-subtree placeholders made only when
  // asked for (readSubtree reads one file and makes no tiles; the game's
  // TreeSource reads a child subtree when its parent's bit names it:
  // tileset.implicit-roots-read).
  const w = writeCells("children8", L2_CELLS);
  const t = w.tileset;
  for (const [k, p] of [[0, "w"], [1, "e"]]) {
    const tpl = t.root.children[k].implicitTiling.subtrees.uri;
    assert.equal(tpl.replace("{level}", 0).replace("{x}", 0).replace("{y}", 0), `${p}/s/0/0/0.subtree`);
    assert.ok(existsSync(join(w.dir, `${p}/s/0/0/0.subtree`)));
  }
  const s = readSubtree(w.read("w/s/0/0/0.subtree"));
  const want = L2_CELLS.map(([cx, cy]) => [cx >> 9, cy >> 9]).sort((a, b) => a[1] - b[1] || a[0] - b[0]);
  const got = [];
  for (let y = 0; y < 128; y += 1) for (let x = 0; x < 128; x += 1) if (s.childSubtree(x, y)) got.push([x, y]);
  assert.deepEqual(got, want, "the child subtrees at level 7");
  assert.equal(s.childSubtrees(), 8);
  const files = readdirSync(join(w.dir, "w/s/7"), { recursive: true }).filter((f) => f.endsWith(".subtree")).sort();
  assert.deepEqual(files, want.map(([x, y]) => `${x}/${y}.subtree`).sort(), "exactly those level-7 subtree files");
  const tpl = t.root.children[0].implicitTiling.subtrees.uri;
  for (const [x, y] of want) assert.equal(tpl.replace("{level}", 7).replace("{x}", x).replace("{y}", y), subtreeUri(7, x, y));
  assert.equal(readSubtree(w.read("e/s/0/0/0.subtree")).childSubtrees(), 0, "the east root's subtree names none");
});

test("a world needs at least one complete cell before it can be published", () => {
  assert.throws(() => writeCells("empty", []), /no built cell/);
});
