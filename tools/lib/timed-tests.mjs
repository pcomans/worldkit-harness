// The tests whose verdict depends on how fast the machine runs. Whole
// `npm test` and the Godot suite run them unless given --skip-timed, which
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
  { file: "godot-tests.test.mjs", name: "a signal to the command ends the running Godot's group at once, a Godot that ignores SIGTERM too (no grace a caller's own kill could race)", why: "SIGTERM honoured within 2.5 s" },
  { file: "machine-lock.test.mjs", name: "a wait for the lock ends at once when cancelled (a signal to the gate), naming why", why: "a wait ended within 2 s" },
  { file: "machine-lock.test.mjs", name: "a `run` inside a command run under the lock is refused at once, naming the holder (no wait on its own holder)", why: "a refusal within 10 s" },
  { file: "way-grading.test.mjs", name: "2. the fit's time grows in proportion to the way's length, not faster", why: "a fit's time ratio" },
  { file: "way-junctions.test.mjs", name: "a 4 m service road held between two level roads 4.5 m apart rising 2.35–2.5 m resolves in well under a second, as a conflict reported with its slack and both hosts", why: "a fit within its time budget" },
];

/** Godot suite entries (tools/godot-tests.mjs): the entry's id. */
export const TIMED_GODOT = [
  { id: "flight_test:real", why: "frames paced in real time (--max-fps 60): streaming runs on real time, so a slow machine changes what it sees; each flight within length/speed + 60 s" },
  { id: "tiles3d_folder_test", why: "a blocked read stopped within its 1.5 s limit + 10 s, at least 10 frames a second while blocked, and the quit's 'for 1.0 s' (tiles3d_folder_test.gd took_s, frames, EXPECTED AT EXIT)" },
  { id: "view_links_test:real", why: "a viewpoint and its report at most 2000 µs (view_links_test.gd, us > 2000)" },
  { id: "where_indicator_test", why: "the indicator's text at most 500 µs a frame (where_indicator_test.gd, us > 500)" },
  { id: "where_indicator_test:touch", why: "the indicator's text at most 500 µs a frame (where_indicator_test.gd, us > 500), on a touch screen" },
];
