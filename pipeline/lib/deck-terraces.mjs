// The level around a raised walkway (docs/DECKS.md): the map draws a line
// across a plaza that stands over the street, the survey shows how far the
// plaza goes (decks.mjs levelAround). It is drawn beside the walkway's slab
// at the slab's height, up to the walls round it.
import earcut from "earcut";

import { combine, ClipType, closedBy, difference, intersect, openedBy, shrunkBy } from "./booleans.mjs";
import { cellRuns, DECK_COLOUR_SIDE, DECK_COLOUR_TOP, DECK_THICKNESS_M, slabRows, TERRACE_REACH_M } from "./decks.mjs";
import { area, bounds, canonicalMultiPolygon, distanceToLine, pointInMultiPolygon, rectangle, ribbonParts, signedRingArea } from "./geometry.mjs";
import { closedSolidFaults } from "./solid-checks.mjs";
import { BoxIndex, grow } from "./way-geometry.mjs";

// A cell the wall crosses reads the wall: the gap left before it, closed.
const WALL_GAP_M = 1.5;
// Narrower than this is a ledge or the cells' own edge, no floor.
const NARROW_M = 1.5;
// Smaller than this a piece is not drawn.
const SMALL_M2 = 4;
// Smaller than this a gap in it is floored over: a planter, a lamp, a table
// where nothing was read at its level. A court is larger.
const SMALL_GAP_M2 = 10;
// How far a free edge drawn may leave the cells it was read in (a cell is 1 m:
// a straight railing reads as steps of one), and the outline drawn the one found.
const EDGE_M = 1, OUTLINE_M = 0.05;
// What is left out along a straightened edge is narrower than this: not said.
const LEFT_OUT_M = 0.9;
// How far its top may leave the walkway's between two of its points.
const LEVEL_M = 0.01;
// Steeper than this, over more than this height, a walkway is a flight of
// stairs: no floor beside it. A few steps are none.
const STAIRS_SLOPE = 0.25, STAIRS_RISE_M = 1;
// How far it runs in under the slabs, and how far below their tops there.
const LAP_M = 0.1, SINK_M = 0.01;

const union = (a, b) => combine(ClipType.Union, a, b);
const grown = (shape, by) => shrunkBy(shape, -by);
// Without slivers: Clipper2's offset reads which way a whole shape turns from
// its lowest ring, and of a ring without area either way.
const solid = (shape) => shape.filter((polygon) => area([polygon]) > 0.01);
const opened = (shape, by) => openedBy(solid(shape), by);
const boxOf = (shape) => { const b = bounds(shape); return [b.min_x, b.min_y, b.max_x, b.max_y]; };

// A slab as drawn: its outline and, along its middle, its top, and which of
// the stretches between its rows are stairs.
const slabOf = (plan) => plan.parts.map((part) => {
  const rows = slabRows(plan, part);
  const outline = rows.slice(1).reduce((shape, row, k) => union(shape, [[[rows[k].l, rows[k].r, row.r, row.l]]]), []);
  const flights = [];
  rows.slice(1).forEach((row, k) => {
    const rise = row.zTop - rows[k].zTop;
    if (Math.abs(rise) <= STAIRS_SLOPE * Math.hypot(row.c[0] - rows[k].c[0], row.c[1] - rows[k].c[1])) return;
    if (flights.at(-1)?.to === k && flights.at(-1).rise * rise > 0) Object.assign(flights.at(-1), { to: k + 1, rise: flights.at(-1).rise + rise });
    else flights.push({ from: k, to: k + 1, rise });
  });
  const stairs = rows.slice(1).map((_, k) => flights.some(({ from, to, rise }) => k >= from && k < to && Math.abs(rise) > STAIRS_RISE_M));
  return { key: plan.key, outline, rows, stairs };
});
// The point nearest to p of a slab's stretches that count, on the flat or on
// its stairs: its top there, and how far p lies outside its edge.
function nearestOn({ rows, stairs }, [x, y], counts = () => true, onStairs = false) {
  let best = null;
  for (let k = 1; k < rows.length; k += 1) {
    const [a, b] = [rows[k - 1], rows[k]];
    if (stairs[k - 1] !== onStairs || !counts(a) || !counts(b)) continue;
    const u = [b.c[0] - a.c[0], b.c[1] - a.c[1]];
    const t = Math.max(0, Math.min(1, ((x - a.c[0]) * u[0] + (y - a.c[1]) * u[1]) / (u[0] ** 2 + u[1] ** 2 || 1)));
    const off = Math.hypot(x - a.c[0] - t * u[0], y - a.c[1] - t * u[1]);
    if (!best || off < best.off) best = { off, z: a.zTop + t * (b.zTop - a.zTop), half: Math.hypot(a.l[0] - a.r[0], a.l[1] - a.r[1]) / 2 };
  }
  return best && { z: best.z, off: Math.max(0, best.off - best.half), middle: best.off };
}
const topOf = (slabs, p) => slabs.map((slab) => nearestOn(slab, p)).filter(Boolean).reduce((best, at) => (at.off < best.off ? at : best)).z;
// Between slabs, each counts by how near it is: from edge to edge of two the
// top is one even slope, and two terraces that meet have one height there.
function topBetween(slabs, p, counts) {
  let sum = 0, weights = 0;
  for (const slab of slabs) {
    const at = nearestOn(slab, p, counts);
    if (!at || at.off >= 2 * TERRACE_REACH_M) continue;
    const weight = 1 / Math.max(at.off, 1e-3) - 1 / (2 * TERRACE_REACH_M);
    sum += weight * at.z;
    weights += weight;
  }
  return sum / weights;
}

