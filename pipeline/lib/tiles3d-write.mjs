// The build's tile writer: the one tile format
// (docs/TILES3D_FORMAT.md). tileGlb writes one tile's GLB from its stage
// tile (the drawn triangles by node kind, in the place frame, and its water
// mask: a PNG in a property texture; the water node goes in P3); writeWorld
// writes the world tree (tileset.json and the subtree files) round the
// tiles' GLBs; sideMismatches lists points on a shared side that only one of
// two same-level neighbours has, or that they have at different heights,
// where the cells on both sides are built. Positions are 16-bit
// (KHR_mesh_quantization) over the tile's rectangle (ground, water and decks), grown by whole tiles for
// a record that overhangs; heights over each mesh's own range. 16 bits
// always: there is no setting for fewer (owner, 2026-12-03).

import { checkFacade } from "./runtime-buildings.mjs";
import { FACADE } from "./structure-models.mjs";
import { checkLights } from "./architectural-lights.mjs";
import { constants, copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { crc32, deflateSync } from "node:zlib";

import { MeshoptEncoder } from "meshoptimizer";

import { GltfWriter } from "./glb-writer.mjs";
import { MASK_SIZE, WATER_MASK_CLASS, WATER_MASK_SAMPLER, WATER_MASK_TEXTURE, checkMaskValues, isFenceSheet, isGlass, isVertexColoured, parseGlb, readSubtree, readTile } from "./glb-read.mjs";
import { WGS84 } from "./projection.mjs";
import { BAND_ROWS, T_LEVELS, childTiles, contentUri, gridTile, inBand, isRoot, parentTile, parseTileId, rootOf, span, tileBounds, tileId, tileSizeM, tilesBeside, tilesUnder, uriIn } from "./quad-grid.mjs";

await MeshoptEncoder.ready;

/** Node kinds, in file order. */
export const NODE_KINDS = Object.freeze(["ground", "water", "buildings", "barriers_fence", "barriers_wall", "barriers_retaining_wall", "barriers_hedge", "barriers_guard_rail", "pieces", "decks"]);
const CUT_ON_SIDES = new Set(["ground", "water"]);
// What lies inside the tile's rectangle (n = 0): ground and water, and the
// decks, cut on the tile's sides as ground is (the owner, 2026-12-03;
// docs/TILES3D_DECISIONS.md D24). Only ground and water have skirts and
// are compared on shared sides.
const INSIDE_RECT = new Set([...CUT_ON_SIDES, "decks"]);
const OWN_SURFACE = new Set(["pieces", "decks"]);
// A tile's street objects (docs/TILES3D_FORMAT.md, Street objects): each
// { kind, variant, model, flags, heading, scale, at: [east, height, south] },
// the first five whole numbers (heading 0 to 65535), scale the model's
// uniform size (positive), the anchor's numbers finite.
function checkObjects(objects, where) {
  if (!Array.isArray(objects) || !objects.length) throw new Error(`${where}: a nonempty list`);
  objects.forEach((o, i) => {
    const keys = Object.keys(o).sort().join(",");
    if (o.kind === FACADE.index) {
      if (o.scale !== 1 || o.variant !== 0 || o.model !== 0) throw Error(`${where}[${i}]: invalid facade placement`);
      checkFacade(o.facade);
    }
    if (keys !== (o.kind === FACADE.index ? "at,facade,flags,heading,kind,model,scale,variant" : "at,flags,heading,kind,model,scale,variant")) throw new Error(`${where}[${i}]: keys ${keys}`);
    for (const k of ["kind", "variant", "model", "flags", "heading"]) if (!Number.isInteger(o[k]) || o[k] < 0) throw new Error(`${where}[${i}]: ${k} ${o[k]}`);
    if (o.heading > 65535) throw new Error(`${where}[${i}]: heading ${o.heading}`);
    if (!Number.isFinite(o.scale) || o.scale <= 0) throw new Error(`${where}[${i}]: scale ${o.scale}`);
    if (!Array.isArray(o.at) || o.at.length !== 3 || !o.at.every(Number.isFinite)) throw new Error(`${where}[${i}]: at ${o.at}`);
  });
}

export const FORMAT_VERSION = 13;
const Q_MAX = 65535;
const FLAT_STEP = 2 ** -16;
const DEG = Math.PI / 180;

export const srgbToLinear = (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
/** A colour channel (0..1, sRGB) as COLOR_0's unsigned short. */
export const colorShort = (c) => Math.round(srgbToLinear(c) * 65535);

const COLLISION = {
  ground: { shape: "trimesh", layer: "world", body: "ground" },
  water: { shape: "trimesh", layer: "water", body: "water" },
  pieces: { shape: "trimesh_backface", layer: "world", body: "records" },
  decks: { shape: "trimesh_backface", layer: "world", body: "records" },
  unseen: { shape: "trimesh_backface", layer: "world", body: "records" },
};
export const COLLISION_LAYERS = Object.freeze(["world", "water"]);

/** WGS84 Earth-centred, Earth-fixed point of (lon, lat) degrees at height h. */
function ecef(lon, lat, h) {
  const { a, f } = WGS84;
  const e2 = f * (2 - f);
  const p = lat * DEG;
  const l = lon * DEG;
  const n = a / Math.sqrt(1 - e2 * Math.sin(p) ** 2);
  return [(n + h) * Math.cos(p) * Math.cos(l), (n + h) * Math.cos(p) * Math.sin(l), (n * (1 - e2) + h) * Math.sin(p)];
}

/** The placement matrix (column-major): Y_UP⁻¹ · [E | U | −N | C] at the tile's north-west corner. */
export function placementMatrix(L, x, y) {
  const { west, north } = tileBounds(L, x, y);
  const p = north * DEG;
  const l = west * DEG;
  const E = [-Math.sin(l), Math.cos(l), 0];
  const N = [-Math.sin(p) * Math.cos(l), -Math.sin(p) * Math.sin(l), Math.cos(p)];
  const U = [Math.cos(p) * Math.cos(l), Math.cos(p) * Math.sin(l), Math.sin(p)];
  const C = ecef(west, north, 0);
  const turn = (c) => [c[0], c[2], -c[1]]; // Y_UP⁻¹: (X, Y, Z) -> (X, Z, -Y)
  return [...turn(E), 0, ...turn(U), 0, ...turn(N.map((v) => -v)), 0, ...turn(C), 1];
}

/**
 * The tile's triangles by node kind: { kind: { pos, nrm, col (rgba per
 * vertex; zeros for a vertex outside the vertex-coloured material), fid,
 * tris (counter-clockwise from the front), group, material (a material
 * key), skirt (per triangle) } } and the feature list [{ key, material }].
 */
function gather(tile, where, materialKey) {
  const features = [];
  const featureId = new Map();
  const nodes = {};
  let lone = 0;
  for (const part of tile.parts) {
    if (!NODE_KINDS.includes(part.node)) throw new Error(`${where}: a part of node kind ${JSON.stringify(part.node)}, not one of ${NODE_KINDS.join(", ")}`);
    let feature;
    if (typeof part.feature === "number") {
      const entry = tile.palette[part.feature];
      if (!entry) throw new Error(`${where}: a ${part.node} part names palette entry ${part.feature}, which the palette does not have`);
      feature = { key: entry[0], material: entry[1] };
    } else {
      feature = { key: "", material: part.feature };
    }
    if (isGlass(feature.material) && part.node !== "pieces") throw new Error(`${where}: a ${part.node} part in material ${feature.material}: only pieces can use glass`);
    if (!!part.colors !== isVertexColoured(feature.material)) throw new Error(`${where}: a ${part.node} part in material ${feature.material} ${part.colors ? "has" : "has no"} colours: every part in material piece, glass or glass_clear, and only those, is coloured per vertex (docs/TILES3D_FORMAT.md, Materials)`);
    if (part.colors && !OWN_SURFACE.has(part.node) && part.node !== "buildings") throw new Error(`${where}: a ${part.node} part in material ${feature.material}: only pieces, decks and buildings are coloured per vertex`);
    if ((part.roughness !== undefined || part.metallic !== undefined) && !OWN_SURFACE.has(part.node) && !part.colors) throw new Error(`${where}: a ${part.node} part sets roughness or metallic: only on pieces, decks and a building box with its own colour (docs/TILES3D_FORMAT.md, Materials)`);
    if (part.skirt && !CUT_ON_SIDES.has(part.node)) throw new Error(`${where}: a ${part.node} part is a skirt: only ground and water have skirts`);
    const mkey = materialKey(feature.material, part);
    const fkey = `${feature.key}\u0000${feature.material}`;
    if (!featureId.has(fkey)) featureId.set(fkey, features.push(feature) - 1);
    const fid = featureId.get(fkey);
    const n = (nodes[part.node] ??= { pos: [], nrm: [], col: [], fid: [], tris: [], group: [], material: [], skirt: [] });
    const P = part.positions;
    const N = part.normals;
    const I = part.indices;
    if (P.length % 3 || N.length !== P.length || I.length % 3) throw new Error(`${where}: a ${part.node} part's arrays do not match (${P.length} positions, ${N.length} normals, ${I.length} indices)`);
    if (part.colors && part.colors.length !== (P.length / 3) * 4) throw new Error(`${where}: a ${part.node} part's colours do not match its positions`);
    const base = n.fid.length;
    for (let i = 0; i < P.length; i += 1) {
      if (!Number.isFinite(P[i])) throw new Error(`${where}: a ${part.node} position is not a number`);
      n.pos.push(P[i]);
    }
    for (let i = 0; i < N.length; i += 3) {
      const len = Math.hypot(N[i], N[i + 1], N[i + 2]);
      if (!(len > 0.5 && len < 1.5)) throw new Error(`${where}: a ${part.node} normal (${N[i]}, ${N[i + 1]}, ${N[i + 2]}) is not a unit vector`);
      n.nrm.push(N[i] / len, N[i + 1] / len, N[i + 2] / len);
    }
    // Colours per vertex; a part without (not in the vertex-coloured
    // material, so in a primitive of its own) holds zeros, never written.
    if (part.colors) for (const c of part.colors) n.col.push(c);
    else for (let v = 0; v < P.length; v += 3) n.col.push(0, 0, 0, 0);
    for (let v = 0; v < P.length / 3; v += 1) n.fid.push(fid);
    for (let t = 0; t < I.length; t += 3) {
      for (let k = 0; k < 3; k += 1) if (!Number.isInteger(I[t + k]) || I[t + k] < 0 || I[t + k] >= P.length / 3) throw new Error(`${where}: a ${part.node} index ${I[t + k]} outside its part`);
      // The stage's front faces are clockwise: two corners swap back to glTF's counter-clockwise.
      n.tris.push(base + I[t], base + I[t + 2], base + I[t + 1]);
      n.group.push(part.group >= 0 ? part.group : -1 - lone++);
      n.material.push(mkey);
      n.skirt.push(!!part.skirt);
    }
  }
  return { nodes, features };
}

const int8 = (x) => Math.max(-127, Math.min(127, Math.round(x * 127)));

/** A PNG chunk: length, type, data, CRC (big-endian). */
const pngChunk = (type, data) => {
  const body = Buffer.concat([Buffer.from(type, "latin1"), data]);
  const out = Buffer.alloc(body.length + 8);
  out.writeUInt32BE(data.length, 0);
  body.copy(out, 4);
  out.writeUInt32BE(crc32(body), body.length + 4);
  return out;
};

/**
 * The water mask's PNG (docs/TILES3D_FORMAT.md, The water mask): 256 × 256,
 * 8-bit grey, not interlaced, rows north to south (the mask's order), each
 * row filtered "up", deflated at level 9.
 */
function maskPng(mask) {
  const N = MASK_SIZE;
  const at = (r, c) => (r < 0 ? 0 : mask[r * N + c]);
  const raw = Buffer.alloc(N * (N + 1));
  for (let r = 0; r < N; r += 1) {
    raw[r * (N + 1)] = 2;
    for (let c = 0; c < N; c += 1) raw[r * (N + 1) + 1 + c] = (at(r, c) - at(r - 1, c)) & 255;
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(N, 0);
  ihdr.writeUInt32BE(N, 4);
  ihdr.set([8, 0, 0, 0, 0], 8);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), pngChunk("IHDR", ihdr), pngChunk("IDAT", deflateSync(raw, { level: 9 })), pngChunk("IEND", Buffer.alloc(0))]);
}

