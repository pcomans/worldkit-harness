// Made-up outlines, neighbours, streets and looks for the look generator
// (docs/LOOKS.md). Every id, coordinate and number here is made up; the
// shapes differ in kind so that nothing is tuned to one: a rectangle, an L,
// a 32-facet round tower and a row of three party-walled blocks.

// A ring in its own frame placed in plan: turned by `degrees`
// counter-clockwise, then moved by [x, y].
export function placed(ring, degrees, [x, y]) {
  const [c, s] = [Math.cos((degrees * Math.PI) / 180), Math.sin((degrees * Math.PI) / 180)];
  return ring.map(([u, v]) => [x + c * u - s * v, y + s * u + c * v]);
}

// A 30 x 18 m block, turned 20°, counter-clockwise.
export const RECT = placed([[0, 0], [30, 0], [30, 18], [0, 18]], 20, [1200, -400]);
// An L: a 40 x 12 m wing and a 12 x 28 m wing, counter-clockwise.
export const L_SHAPE = placed([[0, 0], [40, 0], [40, 12], [12, 12], [12, 28], [0, 28]], -35, [-700, 900]);
// A round tower: 32 facets on a circle of about 16 m (each facet about
// 3.1 m). Not regular: a regular 32-gon is symmetric under a turn of
// 11.25 deg, so the fit check cannot tell its e0 (docs/BUILDINGS.md, the fit
// check: symmetric under a turn under 40 deg is stale); its corners waver
// round the 16 m circle by up to 0.03 rad, as a mapped one's do, so its
// facets differ by up to about a metre and every turn stays under 20 deg.
export const ROUND = Array.from({ length: 32 }, (_, k) => {
  const a = (2 * Math.PI * k) / 32 + 0.03 * Math.sin(5 * k);
  return [300 + 16 * Math.cos(a), 250 + 16 * Math.sin(a)];
});
// A row of three blocks sharing walls, along +x; the middle one is the
// building, its neighbours lower (west) and higher (east).
export const ROW_WEST = [[0, 0], [10, 0], [10, 15], [0, 15]].map(([x, y]) => [x + 50, y + 50]);
export const ROW_MIDDLE = [[10, 0], [22, 0], [22, 15], [10, 15]].map(([x, y]) => [x + 50, y + 50]);
export const ROW_EAST = [[22, 0], [31, 0], [31, 15], [22, 15]].map(([x, y]) => [x + 50, y + 50]);
// A street along the row's south side, 8 m off.
export const ROW_STREET = [[30, 42], [100, 42]];

// A zoned answer (a parameter whose catalogue zones are base, body, top):
// the body's pick, the base and top the same as the body unless given.
export const zoned = (body, { base = "same_as_body", top = "same_as_body" } = {}) => ({ base: { pick: [base] }, body: { pick: [body] }, top: { pick: [top] } });

// Every parameter of catalogue 1.6 answered, a made-up masonry block (its
// roof not seen: cannot_tell, drawn in the palette's roof_default);
// `overrides` replaces whole answers by parameter id.
export function answers(overrides = {}) {
  const one = (id) => ({ pick: [id] });
  return {
    family: one("masonry_block"),
    base_height: { pick: ["one_storey"], tall_ground_storey: false },
    wall_material: { base: one("stone_terracotta"), body: one("brick"), top: one("same_as_body") },
    wall_colour: { base: one("beige"), body: one("red_brick"), top: one("same_as_body") },
    window_arrangement: zoned("punched"),
    window_shape: one("upright"),
    window_panes: one("sash"),
    frame_colour: one("light"),
    glass_look: one("ordinary"),
    relief: one("flat"),
    ornament: one("modest"),
    ground_frontage: { pick: ["large_glazing", "blank_wall"] },
    main_entrance: one("recessed"),
    roofline: one("projecting_cornice"),
    rooftop_features: one("equipment"),
    roof_material: one("cannot_tell"),
    roof_colour: one("cannot_tell"),
    roof_shape: one("cannot_tell"),
    ridge_axis: one("cannot_tell"),
    projections: one("none"),
    side_walls: one("not_exposed"),
    second_part: one("none"),
    ...overrides,
  };
}

// A look for a made-up building whose fit record is `fit` (fitRecord's).
export function look({ mapId = "w900300", fit, seen = ["e0"], overrides = {}, extra = {} }) {
  return {
    format: "worldkit/look",
    version: 2,
    key: { map_id: mapId, snapshot: "2026-01-15" },
    written: { model: "made-up-model", date: "2026-01-20", catalogue: "1.6", run_record: "sha256:3b1c4a09f6e2d8b7c5a4f3e2d1c0b9a8f7e6d5c4b3a29180f7e6d5c4b3a29180" },
    fit: { outline: fit.outline, stands_on: "ground" },
    seen_faces: seen,
    parts: [{ id: "whole", covers: "outline", answers: answers(overrides), ...extra }],
  };
}

