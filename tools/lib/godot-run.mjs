// Runs one Godot test and judges it: the one verdict, used by
// tools/godot-test.mjs (one test) and tools/godot-tests.mjs (every test).
//
// A test passes only when its own final `<name>: PASS|FAIL` line (the one
// tests/support/test_run.gd prints last) is `<name>: PASS`, Godot exits 0,
// nothing after that line is an error (the engine may still print
// warnings there while it shuts down), and Godot never warned that a thread
// was destroyed unjoined (it does so at exit, after that line). Godot exits 0 when a script, or a
// script it loads, fails to parse: the test never ran, and only the missing
// line shows it.
//
// The one exception, declared by the test itself: a test that quits on
// purpose with something left at exit (a disk read blocked at quit) prints,
// before its final line, one `EXPECTED AT EXIT: <start of a line>` per line
// it expects after that line. Each declaration excuses exactly one line after
// the final line that starts with it (an error, or the unjoined-thread
// warning), and must be met: one not printed fails the test. A line no
// declaration matches is judged as always.
//
// Godot runs in a process group of its own (run-in-group.mjs) with every
// Godot the test starts. Past the deadline that group is ended and the run
// is "not run". Two deadlines guard a Godot test, each for what the other
// cannot see: test_run.gd's own time limit, inside Godot, ends a test that
// hangs while it runs and names the sections still open; this deadline, out
// of Godot, ends a hang before the test's run starts or after it ends, a
// Godot stuck where no frame comes, and a test's child Godots.

import { DRAIN_S, startInGroup } from "./run-in-group.mjs";

/** Above the longest time limit a test sets itself (tiles3d_fuzz, 3600 s)
 * and test_run.gd's kill grace after it (15 s), so a test's own limit ends
 * a hang first. */
export const DEFAULT_DEADLINE_S = 3900;
/** The longest deadline a timer holds (2^31 - 1 ms). */
export const MAX_DEADLINE_S = 2147483;

/** `text` as a deadline in seconds, or "" when it is none: a plain
 * positive number up to MAX_DEADLINE_S. */
export function deadlineFrom(text) {
  const s = Number(text);
  return /^\d+(\.\d+)?$/.test(text) && s > 0 && s <= MAX_DEADLINE_S ? s : "";
}

/** The test's name: --script res://tests/<name>.gd, or a res://tests/<name>.tscn argument. */
export function testName(args) {
  const i = args.indexOf("--script");
  const target = i >= 0 ? args[i + 1] : args.find((a) => /^res:\/\/tests\/.*\.tscn$/.test(a));
  const m = target?.match(/^res:\/\/tests\/(?:.*\/)?([A-Za-z0-9_]+)\.(gd|tscn)$/);
  return m ? m[1] : "";
}

/** The one reader of run-in-group's result `run` (a Godot test here, the
 * other steps in tools/godot-tests.mjs): {status, why, unsure} when how the
 * run ended decides it, else null (its exit code and output decide). A
 * process of its group that could not be confirmed gone is named first,
 * even when the run was stopped: `unsure` holds its pids. */
export function runEnd(name, run) {
  const { code, signal, startError, stopped, leftover, drained, unsure } = run;
  const exit = code ?? signal;
  if (startError) return { status: "failed", why: `${name} did not start (${startError})` };
  if (unsure.length > 0) return { status: "failed", why: `${name}${stopped ? ` was ${stopped} and` : ""}: its group could not be signalled (EPERM) and its process ${unsure.join(" ")} still runs`, unsure };
  if (stopped) return { status: "not run", why: `not run: ${name} was ${stopped} (stopped)` };
  if (leftover) return { status: "failed", why: `${name} exited (${exit}) but left a process of its group running (killed)` };
  if (!drained) return { status: "failed", why: `${name}'s output was still held open ${DRAIN_S} s after it exited (${exit}), by a process outside its group` };
  return null;
}

/** The start of Godot's warning for a thread never joined (core Thread's destructor). */
export const UNJOINED_THREAD = "WARNING: A Thread object is being destroyed without its completion having been realized";
/** A test's declaration of a line it expects after its final line. */
export const EXPECTED_AT_EXIT = "EXPECTED AT EXIT: ";

/** How a run went: {status: "passed" | "failed" | "not run", why}. `run`
 * is run-in-group's result, `output` what Godot printed (its end at least). */
export function judge(name, run, output) {
  const ended = runEnd(name, run);
  if (ended) return ended;
  const { code, signal } = run;
  const exit = code ?? signal;
  const lines = output.split(/\r?\n/).map((l) => l.trim());
  const at = lines.findLastIndex((l) => l === `${name}: PASS` || l === `${name}: FAIL`);
  if (at < 0) return { status: "failed", why: `${name} did not run to its end: no "${name}: PASS" line (exit ${exit}; a parse error, a crash or a kill)` };
  // The lines after the final line the test declared (EXPECTED_AT_EXIT), one
  // each, taken out; a declaration not met fails.
  const excused = new Set();
  for (const d of lines.slice(0, at).filter((l) => l.startsWith(EXPECTED_AT_EXIT))) {
    const want = d.slice(EXPECTED_AT_EXIT.length).trim();
    const i = lines.findIndex((l, j) => j > at && !excused.has(j) && want !== "" && l.startsWith(want));
    if (i < 0) return { status: "failed", why: `${name} declared "${want}" at exit, and no such line came after its final line` };
    excused.add(i);
  }
  const judged = lines.map((l, j) => (excused.has(j) ? "" : l));
  const late = judged.slice(at + 1).find((l) => /^(ERROR|SCRIPT ERROR|USER ERROR)\b/.test(l));
  if (late) return { status: "failed", why: `${name} logged an error after its final line: ${late}` };
  // Godot's warning for a Thread object freed while its thread was never
  // joined, printed at exit after the test's final line (a read left running,
  // or finished and never joined): a failure wherever it is printed.
  const unjoined = judged.find((l) => l.startsWith(UNJOINED_THREAD));
  if (unjoined) return { status: "failed", why: `${name} left a thread unjoined (Godot's warning, at exit): ${unjoined}` };
  if (lines[at] === `${name}: FAIL`) return { status: "failed", why: `${name} failed (exit ${exit})` };
  if (code !== 0) return { status: "failed", why: `${name} printed PASS but Godot exited ${exit}` };
  return { status: "passed", why: "" };
}

/** Runs `godot args` (a test) with `deadlineS`; `onData(chunk, stream)`
 * gets the output. Returns {stop(why), result}: result resolves to
 * judge()'s {status, why}. */
export function runGodotTest(godot, args, { deadlineS, onData }) {
  const name = testName(args);
  let tail = "";
  const run = startInGroup(godot, args, {
    deadlineS,
    onData: (chunk, stream) => {
      onData(chunk, stream);
      tail = (tail + chunk.toString("utf8")).slice(-(1 << 20));
    },
  });
  return { stop: run.stop, result: run.result.then((r) => judge(name, r, tail)) };
}
