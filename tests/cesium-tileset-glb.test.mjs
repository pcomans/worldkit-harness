// Cesium's glTF/GLB reading and writing tests, translated to the build's
// GLB writer (pipeline/lib/glb-writer.mjs, the tile writer
// pipeline/lib/tiles3d-write.mjs) and reader (pipeline/lib/glb-read.mjs) on
// made-up tiles: the GLB's magic, header and chunks; meshopt views decoded
// byte for byte; 16-bit quantized positions (KHR_mesh_quantization) under
// the mesh node's translation and scale; normalized normals; feature ids;
// and the inputs our contract refuses by name (docs/TILES3D_FORMAT.md,
// Refused input), each a deliberate difference where Cesium reads them.
// Cesium's tests of glTF features we have no plan for (b3dm, i3dm, pnts,
// Draco, KHR_meshopt, textures, non-triangle modes, other metadata types:
// PHP-273; terrain: PHP-274) are rows of the inventory in
// docs/CESIUM_TESTS.md, not tests here. Cesium reads its own sample models
// (third-party data): here the same behaviour is tested on our writer's
// tiles, never on its data.
//
// Translated from CesiumJS 1.148 (packages/core/Specs/
// AttributeCompressionSpec.js; packages/engine/Specs/Scene/
// GltfBufferViewLoaderSpec.js, GltfJsonLoaderSpec.js, GltfLoaderSpec.js,
// findMeshoptExtensionSpec.js, Cesium3DTilesetSpec.js,
// Model/ModelReaderSpec.js) and cesium-native v0.67.0
// (Cesium3DTiles/test/TestFileFormat.cpp; CesiumGltfReader/test/
// TestGltfReader.cpp; CesiumGltfWriter/test/TestGltfWriter.cpp;
// CesiumGltf/test/TestAccessorUtility.cpp, TestModel.cpp,
// TestPropertyTableView.cpp, TestPropertyTablePropertyView.cpp,
// TestFeatureIdTextureView.cpp,
// TestPropertyAttributeView.cpp, TestPropertyTextureView.cpp,
// TestPropertyType.cpp; CesiumGltfContent/test/TestGltfUtilities.cpp;
// Cesium3DTilesSelection/test/TestTilesetJsonLoader.cpp): Apache License
// 2.0; sources, copyright and changes in tests/cesium/support.mjs. Each
// test's comment names what it changes from Cesium and what it leaves out.

import assert from "node:assert/strict";
import test from "node:test";

import { GltfWriter } from "../pipeline/lib/glb-writer.mjs";
import { parseGlb, readSubtree, readTile } from "../pipeline/lib/glb-read.mjs";
import { tileSizeM } from "../pipeline/lib/quad-grid.mjs";
import { glbOf } from "./cesium/make-worlds.mjs";
import { cesiumTest, knownRed, mustRead, mustRefuse, nearAll, same } from "./cesium/support.mjs";
import { editGlb, extendGlb, groundGlb, packGlb, plainOf, splitGlb, stringColumn } from "./cesium/tileset-glb.mjs";
import { cleanup, writeCells } from "./cesium/world.mjs";

test.after(cleanup);

const CN = "cesium-native";
/** Made-up tiles on the edge lines: east of 180° on the equator, west of the prime meridian, at T0 and T4. */
const EDGE = [
  [18, 0, 2 ** 17],
  [18, 2 ** 18 - 1, 2 ** 17 - 1],
  [14, 2 ** 14 - 1, 2 ** 13],
];
const [L0, X0, Y0] = EDGE[0];
const AT0 = { L: L0, x: X0, y: Y0 };
const tile0 = () => glbOf(L0, X0, Y0, 12.5);
const POSITION = (json) => json.meshes[json.nodes.find((n) => n.name === "ground_0").mesh].primitives[0].attributes.POSITION;

cesiumTest("format.magic", `${CN} TestFileFormat.cpp:40,78,102,227; packages/engine/Specs/Scene/Cesium3DTilesetSpec.js:492; ${CN} TestTilesetJsonLoader.cpp:416; ${CN} TestB3dmToGltfConverter.cpp:25; ${CN} TestI3dmToGltfConverter.cpp:25; ${CN} TestPntsToGltfConverter.cpp:154; ${CN} TestUpgradeBatchTableToExtStructuralMetadata.cpp:411`, () => {
  // Cesium tells a file's kind by its first four bytes, case-sensitive:
  // "glTF" a binary glTF, "subt" a binary subtree, "b3dm", "cmpt", "i3dm",
  // "pnts" their own kinds; "nope", "GLTF", fewer than four bytes or JSON
  // ({"a":1}) no known kind; a tile whose content has an unknown magic
  // ("xxxx") fails; a tile with render content loads as a model. Ours has
  // two readers: a tile is a glTF binary (parseGlb, readTile), a subtree
  // file "subt" (readSubtree); the writer starts each file with its kind's
  // magic; each reader takes only its own kind. Left out: getMagic of a
  // custom length (no such function of ours); :78's kinds without a magic
  // (glTF JSON, JSON subtrees, tileset.json, layer.json, GeoJSON: an empty
  // magic), for which ours has no mapping (JSON bytes are refused below);
  // and loading b3dm, cmpt, i3dm or pnts content as Cesium does (:416's
  // content is a b3dm; TestB3dmToGltfConverter.cpp:25,
  // TestI3dmToGltfConverter.cpp:25, TestPntsToGltfConverter.cpp:154 and
  // TestUpgradeBatchTableToExtStructuralMetadata.cpp:411 convert them to
  // glTF): ours refuses their magic below (docs/TILES3D_FORMAT.md, Refused
  // input).
  const good = tile0();
  assert.equal(good.toString("ascii", 0, 4), "glTF", "the writer's tile starts with glTF");
  assert.equal(parseGlb(good).json.asset.version, "2.0");
  assert.ok(readTile(good, AT0).meshes().length > 0, "the tile's render content loads");
  for (const magic of ["b3dm", "cmpt", "i3dm", "pnts", "subt", "GLTF", "nope"]) {
    const b = Buffer.from(good);
    b.write(magic, 0, "ascii");
    assert.throws(() => parseGlb(b), /not a glTF 2 binary/, `magic ${magic}: not a glTF binary`);
  }
  const xxxx = Buffer.from(good);
  xxxx.write("xxxx", 0, "ascii");
  assert.throws(() => readTile(xxxx, AT0), /not a glTF 2 binary/, "a tile with magic xxxx fails");
  for (const [what, bytes] of [["JSON", Buffer.from('{"a":1}')], ["two bytes", Buffer.from("ab")], ["three bytes", Buffer.from("glb")], ["nothing", Buffer.alloc(0)]]) {
    assert.throws(() => parseGlb(bytes), /not a glTF 2 binary/, `${what}: not a glTF binary`);
    assert.throws(() => readSubtree(bytes), /subtree/, `${what}: not a subtree`);
  }
  // Subtree files: "subt".
  const w = writeCells("magic", [[2 ** 16, 2 ** 15]]);
  const subtree = Buffer.from(w.read("e/s/0/0/0.subtree"));
  assert.equal(subtree.toString("ascii", 0, 4), "subt", "the writer's subtree starts with subt");
  assert.ok(readSubtree(subtree).available(0, 0, 0), "the east root's level-0 subtree reads");
  for (const magic of ["glTF", "SUBT", "b3dm", "nope"]) {
    const b = Buffer.from(subtree);
    b.write(magic, 0, "ascii");
    assert.throws(() => readSubtree(b), /subtree/, `a subtree with magic ${magic}`);
  }
  assert.throws(() => readSubtree(good), /subtree/, "a tile (glTF) read as a subtree");
});

