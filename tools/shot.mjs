#!/usr/bin/env node
// [Look at it] Takes one shot of the game from a given view.
//
// Takes one matched-view shot (docs/SHOOTOUTS.md, 6.5), on macOS keeping
// the keyboard focus where it is as far as it can (not always: below):
//
//   node tools/shot.mjs [--godot=<Godot.app or binary>] [--game=<dir>] [--direct] [--log=<file>]
//     [--timeout=<s>] [--keep-godot-in-front] -- \
//     --world=real --world-file=<tileset.json> --view=<...> | --top=<...> [--size=<w>x<h>] --shot=<file.png> [--marks=<file.json>] [...]
//
// Everything after `--` is the game's own arguments (game/README.md);
// `--quit` is added. --godot: Godot's .app (on macOS) or binary; else the
// environment variable WH_GODOT. --game: the game's directory (default this
// checkout's game/). On macOS the game is started through `open`, in the
// background and hidden, its output in --log (default <shot without
// .png>.log); --direct, and every other platform, runs the binary itself,
// its output on this console (for debugging).
//
// The focus (docs/SHOOTOUTS.md 6.5, measured 2026-11-15, polling every
// 0.1 s): Godot asks to be the front app when its window opens, even
// started with `open -g`. With the app that runs this tool in front it was
// in front for about 1.8 s; with another app in front, 0 s twice, and
// about 0.2 s once with the hand-back below. Not measured: the hand-back
// with the tool's own app in front. The shot ignores the keyboard and the
// mouse either way.
//
// The tool passes the app in front at its start to the game
// (--give-focus-to=<bundle id>); if the shot's window takes the focus, the
// game hands it straight back (--keep-godot-in-front: it does not). A
// bundle id that is not letters, digits, dots and dashes (or none) is not
// passed: the shot goes on without the hand-back and says so in one line. The
// tool watches the front app every 50 ms and says how long Godot was in
// front. The game takes no keyboard or mouse input during a shot.
//
// --timeout (default the game's own --view-timeout, 300 s, + 60 s): past
// it, and on Ctrl-C, the tool ends the Godot it started (by its pid: the
// process running this Godot with this shot's own --shot=, not running
// before; never by name) and the process it spawned, and reports a failure.
//
// The picture and its sidecar are removed first, so an old one is never
// read as this shot's. The outcome is read from them (tools/lib/shot-launch.mjs
// shotResult), not from an exit code (`open`'s is its own). Exit: 0 saved;
// 4 saved, but the camera's point is outside the place's data; 3 failed
// (the reason printed, and the game's VIEW FAILED lines) or timed out; 2 a
// wrong command, or a game whose worktree is not set up (its decoder not
// built or its project not imported: tools/lib/worktree-setup.mjs, PHP-288,
// each piece named with its fix); 130 stopped by Ctrl-C.

