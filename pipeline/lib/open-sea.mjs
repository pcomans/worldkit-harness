import { ClipType, combine, intersect } from "./booleans.mjs";
import { area, bounds, boundsOverlap } from "./geometry.mjs";
import { round3 } from "./util.mjs";

// How far beyond a piece of water its touch is looked for: the partition's
// millimetre rounding, and room for it.
const TOUCH_M = 0.01;

const grown = ({ min_x, min_y, max_x, max_y }, by) => ({ min_x: min_x - by, min_y: min_y - by, max_x: max_x + by, max_y: max_y + by });

// Whether a ring comes within TOUCH_M of a line of the outline.
function meets(polygon, edges) {
  const near = ([x, y], [[ax, ay], [bx, by]]) => {
    const [dx, dy] = [bx - ax, by - ay];
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1)));
    return Math.hypot(x - ax - t * dx, y - ay - t * dy) <= TOUCH_M;
  };
  return edges.some((edge) => polygon.some((ring) => ring.some((p, k) => near(p, edge) || edge.some((end) => near(end, [p, ring[(k + 1) % ring.length]])))));
}

/** What the build says of a dry pit: its size and a corner of it (one that is a mere line has no middle). */
export const dryPit = (pit) => `dry pit below the water level, joined to no water: ${round3(area([pit]))} m² at plan ${pit[0][0].map(round3).join(", ")} m`;

/** The shapes of the mapped water among a build's areas (map-layers.mjs). */
export const mappedWater = (areas) => areas.filter((entry) => entry.material === "area_water").map((entry) => entry.shape);

/**
 * The parts of a level's sea (far-levels.mjs levelSea, its bands' polygons)
 * that are water: those joined to the place's outline, where the open sea
 * lies, or lying on water the map holds. Ground dug below the water level
 * with neither (a garage ramp, a dock) is a dry pit, and stays land at the
 * survey. The outline is the whole place's, in a block's build too: where a
 * block is cut there is no sea. Returns { sea, pits }, a pit whole across the bands.
 */
export function openSea(polygons, outline, waterShapes) {
  // A piece is cut at the bands' lines: joined, it is judged once.
  const pieces = combine(ClipType.Union, polygons, []);
  const edges = outline.flat().flatMap((ring) => ring.map((p, k) => [p, ring[(k + 1) % ring.length]]))
    .map((edge) => ({ edge, box: bounds([[edge]]) }));
  const waters = waterShapes.map((shape) => ({ shape, box: bounds(shape) }));
  const pits = pieces.filter((piece) => {
    const box = grown(bounds([piece]), TOUCH_M);
    if (meets(piece, edges.filter((e) => boundsOverlap(e.box, box)).map((e) => e.edge))) return false;
    return !waters.some((w) => boundsOverlap(w.box, box) && area(intersect([piece], w.shape)) > 0);
  });
  if (!pits.length) return { sea: polygons, pits };
  const boxes = pits.map((pit) => ({ pit, box: bounds([pit]) }));
  // The bands' own polygons go on as they were made.
  const sea = polygons.filter((polygon) => {
    const box = bounds([polygon]);
    return !boxes.some((b) => boundsOverlap(b.box, box) && area(intersect([polygon], [b.pit])) > area([polygon]) / 2);
  });
  return { sea, pits };
}
