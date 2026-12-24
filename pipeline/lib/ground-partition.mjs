// The ground as one tiling: roads, areas and bare terrain cut into each other
// at zero lift.
//
// For every terrain triangle T (CHUNK_FORMAT.md, The terrain surface) the
// clip polygon inside T is partitioned by precedence, one Clipper call per
// step in the cell's own integer frame (booleans.mjs): free = T ∩ clip; for
// each layer in order, its visible region is free ∩ layer and free becomes
// free − layer; the terrain keeps what is left. A layer's polygons may
// overlap: the NonZero fill counts them as one region inside each call.
//
// The regions' boundaries are then snap-rounded to the millimetre grid the
// output uses: every region vertex marks its millimetre "hot pixel", and
// every boundary segment is routed through the centre of each hot pixel it
// passes. Boundaries that coincide, or nearly do, pass the same hot pixels
// and so come out as the same polyline, whichever region they belong to;
// both terrain triangles of a cell share one set of hot pixels, which also
// takes the neighbouring cells' hot pixels that lie on its sides, so
// neighbours agree too. One set per cell is a simplification, not a
// correctness fix: hot-pixel centres are whole millimetres and the diagonal
// runs at 45°, so only pixels within about 0.71 mm of the diagonal can
// touch the other triangle. Each
// region is then triangulated, and a vertex that the triangulator dropped
// from a straight run of boundary is put back into the edge it lies on
// (exactly: the coordinates are integers). The result tiles each terrain
// triangle without cracks, overlaps or T-junctions, and every triangle lies
// in its terrain plane to within the rounding: no lift is needed. Each cell's
// tiling is checked as it is made, and its edges against its neighbours'.

import earcut from "earcut";

import { ClipType, UNITS_PER_METRE, clipPaths, intersect, toPaths } from "./booleans.mjs";
import { CUT, OUTSIDE } from "./far-mesh.mjs";
import { bounds, distanceToLine, orient, rectangle } from "./geometry.mjs";
import { invariant, round3 } from "./util.mjs";

const MM = 1000;
// A cell's hot pixels whose centres lie within this distance (mm) of one of
// its sides are shared with the cell across that side, so both route their
// shared side through the same pixels. The pixels that must be shared are
// those the side passes through, whose centres lie on it (a side runs along
// an axis through whole millimetres); 1 mm is generous: sharing a pixel
// that no boundary on the other side passes through is harmless, as
// nothing is routed through it.
const EDGE_PIXEL_REACH_MM = 1;

const keyOf = (point) => `${point[0]},${point[1]}`;

// A Clipper unit in millimetres. A cell's points are converted to
// millimetres in its own frame (relative to its origin, a whole metre), as
// n · MM / UNITS_PER_METRE: exact, a power of two dividing an integer below
// 2⁵³, for points within 131 m of the origin.
const MM_PER_UNIT = MM / UNITS_PER_METRE;

// The hot pixel a point (mm) lies in: Math.round's, so pixel h is
// [h − 0.5, h + 0.5) on each axis and every point lies in exactly one.
const pixelOf = (point) => [Math.round(point[0]), Math.round(point[1])];
const samePixel = (a, b) => a[0] === b[0] && a[1] === b[1];

// Where segment p→q passes through the pixel centred on h: the middle of
// its parameter range inside the pixel, or null if it misses it or only
// touches it at a point (a line grazing a pixel's corner does not pass it).
function throughPixel(p, q, h) {
  let low = 0;
  let high = 1;
  for (const axis of [0, 1]) {
    const delta = q[axis] - p[axis];
    const min = h[axis] - 0.5 - p[axis];
    const max = h[axis] + 0.5 - p[axis];
    if (delta === 0) {
      if (min > 0 || max < 0) return null;
      continue;
    }
    const [t0, t1] = delta > 0 ? [min / delta, max / delta] : [max / delta, min / delta];
    low = Math.max(low, t0);
    high = Math.min(high, t1);
    if (low >= high) return null;
  }
  return (low + high) / 2;
}

// A float ring (mm) snap-rounded, then cleaned of repeated points and of
// spikes (where the polyline turns straight back). Each segment p→q becomes
// the polyline from p's own pixel, through the other hot pixels it passes,
// to q's own pixel. Two regions that share a segment (joinCrossings makes
// the segments they share the same) route it through the same pixels.
function snapRing(ring, hot) {
  const points = [];
  const add = (pixel) => {
    if (points.length === 0 || !samePixel(points.at(-1), pixel)) points.push(pixel);
  };
  for (let index = 0; index < ring.length; index += 1) {
    const p = ring[index];
    const q = ring[(index + 1) % ring.length];
    const [start, end] = [pixelOf(p), pixelOf(q)];
    const passed = [];
    for (const h of hot) {
      if (samePixel(h, start) || samePixel(h, end)) continue;
      const t = throughPixel(p, q, h);
      if (t != null) passed.push({ t, h });
    }
    passed.sort((a, b) => a.t - b.t || a.h[0] - b.h[0] || a.h[1] - b.h[1]);
    add(start);
    for (const { h } of passed) add(h);
    add(end);
  }
  if (points.length > 1 && samePixel(points[0], points.at(-1))) points.pop();
  for (let index = 0; points.length >= 3 && index < points.length;) {
    const previous = points[(index + points.length - 1) % points.length];
    const point = points[index];
    const next = points[(index + 1) % points.length];
    const back = (point[0] - previous[0]) * (next[0] - point[0]) + (point[1] - previous[1]) * (next[1] - point[1]) < 0;
    if (keyOf(previous) === keyOf(next) || (orient(previous, point, next) === 0 && back)) {
      points.splice(index, 1);
      if (keyOf(points[(index + points.length - 1) % points.length]) === keyOf(points[index % points.length])) points.splice(index % points.length, 1);
      index = Math.max(0, index - 2);
    } else {
      index += 1;
    }
  }
  return points;
}

