import { centroid } from "../lib/geometry.mjs";
import { round3 } from "../lib/util.mjs";
import { buildVerdict } from "../lib/build-verdict.mjs";
import { withCovers } from "../lib/unsolved.mjs";
import { annotateTouched, itemGeometry, pieceAcknowledgements } from "../lib/piece-spots.mjs";
import {
  DECK_SPOT, HEIGHT_SPOT, cellsTouched, coversSquare, geometryMeetsRects, lonLatOf, notCoveredText, pieceEvidence, pieceFolderOf, locationOfPlan,
  spotFolderOf, squareOfPoints, treeFailures, writeLists,
} from "../lib/world-tree.mjs";

/** Match unresolved spots to hand work and report what this build could check. */
export function reviewIssues({
  site: { option, projection, mapFeatures, placeCodes, gridCells, inPlace, codes, basinWater },
  world: { tree, decisions, heights, pieces, piecesElsewhere },
  layers: { all, features },
  terrain: { graded },
  plans: { viewOf, deckPlan },
  decks: { drawnDecks, deckSquare, deckFailures },
  buildings: { buildingsLifted },
  buildingLists: { heightEntries, heightFailures },
  objects: { listFailures },
  issues: {
    viewField, outlineRange, maxMove, structureItems, wallItems, mapGeometryOf, coveredItems, movedItems, groundItems, holeItems, climbItems, stairItems, groundOf,
    sizeBeforeOf, patchGround,
  },
  blockedItems,
}) {
  // An accept is held against a patch's own ground, not its box.
  for (const [patch, xy] of patchGround) withCovers(patch, xy, ([x, z]) => [x, -z]);
  // Each item's geometry, plan (piece-spots.mjs itemGeometry; docs/PIECES.md,
  // What a footprint touches): its point and ends, every way's line (a wall's
  // or a bridge's ways, a tunnel, a road, a water's outline), its ground past
  // the move limit without the pieces.
  const lineOf = new Map(features.filter((f) => f.line).map((f) => [f.source_key, f.line]));
  const wallLinesOf = new Map(wallItems.map((i) => [i.id, i.lines]));
  const spotItems = [
    ...structureItems,
    ...movedItems.map(({ stretches: _, ...i }) => i),
    ...groundItems,
    ...coveredItems,
    ...wallItems.map(({ lines: _, ...i }) => i),
    ...holeItems,
    ...climbItems,
    ...stairItems,
    ...blockedItems,
    ...(graded?.field.waters ?? []).filter((w) => !w.flattened).map((w) => ({ id: `odd_water:${w.source_key}`, kind: "odd_water", at: w.at, line: all.areas.find((a) => a.feature.source_key === w.source_key).shape[0][0],
      did: "kept the ground (not flattened): its outline's ground varies too much for a water's level, and the survey shows no still water inside", size_m: w.edge_range_m, size: "the ground's range along its outline" })),
    ...all.areas.filter((a) => a.material === "area_basin" && !basinWater.some((w) => w.found.basin === a.feature.source_key) && inPlace(centroid(a.shape))).map((a) => ({ id: `odd_water:${a.feature.source_key}`, kind: "odd_water", at: centroid(a.shape), line: a.shape[0][0],
      did: "a stormwater basin by its tags: drawn as basin ground on the ground, not as water", size_m: outlineRange(a.shape), size: "the ground's range along its outline" })),
  ];
  // Which spots each piece's footprint touches and which its piece file
  // lists in touches, and the piece decisions against their pieces
  // (piece-spots.mjs; docs/PIECES.md, What a footprint touches); each touched
  // spot listed with its size without the pieces and its text kept to what
  // the build does.
  const withGeometry = spotItems.map((item) => ({ id: item.id, geometry: itemGeometry(item, { lineOf, wallLines: wallLinesOf.get(item.id) ?? [], ground: groundOf.get(item.id) ?? [] }) }));
  const acknowledged = pieceAcknowledgements(pieces, withGeometry, decisions);
  const piecesHold = acknowledged.pieces;
  for (const [id, { touched }] of Object.entries(piecesHold)) console.log(`piece ${id}: its footprint touches ${touched.length} unsolved spots: ${touched.join(" ")}`);
  const spots = annotateTouched(spotItems.map(({ line, look, fixed: _, ...item }) => ({ ...item, size_m: round3(item.size_m), at: [round3(item.at[0]), round3(-item.at[1])], ...(item.ends ? { ends: item.ends.map((p) => [round3(p[0]), round3(-p[1])]) } : {}), view: line ? viewOf(look ?? line, item.at, viewField) : null })),
    piecesHold, decisions, sizeBeforeOf);
  const pieceReports = [...(graded?.report.pieces ?? []), ...acknowledged.reports];
  // A cut-down build judges a decision whose spot it does not find only where
  // it builds every cell of the place in that decision's square (docs/WORLD.md,
  // Cut-down builds); elsewhere it is not checked, never "remove".
  // Each spot's fixed map geometry (its square in the world tree, below), and
  // the cells it touches (any part of its geometry as a footprint reads it,
  // its fixed geometry, the footprint of the piece that resolves it): a
  // cut-down build (--cells) fails only on the spots touching a cell it
  // builds, and lists the others apart (docs/WORLD.md, Cut-down builds).
  const fixedOf = (item) => {
    switch (item.kind) {
      case "tunnel_mouth": return [item.at];
      case "bridge_end": return item.ways.flatMap(key => lineOf.get(key));
      case "retaining_wall": return (wallLinesOf.get(item.id) ?? [item.line]).flat();
      case "road_under_structure": return item.fixed;
      case "road_moved_too_far": return mapGeometryOf(item.id.slice("road_moved_too_far:".length)) ?? item.line;
      case "ground_moved_too_far": return (item.way != null && mapGeometryOf(item.way)) || [item.at];
      default: return mapGeometryOf(item.id.slice(item.kind.length + 1)) ?? item.line ?? [item.at];
    }
  };
  const footprintOf = new Map(pieces.map(({ piece }) => [piece.id, piece.footprint.map(([x, z]) => [x, -z])]));
  const geometryOf = new Map(withGeometry.map(({ id, geometry }) => [id, geometry]));
  const spotGeometry = new Map(spotItems.map((item) => {
    const g = geometryOf.get(item.id);
    const resolving = decisions[item.id]?.decision === "piece" ? footprintOf.get(decisions[item.id].piece) : null;
    return [item.id, { points: [...g.points, ...fixedOf(item)], lines: g.lines, ground: g.ground, rings: resolving ? [resolving] : [] }];
  }));
  // The hand work's cells (T2 addresses) each spot touches: its lists.
  const spotCells = new Map(spotItems.map((item) => [item.id, cellsTouched(projection, spotGeometry.get(item.id))]));
  // "Elsewhere" only for a spot no piece is involved in: none touches it, no
  // piece decision names it (a piece's problems are always the build's own,
  // in every build), and nothing of it, its ground past the limit with the
  // pieces among it, lies in a grid cell built (the build's units, not the
  // hand work's T2 cells).
  const pieceInvolved = new Set([...Object.values(piecesHold).flatMap((h) => [...(h.touched ?? []), ...(h.touches ?? [])]), ...Object.entries(decisions).filter(([, d]) => d.decision === "piece").map(([id]) => id)]);
  const patchRings = (item) => (item.patches ?? []).map(({ box: [x0, z0, x1, z1] }) => [[x0, -z0], [x1, -z0], [x1, -z1], [x0, -z1]]);
  const builtRects = gridCells.map((cell) => cell.rect.map((v) => v / 1000));
  const elsewhere = new Set(option("cells") == null ? [] : spotItems.filter((item) => {
    const g = spotGeometry.get(item.id);
    return !pieceInvolved.has(item.id) && !geometryMeetsRects({ ...g, rings: [...g.rings, ...patchRings(item)] }, builtRects);
  }).map((item) => item.id));
  const covers = coversSquare(placeCodes, codes);
  const spotIds = new Set(spots.map((s) => s.id));
  const unchecked = new Map(Object.keys(decisions).filter((id) => !spotIds.has(id) && !covers(tree.spotFolders.get(id).code,tree.spotFolders.get(id).cells)).map((id) => [id, notCoveredText(tree.spotFolders.get(id).code)]));
  // A spot here may be another block's piece's (a bridge is one spot, end to end): judged by what its footprint touches, as its own are.
  const found = new Set(spots.map((item) => item.id));
  const judgedPieces = { ...piecesHold, ...Object.fromEntries(Object.entries(pieceAcknowledgements(piecesElsewhere, withGeometry).pieces).map(([id, hold]) => [id, { ...hold, touches: hold.touches.filter((spot) => found.has(spot)) }])) };
  const { todo } = buildVerdict({ items: spots, decisions, maxMove, graded: graded != null, pieces: judgedPieces, pieceReports, unchecked, elsewhere });

  // The world tree (docs/WORLD.md): each spot's square, from its fixed map
  // geometry (never from where its damage is): a tunnel's mouth its end
  // node; a bridge its ends in the place (its middle node when it has none);
  // a wall every one of its ways' lines; a road under a structure where its
  // line crosses the structure's (its end node at a mouth); a road moved too
  // far its way's line; ground moved too far the line or outline of the way
  // or water named in its id; a water its outline. Each piece's square from
  // its footprint. A folder elsewhere fails, naming the right one; the
  // lists are written into the tree for every cell built.
  const worldFailures = [];
  const worldNotChecked = [];
  let photosNeeded = [];
  const squareOf = new Map();
  const treeStarted = [performance.now(), process.memoryUsage().rss];
  if (tree) {
    for (const item of spotItems) squareOf.set(item.id, squareOfPoints(projection, fixedOf(item)));
    // Each piece: its square, its cells, its evidence (docs/WORLD.md, Photo evidence).
    const toPlan = ([x, z]) => [x, -z];
    const pieceEntries = pieces.map(({ piece }) => {
      const footprint = piece.footprint.map(toPlan);
      const square = squareOfPoints(projection, footprint);
      const folder = tree.pieceFolders.get(piece.id).folder;
      const evidence = pieceEvidence(piece, tree.searches[piece.id], projection, folder);
      worldFailures.push(...evidence.failures);
      photosNeeded.push(...evidence.photos);
      return { id: piece.id, square, folder, footprint, cells: cellsTouched(projection, { rings: [footprint] }), parts: evidence.parts, guessed: evidence.guessed, inferred: evidence.inferred };
    });
    // A building's height folder (docs/HEIGHTS.md) is filed as its
    // measured building is: the smallest square holding its outline.
    const heightSpots = heightEntries.map((h) => ({ id: `${HEIGHT_SPOT}:${h.source_key}`, square: h.square }));
    // A deck's landmark folder (docs/DECKS.md): the smallest square holding its line in the place.
    heightSpots.push(...drawnDecks.map((plan) => ({ id: `${DECK_SPOT}:${plan.key}`, square: deckSquare(plan) })));
    // Every building file folder of a building the map has, anywhere in the
    // tree: filed by the cells of its outline (docs/BUILDINGS.md, Where files
    // live), another block's building too.
    const buildingCells = mapFeatures.filter((f) => f.area && tree.buildingFolders.has(f.source_key)).map((f) => ({ key: f.source_key, cells: cellsTouched(projection, { rings: f.area.map((polygon) => polygon[0]) }) }));
    // A deck's hand profile folder (docs/DECKS.md, A hand deck profile): filed
    // as its landmark folder is; every folder of a deck of this place, anywhere
    // in the tree (one outside the place's squares is not read: it fails here).
    const deckProfileSquares = [...tree.deckProfileFolders.keys()].flatMap((key) => deckPlan.decks.filter((plan) => plan.key === key).map((plan) => ({ key, square: deckSquare(plan) })));
    const checkedTree = treeFailures(tree, { spots: [...spotItems.map((item) => ({ id: item.id, square: squareOf.get(item.id) })), ...heightSpots], pieces: pieceEntries, buildings: buildingCells, deckProfiles: deckProfileSquares, graded: graded != null, covers });
    worldFailures.push(...heightFailures);
    worldFailures.push(...listFailures);
    worldFailures.push(...deckFailures);
    worldFailures.push(...checkedTree.failures);
    worldNotChecked.push(...checkedTree.notChecked);
    // The lists: every spot touching each cell built (any part of its
    // geometry as a footprint reads it, its fixed geometry, the footprint of
    // the piece that resolves it). What the lists say of a place on the
    // Earth is [lon, lat] (fileAt: a world x, z as todo.json has it, 9
    // decimals); todo.json keeps the build's x, z.
    const fileAt = ([x, z]) => lonLatOf(projection, [x, -z]);
    const failingIds = new Set(todo.failing.map((i) => i.id));
    const pieceOf = new Map(pieceEntries.map((p) => [p.id, p]));
    const listedSpots = spotItems.map((item) => {
      const listedItem = todo.items.find((i) => i.id === item.id);
      const decision = decisions[item.id];
      const resolving = decision?.decision === "piece" ? pieceOf.get(decision.piece) : null;
      const square = squareOf.get(item.id);
      const status = failingIds.has(item.id) ? "failing" : !decision ? "open" : decision.decision === "accept" ? "accepted" : decision.decision === "piece" ? "piece" : "decided";
      return {
        id: item.id, kind: item.kind, status, square, folder: spotFolderOf(square, item.id), has_folder: tree.spotFolders.get(item.id)?.code === square,
        size_m: listedItem.size_m, ...(listedItem.size_before_piece_m != null ? { size_before_piece_m: listedItem.size_before_piece_m } : {}),
        ...(listedItem.failing ? { failing: listedItem.failing } : {}),
        ...(decision ? { decision: decision.decision, ...(decision.piece ? { piece: decision.piece } : {}) } : {}),
        ...(resolving ? { guessed_parts: resolving.guessed, inferred_parts: resolving.inferred } : {}),
        at: fileAt(listedItem.at), location: locationOfPlan(projection, item.at),
        cells: spotCells.get(item.id),
      };
    });
    for (const item of todo.items) Object.assign(item, { square: squareOf.get(item.id), folder: spotFolderOf(squareOf.get(item.id), item.id) });
    const suspectNotes = [];
    worldFailures.push(...writeLists(tree.selection, {
      notes: suspectNotes,
      cells: codes,
      spots: listedSpots,
      pieces: pieceEntries.map(({ footprint: _, ...p }) => ({ ...p, folder: pieceFolderOf(p.square, p.id) })),
      photos: photosNeeded.map((p) => ({ ...p, at: fileAt(p.at) })),
      lifted: buildingsLifted.map((l) => ({ ...l, at: fileAt(l.at) })),
      heights: heights ? { survey: heights.survey, entries: heightEntries.map((h) => ({ ...h, at: fileAt(h.at) })) } : null,
      // A full build removes the lists of cells no longer in the place.
      placeCells: option("cells") == null ? placeCodes : null,
    }));
    // The suspects' lists (docs/SUSPECTS.md) pruned and summed with the
    // build's: their problems said, never the build's failures.
    for (const why of suspectNotes) console.log(`  suspects (does not fail the build): ${why}`);
    console.log(`world tree: ${round3((performance.now() - treeStarted[0]) / 1000)} s; resident ${Math.round(treeStarted[1] / 2 ** 20)} → ${Math.round(process.memoryUsage().rss / 2 ** 20)} MB (peak so far ${Math.round(process.resourceUsage().maxRSS / 1024)} MB)`);
    console.log(`world tree ${tree.root}: ${spotItems.length} spots in ${new Set(squareOf.values()).size} grid squares; ${tree.spotFolders.size} spot folders, ${tree.pieceFolders.size} piece folders; lists written for ${codes.length} cells; ${photosNeeded.length} photos needed`);
    for (const why of worldFailures) console.log(`  fails the build: ${why}`);
  }

  return { piecesHold: judgedPieces, spots, pieceReports, elsewhere, unchecked, todo, worldFailures, worldNotChecked, photosNeeded };
}
