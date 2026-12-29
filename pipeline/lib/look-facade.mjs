// The look generator (docs/LOOKS.md; PROTOTYPE, branch proto/looks, slice 1
// of the catalogue-build design): a resolved look (look-file.mjs readLook)
// plus the building's measured box in, solids out; toBuildingFile turns
// them into a version-1 building file (docs/BUILDINGS.md) that the build
// draws at all five levels, and the generator runs the building file's own
// checks on it before returning (checkGenerated). Pure.
//
// The rules, each fixed by tests/look-facade.test.mjs:
//
//   FACES. Runs: consecutive outline edges whose turn is under RUN_TURN_DEG
//   join into one run (a round tower is one run of facets; a straight face
//   with mapped near-collinear vertices is one run). A party wall is an edge
//   stretch within PARTY_M of, and within PARTY_DEG parallel to, a
//   neighbour's edge, over at least PARTY_MIN_M: up to the neighbour's top
//   it is plain. A neighbour reaching more than PARTY_M into the outline (or
//   inside it) is a data conflict: the building is refused. A street face
//   is a run whose outward normal, sampled every STREET_STEP_M, meets a
//   street line (the caller passes vehicle roads and pedestrian streets,
//   never footways) within STREET_M before any other outline, over at least
//   half its length, asked once per storey: a sibling piece of the same
//   building hides it only beside that storey's heights (a lower one hides
//   no street above its top), another building at every height. A run is
//   a street run when any storey of it faces a street; the cornice goes
//   where the top storey does, the ground frontage where a base storey
//   does. A face's party kind is over its whole height (PHP-302): a party
//   face takes no cornice. Every other face is exposed and dressed (the owner,
//   2026-11-28: "all sides"): a face the look's seen_faces names is marked
//   seen, the rest guessed by rule, saying when no face was seen. A street
//   face takes the body's treatment and in the base the ground frontage; a
//   non-street face (and a party wall above its neighbour) the side_walls
//   pick: blank plain, some_windows every second bay, else the body's.
//   STOREYS. The storey height is the measured height over the map's levels
//   where that lies in LEVELS_STOREY_M, else the family's default (a guess,
//   listed). The base is the look's count of storeys (PHP-330, catalogue
//   1.2: one for one_storey, multi_storey's own count): a ground row 1.3
//   storeys high, 2.3 when the look answers tall_ground_storey true
//   (PHP-334) (one row, so its street glazing is one band: PHP-299),
//   which alone carries the ground frontage, then ordinary storeys of the
//   grid in the base's wall with the base's own window arrangement (an
//   unseen one by rule: the body's, marked guessed). A box too low for the
//   ground row and 0.75 of a storey is drawn whole as the base; one too low
//   for the whole base and 0.75 of a storey has every storey drawn as the
//   base (both listed). Over the ground row the grid is round(rest / storey)
//   storeys, the last taking the remainder: the measured top is never
//   raised or lowered. The last storey is the top zone when there are two or
//   more above the base.
//   BAYS. Per run, along its whole length, between margins at its ends (the
//   sharp corners): at least CORNER_M (1 m where the turn is sharper than
//   120 deg), and past where the strip's inner corner lies, D cot(a / 2) for
//   an interior angle a and a strip depth D. Bays of the family's width,
//   round(usable / bay) of them, evenly: a soft vertex inside a run neither
//   breaks the rhythm nor stops a window (the glass behind bends with it).
//   GEOMETRY. Lines, not cells: per tier (a storey range drawn alike: one
//   wall swatch, one treatment on every face) a CORE, the outline inset by the glass
//   depth on runs with windows and by CLOSED_INSET_M elsewhere (the glass,
//   and the roof on top), and a FRAME, spandrel rings round the whole
//   outline (a solid slab between two window bands, its inner part unseen
//   in the core; the tier's first and last round the core) and the solid stretches between windows (piers, corners, plain
//   faces, mullions) as strips, crossing one another as shells of one solid,
//   each kind at its own depth so no two faces share a plane. Depth goes
//   inward only: the outline is the outer face; only a projecting cornice
//   stands out, CORNICE_OUT_M, within the 1.5 m overhang: the top CORNICE_M
//   of the building is one more plain tier whose outline is the outline
//   united with a strip outside each street edge (bevelled at convex
//   corners), so it shares no edge with any other top face. A run whose
//   glass depth would close the core (a narrow fin) loses its windows in
//   that tier, listed. A window is where no ring
//   and no strip covers the core: a tower of N bays and S storeys costs
//   about N + S members, not N x S cells.
//   FAR. Nothing generated is drawn at the far levels (T1 to T4): the
//   building is its record's boxes there (the build's own bands), each band
//   in the face-area mix (linear light) of the swatches of the solids
//   standing in it (farSurfaces; each solid's far_swatch_mix).

import Constrainautor from "@kninnug/constrainautor";
import Delaunator from "delaunator";

import { checkCourts, courtOffsets, insideShell } from "./courtyards.mjs";
import { buildingFileSolids } from "./building-draw.mjs";
import { BUILDING_FORMAT, BUILDING_TRIANGLES, BUILDING_VERSION, MARKS, OVERHANG_M, SOLID_TOP_M, fitCheck, readBuildingFile } from "./building-file.mjs";
import { outlineRest, samePlan, stackBands } from "./building-parts.mjs";
import { CLEAN_M, CLIP_PIECE_MIN_M2, cleanPolygons } from "./building-rules.mjs";
import { ClipType, combine, intersect, shrunkBy } from "./booleans.mjs";
import { area as areaOf, canonicalMultiPolygon, pointInRing, segmentsIntersect, signedRingArea } from "./geometry.mjs";
import { BASE_STOREYS, CATALOGUE, PALETTE, migratedWords, roofConflict } from "./look-file.mjs";
import { ringFault } from "./pieces.mjs";
import { slopedRoof } from "./tile-meshes.mjs";

export const RUN_TURN_DEG = 20;
export const SHARP_TURN_DEG = 120;
export const PARTY_M = 0.3;
export const PARTY_DEG = 5;
export const PARTY_MIN_M = 1;
export const STREET_M = 30;
export const STREET_STEP_M = 2;
export const CORNER_M = 0.5;
export const SHARP_CORNER_M = 1;
// Past a strip's inner corner, at least this much wall before a window.
export const CORNER_PIER_M = 0.25;
// A member set back this far behind another so the two never share a
// plane (a spandrel ring hidden behind a plain wall; a strip's back in the
// core).
export const SET_BACK_M = 0.003;
// The core's inset on runs with no window: a little, so a plain wall's
// strip can stand in front of it with a ring hidden between.
export const CLOSED_INSET_M = 0.05;
export const LEVELS_STOREY_M = Object.freeze([2.4, 6]);
export const CORNICE_OUT_M = 0.6;
export const CORNICE_M = 0.85;
// An overhanging eave (catalogue 1.2, PHP-331): a thin slab reaching well
// out on every exposed face (guesses; within OVERHANG_M).
export const EAVE_OUT_M = 1.2;
export const EAVE_M = 0.3;
// Keep the cap a closed volume even at its lowest point. This much of
// the top wall goes in the cap, below the eaves, never above the ridge.
const GABLE_SEAT_M = 0.05;
// The roof ledges, one path: a projecting cornice round the top storey's
// street faces, an overhanging eave round its exposed (non-party) faces.
const LEDGES = Object.freeze({
  projecting_cornice: { name: "cornice", out: CORNICE_OUT_M, h: CORNICE_M, on: "street" },
  overhanging_eave: { name: "eave", out: EAVE_OUT_M, h: EAVE_M, on: "exposed" },
});
export const PARAPET_M = 0.6;
export const MIN_WINDOW_M = 0.3;
// The frame's rings and the core follow the outline simplified along runs
// of short facets: a soft vertex is dropped where the chord past it stays
// inside the outline and within this of it (the outer face never outside
// the measured outline; the piers still follow every facet).
export const RING_SIMPLIFY_M = 0.05;
// A piece's ring, cleaned, reaches at most this far past its cut: its own
// set-back, so it stays clear of a sibling standing SET_BACK_M back from
// the cut on the other side.
export const PIECE_OUT_M = SET_BACK_M;
// A base is drawn under at least this share of a storey above it; a lower
// box is drawn whole as the base.
export const BASE_REST_STOREYS = 0.75;
// The base's ground row, in storeys (a guess): one row, so its street
// glazing is one band (PHP-299). A base of N storeys (the look's count,
// catalogue 1.2, PHP-330) is the ground row and N - 1 ordinary storeys.
export const GROUND_ROW_STOREYS = 1.3;
// A tall ground storey's row, in storeys (a guess; catalogue 1.2 bundle,
// PHP-334: one yes/no answer, drawn as 1.1's two-row base stood).
export const TALL_GROUND_ROW_STOREYS = 2.3;

// Family defaults (all guesses): storey height and bay width.
export const FAMILY = Object.freeze({
  wood_frame_bays: { storey_m: 3.2, bay_m: 2.4 },
  row_housing: { storey_m: 3, bay_m: 3 },
  masonry_block: { storey_m: 3.8, bay_m: 3 },
  deco_vertical: { storey_m: 3.8, bay_m: 2.8 },
  industrial_loft: { storey_m: 4.2, bay_m: 4 },
  midcentury_modern: { storey_m: 3.7, bay_m: 3 },
  heavy_concrete: { storey_m: 3.8, bay_m: 3 },
  late_modern: { storey_m: 3.8, bay_m: 3 },
  postmodern_clad: { storey_m: 3.7, bay_m: 3 },
  contemporary_glass: { storey_m: 3.4, bay_m: 3 },
  plain_utilitarian: { storey_m: 3.6, bay_m: 4 },
});
const GENERIC = { storey_m: 3.6, bay_m: 3 };
// A family's default treatment (all guesses), for a pick the photos do not
// show (cannot_tell) on a part whose family is known, or whose
// family comes by rule from another part.
// No default pane pattern, even from a donor. Ornament, entrances, roof features,
// projections and second parts are not drawn whatever is picked, so an
// unseen one stays unseen (listed as not drawn).
const TREATMENT_BASE = { base_height: "one_storey", window_arrangement: "punched", window_shape: "upright", frame_colour: "dark", glass_look: "ordinary", relief: "flat", ground_frontage: "large_glazing", roofline: "plain_parapet", side_walls: "not_exposed", wall: ["stone_terracotta", "beige"] };
export const TREATMENT = Object.freeze({
  wood_frame_bays: { ...TREATMENT_BASE, roofline: "projecting_cornice", wall: ["wood_siding", "white"] },
  row_housing: { ...TREATMENT_BASE, base_height: "no_distinct_base", window_shape: "wide", frame_colour: "light", ground_frontage: "ordinary_windows", roofline: "overhanging_eave", wall: ["wood_siding", "light_grey"] },
  masonry_block: { ...TREATMENT_BASE, roofline: "projecting_cornice", wall: ["stone_terracotta", "beige"] },
  deco_vertical: { ...TREATMENT_BASE, relief: "vertical", wall: ["stone_terracotta", "beige"] },
  industrial_loft: { ...TREATMENT_BASE, window_shape: "wide", wall: ["brick", "red_brick"] },
  midcentury_modern: { ...TREATMENT_BASE, window_arrangement: "ribbon", window_shape: "wide", wall: ["smooth_panel", "light_grey"] },
  heavy_concrete: { ...TREATMENT_BASE, relief: "grid", wall: ["exposed_concrete", "light_grey"] },
  late_modern: { ...TREATMENT_BASE, window_arrangement: "ribbon", window_shape: "wide", glass_look: "dark_tinted", wall: ["smooth_panel", "charcoal"] },
  postmodern_clad: { ...TREATMENT_BASE, wall: ["stone_terracotta", "beige"] },
  contemporary_glass: { ...TREATMENT_BASE, window_arrangement: "curtain_wall", window_shape: "full_height", frame_colour: "light", wall: ["glass", "light_grey"] },
  plain_utilitarian: { ...TREATMENT_BASE, window_shape: "wide", ground_frontage: "blank_wall", wall: ["painted_smooth", "light_grey"] },
});
const TREATMENT_GENERIC = TREATMENT_BASE;

// A look with its unseen picks dressed by rule (the owner, 2026-11-28: every
// exposed side gets detail, unseen ones by rule and recorded as guessed).
// Where the part's family is unseen and look.ruleFrom ({ name, picks, walls,
// base_storeys }, a part whose family is seen) is given, every unseen pick takes that
// part's; any pick still unseen takes its family's default treatment (the
// generic one where no family is known). Fills `ruled` ("<param>" or
// "<param>.<zone>" -> its ev) and lists what it dressed.
function byRule(look, palette, listed, ruled) {
  const special = (v) => v === "cannot_tell";
  const picks = structuredClone(look.picks);
  const notDrawn = [...look.not_drawn];
  const walls = structuredClone(look.walls);
  const donor = look.ruleFrom && special(picks.family[0]) && !special(look.ruleFrom.picks.family[0]) ? look.ruleFrom : null;
  const from = donor ? `guess: dressed by rule from ${donor.name}` : null;
  const famId = special(picks.family[0]) ? (donor ? donor.picks.family[0] : null) : picks.family[0];
  const defaults = TREATMENT[famId] ?? TREATMENT_GENERIC;
  const famEv = (what) => `guess: the family ${famId ?? "(none known: the generic)"}'s default ${what}`;
  const done = [];
  for (const id of Object.keys(picks)) {
    if (id === "wall_material" || id === "wall_colour" || id === "window_arrangement") continue;
    // Only a pick the photos left wholly unseen.
    if (!picks[id].every(special)) continue;
    if (donor && !donor.picks[id].some(special) && (TREATMENT_BASE[id] !== undefined || id === "family")) {
      picks[id] = [...donor.picks[id]];
      ruled[id] = from;
    } else if (defaults[id] !== undefined) {
      picks[id] = [defaults[id]];
      ruled[id] = famEv(id);
    } else continue;
    done.push(id);
  }
  // The window arrangement per zone, as the wall: the donor's zone, else
  // (base and top) the body's, else the family's default.
  for (const zone of ["body", "base", "top"]) {
    const now = picks.window_arrangement[zone][0];
    if (!special(now)) continue;
    const given = donor?.picks.window_arrangement[zone][0];
    const body = picks.window_arrangement.body[0];
    let [value, ev] = [null, null];
    if (donor && !special(given)) [value, ev] = [given, from];
    else if (zone !== "body" && !special(body)) [value, ev] = [body, "guess: the body's window arrangement, by rule"];
    else [value, ev] = [defaults.window_arrangement, famEv(`window_arrangement (${zone})`)];
    picks.window_arrangement[zone] = [value];
    ruled[`window_arrangement.${zone}`] = ev;
    done.push(`window_arrangement (${zone})`);
  }
  for (const zone of ["body", "base", "top"]) {
    const w = walls[zone];
    if (!special(w.material) && !special(w.colour)) continue;
    let [material, colour, ev] = [w.material, w.colour, null];
    if (donor && !special(donor.walls[zone].material) && !special(donor.walls[zone].colour)) [material, colour, ev] = [donor.walls[zone].material, donor.walls[zone].colour, from];
    else if (zone !== "body" && !special(walls.body.material) && !special(walls.body.colour)) [material, colour, ev] = [walls.body.material, walls.body.colour, "guess: the body's wall, by rule"];
    else {
      [material, colour] = [special(material) ? defaults.wall[0] : material, special(colour) ? defaults.wall[1] : colour];
      ev = famEv(`wall (${zone})`);
    }
    // As readLook: a pair the palette has no swatch for is the default stone
    // and one listed line (never honoured); a pair the table lacks refuses.
    const id = palette.wall[material]?.[colour];
    if (id === undefined) throw new Error(`the palette's table has no entry for ${material} in ${colour} (the wall of ${zone}, dressed by rule)`);
    walls[zone] = { material, colour, swatch: id ?? palette.default, from: "rule" };
    picks.wall_material[zone] = [material];
    picks.wall_colour[zone] = [colour];
    if (id === null) {
      const value = `${material} + ${colour}`;
      const line = notDrawn.find((x) => x.param === "wall" && x.value === value);
      if (line) line.zones.push(zone);
      else notDrawn.push({ param: "wall", zones: [zone], value, reason: `the palette has no swatch for ${material} in ${colour}: the wall is drawn in the default stone (${palette.default}); the pair was ${ev.replace(/^guess: /u, "")}` });
    } else {
      ruled[`wall_material.${zone}`] = ev;
      ruled[`wall_colour.${zone}`] = ev;
    }
    done.push(`wall (${zone})`);
  }
  // The base's storey count and tall ground storey follow its pick: a
  // donor's with the donor's pick, a family's from its base choice. A
  // tall ground storey not seen (or not asked by a
  // migration: cannot_tell) is not tall, as the family default's.
  let baseStoreys = look.base_storeys;
  let tallGround = look.tall_ground_storey;
  if (ruled.base_height !== undefined) {
    baseStoreys = ruled.base_height === from ? donor.base_storeys : BASE_STOREYS[picks.base_height[0]];
    if (!Number.isInteger(baseStoreys)) throw new Error(`base_height ${picks.base_height[0]}, dressed by rule, has no storey count`);
    tallGround = ruled.base_height === from ? donor.tall_ground_storey : baseStoreys > 0 ? false : null;
  }
  if (tallGround === "cannot_tell") {
    tallGround = false;
    ruled.tall_ground_storey = famEv("tall_ground_storey (not tall)");
    done.push("tall_ground_storey");
  }
  if (done.length) listed.push({ what: "dressed by rule", reason: `${donor ? `the photos do not show this part's family: dressed by rule from ${donor.name}` : `unseen picks take the family ${famId ?? "(none known: the generic)"}'s defaults`}, marked guessed: ${done.join(", ")}` });
  const order = ["base", "body", "top"];
  for (const line of notDrawn) if (line.param === "wall") line.zones.sort((a, b) => order.indexOf(a) - order.indexOf(b));
  return { ...look, picks, walls, not_drawn: notDrawn, base_storeys: baseStoreys, tall_ground_storey: tallGround };
}
// Window shapes: sill and head as fractions of the storey (guesses).
const SHAPES = { upright: [0.3, 0.85], wide: [0.35, 0.8], full_height: [0.08, 0.92] };
// Relief: glass depth d, the rings' and the piers' set-back (inward), m.
const RELIEF = { flat: { d: 0.15, ring: 0, pier: 0.02 }, vertical: { d: 0.4, ring: 0.2, pier: 0 }, horizontal: { d: 0.4, ring: 0, pier: 0.2 }, grid: { d: 0.5, ring: 0, pier: 0.02 } };
const CURTAIN = { flat: { d: 0.06, ring: 0.01, pier: 0 }, vertical: { d: 0.06, ring: 0.01, pier: 0 }, horizontal: { d: 0.06, ring: 0, pier: 0.01 }, grid: { d: 0.06, ring: 0, pier: 0.01 } };
const GLAZING = { d: 0.3, ring: 0, pier: 0.02, bay_m: 6, pier_m: 0.6, sill_m: 0.3, head: 0.8 };
const CURTAIN_BAY_M = 1.5;
const SASH_HEIGHT_M = 0.06;
const DIVIDER_WIDTH_M = 0.06;
// A window's frame round its glass: how wide it shows, and how far its two
// upright bars stand in front of the glass. Guesses.
const WINDOW_FRAME_M = 0.08;
const WINDOW_FRAME_DEPTH_M = 0.03;
// An outline whose frames would take more triangles than this (a large round
// tower) is drawn without them, and so is a building they alone would take
// over its limit (generateFacade).
const WINDOW_FRAME_TRIANGLES = 10000;
const MULLION_M = 0.08;
const RIBBON_MULLION_M = 0.06;
// Ribbon mullions and the bar between paired panes project from the glass.
const MULLION_DEPTH_M = 0.06;
const TRANSOM_M = 0.06;
const GRID_PIER_M = 0.45;
// The arrangements drawn with windows.
const ARRANGED = ["punched", "grid_infill", "vertical_strips", "ribbon", "curtain_wall"];
// Vertical strips (catalogue 1.2, PHP-331): full-height piers this wide
// between the strips, and the spandrels between floors this far in front of
// the glass (in its plane, a hair out so the ring keeps its thickness round
// the core). Guesses.
const STRIP_PIER_M = 1;
const STRIP_SPANDREL_BACK_M = 0.03;

const no = (how) => ({ drawn: false, how });
const yes = (how) => ({ drawn: true, how });
/**
 * Every catalogue value's fate in slice 1 (a test checks it names every
 * value of the catalogue and nothing else; another that nothing the report
 * honours is a value marked not drawn here). drawn: whether slice 1 can
 * draw it; the report says per building what it drew.
 */
