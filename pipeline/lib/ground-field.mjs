// The graded ground: one height for every point of the plane, read by every
// level, every quarter and every border (docs/GRADING.md, Heights only).
//
// The field is the survey plus a move D, both on a plan grid of spacing
// gridM / subdivision whose cells are split from south-west to north-east,
// as the survey's are (terrain-surface.mjs): the halved grid nests in the
// survey's, so where D is 0 the field is the survey exactly. It is handed to
// the ground mesher in the survey's place, so every owner of ground (road,
// area, terrain) reads the same function: a vertex shared by two owners has
// one height, and the field's bends are the grid's edges, which the mesher
// already finds (far-mesh.mjs, worstPoint).
//
// The road: the partition's road:vehicle shape, the vehicle roads' ribbons
// (the very polygons the partition's layer is made of: ribbonParts, round
// caps included) inside the place and out of the sea. Every corner of every
// field cell that shape touches, or a fit triangle does, is an anchor and
// takes the fit's height:
// the fit's first-drawn triangle over it (way-fit.mjs, surfaceAt), or, off
// the fit's triangles (the strip between their side and the ribbon's, a
// round cap past a way's end), from their nearest point within that way's
// half width and a cell's diagonal: the fit's own slope toward it (read
// over CARRY_BASE_M back into the fit) carried on within a cell's
// diagonal, fading to the nearest point's height by twice that. So every point of the road's
// ground lies in a field cell whose corners all carry the fit, and the
// brush starts outside it. Between its vertices the field is linear: where
// the fit bends inside a cell (its strips' creases, a plane carried past
// its side) the road lies off the fit by up to a few centimetres
// (docs/GRADING.md, Heights only). A corner
// within reach of an unbuilt stretch takes no extension unless a built
// travel line needs that same corner. Elsewhere on the unbuilt stretch
// there the road keeps the survey and is brushed in from the fit either side.
//
// Masks: a vertex in the sea or outside the place (or a cell its outline
// crosses) keeps the survey (D = 0), unless it is an anchor. So does one
// under a building, inside the cells its outline crosses, and in those cells
// too, except within NO_BANK_M of a road's anchor and SIDE_M along that
// building's walls from there. There no bank fits, and
// the brush runs on: the ground meets the wall at the brush's slope, the
// building stands on it there (buildings.mjs finishedGround), and what is
// left of the move is taken inside the outline, where nobody sees it.
//
// Walls (barrier=wall and retaining_wall) are not in the field: the brush
// runs past them as over open ground (docs/GRADING.md, Walls). Round E
// masked the cells a wall crossed: along an oblique wall the brush came
// down to that staircase in saw-teeth. Round G first held it to the wall's
// line instead; where a road's graded edge meets the wall (a road's cut
// 2.5 m deep beside one in a trial place) the road's own anchor cells, a 0.5 m
// staircase along the oblique edge, then stood a cell from the survey
// behind the wall, and the step between them showed as teeth along the
// wall. The step a retaining wall holds is the survey's; the road's cut
// meets it by the brush's bank, and the wall is drawn on the ground.
// Where that bank is large the large-move rule names it (ground-moves.mjs).
//
// The brush, every other vertex: each anchor's move faded by smoothstep
// over its reach (1.5 / slope times the move, at least least_reach_m),
// along the shortest path between free field vertices (eight neighbours;
// masks are not free, so the brush goes round buildings, never through
// them): the largest such raise, or where lowerings reach
// farther the largest lowering; each held within `slope` times the distance
// to the nearest mask, and to half a grid step short of the ground the
// opposite sign leads. Each of these changes by at most `slope` per unit of
// step between neighbours, so the brush is continuous and, along both grid
// axes, no steeper than `slope`: no field triangle of it is steeper than
// slope · √2 = max_slope. The exception is where there is no room: an
// anchor beside a mask (a road against the water),
// or beside the brush of an opposite move within a cell: the whole
// difference is taken in that one cell, a steep slope of ordinary ground
// triangles. The field is continuous everywhere, so the ground has no hole
// and no step.

import { outerSections } from "./way-check.mjs";
import { GRID_REACH, settleRoadGrid } from "./road-grid.mjs";
import { pointInRing } from "./geometry.mjs";
import { REACH_M } from "./reach.mjs";
import { boxOf } from "./way-geometry.mjs";
import { JOIN_SLOPE, MOVE_TOLERANCE_M, SOLID_ABOVE_M, SOLID_BELOW_M, STEP_SLOPE, hides, patchHeight } from "./pieces.mjs";

const ANCHOR = 1;
const MASK = 2;
// A vertex a hand-made piece owns (docs/PIECES.md).
const PIECE = 3;
// A vertex under a building, inside its outline's cells: the survey, and no
// hold on the brush outside, since the building hides the step.
const UNDER = 4;
// A building this near a road's edge leaves no room for a bank between them.
const NO_BANK_M = 2;
// The walls of such a building let the ground go this far from there, or its
// side walls would hold up the corners of its front.
const SIDE_M = 10;
// The side of the field's blocks, in vertices.
const BLOCK = 64;
// How far back into the fit its slope is read, to carry it past its side:
// half a metre, a field cell, well inside its outermost strip.
const CARRY_BASE_M = 0.5;
// An inland water is flattened when its outline's ground varies no more
// than this, or when most of the survey inside lies this close to the
// outline's lowest ground: still water, its outline mapped up on the bank.
// Every block that draws it has to see the whole of it for that (reach.mjs).
// Any other is named (docs/GRADING.md, Inland water).
export const WATER_EDGE_M = 1;
const STILL_M = 0.3;

export const FIELD_DEFAULTS = Object.freeze({
  // The field's grid: the survey's halved.
  subdivision: 2,
  // The brush's steepest slope on any field triangle (1 in 4).
  max_slope: 0.25,
  least_reach_m: 1,
  // Reaches are capped here (moves over 2.4 m); the cap is counted.
  most_reach_m: 20,
});

/** How far a change to what the field reads can move the ground: past a
 * road's fit (its strip, `widest` the widest road's width), a mask, a
 * water's outline or a survey vertex. A vertex takes the brush of anchors
 * within the most reach, held by masks and by the opposite brush as far off
 * (and a step), itself led by anchors and masks as far again; an anchor
 * reads the fit within a half width and a cell's diagonal of itself, and a
 * building's wall is let go by an anchor beside another part of it. */
export function fieldReach(gridM, widest) {
  const { subdivision, most_reach_m: most } = FIELD_DEFAULTS;
  const g = gridM / subdivision;
  return GRID_REACH + 2 * (most + g) + widest / 2 + g * Math.SQRT2 + CARRY_BASE_M + gridM + NO_BANK_M + SIDE_M;
}

const orient = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
const smooth = (t) => t * t * (3 - 2 * t);

// The point of triangle P ([x, y, z] corners) nearest p in plan: { d, z, at }.
export function nearestInTriangle(P, p) {
  const det = (P[1][0] - P[0][0]) * (P[2][1] - P[0][1]) - (P[2][0] - P[0][0]) * (P[1][1] - P[0][1]);
  if (det !== 0) {
    const b = ((p[0] - P[0][0]) * (P[2][1] - P[0][1]) - (P[2][0] - P[0][0]) * (p[1] - P[0][1])) / det;
    const c = ((P[1][0] - P[0][0]) * (p[1] - P[0][1]) - (p[0] - P[0][0]) * (P[1][1] - P[0][1])) / det;
    if (b >= 0 && c >= 0 && b + c <= 1) return { d: 0, z: (1 - b - c) * P[0][2] + b * P[1][2] + c * P[2][2], at: [p[0], p[1]] };
  }
  let best = null;
  for (let e = 0; e < 3; e += 1) {
    const [a, q] = [P[e], P[(e + 1) % 3]];
    const length2 = (q[0] - a[0]) ** 2 + (q[1] - a[1]) ** 2;
    const t = length2 === 0 ? 0 : Math.max(0, Math.min(1, ((p[0] - a[0]) * (q[0] - a[0]) + (p[1] - a[1]) * (q[1] - a[1])) / length2));
    const x = [a[0] + t * (q[0] - a[0]), a[1] + t * (q[1] - a[1])];
    const d = Math.hypot(p[0] - x[0], p[1] - x[1]);
    if (!best || d < best.d) best = { d, z: a[2] + t * (q[2] - a[2]), at: x };
  }
  return best;
}

