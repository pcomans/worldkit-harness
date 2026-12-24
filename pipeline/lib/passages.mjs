// Ways through buildings (docs/SHAPES.md, Ways through buildings): street-
// level passages drawn through an opening in their building, ways the map
// puts above the ground inside a building no longer drawn on the ground
// there, and every other way through a building listed. Each rule acts on
// the map's data alone; every case is listed by the build (todo.json
// passages), and every number it had to guess is said with where it came
// from.
//
// d. A way tagged tunnel=building_passage at street level (`level` absent
//    or 0) running through a drawn building is drawn through it as a road
//    on the ground: the build reads it without its tunnel tag (asDrawn).
//    Its ground inside the building is not measured (a bare-earth survey
//    under a building is interpolated by its maker): it is taken from the
//    measured ground at its portals (the survey PORTAL_READ_M outside the
//    outline, along the way), interpolated along the passages through that
//    building as a network (each point inside the weighted mean of its
//    neighbours along the ways, by inverse length: straight between two
//    portals, level from one). A vehicle road is graded on it as the fit
//    grades a covered stretch (groundOf); a path keeps the survey, as every
//    path does. The building gets an opening along it (openingPlan): the
//    way's drawn width plus OPENING_MARGIN_M each side (no kerb or
//    sidewalk rule exists yet: PROVISIONAL), cut along the way into pieces
//    of at most PIECE_M, each as high as its way's maxheight tag, else the
//    clearance the decks' guess rule leaves (4.5 m over a vehicle road,
//    2.5 m on foot: PROVISIONAL), over its own highest drawn ground
//    (openingCeilings): a ceiling that follows the passage, under the
//    building's roof by at least SLAB_M (capped there, said). Where pieces
//    overlap the higher ceiling holds; a wall left thinner than MIN_WALL_M
//    beside an opening stands and is listed (openingBoxes). A passage whose
//    network meets no portal is left out as before (a tunnel), listed.
// f. A way the map puts above the ground (layer or level above 0) with no
//    bridge or tunnel tag is not drawn on the ground inside a drawn
//    building (aboveGroundReason): its stretches inside are cut out,
//    listed. A passage above street level is left out (it belongs to a
//    hand-made piece later), listed with any measured deck end it meets at
//    the facade.
// g. A covered=* way, or one with no such tag, running through a building
//    is drawn as before (on the ground, through the box): listed.

import { ClipType, combine, difference, intersect, openedBy, shrunkBy } from "./booleans.mjs";
import { buildingOnLand, cleanPolygons, clipOverlaps, partsInside } from "./building-rules.mjs";
import { classify, ROAD_CLASSES, structureWidth } from "./classify.mjs";
import { CLEARANCE_M, maxheightNotRead, maxheightOf } from "./decks.mjs";
import { area, bounds, boundsOverlap, canonicalMultiPolygon, centroid, clipLine, lineLength, pointInMultiPolygon, ribbonParts } from "./geometry.mjs";
import { compareSourceKeys, round3 } from "./util.mjs";

// Each side of an opening beyond the way's drawn width (PROVISIONAL: no
// kerb or sidewalk rule yet, so a margin keeps the ribbon's edge off the wall).
export const OPENING_MARGIN_M = 0.5;
// The least slab left between an opening's ceiling and the building's
// roof (PROVISIONAL: a floor slab's thickness, rounded up).
export const SLAB_M = 0.5;
// A wall left thinner than this beside an opening (between two passages,
// or between a passage and the facade) is listed, not closed (PROVISIONAL).
export const MIN_WALL_M = 1;
// An opening's ceiling follows its passage piece by piece: each stretch of
// at most this along the way takes its own ground's height (PROVISIONAL: a
// car's length; on a 10 % grade a piece's ceiling stands 0.4 m over its
// guess at its low end).
export const PIECE_M = 4;
// A cut piece whose headroom at its low end stands more than this over
// its guess (a piece on a steep way: its ceiling is over its highest
// ground) is listed (PROVISIONAL; cutting by rise would need its ground
// before the pieces are cut).
export const OVER_GUESS_M = 0.5;
/** How far a cut piece's headroom at its low end stands over its guess, when more than OVER_GUESS_M; else null. */
export function overGuess(piece) {
  if (!piece.cut) return null;
  const over = piece.ceiling_m - piece.floor_m[0] - piece.clearance_m;
  return over > OVER_GUESS_M + 1e-9 ? round3(over) : null;
}
// The measured ground at a portal: the survey this far outside the
// outline, along the way.
export const PORTAL_READ_M = 1;
// A way runs through a building where at least this much of it lies inside.
export const INSIDE_MIN_M = 1;