/**
 * Tile (L, x, y)'s true lines under the place's projection: [west, south,
 * east, north] plan millimetres, not rounded (east linear in longitude,
 * north in latitude). The build's rectangle (rectMm) is these rounded to the
 * millimetre.
 */
export function tileLinesMm(L, x, y, projection) {
  const b = tileBounds(L, x, y);
  return [projection.toPlan([b.west, 0])[0], projection.toPlan([0, b.south])[1], projection.toPlan([b.east, 0])[0], projection.toPlan([0, b.north])[1]].map((v) => v * 1000);
}

/**
 * A point's u (east of the tile's west side) and v (south of its north
 * side), from its stage position (metres, x east, z south): its own
 * longitude and latitude as fractions of the tile's sides (the format's
 * definition, docs/TILES3D_FORMAT.md, Positions), so a reader decoding by
 * the address gets the point back. Under the place's projection that is its
 * plan fraction of the tile's true lines (`lines`), not of the build's
 * rectangle, whose lines are rounded to the millimetre. A point the build
 * put on a side of that rectangle is on the tile's side, u or v exactly 0
 * or 1: its coordinate is the line's whole millimetre as the stage holds it
 * (64-bit, tile-meshes.mjs: east / 1000, (0 - north) / 1000), compared
 * exactly. One definition of a side (D25): this, and keepOffMm from it.
 */
export function sideFractions([w0, s0, e0, n0], lines) {
  const [west, east, north, south] = [w0 / 1000, e0 / 1000, (0 - n0) / 1000, (0 - s0) / 1000];
  return {
    uOf: (px) => (px === west ? 0 : px === east ? 1 : (px * 1000 - lines[0]) / (lines[2] - lines[0])),
    vOf: (pz) => (pz === north ? 0 : pz === south ? 1 : (lines[3] + pz * 1000) / (lines[3] - lines[1])),
  };
}

/** A fraction of the tile's side (u or v) as q, over the rectangle grown by `grow` whole tiles (span 2 grow + 1). */
export const quantizeSide = (f, grow, span) => Math.round(((f + grow) * Q_MAX) / span) + 0;

/**
 * How far ground must stay off each side of a tile, not on it, so the
 * writer stores it off the side (docs/TILES3D_DECISIONS.md D25): per side
 * [west, south, east, north], the fewest whole millimetres d >= 1 such that
 * a ground point d mm in from the build's rectangle's side, as the stage
 * holds it, is quantized by this writer (sideFractions, quantizeSide) off
 * the side; so every point further in is too. rectMm: the build's rectangle
 * [west, south, east, north] (whole plan mm); linesMm: the tile's true
 * lines (tileLinesMm; a made-up rectangle with no tile: itself).
 */
export function keepOffMm(rectMm, linesMm) {
  if (!Array.isArray(rectMm) || rectMm.length !== 4 || !rectMm.every(Number.isInteger) || !(rectMm[0] < rectMm[2] && rectMm[1] < rectMm[3])) throw new Error(`keepOffMm: rectangle ${JSON.stringify(rectMm)}: [west, south, east, north] in whole plan millimetres`);
  if (!Array.isArray(linesMm) || linesMm.length !== 4 || linesMm.some((v, k) => !(Math.abs(v - rectMm[k]) <= 0.5 + 1e-6))) throw new Error(`keepOffMm: the lines ${JSON.stringify(linesMm)} are not the rectangle ${JSON.stringify(rectMm)}'s within half a millimetre`);
  const { uOf, vOf } = sideFractions(rectMm, linesMm);
  const [w0, s0, e0, n0] = rectMm;
  const q = (f) => quantizeSide(f, 0, 1);
  const onSide = [
    (d) => q(uOf((w0 + d) / 1000)) <= 0,
    (d) => q(vOf((0 - (s0 + d)) / 1000)) >= Q_MAX,
    (d) => q(uOf((e0 - d) / 1000)) >= Q_MAX,
    (d) => q(vOf((0 - (n0 - d)) / 1000)) <= 0,
  ];
  const most = Math.ceil(Math.max(e0 - w0, n0 - s0) / Q_MAX) + 2; // a whole step and the rounding: never reached
  return onSide.map((on, k) => {
    let d = 1;
    while (on(d)) {
      d += 1;
      if (d > most) throw new Error(`keepOffMm: rectangle ${JSON.stringify(rectMm)}: side ${k} is still stored on the side ${d} mm in`);
    }
    return d;
  });
}

