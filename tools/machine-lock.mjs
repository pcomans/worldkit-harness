// [Tests and the machine] The lock for heavy jobs on this machine: five at once.
//
// The one lock for heavy jobs on this machine: a full suite, whole
// `npm test`, a place's build. It has five equal slots: five heavy jobs may
// run at once. Each slot is a file holding who has it:
// {name, job, started, procs: [{pid, start}]}, its holder first. The slots'
// files are slotFiles: WK_MACHINE_LOCK itself and its siblings
// `.second`, `.third`, `.fourth` and `.fifth`; a job takes the first free one,
// in that order. No command line is matched.
//
//   node tools/machine-lock.mjs run --name=<who> --budget-min=<minutes> [--max-wait-min=60] [--max-load-wait-min=60] -- <command…>
//   node tools/machine-lock.mjs held -- <command…>
//   node tools/machine-lock.mjs status
//
// The lock's file is WK_MACHINE_LOCK, which must be set, and set to the same
// path by every heavy job on the machine (paths.example.sh); its folder must
// exist (a lock in a folder made on the spot would exclude no one).
//
// `run` takes a slot (the first to create its file has it; the others
// poll), then waits for CPU usage below 50%, runs the command in a process
// group of its own, ends what is left of that group when the command exits,
// releases the lock and exits with the command's code. The budget is how long
// the command should take, set by who runs it: past it the run says OVER
// BUDGET, and again each budget after, and goes on; at the end it says what
// it took. A signal for whoever started it, not a limit. While waiting it says
// who holds the slots and since when, once a minute; past the maximum wait
// it gives up (exit 1), naming them or the CPU reading. A slot is held while
// any process it records runs with the start time recorded (a pid reused by
// another process does not count): its holder and every process seen in
// what the holder runs (a holder killed with SIGKILL whose command still
// runs keeps it). Otherwise it is stale: taken over, slot by slot, saying
// whose it was. What a command leaves running when it exits (of the
// processes seen in its tree, sampled every second) is ended; one still
// running after SIGKILL keeps the lock. A process that leaves the tree
// between two samples is not seen. A command run under the lock has
// WK_MACHINE_LOCK_HELD in its environment; a take inside it is refused at
// once (it would wait on its own holder). `status` prints each slot's holder.
//
// A heavy step refuses to run outside the lock: compare-builds
// calls `refuseUnlessLocked` first; the build and the deck
// derive call it for a place with no MADE_UP marker beside its place.json
// (a real place); whole `npm test` starts with `held -- npm test` and
// `npm run sweep` with `held -- npm run sweep`. Under the lock means a
// verified mark: HELD_ENV names a pid, and the record in one of the slots
// has that pid as its holder, running with its recorded start time.
// Otherwise it prints why and the command wrapped in `run`, and exits 2:
// nothing ran. A private lock file gets through (a test's own:
// tests/own-env.mjs ownLock), and so does a mark copied by hand from a
// running holder: the check stops a heavy command started bare by mistake,
// not a deliberate bypass. `held` exits 0, saying nothing, under a verified
// mark.

