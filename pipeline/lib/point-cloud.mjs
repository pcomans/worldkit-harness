// Read local survey files for roof heights, roof shapes and decks.
// The connected wall fit has its own survey requirements (docs/MAPPED_WALLS.md).
//
// What it reads:
// - LAS and LAZ files (LAS 1.0 to 1.4, point formats 0 to 10), their
//   coordinate system from the WKT the file carries (LAS 1.4's
//   LASF_Projection 2112, in a VLR or an EVLR) or given with --crs; a file
//   with only GeoTIFF keys is refused (the harness resolves no EPSG codes).
//   LAZ is decompressed by laz-perf (the LASzip format, WebAssembly);
//   uncompressed LAS is read as it is: both hand the same point records on.
// - Entwine Point Tiles (EPT): ept.json and its data nodes (ept-data/*.laz
//   for dataType laszip, *.bin for binary), every node on disk read (the
//   nodes split the points between them, so each point is read once). The
//   coordinate system is ept.json's srs WKT (Web Mercator in the public
//   3DEP copy: horizontal only, heights as the survey's).
//
// Every point is taken to [lon, lat] on its own datum by proj4 from its
// file's WKT, then to the build's frame by the one datum step (datum.mjs:
// NAD83(2011) by ESRI:108190, as the place's terrain was taken there by its
// server; WGS 84 as it is), then to the place's plan by the place's
// projection (projection.mjs), so points, outlines and terrain meet in one
// frame. The datum is stated by the source: a LAS file's by its WKT (or
// --crs), an EPT's by its fetch's record (eptDatumOf), since a public EPT's
// WKT names the datum its numbers were labelled with, not the one they are
// on (the USGS copies: NAD83(2011) numbers reprojected to Web Mercator with
// no datum shift, PROJ's EPSG:9774). proj4 runs on a lattice over each
// file's extent and every point is placed by bilinear interpolation in it;
// the lattice is refined until the interpolation is within LATTICE_ERROR_M
// of the exact conversion at every cell's middle (checked, never assumed).

import { readFileSync, readdirSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, relative, resolve } from "node:path";

import { horizontalStep, requireVertical, requireWkt1 } from "./datum.mjs";
import { placeSources } from "./place.mjs";
import { invariant } from "./util.mjs";

const require = createRequire(import.meta.url);
const proj4 = require("proj4");
const { createLazPerf } = require("laz-perf");

// The lattice's interpolation, at most this far off proj4 (metres, plan).
export const LATTICE_ERROR_M = 0.005;

let lazPerf = null;
const lazModule = async () => (lazPerf ??= await createLazPerf());

// --- LAS header ---------------------------------------------------------------

/**
 * A LAS or LAZ file's header: { version, format (0–10), length (bytes a
 * record), count, scale, offset, min, max (x, y, z), compressed,
 * adjustedGps (global encoding bit 0: GPS times are standard GPS time less
 * 1e9 s), wkt (or null), geoKeys (whether it carries GeoTIFF keys) }.
 */
