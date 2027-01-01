// Heights and water for any place on Earth: the Copernicus DEM GLO-90 (docs/BARE_LAND.md), one file a degree,
// each with a water mask. Its heights are EGM2008, its positions WGS 84. A degree without a file is open sea.
//
// The samples of all files lie on one lattice: 1,200 rows a degree, and on each row as many columns a degree
// as its latitude has, so a place on the line between two files has one height, whichever tile asks.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { inflateSync } from "node:zlib";

import { meanOver } from "./mean-over.mjs";
import { TAG, readField } from "./terrain-raster.mjs";
import { invariant } from "./util.mjs";

export const VERTICAL = "EGM2008";
const ROWS = 1200;
const SEA = 1; // the mask's values: 0 land, 1 sea, 2 lake, 3 river
const DEFLATE = 8;

/** A degree's name in the data, by its south-west corner. */
export function degreeName(lon, lat) {
  const two = (v, n, [plus, minus]) => (v < 0 ? minus : plus) + String(Math.abs(v)).padStart(n, "0") + "_00";
  return `Copernicus_DSM_COG_30_${two(lat, 2, "NS")}_${two(lon, 3, "EW")}_DEM`;
}
/** The files of a degree: [path in the store, name here]. */
export const degreeFiles = (name) => [[`${name}/${name}.tif`, `${name}.tif`], [`${name}/AUXFILES/${name.replace(/_DEM$/u, "_WBM")}.tif`, `${name}.water.tif`]];

/** One band of a tiled, deflated TIFF: { width, height, left, top (the first sample's), values }. */
export const readPacked = (path) => unpack(readFileSync(path), path);

/** Where the smallest copy in such a file ends: with this much of the file, `unpack` can read that copy. */
export function smallestEnds(file, path) {
  const { view, little, fields } = lastOf(file, path), list = (tag) => readField(view, little, fields.get(tag));
  const counts = list(TAG.tileByteCounts);
  return Math.max(...list(TAG.tileOffsets).map((at, k) => at + counts[k]));
}
// The last directory of a TIFF is that of its smallest copy: its fields, each by where it lies.
function lastOf(file, path) {
  const view = new DataView(file.buffer, file.byteOffset, file.byteLength), little = file.toString("ascii", 0, 2) === "II";
  invariant(view.getUint16(2, little) === 42, `${path} is not a classic TIFF`);
  for (let ifd = view.getUint32(4, little); ;) {
    const fields = new Map(), count = view.getUint16(ifd, little);
    for (let k = 0; k < count; k += 1) fields.set(view.getUint16(ifd + 2 + 12 * k, little), ifd + 2 + 12 * k);
    const next = view.getUint32(ifd + 2 + 12 * count, little);
    if (!next) return { view, little, fields };
    ifd = next;
  }
}

