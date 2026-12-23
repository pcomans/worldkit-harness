import { intersect } from "../lib/booleans.mjs";
import { belowGround } from "../lib/classify.mjs";
import { lineCrossings, pointInRing, ribbonParts } from "../lib/geometry.mjs";
import { pieceMesh } from "../lib/pieces.mjs";
import { round3 } from "../lib/util.mjs";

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
  const barriers = features.filter(f => f.line && f.tags.barrier && !belowGround(f.tags));
  const sides = [];
  const gates = [];
  for (const road of roads) {
    const { feature: f, width_m: width } = road;
    if (road.road_class !== "vehicle" || f.tags.highway !== "service" || f.passage || belowGround(f.tags) ||
        (f.tags.bridge && f.tags.bridge !== "no") || width < 3 || width > 9) continue;
    for (const [a, b] of [[f.line[0], f.line[1]], [f.line.at(-1), f.line.at(-2)]]) {
      const end = ends.get(String(a));
      if (!end || end.ways.length !== 1 || end.ways[0].source_key !== f.source_key) continue;
      const original = end.ways[0].line;
      if (![original[0], original.at(-1)].some(p => String(p) === String(a))) continue;
      const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (length < 8 || length > 60 || !inPlace(a) || !inPlace(b)) continue;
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
      const drop = ground(b) - ground(a);
      // A basement tag is explicit evidence even where the raster
      // bridges the ramp. An unlevelled parking entrance may instead
      // lead to a surface lot, so require a descent in that case.
      if (end.node.tags.level !== "-1" && (drop < 1.5 || drop / length > 0.25)) continue;
      const sill = footprint[0].map(ground);
      const samples = Math.ceil(width * 4);
      for (let i = 0; i <= samples; i++) sill.push(ground(point(0.5, lo + (hi - lo) * i / samples)));
      const bottom = Math.min(...sill) - 0.35, lintel = Math.max(...sill) + 2.65;
      const report = {
        entrance: end.node.source_key, way: f.source_key, drop_m: round3(drop),
        invented: "closed roller door and concrete frame",
      };
      const gate = { footprint, report, solids: garageDoor(at, half, bottom, lintel) };
      gates.push(gate);
      if (drop >= 1.5) sides.push({ gate, point, width, length, ground, road, a });
    }
  }
  // Plan all doors first so inferred walls always yield to them.
  const occupied = [...gates.map(g => g.footprint), ...openings.map(o => o.polygon)];
  for (const candidate of sides) {
    const { gate, road } = candidate;
    const line = road.feature.line;
    const approach = line[0] === candidate.a ? line.slice(1) : line.slice(0, -1);
    const bends = approach.length > 1 ? ribbonParts(approach, candidate.width) : [];
    // Stop before the bend's round join. Still check the full approach
    // below in case it doubles back along the bank.
    if (bends.length) candidate.length -= candidate.width / 2;
    const blocked = footprint => {
      const hits = shape => shape.length && intersect([footprint], shape).length > 0;
      return bends.some(hits) || roads.some(r => r !== road && r.parts.some(hits)) || buildings.some(b => hits(b.drawn)) ||
        occupied.some(p => hits([p]));
    };
    for (const sign of [-1, 1]) {
      const side = rampSide({ ...candidate, sign, inPlace, barriers, blocked });
      if (!side) continue;
      gate.solids.push(...side.solids);
      (gate.report.retaining_walls ??= []).push(side.report);
      occupied.push(side.footprint);
    }
    if (gate.report.retaining_walls) gate.report.invented += ", ramp retaining walls";
  }
  return gates;
}

// A short concrete return against the exposed bank of a terminal ramp.
// The pavement remains the only driving surface. Measure from its edge
// into the bank, never across the opposite lane or through a building.
function rampSide({ point, sign, width, length, ground, inPlace, barriers, blocked }) {
  const edge = width / 2, depth = 3.1;
  const at = (s, offset) => point(s, sign * (edge + offset));
  const start = 0.25;
  const sections = [];
  for (let s = start; s < length; s += 1) {
    const across = [0, 1, 2, depth].map(u => at(s, u));
    if (!across.every(inPlace)) break;
    const levels = across.map(ground);
    const road = levels[0], bank = levels.at(-1);
    // A raster can round off the top of the bank. Read the shoulder
    // just beyond it without extending the solid onto the sidewalk.
    const shoulder = at(s, depth + 0.75);
    const top = inPlace(shoulder) ? Math.max(bank, Math.min(bank + 0.65, ground(shoulder))) : bank;
    sections.push({ s, road, top, bank, low: Math.min(...levels) });
    if (bank - road < 0.25) break;
  }
  if (sections.length < 5 || sections[0].bank - sections[0].road < 0.8) return null;
  const end = sections.at(-1).s;
  const strip = (lo, hi) => [at(start, lo), at(end, lo), at(end, hi), at(start, hi)];
  const footprint = [strip(0, depth)];
  if (blocked(footprint)) return null;
  // Honour raw map lines even when the ordinary barrier pass trims
  // them. A long segment may cross the strip with both nodes outside.
  const band = strip(-0.5, depth + 0.5);
  for (const { line } of barriers) {
    if (line.some(p => pointInRing(p, band)) || lineCrossings(line, [...band, band[0]]).length) return null;
  }

  // Smooth the survey along the crest. Sink the foot below both the
  // edge and the bank, including any trough behind the road shoulder.
  const profile = sections.map(({ s, road }, i) => {
    const nearby = sections.slice(Math.max(0, i - 4), i + 5);
    const mean = nearby.reduce((sum, p) => sum + p.top, 0) / nearby.length;
    const taper = Math.min(1, (end - s) / 2);
    return [s, road + 0.06 + taper * Math.max(0, mean - road - 0.06)];
  });
  // Keep the outline and its triangulation on the same corners. Earcut
  // can drop collinear points that the side faces would otherwise keep.
  const crest = [profile[0]];
  function span(i, j) {
    const [a, za] = profile[i], [b, zb] = profile[j];
    let split = null, error = 0.02;
    for (let k = i + 1; k < j; k++) {
      const [s, z] = profile[k];
      const delta = Math.abs(z - (za + (zb - za) * (s - a) / (b - a)));
      if (delta > error) { split = k; error = delta; }
    }
    if (split == null) crest.push(profile[j]);
    else { span(i, split); span(split, j); }
  }
  span(0, profile.length - 1);
  const bottom = Math.min(...sections.map(p => p.low)) - 0.4;
  function extrude(lo, hi, outline, colour) {
    const world = s => {
      const [x, y] = at(s, sign > 0 ? hi : lo);
      return [x, -y];
    };
    const face = { from: world(0), to: world(end), outline, depth: hi - lo };
    // The cap and wall are colliding structural pieces at the same
    // levels as the door. A deck top would be read as a roadway.
    return { ...pieceMesh({ solids: [{ face, colour }] }), support: true, through: 2 };
  }
  const cap = crest.map(([s, z]) => [s, z + 0.12]);
  return {
    footprint,
    report: { side_from_door: sign > 0 ? "left" : "right", length_m: round3(end - start) },
    solids: [
      extrude(0, depth, [[start, bottom], ...crest, [end, bottom]], "#afa99e"),
      extrude(0, 0.28, [...cap, ...crest.toReversed()], "#d6d1c6"),
    ],
  };
}

function garageDoor(at, half, bottom, lintel) {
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
  box(0.2, 0.95, -half, half, lintel, lintel + 0.35, "#b3afa6");
  box(0.9, 0.95, -half, half, lintel - 0.1, lintel, "#ff8000");
  return solids;
}
