import { intersect } from "../lib/booleans.mjs";
import { belowGround } from "../lib/classify.mjs";
import { pieceMesh } from "../lib/pieces.mjs";
import { round3 } from "../lib/util.mjs";

// The same clear footprint bounds both the canopy and the pavement.
// The partition rounds the corners to millimetres.
const FRONT = 0.6, BACK = 0.4, HALF_WIDTH = 1.3, CUT_HALF_WIDTH = 1.02;
const SNAP = 0.002;

// The mapped straight flight stops where the covered continuation begins.
// Coordinates along it run from the sidewalk toward the buried landing.
export function planEntrances({ features, inPlace, height, roads, buildings, openings }) {
  const points = new Map(),
    flights = new Map();
  function collect(map, key, feature) {
    if (!map.has(key)) map.set(key, []);
    map.get(key).push(feature);
  }
  for (const f of features) {
    const t = f.tags;
    if (f.point && t.railway === "subway_entrance") collect(points, String(f.point), f);
    if (t.highway === "steps" && f.line?.length && !belowGround(t)) collect(flights, String(f.line[0]), f);
  }
  const wells = [];
  for (const [key, nodes] of points) {
    const node = nodes[0],
      ways = flights.get(key);
    if (nodes.length !== 1 || ways?.length !== 1 || node.tags.level !== "0" || node.tags.highway === "elevator") continue;
    const [{ line, tags, source_key: id }] = ways;
    if (
      line.length !== 2 ||
      tags.incline !== "down" ||
      tags.conveying !== "reversible" ||
      tags.level?.split(";").sort().join(";") !== "-1;0" ||
      tags.bridge
    )
      continue;
    const [a, b] = line,
      dx = b[0] - a[0],
      dy = b[1] - a[1],
      length = Math.hypot(dx, dy);
    if (length < 6 || length > 18) continue;
    const n = [dx / length, dy / length],
      d = [-n[1], n[0]];
    const at = (s, u) => [a[0] + s * n[0] + u * d[0], a[1] + s * n[1] + u * d[1]];
    const rectangle = (start, end, w) => [[at(start, -w), at(end, -w), at(end, w), at(start, w)]];
    const footprint = rectangle(-FRONT, length + BACK, HALF_WIDTH);
    if (!footprint[0].every(inPlace)) continue;
    const overlaps = (shape) => shape.length && intersect([footprint], shape).length > 0;
    if (
      roads.some((r) => r.road_class === "vehicle" && r.parts.some(overlaps)) ||
      buildings.some((b) => overlaps(b.drawn)) ||
      openings.some((o) => overlaps([o.polygon])) ||
      wells.some((w) => overlaps([w.footprint]))
    )
      continue;
    const top = height(...a);
    if (!Number.isFinite(top)) throw Error(id + ": missing entrance elevations");
    // Keep the rounded return outside the cut. The well carries its own
    // guard rails even where the barrier pass trims the mapped wall.
    const wall = features.find((f) => {
      if (belowGround(f.tags) || f.tags.barrier !== "retaining_wall" || !f.line?.length) return false;
      const local = f.line.map(([x, y]) => [x - a[0], y - a[1]]).map(([x, y]) => [x * n[0] + y * n[1], x * d[0] + y * d[1]]);
      return (
        [-1, 1].every((sign) => local.some(([s, u]) => Math.abs(s) < 1 && sign * u > 1.3 && sign * u < 2.5)) &&
        local.some(([s, u]) => Math.abs(s - length) < 1 && Math.abs(u) < 1)
      );
    });
    const runLength = wall ? length - 0.9 : length;
    // One generic flight scaled to the mapped opening. Terrain only
    // seats the threshold and the outer lining, never the treads.
    const depth = Math.min(4.5, runLength * 0.42);
    const opening = { id: "opening:subway:" + id, polygon: rectangle(0, runLength, CUT_HALF_WIDTH) };
    const rim = [];
    const samples = Math.ceil(runLength / 0.25);
    for (let i = 0; i <= samples; i++) {
      const s = runLength * i / samples;
      for (const u of [-CUT_HALF_WIDTH, CUT_HALF_WIDTH]) rim.push(height(...at(s, u)));
    }
    for (let i = -4; i <= 4; i++) rim.push(height(...at(runLength, i / 4)));
    if (!rim.every(Number.isFinite)) throw Error(id + ": missing elevations around entrance");
    const rise = Math.max(top, ...rim) - top;
    // A closed well needs room for a guard and a roof above the rim.
    if (rise > 0.6) continue;
    const bottom = Math.min(-depth, Math.min(...rim) - top) - 0.35;
    const report = {
      entrance: node.source_key,
      way: id,
      depth_m: round3(depth),
      inferred_depth: true,
      ...(wall && { retaining_wall: wall.source_key }),
      invented: "closed escalator, landing, rails, canopy and pavement",
    };
    const pavement = { id: "road:apron:" + id, polygon: footprint };
    const blend = { origin: a, n, d, top, runLength, rear: length + BACK };
    wells.push({ opening, report, footprint, pavement, blend,
      solids: wellSolids({ at, length: runLength, top, depth, rise, bottom }) });
  }
  return wells;
}

