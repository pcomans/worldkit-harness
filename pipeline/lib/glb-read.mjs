// The build's own reader of the tile format (docs/TILES3D_FORMAT.md),
// written from the contract: what a loader must do, in JavaScript, for the
// build's checks and tests. It decodes the meshopt views, reads the
// accessors, checks the node tree and the tile's address, decodes the
// 16-bit positions onto the tile's frame (metres from its north-west
// corner: x east, y up, z south), reads the feature table, the water mask
// (its PNG decoded here: inflate and the five row filters) and the collision
// (node extras, cross-checked against KHR_physics_rigid_bodies), and reads
// subtree files. Anything outside the contract is refused, naming it.

import { checkLights } from "./architectural-lights.mjs";
import { isDeepStrictEqual } from "node:util";
import { crc32, inflateSync } from "node:zlib";

import { MeshoptDecoder } from "meshoptimizer";

import { T_LEVELS, tileId, tileSizeM } from "./quad-grid.mjs";

await MeshoptDecoder.ready;

const COMPONENT = { 5120: Int8Array, 5121: Uint8Array, 5122: Int16Array, 5123: Uint16Array, 5125: Uint32Array, 5126: Float32Array };
const COUNT = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 };
const Q_MAX = 65535;
// Shared with the writer. Only pieces can use the two glass materials.
export function isFenceSheet(name) { return ["fence_chain_link", "fence_screened", "fence_barbed", "fence_banner"].includes(name); }

export const isGlass = (name) => name === "glass" || name === "glass_clear";
export const isVertexColoured = (name) => name === "piece" || isGlass(name);
const COLOURED_KINDS = new Set(["pieces", "decks", "buildings"]);

// The water mask (docs/TILES3D_FORMAT.md, The water mask): its class in the
// schema, its property texture, texture and sampler, exactly; the tile
// writer writes these.
export const MASK_SIZE = 256;
export const WATER_MASK_CLASS = Object.freeze({ properties: { water: { type: "SCALAR", componentType: "UINT8", normalized: true, semantic: "WATERMASK" } } });
export const WATER_MASK_TEXTURE = Object.freeze({ class: "water_mask", properties: { water: { index: 0, texCoord: 0, channels: [0] } } });
export const WATER_MASK_SAMPLER = Object.freeze({ magFilter: 9728, minFilter: 9728, wrapS: 33071, wrapT: 33071 });
const PNG_SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10];

/**
 * A water mask's PNG decoded: 256 × 256 values, rows north to south.
 * Refused, naming what: not a whole PNG (signature, a chunk past the end,
 * a bad CRC, chunks other than IHDR, IDAT and IEND in that order, no IEND),
 * a header other than 256 × 256 8-bit grey without interlace, data that
 * does not inflate to 256 filtered rows, a row filter other than 0 to 4,
 * a value other than 0 and 255, no 255.
 */
