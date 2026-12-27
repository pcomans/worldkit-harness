// A structure file (docs/STRUCTURES.md): one hero structure, a bridge or a
// viaduct, authored whole in the world tree at
// <square>/structures/<id>/structure.json. It names stretches of map ways
// (whole ways, or a way's station range) whose roads it bears, as
// roadways. The structure holds no road height: each borne way is
// planned by the build as any deck (decks.mjs planDecks, at the way's own
// width), and the roadway's slab is the build's deck mesher (deckMesh) run
// over that plan at the roadway's width, shifted by its u_m. The build no
// longer draws the borne stations. Tubes, bars and cables are checked
// here before their meshes are made on the planned roadways.
//
// Not structures.mjs, which sorts the map's ways into structure ways.

import { stationFrame } from "./station-frame.mjs";
import { markNumbers } from "./building-file.mjs";
import { END_BLEND_M, OUTSIDE_PLACE, STATION_M, lineDigest, pointAt, slabRows } from "./decks.mjs";
import { project } from "./ground-moves.mjs";
import { round3 } from "./util.mjs";

export const STRUCTURE_FILE = "structure.json";
export const STRUCTURE_FORMAT = "world-harness/structure";
// The one version read: any other is refused by name.
export const STRUCTURE_VERSION = 1;
// A borne way's map line lies on its roadway's surface: within half the
// width less this margin of the surface's middle (the drive check reads
// the road under the map line).
export const LINE_MARGIN_M = 0.5;
// A roadway's strip: its surface widened by this much on both sides.
export const STRIP_M = 1;
// Within this of a roadway's height, a drawn road way in its strip is the
// same road: borne, or the build is refused.
export const SAME_ROAD_M = 2;
// A roadway's slab at most this many times its way's own width: between
// station rows a slab is its own triangulation of the way's plan, and a
// wider one departs from the plan's surface further (docs/STRUCTURES.md).
export const MAX_WIDTH_SHARE = 2;
// The supported part kinds and the planned steps for remaining kinds.
const READ_HERE = "this step";
export const PART_KINDS = Object.freeze({
  sweep: "step A2", bar: READ_HERE, prism: "step A2",
  post: "the span step", face: "the span step", cable: READ_HERE,
  tube: READ_HERE, solid: "the step whose case first needs it",
});
// What the closed bore does not read yet: each refused by its name, with
// the part of the tunnel step that brings it.
const TUBE_LATER = "the tunnel step's second part (the covered stretch and the fork)";

/**
 * A `tube` part's own form (docs/STRUCTURES.md, A tube): its range on the
 * frame roadway's way (`along`, one of its levels), a box section, its
 * levels bottom to top (each a roadway of the file; the top one with a
 * roof), walls on both sides over its whole range, and a portal at each
 * end. Numbers marked as any (the part's ev; a portal's own ev, else the
 * part's); its s ranges and roadway ids are addresses. Throws through fail.
 */
function readTube(part, path, { fields, text, positive, range, fail, roadwayIds, evidenced }) {
  fields(part, path, ["id", "kind", "s", "along", "section", "levels", "sides", "ends", "colour", "inner_colour"], ["ev", "ev_by"]);
  range(part.s, `${path}.s`);
  if (!roadwayIds.has(part.along)) fail(`${path}.along`, `${JSON.stringify(part.along)} is not one of its roadways (${[...roadwayIds].join(", ")})`);
  fields(part.section, `${path}.section`, ["kind", "inner_width_m", "wall_m", "invert_m"]);
  if (part.section.kind === "arch") fail(`${path}.section.kind`, "arch: not read (dropped from the tunnel step, 2026-12-09: a box stands in, marked a guess)");
  if (part.section.kind !== "box") fail(`${path}.section.kind`, `${JSON.stringify(part.section.kind)} is not a section kind (box)`);
  for (const k of ["inner_width_m", "wall_m", "invert_m"]) positive(part.section[k], `${path}.section.${k}`);
  if (!Array.isArray(part.levels) || part.levels.length === 0) fail(`${path}.levels`, "not a list of at least one level { roadway, clear_m }, bottom to top");
  part.levels.forEach((level, k) => {
    const at = `${path}.levels[${k}]`;
    fields(level, at, ["roadway", "clear_m"], ["top"]);
    if (!roadwayIds.has(level.roadway)) fail(`${at}.roadway`, `${JSON.stringify(level.roadway)} is not one of its roadways (${[...roadwayIds].join(", ")})`);
    positive(level.clear_m, `${at}.clear_m`);
    const last = k === part.levels.length - 1;
    if (level.top === "open") fail(`${at}.top`, `"open": an open top is not read before ${TUBE_LATER}`);
    if (!last && level.top !== undefined) fail(`${at}.top`, "only the top level has a top (the levels run bottom to top)");
    if (last && level.top === undefined) fail(`${at}.top`, "missing: the top level's top, { roof_m }");
    if (last) {
      fields(level.top, `${at}.top`, ["roof_m"]);
      positive(level.top.roof_m, `${at}.top.roof_m`);
    }
  });
  if (!part.levels.some((level) => level.roadway === part.along)) fail(`${path}.along`, `${part.along} is none of its levels' roadways: a tube runs along one of its own levels`);
  fields(part.sides, `${path}.sides`, ["left", "right"]);
  for (const side of ["left", "right"]) {
    const runs = part.sides[side];
    if (!Array.isArray(runs) || runs.length === 0) fail(`${path}.sides.${side}`, "not a list of at least one run { s, is }");
    runs.forEach((run, k) => {
      const at = `${path}.sides.${side}[${k}]`;
      fields(run, at, ["s", "is"]);
      range(run.s, `${at}.s`);
      if (run.is !== "wall") fail(`${at}.is`, `${JSON.stringify(run.is)}: only "wall" is read (columns and an open side come with ${TUBE_LATER})`);
      const from = k === 0 ? part.s[0] : runs[k - 1].s[1];
      if (Math.abs(run.s[0] - from) > 1e-9) fail(`${at}.s`, `[${run.s.join(", ")}] does not start where ${k === 0 ? "the part" : "the run before it ends"} does (${from})`);
    });
    if (Math.abs(runs.at(-1).s[1] - part.s[1]) > 1e-9) fail(`${path}.sides.${side}`, `its runs end at ${runs.at(-1).s[1]}, not at the part's end ${part.s[1]}: a side runs the part's whole length`);
  }
  fields(part.ends, `${path}.ends`, ["start", "end"]);
  for (const end of ["start", "end"]) {
    const at = `${path}.ends.${end}`;
    if (!(part.ends[end] !== null && typeof part.ends[end] === "object" && "portal" in part.ends[end])) fail(at, `not { portal }: only a portal end is read (an open or closed end comes with ${TUBE_LATER})`);
    fields(part.ends[end], at, ["portal"]);
    const portal = part.ends[end].portal;
    fields(portal, `${at}.portal`, ["outline", "depth"], ["replaces", "ev", "ev_by", "colour"]);
    if ("colour" in portal) {
      if (typeof portal.colour !== "string" || !COLOUR.test(portal.colour)) fail(`${at}.portal.colour`, "expected #rrggbb");
      if (!/^(seen|inferred|measured):/u.test(portal.ev ?? "")) fail(`${at}.portal.ev`, "an authored finish requires portal evidence");
    }
    // The map's walls its face's footprint holds, as a piece's replaces (docs/PIECES.md, What it replaces).
    if ("replaces" in portal && !(Array.isArray(portal.replaces) && portal.replaces.every((k) => typeof k === "string" && k !== "") && new Set(portal.replaces).size === portal.replaces.length)) fail(`${at}.portal.replaces`, "not a list of map keys, each once");
    if (!(Array.isArray(portal.outline) && portal.outline.length >= 3 && portal.outline.every((p) => Array.isArray(p) && p.length === 2 && p.every((v) => typeof v === "number" && Number.isFinite(v))))) fail(`${at}.portal.outline`, "not a ring of at least three [u, dz] points (metres left of the frame's line, and up from its roadway's top)");
    positive(portal.depth, `${at}.portal.depth`);
    // A portal's numbers: its own marks, else the part's.
    evidenced.push({ object: { ...portal, ev: portal.ev ?? part.ev }, path: `${at}.portal` });
  }
  for (const k of ["colour", "inner_colour"]) if (!(typeof part[k] === "string" && COLOUR.test(part[k]))) fail(`${path}.${k}`, `${JSON.stringify(part[k])} is not a colour: "#rrggbb", six lowercase hex digits (sRGB)`);
  text(part.id, `${path}.id`);
  evidenced.push({ object: part, path, skip: ["s", "along", "sides", "ends", "colour", "inner_colour"] });
}
const ID = /^[a-z0-9][a-z0-9-]*$/u;
const WAY_KEY = /^w[1-9][0-9]*$/u;
const DIGEST = /^sha256:[0-9a-f]{32}$/u;
const COLOUR = /^#[0-9a-f]{6}$/u;
const DATE = /^\d{4}-\d{2}-\d{2}$/u;
const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);

