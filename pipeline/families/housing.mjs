// The housing family (docs/FAMILIES.md): two-storey town-house rows, a
// row of blocks along the outline, each block two mirrored units under its
// own shallow gable, the ridge along the row. Version 1 was lifted from the
// family's first unique hero (The port, step 3); version 2 adds what its
// next members need: a door swatch a unit, and blocks whose upper windows
// differ (the small windows beside the party line on alternate blocks).
// What differs between rows of this kind is the member's config, the rest
// stays here.
//
// What a member gives, in its building's frame (never world coordinates):
// - row: each block's rear wall (one edge) and front wall (its first and
//   last edge), in order along the row, and the end walls. u runs along the
//   rear walls; the fronts face the other way.
// - storeys: the soffit's height at the wall; the upper storey's overhang
//   over the ground floor's front (how far the ground floor stands back,
//   the overhang's underside).
// - roof: slope, eave overhang, rake overhang at the row's ends, plate
//   thickness, gutter.
// - front, rear: each block's openings, mirrored about the block's centre
//   (offsets from it): upper windows; lower windows, entries (a door and a
//   glazed sidelight toward the centre) and sliders; a privacy screen at the
//   party line and bin boxes (front only). The front's variants: blocks
//   (in the order of row.rear) whose upper windows are the variant's.
// - ends: each end wall's windows and lamps, placed from its front corner.
// - details: what the corner boards, downspouts and vent stacks rest on.
// - doors: each unit's door swatch, left to right as seen from the front
//   (two units a block); left out, every door in the swatches' door.
// - swatches and blinds: palette swatches by role; the share of each pane
//   under a drawn blind, in turn. Left out, the family's defaults (listed).
//
// Pure: no file is read but this module's own source, for its hash.
// `readConfig` validates a member's config (an unknown field is refused,
// every number marked); `generate` returns the frame and the volumes of a
// building file (docs/BUILDINGS.md, The format) and what it took from the
// family's defaults.

import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

import { buildingFrame, markNumbers } from "../lib/building-file.mjs";
import { PALETTE } from "../lib/look-file.mjs";

export const name = "housing";
export const version = 2;

const MADE_BY = `pipeline/families/housing.mjs sha256:${createHash("sha256").update(readFileSync(new URL(import.meta.url))).digest("hex")}`;
const SWATCHES = new Set(PALETTE.swatches.map((s) => s.id));
const DEFAULT_NOTE = `the ${name} family's default`;
// How far a corner of the map's outline between a block's first and last
// front corners may stand off the straight wall between them and still be
// the map's tracing of that wall (the blocks of a row step by a metre or
// more; the maps traced fronts of this type within 6 cm of straight).
export const FRONT_TRACE_M = 0.15;
// The default swatches (invented: pale siding, white trim, grey shingles).
const DEFAULT_SWATCHES = {
  siding: "wood_siding.14", trim: "painted_smooth.0", roof: "roof_shingle.2", soffit: "painted_smooth.0",
  glass: "glass.0", blind: "painted_smooth.1", door: "painted_smooth.15", screen: "wood_siding.9",
  bin: "wood_siding.8", stoop: "exposed_concrete.0", vent: "metal_sheet.17", lamp: "metal_sheet.3",
};
const SECTIONS = {
  row: { required: true, fields: ["rear", "front", "ends"] },
  storeys: { required: true, fields: ["wall_top_m", "overhang"] },
  roof: { required: true, fields: ["slope", "overhang_m", "rake_m", "thickness_m", "gutter_m"] },
  front: { required: true, fields: ["upper", "lower", "screen", "bins", "variants"], optional: ["screen", "bins", "variants"] },
  rear: { required: true, fields: ["upper", "lower"] },
  ends: { required: true, fields: ["walls"] },
  doors: { required: false, fields: ["units"] },
  details: { required: true, fields: [] },
  swatches: { required: false, fields: Object.keys(DEFAULT_SWATCHES) },
  blinds: { required: false, fields: ["drops"] },
};
const EDGE = /^e(\d+)$/u;
const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const isNumber = (value) => typeof value === "number" && Number.isFinite(value);

/**
 * A member's config, validated through fail(path, message), paths from
 * "config". Returns { row, storeys, roof, front, rear, ends, details,
 * swatch (by role), drops, listed: what the member left to the family's
 * defaults }.
 */
