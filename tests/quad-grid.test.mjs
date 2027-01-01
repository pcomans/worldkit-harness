import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { createProjection } from "../pipeline/lib/projection.mjs";
import { T_LEVELS, ancestors, childTiles, columns, commonSquare, containsSquare, contentUri, createPlanLattice, gridTile, lineLat, lineLon, parentTile, parseTileId, rootOf, span, subtreeUri, tileAt, tileBounds, tileId, tileOfUri, tileSizeM, tilesBeside, tilesRound } from "../pipeline/lib/quad-grid.mjs";

// Made-up points only (no real places).
test("tile levels T0..T4 are grid levels 18..14", () => {
  assert.deepEqual(T_LEVELS, [18, 17, 16, 15, 14]);
});

test("a tile's bounds: 180°/2^L high and, below 60°, as wide, x from 180° W, y from 90° S", () => {
  assert.deepEqual(tileBounds(0, 0, 0), { west: -180, south: -90, east: 0, north: 90 });
  assert.deepEqual(tileBounds(0, 1, 0), { west: 0, south: -90, east: 180, north: 90 });
  assert.deepEqual(tileBounds(2, 3, 1), { west: -45, south: -45, east: 0, north: 0 });
  const b = tileBounds(18, 1000, 100000);
  assert.equal(b.east - b.west, 180 / 2 ** 18);
  assert.equal(b.west, lineLon(18, 1000));
  assert.equal(b.north, lineLat(18, 100001));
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
  for (const bad of ["18/5", "18/5/7/1", "a/5/7", "2/8/0", "2/0/4", "-1/0/0", "2/1.5/0", "7/128/110"]) assert.throws(() => parseTileId(bad), /tile id/);
});

test("parent and children", () => {
  assert.deepEqual(parentTile(18, 5, 7), { L: 17, x: 2, y: 3 });
  assert.deepEqual(childTiles(17, 2, 3), [{ L: 18, x: 4, y: 6 }, { L: 18, x: 5, y: 6 }, { L: 18, x: 4, y: 7 }, { L: 18, x: 5, y: 7 }]);
  assert.throws(() => parentTile(0, 1, 0), /no parent/);
});

test("roots: west x < 2^L, east x - 2^L; templates per root", () => {
  assert.deepEqual(rootOf(3, 7, 2), { root: "w", level: 3, ix: 7, iy: 2 });
  assert.deepEqual(rootOf(3, 8, 2), { root: "e", level: 3, ix: 0, iy: 2 });
  assert.deepEqual(gridTile("e", 3, 0, 2), { L: 3, x: 8, y: 2 });
  assert.deepEqual(gridTile("w", 3, 7, 2), { L: 3, x: 7, y: 2 });
  assert.equal(contentUri(3, 9, 2), "e/t/3/1/2.glb");
  assert.equal(subtreeUri(0, 0, 0), "w/s/0/0/0.subtree");
  assert.equal(subtreeUri(14, 2 ** 14 + 3, 8005), "e/s/14/3/8005.subtree");
  assert.throws(() => gridTile("x", 3, 0, 0), /tile id/);
  assert.throws(() => gridTile("w", 3, 8, 0), /no tile of that root/);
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
  assert.throws(() => lattice.rect(19, 0, 0), /level 19/);
});

