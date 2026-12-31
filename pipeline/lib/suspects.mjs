// The suspect finder (docs/SUSPECTS.md): places where the drawn world is
// likely wrong, found by measurement (no photo, no model), scored and
// ranked for a person to look at. Suspects never fail a build; they are a
// list for quality checks, apart from the build's unsolved spots
// (unsolved.mjs), which can.
//
// Signals:
//   1. survey: the ground as drawn against the bare-earth survey, past what
//      a declared move (a piece's max_move_m) or a decision (an accept's
//      patches) explains;
//   2. tags: what the map says is special here (a tunnel, a bridge, steps,
//      a building part, another layer, …) where the build draws plain
//      ground or a plain box, read through the build's own code
//      (classify.mjs, slice-draws.mjs, classify.mjs buildingHeight: the
//      feature with and without the tag); drawn building heights against
//      the map's; and fences, walls and hedges whose ends nearly close in
//      the map (flags: worth a look, not known to be faults);
//   3. shape: vehicle roads steeper than a grade or tilted across, steps in
//      the drawn ground the survey does not have, buildings whose walls
//      stand clear of the ground or whose ground is raised round them, the
//      drawn ground over a drawn building (over its roof, up its walls),
//      and the metres of a mapped barrier the build removes where no gate
//      is and no way meets it, or for a way lying along it;
//   5. known: what the build already lists: its unsolved spots, each part
//      of a piece that is a guess or seen with its shape inferred.
// (Signal 4, the survey's first returns against drawn tops, needs a
// surface model this harness does not read: docs/SUSPECTS.md.)
//
// Plan coordinates (east, north) inside; suspects are listed in world x
// (east), z (south), as todo.json and the build print them.

import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

import earcut from "earcut";

import { distanceToLine, lineCrossings, lineLength, pointInMultiPolygon, pointInRing } from "./geometry.mjs";
import { buildingHeight, classify, parseMetres } from "./classify.mjs";
import { joinText, supportText, tooSteepText, underWhat } from "./decks.mjs";
import { sliceDraws } from "./slice-draws.mjs";
import { STEP_SLOPE } from "./pieces.mjs";
import { HEIGHT_REASONS, STEPPED_M } from "./roof-heights.mjs";
import { invariant, round3 } from "./util.mjs";

export const SUSPECTS_FORMAT = "world-harness/suspects";
export const STAGE_FORMAT = "world-harness/stage";

// The thresholds, each a setting (--set=name=value on suspects.mjs).
export const SUSPECT_DEFAULTS = Object.freeze({
  // Signal 1: the drawn ground off the survey by more than this, not
  // explained, is a suspect.
  ground_m: 0.5,
  // Signal 3: steps: the drawn ground steeper than step_slope across one
  // grid step where the survey is at least step_m a metre less steep.
  step_slope: STEP_SLOPE,
  step_m: 0.5,
  // Signal 3: a vehicle road steeper than this grade over grade_base_m or
  // over grade_short_m (a short hump a long window averages away), or
  // tilted across its width more than crossfall.
  road_grade: 0.15,
  grade_base_m: 10,
  grade_short_m: 4,
  crossfall: 0.08,
  // Signal 3: the drawn ground beside a building raised more than bury_m
  // over the survey.
  bury_m: 1,
  // Signal 3: the drawn ground over a drawn building: over its roof by more
  // than over_roof_m, or up its wall from outside at least cover_share of
  // the wall's height (and bury_m).
  over_roof_m: 0.25,
  cover_share: 0.5,
  // A ground finding measured against the survey within this distance of a
  // mapped deck (a bridge, a way or area on a layer above the ground): the
  // survey there is less sure (it may have measured the deck, or been
  // filled in under it).
  deck_near_m: 5,
  // Signal 2: a fence, wall or hedge whose end stops gap_min_m to gap_max_m
  // short of another barrier, a building or its own other end, with no
  // gate or crossing there: worth a look, not known to be a fault.
  gap_min_m: 0.2,
  gap_max_m: 10,
  // Signal 3: the metres of a mapped barrier the build removes where no
  // gate is and no way meets it, or where a way lies along it: at least
  // this many.
  cut_min_m: 1,
  // A barrier's opening only for ways that go through it, longer than
  // their widths by more than this: a flag (worth a look), never a fault.
  wide_opening_m: 10,
  // Signal 4 (docs/HEIGHTS.md): the map's height and the survey's measured
  // roof more than this apart; an outline whose cells hold a roof return
  // on less than this share of them (no roof in the survey); a roof whose
  // cells spread this much or more (stepped: the trust rules' STEPPED_M).
  survey_disagree_m: 3,
  no_roof_coverage: 0.2,
  stepped_m: STEPPED_M,
  // A stepped roof is a measured fault only where the drawn box lies more
  // than this off its main level (the typical roof): one box a building is
  // a known limit, a box at the wrong level is not.
  stepped_off_m: 1,
  // Signal 4 (docs/DECKS.md): a measured deck drawn more than this off its
  // measurement (where a road's end gives it its height), or leaving this
  // much less than a way's clearance under it, is a measured fault.
  deck_off_m: 0.5,
  // A suspect's signals within this distance of a stronger one join it.
  near_m: 25,
  // The ranked summaries: at most per_cell suspects from one cell, top in all.
  per_cell: 5,
  top: 40,
});

/**
 * A build's identity, by its content: its todo.json, world.json and every
 * file of its world tree (tiles/: tileset.json, subtrees, tiles), so a
 * build that changes only geometry is another build. A folder without its
 * tree is refused. The build (for the lists it keeps) and the finder read
 * it alike.
 */
export function buildIdentity(dir) {
  const tree = join(dir, "tiles");
  if (!existsSync(join(tree, "tileset.json"))) throw new Error(`${dir}: no world tree (tiles/tileset.json): not a build of this version, or not finished`);
  const hash = createHash("sha256").update(readFileSync(join(dir, "todo.json"))).update(readFileSync(join(dir, "world.json")));
  for (const file of readdirSync(tree, { recursive: true }).map(String).sort()) {
    const path = join(tree, file);
    if (statSync(path).isFile()) hash.update(file).update(readFileSync(path));
  }
  return `sha256:${hash.digest("hex").slice(0, 16)}`;
}

// A suspect's coverage factor: a peak over a patch smaller than `full`
// (square metres, or metres of a line) counts less, by the square root of
// its share; anything at least that large counts whole.
const coverage = (size, full) => Math.min(1, Math.sqrt(Math.max(0, size) / full));

// --- The drawn ground on the survey's grid --------------------------------

// What a drawn triangle's palette key is, for the lists: 1 ground (terrain
// or a land area), 2 a vehicle road, 3 another road, 4 water (the sea or a
// water area). 0: nothing drawn there.
export const SURFACE = Object.freeze({ none: 0, ground: 1, vehicle_road: 2, road: 3, water: 4 });
export const surfaceOf = (key, material) => {
  // A skirt hangs under a border; the sea outside the place's outline is
  // not the place (the build flattens it to the water level whatever the
  // survey has there).
  if (key === "skirt" || key === "sea:outside") return null;
  if (key.startsWith("sea")) return SURFACE.water;
  if (key === "road:vehicle") return SURFACE.vehicle_road;
  if (key.startsWith("road:")) return SURFACE.road;
  if (material === "area_water") return SURFACE.water;
  return SURFACE.ground;
};

/**
 * A raster of the drawn ground and the survey at the survey's grid
 * vertices (i·g, j·g), over a plan box [minX, minY, maxX, maxY]: drawn
 * (Float32, NaN where nothing is drawn), surface (SURFACE codes), survey
 * (Float32, NaN without data), building (1 inside a drawn building's
 * footprint), allowance (the move off the survey a declaration explains
 * there, metres; −1 none) and declaration (which one: an index into
 * declarations, −1 none; declare() sets both).
 */
export function createRaster(gridM, [minX, minY, maxX, maxY]) {
  const i0 = Math.floor(minX / gridM);
  const j0 = Math.floor(minY / gridM);
  const nx = Math.floor(maxX / gridM) - i0 + 1;
  const ny = Math.floor(maxY / gridM) - j0 + 1;
  invariant(nx > 0 && ny > 0 && nx * ny < 2 ** 28, "the raster's box is empty or too large");
  const n = nx * ny;
  return {
    gridM, i0, j0, nx, ny,
    drawn: new Float32Array(n).fill(Number.NaN),
    surface: new Uint8Array(n),
    survey: new Float32Array(n).fill(Number.NaN),
    building: new Uint8Array(n),
    allowance: new Float32Array(n).fill(-1),
    declaration: new Int16Array(n).fill(-1),
    declarations: [],
  };
}

/**
 * A declaration that explains moves off the survey (a piece's declared
 * max_move_m in its footprint, an accept's patch in its box): { kind
 * ("piece" or "accept"), id (the piece's id, the spot's id), text, rings
 * (plan), allowance_m }. Where two overlap, the larger allowance holds.
 * Returns its index.
 */
export function declare(r, declaration) {
  const index = r.declarations.length;
  r.declarations.push(declaration);
  eachInside(r, declaration.rings, (k) => {
    if (declaration.allowance_m > r.allowance[k]) {
      r.allowance[k] = declaration.allowance_m;
      r.declaration[k] = index;
    }
  });
  return index;
}

// What explains a finding: its declaration as listed.
const explainedBy = (d) => ({ kind: d.kind, id: d.id, text: d.text, ...(d.allowance_m != null ? { allowance_m: round3(d.allowance_m) } : {}) });

export const rasterIndex = (r, i, j) => (i < r.i0 || j < r.j0 || i >= r.i0 + r.nx || j >= r.j0 + r.ny ? -1 : (j - r.j0) * r.nx + (i - r.i0));
export const rasterPoint = (r, k) => [(r.i0 + (k % r.nx)) * r.gridM, (r.j0 + Math.floor(k / r.nx)) * r.gridM];

/**
 * One drawn ground triangle: corners plan [east, north, height]; every grid
 * vertex in it (on its edges too) takes its height there, the highest where
 * two triangles meet at a step (what is seen from above).
 */
export function addTriangle(r, [a, b, c], surface) {
  const g = r.gridM;
  const det = (b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1]);
  if (Math.abs(det) < 1e-12) return;
  const [x0, x1] = [Math.min(a[0], b[0], c[0]), Math.max(a[0], b[0], c[0])];
  const [y0, y1] = [Math.min(a[1], b[1], c[1]), Math.max(a[1], b[1], c[1])];
  const eps = 1e-9 * Math.abs(det);
  for (let j = Math.ceil(y0 / g - 1e-9); j <= Math.floor(y1 / g + 1e-9); j += 1) {
    for (let i = Math.ceil(x0 / g - 1e-9); i <= Math.floor(x1 / g + 1e-9); i += 1) {
      const k = rasterIndex(r, i, j);
      if (k < 0) continue;
      const [x, y] = [i * g, j * g];
      const la = (b[0] - x) * (c[1] - y) - (c[0] - x) * (b[1] - y);
      const lb = (c[0] - x) * (a[1] - y) - (a[0] - x) * (c[1] - y);
      const lc = det - la - lb;
      if ((det > 0 && (la < -eps || lb < -eps || lc < -eps)) || (det < 0 && (la > eps || lb > eps || lc > eps))) continue;
      const h = (la * a[2] + lb * b[2] + lc * c[2]) / det;
      if (Number.isNaN(r.drawn[k]) || h > r.drawn[k]) {
        r.drawn[k] = h;
        r.surface[k] = surface;
      }
    }
  }
}

// Every grid vertex inside a plan ring (even-odd with the others of the
// same shape: pass all its rings), calling visit(k).
export function eachInside(r, rings, visit) {
  const all = rings.flat();
  const g = r.gridM;
  const [x0, x1] = [Math.min(...all.map((p) => p[0])), Math.max(...all.map((p) => p[0]))];
  const [y0, y1] = [Math.min(...all.map((p) => p[1])), Math.max(...all.map((p) => p[1]))];
  for (let j = Math.ceil(y0 / g); j <= Math.floor(y1 / g); j += 1) {
    for (let i = Math.ceil(x0 / g); i <= Math.floor(x1 / g); i += 1) {
      const k = rasterIndex(r, i, j);
      if (k < 0) continue;
      const p = [i * g, j * g];
      let inside = false;
      for (const ring of rings) if (pointInRing(p, ring)) inside = !inside;
      if (inside) visit(k);
    }
  }
}

/**
 * The height of the drawn ground ("drawn") or the survey ("survey") at a
 * plan point, on the grid's triangles (the south-west to north-east
 * diagonal, as the survey's own surface): NaN where a corner has none.
 */
export function heightAt(r, field, [x, y]) {
  const g = r.gridM;
  const [u, v] = [x / g, y / g];
  const [i, j] = [Math.floor(u), Math.floor(v)];
  const [fx, fy] = [u - i, v - j];
  const at = (a, b) => {
    const k = rasterIndex(r, a, b);
    return k < 0 ? Number.NaN : r[field][k];
  };
  const z00 = at(i, j);
  const z11 = at(i + 1, j + 1);
  if (fx >= fy) {
    const z10 = at(i + 1, j);
    return z00 + fx * (z10 - z00) + fy * (z11 - z10);
  }
  const z01 = at(i, j + 1);
  return z00 + fy * (z01 - z00) + fx * (z11 - z01);
}

// The connected groups (four neighbours) of the grid vertices `marked`
// holds a value above 0 at, neighbours joined only where `key` (when
// given) is the same: [{ cells: [k], peak (k of the largest value) }].
function components(r, marked, key = null) {
  const label = new Int32Array(marked.length);
  const out = [];
  const stack = [];
  for (let start = 0; start < marked.length; start += 1) {
    if (!(marked[start] > 0) || label[start] !== 0) continue;
    const cells = [];
    label[start] = out.length + 1;
    stack.push(start);
    while (stack.length) {
      const k = stack.pop();
      cells.push(k);
      const [i, j] = [k % r.nx, Math.floor(k / r.nx)];
      for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const [a, b] = [i + di, j + dj];
        if (a < 0 || b < 0 || a >= r.nx || b >= r.ny) continue;
        const q = b * r.nx + a;
        if (marked[q] > 0 && label[q] === 0 && (!key || key[q] === key[k])) {
          label[q] = out.length + 1;
          stack.push(q);
        }
      }
    }
    let peak = cells[0];
    for (const k of cells) if (marked[k] > marked[peak]) peak = k;
    out.push({ cells, peak });
  }
  return out;
}

// --- Signal 1: the drawn ground against the survey ---------------------------

/**
 * Every patch of drawn ground (outside drawn buildings) lying more than
 * ground_m off the survey. A vertex whose move a declaration covers (the
 * raster's allowance: a piece's declared max_move_m in its footprint, an
 * accepted patch's size in its box) is not dropped: its patches are listed
 * as explained, with the declaration and their own numbers. A vertex past
 * its allowance counts as not explained. Returns raw suspects: { signal: 1,
 * kind: "ground_off_survey", at (plan), magnitude_m (the peak, signed: +
 * drawn above the survey), area_m2, excess_m3, explained_by (for an
 * explained patch) }.
 */
export function groundSuspects(r, settings = SUSPECT_DEFAULTS) {
  const open = new Float32Array(r.drawn.length);
  const covered = new Float32Array(r.drawn.length);
  for (let k = 0; k < open.length; k += 1) {
    if (r.building[k] || Number.isNaN(r.drawn[k]) || Number.isNaN(r.survey[k])) continue;
    const d = Math.abs(r.drawn[k] - r.survey[k]);
    if (!(d > settings.ground_m)) continue;
    if (r.allowance[k] >= 0 && d <= r.allowance[k]) covered[k] = d;
    else open[k] = d;
  }
  const cell = r.gridM ** 2;
  const finding = (off) => ({ cells, peak }) => {
    const signed = r.drawn[peak] - r.survey[peak];
    const area = cells.length * cell;
    const excess = cells.reduce((sum, k) => sum + (off[k] - settings.ground_m) * cell, 0);
    const declaration = off === covered ? r.declarations[r.declaration[peak]] : null;
    return {
      signal: 1, kind: "ground_off_survey", at: rasterPoint(r, peak), height_m: r.drawn[peak], magnitude_m: signed, area_m2: area, excess_m3: excess, measured: true,
      surface: Object.keys(SURFACE).find((name) => SURFACE[name] === r.surface[peak]),
      score: Math.abs(signed) * coverage(area, 25),
      numbers: { drawn_m: round3(r.drawn[peak]), survey_m: round3(r.survey[peak]), off_m: round3(signed), area_m2: round3(area), excess_m3: round3(excess) },
      ...(declaration ? { explained_by: explainedBy(declaration) } : {}),
      text: `the drawn ground lies ${round3(Math.abs(signed))} m ${signed > 0 ? "above" : "below"} the survey (${round3(area)} m² more than ${settings.ground_m} m off${surfaceText(r.surface[peak])})${declaration ? `, within the ${round3(declaration.allowance_m)} m that ${declaration.text} declares` : ", and no piece or accept declares that move"}`,
    };
  };
  return [...components(r, open).map(finding(open)), ...components(r, covered, r.declaration).map(finding(covered))];
}

const surfaceText = (code) => (code === SURFACE.vehicle_road ? "; on a vehicle road" : code === SURFACE.road ? "; on a path" : code === SURFACE.water ? "; drawn as water" : "");

// --- Signal 3: shapes ------------------------------------------------------

