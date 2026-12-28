// The tree derive step's rules (docs/CHUNK_FORMAT.md, Trees): one list of
// the place's trees from every source it has, written into the world tree
// as one trees.json per T2 cell, which the build places (street
// objects, kind tree). Pure: pipeline/derive-trees.mjs reads the files.
//
// The sources: the map's trees (natural=tree points) and, where the place
// has one, a public inventory of trees (tree-inventory.mjs). A map tree and
// an inventory record are one tree when each is the other's nearest within
// MATCH_M: the map's position (the place's frame, as every mapped object),
// the inventory's species and trunk size. A record left unmatched is a tree
// the map lacks, at the inventory's position; a map tree left unmatched
// keeps the species its own tags give. Records sharing one position
// exactly (several trees written at one spot) are trees whose positions are
// not known: kept, flagged `stacked`, matched to nothing, and not drawn.

import { cellOf } from "./quad-grid.mjs";
import { assetOfTaxon, taxonOf } from "./tree-species.mjs";
import { invariant, round3 } from "./util.mjs";

// The distance within which a map tree and an inventory record may be one
// tree: measured on a city's street trees against the map's, matched pairs
// lay a median 2.2 m and a 90th percentile 3.7 m apart (both placed by
// hand, the map's from imagery, the inventory's by address), and 2,044 of
// 2,183 pairs within 5 m were each other's nearest.
export const MATCH_M = 5;
export const TREES_FORMAT = "world-harness/trees";
export const TREES_VERSION = 1;
export const TREES_FILE = "trees.json";
const TREE_FIELDS = ["source_key", "at", "species", "taxon", "variant", "dbh_cm", "position_from", "species_from", "map_key", "inventory_id", "apart_m", "flags"];
export const TREE_FLAGS = Object.freeze(["stacked", "species_differs"]);

/** The species text a map tree's tags give, and which tag: species, then taxon, then genus. */
export function mapSpecies(tags) {
  for (const key of ["species", "taxon", "genus"]) if (typeof tags[key] === "string" && tags[key].trim() !== "") return { text: tags[key].trim(), tag: key };
  return null;
}

// Each point's nearest in another set within MATCH_M, by a grid of MATCH_M squares: { index, distance } or null.
function nearestWithin(points, others) {
  const grid = new Map();
  const at = (x, y) => `${Math.floor(x / MATCH_M)},${Math.floor(y / MATCH_M)}`;
  others.forEach((o, index) => {
    const k = at(...o.plan);
    if (!grid.has(k)) grid.set(k, []);
    grid.get(k).push(index);
  });
  return points.map((p) => {
    const [gx, gy] = [Math.floor(p.plan[0] / MATCH_M), Math.floor(p.plan[1] / MATCH_M)];
    let best = null;
    for (let i = -1; i <= 1; i += 1) {
      for (let j = -1; j <= 1; j += 1) {
        for (const index of grid.get(`${gx + i},${gy + j}`) ?? []) {
          const d = Math.hypot(others[index].plan[0] - p.plan[0], others[index].plan[1] - p.plan[1]);
          // The nearer, and of two as near the first in the set's own order (by key), so the result never depends on the grid's.
          if (d <= MATCH_M && (best == null || d < best.distance || (d === best.distance && index < best.index))) best = { index, distance: d };
        }
      }
    }
    return best;
  });
}

export const lonLat7 = ([lon, lat]) => [Number(lon.toFixed(7)), Number(lat.toFixed(7))];
const byKey = (a, b) => (a.source_key < b.source_key ? -1 : a.source_key > b.source_key ? 1 : 0);

/**
 * The place's trees from its sources: mapTrees [{ key (map id), at: [lon,
 * lat], plan: [x, y], tags }] and inventory null or { reader, records: [{
 * id, at, plan, species, taxon, dbh_cm }] }, each already cut to the
 * place's land. Returns { trees: [entry], counts }, an entry with exactly
 * TREE_FIELDS: source_key (the map key, or "inventory:<id>"), at [lon, lat]
 * (7 decimals), species (as written, or null), taxon (taxonOf), variant
 * (the asset's, or null), dbh_cm, position_from ("map" or "inventory"),
 * species_from ("inventory", "map:<tag>" or null), map_key, inventory_id,
 * apart_m (a matched pair's distance, or null), flags.
 */
