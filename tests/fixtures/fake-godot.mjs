#!/usr/bin/env node
// A stand-in for Godot in tests/godot-test.test.mjs and godot-tests.test.mjs:
// behaves as the FAKE_GODOT environment variable says (default "pass"), for
// the test named by --script res://tests/<name>.gd; "<test>=<how>,..." gives
// each test its own ("pass" for one not named). It prints "LEADER <pid>"
// first, and "CHILD <pid>" / "ESCAPED <pid>" for each process it starts, once
// spawn has returned (the process is there), each line added to the file
// FAKE_PIDS names before it is printed (a runner may end the group as soon as
// it sees output, and a killed runner may lose what it had not passed on), so
// that a test can end any left behind by pid. No mode waits on a clock: what
// a test needs to have happened has happened when its line is printed.
import { spawn } from "node:child_process";
import { appendFileSync } from "node:fs";

const args = process.argv.slice(2);
const name = (args[args.indexOf("--script") + 1] ?? "").replace(/^.*\/|\.gd$/g, "");
const given = process.env.FAKE_GODOT ?? "pass";
const how = /^\w+=/.test(given) ? (Object.fromEntries(given.split(",").map((p) => p.split("=")))[name] ?? "pass") : given;
const forever = ["-e", "setInterval(() => {}, 1000)"];
/** Says process `pid`'s `role`: in FAKE_PIDS, then on the output. */
const say = (role, pid) => {
  if (process.env.FAKE_PIDS) appendFileSync(process.env.FAKE_PIDS, `${role} ${pid}\n`);
  console.log(`${role} ${pid}`);
};
/** A child that never ends, on this process's output (as a child Godot
 * started by OS.execute holds its parent's stderr), in this process group. */
const childForEver = () => {
  const c = spawn(process.execPath, forever, { stdio: "inherit" });
  say("CHILD", c.pid);
  return c;
};
say("LEADER", process.pid);
console.log("Godot Engine (fake)");
if (how === "pass") { console.log(`${name}: PASS`); process.exit(0); }
if (how === "fail") { console.log(`${name}: FAIL`); process.exit(1); }
if (how === "parse-error") { console.log("SCRIPT ERROR: Parse Error: Expected end of statement."); console.log(`ERROR: Failed to load script "res://tests/${name}.gd" with error "Parse error".`); process.exit(0); }
if (how === "pass-then-exit-1") { console.log(`${name}: PASS`); process.exit(1); }
if (how === "pass-then-warning") { console.log(`${name}: PASS`); console.log("WARNING: 1 ObjectDB instance was leaked at exit"); process.exit(0); }
if (how === "pass-then-error") { console.log(`${name}: PASS`); console.log("ERROR: something went wrong in shutdown"); process.exit(0); }
if (how === "pass-then-fail") { console.log(`${name}: PASS`); console.log(`${name}: FAIL`); process.exit(0); }
if (how === "other-test-pass") { console.log("other_test: PASS"); process.exit(0); }
if (how === "pass-inside-a-line") { console.log(`  FAIL x ${name}: PASS`); process.exit(0); }
if (how.startsWith("failures:")) {
  // test_run.gd's ending: FAILURES: <n>, each "  FAIL <text>", then the FAIL
  // line. Failures are separated by ";", blocks by "~block~"; after
  // "~after:", a line printed after the FAIL line.
  const [lists, after] = how.slice(9).split("~after:");
  for (const list of lists.split("~block~").map((l) => l.split(";"))) {
    console.log(`FAILURES: ${list.length}`);
    for (const f of list) console.log(`  FAIL ${f}`);
  }
  console.log(`${name}: FAIL`);
  if (after) console.log(after);
  process.exit(1);
}
if (how === "hang") setInterval(() => {}, 1000);
if (how === "ignore-term-hang") { process.on("SIGTERM", () => console.log("leader ignored SIGTERM")); console.log("IGNORING SIGTERM"); setInterval(() => {}, 1000); }
if (how === "child-hang") { childForEver(); setInterval(() => {}, 1000); }
if (how === "pass-leaving-child") {
  childForEver().unref();
  console.log(`${name}: PASS`);
  process.exit(0);
}
if (how === "escape-keeping-output") {
  // A process that leaves the group (a session of its own) and keeps the output open.
  const c = spawn(process.execPath, forever, { stdio: "inherit", detached: true });
  c.unref();
  say("ESCAPED", c.pid);
  console.log(`${name}: PASS`);
  process.exit(0);
}
