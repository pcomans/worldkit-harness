// [Tests and the machine] The full suite: npm test and every Godot test, one at a time.
//
// Every test of the game, one at a time, each with a deadline: the root
// `npm test`, every Godot test (judged by lib/godot-run.mjs, the verdict
// tools/godot-test.mjs gives). One line per entry:
//
//   PASSED   <id>
//   FAILED   <id>: <why>                     (the log has the rest)
//   NOT RUN  <id>: <why>                     (an input it needs missing, no window for a window test, a deadline, an interruption, its first step failed)
//   RED      <id>: <reason>                  (a declared known failure, failing exactly as declared)
//
//   node tools/godot-tests.mjs --earth-real=<the world tree's tileset.json> --out=<dir> [--godot=<binary>]
//     [--only=<id or test>,...] [--fail-fast] [--skip-timed]
//
// --fail-fast: the first entry FAILED or NOT RUN (a declared red failing as
// declared goes on) ends the run: its log's last lines are printed, every
// entry after it is NOT RUN (interrupted) and the last line is NOT GREEN.
// --earth-real: a built world tree (pipeline/build-slice.mjs <place>
// <dir>: <dir>/tiles/tileset.json; its stats.json, drive/ and world.json two
// directories up, <dir>), the one world every Earth test loads (PHP-218: the
// one loader; the WHFM place, the converted tilesets, the second place and
// the repeat world are gone with their inputs, --tilesets, --place,
// --other-tilesets, --other-place, --context-place, --pieces-place,
// --sea-place, --pier-place, --parts-place, --building-place,
// --objects-place and --earth-repeat); --out: logs (<out>/<id>.log,
// <out>/summary.txt) and the worlds the tests build first; --godot or
// WH_GODOT: the Godot 4.7.2 binary. An entry whose input is not given, or
// names no file there, is NOT RUN, naming it.
//
// The window tests (surface_decode_test and shadow_test on both renderers, capture_test, view_capture_test, where_indicator_test on a desktop and a touch screen, tree_far_levels_test, shots) use
// a real window (its pixels, or its input): they run without --headless, one at a time like every
// entry, and are NOT RUN, naming why, where no window can open (windowHere).
// On macOS each is passed the app in front at its start
// (--give-focus-to=<bundle id>), and hands the keyboard focus back to it
// (game/tests/support/window_run.gd).
//
// The last line says how the run went; the exit codes are in game/README.md,
// Tests (0 only for a whole run, every entry run and passed; 4 for a whole
// run with every entry run, none FAILED or NOT RUN, and declared reds among
// them; 3 for a run limited by --only, the entries named, that all passed).
// With --skip-timed the timed entries (tools/lib/timed-tests.mjs,
// TIMED_GODOT: their verdict depends on how fast the machine runs) are LEFT
// OUT, each named, and the last line starts "UNTIMED RUN" (same exit codes).
// A file under game/tests/ that Git sees (tracked, or untracked and not
// ignored) and that the list does not name fails the command before it runs
// anything (and fails `npm test`, tests/godot-tests.test.mjs). Run it under
// `caffeinate -s -i` (macOS), on mains with the lid open.

import { execFileSync } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync, writeSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { runEnd, runGodotTest } from "./lib/godot-run.mjs";
import { startInGroup } from "./lib/run-in-group.mjs";
import { focusHandBack, frontApp } from "./lib/shot-launch.mjs";
import { checkSetup, setupRefusal } from "./lib/worktree-setup.mjs";
import { SKIP_TIMED, TIMED_GODOT } from "./lib/timed-tests.mjs";
import { refuseUnlessLocked } from "./machine-lock.mjs";
import { stagedBuildProblem } from "../pipeline/lib/staged-build.mjs";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const H = ["--headless", "--path", "game"];
const script = (test) => ["--script", `res://tests/${test}.gd`];

/** A Godot test entry: `args(c)` its Godot arguments after `--headless
 * --path game` (c: the command's inputs), `deadline` its deadline, above
 * the test's own time limit. */
const godot = (test, variant, deadline, args, more = {}) => ({ id: variant ? `${test}:${variant}` : test, test, kind: "godot", deadline, args, files: [`${test}.gd`], ...more });
/** A Godot test that reads a real window's pixels: its arguments follow
 * `--path game`, never `--headless` (godotArgs). */
const windowed = (test, variant, deadline, args) => godot(test, variant, deadline, args, { window: true });

/** Entry `e`'s whole Godot arguments with the command's inputs `c`. */
export const godotArgs = (e, c) => [...(e.window ? ["--path", "game"] : H), ...e.args(c)];

/** Why no window can open here, or "" when one can: WH_NO_WINDOW set (to
 * see a machine without one; the window tests are then NOT RUN, never
 * passed); on macOS a session without the desktop (`launchctl
 * managername` is not Aqua: over ssh, a launchd job); on Linux neither
 * DISPLAY nor WAYLAND_DISPLAY set. */
export function windowHere(env = process.env, platform = process.platform, managerName = () => execFileSync("launchctl", ["managername"], { encoding: "utf8" }).trim()) {
  if (env.WH_NO_WINDOW) return `WH_NO_WINDOW is set (${env.WH_NO_WINDOW})`;
  if (platform === "darwin") {
    let name;
    try {
      name = managerName();
    } catch (e) {
      return `launchctl managername failed: ${e.message.split("\n")[0]}`;
    }
    return name === "Aqua" ? "" : `no desktop session here (launchctl managername: ${name})`;
  }
  if (platform === "linux") return env.DISPLAY || env.WAYLAND_DISPLAY ? "" : "neither DISPLAY nor WAYLAND_DISPLAY is set";
  return "";
}

/** A failure's text as a declared red names it: global cell addresses (they would
 * name the place) replaced by "<cell>"; in a script error, a script's line
 * number dropped and an out-of-bounds index replaced by "<n>" (they change
 * with any edit of the script or the test's numbers, not with the fault). */
