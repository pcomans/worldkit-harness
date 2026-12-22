#!/usr/bin/env node
// [Build the world] Recomputes a world tree's summaries from its cells' lists, without a build.
//
// Recomputes a world tree's summaries from its cells' lists, without a
// build (docs/WORLD.md, Generated lists): node pipeline/world-lists.mjs <tree>/selections/<id>
//
// Every cell's open.json and open.md (and suspects.json and suspects.md,
// docs/SUSPECTS.md) is checked against its digest, and so is every summary
// it would replace; an edited one is named and left as it is (exit 1), as
// is a missing or old-format suspects list. Use it after a merge: take
// either side of a conflicted generated file, then run this; or rebuild
// the cell.

import { readFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { FRAME_FORMAT, writeSummaries, writeSuspectSummaries } from "./lib/world-tree.mjs";

const [root] = process.argv.slice(2);
if (!root) {
  console.error("usage: node pipeline/world-lists.mjs <tree>/selections/<id>");
  process.exit(2);
}
const path = resolve(root);
if (basename(dirname(path)) !== "selections") throw Error(root + ": expected <tree>/selections/<id>");
const frame = JSON.parse(readFileSync(join(path,"frame.json"),"utf8"));
if (frame?.format !== FRAME_FORMAT || frame.version !== 1 || frame.place !== basename(path))
  throw Error(path + ": frame.json does not identify this selection");
const failures = [...writeSummaries(root), ...writeSuspectSummaries(root)];
for (const why of failures) console.log(`fails: ${why}`);
console.log(failures.length ? `the summaries were rewritten where they could be; ${failures.length} problem${failures.length === 1 ? "" : "s"} (above: a file edited by hand, missing, or of another format)` : `the summaries of ${root} rewritten from its cells' lists`);
process.exit(failures.length ? 1 : 0);