export function lasHeader(buffer, label = "a LAS file") {
  invariant(buffer.length >= 227 && buffer.toString("latin1", 0, 4) === "LASF", `${label}: not a LAS or LAZ file`);
  const dv = new DataView(buffer.buffer, buffer.byteOffset, buffer.byteLength);
  const minor = dv.getUint8(25);
  const headerSize = dv.getUint16(94, true);
  const pointOffset = dv.getUint32(96, true);
  const vlrs = dv.getUint32(100, true);
  const rawFormat = dv.getUint8(104);
  const length = dv.getUint16(105, true);
  const f64 = (at) => dv.getFloat64(at, true);
  const scale = [f64(131), f64(139), f64(147)];
  const offset = [f64(155), f64(163), f64(171)];
  const max = [f64(179), f64(195), f64(211)];
  const min = [f64(187), f64(203), f64(219)];
  let count = dv.getUint32(107, true);
  let evlrStart = 0;
  let evlrs = 0;
  if (minor >= 4 && headerSize >= 375) {
    evlrStart = Number(dv.getBigUint64(235, true));
    evlrs = dv.getUint32(243, true);
    const count14 = Number(dv.getBigUint64(247, true));
    if (count14 > 0) count = count14;
  }
  let wkt = null;
  let geoKeys = false;
  let laszip = false;
  const record = (user, id, at, size) => {
    if (user === "LASF_Projection" && id === 2112) wkt = buffer.toString("utf8", at, at + size).replace(/\0+$/u, "");
    if (user === "LASF_Projection" && id === 34735) geoKeys = true;
    if (user === "laszip encoded" && id === 22204) laszip = true;
  };
  let at = headerSize;
  for (let k = 0; k < vlrs && at + 54 <= pointOffset; k += 1) {
    const user = buffer.toString("latin1", at + 2, at + 18).replace(/\0.*$/su, "");
    const id = dv.getUint16(at + 18, true);
    const size = dv.getUint16(at + 20, true);
    record(user, id, at + 54, size);
    at += 54 + size;
  }
  at = evlrStart;
  for (let k = 0; k < evlrs && at > 0 && at + 60 <= buffer.length; k += 1) {
    const user = buffer.toString("latin1", at + 2, at + 18).replace(/\0.*$/su, "");
    const id = dv.getUint16(at + 18, true);
    const size = Number(dv.getBigUint64(at + 20, true));
    record(user, id, at + 60, size);
    at += 60 + size;
  }
  const format = rawFormat & 0x3f;
  invariant(format <= 10, `${label}: point format ${format} (LAS has 0 to 10)`);
  return { version: `1.${minor}`, format, length, count, scale, offset, min, max, pointOffset, compressed: (rawFormat & 0xc0) !== 0 || laszip, adjustedGps: (dv.getUint16(6, true) & 1) === 1, wkt, geoKeys };
}

// Where a point record keeps what is read: formats 0–5 pack return number
// and count in 3 bits each and the classification with its flags in one
// byte; 6–10 in 4 bits each, the flags in a byte of their own, the class in
// the next.
const GPS_AT = [null, 20, null, 20, 20, 20, 22, 22, 22, 22, 22];

/**
 * The fields of one point record: { x, y, z (scaled), cls, withheld, returns
 * (how many echoes its pulse gave), gps (or null) }, into `out` (reused).
 */
function readRecord(dv, at, h, out) {
  out.x = dv.getInt32(at, true) * h.scale[0] + h.offset[0];
  out.y = dv.getInt32(at + 4, true) * h.scale[1] + h.offset[1];
  out.z = dv.getInt32(at + 8, true) * h.scale[2] + h.offset[2];
  if (h.format >= 6) {
    out.withheld = (dv.getUint8(at + 15) & 4) !== 0;
    out.cls = dv.getUint8(at + 16);
    out.returns = dv.getUint8(at + 14) >> 4;
  } else {
    const c = dv.getUint8(at + 15);
    out.withheld = (c & 128) !== 0;
    out.cls = c & 31;
    out.returns = (dv.getUint8(at + 14) >> 3) & 7;
  }
  out.gps = GPS_AT[h.format] == null ? null : dv.getFloat64(at + GPS_AT[h.format], true);
  return out;
}

/**
 * Every point of a LAS or LAZ file, to visit(point) ({ x, y, z, cls,
 * withheld, returns, gps }, in the file's own coordinates; the object is reused),
 * visit made by visitorOf(header) once the header is read. Returns the
 * header.
 */
