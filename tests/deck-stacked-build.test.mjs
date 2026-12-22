// Stacked decks end to end (docs/DECKS.md, A way hidden under a deck), on
// the synthetic deck place with { stacked: true } (deck-place.mjs): the
// upper deck w110 (layer 2) over w111 and w112 (layer 1); the survey reads
// only w110's top over both, and w111's own surface beyond w110's end.
// Derived and built: w112, hidden all along, is not drawn, listed with
// why; w111 is drawn from its own surface, its hidden stations not
// measured, none of it at w110's top.

import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

import { STACKED_M, STATION_M, lineDigest } from "../pipeline/lib/decks.mjs";
import { readOsmFeatures } from "../pipeline/lib/osm.mjs";
import { createProjection } from "../pipeline/lib/projection.mjs";
import { ORIGIN } from "./fixtures/world-place.mjs";
import { STACKED_LOW, STACKED_TOP, writeDeckPlace } from "./fixtures/deck-place.mjs";
import { EAST_CELL, cellAt, plane, squareDir } from "./fixtures/world-place.mjs";
import { temporaryDir } from "./helpers.mjs";

const run = (script, args) => new Promise((done) => {
  execFile(process.execPath, [fileURLToPath(new URL(`../${script}`, import.meta.url)), ...args], { maxBuffer: 64 * 2 ** 20 }, (error, stdout, stderr) => done({ code: error ? error.code : 0, output: `${stdout}${stderr}` }));
});
const readJson = (path) => JSON.parse(readFileSync(path, "utf8"));
const deckOf = (todo, key) => todo.decks.decks.find((d) => d.key === key);