function decodeMask(png, where) {
  const bad = (why) => new Error(`${where}: water mask: ${why}`);
  const buf = Buffer.from(png.buffer, png.byteOffset, png.byteLength);
  if (buf.length < 8 || PNG_SIGNATURE.some((b, i) => buf[i] !== b)) throw bad("not a PNG (its first 8 bytes are not the PNG signature)");
  let header = null;
  const idat = [];
  let ended = false;
  for (let at = 8; at < buf.length; ) {
    const len = at + 8 <= buf.length ? buf.readUInt32BE(at) : Infinity;
    if (at + 12 + len > buf.length) throw bad(`the PNG's chunk at byte ${at} runs past its ${buf.length} bytes`);
    const type = buf.toString("latin1", at + 4, at + 8);
    if (crc32(buf.subarray(at + 4, at + 8 + len)) !== buf.readUInt32BE(at + 8 + len)) throw bad(`the PNG's ${type} chunk: bad CRC`);
    const data = buf.subarray(at + 8, at + 8 + len);
    if (type === "IHDR" && at === 8 && len === 13) header = data;
    else if (type === "IDAT" && header && !ended) idat.push(data);
    else if (type === "IEND" && idat.length && !ended && len === 0) ended = true;
    else throw bad(`the PNG's ${type} chunk: not IHDR, IDAT or IEND, in that order`);
    at += 12 + len;
  }
  if (!ended) throw bad("the PNG does not end with IEND");
  const [w, h] = [header.readUInt32BE(0), header.readUInt32BE(4)];
  const [depth, colour, compression, filterMethod, interlace] = header.subarray(8);
  if (w !== MASK_SIZE || h !== MASK_SIZE || depth !== 8 || colour !== 0 || compression !== 0 || filterMethod !== 0 || interlace !== 0) throw bad(`the PNG is ${w} × ${h}, bit depth ${depth}, colour type ${colour}, compression ${compression}, filter method ${filterMethod}, interlace ${interlace}: not 256 × 256, 8-bit grey (colour type 0), compression 0, filter method 0, no interlace`);
  let raw;
  try {
    raw = inflateSync(Buffer.concat(idat));
  } catch (e) {
    throw bad(`the PNG's data does not inflate (${e.message})`);
  }
  const N = MASK_SIZE;
  if (raw.length !== N * (N + 1)) throw bad(`the PNG's data inflates to ${raw.length} bytes, not 256 rows of 1 + 256`);
  const out = new Uint8Array(N * N);
  for (let r = 0; r < N; r += 1) {
    const f = raw[r * (N + 1)];
    if (f > 4) throw bad(`row ${r} has filter type ${f}, not 0 to 4`);
    for (let c = 0; c < N; c += 1) {
      const a = c ? out[r * N + c - 1] : 0;
      const b = r ? out[(r - 1) * N + c] : 0;
      const d = r && c ? out[(r - 1) * N + c - 1] : 0;
      const p = a + b - d;
      const paeth = Math.abs(p - a) <= Math.abs(p - b) && Math.abs(p - a) <= Math.abs(p - d) ? a : Math.abs(p - b) <= Math.abs(p - d) ? b : d;
      out[r * N + c] = (raw[r * (N + 1) + 1 + c] + [0, a, b, (a + b) >> 1, paeth][f]) & 255;
    }
  }
  checkMaskValues(out, bad);
  return out;
}

/** A mask's values: 0 and 255 only, at least one 255; `bad(why)` the refusal. */
export function checkMaskValues(mask, bad) {
  const v = mask.findIndex((m) => m !== 0 && m !== 255);
  if (v >= 0) throw bad(`value ${mask[v]} at column ${v % MASK_SIZE}, row ${Math.floor(v / MASK_SIZE)}, not 0 or 255`);
  if (!mask.includes(255)) throw bad("no water texel (255): a tile without water carries no mask");
}

export function parseGlb(bytes) {
  const buf = Buffer.from(bytes.buffer ?? bytes, bytes.byteOffset ?? 0, bytes.byteLength ?? bytes.length);
  if (buf.length < 20 || buf.toString("ascii", 0, 4) !== "glTF" || buf.readUInt32LE(4) !== 2) throw new Error(`not a glTF 2 binary (${buf.length} bytes)`);
  if (buf.readUInt32LE(8) !== buf.length) throw new Error("GLB length does not match");
  const jsonLength = buf.readUInt32LE(12);
  if (buf.readUInt32LE(16) !== 0x4e4f534a) throw new Error("first chunk is not JSON");
  const json = JSON.parse(buf.toString("utf8", 20, 20 + jsonLength));
  const at = 20 + jsonLength;
  const binLength = buf.readUInt32LE(at);
  if (buf.readUInt32LE(at + 4) !== 0x004e4942) throw new Error("second chunk is not BIN");
  const bin = new Uint8Array(buf.buffer, buf.byteOffset + at + 8, binLength);
  return { json, bin };
}

/**
 * A tile's GLB read as tile (L, x, y) of the grid: refused unless it names
 * itself that tile. Returns { json, features, water_mask (its 256 × 256
 * values, rows north to south, or null: no water), meshes(), collision(),
 * accessor }.
 */
