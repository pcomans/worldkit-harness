// How a matched-view shot is launched (tools/shot.mjs; docs/SHOOTOUTS.md,
// 6.5) and how its outcome is read.
//
// On macOS Godot started directly takes the keyboard focus from the
// window the user is typing in, every time. So by default a shot is
// started through `open`, in the background and hidden, as a new instance,
// waiting for it to quit:
//   open -g -j -n -W --stdout <log> --stderr <log> -a <Godot.app> --args --path <game> -- <the game's arguments>
// The pictures are the same, pixel for pixel, and the front app does not
// change. `open`'s exit code is its own, not the game's, so the outcome is
// read from the picture and its sidecar (shotResult), never from an exit
// code. On other platforms, and with --direct (for debugging, its output
// on the console), the Godot binary is run directly.

import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
// The game's arguments that name files: made absolute, since a game started
// through `open` does not run in this directory.
const PATH_ARGS = ["--world-file=", "--shot=", "--marks="];

/**
 * The Godot app bundle and the binary in it, from a path given: an .app, the
 * binary inside one, or a plain binary (no app: it can only be run
 * directly). { app (or null), binary }.
 */
export function godotPaths(given) {
  const path = resolve(given);
  if (path.endsWith(".app")) {
    const dir = join(path, "Contents", "MacOS");
    const inside = existsSync(dir) ? readdirSync(dir).filter((name) => !name.startsWith(".")) : [];
    return { app: path, binary: join(dir, inside.length === 1 ? inside[0] : "Godot") };
  }
  return { app: /^(.*\.app)\/Contents\/MacOS\/[^/]+$/u.exec(path)?.[1] ?? null, binary: path };
}

/** The picture a shot's arguments ask for (`--shot=`, absolute), or null. */
export function shotOf(args) {
  const arg = args.find((a) => a.startsWith("--shot="));
  return arg ? resolve(arg.slice("--shot=".length)) : null;
}

/**
 * The command that takes a shot: { command, argv, through_open }.
 * platform: process.platform; godot: godotPaths' result; game: the game's
 * directory; args: the game's arguments (its file arguments made absolute,
 * `--quit` added when missing; any other argument passed on as given: the
 * game's strict check refuses one it does not know); direct: run the binary
 * even on macOS; log:
 * where `open` writes the game's output.
 */
export function launchCommand({ platform, godot, game, args, direct = false, log }) {
  const gameArgs = args.map((a) => {
    const prefix = PATH_ARGS.find((p) => a.startsWith(p));
    return prefix ? `${prefix}${resolve(a.slice(prefix.length))}` : a;
  });
  if (!gameArgs.includes("--quit")) gameArgs.push("--quit");
  if (platform === "darwin" && !direct) {
    if (!godot.app) throw new Error(`${godot.binary} is not inside a Godot .app: on macOS give the .app (open starts an app), or --direct to run the binary itself (it takes the keyboard focus)`);
    return { command: "open", argv: ["-g", "-j", "-n", "-W", "--stdout", resolve(log), "--stderr", resolve(log), "-a", godot.app, "--args", "--path", resolve(game), "--", ...gameArgs], through_open: true };
  }
  return { command: godot.binary, argv: ["--path", resolve(game), "--", ...gameArgs], through_open: false };
}

/**
 * A shot's outcome, from its picture and sidecar (`<png without .png>.json`):
 * { ok, code, why }. ok: the picture is a PNG and the sidecar says no
 * failure; code: the game's own exit code for it (0 saved; 4 saved but the
 * camera's point is outside the place's data; 3 failed: no picture, no
 * sidecar, or a failure in it); why: what failed, or "".
 */
