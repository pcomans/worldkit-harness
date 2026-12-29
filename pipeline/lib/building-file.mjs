// The building file (docs/BUILDINGS.md): one structured file per detailed
// building, the generator's only source of geometry for it. This module
// reads and validates it (failing closed, naming the file and the path),
// checks its fit record against the map's current outline and members, and
// lays out its volumes' plans in the file's frame. Pure functions: no file
// is read here and nothing is built (the build reads the files: build-slice.mjs,
// building-draw.mjs).

import { checkLights } from "./architectural-lights.mjs";
import { ClipType, combine, difference, intersect, shrunkBy } from "./booleans.mjs";
import { area, pointInRing, signedRingArea } from "./geometry.mjs";
import { checkCourts, courtOffsets, sameCourts } from "./courtyards.mjs";
import { ringFault } from "./pieces.mjs";
import { PALETTE } from "./look-file.mjs";
import { closedSolidFaults, coplanarOverlapFaults } from "./solid-checks.mjs";
import { round3 } from "./util.mjs";

// The map's ring in its own order and start, to the millimetre, without its closing point.
export function openRing(ring) {
  const r = ring.map(([x, y]) => [round3(x), round3(y)]);
  if (r.length > 1 && r[0][0] === r.at(-1)[0] && r[0][1] === r.at(-1)[1]) r.pop();
  return r;
}

export const BUILDING_FORMAT = "worldkit/building";
export const BUILDING_VERSION = 1;
// The evidence marks, a closed set (docs/BUILDINGS.md, Evidence marks).
export const MARKS = Object.freeze(["measured", "seen", "inferred", "plain", "guess"]);
// The fit check's tolerances: an edge's length, a turn between edges, and
// how far a vertex inserted on an edge may lie off that edge's line.
export const FIT_LENGTH_M = 0.05;
export const FIT_TURN_DEG = 0.5;
// The build rounds an outline to the millimetre in its place's frame. Each end
// of a wall is then up to half a millimetre off along each axis, in the file's
// frame and in the map's now: this is how far one end can shift against the
// other between the two. On a wall of a few centimetres that alone is a turn
// over FIT_TURN_DEG.
const ROUNDING_M = 2 * Math.SQRT2 * 0.001;
// e0's recorded bearing picks the start among a symmetric outline's
// matches: the map's e0 must run within this of it (wide: the bearing only
// tells a symmetric shape's starts apart, and a build's plan frame may lie a
// little off north).
export const FIT_BEARING_DEG = 20;
// How far a volume's plan may reach outside the footprint (eaves, a
// cornice, a gallery), and the area past it allowed for the arcs of the
// grown footprint (Clipper's round offset lies up to a 500th of the
// overhang inside the true arc).
export const OVERHANG_M = 1.5;
export const OVERHANG_AREA_M2 = 1e-3;
// How far a solid marked `front_steps` may reach instead: a house set back
// from the sidewalk has its steps in the front garden.
export const FRONT_STEPS_M = 6;
// The frame's u edges must run within this of the first one named.
export const AXIS_SPREAD_DEG = 5;
// A volume or stage at least this tall; a stage's plan at least this wide.
export const MIN_SIZE_M = 0.05;
// A round stage is drawn as a regular polygon of this many sides, its
// corners on the circle.
export const ROUND_SIDES = 16;
// A solid's heights stay within this above the base.
export const SOLID_TOP_M = 1000;
// PROVISIONAL triangle limits, per solid and per building's massing: the
// experiments' 25,000-triangle building in one tile cost a 33 ms load step
// natively and a ~100 ms frame on the web (docs/BUILDINGS.md, Solids). A
// building's raised to 26,000 by the owner (2026-12-02), for a downtown
// look 72 over 25,000; still PROVISIONAL, raised to 31,000 by the owner
// (2026-12-09) for two re-asked bases at 30,244 and 28,900.
export const SOLID_TRIANGLES = 25000;
export const BUILDING_TRIANGLES = 31000;
// What stands in for a solid at the far levels (docs/BUILDINGS.md, In the
// build, The levels): its bounding box, the footprint, a prism over its own
// outline seen from above, or nothing (a detail drawn at the near levels
// only).
export const SOLID_FAR = Object.freeze(["bounds", "footprint", "plan", "none"]);

// Fields later branches add: named as not yet built, not as unknown.
const LATER = new Set(["roof", "roofs", "faces", "grid", "grids", "elements", "features", "openings", "on_top", "palette", "levels"]);
const LATER_TEXT = "roofs other than flat, faces, grids and elements are NOT YET BUILT";
const DATE = /^\d{4}-\d{2}-\d{2}$/u;
// The swatch a surface naming none is drawn in (docs/BUILDINGS.md, Colours):
// the plain boxes' (assets/materials.json building).
export const DEFAULT_SWATCH = "massing.default";
const PALETTE_BY_ID = new Map(PALETTE.swatches.map((s) => [s.id, s]));
if (!PALETTE_BY_ID.has(DEFAULT_SWATCH)) throw new Error(`pipeline/kit/palette.json: no swatch ${DEFAULT_SWATCH}, the building files' default surface`);

const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);

/**
 * A fit record (The fit record and the fit check), validated: its outline
 * (edge lengths, turns, e0's bearing), the members it takes over, what it
 * stands on, its courtyards and, with `base`, its base. Read the same by
 * a building file and a member file (docs/FAMILIES.md), whose base the
 * build measures. Throws through fail(path, message), paths from "fit".
 */
