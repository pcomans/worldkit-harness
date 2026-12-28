// [Build the world] Pin, install and stage the models and textures of a worldkit-assets revision.
//   node tools/world-assets.mjs install                                             this checkout's own pin into assets/ and player/
//   node tools/world-assets.mjs stage <world-root> <asset-checkout> <fresh-folder>   a world's pin into a folder of its own
//   node tools/world-assets.mjs pin <asset-checkout> <assets.lock.json>             write the pin of the checkout's commit
//
// A pin (assets.lock.json) is { commit, files }: the asset repository's full
// commit and the SHA-256 of every file it holds under trees/, textures/, models/ and
// streets/. Under streets/, what is drawn from a place's map ships with the
// world that pins it; what every world's streets share is the player's.
// The files are read from the repository's history at that commit, so one
// checkout serves every pin whatever it has checked out.
// A world pins what it ships. This checkout pins what its tests, tools and
// unpinned builds use; `install` copies those from $WK_ASSETS into assets/
// and player/streets/, where Git ignores them. It leaves a place's streets out.
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempDisposableSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileDigest, inventory, member, verify } from "../pipeline/lib/file-inventory.mjs";

const ROOT = resolve(import.meta.dirname, "..");
export const PIN = "assets.lock.json";
/** The folders of a world's assets that hold nothing but pinned ones. */
export const ASSET_DIRS = Object.freeze(["trees", "textures/swatches", "models/cars", "models/structures", "models/street-objects"]);
const STREETS = "streets";
/** The folders of a checkout that hold nothing but its installed assets. */
export const INSTALL_DIRS = Object.freeze([...ASSET_DIRS.map(dir => "assets/" + dir), "player/" + STREETS]);
const HELD = ["trees", "textures", "models", STREETS];

const streets = name => name.startsWith(STREETS + "/");
/** Drawn from one place's map: the painted tiles, and the lists of what stands on them. */
const ofPlace = name => /^streets\/(\d+_\d+_\d+\.|(index|objects|rocks)\.json$)/u.test(name);
/** The pinned files a world ships: all but those the player brings. */
export const shipped = pin => Object.fromEntries(Object.entries(pin.files).filter(([name]) => !streets(name) || ofPlace(name)));
/** The pinned files a checkout installs: all but one place's. */
const installable = pin => Object.keys(pin.files).filter(name => !ofPlace(name));
const installed = name => (streets(name) ? "player/" : "assets/") + name;
const pinnable = name => [...ASSET_DIRS, STREETS].some(dir => name.startsWith(dir + "/")) && !/(^|\/)\.git/u.test(name);
const git = (repo, ...args) => execFileSync("git", ["-C", repo, ...args], { encoding: "utf8", maxBuffer: 64 << 20 });

/** The files `commit` holds under trees/, textures/, models/ and streets/: regular files only. */
function committed(repo, commit) {
  return git(repo, "ls-tree", "-r", "-z", commit, "--", ...HELD).split("\0").filter(Boolean).map(line => {
    const [meta, name] = line.split("\t");
    if (!/^100(644|755) blob /u.test(meta)) throw Error(`Expected a regular file: ${name} in ${commit}`);
    return name;
  });
}

/** Writes the files `names` of `commit` under `dest`, from the repository's
 * history: what is checked out there, edited or not, plays no part. */