export async function readLas(path, visitorOf) {
  const buffer = readFileSync(path);
  const h = lasHeader(buffer, path);
  const visit = visitorOf(h);
  const point = {};
  if (!h.compressed) {
    const dv = new DataView(buffer.buffer, buffer.byteOffset, buffer.byteLength);
    invariant(h.pointOffset + h.count * h.length <= buffer.length, `${path}: shorter than its ${h.count} points`);
    for (let k = 0; k < h.count; k += 1) visit(readRecord(dv, h.pointOffset + k * h.length, h, point));
    return h;
  }
  const laz = await lazModule();
  const file = laz._malloc(buffer.byteLength);
  const one = laz._malloc(h.length);
  const reader = new laz.LASZip();
  try {
    laz.HEAPU8.set(buffer, file);
    reader.open(file, buffer.byteLength);
    const n = reader.getCount();
    invariant(reader.getPointLength() === h.length, `${path}: laz-perf reads records of ${reader.getPointLength()} bytes, its header says ${h.length}`);
    for (let k = 0; k < n; k += 1) {
      reader.getPoint(one);
      // The heap may grow (and move) only on malloc: a view per record is
      // cheap and always current.
      visit(readRecord(new DataView(laz.HEAPU8.buffer, one, h.length), 0, h, point));
    }
  } finally {
    reader.delete();
    laz._free(one);
    laz._free(file);
  }
  return h;
}

// --- EPT ----------------------------------------------------------------------

/** An EPT's description (ept.json), checked for what is read. */
export function readEpt(path) {
  const ept = JSON.parse(readFileSync(path, "utf8"));
  invariant(Array.isArray(ept.bounds) && ept.bounds.length === 6 && Array.isArray(ept.schema), `${path}: not an EPT description (bounds, schema)`);
  invariant(["laszip", "binary"].includes(ept.dataType), `${path}: dataType ${ept.dataType} (read: laszip, binary)`);
  invariant(typeof ept.srs?.wkt === "string" && ept.srs.wkt !== "", `${path}: no srs.wkt: the coordinate system cannot be read`);
  for (const name of ["X", "Y", "Z", "Classification"]) invariant(ept.schema.some((d) => d.name === name), `${path}: its schema has no ${name}`);
  return ept;
}

// A node's cube from its key (depth-x-y-z) and the EPT's bounds.
export function eptNodeBounds(ept, key) {
  const [d, x, y] = key.split("-").map(Number);
  const w = (ept.bounds[3] - ept.bounds[0]) / 2 ** d;
  const h = (ept.bounds[4] - ept.bounds[1]) / 2 ** d;
  return { min: [ept.bounds[0] + x * w, ept.bounds[1] + y * h], max: [ept.bounds[0] + (x + 1) * w, ept.bounds[1] + (y + 1) * h] };
}

/**
 * Every point of one binary EPT node: the records packed in the schema's
 * order, little-endian; X, Y, Z scaled where the schema scales them.
 */
export function readEptBinary(path, ept, visit) {
  const buffer = readFileSync(path);
  const dv = new DataView(buffer.buffer, buffer.byteOffset, buffer.byteLength);
  let size = 0;
  const dims = {};
  for (const d of ept.schema) {
    dims[d.name] = { ...d, at: size };
    size += d.size;
  }
  invariant(buffer.length % size === 0, `${path}: ${buffer.length} bytes is no whole number of ${size}-byte records`);
  const get = (d, at) => {
    if (d.type === "float") return d.size === 8 ? dv.getFloat64(at + d.at, true) : dv.getFloat32(at + d.at, true);
    if (d.type === "signed") return d.size === 4 ? dv.getInt32(at + d.at, true) : d.size === 2 ? dv.getInt16(at + d.at, true) : d.size === 1 ? dv.getInt8(at + d.at) : Number(dv.getBigInt64(at + d.at, true));
    return d.size === 4 ? dv.getUint32(at + d.at, true) : d.size === 2 ? dv.getUint16(at + d.at, true) : d.size === 1 ? dv.getUint8(at + d.at) : Number(dv.getBigUint64(at + d.at, true));
  };
  const scaled = (d, at) => get(d, at) * (d.scale ?? 1) + (d.offset ?? 0);
  const point = {};
  for (let at = 0; at < buffer.length; at += size) {
    point.x = scaled(dims.X, at);
    point.y = scaled(dims.Y, at);
    point.z = scaled(dims.Z, at);
    point.cls = get(dims.Classification, at);
    point.withheld = dims.Withheld ? get(dims.Withheld, at) !== 0 : dims.ClassFlags ? (get(dims.ClassFlags, at) & 4) !== 0 : false;
    point.returns = dims.NumberOfReturns ? get(dims.NumberOfReturns, at) : null;
    point.gps = dims.GpsTime ? get(dims.GpsTime, at) : null;
    visit(point);
  }
  return { count: buffer.length / size };
}

