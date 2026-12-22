// The buildings' rules (pipeline/lib/building-rules.mjs; docs/SHAPES.md,
// Buildings: parts, overlaps and raised bases) on made-up outlines: a part
// inside its building a part of it, overlaps clipped smaller by larger and
// listed, a raised base by each tag, a base tag the one parser cannot
// read listed; and a raised building in a tile: an ordinary record, its
// base above the ground (no version or flag of its own).

import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

import { CLEAN_M, CLIP_PIECE_MIN_M2, PART_INSIDE_SHARE, RAISED_MIN_THICKNESS_M, cleanPolygons, clipOverlaps, partsInside, raisedBase, raisedText, unreadBaseTags } from "../pipeline/lib/building-rules.mjs";
import { METRES_PER_LEVEL, buildingHeight, parseMetres } from "../pipeline/lib/classify.mjs";
import { farBuilding } from "../pipeline/lib/far-levels.mjs";
import { intersect } from "../pipeline/lib/booleans.mjs";
import { area } from "../pipeline/lib/geometry.mjs";
import { treeTiles } from "./reader.mjs";
import { EAST_CELL, PROJECTION, plane, writeWorldPlace } from "./fixtures/world-place.mjs";
import { temporaryDir } from "./helpers.mjs";

const near = (a, b, tol, why = "") => assert.ok(Math.abs(a - b) <= tol, `${why}: ${a}, not ${b}`);

const box = (x0, y0, x1, y1) => [[[[x0, y0], [x1, y0], [x1, y1], [x0, y1]]]];
const building = (key, footprint, tags = { building: "yes" }) => ({ key, tags, footprint });

test("a part inside its building: tagged building:part (whatever else it carries) and inside another drawn outline, a part of it, not a building of its own; listed with its host", () => {
  const host = building("w1", box(0, 0, 40, 40));
  const tower = building("w2", box(10, 10, 20, 20), { building: "yes", "building:part": "yes", height: "50" });
  const parts = partsInside([host, tower]);
  assert.deepEqual([...parts], [["w2", { host: "w1", share: 1, area_m2: 100 }]]);
  // Without the part tag it is a building of its own (rule b clips it, below).
  assert.equal(partsInside([host, { ...tower, tags: { building: "yes" } }]).size, 0);
  // Half outside: not inside, kept (a building, clipped by rule b).
  assert.equal(partsInside([host, building("w3", box(30, 10, 50, 20), tower.tags)]).size, 0);
  // Either side of the share: 99.5 % inside is inside, 98 % is not.
  const reach = (outside) => building("w4", box(40 - (1 - outside) * 10, 0, 40 + outside * 10, 10), tower.tags);
  assert.equal(PART_INSIDE_SHARE, 0.99);
  assert.equal(partsInside([host, reach(0.005)]).size, 1);
  assert.equal(partsInside([host, reach(0.02)]).size, 0);
  // Tagged building:part alone (no building tag: never a host), inside: a part all the same; outside every outline: none.
  assert.deepEqual([...partsInside([host, { ...building("w8", box(5, 5, 8, 8), { "building:part": "yes" }), host: false }])], [["w8", { host: "w1", share: 1, area_m2: 9 }]]);
  assert.equal(partsInside([host, { ...building("w9", box(50, 50, 60, 60), { "building:part": "yes" }), host: false }]).size, 0);
  assert.equal(partsInside([{ ...host, host: false }, tower]).size, 0, "a part-only polygon hosts nothing");
  // Two identical polygons, each a part: one is the other's part, one kept.
  const twin = partsInside([building("w6", box(0, 0, 10, 10), tower.tags), building("w5", box(0, 0, 10, 10), tower.tags)]);
  assert.deepEqual([...twin.keys()], ["w5"]);
  // Two parts tagged building=* too on one footprint inside a building (equal areas): each a part of the building,
  // never of the other part (a part's host is never a part: it is resolved to the building that part belongs to).
  // (The building's key the larger, so a tie in share would pick the other part by key.)
  const twin2 = partsInside([{ ...host, key: "w30" }, building("w21", box(10, 10, 20, 20), tower.tags), building("w20", box(10, 10, 20, 20), tower.tags)]);
  assert.deepEqual([...twin2].map(([k, p]) => [k, p.host]).sort(), [["w20", "w30"], ["w21", "w30"]]);
  // A part inside a part inside a building: both parts of the outer building, never a chain left with no building drawn.
  const nested = partsInside([host, tower, building("w7", box(12, 12, 14, 14), tower.tags)]);
  assert.deepEqual([...nested].map(([k, p]) => [k, p.host]).sort(), [["w2", "w1"], ["w7", "w1"]]);
});