const tagged = (value) => value != null && value !== "no";
const levels = (value) => String(value).split(";").map((v) => Number(v.trim()));

/**
 * Where a building passage runs: "ground" (`level` absent or 0), "upper"
 * (a level above 0 among its values, "0;1" too), "below" (only levels under
 * 0) or "unknown" (a level value that is not a number).
 */
export function passageLevel(tags) {
  if (tags.level == null || String(tags.level).trim() === "") return "ground";
  const values = levels(tags.level);
  if (values.some((v) => !Number.isFinite(v))) return "unknown";
  if (values.every((v) => v === 0)) return "ground";
  return values.some((v) => v > 0) ? "upper" : "below";
}

/** Rule f: why a way is above the ground ("layer=2", "level=3"), or null (none, or a bridge or tunnel tag). */
export function aboveGroundReason(tags) {
  if (tagged(tags.bridge) || tagged(tags.tunnel)) return null;
  const layer = Number(tags.layer);
  if (Number.isFinite(layer) && layer > 0) return `layer=${tags.layer}`;
  if (tags.level != null && levels(tags.level).some((v) => Number.isFinite(v) && v > 0)) return `level=${tags.level}`;
  return null;
}

/**
 * The drawn buildings a line runs through: [{ key, inside_m }] with at
 * least INSIDE_MIN_M inside, sorted by key. buildings: [{ key, footprint,
 * box }].
 */
export function throughBuildings(line, buildings) {
  const box = bounds([[line]]);
  return buildings.filter((b) => boundsOverlap(b.box, box))
    .map((b) => ({ key: b.key, inside_m: clipLine(line, b.footprint).reduce((sum, piece) => sum + lineLength(piece), 0) }))
    .filter((t) => t.inside_m >= INSIDE_MIN_M).sort((a, b) => compareSourceKeys(a.key, b.key)).map((t) => ({ ...t, inside_m: round3(t.inside_m) }));
}

// The line with the points where it crosses a ring of the footprint
// inserted: [{ p, at: index into the line's own points or null }].
function withCrossings(line, footprint) {
  const edges = footprint.flatMap((polygon) => polygon.flatMap((ring) => ring.map((a, k) => [a, ring[(k + 1) % ring.length]])));
  const out = [{ p: line[0], own: 0 }];
  for (let k = 1; k < line.length; k += 1) {
    const [a, b] = [line[k - 1], line[k]];
    const cuts = [];
    for (const [c, d] of edges) {
      const den = (b[0] - a[0]) * (d[1] - c[1]) - (b[1] - a[1]) * (d[0] - c[0]);
      if (Math.abs(den) < 1e-12) continue;
      const t = ((c[0] - a[0]) * (d[1] - c[1]) - (c[1] - a[1]) * (d[0] - c[0])) / den;
      const u = ((c[0] - a[0]) * (b[1] - a[1]) - (c[1] - a[1]) * (b[0] - a[0])) / den;
      if (t > 1e-9 && t < 1 - 1e-9 && u >= 0 && u <= 1) cuts.push(t);
    }
    for (const t of cuts.sort((x, y) => x - y)) out.push({ p: [a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])], own: null });
    out.push({ p: b, own: k });
  }
  return out;
}
// The distance from p to the footprint's rings.
function edgeDistance(p, footprint) {
  let best = Infinity;
  for (const polygon of footprint) for (const ring of polygon) for (let k = 0; k < ring.length; k += 1) {
    const [a, b] = [ring[k], ring[(k + 1) % ring.length]];
    const d = [b[0] - a[0], b[1] - a[1]];
    const l2 = d[0] ** 2 + d[1] ** 2;
    const t = l2 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * d[0] + (p[1] - a[1]) * d[1]) / l2)) : 0;
    best = Math.min(best, Math.hypot(a[0] + t * d[0] - p[0], a[1] + t * d[1] - p[1]));
  }
  return best;
}
const ON_EDGE_M = 0.01;

/**
 * Rule d's ground, for the passages through one building: the network of
 * their lines (crossings with the outline inserted), each point outside
 * or on the outline fixed (outside: the survey there; on it, a portal: the
 * survey PORTAL_READ_M outside along the way), each point inside the
 * weighted mean of its neighbours (inverse length). ways: [{ key, line }];
 * survey(x, y) or null. Returns { ways: Map key → { nodes: [{ p, z (null
 * where no portal reaches), inside, portal }] }, portals: [{ way, p,
 * z_m, read_at }] }.
 */
