import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { bareTile } from "../pipeline/lib/bare-land.mjs";
import { readTile } from "../pipeline/lib/glb-read.mjs";
import { tileAt, tileBounds, tilesBeside } from "../pipeline/lib/quad-grid.mjs";
import { sideMismatches, writeWorld } from "../pipeline/lib/tiles3d-write.mjs";
import { degreeFiles, degreeName, openWorldTerrain } from "../pipeline/lib/world-terrain.mjs";
import { degree } from "./made-up-degree.mjs";
import { bareMountain } from "./fixtures/bare-mountain.mjs";

// Hills that fall into a sea in the west, over two degrees: between them lies 20, and 60.46875, where tiles widen.
const hill = (lon, lat) => 400 * Math.sin(lon * 9) * Math.cos(lat * 11) + 420;
const SHORE = 19.9;
function madeUp(t) {
  const dir = mkdtempSync(join(tmpdir(), "bare-land-"));
  t.after(() => rmSync(dir, { recursive: true }));
  const known = new Set();
  for (const [lon, width] of [[19, 600], [20, 600]]) {
    const name = degreeName(lon, 60), [heights, water] = degreeFiles(name).map(([, file]) => join(dir, file));
    degree(heights, lon, 60, width, { float: true, value: (x, y) => (x < SHORE ? 0 : hill(x, y)) });
    degree(water, lon, 60, width, { float: false, value: (x) => (x < SHORE ? 1 : 0) });
    known.add(name);
  }
  return openWorldTerrain(dir, known);
}
const make = (terrain, { x, y }) => bareTile({ x, y, terrain, water: 0, skirt: 2.4 });
const tileOn = (lon, lat) => ({ L: 14, ...tileAt(14, lon, lat) });
const around = (lon, lat) => { const t = tileOn(lon, lat), b = tilesBeside(14, t.x, t.y); return [t, ...b.east, ...b.north, ...b.west, ...b.south]; };

test("heights are read where they belong, and from both files on the line between them", (t) => {
  const terrain = madeUp(t);
  for (const [lon, lat] of [[19.95, 60.5], [20, 60.25], [20.4, 60.47]]) assert.ok(Math.abs(terrain.at(lon, lat).height - hill(lon, lat)) < 0.01, `${lon}, ${lat}`);
  const between = terrain.at(20 - 1 / 1200, 60.5).height, mean = (hill(20 - 1 / 600, 60.5) + hill(20, 60.5)) / 2;
  assert.ok(Math.abs(between - mean) < 0.01, "half of each file's nearest");
  assert.deepEqual(terrain.at(18.5, 60.5), { height: 0, water: 1 }, "a degree without a file is sea");
});

test("a file's place may be rounded, but not half a sample off", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "bare-off-")), name = degreeName(20, 3), [heights, water] = degreeFiles(name).map(([, file]) => join(dir, file));
  t.after(() => rmSync(dir, { recursive: true }));
  const read = (off) => {
    for (const [path, float] of [[heights, true], [water, false]]) degree(path, 20, 3, 600, { float, value: () => 0, off });
    return openWorldTerrain(dir, new Set([name])).at(20.5, 3.5);
  };
  assert.deepEqual(read(-(2 ** -51)), { height: 0, water: 0 }, "3.9999999999999996 for 4, as some real files have it");
  assert.throws(() => read(1 / 2400), /not the degree its name says/);
});

test("bare tiles share the points on their sides, also where tiles widen", (t) => {
  const terrain = madeUp(t), line = 60.46875;
  for (const [lon, lat] of [[20.2, 60.2], [20, 60.3], [20.3, line - 0.001], [20.3, line + 0.001]]) {
    const tiles = around(lon, lat).map((tile) => make(terrain, tile));
    assert.deepEqual(sideMismatches(tiles, 0), [], `${lon}, ${lat}`);
  }
  const widened = readTile(make(terrain, tileOn(20.3, line + 0.001)).glb, tileOn(20.3, line + 0.001)).meshes().find((m) => m.kind === "ground");
  assert.equal(new Set(widened.points.filter((p) => p.q[2] === 65535).map((p) => p.q[0])).size, 2 * 16 + 1, "its south side has the points of both narrow tiles");
});

