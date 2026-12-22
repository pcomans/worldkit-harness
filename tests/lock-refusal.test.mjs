// The heavy steps refuse to run outside the machine lock: whole `npm test`, `npm run sweep`,
// tools/godot-tests.mjs, tools/compare-builds.mjs, and a
// build or deck derive of a place with no `made-up` marker beside its
// place.json (a real place). Run bare, each exits 2 before doing anything,
// printing the command to run instead. Under the lock means a verified
// mark: WK_MACHINE_LOCK_HELD names a pid, and the record in WK_MACHINE_LOCK
// has that pid as its holder, running with its recorded start time. A
// private lock file gets through (these tests' own: tests/own-env.mjs
// ownLock); the check is for a heavy command started bare by mistake.

import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import * as machineLock from "../tools/machine-lock.mjs";
import { writeDeckPlace } from "./fixtures/deck-place.mjs";
import { START_CELL, writeSliceSynthetic } from "./fixtures/slice-synthetic.mjs";
import { ownEnv, ownLock } from "./own-env.mjs";
import { setUpCopy } from "./fixtures/set-up-worktree.mjs";
import { digest } from "../pipeline/lib/file-inventory.mjs";

const { HELD_ENV, startTime, takeLock } = machineLock;
/** What lockRefusal says for `cmd` under `env` ("" under a verified mark). */
const lockRefusal = (cmd, env) => machineLock.lockRefusal(cmd, { env });
/** The marker file beside a made-up place's place.json (machine-lock's MADE_UP). */
const MADE_UP = "made-up";
const ROOT = new URL("../", import.meta.url).pathname;
const LOCK = join(ROOT, "tools/machine-lock.mjs");
const FAKE = join(ROOT, "tests/fixtures/fake-godot.mjs");
/** The line a refusal ends with: the command wrapped in the lock's run. */
const wrapped = (cmd) => `node tools/machine-lock.mjs run --name=<who> -- ${cmd}`;

/** A scratch folder for one test, removed after. */
function scratch(fn) {
  const dir = mkdtempSync(join(tmpdir(), "worldkit-lock-refusal-"));
  return Promise.resolve(fn(dir)).finally(() => rmSync(dir, { recursive: true, force: true }));
}

/** Asserts a refusal: exit 2, the wrapped command alone on the last line of stderr. */
function refused(r, cmd) {
  const said = `${r.stdout ?? ""}${r.stderr ?? ""}`;
  assert.equal(r.status, 2, said);
  const lines = (r.stderr ?? "").trimEnd().split("\n");
  assert.equal(lines.at(-1), wrapped(cmd), said);
  assert.match(lines.at(-2), /^refused: .*: a heavy step runs only under the machine lock \(docs\/PRACTICES\.md, Running the tests\); run it as:$/, said);
}

test("the made-up marker's name is machine-lock's MADE_UP; every fixture that writes a place writes it beside place.json", () => scratch(async (dir) => {
  assert.equal(machineLock.MADE_UP, MADE_UP);
  const { writeWorldPlace } = await import("./fixtures/world-place.mjs");
  const { writeSeaPlace } = await import("./fixtures/sea-place.mjs");
  const { writeObjectsPlace } = await import("./fixtures/objects-place.mjs");
  const { writeStructurePlace } = await import("./fixtures/structures/structure-place.mjs");
  const { F1r } = await import("./fixtures/structures/fixtures.mjs");
  const writers = { world: (d) => writeWorldPlace(d), sea: (d) => writeSeaPlace(d), objects: (d) => (mkdirSync(d, { recursive: true }), writeObjectsPlace(d)), structure: (d) => writeStructurePlace(d, F1r()), slice: (d) => writeSliceSynthetic(d), deck: (d) => writeDeckPlace(d) };
  for (const [name, write] of Object.entries(writers)) {
    write(join(dir, name));
    assert.ok(existsSync(join(dir, name, "place.json")), name);
    assert.ok(existsSync(join(dir, name, MADE_UP)), `${name}: no ${MADE_UP} beside its place.json`);
  }
  assert.ok(existsSync(join(ROOT, "tests/fixtures/synthetic", MADE_UP)), "tests/fixtures/synthetic: no made-up marker");
}));