export function checkFitRecord(fit, fail, { base = true } = {}) {
  const fields = (object, path, required, optional = []) => {
    if (!isObject(object)) fail(path, "not an object");
    for (const key of Object.keys(object)) if (!required.includes(key) && !optional.includes(key)) fail(`${path}.${key}`, "unknown field");
    for (const key of required) if (!(key in object)) fail(`${path}.${key}`, "missing");
  };
  const finite = (value, path) => {
    if (typeof value !== "number" || !Number.isFinite(value)) fail(path, `not a finite number (${String(value)})`);
    return value;
  };
  const text = (value, path) => {
    if (typeof value !== "string" || value.trim() === "") fail(path, "not a non-empty string");
  };
  fields(fit, "fit", ["outline", "members", "stands_on", ...(base ? ["base"] : [])], ["courtyards"]);
  if (fit.courtyards !== undefined) checkCourts(fit.courtyards, "fit");
  fields(fit.outline, "fit.outline", ["lengths_m", "turns_deg", "e0_bearing_deg"], ["ev", "ev_by"]);
  if (!(finite(fit.outline.e0_bearing_deg, "fit.outline.e0_bearing_deg") >= 0 && fit.outline.e0_bearing_deg < 360)) fail("fit.outline.e0_bearing_deg", `${fit.outline.e0_bearing_deg}° is not a bearing (0 up to 360, clockwise from north)`);
  const { lengths_m: lengths, turns_deg: turns } = fit.outline;
  if (!Array.isArray(lengths) || lengths.length < 3) fail("fit.outline.lengths_m", "not a list of at least three edge lengths");
  lengths.forEach((n, k) => {
    if (!(finite(n, `fit.outline.lengths_m.${k}`) > 0)) fail(`fit.outline.lengths_m.${k}`, `${n} is not a length`);
  });
  if (!Array.isArray(turns) || turns.length !== lengths.length) fail("fit.outline.turns_deg", `not a list of ${lengths.length} turns, one at the start of each edge`);
  turns.forEach((n, k) => {
    if (!(finite(n, `fit.outline.turns_deg.${k}`) > -180 && n <= 180)) fail(`fit.outline.turns_deg.${k}`, `${n}° is not a turn (over -180°, up to 180°)`);
  });
  const turned = turns.reduce((sum, n) => sum + n, 0);
  if (!(Math.abs(Math.abs(turned) - 360) <= turns.length * FIT_TURN_DEG)) fail("fit.outline.turns_deg", `its turns add up to ${round3(turned)}°, not ±360°: not a closed ring`);
  if (!Array.isArray(fit.members)) fail("fit.members", "not a list of map ids");
  fit.members.forEach((id, k) => text(id, `fit.members.${k}`));
  if (new Set(fit.members).size !== fit.members.length) fail("fit.members", "names a member twice");
  text(fit.stands_on, "fit.stands_on");
  if (!base) return;
  fields(fit.base, "fit.base", ["elevation_m"], ["ev", "ev_by"]);
  finite(fit.base.elevation_m, "fit.base.elevation_m");
}

/**
 * A building file's parsed JSON, validated: the same content with its
 * frame names as edge numbers, and `marks`, a Map from the path of every
 * number to { mark, note, value }. Throws, naming `label` and the path, on
 * anything wrong, unknown or not yet supported.
 */
