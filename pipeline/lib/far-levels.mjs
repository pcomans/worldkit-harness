// The far levels (docs/SHAPES.md): per level, the source shapes selected
// and simplified (levelLayers) and the level's sea (levelSea), which the
// build cuts and meshes (build-slice.mjs, slice.mjs buildQuarters);
// buildings and barriers derived from the near ones.

import { ClipType, closedBy, combine, intersect, openedBy } from "./booleans.mjs";
import { area, bounds, boundsOverlap, rectangle, segmentsIntersect } from "./geometry.mjs";
import { roadJunctions } from "./structures.mjs";
import { round3 } from "./util.mjs";

// The levels' settings (docs/SHAPES.md, The levels; place.json far_levels).
export const FAR_LEVELS = Object.freeze([
  { tile_chunks: 1, vertical_tolerance_m: 0.15, outline_tolerance_m: 0.5, min_area_m2: 50, open_areas: false, min_path_width_m: 0, min_road_width_m: 0, building_tolerance_m: 0, min_building_m2: 0, barrier_tolerance_m: 0 },
  { tile_chunks: 2, vertical_tolerance_m: 0.4, outline_tolerance_m: 1.5, min_area_m2: 500, open_areas: true, min_path_width_m: 3, min_road_width_m: 0, building_tolerance_m: 1, min_building_m2: 0, barrier_tolerance_m: 1.5 },
  { tile_chunks: 4, vertical_tolerance_m: 0.8, outline_tolerance_m: 4, min_area_m2: 2000, open_areas: true, min_path_width_m: null, min_road_width_m: 4, building_tolerance_m: 2, min_building_m2: 50, barrier_tolerance_m: null },
].map(Object.freeze));

// The settings the build reads from each entry of a place's far_levels
// (docs/SHAPES.md, The levels), its defaults the table there. The build has
// five levels: 0 and 1 its own (slice.mjs LEVELS), 2 to 4 from far_levels
// [1] to [3]. far_levels[0] sets only the sea the build cuts levels 0 and 1
// from; level 2 is meshed from the same partition and shared borders as
// levels 0 and 1, so it keeps every area and way, and far_levels[1] sets
// only its tolerances and its buildings' and barriers' rules; levels 3
// and 4 read every setting. A place setting the build does not read is
// refused (place.mjs), never taken and ignored.
const ALL_SETTINGS = Object.freeze(Object.keys(FAR_LEVELS[0]));
export const FAR_LEVEL_SETTINGS_READ = Object.freeze([
  Object.freeze(["tile_chunks", "vertical_tolerance_m", "outline_tolerance_m", "min_area_m2"]),
  Object.freeze(["vertical_tolerance_m", "outline_tolerance_m", "building_tolerance_m", "min_building_m2", "barrier_tolerance_m"]),
  ALL_SETTINGS,
  ALL_SETTINGS,
]);
// Why an entry's other settings are not read, by entry.
export const FAR_LEVEL_NOT_READ = Object.freeze([
  "far_levels[0] sets only the sea levels 0 and 1 are cut from; the build meshes them by its own settings (slice.mjs LEVELS)",
  "level 2 is meshed from the same partition and shared borders as levels 0 and 1, so it keeps every area and way; far_levels[1] sets only its tolerances and its buildings' and barriers' rules",
]);
// The build's defaults, one per far_levels entry: the table's three and level 4's.
export const FAR_LEVEL_DEFAULTS = Object.freeze([...FAR_LEVELS, Object.freeze({
  tile_chunks: 8, vertical_tolerance_m: 1.6, outline_tolerance_m: 8, min_area_m2: 8000, open_areas: true, min_path_width_m: null, min_road_width_m: 4,
  building_tolerance_m: 4, min_building_m2: 100, barrier_tolerance_m: null,
})]);

/** Entry `index` of a place's far_levels (absent: []) over its defaults. */
export const farLevelSettings = (given, index) => ({ ...FAR_LEVEL_DEFAULTS[index], ...((given ?? [])[index] ?? {}) });

