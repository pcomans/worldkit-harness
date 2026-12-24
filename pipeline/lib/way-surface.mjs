// The drawn place (docs/GRADING.md, The ribbon): points, each with a height
// that is free (an unknown of its run's fit) or a fixed blend of other
// points [[point, weight]]; pieces, each the triangles of one cell or one
// triangle of a region, with the corners its ground is sampled over and
// the segments of its run's line it lies along; each drawn line's points
// in order; each cross-section's straight pieces; and the mesh the check
// reads. The triangles are the surface: the fit sets their corners'
// heights, and nothing else is drawn.

import { BoxIndex, ON_EDGE_M, boxOf, nearestOn } from "./way-geometry.mjs";

// The triangles drawing a cell between two stations' points at the travel
// lines' offsets (way-lines.mjs, OFFSETS), a and b, each from right to
// left: two to each strip between neighbouring travel lines, so that every
// travel line runs along triangles' edges (a fan's shared point draws
// nothing between itself).
export const cellTriangles = (a, b) => a.slice(1).flatMap((_, k) => [[a[k], a[k + 1], b[k + 1]], [a[k], b[k + 1], b[k]]]).filter(([p, q, r]) => p !== q && q !== r && r !== p);

// The outline of a piece's triangles: their edges that no two of them
// share, chained into a ring of point ids.
function boundary(draw) {
  const count = new Map();
  for (const T of draw) for (let e = 0; e < 3; e += 1) {
    const key = [T[e], T[(e + 1) % 3]].sort((a, b) => a - b).join();
    count.set(key, (count.get(key) ?? 0) + 1);
  }
  const next = new Map();
  for (const T of draw) for (let e = 0; e < 3; e += 1) {
    const [a, b] = [T[e], T[(e + 1) % 3]];
    if (count.get([a, b].sort((u, v) => u - v).join()) === 1) next.set(a, b);
  }
  const start = next.keys().next().value;
  const ring = [start];
  for (let id = next.get(start); id !== start; id = next.get(id)) ring.push(id);
  return ring;
}

// Ground that cannot be drawn cleanly at cells cell..last of a part
// (between its stations cell and last + 1; no cell known: the whole part),
// found as the part is drawn (way-clip.mjs, drawPart) or, naming the part
// (Surface.parts), as its run is fitted (way-solve.mjs): the part is drawn
// again without that stretch, which is listed (way-fit.mjs).
export class Undrawable extends Error {
  constructor(reason, cell, { last = cell, part } = {}) {
    super(reason);
    Object.assign(this, { cell, last, part });
  }
}

// The boxes round a saved run's pieces, in order.
const boxes = new WeakMap();
export function boxesOf(result) {
  if (!boxes.has(result)) {
    const place = (k) => (k < result.points.length ? result.points[k] : result.others[k - result.points.length]).p;
    boxes.set(result, result.pieces.map(({ draw }) => boxOf(draw.flat().map(place))));
  }
  return boxes.get(result);
}

// A saved run (Surface.saved) with only the pieces whose boxes `keep`, and
// the points those use; the numbers of the rest stay, empty. Its travel
// lines are whole: a line is read only where ground near it changed. Null
// where no piece is kept.
export function trimmed(result, keep) {
  const own = result.points.length;
  const around = boxesOf(result);
  const pieces = result.pieces.filter((_, k) => keep(around[k]));
  if (!pieces.length) return null;
  const used = new Set();
  const use = (k) => {
    if (k < 0 || used.has(k)) return;
    used.add(k);
    if (k < own) result.points[k].def?.forEach(([g]) => use(g));
  };
  for (const { draw, c, travel } of pieces) [draw.flat(), c, travel?.ids.flat() ?? []].forEach((list) => list.forEach(use));
  return {
    pieces,
    travel: result.travel,
    parts: result.parts,
    points: result.points.map((point, k) => (used.has(k) ? point : null)),
    others: result.others.map((point, k) => (used.has(own + k) ? point : null)),
    lines: [],
    sections: [],
    stations: [],
  };
}

export class Surface {
  constructor() {
    this.x = [];
    this.y = [];
    this.def = [];
    this.run = [];
    this.z = [];
    this.pieces = [];
    this.lines = [];
    this.travel = [];
    this.parts = 0;
    this.sections = [];
    this.stations = [];
    this.index = new BoxIndex();
    this.items = [];
    this.onEdge = new Map();
    this.settled = 0;
  }

