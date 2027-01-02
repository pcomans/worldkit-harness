// Blocks built on their own, put together as one world (pipeline/join-blocks.mjs).
// Two made-up blocks side by side, at one height: a build holds its own block
// and the neighbour's column of cells beside it.

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { readSubtree, readTile } from "../pipeline/lib/glb-read.mjs";
import { digest, fileDigest, inventory } from "../pipeline/lib/file-inventory.mjs";
import { builtBlocks, halfNextTo, joinBlocks } from "../pipeline/lib/join-blocks.mjs";
import { OBJECT_LIBRARY_VERSION } from "../pipeline/lib/object-models.mjs";
import { blockCells } from "../pipeline/lib/place-cells.mjs";
import { createProjection } from "../pipeline/lib/projection.mjs";
import { contentUri, createPlanLattice, subtreeUri, tileBounds, tileId } from "../pipeline/lib/quad-grid.mjs";
import { tileApart } from "../pipeline/lib/tile-apart.mjs";
import { tileGlb, writeWorld } from "../pipeline/lib/tiles3d-write.mjs";
import { pinOf } from "../tools/world-assets.mjs";
import { pack, previewId } from "../tools/world-release.mjs";
import { landFiles } from "../tools/lib/place-files.mjs";
import { temporaryDir } from "./helpers.mjs";

const MATERIALS = JSON.parse(readFileSync(new URL("../assets/materials.json", import.meta.url), "utf8")).materials;
const [X, Y, WATER] = [2 ** 14 + 6_250, 2 ** 13 + 1_875, 2];
const [WEST, EAST] = [tileId(14, X, Y), tileId(14, X + 1, Y)];
const ORIGIN = tileBounds(14, X, Y);
const projection = createProjection({ lon: ORIGIN.east, lat: ORIGIN.south });
const lattice = createPlanLattice(projection);

/** A tile that is one flat sheet of ground; with a deck, a second sheet that far over it. rise: what its west and its east side are raised by; middle: what a point in the middle of either is, none if null. */
function flat(L, x, y, height, deck = 0, more = {}, rise = [0, 0], middle = [null, null]) {
  const b = tileBounds(L, x, y);
  const mm = (lon, lat) => projection.toPlan([lon, lat]).map((v) => Math.round(v * 1000));
  const [[w, s], [e, n]] = [mm(b.west, b.south), mm(b.east, b.north)];
  const ring = [[w, s, rise[0]], [e, s, rise[1]], ...(middle[1] === null ? [] : [[e, (s + n) / 2, middle[1]]]), [e, n, rise[1]], [w, n, rise[0]], ...(middle[0] === null ? [] : [[w, (s + n) / 2, middle[0]]])];
  const positions = [...ring, [(w + e) / 2, (s + n) / 2, (rise[0] + rise[1]) / 2]].flatMap(([east, north, up]) => [east / 1000, height + up, -north / 1000]);
  const indices = ring.flatMap((_, k) => [ring.length, (k + 1) % ring.length, k]);
  const part = { node: "ground", feature: 0, group: -1, positions, normals: positions.map((_, k) => (k % 3 === 1 ? 1 : 0)), indices };
  return tileGlb({ ...more, level: 18 - L, palette: [["area:grass", "area_grass"]], parts: [part, ...(deck ? [{ ...part, node: "decks", positions: positions.map((v, k) => (k % 3 === 1 ? v + deck : v)) }] : [])] }, { L, x, y, rectMm: [w, s, e, n], projection, materials: MATERIALS });
}

const under = (L, x, y) => Array.from({ length: 4 ** (L - 14) }, (_, i) => [L, x * 2 ** (L - 14) + (i % 2 ** (L - 14)), y * 2 ** (L - 14) + Math.floor(i / 2 ** (L - 14))]);
const start = (cell) => ({ name: cell, lat: ORIGIN.south, lon: ORIGIN.east, height_m: WATER, heading_deg: 0 });
const EAST_START = tileId(16, 4 * X + 4, 4 * Y);
const WEST_START = tileId(16, 4 * X + 3, 4 * Y);