// A binary max-heap of (key, item); of equal keys the lowest item first.
// Items are vertices in row order, so what is popped round a vertex does not
// hang on what else is in the heap.
function maxHeap() {
  const keys = [];
  const items = [];
  const above = (a, b) => keys[a] > keys[b] || (keys[a] === keys[b] && items[a] < items[b]);
  return {
    get size() { return keys.length; },
    push(key, item) {
      let k = keys.length;
      keys.push(key);
      items.push(item);
      while (k > 0) {
        const up = (k - 1) >> 1;
        if (!above(k, up)) break;
        [keys[up], keys[k]] = [keys[k], keys[up]];
        [items[up], items[k]] = [items[k], items[up]];
        k = up;
      }
    },
    pop() {
      const top = [keys[0], items[0]];
      const [lastKey, lastItem] = [keys.pop(), items.pop()];
      if (keys.length > 0) {
        keys[0] = lastKey;
        items[0] = lastItem;
        let k = 0;
        for (;;) {
          const [l, r] = [2 * k + 1, 2 * k + 2];
          let m = k;
          if (l < keys.length && above(l, m)) m = l;
          if (r < keys.length && above(r, m)) m = r;
          if (m === k) break;
          [keys[m], keys[k]] = [keys[k], keys[m]];
          [items[m], items[k]] = [items[k], items[m]];
          k = m;
        }
      }
      return top;
    },
  };
}

// The survey at the vertices of a grid k times finer than its own: a
// survey vertex, or on the survey's triangle around it (the grids nest;
// cells split from south-west to north-east): (i, j) → height, or null
// off the survey. The field's survey (gradedField) and the drawn ground's
// check (ground-cliffs.mjs) read it so.
export function surveyOnGrid(surface, k) {
  return (i, j) => {
    if (i % k === 0 && j % k === 0) return surface.vertexElevation(i / k, j / k);
    const [ci, cj] = [Math.floor(i / k), Math.floor(j / k)];
    const [u, v] = [(i - ci * k) / k, (j - cj * k) / k];
    const corners = u >= v ? [[1 - u, ci, cj], [u - v, ci + 1, cj], [v, ci + 1, cj + 1]] : [[1 - v, ci, cj], [v - u, ci, cj + 1], [u, ci + 1, cj + 1]];
    let sum = 0;
    for (const [w, a, b] of corners) {
      if (w === 0) continue;
      const h = surface.vertexElevation(a, b);
      if (h == null) return null;
      sum += w * h;
    }
    return sum;
  };
}

/**
 * surface: the survey (terrain-surface.mjs: vertexElevation(i, j) at plan
 * (i, j)·gridM, null without data); fit: fitWays' result (its mesh(), ways,
 * unbuilt); lines: { [source_key]: centre line } of the fitted ways (where
 * its unbuilt stretches lie); roads: the vehicle roads' polygons ([[ring]]
 * plan metres, as ribbonParts makes them: the partition's road:vehicle
 * layer); clip: the place's multipolygon; sea: the water inside it
 * (multipolygons, may be empty); buildings: footprints (multipolygons);
 * water: [{ source_key, shape (multipolygon) }], the
 * inland waters (ponds, lakes, reservoirs) to lie flat; pieces: [{ id,
 * footprint (multipolygon), patches }] (pieces.mjs pieceGround), the
 * place's hand-made pieces, each owning the ground inside its footprint
 * (docs/PIECES.md). Returns a surface
 * for the mesher ({ gridM, subdivision, vertexElevation(i, j) on the field's
 * grid }), `coarse` (the field's ground at the survey's own vertices,
 * subdivision 1, nowhere above the field: for levels that share no border
 * with level 0), kindAt(p),
 * moveAt(p), pieces (each piece's join with the ground round it) and stats.
 */
export function gradedField({ surface, gridM, fit, lines = {}, roads, clip, sea = [], buildings = [], water = [], pieces = [], ends = [], settings = {} }, read = solve => solve()) {
  const { subdivision: k, max_slope: maxSlope, least_reach_m: least, most_reach_m: most } = { ...FIELD_DEFAULTS, ...settings };
  const g = gridM / k;
  // The brush's slope per unit of grid step, so a field triangle's is at most maxSlope.
  const slope = maxSlope / Math.SQRT2;
  // What moves the ground: the roads and the inland water (Inland water),
  // each as polygons.
  // Nothing outside the place moves, and the map extract reaches far past it
  // (a road 50 km off is in it too), so of the roads and the water only what
  // lies by the place counts, a piece wherever it lies.
  const pad = most + 4 * g;
  const boxOf = (polygon) => {
    let [a0, b0, a1, b1] = [Infinity, Infinity, -Infinity, -Infinity];
    for (const ring of polygon) for (const [x, y] of ring) [a0, b0, a1, b1] = [Math.min(a0, x), Math.min(b0, y), Math.max(a1, x), Math.max(b1, y)];
    return [a0, b0, a1, b1];
  };
  const places = clip.map(boxOf).map(([a0, b0, a1, b1]) => [a0 - pad, b0 - pad, a1 + pad, b1 + pad]);
  const byPlace = (polygon) => {
    const [a0, b0, a1, b1] = boxOf(polygon);
    return places.map(([p0, q0, p1, q1]) => [Math.max(a0, p0), Math.max(b0, q0), Math.min(a1, p1), Math.min(b1, q1)]).filter(([a, b, c, d]) => a <= c && b <= d);
  };
  const sources = [...[...roads, ...water.flatMap((w) => w.shape)].flatMap(byPlace), ...pieces.flatMap((p) => p.footprint).map(boxOf)];
  // The box: all of them and the most reach beyond, in field vertices.
  let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const [a0, b0, a1, b1] of sources) [x0, y0, x1, y1] = [Math.min(x0, a0), Math.min(y0, b0), Math.max(x1, a1), Math.max(y1, b1)];
  const [i0, j0] = [Math.floor((x0 - pad) / g), Math.floor((y0 - pad) / g)];
  const [nx, ny] = sources.length === 0 ? [0, 0] : [Math.ceil((x1 + pad) / g) - i0 + 1, Math.ceil((y1 + pad) / g) - j0 + 1];
  // Of the box, only the blocks of BLOCK × BLOCK vertices within twice the
  // pad of a road or a water are held (a place of several areas apart, or a long
  // diagonal road, leaves most of its box far from any road): every vertex
  // the field can move lies within the most reach of a road, and every
  // path the brush and its limits read from one lies within as far again
  // (the box's own edge already cut paths beyond the pad). A held vertex's
  // index is its rank in the box's row order, so every loop visits the
  // vertices in the order it did over the whole box.
  const [bx, by] = [Math.ceil(nx / BLOCK), Math.ceil(ny / BLOCK)];
  const kept = new Uint8Array(bx * by);
  for (const [a0, b0, a1, b1] of sources) {
    const block = (v, low, n) => Math.max(0, Math.min(n - 1, Math.floor((Math.floor(v / g) - low) / BLOCK)));
    for (let J = block(b0 - 2 * pad, j0, by); J <= block(b1 + 2 * pad, j0, by); J += 1) for (let I = block(a0 - 2 * pad, i0, bx); I <= block(a1 + 2 * pad, i0, bx); I += 1) kept[J * bx + I] = 1;
  }
  // Per box row and block column, the index of the row's first vertex in that block (−1: not held).
  const rowStart = new Int32Array(new SharedArrayBuffer(ny * bx * 4)).fill(-1);
  let count = 0;
  for (let r = 0; r < ny; r += 1) {
    for (let I = 0; I < bx; I += 1) {
      if (!kept[Math.floor(r / BLOCK) * bx + I]) continue;
      rowStart[r * bx + I] = count;
      count += Math.min(BLOCK, nx - I * BLOCK);
    }
  }
  const vi = new Int32Array(count);
  const vj = new Int32Array(count);
  for (let r = 0; r < ny; r += 1) {
    for (let I = 0; I < bx; I += 1) {
      const start = rowStart[r * bx + I];
      if (start < 0) continue;
      for (let u = 0; u < Math.min(BLOCK, nx - I * BLOCK); u += 1) [vi[start + u], vj[start + u]] = [i0 + I * BLOCK + u, j0 + r];
    }
  }
  const box = { i0, j0, nx, ny, bx, rowStart };
  const { inBox, at } = heldVertices(box);
  const ij = (c) => [vi[c], vj[c]];

  // The survey at a field vertex (surveyOnGrid).
  const surveyAt = surveyOnGrid(surface, k);

  // Cache the solved vertex arrays. Recreate every query on this build's
  // grid and run the piece, movement and shipped-surface checks as usual.
  const grid = { box, g, k, slope, least, most, i0, j0, nx, ny, count, inBox, at, ij, surveyAt };
  const state = read(() =>
    solveField(grid, { fit, lines, roads, clip, sea, buildings, water, pieces, ends }), count);
  // The moves in memory every thread that meshes reads (openField).
  const moves = new Float32Array(new SharedArrayBuffer(state.D.byteLength));
  moves.set(state.D);
  return fieldQueries(grid, { ...state, D: moves }, surface, gridM, pieces);
}

