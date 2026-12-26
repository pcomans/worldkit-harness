import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, symlinkSync, writeFileSync, rmSync, statSync } from "node:fs";
import { temporaryDir } from "./helpers.mjs";
import { digest, inventory, verify } from "../pipeline/lib/file-inventory.mjs";
import { readTreeModels } from "../pipeline/lib/tree-models.mjs";
import { installAssets, installProblem, pinOf, prepareAssets, stageAssets, worldAssets } from "../tools/world-assets.mjs";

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
const TREE = "trees/pine/0.glb", MAP = "textures/swatches/s.0/normal.png", KIT = "streets/waves.webp";

test("a standalone build needs this checkout's trees and swatches, independently of the player's streets", () => {
  const checkout = temporaryDir(), out = join(checkout, "out");
  put(checkout, "assets.lock.json", JSON.stringify({ files: { [KIT]: digest("waves"), [TREE]: digest("tree"), [MAP]: digest("map") } }));
  put(checkout, "assets/" + TREE, "tree");
  assert.throws(() => prepareAssets(out, checkout), /swatches.*normal\.png.*node tools\/world-assets\.mjs install/);
  put(checkout, "assets/" + MAP, "map");
  assert.equal(prepareAssets(out, checkout), undefined);
  assert.match(installProblem(checkout), /streets/);
});

test("a new asset pin keeps conflicting content available for review and installs after it is moved aside", () => {
  const root = temporaryDir(), repo = join(root, "repo"), checkout = join(root, "checkout");
  put(checkout, "assets.lock.json", JSON.stringify(assetRepo(repo, { [MAP]: "old" })));
  installAssets(checkout, repo);
  put(checkout, "assets.lock.json", JSON.stringify(assetRepo(repo, { [MAP]: "new" })));
  assert.throws(() => installAssets(checkout, repo), /normal\.png.*move.*WORLD_STORAGE/);
  assert.equal(readFileSync(join(checkout, "assets", MAP), "utf8"), "old");
  renameSync(join(checkout, "assets/textures/swatches"), join(root, "previous"));
  installAssets(checkout, repo);
  assert.equal(readFileSync(join(checkout, "assets", MAP), "utf8"), "new");
});

test("a pin names every file under trees/, textures/ and streets/, and nothing else of the repository", () => {
  const repo = join(temporaryDir(), "assets");
  const pin = assetRepo(repo, { [TREE]: "tree", [MAP]: "map", "trees/README.md": "", [KIT]: "waves", "README.md": "read" });
  assert.deepEqual(pin.files, { [KIT]: digest("waves"), [MAP]: digest("map"), "trees/README.md": digest(""), [TREE]: digest("tree") });
  put(repo, TREE, "edit");
  assert.throws(() => pinOf(repo), /Commit the assets first/);
});

test("stage only the pinned commit's bytes and never overwrite another revision", () => {
  const root = temporaryDir(), repo = join(root, "assets"), world = join(root, "world");
  const pin = assetRepo(repo, { [TREE]: "tree", [MAP]: "map" });
  const wrong = (files) => ({ ...pin, files: { ...pin.files, ...files } });
  for (const file of ["textures/player/coat.png", "textures/Player/coat.png", "textures/coat.png", "../x", "trees/.git/config"])
    assert.throws(() => stageAssets(repo, world, wrong({ [file]: digest("tree") })), /Invalid asset pin/, file);
  assert.throws(() => stageAssets(repo, world, wrong({ "trees/pine/9.glb": digest("tree") })), /not in [0-9a-f]{40}: trees\/pine\/9\.glb/);
  assert.throws(() => stageAssets(repo, world, { ...pin, commit: "a".repeat(40) }), /does not hold asset commit a{40}: git -C .* fetch origin/);
  assert.throws(() => stageAssets(repo, world, wrong({ [TREE]: digest("fake") })), /Changed file: .*trees\/pine\/0\.glb/);
  assert.ok(!existsSync(world), "a refused stage leaves nothing");
  // A pin written before the metadata was pinned leaves files out: refused by name.
  assert.throws(() => stageAssets(repo, world, { ...pin, files: { [TREE]: pin.files[TREE] } }), /leaves out textures\/swatches\/s\.0\/normal\.png/);
  // Later commits and edits in the checkout play no part: the pin's own commit is read.
  assetRepo(repo, { [TREE]: "a newer tree" });
  put(repo, TREE, "edit");
  stageAssets(repo, world, pin);
  assert.equal(readFileSync(join(world, TREE), "utf8"), "tree");
  put(world, "trees/old.glb", "stale");
  assert.throws(() => stageAssets(repo, world, pin), /Unpinned asset: trees\/old\.glb/);
  rmSync(join(world, "trees/old.glb"));
  put(world, TREE, "edit");
  assert.throws(() => stageAssets(repo, world, pin), /Refusing to overwrite different asset/);
  assert.equal(readFileSync(join(world, TREE), "utf8"), "edit");
  rmSync(join(world, TREE));
  assert.throws(() => stageAssets(repo, world, pin), /Incomplete staged assets/);
});

