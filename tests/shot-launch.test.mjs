// The shot launcher (tools/shot.mjs, tools/lib/shot-launch.mjs;
// docs/SHOOTOUTS.md, 6.5), without a display: on macOS a shot goes through
// `open` in the background (never the binary, which takes the focus),
// elsewhere and with --direct the binary itself; the game's file arguments
// made absolute and --quit added; the outcome read from the picture and its
// sidecar, never from an exit code, and an old picture never taken for a
// new one. A stand-in for Godot (a script writing what the game writes)
// runs the tool end to end. Launching through `open` itself needs a
// desktop session and is not run here.

import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

import { appInfo, focusHandBack, godotPaths, launchCommand, ownGodot, shotOf, shotResult, viewTimeout } from "../tools/lib/shot-launch.mjs";
import { temporaryDir } from "./helpers.mjs";
import { setUpGame } from "./fixtures/set-up-worktree.mjs";

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
const ARGS = ["--world-file=some/tileset.json", "--view=lat=1,lon=2,ground=3,heading=4,pitch=-5,hfov=60", "--size=640x400", "--shot=out/a.png", "--marks=m.json"];

test("on macOS through open, in the background, hidden, a new instance, waited for, the output to the log; the binary only with --direct or elsewhere", () => {
  const app = "/Apps/Godot.app";
  const godot = { app, binary: `${app}/Contents/MacOS/Godot` };
  const mac = launchCommand({ platform: "darwin", godot, game: "/repo/game", args: ARGS, log: "/logs/a.log" });
  assert.equal(mac.command, "open");
  assert.equal(mac.through_open, true);
  assert.deepEqual(mac.argv, [
    "-g", "-j", "-n", "-W", "--stdout", "/logs/a.log", "--stderr", "/logs/a.log", "-a", app, "--args", "--path", "/repo/game", "--",
    `--world-file=${resolve("some/tileset.json")}`, ARGS[1], ARGS[2], `--shot=${resolve("out/a.png")}`, `--marks=${resolve("m.json")}`, "--quit",
  ]);
  const direct = launchCommand({ platform: "darwin", godot, game: "/repo/game", args: [...ARGS, "--quit"], direct: true, log: "x.log" });
  assert.deepEqual([direct.command, direct.through_open, direct.argv.slice(0, 3), direct.argv.filter((a) => a === "--quit").length], [godot.binary, false, ["--path", "/repo/game", "--"], 1]);
  const linux = launchCommand({ platform: "linux", godot: { app: null, binary: "/opt/godot" }, game: "/repo/game", args: ARGS, log: "x.log" });
  assert.deepEqual([linux.command, linux.through_open], ["/opt/godot", false]);
  assert.throws(() => launchCommand({ platform: "darwin", godot: { app: null, binary: "/opt/godot" }, game: "g", args: ARGS, log: "x.log" }), /not inside a Godot \.app: on macOS give the \.app .* or --direct/u);
});

test("the Godot a shot started, found by its pid: this Godot with this shot's own --shot=, not running before; never by name alone; the front app read; the game's time limit", () => {
  const binary = "/Apps/Godot.app/Contents/MacOS/Godot";
  const listing = [
    `  101 ${binary} --path /g -- --world-file=/p/tileset.json --shot=/s/other.png --quit`,
    `  102 ${binary} --path /g -- --world-file=/p/tileset.json --shot=/s/a.png.old --quit`,
    "  103 /usr/bin/vim /s/a.png",
    `  104 ${binary} --path /g -- --world-file=/p/tileset.json --shot=/s/a.png --quit`,
    `  105 ${binary} --path /g -- --world-file=/p/tileset.json --shot=/s/a.png --quit`,
  ].join("\n");
  assert.equal(ownGodot(listing, { binary, png: "/s/a.png" }), 104);
  assert.equal(ownGodot(listing, { binary, png: "/s/a.png", before: new Set([104]) }), 105, "one running before the launch is not this tool's");
  assert.equal(ownGodot(listing, { binary, png: "/s/b.png" }), null);
  assert.deepEqual(appInfo('"pid"=26858\n"CFBundleIdentifier"="org.example.app"\n"LSBundlePath"="/Applications/Example.app"\n"LSDisplayName"="Example"'), { pid: 26858, bundle_id: "org.example.app", path: "/Applications/Example.app", name: "Example" });
  assert.deepEqual([viewTimeout([]), viewTimeout(["--view-timeout=40"]), viewTimeout(["--view-timeout=x"])], [300, 40, 300]);
  // --slice= and --cell= (the place modes', gone with the one loader, PHP-218) are no options of the tool: passed
  // on to the game as given (not made a path), whose strict check refuses them as any unknown option
  // (game/scripts/run_options.gd check(); run_options_test gone). One refusal, the game's.
  for (const gone of ["slice", "cell"]) {
    for (const platform of ["linux", "darwin"]) {
      const godot = { app: "/Apps/Godot.app", binary: "/Apps/Godot.app/Contents/MacOS/Godot" };
      const { argv } = launchCommand({ platform, godot, game: "/g", args: [`--${gone}=some/place`, "--shot=a.png"], direct: true, log: "x.log" });
      assert.ok(argv.includes(`--${gone}=some/place`), `--${gone}= on ${platform}: ${argv.join(" ")}`);
    }
  }
});

