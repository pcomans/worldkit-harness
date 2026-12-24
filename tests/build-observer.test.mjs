// A standard place build, without a study folder, environment variable or
// extra command. Authoring records refer to the very GLBs the game reads.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";

import { contentUri } from "../pipeline/lib/quad-grid.mjs";
import { START_CELL, writeSliceSynthetic } from "./fixtures/slice-synthetic.mjs";
import { temporaryDir } from "./helpers.mjs";

test("a refused build returns control to its caller before reading inputs", () => {
  const builder = new URL("../pipeline/build-slice.mjs", import.meta.url);
  const source = `
    import { buildWorld } from "${builder}";
    try {
      await buildWorld(["place.json", "out"], { begin() { throw Error("started"); } });
    } catch (error) {
      console.log(error.message);
    } finally {
      console.log("cleaned up");
    }
  `;
  const result = spawnSync(process.execPath, ["--input-type=module", "-e", source, "caller.mjs"], {
    cwd: temporaryDir(), encoding: "utf8", env: { ...process.env, WK_MACHINE_LOCK_HELD: "" },
  });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /^refused: no machine lock mark .*\n.*\ncleaned up\n$/);
});

test("a build observer receives the same tiles as the writer, with source ownership intact", async () => {
  const { buildWorld } = await import("../pipeline/build-slice.mjs");
  const root = temporaryDir(), out = join(root, "world");
  const place = writeSliceSynthetic(join(root, "place"));
  const seen = new Map(), owners = new Set();
  const result = await buildWorld([place, out, `--start=${START_CELL}`], {
    finish({ materials, barrierLines }, { tiles }) {
      assert.ok(materials?.wall?.colour, "the observer needs the same material table as the writer");
      assert.ok(barrierLines.some(b => b.source_key === "w402"));
      assert.equal(tiles.length, seen.size);
      assert.ok(JSON.parse(readFileSync(join(out, "stats.json"))).tiles.length);
      for (const { L, x, y, glb } of tiles) {
        const uri = contentUri(L, x, y);
        assert.deepEqual(readFileSync(join(out, "tiles", uri)), glb);
      }
    },
    tile({ L, x, y }, stage, barriers, glb) {
      assert.ok(stage.parts);
      for (const barrier of barriers) {
        assert.ok(barrier.source_key);
        if (barrier.barrier_class === "wall") owners.add(L + "/" + barrier.source_key);
      }
      const uri = contentUri(L, x, y);
      assert.ok(!seen.has(uri), uri);
      seen.set(uri, createHash("sha256").update(glb).digest("hex"));
      glb.fill(0); // Observing bytes cannot alter what the writer checks and publishes.
    },
  });
  assert.deepEqual(result.failures, []);
  assert.deepEqual([...owners].sort(), ["16/w402", "17/w402", "18/w402"]);
  assert.ok(seen.size > 0);
  for (const [uri, digest] of seen)
    assert.equal(createHash("sha256").update(readFileSync(join(out, "tiles", uri))).digest("hex"), digest, uri);
});