// Douglas–Peucker over points' own vertices: keeps the ends, and every
// vertex for which offBy(a, b, k), how far vertex k lies off the chord
// from a to b in tolerances, exceeds 1.
function douglasPeucker(points, offBy) {
  const keep = new Uint8Array(points.length);
  keep[0] = keep[points.length - 1] = 1;
  const stack = [[0, points.length - 1]];
  while (stack.length > 0) {
    const [a, b] = stack.pop();
    let [worst, at] = [1, -1];
    for (let k = a + 1; k < b; k += 1) {
      const off = offBy(a, b, k);
      if (off > worst) [worst, at] = [off, k];
    }
    if (at < 0) continue;
    keep[at] = 1;
    stack.push([a, at], [at, b]);
  }
  return points.filter((_, k) => keep[k]);
}

// How far point p lies from segment ab, in plan.
function offSegment(p, a, b) {
  const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
  const length2 = dx * dx + dy * dy;
  const t = length2 === 0 ? 0 : Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / length2));
  return { distance: Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy), t };
}

const simplifyLine = (line, tolerance) => douglasPeucker(line, (a, b, k) => offSegment(line[k], line[a], line[b]).distance / tolerance);

// A line simplified piece by piece between its pinned vertices, which it
// keeps.
function simplifyPinned(line, tolerance, pinned) {
  const out = [line[0]];
  let from = 0;
  for (let k = 1; k < line.length; k += 1) {
    if (k < line.length - 1 && !pinned(line[k])) continue;
    out.push(...simplifyLine(line.slice(from, k + 1), tolerance).slice(1));
    from = k;
  }
  return out;
}

// A closed ring simplified: split at its vertex farthest from its first.
function simplifyRing(ring, tolerance) {
  let [far, best] = [0, -1];
  ring.forEach((p, k) => {
    const d = Math.hypot(p[0] - ring[0][0], p[1] - ring[0][1]);
    if (d > best) [far, best] = [k, d];
  });
  return [...simplifyLine(ring.slice(0, far + 1), tolerance).slice(0, -1), ...simplifyLine([...ring.slice(far), ring[0]], tolerance).slice(0, -1)];
}

// A way's ribbon at a level, as convex parts like the near tier's
// (geometry.mjs, ribbonParts): a rectangle per segment, and round where
// the near tier's is round (on the outer side of each bend, and at an end
// at a kept junction), its arcs drawn with as few chords as keep them within
// `tolerance` of the circle: a chord spanning θ of a circle of radius r
// lies r·(1 − cos(θ/2)) inside it, so θ = 2·acos(1 − tolerance / r). Each
// arc runs from one segment's corner to the next's, so the ribbon keeps its
// full width everywhere. `round(point)`: whether an end is round (it meets
// another kept vehicle road for vehicles, any kept way for paths, or the
// map marks it a turning circle or loop); one that
// is not ends square at its node, as the near tier's dead end does
// (structures.mjs capsOf).
function ribbonAt(line, width, tolerance, round) {
  const radius = width / 2;
  const step = 2 * Math.acos(Math.max(-1, 1 - tolerance / radius));
  const direction = (a, b) => Math.atan2(b[1] - a[1], b[0] - a[0]);
  // An arc around `centre` from angle `from`, turning by `turn`, in chords.
  const arc = (centre, from, turn) => {
    const chords = Math.max(1, Math.ceil(Math.abs(turn) / step));
    return Array.from({ length: chords + 1 }, (_, k) => {
      const angle = from + (turn * k) / chords;
      return [centre[0] + radius * Math.cos(angle), centre[1] + radius * Math.sin(angle)];
    });
  };
  const parts = [];
  for (let k = 1; k < line.length; k += 1) {
    const [[x0, y0], [x1, y1]] = [line[k - 1], line[k]];
    const length = Math.hypot(x1 - x0, y1 - y0);
    const [nx, ny] = [(-(y1 - y0) / length) * radius, ((x1 - x0) / length) * radius];
    parts.push([[[[x0 + nx, y0 + ny], [x0 - nx, y0 - ny], [x1 - nx, y1 - ny], [x1 + nx, y1 + ny]]]]);
  }
  for (let k = 1; k < line.length - 1; k += 1) {
    const [before, after] = [direction(line[k - 1], line[k]), direction(line[k], line[k + 1])];
    const turn = Math.atan2(Math.sin(after - before), Math.cos(after - before));
    if (turn === 0) continue;
    // The outer side: right of the way for a left turn, left for a right.
    const outer = turn > 0 ? -Math.PI / 2 : Math.PI / 2;
    const points = [line[k], ...arc(line[k], before + outer, turn)];
    parts.push([[turn > 0 ? points : points.reverse()]]);
  }
  for (const [end, inward] of [[line[0], line[1]], [line.at(-1), line.at(-2)]]) {
    if (round(end)) parts.push([[arc(end, direction(inward, end) - Math.PI / 2, Math.PI)]]);
  }
  return parts;
}