export const maskRed = (text) => text
  .replace(/\b16\/\d+\/\d+\b/g, "<cell>")
  .replace(/(Out of bounds (?:get|set) index )'-?\d+'/g, "$1<n>")
  .replace(/(res:\/\/[^\s:]+\.gd):\d+/g, "$1");

/** A declared red from [ticket, failure] pairs, each failure line on its
 * own ticket (a GitHub issue GH-<n>, or an old Board id or PHP-<n>): { reason (the tickets), failures (whole
 * texts, maskRed), tickets (one per failure) }. Refuses a pair without a
 * ticket or a failure. */
export function redOf(pairs) {
  if (!Array.isArray(pairs) || pairs.length === 0) throw new Error("a declared red with no failures");
  for (const p of pairs) if (!Array.isArray(p) || p.length !== 2 || typeof p[0] !== "string" || !p[0] || typeof p[1] !== "string" || !p[1]) throw new Error(`a declared red's line is not [ticket, failure]: ${JSON.stringify(p)}`);
  const tickets = pairs.map(([t]) => t);
  const counts = [...new Set(tickets)].map((t) => `${t} (${tickets.filter((x) => x === t).length} ${tickets.filter((x) => x === t).length === 1 ? "line" : "lines"})`);
  return { reason: `known reds, each on its own ticket: ${counts.join(", ")}`, failures: pairs.map(([, f]) => f), tickets };
}

/** The list. Every file under game/tests/ is named here: in an entry's
 * `files` or in NOT_TESTS. A declared red names the exact
 * failures it may have (whole texts, maskRed), those of the world the
 * full runs use (--earth-real); another world's reds are its own. */
// A made-up world of two places about 7.6 km apart (28 cells), for the tests that need two starts; no real coordinates.
const NEAR_WORLD = { deadline: 300, cmd: (c) => ["node", "tests/made-up-world-tree.mjs", `${c.out}/near-world`, "--west-lat=31.2345", "--west-lon=23.5367"] };

