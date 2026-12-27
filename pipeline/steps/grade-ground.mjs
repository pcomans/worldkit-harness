import { openBeneath } from "../lib/building-parts.mjs";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { farLevelSettings, levelSea } from "../lib/far-levels.mjs";
import { area, bounds, boundsOverlap, centroid, clipLine, pointInMultiPolygon, ribbonParts } from "../lib/geometry.mjs";
import { mappedWater, openSea } from "../lib/open-sea.mjs";
import { round3, stableJson } from "../lib/util.mjs";
import { DEFAULT_LIMITS, pavementWays } from "../lib/pavement-ways.mjs";
import { fitWays } from "../lib/way-fit.mjs";
import { TriangleStore } from "../lib/triangle-store.mjs";
import { DRIVABLE, MAX_MOVE_M, movesOverLimit } from "../lib/way-check.mjs";
import { coveredProblem, coveredReads, coveredStretches } from "../lib/covered.mjs";
import { ownSideDifference, ownSideElevation } from "../lib/own-side.mjs";
import { stageCache } from "../lib/solve-cache.mjs";
import { gradedField } from "../lib/ground-field.mjs";
import { suspectedWalls } from "../lib/wall-steps.mjs";
import { JOIN_SLOPE, MOVE_TOLERANCE_M, STEP_SLOPE } from "../lib/pieces.mjs";
import { groundedRuns } from "../lib/deck-profile.mjs";
import { profileGroundOf, roadGround } from "../lib/road-ground.mjs";
import { deckWays, roadPieces, stationsOf } from "../lib/decks.mjs";

// Whether any of a line lies in the outline: a straight street may cross it with no point inside.
const meetsLand = (line, clip) => line.some((p) => pointInMultiPolygon(p, clip)) || (clip.length > 0 && boundsOverlap(bounds([[line]]), bounds(clip)) && clipLine(line, clip).length > 0);

// The water inside the place's outline, everywhere in it, and the dry pits
// below its level (lib/open-sea.mjs): { sea, pits }.
function seaOf({ place, water, surface, terrainClip: clip, outline }, whole, areas) {
  const level1 = farLevelSettings(place.far_levels, 0);
  const wet = water == null ? [] : [...levelSea(surface, clip, place.terrain_grid_m, water, 4 * level1.outline_tolerance_m, level1, level1.tile_chunks * place.chunk_size_m).bands]
    .flatMap((band) => band.parts.flat());
  // Judged before any is left out: a piece may reach the sea through another.
  const { sea, pits } = openSea(wet, outline, mappedWater(areas));
  return { sea: sea.filter((polygon) => boundsOverlap(bounds([polygon]), whole)), pits };
}

/** Everything the road fit and the ground's field read, before either is
 * solved: the graded roads (`ways`), the ground each reads (`ground`, and
 * `groundOf`, what makes a road's own differ from the survey), the settings
 * and the field's polygons. What an edit can change is read off two of
 * these (lib/ground-scope.mjs). */
