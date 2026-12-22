import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import test from "node:test";
import { fileURLToPath } from "node:url";

test("the water grid fits a limited heap and preserves every mesh", () => {
  const fixture = fileURLToPath(new URL("./fixtures/partition-memory.mjs", import.meta.url));
  const run = spawnSync(process.execPath, ["--max-old-space-size=80", fixture], { encoding: "utf8" });
  assert.equal(run.status, 0, run.error?.message ?? run.stderr);
  // All 676 fine and 169 grouped meshes from the original unrestricted run.
  assert.equal(run.stdout.trim(), "845 21386ec3f34c5fcb7f0cac5ead085d17c45694c1a952dcdba35aeaee44be8a43");
});