import { spawn, spawnSync } from "node:child_process";
import { existsSync, linkSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { cpus } from "node:os";
import { setTimeout as delay } from "node:timers/promises";
import { dirname, join, relative } from "node:path";

/** A sanity bound on a recorded pid (Linux's largest, 2^22): outside
 * 1..MAX_PID it is no pid. Whether a pid inside it is one this system can
 * have is for its own ps to judge (starts refuses a ps that fails). */
const MAX_PID = 4194304;

/** The environment variable a lock holder sets for what it runs. */
export const HELD_ENV = "WK_MACHINE_LOCK_HELD";

/** The marker file beside a made-up place's place.json (written by the
 * test fixtures): its build or deck derive is light (docs/PRACTICES.md, Running the tests) and runs without the lock. Only its existence is read. */
export const MADE_UP = "made-up";

/** The slots' files, first to last: the lock's file (WK_MACHINE_LOCK) and
 * its two siblings; a job takes the first free one. */
export const slotFiles = (file) => [file, `${file}.second`, `${file}.third`, `${file}.fourth`, `${file}.fifth`];

/** The lock's file from the environment (paths.local.sh). */
export function lockPath(env = process.env) {
  if (!env.WK_MACHINE_LOCK) throw new Error("WK_MACHINE_LOCK is not set: set it to this machine's one lock file, the same path for every heavy job (paths.example.sh)");
  return env.WK_MACHINE_LOCK;
}

/** The start times ps gives the processes `pids` that run: pid → start. A
 * ps that fails (does not start, or says why on its error output; a pid
 * that does not run is no failure) is refused, never read as none running. */
export function starts(pids) {
  if (pids.length === 0) return new Map();
  const r = spawnSync("ps", ["-o", "pid=,lstart=", "-p", pids.join(",")], { encoding: "utf8" });
  if (r.error || r.stderr.trim()) throw new Error(`ps failed (ps -p ${pids.join(",")}): ${r.error?.message ?? r.stderr.trim()}`);
  return new Map(r.stdout.split("\n").map((l) => l.trim().match(/^(\d+)\s+(.+)$/)).filter(Boolean).map(([, pid, start]) => [Number(pid), start]));
}

/** Process `pid`'s start time as ps says it, "" when there is no such process. */
export const startTime = (pid) => starts([pid]).get(pid) ?? "";

/** Of `procs` ([{pid, start}]), those that still run with their start time. */
export function running(procs) {
  const now = starts(procs.map((p) => p.pid));
  return procs.filter((p) => now.get(p.pid) === p.start);
}

/** Whether lock record `r` still has a holder: a process it records running with its start time. */
export const holderAlive = (r) => running(r.procs).length > 0;

/** Every process descending from `root` (itself too) as [{pid, start}],
 * from one ps of pids, parents and start times. */
export function processTree(root) {
  const rows = spawnSync("ps", ["-A", "-o", "pid=,ppid=,lstart="], { encoding: "utf8" }).stdout.split("\n")
    .map((l) => l.trim().match(/^(\d+)\s+(\d+)\s+(.+)$/)).filter(Boolean)
    .map(([, pid, ppid, start]) => ({ pid: Number(pid), ppid: Number(ppid), start }));
  const found = [];
  const add = (pid) => {
    const p = rows.find((r) => r.pid === pid);
    if (!p || found.some((f) => f.pid === pid)) return;
    found.push({ pid, start: p.start });
    for (const c of rows.filter((r) => r.ppid === pid)) add(c.pid);
  };
  add(root);
  return found;
}

/** Ends every process of `seen` ([{pid, start}]) still running with its
 * start time (never a pid since reused), with SIGKILL, and waits for them;
 * `run` reads which run (machine-lock's `running`). Returns those still
 * running after it. */
export async function endLeftovers(seen, { run = running } = {}) {
  const left = run(seen);
  for (const p of left) {
    try {
      process.kill(p.pid, "SIGKILL");
    } catch {}
  }
  let still = left;
  for (let i = 0; i < 50 && still.length; i++) {
    await new Promise((r) => setTimeout(r, 100));
    still = run(still);
  }
  return { left, still };
}

/** The lock's record, or null when there is none. A file that is no
 * record is refused, naming it: never read as free. Fields beyond the
 * record's own are left alone. */
export function readLock(file) {
  let text;
  try {
    text = readFileSync(file, "utf8");
  } catch (e) {
    if (e.code === "ENOENT") return null;
    throw e;
  }
  let r;
  try {
    r = JSON.parse(text);
  } catch {
    r = null;
  }
  const ok = r && typeof r.name === "string" && typeof r.started === "string" && Array.isArray(r.procs) && r.procs.length > 0 && r.procs.every((p) => Number.isInteger(p?.pid) && p.pid > 0 && p.pid <= MAX_PID && typeof p.start === "string");
  if (!ok) throw new Error(`${file} is no machine lock record (${JSON.stringify(text.slice(0, 120))}): see who wrote it; remove it only when no heavy job runs`);
  return r;
}

/** The slots of the lock at `file`, in slotFiles' order: [{slot (its file),
 * held (its record, or null)}]. */
export const readSlots = (file) => slotFiles(file).map((slot) => ({ slot, held: readLock(slot) }));

const holderText = (r) => `${r.name} (pid ${r.procs[0].pid}, ${r.job || "-"}) since ${r.started}`;
const secondsText = (s) => (s >= 60 ? `${Number((s / 60).toFixed(1))} min` : `${Number(s.toFixed(1))} s`);

/** Writes record `r` into `file` atomically: a full temp file linked in
 * (`create`: fails if the lock exists) or renamed over it. */
function writeRecord(file, r, create) {
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(r));
  if (!create) {
    renameSync(tmp, file);
    return true;
  }
  try {
    linkSync(tmp, file);
    return true;
  } catch (e) {
    if (e.code !== "EEXIST") throw e;
    return false;
  } finally {
    try {
      unlinkSync(tmp);
    } catch {}
  }
}