function snapRegion(polygons, hot) {
  const snapped = [];
  for (const polygon of polygons) {
    const rings = [];
    for (const ring of polygon) {
      const points = snapRing(ring, hot);
      let doubled = 0;
      for (let index = 0; index < points.length; index += 1) doubled += orient([0, 0], points[index], points[(index + 1) % points.length]);
      if (points.length >= 3 && doubled !== 0) rings.push(points);
      else if (rings.length === 0) break; // the outer ring collapsed: so does the polygon
    }
    if (rings.length > 0) snapped.push(rings);
  }
  return snapped;
}

// Counter-clockwise triangles of a region (earcut, which may drop collinear
// points; insertCollinear puts them back).
function triangulate(polygons) {
  const triangles = [];
  for (const rings of polygons) {
    const flat = [];
    const holes = [];
    const points = [];
    for (const [index, ring] of rings.entries()) {
      if (index > 0) holes.push(points.length);
      for (const point of ring) {
        flat.push(point[0], point[1]);
        points.push(point);
      }
    }
    const indices = earcut(flat, holes, 2);
    for (let index = 0; index < indices.length; index += 3) {
      const [a, b, c] = [indices[index], indices[index + 1], indices[index + 2]].map((at) => points[at]);
      const turn = orient(a, b, c);
      if (turn > 0) triangles.push([a, b, c]);
      else if (turn < 0) triangles.push([a, c, b]);
    }
  }
  return triangles;
}

// Puts every point that lies exactly inside a triangle edge into that edge,
// splitting the triangle in two. Triangles are { id, corners }, CCW.
function insertCollinear(triangles, points) {
  for (const point of points) {
    for (let index = 0; index < triangles.length; index += 1) {
      const { id, corners } = triangles[index];
      for (let edge = 0; edge < 3; edge += 1) {
        const [a, b, c] = [corners[edge], corners[(edge + 1) % 3], corners[(edge + 2) % 3]];
        if (keyOf(point) === keyOf(a) || keyOf(point) === keyOf(b) || orient(a, b, point) !== 0) continue;
        const along = (point[0] - a[0]) * (b[0] - a[0]) + (point[1] - a[1]) * (b[1] - a[1]);
        if (along <= 0 || along >= (b[0] - a[0]) ** 2 + (b[1] - a[1]) ** 2) continue;
        triangles.splice(index, 1, { id, corners: [a, point, c] }, { id, corners: [point, b, c] });
        index -= 1; // re-examine both halves
        break;
      }
    }
  }
  return triangles;
}

// The two terrain triangles of grid cell (i, j), counter-clockwise, with
// their corners in millimetres.
function cellTriangles(i, j, g) {
  const [p00, p10, p11, p01] = cellCorners(i, j, g);
  return [{ corners: [p00, p10, p11] }, { corners: [p00, p11, p01] }];
}

// A cell's sides, south, east, north and west (side s runs from corner s to
// corner s + 1 of p00, p10, p11, p01), and across side s, side ACROSS[s][2]
// of cell (i + di, j + dj): [di, dj, side].
const ACROSS = [[0, -1, 2], [1, 0, 3], [0, 1, 0], [-1, 0, 1]];
const cellCorners = (i, j, g) => [[0, 0], [1, 0], [1, 1], [0, 1]].map(([di, dj]) => [Math.round((i + di) * g * MM), Math.round((j + dj) * g * MM)]);

// The partition spans many features, so a failure is not pinned on one:
// the build stops, naming the grid cell and the layers in it. `cell` and
// `layerIds` let the caller name the features of those layers there.
export class GroundCellFailure extends Error {
  constructor(cell, layerIds, message, cause) {
    super(`Ground partition failed in grid cell ${cell.join(",")} (layers ${layerIds.join(", ") || "none"}): ${message}`, { cause });
    this.cell = cell;
    this.layerIds = layerIds;
  }
}

function failure(cell, layerIds, error) {
  return new GroundCellFailure(cell, layerIds, error.message, error);
}

// Grid cell (i, j)'s frame: its origin, the whole metre at or below its
// south-west corner, and that origin in millimetres (`offset`).
function cellFrame(i, j, g) {
  const origin = [Math.floor(i * g), Math.floor(j * g)];
  return { origin, offset: origin.map((metres) => metres * MM) };
}

