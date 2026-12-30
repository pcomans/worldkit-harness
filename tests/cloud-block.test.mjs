// tools/cloud-block.mjs: a block's build goes on when its machine is lost. The
// machines are made up: each answers what it is told to, then is gone.

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { buildBlock, cloud, workOnData } from "../tools/cloud-block.mjs";
import { temporaryDir } from "./helpers.mjs";

const KEY = "a".repeat(64);
const DRIVE = "base-14-6-2";
const DONE = `BUILT /drive/store/${KEY} in 9 s: passed; 1 MB\nexit 0\n`;

const ARGS = "--places=/tmp/places --place=made-up --data=/tmp/places/made-up/data --store=/drive/store --block=14/6/2";

/** lives: per machine, what it says each time it is looked at, then it is gone;
 * null for one lost while it is set up. asked: what a machine already there builds.
 * left: what a lost machine left on the drive, { by, told }. */
function made(lives, { asked = ARGS, left } = {}) {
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
      if (script.includes("/drive/machine")) return left ? `${left.by}\n${left.told}` : "";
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

test("every attempt leaves what it said, the last of a lost machine too", async () => {
  const lives = [["first look\nsaved 1\n", "second look\nsaved 1\n"], ["Error: made up\n    at somewhere\nsaved 1\nexit 1\n"]];
  const { box } = made(lives, { left: { by: "m-before", told: "its last line\n" } });
  const o = order();
  const of = (name) => readFileSync(join(o.to, "traces", `${name}.log`), "utf8");
  await assert.rejects(buildBlock(box, o, 0), (e) => e.message.includes(join(o.to, "traces", "m1.log")));
  assert.equal(of("m-before.left"), "its last line\n");
  assert.match(of("m0"), /^second look/);
  assert.match(of("m1"), /made up\n {4}at somewhere[^]*exit 1/);
});

test("a machine starts in the region of the drive it mounts", async (t) => {
  // A made-up vercel: it lists one drive, and writes down what else it is asked.
  const dir = temporaryDir(), asked = join(dir, "asked");
  writeFileSync(join(dir, "vercel"), `#!/bin/sh\n[ "$1 $2" = "drives list" ] && echo '{"drives":[{"name":"base","region":"far1"}]}' || echo "$*" >> ${asked}\n`, { mode: 0o755 });
  const path = process.env.PATH;
  process.env.PATH = `${dir}:${path}`;
  t.after(() => { process.env.PATH = path; });
  await cloud({ scope: "made-up", project: "made-up" }).machine("base", 5, () => {});
  assert.match(readFileSync(asked, "utf8"), /^sandbox create .*--region far1 /);
});

/** A base drive, and a machine that says each of `told` in turn, then no longer answers. running: what a machine already
 * there does; "" for nothing, null when it does not answer. */
function fetching(told, running) {
  const did = [], ran = [], base = running !== undefined ? { currentSandboxName: "m0" } : {};
  const places = temporaryDir();
  mkdirSync(join(places, "made-up"));
  execFileSync("git", ["-C", places, "init", "-q"]);
  const box = {
    drive: () => base,
    async machine() { did.push("start m0"); base.currentSandboxName = "m0"; return "m0"; },
    stop(name) { did.push(`stop ${name}`); delete base.currentSandboxName; },
    run: (machine, what, script) => ran.push(script),
    ask: async (machine, script) => (script.startsWith("cat /tmp/asked") ? running : told.shift() ?? null),
    copy(from, to) {
      if (!from.startsWith("m0:")) return did.push(`send ${from} ${to}`);
      writeFileSync(to, "diff --git a/made-up/downloads.lock.json b/made-up/downloads.lock.json\nnew file mode 100644\n--- /dev/null\n+++ b/made-up/downloads.lock.json\n@@ -0,0 +1 @@\n+new pins\n");
    },
  };
  const o = { drive: "base", places, place: "made-up", commit: "c1", task: "fetch", given: ["--max-bytes", "5", "--ept", "https://made.up/it's?a=1&b=2"] };
  return { box, did, ran, o, pins: () => existsSync(join(places, "made-up", "downloads.lock.json")) && readFileSync(join(places, "made-up", "downloads.lock.json"), "utf8") };
}

test("a fetch brings back what it changed in the place's folder, and hands its arguments over as they are", async () => {
  const { box, did, ran, o, pins } = fetching(["piece 1\n", "piece 1\ndownloaded 5 bytes\nexit 0\n"]);
  await workOnData(box, o, 0);
  assert.equal(pins(), "new pins\n");
  assert.deepEqual(did, ["start m0", "stop m0"]);
  // A fetch that prints its arguments and changes a pin.
  const { said, changed } = onMachine(ran[0], `[ "$1" = tools/fetch_place.mjs ] && printf '%s\\n' "\${@:3}" && echo new > "$HERE/pins"; exit 0`);
  assert.deepEqual(said, [...o.given, "exit 0"]);
  assert.match(changed(), /^-old\n\+new$/m);
});

/** What the machine's shell makes of the script of a run, in folders of this one, with `node` for node ($HERE is the folder of the places). */
function onMachine(script, node) {
  const dir = temporaryDir(), git = (...args) => execFileSync("git", ["-C", dir, "-c", "user.name=m", "-c", "user.email=m@made.up", ...args]);
  writeFileSync(join(dir, "pins"), "old\n");
  writeFileSync(join(dir, ".gitignore"), "node\nchanged.patch\n");
  git("init", "-q");
  git("add", ".");
  git("commit", "-qm", "made up");
  writeFileSync(join(dir, "node"), `#!/bin/bash\nHERE=${dir}\n${node}\n`, { mode: 0o755 });
  const work = /setsid (bash -c .*) > \/drive\/worked/s.exec(script)[1].replaceAll("/tmp/places", dir).replaceAll("/drive", dir);
  const said = execFileSync("bash", ["-c", work], { encoding: "utf8", env: { PATH: `${dir}:/usr/bin:/bin` } }).trim().split("\n");
  return { dir, said, changed: () => readFileSync(join(dir, "changed.patch"), "utf8") };
}

test("measuring runs every measurement, sends the inventory and brings back files that are new, and one that fails fails it", async () => {
  const { box, did, ran, o, pins } = fetching(["heights: 1\nexit 0\n"]);
  await workOnData(box, { ...o, task: "measure", given: ["--inventory=/made/up/trees.csv", "--reader=made-up"] }, 0);
  assert.deepEqual(did, ["start m0", "send /made/up/trees.csv m0:/tmp/trees.csv", "stop m0"]);
  assert.equal(pins(), "new pins\n");
  // One that fails has ended long before the others, which take as long as they take. Decks are refused outside the machine lock.
  const tool = `[ "$1" = tools/machine-lock.mjs ] && while [ "$1" != -- ]; do shift; done && shift 2 && LOCKED=1; [ "$1$LOCKED" != pipeline/derive-decks.mjs ] || exit 2; case "$1" in pipeline/derive-*) echo "\${@:3}"; echo made > "$HERE/$(basename "$1").json";; esac`;
  const good = onMachine(ran[0], tool);
  const cloud = `${good.dir}/made-up/data/point-cloud --survey=${good.dir}/made-up/survey.json`;
  assert.deepEqual(good.said.toSorted(), [cloud, cloud, cloud, "--inventory=/tmp/trees.csv --reader=made-up", "exit 0"].toSorted());
  assert.deepEqual([...good.changed().matchAll(/^\+\+\+ b\/derive-(.*)\.mjs\.json$/gm)].map((m) => m[1]), ["decks", "heights", "roof-shapes", "trees"]);
  const bad = onMachine(ran[0], `${tool}; [ "$1" = pipeline/derive-roof-shapes.mjs ] && exit 1; sleep 3`);
  assert.equal(bad.said.at(-1), "exit 1");
  assert.ok(!existsSync(join(bad.dir, "changed.patch")));
  // An outline the survey does not cover is refused before anything is measured.
  const outline = onMachine(ran[0], `[ "$1" = pipeline/check-outline.mjs ] && echo "REFUSED: $2" && exit 1; ${tool}`);
  assert.deepEqual(outline.said, [`REFUSED: ${outline.dir}/made-up/place.json`, "exit 1"]);
});

test("a fetch goes on when the command ends, and the same command follows it", async () => {
  const first = fetching(["piece 1\n"]);
  await assert.rejects(workOnData(first.box, first.o, 0), /m0 does not answer: give the same command again/);
  assert.deepEqual(first.did, ["start m0"]);
  const { box, did, o, pins } = fetching(["piece 2\nexit 0\n"], JSON.stringify(["fetch", "c1", "made-up", ...first.o.given]));
  await workOnData(box, o, 0);
  assert.equal(pins(), "new pins\n");
  assert.deepEqual(did, ["stop m0"]);
});

test("a fetch that fails says all it said, and one for something else is left alone", async () => {
  const failed = fetching(["piece 1\na made-up reason\nexit 1\n"]);
  await assert.rejects(workOnData(failed.box, failed.o, 0), /failed on m0:\npiece 1\na made-up reason$/);
  assert.deepEqual([failed.did, failed.pins()], [["start m0", "stop m0"], false]);
  const other = fetching(["exit 0\n"], '["fetch","c2","made-up"]');
  await assert.rejects(workOnData(other.box, other.o, 0), /m0 is at \["fetch","c2","made-up"\]/);
  assert.deepEqual(other.did, []);
  const silent = fetching(["exit 0\n"], null);
  await assert.rejects(workOnData(silent.box, silent.o, 0), /m0 has the drive and does not answer/);
  assert.deepEqual(silent.did, []);
  const idle = fetching(["exit 0\n"], "");
  await workOnData(idle.box, idle.o, 0);
  assert.deepEqual(idle.did, ["stop m0", "start m0", "stop m0"]);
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
  const { box, did, drives } = made([[`saved 1\n${DONE}`]], { asked: ARGS.replace("--block=", "--made-up --block=") });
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