// A level's layers for the ground partition, in precedence order: the sea
// on top, then the kept roads, their centrelines simplified, then the kept
// areas (docs/SHAPES.md, From the same source shapes). turning: the "x,y"
// keys of the nodes the map marks as a turning circle or loop
// (structures.mjs findStructures), where a dead end stays round.
export function levelLayers(level, { sea, roads, areas, turning, beyond = [] }) {
  if (!(turning instanceof Set)) throw new Error(`levelLayers (the level of outline tolerance ${level.outline_tolerance_m} m): no turning nodes given (a Set of "x,y" keys, structures.mjs findStructures), got ${turning}`);
  const kept = (road) => {
    const minimum = road.road_class === "vehicle" ? level.min_road_width_m : level.min_path_width_m;
    return minimum != null && road.width_m >= minimum;
  };
  // Junctions: a node two kept ways share (where one ends on another, or
  // they cross), or a way passes twice, stays put in each of them.
  const keptRoads = roads.filter(kept);
  const { pinned, round } = roadJunctions([...keptRoads, ...beyond.filter(kept)].map(road => ({ line: road.feature.line, vehicle: road.road_class === "vehicle" })), turning);
  // A ribbon as the near tier's, its arcs within half the outline
  // tolerance (as every other boundary, Meshing a tile).
  const ribbon = (road) => ribbonAt(simplifyPinned(road.feature.line, level.outline_tolerance_m, pinned),
    road.width_m, level.outline_tolerance_m / 2, p => round(p, road.road_class === "vehicle"));
  const roadLayer = (roadClass) => ({
    id: `road:${roadClass}`,
    parts: keptRoads.filter((road) => road.road_class === roadClass).flatMap(ribbon),
  });
  const top = [...(sea ? [sea] : []), roadLayer("vehicle"), roadLayer("pedestrian")];
  const keptAreas = areas.filter((entry) => entry.size >= level.min_area_m2);
  let areaLayers = keptAreas.map((entry) => ({ id: `area:${entry.feature.source_key}`, parts: [entry.shape] }));
  if (level.open_areas) {
    // Each area as it shows (what the roads and areas above leave of it),
    // opened by the outline tolerance and without pieces under
    // min_area_m2: its thin parts fall to what lies beneath (docs/SHAPES.md).
    // The sea, made a band at a time, is not held to cut them.
    const above = top.flatMap((layer) => layer.parts ?? []).map((part) => ({ part, box: bounds(part) }));
    areaLayers = keptAreas.map((entry) => {
      const box = bounds(entry.shape);
      const covering = above.filter((other) => boundsOverlap(other.box, box)).flatMap((other) => other.part);
      const shown = combine(ClipType.Difference, entry.shape, covering);
      const parts = openedBy(shown, level.outline_tolerance_m).filter((polygon) => area([polygon]) >= level.min_area_m2).map((polygon) => [polygon]);
      above.push(...parts.map((part) => ({ part, box: bounds(part) })));
      return { id: `area:${entry.feature.source_key}`, parts };
    });
  }
  return [...top, ...areaLayers].filter((layer) => layer.bands || layer.parts.length > 0);
}

