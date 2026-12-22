// Shared test helpers: temporary folders, the synthetic place with its
// terrain, the ground partition read as triangles, and geometry checks.

import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { area, clipToConvex, distanceToLine } from "../pipeline/lib/geometry.mjs";
import { CUT, OUTSIDE } from "../pipeline/lib/ground-partition.mjs";
import { placeBuildings } from "../pipeline/lib/derive-heights.mjs";
import { loadPlace, placeClip } from "../pipeline/lib/place.mjs";
import { createProjection } from "../pipeline/lib/projection.mjs";
import { tiledUnionArea } from "./area-check.mjs";
import { PLACE_PATH, planRingToLonLat } from "./fixtures/synthetic/place.mjs";
import { hill, writeTerrain } from "./fixtures/synthetic/terrain.mjs";
import { groundTriangles } from "./reader.mjs";

const temporaryDirs = [];
process.on("exit", () => {
  for (const dir of temporaryDirs) rmSync(dir, { recursive: true, force: true });
});

// The buildings a place draws (placeBuildings, from its place.osm): what
// its terrain request must hold whole (fetch-plan.mjs terrainRequest).
export function drawn(place) {
  const projection = createProjection(place.origin);
  return placeBuildings(place, projection, placeClip(place, projection, { round: true, validate: true }));
}

export function temporaryDir() {
  const dir = mkdtempSync(join(tmpdir(), "worldkit-test-"));
  temporaryDirs.push(dir);
  return dir;
}

// The synthetic place with its terrain written into `dir`. Options:
// elevation (plan metres -> metres or NO_DATA), tiled raster, extent (the
// raster's, default the synthetic one; tests/fixtures/slice-synthetic.mjs
// passes the real build's), clipPlan (a clip ring in plan metres), settings
// (place fields to override, e.g. chunk_size_m).
export function syntheticPlace(dir, { elevation = hill, tiled = false, extent, clipPlan, settings = {} } = {}) {
  const place = Object.assign(loadPlace(PLACE_PATH), settings);
  place.terrain = join(dir, "terrain.tif");
  writeTerrain(place.terrain, elevation, { tiled, ...(extent ? { extent } : {}) });
  if (clipPlan) place.clip_polygon = planRingToLonLat(clipPlan);
  return place;
}

// A ground partition's chunk (ground-partition.mjs) as the reader's
// triangles, each with its owner id, heights all 0.
export function partitionChunkTriangles(chunk, gridM) {
  const n = Math.round(Math.sqrt(chunk.owner.length));
  const ground = {
    n,
    heights: new Float32Array((n + 3) ** 2),
    owner: [...chunk.owner].map((code) => (code === OUTSIDE ? 0xffff : code === CUT ? 0xfffe : code)),
    cuts: chunk.cuts.map(({ triangles }) => triangles.map(({ owner, corners }) => ({ palette: owner, corners }))),
  };
  return groundTriangles(ground, chunk.x, chunk.z, gridM).map((triangle) => ({ ...triangle, id: chunk.owners[triangle.palette] }));
}

// A ground partition's triangles in plan metres [[east, north] × 3], by
// owner id: Map(id -> triangles).
export function partitionTriangles({ chunks }, gridM) {
  const byId = new Map();
  for (const chunk of chunks.values()) {
    for (const { id, mm } of partitionChunkTriangles(chunk, gridM)) {
      if (!byId.has(id)) byId.set(id, []);
      byId.get(id).push(mm.map((point) => point.map((value) => value / 1000)));
    }
  }
  return byId;
}

// Linear interpolation of one ground-profile edge at fraction t of its length.
export function profileAt(edge, t) {
  const [sx, , sz] = edge[0];
  const [ex, , ez] = edge.at(-1);
  const length = Math.hypot(ex - sx, ez - sz);
  const target = t * length;
  for (let index = 1; index < edge.length; index += 1) {
    const d0 = Math.hypot(edge[index - 1][0] - sx, edge[index - 1][2] - sz);
    const d1 = Math.hypot(edge[index][0] - sx, edge[index][2] - sz);
    if (target <= d1 || index === edge.length - 1) {
      const f = d1 > d0 ? Math.min(1, Math.max(0, (target - d0) / (d1 - d0))) : 0;
      return {
        x: sx + (ex - sx) * t,
        z: sz + (ez - sz) * t,
        y: edge[index - 1][1] + f * (edge[index][1] - edge[index - 1][1]),
      };
    }
  }
  throw new Error("unreachable");
}

