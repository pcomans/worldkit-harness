import { tileAt, tileId } from "../lib/quad-grid.mjs";
import { readBuildCollision } from "../lib/drive-routes.mjs";
import { solidsOnStairs } from "../lib/stairs.mjs";

/** The flights something solid blocks (docs/GRADING.md, solid_on_stairs), read off the tiles just written: { blockedItems }. */
export function checkStairs({ site: { out, projection }, layers: { features }, plans: { stairs } }) {
  if (!stairs.length) return { blockedItems: [] };
  const tiles = new Set(stairs.flatMap((stair) => stair.bays.flat()).flatMap((p) => {
    const { x, y } = tileAt(18, ...projection.toLonLat(p));
    // A building is whole in one tile, and may reach into the next.
    return [-1, 0, 1].flatMap((i) => [-1, 0, 1].map((j) => tileId(18, x + i, y + j)));
  }));
  const lineOf = new Map(features.filter((f) => f.line).map((f) => [f.source_key, f.line]));
  return { blockedItems: solidsOnStairs(stairs, readBuildCollision(out, projection, { tiles, ground: false })).map(({ way, at, over_m, area_m2 }) => ({
    id: `solid_on_stairs:${way}`, kind: "solid_on_stairs", at, line: lineOf.get(way), way,
    did: `built the flight, and something solid on or low over ${area_m2} m² of its treads`, size_m: over_m, size: "how much of the 2 m a walker needs over a tread is taken", area_m2 })) };
}