/** Writes the build of one block: open water, but for a tile of ground either side of where the blocks meet, and one farther in. */
function build(dir, block, { deck = 0, besideDeck = 0, besideRise, height = WATER, far = WATER, inside = 0, hump = 0, row = 8, ring = true, starts = [EAST_START, WEST_START], lon = projection.origin.lon, sea, standing = [] } = {}) {
  const x = Number(block.split("/")[1]);
  const other = x === X ? X + 1 : X;
  const column = x === X ? 4 * X + 4 : 4 * X + 3;
  const inRing = ([L, i]) => ring && (L < 16 ? i === column >> (16 - L) : i >> (L - 16) === column);
  const addresses = [14, 15, 16, 17, 18].flatMap((L) => [...under(L, x, Y), ...under(L, other, Y).filter(inRing)]);
  const [mine, theirs, inner] = (x === X ? [15, 16, 14] : [16, 15, 17]).map((i) => 16 * X + i);
  const facing = (i, up) => (i === 16 * X + 16 ? [up, null] : [null, up]);
  const ground = new Map([[tileId(18, theirs, 16 * Y + 8), [WATER, besideDeck, {}, besideRise, facing(theirs, 0)]], [tileId(18, inner, 16 * Y + 8), [WATER + inside]], [tileId(18, mine, 16 * Y + row), [height, deck, {}, [0, 0], facing(mine, hump)]]]);
  const tiles = addresses.map(([L, i, j]) => (L < 16 || ground.has(tileId(L, i, j)) ? { L, x: i, y: j, glb: flat(L, i, j, ...(L < 16 ? [i >> (L - 14) === x ? far : WATER] : ground.get(tileId(L, i, j)))) } : { L, x: i, y: j, openWater: true }));
  const metadata = { water_level_m: WATER, level_vertical_tolerance_m: [0.03, 1, 1, 1, 1], level_skirt_m: [1, 1, 1, 1, 1], draw_hysteresis_m: 1, starts: starts.map(start) };
  mkdirSync(dir, { recursive: true });
  writeWorld({ out: join(dir, "tiles"), tiles, metadata });
  writeFileSync(join(dir, "tiles", "library.json"), JSON.stringify({ format: "world-harness/object-library", version: OBJECT_LIBRARY_VERSION, kinds: [{ index: 0, draw_m: 1, variants: [{ index: 0, name: "made-up", solid: { groups: [{}] } }] }] }));
  const grid_cells = addresses.filter(([L]) => L === 16).map((t) => tileId(...t));
  const car_starts = starts.map((cell) => ({ cell }));
  writeFileSync(join(dir, "todo.json"), JSON.stringify(sea ? { sea_area: { sea, shore_built: [], standing } } : {}));
  writeFileSync(join(dir, "world.json"), JSON.stringify({ format: "made-up", version: 1, coordinate_system: { origin_lon: lon, origin_lat: projection.origin.lat }, water_level_m: WATER, levels: [], cells: grid_cells, grid_cells, car_start: car_starts[0], car_starts }));
  return dir;
}

const root = temporaryDir();
const west = build(join(root, "west"), WEST);
const east = build(join(root, "east"), EAST);
let count = 0;
const eastAs = (options) => new Map([[WEST, west], [EAST, build(join(root, `east${count += 1}`), EAST, options)]]);