/** "#rrggbb" as [r, g, b]. */
export const colourOf = (hex) => [1, 3, 5].map((k) => Number.parseInt(hex.slice(k, k + 2), 16));

/**
 * A structure file's parsed JSON, checked (docs/STRUCTURES.md, The file):
 * every field known, the format and version the one read, every number
 * marked (building-file.mjs markNumbers), each roadway's clearance_m
 * stated, every part refused by its kind's name. label: the file, as the
 * refusal names it; folder: its folder's name (the file's id). Throws,
 * naming the label and the path. Returns the body.
 */
export function readStructureFile(input, label, folder) {
  const fail = (path, message) => {
    throw new Error(`${label}: ${path}: ${message}`);
  };
  const fields = (object, path, required, optional = []) => {
    if (!isObject(object)) fail(path, "not an object");
    for (const key of Object.keys(object)) if (!required.includes(key) && !optional.includes(key)) fail(path ? `${path}.${key}` : key, "unknown field");
    for (const key of required) if (!(key in object)) fail(path ? `${path}.${key}` : key, "missing");
  };
  const text = (value, path) => {
    if (typeof value !== "string" || value.trim() === "") fail(path, "not a non-empty string");
    return value;
  };
  const positive = (value, path) => {
    if (typeof value !== "number" || !Number.isFinite(value) || !(value > 0)) fail(path, `not a positive number of metres (${JSON.stringify(value)})`);
  };
  const range = (value, path) => {
    if (!(Array.isArray(value) && value.length === 2 && value.every((v) => typeof v === "number" && Number.isFinite(v)))) fail(path, `not [from, to] in metres (${JSON.stringify(value)})`);
    if (!(value[1] > value[0])) fail(path, `[${value.join(", ")}]: its end is not after its start`);
  };
  const body = structuredClone(input);
  if (!isObject(body)) fail("", "not an object");
  if (body.format !== STRUCTURE_FORMAT) fail("format", `${JSON.stringify(body.format)} is not "${STRUCTURE_FORMAT}"`);
  if (body.version !== STRUCTURE_VERSION) fail("version", `${JSON.stringify(body.version)} is not read: this harness reads version ${STRUCTURE_VERSION} only`);
  fields(body, "", ["format", "version", "id", "written", "roadways", "frame", "crosses", "panels", "parts"], ["note", "made_by", "geometry_budget"]);
  if ("geometry_budget" in body && body.geometry_budget !== "unlimited") fail("geometry_budget", 'expected "unlimited" or omit the field for the default limits');
  if (!ID.test(typeof body.id === "string" ? body.id : "")) fail("id", `${JSON.stringify(body.id)} is not an id (lowercase letters, digits and hyphens)`);
  if (body.id !== folder) fail("id", `"${body.id}" is not its folder's name "${folder}" (a structure's folder is named by its id)`);
  if (body.note !== undefined) text(body.note, "note");
  fields(body.written, "written", ["model", "date", "description"]);
  text(body.written.model, "written.model");
  // A calendar date: read back as the same day (2026-02-30 is none).
  const day = DATE.test(text(body.written.date, "written.date")) ? new Date(`${body.written.date}T00:00:00Z`) : null;
  if (!day || Number.isNaN(day.getTime()) || day.toISOString().slice(0, 10) !== body.written.date) fail("written.date", `"${body.written.date}" is not a date (YYYY-MM-DD)`);
  text(body.written.description, "written.description");
  if (body.made_by !== undefined) {
    fields(body.made_by, "made_by", ["script", "sha256"]);
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/u.test(typeof body.made_by.script === "string" ? body.made_by.script : "") || ["structure.json", "notes.md"].includes(body.made_by.script)) fail("made_by.script", `${JSON.stringify(body.made_by.script)} is not a script's file name in the structure's folder`);
    if (!/^[0-9a-f]{64}$/u.test(typeof body.made_by.sha256 === "string" ? body.made_by.sha256 : "")) fail("made_by.sha256", "not the script's SHA-256 (64 lowercase hex digits)");
  }

  // The roadways.
  if (!Array.isArray(body.roadways) || body.roadways.length === 0) fail("roadways", "not a list of at least one roadway");
  const roadwayIds = new Set();
  const evidenced = [];
  body.roadways.forEach((r, k) => {
    const path = `roadways[${k}]${isObject(r) && typeof r.id === "string" ? ` (${r.id})` : ""}`;
    fields(r, path, ["id", "ways", "width_m", "u_m", "thickness_m", "clearance_m", "colour"], ["ev", "ev_by"]);
    if (!ID.test(typeof r.id === "string" ? r.id : "")) fail(`${path}.id`, `${JSON.stringify(r.id)} is not an id (lowercase letters, digits and hyphens)`);
    if (roadwayIds.has(r.id)) fail(`${path}.id`, `"${r.id}" names two roadways`);
    roadwayIds.add(r.id);
    if (!Array.isArray(r.ways) || r.ways.length === 0) fail(`${path}.ways`, "not a list of at least one borne stretch { key, line_digest } (with an optional s [from, to])");
    r.ways.forEach((w, j) => {
      const at = `${path}.ways[${j}]`;
      fields(w, at, ["key", "line_digest"], ["s"]);
      if (!WAY_KEY.test(typeof w.key === "string" ? w.key : "")) fail(`${at}.key`, `${JSON.stringify(w.key)} is not a way's map key (w123)`);
      if (!DIGEST.test(typeof w.line_digest === "string" ? w.line_digest : "")) fail(`${at}.line_digest`, "not the digest of the way's line it was made on (sha256:...)");
      if (w.s !== undefined) {
        range(w.s, `${at}.s`);
        // A range owns at least one station's stretch of its way.
        if (w.s[1] - w.s[0] < STATION_M - 1e-9) fail(`${at}.s`, `[${w.s.join(", ")}] on ${w.key}: ${round3(w.s[1] - w.s[0])} m long, shorter than one station spacing (STATION_M, ${STATION_M} m)`);
      }
    });
    positive(r.width_m, `${path}.width_m`);
    if (typeof r.u_m !== "number" || !Number.isFinite(r.u_m)) fail(`${path}.u_m`, `not a number of metres (${JSON.stringify(r.u_m)})`);
    positive(r.thickness_m, `${path}.thickness_m`);
    positive(r.clearance_m, `${path}.clearance_m`);
    if (!(typeof r.colour === "string" && COLOUR.test(r.colour))) fail(`${path}.colour`, `${JSON.stringify(r.colour)} is not a colour: "#rrggbb", six lowercase hex digits (sRGB)`);
    // The borne stretches are map keys and stations, not measures: no mark.
    evidenced.push({ object: r, path, skip: ["ways"] });
  });

  // The frame, the ways it crosses, the panels.
  fields(body.frame, "frame", ["roadway", "offset_m"], ["ev", "ev_by"]);
  if (!roadwayIds.has(body.frame.roadway)) fail("frame.roadway", `${JSON.stringify(body.frame.roadway)} is not one of its roadways (${[...roadwayIds].join(", ")})`);
  if (typeof body.frame.offset_m !== "number" || !Number.isFinite(body.frame.offset_m)) fail("frame.offset_m", `not a number of metres (${JSON.stringify(body.frame.offset_m)})`);
  evidenced.push({ object: body.frame, path: "frame", skip: ["roadway"] });
  if (!Array.isArray(body.crosses)) fail("crosses", "not a list of way keys");
  body.crosses.forEach((key, k) => {
    if (!WAY_KEY.test(typeof key === "string" ? key : "")) fail(`crosses[${k}]`, `${JSON.stringify(key)} is not a way's map key (w123)`);
    if (body.crosses.indexOf(key) !== k) fail(`crosses[${k}]`, `${key} is listed twice`);
  });
  if (!isObject(body.panels)) fail("panels", "not an object of named lists of panel runs");
  for (const [name, runs] of Object.entries(body.panels)) {
    const path = `panels.${name}`;
    if (!ID.test(name)) fail(path, `"${name}" is not a name (lowercase letters, digits and hyphens)`);
    if (!Array.isArray(runs) || runs.length === 0) fail(path, "not a list of at least one run { s, length_m }");
    runs.forEach((run, k) => {
      const at = `${path}[${k}]`;
      fields(run, at, ["s", "length_m"], ["ev", "ev_by"]);
      range(run.s, `${at}.s`);
      positive(run.length_m, `${at}.length_m`);
      evidenced.push({ object: run, path: at });
    });
  }

  // The parts: no kind is read by this step; each is refused by its name.
  if (!Array.isArray(body.parts)) fail("parts", "not a list of parts");
  const partIds = new Set();
  body.parts.forEach((part, k) => {
    const path = `parts[${k}]${isObject(part) && typeof part.id === "string" ? ` (${part.id})` : ""}`;
    if (!isObject(part)) fail(path, "not an object");
    if (!ID.test(typeof part.id === "string" ? part.id : "")) fail(`${path}.id`, `${JSON.stringify(part.id)} is not an id (lowercase letters, digits and hyphens)`);
    if (partIds.has(part.id)) fail(`${path}.id`, `"${part.id}" names two parts`);
    partIds.add(part.id);
    if (!(typeof part.kind === "string" && Object.hasOwn(PART_KINDS, part.kind))) fail(`${path}.kind`, `${JSON.stringify(part.kind)}: unknown part kind (the kinds: ${Object.keys(PART_KINDS).join(", ")})`);
    const step = PART_KINDS[part.kind];
    if (step !== READ_HERE) fail(`${path}.kind`, `${part.kind}: not read before ${step} (this harness reads roadways, tubes, bars and cables; a part is never ignored)`);
    if (part.kind !== "tube") {
      const at = path + " " + part.kind + " span";
      const size = part.kind === "bar" ? "size_m" : "diameter_m";
      fields(part, at, ["id", "kind", "along", "way", "paths", "colour", size, "ev"], ["through_level", "ev_by"]);
      const road = body.roadways.find(r => r.id === part.along);
      const way = road?.ways.find(w => w.key === part.way);
      if (!way) fail(at, "way must belong to the named roadway");
      if (!COLOUR.test(part.colour) || typeof part.colour !== "string") fail(at, "expected #rrggbb");
      if (part.kind === "bar") {
        if (!Array.isArray(part.size_m) || part.size_m.length !== 2) fail(at, "size_m needs width and depth");
        for (const v of part.size_m) positive(v, at);
      } else positive(part.diameter_m, at);
      if ("through_level" in part && ![0,1,2,3,4].includes(part.through_level)) fail(at, "through_level must be 0 to 4");
      if (!Array.isArray(part.paths) || !part.paths.length) fail(at, "missing paths");
      for (const [i,points] of part.paths.entries()) {
        if (!Array.isArray(points) || points.length < 2) fail(at, "path " + i + " needs two or more points");
        for (const p of points) {
          if (!Array.isArray(p) || p.length !== 3 || !Number.isFinite(p[0]) || !Number.isFinite(p[1]) ||
              !(p[2] === "water" || Number.isFinite(p[2]))) fail(at, "expected [station, lateral offset, height or water] in path " + i);
          if (p[0] < 0 || (way.s && (p[0] < way.s[0] || p[0] > way.s[1]))) fail(at, "path " + i + " outside roadway range");
        }
      }
      evidenced.push({object:part,path:at,skip:["through_level"]});
      return;
    }
    readTube(part, path, { fields, text, positive, range, fail, roadwayIds, evidenced });
  });
  // A roadway is one level of one tube at most.
  const levelOf = new Map();
  for (const part of body.parts) for (const level of part.levels ?? []) {
    if (levelOf.has(level.roadway)) fail(`parts (${part.id}).levels`, `roadway ${level.roadway} is a level of ${levelOf.get(level.roadway)} already: one roadway, one level of one tube`);
    levelOf.set(level.roadway, part.id);
  }

  markNumbers(evidenced, fail);
  return body;
}

