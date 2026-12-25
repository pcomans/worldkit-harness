// The wall solver's own tests (tests/wall_*.py), run in its Python
// (docs/MAPPED_WALLS.md). Without it they are skipped, by name.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readdirSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";

const python = (...args) => spawnSync("python3", ["-B", ...args], { encoding: "utf8" });
const skip = python("-c", "import numpy, scipy, shapely, triangle").status !== 0 && "python3 lacks the wall solver's packages (docs/MAPPED_WALLS.md)";

for (const file of readdirSync(import.meta.dirname).filter((name) => /^wall_\w+\.py$/.test(name))) {
  test(file, { skip }, () => {
    const { status, stderr } = python(join(import.meta.dirname, file));
    assert.equal(status, 0, stderr);
  });
}
