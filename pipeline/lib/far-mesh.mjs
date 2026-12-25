// One far tile's mesh (docs/SHAPES.md, Meshing a tile): the ground
// partition's owner boundaries in the tile, simplified by keeping some of
// their own vertices, triangulated with those boundaries as constraints,
// with survey vertices added until the mesh lies within the level's
// vertical tolerance of the survey surface.
//
// Points are whole millimetres in the tile's frame: X east of its west
// edge, Y north of its south edge, both in [0, W], W = cells · G. Every
// predicate on them is exact in doubles (coordinates below 2²⁶).

import Constrainautor from "@kninnug/constrainautor";
import Delaunator from "delaunator";

import { invariant } from "./util.mjs";

// Owner codes of a cell besides an index into the owners list.
export const OUTSIDE = -1;
export const CUT = -2;

// The owner of no ground: outside the place.
export const NONE = -1;

const keyOf = (p) => `${p[0]},${p[1]}`;
const orient = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
const same = (a, b) => a[0] === b[0] && a[1] === b[1];
// Whether p lies strictly inside segment ab (not at its ends).
const inside = (p, a, b) => orient(a, b, p) === 0 && !same(p, a) && !same(p, b) &&
  (p[0] - a[0]) * (b[0] - a[0]) + (p[1] - a[1]) * (b[1] - a[1]) > 0 &&
  (p[0] - b[0]) * (a[0] - b[0]) + (p[1] - b[1]) * (a[1] - b[1]) > 0;

// Sides of the tile, as bits: which side lines a point lies on.
const WEST = 1;
const EAST = 2;
const SOUTH = 4;
const NORTH = 8;

// The survey of a tile: heights at its grid vertices, (cells + 1)²
// values, rows south to north, each west to east (vertex (i, j), i east and
// j north from the tile's south-west corner, at j·(cells + 1) + i). heightAt
// follows the near tier's rules (CHUNK_FORMAT.md, Ground): barycentric on
// the grid cell's terrain triangle, split from south-west to north-east,
// with the weights in whole millimetres so a point on a cell's side gets
// the same bits from either cell, and so from either tile. Far ground is
// this surface, as the near tier's is (docs/SHAPES.md, Water).
export function createSurvey(heights, cells, G) {
  const h = (i, j) => heights[j * (cells + 1) + i];
  const weights = (X, Y) => {
    const i = Math.min(Math.floor(X / G), cells - 1);
    const j = Math.min(Math.floor(Y / G), cells - 1);
    const [u, v] = [X - i * G, Y - j * G];
    // [weight, i, j] of the triangle's corners: sw, then se or nw, then ne.
    return u >= v
      ? [[G - u, i, j], [u - v, i + 1, j], [v, i + 1, j + 1]]
      : [[G - v, i, j], [v - u, i, j + 1], [u, i + 1, j + 1]];
  };
  return {
    cells,
    G,
    // The survey at grid vertex (i, j).
    at: h,
    heightAt: (X, Y) => weights(X, Y).reduce((sum, [w, i, j]) => sum + w * h(i, j), 0) / G,
    // The survey at any point, in floating point (for measuring only).
    rawAt(X, Y) {
      const [i, j] = [Math.min(Math.floor(X / G), cells - 1), Math.min(Math.floor(Y / G), cells - 1)];
      const [u, v] = [X / G - i, Y / G - j];
      return u >= v ? (1 - u) * h(i, j) + (u - v) * h(i + 1, j) + v * h(i + 1, j + 1) : (1 - v) * h(i, j) + (v - u) * h(i, j + 1) + u * h(i + 1, j + 1);
    },
  };
}

// A tile's cells as the partition hands them over: { owner, cuts } (a
// chunk of ground-partition.mjs, its chunk being the tile). The triangles
// of `cells` (indices, rows north to south), each { owner, corners } with
// corners counter-clockwise in the tile's frame, except that a whole
// cell's sides towards a whole neighbour of the same owner are left out
// (no boundary runs there): visit(a, b, owner) for every directed edge.
const cutsByCell = new WeakMap();
function forEdges(tile, cells, G, isGround, list, visit) {
  const W = cells * G;
  if (!cutsByCell.has(tile)) cutsByCell.set(tile, new Map(tile.cuts.map(({ cell, triangles }) => [cell, triangles])));
  const cutAt = cutsByCell.get(tile);
  const codeAt = (c, r) => (c < 0 || r < 0 || c >= cells || r >= cells ? undefined : tile.owner[c + r * cells]);
  for (const cell of list) {
    const code = tile.owner[cell];
    if (code === OUTSIDE) continue;
    const [c, r] = [cell % cells, Math.floor(cell / cells)];
    const [X0, Y0] = [c * G, W - (r + 1) * G];
    if (code === CUT) {
      for (const { owner, corners } of cutAt.get(cell)) {
        if (!isGround(owner)) continue;
        const points = corners.map(([u, v]) => [X0 + u, Y0 + v]);
        for (let k = 0; k < 3; k += 1) visit(points[k], points[(k + 1) % 3], owner);
      }
      continue;
    }
    if (!isGround(code)) continue;
    const square = [[X0, Y0], [X0 + G, Y0], [X0 + G, Y0 + G], [X0, Y0 + G]];
    // South, east, north, west: the neighbour across each side.
    const across = [[c, r + 1], [c + 1, r], [c, r - 1], [c - 1, r]];
    for (let side = 0; side < 4; side += 1) {
      if (codeAt(...across[side]) !== code) visit(square[side], square[(side + 1) % 4], code);
    }
  }
}

// Directed edges of some cells: Map "a>b" -> { a, b, owner }.
function edgeMap(tile, cells, G, isGround, list) {
  const edges = new Map();
  forEdges(tile, cells, G, isGround, list, (a, b, owner) => edges.set(`${keyOf(a)}>${keyOf(b)}`, { a, b, owner }));
  return edges;
}

// Which side lines point p lies on (bits).
const sidesOf = (p, W) => (p[0] === 0 ? WEST : 0) | (p[0] === W ? EAST : 0) | (p[1] === 0 ? SOUTH : 0) | (p[1] === W ? NORTH : 0);

// The constraint graph: every edge separating two owners or ground from no
// ground, once: { a, b, left, right, seam } (owners on the left and right
// of a → b; seam: the edge lies on the tile's square).
function constraintEdges(tile, cells, G, isGround) {
  const W = cells * G;
  const edges = edgeMap(tile, cells, G, isGround, Array.from({ length: cells * cells }, (_, cell) => cell));
  const result = [];
  for (const { a, b, owner } of edges.values()) {
    const twin = edges.get(`${keyOf(b)}>${keyOf(a)}`);
    if (twin && (twin.owner === owner || keyOf(b) < keyOf(a))) continue;
    result.push({ a, b, left: owner, right: twin ? twin.owner : NONE, seam: (sidesOf(a, W) & sidesOf(b, W)) !== 0 });
  }
  // By place, not by how the partition happened to cut its cells: a cell on
  // the tile's side is cut by the ground beyond it too, and the order here
  // numbers the mesh's points, which settles its ties.
  return result.sort((s, t) => s.a[0] - t.a[0] || s.a[1] - t.a[1] || s.b[0] - t.b[0] || s.b[1] - t.b[1]);
}