export const ENTRIES = [
  { id: "npm-test", kind: "node", deadline: 1800, cmd: () => ["npm", "test"], files: [] },
  // A built place in the world tree (PHP-218, the one loader; was slice_test on the WHFM place and its tilesets): the
  // counts against the build's stats.json (skirts left out), barrier hulls at drawn corners, walkers and both cars across
  // the start cell's middle lines, drops, the capsule. The edge walls check is not applicable: a built world tree's sixteenths
  // are made only under a built quarter, and a cell's outer side there has no wall (measured on downtown, PHP-218).
  godot("earth_place_test", "", 660, (c) => ["--fixed-fps", "60", ...script("earth_place_test"), "--", "--world=real", `--world-file=${c.earthReal}`, `--stats=${dirname(dirname(c.earthReal))}/stats.json`, "--not-applicable=f.edges"]),
  // The translated Cesium tests (PHP-241; tests/declared.mjs, docs/CESIUM_TESTS.md): subtree availability on the game's reader,
  // and the Earth frame, world tree and loader at 180°, the prime meridian, the equator and the 84° band edges (made-up worlds
  // the writer writes first, tests/cesium/make-worlds.mjs).
  godot("cesium_subtree_test", "", 300, () => script("cesium_subtree_test"), {
    red: redOf([
      ["PHP-248", "subtree.tile-outside-refused: 0 refusals for 2 questions outside the subtree (answers [false, false]; errors [])"],
      // Its out-of-bounds reads (maskRed: no line, no index).
      ...Array(2).fill(["PHP-248", `script error: Out of bounds get index <n> (on base: 'PackedByteArray') at res://scripts/tiles3d/tiles3d_subtree.gd in _bit`]),
    ]),
  }),
  godot("cesium_maths_test", "", 600, (c) => [...script("cesium_maths_test"), "--", `--scratch=${c.out}/cesium-maths-scratch`], {
    before: { deadline: 60, cmd: (c) => ["sh", "-c", 'rm -rf "$0" && mkdir -p "$0"', `${c.out}/cesium-maths-scratch`] },
  }),
  godot("cesium_implicit_test", "", 900, (c) => [...script("cesium_implicit_test"), "--", `--scratch=${c.out}/cesium-implicit-scratch`, `--worlds=${c.out}/cesium-implicit-worlds`], {
    before: { deadline: 300, cmd: (c) => ["sh", "-c", 'rm -rf "$0" "$1" && mkdir -p "$1" && node tests/cesium/make-worlds.mjs --out="$0"', `${c.out}/cesium-implicit-worlds`, `${c.out}/cesium-implicit-scratch`] },
    red: redOf([
      ["PHP-248", "implicit-subtree.outside-refused: 0 refusals for 9 questions outside the subtree (answers [false, false, false, false, false, false, false, false, false]; errors [])"],
      // Its out-of-bounds reads (the illegal id (12,16,14) among them: ours reads past the bitstream) (maskRed: no line, no index).
      ...Array(6).fill(["PHP-248", `script error: Out of bounds get index <n> (on base: 'PackedByteArray') at res://scripts/tiles3d/tiles3d_subtree.gd in _bit`]),
      ["PHP-248", "implicit.decode-within-bits: 0 refusals for 2 Morton indices out of range, -1 and 2^32 (answers [(65535, 65535), (0, 0)]; errors [])"],
      ["PHP-257", "implicit-loader.sphere-refused: a root with only a bounding sphere read, not refused"],
      ["PHP-269", "implicit-loader.children-without-content: refused: the real world <world>/tileset.json refused: <world>/e/s/14/0/10000.subtree: tile 16/65537/40000 is available without content (a sea tile): not drawn by this game yet"],
    ]),
  }),
  godot("cesium_tileset_test", "", 1500, (c) => [...script("cesium_tileset_test"), "--", `--scratch=${c.out}/cesium-tileset-scratch`, `--worlds=${c.out}/cesium-tileset-worlds`], {
    before: { deadline: 300, cmd: (c) => ["sh", "-c", 'rm -rf "$0" "$1" && mkdir -p "$1" && node tests/cesium/tileset-worlds.mjs --out="$0"', `${c.out}/cesium-tileset-worlds`, `${c.out}/cesium-tileset-scratch`] },
    red: redOf([
      ["PHP-262", "tileset.bounding-volume-refused: root 0 boundingVolume empty: accepted, not a refusal naming boundingVolume"],
      ["PHP-262", "tileset.bounding-volume-refused: root 0 boundingVolume none: accepted, not a refusal naming boundingVolume"],
      ["PHP-262", "tileset.bounding-volume-refused: root 1 boundingVolume empty: accepted, not a refusal naming boundingVolume"],
      ["PHP-262", "tileset.bounding-volume-refused: root 1 boundingVolume none: accepted, not a refusal naming boundingVolume"],
      ["PHP-262", "tileset.bounding-volume-refused: both roots without a boundingVolume: accepted, not a refusal naming boundingVolume"],
      ["PHP-262", "tileset.extension-required-refused: extensionsRequired [unsupported_extension]: accepted, not a refusal naming unsupported_extension"],
      ["PHP-262", "tileset.extension-required-refused: extensionsUsed [3DTILES_content_gltf] with its extensions object: accepted, not a refusal naming 3DTILES_content_gltf"],
      ["PHP-262", "tileset.bounding-volume-refused: root 0 boundingVolume a sphere, no region: accepted, not a refusal naming boundingVolume"],
      ["PHP-262", "tileset.bounding-volume-refused: root 0 boundingVolume a box, no region: accepted, not a refusal naming boundingVolume"],
      ["PHP-262", "tileset.bounding-volume-refused: root 0 boundingVolume an S2 cell, no region: accepted, not a refusal naming boundingVolume"],
      ["PHP-262", "tileset.bounding-volume-refused: root 0 boundingVolume a cylinder, no region: accepted, not a refusal naming boundingVolume"],
      ["PHP-269", "selection.empty-leaf-refines: the place stopped: the real world <world>/tileset.json refused: <world>/e/s/14/3616/10000.subtree: tile 18/320003/160003 is available without content (a sea tile): not drawn by this game yet"],
      ["PHP-275", "tileset.transform: the east root, the diagonal 2: accepted; the explicit root, 1 to 16: accepted; the explicit root, 15 numbers: accepted; the explicit root, 17 numbers: accepted; not refused naming transform"],
      ["PHP-275", "tileset.multiple-contents-refused: root 0 with a contents array: refused \"root west: no content or subtrees uri template\", not a refusal naming contents"],
      ["PHP-275", "tileset.multiple-contents-refused: root 0 with 3DTILES_multiple_contents: refused \"root west: no content or subtrees uri template\", not a refusal naming 3DTILES_multiple_contents"],
      ["PHP-275", "tileset.multiple-contents-refused: root 0 with 3DTILES_multiple_contents of one: refused \"root west: no content or subtrees uri template\", not a refusal naming 3DTILES_multiple_contents"],
      ["PHP-275", "tileset.multiple-contents-refused: root 1 with a contents array: refused \"root east: no content or subtrees uri template\", not a refusal naming contents"],
      ["PHP-275", "tileset.multiple-contents-refused: root 1 with 3DTILES_multiple_contents: refused \"root east: no content or subtrees uri template\", not a refusal naming 3DTILES_multiple_contents"],
      ["PHP-275", "tileset.multiple-contents-refused: root 1 with 3DTILES_multiple_contents of one: refused \"root east: no content or subtrees uri template\", not a refusal naming 3DTILES_multiple_contents"],
      ["PHP-275", "uri.template-unknown: w/t/{level}/{x}/{y}/{a}.glb: accepted; w/t/%7B{level}%7D/{x}/{y}.glb: accepted; w/t/{level}/{x}/{y}{a.glb: accepted; w/t/{level}/{x}/{y}/{}.glb: accepted; w/t/{level}/{x}/{y}a}.glb: accepted; not refused naming the uri template"],
    ]),
  }),
  godot("cesium_earth_test", "", 1500, (c) => [...script("cesium_earth_test"), "--", `--scratch=${c.out}/cesium-earth-scratch`, `--worlds=${c.out}/cesium-worlds`], {
    before: { deadline: 300, cmd: (c) => ["sh", "-c", 'rm -rf "$0" "$1" && mkdir -p "$1" && node tests/cesium/make-worlds.mjs --out="$0"', `${c.out}/cesium-worlds`, `${c.out}/cesium-earth-scratch`] },
  }),
  // The one world tree (docs/TILES3D_FORMAT.md, version 5; PHP-218): read without a loader on the fixture's made-up
  // files and the build's writer's made-up tiles (tests/world-tree-tiles.mjs, written first), and loaded by the Earth loader from both starts of a made-up world the build's writer writes first
  // (tests/made-up-world-tree.mjs; meshopt-compressed, which GDScript cannot write).
  godot("world_tree_test", "", 300, (c) => [...script("world_tree_test"), "--", `--scratch=${c.out}/world-tree-scratch`], {
    before: { deadline: 60, cmd: (c) => ["sh", "-c", 'rm -rf "$0" && mkdir -p "$0" && node tests/world-tree-tiles.mjs "$0/tiles"', `${c.out}/world-tree-scratch`] },
  }),
  ...[["", []], ["west", ["--start=made-up west"]]].map(([v, extra]) => godot("earth_tree_test", v, 600, (c) => [...script("earth_tree_test"), "--", `--world-file=${c.out}/made-up-world/tileset.json`, ...extra], {
    before: { deadline: 300, cmd: (c) => ["node", "tests/made-up-world-tree.mjs", `${c.out}/made-up-world`] },
  })),
  // The world tree read from a folder on disk (Tiles3DFiles, the desktop's one way to read it): every read on its own
  // thread, a JSON part over the cap, a blocked read of a tile, of tileset.json and of a subtree cut at its time
  // limit, threads joined after a loader is freed mid-read, the blocked-read cap, a read blocked at quit (ported from
  // the place-mode test, PHP-218).
  godot("tiles3d_folder_test", "", 660, (c) => [...script("tiles3d_folder_test"), "--", `--world-file=${c.out}/folder-world/tileset.json`], {
    before: { deadline: 300, cmd: (c) => ["node", "tests/made-up-world-tree.mjs", `${c.out}/folder-world`] },
  }),
  // The native meshopt decoder against the official one (npm meshoptimizer), byte for byte, on every compressed view of
  // every tile of a made-up world tree (ported from the place-mode test, PHP-218); the digests written first.
  godot("tiles3d_decoder_test", "", 300, (c) => [...script("tiles3d_decoder_test"), "--", `--world-file=${c.out}/decoder-world/tileset.json`, `--digests=${c.out}/decoder-digests.json`], {
    before: { deadline: 300, cmd: (c) => ["sh", "-c", 'node tests/made-up-world-tree.mjs "$0" && node tests/decode-digests.mjs "$0" --out="$1"', `${c.out}/decoder-world`, `${c.out}/decoder-digests.json`] },
  }),
  // Seeded fuzzing of the tile reader on one built tile of each level of a made-up world tree, with the loader's own
  // address and placement (ported from the place-mode fuzz, PHP-218).
  godot("tiles3d_fuzz", "", 1800, (c) => [...script("tiles3d_fuzz"), "--", `--world-file=${c.out}/fuzz-world/tileset.json`, "--n=40"], {
    before: { deadline: 300, cmd: (c) => ["node", "tests/made-up-world-tree.mjs", `${c.out}/fuzz-world`] },
  }),
  // A world that states no water level (format version 5: no water): loaded, no water (the fall guard measures from
  // the tiles, never the water).
  godot("earth_tree_test", "dry", 600, (c) => [...script("earth_tree_test"), "--", `--world-file=${c.out}/made-up-dry-world/tileset.json`], {
    before: { deadline: 300, cmd: (c) => ["node", "tests/made-up-world-tree.mjs", `${c.out}/made-up-dry-world`, "--no-water"] },
  }),
  // Near the built band's edges (PHP-245): made-up places at 80° N and 70° S load and settle with the largest draw
  // distance (40 km).
  godot("earth_band_test", "", 600, (c) => [...script("earth_band_test"), "--", `--world-file=${c.out}/made-up-band-world/tileset.json`], {
    before: { deadline: 300, cmd: (c) => ["node", "tests/made-up-world-tree.mjs", `${c.out}/made-up-band-world`, "--east-lat=80", "--west-lat=-70"] },
  }),
  // The swatch texture library and its materials; a tile's swatch primitive taken or refused (docs/LOOKS.md, Textures).
  godot("swatch_test", "", 300, (c) => [...script("swatch_test"), "--", `--tiles=${c.out}/swatch-tiles`], {
    before: { deadline: 120, cmd: (c) => ["node", "tests/swatch-tile.mjs", `${c.out}/swatch-tiles`] },
  }),
  // game/materials.json, the one table of materials (colour, roughness, metallic).
  godot("materials_test", "", 120, (c) => [...script("materials_test"), "--", `--scratch=${c.out}/materials-scratch`], {
    before: { deadline: 60, cmd: (c) => ["sh", "-c", 'rm -rf "$0" && mkdir -p "$0"', `${c.out}/materials-scratch`] },
  }),
  // Two places 7.6 km apart in one frame, each seen from the other: placed, single, where, unknown (the made-up
  // two-place world; was the two-place real world, RealSource, gone in PHP-218).
  godot("earth_real_test", "", 1860, (c) => [...script("earth_real_test"), "--", `--world-file=${c.out}/near-world/tileset.json`], { before: NEAR_WORLD }),
  // From the first place of the real world toward the second, over the cells between (not built), 400 m up.
  godot("earth_drive_test", "real-flight", 3660, (c) => ["--fixed-fps", "60", ...script("earth_drive_test"), "--", "--world=real", `--world-file=${c.earthReal}`, "--mode=flight", "--heading=27", "--km=5", "--altitude=400", "--not-applicable=memory"]),
  // The game's own --drive over 200 km east-west along 80° N (a made-up strip world, tests/made-up-world-tree.mjs
  // --strip-lat=80: stops every 10 km, a leg at each): every leg driven, never refused, the origin moved at every
  // leg, and across every re-base no drawn tile point within 8 km moved more than 1 mm (PHP-245). The re-base
  // distance 50 m, shorter than a leg's run (3.5 s at 30-40 m/s), so every leg re-bases while driving too: a re-base
  // at a leg's start (the car put 10 km on) has no point near the origin on both sides to judge.
  godot("long_drive_test", "strip-80", 5460, (c) => ["--fixed-fps", "60", ...script("long_drive_test"), "--", "--world=real", `--world-file=${c.out}/strip-world/tileset.json`, "--drive=3000", `--drive-legs=${c.out}/strip-world/drive/drive.json`, "--tiles-rebase-m=50"], {
    before: { deadline: 300, cmd: (c) => ["node", "tests/made-up-world-tree.mjs", `${c.out}/strip-world`, "--strip-lat=80"] },
  }),
  // The player flown from one start to the farthest other across the cells between (no tiles) at 150 m/s, 100 m up:
  // no put-back, standing on the other place's ground after the descent; let go over the cells between, the fall rule
  // puts it back. Needs two starts: a made-up world of two places about 7.6 km apart (made-up-world-tree.mjs).
  godot("earth_drive_test", "near-crossing", 1860, (c) => ["--fixed-fps", "60", ...script("earth_drive_test"), "--", "--world=real", `--world-file=${c.out}/near-world/tileset.json`, "--mode=crossing", "--speed=150", "--not-applicable=travel,path,memory,restart"], {
    before: NEAR_WORLD,
  }),
  // Fly north at top speed beyond the former place margin without a reset.
  godot("flight_test", "real", 1260, (c) => ["--max-fps", "60", ...script("flight_test"), "--", "--world=real", `--world-file=${c.earthReal}`, "--speeds=1000", "--past-edge"]),
  // The host interface (docs/HOST.md) through its dispatcher: every command and refusal, the UI groups and state
  // events, on a made-up world tree (built first).
  godot("host_test", "", 2400, (c) => ["--fixed-fps", "60", ...script("host_test"), "--", "--world=real", `--world-file=${c.out}/host-world/tileset.json`, "--draw=3000"], {
    // A made-up world of two places four cells wide (a cell 600 m from a start whose ground is not yet built:
    // pending_move) with a pond by the west (last) start (tests/made-up-world-tree.mjs; was the real world, gone in
    // PHP-218).
    before: { deadline: 300, cmd: (c) => ["node", "tests/made-up-world-tree.mjs", `${c.out}/host-world`, "--west-lat=31.2345", "--west-lon=23.5367", "--pond", "--wide"] },
  }),
  // Where the view looks from as a real-world viewpoint and its Street View and Google Earth addresses (docs/HOST.md,
  // view_links): the rules and made-up viewpoints' addresses; on foot, in a car and from above in the real world;
  // the developer overlay's buttons.
  godot("view_links_test", "real", 900, (c) => ["--fixed-fps", "60", ...script("view_links_test"), "--", "--world=real", `--world-file=${c.earthReal}`, "--not-applicable=refused"]),
  // The where indicator, bottom left: the one readout, always on screen, carrying exactly what the shot tool needs
  // (the camera as its own `--view=`, the window size, the start options as given, `--above` from
  // above, the world file): parsed back with ViewShot's parser to the same camera, settings and streaming point, on
  // foot, on the jetpack, flying, in a car and from above, on a made-up world tree (built first).
  godot("where_indicator_test", "", 900, (c) => ["--fixed-fps", "60", ...script("where_indicator_test"), "--", "--world=real", `--world-file=${c.out}/where-world/tileset.json`], {
    window: true, // the digits' size at two window sizes is read in a real window (a headless one is 64x64)
    before: { deadline: 300, cmd: (c) => ["node", "tests/made-up-world-tree.mjs", `${c.out}/where-world`] },
  }),
  // The same on a touch screen: the indicator on the bottom edge between the stick and the buttons.
  godot("where_indicator_test", "touch", 900, (c) => ["--fixed-fps", "60", ...script("where_indicator_test"), "--", "--world=real", `--world-file=${c.out}/where-world-touch/tileset.json`, "--touch"], {
    window: true,
    before: { deadline: 300, cmd: (c) => ["node", "tests/made-up-world-tree.mjs", `${c.out}/where-world-touch`] },
  }),
  godot("above_rebase_test", "real-300", 900, (c) => ["--fixed-fps", "60", ...script("above_rebase_test"), "--", "--world=real", `--world-file=${c.earthReal}`, "--tiles-rebase-m=300"]),
  // The view from above under hundreds of small wheel, two-finger scroll, pinch and drag events: the zoom by each
  // event's delta round the pointer, within its range and the bounds (all the world's data and a margin).
  godot("above_input_test", "", 900, (c) => ["--fixed-fps", "60", ...script("above_input_test"), "--", "--world=real", `--world-file=${c.earthReal}`, "--draw=3000"]),
  // A full reset to a start with no ground under it: the game stops, saying so (main.gd START_GROUND_S, lowered).
  // Two starts are needed: the made-up two-place world.
  godot("start_ground_test", "", 960, (c) => ["--fixed-fps", "60", ...script("start_ground_test"), "--", "--world=real", `--world-file=${c.out}/near-world/tileset.json`], {
    before: NEAR_WORLD,
  }),
  // Both cars at thin barriers, boxes by the world tree writer's rule as hulls, on flat ground built in the test: no world.
  // The player's speeds (walk, run, the jetpack's steps to 1,000 m/s) and no tunnelling at the top speed (the dive and
  // the approach find their run-up inside the world's data).
  godot("player_speed_test", "", 660, (c) => ["--fixed-fps", "60", ...script("player_speed_test"), "--", "--world=real", `--world-file=${c.earthReal}`]),
  godot("car_barrier_test", "", 660, () => ["--fixed-fps", "60", ...script("car_barrier_test")]),
  godot("run_options_test", "", 90, () => script("run_options_test")),
  godot("architectural_lights_test", "", 90, () => script("architectural_lights_test")),
  godot("street_objects_test", "", 120, () => script("street_objects_test")),
  godot("lod_test", "", 90, () => script("lod_test")),
  // Every tree model's far levels against the whole model as the game lights it: cover and brightness within 20 %.
  windowed("tree_far_levels_test", "", 900, (c) => ["--rendering-method", "forward_plus", ...script("tree_far_levels_test"), "--", `--out=${c.out}/tree_far_levels_test`]),
  godot("touch_test", "", 90, () => script("touch_test")),
  // The base UI's stop panel and notice line wrapped inside 1280 x 720 and 1920 x 1080 views.
  godot("ui_wrap_test", "", 90, () => script("ui_wrap_test")),
  godot("shot_input_test", "", 120, () => script("shot_input_test")),
  godot("honesty_test", "", 300, () => script("honesty_test")),
  // A building's shadow does not depend on where the camera looks, on both renderers; a real window's pixels.
  // A surface's roughness and metallic drawn as the bytes mean, against a reference shader, on both renderers.
  ...["forward_plus", "gl_compatibility"].map((r) => windowed("surface_decode_test", r, 120, (c) => ["--rendering-method", r, ...script("surface_decode_test"), "--", `--out=${c.out}/surface_decode_test-${r}`])),
  // A swatch's face-aligned mapping (walls at four headings, a roof) drawn as its contract says, on both renderers.
  ...["forward_plus", "gl_compatibility"].map((r) => windowed("swatch_mapping_test", r, 120, (c) => ["--rendering-method", r, ...script("swatch_mapping_test"), "--", `--out=${c.out}/swatch_mapping_test-${r}`])),
  ...["forward_plus", "gl_compatibility"].map((r) => windowed("shadow_test", r, 660, (c) => ["--rendering-method", r, ...script("shadow_test"), "--", "--world=real", `--world-file=${c.earthReal}`, `--out=${c.out}/shadow_test-${r}`])),
  // The mouse in a real window: a click in the world's view captures it, a movement then turns the walking
  // camera, Esc frees it.
  windowed("capture_test", "", 420, (c) => [...script("capture_test"), "--", "--world=real", `--world-file=${c.earthReal}`]),
  // A view shot's capture profile: its picture unchanged when the game's look and the window's change.
  windowed("view_capture_test", "", 120, () => script("view_capture_test")),
];

