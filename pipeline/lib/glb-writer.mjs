// A small glTF 2.0 binary (GLB) writer: buffer views, accessors and the JSON
// the caller fills in, laid out in one BIN chunk. With `meshopt`, every view
// given a meshopt mode is compressed with EXT_meshopt_compression (the
// extension's v0 codecs, as meshoptimizer's encodeGltfBuffer writes them with
// version 0) into the BIN chunk, and its uncompressed bytes are described in a
// second, fallback buffer that holds no data; views without a mode (the
// property tables, the water mask's image) are stored as they are. With
// `meshopt` the fallback buffer is always written, at least 4 bytes, even
// when no view is compressed (a tile with no mesh: docs/TILES3D_FORMAT.md, A
// tile with no mesh; a 0-byte buffer is a glTF validator error). Every view
// starts on a multiple of 8 bytes (EXT_structural_metadata asks 8 for its
// tables).

import { MeshoptEncoder } from "meshoptimizer";

const align = (n, a = 8) => Math.ceil(n / a) * a;

export class GltfWriter {
  constructor({ meshopt }) {
    this.meshopt = meshopt;
    this.views = [];
    this.json = { asset: { version: "2.0" }, scene: 0, scenes: [{ nodes: [] }], nodes: [], meshes: [], materials: [], accessors: [], bufferViews: [], buffers: [] };
  }

  /**
   * A buffer view of `bytes` (Uint8Array, the bytes a reader gets after any
   * decompression and before any filter is undone: for the OCTAHEDRAL filter
   * the filtered bytes). opts: stride (vertex attributes), target, and, for a
   * view to compress, mode ("ATTRIBUTES", "TRIANGLES", "INDICES"), count
   * (elements), filter ("OCTAHEDRAL" or none), and encoded, where it is
   * compressed already (of `bytes` only the length counts then).
   */
  view(bytes, opts = {}) {
    this.views.push({ bytes, ...opts });
    return this.views.length - 1;
  }

  accessor(a) {
    this.json.accessors.push(a);
    return this.json.accessors.length - 1;
  }

  /** The GLB's bytes. */
  finish() {
    const chunks = [];
    let bin = 0;
    let fallback = 0;
    const put = (bytes) => {
      const at = align(bin);
      if (at > bin) chunks.push(new Uint8Array(at - bin));
      chunks.push(bytes);
      bin = at + bytes.length;
      return at;
    };
    const compressing = this.meshopt && this.views.some((v) => v.mode);
    for (const v of this.views) {
      const view = {};
      if (compressing && v.mode) {
        const size = v.mode === "ATTRIBUTES" ? v.stride : v.bytes.length / v.count;
        const encoded = v.encoded ?? MeshoptEncoder.encodeGltfBuffer(v.bytes, v.count, size, v.mode, 0);
        const at = put(encoded);
        const fat = align(fallback);
        fallback = fat + v.bytes.length;
        Object.assign(view, { buffer: 1, byteOffset: fat, byteLength: v.bytes.length });
        view.extensions = { EXT_meshopt_compression: { buffer: 0, byteOffset: at, byteLength: encoded.length, byteStride: size, count: v.count, mode: v.mode, ...(v.filter ? { filter: v.filter } : {}) } };
      } else {
        Object.assign(view, { buffer: 0, byteOffset: put(v.bytes), byteLength: v.bytes.length });
      }
      if (v.stride) view.byteStride = v.stride;
      if (v.target) view.target = v.target;
      // Key order: buffer, byteOffset, byteLength, byteStride, target, extensions.
      const { extensions, ...rest } = view;
      this.json.bufferViews.push(extensions ? { ...rest, extensions } : rest);
    }
    const binLength = align(bin, 4);
    if (binLength > bin) chunks.push(new Uint8Array(binLength - bin));
    this.json.buffers = [{ byteLength: binLength }];
    if (this.meshopt) this.json.buffers.push({ byteLength: Math.max(4, align(fallback, 4)), extensions: { EXT_meshopt_compression: { fallback: true } } });
    for (const key of ["materials", "meshes", "accessors", "bufferViews"]) if (this.json[key].length === 0) delete this.json[key];
    let text = Buffer.from(JSON.stringify(this.json), "utf8");
    text = Buffer.concat([text, Buffer.alloc(align(text.length, 4) - text.length, 0x20)]);
    const head = Buffer.alloc(20);
    head.write("glTF", 0, "ascii");
    head.writeUInt32LE(2, 4);
    head.writeUInt32LE(12 + 8 + text.length + 8 + binLength, 8);
    head.writeUInt32LE(text.length, 12);
    head.writeUInt32LE(0x4e4f534a, 16);
    const binHead = Buffer.alloc(8);
    binHead.writeUInt32LE(binLength, 0);
    binHead.writeUInt32LE(0x004e4942, 4);
    return Buffer.concat([head, text, binHead, ...chunks.map((c) => Buffer.from(c.buffer, c.byteOffset, c.byteLength))]);
  }
}