export function passageGround(ways, footprint, survey) {
  const nodes = new Map(); // "x,y" → { p, inside, fixed, z, links: Map }
  const keyOf = (p) => `${p[0]},${p[1]}`;
  const node = (p) => {
    const k = keyOf(p);
    if (!nodes.has(k)) {
      const onEdge = edgeDistance(p, footprint) <= ON_EDGE_M;
      nodes.set(k, { p, inside: !onEdge && pointInMultiPolygon(p, footprint), onEdge, z: null, links: new Map() });
    }
    return nodes.get(k);
  };
  const lines = new Map();
  // Whether a stretch runs inside (its middle inside the outline).
  const insideStretch = (a, b) => {
    const m = [(a.p[0] + b.p[0]) / 2, (a.p[1] + b.p[1]) / 2];
    return pointInMultiPolygon(m, footprint) && edgeDistance(m, footprint) > ON_EDGE_M;
  };
  for (const { key, line } of ways) {
    const pts = withCrossings(line, footprint).map((q) => node(q.p));
    lines.set(key, pts);
    for (let k = 1; k < pts.length; k += 1) {
      const [a, b] = [pts[k - 1], pts[k]];
      const l = Math.hypot(b.p[0] - a.p[0], b.p[1] - a.p[1]);
      if (a === b || l < 1e-9) continue;
      a.links.set(b, Math.max(a.links.get(b) ?? 0, 1 / l));
      b.links.set(a, Math.max(b.links.get(a) ?? 0, 1 / l));
      if (insideStretch(a, b)) {
        (a.into ??= []).push(b);
        (b.into ??= []).push(a);
      }
      (a.ways ??= new Set()).add(key);
      (b.ways ??= new Set()).add(key);
    }
  }
  // The fixed points: outside, the survey; a portal (on the outline, with
  // a neighbour inside), the survey PORTAL_READ_M out along the way from it.
  const portals = [];
  for (const n of nodes.values()) {
    if (n.inside) continue;
    // A portal: on the outline, a stretch of the way running inside from it.
    const inward = n.into ?? [];
    if (n.onEdge && inward.length) {
      // Out along the way: away from where it runs inside; else at the portal itself.
      const m = inward[0];
      const d = [n.p[0] - m.p[0], n.p[1] - m.p[1]];
      const l = Math.hypot(...d) || 1;
      let at = [n.p[0] + (d[0] / l) * PORTAL_READ_M, n.p[1] + (d[1] / l) * PORTAL_READ_M];
      if (pointInMultiPolygon(at, footprint) && edgeDistance(at, footprint) > ON_EDGE_M) at = n.p;
      n.z = survey(at[0], at[1]);
      n.portal = true;
      portals.push({ node: n, at, ways: [...(n.ways ?? [])].sort(compareSourceKeys) });
    } else n.z = survey(n.p[0], n.p[1]);
  }
  // Inside: the weighted mean of the neighbours (Gauss–Seidel until it
  // settles to a millimetre's thousandth); a component reaching no fixed
  // point keeps null.
  const inside = [...nodes.values()].filter((n) => n.inside);
  const reached = new Set();
  const stack = [...nodes.values()].filter((n) => !n.inside && n.z != null);
  while (stack.length) {
    const n = stack.pop();
    for (const m of n.links.keys()) if (m.inside && !reached.has(m)) {
      reached.add(m);
      stack.push(m);
    }
  }
  const free = inside.filter((n) => reached.has(n));
  const fixedMean = (n) => {
    let [sw, sz] = [0, 0];
    for (const [m, w] of n.links) if (m.z != null) [sw, sz] = [sw + w, sz + w * m.z];
    return sw ? sz / sw : null;
  };
  for (const n of free) n.z = fixedMean(n);
  for (let sweep = 0; sweep < 200_000 && free.length; sweep += 1) {
    let change = 0;
    for (const n of free) {
      let [sw, sz] = [0, 0];
      for (const [m, w] of n.links) if (m.z != null) [sw, sz] = [sw + w, sz + w * m.z];
      // (A point no neighbour of which has a height yet waits for the next sweep.)
      if (sw === 0) {
        change = Infinity;
        continue;
      }
      const z = sz / sw;
      change = Math.max(change, n.z == null ? Infinity : Math.abs(z - n.z));
      n.z = z;
    }
    if (change < 1e-6) break;
  }
  const out = new Map();
  // Each node with whether the stretch to it from the one before runs inside.
  for (const [key, pts] of lines) out.set(key, { nodes: pts.map((n, k) => ({ p: n.p, z: n.z, inside: n.inside, portal: n.portal === true, from_inside: k > 0 && (pts[k - 1].into ?? []).includes(n) })) });
  return { ways: out, portals: portals.map(({ node, at, ways: w }) => ({ p: node.p, z_m: node.z == null ? null : round3(node.z), read_at: at.map(round3), ways: w })) };
}

