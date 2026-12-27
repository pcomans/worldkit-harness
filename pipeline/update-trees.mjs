// [Build the world] Gives a finished world the tree kinds and models of now, without building it again.
//
//   WK_WORLD_ROOT=<places checkout> node pipeline/update-trees.mjs <finished world> <output-dir>
//
// The finished world is blocks joined as one (join-blocks.mjs). The kinds are
// this checkout's (lib/tree-species.mjs); the trees' species and sizes, and the
// pin of their models (read from WK_ASSETS), those of WK_WORLD_ROOT. Both must
// be committed: complete.json names the commits. The output is the same world
// with the trees a build would give it now: the same files but for library.json,
// the trees' entries in the finest two levels of tiles (lib/update-trees.mjs)
// and assets/trees/. tools/world-release.mjs publishes it as it does the first.
// What only a build can answer is refused: a tree that came, went or moved, and
// a change to another kind of street object. Whatever else changed in
// WK_WORLD_ROOT since the world was built, a building say, is not in the output:
// it is named at the end.

import { execFileSync } from "node:child_process";
import { join } from "node:path";

import { updateWorld } from "./lib/update-trees.mjs";

const [from, out] = process.argv.slice(2);
const root = process.env.WK_WORLD_ROOT;
if (!from || !out || !root) {
  console.error("usage: WK_WORLD_ROOT=<places checkout> node pipeline/update-trees.mjs <finished world> <output-dir>");
  process.exit(2);
}
const commitOf = (repo) => {
  const git = (...args) => execFileSync("git", ["-C", repo, ...args], { encoding: "utf8" }).trim();
  const edited = git("status", "--porcelain");
  if (edited) throw new Error(`Commit first, the world's record names the commit. ${repo} has edits:\n${edited}`);
  return git("rev-parse", "HEAD");
};
const { trees, tiles, of, kinds, left } = updateWorld({ from, out, root, world: commitOf(root), assets: process.env.WK_ASSETS, harness: commitOf(join(import.meta.dirname, "..")) });
const others = kinds.filter(([was, is]) => was !== is);
console.log(`updated the trees: ${trees} stand in the world, ${others.reduce((sum, [, , n]) => sum + n, 0)} are of another kind now; ${tiles} of ${of} tiles changed`);
for (const [was, is, n] of others) console.log(`  ${n} ${was} -> ${is}`);
if (left.length) console.log(`not in it, for that takes a build: ${left.length} other files that changed since the world was built\n  ${left.slice(0, 20).join("\n  ")}${left.length > 20 ? `\n  and ${left.length - 20} more` : ""}`);
