// New tree kinds in a finished world (pipeline/update-trees.mjs): a made-up
// street built with the trees of before and brought up to date is, file for
// file, the street built with the trees of now.

import assert from "node:assert/strict";
import { execFile, execFileSync } from "node:child_process";
import { cpSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { treeFiles } from "../pipeline/lib/derive-trees.mjs";
import { digest, fileDigest, inventory } from "../pipeline/lib/file-inventory.mjs";
import { joinedKey } from "../pipeline/lib/join-blocks.mjs";
import { KIND_INDEX, OBJECT_KINDS } from "../pipeline/lib/object-kinds.mjs";
import { createProjection } from "../pipeline/lib/projection.mjs";
import { FLAT_SWATCH_MATERIALS, SWATCH_MAPS, SWATCH_TEXTURE_FORMAT } from "../pipeline/lib/swatch-library.mjs";
import { refuseOtherKinds, updateWorld } from "../pipeline/lib/update-trees.mjs";
import { writeTreesFiles } from "../pipeline/lib/world-tree.mjs";
import SWATCHES from "../pipeline/kit/palette.json" with { type: "json" };
import { pinOf } from "../tools/world-assets.mjs";
import { pack } from "../tools/world-release.mjs";
import { EAST_CELL, ORIGIN, PALETTE, WEST_CELL, writeObjectsPlace } from "./fixtures/objects-place.mjs";
import { temporaryDir } from "./helpers.mjs";

const BUILD = fileURLToPath(new URL("../pipeline/build-slice.mjs", import.meta.url));
const HARNESS = "a".repeat(40);
const root = temporaryDir();
const [PLACES, THEN, ASSETS] = ["places", "places-then", "assets"].map((name) => join(root, name));
const STREET = join(PLACES, "street"), SELECTION = join(STREET, "world/selections/objects-test");
const projection = createProjection(ORIGIN);
const readJson = (path) => JSON.parse(readFileSync(path, "utf8"));
const git = (repo, ...args) => execFileSync("git", ["-C", repo, "-c", "user.name=made up", "-c", "user.email=made@up.test", ...args], { encoding: "utf8" }).trim();
const commit = (repo, ...paths) => {
  git(repo, "add", ...(paths.length ? paths : ["."]));
  git(repo, "commit", "-qm", "made up");
  return git(repo, "rev-parse", "HEAD");
};

/** Models of every kind, `height` times as tall as they are thick. */
function writeModels(height) {
  const variants = {};
  for (const { name } of OBJECT_KINDS.find((k) => k.kind === "tree").variants) {
    mkdirSync(join(ASSETS, "trees", name), { recursive: true });
    variants[name] = (name === "unknown" ? [null] : [12, 20, 45]).map((dbh_cm, i) => {
      const file = `${name}/${i}.glb`, bytes = `${name} ${i} ${height}`;
      writeFileSync(join(ASSETS, "trees", file), bytes);
      return { file, bytes: bytes.length, sha256: digest(bytes), seed: dbh_cm && i, dbh_cm, height_m: dbh_cm ? height * Math.sqrt(dbh_cm) : 6, crown_radius_m: 2, trunk_radius_m: 0.2, bark_triangles: 1, cards: 1 };
    });
  }
  writeFileSync(join(ASSETS, "trees/models.json"), JSON.stringify({ format: "world-harness/tree-models", version: 1, variants }));
  commit(ASSETS);
  writeFileSync(join(PLACES, "assets.lock.json"), JSON.stringify(pinOf(ASSETS)));
}

/** The place's list: [plan point, species, trunk, flags], each named by its place in the list. */
function writeList(trees) {
  const listed = trees.map(([at, species, dbh_cm, flags = []], i) => ({
    source_key: `inventory:${i}`, at: projection.toLonLat(at).map((v) => Number(v.toFixed(7))), species, taxon: null, variant: null, dbh_cm, position_from: "inventory", species_from: species && "inventory", map_key: null, inventory_id: `${i}`, apart_m: null, flags,
  }));
  const { failures } = writeTreesFiles(SELECTION, treeFiles(listed, { place: "objects-test", survey: { id: "made up", map_sha256: fileDigest(join(STREET, "place.osm")) }, sources: [] }), { placeSquares: new Set([EAST_CELL, WEST_CELL]) });
  assert.deepEqual(failures, []);
}

const build = (places, out) => new Promise((done, fail) => {
  const env = { ...process.env, WK_WORLD_ROOT: places, WK_ASSETS: ASSETS, WK_CACHE_ROOT: `${out}-cache`, WK_CACHE_REMOTE: "", WK_PUBLIC_BUILD_CACHE: "off", WK_CHECKPOINTS: "" };
  execFile(process.execPath, [BUILD, join(places, "street/place.json"), out, "--grade", `--start=${EAST_CELL}`], { env, maxBuffer: 64 * 2 ** 20 }, (error, stdout, stderr) => (error ? fail(new Error(`${stdout}${stderr}`)) : done()));
});

/** The build `out`, of these commits of the places and assets, as join-blocks.mjs leaves a world. */
function finished(name, out, places, assets) {
  const dir = join(root, name);
  mkdirSync(dir);
  for (const part of ["tiles", "assets", "world.json"]) cpSync(join(out, part), join(dir, part), { recursive: true });
  const record = {
    joined: [{ block: "14/0/0", key: "made up", places, verdict: "" }], harness: HARNESS, place: "street", data: { files: 1, sha256: digest("data") }, toolchain: { node: "v0" }, flags: ["--grade"], verdict: "",
    release: { assets, downloads: digest("downloads"), files: { assets: inventory(join(dir, "assets")), tiles: inventory(join(dir, "tiles")) } },
  };
  writeFileSync(join(dir, "complete.json"), JSON.stringify({ key: joinedKey(record), ...record }));
  return dir;
}

// Along the footway, and one beside the road's far end in the palette's area; the last two are never drawn.
const BEFORE = [
  [[-85, 54], null, null], [[-60, 54], "Madeupia ignota", 30], [[-45, 54], "Ginkgo biloba", 14], [[-10, 54], "Ginkgo biloba", null], [[20, 54.123], "Olea europaea", 44],
  [[30, 54], null, 20], [[80, 54.5], null, 16], [[0, 60], "Olea europaea", 9], [[40, 54], null, 9, ["stacked"]],
];
const NOW = BEFORE.map(([at, species, dbh, flags], i) => [at, { 0: "Ginkgo biloba", 1: "Hesperocyparis macrocarpa", 5: "Pinus radiata" }[i] ?? species, dbh, flags]);

for (const repo of [ASSETS, PLACES]) {
  mkdirSync(repo);
  git(repo, "init", "-q");
}
for (const { id, material, roughness } of [...SWATCHES.swatches, ...(SWATCHES.finishes ?? [])]) {
  if (FLAT_SWATCH_MATERIALS.includes(material)) continue;
  const dir = join(ASSETS, "textures/swatches", id);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "texture.json"), JSON.stringify({ format: SWATCH_TEXTURE_FORMAT, version: 1, swatch: id, tile_m: 1, roughness_mean: roughness }));
  for (const map of SWATCH_MAPS) writeFileSync(join(dir, `${map}.png`), "made up");
}
mkdirSync(SELECTION, { recursive: true });
writeObjectsPlace(STREET);
{
  const place = readJson(join(STREET, "place.json"));
  assert.equal(PALETTE.length, 1);
  place.object_palette[0].tree = "olive";
  writeFileSync(join(STREET, "place.json"), JSON.stringify({ ...place, world: "world" }));
}
writeFileSync(join(SELECTION, "frame.json"), JSON.stringify({ format: "world-harness/world-frame", version: 1, place: "objects-test", origin: ORIGIN, note: "made up" }));

