// [Build the world] Puts blocks built on their own together as one world.
//
//   node pipeline/join-blocks.mjs <output-dir> <block build> [...]
//
// Each block is a T4 tile, built on any machine by tools/main-build.mjs
// --block. A block build is its folder in that store, with complete.json: the
// code, place, data and tools it names must be the same for all, and so must a
// building's files in the blocks that hold it. A block may be older than a change
// to the land, a tunnel say, in cells it does not hold: the join names those that
// have to be built again. WK_WORLD_ROOT is committed at the world joined. The output
// holds what the player reads (tiles/, and assets/ as the world at WK_WORLD_ROOT
// pins them, read from WK_ASSETS), world.json, and complete.json, with which
// tools/world-release.mjs publishes it; the builds' lists (todo.json,
// walls.json) are not joined. Blocks that do not meet are refused
// (lib/join-blocks.mjs).

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

import { finishRoofs } from "./roofs/assemble.mjs";
import { createProjection } from "./lib/projection.mjs";
import { loadPlace } from "./lib/place.mjs";
import { readOsmFeatures } from "./lib/osm.mjs";
import { worldAssets } from "../tools/world-assets.mjs";
import { verify } from "./lib/file-inventory.mjs";
import { builtBlocks, joinBlocks, joinedRecord } from "./lib/join-blocks.mjs";
import { OBJECT_LIBRARY_FILE } from "./lib/object-models.mjs";
import { writeWorld } from "./lib/tiles3d-write.mjs";
import { stableJson } from "./lib/util.mjs";

const [out, ...dirs] = process.argv.slice(2);
if (!out || !dirs.length) {
  console.error("usage: node pipeline/join-blocks.mjs <output-dir> <block build> [...]");
  process.exit(2);
}
const root = process.env.WK_WORLD_ROOT;
if (!root) throw new Error("Set WK_WORLD_ROOT to the world the blocks were built from: the joined world has its land and ships its assets");
const { builds, failing, record } = builtBlocks(dirs.map((dir) => resolve(dir)), root);
const pinned = JSON.parse(readFileSync(join(root, "assets.lock.json"), "utf8")).commit;
if (pinned !== record.assets.commit) throw new Error(`${root} pins the assets of ${pinned}, and the blocks were built with those of ${record.assets.commit}`);
if (existsSync(out)) throw new Error(`${out} exists: name a new folder`);
const { tiles, metadata, world, library, beyond, bare } = joinBlocks(builds);
mkdirSync(out, { recursive: true });
worldAssets(root, process.env.WK_ASSETS, join(out, "assets"));
verify(join(out, "assets"), record.assets.files);
const {origin_lon:lon,origin_lat:lat}=world.coordinate_system;
const projection=createProjection({lon,lat});
const models=JSON.parse(library);
finishRoofs({tiles,projection,library:models,assets:join(out,"assets"),out,features:()=>{
  const place=loadPlace(join(root,record.place,"place.json"));
  return readOsmFeatures(place.osm,projection,place.road_surveys);
}});
const written = writeWorld({ out: join(out, "tiles"), tiles, metadata });
writeFileSync(join(out, "tiles", OBJECT_LIBRARY_FILE), JSON.stringify(models)+"\n");
writeFileSync(join(out, "world.json"), stableJson(world));
writeFileSync(join(out, "complete.json"), JSON.stringify(joinedRecord(out, record), null, 1));
console.log(`joined ${builds.size} blocks: ${world.grid_cells.length} cells, ${written.tiles} tiles, no step to be seen where they meet`);
for (const [block, verdict] of failing) console.log(`block ${block} FAILS ITS OWN CHECKS: ${verdict}`);
if (beyond.length) console.log(`the world ends at blocks the builds hold cells of and that were not given: ${beyond.join(", ")}`);
if (bare.length) console.log(`only sea is drawn where the map has a bridge or a pier, their blocks not given: ${bare.join(", ")}`);