// The graph cut into chains at its junctions (docs/SHAPES.md): [{ points,
// left, right, seam }]. A loop without a junction starts at its smallest
// vertex.
function chainsOf(edges, W, seamJunctions) {
  const adjacent = new Map();
  edges.forEach((edge, index) => {
    for (const p of [edge.a, edge.b]) {
      if (!adjacent.has(keyOf(p))) adjacent.set(keyOf(p), []);
      adjacent.get(keyOf(p)).push(index);
    }
  });
  const junction = (p) => {
    const at = adjacent.get(keyOf(p));
    if (at.length !== 2 || edges[at[0]].seam !== edges[at[1]].seam) return true;
    const sides = sidesOf(p, W);
    if (sides === (WEST | SOUTH) || sides === (EAST | SOUTH) || sides === (WEST | NORTH) || sides === (EAST | NORTH)) return true;
    return edges[at[0]].seam && seamJunctions(p);
  };
  const used = new Uint8Array(edges.length);
  const walk = (start, first) => {
    const edge = edges[first];
    const forward = same(edge.a, start);
    const chain = { points: [start], left: forward ? edge.left : edge.right, right: forward ? edge.right : edge.left, seam: edge.seam };
    let [at, index] = [start, first];
    for (;;) {
      used[index] = 1;
      const next = same(edges[index].a, at) ? edges[index].b : edges[index].a;
      chain.points.push(next);
      if (same(next, start) || junction(next)) return chain;
      index = adjacent.get(keyOf(next)).find((other) => !used[other]);
      at = next;
    }
  };
  const chains = [];
  const vertices = [...adjacent.keys()].sort().map((key) => {
    const edge = edges[adjacent.get(key)[0]];
    return keyOf(edge.a) === key ? edge.a : edge.b;
  });
  for (const p of vertices) {
    if (!junction(p)) continue;
    for (const index of adjacent.get(keyOf(p))) if (!used[index]) chains.push(walk(p, index));
  }
  // Loops: no vertex is a junction. Start each at its smallest vertex
  // (vertices are sorted).
  for (const p of vertices) {
    for (const index of adjacent.get(keyOf(p))) if (!used[index]) chains.push(walk(p, index));
  }
  return chains;
}

// Douglas–Peucker over a chain's own vertices (docs/SHAPES.md,
// Simplification): returns the kept flags. score(a, b, k) > 1 means vertex
// k must be kept on the chord from a to b. A loop is first split at its
// vertex farthest from its start.
function simplify(points, score) {
  const last = points.length - 1;
  const keep = new Uint8Array(points.length);
  keep[0] = keep[last] = 1;
  const stack = [];
  if (same(points[0], points[last])) {
    let [far, best] = [1, -1];
    for (let k = 1; k < last; k += 1) {
      const d = (points[k][0] - points[0][0]) ** 2 + (points[k][1] - points[0][1]) ** 2;
      if (d > best) [far, best] = [k, d];
    }
    keep[far] = 1;
    stack.push([0, far], [far, last]);
  } else stack.push([0, last]);
  while (stack.length > 0) {
    const [a, b] = stack.pop();
    let [worst, at] = [1, -1];
    for (let k = a + 1; k < b; k += 1) {
      const s = score(a, b, k);
      if (s > worst) [worst, at] = [s, k];
    }
    if (at >= 0) {
      keep[at] = 1;
      stack.push([a, at], [at, b]);
    }
  }
  return keep;
}

// Segments of the simplified chains: { chain, from, to, a, b } between kept
// vertices `from` and `to` of chain `chain`.
function segmentsOf(chains) {
  const segments = [];
  chains.forEach((chain, index) => {
    let from = 0;
    for (let k = 1; k < chain.points.length; k += 1) {
      if (!chain.keep[k]) continue;
      segments.push({ chain: index, from, to: k, a: chain.points[from], b: chain.points[k] });
      from = k;
    }
  });
  return segments;
}

// A spatial hash of segments and points, in cells of `size` millimetres.
function spatialHash(size) {
  const cells = new Map();
  const range = (a, b, visit) => {
    for (let x = Math.floor(Math.min(a[0], b[0]) / size); x <= Math.floor(Math.max(a[0], b[0]) / size); x += 1) {
      for (let y = Math.floor(Math.min(a[1], b[1]) / size); y <= Math.floor(Math.max(a[1], b[1]) / size); y += 1) visit(`${x},${y}`);
    }
  };
  return {
    add(a, b, item) {
      range(a, b, (key) => {
        if (!cells.has(key)) cells.set(key, []);
        cells.get(key).push(item);
      });
    },
    near(a, b) {
      const found = new Set();
      range(a, b, (key) => cells.get(key)?.forEach((item) => found.add(item)));
      return found;
    },
  };
}

// Whether two segments conflict as constraints: they cross, overlap, are
// the same, or one ends inside the other. Sharing an end is fine.
function conflict(s, t) {
  if ((same(s.a, t.a) && same(s.b, t.b)) || (same(s.a, t.b) && same(s.b, t.a))) return true;
  if (inside(t.a, s.a, s.b) || inside(t.b, s.a, s.b) || inside(s.a, t.a, t.b) || inside(s.b, t.a, t.b)) return true;
  const [o1, o2, o3, o4] = [orient(s.a, s.b, t.a), orient(s.a, s.b, t.b), orient(t.a, t.b, s.a), orient(t.a, t.b, s.b)];
  return o1 * o2 < 0 && o3 * o4 < 0;
}

// The constraint edges with every seam edge split at each survey vertex
// strictly inside it: they lie on its line, so no shape changes, and both
// tiles sharing the side split it at the same points, before it is cut
// into chains.
function splitSeams(edges, W, G) {
  return edges.flatMap((edge) => {
    if (!edge.seam) return [edge];
    const side = sidesOf(edge.a, W) & sidesOf(edge.b, W);
    const axis = side === WEST || side === EAST ? 1 : 0;
    const [from, to] = [edge.a[axis], edge.b[axis]];
    const [low, high] = [Math.min(from, to), Math.max(from, to)];
    const at = new Set();
    for (let k = Math.floor(low / G) + 1; k * G < high; k += 1) at.add(k * G);
    const cuts = [...at].sort((a, b) => (from < to ? a - b : b - a)).map((value) => (axis ? [edge.a[0], value] : [value, edge.a[1]]));
    const points = [edge.a, ...cuts, edge.b];
    return points.slice(1).map((b, k) => ({ ...edge, a: points[k], b }));
  });
}