// The part of a multipolygon inside a convex window (a counter-clockwise
// ring), without a polygon library: each ring clipped to the window
// (Sutherland–Hodgman). A ring may then run along the window's edges twice,
// which keeps its area right and adds only edges on the window to its
// outline.
export function inConvex(multiPolygon, window) {
  return multiPolygon
    .map((polygon) => polygon.map((ring) => clipToConvex(ring, window)).filter((ring) => ring.length >= 3))
    .filter((polygon, index) => polygon.length > 0 && clipToConvex(multiPolygon[index][0], window).length >= 3);
}

// The area each layer shows by precedence ([{ id, parts }], first wins)
// inside `clip`, without a polygon library: with U_k the parts of the first
// k layers, layer k shows m(U_k ∩ clip) − m(U_k−1 ∩ clip), and m(X ∩ clip) =
// m(X) + m(clip) − m(X ∪ clip) (tiledUnionArea). Returns Map(id -> m²).
export function shownAreas(layers, clip) {
  const clipArea = tiledUnionArea([clip]);
  const inClip = (parts) => (parts.length === 0 ? 0 : tiledUnionArea(parts) + clipArea - tiledUnionArea([...parts, clip]));
  const shown = new Map();
  let below = [];
  let previous = 0;
  for (const layer of layers) {
    below = [...below, ...layer.parts];
    const covered = inClip(below);
    shown.set(layer.id, covered - previous);
    previous = covered;
  }
  shown.set("terrain", clipArea - previous);
  return shown;
}

// The length of a multipolygon's rings.
export const outlineLength = (shape) => shape.flat().reduce((sum, ring) => sum + ring.reduce((length, point, index) => length + Math.hypot(...[0, 1].map((axis) => point[axis] - ring[(index + 1) % ring.length][axis])), 0), 0);

const key = (point) => `${point[0]},${point[1]}`;

// Checks that triangles tile `shape`: each directed edge used once, every
// edge used by one triangle lying on the shape's outline, and the plan area
// equal to the shape's. Returns the boundary vertices for seam checks.
export function assertTiles(triangles, shape, label) {
  const outline = shape.flatMap((polygon) => polygon.map((ring) => [...ring, ring[0]]));
  const directed = new Set();
  const undirected = new Map();
  let total = 0;
  for (const [a, b, c] of triangles) {
    const doubled = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
    assert.ok(doubled > 0, `${label}: triangle ${key(a)} ${key(b)} ${key(c)} is not counter-clockwise from above`);
    total += doubled / 2;
    for (const [p, q] of [[a, b], [b, c], [c, a]]) {
      const forward = `${key(p)}>${key(q)}`;
      assert.ok(!directed.has(forward), `${label}: edge ${forward} is used twice in one direction (an overlap)`);
      directed.add(forward);
      const pair = [key(p), key(q)].sort().join("|");
      const entry = undirected.get(pair) ?? { p, q, count: 0 };
      entry.count += 1;
      undirected.set(pair, entry);
    }
  }
  const boundary = new Map();
  for (const { p, q, count } of undirected.values()) {
    if (count === 2) continue;
    const middle = [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2];
    const off = Math.min(...outline.map((ring) => distanceToLine(middle, ring)));
    assert.ok(off <= 0.001, `${label}: open edge ${key(p)}–${key(q)} lies ${off} m inside the place (a crack or T-junction)`);
    boundary.set(key(p), p);
    boundary.set(key(q), q);
  }
  const perimeter = outline.reduce((sum, ring) => sum + ring.slice(1).reduce((length, point, index) => length + Math.hypot(point[0] - ring[index][0], point[1] - ring[index][1]), 0), 0);
  assert.ok(Math.abs(total - area(shape)) <= perimeter * 0.0005, `${label}: covers ${total} m², the place has ${area(shape)} m²`);
  return [...boundary.values()];
}
