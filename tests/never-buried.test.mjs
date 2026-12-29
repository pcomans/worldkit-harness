// The never-buried net (pipeline/lib/buildings.mjs boxOnSlope; docs/WORLD.md
// and docs/SUSPECTS.md): a box on flat ground exactly as the map gives it; on
// a slope its roof lifted only where the uphill wall would be under half its
// given height (at half: not lifted; just under: lifted; just over: not),
// to the highest outline ground + half the height, its foot and outline as
// they were; the two kinds of lift told apart (the ground reaching the given
// roof, within 0.5 m, from a height tag and from the default guess; lifted
// with the given roof still above the ground); every lift in the build's
// list and the tree's cell lists, filed by the square holding its outline;
// the suspect finder listing a lifted building as explained by the net,
// never ranked, while ground over a roof, a half-buried wall on a building
// the net did not lift and a drawn height that is neither the tags' nor the
// net's are ranked; end to end on the synthetic world-tree place with
// buildings on its hill, then with the lift dropped from the drawn tiles and
// from the build's list.

import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

import { GROUND_REACHES_ROOF_M, UPHILL_WALL_SHARE, boxOnSlope, liftRecord } from "../pipeline/lib/buildings.mjs";
import { SURFACE, classify3, createRaster, groundOverBuildingSuspects, heightSuspects, rasterIndex } from "../pipeline/lib/suspects.mjs";
import { prettyJson, sortJson } from "../pipeline/lib/util.mjs";
import { readGenerated, scanTree, writeLists } from "../pipeline/lib/world-tree.mjs";
import { injectFaults } from "./fixtures/inject-tiles.mjs";
import { EAST_CELL, EAST_GRID, PROJECTION, WEST_CELL, WEST_GRID, squareDir, writeWorldPlace } from "./fixtures/world-place.mjs";
import { temporaryDir } from "./helpers.mjs";

const box = (low, high, height, rule = "osm_height") => boxOnSlope({ base_elevation_m: low, max_elevation_m: high }, { height_m: height, height_rule: rule });

