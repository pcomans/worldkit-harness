// The one datum path (docs/FETCH.md, Datums; docs/LEARNINGS.md, Sources,
// One frame for every source): every geographic source the harness reads
// states its horizontal and vertical datum, and goes through this module
// to the build's single frame. A datum this module does not handle is
// refused, named, with where it was met; there is no default and no
// second path.
//
// The frame (BUILD_FRAME): horizontal WGS 84 as ESRI:108190
// (WGS_1984_(ITRF00)_To_NAD_1983) gives it from NAD83: the transformation
// the USGS 3DEP ImageServer applies to a terrain export asked for in
// EPSG:4326 (measured 2026-12-04: its NAD83 and WGS 84 exports of one
// window lie (-1.17, +0.54) m apart where this transformation gives
// (-1.162, +0.551) m), and the frame the map is drawn in. Vertical: NAVD88
// (orthometric heights, metres; the geoid model a survey used is not part
// of the code: two models differ by centimetres, which the derive steps'
// ground check against the terrain bounds).
//
// Handled horizontal datums:
// - "WGS 84": the frame itself.
// - "NAD83(2011)" (EPSG datum 1116): to WGS 84 by ESRI:108190 inverted, a
//   seven-parameter Helmert done by proj4 as +towgs84 (position-vector
//   rotations: the coordinate-frame rotations of the published forward
//   transformation, whose inverse flips every sign, flipped again). It
//   reproduces PROJ's own (cct -I ESRI:108190) to 0.1 mm.
// Plain "NAD83" names no realization (NAD83(1986), (HARN), (2011) lie up to
// a metre apart) and is refused. A WKT carrying its own TOWGS84 is refused:
// the transformation is chosen here, by the datum's name, never by a file.
// WKT is read as WKT1 only (requireWkt1): WKT2 can wrap a coordinate
// system with its own transformation (BOUNDCRS), which proj4 applies, and
// no source the harness reads writes it.
//
// Handled vertical datums: "NAVD88". Each source states its height datum
// as a code in its source record, taken from what its provider publishes
// (the terrain: the 3DEP catalog's VerticalDatum, sources.json
// terrain.vertical_datum; a LAS tile or an EPT's sources: their WKT's
// VERT_DATUM; the survey: survey.json vertical_datum), and every one goes
// through requireVertical. The owner's reasoning (2026-12-04): at planet
// scale every source must state its height datum and is converted through
// one function; a new region adds a row to this table, never a new path;
// the derive steps' ground check (the lidar against the terrain, a source
// more than 0.25 m off refused) is what confirms each region's row. With
// one row the conversion is the identity.
//
// The map (OpenStreetMap), place files and T2 addresses are WGS 84 by their
// definition (docs/FETCH.md, Datums): the frame, with nothing to read.
//
// One named exception (UNSTATED_DATUM, the owner's decision of 2026-12-04):
// the bridge inventory (reader "fhwa-nbi-delimited") states no datum, and is
// let through without one, because its positions are used only to match
// decks to inventory records, at about 30 m (docs/DECKS.md). Any other
// source that states no datum is refused by name.

import { createRequire } from "node:module";

import { invariant } from "./util.mjs";

const require = createRequire(import.meta.url);
const proj4 = require("proj4");

export const BUILD_FRAME = Object.freeze({ horizontal: "WGS 84", vertical: "NAVD88" });

// The transformation that defines the frame, by name: the 3DEP terrain
// service's own (its exports in EPSG:4326 are made with it).
export const FRAME_TRANSFORMATION = "ESRI:108190 (WGS_1984_(ITRF00)_To_NAD_1983)";

// ESRI:108190 inverted (NAD83 -> WGS 84), as proj4's +towgs84: metres,
// arc-seconds (position vector), parts per million.
export const NAD83_2011_TO_WGS84 = Object.freeze({
  name: `${FRAME_TRANSFORMATION}, inverted`,
  towgs84: [-0.9956, 1.9013, 0.5215, 0.025915, 0.009426, 0.011599, -0.00062],
});

const HORIZONTAL = Object.freeze({
  "WGS 84": null,
  "NAD83(2011)": NAD83_2011_TO_WGS84,
});
const VERTICAL = Object.freeze(["NAVD88"]);

const handledHorizontal = () => Object.keys(HORIZONTAL).join(", ");

/**
 * The step from a source's horizontal datum to the frame: a function
 * [lon, lat] (degrees, on that datum) -> [lon, lat] (the frame), the same
 * array back for the frame itself. `where` names the source in a refusal.
 */
export function horizontalStep(datum, where) {
  invariant(typeof datum === "string" && Object.hasOwn(HORIZONTAL, datum), `${where}: horizontal datum ${JSON.stringify(datum)} is not one the harness handles (${handledHorizontal()}; a bare NAD83 names no realization): the source cannot be placed in the build's frame`);
  const step = HORIZONTAL[datum];
  if (step == null) return (lonLat) => lonLat;
  const converter = proj4(`+proj=longlat +ellps=GRS80 +towgs84=${step.towgs84.join(",")} +no_defs`, "WGS84");
  return (lonLat) => converter.forward([lonLat[0], lonLat[1]]);
}

/** Refuses a vertical datum other than the frame's; returns it. */
export function requireVertical(code, where) {
  invariant(typeof code === "string" && VERTICAL.includes(code), `${where}: vertical datum ${JSON.stringify(code)} is not one the harness handles (${VERTICAL.join(", ")}): its heights cannot be placed in the build's frame`);
  return code;
}

