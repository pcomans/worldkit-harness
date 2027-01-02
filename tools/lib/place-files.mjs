// The files of a place a build is given (tools/main-build.mjs): the place's
// folder, its world and the assets pin, at one commit of the places.
//
// Buildings, trees and hydrants stand on the land and never change it. A building's
// folder says something about that building alone, which stands in the cells
// its coverage names (docs/WORLD.md, The folders); a tree or hydrant list holds
// one cell's, or one that stands on that cell's border. A block's build
// holds its own cells and those round it, and is given those of the cells it
// holds, no others: so an edit to one asks for the blocks that hold it to be
// built again, and a rule that reads one farther off fails for want of it. Of
// every such list it is given all but what it lists: without them it could not
// tell a tree the list lacks from a place with no list. The assets pin (models
// and textures) and the recipe's paint and ornament choices say how they look. Every other
// file is the land's, and given to every block: a bridge's or a road's may
// matter past the cells it covers. Of those, a bridge, a structure, a piece and
// a decision on a spot name the cells they stand in (landFiles), by which
// blocks built before one changed can still be joined (pipeline/lib/join-blocks.mjs).

import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { posix } from "node:path";

import { cellsRound } from "../../pipeline/lib/place-cells.mjs";
import { createProjection } from "../../pipeline/lib/projection.mjs";
import { createPlanLattice, parseTileId, tileId, tilesRound } from "../../pipeline/lib/quad-grid.mjs";
import { CELL_CONTENTS } from "../../pipeline/lib/world-tree.mjs";

const ON_LAND = /^(?:(?:(\d+)\/(\d+)\/(\d+)\/)?buildings\/[^/]+(?=\/)|selections\/[^/]+\/(\d+)\/(\d+)\/(\d+)\/(?:trees|hydrants)\.json$)/u;
/** A folder of the land, in the place's world, that names the cells it stands in. */
export const LAND_AT = /^(?:(\d+)\/(\d+)\/(\d+)\/)?(?:decks|pieces|spots|structures)\/[^/]+(?=\/)/u;
const ASSETS = "assets.lock.json";
const digest = (files) => createHash("sha256").update(files.map(([path, blob]) => `${path}\0${blob}\n`).sort().join("")).digest("hex");

const gitIn = (repo) => (args, input) => execFileSync("git", args, { cwd: repo, input, maxBuffer: 256 << 20, stdio: ["pipe", "pipe", "pipe"] });

/** The JSON of blobs ([name, blob] of each): Map name -> it, all read in one go. */
function readBlobs(git, asked) {
  const read = new Map(), said = git(["cat-file", "--batch"], asked.map(([, blob]) => `${blob}\n`).join(""));
  for (let i = 0, at = 0; i < asked.length; i += 1) {
    const end = said.indexOf("\n", at), size = Number(said.toString("utf8", at, end).split(" ")[2]);
    read.set(asked[i][0], JSON.parse(said.toString("utf8", end + 1, end + 1 + size)));
    at = end + 1 + size + 1;
  }
  return read;
}

function coverageOf(folder, files) {
  const found = files.find(([path]) => path === `${folder}/coverage.json`);
  if (!found) throw new Error(`${folder}: no coverage.json: which cells does it cover? (docs/WORLD.md, The folders)`);
  return [folder, found[1]];
}

/** The place's files at a commit, sorted: shared, the land's ([path, what it says]); look; folders: the buildings' and lists' ({ cell or null, files }). */
function sortFiles(git, commit, place) {
  const recipe = JSON.parse(git(["show", `${commit}:${place}/place.json`]));
  const world = recipe.world == null ? null : posix.join(place, recipe.world);
  const paths = [...new Set([place, ...(world ? [world] : []), ASSETS])].filter((path) => git(["ls-tree", "--name-only", commit, path]).length);
  const { object_palette: palette = null, paint_shares: paint = null, building_cuteness, structures, ...grounds } = recipe;
  const shared = [], look = [["object_palette", JSON.stringify(palette)], ["paint_shares", JSON.stringify(paint)]];
  if (building_cuteness !== undefined) look.push(["building_cuteness", JSON.stringify(building_cuteness)]);
  // Only the map features reserved before massing change the ground.
  // A new finish, configuration or orientation reuses it.
  if (structures) {
    grounds.structures = structures.flatMap(({ id, bench }) => bench === undefined ? [id] : [id, bench]).sort();
    look.push(["structures", JSON.stringify(structures)]);
  }
  const folders = new Map();
  for (const line of git(["ls-tree", "-r", "-z", commit, "--", ...paths]).toString().split("\0").filter(Boolean)) {
    const [head, path] = line.split("\t");
    const blob = head.split(" ")[2];
    const [inWorld, ...square] = (world && path.startsWith(`${world}/`) && ON_LAND.exec(path.slice(world.length + 1))) || [];
    const [L, x, y] = square.filter((v) => v !== undefined);
    if (path === ASSETS) look.push([path, blob]);
    else if (path === posix.join(place, "place.json")) shared.push([path, JSON.stringify(grounds)]);
    else if (!inWorld) shared.push([path, blob]);
    else {
      const folder = `${world}/${inWorld}`;
      if (!folders.has(folder)) folders.set(folder, { cell: L === "16" ? `16/${x}/${y}` : null, files: [] });
      folders.get(folder).files.push([path, blob]);
    }
  }
  return { recipe, world, paths, shared, look, folders };
}

