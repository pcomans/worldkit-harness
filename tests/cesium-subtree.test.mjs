// Cesium's subtree-availability tests, translated to the build's own
// subtree reader (pipeline/lib/glb-read.mjs readSubtree; the game's reader
// has the same tests in game/tests/cesium_subtree_test.gd): bitstreams,
// constants, a shared view, the bit of a tile and of a child subtree, and
// what a reader does with a tile outside the subtree. Subtree files are
// made from Cesium's own descriptions (tests/cesium/subtree-bytes.mjs).
//
// Translated from CesiumJS 1.148 (packages/engine/Specs/Scene/
// ImplicitSubtreeSpec.js): Apache License 2.0; sources, copyright and
// changes in tests/cesium/support.mjs. Each test's comment names what it
// changes from Cesium and what it leaves out. External buffers and the
// pre-1.1 form (PHP-272) are rows of the inventory in docs/CESIUM_TESTS.md,
// not tests here.

import assert from "node:assert/strict";

import { readSubtree } from "../pipeline/lib/glb-read.mjs";
import { cesiumTest, mustRefuse, same } from "./cesium/support.mjs";
import { CONSTANT_QUADTREE, INTERNAL_QUADTREE, descriptorBit, edited, fromTileIndex, subtreeFile } from "./cesium/subtree-bytes.mjs";

const IS = "packages/engine/Specs/Scene/ImplicitSubtreeSpec.js";

/** (x, y) of Morton index j. */
const demorton = (j) => {
  const { x, y } = fromTileIndex((4 ** 2 - 1) / 3 + j); // level-2 offset 5, then the Morton part
  return { x, y };
};

/** Cesium's expectTileAvailability / expectContentAvailability / expectChildSubtreeAvailability, by coordinates. */
function expectAvailability(s, desc) {
  for (let i = 0; i < desc.lengthTile; i += 1) {
    const { d, x, y } = fromTileIndex(i);
    assert.equal(s.available(d, x, y), descriptorBit(desc.tile, i), `tile ${i} (${d}, ${x}, ${y})`);
    if (desc.content !== undefined) assert.equal(s.content(d, x, y), descriptorBit(desc.content, i), `content ${i} (${d}, ${x}, ${y})`);
  }
  for (let j = 0; j < desc.lengthChild; j += 1) {
    const { x, y } = demorton(j);
    assert.equal(s.childSubtree(x, y), descriptorBit(desc.child, j), `child subtree ${j} (${x}, ${y})`);
  }
}

cesiumTest("subtree.internal-buffer", `${IS}:300`, () => {
  // tile 11010, content 11000, child subtrees 1111000010100000 from one internal buffer.
  expectAvailability(readSubtree(subtreeFile(INTERNAL_QUADTREE)), INTERNAL_QUADTREE);
});

cesiumTest("subtree.shared-bitstream", `${IS}:512`, () => {
  // Tile and content availability are the same view (bitstream 0). Left
  // out: Cesium's view is in an external buffer, fetched once (external
  // buffers have no plan, an inventory row, PHP-272); ours is in
  // the internal one.
  const desc = { tile: "11010", content: "11010", shareContent: true, child: "1111000010100000", lengthTile: 5, lengthChild: 16 };
  expectAvailability(readSubtree(subtreeFile(desc)), desc);
});

cesiumTest("subtree.quadtree-constants", `${IS}:367,670`, () => {
  // Every tile and content available (constant 1), no child subtree
  // (constant 0): no buffer at all. (Cesium's :367 reads these constants
  // from a JSON subtree, :670 from a binary one; ours is the binary file
  // for both.)
  expectAvailability(readSubtree(subtreeFile(CONSTANT_QUADTREE)), CONSTANT_QUADTREE);
});

cesiumTest("subtree.constant-only", `${IS}:1080`, () => {
  // Cesium's octree case as a quadtree of three levels: tiles 1, content 0, child subtrees 0, no buffers.
  const desc = { tile: 1, content: 0, child: 0, lengthTile: 21, lengthChild: 64 };
  expectAvailability(readSubtree(subtreeFile(desc)), desc);
});