// The sources let through without a stated datum, by reader, with why: the
// only one is the bridge inventory.
export const UNSTATED_DATUM = Object.freeze({
  "fhwa-nbi-delimited": "datum unstated, used only to match decks to inventory records, at about 30 m",
});

// --- From the sources' own words --------------------------------------------

// Horizontal datums by EPSG datum code, and by the names the sources' WKT1
// gives them (the USGS EPT and its sources; plain NAD83's, to refuse it named).
const DATUM_CODES = Object.freeze({ 6326: "WGS 84", 1116: "NAD83(2011)", 6269: "NAD83" });
const DATUM_NAMES = Object.freeze({
  "wgs_1984": "WGS 84",
  "nad83 (national spatial reference system 2011)": "NAD83(2011)",
  "north_american_datum_1983": "NAD83",
});
// Vertical datums by the names the sources give them: a WKT1 VERT_DATUM
// (the USGS EPT's sources) and the 3DEP catalog's VerticalDatum.
const VERTICAL_NAMES = Object.freeze({
  "north american vertical datum 1988": "NAVD88",
  "north american vertical datum of 1988 (navd 88)": "NAVD88",
});
/** The vertical datum a source names in words, or a refusal. */
export function verticalOfName(name, where) {
  const code = VERTICAL_NAMES[String(name).trim().toLowerCase()];
  invariant(code, `${where}: vertical datum "${name}" is not one the harness knows (${VERTICAL.join(", ")})`);
  return requireVertical(code, where);
}

const WKT1_ROOTS = Object.freeze(["PROJCS", "GEOGCS", "COMPD_CS"]);

/**
 * Refuses a WKT the harness does not read: one that is not WKT1 (its root
 * not PROJCS, GEOGCS or COMPD_CS: WKT2 named by its root), or that carries
 * its own TOWGS84 transformation. Every WKT goes through it before proj4.
 */
export function requireWkt1(wkt, where) {
  invariant(typeof wkt === "string" && wkt.trim() !== "", `${where}: no WKT to read a datum from`);
  const root = /^\s*([A-Z][A-Z0-9_]*)\[/u.exec(wkt)?.[1];
  invariant(WKT1_ROOTS.includes(root), `${where}: its WKT is ${root ? `${root}[...]` : JSON.stringify(wkt.trim().slice(0, 40))}, not WKT1 (${WKT1_ROOTS.join(", ")}): the harness reads WKT1 only (pipeline/lib/datum.mjs)`);
  invariant(!/TOWGS84\[/iu.test(wkt), `${where}: its WKT carries its own TOWGS84 transformation; the harness chooses the transformation by the datum's name (pipeline/lib/datum.mjs) and reads no file's own`);
}

// The bracketed node starting at `at` (its keyword's first letter): its text.
function nodeAt(text, at) {
  let depth = 0;
  for (let k = text.indexOf("[", at); k < text.length; k += 1) {
    if (text[k] === "[") depth += 1;
    else if (text[k] === "]") {
      depth -= 1;
      if (depth === 0) return text.slice(at, k + 1);
    }
  }
  return null;
}

// A node's name (its first quoted string) and its EPSG code (its own
// AUTHORITY["EPSG","n"], the last at depth one, not a child's).
function nameAndCode(node) {
  const name = /^[A-Z_]+\["([^"]*)"/u.exec(node)?.[1] ?? null;
  let depth = 0;
  let code = null;
  for (let k = 0; k < node.length; k += 1) {
    if (node[k] === "[") depth += 1;
    else if (node[k] === "]") depth -= 1;
    else if (depth === 1 && node.startsWith("AUTHORITY[", k) && /[,[]/u.test(node[k - 1])) {
      const m = /^AUTHORITY\["EPSG",\s*"(\d+)"/u.exec(node.slice(k));
      if (m) code = Number(m[1]);
    }
  }
  return { name, code };
}

/**
 * The datums a WKT1 names: { horizontal, vertical }, each as this module's
 * code. Both must be stated (a compound system, COMPD_CS, for the
 * vertical); WKT2, a horizontal datum it does not know, plain NAD83, a
 * TOWGS84 in it, or no vertical system is refused.
 */
export function datumOfWkt(wkt, where) {
  requireWkt1(wkt, where);
  // The horizontal datum: the first DATUM (a VERT_DATUM is not one).
  const at = /(?<![A-Z_])DATUM\[/u.exec(wkt);
  invariant(at, `${where}: its WKT names no datum`);
  const h = nameAndCode(nodeAt(wkt, at.index));
  const horizontal = (h.code != null ? DATUM_CODES[h.code] : null) ?? DATUM_NAMES[String(h.name).trim().toLowerCase()] ?? null;
  invariant(horizontal, `${where}: horizontal datum "${h.name}"${h.code != null ? ` (EPSG ${h.code})` : ""} is not one the harness knows (${handledHorizontal()})`);
  horizontalStep(horizontal, `${where} (datum "${h.name}")`);
  const v = /VERT_DATUM\[/u.exec(wkt);
  invariant(v, `${where}: its WKT names no vertical datum (no VERT_DATUM): its heights cannot be placed in the build's frame; give a compound system (COMPD_CS) with --crs`);
  const vertical = verticalOfName(nameAndCode(nodeAt(wkt, v.index)).name, where);
  return { horizontal, vertical };
}
