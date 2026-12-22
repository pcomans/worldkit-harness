// The unsolved spots against the place's hand-made pieces (docs/PIECES.md,
// What a footprint touches), as build-slice.mjs wires them: each spot's
// geometry; which spots each footprint touches and which its piece file
// lists in `touches`; the place's piece decisions against their pieces;
// each touched spot's size without the pieces and its text. Plan
// coordinates throughout (east, north).

import { pieceDecisionFailures, touchedItems } from "./pieces.mjs";

/**
 * A spot's geometry for touching (pieces.mjs touchedItems): its point and
 * ends, every way's line (its own `line`; a wall's ways, `wallLines`; a
 * bridge's ways, by key from `lineOf`), and its ground past the move limit
 * WITHOUT the pieces (`ground`: plan point lists), so a footprint over a
 * cut it erased still touches the spot the cut was.
 */
export function itemGeometry(item, { lineOf = new Map(), wallLines = [], ground = [] } = {}) {
  return {
    points: [item.at, ...(item.ends ?? [])],
    lines: [item.line, ...wallLines, ...(item.kind === "bridge_end" ? (item.ways ?? []).map((k) => lineOf.get(k)) : [])].filter((l) => l && l.length > 0),
    ground,
  };
}

/**
 * pieces: [{ piece (its file), ground (pieceGround's) }]; items: [{ id,
 * geometry }]; decisions: the place's. Returns { pieces: { [piece id]: {
 * touched, touches } } (for unsolved.mjs), reports: [{ id (the piece),
 * failing: [why] }] (a piece decision whose max_move_m is not its
 * piece's) }.
 */
export function pieceAcknowledgements(pieces, items, decisions = {}) {
  const held = Object.fromEntries(pieces.map(({ piece, ground }) => [ground.id, { touched: touchedItems(ground, items), touches: piece.touches ?? [] }]));
  const reports = pieceDecisionFailures(pieces.map((p) => p.piece), decisions).map(({ id, why }) => ({ id: decisions[id].piece, failing: [`the decision for ${id}: ${why}`] }));
  return { pieces: held, reports };
}

/**
 * The spots as listed (todo.json), each a footprint touches given its size
 * without the pieces (`size_before_piece_m`, from `before`: id → metres)
 * beside its size with them (`size_m`), and its text (`did`) kept to what
 * the build does: for a spot a piece resolves (its decision names the
 * piece) "made by hand by the piece", the build's own text moved to
 * `did_without_piece`; for one a piece only overlaps, the build's text said
 * to hold outside the footprint. Returns new objects; untouched spots as
 * they were.
 */
export function annotateTouched(spots, held, decisions = {}, before = new Map()) {
  const touchedBy = new Map();
  for (const [piece, { touched }] of Object.entries(held)) for (const id of touched) touchedBy.set(id, [...(touchedBy.get(id) ?? []), piece]);
  return spots.map((spot) => {
    const by = touchedBy.get(spot.id);
    if (!by) return spot;
    const decision = decisions[spot.id];
    const resolvedBy = decision?.decision === "piece" && by.includes(decision.piece) ? decision.piece : null;
    const size = Math.round((before.get(spot.id) ?? spot.size_m) * 1000) / 1000;
    const did = resolvedBy
      ? { did: `made by hand by the piece "${resolvedBy}"`, did_without_piece: spot.did }
      : { did: `outside the footprint of the piece${by.length > 1 ? "s" : ""} ${by.map((p) => `"${p}"`).join(", ")} (which stand${by.length > 1 ? "" : "s"} its own ground and solids inside): ${spot.did}` };
    return { ...spot, size_before_piece_m: size, ...did };
  });
}

/**
 * The ground_moved_too_far items found only without the pieces (a
 * footprint covers all their ground), from attributeMoves's extra with
 * (`after`) and without (`beforeExtra`) the pieces: the caller lists them
 * too, size 0 with the pieces, so a piece decision on one holds rather than
 * going stale.
 */
export const onlyBefore = (after, beforeExtra) => {
  const ids = new Set(after.map((e) => e.id));
  return beforeExtra.filter((e) => !ids.has(e.id));
};