export function readBuildingFile(input, label) {
  const fail = (path, message) => {
    throw new Error(`${label}: ${path}: ${message}`);
  };
  const fields = (object, path, required, optional = []) => {
    if (!isObject(object)) fail(path, "not an object");
    for (const key of Object.keys(object)) {
      if (required.includes(key) || optional.includes(key)) continue;
      fail(path ? `${path}.${key}` : key, LATER.has(key) ? `not supported by this version (${LATER_TEXT})` : "unknown field");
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
  const finite = (value, path) => {
    if (typeof value !== "number" || !Number.isFinite(value)) fail(path, `not a finite number (${String(value)})`);
    return value;
  };
  const pair = (value, path) => {
    if (!Array.isArray(value) || value.length !== 2) fail(path, "not a pair [u, v]");
    return value.map((n, k) => finite(n, `${path}.${k}`));
  };
  // A surface is a palette swatch, one way (docs/BUILDINGS.md, Colours): a
  // colour, roughness or metallic of the file's own is refused with that
  // reason (before the fields' check, which would call it unknown).
  const noOwnSurface = (object, path, name) => {
    if (!isObject(object)) return;
    for (const field of ["colour", "roughness", "metallic"]) if (field in object) fail(`${path}.${field}`, `${name}: a building file names a palette swatch for a surface (swatch, docs/BUILDINGS.md, Colours), never a ${field} of its own`);
  };
  // The swatch `id` names (`inherited` where it names none: its stack's for
  // a stage, else DEFAULT_SWATCH): `object` takes the swatch and the
  // palette's colour, roughness and metallic for it.
  const paint = (object, path, name, inherited = DEFAULT_SWATCH) => {
    if (object.swatch !== undefined && !PALETTE_BY_ID.has(object.swatch)) fail(`${path}.swatch`, `${name}: ${JSON.stringify(object.swatch)} is not a swatch of pipeline/kit/palette.json`);
    const s = PALETTE_BY_ID.get(object.swatch ?? inherited);
    Object.assign(object, { swatch: s.id, colour: s.colour, roughness: s.roughness, metallic: s.metallic });
  };
  const heights = (value, path) => {
    const [bottom, top] = pair(value, path);
    if (bottom < 0) fail(path, `its bottom ${bottom} m is below the base (heights are metres above the base elevation)`);
    if (!(top - bottom >= MIN_SIZE_M)) fail(path, `its top ${top} m is not above its bottom ${bottom} m by ${MIN_SIZE_M} m`);
    return [bottom, top];
  };

  const file = structuredClone(input);
  fields(file, "", ["format", "version", "key", "written", "fit", "frame", "volumes"], ["lights", "geometry_budget", "model", "landscape"]);
  if ("geometry_budget" in file && file.geometry_budget !== "unlimited") fail("geometry_budget", 'expected "unlimited" or omit the field for the default limits');
  if ("model" in file && !/^[a-z0-9][a-z0-9-]*$/u.test(file.model)) fail("model", "expected the name of a landmark model in the asset library");
  if (file.format !== BUILDING_FORMAT) fail("format", `"${file.format}" is not "${BUILDING_FORMAT}"`);
  if (file.version !== BUILDING_VERSION) fail("version", `${file.version} is not read: this harness reads version ${BUILDING_VERSION} only`);
  fields(file.key, "key", ["map_id", "snapshot"]);
  text(file.key.map_id, "key.map_id");
  date(file.key.snapshot, "key.snapshot");
  fields(file.written, "written", ["model", "date", "description"]);
  text(file.written.model, "written.model");
  date(file.written.date, "written.date");
  text(file.written.description, "written.description");

  // The fit record.
  const { fit } = file;
  checkFitRecord(fit, fail);

  // The frame: an origin vertex and the edges u runs along.
  const n = fit.outline.lengths_m.length;
  const edge = (name, path) => {
    const match = /^e(\d+)$/u.exec(typeof name === "string" ? name : "");
    if (!match || Number(match[1]) >= n) fail(path, `"${name}" is not an edge of the ${n}-edge outline (e0 to e${n - 1})`);
    return Number(match[1]);
  };
  fields(file.frame, "frame", ["origin", "u_along"]);
  const origin = /^(e\d+)\.start$/u.exec(typeof file.frame.origin === "string" ? file.frame.origin : "");
  if (!origin) fail("frame.origin", `"${file.frame.origin}" is not an edge's start ("e<k>.start")`);
  const frame = { origin: edge(origin[1], "frame.origin"), u_along: null };
  if (!Array.isArray(file.frame.u_along) || file.frame.u_along.length === 0) fail("frame.u_along", "not a list of edges");
  frame.u_along = file.frame.u_along.map((name, k) => edge(name, `frame.u_along.${k}`));
  if (new Set(frame.u_along).size !== frame.u_along.length) fail("frame.u_along", "names an edge twice");

  // A free solid's named triangle ranges, each part with its swatch: every
  // range inside the solid, no triangle in two.
  const solidParts = (volume, path) => {
    const n = volume.triangles.length;
    if (!Array.isArray(volume.parts) || volume.parts.length === 0) fail(`${path}.parts`, `${volume.id}: not a list of at least one part ({ id, swatch, ranges })`);
    const partIds = new Set();
    const taken = [];
    volume.parts.forEach((part, j) => {
      const at = `${path}.parts[${j}]`;
      noOwnSurface(part, at, `${volume.id}/${part?.id}`);
      fields(part, at, ["id", "swatch", "ranges"]);
      if (!/^[a-z0-9][a-z0-9_-]*$/u.test(typeof part.id === "string" ? part.id : "")) fail(`${at}.id`, `"${part.id}" is not an id (lower-case letters, digits, "-" and "_")`);
      if (partIds.has(part.id)) fail(`${at}.id`, `"${part.id}" names two parts of ${volume.id}`);
      partIds.add(part.id);
      const name = `${volume.id}/${part.id}`;
      paint(part, at, name);
      if (!Array.isArray(part.ranges) || part.ranges.length === 0) fail(`${at}.ranges`, `${name}: not a list of at least one [first, count]`);
      part.ranges.forEach((range, i) => {
        const where = `${at}.ranges.${i}`;
        if (!(Array.isArray(range) && range.length === 2 && Number.isInteger(range[0]) && Number.isInteger(range[1]) && range[0] >= 0 && range[1] >= 1)) fail(where, `${name}: ${JSON.stringify(range)?.replaceAll(",", ", ")} is not [first, count] (a triangle's index from 0, and at least 1)`);
        const [first, count] = range;
        const last = first + count - 1;
        if (last >= n) fail(where, `${name}: triangles ${first} to ${last} are not all the solid's (it has ${n}: 0 to ${n - 1})`);
        const other = taken.find((r) => first <= r.last && r.first <= last);
        if (other) fail(where, `${name}: triangles ${first} to ${last} overlap triangles ${other.first} to ${other.last} of ${other.name}: a triangle has one surface`);
        taken.push({ first, last, name });
      });
    });
  };

  // The volumes.
  if (!Array.isArray(file.volumes) || file.volumes.length === 0) fail("volumes", "not a list of at least one volume");
  const ids = new Set();
  const id = (value, path, seen) => {
    if (!/^[a-z0-9][a-z0-9_-]*$/u.test(typeof value === "string" ? value : "")) fail(path, `"${value}" is not an id (lower-case letters, digits, "-" and "_")`);
    if (seen.has(value)) fail(path, `"${value}" names two volumes`);
    seen.add(value);
    return value;
  };
  const evidenced = [{ object: fit.outline, path: "fit.outline" }, { object: fit.base, path: "fit.base" }];
  if (fit.courtyards) evidenced.push({ object: { courtyards: fit.courtyards, ev: fit.outline.ev }, path: "fit" });
  file.volumes.forEach((volume, k) => {
    const path = `volumes[${k}]`;
    if (!isObject(volume)) fail(path, "not an object");
    if (!["prism", "stack", "solid"].includes(volume.kind)) fail(`${path}.kind`, `"${volume.kind}" is not supported by this version: only prism, stack and solid (other named kinds, such as gabled roofs, are NOT YET BUILT; any shape can be given as a solid)`);
    if (volume.kind === "solid") {
      noOwnSurface(volume, path, volume.id);
      fields(volume, path, ["id", "kind", "vertices", "triangles"], ["far", "made_by", "swatch", "parts", "front_steps", "ev", "ev_by"]);
      id(volume.id, `${path}.id`, ids);
      const label = `${path} (${volume.id})`;
      const { vertices, triangles } = volume;
      if (!Array.isArray(vertices) || vertices.length < 4) fail(`${path}.vertices`, "not a list of at least four [u, v, z] points");
      if (!Array.isArray(triangles) || triangles.length < 4) fail(`${path}.triangles`, "not a list of at least four [a, b, c] vertex triples");
      if (file.geometry_budget !== "unlimited" && triangles.length > SOLID_TRIANGLES) fail(`${path}.triangles`, `${triangles.length} triangles, over the ${SOLID_TRIANGLES} a solid may have (PROVISIONAL)`);
      vertices.forEach((p, j) => {
        if (!Array.isArray(p) || p.length !== 3) fail(`${path}.vertices.${j}`, "not [u, v, z]");
        p.forEach((n, i) => finite(n, `${path}.vertices.${j}.${i}`));
        if (p[2] < 0) fail(`${path}.vertices.${j}.2`, `${p[2]} m is below the base (heights are metres above the base elevation)`);
        if (p[2] > SOLID_TOP_M) fail(`${path}.vertices.${j}.2`, `${p[2]} m is over ${SOLID_TOP_M} m above the base`);
      });
      const used = new Set();
      triangles.forEach((t, j) => {
        if (!Array.isArray(t) || t.length !== 3) fail(`${path}.triangles.${j}`, "not [a, b, c]");
        t.forEach((k, i) => {
          if (!Number.isInteger(k) || k < 0 || k >= vertices.length) fail(`${path}.triangles.${j}.${i}`, `${k} is not a vertex (0 to ${vertices.length - 1})`);
          used.add(k);
        });
      });
      if (used.size !== vertices.length) fail(`${path}.vertices`, `vertex ${vertices.findIndex((p, k) => !used.has(k))} is in no triangle`);
      const mesh = { positions: vertices, triangles };
      const open = closedSolidFaults(mesh);
      if (open.length > 0) fail(label, `not a closed solid facing outward: ${open.join("; ")}`);
      const overlaps = coplanarOverlapFaults(mesh);
      if (overlaps.length > 0) fail(label, `overlaps itself: ${overlaps.join("; ")}`);
      if (volume.front_steps !== undefined && (volume.front_steps !== true || volume.far !== "none")) fail(`${path}.front_steps`, `not true on a solid with far "none"`);
      if (volume.far !== undefined && !SOLID_FAR.includes(volume.far)) fail(`${path}.far`, `"${volume.far}" is not one of ${SOLID_FAR.join(", ")}`);
      paint(volume, path, volume.id);
      if (volume.parts !== undefined) solidParts(volume, path);
      if (volume.made_by !== undefined && !/^\S+ sha256:[0-9a-f]{64}$/u.test(typeof volume.made_by === "string" ? volume.made_by : "")) fail(`${path}.made_by`, `"${volume.made_by}" is not "<the place's script> sha256:<its 64 hex digits>"`);
      evidenced.push({ object: volume, path, skip: ["triangles", "far", "made_by", "parts", "front_steps"] });
      return;
    }
    if (volume.kind === "prism") {
      noOwnSurface(volume, path, volume.id);
      fields(volume, path, ["id", "kind", "plan", "z"], ["swatch", "ev", "ev_by"]);
      id(volume.id, `${path}.id`, ids);
      paint(volume, path, volume.id);
      fields(volume.plan, `${path}.plan`, [], ["polygon", "footprint"]);
      if (Object.keys(volume.plan).length !== 1) fail(`${path}.plan`, "not exactly one of polygon or footprint");
      if (volume.plan.polygon !== undefined) {
        const ring = volume.plan.polygon;
        if (!Array.isArray(ring) || ring.length < 3) fail(`${path}.plan.polygon`, "not a ring of at least three [u, v] points");
        ring.forEach((p, j) => pair(p, `${path}.plan.polygon.${j}`));
        const fault = ringFault(ring);
        if (fault) fail(`${path}.plan.polygon`, `not a simple ring: ${fault}`);
      } else {
        fields(volume.plan.footprint, `${path}.plan.footprint`, ["u", "v"]);
        for (const axis of ["u", "v"]) {
          const bounds = volume.plan.footprint[axis];
          const at = `${path}.plan.footprint.${axis}`;
          if (!Array.isArray(bounds) || bounds.length !== 2) fail(at, "not [low, high] (null for no bound)");
          bounds.forEach((b, j) => b === null || finite(b, `${at}.${j}`));
          if (bounds[0] !== null && bounds[1] !== null && !(bounds[1] - bounds[0] >= MIN_SIZE_M)) fail(at, `its high ${bounds[1]} is not above its low ${bounds[0]} by ${MIN_SIZE_M} m`);
        }
      }
      heights(volume.z, `${path}.z`);
      evidenced.push({ object: volume, path });
      return;
    }
    noOwnSurface(volume, path, volume.id);
    fields(volume, path, ["id", "kind", "centre", "stages"], ["swatch", "ev", "ev_by"]);
    id(volume.id, `${path}.id`, ids);
    paint(volume, path, volume.id);
    pair(volume.centre, `${path}.centre`);
    if (!Array.isArray(volume.stages) || volume.stages.length === 0) fail(`${path}.stages`, "not a list of at least one stage");
    evidenced.push({ object: volume, path, skip: ["stages"] });
    const stageIds = new Set();
    volume.stages.forEach((stage, j) => {
      const at = `${path}.stages[${j}]`;
      noOwnSurface(stage, at, `${volume.id}/${stage?.id}`);
      fields(stage, at, ["id", "plan", "z"], ["swatch", "ev", "ev_by"]);
      id(stage.id, `${at}.id`, stageIds);
      paint(stage, at, `${volume.id}/${stage.id}`, volume.swatch);
      fields(stage.plan, `${at}.plan`, [], ["rect", "round", "regular"]);
      if (Object.keys(stage.plan).length !== 1) fail(`${at}.plan`, "not exactly one of rect, round or regular");
      const size = (value, where) => {
        if (!(finite(value, where) >= MIN_SIZE_M)) fail(where, `${value} m is under ${MIN_SIZE_M} m`);
      };
      if (stage.plan.rect !== undefined) pair(stage.plan.rect, `${at}.plan.rect`).forEach((s, i) => size(s, `${at}.plan.rect.${i}`));
      else if (stage.plan.round !== undefined) size(stage.plan.round, `${at}.plan.round`);
      else {
        fields(stage.plan.regular, `${at}.plan.regular`, ["sides", "d"]);
        const { sides, d } = stage.plan.regular;
        if (!(Number.isInteger(sides) && sides >= 3 && sides <= 64)) fail(`${at}.plan.regular.sides`, `${sides} is not a whole number of sides from 3 to 64`);
        size(d, `${at}.plan.regular.d`);
      }
      const [bottom] = heights(stage.z, `${at}.z`);
      if (j > 0 && bottom !== volume.stages[j - 1].z[1]) fail(`${at}.z`, `starts at ${bottom}, not where the stage below ends (${volume.stages[j - 1].z[1]})`);
      evidenced.push({ object: stage, path: at });
    });
  });

  if ("lights" in file) {
    checkLights(file.lights, label + ": lights", true);
    file.lights.forEach((object, i) => evidenced.push({ object, path: "lights[" + i + "]" }));
  }
  if ("landscape" in file) {
    if (!file.model) fail("landscape", "only on a landmark model");
    if (!Array.isArray(file.landscape) || !file.landscape.length) fail("landscape", "expected at least one surface");
    file.landscape.forEach((s, i) => {
      const path = `landscape[${i}]`;
      fields(s, path, ["ring", "cover", "height_m", "ev"], ["assets"]);
      if (!["garden", "lawn", "scrub", "paved"].includes(s.cover)) fail(path + ".cover", "unknown planting or paving");
      if (finite(s.height_m, path + ".height_m") < 0) fail(path, "below the building base");
      if (!Array.isArray(s.ring) || s.ring.length < 3) fail(path + ".ring", "expected three or more points");
      s.ring.forEach((v, k) => pair(v, path + ".ring." + k));
      const fault = ringFault(s.ring);
      if (fault) fail(path + ".ring", fault);
      if ("assets" in s && !Array.isArray(s.assets)) fail(path + ".assets", "expected a list");
      s.assets?.forEach((a, j) => {
        const ref = path + ".assets." + j;
        fields(a, ref, ["kind", "variant", "at", "heading_deg"], a?.kind === "tree" ? ["model", "scale"] : []);
        text(a.kind, ref + ".kind");
        text(a.variant, ref + ".variant");
        if (!pointInRing(pair(a.at, ref + ".at"), s.ring)) fail(ref, "anchor outside its surface");
        finite(a.heading_deg, ref + ".heading_deg");
        if ("model" in a && !(Number.isSafeInteger(a.model) && a.model >= 0)) fail(ref, "invalid tree model");
        if ("scale" in a && finite(a.scale, ref + ".scale") <= 0) fail(ref, "invalid scale");
      });
      evidenced.push({ object: s, path });
    });
  }
  const marks = markNumbers(evidenced, fail);
  return { key: file.key, written: file.written, fit: file.fit, frame, volumes: file.volumes, lights: file.lights, geometry_budget: file.geometry_budget, model: file.model, ...(file.landscape && { landscape: file.landscape }), marks };
}


/**
 * Every number to its evidence mark (docs/BUILDINGS.md, Evidence marks),
 * read the same by every input that marks its numbers (building files,
 * structure files): `ev_by` (by path, the longest that covers it) over
 * `ev`; a number neither covers, an `ev_by` path covering no number, a
 * mark not in MARKS and a mark with no note are refused through
 * fail(path, message). evidenced: [{ object, path, skip (keys holding no
 * marked number) }]. Returns a Map from each number's path to { mark,
 * note, value }.
 */
export function markNumbers(evidenced, fail) {
  const marks = new Map();
  const parse = (value, path) => {
    const match = /^([a-z]+): (\S.*)$/u.exec(typeof value === "string" ? value : "");
    if (!match) fail(path, `"${value}": an evidence mark needs its note ("<mark>: <what it rests on>")`);
    if (!MARKS.includes(match[1])) fail(path, `"${match[1]}" is not an evidence mark (${MARKS.join(", ")})`);
    return { mark: match[1], note: match[2] };
  };
  for (const { object, path, skip = [] } of evidenced) {
    const leaves = [];
    const walk = (value, at) => {
      if (typeof value === "number") leaves.push([at, value]);
      else if (Array.isArray(value)) value.forEach((v, k) => walk(v, at === "" ? `${k}` : `${at}.${k}`));
      else if (isObject(value)) for (const [key, v] of Object.entries(value)) walk(v, at === "" ? key : `${at}.${key}`);
    };
    // A roughness or metallic, like a colour, is the artist's rendition: no mark.
    for (const [key, value] of Object.entries(object)) if (!["ev", "ev_by", "id", "kind", "roughness", "metallic", ...skip].includes(key)) walk(value, key);
    const ev = object.ev === undefined ? null : parse(object.ev, `${path}.ev`);
    const by = object.ev_by ?? {};
    if (!isObject(by)) fail(`${path}.ev_by`, "not an object of path: mark");
    const covers = (key, at) => at === key || at.startsWith(`${key}.`);
    const byMarks = Object.entries(by).map(([key, value]) => {
      if (!leaves.some(([at]) => covers(key, at))) fail(`${path}.ev_by["${key}"]`, `names no number of ${path}`);
      return [key, parse(value, `${path}.ev_by["${key}"]`)];
    });
    for (const [at, value] of leaves) {
      const best = byMarks.filter(([key]) => covers(key, at)).sort((p, q) => q[0].length - p[0].length)[0];
      const mark = best ? best[1] : ev;
      if (!mark) fail(`${path}.${at}`, `a number with no evidence mark (no ev_by entry covers it and ${path} has no ev)`);
      marks.set(`${path}.${at}`, { ...mark, value });
    }
  }
  return marks;
}

// A ring's edge lengths and the turn at the start of each edge, in degrees
// (counter-clockwise positive, over -180 up to 180).
function ringShape(ring) {
  const n = ring.length;
  const vector = (k) => [ring[(k + 1) % n][0] - ring[k][0], ring[(k + 1) % n][1] - ring[k][1]];
  const lengths = ring.map((p, k) => Math.hypot(...vector(k)));
  const turns = ring.map((p, k) => {
    const [a, b] = [vector((k + n - 1) % n), vector(k)];
    return (Math.atan2(a[0] * b[1] - a[1] * b[0], a[0] * b[0] + a[1] * b[1]) * 180) / Math.PI;
  });
  return { lengths, turns };
}

const turnDifference = (a, b) => Math.abs(((((a - b) % 360) + 540) % 360) - 180);

// The turn tolerance at the start of edge i, where rounding explains the
// difference: FIT_TURN_DEG, or what the rounding alone can turn the two edges
// that meet there, where that is more. The longer of an edge's recorded and
// present lengths counts: rounding cannot turn a wall that grew as far.
function roundingAngle(recorded, lengths, k) {
  return (Math.asin(Math.min(1, ROUNDING_M / Math.max(recorded[k], lengths[k]))) * 180) / Math.PI;
}

function roundedTurnTolerance(recorded, lengths, i) {
  const prev = (i + lengths.length - 1) % lengths.length;
  return Math.max(FIT_TURN_DEG, roundingAngle(recorded, lengths, prev) + roundingAngle(recorded, lengths, i));
}

// For a tie only, require every measurement to agree within the rounding
// of the two plan frames plus half the last decimal of the file's record.
function agreesAtMapPrecision(record, ring, match, bearing) {
  const { lengths, turns } = ringShape(match.kept.map((k) => ring[k]));
  const angle = (i) => roundingAngle(record.lengths_m, lengths, i);
  const halfUnit = 0.0005;
  return turnDifference(bearing, record.e0_bearing_deg) <= angle(0) + halfUnit &&
    match.inserted.every(({ off }) => off <= ROUNDING_M) &&
    lengths.every((length, i) => Math.abs(length - record.lengths_m[i]) <= ROUNDING_M + halfUnit) &&
    turns.every((turn, i) => turnDifference(turn, record.turns_deg[i]) <= angle((i + turns.length - 1) % turns.length) + angle(i) + halfUnit);
}

function toSegment(p, a, b) {
  const d = [b[0] - a[0], b[1] - a[1]];
  const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * d[0] + (p[1] - a[1]) * d[1]) / (d[0] ** 2 + d[1] ** 2)));
  return Math.hypot(p[0] - a[0] - t * d[0], p[1] - a[1] - t * d[1]);
}

