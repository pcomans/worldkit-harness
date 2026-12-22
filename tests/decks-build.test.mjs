// Decks end to end (docs/DECKS.md), on the synthetic world-tree place with
// the decks' ways (world-place.mjs { decks: true }) and its point cloud
// (deck-place.mjs): built without a decks file (every deck a guess, the
// road under the bridge cut into the survey's hump: failing), derived from
// the point cloud (the same bytes twice, filed by square), built again
// (measured, on the ground, the map newer; the smear judged against the
// measured ground: passing), a landmark declared, a stale declaration and
// a hand-edited decks file failing the build; the slabs in the tiles; the
// finder's decks family; a place without structure ways listing none.

import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

import { DECK_THICKNESS_M } from "../pipeline/lib/decks.mjs";
import { HEIGHTS_FILE, HEIGHTS_FORMAT, METHOD_VERSION } from "../pipeline/lib/roof-heights.mjs";
import { commonSquare, readGenerated, writeHeightsFiles } from "../pipeline/lib/world-tree.mjs";
import { BLIND, DECK_SURVEY, DECK_TOP, writeDeckPlace } from "./fixtures/deck-place.mjs";
import { EAST_CELL, PROJECTION, cellAt, squareDir, writeWorldPlace } from "./fixtures/world-place.mjs";
import { temporaryDir } from "./helpers.mjs";
import { treeTiles } from "./reader.mjs";

const run = (script, args) => new Promise((done) => {
  execFile(process.execPath, [fileURLToPath(new URL(`../pipeline/${script}`, import.meta.url)), ...args], { maxBuffer: 64 * 2 ** 20 }, (error, stdout, stderr) => done({ code: error ? error.code : 0, output: `${stdout}${stderr}` }));
});
const readJson = (path) => JSON.parse(readFileSync(path, "utf8"));
// Every T0 tile of a build's world tree, read back (tests/reader.mjs).
const tilesOf = (out) => treeTiles(out, { projection: PROJECTION });
// The highest slab top over a plan point (x east, n north) in the T0 tiles' decks.
function deckTop(tiles, [x, n]) {
  let top = null;
  for (const t of tiles) for (const d of t.decks) for (const tri of d.triangles) {
    const p = tri.points;
    const xs = p.map((q) => q[0]);
    const zs = p.map((q) => -q[2]);
    if (x < Math.min(...xs) - 0.5 || x > Math.max(...xs) + 0.5 || n < Math.min(...zs) - 0.5 || n > Math.max(...zs) + 0.5) continue;
    for (const q of p) if (Math.hypot(q[0] - x, -q[2] - n) < 4 && (top == null || q[1] > top)) top = q[1];
  }
  return top;
}
const deckOf = (todo, key) => todo.decks.decks.find((d) => d.key === key);

