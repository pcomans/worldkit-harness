// A ground road between two decks that the survey measures as deck, end to
// end (docs/DECKS.md, Between two decks), on the synthetic deck place with
// { between: true } (deck-place.mjs): w92, no bridge tag, runs from the
// bridge w91's end to the bridge w93's start under one deck 2.5 m over the
// ground. Derived (method 4: w92 read as a deck way is), it is drawn as a
// measured deck, listed with structure "between", its neighbours' ends
// joints; its road ribbon is not drawn; the slab stands at the measured
// height over it.

import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

import { readGenerated } from "../pipeline/lib/world-tree.mjs";
import { BETWEEN_TOP, writeDeckPlace } from "./fixtures/deck-place.mjs";
import { EAST_CELL, PROJECTION, plane, squareDir } from "./fixtures/world-place.mjs";
import { temporaryDir } from "./helpers.mjs";
import { treeTiles } from "./reader.mjs";

const run = (script, args) => new Promise((done) => {
  execFile(process.execPath, [fileURLToPath(new URL(`../pipeline/${script}`, import.meta.url)), ...args], { maxBuffer: 64 * 2 ** 20 }, (error, stdout, stderr) => done({ code: error ? error.code : 0, output: `${stdout}${stderr}` }));
});
const readJson = (path) => JSON.parse(readFileSync(path, "utf8"));
// Every T0 tile of a build's world tree, read back (tests/reader.mjs).
const tilesOf = (out) => treeTiles(out, { projection: PROJECTION });
// T0 triangles whose middle lies in plan box [x0, n0, x1, n1]: the road's ribbon's, and the slabs' tops (facing up).
function inBox(tiles, [x0, n0, x1, n1]) {
  const mid = (p) => [(p[0][0] + p[1][0] + p[2][0]) / 3, -(p[0][2] + p[1][2] + p[2][2]) / 3, (p[0][1] + p[1][1] + p[2][1]) / 3];
  const inside = ([x, n]) => x > x0 && x < x1 && n > n0 && n < n1;
  const ribbon = tiles.flatMap((t) => t.triangles.filter((tri) => tri.key === "road:vehicle").map((tri) => mid(tri.points))).filter(inside);
  const facingUp = (p) => {
    const [u, v] = [1, 2].map((k) => [0, 1, 2].map((a) => p[k][a] - p[0][a]));
    return u[2] * v[0] - u[0] * v[2] > 1e-9;
  };
  const tops = tiles.flatMap((t) => t.decks.flatMap((d) => d.triangles.map((tri) => tri.points))).filter(facingUp).map(mid).filter(inside);
  return { ribbon, tops };
}
const deckOf = (todo, key) => todo.decks.decks.find((d) => d.key === key);

