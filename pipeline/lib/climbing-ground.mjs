// Where the drawn ground still climbs a building's wall, or falls away from
// it (docs/GRADING.md, The survey beside a building): the ground at the wall
// against what the ground a few metres out leads to.
import { round3 } from "./util.mjs";

// Read this far out of the wall: where they meet, and twice in the open.
const AT_M = [0.25, 3.5, 6.5];
// A spot along the wall every so often, and how long a stretch must be to count.
const EVERY_M = 1, LONG_M = 4;
const STEEPEST = 0.5;
export const CLIMB_M = 1;

/** footprint: the building's multipolygon (plan metres, outer rings counterclockwise, holes clockwise);
 * heightAt(x, y): the drawn ground, null for none; built(x, y): whether another
 * building stands there. The longest stretch where the ground at the wall lies
 * CLIMB_M or more off the open ground's own line: { at, climb_m, length_m }, or null. */
export function climbingGround(footprint, heightAt, built) {
  let worst = null;
  for (const ring of footprint.flat()) {
    let run = [];
    const close = () => {
      const length_m = run.length * EVERY_M;
      if (length_m >= LONG_M && (!worst || length_m > worst.length_m)) {
        const most = run.reduce((a, b) => (Math.abs(b.climb) > Math.abs(a.climb) ? b : a));
        worst = { at: most.p.map(round3), climb_m: round3(most.climb), length_m };
      }
      run = [];
    };
    let next = EVERY_M / 2;
    for (let k = 0; k < ring.length; k += 1) {
      const [a, b] = [ring[k], ring[(k + 1) % ring.length]], length = Math.hypot(b[0] - a[0], b[1] - a[1]);
      const u = [(b[0] - a[0]) / length, (b[1] - a[1]) / length];
      let m = next;
      for (; m < length; m += EVERY_M) {
        const spot = (d) => [a[0] + u[0] * m + u[1] * d, a[1] + u[1] * m - u[0] * d];
        const spots = AT_M.map(spot), h = spots.map((p) => (built(...p) ? null : heightAt(...p)));
        // Steeper than ground mostly lies, the open part may be a step (a quay's edge, a wall)
        // or a steep hill: the ground at the wall is held against both, level and the hill's slope.
        const slope = (h[1] - h[2]) / (AT_M[2] - AT_M[1]), rise = h[0] - h[1], along = slope * (AT_M[1] - AT_M[0]);
        const climb = h.includes(null) ? null : Math.abs(slope) > STEEPEST && Math.abs(rise) < Math.abs(rise - along) ? rise : rise - along;
        if (climb == null || Math.abs(climb) < CLIMB_M || (run.length && Math.sign(run[0].climb) !== Math.sign(climb))) close();
        if (climb != null && Math.abs(climb) >= CLIMB_M) run.push({ p: spots[0], climb });
      }
      next = m - length;
    }
    close();
  }
  return worst;
}