/**
 * One tile's GLB (docs/TILES3D_FORMAT.md). stageTile: { level (the
 * tile level, 0 for T0), palette: [[key, material]], parts: [{ node, feature
 * (palette index, or a material name for a record), group (-1: none),
 * positions, normals (place frame: x east, y up, z south, metres), colors?
 * (r, g, b, a, sRGB: every part in `piece`, `glass` or `glass_clear`:
 * pieces, decks and a building box with its own colour), indices
 * (clockwise from the front), skirt? (true: hangs from the tile's side; drawn, never
 * collided with), roughness?, metallic? (a piece's, deck's or coloured
 * box's own) }], collision?: { convex:
 * [{ node, group, points }] } (T0 only), water_mask?: Uint8Array of 256 ×
 * 256, 255 water and 0 land, rows north to south over the tile's rectangle
 * (left out: no water; tile-meshes.mjs waterMask) }. A tile with no part
 * and a mask is the format's tile with no mesh (all water). opts: L, x, y (the grid tile),
 * rectMm [west, south, east, north] (the build's rectangle of that tile, plan
 * millimetres), projection (the place's, projection.mjs), materials
 * (assets/materials.json's `materials`). Returns the GLB's bytes.
 */
export function tileGlb(stageTile, { L, x, y, rectMm, projection, materials, alone = false }) {
  const id = tileId(L, x, y);
  const where = `tile ${id}`;
  const T = T_LEVELS[0] - L;
  if (stageTile.level !== T) throw new Error(`${where}: the stage tile is level ${stageTile.level}, tile ${id} is T${T}`);
  if (L >= 14 && !inBand(L, y)) throw new Error(`${where}: outside the built band (whole cell rows ${BAND_ROWS[0]} to ${BAND_ROWS[1] - 1}, about 84° S to 84° N): the world is not built there`);
  // The rectangle must be the tile's under the place's projection (each line rounded to the millimetre).
  const lines = tileLinesMm(L, x, y, projection);
  if (!Array.isArray(rectMm) || rectMm.length !== 4 || rectMm.some((v, k) => !(Math.abs(v - lines[k]) <= 0.5 + 1e-6))) throw new Error(`${where}: the rectangle ${JSON.stringify(rectMm)} (plan mm) is not tile ${id}'s (${lines.map((v) => v.toFixed(1)).join(", ")}) under the place's projection`);
  const { W, H } = tileSizeM(L, y);
  const { uOf, vOf } = sideFractions(rectMm, lines);

  const materialKeys = new Map(); // key -> { name, roughness, metallic }
  const materialKey = (name, part) => {
    const m = materials[name];
    if (!m) throw new Error(`${where}: material ${JSON.stringify(name)} is not in assets/materials.json`);
    const roughness = part.roughness ?? m.roughness;
    const metallic = part.metallic ?? m.metallic;
    for (const [what, v] of [["roughness", roughness], ["metallic", metallic]]) if (!(v >= 0 && v <= 1)) throw new Error(`${where}: ${name}'s ${what} ${v} is not from 0 to 1`);
    const key = `${name}\u0000${roughness}\u0000${metallic}`;
    if (!materialKeys.has(key)) materialKeys.set(key, { name, roughness, metallic });
    return key;
  };
  const { nodes, features } = gather(stageTile, where, materialKey);
  const mask = stageTile.water_mask;
  if (mask !== undefined) {
    if (!(mask instanceof Uint8Array) || mask.length !== MASK_SIZE * MASK_SIZE) throw new Error(`${where}: water mask: ${mask?.length} values, not 256 × 256`);
    checkMaskValues(mask, (why) => new Error(`${where}: water mask: ${why}`));
  }
  if (features.length === 0 && mask === undefined) throw new Error(`${where}: no mesh and no water mask: nothing to write`);
  const collide = stageTile.collision !== undefined;
  if (collide && T !== 0) throw new Error(`${where}: collision given at T${T}: only T0 tiles collide`);

  const w = new GltfWriter({ meshopt: true });
  const J = w.json;
  J.asset.generator = "worldkit pipeline";
  J.asset.extras = { tile: id, ...(alone && { alone }) };
  if (stageTile.lights !== undefined) {
    if (T !== 0) throw Error(where + ": lights require T0");
    checkLights(stageTile.lights, where + ": lights");
    J.asset.extras.lights = stageTile.lights.map(({ at: [east, height, south], ...light }) => ({
      ...light, at: [uOf(east), height, vOf(south)],
    }));
  }
  if (stageTile.objects !== undefined) {
    checkObjects(stageTile.objects, `${where}: objects`);
    J.asset.extras.objects = stageTile.objects.map(({ at: [east, height, south], ...o }) => ({ ...o, at: [uOf(east), height, vOf(south)] }));
  }
  J.nodes.push({ name: "placement", matrix: placementMatrix(L, x, y), children: [] });
  J.scenes[0].nodes.push(0);
  const gltfMaterial = new Map();
  const materialIndex = (key) => {
    if (!gltfMaterial.has(key)) {
      const { name, roughness, metallic } = materialKeys.get(key);
      const rgb = materials[name].colour;
      J.materials.push({ name, pbrMetallicRoughness: { baseColorFactor: [...rgb.map((c) => +srgbToLinear(c).toFixed(6)), 1], metallicFactor: metallic, roughnessFactor: roughness } });
      gltfMaterial.set(key, J.materials.length - 1);
    }
    return gltfMaterial.get(key);
  };
  const ATTR = 34962;
  const INDEX = 34963;
  const groupOf = {}; // kind -> group -> { meshNodeIndex, prims, quantize }
  const info = {};
  for (const kind of NODE_KINDS) {
    const n = nodes[kind];
    if (!n) continue;
    const count = n.fid.length;
    // Horizontal: the fewest whole tiles to grow the rectangle by (0 for ground and water).
    let grow = 0;
    let lo = Infinity;
    let hi = -Infinity;
    for (let v = 0; v < count; v += 1) {
      const u = uOf(n.pos[3 * v]);
      const s = vOf(n.pos[3 * v + 2]);
      const over = Math.max(-u, u - 1, -s, s - 1);
      if (INSIDE_RECT.has(kind)) {
        if (over > 0.5 / Q_MAX) throw new Error(`${where}: ${kind} at (${n.pos[3 * v]}, ${n.pos[3 * v + 1]}, ${n.pos[3 * v + 2]}) lies outside the tile's rectangle (${(over * 100).toFixed(4)} % of a side): ground, water and decks are cut on the tile's sides`);
      } else {
        grow = Math.max(grow, Math.ceil(over - 1e-9));
      }
      lo = Math.min(lo, n.pos[3 * v + 1]);
      hi = Math.max(hi, n.pos[3 * v + 1]);
    }
    if (lo < HEIGHTS[0] || hi > HEIGHTS[1]) throw new Error(`${where}: ${kind} reaches from ${lo} m to ${hi} m, outside the world's heights ${HEIGHTS[0]} to ${HEIGHTS[1]} m (every tile's region; a viewer culls by it)`);
    const span = 2 * grow + 1;
    const sy = hi > lo ? (hi - lo) / Q_MAX : FLAT_STEP;
    const scale = [(span * W) / Q_MAX, sy, (span * H) / Q_MAX];
    const translation = [-grow * W, lo, -grow * H];
    const quantize = (p) => {
      const q = [quantizeSide(uOf(p[0]), grow, span), Math.round((p[1] - lo) / sy) + 0, quantizeSide(vOf(p[2]), grow, span)];
      if (q.some((c) => c < 0 || c > Q_MAX)) throw new Error(`${where}: ${kind} at (${p.join(", ")}) quantizes to ${q}, outside 16 bits`);
      return q;
    };
    const Q = new Uint16Array(count * 3);
    for (let v = 0; v < count; v += 1) Q.set(quantize([n.pos[3 * v], n.pos[3 * v + 1], n.pos[3 * v + 2]]), 3 * v);
    // Normals in the quantized space: n_stored ∝ (s_x n_x, s_y n_y, s_z n_z).
    const stored = new Float32Array(count * 3);
    for (let v = 0; v < count; v += 1) {
      const m = [0, 1, 2].map((a) => scale[a] * n.nrm[3 * v + a]);
      const len = Math.hypot(...m);
      for (let a = 0; a < 3; a += 1) stored[3 * v + a] = m[a] / len;
    }
    info[kind] = { grow, triangles: n.tris.length / 3 };
    const kindNode = { name: kind, children: [] };
    J.nodes.push(kindNode);
    J.nodes[0].children.push(J.nodes.length - 1);
    const byMaterial = new Map();
    for (let t = 0; t < n.tris.length / 3; t += 1) {
      if (!byMaterial.has(n.material[t])) byMaterial.set(n.material[t], []);
      byMaterial.get(n.material[t]).push(t);
    }
    const mesh = { primitives: [] };
    const prims = [];
    for (const [mkey, tris] of byMaterial) {
      const coloured = isVertexColoured(materialKeys.get(mkey).name);
      // Welded on the final attribute values, reordered for size.
      const index = new Map();
      const verts = [];
      const posKey = [];
      const indices = new Uint32Array(tris.length * 3);
      tris.forEach((t, j) => {
        for (let c = 0; c < 3; c += 1) {
          const v = n.tris[3 * t + c];
          const pk = `${Q[3 * v]},${Q[3 * v + 1]},${Q[3 * v + 2]}`;
          const key = `${pk}|${int8(stored[3 * v])},${int8(stored[3 * v + 1])},${int8(stored[3 * v + 2])}|${n.fid[v]}${coloured ? `|${[0, 1, 2, 3].map((i) => colorShort(n.col[4 * v + i])).join(",")}` : ""}`;
          let at = index.get(key);
          if (at === undefined) {
            at = verts.length;
            index.set(key, at);
            verts.push(v);
            posKey.push(pk);
          }
          indices[3 * j + c] = at;
        }
      });
      // The player reads the two end faces of each fence sheet. Remap
      // vertices as usual, but leave its twelve triangles in box order.
      const sheet = isFenceSheet(materialKeys.get(mkey).name);
      if (sheet && (kind !== "barriers_fence" || indices.length % 36)) throw new Error(`${where}: chain-link requires complete fence boxes`);
      const [remap, unique] = MeshoptEncoder.reorderMesh(indices, !sheet, true);
      const order = new Array(unique);
      const keys = new Array(unique);
      for (let i = 0; i < verts.length; i += 1) {
        if (remap[i] !== 0xffffffff) {
          order[remap[i]] = verts[i];
          keys[remap[i]] = posKey[i];
        }
      }
      const byPosition = new Map();
      keys.forEach((k, i) => {
        if (!byPosition.has(k)) byPosition.set(k, i);
      });
      const vc = order.length;
      // POSITION: uint16, stride 8.
      const q = new Uint16Array(vc * 4);
      const qmin = [Infinity, Infinity, Infinity];
      const qmax = [-Infinity, -Infinity, -Infinity];
      order.forEach((v, i) => {
        for (let a = 0; a < 3; a += 1) {
          const c = Q[3 * v + a];
          q[4 * i + a] = c;
          qmin[a] = Math.min(qmin[a], c);
          qmax[a] = Math.max(qmax[a], c);
        }
      });
      const posView = w.view(new Uint8Array(q.buffer), { stride: 8, target: ATTR, mode: "ATTRIBUTES", count: vc });
      const posAccessor = w.accessor({ bufferView: posView, componentType: 5123, count: vc, type: "VEC3", min: qmin, max: qmax });
      // NORMAL: int8 through the octahedral filter.
      const src = new Float32Array(vc * 4);
      order.forEach((v, i) => {
        for (let a = 0; a < 3; a += 1) src[4 * i + a] = stored[3 * v + a];
      });
      const normalView = w.view(MeshoptEncoder.encodeFilterOct(src, vc, 4, 8), { stride: 4, target: ATTR, mode: "ATTRIBUTES", count: vc, filter: "OCTAHEDRAL" });
      const normal = w.accessor({ bufferView: normalView, componentType: 5120, normalized: true, count: vc, type: "VEC3" });
      // _FEATURE_ID_0: one per vertex, padded to 4 bytes.
      const wideIds = features.length > 256;
      const ids = wideIds ? new Uint16Array(vc * 2) : new Uint8Array(vc * 4);
      const fids = order.map((v) => n.fid[v]);
      fids.forEach((f, i) => (ids[(wideIds ? 2 : 4) * i] = f));
      const fidView = w.view(new Uint8Array(ids.buffer), { stride: 4, target: ATTR, mode: "ATTRIBUTES", count: vc });
      const fid = w.accessor({ bufferView: fidView, componentType: wideIds ? 5123 : 5121, count: vc, type: "SCALAR" });
      const attributes = { POSITION: posAccessor, NORMAL: normal, _FEATURE_ID_0: fid };
      if (coloured) {
        const c = new Uint16Array(vc * 4);
        order.forEach((v, i) => {
          for (let a = 0; a < 4; a += 1) c[4 * i + a] = a === 3 ? 65535 : colorShort(n.col[4 * v + a]);
        });
        const view = w.view(new Uint8Array(c.buffer), { stride: 8, target: ATTR, mode: "ATTRIBUTES", count: vc });
        attributes.COLOR_0 = w.accessor({ bufferView: view, componentType: 5123, normalized: true, count: vc, type: "VEC4" });
      }
      const indexAccessor = (list) => {
        const wide = vc > Q_MAX;
        const arr = wide ? Uint32Array.from(list) : Uint16Array.from(list);
        const view = w.view(new Uint8Array(arr.buffer), { target: INDEX, mode: "TRIANGLES", count: arr.length });
        return w.accessor({ bufferView: view, componentType: wide ? 5125 : 5123, count: arr.length, type: "SCALAR" });
      };
      mesh.primitives.push({
        attributes,
        indices: indexAccessor(indices),
        material: materialIndex(mkey),
        extensions: { EXT_mesh_features: { featureIds: [{ featureCount: new Set(fids).size, attribute: 0, propertyTable: 0 }] } },
      });
      // The collision's triangles: all but the skirts' (in the reordered indices, triangle j is tris[j]).
      const solid = [];
      tris.forEach((t, j) => {
        if (!n.skirt[t]) solid.push(indices[3 * j], indices[3 * j + 1], indices[3 * j + 2]);
      });
      prims.push({ mkey, attributes, posAccessor, byPosition, count: vc, solid, indexAccessor });
    }
    J.meshes.push(mesh);
    const meshNode = { name: `${kind}_0`, mesh: J.meshes.length - 1, translation, scale };
    J.nodes.push(meshNode);
    const meshNodeIndex = J.nodes.length - 1;
    kindNode.children.push(meshNodeIndex);
    if (collide && COLLISION[kind]) {
      let geometryNode = meshNodeIndex;
      let collisionMesh = meshNode.mesh;
      if (CUT_ON_SIDES.has(kind)) {
        // Ground and water collide without their skirts: a mesh of their
        // other triangles over the same vertices, on a node outside the scene.
        const primitives = prims.filter((p) => p.solid.length).map((p) => ({ attributes: { POSITION: p.posAccessor }, indices: p.indexAccessor(p.solid) }));
        if (!primitives.length) throw new Error(`${where}: ${kind} is all skirt: nothing to collide with`);
        J.meshes.push({ primitives });
        collisionMesh = J.meshes.length - 1;
        J.nodes.push({ mesh: collisionMesh, translation, scale });
        geometryNode = J.nodes.length - 1;
      }
      meshNode.extensions = { KHR_physics_rigid_bodies: { collider: { geometry: { node: geometryNode }, collisionFilter: COLLISION_LAYERS.indexOf(COLLISION[kind].layer) } } };
      meshNode.extras = { collision: { ...COLLISION[kind], mesh: collisionMesh } };
    }
    for (let t = 0; t < n.tris.length / 3; t += 1) {
      const g = n.group[t];
      if (g >= 0) (groupOf[kind] ??= new Map()).set(g, { meshNodeIndex, prims, quantize, translation, scale, material: n.material[t] });
    }
  }
  // Convex hulls: per building piece and barrier box, a POINTS primitive
  // naming the render vertices that are its points (its render primitive's
  // POSITION), on a node outside the scene; its collider node is a child of
  // the render mesh node.
  if (collide) {
    const hullsOf = new Map();
    for (const c of stageTile.collision.convex ?? []) {
      const at = groupOf[c.node]?.get(c.group);
      if (!at) throw new Error(`${where}: no drawn ${c.node} group ${c.group} for a convex shape`);
      const prim = at.prims.find((p) => p.mkey === at.material);
      const found = new Set();
      for (let i = 0; i < c.points.length; i += 3) {
        const q = at.quantize([c.points[i], c.points[i + 1], c.points[i + 2]]);
        const v = prim.byPosition.get(`${q[0]},${q[1]},${q[2]}`);
        if (v === undefined) throw new Error(`${where}: a ${c.node} convex point (${c.points.slice(i, i + 3).join(", ")}) is no drawn vertex`);
        found.add(v);
      }
      if (!hullsOf.has(at.meshNodeIndex)) hullsOf.set(at.meshNodeIndex, []);
      hullsOf.get(at.meshNodeIndex).push({ at, prim, list: [...found].sort((a, b) => a - b) });
    }
    for (const [meshNodeIndex, hulls] of hullsOf) {
      const meshNode = J.nodes[meshNodeIndex];
      const wide = hulls.some((h) => h.prim.count > Q_MAX);
      const all = hulls.flatMap((h) => h.list);
      const arr = wide ? Uint32Array.from(all) : Uint16Array.from(all);
      const view = w.view(new Uint8Array(arr.buffer), { target: INDEX, mode: "INDICES", count: arr.length });
      let offset = 0;
      meshNode.children = [];
      for (const h of hulls) {
        const accessor = w.accessor({ bufferView: view, byteOffset: offset * arr.BYTES_PER_ELEMENT, componentType: wide ? 5125 : 5123, count: h.list.length, type: "SCALAR" });
        offset += h.list.length;
        J.meshes.push({ primitives: [{ attributes: { POSITION: h.prim.posAccessor }, indices: accessor, mode: 0 }] });
        const mesh = J.meshes.length - 1;
        J.nodes.push({ mesh, translation: h.at.translation, scale: h.at.scale });
        const geometryIndex = J.nodes.length - 1;
        J.nodes.push({
          extensions: { KHR_physics_rigid_bodies: { collider: { geometry: { node: geometryIndex, convexHull: true }, collisionFilter: 0 } } },
          extras: { collision: { shape: "convex", layer: "world", body: "records", mesh } },
        });
        meshNode.children.push(J.nodes.length - 1);
      }
    }
  }
  // What is collided with and not drawn: a mesh of its own on a node outside
  // the scene, quantized as a drawn one, over a grown rectangle where it
  // reaches past the tile.
  for (const { positions, indices } of stageTile.collision?.unseen ?? []) {
    const count = positions.length / 3, q = new Uint16Array(count * 4), min = [Q_MAX, Q_MAX, Q_MAX], max = [0, 0, 0];
    const points = Array.from({ length: count }, (_, i) => [uOf(positions[3 * i]), positions[3 * i + 1], vOf(positions[3 * i + 2])]);
    const grow = points.reduce((most, [u, , v]) => Math.max(most, Math.ceil(Math.max(-u, u - 1, -v, v - 1) - 1e-9)), 0), span = 2 * grow + 1;
    const [lo, hi] = points.reduce(([a, b], [, h]) => [Math.min(a, h), Math.max(b, h)], [Infinity, -Infinity]);
    const translation = [-grow * W, lo, -grow * H], scale = [(span * W) / Q_MAX, hi > lo ? (hi - lo) / Q_MAX : FLAT_STEP, (span * H) / Q_MAX];
    points.forEach(([u, h, v], i) => [quantizeSide(u, grow, span), Math.round((h - lo) / scale[1]), quantizeSide(v, grow, span)].forEach((c, a) => {
      q[4 * i + a] = c;
      min[a] = Math.min(min[a], c);
      max[a] = Math.max(max[a], c);
    }));
    const arr = count > Q_MAX ? Uint32Array.from(indices) : Uint16Array.from(indices);
    const POSITION = w.accessor({ bufferView: w.view(new Uint8Array(q.buffer), { stride: 8, target: ATTR, mode: "ATTRIBUTES", count }), componentType: 5123, count, type: "VEC3", min, max });
    const triangles = w.accessor({ bufferView: w.view(new Uint8Array(arr.buffer), { target: INDEX, mode: "TRIANGLES", count: arr.length }), componentType: count > Q_MAX ? 5125 : 5123, count: arr.length, type: "SCALAR" });
    J.meshes.push({ primitives: [{ attributes: { POSITION }, indices: triangles }] });
    const mesh = J.meshes.length - 1;
    J.nodes.push({ mesh, translation, scale });
    J.nodes.push({
      extensions: { KHR_physics_rigid_bodies: { collider: { geometry: { node: J.nodes.length - 1 }, collisionFilter: COLLISION_LAYERS.indexOf(COLLISION.unseen.layer) } } },
      extras: { collision: { ...COLLISION.unseen, unseen: true, mesh } },
    });
    J.nodes[0].children.push(J.nodes.length - 1);
  }
  // The property table: key and material per feature id.
  const enc = new TextEncoder();
  const stringColumn = (strings) => {
    const bytes = strings.map((s) => enc.encode(s));
    const offsets = new Uint32Array(strings.length + 1);
    let o = 0;
    bytes.forEach((b2, i) => {
      offsets[i] = o;
      o += b2.length;
    });
    offsets[strings.length] = o;
    const values = new Uint8Array(o);
    o = 0;
    for (const b2 of bytes) values.set(b2, (o += b2.length) - b2.length);
    return { values: w.view(values), stringOffsets: w.view(new Uint8Array(offsets.buffer)), stringOffsetType: "UINT32" };
  };
  // A class is in the schema iff the tile uses it: `feature` iff a
  // property table (a tile with a mesh), `water_mask` iff a mask.
  const classes = {};
  const metadata = { schema: { id: "worldkit_features", classes } };
  if (features.length) {
    classes.feature = { properties: { key: { type: "STRING" }, material: { type: "STRING" } } };
    metadata.propertyTables = [{ class: "feature", count: features.length, properties: { key: stringColumn(features.map((f) => f.key)), material: stringColumn(features.map((f) => f.material)) } }];
  }
  if (mask !== undefined) {
    // The mask: its own uncompressed view in buffer 0, no primitive referencing it.
    classes.water_mask = structuredClone(WATER_MASK_CLASS);
    metadata.propertyTextures = [structuredClone(WATER_MASK_TEXTURE)];
    J.textures = [{ sampler: 0, source: 0 }];
    J.samplers = [structuredClone(WATER_MASK_SAMPLER)];
    J.images = [{ bufferView: w.view(new Uint8Array(maskPng(mask))), mimeType: "image/png" }];
  }
  if (!J.nodes[0].children.length) delete J.nodes[0].children;
  J.extensions = { EXT_structural_metadata: metadata };
  const used = ["EXT_mesh_features", "EXT_meshopt_compression", "EXT_structural_metadata", "KHR_mesh_quantization"];
  // KHR_physics_rigid_bodies iff a collider (a T0 tile with no mesh has none).
  if (J.nodes.some((node) => node.extensions?.KHR_physics_rigid_bodies)) {
    used.push("KHR_physics_rigid_bodies");
    J.extensions.KHR_physics_rigid_bodies = { collisionFilters: COLLISION_LAYERS.map((layer) => ({ collisionSystems: [layer] })) };
  }
  J.extensionsUsed = used.sort();
  J.extensionsRequired = ["EXT_meshopt_compression", "KHR_mesh_quantization"];
  return w.finish();
}

