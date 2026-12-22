// Cesium's subtree-file and availability tests (the "implicit" group),
// translated to the build's subtree reader (pipeline/lib/glb-read.mjs
// readSubtree) and the subtrees the build's writer writes
// (pipeline/lib/tiles3d-write.mjs writeWorld): the header and its
// refusals, a JSON chunk missing what it needs, bitstreams of the wrong
// length, views packed end to end, constants and bitstreams mixed, the
// bits of tiles and child subtrees by their ids, availableCount, and what
// the writer writes for constants and bitstreams. The game's reader has
// the same tests (game/tests/cesium_implicit_test.gd).
//
// Where Cesium refuses a file, ours must refuse it by name when the file is
// read; a crash or a wrong answer is no refusal. Where Cesium reads it,
// ours must read it with the values Cesium gets. readSubtree takes no
// subtree levels: the contract's are 7, so the length checks use 7-level
// files.
//
// Translated from CesiumJS 1.148 (packages/engine/Specs/Scene/
// ImplicitAvailabilityBitstreamSpec.js, Core/MortonOrderSpec.js) and
// cesium-native v0.67.0 (Cesium3DTiles/test/TestSubtreeAvailability.cpp,
// CesiumGeometry/test/TestAvailability.cpp,
// CesiumTilesetJsonReader/test/TestSubtreeFileReader.cpp): Apache License 2.0;
// sources, copyright and changes in tests/cesium/support.mjs. Each test's
// comment names what it changes from Cesium and what it leaves out.
// implicit-subtree.writer-bitstreams and implicit-subtree.writer-round-trip
// are contract tests of our writer. JSON and glTF subtrees are refused
// (implicit-subtree.forms-refused). Octree subtrees (PHP-271), subtree
// metadata and Cesium's JSON subtree writer (PHP-272) are rows of the
// inventory in docs/CESIUM_TESTS.md, not tests here.

