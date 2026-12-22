// A worktree's setup, checked in seconds (PHP-288; docs/PRACTICES.md, Setup), the one place that says what a set-up worktree has and how
// to get it:
//
//   node tools/lib/worktree-setup.mjs     this checkout: exit 0 and SET UP
//                                         with its proof, or 2 and REFUSED
//
// tools/godot-tests.mjs (the pieces it needs) and tools/shot.mjs (the decoder
// and the import) run it first and refuse with exit 2: godot-tests runs under
// `machine-lock run`, so its refusal comes in the first seconds of a slot. Each missing piece is named with the one command that fixes it,
// in the order to run them:
//
//   node_modules  every package package-lock.json's root lists (dependencies
//                 and devDependencies) resolves from the root by Node's ESM
//                 resolver to a file that is there, at the lock's version
//   validate      the same for tools/validate (the validators)
//   decoder       every library game/addons/meshopt_decoder's .gdextension
//                 lists for this platform is built (bin/ is git-ignored)
//   assets        the models and textures assets.lock.json pins are in game/,
//                 each with its pinned content (Git ignores them)
//   import        the Godot project was imported since its scripts last
//                 declared or moved a class: every class_name of a .gd file
//                 under game/ that Git sees (tracked, or untracked and not
//                 ignored) is in game/.godot/global_script_class_cache.cfg
//                 at its script's path (declaredClasses); and every asset
//                 of a kind the project imports, the installed ones too,
//                 has its .import sidecar, the
//                 imported files it lists, and Godot's md5 record of the
//                 content imported equal to the source's (importedAssets)
//
// Each problem carries its fix as text (`fix`, for a person: the command
// under the machine lock) and, where one command fixes it, as `run` (a shell
// command line, run at the root with paths.local.sh's environment, no lock
// of its own), so the commands are written once, here.
//
// Not checked (a known limit): sharp's prebuilt binary in tools/validate.

import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { ASSET_DIRS, PIN, installProblem } from "../world-assets.mjs";

export const SETUP_PIECES = ["node_modules", "validate", "decoder", "assets", "import"];

const LOCKED = (cmd) => `node tools/machine-lock.mjs run --name=<who> -- ${cmd}`;
/** A fix that one shell line does: {run} the bare command, {fix} the one a person runs (`pre` is the part not under the lock). */
const fixing = (cmd, pre = "") => ({ run: pre ? `${pre} && ${cmd}` : cmd, fix: `${pre ? `${pre} && ` : ""}${LOCKED(cmd)}` });
const EXT = "game/addons/meshopt_decoder/meshopt_decoder.gdextension";
const IMPORTED = "game/.godot/global_script_class_cache.cfg";
/** The .gdextension's platform names (Godot's feature tags) by Node's. */
const GODOT_PLATFORM = { darwin: "macos", linux: "linux", win32: "windows" };

/** Resolves `names` from `dir` with Node's ESM resolver (as the code there
 * imports them), in a child started there: {name: {file, version} | {error}}. */
function resolveFrom(dir, names) {
  const script = `
import { findPackageJSON } from "node:module";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
const out = {};
for (const name of JSON.parse(process.argv[1])) {
  try {
    const file = fileURLToPath(import.meta.resolve(name));
    const pj = findPackageJSON(name, import.meta.url);
    out[name] = { file, version: JSON.parse(readFileSync(pj, "utf8")).version };
  } catch (e) {
    out[name] = { error: e.code ?? e.message };
  }
}
process.stdout.write(JSON.stringify(out));`;
  const r = spawnSync(process.execPath, ["--input-type=module", "-e", script, JSON.stringify(names)], { cwd: dir, encoding: "utf8" });
  if (r.status !== 0) throw new Error(`resolving packages in ${dir} failed (exit ${r.status}): ${r.stderr.trim().split("\n").at(-1)}`);
  return JSON.parse(r.stdout);
}

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
/** A refusal's list: its first 5 items named, the rest counted. */
const named = (list) => (list.length > 5 ? `${list.slice(0, 5).join(", ")} and ${list.length - 5} more` : list.join(", "));