  // What is drawn now, to go back to (rollback) or keep (keep). Marks
  // nest (a run's, then each of its parts'): while one is open, every split
  // of a piece's triangles and outline is journalled with what they were,
  // and every point added on an edge; a mark holds the lengths of every
  // list and how far the journal had got.
  mark() {
    const lists = ["x", "y", "def", "run", "pieces", "items", "lines", "travel", "sections", "stations"];
    this.journal ??= { split: [], onEdge: [], open: 0 };
    this.journal.open += 1;
    return { lists: lists.map((name) => [name, this[name].length]), parts: this.parts, index: this.index.items.length, split: this.journal.split.length, onEdge: this.journal.onEdge.length };
  }

  // Back to what `mark` (the innermost open mark) saw: what was drawn since
  // is gone, every split since undone, and every point added on an edge
  // since forgotten (a later point given its id is not on that edge).
  rollback({ lists, parts, index, split, onEdge }) {
    for (const { k, draw, ring, points } of this.journal.split.splice(split).reverse()) {
      this.pieces[k].draw.splice(0, Infinity, ...draw);
      this.pieces[k].ring.splice(0, Infinity, ...ring);
      this.items[k].points.splice(0, Infinity, ...points);
    }
    for (const key of this.journal.onEdge.splice(onEdge)) this.onEdge.get(key).pop();
    for (const [name, length] of lists) this[name].length = length;
    // Heights the fit set on points now gone are forgotten (a later point
    // given its id is settled afresh).
    if (this.z.length > this.x.length) this.z.length = this.x.length;
    this.parts = parts;
    this.index.truncate(index);
    this.close();
  }

  // What was drawn since `mark` (the innermost open mark) stays.
  keep() {
    this.close();
  }

  close() {
    this.journal.open -= 1;
    if (!this.journal.open) this.journal = null;
  }

  point(p, def, run) {
    this.x.push(p[0]);
    this.y.push(p[1]);
    this.def.push(def);
    this.run.push(run);
    return this.x.length - 1;
  }

  at(id) {
    return [this.x[id], this.y[id]];
  }

  // A point on a host's edge, its height the edge's: `ids` and `weights`
  // the edge's corners and the point's share of each. One point however
  // often it is asked for within ON_EDGE_M of a place.
  hostPoint(p, ids, weights, run) {
    if (weights.length === 1 || weights[1] === 0) return ids[0];
    if (weights[0] === 0) return ids[1];
    const key = (i, j) => `${i},${j}`;
    const [ci, cj] = [Math.floor(p[0] / ON_EDGE_M / 4), Math.floor(p[1] / ON_EDGE_M / 4)];
    for (let i = ci - 1; i <= ci + 1; i += 1) {
      for (let j = cj - 1; j <= cj + 1; j += 1) {
        for (const id of this.onEdge.get(key(i, j)) ?? []) if (Math.hypot(this.x[id] - p[0], this.y[id] - p[1]) <= ON_EDGE_M) return id;
      }
    }
    const id = this.point(p, ids.map((g, k) => [g, weights[k]]), run);
    if (!this.onEdge.has(key(ci, cj))) this.onEdge.set(key(ci, cj), []);
    this.onEdge.get(key(ci, cj)).push(id);
    this.journal?.onEdge.push(key(ci, cj));
    return id;
  }

  // A piece: triangles `draw` (point ids), its ground sampled over corners
  // c ([L0, R0, L1, R1]; a triangle [p, q, r, r]), within `reach` (the
  // segments [a, b, half width] of its run's line it lies along), with its
  // way, run, arc s along its line, part and cells [j0, j1) of that part; a
  // cell's `travel`: its two stations' points at the travel lines' offsets
  // and where each lies across them (0 at the right edge, 1 at the left).
  piece(draw, c, { way, run, s, part, cells, cell, reach, travel }) {
    const ring = boundary(draw);
    const k = this.pieces.length;
    this.pieces.push({ draw, c, P: c.map((id) => this.at(id)), way, run, s, part, cells, cell, reach, travel, ring });
    const points = ring.map((id) => this.at(id));
    this.items.push({ run, piece: k, points, ids: ring, draw, at: (id) => this.at(id) });
    this.index.add(boxOf(points), this.items[k]);
    return k;
  }

