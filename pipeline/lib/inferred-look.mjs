// A look for a building nobody has looked at (docs/LOOKS.md, Inferred looks):
// the answers of a dressed building near it of about its height and size,
// else plain answers by its height and size. Always a guess, listed as one
// (todo.json inferred_looks); a look.json for the building replaces it.

import { createHash } from "node:crypto";

import { readLook, CATALOGUE, LOOK_FORMAT, LOOK_VERSION } from "./look-file.mjs";
import { fitRecord } from "./look-facade.mjs";
import { within as inReach } from "./reach.mjs";
import { stableJson } from "./util.mjs";

export const INFERRED_LOOK = Object.freeze({
  near_m: 150, // a donor's middle at most this far from every corner of the building
  height_ratio: 1.5, // its height within this factor
  area_ratio: 4, // its outline's area within this factor
  donors: 12, // one of this many nearest, by the building's key, so neighbours differ
  at_large: 6, // paint worn anywhere counts as this many near buildings
  min_height_m: 3.5, // lower: a shed or a kiosk, left a box
  min_area_m2: 25,
});

const within = (a, b, ratio) => a <= b * ratio && b <= a * ratio;
const pick = (...ids) => ({ pick: ids });
const zones = (base, body, top = "same_as_body") => ({ base: pick(base), body: pick(body), top: pick(top) });

// The same key always gives the same number (FNV-1a).
function keyNumber(key) {
  let h = 0x811c9dc5;
  for (const c of key) h = Math.imul(h ^ c.codePointAt(0), 0x01000193) >>> 0;
  return h;
}

// Structures without storeys or windows, by the map's building value.
const NO_FRONT = new Set(["roof", "carport", "canopy", "gazebo", "shelter", "picnic_shelter", "pagoda", "tent", "tower", "water_tower", "silo", "grain_silo", "tank", "storage_tank", "chimney", "cooling_tower", "lighthouse", "windmill", "city_gate", "wall", "gasometer", "digester", "cistern", "bunker",
  "container", "greenhouse", "glasshouse", "garage", "garages", "shed", "hut", "barn", "transformer_tower", "bridge", "stadium", "grandstand", "ship", "barge", "houseboat", "construction", "ruins"]);

/** Whether the map's tags leave room for a guessed front. */
export const mayHaveFront = (tags) => !NO_FRONT.has(tags.building) && !tags.man_made;

// From here up a ground storey of its own leaves room for another over it.
const STOREYS_M = 7.5;

/** Plain answers by size alone: a hall (low and wide), a house or a block (to 25 m), a tower. */
export function plainAnswers({ key, height_m, area_m2 }) {
  const hall = height_m < 15 && area_m2 >= 1500;
  const tower = height_m >= 25;
  const colours = ["cream", "light_grey", "beige", "white"];
  return {
    family: pick("plain_utilitarian"),
    base_height: height_m >= STOREYS_M && !hall ? { ...pick("one_storey"), tall_ground_storey: false } : pick("no_distinct_base"),
    wall_material: zones("same_as_body", tower ? "smooth_panel" : "painted_smooth"),
    wall_colour: zones("same_as_body", colours[keyNumber(key) % colours.length]),
    window_arrangement: zones("same_as_body", tower ? "grid_infill" : "punched"),
    window_shape: pick(hall || tower ? "wide" : "upright"),
    window_panes: pick(hall ? "small_pane_grid" : tower ? "plain" : "sash"),
    frame_colour: pick(tower ? "dark" : "light"),
    glass_look: pick("ordinary"),
    relief: pick("flat"),
    ornament: pick("plain"),
    ground_frontage: pick(hall ? "vehicle_entry" : tower ? "large_glazing" : "ordinary_windows"),
    main_entrance: pick("flush"),
    roofline: pick("plain_parapet"),
    ...Object.fromEntries(["rooftop_features", "roof_material", "roof_colour", "roof_shape", "ridge_axis"].map((id) => [id, pick("cannot_tell")])),
    projections: pick("none"),
    side_walls: pick("cannot_tell"),
    second_part: pick("none"),
  };
}