test("decks end to end: guessed, derived, measured, judged, declared, refused; drawn in the tiles; the finder's family", { timeout: 900_000 }, async () => {
  const dir = temporaryDir();
  const { place, root, points, survey } = writeDeckPlace(dir);

  // Without a decks file: every deck a guess; the road under the bridge cut into the hump fails.
  const out0 = join(dir, "out0");
  const b0 = await run("build-slice.mjs", [place, out0, "--grade"]);
  assert.equal(b0.code, 1, b0.output.slice(-3000));
  const todo0 = readJson(join(out0, "todo.json"));
  assert.deepEqual(["w5", "w71", "w74", "w75", "w76", "w78"].map((k) => deckOf(todo0, k).status), ["guess", "guess", "guess", "guess", "guess", "guess"]);
  // File by the whole line, including the portion outside the outline.
  const coverage = [cellAt([205,215]), cellAt([255,215])].sort();
  const owner = commonSquare(coverage);
  assert.notEqual(cellAt([205, 215]), cellAt([255, 215]));
  assert.equal(deckOf(todo0, "w76").square, owner);
  assert.equal(deckOf(todo0, "w76").lists.leaves_place, 0);
  assert.equal(todo0.decks.survey, null);
  // Under construction (highway=construction): not drawn; with no survey, nothing said of it.
  assert.deepEqual([deckOf(todo0, "w79").status, deckOf(todo0, "w79").built_in_survey], ["not_drawn", undefined]);
  assert.match(b0.output, /no decks file: every deck a guess/u);
  const under0 = todo0.items.find((i) => i.id === "road_under_structure:w72:w71");
  assert.ok(under0.size_m > 2, JSON.stringify(under0));
  assert.ok(todo0.failing.some((i) => i.id === "road_under_structure:w72:w71"));
  // The guess: its ends on the streets, raised over w72 by its clearance and the slab.
  const g71 = deckOf(todo0, "w71").lists;
  assert.equal(g71.raised, true);
  assert.deepEqual(g71.clearances.map((c) => [c.key, c.clearance_m, c.underside_m >= c.clearance_m - 0.01]), [["w72", 4.5, true]]);
  assert.deepEqual(g71.ends.map((e) => e.joins), [["w70"], ["w73"]]);
  assert.match(deckOf(todo0, "w71").text, /a guess \(no measurement\)/u);
  // The bridge spot says the deck is drawn.
  assert.match(todo0.items.find((i) => i.id === "bridge_end:w71").did, /is drawn as plain decks \(1 a guess; todo\.json decks\)/u);
  const tiles0 = tilesOf(out0);
  assert.ok(tiles0.some((t) => t.decks.length) && tiles0.some((t) => t.decks.length === 0), "some tiles with decks, some without");

  // Derived: one decks file in the east cell; the same bytes twice.
  const d1 = await run("derive-decks.mjs", [place, points, `--survey=${survey}`]);
  assert.equal(d1.code, 0, d1.output);
  const file = join(squareDir(join(root,"selections/world-test"), EAST_CELL), "decks.json");
  assert.ok(existsSync(file), d1.output);
  const once = readFileSync(file);
  assert.equal((await run("derive-decks.mjs", [place, points, `--survey=${survey}`])).code, 0);
  assert.deepEqual(readFileSync(file), once);
  const body = readGenerated(file);
  assert.deepEqual(body.decks.map((d) => d.source_key), ["w71", "w74", "w75", "w78", "w79"]);
  assert.equal(body.survey.id, "SYNTHETIC_SURVEY_D");

  // Built with it: measured, on the ground, the map newer; the smear judged against the measured ground.
  const out1 = join(dir, "out1");
  const b1 = await run("build-slice.mjs", [place, out1, "--grade"]);
  assert.equal(b1.code, 0, b1.output.slice(-4000));
  const todo1 = readJson(join(out1, "todo.json"));
  const m71 = deckOf(todo1, "w71");
  // The drive check of what was drawn (docs/DRIVE-CHECK.md): every mapped structure way accounted for.
  const drive1 = new Map(todo1.drive_check.bridges.map((b) => [b.id, b]));
  const sum = todo1.drive_check.summary;
  assert.equal(sum.bridges, sum.passing + sum.failing + sum.not_drawn);
  assert.match(b1.output, /drive check \(todo\.json drive_check; does not fail the build\): \d+ bridges mapped: \d+ pass, \d+ fail, \d+ not drawn/u);
  // The measured bridge rises straight to its peak over the street and falls straight away: a kink there.
  assert.deepEqual([drive1.get("w71").verdict, drive1.get("w71").criteria], ["FAIL", ["smoothness"]]);
  const kink = drive1.get("w71").failures.find((f) => f.criterion === "smoothness");
  assert.ok(Math.abs(kink.at[0] - 80) < 3 && Math.abs(kink.at[1] - -120) < 1, JSON.stringify(kink));
  // w75 meets no road at either end: nothing drivable beyond, a dead end both ways.
  assert.deepEqual([drive1.get("w75").verdict, drive1.get("w75").criteria], ["FAIL", ["dangling"]]);
  // Not drawn, with the build's reasons: the construction way, the bridge on the ground and its approach.
  assert.deepEqual(["w74", "w78", "w79"].map((k) => drive1.get(k).verdict), ["NOT DRAWN", "NOT DRAWN", "NOT DRAWN"]);
  assert.match(drive1.get("w74").why, /drawn as a road on the ground/u);
  assert.equal(m71.status, "measured", m71.text);
  // The thin station near x 60 and the half strips at its ends: too few returns; the second level over x 100 to 104: stacked.
  assert.deepEqual(Object.keys(m71.measurement.failures).sort(), ["few returns", "stacked"]);
  assert.ok(m71.measurement.failures.stacked >= 2 && m71.measurement.failures.stacked <= 3, JSON.stringify(m71.measurement));
  assert.equal(deckOf(todo1, "w74").status, "on_ground");
  assert.match(deckOf(todo1, "w75").measurement.unread, /the map says it is newer than the survey \(its start_date 2030 is after the survey was flown \(2024-05-02\)\), and the survey has no deck there/u);
  assert.equal(deckOf(todo1, "w75").status, "guess");
  assert.equal(deckOf(todo1, "w5").status, "guess", "outside the point cloud: no measurement");
  // The survey shows w79's deck built: said (in its why and the todo), still not drawn.
  const c79 = deckOf(todo1, "w79");
  assert.equal(c79.status, "not_drawn");
  // Every station but its two ends (half strips: too few returns).
  assert.deepEqual([c79.built_in_survey.stations, c79.built_in_survey.of], [9, 11], JSON.stringify(c79));
  assert.match(c79.why, /the map says it is not finished, but the survey \(flown 2024-05-02\) shows a built deck at \d+ of its \d+ stations/u);
  assert.equal(deckTop(tilesOf(out1), [205, 235]), null);
  // The smear: listed with both numbers; the spot within the move limit, judged against the line.
  const [smear] = todo1.decks.smears;
  assert.deepEqual([smear.way, smear.under], ["w72", ["w71"]]);
  assert.ok(smear.excess_m > 3 && smear.excess_m < 4.1, JSON.stringify(smear));
  assert.ok(Math.abs(smear.drawn_m - smear.line_m) < 0.5, JSON.stringify(smear));
  assert.match(b1.output, /smear under a deck: w72 under w71/u);
  const under1 = todo1.items.find((i) => i.id === "road_under_structure:w72:w71");
  assert.ok(under1.size_m <= 2 && !todo1.failing.some((i) => i.id === under1.id), JSON.stringify(under1));
  // Drawn: the slab's top at the measured deck over w72 (6 m over the plane there), its underside clearing the street.
  const tiles1 = tilesOf(out1);
  const top = deckTop(tiles1, [80, 120]);
  assert.ok(Math.abs(top - DECK_TOP(80)) < 0.1, `${top}, not ${DECK_TOP(80)}`);
  const clear = m71.lists.clearances.find((c) => c.key === "w72");
  assert.ok(Math.abs(clear.underside_m - (6 - DECK_THICKNESS_M)) < 0.2, JSON.stringify(clear));
  // On the ground: w74 drawn as a ground road (its ribbon in the tiles), no slab over it.
  assert.equal(deckTop(tiles1, [45, 140]), null);
  // Its approach w78 (a structure only through w74): a ground road with it, not a deck drawn over its own ribbon.
  assert.deepEqual([deckOf(todo0, "w78").status, deckOf(todo1, "w78").status], ["guess", "on_ground"]);
  assert.match(deckOf(todo1, "w78").why, /an approach of a structure way the survey shows on the ground/u);
  assert.equal(deckTop(tiles1, [62, 140]), null);
  assert.ok(tiles1.some((t) => t.triangles.some((tri) => tri.key === "road:pedestrian" && tri.points.some((q) => Math.abs(q[0] - 45) < 3 && Math.abs(-q[2] - 140) < 2))), "w74's ribbon drawn");
  assert.ok(BLIND[0] < 80 && BLIND[2] > 80);

  // The finder: one entry per deck in its family.
  const found = await run("suspects.mjs", [place, out1, "--signals=4"]);
  assert.equal(found.code, 0, found.output.slice(-2000));
  const suspects = readJson(join(out1, "suspects.json"));
  const all = suspects.suspects.filter((s) => s.family === "decks");
  // The drive check's failures: measured faults, one per bridge and criterion.
  const drive = all.filter((s) => s.kind === "deck_drive");
  assert.ok(drive.length && drive.every((s) => s.measured === true), JSON.stringify(drive.map((s) => s.id)));
  assert.ok(drive.some((s) => s.osm.includes("w71") && s.tag === "smoothness"));
  const family = all.filter((s) => s.kind !== "deck_drive");
  assert.deepEqual(family.map((s) => s.id).sort(), ["deck_needs_design:w5", "deck_needs_design:w71", "deck_needs_design:w75", "deck_needs_design:w76", "deck_not_drawn:w79", "deck_on_ground:w74", "deck_too_steep:w5", "deck_too_steep:w76"]);
  // Too steep where guesses lie on the drawn ground (w76 on the place's steep east side, w5 dipping under the ground): flags.
  assert.ok(family.filter((s) => s.kind === "deck_too_steep").every((s) => s.flag === true && s.measured === false));
  // w78's finding joined w74's (one kind, within near_m), kept as a member.
  assert.equal(family.find((x) => x.id === "deck_on_ground:w74").members.length, 2);
  assert.ok(family.every((s) => s.flag === true && s.measured === false), "guesses, too steep guesses and needs design are flags, never measured faults");
  assert.match(family.find((s) => s.id === "deck_needs_design:w71").reason, /under it the survey rises 3\.\d+ m over the measured ground along w72/u);
  assert.match(found.output, /worth a look, not known to be faults: deck_needs_design:w71/u);

  // Roof heights of another survey than the decks': said in the build's output and its todo, not refused.
  const placeId = readJson(place).id;
  const heights = { format: HEIGHTS_FORMAT, version: 2, place: placeId, square: EAST_CELL, survey: { ...DECK_SURVEY, id: "SYNTHETIC_SURVEY_H", flown: "2023-03-04" }, method: { version: METHOD_VERSION }, buildings: [] };
  assert.deepEqual(writeHeightsFiles(join(root,"selections/world-test"), [heights], { placeSquares: new Set([EAST_CELL]) }).failures, []);
  const bh = await run("build-slice.mjs", [place, join(dir, "outh"), "--grade"]);
  assert.equal(bh.code, 0, bh.output.slice(-3000));
  assert.match(bh.output, /decks: measured on the survey SYNTHETIC_SURVEY_D \(flown 2024-05-02\), the roof heights on SYNTHETIC_SURVEY_H \(flown 2023-03-04\): two surveys/u);
  assert.deepEqual(readJson(join(dir, "outh", "todo.json")).decks.survey_differs.heights.id, "SYNTHETIC_SURVEY_H");
  rmSync(join(squareDir(join(root,"selections/world-test"), EAST_CELL), HEIGHTS_FILE));

  // A landmark: listed under it; on a deck not drawn now, the build fails; in the wrong square, too.
  const spot = (code, key, decision) => {
    const d = join(squareDir(root, code), "spots", `deck.${key}`);
    mkdirSync(d, { recursive: true });
    writeFileSync(join(d, "decision.json"), JSON.stringify({ spot: `deck:${key}`, ...decision }, null, 1));
    return d;
  };
  const w71Square = m71.square;
  spot(w71Square, "w71", { decision: "landmark", reason: "the island's bridge, its own design later", date: "2026-11-17" });
  const landmark = spot(owner, "w76", { decision: "landmark", reason: "leaves the place", date: "2026-11-17" });
  writeFileSync(join(landmark,"coverage.json"),JSON.stringify(coverage));
  const out2 = join(dir, "out2");
  const b2 = await run("build-slice.mjs", [place, out2, "--grade"]);
  assert.equal(b2.code, 0, b2.output.slice(-3000));
  const l71 = deckOf(readJson(join(out2, "todo.json")), "w71");
  assert.deepEqual([l71.lists.needs_design, l71.lists.landmark.reason], ["landmark", "the island's bridge, its own design later"]);
  assert.match(l71.text, /a landmark, needs design/u);
  const stale = spot(w71Square, "w74", { decision: "landmark", reason: "not a deck now", date: "2026-11-17" });
  const b3 = await run("build-slice.mjs", [place, join(dir, "out3"), "--grade"]);
  assert.equal(b3.code, 1);
  assert.match(b3.output, /its declaration "landmark" is on w74, which is no deck the build draws now: remove it/u);
  writeFileSync(join(stale, "decision.json"), JSON.stringify({ spot: "deck:w74", decision: "accept", reason: "x", date: "2026-11-17" }));
  const b4 = await run("build-slice.mjs", [place, join(dir, "out4"), "--grade"]);
  assert.notEqual(b4.code, 0);
  assert.match(b4.output, /a deck's folder holds "decision": "landmark"/u);
  readdirSync(stale).forEach(() => {});
  writeFileSync(join(stale, "decision.json"), JSON.stringify({ spot: "deck:w74", decision: "landmark", reason: "x", date: "2026-11-17" }));

  // A decks file edited by hand fails the build, and the derive step refuses to overwrite it.
  const text = readFileSync(file, "utf8");
  writeFileSync(file, text.replace('"width_m": 6', '"width_m": 7'));
  const b5 = await run("build-slice.mjs", [place, join(dir, "out5"), "--grade"]);
  assert.equal(b5.code, 1);
  assert.match(b5.output, /decks\.json was edited by hand/u);
  const d2 = await run("derive-decks.mjs", [place, points, `--survey=${survey}`]);
  assert.equal(d2.code, 1);
  assert.match(d2.output, /decks\.json was edited by hand/u);
});

test("a place with no structure ways lists no decks, and its tiles draw none", { timeout: 300_000 }, async () => {
  const dir = temporaryDir();
  // The bridge w5 mapped as a layer only, no outline: a road on the ground; the tunnel w2 is no deck.
  const { place } = writeWorldPlace(dir, { layerBridge: true });
  const out = join(dir, "out");
  const built = await run("build-slice.mjs", [place, out, "--grade"]);
  assert.equal(built.code, 0, built.output.slice(-3000));
  assert.equal(readJson(join(out, "todo.json")).decks, undefined);
  assert.equal(readJson(join(out, "todo.json")).drive_check, undefined);
  assert.doesNotMatch(built.output, /\ndecks? /u);
  assert.ok(tilesOf(out).every((t) => t.decks.length === 0));
});
