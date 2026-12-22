// The tests' reader of the world tree (tests/reader.mjs readTreeTile,
// treeTiles): a made-up tile written by the build's own stage and writer
// (tile-meshes.mjs tileStage, tiles3d-write.mjs tileGlb) read back in the
// place frame. Made-up shapes only, round no real place.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { BANDS, L, PARTY, PROJECTION, RECT, STACK, STEP, X, Y, glb, height, oneTileTree, tileAt } from "./fixtures/one-tile-tree.mjs";
import { readTreeTile, treeTiles } from "./reader.mjs";

const [W0, S0, E0, N0] = RECT;

test("readTreeTile: ground in the place frame with its key and material, the skirts marked, nothing else taken for ground", () => {
  const read = readTreeTile(glb(), { L, x: X, y: Y, projection: PROJECTION });
  const ground = read.triangles.filter((t) => !t.skirt);
  assert.deepEqual(ground.map((t) => [t.kind, t.key, t.material]).sort(), [["ground", "road_residential", "road_vehicle"], ["ground", "terrain", "terrain"]]);
  for (const t of ground) {
    for (const [x, y, z] of t.points) {
      const [e, n] = [x * 1000, -z * 1000];
      assert.ok([W0, E0].some((v) => Math.abs(v - e) < 1) && [S0, N0].some((v) => Math.abs(v - n) < 1), `a corner of the rectangle: ${e}, ${n}`);
      assert.ok(Math.abs(y - height(Math.round(e), Math.round(n))) < 0.001, `height ${y} at ${e}, ${n}`);
    }
  }
  // Counter-clockwise from their front (the old tiles' winding; the file's is Godot's clockwise): the ground faces up.
  for (const { points: [a, b, c] } of ground) assert.ok((b[2] - a[2]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[2] - a[2]) > 0, "faces up");
  // Skirts: both faces of a quad under each of the four sides (two triangles a face).
  const skirts = read.triangles.filter((t) => t.skirt);
  assert.equal(skirts.length, 4 * 2 * 2);
  for (const t of skirts) assert.ok(Math.min(...t.points.map((p) => p[1])) < Math.max(...t.points.map((p) => p[1])) - 0.5, "a skirt hangs down");
});

