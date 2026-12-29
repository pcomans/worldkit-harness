// The rock the map names in a build (natural=bare_rock, scree): where it lies
// open to the sky, and its measured shape there (docs/GRADING.md, Mapped rock).
// rock-grid.mjs reads the shape, rock-mesh.mjs puts it in the ground.

import { bounds, boundsOverlap } from "./geometry.mjs";
import { ClipType, combine, difference, intersect } from "./booleans.mjs";
import { gridAt } from "./rock-grid.mjs";
import { BoxIndex } from "./way-geometry.mjs";

/** The rock's edge keeps the height of the ground round it, and the measured shape is whole this far in. */
export const EASE_M = 0.6;
// The outline's own corners, rounded to the millimetre, count as on it.
const EDGE_M = 0.02;
// The outlines' edges are held by rows this high.
const ROW_M = 5;

/** Rock the map names. A breakwater is made of boulders, which the player lays (player/src/rocks.rs). */
export const isNaturalRock = ({ material, feature }) => material === "area_rock" && ["bare_rock", "scree"].includes(feature.tags.natural);

/** Each natural rock's part that is ground: [{ area, open }]. areas: in the ground's order, the first on top; over: what lies on top of them all. */
export function openRock({ areas, over, clip }) {
  const boxes = areas.map(({ shape }) => bounds(shape));
  const top = over.map((polygon) => ({ polygon, box: bounds([polygon]) }));
  return areas.flatMap((area, k) => {
    if (!isNaturalRock(area)) return [];
    const above = [...top.filter(({ box }) => boundsOverlap(box, boxes[k])).map(({ polygon }) => polygon),
      ...areas.slice(0, k).filter((other, m) => !isNaturalRock(other) && boundsOverlap(boxes[m], boxes[k])).flatMap(({ shape }) => shape)];
    const open = intersect(area.shape, clip);
    return [{ area, open: above.length && open.length ? difference(open, above) : open }];
  }).filter(({ open }) => open.length);
}

/**
 * The rock as rock-mesh.mjs asks for it. open: openRock's; grids: each one's
 * rockGrid, in the same order; moved(x, y): how far the graded ground lies
 * over the survey there.
 */
export function mappedRock({ open, grids, moved }) {
  const rings = open.length ? combine(ClipType.Union, open.flatMap((o) => o.open), []).flat() : [];
  const edges = new BoxIndex(), whole = new BoxIndex(), rows = new Map();
  for (const ring of rings) ring.forEach((a, k) => {
    const b = ring[(k + 1) % ring.length];
    edges.add([Math.min(a[0], b[0]) - EASE_M, Math.min(a[1], b[1]) - EASE_M, Math.max(a[0], b[0]) + EASE_M, Math.max(a[1], b[1]) + EASE_M], [a, b]);
    for (let row = Math.floor(Math.min(a[1], b[1]) / ROW_M); row <= Math.floor(Math.max(a[1], b[1]) / ROW_M); row += 1) {
      if (!rows.has(row)) rows.set(row, []);
      rows.get(row).push([a, b]);
    }
  });
  const rocks = open.map(({ area, open: shape }, k) => {
    const grid = grids[k], box = bounds(shape);
    // Scree is loose stones, however flat it lies.
    const rock = { key: `area:${area.feature.source_key}`, grid, mixed: area.feature.tags.natural === "bare_rock" };
    whole.add([box.min_x, box.min_y, box.max_x, box.max_y], rock);
    return rock;
  });
  const keys = new Map(rocks.map(({ key, mixed }) => [key, mixed]));
  const toEdge = (x, y) => {
    let best = EASE_M;
    for (const [a, b] of edges.near([x, y, x, y])) {
      const [dx, dy] = [b[0] - a[0], b[1] - a[1]], t = Math.min(1, Math.max(0, ((x - a[0]) * dx + (y - a[1]) * dy) / (dx * dx + dy * dy || 1)));
      best = Math.min(best, Math.hypot(a[0] + t * dx - x, a[1] + t * dy - y));
    }
    return best;
  };
  const at = (x, y) => whole.near([x, y, x, y]);
  return {
    rocks,
    /** Rock that earth may lie between. */
    isMixed: (key) => keys.get(key) === true,
    near: ([west, south, east, north]) => whole.near([west / 1000, south / 1000, east / 1000, north / 1000]).length > 0,
    // Whole mm in, as the mesh has them.
    weight(X, Y) {
      const [x, y] = [X / 1000, Y / 1000];
      if (!inside(rows.get(Math.floor(y / ROW_M)) ?? [], x, y)) return 0;
      const t = toEdge(x, y) / EASE_M;
      return t * EASE_M < EDGE_M ? 0 : t * t * (3 - 2 * t);
    },
    height(X, Y, was) {
      const [x, y] = [X / 1000, Y / 1000];
      for (const { grid } of at(x, y)) {
        const z = gridAt(grid, grid.z, x, y);
        if (!Number.isNaN(z)) return was + gridAt(grid, grid.sure, x, y) * (z + moved(x, y) - was);
      }
      return was; // the survey holds nothing here: the ground stays as it was
    },
    rocky(X, Y) {
      const [x, y] = [X / 1000, Y / 1000];
      // Two rocks' grids read the same survey at the same points.
      for (const { grid } of at(x, y)) {
        const v = gridAt(grid, grid.rocky, x, y);
        if (!Number.isNaN(v)) return v;
      }
      return 1;
    },
  };
}

// Even and odd crossings over the rings' edges in the point's row: a hole's ring takes its inside out.
function inside(edges, x, y) {
  let odd = false;
  for (const [a, b] of edges) {
    if (a[1] > y !== b[1] > y && x < ((b[0] - a[0]) * (y - a[1])) / (b[1] - a[1]) + a[0]) odd = !odd;
  }
  return odd;
}