/** Files under game/tests/ that are no test, and what they are. */
export const NOT_TESTS = {
  "frame_probe.gd": "a probe: measures, prints no PASS line",
  "support/carry_cars.gd": "a helper of the tests (the cars carried by a re-base switch's map)",
  "support/earth_checks.gd": "a helper of the tests (an Earth loader's seams, rectangles and cell lines)",
  "support/hud_checks.gd": "a helper of the tests (what the game's 2D says)",
  "support/held_start.gd": "a helper of the tests (a full reset's camera and footing)",
  "support/parked_cars.gd": "a helper of the tests (the parked cars on their ground, never falling onto it)",
  "support/place.gd": "a helper of the tests",
  "support/test_run.gd": "a helper of the tests (their PASS/FAIL line)",
  "support/tree_fixture.gd": "a helper of the tests (made-up version-4 subtrees and world trees, the writer's tiles with their JSON changed)",
  "support/until.gd": "a helper of the tests (a wait bounded by real seconds)",
  "support/window_run.gd": "a helper of the window tests (drawn while macOS does not draw the window; the focus handed back)",
};

/** Of `files` (paths under game/tests/), those no entry or NOT_TESTS
 * names; and the names in those that are not among `files`. */
export function unlisted(files) {
  const named = new Set([...ENTRIES.flatMap((e) => e.files), ...Object.keys(NOT_TESTS)]);
  return { unnamed: files.filter((f) => !named.has(f)), missing: [...named].filter((f) => !files.includes(f)) };
}

