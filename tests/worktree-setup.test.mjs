// tools/lib/worktree-setup.mjs: a worktree's setup checked in seconds, before
// the gate or the suite spends a machine-lock slot on it (PHP-288). On
// made-up worktree layouts: every package each package-lock.json's root
// lists resolves (by Node's own resolver, not a folder listing) at the
// lock's version, the decoder's libraries for this platform are built, the
// Godot project is imported; each missing piece is named with the one
// command that fixes it.

import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { SETUP_PIECES, checkSetup, declaredClasses, setupRefusal } from "../tools/lib/worktree-setup.mjs";
import { fakeImport, setUpCopy } from "./fixtures/set-up-worktree.mjs";

function scratch(fn) {
  const dir = mkdtempSync(join(tmpdir(), "worldkit-setup-"));
  return Promise.resolve(fn(dir)).finally(() => rmSync(dir, { recursive: true, force: true }));
}

const write = (file, text) => {
  mkdirSync(join(file, ".."), { recursive: true });
  writeFileSync(file, text);
};

/** A made-up package `name` at `version` in `nm` (a node_modules folder): an
 * ESM package with an exports map, or (`main`) a legacy main file. */
function pkg(nm, name, version, { main = false } = {}) {
  const dir = join(nm, name);
  write(join(dir, "package.json"), JSON.stringify(main ? { name, version, main: "lib/main.js" } : { name, version, type: "module", exports: "./index.js" }));
  write(join(dir, main ? "lib/main.js" : "index.js"), "export const x = 1;\n");
}

/** A lock whose root lists `deps` ({name: version}) under `field`. */
const lock = (deps, field = "dependencies") => JSON.stringify({
  name: "made-up", lockfileVersion: 3, requires: true,
  packages: { "": { name: "made-up", [field]: deps }, ...Object.fromEntries(Object.entries(deps).map(([n, v]) => [`node_modules/${n}`, { version: v }])) },
});

/** The made-up platform the layouts build the decoder for, and one they do not. */
const PLATFORM = "linux";
const LIBS = ["bin/libmade_up.linux.template_debug.x86_64.so", "bin/libmade_up.linux.template_release.x86_64.so"];

/** The classes the made-up scripts declare and where (one after an annotation on the same line). */
const CLASSES = [{ name: "MadeUpOne", path: "res://scripts/one.gd" }, { name: "MadeUpTwo", path: "res://scripts/sub/two.gd" }];

/** A made-up image asset and its import sidecar as Godot writes one: two
 * imported files (two texture formats) under .godot/imported. */
const HASH = "0123456789abcdef0123456789abcdef";
const sidecar = (res, name) => `[remap]

importer="texture"
type="CompressedTexture2D"
path.s3tc="res://.godot/imported/${name}-${HASH}.s3tc.ctex"
path.etc2="res://.godot/imported/${name}-${HASH}.etc2.ctex"

[deps]

source_file="${res}"
dest_files=["res://.godot/imported/${name}-${HASH}.s3tc.ctex", "res://.godot/imported/${name}-${HASH}.etc2.ctex"]

[params]

compress/mode=2
`;

/** A worktree set up completely, a Git repository: two root packages (one
 * ESM with exports, one with a legacy main), one validator package, the
 * decoder's two libraries for PLATFORM (none for web), two scripts declaring
 * CLASSES, one image with its sidecar, and the Godot import listing the
 * classes and holding the image's imported files and Godot's md5 record. */
