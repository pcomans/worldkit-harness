// The game's tree models (docs/TREE_MODELS.md): game/trees/models.json and
// the files it lists, installed from the asset repository (written there from
// tools/tree-models.mjs's run on the species studies). The build reads the list to give each tree it draws a model
// (chooseTreeModel) and writes the models it can use into the place's
// library (object-models.mjs objectLibrary); the game reads the same files
// from res://trees.

import { createHash } from "node:crypto";
import { existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

export const TREE_MODELS_DIR = fileURLToPath(new URL("../../game/trees/", import.meta.url));
export const TREE_MODELS_FORMAT = "world-harness/tree-models";
export const TREE_MODELS_VERSION = 1;
export const TREE_MODELS_FILE = "models.json";
// A tree's trunk size picks among the models within this factor of it
// (by its id); with none so near, the nearest.
export const SIZE_FACTOR = 1.35;
const MODEL_KEYS = ["file", "bytes", "sha256", "seed", "dbh_cm", "height_m", "crown_radius_m", "trunk_radius_m", "bark_triangles", "cards"];

/**
 * The models of every tree variant in `variants` (names, in order): { list
 * (the file as read), byVariant: Map name -> [model] }. Refused, naming the
 * file and what: another format or version, a variant missing or not one of
 * `variants`, a variant without models, a model without its keys or with a
 * file missing or of other bytes than listed. `checkHashes` also reads every
 * file whole and refuses one whose SHA-256 differs (the tool and tests do;
 * a build checks sizes only).
 */
export function readTreeModels(variants, { dir = TREE_MODELS_DIR, checkHashes = false } = {}) {
  const path = join(dir, TREE_MODELS_FILE);
  if (!existsSync(path)) throw new Error(`${path}: no tree models (node tools/world-assets.mjs install puts the pinned ones there; docs/TREE_MODELS.md)`);
  const list = JSON.parse(readFileSync(path, "utf8"));
  if (list.format !== TREE_MODELS_FORMAT || list.version !== TREE_MODELS_VERSION) {
    throw new Error(`${path}: format ${list.format} version ${list.version}, not ${TREE_MODELS_FORMAT} version ${TREE_MODELS_VERSION}: export the models again (node tools/tree-models.mjs)`);
  }
  const names = Object.keys(list.variants ?? {});
  const extra = names.filter((n) => !variants.includes(n));
  const missing = variants.filter((n) => !names.includes(n));
  if (extra.length || missing.length) throw new Error(`${path}: variants ${missing.length ? `missing ${missing.join(", ")}` : ""}${missing.length && extra.length ? "; " : ""}${extra.length ? `not a tree variant: ${extra.join(", ")}` : ""} (street-objects.mjs, the tree kind)`);
  const byVariant = new Map();
  for (const name of variants) {
    const models = list.variants[name];
    if (!Array.isArray(models) || !models.length) throw new Error(`${path}: ${name} has no models`);
    models.forEach((m, i) => {
      const where = `${path}: ${name} model ${i}`;
      const keys = Object.keys(m);
      const absent = MODEL_KEYS.filter((k) => !keys.includes(k));
      if (absent.length) throw new Error(`${where}: no ${absent.join(", ")}`);
      if (m.file !== `${name}/${i}.glb`) throw new Error(`${where}: file ${m.file}, not ${name}/${i}.glb`);
      const file = join(dir, m.file);
      if (!existsSync(file)) throw new Error(`${where}: ${file} is missing`);
      if (statSync(file).size !== m.bytes) throw new Error(`${where}: ${file} has ${statSync(file).size} bytes, the list ${m.bytes}: export the models again`);
      if (checkHashes) {
        const sha = createHash("sha256").update(readFileSync(file)).digest("hex");
        if (sha !== m.sha256) throw new Error(`${where}: ${file}'s SHA-256 is not the list's: export the models again`);
      }
      if (m.dbh_cm != null && !(m.dbh_cm > 0)) throw new Error(`${where}: dbh_cm ${m.dbh_cm}`);
      for (const k of ["height_m", "crown_radius_m", "trunk_radius_m"]) if (!(m[k] > 0)) throw new Error(`${where}: ${k} ${m[k]}`);
    });
    byVariant.set(name, models);
  }
  return { list, byVariant };
}

/** A 32-bit FNV-1a hash of a string: the same id always picks the same. */
export function hashOf(text) {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

// A tree's size: the model nearest its trunk drawn at the height its trunk
// gives on its variant's curve (sizeCurve), a uniform scale. A tree without
// a trunk size is drawn at its model's own size, varied by its id within
// GUESS_SPREAD (a guess); a scale outside SCALE_RANGE (a trunk far from
// every model's, or an inventory's slip) is drawn at the range's end, the
// size then a guess, and said.
export const GUESS_SPREAD = 0.15;
export const SCALE_RANGE = Object.freeze([0.6, 1.6]);

/**
 * A variant's height against its trunk: the exponent b of height ∝ dbh^b
 * fitted (least squares, in logs) to its models' sizes, as each study grew
 * them; null with fewer than two trunk sizes.
 */
export function sizeCurve(models) {
  return heightCurve(models)?.b ?? null;
}

/**
 * The fitted curve itself: { a, b } with log height = a + b log dbh (the
 * same fit as sizeCurve), or null.
 */
export function heightCurve(models) {
  const pts = models.filter((m) => m.dbh_cm != null).map((m) => [Math.log(m.dbh_cm), Math.log(m.height_m)]);
  if (new Set(pts.map((p) => p[0])).size < 2) return null;
  const mx = pts.reduce((a, p) => a + p[0], 0) / pts.length;
  const my = pts.reduce((a, p) => a + p[1], 0) / pts.length;
  const sxy = pts.reduce((a, p) => a + (p[0] - mx) * (p[1] - my), 0);
  const sxx = pts.reduce((a, p) => a + (p[0] - mx) ** 2, 0);
  const b = sxy / sxx;
  return { a: my - b * mx, b };
}

/**
 * The model of a tree of trunk diameter `dbh_cm` (null: not known) among
 * `models` (one variant's), and its size: { index, scale, size: "measured"
 * | "guess", from }. With a trunk size, one of the models within
 * SIZE_FACTOR of it, picked by the tree's id, or with none so near the
 * nearest (by ratio), scaled to the trunk on the variant's curve
 * (sizeCurve); without, any of them by the id, its size varied by the id
 * (GUESS_SPREAD), a guess. A model without a size (the unknown stand-in)
 * is chosen by the id; with a trunk size and `every` (all the variants'
 * models), drawn at the height that trunk gives on all of them together
 * (heightCurve), else its own size varied by the id: either way a guess.
 */
export function chooseTreeModel(models, dbh_cm, id, every = null) {
  const pick = (list) => list[hashOf(id) % list.length];
  const varied = () => Math.round((1 + GUESS_SPREAD * ((hashOf(`${id} size`) % 2001) / 1000 - 1)) * 1000) / 1000;
  const sized = models.map((m, index) => ({ index, dbh: m.dbh_cm, height: m.height_m })).filter((m) => m.dbh != null);
  const curve = sizeCurve(models);
  if (dbh_cm != null && !sized.length && every) {
    const all = heightCurve(every);
    if (all) {
      const m = pick(models.map((_, index) => index));
      const want = Math.exp(all.a + all.b * Math.log(dbh_cm)) / models[m].height_m;
      const scale = Math.round(Math.min(SCALE_RANGE[1], Math.max(SCALE_RANGE[0], want)) * 1000) / 1000;
      return { index: m, scale, size: "guess", from: `trunk ${dbh_cm} cm, no species model: model ${m} by its id, at height ${Math.round(models[m].height_m * scale * 10) / 10} m (×${scale}${scale !== Math.round(want * 1000) / 1000 ? `, its trunk asks ×${Math.round(want * 100) / 100}, outside ×${SCALE_RANGE[0]} to ×${SCALE_RANGE[1]}` : ""}), the height a ${dbh_cm} cm trunk gives on every species model together` };
    }
  }
  if (dbh_cm == null || !sized.length || curve == null) {
    const m = pick(models.map((_, index) => index));
    const scale = varied();
    return { index: m, scale, size: "guess", from: `${dbh_cm == null ? "no trunk size" : "the variant's models have no size curve"}: model ${m} by its id, at ×${scale} its own size (within ±${GUESS_SPREAD * 100} %, by its id)` };
  }
  const ratio = (m) => Math.abs(Math.log(m.dbh / dbh_cm));
  const near = sized.filter((m) => ratio(m) <= Math.log(SIZE_FACTOR));
  const m = near.length ? pick(near) : sized.reduce((a, b) => (ratio(b) < ratio(a) ? b : a));
  const want = (dbh_cm / m.dbh) ** curve;
  const scale = Math.round(Math.min(SCALE_RANGE[1], Math.max(SCALE_RANGE[0], want)) * 1000) / 1000;
  const chosen = near.length ? `one of ${near.length} within ×${SIZE_FACTOR}` : "the nearest";
  const sizeText = `height ${Math.round(m.height * scale * 10) / 10} m (×${scale}, the variant's height ∝ trunk^${Math.round(curve * 100) / 100})`;
  if (scale !== Math.round(want * 1000) / 1000) {
    return { index: m.index, scale, size: "guess", from: `trunk ${dbh_cm} cm: model ${m.index} (${m.dbh} cm), ${chosen}; its trunk asks ×${Math.round(want * 100) / 100}, outside ×${SCALE_RANGE[0]} to ×${SCALE_RANGE[1]}: drawn at ${sizeText}` };
  }
  return { index: m.index, scale, size: "measured", from: `trunk ${dbh_cm} cm: model ${m.index} (${m.dbh} cm), ${chosen}, ${sizeText}` };
}

/** A tree's heading (degrees): it faces no way, so one turned by its id (a guess), so that two of one model do not stand alike. */
export const treeHeading = (id) => hashOf(`${id} heading`) % 360;