export const COVERAGE = Object.freeze({
  ...Object.fromEntries(Object.keys(FAMILY).map((id) => [`family.${id}`, yes("no geometry: picks the storey height and bay width defaults")])),
  "base_height.no_distinct_base": yes("no base zone"),
  "base_height.one_storey": yes("a base zone of one storey, the ground row normally 1.3 storeys high, 1 to preserve two known floors, 2.3 for a tall ground storey"),
  "base_height.multi_storey": yes("a base zone of the look's storey count: a ground row 1.3 storeys high (2.3 for a tall ground storey) carrying the ground frontage, then ordinary storeys in the base's wall with the base's own window arrangement (PHP-330)"),
  ...Object.fromEntries(["brick", "stone_terracotta", "smooth_panel", "painted_smooth", "concrete_block", "exposed_concrete", "glass", "wood_siding", "metal_sheet"].map((id) => [`wall_material.${id}`, yes("with the colour word, one palette swatch (a pair with no swatch is listed)")])),
  "wall_material.same_as_body": yes("resolved to the body's material"),
  ...Object.fromEntries(CATALOGUE.parameters.find(p => p.id === "wall_colour").values.filter(v => v.hex).map(({ id }) => [`wall_colour.${id}`, yes("with the material, one palette swatch (a pair with no swatch is listed)")])),
  "wall_colour.same_as_body": yes("resolved to the body's colour"),
  "window_arrangement.none_blank": yes("plain wall"),
  "window_arrangement.punched": yes("piers half a bay wide between rings at every storey"),
  "window_arrangement.vertical_strips": yes("strips of glass between full-height piers 1 m wide; the spandrels between floors set back in the glass's plane in the frame colour"),
  "window_arrangement.grid_infill": yes("narrow piers between rings: mostly glass"),
  "window_arrangement.ribbon": yes("a strip of glass along each face per storey, mullions every 1.5 m"),
  "window_arrangement.curtain_wall": yes("glass with mullions every 1.5 m and a transom at each storey line"),
  "window_arrangement.same_as_body": yes("resolved to the body's arrangement (catalogue 1.2: answered per zone)"),
  "window_arrangement.open_decks": no("slice 2: open decks need a dark recessed interior; drawn plain"),
  "window_shape.upright": yes("sill 0.3, head 0.85 of the storey; no wider than tall"),
  "window_shape.wide": yes("sill 0.35, head 0.8 of the storey"),
  "window_shape.full_height": yes("sill 0.08, head 0.92 of the storey"),
  "window_shape.arched": no("slice 2: arched heads; drawn square-headed with upright proportions"),
  "window_shape.none": yes("no windows"),
  "window_panes.plain": yes("one pane: nothing to draw"),
  "window_panes.sash": yes("one flush mid-rail on punched body glass with a light or dark frame swatch"),
  "window_panes.paired": yes("one vertical divider in punched or grid-infill body windows and matching top windows"),
  "window_panes.three_part": no("slice 2: glazing bars"),
  "window_panes.few_lights": no("later, as a glass texture: geometry would cost too many triangles"),
  "window_panes.small_pane_grid": no("later, as a glass texture: geometry would cost too many triangles"),
  "window_panes.none": yes("no windows"),
  "frame_colour.dark": yes("the swatch of the frames round windows, mullions, strip spandrels and pane divisions"),
  "frame_colour.light": yes("the swatch of the frames round windows, mullions, strip spandrels and pane divisions"),
  "frame_colour.coloured": no("cut until the catalogue gives a tone: no hue is given"),
  "frame_colour.none": yes("no frames"),
  ...Object.fromEntries(["ordinary", "tinted_blue_green", "dark_tinted", "bronze_gold", "mirror"].map((id) => [`glass_look.${id}`, yes("the glass swatch (flat colour; roughness is slice 2a)")])),
  "glass_look.none": yes("no glass"),
  "relief.flat": yes("glass 0.15 m back, piers 2 cm behind the rings"),
  "relief.vertical": yes("piers at the outline, rings 0.2 m back, glass 0.4 m back"),
  "relief.horizontal": yes("rings at the outline, piers 0.2 m back, glass 0.4 m back"),
  "relief.grid": yes("rings at the outline, piers 2 cm back, glass 0.5 m back"),
  ...Object.fromEntries(["plain", "modest", "ornate"].map((id) => [`ornament.${id}`, no("cut from geometry: no element or style is said; kept as data")])),
  "ground_frontage.large_glazing": yes("base street faces: glass 0.3 m to 0.8 of the storey, 0.3 m back, piers every 6 m"),
  "ground_frontage.ordinary_windows": yes("the body's bays continued in the base"),
  "ground_frontage.blank_wall": yes("plain base street faces"),
  "ground_frontage.vehicle_entry": yes("a shutter in an estimated clear ground-floor bay"),
  "ground_frontage.service_doors": yes("a service door in an estimated clear ground-floor bay"),
  "ground_frontage.open_colonnade": no("slice 3: a walkable set-back base; its depth is unknown"),
  ...Object.fromEntries(["flush", "recessed", "portal", "canopy", "none"].map((id) => [`main_entrance.${id}`, no("slice 3: the entrance's position is unknown (map entrance nodes)")])),
  "roofline.plain_parapet": yes("the top storey's windows stop 0.6 m under the top: a band of wall (shows only where the top has windows)"),
  "roofline.overhanging_eave": yes("a slab 0.3 m thick, 1.2 m out round every exposed face, bevelled at convex corners, the roof on top (the cornice's path)"),
  "roofline.projecting_cornice": yes("a ledge 0.6 m out, 0.85 m tall, round the street faces, bevelled at convex corners"),
  "roofline.shaped_parapet": no("cut: the shape is not described"),
  "roofline.setback_top": no("only where the massing has it (parts, a lidar step): never invented on a measured box"),
  "roofline.screen_crown": no("slice 3: from lidar top over the roof"),
  "roofline.pitched_roof": yes("where the selected roof slopes"),
  "rooftop_features.equipment": no("slice 2: boxes placed by rule"),
  "rooftop_features.vents": yes("short capped pipes on exposed roof surfaces, with count and positions estimated"),
  "rooftop_features.planted_terrace": no("cut: where on the roof is unknown"),
  "rooftop_features.solar_panels": no("cut: where on the roof is unknown"),
  "rooftop_features.sign_or_billboard": no("cut: signs are stencils, no text is given"),
  "rooftop_features.bare": yes("nothing on the roof"),
  "roof_shape.flat": yes("where the build draws a flat roof"),
  "roof_shape.stepped_gable": yes("where the outline supports offset parallel gables"),
  "roof_shape.gabled": yes("where the build draws a gable"),
  "roof_shape.hipped": yes("where the build draws a hipped roof"),
  "roof_shape.skillion": yes("where the build draws a single slope"),
  "roof_shape.complex": yes("estimated ridges on complex tiled roofs with one simple outline"),
  "roof_shape.other": no("the part has no recipe for this roof form"),
  "ridge_axis.long_axis": yes("where the ridge follows the long axis of the outline"),
  "ridge_axis.short_axis": yes("where the ridge runs across the long axis of the outline"),
  "ridge_axis.oblique": no("an oblique ridge is not supported"),
  // The roof (catalogue 1.3): a value is drawn where the palette's roof table
  // gives it a swatch with some partner; a pair with none is listed.
  ...Object.fromEntries(CATALOGUE.parameters.find((p) => p.id === "roof_material").values.map(({ id }) => [`roof_material.${id}`, Object.values(PALETTE.roof[id] ?? {}).some(Boolean) ? yes("with the roof's colour, one palette swatch on the roof's top faces (a pair with no swatch is listed, drawn in today's roof, roof_default)") : no(`no swatch in the palette's roof table: the roof is drawn in today's roof (${PALETTE.roof_default}), listed`)])),
  ...Object.fromEntries(CATALOGUE.parameters.find((p) => p.id === "roof_colour").values.map(({ id }) => [`roof_colour.${id}`, Object.values(PALETTE.roof).some((row) => row[id]) ? yes("with the roof's material, one palette swatch on the roof's top faces (a pair with no swatch is listed, drawn in today's roof, roof_default)") : no(`no swatch in the palette's roof table: the roof is drawn in today's roof (${PALETTE.roof_default}), listed`)])),
  ...Object.fromEntries(["bay_windows_solid", "bay_windows_glazed", "balconies_projecting", "balconies_recessed", "awning"].map((id) => [`projections.${id}`, no("slice 2: projections")])),
  "projections.canopy": no("slice 3: needs the entrance"),
  "projections.fire_escape": no("later: a kit part of many triangles"),
  "projections.blade_sign": no("cut: signs are stencils, no text or colour is given"),
  "projections.fascia_sign": no("cut: signs are stencils, no text or colour is given"),
  "projections.none": yes("nothing projects"),
  "side_walls.not_exposed": yes("non-street faces take the body's treatment"),
  "side_walls.blank": yes("non-street faces and party walls above a lower neighbour plain"),
  "side_walls.some_windows": yes("non-street faces and party walls above a lower neighbour: every second bay"),
  "second_part.none": yes("one part"),
  "second_part.lower_part": no("replaced by per-part looks (slice 3): which part is not said"),
  "second_part.other_faces": no("replaced by per-part looks (slice 3): which faces are not said"),
  "*.cannot_tell": no("the photos do not show it: listed with the default drawn instead"),
});
// What is drawn where a pick is cannot_tell.
const INSTEAD = {
  family: "the generic defaults are drawn (storey 3.6 m, bay 3 m)",
  base_height: "no base is drawn",
  window_arrangement: "the wall is drawn plain",
  window_shape: "upright proportions are drawn",
  frame_colour: "the mullions take the wall's swatch",
  glass_look: "the glass is drawn in the default stone",
  relief: "the windows are drawn flat",
  ground_frontage: "the base's street faces are drawn plain",
  roofline: "nothing of its own is drawn at the top",
  side_walls: "the body's treatment is drawn on the non-street faces",
  second_part: "the body's treatment is drawn everywhere",
};

// ---- small geometry --------------------------------------------------------

const sub = (a, b) => [a[0] - b[0], a[1] - b[1]];
const add = (a, b) => [a[0] + b[0], a[1] + b[1]];
const mul = (a, k) => [a[0] * k, a[1] * k];
const cross = (a, b) => a[0] * b[1] - a[1] * b[0];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1];
const unit = (a) => mul(a, 1 / Math.hypot(...a));
const r4 = (n) => Math.round(n * 1e4) / 1e4;
const r3 = (n) => Math.round(n * 1e3) / 1e3;
const deg = (rad) => (rad * 180) / Math.PI;
const ccwRing = (ring) => (signedRingArea(ring) < 0 ? [...ring].reverse() : ring);
const toSegment = (p, a, b) => {
  const d = sub(b, a);
  const t = Math.max(0, Math.min(1, dot(sub(p, a), d) / dot(d, d)));
  return Math.hypot(...sub(p, add(a, mul(d, t))));
};

/**
 * The fit record of a ring (plan metres, no closing point) for writing a
 * look: the ring taken counter-clockwise (reversed if given clockwise),
 * starting at its first point. { outline: { lengths_m, turns_deg,
 * e0_bearing_deg }, ring (the counter-clockwise ring the record is of) }.
 */
export function fitRecord(input, courtyards = []) {
  if (!Array.isArray(input) || input.length < 3) throw new Error("fitRecord: not a ring of at least three [x, y] points");
  const ring = signedRingArea(input) < 0 ? [input[0], ...input.slice(1).reverse()] : input.map((p) => [...p]);
  const fault = ringFault(ring);
  if (fault) throw new Error(`fitRecord: the ring is not simple: ${fault}`);
  const n = ring.length;
  const vec = (k) => sub(ring[(k + 1) % n], ring[k]);
  const lengths = ring.map((p, k) => r3(Math.hypot(...vec(k))));
  const turns = ring.map((p, k) => {
    const [a, b] = [vec((k + n - 1) % n), vec(k)];
    return r3(deg(Math.atan2(cross(a, b), dot(a, b))));
  });
  const [dx, dy] = vec(0);
  const bearing = r3(((deg(Math.atan2(dx, dy)) % 360) + 360) % 360);
  checkCourts(courtyards, "fitRecord", ring);
  return { ...(courtyards.length ? { courtyards: courtOffsets(courtyards, ring[0]) } : {}), outline: { lengths_m: lengths, turns_deg: turns, e0_bearing_deg: bearing === 360 ? 0 : bearing }, ring };
}

