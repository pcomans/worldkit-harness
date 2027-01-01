// [Build the world] Gives a finished world the flat roofs, trees, landmark models, shop goods and street paint of now, without building it again.
//
//   WK_WORLD_ROOT=<places checkout> node pipeline/update-world.mjs <finished world> <output-dir>
//
// The finished world is blocks joined as one (join-blocks.mjs). The trees'
// kinds are this checkout's (lib/tree-species.mjs); their species and sizes,
// the buildings' files, and the pin of all models (read from WK_ASSETS), those
// of WK_WORLD_ROOT. Both must be committed: complete.json names the commits.
// The output is the same world with the trees a build would give it now, and
// with every building that has got a landmark's model since drawn by it, and
// every landmark whose building file changed as the file says now. Storefronts
// stay where they are and as they are faced, with the goods this checkout's rules give
// them now (lib/shops-of-now.mjs). The painted streets and the signs, signals and
// cars along them are the pin's (assets/streets/). New standalone sculptures use the finished ground
// in each of the two nearest levels. A building's
// design never changes the land. Flat roof finishes and shared fixtures follow the
// resulting geometry. Changed files include library.json, roof tiles and swatches,
// the trees' entries in the finest two levels of tiles, the storefronts' in
// all, the one tile of each level such a building is in (lib/update-world.mjs),
// assets/trees/, assets/models/structures/ and assets/streets/.
// tools/world-release.mjs publishes it as it does the first.
// A building whose new model only a build can place, with a passage through it or
// other surfaces, stays as it stands and is named: a later update or build brings it.
// What else only a build can answer is refused: a tree that came, went or moved,
// a landmark that is a plain building again. New structures (assets/models/structures/)
// other than these sculptures may be in the library before a build places them. Benches, hydrants and the other objects
// the build places stay as the world has them, whatever their models are now.
// Whatever else changed in WK_WORLD_ROOT since the world was built, another
// building's look say, is not in the output: it is named at the end.

import { execFileSync } from "node:child_process";
import { join } from "node:path";

import { updateWorld } from "./lib/update-world.mjs";

const [from, out] = process.argv.slice(2);
const root = process.env.WK_WORLD_ROOT;
if (!from || !out || !root) {
  console.error("usage: WK_WORLD_ROOT=<places checkout> node pipeline/update-world.mjs <finished world> <output-dir>");
  process.exit(2);
}
const commitOf = (repo) => {
  const git = (...args) => execFileSync("git", ["-C", repo, ...args], { encoding: "utf8" }).trim();
  const edited = git("status", "--porcelain");
  if (edited) throw new Error(`Commit first, the world's record names the commit. ${repo} has edits:\n${edited}`);
  return git("rev-parse", "HEAD");
};
const { trees, landmarks, waiting, tiles, of, kinds, left } = updateWorld({ from, out, root, world: commitOf(root), assets: process.env.WK_ASSETS, harness: commitOf(join(import.meta.dirname, "..")) });
const others = kinds.filter(([was, is]) => was !== is);
console.log(`updated the world: ${tiles} of ${of} tiles changed; ${trees} trees stand in it, ${others.reduce((sum, [, , n]) => sum + n, 0)} are of another kind now; landmarks in place of buildings: ${landmarks.join(", ") || "none"}`);
for (const [was, is, n] of others) console.log(`  ${n} ${was} -> ${is}`);
for (const [key, why] of waiting) console.log(`${key} stays as it stands, its new model takes a build: ${why}`);
if (left.length) console.log(`not in it, for that takes a build: ${left.length} other things that changed since the world was built\n  ${left.slice(0, 20).join("\n  ")}${left.length > 20 ? `\n  and ${left.length - 20} more` : ""}`);
