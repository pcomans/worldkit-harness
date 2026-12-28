// The place's fire hydrants end to end (docs/CHUNK_FORMAT.md, Hydrants): the
// made-up street objects place (tests/fixtures/objects-place.mjs), whose map
// has six, and a made-up inventory as tools/fetch-hydrants.mjs writes it;
// the derive step writes the list into a world tree; the build draws each
// once, at its curb, as its network's look.

import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

import { hydrantPoints, mergeHydrants, validateTops } from "../pipeline/lib/derive-hydrants.mjs";
import { HYDRANT_READERS, readHydrantInventory } from "../pipeline/lib/hydrant-inventory.mjs";
import { createProjection } from "../pipeline/lib/projection.mjs";
import { EAST_CELL, ORIGIN, writeObjectsPlace } from "./fixtures/objects-place.mjs";
import { temporaryDir } from "./helpers.mjs";

const script = (name) => fileURLToPath(new URL(`../pipeline/${name}.mjs`, import.meta.url));
const run = (name, args) => new Promise((done) => {
  execFile(process.execPath, [script(name), ...args], { maxBuffer: 64 * 2 ** 20 }, (error, stdout, stderr) => done({ code: error ? error.code : 0, output: `${stdout}${stderr}` }));
});
const projection = createProjection(ORIGIN);
// To 5 cm: the map file holds its nodes to about one.
const round = (v) => Math.round(v * 20) / 20 + 0;
const READER = "sfdem-hydrants";
const high = (id, at, layer = "W_FireHydrant") => ({ objectid: id, layer, hydrant_id: ` ${id}`, at: projection.toLonLat(at) });
const low = (id, at, comments = null) => ({ objectid_12: id, comments, at: projection.toLonLat(at) });
const inventoryOf = (three, four) => JSON.stringify({ service: HYDRANT_READERS[READER].service, layers: { 3: three, 4: four } });
// The ground is 25 m high at n115 and 21 m at hp-12.
const TOPS = { evidence: "made up", zones: [{ top: "red", above_m: 23 }, { top: "blue" }] };

