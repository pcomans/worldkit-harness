// Minimal GeoTIFF reader for elevation rasters: classic TIFF, one band of
// uncompressed IEEE float32 samples in strips or tiles, georeferenced with
// ModelPixelScale + ModelTiepoint in a geographic (lon/lat degrees) model,
// PixelIsArea or PixelIsPoint: the form a USGS 3DEP ImageServer export takes.
// A sample is missing when it equals GDAL_NODATA, is not finite, or lies
// outside Earth's surface range; a place's water level, when it sets one,
// fills the missing samples that run off the raster's edge (docs/PLACE.md). Sampling is bilinear between pixel
// centres and returns null where any of the four neighbours is missing or
// lies outside the raster: terrain is never invented.

import { closeSync, fstatSync, openSync, readSync } from "node:fs";

import { requireVertical } from "./datum.mjs";
import { placeSources, terrainAreas } from "./place.mjs";
import { invariant } from "./util.mjs";

export const TAG = Object.freeze({
  width: 256,
  height: 257,
  bitsPerSample: 258,
  compression: 259,
  stripOffsets: 273,
  samplesPerPixel: 277,
  rowsPerStrip: 278,
  stripByteCounts: 279,
  planarConfiguration: 284,
  predictor: 317,
  tileWidth: 322,
  tileHeight: 323,
  tileOffsets: 324,
  tileByteCounts: 325,
  sampleFormat: 339,
  pixelScale: 33550,
  tiepoint: 33922,
  geoKeyDirectory: 34735,
  gdalNoData: 42113,
});
const TYPE_BYTES = Object.freeze({ 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 11: 4, 12: 8 });
const GT_MODEL_TYPE_KEY = 1024;
const MODEL_TYPE_GEOGRAPHIC = 2;
const GT_RASTER_TYPE_KEY = 1025;
// The terrain's horizontal datum: its GeographicTypeGeoKey, EPSG:4326 only
// (the build's frame, pipeline/lib/datum.mjs). Its vertical datum is its
// fetch's record (terrainVerticalOf), not a key of the raster.
const GEOGRAPHIC_TYPE_KEY = 2048;
const EPSG_WGS84 = 4326;
const RASTER_PIXEL_IS_AREA = 1;
const RASTER_PIXEL_IS_POINT = 2;
// Lowest and highest points of Earth's surface, rounded outward (metres).
const PLAUSIBLE_ELEVATION_M = [-11_000, 9_000];

export function readField(view, little, entry) {
  const type = view.getUint16(entry + 2, little);
  const count = view.getUint32(entry + 4, little);
  const size = TYPE_BYTES[type];
  if (size == null) return null; // a tag of a type this reader never needs
  const start = count * size <= 4 ? entry + 8 : view.getUint32(entry + 8, little);
  invariant(start + count * size <= view.byteLength, "TIFF field points outside the file");
  if (type === 2) {
    // slice: the decoder takes no shared memory.
    const bytes = new Uint8Array(view.buffer, view.byteOffset + start, count).slice();
    return new TextDecoder().decode(bytes).replace(/\0+$/u, "");
  }
  const values = [];
  for (let index = 0; index < count; index += 1) {
    const at = start + index * size;
    if (type === 1) values.push(view.getUint8(at));
    else if (type === 3) values.push(view.getUint16(at, little));
    else if (type === 4) values.push(view.getUint32(at, little));
    else if (type === 5) values.push(view.getUint32(at, little) / view.getUint32(at + 4, little));
    else if (type === 11) values.push(view.getFloat32(at, little));
    else values.push(view.getFloat64(at, little));
  }
  return values;
}

function geoKey(directory, keyId) {
  if (!directory) return null;
  for (let index = 4; index + 3 < directory.length; index += 4) {
    if (directory[index] === keyId && directory[index + 1] === 0) return directory[index + 3];
  }
  return null;
}

// A file's bytes in memory every thread of the build reads (tile-worker.mjs):
// a survey of a city is too large for a copy in each.
function sharedFile(path) {
  const file = openSync(path, "r");
  try {
    const bytes = Buffer.from(new SharedArrayBuffer(fstatSync(file).size));
    for (let at = 0; at < bytes.length;) {
      const read = readSync(file, bytes, at, Math.min(bytes.length - at, 2 ** 30), at);
      invariant(read > 0, `${path} ended while it was read`);
      at += read;
    }
    return bytes;
  } finally {
    closeSync(file);
  }
}

