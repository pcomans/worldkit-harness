// A block is solved from its own part of the place: a build of --block takes
// in its cells and the ring round them, and nothing past it. A made-up strip of
// land thirteen cells long, a street and a house in every cell, no two streets
// joined.

import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

import { lineDigest } from "../pipeline/lib/decks.mjs";
import { joinBlocks } from "../pipeline/lib/join-blocks.mjs";
import { readOsmFeatures } from "../pipeline/lib/osm.mjs";
import { createProjection } from "../pipeline/lib/projection.mjs";
import { lineLat, lineLon } from "../pipeline/lib/quad-grid.mjs";
import { squareOfPoints } from "../pipeline/lib/world-tree.mjs";
import { markMadeUp } from "./fixtures/made-up.mjs";
import { writeTerrain } from "./fixtures/synthetic/terrain.mjs";
import { temporaryDir } from "./helpers.mjs";

const BUILD = fileURLToPath(new URL("../pipeline/build-slice.mjs", import.meta.url));
const [X, Y] = [54612, 47442]; // the west cell, in the west column of its block
const ORIGIN = { lon: lineLon(16, X + 4), lat: lineLat(16, Y) };
const projection = createProjection(ORIGIN);
const lonLat = (p) => projection.toLonLat(p).map((v) => Number(v.toFixed(7)));
const [WEST] = projection.toPlan([lineLon(16, X), ORIGIN.lat]);
const WIDTH = -WEST / 4;
const CELLS = 13;
const blockOf = (k) => `14/${(X >> 2) + k}/${Y >> 2}`;

function writePlace(dir, { extra = [], ground = () => 0, water = "none", footpaths, heights } = {}) {
  mkdirSync(dir, { recursive: true });
  const east = WEST + CELLS * WIDTH;
  const outline = [[WEST + 5, 15], [east - 5, 15], [east - 5, 200], [WEST + 5, 200]].map(lonLat);
  writeFileSync(join(dir, "place.json"), JSON.stringify({
    id: "block-cut", display_name: "Made-up strip", origin: ORIGIN, clip_polygon: outline,
    osm: "place.osm", terrain: "terrain.tif", terrain_grid_m: 2, water_level_m: water, ...(heights ? { world: "world" } : {}),
  }));
  markMadeUp(dir, "tests/block-cut.test.mjs");
  const nodes = [];
  const way = (id, points, tags, closed) => {
    const refs = points.map((p) => { const [lon, lat] = lonLat(p); nodes.push(`  <node id="${nodes.length + 1}" lat="${lat}" lon="${lon}"/>`); return nodes.length; });
    if (closed) refs.push(refs[0]);
    return [`  <way id="${id}">`, ...refs.map((ref) => `    <nd ref="${ref}"/>`), ...Object.entries(tags).map(([k, v]) => `    <tag k="${k}" v="${v}"/>`), "  </way>"].join("\n");
  };
  const each = (make) => Array.from({ length: CELLS }, (_, k) => make(k, WEST + k * WIDTH));
  const ways = [
    ...each((k, x) => way(k + 1, [[x + 30, 80], [x + WIDTH - 30, 80]], { highway: k >> 2 === footpaths ? "footway" : "residential" })),
    ...each((k, x) => way(k + 101, [[x + 60, 120], [x + 80, 120], [x + 80, 140], [x + 60, 140]], { building: "yes", height: "9", "roof:shape": "gabled" }, true)), // a flat roof is finished by the join, not by a block's build
    ...extra.map(([points, tags], k) => way(k + 201, points, tags)),
  ];
  writeFileSync(join(dir, "place.osm"), ['<?xml version="1.0" encoding="UTF-8"?>', '<osm version="0.6" generator="hand-written">', ...nodes, ...ways, "</osm>", ""].join("\n"));
  const [lon, lat] = projection.toLonLat([(WEST + east) / 2, 140]);
  writeTerrain(join(dir, "terrain.tif"), (e, n) => 20 + 0.01 * e + 0.005 * n + ground(e + (WEST + east) / 2, n + 140), { origin: { lon, lat }, extent: { halfEastM: (east - WEST) / 2 + 60, halfNorthM: 220, pixelM: 4 } });
  if (heights) { // (share of its length) => m: the hand profile of the first extra way, a bridge
    const line = readOsmFeatures(join(dir, "place.osm"), projection).find((f) => f.source_key === "w201").line;
    const length = Math.hypot(line.at(-1)[0] - line[0][0], line.at(-1)[1] - line[0][1]), last = Math.floor(length / 2);
    const stations = Array.from({ length: last + 1 }, (_, k) => (k === last ? Number(length.toFixed(3)) : 2 * k)).map((m) => [m, heights(m / length), "guess", "made up"]);
    const frame = { format: "world-harness/world-frame", version: 1, origin: ORIGIN };
    for (const [folder, files] of [
      ["selections/block-cut", { "frame.json": { ...frame, place: "block-cut" } }],
      [`${squareOfPoints(projection, line)}/decks/w201`, { "frame.json": frame, "profile.json": { format: "world-harness/deck-profile", version: 1, way: "w201", line_digest: lineDigest(line), sources: ["made up"], stations } }],
    ]) {
      mkdirSync(join(dir, "world", folder), { recursive: true });
      for (const [name, body] of Object.entries(files)) writeFileSync(join(dir, "world", folder, name), JSON.stringify(body));
    }
  }
  return join(dir, "place.json");
}

