// The reader of the US National Bridge Inventory's delimited files
// (FHWA, one file per state per year: docs/DECKS.md, The inventory of
// structures), the source reader named "fhwa-nbi-delimited". It reads only
// the columns below, by their position, and refuses a file whose header
// does not name the item expected at each of them.
//
// The positions are the publisher's record format, not guessed: the NBI
// Record Format (FHWA, https://www.fhwa.dot.gov/bridge/nbi/format.cfm,
// read 2026-11-27 from the Internet Archive's copy of 2026-07-15, the live
// page answering "SERVER ERROR") lists the record's items in order; a
// delimited file holds the same items in that order, one field an item,
// an item with segments (5A to 5E, 6A and 6B, ...) as its segments, and
// after item 116 the download-only fields but "Washington Headquarters
// Use" (checked on a real file: docs/DECKS.md, The inventory of
// structures). Delimited files are comma
// separated and their text qualifier is a single quote (the download page,
// https://www.fhwa.dot.gov/bridge/nbi/ascii2025.cfm). The values are coded
// as the Recording and Coding Guide for the Structure Inventory and
// Appraisal of the Nation's Bridges says (FHWA, report FHWA-PD-96-001,
// December 1995, https://www.fhwa.dot.gov/bridge/mtguide.pdf), in metres
// (the header's _MT_), with the decimal point written where the guide's
// fixed-width record has it assumed (as the publisher's files write it).

import { readFileSync } from "node:fs";

import { invariant } from "./util.mjs";

export const NBI_READER = "fhwa-nbi-delimited";

// The publisher, the documents read and the licence as the publisher's
// pages state it (docs/FETCH.md, A public inventory of structures).
export const NBI_SOURCE = Object.freeze({
  reader: NBI_READER,
  publisher: "U.S. Department of Transportation, Federal Highway Administration (FHWA): the National Bridge Inventory",
  hosts: ["www.fhwa.dot.gov"],
  layout: "https://www.fhwa.dot.gov/bridge/nbi/format.cfm",
  coding_guide: "https://www.fhwa.dot.gov/bridge/mtguide.pdf",
  credit: "Federal Highway Administration, U.S. Department of Transportation: National Bridge Inventory",
  licence: "No licence or terms of use are stated by the publisher: the NBI download page (https://www.fhwa.dot.gov/bridge/nbi/ascii2025.cfm) names none, and the notice every file's download passes through (https://www.fhwa.dot.gov/bridge/nbi/disclaim.cfm) quotes only 23 U.S.C. 409 (such data may not be discovered or admitted as evidence in an action for damages at a location it names). data.gov's catalog record of the National Bridge Inventory, publisher FHWA, gives the U.S. Public Domain label (http://www.usa.gov/publicdomain/label/1.0/). A work of the U.S. federal government (17 U.S.C. 105): in the public domain in the United States.",
  licence_read: "2026-11-27: the FHWA pages from the Internet Archive's copies (ascii2025.cfm of 2026-07-18, disclaim.cfm of 2025-10-17; the live pages answered \"SERVER ERROR\"); data.gov's catalog page national-bridge-inventory-d7f86, live.",
});

// The columns read: our name, the record format's item, the header's name
// for it, its position (0-based) in a delimited line.
export const NBI_COLUMNS = Object.freeze([
  { name: "state", item: "1", header: "STATE_CODE_001", column: 0 },
  { name: "structure_number", item: "8", header: "STRUCTURE_NUMBER_008", column: 1 },
  { name: "features_intersected", item: "6A", header: "FEATURES_DESC_006A", column: 10 },
  { name: "facility_carried", item: "7", header: "FACILITY_CARRIED_007", column: 12 },
  { name: "latitude", item: "16", header: "LAT_016", column: 19 },
  { name: "longitude", item: "17", header: "LONG_017", column: 20 },
  { name: "year_built", item: "27", header: "YEAR_BUILT_027", column: 26 },
  { name: "lanes_on", item: "28A", header: "TRAFFIC_LANES_ON_028A", column: 27 },
  { name: "service_on", item: "42A", header: "SERVICE_ON_042A", column: 45 },
  { name: "main_kind", item: "43A", header: "STRUCTURE_KIND_043A", column: 47 },
  { name: "main_type", item: "43B", header: "STRUCTURE_TYPE_043B", column: 48 },
  { name: "approach_kind", item: "44A", header: "APPR_KIND_044A", column: 49 },
  { name: "approach_type", item: "44B", header: "APPR_TYPE_044B", column: 50 },
  { name: "main_spans", item: "45", header: "MAIN_UNIT_SPANS_045", column: 51 },
  { name: "approach_spans", item: "46", header: "APPR_SPANS_046", column: 52 },
  { name: "max_span_m", item: "48", header: "MAX_SPAN_LEN_MT_048", column: 54 },
  { name: "structure_length_m", item: "49", header: "STRUCTURE_LEN_MT_049", column: 55 },
  { name: "roadway_width_m", item: "51", header: "ROADWAY_WIDTH_MT_051", column: 58 },
  { name: "deck_width_m", item: "52", header: "DECK_WIDTH_MT_052", column: 59 },
  { name: "parallel", item: "101", header: "PARALLEL_STRUCTURE_101", column: 100 },
  { name: "year_reconstructed", item: "106", header: "YEAR_RECONSTRUCTED_106", column: 105 },
]);

