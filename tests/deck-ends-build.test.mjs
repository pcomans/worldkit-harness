// Where a deck meets its road, end to end (docs/DECKS.md), on the synthetic
// deck place (deck-place.mjs) whose bridge w71 ends 2 m over its road w73:
// with the survey's deck running on along w73 (derived: carried at its
// measured heights), with an abutment (nothing running on: a guessed
// transition), with a decks file of an older method (the build stops,
// naming it), and with no decks file (every deck a guess, its ends
// at the roads: joined). The road's ribbon is not drawn under the carried
// slab; the drive check follows the slab off the bridge onto the road.

import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

import { readGenerated, writeDecksFiles } from "../pipeline/lib/world-tree.mjs";
import { DECK_BEYOND, END_OVER_M, END_RUN_M, writeDeckPlace } from "./fixtures/deck-place.mjs";
import { EAST_CELL, PROJECTION, plane, squareDir } from "./fixtures/world-place.mjs";
import { temporaryDir } from "./helpers.mjs";
import { treeTiles } from "./reader.mjs";

const run = (script, args) => new Promise((done) => {
  execFile(process.execPath, [fileURLToPath(new URL(`../pipeline/${script}`, import.meta.url)), ...args], { maxBuffer: 64 * 2 ** 20 }, (error, stdout, stderr) => done({ code: error ? error.code : 0, output: `${stdout}${stderr}` }));
});
const readJson = (path) => JSON.parse(readFileSync(path, "utf8"));
// Every T0 tile of a build's world tree, read back (tests/reader.mjs).
const tilesOf = (out) => treeTiles(out, { projection: PROJECTION });
// T0 triangles whose middle lies in plan box [x0, n0, x1, n1]: the road's ribbon's, and the slabs' tops.
function inBox(tiles, [x0, n0, x1, n1]) {
  const mid = (p) => [(p[0][0] + p[1][0] + p[2][0]) / 3, -(p[0][2] + p[1][2] + p[2][2]) / 3, (p[0][1] + p[1][1] + p[2][1]) / 3];
  const inside = ([x, n]) => x > x0 && x < x1 && n > n0 && n < n1;
  const ribbon = tiles.flatMap((t) => t.triangles.filter((tri) => tri.key === "road:vehicle").map((tri) => mid(tri.points))).filter(inside);
  // A slab's top: its triangles facing up (world y).
  const facingUp = (p) => {
    const [u, v] = [1, 2].map((k) => [0, 1, 2].map((a) => p[k][a] - p[0][a]));
    return u[2] * v[0] - u[0] * v[2] > 1e-9;
  };
  const tops = tiles.flatMap((t) => t.decks.flatMap((d) => d.triangles.map((tri) => tri.points))).filter(facingUp).map(mid).filter(inside);
  return { ribbon, tops };
}
const w71 = (todo) => todo.decks.decks.find((d) => d.key === "w71");
const eastEnd = (todo) => w71(todo).lists.joins.find((j) => j.end === "end");

