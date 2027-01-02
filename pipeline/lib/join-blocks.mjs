// Blocks built on their own, put together as one world (docs/WORLD.md, Building in blocks).
//
// A block is a T4 tile and everything under it. Its build also holds the
// cells round it, so that what it draws near its sides is what its neighbour
// draws there; those cells are left out here, each cell coming from its own
// block. Nothing is moved to make blocks fit: blocks that do not are refused.

import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { digest, inventory, verify } from "./file-inventory.mjs";
import { readSubtree } from "./glb-read.mjs";
import { OBJECT_LIBRARY_FILE } from "./object-models.mjs";
import { createProjection } from "./projection.mjs";
import { contentUri, span, subtreeUri, tileId, tileSizeM, tilesRound } from "./quad-grid.mjs";
import { seaTiles } from "./sea-tiles.mjs";
import { outward } from "./start-stretch.mjs";
import { tileApart } from "./tile-apart.mjs";
import { refuseDifferingSides } from "./tile-sides.mjs";
import { FORMAT_VERSION } from "./tiles3d-write.mjs";
import { landFiles } from "../../tools/lib/place-files.mjs";

// The most the ground may step where two blocks meet, as near as a car comes
// to it: a centimetre is not seen, and a tile's skirt closes it.
const STEP_M = 0.01;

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

// How far T0 tile (x, y)'s west side lies east of block (x0, y0)'s, and how wide a T0 tile of the block is, both in T0 tiles where none is widened.
function eastOf(x0, y0, x, y) {
  const round = 2 ** 19, wide = span(14, y0), off = x * span(18, y) - 16 * x0 * wide;
  return { off: ((off + round / 2) % round + round) % round - round / 2, wide };
}

/** Whether a point of a T0 tile beside a block, in the tile's frame (metres east and south of its north-west corner), lies in the half next to the block. */
export function halfNextTo(block, { L, x, y }) {
  const [, x0, y0] = parse(block), { W, H } = tileSizeM(L, y), { off, wide } = eastOf(x0, y0, x, y);
  return ([px, , pz]) => (off < 0 ? px >= W / 2 : off >= 16 * wide ? px <= W / 2 : true) && (y < 16 * y0 ? pz <= H / 2 : y === 16 * (y0 + 1) ? pz >= H / 2 : true);
}

/** Each block's build also draws its neighbour's tiles, from the same map and
 * survey. Those that touch the block must show what the neighbour's own do,
 * and what stands on the ground as near as two T0 tiles of one surface may
 * lie, each near_m off it on its own side; a bridge, which no check of the
 * sides sees, as near as one: what differs there (a bridge's height, a building one side does
 * not have) is seen where the blocks meet. Farther out the build knows too little, so of the ground only
 * the half of the tile next to the block counts: what the ring's outer side
 * does to a road fades on the way in.
 * The sea made here is held to it as a block is: where a build draws more than
 * sea, a bridge say, that block has to be built. */
function refuseDifferingCopies(blocks, sea, built, near_m, bare) {
  const own = new Map([...blocks, { tiles: sea }].flatMap((b) => b.tiles.filter((t) => t.L === 18).map((t) => [tileId(t.L, t.x, t.y), t])));
  const near = ({ ground, decks }) => ground <= 2 * near_m + STEP_M && decks <= near_m;
  const alike = (a, b, nextTo) => (a?.glb && b?.glb ? Buffer.compare(a.glb, b.glb) === 0 || near(tileApart(a, a.glb, b.glb, nextTo)) : a?.openWater === true && b?.openWater === true);
  const seaOnly = new Set(sea.filter((t) => t.L === 14).map((t) => tileId(t.L, t.x, t.y)));
  const others = [...blocks.map((b) => b.block), ...seaOnly];
  const toBuild = new Set();
  for (const b of blocks) for (const other of others) {
    if (other === b.block || !b.world.grid_cells.some((cell) => blockOf(...parse(cell)) === other)) continue;
    const [, x0, y0] = parse(b.block);
    const touches = ({ L, x, y }) => {
      if (L !== 18 || y < 16 * y0 - 1 || y > 16 * (y0 + 1)) return false;
      const { off, wide } = eastOf(x0, y0, x, y);
      return off >= -span(L, y) && off <= 16 * wide;
    };
    const copies = tilesOf(b.dir, other).filter((t) => touches(t) && built.has(tileId(16, t.x >> 2, t.y >> 2)));
    const differing = copies.map((t) => [tileId(t.L, t.x, t.y), t]).filter(([id, t]) => !alike(t, own.get(id), halfNextTo(b.block, t))).map(([id]) => id);
    if (differing.length && seaOnly.has(other)) toBuild.add(other);
    else if (differing.length) throw new Error(`blocks ${b.block} and ${other} draw ${differing.join(", ")} differently, where they meet`);
  }
  if (toBuild.size) throw new Error(`more than sea is drawn in ${[...toBuild].join(", ")}, where no block is given: build these too${bare.length ? ` (the map has a bridge or a pier in the sea of ${bare.join(", ")})` : ""}`);
}