// --- The borne stretches against the map ----------------------------------

const near = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]) < 1e-6;
const cumulative = (line) => {
  const s = [0];
  for (let k = 1; k < line.length; k += 1) s.push(s[k - 1] + Math.hypot(line[k][0] - line[k - 1][0], line[k][1] - line[k - 1][1]));
  return s;
};

/**
 * The structures' borne stretches checked against the map (docs/
 * STRUCTURES.md, What refuses), before any deck is planned. files: [{ id,
 * folder, code (its square), body }] (the tree's, read); features: the map
 * as the build reads it; decks: deckWays' (the map's structure ways);
 * landmarks: Map way key → { folder } (the tree's landmark declarations);
 * squareOf(points): the smallest square holding plan points (world-tree.mjs
 * squareOfPoints), folderOf(square, id): where its folder belongs;
 * placeSquare(code): whether a square holds a cell of the place. A file
 * none of whose ways is in the map is refused when filed in the place's
 * squares, else outside this build; a file whose ways are in the map is
 * checked wherever they lie (its square too), and what of it lies in the
 * place is the plan's word (checkPlanned). Returns { failures,
 * stretches: [{ file, label, roadway, key, line, S, from, to, whole }],
 * outside: [file] } (from, to: metres along the way's line).
 */
export function checkCarried({ files, features, decks, landmarks = new Map(), squareOf = null, folderOf = null, placeSquare = () => true }) {
  const failures = [];
  const stretches = [];
  const outside = [];
  const byKey = new Map(features.filter((f) => f.line?.length >= 2).map((f) => [f.source_key, f]));
  const deckOf = new Map(decks.map((d) => [d.key, d]));
  const roadsAt = new Map();
  for (const f of features) if (f.tags?.highway && f.line?.length >= 2) for (const p of f.line) {
    const k = `${p[0]},${p[1]}`;
    if (!roadsAt.has(k)) roadsAt.set(k, new Set());
    roadsAt.get(k).add(f.source_key);
  }
  for (const file of [...files].sort((a, b) => (a.id < b.id ? -1 : 1))) {
    const label = `${file.folder}/${STRUCTURE_FILE}`;
    const keys = file.body.roadways.flatMap((r) => r.ways.map((w) => w.key));
    if (!keys.some((key) => byKey.has(key))) {
      if (placeSquare(file.code)) failures.push(`${label}: its ways are not in the map (${keys.join(", ")}), though it is filed in the place's square ${file.code === "" ? "(the root)" : file.code}: the file was written for other ground, or its keys are wrong`);
      else outside.push(file);
      continue;
    }
    const mine = [];
    const points = [];
    for (const r of file.body.roadways) {
      const where = `${label}: roadway ${r.id}`;
      const ofRoadway = [];
      for (const w of r.ways) {
        const f = byKey.get(w.key);
        if (!f) {
          failures.push(`${where}: the map has no way ${w.key}: the file was written for other ground`);
          continue;
        }
        const frame = stationFrame(file.source, file.target, f.line);
        const digest = lineDigest(frame.original);
        if (digest !== w.line_digest) {
          failures.push(`${where}: ${w.key}'s line in the map is not the line the file was made on (the map's ${digest}, the file's ${w.line_digest}): the file was written for other ground; write it again on the way's line now`);
          continue;
        }
        const d = deckOf.get(w.key);
        if (!d || !d.drawn) {
          failures.push(`${where}: ${w.key} is not a structure way (${d ? `highway=${f.tags.highway}, a class drawn as nothing` : `a ground road: highway=${f.tags.highway ?? "none"}, no structure in the map`}): a structure bears deck ways only (docs/DECKS.md, What is a deck)`);
          continue;
        }
        if (r.width_m > MAX_WIDTH_SHARE * d.width_m + 1e-9) failures.push(`${where}: its width ${r.width_m} m is more than MAX_WIDTH_SHARE (${MAX_WIDTH_SHARE}) times ${w.key}'s own width ${d.width_m} m (the width its plan is made at): between station rows a slab so much wider departs from the plan's surface past the tiles' tolerance`);
        if (landmarks.has(w.key)) failures.push(`${where}: ${w.key} holds a landmark decision (${landmarks.get(w.key).folder}): one record a way; remove the landmark, the structure ${file.id} is its design`);
        const S = cumulative(f.line);
        const L = S.at(-1);
        const [from, to] = w.s?.map(frame.distance) ?? [0, L];
        if (w.s && (from < -1e-3 - 1e-6 || to > L + 1e-3 + 1e-6)) {
          failures.push(`${where}: its range [${from}, ${to}] on ${w.key} is outside the way (0 to ${round3(L)} m along its line)`);
          continue;
        }
        const stretch = { file, label, roadway: r, key: w.key, line: f.line, S, from, to: Math.min(to, L), whole: !w.s };
        ofRoadway.push(stretch);
        points.push(pointAt(f.line, S, from).p, pointAt(f.line, S, stretch.to).p, ...f.line.filter((_, k) => S[k] > from && S[k] < stretch.to));
      }
      // One road: each stretch starts on the shared node where the one
      // before it ends.
      for (let k = 1; k < ofRoadway.length; k += 1) {
        const [a, b] = [ofRoadway[k - 1], ofRoadway[k]];
        const end = pointAt(a.line, a.S, a.to).p;
        const start = pointAt(b.line, b.S, b.from).p;
        const node = (st, s) => st.line.some((q, m) => Math.abs(st.S[m] - s) < 1e-3 && near(q, st === a ? end : start));
        if (!(near(end, start) && node(a, a.to) && node(b, b.from))) failures.push(`${where}: its stretches ${a.key} and then ${b.key} do not meet end to end at a shared node, in order (${a.key} ends at world ${round3(end[0])}, ${round3(-end[1])}; ${b.key} starts at world ${round3(start[0])}, ${round3(-start[1])}): a roadway is one road`);
      }
      // A fork: a third road way at a node inside the borne road.
      const chain = new Set(ofRoadway.map((st) => st.key));
      ofRoadway.forEach((st, k) => {
        const inside = st.line.filter((_, m) => st.S[m] > st.from + 1e-3 && st.S[m] < st.to - 1e-3);
        if (k > 0) inside.push(pointAt(st.line, st.S, st.from).p);
        for (const q of inside) {
          const others = [...(roadsAt.get(`${q[0]},${q[1]}`) ?? [])].filter((key) => !chain.has(key));
          for (const key of others) failures.push(`${where}: ${key} leaves the borne road at a node inside it (world ${round3(q[0])}, ${round3(-q[1])}, on ${st.key}): a fork inside a borne stretch is refused (a branch needs its own roadway and the gore rule); end the range before the fork`);
        }
      });
      mine.push(...ofRoadway);
    }
    if (squareOf && points.length && failures.length === 0) {
      const square = squareOf(points);
      if (square !== file.code) failures.push(`the folder ${file.folder} is in the wrong square: the structure ${file.id}'s borne stretches lie in ${square === "" ? "the shared root" : `the square ${square}`}; move it to ${folderOf(square, file.id)}`);
    }
    stretches.push(...mine);
  }
  // One owner a station: no stretch of a way borne twice.
  for (let i = 0; i < stretches.length; i += 1) for (let j = i + 1; j < stretches.length; j += 1) {
    const [a, b] = [stretches[i], stretches[j]];
    if (a.key !== b.key || Math.max(a.from, b.from) >= Math.min(a.to, b.to) - 1e-3) continue;
    failures.push(`${a.key} is borne twice from ${round3(Math.max(a.from, b.from))} to ${round3(Math.min(a.to, b.to))} m: by the roadway ${a.roadway.id} of ${a.label} and by the roadway ${b.roadway.id} of ${b.label}: one owner a station`);
  }
  return { failures, stretches, outside };
}