/**
 * Steps in the drawn ground the survey does not have: neighbouring grid
 * vertices between which the drawn ground is steeper than step_slope (the
 * slope pieces.mjs calls a step, 1 in 1) and at least step_m a metre
 * steeper than the survey there, outside drawn buildings. A step both of
 * whose vertices lie in one declaration's reach (a piece's footprint, an
 * accept's box), no taller than the move it declares there, is listed as
 * explained by it, with its size; a taller one is ranked. Raw suspects:
 * { signal: 3, kind: "ground_step", at, magnitude_m (the largest excess of
 * the drawn slope over the survey's, metres per metre), area_m2,
 * explained_by }.
 */
export function stepSuspects(r, settings = SUSPECT_DEFAULTS) {
  const open = new Float32Array(r.drawn.length);
  const covered = new Float32Array(r.drawn.length);
  const g = r.gridM;
  const ok = (k) => !r.building[k] && !Number.isNaN(r.drawn[k]) && !Number.isNaN(r.survey[k]);
  for (let k = 0; k < open.length; k += 1) {
    if (!ok(k)) continue;
    const [i, j] = [k % r.nx, Math.floor(k / r.nx)];
    for (const q of [i + 1 < r.nx ? k + 1 : -1, j + 1 < r.ny ? k + r.nx : -1]) {
      if (q < 0 || !ok(q)) continue;
      const drawn = Math.abs(r.drawn[k] - r.drawn[q]) / g;
      const s = drawn - Math.abs(r.survey[k] - r.survey[q]) / g;
      if (!(drawn > settings.step_slope && s > settings.step_m)) continue;
      // Explained only within the declaration's allowance: a step taller
      // than the move it declares is ranked, as a move that large is.
      const marked = r.declaration[k] >= 0 && r.declaration[k] === r.declaration[q] && s * g <= Math.min(r.allowance[k], r.allowance[q]) ? covered : open;
      marked[k] = Math.max(marked[k], s);
      marked[q] = Math.max(marked[q], s);
    }
  }
  const finding = (marked) => ({ cells, peak }) => {
    const area = cells.length * g * g;
    const s = marked[peak];
    const declaration = marked === covered ? r.declarations[r.declaration[peak]] : null;
    return {
      signal: 3, kind: "ground_step", at: rasterPoint(r, peak), height_m: r.drawn[peak], magnitude_m: s, area_m2: area, measured: true,
      score: s * g * coverage(cells.length, 10),
      numbers: { step_m_per_m: round3(s), vertices: cells.length },
      ...(declaration ? { explained_by: explainedBy(declaration) } : {}),
      text: `the drawn ground steps ${round3(s * g)} m more than the survey across ${g} m (${cells.length} grid vertices where it is steeper than ${settings.step_slope} in 1 and the survey at least ${settings.step_m} a metre less steep)${declaration ? `, inside ${declaration.text}` : ""}`,
    };
  };
  return [...components(r, open).map(finding(open)), ...components(r, covered, r.declaration).map(finding(covered))];
}

// A line's samples every `step` metres: [{ p, dir, s }].
export function samplesAlong(line, step) {
  const out = [];
  let along = 0;
  let next = 0;
  for (let e = 1; e < line.length; e += 1) {
    const [a, b] = [line[e - 1], line[e]];
    const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (length === 0) continue;
    const dir = [(b[0] - a[0]) / length, (b[1] - a[1]) / length];
    while (next <= along + length + 1e-9) {
      const t = next - along;
      out.push({ p: [a[0] + dir[0] * t, a[1] + dir[1] * t], dir, s: next });
      next += step;
    }
    along += length;
  }
  return out;
}

// Runs of consecutive samples where test(k) holds: [[first, last]].
function runs(n, test) {
  const out = [];
  let from = -1;
  for (let k = 0; k <= n; k += 1) {
    if (k < n && test(k)) {
      if (from < 0) from = k;
    } else if (from >= 0) {
      out.push([from, k - 1]);
      from = -1;
    }
  }
  return out;
}

/**
 * Vehicle roads as drawn: steeper along them than road_grade over
 * grade_base_m or grade_short_m (the worst window counts), or tilted
 * across their width more than crossfall. roads:
 * [{ key, line (plan), width_m }]. Each run past the bound is one raw
 * suspect, with the survey's own grade or tilt there: a road the survey is
 * as steep under counts half (the drawn world may be right).
 */
export function roadSuspects(roads, r, settings = SUSPECT_DEFAULTS) {
  const out = [];
  // Each window centred on a sample (whole metres, at least 2): the grade
  // read over it; the worst window's excess over the bound, as height over
  // its length, is what counts.
  const windows = [...new Set([settings.grade_short_m, settings.grade_base_m].map((m) => Math.max(1, Math.round(m / 2))))];
  for (const road of roads) {
    const along = samplesAlong(road.line, 1);
    if (along.length < 3) continue;
    const drawn = along.map(({ p }) => heightAt(r, "drawn", p));
    const survey = along.map(({ p }) => heightAt(r, "survey", p));
    const grade = (h, k, half) => (k - half < 0 || k + half >= along.length ? Number.NaN : (h[k + half] - h[k - half]) / (2 * half));
    const excess = (g, half) => (Math.abs(g) - settings.road_grade) * 2 * half;
    const worst = along.map((_, k) => windows.reduce((best, half) => {
      const g = grade(drawn, k, half);
      return Number.isFinite(g) && (!best || excess(g, half) > excess(best.g, best.half)) ? { g, half } : best;
    }, null));
    for (const [a, b] of runs(along.length, (k) => worst[k] != null && Math.abs(worst[k].g) > settings.road_grade)) {
      let peak = a;
      for (let k = a; k <= b; k += 1) if (excess(worst[k].g, worst[k].half) > excess(worst[peak].g, worst[peak].half)) peak = k;
      const { g, half } = worst[peak];
      const base = 2 * half;
      const sg = grade(survey, peak, half);
      const agrees = Number.isFinite(sg) && Math.abs(sg) >= Math.abs(g) - 0.03;
      const length = b - a + 1;
      const dir = along[peak].dir;
      out.push({
        signal: 3, kind: "road_steep", osm: [road.key], at: along[peak].p, height_m: drawn[peak], magnitude_m: Math.abs(g), metres: Math.abs(g) * base, dir, measured: true,
        score: excess(g, half) * (agrees ? 0.5 : 1) * coverage(length, base),
        numbers: { grade: round3(g), over_window_m: base, survey_grade: Number.isFinite(sg) ? round3(sg) : null, over_m: length, at_m: round3(along[peak].s) },
        text: `the vehicle road ${road.key} is drawn at a grade of ${round3(Math.abs(g) * 100)} % over ${base} m (past ${settings.road_grade * 100} % for ${length} m)${Number.isFinite(sg) ? `; the survey's grade there ${round3(Math.abs(sg) * 100)} %${agrees ? ", as steep" : ""}` : ""}`,
      });
    }
    const span = Math.max(0.5, road.width_m / 2 - 0.25);
    const across = along.filter((_, k) => k % 2 === 0);
    const tilt = (field) => across.map(({ p, dir }) => {
      const n = [-dir[1], dir[0]];
      return (heightAt(r, field, [p[0] + n[0] * span, p[1] + n[1] * span]) - heightAt(r, field, [p[0] - n[0] * span, p[1] - n[1] * span])) / (2 * span);
    });
    const drawnTilt = tilt("drawn");
    const surveyTilt = tilt("survey");
    for (const [a, b] of runs(across.length, (k) => Math.abs(drawnTilt[k]) > settings.crossfall)) {
      let peak = a;
      for (let k = a; k <= b; k += 1) if (Math.abs(drawnTilt[k]) > Math.abs(drawnTilt[peak])) peak = k;
      const c = drawnTilt[peak];
      const sc = surveyTilt[peak];
      const agrees = Number.isFinite(sc) && Math.abs(sc) >= Math.abs(c) - 0.03;
      const length = 2 * (b - a + 1);
      out.push({
        signal: 3, kind: "road_tilted", osm: [road.key], at: across[peak].p, height_m: heightAt(r, "drawn", across[peak].p), magnitude_m: Math.abs(c), metres: Math.abs(c) * 2 * span, dir: across[peak].dir, measured: true,
        score: (Math.abs(c) - settings.crossfall) * 2 * span * (agrees ? 0.5 : 1) * coverage(length, settings.grade_base_m),
        numbers: { crossfall: round3(c), survey_crossfall: Number.isFinite(sc) ? round3(sc) : null, over_m: length, width_m: round3(road.width_m) },
        text: `the vehicle road ${road.key} is drawn tilted ${round3(Math.abs(c) * 100)} % across its ${round3(road.width_m)} m (past ${settings.crossfall * 100} % for ${length} m)${Number.isFinite(sc) ? `; the survey's tilt there ${round3(Math.abs(sc) * 100)} %${agrees ? ", as much" : ""}` : ""}`,
      });
    }
  }
  return out;
}

/**
 * Drawn buildings against the drawn ground just outside their walls (0.25 m
 * out, every metre of every ring): the ground there raised more than bury_m
 * over the survey buries the wall's foot. Where a
 * building's top is given, the ground raised more than bury_m over the
 * survey inside its outline (insidePoints) and over its roof by more than
 * over_roof_m counts too, and a ground so raised over its roof is said
 * (one cause, one report: groundOverBuildingSuspects leaves such points to
 * this kind). buildings: [{ key (or null), rings (plan), base_m (the drawn
 * wall foot), top_m? }].
 */
export function buildingSuspects(buildings, r, settings = SUSPECT_DEFAULTS) {
  const out = [];
  for (const b of buildings) {
    const samples = wallPoints(b, r).map((s) => ({ q: s.p, toward: s.toward, raised: s.ground - s.survey, ground: s.ground }));
    const inner = Number.isFinite(b.top_m) ? insidePoints(b, r).filter((s) => s.ground - s.survey > settings.bury_m && s.ground - b.top_m > settings.over_roof_m).map((s) => ({ q: s.p, toward: [0, 0], raised: s.ground - s.survey, ground: s.ground, inside: true })) : [];
    const hit = [...samples, ...inner].filter((s) => s.raised > settings.bury_m);
    if (hit.length < 2) continue;
    const peak = hit.reduce((best, s) => (s.raised > best.raised ? s : best), hit[0]);
    const length = hit.filter((s) => !s.inside).length;
    const insideCount = hit.length - length;
    const name = b.key ?? "a building";
    const toward = Math.hypot(...peak.toward) > 0 ? peak.toward.map((v) => v / Math.hypot(...peak.toward)) : null;
    const overRoof = Number.isFinite(b.top_m) ? Math.max(...hit.map((s) => s.ground - b.top_m)) : Number.NaN;
    const roof = overRoof > settings.over_roof_m ? `; the ground so raised stands ${round3(overRoof)} m over its roof (its box ${round3(b.top_m - b.base_m)} m high)` : "";
    out.push({
      signal: 3, kind: "building_buried", osm: b.key ? [b.key] : [], at: peak.q, height_m: b.base_m, magnitude_m: peak.raised, dir: toward, measured: true,
      score: peak.raised * coverage(hit.length, 4),
      numbers: { raised_m: round3(peak.raised), along_m: length, ...(insideCount ? { inside_points: insideCount } : {}), ...(roof ? { over_roof_m: round3(overRoof) } : {}) },
      text: `the drawn ground ${length ? "beside" : "inside"} ${name} is raised ${round3(peak.raised)} m over the survey (${[length ? `over ${length} m of its walls` : null, insideCount ? `at ${insideCount} points inside it` : null].filter(Boolean).join(" and ")} past ${settings.bury_m} m)${length ? ": its wall foot buried" : ""}${roof}`,
    });
  }
  return out;
}

// The points read inside a drawn building's outline: the grid's own
// vertices at least 0.25 m from every edge of it (never a point on an edge
// or a corner, where a point-in-outline test gives no answer), with their
// drawn ground and survey; or, when it holds no such vertex, one point well
// inside it, read between vertices. [{ p, ground, survey }].
function insidePoints(b, r) {
  const edges = b.rings.map((ring) => [...ring, ring[0]]);
  const clear = (p) => edges.every((line) => distanceToLine(p, line) >= 0.25);
  const out = [];
  eachInside(r, b.rings, (k) => {
    const p = rasterPoint(r, k);
    if (!Number.isNaN(r.drawn[k]) && clear(p)) out.push({ p, ground: r.drawn[k], survey: r.survey[k] });
  });
  if (out.length === 0) {
    const p = interiorPoint(b.rings[0]);
    const ground = heightAt(r, "drawn", p);
    if (b.rings.reduce((n, ring) => n + (pointInRing(p, ring) ? 1 : 0), 0) % 2 === 1 && clear(p) && Number.isFinite(ground)) out.push({ p, ground, survey: heightAt(r, "survey", p), between: true });
  }
  return out;
}

// The points read just outside a drawn building's walls: every metre round
// each ring, 0.25 m out, with their drawn ground and survey and the way to
// the wall. [{ p, ground, survey, toward }].
function wallPoints(b, r) {
  const inside = (p) => b.rings.reduce((n, ring) => n + (pointInRing(p, ring) ? 1 : 0), 0) % 2 === 1;
  const out = [];
  for (const ring of b.rings) {
    for (const { p, dir } of samplesAlong([...ring, ring[0]], 1)) {
      const n = [-dir[1], dir[0]];
      const left = [p[0] + n[0] * 0.25, p[1] + n[1] * 0.25];
      const right = [p[0] - n[0] * 0.25, p[1] - n[1] * 0.25];
      const q = inside(left) ? right : left;
      const ground = heightAt(r, "drawn", q);
      if (Number.isFinite(ground)) out.push({ p: q, ground, survey: heightAt(r, "survey", q), toward: [p[0] - q[0], p[1] - q[1]] });
    }
  }
  return out;
}

/**
 * A drawn building that does not fit the drawn ground: the ground standing
 * more than over_roof_m over its flat roof, inside its outline
 * (insidePoints) or outside its walls (wallPoints), or reaching more than
 * cover_share of the way up its box from outside (and at least bury_m).
 * Every point the ground there lies more than bury_m over the survey is left
 * out: the ground was raised there, and building_buried reports it (beside
 * the walls, and over the roof inside), so one cause is reported once. One
 * finding per building, along at least two points: its size how far up the
 * box the ground reaches at its worst point, in metres over the box's foot
 * (over its roof when that passes the box's height, said so with the box's
 * height). Its cause is named from the numbers, both kept: the drawn ground
 * there against the survey (drawn − survey), the survey's rise across the
 * footprint and how far the box's foot lies under the survey's lowest point
 * of it: "slope" (the ground is the survey's, within ground_m, and the box
 * sits with its foot on the lowest point and a flat roof on a slope the
 * survey has), "box_sunk" (the ground is the survey's, the box's foot more
 * than ground_m under its lowest point), "ground_moved" (the ground off
 * the survey by more than ground_m, said with how much) or "unknown" (no
 * survey at the worst point). Where the foot lies against the lowest point
 * is said as it is (on it, under it, or over it: the build places the box
 * by its own sampling of the ground, not always the survey's lowest point).
 *
 * A building the build's never-buried net lifted (b.lifted: its entry in
 * todo.json buildings_lifted, buildings.mjs boxOnSlope) keeps an uphill
 * wall by the rule recorded with that lift. This is explained by the net, with the
 * net's numbers and the drawn ground's, never ranked. Ground over the roof
 * of a lifted building is still this kind's ranked fault (the net should
 * leave none), said with the lift. Every lifted building is listed, whether
 * or not the ground reaches its box's half.
 * A lifted box drawn elsewhere than the net recorded it (its foot off the
 * recorded lowest ground, or its roof off the recorded roof, past the
 * tiles' own steps) is ranked as this kind's fault (cause box_off_net),
 * both numbers said, never explained.
 * buildings: [{ key (or null), rings (plan), base_m, top_m, lifted?,
 * foot_allowance_m? (how much lower the tiles draw a wall's foot) }].
 */