  // The run's pieces from `first` and those of the runs `hosts` made to
  // conform: each corner of either lying inside an edge of the other's
  // triangles or the run's own (where a line of the run ends on a host's
  // edge, or a host's corner lies along the run's outline or on one of its
  // lines) is made a corner of the triangles there. Each such triangle is split in two at it: its height on the edge
  // is the edge's, so neither surface changes.
  conform(first, hosts) {
    const own = new Set(Array.from({ length: this.pieces.length - first }, (_, k) => first + k));
    const near = (p, keep) => this.index.near([p[0] - ON_EDGE_M, p[1] - ON_EDGE_M, p[0] + ON_EDGE_M, p[1] + ON_EDGE_M]).filter(keep).map((item) => item.piece);
    const corners = new Set();
    for (const k of own) for (const T of this.pieces[k].draw) for (const id of T) corners.add(id);
    for (const id of [...corners].sort((a, b) => a - b)) this.split(id, near(this.at(id), (item) => hosts.has(item.run) || own.has(item.piece)));
    const hostCorners = new Set();
    for (const k of own) for (const item of this.index.near(boxOf(this.pieces[k].ring.map((id) => this.at(id))))) if (hosts.has(item.run)) for (const id of item.ids) hostCorners.add(id);
    for (const id of [...hostCorners].sort((a, b) => a - b)) this.split(id, near(this.at(id), (item) => own.has(item.piece)));
  }

  // Every triangle of the pieces with an edge that `id` lies inside (within
  // ON_EDGE_M, not at its ends) split in two at it, in its own turn; each
  // outline with that edge gains it.
  split(id, pieces) {
    const p = this.at(id);
    const inside = (a, b) => {
      const { t, d } = nearestOn(p, this.at(a), this.at(b));
      return a !== id && b !== id && d <= ON_EDGE_M && t > 0 && t < 1;
    };
    const edge = (a, b) => (a < b ? `${a},${b}` : `${b},${a}`);
    const edges = new Set();
    const cut = (k) => {
      const { draw, ring } = this.pieces[k];
      for (let i = draw.length - 1; i >= 0; i -= 1) {
        const e = [0, 1, 2].find((v) => inside(draw[i][v], draw[i][(v + 1) % 3]));
        if (e === undefined) continue;
        this.journal?.split.push({ k, id, draw: [...draw], ring: [...ring], points: [...this.items[k].points] });
        const [a, b, c] = [draw[i][e], draw[i][(e + 1) % 3], draw[i][(e + 2) % 3]];
        edges.add(edge(a, b));
        draw.splice(i, 1, [a, id, c], [id, b, c]);
      }
      for (let i = 0; i < ring.length; i += 1) {
        if (!inside(ring[i], ring[(i + 1) % ring.length])) continue;
        ring.splice(i + 1, 0, id);
        this.items[k].points.splice(i + 1, 0, p);
        break;
      }
    };
    pieces.forEach(cut);
    // A triangle of any other run with an edge just split is split too:
    // an edge two hosts share stays one edge where a run one of them hosts
    // ends on it (the other may be no host of that run).
    if (!edges.size) return;
    const done = new Set(pieces);
    for (const { piece: k } of this.index.near([p[0] - ON_EDGE_M, p[1] - ON_EDGE_M, p[0] + ON_EDGE_M, p[1] + ON_EDGE_M])) {
      if (done.has(k) || !this.pieces[k].draw.some((T) => [0, 1, 2].some((v) => edges.has(edge(T[v], T[(v + 1) % 3]))))) continue;
      done.add(k);
      cut(k);
    }
  }

  // The fitted height of a point whose run has been fitted, or of a blend
  // of such points.
  height(id) {
    return this.z[id] ?? this.def[id].reduce((sum, [g, c]) => sum + c * this.height(g), 0);
  }

  // The heights of every point added since the last run was settled.
  settle() {
    for (let id = this.settled; id < this.x.length; id += 1) this.z[id] ??= this.height(id);
    this.settled = this.x.length;
  }

