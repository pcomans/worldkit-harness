// Faults injected into the drawn world, where the answer is known: the
// synthetic world-tree place (tests/fixtures/world-place.mjs) with a shed,
// its bridge mapped as layer=1 only, and a 5 cm ripple so its drawn mesh
// has vertices to move, built for real; its level-0 tiles then changed
// (tests/fixtures/inject-tiles.mjs) and the finder run with its measuring
// signals alone. Each fault must come out with its own numbers, in the
// class it belongs to; the same build without the faults shows none of
// the ones that are not the build's own. A second copy of the same build
// gets the faults of the later checks: the shed buried under raised ground
// (the ground through its roof), a fence's drawn corner moved off its map
// line (a stretch the build dropped), and a ground fault beside the way
// mapped on layer 1 (a deck: the survey there less sure) and one far from
// it; the fences the place maps with a gap are flagged in both, the one
// with a gate in its gap and the open line never; of the ways meeting a
// fence, only one lying along it is a cut and one ending on it a flag.

import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { cpSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

import { EAST_CELL, PROJECTION, writeWorldPlace } from "./fixtures/world-place.mjs";
import { treeTiles } from "./reader.mjs";
import { injectFaults } from "./fixtures/inject-tiles.mjs";
import { temporaryDir } from "./helpers.mjs";

const run = (script, args) => new Promise((done) => {
  execFile(process.execPath, [fileURLToPath(new URL(`../pipeline/${script}`, import.meta.url)), ...args], { maxBuffer: 64 * 2 ** 20 }, (error, stdout, stderr) => done({ code: error ? error.code : 0, output: `${stdout}${stderr}` }));
});
const STAGE = { format: "world-harness/stage", version: 1, judged: "the shapes", not_judged: ["colour"], known_missing: [{ id: "tunnels", text: "Tunnels are not drawn.", covers: [{ kind: "structure_not_drawn", tag: "tunnel", any_size: true }] }] };
// World x, z of each fault.
const FAULTS = [
  { op: "raise", x: 60, z: -150, r: 6, dh: 1.5, skipKeys: ["road:"] }, // ground 1.5 m up, off the roads
  { op: "float", x: 125, z: -115, dh: 1 }, // the shed w11 lifted 1 m: reported by no kind
  { op: "raise", x: 130, z: -60, r: 6, dh: 1.2, tent: true }, // a 1.2 m hump with 20 % flanks on the street w1
  { op: "raise", x: 20, z: -60, r: 10, dh: 2, tent: true }, // a 20 % ramp up and down over ±10 m on w1
  { op: "raise", x: 195, z: -75, r: 3, dh: 3 }, // 3 m inside the piece's footprint (it declares 12 m)
  { op: "raise", x: 100, z: -170, r: 3, dh: 4 }, // a 4 m patch …
  { op: "raise", x: 110, z: -170, r: 3, dh: 2.5 }, // … and a 2.5 m one 10 m from it
];
const near = (m, x, z, d) => Math.hypot(m.look_at[0] - x, m.look_at[1] - z) <= d;
const members = (list, test) => list.suspects.flatMap((s) => s.members.map((m) => ({ ...m, suspect: s }))).filter(test);

test("faults injected into the drawn tiles each come out, with their own numbers, in their class; none of them without the faults", { timeout: 300_000 }, async () => {
  const dir = temporaryDir();
  const { place, root } = writeWorldPlace(join(dir, "a"), { building: true, layerBridge: true, ripple: true, fences: true });
  writeFileSync(join(root, "stage.json"), JSON.stringify(STAGE));
  const out = join(dir, "a", "out");
  const built = await run("build-slice.mjs", [place, out, "--grade", `--start=${EAST_CELL}`]);
  assert.equal(built.code, 0, built.output.slice(-3000));
  const clean = await run("suspects.mjs", [place, out, "--signals=1,2,3"]);
  assert.equal(clean.code, 0, clean.output);
  const before = JSON.parse(readFileSync(join(out, "suspects.json"), "utf8"));

  const faulty = join(dir, "a", "faulty");
  cpSync(out, faulty, { recursive: true });
  assert.ok(injectFaults(faulty, FAULTS, PROJECTION).every((f) => f.moved > 0), "each fault moved something");
  const found = await run("suspects.mjs", [place, faulty, "--signals=1,2,3"]);
  assert.equal(found.code, 0, found.output);
  const after = JSON.parse(readFileSync(join(faulty, "suspects.json"), "utf8"));
  const ranked = (m) => m.suspect.class === "ranked";

  // Ground 1.5 m off the survey, off the roads: ranked, 1.5 m.
  const up = members(after, (m) => m.kind === "ground_off_survey" && near(m, 60, -150, 8));
  assert.ok(up.some((m) => ranked(m) && Math.abs(m.size_m - 1.5) < 0.1), JSON.stringify(up.map((m) => m.size_m)));
  assert.equal(members(before, (m) => m.kind === "ground_off_survey" && near(m, 60, -150, 8)).length, 0);
  // The shed lifted 1 m: no kind reports a gap under its walls
  // (building_floats unshipped: the owner, 2026-12-12).
  assert.deepEqual(members(after, (m) => m.kind === "building_floats").map((m) => m.suspect.osm), []);
  // The hump (20 % flanks over 6 m) and the ramp (20 % over 10 m) on w1:
  // each read near 20 %.
  for (const x of [130, 20]) {
    const steep = members(after, (m) => m.kind === "road_steep" && near(m, x, -60, 12));
    assert.ok(steep.some((m) => ranked(m) && m.size_m >= 0.18), `${x}: ${JSON.stringify(steep.map((m) => m.size_m))}`);
    assert.equal(members(before, (m) => m.kind === "road_steep" && near(m, x, -60, 12)).length, 0);
  }
  // 3 m inside the piece's footprint, under its declared 12 m: listed as
  // explained by the piece, with its 3 m.
  const inside = members(after, (m) => m.kind === "ground_off_survey" && near(m, 195, -75, 5));
  assert.ok(inside.some((m) => m.suspect.class === "explained" && m.suspect.explained_by.id === "mouth" && Math.abs(m.size_m - 3) < 0.2), JSON.stringify(inside.map((m) => [m.size_m, m.suspect.class])));
  // The 2.5 m patch 10 m from the 4 m one: listed with its own numbers.
  const patch = members(after, (m) => m.kind === "ground_off_survey" && near(m, 110, -170, 4));
  assert.ok(patch.some((m) => ranked(m) && Math.abs(m.size_m - 2.5) < 0.1), JSON.stringify(patch.map((m) => m.size_m)));
  assert.ok(members(after, (m) => m.kind === "ground_off_survey" && near(m, 100, -170, 4) && Math.abs(m.size_m - 4) < 0.1).length === 1);
  // The bridge mapped as layer=1 only: drawn on the ground, ranked, its
  // sag only a hint (none on this plane), its size not measured.
  const layer = after.suspects.find((s) => s.kind === "map_tag_not_drawn" && s.tag === "layer=1" && s.osm.includes("w5"));
  assert.ok(layer && layer.class === "ranked" && !layer.measured, JSON.stringify(layer));

  // Without the later faults: the yard fence w12, 2 m open in the map,
  // flagged (its gap measured, not ranked among the measured, a flag);
  // w13's gap holds a gate and w14 is an open line: not flagged. Of the
  // ways meeting fences where the build opens them: w20, lying along the
  // fence w15 for 28 m, is a measured cut at each of its two openings (28 m
  // apart, two suspects), the metres opened over the stretch it lies
  // along; w22, ending on the plain fence, is a flag only; every other way
  // is not reported: those going through (square, at 45° 4 m and 8 m wide,
  // at 5.7°, and the path split at a node of the fence: w32 going on in
  // w33), the one ending on a gate (w24), the path in and out through two
  // gates (w26 to w28), and the steps ending on the retaining wall with a
  // garden beyond (w30). No building off its ground, no ground finding
  // marked less sure.
  assert.match(clean.output, /barrier ends stopping .*: 1 flagged \(worth a look, not known to be faults\); not flagged: 1 with a mapped gate or entrance in the gap/u);
  const gap = (list) => list.suspects.filter((s) => s.kind === "barrier_gap");
  assert.deepEqual(gap(before).map((s) => [s.osm[0], s.class, s.family, s.measured, s.flag, Math.round(s.size_m * 10) / 10]), [["w12", "ranked", "barriers", false, true, 2]], "2 m, to the map's own rounding");
  const cuts = (list) => list.suspects.filter((s) => s.kind === "barrier_cut" && s.class === "ranked");
  const way = (s) => s.members[0].numbers.ways?.[0]?.key;
  assert.deepEqual(cuts(before).map((s) => [s.osm[0], way(s), s.members.length, s.measured]), [["w15", "w20", 1, true], ["w15", "w20", 1, true]], JSON.stringify(cuts(before).map((s) => s.reason)));
  for (const s of cuts(before)) {
    assert.ok(s.members[0].numbers.along_m > 25 && s.size_m > 1, JSON.stringify(s.members[0].numbers));
    assert.match(s.reason, /^a way runs along the map's fence w15 for [\d.]+ m and the build opened [\d.]+ m of it: w20 \(2 m wide\)$/u);
  }
  const deadEnds = before.suspects.filter((s) => s.kind === "barrier_opened_for_dead_end");
  assert.deepEqual(deadEnds.map((s) => [s.osm.slice(0, 2), s.measured, s.flag, s.class]), [[["w15", "w22"], false, true, "ranked"]]);
  assert.match(deadEnds[0].reason, /w22 \(2 m wide\) ends on or just short of the map's fence w15, with no gate mapped there and no way or drawn area going on beyond it, and the build opened [\d.]+ m of the fence for it: worth a look; whether that is wrong is not known/u);
  assert.deepEqual(before.suspects.filter((s) => s.kind === "barrier_wide_opening").map((s) => s.id), []);
  const reported = new Set(before.suspects.filter((s) => s.kind.startsWith("barrier_") && s.kind !== "barrier_gap").flatMap((s) => s.members.flatMap((m) => (m.numbers.ways ?? []).map((w) => w.key))));
  for (const k of ["w16", "w17", "w18", "w19", "w24", "w26", "w27", "w28", "w30", "w32", "w33"]) assert.ok(!reported.has(k), `${k} is not reported`);
  assert.match(clean.output, /not reported: .*ending where a drawn area goes on beyond \(w30 at w29\).*ending at a mapped gate \([^)]*w24 at w23/u);
  assert.deepEqual(before.suspects.filter((s) => s.kind === "ground_over_building"), []);
  assert.ok(before.suspects.every((s) => !s.less_sure));

  const faulty2 = join(dir, "a", "faulty2");
  cpSync(out, faulty2, { recursive: true });
  const distance = ([x,,z]) => Math.hypot(x - 21, z + 95);
  const surveyOffset = ([x,,z]) => Math.hypot(x - Math.round(x), z - Math.round(z));
  const peak = treeTiles(out, {projection:PROJECTION}).flatMap(tile => tile.triangles)
    .filter(t => t.kind === "ground" && !t.key?.startsWith("road:"))
    .flatMap(t => t.points).filter(p => distance(p) < 2 && Math.abs(p[2]+95)<1).sort((a,b) => surveyOffset(a)-surveyOffset(b))[0];
  assert.ok(peak, "a terrain vertex beside w5");
  const LATER = [
    { op: "raise", x: 125, z: -115, r: 9, dh: 9, skipKeys: ["road:"] }, // ground 9 m up over a flat survey, through the 6 m shed w11
    { op: "shift_barrier", x: 90, z: -160, r: 0.5, dx: 3 }, // w12's north-east corner drawn 3 m east of the map's
    // A 2 m tent beside w5. Centre it on a drawn vertex so that the
    // sampled peak survives the change in the terrain lattice.
    { op: "raise", x: peak[0], z: peak[2], r: 6, dh: 2, tent: true, skipKeys: ["road:"] },
    { op: "raise", x: 100, z: -185, r: 3, dh: 3, skipKeys: ["road:"] }, // 3 m up, far from any deck
  ];
  assert.ok(injectFaults(faulty2, LATER, PROJECTION).every((f) => f.moved > 0), "each later fault moved something");
  const later = await run("suspects.mjs", [place, faulty2, "--signals=1,2,3"]);
  assert.equal(later.code, 0, later.output);
  const third = JSON.parse(readFileSync(join(faulty2, "suspects.json"), "utf8"));
  // The shed under ground raised 9 m over the survey: one cause, one
  // report: building_buried's, ranked in the buildings family, saying the
  // ground stands about 9 − 6 = 3 m over its roof (more where the plane
  // rises over the box's foot, its lowest corner); not ground_over_building.
  const buried = third.suspects.filter((s) => s.osm.includes("w11") && ["building_buried", "ground_over_building"].includes(s.kind));
  assert.deepEqual(buried.map((s) => [s.kind, s.class, s.family]), [["building_buried", "ranked", "buildings"]], JSON.stringify(buried.map((s) => s.reason)));
  const over = buried[0].members[0].numbers;
  assert.ok(Math.abs(over.raised_m - 9) < 0.2 && over.over_roof_m > 2.7 && over.over_roof_m < 3.6 && over.inside_points > 50, JSON.stringify(over));
  assert.match(buried[0].reason, /stands [\d.]+ m over its roof \(its box 6 m high\)/u);
  // The fence's dropped stretch: a measured fault the build introduced,
  // ranked before the map's gap, which stays a flag.
  const cut = third.suspects.find((s) => s.kind === "barrier_cut" && s.osm[0] === "w12");
  assert.ok(cut && cut.class === "ranked" && cut.measured && cut.size_m === 10, JSON.stringify(cut));
  assert.match(cut.reason, /draws none of it for .* where no gate is mapped and no road, path or steps meet it/u);
  assert.deepEqual(gap(third).map((s) => [s.osm[0], s.flag]), [["w12", true]]);
  const barriers = third.families.barriers;
  assert.ok(barriers.measured[0] === cut.id && barriers.unmeasured.includes(gap(third)[0].id), "the measured fault first, the flags after it");
  // The ground fault beside the deck: kept with its numbers, ranked, marked
  // less sure, and listed by its size with the sure one far from it.
  const deck = members(third, (m) => m.kind === "ground_off_survey" && near(m, 21, -95, 4));
  assert.ok(deck.some((m) => m.suspect.class === "ranked" && m.suspect.less_sure?.deck === "w5" && Math.abs(m.size_m - 2) < 0.15), JSON.stringify(deck.map((m) => [m.size_m, m.suspect.less_sure])));
  const sure = members(third, (m) => m.kind === "ground_off_survey" && near(m, 100, -185, 4));
  assert.ok(sure.some((m) => m.suspect.class === "ranked" && !m.suspect.less_sure && Math.abs(m.size_m - 3) < 0.15), JSON.stringify(sure.map((m) => m.size_m)));
  const listed = third.families.ground.measured;
  assert.ok(listed.includes(deck[0].suspect.id) && listed.includes(sure[0].suspect.id) && listed.indexOf(sure[0].suspect.id) < listed.indexOf(deck[0].suspect.id), "3 m before 2 m, marked or not");
  assert.match(deck[0].suspect.reason, /survey less sure here: [\d.]+ m beside a mapped deck \(w5\)/u);
  assert.ok(third.by_kind.find((r) => r.kind === "ground_off_survey").less_sure >= 1);
});