import assert from "node:assert/strict";
import { readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";

import { readSubtree } from "../pipeline/lib/glb-read.mjs";
import { subtreeUri } from "../pipeline/lib/quad-grid.mjs";
import { bitsOf, bitsOfBytes, childrenOf, edited, fileOf, partsOf, subtreeFile, tilesOf } from "./cesium/subtree-bytes.mjs";
import { cesiumTest, mustRefuse, same } from "./cesium/support.mjs";
import { cleanup, writeCells } from "./cesium/world.mjs";

test.after(cleanup);

const TSA = "Cesium3DTiles/test/TestSubtreeAvailability.cpp";
const TA = "CesiumGeometry/test/TestAvailability.cpp";
const TSFR = "CesiumTilesetJsonReader/test/TestSubtreeFileReader.cpp";
const IAB = "packages/engine/Specs/Scene/ImplicitAvailabilityBitstreamSpec.js";
const MO = "packages/engine/Specs/Core/MortonOrderSpec.js";

/** Bits in a subtree of `levels` levels: tiles (and content), child subtrees. */
const tileBits = (levels) => (4 ** levels - 1) / 3;
const childBits = (levels) => 4 ** levels;

/** readSubtree(bytes) refuses: an Error naming what (`name`, a RegExp), not a crash (TypeError, RangeError). */
function refuses(bytes, name, what) {
  let s;
  try {
    s = readSubtree(bytes);
  } catch (e) {
    assert.ok(!(e instanceof TypeError || e instanceof RangeError), `${what}: a crash, not a refusal: ${e.message}`);
    assert.match(e.message, name, `${what}: the refusal names it`);
    return;
  }
  assert.fail(`${what}: read, not refused (tileAvailability ${JSON.stringify(s.json.tileAvailability)})`);
}

/** cesium-native's lists (TestSubtreeAvailability.cpp, subtreeLevels 5). */
const LEVELS = 5;
const BUFFER_VIEW = {
  available: [[0, 0, 0], [1, 1, 0], [2, 2, 2], [2, 3, 1]],
  unavailable: [[1, 1, 1], [1, 0, 0], [2, 0, 2], [2, 3, 0], [3, 0, 4]],
  childAvailable: [[31, 31], [30, 28], [20, 10], [11, 1]],
  childUnavailable: [[3, 31], [10, 18], [20, 12], [11, 12]],
};
const PARSED = {
  available: [[0, 0, 0], [1, 0, 0], [1, 1, 0], [2, 2, 2], [2, 3, 2], [2, 0, 0], [3, 1, 0]],
  unavailable: [[1, 0, 1], [1, 1, 1], [2, 2, 3], [2, 3, 1], [2, 1, 0], [3, 2, 0]],
  childAvailable: [[31, 31], [30, 28], [20, 10], [11, 1]],
  childUnavailable: [[31, 30], [31, 28], [21, 11], [11, 12]],
};
/** A binary subtree as cesium-native's SubtreeContent writes it (tile and content the same ids), in our contract's form. */
const fileFromIds = (tiles, children) => subtreeFile({
  tile: typeof tiles === "number" ? tiles : tilesOf(LEVELS, tiles),
  content: typeof tiles === "number" ? tiles : tilesOf(LEVELS, tiles),
  child: typeof children === "number" ? children : childrenOf(LEVELS, children),
  lengthTile: tileBits(LEVELS),
  lengthChild: childBits(LEVELS),
});
function expectIds(s, lists, allTiles) {
  for (const [d, x, y] of lists.available) {
    assert.equal(s.available(d, x, y), true, `tile (${d}, ${x}, ${y})`);
    assert.equal(s.content(d, x, y), true, `content (${d}, ${x}, ${y})`);
  }
  for (const [d, x, y] of lists.unavailable) {
    assert.equal(s.available(d, x, y), allTiles, `tile (${d}, ${x}, ${y})`);
    assert.equal(s.content(d, x, y), allTiles, `content (${d}, ${x}, ${y})`);
  }
  for (const [x, y] of lists.childAvailable) assert.equal(s.childSubtree(x, y), lists.childConstant ?? true, `child subtree (${x}, ${y})`);
  for (const [x, y] of lists.childUnavailable) assert.equal(s.childSubtree(x, y), false, `child subtree (${x}, ${y})`);
}

cesiumTest("implicit-subtree.constant-availability", `${TSA}:92`, () => {
  // cesium-native, subtreeLevels 5, tiles constant 1, content and child
  // subtrees constant 0: tile (4, 3, 1) available; child subtree
  // Morton(3, 1) not. Left out: cesium-native asks content at (5, 3, 1),
  // a level below the five-level subtree, and gets false, where CesiumJS
  // refuses a level outside the subtree (subtree.tile-outside-refused).
  // Ours checks no level: it answers the constant for any (PHP-246). The
  // content constant is asked inside, at (4, 3, 1).
  const s = readSubtree(subtreeFile({ tile: 1, content: 0, child: 0, lengthTile: tileBits(LEVELS), lengthChild: childBits(LEVELS) }));
  assert.equal(s.available(4, 3, 1), true);
  assert.equal(s.content(4, 3, 1), false);
  assert.equal(s.childSubtree(3, 1), false);
});

cesiumTest("implicit-subtree.constant-every-bit", `${IAB}:20`, () => {
  // CesiumJS: a constant (true) bitstream of 21 bits reads true at each of
  // its bits. Ours: a 3-level subtree (21 tile bits) whose tiles are
  // constant 1 answers available at each of its 21 tiles.
  const s = readSubtree(subtreeFile({ tile: 1, content: 0, child: 0, lengthTile: tileBits(3), lengthChild: childBits(3) }));
  let asked = 0;
  for (let d = 0; d < 3; d += 1) {
    for (let x = 0; x < 2 ** d; x += 1) {
      for (let y = 0; y < 2 ** d; y += 1) {
        assert.equal(s.available(d, x, y), true, `tile (${d}, ${x}, ${y})`);
        asked += 1;
      }
    }
  }
  assert.equal(asked, 21);
});

cesiumTest("implicit-subtree.bitstream-ids", `${TSA}:122,295`, () => {
  // cesium-native: tiles (0,0,0), (1,1,0), (2,2,2), (2,3,1) available with
  // content, (1,1,1), (1,0,0), (2,0,2), (2,3,0), (3,0,4) not; child
  // subtrees (31,31), (30,28), (20,10), (11,1) available, (3,31), (10,18),
  // (20,12), (11,12) not. And the binary file of :295's lists. :122's
  // illegal ids, (0,1,1), (2,12,1), (12,16,14), are asked in
  // implicit-subtree.outside-refused (ours refuses them, a known red on
  // PHP-246).
  expectIds(readSubtree(fileFromIds(BUFFER_VIEW.available, BUFFER_VIEW.childAvailable)), BUFFER_VIEW, false);
  expectIds(readSubtree(fileFromIds(PARSED.available, PARSED.childAvailable)), PARSED, false);
});

cesiumTest("implicit-subtree.mixed-constant-bitstream", `${TSA}:344`, () => {
  // Tiles and content constant 1, child subtrees a bitstream: every tile
  // available (the "unavailable" list too), the child subtrees as listed.
  expectIds(readSubtree(fileFromIds(1, PARSED.childAvailable)), PARSED, true);
});

cesiumTest("implicit-subtree.constants-only", `${TSA}:393; ${TSFR}:319`, () => {
  // Tiles and content constant 1, child subtrees constant 0 (no buffer, a
  // binary chunk of 0 bytes): read; every tile available, no child subtree.
  expectIds(readSubtree(fileFromIds(1, 0)), { ...PARSED, childConstant: false }, true);
});

cesiumTest("implicit-subtree.ill-formed-refused", `${TSA}:514`, () => {
  // cesium-native refuses each (translated from its JSON subtree to the
  // binary file's JSON chunk): no tileAvailability, no
  // childSubtreeAvailability, no buffers though a bitstream needs one, a
  // buffer without byteLength, a buffer uri that is not text, no
  // bufferViews though a bitstream needs one.
  const good = fileFromIds(PARSED.available, PARSED.childAvailable);
  refuses(edited(good, (j) => delete j.tileAvailability), /tileAvailability/, "no tileAvailability");
  refuses(edited(good, (j) => delete j.childSubtreeAvailability), /childSubtreeAvailability/, "no childSubtreeAvailability");
  refuses(edited(good, (j) => delete j.buffers), /buffer/, "no buffers");
  refuses(edited(good, (j) => delete j.buffers[0].byteLength), /byteLength/, "a buffer without byteLength");
  refuses(edited(good, (j) => (j.buffers[0].uri = 12)), /uri|buffer/, "a buffer uri 12");
  refuses(edited(good, (j) => delete j.bufferViews), /bufferView/, "no bufferViews");
});

cesiumTest("implicit-subtree.quadtree-availability", `${TA}:307,366,397`, () => {
  // cesium-native, subtreeLevels 3: tiles constant 1; content bytes FF 0F
  // 3F 00 00 00 00 00 (21 bits in an 8-byte view, longer than ceil(21/8) =
  // 3: cesium-native reads it): bits 12 to 15 unset, level-2 Morton 7 to
  // 10, tiles (2,3,1), (2,0,2), (2,1,2), (2,0,3) without content; child
  // subtrees FF FF FF FF FF 0F FF FF: bits 44 to 47 unset, (3,2,6),
  // (3,3,6), (3,2,7), (3,3,7) not available. Ours must read the same views.
  const content = bitsOfBytes([0xff, 0x0f, 0x3f], 21);
  const child = bitsOfBytes([0xff, 0xff, 0xff, 0xff, 0xff, 0x0f, 0xff, 0xff], 64);
  const file = edited(subtreeFile({ tile: 1, content, child, lengthTile: 21, lengthChild: 64 }), (j) => (j.bufferViews[0].byteLength = 8));
  const s = readSubtree(file);
  const noContent = new Set(["2/3/1", "2/0/2", "2/1/2", "2/0/3"]);
  for (let d = 0; d < 3; d += 1) {
    for (let y = 0; y < 2 ** d; y += 1) {
      for (let x = 0; x < 2 ** d; x += 1) {
        assert.equal(s.available(d, x, y), true, `tile (${d}, ${x}, ${y})`);
        assert.equal(s.content(d, x, y), !noContent.has(`${d}/${x}/${y}`), `content (${d}, ${x}, ${y})`);
      }
    }
  }
  const noSubtree = new Set(["2/6", "3/6", "2/7", "3/7"]);
  for (let y = 0; y < 8; y += 1) for (let x = 0; x < 8; x += 1) assert.equal(s.childSubtree(x, y), !noSubtree.has(`${x}/${y}`), `child subtree (3, ${x}, ${y})`);
});

cesiumTest("implicit-subtree.header-refused", `${TSFR}:257,335,353,374`, () => {
  // cesium-native refuses: no bytes; "subt0123456" (11 bytes, shorter than
  // the 24-byte header); a jsonByteLength (offset 8) or binaryByteLength
  // (offset 16) of 1000, past the file. Ours also refuses version 2,
  // naming version 1: a deliberate difference from cesium-native, which
  // reads any version (no Cesium test refuses one). The contract
  // (docs/TILES3D_FORMAT.md, Subtrees) has binary subtree files ("subt",
  // version 1, 24-byte header, ...) and "nothing else occurs in the files".
  const good = fileFromIds(1, 0);
  refuses(Buffer.alloc(0), /subtree/, "no bytes");
  refuses(Buffer.from("subt0123456"), /subtree/, "11 bytes");
  const at = (offset, v) => {
    const b = Buffer.from(good);
    b.writeBigUInt64LE(BigInt(v), offset);
    return b;
  };
  refuses(at(8, 1000), /length/, "jsonByteLength 1000");
  refuses(at(16, 1000), /length/, "binaryByteLength 1000");
  const v2 = Buffer.from(good);
  v2.writeUInt32LE(2, 4);
  refuses(v2, /version 1/, "version 2");
});

cesiumTest("implicit-subtree.forms-refused", `${TSFR}:40,132,158,215,423; ${TSA}:442,478,582; packages/engine/Specs/Scene/ImplicitSubtreeSpec.js:390; packages/engine/Specs/Scene/Implicit3DTileContentSpec.js:184,677,697`, () => {
  // cesium-native reads a JSON subtree (tiles constant 1, child subtrees
  // constant 0: TestSubtreeFileReader.cpp:40 from a URL, :132 from bytes),
  // one whose buffers are external files (:158, two buffers of 8 and 4
  // bytes; :215, a buffer smaller than declared, a warning only; :423, a
  // document's external buffers), the
  // availability lists as a JSON subtree beside an external buffer
  // (TestSubtreeAvailability.cpp:442, :478), and a glTF subtree, a GLB with
  // 3DTILES_subtree (:582). CesiumJS reads them too: JSON with external
  // buffers (ImplicitSubtreeSpec.js:390), a JSON subtree, a glTF JSON one
  // and a GLB one (Implicit3DTileContentSpec.js:184, :677, :697). Ours
  // refuses each by its header, "not a subtree
  // file (subt, version 1)": a deliberate difference (the contract's
  // subtrees are binary "subt" files: docs/TILES3D_FORMAT.md, Subtrees and
  // Refused input). The game's TreeSource refuses them so
  // (tileset.subtree-forms-refused). Left out: what Cesium reads from them.
  const json = (o) => Buffer.from(JSON.stringify(o));
  const constants = { tileAvailability: { constant: 1 }, childSubtreeAvailability: { constant: 0 } };
  refuses(json(constants), /not a subtree file/, "a JSON subtree of constants");
  const external = { ...constants, buffers: [{ uri: "made-up-a.bin", byteLength: 8 }, { uri: "made-up-b.bin", byteLength: 4 }] };
  refuses(json(external), /not a subtree file/, "a JSON subtree with external buffers");
  const gltfJson = { asset: { version: "2.0" }, extensionsUsed: ["3DTILES_implicit_tiling"], extensions: { "3DTILES_implicit_tiling": constants } };
  refuses(json(gltfJson), /not a subtree file/, "a glTF JSON subtree");
  const glb = Buffer.alloc(24);
  glb.write("glTF", 0, "latin1");
  glb.writeUInt32LE(2, 4);
  glb.writeUInt32LE(24, 8);
  glb.writeUInt32LE(4, 12);
  glb.write("JSON{}  ", 16, "latin1");
  refuses(glb, /not a subtree file/, "a GLB");
});

cesiumTest("implicit-subtree.not-json-refused", `${TSFR}:271`, () => {
  // cesium-native: "not JSON" refused. Ours: a binary subtree whose JSON chunk is not JSON.
  refuses(fileOf("not JSON"), /JSON/, "a JSON chunk \"not JSON\"");
});

cesiumTest("implicit-subtree.bitstream-length", `${IAB}:11`, () => {
  // CesiumJS: 17 bits in 2 bytes, a byte short, refused. Ours, the
  // contract's 7 levels: 5461 tile bits are 683 bytes, 16384 child bits
  // 2048; a view one byte short refused, naming the bitstream. (A longer
  // view no Cesium test refuses: cesium-native reads one,
  // implicit-subtree.quadtree-availability.)
  const levels = 7;
  const tile = bitsOf(tileBits(levels), [0, 1]);
  const good = subtreeFile({ tile, content: tile, child: bitsOf(childBits(levels), [5]), lengthTile: tileBits(levels), lengthChild: childBits(levels) });
  readSubtree(good);
  refuses(edited(good, (j) => (j.bufferViews[0].byteLength = 682)), /683|byteLength|bits/, "tile bits in 682 bytes");
  refuses(edited(good, (j) => (j.bufferViews[2].byteLength = 2047)), /2048|byteLength|bits/, "child bits in 2047 bytes");
});

cesiumTest("implicit-subtree.bit-order", `${IAB}:32`, () => {
  // CesiumJS: bytes FA 01 are the bits F T F T T T T T T, least significant
  // first. Ours: the same two bytes as the 16 child-subtree bits of a
  // two-level subtree, and FA as its 5 tile bits.
  const child = bitsOfBytes([0xfa, 0x01], 16);
  const s = readSubtree(subtreeFile({ tile: bitsOfBytes([0xfa], 5), content: 0, child, lengthTile: 5, lengthChild: 16 }));
  const want = [false, true, false, true, true, true, true, true, true, false, false, false, false, false, false, false];
  for (let j = 0; j < 16; j += 1) {
    const x = (j & 1) | (((j >> 2) & 1) << 1);
    const y = ((j >> 1) & 1) | (((j >> 3) & 1) << 1);
    assert.equal(s.childSubtree(x, y), want[j], `child bit ${j} (${x}, ${y})`);
  }
  assert.deepEqual([[0, 0, 0], [1, 0, 0], [1, 1, 0], [1, 0, 1], [1, 1, 1]].map(([d, x, y]) => s.available(d, x, y)), want.slice(0, 5));
});

cesiumTest("implicit-subtree.available-count", `${IAB}:71`, () => {
  // CesiumJS computes availableCount when the bitstream has none (and
  // counting is on): FF 02 in 10 bits is 9. Ours refuses such a subtree,
  // naming availableCount: a deliberate difference from Cesium (the
  // owner's ruling, 2026-12-03: every bitstream of ours carries its
  // availableCount, docs/TILES3D_FORMAT.md, Subtrees: "each a `constant` (0
  // or 1) or a `bitstream` (...) with `availableCount`"). The game's reader
  // refuses it so. Input: a seven-level subtree whose child bitstream starts
  // FF 02 (bits 0 to 7 and 9 set), no availableCount anywhere. (Cesium's
  // :80, no count when counting is off, has no counterpart: ours has no
  // such switch.)
  const levels = 7;
  const child = bitsOf(childBits(levels), [0, 1, 2, 3, 4, 5, 6, 7, 9]);
  const file = subtreeFile({ tile: 1, content: 0, child, lengthTile: tileBits(levels), lengthChild: childBits(levels), availableCount: false });
  mustRefuse(() => readSubtree(file), /availableCount/, "a child bitstream (FF 02 ...) without availableCount");
});

cesiumTest("implicit-subtree.exact-bytes", `${TSFR}:288`, () => {
  // cesium-native reads a subtree whose two bitstreams lie in one buffer at
  // bytes 0 and 1, one byte each (07 07: tiles 0/0/0, 1/0/0 and 1/1/0 of a
  // two-level subtree, available and with content). Ours refuses a buffer
  // view not on a multiple of 8 bytes, naming it: a deliberate difference
  // from Cesium (the lead's ruling, 2026-12-03: one contract, refused by both
  // readers; docs/TILES3D_FORMAT.md, Subtrees: "buffer views on multiples
  // of 8 bytes"). The game's reader refuses it so
  // (implicit-subtree.exact-bytes.game); the build's does not yet (PHP-255).
  // Cesium's own file also has no availableCount and unpadded chunks, which
  // ours refuses on their own; here they are given (3, and padded), so the
  // views' offsets are all that is outside our contract. This replaces the
  // test that ours reads Cesium's file as it is (the build read it on
  // purpose until this ruling).
  const json = {
    buffers: [{ byteLength: 2 }],
    bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: 1 }, { buffer: 0, byteOffset: 1, byteLength: 1 }],
    tileAvailability: { bitstream: 0, availableCount: 3 },
    contentAvailability: [{ bitstream: 1, availableCount: 3 }],
    childSubtreeAvailability: { constant: 0 },
  };
  mustRefuse(() => readSubtree(fileOf(json, Buffer.from([7, 7]))), /multiple of 8/, "bitstreams at bytes 0 and 1 of one buffer");
});