/** Why a take inside a holder's command (its HELD_ENV `heldAbove`) is refused. */
const nested = (heldAbove) => `refused: this runs under the machine lock already (held by ${heldAbove}): a take here would wait on its own holder`;

/** Takes a slot of the lock at `file` for `name` doing `job`: the first
 * free one, in slotFiles' order. The first to create a slot's file has it,
 * the others poll every `pollMs`; a stale slot is taken over, said; the
 * slots' holders are said every `sayEveryS` while waiting; past `maxWaitS`, or when `cancelled()` names a
 * reason, it gives up. Refused at once inside a holder's command
 * (`heldAbove`: its HELD_ENV) and when the lock's folder is not there.
 * Returns {waitedS, holders, record, slot (its file), env (for what the
 * holder runs), setProcs(procs), release()}. */
export async function takeLock({ file, name, job = "", maxWaitS = 3600, pollMs = 1000, sayEveryS = 60, say = console.log, cancelled = () => "", heldAbove = process.env[HELD_ENV] ?? "" }) {
  if (heldAbove) throw new Error(nested(heldAbove));
  if (!existsSync(dirname(file))) throw new Error(`the machine lock's folder ${dirname(file)} is not there: WK_MACHINE_LOCK must name this machine's one lock file, in a folder that exists`);
  const t0 = Date.now();
  const holders = [];
  let lastSaid = -Infinity;
  const holder = { pid: process.pid, start: startTime(process.pid) };
  const record = { name, job, started: "", procs: [holder] };
  let mine = "";
  for (;;) {
    const slots = readSlots(file);
    let tookOver = false;
    for (const { slot, held } of slots) {
      if (held && !holderAlive(held)) {
        takeOverStale(slot, held);
        say(`TOOK OVER a stale machine lock: ${holderText(held)}: none of its processes runs`);
        tookOver = true;
      }
    }
    if (tookOver) continue;
    for (const s of slots) {
      if (s.held) continue;
      record.started = new Date().toISOString();
      if (writeRecord(s.slot, record, true)) {
        mine = s.slot;
        break;
      }
    }
    if (mine) break;
    const blocking = slots.filter((s) => s.held).map((s) => s.held);
    for (const h of blocking) if (!holders.includes(h.name)) holders.push(h.name);
    const waited = (Date.now() - t0) / 1000;
    const who = blocking.length ? `held by ${blocking.map(holderText).join(" and ")}` : "taken by another just now";
    if (waited > maxWaitS) throw new Error(`GAVE UP after ${secondsText(maxWaitS)} waiting for the machine lock (${file}): ${who}`);
    if (cancelled()) throw new Error(`stopped waiting for the machine lock (${cancelled()}): ${who}`);
    if (waited - lastSaid >= sayEveryS) {
      say(`WAITING for the machine lock (${file}), ${secondsText(waited)} so far: ${who}`);
      lastSaid = waited;
    }
    await new Promise((r) => setTimeout(r, pollMs));
  }
  const ours = () => {
    const now = readLock(mine);
    if (!now || now.procs[0].pid !== holder.pid || now.started !== record.started) throw new Error(`the machine lock (${mine}) is not ours (${name}, pid ${holder.pid}): it holds ${now ? holderText(now) : "nothing"}`);
  };
  return {
    waitedS: (Date.now() - t0) / 1000,
    holders,
    record,
    slot: mine,
    env: { [HELD_ENV]: `${name} (pid ${holder.pid})` },
    /** Records those of `procs` ([{pid, start}]) still running beside the
     * holder (a process that ended is never one left running; `run` reads
     * which run): the lock is held while any runs. */
    setProcs(procs, run = running) {
      ours();
      const others = procs.filter((p, i) => p.pid !== holder.pid && procs.findIndex((q) => q.pid === p.pid && q.start === p.start) === i);
      record.procs = [holder, ...run(others)];
      writeRecord(mine, record, false);
    },
    release() {
      ours();
      unlinkSync(mine);
    },
  };
}

/** Removes the stale lock `held` from `file`: moved aside, and put back
 * when what was moved is not that record (another taker was faster). */