// --- The world tree.

const SUBTREE_LEVELS = 7;
const AVAILABLE_LEVELS = 19;
const ROOT_ERROR = 26214.4;
const HEIGHTS = [-4096, 12288];

/** The grid level of a root's tile and its sides in degrees (quad-grid.mjs rootOf). */
function rootTile(root) {
  if (root === "w" || root === "e") return { L: 0, bounds: tileBounds(0, root === "w" ? 0 : 1, 0) };
  const { L, x, y } = gridTile(root, 0, 0, 0);
  return { L, bounds: tileBounds(L, x, y) };
}
/** How many levels a root's tree has, down to T0. */
const levelsOf = (root) => AVAILABLE_LEVELS - rootTile(root).L;

/** A root's grid level, L, and its tile in tileset.json: an implicit quadtree over its part of the Earth. */
export function implicitRoot(root) {
  const { L, bounds: { west, south, east, north } } = rootTile(root);
  return { L, tile: {
    boundingVolume: { region: [...[west, south, east, north].map((v) => (v / 180) * Math.PI), ...HEIGHTS] },
    geometricError: ROOT_ERROR / 2 ** L,
    refine: "REPLACE",
    content: { uri: `${root}/t/{level}/{x}/{y}.glb` },
    implicitTiling: { subdivisionScheme: "QUADTREE", subtreeLevels: SUBTREE_LEVELS, availableLevels: levelsOf(root), subtrees: { uri: `${root}/s/{level}/{x}/{y}.subtree` } },
  } };
}

