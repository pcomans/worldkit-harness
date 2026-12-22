// GLB helpers for the "tileset" group of translated Cesium tests (PHP-241):
// a tile's GLB split into its JSON and BIN chunk and packed again (to break
// one thing at a time), a writer's meshopt tile turned into the same tile
// with plain views, and a small tile that keeps the contract
// (docs/TILES3D_FORMAT.md, version 5) written by the build's own glTF writer
// (pipeline/lib/glb-writer.mjs) from given 16-bit positions, int8 normals
// and indices; a tile with more plain views appended to its BIN chunk (for
// Cesium's inputs added to our tiles, PHP-241, the owner's rulings of
// 2026-12-03). Made-up tiles only. Licence and sources:
// tests/cesium/support.mjs (CesiumJS 1.148 / cesium-native v0.67.0, Apache
// License 2.0).

import { MeshoptDecoder } from "meshoptimizer";

import { GltfWriter } from "../../pipeline/lib/glb-writer.mjs";
import { tileId, tileSizeM } from "../../pipeline/lib/quad-grid.mjs";
import { placementMatrix } from "../../pipeline/lib/tiles3d-write.mjs";

await MeshoptDecoder.ready;

const Q_MAX = 65535;

/** A GLB's JSON (parsed) and BIN chunk, read straight from its bytes (this file's own, not the reader under test). */
export function splitGlb(bytes) {
  const b = Buffer.from(bytes);
  const jsonLength = b.readUInt32LE(12);
  const json = JSON.parse(b.toString("utf8", 20, 20 + jsonLength));
  const at = 20 + jsonLength;
  const binLength = b.readUInt32LE(at);
  return { json, bin: Buffer.from(b.subarray(at + 8, at + 8 + binLength)) };
}

/**
 * A GLB of `json` and `bin`: the JSON padded with spaces to 4 bytes, the BIN
 * chunk as given then `binPad` zero bytes, then `trailing` bytes after it;
 * the header's length is the file's.
 */
export function packGlb(json, bin, { binPad = 0, trailing = 0 } = {}) {
  let text = Buffer.from(JSON.stringify(json), "utf8");
  text = Buffer.concat([text, Buffer.alloc((4 - (text.length % 4)) % 4, 0x20)]);
  const body = Buffer.concat([Buffer.from(bin), Buffer.alloc(binPad)]);
  const head = Buffer.alloc(20);
  head.write("glTF", 0, "ascii");
  head.writeUInt32LE(2, 4);
  head.writeUInt32LE(28 + text.length + body.length + trailing, 8);
  head.writeUInt32LE(text.length, 12);
  head.writeUInt32LE(0x4e4f534a, 16);
  const binHead = Buffer.alloc(8);
  binHead.writeUInt32LE(body.length, 0);
  binHead.writeUInt32LE(0x004e4942, 4);
  return Buffer.concat([head, text, binHead, body, Buffer.alloc(trailing)]);
}

/** A GLB with `edit(json)` applied to its JSON, the BIN chunk unchanged. */
export function editGlb(bytes, edit) {
  const { json, bin } = splitGlb(bytes);
  edit(json);
  return packGlb(json, bin);
}

/**
 * A GLB with `edit(json, view)` applied, where view(u8, fields) appends the
 * bytes u8 to the BIN chunk (on a multiple of 8) as a new view of buffer 0,
 * with `fields` added, and returns its index; buffer 0's byteLength follows.
 */
export function extendGlb(bytes, edit) {
  const { json, bin } = splitGlb(bytes);
  const parts = [bin];
  let at = bin.length;
  const view = (u8, fields = {}) => {
    const pad = (8 - (at % 8)) % 8;
    parts.push(Buffer.alloc(pad));
    at += pad;
    json.bufferViews.push({ buffer: 0, byteOffset: at, byteLength: u8.byteLength, ...fields });
    parts.push(Buffer.from(u8.buffer, u8.byteOffset, u8.byteLength));
    at += u8.byteLength;
    return json.bufferViews.length - 1;
  };
  edit(json, view);
  const body = Buffer.concat([...parts, Buffer.alloc((4 - (at % 4)) % 4)]);
  json.buffers[0].byteLength = body.length;
  return packGlb(json, body);
}

/** The bytes of `values` as the typed array T (e.g. Uint16Array). */
export const bytesOf = (T, values) => new Uint8Array(T.from(values).buffer);

/** A string column's bytes: { values (UTF-8), offsets (UINT32, count + 1) }. */
export function stringColumn(strings) {
  const values = Buffer.from(strings.join(""), "utf8");
  const offsets = [0];
  for (const s of strings) offsets.push(offsets.at(-1) + Buffer.byteLength(s, "utf8"));
  return { values: new Uint8Array(values), offsets: bytesOf(Uint32Array, offsets) };
}

/**
 * The same tile with every meshopt-compressed view decoded (by
 * meshoptimizer's decoder, as a viewer would) into a plain view of buffer 0,
 * buffer 1 and EXT_meshopt_compression gone: the uncompressed form of the
 * same data.
 */