export function mergeTrees(mapTrees, inventory) {
  const records = inventory?.records ?? [];
  const spots = new Map();
  for (const r of records) spots.set(`${r.at[0]},${r.at[1]}`, (spots.get(`${r.at[0]},${r.at[1]}`) ?? 0) + 1);
  const free = records.filter((r) => spots.get(`${r.at[0]},${r.at[1]}`) === 1).sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const maps = [...mapTrees].sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  const toRecord = nearestWithin(maps, free);
  const toMap = nearestWithin(free, maps);
  const pairOf = new Map(); // map index -> { record index, distance }
  toRecord.forEach((hit, m) => {
    if (hit && toMap[hit.index]?.index === m) pairOf.set(m, hit);
  });
  const matched = new Set([...pairOf.values()].map((h) => free[h.index].id));
  const trees = [];
  const entry = (fields) => ({ species: null, taxon: null, variant: null, dbh_cm: null, species_from: null, map_key: null, inventory_id: null, apart_m: null, flags: [], ...fields });
  const named = (text) => {
    const taxon = taxonOf(text);
    return { species: text, taxon, variant: assetOfTaxon(taxon)?.variant ?? null };
  };
  maps.forEach((m, k) => {
    const own = mapSpecies(m.tags);
    const hit = pairOf.get(k);
    const r = hit ? free[hit.index] : null;
    const fromInventory = r && r.species != null;
    const species = fromInventory ? { ...named(r.species), species_from: "inventory" } : own ? { ...named(own.text), species_from: `map:${own.tag}` } : {};
    const flags = [];
    // The map's own species against the inventory's: listed where their genera differ.
    if (fromInventory && own && taxonOf(own.text) != null && r.taxon != null && taxonOf(own.text).split(" ")[0] !== r.taxon.split(" ")[0]) flags.push("species_differs");
    trees.push(entry({ source_key: m.key, at: lonLat7(m.at), position_from: "map", map_key: m.key, ...species, dbh_cm: r?.dbh_cm ?? null, inventory_id: r?.id ?? null, apart_m: hit ? round3(hit.distance) : null, flags }));
  });
  for (const r of records) {
    const stacked = spots.get(`${r.at[0]},${r.at[1]}`) > 1;
    if (!stacked && matched.has(r.id)) continue;
    trees.push(entry({ source_key: `inventory:${r.id}`, at: lonLat7(r.at), position_from: "inventory", ...(r.species != null ? { ...named(r.species), species_from: "inventory" } : {}), dbh_cm: r.dbh_cm, inventory_id: r.id, flags: stacked ? ["stacked"] : [] }));
  }
  trees.sort(byKey);
  const counts = {
    map: maps.length, inventory: records.length, matched: pairOf.size, stacked: records.length - free.length,
    with_variant: trees.filter((t) => t.variant != null).length, with_species: trees.filter((t) => t.species != null).length, trees: trees.length,
  };
  return { trees, counts };
}

/**
 * The trees grouped into one file body per T2 cell: [{ format, version, place, square, survey, sources, trees }].
 * survey: { id, flown, map_sha256 } names the sources the list was derived
 * from (one for every file of a place: a build refuses files of two, and a
 * list whose map is not the place's extract now).
 */
export function treeFiles(trees, { place, survey, sources }) {
  const bySquare = new Map();
  for (const t of trees) {
    const square = cellOf(t.at[1], t.at[0]);
    if (!bySquare.has(square)) bySquare.set(square, []);
    bySquare.get(square).push(t);
  }
  return [...bySquare.keys()].sort().map((square) => ({ format: TREES_FORMAT, version: TREES_VERSION, place, square, survey, sources, trees: bySquare.get(square) }));
}

/** Checks a trees file's body; throws naming `label`. */
export function validateTrees(body, label) {
  invariant(body?.format === TREES_FORMAT, `${label}: not a trees file (${TREES_FORMAT})`);
  invariant(body.version === TREES_VERSION, `${label}: version ${body.version} of the trees file; this harness reads version ${TREES_VERSION}: derive the trees again (node pipeline/derive-trees.mjs)`);
  invariant(typeof body.square === "string" && Array.isArray(body.trees), `${label}: needs square and trees`);
  invariant(body.survey && typeof body.survey.id === "string" && /^[0-9a-f]{64}$/u.test(body.survey.map_sha256 ?? ""), `${label}.survey: needs id and map_sha256 (the map extract's SHA-256)`);
  body.trees.forEach((t, k) => {
    const at = `${label} trees[${k}]`;
    invariant(t != null && typeof t === "object" && Object.keys(t).sort().join() === [...TREE_FIELDS].sort().join(), `${at}: needs exactly ${TREE_FIELDS.join(", ")}`);
    invariant(/^[nwr]\d+$/u.test(t.source_key) || /^inventory:./u.test(t.source_key), `${at}.source_key: a map key (n123) or inventory:<id>`);
    invariant(Array.isArray(t.at) && t.at.length === 2 && t.at.every(Number.isFinite), `${at}.at: [lon, lat]`);
    invariant(["map", "inventory"].includes(t.position_from), `${at}.position_from: map or inventory`);
    invariant(t.variant === null || assetOfTaxon(t.taxon)?.variant === t.variant, `${at}.variant: not the asset its taxon ${t.taxon} gives`);
    invariant(t.dbh_cm === null || (Number.isFinite(t.dbh_cm) && t.dbh_cm > 0), `${at}.dbh_cm: a positive number or null`);
    invariant(Array.isArray(t.flags) && t.flags.every((f) => TREE_FLAGS.includes(f)), `${at}.flags: of ${TREE_FLAGS.join(", ")}`);
  });
  return body;
}