cesiumTest("subtree.level-offset", `${IS}:708`, () => {
  // Cesium (octree): the bits of level 2 start at 9. A quadtree's level d
  // starts at (4^d − 1)/3: 1, 5. Only the first bit of levels 0 to 2 set
  // here, so a reader reading the wrong offset reads another level's bit.
  const bits = Array(21).fill("0");
  for (const i of [0, 1, 5]) bits[i] = "1";
  const desc = { tile: bits.join(""), content: 0, child: 0, lengthTile: 21, lengthChild: 64 };
  const s = readSubtree(subtreeFile(desc));
  assert.equal(s.available(1, 0, 0), true, "level 1's first bit, at 1");
  assert.equal(s.available(2, 0, 0), true, "level 2's first bit, at 5");
  assert.equal(s.available(2, 1, 0), false);
  assert.equal(s.available(1, 1, 0), false);
});

cesiumTest("subtree.tile-index", `${IS}:802`, () => {
  // Tiles 11000: (1, 0, 0) is bit 1 (available, with content), (1, 1, 1) is
  // bit 4 (not). Left out: Cesium's getTileIndex (1 and 4); ours has no
  // index, only the answer by coordinates.
  const desc = { tile: "11000", content: "11000", child: "1000000000000000", lengthTile: 5, lengthChild: 16 };
  const s = readSubtree(subtreeFile(desc));
  assert.equal(s.available(1, 0, 0), true);
  assert.equal(s.content(1, 0, 0), true);
  assert.equal(s.available(1, 1, 1), false);
  assert.equal(s.content(1, 1, 1), false);
});

cesiumTest("subtree.child-subtree-index", `${IS}:937`, () => {
  // Child subtrees 1000…: (0, 0) is bit 0 (available), (1, 1) is bit 3
  // (not). Left out: Cesium's getChildSubtreeIndex (0 and 3); ours has no
  // index.
  const desc = { tile: "11000", content: "11000", child: "1000000000000000", lengthTile: 5, lengthChild: 16 };
  const s = readSubtree(subtreeFile(desc));
  assert.equal(s.childSubtree(0, 0), true);
  assert.equal(s.childSubtree(1, 1), false);
});

cesiumTest("subtree.tile-outside-refused", `${IS}:741`, () => {
  // CesiumJS: a two-level subtree rooted at level 2 (levels 2 and 3) throws
  // for a tile at level 0 (above its root) and at level 5 (below its last).
  // Ours takes levels relative to the subtree's root: -2 and 3. It must
  // refuse both, never answer with another tile's bit. (cesium-native
  // answers false for such tiles; ours follows CesiumJS here, so the
  // cesium-native cases are left out of implicit-subtree.constant-availability
  // and implicit-subtree.bitstream-ids.) Not translated: :878, the child
  // subtree asked at a level other than the child subtrees': our
  // childSubtree(x, y) takes no level.
  const desc = { tile: "11000", content: "11000", child: "1000000000000000", lengthTile: 5, lengthChild: 16 };
  const s = readSubtree(subtreeFile(desc));
  mustRefuse(() => s.available(-2, 0, 0), /level/, "level 0, above the subtree's root at level 2");
  mustRefuse(() => s.available(3, 0, 0), /level/, "level 5, below the subtree's last level 3");
});

cesiumTest("subtree.view-without-byte-offset", `${IS}:3216`, () => {
  // CesiumJS reads a view without byteOffset as offset 0: tiles 11111 in
  // that view, content and child subtrees constant 0. Ours must read it the
  // same. (Cesium's subtree is glTF-encoded; ours binary.)
  const desc = { tile: "11111", content: 0, child: 0, lengthTile: 5, lengthChild: 16, omit: [["bufferViews", 0, "byteOffset"]] };
  const s = readSubtree(subtreeFile(desc));
  for (let i = 0; i < 5; i += 1) {
    const { d, x, y } = fromTileIndex(i);
    assert.equal(s.available(d, x, y), true, `tile ${i} read as available (offset 0), not as another bit`);
  }
  assert.equal(s.content(0, 0, 0), false, "content of the root");
  assert.equal(s.childSubtree(0, 0), false, "child subtree 0");
});

