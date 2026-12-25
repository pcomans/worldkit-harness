// Mapped sidewalks the ground drops away under (docs/GRADING.md, Unsolved
// spots, sidewalk_in_hole). A street's sidewalk runs level with the street,
// so a stretch of one deep below everything round it is more likely the
// survey's than the street's: a building site open on the day it was flown.
// The survey cannot say which, so nothing is filled: the spot is listed for
// a person to look at.
//
// At a station the hole's depth is how far the ground lies under the lowest
// of four rims: the highest ground beside it on the left, on the right, and
// along the way behind and ahead. A sidewalk on a hill has no rim downhill,
// one in a cutting none where the cutting opens, one that dips with its
// street none on the street's side.

import { belowGround } from "./classify.mjs";

const STATION_M = 2;
// The ground beside the way is read this far out: past the sidewalk's own
// width, and short of a street's far side.
const BESIDE_M = Object.freeze([6, 9]);
// The ground along the way is read from this far to this far off.
const ALONG_M = Object.freeze([6, 60]);
// A shallower dip is the ground's own.
export const HOLE_M = 1.5;

const tagged = (value) => value != null && value !== "no";
const onGround = (tags) => tags.highway === "footway" && tags.footway === "sidewalk" && belowGround(tags) == null
  && !tagged(tags.tunnel) && !tagged(tags.bridge) && !tagged(tags.covered) && (tags.layer ?? "0") === "0";

const highest = (heights) => heights.reduce((best, h) => (h != null && (best == null || h > best) ? h : best), null);

/**
 * The deepest hole a line ([[east, north]]) crosses in the ground
 * `heightAt(x, y)` (plan metres → metres, null without data), at least
 * HOLE_M deep: { at (plan), depth_m, length_m (of all its stretches so
 * deep, to a station) }, or null.
 */
export function holeAlong(line, heightAt) {
  const stations = [];
  let from = 0;
  for (let k = 1; k < line.length; k += 1) {
    const [a, b] = [line[k - 1], line[k]];
    const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (length === 0) continue;
    const d = [(b[0] - a[0]) / length, (b[1] - a[1]) / length];
    for (let s = Math.ceil(from / STATION_M) * STATION_M; s < from + length; s += STATION_M) {
      const p = [a[0] + d[0] * (s - from), a[1] + d[1] * (s - from)];
      stations.push({ s, p, d, h: heightAt(p[0], p[1]) });
    }
    from += length;
  }
  const [near, far] = ALONG_M.map((m) => Math.round(m / STATION_M));
  const along = (k, step) => {
    const heights = [];
    for (let n = near; n <= far; n += 1) heights.push(stations[k + step * n]?.h);
    return highest(heights);
  };
  let best = null;
  let deep = 0;
  stations.forEach(({ p, d, h }, k) => {
    if (h == null) return;
    const rims = [along(k, -1), along(k, 1)];
    // The rims along the way come from heights already read; most stations end here.
    if (rims.some((rim) => rim == null || rim - h < HOLE_M)) return;
    for (const side of [1, -1]) rims.push(highest(BESIDE_M.map((m) => heightAt(p[0] - d[1] * side * m, p[1] + d[0] * side * m))));
    if (rims.some((rim) => rim == null || rim - h < HOLE_M)) return;
    deep += 1;
    const depth_m = Math.min(...rims) - h;
    if (best == null || depth_m > best.depth_m) best = { at: p, depth_m };
  });
  return best && { ...best, length_m: deep * STATION_M };
}

/**
 * features: the map's; heightAt: the survey; skip: the keys of ways that
 * are structures, not ground. Returns [{ source_key, line, at, depth_m,
 * length_m }], one per sidewalk that crosses a hole.
 */
export function sidewalkHoles(features, heightAt, { skip = new Set() } = {}) {
  return features.filter((f) => f.line && onGround(f.tags) && !skip.has(f.source_key)).flatMap((f) => {
    const hole = holeAlong(f.line, heightAt);
    return hole ? [{ source_key: f.source_key, line: f.line, ...hole }] : [];
  });
}
