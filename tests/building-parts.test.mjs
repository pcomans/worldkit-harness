// A building drawn in parts (pipeline/lib/building-parts.mjs; docs/SHAPES.md,
// Buildings: parts, overlaps and raised bases): each member's span from the
// map's tags, the building cut into height bands, and the bands' boxes at
// each level, stacked to the millimetre. On made-up outlines.

import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

import { ROOF_POST_M, ROOF_POST_SPACING_M, ROOF_SLAB_M, SLIVER_M, bandBoxes, buildingsInParts, heightState, outlineRest, partSpan, polysOf, roofPosts, roofSpan, stackBands } from "../pipeline/lib/building-parts.mjs";
import { intersect } from "../pipeline/lib/booleans.mjs";
import { area, pointInMultiPolygon } from "../pipeline/lib/geometry.mjs";
import { farBuilding } from "../pipeline/lib/far-levels.mjs";
import { deckSurface } from "../pipeline/lib/pier-decks.mjs";
import { LEVELS } from "../pipeline/lib/slice.mjs";
import { tileStage } from "../pipeline/lib/tile-meshes.mjs";
import { unpaintedNearBoxes } from "../pipeline/steps/near-boxes.mjs";
import { treeTiles } from "./reader.mjs";
import { EAST_CELL, PART_WAYS, PROJECTION, writeWorldPlace } from "./fixtures/world-place.mjs";
import { temporaryDir } from "./helpers.mjs";

const box = (x0, y0, x1, y1) => [[[[x0, y0], [x1, y0], [x1, y1], [x0, y1]]]];
const near = (a, b, tol, why = "") => assert.ok(Math.abs(a - b) <= tol, `${why}: ${a}, not ${b}`);
const member = (key, plan, lo_m, hi_m) => ({ key, plan, lo_m, hi_m });
// A band as [lo, hi, its plan's area].
const shape = (bands) => bands.map((b) => [b.lo_m, b.hi_m, Math.round(area(b.plan) * 1000) / 1000]);

