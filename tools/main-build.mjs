// [Build the world] Keeps a joined build of main in a store, so a "before" exists to compare with.
//
// The always-built main: the
// joined build of origin/main of the harness and of the places, kept in a
// store keyed by its inputs, so a "before" already exists when a branch is
// compared or the owner reviews. The lead runs it by hand after every
// landing; branches and reviews look it up.
//
//   node tools/main-build.mjs "${WK_MAIN_BUILD_ARGS[@]}" --budget-min=<minutes> [--block=14/<x>/<y> | --capture-meshes]
//   node tools/main-build.mjs "${WK_MAIN_BUILD_ARGS[@]}" --print-latest
//   node tools/main-build.mjs "${WK_MAIN_BUILD_ARGS[@]}" --for=<harness commit> --places-sha=<places commit>
//
// WK_MAIN_BUILD_ARGS (paths.local.sh): --places=<a checkout of the places
// repository: its origin/main is built> --place=<the place's folder in it>
// --data=<the place's downloaded data folder> --store=<the store, outside
// every repository>, and --start=<code>[,<code>...] to have the game begin
// somewhere else than the build picks (pipeline/build-slice.mjs --start):
// passed to the build, and part of the key and of the lookup.
// --block=14/<x>/<y> builds one block of the place, on any machine, for
// pipeline/join-blocks.mjs: passed on and part of the key in the same way.
//
// The key is the SHA-256 of: the harness commit, the place's folder, the
// place's files the build is given (lib/place-files.mjs: a block is given the
// buildings and trees in the cells it holds, no others), the data's digest (dataDigest:
// every file's bytes, nested ones too), the toolchain (toolchainNow: node's version, osmium's first
// line) and the build's options (buildFlags). A run fetches both
// repositories (`git fetch origin`) and keys origin/main of each.
//
// The store holds, by the whole key:
//
//   <key>/              a complete build, and nothing else: renamed into place
//                       only when complete
//   <key>.<pid>/        a run's own folder, while it builds and after it fails:
//     run.json          its processes, each with its start time (in progress
//                       while one runs)
//     inputs.json       the inputs and when the run started
//     src/              the harness commit's tree, its npm ci done (compare-builds takeTree)
//     places/           those of the places commit's files; <place>/data a link to --data
//     out/              the build's output (pipeline/build-slice.mjs <place.json> out --grade)
//     build.out.log, build.err.log
//     complete.json     the inputs, its verdict, its size (also in <key>/)
//     failed.json       why it is not complete
//
// A run: a complete <key>/: REUSED, nothing built. A run folder of the key
// with a process running: IN PROGRESS, nothing built. Else it builds in its
// own folder under the machine lock (lockedBuild). The
// build is complete when it exits 0, or exits 1 with its verdict as its last
// line (its own checks failed, its files written: compare-builds
// buildResult), wrote files, and the data's digest taken again afterwards,
// reading what was touched meanwhile, is unchanged; then complete.json is written and the folder renamed to
// <key>/. A run that loses that rename (another completed the key first)
// discards its copy. Anything else is NOT COMPLETE, with why, in
// failed.json; the next run builds it again in its own folder. If main
// moves while a run builds, the next run builds the new main; no run builds
// an older main.
//
// <store>/checkpoints/<land key>/ holds the land (pipeline/lib/saved-land.mjs):
// the ground, roads, structures and walls. Its key is the build's without the
// buildings and trees and what says how they look, so a run that differs only
// in those, or in the code only their steps read, puts them on the land already
// made. Until the land is whole the folder holds what an unfinished run got
// done of it (pipeline/lib/checkpoints.mjs), and the next run goes on from
// there. It is kept as long as a build in the store has that land.
//
// After a build completes, the store keeps the KEEP newest complete builds
// (by when their run started) and removes the rest, and every run folder
// whose processes run no more: REMOVED and KEPT lines, each with its size.
// Only the store's own folders (a key, or a key and a pid) are read or
// removed. The data folder is reached only through a link, which is
// removed, never followed.
//
// The lookup prints one line: the build's out folder, its key,
// harness=<sha>, places=<sha>, verdict=passed|"<the verdict>",
// started=<time>, tab-separated. --print-latest: the build of the current
// key (both mains fetched, the data and toolchain as they are now).
// --for=<harness commit> --places-sha=<places commit>: the build of those
// two commits, the data and toolchain as they are now: a branch's base
// (both named; the places commit is never guessed). Never another build in its place: when that key has no
// complete build, refused with why: IN PROGRESS, NOT COMPLETE (failed.json's
// why, or a run that died), or never built.
//
// Exit: 0 built, reused, in progress, discarded or found; 1 not complete or
// refused; 2 a wrong command.

