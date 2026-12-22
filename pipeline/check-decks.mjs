#!/usr/bin/env node
// [Check a build] The drive check: can a car drive every bridge and building passage of a build.
//
// The drive check of a build's bridges and drawn building passages
// (docs/DRIVE-CHECK.md; the map read as the build reads it, passages.mjs
// readAsDrawn):
//
//   node pipeline/check-decks.mjs <place.json> <build dir> [--json=<file>] [--network]
//
// Prints each bridge's PASS or FAIL with every failed
// criterion, where and by how much, and a summary; writes the result as
// JSON (default <build dir>/drive-check.json). Exits 1 when a bridge or a
// passage fails. --network also judges every drawn road on the ground, as a report
// only (counts per criterion, the ten worst), in drive-network.json beside
// the result.

import { writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { driveCheck, driveCheckLines, networkReport } from "./lib/drive-run.mjs";

const args = process.argv.slice(2);
const option = (name) => args.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
const [placePath, out] = args.filter((a) => !a.startsWith("--"));
const unknown = args.filter((a) => a.startsWith("--") && !["json", "network"].includes(a.slice(2).split("=")[0]));
if (!placePath || !out || unknown.length) {
  console.error(`usage: node pipeline/check-decks.mjs <place.json> <build dir> [--json=<file>] [--network]${unknown.length ? `\n(unknown: ${unknown.join(" ")})` : ""}`);
  process.exit(2);
}
const started = performance.now();
const result = driveCheck(placePath, out);
for (const line of driveCheckLines(result)) console.log(line);
const file = option("json") ?? join(out, "drive-check.json");
writeFileSync(file, `${JSON.stringify(result, null, 1)}\n`);
console.log(`written ${file} (${((performance.now() - started) / 1000).toFixed(1)} s)`);
if (args.includes("--network")) {
  const report = networkReport(placePath, out);
  const nfile = join(dirname(file), "drive-network.json");
  writeFileSync(nfile, `${JSON.stringify(report, null, 1)}\n`);
  console.log(`the drawn road network (report only): ${report.routes} roads judged; ${Object.entries(report.by_criterion).map(([c, n]) => `${c} ${n}`).join(", ") || "nothing past a limit"}`);
  for (const w of report.worst) console.log(`  ${w.criterion} ${w.key} at ${w.at.join(", ")} (${w.cell}): ${w.text}`);
  console.log(`written ${nfile}`);
}
process.exit(result.summary.failing || result.summary.passages?.failing ? 1 : 0);
