// tools/machine-lock.mjs, the one lock for heavy jobs on this machine, one
// slot of it (the five: machine-lock-slots.test.mjs): the first to create the
// file has it; a stale lock (its holder's process, with its start time, and
// every group it records gone) taken over, saying so, never one whose
// command still runs or whose pid was reused; a corrupt lock refused, never
// read as free; a wait that names the holder and gives up loudly past its
// maximum; the CPU rule as a second condition with its own maximum; a
// take inside a holder's command refused at once; no lock in a folder that
// is not there. No command line is matched.

import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";

import { HELD_ENV, slotFiles, holderAlive, lockPath, readLock, startTime, takeLock, takeOverStale, runUnderLock, waitForCpu } from "../tools/machine-lock.mjs";
import { fakeCpu } from "./fixtures/cpu.mjs";
import { ownEnv } from "./own-env.mjs";

// These tests run as if under the machine lock (as the gate's npm-test does):
// a child that inherited these instead of its own environment (ownEnv) fails.
process.env.WK_MACHINE_LOCK_HELD = "a holder above these tests (pid 1)";
process.env.WK_MACHINE_LOCK = "/nonexistent/folder/machine.lock";

/** Whether process `pid` runs. */
const alive = (pid) => startTime(pid) !== "";

const ROOT = new URL("../", import.meta.url).pathname;
const LOCK = join(ROOT, "tools/machine-lock.mjs");

/** A scratch folder for one test, removed after. */
function scratch(fn) {
  const dir = mkdtempSync(join(tmpdir(), "worldkit-machine-lock-"));
  return Promise.resolve(fn(dir)).finally(() => rmSync(dir, { recursive: true, force: true }));
}

/** A pid that was a process and is no more. */
function deadPid() {
  return Number(spawnSync(process.execPath, ["-e", "console.log(process.pid)"], { encoding: "utf8" }).stdout.trim());
}

/** A lock record as a holder writes it. */
const rec = ({ pid = 0, pid_start = "", more = [], ...o }) => JSON.stringify({ name: "x", job: "suite", started: "start-of-x", ...o, procs: [{ pid, start: pid_start }, ...more] });
/** `file`'s other slots held by a live process that is not this one: a take of `file` has only its first slot to take. */
function fillOthers(file) {
  for (const f of slotFiles(file).slice(1)) if (!existsSync(f)) writeFileSync(f, rec({ name: `filler of ${f}`, pid: process.ppid, pid_start: startTime(process.ppid) }));
}
/** takeLock with quick clocks, outside any holder, the lock's other slots held (fillOthers): these tests are of one slot. */
const take = (o) => (existsSync(dirname(o.file)) && fillOthers(o.file), takeLock({ pollMs: 20, sayEveryS: 0.1, say: () => {}, heldAbove: "", ...o }));

test("the lock's file: WK_MACHINE_LOCK, which must be set (no default: every heavy job must name the same path)", () => {
  assert.equal(lockPath({ WK_MACHINE_LOCK: "/x/lock", WK_SCRATCH: "/s" }), "/x/lock");
  assert.throws(() => lockPath({ WK_SCRATCH: "/s" }), /WK_MACHINE_LOCK is not set/);
});

test("a lock in a folder that is not there is refused by name; the folder is not made", () => scratch(async (dir) => {
  const file = join(dir, "nofolder", "deeper", "machine.lock");
  await assert.rejects(take({ file, name: "a" }), new RegExp(`the machine lock's folder ${join(dir, "nofolder", "deeper")} is not there`));
  assert.equal(existsSync(join(dir, "nofolder")), false);
}));