cesiumTest("subtree.missing-content-availability", `${IS}:633,1247,1295`, () => {
  // CesiumJS reads a subtree without contentAvailability as content
  // constant 0: tiles 11010 and child subtrees 1111000010100000 as given,
  // no content anywhere (:633); and one whose contentAvailability has two
  // entries as two contents' availability (:1247, and :1295 in the legacy
  // schema). Ours refuses both, naming contentAvailability: a deliberate
  // difference from Cesium (the owner's ruling, 2026-12-03; the contract
  // has one in every subtree, docs/TILES3D_FORMAT.md, Subtrees: "Each has
  // `tileAvailability`, `contentAvailability` (one) and
  // `childSubtreeAvailability`"). The game's reader refuses them so
  // ("contentAvailability is not a list of one"). Left out: :1247's second
  // entry as a bitstream (10011) in an external buffer (an external buffer
  // is subtree.unused-external-buffer) and the legacy schema's keys.
  const desc = { tile: "11010", child: "1111000010100000", lengthTile: 5, lengthChild: 16 };
  const two = { ...desc, content: "11000" };
  const cases = [
    ["a subtree without contentAvailability", () => subtreeFile(desc)],
    ["a subtree with two contentAvailability entries", () => edited(subtreeFile(two), (json) => void json.contentAvailability.push({ constant: 1 }))],
  ];
  const wrong = [];
  for (const [what, file] of cases) {
    try {
      mustRefuse(() => readSubtree(file()), /contentAvailability/, what);
    } catch (e) {
      wrong.push(e.message);
    }
  }
  if (wrong.length) throw new Error(wrong.join("; "));
});

cesiumTest("subtree.legacy-buffer-view-refused", `${IS}:437`, () => {
  // CesiumJS reads the legacy schema, each bitstream named by `bufferView`
  // instead of `bitstream` (tiles 11010, content 11000, child subtrees
  // 1111000010100000), with every bit as given. Ours refuses it, naming the
  // availability: a deliberate difference (the contract's availability is
  // a constant or a `bitstream`: docs/TILES3D_FORMAT.md, Subtrees and
  // Refused input; the game's reader refuses it so, "<name>: no constant
  // and no bitstream view"). The same subtree with `bitstream` reads.
  // Left out: the legacy schema's metadata keys (ours has no metadata in
  // subtrees).
  const legacy = (json) => {
    for (const a of [json.tileAvailability, ...json.contentAvailability, json.childSubtreeAvailability]) {
      if (a.bitstream === undefined) continue;
      a.bufferView = a.bitstream;
      delete a.bitstream;
    }
  };
  expectAvailability(readSubtree(subtreeFile(INTERNAL_QUADTREE)), INTERNAL_QUADTREE);
  mustRefuse(() => {
    const s = readSubtree(edited(subtreeFile(INTERNAL_QUADTREE), legacy));
    s.available(0, 0, 0);
  }, /Availability/, "availability named by bufferView, not bitstream");
});

cesiumTest("subtree.unused-external-buffer", `${IS}:325,555,591`, () => {
  // CesiumJS: availability in the internal buffer (tiles constant 1,
  // content 11000, child subtrees 1111000010100000) beside an external
  // buffer that only an unused view ("other", 6 bits, 101010) points into:
  // the external buffer is never fetched, the availability reads as given
  // (:591); the same bits in external.bin, the subtree's one buffer, read
  // after one fetch (:325), and fetched because availability is in it
  // (:555). Ours refuses a subtree of more than one buffer,
  // or whose buffer is external, naming the buffers: a deliberate
  // difference (docs/TILES3D_FORMAT.md, Refused input; the game's reader
  // refuses them so, "buffers is not a list of at most one" and "buffer 0
  // is not the internal buffer"). The subtree without the external buffer
  // reads. Left out: :325's fetch count (ours fetches nothing).
  const desc = { tile: 1, content: "11000", child: "1111000010100000", lengthTile: 5, lengthChild: 16 };
  expectAvailability(readSubtree(subtreeFile(desc)), desc);
  const cases = [
    ["an unused external buffer beside the internal one", (json) => {
      json.buffers.push({ byteLength: 8, uri: "made-up-unused.bin" });
      json.bufferViews.push({ buffer: json.buffers.length - 1, byteOffset: 0, byteLength: 1 });
    }],
    ["the subtree's one buffer external", (json) => void (json.buffers[0].uri = "made-up-external.bin")],
  ];
  const wrong = [];
  for (const [what, edit] of cases) {
    try {
      mustRefuse(() => readSubtree(edited(subtreeFile(desc), edit)), /buffer/, what);
    } catch (e) {
      wrong.push(e.message);
    }
  }
  if (wrong.length) throw new Error(wrong.join("; "));
});