/** The files under game/tests/ that Git sees in the repository at `root`
 * (tracked, or untracked and not ignored), relative, without Godot's `.uid`
 * files. */
export function testFiles(root = ROOT) {
  return execFileSync("git", ["ls-files", "-co", "--exclude-standard", "--", "game/tests"], { cwd: root, encoding: "utf8" })
    .split("\n").filter((f) => f && !f.endsWith(".uid")).map((f) => f.slice("game/tests/".length)).sort();
}

/** A declared red's outcome from its verdict and whole output: "red" only
 * when the test ran to its end and failed for no other reason than its
 * failures (nothing printed after its final line), printed one FAILURES
 * list, and that list holds exactly the declared failures (maskRed), each
 * as many times as declared.
 * Else why not. */
export function judgeRed(entry, verdict, output) {
  if (verdict.status === "passed") return "it passed: declared red but passed, update the list";
  if (verdict.why !== `${entry.test} failed (exit 1)`) return verdict.why;
  const lines = output.split(/\r?\n/);
  const end = lines.findLastIndex((l) => l.trim() === `${entry.test}: FAIL`);
  const after = lines.slice(end + 1).find((l) => l.trim() !== "");
  if (after !== undefined) return `it printed after its final line: ${after.trim()}`;
  const blocks = lines.map((l, i) => (/^FAILURES: \d+$/.test(l) ? i : -1)).filter((i) => i >= 0);
  if (blocks.length !== 1) return `${blocks.length} FAILURES lists, not one`;
  const at = blocks[0];
  const count = Number(lines[at].slice("FAILURES: ".length));
  const listed = [];
  for (let i = at + 1; i < lines.length && lines[i].startsWith("  "); i++) listed.push(lines[i].slice(2));
  if (listed.length !== count || listed.some((l) => !l.startsWith("FAIL "))) return `${count} failures, but the list holds ${listed.length} lines (cut off, or not all failures)`;
  const keys = listed.map((l) => maskRed(l.slice(5)));
  const extra = keys.filter((k) => !entry.red.failures.includes(k));
  const missing = entry.red.failures.filter((k) => !keys.includes(k));
  if (extra.length > 0) return `a failure not declared: ${extra[0]}`;
  if (missing.length > 0) return `a declared failure did not happen (fixed? update the list): ${missing[0]}`;
  const times = (list, k) => list.filter((x) => x === k).length;
  const off = keys.find((k) => times(keys, k) !== times(entry.red.failures, k));
  if (off !== undefined) return `${times(keys, off)} times, declared ${times(entry.red.failures, off)}: ${off}`;
  return "red";
}

