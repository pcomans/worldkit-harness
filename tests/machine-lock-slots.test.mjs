// Five heavy jobs may run at once. A sixth waits for the first free slot.

import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { HELD_ENV, lockRefusal, readLock, startTime, takeLock } from "../tools/machine-lock.mjs";
import { fakeCpu } from "./fixtures/cpu.mjs";
import { ownEnv } from "./own-env.mjs";

// These tests run as if under the machine lock (as whole `npm test` does):
// a child that inherited these instead of its own environment (ownEnv) fails.
process.env.WK_MACHINE_LOCK_HELD = "a holder above these tests (pid 1)";
process.env.WK_MACHINE_LOCK = "/nonexistent/folder/machine.lock";

const ROOT = new URL("../", import.meta.url).pathname;
const LOCK = join(ROOT, "tools/machine-lock.mjs");
/** The lock's slot files as named on disk, first to fifth: written here, not
 * read from the code, since live locks use these names. */
const slotsOf = (file) => [file, `${file}.second`, `${file}.third`, `${file}.fourth`, `${file}.fifth`];
/** The name in each slot's file, or null, first to fifth. */
const names = (file) => slotsOf(file).map((f) => (existsSync(f) ? JSON.parse(readFileSync(f, "utf8")).name : null));

/** A scratch folder for one test, removed after. */
function scratch(fn) {
  const dir = mkdtempSync(join(tmpdir(), "worldkit-lock-slots-"));
  return Promise.resolve(fn(dir)).finally(() => rmSync(dir, { recursive: true, force: true }));
}

/** A pid that was a process and is no more. */
function deadPid() {
  return Number(spawnSync(process.execPath, ["-e", "console.log(process.pid)"], { encoding: "utf8" }).stdout.trim());
}

/** takeLock with quick clocks and a short maximum wait (a wrong take fails, never hangs the tests), outside any holder. */
const take = (o) => takeLock({ pollMs: 20, sayEveryS: 0.1, say: () => {}, heldAbove: "", maxWaitS: 5, ...o });
/** A record as a holder writes it; `more` its other fields. */
const record = (name, procs, more = {}) => JSON.stringify({ name, job: "j", started: `start-of-${name}`, procs, ...more });

test("five jobs take slots in order and reuse a freed slot", () => scratch(async (dir) => {
  const file = join(dir, "machine.lock");
  const a = await take({ file, name: "compile" });
  const b = await take({ file, name: "unpack", maxWaitS: 1 });
  const c = await take({ file, name: "derive", maxWaitS: 1 });
  const e = await take({ file, name: "render", maxWaitS: 1 });
  const f = await take({ file, name: "review", maxWaitS: 1 });
  assert.deepEqual(names(file), ["compile", "unpack", "derive", "render", "review"]);
  assert.deepEqual(Object.keys(readLock(file)), ["name", "job", "started", "procs"]);
  b.release();
  const d = await take({ file, name: "suite", maxWaitS: 1 });
  assert.deepEqual(names(file), ["compile", "suite", "derive", "render", "review"]);
  for (const l of [a, c, d, e, f]) l.release();
  assert.deepEqual(names(file), [null, null, null, null, null]);
}));

test("a sixth job names all five holders and starts when one releases its slot", () => scratch(async (dir) => {
  const file = join(dir, "machine.lock");
  const t = await take({ file, name: "suite" });
  const n = await take({ file, name: "compile" });
  const m = await take({ file, name: "derive" });
  const r = await take({ file, name: "render" });
  const v = await take({ file, name: "review" });
  const said = [];
  await assert.rejects(take({ file, name: "sixth", maxWaitS: 3, say: (l) => said.push(l) }), /GAVE UP after 3 s waiting for the machine lock .*held by suite \(pid \d+, \S*\) since .* and compile \(pid \d+, \S*\) since .* and derive \(pid \d+, \S*\) since /);
  assert.match(said.join("\n"), /WAITING for the machine lock .*held by suite .* and compile .* and derive .* and render .* and review/);
  const waiting = take({ file, name: "sixth" });
  setTimeout(() => m.release(), 200);
  const sixth = await waiting;
  assert.deepEqual(names(file), ["suite", "compile", "sixth", "render", "review"]);
  for (const l of [t, n, sixth, r, v]) l.release();
}));

test("a stale holder is taken over slot by slot, saying whose it was; the other slots' live holders are left alone", () => scratch(async (dir) => {
  const file = join(dir, "machine.lock");
  const t = await take({ file, name: "suite" });
  for (const [i, name] of [[1, "crashed-compile"], [2, "crashed-derive"]]) writeFileSync(slotsOf(file)[i], record(name, [{ pid: deadPid(), start: "Thu Jan  1 00:00:00 2025" }]));
  const said = [];
  const n = await take({ file, name: "compile", say: (l) => said.push(l) });
  assert.match(said.join("\n"), /TOOK OVER a stale machine lock: crashed-compile \(pid \d+, j\) since start-of-crashed-compile/);
  assert.match(said.join("\n"), /TOOK OVER a stale machine lock: crashed-derive/);
  assert.deepEqual(names(file), ["suite", "compile", null, null, null]);
  n.release();
  t.release();
}));

