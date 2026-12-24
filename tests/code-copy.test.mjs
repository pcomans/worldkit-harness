// A build runs from its own copy of the code (pipeline/lib/code-copy.mjs).
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, globSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";

import { checkout } from "./fixtures/checkout.mjs";
import { START_CELL, writeSliceSynthetic } from "./fixtures/slice-synthetic.mjs";
import { temporaryDir } from "./helpers.mjs";

const files = (dir) => Object.fromEntries(globSync("**/*", { cwd: dir, withFileTypes: true }).filter((f) => f.isFile())
  .map((f) => join(f.parentPath, f.name)).sort().map((f) => [f.slice(dir.length), createHash("sha256").update(readFileSync(f)).digest("hex")]));

test("editing the checkout during a build changes neither the build nor its saved results", async () => {
  const code = checkout(), root = temporaryDir();
  const place = writeSliceSynthetic(join(root, "place"));
  // onStart: called once the build has begun reading the place.
  const build = async (name, onStart = () => {}) => {
    const [out, cache, scratch] = ["out", "cache", "scratch"].map((part) => join(root, name, part));
    mkdirSync(scratch, { recursive: true });
    const child = spawn(process.execPath, [join(code, "pipeline/build-slice.mjs"), place, out, "--grade", `--start=${START_CELL}`], {
      env: { ...process.env, WK_CACHE_ROOT: cache, WK_CACHE_REMOTE: "", WK_SCRATCH: scratch }, stdio: ["ignore", "pipe", "pipe"],
    });
    let output = "", started = false;
    for (const stream of [child.stdout, child.stderr]) stream.setEncoding("utf8").on("data", (text) => {
      output += text;
      if (!started) onStart(scratch);
      started = true;
    });
    const status = await new Promise((done) => child.on("close", done));
    assert.equal(status, 0, output);
    assert.deepEqual(readdirSync(scratch), [], "the copy is removed");
    return { tiles: files(join(out, "tiles")), saved: Object.keys(files(join(cache, "solutions"))) };
  };
  const undisturbed = await build("undisturbed");
  assert.ok(Object.keys(undisturbed.tiles).length > 20 && undisturbed.saved.some((name) => name.endsWith(".window")));
  let edited = 0;
  const disturbed = await build("disturbed", (scratch) => {
    const [copy] = readdirSync(scratch).filter((name) => name.startsWith("worldkit-code-"));
    assert.throws(() => writeFileSync(join(scratch, copy, "pipeline/tile-worker.mjs"), ""), /EACCES/u, "the copy is read-only");
    // Every file, those the build has yet to load among them: the workers'
    // code, for one, is loaded when the first tile is meshed.
    for (const name of globSync("pipeline/**/*.{mjs,py,cpp}", { cwd: code })) {
      writeFileSync(join(code, name), "throw Error('edited during the build')\n");
      edited += 1;
    }
  });
  assert.ok(edited > 200 && existsSync(join(code, "pipeline/tile-worker.mjs")));
  assert.deepEqual(disturbed, undisturbed);
});
