// A piece the build fails on for its acknowledgements (unsolved.mjs
// pieceFailing: a spot in its touches its footprint does not touch) is said
// on the console, every reason, in a full build and a cut-down one, not
// only in todo.json; and the suspect finder lists it in its "known" family.

import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

import { EAST_CELL, EAST_GRID, writeWorldPlace } from "./fixtures/world-place.mjs";
import { temporaryDir } from "./helpers.mjs";

const run = (script, args) => new Promise((done) => {
  execFile(process.execPath, [fileURLToPath(new URL(`../pipeline/${script}`, import.meta.url)), ...args], { maxBuffer: 64 * 2 ** 20 }, (error, stdout, stderr) => done({ code: error ? error.code : 0, output: `${stdout}${stderr}` }));
});

test("a piece's failing acknowledgements are printed, each, in a full and a cut-down build; the finder lists them", { timeout: 300_000 }, async () => {
  const dir = temporaryDir();
  const { place } = writeWorldPlace(join(dir, "a"), { layerBridge: true, staleTouches: true });
  const full = await run("build-slice.mjs", [place, join(dir, "a", "full"), "--grade", `--start=${EAST_CELL}`]);
  assert.equal(full.code, 1);
  const todo = JSON.parse(readFileSync(join(dir, "a", "full", "todo.json"), "utf8"));
  assert.ok(todo.pieceFailing.length > 0);
  const said = (output) => todo.pieceFailing.every((p) => output.includes(`fails the build: the piece ${p.piece}: ${p.why}`));
  assert.ok(said(full.output), full.output.slice(-2000));
  const cut = await run("build-slice.mjs", [place, join(dir, "a", "cut"), "--grade", `--start=${EAST_CELL}`, `--cells=${EAST_GRID.join(",")}`]);
  assert.equal(cut.code, 1);
  assert.ok(said(cut.output), cut.output.slice(-2000));
  const found = await run("suspects.mjs", [place, join(dir, "a", "full")]);
  assert.equal(found.code, 0, found.output);
  const list = JSON.parse(readFileSync(join(dir, "a", "full", "suspects.json"), "utf8"));
  const failing = list.suspects.filter((s) => s.kind === "piece_failing");
  assert.deepEqual(failing.map((s) => [s.family, s.class, s.measured]), [["known", "ranked", false]]);
  assert.equal(failing[0].members.length, todo.pieceFailing.length, "each reason a member, with its text");
  assert.equal(list.families.known.measured[0], failing[0].id, "first in the known family");
  assert.match(readFileSync(join(dir, "a", "world/selections/world-test", "suspects-summary.md"), "utf8"), new RegExp(`\\*\\*fails the build\\*\\* \`${failing[0].id}\``, "u"));
});