// Whether the field holds vertex (i, j), and its index there.
function heldVertices({ i0, j0, nx, ny, bx, rowStart }) {
  return {
    inBox: (i, j) => i >= i0 && j >= j0 && i < i0 + nx && j < j0 + ny && rowStart[(j - j0) * bx + Math.floor((i - i0) / BLOCK)] >= 0,
    at: (i, j) => rowStart[(j - j0) * bx + Math.floor((i - i0) / BLOCK)] + ((i - i0) % BLOCK),
  };
}

// The field's two grounds from the survey and its moves D: at its own
// vertices, and for the coarse levels (gradedField's `coarse`).
function fieldGround({ inBox, at }, D, surface, surveyAt, k) {
  const moveOf = (i, j) => (inBox(i, j) ? D[at(i, j)] : 0);
  return {
    moveOf,
    vertexElevation(i, j) {
      const s = surveyAt(i, j);
      return s == null ? null : s + moveOf(i, j);
    },
    coarseElevation(i, j) {
      const s = surface.vertexElevation(i, j);
      if (s == null) return null;
      let least = Infinity;
      for (let dj = 1 - k; dj < k; dj += 1) for (let di = 1 - k; di < k; di += 1) least = Math.min(least, moveOf(k * i + di, k * j + dj));
      return s + least;
    },
  };
}

/** The ground another thread solved (a field's or its coarse levels'
 * `shared`), on the same memory, over the same survey opened there. */
export function openField({ kind, box, D, k, gridM }, surface) {
  const ground = fieldGround(heldVertices(box), D, surface, surveyOnGrid(surface, k), k);
  return kind === "coarse"
    ? { gridM, subdivision: 1, vertexElevation: ground.coarseElevation }
    : { gridM: gridM / k, subdivision: k, vertexElevation: ground.vertexElevation };
}

