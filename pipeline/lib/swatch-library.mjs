// The swatch texture library (docs/LOOKS.md, Textures): one texture set
// per wall swatch of pipeline/kit/palette.json, in the game's folder
// assets/textures/swatches/<id>/, installed from the asset repository (basecolor.png, normal.png, roughness.png,
// all 1024² tileable; texture.json { format, version, swatch, tile_m,
// roughness_mean }; dial.json, the dial's record). The build reads it to
// know which swatches are drawn textured, and the materials it adds to the
// tiles (tileMaterials); the game draws the maps. Glass and frame swatches
// have no set: they are drawn flat. Failing closed, naming the swatch and
// the file.

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { inflateSync } from "node:zlib";

export const SWATCH_DIR = new URL("../../assets/textures/swatches/", import.meta.url);
export const SWATCH_MAPS = Object.freeze(["basecolor", "normal", "roughness"]);
export const SWATCH_TEXTURE_FORMAT = "worldkit/swatch-texture";
export const MAP_SIZE = 1024;
// The roughness the game draws is the map's, as it is; a tile's factor (the
// palette's) and the map's mean may differ by this much (the dial's clamp
// moves the mean a little: brick.0 0.899 against 0.9).
export const ROUGHNESS_TOLERANCE = 0.01;
// How far the measured mean of roughness.png may lie from texture.json's
// roughness_mean (its record, rounded to 0.001).
const MEAN_RECORD = 0.002;
// Glass and frames carry their colour on vertices. The player combines it
// with a shared finish instead of a dedicated set for each colour.
export const FLAT_SWATCH_MATERIALS = Object.freeze(["glass", "frame"]);

/** The tiles' material name of a textured swatch. */
export const swatchMaterial = (id) => `swatch_${id}`;

/**
 * A PNG's pixels: { width, height, channels, data (Uint8Array, rows top to
 * bottom) } for 8-bit grey, RGB or RGBA without interlace; anything else
 * refused, naming `where`.
 */
export function readPng(bytes, where) {
  const buf = Buffer.from(bytes.buffer ?? bytes, bytes.byteOffset ?? 0, bytes.byteLength ?? bytes.length);
  const SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10];
  if (buf.length < 33 || SIGNATURE.some((b, k) => buf[k] !== b)) throw new Error(`${where}: not a PNG`);
  let at = 8;
  let header = null;
  const idat = [];
  for (;;) {
    if (at + 8 > buf.length) throw new Error(`${where}: truncated (no IEND)`);
    const len = buf.readUInt32BE(at);
    const type = buf.toString("ascii", at + 4, at + 8);
    const data = buf.subarray(at + 8, at + 8 + len);
    if (data.length !== len) throw new Error(`${where}: chunk ${type} truncated`);
    if (type === "IHDR") header = { width: data.readUInt32BE(0), height: data.readUInt32BE(4), depth: data[8], ctype: data[9], interlace: data[12] };
    else if (type === "IDAT") idat.push(data);
    else if (type === "IEND") break;
    at += 12 + len;
  }
  if (!header) throw new Error(`${where}: no IHDR`);
  const channels = { 0: 1, 2: 3, 6: 4 }[header.ctype];
  if (header.depth !== 8 || !channels || header.interlace !== 0) throw new Error(`${where}: bit depth ${header.depth}, colour type ${header.ctype}, interlace ${header.interlace}: not 8-bit grey, RGB or RGBA without interlace`);
  const { width, height } = header;
  const raw = inflateSync(Buffer.concat(idat));
  const stride = width * channels;
  if (raw.length !== height * (stride + 1)) throw new Error(`${where}: ${raw.length} bytes of image data, not ${height} rows of ${stride + 1}`);
  const data = new Uint8Array(height * stride);
  for (let y = 0; y < height; y += 1) {
    const filter = raw[y * (stride + 1)];
    const row = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    const out = y * stride;
    const up = out - stride;
    for (let i = 0; i < stride; i += 1) {
      const a = i >= channels ? data[out + i - channels] : 0;
      const b = y > 0 ? data[up + i] : 0;
      const c = i >= channels && y > 0 ? data[up + i - channels] : 0;
      let pred;
      if (filter === 0) pred = 0;
      else if (filter === 1) pred = a;
      else if (filter === 2) pred = b;
      else if (filter === 3) pred = (a + b) >> 1;
      else if (filter === 4) {
        const p = a + b - c;
        const [pa, pb, pc] = [Math.abs(p - a), Math.abs(p - b), Math.abs(p - c)];
        pred = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      } else throw new Error(`${where}: row ${y} has filter ${filter}, not 0 to 4`);
      data[out + i] = (row[i] + pred) & 255;
    }
  }
  return { width, height, channels, data };
}

/**
 * The library at `dir` for `palette`: a Map from each textured swatch's id
 * to { tile_m, roughness_mean }. Every swatch whose material is not glass
 * or frame must have a whole set; a set for a flat swatch, or for no
 * swatch, is refused; texture.json must name its swatch, a tile size in
 * metres and a roughness mean within ROUGHNESS_TOLERANCE of the palette's.
 * With `pixels`, each map is read: 1024 × 1024 (each side a multiple of 4),
 * the roughness map 8-bit grey and its measured mean (/255) texture.json's.
 */