test("readTreeTile: a building, a fence and a deck as solids: plan points, base and top", () => {
  const read = readTreeTile(glb(), { L, x: X, y: Y, projection: PROJECTION });
  const [mx, my] = [Math.round((W0 + E0) / 2) / 1000, Math.round((S0 + N0) / 2) / 1000];
  assert.equal(read.buildings.length, 8);
  const [b, yard] = read.buildings;
  // Two buildings sharing a wall, as tall as each other: two; two bands, one on the other along a whole side: two.
  for (const [e0, e1] of PARTY) {
    const [one] = read.buildings.filter((x) => Math.abs(Math.min(...x.plan.map((p) => p[0])) - (mx + e0)) < 0.01 && Math.abs(Math.max(...x.plan.map((p) => p[0])) - (mx + e1)) < 0.01 && Math.abs(Math.max(...x.plan.map((p) => -p[1])) - (my - 24)) < 0.01);
    assert.ok(one, `the box from ${e0} to ${e1} m east`);
    assert.deepEqual([one.rings.map((r) => r.length), Math.round(one.base_m * 1000), Math.round(one.top_m * 1000)], [[4], 12_000, 17_000]);
  }
  const bands = read.buildings.filter((x) => Math.abs(Math.min(...x.plan.map((p) => p[0])) - (mx - 30)) < 0.01).sort((p, q) => p.base_m - q.base_m);
  assert.deepEqual(bands.map((x) => [x.rings.map((r) => r.length), Math.round(x.base_m * 1000), Math.round(x.top_m * 1000)]), STACK.map(([, base, h]) => [[4], base * 1000, (base + h) * 1000]));
  assert.deepEqual(yard.rings.map((r) => r.length), [4, 4], "the courtyard's building: its outer ring and its hole");
  // A building in bands: the lower band one building, its roof whole round the edge the part's wall stands on; the part's band another.
  // At T0 (undersides) and drawn as at T2 (none: only the roof holds the lower band's walls together).
  for (const [level, under] of [[0, 1], [2, 0]]) {
  const at = tileAt(level);
  const drawn = readTreeTile(at.bytes, at);
  const banded = drawn.buildings.filter((x) => Math.abs(Math.min(...x.plan.map((p) => p[0])) - (mx + BANDS.lower[0][0])) < 0.01 || Math.abs(Math.min(...x.plan.map((p) => p[0])) - (mx + BANDS.part[0][0])) < 0.01).sort((p, q) => p.base_m - q.base_m);
  assert.deepEqual(banded.map((x) => [x.rings.map((r) => r.length), Math.round(x.base_m * 1000), Math.round(x.top_m * 1000), x.triangles.length]), [[[BANDS.lower.length, BANDS.hole.length], 12_000, 16_000, 2 * 12 + (1 + under) * 12], [[BANDS.part.length], 16_000, 18_000, 2 * 4 + (1 + under) * 2]], `T${level}: walls, roof and underside each`);
  }
  assert.ok(Math.abs(yard.base_m - 13) < 0.001 && Math.abs(yard.top_m - 17) < 0.001);
  assert.ok(Math.abs(b.base_m - 12.5) < 0.001 && Math.abs(b.top_m - 18.5) < 0.001, `${b.base_m} to ${b.top_m}`);
  const xs = b.plan.map((p) => p[0]);
  const zs = b.plan.map((p) => p[1]);
  for (const [got, want] of [[Math.min(...xs), mx], [Math.max(...xs), mx + 10], [Math.min(...zs), -(my + 8)], [Math.max(...zs), -my]]) assert.ok(Math.abs(got - want) < STEP, `${got} against ${want}`);
  // Its rings from its walls: one ring, the box's four corners in order round it.
  assert.equal(b.rings.length, 1);
  assert.equal(b.rings[0].length, 4);
  const want = [[mx, -my], [mx + 10, -my], [mx + 10, -(my + 8)], [mx, -(my + 8)]];
  for (const w of want) assert.ok(b.rings[0].some((p) => Math.hypot(p[0] - w[0], p[1] - w[1]) < 2 * STEP), `corner ${w}`);
  for (let k = 0; k < 4; k += 1) {
    const [p, q] = [b.rings[0][k], b.rings[0][(k + 1) % 4]];
    assert.ok(Math.abs(Math.hypot(q[0] - p[0], q[1] - p[1]) - (k % 2 ? 8 : 10)) < 2 * STEP || Math.abs(Math.hypot(q[0] - p[0], q[1] - p[1]) - (k % 2 ? 10 : 8)) < 2 * STEP, "neighbours round the ring");
  }
  assert.deepEqual(read.barriers.map((r) => r.barrier_class), ["fence"]);
  assert.equal(read.decks.length, 1);
  assert.ok(Math.abs(read.decks[0].top_m - 15) < 0.001 && Math.abs(read.decks[0].base_m - 14.5) < 0.001);
  assert.equal(read.decks[0].triangles.length, 12);
  assert.ok(read.decks[0].triangles.every((t) => t.colour.join() === "120,120,120"), "each triangle its group's colour (sRGB bytes)");
  const piece = JSON.parse(readFileSync(new URL("../game/materials.json", import.meta.url), "utf8")).materials.piece;
  assert.ok(read.decks[0].triangles.every((t) => t.roughness === piece.roughness && t.metallic === piece.metallic), "no surface of its own: the piece material's roughness and metallic");
  const up = read.decks[0].triangles.filter(({ points: [a, b, c] }) => (b[2] - a[2]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[2] - a[2]) > 1e-9);
  assert.ok(up.length === 2 && up.every((t) => t.points.every((p) => Math.abs(p[1] - 15) < 0.001)), "the slab's top faces up");
  assert.deepEqual(read.pieces, []);
});