const COMMIT = "a".repeat(40);
// The made-up world the blocks are of, and the repository of the assets it pins.
const [WORLD, ASSETS] = ["made-up-world", "made-up-assets"].map((name) => join(root, name));
mkdirSync(WORLD);
mkdirSync(join(ASSETS, "trees/made-up"), { recursive: true });
writeFileSync(join(ASSETS, "trees/made-up/0.glb"), "tree");
const git = (cwd, ...args) => execFileSync("git", ["-c", "user.name=made up", "-c", "user.email=made@up.test", ...args], { cwd, encoding: "utf8" }).trim();
git(ASSETS, "init", "-q");
git(ASSETS, "add", ".");
git(ASSETS, "commit", "-qm", "made up");
const pin = pinOf(ASSETS);
const PLACE = "made-up";
/** Writes files of the world ({ path: text, or null to take it away }) and commits them: { places, shared }, as a build from that commit records them. */
function committed(files) {
  for (const [path, text] of Object.entries(files)) {
    if (text === null) { rmSync(join(WORLD, path)); continue; }
    mkdirSync(dirname(join(WORLD, path)), { recursive: true });
    writeFileSync(join(WORLD, path), text);
  }
  git(WORLD, "add", ".");
  git(WORLD, "commit", "-qm", "made up");
  const places = git(WORLD, "rev-parse", "HEAD");
  return { places, shared: landFiles(WORLD, places, PLACE).shared };
}
git(WORLD, "init", "-q");
const FIRST = committed({ "assets.lock.json": JSON.stringify(pin), [`${PLACE}/place.json`]: JSON.stringify({ origin: projection.origin, world: "world" }), [`${PLACE}/world/catalog.json`]: "{}" });
const blocksOf = (dirs) => builtBlocks(dirs, WORLD);
const JOIN = fileURLToPath(new URL("../pipeline/join-blocks.mjs", import.meta.url));
const joinAs = (out, ...dirs) => execFileSync(process.execPath, [JOIN, out, ...dirs], { encoding: "utf8", env: { ...process.env, WK_WORLD_ROOT: WORLD, WK_ASSETS: ASSETS } });

/** The folder main-build.mjs leaves in its store for the build `out` of a block. */
function stored(name, block, out, changed = {}) {
  const dir = join(root, name);
  mkdirSync(dir);
  cpSync(out, join(dir, "out"), { recursive: true });
  const inputs = { harness: COMMIT, place: PLACE, ...FIRST, release: { assets: pin.commit, downloads: digest("downloads"), files: { assets: { "materials.json": fileDigest(fileURLToPath(new URL("../assets/materials.json", import.meta.url))), "trees/made-up/0.glb": digest("tree") }, tiles: inventory(join(dir, "out/tiles")) } }, look: "d", onLand: {}, data: { files: 1, sha256: "c" }, toolchain: { node: "v0" }, flags: ["--grade", ...(block ? [`--block=${block}`] : []), "--start=made-up"] };
  writeFileSync(join(dir, "complete.json"), JSON.stringify({ key: name, ...inputs, ...changed }));
  return dir;
}

test("two blocks become one world: each cell from its own block's build, once", () => {
  const out = join(root, "joined");
  const said = joinAs(out, stored("east-build", EAST, east), stored("west-build", WEST, west, { verdict: "2 made-up checks failed" }));
  assert.doesNotMatch(said, /the world ends at/);
  assert.deepEqual(said.match(/^.*FAILS.*$/gm), [`block ${WEST} FAILS ITS OWN CHECKS: 2 made-up checks failed`]);
  const world = JSON.parse(readFileSync(join(out, "world.json"), "utf8"));
  assert.equal(world.grid_cells.length, 32);
  assert.equal(new Set(world.grid_cells).size, 32);
  assert.deepEqual(world.car_starts.map(({ cell }) => cell), [EAST_START, WEST_START]); // from the middle of the land outward
  for (const x of [X, X + 1]) {
    const page = readSubtree(readFileSync(join(out, "tiles", subtreeUri(14, x, Y))));
    for (const [L, i, j] of [16, 17, 18].flatMap((l) => under(l, x, Y))) assert.ok(page.available(L - 14, i - x * 2 ** (L - 14), j - Y * 2 ** (L - 14)));
  }
  // In the west build this tile is open water.
  const ground = [18, 16 * X + 17, 16 * Y + 8];
  const [L, x, y] = ground;
  assert.equal(readTile(readFileSync(join(out, "tiles", contentUri(...ground))), { L, x, y }).meshes()[0].kind, "ground");
});