export function readTile(bytes, { L, x, y }) {
  const { json, bin } = parseGlb(bytes);
  const id = tileId(L, x, y);
  const where = `tile ${id}`;
  if (json.asset?.extras?.tile !== id) throw new Error(`${where}: the tile names itself ${JSON.stringify(json.asset?.extras?.tile)}, the address asked for is ${id}`);
  if ("lights" in json.asset.extras) {
    if (L !== T_LEVELS[0]) throw Error(where + ": lights require T0");
    checkLights(json.asset.extras.lights, where + ": lights");
  }
  const viewCache = new Map();
  const viewBytes = (i) => {
    if (viewCache.has(i)) return viewCache.get(i);
    const v = json.bufferViews[i];
    let out;
    const mo = v.extensions?.EXT_meshopt_compression;
    if (mo) {
      if (mo.buffer !== 0) throw new Error(`${where}: meshopt data outside the BIN chunk`);
      out = new Uint8Array(mo.count * mo.byteStride);
      MeshoptDecoder.decodeGltfBuffer(out, mo.count, mo.byteStride, bin.subarray(mo.byteOffset, mo.byteOffset + mo.byteLength), mo.mode, mo.filter ?? "NONE");
    } else {
      if (v.buffer !== 0) throw new Error(`${where}: an uncompressed view outside the BIN chunk`);
      out = bin.subarray(v.byteOffset ?? 0, (v.byteOffset ?? 0) + v.byteLength);
    }
    viewCache.set(i, out);
    return out;
  };
  /** An accessor's values, de-strided, as their component type (normalized values left as integers). */
  const accessor = (i) => {
    const a = json.accessors[i];
    const T = COMPONENT[a.componentType];
    const n = COUNT[a.type];
    const v = json.bufferViews[a.bufferView];
    const raw = viewBytes(a.bufferView);
    const stride = v.byteStride ?? n * T.BYTES_PER_ELEMENT;
    const out = new T(a.count * n);
    const dv = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
    const get = { 5120: "getInt8", 5121: "getUint8", 5122: "getInt16", 5123: "getUint16", 5125: "getUint32", 5126: "getFloat32" }[a.componentType];
    for (let e = 0; e < a.count; e += 1) for (let c = 0; c < n; c += 1) out[e * n + c] = dv[get]((a.byteOffset ?? 0) + e * stride + c * T.BYTES_PER_ELEMENT, true);
    return out;
  };

  // The node tree: node 0 the placement, its children the kind nodes, each
  // with exactly one mesh node <kind>_0 carrying the quantization.
  const scene = json.scenes?.[json.scene ?? 0];
  if (!scene || scene.nodes.length !== 1 || scene.nodes[0] !== 0) throw new Error(`${where}: the scene is not node 0 alone`);
  const placement = json.nodes[0];
  if (placement.name !== "placement" || !Array.isArray(placement.matrix) || placement.matrix.length !== 16 || !placement.matrix.every(Number.isFinite)) throw new Error(`${where}: node 0 is not the placement with 16 finite numbers`);
  const { W, H } = tileSizeM(L, y);
  const quantization = (node, kind) => {
    const { translation: t, scale: s } = node;
    if (!Array.isArray(t) || !Array.isArray(s) || t.length !== 3 || s.length !== 3 || ![...t, ...s].every(Number.isFinite)) throw new Error(`${where}: ${node.name} has no translation and scale`);
    const odd = (s[0] * Q_MAX) / W;
    const n = (Math.round(odd) - 1) / 2;
    if (Math.abs(odd - Math.round(odd)) > 1e-9 * Math.max(1, odd) || !Number.isInteger(n) || n < 0) throw new Error(`${where}: ${node.name}'s scale ${s[0]} is not a whole odd number of tile widths over 65535 (${odd})`);
    const want = [-n * W, (2 * n + 1) * (H / Q_MAX), -n * H];
    const got = [t[0], s[2], t[2]];
    for (let a = 0; a < 3; a += 1) if (Math.abs(got[a] - want[a]) > 1e-9 * Math.max(1, Math.abs(want[a]))) throw new Error(`${where}: ${node.name}'s quantization disagrees with n = ${n} (${got} against ${want})`);
    if ((kind === "ground" || kind === "water") && n !== 0) throw new Error(`${where}: ${kind} quantized over a grown rectangle (n = ${n})`);
    if (!(s[1] > 0)) throw new Error(`${where}: ${node.name}'s height scale ${s[1]} is not positive`);
    return { n, t, s };
  };
  const meshNodes = [];
  const parent = new Map();
  for (const [i, node] of json.nodes.entries()) for (const c of node.children ?? []) parent.set(c, i);
  for (const k of placement.children ?? []) {
    const kind = json.nodes[k];
    if (kind.extras?.collision?.unseen) continue; // checked in collision()
    const extra = Object.keys(kind).filter((key) => key !== "name" && key !== "children");
    if (extra.length) throw new Error(`${where}: kind node ${kind.name} has ${extra.join(", ")}`);
    if (kind.children?.length !== 1) throw new Error(`${where}: kind node ${kind.name} has ${kind.children?.length ?? 0} mesh nodes, not one`);
    const m = json.nodes[kind.children[0]];
    if (m.name !== `${kind.name}_0` || m.mesh === undefined || m.matrix || m.rotation) throw new Error(`${where}: ${kind.name}'s mesh node is not ${kind.name}_0 with a mesh and no matrix or rotation`);
    meshNodes.push({ index: kind.children[0], kind: kind.name, node: m, ...quantization(m, kind.name) });
  }
  const decode = (q, { n, t, s }) => {
    // Horizontally from the address: exact fractions of the tile's sides.
    const out = new Float64Array(q.length);
    for (let i = 0; i < q.length; i += 3) {
      out[i] = (((2 * n + 1) * q[i]) / Q_MAX - n) * W;
      out[i + 1] = t[1] + s[1] * q[i + 1];
      out[i + 2] = (((2 * n + 1) * q[i + 2]) / Q_MAX - n) * H;
    }
    return out;
  };
  const positionsOf = (accessorIndex, mesh) => {
    const a = json.accessors[accessorIndex];
    if (a.componentType !== 5123 || a.normalized || a.type !== "VEC3") throw new Error(`${where}: POSITION is not VEC3 UNSIGNED_SHORT, not normalized`);
    const q = accessor(accessorIndex);
    return { q, p: decode(q, mesh) };
  };

  // Textures: the water mask's alone, never feature ids or another property
  // texture (docs/TILES3D_FORMAT.md, The water mask; Refused input).
  for (const [m, mesh] of (json.meshes ?? []).entries()) {
    for (const [p, prim] of mesh.primitives.entries()) {
      const k = (prim.extensions?.EXT_mesh_features?.featureIds ?? []).findIndex((f) => f.texture !== undefined);
      if (k >= 0) throw new Error(`${where}: mesh ${m} primitive ${p}: feature ids in a texture (feature id set ${k}): the format's feature ids are the vertex attribute _FEATURE_ID_0`);
    }
  }
  const metadata = json.extensions?.EXT_structural_metadata;
  const textures = metadata?.propertyTextures;
  if (textures !== undefined && (!Array.isArray(textures) || textures.length !== 1)) throw new Error(`${where}: property textures: ${Array.isArray(textures) ? textures.length : JSON.stringify(textures)}, not the water mask alone`);
  if (textures) {
    const t = textures[0];
    const got = { class: t.class, index: t.properties?.water?.index, texCoord: t.properties?.water?.texCoord, channels: t.properties?.water?.channels };
    const want = { class: WATER_MASK_TEXTURE.class, ...WATER_MASK_TEXTURE.properties.water };
    const differs = Object.keys(want).filter((key) => !isDeepStrictEqual(got[key], want[key])).map((key) => `${key} ${JSON.stringify(got[key])}, not ${JSON.stringify(want[key])}`);
    if (differs.length || !isDeepStrictEqual(t, WATER_MASK_TEXTURE)) throw new Error(`${where}: property texture 0: not the water mask (${differs.join("; ") || JSON.stringify(t)})`);
    if (!isDeepStrictEqual(metadata.schema?.classes?.water_mask, WATER_MASK_CLASS)) throw new Error(`${where}: schema class water_mask: not the water mask's (${JSON.stringify(metadata.schema?.classes?.water_mask)})`);
  }
  const images = { textures: json.textures, samplers: json.samplers, images: json.images?.map(({ bufferView, ...rest }) => rest) };
  const imagesWant = textures ? { textures: [{ sampler: 0, source: 0 }], samplers: [WATER_MASK_SAMPLER], images: [{ mimeType: "image/png" }] } : { textures: undefined, samplers: undefined, images: undefined };
  if (!isDeepStrictEqual(images, imagesWant)) throw new Error(`${where}: textures, samplers and images: not the water mask's alone (${JSON.stringify({ textures: json.textures, samplers: json.samplers, images: json.images })})`);
  let water_mask = null;
  if (textures) {
    const k = json.images[0].bufferView;
    const v = json.bufferViews?.[k];
    if (!Number.isInteger(k) || !v || v.buffer !== 0 || v.extensions || v.byteStride !== undefined || (v.byteOffset ?? 0) % 8) throw new Error(`${where}: water mask: the image's view ${k} at byte ${v?.byteOffset ?? 0}: not on a multiple of 8 bytes, uncompressed, in buffer 0`);
    water_mask = decodeMask(viewBytes(k), where);
  }

  // The property table: key and material per feature id.
  const table = json.extensions?.EXT_structural_metadata?.propertyTables?.[0];
  const strings = (prop) => {
    const values = viewBytes(prop.values);
    const offs = viewBytes(prop.stringOffsets);
    const o = new Uint32Array(offs.buffer.slice(offs.byteOffset, offs.byteOffset + offs.byteLength));
    const dec = new TextDecoder();
    return Array.from({ length: table.count }, (_, i) => dec.decode(values.subarray(o[i], o[i + 1])));
  };
  const keys = table ? strings(table.properties.key) : [];
  const featureMaterials = table ? strings(table.properties.material) : [];
  const features = keys.map((key, i) => ({ key, material: featureMaterials[i] }));
  const materialOf = (i) => {
    const m = json.materials[i];
    return { name: m.name, roughness: m.pbrMetallicRoughness.roughnessFactor, metallic: m.pbrMetallicRoughness.metallicFactor };
  };

  /**
   * Per mesh node: { kind, n, translation, scale, points: [{ q, tile,
   * stored_normal }] (unique vertices), triangles: [[a, b, c] tile-frame
   * points], primitives: [{ material, q, p, indices, feature_ids (per vertex,
   * or null), colors (COLOR_0 as stored: linear rgba unsigned shorts per
   * vertex, or null) }] }. COLOR_0 is on a primitive exactly when its
   * material is piece, glass or glass_clear (docs/TILES3D_FORMAT.md, Materials).
   */
  const meshes = () =>
    meshNodes.map((m) => {
      const points = [];
      const triangles = [];
      const primitives = [];
      for (const prim of json.meshes[m.node.mesh].primitives) {
        if ((prim.mode ?? 4) !== 4) throw new Error(`${where}: a drawn primitive that is not triangles`);
        const { q, p } = positionsOf(prim.attributes.POSITION, m);
        const N = accessor(prim.attributes.NORMAL);
        const I = accessor(prim.indices);
        for (let v = 0; v < q.length / 3; v += 1) points.push({ q: [q[3 * v], q[3 * v + 1], q[3 * v + 2]], tile: [p[3 * v], p[3 * v + 1], p[3 * v + 2]], stored_normal: [N[3 * v] / 127, N[3 * v + 1] / 127, N[3 * v + 2] / 127] });
        for (let t = 0; t < I.length; t += 3) triangles.push([0, 1, 2].map((k) => [p[3 * I[t + k]], p[3 * I[t + k] + 1], p[3 * I[t + k] + 2]]));
        const F = prim.attributes._FEATURE_ID_0 === undefined ? null : accessor(prim.attributes._FEATURE_ID_0);
        const material = materialOf(prim.material);
        if (isFenceSheet(material.name) && (m.kind !== "barriers_fence" || I.length % 36)) throw new Error(`${where}: chain-link requires complete fence boxes`);
        const coloured = isVertexColoured(material.name);
        if (isGlass(material.name) && m.kind !== "pieces") throw new Error(`${where}: a ${m.kind} primitive in material ${material.name}: only pieces can use glass`);
        if (coloured && !COLOURED_KINDS.has(m.kind)) throw new Error(`${where}: a ${m.kind} primitive in material ${material.name}: only pieces, decks and buildings are coloured per vertex`);
        const C = prim.attributes.COLOR_0;
        if (C !== undefined && !coloured) throw new Error(`${where}: a ${m.kind} primitive in material ${material.name} has COLOR_0: only pieces, decks and a buildings primitive in material piece have it`);
        if (C === undefined && coloured) throw new Error(`${where}: a ${m.kind} primitive in material ${material.name} has no COLOR_0: that material's colour is per vertex`);
        let colors = null;
        if (C !== undefined) {
          const a = json.accessors[C];
          if (a?.componentType !== 5123 || a.normalized !== true || a.type !== "VEC4") throw new Error(`${where}: a ${m.kind} primitive's COLOR_0 is not normalized UNSIGNED_SHORT VEC4`);
          colors = accessor(C);
          if (colors.length !== (q.length / 3) * 4) throw new Error(`${where}: a ${m.kind} primitive has ${colors.length / 4} colours for ${q.length / 3} positions`);
        }
        primitives.push({ material, q, p, indices: I, feature_ids: F, colors });
      }
      return { kind: m.kind, n: m.n, translation: m.t, scale: m.s, points, triangles, primitives };
    });

  /** Collision shapes from node extras, each checked against its KHR_physics_rigid_bodies collider. */
  const collision = () => {
    const filters = json.extensions?.KHR_physics_rigid_bodies?.collisionFilters ?? [];
    const shapes = [];
    const meshOfNode = new Map(meshNodes.map((m) => [m.index, m]));
    for (const [i, node] of json.nodes.entries()) {
      const c = node.extras?.collision;
      if (!c) continue;
      const khr = node.extensions?.KHR_physics_rigid_bodies?.collider;
      if (!khr) throw new Error(`${where}: node ${i}: collision extras without a collider`);
      const geometry = json.nodes[khr.geometry.node];
      if (geometry.mesh !== c.mesh) throw new Error(`${where}: node ${i}: extras name mesh ${c.mesh}, the collider's geometry ${geometry.mesh}`);
      if (!!khr.geometry.convexHull !== (c.shape === "convex")) throw new Error(`${where}: node ${i}: convexHull and shape ${c.shape} disagree`);
      if (filters[khr.collisionFilter]?.collisionSystems?.[0] !== c.layer) throw new Error(`${where}: node ${i}: filter and layer ${c.layer} disagree`);
      // The collider is a mesh node, or a child of one; its geometry has that mesh node's quantization.
      // What is not drawn is quantized on its own.
      const owner = c.unseen ? { kind: "unseen", ...quantization(geometry, "unseen") } : meshOfNode.get(i) ?? meshOfNode.get(parent.get(i));
      if (!owner) throw new Error(`${where}: node ${i}: a collider that is not a mesh node nor under one`);
      if (geometry.translation?.some((v, a) => v !== owner.t[a]) || geometry.scale?.some((v, a) => v !== owner.s[a]) || !geometry.translation || !geometry.scale) throw new Error(`${where}: node ${i}: the collider's geometry is not quantized as its mesh node`);
      const shape = { ...c, node: i, kind: owner.kind, faces: [], points: [] };
      for (const prim of json.meshes[c.mesh].primitives) {
        const { p } = positionsOf(prim.attributes.POSITION, owner);
        const I = accessor(prim.indices);
        if (c.shape === "convex") {
          if (prim.mode !== 0) throw new Error(`${where}: a convex shape's primitive is not points`);
          for (const v of I) shape.points.push([p[3 * v], p[3 * v + 1], p[3 * v + 2]]);
        } else {
          if ((prim.mode ?? 4) !== 4) throw new Error(`${where}: a trimesh's primitive is not triangles`);
          for (let t = 0; t < I.length; t += 3) shape.faces.push([0, 1, 2].map((k) => [p[3 * I[t + k]], p[3 * I[t + k] + 1], p[3 * I[t + k] + 2]]));
        }
      }
      shapes.push(shape);
    }
    return shapes;
  };
  return { json, features, water_mask, meshes, collision, accessor };
}