test("overlaps: the smaller clipped by the larger, every clip listed with its area and both keys; drawn footprints never overlap", () => {
  const large = building("w1", box(0, 0, 40, 20));
  const small = building("w2", box(35, 5, 45, 15)); // 25 m² inside w1
  const { drawn, clips, left } = clipOverlaps([small, large]);
  assert.deepEqual(clips.map((c) => [c.small, c.large, c.area_m2, c.small_m2, c.large_m2]), [["w2", "w1", 50, 100, 800]]);
  assert.equal(drawn.has("w1"), false, "the larger is not changed");
  assert.equal(area(drawn.get("w2")), 50);
  assert.deepEqual(left.get("w2"), { area_m2: 50, pieces: 1, dropped_m2: 0 });
  // Wholly inside a larger outline, without a part tag: nothing left to draw, listed.
  const inside = clipOverlaps([large, building("w3", box(5, 5, 10, 10))]);
  assert.deepEqual([inside.drawn.get("w3"), inside.left.get("w3").pieces], [[], 0]);
  // Cut in two by the larger: two pieces.
  const across = clipOverlaps([large, building("w4", box(10, -5, 12, 25))]);
  assert.equal(across.left.get("w4").pieces, 2);
  // A sliver left along the larger's wall is dropped, its area said.
  const sliver = clipOverlaps([large, building("w5", box(39.999, 2, 50, 4))]);
  assert.ok(sliver.left.get("w5").dropped_m2 === 0 && sliver.left.get("w5").pieces === 1);
  const thin = clipOverlaps([large, building("w6", box(-0.004, 2, 1, 4))]);
  assert.ok(thin.left.get("w6").dropped_m2 <= CLIP_PIECE_MIN_M2 && thin.left.get("w6").dropped_m2 > 0, JSON.stringify(thin.left.get("w6")));
  // Three overlapping: each drawn footprint disjoint from every other.
  const trio = [building("w7", box(0, 0, 30, 30)), building("w8", box(20, 20, 40, 40)), building("w9", box(25, 0, 35, 45))];
  const t = clipOverlaps(trio);
  const shapes = trio.map((b) => t.drawn.get(b.key) ?? b.footprint);
  for (let i = 0; i < 3; i += 1) for (let j = i + 1; j < 3; j += 1) assert.ok(area(intersect(shapes[i], shapes[j])) < 1e-6, `${trio[i].key} and ${trio[j].key}`);
  assert.equal(t.clips.length, 3);
  // Equal areas: the later key is clipped.
  const twins = clipOverlaps([building("w11", box(0, 0, 10, 10)), building("w10", box(5, 0, 15, 10))]);
  assert.deepEqual(twins.clips.map((c) => [c.small, c.large]), [["w11", "w10"]]);
  // Touching along a wall: no overlap.
  assert.equal(clipOverlaps([building("w12", box(0, 0, 10, 10)), building("w13", box(10, 0, 20, 10))]).clips.length, 0);
});