test("a block whose tiles changed after its build is not joined, nor one built with other assets than the world pins", () => {
  const edited = stored("edited", WEST, west);
  writeFileSync(join(edited, "out/tiles", contentUri(18, 16 * X + 15, 16 * Y + 8)), "edited");
  assert.throws(() => blocksOf([edited]), /Changed file/);
  const { release } = JSON.parse(readFileSync(join(stored("as-built", WEST, west), "complete.json"), "utf8"));
  assert.throws(() => joinAs(join(root, "other-assets"), stored("other", WEST, west, { release: { ...release, assets: COMMIT } })), /pins the assets of/);
});

test("a joined world is packed for publishing, one with failing blocks by the name of its record alone", () => {
  const releases = join(root, "releases");
  const good = join(root, "good"), poor = join(root, "poor");
  joinAs(good, stored("good-west", WEST, west), stored("good-east", EAST, east, { places: "b".repeat(40) }));
  const release = pack(good, releases);
  const manifest = JSON.parse(readFileSync(join(release, "release.json"), "utf8"));
  assert.deepEqual(manifest.joined.map(({ block, key }) => [block, key]), [[WEST, "good-west"], [EAST, "good-east"]]);
  assert.deepEqual(manifest.world, [FIRST.places, "b".repeat(40)]);
  assert.deepEqual(readdirSync(join(release, "assets")), ["materials.json", "trees"]);

  joinAs(poor, stored("poor-west", WEST, west, { verdict: "2 made-up checks failed" }), stored("poor-east", EAST, east));
  assert.throws(() => pack(poor, releases), /1 of 2 blocks fail their own checks/);
  const shown = pack(poor, releases, `--preview=${previewId(poor)}`);
  assert.equal(JSON.parse(readFileSync(join(shown, "release.json"), "utf8")).preview.verdict, "1 of 2 blocks fail their own checks");

  writeFileSync(join(good, "assets/materials.json"), "[]");
  assert.throws(() => pack(good, releases), /Changed file/);
  const record = JSON.parse(readFileSync(join(poor, "complete.json"), "utf8"));
  writeFileSync(join(poor, "complete.json"), JSON.stringify({ ...record, verdict: "" }));
  assert.throws(() => pack(poor, releases), /Changed joined world/);
});

test("the place's sea where no block is given is made by the join, up to the blocks' own sides", () => {
  // The column of cells east of the blocks, the row north of the west one, and a cell far off.
  const sea = [...[0, 1, 2, 3].flatMap((k) => [tileId(16, 4 * X + 8, 4 * Y + k), tileId(16, 4 * X + k, 4 * Y + 4)]), tileId(16, 4 * X + 40, 4 * Y + 40)];
  const builds = new Map([[WEST, build(join(root, "west-sea"), WEST, { sea })], [EAST, build(join(root, "east-sea"), EAST, { sea })]]);
  const { tiles, world, beyond } = joinBlocks(builds);
  assert.equal(world.grid_cells.length, 32 + 9);
  assert.deepEqual([...world.sea_cells].sort(), [...sea].sort());
  assert.deepEqual(beyond, []);
  const made = (id) => tiles.filter((t) => tileId(t.L, t.x, t.y) === id);
  for (const cell of sea) assert.deepEqual(made(cell).map((t) => t.openWater), [true]);
  // Partly sea: a sheet over its cells alone.
  assert.ok(made(tileId(14, X + 2, Y))[0].glb);
});

test("a join names a block of sea that a build draws more than sea in", () => {
  const sea = [0, 1, 2, 3].map((k) => tileId(16, 4 * X + 4, 4 * Y + k));
  assert.throws(() => joinBlocks(new Map([[WEST, build(join(root, "west-shore"), WEST, { sea })]])), new RegExp(`more than sea is drawn in ${EAST}, where no block is given`));
});