/** plans: the drawn decks; levelOf(key): the cells on a walkway's level, runs
 * [j, i0, i1], or none; buildings: their outlines; steps: the mapped
 * flights of steps [{ line, width_m }], open where the level is not read. Returns [{ key, area,
 * area_m2, left_out_m2 (of the level, drawn by nothing: too small or narrow),
 * runs_on (whether the level goes on past TERRACE_REACH_M, where it was read
 * to), solids }], each solid closed. */
export function deckTerraces({ plans, levelOf, buildings, steps = [] }) {
  if (!plans.some(({ key }) => levelOf(key)?.length)) return [];
  const walls = new BoxIndex();
  for (const shape of buildings) if (shape.length) walls.add(boxOf(shape), shape);
  const slabs = new Map(plans.filter((plan) => plan.parts?.length).map((plan) => [plan.key, slabOf(plan)]));
  const terraces = [], all = [...slabs.values()].flat();
  for (const { key, line } of plans) {
    const level = levelOf(key), own = slabs.get(key);
    if (!level?.length || !own) continue;
    // Its cells beside the flat, not those beside stairs of its own.
    const from = (p, stairs) => Math.min(...own.map((slab) => nearestOn(slab, p, undefined, stairs)?.middle ?? Infinity));
    const flat = level.flatMap(([j, a, b]) => Array.from({ length: b - a + 1 }, (_, k) => [j, a + k])).filter(([j, i]) => from([i + 0.5, j + 0.5], false) <= from([i + 0.5, j + 0.5], true) + 1e-6 && from([i + 0.5, j + 0.5], false) < Infinity);
    if (!flat.length) continue;
    const cellsOf = (runs) => union(runs.flatMap(([j, a, b]) => rectangle(a, j, b + 1, j + 1)), []);
    const read = cellsOf(level);
    const round = grow(boxOf(read), WALL_GAP_M), near = walls.near(round).reduce(union, []);
    const here = (shape, by = 0) => { const [x0, y0, x1, y1] = boxOf(shape); return x0 <= round[2] + by && x1 >= round[0] - by && y0 <= round[3] + by && y1 >= round[1] - by; };
    // With the slabs at its height and the terraces drawn before it.
    // Its height is theirs whose slab or own level touches this level: not that of a plaza across a gap.
    const beside = new Set(level.flatMap(([j, a, b]) => [-1, 0, 1].flatMap((dj) => Array.from({ length: b - a + 3 }, (_, k) => `${a - 1 + k},${j + dj}`))));
    const touches = (slab) => slab.rows.some((row) => [row.l, row.c, row.r].some(([x, y]) => beside.has(`${Math.floor(x)},${Math.floor(y)}`))) || (levelOf(slab.key) ?? []).some(([j, a, b]) => Array.from({ length: b - a + 1 }, (_, k) => a + k).some((i) => beside.has(`${i},${j}`)));
    const slabsNear = all.filter(({ outline }) => outline.length && here(outline, 2 * TERRACE_REACH_M)), slabsBeside = slabsNear.filter((slab) => own.includes(slab) || touches(slab));
    const atLevel = new Set(slabsNear.flatMap(({ rows }) => rows).filter((row) => Math.abs(row.zTop - topOf(own, row.c)) <= DECK_THICKNESS_M));
    const drawn = slabsNear.filter(({ outline, rows }) => here(outline) && rows.some((row) => atLevel.has(row))).map(({ outline }) => outline);
    const taken = [...drawn.map((outline) => shrunkBy(outline, LAP_M)), ...terraces.map((other) => other.area).filter(here)].reduce(union, []);
    const around = [taken, ...drawn].reduce(union, []);
    // Its free edges straight, once no single cell sticks out: each lies in a square of four on the level, a slab or a building.
    const on = new Set(flat.map(([j, i]) => `${i},${j}`)), other = union(around, near), seen = new Map();
    const stands = (i, j) => {
      const id = `${i},${j}`;
      if (!seen.has(id)) seen.set(id, on.has(id) || pointInMultiPolygon([i + 0.5, j + 0.5], other));
      return seen.get(id);
    };
    const wide = (i, j) => [i - 1, i].some((x) => [j - 1, j].some((y) => stands(x, y) && stands(x + 1, y) && stands(x, y + 1) && stands(x + 1, y + 1)));
    const floor = cellsOf(cellRuns([...on].map((id) => id.split(",").map(Number)).filter(([i, j]) => wide(i, j)).map(([i, j]) => [j, i]).sort((a, b) => a[0] - b[0] || a[1] - b[1])));
    const cells = canonicalMultiPolygon(floor.map((rings) => rings.map((ring) => thinned(ring, EDGE_M)).filter((ring) => ring.length > 2)).filter((rings) => rings.length), { label: `the level of ${key}` });
    if (!cells.length) continue;
    // Up to the walls: what closing it with them fills beside it.
    let shape = difference(intersect(closedBy(union(cells, near), WALL_GAP_M / 2), grown(cells, WALL_GAP_M)), near);
    // Wide enough to walk, together with what is round it, and drawn where that is not.
    shape = difference(opened(union(shape, around), NARROW_M / 2), taken);
    // Less the bare lap round a slab with nothing beside it.
    shape = intersect(opened(shape, LAP_M), grown(cells, WALL_GAP_M));
    shape = shape.filter((polygon) => area([polygon]) >= SMALL_M2);
    // Its small gaps, whatever closes them: itself, a wall or a slab.
    const gaps = [near, around].reduce(union, shape).flatMap(([, ...holes]) => holes).filter((hole) => Math.abs(signedRingArea(hole)) < SMALL_GAP_M2)
      .map((hole) => grown([[[...hole].reverse()]], LAP_M / 2)).filter((gap) => area(intersect(gap, shape)) > 0);
    // The flights of steps, where they run through cells that are not on the level.
    const flights = steps.filter(({ line }) => here([[line]])).flatMap(({ line, width_m }) => line.slice(1).flatMap((q, k) => offLevel(line[k], q, stands).flatMap((stretch) => ribbonParts(stretch, width_m, `the steps in ${key}`, { caps: [false, false] }))));
    shape = difference(gaps.reduce(union, shape), [near, ...flights].reduce(union, []));
    // And no neck they leave only centimetres wide.
    if (flights.length) shape = opened(shape, LAP_M / 2);
    shape = shape.filter((polygon) => area([polygon]) >= SMALL_M2).map((rings) => rings.map((ring) => thinned(ring, OUTLINE_M)).filter((ring) => ring.length > 2)).filter((rings) => rings.length);
    shape = canonicalMultiPolygon(shape, { label: `the terrace of ${key}`, round: true });
    if (shape.length) terraces.push({ key, area: shape, area_m2: area(shape), level, line, left_out_m2: area(opened(difference(read, [near, around, shape].reduce(union, [])), LEFT_OUT_M / 2).filter((polygon) => area([polygon]) >= SMALL_M2)),
      solids: shape.map((polygon) => solidOf(key, polygon, (p) => topBetween(slabsBeside, p, (row) => atLevel.has(row)) - SINK_M)) });
  }
  // Cells at the end of the reach with no other's terrace or slab beside them.
  return terraces.map(({ level, line, ...terrace }) => {
    const elsewhere = [...terraces.filter(({ key }) => key !== terrace.key).map((other) => other.area), ...all.map(({ outline }) => outline)];
    return { ...terrace, runs_on: level.some(([j, a, b]) => [a, b].map((i) => [i + 0.5, j + 0.5]).some((p) => distanceToLine(p, line) > TERRACE_REACH_M - 1 && ![[1.5, 0], [-1.5, 0], [0, 1.5], [0, -1.5]].some(([x, y]) => elsewhere.some((shape) => pointInMultiPolygon([p[0] + x, p[1] + y], shape))))) };
  });
}