test("hydrants end to end: the map's and an inventory's joined into the world tree, each drawn once at its curb, the high-pressure ones with their tops", { timeout: 900_000 }, async () => {
  const dir = temporaryDir();
  const place = writeObjectsPlace(dir), world = join(dir, "world");
  mkdirSync(join(world, "selections", "objects-test"), { recursive: true });
  writeFileSync(join(world, "selections", "objects-test", "frame.json"), `${JSON.stringify({ format: "world-harness/world-frame", version: 1, place: "objects-test", origin: ORIGIN, note: "made up" })}\n`);
  const [inventory, tops] = [join(dir, "inventory.json"), join(dir, "tops.json")];
  // hp-11 is n115, 3 m off; the map has no hp-12; lp-1 is n116, 4 m off; the map has no lp-2, which stands 6 m from its curb.
  writeFileSync(inventory, inventoryOf(
    [high(11, [50, 67]), high(12, [-10, 55]), high(13, [10, 55], "W_abandoned")],
    [low(1, [80, 69]), low(2, [20, 70]), low(3, [20.5, 70]), low(4, [25, 55], "IN HOUSE"), low(5, [300, 54])],
  ));
  writeFileSync(tops, JSON.stringify(TOPS));
  const derived = await run("derive-hydrants", [place, `--world=${world}`, `--inventory=${inventory}`, `--reader=${READER}`, `--tops=${tops}`]);
  assert.equal(derived.code, 0, derived.output);
  assert.match(derived.output, /hydrants: 8 \(6 from the map, 4 inventory records on the place's land, 2 of them the same\); 2 high pressure \(1 blue, 1 red, 0 black\), 2 low; left out of the inventory: 1 abandoned, 1 in_house, 1 twice/u);
  const files = readdirSync(world, { recursive: true }).filter((f) => f.endsWith("hydrants.json"));
  const { sources } = JSON.parse(readFileSync(join(world, files[0]), "utf8"));
  assert.deepEqual([sources.tops, sources.inventory.licence], [TOPS, HYDRANT_READERS[READER].source.licence]);

  const out = join(dir, "out");
  const built = await run("build-slice", [place, out, `--world=${world}`, `--start=${EAST_CELL}`, "--grade"]);
  assert.equal(built.code, 0, built.output);
  const todo = JSON.parse(readFileSync(join(out, "todo.json"), "utf8"));
  const drawn = Object.fromEntries(todo.objects.filter((o) => o.kind === "fire_hydrant").map((o) => [o.id, [o.variant, round(o.position[0]), round(-o.position[2]), Math.round(o.heading_deg)]]));
  assert.deepEqual(drawn, {
    "inventory:hp-12": ["high_blue", -10, 56.45, 0], "inventory:lp-2": ["white", 20, 63.55, 180],
    n105: ["white", 0, 56.45, 0], n115: ["high_red", 50, 63.55, 180], n116: ["ochre", 80, 63.55, 180], n121: ["white", -70, 25, 0],
  });
  assert.deepEqual(todo.objects.find((o) => o.id === "n115").hydrant, { pressure: "high", top: "red", top_from: "zone", position_from: "map", inventory_id: "hp-11" });
  assert.equal(todo.hydrant_list.entries, 8);
});

const mapped = (key, plan, tags = {}) => ({ key, plan, at: projection.toLonLat(plan), tags });
const record = (id, plan, pressure, within = 10) => ({ id, plan, at: projection.toLonLat(plan), pressure, within_m: within });
const merge = (m, r, tops = TOPS, height = 0) => mergeHydrants(m, r, tops, () => height).hydrants.map((h) => [h.source_key, h.inventory_id, h.pressure, h.top, h.top_from]);

test("one mapped hydrant and one record make one hydrant, the nearest pairs first; the map's own top wins over the zone's", () => {
  // Both networks at one corner: each mapped one takes the record nearest to it, not the first.
  assert.deepEqual(merge([mapped("n1", [0, 0]), mapped("n2", [5, 0])], [record("a", [4, 0], "low"), record("b", [1, 0], "high")]),
    [["n1", "b", "high", "blue", "zone"], ["n2", "a", "low", null, null]]);
  // Two records beside one mapped one: the farther is another hydrant. Past within_m: two.
  assert.deepEqual(merge([mapped("n1", [0, 0])], [record("a", [4, 0], "low"), record("b", [1, 0], "low")]).map(([key]) => key), ["inventory:a", "n1"]);
  assert.equal(merge([mapped("n1", [0, 0])], [record("a", [11, 0], "low")]).length, 2);
  assert.deepEqual(merge([mapped("n1", [0, 0], { "bonnet:colour": "black" })], [record("a", [1, 0], "high")], null), [["n1", "a", "high", "black", "map:bonnet:colour"]]);
  // A top's colour on the map: the low-pressure record nearer by is another hydrant.
  assert.deepEqual(merge([mapped("n1", [0, 0], { "bonnet:colour": "red" })], [record("a", [1, 0], "low"), record("b", [4, 0], "high")]).map(([key, id]) => [key, id]), [["inventory:a", "a"], ["n1", "b"]]);
  assert.throws(() => merge([], [record("a", [1, 0], "high")], TOPS, null), /inventory:a: the survey has no height/u);
  assert.deepEqual(merge([], [record("a", [1, 0], "high")], TOPS, 23), [["inventory:a", "a", "high", "red", "zone"]]);
  assert.throws(() => merge([], [record("a", [1, 0], "high")], null), /a: a high-pressure hydrant whose top's colour nothing says/u);
  assert.throws(() => validateTops({ evidence: "made up", zones: [{ top: "red", above_m: 5 }] }, "tops"), /the last zone must take every hydrant left/u);
});

test("without a list the map's hydrants are the place's; a list the map has moved on from is refused", () => {
  const features = [{ source_key: "n1", point: [0, 0], tags: { emergency: "fire_hydrant" } }];
  assert.deepEqual(hydrantPoints(features, null, projection, () => true).points, [{ id: "n1", at: [0, 0], tags: features[0].tags }]);
  const { hydrants } = mergeHydrants([mapped("n1", [3, 0]), mapped("n2", [9, 0])], [], null);
  const read = { survey: { id: "made up" }, failures: [], files: ["hydrants.json"], entries: new Map(hydrants.map((h) => [h.source_key, { ...h, file: "hydrants.json" }])) };
  const { failures } = hydrantPoints([...features, { ...features[0], source_key: "n3" }], read, projection, () => true);
  assert.equal(failures.length, 3, failures.join("\n"));
  for (const why of [/n1 stands (2\.99\d*|3(\.0\d*)?) m from/u, /n2 is no hydrant of the map now/u, /the map's hydrant n3 .* is not in the place's hydrant list/u]) assert.ok(failures.some((f) => why.test(f)), String(why));
});

test("an inventory of another service, or a row without its columns, is refused", () => {
  const path = join(temporaryDir(), "inventory.json");
  const refused = (text, why) => { writeFileSync(path, text); assert.throws(() => readHydrantInventory(path, READER), why); };
  refused(JSON.stringify({ service: "https://example.org/", layers: {} }), /not the service of sfdem-hydrants/u);
  refused(inventoryOf([high(1, [0, 0])], []), /no rows of layer 4/u);
  refused(inventoryOf([high(1, [0, 0])], [{ objectid_12: 1, at: [0, 0] }]), /layer 4: a row without objectid_12, comments or a position/u);
  assert.throws(() => readHydrantInventory(path, "other"), /no reader the harness has/u);
});