test("stacked decks end to end: the way hidden all along not drawn, listed; the way partly hidden drawn from its own surface", { timeout: 900_000 }, async () => {
  const dir = temporaryDir();
  const { place, points, survey } = writeDeckPlace(dir, { stacked: true });
  const d = await run("pipeline/derive-decks.mjs", [place, points, `--survey=${survey}`]);
  assert.equal(d.code, 0, d.output);
  const out = join(dir, "out");
  const b = await run("pipeline/build-slice.mjs", [place, out, "--grade"]);
  const todo = readJson(join(out, "todo.json"));
  const w112 = deckOf(todo, "w112");
  assert.equal(w112.status, "not_drawn", b.output.slice(-3000));
  assert.match(w112.why, /^hidden: not measured: at 41 of its 41 stations in the place it lies under the deck w110 on a higher layer \(layer 2 over 1\) and reads that deck's surface/u);
  assert.match(b.output, /deck residential w112: not drawn: hidden: not measured/u);
  const w111 = deckOf(todo, "w111");
  assert.equal(w111.status, "measured");
  // Hidden at x 32 to 128 (49 stations); at x 30 half a strip (few returns), at x 130 both levels (stacked); measured from x 132;
  // and the last half strip at the mapped endpoint just short of x 150 (few returns).
  assert.deepEqual(w111.measurement.failures, { "few returns": 2, hidden: 49, stacked: 1 }, w111.text);
  assert.equal(w111.measurement.deck, 9);
  // Its hidden run x 30 to 130, nothing of its own measured before it: not drawn, listed; drawn from x 132.
  assert.deepEqual(w111.lists.hidden_not_drawn.map((c) => [c.end, c.from_m, c.to_m, c.hidden, c.under]), [["start", 0, 100, 49, ["w110"]]]);
  assert.match(w111.text, /not drawn at its start \(0 to 100 m\): 49 stations hidden under w110/u);
  assert.deepEqual(w111.measurement.hidden_under, ["w110"]);
  assert.equal(deckOf(todo, "w110").status, "measured");
  // No slab of w111 at w110's top: its drawn ends stand at its own surface.
  const own = plane(140, 229) + STACKED_LOW;
  for (const e of w111.lists.ends) assert.ok(Math.abs(e.height_m - own) < STACKED_TOP - STACKED_LOW - STACKED_M, `w111's end at ${e.height_m}, its own surface ${own}`);
  // Not one surface with w110: no overlap listed across the layers.
  assert.deepEqual(w111.lists.overlaps, []);
});

// w111's profile, written as a person writes one: its own surface along
// all of it (z(x)), measured beyond x 130, guessed under w110; its line
// digest of the map's line as the build reads it.
const ownSurface = (x) => plane(x, 229) + STACKED_LOW;
// Its last station at the way's end as the build reads it (120 m made up,
// read back from the map's seven decimals a few millimetres off).
const profileOf = (digest, z = ownSurface, end = 120) => ({
  format: "world-harness/deck-profile", version: 1, way: "w111", line_digest: digest, sources: ["made up for the tests"],
  stations: Array.from({ length: 61 }, (_, k) => [k === 60 ? end : 2 * k, Math.round(z(30 + 2 * k) * 1000) / 1000, 30 + 2 * k > 130 ? "measured" : "guess", "made up"]),
});

test("a hand profile end to end: filed by square, read instead of the derived reading; refused by name when it does not fit; filed outside the place's squares, a failure", { timeout: 900_000 }, async () => {
  const dir = temporaryDir();
  const { place, root, points, survey } = writeDeckPlace(dir, { stacked: true });
  assert.equal((await run("pipeline/derive-decks.mjs", [place, points, `--survey=${survey}`])).code, 0);
  const w111Line = [...readOsmFeatures(join(dir, "place.osm"), createProjection(ORIGIN))].find((f) => f.source_key === "w111").line;
  const end = Math.round(w111Line.slice(1).reduce((s, q, k) => s + Math.hypot(q[0] - w111Line[k][0], q[1] - w111Line[k][1]), 0) * 1000) / 1000;
  assert.ok(Math.abs(end - 120) < 0.01, `w111 ${end} m`);
  const body = profileOf(lineDigest(w111Line), ownSurface, end);
  const file = join(squareDir(root, EAST_CELL), "decks", "w111", "profile.json");
  mkdirSync(join(file, ".."), { recursive: true });
  writeFileSync(join(file,"..","frame.json"),JSON.stringify({format:"world-harness/world-frame",version:1,origin:ORIGIN}));
  writeFileSync(file, JSON.stringify(body));

  // Built: w111 drawn from its profile, the derived reading it replaces listed.
  const out = join(dir, "out");
  const b = await run("pipeline/build-slice.mjs", [place, out, "--grade"]);
  const todo = readJson(join(out, "todo.json"));
  const w111 = deckOf(todo, "w111");
  assert.equal(w111.measurement.source, "profile", b.output.slice(-3000));
  assert.deepEqual([w111.status, w111.measurement.profile.measured, w111.measurement.profile.guess, w111.measurement.replaced.failures.hidden], ["measured", 10, 51, 49]);
  assert.match(w111.text, /measured from the hand profile [0-9C-X/]+\/decks\/w111 \(61 stations: 10 measured, 0 seen, 51 guessed\), replacing the derived reading \(9 of its 61 stations a trusted deck; not trusted: 2 few returns, 49 hidden, 1 stacked\)/u);
  assert.ok(w111.lists.shares.guess > 0.8, "the guessed stretch stays a guess");
  // Its ends at no road stand at the profile (the east end is carried on along the street w113 to meet it).
  const checked = w111.lists.ends.filter((x) => !x.joins.length && x.what !== "carried");
  assert.ok(checked.length > 0, `no end of w111 checked against its profile: ${JSON.stringify(w111.lists.ends.map((e) => [e.s, e.what, e.joins]))}`);
  for (const e of checked) assert.ok(Math.abs(e.height_m - ownSurface(e.at[0])) < 0.06, `w111's end ${JSON.stringify(e)}, its profile ${ownSurface(e.at[0])}`);
  assert.doesNotMatch(b.output, /fails the build: the folder .*decks\/w111/u);

  // A profile 2 m off where the derive step truly measured w111 (x 132 to 148): the build is refused, the stations named.
  writeFileSync(file, JSON.stringify(profileOf(body.line_digest, (x) => ownSurface(x) + (x > 130 ? 2 : 0), end)));
  const r = await run("pipeline/build-slice.mjs", [place, join(dir, "out2"), "--grade"]);
  assert.notEqual(r.code, 0);
  assert.match(r.output, /the deck profiles \(docs\/DECKS\.md, A hand deck profile\) do not fit the map or what the survey measured; no deck is drawn from them:\n {2}[0-9C-X/]+\/decks\/w111\/profile\.json: where the derive step truly measured w111, the profile must agree within STACKED_M \(1 m\): at 102 m measured [\d.]+ m \(its deck\), the profile [\d.]+ m: 2 m apart/u);
  // The line changed since: refused, named.
  writeFileSync(file, JSON.stringify({ ...body, line_digest: `sha256:${"2".repeat(32)}` }));
  assert.match((await run("pipeline/build-slice.mjs", [place, join(dir, "out3"), "--grade"])).output, /decks\/w111\/profile\.json: w111's line in the map is not the line the profile was made on/u);

  // Filed in a square outside the place's: not read, and the build fails, naming the right folder.
  rmSync(join(file, ".."), { recursive: true });
  const far = cellAt([3000, 3000]);
  assert.notEqual(far, EAST_CELL);
  const elsewhere = join(squareDir(root, far), "decks", "w111", "profile.json");
  mkdirSync(join(elsewhere, ".."), { recursive: true });
  writeFileSync(join(elsewhere,'..','frame.json'),JSON.stringify({format:'world-harness/world-frame',version:1,origin:ORIGIN}));
  writeFileSync(elsewhere, JSON.stringify(body));
  const o = await run("pipeline/build-slice.mjs", [place, join(dir, "out4"), "--grade"]);
  assert.notEqual(o.code, 0);
  assert.match(o.output, /fails the build: the folder [0-9C-X/]+\/decks\/w111 is in the wrong square: the deck w111's line in the place lies in the [\w-]+ square [0-9/]+; move it to [0-9C-X/]+\/decks\/w111/u);
  assert.equal(deckOf(readJson(join(dir, "out4", "todo.json")), "w111").measurement.source, undefined, "not read from outside the place's squares");
});

test("a covered ground road with a hand profile end to end: planned and drawn as a deck at the profile, its east end joined to its street; without the profile a ground road", { timeout: 900_000 }, async () => {
  const dir = temporaryDir();
  const { place, root, points, survey } = writeDeckPlace(dir, { stacked: "covered" });
  assert.equal((await run("pipeline/derive-decks.mjs", [place, points, `--survey=${survey}`])).code, 0);
  const w111Line = [...readOsmFeatures(join(dir, "place.osm"), createProjection(ORIGIN))].find((f) => f.source_key === "w111").line;
  const end = Math.round(w111Line.slice(1).reduce((s, q, k) => s + Math.hypot(q[0] - w111Line[k][0], q[1] - w111Line[k][1]), 0) * 1000) / 1000;
  // Without a profile: a ground road, no deck.
  const before = await run("pipeline/build-slice.mjs", [place, join(dir, "out0"), "--grade"]);
  assert.equal(deckOf(readJson(join(dir, "out0", "todo.json")), "w111"), undefined, before.output.slice(-2000));
  const file = join(squareDir(root, EAST_CELL), "decks", "w111", "profile.json");
  mkdirSync(join(file, ".."), { recursive: true });
  writeFileSync(join(file,"..","frame.json"),JSON.stringify({format:"world-harness/world-frame",version:1,origin:ORIGIN}));
  writeFileSync(file, JSON.stringify(profileOf(lineDigest(w111Line), ownSurface, end)));
  const b = await run("pipeline/build-slice.mjs", [place, join(dir, "out"), "--grade"]);
  assert.ok(existsSync(join(dir, "out", "todo.json")), `the build wrote nothing: ${b.output.slice(-3000)}`);
  const w111 = deckOf(readJson(join(dir, "out", "todo.json")), "w111");
  assert.ok(w111, b.output.slice(-3000));
  assert.deepEqual([w111.structure, w111.measurement.source, w111.measurement.replaced], ["profile", "profile", null]);
  assert.match(w111.text, /from the hand profile [0-9C-X/]+\/decks\/w111 \(61 stations: 10 measured, 0 seen, 51 guessed\)/u);
  // Drawn at the profile: every end checked stands at it; its east end meets the street w113 (joined or carried on along it), never left in mid-air.
  const east = w111.lists.ends.reduce((a, e) => (e.s > a.s ? e : a));
  assert.ok(east.joins.length || east.what === "carried", `w111's east end: ${JSON.stringify(east)}`);
  for (const e of w111.lists.ends.filter((x) => !x.joins.length && x.what !== "carried")) assert.ok(Math.abs(e.height_m - ownSurface(e.at[0])) < 0.06, `w111's end ${JSON.stringify(e)}, its profile ${ownSurface(e.at[0])}`);
});

// A covered ground road whose profile lies on the ground from its start and
// then in a cut under the survey (the survey's ground bridging the cut, as
// under an upper deck where no return reaches the road), before it climbs
// to its own surface past w110: from its start to where it climbs, the fit
// grades it at its profile, so the ground in its room stands at it, not at
// the survey (docs/DECKS.md, A ground road under a deck). A cut deeper than
// the move limit is not graded: the ground stands over its slab, named.
const cutProfile = (depth) => (x) => {
  const cut = depth * Math.max(0, Math.min(1, (x - 40) / 10, (100 - x) / 10));
  const climb = x <= 100 ? 0 : Math.min(1, (x - 100) / 30) * STACKED_LOW;
  return plane(x, 229) - cut + climb;
};
test("a covered ground road on the ground from its start, in a cut under the survey: graded at its profile there, no ground in its room; a cut past the move limit not graded, named", { timeout: 900_000 }, async () => {
  const dir = temporaryDir();
  const { place, root, points, survey } = writeDeckPlace(dir, { stacked: "covered" });
  assert.equal((await run("pipeline/derive-decks.mjs", [place, points, `--survey=${survey}`])).code, 0);
  const w111Line = [...readOsmFeatures(join(dir, "place.osm"), createProjection(ORIGIN))].find((f) => f.source_key === "w111").line;
  const end = Math.round(w111Line.slice(1).reduce((s, q, k) => s + Math.hypot(q[0] - w111Line[k][0], q[1] - w111Line[k][1]), 0) * 1000) / 1000;
  const file = join(squareDir(root, EAST_CELL), "decks", "w111", "profile.json");
  mkdirSync(join(file, ".."), { recursive: true });
  writeFileSync(join(file,"..","frame.json"),JSON.stringify({format:"world-harness/world-frame",version:1,origin:ORIGIN}));
  const roomOf = (todo) => (todo.ground_in_road_room ?? []).filter((r) => r.key === "w111");
  // 0.8 m under the survey at x 50 to 90: graded there, from its start (x 30) to where it leaves the ground (x 100, 70 m along it).
  writeFileSync(file, JSON.stringify(profileOf(lineDigest(w111Line), cutProfile(0.8), end)));
  const b = await run("pipeline/build-slice.mjs", [place, join(dir, "out"), "--grade"]);
  const todo = readJson(join(dir, "out", "todo.json"));
  const fit = readJson(join(dir, "out", "fit.json"));
  assert.ok(deckOf(todo, "w111"), b.output.slice(-3000));
  assert.deepEqual(roomOf(todo), [], `the ground in w111's room: ${JSON.stringify(roomOf(todo))}`);
  const graded = (fit.profiled ?? []).filter((r) => r.source_key === "w111");
  assert.equal(graded.length, 1, `w111 graded at its profile: ${JSON.stringify(fit.profiled)}`);
  assert.equal(graded[0].from_m, 0);
  assert.ok(graded[0].to_m >= 68 && graded[0].to_m <= 72, `graded to where it leaves the ground: ${graded[0].to_m}`);
  assert.match(b.output, /graded at its profile: w111 0–\d+ m/u);
  // 2.5 m under it (past the move limit of 2 m): not graded; the ground stands in its room, named.
  writeFileSync(file, JSON.stringify(profileOf(lineDigest(w111Line), cutProfile(2.5), end)));
  const d = await run("pipeline/build-slice.mjs", [place, join(dir, "out2"), "--grade"]);
  const deep = readJson(join(dir, "out2", "todo.json"));
  assert.ok(deckOf(deep, "w111"), d.output.slice(-3000));
  assert.ok(roomOf(deep).length === 1 && roomOf(deep)[0].over_m > 2, `w111 past the move limit: ${JSON.stringify(roomOf(deep))}`);
});

// The same covered ground road made an approach (the map's ground road
// running onto a bridge inside a bridge outline: findStructures' "approach",
// not "profile"): a ground road in the map all the same, so graded at its
// profile where it lies on the ground, no ground in its room.
test("a covered ground road that is an approach (onto a bridge, inside its outline), with a hand profile in a cut under the survey: graded at its profile there, no ground in its room", { timeout: 900_000 }, async () => {
  const dir = temporaryDir();
  const { place, root, points, survey } = writeDeckPlace(dir, { stacked: "covered-approach" });
  assert.equal((await run("pipeline/derive-decks.mjs", [place, points, `--survey=${survey}`])).code, 0);
  const w111Line = [...readOsmFeatures(join(dir, "place.osm"), createProjection(ORIGIN))].find((f) => f.source_key === "w111").line;
  const end = Math.round(w111Line.slice(1).reduce((s, q, k) => s + Math.hypot(q[0] - w111Line[k][0], q[1] - w111Line[k][1]), 0) * 1000) / 1000;
  const file = join(squareDir(root, EAST_CELL), "decks", "w111", "profile.json");
  mkdirSync(join(file, ".."), { recursive: true });
  writeFileSync(join(file,"..","frame.json"),JSON.stringify({format:"world-harness/world-frame",version:1,origin:ORIGIN}));
  writeFileSync(file, JSON.stringify(profileOf(lineDigest(w111Line), cutProfile(0.8), end)));
  const b = await run("pipeline/build-slice.mjs", [place, join(dir, "out"), "--grade"]);
  const todo = readJson(join(dir, "out", "todo.json"));
  const fit = readJson(join(dir, "out", "fit.json"));
  const w111 = deckOf(todo, "w111");
  assert.ok(w111, b.output.slice(-3000));
  assert.equal(w111.structure, "approach");
  assert.deepEqual((todo.ground_in_road_room ?? []).filter((r) => r.key === "w111"), [], b.output.slice(-3000));
  const graded = (fit.profiled ?? []).filter((r) => r.source_key === "w111");
  assert.equal(graded.length, 1, `w111 graded at its profile: ${JSON.stringify(fit.profiled)}`);
  assert.equal(graded[0].from_m, 0);
  assert.ok(graded[0].to_m >= 68 && graded[0].to_m <= 72, `graded to where it leaves the ground: ${graded[0].to_m}`);
});

// A graded run ends where the profile leaves the band; past that end the
// road is a deck, not ground: its ribbon ends square there, so the field
// does not hold the road's height half its width on, where the survey may
// already stand past the move limit the run itself stops at (a round cap
// there held the run's end height 6 m on, up the hill). w111 runs on into
// the hill (x 172 on, rising 0.8 m a metre), its profile the plane all
// along: graded where it lies on the ground, and no ground moved past the
// move limit by w111.
const movedBy = (todo, key) => {
  const found = [];
  const walk = (o) => {
    if (Array.isArray(o)) o.forEach(walk);
    else if (o && typeof o === "object") {
      if (Array.isArray(o.by) && o.by.some((b) => b.key === key)) found.push(o);
      Object.values(o).forEach(walk);
    }
  };
  walk(todo);
  return found;
};
// Both ways round: the run's inner end at its end (w111 drawn west to
// east: graded 0 to 144 m) and at its start (drawn east to west, out of
// the hill: graded 16 m to its end), as on a real exit ramp graded from its end.
for (const [variant, run111] of [["covered-hill", { from_m: 0, to_m: 144 }], ["covered-hill-reversed", { from_m: 16 }]]) {
  test(`a graded run that ends inside its way where the survey rises past the move limit over its profile ends square there (${variant}): no ground moved past the limit beyond it`, { timeout: 900_000 }, async () => {
    const dir = temporaryDir();
    const { place, root, points, survey } = writeDeckPlace(dir, { stacked: variant });
    assert.equal((await run("pipeline/derive-decks.mjs", [place, points, `--survey=${survey}`])).code, 0);
    const w111Line = [...readOsmFeatures(join(dir, "place.osm"), createProjection(ORIGIN))].find((f) => f.source_key === "w111").line;
    const end = Math.round(w111Line.slice(1).reduce((s, q, k) => s + Math.hypot(q[0] - w111Line[k][0], q[1] - w111Line[k][1]), 0) * 1000) / 1000;
    // The profile the plane under its line: x of a station from the line's first node, along its direction.
    const [x0, step] = [w111Line[0][0], Math.sign(w111Line.at(-1)[0] - w111Line[0][0])];
    const file = join(squareDir(root, EAST_CELL), "decks", "w111", "profile.json");
    mkdirSync(join(file, ".."), { recursive: true });
  writeFileSync(join(file,"..","frame.json"),JSON.stringify({format:"world-harness/world-frame",version:1,origin:ORIGIN}));
    writeFileSync(file, JSON.stringify({ ...profileOf(lineDigest(w111Line), (x) => plane(x, 229), end), stations: Array.from({ length: 81 }, (_, k) => [k === 80 ? end : 2 * k, Math.round(plane(x0 + step * (k === 80 ? end : 2 * k), 229) * 1000) / 1000, "guess", "made up"]) }));
    const b = await run("pipeline/build-slice.mjs", [place, join(dir, "out"), "--grade"]);
    const todo = readJson(join(dir, "out", "todo.json"));
    const { profiled, field } = readJson(join(dir, "out", "fit.json"));
    assert.deepEqual(profiled, [{ source_key: "w111", from_m: run111.from_m, to_m: run111.to_m ?? end }], b.output.slice(-3000));
    // The field holds a road's ground on every corner of every field cell its
    // outline touches (ground-field.mjs), so a square end holds it up to one
    // cell on: no ground of w111 moved past the limit farther than that
    // past its inner end (a round cap: half its width, 6 m).
    const inner = x0 + step * (run111.from_m === 0 ? run111.to_m : run111.from_m);
    const far = movedBy(todo, "w111").filter((p) => Math.max(Math.abs(p.box[0] - inner), Math.abs(p.box[2] - inner)) > field.grid_m);
    assert.deepEqual(far, [], b.output.split("\n").filter((l) => /large moves|w111/u.test(l)).join("\n").slice(-3000));
  });
}

// The gate on the shipped roads leaves out the profiled run's own lines
// and sections by its key (it ships no ribbon: its deck is drawn there),
// never a place: w114, a street on the ground 8 m off w111's line, its
// pavement's edge on w111's (inside the band of w111's width and a metre),
// is read there like any other road. With w111 1.8 m under the survey in its cut, w114's edge
// stands over the cut: undrivable, named, and the build fails. w111's own
// lines are not read (read, its cut's sides would be its crossfall).
test("beside a covered ground road graded at its profile, a street's fault by it is still read: the gate names the street, not the profiled road; the build fails", { timeout: 900_000 }, async () => {
  const dir = temporaryDir();
  const { place, root, points, survey } = writeDeckPlace(dir, { stacked: "covered-beside" });
  assert.equal((await run("pipeline/derive-decks.mjs", [place, points, `--survey=${survey}`])).code, 0);
  const w111Line = [...readOsmFeatures(join(dir, "place.osm"), createProjection(ORIGIN))].find((f) => f.source_key === "w111").line;
  const end = Math.round(w111Line.slice(1).reduce((s, q, k) => s + Math.hypot(q[0] - w111Line[k][0], q[1] - w111Line[k][1]), 0) * 1000) / 1000;
  const file = join(squareDir(root, EAST_CELL), "decks", "w111", "profile.json");
  mkdirSync(join(file, ".."), { recursive: true });
  writeFileSync(join(file,"..","frame.json"),JSON.stringify({format:"world-harness/world-frame",version:1,origin:ORIGIN}));
  writeFileSync(file, JSON.stringify(profileOf(lineDigest(w111Line), cutProfile(1.8), end)));
  const b = await run("pipeline/build-slice.mjs", [place, join(dir, "out"), "--grade"]);
  const { profiled, gate } = readJson(join(dir, "out", "fit.json"));
  assert.deepEqual(profiled, [{ source_key: "w111", from_m: 0, to_m: 70 }], b.output.slice(-3000));
  // w114 over the cut (x 50 to 90, w111 at its full depth): undrivable there, read.
  const w114 = gate.undrivable.filter((f) => f.source_key === "w114" && f.at[0] > 50 && f.at[0] < 90);
  assert.ok(w114.length > 0 && w114.every((f) => f.measure === "crossfall"), `w114 by the cut: ${JSON.stringify(gate.undrivable.filter((f) => f.source_key === "w114").slice(0, 3))}`);
  assert.equal(gate.undrivable.filter((f) => f.source_key === "w111").length, 0, "w111's own lines not read along its graded run");
  assert.deepEqual(gate.under_profiled_decks.ways, ["w111"]);
  assert.ok(gate.under_profiled_decks.points_not_read > 0);
  assert.notEqual(b.code, 0);
  const said = b.output.split("\n").find((l) => l.startsWith("drivable (grade change"));
  assert.match(said, /: \d+ readings over on (\w+ )*w114\b/u);
  assert.doesNotMatch(said, /\bw111\b/u);
});

// I2: the drive check on the made-up stacked place, with the hidden rule
// (w111, w112 on layer 1, under w110) and without it (the same lines and
// points, on w110's layer 2: nothing lies under anything), as a seed
// variant too. No bridge's verdict gets worse; no failure reason is new
// (criterion, route and the ways it names, as a set). Excused only within
// STATION_M of a drawn end at a cut (its join "hidden_cut"): a dangling
// end, or a step "onto the ground" or at a slab's end over the road;
// never a step onto a deck, sideways, or "through"; a step text not known
// fails. A worse verdict only where every new failure of it is excused.
const ORDER = { PASS: 0, "NOT DRAWN": 0, FAIL: 1 };
const reasonOf = (f) => `${f.criterion}|${f.route}|${[...new Set((f.text ?? "").match(/w\d+/gu) ?? [])].sort().join(",")}`;
const STEP_TEXTS = [/\(onto the ground\)$/u, /\(onto a deck\)$/u, /^at the slab's end, .* the road beyond/u, /sideways/u];
async function driveOf(variant) {
  const dir = temporaryDir();
  const { place, points, survey } = writeDeckPlace(dir, { stacked: variant });
  assert.equal((await run("pipeline/derive-decks.mjs", [place, points, `--survey=${survey}`])).code, 0);
  const b = await run("pipeline/build-slice.mjs", [place, join(dir, "out"), "--grade"]);
  const todo = readJson(join(dir, "out", "todo.json"));
  assert.ok(Array.isArray(todo.drive_check?.bridges) && todo.drive_check.bridges.length > 0, `no drive check: ${b.output.slice(-1500)}`);
  return todo;
}
function worse(base, head) {
  const out = [];
  const cutEnds = head.decks.decks.flatMap((d) => (d.lists?.joins ?? []).filter((j) => j.status === "hidden_cut").map((j) => j.at));
  const atCut = (f) => f.at && cutEnds.some((a) => Math.hypot(a[0] - f.at[0], a[1] - f.at[1]) <= STATION_M + 1e-9);
  const excusable = (f) => {
    if (f.criterion === "steps" && !STEP_TEXTS.some((t) => t.test(f.text ?? ""))) return false;
    const groundish = f.criterion === "dangling" || (["steps", "ground"].includes(f.criterion) && (/\(onto the ground\)$/u.test(f.text ?? "") || /^at the slab's end, .* the road beyond/u.test(f.text ?? "")));
    return groundish && atCut(f);
  };
  for (const h of head.drive_check.bridges) {
    const b = base.drive_check.bridges.find((x) => x.id === h.id) ?? base.drive_check.bridges.find((x) => x.keys.some((k) => h.keys.includes(k)));
    if (!b) {
      out.push(`${h.id}: no bridge of the base matches it`);
      continue;
    }
    const old = new Set((b.failures ?? []).map(reasonOf));
    const added = (h.failures ?? []).filter((f) => !old.has(reasonOf(f)));
    for (const f of added) if (!excusable(f)) out.push(`${h.id}: new ${reasonOf(f)} (${f.text})`);
    if (ORDER[h.verdict] > ORDER[b.verdict] && !(added.length && added.every(excusable))) out.push(`${h.id}: ${b.verdict} -> ${h.verdict}`);
  }
  for (const b of base.drive_check.bridges) if (!head.drive_check.bridges.some((x) => x.id === b.id || x.keys.some((k) => b.keys.includes(k)))) out.push(`${b.id}: no bridge of the head matches it (base ${b.verdict})`);
  return out;
}

test("I2: on the made-up stacked place and its seed variant, no bridge's drive verdict or failure reasons get worse with the hidden rule", { timeout: 900_000 }, async () => {
  for (const [withRule, without] of [[true, "flat"], ["seed", "seed-flat"]]) {
    const [head, base] = [await driveOf(withRule), await driveOf(without)];
    assert.deepEqual(worse(base, head), [], `${withRule}: ${JSON.stringify(worse(base, head))} ${JSON.stringify(head.drive_check.bridges.map((b) => [b.id, b.verdict, (b.failures ?? []).map((f) => f.criterion)]))} base ${JSON.stringify(base.drive_check.bridges.map((b) => [b.id, b.verdict, (b.failures ?? []).map((f) => f.criterion)]))}`);
    // Each drawn end at a cut is driven as an end: a dangling failure at its join's point, within STATION_M.
    const cutJoins = head.decks.decks.flatMap((d) => (d.lists?.joins ?? []).filter((j) => j.status === "hidden_cut").map((j) => ({ key: d.key, at: j.at })));
    if (withRule === "seed") assert.ok(cutJoins.length > 0, "the seed variant has a cut");
    for (const c of cutJoins) {
      const fs = head.drive_check.bridges.filter((b) => b.keys.includes(c.key)).flatMap((b) => b.failures ?? []);
      assert.ok(fs.some((f) => f.criterion === "dangling" && Math.hypot(f.at[0] - c.at[0], f.at[1] - c.at[1]) <= STATION_M + 1e-9), `${withRule}: no dangling failure at ${c.key}'s cut end ${c.at}: ${JSON.stringify(fs.map((f) => [f.criterion, f.at, f.text]))}`);
    }
  }
});