export function shotResult(png) {
  const sidecar = png.replace(/\.png$/u, ".json");
  if (!existsSync(png)) return { ok: false, code: 3, why: `no picture at ${png}` };
  const head = readFileSync(png).subarray(0, 8);
  if (!head.equals(PNG_SIGNATURE)) return { ok: false, code: 3, why: `${png} is not a PNG` };
  if (!existsSync(sidecar)) return { ok: false, code: 3, why: `no sidecar at ${sidecar}` };
  let side;
  try {
    side = JSON.parse(readFileSync(sidecar, "utf8"));
  } catch (error) {
    return { ok: false, code: 3, why: `${sidecar} is not JSON: ${error.message}` };
  }
  const failure = side?.failure ?? "";
  if (failure === "") return { ok: true, code: 0, why: "" };
  return { ok: false, code: /outside every cell/u.test(failure) ? 4 : 3, why: failure };
}

/** The game's own time limit over a shot (`--view-timeout=`, default 300 s). */
export function viewTimeout(args) {
  const arg = args.find((a) => a.startsWith("--view-timeout="));
  const value = arg ? Number(arg.slice("--view-timeout=".length)) : 300;
  return Number.isFinite(value) && value > 0 ? value : 300;
}

/**
 * The Godot this tool started, from a process listing (`ps -axo
 * pid=,args=`, one process a line): the one running `binary` with this
 * shot's own `--shot=<png>` (absolute, so no other shot's), and not running
 * before (`before`: the pids listed before the launch). Its pid, or null.
 * Never a process found by its name alone.
 */
export function ownGodot(listing, { binary, png, before = new Set() }) {
  for (const line of listing.split("\n")) {
    const match = /^\s*(\d+)\s+(.*)$/u.exec(line);
    if (!match) continue;
    const [pid, args] = [Number(match[1]), match[2]];
    if (before.has(pid) || !args.startsWith(binary)) continue;
    if (` ${args} `.includes(` --shot=${png} `)) return pid;
  }
  return null;
}

/** An app from `lsappinfo info -only pid -only bundleid -only bundlepath -only name <asn>`: { pid, bundle_id, path, name }. */
export function appInfo(text) {
  const field = (key) => new RegExp(`"${key}"=("([^"]*)"|(\\d+))`, "u").exec(text);
  const pid = field("pid");
  return { pid: pid ? Number(pid[2] ?? pid[3]) : null, bundle_id: field("CFBundleIdentifier")?.[2] ?? null, path: field("LSBundlePath")?.[2] ?? null, name: field("LSDisplayName")?.[2] ?? null };
}

/** The app in front now (macOS, `lsappinfo`), as appInfo reads it; null
 * when it cannot be read. */
export function frontApp() {
  try {
    const asn = execFileSync("lsappinfo", ["front"], { encoding: "utf8" }).trim();
    return appInfo(execFileSync("lsappinfo", ["info", "-only", "pid", "-only", "bundleid", "-only", "bundlepath", "-only", "name", asn], { encoding: "utf8" }));
  } catch {
    return null;
  }
}

/** A bundle id the game takes for `--give-focus-to=` (game/scripts/view_shot.gd checks the same pattern). */
export const BUNDLE_ID = /^[A-Za-z0-9][A-Za-z0-9.-]*$/u;

/**
 * Whether a shot hands the focus back to the app in front at its start
 * (`app`, from appInfo, or null), and how: { arg } the game argument
 * `--give-focus-to=<bundle id>` to add, or null; { note } one line to print
 * when the hand-back is skipped for a reason worth saying, or null. An id
 * the game would refuse (empty, or not BUNDLE_ID) is not passed: the shot
 * goes on without the hand-back, never fails over it.
 */
export function focusHandBack(app, { keepGodotInFront = false } = {}) {
  if (keepGodotInFront || !app) return { arg: null, note: null };
  const id = app.bundle_id ?? "";
  if (id === "org.godotengine.godot") return { arg: null, note: null };
  if (!BUNDLE_ID.test(id)) {
    const who = app.name ?? "the app in front";
    return { arg: null, note: `focus: not handed back (--give-focus-to skipped): ${who}'s bundle id ${id === "" ? "is empty" : `"${id}" is not letters, digits, dots and dashes`}` };
  }
  return { arg: `--give-focus-to=${id}`, note: null };
}