export function groundOverBuildingSuspects(buildings, r, settings = SUSPECT_DEFAULTS) {
  const out = [];
  for (const b of buildings) {
    const wall = b.top_m - b.base_m;
    if (!(wall > 0)) continue;
    const inner = insidePoints(b, r);
    const walls = wallPoints(b, r);
    const raised = (s) => s.ground - s.survey > settings.bury_m;
    const overRoof = (s) => s.ground - b.top_m > settings.over_roof_m;
    const upWall = (s) => s.ground - b.base_m >= settings.bury_m && (s.ground - b.base_m) / wall > settings.cover_share;
    const counted = [
      ...inner.filter((s) => !raised(s) && overRoof(s)).map((s) => ({ ...s, where: "inside" })),
      ...walls.filter((s) => !raised(s) && (overRoof(s) || upWall(s))).map((s) => ({ ...s, where: "outside" })),
    ];
    const lift = b.lifted ?? null;
    const name = b.key ?? "a building";
    // A lifted box drawn elsewhere than the net recorded it: the lift does
    // not explain it (a measured fault, both numbers said).
    const off = lift ? offTheNet(b, lift) : null;
    if (off) {
      out.push(off);
      continue;
    }
    if (lift && counted.filter(overRoof).length < 2) {
      out.push(liftedEntry(b, walls.filter((s) => !raised(s)), lift, settings));
      continue;
    }
    if (counted.length < 2) continue;
    const peak = counted.reduce((best, s) => (s.ground > best.ground ? s : best), counted[0]);
    const reach = peak.ground - b.base_m;
    const over = peak.ground - b.top_m;
    const moved = peak.ground - peak.survey;
    const surveyed = [...inner, ...walls].map((s) => s.survey).filter(Number.isFinite);
    const rise = surveyed.length ? Math.max(...surveyed) - Math.min(...surveyed) : Number.NaN;
    // Under the survey's lowest point of its footprint: the box's foot set
    // into the ground, not on it.
    const sunk = surveyed.length ? Math.min(...surveyed) - b.base_m : Number.NaN;
    const asSurveyed = Number.isFinite(moved) && Math.abs(moved) <= settings.ground_m;
    const cause = !Number.isFinite(moved) ? "unknown" : !asSurveyed ? "ground_moved" : sunk > settings.ground_m ? "box_sunk" : "slope";
    // Where the box's foot is against the survey's lowest point of its
    // footprint (round it and inside it), said as it is.
    const foot = !Number.isFinite(sunk) ? "" : Math.abs(sunk) < 0.05 ? "its foot on the lowest point of its footprint" : sunk > 0 ? `its foot ${round3(sunk)} m under the lowest point of its footprint` : `its foot ${round3(-sunk)} m over the lowest point of its footprint`;
    const insideCount = counted.filter((s) => s.where === "inside").length;
    const outsideCount = counted.length - insideCount;
    const toward = peak.toward && Math.hypot(...peak.toward) > 0 ? peak.toward.map((v) => v / Math.hypot(...peak.toward)) : null;
    const up = over > 0 ? `${round3(reach)} m up its ${round3(wall)} m box at its worst, ${round3(over)} m over its flat roof` : `${round3(reach)} m up its ${round3(wall)} m box at its worst (${Math.round((100 * reach) / wall)} % of its wall)`;
    const where = [
      insideCount ? (inner.length === 1 && inner[0].between ? "over its roof at the one point read inside it" : `over its roof at ${insideCount} of the ${inner.length} points read inside it`) : null,
      outsideCount ? `along ${outsideCount} m of its walls outside` : null,
    ].filter(Boolean).join(" and ");
    // A lifted building with ground still over its roof: the net should
    // leave none; said with the lift (a build bug, or ground inside the
    // outline higher than its outline's).
    const lifted = lift ? `; the build's never-buried net lifted its roof ${lift.lift_m} m to ${lift.roof_m} m (todo.json buildings_lifted), and the ground still stands over it: worth a look as a fault of the build` : "";
    out.push({
      signal: 3, kind: "ground_over_building", osm: b.key ? [b.key] : [], at: peak.p, height_m: peak.ground, magnitude_m: reach, dir: toward, measured: true,
      score: reach * coverage(counted.length, 4),
      numbers: {
        reach_m: round3(reach), box_m: round3(wall), ...(over > 0 ? { over_roof_m: round3(over) } : {}), share: round3(reach / wall), base_m: round3(b.base_m), top_m: round3(b.top_m),
        ground_minus_survey_m: Number.isFinite(moved) ? round3(moved) : null, footprint_rise_m: Number.isFinite(rise) ? round3(rise) : null,
        foot_under_ground_m: Number.isFinite(sunk) ? round3(sunk) : null, cause, inside_points: insideCount, along_m: outsideCount,
        ...(lift ? { lifted: liftNumbers(lift) } : {}),
      },
      text: (cause === "slope"
        ? `${name} does not fit its slope: the ground there is the survey's (drawn ${round3(moved)} m off it) and the survey rises ${round3(rise)} m across its footprint; the box, ${foot} and its roof flat, has the ground ${up} (${where}): the cause is how the box is placed, not the ground`
        : cause === "box_sunk"
          ? `${name}'s box is set into the ground: its foot lies ${round3(sunk)} m under the lowest point of its footprint in the survey (the ground there the survey's, drawn ${round3(moved)} m off it; the survey rises ${round3(rise)} m across the footprint), and the ground ${up} (${where}): the cause is the box's foot, not the ground`
          : cause === "unknown"
            ? `the ground at ${name} reaches ${up} (${where}); the survey has no data at that point, so whether the ground or the box is the cause is not known`
            : `the ground at ${name} lies ${round3(Math.abs(moved))} m ${moved > 0 ? "over" : "under"} the survey and reaches ${up} (${where}; the survey rises ${Number.isFinite(rise) ? `${round3(rise)} m` : "an unknown height"} across its footprint${foot ? `, ${foot}` : ""}): the ground as drawn, not only the box`) + lifted,
    });
  }
  return out;
}

// How far a drawn foot may lie off the net's (millimetres, as tiles store
// it) and a drawn roof (the tiles store heights in decimetres: half a step,
// and a little).
export const LIFT_FOOT_M = 0.005;
export const LIFT_ROOF_M = 0.051;

// A lifted box against the box the net recorded: its foot at the lowest
// outline ground (less the tile's own drawing allowance, b.foot_allowance_m:
// tiles draw walls that much lower), its roof at the lifted roof. A ranked
// ground_over_building finding naming both numbers when either is off, or
// null.
function offTheNet(b, lift) {
  const foot = b.base_m + (b.foot_allowance_m ?? 0);
  const [footOff, roofOff] = [foot - lift.lowest_ground_m, b.top_m - lift.roof_m];
  if (Math.abs(footOff) <= LIFT_FOOT_M && Math.abs(roofOff) <= LIFT_ROOF_M) return null;
  const size = Math.max(Math.abs(footOff), Math.abs(roofOff));
  const said = (off, what) => (Math.abs(off) <= (what === "foot" ? LIFT_FOOT_M : LIFT_ROOF_M) ? `its ${what} where the net put it` : `its ${what} drawn at ${round3(what === "foot" ? foot : b.top_m)} m, ${round3(Math.abs(off))} m ${off > 0 ? "over" : "under"} the net's ${round3(what === "foot" ? lift.lowest_ground_m : lift.roof_m)} m`);
  return {
    signal: 3, kind: "ground_over_building", osm: b.key ? [b.key] : [], at: centroidOf(b.rings[0]), height_m: b.top_m, magnitude_m: size, dir: null, measured: true, score: size,
    numbers: { cause: "box_off_net", drawn_foot_m: round3(foot), net_foot_m: lift.lowest_ground_m, drawn_roof_m: round3(b.top_m), net_roof_m: lift.roof_m, foot_off_m: round3(footOff), roof_off_m: round3(roofOff), lifted: liftNumbers(lift) },
    text: `${b.key} is drawn off the box the build's never-buried net recorded for it (todo.json buildings_lifted): ${said(footOff, "foot")}; ${said(roofOff, "roof")}: the lift does not explain it`,
  };
}

// A lift's numbers as the finder lists them (todo.json buildings_lifted).
const liftNumbers = (lift) => ({
  class: lift.class, ...(lift.commercial_wall_m == null ? {} : { commercial_wall_m: lift.commercial_wall_m }), given_height_m: lift.height_m, height_rule: lift.height_rule, tagged: lift.tagged, lowest_ground_m: lift.lowest_ground_m, highest_ground_m: lift.highest_ground_m,
  given_roof_m: lift.given_roof_m, roof_m: lift.roof_m, lift_m: lift.lift_m,
});

// A building the never-buried net lifted, as an explained entry: how far up
// its box the drawn ground reaches at its worst wall point (0.25 m out, the
// ground not raised over the survey: building_buried's otherwise), or, with
// no drawn ground read round it, the build's own outline numbers; the lift
// with them, and the build's sentence.
function liftedEntry(b, walls, lift, settings) {
  const wall = b.top_m - b.base_m;
  const peak = walls.length ? walls.reduce((best, s) => (s.ground > best.ground ? s : best), walls[0]) : null;
  const reach = peak ? peak.ground - b.base_m : lift.rise_m;
  const toward = peak && Math.hypot(...peak.toward) > 0 ? peak.toward.map((v) => v / Math.hypot(...peak.toward)) : null;
  const count = walls.filter((s) => s.ground - b.base_m >= settings.bury_m && (s.ground - b.base_m) / wall > settings.cover_share).length;
  const drawn = peak
    ? `the drawn ground reaches ${round3(reach)} m up its ${round3(wall)} m box at its worst (${Math.round((100 * reach) / wall)} % of its wall; more than ${Math.round(100 * settings.cover_share)} % along ${count} m of its walls)`
    : `no drawn ground read round it; by the build's numbers the ground rises ${lift.rise_m} m up its ${round3(wall)} m box`;
  return {
    signal: 3, kind: "ground_over_building", osm: b.key ? [b.key] : [], at: peak ? peak.p : centroidOf(b.rings[0]), height_m: peak ? peak.ground : b.base_m + lift.rise_m, magnitude_m: reach, dir: toward, measured: true,
    score: reach * coverage(Math.max(count, 1), 4),
    explained_by: { kind: "net", id: `buildings_lifted:${b.key}`, text: `the build's never-buried net, which lifted ${b.key}'s roof ${lift.lift_m} m (the build's list: todo.json buildings_lifted; in a world tree, the open.json of each cell it touches)` },
    numbers: { reach_m: round3(reach), box_m: round3(wall), share: round3(reach / wall), base_m: round3(b.base_m), top_m: round3(b.top_m), along_m: count, lifted: liftNumbers(lift) },
    text: `${b.key} stands on a slope, its roof lifted by the build's never-buried net so that it is not buried: ${drawn}, as the net leaves it (${lift.commercial_wall_m == null ? "an uphill wall of half its given height, or up to the top the laser saw" : `a ${lift.commercial_wall_m} m uphill commercial wall`}): explained by the net, not a fault of the box's placement. The build's list says: ${lift.text}`,
  };
}

// The middle of a ring's points (a look-at point when no ground was read).
const centroidOf = (ring) => [ring.reduce((s, p) => s + p[0], 0) / ring.length, ring.reduce((s, p) => s + p[1], 0) / ring.length];

// --- Decks over the ground: where the survey is less sure ------------------

// The kinds whose size is read against the survey at their own point
// (docs/SUSPECTS.md, Less sure under a deck): only these are marked.
export const DECK_KINDS = Object.freeze(["ground_off_survey", "ground_step", "building_buried"]);

// A layer tag's levels ("1", "-1", "1;2": every number in it).
const layersOf = (v) => (v == null ? [] : String(v).split(";").map((x) => Number(x.trim())).filter(Number.isFinite));

/**
 * The decks the map has over the ground: every way or area tagged bridge
 * (not "no") or man_made=bridge, and every road, path, railway or road area
 * (highway, railway, area:highway) on a layer above 0 (any of a "1;2"
 * tag's levels). Not a building, a tower, a generator or anything else on
 * a layer: their layer orders them over what they stand on; they carry
 * nothing over the ground the survey could have missed. A layer below 0 (a
 * tunnel) is no deck. features: the map's (plan); widthOf(feature): a way's
 * drawn width, or 0 for a way the build draws no width for (its centre line
 * is then the deck's edge). Returns [{ key, lines (plan polylines: a way, an
 * area's rings), area (an area's polygons, plan, or null), half_m }].
 */
export function mappedDecks(features, widthOf = () => 0) {
  const out = [];
  for (const f of features) {
    const t = f.tags;
    if (f.point) continue;
    const carries = t.highway != null || t.railway != null || t["area:highway"] != null;
    const deck = (t.bridge != null && t.bridge !== "no") || t.man_made === "bridge" || (carries && layersOf(t.layer).some((v) => v > 0));
    if (!deck) continue;
    const rings = f.area ? f.area.flat() : [];
    const lines = f.line ? [f.line] : rings.map((ring) => [...ring, ring[0]]);
    if (!lines.length) continue;
    out.push({ key: f.source_key, lines, area: f.area ?? null, half_m: f.area ? 0 : widthOf(f) / 2 });
  }
  return out;
}

/**
 * Marks each raw finding of a DECK_KINDS kind whose point lies under a
 * mapped deck (inside its outline, not in a hole of it) or within
 * deck_near_m of its edge: less_sure: { deck (its map object), distance_m
 * (0 under it) }. A mark, not a demotion: its numbers, class and rank are
 * unchanged (ranked by size with every other finding of its family, in the
 * same lists and the top list), never dropped, never explained; only said.
 */
export function markLessSure(raws, decks, settings = SUSPECT_DEFAULTS) {
  const reach = settings.deck_near_m;
  const boxes = decks.map((d) => {
    const pts = d.lines.flat();
    const grow = reach + d.half_m;
    return [Math.min(...pts.map((p) => p[0])) - grow, Math.min(...pts.map((p) => p[1])) - grow, Math.max(...pts.map((p) => p[0])) + grow, Math.max(...pts.map((p) => p[1])) + grow];
  });
  return raws.map((raw) => {
    if (!DECK_KINDS.includes(raw.kind)) return raw;
    let best = null;
    decks.forEach((d, k) => {
      const [x0, y0, x1, y1] = boxes[k];
      if (raw.at[0] < x0 || raw.at[0] > x1 || raw.at[1] < y0 || raw.at[1] > y1) return;
      const under = d.area != null && pointInMultiPolygon(raw.at, d.area);
      const distance = under ? 0 : Math.max(0, Math.min(...d.lines.map((line) => distanceToLine(raw.at, line))) - d.half_m);
      if (distance <= reach && (!best || distance < best.distance_m || (distance === best.distance_m && d.key < best.deck))) best = { deck: d.key, distance_m: round3(distance) };
    });
    if (!best) return raw;
    return { ...raw, less_sure: best, text: `${raw.text}; survey less sure here: ${best.distance_m === 0 ? "under" : `${best.distance_m} m beside`} a mapped deck (${best.deck}): the survey may have measured the deck or been filled in under it` };
  });
}

// --- Fences and walls: gaps --------------------------------------------------

// The barrier classes that enclose (a fence, a wall, a hedge): their ends
// are asked about. A retaining wall holds up a bank and a guard rail lines
// a road: open lines by design, never asked about (they are targets only).
export const ENCLOSING_BARRIERS = Object.freeze(["fence", "wall", "hedge"]);
const TOUCH_M = 0.05;

/**
 * Fences, walls and hedges whose ends nearly but not quite close, in the
 * map data itself: an end (not touching any barrier or building) that
 * stops gap_min_m to gap_max_m short of its own other end (a loop with a
 * gap; the line at least four times as long as the gap), of another
 * barrier's free end, or of another barrier or a building's outline it
 * heads for (the nearest point of it within 45° of the way the end runs).
 * A gap a mapped gate or entrance lies in (within its half width and
 * 0.5 m), or a road, path or steps cross or reach (within its half width),
 * is not a finding: it is counted, by why. A barrier whose ends lead to
 * nothing within gap_max_m is an open line by design: nothing to ask.
 * barriers: [{ key, line (plan), barrier_class }] (every barrier line the
 * map draws); buildings: [{ key, rings }]; openings: [{ point, width_m }];
 * ways: [{ line, width_m }] (roads, paths, steps). Returns { raws (each a
 * flag: its gap length measured, whether it is a fault not known; never
 * ranked among measured findings), not_flagged: [{ key, gap_m, why }] }.
 */