/** The packages the lock at `at` (relative to `root`) lists, checked: {problem} or {proof}. */
function packages(root, at) {
  const lockName = join(at, "package-lock.json");
  const nm = join(at, "node_modules");
  const file = join(root, lockName);
  const restore = `git restore ${lockName}`;
  if (!existsSync(file)) return { problem: `${nm}: no ${lockName}`, fix: restore };
  let lock;
  try {
    lock = JSON.parse(readFileSync(file, "utf8"));
  } catch (e) {
    return { problem: `${nm}: ${lockName} is no JSON (${e.message})`, fix: restore };
  }
  const top = lock?.packages?.[""] ?? {};
  const names = Object.keys({ ...top.dependencies, ...top.devDependencies }).sort();
  if (names.length === 0) return { problem: `${nm}: ${lockName}'s root lists no package: nothing to check`, fix: restore };
  const got = resolveFrom(join(root, at), names);
  const bad = [];
  const good = [];
  for (const name of names) {
    const want = lock.packages[`node_modules/${name}`]?.version;
    const g = got[name];
    if (g.error) bad.push(`${name} (does not resolve: ${g.error})`);
    else if (!existsSync(g.file)) bad.push(`${name} (resolves to ${g.file}, which is not there)`);
    else if (g.version !== want) bad.push(`${name} (${g.version} installed, the lock has ${want})`);
    else good.push(`${name} ${want}`);
  }
  if (bad.length) return { problem: `${nm}: ${bad.length} of ${plural(names.length, `package ${lockName} lists does`, `packages ${lockName} lists do`)} not resolve: ${named(bad)}` };
  return { proof: `${nm}: ${plural(names.length, `package ${lockName} lists resolves at its version`, `packages ${lockName} lists resolve at its versions`)} (${good.join(", ")})` };
}

/** The decoder's libraries for `platform` (Node's name), checked. */
function decoder(root, platform) {
  const name = GODOT_PLATFORM[platform] ?? platform;
  const fix = fixing(`env MESHOPT_BUILD_DIR="$WK_SCRATCH/meshopt-build" game/addons/meshopt_decoder/build.sh ${name}`);
  const file = join(root, EXT);
  if (!existsSync(file)) return { problem: `meshopt decoder: no ${EXT}`, fix: `git restore ${EXT}` };
  const text = readFileSync(file, "utf8");
  const libs = text.slice(text.indexOf("[libraries]")).split("\n").map((l) => l.match(/^\s*([\w.]+)\s*=\s*"res:\/\/(.+)"\s*$/)).filter((m) => m && m[1].split(".")[0] === name).map((m) => join("game", m[2]));
  if (!text.includes("[libraries]") || libs.length === 0) return { problem: `meshopt decoder: meshopt_decoder.gdextension lists no library for ${name}`, fix: `none: the addon has no build for ${name} (game/addons/meshopt_decoder/README.md, Build)` };
  const missing = libs.filter((l) => !existsSync(join(root, l)));
  if (missing.length) return { problem: `meshopt decoder: ${missing.length} of the ${libs.length} libraries meshopt_decoder.gdextension lists for ${name} ${missing.length === 1 ? "is" : "are"} not built: ${named(missing)}`, with: fix };
  return { proof: `meshopt decoder: the ${libs.length} libraries meshopt_decoder.gdextension lists for ${name} are built` };
}

/** The classes the scripts of the game at `root` declare: every `class_name`
 * in a .gd file under game/ that Git sees (tracked, or untracked and not
 * ignored), after any annotations on its line, with its script's res://
 * path, sorted by name: {classes: [{name, path}], gone: [tracked files not
 * in the worktree]}. The one scan (tests/fixtures/set-up-worktree.mjs uses it). */
export function declaredClasses(root) {
  const files = execFileSync("git", ["ls-files", "-co", "--exclude-standard", "--", "game/*.gd"], { cwd: root, encoding: "utf8" }).split("\n").filter(Boolean);
  const gone = files.filter((f) => !existsSync(join(root, f)));
  const classes = files.filter((f) => !gone.includes(f)).flatMap((f) => [...readFileSync(join(root, f), "utf8").matchAll(/^\s*(?:@\w+\s+)*class_name\s+(\w+)/gm)].map((m) => ({ name: m[1], path: `res://${f.slice("game/".length)}` })));
  return { classes: classes.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0)), gone };
}

/** The imported files a .import sidecar's `dest_files` lists, relative to game/ (".godot/imported/…"). */
export function importedFiles(sidecar) {
  const line = sidecar.match(/^dest_files=\[(.*)\]\s*$/m);
  return line ? [...line[1].matchAll(/"res:\/\/([^"]+)"/g)].map((m) => m[1]) : [];
}

/** Godot's record of the source content an imported file was made from
 * (`source_md5="…"`), beside it: `<file>-<hash>.md5` for `<file>-<hash>[.<format>].<ext>`. */
export function md5Record(imported) {
  const m = imported.match(/^(.*-[0-9a-f]{32})\./);
  if (!m) throw new Error(`${imported}: not an imported file's name (<file>-<32 hex>[.<format>].<ext>)`);
  return `${m[1]}.md5`;
}

/** The installed assets of the game at `root` (Git ignores them) that Godot
 * reads: the files of ASSET_DIRS, but for a folder with a .gdignore. */
