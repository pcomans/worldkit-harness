// What a build has finished of its land, kept so that another build of the same
// land goes on from there: one that was stopped, or one with other buildings.
// main-build.mjs gives the folder (WK_CHECKPOINTS), named by all the land is
// made from: the code, the place but its buildings, the data, tools and
// options. So nothing here is checked again. Once the land is whole
// (saved-land.mjs) only it is kept. A build run without a folder saves nothing.
// (What outlives a change to the code is in the machine's cache, solve-cache.mjs.)
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { deserialize, serialize } from "node:v8";

export function checkpoints(dir) {
  if (dir) mkdirSync(dir, { recursive: true });
  /** The folder saved as `name`, or null. */
  const saved = (name) => (dir && existsSync(join(dir, name)) ? join(dir, name) : null);
  /** Saves what write(folder) puts in a new folder as `name`: whole, or not at all. */
  function save(name, write) {
    if (!dir) return;
    const started = performance.now();
    const temp = mkdtempSync(join(dir, `.${name}-`));
    write(temp);
    execFileSync("sync"); // on the disk before it has its name: the machine may stop too
    renameSync(temp, join(dir, name));
    console.log(`checkpoint: ${name} saved in ${((performance.now() - started) / 1000).toFixed(1)} s`);
  }
  return {
    saved, save,
    /** make()'s result, plain data: read back where this build has it. */
    async value(name, make) {
      const from = saved(name);
      if (from) {
        console.log(`checkpoint: ${name} read back, not worked out again`);
        return deserialize(readFileSync(join(from, "value")));
      }
      const value = await make();
      save(name, (folder) => writeFileSync(join(folder, "value"), serialize(value)));
      return value;
    },
  };
}