test("treeTiles: every tile at a level from <out>/tiles, read through the projection given (no world.json), its plan box the lattice's rectangle; no tile at that level is refused", () => {
  const { out, done } = oneTileTree();
  try {
    const tiles = treeTiles(out, { projection: PROJECTION });
    assert.deepEqual(tiles.map((t) => [t.id, t.rect]), [[`18/${X}/${Y}`, RECT]]);
    assert.equal(tiles[0].buildings.length, 8);
    assert.throws(() => treeTiles(out, { T: 1, projection: PROJECTION }), /no T1 tile in the world tree/u);
    assert.throws(() => treeTiles(out, { T: 5, projection: PROJECTION }), /T0 to T4 only/u);
  } finally {
    done();
  }
});

// A footprint with a vertex a hair outside the side from (0, 0) to (30, n1)
// m (from the tile's middle): earcut cuts that vertex's ear, a roof sliver
// thinner than the tile's 16-bit step (STEP), and the writer's rounding of
// each corner to the step turns the sliver over (it reads back facing
// down) or flat (no area). The walls still close round the footprint:
// one building, its five corners its ring. Each position was found by a
// search for the shape (made-up, round no real place); the guard checks
// the tile still holds the sliver it is about.
const SLIVERS = {
  flipped: { side: [[0, 0], [10.013, 3.705], [30, 11.1]], guard: (area) => area < 0 },
  flat: { side: [[0, 0.007], [12.345, 0.008], [30, 0.007]], guard: (area) => area === 0 },
};
for (const [name, { side, guard }] of Object.entries(SLIVERS)) {
  test(`readTreeTile: a building whose roof sliver the 16-bit step turns ${name === "flipped" ? "over" : "flat"} is one building, its walls' ring whole`, () => {
    const [mx, my] = [Math.round((W0 + E0) / 2), Math.round((S0 + N0) / 2)];
    const at = ([e, n]) => [(mx + e * 1000) / 1000, (my + n * 1000) / 1000];
    // Counter-clockwise, starting so that earcut meets the sliver's ear first.
    const ring = [...side, [30, -10], [0, -10]].reverse();
    const footprint = [[[...ring.slice(1), ...ring.slice(0, 1)].map(at)]];
    for (const level of [0, 2]) {
      const tile = tileAt(level, { buildings: [{ footprint, base_elevation_m: 12, height_m: 5 }] });
      const read = readTreeTile(tile.bytes, tile);
      assert.equal(read.buildings.length, 1, `T${level}: one building`);
      const [b] = read.buildings;
      assert.deepEqual([b.rings.map((r) => r.length), Math.round(b.base_m * 1000), Math.round(b.top_m * 1000), b.triangles.length], [[5], 12_000, 17_000, 5 * 2 + 3 * (level < 2 ? 2 : 1)], `T${level}: five walls, a roof of three triangles (and its underside)`);
      for (const [e, n] of ring.map(at)) assert.ok(b.rings[0].some(([x, z]) => Math.hypot(x - e, -z - n) < STEP * 2 ** level), `T${level}: corner ${e}, ${n} on the ring (within its level's step)`);
      if (level === 0) {
        // The guard: the roof holds a sliver read back turned over (or flat), as the writer's rounding left it.
        const across = ({ points: [a, b2, c] }) => (b2[2] - a[2]) * (c[0] - a[0]) - (b2[0] - a[0]) * (c[2] - a[2]); // > 0: faces up
        const roof = b.triangles.filter((t) => t.points.every((p) => p[1] === b.top_m));
        assert.ok(roof.some((t) => guard(across(t))), `T0: a roof sliver read back ${name}: the shape no longer tests what it is for`);
      }
    }
  });
}