function worktree(dir) {
  const r = join(dir, "wt");
  write(join(r, "package-lock.json"), lock({ "made-up-a": "1.2.3", "@made/up-b": "0.0.7" }));
  pkg(join(r, "node_modules"), "made-up-a", "1.2.3");
  pkg(join(r, "node_modules"), "@made/up-b", "0.0.7", { main: true });
  write(join(r, "tools/validate/package-lock.json"), lock({ "made-up-validator": "2.0.0" }, "devDependencies"));
  pkg(join(r, "tools/validate/node_modules"), "made-up-validator", "2.0.0");
  const ext = join(r, "game/addons/meshopt_decoder");
  write(join(ext, "meshopt_decoder.gdextension"), `[configuration]

entry_symbol = "made_up_init"

[libraries]

${PLATFORM}.debug = "res://addons/meshopt_decoder/${LIBS[0]}"
${PLATFORM}.release = "res://addons/meshopt_decoder/${LIBS[1]}"
web.debug.wasm32.nothreads = "res://addons/meshopt_decoder/bin/libmade_up.web.wasm"
`);
  for (const l of LIBS) write(join(ext, l), "made up\n");
  write(join(r, "game/scripts/one.gd"), `extends RefCounted\nclass_name ${CLASSES[0].name}\n`);
  write(join(r, "game/scripts/sub/two.gd"), `@tool class_name ${CLASSES[1].name} extends Node\n# class_name NotAClass in a comment\n`);
  write(join(r, "game/scripts/plain.gd"), "extends Node\n");
  write(join(r, "game/textures/a/basecolor.png"), "made-up image\n");
  write(join(r, "game/textures/a/basecolor.png.import"), sidecar("res://textures/a/basecolor.png", "basecolor.png"));
  write(join(r, "game/textures/a/notes.json"), "{}\n");
  // The pinned assets as an install leaves them: Git ignores them; Godot reads the swatches, not the trees (.gdignore).
  const pinned = { "trees/.gdignore": "", "trees/pine/0.glb": "made-up tree\n", "textures/swatches/s.0/normal.png": "made-up map\n", "textures/swatches/s.0/normal.png.import": sidecar("res://textures/swatches/s.0/normal.png", "normal.png") };
  for (const [name, text] of Object.entries(pinned)) write(join(r, "game", name), text);
  write(join(r, "assets.lock.json"), JSON.stringify({ commit: "a".repeat(40), files: Object.fromEntries(Object.entries(pinned).map(([name, text]) => [name, createHash("sha256").update(text).digest("hex")])) }));
  write(join(r, ".gitignore"), "node_modules/\ngame/.godot/\nbin/\n/game/trees/\n/game/textures/swatches/\n");
  execFileSync("git", ["init", "-q"], { cwd: r });
  fakeImport(r, CLASSES);
  return r;
}

const check = (r, opts = {}) => checkSetup(r, { platform: PLATFORM, ...opts });
const pieces = (res) => res.problems.map((p) => p.piece);

test("a worktree set up completely passes, its proof naming what was checked", () => scratch((dir) => {
  const r = worktree(dir);
  const res = check(r);
  assert.deepEqual(res.problems, []);
  assert.deepEqual(res.proof, [
    "node_modules: 2 packages package-lock.json lists resolve at its versions (@made/up-b 0.0.7, made-up-a 1.2.3)",
    "tools/validate/node_modules: 1 package tools/validate/package-lock.json lists resolves at its version (made-up-validator 2.0.0)",
    `meshopt decoder: the 2 libraries meshopt_decoder.gdextension lists for ${PLATFORM} are built`,
    "assets: the 4 files assets.lock.json pins are in game/, each with its pinned content",
    "Godot import: game/.godot/global_script_class_cache.cfg lists the 2 classes the scripts declare, each at its script's path; the 2 assets of a kind the project imports (png) have their sidecars, their 4 imported files and the import of their current content",
  ]);
  assert.deepEqual(SETUP_PIECES, ["node_modules", "validate", "decoder", "assets", "import"]);
}));

test("the pinned assets not installed, changed, or one too many: refused by name, installed only where nothing would be lost", () => scratch((dir) => {
  const r = worktree(dir);
  const assets = () => check(r, { pieces: ["assets"] }).problems;
  write(join(r, "game/trees/pine/0.glb"), "an edit\n");
  assert.equal(assets()[0].what, "assets: game/trees/pine/0.glb is not the one assets.lock.json names");
  assert.equal(assets()[0].run, undefined);
  assert.match(assets()[0].fix, /keep any work of your own in game\/trees and game\/textures\/swatches, delete them/);
  write(join(r, "game/trees/pine/0.glb"), "made-up tree\n");
  assert.deepEqual(assets(), []);
  write(join(r, "game/trees/pine/1.glb"), "another\n");
  assert.equal(assets()[0].what, "assets: game/trees/pine/1.glb is not in assets.lock.json");
  for (const d of ["game/trees", "game/textures/swatches"]) rmSync(join(r, d), { recursive: true });
  assert.equal(assets()[0].what, "assets: game/trees/.gdignore is not installed");
  assert.equal(assets()[0].run, "node tools/world-assets.mjs install");
  unlinkSync(join(r, "assets.lock.json"));
  assert.equal(assets()[0].fix, "git restore assets.lock.json");
}));