export function plainOf(bytes) {
  const { json, bin } = splitGlb(bytes);
  const parts = [];
  let at = 0;
  const put = (u8) => {
    const pad = (8 - (at % 8)) % 8;
    if (pad) parts.push(Buffer.alloc(pad));
    at += pad;
    const offset = at;
    parts.push(Buffer.from(u8.buffer, u8.byteOffset, u8.byteLength));
    at += u8.byteLength;
    return offset;
  };
  const views = json.bufferViews.map((v) => {
    const mo = v.extensions?.EXT_meshopt_compression;
    let data;
    if (mo) {
      data = new Uint8Array(mo.count * mo.byteStride);
      MeshoptDecoder.decodeGltfBuffer(data, mo.count, mo.byteStride, bin.subarray(mo.byteOffset, mo.byteOffset + mo.byteLength), mo.mode, mo.filter ?? "NONE");
    } else {
      data = bin.subarray(v.byteOffset ?? 0, (v.byteOffset ?? 0) + v.byteLength);
    }
    const out = { buffer: 0, byteOffset: put(data), byteLength: data.byteLength };
    if (v.byteStride) out.byteStride = v.byteStride;
    if (v.target) out.target = v.target;
    return out;
  });
  const pad4 = (4 - (at % 4)) % 4;
  if (pad4) parts.push(Buffer.alloc(pad4));
  const body = Buffer.concat(parts);
  json.bufferViews = views;
  json.buffers = [{ byteLength: body.length }];
  json.extensionsUsed = json.extensionsUsed.filter((e) => e !== "EXT_meshopt_compression");
  json.extensionsRequired = json.extensionsRequired.filter((e) => e !== "EXT_meshopt_compression");
  return packGlb(json, body);
}

/**
 * A ground tile (L, x, y) keeping the contract, written by the build's glTF
 * writer: positions `q` (16-bit, x y z per vertex, stored with a pad to
 * stride 8), normals (int8 x y z per vertex, stride 4), `indices`;
 * quantized over the tile's rectangle grown by `n` tiles, heights from `lo`
 * in steps of `sy`; meshopt-compressed when `meshopt`.
 */
export function groundGlb({ L, x, y, q, normals, indices, n = 0, lo = 0, sy = 2 ** -16, meshopt = false }) {
  const count = q.length / 3;
  const { W, H } = tileSizeM(L, y);
  const w = new GltfWriter({ meshopt });
  const J = w.json;
  J.asset.generator = "made-up test tile";
  J.asset.extras = { tile: tileId(L, x, y) };
  J.nodes.push(
    { name: "placement", matrix: placementMatrix(L, x, y), children: [1] },
    { name: "ground", children: [2] },
    { name: "ground_0", mesh: 0, translation: [-n * W, lo, -n * H], scale: [((2 * n + 1) * W) / Q_MAX, sy, ((2 * n + 1) * H) / Q_MAX] },
  );
  J.scenes[0].nodes.push(0);
  const pos = new Uint16Array(count * 4);
  for (let v = 0; v < count; v += 1) for (let a = 0; a < 3; a += 1) pos[4 * v + a] = q[3 * v + a];
  const nrm = new Int8Array(count * 4);
  for (let v = 0; v < count; v += 1) for (let a = 0; a < 3; a += 1) nrm[4 * v + a] = normals[3 * v + a];
  const idx = Uint16Array.from(indices);
  const vp = w.view(new Uint8Array(pos.buffer), { stride: 8, target: 34962, mode: "ATTRIBUTES", count });
  const vn = w.view(new Uint8Array(nrm.buffer), { stride: 4, target: 34962, mode: "ATTRIBUTES", count });
  const vi = w.view(new Uint8Array(idx.buffer), { target: 34963, mode: "INDICES", count: idx.length });
  const lo3 = [0, 1, 2].map((a) => Math.min(...Array.from({ length: count }, (_, v) => q[3 * v + a])));
  const hi3 = [0, 1, 2].map((a) => Math.max(...Array.from({ length: count }, (_, v) => q[3 * v + a])));
  w.accessor({ bufferView: vp, componentType: 5123, count, type: "VEC3", min: lo3, max: hi3 });
  w.accessor({ bufferView: vn, componentType: 5120, normalized: true, count, type: "VEC3" });
  w.accessor({ bufferView: vi, componentType: 5123, count: idx.length, type: "SCALAR" });
  J.meshes.push({ primitives: [{ attributes: { POSITION: 0, NORMAL: 1 }, indices: 2, material: 0, mode: 4 }] });
  J.materials.push({ name: "terrain", pbrMetallicRoughness: { baseColorFactor: [1, 1, 1, 1], metallicFactor: 0, roughnessFactor: 0.92 } });
  J.extensionsUsed = meshopt ? ["EXT_meshopt_compression", "KHR_mesh_quantization"] : ["KHR_mesh_quantization"];
  J.extensionsRequired = [...J.extensionsUsed];
  return w.finish();
}
