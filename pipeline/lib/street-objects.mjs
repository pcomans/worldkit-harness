// Street objects (docs/CHUNK_FORMAT.md, Street objects): the mapped points the build draws as
// library objects (a street lamp, a bench, a fire hydrant) at their mapped
// positions, and every other point of a known kind listed by kind and
// count. One kind table (OBJECT_KINDS, which replaced classify.mjs's
// FURNITURE_CLASSES), the variant each tag or the place's palette picks,
// the position checks in their order, and the heading rules with their
// evidence. Pure: the build (build-slice.mjs) gives the geometry and adds
// each object's height from the ground it draws; nothing is moved.

import { bounds, distanceToLine, pointInMultiPolygon } from "./geometry.mjs";
import { TREE_ASSETS, assetOfTaxon, taxonOf } from "./tree-species.mjs";
import { chooseTreeModel, treeHeading } from "./tree-models.mjs";
import { round3 } from "./util.mjs";

// The evidence flags of an object in the tile (docs/CHUNK_FORMAT.md, Tiles,
// Objects): its heading from a rule (or none), and its form from the
// default variant (no tag or palette entry chose it). Its position is
// always the map's node and its height the drawn ground under it.
export const FLAGS = Object.freeze({ heading_guess: 1, form_guess: 2, size_guess: 4 });
// How far a bench looks for a way to face, and for water (nearer than the
// way); how far a lamp looks for a vehicle road to reach its arm over.
export const BENCH_WAY_M = 30;
export const BENCH_WATER_M = 25;
export const LAMP_ROAD_M = 50;

