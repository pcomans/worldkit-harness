// A staged build is an old form (AGENTS.md, Guardrails): the stages demo and
// build-slice's --stage were deleted on 2026-12-04 (the owner: "Delete, keep
// shots"), but builds made before then stay on disk, their world.json
// stating `stage` and `left_out` (what they left out of the map). A reader of
// a whole build refuses one by name rather than judge a world with steps left
// out: the suspect finder, the drive check, the game's test runner.

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

/**
 * Why the build in folder `out` is a staged build (its world.json states
 * `stage` or `left_out`), or "": a full build, or a folder with no
 * world.json (its reader's own to refuse).
 */
export function stagedBuildProblem(out) {
  const file = join(out, "world.json");
  if (!existsSync(file)) return "";
  const world = JSON.parse(readFileSync(file, "utf8"));
  if (world.stage == null && world.left_out == null) return "";
  const states = [...(world.stage != null ? [`stage ${world.stage}`] : []), ...(world.left_out != null ? [`left_out ${[world.left_out].flat().join(", ")}`] : [])];
  return `${file} states ${states.join(", ")}: a staged build of the stages demo, deleted 2026-12-04: rebuild it as a full build (no --stage)`;
}

/** Throws, naming `what` (the reader), when the build in `out` is a staged build. */
export function refuseStagedBuild(out, what) {
  const problem = stagedBuildProblem(out);
  if (problem) throw new Error(`${what} reads a whole build: ${problem}`);
}
