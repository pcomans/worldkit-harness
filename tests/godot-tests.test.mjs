// tools/godot-tests.mjs, the one command that runs every test: every file
// Git sees under game/tests/ is in its list (a new test cannot be
// forgotten); only a whole run where every entry ran and passed exits 0,
// so a "not run" (a window test where no window can open among them) or a declared known failure
// never looks like a pass; and a declared red is red only when it fails
// exactly as declared.

import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";

import { ENTRIES, NOT_TESTS, choose, ending, godotArgs, judgeRed, maskRed, redOf, stepVerdict, stillRunning, testFiles, unlisted, windowHere } from "../tools/godot-tests.mjs";
import { ownEnv, ownLock } from "./own-env.mjs";
import { setUpCopy } from "./fixtures/set-up-worktree.mjs";

// godot-tests is heavy: it runs only under a lock, here this process's own (light: a fake Godot).
const OWN_DIR = mkdtempSync(join(tmpdir(), "worldkit-godot-tests-lock-"));
const OWN = await ownLock(OWN_DIR);
after(() => {
  OWN.release();
  rmSync(OWN_DIR, { recursive: true, force: true });
});

const ROOT = new URL("../", import.meta.url).pathname;
const FAKE = join(ROOT, "tests/fixtures/fake-godot.mjs");
// The command runs in a made-up set-up copy of this checkout (PHP-288: it refuses a worktree not set up first),
// so these tests need no real Godot import or built decoder here.
const WT = setUpCopy(join(OWN_DIR, "wt"));
/** A declared red as an entry carries one (the list declares none since
 * PHP-218: tiles3d_compare_test's went with the converted tilesets). */
const compare = { id: "tiles3d_compare_test", test: "tiles3d_compare_test", red: { reason: "made up", failures: ["grid border <cell>.l2 | <cell>.l2: x", "grid border <cell>-se.l1 | <cell>.l2: y"] } };
/** The declared failures as the test prints them, with made-up cell codes. */
const RED = compare.red.failures.map((f) => f.replaceAll("<cell>", "16/2/10"));
/** Every entry's id: a whole run's chosen entries. */
const IDS = ENTRIES.map((e) => e.id);

/** The command with the stand-in Godot behaving as `how`. */
function command(how, ...args) {
  return commandWith({}, how, ...args);
}

