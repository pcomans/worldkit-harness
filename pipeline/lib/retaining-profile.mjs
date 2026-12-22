// Join a dip along a supporting line. The greatest forward slope in one
// opening width clears every intervening sample. Limit slopes to 1:5 to avoid
// extending steep banks. Review any metre-scale lift or blocked crossing.
import { round3 } from "./util.mjs";
import { SWING_M } from "./zigzags.mjs";

// Larger lifts could close real openings in a cutting (GH-7).
const ARTIST_LIFT_M = 1;

export function bridgeDips(rows, side, width, blocked) {
  const top = rows.map((g) => g.walls[side].top);
  const changes = [];
  for (let i = 0; i + 2 < rows.length; i++) {
    let grade = -Infinity, j = i;
    for (let k = i + 1; k < rows.length && rows[k].t - rows[i].t <= width; k++) {
      const slope = (top[k] - top[i]) / (rows[k].t - rows[i].t);
      if (slope > grade) {
        grade = slope;
        j = k;
      }
    }
    if (j <= i + 1 || Math.abs(grade) > 0.20) continue;
    const interior = top.slice(i + 1, j);
    if (Math.min(top[i], top[j]) - Math.min(...interior) < SWING_M) continue;
    const line = (k) => top[i] + grade * (rows[k].t - rows[i].t);
    const lifts = interior.map((h, m) => line(i + 1 + m) - h);
    const lift = Math.max(...lifts);
    const peak = rows[i + 1 + lifts.indexOf(lift)];
    const wall = peak.walls[side];
    const u = (wall.a + wall.b) / 2;
    const at = peak.p.map((v, k) => round3(v + u * peak.n[k]));
    const stop = blocked(i, j);
    const review = stop || lift >= ARTIST_LIFT_M;
    changes.push({
      side: side === 0 ? "right" : "left",
      at: [at[0], round3(wall.top), -at[1]],
      out_m: [rows[i].t, rows[j].t].map(round3),
      proposed_lift_m: round3(lift),
      blocked: stop,
      review: review ? "environment_artist" : null,
      profile: rows.slice(i, j + 1).map((g, m) => {
        const k = i + m;
        const w = g.walls[side];
        if (!review && k > i && k < j && line(k) > w.top) {
          w.top = line(k);
          w.raised = true;
        }
        return [g.t, top[k], w.top].map(round3);
      }),
    });
    i = j - 1;
  }
  return changes;
}