// The constraint edges with every edge between ground and no ground (the
// border rectangle's) split at each crossing with a survey edge strictly
// inside it, and marked as a seam (kept whole). A border edge runs along x
// or y, so its crossings with the grid lines and the diagonals lie on whole
// millimetres of its line: both tiles sharing it split it at the same points.
function splitBorder(edges, G, [x0, y0, x1, y1]) {
  return edges.flatMap((edge) => {
    if (edge.right !== NONE) return [edge];
    const { a, b } = edge;
    const axis = a[0] === b[0] ? 1 : 0;
    invariant((axis === 1 && (a[0] === x0 || a[0] === x1)) || (a[1] === b[1] && (a[1] === y0 || a[1] === y1)), `border edge ${keyOf(a)}–${keyOf(b)} off the border rectangle`);
    const other = axis === 1 ? a[0] : a[1]; // the line's fixed coordinate
    const [low, high] = [Math.min(a[axis], b[axis]), Math.max(a[axis], b[axis])];
    const at = new Set();
    for (let k = Math.floor(low / G) + 1; k * G < high; k += 1) at.add(k * G);
    // Diagonals x − y = kG: along y (x fixed) at y = x − kG, along x at x = y + kG.
    for (let k = Math.ceil((axis === 1 ? other - high : low - other) / G); k <= Math.floor((axis === 1 ? other - low : high - other) / G); k += 1) {
      const value = axis === 1 ? other - k * G : other + k * G;
      if (value > low && value < high) at.add(value);
    }
    const cuts = [...at].sort((p, q) => (a[axis] < b[axis] ? p - q : q - p)).map((value) => (axis === 1 ? [other, value] : [value, other]));
    const points = [a, ...cuts, b];
    return points.slice(1).map((q, k) => ({ ...edge, a: points[k], b: q, seam: true }));
  });
}

// The boundaries meshTile cuts into chains, and its chains: the
// partition's constraint edges, seams split (splitSeams) and, with a border
// rectangle `rect`, its edges split at every survey crossing (splitBorder);
// cut at junctions (chainsOf: the border rectangle's corners besides).
// meshTile and borderEdges both read them, so the border points meshTile
// always keeps (a border chain's ends) are the ones borderEdges names.
function tileChains({ tile, cells, G, isGround, survey, rect = null }) {
  const W = cells * G;
  let edges = splitSeams(constraintEdges(tile, cells, G, isGround), W, survey.G);
  if (rect) edges = splitBorder(edges, survey.G, rect);
  if (edges.length === 0) return { edges, chains: [] };
  const corner = (p) => rect != null && (p[0] === rect[0] || p[0] === rect[2]) && (p[1] === rect[1] || p[1] === rect[3]);
  return { edges, chains: chainsOf(edges, W, corner) };
}

// A quarter's border as meshTile splits it (border mode): edges, every
// edge between ground and no ground, split at each survey crossing, with
// the owner of the ground beside it: [{ a, b, left }] in the tile's frame;
// ends: the ends of meshTile's chains along it (tileChains), which it keeps
// whatever the border's keep names: its corners and every point where
// another boundary of its ground meets it (where the owner beside it
// changes, or a shape touches it at a point).
export function borderEdges({ tile, cells, G, isGround, survey, rect }) {
  const { edges, chains } = tileChains({ tile, cells, G, isGround, survey, rect });
  return {
    edges: edges.filter((edge) => edge.right === NONE).map(({ a, b, left }) => ({ a, b, left })),
    ends: chains.filter((chain) => chain.seam).flatMap((chain) => [chain.points[0], chain.points.at(-1)]),
  };
}

// How near its tile's edge far ground may lie farther than the vertical
// tolerance off the survey, though never twice as far (docs/SHAPES.md,
// The bound): two millimetres at least. A survey vertex a triangle needs
// may lie on the tile's edge, where the seam dropped it; the insertion
// closes in on it by halving the survey edge towards it to whole
// millimetres, which stops at a stretch of at most two (its midpoint
// rounds to an end). With a border, the band along each side is that
// side's keep-off where that is wider (border.keepOff, the writer's:
// tiles3d-write.mjs keepOffMm, about 6 mm at T3, 11 mm at T4), and no point
// is added in it: the writer would store a point there on the side in
// this tile only (docs/TILES3D_DECISIONS.md D25; PHP-218 downtown's T3
// points 1, 2 and 4 mm in).
export const EDGE_BAND_MM = 2;

/**
 * Meshes one far tile. tile: the partition's chunk for it ({ owner, cuts },
 * cells a side, G millimetres a cell, a whole number of the survey's
 * cells); isGround(owner): false for an owner that is not drawn;
 * isWater(owner): true for the water (the sea), whose triangles lie flat
 * at waterM, as does every vertex they share with land (the waterline);
 * keepsShape(owner): true for an owner whose boundaries are not
 * simplified across (a road: its width is about the tolerance); survey:
 * createSurvey for the tile; outlineMm: the outline
 * tolerance in millimetres (0 keeps every vertex off its chord: full
 * detail), verticalM the vertical one in metres; isFlat(owner): true for
 * an owner drawn flat by the caller (the sea outside the place, level 0),
 * whose triangles are not checked against the survey; wetSlack: a land
 * triangle with a corner on the waterline may lie off the survey by
 * verticalM plus that corner's own offset (level 0, whose waterline is
 * level 1's, held only within level 1's band); border: { rect: [x0, y0,
 * x1, y1] tile millimetres, keepOff: [west, south, east, north] whole mm
 * (the writer's for the tile: tiles3d-write.mjs keepOffMm), keep(p), wet(p)
 * } for a tile whose ground is
 * one axis-aligned rectangle well inside its square (a quarter,
 * docs/SHAPES.md, Shared borders): every edge between ground and no ground
 * lies on that rectangle and is split at every crossing with a survey edge
 * (borderEdges); of those points the border keeps the ones keep(p) names
 * (all without keep; the rectangle's corners always), puts those wet(p)
 * names at the water level, and is never refined, so neighbours given the
 * same keep and wet have the same border vertices and heights; points are
 * only added strictly inside it, and the bound holds farther than
 * EDGE_BAND_MM (or the side's keepOff, where wider) from it, twice the
 * tolerance nearer (as along a seam). Returns
 * { vertices: [{ point, height }], triangles: [{ owner, corners: [i, j, k]
 * }], worst, worstOf }, triangles counter-clockwise from above, empty when the tile
 * has no ground; worst: the farthest its land lies off the survey, in
 * vertical tolerances; worstOf: the same per owner (a Map); beyond: null, or
 * where the land breaks the bound with nothing left to add (docs/SHAPES.md,
 * The bound), its farthest point: { error_m, at_mm, text }. The caller fails
 * the build on it, named: the mesh is whole, but off the survey there.
 *
 * verticalOf(owner): the vertical tolerance an owner's land is held to
 * (verticalM by default; a graded road's is tighter): a triangle is held
 * to its owner's, a boundary is simplified within the tighter of its two
 * owners'. Every owner reads the one survey, so a vertex has one height.
 */