/** Refuses blocks built before the land they hold changed. A bridge, a structure, a
 * piece or a decision on a spot names the cells it stands in (landFiles), and every
 * block that holds one of them, its own or round it, has to be built from the files
 * of `now`. Farther off such a file reaches a block only along a road or a bridge.
 * That leads through the blocks built again, and joinBlocks refuses them where what
 * they draw at their sides is not what the older ones do. One in cells that no block read holds would be missing. Any other file of the land is every block's.
 * read: [{ block, places, shared, holds }]; root: the places' checkout. */
function refuseOlderLand(read, root, place, now) {
  const at = new Map(), older = new Map();
  for (const { block, places, shared, holds } of read) {
    if (shared === now.shared) continue;
    if (!at.has(places)) at.set(places, landFiles(root, places, place));
    const was = at.get(places);
    if (was.shared !== shared) throw new Error(`block ${block}: its record names land files (${shared}) that are not those this join reads at ${places}, which it says it was built from (${was.shared}): the record is wrong, or what counts as land (tools/lib/place-files.mjs) has changed since`);
    const differing = (a, b, said) => [...new Set([...a.keys(), ...b.keys()])].filter((name) => said(a.get(name)) !== said(b.get(name)));
    const [all] = differing(was.everywhere, now.everywhere, (blob) => blob);
    if (all) throw new Error(`block ${block} was built with another ${all}, which is every block's: build them all again`);
    const heldBy = (name, blocks) => [was, now].some(({ folders }) => folders.get(name)?.cells.some((cell) => blocks.some((b) => b.holds.has(cell))));
    const changed = differing(was.folders, now.folders, (folder) => folder?.sha256), nowhere = changed.filter((name) => !heldBy(name, read));
    if (nowhere.length) throw new Error(`no block given holds the cells of ${nowhere.sort().join(", ")}, which changed since block ${block} was built: give the blocks that do, or correct its coverage.json`);
    const held = changed.filter((name) => heldBy(name, [{ holds }]));
    if (held.length) older.set(block, held);
  }
  if (older.size) throw new Error(`the land changed in cells that blocks hold since they were built. Build again ${[...older.keys()].sort().join(", ")}: ${[...new Set([...older.values()].flat())].sort().join(", ")}`);
}

/** The blocks main-build.mjs built in `dirs`: { builds: Map block -> its output,
 * failing: [[block, verdict]] of those that fail their own checks, record: what
 * joinedRecord() keeps of them }. root: the places' checkout, at the commit the world is of, which the record
 * names (`land`). Refused: tiles changed since the block was built. Each must have been built from the same code, place, data and tools, from the
 * land's files of that commit in the cells it holds (refuseOlderLand), and from the
 * same files of every building and tree that both hold (tools/lib/place-files.mjs): one
 * edited since asks for the blocks that hold it to be built again, no others.
 * Code changed since, to build a block that stopped, say, does too, unless it is
 * shown to change nothing: a block given twice, built by the older code and by the
 * newer, with the same tiles file for file and the same verdict. Its first is joined.
 * More such blocks show more. The record names them, with both builds (`alike`). */