test("the plan lattice's cell at a plan point: the tile whose lattice rectangle holds it, west and south sides in, east and north out", async () => {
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
  assert.throws(() => lattice.at(19, [0, 0]), /level 19/);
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

// The grid where its tiles are widened. Made-up points and tiles.
test("every tile, its sides and its file as the table the player is held to has them", () => {
  const { tiles } = JSON.parse(readFileSync(new URL("./fixtures/grid-cases.json", import.meta.url), "utf8"));
  for (const { level: L, lon, lat, x, y, file, ...sides } of tiles) {
    assert.deepEqual(tileAt(L, lon, lat), { x, y }, `${L}: ${lon}, ${lat}`);
    assert.deepEqual(tileBounds(L, x, y), sides);
    assert.equal(contentUri(L, x, y), file);
    assert.deepEqual(tileOfUri(file), { L, x, y });
    assert.deepEqual(tileOfUri(subtreeUri(L, x, y)), { L, x, y });
    assert.deepEqual(parseTileId(tileId(L, x, y)), { L, x, y });
  }
});

test("a file that is no tile's names none, and an address that is not in the tree is refused", () => {
  for (const other of ["w/t/14/5/9006.subtree", "n/t/14/5/9006.glb", "tileset.json"]) assert.equal(tileOfUri(other), null);
  for (const outside of ["w/t/3/8/0.glb", "w/t/19/0/0.glb", "w/t/14/1/2.glb"]) assert.throws(() => tileOfUri(outside));
});

test("no tile is much narrower or wider than high, and each row of tiles goes once round the Earth", () => {
  for (let y = 0; y < 2 ** 7; y += 1) {
    const lat = Math.abs(lineLat(7, y) + lineLat(7, y + 1)) / 2;
    const { W, H } = tileSizeM(7, y);
    assert.equal(columns(7, y) * span(7, y), 2 ** 8);
    if (lat < 84) assert.ok(W / H > 0.47 && W / H < 1.01, `row ${y}, at ${lat}°: ${W} by ${H} m`);
  }
});

test("beside a tile: one each way, but two over a widened tile's side toward the equator, each with it beside them", () => {
  const edge = 107 * 2 ** 11; // the first widened row of T0 tiles in the north
  assert.deepEqual(tilesBeside(18, 50, edge).south, [{ L: 18, x: 100, y: edge - 1 }, { L: 18, x: 101, y: edge - 1 }]);
  assert.deepEqual(tilesBeside(18, 101, edge - 1).north, [{ L: 18, x: 50, y: edge }]);
  const south = 21 * 2 ** 11; // the first row in the south that is not
  assert.deepEqual(tilesBeside(18, 50, south - 1).north, [{ L: 18, x: 100, y: south }, { L: 18, x: 101, y: south }]);
  const opposite = { west: "east", east: "west", north: "south", south: "north" };
  const same = (a, b) => a.L === b.L && a.x === b.x && a.y === b.y;
  for (const [x, y] of [[0, edge], [2 ** 18 - 1, edge], [0, edge - 1], [2 ** 19 - 1, edge - 1], [77, 118 * 2 ** 11], [77, 0]]) {
    for (const [side, tiles] of Object.entries(tilesBeside(18, x, y))) for (const t of tiles) {
      assert.ok(tilesBeside(18, t.x, t.y)[opposite[side]].some((back) => same(back, { L: 18, x, y })), `${side} of ${x}/${y}`);
    }
  }
  assert.deepEqual(tilesBeside(18, 77, 0).south, []);
  // Round a widened tile, itself among them: three in its row and the next, six below it.
  assert.equal(tilesRound(18, 50, edge).length, 3 + 3 + 6);
  assert.equal(tilesRound(18, 0, 2 ** 17).length, 9);
});

test("the plan lattice across a line where tiles widen: a wide tile's side is the two beside it, to the millimetre", () => {
  const edge = 107 * 2 ** 11, x = 2 ** 17 + 40;
  const projection = createProjection({ lon: tileBounds(18, x, edge).west + 0.001, lat: lineLat(18, edge) });
  const lattice = createPlanLattice(projection);
  for (const L of [14, 16, 18]) {
    const [i, j] = [x >> (18 - L), edge >> (18 - L)];
    const [west, south, east] = lattice.rect(L, i, j), [a, b] = tilesBeside(L, i, j).south.map((t) => lattice.rect(L, t.x, t.y));
    assert.deepEqual([west, east, a[2], south, south], [a[0], b[2], b[0], a[3], b[3]]);
    assert.deepEqual(lattice.at(L, [(west + 5) / 1000, (south + 5) / 1000]), { x: i, y: j });
    assert.deepEqual(lattice.at(L, [(b[0] + 5) / 1000, (south - 5) / 1000]), { x: 2 * i + 1, y: j - 1 });
  }
});

test("a widened band's tiles have the level-7 tile over them as root, for the tree and for what is filed by hand", () => {
  const cell = "16/9000/56000"; // about 63.8° N
  assert.deepEqual(ancestors(cell).slice(-2), ["7/17/109", ""]);
  assert.equal(containsSquare("6/17/54", cell), false);
  assert.equal(commonSquare([cell, "16/9001/56000"]), "15/4500/28000");
  assert.equal(commonSquare([cell, "16/12000/56000"]), "");
  assert.throws(() => parentTile(7, 17, 109), /it is a root/);
  assert.deepEqual(childTiles(6, 10, 53), [{ L: 7, x: 20, y: 106 }, { L: 7, x: 21, y: 106 }], "only those that are not roots");
  assert.throws(() => gridTile("7/20/106", 0, 0, 0), /widened band/);
  assert.throws(() => gridTile("w", 14, 3, 109 * 128), /no tile of that root/);
});
