// A build's own copy of the code. A build of the world runs for hours, and
// loads and runs files as it goes (each worker, the wall fit's Python), so it
// must not read a checkout someone is working in.
import { chmodSync, constants, cpSync, existsSync, mkdirSync, mkdtempDisposableSync, readdirSync, realpathSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { ASSET_DIRS } from "../../tools/world-assets.mjs";

const ROOT = resolve(import.meta.dirname, "../..");
const CODE = ["pipeline", "tools", "node_modules"];

/**
 * Copies this checkout's code, with whatever is not committed, to a private folder:
 * { path, remove() }, disposable. Its files are read-only. The installed
 * models and textures are data, pinned by assets.lock.json: linked, not
 * copied.
 */
export function copyCode() {
  const copy = mkdtempDisposableSync(join(realpathSync(process.env.WK_SCRATCH || tmpdir()), "worldkit-code-"));
  const to = (...names) => join(copy.path, ...names);
  const mode = constants.COPYFILE_FICLONE;
  for (const dir of CODE) cpSync(realpathSync(join(ROOT, dir)), to(dir), { recursive: true, mode });
  for (const name of ["package.json", "package-lock.json", "assets.lock.json", "assets/materials.json"]) cpSync(join(ROOT, name), to(name), { mode });
  for (const dir of ASSET_DIRS) {
    if (!existsSync(join(ROOT, "assets", dir))) continue;
    mkdirSync(dirname(to("assets", dir)), { recursive: true });
    symlinkSync(realpathSync(join(ROOT, "assets", dir)), to("assets", dir));
  }
  for (const dir of CODE) for (const item of readdirSync(to(dir), { recursive: true, withFileTypes: true })) if (item.isFile()) chmodSync(join(item.parentPath, item.name), 0o400);
  return copy;
}