// The stretches from p to q whose cells do not stand on the level.
function offLevel(p, q, stands) {
  const n = Math.ceil(Math.hypot(q[0] - p[0], q[1] - p[1]) / 0.25), stretches = [];
  const at = (k) => [p[0] + (k / n) * (q[0] - p[0]), p[1] + (k / n) * (q[1] - p[1])];
  for (let k = 0, open = false; k < n; k += 1) {
    const [x, y] = at(k + 0.5), off = !stands(Math.floor(x), Math.floor(y));
    if (off && open) stretches.at(-1)[1] = at(k + 1);
    else if (off) stretches.push([at(k), at(k + 1)]);
    open = off;
  }
  return stretches;
}

// A ring without the points that lie within `by` of the line past them
// (Douglas-Peucker, from the two points farthest apart).
function thinned(ring, by) {
  const far = (from) => ring.reduce((best, p, k) => (Math.hypot(p[0] - ring[from][0], p[1] - ring[from][1]) > Math.hypot(ring[best][0] - ring[from][0], ring[best][1] - ring[from][1]) ? k : best), from);
  const a = far(0), b = far(a), kept = new Set([a, b]);
  const split = (from, to) => {
    let worst = null, off = by;
    for (let k = from + 1; k < to; k += 1) {
      const d = distanceToLine(ring[k % ring.length], [ring[from % ring.length], ring[to % ring.length]]);
      if (d > off) [worst, off] = [k, d];
    }
    if (worst == null) return;
    kept.add(worst % ring.length);
    split(from, worst);
    split(worst, to);
  };
  const [low, high] = a < b ? [a, b] : [b, a];
  split(low, high);
  split(high, low + ring.length);
  return ring.filter((_, k) => kept.has(k));
}

