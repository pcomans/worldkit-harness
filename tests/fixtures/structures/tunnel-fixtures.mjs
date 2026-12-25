// The made-up places of the tunnel cases, step S5 part 1, the closed bore
// (the case writer's tunnel cases, version 2: world-harness-data
// world-test-plan/tunnel-cases/CASES.md and fixtures.json), as data for
// structure-place.mjs. Every way, key, height and coordinate is made up:
// TF1, one bore through a ridge between two ground roads; TF2, a two-level
// box under a plateau and its street, the upper level by the guess rule,
// the lower by a hand profile on its own line.

import { START_ROAD } from "./fixtures.mjs";

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

// TF1: the bore w910002 (60,0)-(140,0) between the ground roads w910001
// (west, at 10.0) and w910003 (east, at 12.0); the ridge 14 m over the
// roads' line, its west flank rising 1 in 1 from the west face (the west
// portal's ground inside the shell, about 6 m), 0.5 m of cover over the
// shell's top at the east end and a cutting at 12.0 in front of the east
// face. `gully`: the edit of TF1-10, the gully's floor inside the shell
// between x0 + 2 and x1 - 2.
export const TF1_BASE = (x) => 10 + 2 * clamp((x - 60) / 80, 0, 1);
export function tf1Ground({ gully = null } = {}) {
  return (x, y) => {
    const base = TF1_BASE(x);
    let z;
    if (x <= 60) z = base;
    else if (x <= 74) z = base + (x - 60);
    else if (x <= 124) z = base + 14;
    else if (x <= 128) z = base + 14 - 1.875 * (x - 124);
    else if (x < 140) z = base + 6.5;
    else z = Math.abs(y) <= 12 ? 12 : Math.max(12, 18.5 - (x - 140));
    if (gully) {
      const [x0, x1] = gully;
      // The gully's sides 2 m wide, 6 m a metre, down to its floor at base + 2.0.
      if (x >= x0 && x <= x1) z = Math.min(z, base + 2 + 6 * Math.max(0, x0 + 2 - x, x - (x1 - 2)));
    }
    return z;
  };
}
const PORTAL_TF1 = () => ({ outline: [[-7, -1.5], [7, -1.5], [7, 7.5], [-7, 7.5]], depth: 1.0, ev: "guess: made-up face, wider than the bore" });
export const TF1_STRUCTURE = () => ({
  format: "world-harness/structure", version: 1, id: "ridge-bore",
  written: { model: "test-model", date: "2026-12-09", description: "made-up single bore, tunnel cases TF1" },
  roadways: [{ id: "bore", ways: [{ key: "w910002", line_digest: "<digest>" }], width_m: 9.0, u_m: 0.0, thickness_m: 0.4, clearance_m: 5.0, colour: "#55565a", ev: "guess: made-up" }],
  frame: { roadway: "bore", offset_m: 0.0, ev: "guess: made-up" },
  crosses: [], panels: {},
  parts: [{
    id: "tube", kind: "tube", s: [0, 80], along: "bore",
    section: { kind: "box", inner_width_m: 10.0, wall_m: 0.8, invert_m: 0.8 },
    levels: [{ roadway: "bore", clear_m: 5.0, top: { roof_m: 1.0 } }],
    sides: { left: [{ s: [0, 80], is: "wall" }], right: [{ s: [0, 80], is: "wall" }] },
    ends: { start: { portal: PORTAL_TF1() }, end: { portal: PORTAL_TF1() } },
    colour: "#8f8b84", inner_colour: "#6e6a64", ev: "guess: made-up",
  }],
});
export const TF1 = ({ gully = null } = {}) => ({
  ways: {
    w910001: { tags: { highway: "primary" }, nodes: [[0, 0], [60, 0]] },
    w910002: { tags: { highway: "primary", tunnel: "yes", layer: "-1" }, nodes: [[60, 0], [90, 0], [140, 0]] },
    w910003: { tags: { highway: "primary" }, nodes: [[140, 0], [200, 0], [300, 0]] },
    // The start road, on to x 295: lattice C's start cell (the middle of its two built) is its east one, from x 223.8 (a stretch whole inside it).
    w900094: { ...START_ROAD, nodes: [...START_ROAD.nodes, [235, 70], [295, 70]] },
  },
  ground: tf1Ground({ gully }),
  structures: [TF1_STRUCTURE()],
  clip: [-15, -45, 305, 85],
});