// bytes: the file's (sharedFile); open: openNoData's answer where another
// thread has it already.
function parse(path, bytes, fill, open = null) {
  const buffer = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const view = new DataView(buffer.buffer, buffer.byteOffset, buffer.byteLength);
  const order = buffer.toString("ascii", 0, 2);
  invariant(order === "II" || order === "MM", `${path} is not a TIFF`);
  const little = order === "II";
  invariant(view.getUint16(2, little) === 42, `${path} is not a classic TIFF (BigTIFF is unsupported)`);
  const ifd = view.getUint32(4, little);
  const fields = new Map();
  for (let index = 0; index < view.getUint16(ifd, little); index += 1) {
    const entry = ifd + 2 + index * 12;
    const value = readField(view, little, entry);
    if (value != null) fields.set(view.getUint16(entry, little), value);
  }
  const scalar = (tag, fallback) => {
    const value = fields.get(tag);
    if (value == null) return fallback;
    invariant(Array.isArray(value) && value.every((item) => item === value[0]), `TIFF tag ${tag} is not a scalar`);
    return value[0];
  };
  const width = scalar(TAG.width);
  const height = scalar(TAG.height);
  invariant(width > 0 && height > 0, `${path} has no raster size`);
  invariant(scalar(TAG.bitsPerSample) === 32 && scalar(TAG.sampleFormat, 1) === 3, "Terrain must be float32 samples");
  invariant(scalar(TAG.samplesPerPixel, 1) === 1, "Terrain must have a single band");
  invariant(scalar(TAG.compression, 1) === 1, "Terrain must be uncompressed");
  invariant(scalar(TAG.predictor, 1) === 1 && scalar(TAG.planarConfiguration, 1) === 1, "Terrain predictor/planar layout unsupported");
  const keys = fields.get(TAG.geoKeyDirectory);
  invariant(geoKey(keys, GT_MODEL_TYPE_KEY) === MODEL_TYPE_GEOGRAPHIC, "Terrain must be in a geographic lon/lat model (e.g. EPSG:4326)");
  const geographic = geoKey(keys, GEOGRAPHIC_TYPE_KEY);
  invariant(geographic === EPSG_WGS84, `${path}: GeographicTypeGeoKey ${geographic}: the terrain is read only as EPSG:4326, the build's frame (pipeline/lib/datum.mjs)`);
  const rasterType = geoKey(keys, GT_RASTER_TYPE_KEY) ?? RASTER_PIXEL_IS_AREA;
  invariant([RASTER_PIXEL_IS_AREA, RASTER_PIXEL_IS_POINT].includes(rasterType), `Unknown GTRasterTypeGeoKey ${rasterType}`);
  // PixelIsPoint ties pixel centres, not corners: shift by half a pixel.
  const centreShift = rasterType === RASTER_PIXEL_IS_POINT ? 0.5 : 0;
  const scale = fields.get(TAG.pixelScale);
  const tie = fields.get(TAG.tiepoint);
  invariant(scale?.length >= 2 && tie?.length >= 6, "Terrain lacks ModelPixelScale/ModelTiepoint");
  const noDataText = fields.get(TAG.gdalNoData);
  const noData = typeof noDataText === "string" && noDataText.trim() !== "" ? Math.fround(Number(noDataText)) : null;
  invariant(noData == null || !Number.isNaN(noData), `Terrain GDAL_NODATA "${noDataText}" is not a number`);

  // Blocks: tiles, or strips treated as full-width tiles.
  const tiled = fields.has(TAG.tileOffsets);
  const blockWidth = tiled ? scalar(TAG.tileWidth) : width;
  const blockHeight = tiled ? scalar(TAG.tileHeight) : Math.min(scalar(TAG.rowsPerStrip, height), height);
  const offsets = fields.get(tiled ? TAG.tileOffsets : TAG.stripOffsets);
  const counts = fields.get(tiled ? TAG.tileByteCounts : TAG.stripByteCounts);
  const blocksAcross = Math.ceil(width / blockWidth);
  invariant(offsets?.length === blocksAcross * Math.ceil(height / blockHeight), "Terrain block offsets are inconsistent");
  invariant(counts?.length === offsets.length, "Terrain block byte counts are inconsistent");

  // A sample, or null where it is missing.
  const sample = (column, row) => {
    const block = Math.floor(row / blockHeight) * blocksAcross + Math.floor(column / blockWidth);
    const offset = offsets[block] + ((row % blockHeight) * blockWidth + (column % blockWidth)) * 4;
    if (offsets[block] === 0 || offset + 4 > offsets[block] + counts[block]) return null;
    const value = view.getFloat32(offset, little);
    if (!Number.isFinite(value) || value === noData) return null;
    return value >= PLAUSIBLE_ELEVATION_M[0] && value <= PLAUSIBLE_ELEVATION_M[1] ? value : null;
  };
  const filled = fill == null ? null : open ?? openNoData(width, height, (column, row) => sample(column, row) == null);

  return {
    width,
    height,
    noData,
    filled,
    // Pixel (column, row) covers lon [left + c*dx, left + (c+1)*dx] (PixelIsArea).
    left: tie[3] - (tie[0] + centreShift) * scale[0],
    top: tie[4] + (tie[1] + centreShift) * scale[1],
    dx: scale[0],
    dy: scale[1],
    // Writes a measured pixel, for every reader of these bytes, other threads' too (ground-at-buildings.mjs).
    // Returns whether it did: a missing one stays missing.
    correct(column, row, value) {
      if (sample(column, row) == null) return false;
      const block = Math.floor(row / blockHeight) * blocksAcross + Math.floor(column / blockWidth);
      view.setFloat32(offsets[block] + ((row % blockHeight) * blockWidth + (column % blockWidth)) * 4, value, little);
      return true;
    },
    value(column, row) {
      if (column < 0 || row < 0 || column >= width || row >= height) return null;
      return sample(column, row) ?? (filled?.[row * width + column] ? fill : null);
    },
  };
}

