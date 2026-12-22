// [Building looks] Lists the looks least certain first, so they can be re-asked.
//
// The looks least certain first (docs/LOOKS.md, Catalogue migrations): per look, how many answer fields a migration inferred
// or did not ask, and how many the writing model itself could not tell, so
// the least certain can be re-asked.
//
//   node tools/look-marks.mjs <dir>
//
// Every look.json under <dir> is read with the kit's reader (a look it
// refuses stops the run: exit 1). One line per look, sorted by inferred +
// not_asked (most first), then not_asked:
//
//   <map id>  not_asked <n>  inferred <n>  cannot_tell <n>  <folder>
//       not_asked: <param[.zone].field>, ...   inferred: ...
//
// then the totals. cannot_tell counts the model's own (looked and could not
// tell); a migration's not_asked is never counted there. Exit 2: a wrong
// command.

import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { readLook } from "../pipeline/lib/look-file.mjs";

/** Per read look: { not_asked: [field names], inferred: [...], cannot_tell: [...] }. */
export function lookMarks(read) {
  const name = (p) => `${read.parts.length > 1 ? `${p.part}:` : ""}${p.param}${p.zone ? `.${p.zone}` : ""}.${p.field}`;
  const of = (test) => read.provenance.filter(test).map(name);
  return {
    not_asked: of((p) => p.mark === "not_asked"),
    inferred: of((p) => p.mark === "inferred"),
    cannot_tell: of((p) => p.cannot_tell && p.mark !== "not_asked"),
  };
}

/** Rows sorted least certain first: { map_id, label, ...lookMarks }. */
export function leastCertain(entries) {
  const rows = entries.map(({ label, read }) => ({ map_id: read.key.map_id, label, ...lookMarks(read) }));
  const uncertain = (r) => r.not_asked.length + r.inferred.length;
  return rows.sort((a, b) => uncertain(b) - uncertain(a) || b.not_asked.length - a.not_asked.length || a.map_id.localeCompare(b.map_id));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const dirs = process.argv.slice(2);
  if (dirs.length !== 1 || dirs[0].startsWith("--")) {
    console.error("usage: node tools/look-marks.mjs <dir>");
    process.exit(2);
  }
  const files = [];
  const walk = (dir) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      if (e.isDirectory()) walk(join(dir, e.name));
      else if (e.name === "look.json") files.push(join(dir, e.name));
    }
  };
  walk(dirs[0]);
  if (files.length === 0) {
    console.error(`no look.json under ${dirs[0]}`);
    process.exit(1);
  }
  let rows;
  try {
    rows = leastCertain(files.map((f) => ({ label: dirname(f), read: readLook(JSON.parse(readFileSync(f, "utf8")), f) })));
  } catch (e) {
    console.error(`REFUSED: ${e.message}`);
    process.exit(1);
  }
  for (const r of rows) {
    console.log(`${r.map_id}  not_asked ${r.not_asked.length}  inferred ${r.inferred.length}  cannot_tell ${r.cannot_tell.length}  ${r.label}`);
    const lists = [["not_asked", r.not_asked], ["inferred", r.inferred]].filter(([, l]) => l.length).map(([k, l]) => `${k}: ${l.join(", ")}`);
    if (lists.length) console.log(`    ${lists.join("   ")}`);
  }
  const sum = (k) => rows.reduce((n, r) => n + r[k].length, 0);
  console.log(`${rows.length} looks: ${sum("not_asked")} fields not_asked, ${sum("inferred")} inferred, ${sum("cannot_tell")} cannot_tell (the models' own)`);
}
