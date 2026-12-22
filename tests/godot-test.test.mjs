// tools/godot-test.mjs, the one way a Godot test is run: a run passes only
// with the test's own final "<name>: PASS" line, exit 0 and no error after
// that line. Godot exits 0 when a script fails to parse, so that must fail
// here. Its process group ends at the deadline, children too.

import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { deadlineFrom, judge } from "../tools/lib/godot-run.mjs";
import { STOP_GRACE_S, startInGroup, stillInGroup } from "../tools/lib/run-in-group.mjs";

const ROOT = new URL("../", import.meta.url);
const FAKE = new URL("tests/fixtures/fake-godot.mjs", ROOT).pathname;
const runnerArgs = (own) => ["tools/godot-test.mjs", `--godot=${FAKE}`, ...own, "--", "--headless", "--path", "game", "--script", "res://tests/some_test.gd"];
/** The stand-in's environment: its mode, and a file of its own where it
 * adds its processes' pids (FAKE_PIDS: a killed runner cannot lose them). */
const env = (how) => ({ ...process.env, FAKE_GODOT: how, FAKE_PIDS: join(mkdtempSync(join(tmpdir(), "worldkit-godot-test-")), "pids") });
// A runner still going after 20 s is killed (SIGKILL: one that hangs must
// not hang the test); the stand-in's own processes are ended by leftRunning.
const run = (how, ...own) => {
  const e = env(how);
  return { ...spawnSync(process.execPath, runnerArgs(own), { cwd: ROOT, encoding: "utf8", timeout: 20000, killSignal: "SIGKILL", env: e }), pidsFile: e.FAKE_PIDS };
};

/** The pids the stand-in printed for `role` (LEADER, CHILD, ESCAPED). */
const pids = (out, role) => [...out.matchAll(new RegExp(`^${role} (\\d+)$`, "gm"))].map((m) => Number(m[1]));

/** True once process `pid` is gone (within 5 s); else it is killed here,
 * by its pid, so that no test leaves it behind, and false. */
async function gone(pid) {
  for (let i = 0; i < 50; i++) {
    try {
      process.kill(pid, 0);
    } catch (e) {
      if (e.code === "ESRCH") return true;
      throw e;
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  process.kill(pid, "SIGKILL");
  return false;
}

/** The processes of one run's stand-in (its FAKE_PIDS file) still
 * running, each killed. */
async function leftRunning(pidsFile) {
  let text = "";
  try {
    text = readFileSync(pidsFile, "utf8");
  } catch {}
  const left = [];
  for (const pid of [...pids(text, "LEADER"), ...pids(text, "CHILD"), ...pids(text, "ESCAPED")]) if (!(await gone(pid))) left.push(pid);
  return left;
}

test("the test's own PASS line last and exit 0: passed", () => {
  const r = run("pass");
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /GODOT TEST PASSED: some_test/);
});

test("a parse error (exit 0, no PASS line): failed, did not run to its end", () => {
  const r = run("parse-error");
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stdout, /GODOT TEST FAILED: some_test did not run to its end/);
});

test("the test's FAIL line: failed", () => {
  const r = run("fail");
  assert.equal(r.status, 1);
  assert.match(r.stdout, /GODOT TEST FAILED: some_test failed/);
});

test("PASS but a non-zero exit: failed", () => {
  const r = run("pass-then-exit-1");
  assert.equal(r.status, 1);
  assert.match(r.stdout, /printed PASS but Godot exited 1/);
});

test("the engine's shutdown warnings after PASS: still passed", () => {
  const r = run("pass-then-warning");
  assert.equal(r.status, 0, r.stdout + r.stderr);
});

test("an error after the final PASS line: failed", () => {
  const r = run("pass-then-error");
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stdout, /GODOT TEST FAILED: some_test logged an error after its final line: ERROR: something went wrong/);
});

test("a FAIL line after a PASS line: the final one counts, failed", () => {
  const r = run("pass-then-fail");
  assert.equal(r.status, 1);
  assert.match(r.stdout, /some_test failed/);
});

test("another test's PASS line: failed", () => {
  const r = run("other-test-pass");
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stdout, /GODOT TEST FAILED: some_test did not run to its end/);
});