const root = temporaryDir();
/** A build of the made-up place, or of its k-th block alone: how many road sections it solved, and the tiles of that block's own cells. */
const build = (name, k, args, made) => new Promise((done) => {
  const dir = join(root, name);
  const place = writePlace(join(dir, "input"), made);
  const env = { ...process.env, WK_CACHE_ROOT: join(dir, "cache"), WK_CACHE_REMOTE: "", WK_PUBLIC_BUILD_CACHE: "off" };
  execFile(process.execPath, [BUILD, place, join(dir, "out"), "--grade", ...args], { cwd: dir, env, maxBuffer: 64 * 2 ** 20 }, (error, stdout, stderr) => {
    assert.equal(error, null, `${name}: ${stdout.slice(-1500)}${stderr.slice(-1500)}`);
    const tiles = join(dir, "out", "tiles");
    const mine = readdirSync(tiles, { recursive: true }).filter((file) => {
      const [, L, x] = /[/\\](1[678])[/\\](\d+)[/\\]\d+\.glb$/.exec(file)?.map(Number) ?? [];
      return L && x >> (L - 14) === (X >> 2) + k;
    });
    const { car_starts } = JSON.parse(readFileSync(join(dir, "out", "world.json"), "utf8"));
    done({ out: join(dir, "out"), car_starts, sections: Number(/^road sections: (\d+) solved/m.exec(stdout)[1]), tiles: Object.fromEntries(mine.map((file) => [file, readFileSync(join(tiles, file)).toString("base64")])) });
  });
});
const same = (block, whole) => {
  assert.ok(Object.keys(whole.tiles).length >= 4 * 5);
  assert.deepEqual(Object.keys(block.tiles).sort(), Object.keys(whole.tiles).sort());
  assert.deepEqual(Object.keys(whole.tiles).filter((file) => whole.tiles[file] !== block.tiles[file]), []);
};

test("a block solves the roads of its cells and the ring, no others, and draws its cells as the whole place does", { timeout: 300_000 }, async () => {
  const [whole, block] = await Promise.all([build("whole", 0, []), build("block", 0, [`--block=${blockOf(0)}`])]);
  // Five of the thirteen streets: its four cells' and the ring's. (A street may be cut into two sections.)
  assert.ok(whole.sections >= CELLS && block.sections >= 5 && block.sections * CELLS <= whole.sections * 6, `${block.sections} sections of the place's ${whole.sections}`);
  same(block, whole);
});

test("what runs past a block's ring is drawn in it as in the whole place: a street with no point inside, a dry pit below the sea's level", { timeout: 300_000 }, async () => {
  // The second block: the street's two points and both ends of the pit lie past its ring.
  const made = {
    water: 0,
    extra: [[[[WEST + 20, 40], [WEST + CELLS * WIDTH - 20, 40]], { highway: "residential" }]],
    // Bumps under the street, for the fit to grade; the pit 60 m wide, clear of the outline.
    ground: (e, n) => 1.5 * Math.exp(-((((e - WEST) % 120 - 60) / 6) ** 2) - ((n - 40) / 12) ** 2) - (n > 150 && n < 185 && e > WEST + 60 && e < WEST + (CELLS - 1) * WIDTH ? 40 : 0),
  };
  const [whole, block] = await Promise.all([build("whole-past", 1, [], made), build("block-past", 1, [`--block=${blockOf(1)}`], made)]);
  same(block, whole);
});

test("a block with no road for the car is built, with no start: nobody has to know which blocks have one", { timeout: 300_000 }, async () => {
  const { car_starts, tiles } = await build("block-roadless", 1, [`--block=${blockOf(1)}`], { footpaths: 1 });
  assert.deepEqual(car_starts, []);
  assert.ok(Object.keys(tiles).length >= 4 * 5);
});

test("a bridge's new heights change the blocks that hold it; what a bridge joined to it carries farther, the join refuses until that block is built again", { timeout: 300_000 }, async () => {
  // The bridge with the profile lies in the second block's second cell, which the third block does not hold.
  const from = WEST + 5.3 * WIDTH, bridge = { highway: "residential", bridge: "yes", layer: "1" };
  const alone = [[[[from, 40], [from + 80, 40]], bridge]];
  const joined = [...alone, [[[from + 80, 40], [WEST + 10.3 * WIDTH, 40]], bridge]];
  const raised = (rise) => (share) => Number((30 + rise * share).toFixed(3));
  const at = (name, k, extra, rise) => build(`${name}-${k}-${rise}`, k, [`--block=${blockOf(k)}`], { extra, heights: raised(rise) });
  const join2 = (second, third) => joinBlocks(new Map([[blockOf(1), second.out], [blockOf(2), third.out]])).tiles.length;

  const [older, second, third] = await Promise.all([at("alone", 2, alone, 0), at("alone", 1, alone, 4), at("alone", 2, alone, 4)]);
  same(older, third);
  assert.ok(join2(second, older) > 0);

  const [before, first, after] = await Promise.all([at("joined", 2, joined, 0), at("joined", 1, joined, 4), at("joined", 2, joined, 4)]);
  assert.notDeepEqual(before.tiles, after.tiles);
  assert.throws(() => join2(first, before), new RegExp(`blocks ${blockOf(1)} and ${blockOf(2)} draw .* differently, where they meet`));
  assert.ok(join2(first, after) > 0);
});