/** The same with `env` added to the environment. */
function commandWith(env, how, ...args) {
  const out = mkdtempSync(join(tmpdir(), "worldkit-godot-tests-"));
  try {
    return spawnSync(process.execPath, ["tools/godot-tests.mjs", `--godot=${FAKE}`, `--out=${out}`, ...args],
      { cwd: WT, encoding: "utf8", timeout: 60000, env: ownEnv({ ...OWN.env, FAKE_GODOT: how, ...env }) });
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
}

/** The stand-in's test output for failures `list` (see fake-godot.mjs). */
const failures = (list, more = "") => `failures:${list.join(";")}${more}`;

test("every file Git sees under game/tests/ is in the list, and every file the list names is there", () => {
  assert.deepEqual(unlisted(testFiles()), { unnamed: [], missing: [] });
});

test("a new file under game/tests/, in a sub-folder too, that the list does not name is caught", () => {
  assert.deepEqual(unlisted([...testFiles(), "new_test.gd", "sub/other_test.gd"]).unnamed, ["new_test.gd", "sub/other_test.gd"]);
});

test("the list check sees a test file Git does not track yet (not one Git ignores: a known limit)", () => {
  const repo = mkdtempSync(join(tmpdir(), "worldkit-test-files-"));
  try {
    const git = (...a) => execFileSync("git", a, { cwd: repo, encoding: "utf8" });
    git("init", "-q");
    mkdirSync(join(repo, "game/tests/sub"), { recursive: true });
    for (const f of ["tracked_test.gd", "sub/new_test.gd", "ignored_test.gd", "tracked_test.gd.uid"]) writeFileSync(join(repo, "game/tests", f), "");
    writeFileSync(join(repo, ".gitignore"), "ignored_test.gd\n");
    git("add", "game/tests/tracked_test.gd");
    assert.deepEqual(testFiles(repo), ["sub/new_test.gd", "tracked_test.gd"]);
  } finally {
    rmSync(repo, { recursive: true, force: true });
  }
});

test("no web entry (web is postponed, the owner 2026-12-02: game/README.md, Tests): no group, no browser test, no export, no file under web/, no playwright", () => {
  const c = new Proxy({}, { get: (_, k) => `<${String(k)}>` });
  for (const e of ENTRIES) {
    assert.equal(e.group, undefined, e.id);
    assert.ok(e.kind === "godot" || e.kind === "node", `${e.id}: kind ${e.kind}`);
    assert.ok(!e.id.startsWith("export:") && !/web/.test(e.id), e.id);
    assert.ok(!e.files.some((f) => f.startsWith("web/")), e.id);
    assert.equal(e.needs, undefined, e.id);
    const words = [...(e.args ?? e.cmd)(c, {}), ...(e.before?.cmd(c) ?? [])].join(" ");
    assert.doesNotMatch(words, /playwright|export_web|game\/tests\/web\//, e.id);
  }
  assert.ok(!Object.keys(NOT_TESTS).some((f) => f.startsWith("web/")), "a file under web/ in NOT_TESTS");
});

test("choose: a whole run is every entry; --only the entries it names, in the list's order", () => {
  const ids = (x) => x.map((e) => e.id);
  assert.deepEqual(ids(choose([])), IDS);
  assert.deepEqual(ids(choose(["lod_test"])), ["lod_test"]);
  assert.deepEqual(ids(choose(["run_options_test", "lod_test"])), ["run_options_test", "lod_test"]);
  assert.deepEqual(ids(choose(["shadow_test"])), ["shadow_test:forward_plus", "shadow_test:gl_compatibility"]);
});

test("the last line and exit code: 0 only for a whole run, every entry passed; a not run, an interruption are not green; --only all passed is 3", () => {
  const all = Object.fromEntries(ENTRIES.map((e) => [e.id, "passed"]));
  assert.deepEqual(ending(IDS, all, [], ""), { line: `ALL RAN AND PASSED: ${ENTRIES.length} passed, 0 failed, 0 not run, 0 known red (declared failures, not passes)`, code: 0 });
  assert.equal(ending(IDS, { ...all, lod_test: "failed" }, [], "").code, 1);
  assert.match(ending(IDS, { ...all, lod_test: "failed" }, [], "").line, /^NOT GREEN: /);
  // A whole run with a window test not run (no window here): not green.
  assert.deepEqual(ending(IDS, { ...all, lod_test: "not run" }, [], ""), { line: `NOT GREEN: ${ENTRIES.length - 1} passed, 0 failed, 1 not run, 0 known red (declared failures, not passes)`, code: 1 });
  const one = { lod_test: "passed" };
  assert.deepEqual(ending(["lod_test"], one, ["lod_test"], ""), { line: "PASSED, ONLY lod_test: 1 passed, 0 failed, 0 not run, 0 known red (declared failures, not passes)", code: 3 });
  assert.equal(ending(["lod_test"], one, ["lod_test"], "SIGINT").code, 1, "interrupted");
  assert.match(ending(["lod_test"], one, ["lod_test"], "SIGINT").line, /^NOT GREEN: .*; interrupted \(SIGINT\); only lod_test$/);
  // A whole run interrupted says so too.
  assert.match(ending(IDS, all, [], "SIGHUP").line, /^NOT GREEN: .*; interrupted \(SIGHUP\)$/);
  assert.equal(ending(["lod_test", "run_options_test"], { lod_test: "passed", run_options_test: "not run" }, ["lod_test", "run_options_test"], "").code, 1);
  assert.equal(ending(["lod_test"], { lod_test: "red" }, ["lod_test"], "").code, 1);
  // No last line speaks of a web group.
  for (const r of [ending(IDS, all, [], ""), ending(IDS, { ...all, touch_test: "red" }, [], ""), ending(IDS, { ...all, lod_test: "failed" }, [], "")]) assert.doesNotMatch(r.line, /web/i);
});

test("the command: --web and --playwright are no arguments (web is postponed): refused, exit 2, nothing run", () => {
  for (const a of ["--web", "--playwright=/no/such/playwright", "--web=1", "--with-web", "--group=web"]) {
    const r = command("pass", a, "--only=lod_test");
    assert.equal(r.status, 2, `${a}: ${r.stdout}${r.stderr}`);
    assert.match(r.stderr, new RegExp(`unknown or empty argument ${a.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&")}`), a);
    assert.doesNotMatch(r.stdout, /^PASSED/m, a);
  }
});

test("the command: a run says nothing of a web group", () => {
  const r = command("pass", "--only=lod_test");
  assert.equal(r.status, 3, r.stdout + r.stderr);
  assert.doesNotMatch(r.stdout, /web/i);
});

test("a whole run whose only non-passes are declared reds exits 4, its own last line; with a failure, a not run or an interruption beside them it is not green", () => {
  const all = Object.fromEntries(ENTRIES.map((e) => [e.id, "passed"]));
  const reds = { ...all, touch_test: "red", ui_wrap_test: "red" };
  assert.deepEqual(ending(IDS, reds, [], ""), { line: `ALL RAN, ONLY DECLARED REDS FAILED: ${ENTRIES.length - 2} passed, 0 failed, 0 not run, 2 known red (declared failures, not passes)`, code: 4 });
  for (const [results, interrupted, what] of [
    [{ ...reds, piece_test: "failed" }, "", "a failure"],
    [{ ...reds, lod_test: "not run" }, "", "a not run"],
    [reds, "SIGINT", "an interruption"],
  ]) {
    const r = ending(IDS, results, [], interrupted);
    assert.equal(r.code, 1, what);
    assert.match(r.line, /^NOT GREEN: /, what);
  }
  // A limited run is never 4: --only with a red stays not green.
  assert.equal(ending(["touch_test"], { touch_test: "red" }, ["touch_test"], "").code, 1);
});

test("the last line counts the entries chosen, not the results given: none chosen, a chosen entry with no result, or a result for an entry not chosen is never green", () => {
  assert.equal(ending([], {}, [], "").code, 1, "a whole run with no entries");
  assert.match(ending([], {}, [], "").line, /^NOT GREEN: .*no entry chosen/);
  assert.equal(ending([], {}, ["lod_test"], "").code, 1, "a limited run with no entries");
  const short = Object.fromEntries(IDS.slice(1).map((id) => [id, "passed"]));
  assert.equal(ending(IDS, short, [], "").code, 1, "one chosen entry without a result");
  assert.match(ending(IDS, short, [], "").line, new RegExp(`^NOT GREEN: .*no result for ${IDS[0]}`));
  assert.equal(ending(IDS, { ...short, [IDS[0]]: "red" }, [], "").code, 4, "the same with its result: only a declared red");
  assert.equal(ending(["lod_test"], { lod_test: "passed", run_options_test: "failed" }, ["lod_test"], "").code, 1, "a result for an entry not chosen");
});

test("the last line names why: an entry chosen twice, a result with no known status", () => {
  for (const [ids, results, why] of [
    [["lod_test", "lod_test"], { lod_test: "passed" }, /lod_test chosen twice/],
    [["lod_test"], { lod_test: undefined }, /lod_test: no known status \(undefined\)/],
    [["lod_test"], { lod_test: "skipped" }, /lod_test: no known status \(skipped\)/],
  ]) {
    const r = ending(ids, results, ["lod_test"], "");
    assert.equal(r.code, 1, String(why));
    assert.match(r.line, new RegExp(`^NOT GREEN: .*${why.source}`), String(why));
  }
});

test("the window tests: surface_decode_test, swatch_mapping_test and shadow_test on both renderers, capture_test and view_capture_test, where_indicator_test on a desktop and a touch screen, and tree_far_levels_test, never --headless; every other Godot test headless", () => {
  const c = { out: "/o", earthReal: "/e/tiles/tileset.json" };
  const windowed = ENTRIES.filter((e) => e.window).map((e) => e.id);
  assert.deepEqual(windowed, ["where_indicator_test", "where_indicator_test:touch", "tree_far_levels_test", "surface_decode_test:forward_plus", "surface_decode_test:gl_compatibility", "swatch_mapping_test:forward_plus", "swatch_mapping_test:gl_compatibility", "shadow_test:forward_plus", "shadow_test:gl_compatibility", "capture_test", "view_capture_test"]);
  for (const e of ENTRIES.filter((x) => x.kind === "godot")) {
    const args = godotArgs(e, c);
    assert.equal(args.includes("--headless"), !e.window, e.id);
    assert.deepEqual(args.slice(0, e.window ? 2 : 3), e.window ? ["--path", "game"] : ["--headless", "--path", "game"], e.id);
  }
  assert.deepEqual(godotArgs(ENTRIES.find((e) => e.id === "shadow_test:gl_compatibility"), c).slice(2, 4), ["--rendering-method", "gl_compatibility"]);
});

test("windowHere: WH_NO_WINDOW, a macOS session without the desktop, Linux without a display: no window, saying why; else one", () => {
  const aqua = () => "Aqua";
  assert.equal(windowHere({}, "darwin", aqua), "");
  assert.match(windowHere({ WH_NO_WINDOW: "1" }, "darwin", aqua), /^WH_NO_WINDOW is set/);
  assert.match(windowHere({}, "darwin", () => "Background"), /no desktop session here \(launchctl managername: Background\)/);
  assert.match(windowHere({}, "darwin", () => { throw new Error("no launchctl"); }), /launchctl managername failed: no launchctl/);
  assert.equal(windowHere({ DISPLAY: ":0" }, "linux"), "");
  assert.equal(windowHere({ WAYLAND_DISPLAY: "wayland-0" }, "linux"), "");
  assert.match(windowHere({}, "linux"), /neither DISPLAY nor WAYLAND_DISPLAY/);
  assert.match(windowHere({ WH_NO_WINDOW: "1", DISPLAY: ":0" }, "linux"), /^WH_NO_WINDOW is set/);
});

test("the command: a staged build (the stages demo, deleted 2026-12-04) as the world tree input, its world.json stating left_out or stage, makes the entry NOT RUN, naming it; a full build runs", () => {
  const dir = mkdtempSync(join(tmpdir(), "worldkit-godot-tests-staged-"));
  try {
    const tree = (name, world) => {
      mkdirSync(join(dir, name, "tiles"), { recursive: true });
      writeFileSync(join(dir, name, "tiles", "tileset.json"), JSON.stringify({ metadata: { class: "world", properties: {} } }));
      writeFileSync(join(dir, name, "world.json"), JSON.stringify(world));
      return join(dir, name, "tiles", "tileset.json");
    };
    const staged = tree("a", { format: "world-harness/world", stage: "ways", left_out: ["map-but-roads", "heights"] });
    const full = tree("b", { format: "world-harness/world" });
    const r = command("pass", "--only=earth_place_test", `--earth-real=${staged}`);
    assert.equal(r.status, 1, r.stdout + r.stderr);
    assert.match(r.stdout, new RegExp(`^NOT RUN +earth_place_test: needs --earth-real: the game's tests read a whole build: ${dir}/a/world\\.json states stage ways, left_out map-but-roads, heights: a staged build of the stages demo, deleted 2026-12-04: rebuild it as a full build \\(no --stage\\)$`, "m"));
    assert.match(r.stdout, /^NOT GREEN: /m);
    assert.match(command("pass", "--only=earth_place_test", `--earth-real=${full}`).stdout, /^PASSED +earth_place_test/m);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the command: where no window can open, the window tests are NOT RUN, saying why; never green", () => {
  const r = commandWith({ WH_NO_WINDOW: "1" }, "pass", "--only=surface_decode_test,view_capture_test");
  assert.equal(r.status, 1, r.stdout + r.stderr);
  for (const id of ["surface_decode_test:forward_plus", "surface_decode_test:gl_compatibility", "view_capture_test"]) assert.match(r.stdout, new RegExp(`^NOT RUN +${id}: needs a window: WH_NO_WINDOW is set \\(1\\)$`, "m"));
  assert.match(r.stdout, /^NOT GREEN: 0 passed, 0 failed, 3 not run/m);
});

test("a declared red: red only with exactly the declared failures, in one list", () => {
  const failed = { status: "failed", why: "tiles3d_compare_test failed (exit 1)" };
  const out = (blocks) => `${blocks.map((b) => `FAILURES: ${b.length}\n${b.map((l) => `  FAIL ${l}`).join("\n")}`).join("\n")}\ntiles3d_compare_test: FAIL\n`;
  assert.equal(judgeRed(compare, failed, out([RED])), "red");
  assert.match(judgeRed(compare, failed, out([[...RED, "grid border 16/2/10.l0 | 16/2/10-se.l0: today's shared vertex (1, 2, 3) drawn as (1, 2, 3) and (1, 2, 3) (in, NOT in)"]])), /a failure not declared: grid border <cell>.l0 \| <cell>-se.l0/);
  assert.match(judgeRed(compare, failed, out([RED.slice(1)])), /a declared failure did not happen/);
  assert.match(judgeRed(compare, failed, out([["exact border a | b: x"], RED])), /2 FAILURES lists/);
  assert.match(judgeRed(compare, failed, `FAILURES: ${RED.length + 1}\n${RED.map((l) => `  FAIL ${l}`).join("\n")}\n  ... and 1 more\ntiles3d_compare_test: FAIL\n`), /the list holds/);
  assert.match(judgeRed(compare, { status: "passed", why: "" }, ""), /declared red but passed/);
  assert.match(judgeRed(compare, { status: "failed", why: "tiles3d_compare_test logged an error after its final line: ERROR: x" }, out([RED])), /logged an error after its final line/);
  // A declared failure listed twice (the count says so too): not as declared.
  assert.match(judgeRed(compare, failed, out([[...RED, RED[0]]])), /2 times, declared 1/);
  // A failure declared several times (masked texts can be alike): red only that many times.
  const twice = { ...compare, red: { ...compare.red, failures: [...compare.red.failures, compare.red.failures[0]] } };
  assert.equal(judgeRed(twice, failed, out([[...RED, RED[0]]])), "red");
  assert.match(judgeRed(twice, failed, out([RED])), /1 times, declared 2/);
  assert.match(judgeRed(twice, failed, out([[...RED, RED[0], RED[0]]])), /3 times, declared 2/);
  // Anything printed after the final line, not only an error.
  for (const late of ["  FAIL grid border <cell>.l0 | <cell>.l1: a new fault", "WARNING: something", "some text"]) {
    assert.match(judgeRed(compare, failed, `${out([RED])}${late}\n`), /printed after its final line/, late);
  }
  assert.equal(judgeRed(compare, failed, `${out([RED])}\n  \n`), "red", "blank lines after it");
});

test("a declared red is built from [ticket, failure] pairs: each failure line its own ticket; one without a ticket refused", () => {
  const r = redOf([["PHP-248", "a: x"], ["PHP-262", "b: y"], ["PHP-248", "a: x"]]);
  assert.deepEqual(r.failures, ["a: x", "b: y", "a: x"]);
  assert.deepEqual(r.tickets, ["PHP-248", "PHP-262", "PHP-248"]);
  assert.equal(r.reason, "known reds, each on its own ticket: PHP-248 (2 lines), PHP-262 (1 line)");
  assert.deepEqual(redOf([["msg_00000000-0000-4000-8000-000000000000_1", "a: x"]]).tickets, ["msg_00000000-0000-4000-8000-000000000000_1"]);
  for (const bad of [[["", "a: x"]], [["PHP-1"]], [["PHP-1", ""]], [], [["PHP-1", "a", "b"]]]) assert.throws(() => redOf(bad), /declared red/, JSON.stringify(bad));
  // Every entry's red in the list is built so: a ticket per line.
  for (const e of ENTRIES.filter((x) => x.red)) assert.equal(e.red.tickets?.length, e.red.failures.length, `${e.id}: a ticket per failure line`);
});

test("a step's verdict: exit 0 passed; any other exit (75, once a browser test's \"not run\", among them) failed; a process not confirmed gone named, stopped or not", () => {
  const ok = { code: 0, signal: null, startError: "", stopped: "", leftover: false, drained: true, unsure: [] };
  assert.equal(stepVerdict("s", ok).status, "passed");
  assert.deepEqual(stepVerdict("s", { ...ok, code: 75 }), { status: "failed", why: "exit 75" });
  assert.equal(stepVerdict("s", { ...ok, code: 1 }).status, "failed");
  assert.equal(stepVerdict("s", { ...ok, drained: false }).status, "failed");
  assert.equal(stepVerdict("s", { ...ok, stopped: "not over after 1 s" }).status, "not run");
  for (const stopped of ["", "not over after 1 s"]) {
    const v = stepVerdict("s", { ...ok, code: null, signal: "SIGKILL", stopped, unsure: ["4242"] });
    assert.equal(v.status, "failed", stopped);
    assert.deepEqual(v.unsure, ["4242"]);
    assert.match(v.why, /its process 4242 still runs/);
  }
});

test("stillRunning: a live process is still running, an ended one is not", () => {
  const p = spawnSync(process.execPath, ["-e", "console.log(process.pid)"], { encoding: "utf8" });
  assert.deepEqual(stillRunning([String(process.pid), p.stdout.trim()]), [String(process.pid)]);
});

test("the command: a passing test PASSED; a run limited by --only exits 3, the last line says only that one ran", () => {
  const r = command("pass", "--only=lod_test");
  assert.equal(r.status, 3, r.stdout + r.stderr);
  assert.match(r.stdout, /^PASSED +lod_test$/m);
  assert.match(r.stdout, /^PASSED, ONLY lod_test: 1 passed/m);
  assert.doesNotMatch(r.stdout, /ALL RAN/);
});

test("the command: a failing test FAILED, exit 1", () => {
  const r = command("fail", "--only=lod_test");
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stdout, /^FAILED +lod_test: lod_test failed/m);
  assert.match(r.stdout, /^NOT GREEN: /m);
});

test("the command: an input an entry needs, not given or not there, makes it NOT RUN, naming it; never green", () => {
  for (const [args, line] of [
    [["--only=earth_place_test"], /^NOT RUN +earth_place_test: needs --earth-real, not given$/m],
    [["--only=earth_place_test", "--earth-real=/no/such/world/tiles/tileset.json"], /^NOT RUN +earth_place_test: needs --earth-real: \/no\/such\/world\/tiles\/tileset.json is not there$/m],
  ]) {
    const r = command("pass", ...args);
    assert.equal(r.status, 1, r.stdout + r.stderr);
    assert.match(r.stdout, line);
    assert.match(r.stdout, /^NOT GREEN: /m);
    assert.doesNotMatch(r.stdout + r.stderr, /skip/i);
  }
});

test("the command: the inputs of the place modes (PHP-218: the one loader) are no arguments: refused, exit 2, nothing run", () => {
  for (const a of ["--tilesets=/t", "--place=/p", "--other-tilesets=/t", "--other-place=/p", "--context-place=/p", "--pieces-place=/p", "--sea-place=/p", "--pier-place=/p", "--parts-place=/p", "--building-place=/p", "--objects-place=/p", "--earth-repeat=/r"]) {
    const r = command("pass", a, "--only=lod_test");
    assert.equal(r.status, 2, `${a}: ${r.stdout}${r.stderr}`);
    assert.match(r.stderr, new RegExp(`unknown or empty argument ${a.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&")}`), a);
    assert.doesNotMatch(r.stdout, /PASSED|FAILED/, a);
  }
});

test("the command: --only with no names, or only commas, is refused", () => {
  for (const only of ["--only=", "--only=,", "--only=,,"]) {
    const r = command("pass", only);
    assert.equal(r.status, 2, `${only}: ${r.stdout}${r.stderr}`);
  }
});

test("the command: an entry not run (its first step failed) makes the exit 1", () => {
  // host_test's first step writes its made-up world through node (tests/made-up-world-tree.mjs): with a PATH that
  // holds ps and git alone (the runner's lock check and its list check need them), node is not found and the step fails.
  const dir = mkdtempSync(join(tmpdir(), "worldkit-godot-tests-step-"));
  try {
    mkdirSync(join(dir, "tiles"));
    writeFileSync(join(dir, "tiles", "tileset.json"), "{}");
    mkdirSync(join(dir, "bin"));
    for (const tool of ["ps", "git"]) symlinkSync(execFileSync("/usr/bin/which", [tool], { encoding: "utf8" }).trim(), join(dir, "bin", tool));
    const r = commandWith({ PATH: join(dir, "bin") }, "pass", "--only=host_test", `--earth-real=${join(dir, "tiles", "tileset.json")}`);
    assert.equal(r.status, 1, r.stdout + r.stderr);
    assert.match(r.stdout, /^NOT RUN +host_test: its first step/m);
    assert.match(r.stdout, /^NOT GREEN: 0 passed, 0 failed, 1 not run/m);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});





test("the command in a worktree not set up (PHP-288): refused before anything runs, naming each missing piece it needs and its fix", () => {
  // A made-up set-up copy of this checkout whose project was never imported (tools/validate, which it does not use,
  // may be bare: it is not asked for).
  const dir = mkdtempSync(join(tmpdir(), "worldkit-godot-tests-setup-"));
  try {
    const wt = setUpCopy(join(dir, "wt"), { imported: false });
    rmSync(join(wt, "tools/validate/node_modules"), { force: true });
    const out = join(dir, "out");
    const r = spawnSync(process.execPath, [join(wt, "tools/godot-tests.mjs"), `--godot=${FAKE}`, `--out=${out}`, "--only=lod_test"],
      { cwd: wt, encoding: "utf8", timeout: 60000, env: ownEnv({ ...OWN.env, FAKE_GODOT: "pass" }) });
    assert.equal(r.status, 2, r.stdout + r.stderr);
    assert.match(r.stderr, /^REFUSED: this worktree is not set up \(docs\/PRACTICES\.md, Setup\); 1 piece missing/m);
    assert.match(r.stderr, /Godot import: no game\/\.godot\/global_script_class_cache\.cfg/);
    assert.doesNotMatch(r.stderr, /tools\/validate/);
    assert.equal(r.stdout, "");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the command: an unknown entry: refused", () => {
  const u = command("pass", "--only=no_such_test");
  assert.equal(u.status, 2, u.stdout + u.stderr);
});

test("the command: its output closed (a reader gone, EPIPE) ends the running test's group; nothing is left running", async () => {
  const out = mkdtempSync(join(tmpdir(), "worldkit-godot-tests-"));
  const pidsFile = join(out, "pids");
  try {
    // run_options_test passes and its PASSED line meets the closed pipe while
    // lod_test (next) hangs with a child.
    const p = spawn(process.execPath, ["tools/godot-tests.mjs", `--godot=${FAKE}`, `--out=${out}`, "--only=run_options_test,lod_test"],
      { cwd: WT, stdio: ["ignore", "pipe", "pipe"], env: ownEnv({ ...OWN.env, FAKE_GODOT: "run_options_test=pass,lod_test=child-hang", FAKE_PIDS: pidsFile }) });
    p.stdout.destroy();
    let err = "";
    p.stderr.on("data", (c) => { err += c; });
    let timer;
    const code = await Promise.race([new Promise((done) => p.on("close", done)), new Promise((r) => { timer = setTimeout(() => r("still running"), 30000); })]);
    clearTimeout(timer);
    if (code === "still running") p.kill("SIGKILL");
    const pids = [...readFileSync(pidsFile, "utf8").matchAll(/^(?:LEADER|CHILD) (\d+)$/gm)].map((m) => Number(m[1]));
    const left = [];
    for (const pid of pids) {
      for (let i = 0; i < 50 && stillRunning([pid]).length > 0; i++) await new Promise((r) => setTimeout(r, 100));
      if (stillRunning([pid]).length > 0) {
        left.push(pid);
        process.kill(pid, "SIGKILL");
      }
    }
    // lod_test's stand-in may be ended before it writes its pid; one left
    // behind (the command gone, its group not ended) writes it.
    assert.ok(pids.length >= 1, `run_options_test's stand-in did not start: the case did not happen\n${err}`);
    assert.deepEqual(left, [], `processes were left running (killed by the test)\n${err}`);
    assert.equal(code, 1, err);
    assert.match(readFileSync(join(out, "summary.txt"), "utf8"), /^NOT RUN +lod_test: .*interrupted \(the command's output closed: EPIPE\)/m);
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
});

test("maskRed: a T2 address becomes <cell>, an OSM id stays; a script error loses its line number and out-of-bounds index", () => {
  assert.equal(maskRed("grid border 16/2/10-se.l0 | 16/3/10.l2: x"), "grid border <cell>-se.l0 | <cell>.l2: x");
  assert.equal(maskRed("w123456789 at [1, 2]"), "w123456789 at [1, 2]");
  assert.equal(
    maskRed("script error: Out of bounds get index '48038396025285290' (on base: 'PackedByteArray') at res://scripts/tiles3d/tiles3d_subtree.gd:125 in _bit"),
    "script error: Out of bounds get index <n> (on base: 'PackedByteArray') at res://scripts/tiles3d/tiles3d_subtree.gd in _bit",
  );
  assert.equal(maskRed("script error: Out of bounds set index '-1' (on base: 'Array') at res://a/b_c.gd:7 in f"), "script error: Out of bounds set index <n> (on base: 'Array') at res://a/b_c.gd in f");
  // Only a script's line and an out-of-bounds index: other numbers stay.
  assert.equal(maskRed("x: index '42' at res://a.gd, 125 of 3"), "x: index '42' at res://a.gd, 125 of 3");
});

test("--fail-fast: the first entry FAILED stops the run: the entries after it NOT RUN, naming why, its log's last lines printed, never green", () => {
  const r = command("lod_test=fail", "--only=run_options_test,lod_test,touch_test", "--fail-fast");
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stdout, /^PASSED +run_options_test$/m);
  assert.match(r.stdout, /^FAILED +lod_test: /m);
  assert.match(r.stdout, /^the last lines of lod_test's log \(.*lod_test\.log\):\n(\|.*\n)*\| lod_test: FAIL$/m);
  assert.match(r.stdout, /^NOT RUN +touch_test: the command was interrupted \(--fail-fast: lod_test FAILED\)$/m);
  assert.match(r.stdout.trimEnd().split("\n").at(-1), /^NOT GREEN: 1 passed, 1 failed, 1 not run, .*interrupted \(--fail-fast: lod_test FAILED\)/);
});

test("--fail-fast: an entry NOT RUN stops the run too (it blocks a landing as a failure does)", () => {
  const r = command("pass", "--only=earth_place_test,lod_test", "--fail-fast");
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stdout, /^NOT RUN +earth_place_test: needs --earth-real, not given$/m);
  assert.match(r.stdout, /^NOT RUN +lod_test: the command was interrupted \(--fail-fast: earth_place_test NOT RUN\)$/m);
});

test("without --fail-fast the run goes on past a failure and runs every entry", () => {
  const r = command("lod_test=fail", "--only=run_options_test,lod_test,touch_test");
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stdout, /^FAILED +lod_test: /m);
  assert.match(r.stdout, /^PASSED +touch_test$/m);
  assert.doesNotMatch(r.stdout, /fail-fast/);
});


test("a signal to the command ends the running Godot's group at once, a Godot that ignores SIGTERM too (no grace a caller's own kill could race)", async () => {
  const out = mkdtempSync(join(tmpdir(), "worldkit-godot-tests-"));
  const pidsFile = join(out, "pids");
  writeFileSync(pidsFile, "");
  try {
    const p = spawn(process.execPath, ["tools/godot-tests.mjs", `--godot=${FAKE}`, `--out=${out}`, "--only=lod_test"],
      { cwd: WT, stdio: ["ignore", "pipe", "pipe"], env: ownEnv({ ...OWN.env, FAKE_GODOT: "ignore-term-hang", FAKE_PIDS: pidsFile }) });
    const closed = new Promise((r) => p.on("close", r));
    let leader = 0;
    for (let i = 0; i < 200 && !leader; i++) {
      await new Promise((r) => setTimeout(r, 50));
      leader = Number(readFileSync(pidsFile, "utf8").match(/^LEADER (\d+)$/m)?.[1] ?? 0);
    }
    assert.ok(leader, "the stand-in never started: the case did not happen");
    const t0 = Date.now();
    p.kill("SIGTERM");
    while (stillRunning([leader]).length > 0 && Date.now() - t0 < 4000) await new Promise((r) => setTimeout(r, 50));
    const gone = stillRunning([leader]).length === 0;
    if (!gone) process.kill(leader, "SIGKILL");
    assert.ok(gone && Date.now() - t0 < 2500, `the Godot that ignores SIGTERM was still running ${Date.now() - t0} ms after the signal`);
    await closed;
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
});