test("the focus hand-back: a bundle id the game takes is passed; an unusual or empty one is not, the shot built and launched without it, with one line saying why; none with --keep-godot-in-front, for Godot itself or no front app", () => {
  const app = (bundle_id) => ({ pid: 1, bundle_id, path: "/Applications/Example.app", name: "Example" });
  assert.deepEqual(focusHandBack(app("org.example.app")), { arg: "--give-focus-to=org.example.app", note: null });
  for (const odd of ["org.example.my_app", "x; rm -rf", ".starts.with.dot", "", null]) {
    const hand = focusHandBack(app(odd));
    assert.equal(hand.arg, null, `${odd} not passed`);
    assert.match(hand.note, /not handed back \(--give-focus-to skipped\)/u);
    assert.match(hand.note, odd ? /is not letters, digits, dots and dashes/u : /is empty/u);
    // The shot goes on: the command is built as without a hand-back.
    const args = hand.arg ? [...ARGS, hand.arg] : ARGS;
    const godot = { app: "/Apps/Godot.app", binary: "/Apps/Godot.app/Contents/MacOS/Godot" };
    const mac = launchCommand({ platform: "darwin", godot, game: "/repo/game", args, log: "/logs/a.log" });
    assert.ok(!mac.argv.some((a) => a.startsWith("--give-focus-to")));
    assert.deepEqual(mac.argv, launchCommand({ platform: "darwin", godot, game: "/repo/game", args: ARGS, log: "/logs/a.log" }).argv);
  }
  assert.deepEqual(focusHandBack(app("org.example.my_app"), { keepGodotInFront: true }), { arg: null, note: null });
  assert.deepEqual(focusHandBack(app("org.godotengine.godot")), { arg: null, note: null });
  assert.deepEqual(focusHandBack(null), { arg: null, note: null });
});

test("Godot's paths: an .app and the binary in it, the binary inside one and its .app, a plain binary with no app", () => {
  const dir = temporaryDir();
  const app = join(dir, "Godot.app");
  mkdirSync(join(app, "Contents", "MacOS"), { recursive: true });
  writeFileSync(join(app, "Contents", "MacOS", "Godot"), "");
  assert.deepEqual(godotPaths(app), { app, binary: join(app, "Contents", "MacOS", "Godot") });
  assert.deepEqual(godotPaths(join(app, "Contents", "MacOS", "Godot")), { app, binary: join(app, "Contents", "MacOS", "Godot") });
  assert.deepEqual(godotPaths("/opt/godot"), { app: null, binary: "/opt/godot" });
  assert.equal(shotOf(ARGS), resolve("out/a.png"));
  assert.equal(shotOf(["--view=x"]), null);
});