const morton = (x, y) => {
  let m = 0;
  for (let b = 0; b < 16; b += 1) m += ((x >> b) & 1) * 2 ** (2 * b) + ((y >> b) & 1) * 2 ** (2 * b + 1);
  return m;
};

// The page of `root` at its level L0; avail and content: the tiles there are and those with a file, by their files' names (contentUri).
function subtreeBytes(avail, content, root, L0, sx, sy) {
  const nTile = (4 ** SUBTREE_LEVELS - 1) / 3;
  const tileBits = new Uint8Array(Math.ceil(nTile / 8));
  const contentBits = new Uint8Array(Math.ceil(nTile / 8));
  const childBits = new Uint8Array(Math.ceil(4 ** SUBTREE_LEVELS / 8));
  let [nt, nc, nk] = [0, 0, 0];
  for (let d = 0; d < SUBTREE_LEVELS; d += 1) {
    const L = L0 + d, above = nt;
    const off = (4 ** d - 1) / 3;
    for (let i = 0; i < 2 ** d; i += 1) {
      for (let j = 0; j < 2 ** d; j += 1) {
        const key = uriIn(root, "t", L, sx * 2 ** d + i, sy * 2 ** d + j);
        const bit = off + morton(i, j);
        if (avail.has(key)) (tileBits[bit >> 3] |= 1 << (bit & 7)), (nt += 1);
        if (content.has(key)) (contentBits[bit >> 3] |= 1 << (bit & 7)), (nc += 1);
      }
    }
    if (nt === above) break; // no tile stands without its parent
  }
  const children = [];
  const Lc = L0 + SUBTREE_LEVELS;
  if (Lc < levelsOf(root)) {
    for (let i = 0; i < 2 ** SUBTREE_LEVELS; i += 1) {
      for (let j = 0; j < 2 ** SUBTREE_LEVELS; j += 1) {
        const [ix, iy] = [sx * 2 ** SUBTREE_LEVELS + i, sy * 2 ** SUBTREE_LEVELS + j];
        if (avail.has(uriIn(root, "t", Lc, ix, iy))) {
          const bit = morton(i, j);
          childBits[bit >> 3] |= 1 << (bit & 7);
          nk += 1;
          children.push([Lc, ix, iy]);
        }
      }
    }
  }
  const views = [];
  const bufs = [];
  let at = 0;
  const pad8 = (n) => Math.ceil(n / 8) * 8;
  const entry = (bits, count, total) => {
    if (count === 0) return { constant: 0 };
    if (count === total) return { constant: 1 };
    const b = Buffer.alloc(pad8(bits.length));
    b.set(bits);
    views.push({ buffer: 0, byteOffset: at, byteLength: bits.length });
    bufs.push(b);
    at += b.length;
    return { bitstream: views.length - 1, availableCount: count };
  };
  const json = { tileAvailability: entry(tileBits, nt, nTile), contentAvailability: [entry(contentBits, nc, nTile)], childSubtreeAvailability: entry(childBits, nk, 4 ** SUBTREE_LEVELS) };
  if (views.length) Object.assign(json, { buffers: [{ byteLength: at }], bufferViews: views });
  let text = Buffer.from(JSON.stringify(json));
  text = Buffer.concat([text, Buffer.alloc(pad8(text.length) - text.length, 0x20)]);
  const body = Buffer.concat(bufs);
  const head = Buffer.alloc(24);
  head.writeUInt32LE(0x74627573, 0);
  head.writeUInt32LE(1, 4);
  head.writeBigUInt64LE(BigInt(text.length), 8);
  head.writeBigUInt64LE(BigInt(body.length), 16);
  return { bytes: Buffer.concat([head, text, body]), children };
}

