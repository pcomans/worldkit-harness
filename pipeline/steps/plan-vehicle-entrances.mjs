import { intersect } from "../lib/booleans.mjs";
import { CLEAR_M, COPING_M as GUARD_WIDE_M, GUARD_M } from "../lib/bank-walls.mjs";
import { belowGround } from "../lib/classify.mjs";
import { FACING_M, RAMP_CLIMB_M, RAMP_DROP_M, RAMP_MIN_M, RAMP_WIDTH_M } from "../lib/ground-behind-doors.mjs";
import { pieceMesh } from "../lib/pieces.mjs";
import { round3 } from "../lib/util.mjs";

// How far along the road from its door a ramp is measured.
const RAMP_MAX_M = 60;
// A door is this high. An opening in the open is lower where less fits under
// its beam, but no lower than a car needs.
const DOOR_M = 2.65, LOWEST_M = 2.1, BEAM_M = 0.25;
// A building this near behind the entrance, across the middle of it, stands over it.
const OVER_M = 2, MIDDLE_M = 1.5;
// A guard stands on the ground this near behind it.
const NEAR_M = 1;
// An opening is set into a bank: behind the middle of it the ground rises this
// much over the ramp's foot, within this.
const BANK_RISE_M = 1, BANK_M = 3;
// The ground raised behind a garage's door (ground-behind-doors.mjs) is level this far back. The drawn ground's
// grid climbs to it in one or two cells, and the garage's roof lies over them, this much under that level.
const ROOF_M = 2, UNDER_M = 0.05;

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
// garages: the ways with ground raised behind their door.
// Returns { gates, left: the entrances where no opening fits, with why }.
export function planVehicleEntrances({ features, roads, buildings, openings, height, inPlace, garages }) {
  const ends = new Map();
  for (const node of features) {
    const t = node.tags;
    if (!node.point || !(t.amenity === "parking_entrance" || (t.entrance === "service" && t.level === "-1"))) continue;
    const key = String(node.point);
    ends.set(key, ends.has(key) ? null : { node, ways: [] });
  }
  if (!ends.size) return { gates: [], left: [] };
  for (const f of features) {
    if (f.tags.highway && f.line) for (const p of f.line) ends.get(String(p))?.ways.push(f);
  }
  const gates = [], left = [];
  for (const road of roads) {
    const { feature: f, width_m: width } = road;
    if (road.road_class !== "vehicle" || f.tags.highway !== "service" || f.passage || belowGround(f.tags) ||
        (f.tags.bridge && f.tags.bridge !== "no") || width < RAMP_WIDTH_M[0] || width > RAMP_WIDTH_M[1]) continue;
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
      const bottom = Math.min(...sill) - 0.35;
      // A ramp dug below the street ends at a wall as high as the street
      // behind it: the concrete over the door goes up to that ground, looked
      // for half the road's width and 2 m past the door.
      let behind = -Infinity, near = -Infinity, bank = -Infinity;
      for (let s = 0; s <= width / 2 + 2; s += 0.5) for (const u of [lo, (lo + hi) / 2, hi]) {
        const p = point(-s, u), z = inPlace(p) ? height(...p) : null;
        if (!Number.isFinite(z)) continue;
        behind = Math.max(behind, z);
        if (s <= NEAR_M) near = Math.max(near, z);
        if (s <= BANK_M && u === (lo + hi) / 2) bank = Math.max(bank, z);
      }
      const report = { entrance: end.node.source_key, way: f.source_key, drop_m: round3(drop) };
      const gate = { footprint, middle: at(0.2, 0) };
      const over = [[[point(-OVER_M, -MIDDLE_M), point(0.2, -MIDDLE_M), point(0.2, MIDDLE_M), point(-OVER_M, MIDDLE_M)]]];
      if (buildings.some((building) => intersect(over, building.drawn).length)) {
        const lintel = Math.max(...sill) + DOOR_M;
        gates.push({ ...gate, open: false, report: { ...report, invented: "closed roller door and concrete frame" }, solids: garageDoor(at, half, bottom, lintel, Math.max(lintel + 0.35, behind + 0.12)) });
        continue;
      }
      // With no building over it, a door would stand in the paving. What is
      // there is a dark opening, its beam carried on as the ramp's guard wall.
      // The foot is read a little inside the road's edges, where its banks begin.
      const floor = Math.max(...[0.3 - half, 0, half - 0.3].map((u) => ground(at(0.95, u))));
      if (bank < floor + BANK_RISE_M) {
        left.push({ ...report, why: `the ground within ${BANK_M} m behind its middle stands ${round3(bank - floor)} m over the ramp's foot: an opening would stand by itself` });
        continue;
      }
      if (floor + LOWEST_M + BEAM_M > behind + GUARD_M) {
        left.push({ ...report, why: `the ground behind it stands ${round3(behind - floor)} m over the ramp's foot: too low for an opening` });
        continue;
      }
      const back = [lo, (lo + hi) / 2, hi].map((u) => point(-ROOF_M, u));
      const roof = garages.has(f.source_key) && back.every(inPlace) ? Math.min(...back.map(ground)) : -Infinity;
      const top = Math.max(near, roof), lintel = floor + Math.max(LOWEST_M, Math.min(DOOR_M, top - BEAM_M - floor));
      gates.push({ ...gate, open: true, report: { ...report, opening_m: round3(lintel - floor), invented: `dark opening, concrete frame and guard wall${roof - UNDER_M > lintel ? ", and the roof behind it" : ""}` }, solids: rampOpening(at, half, bottom, lintel, top, roof) });
    }
  }
  return { gates, left };
}