/**
 * The ground the fit reads along a passage way: (x, y) → the passage's
 * ground where the point's nearest stretch of the way runs inside a
 * building between two points with a ground (interpolated along it, the
 * same across it: under a building there is no crossfall to keep), else
 * null (the caller's ground). pieces: per building passageGround's nodes
 * of this way.
 */
export function passageGroundOf(pieces) {
  // Every stretch of the way, inside (both ends with a ground, one inside)
  // or not: a point reads the passage's ground only where its nearest
  // stretch is one inside.
  const segs = [];
  for (const nodes of pieces) for (let k = 1; k < nodes.length; k += 1) {
    const [a, b] = [nodes[k - 1], nodes[k]];
    segs.push({ a, b, inside: a.z != null && b.z != null && (a.inside || b.inside || b.from_inside) });
  }
  if (!segs.some((g) => g.inside)) return null;
  return (x, y) => {
    let best = null;
    for (const { a, b, inside } of segs) {
      const d = [b.p[0] - a.p[0], b.p[1] - a.p[1]];
      const l2 = d[0] ** 2 + d[1] ** 2;
      if (l2 === 0) continue;
      const t = Math.max(0, Math.min(1, ((x - a.p[0]) * d[0] + (y - a.p[1]) * d[1]) / l2));
      const dist = Math.hypot(a.p[0] + t * d[0] - x, a.p[1] + t * d[1] - y);
      if (!best || dist < best.dist - 1e-9 || (dist <= best.dist + 1e-9 && inside && !best.inside)) best = { dist, inside, z: inside ? a.z + t * (b.z - a.z) : null };
    }
    return Number.isFinite(best?.z) ? best.z : null;
  };
}

/**
 * Rule d and the lists, from the map: every building passage, every way
 * above the ground through a building, every other way through one.
 * features: readOsmFeatures'; buildings: [{ key, footprint (as drawn),
 * box }]. Returns { passages: [{ key, highway, level, status ("drawn",
 * "upper", "below", "unknown_level", "no_building", "no_portal"),
 * buildings: [{ key, inside_m }], vehicle, width_m, why?, line (a drawn
 * one's) }], drawn: Set of keys (rule d draws them) }. Which are drawn
 * depends on the map alone (a network reaching a portal), never on the
 * survey; their ground is passageGrounds'.
 */
export function planPassages({ features, buildings }) {
  const passages = [];
  const candidates = [];
  for (const f of features) {
    if (!(f.line?.length >= 2) || f.tags.highway == null || f.tags.tunnel !== "building_passage") continue;
    const plain = classify({ ...f, passage: f.tags.tunnel, tags: { ...f.tags, tunnel: undefined } });
    if (plain?.kind !== "road" && plain?.kind !== "steps") continue;
    const level = passageLevel(f.tags);
    const through = throughBuildings(f.line, buildings);
    const entry = { key: f.source_key, highway: f.tags.highway, level: f.tags.level ?? null, buildings: through, vehicle: ROAD_CLASSES.vehicle[f.tags.highway] != null, width_m: plain.width_m, width_source: plain.kind === "road" ? structureWidth(f.tags).from : f.tags.width != null ? `its width tag (${f.tags.width})` : `the class's default (${f.tags.highway})` };
    passages.push(entry);
    if (level === "upper") Object.assign(entry, { status: "upper", why: `level=${f.tags.level}: above street level, not drawn (a hand-made piece later)` });
    else if (level === "below") Object.assign(entry, { status: "below", why: `level=${f.tags.level}: below street level, left out as a tunnel` });
    else if (level === "unknown") Object.assign(entry, { status: "unknown_level", why: `level=${f.tags.level} is not a number: left out as a tunnel` });
    else if (!through.length) Object.assign(entry, { status: "no_building", why: `it runs through no drawn building (at least ${INSIDE_MIN_M} m inside one): left out as a tunnel` });
    else candidates.push({ entry, f });
  }
  // The ground, building by building, over the passages through each.
  const byBuilding = new Map();
  for (const c of candidates) for (const t of c.entry.buildings) {
    if (!byBuilding.has(t.key)) byBuilding.set(t.key, []);
    byBuilding.get(t.key).push(c);
  }
  // Which reach a portal: the network alone decides (every fixed point
  // given a height), so every program reading the map answers alike.
  const unreached = new Set();
  for (const [bkey, list] of [...byBuilding].sort(([a], [b]) => compareSourceKeys(a, b))) {
    const b = buildings.find((x) => x.key === bkey);
    for (const [key, { nodes }] of passageGround(list.map((c) => ({ key: c.entry.key, line: c.f.line })), b.footprint, () => 0).ways) if (nodes.some((n) => n.inside && n.z == null)) unreached.add(key);
  }
  const drawn = new Set();
  for (const { entry, f } of candidates) {
    if (unreached.has(entry.key)) {
      Object.assign(entry, { status: "no_portal", why: "inside its building it meets no portal (no way out to measured ground): left out as a tunnel" });
      continue;
    }
    Object.assign(entry, { status: "drawn", line: f.line });
    drawn.add(entry.key);
  }
  return { passages: passages.sort((a, b) => compareSourceKeys(a.key, b.key)), drawn };
}