export function meshTile({ tile, cells, G, isGround, isWater = () => false, isFlat = () => false, isDropped = () => false, wetSlack = false, waterM = null, keepsShape, survey, outlineMm, verticalM, border = null, verticalOf = () => verticalM }) {
  const W = cells * G;
  const rect = border?.rect;
  invariant(!border || rect, "a border has a rectangle");
  if (border && !(Array.isArray(border.keepOff) && border.keepOff.length === 4 && border.keepOff.every((k) => Number.isInteger(k) && k >= 1))) throw new Error(`meshTile: the border's keepOff ${JSON.stringify(border.keepOff)}: four whole millimetres [west, south, east, north], the writer's for the tile (tiles3d-write.mjs keepOffMm)`);
  const { edges, chains } = tileChains({ tile, cells, G, isGround, survey, rect });
  if (edges.length === 0) return { vertices: [], triangles: [], worst: 0, worstOf: new Map(), beyond: null };
  // The band along each of the tile's sides [west, south, east, north] (EDGE_BAND_MM).
  const [bandW, bandS, bandE, bandN] = border ? border.keepOff.map((k) => Math.max(EDGE_BAND_MM, k)) : [EDGE_BAND_MM, EDGE_BAND_MM, EDGE_BAND_MM, EDGE_BAND_MM];
  const beyondBand = (p) => p[0] >= rect[0] + bandW && p[1] >= rect[1] + bandS && p[0] <= rect[2] - bandE && p[1] <= rect[3] - bandN;
  // A seam is simplified in one direction, west to east or south to north,
  // so the tiles on either side of it, which walk it opposite ways, keep
  // the same vertices.
  for (const chain of chains.filter((c) => c.seam)) {
    const axis = chain.points[0][0] === chain.points[1][0] ? 1 : 0;
    if (chain.points[0][axis] < chain.points.at(-1)[axis]) continue;
    chain.points.reverse();
    [chain.left, chain.right] = [chain.right, chain.left];
  }

  // The waterline's vertices (every point of a chain with water on a
  // side, and every border vertex the shared borders put at the water) are
  // at the water level; every other point is on the survey.
  const wet = new Set();
  for (const chain of chains) {
    const wetChain = isWater(chain.left) || isWater(chain.right);
    for (const p of chain.points) if (wetChain || (chain.seam && border?.wet?.(p))) wet.add(keyOf(p));
  }
  const heightOf = (p) => (wet.has(keyOf(p)) ? waterM : survey.heightAt(...p));

  // Douglas–Peucker with both tolerances; a seam by height alone.
  for (const chain of chains) {
    const P = chain.points;
    // A boundary of a shape that keeps its shape (a road) moves by no more
    // than the partition's own rounding.
    const across = keepsShape(chain.left) || keepsShape(chain.right) ? 1 : outlineMm;
    chain.heights = P.map(heightOf);
    const h = chain.heights;
    // Within the tighter of the two owners' tolerances.
    const tolerance = Math.min(...[chain.left, chain.right].filter((o) => o !== NONE).map(verticalOf));
    chain.score = (a, b, k) => {
      const [dx, dy] = [P[b][0] - P[a][0], P[b][1] - P[a][1]];
      const length2 = dx * dx + dy * dy;
      const t = length2 === 0 ? 0 : Math.max(0, Math.min(1, ((P[k][0] - P[a][0]) * dx + (P[k][1] - P[a][1]) * dy) / length2));
      const chord = h[a] + t * (h[b] - h[a]);
      // A seam vertex beyond the waterline's band on the water's other
      // side from the chord is kept (worstPoint, wrongSide).
      if (chain.seam) return waterM != null && Math.abs(h[k] - waterM) > verticalM / 2 && (h[k] - waterM) * (chord - waterM) < 0 ? Infinity : Math.abs(h[k] - chord) / tolerance;
      const off = length2 === 0 ? Math.hypot(P[k][0] - P[a][0], P[k][1] - P[a][1]) : Math.abs(dx * (P[k][1] - P[a][1]) - dy * (P[k][0] - P[a][0])) / Math.sqrt(length2);
      const under = survey.heightAt(P[a][0] + t * dx, P[a][1] + t * dy);
      return Math.max(off && off / across, Math.max(Math.abs(h[k] - chord), Math.abs(under - chord)) / tolerance);
    };
    chain.keep = border && chain.seam ? P.map((p, k) => (k === 0 || k === P.length - 1 || !border.keep || border.keep(p) ? 1 : 0)) : [...simplify(P, chain.score)];
  }
  // Puts back the worst original vertex between kept vertices from and to.
  // A span that is one original edge instead takes `point`: a survey vertex
  // lying exactly on it (the partition's grid is coarser than the
  // survey's), which splits it without moving it, or where it crosses a
  // survey edge, rounded to the millimetre, which moves it by under a
  // millimetre, as the partition's own rounding does.
  const refine = ({ chain: index, from, to }, point) => {
    const chain = chains[index];
    invariant(!chain.seam, "a seam was asked to change");
    if (to - from < 2) {
      invariant(point && !same(point, chain.points[from]) && !same(point, chain.points[to]), `far tile: the boundary edge at ${keyOf(chain.points[from])} cannot be refined`);
      if (isWater(chain.left) || isWater(chain.right)) wet.add(keyOf(point));
      chain.points.splice(from + 1, 0, point);
      chain.heights.splice(from + 1, 0, heightOf(point));
      chain.keep.splice(from + 1, 0, 1);
      return;
    }
    let [worst, at] = [-1, -1];
    for (let k = from + 1; k < to; k += 1) {
      const s = chain.score(from, to, k);
      if (s > worst) [worst, at] = [s, k];
    }
    // A span with no height to score (no survey under it) cannot be refined
    // by its worst vertex: keeping nothing, the repair that asked would ask
    // again for ever (a build hung so, 2026-11-13). Between owners that are
    // all dropped after meshing (isDropped: a block's pad cells beyond the
    // raster in a place without a water level, slice.mjs) the span's middle
    // vertex is put back instead, so the span splits and the repair ends:
    // it chooses which of the chain's own points stays, never a height, and
    // none of it is written. Anywhere else it fails, naming the place.
    if (at < 0 && [chain.left, chain.right].every((o) => o === NONE || isDropped(o))) at = Math.floor((from + to) / 2);
    invariant(at >= 0, `far tile: the boundary at ${keyOf(chain.points[from])} has no survey to refine it by`);
    chain.keep[at] = 1;
  };

  const free = []; // points added inside the tile, in insertion order
  const freeKeys = new Set();
  // Repairs crossings until none is left (docs/SHAPES.md).
  const repair = () => {
    for (;;) {
      const segments = segmentsOf(chains);
      const hash = spatialHash(8000);
      segments.forEach((segment, index) => hash.add(segment.a, segment.b, index));
      const fix = new Map(); // segment -> a survey point on it, if any
      segments.forEach((s, index) => {
        for (const other of hash.near(s.a, s.b)) {
          if (other <= index || !conflict(s, segments[other])) continue;
          const t = segments[other];
          const fixable = [s, t].filter((u) => !chains[u.chain].seam && u.to - u.from > 1);
          invariant(fixable.length > 0, `far tile: boundaries ${keyOf(s.a)}–${keyOf(s.b)} and ${keyOf(t.a)}–${keyOf(t.b)} conflict and cannot be refined`);
          fixable.forEach((u) => fix.set(u, null));
        }
      });
      for (const p of free) {
        for (const index of hash.near(p, p)) {
          const s = segments[index];
          if (!inside(p, s.a, s.b)) continue;
          if (!fix.get(s)) fix.set(s, p);
        }
      }
      if (fix.size === 0) return { segments, hash };
      for (const [segment, point] of [...fix].sort(([s], [t]) => s.chain - t.chain || t.from - s.from)) refine(segment, point);
    }
  };

  // Each triangle's errors: its worst point, and that of its part farther
  // than the band (EDGE_BAND_MM, bandW to bandN) from the tile's edge (null when it has none, the
  // whole when it lies all farther). The bound: that part within the
  // tolerance, the whole within twice it.
  const errorsOf = (corners, heights, tolerance) => {
    const area = orient(...corners);
    const meshAt = (p) => (orient(corners[1], corners[2], p) * heights[0] + orient(corners[2], corners[0], p) * heights[1] + orient(corners[0], corners[1], p) * heights[2]) / area;
    const polygon = corners.map((p, k) => ({ p, side: k, on: null }));
    const all = worstPoint(polygon, meshAt, survey, W, tolerance, waterM, rect, verticalM);
    const [x0, y0, x1, y1] = rect ?? [0, 0, W, W];
    if (corners.every((p) => p[0] - x0 >= bandW && x1 - p[0] >= bandE && p[1] - y0 >= bandS && y1 - p[1] >= bandN)) return { all, inside: all };
    const core = clipToSquare(polygon, [x0 + bandW, y0 + bandS], [x1 - bandE, y1 - bandN]);
    const twice = core.reduce((sum, { p }, k) => sum + p[0] * core[(k + 1) % core.length].p[1] - core[(k + 1) % core.length].p[0] * p[1], 0);
    return { all, inside: twice > 0 ? worstPoint(core, meshAt, survey, W, tolerance, waterM, rect, verticalM) : null };
  };
  // Within tolerance, and no point on the water's other side from the
  // survey (worstPoint, wrongSide).
  const settled = (errors, tolerance) => errors.all.error <= tolerance && !errors.all.wrongSide;
  // The part is within the whole: within the tolerance whenever the whole
  // is, though its floating-point worst may differ in the last bit.
  const breaking = ({ all, inside }, tolerance) => (all.error <= tolerance ? null : inside && inside.error > tolerance ? inside : all.error > 2 * tolerance ? all : null);

  // Points and constraints, then greedy insertion until the mesh is within
  // the vertical tolerance everywhere, or nothing is left to add.
  const done = new Map(); // triangle (sorted point keys) -> its errors, once within tolerance or past adding to
  const breaks = new Map(); // survey edges kept as mesh edges, by their ends' keys
  refineMesh: for (;;) {
    const { segments, hash } = repair();
    const points = [];
    const index = new Map();
    const pointIndex = (p) => {
      const key = keyOf(p);
      if (!index.has(key)) {
        index.set(key, points.length);
        points.push(p);
      }
      return index.get(key);
    };
    const constraints = segments.map((s) => [pointIndex(s.a), pointIndex(s.b)]);
    for (const p of free) pointIndex(p);
    const del = new Delaunator(points.flat());
    const con = new Constrainautor(del);
    // Owners on either side of each constrained segment, by directed pair.
    const sideOwner = new Map();
    const segmentAt = new Map();
    segments.forEach((s, k) => {
      const chain = chains[s.chain];
      const [i, j] = constraints[k];
      con.constrainOne(i, j);
      sideOwner.set(`${i}>${j}`, chain.left);
      sideOwner.set(`${j}>${i}`, chain.right);
      segmentAt.set(`${i}>${j}`, s);
      segmentAt.set(`${j}>${i}`, s);
    });
    // Survey edges kept as edges of the mesh (breaks), where a mesh edge
    // crossed one whose ends were both in the mesh already. Owners flood
    // across them. One that meets a boundary but at an end, or holds a
    // point, waits.
    const freeHash = spatialHash(8000);
    free.forEach((p, k) => freeHash.add(p, p, k));
    const breakAt = new Set();
    const blocked = new Map(); // a break that meets boundaries -> those boundaries
    for (const [id, [u, v]] of breaks) {
      // Split at the points on it, or within a millimetre of it where a
      // boundary crossing it took a vertex; each piece that meets a
      // boundary but at its ends waits.
      const near = [...hash.near(u, v)].map((k) => segments[k]);
      const length = Math.hypot(v[0] - u[0], v[1] - u[1]);
      const along = (p) => ((p[0] - u[0]) * (v[0] - u[0]) + (p[1] - u[1]) * (v[1] - u[1])) / length;
      const onIt = (p) => along(p) > 0 && along(p) < length && Math.abs(orient(u, v, p)) <= length;
      const stops = [u, v, ...[...freeHash.near(u, v)].map((k) => free[k]).filter((p) => inside(p, u, v)), ...near.flatMap((segment) => [segment.a, segment.b]).filter(onIt)];
      const sorted = [...new Map(stops.map((p) => [keyOf(p), p])).values()].sort((p, q) => along(p) - along(q));
      for (let k = 1; k < sorted.length; k += 1) {
        const piece = { a: sorted[k - 1], b: sorted[k] };
        if (!index.has(keyOf(piece.a)) || !index.has(keyOf(piece.b))) continue;
        const across = near.filter((segment) => conflict(piece, segment));
        // A boundary along the piece (a road or area edge on a grid line,
        // or a boundary's vertices within a millimetre of it) is a mesh edge
        // there already: its ends are stops, so the piece is that boundary.
        if (across.some((segment) => orient(piece.a, piece.b, segment.a) === 0 && orient(piece.a, piece.b, segment.b) === 0)) continue;
        if (across.length > 0) {
          blocked.set(id, [...(blocked.get(id) ?? []), ...across]);
          continue;
        }
        const [i, j] = [index.get(keyOf(piece.a)), index.get(keyOf(piece.b))];
        con.constrainOne(i, j);
        breakAt.add(`${i}>${j}`).add(`${j}>${i}`);
      }
    }
    const { triangles: T, halfedges: H } = del;
    const count = T.length / 3;
    const ccw = new Uint8Array(count);
    for (let t = 0; t < count; t += 1) {
      const turn = orient(points[T[3 * t]], points[T[3 * t + 1]], points[T[3 * t + 2]]);
      invariant(turn !== 0, "far tile: a degenerate triangle");
      ccw[t] = turn > 0 ? 1 : 0;
    }
    const next = (e) => (e % 3 === 2 ? e - 2 : e + 1);
    // One owner per triangle: the triangles are split into regions by the
    // boundaries (constraints but breaks), and each region takes the owner
    // its boundaries give it on their sides. A region given two owners is
    // simplified chains that left a piece on the wrong side of another
    // without crossing it (a bay simplified away past its islet, or two
    // chains meeting at a junction in the wrong order): its spans are
    // refined, as crossing repair does, until none is left.
    const boundary = (e) => con.isConstrained(e) && !breakAt.has(`${T[e]}>${T[next(e)]}`);
    const region = new Int32Array(count).fill(-1);
    const regions = [];
    for (let seed = 0; seed < count; seed += 1) {
      if (region[seed] >= 0) continue;
      region[seed] = regions.length;
      const queue = [seed];
      while (queue.length > 0) {
        const t = queue.pop();
        for (let e = 3 * t; e < 3 * t + 3; e += 1) {
          if (boundary(e) || H[e] === -1) continue;
          const u = Math.floor(H[e] / 3);
          if (region[u] >= 0) continue;
          region[u] = regions.length;
          queue.push(u);
        }
      }
      regions.push({ owners: new Set(), segments: new Set() });
    }
    for (let e = 0; e < T.length; e += 1) {
      if (!boundary(e)) continue;
      const t = Math.floor(e / 3);
      const [i, j] = [T[e], T[next(e)]];
      regions[region[t]].owners.add(sideOwner.get(ccw[t] ? `${i}>${j}` : `${j}>${i}`));
      regions[region[t]].segments.add(segmentAt.get(`${i}>${j}`));
    }
    const misplaced = regions.filter((r) => r.owners.size > 1);
    if (misplaced.length > 0) {
      const spans = new Set(misplaced.flatMap((r) => [...r.segments]).filter((u) => !chains[u.chain].seam && u.to - u.from > 1));
      invariant(spans.size > 0, "far tile: a triangle between two owners");
      for (const segment of [...spans].sort((s, t) => s.chain - t.chain || t.from - s.from)) refine(segment, null);
      continue;
    }
    invariant(regions.every((r) => r.owners.size === 1), "far tile: a triangle no boundary reaches");
    const owner = Int32Array.from(region, (r) => [...regions[r].owners][0]);
    // Heights: every vertex of a water triangle (the waterline's among
    // them) at the water level, the rest on the survey.
    const inWater = new Uint8Array(points.length);
    for (let t = 0; t < count; t += 1) if (isWater(owner[t])) for (let k = 0; k < 3; k += 1) inWater[T[3 * t + k]] = 1;
    const heights = points.map((p, i) => (inWater[i] ? waterM : heightOf(p)));
    // A triangle by its owner's tolerance, its corners and their heights: a
    // point a simplified waterline once left in the water can lie on land
    // once it is refined.
    const triangleKey = (corners, o) => `${verticalOf(o)}|` + corners.map((i) => `${keyOf(points[i])}:${heights[i]}`).sort().join(" ");
    // A triangle's tolerance: its owner's, plus with wetSlack its waterline
    // corners' own offsets from the survey.
    const toleranceOf = (corners, o) => verticalOf(o) + (wetSlack ? Math.max(0, ...corners.filter((i) => inWater[i]).map((i) => Math.abs(heights[i] - survey.heightAt(...points[i])))) : 0);

    const measure = (corners, o) => errorsOf(corners.map((i) => points[i]), corners.map((i) => heights[i]), verticalOf(o));

    // Each land triangle's worst point (worstPoint), and what is added for
    // it: on a boundary, the boundary's next original vertex, or, on one
    // original edge, the point itself; elsewhere a survey vertex next to
    // it that the mesh lacks, or else the point itself, rounded to the
    // millimetre. Each addition is new, so this ends.
    let added = 0;
    const refineSpans = new Map(); // segment -> the survey vertex to split it at, or null
    // One original edge -> where it crosses a survey edge, rounded: applied
    // in a round of their own, so that no other change meets them unchecked.
    const steiner = new Map();
    // Adds a point inside the tile that the mesh lacks; true if it is new
    // or already added this round.
    const addFree = (p) => {
      if (index.has(keyOf(p)) || p[0] <= 0 || p[1] <= 0 || p[0] >= W || p[1] >= W) return false;
      if (rect && !beyondBand(p)) return false;
      if (!freeKeys.has(keyOf(p))) {
        freeKeys.add(keyOf(p));
        free.push(p);
        added += 1;
      }
      return true;
    };
    const newBreaks = new Set();
    // A boundary span refined for a point on it (on a triangle edge or
    // where it crosses a survey edge): its next original vertex, or, on
    // one original edge, `exact` (a survey vertex on it) or the millimetre
    // nearest `point` that splits it cleanly. False if there is none.
    const refineAt = (segment, exact, point) => {
      if (chains[segment.chain].seam) return false;
      if (refineSpans.has(segment) || steiner.has(segment)) return true;
      if (segment.to - segment.from > 1 || exact) {
        refineSpans.set(segment, exact ?? null);
        return true;
      }
      const [X, Y] = point;
      const near = [[Math.floor(X), Math.floor(Y)], [Math.ceil(X), Math.floor(Y)], [Math.floor(X), Math.ceil(Y)], [Math.ceil(X), Math.ceil(Y)]]
        .sort((p, q) => Math.hypot(p[0] - X, p[1] - Y) - Math.hypot(q[0] - X, q[1] - Y));
      const split = near.find((p) => splits(segment, p));
      if (split) steiner.set(segment, split);
      return split != null;
    };
    // Whether one original edge can be split at `point` this round: neither
    // half meets another boundary but at an end.
    const halves = [];
    const splits = (segment, point) => {
      if (same(point, segment.a) || same(point, segment.b)) return false;
      const parts = [{ a: segment.a, b: point }, { a: point, b: segment.b }];
      const others = [...hash.near(segment.a, segment.b)].map((k) => segments[k]).filter((other) => other !== segment).concat(halves);
      if (parts.some((part) => others.some((other) => conflict(part, other)))) return false;
      halves.push(...parts);
      return true;
    };
    for (let t = 0; t < count; t += 1) {
      if (owner[t] === NONE || isWater(owner[t]) || isFlat(owner[t])) continue;
      const corners = ccw[t] ? [T[3 * t], T[3 * t + 1], T[3 * t + 2]] : [T[3 * t], T[3 * t + 2], T[3 * t + 1]];
      const o = owner[t];
      const key = triangleKey(corners, o);
      if (done.has(key)) continue;
      const errors = measure(corners, o);
      if (settled(errors, toleranceOf(corners, o))) {
        done.set(key, errors);
        continue;
      }
      // The worst point farther than EDGE_BAND_MM from the tile's edge
      // first, where the bound is the tolerance itself.
      const worst = errors.inside?.error > toleranceOf(corners, o) ? errors.inside : errors.all;
      const onSegment = worst.edge == null ? null : segmentAt.get(`${corners[worst.edge]}>${corners[(worst.edge + 1) % 3]}`);
      // A border is never changed: a point on it is treated as one inside.
      const segment = onSegment && !(border && chains[onSegment.chain].seam) ? onSegment : null;
      const rounded = worst.point.map(Math.round);
      if (segment) {
        const exact = worst.candidates.find((c) => inside(c, segment.a, segment.b));
        if (!refineAt(segment, exact, worst.point)) done.set(key, errors);
        continue;
      }
      if (worst.candidates.some(addFree)) continue;
      if (worst.across) {
        // Keep the survey edge as an edge of the mesh (a break), as far as
        // the mesh has its ends: boundaries crossing it take a vertex there.
        const id = worst.across.map(keyOf).sort().join(" ");
        if (!breaks.has(id)) {
          breaks.set(id, worst.across);
          newBreaks.add(id);
          added += 1;
        }
        if (newBreaks.has(id)) continue;
        const [u, v] = worst.across;
        if ((blocked.get(id) ?? []).map((other) => refineAt(other, null, crossing(other.a, other.b, u, v))).some(Boolean)) continue;
        if (worst.across.every((p) => index.has(keyOf(p)))) {
          done.set(key, errors);
          continue;
        }
        // An end the mesh cannot take (on the tile's edge, where its seam
        // dropped it): halve the stretch of the survey edge around the
        // point, between the points of it the mesh has, down to the
        // millimetre. A survey edge runs along a grid line or a diagonal,
        // so each whole millimetre step along it lies exactly on it, on
        // the survey: the error there is the survey's along the edge,
        // which tends to the seam's own.
        const [sx, sy] = [Math.sign(v[0] - u[0]), Math.sign(v[1] - u[1])];
        const step = (d) => [u[0] + sx * d, u[1] + sy * d];
        const length = Math.max(Math.abs(v[0] - u[0]), Math.abs(v[1] - u[1]));
        const at = sx !== 0 ? Math.abs(worst.point[0] - u[0]) : Math.abs(worst.point[1] - u[1]);
        let [low, high] = [0, length];
        // With a border, the stretch ends where the survey edge enters the
        // band along it: the border's point there may have been simplified
        // away, and no point is added in the band (EDGE_BAND_MM).
        const within = (p) => !rect || beyondBand(p);
        for (let d = 1; d < length; d += 1) {
          if (!within(step(d))) {
            if (d < at) low = d;
            else {
              high = d;
              break;
            }
            continue;
          }
          if (!index.has(keyOf(step(d)))) continue;
          if (d > at) {
            high = d;
            break;
          }
          low = d;
        }
        if (addFree(step(Math.round((low + high) / 2)))) continue;
      } else if (addFree(rounded)) continue;
      // Nothing left to add for it: the bound below decides.
      done.set(key, errors);
    }
    // Last first along each chain, so a split does not move the spans before it.
    for (const [segment, point] of [...(added > 0 || refineSpans.size > 0 ? refineSpans : steiner)].sort(([s], [t]) => s.chain - t.chain || t.from - s.from)) {
      refine(segment, point);
      added += 1;
    }
    if (added > 0) continue;

    const used = new Map();
    const vertices = [];
    const out = [];
    let worst = 0;
    let beyond = null;
    // Each owner's own worst too: a group of tiles meshed as one (slice.mjs)
    // writes its owners' parts apart, each with its own worst.
    const worstOf = new Map();
    for (let t = 0; t < count; t += 1) {
      if (owner[t] === NONE) continue;
      const corners = ccw[t] ? [T[3 * t], T[3 * t + 1], T[3 * t + 2]] : [T[3 * t], T[3 * t + 2], T[3 * t + 1]];
      const o = owner[t];
      const errors = isWater(o) || isFlat(o) ? null : done.get(triangleKey(corners, o));
      const broken = errors && breaking(errors, toleranceOf(corners, o));
      if (broken) {
        const [X, Y] = broken.point;
        // A break can pass through a boundary vertex up to a millimetre
        // off the survey edge. On a steep crease even that can leave a
        // triangle across the edge outside the bound. Only when about to
        // fail, take the nearest whole millimetre on the survey edge and
        // mesh again. Leave constraints and the band along the sides alone.
        // The cache key sorts the corners. Read the side index again in
        // this round's order before looking up the boundary.
        const hit = breaking(measure(corners, o), toleranceOf(corners, o));
        if (hit?.across && hit.edge != null && hit.across.every((p) => index.has(keyOf(p)))) {
          const [u, v] = hit.across;
          const d = Math.round(Math.max(Math.abs(hit.point[0] - u[0]), Math.abs(hit.point[1] - u[1])));
          const p = u.map((x, k) => x + d * Math.sign(v[k] - x));
          const boundary = segmentAt.has(`${corners[hit.edge]}>${corners[(hit.edge + 1) % 3]}`);
          if (!boundary && (rect || p.every((x) => x >= EDGE_BAND_MM && x <= W - EDGE_BAND_MM)) && addFree(p)) continue refineMesh;
        }
        if (!beyond || broken.error > beyond.error_m) beyond = { error_m: broken.error, at_mm: [X, Y], text: `the mesh lies ${broken.error.toFixed(3)} m off the survey at ${(X / 1000).toFixed(4)}, ${(Y / 1000).toFixed(4)} m from the tile's south-west corner, ` +
          `${Math.min(X, Y, W - X, W - Y).toFixed(1)} mm from its edge${rect ? ` and ${Math.min(X - rect[0], Y - rect[1], rect[2] - X, rect[3] - Y).toFixed(1)} mm from its border` : ""}, beyond the bound (tolerance ${toleranceOf(corners, o)} m)` };
      }
      if (errors) {
        worst = Math.max(worst, errors.all.largest / verticalOf(o));
        worstOf.set(o, Math.max(worstOf.get(o) ?? 0, errors.all.largest / verticalOf(o)));
      }
      out.push({
        owner: o,
        corners: corners.map((i) => {
          if (!used.has(i)) {
            used.set(i, vertices.length);
            vertices.push({ point: points[i], height: heights[i] });
          }
          return used.get(i);
        }),
      });
    }
    return { vertices, triangles: out, worst, worstOf, beyond };
  }
}