export function barrierGapSuspects(barriers, { buildings = [], openings = [], ways = [] } = {}, settings = SUSPECT_DEFAULTS) {
  const same = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1]) <= 1e-6;
  const lines = barriers.filter((b) => b.line?.length >= 2);
  const outlines = buildings.flatMap((b) => b.rings.map((ring) => ({ key: b.key, line: [...ring, ring[0]] })));
  const boxOf = (line, grow = 0) => [Math.min(...line.map((p) => p[0])) - grow, Math.min(...line.map((p) => p[1])) - grow, Math.max(...line.map((p) => p[0])) + grow, Math.max(...line.map((p) => p[1])) + grow];
  const near = (box, p, d) => p[0] >= box[0] - d && p[0] <= box[2] + d && p[1] >= box[1] - d && p[1] <= box[3] + d;
  const barrierBoxes = lines.map((b) => boxOf(b.line));
  const outlineBoxes = outlines.map((o) => boxOf(o.line));
  // Every free end: its point, the way it runs (outward), its line.
  const ends = [];
  lines.forEach((b, k) => {
    if (same(b.line[0], b.line.at(-1))) return;
    for (const first of [true, false]) {
      const p = first ? b.line[0] : b.line.at(-1);
      const q = first ? b.line[1] : b.line.at(-2);
      const length = Math.hypot(p[0] - q[0], p[1] - q[1]);
      if (length === 0) continue;
      // The rest of its own line, less the segment it ends on.
      const rest = first ? b.line.slice(1) : b.line.slice(0, -1);
      const touches = lines.some((o, m) => near(barrierBoxes[m], p, TOUCH_M) && distanceToLine(p, m === k ? rest : o.line) <= TOUCH_M && (m !== k || rest.length >= 2))
        || outlines.some((o, m) => near(outlineBoxes[m], p, TOUCH_M) && distanceToLine(p, o.line) <= TOUCH_M);
      ends.push({ index: k, b, p, dir: [(p[0] - q[0]) / length, (p[1] - q[1]) / length], rest, free: !touches, enclosing: ENCLOSING_BARRIERS.includes(b.barrier_class) });
    }
  });
  const free = ends.filter((e) => e.free);
  const raws = [];
  const notFlagged = [];
  const pairsDone = new Set();
  for (const e of free) {
    if (!e.enclosing) continue;
    let best = null;
    const consider = (target) => {
      if (target.gap < settings.gap_min_m || target.gap > settings.gap_max_m) return;
      if (!best || target.gap < best.gap) best = target;
    };
    // Another free end (its own other end: a loop with a gap).
    for (const f of free) {
      if (f === e) continue;
      const gap = Math.hypot(f.p[0] - e.p[0], f.p[1] - e.p[1]);
      if (f.b === e.b && lineLength(e.b.line) < 4 * gap) continue;
      consider({ gap, to: f.p, what: f.b === e.b ? "its own other end (a loop left open)" : `the end of the ${f.b.barrier_class.replace("_", " ")} ${f.b.key}`, key: f.b.key, end: f });
    }
    // A barrier or a building's outline it heads for.
    const heads = (line) => {
      let [d, at] = [Infinity, null];
      for (let s = 1; s < line.length; s += 1) {
        const [a, c] = [line[s - 1], line[s]];
        const l2 = (c[0] - a[0]) ** 2 + (c[1] - a[1]) ** 2;
        const t = l2 === 0 ? 0 : Math.max(0, Math.min(1, ((e.p[0] - a[0]) * (c[0] - a[0]) + (e.p[1] - a[1]) * (c[1] - a[1])) / l2));
        const p = [a[0] + t * (c[0] - a[0]), a[1] + t * (c[1] - a[1])];
        const dist = Math.hypot(p[0] - e.p[0], p[1] - e.p[1]);
        if (dist < d) [d, at] = [dist, p];
      }
      if (!at || d === 0) return null;
      const cos = ((at[0] - e.p[0]) * e.dir[0] + (at[1] - e.p[1]) * e.dir[1]) / d;
      return cos >= Math.SQRT1_2 ? { gap: d, to: at } : null;
    };
    lines.forEach((o, m) => {
      if (!near(barrierBoxes[m], e.p, settings.gap_max_m)) return;
      const line = m === e.index ? e.rest : o.line;
      if (line.length < 2) return;
      const hit = heads(line);
      if (hit) consider({ ...hit, what: m === e.index ? "its own line" : `the ${o.barrier_class.replace("_", " ")} ${o.key}`, key: o.key });
    });
    outlines.forEach((o, m) => {
      if (!near(outlineBoxes[m], e.p, settings.gap_max_m)) return;
      const hit = heads(o.line);
      if (hit) consider({ ...hit, what: `the building ${o.key}`, key: o.key });
    });
    if (!best) continue;
    // An end-to-end gap is one finding, not two.
    if (best.end) {
      const pair = [`${e.b.key}:${e.p.join(",")}`, `${best.end.b.key}:${best.end.p.join(",")}`].sort().join("|");
      if (pairsDone.has(pair)) continue;
      pairsDone.add(pair);
    }
    const seg = [e.p, best.to];
    const along = samplesAlong(seg, 0.25).map((s) => s.p);
    const gate = openings.find((o) => distanceToLine(o.point, seg) <= o.width_m / 2 + 0.5);
    const crossing = gate ? null : ways.find((w) => along.some((p) => distanceToLine(p, w.line) <= w.width_m / 2) || lineCrossings(seg, w.line).length > 0);
    if (gate || crossing) {
      notFlagged.push({ key: e.b.key, gap_m: round3(best.gap), why: gate ? "a mapped gate or entrance in the gap" : "a road, path or steps crossing the gap" });
      continue;
    }
    const mid = [(e.p[0] + best.to[0]) / 2, (e.p[1] + best.to[1]) / 2];
    const cls = e.b.barrier_class.replace("_", " ");
    raws.push({
      signal: 2, kind: "barrier_gap", tag: `barrier=${e.b.barrier_class}`, osm: [...new Set([e.b.key, best.key])], at: mid, height_m: Number.NaN, magnitude_m: best.gap, measured: false, flag: true, dir: e.dir,
      score: best.gap,
      numbers: { gap_m: round3(best.gap), to: best.what, end: [round3(e.p[0]), round3(-e.p[1])] },
      text: `the map's ${cls} ${e.b.key} ends ${round3(best.gap)} m short of ${best.what}, with no mapped gate there and no road or path crossing the gap: worth a look. The gap is in the map data itself (the map's line ends there; a gap the build cuts is listed apart, as barrier_cut); whether it is a fault is not known: a ${cls} along a cliff or a bank may be left open by design`,
    });
  }
  return { raws, not_flagged: notFlagged };
}

// How far clear of a barrier a way must run, past its own half width, to
// count as on one side of it; within this of it, the way is on it.
const CLEAR_M = 0.5;
// How far a way meeting a barrier is followed (along the ways joined to
// it) to find which side it comes out on, before it is left undecided.
const FOLLOW_M = 100;

// A polyline's own frame: project(p) → { d (distance), s (metres along it
// to the nearest point), side (+1 left of its direction, −1 right) }.
function lineFrame(line) {
  const at = [0];
  for (let e = 1; e < line.length; e += 1) at.push(at[e - 1] + Math.hypot(line[e][0] - line[e - 1][0], line[e][1] - line[e - 1][1]));
  return (p) => {
    let best = null;
    for (let e = 1; e < line.length; e += 1) {
      const [a, b] = [line[e - 1], line[e]];
      const l2 = (b[0] - a[0]) ** 2 + (b[1] - a[1]) ** 2;
      const t = l2 === 0 ? 0 : Math.max(0, Math.min(1, ((p[0] - a[0]) * (b[0] - a[0]) + (p[1] - a[1]) * (b[1] - a[1])) / l2));
      const d = Math.hypot(p[0] - a[0] - t * (b[0] - a[0]), p[1] - a[1] - t * (b[1] - a[1]));
      if (!best || d < best.d) best = { d, s: at[e - 1] + t * Math.sqrt(l2), side: Math.sign((b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0])) };
    }
    return best;
  };
}

// The stretch of a polyline from s0 to s1 metres along it.
function subLine(line, s0, s1) {
  const out = [];
  let along = 0;
  for (let e = 1; e < line.length; e += 1) {
    const [a, b] = [line[e - 1], line[e]];
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const point = (s) => (l === 0 ? a : [a[0] + ((b[0] - a[0]) * (s - along)) / l, a[1] + ((b[1] - a[1]) * (s - along)) / l]);
    if (along + l >= s0 && along <= s1) {
      if (!out.length) out.push(point(Math.max(s0, along)));
      out.push(point(Math.min(s1, along + l)));
    }
    along += l;
  }
  return out;
}

/**
 * What a way meeting a barrier in one of the build's openings does there
 * (points: where it meets it, plan; half: its half width). Follows it back
 * from the first point and on from the last, along the ways joined to it
 * (connected(p): [{ line, src }], every way with a node at p, its line from
 * that node on, src the way's own line as given for `way`), up to FOLLOW_M,
 * until it runs clear of the barrier (farther than half and CLEAR_M);
 * between the points its own line is read too. Returns { kind, ... }:
 * - "through": it runs clear on both sides of the barrier somewhere there
 *   (a true crossing, at any angle; in through one gate and out through
 *   another counts, as it is clear on the far side between them);
 * - "along": it lies on the barrier (within half and CLEAR_M) along a
 *   continuous stretch of it at least max(3 m, twice its width) long;
 *   overlap: that stretch of the barrier, overlap_m its length;
 * - "gate": it ends on the barrier at a mapped gate or entrance (gateAt(p));
 * - "continues": it ends on the barrier where another way goes on, or a
 *   drawn area lies just beyond it (beyondAt(p, dir));
 * - "dead_end": it ends on or just short of the barrier, no gate, nothing
 *   beyond; end: that point;
 * - "touches": it meets the barrier and leaves on the side it came from,
 *   not lying along it;
 * - "undecided": followed FOLLOW_M without coming clear of it.
 */
export function openingWay(barrier, way, points, half, { connected = () => [], gateAt = () => false, beyondAt = () => false, widthM = 2 * half } = {}) {
  const frame = lineFrame(barrier);
  const own = samplesAlong(way, 0.25);
  if (own.length < 2 || points.length === 0) return { kind: "undecided" };
  const near = (p) => frame(p).d <= half + CLEAR_M;
  const nearestK = (p) => own.reduce((best, x, k) => (Math.hypot(x.p[0] - p[0], x.p[1] - p[1]) < Math.hypot(own[best].p[0] - p[0], own[best].p[1] - p[1]) ? k : best), 0);
  const ks = points.map(nearestK);
  const [first, last] = [Math.min(...ks), Math.max(...ks)];
  // A walk from sample k by step: the side it comes clear on, or where it
  // ends still on the barrier (end, its way's last direction), or "far".
  const walk = (samples, k, step, line, src, gone) => {
    for (; k >= 0 && k < samples.length; k += step) {
      const x = frame(samples[k].p);
      if (x.d > half + CLEAR_M) return [{ side: x.side }];
      gone += 0.25;
      if (gone > FOLLOW_M) return [{ far: true }];
    }
    const end = step > 0 ? line.at(-1) : line[0];
    const before = step > 0 ? line.at(-2) : line[1];
    const nexts = connected(end).filter((n) => n.src !== src && n.line.length >= 2);
    const length = Math.hypot(end[0] - before[0], end[1] - before[1]) || 1;
    if (!nexts.length) return [{ end, dir: [(end[0] - before[0]) / length, (end[1] - before[1]) / length] }];
    return nexts.flatMap((n) => walk(samplesAlong(n.line, 0.25), 0, 1, n.line, n.src, gone));
  };
  const back = walk(own, first, -1, way, way, 0);
  const on = walk(own, last, 1, way, way, 0);
  const between = own.slice(first, last + 1).map((x) => frame(x.p)).filter((x) => x.d > half + CLEAR_M).map((x) => ({ side: x.side }));
  const sides = new Set([...back, ...on, ...between].filter((r) => r.side).map((r) => r.side));
  if (sides.has(1) && sides.has(-1)) return { kind: "through" };
  // Lying on it: the longest continuous run of its own samples on the
  // barrier, as metres along the barrier.
  let best = null;
  let run = null;
  for (const x of own) {
    const f = frame(x.p);
    if (f.d <= half + CLEAR_M) {
      run = run ? { s0: Math.min(run.s0, f.s), s1: Math.max(run.s1, f.s) } : { s0: f.s, s1: f.s };
      if (!best || run.s1 - run.s0 > best.s1 - best.s0) best = run;
    } else run = null;
  }
  const least = Math.max(3, 2 * widthM);
  if (best && best.s1 - best.s0 >= least) return { kind: "along", overlap: subLine(barrier, best.s0, best.s1), overlap_m: best.s1 - best.s0 };
  const ends = [...back, ...on].filter((r) => r.end && near(r.end));
  if (ends.length) {
    const e = ends[0];
    if (ends.some((r) => gateAt(r.end))) return { kind: "gate" };
    if (ends.some((r) => beyondAt(r.end, r.dir))) return { kind: "continues" };
    return { kind: "dead_end", end: e.end };
  }
  if ([...back, ...on].some((r) => r.far)) return { kind: "undecided" };
  return { kind: "touches" };
}

/**
 * The barriers the build opens where it should not, by outcome: what the
 * tiles draw against what the map has. expected: [{ key, barrier_class,
 * lines (plan: the map's line less every opening the build cuts, for a
 * gate on it or a road, path or steps meeting it, cut to the place's
 * outline), openings (each stretch the build cuts for ways meeting it: {
 * line (plan, cut to the place), through (the build's gaps for the ways
 * among them that go through: polygons, not counted), ways: [{ key,
 * width_m, angles_deg, kind (openingWay's), overlap, overlap_m }] }) }];
 * drawn: the drawn barriers' plan segments [[a, b]]; built(p): whether the
 * build built the ground there (a level-0 tile holds p); pieceAt(p): the
 * declaration of a piece whose footprint holds p or null. Sampled every
 * 0.25 m, a sample farther than 0.1 m from every drawn barrier is not
 * drawn. Measured faults (barrier_cut), at least cut_min_m: a run of the
 * expected lines not drawn (no gate, no way meeting it there: all of it);
 * and, for a way lying along the barrier ("along"), the metres of the
 * opening not drawn over the stretch it lies along (outside the gaps of
 * ways that go through). Flags (worth a look, not faults): a way ending on
 * the barrier with no gate and nothing beyond ("dead_end",
 * barrier_opened_for_dead_end), and an opening only for ways that go
 * through, longer than their widths by more than wide_opening_m
 * (barrier_wide_opening). Every other way is not reported. Inside a
 * piece's footprint, a cut is explained by the piece.
 */
export function barrierCutSuspects(expected, drawn, { built = () => true, pieceAt = () => null } = {}, settings = SUSPECT_DEFAULTS) {
  const CELL = 5;
  const buckets = new Map();
  for (const seg of drawn) {
    const [a, b] = seg;
    for (let i = Math.floor((Math.min(a[0], b[0]) - 0.1) / CELL); i <= Math.floor((Math.max(a[0], b[0]) + 0.1) / CELL); i += 1) {
      for (let j = Math.floor((Math.min(a[1], b[1]) - 0.1) / CELL); j <= Math.floor((Math.max(a[1], b[1]) + 0.1) / CELL); j += 1) {
        if (!buckets.has(`${i},${j}`)) buckets.set(`${i},${j}`, []);
        buckets.get(`${i},${j}`).push(seg);
      }
    }
  }
  const covered = (p) => (buckets.get(`${Math.floor(p[0] / CELL)},${Math.floor(p[1] / CELL)}`) ?? []).some((seg) => distanceToLine(p, seg) <= 0.1);
  const out = [];
  const finding = (e, at, dir, size, numbers, text) => {
    const piece = pieceAt(at);
    out.push({
      signal: 3, kind: "barrier_cut", tag: `barrier=${e.barrier_class}`, osm: [e.key, ...(numbers.ways ?? []).map((w) => w.key)], at, height_m: Number.NaN, magnitude_m: size, measured: true, dir,
      score: size, numbers,
      ...(piece ? { explained_by: { kind: piece.kind, id: piece.id, text: piece.text } } : {}),
      text: `${text}${piece ? `; inside ${piece.text}, which replaces what stands there` : ""}`,
    });
  };
  const flag = (e, kind, at, dir, size, numbers, text) => out.push({ signal: 3, kind, tag: `barrier=${e.barrier_class}`, osm: [e.key, ...(numbers.ways ?? []).map((w) => w.key)], at, height_m: Number.NaN, magnitude_m: size, measured: false, flag: true, dir, score: size, numbers, text });
  const brief = (w) => ({ key: w.key, width_m: round3(w.width_m), angles_deg: w.angles_deg.map(round3), kind: w.kind, ...(w.overlap_m != null ? { along_m: round3(w.overlap_m) } : {}) });
  for (const e of expected) {
    const cls = e.barrier_class.replace("_", " ");
    for (const line of e.lines) {
      const along = samplesAlong(line, 0.25);
      const missing = along.map(({ p }) => built(p) && !covered(p));
      for (const [a, b] of runs(along.length, (k) => missing[k])) {
        const length = along[b].s - along[a].s + 0.25;
        if (length < settings.cut_min_m) continue;
        const mid = along[Math.floor((a + b) / 2)];
        finding(e, mid.p, mid.dir, length, { missing_m: round3(length), from: [round3(along[a].p[0]), round3(-along[a].p[1])], to: [round3(along[b].p[0]), round3(-along[b].p[1])] },
          `the map's ${cls} ${e.key} runs here, and the build draws none of it for ${round3(length)} m, where no gate is mapped and no road, path or steps meet it: a gap the build introduced`);
      }
    }
    for (const o of e.openings ?? []) {
      const samples = samplesAlong(o.line, 0.25);
      if (!samples.length) continue;
      const each = lineLength(o.line) / samples.length;
      const notDrawn = samples.filter(({ p }) => built(p) && !covered(p));
      const opened = notDrawn.length * each;
      const mid = samples[Math.floor(samples.length / 2)];
      const crossing = o.ways.filter((w) => w.kind === "through");
      for (const w of o.ways.filter((x) => x.kind === "along")) {
        const over = notDrawn.filter(({ p }) => distanceToLine(p, w.overlap) <= 0.05 && !o.through.some((polygon) => pointInRing(p, polygon[0])));
        const size = over.length * each;
        if (!(size >= settings.cut_min_m)) continue;
        const at = over[Math.floor(over.length / 2)];
        finding(e, at.p, at.dir, size, { along_m: round3(w.overlap_m), opened_m: round3(size), ways: [brief(w)] },
          `a way runs along the map's ${cls} ${e.key} for ${round3(w.overlap_m)} m and the build opened ${round3(size)} m of it: ${w.key} (${round3(w.width_m)} m wide)${crossing.length ? `; the openings of ${crossing.map((x) => x.key).join(" and ")}, which go${crossing.length === 1 ? "es" : ""} through it here, not counted` : ""}`);
      }
      for (const w of o.ways.filter((x) => x.kind === "dead_end")) {
        if (!(opened > 0)) continue;
        flag(e, "barrier_opened_for_dead_end", w.end, mid.dir, opened, { opened_m: round3(opened), ways: [brief(w)] },
          `${w.key} (${round3(w.width_m)} m wide) ends on or just short of the map's ${cls} ${e.key}, with no gate mapped there and no way or drawn area going on beyond it, and the build opened ${round3(opened)} m of the ${cls} for it: worth a look; whether that is wrong is not known`);
      }
      if (o.ways.length && o.ways.every((w) => w.kind === "through") && opened - crossing.reduce((sum, w) => sum + w.width_m, 0) > settings.wide_opening_m) {
        flag(e, "barrier_wide_opening", mid.p, mid.dir, opened, { opened_m: round3(opened), ways: crossing.map(brief) },
          `the build opened ${round3(opened)} m of the map's ${cls} ${e.key} for ${crossing.map((w) => `${w.key} (${round3(w.width_m)} m wide, meeting it at ${w.angles_deg.map((a) => `${round3(a)}°`).join(", ")})`).join(" and ")}, which go${crossing.length === 1 ? "es" : ""} through it: a true crossing, its opening its footprint on the barrier, so not a fault; worth a look for its length`);
      }
    }
  }
  return out;
}

