// The deck derive step (docs/DECKS.md): reads a survey's point cloud once
// (the roof heights' reading and checks, derive-heights.mjs readSurvey),
// and files, for every mapped structure way in the place, what the survey
// holds along it, along the road each of its ends runs on into
// (decks.mjs carryPath), and along every ground road between two decks
// (decks.mjs stretchesBetween): decks.json files in the world tree, one per
// square holding decks, each deck filed in the smallest square holding its
// stations on the outline (its whole line when none lies on it). A deck is
// read anywhere in the place's grid cells, land or sea, as the build plans
// it (place-cells.mjs). pipeline/derive-decks.mjs is its command.

import { CARRY_REACH_M, CARRY_TURN_DEG, DECKS_FORMAT, DECK_METHOD_VERSION, DECK_CLASSES, DECK_GROUND_CLASSES, SEEN_MARGIN_M, STATION_FIELDS, STATION_M, carryPath, createDeckAccumulator, deckWays, insideBuilding, raisedWays, roadNetwork, stationsOf, stretchesBetween, validateDecks } from "./decks.mjs";
import { readSurvey, sourceNamesOf } from "./derive-heights.mjs";
import { pointInMultiPolygon } from "./geometry.mjs";
import { readOsmFeatures } from "./osm.mjs";
import { readAsDrawn } from "./passages.mjs";
import { surveyHeightOf } from "./road-ground.mjs";
import { findStructures } from "./structures.mjs";
import { squareOfPoints } from "./world-tree.mjs";

export const DECK_METHOD_TEXT = `Every mapped structure way (structures.mjs: a bridge, a deck, an approach; not a tunnel) read at stations every ${STATION_M} m along its line in the place, each over ±${STATION_M / 2} m along and its drawn half width across: the deck class's (${DECK_CLASSES.join(", ")}) returns, their median and 10th and 90th percentiles, and the ground's (${DECK_GROUND_CLASSES.join(", ")}), their median. Where tagged footbridges have no classified deck, a continuous elevated walking surface (surface_class 1) may be measured at ±0.25 m along and ±0.75 m across from the unclassified points. And the 1 m cells within its half width and ${SEEN_MARGIN_M} m more of its line with no ground return at all, as runs [j, i0, i1] of plan cells. And beyond each of its ends, along the ground road running on from it (decks.mjs carryPath: the one drawn road meeting it there, within ${CARRY_TURN_DEG}° of its direction, on through way splits, stopping at a junction, a structure, the road's end and the place's edge, at most ${CARRY_REACH_M} m), the same readings at stations every ${STATION_M} m from the end over the road's drawn half width (beyond). And every ground road between two decks (decks.mjs stretchesBetween: from a drawn deck way's end, the road it runs on into, without the reach, ending, whole ways, at another drawn deck way's end, where other roads may end too), each read as a structure way is, with no reading beyond it. And every walkway on a layer above 0 with no bridge tag or outline that joins a deck, outside the buildings (decks.mjs raisedWays): at each station with no dense classified deck, the one level most of its unclassified points lie on, where it stands over the terrain; and the level around it (level, runs [j, i0, i1] of 1 m plan cells): from its strip on through cells side by side outside the buildings whose points lie at its height (decks.mjs levelAround). Withheld returns and noise are not read.`;

/**
 * Derives the place's decks from the point-cloud sources. Returns { files
 * (decks file bodies, one per square), checks, entries, between (how many
 * ground roads between two decks are among them) }. Throws where the
 * survey's checks fail (readSurvey).
 */
