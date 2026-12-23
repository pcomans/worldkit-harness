// Made-up worlds for the "tileset" group's loader sections
// (game/tests/cesium_tileset_test.gd, PHP-241): one whole cell of flat
// ground written by the build's writer (tests/cesium/make-worlds.mjs
// writeFlatWorld: meshopt tiles, the contract's files), and the same world
// with one tile file taken away after writing (its subtree still says it is
// built): a level-3 tile (T3, grid level 15) and a level-0 tile (T0, grid
// level 18). No real place.
//
//   node tests/cesium/tileset-worlds.mjs --out=<an empty or missing directory>
//
// Writes <out>/<name>/tileset.json for each name in TILESET_WORLDS.
// For translated tests of CesiumJS 1.148 / cesium-native v0.67.0, Apache
// License 2.0: sources, copyright and changes in tests/cesium/support.mjs.

import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync, rmSync } from "node:fs";
import { join } from "node:path";

import { objectLibrary } from "../../pipeline/lib/object-models.mjs";
import { contentUri } from "../../pipeline/lib/quad-grid.mjs";
import { writeFlatWorld } from "./make-worlds.mjs";

/** The cell (grid level 16): the south-west cell of its T4 block, near 19.9° N. */
export const CELL = Object.freeze([80000, 40000]);

/** name -> the tile ([L, x, y]) whose file is taken away, or null. */
export const TILESET_WORLDS = Object.freeze({
  one: null,
  "missing-t3": [15, CELL[0] >> 1, CELL[1] >> 1],
  "missing-t0": [18, CELL[0] * 4 + 1, CELL[1] * 4 + 2],
});

export function writeTilesetWorld(out, name) {
  if (!(name in TILESET_WORLDS)) throw new Error(`no tileset world ${name}`);
  writeFlatWorld(out, { cells: [CELL], start: CELL });
  const { variants } = JSON.parse(readFileSync(new URL("../../game/trees/models.json", import.meta.url)));
  writeFileSync(join(out, "library.json"), JSON.stringify(objectLibrary(new Map(Object.entries(variants)))));
  const gone = TILESET_WORLDS[name];
  if (gone) {
    const file = join(out, contentUri(...gone));
    if (!existsSync(file)) throw new Error(`${file}: the tile to take away was not written`);
    rmSync(file);
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const arg = process.argv.slice(2).find((a) => a.startsWith("--out="));
  if (!arg) throw new Error("usage: node tests/cesium/tileset-worlds.mjs --out=<an empty or missing directory>");
  const out = arg.slice("--out=".length);
  if (existsSync(out) && readdirSync(out).length > 0) throw new Error(`${out} is not empty: the worlds are written into an empty directory`);
  for (const name of Object.keys(TILESET_WORLDS)) {
    const dir = join(out, name);
    mkdirSync(dir, { recursive: true });
    writeTilesetWorld(dir, name);
    console.log(`tileset world ${name}: ${dir}`);
  }
}
