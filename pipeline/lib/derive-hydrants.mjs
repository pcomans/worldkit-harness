// The hydrant derive step's rules (docs/CHUNK_FORMAT.md, Hydrants): one list
// of the place's fire hydrants from the map and a public inventory, written
// into the world tree as one hydrants.json per T2 cell, which the build
// places (street objects, kind fire_hydrant). Pure:
// pipeline/derive-hydrants.mjs reads the files.
//
// A mapped hydrant and an inventory record are one hydrant when they are
// within the record's within_m of each other, the pairs first that are nearest
// for how far off the record can be, each in one pair at most; one whose top the map
// gives a high-pressure colour is no low-pressure record. It stands where the map has it and is on the network the
// inventory says. Nothing is made up: every entry is a mapped hydrant or a
// record.

import { fromList, lonLat7 } from "./derive-trees.mjs";
import { pointInRing } from "./geometry.mjs";
import { cellOf } from "./quad-grid.mjs";
import { invariant, round3 } from "./util.mjs";

export const HYDRANTS_FORMAT = "world-harness/hydrants";
export const HYDRANTS_VERSION = 1;
export const HYDRANTS_FILE = "hydrants.json";
/** The colours a high-pressure hydrant's top has a model for (object-kinds.mjs, high_<top>). */
export const TOPS = Object.freeze(["blue", "red", "black"]);
const FIELDS = ["source_key", "at", "pressure", "top", "top_from", "position_from", "map_key", "inventory_id", "apart_m"];
const STEP = "node pipeline/derive-hydrants.mjs";

/** Checks a tops file: { evidence, zones: [{ top, outline (optional: a ring
 * of [lon, lat], not closed), above_m (optional: the ground's height) }] }. A
 * hydrant's top is that of the first zone it is in. */
export function validateTops(tops, label) {
  invariant(typeof tops?.evidence === "string" && tops.evidence.trim() && Array.isArray(tops.zones) && tops.zones.length, `${label}: needs evidence (how the colours are known) and zones`);
  tops.zones.forEach(({ top, outline, above_m: above, ...rest }, k) => {
    invariant(TOPS.includes(top) && !Object.keys(rest).length, `${label} zones[${k}]: needs top (${TOPS.join(", ")}) and may have outline and above_m`);
    invariant(outline === undefined || (Array.isArray(outline) && outline.length >= 3 && outline.every((p) => p?.length === 2 && p.every(Number.isFinite))), `${label} zones[${k}].outline: at least three [lon, lat]`);
    invariant(above === undefined || Number.isFinite(above), `${label} zones[${k}].above_m: a height in metres`);
  });
  invariant(!tops.zones.at(-1).outline && tops.zones.at(-1).above_m === undefined, `${label}: the last zone must take every hydrant left (no outline, no above_m)`);
  return tops;
}

/**
 * The place's hydrants: mapped [{ key, at: [lon, lat], plan: [x, y], tags }]
 * and records [{ id, at, plan, pressure, within_m }], each already cut to the
 * place's land; tops: a tops file or null; heightAt(at): the ground's height.
 * Returns { hydrants: [entry], counts }, an entry with exactly FIELDS:
 * pressure "high", "low" or null (not known), top and top_from ("map:<tag>"
 * or "zone") for a high one, apart_m a pair's distance.
 */