// The sea over grid columns [i0, i1) and rows [j0, j1): each grid row's wet
// parts (a rectangle per run of wholly wet cells, and the wet part of each
// terrain triangle the waterline crosses) are united on their own, then
// the rows: so the row pieces are never all held. A crossing on a triangle
// edge is computed from the edge's lower end, so the two triangles sharing
// it agree to the bit. Rows are read in rising order.
function seaRows(surface, gridM, water, [i0, i1], [j0, j1]) {
  const rows = [];
  const heightsOf = (j) => Array.from({ length: i1 - i0 + 1 }, (_, k) => surface.vertexElevation(i0 + k, j));
  let below = heightsOf(j0);
  for (let j = j0; j < j1; j += 1) {
    const above = heightsOf(j + 1);
    const h = (i, dj) => (dj === 0 ? below : above)[i - i0];
    const parts = [];
    let run = null;
    const flush = (i) => {
      if (run != null) parts.push(rectangle(run * gridM, j * gridM, i * gridM, (j + 1) * gridM)[0]);
      run = null;
    };
    for (let i = i0; i < i1; i += 1) {
      const corners = [[i, 0], [i + 1, 0], [i + 1, 1], [i, 1]].map(([ci, dj]) => ({ point: [ci * gridM, (j + dj) * gridM], h: h(ci, dj) }));
      const wet = corners.filter((corner) => corner.h <= water).length;
      if (wet === 4) {
        run ??= i;
        continue;
      }
      flush(i);
      if (wet === 0) continue;
      for (const triangle of [[corners[0], corners[1], corners[2]], [corners[0], corners[2], corners[3]]]) {
        const piece = [];
        triangle.forEach((p, k) => {
          const q = triangle[(k + 1) % 3];
          if (p.h <= water) piece.push(p.point);
          if ((p.h <= water) === (q.h <= water)) return;
          const [low, high] = p.point[0] < q.point[0] || (p.point[0] === q.point[0] && p.point[1] < q.point[1]) ? [p, q] : [q, p];
          const t = (water - low.h) / (high.h - low.h);
          piece.push([low.point[0] + t * (high.point[0] - low.point[0]), low.point[1] + t * (high.point[1] - low.point[1])]);
        });
        if (piece.length >= 3 && area([[piece]]) > 0) parts.push([piece]);
      }
    }
    flush(i1);
    if (parts.length > 0) rows.push(...combine(ClipType.Union, parts, []));
    below = above;
  }
  return combine(ClipType.Union, rows, []);
}

// The survey as a level sees the shore: smoothed by a Gaussian of
// standard deviation `sigmaM` metres (separably, a row of the grid at a
// time), then held within `toleranceM` of the survey. Height noise under
// the level's vertical tolerance is no shape at that level, so the shore
// drawn from this surface loses the noise's wiggles where the ground is
// flat, and stays where it is where the ground is steep (a seawall), since
// the surface can move by no more than the tolerance. Rows are asked for
// in rising order (seaRows').
//
// The sea reads only which side of the water each vertex lies on, and,
// along an edge whose ends lie on either side, where it crosses. Held
// within the tolerance, a vertex farther than that from the water keeps
// its side, so the smoothing is computed only at a vertex within the
// tolerance of the water, or next to one (along a terrain triangle's
// edge), or next to a vertex on the other side; every other vertex is the
// survey, read once. The sea is the same as with the smoothing everywhere.
function shoreSurface(surface, gridM, sigmaM, toleranceM, water) {
  const reach = Math.ceil((3 * sigmaM) / gridM);
  const weights = Array.from({ length: 2 * reach + 1 }, (_, k) => Math.exp(-(((k - reach) * gridM) ** 2) / (2 * sigmaM * sigmaM)));
  const across = new Map(); // row -> Map i -> smoothed along the row
  // A weighted mean over the heights there are (beyond the raster there
  // are none): [sum, weight].
  const along = (i, j) => {
    if (!across.has(j)) across.set(j, new Map());
    const row = across.get(j);
    if (!row.has(i)) {
      let [sum, weight] = [0, 0];
      weights.forEach((w, k) => {
        const height = surface.vertexElevation(i + k - reach, j);
        if (height == null) return;
        sum += w * height;
        weight += w;
      });
      row.set(i, weight > 0 ? sum / weight : null);
    }
    return row.get(i);
  };
  const raws = new Map(); // row -> Map i -> the survey
  const raw = (i, j) => {
    if (!raws.has(j)) raws.set(j, new Map());
    const row = raws.get(j);
    if (!row.has(i)) row.set(i, surface.vertexElevation(i, j));
    return row.get(i);
  };
  const near = (height) => height != null && Math.abs(height - water) <= toleranceM;
  // The vertices a terrain triangle's edge joins to (i, j): triangles
  // split from south-west to north-east.
  const NEXT = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, -1]];
  let lowest = -Infinity;
  return {
    vertexElevation(i, j) {
      if (j - reach - 1 > lowest) {
        lowest = j - reach - 1;
        for (const row of across.keys()) if (row < lowest) across.delete(row);
        for (const row of raws.keys()) if (row < j - 1) raws.delete(row);
      }
      const height = raw(i, j);
      if (height == null) return height;
      const smoothed = near(height) || NEXT.some(([di, dj]) => {
        const next = raw(i + di, j + dj);
        return next != null && (near(next) || (next <= water) !== (height <= water));
      });
      if (!smoothed) return height;
      let [sum, weight] = [0, 0];
      weights.forEach((w, k) => {
        const value = along(i, j + k - reach);
        if (value == null) return;
        sum += w * value;
        weight += w;
      });
      return Math.min(height + toleranceM, Math.max(height - toleranceM, sum / weight));
    },
  };
}

