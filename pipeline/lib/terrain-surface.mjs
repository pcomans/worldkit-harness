// The ground surface every output is built on.
//
// The terrain is a regular plan grid of spacing `gridM`. Grid vertex (i, j) at
// plan (i·g, j·g) takes the raster elevation there, rounded to the millimetre.
// Each grid cell is split into two triangles by its south-west → north-east
// diagonal, so the surface is piecewise linear and continuous. The ground
// tiling (ground-partition.mjs), draped lines and building ground profiles
// all evaluate this one function, so a foundation built from a ground profile
// meets exactly the ground the player walks on.

import { invariant, round3 } from "./util.mjs";

export function createTerrainSurface({ raster, projection, gridM }) {
  invariant(Number.isFinite(gridM) && gridM > 0, "Terrain grid spacing must be positive");
  // Raster elevation at grid vertex (i, j), rounded; null where the raster
  // has no data. Sampled afresh on every call, never cached: a sample costs
  // about as much as a cache lookup did, and a cache of the place's
  // vertices grew with its area (a V8 Map of them capped the place near
  // 16 km² at a 1 m grid).
  function vertexElevation(i, j) {
    const elevation = raster.sampleLonLat(...projection.toLonLat([i * gridM, j * gridM]));
    return elevation == null ? null : round3(elevation);
  }
  // A missing vertex stops the reading; the error carries the spot
  // (noTerrain: { east, north, lon, lat }) for a caller to name what read it.
  const vertex = (i, j) => {
    const elevation = vertexElevation(i, j);
    if (elevation == null) {
      const [lon, lat] = projection.toLonLat([i * gridM, j * gridM]);
      throw Object.assign(new Error(`Terrain raster has no data at grid vertex east ${i * gridM}, north ${j * gridM} (lon ${lon.toFixed(7)}, lat ${lat.toFixed(7)})`), { noTerrain: { east: i * gridM, north: j * gridM, lon, lat } });
    }
    return elevation;
  };
  // The raster's extent in the plan, [west, south, east, north] metres
  // (its outer pixel edges), or null where the raster gives none.
  const extent = raster.corner && raster.size && raster.pixelSize
    ? [...projection.toPlan([raster.corner[0], raster.corner[1] - raster.size[1] * raster.pixelSize[1]]), ...projection.toPlan([raster.corner[0] + raster.size[0] * raster.pixelSize[0], raster.corner[1]])]
    : null;

  // Elevation of the triangulated grid surface at plan point (east, north).
  function elevationAt(east, north) {
    const u = east / gridM;
    const v = north / gridM;
    const i = Math.floor(u);
    const j = Math.floor(v);
    const fx = u - i;
    const fy = v - j;
    const z00 = vertex(i, j);
    const z11 = vertex(i + 1, j + 1);
    if (fx >= fy) {
      const z10 = vertex(i + 1, j);
      return z00 + fx * (z10 - z00) + fy * (z11 - z10);
    }
    const z01 = vertex(i, j + 1);
    return z00 + fy * (z01 - z00) + fx * (z11 - z01);
  }

  // Fractions t in (0, 1) where segment a→b crosses a terrain triangle edge:
  // grid lines east = k·g, north = k·g and diagonals east − north = k·g.
  function edgeCrossings(a, b) {
    const fractions = [];
    const family = (fa, fb) => {
      if (fa === fb) return;
      const low = Math.min(fa, fb);
      const high = Math.max(fa, fb);
      for (let k = Math.floor(low) + 1; k < high; k += 1) {
        const t = (k - fa) / (fb - fa);
        if (t > 0 && t < 1) fractions.push(t);
      }
    };
    family(a[0] / gridM, b[0] / gridM);
    family(a[1] / gridM, b[1] / gridM);
    family((a[0] - a[1]) / gridM, (b[0] - b[1]) / gridM);
    return fractions.sort((x, y) => x - y);
  }

  // Ground samples along segment a→b (millimetre plan points): a, every
  // terrain-edge crossing, b, as world [x, y, z]. Between consecutive samples
  // the ground is one plane, so interpolating them is exact. Rounding can pull
  // a crossing back onto, or behind, its neighbour: only samples at least
  // 1 mm on from the previous one and short of the end are kept.
  function profileAlong(a, b) {
    const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const points = [a];
    let along = 0;
    for (const t of edgeCrossings(a, b)) {
      const point = [round3(a[0] + (b[0] - a[0]) * t), round3(a[1] + (b[1] - a[1]) * t)];
      const distance = Math.hypot(point[0] - a[0], point[1] - a[1]);
      if (distance - along >= 0.001 && length - distance >= 0.001) {
        points.push(point);
        along = distance;
      }
    }
    points.push(b);
    return points.map(([east, north]) => [east, round3(elevationAt(east, north)), round3(-north)]);
  }

  // A plan polyline draped on the ground: its points rounded to the
  // millimetre, with a sample at every terrain-edge crossing.
  function drapeLine(line) {
    const points = line.map(([east, north]) => [round3(east), round3(north)])
      .filter((point, index, all) => index === 0 || point[0] !== all[index - 1][0] || point[1] !== all[index - 1][1]);
    invariant(points.length >= 2, "Line collapses to a point");
    const draped = [];
    for (let index = 1; index < points.length; index += 1) {
      draped.push(...profileAlong(points[index - 1], points[index]).slice(index === 1 ? 0 : 1));
    }
    return draped;
  }

  // What another thread makes the same heights from (shared-surface.mjs).
  const shared = raster.shared && { kind: "survey", terrain: raster.shared, origin: projection.origin, gridM };
  return { gridM, extent, shared, vertexElevation, elevationAt, edgeCrossings, profileAlong, drapeLine };
}