test("readTreeTile: a building with a wall missing, or a triangle whose corners' normals disagree, is refused, naming the tile", () => {
  const [mx, my] = [Math.round((W0 + E0) / 2), Math.round((S0 + N0) / 2)];
  const box = [[0, 0], [10, 0], [10, 8], [0, 8]].map(([e, n]) => [(mx + e * 1000) / 1000, (my + n * 1000) / 1000]);
  // The building's first wall (its first two triangles) left out of the tile.
  const open = (stage) => {
    const part = stage.parts.find((p) => p.node === "buildings");
    part.indices = part.indices.slice(6);
  };
  const tile = tileAt(0, { buildings: [{ footprint: [[box]], base_elevation_m: 12, height_m: 5 }], edit: open });
  assert.throws(() => readTreeTile(tile.bytes, tile), new RegExp(`^Error: tile 18/${X}/${Y}, a building: 1 wall edges meet at plan .*: not a building's rings$`, "u"));
  const whole = tileAt(0, { buildings: [{ footprint: [[box]], base_elevation_m: 12, height_m: 5 }] });
  assert.equal(readTreeTile(whole.bytes, whole).buildings.length, 1, "the same box with all its walls is read");
  // A triangle whose corners' normals disagree (one corner of the box's first roof triangle given a wall's) is no part of a box: refused.
  const torn = (stage) => {
    const part = stage.parts.find((p) => p.node === "buildings");
    const v = part.indices[4 * 6]; // the first roof triangle's first corner (after the four walls' two triangles each)
    part.normals.set([1, 0, 0], 3 * v);
  };
  const bad = tileAt(0, { buildings: [{ footprint: [[box]], base_elevation_m: 12, height_m: 5 }], edit: torn });
  assert.throws(() => readTreeTile(bad.bytes, bad), new RegExp(`^Error: tile 18/${X}/${Y}: a building triangle whose corners' stored normals point up (?:0, 127, 127|127, 0, 127|127, 127, 0): not one wall's, roof's or underside's$`, "u"));
});

test("readTreeTile: a barrier box with a face missing is refused, naming the tile (never read as a box, never dropped)", () => {
  const [mx, my] = [Math.round((W0 + E0) / 2), Math.round((S0 + N0) / 2)];
  const at = ([e, n]) => [(mx + e * 1000) / 1000, 13, -(my + n * 1000) / 1000];
  const fence = { barrier_class: "fence", height_m: 1.5, thickness_m: 0.1, lines: [[[-10, 0], [0, 0]].map(at)] };
  // The box's first two triangles (one face) left out of the tile.
  const open = (stage) => {
    const part = stage.parts.find((p) => p.node === "barriers_fence");
    part.indices = part.indices.slice(6);
  };
  const tile = tileAt(0, { barriers: [fence], edit: open });
  assert.throws(() => readTreeTile(tile.bytes, tile), new RegExp(`^Error: tile 18/${X}/${Y}: \\d+ fence triangle\\(s\\) on no box or on two: not boxes this reader can tell apart$`, "u"));
  const whole = tileAt(0, { barriers: [fence] });
  assert.equal(readTreeTile(whole.bytes, whole).barriers.length, 1, "the same box whole is read");
});

// A fence turning a right angle: each segment's box runs half its
// thickness past the corner (tile-meshes.mjs barrierBoxes), so the two
// boxes meet on one upright edge, its outer corner. Two boxes, each its
// four plan corners, as the suspect finder reads them (suspects.mjs
// barrierLine); a fence round a corner of a real build had one (made-up
// here, round no real place).
test("readTreeTile: two barrier boxes meeting on an edge are two, each its four plan corners", () => {
  const [mx, my] = [Math.round((W0 + E0) / 2), Math.round((S0 + N0) / 2)];
  const at = ([e, n]) => [(mx + e * 1000) / 1000, 13, -(my + n * 1000) / 1000];
  for (const level of [0, 2]) {
    const tile = tileAt(level, { barriers: [{ barrier_class: "fence", height_m: 1.5, thickness_m: 0.1, lines: [[[-10, 0], [0, 0], [0, -10]].map(at)] }] });
    const read = readTreeTile(tile.bytes, tile);
    assert.deepEqual(read.barriers.map((b) => [b.barrier_class, b.plan.length, b.triangles.length]), [["fence", 4, 12], ["fence", 4, 12]], `T${level}: two boxes`);
    // The guard: the two boxes share a point, as the shape is for.
    const keys = read.barriers.map((b) => new Set(b.triangles.flatMap((t) => t.points.map((p) => p.join(",")))));
    assert.ok([...keys[0]].some((k) => keys[1].has(k)), `T${level}: the boxes share a corner`);
  }
});