// The one kind table. A kind's index in it is its index in a tile's
// objects section, so an entry is only ever added at the end (the first
// kinds with models came first; the tree came later). Per kind: the map
// tags that select it (any one; a value of null: any value), whether a
// model draws it (true: the harness's own, in library.json; "study": a
// species study made outside the harness, studies/<species>), and for those
// that do its footprint radius (metres, the position checks' disc), the tile
// levels that show it, how far out the game draws it (metres; the earlier
// ranges of treasure-island's street_furniture_kit.gd), whether it casts a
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
    kind: "fire_hydrant", tags: [["emergency", "fire_hydrant"]], model: true, radius_m: 0.25, levels: [0], draw_m: 70, shadow: false,
    variants: [
      { name: "white", default: true, selected_by: "colour=white; the default" },
      { name: "ochre", selected_by: "the place's palette only" },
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

/**
 * The variant of a modelled kind for a point's tags and the place's
 * palette choice for its area (a variant name or null): { variant, index,
 * form: "tag" | "palette" | "guess", why, not_read: ["key=value", ...] }.
 * A tag value that selects no variant (`colour=red`, `lamp_mount=wall`,
 * `material=stone`) is never quietly overruled: the object is drawn as the
 * palette's or the default variant, its form a guess, and the tag listed in
 * `not_read`. A palette naming a variant the kind does not have is refused.
 */
export function chooseVariant(kind, tags, palette) {
  const names = kind.variants.map((v) => v.name);
  if (palette != null && !names.includes(palette)) throw new Error(`${kind.kind}: the palette names ${palette}, which is not one of ${names.join(", ")}`);
  const out = (variant, form, why, notRead = []) => ({ variant, index: names.indexOf(variant), form, why, not_read: notRead });
  // A tag present whose value no variant answers: drawn as the palette's or the default, a guess, the tag listed.
  const unmatched = (tag, fallback) => out(palette ?? fallback, "guess", `${tag} has no variant: drawn as ${palette ?? fallback} (${palette != null ? "the place's palette" : "the default"}), a guess`, [tag]);
  const byPalette = palette != null ? out(palette, "palette", `the place's palette: ${palette}`) : null;
  if (kind.kind === "street_lamp") {
    const mount = tags.lamp_mount;
    if (mount === "bent_mast") return out("L1", "tag", "lamp_mount=bent_mast");
    // L2 stands on a straight pole: the tag agrees with that palette entry.
    if (mount != null && !(mount === "straight_mast" && palette === "L2")) return unmatched(`lamp_mount=${mount}`, "L1");
    return byPalette ?? out("L1", "guess", "no lamp_mount and no palette entry: the default, L1");
  }
  if (kind.kind === "fire_hydrant") {
    if (tags.colour === "white") return out("white", "tag", "colour=white");
    if (tags.colour != null) return unmatched(`colour=${tags.colour}`, "white");
    return byPalette ?? out("white", "guess", "no colour and no palette entry: the default, white");
  }
  if (kind.kind === "bench") {
    if (tags.material === "concrete") return out("concrete", "tag", "material=concrete");
    const notRead = [];
    if (tags.backrest != null && !["yes", "no"].includes(tags.backrest)) notRead.push(`backrest=${tags.backrest}`);
    if (tags.material != null && !["wood", "metal"].includes(tags.material)) notRead.push(`material=${tags.material}`);
    const back = tags.backrest !== "no";
    const material = tags.material === "wood" ? "wood" : "metal";
    const told = ["yes", "no"].includes(tags.backrest) && ["wood", "metal"].includes(tags.material);
    const said = [`backrest=${tags.backrest ?? "(none)"}`, `material=${tags.material ?? "(none)"}`].join(", ");
    return out(`${back ? "back" : "backless"}_${material}`, told ? "tag" : "guess", told ? said : `${said}: the default for what is not given or not read`, notRead);
  }
  if (kind.kind === "tree") {
    // The one rule (tree-species.mjs) the tree derive step reads a species by.
    if (tags.species == null) return byPalette ?? out("unknown", "guess", "no species: the unknown stand-in");
    const asset = assetOfTaxon(taxonOf(tags.species));
    if (asset) return out(asset.variant, "tag", `species=${tags.species}`);
    return unmatched(`species=${tags.species}`, "unknown");
  }
  throw new Error(`${kind.kind}: no variant rule (a kind with a model needs one: street-objects.mjs chooseVariant)`);
}

const COMPASS = ["N", "NNE", "NE", "ENE", "E", "ESE", "SE", "SSE", "S", "SSW", "SW", "WSW", "W", "WNW", "NW", "NNW"];
/** OSM's direction (degrees clockwise from north, 0 to 360, or a compass point N to NNW) as degrees in [0, 360), or null: not read (anything else, 400 or -30 among them). */
export function readDirection(value) {
  if (typeof value !== "string") return null;
  if (/^\d+(?:\.\d+)?$/u.test(value)) return Number(value) <= 360 ? Number(value) % 360 : null;
  const k = COMPASS.indexOf(value);
  return k < 0 ? null : k * 22.5;
}

/** A heading in degrees clockwise from north as the tile stores it: a uint16, 65 536 to the turn. */
export const headingUnits = (deg) => Math.round((((deg % 360) + 360) % 360) / 360 * 65536) % 65536;

// The nearest point of a polyline to p: { point, distance }.
function nearestOnLine(p, line) {
  let best = { point: line[0], distance: Infinity };
  for (let k = 1; k < line.length; k += 1) {
    const [a, b] = [line[k - 1], line[k]];
    const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
    const l2 = dx * dx + dy * dy;
    const t = l2 === 0 ? 0 : Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2));
    const q = [a[0] + t * dx, a[1] + t * dy];
    const d = Math.hypot(p[0] - q[0], p[1] - q[1]);
    if (d < best.distance) best = { point: q, distance: d, along: [dx, dy] };
  }
  return best;
}
// The bearing from p to q, degrees clockwise from north, to 0.1°.
const bearing = (p, q) => {
  const deg = (Math.atan2(q[0] - p[0], q[1] - p[1]) * 180) / Math.PI;
  return Math.round((((deg % 360) + 360) % 360) * 10) / 10 % 360;
};
const rings = (shape) => shape.flatMap((polygon) => polygon.map((ring) => [...ring, ring[0]]));
// Whether a disc (centre p, radius r) meets a multipolygon: p inside it, or
// one of its rings nearer than r.
function discMeets(p, r, shape, box = bounds(shape)) {
  if (p[0] + r < box[0] || p[0] - r > box[2] || p[1] + r < box[1] || p[1] - r > box[3]) return false;
  return pointInMultiPolygon(p, shape) || rings(shape).some((ring) => distanceToLine(p, ring) < r);
}
const metres = (d) => `${round3(Math.round(d * 10) / 10)} m`;

