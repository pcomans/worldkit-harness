// Blocks built on their own, put together as one world (pipeline/join-blocks.mjs).
// Two made-up blocks side by side, at one height: a build holds its own block
// and the neighbour's column of cells beside it.

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { readSubtree, readTile } from "../pipeline/lib/glb-read.mjs";
import { joinBlocks } from "../pipeline/lib/join-blocks.mjs";
import { createProjection } from "../pipeline/lib/projection.mjs";
import { contentUri, subtreeUri, tileBounds, tileId } from "../pipeline/lib/quad-grid.mjs";
import { tileGlb, writeWorld } from "../pipeline/lib/tiles3d-write.mjs";
import { temporaryDir } from "./helpers.mjs";

const MATERIALS = JSON.parse(readFileSync(new URL("../assets/materials.json", import.meta.url), "utf8")).materials;
const [X, Y, WATER] = [2 ** 14 + 6_250, 2 ** 13 + 1_875, 2];
const [WEST, EAST] = [tileId(14, X, Y), tileId(14, X + 1, Y)];
const ORIGIN = tileBounds(14, X, Y);
const projection = createProjection({ lon: ORIGIN.east, lat: ORIGIN.south });

/** A tile that is one flat sheet of ground. */
function flat(L, x, y, height) {
  const b = tileBounds(L, x, y);
  const mm = (lon, lat) => projection.toPlan([lon, lat]).map((v) => Math.round(v * 1000));
  const [[w, s], [e, n]] = [mm(b.west, b.south), mm(b.east, b.north)];
  const positions = [[w, s], [e, s], [e, n], [w, n]].flatMap(([east, north]) => [east / 1000, height, -north / 1000]);
  const part = { node: "ground", feature: 0, group: -1, positions, normals: [0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0], indices: [0, 2, 1, 0, 3, 2] };
  return tileGlb({ level: 18 - L, palette: [["area:grass", "area_grass"]], parts: [part] }, { L, x, y, rectMm: [w, s, e, n], projection, materials: MATERIALS });
}

const under = (L, x, y) => Array.from({ length: 4 ** (L - 14) }, (_, i) => [L, x * 2 ** (L - 14) + (i % 2 ** (L - 14)), y * 2 ** (L - 14) + Math.floor(i / 2 ** (L - 14))]);
const start = (cell) => ({ name: cell, lat: ORIGIN.south, lon: ORIGIN.east, height_m: WATER, heading_deg: 0 });
const EAST_START = tileId(16, 4 * X + 4, 4 * Y);
const WEST_START = tileId(16, 4 * X + 3, 4 * Y);

/** Writes the build of one block: open water, but for one tile of ground beside the other block. */
function build(dir, block, { height = WATER, row = 8, ring = true, starts = [EAST_START, WEST_START], lon = projection.origin.lon } = {}) {
  const x = Number(block.split("/")[1]);
  const other = x === X ? X + 1 : X;
  const column = x === X ? 4 * X + 4 : 4 * X + 3;
  const inRing = ([L, i]) => ring && (L < 16 ? i === column >> (16 - L) : i >> (L - 16) === column);
  const addresses = [14, 15, 16, 17, 18].flatMap((L) => [...under(L, x, Y), ...under(L, other, Y).filter(inRing)]);
  const ground = tileId(18, x === X ? 16 * X + 15 : 16 * X + 16, 16 * Y + row);
  const tiles = addresses.map(([L, i, j]) => (L < 16 || tileId(L, i, j) === ground ? { L, x: i, y: j, glb: flat(L, i, j, L < 16 ? WATER : height) } : { L, x: i, y: j, openWater: true }));
  const metadata = { water_level_m: WATER, level_vertical_tolerance_m: [1, 1, 1, 1, 1], level_skirt_m: [1, 1, 1, 1, 1], draw_hysteresis_m: 1, starts: starts.map(start) };
  mkdirSync(dir, { recursive: true });
  writeWorld({ out: join(dir, "tiles"), tiles, metadata });
  writeFileSync(join(dir, "tiles", "library.json"), "{}\n");
  const grid_cells = addresses.filter(([L]) => L === 16).map((t) => tileId(...t));
  const car_starts = starts.map((cell) => ({ cell }));
  writeFileSync(join(dir, "world.json"), JSON.stringify({ format: "made-up", version: 1, coordinate_system: { origin_lon: lon }, water_level_m: WATER, levels: [], cells: grid_cells, grid_cells, car_start: car_starts[0], car_starts }));
  return dir;
}

