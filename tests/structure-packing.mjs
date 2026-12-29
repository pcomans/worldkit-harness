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

test("small material groups share streams without changing indices, UVs, colours or images", () => {
  const writer = new GltfWriter({meshopt:false});
  const image = Buffer.from([0, 19, 43, 166, 193, 164, 255]);
  writer.json.images = [{bufferView:writer.view(image), mimeType:"image/png"}];
  function values(v,type) {
    const ar=type==="SCALAR"?Uint32Array.from(v):Float32Array.from(v);
    return writer.accessor({type, count: v.length/({VEC2:2,VEC3:3,SCALAR:1})[type],
      componentType:type==="SCALAR"?5125:5126, bufferView:writer.view(new Uint8Array(ar.buffer))});
  }
  const primitives=[];
  for(let p=0;p<16;p++){
    const pos=values([p,0,0,p+1,0,0,p,1,0],"VEC3");
    const color=values([1,0,0,0,1,0,0,0,1],"VEC3");
    const uv=values([0,0,2,0,0,2],"VEC2");
    primitives.push({attributes:{POSITION:pos,COLOR_0:color,TEXCOORD_0:uv},indices:values([1,2,0],"SCALAR")});
  }
  writer.json.meshes.push({primitives});
  const file=pack(writer.finish());
  const n=file.readUInt32LE(12),doc=JSON.parse(file.subarray(20,20+n)),bin=file.subarray(28+n);
  const picture=doc.bufferViews[doc.images[0].bufferView];
  assert.deepEqual(bin.subarray(picture.byteOffset,picture.byteOffset+picture.byteLength),image);
  assert.ok(doc.bufferViews.length<=5,`${doc.bufferViews.length} views for four attribute and index streams plus one image`);
  // Equal data should be a single accessor, including its decoded storage.
  // Each part can still address its own position and material independently.
  assert.equal(doc.accessors.length, 16 + 3);
  const { primitives: parts } = doc.meshes[0];
  assert.equal(new Set(parts.map(p => p.indices)).size, 1);
  assert.equal(new Set(parts.map(p => p.attributes.COLOR_0)).size, 1);
  assert.equal(new Set(parts.map(p => p.attributes.TEXCOORD_0)).size, 1);
  assert.equal(new Set(parts.map(p => p.attributes.POSITION)).size, 16);
  assert.equal(doc.bufferViews.reduce((n, v) => n + (v.extensions ? v.byteLength : 0), 0),
    16 * 3 * 12 + 3 * (12 + 8 + 2));
  const arrays=doc.bufferViews.map(v=>{
    if (!v.extensions) return null;
    const p=v.extensions.EXT_meshopt_compression;
    const decoded=new Uint8Array(v.byteLength);
    MeshoptDecoder.decodeGltfBuffer(decoded,p.count,p.byteStride,bin.subarray(p.byteOffset,p.byteOffset+p.byteLength),p.mode);
    return decoded.buffer;
  });
  const read=k=>{
    const {type,count,bufferView,byteOffset=0}=doc.accessors[k];
    const ArrayType=type==="SCALAR"?Uint16Array:Float32Array;
    assert.equal(byteOffset%ArrayType.BYTES_PER_ELEMENT,0);
    return [...new ArrayType(arrays[bufferView],byteOffset,count*({VEC2:2,VEC3:3,SCALAR:1})[type])];
  };
  for (const [i,p] of doc.meshes[0].primitives.entries()){
    assert.deepEqual(read(p.indices),[0,1,2]);
    assert.deepEqual(read(p.attributes.POSITION),[i+1,0,0,i,1,0,i,0,0]);
    assert.deepEqual(read(p.attributes.TEXCOORD_0),[2,0,0,2,0,0]);
    assert.deepEqual(read(p.attributes.COLOR_0),[0,1,0,0,0,1,1,0,0]);
  }
});

test("sharing keeps attribute roles, metadata and primitive slots distinct", () => {
  const writer = new GltfWriter({ meshopt: false });
  const values = Float32Array.of(0,0,1, 0,1,0, 1,0,0);
  const attribute = (name) => writer.accessor({
    type: "VEC3", componentType: 5126, count: 3, name,
    bufferView: writer.view(new Uint8Array(values.buffer)),
  });
  const primitives = ["plain", "annotated", "plain"].map((name, i) => ({
    material: writer.json.materials.push({ name: "ink" + i }) - 1,
    attributes: { POSITION: attribute(name), NORMAL: attribute("plain") },
    indices: writer.accessor({
      type: "SCALAR", componentType: 5125, count: 3,
      bufferView: writer.view(new Uint8Array(Uint32Array.of(0, 1, 2).buffer)),
    }),
  }));
  writer.json.meshes.push({ primitives });
  const file = pack(writer.finish());
  const doc = JSON.parse(file.subarray(20, 20 + file.readUInt32LE(12)));
  const [a, b, c] = doc.meshes[0].primitives;
  assert.deepEqual([a.material, b.material, c.material], [0, 1, 2]);
  assert.equal(a.attributes.POSITION, c.attributes.POSITION);
  assert.notEqual(a.attributes.POSITION, a.attributes.NORMAL);
  assert.notEqual(a.attributes.POSITION, b.attributes.POSITION);
  assert.equal(doc.accessors[b.attributes.POSITION].name, "annotated");
  assert.equal(doc.accessors.length, 4);
});
