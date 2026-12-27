// [Building looks] Counts how many painted buildings of a place wear each wall colour.
//
//   node tools/paint-shares.mjs <place.json> [--write]
//
// Reads every look.json of the place's world with the kit's reader (a look it
// refuses stops the run) and counts the main wall's colour of the outline's
// part where that wall is painted. Prints the counts, most worn first; with
// --write puts them into place.json as paint_shares (docs/PLACE.md).

import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { PAINTED } from "../pipeline/lib/inferred-look.mjs";
import { readLook } from "../pipeline/lib/look-file.mjs";

/** { colour: count } over raw looks ({ label, raw }), most worn first. */
export function paintShares(looks) {
  const counts = {};
  for (const { label, raw } of looks) {
    readLook(raw, label);
    const { answers } = raw.parts.find((part) => part.covers === "outline");
    const colour = answers.wall_colour.body.pick[0];
    if (PAINTED.has(answers.wall_material.body.pick[0]) && colour !== "cannot_tell") counts[colour] = (counts[colour] ?? 0) + 1;
  }
  return Object.fromEntries(Object.entries(counts).sort(([a, m], [b, n]) => n - m || (a < b ? -1 : 1)));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [file, ...rest] = process.argv.slice(2);
  if (!file || rest.some((arg) => arg !== "--write")) {
    console.error("node tools/paint-shares.mjs <place.json> [--write]");
    process.exit(2);
  }
  const text = readFileSync(file, "utf8"), place = JSON.parse(text), world = join(dirname(file), place.world);
  const looks = readdirSync(world, { recursive: true }).filter((path) => path.endsWith("/look.json"))
    .map((path) => ({ label: path, raw: JSON.parse(readFileSync(join(world, path), "utf8")) }));
  const shares = paintShares(looks);
  if (!Object.keys(shares).length) throw new Error(`${world}: no look of a painted building among ${looks.length}`);
  console.log(`${looks.length} looks, ${Object.values(shares).reduce((sum, n) => sum + n, 0)} painted: ${JSON.stringify(shares)}`);
  if (rest.length) writeFileSync(file, `${JSON.stringify({ ...place, paint_shares: shares }, null, text.match(/^\{\n( +)/u)?.[1])}\n`);
}