// The regions of one grid cell's terrain triangles: { offset, pieces, hot,
// near }, or null when the cell lies outside the clip polygon. pieces: [{
// which, regions, uncut }], `which` the triangle's index in cellTriangles,
// regions [{ id, polygons }] and uncut (the triangle's part of the clip
// polygon) in millimetres from the cell's origin, `offset` that origin in
// millimetres; hot: the cell's hot pixels (absolute millimetres), near[s]
// those within EDGE_PIXEL_REACH_MM of side s (ACROSS). clipPiece: the clip
// polygon's row piece, or null when the cell lies wholly inside the clip
// polygon. layers: the layers that reach the cell, in precedence order,
// each with `polygons`, its row pieces' polygons near the cell, which may
// overlap one another, or `whole` when it covers the whole cell.
function cellRegions(i, j, g, clipPiece, layers) {
  const { origin, offset } = cellFrame(i, j, g);
  const units = (point) => ({ x: Math.round(((point[0] - offset[0]) * UNITS_PER_METRE) / MM), y: Math.round(((point[1] - offset[1]) * UNITS_PER_METRE) / MM) });
  const inMm = (polygons) => polygons.map((polygon) => polygon.map((path) => path.map(({ x, y }) => [x * MM_PER_UNIT, y * MM_PER_UNIT])));
  const clip = clipPiece && toPaths(clipPiece, origin);
  const shapes = layers.map(({ id, whole, polygons }) => ({ id, whole, paths: whole ? null : toPaths(polygons, origin) }));
  const cut = [];
  for (const [which, triangle] of cellTriangles(i, j, g).entries()) {
    const corners = [triangle.corners.map(units)];
    let free = clip ? clipPaths(ClipType.Intersection, corners, clip) : [corners];
    if (free.length === 0) continue;
    const uncut = free;
    const regions = [];
    for (const { id, whole, paths } of shapes) {
      if (whole) {
        regions.push({ id, polygons: free });
        free = [];
        break;
      }
      const visible = clipPaths(ClipType.Intersection, free.flat(), paths);
      if (visible.length === 0) continue;
      regions.push({ id, polygons: visible });
      free = clipPaths(ClipType.Difference, free.flat(), paths);
      if (free.length === 0) break;
    }
    if (free.length > 0) regions.push({ id: "terrain", polygons: free });
    cut.push({ which, regions, uncut });
  }
  joinCrossings(new Set(cut.flatMap(({ regions, uncut }) => [...regions.flatMap((region) => region.polygons), ...uncut].flat())));
  if (cut.length === 0) return null;
  const pieces = cut.map(({ which, regions, uncut }) => ({ which, regions: regions.map(({ id, polygons }) => ({ id, polygons: inMm(polygons) })), uncut: inMm(uncut) }));
  const hot = new Map();
  for (const point of pieces.flatMap(({ regions, uncut }) => [...regions.flatMap((region) => region.polygons), ...uncut]).flat(2)) {
    const [x, y] = pixelOf(point);
    const pixel = [x + offset[0], y + offset[1]];
    hot.set(keyOf(pixel), pixel);
  }
  return { offset, pieces, hot, near: nearSides(i, j, g, hot) };
}

// A cell's hot pixels near each of its sides (ACROSS).
function nearSides(i, j, g, hot) {
  const corners = cellCorners(i, j, g);
  return corners.map((start, side) => [...hot.values()].filter((pixel) => distanceToLine(pixel, [start, corners[(side + 1) % 4]]) <= EDGE_PIXEL_REACH_MM));
}

// Clipper truncates each crossing it computes to its integer grid
// (booleans.mjs): the point is up to √2 units off each of the two edges
// that cross there, and a crossing computed on a segment that itself ends
// at a computed point (free − layer, then the next layer) up to about 2√2
// off the original edge. A region cut at such a point then holds the edge
// as two segments through it, while a region that holds the edge whole, in
// the same terrain triangle or across the cell's diagonal, holds it as one
// segment a few units away: snap rounding, deciding pixel by pixel which
// hot pixels a segment passes, can route the two differently where the
// point lies near a pixel's side, and the regions no longer meet. So before
// the snap every vertex of the cell's paths (the uncut triangles' too) is
// put into every segment that passes within JOIN_UNITS of it between its
// ends: the boundaries the regions share become the same segments between
// the same integer points, which the snap routes the same way (snapRing).
// `paths` (a Set, each path once) are changed in place.
//
// JOIN_UNITS: a truncated coordinate is off by under one unit, so a point
// is under √2 off a line through the true point (|e·n| ≤ |n_x| + |n_y| ≤
// √2 for an error e in [0, 1)² and a unit normal n). The per-triangle
// chain stacks this: free − layer k leaves free's edges as segments
// between computed points, and layer k + 1 is cut against those segments,
// so its crossing is under √2 off a segment that is itself under √2 off
// the edge another region holds whole: 2√2 ≈ 2.83, and 3 is the smallest
// whole number covering it. Each further layer that crosses the same short
// stretch could add another √2 in principle; such a cell is not joined
// and fails the checks below rather than shipping a crack.
//
// The join is one pass, not transitive: the pieces a segment is split into
// are not tested against the vertices again, though a piece bends towards
// the vertex put into it, and on adversarial input a second pass changes
// about 1% of cells. That is acceptable because the join only inserts
// vertices that already exist (it moves nothing and adds no new point), so
// it cannot make a tiling worse, and any cell it leaves inconsistent stops
// the build in cellTiles or the join check instead of shipping a crack.
// SECOND-PATH(PHP-309): welds crossings computed twice; goes when each segment owns them.
const JOIN_UNITS = 3;

function joinCrossings(paths) {
  const vertices = new Map();
  for (const path of paths) for (const point of path) vertices.set(`${point.x},${point.y}`, point);
  const byX = [...vertices.values()].sort((a, b) => a.x - b.x || a.y - b.y);
  const firstAtOrAfter = (x) => {
    let [low, high] = [0, byX.length];
    while (low < high) {
      const mid = (low + high) >> 1;
      if (byX[mid].x < x) low = mid + 1;
      else high = mid;
    }
    return low;
  };
  for (const path of paths) {
    const joined = [];
    for (let index = 0; index < path.length; index += 1) {
      const p = path[index];
      const q = path[(index + 1) % path.length];
      joined.push(p);
      // Measured from the segment's lower end, so both directions decide alike.
      const forward = p.x < q.x || (p.x === q.x && p.y < q.y);
      const [a, b] = forward ? [p, q] : [q, p];
      const [dx, dy] = [b.x - a.x, b.y - a.y];
      const length2 = dx * dx + dy * dy;
      const [yLow, yHigh] = [Math.min(a.y, b.y) - JOIN_UNITS, Math.max(a.y, b.y) + JOIN_UNITS];
      const on = [];
      for (let at = firstAtOrAfter(a.x - JOIN_UNITS); at < byX.length && byX[at].x <= b.x + JOIN_UNITS; at += 1) {
        const v = byX[at];
        if (v.y < yLow || v.y > yHigh || (v.x === a.x && v.y === a.y) || (v.x === b.x && v.y === b.y)) continue;
        const along = dx * (v.x - a.x) + dy * (v.y - a.y);
        if (along <= 0 || along >= length2) continue;
        const across = dx * (v.y - a.y) - dy * (v.x - a.x);
        if (across * across <= JOIN_UNITS * JOIN_UNITS * length2) on.push({ along, v });
      }
      if (on.length === 0) continue;
      on.sort((m, n) => m.along - n.along || m.v.x - n.v.x || m.v.y - n.v.y);
      if (!forward) on.reverse();
      for (const { v } of on) joined.push(v);
    }
    path.splice(0, path.length, ...joined);
  }
}