cesiumTest("glb.writer-layout", `${CN} TestGltfWriter.cpp:541,586`, () => {
  // Cesium: an 11-byte buffer "HelloWorld!" written as a GLB reads back
  // byte for byte (byteLength 11, asset.version 2.0, no warnings); the GLB
  // is padded to its alignment (84 bytes at 4 for its 8-byte BIN). Ours:
  // the writer pads the JSON chunk with spaces and the BIN chunk with zeros
  // to 4 bytes, each view on a multiple of 8, the header's length the
  // file's; a view's bytes read back exactly. Left out: Cesium's
  // alignment-8 option (88 bytes): our writer has none; its views sit on
  // multiples of 8 instead.
  const w = new GltfWriter({ meshopt: false });
  const hello = Buffer.from("HelloWorld!");
  w.view(new Uint8Array(hello));
  const glb = w.finish();
  const { json, bin } = parseGlb(glb);
  assert.equal(json.asset.version, "2.0");
  assert.equal(json.bufferViews[0].byteLength, 11);
  assert.equal(Buffer.from(bin.subarray(json.bufferViews[0].byteOffset, json.bufferViews[0].byteOffset + 11)).toString(), "HelloWorld!");
  assert.equal(bin.length, 12, "the BIN chunk padded to 4 bytes");
  assert.equal(bin[11], 0, "with a zero");
  assert.equal(json.buffers[0].byteLength, bin.length, "buffer 0 the BIN chunk");
  assert.equal(glb.readUInt32LE(8), glb.length, "the header's length");
  const jsonLength = glb.readUInt32LE(12);
  assert.equal(jsonLength % 4, 0, "the JSON chunk on whole words");
  assert.equal(glb[20 + jsonLength - 1] === 0x20 || glb[20 + jsonLength - 1] === 0x7d, true, "padded with spaces after its closing brace");
  // Cesium's second case, translated: an 8-byte BIN gives 12 + 8 + JSON (to 4) + 8 + 8 bytes.
  const w8 = new GltfWriter({ meshopt: false });
  w8.view(new Uint8Array(8));
  const g8 = w8.finish();
  assert.equal(g8.length, 12 + 8 + g8.readUInt32LE(12) + 8 + 8);
  // A writer's tile: the same layout, every view on a multiple of 8.
  const t = tile0();
  const { json: tj, bin: tb } = parseGlb(t);
  assert.equal(t.readUInt32LE(8), t.length);
  assert.equal(tb.length % 4, 0);
  assert.ok(tj.buffers[0].byteLength - tb.length <= 0 && tb.length - tj.buffers[0].byteLength <= 3);
  for (const v of tj.bufferViews) assert.equal((v.extensions?.EXT_meshopt_compression?.byteOffset ?? v.byteOffset) % 8, 0, "a view on a multiple of 8 bytes");
});

cesiumTest("glb.bin-padding-refused", `${CN} TestGltfReader.cpp:536`, () => {
  // Cesium reads a GLB whose BIN chunk is 4 bytes longer than buffer 0 (the
  // model, buffer 0's bytes, one warning). Ours refuses a BIN chunk with
  // more than 3 bytes of padding, naming the lengths: a deliberate
  // difference (docs/TILES3D_FORMAT.md, Refused input; the game's
  // glb.bin-padding-read refuses it so). The tile as written reads. Left
  // out: the 4 bytes Cesium's file has after the GLB's declared length
  // (glb.trailing-bytes-refused).
  const { json, bin } = splitGlb(tile0());
  assert.doesNotThrow(() => readTile(packGlb(json, bin), AT0).meshes(), "the tile as written");
  mustRefuse(() => readTile(packGlb(json, bin, { binPad: 4 }), AT0).meshes(), /BIN chunk/, "a BIN chunk 4 bytes longer than buffer 0");
});

/** Cesium's meshopt vector (GltfBufferViewLoaderSpec.js): 24 positions of four 16-bit numbers, 124 bytes compressed, 192 decoded. */
const MESHOPT_SOURCE = Buffer.from("oAUZJkCZgAQAAAU/P8D/fn1+fX59fn1+fX7ADAAAfX4FAAhISEgAAAAFAAzMzH1+fX59zAAAAH59BQhAmYBmZgAABQzA/8B9fn1+fX59//8AAH59fn1+fX59AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAP8//z8AAA==", "base64");
const MESHOPT_PLAIN = Buffer.from("AAD/P/8/AAD/P/8//z8AAAAA/z8AAAAA/z//PwAAAAD/P/8//z8AAAAA/z//PwAA/z8AAP8/AAAAAAAA/z8AAP8//z8AAAAA/z//P/8/AAD/PwAAAAAAAP8/AAD/PwAAAAD/PwAAAAD/P/8/AAAAAAAAAAAAAAAA/z8AAAAAAAAAAP8//z8AAAAA/z8AAAAAAAAAAP8/AAAAAAAAAAAAAAAAAAD/PwAAAAAAAAAAAAD/PwAA/z8AAP8/AAAAAAAA", "base64");

cesiumTest("meshopt.attributes-byte-exact", `packages/engine/Specs/Scene/GltfBufferViewLoaderSpec.js:331; packages/engine/Specs/Scene/findMeshoptExtensionSpec.js:13`, () => {
  // Cesium: a view compressed with EXT_meshopt_compression (ATTRIBUTES,
  // byteStride 8, count 24; its 124 bytes) decodes to Cesium's 192
  // uncompressed bytes exactly; the extension is found on the view when it
  // carries EXT alone. Ours: a tile whose POSITION view carries Cesium's
  // 124 bytes under EXT_meshopt_compression (its plain bytes zeroed, so
  // only the decode can give them) reads back Cesium's 24 positions
  // exactly. (Each element's fourth short, a pad, all 0 in Cesium's
  // vector, is not part of our accessor.)
  assert.equal(MESHOPT_SOURCE.length, 124);
  assert.equal(MESHOPT_PLAIN.length, 192);
  const shorts = new Uint16Array(Uint8Array.from(MESHOPT_PLAIN).buffer);
  const q = [];
  for (let v = 0; v < 24; v += 1) q.push(shorts[4 * v], shorts[4 * v + 1], shorts[4 * v + 2]);
  const [L, x, y] = EDGE[1];
  const at = { L, x, y };
  const indices = Array.from({ length: 24 }, (_, i) => i);
  const normals = Array.from({ length: 24 }, () => [0, 127, 0]).flat();
  const { json, bin } = splitGlb(groundGlb({ L, x, y, q, normals, indices }));
  const view = json.bufferViews[json.accessors[POSITION(json)].bufferView];
  assert.ok(bin.subarray(view.byteOffset, view.byteOffset + 192).equals(MESHOPT_PLAIN), "set-up: the plain view holds Cesium's 192 bytes");
  bin.fill(0, view.byteOffset, view.byteOffset + 192);
  const at8 = Math.ceil(bin.length / 8) * 8;
  const body = Buffer.concat([bin, Buffer.alloc(at8 - bin.length), MESHOPT_SOURCE]);
  const padded = Buffer.concat([body, Buffer.alloc((4 - (body.length % 4)) % 4)]);
  json.buffers = [{ byteLength: padded.length }, { byteLength: 192, extensions: { EXT_meshopt_compression: { fallback: true } } }];
  Object.assign(view, { buffer: 1, byteOffset: 0, extensions: { EXT_meshopt_compression: { buffer: 0, byteOffset: at8, byteLength: 124, byteStride: 8, mode: "ATTRIBUTES", count: 24 } } });
  json.extensionsUsed = ["EXT_meshopt_compression", "KHR_mesh_quantization"];
  json.extensionsRequired = ["EXT_meshopt_compression", "KHR_mesh_quantization"];
  const t = readTile(packGlb(json, padded), at);
  assert.deepEqual(Array.from(t.accessor(POSITION(json))), q, "Cesium's 24 positions, decoded exactly");
  assert.deepEqual(t.meshes()[0].points.map((p) => p.q), Array.from({ length: 24 }, (_, v) => q.slice(3 * v, 3 * v + 3)), "and as the mesh's points");
});

/**
 * What a tile's decode (meshes()) does with its one malformed view or
 * accessor: "" when the reader itself refuses it (an Error, no TypeError or
 * RangeError, its message the reader's own "tile <id>: ..." and, after
 * that, matching `named`); otherwise what it did instead, against the good
 * tile's ground points `good`. An incidental crash or a decoder's error
 * whose text happens to match `named` is no refusal.
 */
function decodeOutcome(t, named, good) {
  let meshes;
  try {
    meshes = t.meshes();
  } catch (e) {
    if (e instanceof TypeError || e instanceof RangeError) return `threw ${e.name}, naming nothing`;
    const own = `tile ${t.json.asset.extras.tile}: `;
    if (!String(e.message).startsWith(own)) return `threw ${e.name}, not the reader's own refusal`;
    return named.test(e.message.slice(own.length)) ? "" : `refused naming something else (${e.message.slice(own.length)})`;
  }
  const ground = meshes.find((m) => m.kind === "ground");
  const unlike = ground.points.filter((p, i) => JSON.stringify(p.q) !== JSON.stringify(good[i]?.q)).length;
  const notNumbers = ground.triangles.flat(2).filter((v) => !Number.isFinite(v)).length;
  return `read quietly (${ground.points.length} ground points, ${unlike} unlike the good tile's; ${ground.triangles.length} triangles, ${notNumbers} corner numbers not finite)`;
}

