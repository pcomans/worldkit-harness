import { railSpots } from "./plan-rail-ramps.mjs";
import { noteFootUnderpasses } from "./plan-foot-underpasses.mjs";
import { noteRoadMouths } from "./plan-road-mouths.mjs";
import { clipLine, lineCrossings, pointInMultiPolygon } from "../lib/geometry.mjs";
import { round3 } from "../lib/util.mjs";
import { MAX_MOVE_M } from "../lib/way-check.mjs";
import { ATTACH_M, attributeMoves, project } from "../lib/ground-moves.mjs";
import { structureSpots } from "../lib/unsolved.mjs";
import { endsInAir, noteEndsInAir } from "../lib/ends-in-air.mjs";
import { fittedDescription } from "../walls/diagnostics.mjs";
import { wallGroups } from "../lib/wall-steps.mjs";
import { openBeneath } from "../lib/building-parts.mjs";
import { climbingGround, lookAt, offHits } from "../lib/climbing-ground.mjs";
import { hitIndex } from "../lib/ground-at-buildings.mjs";
import { stairsTooLow } from "../lib/stairs.mjs";
import { BoxIndex, boxOf } from "../lib/way-geometry.mjs";
import { holeAlong, sidewalkHoles } from "../lib/sidewalk-holes.mjs";
import { onlyBefore } from "../lib/piece-spots.mjs";
import { deckTopAt, findSmears, groundSeenIndex, smearAt } from "../lib/decks.mjs";

/** The ground a spot is looked at on, its range along an area's outline, and
 * a map object's own geometry: a way's line, or an area's outer rings' points
 * (for a spot's square in the world tree). */
export function issueQueries({ features, nearSurface, nearGridM, groundHeight }) {
  const featureOf = new Map(features.map((f) => [f.source_key, f]));
  const mapGeometryOf = (key) => {
    const f = featureOf.get(key);
    return f?.line ?? (f?.area ? f.area.flatMap((polygon) => polygon[0]) : null);
  };
  const outlineRange = (shape) => {
    const heights = [];
    for (const polygon of shape) for (const ring of polygon) for (let e = 0; e < ring.length; e += 1) {
      const [a, b] = [ring[e], ring[(e + 1) % ring.length]];
      const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
      for (let t = 0; t < length; t += 1) heights.push(groundHeight(a[0] + ((b[0] - a[0]) * t) / length, a[1] + ((b[1] - a[1]) * t) / length));
    }
    const known = heights.filter((h) => h != null);
    return known.length ? Math.max(...known) - Math.min(...known) : 0;
  };
  return { viewField: { vertexElevation: nearSurface.vertexElevation, gridM: nearGridM }, outlineRange, mapGeometryOf };
}

