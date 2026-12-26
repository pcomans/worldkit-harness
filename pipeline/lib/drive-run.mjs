// Running the drive check on a build (docs/DRIVE-CHECK.md): for the
// command (pipeline/check-decks.mjs) from a place file, and for the build
// (build-slice.mjs) from what it has loaded already.

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { groundOverSlabs, judgeRoute, lineLength } from "./drive-check.mjs";
import { bridgeRoutes, checkBridges, checkPassages, passageRoutes, readBuildCollision, readBuildSurfaces } from "./drive-routes.mjs";
import { carMayUse, classify, structureWidth } from "./classify.mjs";
import { pointInMultiPolygon } from "./geometry.mjs";
import { readOsmFeatures } from "./osm.mjs";
import { loadPlace, placeWater, surveyWater, validatePlace } from "./place.mjs";
import { placeLand } from "./piers.mjs";
import { createProjection } from "./projection.mjs";
import { tileAt, tileId } from "./quad-grid.mjs";
import { readAsDrawn } from "./passages.mjs";
import { floodRoads, obstacleIndex } from "./road-flood.mjs";
import { findStructures } from "./structures.mjs";
import { createTerrainSurface } from "./terrain-surface.mjs";
import { correctSurvey } from "./ground-at-buildings.mjs";
import { loadPlaceTerrain } from "./terrain-raster.mjs";
import { cellOfPlan } from "./world-tree.mjs";
import { refuseStagedBuild } from "./staged-build.mjs";
import { samplesAlong } from "./suspects.mjs";

const round2 = (v) => Math.round(v * 100) / 100;

// The place and its map as the build reads them.
function loadedMap(placePath) {
  const place = loadPlace(placePath);
  validatePlace(place, { path: placePath });
  const projection = createProjection(place.origin);
  const mapFeatures = [...readOsmFeatures(place.osm, projection, place.road_surveys)];
  // The place's land: its outline and accepted pier coverage
  // (piers.mjs placeLand), as the build reads it.
  const { land: clip } = placeLand(place, projection, mapFeatures, placePath);
  // A drawn building passage is a road on the ground, not a tunnel (passages.mjs readAsDrawn).
  const asRead = readAsDrawn(mapFeatures, clip);
  return { place, projection, mapFeatures, clip, features: asRead.features, asRead };
}
// And its survey.
function loaded(placePath) {
  const { place, projection, mapFeatures, clip, features, asRead } = loadedMap(placePath);
  const raster = loadPlaceTerrain(place, surveyWater(place));
  correctSurvey({ raster, projection, mapFeatures, water: placeWater(place) });
  const surface = createTerrainSurface({ raster, projection, gridM: place.terrain_grid_m });
  return { place, projection, clip, surface, features, structures: findStructures(features), asRead };
}
// In the place, and (a cut-down build: built, else null) in the grid cells it
// built (T2 ids, 16/<x>/<y>): the cell holding the point's longitude and latitude.
const placeTest = ({ projection, clip, built }) => (p) => {
  if (!pointInMultiPolygon(p, clip)) return false;
  if (!built) return true;
  const { x, y } = tileAt(16, ...projection.toLonLat(p));
  return built.has(tileId(16, x, y));
};
// The drawn vehicle passages and their buildings' drawn outlines, for the drive check.
const passagesOf = (asRead) => ({
  passages: asRead.plan.passages.filter((p) => p.status === "drawn" && p.vehicle).map((p) => ({ key: p.key, buildings: p.buildings.map((b) => b.key) })),
  outlines: new Map(asRead.outlines.map((b) => [b.key, b.footprint])),
});

/**
 * The drive check of a build's bridges, from its loaded parts; and of its
 * drawn passages through buildings (passages: [{ key, buildings }], their
 * buildings' drawn outlines in outlines: docs/DRIVE-CHECK.md, Passages).
 */
