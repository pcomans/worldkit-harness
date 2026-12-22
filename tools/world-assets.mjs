// [Build the world] Pin, install and stage the models and textures of a worldkit-assets revision.
//   node tools/world-assets.mjs install                                             this checkout's own pin into game/
//   node tools/world-assets.mjs stage <world-root> <asset-checkout> <fresh-project>  a world's pin into a game project of its own
//   node tools/world-assets.mjs pin <asset-checkout> <assets.lock.json>             write the pin of the checkout's commit
//
// A pin (assets.lock.json) is { commit, files }: the asset repository's full
// commit and the SHA-256 of every file it holds under trees/ and textures/.
// The files are read from the repository's history at that commit, so one
// checkout serves every pin whatever it has checked out.
// A world pins what it ships. This checkout pins what its tests, tools and
// unpinned builds use; `install` copies those from $WK_ASSETS into game/,
// where Git ignores them.
import { execFileSync } from "node:child_process";
import { constants, cpSync, existsSync, mkdirSync, mkdtempDisposableSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import { fileDigest, inventory, member, verify } from "../pipeline/lib/file-inventory.mjs";

const ROOT = resolve(import.meta.dirname, "..");
export const PIN = "assets.lock.json";
/** The folders of a game project that hold nothing but pinned assets. */
export const ASSET_DIRS = Object.freeze(["trees", "textures/swatches"]);

// The avatar ships with the app and cannot be overridden by a pin.
const pinnable = name => ASSET_DIRS.some(dir => name.startsWith(dir + "/")) && !/(^|\/)\.git/u.test(name);
const git = (repo, ...args) => execFileSync("git", ["-C", repo, ...args], { encoding: "utf8", maxBuffer: 64 << 20 });

/** The files `commit` holds under trees/ and textures/: regular files only. */
function committed(repo, commit) {
  return git(repo, "ls-tree", "-r", "-z", commit, "--", "trees", "textures").split("\0").filter(Boolean).map(line => {
    const [meta, name] = line.split("\t");
    if (!/^100(644|755) blob /u.test(meta)) throw Error(`Expected a regular file: ${name} in ${commit}`);
    return name;
  });
}

/** Writes the asset files of `commit` under `dest`, from the repository's
 * history: what is checked out there, edited or not, plays no part. */
function extract(repo, commit, names, dest) {
  mkdirSync(dest, { recursive: true });
  using work = mkdtempDisposableSync(join(dirname(dest), ".archive-"));
  const tar = join(work.path, "assets.tar");
  git(repo, "archive", "--format=tar", `--output=${tar}`, commit, "--", ...new Set(names.map(name => name.split("/")[0])));
  execFileSync("tar", ["-xf", tar, "-C", dest]);
}

/** Refuses a commit `repo` does not hold and a pin that is not whole. */
function checkSource(repo, { commit, files }) {
  if (!/^[0-9a-f]{40}$/u.test(commit)) throw Error(`Expected a full asset commit, not ${commit}`);
  try {
    execFileSync("git", ["-C", repo, "cat-file", "-e", `${commit}^{commit}`], { stdio: "ignore" });
  } catch {
    throw Error(`${repo} does not hold asset commit ${commit}: git -C ${repo} fetch origin ${commit}`);
  }
  const names = Object.keys(files);
  if (!names.length) throw Error("Empty asset pin");
  for (const name of names) {
    if (!pinnable(name) || !/^[a-f0-9]{64}$/u.test(files[name])) throw Error(`Invalid asset pin: ${name}`);
    member("/", name);
  }
  const held = new Set(committed(repo, commit));
  for (const name of names) if (!held.has(name)) throw Error(`Pinned asset is not in ${commit}: ${name}`);
  for (const name of held) if (!Object.hasOwn(files, name)) throw Error(`The pin leaves out ${name}: write it again (node tools/world-assets.mjs pin)`);
}

export function stageAssets(repo, game, pin) {
  checkSource(repo, pin);
  const names = Object.keys(pin.files);
  if (existsSync(game)) {
    for (const dir of ASSET_DIRS) {
      const root = join(game, dir);
      for (const name of existsSync(root) ? Object.keys(inventory(root)) : [])
        if (!Object.hasOwn(pin.files, dir + "/" + name)) throw Error(`Unpinned asset: ${dir}/${name}`);
    }
    for (const name of names) {
      const target = member(game, name);
      if (!existsSync(target)) throw Error(`Incomplete staged game: missing ${name}. Use a fresh directory.`);
      if (fileDigest(target) !== pin.files[name]) throw Error(`Refusing to overwrite different asset: ${target}`);
    }
    return pin.commit;
  }
  mkdirSync(dirname(game), { recursive: true });
  using work = mkdtempDisposableSync(join(dirname(game), ".stage-"));
  const dest = join(work.path, "game");
  extract(repo, pin.commit, names, dest);
  verify(dest, pin.files);
  renameSync(dest, game);
  return pin.commit;
}

const readPin = root => JSON.parse(readFileSync(join(root, PIN)));
const needRepo = repo => {
  if (!repo) throw Error("Set WK_ASSETS to a worldkit-assets checkout (docs/WORLD_STORAGE.md, Assets)");
  return repo;
};

// Materialize in an isolated game project. Neither checkout is modified, and
// nothing of the template's own installed assets reaches the project.
export function worldAssets(root, repo, game, template = join(ROOT, "game")) {
  const pin = readPin(root);
  mkdirSync(dirname(game), { recursive: true });
  using work = mkdtempDisposableSync(join(dirname(game), ".project-"));
  const project = join(work.path, "game");
  stageAssets(needRepo(repo), project, pin);
  cpSync(template, project, { recursive: true, force: false, mode: constants.COPYFILE_FICLONE,
    filter: path => !/\/(?:\.godot|export|tests)$/u.test(path) && !ASSET_DIRS.includes(relative(template, path)) });
  if (existsSync(game)) verify(game, inventory(project), ".godot");
  else renameSync(project, game);
  return pin.commit;
}

/** This checkout's pinned assets in its own game/ (`root`'s), copied when they are not there. Installed ones that differ are refused, never replaced. */
export function installAssets(root, repo) {
  const pin = readPin(root), game = join(root, "game");
  const there = ASSET_DIRS.filter(dir => existsSync(join(game, dir)));
  if (there.length) {
    const problem = installProblem(root);
    if (problem) throw Error(`${problem}: keep any work of your own in it, delete ${there.map(d => "game/" + d).join(" and ")}, then install again`);
    return pin.commit;
  }
  using work = mkdtempDisposableSync(join(game, ".install-"));
  stageAssets(needRepo(repo), join(work.path, "game"), pin);
  for (const dir of ASSET_DIRS.filter(dir => existsSync(join(work.path, "game", dir)))) {
    mkdirSync(dirname(join(game, dir)), { recursive: true });
    renameSync(join(work.path, "game", dir), join(game, dir));
  }
  return pin.commit;
}

/** What is wrong with the assets installed in `root`'s game/ against its pin, or "". */
export function installProblem(root) {
  const { files } = readPin(root);
  for (const name of Object.keys(files)) if (!existsSync(join(root, "game", name))) return `game/${name} is not installed`;
  for (const dir of ASSET_DIRS)
    for (const [name, sha] of existsSync(join(root, "game", dir)) ? Object.entries(inventory(join(root, "game", dir))) : []) {
      if (!Object.hasOwn(files, `${dir}/${name}`)) return `game/${dir}/${name} is not in ${PIN}`;
      if (files[`${dir}/${name}`] !== sha) return `game/${dir}/${name} is not the one ${PIN} names`;
    }
  return "";
}

/** The pin of the commit `repo` is at: every file it holds under trees/ and textures/. */
export function pinOf(repo) {
  const commit = git(repo, "rev-parse", "HEAD").trim();
  const edited = git(repo, "status", "--porcelain", "--", "trees", "textures").trim();
  if (edited) throw Error(`Commit the assets first, ${repo} has edits:\n${edited}`);
  const names = committed(repo, commit);
  using work = mkdtempDisposableSync(join(tmpdir(), "worldkit-pin-"));
  const dest = join(work.path, "assets");
  if (names.length) extract(repo, commit, names, dest);
  const pin = { commit, files: names.length ? { ...inventory(dest) } : {} };
  checkSource(repo, pin);
  return pin;
}

/** The assets a harness commit taken into `src` pins, installed there. A
 * commit from before the pin holds the files itself: nothing to do. */
export function installTaken(src, repo) {
  if (existsSync(join(src, PIN))) installAssets(src, repo);
}

export function prepareGame(out) {
  if (!process.env.WK_WORLD_ROOT) return undefined;
  const game = resolve(out, "player");
  worldAssets(process.env.WK_WORLD_ROOT, process.env.WK_ASSETS, game);
  return game;
}

if (import.meta.main) {
  const [action, ...args] = process.argv.slice(2);
  if (action === "install" && !args.length) console.log(`installed ${installAssets(ROOT, process.env.WK_ASSETS)}`);
  else if (action === "stage" && args.length === 3) console.log(`staged ${worldAssets(...args)}`);
  else if (action === "pin" && args.length === 2) writeFileSync(args[1], JSON.stringify(pinOf(args[0]), null, 2) + "\n");
  else throw Error("Expected install, stage <world-root> <asset-checkout> <fresh-project> or pin <asset-checkout> <assets.lock.json>");
}