// Where segment ab crosses the line through u and v.
function crossing(a, b, u, v) {
  const t = orient(u, v, a) / (orient(u, v, a) - orient(u, v, b));
  return [a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])];
}

// Where along segment p → q it crosses the survey's edges (the grid lines
// x = i·G and y = j·G and the diagonals x − y = k·G): the parameters t in
// (0, 1), sorted.
function surveyCrossings(p, q, G) {
  const ts = [];
  const along = (p0, d) => {
    if (d === 0) return;
    const [low, high] = [Math.min(p0, p0 + d), Math.max(p0, p0 + d)];
    for (let k = Math.floor(low / G) + 1; k * G < high; k += 1) ts.push((k * G - p0) / d);
  };
  along(p[0], q[0] - p[0]);
  along(p[1], q[1] - p[1]);
  along(p[0] - p[1], q[0] - q[1] - (p[0] - p[1]));
  return ts.sort((a, b) => a - b).filter((t, k, all) => k === 0 || t - all[k - 1] > 1e-12);
}

// A convex polygon ([{ p, side, on }], counter-clockwise: side, the
// triangle's side from p to the next point, or null; on, the triangle's
// side p lies on, if it is not a corner) cut to the rectangle from low to
// high ([x, y] each).
function clipToSquare(polygon, low, high) {
  let out = polygon;
  for (const f of [(p) => p[0] - low[0], (p) => high[0] - p[0], (p) => p[1] - low[1], (p) => high[1] - p[1]]) {
    const next = [];
    out.forEach((at, k) => {
      const to = out[(k + 1) % out.length];
      const [fa, fb] = [f(at.p), f(to.p)];
      if (fa >= 0) next.push(at);
      if (fa >= 0 === fb >= 0) return;
      const t = fa / (fa - fb);
      const p = [at.p[0] + t * (to.p[0] - at.p[0]), at.p[1] + t * (to.p[1] - at.p[1])];
      next.push({ p, side: fa >= 0 ? null : at.side, on: at.side });
    });
    out = next;
  }
  return out;
}

