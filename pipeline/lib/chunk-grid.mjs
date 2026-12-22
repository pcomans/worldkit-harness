// The chunk grid (CHUNK_FORMAT.md, Chunk grid): square chunks of `size`
// metres. Chunk (x, z) covers world x in [x·S, (x+1)·S) and z in
// [z·S, (z+1)·S); in plan coordinates north = −z.

import { intersect } from "./booleans.mjs";
import { area, bounds, rectangle } from "./geometry.mjs";
import { invariant } from "./util.mjs";

export function chunkId(x, z) {
  return `x_${x}__z_${z}`;
}

export function createChunkGrid(size) {
  const header = (x, z) => ({
    id: chunkId(x, z), x, z, bounds: { min_x: x * size, min_z: z * size, max_x: (x + 1) * size, max_z: (z + 1) * size },
  });
  // The chunk's square as a plan multipolygon.
  const rect = (x, z) => rectangle(x * size, -(z + 1) * size, (x + 1) * size, -z * size);
  // Chunks whose squares overlap plan bounds { min_x, min_y, max_x, max_y }.
  const covering = (planBounds) => {
    const chunks = [];
    for (let x = Math.floor(planBounds.min_x / size); x <= Math.floor(planBounds.max_x / size); x += 1) {
      for (let z = Math.floor(-planBounds.max_y / size); z <= Math.floor(-planBounds.min_y / size); z += 1) chunks.push({ x, z });
    }
    return chunks;
  };
  return {
    size,
    header,
    rect,
    covering,
    // The chunk holding a plan point.
    ofPoint: ([east, north]) => ({ x: Math.floor(east / size), z: Math.floor(-north / size) }),
    // Plan geometry split into per-chunk pieces with area: [{ x, z, piece }],
    // checked to add up to the whole (checkSplitArea).
    split(multiPolygon) {
      if (multiPolygon.length === 0) return [];
      const pieces = covering(bounds(multiPolygon))
        .map(({ x, z }) => ({ x, z, piece: intersect(multiPolygon, rect(x, z)) }))
        .filter(({ piece }) => piece.length > 0);
      checkSplitArea(multiPolygon, pieces);
      return pieces;
    },
  };
}

// The pieces' areas add up to the whole's within 1e-6 of it (and 1 mm²):
// Clipper's rounding moves each crossing by a few 2⁻³⁶ m units, far
// inside that, while a lost or doubled piece is a whole chunk's share.
export function checkSplitArea(multiPolygon, pieces) {
  const [whole, parts] = [area(multiPolygon), pieces.reduce((sum, { piece }) => sum + area(piece), 0)];
  invariant(Math.abs(parts - whole) <= 1e-6 * whole + 1e-6, `Chunk split does not add up: pieces ${parts} m², whole ${whole} m²`);
}
