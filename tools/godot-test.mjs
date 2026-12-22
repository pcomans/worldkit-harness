// [Tests and the machine] Runs one Godot test and prints its verdict.
//
// Runs one Godot test (game/tests/<name>.gd or .tscn) and prints its
// verdict: `GODOT TEST PASSED: <name>` or `GODOT TEST FAILED: <why>`. The
// verdict is lib/godot-run.mjs's, the one tools/godot-tests.mjs uses too: a
// test passes only on its own final `<name>: PASS` line, exit 0 and no error
// after that line; past the deadline its whole process group (its child
// Godots too) is ended and it is "not run".
//
//   node tools/godot-test.mjs [--godot=<binary>] [--deadline-s=<s>] -- <Godot arguments>
//   e.g. node tools/godot-test.mjs -- --headless --path game --script res://tests/lod_test.gd
//
// The Godot binary is --godot, else the WH_GODOT environment variable. The
// test's output is passed through. --deadline-s: a positive number of
// seconds up to 2147483 (what a timer holds); without it, 3900.
// Interrupted (SIGINT, SIGTERM, SIGHUP), its own output closed (EPIPE) or
// an error in the runner, the runner ends the group and the run is "not
// run". Exit 0 when the test passed, 1 otherwise, 2 for a wrong
// command.

import { writeSync } from "node:fs";

import { DEFAULT_DEADLINE_S, MAX_DEADLINE_S, deadlineFrom, runGodotTest, testName } from "./lib/godot-run.mjs";

const argv = process.argv.slice(2);
const sep = argv.indexOf("--");
const own = sep >= 0 ? argv.slice(0, sep) : argv;
const godotArgs = sep >= 0 ? argv.slice(sep + 1) : [];
const opt = {};
for (const a of own) {
  const m = a.match(/^--(godot|deadline-s)=(.*)$/);
  if (!m) usage(`unknown argument ${a}`);
  opt[m[1]] = m[2];
}
const godot = opt.godot ?? process.env.WH_GODOT;
if (!godot) usage("no Godot binary: --godot=<binary> or WH_GODOT");
if (godotArgs.length === 0) usage("no Godot arguments after --");
const name = testName(godotArgs);
if (!name) usage("no test in the Godot arguments (--script res://tests/<name>.gd or res://tests/<name>.tscn)");
const deadline = opt["deadline-s"] === undefined ? DEFAULT_DEADLINE_S : deadlineFrom(opt["deadline-s"]);
if (deadline === "") usage(`--deadline-s=${opt["deadline-s"]} is not a positive number of seconds up to ${MAX_DEADLINE_S}`);

const run = runGodotTest(godot, godotArgs, {
  deadlineS: deadline,
  onData: (chunk, stream) => (stream === "stdout" ? process.stdout : process.stderr).write(chunk),
});
// Interrupted, its own output closed (EPIPE: a reader gone) or an error in
// the runner: the group is ended all the same.
for (const sig of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(sig, () => run.stop(`interrupted (${sig})`));
for (const s of [process.stdout, process.stderr]) s.on("error", (e) => run.stop(`interrupted (the runner's output closed: ${e.code ?? e.message})`));
process.on("uncaughtException", (e) => {
  run.stop(`interrupted (an error in the runner: ${e.message})`);
  process.exitCode = 1;
});
const { status, why } = await run.result;
// Not process.exit(): output to a pipe is written asynchronously (macOS), and
// an exit would drop what is still queued, this line too.
console.log(status === "passed" ? `GODOT TEST PASSED: ${name}` : `GODOT TEST FAILED: ${why}`);
process.exitCode = status === "passed" ? (process.exitCode ?? 0) : 1;

function usage(why) {
  writeSync(2, `usage: node tools/godot-test.mjs [--godot=<binary>] [--deadline-s=<s>, default ${DEFAULT_DEADLINE_S}] -- <Godot arguments> (${why})\n`);
  process.exit(2);
}