test("a part's span: its height, levels and min height as a building's are read; with no height of its own, its outline's top, said", () => {
  assert.deepEqual(partSpan({ "building:part": "yes", height: "30" }, 12), { lo_m: 0, hi_m: 30, by: "osm_height", note: null, drawable: true });
  assert.deepEqual(partSpan({ "building:part": "yes", "building:levels": "4" }, 12), { lo_m: 0, hi_m: 12, by: "osm_levels", note: null, drawable: true });
  // A min height, as given; building:min_level × 3 m, provisional; levels not over the levels it skips read as standing on it.
  assert.deepEqual(partSpan({ "building:part": "yes", min_height: "30", height: "45" }, 12), { lo_m: 30, hi_m: 45, by: "osm_height", note: null, drawable: true });
  const levels = partSpan({ "building:part": "yes", "building:min_level": "2", "building:levels": "2" }, 12);
  assert.deepEqual([levels.lo_m, levels.hi_m, levels.drawable], [6, 12, true]);
  assert.match(levels.note, /PROVISIONAL/u);
  // No height, no levels: the outline's top, never a guess; said.
  const bare = partSpan({ "building:part": "yes" }, 9.5);
  assert.deepEqual([bare.lo_m, bare.hi_m, bare.by], [0, 9.5, "outline"]);
  assert.match(bare.note, /no height of its own: drawn at its building's top \(9\.5 m\)/u);
  // Its building's top itself the default guess: inherited, said invented.
  const guess = partSpan({ "building:part": "yes" }, 6, "default");
  assert.deepEqual([guess.hi_m, guess.by, heightState(guess.by), heightState("osm_levels"), heightState("default")], [6, "outline_guess", "invented", "measured", "invented"]);
  assert.match(guess.note, /itself the default guess .*INVENTED/u);
  // Its top not 0.5 m over its base: not drawn.
  assert.equal(partSpan({ "building:part": "yes", min_height: "10" }, 10.2).drawable, false);
});

test("a roof (building=roof, building:part=roof) is a slab of ROOF_SLAB_M under its top; with no height, not drawn (no guess)", () => {
  assert.equal(ROOF_SLAB_M, 0.3);
  assert.deepEqual(roofSpan({ height: "4" }), { lo_m: 3.7, hi_m: 4, by: "osm_height", drawable: true, note: null });
  // Its min height does not make it thicker.
  assert.deepEqual([roofSpan({ height: "4", min_height: "2" }).lo_m], [3.7]);
  // A measured top (the survey's, where the build takes it for the outline) is used as a height tag is.
  assert.deepEqual(roofSpan({}, { height_m: 5.2, height_rule: "survey" }).hi_m, 5.2);
  const none = roofSpan({});
  assert.equal(none.drawable, false);
  assert.match(none.note, /no height in the map/u);
});

test("a roof stands on a row of posts: ROOF_POST_M square, along its long axis through its middle, at most ROOF_POST_SPACING_M apart, each wholly under it", () => {
  assert.deepEqual([ROOF_POST_M, ROOF_POST_SPACING_M], [0.4, 8]);
  const middle = (post) => [Math.round(post[0].reduce((s, p) => s + p[0], 0) / post[0].length * 1000) / 1000, Math.round(post[0].reduce((s, p) => s + p[1], 0) / post[0].length * 1000) / 1000];
  // 16 by 10, its long axis east-west: two posts 8 m apart, 4 m in from each end, on the middle line.
  const plain = roofPosts(box(0, 0, 16, 10));
  assert.deepEqual(plain.posts.map(middle), [[4, 5], [12, 5]]);
  assert.equal(plain.bare, 0);
  for (const post of plain.posts) {
    near(area([post]), ROOF_POST_M ** 2, 1e-9, "a post's area");
    near(area(intersect([post], box(0, 0, 16, 10))), ROOF_POST_M ** 2, 1e-9, "a post wholly under its roof");
  }
  // 20 by 3, turned 30 degrees: three posts (20 / 8 rounded up), 20 / 3 m apart, along the turned axis.
  const [c, s] = [Math.cos(Math.PI / 6), Math.sin(Math.PI / 6)];
  const turn = ([x, y]) => [100 + x * c - y * s, 50 + x * s + y * c];
  const turned = roofPosts([[[[-10, -1.5], [10, -1.5], [10, 1.5], [-10, 1.5]].map(turn)]]);
  const want = [-20 / 3, 0, 20 / 3].map((t) => turn([t, 0]));
  assert.equal(turned.posts.length, 3);
  turned.posts.map(middle).forEach((m, k) => { near(m[0], want[k][0], 1e-3, `post ${k} east`); near(m[1], want[k][1], 1e-3, `post ${k} north`); });
  // A small roof: one post in its middle.
  assert.deepEqual(roofPosts(box(0, 0, 2, 2)).posts.map(middle), [[1, 1]]);
  // A roof of two polygons: a row under each.
  assert.equal(roofPosts([...box(0, 0, 16, 4), ...box(30, 0, 34, 4)]).posts.length, 3);
  // A roof over a drawn way (a passage's opening, 4 m wide, along its length): its posts stand either side of
  // the way, a row under each strip left, none in it; the slab is not bare.
  const over = roofPosts(box(0, 0, 16, 10), box(-1, 3, 17, 7));
  assert.deepEqual(over.posts.map(middle).sort((a, b) => a[1] - b[1] || a[0] - b[0]), [[4, 1.5], [12, 1.5], [4, 8.5], [12, 8.5]]);
  assert.equal(over.bare, 0);
  assert.ok(over.posts.every((post) => area(intersect([post], box(-1, 3, 17, 7))) === 0), "a post in the way");
  // A way across the whole of a small roof: no post fits beside it: bare.
  assert.deepEqual([roofPosts(box(0, 0, 4, 4), box(-1, 0.1, 5, 3.9)).posts.length, roofPosts(box(0, 0, 4, 4), box(-1, 0.1, 5, 3.9)).bare], [0, 1]);
  // A ring of roof round an open middle: its middle line runs through the hole, no post fits under it: bare (not drawn by the caller, said).
  const ring = [[[[0, 0], [10, 0], [10, 10], [0, 10]], [[0.5, 0.5], [0.5, 9.5], [9.5, 9.5], [9.5, 0.5]]]];
  assert.deepEqual([roofPosts(ring).posts.length, roofPosts(ring).bare], [0, 1]);
});

test("a mapped part can occupy the whole roof outline without leaving a second slab", () => {
  const footprint = box(0, 0, 12, 8);
  const feature = { source_key: "w1", tags: { building: "roof", height: "5" } };
  const part = { source_key: "w2", tags: { "building:part": "yes", height: "7" } };
  for (const width of [12, 11.95, 9]) {
    const plan = box(0, 0, width, 8);
    const { bandsOf, listed } = buildingsInParts({
      buildings: [{ feature, footprint, drawn: footprint }], clip: footprint,
      partsOf: new Map([["w2", { host: "w1" }]]),
      partShapes: new Map([["w2", { feature: part, footprint: plan }]]),
      boxOf: new Map([["w1", { base_elevation_m: 0, height_m: 5 }]]), footOf: new Map([["w1", 0]]), highOf: new Map([["w1", 0]]),
      takenOf: new Map([["w1", { height_m: 5, height_rule: "osm_height" }]]), raisedOf: new Map(),
      surfaceOf: () => deckSurface({ top: 0 }),
      ribbonsUnder: (polygon) => {
        assert.ok(polygon.length, "only look for roads where a roof slab remains");
        return [];
      },
    });
    const [roof] = listed.roofs;
    assert.equal(listed.counts.parts_drawn, 1);
    assert.equal(listed.counts.refused, 0);
    if (width === 9) {
      assert.equal(roof.drawn, true);
      assert.ok(roof.posts.count > 0);
    } else {
      assert.equal(roof.drawn, false);
      assert.match(roof.note, /no slab remains/);
      assert.equal(roof.posts, undefined);
      assert.deepEqual(shape(bandsOf.get("w1").bands), [[0, 7, width * 8]]);
    }
  }
});

test("a roof reaching past the pier it stands on has its posts on the pier only, none over the water", () => {
  // A roof 32 m long, the pier under its first 20 m: the row is laid out on the pier's part of it.
  const roof = box(0, 0, 32, 4);
  const pier = box(-5, -5, 20, 9);
  const feature = { source_key: "w1", tags: { building: "roof", height: "4" } };
  const { bandsOf, listed } = buildingsInParts({
    decks: [{ key: "w2", area: pier, box: { min_x: -5, min_y: -5, max_x: 20, max_y: 9 }, top: 1.5 }],
    buildings: [{ feature, footprint: roof, drawn: roof }], partsOf: new Map(), partShapes: new Map(),
    boxOf: new Map([["w1", { base_elevation_m: 1.5, height_m: 4 }]]), footOf: new Map([["w1", 1.5]]), highOf: new Map([["w1", 1.5]]),
    takenOf: new Map([["w1", { height_m: 4, height_rule: "osm_height" }]]), raisedOf: new Map(), clip: roof,
  });
  const [posts, slab] = bandsOf.get("w1").bands;
  assert.equal(posts.plan.length, 3);
  for (const post of posts.plan) near(area(intersect([post], pier)), ROOF_POST_M ** 2, 1e-6, "a post wholly on the pier");
  near(area(slab.plan), 128, 1e-6, "the slab keeps its whole outline");
  assert.equal(listed.roofs[0].posts.count, 3);
  // A pier too narrow for a post: the polygon is bare (not drawn by the caller, said).
  assert.deepEqual([roofPosts(roof, [], box(-1, 0, 0.1, 4)).posts.length, roofPosts(roof, [], box(-1, 0, 0.1, 4)).bare], [0, 1]);
});

test("a roof's posts stand from the ground to its slab's underside, one band under the slab's own", () => {
  const roof = box(0, 0, 16, 10);
  const bands = stackBands([member("roof", roof, 3.7, 4), member("roof:posts", roofPosts(roof).posts, 0, 3.7)], roof);
  assert.deepEqual(shape(bands), [[0, 3.7, 0.32], [3.7, 4, 160]]);
  // At every level the posts' top is the slab's base, to the millimetre, and the posts start a tolerance under the foot.
  for (const tolerance of [0.03, 0.15, 1.6]) {
    const boxes = bandBoxes(bands, 4.567, tolerance);
    const posts = boxes.filter((b) => b.band === 0);
    const [slab] = boxes.filter((b) => b.band === 1);
    assert.equal(posts.length, 2);
    for (const p of posts) {
      assert.equal(Math.round((p.base_elevation_m + p.height_m) * 1000), Math.round(slab.base_elevation_m * 1000), `${tolerance}: a post's top is the slab's base`);
      assert.equal(Math.round(p.base_elevation_m * 1000), Math.round((4.567 - tolerance) * 1000), `${tolerance}: a post from a tolerance under the foot`);
    }
  }
});

test("bands: a stack of parts with min heights; an outline half covered by a taller part; a tower nested from the ground; the outline replaced where parts cover it", () => {
  // Stacked: a podium 12 m, a tower base 0-30 at its west side, two stages on it by min heights.
  const outline = box(30, 100, 60, 130);
  const stack = stackBands([
    member("outline", outline, 0, 12),
    member("base", box(30, 110, 40, 120), 0, 30),
    member("stage", box(32, 112, 38, 118), 30, 45),
    member("top", box(34, 114, 36, 116), 45, 60),
  ], outline);
  assert.deepEqual(shape(stack), [[0, 12, 900], [12, 30, 100], [30, 45, 36], [45, 60, 4]]);
  // Half covered by a taller part: the other half keeps the outline's height.
  const half = stackBands([member("outline", box(70, 100, 90, 110), 0, 8), member("part", box(70, 100, 80, 110), 0, 20)], box(70, 100, 90, 110));
  assert.deepEqual(shape(half), [[0, 8, 200], [8, 20, 100]]);
  // Nested from the ground (each part inside the one below, all from 0), one covering the whole outline at 16.1 m,
  // over an outline of 15 m: the outline's own 15 m is drawn nowhere.
  const whole = box(0, 0, 50, 20);
  const nested = stackBands([member("outline", [], 0, 15), member("all", whole, 0, 16.1), member("t1", box(0, 0, 12, 12), 0, 43.5), member("t2", box(1, 1, 11, 11), 0, 50.5)], whole);
  assert.deepEqual(shape(nested), [[0, 16.1, 1000], [16.1, 43.5, 144], [43.5, 50.5, 100]]);
  // Two parts stacked on one plan (0-20, 20-40): one band, no face between them.
  const same = stackBands([member("a", box(0, 0, 10, 10), 0, 20), member("b", box(0, 0, 10, 10), 20, 40)], box(0, 0, 10, 10));
  assert.deepEqual(shape(same), [[0, 40, 100]]);
  // A part raised over nothing (an arcade's upper floors, open below 5 m): the band below it does not reach under it.
  const arcade = stackBands([member("outline", box(0, 0, 10, 10), 0, 10), member("upper", box(10, 0, 20, 10), 5, 10)], box(0, 0, 20, 10));
  assert.deepEqual(shape(arcade), [[0, 5, 100], [5, 10, 200]]);
  // A part reaching past its outline (inside by 99 %) is drawn only inside it.
  const past = stackBands([member("outline", box(0, 0, 10, 10), 0, 5), member("p", box(5, 0, 10.05, 10), 0, 9)], box(0, 0, 10, 10));
  assert.deepEqual(shape(past), [[0, 5, 100], [5, 9, 50]]);
  // Every band's plan lies inside the outline and no two bands share a height.
  for (const bands of [stack, half, nested, same, arcade, past]) for (let k = 1; k < bands.length; k += 1) assert.ok(bands[k].lo_m >= bands[k - 1].hi_m);
});

test("an outline less its parts: a piece narrower than SLIVER_M (where the map's parts and outline do not quite meet) not drawn, its area said; a narrow wing kept", () => {
  assert.equal(SLIVER_M, 0.5);
  // A part 5 cm short of the outline's east wall: the strip left is not drawn.
  const strip = outlineRest(box(0, 0, 20, 10), [box(0, 0, 19.95, 10)]);
  assert.deepEqual([strip.polygons.length, strip.slivers_m2, strip.ok], [0, 0.5, true]);
  // A wing 0.6 m wide left beside the part is drawn.
  const wing = outlineRest(box(0, 0, 20, 10), [box(0, 0, 19.4, 10)]);
  assert.deepEqual([Math.round(area(wing.polygons) * 1000) / 1000, wing.slivers_m2], [6, 0]);
  // No parts: the outline as drawn.
  const whole = box(0, 0, 5, 5);
  assert.equal(outlineRest(whole, []).polygons, whole);
});

test("a low U-shaped member leaves a hole in the higher band even when its centroid lies outside the building", () => {
  const u = (d) => [[[
    [d, d], [30 - d, d], [30 - d, 30 - d], [20 + d, 30 - d],
    [20 + d, 10 - d], [10 - d, 10 - d], [10 - d, 30 - d], [d, 30 - d],
  ]]];
  const outline = u(0), low = u(2);
  const rest = outlineRest(outline, [low]);
  assert.equal(area(rest.polygons), 304);
  assert.equal(area(intersect(low, rest.polygons)), 0);
  const bands = stackBands([member("outline", rest.polygons, 0, 12), member("low", low, 0, 4)], outline);
  assert.deepEqual(shape(bands), [[0, 4, 700], [4, 12, 304]]);
});

test("a band's boxes at a level stack to the millimetre: each top is the next base, in the tiles' whole decimetres, the lowest from a tolerance under the foot", () => {
  const bands = [{ lo_m: 0, hi_m: 16.1, plan: box(0, 0, 50, 20) }, { lo_m: 16.1, hi_m: 43.5, plan: box(0, 0, 12, 12) }, { lo_m: 43.5, hi_m: 50.53, plan: box(1, 1, 11, 11) }, { lo_m: 60, hi_m: 60.3, plan: box(2, 2, 4, 4) }];
  for (const tolerance of [0.01, 0.03, 0.15, 0.4, 0.8, 1.6]) {
    const boxes = bandBoxes(bands, 21.234, tolerance);
    const mm = (v) => Math.round(v * 1000);
    // As the tiles store them: base in millimetres, height in decimetres.
    const stored = boxes.map((b) => ({ base: mm(b.base_elevation_m), top: mm(b.base_elevation_m) + Math.round(b.height_m * 10) * 100 }));
    near(stored[0].base, mm(21.234 - tolerance), 0, `${tolerance}: the foot lowered by the tolerance`);
    for (let k = 1; k < 3; k += 1) assert.equal(stored[k].base, stored[k - 1].top, `${tolerance}: band ${k} stands on band ${k - 1}`);
    // Each boundary within 5 cm of where the map puts it; a band apart from the others (a raised roof slab) keeps its own base.
    for (const [k, z] of [[0, 16.1], [1, 43.5], [2, 50.53], [3, 60.3]]) near(stored[k].top, mm(21.234 + z), 50, `${tolerance}: band ${k}'s top`);
    near(stored[3].base, mm(21.234 + 60), 50, `${tolerance}: the slab's base`);
    // One box a polygon of its band's plan.
    assert.deepEqual(boxes.map((b) => [b.band, b.footprint]), bands.map((b, k) => [k, b.plan[0] ? [b.plan[0]] : null]));
  }
  // A band thinner than the tiles' decimetre once rounded is left out, never drawn upside down.
  const thin = bandBoxes([{ lo_m: 0, hi_m: 10, plan: box(0, 0, 5, 5) }, { lo_m: 10, hi_m: 10.02, plan: box(1, 1, 2, 2) }], 0, 0);
  assert.equal(thin.length, 1);
});

// --- End to end, on the synthetic world-tree place ---------------------------

const run = (script, args) => new Promise((done) => {
  execFile(process.execPath, [fileURLToPath(new URL(`../pipeline/${script}`, import.meta.url)), ...args], { maxBuffer: 64 * 2 ** 20 }, (error, stdout, stderr) => done({ code: error ? error.code : 0, output: `${stdout}${stderr}` }));
});
const readJson = (path) => JSON.parse(readFileSync(path, "utf8"));
// Every tile of a tile level (T0 to T4) in a build's world tree (tests/reader.mjs): [{ file (its id), buildings }].
const tilesOf = (out, level) => treeTiles(out, { T: level, projection: PROJECTION }).map((t) => ({ ...t, file: t.id }));
const recordOf = (b, file) => {
  const plan = [b.rings.map((r) => r.map(([x, z]) => [x, -z]))];
  const pts = plan[0][0];
  return { file, plan, box: [Math.min(...pts.map((p) => p[0])), Math.min(...pts.map((p) => p[1])), Math.max(...pts.map((p) => p[0])), Math.max(...pts.map((p) => p[1]))], m2: area(plan),
    base_mm: Math.round(b.base_m * 1000), top_mm: Math.round(b.top_m * 1000) };
};
// The records lying inside a plan box (within 5 cm: the map's points are degrees to 7 places).
const within = (records, [x0, y0, x1, y1]) => records.filter((r) => r.box[0] > x0 - 0.05 && r.box[1] > y0 - 0.05 && r.box[2] < x1 + 0.05 && r.box[3] < y1 + 0.05);

test("end to end: a building in parts drawn as its parts in bands at every level, the canopy a slab on posts, the cell border crossed whole, nothing drawn twice; two builds the same bytes", { timeout: 600_000 }, async () => {
  const dir = temporaryDir();
  const { place } = writeWorldPlace(join(dir, "a"), { buildingParts: true });
  const outs = [join(dir, "a", "out"), join(dir, "a", "again")];
  const outputs = [];
  for (const out of outs) {
    const built = await run("build-slice.mjs", [place, out, "--grade", `--start=${EAST_CELL}`]);
    assert.equal(built.code, 0, built.output.slice(-3000));
    outputs.push(built.output);
  }
  const [out] = outs;
  // Every box drawn rests on something (rests-on.mjs): the roofs over ways on their posts too.
  assert.match(outputs[0], /drawn building boxes resting on nothing at level 0 \(rests-on\.mjs; each fails the build\): 0\n/u);
  const b = readJson(join(out, "todo.json")).buildings;
  const parts = new Map(b.parts.map((p) => [p.key, p]));
  // The lists: each building in parts, its bands; the part with no height at its building's top; the roofs; the part of no building.
  assert.deepEqual(b.parts.map((p) => p.key), ["w130", "w135", "w138", "w140", "w163", "w175", "w180"]);
  const bands = (key) => parts.get(key).bands.map((x) => [x.lo_m, x.hi_m, Math.round(x.area_m2)]);
  // (The low wing w134 replaces the podium's 12 m in its corner.)
  assert.deepEqual(bands("w130"), [[0, 4, 900], [4, 12, 800], [12, 30, 100], [30, 45, 36], [45, 60, 4]]);
  assert.deepEqual(bands("w135"), [[0, 8, 200], [8, 20, 100]]);
  assert.deepEqual(bands("w138"), [[0, 9, 180]]);
  assert.deepEqual(bands("w140"), [[0, 10, 600], [10, 25, 168]]);
  // Two parts tagged building=* too on one footprint (their keys under their outline's): both its parts, drawn
  // (0-20 and 10-25 m: one band to 25 m), each 0.5 % outside the outline and drawn inside it, said.
  assert.deepEqual(bands("w163"), [[0, 8, 150], [8, 25, 80]]);
  assert.deepEqual(parts.get("w163").parts.map((p) => [p.key, p.lo_m, p.hi_m, p.drawn, Math.round(p.outside_m2 * 10) / 10]), [["w160", 0, 20, true, 0.4], ["w161", 10, 25, true, 0.4]]);
  // Two towers and a bridge between them from 10 to 14 m: open beneath it.
  assert.deepEqual(bands("w175"), [[0, 10, 120], [10, 14, 200], [14, 20, 120]]);
  const w139 = parts.get("w138").parts[0];
  assert.deepEqual([w139.key, w139.by, w139.hi_m, w139.drawn, w139.height_state], ["w139", "outline", 9, true, "measured"]);
  assert.match(w139.note, /no height of its own/u);
  // A part with no height in a building with none: the default guess inherited, said INVENTED, as its building's is.
  const w181 = parts.get("w180").parts[0];
  assert.deepEqual([w181.key, w181.by, w181.hi_m, w181.height_state, parts.get("w180").outline.height_state], ["w181", "outline_guess", 6, "invented", "invented"]);
  assert.match(w181.note, /itself the default guess .*INVENTED/u);
  assert.deepEqual(b.roofs.map((r) => [r.key, r.drawn, r.top_m == null ? null : Math.round((r.top_m - r.underside_m) * 1000)]), [["w150", true, 300], ["w152", false, null], ["w153", false, 300], ["w190", true, 300], ["w192", true, 300]]);
  assert.match(b.roofs[2].note, /at or under the highest ground of its outline .*buried, not drawn/u);
  // The canopy stands on posts the build invents (no post is in the map), said so in its entry.
  assert.deepEqual(b.roofs[0].posts, { count: 2, side_m: ROOF_POST_M, spacing_m: ROOF_POST_SPACING_M, state: "invented" });
  assert.match(b.roofs[0].text, /on 2 posts .*INVENTED/u);
  assert.equal(b.roofs[1].posts, undefined);
  // The roofs over ways: a row of posts each side of the way, clear of its drawn ribbon (2 m for the
  // footway, 4 m for the service way), along each piece's long axis: 4 posts each.
  assert.deepEqual([b.roofs[3].posts?.count, b.roofs[4].posts?.count], [4, 4]);
  assert.equal(b.counts.roof_posts, 10);
  // A roof over a building passage is not opened: each of its pieces listed not cut, open beneath.
  const roofOpenings = readJson(join(out, "todo.json")).passages.openings.filter((o) => o.building === "w190");
  assert.deepEqual(roofOpenings.map((o) => [o.way, o.cut, o.pieces > 0]), [["w191", 0, true]]);
  assert.deepEqual(Object.entries(roofOpenings[0].not_cut).map(([why, n]) => [why.match(/a roof \(building=roof\) is open beneath/u) != null, n]), [[true, roofOpenings[0].pieces]]);
  assert.deepEqual(b.lone_parts.map((p) => [p.key, p.overlaps ?? null]), [["w157", null], ["w158", "w155"]]);
  assert.match(b.lone_parts[1].text, /lies 2 % outside the outline of w155/u);
  assert.deepEqual([b.counts.parts_no_height, b.counts.parts_invented, b.counts.parts_outside], [2, 1, 2]);
  // None vanishes: every polygon tagged building:part the map holds is listed, as a building's part (drawn, or
  // with why not) or as a part of no building; every part listed as drawn stands at its own heights in the
  // level-0 tiles, from its base to its top with no gap (below).
  const listedParts = new Set([...b.parts.flatMap((x) => x.parts.map((q) => q.key)), ...b.lone_parts.map((q) => q.key), ...b.parts_refused.flatMap((x) => x.parts)]);
  assert.deepEqual(PART_WAYS.filter((w) => w.tags["building:part"]).map((w) => `w${w.id}`).filter((k) => !listedParts.has(k)), [], "parts the lists do not name");
  for (const q of b.parts.flatMap((x) => x.parts)) if (!q.drawn) assert.ok(q.note, `${q.key}: not drawn and no reason`);
  const foot = (key) => Math.round((parts.get(key)?.foot_m ?? 0) * 1000);
  for (let level = 0; level <= 4; level += 1) {
    const tiles = tilesOf(out, level);
    const all = tiles.flatMap((t) => t.buildings.map((x) => recordOf(x, t.file)));
    const tol = Math.round([0.03, 0.15, 0.4, 0.8, 1.6][level] * 1000);
    // Bands stand on one another to the millimetre, their tops within 5 cm of the map's heights over the foot.
    const stack = (key, outline, want) => {
      const got = within(all, outline).sort((p, q) => p.base_mm - q.base_mm);
      // Areas to the tiles' quantization: a point may lie half a step off, a step of a tile level's
      // width (grown by a tile each side) over 65535: at most 3 · 58 m · 2^T / 65535 here (latitude 40°).
      const step = (3 * 58 * 2 ** level) / 65535;
      assert.equal(got.length, want.length, `level ${level}: ${key}'s bands`);
      got.forEach((r, k) => assert.ok(Math.abs(r.m2 - want[k][1]) <= 0.5 + 4 * Math.sqrt(want[k][1]) * step, `level ${level}: ${key}'s band ${k}: ${r.m2} m², not ${want[k][1]}`));
      got.forEach((r, k) => {
        near(r.top_mm - foot(key), want[k][0] * 1000, 50, `level ${level}: ${key}'s band ${k} top`);
        if (k > 0) assert.equal(r.base_mm, got[k - 1].top_mm, `level ${level}: ${key}'s band ${k} stands on the one below`);
      });
      near(got[0].base_mm, foot(key) - tol, 1, `level ${level}: ${key}'s lowest band from a tolerance under its foot`);
      return got;
    };
    // Every building in parts drawn whole, once, by one tile, at every level (w140 across the cells' border too).
    for (const key of b.parts.map((x) => x.key)) {
      const ring = PART_WAYS.find((w) => `w${w.id}` === key).points;
      const owners = new Set(within(all, [Math.min(...ring.map((q) => q[0])), Math.min(...ring.map((q) => q[1])), Math.max(...ring.map((q) => q[0])), Math.max(...ring.map((q) => q[1]))]).map((r) => r.file));
      // (Dropped whole where its outline is under the level's min_building_m2: 50 m² at level 3, 100 m² at level 4.)
      const kept = area([[ring.slice(0, -1)]]) >= [0, 0, 0, 50, 100][level];
      assert.equal(owners.size, kept ? 1 : 0, `level ${level}: ${key} drawn by ${owners.size} tiles (${[...owners].join(", ")})`);
    }
    // Every part drawn stands at its own heights: at its middle, boxes from its base to its top with no gap.
    if (level === 0) for (const q of b.parts.flatMap((x) => x.parts).filter((x) => x.drawn && x.at)) {
      const over = all.filter((r) => pointInMultiPolygon([q.at[0], -q.at[1]], r.plan)).sort((r1, r2) => r1.base_mm - r2.base_mm);
      let reach = null;
      for (const r of over) if (reach == null ? r.base_mm <= Math.round(q.base_m * 1000) + 50 : r.base_mm <= reach) reach = Math.max(reach ?? -Infinity, r.top_mm);
      assert.ok(reach != null && reach >= Math.round(q.top_m * 1000) - 50, `${q.key}: from ${q.base_m} to ${q.top_m} m not drawn whole at its middle (boxes ${over.map((r) => `${r.base_mm / 1000}-${r.top_mm / 1000}`).join(", ")})`);
    }
    stack("w130", [30, 100, 60, 130], [[4, 900], [12, 800], [30, 100], [45, 36], [60, 4]]);
    stack("w135", [70, 100, 90, 110], [[8, 200], [20, 100]]);
    stack("w138", [100, 100, 115, 112], [[9, 180]]);
    stack("w140", [-14, 200, 16, 220], [[10, 600], [25, 168]]);
    stack("w163", [120, 111.95, 135, 122], [[8, 150], [25, 80]]);
    // The bridge: its band over the passage, nothing under it there.
    const bridge = within(all, [70, 115, 90, 125]).filter((r) => r.box[0] < 77 && r.box[2] > 83);
    assert.deepEqual(bridge.map((r) => Math.round(r.m2)), [200], `level ${level}: w175's bridge band`);
    near(bridge[0].base_mm - foot("w175"), 10000, 50, `level ${level}: the bridge's underside`);
    assert.equal(all.filter((r) => pointInMultiPolygon([80, 120], r.plan) && r.base_mm < bridge[0].base_mm).length, 0, `level ${level}: something under the bridge`);
    // The canopy: a 0.3 m slab 3.7 m over its ground on its two posts, which stand from a tolerance under its
    // foot to the slab's underside, to the millimetre; nothing else under it (one walks under it between them);
    // the one with no height and the lone part nowhere.
    const canopy = within(all, [120, 130, 136, 140]).sort((p, q) => p.base_mm - q.base_mm);
    const w150 = b.roofs[0];
    assert.equal(canopy.length, 3, `level ${level}: the canopy and its posts`);
    const [slab, posts] = [canopy[2], canopy.slice(0, 2).sort((p, q) => p.box[0] - q.box[0])];
    near(slab.base_mm, Math.round(w150.underside_m * 1000), 50, `level ${level}: the canopy's underside`);
    near(slab.top_mm - slab.base_mm, 300, 0, `level ${level}: the canopy's thickness`);
    for (const post of posts) {
      assert.equal(post.top_mm, slab.base_mm, `level ${level}: a post's top is the slab's underside`);
      near(post.base_mm, Math.round((w150.top_m - 4) * 1000) - tol, 1, `level ${level}: a post from a tolerance under the canopy's foot`);
      near(post.m2, ROOF_POST_M ** 2, 0.01 + 4 * ROOF_POST_M * (3 * 58 * 2 ** level) / 65535, `level ${level}: a post's area`);
    }
    assert.deepEqual(posts.map((p) => [Math.round((p.box[0] + p.box[2]) / 2), Math.round((p.box[1] + p.box[3]) / 2)]), [[124, 135], [132, 135]], `level ${level}: the posts on the canopy's long axis`);
    assert.deepEqual(all.filter((r) => pointInMultiPolygon([128, 135], r.plan)).map((r) => r.base_mm), [slab.base_mm], `level ${level}: something under the canopy's middle`);
    // The roofs over ways: a slab and 4 posts each, the posts clear of the way's ribbon, nothing but the
    // slab over the way; at level 0, the posts where the rule puts them.
    for (const [key, [x0, y0, x1, y1], mid, half] of [["w190", [30, 140, 45, 150], 145, 1], ["w192", [30, 160, 45, 170], 165, 2.5]]) {
      const got = within(all, [x0, y0, x1, y1]).sort((p, q) => p.base_mm - q.base_mm);
      assert.equal(got.length, 5, `level ${level}: ${key} and its posts`);
      const [slab4, posts4] = [got[4], got.slice(0, 4)];
      for (const post of posts4) {
        assert.equal(post.top_mm, slab4.base_mm, `level ${level}: ${key}'s post's top is its slab's underside`);
        assert.ok(post.box[1] >= mid + half - 0.01 || post.box[3] <= mid - half + 0.01, `level ${level}: ${key}'s post ${post.box} stands in its way's ribbon`);
      }
      near(slab4.base_mm, Math.round(b.roofs.find((r) => r.key === key).underside_m * 1000), 50, `level ${level}: ${key}'s underside`);
      assert.deepEqual(all.filter((r) => pointInMultiPolygon([37.5, mid], r.plan)).map((r) => r.base_mm), [slab4.base_mm], `level ${level}: something under ${key} over its way`);
      // (15 m long: two posts a row, in the middles of its halves; each row in the middle of its piece beside the way.)
      if (level === 0) {
        const want = [[33.75, mid - half - (5 - half) / 2], [41.25, mid - half - (5 - half) / 2], [33.75, mid + half + (5 - half) / 2], [41.25, mid + half + (5 - half) / 2]];
        const got4 = posts4.map((p) => [(p.box[0] + p.box[2]) / 2, (p.box[1] + p.box[3]) / 2]).sort((p, q) => p[1] - q[1] || p[0] - q[0]);
        got4.forEach((c, k) => assert.ok(Math.hypot(c[0] - want[k][0], c[1] - want[k][1]) < 0.05, `${key}'s post ${k} at ${c}, not ${want[k]}`));
      }
    }
    assert.equal(within(all, [140, 130, 146, 136]).length, 0, `level ${level}: the canopy with no height drawn`);
    assert.equal(within(all, [140, 140, 146, 146]).length, 0, `level ${level}: the canopy in the ground drawn`);
    assert.equal(within(all, [170, 100, 175, 105]).length, 0, `level ${level}: the part of no building drawn`);
    // No two boxes share a volume: none drawn twice, no face of one inside another.
    for (let i = 0; i < all.length; i += 1) for (let j = i + 1; j < all.length; j += 1) {
      const [p, q] = [all[i], all[j]];
      if (Math.min(p.top_mm, q.top_mm) - Math.max(p.base_mm, q.base_mm) <= 0) continue;
      assert.ok(area(intersect(p.plan, q.plan)) < 1e-3, `level ${level}: boxes ${p.box} and ${q.box} share a volume`);
    }
  }
  // The building with no parts: one box at level 1 (at level 0 it has a guessed front).
  const plain = within(tilesOf(out, 1).flatMap((t) => t.buildings.map((x) => recordOf(x, t.file))), [150, 100, 160, 110]);
  assert.equal(plain.length, 1);
  // Two builds of one place: the same bytes, every tile, index and list.
  const files = (root) => readdirSync(root, { recursive: true }).filter((f) => /^tiles\//u.test(f) || ["world.json", "todo.json"].includes(f)).sort();
  assert.deepEqual(files(outs[1]), files(outs[0]));
  for (const f of files(outs[0])) if (statSync(join(outs[0], f)).isFile()) assert.ok(readFileSync(join(outs[0], f)).equals(readFileSync(join(outs[1], f))), `${f} differs between two builds`);
});
test("a part exposes lower ground at an interior return without shifting the roof or upper bands", () => {
  const bands = [
    { lo_m: 0, hi_m: 4, plan: box(0, 0, 8, 9), ground_m: 2.71 },
    { lo_m: 4, hi_m: 7, plan: box(4, 2, 7, 8) },
  ];
  const [bottom, upper] = bandBoxes(bands, 3, 0.1);
  assert.ok(bottom.base_elevation_m <= 2.61);
  assert.equal(bottom.base_elevation_m + bottom.height_m, upper.base_elevation_m);
  assert.equal(upper.base_elevation_m, 7);
  assert.equal(upper.height_m, 3);
});

test("a building of two outlines is drawn as two boxes, near and far", () => {
  const footprint = [...box(0, 0, 40, 40), ...box(60, 0, 80, 20)];
  const record = { source_key: "r1", footprint, base_elevation_m: 5, height_m: 12, polys: polysOf({ footprint, drawn: footprint }) };
  for (const [level, settings] of LEVELS.entries()) {
    const boxes = level < 2 ? unpaintedNearBoxes(record, settings.vertical_tolerance_m) : record.polys.map((polygon) => farBuilding({ ...record, footprint: polygon }, settings));
    const tile = tileStage({ vertices: [], triangles: [], palette: [], buildings: boxes, barriers: [], pieces: [], decks: [], objects: [] }, { level, rect: [0, 0, 100_000, 100_000], skirt_m: 1, name: "made up" });
    assert.equal(tile.parts.filter((p) => p.node === "buildings").length, 2);
  }
});
