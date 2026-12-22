// The look file (docs/LOOKS.md; PROTOTYPE, branch proto/looks): a model's
// picks from the catalogue of building looks for one building. This module
// reads and validates a look against the kit's catalogue (failing closed,
// naming the file and the path), resolves same_as_body, and maps each
// zone's material and colour word to one palette swatch: a pair the palette
// has no swatch for is drawn in the default stone and listed in not_drawn,
// never given a nearest colour. Pure: the catalogue and the palette are the
// kit's JSON (pipeline/kit/), no other file is read.

import { checkCourts } from "./courtyards.mjs";
import CATALOGUE_JSON from "../kit/catalogue.json" with { type: "json" };
import PALETTE_JSON from "../kit/palette.json" with { type: "json" };

export const LOOK_FORMAT = "worldkit/look";
// The look version read: 2 (the owner, 2026-11-28): every parameter a
// forced pick, with an optional better_option saying what better value is
// missing; cannot_tell stays; there is no "missing". Version 1 (the 140
// stored shootout answers' form, with "missing" and its sentence) is retired
// (pre-alpha: AGENTS.md, Guardrails): refused by name; those answers stay shootout
// records, not inputs.
export const LOOK_VERSION = 2;
// written.model: a model id, not a description (a placeholder is refused).
const MODEL_ID = /^[a-z0-9][a-z0-9._/-]*$/u;
export const CATALOGUE = Object.freeze(CATALOGUE_JSON);

export function roofConflict(shape, material, catalogue = CATALOGUE) {
  return catalogue.forbidden_roof_pairs.find(pair => pair.roof_shape === shape && pair.roof_material === material);
}

export function roofConflictMessage(pair) {
  return `roof_shape=${pair.roof_shape} and roof_material=${pair.roof_material} cannot be combined. ${pair.reason}`;
}

export const PALETTE = Object.freeze(PALETTE_JSON);

const DATE = /^\d{4}-\d{2}-\d{2}$/u;
const UNSEEN = "cannot_tell";
// In a several-pick parameter these stand alone (the pick format's rules).
const ALONE = ["none", "bare", "cannot_tell"];
// A parameter whose catalogue zones are more than one is answered per zone
// (wall_material, wall_colour, window_arrangement), with same_as_body only
// in the base and top, resolved to the body's answer.
const zoned = (param) => param.zones?.length > 1;
const ZONES = ["base", "body", "top"];
const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
// The base's storeys by its pick, where the pick alone says it: one_storey is
// one, no_distinct_base none (multi_storey carries its own count). The one
// place this is said; the generator's rule for a ruled base reads it here.
export const BASE_STOREYS = Object.freeze({ one_storey: 1, no_distinct_base: 0 });
// A migrated answer's marks (docs/LOOKS.md, Catalogue migrations; the owner,
// 2026-12-09): per field the migration touched, carried (the same meaning in
// the new version), inferred (settled by the look's own text, quoted) or
// not_asked (never asked, or the old answer no longer settles it: the field
// is cannot_tell, drawn by the unseen rule); and asked (a not_asked field
// re-asked later from the look's photos: the answer is the asking model's,
// quoted from the photo, `asked` naming the model and date).
export const MIGRATION_MARKS = Object.freeze(["carried", "inferred", "not_asked", "asked"]);
// Where an inferred answer's quote is from: the part's summary, or a note or
// better_option of the old look's answers.
export const QUOTE_FROM = /^(summary|[a-z_]+(\.(base|body|top))?\.(note|better_option))$/u;
// Where an asked answer's quote is from: the photo file it was seen in.
const PHOTO_FROM = /^[a-z0-9][a-z0-9_-]*\.jpg$/u;

