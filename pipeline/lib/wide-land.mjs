// Land and sea as they are seen from high up: tiles of the levels above the coarsest one walks near (14), from heights
// that cover the Earth. An even grid of points, each the mean of what lies round it, and the sea is round like the land.
import { createPlanLattice, tileBounds, tileId } from "./quad-grid.mjs";
import { metresPerDegree, createProjection } from "./projection.mjs";
import { MATERIALS, tileStage } from "./tile-meshes.mjs";
import { tileGlb } from "./tiles3d-write.mjs";

/** Steps along a tile's side: 65,535, the file's own, in whole numbers. Of the highest levels few tiles fill the picture, and coasts and the Earth's round edge need more. */
export const stepsAt = (L) => (L > 9 ? 15 : 51);
/** How deep a level's skirts hang, metres: half as much again as what it leaves out (tileset.json's geometricError), within a world's heights. */
const skirtAt = (L) => Math.min(4000, (26_214.4 / 2 ** L) * 1.5);
const KEYS = { land: "bare_land", "sea:outside": "water" };

/** Tile (L, x, y), L below 14: { L, x, y, glb }. mean(lon, lat, size): mean-over.mjs, in the world's own heights; water: the sea's. */
export function wideTile({ L, x, y, mean, water }) {
  const { west, south, east, north } = tileBounds(L, x, y), middle = (south + north) / 2, N = stepsAt(L), size = (north - south) / N;
  const seen = new Map();
  const at = (i, j) => {
    const key = `${i},${j}`;
    if (!seen.has(key)) {
      const p = mean(west + ((east - west) * i) / N, Math.max(-90, Math.min(90, south + ((north - south) * j) / N)), size);
      seen.set(key, p.water ? { height: water, sea: true } : { height: p.height, sea: false });
    }
    return seen.get(key);
  };
  const projection = createProjection({ lon: (west + east) / 2, lat: middle }), rect = createPlanLattice(projection).rect(L, x, y);
  const [kx, ky] = metresPerDegree(middle), [dx, dy] = [((east - west) * kx) / N, ((north - south) * ky) / N];
  const vertices = [], slopes = [], triangles = [], along = (low, high, k) => Math.round(low + ((high - low) * k) / N);
  for (let j = 0; j <= N; j += 1) for (let i = 0; i <= N; i += 1) {
    vertices.push({ point: [along(rect[0], rect[2], i), along(rect[1], rect[3], j)], height: at(i, j).height });
    slopes.push([(at(i + 1, j).height - at(i - 1, j).height) / (2 * dx), (at(i, j + 1).height - at(i, j - 1).height) / (2 * dy)]);
  }
  const face = (...corners) => triangles.push({ key: corners.every(([i, j]) => at(i, j).sea) ? "sea:outside" : "land", corners: corners.map(([i, j]) => j * (N + 1) + i) });
  for (let j = 0; j < N; j += 1) for (let i = 0; i < N; i += 1) {
    const [a, b, c, d] = [[i, j], [i + 1, j], [i + 1, j + 1], [i, j + 1]], rise = (p, q) => Math.abs(at(...p).height - at(...q).height);
    // The shorter way across, so a ridge stays a ridge.
    if (rise(a, c) <= rise(b, d)) { face(a, b, c); face(a, c, d); } else { face(b, c, d); face(b, d, a); }
  }
  const used = new Set(triangles.map((t) => t.key)), palette = Object.entries(KEYS).filter(([key]) => used.has(key)).map(([key, material]) => ({ key, material }));
  const stage = tileStage({ vertices, triangles, palette, buildings: [], barriers: [], pieces: [], decks: [] }, { level: 18 - L, rect, skirt_m: skirtAt(L), name: tileId(L, x, y) });
  // Light falls by the slope of the land and not by the tile's own faces, so no line shows between two tiles.
  const slopeAt = new Map(vertices.map(({ point: [e, n] }, v) => [`${e / 1000},${(0 - n) / 1000}`, slopes[v]]));
  for (const part of stage.parts) {
    if (part.skirt || stage.palette[part.feature][0] !== "land") continue;
    for (let v = 0; v < part.positions.length; v += 3) {
      const [e, n] = slopeAt.get(`${part.positions[v]},${part.positions[v + 2]}`), long = Math.hypot(e, n, 1);
      part.normals.set([-e / long, 1 / long, n / long], v);
    }
  }
  return { L, x, y, glb: tileGlb(stage, { L, x, y, rectMm: rect, projection, materials: MATERIALS }) };
}