test("the test's PASS at the end of a longer line: failed", () => {
  const r = run("pass-inside-a-line");
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stdout, /GODOT TEST FAILED: some_test did not run to its end/);
});

test("past --deadline-s: not run, failed", async () => {
  const r = run("hang", "--deadline-s=1");
  assert.deepEqual(await leftRunning(r.pidsFile), [], "processes were left running (killed by the test)");
  assert.equal(r.status, 1);
  assert.match(r.stdout, /not run: some_test was not over after 1 s/);
});

/** The stand-in (`how`) run by the runner's own code with a 1 s deadline on
 * test `t`'s mocked clock: its deadline and grace pass only when the test
 * ticks them, once the case has happened, however slow the machine.
 * {pidsFile, out(), seen(re): true once the output matches, false if the run
 * ends first, result: the verdict}. */
function onMockedClock(t, how) {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const e = env(how);
  let out = "";
  const waits = [];
  const r = startInGroup(FAKE, ["--headless", "--path", "game", "--script", "res://tests/some_test.gd"], { env: e, deadlineS: 1, onData: (c) => {
    out += c;
    for (const w of waits) if (w.re.test(out)) w.done(true);
  } });
  // A test that fails or times out still ends the group (its own, detached).
  t.after(() => r.stop("the test is over", 0));
  return {
    pidsFile: e.FAKE_PIDS,
    out: () => out,
    seen: (re) => Promise.race([new Promise((done) => waits.push({ re, done })), r.result.then(() => re.test(out))]),
    result: r.result.then((ended) => judge("some_test", ended, out)),
  };
}

test("past the deadline with a child that never ends: not run, the child killed", { timeout: 60000 }, async (t) => {
  const r = onMockedClock(t, "child-hang");
  assert.ok(await r.seen(/^CHILD \d+$/m), `the stand-in's child did not start: the case did not happen\n${r.out()}`);
  t.mock.timers.tick(1000);
  const v = await r.result;
  t.mock.timers.reset();
  assert.deepEqual(await leftRunning(r.pidsFile), [], "processes were left running (killed by the test)");
  assert.equal(v.status, "not run", v.why);
  assert.equal(v.why, "not run: some_test was not over after 1 s (stopped)");
});

test("past the deadline with a Godot that ignores SIGTERM: killed after the grace, not run", { timeout: 60000 }, async (t) => {
  const r = onMockedClock(t, "ignore-term-hang");
  assert.ok(await r.seen(/^IGNORING SIGTERM$/m), `the case did not happen\n${r.out()}`);
  t.mock.timers.tick(1000);
  assert.ok(await r.seen(/^leader ignored SIGTERM$/m), `the case did not happen: no SIGTERM reached it\n${r.out()}`);
  t.mock.timers.tick(STOP_GRACE_S * 1000);
  const v = await r.result;
  t.mock.timers.reset();
  assert.deepEqual(await leftRunning(r.pidsFile), [], "processes were left running (killed by the test)");
  assert.equal(v.status, "not run", v.why);
  assert.equal(v.why, "not run: some_test was not over after 1 s (stopped)");
});

test("PASS, but a child of the test left running: failed, the child killed", async () => {
  const r = run("pass-leaving-child", "--deadline-s=20");
  assert.equal(pids(r.stdout, "CHILD").length, 1, `the stand-in's child did not start: the case did not happen\n${r.stdout}${r.stderr}`);
  assert.deepEqual(await leftRunning(r.pidsFile), [], "processes were left running (killed by the test)");
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stdout, /GODOT TEST FAILED: some_test exited \(0\) but left a process of its group running/);
});

test("PASS, but a process that left the group holds the output open: failed", async () => {
  const r = run("escape-keeping-output", "--deadline-s=20");
  const escaped = pids(r.stdout, "ESCAPED");
  // Outside the group the runner cannot end it; the test does, by its pid.
  for (const pid of escaped) process.kill(pid, "SIGKILL");
  await leftRunning(r.pidsFile);
  assert.equal(escaped.length, 1, `the case did not happen\n${r.stdout}${r.stderr}`);
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stdout, /GODOT TEST FAILED: some_test's output was still held open/);
});