test("a footprint a rule makes is cleaned for drawing: rounded, short chords and spikes dropped, corners kept; a ring that stays crossed refused", () => {
  // A square with a round join's chords along one side, a point 2 mm after a corner and a spike.
  const ring = [[0, 0], [5, 0.004], [10, 0], [10.002, 0], [10, 10], [5, 10], [5.0005, 10.2], [5.001, 10], [0, 10]];
  const { polygons, ok } = cleanPolygons([[ring]]);
  assert.ok(ok);
  assert.deepEqual(polygons, [[[[0, 0], [10, 0], [10, 10], [0, 10]]]]);
  near(area(polygons), 100, 1e-9, "no corner cut");
  // An acute corner (a 5° wedge 20 m long) is kept, however sharp.
  const wedge = [[0, 0], [20, 0], [20, 20 * Math.tan((5 * Math.PI) / 180)]];
  near(area(cleanPolygons([[wedge]]).polygons), area([[wedge]]), 0.01, "an acute corner kept");
  // Two squares the boolean library returns as one ring touching itself at a corner: split into two polygons.
  const pinched = cleanPolygons([[[[0, 0], [10, 0], [10, 10], [20, 10], [20, 20], [10, 20], [10, 10], [0, 10]]]]);
  assert.deepEqual([pinched.ok, pinched.polygons.length, area(pinched.polygons)], [true, 2, 200]);
  // A hole pinched to its outer ring at a point: refused (the game cannot cut it in), as is a hole touching another.
  assert.equal(cleanPolygons([[[[0, 0], [10, 0], [10, 10], [5, 10], [6, 8], [4, 8], [5, 10], [0, 10]]]]).ok, false);
  // (Holes turning against their outer ring, as the boolean library gives them.)
  assert.equal(cleanPolygons([[[[0, 0], [10, 0], [10, 10], [0, 10]], [[2, 2], [2, 4], [4, 4], [4, 2]], [[4, 4], [4, 6], [6, 6], [6, 4]]]]).ok, false);
  // A hole clear of its ring: kept.
  const yard = cleanPolygons([[[[0, 0], [10, 0], [10, 10], [0, 10]], [[2, 2], [2, 4], [4, 4], [4, 2]]]]);
  assert.deepEqual([yard.ok, yard.polygons[0].length, area(yard.polygons)], [true, 2, 96]);
  // A figure eight: not simple, refused.
  assert.equal(cleanPolygons([[[[0, 0], [10, 10], [10, 0], [0, 4]]]]).ok, false);
  assert.equal(CLEAN_M, 0.01);
});

