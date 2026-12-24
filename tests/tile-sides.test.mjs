// A tile's sides as both neighbours write them (owner, 2026-12-03:
// docs/TILES3D_DECISIONS.md D25; Cesium's quantized-mesh terrain): every
// point on a shared side is on it in both tiles, and a ground or water point
// that would round onto a side in the writer's 16 bits (within half the
// tile's step of it, not on it) is kept off it by the build
// (pipeline/lib/tile-sides.mjs offSides); a world tree whose same-level
// neighbours still differ on a side is refused by name
// (refuseDifferingSides). Made-up tiles only: no real place.

import assert from "node:assert/strict";
import test from "node:test";

import { createProjection } from "../pipeline/lib/projection.mjs";
import { readTile } from "../pipeline/lib/glb-read.mjs";
import { tileAt, tileBounds } from "../pipeline/lib/quad-grid.mjs";
import { offSides, refuseDifferingSides } from "../pipeline/lib/tile-sides.mjs";
import { tileStage } from "../pipeline/lib/tile-meshes.mjs";
import { keepOffMm, sideMismatches, tileGlb, tileLinesMm } from "../pipeline/lib/tiles3d-write.mjs";
import { readFileSync } from "node:fs";

const MATERIALS = JSON.parse(readFileSync(new URL("../assets/materials.json", import.meta.url), "utf8")).materials;

// Two made-up T3 tiles (grid level 15) side by side in the east root, north
// of the equator: A, and B east of it. A T3 tile is about 600 m a side, so
// its 16-bit step is about 9 mm.
const L = 15;
const X = 2 ** 15 + 12_345;
const Y = 2 ** 14 + 3_456;
const B0 = tileBounds(L, X, Y);
const projection = createProjection({ lon: B0.east, lat: (B0.south + B0.north) / 2 });
const rectOf = (x, y) => {
  const b = tileBounds(L, x, y);
  return [Math.round(projection.toPlan([b.west, 0])[0] * 1000), Math.round(projection.toPlan([0, b.south])[1] * 1000), Math.round(projection.toPlan([b.east, 0])[0] * 1000), Math.round(projection.toPlan([0, b.north])[1] * 1000)];
};
// The writer's keep-off for tile (L, x, y) of the made-up projection (build-slice.mjs keepOffOf).
const tileKeepOff = (l, x, y, rect) => keepOffMm(rect, tileLinesMm(l, x, y, projection));
const height = ([e, n]) => 20 + 0.02 * (e / 1000) + 0.01 * (n / 1000); // a made-up slope, metres

// A mesh as the build makes it (slice.mjs): plan mm points, heights,
// triangles counter-clockwise from above.
function mesh(points, triangles) {
  return {
    vertices: points.map((point) => ({ point, height: height(point) })),
    triangles: triangles.map((corners) => ({ key: "terrain", corners })),
    palette: [{ key: "terrain", material: "terrain" }],
    buildings: [], barriers: [], pieces: [], decks: [], objects: [],
  };
}
// A fan from the middle over the corners and the side middles, and one
// more point between the east side's middle and its north corner if given.
function fan([w, s, e, n], extra = []) {
  const [mx, my] = [Math.round((w + e) / 2), Math.round((s + n) / 2)];
  const ring = [[w, s], [mx, s], [e, s], [e, my], ...extra, [e, n], [mx, n], [w, n], [w, my]];
  const points = [[mx, my], ...ring];
  // With a point near the east side: the sliver between it and the side too (the tile's ground covers its rectangle).
  const sliver = extra.length === 1 ? [[4, 6, 5]] : [];
  return mesh(points, [...ring.map((_, k) => [0, 1 + k, 1 + ((k + 1) % ring.length)]), ...sliver]);
}
const glb = (m, x, rect) => tileGlb(tileStage(m, { level: 3, rect, skirt_m: 1.2, name: `${L}/${x}/${Y}` }), { L, x, y: Y, rectMm: rect, projection, materials: MATERIALS });

test("a ground point 3 mm inside a T3 tile's side, kept off it, leaves the neighbours' shared side identical (and on it, the writer puts it on the side)", () => {
  const [ra, rb] = [rectOf(X, Y), rectOf(X + 1, Y)];
  assert.equal(ra[2], rb[0], "the made-up neighbours share their side line");
  const [, s, e, n] = ra;
  const my = Math.round((s + n) / 2);
  // Between the east side's middle and its north corner, 3 mm inside it.
  const a = fan(ra, [[e - 3, Math.round((my + n) / 2)]]);
  const b = fan(rb);
  // With the T2 tiles of their eight cells, all built (the side check reads which cells are built from them).
  const tiles = (m) => [{ L, x: X, y: Y, glb: glb(m, X, ra) }, { L, x: X + 1, y: Y, glb: glb(b, X + 1, rb) }, ...cellTiles(projection, BOTH_BLOCKS)];
  // As built today: the writer rounds the point onto the side, which B lacks.
  const before = sideMismatches(tiles(a));
  assert.equal(before.length, 1, JSON.stringify(before));
  assert.equal(before[0].side, "east");
  // Kept off the side: the sides match.
  const { mesh: kept, moved } = offSides(a, { rect: ra, keepOff: tileKeepOff(L, X, Y, ra), verticalM: 0.8, name: "A" });
  assert.equal(moved, 1);
  assert.deepEqual(sideMismatches(tiles(kept)), []);
  // B, with nothing near its sides, is unchanged.
  assert.deepEqual(offSides(b, { rect: rb, keepOff: tileKeepOff(L, X + 1, Y, rb), verticalM: 0.8, name: "B" }), { mesh: b, moved: 0 });
});

