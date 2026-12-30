// Recognition is a place input. A model names an exported configuration, never a site.
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { roadWidth } from "./classify.mjs";
import { ringFault } from "./pieces.mjs";
import { area as shapeArea, signedRingArea, pointInRing } from "./geometry.mjs";
import { FLAGS, headingUnits } from "./street-objects.mjs";
import { OBJECT_KINDS } from "./object-kinds.mjs";

export const STRUCTURE = { kind: "structure", index: OBJECT_KINDS.length, radius_m: 0.25, levels: [0, 1], shadow: true };
/** A single building's model. Every tile level carries it, so it is in view as far as its last distance level reaches. */
export const LANDMARK = { kind: "landmark", index: OBJECT_KINDS.length + 1, radius_m: 0.25, levels: [0, 1, 2, 3, 4], shadow: true };
export const FACADE = { ...LANDMARK, kind: "facade", index: LANDMARK.index + 1 };
export const isFacade = (v) => v.config?.family === "facade";
export const isLandmark = (variant) => variant.config?.family === "landmark";
export const isStructure = (v) => !isLandmark(v) && !isFacade(v);
/** A building's landmark ({ name, heading_deg, position }: building-draw.mjs) as an object of its tile. landmarks: the library's. */
export function landmarkObject(key, model, landmarks) {
  const variant_index = landmarks.findIndex((v) => v.name === model.name);
  if (variant_index < 0) throw new Error(`${key}: the asset library has no landmark model ${model.name}`);
  return { kind_index: LANDMARK.index, variant_index, model_index: 0, flags: 0, heading: headingUnits(model.heading_deg), scale: 1, position: model.position };
}
const positive = (n) => Number.isFinite(n) && n > 0;
const triple = (a, check) => Array.isArray(a) && a.length === 3 && a.every(check);

// A raised boarding surface supplements the ground drawn for the highway.
const isBoardingPlatform = (tags) => tags.highway === "platform" && tags.bus === "yes";
const isWired = (tags) => tags.trolley_wire === "yes" && !!tags.highway;
const isParkingDeck = (tags) => tags.building === "parking" && tags.parking === "multi-storey";
// Keep the surveyed garage footprint through grading, planning and wall checks.
// Its proxy is removed only when recording the final visible buildings.
export const retainForLand = (tags) => isBoardingPlatform(tags) || isWired(tags) || isParkingDeck(tags);

const outline = {
  sculpture: (tags) => tags.tourism === "artwork" && tags.artwork_type === "sculpture",
  island: isBoardingPlatform,
  trolley: isWired,
  garage: isParkingDeck,
  forecourt: (tags) => !!tags.building,
  shelter: (tags) => tags.amenity === "shelter",
  dock: (tags) => tags.amenity === "bicycle_rental" && tags.bicycle_rental === "docking_station",
  bleachers: (tags) => tags.leisure === "bleachers",
  play: (tags) => tags.playground === "structure",
  furniture: () => false, // A terrace asset stands on an explicit surface, never a map outline.
  parklet: (tags) => tags.leisure === "parklet",
};

export function validateVariant({ name, config, lods, colliders, bounds_m }) {
  const landmark = config?.family === "landmark";
  if (typeof name !== "string" || !/^[a-z0-9][a-z0-9-]*$/u.test(name) || !(landmark || config?.family === "facade" || (Object.hasOwn(outline, config?.family) &&
      positive(config.width ?? config.length) && positive(config.depth)))) throw Error("Invalid structure " + name);
  if (lods?.length !== 4 || !lods.every((m, i) => m.file === name + "-" + i + ".glb" &&
      /^[0-9a-f]{64}$/u.test(m.sha256) && positive(m.bytes) && positive(m.triangles) &&
      positive(m.until_m) && (!i || m.until_m > lods[i-1].until_m))) throw Error(name + ": invalid distance level");
  if (config?.family === "facade") {
    if (config.layout !== 8) throw Error(name + ": expected facade layout 8");
    if (name !== "street-front" || !Array.isArray(colliders) || colliders.length || bounds_m) throw Error(name + ": invalid facade kit");
  } else if (landmark) {
    // Its collision body and outline are its building file's.
    if (colliders?.length || bounds_m?.length !== 2 || !bounds_m.every((p) => triple(p, Number.isFinite)) ||
        !bounds_m[0].every((low, i) => low < bounds_m[1][i])) throw Error(name + ": invalid landmark bounds or collision");
  } else if (!colliders?.length || !colliders.every((box) => box.shape === "box" &&
      triple(box.centre_m, Number.isFinite) && triple(box.size_m, positive))) throw Error(name + ": invalid collision boxes");
}

