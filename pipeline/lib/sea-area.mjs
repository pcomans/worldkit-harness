// The sea area's cells (docs/PLACE.md, sea_area): which cells the map says
// are water only, from its coastline, and of those which hold nothing
// mapped but water and what may stand in the sea: the sea cells. Pure: the
// map's features (osm.mjs readOsmFeatures, plan metres) in, the cells
// sorted into lists out.
//
// - shore: a coastline (natural=coastline) runs into the cell or along its
//   side (a line with length in it grown by a millimetre): land and water.
//   It is built as sea when most of it is water inside the sea area (of the
//   middles of its sixteen parts, at least half), so that the sea reaches the
//   coast (`shore_built`); what stands in it is not drawn. A cell the sea
//   area takes in only partly is read for this alone.
// - Otherwise the cell lies on one side of every coastline: land or water.
//   OpenStreetMap draws the coastline with the land on its left. The side is
//   read at the coastline nearest the cell's middle: the straight way from
//   the middle to that point crosses no coastline (one crossed would be
//   nearer), so the middle is on the side the coastline has there. That
//   holds only if no coastline the map extract left out lies nearer: the
//   way there must lie inside the extract's polygon (`reach`, where the
//   fetch cut the whole map: tools/lib/fetch-plan.mjs clipGeoJson), or the
//   cell is `undecided`, listed with why. So is a cell whose nearest
//   coastline ends there (not joined to another), runs both ways there, or
//   is a closed ring wound clockwise (water inside, land outside: a data
//   error in the map, every such ring listed in `clockwise_rings`).
// - land: left of the coastline. Water: right of it, then what is mapped in
//   the cell (a point in it, a way's line with length in it, an area with
//   area in it) with keys not all known to be water or to describe nothing
//   physical (SEA_KEYS, nonPhysicalKey) is sorted by roleOf (one table,
//   below): what may STAND in the sea (owner, 2026-11-25: "sea, plus what
//   stands on it": a structure over or under the water is one object for
//   the whole place, never the cell's ground), what REFUSES the cell (a
//   pier, jetty or quay without coverage, a water
//   body also mapped as something else; water with a hole in it),
//   and everything else physical, LAND EVIDENCE (an islet, a beach, a land
//   use, a building, a road not on a bridge: most likely reclaimed land or
//   an islet whose coastline is missing or wrong; a kind not in the table
//   is land evidence too). On the bridge is the bridge (owner, 2026-12-09:
//   "On the bridge = bridge"): whatever is mapped on or under a bridge's
//   deck is part of the bridge: it stands with it, never land evidence and
//   never a refusal (a pier foundation under the deck, a station on it).
//   On or under (the lead's reading of the ruling, 2026-12-09) means its
//   part in the cell meets a bridge's outline (man_made=bridge), or lies
//   under a deck way's own line (the deck planner's, decks.mjs deckWays,
//   but a boardwalk: bridge=boardwalk lies over a wetland, which must not
//   turn into water): an area the line passes over, a line it crosses or
//   runs along, a point in the deck's drawn strip. What only meets a
//   strip's edge is beside the bridge and keeps its own role (a pier, a
//   building, a wetland beside the deck; review of S2, 2026-12-09). Water
//   under the deck is still water (its own role).
//   A water cell with land evidence is undecided;
//   one with something that refuses it is `refused`; else it is `sea`, its
//   standing objects listed in `standing`.
// - Two side-by-side cells the coastline puts on opposite sides (land
//   against water) with no coastline in either contradict each other: the
//   coastline is wrong or missing between them; both are undecided.
// Refused and undecided cells are not built; the build lists them and the
// objects standing in sea cells (todo.json sea_area). A map with no
// coastline at all is refused.

import { intersect } from "./booleans.mjs";
import { deckWays } from "./decks.mjs";
import { area, bounds, boundsOverlap, clipLine, lineLength, pointInMultiPolygon, rectangle, ribbonParts, segmentsIntersect } from "./geometry.mjs";
import { isLinePier, pierTag } from "./piers.mjs";
import { findStructures } from "./structures.mjs";
import { compareSourceKeys } from "./util.mjs";
import { BoxIndex } from "./way-geometry.mjs";