function installedAssets(root) {
  return ASSET_DIRS.filter((d) => existsSync(join(root, "game", d)) && !existsSync(join(root, "game", d, ".gdignore")))
    .flatMap((d) => readdirSync(join(root, "game", d), { recursive: true, withFileTypes: true }).filter((f) => f.isFile()).map((f) => join(f.parentPath, f.name).slice(join(root, "/").length)));
}

/** The assets of the game at `root` checked against its import: every file
 * under game/ that Git sees or an install put there, of a kind the project imports (an extension a
 * git-visible .import sidecar's source has), has its sidecar; every file
 * its sidecar's dest_files lists is under game/.godot/imported; and Godot's
 * md5 record there of the content it imported is the source's md5 now. */
function importedAssets(root) {
  const seen = execFileSync("git", ["ls-files", "-co", "--exclude-standard", "--", "game"], { cwd: root, encoding: "utf8" }).split("\n").filter(Boolean);
  const files = [...new Set([...seen, ...installedAssets(root)])].sort();
  const visible = new Set(files);
  const sources = files.filter((f) => f.endsWith(".import")).map((f) => f.slice(0, -".import".length));
  const kinds = [...new Set(sources.map((f) => f.slice(f.lastIndexOf(".") + 1)))].sort();
  const assets = files.filter((f) => !f.endsWith(".import") && kinds.some((k) => f.endsWith(`.${k}`)));
  const noSidecar = assets.filter((f) => !visible.has(`${f}.import`));
  if (noSidecar.length) return { problem: `Godot import: ${plural(noSidecar.length, "asset", "assets")} of a kind the project imports ${noSidecar.length === 1 ? "has" : "have"} no .import sidecar (it was never imported): ${named(noSidecar)}` };
  const gone = sources.filter((f) => !existsSync(join(root, f)));
  if (gone.length) return { problem: `Godot import: ${plural(gone.length, "sidecar's source is", "sidecars' sources are")} not in the worktree: ${named(gone)}`, fix: `git restore ${gone.join(" ")} (or git rm ${gone.length === 1 ? "it and its .import" : "them and their .import"})` };
  const unimported = [];
  const changed = [];
  let count = 0;
  for (const f of sources) {
    const text = readFileSync(join(root, `${f}.import`), "utf8");
    const dests = importedFiles(text);
    if (dests.length === 0) {
      // The keep and skip importers import nothing: no dest_files is right for them only.
      const importer = text.match(/^importer="([^"]*)"/m)?.[1];
      if (importer !== "keep" && importer !== "skip") unimported.push(`${f} (its sidecar, importer ${importer ?? "not named"}, lists no dest_files)`);
      continue;
    }
    count += dests.length;
    const absent = dests.filter((d) => !existsSync(join(root, "game", d)));
    if (absent.length) {
      unimported.push(`${f} (${absent.map((d) => d.slice(d.lastIndexOf("/") + 1)).join(", ")})`);
      continue;
    }
    const record = join(root, "game", md5Record(dests[0]));
    const recorded = existsSync(record) ? readFileSync(record, "utf8").match(/^source_md5="([0-9a-f]{32})"/m)?.[1] : undefined;
    if (recorded !== createHash("md5").update(readFileSync(join(root, f))).digest("hex")) changed.push(f);
  }
  if (unimported.length) return { problem: `Godot import: ${plural(unimported.length, "asset's imported files are", "assets' imported files are")} not under game/.godot/imported (imported before ${unimported.length === 1 ? "it" : "they"} landed): ${named(unimported)}` };
  if (changed.length) return { problem: `Godot import: ${plural(changed.length, "asset", "assets")} changed since ${changed.length === 1 ? "its" : "their"} import (${changed.length === 1 ? "its md5 is" : "their md5s are"} not the one Godot recorded): ${named(changed)}` };
  return { proof: `the ${plural(sources.length, "asset", "assets")} of a kind the project imports (${kinds.join(", ") || "none"}) ${sources.length === 1 ? "has its sidecar, its" : "have their sidecars, their"} ${count} imported files and the import of ${sources.length === 1 ? "its" : "their"} current content` };
}

/** The pinned assets in the game at `root`, checked. */
function pinnedAssets(root) {
  if (!existsSync(join(root, PIN))) return { problem: `assets: no ${PIN}`, fix: `git restore ${PIN}` };
  const problem = installProblem(root);
  if (!problem) return { proof: `assets: the ${Object.keys(JSON.parse(readFileSync(join(root, PIN), "utf8")).files).length} files ${PIN} pins are in game/, each with its pinned content` };
  const there = ASSET_DIRS.filter((d) => existsSync(join(root, "game", d)));
  // Installed ones may hold work not yet in the asset repository: what to do with them is the person's.
  return { problem: `assets: ${problem}`, ...(there.length ? { fix: `keep any work of your own in ${there.map((d) => `game/${d}`).join(" and ")}, delete ${there.length === 1 ? "it" : "them"}, then run node tools/world-assets.mjs install` } : {}) };
}