// TF2: the upper chain w930000 (bench road) - w930001 (viaduct) - w930002
// (in the box, 100 m) - w930003 (viaduct) - w930004 (bench road), all at
// 10.0 by the guess rule; the lower w930011 (trench road) - w930012 (in the
// box, 1.0 m south of the upper's line, at 3.0 by its profile) - w930013
// (trench road); the street w930010 over the box on the plateau at 22.0.
const dist = (p, a, b) => {
  const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
  const t = clamp(((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (dx * dx + dy * dy), 0, 1);
  return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy);
};
const lineDist = (p, line) => Math.min(...line.slice(1).map((b, k) => dist(p, line[k], b)));
const TF2_TRENCH = [[[-30, -100], [-30, -30], [-15, -1], [0, -1]], [[100, -1], [115, -1], [130, -30], [130, -100]]];
const boxDist = (x, y, [x0, y0, x1, y1]) => Math.hypot(Math.max(x0 - x, 0, x - x1), Math.max(y0 - y, 0, y - y1));
export function tf2Ground() {
  return (x, y) => {
    // The plateau over the box: x 2 to 98 (the step down to the trench at each face lies behind it, in the shell's first and last grid step).
    if (x >= 2 && x <= 98) return 22;
    const trench = Math.min(...TF2_TRENCH.map((l) => Math.max(0, lineDist([x, y], l) - 7)), boxDist(x, y, [-33, -8, 0, 8]), boxDist(x, y, [100, -8, 133, 8]));
    const bench = Math.min(boxDist(x, y, [-1000, -8, -40, 8]), boxDist(x, y, [140, -8, 1000, 8]));
    // Elsewhere the high ground at 22.0, falling 1 in 1 to the trench and the benches.
    return Math.min(22, 3 + trench, 10 + bench);
  };
}
export const TF2_PROFILE_Z = 3.0;
const PORTAL_TF2 = () => ({ outline: [[-8, -9], [8, -9], [8, 7], [-8, 7]], depth: 1.0 });
export const TF2_STRUCTURE = () => ({
  format: "world-harness/structure", version: 1, id: "stacked-box",
  written: { model: "test-model", date: "2026-12-09", description: "made-up two-level box, tunnel cases TF2" },
  roadways: [
    { id: "upper", ways: [{ key: "w930002", line_digest: "<digest>" }], width_m: 9.0, u_m: 0.0, thickness_m: 0.4, clearance_m: 5.0, colour: "#55565a", ev: "guess: made-up" },
    { id: "lower", ways: [{ key: "w930012", line_digest: "<digest>" }], width_m: 9.0, u_m: 0.0, thickness_m: 0.4, clearance_m: 5.0, colour: "#55565a", ev: "guess: made-up" },
  ],
  frame: { roadway: "upper", offset_m: 0.0, ev: "guess: made-up" },
  crosses: [], panels: {},
  parts: [{
    id: "bore", kind: "tube", s: [0, 100], along: "upper",
    section: { kind: "box", inner_width_m: 12.0, wall_m: 0.8, invert_m: 0.8 },
    levels: [{ roadway: "lower", clear_m: 5.0 }, { roadway: "upper", clear_m: 5.0, top: { roof_m: 1.0 } }],
    sides: { left: [{ s: [0, 100], is: "wall" }], right: [{ s: [0, 100], is: "wall" }] },
    ends: { start: { portal: PORTAL_TF2() }, end: { portal: PORTAL_TF2() } },
    colour: "#8f8b84", inner_colour: "#6e6a64", ev: "guess: made-up",
  }],
});
export const TF2 = ({ lower = TF2_PROFILE_Z } = {}) => ({
  ways: {
    w930000: { tags: { highway: "primary" }, nodes: [[-100, 0], [-40, 0]] },
    w930001: { tags: { highway: "primary", bridge: "yes", layer: "1" }, nodes: [[-40, 0], [0, 0]] },
    w930002: { tags: { highway: "primary", tunnel: "yes", layer: "-1" }, nodes: [[0, 0], [50, 0], [100, 0]] },
    w930003: { tags: { highway: "primary", bridge: "yes", layer: "1" }, nodes: [[100, 0], [140, 0]] },
    w930004: { tags: { highway: "primary" }, nodes: [[140, 0], [200, 0]] },
    w930011: { tags: { highway: "primary" }, nodes: TF2_TRENCH[0] },
    w930012: { tags: { highway: "primary", tunnel: "yes", layer: "-2" }, nodes: [[0, -1], [50, -1], [100, -1]] },
    w930013: { tags: { highway: "primary" }, nodes: TF2_TRENCH[1] },
    w930010: { tags: { highway: "residential" }, nodes: [[50, -60], [50, 60]] },
    w900094: START_ROAD,
  },
  ground: tf2Ground(),
  // The lower level's hand profile: every station at `lower` (a number, or a function of s).
  profiles: { w930012: typeof lower === "function" ? lower : () => lower },
  structures: [TF2_STRUCTURE()],
  clip: [-105, -105, 205, 85],
});

// TF3 (PHP-363, PHP-372: a portal's room): TF2's two-level box, its west
// approaches stacked decks entering the hill, as at a real stacked portal:
// the upper viaduct w940001 (from the bench road at x -60) at 10.0 by the guess rule, over the lower deck
// w940011 (1.0 m south of the upper's line, at 3.0 by its profile) out of
// the lower road w940010 coming from the south. In front of the west face,
// for 26 m (x -24 to 2), the hill's foot stands in their room: a table at
// 9.95 under the upper (|y| <= 4.5, 6.95 m over the lower) and flanks at
// 14.0 beside it (4 m over the upper, inside the face's 12 m hole). East as
// TF2.
// `lowerFork`: the lower deck forks at x -12 (w940014 straight on west to
// the lower road, w940015 off to the south-west in a cutting of its own
// (so no ground stands over it outside the room; the hill's foot kept across the room's width, |y| <= 6, so the
// room holds ground in every row), ending short of the lower road at x -26): the room follows the way
// straight on. `lowerTie`: the lower deck forks there into two ways turning
// alike (w940014 to x -26 at y 4, w940015 to y -6): no way straight on, the
// decks followed stop at the fork (the lower's slab ends inside the room:
// refused). `shoulder`: past the hill's foot, x -27 to -23 and y 4.5
// to 7, 0.3 m over the lower's top,
// beside the lower slab (its edge at y 3.5), over no slab. `lowerLong`: the lower deck runs on straight west to
// x -70 (no lower road from the south), under the bench road's ground (10.0
// for x under -40) past the upper deck's start at x -60, where the room's
// line ends. `wideLower`: the lower deck w940011 borne by a second roadway
// of the file 14 m wide from its start to 6 m short of the face (s 0 to 24;
// its class width 10 m: y -8 to 6, past the face's 12 m hole on its south
// side; its last 6 m at its class width, inside the hole), the upper deck
// w940001 over it in the file's crosses.
// `bent`: the upper viaduct's last node before the face 1.5 m
// south (x -30), so the deck continuing the frame level leaves the face
// 2.9 degrees off the tube's axis:
// the room's line turns there, its face no longer square across it.
const TF3_LOWER_ROAD = [[-30, -100], [-30, -1]];
export const TF3_EXIT = [[-12, -1], [-26, -20]];
export function tf3Ground({ exit = false, shoulder = false } = {}) {
  return (x, y) => {
    if (x >= 2 && x <= 98) return 22;
    // The exit's cutting (`exit`): flat 9 m either side of its line, 1 in 1 to 12 m, outside the room's width (|y| > 6); the hill's foot past it.
    const cut = exit ? lineDist([x, y], TF3_EXIT) : Infinity;
    if (shoulder && x > -27 && x < -23 && y > 4.5 && y < 7) return TF2_PROFILE_Z + 0.3;
    if (x > -24 && x < 2 && Math.abs(y) <= 12 && (cut > 12 || Math.abs(y) <= 6)) return Math.abs(y) <= 4.5 ? 9.95 : 14;
    const trench = Math.min(Math.max(0, lineDist([x, y], TF3_LOWER_ROAD) - 7), boxDist(x, y, [-33, -8, 0, 8]), Math.max(0, lineDist([x, y], TF2_TRENCH[1]) - 7), boxDist(x, y, [100, -8, 133, 8]), Math.max(0, cut - 9));
    const bench = Math.min(boxDist(x, y, [-1000, -8, -40, 8]), boxDist(x, y, [140, -8, 1000, 8]));
    return Math.min(22, 3 + trench, 10 + bench);
  };
}
export const TF3_STRUCTURE = ({ wideLower = false } = {}) => {
  const s = TF2_STRUCTURE();
  if (wideLower) s.roadways.push({ id: "lower-approach", ways: [{ key: "w940011", line_digest: "<digest>", s: [0, 24] }], width_m: 14.0, u_m: 0.0, thickness_m: 0.4, clearance_m: 5.0, colour: "#55565a", ev: "guess: made-up" });
  if (wideLower) s.crosses = ["w940001"];
  s.id = "stacked-portal";
  s.written.description = "made-up two-level box, its west approaches stacked decks entering the hill (PHP-363)";
  s.roadways[0].ways[0].key = "w940002";
  s.roadways[1].ways[0].key = "w940012";
  // The west face over the hill's foot: its outline 13 m over the upper's top (the plateau's edge 12 m over it).
  s.parts[0].ends.start.portal.outline = [[-9, -9], [9, -9], [9, 13], [-9, 13]];
  return s;
};
export const TF3 = ({ lowerFork = false, lowerTie = false, lowerLong = false, shoulder = false, wideLower = false, bent = false } = {}) => ({
  ways: {
    w940000: { tags: { highway: "primary" }, nodes: [[-100, 0], [-60, 0]] },
    w940001: { tags: { highway: "primary", bridge: "yes", layer: "1" }, nodes: [[-60, 0], [-30, bent ? -1.5 : 0], [0, 0]] },
    w940002: { tags: { highway: "primary", tunnel: "yes", layer: "-1" }, nodes: [[0, 0], [50, 0], [100, 0]] },
    w940003: { tags: { highway: "primary", bridge: "yes", layer: "1" }, nodes: [[100, 0], [140, 0]] },
    w940004: { tags: { highway: "primary" }, nodes: [[140, 0], [200, 0]] },
    ...(lowerLong ? {} : { w940010: { tags: { highway: "primary" }, nodes: TF3_LOWER_ROAD } }),
    w940011: { tags: { highway: "primary", bridge: "yes", layer: "-1" }, nodes: lowerFork || lowerTie ? [[-12, -1], [0, -1]] : lowerLong ? [[-70, -1], [-30, -1], [-15, -1], [0, -1]] : [[-30, -1], [-15, -1], [0, -1]] },
    ...(lowerFork ? {
      w940014: { tags: { highway: "primary", bridge: "yes", layer: "-1" }, nodes: [[-30, -1], [-12, -1]] },
      w940015: { tags: { highway: "primary", bridge: "yes", layer: "-1" }, nodes: TF3_EXIT },
    } : {}),
    ...(lowerTie ? {
      w940014: { tags: { highway: "primary", bridge: "yes", layer: "-1" }, nodes: [[-12, -1], [-26, 4]] },
      w940015: { tags: { highway: "primary", bridge: "yes", layer: "-1" }, nodes: [[-12, -1], [-26, -6]] },
    } : {}),
    w940012: { tags: { highway: "primary", tunnel: "yes", layer: "-2" }, nodes: [[0, -1], [50, -1], [100, -1]] },
    w940013: { tags: { highway: "primary" }, nodes: TF2_TRENCH[1] },
    w940020: { tags: { highway: "residential" }, nodes: [[50, -60], [50, 60]] },
    w900094: START_ROAD,
  },
  ground: tf3Ground({ exit: lowerFork, shoulder }),
  profiles: { w940012: () => TF2_PROFILE_Z, w940011: () => TF2_PROFILE_Z, ...(lowerFork || lowerTie ? { w940014: () => TF2_PROFILE_Z, w940015: () => TF2_PROFILE_Z } : {}) },
  structures: [TF3_STRUCTURE({ wideLower })],
  clip: [-105, -105, 205, 85],
});
