// Synthetic point clouds for the roof-height tests (docs/HEIGHTS.md): made
// up here, never real survey data. A scene is a list of points in the
// place's plan (east, north, z, class); writeLas and writeEpt write them as
// a LAS 1.4 file (point format 6, uncompressed) in a made-up Transverse
// Mercator, or as a binary EPT in Web Mercator, as a survey's own files
// would hold them. (No LAZ: no encoder is at hand in Node; the LAZ path
// differs only in laz-perf handing on the same records.)

import { mkdirSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";

const require = createRequire(import.meta.url);
const proj4 = require("proj4");

const GEOGCS = 'GEOGCS["WGS 84",DATUM["WGS_1984",SPHEROID["WGS 84",6378137,298.257223563]],PRIMEM["Greenwich",0],UNIT["degree",0.0174532925199433]]';
// A made-up Transverse Mercator round the synthetic origin (open sea).
export const SYNTHETIC_TM = `PROJCS["synthetic transverse mercator",${GEOGCS},PROJECTION["Transverse_Mercator"],PARAMETER["latitude_of_origin",40],PARAMETER["central_meridian",-30],PARAMETER["scale_factor",0.9996],PARAMETER["false_easting",50000],PARAMETER["false_northing",20000],UNIT["metre",1]]`;
// The same, with a vertical system, as a survey's LAS 1.4 files carry it.
export const SYNTHETIC_COMPOUND = `COMPD_CS["synthetic transverse mercator + heights",${SYNTHETIC_TM},VERT_CS["NAVD88 height",VERT_DATUM["North American Vertical Datum 1988",2005,AUTHORITY["EPSG","5103"]],UNIT["metre",1],AXIS["Up",UP]]]`;
// A made-up Transverse Mercator on NAD83(2011) (EPSG datum 1116), as a US
// survey's own files are: its points lie a metre or so from the frame's.
export const NAD83_2011_TM = 'PROJCS["made-up TM on NAD83(2011)",GEOGCS["NAD83(2011)",DATUM["NAD83 (National Spatial Reference System 2011)",SPHEROID["GRS 1980",6378137,298.257222101,AUTHORITY["EPSG","7019"]],AUTHORITY["EPSG","1116"]],PRIMEM["Greenwich",0],UNIT["degree",0.0174532925199433],AUTHORITY["EPSG","6318"]],PROJECTION["Transverse_Mercator"],PARAMETER["latitude_of_origin",40],PARAMETER["central_meridian",-30],PARAMETER["scale_factor",1],PARAMETER["false_easting",1000],PARAMETER["false_northing",2000],UNIT["metre",1]]';
// The frame (WGS 84) to NAD83(2011): ESRI:108190 forward, written here on
// its own (not datum.mjs's), as proj4's +towgs84 of NAD83(2011) relative to WGS 84.
const NAD83_2011_FROM_FRAME = proj4("WGS84", "+proj=longlat +ellps=GRS80 +towgs84=-0.9956,1.9013,0.5215,0.025915,0.009426,0.011599,-0.00062 +no_defs");
// The same with its heights' vertical system, as a survey's source files carry it.
export const NAD83_2011_COMPOUND = `COMPD_CS["made-up TM on NAD83(2011) + NAVD88 height",${NAD83_2011_TM},VERT_CS["NAVD88 height",VERT_DATUM["North American Vertical Datum 1988",2005,AUTHORITY["EPSG","5103"]],UNIT["metre",1],AXIS["Up",UP],AUTHORITY["EPSG","5703"]]]`;
export const WEB_MERCATOR = `PROJCS["WGS 84 / Pseudo-Mercator",${GEOGCS},PROJECTION["Mercator_1SP"],PARAMETER["central_meridian",0],PARAMETER["scale_factor",1],PARAMETER["false_easting",0],PARAMETER["false_northing",0],UNIT["metre",1],EXTENSION["PROJ4","+proj=merc +a=6378137 +b=6378137 +lat_ts=0.0 +lon_0=0.0 +x_0=0.0 +y_0=0 +k=1.0 +units=m +nadgrids=@null +wktext +no_defs"]]`;

// Adjusted standard GPS time (LAS global encoding bit 0) at noon UTC of a day.
export const gpsTimeOf = (day) => (Date.parse(`${day}T12:00:00Z`) - Date.UTC(1980, 0, 6)) / 1000 + 18 - 1e9;

/**
 * Points in a coordinate system (WKT) from plan points, through the place's
 * projection: on the frame's datum (WGS 84), or with datum "NAD83(2011)"
 * on that datum (the frame's lon/lat taken there first; the WKT's own
 * projection then applies no datum shift of its own).
 */
export function toSource(points, projection, wkt, datum = "WGS 84") {
  if (!["WGS 84", "NAD83(2011)"].includes(datum)) throw new Error(`toSource: datum ${datum}`);
  const forward = proj4(datum === "WGS 84" ? "WGS84" : "+proj=longlat +ellps=GRS80 +no_defs", wkt);
  return points.map((p) => {
    const lonLat = projection.toLonLat([p.east, p.north]);
    const [x, y] = forward.forward(datum === "WGS 84" ? lonLat : NAD83_2011_FROM_FRAME.forward(lonLat));
    return { ...p, x, y };
  });
}

/**
 * A LAS 1.4 file, point format 6, uncompressed: points [{ x, y, z, cls,
 * withheld?, gps }] in the WKT's system; the WKT in a VLR, or in an EVLR
 * at the end (as large survey files keep it) with { evlr: true }.
 */
export function writeLas(path, points, { wkt, evlr = false, adjustedGps = true }) {
  const scale = 0.01;
  const xs = points.map((p) => p.x);
  const ys = points.map((p) => p.y);
  const zs = points.map((p) => p.z);
  const offset = [Math.floor(Math.min(...xs)), Math.floor(Math.min(...ys)), 0];
  const wktBytes = Buffer.from(`${wkt}\0`, "utf8");
  const headerSize = 375;
  const vlrSize = evlr ? 0 : 54 + wktBytes.length;
  const pointOffset = headerSize + vlrSize;
  const length = 30;
  const evlrStart = pointOffset + points.length * length;
  const total = evlrStart + (evlr ? 60 + wktBytes.length : 0);
  const b = Buffer.alloc(total);
  b.write("LASF", 0, "latin1");
  b.writeUInt16LE((adjustedGps ? 1 : 0) | 16, 6);
  b.writeUInt8(1, 24);
  b.writeUInt8(4, 25);
  b.write("synthetic", 26, "latin1");
  b.write("worldkit test", 58, "latin1");
  b.writeUInt16LE(headerSize, 94);
  b.writeUInt32LE(pointOffset, 96);
  b.writeUInt32LE(evlr ? 0 : 1, 100);
  b.writeUInt8(6, 104);
  b.writeUInt16LE(length, 105);
  for (let k = 0; k < 3; k += 1) {
    b.writeDoubleLE(scale, 131 + 8 * k);
    b.writeDoubleLE(offset[k], 155 + 8 * k);
  }
  const [lo, hi] = [[Math.min(...xs), Math.min(...ys), Math.min(...zs)], [Math.max(...xs), Math.max(...ys), Math.max(...zs)]];
  for (let k = 0; k < 3; k += 1) {
    b.writeDoubleLE(hi[k], 179 + 16 * k);
    b.writeDoubleLE(lo[k], 187 + 16 * k);
  }
  b.writeBigUInt64LE(BigInt(evlr ? evlrStart : 0), 235);
  b.writeUInt32LE(evlr ? 1 : 0, 243);
  b.writeBigUInt64LE(BigInt(points.length), 247);
  const record = (at, user, id, size) => {
    b.write(user, at + 2, "latin1");
    b.writeUInt16LE(id, at + 18);
    if (evlr) b.writeBigUInt64LE(BigInt(size), at + 20);
    else b.writeUInt16LE(size, at + 20);
  };
  if (evlr) {
    record(evlrStart, "LASF_Projection", 2112, wktBytes.length);
    wktBytes.copy(b, evlrStart + 60);
  } else {
    record(headerSize, "LASF_Projection", 2112, wktBytes.length);
    wktBytes.copy(b, headerSize + 54);
  }
  points.forEach((p, k) => {
    const at = pointOffset + k * length;
    b.writeInt32LE(Math.round((p.x - offset[0]) / scale), at);
    b.writeInt32LE(Math.round((p.y - offset[1]) / scale), at + 4);
    b.writeInt32LE(Math.round((p.z - offset[2]) / scale), at + 8);
    b.writeUInt8(0x11, at + 14);
    b.writeUInt8(p.withheld ? 4 : 0, at + 15);
    b.writeUInt8(p.cls, at + 16);
    b.writeDoubleLE(p.gps, at + 22);
  });
  writeFileSync(path, b);
}

/**
 * A binary EPT in dir: ept.json and its nodes in ept-data, the points
 * split between two nodes by their order (as an EPT splits its points).
 */
export function writeEpt(dir, points, { wkt = WEB_MERCATOR } = {}) {
  mkdirSync(join(dir, "ept-data"), { recursive: true });
  const xs = points.map((p) => p.x);
  const ys = points.map((p) => p.y);
  const zs = points.map((p) => p.z);
  const span = Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys), Math.max(...zs) - Math.min(...zs)) + 10;
  const lo = [Math.min(...xs) - 5, Math.min(...ys) - 5, Math.min(...zs) - 5];
  const bounds = [...lo, lo[0] + span, lo[1] + span, lo[2] + span];
  const centre = [0, 1, 2].map((k) => Math.round((bounds[k] + bounds[k + 3]) / 2));
  const schema = [
    { name: "X", type: "signed", size: 4, scale: 0.01, offset: centre[0] },
    { name: "Y", type: "signed", size: 4, scale: 0.01, offset: centre[1] },
    { name: "Z", type: "signed", size: 4, scale: 0.01, offset: centre[2] },
    { name: "Intensity", type: "unsigned", size: 2 },
    { name: "Classification", type: "unsigned", size: 1 },
    { name: "ClassFlags", type: "unsigned", size: 1 },
    { name: "GpsTime", type: "float", size: 8 },
    { name: "NumberOfReturns", type: "unsigned", size: 1 },
  ];
  writeFileSync(join(dir, "ept.json"), JSON.stringify({ bounds, boundsConforming: bounds, dataType: "binary", hierarchyType: "json", points: points.length, schema, span: 128, srs: { authority: "EPSG", horizontal: "3857", wkt }, version: "1.0.0" }, null, 1));
  const half = Math.ceil(points.length / 2);
  for (const [key, part] of [["0-0-0-0", points.slice(0, half)], ["1-0-0-0", points.slice(half)]]) {
    const b = Buffer.alloc(part.length * 25);
    part.forEach((p, k) => {
      const at = k * 25;
      b.writeInt32LE(Math.round((p.x - centre[0]) / 0.01), at);
      b.writeInt32LE(Math.round((p.y - centre[1]) / 0.01), at + 4);
      b.writeInt32LE(Math.round((p.z - centre[2]) / 0.01), at + 8);
      b.writeUInt8(p.cls, at + 14);
      b.writeUInt8(p.withheld ? 4 : 0, at + 15);
      b.writeDoubleLE(p.gps, at + 16);
      b.writeUInt8(p.returns ?? 1, at + 24);
    });
    writeFileSync(join(dir, "ept-data", `${key}.bin`), b);
  }
}

