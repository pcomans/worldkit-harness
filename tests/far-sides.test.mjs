// Far ground is never made within half the writer's 16-bit step of a tile's
// side, not on it (docs/TILES3D_DECISIONS.md D25): the mesher's points stay
// the tile's keep-off distance off its sides (pipeline/lib/far-mesh.mjs),
// so the writer never rounds a point onto a side in one tile only and the
// build has nothing to move (tile-sides.mjs offSides). PHP-218 downtown's
// T3 tiles had points 1, 2 and 4 mm in: the mesher halving a survey edge
// towards a side whose shared border dropped its crossing, into a band of
// 2 mm, inside T3's half step (about 4.6 mm). Made-up ground only.

import assert from "node:assert/strict";
import test from "node:test";

import { FAR_LEVELS, levelLayers } from "../pipeline/lib/far-levels.mjs";
import { canonicalMultiPolygon } from "../pipeline/lib/geometry.mjs";
import { keepOffMm } from "../pipeline/lib/tiles3d-write.mjs";
import { buildLevelTiles } from "./far-helpers.mjs";

// Rippled, sloping ground with a little deterministic roughness, on a 4 m
// survey: far level 3's settings (0.8 m) on tiles 640 m a side, as a T3
// tile is about 480 to 610 m (keep-off 5 mm, over the old 2 mm band).
const roughness = (i, j) => (((Math.sin(i * 12.9898 + j * 78.233) * 43758.5453) % 1) + 1) % 1;
const vertex = (i, j) => Math.round((5 + 0.2 * i + 3 * Math.sin(i / 3) * Math.cos(j / 4) + 0.8 * roughness(i, j)) * 1000) / 1000;

test("far tiles of T3's size keep every ground point off their sides by the keep-off distance (more than half the writer's step), or on them", () => {
  const level = FAR_LEVELS[2];
  const place = canonicalMultiPolygon([[[[1, 1], [1279, 1], [1279, 1279], [1, 1279]]]]);
  const tiles = [];
  buildLevelTiles({ level, number: 3, clip: place, layers: levelLayers(level, { turning: new Set(), sea: null, roads: [], areas: [] }), gridM: 4, chunkCells: 40, surface: { vertexElevation: vertex }, water: null, write: (tile) => tiles.push(tile) });
  const size = Math.round(tiles[0]?.size_m * 1000);
  assert.ok(tiles.length === 4 && size === 640_000, `${tiles.length} tiles of ${size} mm: four 640 m tiles wanted`);
  const [kw, ks, ke, kn] = keepOffMm([0, 0, size, size], [0, 0, size, size]);
  assert.deepEqual([kw, ks, ke, kn], [5, 5, 5, 5]);
  const near = [];
  let points = 0;
  for (const tile of tiles) {
    for (const { point: [x, y] } of tile.mesh.vertices) {
      points += 1;
      if ((x > 0 && x < kw) || (size - x > 0 && size - x < ke) || (y > 0 && y < ks) || (size - y > 0 && size - y < kn)) near.push(`${tile.x},${tile.z} at ${x}, ${y} mm`);
    }
  }
  assert.ok(points > 1000, `${points} points: too few to be a check`);
  assert.deepEqual(near, [], `${near.length} points within the keep-off distance of a side`);
});

// The band is each side's own keep-off (the writer's, per side: a tile's
// true lines lie up to half a millimetre inside or outside its rounded
// rectangle, so its sides' keep-offs differ): made-up keep-offs wider on
// the east and north sides than the square's own.
test("far tiles keep ground off each side by that side's own keep-off: wider on two sides, those two held", () => {
  const level = FAR_LEVELS[2];
  const place = canonicalMultiPolygon([[[[1, 1], [1279, 1], [1279, 1279], [1, 1279]]]]);
  const keepOff = [5, 5, 9, 8];
  const tiles = [];
  buildLevelTiles({ level, number: 3, clip: place, layers: levelLayers(level, { turning: new Set(), sea: null, roads: [], areas: [] }), gridM: 4, chunkCells: 40, surface: { vertexElevation: vertex }, water: null, write: (tile) => tiles.push(tile), keepOffOf: () => keepOff });
  const size = Math.round(tiles[0]?.size_m * 1000);
  const [kw, ks, ke, kn] = keepOff;
  const near = [];
  for (const tile of tiles) {
    for (const { point: [x, y] } of tile.mesh.vertices) {
      if ((x > 0 && x < kw) || (size - x > 0 && size - x < ke) || (y > 0 && y < ks) || (size - y > 0 && size - y < kn)) near.push(`${tile.x},${tile.z} at ${x}, ${y} mm`);
    }
  }
  assert.deepEqual(near, [], `${near.length} points within a side's keep-off`);
  // What it guards: with the square's own keep-off (5 mm every side) the mesher puts points between 5 mm and these.
  const plain = [];
  buildLevelTiles({ level, number: 3, clip: place, layers: levelLayers(level, { turning: new Set(), sea: null, roads: [], areas: [] }), gridM: 4, chunkCells: 40, surface: { vertexElevation: vertex }, water: null, write: (tile) => plain.push(tile) });
  const wouldBe = plain.flatMap((tile) => tile.mesh.vertices.filter(({ point: [x, y] }) => (size - x >= 5 && size - x < ke) || (size - y >= 5 && size - y < kn)));
  assert.ok(wouldBe.length > 0, "the made-up ground puts points within 9 mm of an east side or 8 mm of a north side under a 5 mm keep-off (else this test checks nothing)");
});
