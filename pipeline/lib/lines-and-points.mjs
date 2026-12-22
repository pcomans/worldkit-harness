// Barrier lines: where a barrier opens, at its gates and where a road, path
// or steps cross it (barrierOpenings), and the crossings themselves
// (barrierCrossings, for the suspect finder).

import { circle, distanceToLine, lineCrossings } from "./geometry.mjs";

// A gate node lies on a barrier line when it is within 1 mm of it.
const ON_LINE_M = 0.001;

// Gaps in a barrier line: a disc of the gate's width centred on every
// opening node on the line, and where a road, path or steps centreline
// crosses it, a gap as long as that way is wide, measured along the barrier.
// A gate where OSM splits the barrier into two ways is the end of both: each
// loses half the gate's width, so together they open the full width.
export function barrierOpenings(line, openings, crossers) {
  const gaps = [];
  for (const opening of openings) {
    if (distanceToLine(opening.point, line) <= ON_LINE_M) gaps.push(...circle(opening.point, opening.width_m / 2));
  }
  for (const { point, radius_m } of barrierCrossings(line, crossers)) gaps.push(...circle(point, radius_m));
  return gaps;
}

// The least sine of a crossing's angle a gap is sized by: a way meeting a
// barrier more glancingly (under about 14.5°) opens it as if it met it at
// that angle.
export const LEAST_CROSSING_SINE = 0.25;

// Where roads, paths or steps cross a barrier line, each with the radius of
// the gap barrierOpenings cuts there: [{ point, sine, radius_m, crosser }].
export function barrierCrossings(line, crossers) {
  const out = [];
  for (const crosser of crossers) {
    for (const { point, sine } of lineCrossings(line, crosser.line)) out.push({ point, sine, radius_m: crosser.width_m / 2 / Math.max(sine, LEAST_CROSSING_SINE), crosser });
  }
  return out;
}