test("decodeOutcome takes only the reader's own named refusal", () => {
  // The helper of the two malformed-input tests below, on stand-in tiles.
  const t = (thrown) => ({ json: { asset: { extras: { tile: "1/2/3" } } }, meshes: () => { throw thrown; } });
  const named = /meshopt/;
  assert.equal(decodeOutcome(t(new Error("tile 1/2/3: meshopt view 0 is malformed")), named, []), "", "the reader's own refusal, naming it");
  assert.equal(decodeOutcome(t(new TypeError("tile 1/2/3: meshopt view 0")), named, []), "threw TypeError, naming nothing", "a TypeError, even one naming it");
  assert.equal(decodeOutcome(t(new RangeError("meshopt")), named, []), "threw RangeError, naming nothing", "a RangeError");
  assert.equal(decodeOutcome(t(new Error("Malformed buffer data: meshopt")), named, []), "threw Error, not the reader's own refusal", "a decoder's error");
  assert.equal(decodeOutcome(t(new Error("tile 1/2/3: accessor 4 past its view")), named, []), "refused naming something else (accessor 4 past its view)", "the reader's refusal of something else");
  const quiet = { json: {}, meshes: () => [{ kind: "ground", points: [{ q: [1, 2, 3] }], triangles: [[[0, 0, NaN], [0, 0, 0], [0, 0, 0]]] }] };
  assert.equal(decodeOutcome(quiet, named, [{ q: [1, 2, 4] }]), "read quietly (1 ground points, 1 unlike the good tile's; 1 triangles, 1 corner numbers not finite)", "a quiet read");
});

cesiumTest("meshopt.malformed-kept", `${CN} TestGltfReader.cpp:315`, () => {
  // Cesium keeps the model when a meshopt view is malformed (byteStride 4
  // with count 2^62 + 4 or 2^61, so the product overflows; count 0 or −1;
  // byteStride 0 or −4; byteOffset + byteLength past 2^63): the view is not
  // decoded, a warning says what is wrong with it ("a non-positive count or
  // byteStride", "a bufferView that extends beyond its buffer", ...), and
  // no decoded buffer is added. Ours: readTile keeps the tile and reads
  // what it reads on loading (the feature table) as in the good tile; its
  // decode, meshes(), must not read the view either: it refuses, naming the
  // meshopt view (glb-read: anything outside the contract is refused,
  // naming it). An error naming nothing (a RangeError, the decoder's
  // "Malformed buffer data", a WebAssembly "divide by zero") or a quiet
  // read fails: PHP-265. Left out: Cesium's warnings (our reader has none:
  // the named refusal stands for them) and its model unchanged (ours never
  // rewrites the JSON). (2^62 + 4 is 2^62 and 2^63 − 1 is 2^63 as a
  // JavaScript number.)
  const g = tile0();
  const good = readTile(g, AT0);
  assert.ok(good.features.length > 0, "set-up: the tile has a feature table");
  const goodPoints = good.meshes().find((m) => m.kind === "ground").points;
  const pv = (j) => j.bufferViews[j.accessors[POSITION(j)].bufferView].extensions.EXT_meshopt_compression;
  const cases = [
    ["byteStride 4, count 2^62 + 4", (e) => Object.assign(e, { byteStride: 4, count: 2 ** 62 + 4 })],
    ["byteStride 4, count 2^61", (e) => Object.assign(e, { byteStride: 4, count: 2 ** 61 })],
    ["count 0", (e) => Object.assign(e, { byteStride: 4, count: 0 })],
    ["count −1", (e) => Object.assign(e, { byteStride: 4, count: -1 })],
    ["byteStride 0", (e) => Object.assign(e, { byteStride: 0, count: 8 })],
    ["byteStride −4", (e) => Object.assign(e, { byteStride: -4, count: 8 })],
    ["byteOffset + byteLength past 2^63", (e) => Object.assign(e, { byteStride: -4, count: 8, byteOffset: 2 ** 63, byteLength: 2 ** 63 })],
  ];
  const wrong = [];
  for (const [what, edit] of cases) {
    const t = readTile(editGlb(g, (j) => edit(pv(j))), AT0);
    assert.deepEqual(t.features, good.features, `${what}: the rest of the tile read`);
    const outcome = decodeOutcome(t, /meshopt|bufferView|view \d/i, goodPoints);
    if (outcome) wrong.push(`${what}: ${outcome}`);
  }
  assert.ok(wrong.length === 0, `meshes() on a malformed POSITION meshopt view, not refused naming it: ${wrong.join("; ")}`);
});

cesiumTest("quant.malformed-accessor-kept", `${CN} TestGltfReader.cpp:439,1542`, () => {
  // Cesium keeps the model when a KHR_mesh_quantization accessor is
  // malformed (count 2^62 + 2 or 2^61, so count × stride overflows; count
  // 0, −1 or past its view; an accessor or a view byteOffset of −8; both
  // offsets 2^63 − 1; a byteStride (2) smaller than one element): its
  // dequantizer leaves such an accessor as it is, not decoded (still
  // UNSIGNED_SHORT, no buffer or view added). Ours, on the writer's tile
  // with plain views (as Cesium's): readTile keeps the tile and reads the
  // feature table as in the good tile; its decode, meshes(), must not read
  // the accessor either: it refuses, naming POSITION or the accessor
  // (glb-read: anything outside the contract is refused, naming it). A
  // quiet read (count 0: no points under the 16 triangles; byteStride 2:
  // wrong points) or an error naming nothing (a RangeError) fails: PHP-265.
  // Left out: Cesium's model unchanged (ours never rewrites the JSON) and
  // its VEC2 accessor over 32 bytes (ours is the tile's VEC3 POSITION,
  // stride 8).
  const g = plainOf(tile0());
  const good = readTile(g, AT0);
  assert.ok(good.features.length > 0, "set-up: the tile has a feature table");
  const goodPoints = good.meshes().find((m) => m.kind === "ground").points;
  const cases = [
    ["count 2^62 + 2", (j, a) => (j.accessors[a].count = 2 ** 62 + 2)],
    ["count 2^61", (j, a) => (j.accessors[a].count = 2 ** 61)],
    ["count 0", (j, a) => (j.accessors[a].count = 0)],
    ["count −1", (j, a) => (j.accessors[a].count = -1)],
    ["count 1e20", (j, a) => (j.accessors[a].count = 1e20)],
    ["count 2^63", (j, a) => (j.accessors[a].count = 2 ** 63)],
    ["count one past its view", (j, a) => (j.accessors[a].count += 1)],
    ["accessor byteOffset −8", (j, a) => (j.accessors[a].byteOffset = -8)],
    ["view byteOffset −8", (j, a) => (j.bufferViews[j.accessors[a].bufferView].byteOffset = -8)],
    ["both offsets 2^63", (j, a) => ((j.accessors[a].byteOffset = 2 ** 63), (j.bufferViews[j.accessors[a].bufferView].byteOffset = 2 ** 63))],
    ["byteStride 2, smaller than one element", (j, a) => (j.bufferViews[j.accessors[a].bufferView].byteStride = 2)],
  ];
  const wrong = [];
  for (const [what, edit] of cases) {
    const t = readTile(editGlb(g, (j) => edit(j, POSITION(j))), AT0);
    assert.deepEqual(t.features, good.features, `${what}: the rest of the tile read`);
    const outcome = decodeOutcome(t, /POSITION|accessor/, goodPoints);
    if (outcome) wrong.push(`${what}: ${outcome}`);
  }
  assert.ok(wrong.length === 0, `meshes() on a malformed POSITION accessor, not refused naming it: ${wrong.join("; ")}`);
});