// A line's stretch from lo to hi m along it.
function lineBetween(line, lo, hi) {
  const out = [];
  let s = 0;
  const at = (a, b, t) => [a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])];
  for (let k = 1; k < line.length; k += 1) {
    const [a, b] = [line[k - 1], line[k]];
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (l > 0 && s + l >= lo && s <= hi) {
      if (!out.length) out.push(at(a, b, Math.max(0, (lo - s) / l)));
      out.push(at(a, b, Math.min(1, (hi - s) / l)));
    }
    s += l;
  }
  return out;
}

/**
 * The widths the structure files draw their borne ways at, from their
 * listing as todo.json `structures` holds it (docs/STRUCTURES.md): Map key →
 * [{ from, to, width_m }] (metres along the way's own line, in order). A
 * file outside the build bears nothing here. A stretch of a way borne twice
 * is refused, naming the way (the build refuses it first).
 */
export function borneWidths(listing) {
  if (!Array.isArray(listing)) throw new Error("borneWidths: the structures listing (todo.json structures) is a list");
  const out = new Map();
  for (const file of listing) {
    if (file.outside_this_build) continue;
    for (const r of file.roadways ?? []) {
      if (!(r.width_m > 0)) throw new Error(`structure ${file.id}: roadway ${r.id}: no width_m to judge its ways at`);
      for (const w of r.ways ?? []) {
        if (!Array.isArray(w.s) || w.s.length !== 2 || !(w.s[1] > w.s[0])) throw new Error(`structure ${file.id}: roadway ${r.id}: ${w.key}: no range s [from, to] listed`);
        out.set(w.key, [...(out.get(w.key) ?? []), { from: w.s[0], to: w.s[1], width_m: r.width_m }].sort((a, b) => a.from - b.from));
      }
    }
  }
  for (const [key, ranges] of out) for (let k = 1; k < ranges.length; k += 1) if (ranges[k].from < ranges[k - 1].to - 1e-3) throw new Error(`${key}: borne twice from ${ranges[k].from} to ${Math.min(ranges[k].to, ranges[k - 1].to)} m (two roadways listing it)`);
  return out;
}

