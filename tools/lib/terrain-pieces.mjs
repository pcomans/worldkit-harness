// A terrain export too large for one request, fetched in pieces and
// joined (docs/FETCH.md, Terrain, Pieces): each piece is an export of a
// block of rows and columns on the one pixel grid of the whole request
// (fetch-plan.mjs terrainPieces), each sharing its first row and its first
// column with the pieces before it. Joining compares those shared pixels
// (the same pixels exported twice must agree) and writes one float32
// GeoTIFF in the form the pipeline reads (pipeline/lib/terrain-raster.mjs):
// classic TIFF, uncompressed, strips, ModelPixelScale + ModelTiepoint,
// PixelIsArea, EPSG:4326. Nothing is resampled.

import { writeFileSync } from "node:fs";

import { readTerrainGrid } from "../../pipeline/lib/terrain-raster.mjs";
import { invariant } from "../../pipeline/lib/util.mjs";

// The value written for a missing pixel, and named in GDAL_NODATA; the
// value every export is asked to write for its no data (fetch-plan.mjs,
// noData=). The 3DEP service states no no-data value of its own (neither
// its description nor a raster's info carries one, read 2026-11-26), and
// asked without one it writes its no data as 0.0 and declares nothing. It
// is the 1 m survey tiles' own declared no-data value (GDAL_NODATA
// -999999, read from a tile 2026-11-26) and lies outside any elevation on
// Earth, so no real value is ever taken for it.
export const NO_DATA = -999999;
// Two exports of the same pixel must agree to within this (metres). They
// are not always bit for bit equal: the service resamples each export on
// its own, and the same pixel exported twice has come back up to 0.2 mm
// apart (a city place, 3 pieces, 2026-11-21 and 2026-11-26) and 0.7 mm
// apart (a place of 100 cells, 36 pieces, 75,515 shared pixels,
// 2026-11-26); small cuts round one seam agreed to 6e-7 m. A real fault
// (a piece off its grid, another survey's raster) moves a pixel by far
// more; this lets the service's own sub-millimetre resampling through.
export const SEAM_LIMIT_M = 0.001;
const ROWS_PER_STRIP = 16;

// A piece as the messages name it.
export const pieceName = (piece, k, count) => `terrain piece ${k + 1} of ${count} (rows ${piece.row} to ${piece.row + piece.height - 1}, columns ${piece.col} to ${piece.col + piece.width - 1})`;

/**
 * Joins piece GeoTIFFs (paths, in the order terrainRequest's pieces plan
 * them: row by row from the north-west) into one GeoTIFF at `path` of the
 * whole request's size. Returns { width, height, seams: [{ piece,
 * compared, missing_mismatch, max_difference_m }] }: for each piece after
 * the first, its shared pixels compared with those already joined. Throws
 * where a piece is not the size asked for, not on the first piece's grid,
 * or disagrees on a shared pixel.
 */
export function joinPieces(path, piecePaths, terrain) {
  const { width, height, pieces } = terrain;
  const values = new Float32Array(width * height).fill(NO_DATA);
  const seams = [];
  let left = null;
  let top = null;
  let dx = null;
  let dy = null;
  for (const [k, piece] of pieces.entries()) {
    const name = pieceName(piece, k, pieces.length);
    const grid = readTerrainGrid(piecePaths[k]);
    invariant(grid.width === piece.width && grid.height === piece.height, `${name}: ${grid.width} × ${grid.height} px, ${piece.width} × ${piece.height} were asked for`);
    if (k === 0) {
      invariant(piece.row === 0 && piece.col === 0, `${name}: the first piece is not the north-west one`);
      [left, top, dx, dy] = [grid.left, grid.top, grid.dx, grid.dy];
    }
    // On the whole's grid: its corner whole pixels from the first piece's.
    const off = Math.max(Math.abs(grid.left - (left + piece.col * dx)) / dx, Math.abs(grid.top - (top - piece.row * dy)) / dy);
    invariant(off < 0.01 && Math.abs(grid.dx - dx) / dx < 1e-6 && Math.abs(grid.dy - dy) / dy < 1e-6, `${name} is not on the first piece's pixel grid (${off.toFixed(3)} px off)`);
    let compared = 0;
    let mismatch = 0;
    let worst = 0;
    for (let r = 0; r < piece.height; r += 1) {
      for (let c = 0; c < piece.width; c += 1) {
        const v = grid.value(c, r);
        const at = (piece.row + r) * width + piece.col + c;
        // Its first row (below a piece) and first column (beside one): joined already.
        if ((r === 0 && piece.row > 0) || (c === 0 && piece.col > 0)) {
          const before = values[at] === NO_DATA ? null : values[at];
          if (before == null || v == null) {
            if ((before == null) !== (v == null)) mismatch += 1;
          } else {
            compared += 1;
            worst = Math.max(worst, Math.abs(before - v));
          }
          continue;
        }
        values[at] = v ?? NO_DATA;
      }
    }
    if (k > 0) {
      seams.push({ piece: k, compared, missing_mismatch: mismatch, max_difference_m: Number(worst.toFixed(4)) });
      invariant(worst <= SEAM_LIMIT_M && mismatch === 0, `${name} disagrees with the pieces before it on the pixels they share: ${compared} pixels compared, largest difference ${worst.toFixed(4)} m, ${mismatch} missing in one only`);
    }
  }
  writeGeoTiff(path, { width, height, left, top, dx, dy, values });
  return { width, height, seams };
}

