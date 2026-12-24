import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { inventory } from "../pipeline/lib/file-inventory.mjs";
import { checkPaint, copyStreetAssets } from "../tools/paint-streets.mjs";
import { temporaryDir } from "./helpers.mjs";

test("street painting reuses pinned models and textures without another area's maps or objects", () => {
  const root = temporaryDir(), player = join(root, "player"), installed = join(player, "streets");
  mkdirSync(join(installed, "models"), { recursive: true });
  const shared = ["models/bench.glb", "waves.webp", "boulder.webp"];
  for (let i = 0; i < 6; i++) shared.push(`ground_${i}_color.webp`, `ground_${i}_relief.webp`);
  for (const file of [...shared,
    "18_1_1.webp", "18_1_1.dir.png", "index.json", "objects.json", "rocks.json"]) writeFileSync(join(installed, file), file);
  writeFileSync(join(root, "assets.lock.json"), JSON.stringify({ files: inventory(player) }));
  const out = join(root, "out");
  copyStreetAssets(root, out);
  assert.deepEqual(Object.keys(inventory(out)), shared.sort());
  writeFileSync(join(installed, "waves.webp"), "edited");
  assert.throws(() => copyStreetAssets(root, join(root, "other")), /waves\.webp/);
});

test("each painted level needs its map pair and the player needs every part of a parked car", () => {
  const out = temporaryDir();
  const write = (file, contents = "image") => writeFileSync(join(out, file), contents);
  mkdirSync(join(out, "models"));
  write("objects.json", JSON.stringify([{ kind: "car-test" }]));
  for (const suffix of ["", "-body", "-far"]) write(`models/car-test${suffix}.glb`);
  for (const name of ["16_1_1", "17_2_2", "18_4_4"]) {
    write(name + ".webp");
    if (name !== "18_4_4") write(name + ".dir.png");
  }
  write("index.json", '["16_1_1","17_2_2"]');
  assert.throws(() => checkPaint(out), /18/);
  write("index.json", '["16_1_1","17_2_2","18_4_4"]');
  assert.throws(() => checkPaint(out), /18_4_4\.dir\.png/);
  write("18_4_4.dir.png");
  assert.throws(() => checkPaint(out), /car-test-wheel\.glb/);
  write("models/car-test-wheel.glb");
  checkPaint(out);
});