/**
 * A look's parsed JSON, validated and resolved: { key, written, catalogue
 * (the version its answers are in: the kit's), provenance ([{ part, param,
 * zone, field, mark: carried | inferred | not_asked | asked | null,
 * cannot_tell, by, from, asked }] for every field a migration marked and
 * every cannot_tell; by, from and asked as the mark's `migrated` gives them,
 * else null), fit,
 * seen_faces (edge numbers), part (the one part as given), picks (per
 * parameter its list of value ids; wall_material and wall_colour per zone,
 * same_as_body resolved), walls: per zone { material, colour, swatch, from: "picked" |
 * "same_as_body" }, roof: { material, colour, swatch } (catalogue 1.3: the
 * palette's roof table's swatch, roof_default for a roof not seen or a pair
 * with no swatch), not_drawn: [{ param: "wall", zones, value, reason }] (a
 * pair with no swatch, one line for its zones; { param: "roof", value,
 * reason } for a roof's), parts (each with its own roof), requests (each
 * better_option), base_storeys (the base's storeys: multi_storey's count,
 * BASE_STOREYS for the others, null when unseen; each part carries its
 * own), tall_ground_storey (true, false or "cannot_tell" for a base with a
 * ground row, null otherwise; each part carries its own) }. Throws, naming `label` and the path, on anything wrong or
 * unknown.
 */
// A parameter's extra answer fields, from its values' answered_with:
// { field: { valueId: { kind, ... } } }. An unknown kind is refused.
function answeredWith(param, catalogue) {
  const out = {};
  for (const v of param.values) {
    if (v.answered_with !== undefined && param.select !== "one") throw new Error(`catalogue ${catalogue.version} ${param.id}.${v.id}.answered_with: ${param.id} takes several picks: only a one-pick parameter's values are answered with more than their pick`);
    for (const [f, want] of Object.entries(v.answered_with ?? {})) {
      const at = `catalogue ${catalogue.version} ${param.id}.${v.id}.answered_with.${f}`;
      if (want?.kind === "whole_number") {
        if (!Number.isInteger(want.min) || !Number.isInteger(want.max) || want.min > want.max) throw new Error(`${at}: a whole_number needs whole min and max, min <= max`);
      } else if (want?.kind !== "true_or_false") throw new Error(`${at}: kind ${JSON.stringify(want?.kind)} is not whole_number or true_or_false`);
      (out[f] ??= {})[v.id] = want;
    }
  }
  return out;
}
// A true_or_false field may be cannot_tell, as any pick may (not seen, or a
// migration did not ask it); a whole number may not (an unseen count is an
// unseen base: cannot_tell for the pick).
const kindWords = (want) => (want.kind === "whole_number" ? `a whole number from ${want.min} to ${want.max}` : "true, false or cannot_tell");
const kindOk = (want, v) => (want.kind === "whole_number" ? Number.isInteger(v) && v >= want.min && v <= want.max : typeof v === "boolean" || v === UNSEEN);

// The migrations that converted a look, after its writer's catalogue: words
// for a log or a building file's description ("" for a look written at the
// kit's version).
export const migratedWords = (written) => (written.migrations ?? []).map((m) => `, converted to ${m.to} by ${m.by} (${m.date})`).join("");