// Writes a classic little-endian float32 GeoTIFF in strips: { width,
// height, left, top, dx, dy (degrees, PixelIsArea), values (Float32Array,
// row by row from the north-west, NO_DATA where missing) }; noData: the
// value named in GDAL_NODATA (null: no tag, as an export asked without
// one comes; for tests).
export function writeGeoTiff(path, grid, { noData = NO_DATA } = {}) {
  writeFileSync(path, geoTiff(grid, noData));
}

function geoTiff({ width, height, left, top, dx, dy, values }, noData) {
  const strips = Math.ceil(height / ROWS_PER_STRIP);
  const stripBytes = Array.from({ length: strips }, (_, k) => Math.min(ROWS_PER_STRIP, height - k * ROWS_PER_STRIP) * width * 4);
  const offsets = new Array(strips).fill(0);
  const entries = [
    [256, 4, [width]],
    [257, 4, [height]],
    [258, 3, [32]],
    [259, 3, [1]],
    [262, 3, [1]],
    [273, 4, offsets],
    [277, 3, [1]],
    [278, 4, [ROWS_PER_STRIP]],
    [279, 4, stripBytes],
    [339, 3, [3]],
    [33550, 12, [dx, dy, 0]],
    [33922, 12, [0, 0, 0, left, top, 0]],
    // GTModelType geographic, GTRasterType PixelIsArea, GeographicType EPSG:4326.
    [34735, 3, [1, 1, 0, 3, 1024, 0, 1, 2, 1025, 0, 1, 1, 2048, 0, 1, 4326]],
    ...(noData == null ? [] : [[42113, 2, `${noData}\0`]]),
  ];
  const size = { 2: 1, 3: 2, 4: 4, 12: 8 };
  const count = (type, v) => (type === 2 ? Buffer.byteLength(v, "latin1") : v.length);
  let extra = 8 + 2 + entries.length * 12 + 4;
  const layout = entries.map(([tag, type, v]) => {
    const bytes = count(type, v) * size[type];
    const at = bytes > 4 ? extra : null;
    if (at != null) extra += bytes + (bytes % 2);
    return { tag, type, v, at };
  });
  let dataAt = extra;
  for (let k = 0; k < strips; k += 1) {
    offsets[k] = dataAt;
    dataAt += stripBytes[k];
  }
  const buffer = Buffer.alloc(dataAt);
  buffer.write("II", 0, "ascii");
  buffer.writeUInt16LE(42, 2);
  buffer.writeUInt32LE(8, 4);
  buffer.writeUInt16LE(entries.length, 8);
  const put = (at, type, v) => {
    if (type === 2) return buffer.write(v, at, "latin1");
    return v.forEach((x, k) => {
      if (type === 3) buffer.writeUInt16LE(x, at + k * 2);
      else if (type === 4) buffer.writeUInt32LE(x, at + k * 4);
      else buffer.writeDoubleLE(x, at + k * 8);
    });
  };
  layout.forEach(({ tag, type, v, at }, k) => {
    const entry = 10 + k * 12;
    buffer.writeUInt16LE(tag, entry);
    buffer.writeUInt16LE(type, entry + 2);
    buffer.writeUInt32LE(count(type, v), entry + 4);
    if (at == null) put(entry + 8, type, v);
    else {
      buffer.writeUInt32LE(at, entry + 8);
      put(at, type, v);
    }
  });
  buffer.writeUInt32LE(0, 10 + entries.length * 12);
  Buffer.from(values.buffer, values.byteOffset, values.byteLength).copy(buffer, offsets[0]);
  return buffer;
}
