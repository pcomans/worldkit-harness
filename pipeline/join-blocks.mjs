// [Build the world] Puts blocks built on their own together as one world.
//
//   node pipeline/join-blocks.mjs <output-dir> <block build> [...]
//
// Each block is a T4 tile, built on any machine by tools/main-build.mjs
// --block. A block build is its folder in that store, with complete.json: the
// code, place, data and tools it names must be the same for all, and so must a
// building's files in the blocks that hold it. The output
// holds what the player reads (tiles/) and world.json; the builds' lists (todo.json,
// walls.json) are not joined. Blocks that do not meet are refused
// (lib/join-blocks.mjs).

import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

import { builtBlocks, joinBlocks } from "./lib/join-blocks.mjs";
import { OBJECT_LIBRARY_FILE } from "./lib/object-models.mjs";
import { writeWorld } from "./lib/tiles3d-write.mjs";
import { stableJson } from "./lib/util.mjs";

const [out, ...dirs] = process.argv.slice(2);
if (!out || !dirs.length) {
  console.error("usage: node pipeline/join-blocks.mjs <output-dir> <block build> [...]");
  process.exit(2);
}
const { builds, failing } = builtBlocks(dirs.map((dir) => resolve(dir)));
if (existsSync(out)) throw new Error(`${out} exists: name a new folder`);
const { tiles, metadata, world, library, beyond, bare } = joinBlocks(builds);
mkdirSync(out, { recursive: true });
const written = writeWorld({ out: join(out, "tiles"), tiles, metadata });
writeFileSync(join(out, "tiles", OBJECT_LIBRARY_FILE), library);
writeFileSync(join(out, "world.json"), stableJson(world));
console.log(`joined ${builds.size} blocks: ${world.grid_cells.length} cells, ${written.tiles} tiles, every shared side the same in both tiles`);
for (const [block, verdict] of failing) console.log(`block ${block} FAILS ITS OWN CHECKS: ${verdict}`);
if (beyond.length) console.log(`the world ends at blocks the builds hold cells of and that were not given: ${beyond.join(", ")}`);
if (bare.length) console.log(`only sea is drawn where the map has a bridge or a pier, their blocks not given: ${bare.join(", ")}`);
