import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { existsSync, mkdirSync, readFileSync, readdirSync, symlinkSync, writeFileSync, rmSync } from "node:fs";
import { temporaryDir } from "./helpers.mjs";
import { digest, inventory, verify } from "../pipeline/lib/file-inventory.mjs";
import { readTreeModels } from "../pipeline/lib/tree-models.mjs";
import { installAssets, installProblem, pinOf, stageAssets, worldAssets } from "../tools/world-assets.mjs";

function put(root, name, bytes) {
  const file = join(root, name);
  mkdirSync(join(file, ".."), { recursive: true });
  writeFileSync(file, bytes);
  return file;
}

test("an original manifest catches same-size replacement, removal and extra files", () => {
  const root = temporaryDir();
  const path = put(root, "nodes/one.laz", "31");
  const original = inventory(root);
  writeFileSync(path, "37");
  assert.throws(() => verify(root, original), /one.laz/);
  rmSync(path);
  assert.throws(() => verify(root, original), /one.laz/);
  put(root, "nodes/one.laz", "31");
  put(root, "extra", "x");
  assert.throws(() => verify(root, original), /extra/);
});

// An asset repository of its own at one commit holding `files`; its pin.
function assetRepo(repo, files) {
  const git = (...args) => execFileSync("git", ["-C", repo, "-c", "user.name=Fixture", "-c", "user.email=test@example.invalid", ...args], { encoding: "utf8" }).trim();
  for (const [name, bytes] of Object.entries(files)) put(repo, name, bytes);
  git("init", "-q");
  git("add", ".");
  git("commit", "-qm", "assets", "--allow-empty");
  return pinOf(repo);
}
test("a link in the asset repository is refused", () => {
  const repo = join(temporaryDir(), "assets");
  mkdirSync(join(repo, "trees"), { recursive: true });
  symlinkSync("/etc/hosts", join(repo, "trees/hosts"));
  assert.throws(() => assetRepo(repo, {}), /Expected a regular file: trees\/hosts/);
});
const TREE = "trees/pine/0.glb", MAP = "textures/swatches/s.0/normal.png";

test("a pin names every file under trees/ and textures/, and nothing else of the repository", () => {
  const repo = join(temporaryDir(), "assets");
  const pin = assetRepo(repo, { [TREE]: "tree", [MAP]: "map", [MAP + ".import"]: "settings", "trees/.gdignore": "", "README.md": "read" });
  assert.deepEqual(pin.files, { [MAP]: digest("map"), [MAP + ".import"]: digest("settings"), "trees/.gdignore": digest(""), [TREE]: digest("tree") });
  put(repo, TREE, "edit");
  assert.throws(() => pinOf(repo), /Commit the assets first/);
});

test("stage only the pinned commit's bytes and never overwrite another revision", () => {
  const root = temporaryDir(), repo = join(root, "assets"), game = join(root, "game");
  const pin = assetRepo(repo, { [TREE]: "tree", [MAP]: "map" });
  const wrong = (files) => ({ ...pin, files: { ...pin.files, ...files } });
  for (const file of ["textures/player/coat.png", "textures/Player/coat.png", "textures/coat.png", "../x", "trees/.git/config"])
    assert.throws(() => stageAssets(repo, game, wrong({ [file]: digest("tree") })), /Invalid asset pin/, file);
  assert.throws(() => stageAssets(repo, game, wrong({ "trees/pine/9.glb": digest("tree") })), /not in [0-9a-f]{40}: trees\/pine\/9\.glb/);
  assert.throws(() => stageAssets(repo, game, { ...pin, commit: "a".repeat(40) }), /does not hold asset commit a{40}: git -C .* fetch origin/);
  assert.throws(() => stageAssets(repo, game, wrong({ [TREE]: digest("fake") })), /Changed file: .*trees\/pine\/0\.glb/);
  assert.ok(!existsSync(game), "a refused stage leaves no game");
  // A pin written before the metadata was pinned leaves files out: refused by name.
  assert.throws(() => stageAssets(repo, game, { ...pin, files: { [TREE]: pin.files[TREE] } }), /leaves out textures\/swatches\/s\.0\/normal\.png/);
  // Later commits and edits in the checkout play no part: the pin's own commit is read.
  assetRepo(repo, { [TREE]: "a newer tree" });
  put(repo, TREE, "edit");
  stageAssets(repo, game, pin);
  assert.equal(readFileSync(join(game, TREE), "utf8"), "tree");
  put(game, "trees/old.glb", "stale");
  assert.throws(() => stageAssets(repo, game, pin), /Unpinned asset: trees\/old\.glb/);
  rmSync(join(game, "trees/old.glb"));
  put(game, TREE, "edit");
  assert.throws(() => stageAssets(repo, game, pin), /Refusing to overwrite different asset/);
  assert.equal(readFileSync(join(game, TREE), "utf8"), "edit");
  rmSync(join(game, TREE));
  assert.throws(() => stageAssets(repo, game, pin), /Incomplete staged game/);
});