/**
 * The world tree round the tiles (`alone: true`: a T4, T3 or T2 tile of a place with nothing finer, whole; `from`: a file to copy, in place of `glb`): writes, into an empty or new folder <out>, tileset.json, every tile's
 * GLB at its root's template and the subtree files (L0 for both hemispheres, L7,
 * L14; a widened band's roots, those there are tiles in, begin at L7). tiles: [{ L, x, y, glb (bytes) or openWater: true }] at tile levels T0..T4; metadata:
 * { water_level_m (left out: no water), level_vertical_tolerance_m [5], level_skirt_m [5],
 * draw_hysteresis_m, starts: [{ name, lat, lon, height_m, heading_deg }]
 * (at least one; the first is the default) }. block: this is the build of one
 * block, no world yet: it may have no start. Refused: a tile at no tile
 * level or given twice, a tile below T4 without its parent tile, a cell (T2)
 * without all four of its T1 and sixteen T0 tiles unless it stands alone, a T0 or T1 tile without
 * its cell, a tile with a water mask in a world without water_level_m,
 * missing or malformed metadata.
 */
export function writeWorld({ out, tiles, metadata, block = false }) {
  const m = metadata ?? {};
  const num = (v) => typeof v === "number" && Number.isFinite(v);
  // The water level: a number, or left out (format v3: no water drawn).
  const water = Object.hasOwn(m, "water_level_m");
  if (water && !num(m.water_level_m)) throw new Error(`world: water_level_m ${typeof m.water_level_m === "string" ? JSON.stringify(m.water_level_m) : String(m.water_level_m)} must be a number, or left out (no water)`);
  for (const k of ["level_vertical_tolerance_m", "level_skirt_m"]) if (!Array.isArray(m[k]) || m[k].length !== 5 || !m[k].every(num)) throw new Error(`world: ${k} must be five numbers (T0 to T4)`);
  if (!num(m.draw_hysteresis_m)) throw new Error("world: draw_hysteresis_m is required, a number");
  if (!Array.isArray(m.starts) || (m.starts.length === 0 && !block)) throw new Error("world: at least one start is required (the first is the default)");
  for (const s of m.starts) if (typeof s.name !== "string" || !s.name || ![s.lat, s.lon, s.height_m, s.heading_deg].every(num)) throw new Error(`world: start ${JSON.stringify(s)} needs a name, lat, lon, height_m and heading_deg`);
  const built = new Set(), alone = new Set();
  for (const t of tiles) {
    if (!(t.L >= 0 && t.L <= T_LEVELS[0])) throw new Error(`world: tile ${tileId(t.L, t.x, t.y)} is at no level (0 to ${T_LEVELS[0]})`);
    const id = tileId(t.L, t.x, t.y);
    if (built.has(id)) throw new Error(`world: tile ${id} given twice`);
    built.add(id);
    if (t.alone) alone.add(id);
  }
  const given = (c) => built.has(tileId(c.L, c.x, c.y));
  // Whether the tiles given leave no part of a tile unbuilt.
  const whole = (t) => given(t) && (t.L >= 16 || alone.has(tileId(t.L, t.x, t.y)) || childTiles(t.L, t.x, t.y).every(whole));
  for (const t of tiles) {
    const id = tileId(t.L, t.x, t.y);
    if (t.openWater) {
      if (!water) throw Error("world: open water " + id + " requires water_level_m");
      if (t.glb || !(m.level_skirt_m[18 - t.L] > 0)) throw Error("world: invalid open water " + id);
      if (!whole(t.L > 16 ? { L: 16, x: t.x >> (t.L - 16), y: t.y >> (t.L - 16) } : t))
        throw Error("world: incomplete open water footprint " + id);
    }
    if (t.L > 14) {
      const p = parentTile(t.L, t.x, t.y);
      if (!built.has(tileId(p.L, p.x, p.y))) throw new Error(`world: tile ${id} has no parent tile ${tileId(p.L, p.x, p.y)}`);
    }
    if (t.L === 16 && !t.alone) {
      const missing = childTiles(16, t.x, t.y).flatMap((c) => [c, ...childTiles(c.L, c.x, c.y)]).filter((c) => !built.has(tileId(c.L, c.x, c.y)));
      if (missing.length) throw new Error(`world: cell ${id} is not whole: ${missing.length} of its T1 and T0 tiles are missing (${missing.slice(0, 3).map((c) => tileId(c.L, c.x, c.y)).join(", ")}…)`);
    }
  }
  for (const t of tiles) {
    if (t.L < 14 && t.openWater) throw new Error(`world: tile ${tileId(t.L, t.x, t.y)} has no file, and only from level 14 on is that open water`);
    if (t.L < 14 || (t.L > 16 && !t.alone)) continue;
    const finer = t.L < 18 && childTiles(t.L, t.x, t.y).some(given);
    if (t.alone && (t.L > 16 || finer)) throw new Error(`world: tile ${tileId(t.L, t.x, t.y)} is not alone: only a T4, T3 or T2 tile with nothing finer can be`);
    if (!t.alone && !finer) throw new Error(`world: tile ${tileId(t.L, t.x, t.y)} has no cells and is not said to be alone`);
  }
  if (!tiles.some((t) => t.L === 16 || t.alone)) throw new Error("world: no built cell (no level-2 tile)");
  const avail = new Set(["w", "e"].map((root) => uriIn(root, "t", 0, 0, 0)));
  for (const t of tiles) for (let up = t; ; up = parentTile(up.L, up.x, up.y)) {
    avail.add(contentUri(up.L, up.x, up.y));
    if (isRoot(up.L, up.y)) break;
  }
  const files = new Set(tiles.filter((t) => !t.openWater).map((t) => contentUri(t.L, t.x, t.y)));
  const order = (a, b) => a.y - b.y || a.x - b.x;
  const bands = [...new Set(tiles.map((t) => rootOf(t.L, t.x, t.y).root))].filter((root) => root !== "w" && root !== "e").map(parseTileId).sort(order).map((t) => tileId(t.L, t.x, t.y));
  const roots = ["w", "e", ...bands];
  // A water mask only where the world has water.
  if (!water) for (const t of tiles) if (parseGlb(t.glb ?? readFileSync(t.from)).json.extensions?.EXT_structural_metadata?.propertyTextures !== undefined) throw new Error(`world: tile ${tileId(t.L, t.x, t.y)} carries a water mask, and the world has no water_level_m (no water)`);
  if (existsSync(out) && readdirSync(out).length) throw new Error(`world: ${out} already holds files: the world is written into an empty folder (never over another)`);
  mkdirSync(out, { recursive: true });
  const put = (rel, bytes) => {
    const file = join(out, rel);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, bytes);
  };
  for (const t of tiles) {
    if (t.openWater) continue;
    if (t.glb) { put(contentUri(t.L, t.x, t.y), t.glb); continue; }
    const file = join(out, contentUri(t.L, t.x, t.y));
    mkdirSync(dirname(file), { recursive: true });
    copyFileSync(t.from, file, constants.COPYFILE_FICLONE); // takes no room where the disk can share it
  }
  let subtrees = 0;
  for (const root of roots) {
    const queue = [[0, 0, 0]];
    while (queue.length) {
      const [L, sx, sy] = queue.shift();
      const { bytes, children } = subtreeBytes(avail, files, root, L, sx, sy);
      const path = uriIn(root, "s", L, sx, sy);
      put(path, bytes);
      // Clients only visit a subset. Check every page before publishing the
      // manifest, against the complete hierarchy validated above.
      const stored = readFileSync(join(out, path));
      if (!stored.equals(bytes)) throw new Error(`world: ${path} differs on readback`);
      const page = readSubtree(stored);
      const width = 2 ** SUBTREE_LEVELS;
      if (page.childSubtrees() !== children.length || children.some(([, i, j]) => !page.childSubtree(i % width, j % width))) {
        throw new Error(`world: ${path} has incorrect child availability`);
      }
      for (let d = 0; d < SUBTREE_LEVELS && L + d < levelsOf(root); d++) {
        const n = 2 ** d;
        for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
          const id = uriIn(root, "t", L + d, sx * n + i, sy * n + j);
          if (page.available(d, i, j) !== avail.has(id) || page.content(d, i, j) !== files.has(id)) {
            throw new Error(`world: ${path} has incorrect availability for ${id}`);
          }
        }
      }
      subtrees += 1;
      queue.push(...children);
    }
  }
  const arr5 = { type: "SCALAR", componentType: "FLOAT64", array: true, count: 5 };
  const f64s = { type: "SCALAR", componentType: "FLOAT64", array: true };
  const f64 = { type: "SCALAR", componentType: "FLOAT64" };
  const tileset = {
    asset: { version: "1.1", generator: "worldkit pipeline" },
    schema: { id: "worldkit_world", classes: { world: { properties: { format_version: { type: "SCALAR", componentType: "UINT16" }, water_level_m: f64, level_vertical_tolerance_m: arr5, level_skirt_m: arr5, draw_hysteresis_m: f64, starts_name: { type: "STRING", array: true }, starts_lat: f64s, starts_lon: f64s, starts_height_m: f64s, starts_heading_deg: f64s } } } },
    metadata: {
      class: "world",
      properties: {
        format_version: FORMAT_VERSION,
        ...(water ? { water_level_m: m.water_level_m } : {}),
        level_vertical_tolerance_m: m.level_vertical_tolerance_m,
        level_skirt_m: m.level_skirt_m,
        draw_hysteresis_m: m.draw_hysteresis_m,
        starts_name: m.starts.map((s) => s.name),
        starts_lat: m.starts.map((s) => s.lat),
        starts_lon: m.starts.map((s) => s.lon),
        starts_height_m: m.starts.map((s) => s.height_m),
        starts_heading_deg: m.starts.map((s) => s.heading_deg),
      },
    },
    geometricError: 2 * ROOT_ERROR,
    root: {
      boundingVolume: { region: [-Math.PI, -Math.PI / 2, Math.PI, Math.PI / 2, ...HEIGHTS] },
      geometricError: 2 * ROOT_ERROR,
      refine: "REPLACE",
      children: roots.map((root) => implicitRoot(root).tile),
    },
  };
  writeFileSync(join(out, "tileset.json"), `${JSON.stringify(tileset, null, 1)}\n`);
  return { tiles: tiles.length, subtrees };
}