// The missing pixels joined to the raster's edge through other missing
// pixels, side to side: open water that runs off the raster, which a water
// level fills. A void enclosed by data, such as a lidar gap inland, is not
// among them and stays missing, so the coverage check reports it instead
// of the build sinking it to the water level. Uint8Array, 1 where filled.
function openNoData(width, height, missing) {
  const open = new Uint8Array(new SharedArrayBuffer(width * height));
  const queue = new Int32Array(width * height);
  let tail = 0;
  const visit = (column, row) => {
    const at = row * width + column;
    if (open[at] === 1 || !missing(column, row)) return;
    open[at] = 1;
    queue[tail] = at;
    tail += 1;
  };
  for (let column = 0; column < width; column += 1) {
    visit(column, 0);
    visit(column, height - 1);
  }
  for (let row = 0; row < height; row += 1) {
    visit(0, row);
    visit(width - 1, row);
  }
  for (let head = 0; head < tail; head += 1) {
    const column = queue[head] % width;
    const row = (queue[head] - column) / width;
    if (column > 0) visit(column - 1, row);
    if (column < width - 1) visit(column + 1, row);
    if (row > 0) visit(column, row - 1);
    if (row < height - 1) visit(column, row + 1);
  }
  return open;
}

// A pixel-centre coordinate computed in floating point lands a hair off the
// centre; snapping keeps a point on an edge pixel's centre inside the raster.
const snap = (value) => (Math.abs(value - Math.round(value)) < 1e-9 ? Math.round(value) : value);

// A raster's pixel grid as it is, no water filled: { width, height, left,
// top, dx, dy (degrees; PixelIsArea corner), value(column, row) -> metres
// or null where missing, noData (its GDAL_NODATA, or null: none) }. For
// tools that copy pixels (tools/lib/terrain-pieces.mjs); the pipeline
// samples through loadTerrainRaster.
export function readTerrainGrid(path) {
  const { width, height, left, top, dx, dy, value, noData } = parse(path, sharedFile(path), null);
  return { width, height, left, top, dx, dy, value, noData };
}

// Returns { sampleLonLat(lon, lat) -> elevation in metres, or null,
// pixelSize: [dlon, dlat] in degrees, size: [width, height] in pixels,
// corner: [left, top] (lon, lat of its north-west corner), noData (its
// GDAL_NODATA, or null: none) }.
// waterLevelM (optional): the elevation given to missing samples that run
// off the raster's edge (openNoData). The build checks the raster without
// it for the land it meshes (survey-gaps.mjs).
// shared: what another thread opens the same raster from (openTerrain).
export function loadTerrainRaster(path, waterLevelM = null, observe) {
  const bytes = sharedFile(path);
  observe?.(bytes);
  return rasterOf({ path, bytes, waterLevelM });
}