/**
 * The drawn passages' ground (rule d), on the survey: groundOf, Map key →
 * (x, y) → z or null (a drawn vehicle passage's ground inside its
 * buildings, else the caller's), and portals: [{ ways, building, at, z_m
 * (the measured ground there), read_at }]. plan: planPassages'.
 */
export function passageGrounds(plan, buildings, survey) {
  const byBuilding = new Map();
  for (const p of plan.passages.filter((x) => x.status === "drawn")) for (const t of p.buildings) {
    if (!byBuilding.has(t.key)) byBuilding.set(t.key, []);
    byBuilding.get(t.key).push(p);
  }
  const piecesOf = new Map();
  const portals = [];
  for (const [bkey, list] of [...byBuilding].sort(([a], [b]) => compareSourceKeys(a, b))) {
    const b = buildings.find((x) => x.key === bkey);
    const g = passageGround(list.map((p) => ({ key: p.key, line: p.line })), b.footprint, survey);
    for (const p of g.portals) portals.push({ building: bkey, at: p.p.map(round3), z_m: p.z_m, read_at: p.read_at, ways: p.ways });
    for (const [key, { nodes }] of g.ways) {
      if (!piecesOf.has(key)) piecesOf.set(key, []);
      piecesOf.get(key).push(nodes);
    }
  }
  const groundOf = new Map(plan.passages.filter((p) => p.status === "drawn" && p.vehicle).map((p) => [p.key, passageGroundOf(piecesOf.get(p.key) ?? [])]));
  return { groundOf, portals, profiles: new Map([...groundOf.keys()].map(key => [key, piecesOf.get(key)])) };
}

/**
 * The map as every program reads it (one reader: the slice build, the
 * drive check, the suspect finder, the deck derive step; the chunk build
 * refuses a place it would read otherwise): the buildings drawn (the
 * place's by rule 0, building-rules.mjs buildingOnLand; rules a and b),
 * the building passages (planPassages: which are drawn, upper, below, ...)
 * and the features with the drawn passages read as the roads they are
 * drawn as (asDrawn). mapFeatures: readOsmFeatures'; land: the place's
 * land (piers.mjs placeLand: its outline and piers; plan multipolygon).
 * Returns { features, plan, buildings ([{ feature, footprint }], the
 * place's), partsNotDrawn (rule a: the parts of other buildings, drawn
 * with them), partShapes (Map key → { feature, footprint } of every
 * polygon tagged building:part, wherever it lies), overlaps, ruled (less
 * the parts, each with drawn: its footprint as drawn), outlines ([{ key,
 * footprint (as drawn), box }]) }.
 */
export function readAsDrawn(mapFeatures, land) {
  const buildings = [];
  // Every polygon tagged building:part: a part of the building it lies in,
  // whether its own centroid lies in the place or not, and whether it is
  // tagged building=* too or not (building-rules.mjs rule a).
  const partShapes = new Map();
  for (const feature of mapFeatures) {
    const part = feature.area && feature.tags["building:part"] != null && feature.tags["building:part"] !== "no";
    const isBuilding = classify(feature)?.kind === "building";
    if (!isBuilding && !part) continue;
    const footprint = canonicalMultiPolygon(feature.area, { label: feature.source_key, round: true, validate: true });
    if (part) partShapes.set(feature.source_key, { feature, footprint });
    if (isBuilding && buildingOnLand(footprint, land)) buildings.push({ feature, footprint });
  }
  const inPlace = new Set(buildings.map((b) => b.feature.source_key));
  const partsNotDrawn = partsInside([...buildings, ...[...partShapes.values()].filter((p) => !inPlace.has(p.feature.source_key)).map((p) => ({ ...p, host: false }))]
    .map(({ feature, footprint, host }) => ({ key: feature.source_key, tags: feature.tags, footprint, host })));
  const ruled = buildings.filter((b) => !partsNotDrawn.has(b.feature.source_key));
  const overlaps = clipOverlaps(ruled.map(({ feature, footprint }) => ({ key: feature.source_key, footprint })));
  for (const b of ruled) b.drawn = overlaps.drawn.get(b.feature.source_key) ?? b.footprint;
  const outlines = ruled.filter((b) => b.drawn.length).map((b) => ({ key: b.feature.source_key, footprint: b.drawn, box: bounds(b.drawn) }));
  const plan = planPassages({ features: mapFeatures, buildings: outlines });
  return { features: asDrawn(mapFeatures, plan.drawn), plan, buildings, partsNotDrawn, partShapes, overlaps, ruled, outlines };
}

