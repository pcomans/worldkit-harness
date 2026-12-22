// Writes the synthetic place's elevation raster: a float32 GeoTIFF in lon/lat,
// in the form pipeline/lib/terrain-raster.mjs reads (strips, GDAL_NODATA).
// The surface is an analytic function of plan metres, so tests know the
// ground exactly.

import { writeFileSync } from "node:fs";

import { createProjection } from "../../../pipeline/lib/projection.mjs";
import { ORIGIN } from "./place.mjs";

// The synthetic place's raster: its footprint in plan metres around the
// origin, and its pixel size.
export const SYNTHETIC_EXTENT = Object.freeze({ halfEastM: 160, halfNorthM: 140, pixelM: 2 });
const ROWS_PER_STRIP = 16;
const TILE_SIZE = 32;
export const NO_DATA = -9999;

// A 25 % east-rising slope (steeper than most streets) with a gentle north tilt.
export function slope(east, north) {
  return 40 + 0.25 * east + 0.1 * north;
}

// The slope plus a round hill, so the ground is not one plane.
export function hill(east, north) {
  return slope(east, north) + 6 * Math.exp(-((east - 30) ** 2 + (north + 20) ** 2) / (2 * 30 ** 2));
}

// Writes a strip-organised raster by default, or 32 × 32 tiles with
// { tiled: true }; PixelIsPoint georeferencing with { pixelIsPoint: true }.
// `elevation` may return NO_DATA to leave a hole. `origin` and `extent`
// default to the synthetic place's.
export function writeTerrain(path, elevation, { tiled = false, pixelIsPoint = false, origin = ORIGIN, extent = SYNTHETIC_EXTENT } = {}) {
  const projection = createProjection(origin);
  const { halfEastM, halfNorthM, pixelM } = extent;
  const width = Math.round((2 * halfEastM) / pixelM);
  const height = Math.round((2 * halfNorthM) / pixelM);
  const [left, top] = projection.toLonLat([-halfEastM, halfNorthM]);
  const [right, bottom] = projection.toLonLat([halfEastM, -halfNorthM]);
  const dx = (right - left) / width;
  const dy = (top - bottom) / height;

  // Blocks in file order. Strips are full width and the last may be short;
  // tiles are always whole, padded past the raster edge.
  const blockWidth = tiled ? TILE_SIZE : width;
  const blockHeight = tiled ? TILE_SIZE : ROWS_PER_STRIP;
  const blocks = [];
  for (let row = 0; row < height; row += blockHeight) {
    for (let column = 0; column < width; column += blockWidth) {
      blocks.push({ column, row, rows: tiled ? blockHeight : Math.min(blockHeight, height - row) });
    }
  }
  const blockBytes = blocks.map((block) => block.rows * blockWidth * 4);
  const offsets = new Array(blocks.length).fill(0);
  const entries = [
    [256, 4, [width]],
    [257, 4, [height]],
    [258, 3, [32]],
    [259, 3, [1]],
    [262, 3, [1]],
    ...(tiled
      ? [[322, 4, [TILE_SIZE]], [323, 4, [TILE_SIZE]], [324, 4, offsets], [325, 4, blockBytes]]
      : [[273, 4, offsets], [278, 4, [ROWS_PER_STRIP]], [279, 4, blockBytes]]),
    [277, 3, [1]],
    [339, 3, [3]],
    [33550, 12, [dx, dy, 0]],
    // PixelIsPoint ties the first pixel's centre; PixelIsArea its corner.
    [33922, 12, pixelIsPoint ? [0, 0, 0, left + dx / 2, top - dy / 2, 0] : [0, 0, 0, left, top, 0]],
    // GTModelType geographic, GTRasterType, GeographicType EPSG:4326.
    [34735, 3, [1, 1, 0, 3, 1024, 0, 1, 2, 1025, 0, 1, pixelIsPoint ? 2 : 1, 2048, 0, 1, 4326]],
    [42113, 2, `${NO_DATA}\0`],
  ].sort((a, b) => a[0] - b[0]);
  const size = { 2: 1, 3: 2, 4: 4, 12: 8 };
  let extra = 8 + 2 + entries.length * 12 + 4;
  const layout = entries.map(([tag, type, values]) => {
    const bytes = values.length * size[type];
    const offset = bytes > 4 ? extra : null;
    if (offset != null) extra += bytes + (bytes % 2);
    return { tag, type, values, offset };
  });
  let dataAt = extra;
  blocks.forEach((_, index) => {
    offsets[index] = dataAt;
    dataAt += blockBytes[index];
  });
  const buffer = Buffer.alloc(dataAt);

  buffer.write("II", 0, "ascii");
  buffer.writeUInt16LE(42, 2);
  buffer.writeUInt32LE(8, 4);
  buffer.writeUInt16LE(entries.length, 8);
  const writeValues = (at, type, values) => {
    if (type === 2) buffer.write(values, at, "latin1");
    else values.forEach((value, index) => {
      if (type === 3) buffer.writeUInt16LE(value, at + index * 2);
      else if (type === 4) buffer.writeUInt32LE(value, at + index * 4);
      else buffer.writeDoubleLE(value, at + index * 8);
    });
  };
  layout.forEach(({ tag, type, values, offset }, index) => {
    const entry = 10 + index * 12;
    buffer.writeUInt16LE(tag, entry);
    buffer.writeUInt16LE(type, entry + 2);
    buffer.writeUInt32LE(values.length, entry + 4);
    if (offset == null) writeValues(entry + 8, type, values);
    else {
      buffer.writeUInt32LE(offset, entry + 8);
      writeValues(offset, type, values);
    }
  });
  buffer.writeUInt32LE(0, 10 + entries.length * 12);

  blocks.forEach((block, index) => {
    for (let r = 0; r < block.rows; r += 1) {
      for (let c = 0; c < blockWidth; c += 1) {
        const column = block.column + c;
        const row = block.row + r;
        if (column >= width || row >= height) continue; // tile padding stays 0
        const [east, north] = projection.toPlan([left + (column + 0.5) * dx, top - (row + 0.5) * dy]);
        buffer.writeFloatLE(elevation(east, north), offsets[index] + (r * blockWidth + c) * 4);
      }
    }
  });
  writeFileSync(path, buffer);
}