test("a lock taken holds who, job, start and its holder's pid with its start time; processes recorded beside it; released, the file is gone", () => scratch(async (dir) => {
  const file = join(dir, "machine.lock");
  const lock = await take({ file, name: "gate-a", job: "npm-test" });
  const held = readLock(file);
  assert.deepEqual([held.name, held.job, held.procs], ["gate-a", "npm-test", [{ pid: process.pid, start: startTime(process.pid) }]]);
  assert.ok(held.procs[0].start.length > 0 && Date.parse(held.started) > 0);
  // Recorded once each, and only while running with their start time.
  const live = { pid: process.ppid, start: startTime(process.ppid) };
  lock.setProcs([live, live, { pid: deadPid(), start: "a" }, { pid: process.ppid, start: "another start" }]);
  assert.deepEqual(readLock(file).procs.slice(1), [live]);
  assert.deepEqual(lock.env, { [HELD_ENV]: `gate-a (pid ${process.pid})` });
  lock.release();
  assert.equal(existsSync(file), false);
}));

test("a stale lock (none of its processes runs) is taken over, saying whose it was", () => scratch(async (dir) => {
  const file = join(dir, "machine.lock");
  const pid = deadPid();
  writeFileSync(file, rec({ name: "crashed-gate", pid, started: "start-of-old-gate" }));
  const said = [];
  const lock = await take({ file, name: "gate-b", maxWaitS: 5, say: (l) => said.push(l) });
  assert.equal(readLock(file).name, "gate-b");
  assert.match(said.join("\n"), new RegExp(`TOOK OVER a stale machine lock: crashed-gate \\(pid ${pid}, suite\\) since start-of-old-gate`));
  lock.release();
}));

test("a holder killed with SIGKILL whose command still runs (a process it recorded, with its start time) keeps the lock: not taken over", () => scratch(async (dir) => {
  const file = join(dir, "machine.lock");
  // The command: a process in a group of its own that outlives its holder.
  const cmd = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { detached: true, stdio: "ignore" });
  try {
    await new Promise((r) => setTimeout(r, 200));
    writeFileSync(file, rec({ name: "killed-gate", pid: deadPid(), more: [{ pid: cmd.pid, start: startTime(cmd.pid) }] }));
    await assert.rejects(take({ file, name: "next", maxWaitS: 0.3 }), /GAVE UP .*held by killed-gate/);
    assert.equal(readLock(file).name, "killed-gate");
  } finally {
    process.kill(-cmd.pid, "SIGKILL");
  }
  for (let i = 0; i < 50 && alive(cmd.pid); i++) await new Promise((r) => setTimeout(r, 50));
  const lock = await take({ file, name: "next", maxWaitS: 5 });
  lock.release();
}));