import { execFileSync, spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cacheRoot, ensureDownloads, fileDigests, snapshotData } from "../pipeline/lib/shared-cache.mjs";
import { fileDigest as fileHash } from "../pipeline/lib/file-inventory.mjs";
import { inventory } from "../pipeline/lib/file-inventory.mjs";
import { emptyList } from "../pipeline/lib/world-tree.mjs";
import { tmpdir, totalmem } from "node:os";
import { mkdtempDisposableSync, closeSync, existsSync, lstatSync, mkdirSync, openSync, readFileSync, readdirSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync, writeSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createInterface } from "node:readline";

import { archive, buildResult, takeTree } from "./compare-builds.mjs";
import { placeFiles } from "./lib/place-files.mjs";
import { installAssets } from "./world-assets.mjs";
import { lockPath, running, startTime } from "./machine-lock.mjs";

const ROOT = fileURLToPath(new URL("../", import.meta.url));

/** The joined build's options (the lead's recipe, HANDOFF 2026-12-09): in the key. */
export const BUILD_ARGS = ["--grade"];

/** The build's options: BUILD_ARGS, then `--block=<block>` and `--start=<start>` when given. */
export function buildFlags({ block, start }) {
  return [...BUILD_ARGS, ...(block ? [`--block=${block}`] : []), ...(start ? [`--start=${start}`] : [])];
}

/** Node's heap for the joined build: not in the key, it changes no output.
 * Node stops at about 4 GB unless told otherwise. The rest of the machine's
 * memory is for the tile workers and the system. */
export const HEAP = `--max-old-space-size=${Math.floor(0.7 * totalmem() / 2 ** 20)}`;

/** How many complete builds the store keeps: main now and the two before
 * it, for a branch whose base is not the newest main (--for). */
export const KEEP = 3;

const COMPLETE = /^[0-9a-f]{64}$/;
const RUN = /^([0-9a-f]{64})\.(\d+)$/;

/** The key of a build's inputs {harness (commit), place (its folder), shared,
 * look, onLand (lib/place-files.mjs), data (dataDigest), toolchain
 * (toolchainNow), flags}: SHA-256 hex. */
export function inputKey({ harness, place, shared, look, onLand, data, toolchain, flags }) {
  return createHash("sha256").update(JSON.stringify({ harness, place, shared, look, onLand, data, toolchain, flags })).digest("hex");
}

/** The code of the commit `harness` that only the buildings' steps read: what
 * build-world.mjs reaches by the files each names and the land's steps do not.
 * The rest counts as the land's, build-world.mjs and what nothing names
 * included. */