// Keys known in a water cell, with the values allowed (true: any value; an
// array: those values; a function: those it accepts), besides the
// non-physical ones (nonPhysicalKey) and a ferry route's, a water's or a
// boundary's own (notSeaTags).
export const SEA_KEYS = {
  // Water.
  natural: ["water", "bay", "strait"], water: true, landuse: ["basin", "reservoir"],
  // A place's label (the sea, a region, a locality), never an island's.
  place: (v) => !["island", "islet"].includes(v),
  // A ferry's route over the water.
  route: ["ferry"],
  // The line water flows or ships go along. A stream or a ditch runs on land.
  waterway: ["river", "tidal_channel", "fairway", "flowline", "dock"],
  // A boundary, a line or an area drawn on the map, nothing built.
  boundary: true, leisure: ["nature_reserve"], admin_level: true, border_type: true, area: ["yes"],
  // A power line over or a cable under the water, and their usual keys.
  power: ["line", "minor_line", "cable"], voltage: true, cables: true, wires: true, circuits: true, frequency: true, location: true, layer: true,
};
const knownValue = (allowed, v) => allowed === true || (typeof allowed === "function" ? allowed(v) : allowed?.includes(v));

// A water body: a feature with one of the water tags.
const WATER_TAGS = { natural: ["water", "bay", "strait"], water: true, landuse: ["basin", "reservoir"], place: ["sea", "ocean"] };
// A boundary: a nature reserve is one, whatever else it is called.
// A marker is a stone or a post, not the line.
const isBoundary = (tags) => (tags.boundary != null && tags.boundary !== "marker") || tags.leisure === "nature_reserve";
const isWaterLine = (tags) => SEA_KEYS.waterway.includes(tags.waterway);
const isWater = (tags) => Object.entries(WATER_TAGS).some(([k, allowed]) => tags[k] != null && knownValue(allowed, tags[k]));

// Two lines meet: a segment of one crosses or touches a segment of the other.
const linesMeet = (a, b) => a.slice(1).some((p, i) => b.slice(1).some((q, j) => segmentsIntersect(a[i], p, b[j], q)));

// What a feature in a water cell with keys not known is: one table, the
// first row whose test its tags pass. "refuses": the cell is refused (not
// built). "stands": the cell is sea, the object standing in it (listed;
// drawn by the steps that draw such structures, once they draw outside the
// outline). Anything else physical is land evidence (LAND_EVIDENCE): the
// cell is undecided. A pier is piers.mjs pierTag's (a lifecycle prefix on
// its key too).
const hasKey = (t, prefix) => Object.keys(t).some((k) => k === prefix || k.startsWith(`${prefix}:`));
export const ROLES = [
  // Resolved decks already have coverage. Missing structures cannot be open water.
  ["refuses", "an unresolved pier, jetty or quay (see todo.json piers.refused)", (t) => pierTag(t) != null],
  // Refuses: the water body itself says more is there than water.
  ["refuses", "the water itself also mapped as something else", (t) => isWater(t)],
  // May stand in the sea.
  ["stands", "a bridge, its supports and anchorages, and what is on its deck", (t) => (hasKey(t, "bridge") && t.bridge !== "no") || t.man_made === "bridge" || ["bridge", "anchorage"].includes(t.building)],
  ["stands", "a tunnel or a tube", (t) => (t.tunnel != null && !["no", "building_passage"].includes(t.tunnel)) || t.man_made === "tunnel"],
  ["stands", "a breakwater or a groyne", (t) => ["breakwater", "groyne"].includes(t.man_made)],
  ["stands", "a seamark, a beacon, a buoy, a mooring or a lighthouse", (t) => hasKey(t, "seamark") || ["beacon", "buoy", "lighthouse", "mooring", "dolphin"].includes(t.man_made) || t.mooring != null],
  ["stands", "a cable or a pipeline", (t) => t.man_made === "pipeline" || t.power === "cable" || t.submarine === "yes"],
];
export const LAND_EVIDENCE = "land evidence: anything else physical (an islet, a beach, rock or a wetland, a land use, a building, a road or path not on a bridge or in a tunnel, a kind not in the table): most likely reclaimed land or an islet whose coastline is missing or wrong";
export const roleOf = (tags) => ROLES.find(([, , test]) => test(tags))?.[0] ?? "land";