/**
 * A read mesh's points (their indices in m.points) that are corners of more
 * than its skirts. A skirt is drawn from both sides and nothing else is
 * (docs/TILES3D_FORMAT.md): each of its triangles is there turned both ways.
 */
function solidPoints(m) {
  const solid = new Set();
  const standing = new Map(); // on a side's plane, a triangle's corners -> { turn: how many more are turned one way than the other, points }
  let base = 0;
  for (const { indices, q } of m.primitives) {
    for (let t = 0; t < indices.length; t += 3) {
      const corners = [0, 1, 2].map((k) => indices[t + k]);
      const onSide = [0, 2].some((axis) => [0, Q_MAX].includes(q[3 * corners[0] + axis]) && corners.every((v) => q[3 * v + axis] === q[3 * corners[0] + axis]));
      if (!onSide) {
        for (const v of corners) solid.add(base + v);
        continue;
      }
      const at = corners.map((v) => q.subarray(3 * v, 3 * v + 3).join());
      if (new Set(at).size < 3) continue; // no area: turned neither way
      const key = at.toSorted().join(" ");
      const triangle = standing.get(key) ?? { turn: 0, points: [] };
      triangle.turn += at.filter((p, k) => p < at[(k + 1) % 3]).length === 2 ? 1 : -1;
      triangle.points.push(...corners.map((v) => base + v));
      standing.set(key, triangle);
    }
    base += q.length / 3;
  }
  for (const { turn, points } of standing.values()) if (turn !== 0) for (const v of points) solid.add(v);
  return solid;
}

/**
 * How two tiles measure the side they share. from(one, q): where a point at q
 * on one's side lies on the other's. The same q, but where the grid widens:
 * there the wider tile has two neighbours, each along half of its side, and
 * the two round one point each to its own steps: slack(one): how many steps
 * of the other's their q may then differ. reach: the steps from a point that
 * still count as at it.
 */
function alongBoth(t, u) {
  const wide = new Map([t, u].map((tile) => [tile, span(tile.L, tile.y)]));
  const other = (one) => (one === t ? u : t);
  const ratio = (one) => wide.get(one) / wide.get(other(one));
  if (ratio(t) === 1) return { from: (_, q) => q, slack: () => 0, reach: 1 + 1e-7 };
  return {
    from: (one, q) => ((one.x * wide.get(one) - other(one).x * wide.get(other(one))) / wide.get(other(one))) * Q_MAX + q * ratio(one),
    // Half a step of each, and the half millimetre by which the build's line may lie off the true one (sideFractions).
    slack: (one) => (1 + ratio(one)) / 2 + (0.5 * Q_MAX) / (tileSizeM(other(one).L, other(one).y).W * 1000),
    reach: 2,
  };
}