/**
 * The land's files of `place` at `commit`: { shared: their digest, as placeFiles
 * gives it, everywhere: Map path -> what it says, of those every block depends
 * on, folders: Map folder -> { cells, sha256 } of the bridges', structures',
 * pieces' and spots' }.
 */
export function landFiles(repo, commit, place) {
  const git = gitIn(repo), { world, shared } = sortFiles(git, commit, place);
  const everywhere = new Map(), folders = new Map();
  for (const [path, blob] of shared) {
    const [name, L, x, y] = (world && path.startsWith(`${world}/`) && LAND_AT.exec(path.slice(world.length + 1))) || [];
    if (!name) { everywhere.set(path, blob); continue; }
    const folder = `${world}/${name}`;
    if (!folders.has(folder)) folders.set(folder, { cells: L === "16" ? [`16/${x}/${y}`] : null, files: [] });
    folders.get(folder).files.push([path, blob]);
  }
  const coverage = readBlobs(git, [...folders].filter(([, { cells }]) => !cells).map(([folder, { files }]) => coverageOf(folder, files)));
  return { shared: digest(shared), everywhere, folders: new Map([...folders].map(([folder, { cells, files }]) => [folder, { cells: cells ?? coverage.get(folder), sha256: digest(files) }])) };
}

/**
 * repo's files for a build of `place` (its folder) at `commit`; block:
 * 14/<x>/<y>, or none for the whole place. Returns { shared: the digest of
 * the land's files, look: of what every block is given that the land is not,
 * onLand: { a building's folder or a cell's list: { cells, sha256 } } of those
 * the build is given, paths: what to take from the commit, without: the
 * folders under them it is not given, emptied: the lists it is given without
 * what they list }.
 */
export function placeFiles(repo, commit, place, block) {
  const git = gitIn(repo), { recipe, paths, shared, look, folders } = sortFiles(git, commit, place);
  // Every coverage and cell's list in one go: a place has thousands of buildings.
  const listOf = (folder) => CELL_CONTENTS[posix.basename(folder)];
  const asked = [...folders].filter(([folder, { cell }]) => !cell || listOf(folder)).map(([folder, { files }]) => (listOf(folder) ? [folder, files[0][1]] : coverageOf(folder, files)));
  const coverage = new Map();
  for (const [folder, body] of readBlobs(git, asked)) {
    if (listOf(folder)) {
      const { [listOf(folder)]: _, digest: _d, ...rest } = body;
      look.push([folder, JSON.stringify(rest)]);
    } else coverage.set(folder, body);
  }
  // The grid's lines are rounded to the millimetre: what stands on one may be drawn in the cell beside its list's.
  const beside = (cell) => {
    const { x, y } = parseTileId(cell);
    return tilesRound(16, x, y).map((t) => tileId(16, t.x, t.y));
  };
  const held = block ? new Set(cellsRound(block, createPlanLattice(createProjection(recipe.origin)))) : null;
  const onLand = {}, without = [], emptied = [];
  for (const [folder, { cell, files }] of folders) {
    const cells = !cell ? coverage.get(folder) : listOf(folder) ? beside(cell) : [cell];
    if (held && !cells.some((c) => held.has(c))) (listOf(folder) ? emptied : without).push(folder);
    else onLand[folder] = { cells, sha256: digest(files) };
  }
  return { shared: digest(shared), look: digest(look), onLand, paths, without, emptied };
}