  // What run `run` drew and was fitted to (from `first`, the lengths before
  // it), apart from this surface: plain data naming every point it has from
  // another run by that run and the point's place among its points, so that
  // it can be put on any surface (add). `origin`: each point here of another
  // run -> [that run's name, the point's place among its points]; `wayOf` a
  // way's place among the run's own.
  saved(first, { origin, wayOf }) {
    const edged = new Set([...this.onEdge.values()].flat());
    const others = [];
    const seen = new Map();
    const n = this.x.length - first.points;
    // A point's number: its own from 0, others' after them.
    const ref = (id) => {
      if (id < 0) return id;
      if (id >= first.points) return id - first.points;
      if (!seen.has(id)) {
        seen.set(id, n + others.length);
        const [run, at] = origin.get(id);
        others.push({ run, at, p: this.at(id), z: this.z[id] });
      }
      return seen.get(id);
    };
    const points = [];
    for (let id = first.points; id < this.x.length; id += 1) {
      const def = this.def[id];
      points.push({ p: this.at(id), z: this.z[id], def: def && def.map(([g, w]) => [ref(g), w]), edged: edged.has(id) });
    }
    const part = (k) => k - first.parts;
    return {
      pieces: this.pieces.slice(first.pieces).map(({ draw, c, way, s, part: p, cells, cell, reach, travel }) => ({
        draw: draw.map((T) => T.map(ref)), c: c.map(ref), way: wayOf(way), s, part: part(p), cells, cell, reach,
        travel: travel ? { ...travel, ids: travel.ids.map((ids) => ids.map(ref)) } : null,
      })),
      lines: this.lines.slice(first.lines).map((line) => ({ ...line, way: wayOf(line.way), points: Array.from(line.points, ref), onHost: [...line.onHost], along: [...line.along], pointWay: line.pointWay.map(wayOf) })),
      travel: this.travel.slice(first.travel).map(({ part: p, size, u, points: path, segWay, segCells, cyclic }) => ({ part: part(p), size, u, points: path, segWay: segWay.map(wayOf), segCells, cyclic })),
      sections: this.sections.slice(first.sections).map(({ ids, way }) => ({ ids: ids.map(ref), way: wayOf(way) })),
      stations: this.stations.slice(first.stations).map(({ ids, way }) => ({ ids: ids.map(ref), way: wayOf(way) })),
      parts: this.parts - first.parts,
      points,
      others,
    };
  }

  // Puts a saved run on this surface as run `run`, making it and `hosts`
  // conform as when it was drawn. A point it has from a run in `ids` (each
  // run here by name -> its points) is that run's; from a run not here, a
  // point of the height it had. Returns its own points.
  add(result, run, hosts, { ids, way }) {
    const points = [];
    const own = result.points.length;
    const others = result.others.map((other) => {
      if (!other) return undefined;
      const { run: from, at, p, z } = other;
      const known = ids.get(from)?.[at];
      if (known !== undefined) return known;
      const g = this.point(p, null, -1);
      this.z[g] = z;
      return g;
    });
    const at = (k) => (k < 0 ? k : k < own ? points[k] : others[k - own]);
    // A point on a line's straight step can come before the points it lies
    // between: every point first, then what each is a blend of.
    for (const point of result.points) {
      if (!point) {
        points.push(undefined);
        continue;
      }
      const { p, z, def, edged } = point;
      const count = this.x.length;
      const g = edged ? this.hostPoint(p, def.map(([k]) => at(k)), def.map(([, w]) => w), run) : this.point(p, null, run);
      if (g === count) this.z[g] = z;
      points.push(g);
    }
    result.points.forEach((point, k) => { if (point?.def && !point.edged) this.def[points[k]] = point.def.map(([g, w]) => [at(g), w]); });
    const first = this.pieces.length;
    const part = (k) => k + this.parts;
    for (const { draw, c, way: w, part: p, travel, ...rest } of result.pieces)
      this.piece(draw.map((T) => T.map(at)), c.map(at), { ...rest, way: way(w), run, part: part(p), travel: travel ? { ...travel, ids: travel.ids.map((list) => list.map(at)) } : undefined });
    for (const line of result.lines) this.lines.push({ ...line, way: way(line.way), points: Int32Array.from(line.points, at), onHost: Uint8Array.from(line.onHost), along: Uint8Array.from(line.along), pointWay: line.pointWay.map(way) });
    for (const line of result.travel) this.travel.push({ ...line, run, part: part(line.part), segWay: line.segWay.map(way) });
    for (const { ids: list, way: w } of result.sections) this.sections.push({ ids: list.map(at), way: way(w), hosts: [-1, -1] });
    for (const { ids: list, way: w } of result.stations) this.stations.push({ ids: list.map(at), way: way(w) });
    this.parts += result.parts;
    this.conform(first, hosts);
    this.settled = this.x.length;
    return points;
  }

  // The triangles created or changed since `mark` (the innermost open
  // mark), with `first` the first piece drawn since: every triangle of a
  // piece drawn since, and every triangle of an earlier piece split since
  // (directly or through the cascade) that it did not have at the mark.
  // Each as its corners' point ids.
  changedSince(first, mark) {
    const out = [];
    for (let k = first; k < this.pieces.length; k += 1) out.push(...this.pieces[k].draw);
    const before = new Map();
    for (const { k, draw } of this.journal.split.slice(mark.split)) if (k < first && !before.has(k)) before.set(k, draw);
    const key = (T) => [...T].sort((a, b) => a - b).join();
    for (const [k, draw] of before) {
      const had = new Set(draw.map(key));
      for (const T of this.pieces[k].draw) if (!had.has(key(T))) out.push(T);
    }
    return out;
  }

