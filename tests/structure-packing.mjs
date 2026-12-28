// The Blender writer groups one indexed mesh by material. Vertex order may change.
// Check each corner in draw order, including seams and the u16 restart boundary.
import { test } from "node:test";
import assert from "node:assert/strict";
import { MeshoptDecoder } from "meshoptimizer";
import { GltfWriter } from "../pipeline/lib/glb-writer.mjs";
import { pack } from "../tools/lib/pack-structure.mjs";

await MeshoptDecoder.ready;

for (const count of [6, 65535, 65536]) test(`lossless structure with ${count} vertices`, () => {
  const w = new GltfWriter({ meshopt: false });
  const accessor = (typed, type) => w.accessor({
    type, count: type === "SCALAR" ? typed.length : count,
    componentType: type === "SCALAR" ? 5125 : 5126,
    bufferView: w.view(new Uint8Array(typed.buffer)),
  });
  const points = Float32Array.from({length: count * 3}, (_, i) => (i - 1) / 3);
  const order = Uint32Array.from({length: Math.ceil(count / 3) * 3}, (_, i) => (count - 1 - i % count));
  w.json.meshes.push({primitives: [{attributes: {POSITION: accessor(points, "VEC3")}, indices: accessor(order, "SCALAR")}]});
  const file = pack(w.finish());
  const n = file.readUInt32LE(12);
  const doc = JSON.parse(file.subarray(20, 20+n));
  const bin = file.subarray(28+n);
  assert.deepEqual(doc.extensionsRequired, ["EXT_meshopt_compression"]);
  const [vertices, indices] = doc.accessors.map(a => {
    const view = doc.bufferViews[a.bufferView];
    const p = view.extensions.EXT_meshopt_compression;
    const bytes = new Uint8Array(view.byteLength);
    MeshoptDecoder.decodeGltfBuffer(bytes, p.count, p.byteStride, bin.subarray(p.byteOffset, p.byteOffset+p.byteLength), p.mode);
    return new ({5123: Uint16Array, 5125: Uint32Array, 5126: Float32Array}[a.componentType])(bytes.buffer);
  });
  assert.equal(indices.BYTES_PER_ELEMENT, count <= 65535 ? 2 : 4);
  assert.equal(indices.length, order.length);
  for (let i = 0; i < order.length; i++) {
    for (let j = 0; j < 3; j++) assert.equal(vertices[indices[i]*3+j], points[order[i]*3+j]);
  }
});