export function buildingCode(harness, repo = ROOT) {
  const reads = new Map();
  // status 1: no line found.
  const lines = spawnSync("git", ["grep", "-E", String.raw`"[^"]*/[^"]*\.mjs"`, harness, "--", "*.mjs"], { cwd: repo, encoding: "utf8", maxBuffer: 64 << 20 });
  if (lines.status > 1 || lines.error) throw new Error(`git grep in ${repo}: ${lines.error?.message ?? lines.stderr}`);
  for (const line of lines.stdout.split("\n")) {
    const [, file, text] = line.match(/^[^:]+:([^:]+):(.*)$/u) ?? [];
    // From the file's own folder, or from the repository's: "/pipeline/...".
    for (const [, path] of (text ?? "").matchAll(/"([^"]*\/[^"]*\.mjs)"/gu)) {
      reads.set(file, [...(reads.get(file) ?? []), path.startsWith(".") ? join(dirname(file), path) : path.replace(/^\//u, "")]);
    }
  }
  const reached = (...from) => {
    const found = new Set(from);
    for (const file of found) for (const next of reads.get(file) ?? []) found.add(next);
    return found;
  };
  const solver = [...reads.keys()].filter((file) => file.startsWith("pipeline/walls/")); // Python starts these.
  const land = reached("pipeline/build-land.mjs", "pipeline/lib/saved-land.mjs", ...solver).add("pipeline/build-world.mjs");
  return reached("pipeline/build-world.mjs").difference(land);
}

/** The build keeps its exact commit. For land, hash the committed files instead.
 * Include new code by default (including workers, Python and configuration):
 * only what buildingCode names stays out, and the buildings' colors: the land
 * keeps no building (land-tiles.mjs), only the ground its massing helped to fit.
 * The species table only supplies variants, chosen after buildLand. Assets are
 * staged anew on every build, and the material definitions stay in the key. */
export function landKey(inputs, repo = ROOT) {
  const tree = execFileSync("git", ["ls-tree", "-rz", "--full-tree", inputs.harness], { cwd: repo, encoding: "utf8", maxBuffer: 64 << 20 });
  const code = createHash("sha256"), buildings = buildingCode(inputs.harness, repo);
  for (const entry of tree.split("\0")) {
    const path = entry.slice(entry.indexOf("\t") + 1);
    if (/^(?:docs|tests|studies|player|\.claude|\.github)\//u.test(path) || /^[^/]+\.md$/u.test(path)) continue;
    if (buildings.has(path) || path === "pipeline/kit/palette.json" || path === "assets.lock.json" || path === "pipeline/lib/tree-species.mjs" || path === "tools/tree-models.mjs") continue;
    code.update(entry).update("\0");
  }
  return inputKey({ ...inputs, harness: code.digest("hex"), look: null, onLand: null });
}

/** The folder in `folder` (cloud-block.mjs --to) that holds the build of a
 * block from these commits, by all of its record but the machine's tools; or
 * undefined. The data is the one the place's files pin. */
export function blockIn(folder, { harness, repo, places, place, block }) {
  if (!existsSync(folder)) return undefined;
  const { shared, look, onLand } = placeFiles(repo, places, place, block);
  const wanted = JSON.stringify([harness, place, shared, look, onLand, buildFlags({ block })]);
  return readdirSync(folder).map((name) => join(folder, name)).find((dir) => {
    if (!existsSync(join(dir, "complete.json"))) return false;
    const c = JSON.parse(readFileSync(join(dir, "complete.json"), "utf8"));
    return JSON.stringify([c.harness, c.place, c.shared, c.look, c.onLand, c.flags]) === wanted;
  });
}

/** The tools whose versions can change a build's output: node's version and
 * the first line of `osmium --version` (the map reader runs it). Refused
 * when osmium does not run. */
export function toolchainNow() {
  let osmium;
  try {
    osmium = execFileSync("osmium", ["--version"], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).split("\n")[0].trim();
  } catch (e) {
    throw new Error(`osmium --version failed (${e.message.split("\n")[0]}): the build needs osmium-tool (README.md)`);
  }
  return { node: process.version, osmium };
}

function wallEnvironment(env, harness, revision) {
  const input = execFileSync("git", ["show", revision + ":pipeline/walls/requirements.txt"], { cwd:harness });
  return JSON.parse(execFileSync("python3", ["-IB", join(ROOT, "pipeline/walls/regular.py"), "--toolchain"], {env, input, encoding:"utf8"}));
}

/** A place's data folder, links followed, nested files too: each file's path
 * -> {sha, the SHA-256 of its bytes; stamp, which any write to it changes}.
 * known(path, stamp): the SHA-256 of a file that need not be read, or
 * undefined. Refused when not there, holding no file, or holding something
 * neither file nor folder (a broken link). */
export function dataFiles(dir, known = () => undefined) {
  if (!existsSync(dir)) throw new Error(`the data folder ${dir} is not there`);
  const files = new Map();
  const walk = (d, rel) => {
    for (const n of readdirSync(d).sort()) {
      const p = join(d, n);
      const r = rel ? `${rel}/${n}` : n;
      const s = statSync(p, { bigint: true, throwIfNoEntry: false });
      if (s?.isDirectory()) walk(p, r);
      else if (s?.isFile()) {
        const stamp = [s.dev, s.ino, s.size, s.mtimeNs, s.ctimeNs].join();
        files.set(r, { stamp, sha: known(r, stamp) });
      } else throw new Error(`${p}: neither a file nor a folder (a broken link?): the data folder ${dir} is not whole`);
    }
  };
  walk(dir, "");
  if (files.size === 0) throw new Error(`the data folder ${dir} holds no file`);
  const unread = [...files].filter(([, f]) => f.sha === undefined);
  const digests = fileDigests(unread.map(([r]) => join(dir, r)));
  unread.forEach(([, f], i) => { f.sha = digests[i]; });
  return files;
}

/** The digest of dataFiles: {files, sha256}, the SHA-256 of every file's path
 * and the SHA-256 of its bytes, in path order. */
export function dataDigest(files) {
  return { files: files.size, sha256: createHash("sha256").update([...files].map(([r, { sha }]) => `${r}\t${sha}`).join("\n")).digest("hex") };
}

/** The command that builds `placeJson` into `out` with the harness tree
 * `src` and the build's options `flags` (buildFlags): the joined build
 * under the machine lock, as `main-build-<id>`. */
export function lockedBuild(src, placeJson, out, id, budgetMin, flags = BUILD_ARGS, captureMeshes = false) {
  return [process.execPath, join(ROOT, "tools/machine-lock.mjs"), "run", `--name=main-build-${id}`, `--budget-min=${budgetMin}`, "--max-wait-min=300", "--max-load-wait-min=300", "--", process.execPath, HEAP, join(src, captureMeshes ? "tools/lib/capture-windows.mjs" : "pipeline/build-slice.mjs"), placeJson, out, ...flags];
}

/** Bytes under `path`, links counted as links (never followed). */
function bytesOf(path) {
  const s = lstatSync(path);
  if (!s.isDirectory()) return s.size;
  let n = 0;
  for (const e of readdirSync(path)) n += bytesOf(join(path, e));
  return n;
}

const mb = (b) => `${(b / 1e6).toFixed(1)} MB`;
const readJson = (p) => (existsSync(p) ? JSON.parse(readFileSync(p, "utf8")) : null);

/** Whether run folder `dir` has a process of its run.json still running with
 * its start time. No run.json (a run that died before writing it): none. */
function runAlive(dir) {
  const r = readJson(join(dir, "run.json"));
  if (r === null) return false;
  if (!Array.isArray(r.procs)) throw new Error(`${dir}/run.json is no run record: see who wrote it`);
  return running(r.procs).length > 0;
}

/** The store's builds, newest first by when their run started: {name, dir,
 * key, started, state (complete | building | unfinished), complete (its
 * record), failed (its why), bytes}. Only folders named by a key, or a key
 * and a pid, are the store's. */
export function readStore(store) {
  if (!existsSync(store)) return [];
  const list = [];
  for (const name of readdirSync(store)) {
    const dir = join(store, name);
    const run = name.match(RUN);
    if (!COMPLETE.test(name) && !run) continue;
    const inputs = readJson(join(dir, "inputs.json"));
    const complete = run ? null : readJson(join(dir, "complete.json"));
    if (!run && !complete) throw new Error(`${dir} has no complete.json: a key's folder holds only a complete build; see who wrote it`);
    const state = complete ? "complete" : runAlive(dir) ? "building" : "unfinished";
    const failed = run ? readJson(join(dir, "failed.json"))?.why ?? "" : "";
    list.push({ name, dir, land: (complete ?? inputs)?.land, key: complete?.key ?? run[1], started: complete?.started ?? inputs?.started ?? "", state, complete, failed, bytes: bytesOf(dir) });
  }
  return list.sort((a, b) => (a.started < b.started ? 1 : a.started > b.started ? -1 : 0));
}

/** Removes from the store all but the `keep` newest complete builds (each
 * renamed to a run folder's name first, then deleted), and every run folder
 * whose processes run no more. Never one being built. Returns those removed. */
export function keepNewest(store, keep = KEEP) {
  const removed = [];
  let complete = 0;
  for (const e of readStore(store)) {
    if (e.state === "building") continue;
    if (e.state === "complete" && ++complete <= keep) continue;
    let doomed = e.dir;
    if (e.state === "complete") {
      // Out of its key's name first: a delete stopped partway leaves a run folder that did not finish, never a <key>/ without complete.json.
      doomed = `${e.dir}.${process.pid}`;
      rmSync(doomed, { recursive: true, force: true });
      renameSync(e.dir, doomed);
    }
    rmSync(doomed, { recursive: true, force: true });
    removed.push(e);
  }
  return removed;
}

/** The line naming complete build `e` (header). */
function lineOf(e) {
  const c = e.complete;
  return [join(e.dir, "out"), c.key, `harness=${c.harness}`, `places=${c.places}`, `verdict=${c.verdict ? JSON.stringify(c.verdict) : "passed"}`, `started=${c.started}`].join("\t");
}

/** The build of `key` in `store` (its line), else refused saying why: in
 * progress, not complete (the newest run's why), or never built. */
function buildOf(store, key, what) {
  const all = readStore(store).filter((e) => e.key === key);
  const done = all.find((e) => e.state === "complete");
  if (done) return lineOf(done);
  const live = all.find((e) => e.state === "building");
  if (live) throw new Error(`IN PROGRESS: ${what} (key ${key}) is being built in ${live.dir}; no other build stands in for it`);
  const last = all[0];
  if (last) throw new Error(`NOT COMPLETE: ${what} (key ${key}): ${last.failed || `its run died before finishing (${last.dir})`}; no other build stands in for it`);
  throw new Error(`never built: ${what} (key ${key}) has no build in ${store}: node tools/main-build.mjs "\${WK_MAIN_BUILD_ARGS[@]}" builds main (docs/PRACTICES.md, Running the tests)`);
}

/** origin/main's commit of the repository at `repo`, fetched first. */
function originMain(repo) {
  execFileSync("git", ["fetch", "-q", "origin"], { cwd: repo, stdio: ["ignore", "ignore", "pipe"] });
  return execFileSync("git", ["rev-parse", "--verify", "origin/main^{commit}"], { cwd: repo, encoding: "utf8" }).trim();
}

/** Commit `ref`'s full SHA in the repository at `repo`, else refused. */
function commitOf(repo, ref) {
  try {
    return execFileSync("git", ["rev-parse", "--verify", "--quiet", `${ref}^{commit}`], { cwd: repo, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  } catch {
    throw new Error(`${ref} is not a commit in ${repo} (fetched?)`);
  }
}

/** The inputs and key of harness commit `harnessSha` with places commit
 * `placesSha`, the data and toolchain as they are now, and the start cell
 * `start` (buildFlags). */
function keyed({ harness, harnessSha, placesSha, places, place, data, toolchain, block, start, wallToolchain = wallEnvironment, env = process.env }) {
  try {
    execFileSync("git", ["cat-file", "-e", `${placesSha}:${place}/place.json`], { cwd: places, stdio: "ignore" });
  } catch {
    throw new Error(`the places commit ${placesSha} (in ${places}) has no ${place}/place.json`);
  }
  // Inspect the exact requested world commit, even in a dirty checkout.
  const git = (...args) => execFileSync("git", args, { cwd: places, maxBuffer: 64 << 20 });
  const assets = git("ls-tree", "--name-only", placesSha, "assets.lock.json").length > 0;
  let downloads, pinned = {};
  const names = git("ls-tree", "--name-only", placesSha + ":" + place).toString().split("\n");
  if (names.includes("downloads.lock.json") && !names.includes("sources.json"))
    throw Error("downloads.lock.json requires sources.json in the same world revision");
  if (names.includes("sources.json")) {
    const get = name => git("show", placesSha + ":" + place + "/" + name);
    if (JSON.parse(get("sources.json")).point_cloud?.nodes)
      toolchain = { ...toolchain, walls: wallToolchain(env, harness, harnessSha) };
    if (names.includes("downloads.lock.json")) {
      using work = mkdtempDisposableSync(join(tmpdir(), "worldkit-receipt-"));
      for (const name of ["place.json","sources.json","downloads.lock.json"])
        writeFileSync(join(work.path,name), get(name));
      downloads = ensureDownloads(join(work.path,"place.json"));
      data = snapshotData(downloads);
      // ensureDownloads has just read them all, and the build does so again before it uses them.
      pinned = JSON.parse(get("downloads.lock.json")).files;
    }
  }
  const { paths, without, emptied, ...files } = placeFiles(places, placesSha, place, block);
  const read = dataFiles(data, (name) => pinned[name]);
  const inputs = { harness: harnessSha, places: placesSha, place, ...files, data: dataDigest(read), toolchain, flags: buildFlags({ block, start }) };
  return { inputs, key: inputKey(inputs), read, downloads, assets, paths, without, emptied };
}

/** The lookup (header): the line of the build of the current mains, or with
 * `forHarness` of that harness commit and places commit `placesSha` (both
 * required). Refusals throw, saying why. */
export function lookup({ harness = ROOT, places, place, data, store, block, start, forHarness, placesSha, toolchain = toolchainNow() }) {
  if (!forHarness) {
    const k = keyed({ harness, harnessSha: originMain(harness), placesSha: originMain(places), places, place, data, toolchain, block, start });
    return buildOf(store, k.key, `main (harness ${k.inputs.harness}, places ${k.inputs.places})`);
  }
  if (!placesSha) throw new Error(`--for needs --places-sha: the places commit the base was built with is named, never guessed`);
  const harnessSha = commitOf(harness, forHarness);
  const p = commitOf(places, placesSha);
  const k = keyed({ harness, harnessSha, placesSha: p, places, place, data, toolchain, block, start });
  return buildOf(store, k.key, `harness ${harnessSha} with places ${p}`);
}

/** One run (header): {state (built | reused | in-progress | discarded |
 * failed), key, dir, why}. `command(src, placeJson, out, flags)` is the
 * build's command line (default lockedBuild); `env` its environment;
 * `budgetMin` how long it should take (machine-lock.mjs), its alarm said here.
 * Refusals throw, naming what and where. */
export async function mainBuild({ harness = ROOT, places, place, data, store, block, start, env = process.env, command, budgetMin, captureMeshes = false, say = console.log, keep = KEEP, toolchain = toolchainNow(), wallToolchain = wallEnvironment }) {
  if (captureMeshes && [process.env,env].some(vars=>Object.keys(vars).some(k=>/BLOB_READ_WRITE_TOKEN|VERCEL_OIDC_TOKEN|VERCEL_TOKEN/.test(k))))
    throw Error("The capture job must not receive upload credentials");
  const { inputs, key, read, downloads, assets, paths, without, emptied } = keyed({ harness, env, wallToolchain, harnessSha: originMain(harness), placesSha: originMain(places), places, place, data, toolchain, block, start });
  if (captureMeshes) {
    if (!downloads || !assets) throw Error("Mesh capture requires pinned downloads and assets");
    if (existsSync(store) && readdirSync(store).length) throw Error("Mesh capture requires a fresh empty store. Refusing reuse.");
  }
  if (downloads) data = snapshotData(downloads);
  const dir = join(store, key);
  say(`main: harness ${inputs.harness}, places ${inputs.places}, place ${place}, ${toolchain.node}, ${toolchain.osmium}, key ${key}`);
  mkdirSync(store, { recursive: true });
  const mine = readStore(store).filter((e) => e.key === key);
  if (captureMeshes && mine.length) throw Error("Capture store already claimed. Refusing reuse.");
  const done = mine.find((e) => e.state === "complete");
  if (done) {
    say(`REUSED ${dir}: complete since ${done.complete.finished}, ${done.complete.verdict ? `failing its checks: ${done.complete.verdict}` : "passed"}`);
    return { state: "reused", key, dir };
  }
  const live = mine.find((e) => e.state === "building");
  if (live) {
    say(`IN PROGRESS ${live.dir}: a run building the same inputs still runs; nothing built`);
    return { state: "in-progress", key, dir: live.dir };
  }
  for (const e of mine) say(`not complete, built again: ${e.dir}: ${e.failed || "its run died before finishing"}`);
  const runDir = `${dir}.${process.pid}`;
  const me = { pid: process.pid, start: startTime(process.pid) };
  // A folder of this pid is an earlier run's, its pid since reused by this one: no longer running.
  rmSync(runDir, { recursive: true, force: true });
  mkdirSync(runDir);
  writeFileSync(join(runDir, "run.json"), JSON.stringify({ procs: [me] }));
  const land = landKey(inputs, harness), lands = join(resolve(store), "checkpoints"), landDir = join(lands, land);
  // The lands no build has: not this one, none complete, none that runs.
  const keepLands = () => {
    const used = new Set([land, ...readStore(store).filter((e) => e.state !== "unfinished").map((e) => e.land)]);
    if (existsSync(lands)) for (const k of readdirSync(lands)) if (!used.has(k)) rmSync(join(lands, k), { recursive: true, force: true });
  };
  // Said before the lands are looked at: of two runs that start together at least one sees the other.
  const started = new Date().toISOString();
  writeFileSync(join(runDir, "inputs.json"), JSON.stringify({ key, land, ...inputs, started }, null, 1));
  keepLands();
  // One run at a time makes a land; another that wants it meanwhile keeps none.
  const reads = existsSync(join(landDir, "land"));
  const makes = !reads && !readStore(store).some((e) => e.state === "building" && e.dir !== runDir && e.land === land);
  if (reads) say(`ON THE LAND of ${landDir}: only what stands on it is built`);
  if (makes && existsSync(landDir)) {
    // A save cut short (checkpoints.mjs) is no use to anyone.
    for (const n of readdirSync(landDir)) if (n.startsWith(".")) rmSync(join(landDir, n), { recursive: true, force: true });
    say(`GOING ON from ${readdirSync(landDir).join(", ") || "nothing"}: an earlier run of the same land`);
  }
  async function buildIn(runDir) {
    archive(inputs.places, join(runDir, "places"), places, paths);
    for (const folder of without) rmSync(join(runDir, "places", folder), { recursive: true });
    try {
      for (const list of emptied) emptyList(join(runDir, "places", list));
    } catch (e) {
      return fail(e.message);
    }
    const placeDir = join(runDir, "places", place);
    if (existsSync(join(placeDir, "data"))) return fail(`the places' origin/main holds ${place}/data itself; the data folder is given with --data`);
    if (!captureMeshes) symlinkSync(resolve(data), join(placeDir, "data"));
    const src = join(runDir, "src");
    const notTaken = takeTree(inputs.harness, src, harness);
    if (notTaken) return fail(notTaken);
    const pin = join(runDir,"places","assets.lock.json");
    // A world with no pin of its own is built with the assets the harness commit pins.
    if (!existsSync(pin)) {
      try {
        installAssets(src, env.WK_ASSETS);
      } catch (e) {
        return fail(`the assets of harness commit ${inputs.harness}: ${e.message}`);
      }
    }
    const out = join(runDir, "out");
    const cmd = (command ?? ((s, p, o, f) => lockedBuild(s, p, o, key.slice(0, 16), budgetMin, f, captureMeshes)))(src, join(placeDir, "place.json"), out, inputs.flags);
    say(`building ${runDir}: ${cmd.join(" ")}`);
    const outLog = join(runDir, "build.out.log");
    const errLog = join(runDir, "build.err.log");
    const fo = openSync(outLog, "w");
    const fe = openSync(errLog, "w");
    const t0 = Date.now();
    const [code, signal, err] = await new Promise((settle) => {
      const world = join(runDir, "places");
      const childEnv = { ...env, WK_WORLD_ROOT: existsSync(join(world,"assets.lock.json")) ? world : "", WK_CHECKPOINTS: !captureMeshes && (reads || makes) ? landDir : "" };
      if (captureMeshes) Object.assign(childEnv,{WK_CACHE_ROOT:cacheRoot(),WK_CACHE_REMOTE:"",WK_PUBLIC_BUILD_CACHE:"off"});
      const child = spawn(cmd[0], cmd.slice(1), { cwd: src, env:childEnv, stdio: ["ignore", fo, "pipe"] });
      createInterface({ input: child.stderr }).on("line", (l) => {
        writeSync(fe, `${l}\n`);
        if (l.startsWith("OVER BUDGET")) say(l);
      });
      child.on("error", (e) => settle([null, null, e.message]));
      child.on("close", (c, s) => settle([c, s, ""]));
      if (child.pid) {
        const procs = [me, { pid: child.pid, start: startTime(child.pid) }].filter((p) => p.start);
        writeFileSync(join(runDir, "run.json.tmp"), JSON.stringify({ procs }));
        renameSync(join(runDir, "run.json.tmp"), join(runDir, "run.json"));
      }
    });
    closeSync(fo);
    closeSync(fe);
    if (err) return fail(`the build did not start: ${err}`);
    // Before its result: a land it saved is kept even if the buildings failed.
    let after;
    try {
      // Only what was touched meanwhile is read again.
      after = dataDigest(dataFiles(data, (name, stamp) => (read.get(name)?.stamp === stamp ? read.get(name).sha : undefined)));
    } catch (e) {
      return discard(`the data could not be read again after the build: ${e.message}`);
    }
    if (inputs.toolchain.walls && JSON.stringify(wallToolchain(env, harness, inputs.harness)) !== JSON.stringify(inputs.toolchain.walls)) return discard("Wall solver environment changed during the build");
    if (after.sha256 !== inputs.data.sha256) return discard(`the data folder ${data} changed during the build (${inputs.data.files} files before, ${after.files} after, digest ${inputs.data.sha256.slice(0, 12)} then ${after.sha256.slice(0, 12)}): the build's inputs are not known`);
    const r = buildResult(code, readFileSync(outLog, "utf8"), signal, readFileSync(errLog, "utf8"));
    if (r.why) return fail(`${r.why} (${outLog}, ${errLog})`);
    if (!existsSync(out) || readdirSync(out).length === 0) return fail(`the build exited ${code} but wrote no files in ${out}`);
    const complete = { key, land, ...inputs, started, finished: new Date().toISOString(), seconds: Math.round((Date.now() - t0) / 1000), verdict: r.verdict, bytes: bytesOf(runDir) };
    if (existsSync(pin)) {
      const {commit} = JSON.parse(readFileSync(pin));
      if (!/^[a-f0-9]{40}$/u.test(commit)) return fail("Invalid archived assets.lock.json commit");
      complete[r.verdict ? "previewInputs" : "release"] = { assets: commit, downloads, files: {
        assets: inventory(join(out,"assets")), tiles: inventory(join(out,"tiles")),
      }};
    }
    if (captureMeshes) {
      if (r.verdict || !complete.release) return fail("Mesh capture requires a successful pinned release");
      complete.meshInventory = fileHash(join(runDir,"meshes","inventory.json"));
    }
    writeFileSync(join(runDir, "complete.json"), JSON.stringify(complete, null, 1));
    return { state: "renaming", verdict: r.verdict, complete };
  }
  const fail = (why) => {
    writeFileSync(join(runDir, "failed.json"), JSON.stringify({ key, why, at: new Date().toISOString() }, null, 1));
    say(`NOT COMPLETE ${runDir}: ${why}`);
    return { state: "failed", key, dir: runDir, why };
  };
  // The inputs were not the key's all along: nor is what the run saved.
  const discard = (why) => {
    if (makes) rmSync(landDir, { recursive: true, force: true });
    return fail(why);
  };
  let r;
  let renamed = false;
  try {
    r = await buildIn(runDir);
    if (r.state !== "renaming") return r;
    // Renamed with its claim live: never seen as a run that died meanwhile.
    say(`RENAMING ${runDir} to ${dir}`);
    try {
      renameSync(runDir, dir);
      renamed = true;
    } catch (e) {
      if (!["ENOTEMPTY", "EEXIST"].includes(e.code)) throw e;
      rmSync(runDir, { recursive: true, force: true });
      say(`DISCARDED ${runDir}: another run completed the same inputs first (${dir}); this copy removed`);
      return { state: "discarded", key, dir };
    }
  } finally {
    // The run's claim ends with it, whatever happened, after the rename.
    rmSync(join(renamed ? dir : runDir, "run.json"), { force: true });
  }
  if (makes && existsSync(landDir)) for (const n of readdirSync(landDir)) if (n !== "land") rmSync(join(landDir, n), { recursive: true, force: true });
  say(`BUILT ${dir} in ${r.complete.seconds} s: ${r.verdict ? `failing its checks: ${r.verdict}` : "passed"}; ${mb(r.complete.bytes)}`);
  for (const e of keepNewest(store, keep)) say(`REMOVED ${e.name} (${e.state}, started ${e.started || "?"}): ${mb(e.bytes)}`);
  keepLands();
  for (const e of readStore(store)) say(`KEPT ${e.name} (${e.state}, started ${e.started}${e.complete ? `, harness ${e.complete.harness.slice(0, 8)}, places ${e.complete.places.slice(0, 8)}` : ""}): ${mb(e.bytes)}`);
  return { state: "built", key, dir };
}

function usage(why) {
  process.stderr.write(`usage: node tools/main-build.mjs --places=<checkout> --place=<folder> --data=<folder> --store=<folder> [--block=14/<x>/<y> | --start=<code>[,<code>...]] [--budget-min=<minutes> [--capture-meshes] | --print-latest | --for=<harness commit> --places-sha=<places commit>] (${why})\n`);
  process.exit(2);
}

async function main() {
  const o = {};
  for (const a of process.argv.slice(2)) {
    if (a === "--capture-meshes") o.captureMeshes = true;
    else if (a === "--print-latest") o.latest = true;
    else {
      const m = a.match(/^--(places|place|data|store|block|start|budget-min|for|places-sha)=(.+)$/);
      if (!m) usage(`unknown or empty argument ${a}`);
      o[m[1]] = m[2];
    }
  }
  if (o["places-sha"] && !o.for) usage("--places-sha only with --for");
  if (o.captureMeshes && (o.latest || o.for)) usage("capture requires a fresh build");
  if (o.block && o.start) usage("--start is for a whole place: a block's build finds a road to start on itself");
  if (!o.store) usage("no --store");
  for (const k of ["places", "place", "data"]) if (!o[k]) usage(`no --${k}`);
  if (o.for && !o["places-sha"]) usage("--for needs --places-sha: the places commit the base was built with is named, never guessed");
  if (o.latest && o.for) usage("--print-latest or --for, not both");
  if (!o.latest && !o.for && !(Number(o["budget-min"]) > 0)) usage("a build takes --budget-min=<minutes>: how long it should take");
  const where = { captureMeshes:o.captureMeshes, places: resolve(o.places), place: o.place, data: resolve(o.data), store: resolve(o.store), block: o.block, start: o.start };
  try {
    if (o.latest || o.for) {
      console.log(lookup({ ...where, forHarness: o.for, placesSha: o["places-sha"] }));
      return;
    }
    lockPath();
    const r = await mainBuild({ ...where, budgetMin: o["budget-min"] });
    process.exitCode = r.state === "failed" ? 1 : 0;
  } catch (e) {
    console.error(`REFUSED: ${e.message}`);
    process.exitCode = 1;
  }
}

if (import.meta.main) main();