// The heading of a drawn object and where it comes from: { deg, guess, from }.
function headingOf(kind, tags, p, world, id) {
  const direction = tags.direction;
  const read = readDirection(direction);
  if (read != null) return { deg: read, guess: false, from: `direction=${direction}` };
  const notRead = direction != null ? `direction=${direction} not read; ` : "";
  // (The bad tag itself is listed by the caller: judgeObjects, not_read.)
  if (kind.kind === "fire_hydrant") return { deg: 0, guess: true, from: `${notRead}no heading rule for a hydrant: 0` };
  if (kind.kind === "tree") return { deg: treeHeading(id), guess: true, from: `${notRead}a tree faces no way: turned by its id` };
  const nearest = (lines) => lines.map((l) => ({ key: l.key, ...nearestOnLine(p, l.line) })).sort((a, b) => a.distance - b.distance || (a.key < b.key ? -1 : 1))[0] ?? null;
  const facing = (hit) => (hit.distance > 1e-6 ? bearing(p, hit.point) : bearing([0, 0], [hit.along[1], -hit.along[0]]));
  if (kind.kind === "street_lamp") {
    const road = nearest(world.ways.filter((w) => w.vehicle));
    if (road && road.distance <= LAMP_ROAD_M) return { deg: facing(road), guess: true, from: `${notRead}its arm toward the vehicle road ${road.key}, ${metres(road.distance)} off` };
    return { deg: 0, guess: true, from: `${notRead}no vehicle road within ${LAMP_ROAD_M} m: 0` };
  }
  // A bench: the nearest way within 30 m, or water within 25 m if nearer.
  const way = nearest(world.ways);
  const water = nearest([...world.water.flatMap((w) => rings(w.shape).map((line) => ({ key: w.key, line }))), ...world.shores]);
  const wayIn = way && way.distance <= BENCH_WAY_M ? way : null;
  const waterIn = water && water.distance <= BENCH_WATER_M ? water : null;
  if (waterIn && (!wayIn || waterIn.distance < wayIn.distance)) return { deg: facing(waterIn), guess: true, from: `${notRead}faces the water ${waterIn.key}, ${metres(waterIn.distance)} off` };
  if (wayIn) return { deg: facing(wayIn), guess: true, from: `${notRead}faces the way ${wayIn.key}, ${metres(wayIn.distance)} off` };
  return { deg: 0, guess: true, from: `${notRead}no way within ${BENCH_WAY_M} m and no water within ${BENCH_WATER_M} m: 0` };
}

// Why an object is indoors, or null: indoor=yes or any level tag.
const indoorWhy = (tags) => (tags.indoor === "yes" ? "indoor=yes" : tags.level != null ? `level=${tags.level}` : null);

/**
 * The street objects of a build: points [{ id (map id), at: [x, y] plan
 * metres, tags }] judged against the world as built: { quarterAt(p) ->
 * { name, code } or null (not in a cell built: ignored), buildings, pieces,
 * water, decks, carriageways: [{ key, shape (multipolygon, plan metres) }],
 * seaAt(p, r) -> why or null (the place's sea under the disc), ways: [{ key,
 * line, vehicle }] (the drawn roads' centre lines, for the headings),
 * shores: [{ key, line }] (the sea's edges, for a bench's heading),
 * palette: [{ name, shape, choices: { kind: variant } }] (the first area
 * holding the anchor that names the kind) }. In order: a kind without a
 * model is listed no_model; indoor (indoor=yes, a level tag); its disc
 * inside a drawn building (inside_building) or a hand-made piece's footprint
 * (in_piece), on water (on_water), on a deck or bridge (on_deck), on the
 * vehicle roads' ribbons (on_carriageway); else drawn, where the map puts
 * it. A tree's model is one of `world.treeModels` (Map variant -> models,
 * tree-models.mjs readTreeModels) by its trunk size (chooseTreeModel).
 * Returns { drawn: [{ id, kind, kind_index, variant, variant_index,
 * model_index, at, quarter, cell, heading_deg, heading_from, form_from,
 * model_from (a tree), flags, evidence }],
 * listed: [{ id, kind, reason, why, at }], counts: { kind: { drawn, listed:
 * { reason: n } } } }, each list sorted by map id.
 */
