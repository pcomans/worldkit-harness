import { surveyWater } from "../lib/place.mjs";
import { pierUnder } from "../lib/pier-decks.mjs";
import { containsSquare } from "../lib/quad-grid.mjs";
import { buildingOnLand } from "../lib/building-rules.mjs";
import { belowGroundDrops, classify, roadTypeCounts, roadWidthFailures, roadWidthsNotRead, unclassifiedRoadFailures } from "../lib/classify.mjs";
import { area, bounds, boundsOverlap, canonicalMultiPolygon, centroid, clipLine, lineLength, pointInMultiPolygon, ribbonParts } from "../lib/geometry.mjs";
import { surveyHeightOf } from "../lib/road-ground.mjs";
import { aboveGroundReason, openingPlan, passageGrounds, readAsDrawn, throughBuildings } from "../lib/passages.mjs";
import { compareSourceKeys, round3 } from "../lib/util.mjs";
import { findStructures } from "../lib/structures.mjs";
import { sliceDraws } from "../lib/slice-draws.mjs";
import { pieceReplacements } from "../lib/pieces.mjs";
import { DECK_SPOT, structureFolderOf, cellsTouched, squareOfPoints } from "../lib/world-tree.mjs";
import { mapNewerThanSurvey } from "../lib/roof-heights.mjs";
import { applyDeckProfiles } from "../lib/deck-profile.mjs";
import { checkCarried, tubeWays } from "../lib/structure-file.mjs";
import { hiddenUnder, decksBetween, guessedDecksOverPassages, deckWays, decksOnGround, maxheightNotRead, raisedMeasured, raisedWays, stationsOf, stretchesBetween } from "../lib/decks.mjs";

/** Whether a mapped line or area is on the land `clip`. A block that is only
 * sea has no land for a feature to be on. */
export function featureIn(clip) {
  const clipBox = clip.length ? bounds(clip) : null;
  return (f) => clipBox != null && (f.line
    ? boundsOverlap(bounds([[f.line]]), clipBox) && clipLine(f.line, clip).length > 0
    : boundsOverlap(bounds(f.area), clipBox) && (f.area.some((polygon) => polygon[0].some((p) => pointInMultiPolygon(p, clip))) || pointInMultiPolygon(clip[0][0][0], f.area)));
}

