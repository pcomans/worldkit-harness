// The limit on the machine's saved wall solutions (pipeline/lib/saved-walls.mjs).
import assert from "node:assert/strict";
import fs, { existsSync, readdirSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { join } from "node:path";
import test from "node:test";

import { limitWalls, useWalls } from "../pipeline/lib/saved-walls.mjs";
import { temporaryDir } from "./helpers.mjs";

const name = (letter, stage = "walls") => `${letter.repeat(64)}.${stage}`;

// Solutions of 100 bytes, `a` used longest ago.
function saved(letters) {
  const root = temporaryDir();
  [...letters].forEach((letter, i) => {
    writeFileSync(join(root, name(letter)), Buffer.alloc(100));
    utimesSync(join(root, name(letter)), 1000 + i, 1000 + i);
  });
  return root;
}

test("the wall solutions used longest ago are removed, and nothing else", () => {
  const root = saved("abcd");
  const others = [name("a", "roads"), name("a", "window"), name("a", "walls.conflict"), ".walls-abcdef"];
  for (const other of others) {
    writeFileSync(join(root, other), Buffer.alloc(1000));
    utimesSync(join(root, other), 1, 1);
  }
  limitWalls(root, 400);
  assert.equal(readdirSync(root).length, 8, "at the limit nothing goes");
  assert.equal(useWalls(join(root, name("a"))), true);
  limitWalls(root, 250);
  assert.deepEqual(readdirSync(root).sort(), [name("a"), name("d"), ...others].sort());
});

test("a solution another build begins to use is kept", (t) => {
  const root = saved("abc"), used = join(root, name("a"));
  const { rmSync } = fs;
  // The other build marks it while this one is removing the next oldest.
  t.mock.method(fs, "rmSync", (...args) => { useWalls(used); rmSync(...args); });
  syncBuiltinESMExports();
  t.after(() => { t.mock.restoreAll(); syncBuiltinESMExports(); });
  limitWalls(root, 100);
  assert.deepEqual(readdirSync(root).sort(), [name("a"), name("c")]);
});

test("a solution that is not saved is not made by marking it", () => {
  const file = join(temporaryDir(), name("a"));
  assert.equal(useWalls(file), false);
  assert.ok(!existsSync(file));
  writeFileSync(file, "");
  utimesSync(file, 1, 1);
  assert.equal(useWalls(file), true);
  assert.ok(Date.now() - statSync(file).mtimeMs < 60_000);
});