test("a join names the sea it makes bare of a bridge the map has, not of a cable", () => {
  const [bridge, cable] = [tileId(16, 4 * X + 40, 4 * Y), tileId(16, 4 * X + 60, 4 * Y)];
  const standing = [{ code: bridge, features: [{ kind: "bridge=yes + highway=primary" }] }, { code: cable, features: [{ kind: "seamark:type=cable_area" }] }];
  const { bare } = joinBlocks(new Map([[WEST, build(join(root, "west-bare"), WEST, { sea: [bridge, cable], standing })], [EAST, east]]));
  assert.deepEqual(bare, [tileId(14, X + 10, Y)]);
});

test("a join refuses builds of other code or data, a build of no block, and a block given twice", () => {
  const first = stored("first", WEST, west);
  assert.throws(() => blocksOf([first, stored("other-code", EAST, east, { harness: "d" })]), new RegExp(`blocks ${WEST} and ${EAST} were built with a different harness: "${COMMIT}" and "d"`));
  assert.throws(() => blocksOf([first, stored("other-data", EAST, east, { data: { files: 1, sha256: "e" } })]), /a different data/);
  assert.throws(() => blocksOf([first, stored("whole", null, east)]), /whole is not the build of a block/);
  assert.throws(() => blocksOf([first, first]), new RegExp(`block ${WEST} is given twice`));
});

test("a join takes blocks of two commits where a block built by both has the same tiles", () => {
  const [older, newer] = [COMMIT, "d".repeat(40)];
  const first = stored("older-west", WEST, west), last = stored("newer-east", EAST, east, { harness: newer });
  const { builds, record } = blocksOf([first, stored("newer-west", WEST, west, { harness: newer }), last]);
  assert.deepEqual([...builds], [[WEST, join(first, "out")], [EAST, join(last, "out")]]);
  assert.deepEqual([record.harness, record.alike, record.joined.length], [older, [{ block: WEST, builds: [{ harness: older, key: "older-west" }, { harness: newer, key: "newer-west" }] }], 2]);
  assert.throws(() => blocksOf([first, stored("failing-west", WEST, west, { harness: newer, verdict: "made up" }), last]), /does not build it alike: .*its verdict differ/);
  assert.equal(blocksOf([first]).record.alike, undefined);
  const other = build(join(root, "other-west"), WEST, { inside: 1 });
  const release = { ...JSON.parse(readFileSync(join(first, "complete.json"), "utf8")).release, files: { assets: {}, tiles: inventory(join(other, "tiles")) } };
  const { assets } = JSON.parse(readFileSync(join(first, "complete.json"), "utf8")).release.files;
  const changed = stored("changed-west", WEST, other, { harness: newer, release: { ...release, files: { ...release.files, assets } } });
  assert.throws(() => blocksOf([first, changed, last]), new RegExp(`block ${WEST} is given twice, and the code of ${older} and of ${newer} does not build it alike: [1-9][0-9]* tile files differ`));
});

test("a join takes blocks built before and after an edit to a building only one of them holds, and refuses it when both do", () => {
  const building = (cell, sha256) => ({ onLand: { "made-up/buildings/w1": { cells: [cell], sha256 } } });
  const [inner, border] = [tileId(16, 4 * X + 1, 4 * Y), tileId(16, 4 * X + 3, 4 * Y)];
  const pair = (name, mine, theirs) => [stored(`${name}-west`, WEST, west, mine), stored(`${name}-east`, EAST, east, theirs)];
  assert.equal(blocksOf(pair("apart", building(inner, "new"), {})).builds.size, 2);
  assert.equal(blocksOf(pair("same", building(border, "new"), building(border, "new"))).builds.size, 2);
  assert.throws(() => blocksOf(pair("edited", building(border, "new"), building(border, "old"))), /were built with different files in made-up.buildings.w1: build the older one again/);
  assert.throws(() => blocksOf(pair("removed", {}, building(border, "old"))), /different files in made-up.buildings.w1/);
});