// The ways the map's ring matches the recorded outline: in each direction
// and from each start, walk the record's edges, each the chord from one
// kept vertex to a later one, the vertices between (inserted ones) within
// FIT_LENGTH_M of it; every chord's length and every turn between chords
// within tolerance. Only where none matches so is what rounding can turn a
// short edge allowed for: it must not give a matching outline a second start.
function outlineMatches(record, ring) {
  const exact = matchesWithin(record, ring, () => FIT_TURN_DEG);
  return exact.length > 0 ? exact : matchesWithin(record, ring, roundedTurnTolerance);
}

function matchesWithin(record, ring, tolerance) {
  const [n, m] = [record.lengths_m.length, ring.length];
  const matches = [];
  for (const reversed of [false, true]) {
    for (let start = 0; start < m; start += 1) {
      const order = Array.from({ length: m }, (_, k) => (reversed ? (start - k + m) % m : (start + k) % m));
      const kept = [order[0]];
      const inserted = [];
      let p = 0;
      let ok = true;
      for (let i = 0; i < n && ok; i += 1) {
        ok = false;
        for (let q = p + 1; q <= m; q += 1) {
          const [a, b] = [ring[order[p]], ring[order[q % m]]];
          if (order.slice(p + 1, q).some((k) => toSegment(ring[k], a, b) > FIT_LENGTH_M)) break;
          const chord = Math.hypot(b[0] - a[0], b[1] - a[1]);
          if (Math.abs(chord - record.lengths_m[i]) <= FIT_LENGTH_M) {
            for (const k of order.slice(p + 1, q)) inserted.push({ vertex: k, edge: i, off: toSegment(ring[k], a, b) });
            p = q;
            if (q < m) kept.push(order[q]);
            ok = i < n - 1 ? q < m : q === m;
            break;
          }
          if (chord > record.lengths_m[i] + FIT_LENGTH_M) break;
        }
      }
      if (!ok || kept.length !== n) continue;
      const { lengths, turns } = ringShape(kept.map((k) => ring[k]));
      if (turns.every((t, i) => turnDifference(t, record.turns_deg[i]) <= tolerance(record.lengths_m, lengths, i))) matches.push({ reversed, start, kept, inserted });
    }
  }
  return matches;
}