  // The part of what the check reads (below) that a reading of `travel`
  // needs: the triangles of `pieces` (indices), the travel lines `travel`
  // (each with its `segments`, if any: way-check.mjs, profileOf) and the
  // cross-section pieces from index `sections` on, every plan position and
  // height rounded to `quantum` if given (heights not yet settled read from
  // their blend); points renumbered.
  partMesh(ways, { hostRuns, beside }, { pieces, travel, sections = this.sections.length, quantum = 0 }) {
    const key = (way) => ways[way].source_key;
    const round = quantum ? (v) => Math.round(v / quantum) * quantum : (v) => v;
    const ids = new Map();
    const [x, y, z] = [[], [], []];
    const id = (g) => {
      if (!ids.has(g)) {
        ids.set(g, x.length);
        x.push(round(this.x[g]));
        y.push(round(this.y[g]));
        z.push(round(this.z[g] ?? this.height(g)));
      }
      return ids.get(g);
    };
    const [triangles, triangleWay, triangleRun, trianglePart, triangleCells] = [[], [], [], [], []];
    for (const k of pieces) {
      const { draw, way, run, part, cells } = this.pieces[k];
      for (const T of draw) {
        triangles.push(...T.map(id));
        triangleWay.push(key(way));
        triangleRun.push(run);
        trianglePart.push(part);
        triangleCells.push(...cells);
      }
    }
    // (The cross-sections' points numbered before the points are listed.)
    const crossSections = this.sections.slice(sections).map(({ ids: [a, b], way }) => ({ ids: [id(a), id(b)], way: key(way) }));
    return {
      x: Float64Array.from(x),
      y: Float64Array.from(y),
      z: Float64Array.from(z),
      travel: travel.map(({ run, part, size, u, points, segWay, segCells, cyclic, segments }) => ({ run, part, size, hosts: [...hostRuns[run]].sort((a, b) => a - b), joints: [...beside[run]].sort((a, b) => a - b), u, points: points.map((p) => p.map(round)), segWay: segWay.map(key), segCells, cyclic, segments })),
      sections: crossSections,
      triangles: Int32Array.from(triangles),
      triangleWay,
      triangleRun: Int32Array.from(triangleRun),
      trianglePart: Int32Array.from(trianglePart),
      triangleCells: Int32Array.from(triangleCells),
    };
  }

  // What the check reads (docs/GRADING.md, The check): points and heights;
  // the triangles, each with its way, run, part and cells; each station's
  // points at the travel lines' offsets (−1 where it has none); lines
  // (centre, lanes and edges: their points, which lie on a host's edge or
  // on their line's straight step, each point's way); travel lines (plan
  // polylines, each segment's way, the run, its hosts, `hosts`, and those of
  // them it reads on over, `joints` (way-spans.mjs); its part
  // and each segment's cells [j0, j1)); cross-section pieces.
  //
  // `quantum`: every plan position and height rounded to it, as the place
  // ships them (heights not yet settled read from their blend).
  mesh(ways, { hostRuns, beside }, { quantum = 0 } = {}) {
    const key = (way) => ways[way].source_key;
    const round = quantum ? (v) => Math.round(v / quantum) * quantum : (v) => v;
    const triangles = [];
    const triangleWay = [];
    const triangleRun = [];
    const trianglePart = [];
    const triangleCells = [];
    for (const { draw, way, run, part, cells } of this.pieces) {
      for (const T of draw) {
        triangles.push(...T);
        triangleWay.push(key(way));
        triangleRun.push(run);
        trianglePart.push(part);
        triangleCells.push(...cells);
      }
    }
    return {
      x: Float64Array.from(this.x, round),
      y: Float64Array.from(this.y, round),
      z: quantum ? Float64Array.from(this.x, (_, id) => round(this.z[id] ?? this.height(id))) : Float64Array.from(this.z),
      lines: this.lines.map((line) => ({ ...line, way: key(line.way), pointWay: line.pointWay.map(key) })),
      travel: this.travel.map(({ run, part, size, u, points, segWay, segCells, cyclic }) => ({ run, part, size, hosts: [...hostRuns[run]].sort((a, b) => a - b), joints: [...beside[run]].sort((a, b) => a - b), u, points: points.map((p) => p.map(round)), segWay: segWay.map(key), segCells, cyclic })),
      sections: this.sections.map(({ ids, way }) => ({ ids, way: key(way) })),
      stations: this.stations.map(({ ids, way }) => ({ ids, way: key(way) })),
      triangles: Int32Array.from(triangles),
      triangleWay,
      triangleRun: Int32Array.from(triangleRun),
      trianglePart: Int32Array.from(trianglePart),
      triangleCells: Int32Array.from(triangleCells),
    };
  }
}