test("offSides moves only points within half a step of a side, to the nearest whole millimetre beyond it; heights, points on a side (even near a corner: moving one along its side would break that side) and points further in kept", () => {
  // A made-up rectangle whose steps are 10 mm east-west and 5 mm north-south:
  // kept 6 mm and 3 mm off (more than half a step), so they round one step in.
  const rect = [1000, 2000, 1000 + 655_350, 2000 + 327_675];
  const [w, s, e, n] = rect;
  const points = [[w, s], [e, s], [e, n], [w, n], [w + 3, s + 100_000], [e - 5, s + 200_000], [w + 7, s + 150_000], [w + 2, s + 1], [w + 300_000, n - 2], [w + 300_000, s + 3], [w, s + 120_000], [w + 2, s], [e, n - 1]];
  const m = mesh(points, [[0, 1, 2]]);
  m.vertices.forEach((v, k) => { v.height = 10 + k; });
  const { mesh: kept, moved } = offSides(m, { rect, keepOff: keepOffMm(rect, rect), verticalM: 0.8, name: "made-up" });
  assert.deepEqual(kept.vertices.map((v) => v.point), [[w, s], [e, s], [e, n], [w, n], [w + 6, s + 100_000], [e - 6, s + 200_000], [w + 7, s + 150_000], [w + 6, s + 3], [w + 300_000, n - 3], [w + 300_000, s + 3], [w, s + 120_000], [w + 2, s], [e, n - 1]]);
  assert.equal(moved, 4);
  assert.deepEqual(kept.vertices.map((v) => v.height), points.map((_, k) => 10 + k));
  assert.deepEqual(kept.triangles, m.triangles);
  // The mesh given is not changed.
  assert.deepEqual(m.vertices.map((v) => v.point), points);
});