// The measured box the build would draw, made up.
export function massing({ mapId = "w900300", outline, height = 30, levels = null, neighbours = [], streets = [], heightEv = "measured: survey roof (made up)" }) {
  return {
    map_id: mapId,
    snapshot: "unknown",
    outline,
    base: { elevation_m: 10, ev: "measured: lowest outline ground (made up)" },
    height: { m: height, ev: heightEv },
    levels,
    members: [],
    stands_on: "ground",
    neighbours,
    streets,
  };
}

// Round 2: the reviewer's hard outline classes (made up; review of
// a9884fd, scripts/hard.mjs), each a 40 m block in its own frame placed in
// plan, the first face (e0) the street face.
const R = (pts, degrees = 17) => placed(pts, degrees, [100, 200]);
export const HARD = {
  // A 0.3 m Z jog halfway along the street face.
  "z-jog-0.3": R([[0, 0], [20, 0], [20, 0.3], [40, 0.3], [40, 20], [0, 20]]),
  // The jog slanting back under the street face (a cornice cannot turn it).
  "z-jog-slant-in": R([[0, 0], [20, 0], [19.8, 0.3], [40, 0.3], [40, 20], [0, 20]]),
  // The same jog stepping out first (a reflex corner first).
  "z-jog-down-0.3": R([[0, 0], [20, 0], [20, -0.3], [40, -0.3], [40, 20], [0, 20]]),
  // A bump 0.6 m wide standing 0.2 m out of the street face.
  "bump-0.6x0.2": R([[0, 0], [19.7, 0], [19.7, -0.2], [20.3, -0.2], [20.3, 0], [40, 0], [40, 20], [0, 20]]),
  // A 60 deg V-notch into the street face (reflex corners of 120 deg turn).
  "v-notch-60": R([[0, 0], [17, 0], [20, 5.196], [23, 0], [40, 0], [40, 20], [0, 20]]),
  // A street face ending at a reflex corner turning a hair past -90 deg.
  "jog-reflex-90.05": R([[0, 0], [30, 0], [30, 10], [30 + 20 * Math.cos((0.05 * Math.PI) / 180), 10 + 20 * Math.sin((0.05 * Math.PI) / 180)], [50, 30], [0, 30]], 0),
  // Acute convex plot corners of 30 and 45 deg (a trapezoid).
  "acute-30": R([[0, 0], [40, 0], [40, 12], [12 / Math.tan(Math.PI / 6), 12]], 13),
  "acute-45": R([[0, 0], [40, 0], [40, 12], [12, 12]], 13),
  // A triangle with a 20 deg corner (a spike).
  "triangle-sharp-20": R([[0, 0], [40, 0], [40, 14.56]], 11),
  // An L whose inner corner is 104 deg (reflex) and one of 76 deg.
  "l-inner-104": R([[0, 0], [40, 0], [40, 12], [10, 12], [14, 28], [0, 28]], -8),
  "l-inner-76": R([[0, 0], [40, 0], [40, 12], [14, 12], [10, 28], [0, 28]], -8),
};
// A 40 m facade (e0) carrying two exactly collinear vertices, at 10 and 20 m,
// and one near-collinear vertex variant.
export const COLLINEAR = R([[0, 0], [10, 0], [20, 0], [40, 0], [40, 20], [0, 20]], 23);
export const NEAR_COLLINEAR = R([[0, 0], [10, 0], [20, 0.05], [30, 0.0517], [40, 0], [40, 20], [0, 20]], 23);
// A round tower of 64 facets of about 1 m (corners wavering, as mapped).
export const ROUND_64 = Array.from({ length: 64 }, (_, k) => {
  const a = (2 * Math.PI * k) / 64 + 0.02 * Math.sin(5 * k);
  return [600 + 10 * Math.cos(a), 600 + 10 * Math.sin(a)];
});
// A 12 x 15 m block and boxes round it, for overlapping neighbours.
export const BLOCK = [[0, 0], [12, 0], [12, 15], [0, 15]].map(([x, y]) => [x + 50, y + 50]);
export const box = (x0, y0, x1, y1) => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]].map(([x, y]) => [x + 50, y + 50]);

// Round 3 (the review's second pass, made up): a rectilinear front with a
// 1.2 m by 4 m bay, every corner off square by up to 1 cm, as mapped; and
// a fin 0.6 m (or 0.8 m) wide standing 2.2 m out of a 30 x 20 m block.
export const NOISY_BAY = [[0, 0], [12, 0.008], [12.006, -1.2], [16, -1.193], [16.004, 0.01], [30, -0.004], [30.01, 22], [-0.004, 22.006]].map(([x, y]) => [x + 400, y + 400]);
export const fin = (w) => [[0, 0], [30, 0], [30, 20], [15 + w / 2, 20], [15 + w / 2, 22.2], [15 - w / 2, 22.2], [15 - w / 2, 20], [0, 20]].map(([x, y]) => [x + 900, y + 900]);