/** The import of the project at `root`, checked against the classes its scripts declare, each at its path. */
function imported(root) {
  if (!existsSync(join(root, IMPORTED))) return { problem: `Godot import: no ${IMPORTED}: the project was never imported` };
  const { classes, gone } = declaredClasses(root);
  if (gone.length) return { problem: `Godot import: ${plural(gone.length, "script Git tracks is", "scripts Git tracks are")} not in the worktree: ${named(gone)}`, fix: `git restore ${gone.join(" ")} (or git rm ${gone.length === 1 ? "it" : "them"})` };
  if (classes.length === 0) return { problem: "Godot import: no script under game/ declares a class_name: nothing to check the import against" };
  // Each entry of the cache, as Godot writes it: {"base": …, "class": &"X", …, "path": "res://…"}.
  const cached = new Set([...readFileSync(join(root, IMPORTED), "utf8").matchAll(/\{[^{}]*\}/g)].map((e) => `${e[0].match(/"class": &"(\w+)"/)?.[1]} ${e[0].match(/"path": "([^"]+)"/)?.[1]}`));
  const missing = classes.filter((c) => !cached.has(`${c.name} ${c.path}`)).map((c) => `${c.name} at ${c.path}`);
  if (missing.length) return { problem: `Godot import: ${IMPORTED} misses ${missing.length} of the ${classes.length} classes the scripts declare (${named(missing)}): the import is older than the scripts` };
  const assets = importedAssets(root);
  if (assets.problem) return assets;
  return { proof: `Godot import: ${IMPORTED} lists the ${classes.length} classes the scripts declare, each at its script's path; ${assets.proof}` };
}

/** What of `pieces` (SETUP_PIECES) is missing in the worktree at `root` on
 * `platform`: {problems: [{piece, what, fix, run?}], proof: [line]}; `run` only where one shell line fixes it. */
export function checkSetup(root, { pieces = SETUP_PIECES, platform = process.platform } = {}) {
  for (const p of pieces) if (!SETUP_PIECES.includes(p)) throw new Error(`unknown setup piece ${p} (${SETUP_PIECES.join(", ")})`);
  const problems = [];
  const proof = [];
  const add = (piece, r, fix) => {
    // r.fix: a fix of its own (text only: nothing to run); else `fix`, {run, fix}.
    if (r.problem) problems.push({ piece, what: r.problem, ...(r.fix === undefined ? (r.with ?? fix) : { fix: r.fix }) });
    else proof.push(r.proof);
  };
  const want = new Set(pieces);
  if (want.has("node_modules")) add("node_modules", packages(root, ""), fixing("npm ci"));
  if (want.has("validate")) add("validate", packages(root, "tools/validate"), fixing(`sh -c "cd tools/validate && npm ci --ignore-scripts && npm rebuild sharp"`));
  if (want.has("decoder")) add("decoder", decoder(root, platform));
  if (want.has("assets")) add("assets", pinnedAssets(root), { run: "node tools/world-assets.mjs install", fix: "node tools/world-assets.mjs install (WK_ASSETS: a worldkit-assets checkout at the commit assets.lock.json names)" });
  if (want.has("import")) {
    const r = imported(root);
    // The decoder's extension listed before the first import, else Godot 4.7.2 exits with signal 11 after it
    // (game/addons/meshopt_decoder/README.md, Known issue).
    add("import", r, fixing(`"$WH_GODOT" --headless --path game --import`, "mkdir -p game/.godot && echo res://addons/meshopt_decoder/meshopt_decoder.gdextension > game/.godot/extension_list.cfg"));
  }
  return { problems, proof };
}

/** The refusal's text for `problems` (checkSetup's), one piece and its fix per pair of lines. */
export function setupRefusal(problems) {
  return [`REFUSED: this worktree is not set up (docs/PRACTICES.md, Setup); ${plural(problems.length, "piece", "pieces")} missing, each with its fix, run in this order at the worktree's root with paths.local.sh sourced:`, ...problems.flatMap((p) => [`  ${p.what}`, `  fix: ${p.fix}`])].join("\n");
}

if (import.meta.main) {
  const { problems, proof } = checkSetup(fileURLToPath(new URL("../../", import.meta.url)));
  if (problems.length > 0) {
    console.error(setupRefusal(problems));
    process.exit(2);
  }
  console.log(["SET UP", ...proof].join("\n"));
}