// --- Sources in a folder --------------------------------------------------------

/**
 * The point-cloud sources in a folder: { tiles: [LAS/LAZ paths], ept: null
 * or { path (its ept.json), data (its data folder), nodes: [{ key, path }] }
 * }. LAS/LAZ files directly in the folder are tiles; an ept.json in the
 * folder or one folder down is an EPT, its nodes in the ept-data folder
 * beside it, else in the folder's own ept-data.
 */
export function findSources(folder) {
  invariant(statSync(folder).isDirectory(), `${folder}: not a folder`);
  const entries = readdirSync(folder, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1));
  const tiles = entries.filter((e) => e.isFile() && /\.la[sz]$/iu.test(e.name)).map((e) => join(folder, e.name));
  const eptPaths = [join(folder, "ept.json"), ...entries.filter((e) => e.isDirectory()).map((e) => join(folder, e.name, "ept.json"))].filter((p) => { try { return statSync(p).isFile(); } catch { return false; } });
  invariant(eptPaths.length <= 1, `${folder}: more than one ept.json (${eptPaths.join(", ")}): give one EPT a folder`);
  let ept = null;
  if (eptPaths.length) {
    const beside = join(eptPaths[0], "..", "ept-data");
    const data = [beside, join(folder, "ept-data")].find((p) => { try { return statSync(p).isDirectory(); } catch { return false; } });
    invariant(data, `${eptPaths[0]}: no ept-data folder beside it or in ${folder}`);
    const nodes = readdirSync(data).filter((n) => /^\d+-\d+-\d+-\d+\.(laz|bin)$/u.test(n)).sort().map((n) => ({ key: n.replace(/\.(laz|bin)$/u, ""), path: join(data, n) }));
    ept = { path: eptPaths[0], data, nodes };
  }
  invariant(tiles.length > 0 || ept, `${folder}: no LAS or LAZ files and no ept.json`);
  return { tiles, ept };
}

// --- From a file's coordinates to the place's plan ------------------------------

/**
 * A transform from a coordinate system (WKT) on a horizontal datum (its
 * datum.mjs code, as the source states it) to the place's plan, over a box
 * of that system: { toPlan(x, y) → [east, north] (into `out`), error_m (the
 * largest interpolation error found at the lattice cells' middles), step }.
 * proj4 to lon/lat on the datum (proj4 shifts no datum on the way: only
 * WKT1 with no TOWGS84 reaches it, datum.mjs requireWkt1), the datum step to
 * the frame, the place's projection; on a lattice, bilinear inside it,
 * refined until within LATTICE_ERROR_M.
 */