test("an installed swatch Git ignores is held to its import as a tracked asset is", () => scratch((dir) => {
  const r = worktree(dir);
  unlinkSync(join(r, "game/textures/swatches/s.0/normal.png.import"));
  assert.equal(check(r, { pieces: ["import"] }).problems[0].what, "Godot import: 1 asset of a kind the project imports has no .import sidecar (it was never imported): game/textures/swatches/s.0/normal.png");
}));

test("node_modules missing: every package named, the fix npm ci at the root under the lock", () => scratch((dir) => {
  const r = worktree(dir);
  rmSync(join(r, "node_modules"), { recursive: true });
  const res = check(r);
  assert.deepEqual(pieces(res), ["node_modules"]);
  assert.match(res.problems[0].what, /^node_modules: 2 of 2 packages package-lock\.json lists do not resolve: @made\/up-b \(.*\), made-up-a \(.*\)$/);
  assert.equal(res.problems[0].fix, "node tools/machine-lock.mjs run --name=<who> -- npm ci");
}));

test("a package whose folder is there but whose entry is not resolves to nothing: refused (resolved, not listed)", () => scratch((dir) => {
  const r = worktree(dir);
  unlinkSync(join(r, "node_modules/made-up-a/index.js"));
  unlinkSync(join(r, "node_modules/@made/up-b/lib/main.js"));
  const res = check(r);
  assert.deepEqual(pieces(res), ["node_modules"]);
  assert.match(res.problems[0].what, /@made\/up-b \(.*\)/);
  assert.match(res.problems[0].what, /made-up-a \(resolves to .*index\.js, which is not there\)/);
}));

test("a package at another version than the lock's: refused, naming both", () => scratch((dir) => {
  const r = worktree(dir);
  pkg(join(r, "node_modules"), "made-up-a", "1.2.2");
  const res = check(r);
  assert.deepEqual(pieces(res), ["node_modules"]);
  assert.match(res.problems[0].what, /made-up-a \(1\.2\.2 installed, the lock has 1\.2\.3\)/);
}));

test("tools/validate's packages missing: named, the fix its npm ci without scripts and sharp rebuilt (docs/VERSIONS.md)", () => scratch((dir) => {
  const r = worktree(dir);
  rmSync(join(r, "tools/validate/node_modules"), { recursive: true });
  const res = check(r);
  assert.deepEqual(pieces(res), ["validate"]);
  assert.match(res.problems[0].what, /^tools\/validate\/node_modules: 1 of 1 package tools\/validate\/package-lock\.json lists does not resolve: made-up-validator/);
  assert.equal(res.problems[0].fix, `node tools/machine-lock.mjs run --name=<who> -- sh -c "cd tools/validate && npm ci --ignore-scripts && npm rebuild sharp"`);
}));

