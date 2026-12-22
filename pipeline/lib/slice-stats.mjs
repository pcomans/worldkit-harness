// The build's quarters' numbers (stats.json) and the unit heights are
// rounded to: what is left of the slice's old tile file (WHFM, deleted
// with its readers in PHP-218; the tiles are the world tree's,
// docs/TILES3D_FORMAT.md).

// Heights are rounded to this many units a metre: a tenth of a millimetre.
export const HEIGHT_UNITS = 10_000;

// What a cell's quarters are made of: per quarter and in all, triangles
// and vertices (per palette key too), the shortest ground edge, and how
// many ground triangles have their smallest angle in each band (degrees).
export function sliceStats(quarters) {
  const BANDS = [1, 5, 10, 20, 30, 61];
  const angles = BANDS.map(() => 0);
  let shortest = Infinity;
  const perQuarter = quarters.map((quarter) => {
    const keys = {};
    for (const t of quarter.triangles) keys[t.key] = (keys[t.key] ?? 0) + 1;
    const vertexKeys = {};
    const seen = new Map();
    for (const t of quarter.triangles) for (const v of t.corners) if (!seen.has(v)) seen.set(v, t.key);
    for (const key of seen.values()) vertexKeys[key] = (vertexKeys[key] ?? 0) + 1;
    for (const t of quarter.triangles.filter((u) => u.key !== "skirt")) {
      const p = t.corners.map((v) => [quarter.vertices[v].point[0] / 1000, quarter.vertices[v].height, quarter.vertices[v].point[1] / 1000]);
      const sides = [0, 1, 2].map((k) => Math.hypot(...p[k].map((value, a) => p[(k + 1) % 3][a] - value)));
      shortest = Math.min(shortest, ...sides);
      const [a, b, c] = sides.sort((x, y) => x - y);
      const smallest = (Math.acos(Math.min(1, Math.max(-1, (b * b + c * c - a * a) / (2 * b * c)))) * 180) / Math.PI;
      angles[BANDS.findIndex((band) => smallest < band)] += 1;
    }
    return { name: quarter.name, triangles: quarter.triangles.length, vertices: quarter.vertices.length, triangles_by_key: keys, vertices_by_first_key: vertexKeys };
  });
  return {
    quarters: perQuarter,
    triangles: perQuarter.reduce((sum, q) => sum + q.triangles, 0),
    vertices: perQuarter.reduce((sum, q) => sum + q.vertices, 0),
    shortest_edge_m: shortest,
    smallest_angles_deg: BANDS.map((band, k) => ({ below: band === 61 ? null : band, from: k === 0 ? 0 : BANDS[k - 1], triangles: angles[k] })),
  };
}