/** Classify source features and assign ground, road, structure and building ownership. */
export function mapLayers({
  site: { place, water, projection, surface, mapFeatures, clip, piers, placeCodes, seaCodes, deckInPlace, builtIds },
  world: { tree, decksMeasured, pieces, near, whole },
}) {
  // The source shapes, as the near tier reads them (world.mjs): roads,
  // areas by precedence, barriers less their openings, buildings; read over
  // the whole place (`all`), and of them those near the cells built for the
  // meshes.
  // What lies on a structure (structures.mjs: bridges, tunnels, their
  // untagged approaches, the walls on a deck) is not ground: no ribbon, no
  // wall, nothing the fit or the field reads; a ground way ending on one ends
  // its ribbon square there. A gap is left where a structure runs.
  const all = { roads: [], areas: [], barriers: [], buildings: [] };
  const [openings, crossers, onePoint] = [[], [], []];
  const extentOf = new Map(); // source key -> its bounds
  const seaBuilt = seaCodes.filter((code) => builtIds.has(code));
  if (seaBuilt.length) console.log(`sea cells (place.sea_area): ${seaBuilt.join(", ")}, built as the water at ${water} m, nothing under it`);
  // The survey's ground at a plan point (the mesher's triangles), null off it.
  const surveyHeight = surveyHeightOf(surface, place.terrain_grid_m);
  // The map as every program reads it (passages.mjs readAsDrawn): the
  // buildings drawn and their rules (building-rules.mjs; docs/SHAPES.md,
  // Buildings: parts, overlaps and raised bases): (a) a polygon tagged
  // building:part inside another drawn outline is a part of it, drawn with it
  // (rule e, building-parts.mjs);
  // (b) where two drawn outlines overlap the smaller is drawn less the larger
  // (`drawn`, its footprint as drawn; the outline as mapped stays its
  // footprint for its ground, height and lists); (c) below, a raised base.
  // And rule d (passages.mjs; docs/SHAPES.md, Ways through buildings): a
  // building passage at street level through a drawn building is drawn
  // through it, read from here on as the road it is drawn as (its tunnel tag
  // left off). The map's features stay for what counts the map's tags (road
  // types). (Before the pieces' replacements: a building a piece replaces is
  // left out after, whole.)
  const asRead = readAsDrawn(mapFeatures, clip);
  const { plan: passagePlan, partsNotDrawn, partShapes, overlaps, outlines: drawnOutlines } = asRead;
  const ruledBuildings = asRead.ruled;
  all.buildings.push(...asRead.buildings);
  for (const { feature } of all.buildings) extentOf.set(feature.source_key, bounds(feature.area));
  const features = asRead.features;
  // The drawn passages' ground: their portals' survey, interpolated (passages.mjs passageGrounds).
  const passageGround = passageGrounds(passagePlan, drawnOutlines, surveyHeight);
  // The decks (docs/DECKS.md): every structure way as the map has it; a way
  // the survey shows on the ground along its whole length in the place
  // (decks.mjs decksOnGround) is a ground road, listed.
  // A way with a hand deck profile in the tree is a structure way: a ground
  // road with one (under a deck) is planned as a deck from it (structures.mjs
  // profiled; docs/DECKS.md, A hand deck profile).
  const deckProfiled = new Set((tree?.deckProfiles ?? new Map()).keys());
  // A tunnel way a structure file's tube bears is a deck way, drawn on the
  // tube's level (docs/STRUCTURES.md, A tube); any other tunnel is not drawn.
  const structureFiles = tree?.structures ?? [];
  const tubed = new Set(tubeWays(structureFiles).keys());
  const structuresOf = (measured = {}) => findStructures(features, { ...measured, profiled: deckProfiled, tubed });
  const structuresMapped = structuresOf();
  const deckList = deckWays(features, structuresMapped);
  const deckNewer = (tags) => (decksMeasured ? mapNewerThanSurvey(tags, decksMeasured.survey.flown) : null);
  // The decks files' entries as every deck rule reads them: a way's station
  // hidden under a deck on a higher layer (reading that deck's top) marked
  // so (decks.mjs hiddenUnder; docs/DECKS.md, A way hidden under a deck);
  // and a way with a hand profile in the tree read from it instead of its
  // derived reading (deck-profile.mjs applyDeckProfiles; docs/DECKS.md, A
  // hand deck profile), each profile that does not fit refused, the build
  // stopped before anything is drawn.
  // A raised walkway the survey shows up there hides what is under it too.
  const raisedSeen = decksMeasured ? raisedMeasured(raisedWays(features, structuresMapped), decksMeasured.entries, { decks: deckList, newer: deckNewer, flown: decksMeasured.survey.flown }).drawn : null;
  const { entries: deckEntries, failures: deckProfileFailures } = applyDeckProfiles({
    decks: deckList, features, entries: decksMeasured ? hiddenUnder(features, structuresOf({ raised: new Set(raisedSeen.keys()) }), decksMeasured.entries, { overrides: place.road_limits ?? {} }) : new Map(),
    profiles: tree?.deckProfiles ?? new Map(), inPlace: deckInPlace,
  });
  if (deckProfileFailures.length) throw new Error(`the deck profiles (docs/DECKS.md, A hand deck profile) do not fit the map or what the survey measured; no deck is drawn from them:\n  ${deckProfileFailures.join("\n  ")}`);
  // The structure files (docs/STRUCTURES.md): the stretches of map ways their
  // roadways bear, checked against the map before anything is planned.
  const carried = checkCarried({
    files: structureFiles, features, decks: deckList,
    landmarks: new Map(Object.entries(tree?.deckDeclarations ?? {}).map(([id, d]) => [id.slice(DECK_SPOT.length + 1), { folder: d.folder }])),
    squareOf: (points) => squareOfPoints(projection, points), folderOf: structureFolderOf,
    placeSquare: (code) => placeCodes.some((c) => containsSquare(code,c)),
  });
  if (carried.failures.length) throw new Error(`the structure files (docs/STRUCTURES.md) do not fit the map; nothing is drawn:\n  ${carried.failures.join("\n  ")}`);
  // A deck whose height would be a guess over a drawn building passage is
  // not drawn, decided here, before the fit, so nothing is graded as covered
  // by it (decks.mjs guessedDecksOverPassages; docs/DECKS.md, A deck across a way).
  const decksOverPassages = guessedDecksOverPassages(deckList, passagePlan.passages.filter((p) => p.status === "drawn").map((p) => ({ key: p.key, line: p.line })),
    { entries: deckEntries, newer: deckNewer, flown: decksMeasured?.survey.flown ?? null, inPlace: deckInPlace });
  const onGroundDecks = decksMeasured ? decksOnGround(deckList, deckEntries, { piers: piers.decks, newer: deckNewer, flown: decksMeasured.survey.flown }) : new Map();
  // Its mirror: a ground road between two drawn decks the survey measures as
  // one clean deck along its whole length is a deck (decks.mjs decksBetween).
  // Its stretches are read on the structures after the on-ground rule, so a
  // deck the build draws as a ground road (a bridge measured on the ground,
  // an approach found only through one) is never a stretch's end.
  const structuresOnGround = onGroundDecks.size ? structuresOf({ onGround: new Set(onGroundDecks.keys()) }) : structuresMapped;
  const stretches = decksMeasured ? stretchesBetween(features, structuresOnGround, { inPlace: deckInPlace }) : [];
  const betweenDecks = decksBetween(stretches, deckEntries, { surveyAt: (p) => surveyHeight(p[0], p[1]), newer: deckNewer, flown: decksMeasured?.survey.flown ?? null });
  // The walkways the map raises and names no bridge, where the survey shows them (decks.mjs raisedWays, raisedMeasured).
  const raisedList = decksMeasured ? raisedWays(features, structuresOnGround).filter((d) => !betweenDecks.decks.has(d.key) && !onGroundDecks.has(d.key) && stationsOf(d.feature.line).some(({ p }) => deckInPlace(p))) : [];
  const { drawn: raisedDecks, not: raisedNot } = raisedMeasured(raisedList, deckEntries, { decks: deckWays(features, structuresOf({ onGround: new Set(onGroundDecks.keys()), between: new Set(betweenDecks.decks.keys()) })), newer: deckNewer, flown: decksMeasured?.survey.flown ?? null });
  const measuredDecks = new Map([...betweenDecks.decks, ...raisedDecks]);
  const structures = onGroundDecks.size || measuredDecks.size ? structuresOf({ onGround: new Set(onGroundDecks.keys()), between: new Set(betweenDecks.decks.keys()), raised: new Set(raisedDecks.keys()) }) : structuresMapped;
  // The deck ways planned: the map's, and the ways the survey measures as decks.
  const deckPlanned = measuredDecks.size ? [...deckList, ...deckWays(features, structures).filter((d) => measuredDecks.has(d.key))].sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0)) : deckList;
  // An approach found only through a bridge now on the ground is a ground
  // road with it: planned so, never drawn twice.
  const deckAsGround = new Map(deckList.filter((d) => !structures.ways.has(d.key) && !onGroundDecks.has(d.key))
    .map((d) => [d.key, "an approach of a structure way the survey shows on the ground: drawn as a ground road with it"]));
  for (const feature of features) {
    const classified = classify(feature);
    if (!classified) continue;
    if (classified.kind === "opening") openings.push({ point: feature.point, width_m: classified.width_m });
    if (feature.line && feature.line.length >= 2 && (classified.kind === "road" || classified.kind === "steps")) {
      const tags = feature.tags;
      if (!((tags.bridge != null && tags.bridge !== "no") || (tags.layer != null && Number(tags.layer) !== 0) || structures.ways.has(feature.source_key))) crossers.push({ line: feature.line, width_m: classified.width_m });
    }
    const extent = feature.area ? bounds(feature.area) : feature.line ? bounds([[feature.line]]) : null;
    if (!extent || !boundsOverlap(extent, whole)) continue;
    extentOf.set(feature.source_key, extent);
    // What it is drawn as (slice-draws.mjs, shared with the suspect finder).
    const draws = sliceDraws(feature, classified, structures);
    if (["road", "barrier"].includes(classified.kind) && !(feature.line?.length >= 2)) onePoint.push(feature.source_key);
    if (draws === "road") all.roads.push({ ...classified, feature, parts: ribbonParts(feature.line, classified.width_m, feature.source_key, { caps: structures.capsOf(feature) }) });
    if (draws === "area") {
      const shape = canonicalMultiPolygon(feature.area, { label: feature.source_key });
      all.areas.push({ ...classified, feature, shape, size: area(shape) });
    }
    if (draws === "barrier") all.barriers.push({ feature, classified });
    // (Buildings: read above.)
  }
  // Rule f (passages.mjs aboveGroundReason; docs/SHAPES.md, Ways through
  // buildings): a way the map puts above the ground (layer or level above 0,
  // no bridge or tunnel tag) is not drawn on the ground inside a drawn
  // building: its stretches inside are cut out (the rest drawn, its cut ends
  // square), it is not graded, and it is listed.
  const outlineOf = new Map(drawnOutlines.map((b) => [b.key, b.footprint]));
  const aboveGround = [];
  all.roads = all.roads.flatMap((road) => {
    const why = aboveGroundReason(road.feature.tags);
    if (!why) return [road];
    const through = throughBuildings(road.feature.line, drawnOutlines);
    if (!through.length) return [road];
    const line = road.feature.line;
    const kept = clipLine(line, through.flatMap((t) => outlineOf.get(t.key)), { outside: true });
    const caps = structures.capsOf(road.feature);
    const same = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]) < 1e-9;
    aboveGround.push({ key: road.feature.source_key, highway: road.feature.tags.highway, why, buildings: through, kept_m: round3(kept.reduce((sum, piece) => sum + lineLength(piece), 0)), at: [round3(line[0][0]), round3(-line[0][1])] });
    return kept.map((piece) => ({ ...road, feature: { ...road.feature, line: piece }, parts: ribbonParts(piece, road.width_m, road.feature.source_key, { caps: [same(piece[0], line[0]) && caps[0], same(piece.at(-1), line.at(-1)) && caps[1]] }) }));
  });
  const aboveGroundKeys = new Set(aboveGround.map((a) => a.key));
  // Where those ways' map nodes are (plan "x,y" → [{ key, why, buildings }]):
  // a deck end meeting one there joins nothing, and says why (below).
  const aboveGroundAt = new Map();
  for (const a of aboveGround) for (const q of features.find((f) => f.source_key === a.key)?.line ?? []) {
    const k = `${q[0]},${q[1]}`;
    if (!aboveGroundAt.has(k)) aboveGroundAt.set(k, []);
    if (!aboveGroundAt.get(k).some((w) => w.key === a.key)) aboveGroundAt.get(k).push({ key: a.key, why: a.why, buildings: a.buildings.map((t) => t.key) });
  }
  // A road or barrier whose line is one point long is drawn as nothing: said.
  if (onePoint.length) console.log(`not drawn, their line one point long: ${onePoint.join(" ")}`);
  // Every highway value on a line or area in the place, counted by what the
  // build makes of it (classify.mjs roadTypeCounts; docs/CHUNK_FORMAT.md,
  // Road types): a class (on the ground, a deck, in a tunnel or a building
  // passage), an area, drawn as nothing by a stated rule, or no class. A
  // value with no class fails the build, its ways named: a road type the
  // rules do not know is a listed fault, never a silent hole.
  // A block that is only sea has no land for a feature to be on.
  const clipBox = clip.length ? bounds(clip) : null;
  const featureInPlace = featureIn(clip);
  // What the map puts below the ground (classify.mjs belowGround,
  // belowGroundDrops; docs/SHAPES.md, Buildings (h)): every building,
  // barrier, steps or area in the place a rule draws as nothing for it,
  // listed with what it would have been and why (todo.json below_ground, the
  // console); roads are counted in road types (below). World x, z: an area's
  // centroid, a line's first point.
  const belowGround = belowGroundDrops(mapFeatures, featureInPlace).map(({ key, kind, tag, feature: f }) => {
    const at = f.area ? centroid(f.area) : f.line[0];
    return { key, kind, tag, at: [round3(at[0]), round3(-at[1])], why: `${tag}: the map puts it below the ground; not drawn` };
  });
  console.log(`map features below the ground, NOT DRAWN (todo.json below_ground; roads in road_types): ${belowGround.length}${belowGround.length ? `: ${belowGround.slice(0, 20).map((b) => `${b.kind} ${b.key} (${b.tag})`).join(", ")}${belowGround.length > 20 ? ` and ${belowGround.length - 20} more` : ""}` : ""}`);
  const roadTypes = roadTypeCounts(mapFeatures, featureInPlace, (key) => structures.ways.get(key));
  const roadTypeFailures = unclassifiedRoadFailures(roadTypes);
  // A maxheight tag the one metres parser cannot read (decks.mjs
  // maxheightNotRead): the map had a value the build could not use, so the
  // guess's clearance stands in for it; listed with its way.
  roadTypes.maxheight_not_read = mapFeatures.filter((f) => f.tags.highway != null && maxheightNotRead(f.tags) != null && featureInPlace(f)).sort((a, b) => compareSourceKeys(a.source_key, b.source_key))
    .map((f) => ({ key: f.source_key, highway: f.tags.highway, maxheight: f.tags.maxheight, text: `${f.source_key} (${f.tags.highway}): its maxheight=${f.tags.maxheight} cannot be read as metres: the guess's clearance used instead` }));
  const forms = (o) => Object.entries(o).filter(([k]) => k !== "ways").map(([k, n]) => `${n} ${k.replace("_", " ")}`).join(", ");
  console.log(`road types in the place (todo.json road_types): with a class ${Object.entries(roadTypes.classified).map(([v, o]) => `${v} ${o.ways}${o.ground === o.ways ? "" : ` (${forms(o)})`}`).join(", ") || "none"}; areas ${Object.entries(roadTypes.areas).map(([v, n]) => `${v} ${n}`).join(", ") || "none"}; drawn as nothing ${Object.entries(roadTypes.not_drawn).flatMap(([v, o]) => Object.entries(o).map(([why, n]) => `${v} ${n} (${why})`)).join(", ") || "none"}; flights of steps ${roadTypes.steps} (todo.json stairs, stairs_left_out); no class ${Object.entries(roadTypes.unclassified).map(([v, { ways }]) => `${v} ${ways}`).join(", ") || "none"}`);
  if (roadTypes.maxheight_not_read.length) console.log(`maxheight tags not read as metres (todo.json road_types maxheight_not_read): ${roadTypes.maxheight_not_read.length}`);
  for (const m of roadTypes.maxheight_not_read) console.log(`  ${m.text}`);
  // A road width tag the rule cannot read (classify.mjs roadWidth not_read;
  // a structure way's, structureWidth's): it adds nothing to the width; listed
  // with its way, and each fails the build, named (roadWidthFailures).
  roadTypes.width_not_read = roadWidthsNotRead(mapFeatures, featureInPlace, structures);
  const widthFailures = roadWidthFailures(roadTypes.width_not_read);
  if (roadTypes.width_not_read.length) console.log(`road width tags not read (todo.json road_types width_not_read): ${roadTypes.width_not_read.length}`);
  for (const m of roadTypes.width_not_read) console.log(`  ${m.text}`);
  const isNear = ({ feature }) => boundsOverlap(extentOf.get(feature.source_key), near);
  const [roads, areas, barriers] = [all.roads.filter(isNear), all.areas.filter(isNear), all.barriers.filter(isNear)];
  // What the pieces replace (pieces.mjs pieceReplacements, docs/PIECES.md):
  // the buildings and barrier stretches their footprints hold, each listed
  // in the piece's `replaces` (anything held and not listed, or listed and
  // not held, fails the build). A replaced building is left out whole, a
  // replaced barrier's stretch in the footprint cut out: the piece draws
  // what stands there.
  const replaced = pieceReplacements(pieces.map((p) => p.piece), {
    barriers: all.barriers.map(({ feature }) => ({ key: feature.source_key, line: feature.line })),
    buildings: all.buildings.map(({ feature, footprint }) => ({ key: feature.source_key, footprint })),
  });
  // The buildings as the map has them (the field without the pieces, below,
  // masks them all), and as drawn: less those a piece replaces; the place's
  // whole for the field, near the cells built for the meshes.
  const mappedBuildings = all.buildings;
  // An accepted deck can support a building over surveyed water.
  // Report unsupported buildings in todo.json and omit them from the bake.
  const threshold = surveyWater(place);
  const buildingsOverWater = water == null ? [] : ruledBuildings.flatMap(({ feature, footprint }) => {
    const middle = centroid(footprint);
    if (pierUnder(footprint, piers.decks)) return [];
    const under = surveyHeight(...middle);
    if (under == null || under > threshold) return [];
    return [{ key: feature.source_key, ground_under_centroid_m: round3(under), at: [round3(middle[0]), round3(-middle[1])],
      why: `its ground is water: the survey under its centroid (${round3(under)} m) is at or under the survey water level (${threshold} m), so nothing it stands on is shown: not drawn` }];
  }).sort((a, b) => compareSourceKeys(a.key, b.key));
  const overWater = new Set(buildingsOverWater.map((b) => b.key));
  if (water != null) console.log(`buildings whose ground is water, NOT DRAWN (todo.json buildings_over_water): ${buildingsOverWater.length}${buildingsOverWater.length ? `: ${buildingsOverWater.map((b) => b.key).join(", ")}` : ""}`);
  const allBuildings = ruledBuildings.filter((b) => !replaced.buildings.has(b.feature.source_key) && !overWater.has(b.feature.source_key));
  // Keep survey counts and coverage separate from the decks actually planned.
  const piersListed = piers.decks.length || piers.land.length || piers.refused.length || piers.inside_outline.length ? (() => {
    const world = ([x, y]) => [round3(x), round3(-y)];
    const pierOf = new Map(mapFeatures.filter((f) => f.area).map((f) => [f.source_key, f.area]));
    const drawnKeys = new Set(allBuildings.map((b) => b.feature.source_key));
    const footprints = mapFeatures.filter((f) => classify(f)?.kind === "building").map((f) => ({ key: f.source_key, footprint: canonicalMultiPolygon(f.area, { label: f.source_key, round: true, validate: true }) }));
    const standing = (key) => (pierOf.has(key) ? footprints.filter((b) => buildingOnLand(b.footprint, pierOf.get(key))).map((b) => b.key) : []);
    return {
      decks: piers.decks.map(({ area: shape, box, ...deck }) => ({ ...deck, area_m2: round3(area(shape)), cells: cellsTouched(projection, { rings: shape.flat() }) })),
      land: piers.land.map(({ key, tag, area: shape, pixels, water_pixels: water }) => ({ key, tag, area_m2: round3(area(shape)), cells: cellsTouched(projection, { rings: shape.flat() }), pixels, water_pixels: water })),
      refused: piers.refused.map(({ at, ...r }) => {
        const on = standing(r.key);
        return { ...r, ...(at ? { at: world(at) } : {}), buildings_not_drawn: on.filter((k) => !drawnKeys.has(k)), buildings_drawn: on.filter((k) => drawnKeys.has(k)) };
      }),
      // Wholly inside the outline: not decided (the outline is the land),
      // listed with its pixels and how many show no deck.
      inside_outline: piers.inside_outline,
    };
  })() : null;
  for (const { key, buildings_not_drawn: off, buildings_drawn: on } of piersListed?.refused ?? []) {
    if (off.length) console.log(`piers: ${key} is unresolved: the buildings standing on it are not drawn: ${off.join(", ")}`);
    if (on.length) console.log(`piers: ${key} is unresolved, yet the buildings standing on it are drawn (their centroids lie in the outline): ${on.join(", ")}`);
  }
  const buildings = allBuildings.filter(isNear);
  // Rule d's openings in plan (passages.mjs openingPlan): each drawn
  // passage's ribbon and margin in its building, in pieces along it; their
  // heights once the ground is drawn (below). A building a piece replaces
  // gets none (the piece draws what stands there).
  const passageLines = new Map(mapFeatures.filter((f) => passagePlan.drawn.has(f.source_key)).map((f) => [f.source_key, f]));
  const openingsPlanned = openingPlan(passagePlan.passages.filter((p) => p.status === "drawn"), drawnOutlines.filter((b) => !replaced.buildings.has(b.key)));
  for (const { id, why } of replaced.failing) console.log(`piece ${id}: FAILS, ${why}`);
  for (const list of [areas, all.areas]) list.sort((a, b) => a.size - b.size || compareSourceKeys(a.feature.source_key, b.feature.source_key));

  return {
    all, openings, crossers, seaBuilt, surveyHeight, passagePlan, partsNotDrawn, partShapes, overlaps, drawnOutlines, ruledBuildings,
    features, passageGround, structureFiles, structuresMapped, deckNewer, deckEntries, carried, decksOverPassages, stretches,
    betweenDecks, measuredDecks, raisedListed: raisedList.map((d) => ({ way: d.key, drawn: raisedDecks.has(d.key), why: raisedDecks.get(d.key) ?? raisedNot.get(d.key) })), structures, deckPlanned, deckAsGround, outlineOf, aboveGround, aboveGroundKeys, aboveGroundAt, clipBox,
    featureInPlace, belowGround, roadTypes, roadTypeFailures, widthFailures, roads, areas, barriers, replaced, mappedBuildings,
    buildingsOverWater, overWater, allBuildings, piersListed, buildings, passageLines, openingsPlanned,
  };
}