test("install puts the checkout's own pin in its game, again without a change, and never over other content", () => {
  const root = temporaryDir(), repo = join(root, "assets"), checkout = join(root, "checkout");
  const pin = assetRepo(repo, { [TREE]: "tree", [MAP]: "map" });
  put(checkout, "game/textures/player/coat.png", "bundled");
  put(checkout, "assets.lock.json", JSON.stringify(pin));
  assert.throws(() => installAssets(checkout, undefined), /Set WK_ASSETS/);
  assert.match(installProblem(checkout), /is not installed/);
  installAssets(checkout, repo);
  assert.equal(installProblem(checkout), "");
  assert.equal(readFileSync(join(checkout, "game", MAP), "utf8"), "map");
  assert.equal(readFileSync(join(checkout, "game/textures/player/coat.png"), "utf8"), "bundled");
  assert.deepEqual(readdirSync(join(checkout, "game")).sort(), ["textures", "trees"]);
  installAssets(checkout, repo);
  put(checkout, "game/" + TREE, "my own work");
  assert.throws(() => installAssets(checkout, repo), /0\.glb is not the one assets\.lock\.json names: keep any work/);
  assert.equal(readFileSync(join(checkout, "game", TREE), "utf8"), "my own work");
});

test("tile contract title, property table and native player match the writer", async () => {
  const { FORMAT_VERSION } = await import("../pipeline/lib/tiles3d-write.mjs");
  const text = path => readFileSync(new URL("../" + path, import.meta.url), "utf8");
  const doc = text("docs/TILES3D_FORMAT.md");
  assert.equal(Number(doc.match(/^# .*version (\d+)/u)[1]), FORMAT_VERSION);
  assert.equal(Number(doc.match(/\x60format_version\x60 \| UINT16 \| (\d+)/u)[1]), FORMAT_VERSION);
  assert.equal(Number(text("game/scripts/tiles3d/tree_source.gd").match(/const FORMAT_VERSION := (\d+)/u)[1]), FORMAT_VERSION);
});

test("a world's pin stages independent game projects, whatever the template has installed", () => {
  const root = temporaryDir(), repo = join(root, "repo"), template = join(root, "template");
  put(template, "trees/fir/0.glb", "the template's own");
  put(template, "trees/models.json", "the template's own");
  put(template, "textures/swatches/gone.0/normal.png", "the template's own");
  put(template, "textures/player/coat.png", "bundled");
  put(template, "project.godot", "game");
  const name = "trees/fir/0.glb";
  for (const revision of ["A", "B"]) {
    const pin = assetRepo(repo, { [name]: revision, "trees/models.json": JSON.stringify({
      format: "world-harness/tree-models", version: 1, variants: { fir: [{
        file: "fir/0.glb", bytes: 1, sha256: digest(revision), seed: 1, dbh_cm: 1, height_m: revision === "A" ? 2 : 4,
        crown_radius_m: 1, trunk_radius_m: 1, bark_triangles: 1, cards: 1,
      }] },
    }) });
    put(root, "assets.lock.json", JSON.stringify(pin));
    const target = join(root, revision);
    worldAssets(root, repo, target, template);
    assert.equal(readFileSync(join(target, "textures/player/coat.png"), "utf8"), "bundled");
    assert.ok(!existsSync(join(target, "textures/swatches")), "the template's installed swatches stay out");
    const models = readTreeModels(["fir"], { dir: join(target, "trees"), checkHashes: true });
    assert.equal(models.byVariant.get("fir")[0].height_m, revision === "A" ? 2 : 4);
    put(target, ".godot/editor/state", "generated");
    worldAssets(root, repo, target, template);
    assert.equal(readFileSync(join(target, name), "utf8"), revision);
    assert.equal(readFileSync(join(root, "A", name), "utf8"), "A");
  }
});