// Earcut leaves out a triangle of three points in one line: an edge without
// one gets it back, beside the two whose sides it closes.
function withFlat(triangles, edges) {
  const sides = new Map();
  for (const t of triangles) t.forEach((v, k) => { const id = [v, t[(k + 1) % 3]].sort().join(); if (!sides.delete(id)) sides.set(id, [v, t[(k + 1) % 3]]); });
  const border = new Set(edges.map((edge) => [...edge].sort().join())), loose = [...sides].filter(([id]) => !border.has(id)).map(([, side]) => side);
  const flat = edges.filter((edge) => !sides.has([...edge].sort().join())).flatMap(([a, b]) => {
    const beside = (v) => loose.filter((side) => side.includes(v)).map(([p, q]) => (p === v ? q : p)), c = beside(a).find((v) => beside(b).includes(v));
    if (c == null) return [];
    const runs = loose.find((side) => side.includes(a) && side.includes(c));
    return [runs[0] === a ? [c, a, b] : [a, c, b]];
  });
  return [...triangles, ...flat];
}

// Earcut may leave a triangle of three points in one line: it and its
// neighbour across its long side make two real ones.
function unflattened(triangles, points) {
  const twice = ([a, b, c]) => (points[b][0] - points[a][0]) * (points[c][1] - points[a][1]) - (points[b][1] - points[a][1]) * (points[c][0] - points[a][0]);
  const length = (a, b) => Math.hypot(points[a][0] - points[b][0], points[a][1] - points[b][1]);
  for (let turns = 0; turns < triangles.length; turns += 1) {
    const k = triangles.findIndex((t) => Math.abs(twice(t)) < 1e-6);
    if (k < 0) break;
    // As [a, m, b], m between a and b.
    const [a, m, b] = [0, 1, 2].map((e) => [0, 1, 2].map((i) => triangles[k][(e + i) % 3])).reduce((best, t) => (length(t[0], t[2]) > length(best[0], best[2]) ? t : best));
    const o = triangles.findIndex((t, i) => i !== k && t.includes(a) && t.includes(b));
    if (o < 0) break;
    const c = triangles[o].find((v) => v !== a && v !== b);
    triangles[k] = [a, m, c];
    triangles[o] = [m, b, c];
  }
  return triangles;
}

