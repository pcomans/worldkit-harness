import assert from "node:assert/strict";
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { checkPaint, gatherPaint, paintAreas } from "../tools/paint-streets.mjs";
import { temporaryDir } from "./helpers.mjs";

test("a place is painted block by block, with no gap between them and nothing twice", () => {
  const k = 2 ** 14 / 180, at = (x, y) => [x / k - 180, y / k - 90];
  const box = (x0, y0, x1, y1) => [at(x0, y0), at(x1, y0), at(x1, y1), at(x0, y1)];
  const inBlocks = (outlines) => paintAreas(outlines).map(([w, s, e, n]) => [(w + 180) * k, (s + 90) * k, (e + 180) * k, (n + 90) * k].map((v) => Math.round(v * 1e4) / 1e4));
  // Two and a half blocks wide, one and a half high; a second outline inside it, a third beside it.
  const town = box(100, 9000, 102.5, 9001.5);
  assert.deepEqual(inBlocks([town, box(100.25, 9000.25, 100.5, 9000.5), box(103.25, 9000, 103.5, 9000.5)]), [
    [100, 9000, 101, 9001], [101, 9000, 102, 9001], [102, 9000, 102.5, 9001],
    [100, 9001, 101, 9001.5], [101, 9001, 102, 9001.5], [102, 9001, 102.5, 9001.5],
    [103.25, 9000, 103.5, 9000.5],
  ]);
  assert.equal(paintAreas([town, town]).length, 6);
  // No tile lies in two areas: an area ends short of the next one's first tile.
  const [first, second] = paintAreas([town]);
  assert.ok(first[2] < second[0] && second[0] - first[2] < 2e-9);
  // Across the line where tiles widen (quad-grid.mjs span) each row has its own blocks.
  const line = 107 * 2 ** 7;
  assert.deepEqual(inBlocks([box(100, line - 1, 102, line + 1)]), [
    [100, line - 1, 101, line], [101, line - 1, 102, line], [100, line, 102, line + 1],
  ]);
});

test("areas painted apart are one paint: where two overlap, a thing stands once", () => {
  const out = temporaryDir();
  const painted = [[[0, 0, 2, 1], ["16_1_1", "16_2_1"], [1.5]], [[1, 0, 3, 1], ["16_2_1", "16_3_1"], [1.5, 2.5]]].map(([area, tiles, at]) => {
    const dir = temporaryDir();
    for (const tile of tiles) writeFileSync(join(dir, tile + ".webp"), tile);
    writeFileSync(join(dir, "index.json"), JSON.stringify(tiles));
    writeFileSync(join(dir, "objects.json"), JSON.stringify(at.map((lon) => ({ kind: "sign", lon, lat: 0.5 }))));
    return { area, dir };
  });
  gatherPaint(painted, out);
  assert.deepEqual(JSON.parse(readFileSync(join(out, "index.json"))), ["16_1_1", "16_2_1", "16_3_1"]);
  assert.deepEqual(JSON.parse(readFileSync(join(out, "objects.json"))).map((o) => o.lon), [1.5, 2.5]);
  assert.equal(readdirSync(out).filter((name) => name.endsWith(".webp")).length, 3);
});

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
