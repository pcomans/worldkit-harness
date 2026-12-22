// A staged build (the stages demo, deleted 2026-12-04) is an old form
// (AGENTS.md, Guardrails): wherever a build's world.json is read as a whole
// build, one that states `left_out` or `stage` is refused by name
// (pipeline/lib/staged-build.mjs): the suspect finder, the drive check and
// the game's test runner (its world tree input). A full build and a folder
// with no world.json are not refused by it.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

import { refuseStagedBuild, stagedBuildProblem } from "../pipeline/lib/staged-build.mjs";
import { driveCheck } from "../pipeline/lib/drive-run.mjs";
import { temporaryDir } from "./helpers.mjs";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const OLD = "a staged build of the stages demo, deleted 2026-12-04: rebuild it as a full build (no --stage)";

/** A build folder with world.json `world` and an empty world tree; its tileset.json path. */
function build(dir, world) {
  mkdirSync(join(dir, "tiles"), { recursive: true });
  writeFileSync(join(dir, "tiles", "tileset.json"), JSON.stringify({ metadata: { class: "world", properties: {} } }));
  if (world) writeFileSync(join(dir, "world.json"), JSON.stringify(world));
  return join(dir, "tiles", "tileset.json");
}

test("the helper: world.json stating left_out or stage is named, with what it states; a full build or no world.json is not", () => {
  const dir = temporaryDir();
  build(join(dir, "survey"), { format: "world-harness/world", stage: "survey", left_out: ["roads", "decks"] });
  build(join(dir, "bare"), { format: "world-harness/world", left_out: ["roads"] });
  build(join(dir, "named"), { format: "world-harness/world", stage: "ways" });
  build(join(dir, "full"), { format: "world-harness/world" });
  build(join(dir, "none"));
  assert.equal(stagedBuildProblem(join(dir, "survey")), `${join(dir, "survey", "world.json")} states stage survey, left_out roads, decks: ${OLD}`);
  assert.equal(stagedBuildProblem(join(dir, "bare")), `${join(dir, "bare", "world.json")} states left_out roads: ${OLD}`);
  assert.equal(stagedBuildProblem(join(dir, "named")), `${join(dir, "named", "world.json")} states stage ways: ${OLD}`);
  assert.equal(stagedBuildProblem(join(dir, "full")), "");
  assert.equal(stagedBuildProblem(join(dir, "none")), "");
  assert.throws(() => refuseStagedBuild(join(dir, "survey"), "the suspect finder"), new RegExp(`^Error: the suspect finder reads a whole build: .*world\\.json states stage survey`, "u"));
  assert.doesNotThrow(() => refuseStagedBuild(join(dir, "full"), "the suspect finder"));
});

test("the drive check and the suspect finder refuse a staged build by name, before reading the place", () => {
  const dir = temporaryDir();
  build(join(dir, "out"), { format: "world-harness/world", stage: "mapped", left_out: ["heights"] });
  const place = join(dir, "no-such-place.json");
  assert.throws(() => driveCheck(place, join(dir, "out")), /^Error: the drive check reads a whole build: .*world\.json states stage mapped, left_out heights: a staged build of the stages demo, deleted 2026-12-04/u);
  const r = spawnSync(process.execPath, [join(ROOT, "pipeline/suspects.mjs"), place, join(dir, "out")], { encoding: "utf8", cwd: ROOT });
  assert.notEqual(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stderr, /Error: the suspect finder reads a whole build: .*world\.json states stage mapped, left_out heights: a staged build of the stages demo, deleted 2026-12-04/u);
});
