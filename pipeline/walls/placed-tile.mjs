// One tile with its fitted walls and ground, read back as a tile of the game
// and written to the land. Runs on a worker (tile-worker.mjs, placeWalls).
import { readTile } from "../lib/glb-read.mjs";
import { writeLand } from "../lib/land-tiles.mjs";
import { createProjection } from "../lib/projection.mjs";
import { sliceStats } from "../lib/slice-stats.mjs";
import { tileGlb, tileLinesMm } from "../lib/tiles3d-write.mjs";
import { checkedSurface } from "./ground.mjs";
import { checkGeometry, checkPiecesCollision, labels } from "./transfer/readback.mjs";
import { fitTile, openPlacement } from "./transfer/tiles.mjs";

export const openWalls = (shared) => {
  const placement = openPlacement(shared);
  return { ...placement, projection: createProjection(placement.origin) };
};

function readBack(row, edit, glb, projection) {
  const tile = readTile(glb, row), meshes = tile.meshes();
  checkGeometry(tile, meshes, edit, tileLinesMm(row.L, row.x, row.y, projection));
  const counts = labels(tile, meshes, edit.pieces);
  if (row.L === 18 && edit.pieces.length) checkPiecesCollision(meshes, tile.collision());
  return counts;
}

/** { pieces (their number; null: not in the plan),
 * counts (triangles by label), mesh (the partition's tile as it ships, given
 * its name and bounds), triangles (their counts, where its ground moved),
 * ground (the moved parts, with their positions before) }. */
export function placedTile(placement, { row, land, partition }) {
  const { stage: fitted, args, edit, originals, barriers } = fitTile(placement, row);
  const { L, x, y, rectMm } = args;
  const stage = writeLand(land, {
    opts: { L, x, y, rectMm }, stage: fitted,
    barriers: barriers.filter((b) => !placement.selected.has(b.researchKey)).map(({ researchKey, ...b }) => ({ source_key: researchKey, ...b })),
  });
  const mesh = partition ? checkedSurface(stage, partition) : null;
  const moved = edit?.ground.length > 0;
  let triangles = null;
  if (mesh && moved) {
    const [counted] = sliceStats([mesh]).quarters;
    triangles = { triangles: counted.triangles, vertices: counted.vertices, triangles_by_key: counted.triangles_by_key };
  }
  return {
    mesh, triangles,
    pieces: edit ? edit.pieces.length : null,
    counts: edit ? readBack(row, edit, tileGlb(stage, args), placement.projection) : null,
    ground: mesh && moved ? edit.ground.map(({ positions }, i) => ({ positions, before: originals[i] })) : null,
  };
}
