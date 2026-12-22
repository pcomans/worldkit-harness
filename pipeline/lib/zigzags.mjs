// Vertical reversals of the drawn top, independent of ground coverage.
// A half metre on BOTH sides within four metres distinguishes a visible
// notch from a one-way grade or a broad crest. Review candidates only.
import { JOIN_M } from "./jagged-tops.mjs";

export const REACH_M = 4;
export const SWING_M = 0.5;

const distance = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);

// Walk from a vertex until the top passes its height or the reach runs
// out. Keep the strongest opposite excursion and its location for replay.
function flank(points, i, direction, sign, closed) {
  const h = points[i][2];
  let left = REACH_M;
  let best = null;
  for (let k = 1; k < points.length && left > 0; k += 1) {
    const a = points[i];
    i += direction;
    if (closed) i = (i + points.length) % points.length;
    const b = points[i];
    if (!b) break;
    const span = distance(a, b);
    const t = span > left ? left / span : 1;
    const p = a.slice(0, 3).map((v, j) => v + t * (b[j] - v));
    const swing = sign * (h - p[2]);
    if (swing < 0) break;
    if (swing > (best?.swing ?? 0)) best = { swing, p, reach: REACH_M - left + t * span };
    left -= span;
  }
  return best;
}

export function zigzags(points, { join = JOIN_M, maxSpan = Infinity } = {}) {
  const closed = points.length > 2 && distance(points[0], points.at(-1)) <= join;
  const path = closed ? points.slice(0, -1) : points;
  const turns = [];
  for (let i = closed ? 0 : 1; i < path.length - (closed ? 0 : 1); i += 1) {
    const p = path[i];
    // Only the first vertex of a flat stretch can own its turn.
    const sign = Math.sign(p[2] - path.at(i - 1)[2]);
    if (!sign) continue;
    const before = flank(path, i, -1, sign, closed);
    if (!before || before.swing < SWING_M) continue;
    // Measure from each edge of a plateau, independent of traversal direction.
    let end = i, plateau = 0;
    while (closed || end + 1 < path.length) {
      const next = (end + 1) % path.length;
      if (path[next][2] !== p[2]) break;
      plateau += distance(path[end], path[next]);
      end = next;
    }
    const after = flank(path, end, 1, sign, closed);
    if (!after || after.swing < SWING_M) continue;
    if (before.reach + plateau + after.reach > maxSpan) continue;
    turns.push({ index: i, plateau_m: plateau, kind: sign > 0 ? "peak" : "dip", swing_m: Math.min(before.swing, after.swing),
      profile: [before.p, p.slice(0, 3), after.p] });
  }
  return turns;
}
