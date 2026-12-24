// Whether build-slice.mjs fails (exits 1): the unsolved spots with the
// place's decisions (unsolved.mjs unsolvedSpots), and every reason the
// build fails, one line each.

import { unsolvedSpots } from "./unsolved.mjs";

/**
 * items: the unsolved spots found; decisions: the place's; maxMove: its
 * move limit; graded: whether the build grades (--grade): a build that
 * does not finds no moves of the ground, so a decision it does not find is
 * only reported. checked (the ground check per level, each with
 * its failures) and gate (way-check.mjs gradeGate's, or null) are the
 * build's other checks; pieces: which spots each of the place's pieces
 * touches and lists in its touches (unsolved.mjs); pieceReports: [{ id, failing: [why] }], each
 * piece's own checks where they fail (docs/PIECES.md: its join with the
 * ground round it, its ground inside, what it replaces); world: the world
 * tree's own failures (world-tree.mjs: a folder in the wrong square, a
 * piece's evidence, a list edited by hand); folders: spot id → its folder
 * in the tree, named with a stale decision; unchecked: stale decision id →
 * why this build does not judge it (a cut-down build that does not cover
 * its folder's square: listed as not checked, not failing); elsewhere: the
 * ids of the spots a cut-down build (--cells) does not build (no part of
 * them touches a cell built): their failures are listed apart, and do not
 * fail that build (docs/WORLD.md, Cut-down builds); roads: one line per
 * road failure read over the whole place (a road type with no class,
 * classify.mjs unclassifiedRoadFailures; a deck across a drawn road or
 * passage with too little room, docs/DECKS.md A deck across a way; a
 * passage running into a wall where a piece of its opening would not
 * clean, docs/SHAPES.md Ways through buildings), so a
 * cut-down build fails on them too; boxes: one line per building box drawn
 * at level 0 that rests on nothing (rests-on.mjs, PHP-317), in the cells
 * built; tiles: one line per tile whose land lies beyond its level's bound
 * (far-mesh.mjs, beyond). Returns { todo
 * (unsolvedSpots'), failures: [why], elsewhere: [why] }: the build fails
 * when failures is not empty.
 */
export function buildVerdict({ items, decisions = {}, maxMove, graded, deepSkirts, checked = [], gate = null, pieces = {}, pieceReports = [], world = [], folders = {}, unchecked = new Map(), elsewhere = new Set(), roads = [], boxes = [], tiles = [] }) {
  if (deepSkirts !== undefined) throw new Error("buildVerdict: deepSkirts is gone (PHP-218: skirts hang under every tile edge at their level's own depth; no per-tile depth, no skirt too deep)");
  if (typeof graded !== "boolean") throw new Error("buildVerdict: graded must be true or false");
  const todo = unsolvedSpots(items, decisions, maxMove, { graded, pieces, unchecked });
  const failures = [
    ...checked.filter((c) => c.failures.length > 0).map((c) => `ground check, level ${c.level}: ${c.failures.join(", ")}`),
    ...(gate?.faults.length > 0 ? [`the graded roads' gate: ${gate.faults.length} faults`] : []),
    ...(gate?.undrivable.length > 0 ? [`the graded roads' gate: ${gate.undrivable.length} undrivable`] : []),
    ...todo.failing.filter((item) => !elsewhere.has(item.id)).map((item) => `unsolved spot ${item.id}: ${item.failing}`),
    ...todo.stale.filter((d) => d.failing).map((d) => `the decision for ${d.id}${folders[d.id] ? ` (${folders[d.id]})` : ""}: ${d.failing}`),
    ...pieceReports.flatMap((p) => (p.failing ?? []).map((why) => `the piece ${p.id}: ${why}`)),
    ...todo.pieceFailing.map((p) => `the piece ${p.piece}: ${p.why}`),
    ...world.map((why) => `the world tree: ${why}`),
    ...roads,
    ...boxes,
    ...tiles,
  ];
  return { todo, failures, elsewhere: todo.failing.filter((item) => elsewhere.has(item.id)).map((item) => `unsolved spot ${item.id}: ${item.failing}`) };
}
