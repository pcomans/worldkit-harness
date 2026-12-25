// The build's options (pipeline/build-slice.mjs): one it does not know, or
// one that takes a value given none, is refused before anything is read,
// named, never ignored (`--stage=ways` and `--leave-out=areas`, the options
// of the deleted staged builds, would otherwise give an unmarked full build).

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import test from "node:test";

const BUILD = fileURLToPath(new URL("../pipeline/build-slice.mjs", import.meta.url));
// No place: a refusal of the options comes before the place is read.
const build = (...args) => spawnSync(process.execPath, [BUILD, "no-such-place.json", "no-such-out", ...args], { encoding: "utf8" });

test("an option the build does not know is refused, named, with the options it knows", () => {
  for (const [arg, name] of [["--stage=ways", "--stage"], ["--leave-out=areas", "--leave-out"], ["--bogus=1", "--bogus"], ["--grades", "--grades"], ["--Stage=ways", "--Stage"]]) {
    const r = build("--grade", arg);
    assert.equal(r.status, 2, `${arg}: ${r.stdout}${r.stderr}`);
    assert.match(r.stderr, new RegExp(`^build-slice: unknown option ${name}: the options are --cells=, --block=, --start=, --context-beyond=, --context-centre=, --grade\\[=\\], --world=$`, "m"), arg);
  }
});

test("an option that takes a value, given none, is refused", () => {
  for (const name of ["start", "cells", "context-beyond", "context-centre", "world"]) {
    const r = build(`--${name}`);
    assert.equal(r.status, 2, `--${name}: ${r.stdout}${r.stderr}`);
    assert.match(r.stderr, new RegExp(`^build-slice: --${name} takes a value: --${name}=<value>$`, "m"));
  }
});

test("the options it knows are not refused as options (the missing place is what stops it)", () => {
  const r = build("--grade", "--start=22222222", "--cells=16/54613/47331", "--context-beyond=1", "--context-centre=22222222", "--world=w");
  assert.notEqual(r.status, 0);
  assert.doesNotMatch(r.stderr, /unknown option|takes a value/);
});

test("a block's build takes no start cell: it finds one itself", () => {
  const r = build("--grade", "--block=14/1/1", "--start=16/4/4");
  assert.equal(r.status, 2, `${r.stdout}${r.stderr}`);
  assert.match(r.stderr, /--start is for a whole place/);
});