/**
 * The fit check: the file's fit record against what the map holds now,
 * `now` = { map_id, snapshot, outline: the outline's ring [[x, y], ...] in
 * plan metres, members: the map ids of the building's members (its parts
 * inside the outline and any beside it), stands_on: "ground" or the map id
 * of what it stands on }. Compares geometry, never a map version.
 * Returns { key, fits, failures, reports, outline }: `outline` (when it
 * fits) the map's ring in the file's order, start and direction, without
 * the vertices taken as inserted, for the frame and the generator.
 */
export function fitCheck(building, now) {
  const key = building.key.map_id;
  const name = `${key} (snapshot ${building.key.snapshot})`;
  if (!Array.isArray(now.outline) || now.outline.length < 3 || !now.outline.every((p) => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite))) {
    throw new Error(`${key}: the map's outline given to the fit check is not a ring of at least three finite [x, y] points`);
  }
  const [head, tail] = [now.outline[0], now.outline.at(-1)];
  if (head[0] === tail[0] && head[1] === tail[1]) throw new Error(`${key}: the map's outline given to the fit check repeats its first point at its end: a ring is given without its closing point`);
  if (typeof now.map_id !== "string" || typeof now.snapshot !== "string" || typeof now.stands_on !== "string" || !Array.isArray(now.members) || !now.members.every((id) => typeof id === "string")) {
    throw new Error(`${key}: what the map holds now, given to the fit check, is not { map_id, snapshot, outline, members (map ids), stands_on }`);
  }
  const failures = [];
  const reports = [];
  if (now.map_id !== key) failures.push(`${name} is stale: the file is for ${key}, the map's building is ${now.map_id}`);
  const record = building.fit.outline;
  const matches = outlineMatches(record, now.outline);
  // Among the matches, the one whose e0 runs at the recorded bearing.
  const bearing = ({ kept }) => {
    const [a, b] = [now.outline[kept[0]], now.outline[kept[1]]];
    return (((Math.atan2(b[0] - a[0], b[1] - a[1]) * 180) / Math.PI) % 360 + 360) % 360;
  };
  const along = matches.filter((m) => turnDifference(bearing(m), record.e0_bearing_deg) <= FIT_BEARING_DEG);
  const candidates = along.length > 1 ? along.filter((m) => agreesAtMapPrecision(record, now.outline, m, bearing(m))) : along;
  const chosen = candidates.length === 1 ? candidates[0] : null;
  if (matches.length > 0 && along.length === 0) failures.push(`${name} is stale: the map's outline matches the file's in shape, but no start has e0 at the recorded bearing ${record.e0_bearing_deg}° (within ${FIT_BEARING_DEG}°): e0 runs at ${matches.map((m) => `${round3(bearing(m))}°`).join(", ")}`);
  if (along.length > 1 && !chosen) failures.push(`${name} is stale: ${along.length} starts of the map's outline have e0 within ${FIT_BEARING_DEG}° of the recorded bearing ${record.e0_bearing_deg}° (${along.map((m) => `${round3(bearing(m))}°`).join(", ")}): which edge is e0 cannot be told`);
  if (chosen && (chosen.reversed || chosen.start !== 0)) {
    reports.push(chosen.reversed
      ? `${key}: the outline runs the other way round: the file's e0 starts at the map's vertex ${chosen.kept[0]}`
      : `${key}: the outline starts at another vertex: the file's e0 starts at the map's vertex ${chosen.kept[0]}`);
  }
  if (matches.length === 0) {
    const [n, m] = [record.lengths_m.length, now.outline.length];
    if (m !== n) failures.push(`${name} is stale: the map's outline has ${m} edges, the file was fitted to ${n} (no vertex lies on an edge's line within ${FIT_LENGTH_M} m to explain the difference)`);
    else {
      const { lengths, turns } = ringShape(now.outline);
      const found = [];
      lengths.forEach((l, i) => {
        if (Math.abs(l - record.lengths_m[i]) > FIT_LENGTH_M) found.push(`e${i} is ${round3(l)} m, the file says ${record.lengths_m[i]} m (tolerance ${FIT_LENGTH_M} m)`);
      });
      turns.forEach((t, i) => {
        const tolerance = roundedTurnTolerance(record.lengths_m, lengths, i);
        if (turnDifference(t, record.turns_deg[i]) > tolerance) found.push(`the turn at the start of e${i} is ${round3(t)}°, the file says ${record.turns_deg[i]}° (tolerance ${round3(tolerance)}°)`);
      });
      failures.push(`${name} is stale: ${found.join("; ")} (edges compared in the map's own start and direction; no other start or direction matches)`);
    }
  }
  if (chosen) {
    for (const { vertex, edge, off } of chosen.inserted) reports.push(`${key}: the map's vertex ${vertex} lies on the file's edge e${edge} (${round3(off)} m off it): taken as part of that edge`);
  }
  for (const id of building.fit.members) if (!now.members.includes(id)) failures.push(`${name} is stale: the member ${id} the file takes over is not in the map`);
  for (const id of now.members) if (!building.fit.members.includes(id)) reports.push(`${key}: the map's member ${id} is not named in the file: the file replaces it (not drawn)`);
  if (now.stands_on !== building.fit.stands_on) failures.push(`${name} is stale: it stands on ${now.stands_on}, the file was fitted standing on ${building.fit.stands_on}`);
  const courtyards = now.courtyards === undefined ? [] : now.courtyards;
  checkCourts(courtyards, key, now.outline);
  if (chosen && !sameCourts(building.fit.courtyards ?? [], courtOffsets(courtyards, now.outline[chosen.kept[0]]), FIT_LENGTH_M)) {
    failures.push(`${name} is stale: the map's courtyards differ in number, shape or position from the fit record`);
  }
  const fits = failures.length === 0;
  if (fits && now.snapshot !== building.key.snapshot) reports.push(`${key}: fitted to the map of ${building.key.snapshot}, the map is of ${now.snapshot}: its outline and members still fit`);
  return { key, fits, failures, reports, ...(fits && courtyards.length ? { courtyards } : {}), outline: fits ? chosen.kept.map((k) => now.outline[k]) : null };
}