export function builtBlocks(dirs, root) {
  const world = commitOf(root);
  const blocks = new Map();
  const given = new Map();
  const failing = [];
  const joined = [];
  const read = [];
  const alike = []; // the blocks two commits built alike
  let first;
  for (const dir of dirs) {
    const { key, places, flags, harness, place, shared, look, onLand, data, toolchain, verdict, release, previewInputs } = JSON.parse(readFileSync(join(dir, "complete.json"), "utf8"));
    const block = flags.find((flag) => flag.startsWith("--block="))?.slice(8);
    if (!block) throw new Error(`${dir} is not the build of a block (main-build.mjs --block)`);
    const twin = given.get(block);
    if (twin?.harness === harness) throw new Error(`block ${block} is given twice`);
    const shipped = release ?? previewInputs;
    if (!shipped) throw new Error(`block ${block}: its build names no assets, so what it draws with is not known (main-build.mjs)`);
    verify(join(dir, "out", "tiles"), shipped.files.tiles);
    const assets = { commit: shipped.assets, downloads: shipped.downloads, files: shipped.files.assets };
    const from = { harness, place, look, data, toolchain, assets, flags: flags.filter((flag) => !flag.startsWith("--block=")) };
    first ??= { block, from };
    for (const [what, value] of Object.entries(from)) {
      if (what === "harness") continue; // below, once all are read
      if (JSON.stringify(value) !== JSON.stringify(first.from[what])) throw new Error(`blocks ${first.block} and ${block} were built with a different ${what}: ${JSON.stringify(first.from[what]).slice(0, 300)} and ${JSON.stringify(value).slice(0, 300)}`);
    }
    const holds = new Set(JSON.parse(readFileSync(join(dir, "out", "world.json"), "utf8")).grid_cells);
    read.push({ block, places, shared, holds });
    if (twin) {
      const [a, b] = [twin.tiles, shipped.files.tiles];
      const other = [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((path) => JSON.stringify(a[path]) !== JSON.stringify(b[path])).sort();
      if (other.length || JSON.stringify([twin.onLand, twin.verdict]) !== JSON.stringify([onLand, verdict])) throw new Error(`block ${block} is given twice, and the code of ${twin.harness} and of ${harness} does not build it alike: ${other.length ? `${other.length} tile files differ (${other.slice(0, 3).join(", ")})` : "the building files it was given or its verdict differ"}`);
      alike.push({ block, builds: [twin, { harness, key }].map(({ harness: by, key: as }) => ({ harness: by, key: as })) });
      continue;
    }
    joined.push({ block, key, places, verdict });
    blocks.set(block, join(dir, "out"));
    given.set(block, { harness, key, verdict, tiles: shipped.files.tiles, onLand, holds });
    if (verdict) failing.push([block, verdict]);
  }
  const commits = new Set([first.from.harness]);
  for (const _ of alike) for (const { builds } of alike) if (builds.some((b) => commits.has(b.harness))) for (const b of builds) commits.add(b.harness);
  for (const [block, { harness }] of given) if (!commits.has(harness)) throw new Error(`blocks ${first.block} and ${block} were built with a different harness: "${first.from.harness}" and "${harness}", and no block is given built by both`);
  for (const [block, { onLand }] of given) for (const [other, there] of given) for (const [path, { cells, sha256 }] of Object.entries(onLand)) {
    if (there.onLand[path]?.sha256 !== sha256 && cells.some((cell) => there.holds.has(cell))) throw new Error(`blocks ${block} and ${other} were built with different files in ${path}: build the older one again`);
  }
  const now = landFiles(root, world, first.from.place);
  refuseOlderLand(read, root, first.from.place, now);
  const { look, assets, ...from } = first.from;
  // joinBlocks reads what is the whole place's, its sea, from the first: one built from the land of now.
  const old = new Map(read.map(({ block, shared }) => [block, shared !== now.shared]));
  return { builds: new Map([...blocks].sort(([a], [b]) => old.get(a) - old.get(b))), failing, record: { joined, ...from, land: world, ...(alike.length ? { alike } : {}), assets } };
}

/** A joined world's complete.json: the blocks it was made of and every file it
 * ships, so that world-release.mjs can pack it as it packs one build. */
export function joinedRecord(out, { assets: { commit, downloads, files }, ...record }) {
  const failed = record.joined.filter(({ verdict }) => verdict).length;
  const content = {
    ...record, verdict: failed ? `${failed} of ${record.joined.length} blocks fail their own checks` : "",
    release: { assets: commit, downloads, files: { assets: files, tiles: inventory(join(out, "tiles")) } },
  };
  return { key: joinedKey(content), ...content };
}

/** What names a joined world: all of its record but the name itself. */
export const joinedKey = ({ key, ...content }) => digest(JSON.stringify(content));

/** The commit a checkout is at, for that record. */
export function commitOf(repo) {
  const git = (...args) => execFileSync("git", ["-C", repo, ...args], { encoding: "utf8" }).trim();
  const edited = git("status", "--porcelain");
  if (edited) throw new Error(`Commit first, the world's record names the commit. ${repo} has edits:\n${edited}`);
  return git("rev-parse", "HEAD");
}

/**
 * builds: Map block ("14/<x>/<y>") -> the folder build-slice.mjs wrote.
 * Returns { tiles, metadata, world, library, beyond, bare }: writeWorld's tiles and
 * metadata, world.json, the object library's text, and the blocks the builds
 * hold cells of that are not given and not sea, and those made as sea alone
 * though the map has a bridge or a pier there. Refused, by name: tiles of another
 * format; builds that differ in what holds for the whole world (its origin, water
 * level, tile levels, object library); a cell its own block's build leaves
 * out and another's holds; a block built without a cell beside it that the
 * world has; a world with no start; sides that differ between blocks; and
 * tiles where two blocks meet that they draw differently.
 */
export function joinBlocks(builds) {
  const blocks = [...builds].map(([block, dir]) => {
    const world = JSON.parse(readFileSync(join(dir, "world.json"), "utf8"));
    const properties = JSON.parse(readFileSync(join(dir, "tiles", "tileset.json"), "utf8")).metadata.properties;
    const { starts_name, starts_lat, starts_lon, starts_height_m, starts_heading_deg, ...metadata } = properties;
    const starts = starts_name.map((name, i) => ({ name, lat: starts_lat[i], lon: starts_lon[i], height_m: starts_height_m[i], heading_deg: starts_heading_deg[i] }));
    const mine = (cell) => blockOf(...parse(cell)) === block;
    return { block, dir, world, metadata, starts, mine, holds: new Set(world.grid_cells), library: readFileSync(join(dir, "tiles", OBJECT_LIBRARY_FILE), "utf8"), tiles: tilesOf(dir, block) };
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
      return tilesRound(L, x, y).map((t) => tileId(L, t.x, t.y));
    });
    const without = [...new Set(beside)].filter((cell) => built.has(cell) && !b.holds.has(cell));
    if (without.length) throw new Error(`block ${b.block} was built without the cells ${without.join(", ")} beside it: add them to its build's --cells`);
  }

  const order = (a, b) => { const [, ax, ay] = parse(a); const [, bx, by] = parse(b); return ay - by || ax - bx; };
  // The first is where the player starts: found from the middle of the land outward, as in a build of the whole place.
  const own = (key) => blocks.flatMap((b) => (b.world[key] ?? []).filter(b.mine));
  const rank = new Map(outward(own("cells").sort()).map((cell, k) => [cell, k]));
  const fromMiddle = (a, b) => rank.get(a) - rank.get(b);
  const starts = blocks.flatMap((b) => b.starts.filter(({ name }) => b.mine(name))).sort((a, b) => fromMiddle(a.name, b.name));
  if (!starts.length) throw new Error("none of these blocks has a road the car may start on: join one that has");
  // The place's sea, as every block's build lists it, where no block is given.
  const { sea_area } = JSON.parse(readFileSync(join(first.dir, "todo.json"), "utf8"));
  const sea = sea_area ? [...sea_area.sea, ...sea_area.shore_built].filter((cell) => !builds.has(blockOf(...parse(cell)))) : [];
  for (const cell of sea) built.add(cell);
  const { origin_lon: lon, origin_lat: lat } = first.world.coordinate_system;
  const drawn = blocks.flatMap((b) => b.tiles);
  const water = seaTiles({ sea, built, blocks: drawn, projection: createProjection({ lon, lat }), water: first.world.water_level_m, skirts: first.metadata.level_skirt_m });
  const tiles = [...drawn, ...water];
  const drawable = ({ kind }) => /\b(bridge=yes|man_made=(bridge|pier))\b/u.test(kind);
  const seaHere = new Set(sea);
  const bare = [...new Set((sea_area?.standing ?? []).filter(({ code, features }) => seaHere.has(code) && features.some(drawable)).map(({ code }) => blockOf(...parse(code))))].sort(order);
  // Two builds grade a road by what each knows of the roads it leads to, and
  // that fades to millimetres at the side: both have every point there, at
  // nearly one height. The two farthest levels may step by what they keep to
  // their surface: from there it is not seen.
  const [near_m, , , ...far] = first.metadata.level_vertical_tolerance_m;
  const stepOf = { 18: STEP_M, 17: STEP_M, 16: STEP_M, 15: far[0], 14: far[1] };
  refuseDifferingSides(tiles, first.world.water_level_m, ({ a, b, only_a, only_b, gap_mm }) => {
    const [t, u] = [parse(a), parse(b)];
    return blockOf(...t) !== blockOf(...u) && only_a + only_b === 0 && gap_mm <= 1000 * stepOf[t[0]];
  });
  refuseDifferingCopies(blocks, water, built, near_m, bare);

  const carStarts = blocks.flatMap((b) => b.world.car_starts.filter(({ cell }) => b.mine(cell))).sort((a, b) => fromMiddle(a.cell, b.cell));
  const seaCells = [...own("sea_cells"), ...sea].sort(order);
  const { format, version, coordinate_system, water_level_m, levels } = first.world;
  const beyond = [...new Set(blocks.flatMap((b) => b.world.grid_cells.filter((cell) => !built.has(cell)).map((cell) => blockOf(...parse(cell)))))].sort(order);
  return {
    tiles, beyond, bare, library: first.library, metadata: { ...first.metadata, starts },
    world: { format, version, coordinate_system, water_level_m, levels, cells: own("cells").sort(), grid_cells: [...built].sort(order), ...(seaCells.length ? { sea_cells: seaCells } : {}), car_start: carStarts[0], car_starts: carStarts },
  };
}
