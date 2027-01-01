// Only whole T2 footprints can be a single sheet. At finer levels the
// enclosing cell is already required by the tree's whole-cell rule.
export function fullFootprint(L, x, y, built) {
  const n = 2 ** Math.max(0, 16 - L);
  const step = 2 ** Math.max(0, L - 16);
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
    if (!built(Math.floor(x / step) * n + i, Math.floor(y / step) * n + j)) return false;
  }
  return true;
}

// Called immediately after tileStage, which derives the double-sided skirts,
// normals and T0 water collider from these very triangles.
export function openWater(mesh, stage, water, rect) {
  if (!Number.isFinite(water) || mesh.openings?.length || mesh.triangles.length !== 2 ||
      stage.parts.length !== 2 || stage.parts[0].node !== "water" || !stage.parts[1].skirt ||
      stage.objects || stage.lights || stage.water_mask || stage.collision?.convex.length || stage.collision?.unseen) return false;
  const [w, s, e, n] = rect;
  // Four outside edges, each once in order around the rectangle, and
  // one diagonal traversed in both directions. Either split is coplanar.
  const corners = new Map([[w + "," + s, 0], [e + "," + s, 1], [e + "," + n, 2], [w + "," + n, 3]]);
  let sides = 0;
  for (const { key, corners: ids } of mesh.triangles) {
    if (key !== "sea:outside") return false;
    const ring = ids.map(i => {
      const v = mesh.vertices[i];
      return v.height === water ? corners.get(v.point.join(",")) : undefined;
    });
    for (let i = 0; i < 3; i++) {
      const a = ring[i], b = ring[(i + 1) % 3];
      if (a === undefined || b === undefined) return false;
      if ((a + 1) % 4 === b) sides |= 1 << a;
      else if ((a + 2) % 4 !== b) return false;
    }
  }
  return sides === 15;
}

// A level-14 subtree contains the whole footprint of each playable tile.
// x,y here are page-local coordinates, including in the east root. A tile with nothing finer is whole as it is.
function whole(page, d, x, y) {
  const finer = [0, 1, 2, 3].map((k) => [2 * x + (k & 1), 2 * y + (k >> 1)]).filter(([i, j]) => d < 2 && page.available(d + 1, i, j));
  return page.available(d, x, y) && (!finer.length || (finer.length === 4 && finer.every(([i, j]) => whole(page, d + 1, i, j))));
}
export function waterRecipe(page, d, x, y, world) {
  const height = world.water_level_m, skirt = world.level_skirt_m[4 - d], over = Math.max(0, d - 2);
  if (!Number.isFinite(height) || !(skirt > 0) || !whole(page, d - over, x >> over, y >> over))
    throw Error("Invalid open water at subtree depth " + [d, x, y]);
  return { height: Math.round(height * 10000) / 10000, skirt };
}