export function readSwatchLibrary(palette, dir = SWATCH_DIR, { pixels = false } = {}) {
  const root = dir instanceof URL ? fileURLToPath(dir) : dir;
  // Shared finishes use the same maps and validation without adding building colour choices.
  const sets = [...palette.swatches, ...(palette.finishes ?? [])];
  const byId = new Map(sets.map((s) => [s.id, s]));
  const library = new Map();
  if (!existsSync(root)) throw new Error(`${root}: no texture sets (node tools/world-assets.mjs install puts the pinned ones there; docs/LOOKS.md, Textures)`);
  for (const name of readdirSync(root, { withFileTypes: true })) {
    if (!name.isDirectory()) continue;
    const s = byId.get(name.name);
    if (!s) throw new Error(`${join(root, name.name)}: ${name.name}: a texture set for no swatch of the palette`);
    if (FLAT_SWATCH_MATERIALS.includes(s.material)) throw new Error(`${join(root, name.name)}: ${name.name}: a texture set for a swatch drawn flat (glass and frame)`);
  }
  for (const s of sets) {
    if (FLAT_SWATCH_MATERIALS.includes(s.material)) continue;
    const setDir = join(root, s.id);
    const file = join(setDir, "texture.json");
    if (!existsSync(file)) throw new Error(`swatch ${s.id} has no texture set: no ${file} (every swatch but glass and frame is drawn textured: docs/LOOKS.md, Textures)`);
    let t;
    try {
      t = JSON.parse(readFileSync(file, "utf8"));
    } catch (error) {
      throw new Error(`${file}: not JSON (${error.message})`);
    }
    if (t?.format !== SWATCH_TEXTURE_FORMAT || t.version !== 1) throw new Error(`${file}: not a ${SWATCH_TEXTURE_FORMAT} of version 1`);
    if (t.swatch !== s.id) throw new Error(`${file}: names swatch ${t.swatch}, not ${s.id}`);
    if (!(typeof t.tile_m === "number" && t.tile_m > 0 && Number.isFinite(t.tile_m))) throw new Error(`${file}: tile_m ${t.tile_m} is not a size in metres (the real-world width and height one tile of the maps covers)`);
    if (!(typeof t.roughness_mean === "number" && Math.abs(t.roughness_mean - s.roughness) <= ROUGHNESS_TOLERANCE)) throw new Error(`${file}: roughness_mean ${t.roughness_mean} is not the palette's ${s.roughness} within ${ROUGHNESS_TOLERANCE}`);
    for (const map of SWATCH_MAPS) {
      const path = join(setDir, `${map}.png`);
      if (!existsSync(path)) throw new Error(`swatch ${s.id}: no ${path}`);
      if (!pixels) continue;
      const where = `${s.id}/${map}.png`;
      const img = readPng(readFileSync(path), where);
      // Block compression works in 4 × 4 texels; another side is padded and
      // slides the texture on its wall (docs/LOOKS.md, Textures).
      if (img.width % 4 || img.height % 4) throw new Error(`${where}: ${img.width} × ${img.height}, a side not a multiple of 4 (block compression pads it and slides the texture)`);
      if (img.width !== MAP_SIZE || img.height !== MAP_SIZE) throw new Error(`${where}: ${img.width} × ${img.height}, not ${MAP_SIZE} × ${MAP_SIZE}`);
      if (map === "roughness") {
        if (img.channels !== 1) throw new Error(`${where}: ${img.channels} channels, not 8-bit grey (the roughness map is imported lossless, one byte a texel)`);
        let sum = 0;
        for (let i = 0; i < img.data.length; i += img.channels) sum += img.data[i];
        const mean = sum / (img.data.length / img.channels) / 255;
        if (Math.abs(mean - t.roughness_mean) > MEAN_RECORD) throw new Error(`${where}: its mean ${mean.toFixed(4)} is not texture.json's roughness_mean ${t.roughness_mean} (a roughness map is drawn as it is: white rough, black smooth)`);
      }
    }
    library.set(s.id, { tile_m: t.tile_m, roughness_mean: t.roughness_mean });
  }
  return library;
}

/**
 * The tiles' materials (docs/TILES3D_FORMAT.md, Materials): the game's
 * table (assets/materials.json's `materials`) and one material per textured
 * swatch, `swatch_<id>`, in the palette's colour (0 to 1, sRGB), roughness
 * and metallic. A game material naming a `swatch` (building: the plain
 * boxes, drawn in massing.default's set) must have that swatch's colour (to
 * the byte) and roughness, and the swatch a set.
 */
export function tileMaterials(gameMaterials, palette, library) {
  const out = structuredClone(gameMaterials);
  for (const s of palette.swatches) {
    if (!library.has(s.id)) continue;
    out[swatchMaterial(s.id)] = { colour: [1, 3, 5].map((k) => Number.parseInt(s.colour.slice(k, k + 2), 16) / 255), roughness: s.roughness, metallic: s.metallic, swatch: s.id };
  }
  for (const [name, m] of Object.entries(gameMaterials)) {
    if (m.swatch === undefined) continue;
    const s = palette.swatches.find((x) => x.id === m.swatch);
    if (!s || !library.has(s.id)) throw new Error(`assets/materials.json: ${name} names swatch ${m.swatch}, which has no texture set`);
    const bytes = m.colour.map((c) => Math.round(c * 255).toString(16).padStart(2, "0")).join("");
    if (`#${bytes}` !== s.colour) throw new Error(`assets/materials.json: ${name} is drawn in ${s.id}'s texture set: its colour #${bytes} is not the palette's ${s.colour}`);
    if (m.roughness !== s.roughness || m.metallic !== s.metallic) throw new Error(`assets/materials.json: ${name} is drawn in ${s.id}'s texture set: its roughness ${m.roughness} is not the palette's ${s.roughness}${m.metallic !== s.metallic ? ` (metallic ${m.metallic}, the palette's ${s.metallic})` : ""}`);
  }
  return out;
}