test("the outcome from the picture and its sidecar: saved; a failure said in the sidecar; outside the place's data; no picture, not a PNG, no sidecar", () => {
  const dir = temporaryDir();
  const png = join(dir, "a.png");
  const side = join(dir, "a.json");
  assert.deepEqual(shotResult(png), { ok: false, code: 3, why: `no picture at ${png}` });
  writeFileSync(png, "not a picture");
  assert.match(shotResult(png).why, /is not a PNG/u);
  writeFileSync(png, PNG);
  assert.match(shotResult(png).why, /no sidecar/u);
  writeFileSync(side, JSON.stringify({ camera: {} }));
  assert.deepEqual(shotResult(png), { ok: true, code: 0, why: "" });
  writeFileSync(side, JSON.stringify({ failure: "" }));
  assert.equal(shotResult(png).ok, true, "an empty failure is none");
  writeFileSync(side, JSON.stringify({ failure: "timed out after 300 s while waiting" }));
  assert.deepEqual(shotResult(png), { ok: false, code: 3, why: "timed out after 300 s while waiting" });
  writeFileSync(side, JSON.stringify({ failure: "the camera's point is outside every cell of the place's data: the picture shows little or none of it" }));
  assert.equal(shotResult(png).code, 4);
});

// A stand-in for Godot run directly: writes the picture and the sidecar the
// shot names (FAKE=fail: a sidecar with a failure; FAKE=none: nothing),
// prints its arguments, and exits 0 whatever happened.
function fakeGodot(dir) {
  const script = join(dir, "fake-godot.mjs");
  writeFileSync(script, [
    'import { writeFileSync } from "node:fs";',
    "const shot = process.argv.find((a) => a.startsWith(\"--shot=\")).slice(7);",
    "console.log(`ARGS ${JSON.stringify(process.argv.slice(2))}`);",
    `writeFileSync(${JSON.stringify(join(dir, "fake.pid"))}, String(process.pid));`,
    'if (process.env.FAKE === "hang") setInterval(() => {}, 1000);',
    'if (process.env.FAKE !== "none" && process.env.FAKE !== "hang") {',
    `  writeFileSync(shot, Buffer.from(${JSON.stringify([...PNG])}));`,
    '  writeFileSync(shot.replace(/\\.png$/, ".json"), JSON.stringify(process.env.FAKE === "fail" ? { failure: "timed out" } : {}));',
    "}",
  ].join("\n"));
  const binary = join(dir, "godot");
  writeFileSync(binary, `#!/bin/sh\nexec "${process.execPath}" "${script}" "$@"\n`);
  chmodSync(binary, 0o755);
  return binary;
}