cesiumTest("quant.u16-stride-8-decode", `${CN} TestGltfReader.cpp:488; packages/engine/Specs/Scene/Model/ModelReaderSpec.js:585,818; ${CN} TestGltfUtilities.cpp:24`, () => {
  // Cesium: a u16 VEC3 accessor, count 3, stride 8, over the shorts 1..16
  // reads (1,2,3), (5,6,7), (9,10,11) (the raw numbers, not normalized; the
  // fourth short of each element skipped; ModelReaderSpec.js:585: floats
  // of stride 24, the padding skipped, the same rule); raw Uint16 data comes back
  // unchanged (100..600; ours 100..900, three vertices for a triangle); a
  // node's translation and scale apply scale first. Ours: the same bytes
  // as a tile's POSITION read back raw, then decoded by the mesh node's
  // quantization (x = t + s·q; horizontally from the tile's address).
  // Left out: a rotation between scale and translation (ours have none:
  // glb.transform-extras-and-trs).
  const [L, x, y] = EDGE[0];
  for (const [q, raw] of [
    [[1, 2, 3, 5, 6, 7, 9, 10, 11], Uint16Array.from({ length: 12 }, (_, i) => i + 1)],
    [[100, 200, 300, 400, 500, 600, 700, 800, 900], null],
  ]) {
    const lo = -3.5;
    const sy = 0.25;
    const glb = groundGlb({ L, x, y, q, normals: [0, 127, 0, 0, 127, 0, 0, 127, 0], indices: [0, 1, 2], lo, sy });
    let bytes = glb;
    if (raw) {
      // The shorts 1..12 as the view's bytes, the pads 4, 8 and 12 included.
      const { json, bin } = splitGlb(glb);
      const v = json.bufferViews[json.accessors[0].bufferView];
      Buffer.from(raw.buffer).copy(bin, v.byteOffset);
      bytes = packGlb(json, bin);
    }
    const t = readTile(bytes, { L, x, y });
    assert.deepEqual(Array.from(t.accessor(0)), q, "the raw 16-bit numbers");
    const { W, H } = tileSizeM(L, y);
    const pts = t.meshes()[0].points;
    for (let v = 0; v < 3; v += 1) {
      nearAll(pts[v].tile, [(q[3 * v] / 65535) * W, lo + sy * q[3 * v + 1], (q[3 * v + 2] / 65535) * H], 1e-9, `vertex ${v}: scale, then translation`);
    }
  }
});

cesiumTest("quant.normal-int8-rule", `${CN} TestAccessorUtility.cpp:370`, () => {
  // Cesium: normalized signed-byte normals (0,127,0), (−128,0,0), (0,0,127)
  // read max(c / 127, −1): (0,1,0), (−1,0,0), (0,0,1). Ours: NORMAL is int8
  // normalized (the contract), read by that rule. Left out: float normals
  // (ours are int8) and an index outside the accessor (ours has no
  // per-index read).
  const [L, x, y] = EDGE[0];
  const normals = [0, 127, 0, -128, 0, 0, 0, 0, 127];
  const t = readTile(groundGlb({ L, x, y, q: [0, 0, 0, 65535, 0, 0, 0, 0, 65535], normals, indices: [0, 1, 2] }), { L, x, y });
  const got = t.meshes()[0].points.map((p) => p.stored_normal);
  const want = [[0, 1, 0], [-1, 0, 0], [0, 0, 1]];
  for (let v = 0; v < 3; v += 1) nearAll(got[v], want[v], 1e-12, `normal ${v} (${normals.slice(3 * v, 3 * v + 3)})`);
});

/** A made-up 11 × 11 grid of 16-bit positions (Cesium's unitSquare11x11 is such a grid): q, int8 normals (up), 200 triangles. */
const GRID11 = (() => {
  const q = [];
  const indices = [];
  for (let j = 0; j <= 10; j += 1) for (let i = 0; i <= 10; i += 1) q.push(Math.round((i * 65535) / 10), (i * 7919 + j * 104729) % 65536, Math.round((j * 65535) / 10));
  for (let j = 0; j < 10; j += 1) {
    for (let i = 0; i < 10; i += 1) {
      const a = j * 11 + i;
      indices.push(a, a + 1, a + 12, a, a + 12, a + 11);
    }
  }
  return { q, normals: Array.from({ length: 121 }, () => [0, 127, 0]).flat(), indices };
})();

cesiumTest("quant.meshopt-equals-plain",`${CN} TestGltfReader.cpp:206; packages/engine/Specs/Scene/Model/ModelReaderSpec.js:292`, () => {
  // Cesium: a meshopt-compressed, quantized model decodes to the
  // uncompressed one (ModelReaderSpec.js:292: unitSquare11x11 plain and
  // meshopt, the same triangle set within EPSILON3; TestGltfReader.cpp:206:
  // within 1/2^(n−1) of the float original). Ours, at the edge-line tiles
  // (not Cesium's sample models): a made-up 11 × 11 grid of 16-bit
  // positions, written by our glTF writer twice, once meshopt-compressed and
  // once with plain views (so the reference owes nothing to the decoder),
  // each read by readTile: the same 16-bit numbers and triangles, the
  // numbers written (16 bits both ways: no tolerance). Left out: Cesium
  // takes EXT_meshopt_compression and KHR_mesh_quantization out of the
  // model it returns (ours returns the JSON as written and decodes on
  // reading), and float originals (ours are quantized from the start).
  const { q, normals, indices } = GRID11;
  const written = Array.from({ length: 121 }, (_, v) => q.slice(3 * v, 3 * v + 3));
  for (const [L, x, y] of EDGE) {
    const at = { L, x, y };
    const packedGlb = groundGlb({ L, x, y, q, normals, indices, meshopt: true });
    const plainGlb = groundGlb({ L, x, y, q, normals, indices, meshopt: false });
    const views = (b) => parseGlb(b).json.bufferViews.map((v) => (v.extensions?.EXT_meshopt_compression ? "meshopt" : "plain"));
    assert.deepEqual(views(packedGlb), ["meshopt", "meshopt", "meshopt"], "set-up: every view compressed");
    assert.deepEqual(views(plainGlb), ["plain", "plain", "plain"], "set-up: no view compressed");
    const [a] = readTile(packedGlb, at).meshes();
    const [b] = readTile(plainGlb, at).meshes();
    assert.deepEqual(b.points.map((pt) => pt.q), written, `${L}/${x}/${y}: the plain tile reads the numbers written`);
    assert.deepEqual(a.points.map((pt) => pt.q), written, `${L}/${x}/${y}: the compressed tile, the same 16-bit numbers`);
    assert.equal(a.triangles.length, 200);
    assert.deepEqual(a.triangles, b.triangles, `${L}/${x}/${y}: the same triangles`);
  }
});

cesiumTest("glb.required-extension-refused", `packages/engine/Specs/Scene/GltfJsonLoaderSpec.js:600; packages/engine/Specs/Scene/GltfBufferViewLoaderSpec.js:356,381; packages/engine/Specs/Scene/GltfLoaderSpec.js:3257; packages/engine/Specs/Scene/Model/ModelReaderSpec.js:266,318; packages/engine/Specs/Scene/findMeshoptExtensionSpec.js:28,44; ${CN} TestGltfReader.cpp:546,1062,1159,1320,1351,1385,1585,1963,2087`, () => {
  // Cesium refuses a glTF that requires an extension it does not support
  // ("Unsupported glTF Extension: NOT_supported_extension"), and reads the
  // extensions it does: KHR_meshopt_compression (GltfBufferViewLoaderSpec.js
  // :356, :381; ModelReaderSpec.js:318; findMeshoptExtensionSpec.js:28,
  // :44), WEB3D_quantized_attributes (GltfLoaderSpec.js:3257),
  // KHR_draco_mesh_compression (ModelReaderSpec.js:266;
  // TestGltfReader.cpp:1159, and its decoding cases :1320, :1351, :1385,
  // :2087), BENTLEY_materials_line_style (:546),
  // KHR_lights_punctual (:1062), KHR_texture_basisu (:1585) and
  // KHR_gaussian_splatting_compression_spz_2 (:1963). Ours refuses a tile
  // that uses or requires an extension outside the contract's list
  // (docs/TILES3D_FORMAT.md, The tiles: extensionsUsed and
  // extensionsRequired), naming it: a deliberate difference for those
  // Cesium reads. Each is added to tile 0 as Cesium's file has it, used and
  // required, or only used (the line style and the lights). Left out: what
  // Cesium decodes with them (ours reads none).
  const g = tile0();
  assert.doesNotThrow(() => readTile(g, AT0).meshes(), "the tile as written");
  const cases = [
    ["NOT_supported_extension", true],
    ["KHR_meshopt_compression", true],
    ["WEB3D_quantized_attributes", true],
    ["KHR_draco_mesh_compression", true],
    ["BENTLEY_materials_line_style", false],
    ["KHR_lights_punctual", false],
    ["KHR_texture_basisu", true],
    ["KHR_gaussian_splatting_compression_spz_2", true],
  ];
  const wrong = [];
  for (const [ext, required] of cases) {
    const bad = editGlb(g, (j) => {
      j.extensionsUsed.push(ext);
      if (required) j.extensionsRequired.push(ext);
    });
    try {
      mustRefuse(() => readTile(bad, AT0).meshes(), new RegExp(ext), `${ext} ${required ? "used and required" : "used"}`);
    } catch (e) {
      wrong.push(e.message);
    }
  }
  if (wrong.length) throw new Error(wrong.join("; "));
});