test("the runner interrupted (SIGTERM): not run, Godot and its child killed", async () => {
  const e = env("child-hang");
  const p = spawn(process.execPath, runnerArgs(["--deadline-s=60"]), { cwd: ROOT, env: e });
  let out = "";
  p.stdout.on("data", (c) => { out += c; });
  const ended = new Promise((done) => p.on("close", (code) => done(code)));
  // SIGTERM once the stand-in's child runs (or the runner has ended: the case did not happen).
  await Promise.race([new Promise((done) => p.stdout.on("data", () => pids(out, "CHILD").length > 0 && done())), ended]);
  p.kill("SIGTERM");
  const code = await Promise.race([ended, new Promise((r) => setTimeout(() => r("still running"), 15000))]);
  if (code === "still running") p.kill("SIGKILL");
  // Whatever the runner did, the stand-in's processes end here (by pid).
  const left = await leftRunning(e.FAKE_PIDS);
  assert.equal(pids(out, "CHILD").length, 1, `the stand-in's child did not start: the case did not happen\n${out}`);
  assert.deepEqual(left, [], "processes were left running (killed by the test)");
  assert.equal(code, 1, out);
  assert.match(out, /GODOT TEST FAILED: not run: some_test was interrupted \(SIGTERM/);
});

test("--deadline-s empty, not a number, zero, negative or more than a timer holds: refused", () => {
  for (const d of ["", "abc", "0", "-1", "1e3", " 5", "3000000"]) {
    const r = run("pass", `--deadline-s=${d}`);
    assert.equal(r.status, 2, `--deadline-s=${d}: ${r.stdout}${r.stderr}`);
    assert.match(r.stderr, /--deadline-s=.* is not a positive number of seconds up to 2147483/);
  }
});

test("the deadline's cap: 2147483 s (what a timer holds) accepted, 2147484 refused", () => {
  assert.equal(deadlineFrom("2147483"), 2147483);
  assert.equal(deadlineFrom("2147484"), "");
});

test("after the final PASS line ERROR, SCRIPT ERROR and USER ERROR lines fail a test; a warning or other text does not", () => {
  const ended = { code: 0, signal: null, startError: "", stopped: "", leftover: false, drained: true, unsure: [] };
  for (const late of ["ERROR: x", "SCRIPT ERROR: x", "USER ERROR: x", "  SCRIPT ERROR: indented"]) {
    assert.equal(judge("t", ended, `t: PASS\n${late}\n`).status, "failed", late);
  }
  for (const late of ["WARNING: 1 ObjectDB instance was leaked at exit", "   at: something (core/object.cpp:1)", "an ERROR in the middle"]) {
    assert.equal(judge("t", ended, `t: PASS\n${late}\n`).status, "passed", late);
  }
});

test("Godot's warning of a thread destroyed unjoined fails a test, after its final line (where Godot prints it at exit) or before", () => {
  const ended = { code: 0, signal: null, startError: "", stopped: "", leftover: false, drained: true, unsure: [] };
  const warning = "WARNING: A Thread object is being destroyed without its completion having been realized.\nPlease call wait_to_finish() on it to ensure correct cleanup.\n   at: ~Thread (drivers/apple/thread_apple.cpp:150)";
  for (const out of [`t: PASS\n${warning}\n`, `${warning}\nt: PASS\n`]) {
    const v = judge("t", ended, out);
    assert.equal(v.status, "failed", out);
    assert.match(v.why, /left a thread unjoined/);
  }
  assert.equal(judge("t", ended, "t: PASS\nWARNING: 1 ObjectDB instance was leaked at exit\n").status, "passed");
});

test("lines a test declares before its final line (EXPECTED AT EXIT) excuse one line each after it, and must come", () => {
  const ended = { code: 0, signal: null, startError: "", stopped: "", leftover: false, drained: true, unsure: [] };
  const error = "ERROR: Tiles3DFiles: at quit, disk reads still blocked after 1.0 s of grace, their threads not joined: /a/quit.glb (for 1.4 s)";
  const warning = "WARNING: A Thread object is being destroyed without its completion having been realized.";
  const declared = "EXPECTED AT EXIT: ERROR: Tiles3DFiles: at quit, disk reads still blocked after 1.0 s of grace, their threads not joined: /a/quit.glb (\n" +
    "EXPECTED AT EXIT: WARNING: A Thread object is being destroyed without its completion\n";
  assert.equal(judge("t", ended, `${declared}t: PASS\n${error}\n${warning}\n`).status, "passed");
  // A declaration not met: failed, naming it.
  const missing = judge("t", ended, `${declared}t: PASS\n${error}\n`);
  assert.equal(missing.status, "failed");
  assert.match(missing.why, /declared "WARNING: A Thread object.*" at exit, and no such line came/);
  // One declaration, one line: a second unjoined thread is not excused.
  assert.match(judge("t", ended, `${declared}t: PASS\n${error}\n${warning}\n${warning}\n`).why, /left a thread unjoined/);
  // Another error, or the same one for another file, is not excused.
  assert.match(judge("t", ended, `${declared}t: PASS\n${error}\n${warning}\nERROR: something else\n`).why, /logged an error after its final line: ERROR: something else/);
  assert.match(judge("t", ended, `${declared}t: PASS\n${error.replace("/a/quit.glb", "/a/other.glb")}\n${warning}\n`).why, /declared "ERROR: Tiles3DFiles.*" at exit, and no such line came/);
  // A declaration after the final line counts for nothing; a FAIL stays a failure.
  assert.match(judge("t", ended, `t: PASS\n${declared}${error}\n${warning}\n`).why, /logged an error after its final line/);
  assert.equal(judge("t", { ...ended, code: 1 }, `${declared}t: FAIL\n${error}\n${warning}\n`).status, "failed");
});

test("a process of the group not confirmed gone: failed, its pid named, even when the run was stopped", () => {
  for (const stopped of ["", "not over after 1 s"]) {
    const v = judge("t", { code: null, signal: "SIGKILL", startError: "", stopped, leftover: false, drained: true, unsure: ["4242"] }, "");
    assert.equal(v.status, "failed", stopped);
    assert.deepEqual(v.unsure, ["4242"]);
    assert.match(v.why, /its process 4242 still runs/);
  }
});

test("a group that answers EPERM: a zombie (Z) or a process exiting (flag E) is not still running; any other is, by its pid", () => {
  // ps -A -o pid=,pgid=,stat= rows, as macOS prints them (measured, PHP-77:
  // a child ended by the group's SIGTERM, seen as "?E" when the SIGKILL after
  // its leader's exit got EPERM).
  const ps = ["  101   100 S", "  102   100 ?E", "  103   100 Z", "  104   100 RE", "  105   100 R+", "  106   100 Ss", "  107   999 S", ""].join("\n");
  assert.deepEqual(stillInGroup(ps, 100), ["101", "105", "106"]);
  assert.deepEqual(stillInGroup("  102   100 ?E\n  103   100 Z\n", 100), []);
});

test("the runner's own output closed (a reader gone, EPIPE): Godot's group ended, nothing left running", async () => {
  const e = env("child-hang");
  const p = spawn(process.execPath, runnerArgs(["--deadline-s=60"]), { cwd: ROOT, env: e, stdio: ["ignore", "pipe", "pipe"] });
  p.stdout.destroy();
  let err = "";
  p.stderr.on("data", (c) => { err += c; });
  let timer;
  const code = await Promise.race([new Promise((done) => p.on("close", done)), new Promise((r) => { timer = setTimeout(() => r("still running"), 20000); })]);
  clearTimeout(timer);
  if (code === "still running") p.kill("SIGKILL");
  const started = pids(readFileSync(e.FAKE_PIDS, "utf8"), "LEADER").length;
  const left = await leftRunning(e.FAKE_PIDS);
  assert.equal(started, 1, `the stand-in did not start: the case did not happen\n${err}`);
  assert.deepEqual(left, [], `processes were left running (killed by the test)\n${err}`);
  assert.equal(code, 1, err);
});

test("no --deadline-s: the default deadline, and a test that passes passes", () => {
  const r = run("pass");
  assert.equal(r.status, 0, r.stdout + r.stderr);
});

test("no test in the arguments: refused", () => {
  const r = spawnSync(process.execPath, ["tools/godot-test.mjs", "--godot=/bin/echo", "--", "--headless"], { cwd: ROOT, encoding: "utf8" });
  assert.equal(r.status, 2);
});