// --- Signal 2: what the map says is special --------------------------------

// The tags that say something is not plain ground or not a plain box (key,
// a test on its value). Whether the build acts on one is not listed here:
// it is read from the build's own code, the feature drawn with and without
// the tag (drawnAs).
export const SPECIAL_TAGS = Object.freeze([
  { key: "tunnel", test: (v) => v !== "no" },
  { key: "bridge", test: (v) => v !== "no" },
  { key: "layer", test: (v) => Number.isFinite(Number(v)) && Number(v) !== 0 },
  { key: "covered", test: (v) => v !== "no" },
  { key: "embankment", test: (v) => v !== "no" },
  { key: "cutting", test: (v) => v !== "no" },
  { key: "location", test: (v) => ["underground", "underwater", "roof", "rooftop", "overground", "overhead", "bridge", "indoor"].includes(v) },
  { key: "highway", test: (v) => v === "steps" || v === "construction" },
  { key: "man_made", test: (v) => v !== "no" },
  { key: "building:part", test: (v) => v !== "no" },
  { key: "roof:shape", test: (v) => v !== "flat" },
  { key: "min_height", test: (v) => parseMetres(v) > 0 },
  { key: "building:min_level", test: (v) => parseMetres(v) > 0 },
  { key: "railway", test: (v) => !["abandoned", "razed", "dismantled", "proposed", "no"].includes(v) },
  { key: "natural", test: (v) => v === "cliff" },
]);

/**
 * What the slice build draws for a feature (slice-draws.mjs with
 * classify.mjs), as a comparable text: what kind, its class or material,
 * its width, its height (a building's from its tags, a barrier's).
 */
export function drawnAs(feature, structures) {
  const classified = classify(feature);
  const draws = sliceDraws(feature, classified, structures);
  return JSON.stringify({
    draws,
    class: classified?.road_class ?? classified?.material ?? classified?.barrier_class ?? null,
    width: draws ? classified?.width_m ?? null : null,
    height: draws === "building" ? buildingHeight(feature.tags).height_m : draws === "barrier" ? classified.height_m : null,
  });
}

const without = (feature, key) => {
  const { [key]: _, ...tags } = feature.tags;
  return { ...feature, tags };
};

/**
 * Each feature's special tags (SPECIAL_TAGS) the build does not draw:
 * [{ feature, key, value, group, why }]. why: "structure" (the build
 * leaves a gap where it runs: a bridge, a tunnel, a deck, an approach or a
 * parapet, structures.mjs), "not drawn" (drawn the same with the tag as
 * without it). A tag that changes what is drawn (a building's height, a
 * road made a gap) is acted on: not listed here.
 */
export function unactedTags(features, structures) {
  const out = [];
  for (const f of features) {
    const structure = structures.ways.get(f.source_key) ?? (structures.walls.has(f.source_key) ? "parapet" : null);
    const special = SPECIAL_TAGS.filter(({ key, test }) => f.tags[key] != null && test(String(f.tags[key])));
    if (structure) {
      const group = structure === "tunnel" ? "tunnel" : "bridge";
      out.push({ feature: f, key: structure, value: f.tags[structure] ?? structure, group, why: "structure" });
      continue;
    }
    // A man-made bridge or tunnel outline is the structure itself: its
    // other tags (its layer) are the structure's, not listed apart.
    if (f.tags.man_made === "bridge" || f.tags.man_made === "tunnel") {
      out.push({ feature: f, key: "man_made", value: f.tags.man_made, group: f.tags.man_made, why: "structure" });
      continue;
    }
    const itself = JSON.parse(drawnAs(f, structures)).draws;
    for (const { key } of special) {
      const value = String(f.tags[key]);
      if (drawnAs(f, structures) !== drawnAs(without(f, key), structures)) {
        // A way the build leaves out for its tunnel tag (a path in a
        // tunnel): a tunnel, at its mouths.
        if (key === "tunnel" && JSON.parse(drawnAs(f, structures)).draws === null) out.push({ feature: f, key, value, group: "tunnel", why: "structure" });
        continue;
      }
      // One group per tag and value, points apart from lines and areas (a
      // camera on a pole is never joined to a pier).
      const group = `${key}=${value}${f.point ? " (points)" : ""}`;
      out.push({ feature: f, key, value, group, why: "not drawn", draws: itself });
    }
  }
  return out;
}

// A feature's plan points: its line, its area's rings, its point.
const pointsOf = (f) => f.line ?? (f.area ? f.area.flatMap((polygon) => polygon.flat()) : f.point ? [f.point] : []);
const linesOf = (f) => (f.line ? [f.line] : f.area ? f.area.flatMap((polygon) => polygon.map((ring) => [...ring, ring[0]])) : f.point ? [[f.point, f.point]] : []);

// The groups of unacted tags of one group whose features come within
// `reach` metres of each other (a bridge of many ways, a flight of steps
// in several ways): [[entry]].
export function groupTouching(entries, reach = 2) {
  const parent = entries.map((_, k) => k);
  const find = (k) => (parent[k] === k ? k : (parent[k] = find(parent[k])));
  const boxes = entries.map((e) => {
    const pts = pointsOf(e.feature);
    return [Math.min(...pts.map((p) => p[0])) - reach, Math.min(...pts.map((p) => p[1])) - reach, Math.max(...pts.map((p) => p[0])) + reach, Math.max(...pts.map((p) => p[1])) + reach];
  });
  for (let a = 0; a < entries.length; a += 1) {
    for (let b = a + 1; b < entries.length; b += 1) {
      if (entries[a].group !== entries[b].group || find(a) === find(b)) continue;
      const [p, q] = [boxes[a], boxes[b]];
      if (p[2] < q[0] || q[2] < p[0] || p[3] < q[1] || q[3] < p[1]) continue;
      const near = pointsOf(entries[a].feature).some((pt) => linesOf(entries[b].feature).some((line) => distanceToLine(pt, line) <= reach))
        || pointsOf(entries[b].feature).some((pt) => linesOf(entries[a].feature).some((line) => distanceToLine(pt, line) <= reach));
      if (near) parent[find(b)] = find(a);
    }
  }
  const groups = new Map();
  entries.forEach((e, k) => {
    const root = find(k);
    if (!groups.has(root)) groups.set(root, []);
    groups.get(root).push(e);
  });
  return [...groups.values()];
}


// A point inside a plan ring, well away from its edges: its centroid when
// that lies inside, else the middle of its largest triangle (a footprint's
// corners lie on its neighbours' edges, and a point-in-ring test on an
// edge is no answer).
export function interiorPoint(ring) {
  const c = [ring.reduce((sum, p) => sum + p[0], 0) / ring.length, ring.reduce((sum, p) => sum + p[1], 0) / ring.length];
  if (pointInRing(c, ring) && distanceToLine(c, [...ring, ring[0]]) > 0.05) return c;
  const T = earcut(ring.flat());
  let best = null;
  for (let t = 0; t < T.length; t += 3) {
    const [a, b, d] = [T[t], T[t + 1], T[t + 2]].map((k) => ring[k]);
    const area = Math.abs((b[0] - a[0]) * (d[1] - a[1]) - (d[0] - a[0]) * (b[1] - a[1])) / 2;
    if (!best || area > best.area) best = { area, p: [(a[0] + b[0] + d[0]) / 3, (a[1] + b[1] + d[1]) / 3] };
  }
  return best?.p ?? c;
}

/**
 * Signal 2's suspects from unactedTags' groups. ctx: { raster, roadNodes
 * (a Set of "east,north" of the drawn ground roads' nodes), buildingAt(p)
 * (the drawn building whose footprint holds p: { key, top_m, base_m } or
 * null) }. The size of each is measured where it can be, from the drawn
 * ground, for every member of a group (its own number listed; the group
 * led by its worst):
 * - a bridge: the clearance its deck would have, from the drawn ground at
 *   its ends where they meet a ground road to the lowest drawn ground
 *   under it (an estimate: no deck height is mapped);
 * - a tunnel: at each mouth (an end on a ground road), the drawn ground
 *   10 m inside over the mouth's: the face the opening is missing from;
 * - steps: the drawn rise from one end to the other;
 * - a way on another layer: how far the drawn way sags under the straight
 *   line between its ends, or bulges over it, said as a hint in its text;
 *   its size is not measured (nominal);
 * - a building part, a tower and the like: its top (min_height + height,
 *   else levels at 3 m) against the drawn box round its inside, or its
 *   whole top when nothing is drawn round it; a roof shape: roof:height;
 *   min_height: itself.
 * An object drawn all the same (a box, a road, an area) whose tag only
 * says more of its shape gets a nominal 0.5 (a detail of what is drawn).
 * Otherwise a nominal 0.5 m (0.2 for a point). A nominal size is said to be
 * a guess (measured: false) and is never ranked among measured ones.
 */
export function tagSuspects(groups, { raster, roadNodes = new Set(), buildingAt = () => null }) {
  const out = [];
  const drawn = (p) => heightAt(raster, "drawn", p);
  for (const group of groups) {
    const first = group[0];
    const keys = [...new Set(group.map((e) => e.feature.source_key))];
    const lines = group.flatMap((e) => linesOf(e.feature));
    const points = group.flatMap((e) => pointsOf(e.feature));
    const middle = points[Math.floor(points.length / 2)];
    const tagText = first.why === "structure" ? first.group : `${first.key}=${first.value}`;
    const many = keys.length > 1 ? ` (${keys.length} map objects joined: ${keys.slice(0, 4).join(", ")}${keys.length > 4 ? ", …" : ""})` : "";
    const point = group.every((e) => e.feature.point);
    let entry = null;
    if (first.group === "bridge") {
      const ends = points.filter((p) => roadNodes.has(`${p[0]},${p[1]}`)).map(drawn).filter(Number.isFinite);
      let [low, at] = [Infinity, middle];
      for (const line of lines) for (const { p } of samplesAlong(line, 2)) {
        const h = drawn(p);
        if (h < low) [low, at] = [h, p];
      }
      const deck = ends.length ? ends.reduce((a, b) => a + b, 0) / ends.length : Number.NaN;
      const clearance = Number.isFinite(deck) && Number.isFinite(low) ? Math.max(0, deck - low) : null;
      entry = {
        kind: "structure_not_drawn", tag: "bridge", at, magnitude_m: clearance ?? 0.5, measured: clearance != null,
        numbers: { deck_estimate_m: Number.isFinite(deck) ? round3(deck) : null, lowest_ground_m: Number.isFinite(low) ? round3(low) : null, ends_on_ground_roads: ends.length },
        text: `the map has a bridge here${many}; the build draws no deck (a gap over the drawn ground)${clearance != null ? `: about ${round3(clearance)} m from where its ends meet the ground roads down to the ground under it (an estimate: no deck height is mapped)` : ": its size not measured (no end on a ground road; a nominal 0.5 m)"}`,
      };
    } else if (first.group === "tunnel") {
      const mouths = [];
      for (const e of group) {
        const line = e.feature.line;
        if (!line || line.length < 2) continue;
        for (const [end, next] of [[line[0], line.slice(1)], [line.at(-1), [...line].reverse().slice(1)]]) {
          if (!roadNodes.has(`${end[0]},${end[1]}`)) continue;
          const inward = samplesAlong([end, ...next], 10)[1];
          if (!inward) continue;
          const face = drawn(inward.p) - drawn(end);
          if (Number.isFinite(face)) mouths.push({ end, face, dir: inward.dir });
        }
      }
      const worst = mouths.reduce((best, m) => (!best || m.face > best.face ? m : best), null);
      entry = {
        kind: "structure_not_drawn", tag: "tunnel", at: worst?.end ?? middle, magnitude_m: worst ? Math.max(0, worst.face) : 0.5, measured: worst != null, dir: worst?.dir ?? null,
        numbers: { mouths_on_ground_roads: mouths.length, face_m: worst ? round3(worst.face) : null, faces_m: mouths.map((m) => round3(m.face)) },
        text: `the map has a tunnel here${many}; the build draws no tunnel: the ground road ends at its mouth${worst ? `, where the drawn ground 10 m inside stands ${round3(worst.face)} m over the mouth (the face its opening is missing from)` : ": no mouth on a ground road (its size not measured: a nominal 0.5 m)"}`,
      };
    } else {
      // Every member measured on its own; the group led by its worst.
      const members = group.map((e) => ({ e, ...measureMember(e, { drawn, buildingAt }) }));
      members.sort((a, b) => Number(b.size != null) - Number(a.size != null) || (b.size ?? 0) - (a.size ?? 0) || (a.e.feature.source_key < b.e.feature.source_key ? -1 : 1));
      const lead = members[0];
      const nominal = point ? 0.2 : 0.5;
      const others = members.slice(1).map((m) => `${m.e.feature.source_key} ${m.size != null ? `${round3(m.size)} m` : "not measured"}`);
      entry = {
        // Named by its worst member first.
        osm: [lead.e.feature.source_key, ...keys.filter((k) => k !== lead.e.feature.source_key)],
        kind: "map_tag_not_drawn", tag: tagText, at: lead.at, magnitude_m: lead.size ?? nominal, measured: lead.size != null,
        numbers: { size_m: lead.size == null ? null : round3(lead.size), drawn_as: lead.e.draws ?? null, members: members.map((m) => ({ osm: m.e.feature.source_key, size_m: m.size == null ? null : round3(m.size), ...(m.hint_m != null ? { hint_m: m.hint_m } : {}), what: m.how || null })) },
        text: `the map's ${tagText} here${many}: ${lead.e.feature.source_key}: the build draws ${lead.e.draws ? "it" : lead.box ? "the plain box round it" : "plain ground"} as if the tag were not there${lead.how}${lead.size == null ? ` (its size not measured: a nominal ${nominal} m)` : ""}${others.length ? `; the others: ${others.join(", ")}` : ""}`,
      };
    }
    out.push({ signal: 2, osm: keys, height_m: drawn(entry.at), score: entry.magnitude_m, point, ...entry });
  }
  return out;
}

// One feature of signal 2's generic kinds measured: { size (metres, or
// null: not measured), how (text), at (where to look), box (the drawn box
// round it, or null) }.
function measureMember(e, { drawn, buildingAt }) {
  const f = e.feature;
  const tags = f.tags;
  const ring = f.area ? f.area[0][0] : null;
  const at = ring ? interiorPoint(ring) : f.line ? f.line[Math.floor(f.line.length / 2)] : f.point;
  if (e.key === "highway" && e.value === "steps" && f.line) {
    const rise = Math.abs(drawn(f.line.at(-1)) - drawn(f.line[0]));
    return Number.isFinite(rise) ? { size: rise, how: `: steps drawn as the ground under them, a rise of ${round3(rise)} m end to end`, at, box: null } : { size: null, how: "", at, box: null };
  }
  // A way's sag or bulge between its ends (an open way: a closed one, an
  // outline, has no two ends to span).
  if (e.key === "layer" && f.line && f.line.length >= 2 && !f.area) {
    const along = samplesAlong(f.line, 1);
    const total = along.at(-1).s;
    const [h0, h1] = [drawn(f.line[0]), drawn(f.line.at(-1))];
    const up = Number(e.value) > 0;
    let [worst, where] = [null, at];
    for (const { p, s: t } of along) {
      const h = drawn(p);
      if (!Number.isFinite(h) || !Number.isFinite(h0) || !Number.isFinite(h1) || total === 0) continue;
      const off = (up ? 1 : -1) * (h0 + ((h1 - h0) * t) / total - h);
      if (worst == null || off > worst) [worst, where] = [off, p];
    }
    if (worst == null) return { size: null, how: "", at, box: null };
    // A hint, not a size: the straight line between a way's ends says
    // nothing of a deck over flat ground or of a long way over a hill, so
    // it never counts as measured (it cannot meet a stage's limit).
    const sag = Math.max(0, worst);
    return { size: null, how: up ? `: drawn on the ground, sagging up to ${round3(sag)} m under the straight line between its ends (a hint of what a deck there would span, not a measured size)` : `: drawn on the ground, up to ${round3(sag)} m over the straight line between its ends (a hint of what a covered way there would run under, not a measured size)`, at: where, box: null, hint_m: round3(sag) };
  }
  // Drawn all the same (a box, a road, an area): the tag says more of its
  // shape, a detail not measured.
  if (e.draws) return { size: null, how: `: it is drawn as a plain ${e.draws}; the tag says more of its shape (a detail)`, at, box: null };
  const own = buildingHeight(tags);
  const minHeight = parseMetres(tags.min_height) ?? (parseMetres(tags["building:min_level"]) ?? 0) * 3;
  const top = own.height_rule === "default" ? null : minHeight + own.height_m;
  const box = ring ? buildingAt(at) : null;
  const boxHeight = box ? box.top_m - box.base_m : null;
  if (top != null && box) {
    const size = Math.abs(top - boxHeight);
    return { size, how: `: its top (${round3(top)} m over its foot, by its tags) ${top > boxHeight ? "over" : "under"} the drawn box round it (${round3(boxHeight)} m high${box.key ? `, ${box.key}` : ""}) by ${round3(size)} m`, at, box };
  }
  if (e.key === "roof:shape" && parseMetres(tags["roof:height"]) != null) return { size: parseMetres(tags["roof:height"]), how: `: a ${e.value} roof ${parseMetres(tags["roof:height"])} m high (roof:height)`, at, box };
  if ((e.key === "min_height" || e.key === "building:min_level") && minHeight > 0) return { size: minHeight, how: `: it starts ${round3(minHeight)} m up, drawn down to the ground`, at, box };
  if (top != null && !box) return { size: top, how: `: ${round3(top)} m high by its tags, and nothing drawn for it`, at, box };
  return { size: null, how: "", at, box };
}