/**
 * A subtree file (3D Tiles 1.1 "subt", version 1). Returns { json,
 * available(d, x, y), content(d, x, y), childSubtree(x, y), childSubtrees() }:
 * d the level below the subtree's root, (x, y) within it at that level
 * (childSubtree: at the level below its last).
 */
export function readSubtree(bytes) {
  const buf = Buffer.from(bytes.buffer ?? bytes, bytes.byteOffset ?? 0, bytes.byteLength ?? bytes.length);
  if (buf.length < 24 || buf.readUInt32LE(0) !== 0x74627573 || buf.readUInt32LE(4) !== 1) throw new Error("not a subtree file (subt, version 1)");
  const jsonLength = Number(buf.readBigUInt64LE(8));
  const binLength = Number(buf.readBigUInt64LE(16));
  if (24 + jsonLength + binLength !== buf.length) throw new Error("subtree lengths do not match the file");
  const json = JSON.parse(buf.toString("utf8", 24, 24 + jsonLength));
  const body = buf.subarray(24 + jsonLength);
  const morton = (x, y) => {
    let m = 0;
    for (let b = 0; b < 16; b += 1) m += ((x >> b) & 1) * 2 ** (2 * b) + ((y >> b) & 1) * 2 ** (2 * b + 1);
    return m;
  };
  const bit = (entry, i) => {
    if (entry.constant !== undefined) return entry.constant === 1;
    const v = json.bufferViews[entry.bitstream];
    return ((body[v.byteOffset + (i >> 3)] >> (i & 7)) & 1) === 1;
  };
  const at = (d, x, y) => (4 ** d - 1) / 3 + morton(x, y);
  const count = (entry, total) => (entry.constant !== undefined ? entry.constant * total : entry.availableCount);
  return {
    json,
    available: (d, x, y) => bit(json.tileAvailability, at(d, x, y)),
    content: (d, x, y) => bit(json.contentAvailability[0], at(d, x, y)),
    childSubtree: (x, y) => bit(json.childSubtreeAvailability, morton(x, y)),
    childSubtrees: () => count(json.childSubtreeAvailability, 4 ** 7),
  };
}