test("a lock missing, not JSON, or listing no package is refused, never a pass", () => scratch((dir) => {
  const r = worktree(dir);
  unlinkSync(join(r, "package-lock.json"));
  assert.match(check(r).problems[0].what, /^node_modules: no package-lock\.json/);
  write(join(r, "package-lock.json"), "{ not json");
  assert.match(check(r).problems[0].what, /^node_modules: package-lock\.json is no JSON/);
  write(join(r, "package-lock.json"), lock({}));
  assert.match(check(r).problems[0].what, /^node_modules: package-lock\.json's root lists no package: nothing to check/);
}));

test("a decoder library for this platform not built: named, the fix the addon's build.sh for it; another platform's library is not needed", () => scratch((dir) => {
  const r = worktree(dir);
  unlinkSync(join(r, "game/addons/meshopt_decoder", LIBS[1]));
  const res = check(r);
  assert.deepEqual(pieces(res), ["decoder"]);
  assert.equal(res.problems[0].what, `meshopt decoder: 1 of the 2 libraries meshopt_decoder.gdextension lists for ${PLATFORM} is not built: game/addons/meshopt_decoder/${LIBS[1]}`);
  assert.equal(res.problems[0].fix, `node tools/machine-lock.mjs run --name=<who> -- env MESHOPT_BUILD_DIR="$WK_SCRATCH/meshopt-build" game/addons/meshopt_decoder/build.sh ${PLATFORM}`);
}));

test("a platform the decoder lists no library for is refused by name", () => scratch((dir) => {
  const r = worktree(dir);
  const res = check(r, { platform: "win32" });
  assert.deepEqual(pieces(res), ["decoder"]);
  assert.match(res.problems[0].what, /^meshopt decoder: meshopt_decoder\.gdextension lists no library for windows/);
}));

test("no Godot import: named, the fix one import with the decoder's extension seeded first", () => scratch((dir) => {
  const r = worktree(dir);
  rmSync(join(r, "game/.godot"), { recursive: true });
  const res = check(r);
  assert.deepEqual(pieces(res), ["import"]);
  assert.equal(res.problems[0].what, "Godot import: no game/.godot/global_script_class_cache.cfg: the project was never imported");
  assert.match(res.problems[0].fix, /--headless --path game --import$/);
}));

test("the class scan: each class_name with its script's res:// path, one after an annotation on the same line too; a comment is none", () => scratch((dir) => {
  const r = worktree(dir);
  assert.deepEqual(declaredClasses(r), { classes: CLASSES, gone: [] });
}));

test("an import older than the scripts (a class added since) or an empty class cache: refused, naming the classes missing, the fix the same import", () => scratch((dir) => {
  const r = worktree(dir);
  write(join(r, "game/scripts/new.gd"), "class_name MadeUpNew\n");
  const res = check(r);
  assert.deepEqual(pieces(res), ["import"]);
  assert.equal(res.problems[0].what, "Godot import: game/.godot/global_script_class_cache.cfg misses 1 of the 3 classes the scripts declare (MadeUpNew at res://scripts/new.gd): the import is older than the scripts");
  assert.match(res.problems[0].fix, /--headless --path game --import$/);
  fakeImport(r, []);
  assert.match(check(r).problems[0].what, /misses 3 of the 3 classes the scripts declare \(MadeUpNew at res:\/\/scripts\/new\.gd, MadeUpOne at res:\/\/scripts\/one\.gd, MadeUpTwo at res:\/\/scripts\/sub\/two\.gd\)/);
  // A script Git ignores is no script of the game's.
  fakeImport(r, [...CLASSES, { name: "MadeUpNew", path: "res://scripts/new.gd" }]);
  write(join(r, "game/.godot/ignored.gd"), "class_name MadeUpIgnored\n");
  assert.deepEqual(check(r).problems, []);
}));

test("an imported asset with no sidecar, an imported file missing, or a source changed since its import: refused, naming each file, the fix the same import", () => scratch((dir) => {
  const r = worktree(dir);
  // A png (a kind the project imports) added with no sidecar; a json (a kind it does not) needs none.
  write(join(r, "game/textures/b/basecolor.png"), "another image\n");
  let res = check(r);
  assert.deepEqual(pieces(res), ["import"]);
  assert.equal(res.problems[0].what, "Godot import: 1 asset of a kind the project imports has no .import sidecar (it was never imported): game/textures/b/basecolor.png");
  assert.match(res.problems[0].fix, /--headless --path game --import$/);
  unlinkSync(join(r, "game/textures/b/basecolor.png"));
  // The imported files gone (an import from before the asset landed).
  rmSync(join(r, "game/.godot/imported"), { recursive: true });
  res = check(r);
  assert.equal(res.problems[0].what, `Godot import: 2 assets' imported files are not under game/.godot/imported (imported before they landed): game/textures/a/basecolor.png (basecolor.png-${HASH}.s3tc.ctex, basecolor.png-${HASH}.etc2.ctex), game/textures/swatches/s.0/normal.png (normal.png-${HASH}.s3tc.ctex, normal.png-${HASH}.etc2.ctex)`);
  fakeImport(r, CLASSES);
  assert.deepEqual(check(r).problems, []);
  // The source changed since its import: Godot's own record of the content it imported differs.
  write(join(r, "game/textures/a/basecolor.png"), "the image changed\n");
  res = check(r);
  assert.equal(res.problems[0].what, "Godot import: 1 asset changed since its import (its md5 is not the one Godot recorded): game/textures/a/basecolor.png");
}));

test("a sidecar with no dest_files: fine for the keep and skip importers (nothing imported), refused for any other", () => scratch((dir) => {
  const r = worktree(dir);
  write(join(r, "game/data/blob.dat"), "made up\n");
  for (const importer of ["keep", "skip"]) {
    write(join(r, "game/data/blob.dat.import"), `[remap]\n\nimporter="${importer}"\n`);
    assert.deepEqual(check(r).problems, [], importer);
  }
  write(join(r, "game/data/blob.dat.import"), `[remap]\n\nimporter="texture"\n\n[deps]\n\nsource_file="res://data/blob.dat"\n`);
  assert.equal(check(r).problems[0].what, "Godot import: 1 asset's imported files are not under game/.godot/imported (imported before it landed): game/data/blob.dat (its sidecar, importer texture, lists no dest_files)");
}));

test("a refusal names the first 5 files and counts the rest", () => scratch((dir) => {
  const r = worktree(dir);
  for (let i = 0; i < 7; i++) write(join(r, `game/textures/c/${i}.png`), "made up\n");
  const what = check(r).problems[0].what;
  assert.equal(what, "Godot import: 7 assets of a kind the project imports have no .import sidecar (it was never imported): game/textures/c/0.png, game/textures/c/1.png, game/textures/c/2.png, game/textures/c/3.png, game/textures/c/4.png and 2 more");
  for (let i = 0; i < 2; i++) unlinkSync(join(r, `game/textures/c/${i}.png`));
  assert.match(check(r).problems[0].what, /: game\/textures\/c\/2\.png, game\/textures\/c\/3\.png, game\/textures\/c\/4\.png, game\/textures\/c\/5\.png, game\/textures\/c\/6\.png$/);
}));

test("a script moved since the import, its class_name the same: refused, naming the class at its new path", () => scratch((dir) => {
  const r = worktree(dir);
  write(join(r, "game/scripts/moved/one.gd"), `extends RefCounted\nclass_name ${CLASSES[0].name}\n`);
  unlinkSync(join(r, "game/scripts/one.gd"));
  const res = check(r);
  assert.deepEqual(pieces(res), ["import"]);
  assert.equal(res.problems[0].what, "Godot import: game/.godot/global_script_class_cache.cfg misses 1 of the 2 classes the scripts declare (MadeUpOne at res://scripts/moved/one.gd): the import is older than the scripts");
}));

test("a tracked script deleted from the worktree: refused naming it, never a crash", () => scratch((dir) => {
  const r = worktree(dir);
  execFileSync("git", ["add", "game/scripts/one.gd"], { cwd: r });
  unlinkSync(join(r, "game/scripts/one.gd"));
  const res = check(r);
  assert.deepEqual(pieces(res), ["import"]);
  assert.equal(res.problems[0].what, "Godot import: 1 script Git tracks is not in the worktree: game/scripts/one.gd");
  assert.equal(res.problems[0].fix, "git restore game/scripts/one.gd (or git rm it)");
}));

test("no script declaring a class: nothing to check the import against, refused", () => scratch((dir) => {
  const r = worktree(dir);
  for (const f of ["one.gd", "sub/two.gd"]) unlinkSync(join(r, "game/scripts", f));
  assert.match(check(r).problems[0].what, /^Godot import: no script under game\/ declares a class_name: nothing to check the import against$/);
}));

test("everything missing: all five named in the order to fix them; only the pieces asked for are checked", () => scratch((dir) => {
  const r = join(dir, "bare");
  mkdirSync(r);
  assert.deepEqual(pieces(check(r)), ["node_modules", "validate", "decoder", "assets", "import"]);
  assert.deepEqual(pieces(check(r, { pieces: ["decoder", "import"] })), ["decoder", "import"]);
  assert.throws(() => check(r, { pieces: ["nodes"] }), /unknown setup piece nodes/);
  const text = setupRefusal(check(r).problems);
  assert.match(text, /^REFUSED: this worktree is not set up \(docs\/PRACTICES\.md, Setup\); 5 pieces missing, each with its fix, run in this order at the worktree's root with paths\.local\.sh sourced:\n/);
  assert.equal(text.split("\n").filter((l) => l.startsWith("  fix: ")).length, 5);
}));

test("the command checks its own checkout: a copy not imported is refused (exit 2) naming the import and its fix; imported, its import passes", () => scratch((dir) => {
  const wt = setUpCopy(join(dir, "wt"), { imported: false });
  const tool = join(wt, "tools/lib/worktree-setup.mjs");
  const r = spawnSync(process.execPath, [tool], { cwd: dir, encoding: "utf8" });
  assert.equal(r.status, 2, r.stdout + r.stderr);
  assert.match(r.stderr, /^REFUSED: this worktree is not set up/);
  assert.match(r.stderr, /Godot import: no game\/\.godot\/global_script_class_cache\.cfg: the project was never imported\n  fix: .*--import$/m);
  setUpCopy(join(dir, "wt2"));
  const ok = spawnSync(process.execPath, [join(dir, "wt2/tools/lib/worktree-setup.mjs")], { cwd: dir, encoding: "utf8" });
  assert.doesNotMatch(ok.stderr, /Godot import/, ok.stderr);
  assert.match(ok.stdout + ok.stderr, /meshopt decoder|SET UP/);
}));