test("a join takes blocks built before a change to the land in cells they do not hold, and names those to build again", () => {
  const at = (x, y) => tileId(16, 4 * X + x, 4 * Y + y);
  const tunnel = (cell, text) => ({ [`${PLACE}/world/${cell}/structures/tunnel/structure.json`]: text });
  // The west build holds its own four columns and the east one's first; the east build its own and the west's last.
  const inWest = at(1, 0), inBoth = [at(3, 0), at(4, 0)];
  const older = (name) => [stored(`land-${name}-west`, WEST, west), stored(`land-${name}-east`, EAST, east)];
  const rebuilt = (name, which, now) => blocksOf([[WEST, west], [EAST, east]].map(([block, out]) => stored(`land-${name}-${block === WEST ? "west" : "east"}`, block, out, which.includes(block) ? now : {})));
  const again = (...blocks) => new RegExp(`Build again ${blocks.join(", ")}: .*structures/tunnel`);

  let now = committed(tunnel(inWest, "a tunnel"));
  assert.throws(() => blocksOf(older("none-built")), again(WEST));
  const { record } = rebuilt("one", [WEST], now);
  assert.deepEqual(record.joined.map(({ block, places }) => [block, places]), [[WEST, now.places], [EAST, FIRST.places]]);
  assert.equal(record.land, now.places);
  // Changed once more, and then gone: what was built from the change before is too old as well.
  const before = now;
  now = committed(tunnel(inWest, "a longer tunnel"));
  assert.throws(() => rebuilt("changed", [WEST], before), again(WEST));
  now = committed(tunnel(inWest, null));
  assert.throws(() => rebuilt("gone", [WEST], before), again(WEST));
  assert.equal(blocksOf(older("as-before")).builds.size, 2);
  // The place's sea is read from the first block: one that knows the land of now.
  const late = blocksOf([stored("land-late-west", WEST, west), stored("land-late-east", EAST, east, committed(tunnel(at(6, 0), "a tunnel")))]);
  assert.deepEqual([...late.builds.keys()], [EAST, WEST]);
  committed(tunnel(at(6, 0), null));

  for (const cell of inBoth) {
    now = committed(tunnel(cell, "a tunnel"));
    assert.throws(() => rebuilt(`border-${cell.replaceAll("/", "-")}`, [WEST], now), again(EAST));
    assert.equal(rebuilt(`both-${cell.replaceAll("/", "-")}`, [WEST, EAST], now).builds.size, 2);
    committed(tunnel(cell, null));
  }

  // In cells no block given holds it would be missing, and the record would say it is there.
  now = committed(tunnel(at(40, 0), "a tunnel"));
  assert.throws(() => rebuilt("nowhere", [WEST], now), /no block given holds the cells of .*structures.tunnel/);
  committed(tunnel(at(40, 0), null));

  // In a square of several cells its coverage says which.
  const wide = `${PLACE}/world/${tileId(15, 2 * X, 2 * Y)}/decks/w1`;
  committed({ [`${wide}/profile.json`]: "{}", [`${wide}/coverage.json`]: JSON.stringify([at(1, 1), at(0, 1)]) });
  assert.throws(() => blocksOf(older("wide")), new RegExp(`Build again ${WEST}: .*decks/w1`));
  assert.throws(() => committed({ [`${wide}/coverage.json`]: null }), /decks.w1: no coverage.json/);
  committed({ [`${wide}/profile.json`]: null });

  // Any other file of the place is every block's.
  now = committed({ [`${PLACE}/world/catalog.json`]: "[]" });
  assert.throws(() => rebuilt("everywhere", [WEST], now), new RegExp(`block ${EAST} was built with another ${PLACE}/world/catalog.json, which is every block's`));
  committed({ [`${PLACE}/world/catalog.json`]: "{}" });
  // A record that does not tell the truth about its commit.
  assert.throws(() => blocksOf([stored("untrue", WEST, west, { shared: "f".repeat(64) })]), new RegExp(`block ${WEST}: its record .* not .* at ${FIRST.places}`));
});

