import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import test from "node:test";
import { fileURLToPath } from "node:url";

test("the water grid fits a limited heap and preserves every mesh", () => {
  const fixture = fileURLToPath(new URL("./fixtures/partition-memory.mjs", import.meta.url));
  const run = spawnSync(process.execPath, ["--max-old-space-size=80", fixture], { encoding: "utf8" });
  assert.equal(run.status, 0, run.error?.message ?? run.stderr);
  // All 676 fine and 169 grouped meshes from an unrestricted run.
  assert.equal(run.stdout.trim(), "845 c04b446665c87c6bbf4c69bea225d62fb760819d1535beb137d783096b836693");
});