export async function deriveDecks({ place, projection, surface, clip, inPlace, sources, survey, crs = null, eptDatum = null, log = () => {} }) {
  if (typeof inPlace !== "function") throw new Error("deriveDecks: no inPlace given: where a deck is in the place (place-cells.mjs placeGridCells deckInPlace, the build's own)");
  // The map as the build reads it (passages.mjs readAsDrawn).
  const features = readAsDrawn([...readOsmFeatures(place.osm, projection, place.road_surveys)], clip).features;
  const structures = findStructures(features);
  // A deck is read where the build plans it (place-cells.mjs deckInPlace:
  // the place's grid cells, land or sea); its square is the smallest
  // holding its stations on the land (onLand), as the build reads it.
  const onLand = (p) => pointInMultiPolygon(p, clip);
  const ways = deckWays(features, structures);
  // And the ground roads between two decks (stretchesBetween), read as a deck way is.
  const between = [...new Map(stretchesBetween(features, structures, { inPlace }).flatMap((st) => st.ways).map((w) => [w.key, w])).values()];
  // And the walkways the map raises and names no bridge (raisedWays), against the terrain.
  // One between two decks may be both.
  const terrain = surveyHeightOf(surface, place.terrain_grid_m), inBuilding = insideBuilding(features);
  const raised = raisedWays(features, structures).map((d) => ({ key: d.key, line: d.feature.line, width_m: d.width_m, inPlace, terrainAt: (p) => terrain(...p), openAt: (p) => !inBuilding(p) }));
  const decks = [...[...ways, ...between].filter((d) => !raised.some((r) => r.key === d.key)).map((d) => ({ key: d.key, line: d.feature.line, width_m: d.width_m, inPlace, walkway: d.feature.tags.highway === "footway" && d.reason === "bridge" })), ...raised];
  // The road each drawn deck way's end runs on into, read too (no corridor).
  const network = roadNetwork(features, structures);
  const beyond = [];
  for (const d of ways) {
    if (!d.drawn) continue;
    const line = d.feature.line;
    for (const [end, p, before] of [["start", line[0], line[1]], ["end", line.at(-1), line.at(-2)]]) {
      if (!inPlace(p)) continue;
      const path = carryPath({ end: p, before, ...network, inPlace });
      if (path.none || path.length_m < STATION_M) continue;
      beyond.push({ key: `${d.key}:${end}`, deck: d.key, end, line: path.path, width_m: path.legs[0].width_m, inPlace, corridor: false, roads: path.legs.map((l) => l.key), digest: path.digest });
    }
  }
  const acc = createDeckAccumulator([...decks, ...beyond], sourceNamesOf(sources).length);
  const { checks } = await readSurvey({ projection, surface, clip, sources, survey, crs, eptDatum, log, add: acc.add });
  const measured = acc.measure({ unchecked: checks.ground.sources.map((g, index) => ({ index, name: g.source, checked: g.checked })).filter((g) => !g.checked) });
  const read = new Map(measured.map((e) => [e.source_key, e]));
  const entries = decks.flatMap((d) => {
    const e = read.get(d.key);
    if (!e) return [];
    const mine = beyond.filter((b) => b.deck === d.key && read.has(b.key)).map((b) => {
      const r = read.get(b.key);
      return { end: b.end, roads: b.roads, line_digest: b.digest, width_m: b.width_m, stations: r.stations, unchecked_sources: r.unchecked_sources };
    });
    return [{ ...e, beyond: mine }];
  });
  const lineOf = new Map(decks.map((d) => [d.key, d.line]));
  const bySquare = new Map();
  for (const e of entries) {
    // Selection measurements use stations on land when available.
    // Authored profiles and landmarks use the full mapped line.
    const all = stationsOf(lineOf.get(e.source_key)).map((st) => st.p);
    const square = squareOfPoints(projection, all.some(onLand) ? all.filter(onLand) : all);
    if (!bySquare.has(square)) bySquare.set(square, []);
    bySquare.get(square).push(e);
  }
  const files = [...bySquare.entries()].sort(([a], [b]) => (a < b ? -1 : 1)).map(([square, list]) => validateDecks({
    format: DECKS_FORMAT, version: 1, place: place.id, square, survey, method: { version: DECK_METHOD_VERSION, text: DECK_METHOD_TEXT }, station_fields: [...STATION_FIELDS], checks,
    decks: list.sort((a, b) => (a.source_key < b.source_key ? -1 : 1)),
  }, `the decks of ${square || "the root"}`));
  return { files, checks, entries, between: between.length };
}
