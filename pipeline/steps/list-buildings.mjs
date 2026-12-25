import { raisedText, unreadBaseTags } from "../lib/building-rules.mjs";
import { METRES_PER_LEVEL } from "../lib/classify.mjs";
import { centroid } from "../lib/geometry.mjs";
import { MIN_WALL_M, OPENING_MARGIN_M, OVER_GUESS_M, PIECE_M, SLAB_M, throughBuildings } from "../lib/passages.mjs";
import { compareSourceKeys, round3 } from "../lib/util.mjs";
import { HEIGHT_SPOT, cellsTouched, locationOfPlan, squareOfPoints } from "../lib/world-tree.mjs";
import { HEIGHT_REASONS } from "../lib/roof-heights.mjs";

/** Record inferred dimensions, decisions and unresolved passages. */
export function listBuildings({
  site: { projection, mapFeatures, elsewhere },
  world: { tree, heightsRead, heights, roofsRead, roofShapes, roofChoices },
  layers: {
    all, surveyHeight, passagePlan, partsNotDrawn, overlaps, drawnOutlines, passageGround, outlineOf, aboveGround, featureInPlace,
    replaced, mappedBuildings, overWater, allBuildings,
  },
  decks: { deckConflicts, drawnDecks },
  shapes: { heightChoices, raisedOf, boxOf, inParts, worldAt, pieceList, openedList },
  buildings: { openingsByWay, wallsAcross },
}) {
  // The measured heights listed (docs/HEIGHTS.md): every building with a
  // measurement, the survey's height drawn or the map's kept, both numbers,
  // the reason and the survey's date; filed as a lifted building is. Said on
  // the console, those drawn from the survey first. A measurement of no
  // building drawn now, and a declaration on a building with none, are said
  // too: the second fails the build (a stale declaration), the first never.
  const footprintOfKey = new Map(allBuildings.map((b) => [b.feature.source_key, b.feature.area]));
  const heightEntries = [...heightChoices].sort(([a], [b]) => compareSourceKeys(a, b)).map(([key, choice]) => {
    const footprint = footprintOfKey.get(key);
    const middle = centroid(footprint);
    const outline = footprint.flatMap((polygon) => polygon[0]);
    const { height_m: _, height_rule: __, ...listed } = choice;
    return { source_key: key, ...listed, at: [round3(middle[0]), round3(-middle[1])], location: locationOfPlan(projection, middle), square: squareOfPoints(projection, outline), cells: cellsTouched(projection, { rings: footprint.map((polygon) => polygon[0]) }) };
  });
  const heightFailures = [...(heightsRead?.failures ?? []), ...(roofsRead?.failures ?? [])];
  // The roofs chosen (docs/HEIGHTS.md, Roof shapes): every plain building
  // drawn, its roof's shape, by what, and every flat one's reason.
  const roofEntries = [...roofChoices].sort(([a], [b]) => compareSourceKeys(a, b)).map(([key, c]) => ({ source_key: key, ...c }));
  if (roofShapes) {
    const sloped = roofEntries.filter((r) => r.drawn !== "flat");
    const flat = roofEntries.filter((r) => r.drawn === "flat");
    const tally = (list, f) => Object.entries(list.reduce((m, r) => ({ ...m, [f(r)]: (m[f(r)] ?? 0) + 1 }), {})).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, n]) => `${k} ${n}`).join(", ") || "none";
    console.log(`roof shapes (the survey's, ${roofShapes.survey.id}; ${roofShapes.files.length} roof-shapes file${roofShapes.files.length === 1 ? "" : "s"}; todo.json roof_shapes): ${sloped.length} drawn sloped (${tally(sloped, (r) => r.drawn)}); ${flat.length} drawn flat (${tally(flat, (r) => r.not_sloped ?? r.reason)})`);
    for (const r of sloped) console.log(`  ${r.text}`);
  }
  const measuredElsewhere = heights ? [...heights.entries.keys()].filter((key) => !heightChoices.has(key)).sort(compareSourceKeys).map((key) => ({
    source_key: key, file: heights.entries.get(key).file,
    why: replaced.buildings.has(key) ? "a piece replaces it" : overWater.has(key) ? "its ground is water: not drawn (todo.json buildings_over_water)" : partsNotDrawn.has(key) ? `a part of ${partsNotDrawn.get(key).host}, inside its outline: drawn as its part, by the map's values (a part's height is not taken from the survey)` : mappedBuildings.some((b) => b.feature.source_key === key) ? "not drawn by the build" : "no longer a building of the place in the map",
  })) : [];
  for (const [id, d] of Object.entries(tree?.heightDeclarations ?? {})) {
    const key = id.slice(HEIGHT_SPOT.length + 1);
    const inMap = mapFeatures.find((f) => f.source_key === key && f.area);
    if (!heightChoices.has(key) && !(inMap && elsewhere(inMap))) heightFailures.push(`the folder ${d.folder}: its declaration "keep the map's height" is on ${key}, which has no measurement in the tree's heights files${heights ? "" : " (it has none)"} or is no building of the place now: remove it`);
  }
  if (heights) {
    const fromSurvey = heightEntries.filter((h) => h.used === "survey");
    const kept = heightEntries.filter((h) => h.used === "map");
    const byReason = (list) => Object.keys(HEIGHT_REASONS).map((r) => [r, list.filter((h) => h.reason === r).length]).filter(([, n]) => n).map(([r, n]) => `${n} ${HEIGHT_REASONS[r].words}`).join(", ");
    console.log(`building heights measured by the survey (${heights.survey.id}, flown ${heights.survey.flown}; ${heights.files.length} heights file${heights.files.length === 1 ? "" : "s"}; todo.json building_heights and the tree's cell lists): ${heightEntries.length} of the place's ${allBuildings.length} buildings measured; ${fromSurvey.length} drawn with the survey's height (${byReason(fromSurvey) || "none"}); ${kept.length} with the map's kept (${byReason(kept) || "none"})${measuredElsewhere.length ? `; ${measuredElsewhere.length} measured but not drawn now: ${measuredElsewhere.map((m) => `${m.source_key} (${m.why})`).join(", ")}` : ""}`);
    for (const h of [...fromSurvey, ...kept]) console.log(`  ${h.text}`);
  }
  // A box standing far below the ground under its middle (todo.json
  // buildings_low_base): its base is its outline's lowest ground (the ground
  // profile), and where the outline reaches down a slope, off a deck or a
  // seawall, over the water, that lies more than a storey (METRES_PER_LEVEL,
  // classify.mjs: 3 m, nobody measured) below the ground at its centroid:
  // its lowest floor would be under that ground. Listed, drawn as before.
  const buildingsLowBase = allBuildings.flatMap(({ feature, footprint }) => {
    const key = feature.source_key;
    if (raisedOf.has(key)) return [];
    const box = boxOf.get(key);
    const middle = centroid(footprint);
    const under = surveyHeight(...middle);
    if (under == null || under - box.base_elevation_m <= METRES_PER_LEVEL) return [];
    return [{ key, base_m: round3(box.base_elevation_m), ground_under_centroid_m: round3(under), drop_m: round3(under - box.base_elevation_m), at: worldAt(middle),
      why: `its outline's lowest ground lies ${round3(under - box.base_elevation_m)} m below the ground under its centroid (more than a storey, ${METRES_PER_LEVEL} m): it reaches down a slope or off a deck, and stands from there` }];
  }).sort((a, b) => compareSourceKeys(a.key, b.key));
  console.log(`buildings standing more than a storey (${METRES_PER_LEVEL} m) below the ground under their centroid (todo.json buildings_low_base; drawn as before): ${buildingsLowBase.length}${buildingsLowBase.length ? `: ${buildingsLowBase.map((b) => `${b.key} (base ${b.base_m} m, ground ${b.ground_under_centroid_m} m)`).join(", ")}` : ""}`);
  // The buildings' rules listed (building-rules.mjs, building-parts.mjs;
  // todo.json buildings): every building in parts and its parts, every
  // roof, every part of no building, every clip, every raised base, with
  // where it is.
  const footprintOfMapped = new Map(mappedBuildings.map((b) => [b.feature.source_key, b.feature.area]));
  const buildingRules = {
    parts: inParts.listed.parts, roofs: inParts.listed.roofs, lone_parts: inParts.listed.lone_parts, parts_refused: inParts.listed.refused,
    overlaps_clipped: overlaps.clips.map((c) => ({ ...c, at: worldAt(c.at), text: `${c.small} (${c.small_m2} m²) overlaps ${c.large} (${c.large_m2} m²) by ${c.area_m2} m²: the smaller drawn less the larger` })),
    clipped: [...overlaps.left].sort(([a], [b]) => compareSourceKeys(a, b)).map(([key, l]) => ({ key, ...l, ...(l.pieces === 0 ? { not_drawn: "nothing left: wholly inside larger outlines" } : {}) })),
    raised: [...raisedOf].sort(([a], [b]) => compareSourceKeys(a, b)).map(([key, r]) => {
      const box = boxOf.get(key);
      return { key, by: r.by, base_m: r.base_m, provisional: r.provisional, height_m: r.height_m, height_rule: r.height_rule, ...(r.note ? { note: r.note } : {}), drawn: r.drawable,
        underside_m: round3(box.base_elevation_m), top_m: round3(box.base_elevation_m + box.height_m), ground_over_underside_m: round3(Math.max(0, box.ground_over_base_m)),
        at: worldAt(centroid(footprintOfMapped.get(key))), text: raisedText(key, r, box) };
    }),
    // A min_height or building:min_level the parser cannot read (classify.mjs parseMetres): drawn as if absent, listed.
    unread_bases: allBuildings.flatMap(({ feature, footprint }) => unreadBaseTags(feature.tags).map((u) => ({ key: feature.source_key, ...u, at: worldAt(centroid(footprint)),
      text: `${feature.source_key}: its ${u.tag}=${u.value} cannot be read as metres: drawn as if it had none` }))),
  };
  buildingRules.counts = {
    ...inParts.listed.counts, overlaps_clipped: buildingRules.overlaps_clipped.length,
    clipped_to_nothing: buildingRules.clipped.filter((c) => c.pieces === 0).length,
    unread_bases: buildingRules.unread_bases.length, raised: buildingRules.raised.length, raised_provisional: buildingRules.raised.filter((r) => r.provisional).length, raised_not_drawn: buildingRules.raised.filter((r) => !r.drawn).length,
  };
  for (const line of inParts.lines) console.log(line);
  console.log(`buildings' rules (todo.json buildings): ${buildingRules.counts.overlaps_clipped} overlaps clipped (${buildingRules.counts.clipped_to_nothing} buildings left with nothing to draw); ${buildingRules.counts.raised} on a raised base (${buildingRules.counts.raised_provisional} by building:min_level × ${METRES_PER_LEVEL} m, PROVISIONAL; ${buildingRules.counts.raised_not_drawn} not drawn); ${buildingRules.counts.unread_bases} base tags not read as metres`);
  for (const list of [buildingRules.overlaps_clipped, buildingRules.raised, buildingRules.unread_bases]) for (const e of list) console.log(`  ${e.text}`);

  // The ways through buildings listed (passages.mjs; todo.json passages):
  // every building passage and what the build made of it; every opening as a
  // guess, each number with where it came from; the portals' measured
  // ground; the ways above the ground no longer drawn inside a building
  // (rule f); a passage above street level meeting a drawn deck's end at
  // the facade; and every other way through a building (rule g).
  const nearOutline = (p, key) => {
    const f = outlineOf.get(key);
    let best = Infinity;
    for (const polygon of f ?? []) for (const ring of polygon) for (let k = 0; k < ring.length; k += 1) {
      const [a, b] = [ring[k], ring[(k + 1) % ring.length]];
      const d = [b[0] - a[0], b[1] - a[1]];
      const l2 = d[0] ** 2 + d[1] ** 2;
      const t = l2 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * d[0] + (p[1] - a[1]) * d[1]) / l2)) : 0;
      best = Math.min(best, Math.hypot(a[0] + t * d[0] - p[0], a[1] + t * d[1] - p[1]));
    }
    return best;
  };
  const passageEntries = passagePlan.passages.filter((p) => featureInPlace(mapFeatures.find((f) => f.source_key === p.key))).map((p) => {
    const line = mapFeatures.find((f) => f.source_key === p.key).line;
    const { line: _, ...listed } = p;
    const entry = { ...listed, at: worldAt(line[Math.floor(line.length / 2)]) };
    if (p.status === "drawn") {
      entry.ground = p.vehicle ? "graded by the fit on its portals' measured ground, interpolated along the passages through the building (the ground under a building is not measured: the survey's maker interpolated it)" : "a path, not graded (no path is): its ground inside is the survey's, which its maker interpolated under the building, not measured";
      entry.openings = openingsByWay.filter((o) => o.way === p.key).map((o) => `${o.building}: ${o.cut} of ${o.pieces} pieces cut${o.cut ? `, ceilings ${o.ceiling_m.join("–")} m` : ""}`);
      if (replaced.buildings.size && p.buildings.some((b) => replaced.buildings.has(b.key))) entry.note = "a piece replaces its building: the piece draws what stands there";
    }
    if (p.status === "upper") {
      // A drawn deck's end on one of its ends, at the facade (within a metre of its building's outline).
      entry.meets_decks = [line[0], line.at(-1)].flatMap((q) => drawnDecks.flatMap((plan) => {
        const st = plan.stations.find((x) => x.p && Math.hypot(x.p[0] - q[0], x.p[1] - q[1]) < 0.01);
        if (!st || !(plan.line[0][0] === q[0] && plan.line[0][1] === q[1]) && !(plan.line.at(-1)[0] === q[0] && plan.line.at(-1)[1] === q[1])) return [];
        const facade = p.buildings.some((b) => nearOutline(q, b.key) <= 1);
        return [{ deck: plan.key, at: worldAt(q), at_facade: facade, height_m: st.z == null ? null : round3(st.z), measured: st.kind === "measured" || st.kind === "measured_ground", kind: st.kind, deck_status: plan.status }];
      }));
    }
    return entry;
  });
  const throughList = (filter) => all.roads.filter(filter).flatMap((road) => throughBuildings(road.feature.line, drawnOutlines).map((t) => ({ key: road.feature.source_key, highway: road.feature.tags.highway, building: t.key, inside_m: t.inside_m, ...(road.feature.tags.covered != null ? { covered: road.feature.tags.covered } : {}),
    ...(raisedOf.has(t.key) ? { note: "under its raised base" } : {}) })));
  const passagesListed = {
    passages: passageEntries,
    // Per way and building: its opening, in pieces along it, each a guess.
    openings: openingsByWay,
    // Per building opened: its area opened and its share of the footprint, and the walls left thinner than MIN_WALL_M beside an opening.
    buildings_opened: openedList,
    portals: passageGround.portals.map((q) => ({ ...q, at: worldAt(q.at), read_at: worldAt(q.read_at) })),
    above_ground_not_drawn: aboveGround,
    // A drawn passage under a deck with too little room: fails the build (a guessed deck not drawn).
    under_decks: deckConflicts.filter((x) => x.kind === "passage"),
    // A piece of an opening left uncut (it would not clean): a wall across the way, fails the build.
    walls_across: wallsAcross,
    covered_through: throughList((road) => road.feature.tags.covered != null && !passagePlan.drawn.has(road.feature.source_key)),
    untagged_through: throughList((road) => road.feature.tags.covered == null && !passagePlan.drawn.has(road.feature.source_key)),
  };
  const byStatus = (status) => passagesListed.passages.filter((p) => p.status === status).length;
  passagesListed.counts = {
    building_passages: passagesListed.passages.length, drawn: byStatus("drawn"), upper: byStatus("upper"), below: byStatus("below"), unknown_level: byStatus("unknown_level"), no_building: byStatus("no_building"), no_portal: byStatus("no_portal"),
    openings: openingsByWay.filter((o) => o.cut).length, opening_pieces: pieceList.filter((p) => p.cut).length, pieces_capped: pieceList.filter((p) => p.capped).length, pieces_not_cut: pieceList.filter((p) => !p.cut).length,
    buildings_opened: openedList.length, thin_walls: openedList.reduce((n, b) => n + b.thin_walls.length, 0), upper_meeting_deck_ends: passagesListed.passages.filter((p) => p.meets_decks?.some((m) => m.at_facade)).length,
    walls_across: wallsAcross.length, pieces_over_guess: openingsByWay.reduce((n, o) => n + (o.over_guess?.length ?? 0), 0), under_decks: passagesListed.under_decks.length,
    above_ground_not_drawn: aboveGround.length, covered_through: new Set(passagesListed.covered_through.map((c) => c.key)).size, untagged_through: new Set(passagesListed.untagged_through.map((c) => c.key)).size,
  };
  {
    const c = passagesListed.counts;
    console.log(`ways through buildings (todo.json passages): ${c.building_passages} building passages in the place: ${c.drawn} drawn through their building, ${c.upper} above street level not drawn (${c.upper_meeting_deck_ends} meeting a drawn deck's end at the facade), ${c.below} below it, ${c.unknown_level} with a level not read, ${c.no_building} through no drawn building, ${c.no_portal} meeting no portal (those left out as tunnels); ${c.openings} openings in ${c.buildings_opened} buildings, every one a guess, cut in ${c.opening_pieces} pieces of at most ${PIECE_M} m each with its own ceiling (${c.pieces_capped} capped under the roof; ${c.pieces_not_cut} not cut), at levels 0 and 1 only; ${c.thin_walls} walls left thinner than ${MIN_WALL_M} m beside an opening; ${c.above_ground_not_drawn} ways above the ground no longer drawn inside a building; drawn through a building as before: ${c.covered_through} covered ways, ${c.untagged_through} with no such tag`);
    for (const b of openedList) console.log(`  opened in ${b.building}: ${Math.round(b.opened_m2).toLocaleString("en")} m² of its ${Math.round(b.footprint_m2).toLocaleString("en")} m² (${Math.round(b.share * 100)} %), ${b.pieces} pieces${b.thin_walls.length ? `; ${b.thin_walls.length} walls left thinner than ${MIN_WALL_M} m (${b.thin_walls.map((t) => `${t.area_m2} m² at world ${t.at.join(", ")}`).join("; ")})` : ""}`);
    for (const o of openingsByWay) console.log(`  opening for ${o.way} in ${o.building} (${o.highway}): ${o.opening_width_m} m wide (${o.width_m} m by ${o.width_source} + ${OPENING_MARGIN_M} m a side PROVISIONAL), ${o.clearance_m} m over its ground by ${o.height_source}; ${o.cut} of ${o.pieces} pieces cut${o.cut ? `, ceilings ${o.ceiling_m.join("–")} m over ground ${o.floor_m.join("–")} m, headroom at most ${o.headroom_max_m} m` : ""}${o.capped ? `, ${o.capped} CAPPED ${SLAB_M} m under the roof` : ""}${Object.keys(o.not_cut).length ? `; not cut: ${Object.entries(o.not_cut).map(([why, n]) => `${n} (${why})`).join(", ")}` : ""}${o.over_guess ? `; ${o.over_guess.length} pieces with headroom over the guess by more than ${OVER_GUESS_M} m at their low end (up to ${Math.max(...o.over_guess.map((g) => g.headroom_m))} m: a steep way)` : ""}`);
    for (const p of passagesListed.passages.filter((x) => x.status !== "drawn")) console.log(`  passage ${p.key} (${p.highway}${p.level != null ? `, level=${p.level}` : ""}): ${p.why}${p.meets_decks?.length ? `; meets ${p.meets_decks.map((m) => `the deck ${m.deck}'s end${m.at_facade ? " at the facade" : ""}, drawn at ${m.height_m} m (${m.measured ? "measured" : m.kind})`).join(", ")}` : ""}`);
    for (const a of aboveGround) console.log(`  not drawn on the ground inside ${a.buildings.map((b) => `${b.key} (${b.inside_m} m)`).join(", ")}: ${a.key} (${a.highway}, ${a.why}); ${a.kept_m} m of it drawn outside`);
  }

  return { heightEntries, heightFailures, roofEntries, measuredElsewhere, buildingsLowBase, buildingRules, passagesListed };
}
