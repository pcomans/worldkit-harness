// Recognition is a place input. A model names an exported configuration, never a site.
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { ringFault } from "./pieces.mjs";
import { area as shapeArea, signedRingArea, pointInRing } from "./geometry.mjs";
import { FLAGS } from "./street-objects.mjs";
import { OBJECT_KINDS } from "./object-kinds.mjs";

export const STRUCTURE = { kind: "structure", index: OBJECT_KINDS.length, radius_m: 0.25, levels: [0, 1], shadow: true };
/** A single building's model. Every tile level carries it, so it is in view as far as its last distance level reaches. */
export const LANDMARK = { kind: "landmark", index: OBJECT_KINDS.length + 1, radius_m: 0.25, levels: [0, 1, 2, 3, 4], shadow: true };
export const isLandmark = (variant) => variant.config?.family === "landmark";
const positive = (n) => Number.isFinite(n) && n > 0;
const triple = (a, check) => Array.isArray(a) && a.length === 3 && a.every(check);

export function validateVariant({ name, config, lods, colliders, bounds_m }) {
  const landmark = config?.family === "landmark";
  if (typeof name !== "string" || !/^[a-z][a-z0-9-]*$/u.test(name) || !(landmark || (["forecourt", "shelter"].includes(config?.family) &&
      positive(config.width ?? config.length) && positive(config.depth)))) throw Error("Invalid structure " + name);
  if (lods?.length !== 4 || !lods.every((m, i) => m.file === name + "-" + i + ".glb" &&
      /^[0-9a-f]{64}$/u.test(m.sha256) && positive(m.bytes) && positive(m.triangles) &&
      positive(m.until_m) && (!i || m.until_m > lods[i-1].until_m))) throw Error(name + ": invalid distance level");
  if (landmark) {
    // Its collision body and outline are its building file's.
    if (colliders?.length || bounds_m?.length !== 2 || !bounds_m.every((p) => triple(p, Number.isFinite)) ||
        !bounds_m[0].every((low, i) => low < bounds_m[1][i])) throw Error(name + ": invalid landmark bounds or collision");
  } else if (!colliders?.length || !colliders.every((box) => box.shape === "box" &&
      triple(box.centre_m, Number.isFinite) && triple(box.size_m, positive))) throw Error(name + ": invalid collision boxes");
}

export function readStructures(assets = fileURLToPath(new URL("../../assets/", import.meta.url))) {
  const dir = join(assets, "models/structures");
  if (!existsSync(dir)) return [];
  const { version, variants } = JSON.parse(readFileSync(join(dir, "library.json"), "utf8"));
  if (version !== 1 || !variants?.length || new Set(variants.map((v) => v.name)).size !== variants.length)
    throw Error(dir + ": expected a version 1 structure catalogue with unique variants");
  return variants.map(({ name, config, lods, collision, bounds_m }, index) => {
    const variant = { index, name, config, lods, colliders: collision, ...(bounds_m && { bounds_m }) };
    validateVariant(variant);
    for (const m of lods) {
      const bytes = readFileSync(join(dir, m.file));
      if (bytes.length !== m.bytes || createHash("sha256").update(bytes).digest("hex") !== m.sha256)
        throw Error(dir + ": wrong structure file " + m.file);
    }
    return variant;
  });
}

export function placeStructures(features, members = [], catalogue) {
  if (!Array.isArray(members)) throw Error("place.structures must be a list");
  if (!members.length) return { features, placements: [] };
  const mapped = new Map(features.map((f) => [f.source_key, f]));
  const removed = new Set();
  // Counted within its kind, as the library lists it.
  const variants = catalogue.filter((v) => !isLandmark(v));
  const placements = members.map(({ id, variant, heading_deg, evidence, bench, snapshot, paving }) => {
    const feature = mapped.get(id);
    if (!feature || removed.has(id) || !Number.isFinite(heading_deg) || heading_deg < 0 || heading_deg >= 360 ||
        typeof evidence !== "string" || !evidence.trim()) throw Error(id + ": missing, duplicate or incomplete structure");
    const index = variants.findIndex((v) => v.name === variant);
    if (index < 0) throw Error(id + ": no structure variant " + variant);
    const { config } = variants[index];
    const shelter = config.family === "shelter";
    const { tags, area } = feature;
    if (area?.length !== 1 || area[0].length !== 1 || (shelter ? tags.amenity !== "shelter" : !tags.building))
      throw Error(id + ": no matching mapped outline for " + variant);
    // Fit in the reviewed street frame. Ring order and the first corner may change.
    const angle = heading_deg * Math.PI / 180, c = Math.cos(angle), s = Math.sin(angle);
    const ring = area[0][0];
    const extent = (u, v) => {
      const a = ring.map(([x,y]) => x*u + y*v);
      return [Math.min(...a), Math.max(...a)];
    };
    const [left,right] = extent(c,-s), [back,front] = extent(s,c);
    const x = (left+right)/2, y = (back+front)/2;
    if (Math.abs(signedRingArea(ring)) < 0.9 * (right-left) * (front-back) ||
        Math.abs(right-left-(config.width ?? config.length)) > 0.35 || Math.abs(front-back-config.depth) > 0.35)
      throw Error(id + ": " + variant + " does not fit " + [right-left,front-back].join(" x "));
    const at = [x*c+y*s, -x*s+y*c];
    removed.add(id);
    if (bench !== undefined) {
      const item = mapped.get(bench);
      if (!shelter || removed.has(bench) || item?.tags.amenity !== "bench" || !item.point ||
          config.bench === false || !pointInRing(item.point, ring))
        throw Error(id + ": no bench inside this shelter " + bench);
      removed.add(bench);
    }
    let pad;
    if (paving !== undefined) {
      const ring = paving?.polygon;
      if (shelter || typeof paving?.evidence !== "string" || !paving.evidence.trim() ||
          !Array.isArray(ring) || ring.length < 3 ||
          !ring.every((p) => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite)) ||
          ringFault(ring) || !pointInRing([0,0], ring)) throw Error(id + ": invalid forecourt paving");
      const shape = [[ring.map(([u,v]) => [at[0]+u*c+v*s, at[1]-u*s+v*c])]];
      pad = { feature: { source_key: id + "-forecourt" }, material: "area_paved", shape, size: shapeArea(shape) };
    }
    return { id, at, variant, ...(pad ? { pad, paving_from: paving.evidence } : {}), heading_deg, heading_from: "review", form_from: evidence, snapshot, kind: STRUCTURE.kind, kind_index: STRUCTURE.index,
      variant_index: index, model_index: 0, scale: 1, flags: FLAGS.form_guess,
      evidence: { position: "measured", height: "the drawn ground", heading: "measured", form: "guess", source: evidence } };
  });
  return { features: features.filter((f) => !removed.has(f.source_key)), placements };
}
