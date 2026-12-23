// The member file (docs/FAMILIES.md): a family hero's one input, in its
// building's folder of the world tree. It names a family of this harness
// (pipeline/families/index.mjs) and holds the family's config for the
// building, the fit record and the record of its membership. The build
// runs the family on the base and height it measured and draws the
// building file it returns as a unique hero's (build-slice.mjs). Pure
// functions: no file is read here.

import { parkingOf, readParking } from "../families/detached-parking.mjs";
import { readCarport } from "../families/carport.mjs";
import { FAMILIES } from "../families/index.mjs";
import { BUILDING_FORMAT, BUILDING_VERSION, checkFitRecord, markNumbers } from "./building-file.mjs";

export const MEMBER_FORMAT = "worldkit/member";
export const MEMBER_VERSION = 1;
const DATE = /^\d{4}-\d{2}-\d{2}$/u;
const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);

/**
 * A member file's parsed JSON, validated: { key, written, family { name,
 * version }, fit, membership { photos, matches, differs, reviewed (or
 * null) }, config (as its family reads it) }. Throws, naming `label` and
 * the path, on anything wrong, unknown or not yet supported.
 */
export function readMemberFile(input, label) {
  const fail = (path, message) => {
    throw new Error(`${label}: ${path}: ${message}`);
  };
  const fields = (object, path, required, optional = []) => {
    if (!isObject(object)) fail(path, "not an object");
    for (const key of Object.keys(object)) {
      if (required.includes(key) || optional.includes(key)) continue;
      const at = path ? `${path}.${key}` : key;
      fail(at, "unknown field");
    }
    for (const key of required) if (!(key in object)) fail(path ? `${path}.${key}` : key, "missing");
  };
  const text = (value, path) => {
    if (typeof value !== "string" || value.trim() === "") fail(path, "not a non-empty string");
    return value;
  };
  const date = (value, path) => {
    if (!DATE.test(text(value, path)) || Number.isNaN(Date.parse(`${value}T00:00:00Z`))) fail(path, `"${value}" is not a date (YYYY-MM-DD)`);
    return value;
  };

  const file = structuredClone(input);
  fields(file, "", ["format", "version", "key", "family", "written", "fit", "membership", "config"], ["attachments"]);
  if (file.format !== MEMBER_FORMAT) fail("format", `"${file.format}" is not "${MEMBER_FORMAT}"`);
  if (file.version !== MEMBER_VERSION) fail("version", `${file.version} is not read: this harness reads member files of version ${MEMBER_VERSION} only`);
  fields(file.key, "key", ["map_id", "snapshot"]);
  text(file.key.map_id, "key.map_id");
  date(file.key.snapshot, "key.snapshot");
  fields(file.written, "written", ["model", "date", "description"]);
  text(file.written.model, "written.model");
  date(file.written.date, "written.date");
  text(file.written.description, "written.description");
  fields(file.family, "family", ["name", "version"]);
  const family = FAMILIES.get(file.family.name);
  if (!family) fail("family.name", `${JSON.stringify(file.family.name)} is not a family of this harness (${[...FAMILIES.keys()].join(", ")})`);
  if (file.family.version !== family.version) fail("family.version", `${file.family.version} is not read: the ${family.name} family reads version ${family.version} only`);
  // The base is the build's (docs/FAMILIES.md, A family is harness code): a member records none.
  checkFitRecord(file.fit, fail, { base: false });
  markNumbers([{ object: file.fit.outline, path: "fit.outline" }], fail);
  fields(file.membership, "membership", ["photos", "matches", "differs"], ["reviewed"]);
  if (!Array.isArray(file.membership.photos) || file.membership.photos.length === 0) fail("membership.photos", "not a list of at least one dated photo it was judged from");
  file.membership.photos.forEach((p, k) => text(p, `membership.photos.${k}`));
  text(file.membership.matches, "membership.matches");
  text(file.membership.differs, "membership.differs");
  if (file.membership.reviewed !== undefined) {
    fields(file.membership.reviewed, "membership.reviewed", ["model", "date"]);
    text(file.membership.reviewed.model, "membership.reviewed.model");
    date(file.membership.reviewed.date, "membership.reviewed.date");
  }
  if (file.attachments !== undefined && (family.name !== "housing" || !Array.isArray(file.attachments) || !file.attachments.length))
    fail("attachments", "expected a nonempty list of housing carports");
  const attachments = (file.attachments ?? []).map((a, i) => (a?.kind === "detached_parking" ? readParking : readCarport)(a, fail, "attachments." + i));
  const config = family.readConfig(file.config, fail);
  return {
    key: file.key, written: file.written, family: { name: family.name, version: family.version }, fit: file.fit,
    membership: { ...file.membership, reviewed: file.membership.reviewed ?? null }, config, attachments,
  };
}

/**
 * The building file a member's family generates (docs/BUILDINGS.md, The
 * format), and what it took from the family's defaults. site: { outline
 * (the fitted ring, e0 first), courtyards, base { elevation_m, ev }, height
 * { m, ev } }, as the build measured them. Throws, naming the building, on
 * what its family cannot draw.
 */
export function generateMember(member, site) {
  const family = FAMILIES.get(member.family.name);
  const key = member.key.map_id;
  const { frame, volumes } = family.generate(member.config, { ...site, key, attachments: member.attachments.filter(a => a.kind === "carport"), courtyards: site.courtyards ?? member.fit.courtyards ?? [] });
  const raw = {
    format: BUILDING_FORMAT,
    version: BUILDING_VERSION,
    key: member.key,
    written: { model: member.written.model, date: member.written.date, description: `member file of ${key} by ${member.written.model} (${member.written.date}), ${member.written.description}; generated by pipeline/families/${family.name}.mjs, version ${family.version}` },
    fit: { ...member.fit, base: site.base },
    frame,
    volumes,
  };
  const parking = parkingOf(key, member.config.row, site, member.attachments.filter(a => a.kind === "detached_parking"));
  return { raw, listed: member.config.listed, parking };
}
