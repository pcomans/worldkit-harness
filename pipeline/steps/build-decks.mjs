import { STEPS_WIDTH_M, classify } from "../lib/classify.mjs";
import { quarterOwner } from "../lib/quarter-owner.mjs";
import { pierSolids } from "../lib/pier-decks.mjs";
import { ribbonParts } from "../lib/geometry.mjs";
import { limitsFor } from "../lib/road-limits.mjs";
import { bridgeMembers } from "../lib/bridge-members.mjs";
import { freewayEdges, groundEdges } from "./road-edges.mjs";
import { freeway, generateSupports } from "../lib/freeway-supports.mjs";
import { ABOVE_M as BARRIER_ABOVE_M } from "../lib/barrier-tops.mjs";
import { squareOfPoints } from "../lib/world-tree.mjs";
import { listInventory } from "../lib/deck-inventory.mjs";
import { deckJoints } from "../lib/deck-joints.mjs";
import { deckTerraces } from "../lib/deck-terraces.mjs";
import { round3 } from "../lib/util.mjs";
import { colourOf, slabPieces } from "../lib/structure-file.mjs";
import { tubeSolids } from "../lib/tube.mjs";
import { BoxIndex, grow } from "../lib/way-geometry.mjs";
import { closedSolidFaults } from "../lib/solid-checks.mjs";
import { clearanceOf, clipSolidToRect, decksAcrossWays, deckMesh, deckText, joinText, JOIN_STATUSES, roadPieces } from "../lib/decks.mjs";

