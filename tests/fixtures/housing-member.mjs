// A made-up housing member's config (pipeline/families/housing.mjs): a
// two-storey row whose blocks the caller names by its outline's edges.
// Made-up numbers and notes only.

/** The config for a row: rear (each block's rear edge), front (each block's
 * [first, last] front edge), ends (the two end walls, the first given its
 * windows and a lamp, the second a lamp). */
export function housingConfig({ rear, front, ends }) {
  return {
    row: { rear, front, ends },
    storeys: { wall_top_m: 5.5, overhang: { setback_m: 0.45, underside_m: 2.4 }, ev: "seen: p1 (made up)" },
    roof: { slope: 0.09, overhang_m: 0.35, rake_m: 0.3, thickness_m: 0.15, gutter_m: 0.1, ev: "measured: the survey's roof (made up)" },
    front: {
      upper: [{ at: 1.7, w: 1.7, sill: 4, head: 5.2 }, { at: 5.8, w: 1.7, sill: 4, head: 5.2 }],
      lower: [
        { kind: "window", at: 1, w: 0.9, sill: 1.2, head: 2.1 },
        { kind: "entry", at: 3, w: 0.9, side: 0.4, sill: 0.13, head: 2.1 },
        { kind: "window", at: 5.7, w: 1.7, sill: 0.9, head: 2.1 },
      ],
      screen: { at: 0, w: 1.1, h: 1.9, out: 0.7 },
      bins: [{ at: 1.8, w: 1.3, h: 1.1, d: 0.7, out: 0.15 }],
      ev: "seen: p1 (made up)",
    },
    rear: {
      upper: [{ at: 1.7, w: 1.5, sill: 4, head: 5.1 }],
      lower: [{ kind: "slider", at: 4.5, w: 1.8, sill: 0.13, head: 2.1 }],
      ev: "guess: the rear in no photo (made up)",
    },
    ends: {
      walls: [
        { edge: ends[1], windows: [{ from_front: 2.2, w: 1, sill: 4, head: 5.2 }], lamps: [{ from_front: 4.4 }] },
        { edge: ends[0], lamps: [{ from_front: 3 }] },
      ],
      ev: "seen: p2 (made up)",
    },
    details: { ev: "seen: p1, p2: corner boards, downspouts, vent stacks (made up)" },
    swatches: { siding: "painted_smooth.13", door: "painted_smooth.8" },
    blinds: { drops: [0, 0.5, 1], ev: "seen: p1 (made up)" },
  };
}