test("a pid reused by another process does not keep a dead lock: its start time differs, so the lock is stale", () => scratch(async (dir) => {
  const file = join(dir, "machine.lock");
  // pid 1 runs (as another user: EPERM), started long before this record.
  writeFileSync(file, rec({ name: "old-gate", pid: 1, pid_start: "Thu Jan  1 00:00:00 2025" }));
  const said = [];
  const lock = await take({ file, name: "next", maxWaitS: 5, say: (l) => said.push(l) });
  assert.match(said.join("\n"), /TOOK OVER a stale machine lock: old-gate \(pid 1,/);
  lock.release();
}));

test("a holder that is another user's process with its own start time keeps the lock; a recorded process whose pid now runs another process (another start) does not", () => scratch(async (dir) => {
  const file = join(dir, "machine.lock");
  writeFileSync(file, rec({ name: "root-job", pid: 1, pid_start: startTime(1) }));
  assert.equal(holderAlive(readLock(file)), true);
  await assert.rejects(take({ file, name: "next", maxWaitS: 0.2 }), /GAVE UP .*held by root-job/);
  // A dead holder's record naming a live pid with another start time: stale.
  writeFileSync(file, rec({ name: "dead-holder", pid: deadPid(), more: [{ pid: process.ppid, start: "Thu Jan  1 00:00:00 2025" }] }));
  assert.equal(holderAlive(readLock(file)), false);
}));

test("a corrupt lock is refused, naming the file: never read as free; status says so without a stack trace", () => scratch(async (dir) => {
  const file = join(dir, "machine.lock");
  for (const text of ["", "{not json", JSON.stringify({ name: "x", pid: 5 })]) {
    writeFileSync(file, text);
    await assert.rejects(take({ file, name: "a", maxWaitS: 1 }), new RegExp(`${file} is no machine lock record`));
    assert.equal(readFileSync(file, "utf8"), text);
  }
  const r = spawnSync(process.execPath, [LOCK, "status"], { encoding: "utf8", env: ownEnv({ WK_MACHINE_LOCK: file }) });
  assert.equal(r.status, 1);
  assert.match(r.stdout, /^CORRUPT: .*is no machine lock record/);
  assert.doesNotMatch(r.stdout + r.stderr, /at .*\.mjs:\d+/);
}));

test("the put-back: a lock moved aside for a takeover that is not the stale record read (another taker was faster) is put back", () => scratch((dir) => {
  const file = join(dir, "machine.lock");
  const live = rec({ name: "faster", pid: process.pid, pid_start: startTime(process.pid), started: "start-of-faster" });
  writeFileSync(file, live);
  takeOverStale(file, JSON.parse(rec({ name: "stale", pid: deadPid() })));
  assert.equal(readFileSync(file, "utf8"), live);
  takeOverStale(file, JSON.parse(live));
  assert.equal(existsSync(file), false);
}));

test("a live holder: the waiter names it and since when, and gives up loudly past its maximum, naming the holder", () => scratch(async (dir) => {
  const file = join(dir, "machine.lock");
  writeFileSync(file, rec({ name: "suite-runner", pid: process.ppid, pid_start: startTime(process.ppid), started: "start-of-suite" }));
  const said = [];
  await assert.rejects(take({ file, name: "c", maxWaitS: 3, say: (l) => said.push(l) }), /GAVE UP after 3 s waiting for the machine lock .*: held by suite-runner \(pid \d+, suite\) since start-of-suite/);
  assert.ok(said.filter((l) => /^WAITING for the machine lock .*held by suite-runner \(pid \d+, suite\) since start-of-suite/.test(l)).length >= 2, said.join("\n"));
  assert.equal(readLock(file).name, "suite-runner");
}));

test("a wait for the lock ends at once when cancelled (a signal to the gate), naming why", () => scratch(async (dir) => {
  const file = join(dir, "machine.lock");
  writeFileSync(file, rec({ name: "holder", pid: process.ppid, pid_start: startTime(process.ppid) }));
  let why = "";
  setTimeout(() => (why = "SIGTERM"), 100);
  const t0 = Date.now();
  await assert.rejects(take({ file, name: "c", maxWaitS: 60, cancelled: () => why }), /stopped waiting for the machine lock \(SIGTERM\)/);
  assert.ok(Date.now() - t0 < 20000);
}));

test("a take inside a holder's command is refused at once, naming the holder", () => scratch(async (dir) => {
  await assert.rejects(takeLock({ file: join(dir, "machine.lock"), name: "nested", heldAbove: "gate-x (pid 9)" }), /refused: this runs under the machine lock already \(held by gate-x \(pid 9\)\)/);
}));

test("a lock that is not the taker's at release is said loudly, never removed", () => scratch(async (dir) => {
  const file = join(dir, "machine.lock");
  const lock = await take({ file, name: "gate-d" });
  writeFileSync(file, rec({ name: "someone-else", pid: process.ppid, pid_start: startTime(process.ppid) }));
  assert.throws(() => lock.release(), /not ours.*someone-else/);
  assert.equal(readLock(file).name, "someone-else");
}));

/** runUnderLock in a process of its own: quick clocks, quiet CPU,
 * outside any holder (a driver: the command has no test switch). */
function runUnderLockProcess(dir, file, name, cmd, env = ownEnv(), budgetS = 3600) {
  const driver = join(dir, "driver.mjs");
  writeFileSync(driver, `import { runUnderLock } from ${JSON.stringify(LOCK)};
const [file, name, ...cmd] = process.argv.slice(2);
${fakeCpu}
process.exitCode = await runUnderLock({ file, name, cmd, budgetS: ${budgetS}, maxWaitS: 60, pollMs: 20, sayEveryS: 0.2, cpu: fakeCpu(), heldAbove: "" });
`);
  const p = spawn(process.execPath, [driver, file, name, ...cmd], { env });
  let out = "";
  p.stdout.on("data", (c) => (out += c));
  p.stderr.on("data", (c) => (out += c));
  return new Promise((done) => p.on("exit", (code) => done({ code, out })));
}

/** An environment whose `ps` answers only after `delayS`: the lock records
 * the command's process only after the command has started (its first look
 * and the sampler are a ps each), as on a loaded machine. */
function slowPsEnv(dir, delayS) {
  const bin = join(dir, "slow-ps");
  mkdirSync(bin);
  const ps = spawnSync("sh", ["-c", "command -v ps"], { encoding: "utf8" }).stdout.trim();
  writeFileSync(join(bin, "ps"), `#!/bin/sh\nsleep ${delayS}\nexec "${ps}" "$@"\n`, { mode: 0o755 });
  return ownEnv({ PATH: `${bin}:${process.env.PATH}` });
}

test("a run past its budget says so while it runs, again each budget after, and is left running; one inside it says nothing", () => scratch(async (dir) => {
  const file = join(dir, "machine.lock");
  // The command ends only once it has read two alarms in what the run has said so far.
  const said = join(dir, "said");
  const command = `const fs = require('fs'); let tries = 0; const look = () => (fs.existsSync(${JSON.stringify(said)}) ? process.exit(7) : ++tries > 300 ? process.exit(1) : setTimeout(look, 20)); look();`;
  const lines = [];
  const code = await runUnderLock({ file, name: "slow", heldAbove: "", cpu: fakeCpu(), budgetS: 0.05, cmd: [process.execPath, "-e", command],
    say: (l) => { lines.push(l); if (lines.filter((x) => x.startsWith("OVER BUDGET")).length === 2) writeFileSync(said, ""); } });
  assert.equal(code, 7);
  assert.match(lines.find((l) => l.startsWith("OVER BUDGET")), /^OVER BUDGET: slow has run .* of its .* min/);
  const within = await runUnderLockProcess(dir, file, "quick", [process.execPath, "-e", ""]);
  assert.equal(within.code, 0, within.out);
  assert.doesNotMatch(within.out, /OVER BUDGET/);
}));

test("a run names its budget: without one, or with none above 0, it is refused and nothing runs", () => scratch((dir) => {
  const ran = join(dir, "ran");
  for (const budget of [[], ["--budget-min=0"], ["--budget-min=soon"]]) {
    const r = spawnSync(process.execPath, [LOCK, "run", "--name=job", ...budget, "--", "touch", ran], { env: ownEnv({ WK_MACHINE_LOCK: join(dir, "lock") }), encoding: "utf8" });
    assert.equal(r.status, 2, r.stderr);
    assert.match(r.stderr, /--budget-min/);
    assert.equal(existsSync(ran), false);
  }
}));

test("a command run under the lock: its process recorded in the lock while it runs; its exit code passed on; the lock released", () => scratch(async (dir) => {
  const file = join(dir, "machine.lock");
  const seen = join(dir, "seen");
  // The lock records a sample of the command's tree (a look right after the
  // spawn, then every second), so the command may start before it is in the
  // record, as it does here under a slow ps: it reads the record until it is
  // in it, at most 3000 looks 20 ms apart (a count, not a clock: this test
  // takes no timings), then writes the last record it read.
  const command = `const fs = require('fs'); let tries = 0;
const look = () => {
  const record = fs.readFileSync(${JSON.stringify(file)}, 'utf8');
  if (!JSON.parse(record).procs.some((p) => p.pid === process.pid) && ++tries < 3000) return setTimeout(look, 20);
  fs.writeFileSync(${JSON.stringify(seen)}, record + '\\n' + process.pid + ' ' + process.env.${HELD_ENV});
  process.exit(7);
};
look();`;
  const r = await runUnderLockProcess(dir, file, "job", [process.execPath, "-e", command], slowPsEnv(dir, 0.3));
  assert.equal(r.code, 7, r.out);
  const [record, mine] = readFileSync(seen, "utf8").split("\n");
  const [pid, ...held] = mine.split(" ");
  assert.ok(JSON.parse(record).procs.some((p) => p.pid === Number(pid) && p.start.length > 0), record);
  assert.match(held.join(" "), /^job \(pid \d+\)$/);
  assert.equal(existsSync(file), false);
}));

test("a `run` inside a command run under the lock is refused at once, naming the holder (no wait on its own holder)", () => scratch(async (dir) => {
  const file = join(dir, "machine.lock");
  const inner = join(dir, "inner");
  const t0 = Date.now();
  const r = await runUnderLockProcess(dir, file, "outer", ["sh", "-c", `"${process.execPath}" "${LOCK}" run --name=inner --budget-min=1 -- true > "${inner}" 2>&1; echo "exit $?" >> "${inner}"`]);
  assert.equal(r.code, 0, r.out);
  const said = readFileSync(inner, "utf8");
  assert.match(said, /refused: this runs under the machine lock already \(held by outer \(pid \d+\)\)/);
  assert.match(said, /exit 1$/m);
  assert.ok(Date.now() - t0 < 10000);
}));

test("`run` without a command, or a name, or without WK_MACHINE_LOCK, or with an unknown argument (--timing), is refused (exit 2); a wrong command line is refused so inside a holder's command too", () => {
  for (const [args, env] of [[["run", "--name=x"], { WK_MACHINE_LOCK: "/nonexistent/lock" }], [["run", "--", "true"], { WK_MACHINE_LOCK: "/nonexistent/lock" }], [["run", "--name=x", "--", "true"], {}], [["run", "--name=x", "--timing=no", "--", "true"], { WK_MACHINE_LOCK: "/nonexistent/lock" }], [["run", "--name=x"], { [HELD_ENV]: "a holder (pid 1)" }]]) {
    const r = spawnSync(process.execPath, [LOCK, ...args], { cwd: ROOT, encoding: "utf8", env: ownEnv(env) });
    assert.equal(r.status, 2, r.stdout + r.stderr);
  }
});

test("`run` ends what its command leaves running when it exits (a detached child), saying so, and releases the lock", () => scratch(async (dir) => {
  const file = join(dir, "machine.lock");
  const pidFile = join(dir, "pid");
  // The command exits once the lock records its child: `run` ends only what
  // it has seen (sampled every second), however slow the machine. Not
  // recorded in 60 s, it exits 1, saying so.
  const leave = `const fs = require('fs'); const c = require('child_process').spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { detached: true, stdio: 'ignore' }); c.unref(); fs.writeFileSync(${JSON.stringify(pidFile)}, String(c.pid));
const t = setInterval(() => { if (JSON.parse(fs.readFileSync(${JSON.stringify(file)}, 'utf8')).procs.some((p) => p.pid === c.pid)) clearInterval(t); }, 50);
setTimeout(() => { console.log('the lock did not record the child in 60 s'); process.exit(1); }, 60000).unref();`;
  const r = await runUnderLockProcess(dir, file, "leaver", [process.execPath, "-e", leave]);
  const pid = Number(readFileSync(pidFile, "utf8"));
  const gone = !alive(pid);
  if (!gone) process.kill(pid, "SIGKILL");
  assert.ok(gone, `the child the command left was still running\n${r.out}`);
  assert.match(r.out, new RegExp(`the command exited leaving pid ${pid} running: ended \\(SIGKILL\\)`));
  assert.equal(r.code, 0, r.out);
  assert.equal(existsSync(file), false);
}));

test("the lock record holds only processes that still run: a command churning short processes does not grow it", () => scratch(async (dir) => {
  const file = join(dir, "machine.lock");
  const sizes = join(dir, "sizes");
  // Short processes, 4 at a time (the next started when one has ended), until
  // the record, read every 0.1 s, has named 12 of them: however slow the
  // machine, it holds the holder, the command and at most those 4. Not
  // named in 60 s, the command exits 1, saying so.
  const churn = `const { spawn } = require('child_process'); const fs = require('fs'); const named = new Set(); let done = false;
const start = () => { if (!done) spawn(process.execPath, ['-e', 'setTimeout(() => {}, 200)'], { stdio: 'ignore' }).on('exit', start); };
for (let i = 0; i < 4; i++) start();
const r = setInterval(() => { const procs = JSON.parse(fs.readFileSync(${JSON.stringify(file)}, 'utf8')).procs; fs.appendFileSync(${JSON.stringify(sizes)}, procs.length + '\\n');
  for (const p of procs.slice(1)) if (p.pid !== process.pid) named.add(p.pid);
  if (named.size >= 12) { done = true; clearInterval(r); } }, 100);
setTimeout(() => { console.log('the record named ' + named.size + ' of the short processes in 60 s'); process.exit(1); }, 60000).unref();`;
  const r = await runUnderLockProcess(dir, file, "churner", [process.execPath, "-e", churn]);
  assert.equal(r.code, 0, r.out);
  const seen = readFileSync(sizes, "utf8").trim().split("\n").map(Number);
  assert.ok(Math.max(...seen) <= 6, `the record grew to ${Math.max(...seen)} processes`);
}));

// A valid pid for the record that one system's ps rejects and another
// accepts as absent. Reproduce the refusal regardless of the host. Every
// other query still uses the actual process table.
function refusingPs(t, dir) {
  const path = process.env.PATH;
  writeFileSync(join(dir, "ps"), `#!/bin/sh
if [ "$3" = "-p" ] && [ "$4" = "4194303" ]; then
  echo 'ps: process id too large' >&2
  exit 1
fi
PATH=\${PATH#*:} exec ps "$@"
`, { mode: 0o755 });
  process.env.PATH = dir + ":" + path;
  t.after(() => { process.env.PATH = path; });
}

test("a record naming a pid that is no pid is refused by name; a ps that fails is refused loudly, never read as nothing running", (t) => scratch(async (dir) => {
  const file = join(dir, "machine.lock");
  for (const pid of [0, -5, 1.5]) {
    writeFileSync(file, rec({ name: "bad", pid }));
    await assert.rejects(take({ file, name: "a", maxWaitS: 1 }), new RegExp(`${file} is no machine lock record`));
  }
  // The take names ps's refusal. The record stays.
  refusingPs(t, dir);
  writeFileSync(file, rec({ name: "big", pid: 4194303 }));
  await assert.rejects(take({ file, name: "a", maxWaitS: 1 }), /ps failed .*: ps: process id too large/);
  assert.equal(readLock(file).name, "big");
}));

test("a record with no process in procs (no holder) is CORRUPT and refused by name, never taken over", () => scratch(async (dir) => {
  const file = join(dir, "machine.lock");
  const text = JSON.stringify({ name: "hand-written", job: "suite", started: "t", procs: [] });
  writeFileSync(file, text);
  await assert.rejects(take({ file, name: "a", maxWaitS: 1 }), new RegExp(`${file} is no machine lock record`));
  assert.equal(readFileSync(file, "utf8"), text);
  const r = spawnSync(process.execPath, [LOCK, "status"], { encoding: "utf8", env: ownEnv({ WK_MACHINE_LOCK: file }) });
  assert.match(r.stdout, /^CORRUPT: /);
}));

test("`status` on a record whose pid ps refuses: the same named refusal the take gives, one line, no stack trace", (t) => scratch(async (dir) => {
  const file = join(dir, "machine.lock");
  refusingPs(t, dir);
  writeFileSync(file, rec({ name: "big", pid: 4194303 }));
  const r = spawnSync(process.execPath, [LOCK, "status"], { encoding: "utf8", env: ownEnv({ WK_MACHINE_LOCK: file }) });
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stdout, /^REFUSED: ps failed \(ps -p 4194303\): ps: process id too large/);
  assert.doesNotMatch(r.stdout + r.stderr, /at .*\.mjs:\d+/);
}));