// A level's sea (docs/SHAPES.md, The land outline and the waterline):
// where the level's shore surface (shoreSurface, smoothed by twice the
// outline tolerance and held within the vertical tolerance) lies at or
// below the water, opened and closed by the level's outline tolerance, so
// water and land narrower than twice it are gone, but only within the
// band where the survey lies within half the vertical tolerance of the
// water: the waterline is generalised only as far as the ground is flat
// (seaBands). Then,
// inside the clip polygon, pieces of water under the level's min_area_m2
// become land, and pieces of land under it become water as far as they
// lie in that band. A layer whose parts come a
// band of `bandM` metres at a time (seaBands), or null without a water
// level. `margin`: how far beyond the clip polygon's bounds the survey is
// read, four outline tolerances for the opening and closing.
export function levelSea(surface, clip, gridM, water, margin, level, bandM) {
  if (water == null) return null;
  return { id: "sea", bands: seaBands(surface, clip, gridM, water, margin, level, bandM) };
}

// Where a piece touches the line y = at: the x ranges of its edges along it.
function along(polygon, at) {
  const ranges = [];
  for (const ring of polygon) {
    ring.forEach((p, k) => {
      const q = ring[(k + 1) % ring.length];
      if (Math.abs(p[1] - at) <= 1e-9 && Math.abs(q[1] - at) <= 1e-9) ranges.push([Math.min(p[0], q[0]), Math.max(p[0], q[0])]);
    });
  }
  return ranges;
}

// Pieces judged whole across bands, added a band at a time from south to
// north: each band's pieces are joined to the pieces of the band below with
// which they share a stretch of the band line. A whole (the pieces joined)
// is decided once its area reaches `minimum` square metres, or once none of
// its pieces reaches the top line of the newest band, so none can join it.
function wholePieces(minimum) {
  const root = (piece) => {
    while (piece.parent !== piece) piece = piece.parent = piece.parent.parent;
    return piece;
  };
  let newest = -Infinity;
  let below = []; // the newest band's pieces
  return {
    // Band `index`'s pieces, one per polygon, the band between lines
    // `from` and `to`. A piece's `open`: the newest band in which a piece
    // of its whole reaches its band's top line.
    add(index, polygons, from, to) {
      newest = index;
      const pieces = polygons.map((polygon) => {
        const piece = { area: area([polygon]), top: along(polygon, to), parent: null };
        piece.parent = piece;
        piece.open = piece.top.length > 0 ? index : -Infinity;
        for (const [a, b] of along(polygon, from)) {
          for (const other of below) {
            if (!other.top.some(([c, d]) => Math.max(a, c) < Math.min(b, d))) continue;
            const [x, y] = [root(piece), root(other)];
            if (x === y) continue;
            y.parent = x;
            x.area += y.area;
            x.open = Math.max(x.open, y.open);
          }
        }
        return piece;
      });
      below = pieces;
      return pieces;
    },
    // Whether a piece's whole reaches `minimum`, or null while undecided.
    large(piece) {
      const whole = root(piece);
      if (whole.area >= minimum) return true;
      return whole.open < newest ? false : null;
    },
    // No band follows: every whole is decided.
    finish() {
      newest = Infinity;
    },
  };
}