// A multipolygon cut into grid rows j in [from, to) (row j spans north
// j·g to (j+1)·g), by halving: each level cuts every vertex once, so a long
// road costs log(rows) cuts, not one per row. Adds row -> piece to `out`,
// of the rows in `wanted` [first, end) only: the others' halves are not cut,
// and each wanted row's piece is what cutting them all gives.
function cutRows(multiPolygon, g, from, to, out, wanted = [from, to]) {
  if (multiPolygon.length === 0) return out;
  const box = bounds(multiPolygon);
  const low = Math.max(from, Math.floor(box.min_y / g));
  const high = Math.min(to, Math.ceil(box.max_y / g));
  if (high <= wanted[0] || low >= wanted[1]) return out;
  if (high - low <= 1) {
    if (high > low) out.set(low, multiPolygon);
    return out;
  }
  const middle = Math.floor((low + high) / 2);
  const band = (j0, j1) => intersect(multiPolygon, rectangle(box.min_x - g, j0 * g, box.max_x + g, j1 * g));
  if (middle > wanted[0]) cutRows(band(low, middle), g, low, middle, out, wanted);
  if (middle < wanted[1]) cutRows(band(middle, high), g, middle, high, out, wanted);
  return out;
}

// A row piece's polygons whose bounds reach the x range [x0, x1]: a cell's
// polygon operations then see only the few polygons near it, not the row.
function polygonsNear(piece) {
  const boxes = piece.map((polygon) => ({ polygon, box: bounds([polygon]) }));
  return (x0, x1) => boxes.filter(({ box }) => box.min_x <= x1 && box.max_x >= x0).map(({ polygon }) => polygon);
}

// Where one row piece's boundary meets row j's cells i in [first, first + n):
// `reached[i - first]` is set for every cell its boundary touches, and
// `inside(i)` says whether a cell its boundary does not reach
// lies inside the piece (tested at the cell's centre). The piece's polygons
// may overlap one another: a cell lies inside if any of them holds its
// centre. The piece's own cut edges along the row's top and bottom lines
// are not boundary.
function rowCoverage(piece, j, g, first, n) {
  const [y0, y1] = [j * g, (j + 1) * g];
  const middle = (j + 0.5) * g;
  const onCut = (p, q) => [y0, y1].some((y) => Math.abs(p[1] - y) <= 1e-9 && Math.abs(q[1] - y) <= 1e-9);
  const reached = new Uint8Array(n);
  // The stretches of the row's middle line inside each polygon: its
  // crossings of the line, sorted, in pairs.
  const spans = [];
  for (const polygon of piece) {
    const crossings = [];
    for (const ring of polygon) {
      for (let index = 0; index < ring.length; index += 1) {
        const p = ring[index];
        const q = ring[(index + 1) % ring.length];
        if ((p[1] > middle) !== (q[1] > middle)) crossings.push(p[0] + ((middle - p[1]) * (q[0] - p[0])) / (q[1] - p[1]));
        if (onCut(p, q)) continue;
        // The part of p→q within the row, as an x range.
        let [t0, t1] = [0, 1];
        const dy = q[1] - p[1];
        if (dy !== 0) {
          const [ta, tb] = [(y0 - p[1]) / dy, (y1 - p[1]) / dy];
          t0 = Math.max(t0, Math.min(ta, tb));
          t1 = Math.min(t1, Math.max(ta, tb));
          if (t0 > t1) continue;
        } else if (p[1] < y0 || p[1] > y1) continue;
        const [xa, xb] = [p[0] + t0 * (q[0] - p[0]), p[0] + t1 * (q[0] - p[0])];
        const from = Math.max(0, Math.floor(Math.min(xa, xb) / g) - first);
        const to = Math.min(n - 1, Math.floor(Math.max(xa, xb) / g) - first);
        for (let at = from; at <= to; at += 1) reached[at] = 1;
      }
    }
    crossings.sort((a, b) => a - b);
    for (let at = 0; at < crossings.length; at += 2) spans.push([crossings[at], crossings[at + 1]]);
  }
  spans.sort((a, b) => a[0] - b[0]);
  // Merged into disjoint stretches, west to east, for a binary search.
  const merged = [];
  for (const [from, to] of spans) {
    if (merged.length > 0 && from <= merged.at(-1)[1]) merged.at(-1)[1] = Math.max(merged.at(-1)[1], to);
    else merged.push([from, to]);
  }
  return {
    reached: (i) => reached[i - first] === 1,
    inside(i) {
      const x = (i + 0.5) * g;
      let [low, high] = [0, merged.length];
      while (low < high) {
        const mid = (low + high) >> 1;
        if (merged[mid][1] < x) low = mid + 1;
        else high = mid;
      }
      return low < merged.length && merged[low][0] < x;
    },
  };
}
// Directed edges of triangles: Map "a>b" -> [a, b], and their doubled area.
function edgesAndArea(triangles) {
  const edges = new Map();
  let doubled = 0;
  for (const { corners } of triangles) {
    doubled += orient(...corners);
    for (let at = 0; at < 3; at += 1) {
      const [a, b] = [corners[at], corners[(at + 1) % 3]];
      const key = `${keyOf(a)}>${keyOf(b)}`;
      if (edges.has(key)) return null; // the same directed edge twice: an overlap
      edges.set(key, [a, b]);
    }
  }
  return { edges, doubled };
}

