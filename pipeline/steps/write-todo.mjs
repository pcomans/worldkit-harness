import { drawnBy } from "../lib/structure-file.mjs";
import { ancestors } from "../lib/quad-grid.mjs";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { areaAboveGround } from "../lib/classify.mjs";
import { centroid, pointInMultiPolygon } from "../lib/geometry.mjs";
import { compareSourceKeys, round3, stableJson } from "../lib/util.mjs";
import { patchesToFile, locationOfPlan, markStaleSuspectLists, writeSuspectSummaries } from "../lib/world-tree.mjs";
import { deckText } from "../lib/decks.mjs";
import { buildIdentity } from "../lib/suspects.mjs";

/** Write the build inventory and mark earlier suspect lists stale. */
export function writeTodo({
  site: { option, out, water, projection, clip, openWater, seaArea, inPlace, codes, unmappedWalls, linedSlopes, basinWater, goneBuildings },
  world: { tree, heights, roofShapes, decksMeasured, decksSurveyDiffers, pieces, noDataOutside },
  layers: { all, belowGround, roadTypes, buildingsOverWater, allBuildings, piersListed },
  files: { fileBuildings },
  plans: { deckPlan, structuresPlanned, footUnderpasses, entrances, vehicleEntrances, vehicleEntrancesLeft, railRamps, roadMouths, bankWalls, stairs, stairsLeft },
  walls: { omittedBarriers, flaggedBarriers },
  decks: { inventoryListed, betweenListed, raisedListed, deckSquare, roadEdges },
  pieces: { piecesNotShipped },
  buildings: { fileEntries, lookEntries, inferredEntries, inferredRefused, establishments, buildingsLifted },
  buildingLists: { heightEntries, roofEntries, measuredElsewhere, buildingsLowBase, buildingRules, passagesListed },
  objects,
  issues: { deckSmears },
  review: { pieceReports, elsewhere, todo, worldNotChecked, photosNeeded },
  drive: { structuresListing, driveChecked, groundInRoom },
}) {
  // A borne way's listing: its status and structure as any deck's; the
  // file bearing it (the ids where several do), and who draws which stations.
  const carriedListing = (plan) => {
    const ids = [...new Set(structuresPlanned.owners.get(plan.key).map((o) => o.stretch.file.id))];
    return { structure_file: ids.length === 1 ? ids[0] : ids, drawn_by: drawnBy(plan, structuresPlanned.owners.get(plan.key)) };
  };
  // Areas the map puts above the ground (a layer or level above 0, a roof)
  // are drawn draped on the ground like every area: not solved, listed
  // (todo.json areas_above_ground; docs/CHUNK_FORMAT.md, Areas above the
  // ground). It does not fail the build.
  const areasAboveGround = all.areas.filter(({ feature }) => areaAboveGround(feature.tags) && pointInMultiPolygon(centroid(feature.area), clip))
    .map(({ feature, material }) => ({ key: feature.source_key, material, why: `drawn on the ground; the map puts it above it (${areaAboveGround(feature.tags)})`, at: centroid(feature.area).map((v, k) => round3(k ? -v : v)) }));
  console.log(`areas drawn on the ground that the map puts above it (todo.json areas_above_ground; does not fail the build): ${areasAboveGround.length}${areasAboveGround.length ? `: ${areasAboveGround.map((a) => `${a.key} (${a.why.slice(a.why.indexOf("(") + 1, -1)})`).join(", ")}` : ""}`);
  // The accept a failing item needs (to_accept) is ready to copy into its
  // decision.json: its patches in the file's form, [lon, lat]
  // (patchesToFile); the rest of todo.json keeps the build's world x, z.
  for (const item of todo.failing) if (item.to_accept) item.to_accept = { ...item.to_accept, patches: patchesToFile(item.to_accept.patches, projection) };
  // The pieces' reports (their join, their ground inside, what fails) go
  // with the spots they decide; a place without pieces lists neither.
  const { pieceFailing, ...listed } = todo;
  // Fidelity per building (docs/TERMINOLOGY.md: massing, decorated written
  // configured, family hero, unique hero), and the looks: always written, a
  // place with no look too (a field that appears only sometimes reads as
  // "not measured").
  const fidelity = (() => {
    const keysOf = (kind) => [...fileBuildings.values()].filter((f) => (f.inferred ? "inferred" : f.look ? "configured" : f.member ? "family_hero" : "unique_hero") === kind).map((f) => f.key).sort(compareSourceKeys);
    const inferred = inferredEntries.map(entry => entry.key).sort(compareSourceKeys);
    const [configured, family_hero, unique_hero] = ["configured", "family_hero", "unique_hero"].map(keysOf);
    return { inferred, configured, family_hero, unique_hero, counts: { massing: allBuildings.length - inferred.length - configured.length - family_hero.length - unique_hero.length, inferred: inferred.length, configured: configured.length, family_hero: family_hero.length, unique_hero: unique_hero.length }, massing_is: "every other building the build draws from the map (its box, or its bands in parts)" };
  })();
  writeFileSync(join(out, "todo.json"), stableJson({ format: "world-harness/todo", version: 2, ...listed, ...(pieces.length ? { pieceFailing } : {}), pieces: pieceReports, ...(fileEntries.length ? { building_files: fileEntries } : {}), looks: lookEntries, inferred_looks: { drawn: inferredEntries, refused: inferredRefused }, fidelity, ...(establishments ? { establishments } : {}), ...(tree ? { photos_needed: photosNeeded } : {}),
    omitted_barriers: omittedBarriers, flagged_barriers: flaggedBarriers,
    // The buildings' rules (building-rules.mjs): parts not drawn, overlaps
    // clipped, raised bases.
    buildings: buildingRules,
    // With a water level: the survey vertices with no data outside the
    // outline, drawn as sea, per cell (survey-gaps.mjs). None listed, none.
    ...(noDataOutside.vertices ? { no_data_outside_outline: noDataOutside } : {}),
    // Open water inside the outline the survey does not cover, drawn as sea
    // (uncovered-water.mjs), what is mapped as standing in it, and the
    // squares by it that stay land, with why.
    ...(openWater.squares || openWater.kept.length ? { open_water_without_survey: { squares: openWater.squares, area_m2: Math.round(openWater.area_m2), standing: openWater.standing, kept: openWater.kept } } : {}),
    // With a sea area (docs/PLACE.md, sea_area): its cells off the outline,
    // sorted by what the map says each is; the refused water cells with what
    // is mapped in them, and their count by kind.
    ...(seaArea ? { sea_area: seaArea } : {}),
    // With a water level (docs/PLACE.md, Piers): the accepted pier extensions, and
    // those not, each with why and the buildings standing on it, not drawn.
    ...(piersListed ? { piers: piersListed } : {}),
    // The ways through buildings (passages.mjs): building passages, openings,
    // portals, ways above the ground not drawn inside, others listed.
    passages: passagesListed,
    // Every building the never-buried net lifted (buildings.mjs boxOnSlope).
    buildings_lifted: buildingsLifted.map(({ cells: _, ...l }) => l),
    // Every box standing more than a storey below the ground under its centroid.
    buildings_low_base: buildingsLowBase,
    // Every building, barrier, steps or area the map puts below the ground:
    // not drawn (none: left out).
    ...(belowGround.length ? { below_ground: belowGround } : {}),
    // With a water level, every box whose ground under its centroid is the water.
    ...(water != null ? { buildings_over_water: buildingsOverWater } : {}),
    // With measured roof heights (docs/HEIGHTS.md): every building measured,
    // the height drawn and the other number, and why.
    ...(heights ? { building_heights: { survey: heights.survey, files: heights.files, buildings: heightEntries.map(({ cells: _, ...h }) => h), measured_not_drawn: measuredElsewhere } } : {}),
    // With roof-shapes files (docs/HEIGHTS.md, Roof shapes): every plain building's roof, chosen and drawn, each flat one with its reason.
    ...(roofShapes ? { roof_shapes: { survey: roofShapes.survey, files: roofShapes.files, method: roofShapes.method, buildings: roofEntries } } : {}),
    // The decks (docs/DECKS.md): each structure way, how it is drawn and why;
    // what is measured and what a guess; what needs design; the smears of the
    // survey under them. A place without structure ways lists none.
    ...(deckPlan.decks.length ? { decks: {
      survey: decksMeasured?.survey ?? null, files: decksMeasured?.files ?? [], ...(decksSurveyDiffers ? { survey_differs: decksSurveyDiffers } : {}),
      decks: deckPlan.decks.map((plan) => {
        const inside = plan.line.filter(inPlace);
        const middle = (inside.length ? inside : plan.line)[Math.floor((inside.length ? inside : plan.line).length / 2)];
        return {
          key: plan.key, name: plan.name, highway: plan.highway, structure: plan.reason, status: plan.status, ...(plan.why ? { why: plan.why } : {}), ...(plan.built_in_survey ? { built_in_survey: plan.built_in_survey } : {}), width_m: plan.width_m,
          at: [round3(middle[0]), round3(-middle[1])], location: locationOfPlan(projection, middle), square: deckSquare(plan),
          measurement: plan.measurement ?? null, ...(plan.parts?.length ? { lists: plan.lists } : {}), text: deckText(plan),
          // A way a structure bears (docs/STRUCTURES.md): who draws its stations.
          ...(structuresPlanned.owners.has(plan.key) ? carriedListing(plan) : {}),
        };
      }),
      // Every stretch of ground road between two decks (decksBetween): drawn as a deck or not, and why.
      between: betweenListed,
      // Every walkway the map raises and names no bridge (raisedWays): drawn up there or not, and why.
      raised: raisedListed,
      smears: deckSmears.map((m) => ({ way: m.key, under: m.by, from_m: m.from_m, to_m: m.to_m, at: [round3(m.worst.at[0]), round3(-m.worst.at[1])], survey_m: m.worst.survey_m, line_m: m.worst.line_m, excess_m: m.worst.excess_m, deck_m: m.worst.deck_m, drawn_m: m.drawn_m ?? null })),
    } } : {}),
    ...(vehicleEntrances.length ? { vehicle_entrances: vehicleEntrances.map(gate => gate.report) } : {}),
    ...(vehicleEntrancesLeft.length ? { vehicle_entrances_left_out: vehicleEntrancesLeft } : {}),
    ...(stairs.length ? { stairs: stairs.map((stair) => stair.report) } : {}),
    ...(stairsLeft.length ? { stairs_left_out: stairsLeft } : {}),
    ...(roadMouths.fronts.length || roadMouths.refused.length ? { road_tunnels: { fronts: roadMouths.fronts.map((front) => front.report), refused: roadMouths.refused } } : {}),
    ...(footUnderpasses.underpasses.length || footUnderpasses.refused.length ? { foot_underpasses: { built: footUnderpasses.underpasses.map((u) => u.report), refused: footUnderpasses.refused } } : {}),
    ...(railRamps.mouths.length || railRamps.refused.length ? { rail_ramps: { mouths: railRamps.mouths.map((mouth) => mouth.report), refused: railRamps.refused } } : {}),
    // Walls the map lacks (docs/MAPPED_WALLS.md): the step is measured, the wall is invented. Fitted with the mapped ones (walls.json).
    ...(unmappedWalls.length ? { unmapped_walls: unmappedWalls.filter(({ line }) => line.some(inPlace)).map(({ source_key, line, found }) => {
      const [a, b] = line.slice((line.length >> 1) - 1), middle = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
      return { way: source_key, invented: true, at: [round3(middle[0]), round3(-middle[1])], location: locationOfPlan(projection, middle), ...found };
    }) } : {}),
    // Steep faces people lined (docs/MAPPED_WALLS.md): how smooth they are is measured, their concrete is inferred.
    ...(linedSlopes.length ? { lined_slopes: linedSlopes.map((f) => ({ f, at: centroid(f.area) })).filter(({ at }) => inPlace(at)).map(({ f, at }) => ({ area: f.source_key, inferred: true, at: [round3(at[0]), round3(-at[1])], location: locationOfPlan(projection, at), ...f.found })) } : {}),
    // Basins the survey found water in (docs/GRADING.md, Inland water): measured on the day it flew.
    ...(basinWater.length ? { basin_water: basinWater.map((f) => ({ f, at: centroid(f.area) })).filter(({ at }) => inPlace(at)).map(({ f, at }) => ({ area: f.source_key, at: [round3(at[0]), round3(-at[1])], location: locationOfPlan(projection, at), ...f.found })) } : {}),
    // The ground where a building stood that is gone (docs/GRADING.md, The survey beside a building): a guess from the ground round it.
    ...(goneBuildings.length ? { gone_buildings: goneBuildings.map(({ source_key, at, moved, most_m, left }) => ({ source_key, invented: true, at: [round3(at[0]), round3(-at[1])], location: locationOfPlan(projection, at), pixels: moved, most_m: round3(most_m), ...(left ? { pixels_left: left } : {}) })) } : {}),
    ...(bankWalls.length ? { bank_walls: bankWalls.map((wall) => wall.report) } : {}),
    ...(entrances.length ? { subway_entrances: entrances.map(well => well.report) } : {}),
    // The structure files (structuresListing, above).
    ...(structuresListing ? { structures: structuresListing } : {}),
    // The inventory of structures against the decks (docs/DECKS.md); only a place stating one.
    ...(inventoryListed ? { structure_inventory: inventoryListed.listed } : {}),
    // The drive check of the drawn bridges (docs/DRIVE-CHECK.md).
    ...(driveChecked ? { drive_check: driveChecked } : {}),
    // The ground in a drawn road's room, by road: each fails the build.
    ...(driveChecked ? { ground_in_road_room: groundInRoom } : {}),
    // The highway values in the place, by what the build makes of them; a
    // value with no class fails the build.
    road_types: roadTypes,
    ...(roadEdges.length ? { inferred_road_edges: roadEdges } : {}),
    areas_above_ground: areasAboveGround,
    // The street objects (docs/CHUNK_FORMAT.md, Street objects): drawn, with their evidence; listed with why; counts per kind.
    objects: objects.drawn, objects_listed: objects.listed, objects_by_kind: objects.counts, objects_tags_not_read: objects.tagsNotRead,
    // The place's tree list the trees were placed from (docs/CHUNK_FORMAT.md, Trees): its files, its sources, its count; null without one.
    tree_list: objects.treeList,
    // The same of its hydrants (docs/CHUNK_FORMAT.md, Hydrants).
    hydrant_list: objects.hydrantList,
    // A cut-down build: the failing spots it does not build, listed apart.
    ...(option("cells") != null ? { failing_elsewhere: todo.failing.filter((i) => elsewhere.has(i.id)).map((i) => i.id), pieces_not_shipped: piecesNotShipped } : {}) }));
  console.log(`unsolved spots (todo.json): ${Object.entries(todo.counts).map(([kind, { open, decided }]) => `${kind} ${open} open${decided ? `, ${decided} decided` : ""}`).join("; ")}${todo.stale.length ? `; ${todo.stale.length} decisions for spots no longer found: ${todo.stale.map((d) => d.id).join(" ")}` : ""}`);
  for (const item of todo.failing) console.log(`  ${elsewhere.has(item.id) ? "fails elsewhere in the place (not built here)" : "fails the build"}: ${item.id} (${round3(item.size_m)} m${item.failing ? `; ${item.failing}` : ""}) --at ${item.view?.player}`);
  for (const decision of todo.stale.filter((d) => d.failing)) console.log(`  fails the build: the decision for ${decision.id}: ${decision.failing}`);
  // A piece that acknowledges a spot its footprint does not touch, or the
  // like (unsolved.mjs pieceFailing): every reason said, here as in todo.json.
  for (const p of todo.pieceFailing ?? []) console.log(`  fails the build: the piece ${p.piece}: ${p.why}`);
  // The suspects' summaries (docs/SUSPECTS.md), now that this build's
  // identity is known (its todo.json written): lists of another build are
  // marked stale. Their problems are said, never the build's failures.
  if (tree) {
    const squares = [...new Set(codes.flatMap(ancestors))];
    const current = buildIdentity(out);
    const marked = markStaleSuspectLists(tree.selection, current);
    if (marked.stale.length) console.log(`suspects (does not fail the build): ${marked.stale.length} cell suspect list${marked.stale.length === 1 ? " is" : "s are"} from an older build, now marked STALE: ${marked.stale.join(" ")}; run the finder (node pipeline/suspects.mjs) on this build`);
    if (marked.unmarked.length) console.log(`suspects (does not fail the build): ${marked.unmarked.length} cell suspect list${marked.unmarked.length === 1 ? " is" : "s are"} from an older build but edited by hand, so not marked: ${marked.unmarked.join(" ")} (named below)`);
    for (const why of writeSuspectSummaries(tree.selection, squares, { current })) console.log(`  suspects (does not fail the build): ${why}`);
  }
  for (const decision of todo.stale.filter((d) => d.not_checked)) console.log(`  the decision for ${decision.id} (${tree.spotFolders.get(decision.id).folder}): ${decision.not_checked}`);
  for (const why of worldNotChecked) console.log(`  ${why}`);
}
