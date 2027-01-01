// The tiles a build wrote, by their files (docs/TILES3D_FORMAT.md, Files).

import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";

import { tileOfUri } from "./quad-grid.mjs";

const list = (dir) => (existsSync(dir) ? readdirSync(dir) : []);

/** The roots' folders in a world tree's folder: the hemispheres', then the widened bands', each named by its tile. */
function roots(dir) {
  const bands = list(dir).filter((name) => /^\d+$/u.test(name)).flatMap((L) => list(join(dir, L)).flatMap((x) => list(join(dir, L, x)).map((y) => `${L}/${x}/${y}`)));
  return ["w", "e", ...bands];
}

/** The tiles with a file at grid level L in the world tree in `dir`: [{ L, x, y, path }]. Refused: a file there that is no tile's. */
export function tileFiles(dir, L) {
  const tiles = [];
  for (const root of roots(dir)) for (const level of list(join(dir, root, "t"))) for (const ix of list(join(dir, root, "t", level))) for (const file of list(join(dir, root, "t", level, ix))) {
    const uri = `${root}/t/${level}/${ix}/${file}`, tile = tileOfUri(uri);
    if (!tile) throw new Error(`${join(dir, uri)}: not a tile's file (<root>/t/<level>/<x>/<y>.glb)`);
    if (tile.L === L) tiles.push({ ...tile, path: join(dir, uri) });
  }
  return tiles;
}
