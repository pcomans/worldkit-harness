// [Build the world] Puts blocks built on their own together as one world.
//
//   node pipeline/join-blocks.mjs <output-dir> 14/<x>/<y>=<build-dir> [...]
//
// Each block is a T4 tile, built by build-slice.mjs with --cells naming its
// cells and every cell round them, on any machine. The output holds what the
// player reads (tiles/) and world.json; the builds' lists (todo.json,
// walls.json) are not joined. Blocks that do not meet are refused
// (lib/join-blocks.mjs).

import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

import { joinBlocks } from "./lib/join-blocks.mjs";
import { OBJECT_LIBRARY_FILE } from "./lib/object-models.mjs";
import { writeWorld } from "./lib/tiles3d-write.mjs";
import { stableJson } from "./lib/util.mjs";

const [out, ...named] = process.argv.slice(2);
const builds = new Map(named.map((arg) => /^(14\/\d+\/\d+)=(.+)$/.exec(arg)?.slice(1) ?? [null, arg]));
if (!out || !named.length || builds.has(null) || builds.size !== named.length) {
  console.error("usage: node pipeline/join-blocks.mjs <output-dir> 14/<x>/<y>=<build-dir> [...], each block once");
  process.exit(2);
}
if (existsSync(out)) throw new Error(`${out} exists: name a new folder`);
const { tiles, metadata, world, library, beyond } = joinBlocks(new Map([...builds].map(([block, dir]) => [block, resolve(dir)])));
mkdirSync(out, { recursive: true });
const written = writeWorld({ out: join(out, "tiles"), tiles, metadata });
writeFileSync(join(out, "tiles", OBJECT_LIBRARY_FILE), library);
writeFileSync(join(out, "world.json"), stableJson(world));
console.log(`joined ${builds.size} blocks: ${world.grid_cells.length} cells, ${written.tiles} tiles, every shared side the same in both tiles`);
if (beyond.length) console.log(`the world ends at blocks the builds hold cells of and that were not given: ${beyond.join(", ")}`);
