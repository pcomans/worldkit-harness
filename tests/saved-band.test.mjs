// The ground partition's bands through the machine's cache (mesh-window.mjs
// savedBand): what an interrupted build cut is read back, not cut again.
import assert from "node:assert/strict";
import { readdirSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";

import { rectangle } from "../pipeline/lib/geometry.mjs";
import { savedBand } from "../pipeline/lib/mesh-window.mjs";
import { planPartition } from "../pipeline/lib/slice.mjs";
import { temporaryDir } from "./helpers.mjs";

const place = { id: "made-up", origin: { lon: 3, lat: 9 } };
// Two tiles side by side, tall enough for more than one band, a road across both.
const partition = (road = 6) => planPartition({
  quarters: [{ name: "west", rect: [0, 0, 60000, 2600000] }, { name: "east", rect: [60000, 0, 120000, 2600000] }],
  clip: rectangle(-20, -20, 140, 2620), gridM: 1, surface: {}, water: null, areas: [],
  roads: [{ road_class: "vehicle", parts: [rectangle(-10, 300, 130, 300 + road)] }],
});
function cut(ground) {
  const lines = [];
  const { log } = console;
  console.log = (line) => lines.push(line.split(" ")[0]);
  try {
    for (let b = 0; b < ground.bands; b += 1) ground.take(b, savedBand(place, ground.job(b)));
  } finally { console.log = log; }
  const { cells, words, owned } = ground.tiling;
  return { lines, tiling: { cells: Array.from(cells), words: words.map((band) => Array.from(band)), present: Array.from(owned.present) } };
}

test("a band cut before is read back the same, and cut again only where what it is cut from changed", (t) => {
  const root = temporaryDir();
  t.mock.property(process, "env", { ...process.env, WK_CACHE_REMOTE: "", WK_CACHE_ROOT: root });
  const first = cut(partition());
  assert.ok(first.lines.length > 1 && first.lines.every((said) => said === "Saved"), String(first.lines));
  assert.ok(first.tiling.words.some((band) => band.length > 0) && first.tiling.present.includes(1));
  const again = cut(partition());
  assert.deepEqual(new Set(again.lines), new Set(["Reused"]));
  assert.deepEqual(again.tiling, first.tiling);
  const wider = cut(partition(9));
  assert.ok(wider.lines.includes("Saved"));
  assert.notDeepEqual(wider.tiling, first.tiling);
});

test("a band that cannot be cut says where, and is not saved", (t) => {
  const root = temporaryDir();
  t.mock.property(process, "env", { ...process.env, WK_CACHE_REMOTE: "", WK_CACHE_ROOT: root });
  const job = partition().job(0);
  job.layers = new Map([...job.layers].map(([index, layer]) => [index, { ...layer, polygons: [[[[NaN, 0], [1, 0], [1, 1]]]] }]));
  assert.throws(() => savedBand(place, job));
  assert.deepEqual(readdirSync(join(root, "solutions")).filter((name) => !name.startsWith(".")), []);
});
