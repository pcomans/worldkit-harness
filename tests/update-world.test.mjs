// New tree kinds and landmarks in a finished world (pipeline/update-world.mjs):
// a made-up street built with the trees of before and brought up to date is,
// file for file, the street built with the trees of now. Where a landmark's
// model takes a building's place, the tiles draw and collide the same.

import assert from "node:assert/strict";
import { execFile, execFileSync } from "node:child_process";
import { cpSync, mkdirSync, readFileSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { treeFiles } from "../pipeline/lib/derive-trees.mjs";
import { digest, fileDigest, inventory } from "../pipeline/lib/file-inventory.mjs";
import { bandBoxes } from "../pipeline/lib/building-parts.mjs";
import { LEVELS } from "../pipeline/lib/slice.mjs";
import { joinedKey } from "../pipeline/lib/join-blocks.mjs";
import { KIND_INDEX, OBJECT_KINDS } from "../pipeline/lib/object-kinds.mjs";
import { createProjection } from "../pipeline/lib/projection.mjs";
import { FLAT_SWATCH_MATERIALS, SWATCH_MAPS, SWATCH_TEXTURE_FORMAT } from "../pipeline/lib/swatch-library.mjs";
import { refuseMovedLandmarks, updatedLibrary, updateTile, updateWorld } from "../pipeline/lib/update-world.mjs";
import { look } from "./fixtures/look-outlines.mjs";
import { shopsOfNow } from "../pipeline/lib/shops-of-now.mjs";
import { fitRecord } from "../pipeline/lib/look-facade.mjs";
import { GltfWriter } from "../pipeline/lib/glb-writer.mjs";
import { readTile } from "../pipeline/lib/glb-read.mjs";
import { tileOfUri } from "../pipeline/lib/quad-grid.mjs";
import { FACADE, LANDMARK, STRUCTURE } from "../pipeline/lib/structure-models.mjs";
import { squareOfPoints, writeTreesFiles } from "../pipeline/lib/world-tree.mjs";
import SWATCHES from "../pipeline/kit/palette.json" with { type: "json" };
import { pinOf } from "../tools/world-assets.mjs";
import { pack } from "../tools/world-release.mjs";
import { boxesSolid } from "./fixtures/building-files.mjs";
import { EAST_CELL, ORIGIN, PALETTE, WAYS, WEST_CELL, writeObjectsPlace } from "./fixtures/objects-place.mjs";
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
function writeModels(height, crown_radius_m = 2) {
  const variants = {};
  for (const { name } of OBJECT_KINDS.find((k) => k.kind === "tree").variants) {
    mkdirSync(join(ASSETS, "trees", name), { recursive: true });
    variants[name] = (name === "unknown" ? [null] : [12, 20, 45]).map((dbh_cm, i) => {
      const file = `${name}/${i}.glb`, bytes = `${name} ${i} ${height}`;
      writeFileSync(join(ASSETS, "trees", file), bytes);
      return { file, bytes: bytes.length, sha256: digest(bytes), seed: dbh_cm && i, dbh_cm, height_m: dbh_cm ? (name === "olive" && i === 1 ? 2 : height) * Math.sqrt(dbh_cm) : 6, crown_radius_m, trunk_radius_m: 0.2, bark_triangles: 1, cards: 1 };
    });
  }
  writeFileSync(join(ASSETS, "trees/models.json"), JSON.stringify({ format: "world-harness/tree-models", version: 1, variants }));
  commit(ASSETS);
  writeFileSync(join(PLACES, "assets.lock.json"), JSON.stringify(pinOf(ASSETS)));
}

/** The library's landmarks, in this order. */
function writeLandmarks(names, farPart = "roofL") {
  const dir = join(ASSETS, "models/structures");
  mkdirSync(dir, { recursive: true });
  for (const model of Object.values(readJson(fileURLToPath(new URL("../pipeline/roofs/kit.json",import.meta.url))))) {
    for (const {file} of model.lods) cpSync(fileURLToPath(new URL("../assets/models/structures/"+file,import.meta.url)),join(dir,file));
  }
  const variants = [...names, "coil"].map((name) => ({
    name, ...(name === "coil" ? {
      config: { family: "sculpture", width: 4, depth: 2 },
      collision: [{ shape: "box", centre_m: [0, 1, 0], size_m: [4, 2, 2] }],
    } : { config: { family: "landmark" }, collision: [], bounds_m: [[0, 0, -20], [20, 12, 0]] }),
    lods: [40, 200, 700, 20000].map((until_m, i) => {
      const file = `${name}-${i}.glb`;
      writeFileSync(join(dir, file), file);
      return { file, bytes: file.length, sha256: digest(file), triangles: 1, until_m };
    }),
  }));
  // A compatible re-export changes the kit bytes, leaving the building
  // anchors, layout contract and distance levels alone.
  variants.push({
    name: "street-front", config: { family: "facade", layout: 8 }, collision: [],
    lods: [35, 95, 220, 2000].map((until_m, i) => {
      const file = `street-front-${i}.glb`;
      const writer = new GltfWriter({ meshopt: false });
      const parts = i === 3 ? [farPart] : ["stock-bakery0", "stock-pastries", "stock-bakery1", "stock-books", "stock-shop1",
        ...[...new Set("BunsBooks")].map(ch => `lettershared-${ch.codePointAt(0)}-510`)];
      writer.json.asset.generator = "test kit " + names.length;
      writer.json.materials = parts.map(key => ({ name: key + ":iron" + i }));
      writer.json.meshes.push({primitives: parts.map((_,material) => ({material}))});
      const bytes = writer.finish();
      writeFileSync(join(dir, file), bytes);
      return { file, bytes: bytes.length, sha256: digest(bytes), triangles: 1, until_m };
    }),
  });
  writeFileSync(join(dir, "library.json"), JSON.stringify({ version: 1, variants }));
  commit(ASSETS);
  writeFileSync(join(PLACES, "assets.lock.json"), JSON.stringify(pinOf(ASSETS)));
}

// Beside each other and sharing a wall: a building in parts, with a shed of
// its own inside its outline, and its neighbour. Then one with its own file,
// one no more than a box, near and far, one too small to be drawn far off, and
// one that a landmark's model draws from the start.
const ring = (x0, y0, x1, y1) => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
const closed = (points) => [...points, points[0]];
const HALL = ring(70, 14, 92, 40), TOWER = ring(-98, 12, -78, 26), KIOSK = ring(-60, 14, -50, 24), HUT = ring(-40, 14, -34, 20), DOME = ring(-72, 14, -64, 22);
const SHOP = ring(4, 64, 10, 69), GLAZED = ring(20, 64, 29, 76);
const BUILDINGS = [
  { id: 29, points: closed(GLAZED), tags: { building: "retail", height: "12", "building:levels": "3", shop: "books", name: "Books" } },
  { id: 30, points: closed(HALL), tags: { building: "yes", height: "8" } },
  { id: 31, points: closed(ring(74, 18, 84, 30)), tags: { "building:part": "yes", height: "20" } },
  { id: 32, points: closed(ring(86, 32, 90, 36)), tags: { building: "shed", height: "5", layer: "1" } },
  { id: 33, points: closed(ring(92, 14, 99, 40)), tags: { building: "shed", height: "8" } },
  { id: 34, points: closed(TOWER), tags: { building: "yes", height: "9" } },
  { id: 35, points: closed(KIOSK), tags: { building: "shed", height: "4" } },
  { id: 36, points: closed(HUT), tags: { building: "shed", height: "4" } },
  { id: 37, points: closed(DOME), tags: { building: "yes", height: "9" } },
  { id: 38, points: closed(SHOP), tags: { building: "retail", height: "8", "building:levels": "2", shop: "bakery", name: "Buns" } },
  { id: 39, points: closed(ring(11, 64, 17, 69)), tags: { building: "retail", height: "8", "building:levels": "2", shop: "books", name: "Books" } },
  { id: 40, points: closed(ring(12, 65, 16, 68)), tags: { "building:part": "yes", height: "14" } },
  { id: 41, points: closed(ring(-90, 27, -86, 29)), tags: { tourism: "artwork", artwork_type: "sculpture", area: "yes" } },
];
/** A building's own file, a box `height` tall on `base` with a light before its door, drawn by the library's `model` if it names one. */
const folderOf = (id, outline) => join(STREET, "world", squareOfPoints(projection, outline), "buildings", `w${id}`);
function writeBuilding(id, outline, height, model, base = 6) {
  const { ring: _, ...fit } = fitRecord(outline), key = `w${id}`, dir = folderOf(id, outline);
  mkdirSync(dir, { recursive: true });
  const [w, d] = [outline[1][0] - outline[0][0], outline[2][1] - outline[1][1]];
  writeFileSync(join(dir, "building.json"), JSON.stringify({
    format: "worldkit/building", version: 1, key: { map_id: key, snapshot: "2026-01-15" }, written: { model: "made up", date: "2026-12-27", description: "made up" },
    fit: { outline: { ...fit.outline, ev: "measured: made up" }, members: [], stands_on: "ground", base: { elevation_m: base, ev: "measured: made up" } },
    frame: { origin: "e0.start", u_along: ["e0"] },
    volumes: [{ id: "body", kind: "solid", ...boxesSolid([[[0, 0, 0], [w, d, height]]]), ...(model && { far: "none" }), ev: "measured: made up" }],
    ...(id === 33 && { landscape: [{ cover: "garden", height_m: height, ring: ring(1, 1, 6, 8), ev: "measured: made up",
      assets: [{ kind: "tree", variant: "olive", at: [3, 4], heading_deg: 65, model: 1, scale: 0.8 }] }] }),
    lights: [{ at: [w / 2, -1.5, 3], rgb: [255, 200, 100], energy: 5, range_m: 6, ev: "inferred: made up" }],
    ...(model && { model }),
  }));
}

/** What a tile draws and what it is solid with, however its file is laid out. */
function shown(dir, name) {
  const tile = readTile(readFileSync(join(dir, name)), tileOfUri(name));
  const drawn = tile.meshes().flatMap((m) => m.primitives.flatMap((p) => Array.from({ length: p.indices.length / 3 }, (_, t) => {
    const at = [0, 1, 2].map((c) => p.indices[3 * t + c]), { key, material } = tile.features[p.feature_ids[at[0]]];
    return { what: ["drawn", m.kind, p.material.name, key, material, p.colors ? p.colors.subarray(4 * at[0], 4 * at[0] + 4) : ""].join(), corners: at.map((v) => [...p.p.subarray(3 * v, 3 * v + 3)]) };
  })));
  const solid = tile.collision().flatMap((c) => {
    const what = ["solid", c.kind, c.shape, c.layer, c.body, c.unseen].join();
    return c.shape === "convex" ? c.points.map((p) => ({ what: `${what},${c.points.length}`, corners: [p] })) : c.faces.map((corners) => ({ what, corners }));
  });
  const { objects = [], lights = [] } = tile.json.asset.extras;
  return { faces: [...drawn, ...solid], hulls: tile.collision().filter((c) => c.shape === "convex").length, objects: objects.map((o) => JSON.stringify(o)).sort(), lights: lights.map((l) => JSON.stringify(l)).sort(), water: tile.water_mask && digest(tile.water_mask) };
}

/** The same faces, turned the same way round: a corner may lie a step of its tile's elsewhere. */
function sameShown({ faces, ...rest }, { faces: wanted, ...wantedRest }, name) {
  assert.deepEqual(rest, wantedRest, name);
  assert.equal(faces.length, wanted.length, name);
  const middle = ({ corners }) => [0, 1, 2].map((a) => corners.reduce((sum, p) => sum + p[a], 0) / corners.length);
  const left = Map.groupBy(wanted, (f) => [f.what, ...middle(f).map(Math.floor)].join());
  const near = (p, q) => Math.hypot(...p.map((v, a) => v - q[a])) < 0.12;
  for (const f of faces) {
    const [x, y, z] = middle(f).map((v) => [...new Set([v - 0.12, v, v + 0.12].map(Math.floor))]);
    const cells = x.flatMap((i) => y.flatMap((j) => z.map((k) => left.get([f.what, i, j, k].join()) ?? [])));
    const cell = cells.find((list) => list.some((g) => f.corners.some((_, turn) => f.corners.every((p, k) => near(p, g.corners[(k + turn) % g.corners.length])))));
    assert.ok(cell, `${name}: only the updated world has ${JSON.stringify(f)}`);
    cell.splice(cell.findIndex((g) => f.corners.some((_, turn) => f.corners.every((p, k) => near(p, g.corners[(k + turn) % g.corners.length])))), 1);
  }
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
  if(id.startsWith("roof_flat")) writeFileSync(join(dir,"dial.json"), JSON.stringify({target_colour:"#888888"}));
  for (const map of SWATCH_MAPS) writeFileSync(join(dir, `${map}.png`), "made up");
}
cpSync(fileURLToPath(new URL("../assets/models/street-objects", import.meta.url)), join(ASSETS, "models/street-objects"), { recursive: true });
mkdirSync(SELECTION, { recursive: true });
// A wood beside the footway, whose trees a rule plants, with wide stairs through it.
writeObjectsPlace(STREET, { ways: [...WAYS, { id: 14, points: [[-60, 12], [88, 12], [88, 46], [-60, 46], [-60, 12]], tags: { natural: "wood" } }, { id: 15, points: [[-30, 14], [-30, 44]], tags: { highway: "steps", width: "12" } }, ...BUILDINGS] });
{
  const place = readJson(join(STREET, "place.json"));
  assert.equal(PALETTE.length, 1);
  place.object_palette[0].tree = "olive";
  const [west, south] = projection.toLonLat([-100, 0]), [east, north] = projection.toLonLat([100, 50]);
  place.object_palette.push({ name: "woods", outline: [[west, south], [east, south], [east, north], [west, north]], wood: { ginkgo: 3, monterey_pine: 1 } });
  writeFileSync(join(STREET, "place.json"), JSON.stringify({ ...place, world: "world" }));
}
writeFileSync(join(SELECTION, "frame.json"), JSON.stringify({ format: "world-harness/world-frame", version: 1, place: "objects-test", origin: ORIGIN, note: "made up" }));

/** The streets painted from the place's map: `tiles` of them, all of paint `coat`. */
function paintStreets(tiles, coat) {
  const dir = join(ASSETS, "streets");
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir);
  for (const name of [...tiles.map((tile) => `${tile}.webp`), "index.json", "objects.json"]) writeFileSync(join(dir, name), JSON.stringify([coat, tiles]));
}