// How far a map tree may stand from where the list has it (the list's 7
// decimals, about a centimetre): further, the map moved it since the list
// was derived.
export const MOVED_M = 0.05;

/** A listed tree, at `plan`, as judgeObjects takes a point. */
export const treePoint = (t, plan) => ({
  id: t.source_key, at: plan, tags: { natural: "tree", ...(t.species != null ? { species: t.species } : {}) },
  tree: { dbh_cm: t.dbh_cm, position_from: t.position_from, species_from: t.species_from, ...(t.inventory_id != null ? { inventory_id: t.inventory_id } : {}) },
});

/**
 * The build's trees from the place's tree list (readTrees; null without
 * one): mapTrees, the map's natural=tree points [{ source_key, point (plan
 * metres), tags }]; inBuild(plan), whether a point is in a quarter built.
 * Returns { points: [{ id, at (plan), tags: { natural, species }, tree: {
 * dbh_cm, position_from, species_from, inventory_id } }] for judgeObjects,
 * listed: [{ id, plan, reason, why }] (a tree not placed before the judge:
 * no_tree_list without a list, position_unknown for a stacked record),
 * failures (the list's own, and where it no longer matches the map: a map
 * tree in a quarter built missing from it, one of its map trees gone or
 * moved: derive the trees again), list: { files, trees } or null }.
 */
export function treePoints(mapTrees, treesRead, projection, inBuild) {
  if (!treesRead?.survey) {
    const why = "the place has no tree list: derive the trees (node pipeline/derive-trees.mjs)";
    return { points: [], listed: mapTrees.map((f) => ({ id: f.source_key, plan: f.point, reason: "no_tree_list", why })), failures: treesRead?.failures ?? [], list: null };
  }
  const { found, failures, list } = fromList(mapTrees, treesRead, projection, inBuild, { word: "tree", step: "node pipeline/derive-trees.mjs" });
  const points = [];
  const listed = [];
  for (const { entry: t, plan } of found) {
    if (t.flags.includes("stacked")) listed.push({ id: t.source_key, plan, reason: "position_unknown", why: `the inventory writes this tree at one spot with others (${t.inventory_id}): where each stands is not known` });
    else points.push(treePoint(t, plan));
  }
  return { points, listed, failures, list: { files: list.files, survey: list.survey, trees: list.entries } };
}

/**
 * A place's list of points (its trees, its hydrants: readDerivedFiles) held
 * against the map's own now: `mapped` its points [{ source_key, point }],
 * `word` what one is, `step` the command that derives the list. Returns {
 * found: [{ entry, plan, feature (the map's, or undefined) }], failures (a
 * mapped one the list lacks in a quarter built, one of the list's gone from the
 * map or moved), list: { files, survey, entries } }.
 */
export function fromList(mapped, read, projection, inBuild, { word, step }) {
  const failures = [...read.failures], found = [];
  const again = `derive the ${word}s again (${step})`;
  const mapOf = new Map(mapped.map((f) => [f.source_key, f]));
  for (const entry of read.entries.values()) {
    const plan = projection.toPlan(entry.at), feature = mapOf.get(entry.map_key);
    const off = feature ? Math.hypot(feature.point[0] - plan[0], feature.point[1] - plan[1]) : 0;
    if (entry.map_key != null && !feature) failures.push(`${entry.file}: ${entry.map_key} is no ${word} of the map now: ${again}`);
    else if (off > MOVED_M) failures.push(`${entry.file}: the map's ${word} ${entry.map_key} stands ${round3(off)} m from where the list has it (the map moved it): ${again}`);
    else found.push({ entry, plan, feature });
  }
  const inList = new Set([...read.entries.values()].map((t) => t.map_key));
  for (const f of mapped) if (!inList.has(f.source_key) && inBuild(f.point)) failures.push(`the map's ${word} ${f.source_key} (plan ${f.point.map(round3).join(", ")}) is not in the place's ${word} list (${read.files.join(", ")}): ${again}`);
  return { found, failures, list: { files: read.files, survey: read.survey, entries: read.entries.size } };
}