test("a record with fields beyond its own (the `timing` a still-running older copy wrote) is a holder like any other, in any slot; a corrupt record in any slot is refused by name", () => scratch(async (dir) => {
  const file = join(dir, "machine.lock");
  const live = [{ pid: process.ppid, start: startTime(process.ppid) }];
  slotsOf(file).forEach((slot, i) => writeFileSync(slot, record(`older-${i}`, live, { timing: i === 0 })));
  await assert.rejects(take({ file, name: "new", maxWaitS: 0.3 }), /GAVE UP .*held by older-0 .* and older-1 .* and older-2 /);
  rmSync(slotsOf(file)[1]);
  const lock = await take({ file, name: "new", maxWaitS: 1 });
  assert.deepEqual(names(file), ["older-0", "new", "older-2", "older-3", "older-4"]);
  lock.release();
  const text = JSON.stringify({ name: "x", pid: 5 });
  writeFileSync(slotsOf(file)[2], text);
  await assert.rejects(take({ file, name: "new", maxWaitS: 1 }), new RegExp(`${slotsOf(file)[2]} is no machine lock record`));
  assert.equal(readFileSync(slotsOf(file)[2], "utf8"), text);
}));

test("lockRefusal: a step runs under the holder of any slot", () => scratch(async (dir) => {
  const file = join(dir, "machine.lock");
  // Every holder here has this test's pid: each slot is checked alone.
  for (const i of slotsOf(file).keys()) {
    for (const f of slotsOf(file).slice(0, i)) writeFileSync(f, record("other", [{ pid: process.ppid, start: startTime(process.ppid) }]));
    const lock = await take({ file, name: `job-${i}` });
    assert.equal(lock.slot, slotsOf(file)[i]);
    assert.equal(lockRefusal("node tools/x.mjs", { env: { [HELD_ENV]: lock.env[HELD_ENV], WK_MACHINE_LOCK: file } }), "", `slot ${i}`);
    lock.release();
  }
}));

test("`status` names each slot's holder", () => scratch(async (dir) => {
  const file = join(dir, "machine.lock");
  const status = () => spawnSync(process.execPath, [LOCK, "status"], { encoding: "utf8", env: ownEnv({ WK_MACHINE_LOCK: file }) });
  assert.equal(status().stdout, slotsOf(file).map((f) => `not held (${f})\n`).join(""));
  const t = await take({ file, name: "suite" });
  const n = await take({ file, name: "compile" });
  const s = status().stdout.split("\n");
  assert.match(s[0], /^held by suite \(pid \d+, \S*\) since \S+$/);
  assert.match(s[1], /^held by compile \(pid \d+, \S*\) since \S+$/);
  assert.equal(s[2], `not held (${slotsOf(file)[2]})`);
  t.release();
  n.release();
}));

/** runUnderLock in a process of its own: quick clocks, quiet CPU, outside any holder. */
function runUnderLockProcess(dir, file, name, cmd) {
  const driver = join(dir, `driver-${name}.mjs`); // One file each: a process reads its own while the next is written.
  writeFileSync(driver, `import { runUnderLock } from ${JSON.stringify(LOCK)};
const [file, name, ...cmd] = process.argv.slice(2);
${fakeCpu}
process.exitCode = await runUnderLock({ file, name, cmd, budgetS: 3600, maxWaitS: 60, pollMs: 20, sayEveryS: 0.2, cpu: fakeCpu(), heldAbove: "" });
`);
  const p = spawn(process.execPath, [driver, file, name, ...cmd], { env: ownEnv() });
  let out = "";
  p.stdout.on("data", (c) => (out += c));
  p.stderr.on("data", (c) => (out += c));
  return new Promise((done) => p.on("exit", (code) => done({ code, out })));
}

test("six commands share five slots and release them all", () => scratch(async (dir) => {
  const file = join(dir, "machine.lock");
  const trace = join(dir, "trace");
  writeFileSync(trace, "");
  const job = (n, ms) => [process.execPath, "-e", `const fs=require('fs');fs.appendFileSync(${JSON.stringify(trace)},'start ${n}\\n');setTimeout(()=>{fs.appendFileSync(${JSON.stringify(trace)},'end ${n}\\n')},${ms})`];
  const rs = await Promise.all(["n-a", "n-b", "n-c", "n-d", "n-e", "n-f"].map((n) => runUnderLockProcess(dir, file, n, job(n, 1500))));
  for (const r of rs) assert.equal(r.code, 0, r.out);
  const lines = readFileSync(trace, "utf8").trim().split("\n");
  assert.equal(lines.length, 12);
  assert.deepEqual(lines.slice(0, 6).map((l) => l.split(" ")[0]), ["start", "start", "start", "start", "start", "end"], `five did not run at once, or a sixth ran beside them: ${lines.join(" | ")}`);
  assert.match(rs.map((r) => r.out).join(""), /WAITING for the machine lock .*held by n-[a-f]/);
  assert.deepEqual(names(file), [null, null, null, null, null]);
}));