export function driveCheckWith({ out, features: mappedFeatures, structures: mapped, clip, projection, surface, overrides = {}, built = null, decks = null, passages = [], outlines = new Map(), seeThroughClass, borne }) {
  // The widths the structure files draw their borne ways at (borneWidths):
  // given by both callers, never assumed absent.
  if (!(borne instanceof Map)) throw new Error("driveCheckWith: borne is the structure files' widths (borneWidths), a Map, not given");
  const inPlace = placeTest({ projection, clip, built });
  const passageKeys = new Set(passages.map((p) => p.key));
  // From the build's deck list (todo.json decks): which ways it draws as
  // decks (their missing stretches then holes), and its reason for each it
  // does not; nothing else of the planner's is read.
  const intended = new Set((decks ?? []).filter((d) => d.status === "measured" || d.status === "guess").map((d) => d.key));
  // A deck with a hidden run not drawn (decks.mjs hiddenSpan): driven along
  // its drawn stretch only (from its first drawn end to its last), so the
  // stretch not drawn is no hole and its drawn end there an end.
  // At a cut, its end is the listed end's point (world, to the millimetre
  // the tiles hold), so the route starts or ends on the slab's end row; at
  // an end not cut, the map's own node, so it runs on as before.
  const drawnStretch = new Map((decks ?? []).filter((d) => intended.has(d.key) && d.lists?.hidden_not_drawn?.length && d.lists?.ends?.length).map((d) => {
    const [first, last] = [d.lists.ends.reduce((a, e) => (e.s < a.s ? e : a)), d.lists.ends.reduce((a, e) => (e.s > a.s ? e : a))];
    const cut = new Set(d.lists.hidden_not_drawn.map((c) => c.end));
    return [d.key, { lo: first.s, hi: last.s, from: cut.has("start") ? [first.at[0], -first.at[1]] : null, to: cut.has("end") ? [last.at[0], -last.at[1]] : null }];
  }));
  const features = drawnStretch.size ? mappedFeatures.map((f) => {
    const d = drawnStretch.get(f.source_key);
    if (!d || !f.line) return f;
    const line = lineBetween(f.line, d.from ? d.lo : 0, d.to ? d.hi : Infinity);
    return { ...f, line: [d.from ?? f.line[0], ...line.slice(1, -1), d.to ?? f.line.at(-1)] };
  }) : mappedFeatures;
  const reasons = new Map((decks ?? []).filter((d) => d.status === "not_drawn" || d.status === "on_ground").map((d) => [d.key, d.status === "on_ground" ? `drawn as a road on the ground: ${d.why}` : d.why]));
  // A ground way the build draws as a deck (between two decks, decks.mjs decksBetween; or from its hand profile): a structure way here too.
  const added = (decks ?? []).filter((d) => intended.has(d.key) && !mapped.ways.has(d.key)).map((d) => [d.key, d.structure]);
  const structures = added.length ? { ...mapped, ways: new Map([...mapped.ways, ...added]) } : mapped;
  const lines = features.filter((f) => f.line?.length >= 2 && (structures.ways.has(f.source_key) || passageKeys.has(f.source_key))).map((f) => f.line);
  const index = readBuildSurfaces(out, { projection, near: lines, reach: 60 });
  const bridges = bridgeRoutes({ features, structures, index, inPlace, intended, reasons, borne, mapLines: new Map(mappedFeatures.filter((f) => borne.has(f.source_key) && f.line).map((f) => [f.source_key, f.line])) });
  const cellOf = (p) => cellOfPlan(projection, p);
  const options = { overrides, surveyAt: (p) => surface.elevationAt(p[0], p[1]), cellOf, inPlace };
  const checked = checkBridges(index, bridges, options);
  // The ground over any slab's top read (see-through: drive-check.mjs
  // groundOverSlabs), each spot classed by the build's tubes (tube.mjs
  // seeThroughClasses); null where the caller has no tube plan to class
  // them by (the standalone check), said so in its line.
  if (seeThroughClass !== null && typeof seeThroughClass !== "function") throw new Error("driveCheckWith: seeThroughClass is a function (tube.mjs seeThroughClasses) or null (not classed), not given");
  const seeThrough = groundOverSlabs(index).map((x) => ({ ...x, cell: cellOf(x.at), class: seeThroughClass ? seeThroughClass(x) : null }));
  if (!passages.length) return { ...checked, see_through: seeThrough };
  const throughs = checkPassages(index, passageRoutes({ features, structures, passages, outlines }), options);
  return { bridges: checked.bridges, passages: throughs.passages, see_through: seeThrough, summary: { ...checked.summary, passages: throughs.summary } };
}

/** The drive check of a build's bridges, from a place file. */
export function driveCheck(placePath, out) {
  refuseStagedBuild(out, "the drive check");
  const l = loaded(placePath);
  const todo = existsSync(join(out, "todo.json")) ? JSON.parse(readFileSync(join(out, "todo.json"), "utf8")) : {};
  return driveCheckWith({ out, ...l, overrides: l.place.road_limits ?? {}, decks: todo.decks?.decks ?? null, built: builtCells(out), ...passagesOf(l.asRead), seeThroughClass: null, borne: borneWidths(todo.structures ?? []) });
}

/** Every road of a build a car may use, flooded from the car's start (road-flood.mjs): what it returns, with places as [lon, lat]. */
export function roadReport(placePath, out) {
  refuseStagedBuild(out, "the road flood");
  const { projection, clip, features } = loadedMap(placePath);
  const inPlace = placeTest({ projection, clip, built: builtCells(out) });
  const { roads, tunnels } = roadsToDrive(features, inPlace);
  const { car_start: car } = JSON.parse(readFileSync(join(out, "world.json"), "utf8"));
  const start = car ? { p: [car.position[0], -car.position[2]], z: car.position[1] } : null;
  const found = floodRoads({ roads, index: obstacleIndex(readBuildCollision(out, projection)), start, inPlace });
  const placed = (list) => list.map((x) => ({ ...x, at: projection.toLonLat(x.at) }));
  return { ...found, tunnels: placed(tunnels), ...Object.fromEntries(["stops", "ends", "edges", "tilts", "islands"].map((k) => [k, placed(found[k])])) };
}