// Every side of a triangle where the top is not the straight line's is halved,
// in both triangles it bounds, until none is left (or shorter than a metre).
// A longer side of theirs is halved first, so that none gets ever thinner (Rivara).
function followed(triangles, points, topAt) {
  const sides = new Map(), id = (a, b) => (a < b ? `${a},${b}` : `${b},${a}`), all = new Set();
  const each = (t, act) => t.forEach((v, k) => act(id(v, t[(k + 1) % 3]), t));
  const add = (t) => { all.add(t); each(t, (side) => sides.set(side, [...(sides.get(side) ?? []), t])); };
  const drop = (t) => { all.delete(t); each(t, (side) => sides.set(side, sides.get(side).filter((o) => o !== t))); };
  triangles.forEach(add);
  const ends = (side) => side.split(",").map(Number), length = (side) => { const [a, b] = ends(side); return Math.hypot(points[a][0] - points[b][0], points[a][1] - points[b][1]); };
  const bent = (side) => {
    const [p, q] = ends(side).map((k) => points[k]), low = topAt(p), high = topAt(q);
    return length(side) >= 1 && [0.25, 0.5, 0.75].some((t) => Math.abs(topAt([p[0] + t * (q[0] - p[0]), p[1] + t * (q[1] - p[1])]) - low - t * (high - low)) > LEVEL_M);
  };
  const next = [...sides.keys()].filter(bent);
  while (next.length) {
    let side = next.at(-1);
    if (!sides.get(side).length) { next.pop(); continue; }
    for (let longer = side; longer; ) {
      side = longer;
      longer = sides.get(side).flatMap((t) => t.map((v, k) => id(v, t[(k + 1) % 3]))).filter((other) => length(other) > length(side) + 1e-9).sort((a, b) => length(b) - length(a))[0];
    }
    const [a, b] = ends(side), m = points.push([0, 1].map((k) => (points[a][k] + points[b][k]) / 2)) - 1, made = [id(a, m), id(m, b)];
    for (const t of sides.get(side)) {
      drop(t);
      for (const end of [a, b]) add(t.map((v) => (v === end ? m : v)));
      made.push(id(m, t.find((v) => v !== a && v !== b)));
    }
    next.push(...made.filter(bent));
  }
  return [...all];
}

export function solidOf(key, rings, topAt) {
  const points = rings.flat(), edges = [], holes = [];
  let start = 0;
  for (const ring of rings) {
    if (start) holes.push(start);
    ring.forEach((_, k) => edges.push([start + k, start + ((k + 1) % ring.length)]));
    start += ring.length;
  }
  const cap = earcut(points.flat(), holes);
  const top = followed(unflattened(withFlat(Array.from({ length: cap.length / 3 }, (_, k) => cap.slice(3 * k, 3 * k + 3)), edges), points), points, topAt);
  // Its border: the sides of one triangle only.
  const sides = new Map(top.flatMap((t) => t.map((v, k) => [`${v},${t[(k + 1) % 3]}`, [v, t[(k + 1) % 3]]])));
  const border = [...sides.values()].filter(([a, b]) => !sides.has(`${b},${a}`));
  const n = points.length, tops = points.map(topAt);
  const positions = [0, DECK_THICKNESS_M].flatMap((down) => points.map(([x, y], k) => [x, tops[k] - down, -y].map((v) => Math.round(v * 10000) / 10000)));
  const side = [...border.flatMap(([a, b]) => [[a, a + n, b], [b, a + n, b + n]]), ...top.map(([a, b, c]) => [a + n, c + n, b + n])];
  const faults = closedSolidFaults({ positions, triangles: [...top, ...side] });
  if (faults.length) throw new Error(`the terrace of ${key} is not a closed solid (solid-checks.mjs): ${faults.join("; ")}`);
  return { positions, groups: [{ colour: DECK_COLOUR_TOP, triangles: top }, { colour: DECK_COLOUR_SIDE, triangles: side }] };
}
