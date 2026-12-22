import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { buildIdentity } from "../pipeline/lib/suspects.mjs";

// A made-up build folder: todo.json, world.json and the world tree in tiles/.
function build() {
  const dir = mkdtempSync(join(tmpdir(), "build-identity-"));
  writeFileSync(join(dir, "todo.json"), "{}");
  writeFileSync(join(dir, "world.json"), "{}");
  mkdirSync(join(dir, "tiles", "w", "t", "18", "1"), { recursive: true });
  writeFileSync(join(dir, "tiles", "tileset.json"), "{}");
  writeFileSync(join(dir, "tiles", "w", "t", "18", "1", "2.glb"), "a");
  return dir;
}

test("a build's identity covers its world tree's files: a tile changed is another build", () => {
  const dir = build();
  const first = buildIdentity(dir);
  assert.match(first, /^sha256:[0-9a-f]{16}$/);
  assert.equal(buildIdentity(dir), first);
  writeFileSync(join(dir, "tiles", "w", "t", "18", "1", "2.glb"), "b");
  assert.notEqual(buildIdentity(dir), first);
});

test("a build folder without its world tree is refused by name", () => {
  const dir = mkdtempSync(join(tmpdir(), "build-identity-"));
  writeFileSync(join(dir, "todo.json"), "{}");
  writeFileSync(join(dir, "world.json"), "{}");
  assert.throws(() => buildIdentity(dir), /tiles\/tileset\.json/);
});