/**
 * The roads a car may use: those the flood follows, and those in a tunnel
 * with a part in the place, which it cannot (the ground over a tunnel is not
 * its road): { roads: [{ key, line, width_m }], tunnels: [{ key, at }] }.
 */
export function roadsToDrive(features, inPlace) {
  const roads = [], tunnels = [];
  for (const f of features) {
    if (!(f.line?.length >= 2) || !carMayUse(f.tags)) continue;
    const { tunnel, ...open } = f.tags;
    if (classify({ ...f, tags: open })?.road_class !== "vehicle") continue;
    const drawn = classify(f);
    if (drawn) roads.push({ key: f.source_key, line: f.line, width_m: drawn.width_m ?? structureWidth(f.tags) });
    else {
      const inside = samplesAlong(f.line, 1).find(({ p }) => inPlace(p));
      if (inside) tunnels.push({ key: f.source_key, at: inside.p });
    }
  }
  return { roads, tunnels };
}

/** The flood's lines for the console. */
export function roadReportLines({ stops, ends, edges, tilts, islands, tunnels, reached_m, driven_m, roads_m }) {
  const at = (x) => `${x.at[1].toFixed(6)},${x.at[0].toFixed(6)}`;
  return [
    ...stops.map((x) => `  STOP ${x.why} on ${x.key} at ${at(x)}, height ${x.z === null ? "unknown" : x.z.toFixed(1)}: no way on for ${x.dry_m} m`),
    ...islands.map((x) => `  not reached${x.open ? " (leaves the build)" : ""}: ${x.length_m} m of ${x.ways.join(" ")} from ${at(x)}`),
    ...edges.map((x) => `  edge on ${x.key} at ${at(x)}, height ${x.z.toFixed(1)}`),
    ...tilts.map((x) => `  leans ${Math.round(x.slope * 100)} % to one side: ${x.key} at ${at(x)}`),
    ...tunnels.map((x) => `  not judged, in a tunnel: ${x.key} from ${at(x)}`),
    ...ends.map((x) => `  ends at a ${x.why}: ${x.key} at ${at(x)}`),
    `roads: ${reached_m} of ${roads_m} m reached from the car's start, ${driven_m} m driven at all; ${stops.length} stops, ${islands.length} not reached, ${edges.length} edges, ${tilts.length} leaning; ${tunnels.length} in a tunnel, not judged`,
  ];
}

// The grid cells a build built (world.json grid_cells, T2 ids): a
// cut-down build (--cells) is judged only there.
function builtCells(out) {
  const world = JSON.parse(readFileSync(join(out, "world.json"), "utf8"));
  if (!Array.isArray(world.grid_cells) || !world.grid_cells.length) throw new Error(`${join(out, "world.json")}: no grid cells listed (grid_cells, the cells the build built); rebuild it with this checkout`);
  return new Set(world.grid_cells);
}