import { execFileSync, spawn } from "node:child_process";
import { existsSync, readFileSync, rmSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { PIN } from "./world-assets.mjs";
import { checkSetup, setupRefusal } from "./lib/worktree-setup.mjs";
import { focusHandBack, frontApp, godotPaths, launchCommand, ownGodot, shotOf, shotResult, viewTimeout } from "./lib/shot-launch.mjs";

const usage = "usage: node tools/shot.mjs [--godot=<Godot.app or binary>] [--game=<dir>] [--direct] [--log=<file>] [--timeout=<s>] [--keep-godot-in-front] -- <the game's arguments, with --shot=<file.png>>";
const argv = process.argv.slice(2);
const split = argv.indexOf("--");
const own = split < 0 ? argv : argv.slice(0, split);
const gameArgs = split < 0 ? [] : argv.slice(split + 1);
const option = (name) => own.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
const fail = (why, code = 2) => {
  console.error(why);
  console.error(usage);
  process.exit(code);
};
const unknown = own.filter((a) => !["--godot=", "--game=", "--log=", "--timeout="].some((p) => a.startsWith(p)) && !["--direct", "--keep-godot-in-front"].includes(a));
if (split < 0 || unknown.length) fail(split < 0 ? "the game's arguments go after --" : `not an option of this tool: ${unknown.join(" ")} (the game's arguments go after --)`);
const png = shotOf(gameArgs);
if (!png || !png.endsWith(".png")) fail("the game's arguments need --shot=<file.png>");
const given = option("godot") || process.env.WH_GODOT;
if (!given) fail("which Godot: --godot=<Godot.app or binary>, or the environment variable WH_GODOT");
const timeoutS = option("timeout") != null ? Number(option("timeout")) : viewTimeout(gameArgs) + 60;
if (!(timeoutS > 0)) fail("--timeout=<seconds> above 0");
const godot = godotPaths(given);
const game = option("game") ?? join(dirname(fileURLToPath(import.meta.url)), "..", "game");
// The game's worktree set up (tools/lib/worktree-setup.mjs; PHP-288): its decoder built and its project imported,
// a checkout's pinned assets installed (a staged player's folder has no pin: its assets were checked when it was staged).
const wt = resolve(game, "..");
const setup = checkSetup(wt, { pieces: ["decoder", ...(existsSync(join(wt, PIN)) ? ["assets"] : []), "import"] });
if (setup.problems.length > 0) {
  console.error(setupRefusal(setup.problems));
  process.exit(2);
}
const log = option("log") ?? png.replace(/\.png$/u, ".log");
// The app in front now: the shot hands the focus back to it if its window
// takes it (the game may bring it forward; this tool may not).
const watchFocus = process.platform === "darwin";
const first = watchFocus ? frontApp() : null;
// A bundle id the game would refuse is not passed: the shot goes on without
// the hand-back, and says so.
const handBack = focusHandBack(first, { keepGodotInFront: own.includes("--keep-godot-in-front") });
if (handBack.note) console.log(handBack.note);
let command;
try {
  command = launchCommand({ platform: process.platform, godot, game, args: handBack.arg ? [...gameArgs, handBack.arg] : gameArgs, direct: own.includes("--direct"), log });
} catch (error) {
  fail(error.message);
}
// A game started through `open` does not get this shell's environment: the
// world goes in the arguments.
if (command.through_open && !gameArgs.some((a) => a.startsWith("--world-file="))) fail("give the world as --world=real --world-file=<tileset.json>, after -- (a game started through open does not get this shell's environment)");
if (!existsSync(command.through_open ? godot.app : godot.binary)) fail(`no Godot at ${command.through_open ? godot.app : godot.binary}`);

const listing = () => {
  try {
    return execFileSync("ps", ["-axo", "pid=,args="], { encoding: "utf8", maxBuffer: 64 * 2 ** 20 });
  } catch {
    return "";
  }
};

// An old picture or sidecar must never be read as this shot's.
for (const file of [png, png.replace(/\.png$/u, ".json")]) rmSync(file, { force: true });
if (command.through_open) rmSync(log, { force: true });
const before = new Set(listing().split("\n").map((l) => Number(l.trim().split(/\s+/u)[0])).filter(Number.isFinite));
const child = spawn(command.command, command.argv, { stdio: "inherit" });
let godotPid = null;
let inFront = 0; // seconds the Godot started here was seen in front
let lastTick = performance.now();
let ending = null;

const findGodot = () => {
  if (godotPid == null) godotPid = ownGodot(listing(), { binary: godot.binary, png, before });
  return godotPid;
};
// Ends what this tool started, by pid: the Godot it identified as its own
// and the process it spawned (open, or Godot itself): SIGTERM, then SIGKILL
// after 5 s for whichever is still there.
const endOwn = () => {
  const pids = [findGodot(), child.pid].filter((pid) => pid != null);
  for (const pid of pids) {
    try {
      process.kill(pid, "SIGTERM");
    } catch {}
  }
  setTimeout(() => {
    for (const pid of pids) {
      try {
        process.kill(pid, 0);
        process.kill(pid, "SIGKILL");
      } catch {}
    }
    process.exit(ending.code);
  }, 5000);
};
const stop = (why, code) => {
  if (ending) return;
  ending = { why, code };
  console.error(`SHOT FAILED: ${why}; ending the Godot this tool started${findGodot() ? ` (pid ${godotPid})` : ""}`);
  endOwn();
};
process.on("SIGINT", () => stop("stopped (Ctrl-C)", 130));
process.on("SIGTERM", () => stop("stopped", 130));
const timer = setTimeout(() => stop(`no result after ${timeoutS} s (--timeout)`, 3), timeoutS * 1000);

// The front app every 50 ms: while the Godot started here is in front, its
// time is counted and said at the end.
const watch = watchFocus ? setInterval(() => {
  const now = performance.now();
  const dt = (now - lastTick) / 1000;
  lastTick = now;
  const app = frontApp();
  if (app && findGodot() != null && app.pid === godotPid) inFront += dt;
}, 50) : null;

child.on("error", (error) => stop(`${command.command} did not start: ${error.message}`, 3));
child.on("exit", (status) => {
  clearTimeout(timer);
  if (watch) clearInterval(watch);
  if (watchFocus) {
    const handed = command.through_open && existsSync(log) ? readFileSync(log, "utf8").split("\n").filter((l) => l.startsWith("FOCUS handed back")).length : 0;
    console.log(inFront > 0 ? `focus: Godot was in front for about ${inFront.toFixed(2)} s (polled every 50 ms)${handed ? `; it handed the focus back to ${first.name} ${handed} time${handed > 1 ? "s" : ""}` : ""}` : `focus: Godot was never seen in front (${first?.name ?? "no app"} was in front at the start)`);
  }
  if (ending) return;
  const result = shotResult(png);
  if (result.ok) {
    console.log(`SHOT ${png}`);
  } else {
    console.error(`SHOT FAILED: ${result.why}`);
    // The game's own reason, from its output (with --direct already on the console).
    if (command.through_open && existsSync(log)) for (const line of readFileSync(log, "utf8").split("\n").filter((l) => l.startsWith("VIEW FAILED"))) console.error(line);
    if (command.through_open) console.error(`the game's output: ${log}`);
  }
  // A request the game refused (exit 2) is only known by a direct run.
  process.exit(!command.through_open && status === 2 ? 2 : result.code);
});
