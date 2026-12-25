// tools/cloud-block.mjs: a block's build goes on when its machine is lost. The
// machines are made up: each answers what it is told to, then is gone.

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { buildBlock } from "../tools/cloud-block.mjs";
import { temporaryDir } from "./helpers.mjs";

const KEY = "a".repeat(64);
const DRIVE = "base-14-6-2";
const DONE = `BUILT /drive/store/${KEY} in 9 s: passed; 1 MB\nexit 0\n`;

const ARGS = "--places=/tmp/places --place=made-up --data=/tmp/places/made-up/data --store=/drive/store --block=14/6/2";

/** lives: per machine, what it says each time it is looked at, then it is gone;
 * null for one lost while it is set up. asked: what a machine already there builds. */
function made(lives, asked = ARGS) {
  const drives = new Map([["base", {}]]);
  const did = [];
  let machines = 0;
  const box = {
    drive: (name) => drives.get(name),
    forkDrive: (from, name) => { did.push(`fork ${from} ${name}`); drives.set(name, {}); },
    async machine(drive) {
      const name = `m${machines++}`;
      did.push(`start ${name}`);
      if (!lives[name.slice(1)]) return null;
      drives.get(drive).currentSandboxName = name;
      return name;
    },
    stop(name) { did.push(`stop ${name}`); for (const d of drives.values()) if (d.currentSandboxName === name) delete d.currentSandboxName; },
    run: () => {},
    async ask(name, script) {
      if (script === "cat /tmp/asked") return lives[name.slice(1)]?.length ? `${asked}\n` : null;
      return lives[name.slice(1)].shift() ?? null;
    },
    copy(from, to) {
      const dir = temporaryDir();
      mkdirSync(join(dir, KEY, "out"), { recursive: true });
      writeFileSync(join(dir, KEY, "complete.json"), "{}");
      writeFileSync(join(dir, KEY, "build.out.log"), "step: made up\nin the cells built: 1 failure:\n  a made-up reason\nelsewhere in the place (not built here; a full build fails on these): 1 failure:\n  another\n");
      execFileSync("tar", ["-cf", to, "-C", dir, KEY]);
    },
  };
  return { box, did, drives };
}
const order = () => ({ drive: "base", place: "made-up", block: "14/6/2", "budget-min": "10", to: temporaryDir() });

test("a lost machine's block goes on on the next one, on the same drive, and comes back whole", async () => {
  const { box, did } = made([["saved 1\n", "saved 3\n"], [`saved 4\n${DONE}`]]);
  const o = order();
  await buildBlock(box, o, 0);
  assert.deepEqual(did, [`fork base ${DRIVE}`, "start m0", "stop m0", "start m1", "stop m1"]);
  assert.ok(existsSync(join(o.to, KEY, "complete.json")));
});

test("a build that still runs is followed, not started again", async () => {
  const { box, did, drives } = made([[`saved 4\n${DONE}`]]);
  drives.set(DRIVE, { currentSandboxName: "m0" });
  await buildBlock(box, order(), 0);
  assert.deepEqual(did, ["stop m0"]);
});

test("machines lost one after another are no reason to give up while more is saved, and are when nothing is", async () => {
  const lives = [["saved 1\n"], ["saved 2\n"], ["saved 3\n"], ["saved 4\n"], ["saved 4\n"], ["saved 4\n"], ["saved 4\n"]];
  const { box, did } = made(lives);
  await assert.rejects(buildBlock(box, order(), 0), /3 machines in a row were lost with nothing more saved/);
  assert.equal(did.filter((d) => d.startsWith("start")).length, 7);
});

test("a build that ends without a result is refused with what it said, and its machine stopped", async () => {
  const { box, did } = made([["a line of the build\nsaved 0\nREFUSED: made-up reason\nexit 1\n"]]);
  await assert.rejects(buildBlock(box, order(), 0), /was not built .*:\nsaved 0\nREFUSED: made-up reason\nexit 1$/);
  assert.equal(did.at(-1), "stop m0");
});

test("a machine lost while it is set up is followed by another", async () => {
  const { box, did } = made([null, [`saved 1\n${DONE}`]]);
  await buildBlock(box, order(), 0);
  assert.deepEqual(did, [`fork base ${DRIVE}`, "start m0", "start m1", "stop m1"]);
});

test("a machine that builds the block another way is neither followed nor stopped", async () => {
  const { box, did, drives } = made([[`saved 1\n${DONE}`]], ARGS.replace("--block=", "--made-up --block="));
  drives.set(DRIVE, { currentSandboxName: "m0" });
  await assert.rejects(buildBlock(box, order(), 0), /m0 is building this block with .*--made-up .*, not /);
  assert.deepEqual(did, []);
});

test("the reasons a block fails its own checks are said, and its log comes back with it", async (t) => {
  const said = t.mock.method(console, "log", () => {});
  const { box } = made([[`saved 1\n${DONE}`]]);
  const o = order();
  await buildBlock(box, o, 0);
  const text = said.mock.calls.map((c) => c.arguments[0]).join("\n");
  assert.match(text, /in the cells built: 1 failure:\n  a made-up reason/);
  assert.doesNotMatch(text, /another/);
  assert.ok(existsSync(join(o.to, KEY, "build.out.log")));
});