function solveField(grid, { fit, lines, roads, clip, sea, buildings, water, pieces, ends }) {
  const { g, k, slope, least, most, i0, j0, nx, ny, count, inBox, at, ij, surveyAt } = grid;
  const widthOf = new Map(fit.ways.map((w) => [w.source_key, w.width_m]));
  const widest = Math.max(0, ...widthOf.values());
  const extend = (key) => (widthOf.get(key) ?? widest) / 2 + g * Math.SQRT2;
  const kind = new Uint8Array(count);
  const D = new Float32Array(count);
  // Whose move each anchor is (docs/GRADING.md, Large moves): the way whose
  // fit gives its height (the nearest way's, for a corner between two),
  // or the inland water it lies flat for; an index into `owners`, −1 none.
  const owner = new Int32Array(count).fill(-1);
  const owners = [];
  const ownerIndex = new Map();
  const ownerOf = (key) => {
    if (!ownerIndex.has(key)) {
      ownerIndex.set(key, owners.length);
      owners.push(key);
    }
    return ownerIndex.get(key);
  };
  const inRoad = new Uint8Array(count);
  // The piece each vertex lies in (an index into `pieces`), −1 none.
  const pieceOf = new Int16Array(count).fill(-1);
  const roadCorner = new Uint8Array(count);
  // Whole rows of a multipolygon's inside (even-odd, on each row's line):
  // visit(i, j) for every field vertex inside.
  const fill = (polygon, visit) => {
    let [ya, yb] = [Infinity, -Infinity];
    for (const ring of polygon) for (const p of ring) [ya, yb] = [Math.min(ya, p[1]), Math.max(yb, p[1])];
    for (let j = Math.max(j0, Math.ceil(ya / g)); j <= Math.min(j0 + ny - 1, Math.floor(yb / g)); j += 1) {
      const y = j * g;
      const xs = [];
      for (const ring of polygon) {
        for (let e = 0; e < ring.length; e += 1) {
          const [p, q] = [ring[e], ring[(e + 1) % ring.length]];
          if ((p[1] > y) === (q[1] > y)) continue;
          xs.push(p[0] + ((y - p[1]) * (q[0] - p[0])) / (q[1] - p[1]));
        }
      }
      xs.sort((a, b) => a - b);
      for (let m = 0; m + 1 < xs.length; m += 2) {
        for (let i = Math.max(i0, Math.ceil(xs[m] / g)); i <= Math.min(i0 + nx - 1, Math.floor(xs[m + 1] / g)); i += 1) visit(i, j);
      }
    }
  };
  // Every grid cell (by its south-west corner) segment ab passes through or touches.
  const cellsMet = (a, b, visit) => {
    const [ia, ib] = [Math.floor(Math.min(a[0], b[0]) / g), Math.floor(Math.max(a[0], b[0]) / g)];
    const [ja, jb] = [Math.floor(Math.min(a[1], b[1]) / g), Math.floor(Math.max(a[1], b[1]) / g)];
    const d = [b[0] - a[0], b[1] - a[1]];
    for (let i = ia; i <= ib; i += 1) {
      for (let j = ja; j <= jb; j += 1) {
        // Does the segment meet cell [i, i+1] × [j, j+1] (Liang–Barsky)?
        let [t0, t1] = [0, 1];
        const ok = [[-d[0], a[0] - i * g], [d[0], (i + 1) * g - a[0]], [-d[1], a[1] - j * g], [d[1], (j + 1) * g - a[1]]].every(([p, q]) => {
          if (p === 0) return q >= 0;
          const t = q / p;
          if (p < 0) t0 = Math.max(t0, t);
          else t1 = Math.min(t1, t);
          return t0 <= t1;
        });
        if (ok) visit(i, j);
      }
    }
  };
  const cellCorners = (i, j) => [[i, j], [i + 1, j], [i, j + 1], [i + 1, j + 1]].filter(([a, b]) => inBox(a, b));
  const cellsAlong = (a, b, visit) => cellsMet(a, b, (i, j) => cellCorners(i, j).forEach(([p, q]) => visit(p, q)));
  const edgesOf = (polygon, visit) => {
    for (const ring of polygon) for (let e = 0; e < ring.length; e += 1) visit(ring[e], ring[(e + 1) % ring.length]);
  };
  const mark = (array) => (i, j) => {
    if (inBox(i, j)) array[at(i, j)] = 1;
  };
  const mask = (i, j) => {
    if (inBox(i, j)) kind[at(i, j)] = MASK;
  };
  const waters = [];
  const stats = { subdivision: k, grid_m: g, vertices: count, box_vertices: nx * ny, anchors_on_fit: 0, anchors_extended: 0, road_unbuilt: 0, road_without_fit: 0, masked: 0, brushed: 0, reach_capped: 0, largest_move_m: 0 };

  if (count > 0) {
    // The road: the vehicle ribbons inside the place, out of the sea; the
    // corners of every cell it touches: the cells round a vertex inside, and
    // a cell a ribbon's edge crosses with a corner in the place.
    for (const polygon of roads) fill(polygon, mark(inRoad));
    const inPlace = new Uint8Array(count);
    for (const polygon of clip) fill(polygon, mark(inPlace));
    const wet = new Uint8Array(count);
    for (const polygon of sea) fill(polygon, mark(wet));
    for (let c = 0; c < count; c += 1) if (!inPlace[c] || wet[c]) inRoad[c] = 0;
    for (let c = 0; c < count; c += 1) {
      if (!inRoad[c]) continue;
      const [i, j] = ij(c);
      for (let dj = -1; dj <= 1; dj += 1) for (let di = -1; di <= 1; di += 1) if (inBox(i + di, j + dj)) roadCorner[at(i + di, j + dj)] = 1;
    }
    for (const polygon of roads) {
      edgesOf(polygon, (a, b) => cellsMet(a, b, (i, j) => {
        const corners = cellCorners(i, j);
        if (corners.some(([p, q]) => inPlace[at(p, q)] && !wet[at(p, q)])) for (const [p, q] of corners) roadCorner[at(p, q)] = 1;
      }));
    }

    // Under the buildings; the cells an outline crosses are settled once the
    // roads' anchors are known (below).
    const outline = new Uint8Array(count);
    const mapped = buildings.flat();
    for (const polygon of mapped) fill(polygon, (i, j) => { if (inBox(i, j)) kind[at(i, j)] = UNDER; });
    for (const polygon of mapped) edgesOf(polygon, (a, b) => cellsAlong(a, b, (i, j) => { if (inBox(i, j)) [outline[at(i, j)], kind[at(i, j)]] = [1, 0]; }));
    // The masks: the sea, outside the place.
    for (let c = 0; c < count; c += 1) if (!inPlace[c]) kind[c] = MASK;
    for (const polygon of sea) {
      fill(polygon, mask);
      edgesOf(polygon, (a, b) => cellsAlong(a, b, mask));
    }
    for (const polygon of clip) edgesOf(polygon, (a, b) => cellsAlong(a, b, mask));

    // The fit's heights at the road's corners: its first-drawn triangle
    // over each.
    const mesh = fit.mesh();
    // An unbuilt side road can overlap a through road. Its unbuilt
    // stretch must not take a corner away from a built travel line.
    const travelCorner = new Uint8Array(count);
    for (const { points, cyclic } of mesh.travel ?? []) {
      for (let i = 0; i < points.length - (cyclic ? 0 : 1); i++) {
        cellsAlong(points[i], points[(i + 1) % points.length], mark(travelCorner));
      }
    }
    const T = mesh.triangles;
    const corner = (t, m) => [mesh.x[T[3 * t + m]], mesh.y[T[3 * t + m]], mesh.z[T[3 * t + m]]];
    const fitted = new Uint8Array(count);
    const height = new Float64Array(count);
    // The fit's own triangles are road too, where they reach past the
    // ribbons' outline (a junction's flare in a trial place, 2026-11-13,
    // an edge line read through a cell with a corner on the bank 1.2 m up,
    // a change of grade of 0.42): every corner of every cell an edge of
    // theirs crosses, and every vertex inside one, in the place and out of
    // the sea.
    const dry = (c) => inPlace[c] && !wet[c];
    for (let t = 0; t < T.length / 3; t += 1) {
      for (let m = 0; m < 3; m += 1) {
        cellsMet(corner(t, m), corner(t, (m + 1) % 3), (i, j) => {
          const corners = cellCorners(i, j);
          if (corners.some(([a, b]) => dry(at(a, b)))) for (const [a, b] of corners) roadCorner[at(a, b)] = 1;
        });
      }
    }
    for (let t = 0; t < T.length / 3; t += 1) {
      const P = [0, 1, 2].map((m) => corner(t, m));
      const area = orient(P[0], P[1], P[2]);
      if (area === 0) continue;
      const eps = -1e-9 * Math.abs(area);
      for (let i = Math.ceil(Math.min(P[0][0], P[1][0], P[2][0]) / g); i <= Math.floor(Math.max(P[0][0], P[1][0], P[2][0]) / g); i += 1) {
        for (let j = Math.ceil(Math.min(P[0][1], P[1][1], P[2][1]) / g); j <= Math.floor(Math.max(P[0][1], P[1][1], P[2][1]) / g); j += 1) {
          if (!inBox(i, j)) continue;
          const c = at(i, j);
          if (fitted[c] || !(roadCorner[c] || dry(c))) continue;
          const p = [i * g, j * g];
          const w = [orient(P[1], P[2], p) / area, orient(P[2], P[0], p) / area, orient(P[0], P[1], p) / area];
          if (w.some((x) => x * Math.abs(area) < eps)) continue;
          roadCorner[c] = 1;
          fitted[c] = 1;
          height[c] = w[0] * P[0][2] + w[1] * P[1][2] + w[2] * P[2][2];
          owner[c] = ownerOf(mesh.triangleWay[t]);
          stats.anchors_on_fit += 1;
        }
      }
    }
    // The stretches the fit leaves unbuilt, as pieces of centre line.
    const unbuilt = [];
    for (const { source_key: key, from_m: from, to_m: to } of fit.unbuilt ?? []) {
      const line = lines[key];
      if (!line || !(to > from)) continue;
      let along = 0;
      for (let e = 1; e < line.length; e += 1) {
        const [a, b] = [line[e - 1], line[e]];
        const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
        const [s, t] = [Math.max(from, along), Math.min(to, along + length)];
        const point = (u) => [a[0] + ((u - along) / length) * (b[0] - a[0]), a[1] + ((u - along) / length) * (b[1] - a[1]), 0];
        if (t >= s && length > 0) unbuilt.push({ a: point(s), b: point(t), reach: extend(key) });
        along += length;
      }
    }
    const nearUnbuilt = (p) => unbuilt.some(({ a, b, reach }) => nearestInTriangle([a, b, b], p).d <= reach);
    // Off the fit's triangles: the nearest point of them within its way's
    // half width and a cell's diagonal; the triangles by 4 m cells.
    const grid = new Map();
    const bounds = new Float64Array((T.length / 3) * 4); // each triangle's west, south, east, north
    for (let t = 0; t < T.length / 3; t += 1) {
      const P = [0, 1, 2].map((m) => corner(t, m));
      bounds.set([Math.min(...P.map((p) => p[0])), Math.min(...P.map((p) => p[1])), Math.max(...P.map((p) => p[0])), Math.max(...P.map((p) => p[1]))], 4 * t);
      for (let i = Math.floor(Math.min(...P.map((p) => p[0])) / 4); i <= Math.floor(Math.max(...P.map((p) => p[0])) / 4); i += 1) {
        for (let j = Math.floor(Math.min(...P.map((p) => p[1])) / 4); j <= Math.floor(Math.max(...P.map((p) => p[1])) / 4); j += 1) {
          const key = `${i},${j}`;
          if (!grid.has(key)) grid.set(key, []);
          grid.get(key).push(t);
        }
      }
    }
    const reachOut = widest / 2 + g * Math.SQRT2;
    for (let c = 0; c < count; c += 1) {
      {
        const [i, j] = ij(c);
        if (!roadCorner[c] || fitted[c]) continue;
        const p = [i * g, j * g];
        if (!travelCorner[c] && nearUnbuilt(p)) {
          stats.road_unbuilt += 1;
          continue;
        }
        // The nearest point of each way's fit within its reach.
        const nearest = new Map();
        const seen = new Set();
        for (let a = Math.floor((p[0] - reachOut) / 4); a <= Math.floor((p[0] + reachOut) / 4); a += 1) {
          for (let b = Math.floor((p[1] - reachOut) / 4); b <= Math.floor((p[1] + reachOut) / 4); b += 1) {
            for (const t of grid.get(`${a},${b}`) ?? []) {
              if (seen.has(t)) continue;
              seen.add(t);
              const key = mesh.triangleWay[t];
              // Most lie too far off for their bounds alone to reach (a
              // micrometre over, for the rounding of the distance below).
              const reach = extend(key) + 1e-6;
              if (p[0] < bounds[4 * t] - reach || p[1] < bounds[4 * t + 1] - reach || p[0] > bounds[4 * t + 2] + reach || p[1] > bounds[4 * t + 3] + reach) continue;
              const q = nearestInTriangle([0, 1, 2].map((m) => corner(t, m)), p);
              const known = nearest.get(key);
              if (q.d <= extend(key) && (!known || q.d < known.d || (q.d === known.d && t < known.t))) nearest.set(key, { ...q, t });
            }
          }
        }
        if (nearest.size === 0) {
          stats.road_without_fit += 1;
          continue;
        }
        // From each: within a cell's diagonal of the fit, its own slope
        // carried on from the nearest point toward this one (a field cell
        // across the fit's side then holds the fit's tilt across it),
        // fading to the nearest point's height by twice that (the round cap
        // past a way's end, level along it). The slope is the fit's own over
        // CARRY_BASE_M back into it along the same line, read on its
        // surface: a junction's sliver triangle's plane, carried on instead,
        // rose or fell up to 2.4 m in a cell (a trial place, 2026-11-13).
        // Where several ways' fits are within reach (a way ending beside
        // another it does not join, two ramps side by side), each one's
        // height is weighed by 1 / d − 1 / reach: the nearest way's
        // height at its side, falling to nothing at the end of its reach,
        // so the ground between two ways at different heights ramps from
        // one to the other instead of stepping where one is nearer than
        // the other (a way's end 2 m from another's side, 0.7 m apart in
        // height: a step of 0.7 m in half a metre).
        let [sum, weights] = [0, 0];
        let heaviest = null;
        for (const [key, best] of [...nearest].sort((x, y) => (x[0] < y[0] ? -1 : 1))) {
          const u = [(p[0] - best.at[0]) / best.d, (p[1] - best.at[1]) / best.d];
          let slope = 0;
          for (let base = CARRY_BASE_M; base >= CARRY_BASE_M / 4; base /= 2) {
            const inner = fit.heightAt(key, [best.at[0] - base * u[0], best.at[1] - base * u[1]]);
            if (inner == null) continue;
            slope = (best.z - inner) / base;
            break;
          }
          const w = Math.max(0, Math.min(1, 2 - best.d / (g * Math.SQRT2)));
          const weight = 1 / Math.max(best.d, 1e-6) - 1 / extend(key);
          if (nearest.size > 1 && !(weight > 0)) continue;
          sum += (nearest.size > 1 ? weight : 1) * (best.z + w * slope * best.d);
          weights += nearest.size > 1 ? weight : 1;
          if (!heaviest || (nearest.size > 1 ? weight : 1) > heaviest.weight) heaviest = { key, weight: nearest.size > 1 ? weight : 1 };
        }
        if (!(weights > 0)) {
          stats.road_without_fit += 1;
          continue;
        }
        fitted[c] = 1;
        height[c] = sum / weights;
        owner[c] = ownerOf(heaviest.key);
        stats.anchors_extended += 1;
      }
    }
    const outer = mesh.sections && outerSections(mesh, {
      lines, widths: Object.fromEntries(widthOf), unbuilt: fit.unbuilt,
    }, g);
    stats.travel_grid = settleRoadGrid({ g, at, inBox }, mesh.travel ?? [], height, fitted, outer);
    for (let c = 0; c < count; c += 1) {
      if (!fitted[c]) continue;
      const [i, j] = ij(c);
      const s = surveyAt(i, j);
      if (s == null) continue;
      kind[c] = ANCHOR;
      D[c] = height[c] - s;
    }

    const groundAt = (x, y) => {
      const [i, j] = [Math.round(x / g), Math.round(y / g)];
      const s = surveyAt(i, j);
      // (An outline reaches on outside the place, where nothing is held and nothing moves.)
      return s == null ? null : s + (inBox(i, j) ? D[at(i, j)] : 0);
    };

    // Inland water (docs/GRADING.md, Inland water): ponds, lakes and
    // reservoirs lie flat at the lowest height on their mapped outline (the
    // ground there, every half metre: the survey, or a road's fit), every
    // vertex inside and every corner of a cell the outline crosses held
    // there, so the water is flat to its mapped edge and the bank is
    // brushed in outside it. One whose edge varies more than WATER_EDGE_M,
    // and whose survey inside is not still water at that height, keeps the
    // ground as it is and is named.
    for (const { source_key: key, shape } of water) {
      const heights = [];
      let lowest = null;
      for (const polygon of shape) for (const ring of polygon) for (let e = 0; e < ring.length; e += 1) {
        const [a, b] = [ring[e], ring[(e + 1) % ring.length]];
        const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
        for (let t = 0; t < length; t += g) {
          const p = [a[0] + ((b[0] - a[0]) * t) / length, a[1] + ((b[1] - a[1]) * t) / length];
          const h = groundAt(p[0], p[1]);
          if (h == null) continue;
          heights.push(h);
          if (lowest == null || h < lowest.h) lowest = { h, at: p };
        }
      }
      if (heights.length === 0) continue;
      const range = Math.max(...heights) - lowest.h;
      let [inside, still] = [0, 0];
      for (const polygon of shape) fill(polygon, (i, j) => {
        const s = surveyAt(i, j);
        if (s == null) return;
        inside += 1;
        if (Math.abs(s - lowest.h) <= STILL_M) still += 1;
      });
      const [west, south, east, north] = boxOf(shape.flat(2));
      const seenWhole = Math.hypot(east - west, north - south) <= REACH_M;
      const entry = { source_key: key, level_m: lowest.h, edge_range_m: range, at: lowest.at, flattened: range <= WATER_EDGE_M || (seenWhole && 2 * still > inside) };
      waters.push(entry);
      if (!entry.flattened) continue;
      const hold = (i, j) => {
        if (!inBox(i, j)) return;
        const v = at(i, j);
        if (kind[v] !== 0 || !inPlace[v] || wet[v]) return;
        const s = surveyAt(i, j);
        if (s == null) return;
        kind[v] = ANCHOR;
        D[v] = lowest.h - s;
        owner[v] = ownerOf(key);
      };
      for (const polygon of shape) {
        fill(polygon, hold);
        edgesOf(polygon, (a, b) => cellsAlong(a, b, hold));
      }
    }
    stats.waters_flattened = waters.filter((w) => w.flattened).length;

    // Pieces (docs/PIECES.md): every vertex inside a footprint is the
    // piece's, held out of the grading: a road's or a water's anchor there
    // gives way, and the brush neither starts from it nor passes through
    // it. Its height is laid after the brush (below).
    pieces.forEach((piece, n) => {
      for (const polygon of piece.footprint) fill(polygon, (i, j) => {
        if (!inBox(i, j)) return;
        const c = at(i, j);
        pieceOf[c] = n;
        kind[c] = PIECE;
        D[c] = 0;
        owner[c] = ownerOf(`piece:${piece.id}`);
      });
    });
    // Where a road runs right beside a building the ground between them
    // follows the road to the wall; elsewhere the outline keeps the survey,
    // and the bank before it its shape.
    const near = Math.floor(NO_BANK_M / g);
    const byRoad = (c) => {
      const [i, j] = ij(c);
      for (let dj = -near; dj <= near; dj += 1) for (let di = -near; di <= near; di += 1) {
        if (di * di + dj * dj <= near * near && inBox(i + di, j + dj) && kind[at(i + di, j + dj)] === ANCHOR) return true;
      }
      return false;
    };
    const open = new Uint8Array(count);
    for (const polygon of mapped) {
      const cells = new Set();
      edgesOf(polygon, (a, b) => cellsAlong(a, b, (i, j) => { if (inBox(i, j)) cells.add(at(i, j)); }));
      const fronts = [...cells].filter(byRoad).map(ij);
      if (fronts.length) for (const c of cells) {
        const [i, j] = ij(c);
        if (fronts.some(([di, dj]) => Math.hypot(i - di, j - dj) * g <= SIDE_M)) open[c] = 1;
      }
    }
    for (let c = 0; c < count; c += 1) if (outline[c] && kind[c] === 0 && !open[c]) kind[c] = MASK;
  }

  const steps = [[1, 0, g], [-1, 0, g], [0, 1, g], [0, -1, g], [1, 1, g * Math.SQRT2], [1, -1, g * Math.SQRT2], [-1, 1, g * Math.SQRT2], [-1, -1, g * Math.SQRT2]];

  // The brush: per sign, the largest |move| · smoothstep(1 − d / reach) over
  // the anchors, d the shortest path to each between free vertices (eight
  // neighbours), found largest first (a value only falls along a path, so a
  // vertex's is final when it leaves the heap).
  const free = (i, j) => inBox(i, j) && kind[at(i, j)] === 0;
  const reachOf = (move) => {
    const reach = Math.max(least, (1.5 * Math.abs(move)) / slope);
    if (reach > most) stats.reach_capped += 1;
    return Math.min(most, reach);
  };
  // The road's end at a garage's door lies a storey under the ground right
  // behind it (ground-behind-doors.mjs): the door holds that step, not a bank.
  const atDoor = new Uint8Array(count);
  for (const { way, polygon } of ends) fill(polygon, (i, j) => { if (inBox(i, j) && owners[owner[at(i, j)]] === way) atDoor[at(i, j)] = 1; });
  const brush = (sign) => {
    const value = new Float32Array(count);
    const source = new Float32Array(count); // |move| of the anchor a vertex's value comes from
    const reach = new Float32Array(count);
    const dist = new Float32Array(count);
    // The anchor a vertex's value comes from.
    const origin = new Int32Array(count).fill(-1);
    const done = new Uint8Array(count);
    const heap = maxHeap();
    for (let c = 0; c < count; c += 1) {
      if (kind[c] !== ANCHOR || atDoor[c] || Math.sign(D[c]) !== sign) continue;
      const [i, j] = ij(c);
      if (!steps.some(([di, dj]) => free(i + di, j + dj))) continue;
      [value[c], source[c], reach[c], dist[c], origin[c]] = [Math.abs(D[c]), Math.abs(D[c]), reachOf(D[c]), 0, c];
      heap.push(value[c], c);
    }
    while (heap.size > 0) {
      const [v, c] = heap.pop();
      if (done[c] || v < value[c]) continue;
      done[c] = 1;
      const [i, j] = ij(c);
      for (const [di, dj, step] of steps) {
        if (!free(i + di, j + dj)) continue;
        const n = at(i + di, j + dj);
        if (done[n]) continue;
        const d = dist[c] + step;
        if (d >= reach[c]) continue;
        const candidate = source[c] * smooth(1 - d / reach[c]);
        if (candidate <= value[n]) continue;
        [value[n], source[n], reach[n], dist[n], origin[n]] = [candidate, source[c], reach[c], d, origin[c]];
        // The key as stored (single precision), so the vertex is not skipped as stale.
        heap.push(value[n], n);
      }
    }
    return { value, origin };
  };
  // The anchor each moved vertex's move comes from (an anchor its own), −1 none.
  const from = new Int32Array(count).fill(-1);
  if (count > 0) {
    const { value: raise, origin: raisedFrom } = brush(1);
    const { value: lower, origin: loweredFrom } = brush(-1);
    // Shortest paths (eight neighbours, through free vertices, within
    // `limit`) from the seeds to every free vertex.
    const distanceFrom = (seeds, limit) => {
      const d = new Float32Array(count).fill(Infinity);
      const near = maxHeap(); // keys: −distance
      for (const c of seeds) {
        d[c] = 0;
        near.push(0, c);
      }
      while (near.size > 0) {
        const [key, c] = near.pop();
        if (-key > d[c]) continue;
        const [i, j] = ij(c);
        for (const [di, dj, step] of steps) {
          if (!free(i + di, j + dj)) continue;
          const n = at(i + di, j + dj);
          const next = d[c] + step;
          if (next >= d[n] || next > limit) continue;
          d[n] = next;
          near.push(-d[n], n);
        }
      }
      return d;
    };
    const touchesFree = (c) => {
      const [i, j] = ij(c);
      return steps.some(([di, dj]) => free(i + di, j + dj));
    };
    let largest = 0;
    for (let c = 0; c < count; c += 1) if (kind[c] === ANCHOR) largest = Math.max(largest, Math.abs(D[c]));
    const limit = Math.min(most, largest / slope) + g;
    // Each held within the slope of the nearest mask.
    const seedsOf = (test) => {
      const seeds = [];
      for (let c = 0; c < count; c += 1) if (test(c) && touchesFree(c)) seeds.push(c);
      return seeds;
    };
    const toMask = distanceFrom(seedsOf((c) => kind[c] === MASK), limit);
    for (let c = 0; c < count; c += 1) {
      if (kind[c] !== 0) continue;
      raise[c] = Math.min(raise[c], slope * toMask[c]);
      lower[c] = Math.min(lower[c], slope * toMask[c]);
    }
    // Where a raise and a lowering meet, each is held within the slope of
    // half a step short of the ground the other leads: across a grid step
    // between them the brush passes through 0 within the slope. A vertex
    // both reach equally (a raise and a lowering alike, or both held to
    // the same nearest mask) is a raise: left neither, it stayed at 0
    // while its neighbours, held only by the ground beyond it, did not
    // (a trial place, 2026-11-13: 122 triangles up to 1 in 0.6).
    const up = (c) => (kind[c] === ANCHOR ? D[c] > 0 : kind[c] === 0 && raise[c] > 0 && raise[c] >= lower[c]);
    const down = (c) => (kind[c] === ANCHOR ? D[c] < 0 : kind[c] === 0 && lower[c] > raise[c]);
    const toDown = distanceFrom(seedsOf(down), limit);
    const toUp = distanceFrom(seedsOf(up), limit);
    for (let c = 0; c < count; c += 1) {
      if (kind[c] !== 0) continue;
      const move = up(c) ? Math.min(raise[c], slope * Math.max(0, toDown[c] - g / 2)) : down(c) ? -Math.min(lower[c], slope * Math.max(0, toUp[c] - g / 2)) : 0;
      if (move === 0) continue;
      D[c] = move;
      from[c] = move > 0 ? raisedFrom[c] : loweredFrom[c];
      stats.brushed += 1;
    }
    for (let c = 0; c < count; c += 1) if (kind[c] === ANCHOR || kind[c] === PIECE) from[c] = c;

    // The pieces' ground: each vertex inside a footprint takes its patches'
    // height or, off them, the survey. A patch's null corner reads the
    // build's own ground there: the survey at the corner plus the field's
    // move round it outside the piece (its vertices within two cells,
    // weighed by 1 / d²), graded and brushed without the piece, so a floor
    // whose edge corners are null meets the ground beside it.
    const moveAt = (i, j) => (inBox(i, j) ? D[at(i, j)] : 0);
    const surveyAtPoint = (x, y) => {
      const [u, v] = [x / g, y / g];
      const [i, j] = [Math.floor(u), Math.floor(v)];
      const [fx, fy] = [u - i, v - j];
      const corners = fx >= fy ? [[1 - fx, i, j], [fx - fy, i + 1, j], [fy, i + 1, j + 1]] : [[1 - fy, i, j], [fy - fx, i, j + 1], [fx, i + 1, j + 1]];
      let sum = 0;
      for (const [w, a, b] of corners) {
        if (w === 0) continue;
        const h = surveyAt(a, b);
        if (h == null) return null;
        sum += w * h;
      }
      return sum;
    };
    const outside = (x, y, n) => {
      const [ci, cj] = [Math.round(x / g), Math.round(y / g)];
      let [sum, weights] = [0, 0];
      for (let j = cj - 2; j <= cj + 2; j += 1) for (let i = ci - 2; i <= ci + 2; i += 1) {
        if (inBox(i, j) && pieceOf[at(i, j)] === n) continue;
        const d2 = (i * g - x) ** 2 + (j * g - y) ** 2;
        if (d2 > (2 * g) ** 2) continue;
        const w = 1 / Math.max(d2, 1e-12);
        sum += w * moveAt(i, j);
        weights += w;
      }
      const s = surveyAtPoint(x, y);
      return s == null || weights === 0 ? s : s + sum / weights;
    };
    pieces.forEach((piece, n) => {
      const patches = piece.patches.map((patch) => ({ ...patch, corners: patch.corners.map(([x, y, z]) => [x, y, z ?? outside(x, y, n)]) }));
      for (let c = 0; c < count; c += 1) {
        if (pieceOf[c] !== n) continue;
        const [i, j] = ij(c);
        const s = surveyAt(i, j);
        const on = s == null ? null : patchHeight(patches, [i * g, j * g], () => null);
        D[c] = on ? on.height - s : 0;
        // A degenerate patch (validatePiece rejects those it knows) must not
        // leave a NaN for the comparisons below to pass.
        if (!Number.isFinite(D[c])) throw new Error(`the piece ${piece.id}: its ground at plan ${i * g}, ${j * g} is not a number (${on?.height}, patch ${on?.patch ?? "none"})`);
      }
    });
  }

  return { kind, D, inRoad, pieceOf, owner, owners, from, stats, waters, steps };
}