/**
 * A drawn building passage read as the road it is drawn as: its tags
 * without the tunnel tag (kept as passage: the map's value), so classify,
 * the structures and the fit take it as a road on the ground.
 */
export function asDrawn(features, drawn) {
  return features.map((f) => {
    if (!drawn.has(f.source_key)) return f;
    // Rest keeps the measured width, which a symbol names (classify.mjs SURVEY_WIDTH).
    const { tunnel, ...tags } = f.tags;
    return { ...f, tags, passage: tunnel };
  });
}

// A line run on straight past an end by `by` metres.
function extended(line, atStart, atEnd, by) {
  const out = line.map((p) => [...p]);
  const push = (p, q) => {
    const d = [p[0] - q[0], p[1] - q[1]];
    const l = Math.hypot(...d) || 1;
    return [p[0] + (d[0] / l) * by, p[1] + (d[1] / l) * by];
  };
  if (atStart) out.unshift(push(line[0], line[1]));
  if (atEnd) out.push(push(line.at(-1), line.at(-2)));
  return out;
}

/**
 * Rule d's openings in plan, before any height is known: per building,
 * each drawn passage's ribbon at its width plus OPENING_MARGIN_M a side,
 * run on straight past an end that lies on or outside the outline (so a
 * facade met at a slant is cut through whole), cut along the way into
 * pieces of at most PIECE_M, each of which gets its own ceiling
 * (openingCeilings). passages: planPassages' drawn entries with their lines
 * ({ key, line, width_m, buildings }); buildings: [{ key, footprint, box }].
 * Returns Map building key → [{ way, n (its place along the way), line
 * (the piece's stretch of the way), ribbon (multipolygon, running on past
 * the outline: what cuts it out), inside (its part inside the outline),
 * area_m2 }].
 */
export function openingPlan(passages, buildings) {
  const out = new Map();
  for (const p of passages) for (const t of p.buildings) {
    const b = buildings.find((x) => x.key === t.key);
    if (!b) continue;
    const w = p.width_m + 2 * OPENING_MARGIN_M;
    const outside = (q) => !pointInMultiPolygon(q, b.footprint) || edgeDistance(q, b.footprint) <= ON_EDGE_M;
    // The way cut in stretches, its first and last run on past an end on
    // or outside the outline (no sliver of a piece at a portal).
    const stretches = cutAlong(p.line, PIECE_M);
    stretches[0] = extended(stretches[0], outside(p.line[0]), false, w);
    stretches[stretches.length - 1] = extended(stretches.at(-1), false, outside(p.line.at(-1)), w);
    stretches.forEach((stretch, n) => {
      let ribbon = [];
      for (const part of ribbonParts(stretch, w, p.key, { caps: [n === 0, n === stretches.length - 1] })) ribbon = combine(ClipType.Union, ribbon, part);
      const inside = intersect(ribbon, b.footprint);
      if (area(inside) <= 0.01) return;
      if (!out.has(t.key)) out.set(t.key, []);
      out.get(t.key).push({ way: p.key, n, line: stretch, ribbon, inside, area_m2: round3(area(inside)) });
    });
  }
  return out;
}

// A line cut into stretches of at most `step` metres (as even as they come),
// each cut inside a segment (never at a bend, whose outer sector then stays
// with the stretch it lies in).
function cutAlong(line, step) {
  const total = lineLength(line);
  const n = Math.max(1, Math.ceil(total / step));
  const S = [0];
  for (let k = 1; k < line.length; k += 1) S.push(S[k - 1] + Math.hypot(line[k][0] - line[k - 1][0], line[k][1] - line[k - 1][1]));
  const cuts = Array.from({ length: n - 1 }, (_, k) => ((k + 1) * total) / n).map((s) => {
    // (Moved off a vertex by a decimetre.)
    const at = S.findIndex((v) => Math.abs(v - s) < 0.05);
    return at >= 0 ? s + 0.1 : s;
  });
  const pointAt = (s) => {
    let k = 1;
    while (k < line.length - 1 && S[k] < s) k += 1;
    const t = (s - S[k - 1]) / (S[k] - S[k - 1] || 1);
    return [line[k - 1][0] + t * (line[k][0] - line[k - 1][0]), line[k - 1][1] + t * (line[k][1] - line[k - 1][1])];
  };
  const bounds2 = [0, ...cuts, total];
  const out = [];
  for (let k = 1; k < bounds2.length; k += 1) {
    const [a, b] = [bounds2[k - 1], bounds2[k]];
    const pts = [pointAt(a), ...line.filter((_, i) => S[i] > a + 1e-9 && S[i] < b - 1e-9), pointAt(b)];
    if (lineLength(pts) > 0.01) out.push(pts);
  }
  return out;
}