cesiumTest("implicit-subtree.outside-refused", `${IAB}:48; ${MO}:13; ${TSA}:122`, () => {
  // CesiumJS throws for a bit past a bitstream's end (getBit(10) of 10
  // bits) and for a Morton index of x or y -1 or 65536 (2^16).
  // cesium-native gives its lists illegal ids, (0, 1, 1), (2, 12, 1) and
  // (12, 16, 14) (a tile outside its level, a level below the subtree's
  // five): they must not crash, and it answers false. Ours, in that
  // five-level subtree (341 tile bits, 1024 child bits): tile bit 341
  // (level 5, the first past the end), child bit 1024 (x 32), child
  // subtrees at x or y -1 and 65536, and the three illegal ids must be
  // refused, naming what was asked, never answered with another bit:
  // CesiumJS's rule (no quiet
  // answers; a coordinate outside its level, ImplicitTileCoordinatesSpec.js
  // :82; a level outside the subtree, subtree.tile-outside-refused).
  // Left out: getBit(-1), no coordinates of ours give bit -1.
  const s = readSubtree(fileFromIds(BUFFER_VIEW.available, BUFFER_VIEW.childAvailable));
  const asks = [
    ["available(0, 1, 1): x 1 at level 0", [0, 1, 1], () => s.available(0, 1, 1)],
    ["available(2, 12, 1): x 12 at level 2", [2, 12, 1], () => s.available(2, 12, 1)],
    ["available(12, 16, 14): level 12 of 5", [12, 16, 14], () => s.available(12, 16, 14)],
    ["available(5, 0, 0): tile bit 341 of 341", [5, 0, 0], () => s.available(5, 0, 0)],
    ["childSubtree(32, 0): child bit 1024 of 1024", [32, 0], () => s.childSubtree(32, 0)],
    ["childSubtree(-1, 0)", [-1, 0], () => s.childSubtree(-1, 0)],
    ["childSubtree(0, -1)", [0, -1], () => s.childSubtree(0, -1)],
    ["childSubtree(65536, 0)", [65536, 0], () => s.childSubtree(65536, 0)],
    ["childSubtree(0, 65536)", [0, 65536], () => s.childSubtree(0, 65536)],
  ];
  // A refusal names the tile or child subtree asked: (d, x, y) or d/x/y.
  const names = (args, m) => m.includes(`(${args.join(", ")})`) || m.includes(args.join("/"));
  const answered = [];
  for (const [what, args, ask] of asks) {
    try {
      answered.push(`${what} = ${ask()}`);
    } catch (e) {
      if (e instanceof TypeError || e instanceof RangeError) answered.push(`${what}: crashed (${e.message})`);
      else if (!names(args, e.message)) answered.push(`${what}: refused naming something else (${e.message})`);
    }
  }
  assert.deepEqual(answered, [], `answered, not refused: ${answered.join("; ")}`);
});