test("the net: flat ground and gentle slopes exactly as before; lifted only where the uphill wall would be under half the given height, to the highest ground + half; at half not lifted", () => {
  assert.equal(UPHILL_WALL_SHARE, 0.5, "the owner's chosen share");
  assert.equal(GROUND_REACHES_ROOF_M, 0.5);
  // Flat: the box is the map's, the same numbers to the bit.
  assert.deepEqual(box(12.345, 12.345, 6, "default"), { base_elevation_m: 12.345, height_m: 6, lift: null });
  assert.ok(Object.is(box(7.1, 7.1, 10.7).height_m, 10.7));
  assert.ok(Object.is(box(7.1, 9.2, 10.75).height_m, 10.75), "a height off the decimetres kept as it is");
  // A gentle slope, the uphill wall over half: as before.
  assert.deepEqual(box(10, 12.2, 6), { base_elevation_m: 10, height_m: 6, lift: null });
  // The uphill wall exactly half (3 m of 6): not lifted; just over half: not
  // lifted; just under: lifted to the highest ground + 3 m.
  assert.deepEqual(box(10, 13, 6), { base_elevation_m: 10, height_m: 6, lift: null });
  assert.deepEqual(box(10, 12.99, 6), { base_elevation_m: 10, height_m: 6, lift: null });
  const under = box(10, 13.01, 6);
  assert.equal(under.base_elevation_m, 10, "the foot stays on the lowest ground");
  assert.ok(Math.abs(under.height_m - 6.01) < 1e-9, under.height_m);
  assert.deepEqual(under.lift, {
    class: "lifted", height_m: 6, height_rule: "osm_height", tagged: true, lowest_ground_m: 10, highest_ground_m: 13.01, rise_m: 3.01,
    given_uphill_wall_m: 2.99, given_roof_m: 16, roof_m: 16.01, lift_m: 0.01,
  });
  // A building across a big rise: 2 levels (6 m) on ground rising 20 m.
  // A lift under the tiles' decimetre steps: listed all the same, said so.
  assert.match(liftRecord("w2", under.lift, {}).text, /0.01 m over the 16 m the given height makes from its lowest ground \(a lift below the tiles' resolution of 0.1 m: the drawn box may not show it\)/u);
  const big = box(0, 20, 6, "osm_levels");
  assert.deepEqual([big.base_elevation_m, big.height_m, big.lift.roof_m, big.lift.lift_m, big.lift.given_uphill_wall_m, big.lift.class], [0, 23, 23, 17, -14, "height_and_ground_disagree"]);
});

test("the net stops at the roof the survey saw, where that bears the given height out", () => {
  const seen = (high, height, top) => boxOnSlope({ base_elevation_m: 10, max_elevation_m: high }, { height_m: height, height_rule: "osm_height", seen_top_m: top });
  // 8 m on ground rising 6 m: the net alone draws 20 m.
  assert.equal(seen(16, 8, null).lift.roof_m, 20);
  // The laser's top is the given roof: drawn as given, and still listed.
  const given = seen(16, 8, 18.1);
  assert.deepEqual([given.height_m, given.lift.roof_m, given.lift.lift_m, given.lift.seen_top_m], [8.100000000000001, 18.1, 0.1, 18.1]);
  assert.equal(seen(16, 8, 17.2).height_m, 8, "a top within a metre under it is the same roof");
  assert.match(liftRecord("w1", given.lift, {}).text, /draws its roof at 18.1 m \(held down where the survey's laser saw its top, 18.1 m: no higher than that, its given roof or 0.5 m over the highest outline ground\), 0.1 m over the 18 m/u);
  // A higher top: up to it, and never past the net's own.
  assert.equal(seen(16, 8, 19).lift.roof_m, 19);
  assert.deepEqual(seen(16, 8, 30).lift, { ...seen(16, 8, null).lift });
  // A building the laser did not see like that (built since, say): the net's.
  assert.equal(seen(16, 8, 16.9).lift.roof_m, 20);
  // Never under the ground: half a metre stays over the highest.
  assert.equal(seen(18.4, 8, 18.1).lift.roof_m, 18.4 + GROUND_REACHES_ROOF_M);
  // Where the net has nothing to do, neither has the laser.
  assert.deepEqual(seen(11, 8, 25), { base_elevation_m: 10, height_m: 8, lift: null });
});

test("a one-storey commercial shell keeps uphill headroom only for an inferred roof", () => {
  const hill = { base_elevation_m: 10, max_elevation_m: 11.75 };
  const single = { height_m: 3, height_rule: "osm_levels" };
  const shop = { building: "retail" };
  const ordinary = boxOnSlope(hill, single);
  const across = boxOnSlope(hill, single, shop);
  assert.equal(across.base_elevation_m, 10);
  assert.equal(across.lift.commercial_wall_m, 2.8);
  assert.equal(across.lift.roof_m, 14.55);
  assert.equal(boxOnSlope({ base_elevation_m: 40, max_elevation_m: 40.2 }, single, shop).lift, null);
  assert.equal(across.lift.height_m, 3);
  assert.match(liftRecord("w1", across.lift).text, /commercial/);
  assert.deepEqual(boxOnSlope(hill, single, { building: "commercial", office: "yes" }), across);
  assert.deepEqual(boxOnSlope(hill, single, { ...shop, shop: "books" }), across);
  assert.deepEqual(boxOnSlope(hill, single, { building: "house", shop: "books" }), ordinary);
  assert.deepEqual(boxOnSlope({ ...hill, max_elevation_m: 10.05 }, single, shop).lift, null);
  for (const evidence of [
    { height_rule: "osm_height" }, { height_rule: "survey" }, { seen_top_m: 13.1 },
    { height_m: 6 }, { height_m: 1.5 },
  ]) {
    const given = { ...single, ...evidence };
    assert.deepEqual(boxOnSlope(hill, given, shop), boxOnSlope(hill, given));
  }
});

test("the net's two kinds: the ground reaching the given roof (within 0.5 m) from a height tag (a conflict in the map's data) or the default guess; lifted with the given roof still above the ground", () => {
  // A 3 m height tag, ground rising 2.6 m: within 0.4 m of the roof.
  const tag = box(10, 12.6, 3);
  assert.deepEqual([tag.lift.class, tag.lift.tagged, tag.lift.given_uphill_wall_m, tag.lift.roof_m, tag.lift.lift_m], ["height_and_ground_disagree", true, 0.4, 14.1, 1.1]);
  // Exactly 0.5 m short of the roof: within it; 0.51 m: lifted, the roof above.
  assert.equal(box(10, 12.5, 3).lift.class, "height_and_ground_disagree");
  assert.equal(box(10, 12.49, 3).lift.class, "lifted");
  // The default guess, the ground 1 m over its roof.
  const guess = box(0, 7, 6, "default");
  assert.deepEqual([guess.lift.class, guess.lift.tagged, guess.lift.given_uphill_wall_m, guess.lift.roof_m], ["height_and_ground_disagree", false, -1, 10]);
  // In words: the tag a conflict in the map's data, the guess not.
  const tagged = liftRecord("w7", tag.lift, { at: [1, 2] }).text;
  assert.match(tagged, /^w7: height and ground disagree: the map's height tag gives 3 m and the ground along its outline rises 2.6 m \(from 10 to 12.6 m\), to within 0.4 m of the roof that height makes \(13 m\): a conflict in the map's data/u);
  assert.match(tagged, /draws its roof at 14.1 m \(the highest outline ground \+ 50 % of its height\), 1.1 m over .*the map is not changed$/u);
  assert.ok(!tagged.includes("resolution"));
  assert.match(liftRecord("w8", guess.lift, {}).text, /^w8: height and ground disagree: the default guess \(no height in the map\) gives 6 m .* 1 m over the roof that height makes \(6 m\): the default guess is too low for this ground; not a conflict in the map/u);
  const levels = box(0, 4.6, 9, "osm_levels");
  assert.match(liftRecord("w9", levels.lift, {}).text, /^w9: lifted: the map's building:levels tag \(3 levels at 3 m\) gives 9 m .* which would leave its uphill wall 4.4 m, under 50 % of its height; that roof was still above the ground/u);
});

test("the lists: each cell a lifted building touches lists it, filed by the square holding its outline; the summaries once each, the kinds counted; a list from before the net said to be one", () => {
  const root = temporaryDir();
  writeFileSync(join(root, "frame.json"), "{}");
  const cells = ["16/2/10", "16/3/10"];
  const lift = (key, low, high, height, rule, extra) => ({ ...liftRecord(key, box(low, high, height, rule).lift, { at: [0, 0], location: `${extra.square || "8422"}+22` }), square: extra.square, cells: extra.cells });
  const lifted = [
    lift("w1", 0, 4, 3, "osm_height", { square: cells[0], cells: [cells[0]] }),
    lift("w2", 0, 6.5, 6, "default", { square: "15/1/5", cells }),
    lift("w3", 0, 4, 6, "default", { square: cells[1], cells: [cells[1]] }),
  ];
  assert.deepEqual(writeLists(root, { cells, spots: [], pieces: [], photos: [], lifted }), []);
  const a = readGenerated(join(root, "16/2/10/open.json"));
  const b = readGenerated(join(root, "16/3/10/open.json"));
  assert.deepEqual(a.buildings_lifted.map((l) => [l.source_key, l.class, l.tagged, l.square, l.level, l.filed_here]), [["w1", "height_and_ground_disagree", true, cells[0], "cell", true], ["w2", "height_and_ground_disagree", false, "15/1/5", "L15", false]]);
  assert.deepEqual(b.buildings_lifted.map((l) => l.source_key), ["w2", "w3"]);
  assert.ok(!("cells" in a.buildings_lifted[0]));
  const md = readFileSync(join(root, "16/2/10/open.md"), "utf8");
  assert.match(md, /## Buildings lifted so that none is buried[\s\S]*### Height and ground disagree: 2[\s\S]*The height from the map: 1; the default guess: 1\.[\s\S]*\| `w1` \| 3 m \| height tag \| 4 \| 0 \/ 4 \| 3 → 5.5 \| 2.5 \|[\s\S]*\| `w2` \| 6 m \| default guess \|.*filed in 15\/1\/5 \(L15\)[\s\S]*### Lifted, the given roof still above the ground: 0/u);
  assert.match(md, /- w1: height and ground disagree: the map's height tag gives 3 m .*a conflict in the map's data/u);
  const area = readGenerated(join(root, "15/1/5/summary.json"));
  assert.deepEqual(area.buildings_lifted.map((l) => [l.source_key, l.filed_here]), [["w1", false], ["w2", true], ["w3", false]]);
  assert.deepEqual(area.lifted_counts, { lifted: 3, height_and_ground_disagree: { tagged: 1, default: 1 }, lifted_roof_above_ground: { tagged: 0, default: 1 } });
  assert.equal(readGenerated(join(root, "summary.json")).lifted_counts.lifted, 3);
  assert.deepEqual(scanTree(root).problems, []);
  // A cell's list from a build before the net (version 1, its places in
  // plan x, z): refused by name and left out of the summaries above it.
  const by = "Generated by the build (world-harness pipeline/build-slice.mjs). Do not edit: the next build overwrites it, and a build that reads it fails on a hand edit.";
  const { buildings_lifted: _, ...old } = { ...b, version: 1 };
  const body = prettyJson(sortJson(old));
  writeFileSync(join(root, "16/3/10/open.json"), `{"generated": ${JSON.stringify(by)}, "digest": "sha256:${createHash("sha256").update(body).digest("hex")}",\n${body.slice(2)}`);
  assert.deepEqual(writeLists(root, { cells: [cells[0]], spots: [], pieces: [], photos: [], lifted }), [`16/3/10/open.json: a cell list of version 1, its places in plan x, z (this harness writes version 3, [lon, lat]): left out of the summaries; rebuild its cell`]);
  const after = readGenerated(join(root, "15/1/5/summary.json"));
  assert.deepEqual([after.left_out.map((l) => l.cell), after.buildings_lifted.map((l) => l.source_key)], [[cells[1]], ["w1", "w2"]]);
});

// A raster of 0 … n−1 metres each way, survey and drawn ground from functions of plan (east, north).
function raster(n, survey, drawn = survey) {
  const r = createRaster(1, [0, 0, n - 1, n - 1]);
  for (let j = 0; j < n; j += 1) {
    for (let i = 0; i < n; i += 1) {
      const k = rasterIndex(r, i, j);
      r.survey[k] = survey(i, j);
      r.drawn[k] = drawn(i, j);
      r.surface[k] = SURFACE.ground;
    }
  }
  return r;
}
const square = (x0, y0, x1, y1) => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];

test("the finder: a lifted building explained by the net with its numbers, never ranked; ground over a lifted roof ranked; a half-buried wall on a building the net did not lift ranked; exactly half: nothing", () => {
  // A 10 m box from x 8 to 18 on ground rising 4.4 m across it; given 6 m.
  const slope = (rise) => (i) => (rise / 10) * Math.max(0, i - 8);
  const ground = raster(27, slope(4.4));
  const lift = liftRecord("w31", box(0, 4.4, 6, "default").lift, { at: [13, -13] });
  const lifted = { key: "w31", rings: [square(8, 8, 18, 18)], base_m: 0, top_m: lift.roof_m, lifted: lift };
  const found = groundOverBuildingSuspects([lifted], ground);
  assert.equal(found.length, 1);
  const [entry] = classify3(found);
  assert.deepEqual([entry.kind, entry.class, entry.explained_by.kind, entry.explained_by.id, entry.numbers.lifted.class, entry.numbers.lifted.lift_m, entry.numbers.lifted.given_height_m], ["ground_over_building", "explained", "net", "buildings_lifted:w31", "lifted", 1.4, 6]);
  assert.ok(entry.numbers.share > 0.5 && entry.numbers.along_m >= 2, JSON.stringify(entry.numbers));
  assert.match(entry.text, /w31 stands on a slope, its roof lifted by the build's never-buried net .*explained by the net, not a fault of the box's placement\. The build's list says: w31: lifted:/u);
  assert.match(entry.explained_by.text, /todo\.json buildings_lifted/u);
  // Every lifted building listed, even where the drawn ground does not
  // reach half its box (here the ground drawn flat).
  const [flat] = classify3(groundOverBuildingSuspects([lifted], raster(27, () => 0)));
  assert.equal(flat.class, "explained");
  // Ground raised over the survey beside its uphill wall (building_buried's,
  // not the net's): left out of the entry's numbers.
  const [raisedBeside] = groundOverBuildingSuspects([lifted], raster(27, slope(4.4), (i, j) => slope(4.4)(i) + (i >= 18 ? 3 : 0)));
  assert.ok(raisedBeside.explained_by && raisedBeside.numbers.reach_m < 4.6, JSON.stringify(raisedBeside.numbers));
  // A lifted box drawn elsewhere than the net recorded it (the review's
  // case: sunk whole 2 m, its height kept): ranked, both numbers said.
  const [sunk] = classify3(groundOverBuildingSuspects([{ ...lifted, base_m: -2, top_m: lift.roof_m - 2 }], ground));
  assert.deepEqual([sunk.class, sunk.numbers.cause, sunk.numbers.drawn_foot_m, sunk.numbers.net_foot_m, sunk.numbers.drawn_roof_m, sunk.numbers.net_roof_m, sunk.magnitude_m], ["ranked", "box_off_net", -2, 0, 5.4, 7.4, 2]);
  assert.match(sunk.text, /w31 is drawn off the box the build's never-buried net recorded for it .*: its foot drawn at -2 m, 2 m under the net's 0 m; its roof drawn at 5.4 m, 2 m under the net's 7.4 m: the lift does not explain it/u);
  // Its foot alone off (the box reaching 1 m deeper, its roof where the net
  // put it); its roof alone too low; and within the tiles' steps (the foot drawn
  // the tiles' allowance lower, the roof a few centimetres off): explained.
  assert.equal(classify3(groundOverBuildingSuspects([{ ...lifted, base_m: -1 }], ground))[0].numbers.cause, "box_off_net");
  assert.equal(classify3(groundOverBuildingSuspects([{ ...lifted, top_m: lift.roof_m - 0.3 }], ground))[0].numbers.cause, "box_off_net");
  assert.equal(classify3(groundOverBuildingSuspects([{ ...lifted, base_m: -0.03, foot_allowance_m: 0.03, top_m: lift.roof_m + 0.04 }], ground))[0].class, "explained");
  // The same box not lifted (the build listing no lift): ranked as before.
  const [plain] = classify3(groundOverBuildingSuspects([{ ...lifted, top_m: 6, lifted: undefined }], ground));
  assert.deepEqual([plain.class, plain.numbers.cause, plain.explained_by], ["ranked", "slope", undefined]);
  // Ground over a lifted roof (a mound inside it): ranked, the lift said.
  const mound = (i, j) => slope(4.4)(i) + (i >= 10 && i <= 16 && j >= 10 && j <= 16 ? 9 : 0);
  const [over] = classify3(groundOverBuildingSuspects([lifted], raster(27, mound)));
  assert.deepEqual([over.class, over.numbers.over_roof_m > 0, over.numbers.lifted.class], ["ranked", true, "lifted"]);
  assert.match(over.text, /the build's never-buried net lifted its roof 1.4 m to 7.4 m \(todo\.json buildings_lifted\), and the ground still stands over it/u);
  // An unlifted box whose uphill wall the ground covers exactly half
  // (3 m up a 6 m box, read 0.25 m out where the ground is level at 3 m):
  // not more than half, nothing; 3.2 m: more than half, ranked.
  const step = (h) => (i) => (i >= 18 ? h : 0);
  const unlifted = { key: "w32", rings: [square(8, 8, 18, 18)], base_m: 0, top_m: 6 };
  assert.deepEqual(groundOverBuildingSuspects([unlifted], raster(27, step(3))), []);
  const [half] = classify3(groundOverBuildingSuspects([unlifted], raster(27, step(3.2))));
  assert.deepEqual([half.class, half.kind, Math.round(half.numbers.share * 100)], ["ranked", "ground_over_building", 53]);
});

test("the finder's heights: a lifted box compared by its given height, quiet; a lifted box drawn at the given height, a given height not the tags', and a box taller than its tags with no lift listed: each a difference", () => {
  const lift = liftRecord("w1", box(10, 13.5, 6, "default").lift, {});
  const tags = { building: "yes" };
  const drawn = (key, height, extra = {}) => ({ key, tags, height_m: height, top_m: 10 + height, at: [0, 0], ...extra });
  assert.deepEqual(heightSuspects([drawn("w1", 6.5, { lifted: lift }), drawn("w2", 6)]), [], "the lifted box and a plain one: quiet");
  const out = heightSuspects([
    drawn("w1", 6, { lifted: lift }),
    drawn("w3", 6.5, { lifted: { ...lift, height_m: 9, roof_m: 18 } }),
    drawn("w4", 6.5),
  ]);
  assert.deepEqual(out.map((s) => [s.osm[0], s.kind, s.magnitude_m]), [["w1", "building_height_differs", 0.5], ["w3", "building_height_differs", 3], ["w4", "building_height_differs", 0.5]]);
  assert.match(out[0].text, /the drawn box is not the one the net says/u);
  assert.match(out[1].text, /the height it started from is not the tags'/u);
});

const run = (script, args) => new Promise((done) => {
  execFile(process.execPath, [fileURLToPath(new URL(`../pipeline/${script}`, import.meta.url)), ...args], { maxBuffer: 64 * 2 ** 20 }, (error, stdout, stderr) => done({ code: error ? error.code : 0, output: `${stdout}${stderr}` }));
});
// A building's own findings, each with its suspect's class (a suspect's osm
// also names the map objects near it, and nearby findings of one kind and
// class join one suspect, so they are read member by member).
const ofBuilding = (list, key) => list.suspects.filter((s) => s.family === "buildings").flatMap((s) => s.members.filter((m) => new RegExp(`\\b${key}\\b`, "u").test(m.reason))
  .map((m) => ({ kind: m.kind, class: s.class, explained_by: s.explained_by, cause: m.numbers?.cause, reason: m.reason })));

test("end to end: buildings on the synthetic place's hill and across its cell border lifted, said on the console, in todo.json and in every cell's list their outline touches; the same in a cut-down build; the finder explains them; a lifted box drawn off the net, or its lift dropped from the build's list, ranked", { timeout: 300_000 }, async () => {
  const dir = temporaryDir();
  const { place, selection: root } = writeWorldPlace(join(dir, "a"), { slopes: true });
  const out = join(dir, "a", "out");
  const built = await run("build-slice.mjs", [place, out, "--grade", `--start=${EAST_CELL}`]);
  assert.equal(built.code, 0, built.output.slice(-3000));
  assert.match(built.output, /buildings lifted so that none is buried \(todo\.json buildings_lifted, and the tree's cell lists; the map is not changed\): 4 of the place's 5 buildings \(drawn by this build or not\); 2 where height and ground disagree \(1 with a height from the map: a conflict in its data; 1 the default guess\), 2 lifted with the given roof still above the ground/u);
  assert.match(built.output, /\n {2}w40: height and ground disagree: the map's height tag gives 3 m .*a conflict in the map's data/u);
  assert.match(built.output, /\n {2}w42: lifted: the map's building:levels tag \(3 levels at 3 m\) gives 9 m/u);

  const todo = JSON.parse(readFileSync(join(out, "todo.json"), "utf8"));
  const across = todo.buildings_lifted.find((l) => l.source_key === "w44");
  assert.deepEqual(todo.buildings_lifted.map((l) => [l.source_key, l.class, l.height_rule]), [
    ["w40", "height_and_ground_disagree", "osm_height"], ["w41", "height_and_ground_disagree", "default"], ["w42", "lifted", "osm_levels"], ["w44", "lifted", "default"],
  ]);
  assert.ok(todo.buildings_lifted.slice(0, 3).every((l) => l.square === EAST_CELL));
  assert.ok(![EAST_CELL, WEST_CELL].includes(across.square), "across the cells' border: filed in a square holding both");
  for (const l of todo.buildings_lifted) {
    assert.ok(Math.abs(l.roof_m - (l.highest_ground_m + l.height_m / 2)) < 0.002 && Math.abs(l.lift_m - (l.roof_m - l.given_roof_m)) < 0.002, JSON.stringify(l));
    assert.ok(Math.abs(l.rise_m - { w40: 4.98, w41: 6.64, w42: 4.98, w44: 4.47 }[l.source_key]) < 0.05, JSON.stringify(l));
  }
  // Listed in every cell its outline touches: w44 in the west cell (its
  // middle) and the east one, filed in neither.
  const listed = (cell, tree = root) => readGenerated(join(squareDir(tree, cell), "open.json")).buildings_lifted.map((l) => [l.source_key, l.filed_here]);
  assert.deepEqual(listed(EAST_CELL), [["w40", true], ["w41", true], ["w42", true], ["w44", false]]);
  assert.deepEqual(listed(WEST_CELL), [["w44", false]]);
  assert.match(readFileSync(join(squareDir(root, EAST_CELL), "open.md"), "utf8"), /### Height and ground disagree: 2/u);
  const top = readGenerated(join(root, "summary.json"));
  assert.deepEqual([top.lifted_counts, top.lifts_not_listed], [{ lifted: 4, height_and_ground_disagree: { tagged: 1, default: 1 }, lifted_roof_above_ground: { tagged: 1, default: 1 } }, undefined]);

  // Cut-down builds (each in a copy, its own tree): of the east grid
  // columns (the east cell whole, the west in part), of the west column
  // (the west cell alone): the same lifts, those whose middle lies in a
  // cell not built (the hill's for the west, far from it) among them; each
  // built cell's list as in the full build.
  for (const [name, cell, grid] of [["east", EAST_CELL, EAST_GRID], ["west", WEST_CELL, WEST_GRID]]) {
    cpSync(join(dir, "a"), join(dir, name), { recursive: true });
    const cut = await run("build-slice.mjs", [join(dir, name, "place.json"), join(dir, name, "out"), "--grade", `--start=${cell}`, `--cells=${grid.join(",")}`]);
    assert.match(cut.output, /buildings lifted so that none is buried .*: 4 of the place's 5 buildings/u, cut.output.slice(-3000));
    assert.deepEqual(JSON.parse(readFileSync(join(dir, name, "out", "todo.json"), "utf8")).buildings_lifted, todo.buildings_lifted, name);
    assert.deepEqual(listed(cell, join(dir, name, "world/selections/world-test")), listed(cell), name);
  }


  // The finder: each lifted building explained by the net, none ranked in
  // the buildings family, no height difference; the flat one nothing.
  const clean = await run("suspects.mjs", [place, out, "--signals=1,2,3"]);
  assert.equal(clean.code, 0, clean.output);
  assert.match(clean.output, /the build's never-buried net lifted 4 buildings \(todo\.json buildings_lifted\); 4 of them drawn in the level-0 tiles read/u);
  assert.match(clean.output, /\d+ explained \(4 of them by the build's never-buried net, the rest by a declaration\)/u);
  const before = JSON.parse(readFileSync(join(out, "suspects.json"), "utf8"));
  for (const key of ["w40", "w41", "w42", "w44"]) {
    assert.deepEqual(ofBuilding(before, key).map((s) => [s.kind, s.class, s.explained_by?.kind]), [["ground_over_building", "explained", "net"]], key);
  }
  assert.deepEqual(before.suspects.filter((s) => s.family === "buildings" && s.class === "ranked").map((s) => s.id), []);
  assert.deepEqual(ofBuilding(before, "w43"), []);

  // Lifted boxes drawn off the net's numbers: w40 at its given 3 m (its
  // roof lowered by the lift), w42 sunk whole 2 m (the review's case: its
  // height as the net's): each ranked, both numbers said; w40's height
  // also not the net's.
  const dropped = join(dir, "a", "dropped");
  cpSync(out, dropped, { recursive: true });
  assert.ok(injectFaults(dropped, [{ op: "height", x: 183, z: -103, dh: -todo.buildings_lifted[0].lift_m }, { op: "float", x: 203, z: -103, dh: -2 }], PROJECTION).every((f) => f.moved === 1));
  assert.equal((await run("suspects.mjs", [place, dropped, "--signals=1,2,3"])).code, 0);
  const off = JSON.parse(readFileSync(join(dropped, "suspects.json"), "utf8"));
  assert.deepEqual(ofBuilding(off, "w40").map((s) => [s.kind, s.class]).sort(), [["building_height_differs", "ranked"], ["ground_over_building", "ranked"]]);
  assert.deepEqual(ofBuilding(off, "w42").map((s) => [s.kind, s.class, s.cause]), [["ground_over_building", "ranked", "box_off_net"]]);
  assert.match(ofBuilding(off, "w42")[0].reason, /w42 is drawn off the box the build's never-buried net recorded for it .*its foot drawn at [\d.]+ m, 2 m under the net's [\d.]+ m; its roof drawn at [\d.]+ m, 2.0\d* m under the net's/u);

  // The lift dropped from the build's list (a box taller than its tags, no
  // lift listed: a silent override): its half-buried wall ranked, its height
  // a difference.
  const silent = join(dir, "a", "silent");
  cpSync(out, silent, { recursive: true });
  writeFileSync(join(silent, "todo.json"), JSON.stringify({ ...todo, buildings_lifted: todo.buildings_lifted.filter((l) => l.source_key !== "w42") }));
  assert.equal((await run("suspects.mjs", [place, silent, "--signals=1,2,3"])).code, 0);
  const hidden = JSON.parse(readFileSync(join(silent, "suspects.json"), "utf8"));
  assert.deepEqual(ofBuilding(hidden, "w42").map((s) => [s.kind, s.class]).sort(), [["building_height_differs", "ranked"], ["ground_over_building", "ranked"]]);
});

test("a cut-down build after a lift is gone: the summaries keep the neighbour cell's entry, marked as from an earlier build of that cell; a full build leaves no such mark", { timeout: 300_000 }, async () => {
  const dir = temporaryDir();
  const { place, selection: root } = writeWorldPlace(join(dir, "a"), { slopes: true });
  const out = join(dir, "a", "out");
  const full = await run("build-slice.mjs", [place, out, "--grade", `--start=${EAST_CELL}`]);
  assert.equal(full.code, 0, full.output.slice(-3000));
  const lifts = (path) => readGenerated(join(root, path)).buildings_lifted.map((l) => [l.source_key, l.from_earlier_build ?? null]);
  assert.deepEqual(lifts("summary.json").find(([key]) => key === "w44"), ["w44", null]);
  const placeCells = readGenerated(join(root, "summary.json")).cells;
  assert.equal(readGenerated(join(root, "summary.json")).earlier_build_cells, undefined);

  // w44 (across the cells' border, its middle in the west cell) given a
  // height tall enough for its slope: no longer lifted. The east grid
  // columns rebuilt (the east cell's list and the third cell's, the cells
  // they build whole; the west cell they build in part, its list not
  // rewritten): the east list drops w44; the west cell's list, not
  // rebuilt, still has it, and every summary over it says so.
  const osmPath = join(dir, "a", "place.osm");
  const osmText = readFileSync(osmPath, "utf8");
  const tall = osmText.replace(/(<way id="44">[\s\S]*?)(\s*<\/way>)/u, `$1\n    <tag k="height" v="20"/>$2`);
  assert.notEqual(tall, osmText);
  writeFileSync(osmPath, tall);
  const cut = await run("build-slice.mjs", [place, out, "--grade", `--start=${EAST_CELL}`, `--cells=${EAST_GRID.join(",")}`]);
  assert.equal(cut.code, 0, cut.output.slice(-3000));
  assert.ok(!JSON.parse(readFileSync(join(out, "todo.json"), "utf8")).buildings_lifted.some((l) => l.source_key === "w44"));
  assert.ok(!readGenerated(join(squareDir(root, EAST_CELL), "open.json")).buildings_lifted.some((l) => l.source_key === "w44"));
  assert.ok(readGenerated(join(squareDir(root, WEST_CELL), "open.json")).buildings_lifted.some((l) => l.source_key === "w44"), "the west list, not rebuilt, as it was");
  const top = readGenerated(join(root, "summary.json"));
  assert.deepEqual(lifts("summary.json"), [["w40", null], ["w41", null], ["w42", null], ["w44", [WEST_CELL]]], "nothing dropped; only the neighbour's entry marked");
  // Every cell not rebuilt is named, each with the build that wrote it (the
  // full build, of all the place's cells); the two rebuilt ones are not.
  assert.equal(placeCells, 2);
  assert.deepEqual(top.earlier_build_cells.map((e) => e.cell), [WEST_CELL]);
  assert.ok(top.earlier_build_cells.every((e) => e.build.cells === placeCells), JSON.stringify(top.earlier_build_cells));
  const md = readFileSync(join(root, "summary.md"), "utf8");
  assert.match(md, new RegExp(`\\*\\*From an earlier build, may be out of date: the lists of ${placeCells - 1} cells? here were written by an earlier build than the latest \\(.*${WEST_CELL} \\(a build of ${placeCells} cells\\)`, "u"));
  assert.match(md, new RegExp(`\\| \`w44\` \\|.*; \\*\\*from an earlier build of cell ${WEST_CELL}: may be out of date\\*\\* \\|`, "u"));
  assert.doesNotMatch(md, /\| `w4[012]` \|.*from an earlier build/u);
  // Recomputed without a build (pipeline/world-lists.mjs): the same marks.
  const again = await run("world-lists.mjs", [root]);
  assert.equal(again.code, 0, again.output);
  assert.deepEqual(lifts("summary.json"), [["w40", null], ["w41", null], ["w42", null], ["w44", [WEST_CELL]]]);

  // A full build: every list this build's, no mark, w44 gone.
  const rebuilt = await run("build-slice.mjs", [place, out, "--grade", `--start=${EAST_CELL}`]);
  assert.equal(rebuilt.code, 0, rebuilt.output.slice(-3000));
  const after = readGenerated(join(root, "summary.json"));
  assert.deepEqual([after.earlier_build_cells, lifts("summary.json")], [undefined, [["w40", null], ["w41", null], ["w42", null]]]);
  assert.doesNotMatch(readFileSync(join(root, "summary.md"), "utf8"), /from an earlier build/iu);
});
