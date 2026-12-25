// A block built by itself draws its ground, roads, bridges and buildings as a
// build of the whole place does, byte for byte: which other cells a build
// holds may not move anything in a tile. That is what lets blocks be built on
// separate machines and joined. A coarser tile (T3) covers four cells: it is
// compared where the whole place has no other cell in it.

import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdirSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

import { EAST_CELL, LOOK_WAYS, WEST_CELL, writeWorldPlace } from "./fixtures/world-place.mjs";
import { temporaryDir } from "./helpers.mjs";

// Two houses with a stepped wall between them, one in each cell: from afar an
// outline is simplified only where that keeps it out of the house next door.
const STEPS = [[0, 180], [0, 184], [0.4, 184], [0.4, 188], [0, 188], [0, 192]];
const HOUSES = [[301, [[-14, 192], [-14, 180]]], [302, [[14, 192], [14, 180]]]]
  .map(([id, back]) => ({ id, points: [...STEPS, ...back, STEPS[0]], tags: { building: "yes", height: "9" } }));

const BUILD = fileURLToPath(new URL("../pipeline/build-slice.mjs", import.meta.url));

test("a cell built alone writes the tiles it has in a build of the whole place", { timeout: 300_000 }, async () => {
  const root = temporaryDir();
  // The place's bridges conflict on purpose, so the build ends with a verdict against it: the tiles are what is compared.
  const tilesOf = (name, args) => new Promise((done) => {
    const dir = join(root, name);
    mkdirSync(dir);
    const { place } = writeWorldPlace(join(dir, "input"), { buildingFile: "drawn", looks: "set", lookWays: [...LOOK_WAYS, ...HOUSES], decks: true });
    const env = { ...process.env, WK_CACHE_ROOT: join(dir, "cache"), WK_CACHE_REMOTE: "", WK_PUBLIC_BUILD_CACHE: "off" };
    execFile(process.execPath, [BUILD, place, join(dir, "out"), "--grade", ...args], { cwd: dir, env, maxBuffer: 64 * 2 ** 20 }, () => {
      const tiles = join(dir, "out", "tiles");
      done(new Map(readdirSync(tiles, { recursive: true }).filter((file) => /[/\\]1[5-8][/\\]\d+[/\\]\d+\.glb$/.test(file)).map((file) => [file, readFileSync(join(tiles, file))])));
    });
  });
  const [whole, ...alone] = await Promise.all([
    tilesOf("whole", [`--start=${EAST_CELL}`]),
    ...[EAST_CELL, WEST_CELL].map((cell, k) => tilesOf(`alone${k}`, [`--cells=${cell}`, `--start=${cell}`])),
  ]);
  for (const tiles of alone) assert.equal(tiles.size, 22, "a cell has 1 + 4 + 16 tiles, and one coarser tile over it");
  const address = (file) => file.match(/(\d+)[/\\](\d+)[/\\](\d+)\.glb$/).slice(1).map(Number);
  const cellsUnder = (x, y) => [...whole.keys()].map(address).filter(([L, i, j]) => L === 16 && i >> 1 === x && j >> 1 === y).length;
  const comparable = (file) => { const [L, x, y] = address(file); return L > 15 || cellsUnder(x, y) === 1; };
  assert.ok(alone.some((tiles) => [...tiles.keys()].some((file) => address(file)[0] === 15 && comparable(file))));
  assert.deepEqual(alone.flatMap((tiles) => [...tiles].filter(([file, bytes]) => comparable(file) && !whole.get(file)?.equals(bytes)).map(([file]) => file)), []);
});
