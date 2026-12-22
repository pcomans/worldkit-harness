import assert from "node:assert/strict";
import test from "node:test";

import { T_LEVELS, childTiles, contentUri, gridX, lineLat, lineLon, parentTile, parseTileId, rootOf, subtreeUri, tileAt, tileBounds, tileId, tileSizeM } from "../pipeline/lib/quad-grid.mjs";

// Made-up points only (no real places).
test("tile levels T0..T4 are grid levels 18..14", () => {
  assert.deepEqual(T_LEVELS, [18, 17, 16, 15, 14]);
});

test("a tile's bounds: 2^(L+1) by 2^L tiles of 180°/2^L, x from 180° W, y from 90° S", () => {
  assert.deepEqual(tileBounds(0, 0, 0), { west: -180, south: -90, east: 0, north: 90 });
  assert.deepEqual(tileBounds(0, 1, 0), { west: 0, south: -90, east: 180, north: 90 });
  assert.deepEqual(tileBounds(2, 3, 1), { west: -45, south: -45, east: 0, north: 0 });
  const b = tileBounds(18, 1000, 2000);
  assert.equal(b.east - b.west, 180 / 2 ** 18);
  assert.equal(b.west, lineLon(18, 1000));
  assert.equal(b.north, lineLat(18, 2001));
});

test("tileAt finds the tile holding a point, a point on a line in the tile east or north of it", () => {
  assert.deepEqual(tileAt(2, -45, -45), { x: 3, y: 1 });
  assert.deepEqual(tileAt(2, -45.000001, -45.000001), { x: 2, y: 0 });
  assert.deepEqual(tileAt(0, 180, 0), { x: 0, y: 0 }); // wraps round
  assert.deepEqual(tileAt(0, 0, 90), { x: 1, y: 0 }); // the north pole row is the last
  assert.throws(() => tileAt(19, 0, 0), /level 19/);
  assert.throws(() => tileAt(2, Number.NaN, 0), /not a number/);
});

test("ids: L/x/y, parsed back; anything else refused by name", () => {
  assert.equal(tileId(18, 5, 7), "18/5/7");
  assert.deepEqual(parseTileId("18/5/7"), { L: 18, x: 5, y: 7 });
  for (const bad of ["18/5", "18/5/7/1", "a/5/7", "2/8/0", "2/0/4", "-1/0/0", "2/1.5/0"]) assert.throws(() => parseTileId(bad), /tile id/);
});

test("parent and children", () => {
  assert.deepEqual(parentTile(18, 5, 7), { L: 17, x: 2, y: 3 });
  assert.deepEqual(childTiles(17, 2, 3), [{ L: 18, x: 4, y: 6 }, { L: 18, x: 5, y: 6 }, { L: 18, x: 4, y: 7 }, { L: 18, x: 5, y: 7 }]);
  assert.throws(() => parentTile(0, 1, 0), /no parent/);
});

test("roots: west x < 2^L, east x - 2^L; templates per root", () => {
  assert.deepEqual(rootOf(3, 7), { root: "w", ix: 7 });
  assert.deepEqual(rootOf(3, 8), { root: "e", ix: 0 });
  assert.equal(gridX("e", 3, 0), 8);
  assert.equal(gridX("w", 3, 7), 7);
  assert.equal(contentUri(3, 9, 2), "e/t/3/1/2.glb");
  assert.equal(subtreeUri(0, 0, 0), "w/s/0/0/0.subtree");
  assert.equal(subtreeUri(14, 2 ** 14 + 3, 5), "e/s/14/3/5.subtree");
  assert.throws(() => gridX("x", 3, 0), /root/);
});

test("tile size in metres: the metres a degree at its middle latitude (projection.mjs metresPerDegree) times its side, 180°/2^L", async () => {
  const projection = await import("../pipeline/lib/projection.mjs");
  assert.equal(typeof projection.metresPerDegree, "function", "projection.mjs exports metresPerDegree");
  for (const y of [2 ** 17 + 2 ** 15, 2 ** 17 - 2 ** 15 + 7, 2 ** 17]) { // rows near 45° N, 45° S and on the equator
    const { W, H } = tileSizeM(18, y);
    const mid = (lineLat(18, y) + lineLat(18, y + 1)) / 2;
    const [east, north] = projection.metresPerDegree(mid);
    const side = 180 / 2 ** 18;
    assert.ok(Math.abs(W / (east * side) - 1) <= 1e-12 && Math.abs(H / (north * side) - 1) <= 1e-12, `row ${y}: ${W} x ${H} m, not ${east * side} x ${north * side}`);
  }
});