cesiumTest("glb.transform-16-numbers", `${CN} TestGltfUtilities.cpp:24`, () => {
  // Cesium (getNodeTransform): a matrix of 15 numbers, a translation or
  // scale of 2, or a rotation of 3, gives no transform (nullopt); its model
  // walk then takes the identity (Model.cpp), a fallback no Cesium test
  // checks. Ours refuses each, naming the placement, the translation and
  // scale, or the mesh node: a deliberate difference (docs/TILES3D_FORMAT.md,
  // Refused input). Not translated: Cesium's valid cases (16 numbers
  // column-major, scale before translation) read our writer's own matrix;
  // tests/tiles3d-write.test.mjs checks the placement the writer writes.
  // Left out: 17 numbers (extras ignored), a rotation of 4 and a matrix on a
  // node below the placement (glb.transform-extras-and-trs).
  assert.doesNotThrow(() => readTile(tile0(), AT0).meshes(), "the tile as written");
  const ground = (j) => j.nodes.find((n) => n.name === "ground_0");
  const bad = [
    ["15 numbers", (j) => j.nodes[0].matrix.pop()],
    ["a translation of 2 numbers", (j) => ground(j).translation.pop()],
    ["a scale of 2 numbers", (j) => ground(j).scale.pop()],
    ["a rotation of 3 numbers", (j) => (ground(j).rotation = [1, 2, 3])],
  ];
  for (const [what, edit] of bad) mustRefuse(() => readTile(editGlb(tile0(), edit), AT0).meshes(), /placement|matrix|translation and scale/, what);
});

cesiumTest("metadata.table-without-extension", `${CN} TestPropertyTableView.cpp:61`, () => {
  // Cesium: a property table (class TestClass, count 10, one property) on a
  // model without EXT_structural_metadata: the view reports the missing
  // extension (ErrorMissingMetadataExtension), size 0, no class property.
  // Ours: the writer's tile, whose primitives' feature ids
  // (EXT_mesh_features) name property table 0, with EXT_structural_metadata
  // taken out (the extension and its name in extensionsUsed): refused,
  // naming EXT_structural_metadata, when read or decoded; not read as a
  // tile without features. Left out: Cesium's table standing alone (ours is
  // reached only through the feature ids).
  const g = tile0();
  assert.ok(readTile(g, AT0).features.length > 0, "set-up: the tile has a feature table");
  const bad = editGlb(g, (j) => {
    delete j.extensions.EXT_structural_metadata;
    j.extensionsUsed = j.extensionsUsed.filter((e) => e !== "EXT_structural_metadata");
    j.extensionsRequired = j.extensionsRequired.filter((e) => e !== "EXT_structural_metadata");
  });
  const { json } = parseGlb(bad);
  const named = json.meshes.flatMap((m) => m.primitives).flatMap((p) => p.extensions?.EXT_mesh_features?.featureIds ?? []).map((f) => f.propertyTable);
  assert.ok(named.length > 0 && named.every((t) => t === 0), "set-up: the feature ids still name property table 0");
  assert.equal(json.extensions?.EXT_structural_metadata, undefined, "set-up: no EXT_structural_metadata");
  assert.throws(() => readTile(bad, AT0).meshes(), /EXT_structural_metadata/, "feature ids naming property table 0, no EXT_structural_metadata");
});

// Known reds, and passing tests of what we chose (the owner's rulings of
// 2026-12-03, PHP-241): Cesium's tests of what our tiles never hold, each
// run against our reader (readTile, parseGlb) with Cesium's kind of input
// added to our writer's tile, Cesium's answer asked. A known red fails
// today with what ours does: tests/declared.mjs (KNOWN_RED).

/** Tile 0's ground primitive, in its JSON. */
const groundPrim = (j) => j.meshes[j.nodes.find((n) => n.name === "ground_0").mesh].primitives[0];

/**
 * Tile 0 with Cesium's columns added to its feature class and property
 * table 0, which gets `count` rows (the writer's key and material
 * repeated): columns { name: { class (the class property), values (bytes),
 * stringOffsets?, table? (more fields of the table property) } }.
 */
function tableTile(count, columns) {
  return extendGlb(tile0(), (j, view) => {
    const meta = j.extensions.EXT_structural_metadata;
    const table = meta.propertyTables[0];
    const props = meta.schema.classes[table.class].properties;
    table.count = count;
    for (const [k, v] of [["key", "area:grass"], ["material", "area_grass"]]) {
      const c = stringColumn(Array(count).fill(v));
      table.properties[k] = { values: view(c.values), stringOffsets: view(c.offsets), stringOffsetType: "UINT32" };
    }
    for (const [name, c] of Object.entries(columns)) {
      props[name] = c.class;
      table.properties[name] = { values: view(c.values), ...(c.stringOffsets ? { stringOffsets: view(c.stringOffsets), stringOffsetType: "UINT32" } : {}), ...(c.table ?? {}) };
    }
  });
}

cesiumTest("glb.transform-extras-and-trs", `${CN} TestGltfUtilities.cpp:24; ${CN} TestModel.cpp:46,123,201`, () => {
  // cesium-native reads a node matrix of 17 numbers (the extra ignored,
  // the first 16 column-major), a node's translation, rotation and scale
  // (T · R · S), and a matrix below a matrix (the world transform parent ·
  // child: TestModel.cpp:201, and forEachPrimitive's walk of nested
  // matrices over two scenes, :46 and its subcase :123). Ours refuses each, naming the placement or the mesh node: a
  // deliberate difference from Cesium (the owner's ruling, 2026-12-03).
  // The contract (docs/TILES3D_FORMAT.md, Node tree and placement) gives
  // node 0 "a `matrix` (16 numbers, column-major, float64 in the JSON)" and
  // each mesh node "a `mesh`, a `translation` and a `scale` (its
  // quantization, Positions) and nothing else". The child matrix is
  // Cesium's (TestModel.cpp), alone on the mesh node as on Cesium's child
  // (glTF has no node with both a matrix and a translation or scale).
  const ground = (j) => j.nodes.find((n) => n.name === "ground_0");
  const h = Math.SQRT1_2;
  const meshNode = /ground's mesh node is not ground_0 with a mesh and no matrix or rotation/;
  const matrixOnly = (n) => {
    delete n.translation;
    delete n.scale;
    n.matrix = [4, 0, 0, 3, 2.8, 2, 3, 2, 0, 1, 0, 0, 0, 5.3, 0, 1];
  };
  const cases = [
    ["a placement of 17 numbers", (j) => j.nodes[0].matrix.push(17), /node 0 is not the placement with 16 finite numbers/],
    ["the mesh node rotated 90° about x", (j) => (ground(j).rotation = [h, 0, 0, h]), meshNode],
    ["a matrix on the mesh node, below the placement's", (j) => matrixOnly(ground(j)), meshNode],
  ];
  assert.doesNotThrow(() => readTile(tile0(), AT0).meshes(), "set-up: the tile as written");
  for (const [what, edit, named] of cases) mustRefuse(() => readTile(editGlb(tile0(), edit), AT0), named, what);
});

