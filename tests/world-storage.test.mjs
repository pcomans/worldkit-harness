import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { mkdirSync, readFileSync, writeFileSync, rmSync } from "node:fs";
import { temporaryDir } from "./helpers.mjs";
import { digest, inventory, verify } from "../pipeline/lib/file-inventory.mjs";
import { stageAssets } from "../tools/world-assets.mjs";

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

test("stage only bytes at the world's Git LFS revision and never overwrite another revision", () => {
  const root = temporaryDir();
  const repo = join(root, "assets");
  const game = join(root, "game");
  const name = "trees/pine/0.glb";
  const sha = digest("tree");
  const pointer = "version https://git-lfs.github.com/spec/v1\noid sha256:" + sha + "\nsize 4\n";
  const source = put(repo, name, pointer);
  const git = (...args) => execFileSync("git", ["-C", repo, ...args], {encoding:"utf8"}).trim();
  git("init", "-q");
  git("add", ".");
  git("-c", "user.name=Fixture", "-c", "user.email=test@example.invalid", "commit", "-qm", "assets");
  const pin = { commit: git("rev-parse", "HEAD"), files: { [name]: sha } };
  for (const file of ["textures/player/coat.png", "textures/Player/coat.png"])
    assert.throws(() => stageAssets(repo, game, {...pin, files:{[file]:sha}}), /Invalid asset pin/);
  assert.throws(() => stageAssets(repo, game, pin), /pointer/);
  writeFileSync(source, "fake");
  assert.throws(() => stageAssets(repo, game, pin), /0.glb/);
  writeFileSync(source, "tree");
  stageAssets(repo, game, pin);
  assert.equal(readFileSync(join(game, name), "utf8"), "tree");
  assert.throws(() => stageAssets(repo, game, {...pin, commit:"a".repeat(40)}), /commit/);
  assert.throws(() => stageAssets(repo, game, {...pin, files:{[name]:digest("fake")}}), /0.glb/);
  put(game, name, "edit");
  assert.throws(() => stageAssets(repo, game, pin), /0.glb/);
  assert.equal(readFileSync(join(game, name), "utf8"), "edit");
});

test("tile contract title, property table and native player match the writer", async () => {
  const { FORMAT_VERSION } = await import("../pipeline/lib/tiles3d-write.mjs");
  const text = path => readFileSync(new URL("../" + path, import.meta.url), "utf8");
  const doc = text("docs/TILES3D_FORMAT.md");
  assert.equal(Number(doc.match(/^# .*version (\d+)/u)[1]), FORMAT_VERSION);
  assert.equal(Number(doc.match(/\x60format_version\x60 \| UINT16 \| (\d+)/u)[1]), FORMAT_VERSION);
  assert.equal(Number(text("game/scripts/tiles3d/tree_source.gd").match(/const FORMAT_VERSION := (\d+)/u)[1]), FORMAT_VERSION);
});

test("staging refuses an omitted binary and leaves no partial game after failure", () => {
  const root = temporaryDir();
  const repo = join(root, "assets");
  const game = join(root, "game");
  const files = {};
  for (const name of ["trees/pine/0.glb", "textures/pine.png"]) {
    files[name] = digest("tree");
    put(repo, name, "version https://git-lfs.github.com/spec/v1\noid sha256:" + digest("tree") + "\nsize 4\n");
  }
  const git = (...args) => execFileSync("git", ["-C", repo, ...args], {encoding:"utf8"}).trim();
  git("init", "-q");
  git("add", ".");
  git("-c", "user.name=Fixture", "-c", "user.email=test@example.invalid", "commit", "-qm", "pin");
  const commit = git("rev-parse", "HEAD");
  put(repo, "trees/pine/0.glb", "tree");
  assert.throws(() => stageAssets(repo, game, { commit, files }), /pointer/);
  assert.throws(() => readFileSync(join(game, "trees/pine/0.glb")), /ENOENT/);
  put(game, "textures/old.png", "stale");
  put(repo, "textures/pine.png", "tree");
  assert.throws(() => stageAssets(repo, game, { commit, files }), /old.png/);
});

test("world pin stages independent game projects and a failed revision leaves A intact", async () => {
  const { worldAssets } = await import("../tools/world-assets.mjs");
  const root = temporaryDir(), repo = join(root,"repo"), template = join(root,"template");
  const name = "trees/fir/0.glb";
  put(template, name, "old");
  put(template, "textures/player/coat.png", "bundled");
  put(template, "project.godot", "game");
  const git = (...args) => execFileSync("git", ["-C", repo, ...args], { encoding:"utf8" }).trim();
  for (const revision of ["A","B"]) {
    const sha = digest(revision);
    put(repo, name, "version https://git-lfs.github.com/spec/v1\noid sha256:" + sha + "\nsize 1\n");
    if (revision === "A") git("init","-q");
    put(repo,"trees/models.json",JSON.stringify({
      format:"world-harness/tree-models", version:1, variants:{fir:[{
        file:"fir/0.glb",bytes:1,sha256:sha,seed:1,dbh_cm:1,height_m:revision==="A"?2:4,
        crown_radius_m:1,trunk_radius_m:1,bark_triangles:1,cards:1,
      }]},
    }));
    git("add",".");
    git("-c","user.name=Fixture","-c","user.email=test@example.invalid","commit","-qm",revision);
    const pin = { commit:git("rev-parse","HEAD"), files:{ [name]:sha } };
    put(root, "assets.lock.json", JSON.stringify(pin));
    const target = join(root, revision);
    assert.throws(() => worldAssets(root, repo, target, template), /pointer/);
    put(repo, name, revision);
    worldAssets(root, repo, target, template);
    assert.equal(readFileSync(join(target,"textures/player/coat.png"),"utf8"),"bundled");
    const {readTreeModels} = await import("../pipeline/lib/tree-models.mjs");
    const models = readTreeModels(["fir"], {dir:join(target,"trees"),checkHashes:true});
    assert.equal(models.byVariant.get("fir")[0].height_m, revision==="A"?2:4);
    put(target, ".godot/editor/state", "generated");
    worldAssets(root, repo, target, template);
    assert.equal(readFileSync(join(target, name),"utf8"),revision);
    assert.equal(readFileSync(join(root, "A", name),"utf8"),"A");
  }
});