test("lockRefusal: a verified mark (the holder of the lock in WK_MACHINE_LOCK, running with its start time) passes; every other is refused, naming why", () => scratch(async (dir) => {
  const file = join(dir, "machine.lock");
  const lock = await takeLock({ file, name: "holder", heldAbove: "", say: () => {} });
  const mark = lock.env[HELD_ENV];
  assert.equal(lockRefusal("x", { [HELD_ENV]: mark, WK_MACHINE_LOCK: file }), "");
  const cases = [
    [{}, /no machine lock mark \(WK_MACHINE_LOCK_HELD is not set\)/],
    [{ WK_MACHINE_LOCK: file }, /no machine lock mark/],
    [{ [HELD_ENV]: "someone", WK_MACHINE_LOCK: file }, /WK_MACHINE_LOCK_HELD="someone" names no pid/],
    [{ [HELD_ENV]: mark }, /WK_MACHINE_LOCK is not set/],
    [{ [HELD_ENV]: mark, WK_MACHINE_LOCK: join(dir, "other.lock") }, /other\.lock is not held/],
    [{ [HELD_ENV]: `holder (pid ${process.pid + 1})`, WK_MACHINE_LOCK: file }, new RegExp(`pid ${process.pid + 1} does not hold it: held by holder \\(pid ${process.pid}`)],
  ];
  for (const [env, why] of cases) {
    const said = lockRefusal("node tools/x.mjs --a", env);
    assert.match(said, why, JSON.stringify(env));
    assert.ok(said.endsWith(`\n${wrapped("node tools/x.mjs --a")}`), said);
  }
  lock.release();
  // A record whose holder no longer runs, or whose pid now runs another process (another start time).
  const dead = Number(spawnSync(process.execPath, ["-e", "console.log(process.pid)"], { encoding: "utf8" }).stdout.trim());
  writeFileSync(file, JSON.stringify({ name: "gone", job: "", started: "t", procs: [{ pid: dead, start: "Mon Jan  1 00:00:00 2001" }] }));
  assert.match(lockRefusal("x", { [HELD_ENV]: `gone (pid ${dead})`, WK_MACHINE_LOCK: file }), new RegExp(`pid ${dead} holds it no longer: it does not run with its recorded start time`));
  writeFileSync(file, JSON.stringify({ name: "reused", job: "", started: "t", procs: [{ pid: process.pid, start: "Mon Jan  1 00:00:00 2001" }] }));
  assert.ok(startTime(process.pid) !== "Mon Jan  1 00:00:00 2001");
  assert.match(lockRefusal("x", { [HELD_ENV]: `reused (pid ${process.pid})`, WK_MACHINE_LOCK: file }), /holds it no longer/);
  writeFileSync(file, "not a record");
  assert.match(lockRefusal("x", { [HELD_ENV]: `reused (pid ${process.pid})`, WK_MACHINE_LOCK: file }), /is no machine lock record/);
}));

test("`held -- <cmd>`: exit 0 under a verified mark, saying nothing; bare, the refusal with the command wrapped (exit 2)", () => scratch(async (dir) => {
  refused(spawnSync(process.execPath, [LOCK, "held", "--", "npm", "test"], { cwd: ROOT, encoding: "utf8", env: ownEnv() }), "npm test");
  const own = await ownLock(dir);
  const r = spawnSync(process.execPath, [LOCK, "held", "--", "npm", "test"], { cwd: ROOT, encoding: "utf8", env: ownEnv(own.env) });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.equal(r.stdout + r.stderr, "");
  // No command, or an argument before the `--` (the removed --timing too): the usage line, exit 2.
  for (const args of [["held"], ["held", "--timing=no", "--", "npm", "test"]]) {
    const bad = spawnSync(process.execPath, [LOCK, ...args], { cwd: ROOT, encoding: "utf8", env: ownEnv(own.env) });
    assert.equal(bad.status, 2, args.join(" "));
    assert.match(bad.stderr, /^usage: .*held -- <command…>/m);
  }
  own.release();
}));

test("whole `npm test` and `npm run sweep` bare: refused before any test file runs; under the lock they run (a made-up copy: package.json, machine-lock, one test file and one pinned asset), and not before the pinned assets are installed", () => scratch(async (dir) => {
  mkdirSync(join(dir, "tools"));
  mkdirSync(join(dir, "tests"));
  copyFileSync(join(ROOT, "package.json"), join(dir, "package.json"));
  copyFileSync(LOCK, join(dir, "tools/machine-lock.mjs"));
  copyFileSync(join(ROOT, "tools/test.mjs"), join(dir, "tools/test.mjs"));
  mkdirSync(join(dir, "tools/lib"));
  copyFileSync(join(ROOT, "tools/lib/timed-tests.mjs"), join(dir, "tools/lib/timed-tests.mjs"));
  copyFileSync(join(ROOT, "tools/world-assets.mjs"), join(dir, "tools/world-assets.mjs"));
  mkdirSync(join(dir, "pipeline/lib"), { recursive: true });
  copyFileSync(join(ROOT, "pipeline/lib/file-inventory.mjs"), join(dir, "pipeline/lib/file-inventory.mjs"));
  writeFileSync(join(dir, "assets.lock.json"), JSON.stringify({ commit: "a".repeat(40), files: { "trees/made-up.txt": digest("made up\n") } }));
  const ran = join(dir, "ran");
  writeFileSync(join(dir, "tests/sentinel.test.mjs"), `import { writeFileSync } from "node:fs";\nwriteFileSync(${JSON.stringify(ran)}, "ran");\n`);
  for (const way of ["way-check", "way-grading", "way-junctions"]) copyFileSync(join(dir, "tests/sentinel.test.mjs"), join(dir, `tests/${way}.test.mjs`));
  // Not as a child of this test run (NODE_TEST_CONTEXT would make node --test skip its files).
  const npmEnv = (extra = {}) => {
    const env = ownEnv(extra);
    delete env.NODE_TEST_CONTEXT;
    return env;
  };
  refused(spawnSync("npm", ["test"], { cwd: dir, encoding: "utf8", env: npmEnv() }), "npm test");
  assert.equal(existsSync(ran), false, "a test file ran bare");
  refused(spawnSync("npm", ["run", "sweep"], { cwd: dir, encoding: "utf8", env: npmEnv() }), "npm run sweep");
  assert.equal(existsSync(ran), false, "a sweep file ran bare");
  const own = await ownLock(dir);
  const without = spawnSync("npm", ["test"], { cwd: dir, encoding: "utf8", env: npmEnv(own.env) });
  assert.equal(without.status, 2, without.stdout + without.stderr);
  assert.match(without.stderr, /game\/trees\/made-up\.txt is not installed: run node tools\/world-assets\.mjs install/);
  assert.equal(existsSync(ran), false, "a test file ran without the assets");
  mkdirSync(join(dir, "game/trees"), { recursive: true });
  writeFileSync(join(dir, "game/trees/made-up.txt"), "made up\n");
  const r = spawnSync("npm", ["test"], { cwd: dir, encoding: "utf8", env: npmEnv(own.env) });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.equal(existsSync(ran), true, r.stdout + r.stderr);
  own.release();
}));

