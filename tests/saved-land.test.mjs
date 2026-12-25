// A building is changed without making the land again: each part built that holds it
// is built on the land its last build kept, and gives the files a build of
// everything gives, byte for byte.

import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

import { EAST_CELL, squareDir, WEST_CELL, writeWorldPlace } from "./fixtures/world-place.mjs";
import { temporaryDir } from "./helpers.mjs";

const BUILD = fileURLToPath(new URL("../pipeline/build-slice.mjs", import.meta.url));
const root = temporaryDir();

// One cell's build of the street, whose hand-made building is `hero`: as the
// place has it, taller, or not there (the map's outline is drawn instead).
function build(name, cell, hero, land) {
  const dir = join(root, name);
  mkdirSync(dir);
  const { place, root: world } = writeWorldPlace(join(dir, "input"), { buildingFile: "drawn", looks: "set", decks: true });
  const folder = join(squareDir(world, EAST_CELL), "buildings", "w200");
  if (hero === "gone") rmSync(folder, { recursive: true });
  if (hero === "taller") {
    const file = join(folder, "building.json");
    const building = JSON.parse(readFileSync(file, "utf8"));
    building.volumes.find((volume) => volume.id === "front").z = [0, 15];
    writeFileSync(file, JSON.stringify(building));
  }
  const env = { ...process.env, WK_CACHE_ROOT: join(dir, "cache"), WK_CACHE_REMOTE: "", WK_PUBLIC_BUILD_CACHE: "off", WK_CHECKPOINTS: land ? join(root, land) : "" };
  return new Promise((done) => {
    execFile(process.execPath, [BUILD, place, join(dir, "out"), "--grade", `--cells=${cell}`, `--start=${cell}`], { cwd: dir, env, maxBuffer: 64 * 2 ** 20 }, (_, log, errors) => {
      const out = join(dir, "out");
      assert.ok(existsSync(join(out, "stats.json")), errors);
      // These two hold how long steps took.
      const files = readdirSync(out, { recursive: true }).filter((file) => !["stats.json", "fit.json"].includes(file) && statSync(join(out, file)).isFile());
      done({ log, files: new Map(files.map((file) => [file, readFileSync(join(out, file))])) });
    });
  });
}
const differing = (a, b) => [...new Set([...a.files.keys(), ...b.files.keys()])].filter((file) => !a.files.get(file)?.equals(b.files.get(file) ?? Buffer.alloc(0))).sort();

test("a building is changed on the land already made", { timeout: 300_000 }, async () => {
  const [east, west] = await Promise.all([build("east", EAST_CELL, "drawn", "land-east"), build("west", WEST_CELL, "drawn", "land-west")]);
  for (const hero of ["taller", "gone"]) {
    const [onLand, afresh, westOnLand] = await Promise.all([
      build(`east-${hero}`, EAST_CELL, hero, "land-east"), build(`east-${hero}-afresh`, EAST_CELL, hero), build(`west-${hero}`, WEST_CELL, hero, "land-west"),
    ]);
    assert.doesNotMatch(onLand.log, /the ground graded/);
    assert.deepEqual(differing(onLand, afresh), []);
    const changed = differing(onLand, east).filter((file) => file.endsWith(".glb"));
    assert.ok(changed.length > 0 && changed.length < [...east.files.keys()].filter((file) => file.endsWith(".glb")).length, `${changed.length} tiles changed`);
    assert.deepEqual(differing(westOnLand, west).filter((file) => file.endsWith(".glb")), [], "the next cell has none of it");
  }
});
