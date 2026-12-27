// A mapped pier is a deck, never a height field. The same plan feeds
// building placement, terrain cutouts and the existing deck tile cutter.
import earcut from "earcut";
import { area, bounds, boundsOverlap, canonicalMultiPolygon } from "./geometry.mjs";
import { buildingOnLand } from "./building-rules.mjs";
import { intersect } from "./booleans.mjs";
import { closedSolidFaults } from "./solid-checks.mjs";
import { round3 } from "./util.mjs";

// A float's assumed height over the water.
export const FREEBOARD_M = 0.6;

export function pierDeck(key, shape, heights, water, band, tags, threshold = water) {
  const floating = tags.floating === "yes";
  const samples = heights.filter((h) => h != null && h > threshold + band).sort((a,b) => a-b);
  if (!floating && (!samples.length || samples.length * 2 < heights.length)) return null;
  const mid = Math.floor(samples.length / 2);
  const top = round3(floating ? water + FREEBOARD_M : (samples[mid] + samples[(samples.length - 1) >> 1]) / 2);
  return { key, area: shape, box: bounds(shape), top, floating, thickness: floating ? 0.85 : 0.45,
    evidence: floating ? "inferred: floating=yes, assumed 0.6 m freeboard" : "median of elevated survey pixels",
    surface: tags.surface ?? null };
}

// Use the same centroid as map selection. Require actual overlap too,
// since a courtyard can contain the centroid without touching the slab.
export function pierUnder(footprint, decks) {
  if (!decks?.length) return null;
  const box = bounds(footprint);
  const on = decks.filter((d) => boundsOverlap(d.box, box) && buildingOnLand(footprint, d.area) && pierContact(footprint, d));
  if (on.length > 1) throw Error("Ambiguous pier support: " + on.map((d) => d.key).join(", "));
  return on[0] ?? null;
}

export function pierContact(footprint, deck) {
  return area(intersect(footprint, deck.area)) > 0;
}

export function pierSolids(deck) {
  return canonicalMultiPolygon(deck.area, {label: deck.key, round: true, validate: true}).map((rings) => {
    const points = rings.flat();
    const n = points.length;
    const positions = [deck.top, round3(deck.top - deck.thickness)].flatMap((h) => points.map(([x,y]) => [x,h,-y]));
    const top = { colour: deck.surface === "wood" ? [151,126,94] : [183,179,168], triangles: [] };
    const sides = { colour: [102,102,98], triangles: [] };
    const holes = [];
    let start = 0;
    for (const ring of rings) {
      if (start) holes.push(start);
      for (let i = 0; i < ring.length; i++) {
        const a = start + i, b = start + (i + 1) % ring.length;
        sides.triangles.push([a,a+n,b], [b,a+n,b+n]);
      }
      start += ring.length;
    }
    const cap = earcut(points.flat(), holes);
    for (let i = 0; i < cap.length; i += 3) {
      const [a,b,c] = cap.slice(i,i+3);
      top.triangles.push([a,b,c]);
      sides.triangles.push([a+n,c+n,b+n]);
    }
    const faults = closedSolidFaults({positions, triangles: [...top.triangles,...sides.triangles]});
    if (faults.length) throw Error("Pier " + deck.key + ": " + faults.join(", "));
    return { key: deck.key, positions, groups: [top, sides] };
  });
}

export function deckSurface({top}) {
  return { profileAlong: (a,b) => [a,b].map(([x,y]) => [x,top,-y]) };
}