test("a finished world is given new tree kinds, sizes and models: file for file the world built with them", { timeout: 900_000 }, async () => {
  writeModels(2);
  writeList(BEFORE);
  const then = commit(PLACES);
  const pinned = git(ASSETS, "rev-parse", "HEAD");
  git(PLACES, "worktree", "add", "-q", "--detach", THEN);
  writeModels(3);
  writeList(NOW);
  const now = commit(PLACES);
  await Promise.all([build(THEN, join(root, "then")), build(PLACES, join(root, "now"))]);
  const finishedThen = (name, places) => finished(name, join(root, "then"), places, pinned);
  const was = finishedThen("was", then);

  const out = join(root, "updated");
  const said = updateWorld({ from: was, out, root: PLACES, world: now, assets: ASSETS, harness: "b".repeat(40) });
  assert.deepEqual(said.kinds.filter(([a, b]) => a !== b).sort(), [["unknown", "ginkgo", 1], ["unknown", "monterey_cypress", 1], ["unknown", "monterey_pine", 1]]);
  assert.equal(said.trees, 7);
  assert.deepEqual(said.left, []);
  for (const part of ["tiles", "assets"]) assert.deepEqual(inventory(join(out, part)), inventory(join(root, "now", part)), part);
  assert.deepEqual(readJson(join(out, "world.json")), readJson(join(root, "now/world.json")));
  const [before, after] = [was, out].map((dir) => inventory(join(dir, "tiles")));
  const changed = Object.keys(after).filter((name) => after[name] !== before[name]);
  assert.ok(changed.includes("library.json"));
  assert.equal(changed.length, said.tiles + 1);
  assert.ok(said.tiles > 4 && changed.every((name) => name === "library.json" || /\/t\/1[78]\//u.test(name)), changed.join());

  // The release tool takes it, and says which commits its trees are of.
  const manifest = readJson(join(pack(out, join(root, "releases")), "release.json"));
  assert.deepEqual([manifest.harness, manifest.world, manifest.trees], [HARNESS, [then], { harness: "b".repeat(40), world: now, assets: git(ASSETS, "rev-parse", "HEAD") }]);

  // Brought up to date again with no new trees, no tile changes, and what takes a build is named.
  const swatch = `textures/swatches/${SWATCHES.swatches.find(({ material }) => !FLAT_SWATCH_MATERIALS.includes(material)).id}/normal.png`;
  writeFileSync(join(ASSETS, swatch), "repainted");
  writeModels(3);
  writeFileSync(join(STREET, "notes.md"), "made up");
  const again = updateWorld({ from: out, out: join(root, "again"), root: PLACES, world: commit(PLACES, "street/notes.md", "assets.lock.json"), assets: ASSETS, harness: "b".repeat(40) });
  assert.equal(again.tiles, 0);
  assert.deepEqual(again.left, ["street/notes.md", `assets/${swatch}`]);

  const update = (from, world = git(PLACES, "rev-parse", "HEAD")) => updateWorld({ from, out: join(root, `refused-${Math.random()}`), root: PLACES, world, assets: ASSETS, harness: HARNESS });
  // A list with a tree more, less or moved: only a build knows where it stands.
  for (const [trees, key] of [[[...NOW, [[-30, 54], null, 9]], "inventory:9"], [NOW.slice(0, -1), "inventory:8"], [NOW.with(4, [[20, 54.5], "Olea europaea", 44]), "inventory:4"]]) {
    writeList(trees);
    commit(PLACES);
    assert.throws(() => update(was), new RegExp(`trees.json: ${key} came, went or moved`));
  }
  writeList(NOW);
  commit(PLACES);
  // A world whose record does not name the list it was built from.
  writeList(NOW.with(4, [[20, 54.5], "Olea europaea", 44]));
  const moved = commit(PLACES);
  assert.throws(() => update(finishedThen("mistaken", moved)), /no trees of the place's list stand at/);
  // Tiles edited since.
  const edited = finishedThen("edited", then);
  writeFileSync(join(edited, "tiles/library.json"), "{}");
  assert.throws(() => update(edited), /Changed file/);
});

test("a library that differs in more than the trees' variants is refused", () => {
  const tree = KIND_INDEX.get("tree"), other = tree + 1;
  const library = { version: 2, kinds: [{ index: tree, radius_m: 1, variants: ["a"] }, { index: other, radius_m: 1, variants: ["b"] }] };
  const having = (index, change) => ({ ...library, kinds: library.kinds.map((k) => (k.index === index ? { ...k, ...change } : k)) });
  refuseOtherKinds(library, having(tree, { variants: ["c", "d"] }));
  for (const now of [having(tree, { radius_m: 2 }), having(other, { variants: ["c"] }), { ...library, version: 3 }]) assert.throws(() => refuseOtherKinds(library, now), /needs a build/);
});
