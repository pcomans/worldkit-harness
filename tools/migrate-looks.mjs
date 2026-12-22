// [Building looks] Rewrites every look of a places tree to the current catalogue.
//
// Rewrite every look of a places tree to the kit's catalogue by the
// committed migration to it (pipeline/migrations/catalogue-1.5-to-1.6.mjs;
// docs/LOOKS.md, Catalogue migrations).
//
//   node tools/migrate-looks.mjs --date=YYYY-MM-DD [--readings=<file>] [--write] <dir>
//
// Every look.json under <dir> is converted, or none is: one refusal (a look
// not at 1.5, an output the kit's reader refuses) stops the run before
// anything is written. Without --write nothing is written (a dry run).
// Prints, per field the migration touched, how many answers it carried,
// inferred and did not ask. Exit 1 on a refusal, 2 on a wrong command.

import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { MIGRATION, migrateAll } from "../pipeline/migrations/catalogue-1.5-to-1.6.mjs";

const args = process.argv.slice(2);
const date = args.find((a) => a.startsWith("--date="))?.slice(7);
const file = args.find(a => a.startsWith("--readings="))?.slice(11);
const write = args.includes("--write");
const dirs = args.filter((a) => !a.startsWith("--"));
const unknown = args.filter((a) => a.startsWith("--") && !a.startsWith("--date=") && !a.startsWith("--readings=") && a !== "--write");
if (dirs.length !== 1 || !date || unknown.length) {
  console.error("usage: node tools/migrate-looks.mjs --date=YYYY-MM-DD [--readings=<file>] [--write] <dir>");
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
  console.error(`no look.json under ${dirs[0]}: nothing converted`);
  process.exit(1);
}
files.sort();
const texts = files.map((f) => readFileSync(f, "utf8"));
let out;
try {
  const readings = file ? JSON.parse(readFileSync(file, "utf8")) : [];
  if (!Array.isArray(readings)) throw Error("readings must be an array");
  out = migrateAll(files.map((f, k) => ({ label: f, look: JSON.parse(texts[k]) })), { date, readings });
} catch (e) {
  console.error(`REFUSED, nothing written: ${e.message}`);
  process.exit(1);
}
console.log(`${files.length} looks converted from catalogue ${MIGRATION.from} to ${MIGRATION.to}${write ? ", written" : " (dry run: nothing written)"}`);
console.log("field: carried / inferred / not_asked");
for (const [key, c] of Object.entries(out.counts).sort(([a], [b]) => a.localeCompare(b))) console.log(`  ${key}: ${c.carried} / ${c.inferred} / ${c.not_asked}`);
if (write) {
  files.forEach((f, k) => {
    // The file's own indentation and final newline are kept.
    const indent = /^\{\n( +)"/u.exec(texts[k])?.[1].length ?? 2;
    writeFileSync(f, `${JSON.stringify(out.looks[k], null, indent)}${texts[k].endsWith("\n") ? "\n" : ""}`);
  });
}
