import { intersect } from "../lib/booleans.mjs";
import { belowGround } from "../lib/classify.mjs";
import { pieceMesh } from "../lib/pieces.mjs";
import { round3 } from "../lib/util.mjs";

// How far along the road from its door a ramp is measured, and the least of it.
const RAMP_MAX_M = 60, RAMP_MIN_M = 8;
const RAMP_DROP_M = 1.5;
const RAMP_CLIMB_M = [6, 30]; // how far along the road it first stands RAMP_DROP_M over the door
// The door faces the road's direction this far out: past the frame's own depth.
const FACING_M = 2;

// The point `s` metres along `line` from its first point.
function pointAlong(line, s) {
  for (let i = 1; i < line.length; i++) {
    const [p, q] = [line[i - 1], line[i]], d = Math.hypot(q[0] - p[0], q[1] - p[1]);
    if (s <= d && d > 0) return [p[0] + ((q[0] - p[0]) * s) / d, p[1] + ((q[1] - p[1]) * s) / d];
    s -= d;
  }
  return line.at(-1);
}

// The graded service road already supplies the ramp and its collision.
// Only close a terminal segment. Read the original line too, so clipping
// a road or splitting it at a passage cannot manufacture a dead end.
export function planVehicleEntrances({ features, roads, buildings, openings, height, inPlace }) {
  const ends = new Map();
  for (const node of features) {
    const t = node.tags;
    if (!node.point || !(t.amenity === "parking_entrance" || (t.entrance === "service" && t.level === "-1"))) continue;
    const key = String(node.point);
    ends.set(key, ends.has(key) ? null : { node, ways: [] });
  }
  if (!ends.size) return [];
  for (const f of features) {
    if (f.tags.highway && f.line) for (const p of f.line) ends.get(String(p))?.ways.push(f);
  }
  const gates = [];
  for (const road of roads) {
    const { feature: f, width_m: width } = road;
    if (road.road_class !== "vehicle" || f.tags.highway !== "service" || f.passage || belowGround(f.tags) ||
        (f.tags.bridge && f.tags.bridge !== "no") || width < 3 || width > 9) continue;
    for (const path of [f.line, f.line.toReversed()]) {
      const a = path[0];
      const end = ends.get(String(a));
      if (!end || end.ways.length !== 1 || end.ways[0].source_key !== f.source_key) continue;
      const original = end.ways[0].line;
      if (![original[0], original.at(-1)].some(p => String(p) === String(a))) continue;
      // A curve is drawn in short segments, so the ramp is measured along
      // the road and not on its last segment.
      const first = Math.hypot(path[1][0] - a[0], path[1][1] - a[1]);
      const total = path.slice(1).reduce((sum, q, i) => sum + Math.hypot(q[0] - path[i][0], q[1] - path[i][1]), 0);
      const reach = Math.min(total, RAMP_MAX_M);
      if (total < RAMP_MIN_M || !inPlace(a)) continue;
      const b = first >= FACING_M ? path[1] : pointAlong(path, FACING_M);
      const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
      const x = (b[0] - a[0]) / length, y = (b[1] - a[1]) / length;
      const point = (s, u) => [a[0] + s * x - u * y, a[1] + s * y + u * x];
      // A mapped building can nibble into a nominal road width. Fit
      // each jamb to its clear side, never narrow through the centre.
      let lo = -width / 2, hi = width / 2;
      const full = [[[point(0.2, lo), point(0.95, lo), point(0.95, hi), point(0.2, hi)]]];
      for (const building of buildings) {
        for (const [ring] of intersect(full, building.drawn)) {
          const offsets = ring.map(([i, j]) => (j - a[1]) * x - (i - a[0]) * y);
          if (Math.max(...offsets) < 0) lo = Math.max(lo, Math.max(...offsets) + 0.02);
          else hi = Math.min(hi, Math.min(...offsets) - 0.02);
        }
      }
      if (lo > -1.5 || hi < 1.5) continue;
      const half = (hi - lo) / 2;
      const at = (s, u) => point(s, u + (hi + lo) / 2);
      const footprint = [[at(0.2, -half), at(0.95, -half), at(0.95, half), at(0.2, half)]];
      if (!footprint[0].every(inPlace)) continue;
      const overlaps = shape => shape.length && intersect([footprint], shape).length > 0;
      if (roads.some(r => r !== road && r.parts.some(overlaps)) || buildings.some(b => overlaps(b.drawn)) ||
          openings.some(o => overlaps([o.polygon])) || gates.some(g => overlaps([g.footprint]))) continue;
      const ground = p => {
        const z = height(...p);
        if (!Number.isFinite(z)) throw Error(f.source_key + ": missing vehicle entrance elevation");
        return z;
      };
      // The drop is to the highest ground along the road, inside the place.
      const low = ground(a);
      // How soon the road stands RAMP_DROP_M over the door tells a ramp from
      // a cliff at the door and from a street that climbs on its own.
      let drop = 0, climbed = null;
      for (let k = 1; k <= Math.ceil(reach); k++) {
        const s = Math.min(k, reach), p = pointAlong(path, s);
        if (!inPlace(p)) break;
        const rise = ground(p) - low;
        drop = Math.max(drop, rise);
        if (climbed == null && rise >= RAMP_DROP_M) climbed = s;
      }
      // A basement tag is explicit evidence even where the raster
      // bridges the ramp. An unlevelled parking entrance may instead
      // lead to a surface lot, so require a descent in that case.
      if (end.node.tags.level !== "-1" && (climbed == null || climbed < RAMP_CLIMB_M[0] || climbed > RAMP_CLIMB_M[1])) continue;
      const sill = footprint[0].map(ground);
      const samples = Math.ceil(width * 4);
      for (let i = 0; i <= samples; i++) sill.push(ground(point(0.5, lo + (hi - lo) * i / samples)));
      const bottom = Math.min(...sill) - 0.35, lintel = Math.max(...sill) + 2.65;
      // A ramp dug below the street ends at a wall as high as the street
      // behind it: the concrete over the door goes up to that ground, looked
      // for half the road's width and 2 m past the door.
      let header = lintel + 0.35;
      for (let s = 0; s <= width / 2 + 2; s += 0.5) for (const u of [lo, (lo + hi) / 2, hi]) {
        const p = point(-s, u), behind = inPlace(p) ? height(...p) : null;
        if (Number.isFinite(behind)) header = Math.max(header, behind + 0.12);
      }
      const report = {
        entrance: end.node.source_key, way: f.source_key, drop_m: round3(drop),
        invented: "closed roller door and concrete frame",
      };
      gates.push({ footprint, middle: at(0.2, 0), report, solids: garageDoor(at, half, bottom, lintel, header) });
    }
  }
  return gates;
}

function garageDoor(at, half, bottom, lintel, header) {
  const solids = [];
  function box(start, end, left, right, floor, top, colour) {
    const ring = [at(start, left), at(end, left), at(end, right), at(start, right)].map(([x, y]) => [x, -y]);
    solids.push(pieceMesh({ solids: [{ prism: { ring, bottom: floor, top }, colour }] }));
  }
  const jamb = half - 0.24;
  box(0.25, 0.55, -jamb, jamb, bottom, lintel, "#515c65");
  for (let z = lintel - 0.23; z > bottom; z -= 0.23)
    box(0.55, 0.58, -jamb, jamb, z, z + 0.035, "#303a42");
  for (const side of [-1, 1])
    box(0.2, 0.9, side < 0 ? -half : jamb, side < 0 ? -jamb : half, bottom, lintel, "#b3afa6");
  box(0.2, 0.95, -half, half, lintel, header, "#b3afa6");
  box(0.9, 0.95, -half, half, lintel - 0.1, lintel, "#ff8000");
  return solids;
}