export function takeOverStale(file, held) {
  const aside = `${file}.stale-${process.pid}`;
  try {
    renameSync(file, aside);
  } catch (e) {
    if (e.code === "ENOENT") return;
    throw e;
  }
  let moved;
  try {
    moved = readLock(aside);
  } catch {
    moved = null;
  }
  if (!moved || moved.procs[0].pid !== held.procs[0].pid || moved.started !== held.started) {
    try {
      linkSync(aside, file);
    } catch (e) {
      throw new Error(`while taking over a stale machine lock, moved another (${moved ? holderText(moved) : "unreadable"}) aside and could not put it back: ${e.message}`);
    }
  }
  unlinkSync(aside);
}

// Validate even the baseline. A stalled core would silently change the
// machine being measured, so each core must advance between samples.
function cpuSample(read, number, previous) {
  const where = `CPU sample ${number}`;
  let cores;
  try {
    cores = read();
  } catch (e) {
    throw new Error(`${where} failed: ${e?.message ?? e}`);
  }
  if (!Array.isArray(cores) || !cores.length) throw new Error(`${where}: no CPUs returned`);
  if (previous && cores.length !== previous.length) throw new Error(`${where}: CPU count changed from ${previous.length} to ${cores.length}`);
  let busy = 0, idle = 0;
  for (let i = 0; i < cores.length; i++) {
    let advanced = false;
    for (const field of ["user", "nice", "sys", "irq", "idle"]) {
      const value = cores[i]?.times?.[field];
      const at = `${where}, core ${i}, ${field}`;
      if (!Number.isSafeInteger(value) || value < 0) throw new Error(`${at}: invalid counter ${String(value)}`);
      if (!previous) continue;
      const delta = value - previous[i].times[field];
      if (delta < 0) throw new Error(`${at}: counter regressed`);
      if (delta > 0) advanced = true;
      if (field === "idle") idle += delta;
      else busy += delta;
      if (!Number.isSafeInteger(busy + idle)) throw new Error(`${at}: unsafe CPU total`);
    }
    if (previous && !advanced) throw new Error(`${where}, core ${i}: no elapsed CPU time`);
  }
  return { cores, busy, idle };
}

/** One whole second across all CPUs after taking a slot. Compare ticks
 * directly, since even a displayed 50.00% can be below half. */
export async function waitForCpu({ maxWaitS = 3600, sayEveryS = 60, say = console.log, cancelled = () => "",
  cpu: { read = cpus, now = () => performance.now(), sleep = delay } = {}, observe = () => {} }) {
  const start = now();
  const deadline = start + maxWaitS * 1000;
  const rule = "the CPU to fall below 50%";
  let last = "", lastSaid = -Infinity;
  function check() {
    const reason = cancelled();
    if (reason) throw new Error(`stopped waiting for ${rule} (${reason})`);
    if (now() >= deadline) throw new Error(`GAVE UP after ${secondsText(maxWaitS)} waiting for ${rule}`);
  }
  try {
    check();
    let { cores } = cpuSample(read, 1);
    for (let n = 2; ; n++) {
      const from = now();
      const until = Math.min(from + 1000, deadline);
      for (;;) {
        check();
        const remaining = until - now();
        if (remaining <= 0) break;
        await sleep(Math.ceil(remaining));
      }
      check();
      const sample = cpuSample(read, n, cores);
      cores = sample.cores;
      const { busy, idle } = sample;
      const waitedS = (now() - start) / 1000;
      last = `${(100 * busy / (busy + idle)).toFixed(2)}% busy over ${secondsText((now() - from) / 1000)}, ${secondsText(waitedS)} elapsed`;
      observe();
      check();
      if (busy < idle) {
        say(`CPU below 50%: ${last}`);
        check();
        return { waitedS };
      }
      if (waitedS - lastSaid >= sayEveryS) {
        say(`WAITING for ${rule}: ${last}`);
        lastSaid = waitedS;
      }
    }
  } catch (e) {
    throw new Error(e.message + (last ? `: ${last}` : ""));
  }
}

/** `cmd` run under the lock at `file` (what `run` does): taken, CPU headroom
 * waited for, the command run in a group of its own (recorded in the lock),
 * what is left of that group ended when it exits, released. Its exit code;
 * 1 when the lock or the CPU wait was given up (said). `budgetS`: how long the
 * command should take; past it this is said, and the command goes on. */