const unpaired = (edges) => [...edges].filter(([, [a, b]]) => !edges.has(`${keyOf(b)}>${keyOf(a)}`));

// One cell is right when its regions' triangles tile exactly what the uncut
// terrain triangles (cut only by the clip polygon) tile: the same area
// (integer mm², exact), no overlapping triangles, and the same outline
// (every edge inside the cell used once in each direction).
function cellTiles(visual, uncut) {
  const v = edgesAndArea(visual);
  const c = edgesAndArea(uncut);
  if (!v || !c || v.doubled !== c.doubled) return false;
  const outlineV = unpaired(v.edges);
  const outlineC = new Set(unpaired(c.edges).map(([key]) => key));
  return outlineV.length === outlineC.size && outlineV.every(([key]) => outlineC.has(key));
}

/**
 * clip: the place's plan multipolygon, its vertices on millimetres (as
 * util.round3 leaves them; the pipeline rounds the clip polygon so): each
 * is then the centre of its own hot pixel, so the ground's outline keeps
 * the clip polygon's corners. layers: [{ id, parts: [multipolygon] }] in
 * precedence order (first wins), not cut to the clip polygon: each region
 * is cut from the clip polygon's own piece of the terrain triangle. gridM:
 * the terrain grid spacing, whole millimetres. chunkCells: grid cells per
 * chunk side; grid cell (i, j) lies in chunk x = floor(i / chunkCells),
 * z = −floor(j / chunkCells) − 1 (CHUNK_FORMAT.md, Chunk grid).
 * onChunkRow(z, chunks): called once each chunk row z is finished and
 * checked, from south to north, with Map "x,z" -> chunk ground (below) of
 * the chunks that hold ground; by default these are collected and returned
 * as `chunks`. Returns { owners, chunks, cutCells: how many cells needed
 * polygon operations }.
 *
 * A chunk's ground is { x, z, owners, owner, cuts }. owners: the layer ids
 * and "terrain" last, the same list for every chunk. owner: Int32Array of
 * chunkCells² entries, one per cell, rows north to south and columns west
 * to east (cell (c, r) at c + r·chunkCells): the index in `owners` of the
 * region that holds the whole cell as its two terrain triangles, OUTSIDE
 * (the clip polygon misses it) or CUT. cuts: the CUT cells in that order,
 * [{ cell, triangles: [{ owner, corners }] }], each triangle's corners
 * three [east, north] integer millimetres from the cell's south-west
 * corner, counter-clockwise from above.
 *
 * A cell that no boundary (of the clip polygon or a layer) reaches lies
 * wholly in one region, decided by precedence, and needs no polygon
 * operations. Every other cell is cut (cellRegions), snapped and
 * triangulated, and checked: its regions' triangles must tile what the
 * uncut terrain triangles (cut only by the clip polygon) tile, and its
 * edges must meet its neighbours'. A cell that fails either check stops
 * the build, naming it.
 *
 * The grid is worked row by row, keeping only the few rows around the one
 * being tiled: a cell's tiling depends only on its own regions and its four
 * edge neighbours', so memory follows the width of the place, not its area.
 */
export function partitionGround({ onChunkRow, ...options }) {
  const collected = new Map();
  const handOver = onChunkRow ?? ((z, done) => done.forEach((chunk, key) => collected.set(key, chunk)));
  const rows = partitionRows(options);
  for (;;) {
    const { value, done } = rows.next();
    if (done) return { ...value, chunks: collected };
    handOver(...value);
  }
}

// partitionGround as a generator: yields [z, chunks] for each finished chunk
// row, south to north, so a caller can interleave it with other work; it
// returns { owners, cutCells }.
export function* partitionRows({ clip, layers, gridM: g, chunkCells }) {
  const owners = [...layers.map((layer) => layer.id), "terrain"];
  const chunks = new Map();
  const chunkZ = (j) => -Math.floor(j / chunkCells) - 1;
  const chunkOf = (x, z) => {
    const key = `${x},${z}`;
    if (!chunks.has(key)) chunks.set(key, { x, z, owners, owner: new Int32Array(chunkCells * chunkCells).fill(OUTSIDE), cuts: [] });
    return chunks.get(key);
  };
  // Cell (i, j)'s place in its chunk: rows north to south, columns west to east.
  const cellIn = (i, j) => (i - Math.floor(i / chunkCells) * chunkCells) + (Math.floor(j / chunkCells) * chunkCells + chunkCells - 1 - j) * chunkCells;
  const endRow = Math.ceil(bounds(clip).max_y / g);
  let cut = 0;
  for (const { settled, cutCells } of tiledRows({ clip, layers, gridM: g, onCell(i, j, whole, triangles, x0, y0) {
    const chunk = chunkOf(Math.floor(i / chunkCells), chunkZ(j));
    const cell = cellIn(i, j);
    chunk.owner[cell] = whole ?? CUT;
    if (whole == null) chunk.cuts.push({ cell, triangles: triangles.map(({ owner, corners }) => ({ owner, corners: corners.map(([x, y]) => [x - x0, y - y0]) })) });
  } })) {
    cut = cutCells;
    // A chunk row is done once its last grid row is settled.
    const z = chunkZ(settled);
    if (settled !== endRow - 1 && chunkZ(settled + 1) === z) continue;
    const done = new Map([...chunks].filter(([, chunk]) => chunk.z === z));
    for (const [key, chunk] of done) {
      chunk.cuts.sort((a, b) => a.cell - b.cell);
      chunks.delete(key);
    }
    yield [z, done];
  }
  return { owners, cutCells: cut };
}