test("CPU admission sums ticks across cores and all busy fields, then reuses the last snapshot", async () => {
  const cpu = fakeCpu();
  const core = (user, idle, nice = 0, sys = 0, irq = 0) => ({ times: { user, idle, nice, sys, irq } });
  const samples = [
    [core(0, 0), core(0, 0)],
    [core(10, 30, 10, 10, 10), core(10, 20)], // exactly half, average of percentages below half
    [core(11, 30, 10, 10, 10), core(10, 29)], // 10%, average exactly half
  ];
  cpu.read = () => samples.shift();
  const lines = [];
  await waitForCpu({ cpu, say: l => lines.push(l) });
  assert.equal(cpu.now(), 2000);
  assert.match(lines[0], /^WAITING for the CPU.*below 50%.*50.00%.*1 s/);
  assert.match(lines[1], /10.00%.*2 s/);
});

test("CPU admission refuses invalid samples by sample, core and counter", async () => {
  const core = (changes = {}) => ({ times: { user: 1, nice: 0, sys: 0, irq: 0, idle: 1, ...changes } });
  for (const [bad, reason] of [
    [null, /sample 2.*CPU/], [[], /sample 2.*CPU/], [[core(), core()], /sample 2.*count/],
    [[core()], /sample 2.*core 0.*no elapsed/],
    [[core({ user: 0, idle: 10 })], /sample 2.*core 0.*user.*regress/],
    [[core({ idle: Number.MAX_SAFE_INTEGER, user: 3 })], /sample 2.*unsafe/],
    ...[undefined, NaN, -1, Infinity, 0.5, 2 ** 53].map(irq => [[core({ irq })], /sample 2.*core 0.*irq/]),
  ]) {
    const samples = [[core()], bad];
    await assert.rejects(waitForCpu({ cpu: { ...fakeCpu(), read: () => samples.shift() } }), reason);
  }
  await assert.rejects(waitForCpu({ cpu: { read: () => { throw new Error("unavailable"); } } }), /sample 1.*unavailable/);
});