/**
 * The file's frame on the fitted outline: origin the named vertex, u the
 * direction of the sum of the named edges (a length-weighted mean), v u
 * turned a quarter counter-clockwise (inward along a counter-clockwise
 * outline). toFrame maps a plan point to [u, v].
 */
// SECOND-PATH(PHP-309): the reader computes u again from the fit outline (1 ulp off).
export function buildingFrame(building, fit) {
  const key = building.key.map_id;
  if (!fit.fits) throw new Error(`${key}: not drawn: the fit check failed: ${fit.failures.join("; ")}`);
  const ring = fit.outline;
  const n = ring.length;
  const vector = (k) => [ring[(k + 1) % n][0] - ring[k][0], ring[(k + 1) % n][1] - ring[k][1]];
  const [first] = building.frame.u_along;
  const angle = (a, b) => (Math.acos(Math.max(-1, Math.min(1, (a[0] * b[0] + a[1] * b[1]) / Math.hypot(...a) / Math.hypot(...b)))) * 180) / Math.PI;
  for (const k of building.frame.u_along) {
    const off = angle(vector(first), vector(k));
    if (off > AXIS_SPREAD_DEG) throw new Error(`${key}: frame.u_along: e${k} turns ${round3(off)}° from e${first} (more than ${AXIS_SPREAD_DEG}°)`);
  }
  const sum = building.frame.u_along.reduce(([x, y], k) => [x + vector(k)[0], y + vector(k)[1]], [0, 0]);
  const length = Math.hypot(...sum);
  const u = [sum[0] / length, sum[1] / length];
  const v = [-u[1], u[0]];
  const origin = ring[building.frame.origin];
  const toFrame = ([x, y]) => [(x - origin[0]) * u[0] + (y - origin[1]) * u[1], (x - origin[0]) * v[0] + (y - origin[1]) * v[1]];
  return { origin, u, v, toFrame, footprint: ring.map(toFrame) };
}