/** Locate suspect structures, grade changes and discontinuities. */
export function findIssues({
  site: { place, water, inPlace, groundSeen, unmappedWalls },
  world: { decksMeasured, pieces },
  layers: { all, allBuildings, surveyHeight, features, structures, replaced },
  terrain: { walls, nearSurface, graded },
  plans: { nearGridM, groundHeight, structuresPlanned, railRamps, roadMouths, footUnderpasses, stairs, stairsLeft },
  walls: { omittedBarriers, coverage },
  decks: { drawnDecks },
  stairsBuried,
}) {
  // The spots no rule solves (docs/GRADING.md, Unsolved spots), each from
  // what the build found above, with the place's decisions: todo.json.
  const wallLines = new Map(all.barriers.map(({ feature }) => [feature.source_key, feature.line]));
  const { viewField, outlineRange, mapGeometryOf } = issueQueries({ features, nearSurface, nearGridM, groundHeight });
  // Why a road may move far, where the data shows it: a structure way within
  // ATTACH_M of its largest move (the bare-earth survey under or beside a
  // deck is interpolated, or carries the deck).
  const structureLines = features.filter((f) => f.line && structures.ways.has(f.source_key) && structures.ways.get(f.source_key) !== "tunnel");
  const nearStructure = (p) => {
    const near = structureLines.filter((f) => f.line.slice(1).some((b, k) => {
      const a = f.line[k];
      const d = [b[0] - a[0], b[1] - a[1]];
      const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * d[0] + (p[1] - a[1]) * d[1]) / (d[0] ** 2 + d[1] ** 2 || 1)));
      return Math.hypot(p[0] - a[0] - t * d[0], p[1] - a[1] - t * d[1]) < ATTACH_M;
    })).map((f) => f.source_key);
    return near.length ? `; likely cause: it runs under or beside ${near.join(", ")} (a structure), where the bare-earth survey is interpolated or carries the deck` : "";
  };
  const maxMove = graded?.moveLimit ?? place.grading?.max_move_m ?? MAX_MOVE_M;
  const onPiece = (p) => pieces.some(({ ground }) => pointInMultiPolygon(p, ground.footprint));
  const structureItems = [...structureSpots(features, structures, inPlace, graded?.covered, new Map(drawnDecks.map((plan) => [plan.key, plan.status])),
    new Map(drawnDecks.flatMap((plan) => (plan.lists.joins ?? []).map((j) => [`${j.at[0]},${-j.at[1]}`, j.status])))), ...railSpots(railRamps, features, onPiece)];
  noteRoadMouths(structureItems, roadMouths, onPiece);
  noteFootUnderpasses(structureItems, footUnderpasses);
  // A quay's edge at a wall drops into the water, and is no ground.
  const dryGround = (x, y) => { const h = groundHeight(x, y); return h != null && (water == null || h > water + 0.5) ? h : null; };
  const waysAt = Map.groupBy(features.filter((f) => f.line && f.tags.highway).flatMap((f) => [...new Set(f.line.map(String))].map((node) => ({ node, key: f.source_key }))), ({ node }) => node);
  // A list writes a node to the millimetre.
  const lineOf = new Map(drawnDecks.map((plan) => [plan.key, plan.line]));
  const onward = (key, p) => lineOf.get(key).filter((q) => Math.hypot(q[0] - p[0], q[1] - p[1]) < 0.002).flatMap((q) => (waysAt.get(String(q)) ?? []).map((w) => w.key)).filter((k) => k !== key);
  noteEndsInAir(structureItems, endsInAir({ onward, decks: drawnDecks.filter((plan) => !structuresPlanned.owners.has(plan.key)), stairs, onPiece, dry: (p) => inPlace(p) && dryGround(...p) != null, buildings: allBuildings.map((b) => b.drawn).filter((shape) => shape.length),
    topAt: (key) => deckTopAt(drawnDecks.filter((plan) => plan.key !== key)) }));
  // One item per wall (ways joined at their ends are one wall).
  const lacking = new Set(unmappedWalls.map((w) => w.source_key));
  const omittedKeys = new Set(omittedBarriers.map((span) => span.source_key));
  const wallItems = wallGroups(walls, wallLines).map(({ ways: keys, walls: parts }) => {
    const w = parts.reduce((best, x) => (x.step_m > best.step_m ? x : best), parts[0]);
    const length = parts.reduce((sum, x) => sum + x.length_m, 0);
    const retaining = parts.reduce((sum, x) => sum + x.retaining_m, 0);
    const cls = w.barrier_class.replace("_", " ");
    const what = keys.every((k) => lacking.has(k)) ? "a wall the map lacks, invented where the survey shows a vertical face"
      : parts.some((x) => x.barrier_class === "retaining_wall") ? (parts.some((x) => x.suspected) ? "a mapped retaining wall" : "a mapped retaining wall (the survey shows no step across it)")
      : ["fence", "hedge", "guard_rail"].includes(w.barrier_class) ? `a suspected wall under a ${cls}` : "a suspected retaining wall";
    // A piece that replaces one of its ways (docs/PIECES.md) removes the
    // map's line in its footprint; what the piece builds there is its own.
    const by = pieces.filter(({ piece }) => keys.some((k) => (piece.replaces ?? []).includes(k)) ).map(({ piece }) => piece.id);
    const whole = by.length > 0 && keys.every((k) => (replaced.barriers.get(k) ?? []).length > 0 && clipLine(wallLines.get(k), replaced.barriers.get(k), { outside: true }).length === 0);
    const omitted = keys.filter((k) => omittedKeys.has(k));
    const fitted = fittedDescription(coverage, keys, by, omitted);
    const drawn = fitted ?? (omitted.length
      ? `omitted distorted stretches of ${omitted.join(", ")} (see omitted_barriers)${by.length ? `, with replacements by ${by.join(", ")} in their footprints` : ""}`
      : by.length === 0 ? `drawn as the map's thin ${cls} line on the ground`
      : whole ? `replaced by the piece ${by.join(", ")}`
        : `replaced by the piece ${by.join(", ")} in its footprint; outside it drawn as the map's thin ${cls} line on the ground`);
    // The largest step across a way of it that nothing holds: no wall fitted
    // to it stands (walls.json accounts for those that do; one outside the
    // cells built has nothing in scope), nor is the step in a piece's
    // footprint. Only a graded build fits walls.
    const held = (x) => {
      const row = coverage?.[x.source_key];
      return (row && (row.in_scope_m === 0 || row.inPlace > 0 || row.roadContact.existing > 0)) || pointInMultiPolygon(x.at, replaced.barriers.get(x.source_key) ?? []);
    };
    const missing = !graded ? 0 : Math.max(0, ...parts.filter((x) => x.suspected && !held(x)).map((x) => x.step_m));
    return {
      id: `retaining_wall:${keys[0]}`, kind: "retaining_wall", at: w.at, line: wallLines.get(w.source_key), lines: keys.map((k) => wallLines.get(k)), ways: keys,
      did: `${drawn}${keys.length > 1 ? ` (${keys.length} ways joined end to end)` : ""}; the survey steps up to ${round3(w.step_m)} m across it${w.high_side ? ` (high on its ${w.high_side}${w.agrees_with_osm === false ? ", against OSM's convention for a retaining wall" : ""})` : ""} over ${round3(retaining)} m of its ${round3(length)} m: ${what}${fitted ? "" : ", left for an artist"}`,
      size_m: 0, size: "the largest ground move within its reach", step_m: round3(w.step_m), length_m: round3(length), retaining_m: round3(retaining),
      ...(missing > 0 && { missing_wall_m: round3(missing) }),
    };
  });
  // The smears under decks found with the large moves (below).
  const deckSmears = [];
  // Sidewalks over a hole in the survey, each sized by what is left of the
  // hole in the ground as drawn: a piece that fills it leaves none.
  const holeItems = sidewalkHoles(features, surveyHeight, { skip: structures.ways }).filter((h) => inPlace(h.at)).map((h) => {
    const left = holeAlong(h.line, groundHeight);
    return { id: `sidewalk_in_hole:${h.source_key}`, kind: "sidewalk_in_hole", at: h.at, line: h.line,
      did: `kept the survey's ground, which drops ${round3(h.depth_m)} m under the sidewalk and rises again on every side, over ${h.length_m} m of it: a hole open when the survey was flown, or a real one`,
      size_m: left?.depth_m ?? 0, size: "the depth of the hole along the sidewalk in the ground as drawn", survey_depth_m: round3(h.depth_m), length_m: h.length_m };
  });
  // Buildings whose ground climbs a wall as drawn.
  const standing = allBuildings.filter(({ feature }) => !openBeneath(feature.tags));
  const footprints = new BoxIndex();
  for (const { footprint } of standing) footprints.add(boxOf(footprint.flat(2)), footprint);
  const built = (x, y) => footprints.near([x, y, x, y]).some((shape) => pointInMultiPolygon([x, y], shape));
  const offSeen = groundSeen ? offHits(groundSeen, hitIndex(groundSeen, Array.from({ length: groundSeen.length / 3 }, (_, k) => k))) : undefined;
  const climbFrom = { off: "where the survey hit it", none: "where the ground a few metres out leads (the survey hit no ground there)",
    hit: "where the ground a few metres out leads (the survey hit it at that height: a terrace, or the building's own dock taken for ground)" };
  const climbItems = standing.flatMap(({ feature, footprint }) => {
    const found = climbingGround(footprint, dryGround, built, offSeen);
    return found && inPlace(found.at) ? [{ id: `ground_on_wall:${feature.source_key}`, kind: "ground_on_wall", at: found.at, line: footprint[0][0], look: lookAt(found, (x, y) => !built(x, y) && dryGround(x, y) != null), way: feature.source_key,
      did: `drew the ground ${Math.abs(found.climb_m)} m ${found.climb_m > 0 ? "up" : "down"} at the building's wall, over ${found.length_m} m of it, from ${climbFrom[found.survey]}`,
      size_m: Math.abs(found.climb_m), size: `how far the ground at the wall lies off ${found.survey === "off" ? "the survey's own hits" : "the open ground's own line"}`, survey: found.survey, length_m: found.length_m }] : [];
  });
  const wayLines = new Map(features.filter((f) => f.line).map((f) => [f.source_key, f.line]));
  const stairItems = stairsBuried.map(({ way, at, over_m, area_m2 }) => ({ id: `ground_on_stairs:${way}`, kind: "ground_on_stairs", at, line: wayLines.get(way), way,
    did: `built the flight, and left ground on ${area_m2} m² of its treads`, size_m: over_m, size: "the most the finished ground stands over a tread", area_m2 }));
  stairItems.push(...stairsTooLow(features.filter((f) => f.line && f.tags.highway === "steps"), stairs, stairsLeft).map(({ ways, at, steps, rise_m, short_m }) => ({ id: `stairs_too_low:${ways[0]}`, kind: "stairs_too_low", at, line: wayLines.get(ways[0]), way: ways[0],
    did: `laid ${ways.length > 1 ? `the joined flights ${ways.join(", ")}` : "the flight"} on the ground at its ends, which climbs ${rise_m} m at most (under 0.3 m, it is left out: stairs_left_out), where the map counts ${steps} steps`, size_m: short_m, size: "how much lower the flight is than its mapped steps would climb", rise_m, step_count: steps })));
  const lineOfKey = (key) => wayLines.get(key) ?? null;
  // The covered stretches under a structure, each its own item; a mouth's is the tunnel_mouth's.
  const coveredItems = [];
  const coveredZones = [];
  if (graded) {
    const seen = new Map();
    for (const r of graded.report.covered) {
      const line = graded.lines[r.source_key];
      const half = (graded.ways.find((w) => w.source_key === r.source_key).width_m ?? 6) / 2;
      const mouthPoint = r.kind === "mouth" ? (r.from_m <= 0 ? line[0] : line.at(-1)) : null;
      const mouth = mouthPoint && structureItems.find((i) => i.kind === "tunnel_mouth" && i.at[0] === mouthPoint[0] && i.at[1] === mouthPoint[1]);
      if (mouth) {
        if (r.problem) mouth.problem = `its ground road ${r.source_key}: ${r.problem}`;
        mouth.did += `; the ground road's ${round3(r.length_m)} m from the mouth found from where its survey reads as open ground`;
        coveredZones.push({ item: mouth.id, key: r.source_key, line, from_m: r.from_m, to_m: r.to_m, half_m: half });
        continue;
      }
      const base = `road_under_structure:${r.source_key}:${r.by[0]}`;
      const n = (seen.get(base) ?? 0) + 1;
      seen.set(base, n);
      const id = n > 1 ? `${base}:${n}` : base;
      // Its fixed map geometry, for its square in the world tree (docs/WORLD.md):
      // where the road's mapped line crosses the structures' (under a deck),
      // those of its crossings within the structure's own reach along the
      // road (a road under one deck twice is two items, each its own
      // crossing), or the road's mapped end on the tunnel's node (a mouth);
      // never the stretch the build widens, which moves with the rules.
      const crossings = r.kind === "mouth" ? [] : r.by.flatMap((key) => lineCrossings(line, lineOfKey(key) ?? []).map((c) => c.point))
        .filter((p) => {
          const s = project(line, p).s;
          return s >= r.footprint[0] - 0.5 && s <= r.footprint[1] + 0.5;
        });
      const fixed = r.kind === "mouth" ? [r.from_m <= 0 ? line[0] : line.at(-1)] : crossings.length ? crossings : line;
      coveredItems.push({ id, kind: "road_under_structure", at: r.at ?? line[0], line, fixed, way: r.source_key, by: r.by,
        did: `graded on its own grade over ${round3(r.length_m)} m along it (${round3(r.from_m)}–${round3(r.to_m)} m) ${r.kind === "mouth" ? `from the mouth of ${r.by.join(", ")}` : `under ${r.by.join(", ")}`}, the survey there not read; the structure's own reach ${round3(r.footprint[0])}–${round3(r.footprint[1])} m, widened to where the survey reads as open ground (ends: ${r.ends.map((e) => e.end).join(", ")})`,
        size_m: 0, size: "the largest move off the survey of the ground its own road surface and blend along the stretch make", length_m: round3(r.length_m), ...(r.problem ? { problem: r.problem } : {}) });
      coveredZones.push({ item: id, key: r.source_key, line, from_m: r.from_m, to_m: r.to_m, half_m: half });
    }
  }
  const movedItems = (graded?.overLimit ?? []).map((w) => ({ id: `road_moved_too_far:${w.source_key}`, kind: "road_moved_too_far", at: w.at, line: graded.lines[w.source_key],
    did: `kept the fit's surface: the build fails on it until a decision accepts the move; its centre line moves ${round3(Math.abs(w.largest_move_m))} m off the ground the fit reads${nearStructure(w.at)}`,
    size_m: Math.abs(w.largest_move_m), size: "the largest ground move on its ribbon where the fit moves it too far (at least its centre line's)", centre_line_move_m: round3(Math.abs(w.largest_move_m)), stretches: w.stretches }));
  // Large moves (ground-moves.mjs): every patch of the field moved past the limit, sized and named.
  let groundItems = [];
  // Each item's ground past the move limit (plan points per patch), without
  // the pieces where the place has any, for what a footprint touches; and
  // each item's size without them.
  const groundOf = new Map();
  const patchGround = new Map(); // a listed patch -> its field vertices (plan x and y in turn)
  const sizeBeforeOf = new Map(holeItems.map((i) => [i.id, i.survey_depth_m]));
  const pairs = (xy) => Array.from({ length: xy.length / 2 }, (_, k) => [xy[2 * k], xy[2 * k + 1]]);
  if (graded) {
    const moveStarted = performance.now();
    const half = (key) => (graded.ways.find((w) => w.source_key === key)?.width_m ?? 6) / 2;
    const named = [
      ...graded.ways.map((w) => ({ key: w.source_key, line: w.line })),
      ...structureLines.map((f) => ({ key: f.source_key, line: f.line })),
      ...all.barriers.map(({ feature }) => ({ key: feature.source_key, line: feature.line })),
      ...all.areas.filter((a) => a.material === "area_water").map((a) => ({ key: a.feature.source_key, line: a.shape[0][0] })),
    ];
    const namedLines = new Map(named.map(({ key, line }) => [key, line]));
    const attribution = {
      limit: maxMove, covered: coveredZones,
      roads: movedItems.map((i) => ({ item: i.id, line: i.line, stretches: i.stretches, half_m: half(i.id.slice("road_moved_too_far:".length)) })),
      points: structureItems.map((i) => ({ item: i.id, kind: i.kind, points: i.kind === "tunnel_mouth" ? [i.at] : (i.ends.length ? i.ends : [i.at]) })),
      walls: wallItems.map((i) => ({ item: i.id, lines: i.lines })),
      named,
    };
    // The ground under a deck (docs/DECKS.md): where a ground road passes
    // under a measured deck and the survey along it, with no ground return
    // read, rises past SMEAR_M over the straight line between the measured
    // ground either side, towards the deck, the survey there is a smear: a
    // cut into it is judged against that line, not the survey (ground-field
    // judged), and every smear is listed with both numbers.
    if (decksMeasured) {
      const seenAt = groundSeenIndex([...decksMeasured.entries.values()], lineOfKey);
      const under = graded.report.covered.filter((r) => r.kind === "under").map((r) => ({ key: r.source_key, line: graded.lines[r.source_key], half_m: half(r.source_key), from_m: r.from_m, to_m: r.to_m, by: r.by }));
      deckSmears.push(...findSmears(under, { seenAt, surveyAt: (q) => surveyHeight(q[0], q[1]), deckOver: deckTopAt(drawnDecks) }));
    }
    const judge = (field) => (deckSmears.length ? field.judged(smearAt(deckSmears, field.reach_m)) : field);
    const { sizes, extra } = attributeMoves({ field: judge(graded.field), ...attribution });
    for (const m of deckSmears) {
      const cut = graded.field.vertexElevation(Math.round(m.worst.at[0] / graded.field.gridM), Math.round(m.worst.at[1] / graded.field.gridM));
      Object.assign(m, { drawn_m: cut == null ? null : round3(cut) });
      console.log(`smear under a deck: ${m.key} under ${m.by.join(", ")}, ${m.from_m}–${m.to_m} m along it with no ground return read: the survey rises ${m.worst.excess_m} m over the straight line between the measured ground either side (survey ${m.worst.survey_m} m, line ${m.worst.line_m} m, the deck over it ${m.worst.deck_m} m) at world ${round3(m.worst.at[0])}, ${round3(-m.worst.at[1])}; the ground drawn there ${m.drawn_m} m: its cut judged against the line (a guess: the ground under the deck was not seen)`);
    }
    // Without the pieces (a place with any): the same attribution on the
    // field solved again without them, each spot's size and ground past the
    // limit as the automatic method leaves them.
    let before = null;
    if (graded.withoutPieces) {
      const [t0, rss0] = [performance.now(), process.memoryUsage().rss];
      const fieldBefore = graded.withoutPieces();
      const fieldDone = performance.now();
      before = attributeMoves({ field: judge(fieldBefore), ...attribution });
      console.log(`without the pieces: the field ready in ${round3((fieldDone - t0) / 1000)} s, its moves attributed in ${round3((performance.now() - fieldDone) / 1000)} s; resident ${Math.round(rss0 / 2 ** 20)} → ${Math.round(process.memoryUsage().rss / 2 ** 20)} MB`);
    }
    // A patch as listed (world x, z).
    const listedPatch = (p) => {
      const patch = {
        at: [round3(p.at[0]), round3(-p.at[1])], move_m: round3(p.move_m), area_m2: round3(p.area_m2), excess_m3: round3(p.excess_m3),
        box: [round3(p.box[0]), round3(-p.box[3]), round3(p.box[2]), round3(-p.box[1])],
        by: p.by.map((b) => ({ key: b.key, move_m: round3(b.move_m) })),
        step_m: round3(p.step_m), step_at: p.step_at ? [round3(p.step_at[0]), round3(-p.step_at[1])] : null,
      };
      patchGround.set(patch, p.xy);
      return patch;
    };
    for (const item of [...structureItems, ...wallItems, ...coveredItems, ...movedItems]) {
      const size = sizes.get(item.id);
      const sizeBefore = before?.sizes.get(item.id);
      if (before) sizeBeforeOf.set(item.id, Math.max(item.size_m, Math.abs(sizeBefore?.move_m ?? 0)));
      if (sizeBefore?.patches.length) groundOf.set(item.id, sizeBefore.patches.map((p) => pairs(p.xy)));
      if (!size) continue;
      item.size_m = Math.max(item.size_m, Math.abs(size.move_m));
      if (size.at) item.largest_move = { move_m: round3(size.move_m), at: [round3(size.at[0]), round3(-size.at[1])] };
      if (size.patches.length) item.patches = size.patches.map(listedPatch);
      if (!before && size.patches.length) groundOf.set(item.id, size.patches.map((p) => pairs(p.xy)));
    }
    for (const e of before?.extra ?? extra) {
      groundOf.set(e.id, e.patches.map((p) => pairs(p.xy)));
      if (before) sizeBeforeOf.set(e.id, Math.abs(e.move_m));
    }
    // A ground_moved_too_far found only without the pieces (a footprint
    // covers all its ground) is listed too, its size 0 with them: so a piece
    // decision on it holds rather than going stale (piece-spots.mjs).
    for (const e of onlyBefore(extra, before?.extra ?? [])) extra.push({ ...e, before_move_m: e.move_m, move_m: 0, area_m2: 0, patches: [] });
    groundItems = extra.map((e) => ({ id: e.id, kind: "ground_moved_too_far", at: e.at, line: namedLines.get(e.key) ?? null, way: e.key,
      did: e.before_move_m != null ? `without the pieces the field moves the ground up to ${round3(e.before_move_m)} m off the survey, the move of ${e.key}'s surface or blend; with them all of it lies in a piece's footprint`
        : `the field moves the ground up to ${round3(e.move_m)} m off the survey (${e.patches.length} patch${e.patches.length === 1 ? "" : "es"}, ${round3(e.area_m2)} m² past the move limit of ${maxMove} m), the move of ${e.key}'s surface or blend; nothing else listed explains it`,
      size_m: Math.abs(e.move_m), size: "its patches' largest move off the survey", area_m2: round3(e.area_m2), patches: e.patches.map(listedPatch) }));
    console.log(`large moves (past ${maxMove} m): ${extra.reduce((n, e) => n + e.patches.length, 0)} patches in ${extra.length} items of their own; ${[...sizes.values()].reduce((n, v) => n + v.patches.length, 0)} put to listed spots (${round3((performance.now() - moveStarted) / 1000)} s)`);
  }

  return {
    viewField, outlineRange, maxMove, structureItems, wallItems, deckSmears, mapGeometryOf, coveredItems, movedItems, groundItems, holeItems, climbItems, stairItems,
    groundOf, sizeBeforeOf, patchGround,
  };
}