export function groundInputs({
  site: { place, water, surface, terrainClip: clip, garageEnds },
  layers: { all, surveyHeight, features, passageGround, deckEntries, decksOverPassages, structures, aboveGroundKeys },
}, sea) {
  // The survey the fit and its checks read: surveyHeight (the mesher's
  // triangles), null off the survey (read as nothing, never as 0 m: a way
  // running on past the survey's edge is left out there, listed).
  const G = place.terrain_grid_m;
  const survey = ([x, y]) => surveyHeight(x, y);
  // (A way rule f cuts inside a building is not graded: listed with its reason.)
  const { ways: placeWays, skipped } = pavementWays(features, place.graded_road_classes, aboveGroundKeys.size ? new Map([...structures.ways, ...[...aboveGroundKeys].map((k) => [k, "above the ground inside a building (rule f)"])]) : structures.ways);
  // The place's own grading settings (docs/PLACE.md, grading) over the defaults.
  const { max_move_m: maxMove, drivable_grade_change: drivableGrade, drivable_crossfall: drivableCrossfall, ...limits } = place.grading ?? {};
  const moveLimit = maxMove ?? MAX_MOVE_M;
  // A ground road with a hand profile, on the ground at an end (docs/DECKS.md,
  // A ground road under a deck; deck-profile.mjs groundedRuns): graded there,
  // its ground the profile (as a covered road's is its own grade), so the
  // ground in its room stands at it. Its deck is drawn as before, on that
  // ground; no ribbon is drawn for it. A ground road in the map: no bridge
  // or tunnel tag, not raised inside a bridge outline (findStructures'
  // "profile", or "approach" with a profile read: a ground way running onto
  // a structure).
  const profiledRuns = [...structures.ways].filter(([key, why]) => why === "profile" || (why === "approach" && deckEntries.get(key)?.profile)).flatMap(([key]) => {
    const [way] = pavementWays(features.filter((f) => f.source_key === key), place.graded_road_classes).ways;
    if (!way || !meetsLand(way.line, clip)) return [];
    const stations = deckEntries.get(key)?.profile?.stations;
    if (!stations) throw new Error(`${key}: a ground road with a hand profile (structures "profile") with no profile read (deck-profile.mjs applyDeckProfiles)`);
    // (Its ribbon is round at the way's own ends, as before, and square where
    // the run ends inside the way: past there the road is its deck, not
    // ground, and a round cap held the run's end height half its width on,
    // where the survey may stand past the move limit the run stops at.)
    const length = stationsOf(way.line).at(-1).s;
    return groundedRuns({ key, line: way.line, stations, surveyAt: survey, moveLimit }).map((r) => ({ ...r, way: { ...way, line: roadPieces(way.line, [{ from_m: 0, to_m: r.from_m }, { from_m: r.to_m, to_m: Infinity }])[0].line }, ground: profileGroundOf(way.line, stations), profile: [way.line, stations], caps: [r.from_m === 0, r.to_m === length] }));
  });
  const profiledKeys = new Set(profiledRuns.map((r) => r.way.source_key));
  const ways = [...placeWays.filter((way) => meetsLand(way.line, clip)), ...profiledRuns.map((r) => r.way)];
  const drivable = { grade_change: drivableGrade ?? DRIVABLE.grade_change, crossfall: drivableCrossfall ?? DRIVABLE.crossfall };
  const settings = { gridM: G, limits: { ...DEFAULT_LIMITS, ...limits }, surveyM: G, noiseM: 0.02 };
  // Where a ground road's survey is not its ground (covered.mjs): under a
  // structure and at a tunnel's mouth the fit reads the road's own grade.
  // (Covered only by what is drawn: not by a deck decided above not to be.)
  // A structure way's width: its deck's (decks.mjs deckWays: its class's
  // width by classify.mjs structureWidth, until PHP-141; a structure the
  // build does not draw, a railway's, deckWays' stated 6 m), the one table
  // the decks read too.
  const deckWidths = new Map(deckWays(features, structures).map((d) => [d.key, d.width_m]));
  const widthOfDeck = (f) => {
    if (!deckWidths.has(f.source_key)) throw new Error(`${f.source_key}: a structure way covering a ground road with no deck width (decks.mjs deckWays)`);
    return deckWidths.get(f.source_key);
  };
  const covered = coveredStretches(ways.filter((w) => !profiledKeys.has(w.source_key)), features.filter((f) => !decksOverPassages.notDrawn.has(f.source_key)), structures, widthOfDeck, (x, y) => survey([x, y]), settings.limits);
  // A drawn passage's ground inside its building (rule d): its portals'
  // survey, interpolated along the passages; elsewhere as before.
  const profileGround = new Map(profiledRuns.map((r) => [r.way.source_key, r.ground]));
  const ground = roadGround({ survey: surveyHeight, lines: new Map(ways.map((way) => [way.source_key, way.line])), profiles: profileGround, passages: passageGround.groundOf, covered });
  const readsOf = (key) => {
    const { line, width_m } = ways.find((w) => w.source_key === key);
    return coveredReads(line, covered.get(key), width_m, G, (x, y) => survey([x, y]));
  };
  const own = new Map([...covered, ...passageGround.profiles].map(([key]) => [key, [covered.has(key) ? [covered.get(key), readsOf(key)] : null, passageGround.profiles.get(key) ?? null]]));
  for (const r of profiledRuns) own.set(r.way.source_key, r.profile);
  const fieldArgs = {
    gridM: G, clip, sea, lines: Object.fromEntries(ways.map((way) => [way.source_key, way.line])),
    // (A graded run of a ground road with a hand profile is road to the field too, its ribbon's outline: none is drawn.)
    roads: [...all.roads.filter((road) => road.road_class === "vehicle").flatMap((road) => road.parts.flat()), ...profiledRuns.flatMap((r) => ribbonParts(r.way.line, r.way.width_m, r.way.source_key, { caps: r.caps }).flat())],
    water: all.areas.filter((entry) => entry.material === "area_water").map((entry) => ({ source_key: entry.feature.source_key, shape: entry.shape })),
    ends: garageEnds,
  };
  return { ways, skipped, settings, drivable, moveLimit, survey, ground, groundOf: (key) => own.get(key) ?? null, covered, profiledRuns, profiledKeys, fieldArgs };
}