// A key that describes nothing physical: what the feature is called, how
// it is referred to or identified, where the data came from, a link to a
// wiki, who runs it, a note to mappers. The rule: its first or last part
// (split at ":") is `name` or ends in `_name`; is `ref` or ends in `_ref`;
// is `id` or ends in `_id`; is `source`; begins with `wiki` (wikidata,
// wikipedia, wikimedia_commons); or is `operator`, `note`, `fixme` or
// `description`. So `name:es`, `alt_name`, `seamark:name`, `gnis:feature_id`
// and `source:geometry` are non-physical; `seamark:type`, `depth` or `salt`
// are not. Keys are read in any case (FIXME, NOTE). An address (`addr:*`)
// is non-physical too, and so is where a place lies or how many live there
// (`is_in:*`, `population`). A seamark's key (`seamark:*`, its name included)
// is never: it marks something in the water.
const NON_PHYSICAL_PART = /^(?:name|.+_name|ref|.+_ref|id|.+_id|source|wiki.*|operator|note|fixme|description|addr|is_in|population)$/u;
export const nonPhysicalKey = (key) => {
  const parts = key.toLowerCase().split(":");
  if (parts[0] === "seamark") return false;
  return NON_PHYSICAL_PART.test(parts[0]) || NON_PHYSICAL_PART.test(parts.at(-1));
};

// Keys that say what the ground is, besides the main ones.
const GROUND_KEYS = ["embankment", "cutting", "landcover", "surface", "wetland", "golf"];

// A feature's tags that are neither known in a water cell nor
// non-physical, as "key=value", sorted. `type` is known on a relation only
// (a multipolygon's or a route's). A ferry route (route=ferry) is a service
// over the water, nothing built: every key it carries is known (its fare,
// its timetable, who may board) but one of OpenStreetMap's main feature
// keys or of their families (MAIN_KEYS, `building:part`: a ferry mapped on
// a road is still a road) and the ground's own (GROUND_KEYS).
// A water body's tags and a boundary's are read the same way: how salt or deep
// the water is, who may enter a reserve and a map import's own marks say
// nothing of the ground.
export const notSeaTags = ({ source_key: key, tags }) => Object.entries(tags).filter(([k, v]) => {
  if (nonPhysicalKey(k) || (k === "type" && key.startsWith("r"))) return false;
  if ((isWater(tags) || isWaterLine(tags) || isBoundary(tags) || (tags.route === "ferry" && k !== "route")) && !k.split(":").some((part) => MAIN_KEYS.includes(part)) && !GROUND_KEYS.includes(k)) return false;
  return !knownValue(SEA_KEYS[k], v);
}).map(([k, v]) => `${k}=${v}`).sort();

// OpenStreetMap's main feature keys (its Map features page), with
// `seamark:type`: what an object is.
const MAIN_KEYS = ["aerialway", "aeroway", "amenity", "barrier", "boundary", "bridge", "building", "craft", "emergency", "geological", "highway", "historic", "landuse", "leisure", "man_made", "military", "natural", "office", "place", "power", "public_transport", "railway", "route", "seamark", "seamark:type", "shop", "sport", "telecom", "tourism", "tunnel", "waterway"];
// A listed feature's kind, for counting (todo.json sea_area): what
// it is, its tags of main feature keys, joined with " + " (known ones too:
// "natural=water"); where none of its not-known keys is one of those, the
// not-known keys follow in brackets ("natural=water (embankment)"); with no main
// key at all, its not-known tags. Only for the list: what a refused cell
// becomes is the owner's decision.
const keyOf = (kv) => kv.slice(0, kv.indexOf("="));
const kindOf = (tags, keys) => {
  const main = Object.entries(tags).filter(([k]) => MAIN_KEYS.includes(k)).map(([k, v]) => `${k}=${v}`).sort();
  if (!main.length) return keys.join(" + ");
  return keys.some((kv) => MAIN_KEYS.includes(keyOf(kv))) ? main.join(" + ") : `${main.join(" + ")} (${keys.map(keyOf).join(", ")})`;
};