// The level's sea a band at a time, south to north: { to, parts } for each
// band of `bandM` metres over the clip polygon, the band's water inside the
// clip polygon, its parts lying between the band's lines. Each band's sea
// is made from the survey over the band and four outline tolerances either
// side, as far as its opening and closing look; a piece of water or land
// that crosses a band line is judged whole (wholePieces), so a band is
// given once every piece in it is decided: a whole of at least min_area_m2
// is decided at once, a smaller one where it ends. No land, no water inside it.
function* seaBands(surface, clip, gridM, water, margin, level, bandM) {
  if (!clip.length) return;
  const radius = level.outline_tolerance_m;
  const box = bounds(clip);
  const columns = [Math.floor((box.min_x - margin) / gridM), Math.ceil((box.max_x + margin) / gridM)];
  const [rowLow, rowHigh] = [Math.floor((box.min_y - margin) / gridM), Math.ceil((box.max_y + margin) / gridM)];
  const [first, last] = [Math.floor(box.min_y / bandM), Math.ceil(box.max_y / bandM)];
  const reach = 4 * radius;
  const wetPieces = wholePieces(level.min_area_m2);
  const landPieces = wholePieces(level.min_area_m2);
  const wetWaiting = []; // bands whose water is made: { index, from, to, inside, pieces: [[polygon, piece]] }
  const landWaiting = []; // bands whose land is made too: { ..., kept, land: [[polygon, piece]] }
  const decided = (pairs, whole) => pairs.every(([, piece]) => whole.large(piece) != null);
  // Moves the bands whose pieces are decided on, in order; returns the
  // bands ready to give.
  const settle = () => {
    while (wetWaiting.length > 0 && decided(wetWaiting[0].pieces, wetPieces)) {
      const band = wetWaiting.shift();
      band.kept = band.pieces.filter(([, piece]) => wetPieces.large(piece)).map(([polygon]) => polygon);
      const land = combine(ClipType.Difference, band.inside, band.kept);
      band.land = landPieces.add(band.index, land, band.from, band.to).map((piece, k) => [land[k], piece]);
      delete band.pieces;
      landWaiting.push(band);
    }
    const ready = [];
    while (landWaiting.length > 0 && decided(landWaiting[0].land, landPieces)) {
      const band = landWaiting.shift();
      // An islet is dropped only where its ground lies within the band:
      // a rock standing above the water stays land.
      const islets = band.land.filter(([, piece]) => !landPieces.large(piece)).map(([polygon]) => polygon);
      const flooded = islets.length > 0 ? combine(ClipType.Intersection, islets, band.band) : [];
      const parts = flooded.length > 0 ? combine(ClipType.Union, [...band.kept, ...flooded], []) : band.kept;
      ready.push({ to: band.to, parts: parts.map((polygon) => [polygon]) });
    }
    return ready;
  };
  for (let index = first; index < last; index += 1) {
    const [from, to] = [index * bandM, (index + 1) * bandM];
    const rows = [Math.max(rowLow, Math.floor((from - reach) / gridM) - 1), Math.min(rowHigh, Math.ceil((to + reach) / gridM) + 1)];
    const tolerance = level.vertical_tolerance_m;
    const block = surveyBlock(surface, columns, rows);
    const sea = seaRows(shoreSurface(block, gridM, 2 * radius, tolerance, water), gridM, water, columns, rows);
    // The band: where the survey lies within half the vertical tolerance
    // of the water (the other half is room for the partition's millimetre
    // rounding, which on a cliff moves a point's survey height by
    // centimetres). The opening and closing move the waterline only inside
    // it; below it is water, above it land. So every point of the
    // waterline lies on survey within half the tolerance of the water: the
    // waterline is generalised only as far as the ground is flat.
    const below = seaRows(block, gridM, water - tolerance / 2, columns, rows);
    const band = combine(ClipType.Difference, seaRows(block, gridM, water + tolerance / 2, columns, rows), below);
    const general = combine(ClipType.Union, intersect(closedBy(openedBy(sea, radius), radius), band), below);
    const inside = intersect(clip, rectangle(columns[0] * gridM, from, columns[1] * gridM, to));
    const wet = combine(ClipType.Intersection, general, inside);
    const pieces = wetPieces.add(index, wet, from, to).map((piece, k) => [wet[k], piece]);
    wetWaiting.push({ index, from, to, inside, pieces, band: intersect(band, inside) });
    yield* settle();
  }
  wetPieces.finish();
  landPieces.finish();
  yield* settle();
}

// The survey over grid columns [i0, i1] and rows [j0, j1], each vertex
// read once, as a surface (vertexElevation); vertices beyond are read
// from `surface` itself.
function surveyBlock(surface, [i0, i1], [j0, j1]) {
  const width = i1 - i0 + 1;
  const heights = new Array(width * (j1 - j0 + 1));
  for (let j = j0; j <= j1; j += 1) for (let i = i0; i <= i1; i += 1) heights[(j - j0) * width + i - i0] = surface.vertexElevation(i, j);
  return {
    vertexElevation: (i, j) => (i < i0 || i > i1 || j < j0 || j > j1 ? surface.vertexElevation(i, j) : heights[(j - j0) * width + i - i0]),
  };
}