cesiumTest("gltf.cesium-rtc-refused", "CesiumGltfReader/test/TestGltfReader.cpp:1597; packages/engine/Specs/Scene/GltfLoaderSpec.js:3211", () => {
  // cesium-native reads CESIUM_RTC's centre (6378137, 0, 0), which offsets
  // every position; CesiumJS gives its model that translation
  // (GltfLoaderSpec.js:3211). Ours: the contract has no CESIUM_RTC (node 0's matrix is
  // the one placement; docs/TILES3D_FORMAT.md), so tile 0 carrying it is
  // refused, naming it: read, its centre would be dropped and the tile
  // misplaced quietly. The tile as written reads.
  assert.doesNotThrow(() => readTile(tile0(), AT0).meshes(), "the tile as written");
  const g = editGlb(tile0(), (j) => {
    j.extensions.CESIUM_RTC = { center: [6378137.0, 0.0, 0.0] };
    j.extensionsUsed.push("CESIUM_RTC");
  });
  mustRefuse(() => readTile(g, AT0).meshes(), /CESIUM_RTC/, "a tile carrying CESIUM_RTC");
});

cesiumTest("quant.attribute-types-refused", `packages/core/Specs/AttributeCompressionSpec.js:1193,1207; packages/engine/Specs/Scene/Model/ModelReaderSpec.js:357,383,410,436,638; packages/engine/Specs/Scene/GltfLoaderSpec.js:698; ${CN} TestAccessorUtility.cpp:294`, () => {
  // Cesium reads each input: normalized UNSIGNED_BYTE and SHORT values
  // (AttributeCompressionSpec.js:1193, :1207: 0..255 to 0..1, ±32767 to
  // ±1), a TEXCOORD_0 (ModelReaderSpec.js:357; :383 and :436 interleaved,
  // :410 with KHR_mesh_quantization) and a normalized UNSIGNED_BYTE
  // attribute (:638), and COLOR_0 as FLOAT VEC4, not normalized
  // (GltfLoaderSpec.js:698, BoxVertexColors). Ours refuses them: a deliberate difference
  // (docs/TILES3D_FORMAT.md, Refused input). cesium-native refuses an
  // un-normalized BYTE NORMAL itself (TestAccessorUtility.cpp:294, "invalid
  // un-normalized normal"): ours must too. The contract fixes NORMAL as
  // normalized BYTE and COLOR_0 as normalized UNSIGNED_SHORT, and has no
  // UVs: tile 0's ground with NORMAL as normalized UNSIGNED_BYTE, then as
  // normalized SHORT (Cesium's values 0, 127, 255 and −32767, 0, 32767),
  // with COLOR_0 as normalized UNSIGNED_BYTE or as FLOAT VEC4, with a
  // TEXCOORD_0, and with
  // NORMAL as BYTE not normalized, and NORMAL typed VEC2 (Cesium's other
  // invalid normal, :294), is refused, naming the attribute. Today
  // the reader reads such a NORMAL as c / 127 (255 as 2.008, 32767 as 258):
  // a quiet misread. Left out: :383's and :436's interleaving (the
  // TEXCOORD_0 is refused by its name, in any layout).
  const N = 13;
  const strided = (T, stride, vals) => {
    const out = new T((N * stride) / T.BYTES_PER_ELEMENT);
    for (let v = 0; v < N; v += 1) out.set(vals[v % vals.length], (v * stride) / T.BYTES_PER_ELEMENT);
    return new Uint8Array(out.buffer);
  };
  const cases = [
    ["NORMAL", "NORMAL as normalized UNSIGNED_BYTE", strided(Uint8Array, 4, [[0, 0, 0], [127, 127, 127], [255, 255, 255]]), { componentType: 5121, normalized: true, type: "VEC3" }, 4],
    ["NORMAL", "NORMAL as normalized SHORT", strided(Int16Array, 8, [[-32767, -32767, -32767], [0, 0, 0], [32767, 32767, 32767]]), { componentType: 5122, normalized: true, type: "VEC3" }, 8],
    ["COLOR_0", "COLOR_0 as normalized UNSIGNED_BYTE", strided(Uint8Array, 4, [[0, 128, 255, 255]]), { componentType: 5121, normalized: true, type: "VEC4" }, 4],
    ["COLOR_0", "COLOR_0 as FLOAT VEC4", strided(Float32Array, 16, [[0, 0.5, 1, 1]]), { componentType: 5126, type: "VEC4" }, 16],
    ["TEXCOORD_0", "a TEXCOORD_0", strided(Uint16Array, 4, [[0, 65535], [32768, 16384]]), { componentType: 5123, normalized: true, type: "VEC2" }, 4],
    ["NORMAL", "NORMAL as BYTE, not normalized", strided(Int8Array, 4, [[0, 127, 0], [-127, 0, 0]]), { componentType: 5120, type: "VEC3" }, 4],
    ["NORMAL", "NORMAL typed VEC2", strided(Int8Array, 4, [[0, 127], [-127, 0]]), { componentType: 5120, normalized: true, type: "VEC2" }, 4],
  ];
  assert.doesNotThrow(() => readTile(tile0(), AT0).meshes(), "the tile as written");
  const wrong = [];
  for (const [name, what, bytes, accessor, byteStride] of cases) {
    const g = extendGlb(tile0(), (j, view) => {
      groundPrim(j).attributes[name] = j.accessors.push({ bufferView: view(bytes, { byteStride, target: 34962 }), ...accessor, count: N }) - 1;
    });
    try {
      mustRefuse(() => readTile(g, AT0).meshes(), new RegExp(name), what);
    } catch (e) {
      wrong.push(e.message);
    }
  }
  if (wrong.length) throw new Error(wrong.join("; "));
});

cesiumTest("metadata.feature-id-sets", "CesiumGltf/test/TestAccessorUtility.cpp:475", () => {
  // cesium-native (getFeatureIdAccessorView): set 0 of UNSIGNED_BYTE ids
  // [1, 2, 3, 4] and set 1 of UNSIGNED_SHORT ids [5, 6, 7, 8] are valid,
  // each its four ids; a set typed VEC2, a set normalized and a set index
  // with no set (2) are not, and give no ids. Ours (one set, _FEATURE_ID_0,
  // UNSIGNED_BYTE or UNSIGNED_SHORT: docs/TILES3D_FORMAT.md): tile 0's
  // ground with its feature ids Cesium's (repeated over its 13 vertices),
  // as UNSIGNED_BYTE and as UNSIGNED_SHORT, reads them as given; VEC2,
  // normalized, and the primitive's feature ids naming attribute 2 (no
  // _FEATURE_ID_2) are refused, naming the set.
  const ids = (vals) => Array.from({ length: 13 }, (_, i) => vals[i % vals.length]);
  const withIds = (accessor, bytes, edit = () => {}) => extendGlb(tile0(), (j, view) => {
    groundPrim(j).attributes._FEATURE_ID_0 = j.accessors.push({ bufferView: view(bytes), ...accessor, count: 13 }) - 1;
    edit(j);
  });
  const wrong = [];
  const ok = (what, fn) => {
    try {
      fn();
    } catch (e) {
      wrong.push(e.message);
    }
  };
  for (const [what, T, componentType, vals] of [["set 0, UNSIGNED_BYTE [1, 2, 3, 4]", Uint8Array, 5121, [1, 2, 3, 4]], ["set 1's UNSIGNED_SHORT [5, 6, 7, 8]", Uint16Array, 5123, [5, 6, 7, 8]]]) {
    const bytes = new Uint8Array(T.from(ids(vals)).buffer);
    ok(what, () => same(Array.from(mustRead(() => readTile(withIds({ componentType, type: "SCALAR" }, bytes), AT0).meshes(), what)[0].primitives[0].feature_ids), ids(vals), `${what}: the ids`));
  }
  const refused = [
    ["_FEATURE_ID_0 typed VEC2", withIds({ componentType: 5121, type: "VEC2" }, new Uint8Array(26)), /_FEATURE_ID_0|VEC2/],
    ["_FEATURE_ID_0 normalized", withIds({ componentType: 5121, type: "SCALAR", normalized: true }, new Uint8Array(13)), /_FEATURE_ID_0|normalized/],
    ["feature ids naming attribute 2 (no _FEATURE_ID_2)", withIds({ componentType: 5121, type: "SCALAR" }, new Uint8Array(13), (j) => (groundPrim(j).extensions.EXT_mesh_features.featureIds[0].attribute = 2)), /_FEATURE_ID_2|attribute 2/],
  ];
  for (const [what, g, named] of refused) ok(what, () => mustRefuse(() => readTile(g, AT0).meshes(), named, what));
  if (wrong.length) throw new Error(wrong.join("; "));
});