/**
 * Each opening piece's height (rule d), once the ground is drawn: the
 * highest drawn ground under its stretch of the way (every metre, on its
 * centre line and edges, inside the outline) plus its way's clearance (its
 * maxheight tag, else the decks' guess rule's: 4.5 m over a vehicle road,
 * 2.5 m on foot, PROVISIONAL), at least SLAB_M under the building's top
 * (capped there). pieces: openingPlan's for one building; ways: Map key →
 * { width_m, tags }; groundAt(x, y); building: { top_m, underside_m (a
 * raised base's, or null) }. Returns the pieces with { cut, ceiling_m,
 * floor_m: [lowest, highest], clearance_m, height_source, capped, why }:
 * not cut where its way passes under a raised base, or there is no room
 * under the roof.
 */
export function openingCeilings(pieces, ways, groundAt, building) {
  return pieces.map((piece) => {
    const w = ways.get(piece.way);
    const half = w.width_m / 2;
    let [hi, lo] = [-Infinity, Infinity];
    // (Its part's own corners read too, so a short piece is never left unread.)
    for (const q of piece.inside.flatMap((polygon) => polygon[0])) {
      const z = groundAt(q[0], q[1]);
      if (z != null) [hi, lo] = [Math.max(hi, z), Math.min(lo, z)];
    }
    const L = lineLength(piece.line);
    for (let s = 0; s <= L + 1e-9; s += 1) {
      let [k, rest] = [1, Math.min(s, L)];
      for (; k < piece.line.length - 1; k += 1) {
        const l = Math.hypot(piece.line[k][0] - piece.line[k - 1][0], piece.line[k][1] - piece.line[k - 1][1]);
        if (rest <= l) break;
        rest -= l;
      }
      const [a, b] = [piece.line[k - 1], piece.line[k]];
      const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
      const u = [(b[0] - a[0]) / l, (b[1] - a[1]) / l];
      const c = [a[0] + u[0] * rest, a[1] + u[1] * rest];
      for (const off of [0, half, -half]) {
        const q = [c[0] - u[1] * off, c[1] + u[0] * off];
        if (!pointInMultiPolygon(q, piece.inside)) continue;
        const z = groundAt(q[0], q[1]);
        if (z == null) continue;
        [hi, lo] = [Math.max(hi, z), Math.min(lo, z)];
      }
    }
    const maxheight = maxheightOf(w.tags);
    const vehicle = ROAD_CLASSES.vehicle[w.tags.highway] != null;
    const clearance = maxheight ?? (vehicle ? CLEARANCE_M.vehicle : CLEARANCE_M.other);
    const unread = maxheightNotRead(w.tags);
    const source = maxheight != null ? `its maxheight tag (${w.tags.maxheight})` : `PROVISIONAL: the clearance the decks' guess rule leaves over ${vehicle ? "a vehicle road" : "a way on foot"} (${clearance} m)${unread != null ? `; its maxheight=${unread} cannot be read as metres` : ""}`;
    const base = { ...piece, clearance_m: clearance, height_source: source };
    if (hi === -Infinity) return { ...base, cut: false, why: "no drawn ground read under it" };
    let ceiling = hi + clearance;
    const floor = [round3(lo), round3(hi)];
    if (building.underside_m != null && ceiling <= building.underside_m) return { ...base, cut: false, floor_m: floor, why: "its way passes under the building's raised base: no opening needed" };
    const cap = building.top_m - SLAB_M;
    const capped = ceiling > cap;
    if (capped) ceiling = cap;
    if (ceiling <= hi) return { ...base, cut: false, floor_m: floor, why: `no room: the building's top less a slab of ${SLAB_M} m is not over the ground under it` };
    return { ...base, cut: true, ceiling_m: round3(ceiling), floor_m: floor, capped };
  });
}

