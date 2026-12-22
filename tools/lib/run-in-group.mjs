// Runs a command in a process group of its own, so that it can be ended
// whole: the command and every process it starts (a test's child Godots, a
// shell's commands) unless one of them leaves the group itself. Used by
// lib/godot-run.mjs (a Godot test) and tools/godot-tests.mjs (the other
// steps). Only the group started here is ever signalled.
//
// The result is decided when the command exits, not when its output pipes
// close: a process it started may hold them open for ever. Then:
// - stopped: the deadline passed or stop() was called; the group was ended
//   (SIGTERM, then SIGKILL after STOP_GRACE_S).
// - leftover: the command exited and left a process of its group running;
//   that process was killed (SIGKILL).
// - drained false: its output was still held open DRAIN_S after it exited,
//   by a process outside its group (which is not killed here).
// - unsure: the pids of processes of the group still running when the
//   group could not be signalled (EPERM); empty when none.
// Not seen: a process that leaves the group AND closes its output.

import { execFileSync, spawn } from "node:child_process";

/** How long after the command exits its output may still arrive. */
export const DRAIN_S = 10;
/** How long a stopped group has between SIGTERM and SIGKILL. */
export const STOP_GRACE_S = 5;

/** The pids of process group `pgid` still running, read from the output of
 * `ps -A -o pid=,pgid=,stat=`: neither a zombie (state Z) nor exiting (flag
 * E, "trying to exit": ended, its exit not yet done). */
export function stillInGroup(ps, pgid) {
  return ps.split("\n").map((l) => l.trim().split(/\s+/))
    .filter(([, g, stat]) => Number(g) === pgid && stat && !stat.startsWith("Z") && !stat.includes("E")).map(([pid]) => pid);
}

/** Starts `cmd args` (stdin closed). `onData(chunk, stream)` gets its output
 * ("stdout" or "stderr"); `deadlineS` (> 0) stops it. Returns {pid (the
 * group's id), stop(why, graceS = `graceS`: SIGTERM, then SIGKILL after
 * graceS; 0: SIGKILL at once), result}, result resolving to {code, signal,
 * startError, stopped, leftover, drained, unsure}. */
export function startInGroup(cmd, args, { cwd, env, deadlineS, onData, graceS = STOP_GRACE_S }) {
  if (!(deadlineS > 0)) throw new Error(`startInGroup: deadline ${deadlineS} is not a positive number of seconds`);
  const child = spawn(cmd, args, { cwd, env, stdio: ["ignore", "pipe", "pipe"], detached: true });
  child.stdout.on("data", (c) => onData(c, "stdout"));
  child.stderr.on("data", (c) => onData(c, "stderr"));
  const closed = new Promise((done) => child.on("close", done));
  const exited = new Promise((done) => {
    child.on("error", (e) => done([null, null, e.message]));
    child.on("exit", (c, s) => done([c, s, ""]));
  });
  let stopped = "";
  let grace = null;
  /** "sent"; "none": no process in the group; "exited": only processes
   * that have exited and wait to be reaped, or are exiting (macOS answers
   * EPERM for such a group: measured, a killed child Godot's group under
   * load, 9 of 80 runs; and a group ended by SIGTERM whose child was still
   * exiting, ps stat "?E", kill(pid, 0) already ESRCH, when its leader's
   * exit was seen: PHP-77), checked with ps (stillInGroup); else "live
   * <pids>": EPERM with a process of the group still running. */
  const signalGroup = (sig) => {
    if (!child.pid) return "none";
    try {
      process.kill(-child.pid, sig);
      return "sent";
    } catch (e) {
      if (e.code === "ESRCH") return "none";
      if (e.code !== "EPERM") throw e;
      const live = stillInGroup(execFileSync("ps", ["-A", "-o", "pid=,pgid=,stat="], { encoding: "utf8" }), child.pid);
      return live.length === 0 ? "exited" : `live ${live.join(" ")}`;
    }
  };
  const stop = (why, wait = graceS) => {
    if (stopped) {
      // Stopped already: a stop with no grace still ends it at once.
      if (wait === 0) signalGroup("SIGKILL");
      return;
    }
    stopped = why;
    if (wait === 0) {
      signalGroup("SIGKILL");
      return;
    }
    signalGroup("SIGTERM");
    grace = setTimeout(() => signalGroup("SIGKILL"), wait * 1000);
  };
  const timer = setTimeout(() => stop(`not over after ${deadlineS} s`), deadlineS * 1000);
  const result = (async () => {
    const [code, signal, startError] = await exited;
    clearTimeout(timer);
    // The command is gone; whatever is left of its group is ended now.
    const after = signalGroup("SIGKILL");
    const leftover = after === "sent" && !stopped && !startError;
    const unsure = after.startsWith("live") ? after.slice(5).split(" ") : [];
    if (grace) clearTimeout(grace);
    let drainTimer;
    const drained = await Promise.race([closed.then(() => true), new Promise((r) => { drainTimer = setTimeout(() => r(false), DRAIN_S * 1000); })]);
    clearTimeout(drainTimer);
    if (!drained) {
      child.stdout.destroy();
      child.stderr.destroy();
    }
    return { code, signal, startError, stopped, leftover, drained, unsure };
  })();
  return { pid: child.pid, stop, result };
}
