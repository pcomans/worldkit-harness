// Two independent observations. The top can climb sharply even without
// a reversal. A bank can run across a perfectly even wall. Neither is a
// verdict on whether the barrier belongs there.
import { SAMPLE_M } from "./jagged-tops.mjs";
import { round3 } from "./util.mjs";

export const STEEP_DEG = 60;
export const MIN_RISE_M = 0.5;
export const MIN_BANK_M = 2;
const degrees = (rise, run) => Math.atan2(Math.abs(rise), run) * 180 / Math.PI;

// Drawn centreline points [east, north, top, foot]. Each run reports the
// location of its steepest reading, and distances along the drawn line.
export function barrierInclines(points, width, groundAt) {
  const climbs = [], banks = [];
  let climb, bank, s = 0, missing = 0;
  function finishClimb() {
    if (climb) climbs.push({ ...climb, end: s });
    climb = null;
  }
  function finishBank(end) {
    if (bank) banks.push({ ...bank, end });
    bank = null;
  }
  for (let i = 1; i < points.length; i += 1) {
    const [x, y, z] = points[i - 1], b = points[i];
    const dx = b[0] - x, dy = b[1] - y, dz = b[2] - z;
    const length = Math.hypot(dx, dy);
    if (!length) throw new Error(`barrier at ${x}, ${y}: zero plan length at segment ${i}`);
    const angle = degrees(dz, length);
    if (angle < STEEP_DEG || (climb && climb.sign !== Math.sign(dz))) finishClimb();
    if (angle >= STEEP_DEG) {
      climb ??= { start: s, sign: Math.sign(dz), rise: 0, angle: 0 };
      climb.rise += Math.abs(dz);
      if (angle > climb.angle) {
        climb.angle = angle;
        climb.at = [x + dx / 2, y + dy / 2];
      }
    }
    // Midpoints of consecutive intervals no longer than SAMPLE_M. Read
    // the ground directly at the two faces, across the actual thickness.
    const count = Math.ceil(length / SAMPLE_M);
    const nx = -dy * width / (2 * length), ny = dx * width / (2 * length);
    for (let k = 0; k < count; k += 1) {
      const t = (k + 0.5) / count, e = x + dx * t, n = y + dy * t;
      const left = groundAt(e + nx, n + ny), right = groundAt(e - nx, n - ny);
      const start = s + length * k / count;
      if (left == null || right == null) {
        missing += length / count;
        finishBank(start);
        continue;
      }
      const across = degrees(left - right, width);
      if (across < STEEP_DEG || (bank && bank.sign !== Math.sign(left - right))) finishBank(start);
      if (across < STEEP_DEG) continue;
      bank ??= { start, sign: Math.sign(left - right), angle: 0, exposed: Infinity };
      bank.exposed = Math.min(bank.exposed, z + dz * t - Math.max(left, right));
      if (across > bank.angle) {
        bank.angle = across;
        bank.at = [e, n];
      }
    }
    s += length;
  }
  finishClimb();
  finishBank(s);
  // On a loop the first and last intervals may be one continuous
  // incline. Join before applying the minimum rise or bank length.
  const closed = points.length > 2 && points[0].slice(0, 3).every((v, k) => v === points.at(-1)[k]);
  for (const spans of [climbs, banks]) {
    const first = spans[0], last = spans.at(-1);
    if (!closed || spans.length < 2 || first.start !== 0 || last.end !== s || first.sign !== last.sign) continue;
    spans.shift();
    last.end += first.end;
    if (spans === climbs) last.rise += first.rise;
    else last.exposed = Math.min(first.exposed, last.exposed);
    if (first.angle > last.angle) {
      last.angle = first.angle;
      last.at = first.at;
    }
  }
  const summary = (span) => ({
    from_m: round3(span.start), length_m: round3(span.end - span.start),
    angle_deg: round3(span.angle), at: span.at,
  });
  return {
    climbs: climbs.filter((c) => c.rise >= MIN_RISE_M).map((c) => ({ ...summary(c), rise_m: round3(c.rise) })),
    banks: banks.filter((b) => b.end - b.start >= MIN_BANK_M).map((b) => ({ ...summary(b), exposed_m: round3(b.exposed) })),
    missing_m: round3(missing),
  };
}