/** Colours mixed by weight in linear light: [{ colour: "#rrggbb", weight }] to "#rrggbb". */
export function mixColour(list) {
  const total = list.reduce((s, x) => s + x.weight, 0);
  if (!(total > 0)) throw new Error("mixColour: no weight to mix");
  const lin = (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  const srgb = (c) => (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055);
  const mixed = [0, 1, 2].map((i) => list.reduce((s, x) => s + lin(Number.parseInt(x.colour.slice(1 + 2 * i, 3 + 2 * i), 16) / 255) * x.weight, 0) / total);
  return `#${mixed.map((c) => Math.round(srgb(c) * 255).toString(16).padStart(2, "0")).join("")}`;
}

// A triangle mesh in the frame with one swatch per triangle and each
// vertex's face-local (along the outline, up) metres. Plan points are kept
// as worked out, not rounded: a corner one solid shares with another, or
// lying on another's edge, stays there (the tiles' tilePoint is the one
// rounding of the plan, tile-meshes.mjs). Heights to 0.1 mm, as before.
// The stretch [t0, t1] of the line a + t u (u a unit vector) that lies
// within r of the segment c d (inside its capsule), or null. The capsule is
// convex, so its stretch is one: the span of the stretches inside its two
// end discs and its rectangle.
function capsuleSpan(a, u, c, d, r) {
  const spans = [];
  for (const q of [c, d]) {
    const w = sub(a, q);
    const b = dot(u, w);
    const disc = b * b - (dot(w, w) - r * r);
    if (disc > 0) spans.push([-b - Math.sqrt(disc), -b + Math.sqrt(disc)]);
  }
  const l = Math.hypot(...sub(d, c));
  if (l > 1e-9) {
    const e = mul(sub(d, c), 1 / l);
    const nrm = [-e[1], e[0]];
    let [lo, hi] = [-Infinity, Infinity];
    for (const [f0, f1, min, max] of [[dot(sub(a, c), e), dot(u, e), 0, l], [dot(sub(a, c), nrm), dot(u, nrm), -r, r]]) {
      if (Math.abs(f1) < 1e-12) {
        if (f0 <= min || f0 >= max) [lo, hi] = [1, 0];
        continue;
      }
      const [x, y] = [(min - f0) / f1, (max - f0) / f1].sort((m, n) => m - n);
      [lo, hi] = [Math.max(lo, x), Math.min(hi, y)];
    }
    if (hi > lo) spans.push([lo, hi]);
  }
  return spans.length ? [Math.min(...spans.map((x) => x[0])), Math.max(...spans.map((x) => x[1]))] : null;
}

function meshBuilder(along) {
  const vertices = [];
  const local = [];
  const tris = [];
  const vertex = (p, z) => {
    vertices.push([p[0], p[1], r4(z)]);
    local.push([r3(along(p)), r3(z)]);
    return vertices.length - 1;
  };
  // A prism over a simple polygon (counter-clockwise outer, holes too),
  // walls coloured per segment by wallSwatch(ring, segment, strip).
  const prism = (outer, holes, z0, z1, wallSwatch, top, bottom, cuts = []) => {
    // Triangulated on the vertices' own coordinates.
    const rings = [outer, ...holes];
    const flat = rings.flat(1);
    const starts = [];
    let at = 0;
    for (const ring of rings) {
      starts.push(at);
      at += ring.length;
    }
    const cap = capOf(rings, flat, starts);
    const upper = flat.map((p) => vertex(p, z1));
    const lower = flat.map((p) => vertex(p, z0));
    for (let k = 0; k < cap.length; k += 3) {
      let [a, b, c] = [cap[k], cap[k + 1], cap[k + 2]];
      if (cross(sub(flat[b], flat[a]), sub(flat[c], flat[a])) < 0) [b, c] = [c, b];
      tris.push({ t: [upper[a], upper[b], upper[c]], s: top });
      tris.push({ t: [lower[a], lower[c], lower[b]], s: bottom });
    }
    // Each cut owns one ring shared by both strips and adjacent sides.
    // Only the original bottom and top are capped.
    rings.forEach((ring, r) => {
      const rows = cuts.map((z) => ring.map((p) => vertex(p, z)));
      ring.forEach((p, k) => {
        const j = (k + 1) % ring.length;
        const q = ring[j];
        let a0 = vertex(p, z0), b0 = vertex(q, z0);
        for (let i = 0; i <= rows.length; i++) {
          const b1 = rows[i]?.[j] ?? vertex(q, z1);
          const a1 = rows[i]?.[k] ?? vertex(p, z1);
          const s = wallSwatch(r, k, i);
          if (r === 0) tris.push({ t: [a0, b0, b1], s }, { t: [a0, b1, a1], s });
          else tris.push({ t: [b0, a0, a1], s }, { t: [b0, a1, b1], s });
          a0 = a1;
          b0 = b1;
        }
      });
    });
  };
  // Reuse the box's ridge cuts and slope triangles. The same triangles,
  // reversed on the horizontal underside, close the cap against the last
  // tier. World x,z runs clockwise for a plan that is CCW in east,north.
  const gableCap = (slope, toFrame, seat, wall, roof, flatFinish) => {
    const localOf = ([x, z]) => toFrame([x, -z]);
    const top = (p) => vertex(localOf(p), slope.at(p));
    const foot = (p) => vertex(localOf(p), seat);
    for (let k = 0; k < slope.verts.length; k += 3) {
      const [a, b, c] = slope.verts.slice(k, k + 3).map(([x, , z]) => [x, z]);
      // Tile triangles face clockwise, building files counterclockwise.
      const t = [top(a), top(c), top(b)];
      const horizontal = t.every(i => vertices[i][2] === vertices[t[0]][2]);
      tris.push({ t, s: horizontal ? flatFinish : roof }, { t: [foot(a), foot(b), foot(c)], s: wall });
    }
    const ring = slope.cut[0];
    let area = 0;
    ring.forEach((a, k) => {
      const b = ring[(k + 1) % ring.length];
      tris.push({ t: [foot(b), foot(a), top(a)], s: wall }, { t: [foot(b), top(a), top(b)], s: wall });
      area += Math.hypot(...sub(a, b)) * ((slope.at(a) + slope.at(b)) / 2 - seat);
    });
    return area;
  };
  const done = () => {
    const order = tris.map((x, k) => k).sort((p, q) => (tris[p].s < tris[q].s ? -1 : tris[p].s > tris[q].s ? 1 : p - q));
    const triangles = order.map((k) => tris[k].t);
    const ranges = [];
    order.forEach((k, i) => {
      const s = tris[k].s;
      if (ranges.length === 0 || ranges.at(-1).swatch !== s) ranges.push({ swatch: s, ranges: [[i, 1]] });
      else ranges.at(-1).ranges[0][1] += 1;
    });
    return { vertices, local, triangles, ranges };
  };
  return { prism, gableCap, done, count: () => tris.length };
}

// Choose centres of circles inscribed in actual roof triangles. Each pipe
// then stands on one plane, clear of ridges, cut-outs and courtyard edges.
function roofVents(surface, outline, neighbours, bottom, along, palette) {
  const height = 0.55;
  const sites = [];
  let area = 0;
  for (const tri of surface.triangles) {
    const [a, b, c] = tri.map(i => surface.vertices[i]);
    const twiceArea = cross(sub(b, a), sub(c, a));
    if (twiceArea <= 0) continue; // vertical sides and the underside
    area += twiceArea / 2;
    const ab = Math.hypot(...sub(a, b)), bc = Math.hypot(...sub(b, c)), ca = Math.hypot(...sub(c, a));
    const perimeter = ab + bc + ca;
    const radius = twiceArea / perimeter;
    if (radius < 0.4) continue;
    const [x, y, z] = a.map((v, i) => (bc * v + ca * b[i] + ab * c[i]) / perimeter);
    const p = [x, y];
    const close = ring => ring.some((v, i) => toSegment(p, v, ring[(i + 1) % ring.length]) < 0.5);
    if (!pointInRing(p, outline) || close(outline) || z + height > SOLID_TOP_M) continue;
    if (neighbours.some(nb => nb.up_to > z && nb.from < z + height && (pointInRing(p, nb.ring) || close(nb.ring)))) continue;
    // The roof height is linear over this triangle. Sink the shaft just
    // below its lowest contact with the slope, leaving the cap horizontal.
    const ring = r => Array.from({ length: 6 }, (_, i) => add(p, mul([Math.cos(i * Math.PI / 3), Math.sin(i * Math.PI / 3)], r)));
    const shaft = ring(0.105);
    const at = q => a[2] + ((b[2] - a[2]) * cross(sub(q, a), sub(c, a)) + (c[2] - a[2]) * cross(sub(b, a), sub(q, a))) / twiceArea;
    const foot = Math.min(...shaft.map(at)) - 0.02;
    const cap = ring(0.15);
    if (foot > bottom && Math.max(...cap.map(at)) < z + height - 0.1) sites.push({ p, radius, shaft, foot, cap, top: z + height });
  }
  const builder = meshBuilder(along);
  const placed = [];
  const metal = palette.wall.metal_sheet;
  for (const site of sites.sort((a, b) => b.radius - a.radius)) {
    if (placed.some(q => Math.hypot(...sub(q, site.p)) < 3)) continue;
    const { shaft, foot, cap, top } = site;
    builder.prism(shaft, [], foot, top - 0.05, () => metal.mid_grey, metal.mid_grey, metal.mid_grey);
    builder.prism(cap, [], top - 0.08, top, () => metal.charcoal, metal.light_grey, metal.charcoal);
    placed.push(site.p);
    if (placed.length >= Math.min(3, Math.ceil(area / 150))) break;
  }
  return { mesh: builder.done(), count: placed.length, height };
}

// A cap: the constrained Delaunay triangulation (delaunator and
// constrainautor, as building-massing.mjs uses them) of the rings' points,
// every ring edge a constraint, the triangles inside the outer ring and
// outside the holes. No Steiner points: a cap shares every wall's corners.
function capOf(rings, flat, starts) {
  const del = new Delaunator(flat.flat());
  const con = new Constrainautor(del);
  rings.forEach((ring, r) => ring.forEach((p, k) => con.constrainOne(starts[r] + k, starts[r] + ((k + 1) % ring.length))));
  const cap = [];
  for (let t = 0; t < del.triangles.length; t += 3) {
    const [a, b, c] = [del.triangles[t], del.triangles[t + 1], del.triangles[t + 2]];
    const mid = [0, 1].map((i) => (flat[a][i] + flat[b][i] + flat[c][i]) / 3);
    if (!pointInRing(mid, rings[0]) || rings.slice(1).some((hole) => pointInRing(mid, hole))) continue;
    // A flat sliver (three points on a line, at the mouth of a notch) is no
    // part of the cap: the count below says whether the cap is whole.
    if (Math.abs(cross(sub(flat[b], flat[a]), sub(flat[c], flat[a]))) < 1e-9) continue;
    cap.push(a, b, c);
  }
  if (cap.length / 3 !== flat.length - 2 + 2 * (rings.length - 1)) throw new Error(`the cap of a ${flat.length}-point polygon did not triangulate (${cap.length / 3} triangles)`);
  return cap;
}

// Points closer than a millimetre are one; three points this close to a line are
// collinear and the middle one is dropped (a cap would get a sliver).
// A ring that stands in from afar as its own outline (far "plan") is read
// as a prism's polygon, whose corners lie at least MIN_CORNER_M apart: a
// corner nearer than that to the one before it is merged into it (its
// segment's tag kept), moving the ring by under 5 cm.
const MIN_CORNER_M = 0.05;
function merged({ points, tags }) {
  let [pts, tgs] = [points, tags];
  for (let changed = true; changed && pts.length > 3;) {
    changed = false;
    for (let k = 0; k < pts.length && pts.length > 3; k += 1) {
      const prev = (k + pts.length - 1) % pts.length;
      if (Math.hypot(...sub(pts[k], pts[prev])) < MIN_CORNER_M) {
        pts = pts.filter((q, x) => x !== k);
        tgs = tgs.filter((q, x) => x !== k);
        changed = true;
        k -= 1;
      }
    }
  }
  return cleaned(pts, tgs);
}

function cleaned(points, tags) {
  const keep = points.map(() => true);
  const n = points.length;
  for (let k = 0; k < n; k += 1) {
    const [a, b, c] = [points[(k + n - 1) % n], points[k], points[(k + 1) % n]];
    const [u, v] = [sub(b, a), sub(c, b)];
    if (Math.hypot(...u) < 1e-3 || Math.abs(cross(u, v)) <= 1e-10 * Math.hypot(...u) * Math.hypot(...v)) keep[k] = false;
  }
  return { points: points.filter((p, k) => keep[k]), tags: tags.filter((t, k) => keep[k]) };
}

// Why a ring the generator made is not a simple counter-clockwise polygon,
// or null: corners at least a millimetre apart, no two edges crossing.
function ringTrouble(ring) {
  const n = ring.length;
  if (n < 3) return "fewer than three corners";
  for (let e = 0; e < n; e += 1) if (Math.hypot(...sub(ring[(e + 1) % n], ring[e])) < 1e-3) return `its corners ${e} and ${(e + 1) % n} lie less than 1 mm apart`;
  for (let e = 0; e < n; e += 1) {
    for (let f = e + 2; f < n; f += 1) {
      if (e === 0 && f === n - 1) continue;
      if (segmentsIntersect(ring[e], ring[(e + 1) % n], ring[f], ring[(f + 1) % n])) return `its edges ${e} and ${f} cross or touch`;
    }
  }
  if (signedRingArea(ring) <= 0) return "it turns inside out";
  return null;
}

// Only a proper crossing gives a unique cut. Leave touches, overlapping
// segments and near-degenerate joins to the existing solid checks.
function crossing(a, b, c, d) {
  const u = sub(b, a), v = sub(d, c), det = cross(u, v);
  if (Math.abs(det) < 1e-10) return null;
  const t = cross(sub(c, a), v) / det, s = cross(sub(c, a), u) / det;
  return t > 1e-9 && t < 1 - 1e-9 && s > 1e-9 && s < 1 - 1e-9 ? add(a, mul(u, t)) : null;
}

// The two loops of a frame cap must also be simple relative to each
// other. Return the inner edges cut by the outer loop.
function cutEdges(inner, outer) {
  const cuts = [];
  inner.points.forEach((a, i) => {
    const b = inner.points[(i + 1) % inner.points.length];
    if (outer.some((c, j) => segmentsIntersect(a, b, c, outer[(j + 1) % outer.length]))) cuts.push(inner.tags[i]);
  });
  return cuts;
}

/**
 * The generator's own check of its output: the building file it makes
 * (toBuildingFile) through readBuildingFile, fitCheck against the
 * massing's outline and buildingFileSolids (its massing, the cross-volume
 * check; near only: a look's far form is its record's boxes, farSurfaces).
 * Returns { near } triangles; throws, naming the
 * building, the generated solid (its tier) and the outline edge nearest the
 * fault, with the check's own reason.
 */
export function checkGenerated(out, palette = PALETTE) {
  const { solids } = checkedGeometry(out, palette);
  return { near: solids.triangles.near };
}

function checkedGeometry(out, palette, mapMembers = out.members ?? []) {
  const key = out.key;
  try {
    const file = toBuildingFile(out, palette);
    const building = readBuildingFile(file, `${key} (generated)`);
    const fitted = fitCheck(building, { map_id: out.massing.map_id, snapshot: out.massing.snapshot, outline: out.massing.outline, courtyards: out.massing.courtyards, members: mapMembers, stands_on: out.massing.stands_on });
    if (!fitted.fits) throw new Error(`the generated file does not fit: ${fitted.failures.join("; ")}`);
    const drawn = buildingFileSolids(file, building, fitted, { far: false });
    return { raw: file, building, fit: fitted, solids: drawn };
  } catch (error) {
    const message = error.message;
    const indexed = /volumes\[(\d+)\]/u.exec(message);
    const solid = indexed ? out.solids[Number(indexed[1])] : out.solids.find((s) => message.includes(s.id));
    let at = null;
    const vertex = /vertex (\d+)/u.exec(message);
    const triple = /(-?\d+(?:\.\d+)?), (-?\d+(?:\.\d+)?), (-?\d+(?:\.\d+)?)/u.exec(message);
    const uv = /u (-?\d+(?:\.\d+)?), v (-?\d+(?:\.\d+)?)/u.exec(message);
    if (uv) at = [Number(uv[1]), Number(uv[2])];
    else if (triple) at = [Number(triple[1]), Number(triple[2])];
    else if (vertex && solid) at = solid.vertices[Number(vertex[1])]?.slice(0, 2) ?? null;
    const foot = out.footprint;
    // Where the check names no place: the solid's middle.
    if (!at && solid) at = [0, 1].map((i) => solid.vertices.reduce((sum, p) => sum + p[i], 0) / solid.vertices.length);
    const edge = at ? foot.map((a, k) => [toSegment(at, a, foot[(k + 1) % foot.length]), k]).sort((p, q) => p[0] - q[0])[0][1] : null;
    throw new Error(`${key}: the generated solid ${solid ? solid.id : "(not named)"} fails the building file's checks near ${edge === null ? "(no place named)" : `e${edge}`}: ${message}`);
  }
}

/**
 * A building's frame: its ring's first corner the origin, u along its
 * first edge, v to its left; toFrame takes a point of the map's into it.
 */
function buildingFrame(ring) {
  const u = unit(sub(ring[1], ring[0]));
  const v = [-u[1], u[0]];
  const origin = ring[0];
  return { origin, u, v, toFrame: ([x, y]) => [(x - origin[0]) * u[0] + (y - origin[1]) * u[1], (x - origin[0]) * v[0] + (y - origin[1]) * v[1]] };
}

/**
 * The generator: a look read by readLook and the measured massing
 * (docs/LOOKS.md) to { key, look, massing, frame, footprint, solids, report
 * }, checked by checkGenerated. For a single outline the build can supply
 * the same sloped roof it draws from afar. Throws on a look that
 * does not fit, a building in map parts, a neighbour reaching into the
 * outline, a massing field missing, an outline it cannot inset, more than
 * BUILDING_TRIANGLES triangles, and a generated file its checks refuse.
 */
export function lookFacade(look, massing, options = {}) {
  if (options.check === false && massing.members?.length === 0) return generateFacade(look, massing, options);
  return prepareLook(look, massing, options).generated;
}

// Keep the exact geometry that passed validation. The map can contain more
// members than the generator used, for example when parts were refused.
export function prepareLook(look, massing, options = {}) {
  const generated = generateFacade(look, massing, options);
  const geometry = checkedGeometry(generated, options.palette, options.mapMembers);
  generated.report.checked = { near: geometry.solids.triangles.near };
  return { generated, ...geometry };
}

// The building drawn, with window frames where they fit: a building that is
// over its limit with them is drawn again without.
function generateFacade(look, massing, options) {
  const framed = (out) => (out.report.parts?.map((p) => p.report) ?? [out.report]).some((r) => r.marks.window_frame_m);
  let out = drawFacade(look, massing, options);
  if (out.report.triangles > BUILDING_TRIANGLES && framed(out)) out = drawFacade(look, massing, { ...options, noFrames: `with them the building would take ${out.report.triangles} triangles, over ${BUILDING_TRIANGLES}` });
  const { triangles } = out.report;
  if (triangles > BUILDING_TRIANGLES) throw new Error(`${look.key.map_id}: ${triangles} triangles, over the ${BUILDING_TRIANGLES} a building may have (PROVISIONAL): ${out.solids.map((s) => `${s.id} ${s.triangles.length}`).join(", ")}`);
  return out;
}

// Share the wall and street measurement with the modular kit. Its
// input can be a mapped setback, a cut passage or the outer shell.
function wallSurvey(massing, fit, P, toFrame, bottom, H, fail) {
  const n = P.length;
  const T = P.map((p, k) => unit(sub(P[(k + 1) % n], p)));
  const L = P.map((p, k) => Math.hypot(...sub(P[(k + 1) % n], p)));
  const N = T.map((t) => [-t[1], t[0]]); // inward (left of a counter-clockwise ring)
  const turn = P.map((p, k) => deg(Math.atan2(cross(T[(k + n - 1) % n], T[k]), dot(T[(k + n - 1) % n], T[k]))));
  const sharp = turn.map((t) => Math.abs(t) >= RUN_TURN_DEG);
  const S0 = [];
  L.reduce((s, l, k) => ((S0[k] = s), s + l), 0);
  const perimeter = L.reduce((a, b) => a + b, 0);
  // ---- runs, neighbours, party walls, street faces ----
  const runOf = new Array(n).fill(-1);
  const runs = [];
  const startAt = sharp.indexOf(true);
  const cyclic = startAt < 0;
  if (cyclic) runs.push(P.map((p, k) => k));
  else {
    for (let i = 0; i < n; i += 1) {
      const k = (startAt + i) % n;
      if (sharp[k]) runs.push([]);
      runs.at(-1).push(k);
    }
  }
  runs.forEach((edges, r) => edges.forEach((k) => (runOf[k] = r)));
  const runLength = runs.map((edges) => edges.reduce((s, k) => s + L[k], 0));
  const ccw = (ring) => (signedRingArea(ring) < 0 ? [...ring].reverse() : ring);
  // The outer wall alone gets bays. Inner walls follow the joined map
  // exactly, including when a different building stands in the courtyard.
  const courts = (fit.courtyards ?? []).map(ring => ccw(ring.map(toFrame)));
  const neighbours = massing.neighbours.map((nb, j) => {
    if (!Array.isArray(nb.outline) || nb.outline.length < 3 || !Number.isFinite(nb.top_m)) fail(`neighbours[${j}] is not { id, outline, top_m }`);
    return { id: nb.id, ring: ccw(nb.outline.map(toFrame)), courts: (nb.courtyards ?? []).map(ring => ccw(ring.map(toFrame))), up_to: nb.top_m - massing.base.elevation_m, from: Number.isFinite(nb.bottom_m) ? nb.bottom_m - massing.base.elevation_m : -Infinity, sibling: nb.sibling === true, before: nb.before === true };
  });
  // A neighbour beside heights z0 to z1: wholly under z0 or over z1, it is
  // no party wall there and hides no street there. Beside the building's
  // (or piece's) heights: beside at some height of it.
  const besideOver = (z0, z1) => (nb) => nb.up_to > z0 + 0.01 && nb.from < z1 - 0.01;
  const beside = besideOver(bottom, H);
  // A neighbour reaching into the outline deeper than a party wall: a data
  // conflict the build settles (rule b), never dressed over.
  const walls = [P, ...courts.map(r => [...r].reverse())];
  const edges = walls.flatMap(ring => ring.map((a, k) => [a, ring[(k + 1) % ring.length]]));
  for (const nb of neighbours) {
    // Siblings (other pieces of one building) overlap in plan by design.
    if (nb.sibling) continue;
    const common = intersect([walls], [[nb.ring, ...nb.courts.map(r => [...r].reverse())]]);
    let deepest = 0;
    // How deep: the farthest point of the common area's edges (sampled
    // every 0.1 m) from the nearest exterior or courtyard wall.
    for (const ring of common.flat()) {
      ring.forEach((a, i) => {
        const b = ring[(i + 1) % ring.length];
        const steps = Math.max(1, Math.ceil(Math.hypot(...sub(b, a)) / 0.1));
        for (let j = 0; j <= steps; j += 1) {
          const p = add(a, mul(sub(b, a), j / steps));
          deepest = Math.max(deepest, Math.min(...edges.map(([a, b]) => toSegment(p, a, b))));
        }
      });
    }
    if (deepest > PARTY_M + 1e-6) fail(`the neighbour ${nb.id} overlaps the outline ${r3(deepest)} m deep (${r3(areaOf(common))} m²; a party wall lies within ${PARTY_M} m): a data conflict between two mapped buildings (the build's rule b), not dressed`);
  }
  // Inside a neighbouring court the inner wall is a potential party
  // wall and blocks the view of streets on the other side of the shell.
  const neighbourWalls = neighbours.flatMap(nb => [nb, ...nb.courts.map(ring => ({ ...nb, ring }))]);
  const party = P.map(() => []);
  for (let k = 0; k < n; k += 1) {
    for (const nb of neighbourWalls.filter(beside)) {
      const m = nb.ring.length;
      for (let j = 0; j < m; j += 1) {
        const [a, b] = [nb.ring[j], nb.ring[(j + 1) % m]];
        const d = sub(b, a);
        if (Math.hypot(...d) < 1e-9) continue;
        if (Math.abs(cross(T[k], unit(d))) > Math.sin((PARTY_DEG * Math.PI) / 180)) continue;
        const sa = dot(sub(a, P[k]), T[k]);
        const sb = dot(sub(b, P[k]), T[k]);
        const [lo, hi] = [Math.max(0, Math.min(sa, sb)), Math.min(L[k], Math.max(sa, sb))];
        if (hi - lo < PARTY_MIN_M) continue;
        const off = (s) => {
          const t = (s - sa) / (sb - sa);
          return Math.abs(dot(sub(add(a, mul(d, t)), P[k]), N[k]));
        };
        if (off(lo) <= PARTY_M && off(hi) <= PARTY_M) party[k].push({ from: r3(lo), to: r3(hi), neighbour: nb.id, up_to_m: r3(nb.up_to), ...(Number.isFinite(nb.from) ? { from_m: r3(nb.from) } : {}), ...(nb.sibling ? { sibling: true } : {}) });
      }
    }
  }
  const partyShare = party.map((list, k) => list.reduce((s, p) => s + p.to - p.from, 0) / L[k]);
  const partyAt = party.flatMap((list, k) => list.map((p) => ({ from: S0[k] + p.from, to: S0[k] + p.to, up_to_m: p.up_to_m, from_m: p.from_m ?? -Infinity })));
  const hit = (p, dir, segments) => {
    let best = Infinity;
    for (const [a, b] of segments) {
      const e = sub(b, a);
      const den = cross(dir, e);
      if (Math.abs(den) < 1e-12) continue;
      const w = sub(a, p);
      const t = cross(w, e) / den;
      const s = cross(w, dir) / den;
      if (t > 1e-6 && s >= 0 && s <= 1) best = Math.min(best, t);
    }
    return best;
  };
  const segs = (ring) => ring.map((p, k) => [p, ring[(k + 1) % ring.length]]);
  const streetSegs = massing.streets.flatMap((st, j) => {
    if (!Array.isArray(st.line) || st.line.length < 2) fail(`streets[${j}] is not { id, line }`);
    const line = st.line.map(toFrame);
    return line.slice(1).map((q, i) => [line[i], q]);
  });
  // Each street segment's street id, to name the streets that make a street face.
  const streetSegIds = massing.streets.flatMap((st) => st.line.slice(1).map(() => st.id));
  // Which runs face a street (and the streets each faces) with these
  // neighbours' outlines able to hide it.
  const streetRuns = (outlineSegs, reach = STREET_M) => {
    const ids = runs.map(() => new Set());
    const run = runs.map((edges, r) => {
      let faced = 0;
      let total = 0;
      for (const k of edges) {
        const count = Math.max(1, Math.round(L[k] / STREET_STEP_M));
        const own = segs(P).filter((s, j) => j !== k);
        for (let i = 0; i < count; i += 1) {
          const p = add(P[k], mul(T[k], ((i + 0.5) * L[k]) / count));
          const out = mul(N[k], -1);
          const street = hit(p, out, streetSegs);
          const other = Math.min(hit(p, out, outlineSegs), hit(p, out, own));
          total += L[k] / count;
          if (street <= reach && street < other) {
            faced += L[k] / count;
            ids[r].add(streetSegIds[streetSegs.findIndex((seg) => hit(p, out, [seg]) === street)]);
          }
        }
      }
      return faced >= total / 2;
    });
    return { run, ids };
  };
  // The outlines that hide a street from a storey at heights z0 to z1: a
  // sibling (another piece of the same building) only beside those
  // heights, so a lower one hides none above its top (as the party filter
  // below closes windows per storey up to a neighbour's top); another
  // building at every height of this one it stands beside (a lot-line wall
  // above a lower neighbour keeps the side_walls pick).
  const hidingAt = (z0, z1) => neighbourWalls.filter((nb) => (nb.sibling ? besideOver(z0, z1)(nb) : beside(nb))).flatMap((nb) => segs(nb.ring));
  return { n, T, L, N, turn, sharp, S0, perimeter, runOf, runs, cyclic, runLength, courts, neighbours, beside, party, partyShare, partyAt, streetRuns, hidingAt };
}

export function streetFaces(massing, bottom, top, reach) {
  const { toFrame } = buildingFrame(massing.outline);
  const P = massing.outline.map(toFrame);
  const { party, streetRuns, hidingAt, runOf } = wallSurvey(massing, massing, P, toFrame, bottom, top, (detail) => {
    throw Error(massing.map_id + ": " + detail);
  });
  const barriers = hidingAt(bottom,top);
  // A deck can wrap around a slip. A walkway across the water on
  // the same pier is still beyond the first edge of the deck.
  for (const ring of massing.deck?.flat() ?? []) {
    const points = ring.map(toFrame);
    points.forEach((p, i) => barriers.push([p, points[(i + 1) % points.length]]));
  }
  const { run, ids } = streetRuns(barriers, reach);
  return P.map((_, k) => {
    const r=runOf[k];
    // Retain short exposed sections of otherwise shared walls. An
    // unobstructed ray to the street must have observed this run.
    const visible=run[r] || (party[k].length>0 && ids[r].size>0);
    return {kind:visible?"street":"side",party:party[k],streets:visible?[...ids[r]].sort():[]};
  });
}

// `noFrames`: why the building goes without window frames, or null.
function drawFacade(look, massing, { palette = PALETTE, frame = null, gable = null, groundAt = null, noFrames = null }) {
  const key = look.key.map_id;
  const fail = (message) => {
    throw new Error(`${key}: ${message}`);
  };
  const markOf = (value, what) => {
    const match = /^([a-z]+): \S/u.exec(typeof value === "string" ? value : "");
    if (!match || !MARKS.includes(match[1])) fail(`the massing's ${what} is not an evidence mark ("<mark>: <note>"): ${JSON.stringify(value)}`);
    return value;
  };
  if (massing.drawn !== undefined) fail("the massing's drawn is retired (pre-alpha): the generator reads the map's ring as the build reads it");
  for (const field of ["map_id", "snapshot", "outline", "base", "height", "levels", "members", "stands_on", "neighbours", "streets"]) if (!(field in massing)) fail(`the massing has no ${field} (docs/LOOKS.md)`);
  if (massing.map_id !== key) fail(`the look is for ${key}, the massing is ${massing.map_id}`);
  if (!Array.isArray(massing.members)) fail("the massing's members is not a list");
  if ((massing.courtyards?.length || look.fit.courtyards?.length) && (gable || massing.members.length)) fail("a courtyard requires a flat roof without building parts");
  if (gable && massing.members.length > 0) fail("a gable requires a single outline");
  if (massing.members.length > 0) return partsFacade(look, massing, { palette, groundAt, noFrames });
  const bottom = massing.bottom_m ?? 0;
  const peak = massing.height?.m;
  if (!(Number.isFinite(peak) && peak > 0)) fail(`the massing's height ${JSON.stringify(massing.height)} is not a positive number of metres`);
  // The cap includes a strip of wall for mesh closure. It still counts
  // toward the measured height available for the map's levels.
  const eave = gable ? peak - gable.rise_m : peak;
  const H = gable ? r4(eave - GABLE_SEAT_M) : peak;
  if (!(Number.isFinite(bottom) && bottom >= 0 && bottom < H)) fail(`the massing's bottom ${bottom} m is not from 0 up to its height ${H} m`);
  markOf(massing.height.ev, "height mark");
  if (!Number.isFinite(massing.base?.elevation_m)) fail("the massing's base elevation is not a number");
  markOf(massing.base.ev, "base mark");
  if (massing.levels !== null && !(Number.isInteger(massing.levels) && massing.levels > 0)) fail(`the massing's levels ${massing.levels} is not a whole number of storeys or null`);

  const fit = fitCheck({ key: look.key, fit: { ...look.fit, members: [] } }, { map_id: massing.map_id, snapshot: massing.snapshot, outline: massing.outline, courtyards: massing.courtyards, members: [], stands_on: massing.stands_on });
  if (!fit.fits) fail(`the look does not fit the map's outline: ${fit.failures.join("; ")}`);
  const plan = fit.outline;
  if (signedRingArea(plan) <= 0) fail("the look's fit record runs clockwise: record it counter-clockwise (fitRecord)");
  // The building's frame (e0's start, u along e0): its own, or, for a piece
  // of a building in parts, the building's, given by partsFacade, so every
  // piece is made in one frame and nothing is carried between frames.
  const { origin, u, v, toFrame } = frame ?? buildingFrame(plan);
  const P = plan.map(toFrame);
  const { n, T, L, N, turn, sharp, S0, perimeter, runOf, runs, cyclic, runLength, courts, neighbours, beside, party, partyShare, partyAt, streetRuns, hidingAt } = wallSurvey(massing, fit, P, toFrame, bottom, H, fail);
  const along = (p) => {
    let best = [Infinity, 0];
    for (let k = 0; k < n; k += 1) {
      const t = Math.max(0, Math.min(L[k], dot(sub(p, P[k]), T[k])));
      const d = Math.hypot(...sub(p, add(P[k], mul(T[k], t))));
      if (d < best[0]) best = [d, S0[k] + t];
    }
    return best[1];
  };
  // A perimeter position (any real) to [edge, metres along it].
  const onEdge = (pos) => {
    const s = ((pos % perimeter) + perimeter) % perimeter;
    for (let k = n - 1; k >= 0; k -= 1) if (s >= S0[k] - 1e-9) return [k, Math.max(0, s - S0[k])];
    return [0, s];
  };
  const seenBy = `seen: look ${look.written.model} ${look.written.date}`;
  const ruleBy = look.seen_faces.length ? "guess: dressed by rule from the seen faces" : "guess: dressed by rule with no faces seen";
  // A seen answer's evidence, per field, from the reader's provenance (one
  // place): asked again from a photo, inferred by a migration from the
  // look's own text, else seen by the look's model (carried, or never
  // migrated). A field the rule dressed takes the rule's line (ruled).
  const seenOf = (param, zone, field = "pick") => {
    const p = look.provenance.find((x) => x.part === look.part.id && x.param === param && x.zone === zone && x.field === field);
    if (p?.mark === "asked") return `seen: asked ${p.asked.model} ${p.asked.date} (${p.from})`;
    if (p?.mark === "inferred") return `inferred: ${p.from} of look ${look.written.model} ${look.written.date}, by ${p.by}`;
    // Aerial evidence can establish the roof without a visible facade.
    // The roofline pick describes the top of the wall, not the roof plane.
    if (!look.seen_faces.length && !["roof_material", "roof_colour", "roof_shape", "ridge_axis", "rooftop_features"].includes(param)) return ruleBy;
    return seenBy;
  };
  const marks = {};
  const mark = (name, value, ev) => {
    marks[name] = { value: r4(value), ev };
    return value;
  };
  const listed = [];
  mark("height_m", peak, massing.height.ev);
  if (gable) mark("gable_seat_m", GABLE_SEAT_M, "guess: top wall included in the roof cap to keep the solid closed at its lowest eave");
  mark("base_elevation_m", massing.base.elevation_m, massing.base.ev);
  mark("run_turn_deg", RUN_TURN_DEG, "guess: edges turning less than this make one face (design section 3)");
  mark("party_m", PARTY_M, "guess: a neighbour's wall this close is a party wall (design section 3)");
  mark("party_deg", PARTY_DEG, "guess: a party wall's walls run within this of parallel (design section 3)");
  mark("party_min_m", PARTY_MIN_M, "guess: a party wall is at least this long (design section 3)");
  mark("street_m", STREET_M, "guess: a street centre line this near faces the run (design section 3)");
  mark("levels_storey_range_m", LEVELS_STOREY_M[1] - LEVELS_STOREY_M[0], `guess: a storey from the map's levels is used between ${LEVELS_STOREY_M[0]} and ${LEVELS_STOREY_M[1]} m`);
  mark("closed_inset_m", CLOSED_INSET_M, "guess: the core's inset behind a plain wall");
  const ruled = {};
  try {
    look = byRule(look, palette, listed, ruled);
  } catch (error) {
    fail(error.message);
  }
  const honoured = [];
  const notDrawn = [...look.not_drawn];
  const picks = look.picks;
  const first = (id) => picks[id][0];
  const special = (value) => value === "cannot_tell";
  const why = (param) => `the photos do not show it: ${INSTEAD[param] ?? "nothing is drawn"}`;
  const say = (param, value, drawn, reason, zone = null) => {
    const at = zone ? { param, zone, value } : { param, value };
    if (drawn && !special(value)) honoured.push({ ...at, ev: ruled[zone ? `${param}.${zone}` : param] ?? seenOf(param, zone) });
    else notDrawn.push({ ...at, reason: special(value) ? why(param, value, zone) : reason });
  };

  const seen = new Set(look.seen_faces);

  // ---- storeys and zones ----
  const familyPick = first("family");
  const family = FAMILY[familyPick] ?? GENERIC;
  const familyEv = FAMILY[familyPick] ? `guess: family ${familyPick} default` : "guess: no family picked: the generic default";
  let storey = family.storey_m;
  let storeyEv = familyEv;
  let knownLevels = false;
  // Low eaves can cut across the upper storey. Fit two compact rows
  // only when the mapped floors are plausible over the full height.
  const compact = gable && massing.levels === 2 && !look.tall_ground_storey &&
    !massing.height.ev.startsWith("guess") && peak / 2 >= LEVELS_STOREY_M[0] && peak / 2 <= LEVELS_STOREY_M[1];
  const minRow = compact ? 2 : LEVELS_STOREY_M[0];
  if (massing.levels !== null) {
    const fromLevels = (massing.levels_over_m ?? eave) / massing.levels;
    if (fromLevels >= minRow && fromLevels <= LEVELS_STOREY_M[1]) {
      if (fromLevels < LEVELS_STOREY_M[0]) listed.push({ what: "levels", reason: "two mapped storeys under a low roof: window rows estimated from the eave height" });
      storey = fromLevels;
      knownLevels = !massing.height.ev.startsWith("guess:");
      storeyEv = `${massing.height.ev.startsWith("guess") ? "guess" : "inferred"}: the measured height over the map's ${massing.levels} levels`;
    } else listed.push({ what: "levels", reason: `the map's ${massing.levels} levels give ${r3(fromLevels)} m storeys on the ${r3(eave)} m box, outside ${minRow} to ${LEVELS_STOREY_M[1]} m: the family's ${storey} m is used` });
  }
  mark("storey_m", storey, storeyEv);
  const baseKind = first("base_height");
  // A piece standing on another (bottom over 0) has no base zone.
  // One member's pieces share its storey grid: from the member's bottom to
  // its top (massing.grid_from_m, grid_top_m), clipped to this piece.
  const gridFrom = massing.grid_from_m ?? bottom;
  const gridTop = massing.grid_top_m ?? H;
  const atTop = H >= gridTop - 1e-9;
  // The base's storeys (readLook: multi_storey's count, 1 for one_storey, 0
  // for none); a count the look does not give is refused, never guessed.
  const baseN = gridFrom > 0 ? 0 : look.base_storeys;
  if (!Number.isInteger(baseN) || baseN < 0) fail(`base_height ${baseKind} gives no storey count (${baseN}): the look reader gives one for every seen or ruled base`);
  // A base's ground row is tall or not (readLook: true or false wherever
  // there is a base); anything else is refused, never guessed.
  const tall = baseN > 0 ? look.tall_ground_storey : false;
  if (typeof tall !== "boolean") fail(`base_height ${baseKind} gives no tall_ground_storey answer (${tall}): the look reader gives one for every seen or ruled base`);
  // The default 1.3 + 0.75 minimum would erase the second mapped floor.
  // Only adjust an ordinary ground row on a full two-floor grid.
  const keepBoth = knownLevels && massing.levels === 2 && baseN === 1 && !tall &&
    gridTop - gridFrom >= (1 + BASE_REST_STOREYS) * storey &&
    gridTop - gridFrom < (GROUND_ROW_STOREYS + BASE_REST_STOREYS) * storey;
  const groundStoreys = tall ? TALL_GROUND_ROW_STOREYS : keepBoth ? 1 : GROUND_ROW_STOREYS;
  if (baseN > 0) {
    mark("base_storeys", baseN, ruled.base_height ?? seenOf("base_height", null, "storeys" in look.part.answers.base_height ? "storeys" : "pick"));
    mark("tall_ground_storey", tall ? 1 : 0, ruled.tall_ground_storey ?? ruled.base_height ?? seenOf("base_height", null, "tall_ground_storey")); // marks are numbers: 1 yes, 0 no
    mark("base_storey_m", groundStoreys * storey, keepBoth ? storeyEv : tall ? `guess: the base's tall ground storey ${TALL_GROUND_ROW_STOREYS} storeys high (PHP-334)` : `guess: the base's ground row ${GROUND_ROW_STOREYS} storeys high (design section 2)`);
  }
  mark("base_rest_storeys", BASE_REST_STOREYS, "guess: a lower box is drawn whole as its base");
  // The base is the ground row and baseN - 1 storeys of the grid, laid out
  // as every storey is; the rest is the body, its last storey the top when
  // there are two or more. A box too low for the ground row and 0.75 of a
  // storey is one base row; one too low for the whole base and 0.75 of a
  // storey has every storey drawn as the base (both listed).
  const grid = [];
  let z = gridFrom;
  const ground = groundStoreys * storey;
  const baseName = baseN === 1 ? baseKind : `${baseN}-storey ${baseKind}`;
  if (baseN > 0 && gridTop - gridFrom - ground < BASE_REST_STOREYS * storey) {
    listed.push({ what: "base_height", reason: `the ${r3(gridTop - gridFrom)} m box is too low for a ${baseName} base's ${tall ? "tall ground storey" : "ground row"} (${r3(ground)} m) and ${BASE_REST_STOREYS} of a storey above it: drawn whole as the base` });
    grid.push({ zone: "base", ground: true, z: [z, (z = gridTop)] });
  } else {
    if (baseN > 0) grid.push({ zone: "base", ground: true, z: [z, (z += ground)] });
    const allBase = baseN > 1 && gridTop - gridFrom - ground - (baseN - 1) * storey < BASE_REST_STOREYS * storey;
    if (allBase) listed.push({ what: "base_height", reason: `the ${r3(gridTop - gridFrom)} m box is too low for a ${baseName} base${tall ? " on a tall ground storey" : ""} (${r3(ground + (baseN - 1) * storey)} m) and ${BASE_REST_STOREYS} of a storey above it: every storey is drawn as the base` });
    const rest = gridTop - z;
    if (rest > 1e-9) {
      const count = Math.max(1, Math.round(rest / storey));
      for (let k = 0; k < count; k += 1) grid.push({ zone: allBase || k < baseN - 1 ? "base" : "body", ground: false, z: [z, k === count - 1 ? gridTop : (z += storey)] });
      if (count - Math.max(0, baseN - 1) >= 2 && !allBase) grid.at(-1).zone = "top";
    }
  }
  grid.at(-1).z[1] = gridTop;
  const storeys = grid.filter((g) => g.z[1] > bottom + 1e-9 && g.z[0] < H - 1e-9).map((g) => ({ zone: g.zone, ground: g.ground, full: g.z, z: [Math.max(g.z[0], bottom), Math.min(g.z[1], H)] }));
  const zones = new Set(storeys.map((s) => s.zone));

  // ---- which runs face a street ----
  // One answer, per storey; everything else is read from it. A run is a
  // street run (its faces street faces, their streets named, in the
  // report's runs, faces and counts) when any storey of it faces a street:
  // a face that shows a street at some height is drawn and reported as a
  // street face there. The cornice goes where the top storey faces one (it
  // stands at the top), the ground frontage where a base storey does (it is
  // the base's). A face's party kind stays over its whole height (PHP-302).
  const streetAt = storeys.map((s) => streetRuns(hidingAt(...s.z)));
  const streetRun = runs.map((edges, r) => streetAt.some((at) => at.run[r]));
  const streetIdsOfRun = runs.map((edges, r) => new Set(streetAt.flatMap((at) => (at.run[r] ? [...at.ids[r]] : []))));
  const kindOf = P.map((p, k) => (partyShare[k] >= 0.5 ? "party" : streetRun[runOf[k]] ? "street" : "side"));
  // Edge k is a street face at storey i: not party, its run facing a street there.
  const streetFaceAt = (k, i) => kindOf[k] !== "party" && streetAt[i].run[runOf[k]];
  const topStorey = storeys.length - 1;
  const topStreetRuns = streetAt[topStorey].run.some(Boolean);
  const topStreetFaces = P.filter((p, k) => streetFaceAt(k, topStorey)).length;
  const baseStreetFaces = storeys.some((s, i) => s.ground && P.some((p, k) => streetFaceAt(k, i)));

  // ---- the picks that shape the geometry ----
  // The window arrangement is the zone's (catalogue 1.2: answered per zone,
  // base, body and top, like the wall): each storey takes its zone's. The
  // body's is the one window_shape, panes and frame_colour are judged on.
  const shapePick = first("window_shape");
  const shape = SHAPES[shapePick] ? shapePick : "upright";
  const [sillF, headF] = SHAPES[shape];
  const reliefPick = first("relief");
  const reliefKind = RELIEF[reliefPick] ? reliefPick : "flat";
  const Z = Object.fromEntries(["base", "body", "top"].map((zone) => {
    const a = picks.window_arrangement[zone][0];
    const relief = RELIEF[reliefKind];
    const depth = a === "curtain_wall" ? CURTAIN[reliefKind] : a === "vertical_strips" ? { ...relief, ring: relief.d - STRIP_SPANDREL_BACK_M } : relief;
    return [zone, { arrangement: a, arranged: ARRANGED.includes(a), depth, bay: a === "curtain_wall" ? CURTAIN_BAY_M : family.bay_m }];
  }));
  const arrangement = Z.body.arrangement;
  const drawnArrangements = new Set([...zones].map((zone) => Z[zone].arrangement));
  const glassLook = first("glass_look");
  const glass = palette.glass[glassLook] ?? palette.default;
  const framePick = first("frame_colour");
  const panes = first("window_panes");
  const paneFrame = ["light", "dark"].includes(framePick) ? palette.frame[framePick] : null;
  const paneReason = !zones.has("body") ? "no body zone is drawn"
    : panes === "sash" && arrangement !== "punched" ? "a sash needs punched body windows"
    : panes === "paired" && !["punched", "grid_infill"].includes(arrangement) ? "paired panes need punched or grid-infill body windows"
    : !palette.glass[glassLook] ? "no glass swatch for the pane division"
    : framePick === "coloured" ? "no hue given for the frame"
    : !paneFrame ? "no light or dark frame swatch for the pane division" : null;
  let sashDrawn = false, pairedDrawn = false, framesDrawn = false;
  // The arrangements with frame geometry in the frame colour: mullions
  // (ribbon, curtain wall) and set-back spandrels (vertical strips).
  const mullioned = drawnArrangements.has("ribbon") || drawnArrangements.has("curtain_wall") || drawnArrangements.has("vertical_strips");
  const frameSwatch = mullioned ? (palette.frame[framePick] ?? null) : null;
  const sideWalls = first("side_walls");
  const frontagePicks = picks.ground_frontage.filter((value) => !look.placedDoors?.has(value));
  const frontage = zones.has("base") ? (["large_glazing", "ordinary_windows", "blank_wall"].find((id) => frontagePicks.includes(id)) ?? null) : null;
  const roofline = first("roofline");
  const ledge = LEDGES[roofline] ?? null;
  // The faces a ledge runs along at the top storey: the street faces (a
  // cornice) or every non-party face (an eave).
  const ledgeOn = (k) => (ledge.on === "street" ? streetFaceAt(k, topStorey) : kindOf[k] !== "party");
  // A piece under the top of its member (another piece of it stands on it) has no roofline of its own.
  const cornice = ledge !== null && P.some((p, k) => ledgeOn(k)) && atTop;
  const topMin = roofline === "plain_parapet" && atTop ? PARAPET_M : cornice ? ledge.h + 0.06 : 0;
  if (roofline === "plain_parapet") mark("parapet_m", PARAPET_M, "guess: a coping band (design section 2)");
  if (cornice && ledge.name === "cornice") {
    mark("cornice_out_m", CORNICE_OUT_M, "guess: a cornice ledge's reach (design section 2)");
    mark("cornice_m", CORNICE_M, "guess: a cornice's height (design section 2)");
  }
  if (cornice && ledge.name === "eave") {
    mark("eave_out_m", EAVE_OUT_M, "guess: an overhanging eave's reach (PHP-331)");
    mark("eave_m", EAVE_M, "guess: an overhanging eave's thickness (PHP-331)");
  }
  // The body's under the plain names; a drawn zone arranged otherwise under
  // its zone's (base_bay_m, top_glass_depth_m, ...).
  for (const zone of ["body", "base", "top"]) {
    if (zone !== "body" && (!zones.has(zone) || Z[zone].arrangement === arrangement)) continue;
    const pre = zone === "body" ? "" : `${zone}_`;
    const { depth } = Z[zone];
    mark(`${pre}bay_m`, Z[zone].bay, Z[zone].arrangement === "curtain_wall" ? "guess: curtain-wall mullion spacing" : familyEv);
    mark(`${pre}glass_depth_m`, depth.d, `guess: relief ${reliefKind}'s glass depth (design section 2)`);
    mark(`${pre}ring_set_back_m`, depth.ring, `guess: relief ${reliefKind}'s spandrel set-back`);
    mark(`${pre}pier_set_back_m`, depth.pier, `guess: relief ${reliefKind}'s pier set-back`);
  }
  mark("corner_margin_m", CORNER_M, "guess: half a pier at a corner (design section 3), more where the strip's inner corner needs it");
  mark("set_back_m", SET_BACK_M, "guess: so two members never share a plane");
  if ([...drawnArrangements, arrangement].some((a) => ARRANGED.includes(a) && a !== "curtain_wall")) {
    mark("sill_of_storey", sillF, SHAPES[shapePick] ? `guess: window_shape ${shape}'s sill` : "guess: upright proportions where the shape is not drawn");
    mark("head_of_storey", headF, SHAPES[shapePick] ? `guess: window_shape ${shape}'s head` : "guess: upright proportions where the shape is not drawn");
  }
  const uses = (a) => drawnArrangements.has(a) || arrangement === a;
  if (uses("punched")) mark("window_of_bay", shape === "wide" ? 0.62 : 0.5, `guess: a punched window's share of its bay (${shape}${shape === "upright" ? ", and no wider than 0.9 of its height" : ""})`);
  if (uses("vertical_strips")) {
    mark("strip_pier_m", STRIP_PIER_M, "guess: a vertical strip's full-height pier (PHP-331)");
    mark("strip_spandrel_back_m", STRIP_SPANDREL_BACK_M, "guess: a strip's spandrel stands this far in front of the glass (PHP-331)");
  }
  if (uses("grid_infill")) mark("grid_pier_m", GRID_PIER_M, "guess: a framed grid's pier, under half a window");
  if (uses("curtain_wall")) {
    mark("mullion_m", MULLION_M, "guess: a curtain wall's mullion width");
    mark("transom_m", 2 * TRANSOM_M, "guess: a curtain wall's transom at each storey line");
  }
  if (uses("ribbon")) {
    mark("ribbon_mullion_bay_m", CURTAIN_BAY_M, "guess: a ribbon's mullion spacing");
    mark("ribbon_mullion_m", RIBBON_MULLION_M, "guess: a ribbon's mullion width");
    mark("ribbon_mullion_depth_m", MULLION_DEPTH_M, "guess: a ribbon's mullions stand in front of the glass");
  }
  if (frontage === "large_glazing") {
    mark("glazing_bay_m", GLAZING.bay_m, "guess: base glazing piers every 6 m (design section 2)");
    mark("glazing_pier_m", GLAZING.pier_m, "guess: a base glazing pier's width");
    mark("glazing_sill_m", GLAZING.sill_m, "guess: base glazing from 0.3 m (design section 2)");
    mark("glazing_head_of_storey", GLAZING.head, "guess: base glazing to 0.8 of the storey (design section 2)");
    mark("glazing_depth_m", GLAZING.d, "guess: base glazing 0.3 m back (design section 2)");
  }
  mark("min_window_m", MIN_WINDOW_M, "guess: a window narrower or lower than this is not drawn");

  // ---- bays per run ----
  // The margin at a run's end vertex k for a strip reaching D deep: past
  // the strip's inner corner (D cot(a / 2), a the interior angle) by a pier.
  const margin = (k, d) => {
    const D = d + SET_BACK_M;
    const interior = ((180 - turn[k]) * Math.PI) / 180;
    const corner = D * Math.abs(1 / Math.tan(interior / 2));
    return Math.max(Math.abs(turn[k]) > SHARP_TURN_DEG ? SHARP_CORNER_M : CORNER_M, corner + CORNER_PIER_M, D + 0.1);
  };
  // The openings of run r in a layout: [{ from, to (metres along the run), kind }].
  const bays = (r, layout, vertical, zone) => {
    const { arrangement, depth, bay } = Z[zone];
    const d = vertical === "glazing" ? GLAZING.d : depth.d;
    const edges = runs[r];
    const [a, b] = cyclic ? [0, runLength[r]] : [margin(edges[0], d), runLength[r] - margin((edges.at(-1) + 1) % n, d)];
    const usable = b - a;
    if (usable <= MIN_WINDOW_M) return [];
    const list = [];
    const cut = (width, w, kind) => {
      const count = Math.max(1, Math.round(usable / width));
      const each = usable / count;
      for (let i = 0; i < count; i += 1) {
        const mid = a + (i + 0.5) * each;
        const ww = w(each);
        if (ww >= MIN_WINDOW_M) list.push({ from: mid - ww / 2, to: mid + ww / 2, kind });
      }
    };
    if (layout === "glazing") cut(GLAZING.bay_m, (e) => e - GLAZING.pier_m, "pier");
    else if (arrangement === "punched") cut(bay, (e) => (shape === "upright" ? Math.min(0.5 * e, 0.9 * (headF - sillF) * storey) : shape === "wide" ? 0.62 * e : 0.5 * e), "pier");
    else if (arrangement === "grid_infill") cut(bay, (e) => e - GRID_PIER_M, "pier");
    else if (arrangement === "vertical_strips") cut(bay, (e) => e - STRIP_PIER_M, "pier");
    else if (arrangement === "curtain_wall") cut(bay, (e) => e - MULLION_M, "mullion");
    else if (arrangement === "ribbon") cut(CURTAIN_BAY_M, (e) => e - RIBBON_MULLION_M, "mullion");
    return list;
  };
  // The vertical band of a storey's windows in a layout, or null.
  const band = (s, layout, last) => {
    const { arrangement } = Z[s.zone];
    // From the member's whole storey, clipped to this piece's part of it.
    const [z0, z1] = s.full;
    const h = z1 - z0;
    let [lo, hi] = layout === "glazing" ? [z0 + GLAZING.sill_m, z0 + GLAZING.head * h] : arrangement === "curtain_wall" ? [z0 + TRANSOM_M, z1 - TRANSOM_M] : [z0 + sillF * h, z0 + headF * h];
    lo = Math.max(lo, s.z[0] + 0.06);
    hi = Math.min(hi, s.z[1] - 0.06);
    if (last) hi = Math.min(hi, s.z[1] - Math.max(topMin, 0.06));
    return hi - lo >= MIN_WINDOW_M ? [lo, hi] : null;
  };
  const layoutOf = (s, street) => {
    if (s.ground && street) return frontage === "large_glazing" ? "glazing" : frontage === "ordinary_windows" && Z[s.zone].arranged ? "body" : null;
    if (!Z[s.zone].arranged) return null;
    if (street) return "body";
    return sideWalls === "blank" ? null : sideWalls === "some_windows" ? "half" : "body";
  };
  const overlaps = (a0, a1, b0, b1) => [-perimeter, 0, perimeter].some((shift) => a0 < b1 + shift && b0 + shift < a1);
  // One closed door of each requested kind. Reserve the wider bay first.
  // A photographed edge is evidence of visibility, not a measured door position.
  // Metres above the shell foot. Sample along the actual plan (even when
  // a bay crosses a map vertex). Keep small terrain noise out of the mesh.
  const grade = (from, to) => {
    if (!groundAt || bottom !== 0) return 0;
    const count = Math.ceil((to - from) / 0.5);
    let high = 0;
    for (let j = 0; j <= count; j++) {
      const [k, distance] = onEdge(from + (to - from) * j / count);
      const point = add(plan[k], mul(sub(plan[(k + 1) % n], plan[k]), distance / L[k]));
      high = Math.max(high, groundAt(...point));
    }
    return high > 0.05 ? r4(high) : 0;
  };
  const doors = [];
  const doorKinds = ["vehicle_entry", "service_doors"];
  const clearHeight = storeys[0].z[1] - (storeys.length === 1 && cornice ? ledge.h : 0) - 0.1;
  if (bottom === 0 && frontagePicks.some((p) => doorKinds.includes(p))) {
    const free = [];
    const obstacles = hidingAt(0, storeys[0].z[1]);
    // A straight wall can contain several short map edges. Limit the
    // accumulated bend across a flat shutter to under 1 cm at either jamb.
    const walls = [];
    for (const edges of runs) {
      let bend = 0;
      for (const k of edges) {
        if (k === edges[0] || bend + Math.abs(turn[k]) > 0.25) {
          walls.push([]);
          bend = 0;
        } else bend += Math.abs(turn[k]);
        walls.at(-1).push(k);
      }
    }
    for (const wall of walls) {
      const k = wall[0];
      const score = (wall.some((e) => seen.has(e)) ? 2 : 0) + (streetAt[0].run[runOf[k]] ? 1 : 0);
      const cuts = [];
      let length = 0;
      for (const e of wall) {
        for (const p of party[e]) if (p.up_to_m > 0 && (p.from_m ?? 0) < storeys[0].z[1]) cuts.push([length + p.from, length + p.to]);
        for (const [a, b] of obstacles) {
          const cut = capsuleSpan(P[e], T[e], a, b, 0.2);
          if (cut && cut[1] > 0 && cut[0] < L[e]) cuts.push([length + Math.max(0, cut[0]), length + Math.min(L[e], cut[1])]);
        }
        length += L[e];
      }
      let start = 0;
      for (const [lo, hi] of [...cuts.sort((a, b) => a[0] - b[0]), [length, length]]) {
        // Leave 14 cm at an exposed corner, beyond the 10 cm trim.
        const a = start + (start === 0 ? 0.14 : 0.2);
        const b = lo - (lo === length ? 0.14 : 0.2);
        if (b - a >= 0.8) free.push({ k, score, a, b });
        start = Math.max(start, hi);
      }
    }
    for (const kind of doorKinds.filter((p) => frontagePicks.includes(p))) {
      const garage = kind === "vehicle_entry";
      const maxHeight = garage ? 3.2 : 2.2;
      if (clearHeight < (garage ? 2 : 1.85)) continue;
      const candidates = free.filter(({ a, b }) => b - a + 1e-9 >= (garage ? 2.4 : 0.8))
        .sort((p, q) => q.score - p.score || (q.b - q.a) - (p.b - p.a));
      for (const span of candidates) {
        const { k, a, b } = span;
        // Shift a shutter just enough to leave a service door beside it.
        const reserve = garage && frontagePicks.includes("service_doors") && b - a >= 3.4 ? Math.min(1.3, b - a - 2.4) : 0;
        const width = Math.min(b - a - reserve, garage ? 3.6 : 1.1);
        const from = Math.max(a + reserve, (a + b - width) / 2);
        const to = from + width;
        const [edge, centre] = onEdge(S0[k] + (from + to) / 2);
        const lift = grade(S0[k] + from, S0[k] + to);
        const height = Math.min(clearHeight - lift, maxHeight);
        if (height < (garage ? 2 : 1.85)) {
          listed.push({ what: kind, reason: `e${edge}: insufficient clearance above local ground at ${lift} m` });
          continue;
        }
        if (lift) mark(kind + "_lift_m", lift, "measured: terrain at the estimated door");
        doors.push({ kind, k: edge, from: centre - width / 2, to: centre + width / 2, height, lift });
        free.splice(free.indexOf(span), 1, { ...span, b: from - 0.2 }, { ...span, a: to + 0.2 });
        const ev = "guess: exposed ground-floor bay, preferring seen and street faces";
        mark(kind + "_edge", edge, ev);
        mark(kind + "_centre_m", centre, ev);
        mark(kind + "_width_m", width, ev);
        mark(kind + "_height_m", height, ev);
        break;
      }
    }
  }
  const plan2 = storeys.map((s, i) => {
    const vertical = s.ground && frontage === "large_glazing" ? "glazing" : "body";
    const b = band(s, vertical, i === storeys.length - 1);
    const perRun = runs.map((edges, r) => {
      if (!b) return [];
      const layout = layoutOf(s, streetAt[i].run[r]);
      if (!layout) return [];
      let list = bays(r, layout === "half" ? "body" : layout, vertical, s.zone);
      if (layout === "half") list = list.filter((x, j) => j % 2 === 0);
      // Party: closed where a neighbour stands against it at this storey.
      const start = S0[edges[0]];
      if (i === 0) list = list.filter((o) => !doors.some(({ k, from, to }) => overlaps(start + o.from, start + o.to, S0[k] + from - 0.1, S0[k] + to + 0.1)));
      if (groundAt && b && i === 0 && vertical === "glazing" && streetAt[i].run[r]) {
        list = list.flatMap((o) => {
          const lift = grade(start + o.from, start + o.to);
          if (!lift) return [o];
          if (b[1] - b[0] - lift < MIN_WINDOW_M) {
            listed.push({ what: "windows", reason: `run ${r} at ${r3(o.from)} m: no storefront fits above local ground at ${lift} m` });
            return [];
          }
          return [{ ...o, lift }];
        });
      }
      return list.filter((o) => !partyAt.some((pt) => pt.up_to_m > s.z[0] && pt.from_m < s.z[1] && overlaps(start + o.from, start + o.to, pt.from, pt.to)));
    });
    return { ...s, vertical, band: b, runs: perRun };
  });
  // Storeys drawn alike are one tier: the same wall swatch (zones of one
  // wall, a top the same as the body, are one tier), the same vertical and
  // the same openings. A tier's zone is its first storey's.
  const tiers = [];
  plan2.forEach((s, i) => {
    const sig = JSON.stringify([look.walls[s.zone].swatch, Z[s.zone].arrangement, s.vertical, s.runs.map((list) => list.map((o) => [r4(o.from), r4(o.to)])), Boolean(s.band) && s.runs.some((l) => l.length)]);
    if (tiers.length && tiers.at(-1).sig === sig) tiers.at(-1).storeys.push(i);
    else tiers.push({ sig, zone: s.zone, vertical: s.vertical, storeys: [i] });
  });

  // Separate windows get a frame round their glass, in every zone: two cuts
  // a row round the core and two bars a column. A band of glass has its
  // mullions instead, a storefront its piers.
  const canFrame = (tier) => tier.vertical !== "glazing" && ["punched", "grid_infill"].includes(Z[tier.zone].arrangement) && Boolean(paneFrame && palette.glass[glassLook]);

  // ---- geometry ----
  const offPoint = (k, s, o) => add(add(P[k], mul(T[k], s)), mul(N[k], o));
  const join = (k, p, q) => {
    const j = (k + n - 1) % n;
    const A = add(P[k], mul(N[j], p));
    const B = add(P[k], mul(N[k], q));
    const c = cross(T[j], T[k]);
    if (Math.abs(c) < 1e-9) {
      if (Math.abs(p - q) > 1e-12) fail(`at vertex ${k} (a straight vertex) two depths meet (${p}, ${q}): this generator cannot step there`);
      return B;
    }
    return add(A, mul(T[j], cross(sub(B, A), T[k]) / c));
  };
  const loop = (offsetOf) => P.map((p, k) => join(k, offsetOf((k + n - 1) % n), offsetOf(k)));
  // The outline simplified for the rings and the core (RING_SIMPLIFY_M):
  // the kept vertices, a soft one dropped where the chord past it stays on
  // or inside the outline and within the tolerance of it.
  const keep = (() => {
    const first = sharp.indexOf(true) >= 0 ? sharp.indexOf(true) : 0;
    const order = Array.from({ length: n }, (_, i) => (first + i) % n);
    const kept = [order[0]];
    let i = 0;
    while (i < n) {
      let best = i + 1;
      for (let j = i + 2; j <= n; j += 1) {
        const A = P[order[i]];
        const d = sub(P[order[j % n]], A);
        const l = Math.hypot(...d);
        let ok = l > 1e-9;
        for (let k = i + 1; k < j && ok; k += 1) {
          if (sharp[order[k]]) ok = false;
          else {
            const c = cross(d, sub(P[order[k]], A)) / l;
            if (c > 1e-9 || -c > RING_SIMPLIFY_M) ok = false;
          }
        }
        if (!ok) break;
        best = j;
      }
      i = best;
      if (i < n) kept.push(order[i]);
    }
    return kept.sort((a, b) => a - b);
  })();
  // About what the frames cost: the rings follow `keep`.
  const frameTriangles = tiers.filter(canFrame).reduce((sum, { storeys: rows }) => sum + 4 * rows.length * keep.length + 24 * plan2[rows[0]].runs.flat().length, 0);
  const framesLeftOut = frameTriangles === 0 ? null : noFrames ?? (frameTriangles > WINDOW_FRAME_TRIANGLES ? `they would take ${frameTriangles} triangles, over ${WINDOW_FRAME_TRIANGLES}` : null);
  const framed = (tier) => !framesLeftOut && canFrame(tier);
  if (framesLeftOut) listed.push({ what: "window frames", reason: `left out: ${framesLeftOut}` });
  mark("ring_simplify_m", RING_SIMPLIFY_M, "guess: the frame's rings and the core follow the outline within this along runs of short facets, never outside it");
  const simplified = keep.length < n;
  // A loop of the kept vertices, each chord offset as the edge it starts.
  const loopOn = (offsetOf) => {
    const m = keep.length;
    const pts = keep.map((k, x) => {
      const prev = keep[(x + m - 1) % m];
      const next = keep[(x + 1) % m];
      const [t0, t1] = [unit(sub(P[k], P[prev])), unit(sub(P[next], P[k]))];
      const [n0, n1] = [[-t0[1], t0[0]], [-t1[1], t1[0]]];
      const A = add(P[k], mul(n0, offsetOf(prev)));
      const B = add(P[k], mul(n1, offsetOf(k)));
      const c = cross(t0, t1);
      return Math.abs(c) < 1e-9 ? B : add(A, mul(t0, cross(sub(B, A), t1) / c));
    });
    return { points: pts, tags: [...keep] };
  };
  const ringLoop = (offsetOf) => (simplified ? loopOn(offsetOf) : { points: loop(offsetOf), tags: P.map((p, k) => k) });
  const checkRing = (ring, what) => {
    const trouble = ringTrouble(ring);
    if (trouble) fail(`${what} is not a simple ring: ${trouble} (the outline is too narrow or too sharp there for the depth)`);
  };
  const wallOf = (zone) => look.walls[zone].swatch;
  // The roof's swatch (catalogue 1.3): the look part's, readLook's
  // resolution of roof_material and roof_colour (roof_default when not seen).
  const drawnShape = gable ? gable.shape ?? "gabled" : "flat";
  const conflict = roofConflict(drawnShape, look.roof.material);
  const roof = conflict ? palette.roof_default : look.roof.swatch;
  const flatFinish = roofConflict("flat", look.roof.material) ? palette.roof_default : look.roof.swatch;
  const solids = [];
  let roofSurface;
  let total = 0;
  // Each tier's heights, its openings per run and its core's insets. A run
  // whose glass depth would close the core (a fin narrower than twice the
  // depth with windows on both sides) loses its windows in that tier,
  // listed.
  // A run against a sibling piece of the same building: a plain wall there
  // (and the cornice's) stands SET_BACK_M in, so two pieces' roofs and walls
  // in one plane never meet edge to edge (their corners, rounded in two
  // frames, would overlap by a hair).
  const sibRun = runs.map((edges) => edges.some((k) => party[k].some((x) => x.sibling)));
  const insetsOf = (perRun, d) => {
    const open = perRun.some((list) => list.length > 0);
    return (k) => (!open ? (sibRun[runOf[k]] ? SET_BACK_M : 0) : perRun[runOf[k]].length > 0 ? d : CLOSED_INSET_M);
  };
  for (const tier of tiers) {
    const ss = tier.storeys.map((i) => plan2[i]);
    tier.z = [ss[0].z[0], ss.at(-1).z[1]];
    tier.bands = ss.map((s) => s.band).filter(Boolean);
    tier.d = tier.vertical === "glazing" ? GLAZING.d : Z[tier.zone].depth.d;
    tier.perRun = ss[0].runs.map((list) => [...list]);
    const relief = tier.vertical === "glazing" ? GLAZING : Z[tier.zone].depth;
    const cleanAt = (offset) => {
      const loop = ringLoop(offset);
      return cleaned(loop.points, loop.tags);
    };
    const cutsCourt = (ring) => courts.some((court) => !insideShell(ring, court));
    // The tier's frame ring and its core behind the glass: null where the
    // openings of tier.perRun leave no room for the two.
    const fitted = () => {
      const runOpen = tier.perRun.map((list) => list.length > 0);
      const insetOf = insetsOf(tier.perRun, tier.d);
      const inner = cleanAt(insetOf);
      if (ringTrouble(inner.points) || cutsCourt(inner.points)) return null;
      const core = merged(inner);
      if (!runOpen.some(Boolean)) return { insetOf, core };
      // Against a sibling every member stands at least SET_BACK_M in.
      const ringOff = (k) => (runOpen[runOf[k]] ? Math.max(relief.ring, sibRun[runOf[k]] ? SET_BACK_M : 0) : sibRun[runOf[k]] ? 2 * SET_BACK_M : SET_BACK_M);
      const ring = cleanAt(ringOff);
      if (ringTrouble(ring.points)) return null;
      const conflicts = cutEdges(core, ring.points);
      if (!conflicts.length) return { insetOf, core, ring, ringOff };
      // A short step can leave the closed wall beyond a recessed spandrel.
      // Move only a cut closed run behind it, keeping the glass, the frame
      // and the opening layout fixed. The back of its strip follows the core.
      for (const k of conflicts.filter((e) => !runOpen[runOf[e]])) {
        // Bound the extra movement by the same tolerance as a ring chord.
        const depth = CLOSED_INSET_M + RING_SIMPLIFY_M;
        const offset = (j) => (runOf[j] === runOf[k] ? depth : insetOf(j));
        const moved = merged(cleanAt(offset));
        if (ringTrouble(moved.points) || cutsCourt(moved.points) || cutEdges(moved, ring.points).length || !pointInRing(moved.points[0], ring.points)) continue;
        return { insetOf: offset, core: moved, ring, ringOff, closed: `closed inset ${depth} m on ${runs[runOf[k]].map((j) => `e${j}`).join("+")} to clear the recessed frame` };
      }
      return null;
    };
    if (!fitted()) {
      const inner = cleanAt(insetsOf(tier.perRun, tier.d)).points;
      const why = cutsCourt(inner) ? "would cross a courtyard" : ringTrouble(inner) ? "from both sides would close the core there" : "would put the core through the frame there";
      const order = tier.perRun.map((list, r) => r).filter((r) => tier.perRun[r].length > 0).sort((a, b) => runLength[a] - runLength[b]);
      // Every run whose closing alone mends the core is closed (both sides
      // of a fin, not one at random); else the shortest, one by one.
      const dropped = order.filter((r) => {
        const keep = tier.perRun[r];
        tier.perRun[r] = [];
        const mends = fitted() !== null;
        tier.perRun[r] = keep;
        return mends;
      });
      for (const r of dropped) tier.perRun[r] = [];
      if (dropped.length === 0) {
        for (const r of order) {
          tier.perRun[r] = [];
          dropped.push(r);
          if (fitted()) break;
        }
      }
      if (dropped.length) listed.push({ what: "windows", reason: `storeys ${tier.storeys.join(", ")}: no windows on ${dropped.map((r) => runs[r].map((k) => `e${k}`).join("+")).join(", ")}: the glass depth ${tier.d} m ${why}` });
    }
    tier.fitted = fitted();
    if (!tier.fitted) fail(`storeys ${tier.storeys.join(", ")}: the outline is too narrow or too sharp for a wall even without windows`);
  }
  // The roof ledge (LEDGES: a cornice, an eave): its top ledge.h of the
  // building is one more tier, plain, whose outline stands ledge.out out
  // along the faces it runs on (the cornice's street faces: a short
  // non-street edge between two joins them). Being one prism with the roof,
  // the cornice shares every corner with the walls and roof it meets.
  let corniceEdges = null;
  if (cornice) {
    const last = tiers.at(-1);
    if (H - ledge.h - last.z[0] < 0.3) listed.push({ what: "roofline", reason: `the top tier (${r3(last.z[1] - last.z[0])} m) is too low to carry a ${ledge.h} m ${ledge.name} above 0.3 m of wall: no ${ledge.name}` });
    else {
      last.z[1] = H - ledge.h;
      const on = P.map((p, k) => ledgeOn(k));
      corniceEdges = on.map((x, k) => x || (L[k] < 2 * ledge.out && on[(k + n - 1) % n] && on[(k + 1) % n] && kindOf[k] !== "party"));
    }
  }
  const openingsReport = [];
  for (const tier of tiers) for (const i of tier.storeys) tier.perRun.forEach((list, r) => list.forEach((o) => openingsReport.push({ edge: `e${onEdge(S0[runs[r][0]] + (o.from + o.to) / 2)[0]}`, run: r, storey: i, from: r3(o.from), to: r3(o.to), run_length_m: r3(runLength[r]), ...(i === 0 && o.lift ? { sill_lift_m: o.lift } : {}) })));
  const lastTier = tiers.length - 1;
  tiers.forEach((tier, t) => {
    const ss = tier.storeys.map((i) => plan2[i]);
    const [z0, z1] = tier.z;
    const perRun = tier.perRun;
    const runOpen = perRun.map((list) => list.length > 0);
    const open = runOpen.some(Boolean);
    const wall = wallOf(tier.zone);
    const d = tier.d;
    const relief = tier.vertical === "glazing" ? GLAZING : Z[tier.zone].depth;
    const tierArrangement = Z[tier.zone].arrangement;
    const id = `${tier.zone}-${t}`;
    const top = t === lastTier && !corniceEdges && !gable ? roof : wall;
    const { insetOf, core: coreClean, ring: outerRing, ringOff, closed } = tier.fitted;
    if (closed) listed.push({ what: "relief", reason: `${id}: ${closed}` });
    const sib = (k) => sibRun[runOf[k]];
    const core = meshBuilder(along);
    // A tier can span zones. Centre on each surviving body band, even
    // when a member was clipped. The same piers mask glass and rails.
    // With frames the glass starts and ends inside each band: what lies
    // between two rows of glass is one strip in the frame's colour, its
    // middle behind the spandrel.
    const cuts = [];
    let sashH = 0;
    const frames = open && framed(tier);
    for (const s of open ? ss : []) {
      if (!s.band) continue;
      const sash = panes === "sash" && !paneReason && s.zone === "body" && s.vertical !== "glazing";
      if (frames) cuts.push(r4(s.band[0] + WINDOW_FRAME_M));
      if (sash) {
        const lo = r4((s.band[0] + s.band[1] - SASH_HEIGHT_M) / 2);
        const hi = r4(lo + SASH_HEIGHT_M);
        cuts.push(lo, hi);
        sashH += hi - lo;
        sashDrawn = true;
      }
      if (frames) cuts.push(r4(s.band[1] - WINDOW_FRAME_M));
    }
    core.prism(coreClean.points, courts, z0, z1, (r, seg, strip) => {
      if (r > 0) return wall;
      if (!runOpen[runOf[coreClean.tags[seg]]]) return wall;
      return strip % 2 === (frames ? 0 : 1) ? paneFrame : glass;
    }, top, wall, cuts);
    // The far mix: front-face areas per swatch, per run.
    const areas = new Map();
    const addArea = (s, a) => a > 0 && areas.set(s, (areas.get(s) ?? 0) + a);
    const bands = tier.bands;
    const pairedBands = open && panes === "paired" && !paneReason
      ? ss.filter(s => s.band && (s.zone === "body" || (s.zone === "top" && look.part.answers.window_arrangement.top.pick[0] === "same_as_body")))
      : [];
    const dividerW = pairedBands.length ? DIVIDER_WIDTH_M : 0;
    const dividerArea = DIVIDER_WIDTH_M * pairedBands.reduce((sum, s) => sum + s.band[1] - s.band[0], 0);
    const bandH = open ? bands.reduce((s, [lo, hi]) => s + hi - lo, 0) : 0;
    const ringH = z1 - z0 - bandH;
    const curtainTier = tierArrangement === "curtain_wall" && tier.vertical !== "glazing";
    // A curtain wall's transoms and a strip's spandrels are in the frame colour.
    const ringSwatch = curtainTier || (tierArrangement === "vertical_strips" && tier.vertical !== "glazing") ? (frameSwatch ?? wall) : wall;
    const mullionSwatch = frameSwatch ?? wall;
    runs.forEach((edges, r) => {
      const len = runLength[r];
      if (!runOpen[r]) return addArea(wall, len * (z1 - z0));
      addArea(ringSwatch, len * ringH);
      const list = perRun[r];
      const glassW = list.reduce((s, o) => s + o.to - o.from, 0);
      const rows = ss.filter((s) => s.band).length;
      const frameArea = glassW * sashH + list.length * dividerArea + (frames ? 2 * WINDOW_FRAME_M * ((glassW - list.length * dividerW) * rows + list.length * (bandH - sashH - 2 * WINDOW_FRAME_M * rows)) : 0);
      const infill = list.reduce((sum, o) => sum + (o.to - o.from) * (o.lift ?? 0), 0);
      if (infill) addArea(wall, infill);
      addArea(glass, glassW * bandH - frameArea - infill);
      addArea(paneFrame, frameArea);
      let mull = 0;
      for (let j = 1; j < list.length; j += 1) if (list[j - 1].kind === "mullion" && tier.vertical !== "glazing") mull += list[j].from - list[j - 1].to;
      addArea(mullionSwatch, mull * bandH);
      addArea(wall, (len - glassW - mull) * bandH);
    });
    for (const court of courts) {
      const length = court.reduce((sum, p, i) => sum + Math.hypot(...sub(p, court[(i + 1) % court.length])), 0);
      addArea(wall, length * (z1 - z0));
    }
    const coreOut = core.done();
    if (t === lastTier) roofSurface = coreOut;
    solids.push({ id: `${id}-core`, zone: tier.zone, tier: t, ...coreOut, far_swatch_mix: [...areas].map(([swatch, area_m2]) => ({ swatch, area_m2: r3(area_m2) })) });
    total += coreOut.triangles.length;
    if (!open) return;
    // The frame: rings round the outline, strips between openings.
    const frame = meshBuilder(along);
    const pierOff = (k) => (runOpen[runOf[k]] ? Math.max(relief.pier, sib(k) ? SET_BACK_M : 0) : sib(k) ? SET_BACK_M : 0);
    const backOf = (k) => insetOf(k) + SET_BACK_M + (simplified ? RING_SIMPLIFY_M : 0);
    const rings = [];
    let at = z0;
    for (const [lo, hi] of bands) {
      rings.push([at, lo]);
      at = hi;
    }
    rings.push([at, z1]);
    // A ring between two window bands is a solid slab: the part behind the
    // glass lies inside the core, unseen, and a slab costs half the
    // triangles of a ring round the core. The tier's bottom and top rings
    // stay rings round the core: the core's own bottom and top lie in
    // their planes, and two faces there facing the same way would flicker.
    // A solid intermediate slab would seal the courtyard. Leave the
    // entire core out of every frame slab when it has inner walls.
    rings.forEach(([lo, hi], j) => frame.prism(outerRing.points, courts.length || j === 0 || j === rings.length - 1 ? [coreClean.points] : [], lo, hi, () => ringSwatch, ringSwatch, ringSwatch));
    const sz0 = z0 + (rings[0][1] - rings[0][0]) / 2;
    const sz1 = z1 - (rings.at(-1)[1] - rings.at(-1)[0]) / 2;
    // Every opening round the perimeter, in order.
    const all = [];
    perRun.forEach((list, r) => list.forEach((o, idx) => all.push({ ...o, run: r, idx, start: S0[runs[r][0]] + o.from, end: S0[runs[r][0]] + o.to })));
    all.sort((p, q) => (((p.start % perimeter) + perimeter) % perimeter) - (((q.start % perimeter) + perimeter) % perimeter));
    // One vertical bar per column of identical openings. The spandrels
    // cover it between floors, and the ends sit just inside the rings.
    const bars = [];
    if (pairedBands.length) {
      const lo = pairedBands[0].band[0] - SET_BACK_M;
      const hi = pairedBands.at(-1).band[1] + SET_BACK_M;
      for (const o of all) {
        const [k, centre] = onEdge((o.start + o.end) / 2);
        const a = centre - DIVIDER_WIDTH_M / 2, b = centre + DIVIDER_WIDTH_M / 2;
        const front = d - MULLION_DEPTH_M;
        const back = backOf(k);
        const bar = [offPoint(k, a, front), offPoint(k, b, front), offPoint(k, b, back), offPoint(k, a, back)];
        bars.push(bar);
        frame.prism(bar, [], lo, hi, () => paneFrame, paneFrame, paneFrame);
      }
      pairedDrawn = true;
    }
    // The frame's upright bars, one pair per column of windows, each a
    // little inside the pier beside it. In a narrow window or an inner
    // corner one may cross another bar: the one already there stands for both.
    if (frames) {
      const lo = bands[0][0] - SET_BACK_M, hi = bands.at(-1)[1] + SET_BACK_M;
      for (const o of all) for (const [from, to] of [[o.start - 0.01, o.start + WINDOW_FRAME_M], [o.end - WINDOW_FRAME_M, o.end + 0.01]]) {
        const [k, middle] = onEdge((from + to) / 2), a = middle - (to - from) / 2, b = middle + (to - from) / 2;
        const front = d - WINDOW_FRAME_DEPTH_M, back = backOf(k) - SET_BACK_M / 2; // not in the plane of the piers' backs
        const bar = [offPoint(k, a, front), offPoint(k, b, front), offPoint(k, b, back), offPoint(k, a, back)];
        if (bars.some((other) => cutEdges({ points: bar, tags: bar }, other).length)) continue;
        bars.push(bar);
        frame.prism(bar, [], lo, hi, () => paneFrame, paneFrame, paneFrame);
      }
      framesDrawn = true;
    }
    all.forEach((o, i) => {
      const next = all[(i + 1) % all.length];
      const mullion = next.run === o.run && next.idx === o.idx + 1 && o.kind === "mullion" && tier.vertical !== "glazing";
      const [ei, si] = onEdge(o.end);
      const [ej, sj] = onEdge(next.start);
      const ks = [ei];
      if (!(ei === ej && sj > si && all.length > 1)) {
        let k = ei;
        do {
          k = (k + 1) % n;
          ks.push(k);
        } while (k !== ej);
      }
      const offOf = (k) => (mullion && tierArrangement === "ribbon" ? d - MULLION_DEPTH_M : pierOff(k));
      // The strip's polygon: two chains along the outline, joined at each
      // vertex between its ends; a join that lies behind the strip's start
      // or past its end (a window ending within a soft vertex's mitre) is
      // left out, so a chain never doubles back.
      // Near a soft vertex the strip's end faces run along the vertex's
      // bisector, not square to their own edge: on a curved run two square
      // end faces a few centimetres apart converge and cross within a deep
      // strip.
      const bisector = (k) => unit(add(N[(k + n - 1) % n], N[k]));
      const startDir = ks.length > 1 && !sharp[ks[1]] && L[ei] - si < 0.5 ? bisector(ks[1]) : N[ei];
      const endDir = ks.length > 1 && !sharp[ej] && sj < 0.5 ? bisector(ej) : N[ej];
      const along = (k, sOn, o, dir) => add(add(P[k], mul(T[k], sOn)), mul(dir, o / dot(dir, N[k])));
      const chain = (depthOf) => {
        const pts = [along(ei, si, depthOf(ei), startDir)];
        for (let j = 1; j < ks.length; j += 1) {
          const k = ks[j];
          const J = join(k, depthOf(ks[j - 1]), depthOf(k));
          if (j === 1 && dot(sub(J, P[ei]), T[ei]) <= si + 1e-4) continue;
          if (j === ks.length - 1 && dot(sub(J, P[ej]), T[ej]) >= sj - 1e-4) continue;
          pts.push(J);
        }
        pts.push(along(ej, sj, depthOf(ej), endDir));
        return pts;
      };
      let outer = chain(offOf);
      const inner = chain(backOf);
      const polygon = () => cleaned([...outer, ...inner.slice().reverse()], [...outer, ...inner].map(() => 0)).points;
      let poly = polygon();
      if (ks.length > 1 && ringTrouble(poly)) {
        // A mitre on the hidden back can turn back on itself over a
        // short tooth. Trim only the loop ending inside the core, at
        // the actual crossing of its segments. Keep both opening ends.
        for (let a = 0; a + 3 < inner.length; a += 1) {
          for (let b = a + 2; b + 1 < inner.length; b += 1) {
            const cut = crossing(inner[a], inner[a + 1], inner[b], inner[b + 1]);
            if (!cut || !pointInRing(cut, coreClean.points)) continue;
            // Two offset strokes can overlap by their combined depth.
            // Never cut away a longer return around a wing or a court.
            const reach = backOf(ei) + backOf(ej);
            if (inner.slice(a + 1, b + 1).some((p) => Math.hypot(...sub(p, cut)) > reach)) continue;
            inner.splice(a + 1, b - a, cut);
            listed.push({ what: "relief", reason: `${id}: trimmed a strip back loop inside the core between e${ei} and e${ej}` });
            break;
          }
        }
        // A deeply recessed pier at an opening may cross the back of
        // the next plain wall. Keep the pier in relief, but only as far
        // back as the closed inset, on the crossing end alone.
        for (const [k, a, b] of [[ei, outer[0], outer[1]], [ej, outer.at(-2), outer.at(-1)]]) {
          if (offOf(k) <= CLOSED_INSET_M || ringOff(k) >= CLOSED_INSET_M || mullion) continue;
          if (!inner.some((p, j) => j && crossing(a, b, inner[j - 1], p))) continue;
          outer = chain((j) => j === k ? CLOSED_INSET_M : offOf(j));
          listed.push({ what: "relief", reason: `${id}: pier set-back ${CLOSED_INSET_M} m on e${k} at a crossing of the strip back` });
          break;
        }
        // A recessed pier meeting a flush return can put two successive
        // mitres in reverse order along a short bevel. Meet the two
        // offset faces at their actual crossing, retaining both jambs.
        for (let a = 0; a + 3 < outer.length; a += 1) {
          const cut = crossing(outer[a], outer[a + 1], outer[a + 2], outer[a + 3]);
          if (!cut || !pointInRing(cut, P)) continue;
          if (outer.slice(a + 1, a + 3).some((p) => Math.hypot(...sub(p, cut)) > d)) continue;
          outer.splice(a + 1, 2, cut);
          listed.push({ what: "relief", reason: `${id}: trimmed a reversed outer mitre between e${ei} and e${ej}` });
        }
        poly = polygon();
      }
      checkRing(poly, `${id}'s strip from e${ei} at ${r3(si)} m`);
      const swatch = mullion || (o.run === next.run && next.idx === o.idx + 1 && curtainTier) ? mullionSwatch : wall;
      frame.prism(poly, [], sz0, sz1, () => swatch, swatch, swatch);
    });
    // Raise only the sill. The common lintel, floor grid and shell stay
    // fixed. Recess the infill slightly to avoid coplanar faces at piers.
    for (const o of all) if (o.lift) {
      const [k, a] = onEdge(o.start);
      const [j, b] = onEdge(o.end);
      const base = bands[0][0];
      const sill = [offPoint(k, a - 0.01, 0.04), offPoint(j, b + 0.01, 0.04),
        offPoint(j, b + 0.01, d + 0.01), offPoint(k, a - 0.01, d + 0.01)];
      frame.prism(sill, [], base - 0.02, base + o.lift, () => wall, wall, wall);
    }
    const frameOut = frame.done();
    solids.push({ id: `${id}-frame`, zone: tier.zone, tier: t, ...frameOut, far_swatch_mix: [] });
    total += frameOut.triangles.length;
  });
  // A shallow, closed metal panel with projecting jambs. A small overlap
  // with the wall keeps the back hidden even on a simplified perimeter.
  for (const { kind, k, from, to, height, lift } of doors) {
    const door = meshBuilder(along);
    const trim = palette.frame.dark;
    const panel = palette.wall.metal_sheet.light_grey;
    const profile = [[from, -0.1], [from + 0.08, -0.1], [from + 0.08, -0.04],
      [to - 0.08, -0.04], [to - 0.08, -0.1], [to, -0.1], [to, 0.13], [from, 0.13]];
    const cuts = kind === "vehicle_entry" ? [height * 0.32, height * 0.32 + 0.035, height * 0.64, height * 0.64 + 0.035] : [];
    cuts.push(height - 0.09);
    door.prism(profile.map(([s, d]) => offPoint(k, s, d)), [], lift + 0.02, lift + height,
      (_, j, strip) => j === 2 && strip % 2 === 0 ? panel : trim, trim, trim, cuts.map((z) => z + lift));
    const mesh = door.done();
    solids.push({ id: kind, zone: storeys[0].zone, tier: 0, ...mesh, far_swatch_mix: [] });
    total += mesh.triangles.length;
  }
  let corniceDrawn = false;
  if (corniceEdges) {
    const out = -ledge.out;
    const zone = tiers.at(-1).zone;
    const wall = wallOf(zone);
    // The band's outline: the outline united with a rectangle CORNICE_OUT_M
    // deep outside each cornice edge, and a bevel triangle at each convex
    // corner between two of them (so it reaches CORNICE_OUT_M everywhere,
    // squared off where a stretch ends, filling a notch narrower than twice
    // the reach). One shape: a hole or a second piece is refused.
    // Where a sibling piece stands on this one's top flush with an edge
    // (a tower on its podium), the cornice stops under it.
    const onTop = neighbours.filter((nb) => nb.sibling && nb.from >= H - 0.01);
    // A sibling piece standing beside this one through the ledge's height
    // (two members side by side at one top) takes its strip's place there:
    // the ledge gives way along each face where the face comes within its
    // reach and CLEAN_M of such a sibling, cut across the face (rule C, owner
    // 2026-12-08), and a stub shorter than twice the ledge's depth (2 x out,
    // without CLEAN_M) that a cut leaves is dropped. Every kept strip so starts at its own wall: a sibling's
    // clearance can never leave open air between a strip and the wall.
    const beside = neighbours.filter((nb) => nb.sibling && nb.from < H - 0.01 && nb.up_to > H - ledge.h + 0.01);
    const reach = ledge.out + CLEAN_M;
    let givenWay = 0;
    let stubs = 0;
    const cutFaces = new Set();
    const open = P.map((p, k) => {
      const covered = [];
      for (const nb of onTop) {
        nb.ring.forEach((a, j) => {
          const b = nb.ring[(j + 1) % nb.ring.length];
          const d = sub(b, a);
          if (Math.hypot(...d) < 1e-9 || Math.abs(cross(T[k], unit(d))) > Math.sin((PARTY_DEG * Math.PI) / 180)) return;
          if (Math.abs(dot(sub(a, P[k]), N[k])) > PARTY_M || Math.abs(dot(sub(b, P[k]), N[k])) > PARTY_M) return;
          const [sa, sb] = [dot(sub(a, P[k]), T[k]), dot(sub(b, P[k]), T[k])];
          const [lo, hi] = [Math.max(0, Math.min(sa, sb)), Math.min(L[k], Math.max(sa, sb))];
          if (hi > lo) covered.push([lo, hi]);
        });
      }
      covered.sort((x, y) => x[0] - y[0]);
      const free = [];
      let at = 0;
      for (const [lo, hi] of covered) {
        if (lo > at + 1e-6) free.push([at, lo]);
        at = Math.max(at, hi);
      }
      if (at < L[k] - 1e-6) free.push([at, L[k]]);
      if (!corniceEdges[k] || !beside.length) return free;
      const cuts = beside.flatMap((nb) => nb.ring.map((c, j) => capsuleSpan(P[k], T[k], c, nb.ring[(j + 1) % nb.ring.length], reach))).filter((x) => x && x[1] > 1e-6 && x[0] < L[k] - 1e-6).map(([a, b]) => [Math.max(0, a), Math.min(L[k], b)]).sort((x, y) => x[0] - y[0]);
      if (!cuts.length) return free;
      cutFaces.add(k);
      // The free stretches less the cuts, each end marked when a cut made it.
      const kept = [];
      for (const [lo, hi] of free) {
        let from = { at: lo, cut: false };
        for (const [a, b] of cuts) {
          if (b <= from.at + 1e-9 || a >= hi - 1e-9) continue;
          if (a > from.at + 1e-9) kept.push([from, { at: a, cut: true }]);
          from = { at: Math.max(from.at, b), cut: true };
        }
        if (from.at < hi - 1e-9) kept.push([from, { at: hi, cut: false }]);
      }
      const freeLength = free.reduce((sum, [lo, hi]) => sum + hi - lo, 0);
      const left = kept.filter(([a, b]) => {
        const stub = (a.cut || b.cut) && b.at - a.at < 2 * ledge.out;
        if (stub) stubs += 1;
        return !stub;
      }).map(([a, b]) => [a.at, b.at]);
      givenWay += freeLength - left.reduce((sum, [lo, hi]) => sum + hi - lo, 0);
      return left;
    });
    const shapes = [];
    for (let k = 0; k < n; k += 1) {
      if (!corniceEdges[k]) continue;
      const k1 = (k + 1) % n;
      for (const [a, b] of open[k]) shapes.push([ccwRing([offPoint(k, a, 0), offPoint(k, a, out), offPoint(k, b, out), offPoint(k, b, 0)])]);
      const meets = open[k].at(-1)?.[1] >= L[k] - 1e-6 && open[k1][0]?.[0] <= 1e-6;
      if (corniceEdges[k1] && turn[k1] > 0 && meets) shapes.push([ccwRing([P[k1], offPoint(k, L[k], out), offPoint(k1, 0, out)])]);
    }
    if (onTop.length) listed.push({ what: "roofline", reason: `the ${ledge.name} stops under ${onTop.map((nb) => nb.id).join(", ")}, standing on this piece's top` });
    if (cutFaces.size) listed.push({ what: "roofline", reason: `the ${ledge.name} gives way to a sibling beside it: ${r3(givenWay)} m of ${cutFaces.size} face${cutFaces.size > 1 ? "s" : ""} without it${stubs ? `, ${stubs} stub${stubs > 1 ? "s" : ""} under ${r3(2 * ledge.out)} m dropped` : ""}` });
    let strips = shapes;
    // Both give way within CORNICE_OUT_M of such a sibling, so two siblings'
    // ledges never meet in open air (a corner between them is left bare).
    const clearance = beside.map((nb) => shrunkBy([[nb.ring]], -(ledge.out + CLEAN_M))).reduce((acc, x) => combine(ClipType.Union, acc, x), []);
    if (beside.length) strips = combine(ClipType.Difference, shapes.reduce((acc, x) => combine(ClipType.Union, acc, [x]), []), clearance);
    // Where two edges' strips cover the same ground the cornice bridges a
    // notch or recess in the street face: said.
    let bridged = 0;
    const edgeStrips = [];
    for (let k = 0; k < n; k += 1) if (corniceEdges[k]) for (const [a, b] of open[k]) edgeStrips.push({ k, shape: [ccwRing([offPoint(k, a, 0), offPoint(k, a, out), offPoint(k, b, out), offPoint(k, b, 0)])] });
    edgeStrips.forEach((x, i) => edgeStrips.slice(i + 1).forEach((y) => {
      if (Math.abs(x.k - y.k) <= 1 || Math.abs(x.k - y.k) === n - 1) return;
      bridged += intersect([x.shape], [y.shape]).reduce((sum, q) => sum + Math.abs(signedRingArea(q[0])), 0);
    }));
    if (bridged > CLIP_PIECE_MIN_M2) listed.push({ what: "roofline", reason: `the ${ledge.name} bridges a notch or recess in the street face (${r3(bridged)} m² where two edges' ledges meet)` });
    // The union, its largest polygon (scraps of a ledge cut off by a sibling
    // left out, listed), with the near-zero spikes and corners within a
    // millimetre of their neighbours' line a boolean leaves dropped.
    const band = cleaned(loop((k) => (sibRun[runOf[k]] ? SET_BACK_M : 0)), P.map(() => 0)).points;
    const united = combine(ClipType.Union, [[band]], strips).sort((a, b) => Math.abs(signedRingArea(b[0])) - Math.abs(signedRingArea(a[0])));
    if (!united.length) fail(`the ${ledge.name} round the outline is empty: not drawn by this generator`);
    // Where projecting returns meet across a narrow mouth, their union
    // can enclose an air shaft. Keep it open through both ledge caps.
    const wells = united[0].slice(1).map(ccwRing);
    if (united.length > 1) listed.push({ what: "roofline", reason: `${united.length - 1} scrap(s) of the ${ledge.name} cut off by a sibling are left out` });
    let ring = ccwRing(united[0][0]);
    for (let changed = true; changed && ring.length > 3;) {
      changed = false;
      for (let k = 0; k < ring.length && ring.length > 3; k += 1) {
        const [a, b, c] = [ring[(k + ring.length - 1) % ring.length], ring[k], ring[(k + 1) % ring.length]];
        if (Math.hypot(...sub(b, a)) < 1e-3 || toSegment(b, a, c) < 1e-3 || (dot(sub(b, a), sub(c, b)) < 0 && Math.abs(cross(sub(b, a), sub(c, b))) <= 1e-3 * Math.hypot(...sub(b, a)) * Math.hypot(...sub(c, b)))) {
          ring = ring.filter((q, x) => x !== k);
          changed = true;
          k -= 1;
        }
      }
    }
    ring = merged({ points: ring, tags: ring.map(() => 0) }).points;
    checkRing(ring, `the ${ledge.name}`);
    const builder = meshBuilder(along);
    if (courts.some(court => !insideShell(ring, court))) fail("the roof ledge crosses a courtyard");
    const holes = [...courts, ...wells];
    if (wells.length) {
      for (const well of wells) {
        checkRing(well, ledge.name + " well");
        if (!insideShell(ring, well)) fail("the roof ledge crosses its well");
      }
      listed.push({ what: "roofline", reason: `the ${ledge.name} leaves ${wells.length} open well(s) behind projecting returns` });
    }
    builder.prism(ring, holes, H - ledge.h, H, () => wall, flatFinish, wall);
    const done = builder.done();
    roofSurface = done;
    solids.push({ id: ledge.name, zone, tier: tiers.length, ...done, far_swatch_mix: [{ swatch: wall, area_m2: r3(perimeter * ledge.h) }] });
    total += done.triangles.length;
    corniceDrawn = true;
  }
  if (gable) {
    // A shop changes where the static wall starts. Its roof still
    // needs full eave clearance from the foot of the complete building.
    const slope = slopedRoof([plan.map(([e, n]) => [e, -n])], gable.planes, gridFrom, peak, key);
    const builder = meshBuilder(along);
    const zone = tiers.at(-1).zone;
    const wall = wallOf(zone);
    const area = builder.gableCap(slope, toFrame, H, wall, roof, flatFinish);
    const cap = builder.done();
    roofSurface = cap;
    solids.push({ id: "gable", zone, tier: tiers.length + Number(corniceDrawn), ...cap, far_swatch_mix: [{ swatch: wall, area_m2: r3(area) }] });
    total += cap.triangles.length;
  }
  if (picks.rooftop_features.includes("vents")) {
    const vents = atTop ? roofVents(roofSurface, P, neighbours, bottom, along, palette) : null;
    const reason = !vents?.count ? "no clear exposed roof patch for a vent"
      : total + vents.mesh.triangles.length > BUILDING_TRIANGLES ? "vent stacks would exceed the building triangle budget" : null;
    if (!reason) {
      mark("vent_count", vents.count, "guess: one capped pipe per 150 m² of roof, at most three, placed on clear roof patches");
      mark("vent_height_m", vents.height, "guess: stack above the roof at its centre");
      solids.push({ id: "vents", zone: "top", tier: tiers.length, ...vents.mesh, far_swatch_mix: [] });
      total += vents.mesh.triangles.length;
    }
    say("rooftop_features", "vents", !reason, reason);
  }

  // ---- the report, from what was drawn ----
  const drawnOpenings = openingsReport.length;
  const baseStreetOpenings = tiers.some((tier) => tier.perRun.some((list, r) => tier.storeys.some((i) => storeys[i].ground && streetAt[i].run[r]) && list.length > 0));
  const topHasWindows = tiers.at(-1).perRun.some((list) => list.length > 0);
  say("family", familyPick, Boolean(FAMILY[familyPick]), "");
  const baseWhole = listed.some((l) => l.what === "base_height");
  say("base_height", baseKind, baseKind === "no_distinct_base" || zones.has("base"), "no base is drawn");
  for (const zone of ["base", "body", "top"]) {
    const wall = look.walls[zone];
    const absent = !zones.has(zone) ? `no ${zone} zone is drawn (${zone === "base" ? `base_height is ${baseKind}` : baseWhole ? "the box is drawn whole as the base" : `${storeys.length} storeys`})` : null;
    // A pair with no swatch is one listed line already (readLook, byRule).
    if (look.not_drawn.some((x) => x.param === "wall" && x.zones.includes(zone))) continue;
    say("wall_material", wall.material, !absent, absent, zone);
    say("wall_colour", wall.colour, !absent, absent, zone);
  }
  const noFit = `no window fits: ${storeys.every((s, i) => !plan2[i].band) ? "the storeys are too low for a window band" : "no face has room for a window of at least 0.3 m between its corner margins, or every face is party or blank"}`;
  // Per zone: honoured where the zone's storeys have windows (none_blank:
  // where they have none); a zone not drawn says so.
  for (const zone of ["base", "body", "top"]) {
    const { arrangement: a, arranged: on } = Z[zone];
    if (!zones.has(zone)) {
      say("window_arrangement", a, false, `no ${zone} zone is drawn (${zone === "base" ? `base_height is ${baseKind}` : baseWhole ? "the box is drawn whole as the base" : `${storeys.length} storeys`})`, zone);
      continue;
    }
    // The ground row's street faces carry the ground frontage, not the base's arrangement.
    const zoneOpenings = openingsReport.filter((o) => storeys[o.storey].zone === zone && !(storeys[o.storey].ground && plan2[o.storey].vertical === "glazing")).length;
    if (on) say("window_arrangement", a, zoneOpenings > 0, noFit, zone);
    else say("window_arrangement", a, a === "none_blank" && zoneOpenings === 0, a === "none_blank" ? "the zone's ground row carries the ground frontage's windows" : (COVERAGE[`window_arrangement.${a}`]?.how ?? ""), zone);
  }
  if (drawnOpenings === 0) say("window_shape", shapePick, shapePick === "none", "no windows are drawn");
  else if (arrangement === "curtain_wall") say("window_shape", shapePick, shapePick === "full_height", "a curtain wall is drawn glass floor to floor");
  else say("window_shape", shapePick, Boolean(SHAPES[shapePick]), shapePick === "none" ? "windows are drawn (the arrangement has them): with upright proportions" : (COVERAGE[`window_shape.${shapePick}`]?.how ?? ""));
  if (framesDrawn) {
    mark("window_frame_m", WINDOW_FRAME_M, "guess: width of the frame round a window's glass");
    mark("window_frame_depth_m", WINDOW_FRAME_DEPTH_M, "guess: how far a frame's upright bars stand in front of the glass");
  }
  if (sashDrawn) mark("sash_height_m", SASH_HEIGHT_M, "guess: height of the flush horizontal sash division");
  if (pairedDrawn) {
    mark("divider_width_m", DIVIDER_WIDTH_M, "guess: width of the vertical divider between paired panes");
    mark("divider_depth_m", MULLION_DEPTH_M, "guess: projection of the divider in front of the glass");
  }
  if (panes === "sash") say("window_panes", panes, sashDrawn, paneReason ?? `no punched body opening for a sash: ${noFit}`);
  else if (panes === "paired") say("window_panes", panes, pairedDrawn, paneReason ?? `no body opening for paired panes: ${noFit}`);
  else say("window_panes", panes, panes === "plain" ? drawnOpenings > 0 : panes === "none" && drawnOpenings === 0, panes === "plain" ? "no windows are drawn" : panes === "none" ? "windows are drawn" : (COVERAGE[`window_panes.${panes}`]?.how ?? ""));
  say("relief", reliefPick, drawnOpenings > 0 && Boolean(RELIEF[reliefPick]), "no windows are drawn");
  say("glass_look", glassLook, drawnOpenings > 0 ? palette.glass[glassLook] != null : glassLook === "none", drawnOpenings > 0 ? "windows are drawn but no glass is given: the glass is drawn in the default stone" : "no glass is drawn");
  if (sashDrawn || pairedDrawn || framesDrawn) say("frame_colour", framePick, true, "");
  else say("frame_colour", framePick, mullioned && drawnOpenings > 0 ? frameSwatch !== null : framePick === "none", mullioned && drawnOpenings > 0 ? `${COVERAGE[`frame_colour.${framePick}`]?.how ?? ""}: the mullions take the wall's swatch` : framesLeftOut ? "the frames are left out: they would take too many triangles" : drawnOpenings > 0 ? `${arrangement} windows have no frame geometry` : "no windows are drawn");
  for (const id of ["ornament", "main_entrance"]) say(id, first(id), false, COVERAGE[`${id}.${first(id)}`]?.how ?? "");
  for (const id of ["rooftop_features", "projections"]) for (const value of picks[id]) {
    if (id === "rooftop_features" && value === "vents") continue;
    say(id, value, COVERAGE[`${id}.${value}`]?.drawn ?? false, COVERAGE[`${id}.${value}`]?.how ?? "");
  }
  // The roof: honoured when both answers are seen and their pair has a
  // swatch (a pair with none is one listed line already, readLook); a roof
  // not seen is drawn in today's roof, roof_default, said per answer.
  if (!look.not_drawn.some((x) => x.param === "roof")) {
    const { material, colour } = look.roof;
    const roofUnseen = special(material) || special(colour);
    for (const [param, value, other] of [["roof_material", material, "colour"], ["roof_colour", colour, "material"]]) {
      if (conflict) say(param, value, false, `${conflict.reason} The drawn ${drawnShape} roof uses ${palette.roof_default}.`);
      else if (!roofUnseen) say(param, value, true, "");
      else notDrawn.push({ param, value, reason: `${special(value) ? "the aerial does not show it, or it was not asked" : `the roof's ${other} is not seen`}: the roof is drawn in today's roof (${palette.roof_default})` });
    }
  }
  say("second_part", first("second_part"), first("second_part") === "none", COVERAGE[`second_part.${first("second_part")}`]?.how ?? "");
  say("side_walls", sideWalls, ["not_exposed", "blank", "some_windows"].includes(sideWalls), "");
  for (const value of frontagePicks) {
    if (doorKinds.includes(value)) say("ground_frontage", value, doors.some((d) => d.kind === value), bottom > 0 ? "above ground" : "no clear ground-floor bay fits the door");
    else if (!zones.has("base")) say("ground_frontage", value, false, "no base zone is drawn");
    else if (value === frontage) say("ground_frontage", value, value === "blank_wall" ? baseStreetFaces : baseStreetOpenings, baseStreetFaces ? "no window fits on the base's street faces" : "no street face to carry it");
    else say("ground_frontage", value, false, COVERAGE[`ground_frontage.${value}`]?.drawn ? `several values picked: no share or position given; ${frontage} is drawn on the street faces` : (COVERAGE[`ground_frontage.${value}`]?.how ?? ""));
  }
  if (roofline === "pitched_roof" && gable) say("roofline", roofline, true, "");
  else if (roofline === "plain_parapet") say("roofline", roofline, topHasWindows, "a plain wall at the top: a coping band of wall would not show");
  else if (roofline === "overhanging_eave") say("roofline", roofline, corniceDrawn, !P.some((p, k) => kindOf[k] !== "party") ? "every face of the top storey is a party face" : !atTop ? "another piece of the building stands on this one's top" : "the top tier is too low for it (listed)");
  else if (roofline === "projecting_cornice") say("roofline", roofline, corniceDrawn, !topStreetRuns ? "no street face at the top storey to carry it" : !topStreetFaces ? "the top storey's street faces are party faces (a lower piece stands against them; a face's kind is over its whole height: PHP-302)" : !atTop ? "another piece of the building stands on this one's top" : "the top tier is too low for it (listed)");
  else say("roofline", roofline, false, COVERAGE[`roofline.${roofline}`]?.how ?? "");

  // Older callers supply just planes and rise for a long-axis gable.
  const drawnAxis = gable && !gable.shape ? "long_axis" : gable?.ridge_axis ?? null;
  const drawn = `the build draws a ${drawnAxis ? drawnAxis.replace("_", "-") + " " : ""}${drawnShape} roof`;
  for (const [param, actual] of [["roof_shape", drawnShape], ["ridge_axis", drawnAxis]]) {
    const value = first(param);
    if (special(value)) {
      const unasked = look.part.answers[param].migrated?.marks.pick === "not_asked";
      notDrawn.push({ param, value, reason: `${unasked ? "not asked" : "no definite observation"}: ${drawn}` });
    } else {
      const coverage = COVERAGE[`${param}.${value}`];
      say(param, value, value === actual, `${coverage.drawn ? "the selected roof differs from the photo" : coverage.how}: ${drawn}`);
    }
  }

  const faces = P.map((p, k) => {
    const isParty = kindOf[k] === "party";
    const dressedBy = isParty ? "party" : seen.has(k) ? "seen" : "rule";
    return { edge: `e${k}`, kind: kindOf[k], ...(kindOf[k] === "street" ? { streets: [...streetIdsOfRun[runOf[k]]].sort() } : {}), length_m: r3(L[k]), seen: seen.has(k), dressed_by: dressedBy, ev: isParty ? "measured: against a neighbour's wall (party: plain up to its top)" : seen.has(k) ? seenBy : ruleBy, party: party[k] };
  });
  const counts = { faces: n, seen: faces.filter((f) => f.seen).length, dressed_by_rule: faces.filter((f) => f.dressed_by === "rule").length, party: faces.filter((f) => f.kind === "party").length, street: faces.filter((f) => f.kind === "street").length };
  const seenNote = `faces seen ${faces.filter((f) => f.dressed_by === "seen").map((f) => f.edge).join(" ") || "none"}; dressed by rule ${faces.filter((f) => f.dressed_by === "rule").map((f) => f.edge).join(" ") || "none"}`;
  for (const s of solids) s.ev = `guess: made by rule from the look of ${look.written.model} ${look.written.date} (storeys, bays and depths are defaults; ${seenNote})`;
  const result = {
    key,
    look,
    massing,
    frame: { origin, u, v, toFrame },
    footprint: P,
    // The unrounded seam for splitting off a mapped ground-floor shop.
    // Using report.storeys here could leave a sliver of the ground row.
    groundTop: grid[0].z[1],
    wallTop: H,
    solids,
    report: {
      honoured,
      not_drawn: notDrawn,
      listed,
      faces,
      counts,
      runs: runs.map((edges, r) => ({ id: r, edges: edges.map((k) => `e${k}`), street: streetRun[r], length_m: r3(runLength[r]) })),
      storeys: storeys.map((s) => ({ zone: s.zone, z: [r4(s.z[0]), r4(s.z[1])] })),
      tiers: tiers.map((tier, t) => ({ id: `${tier.zone}-${t}`, zone: tier.zone, storeys: tier.storeys })),
      openings: openingsReport,
      marks,
      triangles: total,
      requests: look.requests ?? [],
      checked: null,
    },
  };
  return result;
}

/**
 * A building the map holds as several members (massing.members: [{ id,
 * outline, more (its further polygons, where it is several apart), lo_m,
 * hi_m (metres over the base), levels (or null), ev (the mark of its
 * heights) }]): the build's own band decomposition
 * (building-parts.mjs stackBands, the outline less its members as one more
 * member, as the build draws it); in each band, each member's ring clipped
 * to the band, in the massing's member order and the outline's rest last,
 * is a piece with its member's look (the outline's look where the member
 * has no part, listed); a member's pieces of one plan in consecutive bands
 * are one piece. Each piece is dressed as a building of its own (lookFacade
 * on its ring, from its bottom to its top), the other pieces passed to it
 * as neighbours (siblings: never refused as overlapping, a party wall where
 * they stand beside it, no street hidden by one below or above it, the
 * cornice stopping under one standing on it). Its storeys from its member's
 * own levels where in range, else the family default. A piece with a hole
 * is cut into simple pieces through the hole (listed). Every piece is
 * dressed in the building's frame. Checked whole (checkGenerated, near
 * only: from afar the building is its record's boxes, farSurfaces).
 */
function partsFacade(look, massing, { palette, groundAt, noFrames }) {
  const key = look.key.map_id;
  const fail = (message) => {
    throw new Error(`${key}: ${message}`);
  };
  const H = massing.height.m;
  const members = massing.members.map((m, j) => {
    if (!(m && typeof m.id === "string" && Array.isArray(m.outline) && m.outline.length >= 3 && Number.isFinite(m.lo_m) && Number.isFinite(m.hi_m) && m.hi_m > m.lo_m && m.lo_m >= 0 && (m.levels === null || Number.isInteger(m.levels)))) fail(`members[${j}] is not { id, outline, lo_m, hi_m, levels }`);
    if (!/^([a-z]+): \S/u.test(m.ev ?? "") || !MARKS.includes(m.ev.split(":")[0])) fail(`members[${j}] (${m.id}): its ev ${JSON.stringify(m.ev)} is not an evidence mark for its heights`);
    return { ...m, ring: ccwRing(m.outline) };
  });
  const ids = new Set(members.map((m) => m.id));
  const listed = [];
  // The building's outline against the look's fit record, members named.
  const whole = fitCheck({ key: look.key, fit: { outline: look.fit.outline, members: [...ids], stands_on: look.fit.stands_on } }, { map_id: massing.map_id, snapshot: massing.snapshot, outline: massing.outline, members: [...ids], stands_on: massing.stands_on });
  if (massing.map_id !== key) fail(`the look is for ${key}, the massing is ${massing.map_id}`);
  if (!whole.fits) fail(`the look does not fit the map's outline: ${whole.failures.join("; ")}`);
  // Each member's part against its member's ring.
  for (const part of look.parts) {
    if (part.covers === "outline") continue;
    const member = members.find((m) => m.id === part.covers);
    if (!member) fail(`the part ${part.id} covers ${part.covers}, which is not a member of the building (${[...ids].join(", ")})`);
    if (member.more) fail(`the part ${part.id} covers ${part.covers}, which is ${member.more.length + 1} polygons apart: a look's part is fitted to one`);
    const fit = fitCheck({ key: { map_id: part.covers, snapshot: look.key.snapshot }, fit: { outline: part.fit.outline, members: [], stands_on: part.fit.stands_on } }, { map_id: member.id, snapshot: massing.snapshot, outline: member.outline, members: [], stands_on: massing.stands_on });
    if (!fit.fits) fail(`the part ${part.id} (${part.covers}) does not fit its member's ring: ${fit.failures.join("; ")}`);
  }
  const lookOf = (memberKey) => look.parts.find((p) => p.covers === memberKey) ?? null;
  for (const m of members) if (!lookOf(m.id)) listed.push({ what: "parts", reason: `the member ${m.id} has no part of its own: the outline's look is drawn on it` });

  // What the members do that the build draws but nobody would see in the
  // report otherwise: reaching past the outline (clipped), overlapping one
  // another (the first in member order wins), open air under a raised one.
  // The pieces are cut from the map's ring and the members' rings as the
  // build reads them (passages.mjs readAsDrawn: canonicalMultiPolygon,
  // rounded to the millimetre). The build refuses a building file whose
  // outline rule b cuts, that has holes, or that a passage crosses, so for
  // every building it accepts this is the outline it draws.
  const asRead = (ring, what, courts = [], more = []) => {
    try {
      return canonicalMultiPolygon([[ring, ...courts], ...more], { label: what, round: true, validate: true });
    } catch (error) {
      fail(`${what}: ${error.message}`);
    }
  };
  const drawn = asRead(ccwRing(massing.outline), "the map's ring");
  for (const m of members) m.plan = asRead(m.ring, `the member ${m.id}`, m.courtyards, m.more);
  for (const m of members) {
    const outside = combine(ClipType.Difference, m.plan, drawn);
    // How deep it reaches: its farthest vertex from the outline's edges. Two
    // rings rounded apart differ by about a millimetre along their shared
    // edges, whatever the area; past CLEAN_M (the build's 1 cm) it is the member's own.
    const edges = drawn.flatMap((polygon) => polygon.flatMap((ring) => ring.map((a, k) => [a, ring[(k + 1) % ring.length]])));
    const depth = Math.max(0, ...outside.flatMap((polygon) => polygon.flatMap((ring) => ring.map((q) => Math.min(...edges.map(([a, b]) => toSegment(q, a, b)))))));
    if (depth > CLEAN_M) listed.push({ what: "parts", reason: `the member ${m.id} reaches ${Math.round(areaOf(outside) * 100) / 100} m² past the outline, up to ${Math.round(depth * 100) / 100} m: clipped to it (as the build draws it)` });
  }
  members.forEach((a, x) => members.slice(x + 1).forEach((b) => {
    const [lo, hi] = [Math.max(a.lo_m, b.lo_m), Math.min(a.hi_m, b.hi_m)];
    if (hi <= lo) return;
    const common = areaOf(intersect(a.plan, b.plan));
    if (common > CLIP_PIECE_MIN_M2) listed.push({ what: "parts", reason: `the members ${a.id} and ${b.id} overlap ${Math.round(common)} m² from ${lo} to ${hi} m: ${a.id}'s look is drawn there (the first in member order)` });
  }));
  for (const m of members.filter((x) => x.lo_m > 0)) {
    let below = [];
    for (const o of members) if (o !== m && o.lo_m < m.lo_m && o.hi_m >= m.lo_m) below = combine(ClipType.Union, below, o.plan);
    const open = areaOf(combine(ClipType.Difference, intersect(m.plan, drawn), below));
    if (open > CLIP_PIECE_MIN_M2) listed.push({ what: "parts", reason: `under ${m.id} from 0 to ${m.lo_m} m, ${Math.round(open)} m² is open air: no member stands below it (the build's rule leaves it so; a podium member in the map would fill it)` });
  }

  // The bands and the pieces.
  const rest = outlineRest(drawn, members.map((m) => m.plan));
  if (!rest.ok) fail(`the outline less its members (${[...ids].join(", ")}) does not clean into simple polygons once rounded to the millimetre (the build refuses it too)`);
  if (rest.slivers_m2 > 0) listed.push({ what: "parts", reason: `slivers of the outline less its members, ${rest.slivers_m2} m², are not drawn (as the build leaves them out)` });
  const outlineMember = { id: "outline", plan: rest.polygons, lo_m: 0, hi_m: H, levels: massing.levels, ev: massing.height.ev };
  const all = [...members, outlineMember];
  let bands;
  try {
    bands = stackBands(all.map((m) => ({ key: m.id, plan: m.plan, lo_m: m.lo_m, hi_m: m.hi_m })), drawn);
  } catch (error) {
    fail(`its height bands: ${error.message}`);
  }
  if (!rest.polygons.length || !bands.some((b) => all.find((m) => m.id === "outline").lo_m <= b.lo_m)) listed.push({ what: "parts", reason: "the outline's part covers nothing: the members fill the outline" });
  // A piece's ring, cleaned as the build cleans its plans (cleanPolygons:
  // millimetres, slivers and near-collinear corners), then corners nearer
  // than the fit record's 5 cm merged.
  const pieceRing = (polygon, what) => {
    // The spikes a boolean leaves where two nearly coincident edges meet
    // (the ring running out and straight back), dropped before the build's
    // cleaning (without it a raised tower with no podium member, turned 23
    // deg, leaves the triangulation an edge crossing another: case K) and
    // from the cleaned ring.
    const despike = (ring) => {
      let pts = ring.filter((q, k) => Math.hypot(...sub(q, ring[(k + ring.length - 1) % ring.length])) > 1e-9);
      for (let changed = true; changed && pts.length > 3;) {
        changed = false;
        for (let k = 0; k < pts.length && pts.length > 3; k += 1) {
          const [a, b, c] = [pts[(k + pts.length - 1) % pts.length], pts[k], pts[(k + 1) % pts.length]];
          const [x, y] = [sub(b, a), sub(c, b)];
          if (dot(x, y) < 0 && Math.abs(cross(x, y)) <= 1e-3 * Math.hypot(...x) * Math.hypot(...y)) {
            pts = pts.filter((q, j) => j !== k);
            changed = true;
            k -= 1;
          }
        }
      }
      return pts;
    };
    const clean = cleanPolygons([polygon.map(despike)]);
    const kept = clean.ok ? clean.polygons.filter((q) => areaOf([q]) >= 1) : [];
    if (kept.length !== 1) fail(`${what}: does not clean into one simple polygon (${clean.ok ? `${kept.length} of at least 1 m²` : "not simple"})`);
    if (kept[0].length > 1) return { holed: kept[0] };
    let ring = despike(ccwRing(kept[0][0]));
    // The build's cleaning drops near-straight corners either way; a
    // reflex one dropped pushes the ring out of its cut, into a sibling
    // piece, past that corner. A corner of the cut lying more than
    // PIECE_OUT_M inside the cleaned ring is put back, on the ring's edge
    // nearest it.
    for (const p of ccwRing(polygon[0])) {
      if (!pointInRing(p, ring)) continue;
      const [d, e] = ring.map((a, k) => [toSegment(p, a, ring[(k + 1) % ring.length]), k]).sort((x, y) => x[0] - y[0])[0];
      if (d > PIECE_OUT_M) ring = [...ring.slice(0, e + 1), p, ...ring.slice(e + 1)];
    }
    for (let changed = true; changed && ring.length > 3;) {
      changed = false;
      for (let k = 0; k < ring.length && ring.length > 3; k += 1) {
        const [a, b, c] = [ring[(k + ring.length - 1) % ring.length], ring[k], ring[(k + 1) % ring.length]];
        // A corner is dropped only where the ring stays inside its cut: a
        // convex one (the chord cuts inward), or a reflex one within
        // PIECE_OUT_M of the chord. Dropping a reflex corner pushes the
        // ring out into a sibling piece, past the SET_BACK_M each stands
        // back from it, and their frames would overlap at one storey's
        // heights (faces in one plane).
        const inside = cross(sub(b, a), sub(c, b)) >= 0 || toSegment(b, a, c) < PIECE_OUT_M;
        if (inside && (Math.hypot(...sub(b, a)) < 0.05 || Math.hypot(...sub(c, b)) < 0.05 || toSegment(b, a, c) < CLEAN_M)) {
          ring = ring.filter((q, x) => x !== k);
          changed = true;
          k -= 1;
        }
      }
    }
    const trouble = ringTrouble(ring);
    if (trouble) fail(`${what}: its cleaned ring is not simple: ${trouble}`);
    return ring;
  };
  // A piece with a hole (a courtyard, or the outline's rest round a member
  // with nothing under it) is cut into simple pieces: by a straight line
  // through the hole along one of the building's axes (its outline's
  // longest edge's, or square to it: not where the ring happens to start),
  // the one cutting less of the piece, until no piece has a hole. The
  // pieces stand side by side as any two do (their cut walls a party wall
  // between siblings). A part of a cut under 1 m² is not drawn, listed.
  const longest = whole.outline.map((p, k) => [p, whole.outline[(k + 1) % whole.outline.length]]).sort(([a, b], [c, d]) => Math.hypot(...sub(d, c)) - Math.hypot(...sub(b, a)))[0];
  const axes = [unit(sub(longest[1], longest[0]))];
  axes.push([-axes[0][1], axes[0][0]]);
  const perimeterOf = (multi) => multi.reduce((sum, polygon) => sum + polygon.reduce((s2, ring) => s2 + ring.reduce((s3, p, k) => s3 + Math.hypot(...sub(ring[(k + 1) % ring.length], p)), 0), 0), 0);
  const holesOf = (multi) => multi.reduce((sum, polygon) => sum + polygon.length - 1, 0);
  const cutThrough = (polygon, what) => {
    const hole = polygon[1];
    const at = mul(hole.reduce((acc, p) => add(acc, p), [0, 0]), 1 / hole.length);
    const xs = polygon[0].map((p) => p[0]);
    const ys = polygon[0].map((p) => p[1]);
    const R = Math.hypot(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)) + 10;
    const tries = axes.map((t) => {
      const n = [-t[1], t[0]];
      const half = (side) => ccwRing([add(at, mul(t, -R)), add(at, mul(t, R)), add(add(at, mul(t, R)), mul(n, side * R)), add(add(at, mul(t, -R)), mul(n, side * R))]);
      const parts = [...intersect([polygon], [[half(1)]]), ...intersect([polygon], [[half(-1)]])];
      return { parts, cut: (perimeterOf(parts) - perimeterOf([polygon])) / 2 };
    }).filter((x) => holesOf(x.parts) < polygon.length - 1).sort((a, b) => a.cut - b.cut);
    if (!tries.length) fail(`${what}: has a hole that no line along the building's axes through it opens: not dressed`);
    return tries[0].parts;
  };
  // The piece's simple rings: pieceRing's, a piece with a hole cut first.
  const pieceRings = (polygon, what, depth = 0) => {
    const ring = pieceRing(polygon, what);
    if (Array.isArray(ring)) return [ring];
    if (depth > 8) fail(`${what}: still has a hole after ${depth} cuts: not dressed`);
    const parts = cutThrough(ring.holed, what);
    for (const part of parts.filter((q) => areaOf([q]) < 1)) listed.push({ what: "parts", reason: `${what}: a part of its cut through a hole, ${r3(areaOf([part]))} m², under 1 m², is not drawn` });
    return parts.filter((part) => areaOf([part]) >= 1).flatMap((part) => pieceRings(part, what, depth + 1));
  };
  const pieces = [];
  for (const band of bands) {
    let taken = [];
    for (const m of all) {
      if (!(m.lo_m <= band.lo_m && m.hi_m >= band.hi_m) || !m.plan.length) continue;
      const region = combine(ClipType.Difference, intersect(m.plan, band.plan), taken);
      taken = combine(ClipType.Union, taken, region);
      region.forEach((polygon) => {
        if (areaOf([polygon]) < 1) {
          listed.push({ what: "parts", reason: `a piece of ${m.id} from ${band.lo_m} to ${band.hi_m} m under 1 m² is not drawn` });
          return;
        }
        const what = `the piece of ${m.id} from ${band.lo_m} to ${band.hi_m} m`;
        const rings = pieceRings(polygon, what);
        if (rings.length > 1) {
          // Round the members standing in its holes; none: a courtyard.
          const inHoles = all.filter((x) => x !== m && x.lo_m <= band.lo_m && x.hi_m >= band.hi_m && x.plan.length && areaOf(intersect(x.plan, polygon.slice(1).map((hole) => [hole]))) > 0);
          const why = inHoles.length ? `round ${inHoles.map((x) => x.id).join(", ")}` : "(a courtyard)";
          listed.push({ what: "parts", reason: `${what} has a hole ${why}: cut into ${rings.length} simple pieces by straight lines through the hole, along the building's axes; the cut walls stand against each other, plain` });
        }
        for (const ring of rings) {
          const same = pieces.find((p) => p.member === m.id && p.hi === band.lo_m && samePlan([[p.ring]], [[ring]]));
          if (same) same.hi = band.hi_m;
          else pieces.push({ member: m.id, ring, lo: band.lo_m, hi: band.hi_m });
        }
      });
    }
  }
  for (const m of all) {
    const own = pieces.filter((p) => p.member === m.id);
    const cuts = [...new Set(own.map((p) => p.lo))].sort((x, y) => x - y).slice(1);
    if (cuts.length) listed.push({ what: "parts", reason: `the member ${m.id} is cut at ${cuts.join(", ")} m into ${own.length} pieces (its plan differs between bands: another member takes part of it, or the build's cleaning moves a corner): its storeys keep one grid, the member's own` });
  }
  // Each piece dressed on its own, in the building's frame.
  const frame = buildingFrame(whole.outline);
  const { origin, u, v, toFrame } = frame;
  const footprint = whole.outline.map(toFrame);
  const outside = (p) => (pointInRing(p, footprint) ? 0 : Math.min(...footprint.map((a, k) => toSegment(p, a, footprint[(k + 1) % footprint.length]))));
  // Piece cuts are geometric. Only a separately described part can ask
  // for another door of the same kind. A failed fit leaves it available.
  const placedByPart = new Map();
  const named = new Map();
  const solids = [];
  const reports = [];
  const near = (p, a, b) => toSegment(p, a, b) < 0.05;
  pieces.forEach((piece, i) => {
    const member = all.find((m) => m.id === piece.member);
    const part = lookOf(piece.member) ?? look.parts.find((p) => p.covers === "outline");
    const count = (named.get(part.id) ?? 0) + 1;
    named.set(part.id, count);
    const id = count === 1 ? part.id : `${part.id}-${count}`;
    const where = `the piece ${id} (${piece.member}, ${piece.lo} to ${piece.hi} m)`;
    try {
      const record = fitRecord(piece.ring);
      // Seen faces: a piece's edge lying on a seen edge of its part's ring.
      const partRing = part.covers === "outline" ? ccwRing(massing.outline) : member.ring;
      const seen = record.ring.map((a, k) => k).filter((k) => {
        const mid = mul(add(record.ring[k], record.ring[(k + 1) % record.ring.length]), 0.5);
        return part.seen_faces.some((e) => near(mid, partRing[e], partRing[(e + 1) % partRing.length]));
      });
      // A part whose family the photos do not show is dressed by rule from
      // the outline's part if that is answered, else from the sibling part
      // with the largest shared wall (byRule).
      const special = (v) => v === "cannot_tell";
      let ruleFrom = null;
      if (special(part.picks.family[0])) {
        const outlinePart = look.parts.find((p) => p.covers === "outline");
        if (outlinePart !== part && !special(outlinePart.picks.family[0])) ruleFrom = { name: `the part ${outlinePart.id}`, picks: outlinePart.picks, walls: outlinePart.walls, base_storeys: outlinePart.base_storeys, tall_ground_storey: outlinePart.tall_ground_storey };
        else {
          const grown = shrunkBy([[piece.ring]], -PARTY_M);
          const best = pieces.map((q, j) => {
            const other = lookOf(q.member);
            if (j === i || !other || special(other.picks.family[0])) return null;
            return { other, shared: areaOf(intersect(grown, [[q.ring]])) };
          }).filter((x) => x && x.shared > 0).sort((a, b) => b.shared - a.shared)[0];
          if (best) ruleFrom = { name: `the part ${best.other.id}`, picks: best.other.picks, walls: best.other.walls, base_storeys: best.other.base_storeys, tall_ground_storey: best.other.tall_ground_storey };
        }
      }
      const pieceLook = { ...look, fit: { outline: record.outline, stands_on: look.fit.stands_on }, seen_faces: seen, part: part.part, picks: structuredClone(part.picks), walls: part.walls, roof: part.roof, not_drawn: [...part.not_drawn], base_storeys: part.base_storeys, tall_ground_storey: part.tall_ground_storey, parts: [], requests: [], ruleFrom };
      const siblings = pieces.filter((q, j) => j !== i).map((q, j) => ({ id: `piece ${j < i ? j : j + 1} (${q.member})`, outline: q.ring, top_m: massing.base.elevation_m + q.hi, bottom_m: massing.base.elevation_m + q.lo, sibling: true, before: j < i }));
      const pieceMassing = { map_id: key, snapshot: massing.snapshot, outline: record.ring, base: massing.base, height: { m: piece.hi, ev: member.ev }, bottom_m: piece.lo, grid_from_m: member.lo_m, grid_top_m: member.hi_m, levels: member.levels ?? null, levels_over_m: member.hi_m - member.lo_m, members: [], stands_on: massing.stands_on, neighbours: [...massing.neighbours, ...siblings], streets: massing.streets };
      const placedDoors = placedByPart.get(part.id) ?? new Set();
      pieceLook.placedDoors = placedDoors;
      const out = drawFacade(pieceLook, pieceMassing, { palette, frame, groundAt, noFrames });
      for (const s of out.solids) if (s.id === "vehicle_entry" || s.id === "service_doors") placedDoors.add(s.id);
      placedByPart.set(part.id, placedDoors);
      for (const s of out.solids) solids.push({ ...s, id: `${id}-${s.id}` });
      reports.push({ part: id, covers: part.covers, z: [piece.lo, piece.hi], report: out.report });
    } catch (error) {
      fail(`${where}: ${error.message.replace(`${key}: `, "")}`);
    }
  });
  // SECOND-PATH(PHP-222): the slit below goes when the pieces share one shape.
  // Side by side, two pieces' walls stand SET_BACK_M in each (their
  // corners, each piece's cleaned on its own, would otherwise overlap by a
  // hair): a slit, per pair, until the pieces are cut from one outline
  // (PHP-222).
  const pairs = new Set();
  reports.forEach((r, i) => r.report.faces.forEach((f) => f.party.filter((x) => x.sibling).forEach((x) => {
    const j = Number(/^piece (\d+) /u.exec(x.neighbour)?.[1]);
    if (Number.isInteger(j) && reports[j]) pairs.add([Math.min(i, j), Math.max(i, j)].join(","));
  })));
  for (const pair of pairs) {
    const [i, j] = pair.split(",").map(Number);
    listed.push({ what: "slit", reason: `the pieces ${reports[i].part} and ${reports[j].part} stand side by side with a ${2 * SET_BACK_M * 1000} mm slit between their walls (${SET_BACK_M * 1000} mm each), until the pieces are cut from one outline (PHP-222)` });
  }
  const total = solids.reduce((sum, s) => sum + s.triangles.length, 0);
  const tag = (list, part) => list.map((x) => ({ ...x, part }));
  const result = {
    key,
    look,
    massing,
    members: [...ids],
    frame: { origin, u, v, toFrame },
    footprint,
    solids,
    report: {
      parts: reports,
      honoured: reports.flatMap((r) => tag(r.report.honoured, r.part)),
      not_drawn: reports.flatMap((r) => tag(r.report.not_drawn, r.part)),
      listed: [...listed, ...reports.flatMap((r) => tag(r.report.listed, r.part))],
      openings: reports.flatMap((r) => tag(r.report.openings, r.part)),
      triangles: total,
      requests: look.requests ?? [],
      checked: null,
    },
  };
  return result;
}

/**
 * A decorated building's far form's colours (docs/LOOKS.md, From afar):
 * its record's boxes (the build's own bands, building-parts.mjs) drawn in
 * the look's colours, one surface per band (`bands`, [{ lo_m, hi_m }] over
 * the look's base; null for a building not in bands: one surface). A
 * band's colour is the mix (mixColour, linear light) of the far mixes of
 * the generated solids standing in it (each solid's far_swatch_mix: its
 * front faces' area per swatch), each weighted by the share of the solid's
 * height inside the band; its roughness and metallic its largest swatch's.
 * Returns [{ colour: [r, g, b] (sRGB bytes), roughness, metallic }]. A band
 * no solid with a far mix stands in is refused, naming it.
 */
// SECOND-PATH(PHP-337): a looked building is drawn textured near and in
// these flat colours far (docs/LOOKS.md, Textures); a texture's mean colour
// is its swatch's, so the two agree.
export function farSurfaces(out, bands, palette = PALETTE) {
  const byId = new Map(palette.swatches.map((s) => [s.id, s]));
  const spans = out.solids.map((s) => {
    const zs = s.vertices.map((p) => p[2]);
    return { lo: Math.min(...zs), hi: Math.max(...zs), mix: s.far_swatch_mix };
  });
  return (bands ?? [{ lo_m: -Infinity, hi_m: Infinity }]).map((band) => {
    const weights = new Map();
    for (const { lo, hi, mix } of spans) {
      const share = bands ? Math.max(0, Math.min(hi, band.hi_m) - Math.max(lo, band.lo_m)) / (hi - lo) : 1;
      if (!(share > 0)) continue;
      for (const m of mix) weights.set(m.swatch, (weights.get(m.swatch) ?? 0) + m.area_m2 * share);
    }
    const list = [...weights].filter(([, w]) => w > 0);
    if (!list.length) throw new Error(`${out.key}: no generated solid with a far colour stands in its band from ${band.lo_m} to ${band.hi_m} m: the band has no colour`);
    const swatchOf = (id) => {
      if (!byId.has(id)) throw new Error(`${out.key}: the swatch ${id} is not in the palette`);
      return byId.get(id);
    };
    const hex = mixColour(list.map(([id, weight]) => ({ colour: swatchOf(id).colour, weight })));
    const largest = swatchOf([...list].sort((p, q) => q[1] - p[1])[0][0]);
    return { colour: [1, 3, 5].map((k) => Number.parseInt(hex.slice(k, k + 2), 16)), roughness: largest.roughness, metallic: largest.metallic };
  });
}

/**
 * The generator's output as a worldkit/building version-1 file: the look's
 * fit record and the massing's base, one solid volume per generated solid,
 * its triangles in parts per swatch, each part naming its swatch (every
 * triangle in one: a volume has no colour of its own), far "none" (drawn near only: from afar the building
 * is its record's boxes, farSurfaces).
 */
export function toBuildingFile(out, palette = PALETTE) {
  // Each part names its swatch; the reader takes its colour, roughness and
  // metallic from the kit's palette (docs/BUILDINGS.md, Colours), so a
  // swatch of `palette` that differs from the kit's is refused.
  const byId = new Map(palette.swatches.map((s) => [s.id, s]));
  const kit = new Map(PALETTE.swatches.map((s) => [s.id, s]));
  const known = (id) => {
    if (!byId.has(id)) throw new Error(`${out.key}: the swatch ${id} is not in the palette`);
    const [s, k] = [byId.get(id), kit.get(id)];
    const differs = !k ? ["id"] : ["colour", "roughness", "metallic"].filter((f) => s[f] !== k[f]);
    if (differs.length) throw new Error(`${out.key}: the swatch ${id} differs from pipeline/kit/palette.json's (${differs.map((f) => `${f} ${s[f]}, the kit's ${k?.[f]}`).join("; ")}): a building file's swatch is read from the kit's palette`);
    return id;
  };
  const { look, massing } = out;
  return {
    format: BUILDING_FORMAT,
    version: BUILDING_VERSION,
    key: look.key,
    written: { model: look.written.model, date: look.written.date, description: `look of ${out.key} by ${look.written.model} (${look.written.date}), catalogue ${look.written.catalogue}${migratedWords(look.written)}, run record ${look.written.run_record}; generated by pipeline/lib/look-facade.mjs` },
    fit: {
      outline: { ...look.fit.outline, ev: "measured: the map's outline (the look's fit record)" },
      ...(look.fit.courtyards ? { courtyards: look.fit.courtyards } : {}),
      members: out.members ?? [],
      stands_on: look.fit.stands_on,
      base: { elevation_m: massing.base.elevation_m, ev: massing.base.ev },
    },
    frame: { origin: "e0.start", u_along: ["e0"] },
    volumes: out.solids.map((s) => {
      const inParts = s.ranges.reduce((n, r) => n + r.ranges.reduce((m, [, count]) => m + count, 0), 0);
      if (inParts !== s.triangles.length) throw new Error(`${out.key}: the generated solid ${s.id} has ${s.triangles.length} triangles, ${inParts} of them in its swatches' parts: a volume has no colour of its own`);
      return {
        id: s.id,
        kind: "solid",
        vertices: s.vertices,
        triangles: s.triangles,
        far: "none",
        parts: s.ranges.map((r) => ({ id: r.swatch.replaceAll(".", "-"), swatch: known(r.swatch), ranges: r.ranges })),
        ev: s.ev,
      };
    }),
  };
}

export { CATALOGUE };