// The near mesh reads overlapping windows of the whole place. Store a cut
// at its cell directly: CUT minus the word offset, distinct from OUTSIDE
// and every whole owner. Each record is a count then seven words per triangle
// (owner and three integer millimetre pairs). Append in the tiler's order.
// No sort, second spatial index or world-sized graph of corner arrays.
const PAGE_WORDS = 65536;
class PackedCells {
  pages = [];
  length = 0;

  // owner: a word per cell, to be filled.
  constructor(owner) {
    this.owner = owner.fill(OUTSIDE);
  }

  append(value) {
    invariant(Number.isInteger(value) && value >= 0 && value <= 0xffffffff, "invalid partition word: " + value);
    const at = this.length++;
    const page = Math.floor(at / PAGE_WORDS);
    const index = at % PAGE_WORDS;
    if (index === 0) this.pages.push(new Uint32Array(256));
    else if (index === this.pages[page].length) {
      const grown = new Uint32Array(index * 2);
      grown.set(this.pages[page]);
      this.pages[page] = grown;
    }
    this.pages[page][index] = value;
  }

  // visual: triangles, each with its owner's index.
  addCut(cell, visual, x0, y0) {
    invariant(CUT - this.length >= -2147483648, "partition cut offset exceeds signed 32-bit range");
    this.owner[cell] = CUT - this.length;
    this.append(visual.length);
    for (const { owner, corners } of visual) {
      this.append(owner);
      for (const [x, y] of corners) {
        this.append(x - x0);
        this.append(y - y0);
      }
    }
  }

  // The words, in memory other threads read (cutTriangles).
  words() {
    const all = new Uint32Array(new SharedArrayBuffer(this.length * 4));
    this.pages.forEach((page, k) => all.set(page.subarray(0, Math.min(page.length, this.length - k * PAGE_WORDS)), k * PAGE_WORDS));
    return all;
  }
}

/** The triangles of a cut cell whose code is `code` (PackedCells), from its words. */
export function cutTriangles(words, code) {
  let at = CUT - code;
  const count = words[at++];
  const triangles = [];
  for (let i = 0; i < count; i++) {
    triangles.push({ owner: words[at], corners: [[words[at + 1], words[at + 2]], [words[at + 3], words[at + 4]], [words[at + 5], words[at + 6]]] });
    at += 7;
  }
  return triangles;
}

/**
 * Rows [first, end) of a place's partition, `columns` cells each from 0:
 * written to `owner` (a word per cell, row by row from the south: a whole
 * cell's owner, OUTSIDE or a cut's code), returning { words (cutTriangles),
 * cutCells }. layers: as partitionGround's, each with its `owner`, the
 * index the cells name it by; terrain: the index of the ground no layer
 * covers. A band is the same whichever bands it is cut with, and a fault is
 * the one the whole place's tiling would meet first in it.
 */
export function partitionBand({ clip, layers, terrain, gridM, columns, rows: [first, end], owner }) {
  const cells = new PackedCells(owner);
  const ownerOf = [...layers.map((layer) => layer.owner), terrain];
  let cutCells = 0;
  for (const _ of tiledRows({ clip, layers, gridM, rows: [first, end], onCell(i, j, whole, triangles, x0, y0) {
    invariant(i >= 0 && i < columns, `cell ${i}, ${j} lies outside the band's columns`);
    const at = (j - first) * columns + i;
    if (whole != null) owner[at] = ownerOf[whole];
    else {
      cutCells += 1;
      cells.addCut(at, triangles.map((t) => ({ owner: ownerOf[t.owner], corners: t.corners })), x0, y0);
    }
  } }));
  return { words: cells.words(), cutCells };
}

