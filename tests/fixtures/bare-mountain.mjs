// A made-up mountain as one tile of bare land, which the player's tests stand on (player/src/tile.rs).
// After a change of the format: node tests/fixtures/bare-mountain.mjs
import { writeFileSync } from "node:fs";

import { bareTile } from "../../pipeline/lib/bare-land.mjs";
import { tileBounds } from "../../pipeline/lib/quad-grid.mjs";

/** The tile's file: a cone in its middle, 1,500 m high and steeper than any soil holds. */
export function bareMountain() {
  const [x, y] = [18000, 12000], { west, south, east, north } = tileBounds(14, x, y);
  const at = (lon, lat) => ({ height: Math.max(0, 1500 * (1 - 2 * Math.hypot((lon - west) / (east - west) - 0.5, (lat - south) / (north - south) - 0.5))), water: 0 });
  return bareTile({ x, y, terrain: { at }, water: 0, skirt: 2.4 }).glb;
}

if (import.meta.main) writeFileSync(new URL("bare-mountain.glb", import.meta.url), bareMountain());