/**
 * A scene's points, plan: ground every half metre round each building
 * (out to 4 m; ground inside it too where it has no roof), its roof as
 * roof(east, north) gives (a height over its lowest outline ground, or
 * null for no roof there), and each tree: a canopy at its height over the
 * roof with the roof's own return under it in every cell it covers.
 * buildings: [{ box: [x0, y0, x1, y1], lowest (its lowest outline ground),
 * roof (east, north) → metres over lowest, or null; trees: [{ box, over }];
 * under: [{ box, at }], a return at that height under the roof in every
 * cell it covers }].
 */
export function scenePoints(buildings, ground, gps) {
  const points = [];
  const step = 0.5;
  for (const b of buildings) {
    const [x0, y0, x1, y1] = b.box;
    for (let e = x0 - 4 + step / 2; e < x1 + 4; e += step) for (let n = y0 - 4 + step / 2; n < y1 + 4; n += step) {
      const inside = e > x0 && e < x1 && n > y0 && n < y1;
      const roof = inside ? b.roof(e, n) : null;
      if (roof == null) points.push({ east: e, north: n, z: ground(e, n), cls: 2, gps });
      else points.push({ east: e, north: n, z: b.lowest + roof, cls: 1, gps });
      for (const t of inside ? b.trees ?? [] : []) {
        if (e > t.box[0] && e < t.box[2] && n > t.box[1] && n < t.box[3]) points.push({ east: e + 0.1, north: n + 0.1, z: b.lowest + (roof ?? 0) + t.over, cls: 1, gps });
      }
      // A return under the roof (a lower level under eaves, clutter).
      for (const u of inside ? b.under ?? [] : []) {
        if (e > u.box[0] && e < u.box[2] && n > u.box[1] && n < u.box[3]) points.push({ east: e + 0.1, north: n + 0.1, z: b.lowest + u.at, cls: 1, gps });
      }
    }
  }
  return points;
}

