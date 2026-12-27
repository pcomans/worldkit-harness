// The synthetic world-tree place with the decks' ways (world-place.mjs,
// { decks: true }) and a made-up point cloud of them (point-cloud.mjs), one
// LAS tile in a made-up Transverse Mercator:
// - the ground (class 2) every half metre over x 15 to 160, y 100 to 160,
//   (every 0.4 m) at the plane (the ground without the survey's hump), except where w71's
//   deck hides it over w72 (x 74 to 86, y 115.5 to 124.5): no ground return
//   there;
// - w71's deck (class 17) every quarter metre over its drawn width, at
//   DECK_TOP over the plane, rising 6 m over w72; between x 100 and 104 a
//   second level 5 m over it (two decks over each other: stacked), and at
//   x 60 a thin station (its returns on a quarter of its strip: too few);
// - w79's deck (class 17), built though the map says it is not finished,
//   every quarter metre over 6 m at 3 m over the plane;
// - nothing of a deck over w74 (the survey has its ground) or w75 (newer
//   than the survey).
// With { ends: "continued" } or { ends: "wall" } (the deck ends' tests,
// deck-ends.test.mjs): w71's deck levels off at END_OVER_M over the plane
// from x 113 to its mapped end at x 130, over its road w73 there; with
// "continued" its deck returns run on along w73 beyond the map's end of
// the bridge, falling END_FALL a metre (against the plane) to meet the
// plane at x 130 + END_RUN_M; with "wall" nothing runs on (an abutment).
// With { between: true } (docs/DECKS.md, Between two decks): the map's
// ways along y 180 too (world-place.mjs BETWEEN_WAYS), the ground every
// 0.4 m over x 15 to 145, y 170 to 190, but under the decks (x 30 to 120,
// y 177 to 183); one deck (class 17) every quarter metre over x 30 to 120
// along it, at BETWEEN_TOP over the plane: rising from w91's start to 2.5 m,
// on along w92 (which the map does not tag as a bridge), and down to w93's
// end. Along y 200 (w95 to w97) the ground every 0.4 m over x 15 to 145,
// y 190 to 210, but under the two bridges, and their decks at BETWEEN_TOP
// over the plane over x 30 to 60 and 90 to 120: nothing of a deck over w96
// (the ground there), so the stretch w96 is refused.
// With { stacked: "seed" }, "flat", "seed-flat" or "covered": the same points, the
// map's stacked ways as world-place.mjs's "stacked-<variant>" (w110's line
// ending at x 120; w111 and w112 on w110's layer).
// With { stacked: true } (docs/DECKS.md, A way hidden under a deck): the
// map's stacked ways too (world-place.mjs STACKED_WAYS), and the upper
// deck's top (class 17) every quarter metre over x 30 to 130, y 218 to
// 236, STACKED_TOP over the plane: wider than its mapped 12 m, so it
// covers w111's and w112's strips there and the survey reads only it; and
// w111's own surface beyond it, x 130 to 150 over its strip, STACKED_LOW
// over the plane (STACKED_UNDER under the top).
// A survey description beside it, outside the point folder.

import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { createProjection } from "../../pipeline/lib/projection.mjs";
import { ORIGIN } from "./world-place.mjs";
import { plane, writeWorldPlace } from "./world-place.mjs";
import { SYNTHETIC_COMPOUND, gpsTimeOf, toSource, writeLas } from "./point-cloud.mjs";

export const DECK_FLOWN = "2024-05-02";
export const DECK_SURVEY = { id: "SYNTHETIC_SURVEY_D", flown: DECK_FLOWN, vertical_datum: "NAVD88", credit: "Made-up survey for the tests." };
// w71's deck over the plane: 0 at its ends (x 30 and 130), 6 m over w72 (x 80).
export const DECK_TOP = (east) => plane(east, 120) + 6 * Math.max(0, 1 - Math.abs(east - 80) / 50);
export const BLIND = [74, 115.5, 86, 124.5];
export const END_OVER_M = 2;
export const END_RUN_M = 16;
// w71's deck with its east end standing END_OVER_M over its road.
export const DECK_TOP_HIGH = (east) => plane(east, 120) + Math.max(6 * Math.max(0, 1 - Math.abs(east - 80) / 50), east > 80 ? END_OVER_M : 0);
// The survey's deck running on along w73 beyond x 130 ({ ends: "continued" }).
// The deck along y 180 over the plane ({ between: true }): 0 at x 30 and
// 120, 2.5 m from x 50 to 100 (over w92, x 60 to 90, all along it).
export const BETWEEN_TOP = (east) => 2.5 * Math.max(0, Math.min(1, (east - 30) / 20, (120 - east) / 20));
export const STACKED_TOP = 10;
export const STACKED_UNDER = 6;
export const STACKED_LOW = STACKED_TOP - STACKED_UNDER;
export const DECK_BEYOND = (east) => plane(east, 120) + END_OVER_M * (1 - (east - 130) / END_RUN_M);

