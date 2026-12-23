import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempDisposableSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const tool = fileURLToPath(new URL("../tools/family-discovery.mjs", import.meta.url));
function record(map_id, x, y) {
  return {
    format: "worldkit/family-embedding",
    version: 2,
    map_id,
    snapshot: "2026-01-01",
    references: [{ date: "2025-10", sha256: "a".repeat(64) }],
    text: "Two angled bays rise above a recessed entrance.",
    model: "openai/text-embedding-3-large",
    vector: [x, y, ...Array(3070).fill(0)],
  };
}
function database(root) {
  return (command, ...args) => {
    if (command === "import") {
      const input = join(root, "batch.jsonl");
      writeFileSync(input, args[0].map((x) => JSON.stringify(x)).join("\n"));
      args[0] = input;
    }
    const { status, stdout, stderr } = spawnSync(process.execPath, [tool, command, ...args], {
      encoding: "utf8",
      env: { ...process.env, WK_CACHE_ROOT: root },
    });
    if (status !== 0) throw Error(stderr);
    return stdout
      .trim()
      .split("\n")
      .filter(Boolean)
      .map((line) => JSON.parse(line));
  };
}

test("ranks all indexed buildings by cosine, excluding self and preserving provenance", () => {
  using root = mkdtempDisposableSync(join(tmpdir(), "discovery-"));
  const run = database(root.path);
  const rows = [record("w1", 1, 0), record("r2", 2, 0), record("w3", 5, 12)];
  run("import", rows);
  run("import", rows);
  assert.deepEqual(run("export"), [rows[1], rows[0], rows[2]]);
  const [{ neighbors }] = run("neighbors", "w1");
  assert.deepEqual(
    neighbors.map((n) => n.map_id),
    ["r2", "w3"],
  );
  assert.equal(neighbors[0].cosine, 1);
  assert.equal(run("neighbors").length, 3);
  assert.throws(() => run("neighbors", "w90"), /w90/);
});
test("rejects mixed spaces and conflicting inputs without importing a partial batch", () => {
  using root = mkdtempDisposableSync(join(tmpdir(), "discovery-"));
  const run = database(root.path);
  const original = record("w1", 1, 0);
  run("import", [original]);
  for (const change of [
    { version: 1 },
    { vector: [1] },
    { vector: Array(3072).fill(0) },
    { model: "voyage/voyage-4-large" },
    { references: [] },
  ]) {
    assert.throws(
      () => run("import", [record("w2", 1, 1), { ...record("w3", 1, 1), ...change }]),
      /batch.jsonl:2/,
    );
  }
  const revised = record("w1", 0, 1);
  assert.throws(() => run("import", [revised]), /replace/);
  assert.deepEqual(run("export"), [original]);
  run("import", [revised], "--replace");
  assert.deepEqual(run("export"), [revised]);
});

test("member search ranks the current tree's indexed examples before truncating", () => {
  using root = mkdtempDisposableSync(join(tmpdir(), "discovery-"));
  const run = database(root.path);
  run("import", [record("w1", 1, 0), record("w2", 1, 0), record("w3", 0, 1)]);
  const tree = join(root.path, "world");
  const folder = join(tree, "16/1/1/buildings/w3");
  mkdirSync(folder, { recursive: true });
  const family = { name: "housing", version: 2 };
  writeFileSync(join(folder, "member.json"), JSON.stringify({ key: { map_id: "w3" }, family }));
  const [{ neighbors }] = run("neighbors", "w1", "1", "--members", tree);
  assert.deepEqual(neighbors, [{ map_id: "w3", cosine: 0, family }]);
});