// The coding guide's codes, for the listing (Items 42A, 43A, 43B).
export const SERVICE_ON = Object.freeze({ 1: "highway", 2: "railroad", 3: "pedestrian-bicycle", 4: "highway-railroad", 5: "highway-pedestrian", 6: "overpass at an interchange or second level of a multilevel interchange", 7: "third level (interchange)", 8: "fourth level (interchange)", 9: "building or plaza", 0: "other" });
export const KIND_OF_MATERIAL = Object.freeze({ 1: "concrete", 2: "concrete continuous", 3: "steel", 4: "steel continuous", 5: "prestressed concrete", 6: "prestressed concrete continuous", 7: "wood or timber", 8: "masonry", 9: "aluminum, wrought iron or cast iron", 0: "other" });
export const TYPE_OF_DESIGN = Object.freeze({
  "01": "slab", "02": "stringer/multi-beam or girder", "03": "girder and floorbeam system", "04": "tee beam", "05": "box beam or girders, multiple", "06": "box beam or girders, single or spread",
  "07": "frame", "08": "orthotropic", "09": "truss, deck", 10: "truss, thru", 11: "arch, deck", 12: "arch, thru", 13: "suspension", 14: "stayed girder", 15: "movable, lift", 16: "movable, bascule",
  17: "movable, swing", 18: "tunnel", 19: "culvert", 20: "mixed types", 21: "segmental box girder", 22: "channel beam", "00": "other",
});

// A delimited line's fields: comma separated; a field opening with the
// text qualifier (a single quote) runs to the next quote followed by a
// comma or the line's end, quotes removed. Throws on a quote not closed so.
export function splitNbiLine(line) {
  const fields = [];
  let at = 0;
  for (;;) {
    if (line[at] === "'") {
      let end = line.indexOf("'", at + 1);
      while (end !== -1 && end + 1 < line.length && line[end + 1] !== ",") end = line.indexOf("'", end + 1);
      invariant(end !== -1, `a text field opened at character ${at + 1} is not closed by a quote before a comma or the line's end`);
      fields.push(line.slice(at + 1, end));
      at = end + 1;
    } else {
      const comma = line.indexOf(",", at);
      fields.push(line.slice(at, comma === -1 ? line.length : comma));
      at = comma === -1 ? line.length : comma;
    }
    if (at >= line.length) return fields;
    at += 1;
    if (at === line.length) {
      fields.push("");
      return fields;
    }
  }
}

// Degrees from the guide's DDMMSSss (latitude, 8 digits) or DDDMMSSss
// (longitude, 9), the decimal point assumed; null when coded all zeros
// (the guide allows it off STRAHNET and the NHS) or not a position.
function dmsDegrees(code) {
  if (!/^\d+$/u.test(code)) return null;
  const value = Number(code);
  if (value === 0) return null;
  const degrees = Math.floor(value / 1e6);
  const minutes = Math.floor(value / 1e4) % 100;
  const seconds = (value % 1e4) / 100;
  if (minutes >= 60 || seconds >= 60) return null;
  return degrees + minutes / 60 + seconds / 3600;
}

const NUMBER = /^-?\d+(?:\.\d+)?$/u;

/**
 * Reads a delimited NBI file (the latin-1 text the publisher sends, CRLF
 * or LF lines, a header line first). Refuses, naming the file and line: a
 * header that does not name, at a column read, the item expected there; a
 * line with another number of fields than the header; a number that does
 * not read as one; a structure number given twice. Returns { records,
 * unplaced, header_fields, lines }: records [{ id ("<state>:<structure
 * number>"), state, structure_number, lon, lat (degrees, west negative:
 * the inventory codes US longitudes west without a sign), facility_carried,
 * features_intersected, year_built, year_reconstructed (null for none or
 * not given),
 * lanes_on, service_on, main: { kind, type }, approach: { kind, type },
 * main_spans, approach_spans, max_span_m, structure_length_m,
 * roadway_width_m, deck_width_m (null where coded 0: no deck, a fill over
 * a culvert), parallel (R, L or N), line }]; unplaced [{ id, line, why }]:
 * records with no readable position, which no rule can place.
 */
