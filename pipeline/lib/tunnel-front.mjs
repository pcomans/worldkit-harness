import { pieceMesh } from "./pieces.mjs";

/** How far a tunnel front stands out from the ground or building behind it. */
export const FRONT_M = 0.6;

/** A closed box of the ground's shell. `at(s, u)`: a point `s` along and `u` across. */
export const boxAt = (at, from, to, low, high, bottom, top, colour) => ({
  ...pieceMesh({ solids: [{ prism: { ring: [at(from, low), at(to, low), at(to, high), at(from, high)].map(([x, y]) => [x, -y]), bottom, top }, colour }] }), support: true, through: 2,
});

/** A closed solid from `lo` to `hi` across, its side seen from there `outline`: [[s along, height], ...]. */
export function alongFace(at, lo, hi, outline, colour) {
  // A face's depth runs to the right in world [east, south] coordinates.
  const world = (s) => { const [east, north] = at(s, hi); return [east, -north]; };
  return pieceMesh({ solids: [{ face: { from: world(0), to: world(1), outline, depth: hi - lo }, colour }] });
}

/**
 * A closed concrete tunnel front from `low` to `high` across, its back at
 * s = 0 and its face at FRONT_M. openings, from low to high: [{ low, high, lintel }].
 * The dark is a face, not a hole: there is no tunnel behind it.
 */
export function tunnelFront(at, { low, high, foot, top, openings }) {
  const box = (...args) => boxAt(at, ...args), head = Math.max(...openings.map((o) => o.lintel));
  const solids = [];
  let from = low;
  for (const o of openings) {
    solids.push(box(0, 0.1, o.low, o.high, foot, o.lintel, "#17191c"));
    if (o.low > from) solids.push(box(0, FRONT_M, from, o.low, foot, head, "#afa99e"));
    if (o.lintel < head) solids.push(box(0, FRONT_M, o.low, o.high, o.lintel, head, "#afa99e"));
    // What the map does not show is marked (docs/STRUCTURES.md).
    solids.push(box(FRONT_M, FRONT_M + 0.05, o.low, o.high, o.lintel, o.lintel + 0.1, "#ff8000"));
    from = o.high;
  }
  if (high > from) solids.push(box(0, FRONT_M, from, high, foot, head, "#afa99e"));
  solids.push(box(0, FRONT_M, low, high, head, top, "#b3afa6"));
  return solids;
}