const root = temporaryDir();
const west = build(join(root, "west"), WEST);
const east = build(join(root, "east"), EAST);
let count = 0;
const eastAs = (options) => new Map([[WEST, west], [EAST, build(join(root, `east${count += 1}`), EAST, options)]]);

test("two blocks become one world: each cell from its own block's build, once", () => {
  const out = join(root, "joined");
  const said = execFileSync(process.execPath, [fileURLToPath(new URL("../pipeline/join-blocks.mjs", import.meta.url)), out, `${EAST}=${east}`, `${WEST}=${west}`], { encoding: "utf8" });
  assert.doesNotMatch(said, /the world ends at/);
  const world = JSON.parse(readFileSync(join(out, "world.json"), "utf8"));
  assert.equal(world.grid_cells.length, 32);
  assert.equal(new Set(world.grid_cells).size, 32);
  assert.deepEqual(world.car_starts.map(({ cell }) => cell), [WEST_START, EAST_START]);
  for (const x of [X, X + 1]) {
    const page = readSubtree(readFileSync(join(out, "tiles", subtreeUri(14, x, Y))));
    for (const [L, i, j] of [16, 17, 18].flatMap((l) => under(l, x, Y))) assert.ok(page.available(L - 14, i - x * 2 ** (L - 14), j - Y * 2 ** (L - 14)));
  }
  // In the west build this tile is open water.
  const ground = [18, 16 * X + 16, 16 * Y + 8];
  const [L, x, y] = ground;
  assert.equal(readTile(readFileSync(join(out, "tiles", contentUri(...ground))), { L, x, y }).meshes()[0].kind, "ground");
});

test("a join refuses a step between two blocks, from ground to ground and from ground to open water", () => {
  const side = (row) => new RegExp(`${tileId(18, 16 * X + 15, 16 * Y + row)} east / ${tileId(18, 16 * X + 16, 16 * Y + row)}: .* gap 5 mm`);
  for (const row of [8, 9]) assert.throws(() => joinBlocks(eastAs({ height: WATER + 0.005, row })), side(row));
});

test("a join refuses builds of two origins", () => {
  assert.throws(() => joinBlocks(eastAs({ lon: 1 })), /different coordinate_system/);
});

test("a join refuses a block built without the cells beside it", () => {
  assert.throws(() => joinBlocks(eastAs({ ring: false, starts: [EAST_START] })), /was built without the cells .* beside it/);
});

test("a join refuses a cell only the neighbour's build holds", () => {
  const short = join(root, "short");
  cpSync(east, short, { recursive: true });
  const world = JSON.parse(readFileSync(join(short, "world.json"), "utf8"));
  writeFileSync(join(short, "world.json"), JSON.stringify({ ...world, grid_cells: world.grid_cells.filter((cell) => cell !== EAST_START) }));
  assert.throws(() => joinBlocks(new Map([[WEST, west], [EAST, short]])), new RegExp(`cells ${EAST_START}: in the build of block ${WEST}`));
});

test("a join names the blocks a build reaches into and that were not given", () => {
  assert.deepEqual(joinBlocks(new Map([[WEST, west]])).beyond, [EAST]);
});

test("a join refuses tiles of another format", () => {
  const old = join(root, "old");
  cpSync(east, old, { recursive: true });
  const file = join(old, "tiles", "tileset.json");
  const tileset = JSON.parse(readFileSync(file, "utf8"));
  tileset.metadata.properties.format_version -= 1;
  writeFileSync(file, JSON.stringify(tileset));
  assert.throws(() => joinBlocks(new Map([[EAST, old]])), new RegExp(`block ${EAST}: its tiles are format`));
});

test("a join refuses a world with no start in it", () => {
  assert.throws(() => joinBlocks(new Map([[EAST, build(join(root, "no-start"), EAST, { starts: [WEST_START] })]])), /no block has a start/);
});
