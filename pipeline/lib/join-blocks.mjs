// Blocks built on their own, put together as one world (docs/WORLD.md, Building in blocks).
//
// A block is a T4 tile and everything under it. Its build also holds the
// cells round it, so that what it draws near its sides is what its neighbour
// draws there; those cells are left out here, each cell coming from its own
// block. Nothing is moved to make blocks fit: blocks that do not are refused.

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { readSubtree } from "./glb-read.mjs";
import { OBJECT_LIBRARY_FILE } from "./object-models.mjs";
import { contentUri, subtreeUri, tileId } from "./quad-grid.mjs";
import { refuseDifferingSides } from "./tile-sides.mjs";
import { FORMAT_VERSION } from "./tiles3d-write.mjs";

const parse = (id) => id.split("/").map(Number);
const blockOf = (L, x, y) => tileId(14, Math.floor(x / 2 ** (L - 14)), Math.floor(y / 2 ** (L - 14)));

/** A build's tiles in one block: [{ L, x, y, glb or openWater: true }]. */
function tilesOf(dir, block) {
  const [, x0, y0] = parse(block);
  const page = join(dir, "tiles", subtreeUri(14, x0, y0));
  if (!existsSync(page)) throw new Error(`block ${block}: ${dir} has no tiles in it`);
  const subtree = readSubtree(readFileSync(page));
  const tiles = [];
  for (let d = 0; d <= 4; d += 1) for (let i = 0; i < 2 ** d; i += 1) for (let j = 0; j < 2 ** d; j += 1) {
    if (!subtree.available(d, i, j)) continue;
    const t = { L: 14 + d, x: x0 * 2 ** d + i, y: y0 * 2 ** d + j };
    tiles.push(subtree.content(d, i, j) ? { ...t, glb: readFileSync(join(dir, "tiles", contentUri(t.L, t.x, t.y))) } : { ...t, openWater: true });
  }
  return tiles;
}

/**
 * builds: Map block ("14/<x>/<y>") -> the folder build-slice.mjs wrote.
 * Returns { tiles, metadata, world, library, beyond }: writeWorld's tiles and
 * metadata, world.json, the object library's text, and the blocks the builds
 * hold cells of that are not given. Refused, by name: tiles of another
 * format; builds that differ in what holds for the whole world (its origin, water
 * level, tile levels, object library); a cell its own block's build leaves
 * out and another's holds; a block built without a cell beside it that the
 * world has; a world with no start; and sides that differ between blocks.
 */
export function joinBlocks(builds) {
  const blocks = [...builds].map(([block, dir]) => {
    const world = JSON.parse(readFileSync(join(dir, "world.json"), "utf8"));
    const properties = JSON.parse(readFileSync(join(dir, "tiles", "tileset.json"), "utf8")).metadata.properties;
    const { starts_name, starts_lat, starts_lon, starts_height_m, starts_heading_deg, ...metadata } = properties;
    const starts = starts_name.map((name, i) => ({ name, lat: starts_lat[i], lon: starts_lon[i], height_m: starts_height_m[i], heading_deg: starts_heading_deg[i] }));
    const mine = (cell) => blockOf(...parse(cell)) === block;
    return { block, world, metadata, starts, mine, holds: new Set(world.grid_cells), library: readFileSync(join(dir, "tiles", OBJECT_LIBRARY_FILE), "utf8"), tiles: tilesOf(dir, block) };
  });
  for (const b of blocks) if (b.metadata.format_version !== FORMAT_VERSION) throw new Error(`block ${b.block}: its tiles are format ${b.metadata.format_version}, not ${FORMAT_VERSION}: build it again`);
  const [first] = blocks;
  const common = ({ world: { format, version, coordinate_system, water_level_m, levels }, metadata, library }) => ({ format, version, coordinate_system, water_level_m, levels, metadata, library });
  for (const b of blocks) for (const [what, value] of Object.entries(common(b))) {
    if (JSON.stringify(value) !== JSON.stringify(common(first)[what])) throw new Error(`blocks ${first.block} and ${b.block} were built with a different ${what}`);
  }

  const cells = blocks.flatMap((b) => b.world.grid_cells.filter(b.mine));
  const built = new Set(cells);
  for (const b of blocks) {
    const lost = b.world.grid_cells.filter((cell) => builds.has(blockOf(...parse(cell))) && !built.has(cell));
    if (lost.length) throw new Error(`cells ${lost.join(", ")}: in the build of block ${b.block}, and not in their own block's`);
    const beside = b.world.grid_cells.filter(b.mine).flatMap((cell) => {
      const [L, x, y] = parse(cell);
      return [-1, 0, 1].flatMap((i) => [-1, 0, 1].map((j) => tileId(L, (x + i + 2 ** (L + 1)) % 2 ** (L + 1), y + j)));
    });
    const without = [...new Set(beside)].filter((cell) => built.has(cell) && !b.holds.has(cell));
    if (without.length) throw new Error(`block ${b.block} was built without the cells ${without.join(", ")} beside it: add them to its build's --cells`);
  }

  const order = (a, b) => { const [, ax, ay] = parse(a); const [, bx, by] = parse(b); return ay - by || ax - bx; };
  const starts = blocks.flatMap((b) => b.starts.filter(({ name }) => b.mine(name))).sort((a, b) => order(a.name, b.name));
  if (!starts.length) throw new Error("no block has a start in its own cells: build one with --start=<one of its cells>");
  const tiles = blocks.flatMap((b) => b.tiles);
  refuseDifferingSides(tiles, first.world.water_level_m);

  const own = (key) => blocks.flatMap((b) => (b.world[key] ?? []).filter(b.mine));
  const carStarts = blocks.flatMap((b) => b.world.car_starts.filter(({ cell }) => b.mine(cell))).sort((a, b) => order(a.cell, b.cell));
  const seaCells = own("sea_cells").sort(order);
  const { format, version, coordinate_system, water_level_m, levels } = first.world;
  const beyond = [...new Set(blocks.flatMap((b) => b.world.grid_cells.map((cell) => blockOf(...parse(cell)))))].filter((block) => !builds.has(block)).sort(order);
  return {
    tiles, beyond, library: first.library, metadata: { ...first.metadata, starts },
    world: { format, version, coordinate_system, water_level_m, levels, cells: own("cells").sort(), grid_cells: cells.sort(order), ...(seaCells.length ? { sea_cells: seaCells } : {}), car_start: carStarts[0], car_starts: carStarts },
  };
}