export function readStructures(assets = fileURLToPath(new URL("../../assets/", import.meta.url)), inventory) {
  const dir = join(assets, "models/structures");
  if (!existsSync(dir)) return [];
  const { version, variants } = JSON.parse(readFileSync(join(dir, "library.json"), "utf8"));
  if (version !== 1 || !variants?.length || new Set(variants.map((v) => v.name)).size !== variants.length)
    throw Error(dir + ": expected a version 1 structure catalogue with unique variants");
  return variants.map(({ name, config, lods, collision, bounds_m }, index) => {
    const variant = { index, name, config, lods, colliders: collision, ...(bounds_m && { bounds_m }) };
    validateVariant(variant);
    for (const [level, m] of lods.entries()) {
      const bytes = readFileSync(join(dir, m.file));
      if (bytes.length !== m.bytes || createHash("sha256").update(bytes).digest("hex") !== m.sha256)
        throw Error(dir + ": wrong structure file " + m.file);
      if (isFacade(variant)) inventory?.read(level, m.file, bytes);
    }
    return variant;
  });
}

export function placeStructures(features, members = [], catalogue) {
  if (!Array.isArray(members)) throw Error("place.structures must be a list");
  if (!members.length) return { features, placements: [] };
  const mapped = new Map(features.map((f) => [f.source_key, f]));
  const reserved = new Set();
  // Counted within its kind, as the library lists it.
  const variants = catalogue.filter(isStructure);
  const placements = members.map(({ id, variant, heading_deg, evidence, bench, snapshot, paving }) => {
    const feature = mapped.get(id);
    if (!feature || reserved.has(id) || !Number.isFinite(heading_deg) || heading_deg < 0 || heading_deg >= 360 ||
        typeof evidence !== "string" || !evidence.trim()) throw Error(id + ": missing, duplicate or incomplete structure");
    const index = variants.findIndex((v) => v.name === variant);
    if (index < 0) throw Error(id + ": no structure variant " + variant);
    const { config } = variants[index];
    const shelter = config.family === "shelter";
    const { tags, area } = feature;
    const span = config.family === "trolley";
    if (span) {
      if (!isWired(tags) || !(feature.line?.length >= 2) || area)
        throw Error(id + ": trolley span needs a wired street");
    } else if (area?.length !== 1 || area[0].length !== 1 || !outline[config.family](tags))
      throw Error(id + ": no matching mapped outline for " + variant);
    if (config.family === "garage" && tags["building:levels"] !== undefined &&
        +tags["building:levels"] !== config.levels) throw Error(id + ": different number of storeys");
    // Fit in the reviewed street frame. Ring order and the first corner may change.
    const angle = heading_deg * Math.PI / 180, c = Math.cos(angle), s = Math.sin(angle);
    const ring = span ? feature.line : area[0][0];
    const extent = (u, v) => {
      const a = ring.map(([x,y]) => x*u + y*v);
      return [Math.min(...a), Math.max(...a)];
    };
    const [left,right] = extent(c,-s), [back,front] = extent(s,c);
    const x = (left+right)/2, y = (back+front)/2;
    if (span) {
      const along = ([x,y]) => x*c - y*s;
      if (front - back > 0.2 || Math.abs(along(ring.at(-1)) - along(ring[0])) < right - left - 0.05)
        throw Error(id + ": requires a straight span along the selected heading");
      const road = roadWidth(tags);
      // Each mast axis is inset 18 cm and the flared foot extends a further 17 cm.
      const clear = config.depth - 2 * (0.18 + 0.17);
      if (road?.road_class !== "vehicle" || road.not_read.length || clear < road.width_m + (front - back))
        throw Error(id + ": cannot place supports clear of the carriageway");
    }
    if (Math.abs(right-left-(config.width ?? config.length)) > 0.35 ||
        (!span && (Math.abs(signedRingArea(ring)) < 0.9 * (right-left) * (front-back) ||
          Math.abs(front-back-config.depth) > 0.35)))
      throw Error(id + ": " + variant + " does not fit " + [right-left,front-back].join(" x "));
    const at = [x*c+y*s, -x*s+y*c];
    reserved.add(id);
    if (bench !== undefined) {
      const item = mapped.get(bench);
      if (!shelter || reserved.has(bench) || item?.tags.amenity !== "bench" || !item.point ||
          config.bench === false || !pointInRing(item.point, ring))
        throw Error(id + ": no bench inside this shelter " + bench);
      reserved.add(bench);
    }
    let pad;
    if (paving !== undefined) {
      const ring = paving?.polygon;
      if (config.family !== "forecourt" || typeof paving?.evidence !== "string" || !paving.evidence.trim() ||
          !Array.isArray(ring) || ring.length < 3 ||
          !ring.every((p) => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite)) ||
          ringFault(ring) || !pointInRing([0,0], ring)) throw Error(id + ": invalid forecourt paving");
      const shape = [[ring.map(([u,v]) => [at[0]+u*c+v*s, at[1]-u*s+v*c])]];
      pad = { feature: { source_key: id + "-forecourt" }, material: "area_paved", shape, size: shapeArea(shape) };
    }
    return { id, at, variant, ...(pad ? { pad, paving_from: paving.evidence } : {}), heading_deg, heading_from: "review", form_from: evidence, ...(snapshot !== undefined && { snapshot }), kind: STRUCTURE.kind, kind_index: STRUCTURE.index,
      variant_index: index, model_index: 0, scale: 1, flags: FLAGS.form_guess,
      evidence: { position: "measured", height: "the drawn ground", heading: "measured", form: "guess", source: evidence } };
  });
  return { features: features.filter((f) => !reserved.has(f.source_key) || retainForLand(f.tags)), placements };
}