export function readLook(input, label, { catalogue = CATALOGUE, palette = PALETTE } = {}) {
  const fail = (path, message) => {
    throw new Error(`${label}: ${path}: ${message}`);
  };
  const fields = (object, path, required, optional = []) => {
    if (!isObject(object)) fail(path || "(top)", "not an object");
    for (const key of Object.keys(object)) if (!required.includes(key) && !optional.includes(key)) fail(path ? `${path}.${key}` : key, "unknown field");
    for (const key of required) if (!(key in object)) fail(path ? `${path}.${key}` : key, "missing");
  };
  const text = (value, path) => {
    if (typeof value !== "string" || value.trim() === "") fail(path, "not a non-empty string");
    return value;
  };
  const date = (value, path) => {
    if (!DATE.test(text(value, path)) || Number.isNaN(Date.parse(`${value}T00:00:00Z`))) fail(path, `"${value}" is not a date (YYYY-MM-DD)`);
  };
  const finite = (value, path) => {
    if (typeof value !== "number" || !Number.isFinite(value)) fail(path, `not a finite number (${String(value)})`);
    return value;
  };

  const look = structuredClone(input);
  fields(look, "", ["format", "version", "key", "written", "fit", "seen_faces", "parts"]);
  if (look.format !== LOOK_FORMAT) fail("format", `"${look.format}" is not "${LOOK_FORMAT}"`);
  if (look.version === 1) fail("version", "1 is retired (pre-alpha): this harness reads look version 2 only (version 1 was the stored shootout answers' form, with \"missing\"; they are records, not inputs)");
  if (look.version !== LOOK_VERSION) fail("version", `${look.version} is not read: this harness reads look version ${LOOK_VERSION} only`);
  fields(look.key, "key", ["map_id", "snapshot"]);
  text(look.key.map_id, "key.map_id");
  date(look.key.snapshot, "key.snapshot");
  fields(look.written, "written", ["model", "date", "catalogue", "run_record"], ["migrations"]);
  text(look.written.model, "written.model");
  if (!MODEL_ID.test(look.written.model)) fail("written.model", `${JSON.stringify(look.written.model)} is not a model id (lower-case letters, digits, ".", "_", "/" and "-"): set the exact model the look was picked by`);
  date(look.written.date, "written.date");
  // written.catalogue is what the writer picked from; a migration that
  // converted the look is listed after it, a chain ending at the catalogue
  // its answers are in, which must be the kit's (one version read).
  let current = look.written.catalogue;
  const migrations = look.written.migrations ?? [];
  if (look.written.migrations !== undefined) {
    if (!Array.isArray(migrations)) fail("written.migrations", "not a list");
    if (migrations.length === 0) fail("written.migrations", "an empty list: leave it out on a look no migration converted");
    migrations.forEach((m, k) => {
      const at = `written.migrations.${k}`;
      fields(m, at, ["from", "to", "by", "date"]);
      text(m.from, `${at}.from`);
      text(m.to, `${at}.to`);
      text(m.by, `${at}.by`);
      date(m.date, `${at}.date`);
      if (m.from !== current) fail(`${at}.from`, `${m.from} does not follow catalogue ${current}`);
      current = m.to;
    });
  }
  if (current !== catalogue.version) fail("written.catalogue", `catalogue ${current}, the kit's is ${catalogue.version}: a look is read only at the kit's version; convert it with its migration (pipeline/migrations)`);
  if (!/^sha256:[0-9a-f]{64}$/u.test(typeof look.written.run_record === "string" ? look.written.run_record : "")) fail("written.run_record", `"${look.written.run_record}" is not "sha256:<64 hex digits>" (the stored run record's hash)`);
  if (/^sha256:(.)\1{63}$/u.test(look.written.run_record)) fail("written.run_record", `a placeholder (one digit 64 times), not the stored run record's hash`);

  // A fit record (the building file's outline record, which fitCheck reads)
  // and the seen faces on its edges.
  const fitOf = (fit, path) => {
    fields(fit, path, ["outline", "stands_on"], path === "fit" ? ["courtyards"] : []);
    if (fit.courtyards !== undefined) checkCourts(fit.courtyards, path);
    fields(fit.outline, `${path}.outline`, ["lengths_m", "turns_deg", "e0_bearing_deg"]);
    const { lengths_m: lengths, turns_deg: turns } = fit.outline;
    if (!Array.isArray(lengths) || lengths.length < 3) fail(`${path}.outline.lengths_m`, "not a list of at least three edge lengths");
    lengths.forEach((n, k) => {
      if (!(finite(n, `${path}.outline.lengths_m.${k}`) > 0)) fail(`${path}.outline.lengths_m.${k}`, `${n} is not a length`);
    });
    if (!Array.isArray(turns) || turns.length !== lengths.length) fail(`${path}.outline.turns_deg`, `not a list of ${lengths.length} turns`);
    turns.forEach((n, k) => finite(n, `${path}.outline.turns_deg.${k}`));
    finite(fit.outline.e0_bearing_deg, `${path}.outline.e0_bearing_deg`);
    text(fit.stands_on, `${path}.stands_on`);
    return lengths.length;
  };
  const seenOf = (list, n, path) => {
    if (!Array.isArray(list)) fail(path, "not a list of edge ids");
    const seen = list.map((name, k) => {
      const match = /^e(\d+)$/u.exec(typeof name === "string" ? name : "");
      if (!match || Number(match[1]) >= n) fail(`${path}.${k}`, `"${name}" is not an edge of the ${n}-edge outline (e0 to e${n - 1})`);
      return Number(match[1]);
    });
    if (new Set(seen).size !== seen.length) fail(path, "names an edge twice");
    return seen;
  };
  const n = fitOf(look.fit, "fit");
  const seen = seenOf(look.seen_faces, n, "seen_faces");

  // The parts: exactly one covering the outline (the look's own fit and
  // seen faces), and at most one a map member, each with its own fit
  // record and seen faces on its own ring's edges.
  if (!Array.isArray(look.parts) || look.parts.length === 0) fail("parts", "not a list of at least one part");
  const params = new Map(catalogue.parameters.map((p) => [p.id, p]));
  const requests = [];
  const provenance = [];
  const covered = new Set();
  const partIds = new Set();
  const parts = look.parts.map((part, j) => {
    const at = `parts[${j}]`;
    if (!isObject(part)) fail(at, "not an object");
    const member = part.covers !== "outline";
    if (member && !/^[a-z]?\d+$|^[a-z][a-z0-9_-]*\d+$/u.test(typeof part.covers === "string" ? part.covers : "")) fail(`${at}.covers`, `"${part.covers}" is not "outline" or a map id`);
    if (covered.has(part.covers)) fail(`${at}.covers`, part.covers === "outline" ? "a second part covering the outline" : `${part.covers} is covered twice`);
    covered.add(part.covers);
    if (!member && (part.fit !== undefined || part.seen_faces !== undefined)) fail(`${at}.fit`, "the outline part takes the look's own fit and seen_faces; only a member's part carries its own");
    fields(part, at, member ? ["id", "covers", "fit", "seen_faces", "answers"] : ["id", "covers", "answers"], ["second_part_details", "confidence", "summary"]);
    if (!/^[a-z0-9][a-z0-9_-]*$/u.test(typeof part.id === "string" ? part.id : "")) fail(`${at}.id`, `"${part.id}" is not an id`);
    if (partIds.has(part.id)) fail(`${at}.id`, `"${part.id}" names two parts`);
    partIds.add(part.id);
    if (part.confidence !== undefined && !["low", "medium", "high"].includes(part.confidence)) fail(`${at}.confidence`, `"${part.confidence}" is not low, medium or high`);
    if (part.summary !== undefined) text(part.summary, `${at}.summary`);
    const partSeen = member ? seenOf(part.seen_faces, fitOf(part.fit, `${at}.fit`), `${at}.seen_faces`) : seen;
    return { ...readAnswers(part, at), id: part.id, covers: part.covers, fit: member ? part.fit : look.fit, seen_faces: partSeen };
  });
  if (!covered.has("outline")) fail("parts", "no part covers the outline");

  function readAnswers(part, at) {
  // The answers, every catalogue parameter once, in the pick format.
  fields(part.answers, `${at}.answers`, [...params.keys()]);
  const picks = {};
  let baseStoreys;
  let tallGround;
  const answer = (value, path, param, zone) => {
    const extra = answeredWith(param, catalogue);
    fields(value, path, ["pick"], ["better_option", "note", "migrated", ...Object.keys(extra)]);
    if (value.note !== undefined) {
      if (param.id !== "family") fail(`${path}.note`, "a note is allowed only on the family answer");
      text(value.note, `${path}.note`);
    }
    const list = value.pick;
    if (!Array.isArray(list) || list.length === 0) fail(`${path}.pick`, "not a list of at least one value id");
    const ids = new Set(param.values.map((v) => v.id));
    list.forEach((id, k) => {
      if (id === "same_as_body" && ids.has(id) && zone === "body") fail(`${path}.pick.${k}`, "same_as_body is allowed only in the base and top zones");
      if (!ids.has(id) && id !== UNSEEN && id !== "missing") fail(`${path}.pick.${k}`, `"${id}" is not a value of ${param.id} (catalogue ${catalogue.version})`);
    });
    if (new Set(list).size !== list.length) fail(`${path}.pick`, "names a value twice");
    if (param.select === "one" && list.length !== 1) fail(`${path}.pick`, `${param.id} takes exactly one pick, given ${list.length}`);
    for (const alone of ALONE) if (list.includes(alone) && list.length > 1) fail(`${path}.pick`, `"${alone}" is never combined with another pick`);
    list.forEach((id, k) => {
      if (id === "missing") fail(`${path}.pick.${k}`, 'version 2 has no "missing": pick the nearest value and say what is missing in better_option');
    });
    if (value.better_option !== undefined) {
      if (list.includes(UNSEEN)) fail(`${path}.better_option`, "not with cannot_tell: a better option needs the thing to be seen");
      requests.push({ part: part.id, param: param.id, zone, pick: [...list], request: text(value.better_option, `${path}.better_option`) });
    }
    // A value's extra answer fields (catalogue 1.2: base_height's storeys and
    // tall_ground_storey) are the ones its answered_with names; one way, found
    // there and nowhere else. Required with that value, refused with any other.
    for (const [f, byValue] of Object.entries(extra)) {
      if (f in value && !byValue[list[0]]) {
        const ids = Object.keys(byValue);
        fail(`${path}.${f}`, `given with ${list[0]}: only ${ids.join(", ")} answer${ids.length === 1 ? "s" : ""} it`);
      }
    }
    const given = {};
    for (const [f, byValue] of Object.entries(extra)) {
      const want = byValue[list[0]];
      if (!want) continue;
      if (!(f in value)) fail(`${path}.${f}`, `missing: ${list[0]} is answered with ${f}, ${kindWords(want)}`);
      if (!kindOk(want, value[f])) fail(`${path}.${f}`, `${JSON.stringify(value[f])} is not ${kindWords(want)}`);
      given[f] = value[f];
    }
    // The answer's provenance: the migration's mark per field, and every
    // cannot_tell (a model's own has no mark; a migration's is not_asked).
    const unseen = { pick: list.includes(UNSEEN), ...Object.fromEntries(Object.entries(given).map(([f, v]) => [f, v === UNSEEN])) };
    const marks = value.migrated === undefined ? {} : migratedMarks(value.migrated, `${path}.migrated`, list, unseen, given);
    // With a mark: the migration (by), the quote's source (from: the look's
    // text, or the photo an asked answer was seen in) and who asked when.
    const source = (f) => (marks[f] ? { by: value.migrated.by, from: value.migrated.from ?? null, asked: value.migrated.asked ?? null } : { by: null, from: null, asked: null });
    for (const f of Object.keys(unseen)) if (marks[f] || unseen[f]) provenance.push({ part: part.id, param: param.id, zone, field: f, mark: marks[f] ?? null, cannot_tell: unseen[f], ...source(f) });
    if (param.id === "base_height") {
      // multi_storey gives its count; the pick alone says the others'.
      baseStoreys = "storeys" in given ? given.storeys : BASE_STOREYS[list[0]] ?? null;
      tallGround = "tall_ground_storey" in given ? given.tall_ground_storey : null;
    }
    return [...list];
  };
  // A migrated answer's `migrated`: { by, marks, from?, quote?, asked?, was },
  // checked against the answer's own values; gives the marks.
  const migratedMarks = (m, path, list, unseen, values) => {
    if (migrations.length === 0) fail(path, "the look lists no migration in written.migrations");
    fields(m, path, ["by", "marks", "was"], ["from", "quote", "asked"]);
    if (!migrations.some((x) => x.by === m.by)) fail(`${path}.by`, `${JSON.stringify(m.by)} is not a migration in written.migrations`);
    if (!isObject(m.was)) fail(`${path}.was`, "not an object (the old answer, as it was)");
    if (!isObject(m.marks) || Object.keys(m.marks).length === 0) fail(`${path}.marks`, "not an object of at least one field's mark");
    for (const [f, word] of Object.entries(m.marks)) {
      if (!(f in unseen)) fail(`${path}.marks.${f}`, `the answer has no ${f}`);
      if (!MIGRATION_MARKS.includes(word)) fail(`${path}.marks.${f}`, `${JSON.stringify(word)} is not carried, inferred, not_asked or asked`);
      const shown = f === "pick" ? list.join(", ") : JSON.stringify(values[f]);
      if (word === "not_asked" && !unseen[f]) fail(`${path}.marks.${f}`, `not_asked, but the answer is ${shown}: not_asked is cannot_tell`);
      if (word === "inferred" && unseen[f]) fail(`${path}.marks.${f}`, "inferred, but the answer is cannot_tell");
    }
    for (const f of Object.keys(unseen)) if (!(f in m.marks)) fail(`${path}.marks.${f}`, "missing: every field of a migrated answer is marked");
    const words = Object.values(m.marks);
    const isAsked = words.includes("asked");
    if (isAsked && words.includes("inferred")) fail(`${path}.marks`, "asked and inferred in one answer: one quote cannot be from the look's text and a photo");
    if (words.includes("inferred") && m.quote === undefined) fail(`${path}.quote`, "missing: an inferred answer quotes the look's own text");
    if (isAsked && m.quote === undefined) fail(`${path}.quote`, "missing: an asked answer quotes what was seen, from the photo it was seen in");
    if (isAsked && m.asked === undefined) fail(`${path}.asked`, "missing: an asked answer names the model that asked and the date ({ model, date })");
    if (!isAsked && m.asked !== undefined) fail(`${path}.asked`, "given, but no field is marked asked");
    if (m.quote !== undefined && m.from === undefined) fail(`${path}.from`, "missing: a quote names where it is from");
    if (m.from !== undefined && m.quote === undefined) fail(`${path}.quote`, "missing: a from names a quote");
    const from = typeof m.from === "string" ? m.from : "";
    if (m.from !== undefined && isAsked && !PHOTO_FROM.test(from)) fail(`${path}.from`, `${JSON.stringify(m.from)} is not a photo file (.jpg): an asked answer is quoted from the photo it was seen in`);
    if (m.from !== undefined && !isAsked && !QUOTE_FROM.test(from)) fail(`${path}.from`, `${JSON.stringify(m.from)} is not summary or a <param>[.<zone>].note or .better_option`);
    if (m.quote !== undefined) text(m.quote, `${path}.quote`);
    if (isAsked) {
      fields(m.asked, `${path}.asked`, ["model", "date"]);
      text(m.asked.model, `${path}.asked.model`);
      if (!MODEL_ID.test(m.asked.model)) fail(`${path}.asked.model`, `${JSON.stringify(m.asked.model)} is not a model id (lower-case letters, digits, ".", "_", "/" and "-"): the exact model that asked`);
      date(m.asked.date, `${path}.asked.date`);
    }
    return m.marks;
  };
  for (const [id, param] of params) {
    const path = `${at}.answers.${id}`;
    if (zoned(param)) {
      if (param.zones.join() !== ZONES.join()) fail(path, `catalogue ${catalogue.version} zones ${param.zones.join(", ")}: a zoned parameter has the zones base, body, top`);
      fields(part.answers[id], path, ZONES);
      picks[id] = Object.fromEntries(ZONES.map((zone) => [zone, answer(part.answers[id][zone], `${path}.${zone}`, param, zone)]));
    } else picks[id] = answer(part.answers[id], path, param, null);
  }
  const conflict = roofConflict(picks.roof_shape[0], picks.roof_material[0], catalogue);
  if (conflict) fail(`${at}.answers.roof_material.pick`, `${roofConflictMessage(conflict)} Recheck both picks against the photos. For an unsupported observation use cannot_tell with basis "none".`);
  if (picks.ridge_axis[0] !== UNSEEN && !["gabled", "stepped_gable", "hipped"].includes(picks.roof_shape[0])) {
    fail(`${at}.answers.ridge_axis.pick`, `a ridge axis needs a gabled, stepped gable or hipped roof, given ${picks.roof_shape[0]}: use cannot_tell`);
  }
  const second = picks.second_part[0];
  const hasDetails = part.second_part_details !== undefined;
  if (["lower_part", "other_faces"].includes(second) && !hasDetails) fail(`${at}.second_part_details`, `missing: second_part is ${second}`);
  if (!["lower_part", "other_faces"].includes(second) && hasDetails) fail(`${at}.second_part_details`, `given though second_part is ${second}`);
  if (hasDetails) {
    const names = catalogue.second_part_details.parameters;
    fields(part.second_part_details, `${at}.second_part_details`, names);
    for (const id of names) {
      const list = answer(part.second_part_details[id], `${at}.second_part_details.${id}`, { ...params.get(id), select: "one" }, null);
      if (list.includes("same_as_body")) fail(`${at}.second_part_details.${id}.pick.0`, "same_as_body is not allowed in second_part_details");
    }
  }

  // same_as_body resolved; each zone's wall to one swatch, or listed: a pair
  // the palette has no swatch for is one line naming its zones. An unseen
  // wall (cannot_tell) is the generator's to dress by rule.
  const notDrawn = [];
  const walls = {};
  for (const zone of ZONES) {
    const take = (id) => (picks[id][zone][0] === "same_as_body" ? picks[id].body[0] : picks[id][zone][0]);
    const from = picks.wall_material[zone][0] === "same_as_body" || picks.wall_colour[zone][0] === "same_as_body" ? "same_as_body" : "picked";
    const [material, colour] = [take("wall_material"), take("wall_colour")];
    for (const [id, param] of params) if (zoned(param)) picks[id][zone] = [take(id)];
    let swatch = palette.default;
    if (material !== UNSEEN && colour !== UNSEEN) {
      const id = palette.wall[material]?.[colour];
      if (id === undefined) fail(`${at}.answers.wall_colour.${zone}`, `the palette's table has no entry for ${material} in ${colour}`);
      if (id === null) {
        const value = `${material} + ${colour}`;
        const line = notDrawn.find((x) => x.value === value);
        if (line) line.zones.push(zone);
        else notDrawn.push({ param: "wall", zones: [zone], value, reason: `the palette has no swatch for ${material} in ${colour}: the wall is drawn in the default stone (${palette.default})` });
      } else swatch = id;
    }
    walls[zone] = { material, colour, swatch, from };
  }
  // The roof (catalogue 1.3, from the aerial): roof_material and roof_colour
  // to one swatch by the palette's roof table, as a wall's pair. A roof not
  // seen (either answer cannot_tell, a migration's not_asked included) is
  // today's roof, the palette's roof_default: a defined value, which the
  // generator reports as not drawn. A pair the table gives no swatch is
  // drawn in roof_default too and listed; a pair the table lacks refuses.
  const [roofMaterial, roofColour] = [picks.roof_material[0], picks.roof_colour[0]];
  let roofSwatch = palette.roof_default;
  if (roofMaterial !== UNSEEN && roofColour !== UNSEEN) {
    const id = palette.roof[roofMaterial]?.[roofColour];
    if (id === undefined) fail(`${at}.answers.roof_colour`, `the palette's roof table has no entry for ${roofMaterial} in ${roofColour}`);
    if (id === null) notDrawn.push({ param: "roof", value: `${roofMaterial} + ${roofColour}`, reason: `the palette has no swatch for a ${roofMaterial} roof in ${roofColour}: the roof is drawn in today's roof (${palette.roof_default})` });
    else roofSwatch = id;
  }
  const roof = { material: roofMaterial, colour: roofColour, swatch: roofSwatch };
  return { part, picks, walls, roof, not_drawn: notDrawn, base_storeys: baseStoreys, tall_ground_storey: tallGround };
  }
  const outline = parts.find((p) => p.covers === "outline");
  return { key: look.key, written: look.written, catalogue: current, provenance, version: look.version, fit: look.fit, seen_faces: seen, part: outline.part, picks: outline.picks, walls: outline.walls, roof: outline.roof, not_drawn: outline.not_drawn, base_storeys: outline.base_storeys, tall_ground_storey: outline.tall_ground_storey, parts, requests };
}