test("the tool end to end with a stand-in for Godot: saved; a failure; nothing written though the run exits 0, an old picture removed first; a Godot that never ends, ended by its pid at the time limit or on Ctrl-C; a wrong command", async () => {
  const dir = temporaryDir();
  const binary = fakeGodot(dir);
  const tool = fileURLToPath(new URL("../tools/shot.mjs", import.meta.url));
  const png = join(dir, "shot.png");
  const { WH_GODOT: _, ...clean } = process.env;
  const run = (env, ...args) => spawnSync(process.execPath, [tool, ...args], { encoding: "utf8", env: { ...clean, ...env } });
  // A made-up set-up game (PHP-288: the tool refuses a game whose decoder is not built or that is not imported).
  const made = setUpGame(join(dir, "wt"));
  const game = [`--game=${join(made, "game")}`, "--", "--world=real", `--world-file=${join(dir, "tileset.json")}`, "--view=lat=1,lon=2,ground=3,heading=4,pitch=-5,hfov=60", `--shot=${png}`];
  const saved = run({}, `--godot=${binary}`, "--direct", ...game);
  assert.equal(saved.status, 0, saved.stderr);
  assert.match(saved.stdout, new RegExp(`SHOT ${png.replaceAll(/[.]/gu, "\\.")}`, "u"));
  const passed = JSON.parse(/ARGS (.*)/u.exec(saved.stdout)[1]);
  assert.deepEqual(passed.slice(0, 2), ["--path", join(made, "game")]);
  assert.equal(passed.at(-1), "--quit");
  // WH_GODOT stands in for --godot.
  assert.equal(run({ WH_GODOT: binary }, "--direct", ...game).status, 0);
  const failed = run({ FAKE: "fail" }, `--godot=${binary}`, "--direct", ...game);
  assert.deepEqual([failed.status, /SHOT FAILED: timed out/u.test(failed.stderr)], [3, true]);
  // The picture and sidecar of the last run are still there; this run
  // writes nothing and exits 0: not a success.
  assert.ok(existsSync(png));
  const none = run({ FAKE: "none" }, `--godot=${binary}`, "--direct", ...game);
  assert.deepEqual([none.status, /SHOT FAILED: no picture/u.test(none.stderr), existsSync(png)], [3, true, false]);
  // A Godot that never ends: past --timeout the tool ends it (by its pid)
  // and fails; Ctrl-C the same, with 130.
  const alive = (pid) => {
    try {
      process.kill(pid, 0);
      return true;
    } catch {
      return false;
    }
  };
  // (Waited for at most 30 s: a stand-in left running would hold the
  // tool's output open; the test then ends it by its pid and fails.)
  const hung = spawnSync(process.execPath, [tool, `--godot=${binary}`, "--direct", "--timeout=1", ...game], { encoding: "utf8", env: { ...clean, FAKE: "hang" }, timeout: 30_000 });
  const hungPid = Number(readFileSync(join(dir, "fake.pid"), "utf8"));
  const hungLeft = alive(hungPid);
  if (hungLeft) process.kill(hungPid, "SIGKILL");
  assert.deepEqual([hung.status, /SHOT FAILED: no result after 1 s/u.test(hung.stderr), hungLeft], [3, true, false], hung.stderr);
  const interrupted = await new Promise((done) => {
    const tool2 = spawn(process.execPath, [tool, `--godot=${binary}`, "--direct", ...game], { env: { ...clean, FAKE: "hang" } });
    let err = "";
    tool2.stderr.on("data", (d) => (err += d));
    tool2.stdout.on("data", (d) => {
      if (`${d}`.includes("ARGS")) tool2.kill("SIGINT");
    });
    // Should the tool not end on Ctrl-C, the test ends it and the stand-in
    // itself (by the pid it wrote), and fails, leaving nothing running.
    const guard = setTimeout(() => {
      tool2.kill("SIGKILL");
      try {
        process.kill(Number(readFileSync(join(dir, "fake.pid"), "utf8")), "SIGKILL");
      } catch {}
    }, 20_000);
    tool2.on("exit", (code) => {
      clearTimeout(guard);
      done({ code, err });
    });
  });
  const fakePid = Number(readFileSync(join(dir, "fake.pid"), "utf8"));
  const leftRunning = alive(fakePid);
  // Never leave the stand-in running, whatever the tool did.
  if (leftRunning) process.kill(fakePid, "SIGKILL");
  assert.deepEqual([interrupted.code, /stopped \(Ctrl-C\)/u.test(interrupted.err), leftRunning], [130, true, false], interrupted.err);
  // Wrong commands: no Godot, no --shot, the game's arguments not after --.
  const nowhere = run({}, ...game);
  assert.deepEqual([nowhere.status, /which Godot/u.test(nowhere.stderr)], [2, true]);
  assert.equal(run({}, `--godot=${binary}`, "--direct", "--", `--world-file=${dir}/tileset.json`).status, 2);
  assert.equal(run({}, `--godot=${binary}`, `--shot=${png}`).status, 2);
});

test("the tool on a game not set up (PHP-288): refused before Godot starts, naming each missing piece and its fix (exit 2)", () => {
  const dir = temporaryDir();
  const binary = fakeGodot(dir);
  const tool = fileURLToPath(new URL("../tools/shot.mjs", import.meta.url));
  const made = setUpGame(join(dir, "wt"), { decoder: false, imported: false });
  const r = spawnSync(process.execPath, [tool, `--godot=${binary}`, "--direct", `--game=${join(made, "game")}`, "--", "--world=real", `--world-file=${join(dir, "tileset.json")}`, "--view=lat=1,lon=2,ground=3,heading=4,pitch=-5,hfov=60", `--shot=${join(dir, "shot.png")}`], { encoding: "utf8" });
  assert.equal(r.status, 2, r.stdout + r.stderr);
  assert.match(r.stderr, /^REFUSED: this worktree is not set up \(docs\/PRACTICES\.md, Setup\); 2 pieces missing/);
  assert.match(r.stderr, /meshopt decoder: 2 of the 2 libraries/);
  assert.match(r.stderr, /Godot import: no game\/\.godot\/global_script_class_cache\.cfg/);
  assert.doesNotMatch(r.stdout, /ARGS/, "Godot started");
});
