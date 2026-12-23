// Pier coverage, support and structural geometry on a synthetic survey.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

import { centroid, pointInRing, signedRingArea } from "../pipeline/lib/geometry.mjs";
import { createProjection } from "../pipeline/lib/projection.mjs";
import { CELLS, PIER, writeSeaPlace } from "./fixtures/sea-place.mjs";
import { temporaryDir } from "./helpers.mjs";
import { treeTiles } from "./reader.mjs";
import { readGenerated } from "../pipeline/lib/world-tree.mjs";
import { SYNTHETIC_COMPOUND, gpsTimeOf, scenePoints, toSource, writeLas } from "./fixtures/point-cloud.mjs";
import { FLOWN, SURVEY } from "./fixtures/roof-place.mjs";
import { ORIGIN } from "./fixtures/sea-place.mjs";
import { buildSlice, writeSliceSynthetic } from "./fixtures/slice-synthetic.mjs";

const DERIVE = fileURLToPath(new URL("../pipeline/derive-heights.mjs", import.meta.url));
const run = (args) => new Promise((done) => {
  execFile(process.execPath, args, { maxBuffer: 64 * 2 ** 20 }, (error, stdout, stderr) => done({ code: error ? error.code : 0, output: `${stdout}${stderr}` }));
});

// Every tile level's buildings of a build, read from its world tree: [{ level (T), id, rings (plan [x, y]) }].
const buildingsAtAllLevels = (dir) => [0, 1, 2, 3, 4].flatMap((level) => treeTiles(dir, { T: level, projection: createProjection(ORIGIN) }).flatMap((t) => t.buildings.map((b) => ({ level, id: t.id, rings: b.rings.map((ring) => ring.map(([x, z]) => [x, -z])) }))));
// The levels at which some building's outline holds a plan point.
const levelsHolding = (buildings, point) => [...new Set(buildings.filter((b) => b.rings.some((ring) => pointInRing(point, ring))).map((b) => b.level))].sort();

test("the roof-derive program (pipeline/derive-heights.mjs) reads the land: the building on the pier is measured", { timeout: 300_000 }, async () => {
  const dir = temporaryDir();
  const place = writeSeaPlace(join(dir, "place"), { layout: "pier" });
  const root = join(dir, "world");
  mkdirSync(root, { recursive: true });
  mkdirSync(join(root, "selections", "sea-pier"),{recursive:true});
  writeFileSync(join(root, "selections", "sea-pier", "frame.json"), `${JSON.stringify({ format: "world-harness/world-frame", version: 1, place: "sea-pier", origin: ORIGIN, note: "synthetic" })}\n`);
  // The building on the pier: a flat roof 8 m over the deck, the deck round it.
  const gps = gpsTimeOf(FLOWN);
  const projection = createProjection(ORIGIN);
  const points = join(dir, "points");
  mkdirSync(points, { recursive: true });
  // Its ground returns kept off the deck's south edge (y 95), where the
  // terrain reads the water beside it.
  const scene = scenePoints([{ box: PIER.building.rect, lowest: PIER.main.deck, roof: () => 8 }], () => PIER.main.deck, gps).filter((q) => q.cls !== 2 || q.north > 99);
  writeLas(join(points, "tile.las"), toSource(scene, projection, SYNTHETIC_COMPOUND), { wkt: SYNTHETIC_COMPOUND });
  writeFileSync(join(dir, "survey.json"), JSON.stringify(SURVEY));
  // The fetch's record beside the place file: the terrain's vertical datum.
  writeFileSync(join(dirname(place), "sources.json"), JSON.stringify({ terrain: { vertical_datum: "NAVD88" } }));
  const derived = await run([DERIVE, place, points, `--survey=${join(dir, "survey.json")}`, `--world=${root}`]);
  assert.equal(derived.code, 0, derived.output);
  const files = readdirSync(root, { recursive: true }).filter((f) => f.endsWith("roof-heights.json"));
  const measured = files.flatMap((f) => readGenerated(join(root, f)).buildings.map((b) => b.source_key));
  assert.ok(measured.includes(`w${PIER.building.id}`), `${derived.output}\nmeasured: ${measured}`);
});