/**
 * Writes the place (dir/place.json, its tree dir/world), the point cloud
 * (dir/points, unless { cloud: false }) and the survey (dir/survey.json).
 * Returns { place, root, points, survey }.
 */
export function writeDeckPlace(dir, { cloud = true, ends = null, between = false, stacked = false, hill = 0.8 } = {}) {
  const { place, root } = writeWorldPlace(dir, { hill, decks: between === "raised" ? "between-raised" : between ? "between" : typeof stacked === "string" ? `stacked-${stacked}` : stacked ? "stacked" : true });
  const projection = createProjection(ORIGIN);
  const gps = gpsTimeOf(DECK_FLOWN);
  const points = [];
  for (let e = 15.2; e < 160; e += 0.4) for (let n = 100.2; n < 160; n += 0.4) {
    if (e > BLIND[0] && e < BLIND[2] && n > BLIND[1] && n < BLIND[3]) continue;
    points.push({ east: e, north: n, z: plane(e, n), cls: 2, gps });
  }
  const top = ends ? DECK_TOP_HIGH : DECK_TOP;
  for (let e = 30.125; e < 130; e += 0.25) for (let n = 117.125; n < 123; n += 0.25) {
    if (Math.abs(e - 60) < 1) {
      if (n < 118.6) points.push({ east: e, north: n, z: top(e), cls: 17, gps });
      continue;
    }
    points.push({ east: e, north: n, z: top(e), cls: 17, gps });
    if (e > 100 && e < 104) points.push({ east: e + 0.1, north: n, z: top(e) + 5, cls: 17, gps });
  }
  if (ends === "continued") for (let e = 130.125; e < 130 + END_RUN_M; e += 0.25) for (let n = 117.125; n < 123; n += 0.25) points.push({ east: e, north: n, z: DECK_BEYOND(e), cls: 17, gps });
  for (let e = 195.125; e < 215; e += 0.25) for (let n = 232.125; n < 238; n += 0.25) points.push({ east: e, north: n, z: plane(e, n) + 3, cls: 17, gps });
  if (between) {
    for (let e = 15.2; e < 145; e += 0.4) for (let n = 170.2; n < 190; n += 0.4) {
      if (e > 30 && e < 120 && n > 177 && n < 183) continue;
      points.push({ east: e, north: n, z: plane(e, n), cls: 2, gps });
    }
    for (let e = 30.125; e < 120; e += 0.25) for (let n = 177.125; n < 183; n += 0.25) points.push({ east: e, north: n, z: plane(e, n) + BETWEEN_TOP(e), cls: 17, gps });
    const onBridge = (e) => (e > 30 && e < 60) || (e > 90 && e < 120);
    for (let e = 15.2; e < 145; e += 0.4) for (let n = 190.2; n < 210; n += 0.4) {
      if (onBridge(e) && n > 197 && n < 203) continue;
      points.push({ east: e, north: n, z: plane(e, n), cls: 2, gps });
    }
    // "raised": w96 a footway on layer 1, its level left unclassified.
    if (between === "raised") for (let e = 60.125; e < 90; e += 0.25) for (let n = 197.125; n < 203; n += 0.25) points.push({ east: e, north: n, z: plane(e, n) + BETWEEN_TOP(e), cls: 1, gps });
    for (let e = 30.125; e < 120; e += 0.25) for (let n = 197.125; n < 203; n += 0.25) if (onBridge(e)) points.push({ east: e, north: n, z: plane(e, n) + BETWEEN_TOP(e), cls: 17, gps });
  }
  if (stacked) {
    for (let e = 30.125; e < 130; e += 0.25) for (let n = 218.125; n < 236; n += 0.25) points.push({ east: e, north: n, z: plane(e, n) + STACKED_TOP, cls: 17, gps });
    for (let e = 130.125; e < 150; e += 0.25) for (let n = 223.125; n < 235; n += 0.25) points.push({ east: e, north: n, z: plane(e, n) + STACKED_LOW, cls: 17, gps });
  }
  const folder = join(dir, "points");
  if (cloud) {
    mkdirSync(folder, { recursive: true });
    writeLas(join(folder, "tile-d.las"), toSource(points, projection, SYNTHETIC_COMPOUND), { wkt: SYNTHETIC_COMPOUND });
  }
  writeFileSync(join(dir, "survey.json"), `${JSON.stringify(DECK_SURVEY, null, 1)}\n`);
  // The fetch's record beside the place file: the terrain's vertical datum.
  writeFileSync(join(dir, "sources.json"), `${JSON.stringify({ terrain: { vertical_datum: "NAVD88" } }, null, 1)}\n`);
  return { place, root, points: folder, survey: join(dir, "survey.json") };
}
