// Keep the packet layout used in the paired photo study. Only the supplied
// map facts and public images cross the network. Local span IDs stay here.
import { createHash } from "node:crypto";
import { lstatSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { readPng } from "../png-read.mjs";
import { purposes } from "../../../pipeline/walls/purposes.mjs";

export const model = "google/gemini-helium";
export const hash = value => createHash("sha256").update(value).digest("hex");
const string = { type: "string" };
const pick = (...values) => ({ type: "string", enum: values });
const object = properties => ({ type: "object", additionalProperties: false, properties, required: Object.keys(properties) });
const fields = (keys, fn) => object(Object.fromEntries(keys.map(k => [k, fn(k)])));
const headings = [..."NESW"];
const schema = object({
  purpose: pick(...purposes),
  other: { ...string, description: "Blank unless purpose is other." },
  form: pick("low ledge", "vertical face", "low wall", "tall wall", "railing or fence", "stepped edge", "unclear", "other"),
  identity: pick("clear", "partial", "unlocated"),
  confidence: pick("high", "medium", "low"),
  best_view: pick(..."ABCDNESW", "map_only"),
  observation: string,
  limitation: string,
});
const sameKeys = (data, keys) => data && Object.keys(data).length === keys.length && keys.every(k => Object.hasOwn(data, k));

// Use the public physical tags from the plan, never arbitrary metadata
// from a map export or a reviewer's local working file.
const publicTags = new Set([
  "access", "amenity", "area", "backrest", "barrier", "bridge", "building", "building:levels",
  "building:part", "covered", "embankment", "fence_type", "height", "highway", "historic",
  "industrial", "landuse", "layer", "leisure", "level", "man_made", "material", "min_height",
  "natural", "parking", "railway", "surface", "tunnel", "wall", "water", "waterway", "width",
]);
const label = s => typeof s === "string" && s.trim().length > 0;
const record = v => v !== null && typeof v === "object" && !Array.isArray(v);
const tags = t => record(t) && Object.entries(t).every(([k, v]) => publicTags.has(k) && label(v));

function publicFacts(facts, code) {
  const { subject, touchingFeatures, extentMetres, symbolKey, views } = facts;
  const bad = field => { throw Error(`${code}/facts.json: invalid or unexpected ${field}`); };
  if (!sameKeys(facts, ["subject", "touchingFeatures", "views", "extentMetres", "symbolKey"]) ||
      !Number.isFinite(extentMetres) || extentMetres <= 0 || !label(symbolKey)) bad("map facts");
  if (!record(subject) || !tags(subject.tags) ||
      !Object.keys(subject).every(k => ["tags", "lengthMetres", "gateOnWay"].includes(k)) ||
      ("gateOnWay" in subject && typeof subject.gateOnWay !== "boolean")) bad("subject or map tag");
  if (!Array.isArray(touchingFeatures) || !touchingFeatures.every(f =>
    sameKeys(f, ["tags", "sharedM", "sharedNodes"]) && tags(f.tags) &&
    Number.isFinite(f.sharedM) && f.sharedM >= 0 && Number.isInteger(f.sharedNodes) && f.sharedNodes >= 0))
    bad("touching feature or map tag");
  if (!Array.isArray(views) || !views.every(v => record(v) && label(v.date) && label(v.source) &&
      typeof v.id === "string" && /^[ABCDNESW]$/u.test(v.id) &&
      Object.entries(v).every(([k, value]) => ["id", "date", "source"].includes(k) ||
        (k === "marker" && label(value)) ||
        (["bearingClockwiseFromPlanTop", "tiltFromVertical"].includes(k) && Number.isFinite(value)))))
    bad("camera facts");
  return { subject, touchingFeatures, views, extentMetres, symbolKey };
}

export function photoRequest(batch, subjects, report) {
  const cases = {}, used = new Set(), files = [];
  for (const [code, { way, span }] of Object.entries(subjects)) {
    if (!/^[a-zA-Z][a-zA-Z0-9_-]*$/u.test(code) || !lstatSync(join(batch, code)).isDirectory())
      throw Error(`Invalid photo folder ${code}`);
    if (!sameKeys(subjects[code], ["way", "span"]) || typeof way !== "string" || !/^[0-9a-f]{64}$/u.test(span))
      throw Error(`${code}: expected way and span from walls.json`);
    const row = report.coverage[way];
    const part = row?.purposes?.find(p => p.span === span);
    if (!part) throw Error(`${code}: ${way} has no such fitted span`);
    if (part.purpose !== "unknown" && !part.review) throw Error(`${code}: ${way} already classified as ${part.purpose}`);
    if (used.has(span)) throw Error(`${code}: duplicate span for ${way}`);
    used.add(span);
    const load = name => {
      const path = join(batch, code, name);
      if (!lstatSync(path).isFile()) throw Error(`${path}: expected a regular file`);
      return readFileSync(path);
    };
    const facts = publicFacts(JSON.parse(load("facts.json")), code);
    files.push([code + "/facts.json", JSON.stringify(facts, null, 2)]);
    const length = facts.subject?.lengthMetres;
    // The facts can describe the whole mapped way including an opening.
    if (!Number.isFinite(length) || ![part.length_m, row.in_scope_m + row.outside_m].some(m => Math.abs(m - length) <= 0.0051))
      throw Error(`${code}: length disagrees with ${way} and its placed span`);
    const ids = facts.views.map(v => v.id);
    if (!/^(?:A|AB|ABC|ABCD)NESW$/u.test(ids.join("")))
      throw Error(`${code}: expected dated views starting at A followed by N E S W`);
    cases[code] = ["plan", ...ids];
    for (const id of cases[code]) {
      const bytes = load(id + ".png");
      try {
        readPng(bytes, { pixelsOnly: true });
        files.push([code + "/" + id + ".png", bytes]);
      } catch (cause) {
        throw Error(`${code}/${id}: invalid PNG`, { cause });
      }
    }
  }
  if (!used.size) throw Error("No wall spans in subjects.json");
  const content = [];
  const text = text => content.push({ type: "text", text });
  for (const name of ["common.txt", "question.txt"]) {
    text(name);
    text(readFileSync(join(import.meta.dirname, name), "utf8"));
  }
  text("schema.json");
  text(JSON.stringify(schema, null, 1) + "\n");
  text("cases.json");
  text(JSON.stringify(cases, null, 2) + "\n");
  for (const [name, bytes] of files) {
    text(name);
    if (name.endsWith(".png"))
      content.push({ type: "image_url", image_url: { url: "data:image/png;base64," + bytes.toString("base64") } });
    else text(bytes);
  }
  const answers = fields(Object.keys(cases), code => object({
    answer: schema, seen: { type: "array", items: pick(...cases[code]) }, directions: fields(headings, () => string),
  }));
  const body = JSON.stringify({
    model, messages: [{ role: "user", content }], max_tokens: 32768, reasoning: { effort: "low" },
    response_format: { type: "json_schema", json_schema: { name: "answers", strict: true, schema: answers } },
  });
  return { cases, body, request_sha256: hash(body) };
}

export function checkAnswers(reply, cases) {
  if (reply.model !== model || !Number.isFinite(reply.cost) || reply.cost < 0 || !reply.id ||
      !reply.usage?.prompt_tokens || !reply.usage.completion_tokens || reply.finish !== "stop" || !reply.content)
    throw Error(`Invalid Gateway receipt (finish ${reply.finish}, cost ${reply.cost}). Inspect the saved response.`);
  const data = JSON.parse(reply.content);
  if (!sameKeys(data, Object.keys(cases))) throw Error("Reply differs from requested set of wall spans");
  for (const [code, item] of Object.entries(data)) {
    const a = item?.answer;
    if (!sameKeys(item, ["answer", "directions", "seen"]) ||
        JSON.stringify(item.seen) !== JSON.stringify(cases[code]) ||
        !sameKeys(item.directions, headings) || headings.some(h => typeof item.directions[h] !== "string" || !item.directions[h].trim()) ||
        !sameKeys(a, schema.required) ||
        !schema.required.every(k => typeof a[k] === "string" && (k === "other" || a[k].trim()) &&
          (!schema.properties[k].enum || schema.properties[k].enum.includes(a[k]))) ||
        (a.best_view !== "map_only" && !cases[code].includes(a.best_view)) ||
        (a.purpose === "other") !== !!a.other.trim() ||
        (a.purpose === "unknown" ? a.confidence !== "low" : a.identity === "unlocated"))
      throw Error(`${code}: invalid purpose, confidence or cited view`);
  }
  return data;
}
