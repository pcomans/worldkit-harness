// Rule d for authored buildings. Check both shipped forms, including vertical
// faces that vanish in a polygon union. Work in plan east/north and height.
import { bounds, clipLine, pointInMultiPolygon, pointInRing } from "./geometry.mjs";
import { openingCeilings } from "./passages.mjs";
import { tilePoint } from "./tile-meshes.mjs";

function cut(points, h, side) {
  const result = [];
  for (const [i, a] of points.entries()) {
    const b = points[(i + 1) % points.length];
    const inside = (a[2] - h) * side >= 0;
    if (inside) result.push(a);
    const endInside = (b[2] - h) * side >= 0;
    if (inside !== endInside) {
      const t = (h - a[2]) / (b[2] - a[2]);
      result.push([a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1]), h]);
    }
  }
  return result;
}

function faces(solid) {
  const vertices = solid.positions.map((p) => {
    const [x, h, z] = tilePoint(p);
    return [x, -z, h];
  });
  return solid.groups.flatMap((g) =>
    g.triangles.map((indices) => {
      const tri = indices.map((i) => vertices[i]);
      return { tri, box: bounds([[tri]]), low: Math.min(...tri.map((p) => p[2])), high: Math.max(...tri.map((p) => p[2])) };
    }),
  );
}

// A ray landing on a shared diagonal must belong to just one of its
// triangles. The usual inclusive polygon test would count both faces.
function ownsRay([x, y], tri) {
  let inside = false;
  for (let i = 0; i < 3; i++) {
    const [a, b] = tri[i];
    const [c, d] = tri[(i + 1) % 3];
    if (b > y !== d > y && x < a + ((c - a) * (y - b)) / (d - b)) inside = !inside;
  }
  return inside;
}

function blocked(triangles, ribbon, bottom, top) {
  const b = bounds(ribbon);
  // If no face crosses the corridor, a closed shell may still enclose
  // it entirely. Count oriented crossings above one point per component.
  const probes = ribbon.map((polygon) => ({ p: polygon[0][0], count: 0 }));
  for (const { tri, box, low, high } of triangles) {
    if (high <= bottom || box.max_x < b.min_x || box.min_x > b.max_x || box.max_y < b.min_y || box.min_y > b.max_y) continue;
    if (low < top) {
      const poly = cut(cut(tri, bottom, 1), top, -1).map(([x, y]) => [x, y]);
      if (
        poly.some((p) => pointInMultiPolygon(p, ribbon)) ||
        clipLine([...poly, poly[0]], ribbon).length ||
        probes.some(({ p }) => pointInRing(p, poly))
      )
        return true;
    }
    const [[x, y, z], [u, v, w], [i, j, k]] = tri;
    const det = (u - x) * (j - y) - (v - y) * (i - x);
    if (!det) continue;
    for (const probe of probes) {
      if (!ownsRay(probe.p, tri)) continue;
      const [dx, dy] = [probe.p[0] - x, probe.p[1] - y];
      const height = z + ((dx * (j - y) - dy * (i - x)) * (w - z) + (dy * (u - x) - dx * (v - y)) * (k - z)) / det;
      if (height > (bottom + top) / 2) probe.count += Math.sign(det);
    }
  }
  return probes.some((p) => p.count !== 0);
}

// Only these failures can defer a landmark. Invalid geometry must still stop the update.
export class PassageObstruction extends Error {}

// Authored openings must clear the entire corridor, without cutting into the model
// or limiting headroom to the height of the map box. A model has only near solids.
export function checkAuthoredOpening(key, solids, planned, ways, groundHeight) {
  const checks = openingCeilings(planned, ways, groundHeight, { top_m: Infinity, underside_m: null });
  checkBuildingClearance(key, solids, checks, solids.model ? ["near"] : ["near", "far"]);
  return checks;
}

/** forms: which of the building's solids are held to the passages. A form asked for and missing fails. */
export function checkBuildingClearance(key, solids, pieces, forms = ["near", "far"]) {
  for (const form of forms) {
    if (!solids[form]) throw new Error(key + ": no " + form + " form to check for clearance");
    const triangles = faces(solids[form]);
    for (const piece of pieces) {
      const where = key + " " + form + " form, passage " + piece.way + " piece " + piece.n;
      if (!piece.floor_m) throw new PassageObstruction(where + ": no ground to verify clearance");
      const [lo, hi] = piece.floor_m;
      if (blocked(triangles, piece.ribbon, lo, hi + piece.clearance_m)) {
        throw new PassageObstruction(where + ": solid blocks required clearance from " + lo + " to " + (hi + piece.clearance_m) + " m");
      }
    }
  }
}