/** A step's {status, why, unsure} from run-in-group's result (`name` its
 * entry): how it ended (runEnd, the reader Godot tests use too), else its
 * exit code. */
export function stepVerdict(name, out) {
  const ended = runEnd(name, out);
  if (ended) return ended;
  return out.code === 0 ? { status: "passed", why: "" } : { status: "failed", why: `exit ${out.code ?? out.signal}` };
}

/** Of `pids`, those still running. */
export const stillRunning = (pids) => pids.filter((pid) => {
  try {
    process.kill(Number(pid), 0);
    return true;
  } catch (e) {
    return e.code === "EPERM";
  }
});

/** The statuses an entry can end with. */
const STATUSES = ["passed", "failed", "not run", "red", "left out"];

/** The entries a run runs, in the list's order: those --only names (`only`;
 * none: all). */
export const choose = (only) => ENTRIES.filter((e) => only.length === 0 || only.includes(e.id) || only.includes(e.test));

/** A run's last line and exit code (see the header): `ids` the entries
 * chosen to run, `results` {id: status}, `only` the names --only gave
 * (none: a whole run), `interrupted` why it was cut short ("": it was
 * not), `untimed` a run with --skip-timed: its
 * timed entries (TIMED_GODOT) are "left out", and its last line says so
 * and says so (it starts UNTIMED RUN). No entry
 * chosen, one chosen twice, a chosen entry without a result, a result for
 * one not chosen or with no known status, one left out in a run taking
 * timings, or an untimed run where every chosen entry was left out is not
 * green, named. */