cesiumTest("metadata.feature-id-texture-invalid", "CesiumGltf/test/TestFeatureIdTextureView.cpp:27", () => {
  // cesium-native: a feature id texture naming texture −1 is invalid
  // (ErrorInvalidTexture). Ours: tile 0 whose ground primitive's feature
  // ids include that texture must be refused, naming it.
  const g = editGlb(tile0(), (j) => {
    j.samplers = [{ wrapS: 33071, wrapT: 33071 }];
    groundPrim(j).extensions.EXT_mesh_features.featureIds.push({ featureCount: 1, texture: { index: -1, texCoord: 0, channels: [0] } });
  });
  mustRefuse(() => readTile(g, AT0).meshes(), /texture/, "feature ids in texture −1");
});

cesiumTest("metadata.view-without-extension", "CesiumGltf/test/TestPropertyAttributeView.cpp:123; CesiumGltf/test/TestPropertyTextureView.cpp:90", () => {
  // cesium-native: a property attribute or a property texture of a model
  // without EXT_structural_metadata is invalid (ErrorMissingMetadataExtension).
  // Ours: tile 0 without its EXT_structural_metadata, its feature ids
  // naming no property table (so nothing but the property attribute or
  // texture lacks the extension: a table without it is
  // metadata.table-without-extension's input), whose ground primitive
  // names property attribute 0, then property texture 0: refused, naming
  // EXT_structural_metadata.
  for (const [what, field] of [["a property attribute", "propertyAttributes"], ["a property texture", "propertyTextures"]]) {
    const g = editGlb(tile0(), (j) => {
      delete j.extensions.EXT_structural_metadata;
      j.extensionsUsed = j.extensionsUsed.filter((e) => e !== "EXT_structural_metadata");
      j.extensionsRequired = j.extensionsRequired.filter((e) => e !== "EXT_structural_metadata");
      for (const p of j.meshes.flatMap((m) => m.primitives)) for (const f of p.extensions?.EXT_mesh_features?.featureIds ?? []) delete f.propertyTable;
      groundPrim(j).extensions.EXT_structural_metadata = { [field]: [0] };
    });
    mustRefuse(() => readTile(g, AT0).meshes(), /EXT_structural_metadata/, `${what} without EXT_structural_metadata`);
  }
});

cesiumTest("metadata.property-type-names", "CesiumGltf/test/TestPropertyType.cpp:12", () => {
  // cesium-native reads each metadata type name (SCALAR ... ENUM) as its
  // own kind and refuses an unknown one ("invalid"). Ours: tile 0's table
  // with a column whose class property has type "invalid" must be
  // refused, naming it. Left out: the known names' kinds (our reader has
  // no kinds).
  const g = tableTile(1, { odd: { class: { type: "invalid" }, values: new Uint8Array(1) } });
  mustRefuse(() => readTile(g, AT0), /invalid/, "a column of type \"invalid\"");
});

cesiumTest("glb.primitive-without-indices", `${CN} TestGltfReader.cpp:514; packages/engine/Specs/Scene/GltfLoaderSpec.js:1160,1185`, () => {
  // cesium-native reads a triangle without indices: one mesh, one
  // primitive, its one attribute POSITION read as given; CesiumJS loads
  // TriangleWithoutIndices (GltfLoaderSpec.js:1185), and a triangle whose
  // index accessor has no bufferView as one without indices (:1160). Ours
  // must refuse a tile whose primitives have no indices, or an index
  // accessor without a bufferView, naming the indices: a deliberate
  // difference from Cesium (the owner's ruling, 2026-12-03). The contract
  // (docs/TILES3D_FORMAT.md, Primitives) gives every primitive its indices
  // ("As version 2 (`_FEATURE_ID_0`, `COLOR_0` on pieces and decks,
  // indices, ...") and "nothing else occurs in the files".
  const { json, bin } = splitGlb(tile0());
  assert.doesNotThrow(() => readTile(packGlb(json, bin), AT0).meshes(), "set-up: the tile with its indices");
  const cases = [
    ["a tile whose primitives have no indices", (j) => {
      for (const mesh of j.meshes) for (const p of mesh.primitives) delete p.indices;
    }],
    ["the ground's index accessor without a bufferView", (j) => delete j.accessors[groundPrim(j).indices].bufferView],
  ];
  const wrong = [];
  for (const [what, edit] of cases) {
    const j = structuredClone(json);
    edit(j);
    try {
      mustRefuse(() => readTile(packGlb(j, bin), AT0).meshes(), /indices/, what);
    } catch (e) {
      wrong.push(e.message);
    }
  }
  if (wrong.length) throw new Error(wrong.join("; "));
});

cesiumTest("quant.position-type-refused", `${CN} TestAccessorUtility.cpp:148; packages/engine/Specs/Scene/GltfLoaderSpec.js:3221; packages/engine/Specs/Scene/Model/ModelReaderSpec.js:331`, () => {
  // Cesium reads POSITION as FLOAT, as normalized UNSIGNED_BYTE and as
  // normalized BYTE (TestAccessorUtility.cpp:148, Cesium's (0, 1, 2) and
  // (0, 127, 255)); KHR_mesh_quantization's normalized UNSIGNED_BYTE
  // positions (GltfLoaderSpec.js:3221, stride 4) and normalized SHORT ones
  // (ModelReaderSpec.js:331). Ours refuses each, naming POSITION: a
  // deliberate difference (the contract's POSITION is VEC3 UNSIGNED_SHORT,
  // not normalized: docs/TILES3D_FORMAT.md, Positions, and Refused input).
  // Tile 0's ground primitive given a POSITION accessor of each type over
  // its 13 vertices (Cesium's values repeated), on a view of its own; and
  // two forms of ours one step off: UNSIGNED_SHORT normalized, and
  // UNSIGNED_SHORT as VEC4 (each of the reader's three checks asked).
  // Left out: Cesium's values read back (ours reads none of these), and its
  // position asked past the accessor (ours reads them all).
  const N = 13;
  const strided = (T, stride, vals) => {
    const out = new T((N * stride) / T.BYTES_PER_ELEMENT);
    for (let v = 0; v < N; v += 1) out.set(vals[v % vals.length], (v * stride) / T.BYTES_PER_ELEMENT);
    return new Uint8Array(out.buffer);
  };
  const cases = [
    ["FLOAT", strided(Float32Array, 12, [[0, 1, 2]]), { componentType: 5126 }, 12],
    ["normalized UNSIGNED_BYTE", strided(Uint8Array, 4, [[0, 127, 255]]), { componentType: 5121, normalized: true }, 4],
    ["normalized BYTE", strided(Int8Array, 4, [[0, 127, -127]]), { componentType: 5120, normalized: true }, 4],
    ["normalized SHORT", strided(Int16Array, 8, [[0, 32767, -32767]]), { componentType: 5122, normalized: true }, 8],
    ["normalized UNSIGNED_SHORT", strided(Uint16Array, 8, [[0, 32767, 65535]]), { componentType: 5123, normalized: true }, 8],
    ["UNSIGNED_SHORT VEC4", strided(Uint16Array, 8, [[0, 32767, 65535, 1]]), { componentType: 5123, type: "VEC4" }, 8],
  ];
  assert.doesNotThrow(() => readTile(tile0(), AT0).meshes(), "the tile as written");
  const wrong = [];
  for (const [what, bytes, accessor, byteStride] of cases) {
    const g = extendGlb(tile0(), (j, view) => {
      groundPrim(j).attributes.POSITION = j.accessors.push({ bufferView: view(bytes, { byteStride, target: 34962 }), type: "VEC3", ...accessor, count: N }) - 1;
    });
    try {
      mustRefuse(() => readTile(g, AT0).meshes(), /POSITION/, `POSITION as ${what}`);
    } catch (e) {
      wrong.push(e.message);
    }
  }
  if (wrong.length) throw new Error(wrong.join("; "));
});