test("the plan lattice: lines in whole plan millimetres at T0's resolution, shared by every level", async () => {
  const { createPlanLattice } = await import("../pipeline/lib/quad-grid.mjs");
  const { createProjection } = await import("../pipeline/lib/projection.mjs");
  const projection = createProjection({ lon: -30, lat: 40 });
  const lattice = createPlanLattice(projection);
  const x = 2 ** 17 * 2 * 0 + Math.floor(((-30 + 180) * 2 ** 18) / 180);
  const y = Math.floor(((40 + 90) * 2 ** 18) / 180);
  // A T0 tile's rectangle: its lines, whole millimetres, about the tile's size.
  const r = lattice.rect(18, x, y);
  assert.ok(r.every(Number.isInteger));
  assert.equal(r[0], Math.round(projection.toPlan([lineLon(18, x), 40])[0] * 1000));
  assert.equal(r[3], Math.round(projection.toPlan([-30, lineLat(18, y + 1)])[1] * 1000));
  // The tile's width at the origin's latitude, the metres a degree east there (a millimetre of rounding at each side).
  const { metresPerDegree } = await import("../pipeline/lib/projection.mjs");
  assert.ok(Math.abs(r[2] - r[0] - metresPerDegree(40)[0] * (180 / 2 ** 18) * 1000) <= 1, `${r[2] - r[0]} mm wide`);
  // A coarser tile's sides are its corner T0 tiles' sides, exactly.
  const c = lattice.rect(16, x >> 2, y >> 2);
  assert.equal(c[0], lattice.rect(18, (x >> 2) * 4, (y >> 2) * 4)[0]);
  assert.equal(c[2], lattice.rect(18, (x >> 2) * 4 + 3, (y >> 2) * 4)[2]);
  assert.equal(c[3], lattice.rect(18, (x >> 2) * 4, (y >> 2) * 4 + 3)[3]);
  // Neighbours share their line.
  assert.equal(lattice.rect(18, x, y)[2], lattice.rect(18, x + 1, y)[0]);
  assert.equal(lattice.rect(18, x, y)[3], lattice.rect(18, x, y + 1)[1]);
  assert.throws(() => lattice.rect(13, 0, 0), /T4/);
});

test("the plan lattice's cell at a plan point: the tile whose lattice rectangle holds it, west and south sides in, east and north out", async () => {
  const { createPlanLattice } = await import("../pipeline/lib/quad-grid.mjs");
  const { createProjection } = await import("../pipeline/lib/projection.mjs");
  const projection = createProjection({ lon: -30, lat: 40 });
  const lattice = createPlanLattice(projection);
  for (const L of [16, 18]) {
    const t = tileAt(L, -30.001, 40.001);
    const [w, s, e, n] = lattice.rect(L, t.x, t.y);
    const at = (x, y) => lattice.at(L, [x / 1000, y / 1000]);
    assert.deepEqual(at((w + e) / 2, (s + n) / 2), t);
    // On its west and south lines: in it; on its east and north lines: in the next.
    assert.deepEqual(at(w, s), t);
    assert.deepEqual(at(e, s), { x: t.x + 1, y: t.y });
    assert.deepEqual(at(w, n), { x: t.x, y: t.y + 1 });
    // A tenth of a millimetre inside each side: in it, whatever the longitude
    // the projection gives back says (the lattice's lines are rounded to the
    // millimetre, so they and tileAt may disagree within half of one).
    assert.deepEqual(at(e - 0.1, n - 0.1), t);
    assert.deepEqual(at(w - 0.1, s - 0.1), { x: t.x - 1, y: t.y - 1 });
  }
  assert.throws(() => lattice.at(13, [0, 0]), /T4/);
});

test("the tiles under a tile at a finer level, west to east, south to north", async () => {
  const { tilesUnder } = await import("../pipeline/lib/quad-grid.mjs");
  assert.deepEqual(tilesUnder(16, 3, 5, 17).map(({ x, y }) => [x, y]), [[6, 10], [7, 10], [6, 11], [7, 11]]);
  assert.equal(tilesUnder(16, 3, 5, 18).length, 16);
  assert.deepEqual(tilesUnder(16, 3, 5, 18)[5], { L: 18, x: 13, y: 21 });
  assert.throws(() => tilesUnder(16, 3, 5, 15), /finer/);
});

test("one authored owner for a footprint across siblings and roots regardless of vertex order", async () => {
  const { authoredOwner } = await import("../pipeline/lib/quad-grid.mjs");
  const west = lineLon(16,70000), south = lineLat(16,34000);
  const inside = [west+0.001,south+0.001], next = [west+0.003,south+0.001];
  assert.equal(authoredOwner([[west,south]]),"16/70000/34000");
  assert.equal(authoredOwner([inside,[west+0.001,south+0.003]]),"15/35000/17000");
  assert.equal(authoredOwner([inside]),"16/70000/34000");
  assert.equal(authoredOwner([inside,next]),"15/35000/17000");
  assert.equal(authoredOwner([next,inside,inside]),"15/35000/17000");
  assert.equal(authoredOwner([[-0.001,1],[0.001,1]]),"");
  assert.equal(authoredOwner([[179.999,1],[-179.999,1]]),"");
  assert.throws(() => authoredOwner([]),/empty/);
  assert.throws(() => authoredOwner([[200,1]]),/longitude/);
});