// The dressed buildings near `building` of about its height and size, nearest first.
const nearLike = (building, ring, dressed, rule) => inReach(rule.near_m, ring, dressed, "a guessed front")
    .filter((d) => within(d.height_m, building.height_m, rule.height_ratio) && within(d.area_m2, building.area_m2, rule.area_ratio))
    .map((d) => ({ d, m: Math.hypot(d.at[0] - building.at[0], d.at[1] - building.at[1]) }))
    .sort((a, b) => a.m - b.m || (a.d.key < b.d.key ? -1 : 1))
    .map(({ d }) => d);

/** The dressed building `building` ({ key, at: [x, y], height_m, area_m2 }), whose outline is `ring`, borrows from, or null. dressed: such buildings. */
export function donorOf(building, ring, dressed, rule = INFERRED_LOOK) {
  const near = nearLike(building, ring, dressed, rule).slice(0, rule.donors);
  return near.length ? near[keyNumber(building.key) % near.length] : null;
}

/** The wall materials that are painted: their colour is one owner's choice. */
export const PAINTED = new Set(["painted_smooth", "wood_siding", "metal_sheet"]);
const bodyOf = (answers, id) => answers[id].body.pick[0];

/** The place's `paint_shares`, checked: a place with a painted look among `dressed` must state them, in the catalogue's words. */
export function sharesOf({ paint_shares: shares }, dressed) {
  const words = CATALOGUE.parameters.find(({ id }) => id === "wall_colour").values.filter(({ hex }) => hex).map(({ id }) => id);
  const unknown = Object.keys(shares ?? {}).filter((colour) => !words.includes(colour));
  if (unknown.length) throw new Error(`place.paint_shares: no such wall colour: ${unknown.join(", ")}`);
  if (!shares && dressed.some(({ answers }) => PAINTED.has(bodyOf(answers, "wall_material")))) throw new Error("the place has painted buildings but no paint_shares: count them with node tools/paint-shares.mjs <place.json> --write");
  return shares;
}

/** The colour of a guessed building's main wall. A painted one wears what the painted buildings near it wear, each counted once, and what paint is worn in the whole place (`shares`, place.json `paint_shares`) counts as much as `rule.at_large` of them. */
export function paintOf(building, ring, donor, dressed, shares, rule = INFERRED_LOOK) {
  if (!PAINTED.has(bodyOf(donor.answers, "wall_material"))) return bodyOf(donor.answers, "wall_colour");
  const worn = nearLike(building, ring, dressed, rule).filter((d) => PAINTED.has(bodyOf(d.answers, "wall_material"))).map((d) => bodyOf(d.answers, "wall_colour")).filter((c) => c !== "cannot_tell");
  const at = keyNumber(`${building.key} near`) % (worn.length + rule.at_large);
  if (at < worn.length) return worn[at];
  let left = keyNumber(`${building.key} paint`) % Object.values(shares).reduce((sum, n) => sum + n, 0);
  return Object.entries(shares).find(([, n]) => (left -= n) < 0)[0];
}

/** The look of one building: { look, from }; `from` is the donor's key, or null for plain answers. */
export function inferredLook(building, { ring, courtyards = [], stands_on }, dressed, shares) {
  const donor = donorOf(building, ring, dressed);
  // What belongs to the donor's own shape stays with it: its second part and its roof's form.
  const answers = donor
    ? { ...donor.answers, wall_colour: { ...donor.answers.wall_colour, body: pick(paintOf(building, ring, donor, dressed, shares)) }, roof_shape: pick("cannot_tell"), ridge_axis: pick("cannot_tell"), second_part: pick("none") }
    : plainAnswers(building);
  const { ring: _, ...fit } = fitRecord(ring, courtyards);
  const written = donor?.written ?? { model: "inferred-look", date: CATALOGUE.date, catalogue: CATALOGUE.version, run_record: `sha256:${createHash("sha256").update(stableJson(answers)).digest("hex")}` };
  const look = readLook({
    format: LOOK_FORMAT, version: LOOK_VERSION,
    key: { map_id: building.key, snapshot: donor?.snapshot ?? CATALOGUE.date },
    written, fit: { ...fit, stands_on }, seen_faces: [],
    parts: [{ id: "whole", covers: "outline", answers }],
  }, `the inferred look of ${building.key}`);
  return { look, from: donor?.key ?? null };
}