test("a block's build holds its own cells and the place's cells round it", () => {
  const cells = (x0, y0, wide, high) => Array.from({ length: wide * high }, (_, i) => tileId(16, x0 + (i % wide), y0 + Math.floor(i / wide)));
  const everywhere = new Set(cells(4 * X - 4, 4 * Y - 4, 16, 12));
  assert.deepEqual(blockCells(WEST, everywhere, lattice), cells(4 * X - 1, 4 * Y - 1, 6, 6));
  // The place ends at the block's west side.
  assert.deepEqual(blockCells(WEST, new Set(cells(4 * X, 4 * Y - 4, 12, 12)), lattice), cells(4 * X, 4 * Y - 1, 5, 6));
  assert.throws(() => blockCells(tileId(14, X + 9, Y), everywhere, lattice), /none of its cells is one of the place's/);
  assert.throws(() => blockCells(WEST_START, everywhere, lattice), /a block is a grid tile of level 14/);
});

test("a join refuses a step between two blocks, from ground to ground and from ground to open water", () => {
  const side = (row) => new RegExp(`${tileId(18, 16 * X + 15, 16 * Y + row)} east / ${tileId(18, 16 * X + 16, 16 * Y + row)}: .* gap 15 mm`);
  for (const row of [8, 9]) {
    assert.throws(() => joinBlocks(eastAs({ height: WATER + 0.015, row })), side(row));
    assert.throws(() => joinBlocks(eastAs({ hump: 0.015, row })), side(row));
  }
  joinBlocks(eastAs({ hump: 0.005 }));
});

test("a join refuses a point only one of two blocks has on their side, however near the other's line: at a shore a line between two points can hide a drop", () => {
  assert.throws(() => joinBlocks(eastAs({ hump: null })), /1 point without a partner, gap 0 mm/);
});

test("a join lets the far ground of two blocks step by no more than its level keeps to its surface", () => {
  joinBlocks(eastAs({ far: WATER + 0.9 }));
  assert.throws(() => joinBlocks(eastAs({ far: WATER + 1.1 })), new RegExp(`${WEST} east / ${EAST}: .* gap 1100 mm`));
});

test("a step inside a block is refused however small", () => {
  assert.throws(() => joinBlocks(eastAs({ inside: 0.005 })), /gap 5 mm/);
});

test("a join refuses what is drawn over the ground on one side only: a deck that ends where the blocks meet", () => {
  assert.throws(() => joinBlocks(eastAs({ deck: 5 })), new RegExp(`blocks ${WEST} and ${EAST} draw ${tileId(18, 16 * X + 16, 16 * Y + 8)} differently`));
});

test("ground a neighbour's tile has otherwise counts next to the block, not on the tile's far side", () => {
  const joined = (name, besideRise) => joinBlocks(new Map([[WEST, build(join(root, name), WEST, { besideRise })], [EAST, east]]));
  joined("west-far", [0, 0.12]);
  assert.throws(() => joined("west-near", [0.1, 0]), /differently, where they meet/);
  // The tiles on each side of a block: at a spot 5 m east and 5 m south of the tile's north-west corner.
  const near = (x, y) => halfNextTo(WEST, { L: 18, x: 16 * X + x, y: 16 * Y + y })([5, 0, 5]);
  assert.deepEqual({ east: near(16, 8), west: near(-1, 8), south: near(8, -1), north: near(8, 16), corner: near(16, 16), mine: near(8, 8) }, { east: true, west: false, south: true, north: false, corner: false, mine: true });
});

test("two drawings of a tile that differ in their water are not near each other", () => {
  const tile = { L: 18, x: 16 * X, y: 16 * Y };
  const drawn = (more) => flat(tile.L, tile.x, tile.y, WATER, 0, more);
  const water = (n) => ({ water_mask: new Uint8Array(256 ** 2).fill(255, 0, n) });
  assert.equal(tileApart(tile, drawn(water(9)), drawn(water(9))).ground, 0);
  assert.equal(tileApart(tile, drawn(water(9)), drawn(water(99))).ground, Infinity);
  assert.equal(tileApart(tile, drawn(water(9)), drawn({})).ground, Infinity);
});

test("a street object is as far apart as the heights it stands at, on the ground that counts", () => {
  const tile = { L: 18, x: 16 * X, y: 16 * Y };
  const drawn = (height, more = {}) => flat(tile.L, tile.x, tile.y, WATER, 0, { objects: [{ kind: 0, variant: 0, model: 0, flags: 0, heading: 0, scale: 1, at: [5, height, -5], ...more }] });
  assert.ok(Math.abs(tileApart(tile, drawn(20), drawn(20.01)).ground - 0.01) < 1e-9);
  assert.equal(tileApart(tile, drawn(20), drawn(20, { heading: 9 })).ground, Infinity);
  assert.equal(tileApart(tile, drawn(20), flat(tile.L, tile.x, tile.y, WATER)).ground, Infinity);
  const nowhere = () => false;
  assert.equal(tileApart(tile, drawn(20), drawn(25), nowhere).ground, 0);
  assert.equal(tileApart(tile, drawn(20), drawn(20, { heading: 9 }), nowhere).ground, Infinity);
  assert.equal(tileApart(tile, drawn(20), flat(tile.L, tile.x, tile.y, WATER), nowhere).ground, Infinity);
});

test("a join takes a neighbour's ground drawn as near as two T0 tiles of one surface may lie, and a bridge as near as one, and refuses either farther off", () => {
  const withDeck = build(join(root, "west-deck"), WEST, { besideDeck: 5 });
  const deck = (height) => joinBlocks(new Map([[WEST, withDeck], ...[...eastAs({ deck: height })].slice(1)]));
  deck(5.02);
  assert.throws(() => deck(5.05), /differently, where they meet/);
  const ground = (name, up) => joinBlocks(new Map([[WEST, build(join(root, name), WEST, { besideRise: [up, 0] })], [EAST, east]]));
  ground("west-6cm", 0.06);
  assert.throws(() => ground("west-8cm", 0.08), /differently, where they meet/);
});

test("a join refuses builds of two origins", () => {
  assert.throws(() => joinBlocks(eastAs({ lon: 1 })), /different coordinate_system/);
});

test("a join refuses a block built without the cells beside it", () => {
  assert.throws(() => joinBlocks(eastAs({ ring: false, starts: [EAST_START] })), /was built without the cells .* beside it/);
});

test("a join refuses a cell only the neighbour's build holds", () => {
  const short = join(root, "short");
  cpSync(east, short, { recursive: true });
  const world = JSON.parse(readFileSync(join(short, "world.json"), "utf8"));
  writeFileSync(join(short, "world.json"), JSON.stringify({ ...world, grid_cells: world.grid_cells.filter((cell) => cell !== EAST_START) }));
  assert.throws(() => joinBlocks(new Map([[WEST, west], [EAST, short]])), new RegExp(`cells ${EAST_START}: in the build of block ${WEST}`));
});

test("a join names the blocks a build reaches into and that were not given", () => {
  assert.deepEqual(joinBlocks(new Map([[WEST, west]])).beyond, [EAST]);
});

test("a join refuses tiles of another format", () => {
  const old = join(root, "old");
  cpSync(east, old, { recursive: true });
  const file = join(old, "tiles", "tileset.json");
  const tileset = JSON.parse(readFileSync(file, "utf8"));
  tileset.metadata.properties.format_version -= 1;
  writeFileSync(file, JSON.stringify(tileset));
  assert.throws(() => joinBlocks(new Map([[EAST, old]])), new RegExp(`block ${EAST}: its tiles are format`));
});

test("a join refuses a world with no start in it", () => {
  assert.throws(() => joinBlocks(new Map([[EAST, build(join(root, "no-start"), EAST, { starts: [WEST_START] })]])), /none of these blocks has a road the car may start on/);
});