function extract(repo, commit, names, dest) {
  mkdirSync(dest, { recursive: true });
  using work = mkdtempDisposableSync(join(dirname(dest), ".archive-"));
  const tar = join(work.path, "assets.tar");
  const list = join(work.path, "names");
  writeFileSync(list, names.join("\n") + "\n");
  git(repo, "archive", "--format=tar", `--output=${tar}`, commit, "--", ...new Set(names.map(name => name.split("/")[0])));
  execFileSync("tar", ["-xf", tar, "-C", dest, "-T", list]);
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

/** Puts the pinned files a world ships into the new folder `dest`, or checks that they are there. */
export function stageAssets(repo, dest, pin, wanted = () => true) {
  checkSource(repo, pin);
  const files = Object.fromEntries(Object.entries(shipped(pin)).filter(([name]) => wanted(name)));
  const names = Object.keys(files);
  if (existsSync(dest)) {
    for (const dir of [...ASSET_DIRS, STREETS]) {
      const root = join(dest, dir);
      for (const name of existsSync(root) ? Object.keys(inventory(root)) : [])
        if (!Object.hasOwn(pin.files, dir + "/" + name)) throw Error(`Unpinned asset: ${dir}/${name}`);
    }
    for (const name of names) {
      const target = member(dest, name);
      if (!existsSync(target)) throw Error(`Incomplete staged assets: missing ${name}. Use a fresh directory.`);
      if (fileDigest(target) !== pin.files[name]) throw Error(`Refusing to overwrite different asset: ${target}`);
    }
    return pin.commit;
  }
  mkdirSync(dirname(dest), { recursive: true });
  using work = mkdtempDisposableSync(join(dirname(dest), ".stage-"));
  const fresh = join(work.path, "assets");
  extract(repo, pin.commit, names, fresh);
  verify(fresh, files);
  renameSync(fresh, dest);
  return pin.commit;
}

const readPin = root => JSON.parse(readFileSync(join(root, PIN)));
const needRepo = repo => {
  if (!repo) throw Error("Set WK_ASSETS to a worldkit-assets checkout (docs/WORLD_STORAGE.md, Assets)");
  return repo;
};

/** Stages the models and textures the world at `root` pins into `dest`, with this checkout's materials. */
export function worldAssets(root, repo, dest) {
  const pin = readPin(root), materials = join(ROOT, "assets/materials.json"), copy = join(dest, "materials.json");
  stageAssets(needRepo(repo), dest, pin);
  if (!existsSync(copy)) cpSync(materials, copy);
  else if (fileDigest(copy) !== fileDigest(materials)) throw Error(`Refusing to overwrite different materials: ${copy}`);
  return pin.commit;
}

const missingAssets = (root, names) => names.filter(name => !existsSync(join(root, installed(name))));
const conflictFix = "keep any work of your own, move the affected folder aside and run node tools/world-assets.mjs install (docs/WORLD_STORAGE.md, Assets)";

/** This checkout's (`root`'s) pinned assets, copied where they are missing. Installed ones that differ are refused, never replaced. */
export function installAssets(root, repo) {
  const pin = readPin(root), problem = installedWrong(root, pin);
  if (problem) throw Error(`${problem}: ${conflictFix}`);
  const missing = missingAssets(root, installable(pin));
  if (!missing.length) return pin.commit;
  checkSource(needRepo(repo), pin);
  mkdirSync(join(root, "assets"), { recursive: true });
  using work = mkdtempDisposableSync(join(root, "assets", ".install-"));
  const from = join(work.path, "assets");
  extract(repo, pin.commit, missing, from);
  for (const name of missing) if (fileDigest(member(from, name)) !== pin.files[name]) throw Error(`Changed file: ${name}`);
  for (const name of missing) {
    const target = join(root, installed(name));
    mkdirSync(dirname(target), { recursive: true });
    renameSync(join(from, name), target);
  }
  return pin.commit;
}

/** Missing files can be installed automatically. Conflicting files need review first. */
export function checkInstalled(root) {
  const pin = readPin(root), problem = installedWrong(root, pin);
  if (problem) return { problem, fix: conflictFix };
  const [missing] = missingAssets(root, installable(pin));
  return { problem: missing ? `${installed(missing)} is not installed` : "" };
}

export const installProblem = root => checkInstalled(root).problem;

/** The first installed file that the pin does not name, or names with other content, or "". */
function installedWrong(root, pin) {
  const pinned = new Map(installable(pin).map(name => [installed(name), pin.files[name]]));
  for (const dir of INSTALL_DIRS)
    for (const [name, sha] of existsSync(join(root, dir)) ? Object.entries(inventory(join(root, dir))) : []) {
      if (!pinned.has(`${dir}/${name}`)) return `${dir}/${name} is not installed from ${PIN}`;
      if (pinned.get(`${dir}/${name}`) !== sha) return `${dir}/${name} is not the one ${PIN} names`;
    }
  return "";
}

/** The pin of the commit `repo` is at: every file it holds under trees/, textures/, models/ and streets/. */
export function pinOf(repo) {
  const commit = git(repo, "rev-parse", "HEAD").trim();
  const edited = git(repo, "status", "--porcelain", "--", ...HELD).trim();
  if (edited) throw Error(`Commit the assets first, ${repo} has edits:\n${edited}`);
  const names = committed(repo, commit);
  using work = mkdtempDisposableSync(join(tmpdir(), "worldkit-pin-"));
  const dest = join(work.path, "assets");
  if (names.length) extract(repo, commit, names, dest);
  const pin = { commit, files: names.length ? { ...inventory(dest) } : {} };
  checkSource(repo, pin);
  return pin;
}

/**
 * The assets of the world that WK_WORLD_ROOT names, beside its tiles in the
 * build's `out`: that folder. Without one, undefined: the build uses this
 * `checkout`'s own, all of which have to be installed.
 */
export function prepareAssets(out, checkout = ROOT) {
  if (!process.env.WK_WORLD_ROOT) {
    const [missing] = missingAssets(checkout, installable(readPin(checkout)).filter(name => !streets(name)));
    if (missing) throw Error(`${installed(missing)} is not installed: run node tools/world-assets.mjs install`);
    return undefined;
  }
  const assets = resolve(out, "assets");
  worldAssets(process.env.WK_WORLD_ROOT, process.env.WK_ASSETS, assets);
  return assets;
}

if (import.meta.main) {
  const [action, ...args] = process.argv.slice(2);
  if (action === "install" && !args.length) console.log(`installed ${installAssets(ROOT, process.env.WK_ASSETS)}`);
  else if (action === "stage" && args.length === 3) console.log(`staged ${worldAssets(...args)}`);
  else if (action === "pin" && args.length === 2) writeFileSync(args[1], JSON.stringify(pinOf(args[0]), null, 2) + "\n");
  else throw Error("Expected install, stage <world-root> <asset-checkout> <fresh-folder> or pin <asset-checkout> <assets.lock.json>");
}