/**
 * The slabs over a building's openings at levels 0 and 1, as the tiles
 * store them: slabs (openingBoxes' { footprint, ceiling_m }), top_mm (the
 * stored top of the box they are cut in, millimetres). Each slab's base is
 * its ceiling moved up to a whole number of the tiles' decimetres under
 * that top, so both tops are one (at most 0.1 m more headroom than
 * planned); a slab with no decimetre of room is not drawn.
 */
export function slabsUnder(slabs, top_mm) {
  return slabs.flatMap(({ footprint, ceiling_m: ceiling }) => {
    const steps = Math.floor((top_mm - Math.ceil(ceiling * 1000 - 1e-6)) / 100);
    return steps >= 1 ? [{ footprint, base_elevation_m: (top_mm - 100 * steps) / 1000, height_m: steps / 10 }] : [];
  });
}

/**
 * The building as drawn at levels 0 and 1 with its openings (rule d):
 * `rest`, its footprint less every cut piece's ribbon (each polygon a box
 * as before), and `slabs`, over each cut piece's part of the footprint a
 * raised box from the piece's own ceiling (where pieces overlap, a
 * junction or two ways side by side, the higher ceiling holds the overlap,
 * so neither way loses its headroom; the step between two ceilings is the
 * higher box's own wall, a plain face). Each polygon cleaned
 * (cleanPolygons). A piece whose slab will not clean (a sliver between
 * overlapping pieces crossing itself once rounded to the millimetre) is
 * not cut: it is returned in `refused` and the rest cut again without it
 * (its way meets a wall there, listed by the caller). null where the
 * building less its openings will not clean, or no piece is left (the
 * building is then drawn closed, said). And `thin_walls`: the parts of
 * `rest` narrower than MIN_WALL_M (between two openings, or between an
 * opening and the facade), left standing and listed, each over 0.2 m²
 * (smaller ones are the rounding of a corner).
 */
export function openingBoxes(drawn, pieces) {
  const refused = [];
  for (;;) {
    const cut = pieces.filter((p) => p.cut && !refused.includes(p)).sort((a, b) => b.ceiling_m - a.ceiling_m || compareSourceKeys(a.way, b.way) || a.n - b.n);
    if (!cut.length) return null;
    const ribbons = cut.flatMap((p) => p.ribbon);
    const rest = cleanPolygons(difference(drawn, ribbons));
    if (!rest.ok) return null;
    const slabs = [];
    let [taken, bad] = [[], null];
    for (const p of cut) {
      const own = cleanPolygons(difference(intersect(drawn, p.ribbon), taken));
      if (!own.ok) {
        bad = p;
        break;
      }
      for (const polygon of own.polygons) slabs.push({ footprint: [polygon], ceiling_m: p.ceiling_m, way: p.way });
      taken = combine(ClipType.Union, taken, p.ribbon);
    }
    if (bad) {
      refused.push(bad);
      continue;
    }
    const restShape = rest.polygons;
    // (Only beside an opening: a narrow wing of the mapped outline is the map's.)
    const near = shrunkBy(combine(ClipType.Union, ribbons, []), -MIN_WALL_M);
    const thin = restShape.length ? intersect(difference(restShape, openedBy(restShape, MIN_WALL_M / 2)), near).filter((polygon) => area([polygon]) > 0.2) : [];
    return { rest: restShape.map((polygon) => [polygon]), slabs, refused, opened_m2: round3(area(drawn) - area(restShape)), thin_walls: thin.map((polygon) => ({ area_m2: round3(area([polygon])), at: centroid([polygon]).map(round3) })) };
  }
}

// Why a piece openingBoxes refused is not cut.
export const REFUSED_WHY = "its slab (less the higher pieces overlapping it) is not a simple polygon once rounded to the millimetre: this piece not cut, its way meeting a wall here";

/**
 * The walls across drawn ways: each piece openingBoxes refused (marked
 * refused by the caller) is a wall standing across its way, a failure of
 * the build. pieces: [{ building, way, n, inside, refused }]; passages:
 * Map way key → { highway }. Returns [{ way, building, n, highway, at
 * (world), text }].
 */
export function wallsAcrossWays(pieces, passages) {
  return pieces.filter((p) => p.refused).map((p) => {
    const c = centroid(p.inside);
    const at = [round3(c[0]), round3(-c[1])];
    const highway = passages.get(p.way)?.highway ?? null;
    return { way: p.way, building: p.building, n: p.n, highway, at, text: `the passage ${p.way} (${highway}) runs into a wall inside ${p.building} at world ${at.join(", ")}: its opening's piece ${p.n} would not clean into a simple polygon once rounded to the millimetre, so it is not cut` };
  });
}