test("between two decks end to end: derived, drawn as a measured deck, listed, its neighbours joined; no ribbon under it", { timeout: 900_000 }, async () => {
  const dir = temporaryDir();
  const { place, root, points, survey } = writeDeckPlace(dir, { between: true, hill: 0 });
  // No hill: the made-up hill east of x 172 (a tunnel mouth's, for other tests) would stand over w99, the bridge
  // out east at x 280 to 300, by up to 16 m: ground in a drawn road's room, which fails the build (DRIVE-CHECK.md).
  const d = await run("derive-decks.mjs", [place, points, `--survey=${survey}`]);
  assert.equal(d.code, 0, d.output);
  const body = readGenerated(join(squareDir(join(root,"selections/world-test"), EAST_CELL), "decks.json"));
  assert.equal(body.method.version, 8);
  const w92 = body.decks.find((e) => e.source_key === "w92");
  assert.ok(w92, "w92, the ground road between w91 and w93, is read");
  assert.deepEqual(w92.beyond, []);
  assert.equal(w92.stations.length, 16);

  const out = join(dir, "out");
  const b = await run("build-slice.mjs", [place, out, "--grade"]);
  const todo = readJson(join(out, "todo.json"));
  // w96 stays on the ground, so the decks on both sides of it end in mid-air: nothing else fails the build.
  assert.notEqual(b.code, 0);
  assert.deepEqual(todo.items.filter((i) => i.failing).map((i) => i.id), ["bridge_end:w95", "bridge_end:w97"], b.output.slice(-4000));
  for (const i of todo.items.filter((x) => x.failing)) assert.match(i.failing, /ends in mid-air at .*, 2\.\d+ m over the ground/u);
  const deck = deckOf(todo, "w92");
  assert.deepEqual([deck.structure, deck.status], ["between", "measured"]);
  assert.match(deck.why, /^no bridge tag in the map, but the survey \(flown 2024-05-02\) measures one deck along the whole of it \(16 stations, .* over the survey's ground\) between the decks w91 and w93: drawn as a measured deck$/u);
  assert.equal(deckOf(todo, "w91").lists.joins.find((j) => j.end === "end").status, "joint");
  assert.equal(deckOf(todo, "w93").lists.joins.find((j) => j.end === "start").status, "joint");
  // Every stretch between two decks in the place listed in todo.json (decks.between), drawn or not and why;
  // w98, between w76 and w99 east of the outline, is one: decks are planned anywhere in the place's grid
  // cells (docs/DECKS.md, Where a deck is drawn), and both ends lie in them; the derive step reads it
  // there too (place-cells.mjs, one meaning of "in the place"), and the survey holds no return of it
  // (the made-up cloud ends at x 160), so none of its stations is trusted and it stays a ground road;
  // w100, between w101 and the approach w78, is none: the stretches are read after the on-ground rule,
  // which makes w78 a ground road with w74 (the derive step, reading the map as mapped, reads w100).
  assert.ok(body.decks.some((e) => e.source_key === "w100"), "the derive step reads w100 (the map as mapped)");
  assert.equal(deckOf(todo, "w78").status, "on_ground");
  assert.deepEqual(todo.decks.between.map((x) => [x.ways, x.decks, x.drawn]), [[["w98"], [["w76", "end"], ["w99", "start"]], false], [["w92"], [["w91", "end"], ["w93", "start"]], true], [["w96"], [["w95", "end"], ["w97", "start"]], false]]);
  assert.ok(readdirSync(root, { recursive: true }).filter((f) => f.endsWith("decks.json")).some((f) => readGenerated(join(root, f)).decks.some((e) => e.source_key === "w98")), "the derive step reads w98, outside the outline in the place's grid cells");
  assert.match(todo.decks.between[0].why, /^w98: 12 of its 12 stations not a trusted deck station \(no returns at 0 m, .*, no returns at 20\.008 m\): the rule needs every one$/u);
  assert.equal(todo.decks.between[1].why, deck.why);
  assert.match(todo.decks.between[2].why, /^w96: 16 of its 16 stations not a trusted deck station \(few returns at 0 m, no deck returns at 2 m, .*, few returns at 30 m\): the rule needs every one$/u);
  assert.equal(deckOf(todo, "w96"), undefined, "w96 stays a ground road");
  assert.match(b.output, /ground roads between two decks \(decks\.mjs decksBetween\): 3 stretches; 1 drawn as measured decks, no bridge tag in the map \(w92\); 2 not; each listed in todo\.json decks\.between/u);
  assert.match(b.output, /\n {2}between w95 end and w97 start: w96 not drawn as a deck: w96: 16 of its 16 stations not a trusted deck station/u);
  // The drive check drives it as one bridge with its two decks (w92 a structure way there too).
  assert.deepEqual(todo.drive_check.bridges.filter((x) => x.keys.includes("w92")).map((x) => x.keys), [["w91", "w92", "w93"]]);
  assert.match(b.output, /deck residential w92, 30 m drawn: measured .*; no bridge tag in the map/u);
  // Drawn: no ribbon along w92, the slab at the measured height over it.
  const { ribbon, tops } = inBox(tilesOf(out), [62, 178, 88, 182]);
  assert.deepEqual(ribbon, []);
  assert.ok(tops.length > 0);
  for (const [x, , y] of tops) assert.ok(Math.abs(y - (plane(x, 180) + BETWEEN_TOP(x))) < 0.1, `slab top ${y} at x ${x}`);
  // The ribbons of the streets at the decks' far ends are still drawn.
  assert.ok(inBox(tilesOf(out), [16, 178, 29, 182]).ribbon.length > 0);
  // w96's ribbon, the ground road refused, is drawn.
  assert.ok(inBox(tilesOf(out), [62, 198, 88, 202]).ribbon.length > 0);
  // The suspect finder reads the build's decks list: w92 a deck, not one of the 8 vehicle roads it judges (w96 is one).
  const s = await run("suspects.mjs", [place, out]);
  assert.equal(s.code, 0, s.output.slice(-2000));
  assert.match(s.output, /; 8 vehicle roads drawn;/u);
});

test("a raised walkway between two bridges, left unclassified by the survey: read up there and drawn as a deck", { timeout: 900_000 }, async () => {
  const dir = temporaryDir();
  const { place, points, survey } = writeDeckPlace(dir, { between: "raised", hill: 0 });
  const d = await run("derive-decks.mjs", [place, points, `--survey=${survey}`]);
  assert.equal(d.code, 0, d.output);
  const out = join(dir, "out");
  const b = await run("build-slice.mjs", [place, out, "--grade"]);
  assert.equal(b.code, 0, b.output.slice(-4000));
  const todo = readJson(join(out, "todo.json"));
  assert.equal(deckOf(todo, "w96").status, "measured");
  const { ribbon, tops } = inBox(tilesOf(out), [62, 198, 88, 202]);
  assert.deepEqual([ribbon.length, tops.length > 0], [0, true]);
  for (const [x, , y] of tops) assert.ok(Math.abs(y - (plane(x, 200) + BETWEEN_TOP(x))) < 0.1, `slab top ${y} at x ${x}`);
});
