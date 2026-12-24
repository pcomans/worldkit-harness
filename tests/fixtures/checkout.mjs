// A copy of this checkout's code and installed packages that a test may edit.
import { constants, cpSync, mkdirSync, realpathSync, symlinkSync } from "node:fs";
import { dirname, join } from "node:path";
import { ASSET_DIRS } from "../../tools/world-assets.mjs";
import { temporaryDir } from "../helpers.mjs";

const REPOSITORY = join(import.meta.dirname, "../..");

/** The copy's folder. Its models and textures are links to this checkout's. */
export function checkout() {
  const root = realpathSync(temporaryDir());
  const copy = (name) => cpSync(realpathSync(join(REPOSITORY, name)), join(root, name), { recursive: true, mode: constants.COPYFILE_FICLONE });
  for (const name of ["pipeline", "tools", "node_modules", "package.json", "package-lock.json", "assets.lock.json", "assets/materials.json"]) copy(name);
  for (const dir of ASSET_DIRS) {
    mkdirSync(dirname(join(root, "assets", dir)), { recursive: true });
    symlinkSync(join(REPOSITORY, "assets", dir), join(root, "assets", dir));
  }
  return root;
}