// How far a point lies outside bounds, 0 in them.
const offBox = (p, box) => Math.hypot(Math.max(box.min_x - p[0], 0, p[0] - box.max_x), Math.max(box.min_y - p[1], 0, p[1] - box.max_y));

// The side of the coastline nearest `p`: "land" (its left), "water", or a
// refusal's reason. coastWays: every coastline way's { box, segments: [a, b, way key] }.
function sideOf(p, coastWays) {
  let best = Infinity;
  const near = [];
  for (const { box, segments } of coastWays) {
    if (offBox(p, box) > best + 1e-6) continue; // all of it is farther off
    for (const [a, b, key] of segments) {
      const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
      const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (dx * dx + dy * dy)));
      // At an end, the node itself: a + 1 × (b − a) need not be b.
      const q = t === 0 ? a : t === 1 ? b : [a[0] + t * dx, a[1] + t * dy];
      const d = Math.hypot(p[0] - q[0], p[1] - q[1]);
      if (d < best - 1e-9) {
        best = d;
        near.length = 0;
      }
      if (d <= best + 1e-9) near.push({ a, b, key, t, q });
    }
  }
  const left = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]) > 0;
  const inner = near.filter((n) => n.t > 0 && n.t < 1);
  const ways = [...new Set(near.map((n) => n.key))].join(", ");
  if (inner.length) {
    const sides = new Set(inner.map((n) => left(n.a, n.b, p)));
    if (sides.size > 1) return { refused: `the coastline nearest its middle (${ways}) runs both ways there` };
    return { land: [...sides][0], q: inner[0].q, ways };
  }
  // At a node v: the segment coming in and the one going out, of any way
  // (ways join end to start at a shared node). Where the coastline turns
  // left at v the land is the inside of the turn (left of both segments),
  // where it turns right the outside (left of either): at a sharp turn the
  // middle can lie left of one and right of the other. A coastline ending
  // at v has no side there.
  const v = near[0].q;
  const same = (s) => s[0] === v[0] && s[1] === v[1];
  const segments = coastWays.filter((way) => offBox(v, way.box) === 0).flatMap((way) => way.segments);
  const into = segments.filter(([, b]) => same(b));
  const out = segments.filter(([a]) => same(a));
  if (into.length !== 1 || out.length !== 1) return { refused: into.length + out.length === 1 ? `the coastline nearest its middle ends there (${ways})` : `${into.length + out.length} coastline segments meet at the point nearest its middle (${ways})` };
  const [a, b] = [into[0][0], out[0][1]];
  const [l1, l2] = [left(a, v, p), left(v, b, p)];
  return { land: left(a, v, b) ? l1 && l2 : l1 || l2, q: v, ways };
}

// The coastline's closed rings wound clockwise (water inside, land
// outside): the ways of each, followed end to start through shared nodes.
// OpenStreetMap closes a coastline round land counter-clockwise; one wound
// the other way is a data error.
function clockwiseRings(coast) {
  const keyOf = (p) => `${p[0]},${p[1]}`;
  const from = new Map();
  for (const f of coast) {
    const k = keyOf(f.line[0]);
    from.set(k, [...(from.get(k) ?? []), f]);
  }
  const seen = new Set();
  const out = [];
  for (const start of coast) {
    if (seen.has(start)) continue;
    const ring = [];
    let f = start;
    while (f && !ring.includes(f)) {
      ring.push(f);
      const next = from.get(keyOf(f.line.at(-1))) ?? [];
      f = next.length === 1 ? next[0] : null;
    }
    if (f !== start) continue;
    for (const g of ring) seen.add(g);
    const points = ring.flatMap((g) => g.line.slice(1));
    let twice = 0;
    for (let k = 0; k < points.length; k += 1) {
      const [a, b] = [points[k], points[(k + 1) % points.length]];
      twice += a[0] * b[1] - b[0] * a[1];
    }
    if (twice < 0) out.push(ring.map((g) => g.source_key).sort(compareSourceKeys));
  }
  return out;
}

