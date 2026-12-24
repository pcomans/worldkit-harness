// The tests whose verdict depends on how fast the machine runs. Whole
// `npm test` runs them unless given --skip-timed, which
// leaves exactly these out, by name, and says so: for a run on a busy
// machine, where they fail for no fault of the change.

/** The words a run with --skip-timed says, where it names what it left out. */
export const SKIP_TIMED = "timed tests: skipped (--skip-timed)";

/** The line whole `npm test` (tools/test.mjs) starts its list of what it
 * left out with, `n` the count. */
export const leftOutLine = (n) => `${SKIP_TIMED}: ${n} left out of this run:`;

/** Node tests: the file under tests/ and the test's name, exact; `via` the
 * helper under tests/ whose clock read it judges by, if any. */
export const TIMED_NODE = [
  { file: "machine-lock.test.mjs", name: "a wait for the lock ends at once when cancelled (a signal to the gate), naming why", why: "a wait ended within 2 s" },
  { file: "machine-lock.test.mjs", name: "a `run` inside a command run under the lock is refused at once, naming the holder (no wait on its own holder)", why: "a refusal within 10 s" },
  { file: "way-grading.test.mjs", name: "2. the fit's time grows in proportion to the way's length, not faster", why: "a fit's time ratio" },
  { file: "way-junctions.test.mjs", name: "a 4 m service road held between two level roads 4.5 m apart rising 2.35–2.5 m resolves in well under a second, as a conflict reported with its slack and both hosts", why: "a fit within its time budget" },
];