export function ending(ids, results, only, interrupted, untimed = false) {
  const whole = only.length === 0;
  const count = (v) => Object.values(results).filter((r) => r === v).length;
  const left = ids.filter((id) => results[id] === "left out");
  const counts = `${count("passed")} passed, ${count("failed")} failed, ${count("not run")} not run, ${count("red")} known red (declared failures, not passes)${left.length > 0 ? `, ${left.length} left out` : ""}`;
  const unmatched = [...ids.filter((id) => !(id in results)).map((id) => `no result for ${id}`), ...Object.keys(results).filter((id) => !ids.includes(id)).map((id) => `a result for ${id}, not chosen`)];
  if (ids.length === 0) unmatched.push("no entry chosen");
  unmatched.push(...ids.filter((id, i) => ids.indexOf(id) !== i).map((id) => `${id} chosen twice`));
  unmatched.push(...Object.entries(results).filter(([, r]) => !STATUSES.includes(r)).map(([id, r]) => `${id}: no known status (${r})`));
  if (!untimed) unmatched.push(...left.map((id) => `${id}: left out in a run taking timings`));
  if (untimed && ids.length > 0 && left.length === ids.length) unmatched.push(`nothing ran: every chosen entry is timed (${SKIP_TIMED})`);
  const cut = interrupted ? `; interrupted (${interrupted})` : "";
  if (unmatched.length > 0) return { line: `NOT GREEN: ${counts}; ${unmatched.join("; ")}${cut}${whole ? "" : `; only ${only.join(",")}`}`, code: 1 };
  const ran = ids.length - left.length;
  const allPassed = count("passed") === ran && !interrupted;
  const asDeclared = count("passed") + count("red") === ran && !interrupted;
  const pre = untimed ? "UNTIMED RUN, " : "";
  const said = untimed ? `, ${SKIP_TIMED} (${left.length} left out: ${left.join(", ")})` : "";
  if (whole) {
    if (allPassed) return { line: `${pre}ALL ${untimed ? "ELSE " : ""}RAN AND PASSED${said}: ${counts}`, code: 0 };
    if (asDeclared) return { line: `${pre}ALL ${untimed ? "ELSE " : ""}RAN, ONLY DECLARED REDS FAILED${said}: ${counts}`, code: 4 };
    return { line: `NOT GREEN: ${counts}${cut}`, code: 1 };
  }
  return allPassed ? { line: `${pre}PASSED, ONLY ${only.join(",")}${said}: ${counts}`, code: 3 } : { line: `NOT GREEN: ${counts}${cut}; only ${only.join(",")}`, code: 1 };
}

/** Why entry `e` cannot run with the command's inputs `c`, or "": an input
 * its command reads (its arguments built once with a recorder) not given,
 * or a directory input naming nothing there. */
function missingInput(e, c) {
  const used = new Set(e.kind === "godot" ? ["godot"] : []);
  const rec = new Proxy({}, { get: (_, k) => { used.add(k); return `<${String(k)}>`; } });
  (e.args ?? e.cmd)(rec);
  e.before?.cmd(rec);
  const flag = (k) => k.replace(/[A-Z]/g, (x) => "-" + x.toLowerCase());
  for (const k of used) {
    if (!c[k]) return `needs --${flag(k)}${k === "godot" ? " (or WH_GODOT)" : ""}, not given`;
    if (FILES.includes(k) && !existsSync(c[k])) return `needs --${flag(k)}: ${c[k]} is not there`;
    // A world tree input from a staged build (<build>/tiles/tileset.json beside <build>/world.json).
    const staged = FILES.includes(k) ? stagedBuildProblem(dirname(dirname(c[k]))) : "";
    if (staged) return `needs --${flag(k)}: the game's tests read a whole build: ${staged}`;
  }
  return "";
}

/** The inputs that name a file. */
const FILES = ["earthReal"];