// The point of a convex polygon inside a mesh triangle (as clipToSquare
// takes it; tile millimetres) where the triangle's plane, meshAt, lies
// farthest from the survey. The survey is piecewise linear on its
// triangles, so that point is one of: a survey vertex in the polygon, a
// crossing of the polygon's sides with survey edges, or a corner of the
// polygon. Sides on the tile's square are the seams', which hold the
// tolerance by their own simplification (Seams), and are left out.
// With a water level (waterM), a point where the plane and the survey lie
// on opposite sides of it, the survey beyond the band the level's
// waterline is generalised in (half verticalM off the water: far-levels'
// levelSea), is on the wrong side: drawn land under the water where the
// survey is above it, or above where it is below. Inside the band the
// waterline's own vertices, at the water, lie up to half verticalM off the
// survey, and the land beside them with them. Points are ranked: farther
// than verticalM off the survey first, then on the wrong side, then by
// how far off. Returns { point, error, edge, candidates, across,
// wrongSide, largest }: edge, the triangle's side the point lies on, or
// null; candidates, the survey vertices nearest it strictly inside the
// tile, worst first; across, the survey edge it crosses there (or null);
// largest, the largest error over the polygon. With a border rectangle
// (meshTile's), sides along its lines are left out as the square's are.
// bandM: the level's tolerance, whose half is the waterline's band, when
// the triangle's own (verticalM) is tighter.
function worstPoint(polygon, meshAt, survey, W, verticalM, waterM, rect = null, bandM = verticalM) {
  const { cells, G } = survey;
  const corners = polygon.map(({ p }) => p);
  const interior = ([X, Y]) => X > 0 && Y > 0 && X < W && Y < W;
  let worst = null;
  let largest = 0;
  const rank = (error, wrongSide) => (error > verticalM ? 2 : wrongSide ? 1 : 0);
  const sideOf = (mesh, height) => waterM != null &&
    ((mesh < waterM && height > waterM + bandM / 2) || (mesh > waterM && height < waterM - bandM / 2));
  // Whether a point would rank above the worst so far.
  const above = (error, wrongSide) => worst == null || rank(error, wrongSide) > worst.rank || (rank(error, wrongSide) === worst.rank && error > worst.error);
  const consider = (point, mesh, height, edge, candidates, across = null) => {
    const [error, wrongSide] = [Math.abs(mesh - height), sideOf(mesh, height)];
    largest = Math.max(largest, error);
    if (above(error, wrongSide)) worst = { point, error, edge, candidates, across, wrongSide, rank: rank(error, wrongSide) };
  };
  polygon.forEach(({ p, on }) => consider(p, meshAt(p), survey.rawAt(...p), on, []));
  // Survey vertices strictly inside the tile, a row at a time between the
  // polygon's sides.
  const ys = corners.map((p) => p[1]);
  for (let j = Math.max(1, Math.ceil(Math.min(...ys) / G)); j <= Math.min(cells - 1, Math.floor(Math.max(...ys) / G)); j += 1) {
    const Y = j * G;
    let [x0, x1] = [Infinity, -Infinity];
    corners.forEach((p, k) => {
      const q = corners[(k + 1) % corners.length];
      if ((p[1] - Y) * (q[1] - Y) > 0) return;
      const xs = p[1] === q[1] ? [p[0], q[0]] : [p[0] + ((Y - p[1]) * (q[0] - p[0])) / (q[1] - p[1])];
      [x0, x1] = [Math.min(x0, ...xs), Math.max(x1, ...xs)];
    });
    for (let i = Math.max(1, Math.ceil(x0 / G) - 1); i <= Math.min(cells - 1, Math.floor(x1 / G) + 1); i += 1) {
      const p = [i * G, Y];
      const turns = corners.map((a, k) => orient(a, corners[(k + 1) % corners.length], p));
      if (turns.some((value) => value < 0)) continue;
      const on = turns.indexOf(0);
      consider(p, meshAt(p), survey.at(i, j), on < 0 ? null : polygon[on].side, [p]);
    }
  }
  // Along each side: its crossings with survey edges.
  const vertexError = (e) => Math.abs(meshAt(e) - survey.at(e[0] / G, e[1] / G));
  polygon.forEach(({ side }, k) => {
    const [p, q] = [corners[k], corners[(k + 1) % corners.length]];
    if ((p[0] === q[0] && (p[0] === 0 || p[0] === W)) || (p[1] === q[1] && (p[1] === 0 || p[1] === W))) return;
    if (rect && ((p[0] === q[0] && (p[0] === rect[0] || p[0] === rect[2])) || (p[1] === q[1] && (p[1] === rect[1] || p[1] === rect[3])))) return;
    for (const t of surveyCrossings(p, q, G)) {
      const X = [p[0] + t * (q[0] - p[0]), p[1] + t * (q[1] - p[1])];
      const [i, j] = [Math.floor(X[0] / G + 1e-9), Math.floor(X[1] / G + 1e-9)];
      const onX = Math.abs(X[0] - Math.round(X[0] / G) * G) < 1e-6;
      const onY = Math.abs(X[1] - Math.round(X[1] / G) * G) < 1e-6;
      if (onX && onY) continue; // a survey vertex: the rows above have it
      const [mesh, height] = [meshAt(X), survey.rawAt(...X)];
      largest = Math.max(largest, Math.abs(mesh - height));
      if (!above(Math.abs(mesh - height), sideOf(mesh, height))) continue;
      // The survey edge it crosses: a vertical, horizontal or diagonal one.
      const ends = onX ? [[Math.round(X[0] / G) * G, j * G], [Math.round(X[0] / G) * G, (j + 1) * G]]
        : onY ? [[i * G, Math.round(X[1] / G) * G], [(i + 1) * G, Math.round(X[1] / G) * G]]
          : [[i * G, j * G], [(i + 1) * G, (j + 1) * G]];
      consider(X, mesh, height, side, ends.filter(interior).sort((u, v) => vertexError(v) - vertexError(u)), ends);
    }
  });
  return { ...worst, largest };
}