export function mergeHydrants(mapped, records, tops, heightAt) {
  const pairs = [];
  for (const m of mapped) {
    for (const r of records) {
      const d = Math.hypot(m.plan[0] - r.plan[0], m.plan[1] - r.plan[1]);
      if (d <= r.within_m && !(r.pressure === "low" && TOPS.includes(m.tags["bonnet:colour"]))) pairs.push({ m, r, d });
    }
  }
  const order = (p) => [p.d / p.r.within_m, p.m.key, p.r.id];
  pairs.sort((a, b) => {
    const [x, y] = [order(a), order(b)];
    const k = x.findIndex((v, i) => v !== y[i]);
    return k < 0 ? 0 : x[k] < y[k] ? -1 : 1;
  });
  const recordOf = new Map(), taken = new Set();
  for (const { m, r, d } of pairs) {
    if (recordOf.has(m.key) || taken.has(r.id)) continue;
    recordOf.set(m.key, { r, d });
    taken.add(r.id);
  }
  const entry = (at, pressure, tags, fields) => {
    const said = tags["bonnet:colour"];
    const own = TOPS.includes(said) ? said : null;
    // Only the high-pressure network's have a coloured top.
    const high = pressure === "high" || (pressure == null && own != null);
    invariant(!high || own || tops, `${fields.source_key}: a high-pressure hydrant whose top's colour nothing says: give --tops`);
    const above = (z) => {
      const height = heightAt(at);
      invariant(Number.isFinite(height), `${fields.source_key}: the survey has no height at ${at.join(", ")}, which the colour of its top needs`);
      return height >= z.above_m;
    };
    const zone = high && !own ? tops.zones.find((z) => (!z.outline || pointInRing(at, z.outline)) && (z.above_m === undefined || above(z))) : null;
    return { at: lonLat7(at), pressure: high ? "high" : pressure, top: high ? own ?? zone.top : null, top_from: high ? (own ? "map:bonnet:colour" : "zone") : null, map_key: null, inventory_id: null, apart_m: null, ...fields };
  };
  const hydrants = [
    ...mapped.map((m) => {
      const hit = recordOf.get(m.key);
      return entry(m.at, hit?.r.pressure ?? null, m.tags, { source_key: m.key, position_from: "map", map_key: m.key, inventory_id: hit?.r.id ?? null, apart_m: hit ? round3(hit.d) : null });
    }),
    ...records.filter((r) => !taken.has(r.id)).map((r) => entry(r.at, r.pressure, {}, { source_key: `inventory:${r.id}`, position_from: "inventory", inventory_id: r.id })),
  ].sort((a, b) => (a.source_key < b.source_key ? -1 : 1));
  const count = (test) => hydrants.filter(test).length;
  return { hydrants, counts: { hydrants: hydrants.length, map: mapped.length, inventory: records.length, matched: taken.size, high: count((h) => h.pressure === "high"), low: count((h) => h.pressure === "low"), tops: Object.fromEntries(TOPS.map((t) => [t, count((h) => h.top === t)])) } };
}

/** The hydrants grouped into one file body per T2 cell (as treeFiles). */
export const hydrantFiles = (hydrants, { place, survey, sources }) => [...Map.groupBy(hydrants, (h) => cellOf(h.at[1], h.at[0]))].sort(([a], [b]) => (a < b ? -1 : 1))
  .map(([square, inIt]) => ({ format: HYDRANTS_FORMAT, version: HYDRANTS_VERSION, place, square, survey, sources, hydrants: inIt }));

/** Checks a hydrants file's body; throws naming `label`. */
export function validateHydrants(body, label) {
  invariant(body?.format === HYDRANTS_FORMAT && body.version === HYDRANTS_VERSION, `${label}: not a hydrants file of version ${HYDRANTS_VERSION} (${HYDRANTS_FORMAT}): derive the hydrants again (${STEP})`);
  invariant(typeof body.square === "string" && Array.isArray(body.hydrants), `${label}: needs square and hydrants`);
  invariant(typeof body.survey?.id === "string" && /^[0-9a-f]{64}$/u.test(body.survey.map_sha256 ?? ""), `${label}.survey: needs id and map_sha256 (the map extract's SHA-256)`);
  body.hydrants.forEach((h, k) => {
    const at = `${label} hydrants[${k}]`;
    invariant(Object.keys(h ?? {}).sort().join() === [...FIELDS].sort().join(), `${at}: needs exactly ${FIELDS.join(", ")}`);
    invariant(h.source_key === (h.position_from === "map" ? h.map_key : `inventory:${h.inventory_id}`), `${at}.source_key: its map key, or inventory:<its inventory id>`);
    invariant(h.at?.length === 2 && h.at.every(Number.isFinite), `${at}.at: [lon, lat]`);
    invariant(["high", "low", null].includes(h.pressure) && (h.pressure === "high" ? TOPS.includes(h.top) : h.top === null), `${at}: a high-pressure hydrant has a top (${TOPS.join(", ")}), no other has`);
  });
  return body;
}

/**
 * The build's hydrants, as judgeObjects takes points: from the place's list
 * (readHydrants), or the map's own where it has none. mapped: the map's
 * hydrant points [{ source_key, point, tags }]. Returns { points: [{ id, at,
 * tags, hydrant }], failures, list }, as treePoints does.
 */
export function hydrantPoints(mapped, read, projection, inBuild) {
  if (!read?.survey) return { points: mapped.map((f) => ({ id: f.source_key, at: f.point, tags: f.tags })), failures: read?.failures ?? [], list: null };
  const { found, failures, list } = fromList(mapped, read, projection, inBuild, { word: "hydrant", step: STEP });
  return {
    points: found.map(({ entry: h, plan, feature }) => ({
      id: h.source_key, at: plan, tags: feature?.tags ?? { emergency: "fire_hydrant" },
      hydrant: { pressure: h.pressure, top: h.top, top_from: h.top_from, position_from: h.position_from, ...(h.inventory_id != null ? { inventory_id: h.inventory_id } : {}) },
    })),
    failures, list,
  };
}
