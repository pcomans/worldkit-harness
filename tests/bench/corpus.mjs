#!/usr/bin/env node
// Runs every corpus file (*.json, *.json.gz) in the given directories through
// the production code, judged without a polygon library
// (tests/corpus-check.mjs, docs/CORPUS.md). npm test runs the curated corpus
// in tests/corpus; the full one lives outside the repository:
//
//   npm run corpus -- <dir> [...] [--hang-ms N] [--workers N]

import { readdirSync } from "node:fs";
import { join } from "node:path";

import { runCorpus } from "../corpus-check.mjs";

const args = process.argv.slice(2);
const option = (name) => {
  const at = args.indexOf(name);
  if (at < 0) return undefined;
  const [, value] = args.splice(at, 2);
  return Number(value);
};
const options = Object.fromEntries([["hangMs", option("--hang-ms")], ["workers", option("--workers")]].filter(([, value]) => value !== undefined));
if (args.length === 0) throw new Error("usage: npm run corpus -- <dir> [...] [--hang-ms N] [--workers N]");
const files = args.flatMap((dir) => readdirSync(dir).filter((name) => /\.json(\.gz)?$/u.test(name)).sort().map((name) => join(dir, name)));
const started = Date.now();
const { cases, skipped, failures } = await runCorpus(files, options);
for (const failure of failures) console.log("FAIL", JSON.stringify(failure));
console.log(`${files.length} files, ${cases} cases, ${skipped} skipped (union and difference calls), ${failures.length} failures, ${((Date.now() - started) / 1000).toFixed(1)} s`);
process.exitCode = failures.length > 0 ? 1 : 0;