// A ring counter-clockwise.
const ccw = (ring) => (signedRingArea(ring) < 0 ? [...ring].reverse() : ring);

// A union may name one corner twice, a unit or two of the boolean library's
// grid apart (booleans.mjs, 2^-36 m), where a point on an edge is off its
// line by the file's rounding. Such a pair is one corner. Corners a file
// itself sets apart are farther than this and stay for ringFault to judge.
const ONE_CORNER_M = 1e-9;
const oneCornerEach = (ring) => ring.filter((p, k) => {
  const q = ring[(k + 1) % ring.length];
  return Math.hypot(q[0] - p[0], q[1] - p[1]) > ONE_CORNER_M;
});

/**
 * The parts the generator draws, in file order: each prism, each stage of
 * each stack, and each solid, as { id ("<volume>" or "<volume>/<stage>"),
 * path, kind ("union" for prisms and stages, drawn as one solid; "solid"),
 * plan (a multipolygon in the frame, outer rings counter-clockwise; a
 * solid's, its triangles seen from above), z: [bottom, top] above the base,
 * invented (whether any value it rests on is marked guess, or plain and not
 * zero), plainAdds: those plain values, swatch (its own, a stage's else its
 * stack's, else DEFAULT_SWATCH) and the palette's colour, roughness and
 * metallic for it; a solid also
 * far, made_by and parts (its named triangle ranges, [] where none) }. Refuses a
 * clip that leaves nothing, a plan reaching more than OVERHANG_M
 * (FRONT_STEPS_M for front steps) outside the footprint, and a solid at far "plan" whose plan is not one
 * outline (several polygons, or a hole).
 */
