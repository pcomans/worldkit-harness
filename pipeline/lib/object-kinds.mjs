// The street objects' kind table and which kind a mapped point is
// (docs/CHUNK_FORMAT.md, Street objects). Apart from how they are placed
// (street-objects.mjs): classify.mjs reads the table, and saved roads are
// bound to classify.mjs.

import { TREE_ASSETS } from "./tree-species.mjs";

// The one kind table. A kind's index in it is its index in a tile's
// objects section, so an entry is only ever added at the end (the first
// kinds with models came first; the tree came later). Per kind: the map
// tags that select it (any one; a value of null: any value), whether a
// model draws it (true: the harness's own, in library.json; "study": a
// species study made outside the harness, studies/<species>), and for those
// that do its footprint radius (metres, the position checks' disc), the tile
// levels that show it, how far out the game draws it (metres; the earlier
// ranges of treasure-island's street furniture), whether it casts a
// sun shadow (the tall ones) and its variants,
// each with what selects it. A point of a kind without a model is listed by
// kind and count; a point of no kind here is ignored.
// Variant selection, in this order (chooseVariant): a tag that names one;
// the place's palette for the area holding the anchor (docs/PLACE.md,
// object_palette); the default, its form then a guess.
export const OBJECT_KINDS = Object.freeze([
  Object.freeze({
    kind: "street_lamp", tags: [["highway", "street_lamp"]], model: true, radius_m: 0.25, levels: [0, 1], draw_m: 320, shadow: true,
    variants: [
      { name: "L1", default: true, selected_by: "lamp_mount=bent_mast; the default (a lamp_mount naming another form, or none, is drawn as L1, its form a guess)" },
      { name: "L2", selected_by: "the place's palette only" },
    ],
  }),
  Object.freeze({
    kind: "bench", tags: [["amenity", "bench"]], model: true, radius_m: 0.9, levels: [0], draw_m: 100, shadow: false,
    variants: [
      { name: "back_metal", default: true, selected_by: "backrest other than no and material=metal; the default for a tag not given or not one of these" },
      { name: "back_wood", selected_by: "backrest other than no and material=wood" },
      { name: "backless_metal", selected_by: "backrest=no and material=metal (the default material)" },
      { name: "backless_wood", selected_by: "backrest=no and material=wood" },
      { name: "concrete", selected_by: "material=concrete (a plain block, backrest not read)" },
    ],
  }),
  Object.freeze({
    kind: "fire_hydrant", tags: [["emergency", "fire_hydrant"]], model: true, radius_m: 0.25, levels: [0], draw_m: 100, shadow: false,
    variants: [
      { name: "white", default: true, selected_by: "the place's hydrant list: low pressure; colour=white; the default" },
      { name: "ochre", selected_by: "the place's palette only" },
      ...["blue", "red", "black"].map((top) => ({ name: `high_${top}`, selected_by: `the place's hydrant list: high pressure, its top ${top}` })),
    ],
  }),
  // Known kinds without a model yet: listed by kind and count (no_model).
  ...[
    ["waste_basket", [["amenity", "waste_basket"]]],
    ["bicycle_parking", [["amenity", "bicycle_parking"]]],
    ["bollard", [["barrier", "bollard"]]],
    ["drinking_water", [["amenity", "drinking_water"]]],
    ["picnic_table", [["leisure", "picnic_table"]]],
    ["post_box", [["amenity", "post_box"]]],
    ["utility_pole", [["power", "pole"]]],
    ["street_cabinet", [["man_made", "street_cabinet"]]],
    ["bus_stop", [["highway", "bus_stop"]]],
    ["information_board", [["tourism", "information", ["board", "map"]]]],
    ["traffic_signals", [["highway", "traffic_signals"]]],
    ["traffic_sign", [["traffic_sign", null], ["highway", "stop"], ["highway", "give_way"]]],
    ["traffic_calming", [["traffic_calming", null]]],
  ].map(([kind, tags]) => Object.freeze({ kind, tags, model: false })),
  // A tree (docs/CHUNK_FORMAT.md, Trees): placed from the place's tree list
  // (the world tree's trees.json files, pipeline/derive-trees.mjs), never
  // from the map's points directly. Its variant is its species' study
  // (tree-species.mjs TREE_ASSETS), or `unknown`: a tree whose species is
  // not known or has no study, drawn to stand out. Its size (trunk
  // diameter) is the list's.
  Object.freeze({
    kind: "tree", tags: [["natural", "tree"]], model: "study", radius_m: 0.3, levels: [0, 1], draw_m: 400, shadow: true,
    variants: [
      ...TREE_ASSETS.map((a) => ({ name: a.variant, study: a.study, selected_by: `species=${a.taxa.join(" or ")}` })),
      { name: "unknown", default: true, selected_by: "a species with no study, or none: the unknown stand-in, drawn to stand out" },
    ],
  }),
]);
export const KIND_INDEX = new Map(OBJECT_KINDS.map((k, index) => [k.kind, index]));

// A tag [key, value] matches: value null any value; a third entry: the
// values the `information` key must hold (only the board's).
const matches = (tags, [key, value, information]) => tags[key] != null && (value == null || tags[key] === value) && (!information || information.includes(tags.information));

/** The kind table's entry for a point's tags (the first that matches), or null: not a street object. */
export const objectKind = (tags) => OBJECT_KINDS.find((k) => k.tags.some((t) => matches(tags, t))) ?? null;