export function planTransform(wkt, datum, projection, box, label = "a point cloud") {
  const toFrame = horizontalStep(datum, label);
  requireWkt1(wkt, label);
  let converter;
  try {
    converter = proj4(wkt, "WGS84");
  } catch (error) {
    throw new Error(`${label}: its coordinate system is not readable (${error.message}); give it as WKT with --crs`);
  }
  const exact = (x, y) => projection.toPlan(toFrame(converter.forward([x, y])));
  const [x0, y0] = box.min;
  const span = Math.max(box.max[0] - x0, box.max[1] - y0, 1);
  for (let cells = 4; ; cells *= 2) {
    const step = span / cells;
    const nx = Math.max(1, Math.ceil((box.max[0] - x0) / step));
    const ny = Math.max(1, Math.ceil((box.max[1] - y0) / step));
    const east = new Float64Array((nx + 1) * (ny + 1));
    const north = new Float64Array((nx + 1) * (ny + 1));
    for (let j = 0; j <= ny; j += 1) for (let i = 0; i <= nx; i += 1) {
      const [e, n] = exact(x0 + i * step, y0 + j * step);
      east[j * (nx + 1) + i] = e;
      north[j * (nx + 1) + i] = n;
    }
    const at = (x, y, out) => {
      const fx = Math.min(Math.max((x - x0) / step, 0), nx - 1e-9);
      const fy = Math.min(Math.max((y - y0) / step, 0), ny - 1e-9);
      const i = Math.floor(fx);
      const j = Math.floor(fy);
      const [u, v] = [fx - i, fy - j];
      const k = j * (nx + 1) + i;
      const w00 = (1 - u) * (1 - v);
      const w10 = u * (1 - v);
      const w01 = (1 - u) * v;
      const w11 = u * v;
      out[0] = east[k] * w00 + east[k + 1] * w10 + east[k + nx + 1] * w01 + east[k + nx + 2] * w11;
      out[1] = north[k] * w00 + north[k + 1] * w10 + north[k + nx + 1] * w01 + north[k + nx + 2] * w11;
      return out;
    };
    // Checked at every cell's middle (the farthest from its corners), or
    // at a spread of them where there are many.
    let worst = 0;
    const every = Math.max(1, Math.floor((nx * ny) / 4096));
    const out = [0, 0];
    for (let c = 0; c < nx * ny; c += every) {
      const [i, j] = [c % nx, Math.floor(c / nx)];
      const [x, y] = [x0 + (i + 0.5) * step, y0 + (j + 0.5) * step];
      const [e, n] = exact(x, y);
      at(x, y, out);
      worst = Math.max(worst, Math.hypot(out[0] - e, out[1] - n));
    }
    if (worst <= LATTICE_ERROR_M || step < 1) {
      invariant(worst <= LATTICE_ERROR_M, `${label}: its coordinates cannot be interpolated within ${LATTICE_ERROR_M} m (${worst} m at a 1 m lattice)`);
      return { toPlan: at, error_m: worst, step };
    }
  }
}

// --- An EPT's datum ---------------------------------------------------------------

/**
 * An EPT's datum, as its fetch recorded it (sources.json beside the place
 * file, point_cloud.datum: tools/lib/point-cloud-fetch.mjs eptSourcesDatum,
 * docs/FETCH.md), for the point-cloud folder the record names, which must
 * be `folder`: { horizontal, vertical }. A public EPT's own WKT names the
 * datum its numbers were labelled with, not the one they are on, so it is
 * never read for the datum; no record, or another folder's, is refused.
 */
export function eptDatumOf(placePath, folder) {
  const { path, sources } = placeSources(placePath, "an EPT's datum is the fetch's record (point_cloud.datum), and its own WKT is not read for it");
  const record = sources?.point_cloud;
  invariant(record && typeof record.folder === "string", `${path}: records no point cloud (point_cloud.folder): an EPT's datum is the fetch's record`);
  const recorded = resolve(dirname(path), record.folder);
  invariant(recorded === resolve(folder), `${path}: records the point cloud of ${record.folder}, not ${relative(dirname(path), resolve(folder)) || "."}: its datum is not this EPT's`);
  invariant(record.datum && typeof record.datum === "object", `${path}: records no datum for the point cloud (point_cloud.datum): fetch it again`);
  const where = `${path} point_cloud.datum`;
  horizontalStep(record.datum.horizontal, where);
  requireVertical(record.datum.vertical, where);
  return { horizontal: record.datum.horizontal, vertical: record.datum.vertical };
}
