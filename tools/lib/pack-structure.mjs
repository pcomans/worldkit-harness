// Input is the Blender writer's flat GLB, with a separate view per accessor.
// Put each vertex beside those used with it, retaining the exact draw order,
// including the order of corners. Only the vertex numbers change.
import { readFileSync } from "node:fs";
import { MeshoptEncoder } from "meshoptimizer";
import { GltfWriter } from "../../pipeline/lib/glb-writer.mjs";

await MeshoptEncoder.ready;

export function pack(file) {
  const n = file.readUInt32LE(12);
  const doc = JSON.parse(file.subarray(20, 20 + n));
  const bin = file.subarray(28 + n);
  const writer = new GltfWriter({ meshopt: true });
  if (doc.extensionsUsed || doc.extensionsRequired || doc.meshes.length !== 1)
    throw Error("expected a plain single-mesh Blender export");
  const extensions = ["EXT_meshopt_compression"];
  writer.json = { ...doc, materials: doc.materials ?? [], bufferViews: [], extensionsRequired: extensions, extensionsUsed: extensions };
  for (const { byteOffset = 0, byteLength } of doc.bufferViews) {
    if (byteOffset + byteLength > bin.length) throw Error("structure view leaves the file");
    writer.view(bin.subarray(byteOffset, byteOffset + byteLength));
  }
  for (const part of doc.meshes[0].primitives) {
    const count = doc.accessors[part.attributes.POSITION].count;
    const indices = doc.accessors[part.indices];
    const view = writer.views[indices.bufferView];
    if (indices.componentType !== 5125 || indices.count * 4 !== view.bytes.length || indices.count % 3)
      throw Error("expected u32 triangle indices");
    const original = new Uint32Array(view.bytes.buffer, view.bytes.byteOffset, indices.count);
    const remap = new Uint32Array(count).fill(0xffffffff);
    // glTF reserves the largest index for primitive restart.
    const Index = count <= 65535 ? Uint16Array : Uint32Array;
    let next = 0;
    const ordered = Index.from(original, i => {
      if (i >= count) throw Error("index outside structure primitive");
      if (remap[i] === 0xffffffff) remap[i] = next++;
      return remap[i];
    });
    if (next !== count) throw Error("unreferenced structure vertices");
    indices.componentType = count <= 65535 ? 5123 : 5125;
    Object.assign(view, { bytes: new Uint8Array(ordered.buffer), mode: "INDICES", count: indices.count });
    for (const id of Object.values(part.attributes)) {
      const a = doc.accessors[id];
      const v = writer.views[a.bufferView];
      const stride = { VEC2: 8, VEC3: 12 }[a.type];
      if (a.count !== count || a.componentType !== 5126 || count * stride !== v.bytes.length || v.mode)
        throw Error("expected a separate float array per structure attribute");
      const bytes = new Uint8Array(v.bytes.length);
      for (let i = 0; i < count; i++)
        for (let j = 0; j < stride; j++) bytes[remap[i] * stride + j] = v.bytes[i * stride + j];
      Object.assign(v, { bytes, stride, mode: "ATTRIBUTES", count });
    }
  }
  return writer.finish();
}

if (import.meta.main) process.stdout.write(pack(readFileSync(0)));
