// The files of a place a build is given (tools/main-build.mjs): the place's
// folder, its world and the assets pin, at one commit of the places.
//
// A building's folder says something about that building alone, which stands
// in the cells its coverage names (docs/WORLD.md, The folders). A block's
// build holds its own cells and those round it, and is given the folders of
// the buildings in them, no others: so an edit to a building asks for the
// blocks that hold it to be built again, and a rule that reads a building
// farther off fails for want of it. Every other file is given to every
// block: a bridge's or a road's may matter past the cells it covers.

import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { posix } from "node:path";

import { cellsRound } from "../../pipeline/lib/place-cells.mjs";
import { createProjection } from "../../pipeline/lib/projection.mjs";
import { createPlanLattice } from "../../pipeline/lib/quad-grid.mjs";

const BUILDING = /^(?:(\d+)\/(\d+)\/(\d+)\/)?buildings\/[^/]+(?=\/)/u;
const digest = (files) => createHash("sha256").update(files.map(([path, blob]) => `${path}\0${blob}\n`).sort().join("")).digest("hex");

/**
 * repo's files for a build of `place` (its folder) at `commit`; block:
 * 14/<x>/<y>, or none for the whole place. Returns { shared: the digest of
 * all but the buildings, buildings: { folder: { cells, sha256 } } of those the
 * build is given, paths: what to take from the commit, without: the building
 * folders under them it is not given }.
 */
export function placeFiles(repo, commit, place, block) {
  const git = (args, input) => execFileSync("git", args, { cwd: repo, input, maxBuffer: 256 << 20, stdio: ["pipe", "pipe", "pipe"] });
  const recipe = JSON.parse(git(["show", `${commit}:${place}/place.json`]));
  const world = recipe.world == null ? null : posix.join(place, recipe.world);
  const paths = [...new Set([place, ...(world ? [world] : []), "assets.lock.json"])].filter((path) => git(["ls-tree", "--name-only", commit, path]).length);
  const shared = [];
  const folders = new Map(); // folder -> { cell or null, files: [[path, blob]] }
  for (const line of git(["ls-tree", "-r", "-z", commit, "--", ...paths]).toString().split("\0").filter(Boolean)) {
    const [head, path] = line.split("\t");
    const blob = head.split(" ")[2];
    const [inWorld, L, x, y] = (world && path.startsWith(`${world}/`) && BUILDING.exec(path.slice(world.length + 1))) || [];
    if (!inWorld) shared.push([path, blob]);
    else {
      const folder = `${world}/${inWorld}`;
      if (!folders.has(folder)) folders.set(folder, { cell: L === "16" ? `16/${x}/${y}` : null, files: [] });
      folders.get(folder).files.push([path, blob]);
    }
  }
  // Every coverage in one go: a place has thousands of buildings.
  const spanning = [...folders].filter(([, { cell }]) => !cell).map(([folder, { files }]) => {
    const found = files.find(([path]) => path === `${folder}/coverage.json`);
    if (!found) throw new Error(`${folder}: no coverage.json: which cells does it cover? (docs/WORLD.md, The folders)`);
    return [folder, found[1]];
  });
  const coverage = new Map();
  const said = git(["cat-file", "--batch"], spanning.map(([, blob]) => `${blob}\n`).join(""));
  for (let i = 0, at = 0; i < spanning.length; i += 1) {
    const end = said.indexOf("\n", at), size = Number(said.toString("utf8", at, end).split(" ")[2]);
    coverage.set(spanning[i][0], JSON.parse(said.toString("utf8", end + 1, end + 1 + size)));
    at = end + 1 + size + 1;
  }
  const held = block ? new Set(cellsRound(block, createPlanLattice(createProjection(recipe.origin)))) : null;
  const buildings = {}, without = [];
  for (const [folder, { cell, files }] of folders) {
    const cells = cell ? [cell] : coverage.get(folder);
    if (held && !cells.some((c) => held.has(c))) without.push(folder);
    else buildings[folder] = { cells, sha256: digest(files) };
  }
  return { shared: digest(shared), buildings, paths, without };
}
