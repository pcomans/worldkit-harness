// A public inventory of trees (docs/CHUNK_FORMAT.md, Trees): one
// publisher's published file read by its named reader, each record a tree
// with its position, species as written and trunk size. The tree derive step
// (pipeline/derive-trees.mjs) joins it to the map's trees; the build never
// reads it.
//
// The readers, by name. Each reads one publisher's format, by its column
// names, and refuses a file without them, naming what is missing.

import { readFileSync } from "node:fs";

import { taxonOf } from "./tree-species.mjs";
import { invariant } from "./util.mjs";

const CM_PER_INCH = 2.54;

/**
 * RFC 4180 CSV: rows of fields, a field in double quotes holding commas,
 * line breaks and doubled quotes; a line break is LF or CRLF. Throws on a
 * quote left open.
 */
export function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = "";
  let quoted = false;
  for (let k = 0; k < text.length; k += 1) {
    const c = text[k];
    if (quoted) {
      if (c === '"' && text[k + 1] === '"') {
        field += '"';
        k += 1;
      } else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"' && field === "") quoted = true;
    else if (c === ",") {
      row.push(field);
      field = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[k + 1] === "\n") k += 1;
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else field += c;
  }
  invariant(!quoted, "CSV: a quoted field is not closed before the end of the file");
  if (field !== "" || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

// The San Francisco Street Tree Inventory (San Francisco Public Works on
// DataSF, dataset tkzw-k3nq), its CSV export. Columns read by name; the
// archived export (dataset uzd4-f6yf: TreeID, qSpecies, qSiteInfo, ...) is
// refused by name. Its species is written "Latin :: Common". Rows that are
// no tree (a stump, an empty planting or potential site, a basin, paving, a
// shrub: the publisher's own words before " :: ") are counted and left
// out; a row without coordinates is counted and left out; a tree whose
// species is blank or "Tree(s)" is a tree of unknown species.
export const DATASF_STREET_TREES = "datasf-street-trees";
const DATASF_COLUMNS = ["treeid", "species", "latitude", "longitude", "mapdbh", "data_as_of"];
const DATASF_ARCHIVED = ["TreeID", "qSpecies", "qSiteInfo"];
const NOT_A_TREE = [/^stump\b/u, /^planting site\b/u, /^potential site\b/u, /^basin\(?s?\)?$/u, /^pave$/u, /^shrub$/u];

function readDatasfStreetTrees(path) {
  const [header, ...rows] = parseCsv(readFileSync(path, "utf8"));
  invariant(header, `${path}: empty`);
  const archived = DATASF_ARCHIVED.filter((c) => header.includes(c));
  invariant(!archived.length, `${path}: the archived Street Tree List's export (columns ${archived.join(", ")}): the reader ${DATASF_STREET_TREES} reads the current San Francisco Street Tree Inventory (DataSF tkzw-k3nq)`);
  const missing = DATASF_COLUMNS.filter((c) => !header.includes(c));
  invariant(!missing.length, `${path}: no column ${missing.join(", ")} (the reader ${DATASF_STREET_TREES} reads the San Francisco Street Tree Inventory's CSV export, DataSF tkzw-k3nq)`);
  const col = Object.fromEntries(DATASF_COLUMNS.map((c) => [c, header.indexOf(c)]));
  const records = [];
  const left = { not_a_tree: {}, no_coordinates: 0 };
  let asOf = null;
  for (const r of rows) {
    if (r.length === 1 && r[0] === "") continue;
    invariant(r.length === header.length, `${path}: a row of ${r.length} fields where the header has ${header.length} (tree ${r[col.treeid] ?? "?"})`);
    const species = r[col.species].trim();
    const latin = species.split("::")[0].trim().toLowerCase();
    if (NOT_A_TREE.some((re) => re.test(latin))) {
      left.not_a_tree[latin] = (left.not_a_tree[latin] ?? 0) + 1;
      continue;
    }
    const [lat, lon] = [Number(r[col.latitude]), Number(r[col.longitude])];
    if (r[col.latitude].trim() === "" || r[col.longitude].trim() === "" || !Number.isFinite(lat) || !Number.isFinite(lon)) {
      left.no_coordinates += 1;
      continue;
    }
    const dbh = Number(r[col.mapdbh]);
    const day = r[col.data_as_of].slice(0, 10);
    if (/^\d{4}-\d{2}-\d{2}$/u.test(day) && (asOf == null || day > asOf)) asOf = day;
    records.push({
      id: r[col.treeid].trim(),
      at: [lon, lat],
      species: species === "" || /^tree\(s\)$/u.test(latin) ? null : species,
      taxon: /^tree\(s\)$/u.test(latin) ? null : taxonOf(species),
      dbh_cm: r[col.mapdbh].trim() !== "" && dbh > 0 ? Math.round(dbh * CM_PER_INCH * 10) / 10 : null,
    });
  }
  const ids = new Set();
  for (const rec of records) {
    invariant(rec.id !== "", `${path}: a tree with no treeid at ${rec.at.join(", ")}`);
    invariant(!ids.has(rec.id), `${path}: the treeid ${rec.id} twice`);
    ids.add(rec.id);
  }
  return { records, left, as_of: asOf };
}

export const TREE_INVENTORY_READERS = Object.freeze({
  [DATASF_STREET_TREES]: {
    read: readDatasfStreetTrees,
    source: Object.freeze({
      reader: DATASF_STREET_TREES,
      publisher: "San Francisco Public Works, on DataSF: the San Francisco Street Tree Inventory (dataset tkzw-k3nq)",
      hosts: ["data.sfgov.org", "data.sf.gov"],
      credit: "San Francisco Public Works: San Francisco Street Tree Inventory, DataSF",
      licence: "Open Data Commons Public Domain Dedication and License (ODC PDDL), as the dataset's metadata states it (read 2026-12-20).",
    }),
  },
});

/**
 * An inventory file read by its named reader: { reader, records: [{ id,
 * at: [lon, lat], species (as written, or null), taxon (taxonOf, or null),
 * dbh_cm (or null) }], left: { not_a_tree: { what: n }, no_coordinates },
 * as_of (the latest day the records are of, or null), source }.
 */
export function readTreeInventory(path, readerName) {
  const reader = TREE_INVENTORY_READERS[readerName];
  invariant(reader, `the tree inventory reader "${readerName}" is no reader the harness has (${Object.keys(TREE_INVENTORY_READERS).join(", ")})`);
  return { reader: readerName, ...reader.read(path), source: reader.source };
}
