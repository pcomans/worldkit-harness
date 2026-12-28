// Street objects (docs/CHUNK_FORMAT.md, Street objects): the mapped points the build draws as
// library objects (a street lamp, a bench, a fire hydrant) at their mapped
// positions, and every other point of a known kind listed by kind and
// count. One kind table (object-kinds.mjs OBJECT_KINDS, which replaced classify.mjs's
// FURNITURE_CLASSES), the variant each tag or the place's palette picks,
// the position checks in their order, and the heading rules with their
// evidence. The build (build-slice.mjs) gives the geometry and adds
// each object's height from the ground it draws. Nothing is moved but a
// hydrant, to the curb it stands at (curbside).

import { bounds, distanceToLine, pointInMultiPolygon } from "./geometry.mjs";
import { KIND_INDEX, OBJECT_KINDS, objectKind } from "./object-kinds.mjs";
import { reach } from "./reach.mjs";
import { assetOfTaxon, taxonOf } from "./tree-species.mjs";
import { chooseTreeModel, readTreeModels, treeHeading } from "./tree-models.mjs";
import { round3 } from "./util.mjs";

// The evidence flags of an object in the tile (docs/CHUNK_FORMAT.md, Tiles,
// Objects): its heading from a rule (or none), and its form from the
// default variant (no tag or palette entry chose it). Its position is the
// map's node, or a guess (a planted tree, planted-trees.mjs; a hydrant put at its curb), and its height
// the drawn ground under it.
export const FLAGS = Object.freeze({ heading_guess: 1, form_guess: 2, size_guess: 4, position_guess: 8 });
// How far a bench looks for a way to face, and for water (nearer than the
// way); how far a lamp looks for a vehicle road to reach its arm over.
export const BENCH_WAY_M = 30;
export const BENCH_WATER_M = 25;
export const LAMP_ROAD_M = 50;
// A hydrant stands at the curb: its middle this far behind the drawn edge of
// the road (its widest outlet clears it). A list's positions are off by
// metres and the drawn road is not as wide as the real one everywhere, so it is moved
// there, by at most this much: a mapped or high-pressure one is placed well,
// an ordinary one of an inventory less so (hydrant-inventory.mjs).
export const HYDRANT_BEHIND_M = 0.55;
export const HYDRANT_MOVE_M = 8;
export const LOW_MOVE_M = 15;
// Two hydrants keep this far apart.
const HYDRANT_APART_M = 1;
const HYDRANT_RADIUS_M = OBJECT_KINDS[KIND_INDEX.get("fire_hydrant")].radius_m;
// A service way's curb counts as this much farther. With another street this
// near behind it, a street's curb is a median's.
const SERVICE_BEHIND_M = 5;
const MEDIAN_M = 8;

/**
 * The variant of a modelled kind for a point's tags and the place's
 * palette choice for its area (a variant name or null): { variant, index,
 * form: "tag" | "palette" | "guess", why, not_read: ["key=value", ...] }.
 * A tag value that selects no variant (`colour=red`, `lamp_mount=wall`,
 * `material=stone`) is never quietly overruled: the object is drawn as the
 * palette's or the default variant, its form a guess, and the tag listed in
 * `not_read`. A hydrant of the place's list (`hydrant`: its pressure and top,
 * derive-hydrants.mjs) is the one of its network. A palette naming a variant
 * the kind does not have is refused.
 */