/**
 * An EPT's ept-sources (its manifest.json and each source's metadata, as
 * Entwine writes them; keyed by path under the EPT's folder) for made-up
 * source files: sources [{ name, box: [minx, miny, maxx, maxy] in `wkt`
 * (default NAD83_2011_TM, its compound NAD83_2011_COMPOUND), compound,
 * outSrs (the reprojection's out_srs, default the EPT's), shiftM: [dx, dy]
 * added to its bounds in the EPT (a datum shift the reprojection made) }].
 * Each source's bounds in the EPT are its box's corners taken there with
 * no datum shift (proj4 between the two WKTs: the null operation PDAL's
 * EPSG:9774 is), as the USGS copies have them.
 */
export function eptSourcesOf(ept, sources) {
  const files = {};
  const manifest = sources.map(({ name, box, wkt = NAD83_2011_TM, shiftM = [0, 0] }) => {
    const toEpt = proj4(wkt, ept.srs.wkt);
    const corners = [[box[0], box[1]], [box[2], box[1]], [box[0], box[3]], [box[2], box[3]]].map((c) => toEpt.forward(c));
    const xs = corners.map((c) => c[0] + shiftM[0]);
    const ys = corners.map((c) => c[1] + shiftM[1]);
    return { bounds: [Math.min(...xs), Math.min(...ys), -1, Math.max(...xs), Math.max(...ys), 50], inserted: true, metadataPath: `${name}.json`, path: `made-up://${name}.laz`, points: 1000 };
  });
  files["ept-sources/manifest.json"] = manifest;
  for (const [k, { name, box, wkt = NAD83_2011_TM, compound = NAD83_2011_COMPOUND, outSrs = `${ept.srs.authority}:${ept.srs.horizontal}` }] of sources.entries()) {
    files[`ept-sources/${name}.json`] = {
      bounds: manifest[k].bounds,
      metadata: { "readers.las": { minx: box[0], miny: box[1], maxx: box[2], maxy: box[3], srs: { compoundwkt: compound, wkt, horizontal: wkt, vertical: "" } } },
      path: manifest[k].path,
      pipeline: [{ filename: `/tmp/${name}.laz` }, { out_srs: outSrs, type: "filters.reprojection" }],
      points: 1000,
      srs: ept.srs,
    };
  }
  return files;
}
