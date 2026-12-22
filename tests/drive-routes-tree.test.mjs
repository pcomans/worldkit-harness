// The drive check reads what the build drew from the world tree
// (docs/TILES3D_FORMAT.md version 5; pipeline/lib/drive-routes.mjs
// readBuildSurfaces): the T0 tiles' ground with its keys (skirts are walls,
// nothing to stand on), each deck solid's top and underside, and the
// buildings' boxes from their convex pieces. A made-up world: one cell.

import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { readBuildSurfaces } from "../pipeline/lib/drive-routes.mjs";
import { createProjection } from "../pipeline/lib/projection.mjs";
import { createPlanLattice, tileBounds, tilesUnder } from "../pipeline/lib/quad-grid.mjs";
import { tileGlb, writeWorld } from "../pipeline/lib/tiles3d-write.mjs";

const MATERIALS = JSON.parse(readFileSync(new URL("../game/materials.json", import.meta.url), "utf8")).materials;
const SCRATCH = mkdtempSync(join(tmpdir(), "worldkit-drive-tree-"));
test.after(() => rmSync(SCRATCH, { recursive: true, force: true }));

// A made-up cell (grid level 16) west of 0° and north of the equator.
const CELL = { x: 20_000, y: 40_000 };
const b = tileBounds(16, CELL.x, CELL.y);
const projection = createProjection({ lon: (b.west + b.east) / 2, lat: (b.south + b.north) / 2 });
const lattice = createPlanLattice(projection);
const H = (e, n) => 20 + 0.02 * e - 0.01 * n; // made-up ground, metres
const P = (e, n, up = 0) => [e, H(e, n) + up, -n]; // place frame: x east, y up, z south

// A stage part from triangles given counter-clockwise from above (Godot's clockwise in the stage).
function part(node, feature, tris, { group = -1, skirt = false } = {}) {
  const positions = [];
  const normals = [];
  const indices = [];
  for (const t of tris) {
    const base = positions.length / 3;
    for (const p of t) positions.push(...p);
    const [a, c, d] = t;
    const u = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    const v = [d[0] - a[0], d[1] - a[1], d[2] - a[2]];
    let n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    const len = Math.hypot(...n) || 1;
    n = n.map((x) => x / len);
    for (let k = 0; k < 3; k += 1) normals.push(...n);
    indices.push(base, base + 2, base + 1);
  }
  // A part in the vertex-coloured material is coloured per vertex (docs/TILES3D_FORMAT.md, Materials): a grey.
  const colors = feature === "piece" ? { colors: Float32Array.from({ length: (positions.length / 3) * 4 }, (_, k) => (k % 4 === 3 ? 1 : 0.5)) } : {};
  return { node, feature, group, positions, normals, indices, ...colors, ...(skirt ? { skirt: true } : {}) };
}
function groundParts([w, s, e, n]) {
  const [W, S, E, N] = [w, s, e, n].map((v) => v / 1000);
  const tris = [[P(W, S), P(E, S), P(E, N)], [P(W, S), P(E, N), P(W, N)]];
  const down = (p) => [p[0], p[1] - 0.55, p[2]];
  const sides = [[P(W, S), P(E, S)], [P(E, S), P(E, N)], [P(E, N), P(W, N)], [P(W, N), P(W, S)]];
  const skirts = sides.flatMap(([a, c]) => [[a, down(a), c], [c, down(a), down(c)]]);
  return [part("ground", 0, tris), part("ground", 0, skirts, { skirt: true })];
}
// In the first T0 tile: a deck slab (top 5 m over the ground, underside 4 m) and a building box.
const [first] = tilesUnder(16, CELL.x, CELL.y, 18);
const R0 = lattice.rect(18, first.x, first.y).map((v) => v / 1000);
const mid = [(R0[0] + R0[2]) / 2, (R0[1] + R0[3]) / 2];
const DECK = [mid[0] - 10, mid[1] - 2, mid[0] - 2, mid[1] + 2]; // west, south, east, north
const slab = (up, top) => {
  const [w, s, e, n] = DECK;
  const at = (x, y) => [x, H(mid[0], mid[1]) + up, -y];
  return top ? [[at(w, s), at(e, s), at(e, n)], [at(w, s), at(e, n), at(w, n)]] : [[at(w, s), at(e, n), at(e, s)], [at(w, s), at(w, n), at(e, n)]];
};
// Its south side, joining top and underside (a deck is one closed solid).
const slabSide = () => {
  const [w, s, e] = DECK;
  const at = (x, up) => [x, H(mid[0], mid[1]) + up, -s];
  return [[at(w, 4), at(e, 4), at(e, 5)], [at(w, 4), at(e, 5), at(w, 5)]];
};
const BOX = [mid[0] + 2, mid[1] - 3, mid[0] + 8, mid[1] + 3];
const [base, top] = [15, 27];
const boxCorners = [];
for (const y of [base, top]) for (const [x, n] of [[BOX[0], BOX[1]], [BOX[2], BOX[1]], [BOX[2], BOX[3]], [BOX[0], BOX[3]]]) boxCorners.push([x, y, -n]);
const roof = [[[BOX[0], top, -BOX[1]], [BOX[2], top, -BOX[1]], [BOX[2], top, -BOX[3]]], [[BOX[0], top, -BOX[1]], [BOX[2], top, -BOX[3]], [BOX[0], top, -BOX[3]]]];
// Its south and north walls, so the drawn mesh spans the box from base to top.
const wall = [[[BOX[0], base, -BOX[1]], [BOX[2], top, -BOX[1]], [BOX[2], base, -BOX[1]]], [[BOX[0], base, -BOX[1]], [BOX[0], top, -BOX[1]], [BOX[2], top, -BOX[1]]],
  [[BOX[0], base, -BOX[3]], [BOX[2], base, -BOX[3]], [BOX[2], top, -BOX[3]]], [[BOX[0], base, -BOX[3]], [BOX[2], top, -BOX[3]], [BOX[0], top, -BOX[3]]]];