test("offSides refuses, by tile and point, a move that would fold or flatten a triangle, or land more than the level's vertical tolerance off the old ground (or off it altogether)", () => {
  const rect = [0, 0, 655_350, 655_350]; // 10 mm steps
  const keepOff = [6, 6, 6, 6]; // the keep-off given (the writer's is 5 on the west and north sides: 5 mm in is a tie it rounds in)
  // c (2 mm in) would land on the line from a to b, 6 mm in: the triangle flattened.
  const flat = mesh([[6, 500], [6, 1500], [2, 1000]], [[0, 1, 2]]);
  assert.throws(() => offSides(flat, { rect, keepOff, verticalM: 0.8, name: "15/1/2" }), /tile 15\/1\/2: .*plan 2, 1000 mm.*fold/);
  // Steep ground: 1 m a metre across x; the old ground 4 mm east of the
  // point stands 4 mm above it, over a 1 mm tolerance.
  const steep = mesh([[0, 0], [0, 2000], [2, 1000], [3000, 0], [3000, 3000]], [[0, 2, 1], [0, 3, 2], [2, 3, 4], [1, 2, 4]]);
  steep.vertices = steep.vertices.map(({ point }) => ({ point, height: point[0] / 1000 }));
  assert.throws(() => offSides(steep, { rect, keepOff, verticalM: 0.001, name: "15/1/2" }), /tile 15\/1\/2: .*plan 2, 1000 mm.*vertical tolerance/);
  assert.equal(offSides(steep, { rect, keepOff, verticalM: 0.005, name: "15/1/2" }).moved, 1);
  // Ground only between the side and the point: where it lands is no ground.
  const sliver = mesh([[0, 0], [0, 2000], [2, 1000]], [[0, 2, 1]]);
  assert.throws(() => offSides(sliver, { rect, keepOff, verticalM: 0.8, name: "15/1/2" }), /tile 15\/1\/2: .*plan 2, 1000 mm.*the old ground where it lands is not in the tile's mesh/);
  // The strip between the side and the moved point is ground like any other
  // (the lead, 2026-12-03, D25): a cliff there (the side's line 0.9 m below
  // the ground 2 mm in, as on downtown's T3 sides) widened from 2 to 6 mm
  // puts the new ground 600 mm off the old at the point's old place, over a
  // 0.5 m tolerance: refused, with where and how far.
  const cliff = mesh([[0, 0], [0, 2000], [2, 1000], [2000, 0], [2000, 2000]], [[0, 2, 1], [0, 3, 2], [2, 3, 4], [2, 4, 1]]);
  cliff.vertices = cliff.vertices.map(({ point }) => ({ point, height: point[0] === 0 ? 7 : 7.9 }));
  assert.throws(() => offSides(cliff, { rect, keepOff, verticalM: 0.5, name: "15/1/2" }), /tile 15\/1\/2: .*plan 2, 1000 mm.*the new ground 600\.0 mm off the old at plan 2, 1000 mm, over the level's vertical tolerance 0\.5 m/);
  // A gentle step (0.1 m): the new ground within 67 mm of the old.
  const step = mesh([[0, 0], [0, 2000], [2, 1000], [2000, 0], [2000, 2000]], [[0, 2, 1], [0, 3, 2], [2, 3, 4], [2, 4, 1]]);
  step.vertices = step.vertices.map(({ point }) => ({ point, height: point[0] === 0 ? 7 : 7.1 }));
  assert.equal(offSides(step, { rect, keepOff, verticalM: 0.5, name: "15/1/2" }).moved, 1);
});

test("points kept off a side that land on one point, through a triangle they share, are one point: the triangles between them dropped (PHP-218 downtown: points 1 and 2 mm off a T3 side beside one 4 mm off)", () => {
  const rect = [0, 0, 655_350, 655_350]; // 10 mm steps
  const keepOff = [6, 6, 6, 6]; // the keep-off given (the writer's is 5 on the west and north sides: 5 mm in is a tie it rounds in)
  // On the west side S0, S1; P1 and P2 1 and 3 mm in, R 6 mm in, F0 and F1 far in.
  const points = [[0, 0], [0, 2000], [1, 1000], [3, 1000], [6, 1000], [2000, 0], [2000, 2000]];
  const [S0, S1, P1, P2, R, F0, F1] = points.keys();
  const m = mesh(points, [[S0, P1, S1], [S0, P2, P1], [P1, P2, S1], [S0, R, P2], [P2, R, S1], [S0, F0, R], [R, F0, F1], [R, F1, S1]]);
  m.vertices.forEach((v, k) => { v.height = 5 + k * 1e-5; });
  const { mesh: kept, moved } = offSides(m, { rect, keepOff, verticalM: 0.8, name: "made-up" });
  assert.equal(moved, 2);
  // P1 and P2 are R: the four triangles between them gone, the rest unchanged.
  assert.deepEqual(kept.triangles.map((t) => t.corners), [[S0, R, S1], [S0, F0, R], [R, F0, F1], [R, F1, S1]]);
  // Two points landing on one point, neither there before: one point, the first of them.
  const pair = mesh([[0, 0], [0, 2000], [1, 1000], [3, 1000], [2000, 1000]], [[0, 2, 1], [0, 3, 2], [2, 3, 1], [0, 4, 3], [3, 4, 1]]);
  assert.deepEqual(offSides(pair, { rect, keepOff, verticalM: 0.8, name: "made-up" }).mesh.triangles.map((t) => t.corners), [[0, 2, 1], [0, 4, 2], [2, 4, 1]]);
});

test("points kept off a side that land on its keep-off line less than a step apart, where the move folds a triangle between them, are one point (PHP-218 downtown: 4 and 2 mm off a T3 side on a slant, a sliver reaching 24 m along it); further apart, refused", () => {
  const rect = [0, 0, 655_350, 655_350]; // 10 mm steps
  const keepOff = [6, 6, 6, 6]; // the keep-off given (the writer's is 5 on the west and north sides: 5 mm in is a tie it rounds in)
  // A 4 mm and B 2 mm off the west side, 2 mm apart along it; C 24 m along, 0.28 m in.
  const points = [[0, 0], [0, 60_000], [4, 30_000], [2, 30_002], [282, 5_722], [60_000, 0], [60_000, 60_000]];
  const [S0, S1, A, B, C, F0, F1] = points.keys();
  const tris = [[S0, F0, C], [S0, C, B], [C, F0, F1], [C, F1, A], [A, F1, B], [B, F1, S1], [S0, B, S1], [C, A, B]];
  const m = mesh(points, tris);
  m.vertices.forEach((v) => { v.height = 5; });
  const { mesh: kept, moved } = offSides(m, { rect, keepOff, verticalM: 0.8, name: "made-up" });
  assert.equal(moved, 2);
  assert.deepEqual(kept.triangles.map((t) => t.corners), [[S0, F0, C], [S0, C, A], [C, F0, F1], [C, F1, A], [A, F1, S1], [S0, A, S1]]);
  // On ground rising 1 mm a millimetre along the side, B is A, at A's place
  // and height: what is compared with the old ground is the one point.
  const rising = mesh(points, tris);
  rising.vertices.forEach((v) => { v.height = v.point[1] / 1000; });
  assert.equal(offSides(rising, { rect, keepOff, verticalM: 0.0005, name: "made-up" }).moved, 2);
  // The same, B 12 mm along from A (over a step): refused, by name.
  const far = mesh(points.map((p, k) => (k === B ? [2, 30_012] : p)), tris);
  far.vertices.forEach((v) => { v.height = 5; });
  assert.throws(() => offSides(far, { rect, keepOff, verticalM: 0.8, name: "15/1/2" }), /tile 15\/1\/2: .*fold or flatten/);
});

test("refuseDifferingSides refuses a world tree whose same-level neighbours differ on a side, naming both tiles, the side and its gap; passes one that does not", () => {
  const [ra, rb] = [rectOf(X, Y), rectOf(X + 1, Y)];
  const [, s, e, n] = ra;
  const a = fan(ra, [[e - 3, Math.round((Math.round((s + n) / 2) + n) / 2)]]);
  const b = fan(rb);
  // With the T2 tiles of their eight cells, all built (the side check reads which cells are built from them).
  const tiles = (m) => [{ L, x: X, y: Y, glb: glb(m, X, ra) }, { L, x: X + 1, y: Y, glb: glb(b, X + 1, rb) }, ...cellTiles(projection, BOTH_BLOCKS)];
  assert.throws(() => refuseDifferingSides(tiles(a)), new RegExp(`${L}/${X}/${Y} east / ${L}/${X + 1}/${Y}: 1 points? without a partner, gap [0-9.]+ mm`));
  assert.equal(refuseDifferingSides(tiles(offSides(a, { rect: ra, keepOff: tileKeepOff(L, X, Y, ra), verticalM: 0.8, name: "A" }).mesh)), undefined);
  assert.equal(refuseDifferingSides(tiles(fan(ra))), undefined);
});

// Shared sides beside cells that are not built (docs/TILES3D_DECISIONS.md
// D25, the stretch rule): a T3 or T4 tile is a block of cells (T2, grid level
// 16) and holds ground only over those of them built; the tiles given say
// which are built (their T2 tiles). A point on a side needs a partner only
// where the cells on both sides of it are built, the stretch's ends
// included; beside a cell not built the tile's side is the edge of the built
// world; a point over its own tile's cell not built is refused. Made-up
// cells only.

// A tile's ground as the build ships it: a fan over each of `fans` (rings of
// plan mm points round a rectangle, counter-clockwise from above), each point
// at the made-up slope plus lift(point) metres.
function fans(list) {
  const vertices = [];
  const triangles = [];
  for (const { ring, lift = () => 0 } of list) {
    const xs = ring.map((p) => p[0]);
    const ys = ring.map((p) => p[1]);
    const middle = [Math.round((Math.min(...xs) + Math.max(...xs)) / 2), Math.round((Math.min(...ys) + Math.max(...ys)) / 2)];
    const base = vertices.length;
    for (const p of [middle, ...ring]) vertices.push({ point: p, height: height(p) + lift(p) });
    ring.forEach((_, k) => triangles.push({ key: "terrain", corners: [base, base + 1 + k, base + 1 + ((k + 1) % ring.length)] }));
  }
  return { vertices, triangles, palette: [{ key: "terrain", material: "terrain" }], buildings: [], barriers: [], pieces: [], decks: [], objects: [] };
}
const planRect = (proj, l, x, y) => {
  const b = tileBounds(l, x, y);
  return [Math.round(proj.toPlan([b.west, 0])[0] * 1000), Math.round(proj.toPlan([0, b.south])[1] * 1000), Math.round(proj.toPlan([b.east, 0])[0] * 1000), Math.round(proj.toPlan([0, b.north])[1] * 1000)];
};
// A rectangle's corners and side middles, counter-clockwise from the south-west corner.
const ringOf = ([w, s, e, n]) => {
  const [mx, my] = [Math.round((w + e) / 2), Math.round((s + n) / 2)];
  return [[w, s], [mx, s], [e, s], [e, my], [e, n], [mx, n], [w, n], [w, my]];
};
// Tile (l, x, y) with a fan per entry of list(its rectangle, the cell's rectangle of a cell [cx, cy]).
const tileOf = (proj, l, x, y, list) => {
  const rect = planRect(proj, l, x, y);
  const stage = tileStage(fans(list(rect, (cx, cy) => planRect(proj, 16, cx, cy))), { level: 18 - l, rect, skirt_m: 1.2, name: `${l}/${x}/${y}` });
  return { L: l, x, y, glb: tileGlb(stage, { L: l, x, y, rectMm: rect, projection: proj, materials: MATERIALS }) };
};
// The T2 tiles of built cells [[cx, cy]], each its plain fan.
const cellTiles = (proj, cells) => cells.map(([cx, cy]) => tileOf(proj, 16, cx, cy, (r) => [{ ring: ringOf(r) }]));
// A T3 or T4 tile whose ground is a plain fan over each built cell [[cx, cy]] (as the build ships it).
const blockTile = (proj, l, x, y, cells) => tileOf(proj, l, x, y, (_, cell) => cells.map(([cx, cy]) => ({ ring: ringOf(cell(cx, cy)) })));

// Two made-up T3 tiles side by side, A (X, Y) and B east of it; A's cells
// are 2X..2X+1 by 2Y..2Y+1 (row 2Y + 1 the north one), B's west column 2X + 2.
const A4 = [[2 * X, 2 * Y], [2 * X + 1, 2 * Y], [2 * X, 2 * Y + 1], [2 * X + 1, 2 * Y + 1]];
const BNW = [2 * X + 2, 2 * Y + 1];
const BOTH_BLOCKS = [...A4, [2 * X + 2, 2 * Y], [2 * X + 3, 2 * Y], BNW, [2 * X + 3, 2 * Y + 1]];
const BSW = [2 * X + 2, 2 * Y];

test("stretch rule, T3 'BB | B.': A's points beside B's cell not built need no partner (the edge of the built world); main compared the whole side", () => {
  // A's four cells built; of B's only its north-west one (asymmetric: the
  // north and south stretches of the side differ).
  const tiles = [blockTile(projection, L, X, Y, A4), blockTile(projection, L, X + 1, Y, [BNW]), ...cellTiles(projection, [...A4, BNW])];
  assert.deepEqual(sideMismatches(tiles), []);
  // B's outer corner of its built stretch (on its west and north sides,
  // beside its own cells not built) is ground of a built cell: not refused.
  assert.equal(refuseDifferingSides(tiles), undefined);
});

test("stretch rule, T3: a point without a partner on the stretch where both cells are built is still found, with its gap", () => {
  // A's north-east cell's ground gets one more point on its east side, 7 mm above the side's line.
  const [cx, cy] = A4[3];
  const extra = (r) => {
    const ring = ringOf(r);
    const [e, n, my] = [r[2], r[3], Math.round((r[1] + r[3]) / 2)];
    const q = Math.round((my + n) / 2);
    ring.splice(4, 0, [e, q]);
    return { ring, lift: ([pe, pn]) => (pe === e && pn === q ? 0.007 : 0) };
  };
  const a = tileOf(projection, L, X, Y, (_, cell) => A4.map(([x, y]) => (x === cx && y === cy ? extra(cell(x, y)) : { ring: ringOf(cell(x, y)) })));
  const tiles = [a, blockTile(projection, L, X + 1, Y, [BNW]), ...cellTiles(projection, [...A4, BNW])];
  const found = sideMismatches(tiles);
  assert.equal(found.length, 1, JSON.stringify(found));
  assert.deepEqual([found[0].a, found[0].side, found[0].only_a, found[0].only_b], [`${L}/${X}/${Y}`, "east", 1, 0]);
  assert.ok(Math.abs(found[0].gap_mm - 7) < 0.5, `gap ${found[0].gap_mm} mm, 7 mm wanted`);
  assert.throws(() => refuseDifferingSides(tiles), new RegExp(`${L}/${X}/${Y} east / ${L}/${X + 1}/${Y}: 1 point without a partner`));
});

test("stretch rule, T3 'BB | BB': a both-built stretch where the neighbour has no point at all is found", () => {
  // B's south-west cell's ground kept 1 m off B's west side, and its north-west cell's south-west corner 1 m
  // north along it: B puts no point on the south stretch, its end on the cell line included.
  const b = tileOf(projection, L, X + 1, Y, (_, cell) => [
    { ring: ringOf(cell(...BNW)).map(([e, n], k) => [e, k === 0 ? n + 1000 : n]) },
    { ring: ringOf(cell(...BSW)).map(([e, n], k) => [k === 0 || k >= 6 ? e + 1000 : e, n]) },
  ]);
  const tiles = [blockTile(projection, L, X, Y, A4), b, ...cellTiles(projection, [...A4, BNW, BSW])];
  const found = sideMismatches(tiles);
  assert.equal(found.length, 1, JSON.stringify(found));
  // A's three: its point on the cell line and the two on the south stretch only; B's one: its moved corner.
  assert.deepEqual([found[0].a, found[0].side, found[0].only_a, found[0].only_b], [`${L}/${X}/${Y}`, "east", 3, 1]);
});

test("stretch rule, T3 corner: B's built stretch ends beside its cell not built; its corner point there, missing from A and 7 mm off A's line, is found (a stretch's ends are on it)", () => {
  // A: one fan over its whole rectangle with, on its east side, its corners
  // and the middle of B's north-west cell's side, and no point at the cell
  // line. B: its north-west cell, the corner on the cell line lifted 7 mm.
  const nw = planRect(projection, 16, ...BNW);
  const cellMiddle = Math.round((nw[1] + nw[3]) / 2);
  const a = tileOf(projection, L, X, Y, ([w, s, e, n]) => {
    const [mx, my] = [Math.round((w + e) / 2), Math.round((s + n) / 2)];
    return [{ ring: [[w, s], [mx, s], [e, s], [e, cellMiddle], [e, n], [mx, n], [w, n], [w, my]] }];
  });
  const b = tileOf(projection, L, X + 1, Y, (_, cell) => [{ ring: ringOf(cell(...BNW)), lift: ([pe, pn]) => (pe === nw[0] && pn === nw[1] ? 0.007 : 0) }]);
  const found = sideMismatches([a, b, ...cellTiles(projection, [...A4, BNW])]);
  assert.equal(found.length, 1, JSON.stringify(found));
  assert.deepEqual([found[0].a, found[0].side, found[0].only_a, found[0].only_b], [`${L}/${X}/${Y}`, "east", 0, 1]);
  assert.ok(Math.abs(found[0].gap_mm - 7) < 0.5, `gap ${found[0].gap_mm} mm, 7 mm wanted`);
});

test("stretch rule, T4 'BB.. | B...' (four stretches, cell lines between whole q): passes; a point without a partner on the both-built stretch is found", () => {
  // Two made-up T4 tiles elsewhere: A (X4, Y4) and B east of it; A's east
  // column 4 X4 + 3 built in its two north rows, B's west column 4 X4 + 4 in its north row.
  const [L4, X4, Y4] = [14, 2 ** 14 + 6_789, 2 ** 13 + 1_234];
  const b4 = tileBounds(L4, X4, Y4);
  const proj = createProjection({ lon: b4.east, lat: (b4.south + b4.north) / 2 });
  const aCells = [[4 * X4 + 3, 4 * Y4 + 3], [4 * X4 + 3, 4 * Y4 + 2]];
  const bCells = [[4 * X4 + 4, 4 * Y4 + 3]];
  const cells = cellTiles(proj, [...aCells, ...bCells]);
  const b = blockTile(proj, L4, X4 + 1, Y4, bCells);
  assert.deepEqual(sideMismatches([blockTile(proj, L4, X4, Y4, aCells), b, ...cells]), []);
  // A's north cell gets one more point on its east side, 7 mm above the line.
  const a = tileOf(proj, L4, X4, Y4, (_, cell) => aCells.map(([x, y], k) => {
    const r = cell(x, y);
    const ring = ringOf(r);
    if (k > 0) return { ring };
    const q = Math.round((Math.round((r[1] + r[3]) / 2) + r[3]) / 2);
    ring.splice(4, 0, [r[2], q]);
    return { ring, lift: ([pe, pn]) => (pe === r[2] && pn === q ? 0.007 : 0) };
  }));
  const found = sideMismatches([a, b, ...cells]);
  assert.equal(found.length, 1, JSON.stringify(found));
  assert.deepEqual([found[0].a, found[0].side, found[0].only_a, found[0].only_b], [`${L4}/${X4}/${Y4}`, "east", 1, 0]);
  assert.ok(Math.abs(found[0].gap_mm - 7) < 0.5, `gap ${found[0].gap_mm} mm, 7 mm wanted`);
});

test("stretch rule, refused by name: a tile with no built cell (T2 tile) under it among the tiles given, and a point on a side over its own tile's cell not built", () => {
  const a = blockTile(projection, L, X, Y, A4);
  assert.throws(() => sideMismatches([a]), new RegExp(`tile ${L}/${X}/${Y}: no built cell \\(a T2 tile\\) under it among the tiles given`));
  assert.throws(() => sideMismatches([a, blockTile(projection, L, X + 1, Y, [BNW])]), new RegExp(`tile ${L}/${X}/${Y}: no built cell`));
  // A's ground over its four cells, its south-west one not built (no T2 tile).
  assert.throws(() => sideMismatches([a, ...cellTiles(projection, A4.slice(1))]), new RegExp(`tile ${L}/${X}/${Y}: a ground or water point on its (west|south) side lies over cell 16/${2 * X}/${2 * Y}, which is not built`));
  // A T2 tile's cell is itself; a T0 tile's is its T2 ancestor.
  const t0 = tileOf(projection, 18, 4 * 2 * X, 4 * 2 * Y, (r) => [{ ring: ringOf(r) }]);
  assert.throws(() => sideMismatches([t0]), new RegExp(`tile 18/${8 * X}/${8 * Y}: no built cell`));
  assert.deepEqual(sideMismatches([t0, ...cellTiles(projection, [A4[0]])]), []);
});

// One definition of a tile side (D25; the joined place's build, 2026-12-05,
// refused two T3 sides about 0.4 m apart): the writer stores a point on a
// side of its tile only where the build put it on that side. The build keeps
// ground in whole plan millimetres against its rectangle (the tile's true
// lines rounded to the millimetre); the writer quantizes from the true lines
// (the format's definition: readers decode by the address). A point the
// build keeps off a side (offSides) must reach the writer unmoved and be
// stored off it, whatever the rounding of the rectangle and however far the
// tile lies from the projection's origin. Made-up places only.

const LEVEL_VERTICAL = [0.03, 0.15, 0.4, 0.8, 1.6];
// The build's keep-off for a tile, as build-slice.mjs writeTile does it.
const keptOff = (m, { L: l, x, y, rect, projection: proj }, verticalM, name) => offSides(m, { rect, keepOff: keepOffMm(rect, tileLinesMm(l, x, y, proj)), verticalM, name });
// A fan over the rectangle (its corners and side middles), with one point
// 1 mm in from each side, in the fan's first triangle along that side.
function fanWithNear([w, s, e, n]) {
  const [mx, my] = [Math.round((w + e) / 2), Math.round((s + n) / 2)];
  const ring = [[w, s], [mx, s], [e, s], [e, my], [e, n], [mx, n], [w, n], [w, my]];
  const near = [[Math.round((w + mx) / 2), s + 1], [e - 1, Math.round((s + my) / 2)], [Math.round((e + mx) / 2), n - 1], [w + 1, Math.round((n + my) / 2)]];
  const points = [[mx, my], ...ring, ...near];
  const triangles = [];
  ring.forEach((_, k) => {
    const [a, b, c] = [0, 1 + k, 1 + ((k + 1) % ring.length)];
    if (k % 2 === 1) return triangles.push([a, b, c]);
    const p = 9 + k / 2;
    triangles.push([a, b, p], [b, c, p], [c, a, p]);
  });
  const at = ([pe, pn]) => 20 + 0.01 * ((pe - w) / 1000) + 0.005 * ((pn - s) / 1000);
  return {
    vertices: points.map((point) => ({ point, height: at(point) })),
    triangles: triangles.map((corners) => ({ key: "terrain", corners })),
    palette: [{ key: "terrain", material: "terrain" }],
    buildings: [], barriers: [], pieces: [], decks: [], objects: [],
  };
}
// The distinct places along each side where the written tile holds ground on it.
function sidePoints(glbBytes, at) {
  const sides = { west: new Set(), east: new Set(), south: new Set(), north: new Set() };
  for (const m of readTile(glbBytes, at).meshes()) {
    if (m.kind !== "ground") continue;
    for (const { q } of m.points) {
      if (q[0] === 0) sides.west.add(q[2]);
      if (q[0] === 65535) sides.east.add(q[2]);
      if (q[2] === 65535) sides.south.add(q[0]);
      if (q[2] === 0) sides.north.add(q[0]);
    }
  }
  return Object.fromEntries(Object.entries(sides).map(([k, v]) => [k, v.size]));
}

test("a ground point the build keeps off a side is stored off it, at every tile level, for made-up places at 21 latitudes, out to 80 km from the projection's origin", () => {
  const wrong = [];
  let checked = 0;
  for (let i = 0; i < 21; i += 1) {
    const origin = { lon: 10.7 + 0.31 * i, lat: -70 + 7 * i + 0.0137 };
    const proj = createProjection(origin);
    for (const km of [0.3, 1, 2.5, 4, 8, 16, 33, 64, 80]) {
      const angle = 0.7 * i + 0.3 * km;
      const [lon, lat] = proj.toLonLat([km * 1000 * Math.cos(angle), km * 1000 * Math.sin(angle)]);
      for (let level = 0; level <= 4; level += 1) {
        const l = 18 - level;
        const { x, y } = tileAt(l, lon, lat);
        const rect = planRect(proj, l, x, y);
        const id = `${l}/${x}/${y}`;
        const { mesh: kept } = keptOff(fanWithNear(rect), { L: l, x, y, rect, projection: proj }, LEVEL_VERTICAL[level], id);
        const bytes = tileGlb(tileStage(kept, { level, rect, skirt_m: 1.2, name: id }), { L: l, x, y, rectMm: rect, projection: proj, materials: MATERIALS });
        const got = sidePoints(bytes, { L: l, x, y });
        for (const [side, count] of Object.entries(got)) if (count !== 3) wrong.push(`T${level} ${id} (origin ${origin.lat.toFixed(4)}, ${km} km out): ${count} points on its ${side} side, 3 put there`);
        checked += 1;
      }
    }
  }
  assert.equal(checked, 21 * 9 * 5);
  assert.deepEqual(wrong.slice(0, 8), [], `${wrong.length} sides of ${checked * 4} hold a point the build kept off them`);
});

// Shaped like a joined place's T0 tile (2026-12-05; a keep-off widened by
// half a millimetre folded a triangle there): the tile's true north line
// lies about 0.1 mm north of (outside) its rectangle's; a ground point P
// 1 mm south of the rectangle's side (about 1.1 mm off the true line, about
// two half steps); Q on the side 1 mm west of P; R 10 mm east and 12 mm
// south of Q. P needs no move: the writer stores it off the side, and the
// north neighbour, which has Q on its south side, shares the side. Near
// the projection's origin (3.5 km) and far from it (40 km).
test("a T0 point 1 mm in from a side whose true line lies outside the rectangle: neither moved, folded nor refused, stored off the side; the neighbours share the side", () => {
  const proj = createProjection({ lon: 10.7, lat: 35.3 });
  for (const km of [3.5, 40]) {
    const [lon, lat] = proj.toLonLat([1700, km * 1000]);
    let { x, y } = tileAt(18, lon, lat);
    const outside = (ty) => {
      const north = proj.toPlan([0, tileBounds(18, x, ty).north])[1] * 1000;
      return north - Math.round(north);
    };
    while (!(outside(y) > 0.08 && outside(y) < 0.18)) y += 1;
    const rect = planRect(proj, 18, x, y);
    const [w, s, e, n] = rect;
    const [mx, my] = [Math.round((w + e) / 2), Math.round((s + n) / 2)];
    const xq = mx + 20_000;
    const [C, Q, P, R] = [[mx, my], [xq, n], [xq + 1, n - 1], [xq + 10, n - 12]];
    const ring = [[w, s], [mx, s], [e, s], [e, my], [e, n], Q, [mx, n], [w, n], [w, my]];
    const points = [C, ...ring, P, R];
    const [iE, iQ, iP, iR] = [5, 6, 10, 11];
    const triangles = [];
    ring.forEach((_, k) => {
      const [b, c] = [1 + k, 1 + ((k + 1) % ring.length)];
      if (b === iE) triangles.push([iE, iQ, iP], [iP, iQ, iR], [iQ, 0, iR], [0, iE, iR], [iE, iP, iR]);
      else triangles.push([0, b, c]);
    });
    const area2 = ([a, b, c]) => (points[b][0] - points[a][0]) * (points[c][1] - points[a][1]) - (points[b][1] - points[a][1]) * (points[c][0] - points[a][0]);
    assert.ok(triangles.every((t) => area2(t) > 0), "the made-up triangles are counter-clockwise");
    assert.equal(triangles.reduce((sum, t) => sum + area2(t), 0), 2 * (e - w) * (n - s), "and cover the rectangle once");
    const m = mesh(points, triangles);
    const id = `18/${x}/${y}`;
    const at = { L: 18, x, y, rect, projection: proj };
    const { mesh: kept, moved } = keptOff(m, at, LEVEL_VERTICAL[0], id);
    assert.equal(moved, 0, `${km} km: P needs no move`);
    const tile = (tm, ty, r) => ({ L: 18, x, y: ty, glb: tileGlb(tileStage(tm, { level: 0, rect: r, skirt_m: 0.5, name: `18/${x}/${ty}` }), { L: 18, x, y: ty, rectMm: r, projection: proj, materials: MATERIALS }) });
    const a = tile(kept, y, rect);
    assert.equal(sidePoints(a.glb, a).north, 4, `${km} km: the north side holds its corners, its middle and Q, not P`);
    const rn = planRect(proj, 18, x, y + 1);
    assert.equal(rn[1], n, "the made-up neighbours share their side line");
    const [, , en, nn] = rn;
    const [mxn, myn] = [Math.round((w + en) / 2), Math.round((n + nn) / 2)];
    const north = tile(fans([{ ring: [[w, n], [mxn, n], [xq, n], [en, n], [en, myn], [en, nn], [mxn, nn], [w, nn], [w, myn]] }]), y + 1, rn);
    const cells = cellTiles(proj, [...new Set([y, y + 1].map((ty) => `${x >> 2}/${ty >> 2}`))].map((c) => c.split("/").map(Number)));
    assert.deepEqual(sideMismatches([a, north, ...cells]), [], `${km} km`);
  }
});

// End to end (made-up, as the joined place's two refused T3 sides were):
// a pair at about 35° N, the place's projection at the row's middle, B about
// 2 km west of it. B's half step is 3.80 mm and its true west line lies
// 0.45 mm inside its rounded west side, so a point kept the half step's
// whole millimetres plus one off that side (4 mm) was only 3.55 mm, under
// half a step, off the true line, and the writer put it on the side in B
// only (a gap of 0.229 mm; on the sphere's frame the pair was Y + 3_000,
// gap 0.183 mm, not of this shape on the ellipsoid's).
test("a ground point kept off a T3 side whose true line lies inside the rectangle's stays off it in the writer: the neighbours' shared side identical", () => {
  const [x, y] = [X - 4, Y + 3_007];
  const b0 = tileBounds(L, X, y);
  const proj = createProjection({ lon: b0.east, lat: (b0.south + b0.north) / 2 });
  const linesOf = (tx) => {
    const b = tileBounds(L, tx, y);
    return [proj.toPlan([b.west, 0])[0] * 1000, proj.toPlan([0, b.south])[1] * 1000, proj.toPlan([b.east, 0])[0] * 1000, proj.toPlan([0, b.north])[1] * 1000];
  };
  const t = linesOf(x + 1);
  const [inside, half] = [t[0] - Math.round(t[0]), (t[2] - t[0]) / 65535 / 2];
  assert.ok(inside > 0.4 && half % 1 > 0.75 && half % 1 < 0.85, `the made-up pair as described (inside ${inside}, half step ${half})`);
  const [ra, rb] = [planRect(proj, L, x, y), planRect(proj, L, x + 1, y)];
  assert.equal(ra[2], rb[0], "the made-up neighbours share their side line");
  // B: the plain fan, and a point 1 mm inside its west side, between the
  // side's middle and its south corner.
  const [w, s, e, n] = rb;
  const [mx, my] = [Math.round((w + e) / 2), Math.round((s + n) / 2)];
  const ringB = [[w, s], [mx, s], [e, s], [e, my], [e, n], [mx, n], [w, n], [w, my]];
  const pts = [[mx, my], ...ringB, [w + 1, Math.round((my + s) / 2)]];
  const fanB = ringB.map((_, k) => [0, 1 + k, 1 + ((k + 1) % ringB.length)]).filter(([, p, q]) => !(p === 8 && q === 1));
  const b = mesh(pts, [...fanB, [0, 8, 9], [9, 8, 1], [0, 9, 1]]);
  const { mesh: kept, moved } = keptOff(b, { L, x: x + 1, y, rect: rb, projection: proj }, 0.8, "B");
  assert.equal(moved, 1);
  const tile = (m, tx, rect) => ({ L, x: tx, y, glb: tileGlb(tileStage(m, { level: 3, rect, skirt_m: 1.2, name: `${L}/${tx}/${y}` }), { L, x: tx, y, rectMm: rect, projection: proj, materials: MATERIALS }) });
  const cells = cellTiles(proj, [x, x + 1].flatMap((bx) => [0, 1].flatMap((i) => [0, 1].map((j) => [bx * 2 + i, y * 2 + j]))));
  assert.deepEqual(sideMismatches([tile(fan(ra), x, ra), tile(kept, x + 1, rb), ...cells]), []);
});

test("offSides and the mesher refuse, by tile, a keep-off that is not four whole millimetres (the writer's: no default)", () => {
  const rect = [0, 0, 655_350, 655_350];
  const m = mesh([[0, 0], [2000, 0], [0, 2000]], [[0, 1, 2]]);
  for (const keepOff of [undefined, [6, 6], [6, 6, 6, 0], [6, 6, 6, 5.5]]) assert.throws(() => offSides(m, { rect, keepOff, verticalM: 0.8, name: "15/1/2" }), /tile 15\/1\/2: keep-off .*: four whole millimetres \[west, south, east, north\], the writer's/);
});