// Round 3: buildings the map holds as several members (made up). A podium
// of 3 storeys under the whole 40 x 24 m outline and a 16 x 16 m tower on
// it, flush with the street face e0, from 12 to 60 m; and two blocks side
// by side under one 30 x 15 m outline, one height, two looks.
const T3 = (pts) => placed(pts, 12, [2000, 2000]);
export const PODIUM_OUTLINE = T3([[0, 0], [40, 0], [40, 24], [0, 24]]);
export const TOWER_RING = T3([[12, 0], [28, 0], [28, 16], [12, 16]]);
export const PODIUM_STREET = { id: "s9", line: T3([[-20, -8], [60, -8]]) };
const T4 = (pts) => placed(pts, -7, [3000, 1000]);
export const PAIR_OUTLINE = T4([[0, 0], [30, 0], [30, 15], [0, 15]]);
export const PAIR_WEST = T4([[0, 0], [15, 0], [15, 15], [0, 15]]);
export const PAIR_EAST = T4([[15, 0], [30, 0], [30, 15], [15, 15]]);
export const PAIR_STREET = { id: "s8", line: T4([[-20, -8], [50, -8]]) };

// Round 4: multi-member buildings turned 23 deg (as real ones come; the
// review's third pass, scripts/r3/parts.mjs, made up).
export const turn23 = (pts) => placed(pts, 23, [5000, 5000]);
export const rect = (x0, y0, x1, y1) => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
export const round32 = (cx, cy, r) => Array.from({ length: 32 }, (_, k) => {
  const a = (2 * Math.PI * k) / 32 + 0.03 * Math.sin(5 * k);
  return [cx + r * Math.cos(a), cy + r * Math.sin(a)];
});

// Round 6: a curved tower of 150 short facets (about 1 m each, corners
// wavering as mapped), made up.
export const curved150 = (cx, cy, r) => Array.from({ length: 150 }, (_, k) => {
  const a = (2 * Math.PI * k) / 150 + 0.004 * Math.sin(7 * k);
  return [cx + r * Math.cos(a), cy + r * Math.sin(a)];
});

// A low building (9 m) with a taller member standing in it beside the low
// rest, the member with no look of its own (made up). The tower's faces
// differ in length so a test can name them. TALL: its street face (south)
// is the 26 m one, 6 m behind the outline's street face, the low rest round
// it on every side. WING: the tower's 24 m face stands on the street at the
// south, a low wing beside its 20 m east face, a second street past the
// wing. TALL is turned 31 deg; TALL_FLAT and WING are shifted, not turned
// (chosen while turned ones were refused, PHP-222: their far form's
// slivers; tests/look-facade.test.mjs dresses them turned too).
const T5 = (pts) => placed(pts, 31, [7000, 3000]);
export const TALL_OUTLINE = T5([[0, 0], [44, 0], [44, 32], [0, 32]]);
export const TALL_SET_BACK = T5([[8, 6], [34, 6], [30, 24], [8, 24]]);
export const TALL_STREET = { id: "s5", line: T5([[-20, -10], [64, -10]]) };
const T6 = (pts) => pts.map(([x, y]) => [x + 9000, y + 4000]);
export const TALL_FLAT = { outline: T6([[0, 0], [44, 0], [44, 32], [0, 32]]), setBack: T6([[8, 6], [34, 6], [30, 24], [8, 24]]), street: { id: "s5", line: T6([[-20, -10], [64, -10]]) } };
export const WING = { outline: T6([[0, 0], [40, 0], [40, 20], [24, 20], [0, 26]]), tower: T6([[0, 0], [24, 0], [24, 20], [0, 26]]), streets: [{ id: "s6", line: T6([[-20, -10], [60, -10]]) }, { id: "s7", line: T6([[50, -20], [50, 40]]) }] };
// A low building (3 m) with two taller members and no look of their own:
// a tower at the back and a 15 m block in front of it, 10 m apart, the low
// rest between them; the street past the block (made up, shifted). The
// tower's street face (south) is its 20 m one.
export const FRONT = { outline: T6([[0, 50], [40, 50], [40, 90], [0, 90]]), tower: T6([[10, 70], [30, 70], [28, 86], [10, 86]]), block: T6([[10, 54], [30, 54], [30, 60], [10, 60]]), street: { id: "s8", line: T6([[-20, 42], [60, 42]]) } };
// The same tower and block joined only by a 3 m wing along the west, an
// open court between them (made up, shifted): the tower's south face stands
// against no piece (not party), the block 10 m in front of it; a second
// street 10 m past the tower's east face, which nothing hides.
export const COURT = { outline: T6([[0, 54], [30, 54], [30, 60], [10, 60], [10, 70], [30, 70], [30, 86], [0, 86]]), tower: T6([[10, 70], [30, 70], [30, 86], [10, 86]]), block: T6([[10, 54], [30, 54], [30, 60], [10, 60]]), street: { id: "s8", line: T6([[-20, 42], [60, 42]]) }, east: { id: "s9", line: T6([[40, 40], [40, 100]]) } };