/** Assemble the road slabs, supports and boundaries of carried roads. */
export function buildDecks({
  site: { lattice, place, water, piers, projection, inventory, mapFeatures, deckInPlace, inPlace },
  world: { decksRead, decksMeasured, pieces, quarters },
  layers: {
    all, passagePlan, features, structureFiles, carried, decksOverPassages, stretches, betweenDecks, raisedListed, structures, deckPlanned,
    aboveGroundAt, clipBox, roads, allBuildings,
  },
  plans: { groundHeight, deckLandmarks, deckPlan, structuresPlanned, structuresOutside, footUnderpasses, entrances, vehicleEntrances, railRamps, roadMouths, bankWalls, stairs, tubeOpenings, tubesPlanned },
}) {
  // A deck across a drawn road or passage with less room under its slab
  // than the way's clearance (its maxheight, else the decks' guess rule's;
  // docs/DECKS.md, A deck across a way): both ways named, a failure of the
  // build. A deck whose height is a guess is then not drawn (drawing less,
  // listing more: nothing is raised, and a slab is never left standing across
  // a road); a measured one stays drawn as measured. Under a guessed deck a
  // mapped road is raised clear by the guess rule (decks.mjs), so there it
  // comes only where the rule could not raise it enough; a drawn building
  // passage moves no deck, so under one it comes wherever it crosses low.
  const deckConflicts = [...decksOverPassages.conflicts, ...decksAcrossWays(deckPlan.decks, { passages: all.roads.filter((r) => passagePlan.drawn.has(r.feature.source_key)).map((r) => ({ key: r.feature.source_key, line: r.feature.line, tags: r.feature.tags })), groundAt: (p) => groundHeight(p[0], p[1]) })];
  for (const x of deckConflicts) console.log(`  fails the build: ${x.text}`);
  const drawnDecks = deckPlan.decks.filter((plan) => plan.status === "measured" || plan.status === "guess");
  const inventoryListed = inventory ? listInventory({ inventory, deckList: deckPlanned, plans: deckPlan.decks, projection, inPlace: deckInPlace, placeBox: clipBox }) : null;
  for (const line of inventoryListed?.lines ?? []) console.log(line);
  // A deck end meeting no road because the way it met is not drawn on the
  // ground (rule f, above): its join and its end name that way and why
  // (a deck left undrawn by decksAcrossWays too: its entry still says it).
  for (const plan of deckPlan.decks) for (const j of plan.lists?.joins ?? []) {
    if (j.status !== "no_road") continue;
    const ways = aboveGroundAt.get(`${j.at[0]},${-j.at[1]}`) ?? plan.line.filter((q) => Math.hypot(q[0] - j.at[0], q[1] + j.at[1]) < 0.01).flatMap((q) => aboveGroundAt.get(`${q[0]},${q[1]}`) ?? []);
    if (!ways.length) continue;
    j.ways_not_drawn = ways;
    for (const e of plan.lists.ends ?? []) if (Math.hypot(e.at[0] - j.at[0], e.at[1] - j.at[1]) < 0.01) e.ways_not_drawn = ways;
  }
  // Each deck's slab cut where it crosses a quarter's side (each segment
  // between stations goes to the quarter holding its middle), shipped with
  // that quarter at levels 0 and 1, its cell at level 2 and its blocks at 3
  // and 4, so a long deck collides where the player is, as the ground does.
  const quarterDecks = new Map(); // quarter name -> deck meshes
  const deckSurfaces = [];
  // A structure's roadway draws the stations it bears (docs/STRUCTURES.md):
  // the same mesher over the same plan, at the roadway's width, thickness and
  // colour, shifted by its u_m; the build draws the rest, the two meeting on
  // the row at the range's end.
  const ownerAt = quarterOwner(quarters);
  const quarterOf = (x, y) => { const q = lattice.at(18, [x, y]); return `18/${q.x}/${q.y}`; };
  for (const plan of drawnDecks) {
    for (const c of slabPieces(plan, structuresPlanned.owners.get(plan.key) ?? [], quarterOf)) {
      // Each piece meshed from the whole part (its rows' turns read across
      // the cut), so neighbouring pieces meet row on row.
      const r = c.owner?.stretch.roadway;
      const slab = { key: plan.key, ...deckMesh({ lists: plan.lists, width_m: r ? r.width_m : plan.width_m, stations: plan.stations, parts: [c.part] }, r
        ? { caps: c.caps, span: [c.from, c.to], rowsAt: c.rowsAt, thickness_m: r.thickness_m, u_m: r.u_m, colours: { top: colourOf(r.colour), side: colourOf(r.colour) }, plan_width_m: plan.width_m }
        : { caps: c.caps, span: [c.from, c.to], rowsAt: c.rowsAt }) };
      // Exposure at a cell border depends on neighbours outside a partial build.
      deckSurfaces.push(slab);
      if (!quarterDecks.has(c.name)) quarterDecks.set(c.name, []);
      quarterDecks.get(c.name).push(slab);
    }
  }
  // The open strip between a street's deck and its sidewalk's own (deck-joints.mjs).
  // A deck an artist's structure draws has its own edges.
  const tagsOf = new Map(deckPlanned.map((d) => [d.key, d.feature.tags]));
  const joints = deckJoints({ plans: drawnDecks.filter((plan) => plan.reason !== "tube"), tagsOf: (key) => tagsOf.get(key), keepsEdges: (key) => structuresPlanned.owners.has(key) });
  if (joints.length) {
    quarterDecks.set("", joints.map(({ key, solid }) => ({ key, ...solid })));
    for (const { key, beside, length_m, widest_m } of joints) {
      const lists = drawnDecks.find((plan) => plan.key === key).lists;
      (lists.filled_to_street ??= []).push({ beside, length_m: round3(length_m), widest_m: round3(widest_m) });
    }
    console.log(`decks filled between a sidewalk and its street (todo.json decks, each deck's lists.filled_to_street): ${joints.length} strips, the widest ${round3(Math.max(...joints.map((j) => j.widest_m)))} m`);
  }
  // The level around a raised walkway (deck-terraces.mjs), beside its slab.
  const terraces = deckTerraces({
    plans: drawnDecks.filter((plan) => plan.reason !== "tube" && !structuresPlanned.owners.has(plan.key)),
    levelOf: (key) => (raisedListed.some((w) => w.way === key && w.drawn) ? decksMeasured.entries.get(key)?.level : null),
    buildings: [...allBuildings.filter((b) => b.drawn.length).map((b) => b.drawn), ...pieces.map(({ ground }) => ground.footprint)],
    steps: mapFeatures.filter((f) => f.tags?.highway === "steps" && f.line).map((f) => ({ line: f.line, width_m: classify(f)?.width_m ?? STEPS_WIDTH_M })),
  });
  if (terraces.length) {
    quarterDecks.set("", [...(quarterDecks.get("") ?? []), ...terraces.flatMap(({ key, solids }) => solids.map((solid) => ({ key, ...solid })))]);
    for (const { key, area_m2, left_out_m2, runs_on } of terraces) Object.assign(raisedListed.find((w) => w.way === key), { around_m2: round3(area_m2), left_out_m2: round3(left_out_m2), ...(runs_on ? { runs_on } : {}) });
    console.log(`the level around raised walkways (todo.json decks.raised, around_m2): drawn beside ${terraces.length} of them, ${Math.round(terraces.reduce((sum, t) => sum + t.area_m2, 0))} m²; ${terraces.filter((t) => t.runs_on).map((t) => t.key).join(", ") || "none"} running on past where it was read`);
  }
  // Each tube's solids (its shell and stand-in faces), cut with the decks.
  // Each a closed solid, outward, before it is cut (solid-checks.mjs): one
  // that is not stops the build.
  function addShell(key, solids) {
    if (!quarterDecks.has("")) quarterDecks.set("", []);
    solids.forEach((solid, k) => {
      const faults = closedSolidFaults({ positions: solid.positions, triangles: solid.groups.flatMap((g) => g.triangles) });
      if (faults.length) throw new Error(`${key}: solid ${k + 1} of ${solids.length} is not a closed solid (solid-checks.mjs): ${faults.join("; ")}`);
    });
    quarterDecks.get("").push(...solids.map((solid) => ({ key, tube: true, ...solid })));
  }
  for (const t of tubesPlanned.tubes) addShell(`tube:${t.file.id}:${t.part.id}`, tubeSolids(t));
  for (const u of footUnderpasses.underpasses) addShell(`underpass:${u.way}`, u.solids);
  for (const well of entrances) addShell(`subway:${well.report.way}`, well.solids);
  for (const gate of vehicleEntrances) addShell(`garage:${gate.report.way}`, gate.solids);
  for (const stair of stairs) addShell(`stairs:${stair.id}`, [stair.solid, ...stair.walls].map((solid) => ({ ...solid, support: true, through: 2 })));
  for (const mouth of railRamps.mouths) addShell(`rail:${mouth.report.ways[0]}`, mouth.solids);
  for (const front of roadMouths.fronts) addShell(`road:${front.report.ways[0]}`, front.solids);
  for (const wall of bankWalls) addShell(`bank:${wall.report.way}`, [wall.solid, ...wall.guards].map((solid) => ({ ...solid, support: true, through: 2 })));
  // Where a deck is carried on along its road (docs/DECKS.md, Where a deck
  // meets its road), that stretch of the road is drawn as deck, never as
  // ribbon too: the road drawn in its other pieces, each its own entry
  // (ending square at the deck), at every level. The ground is not touched:
  // the grading and the field read the whole road, as before.
  const carriedOf = new Map();
  for (const c of deckPlan.carried) {
    if (!carriedOf.has(c.key)) carriedOf.set(c.key, []);
    carriedOf.get(c.key).push(c);
  }
  const groundRoads = (list) => carriedOf.size === 0 ? list : list.flatMap((road) => {
    const cut = carriedOf.get(road.feature.source_key);
    if (!cut) return [road];
    const caps = structures.capsOf(road.feature);
    return roadPieces(road.feature.line, cut).map((piece) => ({ ...road, feature: { ...road.feature, line: piece.line },
      parts: ribbonParts(piece.line, road.width_m, road.feature.source_key, { caps: [piece.start && caps[0], piece.end && caps[1]] }) }));
  });
  const drawnRoads = groundRoads(roads);
  // Cut the members with the slabs but ship them as ordinary colliding
  // solids. A beam's top must never be read as another roadway.
  const quarterSupports = new Map();
  // Keep artist-owned structures, tunnels and landmark spans clear.
  const freewayKeys = new Set(deckPlanned.filter(d => freeway(d.feature.tags)).map(d => d.key));
  const supportKeys = new Set(drawnDecks.filter(p => freewayKeys.has(p.key) && p.reason !== "tube" &&
    !structuresPlanned.owners.has(p.key) && !deckLandmarks.has(p.key)).map(p => p.key));
  const { solids: supportSolids, reports: memberReports } = bridgeMembers(structureFiles.filter(f => !structuresOutside.includes(f)), carried.stretches, structuresPlanned.owners, water, colourOf);
  const ground = p => inPlace(p) ? groundHeight(...p) : null;
  const fixed = [
    ...allBuildings.filter(b => b.drawn.length).map(b => ({ shape: b.drawn, stands: true })),
    ...pieces.map(({ ground }) => ({ shape: ground.footprint, piece: ground })),
    ...all.areas.filter(a => a.material === "area_water").map(a => ({ shape: a.shape })),
    ...features.filter(f => f.line?.length >= 2 && (f.tags.highway === "steps" || ["rail","tram","light_rail"].includes(f.tags.railway)))
      .flatMap(f => ribbonParts(f.line, f.tags.railway ? 5 : 3, f.source_key).map(shape => ({ shape, clearance: f.tags.railway ? 7 : 3 }))),
    // A fence blocks a shaft but only interrupts a girder if its top
    // reaches that high. Include the allowance for a top over a dip.
    ...all.barriers.filter(b => b.feature.line?.length >= 2).flatMap(({ feature, classified }) =>
      ribbonParts(feature.line, Math.max(1, classified.thickness_m), feature.source_key)
        .map(shape => ({ shape, stands: true, clearance: classified.height_m + BARRIER_ABOVE_M }))),
  ];
  // The entrance planners reserve space against the original roads.
  // Keep later sidewalk and corner extensions out of that space too.
  const edgeObstacles = [
    ...fixed,
    ...[...footUnderpasses.underpasses.flatMap((u) => u.aprons.map((a) => ({ footprint: a.pavement.polygon }))), ...entrances, ...vehicleEntrances, ...railRamps.mouths, ...roadMouths.fronts].map(e => ({ shape: [e.footprint] })),
    ...tubeOpenings.map(o => ({ shape: [o.polygon] })),
  ];
  const { solids: borders, reports: roadEdges, cornerParts } = groundEdges({ roads: drawnRoads, ground, obstacles: edgeObstacles, decks: deckSurfaces,
    parks: all.areas.filter(a => a.material === "area_park").map(a => a.shape) });
  // T0 to T2, as the pavement drawn under them: every curb of a city in the far levels was most of their triangles.
  for (const solid of borders) supportSolids.push({ ...solid, support: true, through: 2 });
  console.log(`ground road edges: ${borders.length} inferred runs`);
  if (supportKeys.size) {
    const obstacles = [
      ...groundRoads(all.roads).flatMap(r => r.parts.map(shape => ({ shape,
        clearance: Math.max(clearanceOf(r.feature.tags), limitsFor(r.feature.tags.highway, place.road_limits ?? {}).clearance_m) }))),
      ...fixed,
    ];
    const { solids, reports } = generateSupports({ plans: drawnDecks, owners: structuresPlanned.owners, eligible: supportKeys, ground, features: mapFeatures, obstacles });
    for (const report of reports) {
      const lists = drawnDecks.find(p => p.key === report.key).lists;
      (lists.supports ??= []).push(report);
    }
    const edges = freewayEdges({ plans: drawnDecks, eligible: supportKeys, decks: deckSurfaces, ground, obstacles, reports });
    for (const solid of [...solids, ...edges]) supportSolids.push({ ...solid, support: true });
    console.log(`freeway supports: ${reports.length} stretches, ${solids.length} members, ${edges.length} inferred parapet runs`);
  }
  // Each piece cut on the T0 tiles' sides as the ground is (the owner,
  // 2026-12-03; docs/TILES3D_DECISIONS.md D24): every part of it goes to the
  // tile holding it, so neighbouring tiles' pieces meet on their shared side
  // at the same points and every level's tile holds its decks inside its
  // rectangle (n = 0).
  {
    const pieces = [...quarterDecks.values(), supportSolids, piers.decks.flatMap(pierSolids)].flat();
    quarterDecks.clear();
    // The index's cells are 8 units: a unit of 16 m makes them about a tile
    // wide. In metres a city's tiles would fill more cells than a Map holds.
    const units = (box) => box.map((mm) => mm / 16000);
    const near = new BoxIndex();
    quarters.forEach(({ rect }, k) => near.add(units(rect), k));
    for (const piece of pieces) {
      const xs = piece.positions.map((p) => p[0] * 1000);
      const ns = piece.positions.map((p) => -p[2] * 1000);
      const box = [Math.min(...xs), Math.min(...ns), Math.max(...xs), Math.max(...ns)];
      for (const k of near.near(grow(units(box), 0.001))) {
        const { name, rect } = quarters[k];
        if (rect[0] > box[2] || rect[2] < box[0] || rect[1] > box[3] || rect[3] < box[1]) continue;
        const cut = clipSolidToRect(piece, rect);
        if (!cut) continue;
        const destination = piece.support ? quarterSupports : quarterDecks;
        if (!destination.has(name)) destination.set(name, []);
        destination.get(name).push(cut);
      }
    }
  }
  // Under a carried stretch the road is not shipped: the gate on the graded
  // road does not read its ground there (the drive check reads the deck).
  const carriedZones = deckPlan.carried.map((c) => {
    const line = roadPieces(all.roads.find((r) => r.feature.source_key === c.key).feature.line, [{ from_m: 0, to_m: c.from_m }, { from_m: c.to_m, to_m: Infinity }])[0]?.line;
    const half = all.roads.find((r) => r.feature.source_key === c.key).width_m / 2 + 1;
    return line && { line, half, box: [Math.min(...line.map((q) => q[0])) - half, Math.min(...line.map((q) => q[1])) - half, Math.max(...line.map((q) => q[0])) + half, Math.max(...line.map((q) => q[1])) + half] };
  }).filter(Boolean);
  // The stretches of ground road between two decks (decks.mjs decksBetween): drawn as decks, or not and why.
  const betweenListed = betweenDecks.listed;
  if (stretches.length) {
    console.log(`ground roads between two decks (decks.mjs decksBetween): ${stretches.length} stretch${stretches.length === 1 ? "" : "es"}; ${stretches.length - betweenDecks.not.length} drawn as measured decks, no bridge tag in the map (${[...betweenDecks.decks.keys()].join(", ") || "none"}); ${betweenDecks.not.length} not; each listed in todo.json decks.between`);
    for (const n of betweenDecks.not) console.log(`  between ${n.decks.map(([key, end]) => `${key} ${end}`).join(" and ")}: ${n.ways.join(", ")} not drawn as a deck: ${n.why}`);
  }
  if (raisedListed.length) console.log(`walkways the map raises and names no bridge (decks.mjs raisedWays; todo.json decks.raised): ${raisedListed.length}, ${raisedListed.filter((w) => w.drawn).length} drawn where the survey shows them, the others on the ground`);
  for (const plan of deckPlan.decks) console.log(`deck ${deckText(plan)}`);
  // Where each drawn deck's ends meet their roads (decks.mjs carryEnds), one line an end.
  const deckJoins = drawnDecks.flatMap((plan) => (plan.lists.joins ?? []).map((j) => ({ key: plan.key, j }))).filter(({ j }) => JOIN_STATUSES.includes(j.status));
  if (deckJoins.length) {
    const n = (status) => deckJoins.filter(({ j }) => j.status === status).length;
    console.log(`deck ends meeting a ground road (todo.json decks, each deck's lists.joins): ${deckJoins.length}; ${n("joined")} joined at the road's height, ${n("measured_continuation")} carried on along the road as the survey measures the deck running on, ${n("guessed_transition")} carried on by a guessed transition, ${n("not_joined")} not joined`);
    for (const { key, j } of deckJoins) console.log(`  deck end ${key} ${j.end}: ${j.status.replaceAll("_", " ")}: ${joinText(j)}`);
  }
  // The decks' profiles smoothed within their measurement (decks.mjs smoothProfiles).
  const deckSmoothed = drawnDecks.map((plan) => plan.lists.smoothed).filter(Boolean);
  if (deckSmoothed.length) console.log(`deck profiles smoothed within ${deckSmoothed[0].within_m} m of their plan (todo.json decks, each deck's lists.smoothed): ${deckSmoothed.reduce((n, x) => n + x.stations, 0)} stations moved, the most ${Math.max(0, ...deckSmoothed.map((x) => x.largest_m))} m`);
  // The decks' lines' corners rounded (decks.mjs roundCorners), and those the map draws tighter than the class's radius.
  const deckCorners = drawnDecks.map((plan) => plan.lists.corners).filter(Boolean);
  if (deckCorners.length) console.log(`deck corners rounded (todo.json decks, each deck's lists.corners): ${deckCorners.reduce((n, c) => n + c.rounded, 0)}, moving a station up to ${Math.max(0, ...deckCorners.map((c) => c.moved_m))} m; ${deckCorners.reduce((n, c) => n + c.tighter.length, 0)} drawn tighter than their class's radius (the map's line); ${deckCorners.reduce((n, c) => n + c.not_rounded.length, 0)} not rounded (at a shared node, or past PLAN_MOVE_SHARE of the width: each in its deck's text)`);
  // Where two decks' slabs overlap at nearly one height (decks.mjs overlapSurfaces): one surface, each tilted toward the other.
  const deckOverlaps = drawnDecks.flatMap((plan) => (plan.lists.overlaps ?? []).map((o) => ({ key: plan.key, o })));
  if (deckOverlaps.length) console.log(`decks overlapping as one surface (todo.json decks, each deck's lists.overlaps): ${deckOverlaps.length} deck sides; ${deckOverlaps.filter(({ o }) => o.capped).length} with the tilt capped at the class's crossfall, leaving up to ${Math.max(0, ...deckOverlaps.map(({ o }) => o.left_m ?? 0))} m`);
  if (deckPlan.decks.length) {
    const count = (status) => deckPlan.decks.filter((plan) => plan.status === status).length;
    console.log(`decks (todo.json decks${decksMeasured ? `; measured by the survey ${decksMeasured.survey.id}, flown ${decksMeasured.survey.flown}, ${decksMeasured.files.length} decks file${decksMeasured.files.length === 1 ? "" : "s"}` : "; no decks file: every deck a guess"}): ${deckPlan.decks.length} structure ways; ${count("measured")} measured, ${count("guess")} a guess, ${count("on_ground")} on the ground (drawn as ground roads), ${count("not_drawn")} not drawn; needs design: ${drawnDecks.filter((plan) => plan.lists.needs_design === "unsupported").length} without designed supports, ${drawnDecks.filter((plan) => plan.lists.needs_design === "landmark").length} landmarks`);
  }
  // Authored profiles and landmarks use the complete line, including
  // any portion outside this selection's outline.
  const deckSquare = (plan) => squareOfPoints(projection, plan.line);
  const deckFailures = [...(decksRead?.failures ?? [])];
  for (const [key, d] of deckLandmarks) if (!drawnDecks.some((plan) => plan.key === key)) deckFailures.push(`the folder ${d.folder}: its declaration "landmark" is on ${key}, which is no deck the build draws now: remove it`);
  for (const why of deckFailures) console.log(`decks: FAILS, ${why}`);

  return {
    ownerAt, deckConflicts, drawnDecks, inventoryListed, quarterDecks, drawnRoads, cornerParts, quarterSupports, memberReports, roadEdges,
    carriedZones, betweenListed, raisedListed, deckSquare, deckFailures,
  };
}