export function buildingPlans(building, fit, frame = buildingFrame(building, fit)) {
  // A read file's volume, stage or part carries its swatch and the
  // palette's surface for it (readBuildingFile).
  const surfaceOf = ({ swatch, colour, roughness, metallic }) => ({ swatch, colour, roughness, metallic });
  const key = building.key.map_id;
  const footprint = ccw(frame.footprint);
  const grownBy = new Map();
  const grown = (reach) => grownBy.getOrInsertComputed(reach, () => shrunkBy([[footprint]], -reach));
  const courts = (fit.courtyards ?? []).map(ring => [ccw(ring.map(frame.toFrame))]);
  const xs = footprint.map((p) => p[0]);
  const ys = footprint.map((p) => p[1]);
  const pad = 1 + OVERHANG_M;
  // The file's values by their volume (`volumes[k]`): a large file has many of both.
  const volumeOf = (at) => at.slice(0, at.indexOf("]") + 1);
  const byVolume = Map.groupBy(building.marks, ([at]) => volumeOf(at));
  const valuesUnder = (path, skip = null) => (byVolume.get(volumeOf(path)) ?? []).filter(([at]) => at.startsWith(`${path}.`) && !(skip && at.startsWith(`${path}.${skip}`)));
  const base = [...building.marks].filter(([at]) => at.startsWith("fit.base."));
  const part = (id, path, plan, z, values, overhang = OVERHANG_M) => {
    if (courts.length && area(intersect(plan, courts)) > 1e-7) throw new Error(`${key}: ${path} (${id}): its plan covers part of a courtyard`);
    const outside = difference(plan, grown(overhang));
    const reach = Math.max(0, ...plan.flatMap((polygon) => polygon[0]).filter((p) => !pointInRing(p, footprint)).map((p) => Math.min(...footprint.map((a, k) => toSegment(p, a, footprint[(k + 1) % footprint.length])))));
    if (reach > overhang + 1e-9 || area(outside) > OVERHANG_AREA_M2) {
      const how = reach > overhang + 1e-9 ? `reaches ${round3(reach)} m outside the footprint` : `reaches between its corners (which lie within it) farther outside the footprint`;
      throw new Error(`${key}: ${path} (${id}): its plan ${how}, more than the ${overhang} m overhang (${round3(area(outside))} m² beyond it)`);
    }
    const plainAdds = values.filter(([, m]) => m.mark === "plain" && m.value !== 0).map(([at, m]) => `${at} = ${m.value}`);
    const invented = values.some(([, m]) => m.mark === "guess") || plainAdds.length > 0;
    return { id, path, kind: "union", plan, z, invented, plainAdds };
  };
  const parts = [];
  building.volumes.forEach((volume, k) => {
    const path = `volumes[${k}]`;
    if (volume.kind === "solid") {
      // Its plan: the union of its triangles seen from above.
      const flat = volume.triangles.map((t) => [t.map((i) => volume.vertices[i].slice(0, 2))]).filter(([ring]) => signedRingArea(ring) !== 0);
      const plan = combine(ClipType.Union, flat, []).map((polygon) => polygon.map(oneCornerEach));
      const heights = volume.vertices.map((p) => p[2]);
      // At far "plan" it stands in afar as this plan's one outline: a plan
      // of several polygons or with a hole has none.
      if (volume.far === "plan" && (plan.length !== 1 || plan[0].length !== 1)) {
        const what = plan.length !== 1 ? `${plan.length} separate polygons` : `one polygon with ${plan[0].length - 1} hole${plan[0].length > 2 ? "s" : ""}`;
        throw new Error(`${key}: ${path} (${volume.id}): far "plan" stands it in as its one outline seen from above, but its plan is ${what}: split it into one solid per part, or give it far "footprint" (the whole building) or "none" (a detail)`);
      }
      parts.push({ ...part(volume.id, path, plan, [Math.min(...heights), Math.max(...heights)], [...base, ...valuesUnder(path)], volume.front_steps ? FRONT_STEPS_M : OVERHANG_M), kind: "solid", ...surfaceOf(volume), far: volume.far ?? "bounds", made_by: volume.made_by ?? null, parts: volume.parts ?? [] });
      return;
    }
    if (volume.kind === "prism") {
      let plan;
      if (volume.plan.polygon) plan = [[ccw(volume.plan.polygon)]];
      else {
        const { u, v } = volume.plan.footprint;
        const box = [u[0] ?? Math.min(...xs) - pad, v[0] ?? Math.min(...ys) - pad, u[1] ?? Math.max(...xs) + pad, v[1] ?? Math.max(...ys) + pad];
        plan = intersect([[footprint]], [[[[box[0], box[1]], [box[2], box[1]], [box[2], box[3]], [box[0], box[3]]]]]);
        if (!(area(plan) > 0)) throw new Error(`${key}: ${path} (${volume.id}): its clip leaves nothing of the footprint`);
      }
      parts.push({ ...part(volume.id, path, plan, volume.z, [...base, ...valuesUnder(path)]), ...surfaceOf(volume) });
      return;
    }
    const [cu, cv] = volume.centre;
    const own = valuesUnder(path, "stages");
    volume.stages.forEach((stage, j) => {
      const at = `${path}.stages[${j}]`;
      let ring;
      if (stage.plan.rect) {
        const [a, b] = stage.plan.rect.map((s) => s / 2);
        ring = [[cu - a, cv - b], [cu + a, cv - b], [cu + a, cv + b], [cu - a, cv + b]];
      } else {
        const [sides, r] = stage.plan.round !== undefined ? [ROUND_SIDES, stage.plan.round / 2] : [stage.plan.regular.sides, stage.plan.regular.d / 2];
        ring = Array.from({ length: sides }, (_, i) => [cu + r * Math.cos(((2 * i + 1) * Math.PI) / sides), cv + r * Math.sin(((2 * i + 1) * Math.PI) / sides)]);
      }
      parts.push({ ...part(`${volume.id}/${stage.id}`, at, [[ring]], stage.z, [...base, ...own, ...valuesUnder(at)]), ...surfaceOf(stage) });
    });
  });
  return parts;
}