// --- The borne stretches against the plan ---------------------------------

// The part of a drawn plan holding a stretch, and the stretch's positions in it.
// A range end matches a station to 1 mm; one within 1 mm of the way's end
// is that end (a node read back from the map's decimals lies a millimetre
// or so off the metre it was drawn at).
function placeOnPlan(st, plan) {
  const own = plan.stations.map((x, k) => ({ x, k })).filter(({ x }) => !x.carried);
  const L = st.S.at(-1);
  const TOL = 1e-3 + 1e-6;
  const at = (s) => {
    if (Math.abs(s - L) <= TOL && Math.abs(own.at(-1).x.s - L) <= TOL) return own.at(-1).k;
    if (Math.abs(s) <= TOL && Math.abs(own[0].x.s) <= TOL) return own[0].k;
    return own.find(({ x }) => Math.abs(x.s - s) <= TOL)?.k ?? -1;
  };
  const [i, j] = [at(st.from), at(st.to)];
  if (i < 0 || j < 0) return { missing: i < 0 ? st.from : st.to };
  const part = plan.parts.find((p) => p.includes(i) && p.includes(j));
  if (!part) return { gap: true };
  return { part, from: part.indexOf(i), to: part.indexOf(j) };
}

// Whether plan point q lies in a strip (quads between consecutive rows).
function inStrip(strip, q) {
  if (q[0] < strip.box[0] || q[0] > strip.box[2] || q[1] < strip.box[1] || q[1] > strip.box[3]) return null;
  for (const quad of strip.quads) {
    const ring = quad.ring;
    let inside = true;
    for (let k = 0; k < 4 && inside; k += 1) {
      const [a, b] = [ring[k], ring[(k + 1) % 4]];
      if ((b[0] - a[0]) * (q[1] - a[1]) - (b[1] - a[1]) * (q[0] - a[0]) < -1e-9) inside = false;
    }
    if (!inside) continue;
    const [a, b] = [quad.a, quad.b];
    const d = [b.c[0] - a.c[0], b.c[1] - a.c[1]];
    const l2 = d[0] ** 2 + d[1] ** 2;
    const t = l2 > 0 ? Math.max(0, Math.min(1, ((q[0] - a.c[0]) * d[0] + (q[1] - a.c[1]) * d[1]) / l2)) : 0;
    // The roadway's plan height there (its stations' z, never the drawn top).
    return a.x.z + t * (b.x.z - a.x.z);
  }
  return null;
}