// Island and shelter can land in different quarters. Use the island's ground
// sample at each level, then follow its Blender +X grade, not the street below.
export function supportShelters(placements, catalogue, heights) {
  const variants = catalogue.filter(isStructure);
  const config = (o) => variants[o.variant_index].config;
  const islands = placements.filter((o) => config(o).family === "island");
  if (!islands.length) return;
  for (const stop of placements) {
    const model = config(stop);
    if (model.family !== "shelter" || !heights.has(stop.id)) continue;
    let supported = false;
    for (const deck of islands) {
      const { width, depth, grade = 0, height, ramp } = config(deck);
      const a = deck.heading_deg * Math.PI / 180;
      const dx = stop.at[0] - deck.at[0], dy = stop.at[1] - deck.at[1];
      const x = dx * Math.cos(a) - dy * Math.sin(a);
      const y = dx * Math.sin(a) + dy * Math.cos(a);
      if (Math.abs(x) > width / 2 || Math.abs(y) > depth / 2) continue;
      if (supported) throw Error(stop.id + ": multiple boarding islands under the shelter");
      supported = true;
      const angle = (stop.heading_deg - deck.heading_deg) * Math.PI / 180;
      const c = Math.abs(Math.cos(angle)), s = Math.abs(Math.sin(angle));
      const half = (model.length * c + model.depth * s) / 2;
      if (x - half < -width / 2 + ramp) throw Error(stop.id + ": shelter overlaps the crossing ramp " + deck.id);
      if (x + half > width / 2 || 2 * Math.abs(y) + model.length * s + model.depth * c > depth)
        throw Error(stop.id + ": shelter outside boarding island " + deck.id);
      const base = heights.get(deck.id);
      if (!base || base.length !== heights.get(stop.id).length)
        throw Error(stop.id + ": missing boarding island level for " + deck.id);
      for (const [i, level] of heights.get(stop.id).entries())
        level[1] = Math.round((base[i][1] + height + x * grade) * 10000) / 10000;
      stop.evidence = { ...stop.evidence, height: "boarding island " + deck.id };
    }
  }
}