// Work on the shared vertices before checking and writing the ground.
// Distances in the flight frame give the same result on either side of
// a tile boundary. Leave the outer edge at its original elevation.
export function blendEntrances(mesh, entrances) {
  if (!entrances.length) return;
  // Keep an independent partition boundary until triangulation. Merging
  // into the pedestrian layer earlier would let a lip triangle extend
  // across an entire intersecting sidewalk.
  for (const triangle of mesh.triangles) {
    if (triangle.key.startsWith("road:apron:")) triangle.key = "road:pedestrian";
  }
  for (const { blend: { origin, n, d, top, runLength, rear } } of entrances) {
    for (const vertex of mesh.vertices) {
      const x = vertex.point[0] / 1000 - origin[0], y = vertex.point[1] / 1000 - origin[1];
      const s = x * n[0] + y * n[1], u = Math.abs(x * d[0] + y * d[1]);
      if (s <= -FRONT + SNAP || s >= rear - SNAP || u >= HALF_WIDTH - SNAP) continue;
      const t = Math.max(0, -s / FRONT, (s - runLength) / (rear - runLength),
        (u - CUT_HALF_WIDTH) / (HALF_WIDTH - CUT_HALF_WIDTH));
      // Keep the millimetre-rounded lip flush, even on a steep survey dip.
      if (s >= -SNAP && s <= runLength + SNAP && u <= CUT_HALF_WIDTH + SNAP) vertex.height = top;
      else vertex.height = top + (vertex.height - top) * t;
    }
  }
}

function wellSolids({ at, length: L, top, depth, rise, bottom }) {
  const solids = [];
  function extrude(lo, hi, outline, colour) {
    // Face depth runs to the right in world [east, south] coordinates.
    const world = s => {
      const [east, north] = at(s, hi);
      return [east, -north];
    };
    const face = { from: world(0), to: world(L), outline: outline.map(([s, z]) => [s, top + z]), depth: hi - lo };
    solids.push(pieceMesh({ solids: [{ face, colour }] }));
  }
  function box(a, b, lo, hi, bottom, cap, colour) {
    extrude(
      lo,
      hi,
      [
        [a, bottom],
        [b, bottom],
        [b, cap],
        [a, cap],
      ],
      colour,
    );
  }
  const steel = "#5e6a70",
    trim = "#313c41",
    stone = "#b2b0a5",
    light = "#dadcd5";
  const steps = Math.ceil(depth / 0.18),
    run = L - 1.5;
  const profile = [
    // Cover rounding at the seam, then turn down steeply so the steel
    // stays under the pavement even where the sidewalk drops away.
    [-0.02, -0.08],
    [0, 0],
    [0.6, 0],
  ];
  for (let i = 1; i <= steps; i++) {
    const s = 0.6 + (run * (i - 1)) / steps;
    profile.push([s, (-depth * i) / steps], [s + run / steps, (-depth * i) / steps]);
  }
  profile.pop();
  profile.push([L - 0.12, -depth], [L - 0.12, -depth - 0.3], [-0.02, -depth - 0.3]);
  extrude(-0.85, 0.85, profile, steel);
  const curb = rise + 0.15;
  const guard = rise + 1.03;
  box(L - 0.12, L + 0.15, -1.12, 1.12, bottom, guard, trim);
  for (const sign of [-1, 1]) {
    const side = (u, v) => (sign < 0 ? [-v, -u] : [u, v]);
    box(-0.18, L - 0.12, ...side(0.85, 1.12), bottom, curb, stone);
    box(-0.18, L, ...side(0.88, 1.08), curb, curb + 0.08, trim);
    extrude(
      ...side(0.72, 0.83),
      [
        [0, 0.81],
        [0.6, 0.81],
        [L - 0.9, 0.81 - depth],
        [L - 0.9, 0.94 - depth],
        [0.6, 0.94],
        [0, 0.94],
      ],
      trim,
    );
    // Side guards span the canopy columns. The lower, sloping rails
    // follow the treads instead of the sidewalk.
    for (const z of [guard - 0.4, guard]) box(0, L - 0.12, ...side(0.94, 1.02), z - 0.07, z, trim);
    const bays = Math.ceil((L - 0.25) / 1.6);
    for (let i = 0; i <= bays; i++) {
      const s = (L - 0.25) * i / bays;
      box(s, s + 0.06, ...side(0.95, 1.01), curb + 0.08, guard, steel);
    }
    for (const s of [0.4, L - 0.65]) box(s, s + 0.2, ...side(0.89, 1.09), curb + 0.08, 3.05, steel);
    box(-0.6, L + 0.4, ...side(1.19, 1.3), 3.05, 3.24, "#ff8000");
  }
  box(-0.6, L + 0.4, -1.19, 1.19, 3.05, 3.21, light);
  return solids;
}