/** The check's lines for the console. */
export function driveCheckLines({ bridges, summary, passages = [], see_through: seeThrough }) {
  const lines = [];
  for (const b of bridges) {
    lines.push(`bridge ${b.id} (${b.cell}): ${b.verdict}${b.criteria.length ? ` (${b.criteria.join(", ")})` : ""}${b.why ? `: ${b.why}` : ""}${b.comfort?.speed_mph != null ? `; peak vertical acceleration ${b.comfort.peak_ms2} m/s² at ${b.comfort.speed_mph} mph` : ""}`);
    for (const f of b.failures) lines.push(`  ${f.flag ? "flag" : "FAIL"} ${f.criterion} at ${f.s} m along ${f.route} (${f.at.join(", ")}, ${f.cell}): ${f.text}`);
  }
  for (const p of passages) {
    lines.push(`passage ${p.id} (${p.cell}) through ${p.buildings.join(", ")}: ${p.verdict}${p.criteria.length ? ` (${p.criteria.join(", ")})` : ""}; headroom at least ${p.headroom_min_m ?? "(no box over it)"} m, needs ${p.need_m} m`);
    for (const f of p.failures) lines.push(`  ${f.flag ? "flag" : "FAIL"} ${f.criterion} at ${f.s} m along ${f.route} (${f.at.join(", ")}, ${f.cell}): ${f.text}`);
  }
  if (!Array.isArray(seeThrough)) throw new Error("the drive check's result has no see_through list (groundOverSlabs): it did not run");
  for (const x of seeThrough) lines.push(`see-through (${x.class ?? "not classed"}) at ${x.at.join(", ")} (${x.cell}): the drawn ground ${x.over_m} m over a slab's top at ${x.top_m} m, nothing drawn between, over ${x.area_m2} m²`);
  const ps = summary.passages;
  lines.push(`drive check: ${summary.bridges} bridges mapped: ${summary.passing} pass, ${summary.failing} fail, ${summary.not_drawn} not drawn${Object.keys(summary.by_criterion).length ? ` (${Object.entries(summary.by_criterion).map(([c, n]) => `${c} ${n}`).join(", ")})` : ""}${ps ? `; ${ps.passages} passages through buildings: ${ps.passing} pass, ${ps.failing} fail${Object.keys(ps.by_criterion).length ? ` (${Object.entries(ps.by_criterion).map(([c, n]) => `${c} ${n}`).join(", ")})` : ""}` : ""}; see-through: ${seeThrough.length} spot${seeThrough.length === 1 ? "" : "s"} where the drawn ground stands over a slab's top${seeThrough.length ? ` (${seeThrough.some((x) => x.class == null) ? "not classed: no tube plan read here" : ["roof", "approach", "other"].map((c) => `${c} ${seeThrough.filter((x) => x.class === c).length}`).join(", ")}; ${round2(seeThrough.reduce((a, x) => a + x.area_m2, 0))} m²)` : ""}`);
  return lines;
}

/**
 * The general criteria over every drawn road on the ground (a report only,
 * not wired into the build): { routes, by_criterion, worst (ten) }.
 */
export function networkReport(placePath, out) {
  const l = loaded(placePath);
  const inPlace = (p) => pointInMultiPolygon(p, l.clip);
  const roads = l.features.filter((f) => f.line?.length >= 2 && classify(f)?.kind === "road" && !l.structures.ways.has(f.source_key) && f.line.some(inPlace));
  const index = readBuildSurfaces(out, { projection: l.projection, near: roads.map((f) => f.line), reach: 10 });
  const cellOf = (p) => cellOfPlan(l.projection, p);
  const by = {};
  const all = [];
  for (const f of roads) {
    if (lineLength(f.line) < 5) continue;
    const r = judgeRoute(index, { id: f.source_key, segments: [{ key: f.source_key, highway: f.tags.highway, deck: false, width_m: classify(f).width_m, line: f.line }], start: {}, end: {}, crossings: [] }, { overrides: l.place.road_limits ?? {}, surveyAt: (p) => l.surface.elevationAt(p[0], p[1]), cellOf, inPlace });
    for (const x of r.failures) {
      const c = x.flag ? `${x.criterion} (flag)` : x.criterion;
      by[c] = (by[c] ?? 0) + 1;
      all.push({ ...x, key: f.source_key, highway: f.tags.highway, ratio: x.limit ? x.value / x.limit : x.value });
    }
  }
  const worst = all.filter((x) => !x.flag).sort((a, b) => b.ratio - a.ratio).slice(0, 10);
  return { routes: roads.length, by_criterion: by, worst };
}
