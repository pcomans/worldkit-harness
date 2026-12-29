import { planVehicleEntrances } from "./plan-vehicle-entrances.mjs";
import { planEntrances } from "./plan-entrances.mjs";
import { STEPS_WIDTH_M, belowGround, classify } from "../lib/classify.mjs";
import { planStairs } from "../lib/stairs.mjs";
import { inTheWay, mappedWalls, planBankWalls } from "../lib/bank-walls.mjs";
import { cuttingRoads, planRailRamps } from "./plan-rail-ramps.mjs";
import { planFootUnderpasses } from "./plan-foot-underpasses.mjs";
import { planRoadMouths } from "./plan-road-mouths.mjs";
import { shapeMasses } from "./mass-buildings.mjs";
import { clipLine, distanceToLine, lineCrossings, lineLength, pointInMultiPolygon } from "../lib/geometry.mjs";
import { compareSourceKeys, round3 } from "../lib/util.mjs";
import { project } from "../lib/ground-moves.mjs";
import { surveyHeightOf } from "../lib/road-ground.mjs";
import { pieceReplacements } from "../lib/pieces.mjs";
import { DECK_SPOT } from "../lib/world-tree.mjs";
import { checkPlanned } from "../lib/structure-file.mjs";
import { faceFootprint, piecesInShells, planTubes } from "../lib/tube.mjs";
import { deckJoints, jointTopAt } from "../lib/deck-joints.mjs";
import { clearanceOf, deckTopAt, maxheightOf, planDecks, roadNetwork, END_ABOVE_M } from "../lib/decks.mjs";

// A node this close outside a building's outline is on its roof.
const ROOF_EDGE_M = 0.5;

/** A pinned view of a point on a way (docs/GRADING.md, The gate on the
 * shipped road): world [x, height, z] of the point, the way's direction
 * there, and the place 12 m back along it: `from`
 * with its `heading`, and as the player's --at takes it (player/README.md). */
export function viewIn(projection) {
  return (line, at, field) => {
    let best = null;
    for (let k = 1; k < line.length; k += 1) {
      const [a, b] = [line[k - 1], line[k]];
      const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (length === 0) continue;
      const t = Math.max(0, Math.min(1, ((at[0] - a[0]) * (b[0] - a[0]) + (at[1] - a[1]) * (b[1] - a[1])) / length ** 2));
      const d = Math.hypot(at[0] - a[0] - t * (b[0] - a[0]), at[1] - a[1] - t * (b[1] - a[1]));
      if (!best || d < best.d) best = { d, u: [(b[0] - a[0]) / length, (b[1] - a[1]) / length] };
    }
    if (!best) return null;
    const heightAt = (x, y) => field.vertexElevation(Math.round(x / field.gridM), Math.round(y / field.gridM));
    const back = [at[0] - 12 * best.u[0], at[1] - 12 * best.u[1]];
    const heading = ((Math.atan2(best.u[0], best.u[1]) * 180) / Math.PI + 360) % 360;
    return {
      at: [round3(at[0]), round3(heightAt(...at) ?? 0), round3(-at[1])],
      from: [round3(back[0]), round3(-back[1])],
      heading: round3(heading),
      player: [...projection.toLonLat(back).reverse().map((v) => v.toFixed(7)), "ground", round3(heading)].join(","),
    };
  };
}