/**
 * Drawn building heights against the map's: drawn: [{ key, tags, height_m
 * (drawn), at, lifted? }]. A drawn height that is not the tags'
 * (classify.mjs buildingHeight) is a fault of the build. A box the build's
 * never-buried net lifted (lifted: its entry in todo.json
 * buildings_lifted) is compared by its given height: the height the net
 * started from must be the tags', and the drawn box the one the net says
 * (its lifted roof over its lowest ground); the lift itself is not a
 * difference. A height tag and a level count more than a storey apart (at
 * METRES_PER_LEVEL) is the map disagreeing with itself, the drawn box
 * following the height tag.
 */
export function heightSuspects(drawn, perLevel = 3) {
  const out = [];
  for (const b of drawn) {
    // A height the build took from the survey (its list, todo.json
    // building_heights; docs/HEIGHTS.md) is the one it should draw; any
    // other building's, the tags'.
    const fromSurvey = b.heights?.used === "survey";
    const { height_m: want, height_rule: rule } = fromSurvey ? { height_m: b.heights.survey_height_m, height_rule: "survey" } : buildingHeight(b.tags);
    const lift = b.lifted ?? null;
    // The box the build should draw: the tags' height, or the net's lifted box.
    const box = lift ? lift.roof_m - lift.lowest_ground_m : want;
    const given = lift ? lift.height_m : want;
    const off = Math.max(Math.abs(b.height_m - box), Math.abs(given - want));
    if (off > 0.11) {
      out.push({ signal: 2, kind: "building_height_differs", osm: [b.key], at: b.at, height_m: b.top_m, magnitude_m: off, measured: true, score: off,
        numbers: { drawn_m: round3(b.height_m), [fromSurvey ? "survey_m" : "tags_m"]: want, rule, ...(lift ? { given_m: lift.height_m, lifted_box_m: round3(box), lift_m: lift.lift_m } : {}) },
        text: `${b.key} is drawn ${round3(b.height_m)} m high; ${fromSurvey ? `the build's list gives the survey's measured ${want} m (todo.json building_heights)` : `its tags give ${want} m (${rule})`}${lift
          ? `; the build's never-buried net lists it lifted from a given ${lift.height_m} m to a ${round3(box)} m box: ${Math.abs(given - want) > 0.11 ? `the height it started from is not the ${fromSurvey ? "survey's" : "tags'"}` : "the drawn box is not the one the net says"}` : ""}` });
    }
    const height = parseMetres(b.tags.height);
    const levels = parseMetres(b.tags["building:levels"]);
    if (height != null && levels != null && Math.abs(height - levels * perLevel) > perLevel) {
      const size = Math.abs(height - levels * perLevel);
      // The map against itself, not the drawn world against the map: the
      // box follows the height tag, which may be the right one. Storeys
      // taller than perLevel (a hall, a hangar) are common: a quarter of
      // its size then; storeys lower than that, half.
      out.push({ signal: 2, kind: "building_heights_disagree", osm: [b.key], at: b.at, height_m: b.top_m, magnitude_m: size, measured: true, score: height > levels * perLevel ? size / 4 : size / 2,
        numbers: { height_m: height, levels, levels_m: levels * perLevel, drawn_m: round3(b.height_m) },
        text: `the map gives ${b.key} a height of ${height} m and ${levels} levels (${levels * perLevel} m at ${perLevel} m a level); it is drawn ${round3(b.height_m)} m high, by the height tag${lift ? ` (its roof lifted ${lift.lift_m} m by the build's never-buried net)` : ""}` });
    }
  }
  return out;
}

// --- Signal 4: roof heights against the survey ------------------------------

const ruleWords = (rule) => (rule === "osm_height" ? "its height tag" : rule === "osm_levels" ? "its levels × 3 m" : "the default guess");

/**
 * The build's measured roof heights (todo.json building_heights.buildings;
 * docs/HEIGHTS.md) as suspects. A measurement the build did not trust (any
 * trust rule failed), or could not use (the map says the building is newer
 * than the survey, the outline or its ground changed since), is not a
 * measurement of the building as drawn: what it shows is worth a look,
 * never a measured fault.
 * - map_survey_disagree: the map's height and the survey's more than
 *   survey_disagree_m apart, both numbers, which one is drawn, the flight
 *   date. Explained where the build drew the survey's (the drawn box is the
 *   measurement, the map what disagrees; signal 2's building heights check
 *   that the box is drawn so) or a declaration keeps the map's. Otherwise a
 *   flag: the measurement not trusted, the map newer, or a stepped roof
 *   whose typical level is not the building's height; where the outline or
 *   its ground changed, its size is not measured (a guess).
 * - survey_no_roof: an outline holding a roof return on fewer than
 *   no_roof_coverage of its cells: a flag (not built then, demolished
 *   since, or the outline misplaced), its size the drawn box's height.
 * - stepped_roof: a roof spreading stepped_m or more inside one outline,
 *   drawn as one box. One box a building is a known limit (a main roof and
 *   a lower garage or porch): a flag. A measured fault, ranked, only where
 *   the measurement is otherwise trusted and of the building as drawn and
 *   the drawn box lies more than stepped_off_m off the roof's main level
 *   (its typical roof); its size is that distance.
 */
export function roofSuspects(entries, settings = SUSPECT_DEFAULTS) {
  const out = [];
  for (const h of entries) {
    const key = h.source_key;
    const at = [h.at[0], -h.at[1]];
    const drawn = h.used === "survey" ? h.survey_height_m : h.map_height_m;
    const drawnWords = h.used === "survey" ? `the build draws the survey's ${h.survey_height_m} m` : `the build draws the map's ${h.map_height_m} m (${HEIGHT_REASONS[h.reason].words})`;
    const numbers = { map_m: h.map_height_m, map_rule: h.map_rule, survey_m: h.survey_height_m, used: h.used, reason: h.reason, flown: h.flown, coverage: h.measured.coverage, spread_m: h.measured.spread_m };
    const stale = h.reason === "outline_changed" || h.reason === "ground_changed";
    // Why the measurement is not one of the building as drawn, or null.
    const doubt = stale ? "the measurement is of an outline or ground that has changed since"
      : (h.trust_failures ?? []).length ? `the build did not trust the measurement (${h.trust_failures.join("; ")})`
        : h.reason === "map_newer" ? "the map says the building is newer than the survey"
          : null;
    const worth = (text) => (stale ? `${text}; ${doubt}, so its size is not a measurement of the building now` : `${text}; ${doubt}: worth a look, not known to be a fault`);
    if (h.survey_height_m != null && Math.abs(h.difference_m) > settings.survey_disagree_m) {
      const size = Math.abs(h.difference_m);
      const explained = h.used === "survey" ? { kind: "survey", id: `building_heights:${key}`, text: `the build's measured height: it draws ${key} with the survey's roof (todo.json building_heights; in a world tree, the open.json of each cell it touches)` }
        : h.declared ? { kind: "decision", id: `building_height:${key}`, text: `the declaration on building_height:${key} (keep the map's height): ${h.declared.reason}` } : null;
      // Not explained and not doubted: the map's height kept for a stepped
      // roof, whose typical level is not the building's height.
      const why = doubt ?? (h.reason === "stepped_map_kept" ? "a stepped roof: its typical level is not the building's height" : null);
      const text = `${key}: the map gives ${h.map_height_m} m (${ruleWords(h.map_rule)}), the survey measured ${h.survey_height_m} m (flown ${h.flown}): ${round3(size)} m apart; ${drawnWords}`;
      out.push({
        // Tagged by why the build drew what it drew, so suspects of one
        // reason join and a stage item may name one.
        signal: 4, kind: "map_survey_disagree", tag: h.reason, osm: [key], at, height_m: Number.NaN, magnitude_m: size, score: size, numbers,
        ...(explained ? { measured: true, explained_by: explained, text } : stale ? { measured: false, text: worth(text) }
          : { measured: false, flag: true, text: doubt ? worth(text) : `${text}; ${why}: worth a look, not known to be a fault` }),
      });
    }
    if (h.measured.roof_m == null || h.measured.coverage < settings.no_roof_coverage) {
      out.push({
        signal: 4, kind: "survey_no_roof", osm: [key], at, height_m: Number.NaN, magnitude_m: drawn, measured: false, flag: true, score: drawn, numbers: { ...numbers, roof_points: h.measured.roof_points, ground_share: h.measured.ground_share, drawn_m: drawn },
        text: `${key}: the survey (flown ${h.flown}) has a roof return on ${round3(h.measured.coverage * 100)} % of its outline's cells (${h.measured.roof_points} roof returns; ${round3(h.measured.ground_share * 100)} % of its returns ground), and a box of ${drawn} m is drawn there: built after the survey, demolished, or its outline misplaced; not known which${h.reason === "map_newer" ? ` (${HEIGHT_REASONS.map_newer.words})` : ""}`,
      });
    }
    if (h.measured.spread_m != null && h.measured.spread_m >= settings.stepped_m) {
      const base = h.survey_height_m != null ? h.survey_height_m - h.measured.roof_m : 0;
      const main = round3(base + h.measured.roof_m);
      const off = round3(Math.abs(drawn - main));
      const text = `${key}: its roof spreads ${h.measured.spread_m} m inside one outline (the survey, flown ${h.flown}: its main level at ${main} m, its top at ${round3(base + h.measured.top_m)} m), drawn as one box: ${drawnWords}`;
      const wrongLevel = !doubt && off > settings.stepped_off_m;
      out.push({
        signal: 4, kind: "stepped_roof", osm: [key], at, height_m: Number.NaN, numbers: { ...numbers, roof_m: h.measured.roof_m, top_m: h.measured.top_m, off_main_m: off },
        ...(wrongLevel ? { measured: true, magnitude_m: off, score: off, text: `${text}, ${off} m off its main level` }
          : { magnitude_m: h.measured.spread_m, score: h.measured.spread_m, measured: false, ...(stale ? {} : { flag: true }),
            text: doubt ? worth(text) : `${text}, at its main level (${off} m off it): one box a building cannot follow the step: worth a look, not known to be a fault` }),
      });
    }
  }
  return out;
}

// --- Signal 4: decks against the survey (docs/DECKS.md) --------------------

/**
 * The build's decks (todo.json decks) as suspects: one entry per deck of
 * each kind, never one per station.
 * - deck_off_measured: a measured deck drawn off its measurement, ranked:
 *   where a ground road's end gives it its height and the measured deck
 *   there stood farther off it than off_m (the road's height and the
 *   deck's apart), or where the deck drawn over a way mapped under it
 *   leaves less than that way's clearance. Its size the larger, in metres.
 * - deck_end: one per deck end a ground road meets and the deck does not
 *   simply take its height there (lists.joins, decks.mjs carryEnds): not
 *   joined (a measured fault ranked by how far apart the deck and the road
 *   stand where the deck is measured, a flag on a guess), carried on along
 *   the road as the survey measures the deck running on beyond the map's
 *   bridge (a flag: the map's bridge may be short), or carried on by a
 *   guessed transition (a flag: a guess). Its size how far apart the deck's
 *   end and its road stood.
 * - deck_needs_design: every drawn deck, a flag (never ranked with
 *   faults): how much of it is measured and how much a guess, whether it
 *   stands over the ground with nothing drawn under it (unsupported) or is
 *   declared a landmark, its ends standing over the ground, the smears of
 *   the survey under it. Its size the most it stands over the ground.
 * - deck_on_ground: a mapped bridge the survey shows on the ground, drawn
 *   as a ground road: a flag.
 * - deck_too_steep: a drawn deck steeper than the drivable grade somewhere
 *   (lists.too_steep): a measured fault ranked by how far it drops past
 *   that grade where the stations either side are measured or joined, a
 *   flag otherwise; near a branch, its stations may have read the
 *   neighbouring deck (said).
 * Every number is the build's (its lists), read here, not measured again.
 */
export function deckSuspects(decks, settings = SUSPECT_DEFAULTS) {
  const out = [];
  const smears = new Map();
  for (const m of decks?.smears ?? []) for (const key of m.under) {
    if (!smears.has(key)) smears.set(key, []);
    smears.get(key).push(m);
  }
  for (const d of decks?.decks ?? []) {
    const at = [d.at[0], -d.at[1]];
    const name = d.name ? `${d.name} (${d.key})` : `${d.highway} ${d.key}`;
    // The map says it is not built, the survey shows a deck: a flag.
    if (d.status === "not_drawn" && d.built_in_survey) {
      out.push({ signal: 4, kind: "deck_not_drawn", osm: [d.key], at, height_m: Number.NaN, magnitude_m: 0, measured: false, flag: true, score: 0, numbers: { status: d.status, built_in_survey: d.built_in_survey },
        text: `${name}: not drawn: ${d.why}` });
      continue;
    }
    if (d.status === "on_ground") {
      out.push({ signal: 4, kind: "deck_on_ground", osm: [d.key], at, height_m: Number.NaN, magnitude_m: 0, measured: false, flag: true, score: 0, numbers: { status: d.status },
        text: `${name}: mapped as a structure, measured on the ground (${d.why})` });
      continue;
    }
    if (!d.lists) continue;
    const l = d.lists;
    const off = [];
    if (d.status === "measured" && l.let_go && l.let_go.largest_m > settings.deck_off_m) off.push({ size: l.let_go.largest_m, text: `a ground road's end gives it its height, ${l.let_go.largest_m} m off the deck the survey measured there` });
    // Each end a ground road meets and the deck does not simply join (its
    // own entry: one per deck end).
    for (const j of l.joins ?? []) {
      // (A joined end only where an end face is left past its tolerance.)
      if (!["not_joined", "measured_continuation", "guessed_transition"].includes(j.status) && !(j.status === "joined" && j.end_face?.past_m != null)) continue;
      const size = Math.abs(j.step?.step_m ?? j.apart_m ?? 0);
      const ranked = j.status === "not_joined" && d.status === "measured" && size > settings.deck_off_m;
      out.push({ signal: 4, kind: "deck_end", tag: j.status, osm: [d.key, ...(j.roads ?? [])], at: [j.at[0], -j.at[1]], height_m: Number.NaN, magnitude_m: size, measured: ranked, ...(ranked ? {} : { flag: true }), score: size,
        numbers: { status: j.status, end: j.end, deck_m: j.deck_m, road_m: j.road_m, apart_m: j.apart_m, length_m: j.length_m ?? null, measured_m: j.measured_m ?? null, guessed_m: j.guessed_m ?? null, grade: j.grade ?? null, ...(j.past_grade ? { past_grade: j.past_grade } : {}), ...(j.step ? { step_m: j.step.step_m } : {}),
          ...(j.end_face ? { end_face: { level_over_m: j.end_face.level.over_m, level_under_m: j.end_face.level.under_m, over_m: j.end_face.left.over_m, under_m: j.end_face.left.under_m, road_crossfall: j.end_face.crossfall, ...(j.end_face.ground_past_limit ? { ground_at_fault: true } : {}) } } : {}), ...(j.over ? { decks_crossing: j.over } : {}) },
        text: `${name}: ${joinText(j)}` });
    }
    // The drawn ground over its measured top (or its top measured on the ground).
    if (l.under_ground && l.under_ground.kind?.startsWith("measured") && l.under_ground.by_m > settings.deck_off_m) off.push({ size: l.under_ground.by_m, text: `the drawn ground stands ${l.under_ground.by_m} m over ${underWhat(l.under_ground.kind)} (deck ${l.under_ground.deck_m} m, ground ${l.under_ground.ground_m} m; ${l.under_ground.stations} stations under it)` });
    for (const c of l.clearances ?? []) {
      const short = c.clearance_m - c.underside_m;
      if (d.status === "measured" && c.underside_m != null && short > settings.deck_off_m) off.push({ size: round3(short), text: `${c.key} under it has ${c.underside_m} m under the deck's slab, ${round3(short)} m less than its clearance (${c.maxheight != null ? `its maxheight ${c.maxheight} m` : `the default ${c.clearance_m} m`})` });
    }
    if (off.length) {
      const size = Math.max(...off.map((o) => o.size));
      out.push({ signal: 4, kind: "deck_off_measured", osm: [d.key], at, height_m: Number.NaN, magnitude_m: size, measured: true, score: size, numbers: { status: d.status, shares: l.shares },
        text: `${name}: drawn off its measurement: ${off.map((o) => o.text).join("; ")}` });
    }
    // Steeper than drivable: ranked where measured or joined either side, else a flag.
    if (l.too_steep) {
      const t = l.too_steep;
      const ranked = t.measured && d.status === "measured";
      // Tagged so a flag never joins a ranked one (joinSuspects joins one tag).
      out.push({ signal: 4, kind: "deck_too_steep", tag: ranked ? "measured either side" : "a guess there", osm: [d.key, ...t.near_branch], at: [t.at[0], -t.at[1]], height_m: Number.NaN, magnitude_m: t.excess_m, measured: ranked, ...(ranked ? {} : { flag: true }), score: t.excess_m,
        numbers: { status: d.status, grade: t.grade, drop_m: t.drop_m, over_m: t.over_m, excess_m: t.excess_m, kinds: t.kinds, near_branch: t.near_branch },
        text: `${name}: ${tooSteepText(t)}` });
    }
    const mine = smears.get(d.key) ?? [];
    const parts = [
      d.status === "measured" ? `measured by the survey (${Math.round(l.shares.measured * 100)} % of it${l.shares.on_ground ? `, ${Math.round(l.shares.on_ground * 100)} % measured on the ground` : ""}; ${Math.round(l.shares.joined * 100)} % joined between measured stations, ${Math.round(l.shares.guess * 100)} % a guess)` : `a guess: no measurement used (${d.measurement?.unread ?? d.measurement?.unused ?? "none"}): its ends at the ground roads they meet, straight between${l.raised ? ", raised to clear the ways under it" : ""}`,
      l.supports ? supportText(l) : l.needs_design === "landmark" ? `a landmark, needs design (${l.landmark.reason})` : l.needs_design === "unsupported" ? `unsupported, needs design: it stands up to ${l.above_ground_m} m over the ground with nothing drawn under it` : null,
      ...(l.ends_above ?? []).map((e) => `deck end above ground by ${e.over_ground_m} m`),
      ...(l.raise ?? []).filter((r) => r.gave_way).map((r) => (r.gave_way === "grade" ? `raised over ${r.key} at a grade of ${r.grade}: the grade gave way by ${r.by_m}` : `over ${r.key} the clearance gave way by ${r.by_m} m`)),
      ...(l.joint_steps ?? []).map((x) => `a ${x.step_m} m step at a joint (two held heights averaged)`),
      ...(l.under_ground && !l.under_ground.kind?.startsWith("measured") ? [`the drawn ground stands ${l.under_ground.by_m} m over its guessed top`] : []),
      ...mine.map((m) => `under it the survey rises ${m.excess_m} m over the measured ground along ${m.way} with no ground return (a smear; the ground drawn ${m.drawn_m} m, the line ${m.line_m} m)`),
    ].filter(Boolean);
    out.push({ signal: 4, kind: "deck_needs_design", tag: l.needs_design ?? d.status, osm: [d.key], at, height_m: Number.NaN, magnitude_m: Math.max(0, l.above_ground_m ?? 0), measured: false, flag: true, score: Math.max(0, l.above_ground_m ?? 0),
      numbers: { status: d.status, needs_design: l.needs_design, above_ground_m: l.above_ground_m, shares: l.shares, ends_above: (l.ends_above ?? []).map((e) => e.over_ground_m), smears: mine.length },
      text: `${name}, ${l.length_m} m drawn as a plain slab: ${parts.join("; ")}` });
  }
  return out;
}

/**
 * The drive check's failures (todo.json drive_check, docs/DRIVE-CHECK.md)
 * as suspects: one per bridge and criterion failed, a measured fault (it
 * judged the drawn surfaces), sized in metres (size_m: a jump, a height
 * over, a clearance short; a grade's excess rise over its chord; a change
 * of grade's or a turn's offset from the allowed curve), ranked with the
 * other measured faults; a flag (a road on the ground as steep as its
 * survey) stays a flag.
 */
export function driveSuspects(check) {
  const out = [];
  for (const b of check?.bridges ?? []) {
    const by = new Map();
    for (const f of b.failures) {
      const k = `${f.criterion}:${f.flag ? 1 : 0}`;
      if (!by.has(k) || f.size_m > by.get(k).size_m) by.set(k, f);
    }
    for (const f of by.values()) {
      out.push({ signal: 4, kind: "deck_drive", tag: f.criterion, osm: b.keys, at: [f.at[0], -f.at[1]], height_m: Number.NaN, magnitude_m: f.size_m, measured: !f.flag, ...(f.flag ? { flag: true } : {}), score: f.size_m,
        numbers: { criterion: f.criterion, value: f.value, limit: f.limit, s: f.s, route: f.route },
        text: `bridge ${b.id} ${f.flag ? "(worth a look)" : "fails"} ${f.criterion} at ${f.s} m along ${f.route}: ${f.text} (${f.value} against ${f.limit})` });
    }
  }
  return out;
}

// --- Signal 5: what the build already knows --------------------------------

/**
 * The build's own lists as suspects: every unsolved spot of todo.json
 * (items, world x, z) and every part of a piece that is a guess or seen
 * with its shape inferred (photos_needed). A spot scores its size (without
 * the piece, where a piece touches it); one a decision covers and that does
 * not fail (accepted, a piece, decided) is explained by that decision. A
 * part's size is not measured: a guessed part a nominal 1, an inferred one
 * 0.5, both said to be guesses.
 */
export function knownSuspects(todo, { pieceAt = () => null } = {}) {
  const failing = new Set((todo.failing ?? []).map((i) => i.id));
  const plan = ([x, z]) => [x, -z];
  const spots = (todo.items ?? []).map((item) => {
    const status = failing.has(item.id) ? "failing" : !item.decision ? "open" : item.decision.decision === "accept" ? "accepted" : item.decision.decision === "piece" ? "piece" : "decided";
    const size = Math.max(item.size_m ?? 0, item.size_before_piece_m ?? 0);
    const decided = status === "accepted" || status === "piece" || status === "decided";
    return {
      signal: 5, kind: "spot", tag: item.kind, osm: [...new Set(item.id.split(":").filter((part) => /^[nwr]\d+$/u.test(part)))], spot: item.id,
      at: plan(item.at), height_m: item.view?.at?.[1] ?? Number.NaN, magnitude_m: size, measured: true, score: size,
      ...(decided ? { explained_by: { kind: "decision", id: item.id, text: `the decision on ${item.id} (${item.decision.decision}${item.decision.piece ? `, the piece ${item.decision.piece}` : ""})` } } : {}),
      view: item.view ? { from: item.view.from, heading_deg: item.view.heading } : null,
      numbers: { status, size_m: item.size_m, ...(item.size_before_piece_m != null ? { size_before_piece_m: item.size_before_piece_m } : {}) },
      text: `the build lists ${item.id} (${status}, ${item.size_m} m)${item.failing ? `: ${item.failing}` : `: ${item.did}`}`,
    };
  });
  const parts = (todo.photos_needed ?? []).filter((p) => p.label === "guess" || p.label === "seen, shape inferred").map((p) => ({
    signal: 5, kind: "piece_part", tag: p.label, osm: [], piece: p.piece, spot: `piece_part:${p.piece}:${p.kind}${p.index}`, at: plan(p.at), height_m: Number.NaN, magnitude_m: p.label === "guess" ? 1 : 0.5, measured: false,
    score: p.label === "guess" ? 1 : 0.5,
    numbers: { piece: p.piece, part: p.part, label: p.label },
    text: `the piece ${p.piece}'s ${p.part} is ${p.label === "guess" ? `a guess (${p.guess})` : `seen with its shape inferred (${p.inferred})`}; to settle it: ${p.settle}`,
  }));
  // A piece the build fails on for its acknowledgements (a spot in its
  // touches that its footprint does not touch, …: todo.json pieceFailing),
  // at the piece's footprint (pieceAt(id): a plan point, or null: not
  // listed, and said so by the caller). No size: a failure, not a measure.
  const pieceFailures = (todo.pieceFailing ?? []).map((p) => ({ p, at: pieceAt(p.piece) })).filter(({ at }) => at).map(({ p, at }) => ({
    signal: 5, kind: "piece_failing", tag: "piece", osm: [], spot: `piece_failing:${p.piece}`, at, height_m: Number.NaN, magnitude_m: 1, measured: false, failure: true, score: 1,
    numbers: { piece: p.piece, why: p.why },
    text: `the build fails on the piece ${p.piece}: ${p.why}`,
  }));
  return [...spots, ...parts, ...pieceFailures];
}

// --- The declared stage ------------------------------------------------------

/**
 * Checks a stage file (docs/SUSPECTS.md, The stage): { format, version,
 * judged (one sentence: what is judged), not_judged [text], known_missing:
 * [{ id, text, covers: [{ kind, tag?, up_to_m | any_size: true }] }] };
 * throws naming the field. Every cover states its size rule: up to a size,
 * or any size, said outright.
 */
// Measured faults of the drawn ground (against the survey, or against what
// stands on it) and of what the build drew of the map: a stage answers them
// only up to a size (up_to_m), never at any size (docs/SUSPECTS.md, The
// stage).
export const SURVEY_KINDS = Object.freeze(["ground_off_survey", "ground_step", "building_buried", "ground_over_building", "barrier_cut"]);

export function validateStage(stage, label = "stage.json") {
  invariant(stage != null && typeof stage === "object" && stage.format === STAGE_FORMAT && stage.version === 1, `${label}: needs { "format": "${STAGE_FORMAT}", "version": 1, … }`);
  for (const key of Object.keys(stage)) invariant(["format", "version", "judged", "not_judged", "known_missing"].includes(key), `${label}: unknown field "${key}"`);
  invariant(typeof stage.judged === "string" && stage.judged.trim() !== "", `${label}: judged is one plain sentence of what is judged`);
  invariant(Array.isArray(stage.not_judged) && stage.not_judged.every((t) => typeof t === "string" && t.trim() !== ""), `${label}: not_judged is a list of plain texts`);
  invariant(Array.isArray(stage.known_missing), `${label}: known_missing is a list`);
  const ids = new Set();
  stage.known_missing.forEach((item, k) => {
    const at = `${label}: known_missing[${k}]`;
    invariant(item != null && typeof item === "object" && Object.keys(item).every((key) => ["id", "text", "covers"].includes(key)), `${at}: holds id, text and covers only`);
    invariant(typeof item.id === "string" && /^[a-z0-9][a-z0-9-]*$/u.test(item.id) && !ids.has(item.id), `${at}: id is lowercase letters, digits and hyphens, used once`);
    ids.add(item.id);
    invariant(typeof item.text === "string" && item.text.trim() !== "", `${at}: text is the plain-language statement a judge reads`);
    invariant(Array.isArray(item.covers) && item.covers.length > 0, `${at}: covers lists the suspect kinds it answers`);
    item.covers.forEach((c, n) => {
      invariant(c != null && typeof c === "object" && typeof c.kind === "string" && Object.keys(c).every((key) => ["kind", "tag", "up_to_m", "any_size"].includes(key)), `${at}.covers[${n}]: { "kind", "tag"?, "up_to_m" or "any_size": true }`);
      invariant(c.tag === undefined || (typeof c.tag === "string" && c.tag !== ""), `${at}.covers[${n}].tag: text`);
      invariant((c.up_to_m === undefined) !== (c.any_size === undefined), `${at}.covers[${n}]: state its size rule: "up_to_m" (a size it answers up to) or "any_size": true (said outright), one of them`);
      invariant(c.up_to_m === undefined || (Number.isFinite(c.up_to_m) && c.up_to_m > 0), `${at}.covers[${n}].up_to_m: a positive number of metres`);
      invariant(c.any_size === undefined || c.any_size === true, `${at}.covers[${n}].any_size: true, or left out`);
      invariant(!(c.any_size && SURVEY_KINDS.includes(c.kind)), `${at}.covers[${n}]: a ${c.kind} is a measured fault of the drawn ground or of what the build drew, never answered at any size: cover it with up_to_m (known to be missing is for what is not modelled, not for a measured error of unlimited size)`);
    });
  });
  return stage;
}

/**
 * The known-missing item that answers a raw suspect, or null: one whose
 * covers names its kind, its tag (when given: the suspect's tag, or its
 * key, "building:part" covering "building:part=yes"), and holds its size:
 * any size, or a measured size up to up_to_m (a building part off its box
 * by more is still a suspect; a size not measured never satisfies a limit).
 */
export function knownMissingFor(suspect, stage) {
  for (const item of stage?.known_missing ?? []) {
    for (const c of item.covers) {
      if (c.kind !== suspect.kind) continue;
      if (c.tag !== undefined && c.tag !== suspect.tag && !(suspect.tag ?? "").startsWith(`${c.tag}=`)) continue;
      if (c.up_to_m !== undefined && !(suspect.measured !== false && Math.abs(suspect.magnitude_m) <= c.up_to_m)) continue;
      return item.id;
    }
  }
  return null;
}

// --- Classes, families, ranking --------------------------------------------

const KIND_WORDS = {
  ground_off_survey: "ground off the survey", ground_step: "a step the survey does not have", road_steep: "a steep road", road_tilted: "a road tilted across",
  building_buried: "a building's foot buried", ground_over_building: "a building not fitting its ground", structure_not_drawn: "a structure not drawn",
  barrier_cut: "a barrier the build cut", barrier_gap: "a barrier's gap in the map (worth a look)", barrier_wide_opening: "a barrier's long opening for a true crossing (worth a look)", barrier_opened_for_dead_end: "a barrier opened for a way ending on it (worth a look)",
  map_tag_not_drawn: "a map tag not drawn", building_height_differs: "a building height not the map's", building_heights_disagree: "the map's heights disagree",
  map_survey_disagree: "the map's height and the survey's disagree", deck_drive: "a bridge you cannot drive smoothly (the drive check)", deck_off_measured: "a deck drawn off its measurement", deck_end: "a deck end not joined to its road, or carried on along it (worth a look)", deck_not_drawn: "a deck the map says is unfinished, built in the survey (worth a look)", deck_needs_design: "a deck that needs design or is a guess (worth a look)", deck_on_ground: "a mapped bridge measured on the ground (worth a look)", deck_too_steep: "a deck drawn steeper than drivable", survey_no_roof: "an outline with no roof in the survey (worth a look)", stepped_roof: "a stepped roof in one outline",
  spot: "a spot the build lists", piece_part: "a piece's guessed part", piece_failing: "a piece the build fails on",
};
export const kindWords = (kind) => KIND_WORDS[kind] ?? kind.replaceAll("_", " ");

// Signal 4's settings: recorded only for a build with measured heights.
export const ROOF_SETTINGS = Object.freeze(["survey_disagree_m", "no_roof_coverage", "stepped_m", "stepped_off_m"]);
// The decks' settings: recorded only for a build that lists decks.
export const DECK_SETTINGS = Object.freeze(["deck_off_m"]);

// The families a suspect is ranked in. Sizes of different families are not
// comparable (a metre of ground off the survey, a road's excess grade over
// a window, a building part above its box), so each family is ranked on
// its own and no score is compared across them.
export const FAMILIES = Object.freeze({
  ground: { words: "the ground against the survey", kinds: ["ground_off_survey", "ground_step"] },
  structures: { words: "structures and map tags not drawn", kinds: ["structure_not_drawn", "map_tag_not_drawn"] },
  roads: { words: "the shape of the roads", kinds: ["road_steep", "road_tilted"] },
  buildings: { words: "buildings against the ground and the map", kinds: ["building_buried", "ground_over_building", "building_height_differs", "building_heights_disagree"] },
  barriers: { words: "fences, walls and hedges: gaps", kinds: ["barrier_cut", "barrier_gap", "barrier_opened_for_dead_end", "barrier_wide_opening"] },
  // Signal 4: the roofs against the survey's measurement (docs/HEIGHTS.md),
  // a family of its own: their evidence is a dated snapshot of the survey,
  // not the drawn world against itself.
  // Optional: listed only where it holds a suspect (a build with measured
  // heights), so a place without them lists the families as before.
  roofs: { words: "roof heights against the survey", kinds: ["map_survey_disagree", "survey_no_roof", "stepped_roof"], optional: true },
  // Decks (docs/DECKS.md): optional, listed only where a build draws decks.
  decks: { words: "decks: measured, guessed, needing design", kinds: ["deck_drive", "deck_off_measured", "deck_end", "deck_too_steep", "deck_needs_design", "deck_on_ground", "deck_not_drawn"], optional: true },
  known: { words: "what the build already lists", kinds: ["spot", "piece_part", "piece_failing"] },
});
export const familyOf = (kind) => Object.keys(FAMILIES).find((f) => FAMILIES[f].kinds.includes(kind)) ?? "structures";

/**
 * Sorts raw suspects into three classes, each kept and listed: explained (a
 * declaration covers it: a piece, an accept, a decision; its own numbers
 * and the declaration listed), set apart (an item of the declared stage
 * answers it), and ranked (the rest). A finding of signals 2 or 3 inside a
 * piece's footprint is explained by the piece (it draws its own ground and
 * solids there) when it is measured and no taller than the move the piece
 * declares. pieceAt(plan) → the declaration of the piece holding it
 * ({ kind, id, text, allowance_m }), or null.
 */
export function classify3(raws, { stage = null, pieceAt = () => null } = {}) {
  return raws.map((raw) => {
    // Inside a piece's footprint, explained up to the move the piece
    // declares, in metres (a road's grade or tilt as height over its window
    // or width); a larger finding, or one whose size is not measured, is
    // not explained.
    const inPiece = !raw.explained_by && (raw.signal === 2 || raw.signal === 3) ? pieceAt(raw.at) : null;
    const height = raw.metres ?? Math.abs(raw.magnitude_m);
    const piece = inPiece && raw.measured !== false && height <= (inPiece.allowance_m ?? Infinity) ? inPiece : null;
    const explained = raw.explained_by ?? (piece ? explainedBy(piece) : null);
    if (explained) return { ...raw, class: "explained", explained_by: explained };
    const item = knownMissingFor(raw, stage);
    return item ? { ...raw, class: "set_apart", known_missing: item } : { ...raw, class: "ranked" };
  });
}

/**
 * Joins raw suspects into suspects. Only findings of one class, one kind
 * and one tag join: each joins the first suspect of its kind whose place
 * lies within near_m of its own, or starts one; leaders taken measured
 * first, lines and areas before points, then by score (a point never leads
 * a suspect holding lines or areas). A suspect's score is its leader's plus
 * a quarter of each other member's (at most the leader's); every member is
 * kept with its own numbers. Suspects of other kinds near it are named
 * (near). name(raw): { osm: [keys] } (map objects near it); place(plan):
 * { cell, location, lat, lon }; view(raw): a suggested view or null.
 * Returns the suspects, each with id, class, family, cell.
 */
export function joinSuspects(raws, { name = () => ({ osm: [] }), place, view = () => null, settings = SUSPECT_DEFAULTS }) {
  const order = (a, b) => Number(b.measured !== false) - Number(a.measured !== false) || Number(!!a.point) - Number(!!b.point) || b.score - a.score
    || a.at[0] - b.at[0] || a.at[1] - b.at[1] || (a.kind < b.kind ? -1 : a.kind > b.kind ? 1 : 0);
  const sorted = [...raws].sort(order);
  const groups = [];
  for (const raw of sorted) {
    const sameKind = (g) => g.leader.class === raw.class && g.leader.kind === raw.kind && (g.leader.tag ?? "") === (raw.tag ?? "")
      && (raw.class !== "explained" || g.leader.explained_by.id === raw.explained_by.id) && (raw.class !== "set_apart" || g.leader.known_missing === raw.known_missing)
      && !!g.leader.less_sure === !!raw.less_sure;
    const group = groups.find((g) => sameKind(g) && Math.hypot(g.leader.at[0] - raw.at[0], g.leader.at[1] - raw.at[1]) <= settings.near_m);
    if (group) group.members.push(raw);
    else groups.push({ leader: raw, members: [raw] });
  }
  const suspects = groups.map(({ leader: raw, members }) => {
    const osm = [...new Set([...(raw.osm ?? []), ...name(raw).osm, ...members.flatMap((m) => m.osm ?? [])])];
    const where = place(raw.at);
    const others = members.filter((m) => m !== raw);
    const score = raw.score + others.reduce((sum, m) => sum + Math.min(m.score, raw.score) / 4, 0);
    return {
      kind: raw.kind, family: familyOf(raw.kind), class: raw.class, ...(raw.tag ? { tag: raw.tag } : {}), ...(raw.spot ? { spot: raw.spot } : {}),
      score: round3(score), measured: raw.measured !== false, ...(raw.failure ? { failure: true } : {}), ...(raw.flag ? { flag: true } : {}), ...(raw.less_sure ? { less_sure: raw.less_sure } : {}), size_m: round3(Math.abs(raw.magnitude_m)), osm,
      reason: `${raw.text}${others.length ? `; and ${others.length} more like it within ${settings.near_m} m (each listed with its numbers)` : ""}`,
      look_at: { x: round3(raw.at[0]), z: round3(-raw.at[1]), height_m: Number.isFinite(raw.height_m) ? round3(raw.height_m) : null, lat: round7(where.lat), lon: round7(where.lon), location: where.location },
      view: raw.view ? { from_x: round3(raw.view.from[0]), from_z: round3(raw.view.from[1]), heading_deg: round3(raw.view.heading_deg) } : view(raw),
      cell: where.cell,
      ...(raw.known_missing ? { known_missing: raw.known_missing } : {}),
      ...(raw.explained_by ? { explained_by: raw.explained_by } : {}),
      members: members.map((m) => {
        const at = place(m.at);
        return { signal: m.signal, kind: m.kind, ...(m.tag ? { tag: m.tag } : {}), score: round3(m.score), size_m: round3(Math.abs(m.magnitude_m)), measured: m.measured !== false, ...(m.flag ? { flag: true } : {}), ...(m.less_sure ? { less_sure: m.less_sure } : {}), numbers: m.numbers, reason: m.text,
          look_at: [round3(m.at[0]), round3(-m.at[1])], location: at.location, cell: at.cell };
      }),
    };
  });
  // Ids: a spot's or a piece part's own; else the kind and the map object
  // nearest it (the first of osm), or its latitude and longitude; a second of one name
  // numbered, as spots are.
  const used = new Map();
  for (const s of suspects) {
    const base = s.spot ?? `${s.kind}:${s.osm[0] ?? s.look_at.location}`;
    const n = (used.get(base) ?? 0) + 1;
    used.set(base, n);
    s.id = n > 1 ? `${base}:${n}` : base;
  }
  // What else lies near each (another kind, family or class): named, so a
  // place listed in two families is seen as one place.
  for (const s of suspects) {
    s.near = suspects.filter((o) => o !== s && Math.hypot(o.look_at.x - s.look_at.x, o.look_at.z - s.look_at.z) <= settings.near_m)
      .map((o) => ({ id: o.id, class: o.class, family: o.family })).sort((a, b) => (a.id < b.id ? -1 : 1));
  }
  return suspects;
}

const round7 = (v) => Math.round(v * 1e7) / 1e7;

/**
 * Orders suspects for listing: by family, a failure of the build first,
 * measured before not measured, then by score (then id), each given its
 * rank in its family in its cell (cell_rank). A finding marked less sure
 * (under or beside a mapped deck) is ordered as any other. Scores are
 * compared within a family only.
 */
export function orderSuspects(suspects) {
  const families = Object.keys(FAMILIES);
  const sorted = [...suspects].sort((a, b) => families.indexOf(a.family) - families.indexOf(b.family) || Number(!!b.failure) - Number(!!a.failure) || Number(b.measured) - Number(a.measured) || b.score - a.score || (a.id < b.id ? -1 : 1));
  const perCell = new Map();
  for (const s of sorted) {
    const key = `${s.cell}|${s.family}`;
    const n = (perCell.get(key) ?? 0) + 1;
    perCell.set(key, n);
    s.cell_rank = n;
  }
  return sorted;
}

/**
 * The top of the ranked suspects, as a summary lists it. Each family's own
 * list: its measured suspects by score, at most perCell from one cell (one
 * marked less sure among them as any other), then its sizes not measured
 * and its flags. The top list across families takes turns: the first of
 * each family, then the second of each, …, measured suspects only, down to
 * `top`; then, apart, the sizes not measured and the flags, in turns too,
 * down to `unmeasured`. No score is compared across families. Returns {
 * families: { [family]: { measured, unmeasured, counts, largest_not_shown
 * } }, top, unmeasured, cut } where cut names, per cell the cap cut, how
 * many and the worst left out; counts.less_sure says how many measured
 * ones are marked less sure.
 */
export function topLists(suspects, { perCell, top, unmeasured = 10, familyTop = 10 }) {
  const out = { families: {}, top: [], unmeasured: [], cut: [] };
  const cutBy = new Map();
  const capped = (list, n) => {
    const taken = new Map();
    const kept = [];
    for (const s of list) {
      const k = taken.get(s.cell) ?? 0;
      if (k >= perCell) {
        const c = cutBy.get(`${s.family}|${s.cell}`) ?? { family: s.family, cell: s.cell, not_shown: 0, worst: null };
        c.not_shown += 1;
        if (!c.worst) c.worst = { id: s.id, score: s.score, size_m: s.size_m };
        cutBy.set(`${s.family}|${s.cell}`, c);
        continue;
      }
      taken.set(s.cell, k + 1);
      kept.push(s);
      if (kept.length >= n) break;
    }
    return kept;
  };
  const byScore = (a, b) => b.score - a.score || (a.id < b.id ? -1 : 1);
  const lists = {};
  for (const family of Object.keys(FAMILIES)) {
    const mine = suspects.filter((s) => s.family === family);
    if (FAMILIES[family].optional && mine.length === 0) continue;
    // A failure of the build (a piece it fails on) has no size; it leads
    // its family, said to fail the build, never among the guesses.
    const failures = mine.filter((s) => s.failure).sort((a, b) => (a.id < b.id ? -1 : 1));
    const measured = [...failures, ...capped(mine.filter((s) => s.measured).sort(byScore), Infinity)];
    const notMeasured = mine.filter((s) => !s.measured && !s.failure).sort(byScore);
    lists[family] = { measured, notMeasured };
    // Shown: at least familyTop, and every measured suspect at or above the
    // family's FAMILY_SHOW size; the largest not shown (the cap of one cell
    // included) named all the same.
    const shown = measured.filter((s, k) => s.failure || k < familyTop + failures.length || s.size_m >= FAMILY_SHOW[family].size);
    const shownIds = new Set(shown.map((s) => s.id));
    const rest = mine.filter((s) => s.measured && !shownIds.has(s.id)).sort((a, b) => b.size_m - a.size_m || (a.id < b.id ? -1 : 1));
    out.families[family] = {
      measured: shown, unmeasured: notMeasured.slice(0, familyTop),
      counts: { measured: mine.filter((s) => s.measured).length, less_sure: mine.filter((s) => s.measured && s.less_sure).length, unmeasured: notMeasured.length, flags: notMeasured.filter((s) => s.flag).length, ...(failures.length ? { fails_the_build: failures.length } : {}) },
      largest_not_shown: rest[0] ? { id: rest[0].id, size_m: rest[0].size_m, cell: rest[0].cell, location: rest[0].look_at.location, ...(rest[0].less_sure ? { less_sure: true } : {}) } : null,
    };
  }
  const turns = (key, n) => {
    const picked = [];
    for (let round = 0; picked.length < n; round += 1) {
      let any = false;
      for (const family of Object.keys(lists)) {
        const s = lists[family][key][round];
        if (!s) continue;
        any = true;
        if (picked.length < n) picked.push(s);
      }
      if (!any) break;
    }
    return picked;
  };
  out.top = turns("measured", top);
  out.unmeasured = turns("notMeasured", unmeasured);
  out.cut = [...cutBy.values()].sort((a, b) => (a.family < b.family ? -1 : a.family > b.family ? 1 : a.cell < b.cell ? -1 : 1));
  return out;
}

/**
 * What a class apart (explained or set apart) holds, grouped by what puts
 * it there (the declaration, the stage item): per group its count, its
 * largest measured size, whether any size there is not measured, and its
 * few largest, by name.
 */
export function apartGroups(list, keyOf, few = 3) {
  const groups = new Map();
  for (const s of list) {
    const key = keyOf(s);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(s);
  }
  return [...groups].sort(([a], [b]) => (a < b ? -1 : 1)).map(([key, members]) => {
    const measured = members.filter((s) => s.measured).sort((a, b) => b.size_m - a.size_m || (a.id < b.id ? -1 : 1));
    return {
      by: key, count: members.length, largest_m: measured[0]?.size_m ?? null, not_measured: members.length - measured.length,
      largest: [...measured, ...members.filter((s) => !s.measured)].slice(0, few).map((s) => ({ id: s.id, size_m: s.size_m, measured: s.measured, cell: s.cell, location: s.look_at.location })),
    };
  });
}

/**
 * What happened to each kind of finding, as a plain statement (not an
 * alarm): per kind, how many there are, how many are ranked (and of them,
 * how many measured where the survey is less sure: under or beside a
 * mapped deck), explained and set apart, the share of that kind set apart,
 * and the largest set apart (by its measured size; one not measured said
 * so).
 */
export function kindTable(all) {
  const kinds = [...new Set(all.map((s) => s.kind))].sort();
  return kinds.map((kind) => {
    const mine = all.filter((s) => s.kind === kind);
    const apart = mine.filter((s) => s.class === "set_apart");
    const largest = [...apart].sort((a, b) => Number(b.measured) - Number(a.measured) || b.size_m - a.size_m || (a.id < b.id ? -1 : 1))[0] ?? null;
    return {
      kind, total: mine.length, ranked: mine.filter((s) => s.class === "ranked").length, less_sure: mine.filter((s) => s.class === "ranked" && s.less_sure).length, explained: mine.filter((s) => s.class === "explained").length,
      set_apart: apart.length, set_apart_share: mine.length ? Math.round((1000 * apart.length) / mine.length) / 10 : 0,
      largest_set_apart: largest ? { id: largest.id, size_m: largest.measured ? largest.size_m : null } : null,
    };
  });
}

// A road's grade or tilt is a fraction (said in %); every other kind's
// size is in metres.
const PERCENT_KINDS = new Set(["road_steep", "road_tilted"]);
/** A size in its kind's own unit: "24.5 %" for a road's grade or tilt, "1.95 m" otherwise. */
export const sizeText = (kind, size) => (PERCENT_KINDS.has(kind) ? `${round3(size * 100)} %` : `${size} m`);

/** kindTable's rows as text lines (the finder's console, the summaries). */
export function kindTableLines(rows) {
  return [
    "| kind | in all | ranked | of them, survey less sure (deck) | explained | set apart | share set apart | largest set apart |",
    "|---|---|---|---|---|---|---|---|",
    ...rows.map((r) => `| ${r.kind.replaceAll("_", " ")} | ${r.total} | ${r.ranked} | ${r.less_sure ?? 0} | ${r.explained} | ${r.set_apart} | ${r.set_apart_share} % | ${r.largest_set_apart ? `\`${r.largest_set_apart.id}\` ${r.largest_set_apart.size_m != null ? sizeText(r.kind, r.largest_set_apart.size_m) : "(not measured)"}` : "—"} |`),
  ];
}

// Each family's shown list holds at least ten measured suspects and every
// one at or above this size (chosen, docs/SUSPECTS.md): metres off the
// survey or of a step; metres for a structure or tag; a road's grade or
// tilt (a fraction); metres for a building; metres for the build's spots
// (its move limit's default).
export const FAMILY_SHOW = Object.freeze({
  ground: { size: 1, words: "1 m" }, structures: { size: 3, words: "3 m" }, roads: { size: 0.25, words: "25 %" }, buildings: { size: 1, words: "1 m" }, barriers: { size: 3, words: "3 m" }, roofs: { size: 3, words: "3 m" }, decks: { size: 1, words: "1 m" }, known: { size: 2, words: "2 m" },
});

// How far a drawn building's plan point may lie from its map footprint's
// and still be that footprint (PHP-218): the tiles store positions in 16
// bits over the tile's rectangle grown by whole tiles (docs/TILES3D_FORMAT.md),
// a few millimetres a step; 1 cm is above that and below any two map
// buildings' points worth telling apart.
export const FOOTPRINT_TOLERANCE_M = 0.01;

/**
 * A drawn barrier box's plan corners ([x, y] × 4, any order) back to the
 * line it was drawn on (tile-meshes.mjs barrierBoxes: the box runs half its
 * thickness past each end): [a, b]. The line runs from the middle of a
 * corner and its nearest (one end of the box) to the middle of the other
 * two, each end then shortened by half the thickness (that nearest
 * distance). No diagonal is compared: on a tile's 16-bit step a thin box's
 * diagonal can read shorter than its long side (the independent review,
 * 2026-12-05). Any other count of points is refused.
 */
export function barrierLine(corners, where) {
  if (corners.length !== 4) throw new Error(`${where}: a barrier box on ${corners.length} plan points, not its 4 corners`);
  const [p, ...rest] = corners;
  const [short, a, b] = rest.map((q) => ({ q, d: Math.hypot(q[0] - p[0], q[1] - p[1]) })).sort((u, v) => u.d - v.d);
  const m0 = [(p[0] + short.q[0]) / 2, (p[1] + short.q[1]) / 2];
  const m1 = [(a.q[0] + b.q[0]) / 2, (a.q[1] + b.q[1]) / 2];
  const length = Math.hypot(m1[0] - m0[0], m1[1] - m0[1]);
  const dir = [(m1[0] - m0[0]) / length, (m1[1] - m0[1]) / length];
  const half = short.d / 2;
  return [[m0[0] + dir[0] * half, m0[1] + dir[1] * half], [m1[0] - dir[0] * half, m1[1] - dir[1] * half]];
}

/**
 * The map's buildings by footprint: footprintNames([{ key, tags, rings }])
 * gives names(plan) → the map buildings ([{ key, tags }]) whose footprint
 * has as many points as the drawn building's plan points (each once) and
 * every one within FOOTPRINT_TOLERANCE_M of one of them.
 */
export function footprintNames(mapBuildings) {
  const cell = (x, y) => `${Math.floor(x)},${Math.floor(y)}`;
  const byCell = new Map();
  const entries = mapBuildings.map(({ key, tags, rings }) => {
    const points = [...new Map(rings.flat().map((q) => [`${q[0]},${q[1]}`, q])).values()];
    return { key, tags, points };
  });
  for (const e of entries) {
    const k = cell(...e.points[0]);
    if (!byCell.has(k)) byCell.set(k, []);
    byCell.get(k).push(e);
  }
  return (plan) => {
    const near = (q) => plan.some((d) => Math.hypot(d[0] - q[0], d[1] - q[1]) <= FOOTPRINT_TOLERANCE_M);
    const found = [];
    const seen = new Set();
    for (const d of plan) {
      for (let i = -1; i <= 1; i += 1) for (let j = -1; j <= 1; j += 1) {
        for (const e of byCell.get(cell(d[0] + i, d[1] + j)) ?? []) {
          if (seen.has(e)) continue;
          seen.add(e);
          if (e.points.length === plan.length && e.points.every(near)) found.push({ key: e.key, tags: e.tags });
        }
      }
    }
    return found;
  };
}