test("CPU wait checks cancellation before sampling and rejects a late quiet result", async () => {
  await assert.rejects(waitForCpu({ cancelled: () => "SIGTERM", cpu: { read: assert.fail } }), /SIGTERM/);
  const cpu = fakeCpu();
  const sleep = cpu.sleep;
  cpu.sleep = ms => sleep(ms + 200);
  await assert.rejects(waitForCpu({ cpu, maxWaitS: 1.1 }), /GAVE UP/);
});

test("CLI CPU wait catches signals before spawn, removes handlers and frees the slot", () => scratch(async dir => {
  const file = join(dir, "lock");
  for (const sig of ["SIGINT", "SIGTERM", "SIGHUP"]) {
    const before = process.listenerCount(sig);
    const cpu = fakeCpu();
    const sleep = cpu.sleep;
    cpu.sleep = async ms => { process.emit(sig, sig); await sleep(ms); };
    const lines = [];
    const code = await runUnderLock({ file, name: "signal", heldAbove: "", cpu, maxLoadWaitS: 2, budgetS: 3600,
      cmd: ["touch", join(dir, "ran")], say: l => lines.push(l) });
    assert.equal(code, 1);
    assert.match(lines.join("\n"), new RegExp(sig));
    assert.equal(process.listenerCount(sig), before);
    assert.ok(!existsSync(file) && !existsSync(join(dir, "ran")));
    (await take({ file, name: "next" })).release();
  }
}));