async function main() {
  // The worktree set up for what this runs (tools/lib/worktree-setup.mjs; PHP-288): refused in seconds, before any test.
  const { problems } = checkSetup(ROOT, { pieces: ["node_modules", "decoder", "assets", "import"] });
  if (problems.length > 0) {
    process.stderr.write(`${setupRefusal(problems)}\n`);
    process.exit(2);
  }
  refuseUnlessLocked();
  let mode = "all";
  const opt = {};
  let failFast = false;
  for (const a of process.argv.slice(2)) {
    if (a === "--fail-fast") {
      failFast = true;
      continue;
    }
    if (a === "--skip-timed") {
      mode = "untimed";
      continue;
    }
    const m = a.match(/^--(out|godot|earth-real|only)=(.*)$/);
    if (!m || m[2] === "") usage(`unknown or empty argument ${a}`);
    opt[m[1]] = m[2];
  }
  const c = { out: opt.out, godot: opt.godot ?? process.env.WH_GODOT, earthReal: opt["earth-real"] };
  if (!c.out) usage("no --out=<dir> for the logs, digests and the worlds built first");
  const { unnamed, missing } = unlisted(testFiles());
  if (unnamed.length > 0 || missing.length > 0) {
    for (const f of unnamed) console.log(`FAILED   game/tests/${f}: not in tools/godot-tests.mjs (add an entry, or to NOT_TESTS with the reason)`);
    for (const f of missing) console.log(`FAILED   game/tests/${f}: named in tools/godot-tests.mjs but not there`);
    process.exitCode = 1;
    return;
  }
  const only = [...new Set((opt.only ?? "").split(",").filter(Boolean))];
  if (opt.only !== undefined && only.length === 0) usage(`--only=${opt.only} names no entry`);
  for (const s of only) if (!ENTRIES.some((e) => e.id === s || e.test === s)) usage(`--only: no entry or test ${s}`);
  const chosen = choose(only);
  mkdirSync(c.out, { recursive: true });

  let current = null;
  let interrupted = "";
  // Interrupted, its own output closed (EPIPE: a reader gone) or an error in
  // the command: the running test's group is ended and nothing more runs. A
  // signal ends it at once (SIGKILL): a caller ending this command gives it
  // no more time than its own grace, and the group is not this command's.
  const interrupt = (why, graceS) => {
    interrupted ||= why;
    current?.stop(`interrupted (${why})`, graceS);
  };
  for (const sig of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(sig, () => interrupt(sig, 0));
  for (const s of [process.stdout, process.stderr]) s.on("error", (e) => interrupt(`the command's output closed: ${e.code ?? e.message}`));
  for (const ev of ["uncaughtException", "unhandledRejection"]) {
    process.on(ev, (e) => {
      interrupt(`an error in the command: ${e?.message ?? e}`);
      process.exitCode = 1;
      try {
        writeSync(2, `${e?.stack ?? e}\n`);
      } catch {}
    });
  }
  const results = {};
  const summary = join(c.out, "summary.txt");
  writeFileSync(summary, "");
  const say = (line) => { console.log(line); appendFileSync(summary, line + "\n"); };
  const logOf = (e) => join(c.out, `${e.id.replace(/[^A-Za-z0-9_.-]/g, "_")}.log`);
  const done = (e, status, why) => {
    results[e.id] = status;
    say(`${status.toUpperCase().padEnd(8)} ${e.id}${why ? ": " + why : ""}`);
    if (failFast && !interrupted && (status === "failed" || status === "not run")) {
      interrupted = `--fail-fast: ${e.id} ${status.toUpperCase()}`;
      if (existsSync(logOf(e))) console.log(`the last lines of ${e.id}'s log (${logOf(e)}):\n${readFileSync(logOf(e), "utf8").trimEnd().split("\n").slice(-20).map((l) => `| ${l}`).join("\n")}`);
    }
  };

  /** A step other than a Godot test, in its own group, output to `log`. */
  const step = async (name, cmd, deadline, log) => {
    const r = startInGroup(cmd[0], cmd.slice(1), { cwd: ROOT, deadlineS: deadline, onData: (chunk) => appendFileSync(log, chunk) });
    current = r;
    const out = await r.result;
    current = null;
    return stepVerdict(name, out);
  };

  // Processes of a run that could not be confirmed gone (runEnd's unsure):
  // no next test starts while they run.
  let unsure = [];
  async function runAll() {
    for (const e of chosen) {
      if (mode === "untimed" && TIMED_GODOT.some((t) => t.id === e.id)) {
        done(e, "left out", SKIP_TIMED);
        continue;
      }
      if (interrupted) {
        done(e, "not run", `the command was interrupted (${interrupted})`);
        continue;
      }
      unsure = stillRunning(unsure);
      if (unsure.length > 0) {
        done(e, "not run", `process ${unsure.join(" ")} of an earlier run still runs`);
        continue;
      }
      const lack = missingInput(e, c);
      if (lack) {
        done(e, "not run", lack);
        continue;
      }
      const noWindow = e.window ? windowHere() : "";
      if (noWindow) {
        done(e, "not run", `needs a window: ${noWindow}`);
        continue;
      }
      const log = logOf(e);
      writeFileSync(log, "");
      if (e.before) {
        const first = await step(e.id, e.before.cmd(c), e.before.deadline, log);
        unsure = first.unsure ?? [];
        if (first.status !== "passed") {
          done(e, "not run", `its first step (${e.before.cmd(c).slice(0, 2).join(" ")}) did not pass: ${first.why}`);
          continue;
        }
      }
      let verdict;
      if (e.kind === "godot") {
        const args = godotArgs(e, c);
        // A window test hands the focus back to the app in front now (macOS).
        if (e.window && process.platform === "darwin") {
          const back = focusHandBack(frontApp());
          if (back.arg) args.push(back.arg);
          if (back.note) appendFileSync(log, back.note + "\n");
        }
        const r = runGodotTest(c.godot, args, { deadlineS: e.deadline, onData: (chunk) => appendFileSync(log, chunk) });
        current = r;
        verdict = await r.result;
        current = null;
        unsure = verdict.unsure ?? [];
        if (e.red && verdict.status !== "not run") {
          const red = judgeRed(e, verdict, readFileSync(log, "utf8"));
          verdict = red === "red" ? { status: "red", why: e.red.reason } : { status: "failed", why: `declared red, but ${red}` };
        }
      } else {
        verdict = await step(e.id, e.cmd(c), e.deadline, log);
        unsure = verdict.unsure ?? [];
      }
      if (interrupted && verdict.status !== "passed" && !verdict.unsure) verdict = { status: "not run", why: `interrupted (${interrupted})` };
      done(e, verdict.status, verdict.why);
    }
  }
  await runAll();
  const { line, code } = ending(chosen.map((e) => e.id), results, only, interrupted, mode === "untimed");
  say(line);
  // Not process.exit(): it could drop output still queued for a pipe.
  process.exitCode = code;
}

function usage(why) {
  writeSync(2, `usage: node tools/godot-tests.mjs --earth-real=<the world tree's tileset.json> --out=<dir> [--godot=<binary>] [--only=<id or test>,...] [--fail-fast] [--skip-timed] (${why})\n`);
  process.exit(2);
}

if (import.meta.main) await main();
