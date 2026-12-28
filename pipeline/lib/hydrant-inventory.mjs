// A public inventory of fire hydrants (docs/CHUNK_FORMAT.md, Hydrants): one
// publisher's list read by its named reader, each record a hydrant with its
// position and the pipe network it is on. tools/fetch-hydrants.mjs downloads
// it once, the hydrant derive step (pipeline/derive-hydrants.mjs) joins it to
// the map's, and the build never reads it.

import { readFileSync } from "node:fs";

import { invariant } from "./util.mjs";

// Two records of one network nearer than this are one hydrant written twice.
const TWICE_M = 1;
const M_PER_DEG = 111_320;
const apart = (a, b) => Math.hypot((a[0] - b[0]) * Math.cos((a[1] * Math.PI) / 180), a[1] - b[1]) * M_PER_DEG;

// San Francisco's hydrants as its Department of Emergency Management
// publishes them (ArcGIS layers 3 and 4): the high-pressure network's
// (hydrant_id its number) and the ordinary, low-pressure one's (no number of
// its own that is unique: the row's). A row of the first whose `layer` is
// W_abandoned is gone; one of the second whose comments say "in house" stands
// inside a building. Measured against 1,005 hydrants of OpenStreetMap: the
// high-pressure positions lie a median 1.9 m and a 90th percentile 4.5 m off,
// the ordinary ones 4.8 m and 9 m, most of it away from the road.
function readSfdem({ layers }, path) {
  const records = [];
  const left = { abandoned: 0, in_house: 0, twice: 0 };
  for (const r of layers["3"]) {
    if (r.layer === "W_abandoned") left.abandoned += 1;
    else records.push({ id: `hp-${r.hydrant_id.trim()}`, at: r.at, pressure: "high", within_m: 6 });
  }
  const near = new Map();
  const cell = ([lon, lat], i = 0, j = 0) => `${Math.floor(lon * 20_000) + i},${Math.floor(lat * 20_000) + j}`;
  for (const r of layers["4"]) {
    if (/\bin house\b/iu.test(r.comments ?? "")) left.in_house += 1;
    else if ([-1, 0, 1].some((i) => [-1, 0, 1].some((j) => near.get(cell(r.at, i, j))?.some((at) => apart(at, r.at) < TWICE_M)))) left.twice += 1;
    else {
      near.set(cell(r.at), [...(near.get(cell(r.at)) ?? []), r.at]);
      records.push({ id: `lp-${r.objectid_12}`, at: r.at, pressure: "low", within_m: 15 });
    }
  }
  invariant(new Set(records.map((r) => r.id)).size === records.length, `${path}: a hydrant number twice`);
  return { records, left, as_of: "2018-09-19" };
}

export const HYDRANT_READERS = Object.freeze({
  "sfdem-hydrants": {
    service: "https://services.arcgis.com/Zs2aNLFN00jrS4gG/arcgis/rest/services/Firefighting_ESF_4/FeatureServer",
    layers: { 3: { key: "objectid", fields: ["layer", "hydrant_id"] }, 4: { key: "objectid_12", fields: ["comments"] } },
    read: readSfdem,
    source: Object.freeze({
      reader: "sfdem-hydrants",
      publisher: "San Francisco Department of Emergency Management, on ArcGIS Online: Firefighting (ESF 4), item bf8559fcacbb4a62a74ab7bd5c6c008a",
      credit: "San Francisco Department of Emergency Management: Firefighting (ESF 4)",
      licence: "None stated by the publisher (read 2026-12-27). Public, with downloading allowed. Used with credit by the project owner's decision of 2026-12-27.",
    }),
  },
});

/** An inventory file (tools/fetch-hydrants.mjs) read by its named reader: {
 * reader, records: [{ id, at: [lon, lat], pressure: "high" or "low", within_m
 * (how far a mapped hydrant may be from it and be the same) }], left: the
 * rows left out, by why, as_of: the day of the publisher's data, source }. */
export function readHydrantInventory(path, name) {
  const reader = HYDRANT_READERS[name];
  invariant(reader, `the hydrant inventory reader "${name}" is no reader the harness has (${Object.keys(HYDRANT_READERS).join(", ")})`);
  const file = JSON.parse(readFileSync(path, "utf8"));
  invariant(file.service === reader.service, `${path}: from ${file.service}, not the service of ${name} (${reader.service})`);
  for (const [layer, { key, fields }] of Object.entries(reader.layers)) {
    invariant(file.layers?.[layer]?.length, `${path}: no rows of layer ${layer}`);
    for (const r of file.layers[layer]) invariant([key, ...fields].every((f) => f in r) && r.at?.every(Number.isFinite), `${path}: layer ${layer}: a row without ${[key, ...fields].join(", ")} or a position: ${JSON.stringify(r)}`);
  }
  return { reader: name, ...reader.read(file, path), source: reader.source };
}