/**
 * The structures against the build's plan (docs/STRUCTURES.md, What
 * refuses; Replacing the build's decks), after the decks are planned at
 * their ways' own widths. stretches: checkCarried's; plans: planDecks'
 * decks; roads: [{ key, line }] (the drawn ground roads); groundAt(p): the
 * drawn ground. Refused, each named: a borne way with no plan heights; a
 * range end not on a station of the plan; the
 * stations of a range not drawn in one run; a borne way's map line off
 * its roadway's surface by more than half its width less LINE_MARGIN_M; a
 * drawn road way within SAME_ROAD_M of a roadway's height in its strip and
 * not borne (a way meeting a borne stretch's end at a node is a join
 * within END_BLEND_M of it); a deck way in a strip at another height not
 * in `crosses`; a `crosses` key that is no deck way in a strip; a stretch
 * owning no station. A station borne by another file's roadway is judged
 * as one the build draws; one borne by the same file's is its own design.
 * A stretch's stations outside this build's place (the plan's) are not
 * borne here: listed (outside), the rest borne. Returns { failures,
 * owners: Map way key → [{ stretch, part, from, to, rowsAt }] (positions
 * in the part; rowsAt: the rows both slabs draw there), handovers: Map
 * file id → [{ way, s, structure_width_m, other_way?, build_width_m |
 * other_roadway | other_structure, other_width_m }], outside: Map stretch
 * → { ranges: [[from, to]], why }, outsideFiles: [file] (every stretch of
 * it outside the place, by its plan) }.
 */