/**
 * cells: [{ code, rect: [west, south, east, north], partly? }] in plan metres,
 * the sea area's cells off the outline (partly: not wholly in it); within(p):
 * whether a plan point is in the sea area; features: osm.mjs readOsmFeatures;
 * reach: the extract's polygon in plan metres (a multipolygon). Returns
 * { sea, shore, shore_built (the shore cells built as sea), land, undecided: [{ code, why, features? }], refused and
 * standing: [{ code, features: [{ key, keys | why, kind, role,
 * leaves_extract? }] }], clockwise_rings: [[way keys]] }, each sorted by
 * code (standing: sea cells with objects in them). Throws when there are
 * cells and the map has no coastline at all.
 */
export function seaAreaCells({ cells, features, reach, within }) {
  const coast = features.filter((f) => f.tags.natural === "coastline" && f.line?.length >= 2);
  if (cells.length && !coast.length) throw new Error("sea area: the map has no coastline (natural=coastline) to tell its cells' water from land: cut the extract to take in the coast round the sea area (tools/fetch_place.mjs)");
  const coastWays = coast.map((f) => ({ box: bounds([[f.line]]), segments: f.line.slice(1).map((b, k) => [f.line[k], b, f.source_key]) }));
  const rings = clockwiseRings(coast);
  const wrongWay = new Map(rings.flatMap((ring) => ring.map((key) => [key, ring])));
  const outside = (p) => !pointInMultiPolygon(p, reach);
  // On the bridge (above): every bridge outline (man_made=bridge, an area),
  // and every deck way the deck planner has (decks.mjs deckWays) but a
  // boardwalk, the one exception (bridge=boardwalk: a walkway over a
  // wetland, which must not turn the wetland into water): its own line,
  // and for a point its strip as the build draws it (the road's width,
  // else 6 m).
  const outlines = features.filter((f) => f.tags.man_made === "bridge" && f.area).map((f) => ({ shape: f.area, box: bounds(f.area) }));
  const decks = deckWays(features, findStructures(features)).filter((d) => d.feature.tags.bridge !== "boardwalk").map((d) => {
    const box = bounds([[d.feature.line]]);
    const w = d.width_m;
    return { line: d.feature.line, box, strip: ribbonParts(d.feature.line, w, d.key), strip_box: { min_x: box.min_x - w, min_y: box.min_y - w, max_x: box.max_x + w, max_y: box.max_y + w } };
  });
  // Which side of the coastline a point lies on: { land } or
  // { why }, the reason it cannot be told.
  const decide = (p) => {
    const side = sideOf(p, coastWays);
    if (side.refused) return { why: side.refused };
    const ring = side.ways.split(", ").map((key) => wrongWay.get(key)).find(Boolean);
    if (ring) return { why: `the coastline nearest its middle (${side.ways}) is a closed ring wound clockwise (${ring.join(", ")}): water inside, land outside, a data error in the map` };
    const way = [p, side.q];
    if (lineLength(way) > 0 && Math.abs(clipLine(way, reach).reduce((sum, piece) => sum + lineLength(piece), 0) - lineLength(way)) > 1e-6) {
      return { why: `the coastline nearest its middle (${side.ways}, ${Math.round(lineLength(way))} m off) lies past the map extract's edge on the way there, so a coastline the extract left out could be nearer` };
    }
    return { land: side.land };
  };
  // Whether most of a cell the coastline runs through is water inside the sea area.
  const mostlySea = ([x0, y0, x1, y1]) => {
    const middles = [1, 3, 5, 7].flatMap((u) => [1, 3, 5, 7].map((v) => [x0 + (u / 8) * (x1 - x0), y0 + (v / 8) * (y1 - y0)]));
    return middles.filter((p) => within(p) && decide(p).land === false).length >= 8;
  };
  // What may be in a cell, by bounds, in the map's order: the tests below
  // decide. A cell is some 300 m and the index's own cells 8 m, so it is
  // given everything at a fortieth of its size.
  const indexed = (list) => {
    const index = new BoxIndex();
    const small = ({ min_x, min_y, max_x, max_y }) => [min_x / 40, min_y / 40, max_x / 40, max_y / 40];
    for (const feature of list) {
      const { point, line, area: shape } = feature;
      const parts = [...(point ? [[[point]]] : []), ...(line?.length ? [[line]] : []), ...(shape ?? [])];
      if (parts.length) index.add(small(bounds(parts)), feature);
    }
    return (box) => index.near(small(box));
  };
  const [coastNear, featuresNear] = [indexed(coast), indexed(features)];
  const result = new Map(); // code -> { what, why?, features?, side }
  const sorted = [...cells].sort((a, b) => compareSourceKeys(a.code, b.code));
  for (const { code, partly, rect: [x0, y0, x1, y1] } of sorted) {
    const rect = rectangle(x0, y0, x1, y1);
    const box = { min_x: x0, min_y: y0, max_x: x1, max_y: y1 };
    const crosses = (line, r = rect, b = box) => boundsOverlap(bounds([[line]]), b) && clipLine(line, r).some((piece) => lineLength(piece) > 0);
    // A coastline along the cell's side is shore too: the cell grown by a millimetre.
    const grown = rectangle(x0 - 0.001, y0 - 0.001, x1 + 0.001, y1 + 0.001);
    const grownBox = { min_x: x0 - 0.001, min_y: y0 - 0.001, max_x: x1 + 0.001, max_y: y1 + 0.001 };
    if (coastNear(grownBox).some((f) => crosses(f.line, grown, grownBox))) {
      result.set(code, { what: "shore", built: mostlySea([x0, y0, x1, y1]) });
      continue;
    }
    if (partly) continue;
    const side = decide([(x0 + x1) / 2, (y0 + y1) / 2]);
    if (side.why) {
      result.set(code, { what: "undecided", why: side.why });
      continue;
    }
    if (side.land) {
      result.set(code, { what: "land", side: "land" });
      continue;
    }
    const mapped = featuresNear(box).flatMap((feature) => {
      const { point, line, area: shape } = feature;
      const inCell = (point != null && pointInMultiPolygon(point, rect))
        || (line?.length >= 2 && crosses(line))
        || (shape != null && boundsOverlap(bounds(shape), box) && area(intersect(shape, rect)) > 0);
      if (!inCell) return [];
      const keys = notSeaTags(feature);
      if (keys.length) {
        // On the bridge is the bridge: its part in the cell under a deck
        // way's own line (an area it passes over, a line it crosses or runs
        // along) or meeting a bridge's outline (an area with area in it, a
        // line with length in it), or a point in an outline or a deck's
        // strip, stands with the bridge, whatever it is but water. Only
        // meeting a strip's edge, drawn from a guessed width, is beside the
        // bridge, not on it. Read on the part in the cell only; nothing is
        // cut: the object stays whole for whatever draws it.
        const vertices = point ? [point] : line ?? shape.flatMap((polygon) => polygon[0]);
        const nearOutlines = outlines.filter((o) => boundsOverlap(o.box, box));
        const nearDecks = decks.filter((d) => boundsOverlap(point ? d.strip_box : d.box, box));
        const pieces = line ? clipLine(line, rect) : [];
        const part = shape && !point && !line && (nearOutlines.length || nearDecks.length) ? intersect(shape, rect) : null;
        const onBridge = !isWater(feature.tags) && (point
          ? nearOutlines.some((o) => pointInMultiPolygon(point, o.shape)) || nearDecks.some((d) => d.strip.some((part) => pointInMultiPolygon(point, part)))
          : line
            ? pieces.some((piece) => nearOutlines.some((o) => clipLine(piece, o.shape).some((q) => lineLength(q) > 0)) || nearDecks.some((d) => linesMeet(piece, d.line)))
            : part != null && (nearOutlines.some((o) => area(intersect(part, o.shape)) > 0) || nearDecks.some((d) => clipLine(d.line, part).some((q) => lineLength(q) > 0))));
        const role = onBridge || isLinePier(feature) ? "stands" : roleOf(feature.tags);
        // A standing structure that runs past the extract's edge: ways of it
        // lying wholly outside are not in the map.
        return [{ key: feature.source_key, keys, kind: kindOf(feature.tags, keys), role, ...(role === "stands" && vertices.some(outside) ? { leaves_extract: true } : {}) }];
      }
      const hole = isWater(feature.tags) && shape?.some(([, ...holes]) => holes.some((ring) => area(intersect([[ring]], rect)) > 0));
      return hole ? [{ key: feature.source_key, why: "a hole in it inside the cell", kind: "a hole in a water area", role: "refuses" }] : [];
    });
    if (mapped.some((f) => f.role === "refuses")) result.set(code, { what: "refused", features: mapped, side: "water" });
    else if (mapped.some((f) => f.role === "land")) {
      const land = mapped.filter((f) => f.role === "land");
      result.set(code, { what: "undecided", why: `land evidence in a water cell: ${land.map((f) => `${f.key} (${f.kind})`).join("; ")}: most likely reclaimed land or an islet whose coastline is missing or wrong`, features: mapped, side: "water" });
    } else result.set(code, { what: "sea", features: mapped, side: "water" });
  }
  // Side-by-side cells on opposite sides of the coastline with none in
  // either: the coastline is wrong or missing between them.
  const byCode = new Map(sorted.map((c) => [c.code, c.rect]));
  const touch = (a, b) => {
    const e = 0.0005;
    const overlapX = Math.min(a[2], b[2]) - Math.max(a[0], b[0]);
    const overlapY = Math.min(a[3], b[3]) - Math.max(a[1], b[1]);
    return (overlapY > e && (Math.abs(a[2] - b[0]) < e || Math.abs(b[2] - a[0]) < e)) || (overlapX > e && (Math.abs(a[3] - b[1]) < e || Math.abs(b[3] - a[1]) < e));
  };
  const decided = [...result].filter(([, r]) => r.side);
  const contradicted = new Map();
  for (const [a, ra] of decided) {
    for (const [b, rb] of decided) {
      if (a < b && ra.side !== rb.side && touch(byCode.get(a), byCode.get(b))) {
        contradicted.set(a, [...(contradicted.get(a) ?? []), b]);
        contradicted.set(b, [...(contradicted.get(b) ?? []), a]);
      }
    }
  }
  for (const [code, others] of contradicted) {
    const r = result.get(code);
    result.set(code, { what: "undecided", why: `the coastline puts it on the ${r.side} side and its neighbour ${others.join(", ")} on the other, with no coastline in either: the coastline is wrong or missing between them` });
  }
  const out = { sea: [], shore: [], shore_built: [], land: [], undecided: [], refused: [], standing: [], clockwise_rings: rings };
  for (const { code } of sorted) {
    const r = result.get(code);
    if (!r) continue;
    if (r.built) out.shore_built.push(code);
    if (r.what === "undecided") out.undecided.push({ code, why: r.why, ...(r.features ? { features: r.features } : {}) });
    else if (r.what === "refused") out.refused.push({ code, features: r.features });
    else out[r.what].push(code);
    if (r.what === "sea" && r.features.length) out.standing.push({ code, features: r.features });
  }
  return out;
}