test("implicit-subtree.writer-bitstreams (a contract test: the writer's constants and bitstreams)", () => {
  // Not a translation (TestSubtreeAvailability.cpp:667 is cesium-native's
  // in-memory availability API, untranslated). cesium-native: an all-available subtree with one tile set unavailable
  // turns its constant into a bitstream; content and a child subtree set
  // available do the same; bits set earlier survive as the buffer grows.
  // Ours: the writer writes a constant where every bit is the same (0 or
  // 1) and a bitstream otherwise, all bitstreams in one buffer at their
  // own 8-byte places, each with exactly the bits of what was built. A
  // made-up world of one cell on the 180° line, (0, 36000): one T4, one
  // level-7 subtree with one child, a root subtree with one child.
  const w = writeCells("writer-bits", [[0, 36000]]);
  const root = readSubtree(w.read("w/s/0/0/0.subtree"));
  assert.deepEqual(root.json.contentAvailability[0], { constant: 0 }, "no content above level 14: constant 0");
  assert.ok(root.json.tileAvailability.bitstream !== undefined && root.json.childSubtreeAvailability.bitstream !== undefined, "one tile per level and one child: bitstreams");
  assert.equal(root.json.tileAvailability.availableCount, 7, "levels 0 to 6, one tile each");
  assert.equal(root.childSubtrees(), 1);
  assert.equal(root.childSubtree(0, 36000 >> 9), true, "the one child subtree, (7, 0, 70)");
  const east = readSubtree(w.read("e/s/0/0/0.subtree"));
  assert.deepEqual([east.json.tileAvailability, east.json.contentAvailability[0], east.json.childSubtreeAvailability], [{ bitstream: 0, availableCount: 1 }, { constant: 0 }, { constant: 0 }], "the empty east root: its root tile only");
  const t4 = readSubtree(w.read(subtreeUri(14, 0, 36000 >> 2)));
  assert.deepEqual(t4.json.childSubtreeAvailability, { constant: 0 }, "no child subtree below level 14: constant 0");
  assert.equal(t4.json.tileAvailability.availableCount, 1 + 1 + 1 + 4 + 16, "the T4, its T3, the cell, 4 T1, 16 T0");
  assert.equal(t4.json.contentAvailability[0].availableCount, 23);
  const views = t4.json.bufferViews;
  assert.equal(views.length, 2, "tile and content bitstreams, one buffer");
  assert.ok(views.every((v) => v.byteOffset % 8 === 0) && views[1].byteOffset >= views[0].byteOffset + views[0].byteLength, "each at its own 8-byte place");
  // Every bit as built: the T4 (14, 0, 9000) and the cell's line of
  // tiles below it, the cell at offset (2, 0, 0), nothing else.
  for (let d = 0; d < 7; d += 1) {
    for (let y = 0; y < 2 ** d; y += 1) {
      for (let x = 0; x < 2 ** d; x += 1) {
        const side = 2 ** Math.max(0, d - 2);
        const built = d <= 4 && x < side && y < side;
        assert.equal(t4.available(d, x, y), built, `tile (${d}, ${x}, ${y})`);
        assert.equal(t4.content(d, x, y), built, `content (${d}, ${x}, ${y})`);
      }
    }
  }
});