test("a side that is all sea has its ends alone, as open sea has, also where tiles widen", (t) => {
  const terrain = madeUp(t), line = 60.46875;
  for (const [lon, lat] of [[19.895, 60.2], [19.905, 60.2], [19.895, line - 0.001], [19.895, line + 0.001], [19.5, line + 0.001]]) {
    const tiles = around(lon, lat).map((tile) => make(terrain, tile));
    assert.ok(tiles.some((tile) => tile.openWater), "a tile of open sea is among them");
    assert.deepEqual(sideMismatches(tiles, 0), [], `${lon}, ${lat}`);
  }
});

test("the mountain the player's tests stand on is what the builder makes", () => {
  assert.ok(bareMountain().equals(readFileSync(new URL("./fixtures/bare-mountain.glb", import.meta.url))), "after a change of the format: node tests/fixtures/bare-mountain.mjs");
});

test("beside built sea, whose side has its ends alone, no land is drawn out into the water", () => {
  const { x, y } = tileAt(16, 20.5, 10.5), b = tileBounds(16, x, y), N = 4;
  // One peak, a step from the built sea in the west.
  const terrain = { at: (lon, lat) => (Math.hypot(((lon - b.west) / (b.east - b.west)) * N - 1, ((lat - b.south) / (b.north - b.south)) * N - 2) < 0.1 ? { height: 50, water: 0 } : { height: 0, water: 1 }) };
  const city = { built: (i, j) => i === x - 1 && j === y, land: () => false, corner: (L, X) => (X === 4 * x ? { height: 0, kind: 1 } : null), edge: () => [0, N].map((j) => ({ i: 0, j, height: 0, kind: 1 })) };
  const tile = { L: 16, x, y }, { glb } = bareTile({ ...tile, terrain, water: 0, skirt: 1.2, city });
  const at = readTile(glb, tile).meshes().flatMap((m) => m.triangles.map((corners) => corners.map(([px, h]) => ({ px, h }))));
  const beside = at.filter((corners) => corners.some(({ px }) => px === 0));
  assert.ok(at.flat().some(({ h }) => h > 49) && beside.length);
  assert.ok(beside.every((corners) => corners.every(({ h }) => h <= 0.001)), "every face at the side is sea");
});

test("open sea is a tile without a file, a shore has water and land", (t) => {
  const terrain = madeUp(t), sea = tileOn(19.5, 60.2), shore = tileOn(SHORE, 60.2);
  assert.equal(make(terrain, sea).openWater, true);
  assert.deepEqual(readTile(make(terrain, shore).glb, shore).meshes().map((m) => m.kind), ["ground", "water"]);
  const dir = join(mkdtempSync(join(tmpdir(), "bare-world-")), "tiles"), b = tileBounds(14, shore.x, shore.y);
  t.after(() => rmSync(join(dir, ".."), { recursive: true }));
  const metadata = { water_level_m: 0, level_vertical_tolerance_m: [1, 1, 1, 1, 1], level_skirt_m: [1, 1, 1, 1, 2.4], draw_hysteresis_m: 440, starts: [{ name: "a", lat: b.south, lon: b.west, height_m: 0, heading_deg: 0 }] };
  writeWorld({ out: dir, tiles: [make(terrain, sea), make(terrain, shore)], metadata });
  assert.equal(readdirSync(dir, { recursive: true }).filter((f) => f.endsWith(".glb")).length, 1);
  assert.throws(() => writeWorld({ out: `${dir}2`, tiles: [{ ...make(terrain, sea), alone: undefined }], metadata }), /no built cell|incomplete open water/);
  // Land whose cells were lost is not bare land.
  assert.throws(() => writeWorld({ out: `${dir}3`, tiles: [make(terrain, sea), { ...make(terrain, shore), alone: undefined }], metadata }), /has no cells and is not said to be alone/);
});