test("a raised base by min_height (as given) or building:min_level (3 m a level, PROVISIONAL); the top as the height gives it", () => {
  const given = (tags) => buildingHeight(tags);
  const byHeight = raisedBase({ building: "yes", min_height: "8", height: "20" }, given({ height: "20" }));
  assert.deepEqual(byHeight, { base_m: 8, by: "min_height", provisional: false, height_m: 20, height_rule: "osm_height", note: null, drawable: true });
  const byLevel = raisedBase({ "building:min_level": "3", "building:levels": "5" }, given({ "building:levels": "5" }));
  assert.deepEqual([byLevel.base_m, byLevel.by, byLevel.provisional, byLevel.height_m, byLevel.note], [3 * METRES_PER_LEVEL, "building:min_level", true, 15, null]);
  // min_height wins over building:min_level.
  assert.equal(raisedBase({ min_height: "4", "building:min_level": "3" }, given({ height: "10" })).by, "min_height");
  // Levels not over the levels the base skips: read as standing on the base, said.
  const stood = raisedBase({ "building:min_level": "3", "building:levels": "3" }, given({ "building:levels": "3" }));
  assert.deepEqual([stood.base_m, stood.height_m, stood.drawable], [9, 18, true]);
  assert.match(stood.note, /read as the levels standing on its base/u);
  // No height: the default guess stood on the base, said.
  const guess = raisedBase({ min_height: "5" }, given({}));
  assert.equal(guess.height_m, 11);
  assert.match(guess.note, /default guess/u);
  // A height at or under its min_height: not drawable, listed.
  const under = raisedBase({ min_height: "10", height: "10.3" }, given({ height: "10.3" }));
  assert.equal(under.drawable, false);
  assert.ok(10.3 - 10 < RAISED_MIN_THICKNESS_M);
  assert.match(raisedText("w1", under, null), /not 0\.5 m over it: not drawn/u);
  // None, or 0: not raised.
  for (const tags of [{}, { min_height: "0" }, { "building:min_level": "0" }, { min_height: "x" }]) assert.equal(raisedBase(tags, given({})), null, JSON.stringify(tags));
  // The survey's measured roof is the top, as a height tag is.
  assert.equal(raisedBase({ min_height: "6" }, { height_m: 14.2, height_rule: "survey" }).height_m, 14.2);
  // Its sentence: the base, how it was found, and the ground rising past it.
  assert.match(raisedText("w2", byLevel, { base_elevation_m: 19, height_m: 6, ground_over_base_m: 1.25 }), /building:min_level × 3 m = 9 m \(PROVISIONAL: a storey's height nobody measured\): its underside at 19 m, its top at 25 m; open beneath; its outline's ground rises 1\.25 m over its underside/u);
});

test("far levels keep a raised building's base and top; another is lowered a tolerance, its top kept", () => {
  const plain = { footprint: box(1, 1, 5, 5), base_elevation_m: 1, height_m: 6 };
  const raised = { footprint: box(6, 6, 9, 9), base_elevation_m: 9, height_m: 6, raised: true };
  // Far levels: a raised record keeps its base and top; another is lowered a tolerance and its top kept.
  const level = { building_tolerance_m: 0, min_building_m2: 0, vertical_tolerance_m: 0.5 };
  assert.deepEqual(farBuilding(raised, level), { footprint: raised.footprint, base_elevation_m: 9, height_m: 6 });
  assert.deepEqual(farBuilding(plain, level), { footprint: plain.footprint, base_elevation_m: 0.5, height_m: 6.5 });
});

test("base tags the one metres parser cannot read are listed (a min_height in feet), and draw no base", () => {
  assert.deepEqual(unreadBaseTags({ min_height: "20 ft", "building:min_level": "2" }), [{ tag: "min_height", value: "20 ft" }]);
  assert.deepEqual(unreadBaseTags({ "building:min_level": "two" }), [{ tag: "building:min_level", value: "two" }]);
  assert.deepEqual(unreadBaseTags({ min_height: "8 m" }), []);
  assert.equal(raisedBase({ min_height: "20 ft" }, buildingHeight({})), null);
  // The one parser: classify.mjs's, as the height tag is read.
  assert.equal(parseMetres("12.5 m"), 12.5);
  // Feet and inches the map's way are read; other spellings of feet, inches of 12 or more, and nothing at all are not.
  for (const [value, metres] of [["40'", 12.192], ["12'6\"", 3.81], ["0'6\"", 0.1524], ["20 ft", null], ["12'6", null], ["12'99\"", null], ["12'12\"", null], ["0'", null], ["0'0\"", null]]) {
    assert.equal(parseMetres(value), metres, `parseMetres("${value}"): ${parseMetres(value)}, not ${metres}`);
  }
  // A building's height and min_height in feet: read, the height as the map's own, the base raised.
  assert.deepEqual(buildingHeight({ height: "40'" }), { height_m: 12.192, height_rule: "osm_height" }, "building height=40': not read as 12.192 m");
  assert.equal(raisedBase({ min_height: "10'" }, buildingHeight({ height: "40'" }))?.base_m, 3.048, "building min_height=10': not read as a 3.048 m base");
  // Malformed feet: not read, listed.
  assert.deepEqual(unreadBaseTags({ min_height: "12'99\"" }), [{ tag: "min_height", value: "12'99\"" }], "building min_height=12'99\": not listed as not read");
});

// --- End to end, on the synthetic world-tree place ---------------------------

const run = (script, args) => new Promise((done) => {
  execFile(process.execPath, [fileURLToPath(new URL(`../pipeline/${script}`, import.meta.url)), ...args], { maxBuffer: 64 * 2 ** 20 }, (error, stdout, stderr) => done({ code: error ? error.code : 0, output: `${stdout}${stderr}` }));
});
const readJson = (path) => JSON.parse(readFileSync(path, "utf8"));
// Every tile of a tile level (T0 … T2) in a build's world tree (tests/reader.mjs), its
// buildings as the old records were: base_elevation_m and height_m (base to top).
const tilesOf = (out, T) => treeTiles(out, { T, projection: PROJECTION }).map((t) => ({ ...t, buildings: t.buildings.map((x) => ({ ...x, base_elevation_m: x.base_m, height_m: x.top_m - x.base_m })) }));
// A tile building's plan box [x0, y0, x1, y1] (east, north) and area.
const planBox = (b) => {
  const pts = b.rings[0].map(([x, z]) => [x, -z]);
  return [Math.min(...pts.map((p) => p[0])), Math.min(...pts.map((p) => p[1])), Math.max(...pts.map((p) => p[0])), Math.max(...pts.map((p) => p[1]))].map((v) => Math.round(v * 1000) / 1000);
};
const planArea = (b) => area([b.rings.map((r) => r.map(([x, z]) => [x, -z]))]);
// Whether a tile building's plan box is this one, within 5 cm (the map's points are degrees to 7 places).
const isBox = (b, want) => planBox(b).every((v, k) => Math.abs(v - want[k]) < 0.05);

test("end to end: the part drawn as its building's part, the overlap clipped, the raised bases drawn open beneath, a base in feet listed, each in todo.json", { timeout: 300_000 }, async () => {
  const dir = temporaryDir();
  const { place } = writeWorldPlace(join(dir, "a"), { buildingRules: true });
  const out = join(dir, "a", "out");
  const built = await run("build-slice.mjs", [place, out, "--grade", `--start=${EAST_CELL}`]);
  const todo = readJson(join(out, "todo.json"));
  assert.ok(todo.buildings, built.output.slice(-2000));
  // The two raised bases drawn stand alone, nothing under them and nothing beside them: they would float, and
  // fail the build, each said (rests-on.mjs, PHP-317); nothing else fails it.
  assert.equal(built.code, 1, built.output.slice(-2000));
  assert.deepEqual([...built.output.matchAll(/fails the build: the building (w\d+): a box drawn .* rests on nothing/gu)].map((m) => m[1]), ["w94", "w96"]);
  assert.match(built.output, /the build fails: 2 reasons/u);
  const b = todo.buildings;
  // (Areas to the square metre: the map's points are degrees to 7 places.)
  const m2 = (v) => Math.round(v);
  assert.deepEqual(b.parts.map((p) => [p.key, p.parts.map((x) => [x.key, x.lo_m, x.hi_m]), p.bands.map((x) => [x.lo_m, x.hi_m, m2(x.area_m2)])]), [["w90", [["w91", 0, 60]], [[0, 30, 900], [30, 60, 100]]]]);
  assert.deepEqual(b.overlaps_clipped.map((c) => [c.small, c.large, m2(c.area_m2)]), [["w93", "w92", 50]]);
  assert.deepEqual(b.clipped.map((c) => [c.key, m2(c.area_m2), c.pieces]), [["w93", 100, 1]]);
  assert.deepEqual(b.raised.map((r) => [r.key, r.by, r.base_m, r.provisional, r.height_m, r.drawn]),
    [["w94", "building:min_level", 6, true, 12, true], ["w96", "min_height", 8, false, 20, true], ["w97", "min_height", 10, false, 10.2, false]]);
  assert.deepEqual([b.counts.buildings_in_parts, b.counts.parts_drawn, b.counts.overlaps_clipped, b.counts.clipped_to_nothing, b.counts.unread_bases, b.counts.raised, b.counts.raised_provisional, b.counts.raised_not_drawn], [1, 1, 1, 0, 1, 3, 1, 1]);
  assert.match(built.output, /buildings' rules \(todo\.json buildings\): 1 overlaps clipped \(0 buildings left with nothing to draw\); 3 on a raised base \(1 by building:min_level × 3 m, PROVISIONAL; 1 not drawn\); 1 base tags not read as metres/u);
  assert.deepEqual(b.unread_bases.map((u) => [u.key, u.tag, u.value]), [["w98", "min_height", "20 ft"]]);
  assert.match(built.output, /  w98: its min_height=20 ft cannot be read as metres: drawn as if it had none/u);
  // The underside: the outline's lowest ground plus the base.
  const w94 = b.raised.find((r) => r.key === "w94");
  near(w94.underside_m, plane(110, 110) + 6, 0.05, "w94's underside");
  near(w94.top_m - w94.underside_m, 6, 0.05, "w94 6 m thick");
  for (const T of [0, 1, 2]) {
    const tag = `T${T}`;
    const tiles = tilesOf(out, T);
    const all = tiles.flatMap((t) => t.buildings);
    // The part: drawn as w90's upper band, from w90's top at 30 m to 60 m over its foot, on w90's box.
    const tower = all.filter((x) => isBox(x, [40, 110, 50, 120]));
    assert.equal(tower.length, 1, `${tag}: the part`);
    const podium = all.find((x) => isBox(x, [30, 100, 60, 130]));
    near(tower[0].base_elevation_m, podium.base_elevation_m + podium.height_m, 0.001, `${tag}: the part on its building`);
    // The overlap: w93 drawn as its outline less w92 (100 m²); no two buildings overlap.
    const w93 = all.filter((x) => isBox(x, [90, 105, 100, 115]));
    assert.equal(w93.length, 1, tag);
    near(planArea(w93[0]), 100, 0.2, `${tag}: w93 clipped`);
    for (let i = 0; i < all.length; i += 1) for (let j = i + 1; j < all.length; j += 1) {
      // (Boxes one above the other share no volume: a building's bands.)
      if (Math.min(all[i].base_elevation_m + all[i].height_m, all[j].base_elevation_m + all[j].height_m) <= Math.max(all[i].base_elevation_m, all[j].base_elevation_m) + 1e-6) continue;
      const [p, q] = [all[i], all[j]].map((x) => [x.rings.map((r) => r.map(([px, z]) => [px, -z]))]);
      assert.ok(area(intersect(p, q)) < 1e-3, `${tag}: ${planBox(all[i])} and ${planBox(all[j])} overlap`);
    }
    // The raised ones: at their base, metres over their ground; w97 not drawn.
    const over = (x) => x.base_elevation_m > plane(...planBox(x).slice(0, 2)) + 1;
    const raised = all.filter(over).filter((x) => !isBox(x, [40, 110, 50, 120]));
    assert.equal(raised.length, 2, tag);
    assert.ok(raised.some((x) => isBox(x, [110, 110, 120, 126])) && raised.some((x) => isBox(x, [130, 130, 140, 140])), tag);
    const bridge = raised.find((x) => isBox(x, [110, 110, 120, 126]));
    near(bridge.base_elevation_m, w94.underside_m, 0.002, `${tag}: w94's base`);
    assert.ok(!all.some((x) => isBox(x, [150, 130, 156, 136])), `${tag}: w97 drawn`);
  }
  // The street under the bridge building is drawn.
  const under = (tri, [x, n]) => {
    const s3 = tri.points.map(([px, , pz], k) => {
      const [qx, , qz] = tri.points[(k + 1) % 3];
      return (qx - px) * (-n - pz) - (qz - pz) * (x - px);
    });
    return s3.every((v) => v >= 0) || s3.every((v) => v <= 0);
  };
  const keys = tilesOf(out, 0).flatMap((t) => t.triangles.filter((tri) => !tri.skirt && under(tri, [115, 118])).map((tri) => tri.key));
  assert.deepEqual([...new Set(keys)], ["road:vehicle"]);
});
