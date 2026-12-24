// Keep first-measurement setup out of the readers shared by the terrain solvers.
import { lstatSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { member } from "./file-inventory.mjs";
import { validatePlace } from "./place.mjs";
import { prettyJson } from "./util.mjs";
import { FRAME_FORMAT, loadWorldTree } from "./world-tree.mjs";

export const selectionFrame = (place, origin) => ({ format: FRAME_FORMAT, version: 1, place, origin });

// A measurement can start an empty, standalone tree beside the recipe.
// A pinned placePath can be in the cache. Only the original recipe locates
// the writable directory. Never infer a missing frame for existing data.
export function measurementRoot({ recipe, placePath, place, world = place.world }) {
  const root = typeof world === "string" && world ? resolve(world) : null;
  const local = root && !process.env.WK_WORLD_ROOT && dirname(root) === dirname(resolve(recipe)) && basename(root) !== "data";
  // Only a local output may be absent. All input files still have to exist.
  const inputs = local && place.world === root ? { ...place, world: undefined } : place;
  validatePlace(inputs, { path: placePath });
  if (!root) throw Error(`${placePath} has no world tree (its "world"), and no --world was given: the measurements are written into the tree`);
  if (!local) return root;
  const stat = lstatSync(root, { throwIfNoEntry: false });
  if (stat && (!stat.isDirectory() || readdirSync(root).length)) return root;
  const selection = member(root, "selections/" + place.id);
  mkdirSync(selection, { recursive: true });
  const frame = join(selection, "frame.json");
  writeFileSync(frame, prettyJson(selectionFrame(place.id, place.origin)), { flag: "wx" });
  console.log(`Initialized ${frame}`);
  return root;
}

// Show the recipe's exact frame when a measurement cannot open its output.
export function measurementTree(root, { origin, placeId, placeCells }) {
  try {
    return loadWorldTree(root, { origin, placeId, placeCells });
  } catch (cause) {
    if (!cause.message.includes("frame.json")) throw cause;
    const expected = JSON.stringify(selectionFrame(placeId, origin));
    throw new Error(`${cause.message} (expected selection frame ${expected})`, { cause });
  }
}