/** The samples of a TIFF's largest copy, or with `smallest` of its smallest, which says no place. */
export function unpack(file, path, { smallest = false } = {}) {
  const view = new DataView(file.buffer, file.byteOffset, file.byteLength);
  const little = file.toString("ascii", 0, 2) === "II";
  invariant((little || file.toString("ascii", 0, 2) === "MM") && view.getUint16(2, little) === 42, `${path} is not a classic TIFF`);
  const fields = new Map();
  if (smallest) for (const [tag, at] of lastOf(file, path).fields) fields.set(tag, readField(view, little, at));
  else {
    const ifd = view.getUint32(4, little);
    for (let k = 0; k < view.getUint16(ifd, little); k += 1) fields.set(view.getUint16(ifd + 2 + 12 * k, little), readField(view, little, ifd + 2 + 12 * k));
  }
  const one = (tag, otherwise) => fields.get(tag)?.[0] ?? otherwise;
  const [width, height, across, down] = [TAG.width, TAG.height, TAG.tileWidth, TAG.tileHeight].map((tag) => one(tag));
  const size = one(TAG.bitsPerSample) / 8, predictor = one(TAG.predictor, 1);
  const float = one(TAG.sampleFormat, 1) === 3;
  invariant(across && down && one(TAG.compression) === DEFLATE && one(TAG.samplesPerPixel, 1) === 1, `${path}: only a tiled, deflated TIFF of one band is read`);
  invariant(float ? size === 4 && predictor === 3 : size === 1 && predictor <= 2, `${path}: ${size * 8} bits with predictor ${predictor} is not read`);
  const keys = fields.get(TAG.geoKeyDirectory) ?? [], key = (id) => { for (let k = 4; k < keys.length; k += 4) if (keys[k] === id) return keys[k + 3]; return null; };
  invariant(smallest || key(2048) === 4326 && key(1025) === 2, `${path}: only WGS 84 with a place for each sample is read`);
  const values = float ? new Float32Array(width * height) : new Uint8Array(width * height);
  const columns = Math.ceil(width / across), word = new DataView(new ArrayBuffer(4));
  fields.get(TAG.tileOffsets).forEach((offset, block) => {
    const rows = inflateSync(file.subarray(offset, offset + fields.get(TAG.tileByteCounts)[block])), stride = across * size;
    invariant(rows.length === stride * down, `${path}: block ${block} holds ${rows.length} bytes, not ${stride * down}`);
    const [x0, y0] = [(block % columns) * across, Math.floor(block / columns) * down];
    for (let j = 0; j < down && y0 + j < height; j += 1) {
      const at = j * stride, out = (y0 + j) * width + x0, n = Math.min(across, width - x0);
      if (predictor > 1) for (let k = 1; k < stride; k += 1) rows[at + k] = (rows[at + k] + rows[at + k - 1]) & 255;
      for (let i = 0; i < n; i += 1) {
        if (!float) { values[out + i] = rows[at + i]; continue; }
        // The predictor keeps the four bytes of all numbers of a row apart, the highest first.
        for (let b = 0; b < 4; b += 1) word.setUint8(b, rows[at + b * across + i]);
        values[out + i] = word.getFloat32(0);
      }
    }
  });
  const [, , , left, top] = fields.get(TAG.tiepoint) ?? [];
  return { width, height, left, top, values };
}

/** dir: the folder with the files of every degree asked for; known: a Set of the names of all there are. */
export function openWorldTerrain(dir, known) {
  const open = new Map(), MOST = 12;
  const degree = (lon, lat) => {
    const name = degreeName(((lon + 540) % 360) - 180, lat);
    let found = open.get(name);
    if (found === undefined) {
      found = null;
      if (known.has(name)) {
        const [heights, water] = degreeFiles(name).map(([, file]) => { const path = join(dir, file); invariant(existsSync(path), `${path} is missing`); return readPacked(path); });
        invariant(heights.height === ROWS && water.width === heights.width && water.height === ROWS && [heights, water].every((r) => Math.hypot(r.left - (((lon + 540) % 360) - 180), r.top - lat - 1) < 1e-6), `${name}: not the degree its name says`);
        for (const h of heights.values) invariant(h > -1000 && h < 9000, `${name}: a height of ${h} m`);
        found = { width: heights.width, heights: heights.values, water: water.values };
      }
      open.set(name, found);
      if (open.size > MOST) open.delete(open.keys().next().value);
    }
    return found;
  };
  // A row of the lattice, counted from the north pole, at a longitude: its height and how much of it is sea.
  const onRow = (row, lon, out) => {
    const lat = 89 - Math.floor(row / ROWS), west = Math.floor(lon), d = degree(west, lat), r = row % ROWS;
    const u = (lon - west) * (d?.width ?? 1), c = Math.floor(u), f = u - c;
    const a = d ? r * d.width + c : 0;
    let b = a + 1, e = d;
    if (d && c + 1 === d.width) { e = degree(west + 1, lat); b = r * (e?.width ?? 0); }
    const near = f < 0.5 ? [d, a] : [e, b];
    out.height = (d ? d.heights[a] : 0) * (1 - f) + (e && f ? e.heights[b] * f : 0);
    out.water = near[0] ? near[0].water[near[1]] : SEA;
  };
  const [n, s] = [{}, {}], own = {};
  const mean = meanOver((row, column) => {
    onRow(row, column / ROWS - 180, own);
    return [own.height, own.water === SEA ? 1 : 0];
  }, ROWS, 0);
  return {
    mean,
    /** { height (m), water: 0 none, 1 sea, 2 lake, 3 river (the nearest sample's) } at a place. */
    at(lon, lat) {
      const v = (90 - lat) * ROWS, near = Math.abs(v - Math.round(v)) < 1e-7 ? Math.round(v) : v, row = Math.floor(near), f = near - row;
      onRow(row, lon, n);
      if (f) onRow(row + 1, lon, s);
      return { height: f ? n.height * (1 - f) + s.height * f : n.height, water: f < 0.5 ? n.water : s.water };
    },
  };
}