export async function runUnderLock({ file, name, cmd, budgetS, maxWaitS = 3600, maxLoadWaitS = 3600, pollMs = 1000, sayEveryS = 60, say = console.error, cpu, heldAbove }) {
  const asked = performance.now();
  let lock, interrupted = "";
  const signals = ["SIGINT", "SIGTERM", "SIGHUP"];
  const stop = sig => { interrupted ||= sig; };
  const cancelled = () => interrupted;
  for (const sig of signals) process.on(sig, stop);
  try {
    lock = await takeLock({ file, name, job: cmd.slice(0, 3).join(" ").slice(0, 80), maxWaitS, pollMs, sayEveryS, say, cancelled, heldAbove });
    await waitForCpu({ maxWaitS: maxLoadWaitS, sayEveryS, say, cpu, cancelled });
  } catch (e) {
    lock?.release();
    say(e.message);
    return 1;
  } finally {
    for (const sig of signals) process.off(sig, stop);
  }
  const began = performance.now();
  const waited = `${((began - asked) / 60000).toFixed(1)} min`;
  const took = () => `${((performance.now() - began) / 60000).toFixed(1)} min of its ${Number((budgetS / 60).toFixed(1))} min budget`;
  const alarm = setInterval(() => say(`OVER BUDGET: ${name} has run ${took()} and is still going`), budgetS * 1000);
  const child = spawn(cmd[0], cmd.slice(1), { stdio: "inherit", detached: true, env: { ...process.env, ...lock.env } });
  // Every process seen in the command's tree, recorded in the lock.
  const seen = [];
  const look = () => {
    if (!child.pid) return;
    const fresh = processTree(child.pid).filter((p) => !seen.some((s) => s.pid === p.pid && s.start === p.start));
    if (fresh.length === 0) return;
    seen.push(...fresh);
    lock.setProcs(seen);
  };
  look();
  const sampler = setInterval(look, 1000);
  const forward = (sig) => () => {
    try {
      process.kill(-child.pid, sig);
    } catch {}
  };
  const handlers = signals.map((sig) => [sig, forward(sig)]);
  for (const [sig, h] of handlers) process.on(sig, h);
  const [code, signal, err] = await new Promise((done) => {
    child.on("error", (e) => done([null, null, e.message]));
    child.on("exit", (c, s) => done([c, s, ""]));
  });
  clearInterval(sampler);
  clearInterval(alarm);
  say(`${name} took ${took()}, after waiting ${waited} to start`);
  for (const [sig, h] of handlers) process.off(sig, h);
  const { left, still } = await endLeftovers(seen);
  if (left.length) say(`the command exited leaving ${left.map((p) => `pid ${p.pid}`).join(", ")} running: ended (SIGKILL)`);
  if (still.length) {
    lock.setProcs(still);
    say(`${still.map((p) => `pid ${p.pid}`).join(", ")} still run after SIGKILL: the lock is kept on them`);
    return 1;
  }
  lock.release();
  if (err) say(`the command did not start: ${err}`);
  if (signal) say(`the command ended by ${signal}`);
  return code ?? 1;
}

/** The verified mark of `env`: { rec } the holder's record (with `slot` its
 * file), or { why } it holds none. A mark is verified when HELD_ENV names
 * pid N, and the record in one of WK_MACHINE_LOCK's slots has N as its
 * holder, running with its recorded start time. */
export function verifiedMark(env) {
  const mark = env[HELD_ENV];
  if (!mark) return { why: `no machine lock mark (${HELD_ENV} is not set)` };
  const pid = Number(mark.match(/\(pid (\d+)\)$/)?.[1]);
  if (!pid) return { why: `${HELD_ENV}=${JSON.stringify(mark)} names no pid` };
  if (!env.WK_MACHINE_LOCK) return { why: `${HELD_ENV} names pid ${pid}, but WK_MACHINE_LOCK is not set` };
  let held;
  try {
    held = readSlots(env.WK_MACHINE_LOCK).filter((s) => s.held);
  } catch (e) {
    return { why: e.message };
  }
  if (held.length === 0) return { why: `${env.WK_MACHINE_LOCK} is not held` };
  const { slot, held: r } = held.find((s) => s.held.procs[0].pid === pid) ?? held[0];
  if (r.procs[0].pid !== pid) return { why: `pid ${pid} does not hold it: held by ${held.map((s) => holderText(s.held)).join(" and ")}` };
  let alive;
  try {
    alive = running([r.procs[0]]).length > 0;
  } catch (e) {
    return { why: e.message };
  }
  if (!alive) return { why: `pid ${pid} holds it no longer: it does not run with its recorded start time (${slot})` };
  return { rec: { ...r, slot } };
}

/** A word of a command as a shell reads it back: quoted when it holds
 * anything but plain characters. */
const shellWord = (w) => (/^[\w@%+=:,./-]+$/u.test(w) ? w : `'${w.replaceAll("'", "'\\''")}'`);