/**
 * Points on a shared side that only one of two same-level neighbours puts
 * there (a T-junction): tiles [{ L, x, y, glb }], with the T2 tiles (grid
 * level 16) of the cells built: a cell is built where its T2 tile is given
 * (has content: docs/TILES3D_FORMAT.md, a cell is full). For each pair
 * sharing a side (a's east side or a's north side; where the grid widens, a
 * wider tile shares each half of one with a tile of its own), the ground's and water's
 * points on it compared by their position along the side (q; alongBoth), on the
 * stretches where the cells on both sides are built (docs/TILES3D_DECISIONS.md
 * D25): a side is max(1, 2^(16 - L)) stretches, one per cell along it (a T0
 * to T2 tile lies in one cell); a point within one 16-bit step of a cell line
 * lies on both stretches beside it, so a stretch's ends are on it. Beside a
 * cell not built a tile's side is the edge of the built world, not shared.
 * Returns [{ a, b, side: "east" | "north", only_a, only_b, apart, gap_mm }]
 * for the pairs that differ; apart: the points both have, but whose
 * ground, or whose water, stands further apart than the two tiles' height
 * rounding (half a step each); ground is held to the neighbour's water only
 * where neither kind is in both (land may end on a side: its top stands over
 * water that both tiles have, or, with no water on its side of the line, its
 * face comes down to the neighbour's, a point of it at the water); gap_mm: the largest height (mm) between the two at such
 * a point, or of an unpartnered point off the neighbour's side line, straight
 * between its points. Refused, by
 * tile: a tile with no built cell under it among the tiles given (for a T0
 * or T1 tile, its cell), and a point on a side lying over its own tile's
 * cells not built only (a tile's ground covers only its built cells). An open
 * water tile, which has no file, is its four corners at the level `water`.
 */
export function sideMismatches(tiles, water) {
  const built = new Set(tiles.flatMap((t) => (t.L === 16 ? [t] : t.alone ? tilesUnder(t.L, t.x, t.y, 16) : [])).map((t) => `${t.x}/${t.y}`));
  const isBuilt = ([cx, cy]) => built.has(`${cx}/${cy}`);
  // The cell along tile t's side at stretch j (west and east sides: j from
  // the north, as q runs; north and south sides: j from the west).
  const cellAt = (t, side, j) => {
    if (t.L >= 16) return [Math.floor(t.x / 2 ** (t.L - 16)), Math.floor(t.y / 2 ** (t.L - 16))];
    const k = 2 ** (16 - t.L);
    const [x0, y0] = [t.x * k, t.y * k];
    if (side === "west" || side === "east") return [side === "west" ? x0 : x0 + k - 1, y0 + k - 1 - j];
    return [x0 + j, side === "south" ? y0 : y0 + k - 1];
  };
  const stretchesOf = (L) => 2 ** Math.max(0, 16 - L);
  // The cell along a tile's side at q.
  const cellOn = (t, side, q) => {
    const k = stretchesOf(t.L);
    return cellAt(t, side, Math.min(k - 1, Math.floor((q * k) / Q_MAX)));
  };
  // The stretches a point at q lies on: one, or the two beside a cell line within one step of it.
  const stretchesAt = (q, k) => {
    const s = (q * k) / Q_MAX;
    const r = Math.round(s);
    if (Math.abs(s - r) * (Q_MAX / k) <= 1) return [r - 1, r].filter((j) => j >= 0 && j < k);
    return [Math.min(k - 1, Math.floor(s))];
  };
  // Per tile and side: q along the side -> the highest point there, h, the
  // highest of its ground and of its water, and every height there but the
  // skirts', solid (the foot of the face where land ends on the side shares
  // its top's q and lies below it; so does a skirt's bottom, which is no ground).
  const sides = new Map();
  const rounding = new Map(); // tile -> half its coarsest height step on a side
  for (const t of tiles) {
    const id = tileId(t.L, t.x, t.y);
    const k = stretchesOf(t.L);
    const cells = t.L >= 16 ? [cellAt(t, "north", 0)] : Array.from({ length: k * k }, (_, i) => [t.x * k + (i % k), t.y * k + Math.floor(i / k)]);
    if (!cells.some(isBuilt)) throw new Error(`tile ${id}: no built cell (a T2 tile) under it among the tiles given: the side check reads which cells are built from their T2 tiles, so give it the world's tiles at every level`);
    const s = { west: new Map(), east: new Map(), north: new Map(), south: new Map() };
    let step = 0;
    if (t.openWater) for (const side of Object.values(s)) for (const q of [0, Q_MAX]) side.set(q, { h: water, water, solid: [water] });
    else for (const m of readTile(t.glb ?? readFileSync(t.from), t).meshes()) {
      if (!CUT_ON_SIDES.has(m.kind)) continue;
      step = Math.max(step, m.scale[1]);
      const solid = solidPoints(m);
      for (const [i, p] of m.points.entries()) {
        const h = p.tile[1];
        const put = (side, q) => {
          const at = s[side].get(q) ?? { h: -Infinity, solid: [] };
          s[side].set(q, { ...at, h: Math.max(at.h, h), solid: solid.has(i) ? [...at.solid, h] : at.solid, [m.kind]: Math.max(at[m.kind] ?? -Infinity, h) });
        };
        if (p.q[0] === 0) put("west", p.q[2]);
        if (p.q[0] === Q_MAX) put("east", p.q[2]);
        if (p.q[2] === 0) put("north", p.q[0]);
        if (p.q[2] === Q_MAX) put("south", p.q[0]);
      }
    }
    rounding.set(id, step / 2);
    for (const [side, points] of Object.entries(s)) {
      for (const q of points.keys()) {
        const own = stretchesAt(q, k).map((j) => cellAt(t, side, j));
        if (!own.some(isBuilt)) throw new Error(`tile ${id}: a ground or water point on its ${side} side lies over cell 16/${own[0][0]}/${own[0][1]}, which is not built (no T2 tile): a tile's ground covers only its built cells (docs/TILES3D_FORMAT.md)`);
      }
    }
    sides.set(id, s);
  }
  // The gap an unpartnered point makes: its height off the neighbour's side
  // line (its points, straight between them in q), in mm; the largest of a side's.
  const lineAt = (B, q) => {
    const qs = [...B.keys()].sort((u, v) => u - v);
    let k = qs.findIndex((u) => u >= q);
    if (k < 0) k = qs.length - 1;
    if (k === 0 || qs[k] === q) return B.get(qs[k]).h;
    const [q0, q1] = [qs[k - 1], qs[k]];
    return B.get(q0).h + ((q - q0) / (q1 - q0)) * (B.get(q1).h - B.get(q0).h);
  };
  const found = [];
  for (const t of tiles) {
    const a = tileId(t.L, t.x, t.y);
    const beside = tilesBeside(t.L, t.x, t.y);
    for (const [side, us, mine, theirs] of [["east", beside.east, "east", "west"], ["north", beside.north, "north", "south"]]) for (const u of us) {
      const b = tileId(u.L, u.x, u.y);
      if (!sides.has(b)) continue;
      const along = alongBoth(t, u);
      // A point needs a partner where the cells on both sides of the stretch it lies on are built.
      const shared = (one, other, q, [mySide, itsSide]) => [-1, 1].some((way) => {
        const near = q + way * along.reach, there = along.from(one, near);
        return near >= 0 && near <= Q_MAX && there >= 0 && there <= Q_MAX && isBuilt(cellOn(one, mySide, near)) && isBuilt(cellOn(other, itsSide, there));
      });
      // The points of B, by its q, that q on A's side is: the same q, but for its rounding where one tile is wider than the other.
      const partners = (one, B, q) => {
        const there = along.from(one, q), slack = along.slack(one);
        return slack === 0 ? (B.has(there) ? [there] : []) : [...B.keys()].filter((p) => Math.abs(p - there) <= slack);
      };
      const gaps = (one, other, A, B, names) => [...A].filter(([q]) => !partners(one, B, q).length && shared(one, other, q, names)).map(([q, { h }]) => Math.abs(h - lineAt(B, along.from(one, q))) * 1000);
      const [A, B] = [sides.get(a)[mine], sides.get(b)[theirs]];
      const [ga, gb] = [gaps(t, u, A, B, [mine, theirs]), gaps(u, t, B, A, [theirs, mine])];
      const allowed = (rounding.get(a) + rounding.get(b)) * 1000 + 1e-6;
      const apart = [];
      for (const [q, m] of A) {
        const there = partners(t, B, q).map((p) => B.get(p));
        if (!there.length || !shared(t, u, q, [mine, theirs])) continue;
        const gap = Math.min(...there.map((n) => {
          const both = [...CUT_ON_SIDES].filter((kind) => kind in m && kind in n);
          return 1000 * (both.length ? Math.max(...both.map((kind) => Math.abs(m[kind] - n[kind]))) : Math.min(...("water" in m ? n : m).solid.map((h) => Math.abs(h - ("water" in m ? m : n).water))));
        }));
        if (gap > allowed) apart.push(gap);
      }
      if (ga.length || gb.length || apart.length) found.push({ a, b, side, only_a: ga.length, only_b: gb.length, apart: apart.length, gap_mm: Math.round(Math.max(...ga, ...gb, ...apart) * 1000) / 1000 });
    }
  }
  return found;
}