/** Reconcile the ground, decks, hand-built structures and tunnel portals. */
export function planStructures({ site, world, layers, terrain }) {
  const { place, projection, raster, deckInPlace, piers, water, inPlace } = site;
  const { tree, decksMeasured, pieces } = world;
  const {
    all, allBuildings, surveyHeight, passagePlan, features, structureFiles, deckNewer, deckEntries, carried, decksOverPassages, measuredDecks,
    structures, deckPlanned, deckAsGround, areas,
  } = layers;
  const { nearSurface, graded } = terrain;
  const viewOf = viewIn(projection);
  const materialOf = (key) => (key === "terrain" ? "terrain" : key.startsWith("sea") ? "water" : key === "skirt" ? "skirt" : key === "earth" ? "area_bare" : key.startsWith("road:") ? `road_${key.slice(5)}` : areas.find((entry) => `area:${entry.feature.source_key}` === key).material);
  const nearGridM = nearSurface.gridM ?? place.terrain_grid_m;
  const groundHeight = surveyHeightOf(nearSurface, nearGridM);
  // The decks (docs/DECKS.md): each structure way drawn as its own plain
  // slab at the heights the survey measures where they pass the trust rules,
  // else by the guess rule (decks.mjs planDecks); the ground never reads
  // them. A drawn ground road meeting a deck's end gives it its height there.
  // Planned where deckInPlace says (above).
  const roadAt = new Map();
  for (const road of all.roads) for (const p of road.feature.line) {
    const k = `${p[0]},${p[1]}`;
    if (!roadAt.has(k)) roadAt.set(k, []);
    if (!roadAt.get(k).includes(road.feature.source_key)) roadAt.get(k).push(road.feature.source_key);
  }
  // The ways mapped under a deck's line: where a drawn ground road crosses it
  // in the place (not at a node they share), its ground and the clearance it
  // needs; for each deck, and for a stretch of road a deck is carried on
  // along (decks.mjs carryEnds, the road itself not counted).
  // (A building passage drawn through its building, rule d, moves no deck:
  // it is not among the ways a deck is raised to clear; where one passes under
  // a deck with too little room, that is listed and fails the build, and a
  // guessed deck is not drawn: deckConflicts below.)
  const waysUnder = (line, own = null) => {
    const nodes = new Set(line.map((p) => `${p[0]},${p[1]}`));
    const list = [];
    for (const road of all.roads) {
      if (road.feature.source_key === own || passagePlan.drawn.has(road.feature.source_key)) continue;
      for (const c of lineCrossings(line, road.feature.line)) {
        if (!deckInPlace(c.point) || road.feature.line.some((q) => nodes.has(`${q[0]},${q[1]}`) && Math.hypot(q[0] - c.point[0], q[1] - c.point[1]) < 0.5)) continue;
        const ground = groundHeight(c.point[0], c.point[1]);
        if (ground == null) continue;
        list.push({ s: project(line, c.point).s, key: road.feature.source_key, ground_m: ground, clearance_m: clearanceOf(road.feature.tags), maxheight: maxheightOf(road.feature.tags) });
      }
    }
    return list.sort((a, b) => a.s - b.s || compareSourceKeys(a.key, b.key));
  };
  const deckUnder = new Map();
  for (const d of deckPlanned) {
    // A tube's level is raised for nothing: a road over its shell runs over
    // the ground over it, and one inside the shell is refused (planTubes).
    if (!d.drawn || d.reason === "tube") continue;
    const list = waysUnder(d.feature.line);
    if (list.length) deckUnder.set(d.key, list);
  }
  const deckLandmarks = new Map(Object.entries(tree?.deckDeclarations ?? {}).map(([id, d]) => [id.slice(DECK_SPOT.length + 1), { reason: d.reason, folder: d.folder }]));
  const deckPlan = planDecks({
    decks: deckPlanned, piers: piers.decks, water, entries: deckEntries, flown: decksMeasured?.survey.flown ?? null, newer: deckNewer, between: measuredDecks,
    groundAt: (p) => groundHeight(p[0], p[1]), surveyAt: (p) => surveyHeight(p[0], p[1]), inPlace: deckInPlace, roadAt, under: deckUnder, landmarks: deckLandmarks, asGround: deckAsGround, notDrawn: decksOverPassages.notDrawn,
    // Where a deck meets its road (docs/DECKS.md): the roads as the derive
    // step reads them, the place's road limits, the ways under a stretch.
    network: roadNetwork(features, structures), roadLimits: place.road_limits ?? {},
    underAlong: (line, keys) => waysUnder(line).filter((u) => !keys.includes(u.key)),
  });
  // The structures against the plan (docs/STRUCTURES.md): each borne way
  // planned as any deck, at its own width; the stations each roadway draws;
  // the two-way check of the roads in its strips. Refused before anything is drawn.
  const structuresPlanned = checkPlanned({ stretches: carried.stretches, plans: deckPlan.decks, roads: all.roads.map((r) => ({ key: r.feature.source_key, line: r.feature.line })), groundAt: (p) => groundHeight(p[0], p[1]) });
  // A file none of whose ways lies in the place (by the plan; or, filed
  // outside the place's squares, none in the map) is outside this build: listed.
  const structuresOutside = [...carried.outside, ...structuresPlanned.outsideFiles];
  for (const f of structuresOutside) console.log(`structure ${f.id} (${f.folder}): outside this build: none of its ways lies in the place; not drawn`);
  for (const [st, { ranges, why }] of [...structuresPlanned.outside].filter(([x]) => !structuresOutside.includes(x.file))) console.log(`structure ${st.file.id}: roadway ${st.roadway.id}: ${st.key} from ${ranges.map(([a, b]) => `${a} to ${b} m`).join(" and ")}: not borne in this build (${why}); not drawn`);
  if (structuresPlanned.failures.length) throw new Error(`the structure files (docs/STRUCTURES.md) do not fit the build's plan; nothing is drawn:\n  ${structuresPlanned.failures.join("\n  ")}`);
  // The tubes (docs/STRUCTURES.md, A tube): each against the plan and the
  // drawn ground; its openings at its two portals (cut out of the ground at
  // T0, T1 and T2), its shell and faces (drawn with the decks, T0 to T2).
  const tubesPlanned = planTubes({ files: structureFiles.filter((f) => !structuresOutside.includes(f)), plans: deckPlan.decks, entries: deckEntries, owners: structuresPlanned.owners, groundAt: (p) => groundHeight(p[0], p[1]),
    roads: all.roads.filter((r) => !structures.ways.has(r.feature.source_key)).map((r) => ({ key: r.feature.source_key, line: r.feature.line })) });
  if (tubesPlanned.failures.length) throw new Error(`the structure files' tubes (docs/STRUCTURES.md, A tube) do not fit the build's plan or the ground; nothing is drawn:\n  ${tubesPlanned.failures.join("\n  ")}`);
  // A piece's solid inside a tube's shell: the hand-over refused (the tube draws its faces and lining).
  const piecesInTubes = piecesInShells(tubesPlanned.tubes, pieces.map((p) => p.piece));
  if (piecesInTubes.length) throw new Error(`pieces stand inside a structure file's tube (docs/STRUCTURES.md, A tube); nothing is drawn:\n  ${piecesInTubes.join("\n  ")}`);
  // Each portal's room (tube.mjs portalRoom; docs/STRUCTURES.md, A portal's room) opened with its portals: one layer of openings.
  const tubeOpenings = tubesPlanned.tubes.flatMap((t) => [...t.openings, ...t.rooms.map((r) => r.opening)]);
  const footUnderpasses = planFootUnderpasses({
    features, structures, inPlace, height: groundHeight, roads: all.roads,
    taken: [...pieces.map((p) => ({ what: `the piece ${p.piece.id}`, shape: p.ground.footprint })), ...tubeOpenings.map((o) => ({ what: "another opening", shape: [o.polygon] })),
      ...allBuildings.map((b) => ({ what: `the building ${b.feature.source_key}`, shape: b.drawn })), ...all.areas.filter((a) => a.material === "area_water").map((a) => ({ what: `the water ${a.feature.source_key}`, shape: a.shape }))],
  });
  for (const u of footUnderpasses.underpasses) {
    tubeOpenings.push(...u.openings);
    console.log("foot underpass", u.report);
  }
  const passed = new Set(footUnderpasses.underpasses.map((u) => u.way));
  const entrances = planEntrances({ features, inPlace, height: groundHeight, roads: all.roads, buildings: allBuildings, openings: tubeOpenings });
  for (const well of entrances) {
    tubeOpenings.push(well.opening);
    console.log("subway entrance", well.report);
  }
  const { gates: vehicleEntrances, left: vehicleEntrancesLeft } = planVehicleEntrances({
    features, inPlace, height: groundHeight, roads: all.roads, buildings: allBuildings, openings: tubeOpenings,
    garages: new Set(site.garages.map((r) => r.way)),
  });
  for (const gate of vehicleEntrances) console.log("vehicle entrance", gate.report);
  for (const end of vehicleEntrancesLeft) console.log("vehicle entrance not built", end);
  const railRamps = planRailRamps({
    features, inPlace, height: groundHeight, roads: all.roads, buildings: allBuildings, openings: [...tubeOpenings, ...vehicleEntrances.map((e) => ({ polygon: e.footprint }))],
  });
  for (const mouth of railRamps.mouths) console.log("rail tunnel mouth", mouth.report);
  for (const joint of railRamps.refused) console.log("rail tunnel mouth not built", joint);
  const roadMouths = planRoadMouths({
    features: features.filter((f) => !passed.has(f.source_key)), structures, inPlace, height: groundHeight, roads: all.roads, buildings: allBuildings,
    taken: [...pieces.map((p) => ({ what: `the piece ${p.piece.id}`, shape: p.ground.footprint })), ...tubeOpenings.map((o) => ({ what: "another opening", shape: [o.polygon] })),
      ...[...vehicleEntrances, ...railRamps.mouths].map((e) => ({ what: "another entrance", shape: [e.footprint] }))],
  });
  for (const front of roadMouths.fronts) console.log("road tunnel front", front.report);
  for (const end of roadMouths.refused) console.log("road tunnel front not built", end);
  // Banks beside the graded roads that no earth could hold (bank-walls.mjs).
  // A wall ends under a deck, the strip to its street's (build-decks.mjs) with it.
  const tagsOf = new Map(deckPlanned.map((d) => [d.key, d.feature.tags]));
  const [deckTop, stripTop] = [deckTopAt(deckPlan.decks), jointTopAt(deckJoints({
    plans: deckPlan.decks.filter((plan) => plan.reason !== "tube"), tagsOf: (key) => tagsOf.get(key), keepsEdges: (key) => structuresPlanned.owners.has(key),
  }))];
  const bankWalls = !graded ? [] : planBankWalls({
    roads: [...all.roads.filter(({ feature: f }) => !f.passage && !belowGround(f.tags) && !structures.ways.has(f.source_key)), ...cuttingRoads(features)],
    height: groundHeight, survey: (x, y) => raster.sampleLonLat(...projection.toLonLat([x, y])), inPlace,
    doors: vehicleEntrances.map((e) => ({ way: e.report.way, at: e.middle, open: e.open })), deckOver: (p) => deckTop(p) ?? stripTop(p),
    ...inTheWay({ features, buildings: allBuildings.map((b) => b.drawn), water: all.areas.filter((a) => a.material === "area_water").map((a) => a.shape),
      pieces: pieces.map((p) => p.ground.footprint), openings: [...tubeOpenings.map((o) => o.polygon), ...[...entrances, ...railRamps.mouths, ...roadMouths.fronts].map((e) => e.footprint), ...vehicleEntrances.map((e) => e.footprint)] }),
  });
  if (bankWalls.length) console.log(`walls beside roads (todo.json bank_walls): ${bankWalls.length}, ${round3(bankWalls.reduce((sum, w) => sum + w.report.length_m, 0))} m, the highest ${Math.max(...bankWalls.map((w) => w.report.height_m))} m`);
  // The nodes of the decks drawn over the ground, and of the ways the map raises: what a flight leads up to.
  const deckNodes = new Map(), raised = new Map();
  for (const plan of deckPlan.decks) for (const p of plan.line) {
    const top = inPlace(p) ? deckTopAt([plan])(p) : null;
    if (top != null && top - groundHeight(...p) > END_ABOVE_M) deckNodes.set(String(p), Math.max(top, deckNodes.get(String(p)) ?? -Infinity));
  }
  const raises = (f) => f.line && f.tags.highway && f.tags.highway !== "steps" && (Number(f.tags.layer) > 0 || (f.tags.bridge && f.tags.bridge !== "no"));
  for (const f of features) if (raises(f)) for (const p of f.line) raised.set(String(p), f.source_key);
  // The roofs the map leads such a way onto: a flight that ends there leads up to the roof as drawn.
  // A sloped roof has no single height to climb to, and where a part of the building stands the height is the part's.
  const partsOf = Map.groupBy(layers.partsNotDrawn, ([, { host }]) => host);
  const meets = (p, shape) => shape.some((polygon) => pointInMultiPolygon(p, [polygon]) || distanceToLine(p, [...polygon[0], polygon[0][0]]) <= ROOF_EDGE_M);
  const flat = (p, { feature: f }) => [undefined, "flat"].includes(f.tags["roof:shape"]) && !(partsOf.get(f.source_key) ?? []).some(([key]) => meets(p, layers.partShapes.get(key)?.footprint ?? []));
  const runsOn = (p, drawn) => features.some((f) => raises(f) && f.line.some((q, k) => String(q) === String(p) && [f.line[k - 1], f.line[k + 1]].some((next) => next && clipLine([q, next], drawn).some((piece) => lineLength(piece) > ROOF_EDGE_M))));
  const flights = features.filter((f) => f.tags.highway === "steps" && f.line?.length >= 2 && f.line.some(inPlace));
  const onRoof = new Map(flights.flatMap((f) => [f.line[0], f.line.at(-1)]).filter((p) => raised.has(String(p)) && inPlace(p)).flatMap((p) => {
    const on = allBuildings.filter((b) => meets(p, b.drawn));
    return on.length === 1 && flat(p, on[0]) && runsOn(p, on[0].drawn) ? [[String(p), on[0]]] : [];
  }));
  const { boxOf } = shapeMasses({ site, world: { ...world, roofChoices: new Map() }, layers: { ...layers, allBuildings: [...new Set(onRoof.values())] }, terrain, plans: { nearGridM, groundHeight } });
  const roofAt = (p) => {
    const key = onRoof.get(String(p))?.feature.source_key, box = boxOf.get(key);
    return box ? { key, top_m: box.base_elevation_m + box.height_m } : null;
  };
  // The map's open flights on the ground, and between its raised levels (stairs.mjs).
  const { stairs, left: stairsLeft } = planStairs({
    flights: flights.map((feature) => ({ feature, width_m: classify(feature)?.width_m ?? STEPS_WIDTH_M })),
    height: groundHeight, inPlace, walls: mappedWalls(features), deckOver: (p) => deckTop(p) ?? stripTop(p),
    deckEnd: (p) => deckNodes.get(String(p)) ?? null, raisedAt: (p) => raised.get(String(p)) ?? null, roofAt,
    obstacles: [
      ...allBuildings.map((b) => ({ key: b.feature.source_key, what: `the building ${b.feature.source_key}`, shape: b.drawn, building: true })),
      ...all.areas.filter((a) => a.material === "area_water").map((a) => ({ what: `the water ${a.feature.source_key}`, shape: a.shape })),
      ...pieces.map((p) => ({ what: `the piece ${p.piece.id}`, shape: p.ground.footprint })),
      ...all.roads.filter((r) => r.road_class === "vehicle" && !structures.ways.has(r.feature.source_key)).flatMap((r) => r.parts.map((shape) => ({ what: `the road ${r.feature.source_key}`, shape }))),
      ...tubeOpenings.map((o) => ({ what: "a tunnel or subway opening", shape: [o.polygon] })),
      ...[...railRamps.mouths, ...roadMouths.fronts].map((m) => ({ what: `the tunnel mouth of ${m.report.ways[0]}`, shape: [m.footprint] })),
      ...[...entrances, ...vehicleEntrances].map((e) => ({ what: `the entrance ${e.report.entrance}`, shape: [e.footprint] })),
    ],
  });
  // A flight dug into a hillside opens the ground along it.
  tubeOpenings.push(...stairs.flatMap((s) => s.opening ?? []));
  if (stairs.length + stairsLeft.length) console.log(`stairs (todo.json stairs): ${stairs.length} flights built, ${stairs.reduce((sum, s) => sum + s.report.steps, 0)} steps; ${stairsLeft.length} left out (stairs_left_out)`);
  // A tube's portal face holds the map's walls as a piece's footprint does
  // (pieces.mjs pieceReplacements; docs/STRUCTURES.md, A tube; docs/PIECES.md,
  // What it replaces): each wall's stretch in its footprint (its outline's
  // width, from its slab's outer surface back over its opening) cut out, the rest drawn;
  // each listed in the portal's replaces, checked both ways.
  const faceKey = (t, face) => `structure ${t.file.id}: parts (${t.part.id}) ends.${face.end}.portal`;
  const facesReplaced = pieceReplacements(tubesPlanned.tubes.flatMap((t) => t.faces.map((face) => ({ id: faceKey(t, face), footprint: faceFootprint(face, t.openings.find((o) => o.end === face.end)).map(([x, y]) => [x, -y]), replaces: face.portal.replaces }))), {
    barriers: all.barriers.map(({ feature }) => ({ key: feature.source_key, line: feature.line })),
  });
  if (facesReplaced.failing.length) throw new Error(`the structure files' tube faces (docs/STRUCTURES.md, A tube) do not list what their footprints hold; nothing is drawn:\n  ${facesReplaced.failing.map((r) => `${r.id}: ${r.why}`).join("\n  ")}`);
  for (const t of tubesPlanned.tubes) console.log(`structure ${t.file.id}: tube ${t.part.id} along ${t.frame.key} from s ${round3(t.ends[0])} to ${round3(t.ends[1])} m, ${t.levels.length} level${t.levels.length === 1 ? "" : "s"} (${t.levels.map((l) => l.key).join(", ")}); ground opened at ${t.openings.map((o) => `its ${o.end} portal over s ${o.s[0]} to ${o.s[1]} m`).join(" and ") || "neither portal (no ground inside the shell)"}; its faces stand-ins (${t.faces.map((f) => f.evidence).join(", ")}), drawn orange; the map's walls its faces replace (cut in their footprints): ${t.faces.map((x) => `${x.end} ${(x.portal.replaces ?? []).join(", ") || "none"}`).join("; ")}`);
  for (const t of tubesPlanned.tubes) for (const r of t.rooms) console.log(`structure ${t.file.id}: tube ${t.part.id}: its ${r.end} portal's room (the ground in the roads' space in front of the face opened, walled and floored): ${r.length_m} m out along ${r.line} and the decks continuing it, levels ${r.levels.join(", ")}, ${r.ends === "wall" ? `closed by an end wall: ${r.why}` : "ending where the ground leaves it"}`);

  return {
    viewOf, materialOf, nearGridM, groundHeight, deckLandmarks, deckPlan, structuresPlanned, structuresOutside, tubesPlanned,
    tubeOpenings, footUnderpasses, entrances, vehicleEntrances, vehicleEntrancesLeft, railRamps, roadMouths, bankWalls, stairs, stairsLeft, facesReplaced,
  };
}
