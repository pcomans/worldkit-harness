// [Build the world] Stage a world revision's verified Git LFS assets before importing the game.
//   node tools/world-assets.mjs <world-root> <asset-checkout> <game-directory>
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, globSync, renameSync, mkdirSync, mkdtempDisposableSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileDigest, member, inventory, verify } from "../pipeline/lib/file-inventory.mjs";

// The avatar ships with the app and cannot be overridden by a world pin.
const playerTexture = name => name.toLowerCase().startsWith("textures/player/");
const worldBinaries = cwd => globSync(["trees/**/*.glb","textures/**/*.png"], {cwd}).filter(name => !playerTexture(name));

export function stageAssets(repo, game, { commit, files }) {
  const git = (...args) => execFileSync("git", ["-C", repo, ...args], { encoding: "utf8", maxBuffer: 64 << 20 });
  if (!/^[0-9a-f]{40}$/u.test(commit) || git("rev-parse", "HEAD").trim() !== commit)
    throw Error(`Expected asset commit ${commit} in ${repo}`);
  const names = Object.keys(files);
  if (!names.length) throw Error("Empty asset pin");
  // Read the committed pointer objects, independently of the smudged checkout.
  for (const name of names) {
    member(repo, name);
    if (playerTexture(name) || !/^(trees|textures)\/.+\.(glb|png)$/u.test(name) || !/^[a-f0-9]{64}$/u.test(files[name]))
      throw Error(`Invalid asset pin: ${name}`);
  }
  const pointers = execFileSync("git", ["-C", repo, "cat-file", "--batch"], {
    input: names.map(n => commit + ":" + n + "\n").join(""), encoding: "utf8", maxBuffer: 64 << 20,
  }).split("\n\n");
  if (existsSync(game)) {
    for (const file of worldBinaries(game)) {
      if (!Object.hasOwn(files, file)) throw Error(`Unpinned asset: ${file}`);
    }
  }
  const pending = [];
  for (const [i, name] of names.entries()) {
    const pointer = pointers[i]?.split("\n");
    if (pointer?.[1] !== "version https://git-lfs.github.com/spec/v1" || pointer[2] !== "oid sha256:" + files[name])
      throw Error(`Wrong Git LFS pointer at ${commit}:${name}`);
    const target = member(game, name);
    const source = member(repo, name);
    if (existsSync(target) && fileDigest(target) !== files[name])
      throw Error(`Refusing to overwrite different asset: ${target}`);
    if (!existsSync(target)) pending.push({source, name, sha: files[name]});
  }
  if (existsSync(game)) {
    if (pending.length) throw Error(`Incomplete staged game: missing ${pending[0].name}. Use a fresh directory.`);
    return commit;
  }
  mkdirSync(dirname(game), {recursive:true});
  using work = mkdtempDisposableSync(join(dirname(game), ".stage-"));
  const dest = join(work.path, "game");
  for (const {source, name, sha} of pending) {
    const target = member(dest, name);
    const bytes = readFileSync(source);
    if (bytes.subarray(0, 40).toString().startsWith("version https://git-lfs.github.com/"))
      throw Error(`Unresolved LFS pointer: ${source}`);
    mkdirSync(dirname(target), {recursive:true});
    writeFileSync(target, bytes);
    if (fileDigest(target) !== sha) throw Error(`Changed asset: ${source}`);
  }
  renameSync(dest, game);
  return commit;
}

// Materialize in an isolated game project. Neither checkout is modified.
export function worldAssets(root, repo, game, template = resolve(import.meta.dirname, "../game")) {
  if (!repo) throw Error("Set WK_ASSETS to the worldkit-assets checkout");
  const pin = JSON.parse(readFileSync(join(root, "assets.lock.json")));
  const binaries = worldBinaries(template);
  for (const name of binaries) {
    if (!Object.hasOwn(pin.files, name)) throw Error(`Unpinned asset: ${name}`);
  }

  mkdirSync(dirname(game), {recursive:true});
  using work = mkdtempDisposableSync(join(dirname(game), ".project-"));
  const project = join(work.path, "game");
  stageAssets(repo, project, pin);
  // Read model dimensions and hashes from the same revision as the GLBs.
  if (Object.keys(pin.files).some(name => name.startsWith("trees/"))) {
    const list = execFileSync("git", ["-C", repo, "show", pin.commit + ":trees/models.json"]);
    writeFileSync(join(project, "trees/models.json"), list);
  }
  cpSync(template, project, { recursive:true, force:false,
    filter: path => !/\/(?:\.godot|export|tests)$/u.test(path) &&
      (!/\.(glb|png)$/u.test(path) || playerTexture(relative(template, path))) });
  if (existsSync(game)) verify(game, inventory(project), ".godot");
  else renameSync(project, game);
  return pin.commit;
}

export function prepareGame(out) {
  if (!process.env.WK_WORLD_ROOT) return undefined;
  const game = resolve(out, "player");
  worldAssets(process.env.WK_WORLD_ROOT, process.env.WK_ASSETS, game);
  return game;
}

if (import.meta.main) worldAssets(...process.argv.slice(2));