test("tools/godot-tests.mjs and compare-builds.mjs bare: refused, nothing written to --out; godot-tests under the lock runs", () => scratch(async (dir) => {
  const out = join(dir, "out");
  // The one input the runner takes (--earth-real, PHP-218; was --tilesets and --place): lod_test needs none of it.
  mkdirSync(join(dir, "tiles"));
  writeFileSync(join(dir, "tiles", "tileset.json"), "{}");
  const g = ["tools/godot-tests.mjs", `--godot=${FAKE}`, `--earth-real=${join(dir, "tiles", "tileset.json")}`, `--out=${out}`, "--only=lod_test"];
  // godot-tests runs in a made-up set-up copy of this checkout (PHP-288: it refuses a worktree not set up first).
  const wt = setUpCopy(join(dir, "wt"));
  refused(spawnSync(process.execPath, g, { cwd: wt, encoding: "utf8", env: ownEnv() }), `node ${g.join(" ")}`);
  assert.equal(existsSync(out), false);
  const c = ["tools/compare-builds.mjs", "--base=origin/main", "--head=HEAD", `--places=${join(dir, "places.json")}`, `--out=${out}`];
  refused(spawnSync(process.execPath, c, { cwd: ROOT, encoding: "utf8", env: ownEnv() }), `node ${c.join(" ")}`);
  assert.equal(existsSync(out), false);
  const own = await ownLock(dir);
  const r = spawnSync(process.execPath, g, { cwd: wt, encoding: "utf8", env: ownEnv({ ...own.env, FAKE_GODOT: "pass" }) });
  own.release();
  assert.equal(r.status, 3, r.stdout + r.stderr);
  assert.ok(existsSync(out));
}));

test("a build of a place with no `made-up` marker beside its place.json (a real place) is refused bare; with the marker (a made-up place) it builds bare", () => scratch(async (dir) => {
  const place = writeSliceSynthetic(join(dir, "src"));
  rmSync(join(dir, "src", MADE_UP), { force: true });
  const out = join(dir, "out");
  const bare = spawnSync(process.execPath, ["pipeline/build-slice.mjs", place, out, `--start=${START_CELL}`], { cwd: ROOT, encoding: "utf8", env: ownEnv() });
  refused(bare, `node pipeline/build-slice.mjs ${place} ${out} --start=${START_CELL}`);
  assert.equal(existsSync(out), false);
  writeFileSync(join(dir, "src", MADE_UP), "a made-up place\n");
  const built = await new Promise((done) => {
    const p = spawn(process.execPath, ["pipeline/build-slice.mjs", place, out, `--start=${START_CELL}`], { cwd: ROOT, env: ownEnv() });
    let said = "";
    p.stdout.on("data", (c) => (said += c));
    p.stderr.on("data", (c) => (said += c));
    p.on("exit", (code) => done({ code, said }));
  });
  assert.equal(built.code, 0, built.said);
  assert.ok(existsSync(join(out, "world.json")));
}));

test("a deck derive of a place with no `made-up` marker (a real place) is refused bare, nothing written", () => scratch(async (dir) => {
  const { place, points, survey } = writeDeckPlace(join(dir, "src"));
  rmSync(join(dir, "src", MADE_UP), { force: true });
  const r = spawnSync(process.execPath, ["pipeline/derive-decks.mjs", place, points, `--survey=${survey}`], { cwd: ROOT, encoding: "utf8", env: ownEnv() });
  refused(r, `node pipeline/derive-decks.mjs ${place} ${points} --survey=${survey}`);
}));
