// Made-up set-up worktrees for tests of the tools that check their setup
// first (tools/lib/worktree-setup.mjs, PHP-288): a test runs such a tool in
// a copy of this checkout that passes the check without a real Godot
// import or a built decoder, so `npm test` needs neither.
import { createHash } from "node:crypto";
import { constants, cpSync, existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { declaredClasses, importedFiles, md5Record } from "../../tools/lib/worktree-setup.mjs";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));

const put = (root, f, text) => {
  mkdirSync(join(root, f, ".."), { recursive: true });
  writeFileSync(join(root, f), text);
};

/** Every library the decoder's .gdextension in `root` lists (every platform), written as a made-up file. */
export function fakeDecoder(root) {
  const ext = readFileSync(join(root, "game/addons/meshopt_decoder/meshopt_decoder.gdextension"), "utf8");
  for (const m of ext.matchAll(/^\s*[\w.]+\s*=\s*"res:\/\/(.+)"\s*$/gm)) put(root, join("game", m[1]), "made up\n");
}

/** A made-up import of `root`'s project: the class cache listing `classes`
 * ([{name, path}]; by default what its scripts declare, declaredClasses), as
 * Godot writes it; for every .import sidecar under game/ (found on disk), its
 * imported files made up and Godot's md5 record of its source's content. */
export function fakeImport(root, classes = declaredClasses(root).classes) {
  put(root, "game/.godot/global_script_class_cache.cfg", `list=[${classes.map((c) => `{\n"base": &"RefCounted",\n"class": &"${c.name}",\n"icon": "",\n"language": &"GDScript",\n"path": "${c.path}"\n}`).join(", ")}]\n`);
  const game = join(root, "game");
  for (const f of readdirSync(game, { recursive: true }).filter((f) => f.endsWith(".import") && !f.startsWith(".godot"))) {
    const dests = importedFiles(readFileSync(join(game, f), "utf8"));
    for (const d of dests) put(game, d, "made up\n");
    const md5 = createHash("md5").update(readFileSync(join(game, f.slice(0, -".import".length)))).digest("hex");
    put(game, md5Record(dests[0]), `source_md5="${md5}"\ndest_md5="made up"\n`);
  }
}

/** A copy of this checkout's code (tools, pipeline, tests, game with its
 * installed assets, the package files and the asset pin) at `dir`, a Git repository of its own (nothing committed), its
 * node_modules this checkout's; the decoder's libraries made up (unless
 * `decoder` is false) and its import made up (unless `imported` is false). */
export function setUpCopy(dir, { decoder = true, imported = true } = {}) {
  const skip = (f) => !/(^|\/)(node_modules|\.godot|bin)(\/|$)/.test(f.slice(ROOT.length));
  for (const d of ["tools", "pipeline", "tests", "game"]) cpSync(join(ROOT, d), join(dir, d), { recursive: true, filter: skip, mode: constants.COPYFILE_FICLONE });
  for (const f of ["package.json", "package-lock.json", "assets.lock.json", ".gitignore"]) cpSync(join(ROOT, f), join(dir, f));
  for (const at of ["", "tools/validate/"]) if (existsSync(join(ROOT, at, "node_modules"))) symlinkSync(realpathSync(join(ROOT, at, "node_modules")), join(dir, at, "node_modules"));
  execFileSync("git", ["init", "-q"], { cwd: dir });
  if (decoder) fakeDecoder(dir);
  if (imported) fakeImport(dir);
  return dir;
}

/** A made-up worktree at `dir` holding only a game: this checkout's decoder
 * .gdextension, one script declaring a class, a Git repository of its own;
 * its decoder libraries and import made up unless `decoder` or `imported`
 * is false. Its game folder is `dir`/game. */
export function setUpGame(dir, { decoder = true, imported = true } = {}) {
  const ext = "game/addons/meshopt_decoder/meshopt_decoder.gdextension";
  put(dir, ext, readFileSync(join(ROOT, ext), "utf8"));
  put(dir, "game/scripts/made_up.gd", "class_name MadeUpGame\n");
  put(dir, ".gitignore", ".godot/\nbin/\n");
  execFileSync("git", ["init", "-q"], { cwd: dir });
  if (decoder) fakeDecoder(dir);
  if (imported) fakeImport(dir);
  return dir;
}

/** Worktree `root` set up as the setup check asks, wholly made up (no Git
 * repository needed): each lock's one package installed, the decoder built
 * for every platform, one script declaring a class, the project imported;
 * what Git ignores in a real checkout ignored here too (.gitignore), so a
 * repository made of it stays clean. */
export function setUpMadeUp(root) {
  put(root, ".gitignore", "node_modules/\ngame/.godot/\nbin/\n");
  for (const [at, name, field] of [["", "made-up-a", "dependencies"], ["tools/validate/", "made-up-v", "devDependencies"]]) {
    put(root, `${at}package-lock.json`, JSON.stringify({ lockfileVersion: 3, packages: { "": { [field]: { [name]: "1.0.0" } }, [`node_modules/${name}`]: { version: "1.0.0" } } }));
    put(root, `${at}node_modules/${name}/package.json`, JSON.stringify({ name, version: "1.0.0", type: "module", exports: "./index.js" }));
    put(root, `${at}node_modules/${name}/index.js`, "export {};\n");
  }
  const platforms = ["macos", "linux", "windows"];
  put(root, "game/addons/meshopt_decoder/meshopt_decoder.gdextension", `[libraries]\n${platforms.map((p) => `${p}.debug = "res://addons/meshopt_decoder/bin/lib.${p}"`).join("\n")}\n`);
  fakeDecoder(root);
  put(root, "game/scripts/made_up.gd", "class_name MadeUp\n");
  fakeImport(root, [{ name: "MadeUp", path: "res://scripts/made_up.gd" }]);
  return root;
}