test("a finished world is given new tree kinds, sizes, models and street paint: file for file the world built with them", { timeout: 900_000 }, async () => {
  writeModels(2);
  paintStreets(["18_1_1", "18_1_2"], "white");
  writeLandmarks(["old-tower"]);
  writeList(BEFORE);
  writeBuilding(33, ring(92, 14, 99, 40), 8, "old-tower");
  writeBuilding(34, TOWER, 9);
  writeBuilding(37, DOME, 9, "old-tower");
  // A mapped ground-floor business and a described upper storey must
  // leave together when their building acquires a landmark model.
  const glazed = folderOf(29, GLAZED);
  mkdirSync(glazed, { recursive: true });
  writeFileSync(join(glazed, "look.json"), JSON.stringify(look({
    mapId: "w29", fit: fitRecord(GLAZED), overrides: { ground_frontage: { pick: ["large_glazing"] } },
  })));
  const then = commit(PLACES);
  const pinned = git(ASSETS, "rev-parse", "HEAD");
  git(PLACES, "worktree", "add", "-q", "--detach", THEN);
  writeModels(3);
  paintStreets(["18_1_2", "18_1_3"], "yellow");
  const models = ["old-tower", "made-up-hall", "made-up-tower"];
  writeLandmarks(models);
  writeList(NOW);
  writeBuilding(30, HALL, 12, "made-up-hall");
  writeBuilding(34, TOWER, 11, "made-up-tower");
  writeBuilding(35, KIOSK, 5, "made-up-hall");
  writeBuilding(36, HUT, 5, "made-up-hall");
  writeBuilding(37, DOME, 10, "made-up-tower", 8); // another model, higher up
  writeBuilding(38, SHOP, 8, "made-up-hall");
  unlinkSync(join(glazed, "look.json"));
  writeBuilding(29, GLAZED, 12, "made-up-hall");
  const now = commit(PLACES);
  await Promise.all([build(THEN, join(root, "then")), build(PLACES, join(root, "now"))]);
  // The shops of then sold other things, by the rules of then.
  let dated = 0;
  const asBuilt = inventory(join(root, "then/tiles"));
  for (const name of Object.keys(asBuilt).filter((path) => path.endsWith(".glb"))) {
    const path = join(root, "then/tiles", name);
    writeFileSync(path, updateTile(readFileSync(path), tileOfUri(name), (_, tree) => tree, (facade) => {
      dated += 1;
      const old = JSON.parse(JSON.stringify(facade));
      for (const { tenant } of old.volumes.flatMap((v) => v.fronts.flatMap((f) => [...f.shops, ...f.suites]))) tenant.stock = ["bakery0"];
      return old;
    }));
  }
  assert.equal(dated, 11);
  const finishedThen = (name, places) => finished(name, join(root, "then"), places, pinned);
  const was = finishedThen("was", then);
  // With nothing else new it is the world built then, a shop below described walls included.
  const refitted = updateWorld({ from: was, out: join(root, "refitted"), root: THEN, world: then, assets: ASSETS, harness: HARNESS });
  assert.deepEqual([refitted.landmarks, refitted.left], [[], []]);
  assert.deepEqual(inventory(join(root, "refitted/tiles")), asBuilt);
  // A look that is gone leaves the finish as it was.
  const below = (dir) => Object.keys(inventory(join(dir, "tiles"))).filter((path) => path.endsWith(".glb"))
    .flatMap((name) => shown(join(dir, "tiles"), name).objects.map((o) => JSON.parse(o))).find((o) => o.facade?.key === "w29").facade;
  unlinkSync(join(THEN, relative(PLACES, join(glazed, "look.json"))));
  updateWorld({ from: was, out: join(root, "undescribed"), root: THEN, world: commit(THEN), assets: ASSETS, harness: HARNESS });
  assert.equal(below(join(root, "undescribed")).finish, below(was).finish);
  assert.notEqual(below(was).finish, "auto");

  const facades = (dir) => Object.keys(inventory(join(dir, "tiles"))).filter((path) => path.endsWith(".glb"))
    .flatMap((name) => shown(join(dir, "tiles"), name).objects.map((o) => JSON.parse(o)))
    .filter((o) => o.kind === FACADE.index).map((o) => o.facade.key).sort();
  const bookshop = readJson(join(root, "then/todo.json")).inferred_looks.drawn.find(f => f.key === "w39");
  // Compare to the exact stored tops, on the original decimetre grid
  // measured up from the lowest wall and its terrain tolerance.
  const boxes = bandBoxes([{ lo_m:0, hi_m:8, plan:[HALL] },{ lo_m:8, hi_m:14, plan:[HALL] }], 0, LEVELS[0].vertical_tolerance_m);
  assert.deepEqual(bookshop?.facade?.volumes.map(v => v.top), boxes.map(b => Number((b.base_elevation_m + b.height_m).toFixed(3))));
  assert.equal(bookshop.facade.volumes[1].bottom, bookshop.facade.volumes[0].top);
  assert.deepEqual(bookshop.facade.volumes.flatMap(v => v.fronts.flatMap(f => f.shops.map(s => s.tenant.name))), ["Books"]);
  // Whole kits at all five levels. A shop under a description only at the nearest level.
  assert.deepEqual(facades(was), ["w29", ...Array(5).fill("w38"), ...Array(5).fill("w39")]);
  const out = join(root, "updated");
  const said = updateWorld({ from: was, out, root: PLACES, world: now, assets: ASSETS, harness: "b".repeat(40) });
  assert.deepEqual(said.kinds.filter(([a, b]) => a !== b).sort(), [["unknown", "ginkgo", 1], ["unknown", "monterey_cypress", 1], ["unknown", "monterey_pine", 1]]);
  const planted = readJson(join(root, "now/todo.json")).objects.filter((o) => o.wood === "w14");
  assert.ok(planted.length > 20 && planted.every((o) => o.evidence.position === "guess"), `${planted.length} planted`);
  assert.deepEqual([...new Set(planted.map((o) => o.variant))].sort(), ["ginkgo", "monterey_pine"]);
  // None on the stairs, nor beside a bench or lamp of the map.
  assert.equal(readJson(join(root, "now/todo.json")).stairs?.length, 1);
  const others = readJson(join(root, "now/todo.json")).objects.filter((o) => o.kind !== "tree");
  for (const { id, position: [x, , z] } of planted) {
    assert.ok(Math.abs(x + 30) >= 7.4 || -z < 12.6 || -z > 45.4, `${id} at ${x}, ${-z} is on the stairs`);
    for (const { id: other, position: at } of others) assert.ok(Math.hypot(at[0] - x, at[2] - z) >= 4, `${id} is at ${other}`);
  }
  const roof = readJson(join(root, "now/todo.json")).objects.filter((o) => o.id.includes("/landscape/"));
  assert.equal(roof.length, 1);
  assert.equal(roof[0].position[1], 14);
  assert.equal(said.trees, 8 + planted.length);
  assert.deepEqual(said.left, []);
  assert.deepEqual(said.landmarks.sort(), ["w29", "w30", "w34", "w35", "w36", "w37", "w38"]);
  assert.deepEqual(facades(out), Array(5).fill("w39"));
  assert.deepEqual(inventory(join(out, "assets")), inventory(join(root, "now/assets")));
  const [made, built] = [join(out, "tiles"), join(root, "now/tiles")].map((dir) => ({ dir, files: inventory(dir) }));
  assert.deepEqual(Object.keys(made.files), Object.keys(built.files));
  const other = Object.keys(made.files).filter((name) => made.files[name] !== built.files[name]);
  const holds = (dir, name) => JSON.parse(shown(dir, name).objects.find((o) => JSON.parse(o).kind === LANDMARK.index) ?? "null");
  assert.ok(other.length > 5 && other.every((name) => holds(built.dir, name)), other.join());
  for (const name of other) sameShown(shown(made.dir, name), shown(built.dir, name), name);
  assert.deepEqual(readJson(join(out, "world.json")), readJson(join(root, "now/world.json")));
  const [before, after] = [was, out].map((dir) => inventory(join(dir, "tiles")));
  const changed = Object.keys(after).filter((name) => after[name] !== before[name]);
  assert.ok(changed.includes("library.json"));
  assert.equal(changed.length, said.tiles + 1);
  assert.ok(said.tiles > 4 && changed.every((name) => name === "library.json" || /\/t\/1[78]\//u.test(name) || other.includes(name)), changed.join());

  // The release tool takes it, and says which commits its trees are of.
  const manifest = readJson(join(pack(out, join(root, "releases")), "release.json"));
  assert.deepEqual([manifest.harness, manifest.world, manifest.updated], [HARNESS, [then], { harness: "b".repeat(40), world: now, assets: git(ASSETS, "rev-parse", "HEAD") }]);

  // Brought up to date again with no new trees, no tile changes, and what takes a build is named.
  const swatch = `textures/swatches/${SWATCHES.swatches.find(({ material }) => !FLAT_SWATCH_MATERIALS.includes(material)).id}/normal.png`;
  writeFileSync(join(ASSETS, swatch), "repainted");
  writeModels(3);
  writeFileSync(join(STREET, "notes.md"), "made up");
  const again = updateWorld({ from: out, out: join(root, "again"), root: PLACES, world: commit(PLACES, "street/notes.md", "assets.lock.json"), assets: ASSETS, harness: "b".repeat(40) });
  assert.equal(again.tiles, 0);
  assert.deepEqual(again.landmarks, []); // they stand already
  assert.deepEqual(again.left, ["street/notes.md", `assets/${swatch}`]);

  // A tunnel the join took in, built in the blocks that hold it alone (join-blocks.mjs, its record's `land`), is in the world though the other blocks are older. One changed since is not.
  const tunnel = (name) => `${relative(PLACES, dirname(dirname(SELECTION)))}/${EAST_CELL}/structures/${name}/notes.md`;
  const dug = (name, text) => { mkdirSync(dirname(join(PLACES, tunnel(name))), { recursive: true }); writeFileSync(join(PLACES, tunnel(name)), text); return commit(PLACES, tunnel(name)); };
  dug("kept", "a tunnel");
  const land = dug("changed", "a tunnel");
  const { key: _, ...joined } = readJson(join(out, "complete.json"));
  const mixed = { ...joined, joined: [...joined.joined, { block: "14/0/1", key: "made up too", places: land, verdict: "" }], land };
  const tunnelled = join(root, "tunnelled");
  cpSync(out, tunnelled, { recursive: true });
  writeFileSync(join(tunnelled, "complete.json"), JSON.stringify({ key: joinedKey(mixed), ...mixed }));
  const since = updateWorld({ from: tunnelled, out: join(root, "since"), root: PLACES, world: dug("changed", "a longer tunnel"), assets: ASSETS, harness: "b".repeat(40) });
  assert.deepEqual(since.left.filter((path) => path.includes("/structures/")), [tunnel("changed")]);

  // A landmark that stands is drawn as its file is now, and back again.
  const update = (from, name = `refused-${Math.random()}`) => updateWorld({ from, out: join(root, name), root: PLACES, world: git(PLACES, "rev-parse", "HEAD"), assets: ASSETS, harness: HARNESS });
  // A reviewed sculpture joins the standing world at both levels, only once.
  const recipe = join(STREET, "place.json"), original = readJson(recipe);
  const coil = { id: "w41", variant: "coil", heading_deg: 0, evidence: "made up" };
  writeFileSync(recipe, JSON.stringify({ ...original, structures: [coil] }));
  commit(PLACES);
  assert.equal(update(out, "art").tiles, 2);
  const art = join(root, "art/tiles");
  const standing = Object.keys(inventory(art)).filter((path) => path.endsWith(".glb"))
    .flatMap((name) => shown(art, name).objects.map(JSON.parse).filter(o => o.kind === STRUCTURE.index)
      .map(o => [name.split("/")[2], o.at[1]]));
  assert.deepEqual(standing.map(([level]) => level).sort(), ["17", "18"]);
  assert.ok(standing.every(([, height]) => height > 15 && height < 35));
  assert.equal(update(join(root, "art"), "still-art").tiles, 0);
  writeFileSync(recipe, JSON.stringify(original));
  commit(PLACES);
  assert.throws(() => update(join(root, "art")), /w41.*needs a build/);
  // The layout and file names still agree, but a distant roof was renamed.
  writeLandmarks(models, "otherRoof");
  commit(PLACES);
  assert.throws(() => update(out), /street-front-3.glb.*roofL/);
  writeLandmarks(models);
  commit(PLACES);
  // Refreshing the shell alone leaves the anchored garden in place.
  const roofOutline = ring(92, 14, 99, 40);
  writeBuilding(33, roofOutline, 8, "made-up-tower");
  commit(PLACES);
  assert.deepEqual(update(out, "garden-shell").landmarks, ["w33"]);
  writeBuilding(33, roofOutline, 8, "made-up-tower", 9);
  commit(PLACES);
  // Its surfaces reach other tiles, so it waits for a build. What stands is remembered, and what is new beside it comes.
  writeBuilding(34, TOWER, 12, "made-up-tower");
  commit(PLACES);
  const roofWaits = update(out, "roof-waits");
  assert.deepEqual([roofWaits.landmarks, roofWaits.waiting], [["w34"], [["w33", "its surfaces or what stands on them changed"]]]);
  assert.ok(!roofWaits.left.some((path) => path.includes("/buildings/")));
  assert.deepEqual(update(join(root, "roof-waits"), "roof-waits-still").waiting, roofWaits.waiting);
  // The model it stands with may not change meanwhile.
  const structures = join(ASSETS, "models/structures/library.json"), library = readJson(structures);
  writeFileSync(join(ASSETS, "models/structures/old-tower-0.glb"), "reshaped");
  Object.assign(library.variants[0].lods[0], { bytes: 8, sha256: digest("reshaped") });
  writeFileSync(structures, JSON.stringify(library));
  commit(ASSETS);
  writeFileSync(join(PLACES, "assets.lock.json"), JSON.stringify(pinOf(ASSETS)));
  commit(PLACES);
  assert.throws(() => update(join(root, "roof-waits")), /w33: a build has to place it .* the model old-tower it stands with changed/);
  writeLandmarks(models);
  writeBuilding(33, roofOutline, 8, "made-up-tower");
  writeBuilding(34, TOWER, 11, "made-up-tower");
  commit(PLACES);
  assert.deepEqual(update(join(root, "roof-waits-still"), "roof-back").landmarks.sort(), ["w33", "w34"]);
  for (const name of other) sameShown(shown(join(root, "roof-back/tiles"), name), shown(join(root, "garden-shell/tiles"), name), name);
  assert.equal(readJson(join(root, "roof-back/complete.json")).updated.waiting, undefined);
  writeBuilding(33, roofOutline, 8, "old-tower");
  writeBuilding(35, KIOSK, 7, "made-up-hall", 9);
  commit(PLACES);
  assert.deepEqual(update(out, "raised").landmarks, ["w35"]);
  const raised = Object.keys(made.files).filter((name) => fileDigest(join(root, "raised/tiles", name)) !== made.files[name]);
  assert.equal(raised.length, 5);
  for (const name of raised) {
    const before = new Set(shown(made.dir, name).objects);
    const moved = shown(join(root, "raised/tiles"), name).objects.filter((o) => !before.has(o)).map(JSON.parse);
    assert.equal(moved.length, 1);
    assert.equal(moved[0].kind, LANDMARK.index);
    assert.equal(moved[0].at[1], 9);
  }
  writeBuilding(35, KIOSK, 5, "made-up-hall");
  commit(PLACES);
  assert.deepEqual(update(join(root, "raised"), "lowered").landmarks, ["w35"]);
  for (const name of raised) sameShown(shown(join(root, "lowered/tiles"), name), shown(made.dir, name), name);
  // A building whose file lost its light in an update that left it out: the light is in the world until its model comes.
  const plain = (path) => writeFileSync(path, JSON.stringify({ ...readJson(path), lights: undefined }));
  writeBuilding(34, TOWER, 9);
  plain(join(folderOf(34, TOWER), "building.json"));
  commit(PLACES);
  assert.ok(update(was, "dark").left.some((path) => path.endsWith("/w34/building.json")));
  writeBuilding(34, TOWER, 11, "made-up-tower");
  commit(PLACES);
  update(join(root, "dark"), "lit");
  for (const name of other) sameShown(shown(join(root, "lit/tiles"), name), shown(made.dir, name), name);
  // One that is no landmark any more, and one that is not in its tile as its file of then says.
  git(PLACES, "checkout", "-q", then, "--", relative(PLACES, folderOf(34, TOWER)));
  commit(PLACES);
  assert.throws(() => update(out), /w34: no landmark's model draws it any more/);
  writeBuilding(34, TOWER, 11, "made-up-tower");
  writeBuilding(37, DOME, 9, "old-tower", 7);
  const never = commit(PLACES);
  writeBuilding(37, DOME, 10, "made-up-tower", 8);
  commit(PLACES);
  assert.throws(() => update(finishedThen("never", never)), /w37: the landmark is not in it as its building file of then puts it there/);
  writeBuilding(34, TOWER, 11, "made-up-tower");
  // Both solids span the passage height. A blocked model must stay pending.
  writeBuilding(35, KIOSK, 24, "made-up-hall", 0);
  const map = join(STREET, "place.osm"), mapped = readFileSync(map), drawn = temporaryDir();
  const passages = [...WAYS, ...BUILDINGS, { id: 42, points: [[-55, 10], [-55, 28]], tags: { highway: "footway", tunnel: "building_passage" } },
    { id: 43, points: [[-68, 10], [-68, 28]], tags: { highway: "footway", tunnel: "building_passage" } }];
  writeObjectsPlace(drawn, { ways: passages });
  cpSync(join(drawn, "place.osm"), map);
  commit(PLACES);
  const through = (...keys) => keys.map((key) => [key, "a road or path runs through it"]);
  assert.deepEqual(update(was, "passage").waiting.sort(), through("w35", "w37"));
  // Raise the kiosk clear of the footway. The other building still blocks its passage.
  writeBuilding(35, KIOSK, 5, "made-up-hall", 22);
  commit(PLACES);
  const high = update(join(root, "passage"), "above-passage");
  assert.deepEqual(high.landmarks, ["w35"]);
  assert.deepEqual(high.waiting, through("w37"));
  writeBuilding(35, KIOSK, 5, "made-up-hall");
  commit(PLACES);
  // The map of now has the shop reach over a tile's edge: in the tile that names, another building stands.
  const longer = ring(4, 64, 10, 100);
  writeObjectsPlace(drawn, { ways: [...WAYS, ...BUILDINGS.map((b) => (b.id === 38 ? { ...b, points: closed(longer) } : b))] });
  cpSync(join(drawn, "place.osm"), map);
  writeBuilding(38, longer, 8, "made-up-hall");
  commit(PLACES);
  assert.throws(() => update(was), /w38 is drawn in tile 18\/218456\/189328, and the map of now puts it in 18\/218456\/189329/);
  writeBuilding(38, SHOP, 8, "made-up-hall");
  writeObjectsPlace(drawn, { ways: passages });
  cpSync(join(drawn, "place.osm"), map);
  // Back at the file it was built with, while the world shows the one after: that is not forgotten.
  writeBuilding(37, DOME, 9, "old-tower");
  commit(PLACES);
  assert.deepEqual(update(out, "built-again").waiting, through("w37"));
  assert.deepEqual(update(join(root, "built-again"), "built-again-still").waiting, through("w37"));
  writeFileSync(map, mapped);
  commit(PLACES);
  // Its file is that of the last update, which did not draw it.
  assert.deepEqual(update(join(root, "passage"), "no-passage").landmarks, ["w35"]);
  assert.deepEqual(update(join(root, "built-again-still"), "built-again-stands").landmarks, ["w37"]);
  writeBuilding(37, DOME, 10, "made-up-tower", 8);
  commit(PLACES);
  // A list with a tree more, less or moved: only a build knows where it stands.
  for (const [trees, key] of [[[...NOW, [[-30, 54], null, 9]], "inventory:9"], [NOW.slice(0, -1), "inventory:8"], [NOW.with(4, [[20, 54.5], "Olea europaea", 44]), "inventory:4"]]) {
    writeList(trees);
    commit(PLACES);
    assert.throws(() => update(was), new RegExp(`trees.json: ${key} came, went or moved`));
  }
  writeList(NOW);
  commit(PLACES);
  // Models with other crowns: beside a house a build would plant other trees.
  writeModels(3, 2.5);
  commit(PLACES);
  assert.throws(() => update(was), /planted:-?\d+,-?\d+ is a (?:ginkgo|monterey_pine), whose models are others/);
  writeModels(3);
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

test("an updated world has the trees and landmarks of now, and its street objects as they were", () => {
  const tree = KIND_INDEX.get("tree"), solid = (name) => [{ name, solid: {} }];
  const library = { version: 2, kinds: [{ kind: "bench", index: tree - 1, radius_m: 1, variants: solid("slats") }, { kind: "tree", index: tree, radius_m: 1, variants: ["a"] }, { kind: "structure", index: LANDMARK.index - 1, variants: ["pier"] }] };
  const having = (kind, change) => ({ ...library, kinds: library.kinds.map((k) => (k.kind === kind ? { ...k, ...change } : k)) });
  const same = updatedLibrary(library, library);
  assert.deepEqual([JSON.stringify(same.library), same.kept], [JSON.stringify(library), []]);
  const planted = having("tree", { variants: ["c", "d"] }), landmark = { kind: LANDMARK.kind, index: LANDMARK.index, variants: ["dome"] };
  const now = { ...having("bench", { radius_m: 2, variants: solid("stone") }), kinds: [{ kind: "hydrant", index: tree - 2, variants: solid("short") }, { ...library.kinds[0], variants: solid("stone") }, planted.kinds[1], library.kinds[2], landmark] };
  assert.deepEqual(updatedLibrary(library, now), { library: { ...planted, kinds: [...planted.kinds, landmark] }, kept: ["bench", "hydrant"] });
  const ranged = (...ends) => having("structure", { draw_m: Math.max(...ends), variants: ends.map(until_m => ({ lods: [{ until_m }] })) });
  assert.deepEqual(updatedLibrary(ranged(100), ranged(100, 300)).library, ranged(100, 300));
  assert.throws(() => updatedLibrary(ranged(100), ranged(101, 300)), /needs a build/);
  const more = having("structure", { variants: ["pier", "quay"] });
  assert.deepEqual(updatedLibrary(library, more), { library: more, kept: [] });
  for (const other of [having("tree", { radius_m: 2 }), having("structure", { variants: ["quay"] }), having("structure", { variants: ["quay", "pier"] }), having("structure", { variants: [] }), having("structure", { index: 99 }), { ...library, version: 3 }]) assert.throws(() => updatedLibrary(library, other), /needs a build/);
});

test("landmarks may be added to the library, and those of the world keep their numbers", () => {
  const having = (...names) => ({ kinds: names.length ? [{ index: LANDMARK.index, variants: names.map((name, index) => ({ name, index })) }] : [] });
  refuseMovedLandmarks(having(), having("a"));
  refuseMovedLandmarks(having("a", "b"), having("a", "b", "c"));
  assert.throws(() => refuseMovedLandmarks(having("a", "b"), having("c", "a", "b")), /the landmarks a, b of the world went or moved/);
  assert.throws(() => refuseMovedLandmarks(having("a", "b"), having("a")), /the landmark b of the world/);
});

test("an update keeps the finish of a building's front, whatever the map says of its walls now", () => {
  const outline = [[0, 0], [10, 0], [10, 10], [0, 10]];
  const building = { source_key: "w1", tags: { building: "yes", "building:material": "stucco" }, area: [[[...outline, outline[0]]]] };
  const refit = shopsOfNow([building], { ruled: [{ feature: building }] });
  for (const finish of ["auto", "brick"]) assert.equal(refit({ key: "w1", finish, volumes: [] }).facade.finish, finish);
});

test("a compatible facade refresh keeps existing placements and refuses a changed layout or missing level", () => {
  const variant = { name: "street-front", index: 0, config: { family: "facade", layout: 8 }, colliders: [],
    lods: [35, 95, 220, 2000].map((until_m, i) => ({ file: `street-front-${i}.glb`, until_m, sha256: "a".repeat(64), bytes: 200, triangles: 10 })) };
  const library = (v) => ({ kinds: [{ ...FACADE, draw_m: 2000, variants: [v] }] });
  const before = library(variant), after = library({ ...variant, lods: variant.lods.map(l => ({ ...l, sha256: "b".repeat(64), bytes: 210, triangles: 11 })) });
  assert.deepEqual(updatedLibrary(before, after), { library: after, kept: [] });
  const appending = (lib, variants) => ({ kinds: [{ ...STRUCTURE, variants }, ...lib.kinds] });
  const old = appending(before, ["pier"]), added = appending(after, ["pier", "quay"]);
  assert.deepEqual(updatedLibrary(old, added), { library: added, kept: [] });
  assert.throws(() => updatedLibrary(old, appending(after, ["quay", "pier"])), /needs a build/);
  for (const change of [{ name: "other" }, { config: { family: "facade", layout: 6 } }, { lods: variant.lods.slice(1) }, { index: 1 }]) {
    assert.throws(() => updatedLibrary(before, library({ ...variant, ...change })), /facade.*needs a build/);
  }
  assert.throws(() => updatedLibrary(before, { kinds: [] }), /facade.*needs a build/);
});

test("an update can change the drawing of a piece without reshaping its ground", async () => {
  const { pieceLandmark } = await import("../pipeline/lib/update-world.mjs");
  const ring = [[0,0],[0,8],[6,8],[6,0]];
  const piece = { id: "gate", ground: [], max_move_m: 0, footprint: ring,
    solids: [{ colour: "#bbbbbb", prism: { ring, bottom: 0, top: 10 } }] };
  const now = { ...piece, model: { name: "portal", position: [3,0,4], heading_deg: 0 } };
  const change = fields => pieceLandmark("gate", piece, { ...now, ...fields }, [{name: "portal"}]);
  assert.deepEqual(change({}).middle, [3,-4]);
  assert.throws(() => change({ max_move_m: 1 }), /gate.*needs a build/);
  assert.throws(() => change({ ground: [{ polygon: [] }] }), /gate.*needs a build/);
  assert.throws(() => change({ solids: [{ ...piece.solids[0], prism: { ring, bottom: 0, top: 300 } }] }), /gate.*needs a build/);
});