test("deck ends end to end: measured running on, an abutment, an older method refused, map only; the ribbon left out under the slab; the drive check on it", { timeout: 900_000 }, async () => {
  // The survey's deck running on 16 m along w73 beyond the map's end of the bridge.
  const dir = temporaryDir();
  const { place, root, points, survey } = writeDeckPlace(dir, { ends: "continued" });
  const d = await run("derive-decks.mjs", [place, points, `--survey=${survey}`]);
  assert.equal(d.code, 0, d.output);
  const file = join(squareDir(join(root,"selections/world-test"), EAST_CELL), "decks.json");
  const body = readGenerated(file);
  assert.equal(body.method.version, 6);
  const read = body.decks.find((e) => e.source_key === "w71").beyond;
  assert.deepEqual(read.map((b) => [b.end, b.roads]), [["start", ["w70"]], ["end", ["w73"]]]);
  // Read every STATION_M from the end, w73's 20 m to its end.
  assert.deepEqual(read[1].stations.map((r) => Math.round(r[0])), [0, 2, 4, 6, 8, 10, 12, 14, 16, 18, 20]);

  const out1 = join(dir, "out1");
  const b1 = await run("build-slice.mjs", [place, out1, "--grade"]);
  assert.equal(b1.code, 0, b1.output.slice(-4000));
  const todo1 = readJson(join(out1, "todo.json"));
  const e1 = eastEnd(todo1);
  assert.equal(e1.status, "measured_continuation", JSON.stringify(e1));
  assert.deepEqual(e1.roads, ["w73"]);
  assert.ok(e1.apart_m > 1.5 && e1.apart_m < 2.5, JSON.stringify(e1));
  // Measured to the last station of the survey's deck, a short guessed tail to the road.
  assert.equal(e1.measured_m, END_RUN_M - 2);
  assert.ok(e1.guessed_m > 0 && e1.guessed_m < 3, JSON.stringify(e1));
  assert.equal(w71(todo1).lists.joins.find((j) => j.end === "start").status, "joined");
  // In the console, one line an end.
  assert.match(b1.output, /deck ends meeting a ground road \(todo\.json decks, each deck's lists\.joins\): \d+; \d+ joined at the road's height, 1 carried on along the road as the survey measures the deck running on, 0 carried on by a guessed transition, 0 not joined/u);
  assert.match(b1.output, /deck end w71 end: measured continuation: its end \(world 129\.998, -119[\d.]*\) stood [\d.]+ m over its road .* carried on [\d.]+ m along w73 as deck/u);
  // The bridge spot says it.
  assert.match(todo1.items.find((i) => i.id === "bridge_end:w71").did, /1 carried on along the road as deck to meet it/u);
  // Drawn as deck, not as ribbon too: no ribbon under the carried stretch, the slab there at the survey's heights; the ribbon on beyond.
  const tiles = tilesOf(out1);
  const under = inBox(tiles, [131, 118, 130 + e1.measured_m - 1, 122]);
  assert.equal(under.ribbon.length, 0, JSON.stringify(under.ribbon.slice(0, 3)));
  assert.ok(under.tops.length > 0);
  assert.ok(under.tops.every(([x, , z]) => Math.abs(z - DECK_BEYOND(x)) < 0.25), JSON.stringify(under.tops.filter(([x, , z]) => Math.abs(z - DECK_BEYOND(x)) >= 0.25).slice(0, 3)));
  const after = inBox(tiles, [130 + e1.length_m + 0.5, 118, 149.5, 122]);
  assert.ok(after.ribbon.length > 0 && after.tops.length === 0);
  // The drive check follows the slab off the bridge and onto the road: no step, hole or dead end at the east.
  const drive1 = todo1.drive_check.bridges.find((b) => b.id === "w71");
  assert.ok(!drive1.failures.some((f) => ["steps", "dangling", "ground"].includes(f.criterion) && f.at[0] > 120), JSON.stringify(drive1.failures));
  // The gate on the graded road does not read under the carried slab (the road is not shipped there), said.
  const gate = readJson(join(out1, "fit.json")).gate.under_carried_decks;
  assert.ok(gate.stretches === 1 && gate.points_not_read > 0, JSON.stringify(gate));
  assert.match(b1.output, /gate on the shipped roads: not read under 1 stretch of road a deck is carried on along \(\d+ points/u);
  // The end row tilted to the road's crossfall, the face listed.
  assert.ok(e1.end_face && e1.end_face.left.over_m <= 0.1 && e1.end_face.left.under_m <= 0.1, JSON.stringify(e1.end_face));
  // The finder's entry for the end: a flag.
  const s = await run("suspects.mjs", [place, out1]);
  assert.equal(s.code, 0, s.output.slice(-2000));

  // The same decks file as method 2 (an older method): the build stops at
  // once, naming the file, its method, the method needed and the command
  // that derives the decks again; it draws nothing (no todo.json).
  const v2 = { ...body, method: { version: 2, text: body.method.text } };
  assert.deepEqual(writeDecksFiles(join(root,"selections/world-test"), [v2], { placeSquares: new Set([body.square]) }).failures, []);
  const out2 = join(dir, "out2");
  const b2 = await run("build-slice.mjs", [place, out2, "--grade"]);
  assert.notEqual(b2.code, 0, b2.output.slice(-4000));
  assert.match(b2.output, /a decks file of another method stops the build: [^\n]*decks\.json: decks of method version 2; this harness reads method version 6 only: derive the decks again \(node pipeline\/derive-decks\.mjs <place\.json> <point-cloud-folder> --survey=<survey\.json>\)/u);
  assert.ok(!existsSync(join(out2, "todo.json")), "nothing written");

  // Map only: no decks file: every deck a guess, its ends at the roads they meet: joined, nothing carried.
  const bare = temporaryDir();
  const p0 = writeDeckPlace(bare, { ends: "continued", cloud: false });
  const out0 = join(bare, "out0");
  const b0 = await run("build-slice.mjs", [p0.place, out0, "--grade"]);
  const todo0 = readJson(join(out0, "todo.json"));
  assert.deepEqual(w71(todo0).lists.joins.map((j) => j.status), ["joined", "joined"], b0.output.slice(-2000));
  assert.ok(Math.abs(eastEnd(todo0).road_m - plane(130, 120)) < 0.2, JSON.stringify(eastEnd(todo0)));
  assert.equal(w71(todo0).lists.carried_m, 0);
});

test("an abutment: the survey's deck ends at the map's end 2 m over its road, nothing running on: a guessed transition, saying the survey shows none", { timeout: 900_000 }, async () => {
  const dir = temporaryDir();
  const { place, points, survey } = writeDeckPlace(dir, { ends: "wall" });
  assert.equal((await run("derive-decks.mjs", [place, points, `--survey=${survey}`])).code, 0);
  const out = join(dir, "out");
  const b = await run("build-slice.mjs", [place, out, "--grade"]);
  assert.equal(b.code, 0, b.output.slice(-4000));
  const todo = readJson(join(out, "todo.json"));
  const e = eastEnd(todo);
  assert.equal(e.status, "guessed_transition", JSON.stringify(e));
  assert.match(e.guess, /the survey shows no deck running on along the road \(beyond the end: (the ground|few returns)\)/u);
  assert.ok(Math.abs(e.apart_m - END_OVER_M) < 0.5, JSON.stringify(e));
  const drive = todo.drive_check.bridges.find((x) => x.id === "w71");
  assert.ok(!drive.failures.some((f) => ["steps", "dangling", "ground"].includes(f.criterion) && f.at[0] > 120), JSON.stringify(drive.failures));
});