/** The refusal of heavy command `cmd` (its words, or the text) under
 * `env`: why, and the command wrapped in `run`; "" under a verified mark. */
export function lockRefusal(cmd, { env = process.env } = {}) {
  const { why } = verifiedMark(env);
  if (!why) return "";
  const text = Array.isArray(cmd) ? cmd.map(shellWord).join(" ") : cmd;
  return `refused: ${why}: a heavy step runs only under the machine lock (docs/PRACTICES.md, Running the tests); run it as:\nnode tools/machine-lock.mjs run --name=<who> --budget-min=<minutes> -- ${text}`;
}

/** A heavy entry point's check: returns under a verified mark; otherwise
 * prints the refusal (its own command, as typed, wrapped) and ends this
 * process with exit 2. */
export function refuseUnlessLocked() {
  exitOnRefusal(lockRefusal(cliCommand()));
}

function cliCommand() {
  const script = relative(process.cwd(), process.argv[1]) || process.argv[1];
  return ["node", script, ...process.argv.slice(2)];
}

function exitOnRefusal(said) {
  if (!said) return;
  process.stderr.write(`${said}\n`);
  process.exit(2);
}

/** A made-up place is light. All other places require a verified mark.
 * An embedded builder must be able to unwind its caller on refusal. */
export function placeLockRefusal(placePath, command) {
  return existsSync(join(dirname(placePath), MADE_UP)) ? "" : lockRefusal(command);
}

export function refuseUnlessMadeUp(placePath) {
  exitOnRefusal(placeLockRefusal(placePath, cliCommand()));
}

function usage(why) {
  process.stderr.write(`usage: node tools/machine-lock.mjs run --name=<who> --budget-min=<minutes> [--max-wait-min=60] [--max-load-wait-min=60] -- <command…> | held -- <command…> | status (${why})\n`);
  process.exit(2);
}

async function main() {
  const argv = process.argv.slice(2);
  if (argv[0] === "status") {
    let file;
    try {
      file = lockPath();
    } catch (e) {
      usage(e.message);
    }
    for (const slot of slotFiles(file)) {
      let r;
      try {
        r = readLock(slot);
      } catch (e) {
        console.log(`CORRUPT: ${e.message}`);
        process.exitCode = 1;
        return;
      }
      if (!r) {
        console.log(`not held (${slot})`);
        continue;
      }
      let held;
      try {
        held = holderAlive(r);
      } catch (e) {
        console.log(`REFUSED: ${e.message}`);
        process.exitCode = 1;
        return;
      }
      console.log(`held by ${holderText(r)}${held ? "" : ": STALE, none of its processes runs"}`);
    }
    return;
  }
  if (argv[0] === "held") {
    if (argv[1] !== "--" || argv.length < 3) usage("held takes -- <command…>");
    const said = lockRefusal(argv.slice(2));
    if (said) {
      console.error(said);
      process.exitCode = 2;
    }
    return;
  }
  if (argv[0] !== "run") usage("no run, held or status");
  const dash = argv.indexOf("--");
  const opts = dash < 0 ? argv.slice(1) : argv.slice(1, dash);
  const cmd = dash < 0 ? [] : argv.slice(dash + 1);
  const o = { "max-wait-min": "60", "max-load-wait-min": "60" };
  for (const a of opts) {
    const m = a.match(/^--(name|budget-min|max-wait-min|max-load-wait-min)=(.+)$/);
    if (!m) usage(`unknown or empty argument ${a}`);
    o[m[1]] = m[2];
  }
  if (!o.name) usage("no --name=<who>");
  if (!o["budget-min"]) usage("no --budget-min=<minutes>: how long the command should take");
  if (cmd.length === 0) usage("no command after --");
  for (const k of ["budget-min", "max-wait-min", "max-load-wait-min"]) if (!(Number(o[k]) > 0)) usage(`--${k}=${o[k]} is not a positive number`);
  // A wrong command line is refused (exit 2) first, wherever it runs; then a run inside a holder's command.
  if (process.env[HELD_ENV]) {
    console.error(nested(process.env[HELD_ENV]));
    process.exitCode = 1;
    return;
  }
  let file;
  try {
    file = lockPath();
  } catch (e) {
    usage(e.message);
  }
  process.exitCode = await runUnderLock({ file, name: o.name, cmd, budgetS: o["budget-min"] * 60, maxWaitS: o["max-wait-min"] * 60, maxLoadWaitS: o["max-load-wait-min"] * 60 });
}

if (import.meta.main) await main();