export function checkPlanned({ stretches, plans, roads = [], groundAt }) {
  const failures = [];
  const owners = new Map();
  const outside = new Map();
  const wholly = new Set();
  const planOf = new Map(plans.map((p) => [p.key, p]));
  const placed = [];
  const TOL = 1e-3 + 1e-6;
  // A stretch's runs in this build's place, as its plan says: its range
  // cut at the plan's stations outside the place; a run of one station
  // draws nothing. Each run of two or more is borne, the rest of the range
  // listed with why. A plan with no stations: outside the place when the
  // plan says so (listed whole), else the range is judged whole (and
  // refused below: no plan heights).
  const runsOf = (whole, plan) => {
    if (!plan?.stations?.length) return plan?.why === OUTSIDE_PLACE ? { runs: [], away: [[whole.from, whole.to]], why: "outside the place" } : { runs: [[whole.from, whole.to]], away: [] };
    const at = plan.stations.filter((x) => !x.carried && x.s >= whole.from - TOL && x.s <= whole.to + TOL);
    const runs = [];
    at.forEach((x, k) => {
      if (!x.in) return;
      if (k > 0 && at[k - 1].in) runs.at(-1).push(x);
      else runs.push([x]);
    });
    if (at.every((x) => x.in)) return { runs: [[whole.from, whole.to]], away: [] };
    const kept = runs.filter((r) => r.length >= 2).map((r) => [r[0] === at[0] ? whole.from : r[0].s, r.at(-1) === at.at(-1) ? whole.to : r.at(-1).s]);
    const away = [];
    let lo = whole.from;
    for (const [a, b] of kept) {
      if (a - lo > TOL) away.push([lo, a]);
      lo = b;
    }
    if (whole.to - lo > TOL) away.push([lo, whole.to]);
    const short = runs.some((r) => r.length === 1);
    return { runs: kept, away, why: short ? "outside the place, or in it at one station only: too short to draw" : "outside the place" };
  };
  for (const whole of stretches) {
    const { runs, away, why } = runsOf(whole, planOf.get(whole.key));
    if (away.length) outside.set(whole, { ranges: away.map(([a, b]) => [round3(a), round3(b)]), why });
    if (!runs.length && why === "outside the place") wholly.add(whole);
    for (const [from, to] of runs) {
      const st = { ...whole, from, to };
      const plan = planOf.get(st.key);
      const where = `${st.label}: roadway ${st.roadway.id}: ${st.key}`;
      if (!plan || !plan.parts?.length) {
        failures.push(`${where} has no plan heights (${plan ? `${plan.status === "on_ground" ? "measured on the ground, drawn as a ground road" : "not drawn"}: ${plan.why}` : "not planned"}): a structure holds no road height; give the way its heights by a hand deck profile (<square>/decks/${st.key}/profile.json, docs/DECKS.md, A hand deck profile)`);
        continue;
      }
      const on = placeOnPlan(st, plan);
      if (on.missing != null) {
        failures.push(`${where}: its range end ${on.missing} m is not a station of the way's plan (its stations: every ${STATION_M} m, its ends, the nodes it shares with another deck way, its corners of 45° or more, where a way runs under it, and its hand profile's stations): the slab rows must meet the build's`);
        continue;
      }
      if (on.gap) {
        failures.push(`${where}: its stations from ${round3(st.from)} to ${round3(st.to)} m are not drawn in one run (a stretch of it has no plan heights): give the way its heights by a hand deck profile (docs/DECKS.md, A hand deck profile)`);
        continue;
      }
      if (on.from === on.to) {
        failures.push(`${where}: its range from ${round3(st.from)} to ${round3(st.to)} m${st.from !== whole.from || st.to !== whole.to ? ` (its run in this build's place, of ${round3(whole.from)} to ${round3(whole.to)} m)` : ""} owns no station's stretch of the way's plan: a structure draws at least one`);
        continue;
      }
      placed.push({ stretch: st, plan, part: on.part, from: on.from, to: on.to });
    }
  }
  // Where two slabs hand over, both draw a row (slabRows rowsAt): the
  // ranges' ends in each part.
  const rowsAtOf = (part) => [...new Set(placed.filter((o) => o.part === part).flatMap((o) => [o.from, o.to]))].sort((x, y) => x - y);
  for (const o of placed) {
    const { stretch: st, plan } = o;
    const where = `${st.label}: roadway ${st.roadway.id}: ${st.key}`;
    const r = st.roadway;
    o.rowsAt = rowsAtOf(o.part);
    const rows = slabRows({ ...plan, width_m: r.width_m }, o.part, { u_m: r.u_m, rowsAt: o.rowsAt });
    o.rows = rows;
    // The map line on its own surface.
    const margin = r.width_m / 2 - LINE_MARGIN_M;
    const off = rows.filter((g) => g.m >= o.from && g.m <= o.to).map((g) => ({ g, d: project(st.line, g.c).d })).filter(({ d }) => d > margin + 1e-9);
    if (off.length) {
      const worst = off.reduce((a, b) => (b.d > a.d ? b : a));
      failures.push(`${where}: its map line lies off the roadway's surface middle by up to ${round3(worst.d)} m (at ${round3(worst.g.x.s)} m), more than half its width less LINE_MARGIN_M (${round3(r.width_m / 2)} − ${LINE_MARGIN_M} = ${round3(margin)} m), at ${off.length} row${off.length === 1 ? "" : "s"}: the drive check reads the road under the map line`);
      continue;
    }
    if (!owners.has(st.key)) owners.set(st.key, []);
    owners.get(st.key).push(o);
  }
  // A file every stretch of which lies outside the place (its plan's word): outside this build.
  const outsideFiles = [...new Set(stretches.map((st) => st.file))].filter((f) => stretches.every((st) => st.file !== f || wholly.has(st)));
  if (failures.length) return { failures, owners, handovers: new Map(), outside, outsideFiles };

  // The file bearing a station of a way, if any.
  const fileAt = (key, part, m) => (owners.get(key) ?? []).find((o) => o.part === part && m >= o.from && m <= o.to)?.stretch.file ?? null;
  // The strips, and the joins: a way sharing a node with a borne
  // stretch's end, within END_BLEND_M of it.
  const strips = placed.map((o) => {
    const r = o.stretch.roadway;
    const rows = o.rows.filter((g) => g.m >= o.from && g.m <= o.to);
    const half = r.width_m / 2;
    const edge = (g, side) => {
      const k = (g.w / half) * (half + STRIP_M) * side;
      return [g.c[0] + k * g.n[0], g.c[1] + k * g.n[1]];
    };
    const quads = rows.slice(1).map((b, k) => {
      const a = rows[k];
      return { a, b, ring: [edge(a, -1), edge(b, -1), edge(b, 1), edge(a, 1)] };
    });
    const all = quads.flatMap((q) => q.ring);
    return { o, quads, box: [Math.min(...all.map((p) => p[0])), Math.min(...all.map((p) => p[1])), Math.max(...all.map((p) => p[0])), Math.max(...all.map((p) => p[1]))] };
  });
  const ends = placed.flatMap((o) => [o.plan.stations[o.part[o.from]].p, o.plan.stations[o.part[o.to]].p].map((p) => ({ p, key: o.stretch.key })));
  const lineOf = new Map([...plans.map((p) => [p.key, p.line]), ...roads.map((r) => [r.key, r.line])]);
  const joinedAt = (key, q) => ends.some((e) => Math.hypot(q[0] - e.p[0], q[1] - e.p[1]) <= END_BLEND_M + 1e-9 && (e.key === key || (lineOf.get(key) ?? []).some((n) => Math.hypot(n[0] - e.p[0], n[1] - e.p[1]) <= 1e-3)));
  const found = new Map(); // file id → Set of deck keys in its strips at another height
  const sameRoad = new Map();
  const judge = (key, deck, q, z, by = null) => {
    if (joinedAt(key, q)) return;
    for (const strip of strips) {
      // A file's own roadways are its design; another file's are judged as the build's.
      if (by === strip.o.stretch.file) continue;
      const zr = inStrip(strip, q);
      if (zr == null) continue;
      const id = strip.o.stretch.file.id;
      if (Math.abs(z - zr) <= SAME_ROAD_M) {
        const k = `${id}|${strip.o.stretch.roadway.id}|${key}`;
        if (!sameRoad.has(k)) sameRoad.set(k, { strip, key, q, z, zr, deck, by });
      } else if (deck) {
        if (!found.has(id)) found.set(id, new Set());
        found.get(id).add(key);
      }
    }
  };
  for (const plan of plans) {
    if (!plan.parts?.length) continue;
    for (const part of plan.parts) part.forEach((k, m) => {
      const x = plan.stations[k];
      if (x.z == null) return;
      judge(plan.key, true, x.p, x.z, fileAt(plan.key, part, m));
    });
  }
  for (const road of roads) {
    const S = cumulative(road.line);
    const L = S.at(-1);
    const at = new Set([...S]);
    for (let s = 0; s < L; s += STATION_M) at.add(s);
    for (const s of [...at].sort((a, b) => a - b)) {
      const q = pointAt(road.line, S, s).p;
      const z = groundAt(q);
      if (z != null) judge(road.key, false, q, z);
    }
  }
  for (const { strip, key, q, z, zr, deck, by } of sameRoad.values()) {
    const there = `the ${deck ? "deck way" : "ground road"} ${key} runs in its strip at its height (at world ${round3(q[0])}, ${round3(-q[1])}: ${round3(z)} m against the roadway's ${round3(zr)} m, within ${SAME_ROAD_M} m, on their plans)`;
    failures.push(`${strip.o.stretch.label}: roadway ${strip.o.stretch.roadway.id}: ${there} ${by ? `and is borne by another structure, ${by.folder}/${STRUCTURE_FILE}: two structures draw one road surface; one file must bear both` : `and is not borne: it must be borne by a roadway of the structure ${strip.o.stretch.file.id} (nothing is drawn twice)`}`);
  }
  const files = [...new Map(stretches.map((st) => [st.file.id, st])).values()];
  for (const st of files) {
    if (outsideFiles.includes(st.file)) continue;
    const crosses = st.file.body.crosses;
    const inStrips = found.get(st.file.id) ?? new Set();
    for (const key of [...inStrips].sort()) if (!crosses.includes(key)) failures.push(`${st.label}: the deck way ${key} passes through its roadways' strips at another height and is not in its crosses: list it there (the build draws it)`);
    for (const key of crosses) if (!inStrips.has(key)) failures.push(`${st.label}: crosses names ${key}, which is no deck way passing through its roadways' strips at another height: remove it`);
  }
  // The hand-overs: where a borne range ends on a row another slab draws
  // on at another width (the build's, another roadway's, or, at a join,
  // another way's), listed once in each file.
  const handovers = new Map(files.map((st) => [st.file.id, []]));
  const listed = new Set();
  const ownerAtNode = (key, p) => placed.find((x) => x.stretch.key === key && [x.from, x.to].some((m) => near(x.plan.stations[x.part[m]].p, p)));
  for (const o of placed) for (const m of [o.from, o.to]) {
    const x = o.plan.stations[o.part[m]];
    const atEnd = m === 0 || m === o.part.length - 1;
    // Mid-part: the other side is the same way's; at a part's end, the decks joined there.
    const others = atEnd
      ? (x.joins_decks ?? []).filter((key) => planOf.get(key)?.parts?.length).map((key) => ({ key, by: ownerAtNode(key, x.p) ?? null, width: planOf.get(key).width_m }))
      : [{ key: o.stretch.key, by: (owners.get(o.stretch.key) ?? []).find((y) => y !== o && y.part === o.part && (y.from === m || y.to === m)) ?? null, width: o.plan.width_m }];
    for (const other of others) {
      const width = other.by ? other.by.stretch.roadway.width_m : other.width;
      if (Math.abs(width - o.stretch.roadway.width_m) < 1e-9) continue;
      const file = o.stretch.file.id;
      const id = `${file}|${Math.round(x.p[0] * 1000)},${Math.round(x.p[1] * 1000)}|${[o.stretch.key, other.key].sort().join()}`;
      if (other.by?.stretch.file.id === file && listed.has(id)) continue;
      listed.add(id);
      handovers.get(file).push({ way: o.stretch.key, s: round3(x.s), structure_width_m: o.stretch.roadway.width_m, ...(other.key !== o.stretch.key ? { other_way: other.key } : {}),
        ...(!other.by ? { build_width_m: width } : other.by.stretch.file.id === file ? { other_roadway: other.by.stretch.roadway.id, other_width_m: width } : { other_structure: other.by.stretch.file.id, other_width_m: width }) });
    }
  }
  return { failures, owners, handovers, outside, outsideFiles };
}

/**
 * A drawn plan cut into the pieces its slab is meshed in (docs/DECKS.md,
 * What is drawn; docs/STRUCTURES.md): each stretch between stations goes
 * to the quarter holding its middle (quarterOf(x, y) → its name, or null
 * where no built quarter holds it) and to its owner (the build, or the
 * roadway bearing it: owners, checkPlanned's for this way). Each piece:
 * { name, owner (null: the build), part, from, to, caps, rowsAt }
 * (positions in the part; capped at the part's ends and where its owner
 * changes; rowsAt: the rows both slabs draw where they hand over).
 */
export function slabPieces(plan, owners = [], quarterOf) {
  const out = [];
  for (const part of plan.parts) {
    let chunk = null;
    const mine = owners.filter((o) => o.part === part);
    const rowsAt = mine[0]?.rowsAt ?? [];
    const ownerOf = (m) => mine.find((o) => m > o.from && m <= o.to) ?? null;
    for (let m = 1; m < part.length; m += 1) {
      const [a, b] = [plan.stations[part[m - 1]].p, plan.stations[part[m]].p];
      const name = quarterOf((a[0] + b[0]) / 2, (a[1] + b[1]) / 2);
      const owner = ownerOf(m);
      if (!chunk || chunk.name !== name || chunk.owner !== owner) {
        const start = m === 1 || (chunk != null && chunk.owner !== owner);
        if (chunk && chunk.owner !== owner) chunk.caps[1] = true;
        out.push((chunk = { name, owner, part, from: m - 1, caps: [start, false], rowsAt }));
      }
      chunk.to = m;
      if (m === part.length - 1) chunk.caps[1] = true;
    }
  }
  return out;
}

/**
 * Who draws each way's stations (todo.json decks[].drawn_by): [[owner, [from,
 * to]]] in order along the way, owner "build" or "structure:<id>".
 */
export function drawnBy(plan, owners = []) {
  const out = [];
  for (const part of plan.parts ?? []) {
    const own = part.map((k, m) => ({ k, m })).filter(({ k }) => !plan.stations[k].carried);
    if (own.length < 2) continue;
    const mine = owners.filter((o) => o.part === part).sort((a, b) => a.from - b.from);
    let at = own[0].m;
    const last = own.at(-1).m;
    const s = (m) => round3(plan.stations[part[m]].s);
    for (const o of mine) {
      if (o.from > at) out.push(["build", [s(at), s(o.from)]]);
      out.push([`structure:${o.stretch.file.id}`, [s(o.from), s(o.to)]]);
      at = o.to;
    }
    if (last > at) out.push(["build", [s(at), s(last)]]);
  }
  return out;
}

/**
 * The tunnel ways the files' tubes bear (docs/STRUCTURES.md, A tube): Map
 * way key → { file, part, roadway } for every way of every tube level's
 * roadway. files: the tree's structure files ([{ id, body }]).
 */
export function tubeWays(files) {
  const out = new Map();
  for (const file of files) for (const part of file.body.parts) {
    if (part.kind !== "tube") continue;
    for (const level of part.levels) {
      const roadway = file.body.roadways.find((r) => r.id === level.roadway);
      for (const w of roadway.ways) out.set(w.key, { file, part, roadway });
    }
  }
  return out;
}