cesiumTest("glb.non-triangles-refused", `${CN} TestGltfReader.cpp:602,895; ${CN} TestAccessorUtility.cpp:795`, () => {
  // cesium-native reads a primitive of each mode (TestGltfReader.cpp:602:
  // POINTS, LINES, LINE_LOOP, LINE_STRIP, TRIANGLES, TRIANGLE_STRIP,
  // TRIANGLE_FAN), converts line loops, strips and fans to lists
  // (:895), and gives the faces of strips and fans, no face of points or
  // lines (TestAccessorUtility.cpp:795). Ours: a drawn primitive is
  // triangles (mode 4, or no mode); tile 0's ground primitive in each other
  // mode is refused, naming the triangles: a deliberate difference for
  // strips and fans, which Cesium reads (docs/TILES3D_FORMAT.md, Refused
  // input). Left out: Cesium's faces and its conversions (ours reads none).
  const g = tile0();
  assert.doesNotThrow(() => readTile(editGlb(g, (j) => (groundPrim(j).mode = 4)), AT0).meshes(), "mode 4 given: read");
  const wrong = [];
  for (const [mode, name] of [[0, "POINTS"], [1, "LINES"], [2, "LINE_LOOP"], [3, "LINE_STRIP"], [5, "TRIANGLE_STRIP"], [6, "TRIANGLE_FAN"]]) {
    try {
      mustRefuse(() => readTile(editGlb(g, (j) => (groundPrim(j).mode = mode)), AT0).meshes(), /not triangles/, `the ground primitive as ${name} (${mode})`);
    } catch (e) {
      wrong.push(e.message);
    }
  }
  if (wrong.length) throw new Error(wrong.join("; "));
});

/** Tile 0 (plain views) with its ground primitive's indices replaced by an accessor (`accessor`) over `bytes`. */
function withIndices(bytes, accessor) {
  return extendGlb(plainOf(tile0()), (j, view) => {
    groundPrim(j).indices = j.accessors.push({ bufferView: view(bytes, { target: 34963 }), ...accessor }) - 1;
  });
}

/** Tile 0's ground indices, as read. */
const groundIndices = () => Array.from(readTile(tile0(), AT0).meshes().find((m) => m.kind === "ground").primitives[0].indices);

cesiumTest("quant.index-types-refused", `${CN} TestAccessorUtility.cpp:713`, () => {
  // cesium-native (getIndexAccessorView): an index accessor typed VEC2, of
  // component type BYTE, or normalized is not valid, and gives no indices.
  // Ours: tile 0's ground indices written so (VEC2 over the same values,
  // BYTE, normalized UNSIGNED_SHORT) are refused, naming the indices (the
  // contract's indices are scalar, unsigned, not normalized: glTF's own
  // rule, docs/TILES3D_FORMAT.md, Primitives and Refused input). Left out:
  // Cesium's valid UNSIGNED_BYTE indices (the writer's type is ours to
  // choose; the tile as written is read).
  const I = groundIndices();
  assert.ok(I.length > 0 && I.length % 2 === 0 && Math.max(...I) < 128, "set-up: an even number of indices, each under 128");
  assert.doesNotThrow(() => readTile(withIndices(new Uint8Array(Uint16Array.from(I).buffer), { componentType: 5123, type: "SCALAR", count: I.length }), AT0).meshes(), "the same indices as UNSIGNED_SHORT: read");
  const cases = [
    ["indices typed VEC2", new Uint8Array(Uint16Array.from(I).buffer), { componentType: 5123, type: "VEC2", count: I.length / 2 }],
    ["indices of BYTE", new Uint8Array(Int8Array.from(I).buffer), { componentType: 5120, type: "SCALAR", count: I.length }],
    ["indices normalized", new Uint8Array(Uint16Array.from(I).buffer), { componentType: 5123, type: "SCALAR", count: I.length, normalized: true }],
  ];
  const wrong = [];
  for (const [what, bytes, accessor] of cases) {
    try {
      mustRefuse(() => readTile(withIndices(bytes, accessor), AT0).meshes(), /indices/, what);
    } catch (e) {
      wrong.push(e.message);
    }
  }
  if (wrong.length) throw new Error(wrong.join("; "));
});

test("quant.index-out-of-range-refused (a contract test: an index past the primitive's vertices refused)", { todo: knownRed("quant.index-out-of-range-refused") }, () => {
  // Our contract's indices name vertices the primitive has
  // (docs/TILES3D_FORMAT.md, Refused input). An index naming one it does not
  // have (13, one past the ground's 13 vertices; 65535) must be refused,
  // naming the indices; today it is read as a corner of no numbers
  // (PHP-265). cesium-native's nearest test, IndexFromAccessor
  // (TestAccessorUtility.cpp:1065), asks a position outside the index
  // accessor, which ours has no call for.
  const I = groundIndices();
  const wrong = [];
  for (const bad of [13, 65535]) {
    const J = I.slice();
    J[0] = bad;
    try {
      mustRefuse(() => readTile(withIndices(new Uint8Array(Uint16Array.from(J).buffer), { componentType: 5123, type: "SCALAR", count: J.length }), AT0).meshes(), /indices|index/, `index ${bad} of 13 vertices`);
    } catch (e) {
      wrong.push(e.message);
    }
  }
  if (wrong.length) throw new Error(wrong.join("; "));
});

cesiumTest("metadata.string-offsets-refused", `${CN} TestPropertyTableView.cpp:1062,1125,1145,1181,1193; ${CN} TestPropertyTablePropertyView.cpp:1337`, () => {
  // cesium-native: a STRING property's values read back through UINT32
  // offsets ("What's up", "Test_0", "Test_1", "", "Hi"; and "This is a fine
  // test", "What's going on", "Good morning"); an offset type of UINT8 or
  // UINT64 over UINT32 offsets, "NONSENSE" or "" is an error, and so are
  // offsets not ascending, or the last past the values (both set to the
  // values' length + 4; ours adds offsets descending within the values, so
  // order is asked apart from bounds). Ours: every tile's feature table has two STRING
  // columns (key, material). Tile 0's key column holding Cesium's strings
  // reads them back; each error of Cesium's must be refused, naming the
  // string offsets; today each is read quietly (PHP-265). Left out: the
  // offset type left out (UINT32 by default; the writer gives it).
  const table = (strings, edit = () => {}) => extendGlb(tile0(), (j, view) => {
    const t = j.extensions.EXT_structural_metadata.propertyTables[0];
    t.count = strings.length;
    const key = stringColumn(strings);
    const material = stringColumn(Array(strings.length).fill("area_grass"));
    const offsets = new Uint32Array(key.offsets.buffer.slice(key.offsets.byteOffset, key.offsets.byteOffset + key.offsets.byteLength));
    const type = edit(offsets, key.values.byteLength) ?? "UINT32";
    t.properties.key = { values: view(key.values), stringOffsets: view(new Uint8Array(offsets.buffer)), stringOffsetType: type };
    t.properties.material = { values: view(material.values), stringOffsets: view(material.offsets), stringOffsetType: "UINT32" };
  });
  const S1 = ["What's up", "Test_0", "Test_1", "", "Hi"];
  const S2 = ["This is a fine test", "What's going on", "Good morning"];
  for (const S of [S1, S2]) same(readTile(table(S), AT0).features.map((f) => f.key), S, "the key column read back");
  const cases = [
    ["offset type UINT8", () => "UINT8"],
    ["offset type UINT64", () => "UINT64"],
    ['offset type "NONSENSE"', () => "NONSENSE"],
    ['offset type ""', () => ""],
    ["offsets not ascending", (o, n) => void (o[2] = n + 4)],
    ["offsets descending, within the values", (o) => void (o[2] = o[1] - 1)],
    ["the last offset past the values", (o, n) => void (o[S1.length] = n + 4)],
  ];
  const wrong = [];
  for (const [what, edit] of cases) {
    try {
      mustRefuse(() => readTile(table(S1, edit), AT0), /stringOffset|offset/, what);
    } catch (e) {
      wrong.push(e.message);
    }
  }
  if (wrong.length) throw new Error(wrong.join("; "));
});

cesiumTest("glb.trailing-bytes-refused", `${CN} TestGltfReader.cpp:536`, () => {
  // cesium-native's padded file also has 4 bytes after the GLB's declared
  // length; Cesium reads the header's length of data and ignores the rest.
  // Ours refuses the file ("GLB length does not match"): a deliberate
  // difference from Cesium (the owner's ruling, 2026-12-03). The contract
  // (docs/TILES3D_FORMAT.md, A tile's GLB) has a tile's GLB as "One glTF
  // 2.0 binary: a 12-byte header, a JSON chunk, one BIN chunk", nothing
  // after it. Left out: the padded BIN chunk (glb.bin-padding-refused):
  // the 4 bytes follow the tile as written.
  const g = tile0();
  assert.doesNotThrow(() => readTile(g, AT0).meshes(), "set-up: the tile as written");
  mustRefuse(() => readTile(Buffer.concat([g, Buffer.alloc(4)]), AT0), /GLB length does not match/, "4 bytes after the GLB's declared length");
});
