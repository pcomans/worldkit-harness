import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { checkPaint } from "../tools/paint-streets.mjs";
import { temporaryDir } from "./helpers.mjs";

test("each painted level needs its three maps and the player needs every part of a parked car", () => {
  const out = temporaryDir(), kit = temporaryDir();
  const write = (file, contents = "image") => writeFileSync(join(out, file), contents);
  mkdirSync(join(kit, "models"));
  write("objects.json", JSON.stringify([{ kind: "car-test" }]));
  for (const suffix of ["", "-body", "-far"]) writeFileSync(join(kit, `models/car-test${suffix}.glb`), "model");
  for (const name of ["16_1_1", "17_2_2", "18_4_4"]) {
    write(name + ".webp");
    if (name !== "18_4_4") { write(name + ".dir.png"); write(name + ".detail.png"); }
  }
  write("index.json", '["16_1_1","17_2_2"]');
  assert.throws(() => checkPaint(out, kit), /18/);
  write("index.json", '["16_1_1","17_2_2","18_4_4"]');
  assert.throws(() => checkPaint(out, kit), /18_4_4\.dir\.png/);
  write("18_4_4.dir.png");
  assert.throws(() => checkPaint(out, kit), /18_4_4\.detail\.png/);
  write("18_4_4.detail.png");
  assert.throws(() => checkPaint(out, kit), /car-test-wheel\.glb/);
  writeFileSync(join(kit, "models/car-test-wheel.glb"), "model");
  checkPaint(out, kit);
});