export function chooseVariant(kind, tags, palette, hydrant) {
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
    const high = hydrant?.pressure === "high";
    // What the map says of its colours that is not how it is drawn.
    const notRead = Object.entries({ colour: "white", "bonnet:colour": high ? hydrant.top : "white" }).filter(([tag, drawn]) => tags[tag] != null && tags[tag] !== drawn).map(([tag]) => `${tag}=${tags[tag]}`);
    if (high) return out(`high_${hydrant.top}`, hydrant.top_from === "zone" ? "guess" : "tag", `high pressure (the hydrant list), its top ${hydrant.top} (${hydrant.top_from})`, notRead);
    if (tags.colour === "white") return out("white", "tag", "colour=white", notRead);
    if (notRead.length) return { ...unmatched(notRead.join(", "), "white"), not_read: notRead };
    return byPalette ?? out("white", "guess", `${hydrant?.pressure === "low" ? "low pressure (the hydrant list), " : ""}no colour and no palette entry: the default, white`);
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
export const discNearBox = (p, r, box) => p[0] + r >= box.min_x && p[0] - r <= box.max_x && p[1] + r >= box.min_y && p[1] - r <= box.max_y;
// Whether a disc (centre p, radius r) meets a multipolygon: p inside it, or
// one of its rings nearer than r.
export function discMeets(p, r, shape, box = bounds(shape)) {
  if (!discNearBox(p, r, box)) return false;
  return pointInMultiPolygon(p, shape) || rings(shape).some((ring) => distanceToLine(p, ring) < r);
}
const metres = (d) => `${round3(Math.round(d * 10) / 10)} m`;

/**
 * Where a hydrant at `p` stands at the curb: { at, way, moved_m, faces: the
 * spot of the street's centre line it looks at }, or null
 * where no street's edge is within `far`. ways: the drawn roads; blocked(at):
 * whether something stands there. The nearest free spot HYDRANT_BEHIND_M
 * behind a street's edge, on the side `p` is on: a service way's counts as
 * SERVICE_BEHIND_M farther, never a motorway's or a track's. Where that side
 * is a median, across the street, if a spot there is free.
 */
export function curbside(p, ways, far, blocked) {
  reach(2 * far + MEDIAN_M, "A hydrant's curb");
  const spots = [], streets = ways.filter((w) => w.vehicle === "street");
  for (const { key, line, width_m: width, vehicle } of ways.filter((w) => w.vehicle === "street" || w.vehicle === "service")) {
    const out = width / 2 + HYDRANT_BEHIND_M;
    for (let k = 1; k < line.length; k += 1) {
      const [a, b] = [line[k - 1], line[k]], length = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (length < 1e-6) continue;
      const u = [(b[0] - a[0]) / length, (b[1] - a[1]) / length], v = [p[0] - a[0], p[1] - a[1]];
      const along = v[0] * u[0] + v[1] * u[1], off = v[1] * u[0] - v[0] * u[1];
      if (Math.abs(Math.abs(off) - out) > far || along < -far || along > length + far) continue;
      const tried = new Set();
      for (let step = -far; step <= far; step += 1) {
        const t = Math.max(0, Math.min(length, along + step));
        if (tried.has(t)) continue;
        tried.add(t);
        const faces = [a[0] + t * u[0], a[1] + t * u[1]];
        for (const side of [1, -1]) {
          const n = [-side * u[1], side * u[0]];
          const at = [faces[0] + out * n[0], faces[1] + out * n[1]], moved = Math.hypot(at[0] - p[0], at[1] - p[1]);
          if (moved <= far) spots.push({ at, way: key, moved_m: round3(moved), faces, n, vehicle, across: side !== (off < 0 ? -1 : 1), cost: moved + (vehicle === "service" ? SERVICE_BEHIND_M : 0) });
        }
      }
    }
  }
  const median = ({ at, n, vehicle }) => {
    if (vehicle !== "street") return false;
    for (let m = 1; m <= MEDIAN_M; m += 1) {
      const q = [at[0] + m * n[0], at[1] + m * n[1]];
      if (streets.some((w) => distanceToLine(q, w.line) < w.width_m / 2)) return true;
    }
    return false;
  };
  const free = spots.sort((x, y) => x.cost - y.cost || (x.way < y.way ? -1 : x.way > y.way ? 1 : 0)).filter(({ at }) => !blocked(at));
  const here = free.filter((s) => !s.across);
  const spot = here.find((s) => !median(s)) ?? (here.length ? free.find((s) => s.across && !median(s)) : null) ?? here[0];
  return spot ? { at: spot.at, way: spot.way, moved_m: spot.moved_m, faces: spot.faces } : null;
}

// The heading of a drawn object and where it comes from: { deg, guess, from }.
function headingOf(kind, tags, p, world, id, curb) {
  const direction = tags.direction;
  const read = readDirection(direction);
  if (read != null) return { deg: read, guess: false, from: `direction=${direction}` };
  const notRead = direction != null ? `direction=${direction} not read; ` : "";
  // (The bad tag itself is listed by the caller: judgeObjects, not_read.)
  if (curb) return { deg: bearing(p, curb.faces), guess: true, from: `${notRead}faces the street ${curb.way} from its curb` };
  if (kind.kind === "tree") return { deg: treeHeading(id), guess: true, from: `${notRead}a tree faces no way: turned by its id` };
  const nearest = (lines) => lines.map((l) => ({ key: l.key, ...nearestOnLine(p, l.line) })).sort((a, b) => a.distance - b.distance || (a.key < b.key ? -1 : 1))[0] ?? null;
  const facing = (hit) => (hit.distance > 1e-6 ? bearing(p, hit.point) : bearing([0, 0], [hit.along[1], -hit.along[0]]));
  if (kind.kind === "street_lamp" || kind.kind === "fire_hydrant") {
    const road = nearest(world.ways.filter((w) => w.vehicle));
    if (road && road.distance <= LAMP_ROAD_M) return { deg: facing(road), guess: true, from: `${notRead}${kind.kind === "street_lamp" ? "its arm toward" : "faces"} the vehicle road ${road.key}, ${metres(road.distance)} off` };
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

// Why an object is indoors, or null: indoor=yes or any level tag. A hydrant's level=0 is the street's.
const indoorWhy = (tags) => (tags.indoor === "yes" ? "indoor=yes" : tags.level != null && !(tags.level === "0" && tags.emergency === "fire_hydrant") ? `level=${tags.level}` : null);

/** What says how a place's objects look: its palette (docs/PLACE.md,
 * object_palette) in plan metres and the tree models in `dir` (left out: this
 * checkout's), every file's content checked. */
export function objectLooks(place, projection, dir) {
  return {
    treeModels: readTreeModels(OBJECT_KINDS.find((k) => k.kind === "tree").variants.map((v) => v.name), dir ? { dir, checkHashes: true } : undefined).byVariant,
    palette: (place.object_palette ?? []).map(({ name, outline, ...choices }) => ({ name, shape: [[outline.map((p) => projection.toPlan(p))]], choices })),
  };
}

/**
 * How a point of a kind with a model is drawn, wherever it stands: its fields
 * in judgeObjects's `drawn` but `at`, `quarter` and `cell`. Of `world` a tree
 * reads the palette and the tree models alone, so its kind, model and size can
 * be chosen again in a finished world (update-world.mjs).
 */
export function drawnAs(kind, p, world) {
  const area = p.planted ? null : world.palette.find((a) => a.choices[kind.kind] != null && pointInMultiPolygon(p.at, a.shape));
  const variant = p.planted
    ? { variant: p.planted.variant, index: kind.variants.findIndex((v) => v.name === p.planted.variant), form: "guess", why: "planted by rule in a mapped wood", not_read: [] }
    : chooseVariant(kind, p.tags, area ? area.choices[kind.kind] : null, p.hydrant);
  const heading = headingOf(kind, p.tags, p.at, world, p.id, p.curb);
  // A tree's model: one of its variant's (docs/TREE_MODELS.md) by its trunk's size.
  let model = { index: 0, scale: 1, size: null, from: null };
  if (kind.kind === "tree") {
    const models = world.treeModels?.get(variant.variant);
    if (!models) throw new Error(`tree ${p.id}: no models of ${variant.variant} given (tree-models.mjs readTreeModels)`);
    model = p.planted
      ? { ...chooseTreeModel([models[p.planted.model]], null, p.id), index: p.planted.model, from: "one of those with room to stand, by its id" }
      : chooseTreeModel(models, p.tree?.dbh_cm ?? null, p.id, [...world.treeModels.values()].flat());
  }
  const notRead = [...(p.tags.direction != null && readDirection(p.tags.direction) == null ? [`direction=${p.tags.direction}`] : []), ...variant.not_read];
  const flags = (heading.guess ? FLAGS.heading_guess : 0) | (variant.form === "guess" ? FLAGS.form_guess : 0) | (model.size === "guess" ? FLAGS.size_guess : 0) | (p.planted || p.curb ? FLAGS.position_guess : 0);
  return {
    id: p.id, kind: kind.kind, kind_index: KIND_INDEX.get(kind.kind), variant: variant.variant, variant_index: variant.index, model_index: model.index, scale: model.scale,
    heading_deg: heading.deg, heading_from: heading.from, form_from: area && variant.form === "palette" ? `${variant.why} (area ${area.name})` : variant.why, flags,
    ...(model.from ? { model_from: model.from } : {}),
    evidence: { position: p.planted || p.curb ? "guess" : "measured", height: "the drawn ground", heading: heading.guess ? "guess" : "measured", form: variant.form, ...(model.size ? { size: model.size } : {}) },
    ...(notRead.length ? { tags_not_read: notRead } : {}),
    // A tree's size and where its position and species came from (the tree list).
    ...(p.tree ? { tree: p.tree } : {}),
    // A hydrant's network and top (the hydrant list), and how far it was moved to its curb.
    ...(p.hydrant ? { hydrant: p.hydrant } : {}), ...(p.curb ? { moved_m: p.curb.moved_m } : {}),
    ...(p.planted ? { wood: p.planted.wood } : {}),
  };
}

/**
 * The street objects of a build: points [{ id (map id), at: [x, y] plan
 * metres, tags }] judged against the world as built: { quarterAt(p) ->
 * { name, code } or null (not in a cell built: ignored), buildings, pieces,
 * openings, water, decks, carriageways: [{ key, shape (multipolygon, plan metres) }],
 * seaAt(p, r) -> why or null (the place's sea under the disc), ways: [{ key,
 * line, width_m, vehicle: "street", "service", "other" or false }] (the drawn roads'
 * centre lines, for the headings and a hydrant's curb),
 * shores: [{ key, line }] (the sea's edges, for a bench's heading),
 * palette: [{ name, shape, choices: { kind: variant } }] (the first area
 * holding the anchor that names the kind) }. In order: a kind without a
 * model is listed no_model; indoor (indoor=yes, a level tag); its disc
 * inside a drawn building (inside_building) or a hand-made piece's footprint
 * (in_piece), where the ground is cut out (in_opening), on water (on_water), on a deck or bridge (on_deck), on the
 * vehicle roads' ribbons (on_carriageway); else drawn, where the map puts
 * it, a hydrant at the curb it stands at (curbside). A tree's model is one of `world.treeModels` (Map variant -> models,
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
  const pieces = world.pieces.filter((p) => p.solids > 0);
  const counts = {};
  const count = (kind) => (counts[kind] ??= { drawn: 0, listed: {} });
  const list = (p, kind, reason, why) => {
    listed.push({ id: p.id, kind: kind.kind, reason, why, at: p.at.map(round3) });
    count(kind.kind).listed[reason] = (count(kind.kind).listed[reason] ?? 0) + 1;
  };
  const hit = (items, p, r) => items.find((item) => discMeets(p, r, item.shape, item.box ??= bounds(item.shape))) ?? null;
  // What keeps an object of radius r from standing at p, the first of the checks that holds, or null.
  const obstacle = (p, r) => {
    const building = hit(world.buildings, p, r);
    if (building) return { reason: "inside_building", why: `within ${r} m of the building ${building.key}` };
    const piece = hit(pieces, p, r);
    if (piece) return { reason: "in_piece", why: `within ${r} m of the piece ${piece.key}'s footprint (the piece draws what stands there)` };
    const opening = hit(world.openings, p, r);
    if (opening) return { reason: "in_opening", why: `within ${r} m of ${opening.key}, where the ground is cut out` };
    const water = hit(world.water, p, r);
    const sea = water ? null : world.seaAt(p, r);
    if (water || sea) return { reason: "on_water", why: water ? `within ${r} m of the water ${water.key}` : sea };
    const deck = hit(world.decks, p, r);
    if (deck) return { reason: "on_deck", why: `within ${r} m of the deck or bridge ${deck.key}` };
    const road = hit(world.carriageways, p, r);
    return road ? { reason: "on_carriageway", why: `within ${r} m of the vehicle road ${road.key}'s ribbon` } : null;
  };
  // What is drawn so far, and how near a hydrant may come to it. The hydrants
  // go last: only they are moved, and never onto another object.
  const standing = [];
  const known = points.map((p) => ({ p, kind: objectKind(p.tags) })).filter(({ kind }) => kind);
  const isHydrant = ({ kind }) => kind.kind === "fire_hydrant";
  for (const { p, kind } of known.sort((a, b) => isHydrant(a) - isHydrant(b) || compareIds(a.p.id, b.p.id))) {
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
    let placed = p, spot = quarter;
    // A mapped hydrant said to stand elsewhere than on the sidewalk stays there, and
    // one in a piece (which draws its own) or on a deck is not moved off it.
    if (kind.kind === "fire_hydrant" && ["sidewalk", undefined].includes(p.tags["fire_hydrant:position"]) && !hit([...pieces, ...world.decks], p.at, r)) {
      const far = p.hydrant?.position_from === "inventory" && p.hydrant.pressure === "low" ? LOW_MOVE_M : HYDRANT_MOVE_M;
      const near = standing.filter((s) => Math.hypot(s.at[0] - p.at[0], s.at[1] - p.at[1]) < far + s.apart_m);
      const curb = curbside(p.at, world.ways, far, (at) => !world.quarterAt(at) || obstacle(at, r) || near.some((s) => Math.hypot(s.at[0] - at[0], s.at[1] - at[1]) < s.apart_m));
      if (curb) [placed, spot] = [{ ...p, at: curb.at, curb }, world.quarterAt(curb.at)];
    }
    const { reason, why } = obstacle(placed.at, r) ?? {};
    if (reason) {
      list(p, kind, reason, why);
      continue;
    }
    standing.push({ at: placed.at, apart_m: kind.kind === "fire_hydrant" ? HYDRANT_APART_M : r + HYDRANT_RADIUS_M });
    drawn.push({ ...drawnAs(kind, placed, world), at: placed.at.map(round3), quarter: spot.name, cell: spot.cell });
    count(kind.kind).drawn += 1;
  }
  for (const list of [drawn, listed]) list.sort((a, b) => compareIds(a.id, b.id));
  return { drawn, listed, counts };
}

// Map ids in order: by type (n, w, r) then number; anything else (a tree
// list's inventory:<id>, a planted tree's square) as text.
export function compareIds(a, b) {
  const [ma, mb] = [/^([nwr])(\d+)$/u.exec(a), /^([nwr])(\d+)$/u.exec(b)];
  if (ma && mb) return "nwr".indexOf(ma[1]) - "nwr".indexOf(mb[1]) || Number(ma[2]) - Number(mb[2]);
  return a < b ? -1 : a > b ? 1 : 0;
}