test("install puts the checkout's own pin in its assets, again without a change, and never over other content", () => {
  const root = temporaryDir(), repo = join(root, "assets"), checkout = join(root, "checkout");
  const pin = assetRepo(repo, { [TREE]: "tree", [MAP]: "map" });
  put(checkout, "assets/materials.json", "bundled");
  put(checkout, "assets.lock.json", JSON.stringify(pin));
  assert.throws(() => installAssets(checkout, undefined), /Set WK_ASSETS/);
  assert.match(installProblem(checkout), /is not installed/);
  installAssets(checkout, repo);
  assert.equal(installProblem(checkout), "");
  assert.equal(readFileSync(join(checkout, "assets", MAP), "utf8"), "map");
  assert.equal(readFileSync(join(checkout, "assets/materials.json"), "utf8"), "bundled");
  assert.deepEqual(readdirSync(join(checkout, "assets")).sort(), ["materials.json", "textures", "trees"]);
  installAssets(checkout, repo);
  put(checkout, "assets/" + TREE, "my own work");
  assert.throws(() => installAssets(checkout, repo), /0\.glb is not the one assets\.lock\.json names: keep any work/);
  assert.equal(readFileSync(join(checkout, "assets", TREE), "utf8"), "my own work");
});

test("a world ships the streets drawn from its map, and the player what all streets share", () => {
  const root = temporaryDir(), repo = join(root, "assets"), checkout = join(root, "checkout"), world = join(root, "world");
  const place = ["18_5_6.dir.png", "18_5_6.webp", "index.json", "objects.json", "rocks.json"], shared = ["ground_0_color.webp", "models/car-test.glb", "waves.webp"];
  const hero = "models/cars/car-example-hero.glb";
  const pin = assetRepo(repo, { [hero]: "chassis", [TREE]: "tree", ...Object.fromEntries([...place, ...shared].map(name => ["streets/" + name, name])) });
  stageAssets(repo, world, pin);
  stageAssets(repo, world, pin);
  assert.equal(readFileSync(join(world, hero), "utf8"), "chassis");
  assert.deepEqual(Object.keys(inventory(join(world, "streets"))).sort(), place);
  put(world, "streets/18_9_9.webp", "stale");
  assert.throws(() => stageAssets(repo, world, pin), /Unpinned asset: streets\/18_9_9\.webp/);
  put(checkout, "assets.lock.json", JSON.stringify(pin));
  installAssets(checkout, repo);
  assert.equal(installProblem(checkout), "");
  assert.equal(readFileSync(join(checkout, "assets", hero), "utf8"), "chassis");
  assert.deepEqual(Object.keys(inventory(join(checkout, "player/streets"))).sort(), shared);
  assert.deepEqual(readdirSync(join(checkout, "assets")).sort(), ["models","trees"]);
  // Left over from when the player carried them: they would be packed into the app.
  put(checkout, "player/streets/18_5_6.webp", "18_5_6.webp");
  assert.match(installProblem(checkout), /player\/streets\/18_5_6\.webp is not installed from assets\.lock\.json/);
});

test("install adds what a newer pin asks for and leaves the rest where it is", () => {
  const root = temporaryDir(), repo = join(root, "assets"), checkout = join(root, "checkout");
  put(checkout, "assets.lock.json", JSON.stringify(assetRepo(repo, { [TREE]: "tree" })));
  installAssets(checkout, repo);
  const before = statSync(join(checkout, "assets", TREE)).ino;
  put(checkout, "assets.lock.json", JSON.stringify(assetRepo(repo, { "trees/pine/1.glb": "another", [KIT]: "waves" })));
  assert.match(installProblem(checkout), /is not installed/);
  installAssets(checkout, repo);
  assert.equal(installProblem(checkout), "");
  assert.equal(statSync(join(checkout, "assets", TREE)).ino, before);
});

test("tile contract title and property table match the writer", async () => {
  const { FORMAT_VERSION } = await import("../pipeline/lib/tiles3d-write.mjs");
  const text = path => readFileSync(new URL("../" + path, import.meta.url), "utf8");
  const doc = text("docs/TILES3D_FORMAT.md");
  assert.equal(Number(doc.match(/^# .*version (\d+)/u)[1]), FORMAT_VERSION);
  assert.equal(Number(doc.match(/\x60format_version\x60 \| UINT16 \| (\d+)/u)[1]), FORMAT_VERSION);
});

test("each world's pin is staged into a folder of its own, with the materials it is drawn in", () => {
  const root = temporaryDir(), repo = join(root, "repo"), name = "trees/fir/0.glb";
  for (const revision of ["A", "B"]) {
    const pin = assetRepo(repo, { [name]: revision, "trees/models.json": JSON.stringify({
      format: "world-harness/tree-models", version: 1, variants: { fir: [{
        file: "fir/0.glb", bytes: 1, sha256: digest(revision), seed: 1, dbh_cm: 1, height_m: revision === "A" ? 2 : 4,
        crown_radius_m: 1, trunk_radius_m: 1, bark_triangles: 1, cards: 1,
      }] },
    }) });
    put(root, "assets.lock.json", JSON.stringify(pin));
    const target = join(root, revision);
    worldAssets(root, repo, target);
    worldAssets(root, repo, target);
    assert.ok(JSON.parse(readFileSync(join(target, "materials.json"))).materials.building);
    const models = readTreeModels(["fir"], { dir: join(target, "trees"), checkHashes: true });
    assert.equal(models.byVariant.get("fir")[0].height_m, revision === "A" ? 2 : 4);
    assert.equal(readFileSync(join(target, name), "utf8"), revision);
    assert.equal(readFileSync(join(root, "A", name), "utf8"), "A");
  }
  put(root, "B/materials.json", "{}");
  assert.throws(() => worldAssets(root, repo, join(root, "B")), /Refusing to overwrite different materials/);
});
