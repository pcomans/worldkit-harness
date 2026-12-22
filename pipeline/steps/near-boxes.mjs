import { bandedNearBoxes } from "../lib/building-parts.mjs";
import { slabsUnder } from "../lib/passages.mjs";
import { round3 } from "../lib/util.mjs";

// A building's boxes at levels 0 and 1: each polygon of its footprint
// (one, unless a rule changed it), its walls a tolerance below its ground
// so they reach the mesh and its roof stays; a raised one (rule c) at its
// own base and top, its underside closed.
// With openings (rule d): the building less its openings, each polygon a
// box as above, and over each opening a raised box from its ceiling to the
// building's top (its underside the opening's ceiling), the ceiling moved
// up to a whole number of the tiles' decimetres under the stored top, so
// both tops are one (at most 0.1 m higher than planned). The far levels
// (2 to 4) draw the building closed (record.polys).
export function unpaintedNearBoxes(record, tolerance) {
  // A building in parts (rule e): its bands (building-parts.mjs bandedNearBoxes).
  if (record.bands) return bandedNearBoxes(record, tolerance);
  // A sloped roof (docs/HEIGHTS.md, Roof shapes) goes with its box: its planes hang from the box's top.
  const roof = record.roof ? { roof: record.roof } : {};
  const box = (footprint) => (record.raised
    ? { footprint, base_elevation_m: round3(record.base_elevation_m), height_m: round3(record.height_m), ...roof }
    : { footprint, base_elevation_m: round3(record.base_elevation_m - tolerance), height_m: round3(record.height_m + tolerance), ...roof });
  if (!record.near) return record.polys.map(box);
  const lowered = record.raised ? 0 : tolerance;
  const top = Math.round(round3(record.base_elevation_m - lowered) * 1000) + Math.round(round3(record.height_m + lowered) * 10) * 100;
  return [...record.near.rest.map(box), ...slabsUnder(record.near.slabs, top)];
}