export function readConfig(config, fail) {
  if (!isObject(config)) fail("config", "not an object");
  for (const key of Object.keys(config)) if (!(key in SECTIONS)) fail(`config.${key}`, `unknown field (the ${name} family, version ${version}, reads ${Object.keys(SECTIONS).join(", ")})`);
  for (const [key, { required, fields }] of Object.entries(SECTIONS)) {
    const given = config[key];
    const at = `config.${key}`;
    if (given === undefined) {
      if (required) fail(at, "missing");
      continue;
    }
    if (!isObject(given)) fail(at, "not an object");
    for (const field of Object.keys(given)) if (!fields.includes(field) && field !== "ev" && field !== "ev_by") fail(`${at}.${field}`, `unknown field (${fields.join(", ") || "none"}, with its evidence mark)`);
    for (const field of fields) if (given[field] === undefined && required && !(SECTIONS[key].optional ?? []).includes(field)) fail(`${at}.${field}`, "missing");
    if (key !== "swatches") markNumbers([{ object: given, path: at, skip: key === "row" ? ["rear", "front", "ends"] : [] }], fail);
    if (key === "details" && typeof given.ev !== "string") fail(`${at}.ev`, "missing: what the corner boards, downspouts and vent stacks rest on");
    if (key === "doors" && typeof given.ev !== "string") fail(`${at}.ev`, "missing: what each unit's door colour was read from");
  }
  const edge = (value, path) => {
    const match = EDGE.exec(typeof value === "string" ? value : "");
    if (!match) fail(path, `${JSON.stringify(value)} is not an edge ("e<k>")`);
    return Number(match[1]);
  };
  const positive = (value, path) => {
    if (!(isNumber(value) && value > 0)) fail(path, `${String(value)} is not a number over 0`);
    return value;
  };
  const number = (value, path) => {
    if (!isNumber(value)) fail(path, `${String(value)} is not a number`);
    return value;
  };
  const list = (value, path, read) => {
    if (!Array.isArray(value)) fail(path, "not a list");
    return value.map((item, k) => read(item, `${path}.${k}`));
  };
  const opening = (fields, kinds = null) => (item, path) => {
    if (!isObject(item)) fail(path, "not an object");
    const all = [...fields, ...(kinds ? ["kind", "side"] : [])];
    for (const field of Object.keys(item)) if (!all.includes(field)) fail(`${path}.${field}`, `unknown field (${all.join(", ")})`);
    const out = {};
    if (kinds) {
      if (!kinds.includes(item.kind)) fail(`${path}.kind`, `${JSON.stringify(item.kind)} is not ${kinds.join(", ")}`);
      out.kind = item.kind;
      if (item.kind === "entry") out.side = positive(item.side, `${path}.side`);
      else if (item.side !== undefined) fail(`${path}.side`, "a sidelight belongs to an entry");
    }
    for (const field of fields) out[field] = (field === "at" || field === "from_front" ? number : positive)(item[field], `${path}.${field}`);
    if ("sill" in out && !(out.head > out.sill)) fail(`${path}.head`, `${out.head} m is not above its sill (${out.sill} m)`);
    return out;
  };
  const object = (value, path, fields) => {
    if (!isObject(value)) fail(path, "not an object");
    for (const field of Object.keys(value)) if (!fields.includes(field)) fail(`${path}.${field}`, `unknown field (${fields.join(", ")})`);
    const read = Object.fromEntries(fields.map((f) => [f, (f === "at" || f === "out" || f === "setback_m" ? number : positive)(value[f], `${path}.${f}`)]));
    if (read.setback_m < 0) fail(`${path}.setback_m`, `${read.setback_m} m: the ground floor stands back, never out`);
    return read;
  };

  const r = config.row;
  const rear = list(r.rear, "config.row.rear", edge);
  if (rear.length === 0) fail("config.row.rear", "no block");
  const front = list(r.front, "config.row.front", (pair, path) => {
    if (!Array.isArray(pair) || pair.length !== 2) fail(path, "not [its first edge, its last edge]");
    return pair.map((e, k) => edge(e, `${path}.${k}`));
  });
  if (front.length !== rear.length) fail("config.row.front", `${front.length} fronts for ${rear.length} rears: one of each a block`);
  const ends = list(r.ends, "config.row.ends", edge);
  if (ends.length !== 2) fail("config.row.ends", "not the row's two end walls");

  const s = config.storeys;
  const overhang = object(s.overhang, "config.storeys.overhang", ["setback_m", "underside_m"]);
  const storeys = { wall_top_m: positive(s.wall_top_m, "config.storeys.wall_top_m"), overhang, ev: s.ev };
  if (!(storeys.wall_top_m > overhang.underside_m)) fail("config.storeys.wall_top_m", `${storeys.wall_top_m} m is not above the overhang's underside (${overhang.underside_m} m)`);

  const roof = { ...Object.fromEntries(SECTIONS.roof.fields.map((f) => [f, positive(config.roof[f], `config.roof.${f}`)])), ev: config.roof.ev };
  const side = (value, at, withExtras) => ({
    upper: list(value.upper, `${at}.upper`, opening(["at", "w", "sill", "head"])),
    ...(withExtras && value.variants !== undefined ? { variants: variants(value.variants, `${at}.variants`) } : {}),
    lower: list(value.lower, `${at}.lower`, opening(["at", "w", "sill", "head"], ["window", "entry", "slider"])),
    ...(withExtras && value.screen !== undefined ? { screen: object(value.screen, `${at}.screen`, ["at", "w", "h", "out"]) } : {}),
    ...(withExtras && value.bins !== undefined ? { bins: list(value.bins, `${at}.bins`, (b, p) => object(b, p, ["at", "w", "h", "d", "out"])) } : {}),
    ev: value.ev,
  });
  function variants(value, at) {
    const taken = new Set();
    return list(value, at, (v, path) => {
      if (!isObject(v)) fail(path, "not an object");
      for (const field of Object.keys(v)) if (!["blocks", "upper"].includes(field)) fail(`${path}.${field}`, "unknown field (blocks, upper)");
      const blocks = list(v.blocks, `${path}.blocks`, (b, p) => {
        if (!(Number.isInteger(b) && b >= 0 && b < rear.length)) fail(p, `${String(b)} is not a block of the row (0 to ${rear.length - 1}, in the order of config.row.rear)`);
        if (taken.has(b)) fail(p, `block ${b} is in another variant`);
        taken.add(b);
        return b;
      });
      return { blocks, upper: list(v.upper, `${path}.upper`, opening(["at", "w", "sill", "head"])) };
    });
  }
  const ends_ = {
    walls: list(config.ends.walls, "config.ends.walls", (w, path) => {
      if (!isObject(w)) fail(path, "not an object");
      for (const field of Object.keys(w)) if (!["edge", "windows", "lamps"].includes(field)) fail(`${path}.${field}`, "unknown field (edge, windows, lamps)");
      const k = edge(w.edge, `${path}.edge`);
      if (!ends.includes(k)) fail(`${path}.edge`, `${w.edge} is not one of the row's end walls (config.row.ends)`);
      return {
        edge: k,
        windows: list(w.windows ?? [], `${path}.windows`, opening(["from_front", "w", "sill", "head"])),
        lamps: list(w.lamps ?? [], `${path}.lamps`, (l, p) => object(l, p, ["from_front"])),
      };
    }),
    ev: config.ends.ev,
  };

  const listed = [];
  const swatch = { ...DEFAULT_SWATCHES };
  const givenSwatches = config.swatches ?? {};
  for (const [role, id] of Object.entries(givenSwatches)) {
    if (!SWATCHES.has(id)) fail(`config.swatches.${role}`, `${JSON.stringify(id)} is not a swatch of pipeline/kit/palette.json`);
    swatch[role] = id;
  }
  const left = Object.keys(DEFAULT_SWATCHES).filter((role) => givenSwatches[role] === undefined);
  if (left.length) listed.push({ what: "swatches", reason: `its ${left.join(", ")} ${left.length > 1 ? "are" : "is"} ${DEFAULT_NOTE} (${left.map((role) => `${role} ${DEFAULT_SWATCHES[role]}`).join(", ")})` });
  let doors = null;
  if (config.doors) {
    doors = list(config.doors.units, "config.doors.units", (id, p) => {
      if (!SWATCHES.has(id)) fail(p, `${JSON.stringify(id)} is not a swatch of pipeline/kit/palette.json`);
      return id;
    });
    if (doors.length !== 2 * rear.length) fail("config.doors.units", `${doors.length} doors for ${2 * rear.length} units (two a block), left to right as seen from the front`);
  }
  let drops = [0];
  if (config.blinds) {
    drops = list(config.blinds.drops, "config.blinds.drops", (d, p) => {
      if (!(isNumber(d) && d >= 0 && d <= 1)) fail(p, `${String(d)} is not a share from 0 to 1`);
      return d;
    });
    if (drops.length === 0) fail("config.blinds.drops", "empty: [0] draws no blind");
  } else listed.push({ what: "blinds", reason: `no blind is drawn (${DEFAULT_NOTE})` });

  return {
    row: { rear, front, ends }, storeys, roof, front: side(config.front, "config.front", true), rear: side(config.rear, "config.rear", false),
    ends: ends_, details: { ev: config.details.ev }, swatch, doors, doorsEv: config.doors?.ev ?? null, drops, listed,
  };
}