function fieldQueries(grid, state, surface, gridM, pieces) {
  const { kind, D, inRoad, pieceOf, owner, owners, from, stats, waters, steps } = state;
  const { box, g, k, slope, most, i0, j0, nx, ny, count, inBox, at, ij, surveyAt } = grid;
  const { moveOf, vertexElevation, coarseElevation } = fieldGround(grid, D, surface, surveyAt, k);
  const shared = (kind) => surface.shared && { kind, box, D, k, gridM, survey: surface.shared };
  const kindName = (i, j) => {
    if (!inBox(i, j)) return "survey";
    const c = at(i, j);
    if (pieceOf[c] >= 0) return "piece";
    if (kind[c] === ANCHOR) return "fit";
    if (kind[c] === MASK || kind[c] === UNDER) return "mask";
    if (D[c] !== 0) return inRoad[c] ? "road-brush" : "brush";
    return inRoad[c] ? "road-survey" : "survey";
  };
  for (let c = 0; c < count; c += 1) {
    if (kind[c] === MASK || kind[c] === UNDER) stats.masked += 1;
    if (pieceOf[c] < 0) stats.largest_move_m = Math.max(stats.largest_move_m, Math.abs(D[c]));
  }
  // What moves a vertex: { key (the way or water whose anchor it is, or
  // whose anchor's brush reaches it), at (that anchor's plan point) }, or
  // null where nothing moves it.
  const causeOf = (c) => {
    const a = from[c];
    if (a < 0 || owner[a] < 0) return null;
    const [i, j] = ij(a);
    return { key: owners[owner[a]], at: [i * g, j * g] };
  };
  // The ground's largest vertical step across one field cell at vertex c
  // (to any of its eight neighbours): { step_m, at (plan, the step's middle) }.
  const stepAt = (c) => {
    const [i, j] = ij(c);
    const h = vertexElevation(i, j);
    let best = { step_m: 0, at: [i * g, j * g] };
    if (h == null) return best;
    for (const [di, dj] of steps) {
      const n = vertexElevation(i + di, j + dj);
      if (n != null && Math.abs(n - h) > best.step_m) best = { step_m: Math.abs(n - h), at: [(i + di / 2) * g, (j + dj / 2) * g] };
    }
    return best;
  };
  // Each piece's join with the ground round it (docs/PIECES.md, The join):
  // across every field cell of its footprint's edge, sides and diagonals,
  // the piece's move off the survey against the build's next to it. The
  // survey's own step there is the same on both sides, so a difference is a
  // step the piece made; it may be at most JOIN_SLOPE per metre of the cell
  // edge's length (the brush beside it changes by less). Written so a NaN
  // fails.
  const joins = pieces.map((piece) => ({ id: piece.id, vertices: 0, worst_m: 0, worst_slope: 0, at: null, outside: null, over: 0 }));
  for (let c = 0; c < count; c += 1) {
    const n = pieceOf[c];
    if (n < 0) continue;
    const join = joins[n];
    join.vertices += 1;
    const [i, j] = ij(c);
    for (const [di, dj, length] of steps) {
      const [a, b] = [i + di, j + dj];
      if (inBox(a, b) && pieceOf[at(a, b)] === n) continue;
      if (surveyAt(a, b) == null) continue;
      const off = Math.abs(D[c] - moveOf(a, b));
      if (!(off <= JOIN_SLOPE * length)) join.over += 1;
      if (!(off / length <= join.worst_slope)) {
        const cause = inBox(a, b) ? causeOf(at(a, b)) : null;
        Object.assign(join, { worst_m: off, worst_slope: off / length, at: [(i + di / 2) * g, (j + dj / 2) * g], outside: `${kindName(a, b)}${cause ? ` (${cause.key})` : ""}` });
      }
    }
  }
  // Inside each footprint (docs/PIECES.md, Inside the footprint): its
  // largest move off the survey against the piece's declared max_move_m
  // (past it by more than MOVE_TOLERANCE_M fails: `over_declared`), its
  // ground's steepest step between neighbouring field vertices (sides and
  // diagonals, as a slope), and the steps it makes itself: steeper than
  // STEP_SLOPE and than the survey's own step there, and hidden by none of
  // its solids (pieces.mjs hides). Those fail the build (`steps_over`, the
  // worst as `worst_step`). Written so a NaN fails.
  const inside = pieces.map((piece) => ({ id: piece.id, max_move_m: piece.max_move_m ?? null, largest_move_m: 0, largest_move_at: null, over_declared: false,
    steepest_slope: 0, steepest_at: null, steps_over: 0, worst_step: null, solids: [] }));
  const half = steps.filter(([di, dj]) => di > 0 || (di === 0 && dj > 0));
  for (let c = 0; c < count; c += 1) {
    const n = pieceOf[c];
    if (n < 0) continue;
    const report = inside[n];
    const [i, j] = ij(c);
    if (!(Math.abs(D[c]) <= Math.abs(report.largest_move_m))) [report.largest_move_m, report.largest_move_at] = [D[c], [i * g, j * g]];
    const h = vertexElevation(i, j);
    const s = surveyAt(i, j);
    if (h == null) continue;
    for (const [di, dj, length] of half) {
      const [a, b] = [i + di, j + dj];
      if (!inBox(a, b) || pieceOf[at(a, b)] !== n) continue;
      const hn = vertexElevation(a, b);
      if (hn == null) continue;
      const slope = Math.abs(hn - h) / length;
      const mid = [(i + di / 2) * g, (j + dj / 2) * g];
      if (!(slope <= report.steepest_slope)) [report.steepest_slope, report.steepest_at] = [slope, mid];
      const surveySlope = Math.abs(surveyAt(a, b) - s) / length;
      if (slope <= STEP_SLOPE || slope <= surveySlope + 1e-9 || hides(pieces[n], [i * g, j * g], [a * g, b * g], h, hn)) continue;
      report.steps_over += 1;
      if (!(slope <= (report.worst_step?.slope ?? 0))) report.worst_step = { slope, step_m: Math.abs(hn - h), survey_slope: surveySlope, at: mid };
    }
  }
  pieces.forEach((piece, n) => {
    const report = inside[n];
    report.over_declared = piece.max_move_m != null && !(Math.abs(report.largest_move_m) <= piece.max_move_m + MOVE_TOLERANCE_M);
    // Each solid's heights against the piece's ground under it (the field's
    // vertices in its plan, or the one nearest its plan's first corner):
    // within SOLID_BELOW_M under its lowest and SOLID_ABOVE_M over its
    // highest, and not wholly under it.
    for (const solid of piece.solids ?? []) {
      let [lo, hi] = [Infinity, -Infinity];
      const xs = solid.plan.map((q) => q[0]);
      const ys = solid.plan.map((q) => q[1]);
      for (let j = Math.ceil(Math.min(...ys) / g); j <= Math.floor(Math.max(...ys) / g); j += 1) {
        for (let i = Math.ceil(Math.min(...xs) / g); i <= Math.floor(Math.max(...xs) / g); i += 1) {
          if (!pointInRing([i * g, j * g], solid.plan)) continue;
          const h = vertexElevation(i, j);
          if (h != null) [lo, hi] = [Math.min(lo, h), Math.max(hi, h)];
        }
      }
      if (lo === Infinity) {
        const h = vertexElevation(Math.round(solid.plan[0][0] / g), Math.round(solid.plan[0][1] / g));
        if (h != null) [lo, hi] = [h, h];
      }
      if (lo === Infinity) continue;
      const { bottom, top } = solid;
      const why = !(bottom >= lo - SOLID_BELOW_M) ? `its bottom ${bottom} m lies more than ${SOLID_BELOW_M} m under the lowest ground under it (${lo} m)`
        : !(top <= hi + SOLID_ABOVE_M) ? `its top ${top} m rises more than ${SOLID_ABOVE_M} m over the highest ground under it (${hi} m)`
          : !(top > lo) ? `it lies wholly under the ground (its top ${top} m, the lowest ground under it ${lo} m)` : null;
      if (why) report.solids.push({ name: solid.name, why });
    }
  });
  // The field's vertices moved more than `limit` off the survey (docs/
  // GRADING.md, Large moves), less those skip(x, y, move) takes, joined
  // into patches through their eight neighbours: [{ move_m (the largest,
  // signed), at (plan, where), vertices, xy (their plan points, x and y
  // in turn), area_m2 (a field cell per vertex), excess_m3 (each vertex's
  // move past the limit times a field cell, summed), box [x0, y0, x1, y1],
  // by ([{ key, move_m }]: the ways and waters whose moves make it, each
  // with its largest there, the largest first), step_m and step_at (the
  // ground's largest vertical step across one field cell from any of its
  // vertices, and where) }], the largest first.
  const patchesOf = (D) => (limit, skip = null) => {
    const seen = new Uint8Array(count);
    const patches = [];
    for (let c = 0; c < count; c += 1) {
      if (seen[c] || pieceOf[c] >= 0 || !(Math.abs(D[c]) > limit)) continue;
      const [ci, cj] = ij(c);
      if (skip && skip(ci * g, cj * g, D[c])) continue;
      const patch = { move_m: D[c], at: [ci * g, cj * g], vertices: 0, excess: 0, xy: [], box: [Infinity, Infinity, -Infinity, -Infinity], step_m: 0, step_at: null };
      const by = new Map();
      const stack = [c];
      seen[c] = 1;
      while (stack.length > 0) {
        const v = stack.pop();
        const [i, j] = ij(v);
        patch.vertices += 1;
        patch.excess += Math.abs(D[v]) - limit;
        patch.xy.push(i * g, j * g);
        const cause = causeOf(v);
        const key = cause?.key ?? null;
        if (!by.has(key) || Math.abs(D[v]) > Math.abs(by.get(key))) by.set(key, D[v]);
        const step = stepAt(v);
        if (step.step_m > patch.step_m) [patch.step_m, patch.step_at] = [step.step_m, step.at];
        if (Math.abs(D[v]) > Math.abs(patch.move_m)) [patch.move_m, patch.at] = [D[v], [i * g, j * g]];
        patch.box = [Math.min(patch.box[0], i * g), Math.min(patch.box[1], j * g), Math.max(patch.box[2], i * g), Math.max(patch.box[3], j * g)];
        for (const [di, dj] of steps) {
          if (!inBox(i + di, j + dj)) continue;
          const n = at(i + di, j + dj);
          if (seen[n] || pieceOf[n] >= 0 || !(Math.abs(D[n]) > limit) || (skip && skip((i + di) * g, (j + dj) * g, D[n]))) continue;
          seen[n] = 1;
          stack.push(n);
        }
      }
      patch.by = [...by].map(([key, move]) => ({ key, move_m: move })).sort((a, b) => Math.abs(b.move_m) - Math.abs(a.move_m) || (a.key < b.key ? -1 : 1));
      const { excess, ...rest } = patch;
      patches.push({ ...rest, area_m2: patch.vertices * g * g, excess_m3: excess * g * g });
    }
    return patches.sort((a, b) => Math.abs(b.move_m) - Math.abs(a.move_m) || a.at[0] - b.at[0] || a.at[1] - b.at[1]);
  };
  // The largest move of the field's vertices in box [x0, y0, x1, y1] that
  // test(x, y, move) takes: { move_m (signed), at } or null.
  const largestOf = (D) => (box, test) => {
    let best = null;
    if (count === 0) return best;
    for (let j = Math.max(j0, Math.ceil(box[1] / g)); j <= Math.min(j0 + ny - 1, Math.floor(box[3] / g)); j += 1) {
      for (let i = Math.max(i0, Math.ceil(box[0] / g)); i <= Math.min(i0 + nx - 1, Math.floor(box[2] / g)); i += 1) {
        if (!inBox(i, j)) continue;
        const move = D[at(i, j)];
        if (pieceOf[at(i, j)] >= 0) continue;
        if (move === 0 || (best && Math.abs(move) <= Math.abs(best.move_m)) || !test(i * g, j * g, move)) continue;
        best = { move_m: move, at: [i * g, j * g] };
      }
    }
    return best;
  };
  const movedPatches = patchesOf(D);
  const largestMove = largestOf(D);
  const api = {
    gridM: g,
    subdivision: k,
    slope,
    // The brush's most reach (how far beside a road the field can move).
    reach_m: most,
    movedPatches,
    largestMove,
    // What moves the ground at plan p (its nearest field vertex): { key, at }
    // or null (causeOf above).
    causeAt: ([x, y]) => {
      const [i, j] = [Math.round(x / g), Math.round(y / g)];
      return inBox(i, j) ? causeOf(at(i, j)) : null;
    },
    vertexElevation,
    // What another thread makes the same heights from (shared-surface.mjs).
    shared: shared("field"),
    // The coarse levels' ground (levels 3 and 4, at the survey's own
    // vertices): the survey plus, at each of its vertices, the least move
    // of the field's vertices less than a survey cell from it (the 3 × 3
    // round it at the halved grid). On the survey's triangles, then, it lies
    // nowhere above the field: at every field vertex inside a survey
    // triangle, each corner whose weight there is not 0 is less than a cell
    // from it, and between them both are linear; where nothing moves both
    // are the survey's own triangles), so a coarse tile's border can only lie under the finer
    // tiles' ground beside it, the side its skirt does not need to cover:
    // the player is always on the finer side. Read at the vertex alone (round
    // F), a cut or a raise between survey vertices left the coarse border
    // metres above or below the finer ground (a skirt of 6.69 m).
    coarse: { gridM, subdivision: 1, vertexElevation: coarseElevation, shared: shared("coarse") },
    // The nearest field vertex's kind and move (for describing a point).
    kindAt: ([x, y]) => kindName(Math.round(x / g), Math.round(y / g)),
    moveAt: ([x, y]) => moveOf(Math.round(x / g), Math.round(y / g)),
    // The inland waters: { source_key, level_m, edge_range_m, at (its
    // outline's lowest point), flattened }.
    waters,
    // Each piece's join and inside: { id, vertices (the field's in its
    // footprint), join: { worst_slope (the steepest step it makes across
    // its edge, off the survey's, per metre of the cell edge), worst_m (that
    // step), at (plan, its middle), outside (what the ground beside it is
    // there), over (cell edges past JOIN_SLOPE) }, inside: { largest_move_m
    // (signed) and largest_move_at, steepest_slope and steepest_at (the
    // ground's steepest step inside), steps_over (its own steps past
    // STEP_SLOPE, see above), worst_step ({ slope, step_m, survey_slope,
    // at } or null) } }.
    pieces: joins.map(({ id, vertices, ...join }, n) => ({ id, vertices, join, inside: (({ id: _, ...rest }) => rest)(inside[n]) })),
    stats,
  };
  // The field's moves judged against another reference where the survey
  // is not the ground (docs/DECKS.md, The ground under a deck): over([x, y])
  // is how far the survey stands over the measured ground at a vertex (a
  // smear under a deck), 0 elsewhere. A cut into it (a move down) counts
  // only as far as it goes under the measured ground; a fill, and ground
  // the build left as surveyed, as before. The same moves' patches and
  // largest, as movedPatches and largestMove; everything else unchanged.
  api.judged = (over) => {
    const J = Float32Array.from(D);
    let changed = 0;
    for (let c = 0; c < count; c += 1) {
      if (!(D[c] < 0)) continue;
      const [i, j] = ij(c);
      const amount = over([i * g, j * g]);
      if (!(amount > 0)) continue;
      J[c] = D[c] + Math.min(amount, -D[c]);
      changed += 1;
    }
    return { ...api, movedPatches: patchesOf(J), largestMove: largestOf(J), judged_vertices: changed };
  };
  return api;
}