export function judgeObjects(points, world) {
  const drawn = [];
  const listed = [];
  const counts = {};
  const count = (kind) => (counts[kind] ??= { drawn: 0, listed: {} });
  const list = (p, kind, reason, why) => {
    listed.push({ id: p.id, kind: kind.kind, reason, why, at: p.at.map(round3) });
    count(kind.kind).listed[reason] = (count(kind.kind).listed[reason] ?? 0) + 1;
  };
  const hit = (items, p, r) => items.find((item) => discMeets(p, r, item.shape, item.box ??= bounds(item.shape))) ?? null;
  for (const p of [...points].sort((a, b) => compareIds(a.id, b.id))) {
    const kind = objectKind(p.tags);
    if (!kind) continue;
    const quarter = world.quarterAt(p.at);
    if (!quarter) continue;
    if (!kind.model) {
      list(p, kind, "no_model", `${kind.kind} has no model yet`);
      continue;
    }
    const indoor = indoorWhy(p.tags);
    if (indoor) {
      list(p, kind, "indoor", indoor);
      continue;
    }
    const r = kind.radius_m;
    const building = hit(world.buildings, p.at, r);
    if (building) {
      list(p, kind, "inside_building", `within ${r} m of the building ${building.key}`);
      continue;
    }
    const piece = hit(world.pieces, p.at, r);
    if (piece) {
      list(p, kind, "in_piece", `within ${r} m of the piece ${piece.key}'s footprint (the piece draws what stands there)`);
      continue;
    }
    const water = hit(world.water, p.at, r);
    const sea = water ? null : world.seaAt(p.at, r);
    if (water || sea) {
      list(p, kind, "on_water", water ? `within ${r} m of the water ${water.key}` : sea);
      continue;
    }
    const deck = hit(world.decks, p.at, r);
    if (deck) {
      list(p, kind, "on_deck", `within ${r} m of the deck or bridge ${deck.key}`);
      continue;
    }
    const road = hit(world.carriageways, p.at, r);
    if (road) {
      list(p, kind, "on_carriageway", `within ${r} m of the vehicle road ${road.key}'s ribbon`);
      continue;
    }
    const area = world.palette.find((a) => a.choices[kind.kind] != null && pointInMultiPolygon(p.at, a.shape));
    const variant = chooseVariant(kind, p.tags, area ? area.choices[kind.kind] : null);
    const heading = headingOf(kind, p.tags, p.at, world, p.id);
    // A tree's model: one of its variant's (docs/TREE_MODELS.md) by its trunk's size.
    let model = { index: 0, scale: 1, size: null, from: null };
    if (kind.kind === "tree") {
      const models = world.treeModels?.get(variant.variant);
      if (!models) throw new Error(`tree ${p.id}: no models of ${variant.variant} given (tree-models.mjs readTreeModels)`);
      model = chooseTreeModel(models, p.tree?.dbh_cm ?? null, p.id, [...world.treeModels.values()].flat());
    }
    const notRead = [...(p.tags.direction != null && readDirection(p.tags.direction) == null ? [`direction=${p.tags.direction}`] : []), ...variant.not_read];
    const flags = (heading.guess ? FLAGS.heading_guess : 0) | (variant.form === "guess" ? FLAGS.form_guess : 0) | (model.size === "guess" ? FLAGS.size_guess : 0);
    drawn.push({
      id: p.id, kind: kind.kind, kind_index: KIND_INDEX.get(kind.kind), variant: variant.variant, variant_index: variant.index, model_index: model.index, scale: model.scale, at: p.at.map(round3), quarter: quarter.name, cell: quarter.cell,
      heading_deg: heading.deg, heading_from: heading.from, form_from: area && variant.form === "palette" ? `${variant.why} (area ${area.name})` : variant.why, flags,
      ...(model.from ? { model_from: model.from } : {}),
      evidence: { position: "measured", height: "the drawn ground", heading: heading.guess ? "guess" : "measured", form: variant.form, ...(model.size ? { size: model.size } : {}) },
      ...(notRead.length ? { tags_not_read: notRead } : {}),
      // A tree's size and where its position and species came from (the tree list).
      ...(p.tree ? { tree: p.tree } : {}),
    });
    count(kind.kind).drawn += 1;
  }
  return { drawn, listed, counts };
}

// Map ids in order: by type (n, w, r) then number; anything else (a tree
// list's inventory:<id>) as text, before them.
export function compareIds(a, b) {
  const [ma, mb] = [/^([nwr])(\d+)$/u.exec(a), /^([nwr])(\d+)$/u.exec(b)];
  if (ma && mb) return "nwr".indexOf(ma[1]) - "nwr".indexOf(mb[1]) || Number(ma[2]) - Number(mb[2]);
  return a < b ? -1 : a > b ? 1 : 0;
}