// A partition's grid rows tiled and checked, from the south. rows: [first,
// end), those wanted (every row by default); a row on either side is tiled
// too, for the edges it shares. onCell(i, j, whole, triangles, x0, y0): each
// cell with ground in a wanted row: whole, the index of the layer it lies in
// (layers.length: none, the terrain), or null and its triangles, { owner
// (such an index), corners (plan mm) }, x0, y0 its south-west corner.
// Yields { settled, cutCells } once row `settled` is done: its joins checked.
function* tiledRows({ clip, layers, gridM: g, rows: wanted, onCell }) {
  invariant(clip.flat(3).every((value) => round3(value) === value), "the clip polygon's vertices must lie on millimetres");
  const box = bounds(clip);
  const [firstRow, endRow] = [Math.floor(box.min_y / g), Math.ceil(box.max_y / g)];
  const [wantFirst, wantEnd] = [Math.max(firstRow, wanted?.[0] ?? firstRow), Math.min(endRow, wanted?.[1] ?? endRow)];
  // A wanted row's joins need the rows beside it tiled, and those the rows
  // beside them cut.
  const reach = [Math.max(firstRow, wantFirst - 2), Math.min(endRow, wantEnd + 2)];
  const clipRows = cutRows(clip, g, firstRow, endRow, new Map(), reach);
  // Each polygon of each part is cut into rows on its own, when the work
  // reaches its first row, so only the polygons the rows in flight reach
  // are held cut: a row holds, for each layer present in it, a list of
  // polygons that may overlap, which each cell's polygon operations count
  // as one region. layerRows: Map j -> Map layer index -> polygons (taken
  // in precedence order, by index).
  const layerRows = new Map();
  const starting = new Map(); // first row -> [layer index, polygon]
  for (const [index, layer] of layers.entries()) {
    for (const polygon of layer.parts.flat()) {
      const first = Math.max(firstRow, Math.floor(bounds([polygon]).min_y / g));
      if (!starting.has(first)) starting.set(first, []);
      starting.get(first).push([index, polygon]);
    }
  }
  const cutStarting = (j) => {
    for (const [index, polygon] of starting.get(j) ?? []) {
      for (const [row, piece] of cutRows([polygon], g, firstRow, endRow, new Map(), reach)) {
        if (!layerRows.has(row)) layerRows.set(row, new Map());
        const pieces = layerRows.get(row);
        if (!pieces.has(index)) pieces.set(index, []);
        pieces.get(index).push(...piece);
      }
    }
    starting.delete(j);
  };
  const owners = [...layers.map((layer) => layer.id), "terrain"];
  const ownerIndex = new Map(owners.map((id, index) => [id, index]));

  // The rows in flight, by j: { first, n, owner, cut }. owner[i − first] is
  // the index in `owners` of the region whole cell i lies in, OUTSIDE or
  // CUT; cut holds the cut cells by i: { layers, pieces }.
  const rows = new Map();
  let cutCells = 0;

  const computeRow = (j) => {
    cutStarting(j);
    const clipPiece = clipRows.get(j);
    if (!clipPiece) return;
    const clipBox = bounds(clipPiece);
    const first = Math.floor(clipBox.min_x / g);
    const n = Math.floor(clipBox.max_x / g) - first + 1;
    const clipCover = rowCoverage(clipPiece, j, g, first, n);
    const rowLayers = [...(layerRows.get(j) ?? [])].sort(([a], [b]) => a - b)
      .map(([index, piece]) => ({ index, id: layers[index].id, near: polygonsNear(piece), cover: rowCoverage(piece, j, g, first, n) }));
    layerRows.delete(j);
    const owner = new Int32Array(n).fill(OUTSIDE);
    const cut = new Map();
    for (let i = first; i < first + n; i += 1) {
      // The layers that reach the cell, down to the first that covers it whole.
      const reaching = [];
      for (const layer of rowLayers) {
        if (layer.cover.reached(i)) reaching.push({ id: layer.id, polygons: layer.near(i * g, (i + 1) * g) });
        else if (layer.cover.inside(i)) {
          reaching.push({ id: layer.id, index: layer.index, whole: true });
          break;
        }
      }
      const reached = clipCover.reached(i);
      if (!reached && !clipCover.inside(i)) continue;
      if (!reached && (reaching.length === 0 || reaching[0].whole)) {
        owner[i - first] = reaching[0]?.index ?? owners.length - 1;
        continue;
      }
      let regions;
      try {
        regions = cellRegions(i, j, g, reached ? clipPiece : null, reaching);
      } catch (error) {
        throw failure([i, j], reaching.map((layer) => layer.id), error);
      }
      if (!regions) continue;
      owner[i - first] = CUT;
      cut.set(i, { layers: reaching, regions });
      if (j >= wantFirst && j < wantEnd) cutCells += 1;
    }
    rows.set(j, { first, n, owner, cut });
  };

  // Each cell of row j as (i, cut cell or null, the whole cell's owner id).
  const forEachCell = (j, visit) => {
    const row = rows.get(j);
    for (let at = 0; row && at < row.n; at += 1) {
      const code = row.owner[at];
      if (code === OUTSIDE) continue;
      visit(row.first + at, code === CUT ? row.cut.get(row.first + at) : null, code === CUT ? null : owners[code]);
    }
  };
  const regionsAt = (i, j) => rows.get(j)?.cut.get(i)?.regions;

  // Cell (i, j) snapped and triangulated: { visual, ok }, ok being its
  // tiling check, or null for a whole cell whose sides no neighbour's hot
  // pixels reach: then it is its owner's two terrain triangles, and needs no
  // check. A cell takes, besides its own hot pixels, those of the cells
  // across its sides that lie near the shared side, so both route their
  // shared side through the same pixels. A whole cell's only hot pixels are
  // its corners, which its neighbours have too, so it gives none.
  const tileCell = (i, j, ownerId) => {
    const own = regionsAt(i, j);
    const { offset } = cellFrame(i, j, g);
    const cell = own ?? {
      offset,
      pieces: cellTriangles(i, j, g).map((triangle, which) => {
        const ring = [triangle.corners.map(([x, y]) => [x - offset[0], y - offset[1]])];
        return { which, regions: [{ id: ownerId, polygons: [ring] }], uncut: [ring] };
      }),
      hot: new Map(cellCorners(i, j, g).map((p) => [keyOf(p), p])),
    };
    const shared = new Map(cell.hot);
    for (const [di, dj, opposite] of ACROSS) {
      for (const pixel of regionsAt(i + di, j + dj)?.near[opposite] ?? []) shared.set(keyOf(pixel), pixel);
    }
    if (own == null && shared.size === 4) return null;
    return tileRegions(cell, shared.values());
  };
  const wholeTriangles = (i, j, ownerId) => cellTriangles(i, j, g).map((triangle) => ({ id: ownerId, corners: triangle.corners }));

  // Row j tiled, checked and emitted: a cell that fails its tiling check
  // stops the build. Its edges wait in `join` for its neighbours'.
  const join = joinCheck(clip, g, (cell, layerIds, crack) => {
    throw failure(cell, layerIds, new Error(crack));
  });
  const tileRow = (j) => {
    forEachCell(j, (i, cell, ownerId) => {
      const tiled = tileCell(i, j, ownerId);
      const ids = cell ? cell.layers.map((layer) => layer.id) : ownerId === "terrain" ? [] : [ownerId];
      if (tiled?.ok === false) throw failure([i, j], ids, new Error("its regions do not tile the cell"));
      const visual = tiled?.visual ?? wholeTriangles(i, j, ownerId);
      if (j >= wantFirst && j < wantEnd) {
        const [x0, y0] = cellCorners(i, j, g)[0];
        if (tiled == null) onCell(i, j, ownerIndex.get(ownerId), null, x0, y0);
        else if (visual.length > 0) onCell(i, j, null, visual.map(({ id, corners }) => ({ owner: ownerIndex.get(id), corners })), x0, y0);
      }
      join.add([i, j], ids, j, visual);
    });
  };

  // The polygons that start south of the first row cut, in the order the
  // whole place's tiling takes them.
  for (const j of [...starting.keys()].filter((row) => row < reach[0]).sort((a, b) => a - b)) cutStarting(j);
  // Row j's tiling needs rows j − 1 to j + 1 cut; its edges are settled once
  // row j + 1 is tiled.
  for (let j = reach[0]; j < wantEnd + 2; j += 1) {
    if (j < endRow) computeRow(j);
    if (rows.has(j - 1) && j - 1 >= wantFirst - 1) tileRow(j - 1);
    const settled = j - 2;
    if (settled < wantFirst) join.forget(settled);
    else join.settle(settled);
    rows.delete(settled);
    if (settled >= wantFirst) yield { settled, cutCells };
  }
}

