// Decks that end in mid-air (docs/DECKS.md, An end in mid-air).
import { distanceToLine, pointInMultiPolygon } from "./geometry.mjs";
import { round3 } from "./util.mjs";

// An end no more than this over the ground is a step or a low platform.
const AIR_M = 1.5;
// How near something must stand to an end for the end to lead to it, and how
// far another deck's top may lie from the end's.
const NEAR_M = 1, LEVEL_M = 0.6;

/**
 * The ends of the drawn decks where the map goes on but nothing drawn does: no
 * building, flight of stairs, piece or other deck there, and the ground far below.
 * decks: planDecks' drawn plans with their lists; stairs: planStairs';
 * buildings: multipolygons; onPiece(p); topAt(key): the height of the decks
 * but that one over a point, or null; dry(p): whether open ground of the place
 * lies there; onward(key, p): the map's other ways at a node of a way. Over water a gangway leads down to a float, which is not drawn;
 * outside the place its ways go on.
 * Returns [{ way, at, over_m }].
 */
export function endsInAir({ decks, stairs, buildings, onPiece, topAt, dry, onward }) {
  const near = (p, shape) => pointInMultiPolygon(p, shape) || shape.some(([ring]) => distanceToLine(p, [...ring, ring[0]]) <= NEAR_M);
  return decks.flatMap((plan) => {
    if (plan.reason === "tube") return [];
    const others = topAt(plan.key);
    return (plan.lists.ends_above ?? []).filter((end) => end.over_ground_m > AIR_M).flatMap((end) => {
      const p = [end.at[0], -end.at[1]];
      if (!dry(p) || !onward(plan.key, p).length || onPiece(p) || stairs.some((s) => s.report.to_deck && near(p, [s.footprint]) && s.solid.positions.some(([, y]) => Math.abs(y - end.height_m) <= LEVEL_M)) || buildings.some((shape) => near(p, shape))) return [];
      const around = [p, ...Array.from({ length: 8 }, (_, k) => [p[0] + NEAR_M * Math.cos((k * Math.PI) / 4), p[1] + NEAR_M * Math.sin((k * Math.PI) / 4)])];
      if (around.some((q) => { const top = others(q); return top != null && Math.abs(top - end.height_m) <= LEVEL_M; })) return [];
      return [{ way: plan.key, at: p, over_m: round3(end.over_ground_m), onward: onward(plan.key, p) }];
    });
  });
}

/** Each such end, on the item of its bridge: it fails until someone accepts it. */
export function noteEndsInAir(items, ends) {
  for (const [way, of] of Map.groupBy(ends, (end) => end.way)) {
    const item = items.find((i) => i.kind === "bridge_end" && i.ways.includes(way));
    if (!item) throw new Error(`${way} ends in mid-air, and no bridge_end item names it`);
    item.problem = [item.problem, ...of.map((end) => `${way} ends in mid-air at ${round3(end.at[0])}, ${round3(-end.at[1])}, ${end.over_m} m over the ground: ${end.onward.join(", ")} ${end.onward.length > 1 ? "go" : "goes"} on there in the map, but nothing is drawn at its height`)].filter(Boolean).join("; ");
  }
}
