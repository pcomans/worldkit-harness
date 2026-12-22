// The picture check on a made-up tube place (tools/picture-check.mjs; the
// harness plan, item 2, 2026-12-11): the tunnel cases' TF1 (a single bore
// through a ridge, tests/fixtures/structures/tunnel-fixtures.mjs) built,
// then shot in the flag mode from its tube's ends at eye height, in and out.
// Its openings are sound: every tube view has 0 flag pixels and the check
// passes. Its control, a view from under the ground looking up, sees the
// ground's back faces and is flagged (with a flag mode that draws none, the
// check fails: a deliberate break). Re-closing one opening makes its end's views flagged.
//
// Godot shots: needs WH_GODOT (the Godot binary or app) and the machine lock
// (the check refuses otherwise); a check that did not run fails here.

import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

import { TF1 } from "./fixtures/structures/tunnel-fixtures.mjs";
import { writeStructurePlace } from "./fixtures/structures/structure-place.mjs";
import { temporaryDir } from "./helpers.mjs";

const run = (script, args) => new Promise((done) => {
  execFile(process.execPath, [fileURLToPath(new URL(script, import.meta.url)), ...args], { maxBuffer: 64 * 2 ** 20 }, (error, stdout, stderr) => done({ code: error ? error.code : 0, output: `${stdout}${stderr}` }));
});

test("TF1: every tube view clean, the check passes; its control from under the ground flagged", { timeout: 1_200_000 }, async () => {
  assert.ok(process.env.WH_GODOT, "WH_GODOT is not set: the picture check needs Godot (paths.local.sh); not run is a failure");
  const dir = temporaryDir();
  const place = writeStructurePlace(dir, TF1(), { lattice: "C", centred: true });
  const out = join(dir, "out");
  const built = await run("../pipeline/build-slice.mjs", [place.place, out]);
  assert.equal(built.code, 0, built.output.slice(-3000));
  const checked = await run("../tools/picture-check.mjs", [`--build=${out}`, `--out=${join(dir, "pictures")}`]);
  const resultsFile = join(dir, "pictures", "results.json");
  assert.ok(existsSync(resultsFile), `the picture check did not run: ${checked.output.slice(-2000)}`);
  const results = JSON.parse(readFileSync(resultsFile, "utf8")).views;
  const tube = results.filter((r) => r.kind === "tube");
  assert.equal(tube.length, 4, `tube views: ${tube.map((r) => r.name).join(", ")} (one level, two ends, in and out)`);
  assert.equal(results.length, 5, `views: ${results.map((r) => r.name).join(", ")} (the control and the tube's four)`);
  const said = results.map((r) => `${r.name} ${r.verdict}${r.pixels ? ` ${r.pixels}` : ""}${r.why ? ` (${r.why})` : ""}`).join("; ");
  for (const r of tube) assert.equal(r.verdict, "PASS", `${r.name}: ${r.verdict}, ${r.pixels ?? "no"} flag pixels: ${said}`);
  const control = results.find((r) => r.kind === "control");
  assert.equal(control?.verdict, "FLAG", `the control from under the ground: ${said}`);
  assert.ok(control.pixels > 1000, `the control: ${control.pixels} flag pixels`);
  assert.equal(checked.code, 0, checked.output.slice(-1500));
  assert.match(checked.output, /picture check: PASS, 4 views, 0 flag pixels \(the control \d+\)/u);
  assert.ok(existsSync(join(dir, "pictures", "sheet.png")), "no contact sheet");
});

// The check's exit code and its loud failures (a check that did not run, or
// found a flag, exits 1: never a pass). Each on a made-up TF1 build: the
// closed one (no structure file: the ground whole over the tunnel's road)
// with an owner view under the ground at the old portal; the sound one with
// an owner view that cannot be shot.
const viewOf = (pictures, ending) => {
  const line = readFileSync(join(pictures, "views.txt"), "utf8").split("\n").find((l) => l.startsWith("tube-") && l.split(" ")[0].endsWith(ending));
  assert.ok(line, `no tube view ending ${ending} in views.txt`);
  return Object.fromEntries(line.split(" ")[1].replace(/^--view=/u, "").split(",").map((kv) => kv.split("=")));
};

test("TF1 closed (the ground whole over the tunnel): an owner view under it is flagged, the check exits 1 and says FAIL", { timeout: 1_200_000 }, async () => {
  assert.ok(process.env.WH_GODOT, "WH_GODOT is not set: the picture check needs Godot (paths.local.sh); not run is a failure");
  const dir = temporaryDir();
  // The sound build's portal view gives the frame and the spot.
  const sound = writeStructurePlace(join(dir, "sound"), TF1(), { lattice: "C", centred: true });
  const soundOut = join(dir, "sound", "out");
  const built = await run("../pipeline/build-slice.mjs", [sound.place, soundOut]);
  assert.equal(built.code, 0, built.output.slice(-3000));
  const listed = await run("../tools/picture-check.mjs", [`--build=${soundOut}`, `--out=${join(dir, "sound", "pictures")}`, `--max=1`]);
  const at = viewOf(join(dir, "sound", "pictures"), "-s0-in");
  assert.ok(Number.isFinite(Number(at.alt)), listed.output.slice(-1500));
  const fixture = TF1();
  fixture.structures = [];
  const closed = writeStructurePlace(join(dir, "closed"), fixture, { lattice: "C", centred: true });
  const closedOut = join(dir, "closed", "out");
  const rebuilt = await run("../pipeline/build-slice.mjs", [closed.place, closedOut]);
  assert.equal(rebuilt.code, 0, rebuilt.output.slice(-3000));
  const underground = `under-hill --view=lat=${at.lat},lon=${at.lon},alt=${Number(at.alt) - 4},heading=${at.heading},pitch=0,hfov=${at.hfov}\n`;
  const viewsFile = join(dir, "owner-views.txt");
  writeFileSync(viewsFile, underground);
  const checked = await run("../tools/picture-check.mjs", [`--build=${closedOut}`, `--out=${join(dir, "closed", "pictures")}`, `--owner-views=${viewsFile}`]);
  assert.equal(checked.code, 1, checked.output.slice(-1500));
  assert.match(checked.output, /picture check: FAIL, 1 of 1 views: under-hill \d+ flag pixels/u);
});

test("TF1: a view that cannot be shot fails the check by name (exit 1), never a pass", { timeout: 1_200_000 }, async () => {
  assert.ok(process.env.WH_GODOT, "WH_GODOT is not set: the picture check needs Godot (paths.local.sh); not run is a failure");
  const dir = temporaryDir();
  const place = writeStructurePlace(dir, TF1(), { lattice: "C", centred: true });
  const out = join(dir, "out");
  const built = await run("../pipeline/build-slice.mjs", [place.place, out]);
  assert.equal(built.code, 0, built.output.slice(-3000));
  // A camera far outside the build's tiles (about 5 degrees away).
  const viewsFile = join(dir, "owner-views.txt");
  writeFileSync(viewsFile, "far-away --view=lat=35.0,lon=-135.0,alt=50,heading=0,pitch=0,hfov=75\n");
  const checked = await run("../tools/picture-check.mjs", [`--build=${out}`, `--out=${join(dir, "pictures")}`, `--owner-views=${viewsFile}`]);
  assert.equal(checked.code, 1, checked.output.slice(-1500));
  assert.match(checked.output, /picture check: FAIL, 1 of 5 views: far-away not shot \(/u);
});