test("implicit-subtree.writer-round-trip (a contract test: every subtree the writer writes reads back)", () => {
  // Not a translation (TestSubtreeWriter.cpp:456 is cesium-native's JSON
  // subtree writer, untranslated). cesium-native: a subtree written as a binary file reads back without
  // errors, its buffer's bytes and byteLength the same. Ours: every
  // subtree file the writer writes reads back with readSubtree; its one
  // buffer is the whole binary chunk, every view within it on a multiple
  // of 8 bytes, every bitstream exactly ceil(bits / 8) bytes with
  // availableCount its bits set. Made-up cells on the 180° line, the prime
  // meridian (both roots) and the equator.
  const w = writeCells("round-trip", [[0, 36000], [2 ** 17 - 1, 36000], [2 ** 16 - 1, 2 ** 15 - 1], [2 ** 16, 2 ** 15]]);
  const files = [];
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      const p = join(dir, name);
      if (statSync(p).isDirectory()) walk(p);
      else if (name.endsWith(".subtree")) files.push(p);
    }
  };
  walk(w.dir);
  assert.ok(files.length >= 2 + 4 + 4, `${files.length} subtree files`);
  for (const f of files) {
    const bytes = w.read(f.slice(w.dir.length + 1));
    const s = readSubtree(bytes);
    const { json, body } = partsOf(bytes);
    if (json.buffers) {
      assert.equal(json.buffers.length, 1, f);
      assert.equal(json.buffers[0].byteLength, body.length, `${f}: the buffer is the binary chunk`);
      assert.equal(json.buffers[0].uri, undefined, `${f}: internal`);
    } else assert.equal(body.length, 0, `${f}: no buffer, no binary chunk`);
    for (const [entry, bits] of [[json.tileAvailability, tileBits(7)], [json.contentAvailability[0], tileBits(7)], [json.childSubtreeAvailability, childBits(7)]]) {
      if (entry.constant !== undefined) continue;
      const v = json.bufferViews[entry.bitstream];
      assert.equal(v.byteOffset % 8, 0, `${f}: view on a multiple of 8`);
      assert.equal(v.byteLength, Math.ceil(bits / 8), `${f}: view of ceil(${bits} / 8) bytes`);
      const set = [...bitsOfBytes(body.subarray(v.byteOffset, v.byteOffset + v.byteLength), bits)].filter((c) => c === "1").length;
      assert.equal(entry.availableCount, set, `${f}: availableCount`);
    }
    assert.equal(s.available(0, 0, 0), true, `${f}: its root tile`);
  }
});