// Whether rings (closed, without a closing point) are simple and cross
// one another nowhere: every two edges that are not neighbours in one ring
// stay apart.
function simpleRings(rings) {
  const edges = rings.flatMap((ring, r) => ring.map((p, k) => ({ r, k, n: ring.length, a: p, b: ring[(k + 1) % ring.length] })));
  return rings.every((ring) => ring.length >= 3) && edges.every((e, at) => edges.slice(at + 1).every((f) =>
    (e.r === f.r && (f.k === (e.k + 1) % e.n || e.k === (f.k + 1) % f.n)) || !segmentsIntersect(e.a, e.b, f.a, f.b)));
}

// A near building record (world coordinates) at a level: { footprint,
// base_elevation_m, height_m }, its footprint simplified (kept as it was
// where a simplified ring would cross itself or another, or would reach
// into another building's footprint: `others`, [{ footprint, box }] of the
// buildings near it, its own among them or not), dropped when small; its walls start one tolerance
// lower and its roof stays. Null if dropped. Two buildings sharing a wall
// (two neighbours in a trial place, 6 m both) otherwise overlap
// by up to 2 m² once simplified, two roofs drawn in one place.
// Less than this in common is no overlap (the footprints' millimetres).
const OVERLAP_M2 = 1e-4;
// SECOND-PATH(PHP-309): a party wall is simplified once per building, an overlap falls back.
export function farBuilding(record, level, others = []) {
  let footprint = record.footprint;
  // Facet boundaries already follow the original wall segments. Removing
  // even a shallow bend moves the wall away from the fixed roof edge.
  if (level.building_tolerance_m > 0 && !record.roof?.planes?.facets) {
    const simplified = footprint.map((polygon) => polygon.map((ring) => simplifyRing(ring, level.building_tolerance_m)));
    const box = bounds(simplified);
    if (simplified.every((polygon) => polygon.every((ring) => ring.length >= 3)) && simpleRings(simplified.flat()) && area(simplified) > 0 &&
      !others.some((other) => other.footprint !== record.footprint && boundsOverlap(other.box, box) && area(intersect(simplified, other.footprint)) > OVERLAP_M2)) footprint = simplified;
  }
  if (area(footprint) < level.min_building_m2) return null;
  // A raised building (docs/SHAPES.md, Buildings: a base above its ground)
  // keeps its base and top: its foot does not reach for the ground.
  // A sloped roof (docs/HEIGHTS.md, Roof shapes) goes with its box: its planes hang from the box's top.
  const roof = record.roof ? { roof: record.roof } : {};
  if (record.raised) return { footprint, base_elevation_m: round3(record.base_elevation_m), height_m: round3(record.height_m), ...roof };
  const tolerance = level.vertical_tolerance_m;
  return { footprint, base_elevation_m: round3(record.base_elevation_m - tolerance), height_m: round3(record.height_m + tolerance), ...roof };
}

// A near barrier record at a level: { barrier_class, height_m,
// thickness_m, lines }, each line simplified across and up, lowered by
// twice the level's tolerance with its height raised as much, so it never
// floats above the coarser ground and its top stays. Null where the level
// drops barriers.
export function farBarrier(record, level) {
  if (level.barrier_tolerance_m == null) return null;
  const [across, up] = [level.barrier_tolerance_m, level.vertical_tolerance_m];
  const lines = record.lines.map((line) => douglasPeucker(line, (a, b, k) => {
    const plan = (p) => [p[0], p[2]];
    const { distance, t } = offSegment(plan(line[k]), plan(line[a]), plan(line[b]));
    return Math.max(distance / across, Math.abs(line[k][1] - (line[a][1] + t * (line[b][1] - line[a][1]))) / up);
  }).map(([x, y, z]) => [x, round3(y - 2 * up), z]));
  return { source_key: record.source_key, barrier_class: record.barrier_class, ...(record.fence_finish && { fence_finish: record.fence_finish }), height_m: round3(record.height_m + 2 * up), thickness_m: record.thickness_m, lines };
}