/**
 * The frame and volumes for one member. site: { key, outline (the fitted
 * ring, e0 first), courtyards, base, height }: what the build measured;
 * the family draws on the base and takes its heights from the config.
 * Returns { frame (as a building file names it), volumes }. Throws, naming
 * the building, on what version 1 cannot draw.
 */
export function generate(c, site) {
  const key = site.key;
  if (site.courtyards?.length) throw new Error(`${key}: a courtyard (the ${name} family draws a row of blocks: NOT YET BUILT)`);
  const n = site.outline.length;
  for (const k of [...c.row.rear, ...c.row.front.flat(), ...c.row.ends]) if (k >= n) throw new Error(`${key}: e${k} of the config is not an edge of its outline (e0 to e${n - 1})`);
  const frameNamed = { origin: `e${c.row.rear[0]}.start`, u_along: c.row.rear.map((k) => `e${k}`) };
  const frame = buildingFrame({ key: { map_id: key }, frame: { origin: c.row.rear[0], u_along: c.row.rear } }, { fits: true, outline: site.outline });
  const F = frame.footprint.map(([u, v]) => [+u.toFixed(4), +v.toFixed(4)]);
  // A block's front is one straight wall from its first front corner to its
  // last, and its openings stand on that line: the map's corners between them
  // are its tracing, and the walls are drawn on the line too (a wall that
  // follows the tracing buries the openings wherever it bulges out).
  const P = frame.footprint.map((p) => [...p]), tracing = new Set();
  c.row.front.forEach(([a, b], k) => {
    const [A, Z] = [frame.footprint[a], frame.footprint[(b + 1) % n]];
    const L = Math.hypot(Z[0] - A[0], Z[1] - A[1]), t = [(Z[0] - A[0]) / L, (Z[1] - A[1]) / L];
    for (let i = (a + 1) % n; i !== (b + 1) % n; i = (i + 1) % n) {
      const d = [frame.footprint[i][0] - A[0], frame.footprint[i][1] - A[1]];
      const off = Math.abs(d[0] * t[1] - d[1] * t[0]), s = d[0] * t[0] + d[1] * t[1];
      if (off > FRONT_TRACE_M) throw new Error(`${key}: the front of block ${k} (e${a} to e${b}) turns at its corner ${i}, ${+off.toFixed(3)} m off its straight wall (the map's tracing stands within ${FRONT_TRACE_M} m of it; a stepped front: NOT YET BUILT)`);
      P[i] = [A[0] + t[0] * s, A[1] + t[1] * s];
      tracing.add(i);
    }
  });
  const drawn = (ring) => ring.filter((_, i) => !tracing.has(i));
  const S = c.swatch;
  const volumes = [];

  // The front run: from the last block's first front edge round to the
  // first block's last front edge; its vertices stand back at the ground floor.
  const frontRun = new Set();
  for (let k = c.row.front.at(-1)[0]; ; k = (k + 1) % n) {
    frontRun.add(k);
    if (k === (c.row.front[0][1] + 1) % n) break;
    if (frontRun.size > n) throw new Error(`${key}: config.row.front: the fronts do not run from the last block's to the first's`);
  }
  const edge = (i) => [F[i], F[(i + 1) % n]];
  const BLOCKS = c.row.rear.map((r, k) => {
    const rearWall = edge(r);
    const frontWall = [F[c.row.front[k][0]], F[(c.row.front[k][1] + 1) % n]];
    const rv = rearWall[0][1], fv = frontWall[0][1];
    const u0 = Math.min(rearWall[0][0], frontWall[1][0]), u1 = Math.max(rearWall[1][0], frontWall[0][0]);
    if (!(fv - rv > 1 && u1 - u0 > 1)) throw new Error(`${key}: block ${k} (rear e${r}): its front does not stand in front of its rear`);
    return { k, rear: rearWall, front: frontWall, rv, fv, u0, u1, vm: (rv + fv) / 2 };
  });

  // ---- Meshes ----------------------------------------------------------------
  // A solid is built shell by shell; each shell is closed and turned to face
  // out by its own volume. Shells in one solid never share a point (they may
  // cross); every layer of a facade has its own distance from the wall.
  const normal = ([a, b, d]) => { const e = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], f = [d[0] - a[0], d[1] - a[1], d[2] - a[2]]; const m = [e[1] * f[2] - e[2] * f[1], e[2] * f[0] - e[0] * f[2], e[0] * f[1] - e[1] * f[0]]; const l = Math.hypot(...m); return m.map((x) => x / l); };
  function solid(id, far, ev, own) {
    const vertices = [], index = new Map();
    let bySwatch = new Map();
    const ix = (p) => { const q = p.map((x) => +x.toFixed(4)); const k = q.join(); if (!index.has(k)) { index.set(k, vertices.length); vertices.push(q); } return index.get(k); };
    function shell(swatch, tris) {
      let vol = 0;
      for (const [a, b, d] of tris) vol += (a[0] * (b[1] * d[2] - b[2] * d[1]) - a[1] * (b[0] * d[2] - b[2] * d[0]) + a[2] * (b[0] * d[1] - b[1] * d[0])) / 6;
      if (!(Math.abs(vol) > 1e-9)) throw new Error(`${key}: ${id}: a shell with no volume`);
      for (let t of tris) { // a swatch may be chosen triangle by triangle, by its outward normal
        if (!(vol > 0)) t = [t[0], t[2], t[1]];
        const sw = typeof swatch === "function" ? swatch(normal(t)) : swatch;
        const l = bySwatch.get(sw) ?? []; bySwatch.set(sw, l);
        l.push(t.map(ix));
      }
    }
    function store() {
      const triangles = [], parts = [];
      const main = own ?? [...bySwatch.keys()][0];
      if (bySwatch.has(main)) { const l = bySwatch.get(main); bySwatch.delete(main); bySwatch = new Map([[main, l], ...bySwatch]); }
      for (const [swatch, l] of bySwatch) {
        if (swatch !== main) parts.push({ id: `p${parts.length}`, swatch, ranges: [[triangles.length, l.length]] });
        triangles.push(...l);
      }
      volumes.push({ id, kind: "solid", swatch: main, ...(parts.length ? { parts } : {}), far, made_by: MADE_BY, ev, vertices, triangles });
    }
    return { shell, store };
  }
  // A box in a wall's own axes: s along the wall, d out of it, z up.
  function wallAxes(a, b) {
    const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const t = [(b[0] - a[0]) / L, (b[1] - a[1]) / L];
    const o = [t[1], -t[0]]; // outward: the footprint runs counter-clockwise
    const at = (s, d, z) => [a[0] + t[0] * s + o[0] * d, a[1] + t[1] * s + o[1] * d, z];
    return { L, t, n: o, at };
  }
  function boxTris(P) {
    const q = [0, 1, 2, 3, 4, 5, 6, 7].map((m) => P(m & 1, (m >> 1) & 1, (m >> 2) & 1));
    return [[0, 2, 1], [1, 2, 3], [4, 5, 6], [5, 7, 6], [0, 1, 5], [0, 5, 4], [2, 6, 7], [2, 7, 3], [0, 4, 6], [0, 6, 2], [1, 3, 7], [1, 7, 5]].map((f) => f.map((k) => q[k]));
  }
  const box = (W, s0, s1, d0, d1, z0, z1) => boxTris((i, j, k) => W.at(i ? s1 : s0, j ? d1 : d0, k ? z1 : z0));
  // A rectangular ring (a casing, a sash): the outer [s0,s1]x[z0,z1] less the inner inset by w, d0..d1 out of the wall.
  function ringTris(W, s0, s1, z0, z1, w, d0, d1) {
    const o = [[s0, z0], [s1, z0], [s1, z1], [s0, z1]], i = [[s0 + w, z0 + w], [s1 - w, z0 + w], [s1 - w, z1 - w], [s0 + w, z1 - w]];
    const P = ([s, z], d) => W.at(s, d, z), tris = [];
    for (let k = 0; k < 4; k++) {
      const m = (k + 1) % 4;
      tris.push([P(o[k], d1), P(o[m], d1), P(i[m], d1)], [P(o[k], d1), P(i[m], d1), P(i[k], d1)]);
      tris.push([P(o[k], d0), P(i[m], d0), P(o[m], d0)], [P(o[k], d0), P(i[k], d0), P(i[m], d0)]);
      tris.push([P(o[k], d0), P(o[m], d0), P(o[m], d1)], [P(o[k], d0), P(o[m], d1), P(o[k], d1)]);
      tris.push([P(i[k], d0), P(i[m], d1), P(i[m], d0)], [P(i[k], d0), P(i[k], d1), P(i[m], d1)]);
    }
    return tris;
  }
  // A prism along u of a polygon in (v, z), from u0 to u1; caps: its triangles when it is not convex.
  function prismU(poly, u0, u1, caps = null) {
    const tris = [], m = poly.length, P = (u, [v, z]) => [u, v, z];
    const fan = caps ?? Array.from({ length: m - 2 }, (_, k) => [0, k + 1, k + 2]);
    for (const [i, j, k] of fan) { tris.push([P(u0, poly[i]), P(u0, poly[k]), P(u0, poly[j])]); tris.push([P(u1, poly[i]), P(u1, poly[j]), P(u1, poly[k])]); }
    for (let k = 0; k < m; k++) { const q = (k + 1) % m; tris.push([P(u0, poly[k]), P(u0, poly[q]), P(u1, poly[q])], [P(u0, poly[k]), P(u1, poly[q]), P(u1, poly[k])]); }
    return tris;
  }

  // ---- Openings ----------------------------------------------------------------
  let blindTurn = 0;
  // A window (or a glazed door) at s0..s1, z0..z1: a white casing 0.03 proud, the glass just proud of the
  // siding, a slider's two sashes and meeting rail, a drawn blind on part of it.
  function windowAt(M, W, s0, s1, z0, z1, { sashes = 2, sill = true } = {}) {
    M.shell(S.trim, ringTris(W, s0 - 0.09, s1 + 0.09, z0 - 0.09, z1 + 0.09, 0.1, -0.02, 0.03));
    if (sill) M.shell(S.trim, box(W, s0 - 0.14, s1 + 0.14, -0.015, 0.055, z0 - 0.145, z0 - 0.085));
    M.shell(S.glass, box(W, s0 + 0.005, s1 - 0.005, -0.03, 0.002, z0 + 0.005, z1 - 0.005));
    const drop = c.drops[blindTurn++ % c.drops.length];
    if (drop > 0) M.shell(S.blind, box(W, s0 + 0.035, s1 - 0.035, -0.012, 0.007, z1 - 0.03 - (z1 - z0 - 0.06) * drop, z1 - 0.03));
    if (sashes === 2) {
      const m = (s0 + s1) / 2;
      M.shell(S.trim, ringTris(W, s0 + 0.012, m + 0.022, z0 + 0.012, z1 - 0.012, 0.045, -0.025, 0.014));
      M.shell(S.trim, ringTris(W, m - 0.026, s1 - 0.012, z0 + 0.017, z1 - 0.017, 0.045, -0.024, 0.017));
    } else M.shell(S.trim, ringTris(W, s0 + 0.012, s1 - 0.012, z0 + 0.012, z1 - 0.012, 0.05, -0.025, 0.014));
  }
  // An entry: a door and its glazed sidelight in one white casing, a post between them; the sidelight toward `toward`.
  function entryAt(M, W, s, o, toward, doorSwatch) {
    const half = (o.w + o.side + 0.1) / 2, mid = s + toward * ((o.side + 0.1) / 2);
    const [a, b] = [mid - half, mid + half];
    const door = toward > 0 ? [a, a + o.w] : [b - o.w, b];
    const lite = toward > 0 ? [b - o.side, b] : [a, a + o.side];
    const post = toward > 0 ? [door[1], lite[0]] : [lite[1], door[0]];
    const [z0, z1] = [o.sill, o.head];
    M.shell(S.trim, ringTris(W, a - 0.09, b + 0.09, z0 - 0.012, z1 + 0.09, 0.1, -0.02, 0.03));
    M.shell(S.trim, box(W, post[0] - 0.003, post[1] + 0.003, -0.019, 0.024, z0 + 0.001, z1 + 0.003));
    M.shell(doorSwatch, box(W, door[0] + 0.004, door[1] - 0.004, -0.03, 0.006, z0, z1 - 0.004));
    const knob = toward > 0 ? door[1] - 0.11 : door[0] + 0.05;
    M.shell(S.lamp, box(W, knob, knob + 0.06, -0.01, 0.07, z0 + 0.95, z0 + 1.02));
    M.shell(S.glass, box(W, lite[0] + 0.004, lite[1] - 0.004, -0.03, 0.002, z0 + 0.15, z1 - 0.006));
    M.shell(S.stoop, box(W, a - 0.25, b + 0.25, -0.05, 1.05, 0.003, z0 - 0.003));
  }
  const OV = c.storeys.overhang;
  // One wall's openings, mirrored about its centre; set: how far the ground floor stands back (the overhang);
  // upper: the upper windows (the side's, or a variant's); door(left): the door swatch of the wall's left or
  // right unit as seen from outside (the wall runs left to right).
  function facade(M, a, b, side, set = 0, upper = side.upper, door = () => S.door) {
    const Wu = wallAxes(a, b), mid = Wu.L / 2;
    const W = { ...Wu, at: (s, d, z) => Wu.at(s, d - set, z) };
    const both = (x) => [mid - x, mid + x];
    for (const o of upper) for (const s of both(o.at)) windowAt(M, Wu, s - o.w / 2, s + o.w / 2, o.sill, o.head);
    if (set > 0) M.shell(S.soffit, box(Wu, 0.02, Wu.L - 0.02, -set - 0.01, 0.012, OV.underside_m - 0.03, OV.underside_m - 0.002));
    for (const o of side.lower) for (const s of both(o.at)) {
      const [s0, s1] = [s - o.w / 2, s + o.w / 2];
      if (o.kind === "entry") entryAt(M, W, s, o, s < mid ? 1 : -1, door(s < mid));
      else if (o.kind === "slider") windowAt(M, W, s0, s1, o.sill, o.head, { sill: false });
      else windowAt(M, W, s0, s1, o.sill, o.head);
    }
    if (side.screen) { // a slatted privacy screen standing out from the wall
      const q = side.screen, s0 = mid + q.at - q.w / 2, d = q.out;
      M.shell(S.screen, box(W, s0 - 0.045, s0 + 0.045, d - 0.045, d + 0.045, 0.005, q.h + 0.04));
      M.shell(S.screen, box(W, s0 + q.w - 0.045, s0 + q.w + 0.045, d - 0.044, d + 0.046, 0.006, q.h + 0.05));
      const slats = 7, gap = 0.035, sw = (q.w - 0.09 - gap * (slats + 1)) / slats;
      for (let k = 0; k < slats; k++) { const x = s0 + 0.045 + gap * (k + 1) + sw * k; M.shell(S.screen, box(W, x, x + sw, d - 0.012, d + 0.012, 0.08 + 0.001 * k, q.h - 0.002 * k)); }
      M.shell(S.screen, box(W, s0 - 0.07, s0 + q.w + 0.07, d - 0.06, d + 0.06, q.h - 0.08, q.h + 0.01));
    }
    for (const q of side.bins ?? []) { // the bin boxes
      const s0 = mid + q.at - q.w / 2;
      M.shell(S.bin, box(W, s0, s0 + q.w, q.out, q.out + q.d, 0.004, q.h));
      M.shell(S.bin, box(W, s0 - 0.03, s0 + q.w + 0.03, q.out - 0.03, q.out + q.d + 0.03, q.h - 0.001, q.h + 0.05));
    }
  }

  // ---- Volumes -------------------------------------------------------------------
  const R = c.roof, ZW = c.storeys.wall_top_m, ZF = OV.underside_m, T = R.thickness_m;
  const last = BLOCKS.length - 1;
  // The ground floor's outline: the footprint with each front edge set back square to itself, every
  // other wall (the end walls, the steps between blocks) kept on its own line, a corner where two
  // lines meet (unrounded, so the ground floor's walls stand in the upper storey's planes: a corner
  // moved straight back in v leaves a wall that is not square to the row a hair off its line, and
  // the tiles refuse the sliver that makes).
  const frontEdges = new Set(c.row.front.flatMap(([a, b]) => {
    const run = [];
    for (let k = a; ; k = (k + 1) % n) { run.push(k); if (k === b) return run; }
  }));
  const lineOf = (i) => {
    const [a, b] = [P[i], P[(i + 1) % n]];
    const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const t = [(b[0] - a[0]) / L, (b[1] - a[1]) / L];
    const s = frontEdges.has(i) ? OV.setback_m : 0;
    return { p: [a[0] - t[1] * s, a[1] + t[0] * s], t }; // inward: the footprint runs counter-clockwise
  };
  const FL = P.map((point, k) => {
    const before = (k + n - 1) % n;
    if (!frontEdges.has(before) && !frontEdges.has(k)) return point;
    const [l1, l2] = [lineOf(before), lineOf(k)];
    const cross = l1.t[0] * l2.t[1] - l1.t[1] * l2.t[0];
    if (Math.abs(cross) < Math.sin((0.5 * Math.PI) / 180)) {
      // Two front edges in one line (a corner of the map's along a front): the point set back square to them.
      if (!frontEdges.has(before) || !frontEdges.has(k)) throw new Error(`${key}: e${before} and e${k} run in one line but only one is a front`);
      const o = [-(l1.t[1] + l2.t[1]) / 2, (l1.t[0] + l2.t[0]) / 2];
      const L = Math.hypot(...o);
      return [point[0] + (o[0] / L) * OV.setback_m, point[1] + (o[1] / L) * OV.setback_m];
    }
    const d = [l2.p[0] - l1.p[0], l2.p[1] - l1.p[1]];
    const a = (d[0] * l2.t[1] - d[1] * l2.t[0]) / cross;
    return [l1.p[0] + l1.t[0] * a, l1.p[1] + l1.t[1] * a];
  });
  // The roofs first: at the far levels the first part's face wins (their tops). Each block its own shallow
  // gable, the ridge along u: a bent plate over siding gables, eaves and the row's outer rakes overhanging.
  // Where two blocks meet, their roofs split halfway between their party lines, every other block's roof
  // lapping 2 cm past the split each way and the others stopping 1 cm short of it (where the steps line
  // up, the split is in their walls' plane, and a roof's end in it would flicker against the wall's top).
  const under = (B, v) => ZW - 0.02 + Math.min(v - B.rv, B.fv - v) * R.slope;
  const splits = BLOCKS.slice(0, -1).map((B, k) => (B.u1 + BLOCKS[k + 1].u0) / 2);
  const lap = (k) => k % 2 === 1;
  const roofSwatch = (m) => (m[2] > 0.5 ? S.roof : S.soffit);
  const caps = [[0, 1, 4], [0, 4, 5], [1, 2, 3], [1, 3, 4]];
  for (const B of BLOCKS) {
    const { k } = B;
    const ua = k === 0 ? B.u0 - R.rake_m : splits[k - 1] + (lap(k) ? -0.02 : 0.01);
    const ub = k === last ? B.u1 + R.rake_m : splits[k] + (lap(k) ? 0.02 : -0.01);
    const v0 = B.rv - R.overhang_m, v1 = B.fv + R.overhang_m;
    const ze = under(B, v0), zr = under(B, B.vm);
    const M = solid(`roof-${k}`, "plan", R.ev, S.roof);
    M.shell(roofSwatch, prismU([[v0, ze], [B.vm, zr], [v1, ze], [v1, ze + T], [B.vm, zr + T], [v0, ze + T]], ua, ub, caps));
    M.store();
    // At the row's ends the gable stands 1 mm inside the end wall, never in its plane (it would flicker).
    const ga = k === 0 ? B.u0 + 0.001 : splits[k - 1] - (lap(k) ? 0.005 : 0.01);
    const gb = k === last ? B.u1 - 0.001 : splits[k] + (lap(k) ? 0.005 : 0.01);
    const zb = ZW - 0.01 - 0.002 * k;
    const G = solid(`gable-${k}`, "none", R.ev);
    const [gr, gf] = [B.rv + 0.001, B.fv - 0.001]; // 1 mm inside the rear and front walls, never in their planes
    G.shell(S.siding, prismU([[gr, zb], [gf, zb], [gf, ZW + 0.001 * k], [B.vm, zr + 0.015], [gr, ZW + 0.001 * k]], ga, gb));
    G.store();
    // Fascia along both eaves, a gutter on each, rake boards at the row's outer ends.
    const E = solid(`eaves-${k}`, "none", R.ev);
    const flat = { at: (s, d, z) => [s, d, z] };
    E.shell(S.trim, box(flat, ua - 0.006, ub + 0.006, v0 - 0.03, v0 + 0.004, ze - 0.012, ze + T + 0.012));
    E.shell(S.trim, box(flat, ua - 0.006, ub + 0.006, v1 - 0.004, v1 + 0.03, ze - 0.012, ze + T + 0.012));
    E.shell(S.trim, box(flat, ua + 0.03, ub - 0.03, v0 - 0.035 - R.gutter_m, v0 - 0.036, ze + 0.02, ze + 0.02 + R.gutter_m));
    E.shell(S.trim, box(flat, ua + 0.03, ub - 0.03, v1 + 0.036, v1 + 0.035 + R.gutter_m, ze + 0.02, ze + 0.02 + R.gutter_m));
    const rake = [[v0 + 0.001, ze - 0.01], [B.vm, zr - 0.01], [v1 - 0.001, ze - 0.01], [v1 - 0.001, ze + T + 0.01], [B.vm, zr + T + 0.01], [v0 + 0.001, ze + T + 0.01]];
    if (k === 0) E.shell(S.trim, prismU(rake, ua - 0.03, ua + 0.004, caps));
    if (k === last) E.shell(S.trim, prismU(rake, ub - 0.004, ub + 0.03, caps));
    E.store();
  }
  // The walls: the ground floor set back at the fronts, the upper storey over the footprint, to the soffit;
  // both with each block's front straight.
  volumes.push({ id: "ground-floor", kind: "prism", plan: { polygon: drawn(FL) }, z: [0, ZF], swatch: S.siding, ev: c.storeys.ev });
  volumes.push({ id: "upper-storey", kind: "prism", plan: { polygon: drawn(P) }, z: [ZF, ZW], swatch: S.siding, ev: c.storeys.ev });
  for (const B of BLOCKS) {
    const Fm = solid(`front-${B.k}`, "none", c.doors ? `${c.front.ev}; the doors: ${c.doorsEv}` : c.front.ev);
    const upper = (c.front.variants ?? []).find((v) => v.blocks.includes(B.k))?.upper ?? c.front.upper;
    // Seen from the front the blocks run last to first, each wall left to right: units 2(last - k), 2(last - k) + 1.
    const door = (left) => (c.doors ? c.doors[2 * (last - B.k) + (left ? 0 : 1)] : S.door);
    facade(Fm, B.front[0], B.front[1], c.front, OV.setback_m, upper, door);
    Fm.store();
    const Rm = solid(`rear-${B.k}`, "none", c.rear.ev);
    facade(Rm, B.rear[0], B.rear[1], c.rear);
    Rm.store();
  }
  // The end walls: windows and lamps placed from each wall's front corner.
  {
    const M = solid("ends", "none", c.ends.ev);
    for (const wall of c.ends.walls) {
      const W = wallAxes(F[wall.edge], F[(wall.edge + 1) % n]);
      const fromStart = frontRun.has(wall.edge);
      if (!fromStart && !frontRun.has((wall.edge + 1) % n)) throw new Error(`${key}: config.ends: e${wall.edge} touches no front`);
      const s = (f) => (fromStart ? f : W.L - f);
      for (const o of wall.windows) windowAt(M, W, s(o.from_front) - o.w / 2, s(o.from_front) + o.w / 2, o.sill, o.head);
      for (const l of wall.lamps) M.shell(S.lamp, box(W, s(l.from_front) - 0.1, s(l.from_front) + 0.1, 0.005, 0.12, 1.95, 2.2));
    }
    M.store();
  }
  // Corner boards at every outside corner of the walls as drawn, downspouts at each block's front and rear ends.
  {
    const M = solid("corners", "none", c.details.ev);
    for (const [ring, z0, z1] of [[drawn(P), ZF + 0.003, ZW - 0.03], [drawn(FL), 0.004, ZF - 0.003]]) for (let k = 0, m = ring.length; k < m; k++) {
      const p = ring[k], a = ring[(k + m - 1) % m], b = ring[(k + 1) % m];
      const t1 = [p[0] - a[0], p[1] - a[1]], t2 = [b[0] - p[0], b[1] - p[1]];
      const turn = t1[0] * t2[1] - t1[1] * t2[0];
      const l1 = Math.hypot(...t1), l2 = Math.hypot(...t2);
      if (Math.abs(turn) / (l1 * l2) < 0.2 || turn < 0) continue; // straight on, or an inside corner
      const W1 = wallAxes(a, p), W2 = wallAxes(p, b);
      M.shell(S.trim, box(W1, l1 - 0.1, l1 + 0.026, -0.023, 0.026, z0, z1)); // its back 2.3 cm in: a casing's is 2 cm, a sash's 2.4 to 2.5
      M.shell(S.trim, box(W2, 0.026 - 0.001, 0.1, -0.021, 0.025, z0 + 0.002, z1 - 0.002));
    }
    const top = ZW - 0.06 - R.overhang_m * R.slope;
    for (const B of BLOCKS) for (const [[a, b], set] of [[B.front, OV.setback_m], [B.rear, 0]]) {
      const W = wallAxes(a, b);
      for (const s of [0.3, W.L - 0.3]) {
        if (set === 0) { M.shell(S.trim, box(W, s - 0.04, s + 0.04, 0.06, 0.14, 0.05, top)); continue; }
        M.shell(S.trim, box(W, s - 0.04, s + 0.04, 0.06, 0.14, ZF - 0.1, top));
        M.shell(S.trim, box(W, s - 0.035, s + 0.035, -set + 0.065, 0.135, ZF - 0.16, ZF - 0.07));
        M.shell(S.trim, box(W, s - 0.04, s + 0.04, -set + 0.06, -set + 0.14, 0.05, ZF - 0.12));
      }
    }
    M.store();
  }
  // Vent stacks on the roof, two a unit, at the family's places.
  {
    const M = solid("vents", "none", c.details.ev);
    for (const B of BLOCKS) for (const f of [0.2, 0.42, 0.58, 0.8]) {
      const u = B.u0 + (B.u1 - B.u0) * f, v = B.vm + (f < 0.5 ? 1.2 : -1.6);
      const z = under(B, v) + T - 0.1;
      M.shell(S.vent, box({ at: (s, d, zz) => [s, d, zz] }, u - 0.05, u + 0.05, v - 0.05, v + 0.05, z, z + 0.5));
    }
    M.store();
  }
  return { frame: frameNamed, volumes };
}
