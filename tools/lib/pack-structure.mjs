// Input is the Blender writer's flat GLB, with a separate view per accessor.
// Put each vertex beside those used with it, retaining the exact draw order,
// including the order of corners. Only the vertex numbers change.
import { hash } from "node:crypto";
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
  writer.json = { ...doc, materials: doc.materials ?? [], bufferViews: [], accessors: [], extensionsRequired: extensions, extensionsUsed: extensions };
  const source = doc.bufferViews.map(({ byteOffset = 0, byteLength }) => {
    if (byteOffset + byteLength > bin.length) throw Error("structure view leaves the file");
    return bin.subarray(byteOffset, byteOffset + byteLength);
  });
  // Materials stay independently selectable. Pack compatible accessors into
  // a shared buffer view so thousands of small fittings and letters don't
  // each need a meshopt header, a JSON view and a decoder allocation.
  const streams = new Map();
  const unused = new Set(doc.accessors);
  const add = (a, semantic, bytes, stride) => {
    const key = semantic + "/" + a.componentType + "/" + a.type;
    if (!streams.has(key)) streams.set(key, {
      mode: stride ? "ATTRIBUTES" : "INDICES", stride, chunks: [], accessors: [], length: 0, count: 0, seen: new Map(),
    });
    const stream = streams.get(key);
    // Repeated flat normals, UVs and triangle runs are common after the
    // remap. Compare bytes in the same semantic and preserve all metadata.
    // Only the input view is different for otherwise identical accessors.
    const { bufferView, ...format } = a;
    const fingerprint = JSON.stringify(format) + hash("sha256", bytes, "base64");
    const previous = stream.seen.get(fingerprint);
    if (previous && previous.data.equals(bytes)) return previous.id;

    const id = writer.accessor(a);
    stream.seen.set(fingerprint, { id, data: Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength) });
    stream.accessors.push(a);
    if (stream.length) a.byteOffset = stream.length;
    stream.chunks.push(bytes);
    stream.length += bytes.byteLength;
    stream.count += a.count;
    return id;
  };
  const input = (a) => {
    if (!unused.delete(a) || a.byteOffset || !Number.isInteger(a.bufferView))
      throw Error("expected a separate view per Blender accessor");
    return source[a.bufferView];
  };
  for (const part of doc.meshes[0].primitives) {
    const count = doc.accessors[part.attributes.POSITION].count;
    const indices = doc.accessors[part.indices];
    const raw = input(indices);
    if (indices.componentType !== 5125 || indices.count * 4 !== raw.length || indices.count % 3)
      throw Error("expected u32 triangle indices");
    const original = new Uint32Array(raw.buffer, raw.byteOffset, indices.count);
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
    for (const [semantic, id] of Object.entries(part.attributes)) {
      const a = doc.accessors[id];
      const inputBytes = input(a);
      const stride = { VEC2: 8, VEC3: 12 }[a.type];
      if (a.count !== count || a.componentType !== 5126 || count * stride !== inputBytes.length)
        throw Error("expected a separate float array per structure attribute");
      const bytes = new Uint8Array(inputBytes.length);
      for (let i = 0; i < count; i++)
        for (let j = 0; j < stride; j++) bytes[remap[i] * stride + j] = inputBytes[i * stride + j];
      part.attributes[semantic] = add(a, semantic, bytes, stride);
    }
    part.indices = add(indices, "indices", new Uint8Array(ordered.buffer));
  }
  for (const stream of streams.values()) {
    const { chunks, length, mode, count, stride } = stream;
    const id = writer.view(Buffer.concat(chunks, length), { mode, count, stride });
    for (const a of stream.accessors) a.bufferView = id;
  }
  if (unused.size) throw Error("unused Blender accessor");
  for (const image of doc.images ?? []) image.bufferView = writer.view(source[image.bufferView]);
  return writer.finish();
}

if (import.meta.main) process.stdout.write(pack(readFileSync(0)));
