import assert from "node:assert/strict";
import test from "node:test";
import { checkLaunch } from "../.github/mac/check-launch.mjs";

const info = (text) => `\x1b[2m2000-01-01T00:00:00Z\x1b[0m \x1b[32m INFO\x1b[0m worldkit_player: ${text}\n`;
const release = info("release " + "a".repeat(64));
const ground = info("load: ground under the player at 1.00 s"), whole = info("load: trees and textures too at 2.00 s");
const png = Buffer.from("\x89PNG", "latin1");

test("a Mac release opens one world, stands the player on it and draws it, with no error", () => {
  checkLaunch(release + ground + whole, png);
  for (const log of ["", ground + whole, release + release + ground + whole, info("release invalid") + ground + whole,
    release + whole, release + ground, release + ground + whole + "\x1b[31mERROR\x1b[0m the view did not settle\n",
    release + ground + whole + "thread 'main' panicked at src/made_up.rs:1:1:\n"])
    assert.throws(() => checkLaunch(log, png), log);
  assert.throws(() => checkLaunch(release + ground + whole, Buffer.alloc(0)), /picture/);
});