export function readNbiDelimited(path) {
  const text = readFileSync(path, "latin1");
  const lines = text.split("\n").map((line) => (line.endsWith("\r") ? line.slice(0, -1) : line));
  if (lines.at(-1) === "") lines.pop();
  const where = (n) => `${path}, line ${n}`;
  invariant(lines.length > 0, `${path}: empty, not an NBI delimited file`);
  const header = lines[0].split(",");
  for (const c of NBI_COLUMNS) {
    invariant(header[c.column] === c.header, `${where(1)}: column ${c.column + 1} is ${header[c.column] === undefined ? "missing" : `"${header[c.column]}"`}, the NBI record format puts item ${c.item} (${c.header}) there: not the layout this reader reads (${NBI_SOURCE.layout})`);
  }
  const records = [];
  const unplaced = [];
  const seen = new Map();
  for (let k = 1; k < lines.length; k += 1) {
    const n = k + 1;
    let fields;
    try {
      fields = splitNbiLine(lines[k]);
    } catch (error) {
      throw new Error(`${where(n)}: ${error.message}`, { cause: error });
    }
    invariant(fields.length === header.length, `${where(n)}: ${fields.length} fields, the header has ${header.length}`);
    const raw = Object.fromEntries(NBI_COLUMNS.map((c) => [c.name, fields[c.column].trim()]));
    const number = (name, { whole = false } = {}) => {
      const value = raw[name];
      const c = NBI_COLUMNS.find((x) => x.name === name);
      invariant(NUMBER.test(value) && (!whole || /^\d+$/u.test(value)), `${where(n)}: item ${c.item} (${c.header}) is "${value}", not a ${whole ? "whole number" : "number"}`);
      return Number(value);
    };
    const id = `${raw.state}:${raw.structure_number}`;
    invariant(raw.structure_number !== "", `${where(n)}: no structure number (item 8)`);
    invariant(!seen.has(id), `${where(n)}: the structure ${id} is given again (first on line ${seen.get(id)})`);
    seen.set(id, n);
    const lat = dmsDegrees(raw.latitude);
    const lonWest = dmsDegrees(raw.longitude);
    if (lat == null || lonWest == null) {
      unplaced.push({ id, line: n, why: `its position is not readable as degrees, minutes and seconds (item 16 "${raw.latitude}", item 17 "${raw.longitude}"; all zeros is allowed off STRAHNET and the NHS)` });
      continue;
    }
    const deck = number("deck_width_m");
    // Item 106 is 0000 for no reconstruction; left blank (as some records
    // leave it: docs/DECKS.md) it is not given: both null.
    const reconstructed = raw.year_reconstructed === "" ? 0 : number("year_reconstructed", { whole: true });
    records.push({
      id, state: raw.state, structure_number: raw.structure_number, lon: -lonWest, lat,
      facility_carried: raw.facility_carried, features_intersected: raw.features_intersected,
      year_built: number("year_built", { whole: true }), year_reconstructed: reconstructed === 0 ? null : reconstructed,
      lanes_on: number("lanes_on", { whole: true }), service_on: raw.service_on,
      main: { kind: raw.main_kind, type: raw.main_type }, approach: { kind: raw.approach_kind, type: raw.approach_type },
      main_spans: number("main_spans", { whole: true }), approach_spans: number("approach_spans", { whole: true }),
      max_span_m: number("max_span_m"), structure_length_m: number("structure_length_m"),
      roadway_width_m: number("roadway_width_m"), deck_width_m: deck === 0 ? null : deck,
      parallel: raw.parallel, line: n,
    });
  }
  // A header and no record: no inventory (a file cut short, or a state's
  // file of another layout read as empty), never pinned or listed as one.
  invariant(records.length + unplaced.length > 0, `${path}: a header and no record: not an inventory of structures`);
  return { records, unplaced, header_fields: header.length, lines: lines.length };
}

// A structure type in words ("prestressed concrete continuous box beam or
// girders, single or spread"), from its kind (43A/44A) and type (43B/44B).
export function structureTypeText({ kind, type }) {
  return `${KIND_OF_MATERIAL[kind] ?? `kind ${kind} (no such code)`} ${TYPE_OF_DESIGN[type] ?? `type ${type} (no such code)`}`;
}