// A cell's regions (cellRegions) snapped to `pixels` and tiled: { visual,
// ok }, ok being its tiling check (cellTiles).
function tileRegions({ offset, pieces }, pixels) {
  const sorted = [...pixels].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const visual = pieces.flatMap(({ regions }) => tile(regions, sorted, offset));
  const uncut = pieces.flatMap(({ uncut: polygons }) => tile([{ id: "uncut", polygons }], sorted, offset));
  return { visual, ok: cellTiles(visual, uncut) };
}

// One cut cell as the build cuts, tiles and checks it, with only its own
// hot pixels (its neighbours' are left out): { pieces, visual, ok }, with
// cellRegions' arguments. The corpus tests run recorded cells through it
// (tests/corpus.test.mjs).
export function tileCellAlone(i, j, g, clipPiece, layers) {
  const regions = cellRegions(i, j, g, clipPiece, layers);
  if (!regions) return { pieces: [], visual: [], ok: true };
  return { pieces: regions.pieces.map((piece) => ({ ...piece, offset: regions.offset })), ...tileRegions(regions, regions.hot.values()) };
}

// One set of regions (millimetres from a cell's origin at `offset`),
// snapped to the hot pixels (absolute millimetres), triangulated and made
// watertight, in absolute millimetres.
function tile(regions, pixels, offset) {
  const hot = pixels.map(([x, y]) => [x - offset[0], y - offset[1]]);
  const shift = ([x, y]) => [x + offset[0], y + offset[1]];
  const snapped = regions.map(({ id, polygons }) => ({ id, polygons: snapRegion(polygons, hot).map((rings) => rings.map((ring) => ring.map(shift))) }));
  const triangles = snapped.flatMap(({ id, polygons }) => triangulate(polygons).map((corners) => ({ id, corners })));
  const vertices = new Map(snapped.flatMap(({ polygons }) => polygons.flat(2)).map((point) => [keyOf(point), point]));
  return insertCollinear(triangles, [...vertices.values()].sort((a, b) => a[0] - b[0] || a[1] - b[1]));
}

// Across cells: every edge left unpaired once all cells are put together
// must lie on the place's outline (the clip polygon), or two cells disagree
// about their shared edge: a crack the build must not ship. A cell's edges
// can only pair with its own row's and the neighbouring rows', so once a
// row's next row is added, its edges still waiting are settled. An edge is
// measured against the outline's segments that reach its grid row or the
// rows beside it, not the whole outline. onCrack(cell, layerIds, message)
// is called for each such edge.
function joinCheck(clip, g, onCrack) {
  const rowMm = g * MM;
  const outline = new Map();
  for (const ring of clip.flat()) {
    for (const [index, p] of ring.entries()) {
      const segment = [p, ring[(index + 1) % ring.length]].map(([x, y]) => [x * MM, y * MM]);
      const [low, high] = [Math.min(segment[0][1], segment[1][1]), Math.max(segment[0][1], segment[1][1])];
      for (let row = Math.floor(low / rowMm); row <= Math.floor(high / rowMm); row += 1) {
        if (!outline.has(row)) outline.set(row, []);
        outline.get(row).push(segment);
      }
    }
  }
  const waiting = new Map();
  return {
    add(cell, layerIds, row, triangles) {
      for (const { corners } of triangles) {
        for (let at = 0; at < 3; at += 1) {
          const [a, b] = [corners[at], corners[(at + 1) % 3]];
          const reverse = `${keyOf(b)}>${keyOf(a)}`;
          if (waiting.has(reverse)) waiting.delete(reverse);
          else waiting.set(`${keyOf(a)}>${keyOf(b)}`, { a, b, cell, layerIds, row });
        }
      }
    },
    // Drops those of rows up to `row`, checked with the band they are in.
    forget(row) {
      for (const [key, { row: at }] of waiting) if (at <= row) waiting.delete(key);
    },
    // Checks the waiting edges of rows up to `row`.
    settle(row) {
      for (const [key, { a, b, cell, layerIds, row: at }] of waiting) {
        if (at > row) continue;
        waiting.delete(key);
        const middle = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
        const gridRow = Math.floor(middle[1] / rowMm);
        const near = [gridRow - 1, gridRow, gridRow + 1].flatMap((r) => outline.get(r) ?? []);
        const off = Math.min(...near.map((segment) => distanceToLine(middle, segment)));
        if (off > 1) onCrack(cell, layerIds, `its edge ${key} meets no neighbouring triangle, ${(off / MM).toFixed(3)} m inside the place`);
      }
    },
  };
}