test("on the synthetic place with a water level over its lower part, a building whose ground is water is drawn at no level, one on land at all five", async () => {
  const dir = temporaryDir();
  const place = writeSliceSynthetic(join(dir, "place"), { settings: { water_level_m: 55 } });
  const out = join(dir, "out");
  const done = await buildSlice(place, out);
  assert.equal(done.code, 0, done.output.slice(-3000));
  const todo = JSON.parse(readFileSync(join(out, "todo.json"), "utf8"));
  assert.ok(todo.buildings_over_water.length > 0);
  const all = buildingsAtAllLevels(out);
  for (const over of todo.buildings_over_water) assert.deepEqual(levelsHolding(all, [over.at[0], -over.at[1]]), [], over.key);
  // A building drawn at level 0, the largest: held at every level.
  const ring = all.filter((b) => b.level === 0).map((b) => b.rings[0]).sort((a, b) => Math.abs(signedRingArea(b)) - Math.abs(signedRingArea(a)))[0];
  assert.deepEqual(levelsHolding(all, centroid([[ring]])), [0, 1, 2, 3, 4]);
});

test("fixed and floating pier buildings meet their slabs at every detail level", { timeout: 300_000 }, async () => {
  const dir = temporaryDir();
  const place = writeSeaPlace(join(dir, "place"), { layout: "pier" });
  const out = join(dir, "out");
  const bake = await run([fileURLToPath(new URL("../pipeline/build-slice.mjs", import.meta.url)), place, out, "--start=" + CELLS.SW]);
  assert.equal(bake.code, 0, bake.output.slice(-1500));
  for (let T = 0; T <= 4; T++) {
    const tiles = treeTiles(out, { T, projection: createProjection(ORIGIN) });
    for (const [feature, top] of [[PIER.building, 3], [PIER.offDeck, 3], [PIER.floatingShed, -0.4]]) {
      const [a,b,c,d] = feature.rect;
      const center = [(a+c)/2, -(b+d)/2];
      const building = tiles.flatMap(t => t.buildings).find(box => pointInRing(center, box.rings[0]));
      assert.ok(tiles.some(t => t.decks.some(deck => Math.abs(deck.top_m - top) < 0.01)));
      assert.ok(building && Math.abs(building.base_m - top) < 0.01, `T${T} building ${feature.id} at ${building?.base_m} should meet ${top}`);
    }
  }
});

test("a baked gangway follows the floating dock at every level", {timeout: 300_000}, async () => {
  const dir = temporaryDir();
  const place = writeSeaPlace(join(dir, "place"), {layout: "pier",
    fields: {water_level_m: 0.969, survey_water_level_m: -1},
    ways: [{id: 901, points: [[250,135],[250,160]], tags: {highway:"footway", bridge:"yes"}}]});
  const out = join(dir, "out");
  const bake = await run([fileURLToPath(new URL("../pipeline/build-slice.mjs", import.meta.url)), place, out, "--start=" + CELLS.SW]);
  assert.equal(bake.code, 0, bake.output.slice(-1600));
  const world = JSON.parse(readFileSync(join(out, "tiles", "tileset.json"))).metadata.properties;
  assert.equal(world.water_level_m, 0.969);
  const todo = JSON.parse(readFileSync(join(out, "todo.json")));
  assert.deepEqual(todo.decks.decks.find(d => d.key === "w901").lists.gangway.landings.map(l => l.height_m), [3,1.569]);
  for (let T=0; T<=4; T++) {
    const decks = treeTiles(out, { T, projection:createProjection(ORIGIN) }).flatMap(t => t.decks);
    const pts = decks.flatMap(d => d.triangles.flatMap(t => t.points)).filter(([x,y,z]) =>
      Math.abs(x-250)<1.1 && z < -135.1 && z > -159.9);
    assert.ok(pts.some(([,y,z]) => Math.abs(y - (3+(z+135)*1.431/25)) < 0.025), "sloped deck missing at T"+T);
  }
});