const [CONCRETE, DARK, INVENTED] = ["#b3afa6", "#16191b", "#ff8000"];

/** box(start, end, left, right, floor, top, colour): a closed box in the entrance's own frame, added to `solids`. */
const boxes = (at, solids) => (start, end, left, right, floor, top, colour) => {
  const ring = [at(start, left), at(end, left), at(end, right), at(start, right)].map(([x, y]) => [x, -y]);
  solids.push(pieceMesh({ solids: [{ prism: { ring, bottom: floor, top }, colour }] }));
};

function garageDoor(at, half, bottom, lintel, header) {
  const solids = [], box = boxes(at, solids), jamb = half - 0.24;
  box(0.25, 0.55, -jamb, jamb, bottom, lintel, "#515c65");
  for (let z = lintel - 0.23; z > bottom; z -= 0.23)
    box(0.55, 0.58, -jamb, jamb, z, z + 0.035, "#303a42");
  for (const side of [-1, 1])
    box(0.2, 0.9, side < 0 ? -half : jamb, side < 0 ? -jamb : half, bottom, lintel, CONCRETE);
  box(0.2, 0.95, -half, half, lintel, header, CONCRETE);
  box(0.9, 0.95, -half, half, lintel - 0.1, lintel, INVENTED);
  return solids;
}

// The way in under open ground, which lies at `over` right behind it, or at `roof` over a garage.
function rampOpening(at, half, bottom, lintel, over, roof) {
  const solids = [], box = boxes(at, solids), jamb = half - 0.24;
  box(0.25, 0.55, -jamb, jamb, bottom, lintel, DARK);
  box(0.2, 0.25, -jamb, jamb, bottom, lintel, CONCRETE); // its back, where the ground there is low
  for (const side of [-1, 1])
    box(0.2, 0.9, side < 0 ? -half : jamb, side < 0 ? -jamb : half, bottom, lintel, CONCRETE);
  const beam = Math.max(lintel + BEAM_M, over + 0.02), top = over + GUARD_M;
  box(0.2, 0.95, -half, half, lintel, beam, CONCRETE);
  if (roof - UNDER_M > lintel) box(-ROOF_M, 0.2, -half, half, bottom, roof - UNDER_M, CONCRETE); // solid: its sides show where the ground beside is low
  // As far as the guard walls beside the ramp (bank-walls.mjs).
  if (top > beam + 0.01) box(0.2, 0.2 + GUARD_WIDE_M, -half - CLEAR_M, half + CLEAR_M, beam, top, CONCRETE);
  box(0.9, 0.95, -half, half, lintel - 0.1, lintel, INVENTED);
  return solids;
}