// The footprints that hide the ground under them.
const hiding = (buildings) => buildings.filter(({ feature }) => !openBeneath(feature.tags)).map(({ footprint }) => footprint);

/** groundInputs of a place read from its files, with the pieces' ground,
 * the mapped buildings and the survey, for lib/ground-scope.mjs. */
export function scopeInputs({ site, world, layers }) {
  return {
    ...groundInputs({ site, layers }, seaOf(site, world.whole, layers.all.areas).sea),
    origin: site.place.origin, surface: site.surface, terrainHashes: site.terrainHashes, lattice: site.lattice,
    buildings: hiding(layers.allBuildings), pieces: world.pieces.map(({ ground, piece }) => ({ footprint: ground.footprint, piece })),
  };
}

/** Measure the survey and construct the elevation field read by every level. */
export function gradeGround({
  site: { gradeTolerance: tolerance, out, place, water, surface, terrainClip: clip, outline, terrainHashes, garageEnds },
  world: { pieces, near, whole },
  layers: {
    all, surveyHeight, features, passageGround, deckEntries, decksOverPassages, structures, aboveGroundKeys, replaced,
    mappedBuildings, allBuildings,
  },
}) {
  const { sea: allSea, pits } = seaOf({ place, water, surface, terrainClip: clip, outline }, whole, all.areas);
  for (const pit of pits) console.log(`dry pit below the water level, joined to no water: ${round3(area([pit]))} m² at plan ${centroid([pit]).map(round3).join(", ")} m`);
  const sea = allSea.filter((polygon) => boundsOverlap(bounds([polygon]), near));
  const sourcesRead = performance.now();

  // Retaining walls (wall-steps.mjs; docs/GRADING.md, Walls): every mapped
  // barrier=retaining_wall, and every barrier line in the place where the
  // survey steps across it. Listed in todo.json; no geometry changes for
  // them.
  const wallsStarted = performance.now();
  const walls = suspectedWalls(all.barriers.filter(({ feature }) => meetsLand(feature.line, clip))
    .map(({ feature, classified }) => ({ source_key: feature.source_key, barrier_class: classified.barrier_class, line: feature.line })), surveyHeight);
  console.log(`retaining walls: ${walls.length} of ${all.barriers.length} barrier lines (${walls.filter((w) => w.suspected).length} where the survey steps; ${round3((performance.now() - wallsStarted) / 1000)} s)`);

  // --grade: the fit, and the graded field from it.
  let [nearSurface, farSurface] = [surface, surface];
  const tolerances = {};
  let graded = null; // { fit, field, settings, report } with --grade
  if (tolerance != null) {
    const { ways, skipped, settings, drivable, moveLimit, survey, ground, groundOf, covered, profiledRuns, profiledKeys, fieldArgs } = groundInputs({ site: { place, water, surface, terrainClip: clip, garageEnds }, layers: { all, surveyHeight, features, passageGround, deckEntries, decksOverPassages, structures, aboveGroundKeys } }, allSea);
    const fitStarted = performance.now();
    // These are the inputs to the elevation functions above. A measured
    // passage or authored profile can change without moving a road in plan.
    const roads = stageCache(place, "roads", {
      ways, settings, origin: place.origin, water, terrainHashes, covered,
      passages: passageGround.profiles, profiles: profiledRuns.map(r => r.profile),
    });
    // The whole place's fit where nothing changed. Otherwise each section
    // whose own inputs did not change is reused, whichever build solved it.
    const counted = { solved: 0, reused: 0 };
    const fit = fitWays(ways, ground, settings, {
      whole: roads.read,
      groundOf,
      reuse: (inputs, solve) => {
        counted.reused += 1;
        return stageCache(place, "run", inputs()).read(() => {
          counted.solved += 1;
          counted.reused -= 1;
          return solve();
        });
      },
    });
    if (counted.solved + counted.reused) console.log(`road sections: ${counted.solved} solved, ${counted.reused} reused`);
    const fitSeconds = round3((performance.now() - fitStarted) / 1000);
    const fieldStarted = performance.now();
    const solveField = (name, buildings, authored) => {
      const args = { ...fieldArgs, buildings: hiding(buildings) };
      // Piece solids include functions. Bind their original inputs and
      // always repeat the join and solid checks against the live piece.
      const cached = stageCache(place, name, { fit: roads.key, ...args, pieces: authored.map(p => p.piece) });
      return gradedField({ ...args, surface, fit, pieces: authored.map(p => p.ground) }, cached.read);
    };
    const field = solveField("field", allBuildings, pieces);
    const fieldSeconds = round3((performance.now() - fieldStarted) / 1000);
    [nearSurface, farSurface] = [field, field.coarse];
    tolerances["road:vehicle"] = tolerance;
    const report = {
      settings: { ...settings, tolerance_m: tolerance }, seconds: fitSeconds, ways: ways.length, skipped,
      stats: fit.stats, conflicts: fit.conflicts, spots: fit.spots, unbuilt: fit.unbuilt, junctions: fit.junctions,
      field: { ...field.stats, seconds: fieldSeconds },
      // The ground roads with a hand profile graded where they lie on the ground (profiledRuns).
      profiled: profiledRuns.map(({ way, from_m: from, to_m: to }) => ({ source_key: way.source_key, from_m: round3(from), to_m: round3(to) })),
    };
    // The move limit (docs/GRADING.md): a graded road's centre line the fit
    // moves farther off the ground it reads (the survey, or a covered
    // stretch's own grade) fails the build, every such way named. The field's
    // moves off the survey are measured too, with the unsolved spots (Large
    // moves).
    const overLimit = movesOverLimit(fit, Object.fromEntries(ways.map((way) => [way.source_key, way.line])), ground, moveLimit, field.gridM / 2);
    report.move_limit = { limit_m: moveLimit, over: overLimit };
    // The covered stretches, each with the fit's largest move off the survey
    // over it (the ground the field cuts or fills there).
    report.covered = [...covered].flatMap(([key, stretches]) => stretches.map((r) => {
      const line = ways.find((w) => w.source_key === key).line;
      let [largest, at] = [0, null];
      let along = 0;
      for (let e = 1; e < line.length; e += 1) {
        const [a, b] = [line[e - 1], line[e]];
        const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
        for (let t = 0; t <= length; t += 0.5) {
          if (along + t < r.from_m || along + t > r.to_m) continue;
          const c = [a[0] + ((b[0] - a[0]) * t) / length, a[1] + ((b[1] - a[1]) * t) / length];
          const [z, s0] = [fit.heightAt(key, c), survey(c)];
          if (z != null && s0 != null && Math.abs(z - s0) > Math.abs(largest)) [largest, at] = [z - s0, c];
        }
        along += length;
      }
      const total = line.slice(1).reduce((sum, p, k) => sum + Math.hypot(p[0] - line[k][0], p[1] - line[k][1]), 0);
      return { source_key: key, ...r, length_m: r.to_m - r.from_m, problem: coveredProblem(r, total), largest_move_off_survey_m: largest, at };
    }));
    // Where a road does not read the survey under its edge, past a drop (own-side.mjs).
    report.own_side = ways.map((way) => ({ source_key: way.source_key, ...ownSideDifference(way, survey, ownSideElevation(way.line, surveyHeight)) })).filter((r) => r.largest_m > 0);
    console.log(`roads reading only their own side of a drop within their width (fit.json own_side): ${report.own_side.length}`);
    for (const r of report.profiled) console.log(`graded at its profile: ${r.source_key} ${r.from_m}–${r.to_m} m (a ground road with a hand profile, on the ground from its ${r.from_m === 0 ? "start" : "end"}: the fit reads the profile there as its ground; its deck drawn on it, no ribbon: docs/DECKS.md, A ground road under a deck)`);
    for (const r of report.covered) console.log(`covered: ${r.source_key} ${r.kind} ${r.by.join(",")} ${round3(r.from_m)}–${round3(r.to_m)} m (${round3(r.length_m)} m; the structure's own ${round3(r.footprint[0])}–${round3(r.footprint[1])} m; ends ${r.ends.map((e) => e.end).join(", ")}): the fit reads its own grade; its centre line lies ${round3(r.largest_move_off_survey_m)} m off the survey${r.at ? ` at world ${round3(r.at[0])}, ${round3(-r.at[1])}` : ""}${r.problem ? `; ${r.problem}` : ""}`);
    // The inland waters (docs/GRADING.md, Inland water): flattened, or named.
    report.waters = field.waters;
    // Each piece's join with the ground round it and its ground inside
    // (docs/PIECES.md, The join; Inside the footprint), world x, z.
    const world = (p) => p && [round3(p[0]), round3(-p[1])];
    report.pieces = field.pieces.map(({ id, vertices, join: j, inside: n }) => {
      const join = { worst_slope: round3(j.worst_slope), worst_m: round3(j.worst_m), at: world(j.at), outside: j.outside, over: j.over, limit_slope: JOIN_SLOPE };
      const inside = { max_move_m: n.max_move_m, largest_move_m: round3(n.largest_move_m), max_move_spare_m: n.max_move_m == null ? null : round3(n.max_move_m - Math.abs(n.largest_move_m)), largest_move_at: world(n.largest_move_at), steepest_slope: round3(n.steepest_slope), steepest_at: world(n.steepest_at),
        steps_over: n.steps_over, limit_slope: STEP_SLOPE, worst_step: n.worst_step && { slope: round3(n.worst_step.slope), step_m: round3(n.worst_step.step_m), survey_slope: round3(n.worst_step.survey_slope), at: world(n.worst_step.at) }, solids: n.solids };
      const failing = [
        ...(j.over > 0 ? [`its ground meets the build's ${join.worst_m} m apart across a ${round3(j.worst_m / j.worst_slope)} m cell edge (1 in ${round3(1 / j.worst_slope)}) at world ${join.at.join(", ")} (${j.over} field cell edges past ${JOIN_SLOPE} m per metre; the ground beside it there: ${j.outside}): make its edge meet the ground (a null corner takes the build's)`] : []),
        ...(n.over_declared ? [`its ground moves ${inside.largest_move_m} m off the survey at world ${inside.largest_move_at.join(", ")}, past the ${n.max_move_m} m it declares (max_move_m, with ${MOVE_TOLERANCE_M} m to spare): change the ground, or declare the move (in the piece file and in each of its piece decisions)`] : []),
        ...n.solids.map((x) => `its solid "${x.name}": ${x.why}`),
        ...(n.steps_over > 0 ? [`its ground steps ${inside.worst_step.step_m} m between neighbouring field vertices at world ${inside.worst_step.at.join(", ")} (a slope of ${inside.worst_step.slope}, the survey's ${inside.worst_step.survey_slope}; ${n.steps_over} steps steeper than ${STEP_SLOPE} and than the survey, hidden by none of its solids: a solid hides a step when its plan holds both ends and it fills from the low side to the high side): ease the ground there or stand a solid over the step`] : []),
        ...replaced.failing.filter((r) => r.id === id).map((r) => r.why),
      ];
      return { id, vertices, join, inside, ...(failing.length ? { failing } : {}) };
    });
    for (const p of report.pieces) {
      console.log(`piece ${p.id}: ${p.vertices} field vertices; its join with the ground round it at most ${p.join.worst_m} m off across a cell edge, a slope of ${p.join.worst_slope} (limit ${JOIN_SLOPE}; at world ${p.join.at?.join(", ")}, beside ${p.join.outside})`);
      console.log(`piece ${p.id}: inside its footprint the ground moves at most ${p.inside.largest_move_m} m off the survey (at world ${p.inside.largest_move_at?.join(", ")}; it declares ${p.inside.max_move_m} m); its steepest step between neighbouring field vertices a slope of ${p.inside.steepest_slope} (at world ${p.inside.steepest_at?.join(", ")}); ${p.inside.steps_over} steps of its own past ${STEP_SLOPE}, hidden by none of its solids${p.inside.worst_step ? ` (the worst ${p.inside.worst_step.step_m} m, a slope of ${p.inside.worst_step.slope}, at world ${p.inside.worst_step.at.join(", ")})` : ""}`);
      for (const why of p.failing ?? []) console.log(`piece ${p.id}: FAILS, ${why}`);
    }
    for (const w of field.waters) console.log(`inland water ${w.source_key}: ${w.flattened ? `flat at ${round3(w.level_m)} m` : `not flattened, its outline's ground varies ${round3(w.edge_range_m)} m, and it is not seen to be still water`} (world ${round3(w.at[0])}, ${round3(-w.at[1])})`);
    // The field as the automatic method makes it with no pieces (and every
    // mapped building), for each spot's size without them (docs/PIECES.md,
    // What a footprint touches): solved again whole, so it is exact.
    const withoutPieces = pieces.length === 0 ? null : () => solveField("automatic", mappedBuildings, []);
    graded = { fit, field, withoutPieces, settings, tolerance, report, drivable, overLimit, covered, moveLimit, ways, lines: Object.fromEntries(ways.map((way) => [way.source_key, way.line])), shipped: new TriangleStore(), profiledKeys };
    mkdirSync(out, { recursive: true });
    writeFileSync(join(out, "fit.json"), stableJson(report));
    console.log(`fit: ${ways.length} ways in ${fitSeconds} s, ${fit.conflicts.length} conflicts, ${fit.spots.length} spots, ${fit.unbuilt.length} unbuilt stretches; field in ${fieldSeconds} s: ${JSON.stringify(field.stats)}`);
    for (const { source_key: key, largest_move_m: move, at } of overLimit) console.log(`over the move limit (${moveLimit} m): ${key} moves its centre line ${round3(move)} m at world ${round3(at[0])}, ${round3(-at[1])}`);
  }

  return { sea, allSea, sourcesRead, walls, nearSurface, farSurface, tolerances, graded };
}
