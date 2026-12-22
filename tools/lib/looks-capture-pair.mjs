// Both capture steps resume only from a complete image and its own sidecar.
// Keep interrupted writes outside the slots consumed by the bundle maker.
import { existsSync, mkdtempSync, readFileSync, renameSync, statSync } from "node:fs";
import { basename, join } from "node:path";

export const MIN_BYTES = 40000;

export function needsCapture(dir, name, key, report) {
  const image = join(dir, name + ".jpg"), side = join(dir, name + ".json");
  if (!existsSync(image) && !existsSync(side)) return true;
  if (existsSync(image) && existsSync(side)) {
    let meta;
    try { meta = JSON.parse(readFileSync(side, "utf8")); }
    catch (e) { if (!(e instanceof SyntaxError)) throw e; }
    if (meta?.key != null && meta.key !== key) throw new Error(`${side}: capture for ${meta.key}, expected ${key}`);
    const size = statSync(image).size;
    const aerial = name === "aerial";
    if (!aerial && meta?.view != null && meta.view !== name) throw new Error(`${side}: view ${meta.view}, expected ${name}`);
    if (meta?.key === key && size >= MIN_BYTES && meta.bytes === size &&
        (aerial || (meta.view === name && meta.capture_date && meta.pano?.official))) return false;
  }
  const saved = mkdtempSync(join(dir, `incomplete-${name}-`));
  for (const file of [image, side]) if (existsSync(file)) renameSync(file, join(saved, basename(file)));
  report(`incomplete ${name} saved in ${saved}, recapturing`);
  return true;
}
