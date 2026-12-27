// The builds' temporary folders (pipeline/lib/scratch.mjs).
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import test from "node:test";

import { scratchFolder } from "../pipeline/lib/scratch.mjs";
import { temporaryDir } from "./helpers.mjs";

const module = new URL("../pipeline/lib/scratch.mjs", import.meta.url).href;

test("a build's temporary folder outlives a killed build only until the next one", async (t) => {
  const root = temporaryDir();
  const env = { ...process.env, WK_SCRATCH: root };
  t.mock.property(process, "env", env);
  // A build of its own process, holding a folder with a read-only file.
  async function build(kind) {
    const child = spawn(process.execPath, ["--input-type=module", "-e", `
      import { writeFileSync } from "node:fs";
      import { scratchFolder } from ${JSON.stringify(module)};
      const { path } = scratchFolder(${JSON.stringify(kind)});
      writeFileSync(path + "/held", "", { mode: 0o400 });
      console.log(path);
      setInterval(() => {}, 1000);`], { env, stdio: ["ignore", "pipe", "inherit"] });
    t.after(() => child.kill("SIGKILL"));
    const [path] = await once(child.stdout, "data");
    return { child, path: String(path).trim() };
  }
  const running = await build("code");
  const killed = [];
  for (const kind of ["code", "land", "walls"]) killed.push(await build(kind));
  for (const { child } of killed) {
    child.kill("SIGKILL");
    await once(child, "exit");
  }
  for (const { path } of killed) assert.ok(existsSync(path), "a killed build leaves its folder");
  const other = "worldkit-notes-1-abcdef";
  mkdirSync(join(root, other));
  writeFileSync(join(root, other, "kept"), "");

  const first = scratchFolder("land");
  {
    using second = scratchFolder("walls");
    assert.deepEqual(readdirSync(root).sort(), [running.path, first.path, second.path].map((p) => basename(p)).concat(other).sort());
  }
  first.remove();
  assert.deepEqual(readdirSync(root).sort(), [basename(running.path), other].sort());
});
