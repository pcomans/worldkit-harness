// A made-up tree inventory in the DataSF street-tree export's columns
// (pipeline/lib/tree-inventory.mjs, the datasf-street-trees reader), its
// trees at plan points of the synthetic place's origin (open ocean, no real
// place): the tree tests' inventory.

import { createProjection } from "../../pipeline/lib/projection.mjs";
import { ORIGIN } from "./synthetic/place.mjs";

const projection = createProjection(ORIGIN);
const lonLat = (p) => projection.toLonLat(p).map((v) => Number(v.toFixed(8)));
export const DATASF_HEADER = ["treeid", "legalstatus", "species", "description", "siteorder", "siteinfo", "planttype", "planter", "waterresponsibility", "planteddate", "mapdbh", "plotsize", "xcoord", "ycoord", "latitude", "longitude", "point", "supervisordistrict", "analysis_neighborhood", "dbhrange", "cnn", "roadwaydescription", "onstreet", "crossstreet", "zip_code", "data_as_of", "data_loaded_at"];
const csvField = (v) => (v == null ? "" : /[",\n]/u.test(String(v)) ? `"${String(v).replace(/"/gu, '""')}"` : String(v));
/** A made-up inventory in the DataSF street-tree export's columns: rows [{ id, species, at (plan) or null, dbh, as_of }]. */
export function datasfCsv(rows, header = DATASF_HEADER, project = lonLat) {
  const line = (r) => {
    const [lon, lat] = r.at ? project(r.at) : [null, null];
    const values = { treeid: r.id, legalstatus: "Made up", species: r.species, description: "made up", siteorder: "1", planttype: "Tree", mapdbh: r.dbh, latitude: lat, longitude: lon, data_as_of: r.as_of ?? "2026-01-02" };
    return header.map((h) => csvField(values[h])).join(",");
  };
  return `${[header.join(","), ...rows.map(line)].join("\r\n")}\r\n`;
}