function stage(L, x, y) {
  const rect = lattice.rect(L, x, y);
  const level = 18 - L;
  const parts = groundParts(rect);
  const special = L === 18 && x === first.x && y === first.y;
  if (special) parts.push(part("decks", "piece", [...slab(5, true), ...slab(4, false), ...slabSide()], { group: 0 }), part("buildings", "building", [...roof, ...wall], { group: 0 }));
  return {
    level, palette: [["road:vehicle", "road_vehicle"]], parts,
    ...(L === 18 ? { collision: { convex: special ? [{ node: "buildings", group: 0, points: boxCorners.flat() }] : [] } } : {}),
  };
}
const tiles = [];
for (const L of [14, 15, 16, 17, 18]) {
  const at = L > 16 ? tilesUnder(16, CELL.x, CELL.y, L) : [{ L, x: CELL.x >> (16 - L), y: CELL.y >> (16 - L) }];
  for (const t of at) tiles.push({ L, x: t.x, y: t.y, glb: tileGlb(stage(L, t.x, t.y), { L, x: t.x, y: t.y, rectMm: lattice.rect(L, t.x, t.y), projection, materials: MATERIALS }) });
}
writeWorld({ out: join(SCRATCH, "tiles"), tiles, metadata: { water_level_m: 0, level_vertical_tolerance_m: [0.03, 0.15, 0.4, 0.8, 1.6], level_skirt_m: [0.55, 0.55, 1.2, 1.2, 2.4], draw_hysteresis_m: 440, starts: [{ name: "made-up", lat: 0, lon: 0, height_m: 0, heading_deg: 0 }] } });
const index = readBuildSurfaces(SCRATCH, { projection });

test("the ground of every T0 tile, with its key, on the drawn heights; skirts are not ground", () => {
  for (const t of tilesUnder(16, CELL.x, CELL.y, 18)) {
    const r = lattice.rect(18, t.x, t.y).map((v) => v / 1000);
    const p = [r[0] + 0.3 * (r[2] - r[0]), r[1] + 0.6 * (r[3] - r[1])];
    const ground = index.at(p).filter((s) => s.kind === "ground");
    assert.equal(ground.length, 1, `tile 18/${t.x}/${t.y}: one ground triangle over a point inside it`);
    assert.equal(ground[0].key, "road:vehicle");
    assert.ok(Math.abs(ground[0].z - H(...p)) < 0.002, `ground at ${ground[0].z}, drawn at ${H(...p)}`);
  }
});

test("a deck solid: its top and its underside, one solid", () => {
  const p = [DECK[0] + 0.3 * (DECK[2] - DECK[0]), DECK[1] + 0.8 * (DECK[3] - DECK[1])];
  const deck = index.at(p).filter((s) => s.kind === "deck");
  assert.equal(deck.length, 2);
  const topSide = deck.find((s) => s.up);
  const under = deck.find((s) => !s.up);
  assert.ok(topSide && under, "a top facing up and an underside facing down");
  assert.equal(topSide.solid, under.solid);
  assert.ok(Math.abs(topSide.z - (H(...mid) + 5)) < 0.005 && Math.abs(under.z - (H(...mid) + 4)) < 0.005);
});

test("a building's box from its convex pieces: over its footprint, its base and top", () => {
  const inside = index.buildingsAt([(BOX[0] + BOX[2]) / 2, (BOX[1] + BOX[3]) / 2]);
  assert.equal(inside.length, 1);
  assert.ok(Math.abs(inside[0].base_m - base) < 0.005 && Math.abs(inside[0].top_m - top) < 0.005);
  assert.equal(index.buildingsAt([BOX[0] - 1, (BOX[1] + BOX[3]) / 2]).length, 0);
});