function rasterOf({ path, bytes, waterLevelM, open }) {
  const raster = parse(path, bytes, waterLevelM, open);
  return {
    shared: [{ path, bytes, waterLevelM, open: raster.filled }],
    gridAt: () => raster,
    grids: [raster],
    pixelSize: [raster.dx, raster.dy],
    size: [raster.width, raster.height],
    corner: [raster.left, raster.top],
    noData: raster.noData,
    sampleLonLat(lon, lat) {
      const column = snap((lon - raster.left) / raster.dx - 0.5);
      const row = snap((raster.top - lat) / raster.dy - 0.5);
      const c0 = Math.floor(column);
      const r0 = Math.floor(row);
      const fx = column - c0;
      const fy = row - r0;
      // On an exact pixel-centre line the far neighbour has zero weight.
      const c1 = fx > 0 ? c0 + 1 : c0;
      const r1 = fy > 0 ? r0 + 1 : r0;
      const v00 = raster.value(c0, r0);
      const v10 = raster.value(c1, r0);
      const v01 = raster.value(c0, r1);
      const v11 = raster.value(c1, r1);
      if (v00 == null || v10 == null || v01 == null || v11 == null) return null;
      return (v00 * (1 - fx) + v10 * fx) * (1 - fy) + (v01 * (1 - fx) + v11 * fx) * fy;
    },
  };
}

/**
 * The terrain's vertical datum, as its fetch recorded it (sources.json
 * beside the place file, terrain.vertical_datum: the 3DEP catalog's
 * VerticalDatum for the survey's rasters, docs/FETCH.md Datums), as the
 * datum module's code. No record, none in it, or one the harness does not
 * handle is refused.
 */
export function terrainVerticalOf(placePath) {
  const { path, sources } = placeSources(placePath, "the terrain's vertical datum is the fetch's record (terrain.vertical_datum)");
  invariant(sources?.terrain?.vertical_datum != null, `${path}: records no vertical datum for the terrain (terrain.vertical_datum): fetch it again`);
  return requireVertical(sources.terrain.vertical_datum, `${path} terrain.vertical_datum`);
}

// Export margins already include every cell and building sampled on land.
// Until there is a measured join, refuse overlapping surveys rather than
// choosing an elevation by file order.
export function checkSurveyBounds(boxes) {
  for (const [i, [w, s, e, n]] of boxes.entries()) {
    for (const [x, y, right, top] of boxes.slice(0, i)) {
      invariant(e < x || w > right || n < y || s > top, "terrain survey exports touch or overlap; a measured seam is required");
    }
  }
}

export function loadPlaceTerrain(place, waterLevelM = null, observe) {
  const areas = terrainAreas(place);
  const rasters = areas.map(a => loadTerrainRaster(a.place.terrain, waterLevelM, observe));
  if (rasters.length === 1) return rasters[0];
  const boxes = rasters.map(boxOf);
  checkSurveyBounds(boxes);
  for (const [i, region] of areas.entries()) {
    const [w, s, e, n] = boxes[i];
    const [x, y] = rasters[i].pixelSize;
    for (const area of region.place.areas) {
      invariant(area.outline.every(([lon, lat]) => lon >= w + x / 2 && lon <= e - x / 2 && lat >= s + y / 2 && lat <= n - y / 2),
        `${area.name} is outside its terrain coverage`);
    }
  }
  return joined(rasters);
}

const boxOf = ({ corner: [x, y], size: [w, h], pixelSize: [dx, dy] }) => [x, y - dy * h, x + dx * w, y];

/** The terrain another thread loaded (loadPlaceTerrain's `shared`), on the same memory. */
export function openTerrain(shared) {
  const rasters = shared.map(rasterOf);
  return rasters.length === 1 ? rasters[0] : joined(rasters);
}

// Separate surveys, checked apart, read as one.
function joined(rasters) {
  const boxes = rasters.map(boxOf);
  const [dx, dy] = rasters[0].pixelSize;
  const west = Math.min(...boxes.map(b => b[0])), north = Math.max(...boxes.map(b => b[3]));
  const east = Math.max(...boxes.map(b => b[2])), south = Math.min(...boxes.map(b => b[1]));
  const at = (x, y) => boxes.findIndex(([w, s, e, n]) => x >= w && x <= e && y >= s && y <= n);
  return {
    shared: rasters.flatMap((r) => r.shared),
    grids: rasters.flatMap((r) => r.grids),
    corner: [west, north], pixelSize: [dx, dy], size: [(east - west) / dx, (north - south) / dy],
    gridAt(x, y) {
      const raster = rasters[at(x, y)];
      invariant(raster, `no terrain grid at ${x}, ${y}`);
      return raster.gridAt();
    },
    sampleLonLat: (x, y) => rasters[at(x, y)]?.sampleLonLat(x, y) ?? null,
  };
}
