// T0, T1 and T2 share a partition of the grid at level 18. Each T0
// tile is meshed separately. T1 and T2 group four and sixteen T0 tiles.
// sharedBorders simplifies survey crossings between changes of owner at
// the finest level's height tolerance. All three levels retain those
// boundary vertices so adjoining tiles agree at mixed detail levels.
// See docs/WORLD.md for cell addresses and steps/mesh-near.mjs for grouping.

import { keepOffMm } from "./tiles3d-write.mjs";
import { ClipType, combine, intersect } from "./booleans.mjs";
import { bounds, boundsOverlap, clipLine, rectangle } from "./geometry.mjs";
import { borderEdges, createSurvey, meshTile } from "./far-mesh.mjs";
import { CUT, GroundCellFailure, OUTSIDE, packedRows } from "./ground-partition.mjs";
import { invariant, round3 } from "./util.mjs";
import { topAt } from "./barrier-tops.mjs";
import { HEIGHT_UNITS } from "./slice-stats.mjs";

// A cell's quarters, in file order: south-west, south-east, north-west, north-east.
export const QUARTERS = Object.freeze(["sw", "se", "nw", "ne"]);
// The partition's grid, in survey cells (as the far levels', far-levels.mjs).
const PARTITION_STEPS = 4;
// How far beyond a quarter its meshed square reaches, in partition cells:
// the quarter's ground stays off the square's edge, so the mesh has no seam.
const MARGIN_CELLS = 2;
// The levels built on quarters (docs/SHAPES.md, Shared borders): level 0
// exact, level 1 with the far levels' first tolerances, its skirt hanging
// over level 2 (tolerances of levels 1 and 2).
export const LEVELS = Object.freeze([
  Object.freeze({ level: 0, vertical_tolerance_m: 0.03, outline_tolerance_m: 0, skirt_m: 0 }),
  Object.freeze({ level: 1, vertical_tolerance_m: 0.15, outline_tolerance_m: 0.5, skirt_m: 0.55 }),
]);
export const LEVEL0 = LEVELS[0];

// A kind of ground held tighter than the land at level 0 (the graded road,
// docs/GRADING.md, Every level reads it) is held as much tighter at a
// coarser level: its level-0 tolerance times that level's vertical
// tolerance over level 0's. tolerances: { [key]: m } at level 0; level:
// { vertical_tolerance_m }. Returns the level's { [key]: m }.
export function levelTolerances(tolerances, level) {
  return Object.fromEntries(Object.entries(tolerances).map(([key, m]) => [key, round3((m * level.vertical_tolerance_m) / LEVEL0.vertical_tolerance_m)]));
}

// Owner ids: "<quarter>|<key>", key a layer's id (road:vehicle, area:w1,
// sea, sea:outside) or terrain.
export const keyOf = (id) => id.slice(id.indexOf("|") + 1);
const quarterNameOf = (id) => (id.includes("|") ? id.slice(0, id.indexOf("|")) : null);

// Runs a tile's meshing, an error in it said with where: "level N, tile
// <name>: ..." (a quarter, a cell or a block).
function atTile(where, mesh) {
  try {
    return mesh();
  } catch (error) {
    throw new Error(`${where}: ${error.message}`, { cause: error });
  }
}

/**
 * Builds quarters. quarters: [{ name, rect: [west, south, east, north] plan
 * millimetres, keepOff: [west, south, east, north] whole mm, the writer's
 * keep-off for that tile (tiles3d-write.mjs keepOffMm; the mesher adds no
 * point nearer a side: far-mesh.mjs meshTile, border) }], neighbours sharing
 * their sides exactly; a group carries its keepOff too; clip: the place's
 * plan multipolygon (metres, on millimetres); gridM: the survey's spacing;
 * surface: { vertexElevation(i, j) } (terrain-surface.mjs); water: the water
 * level or null; sea: the place's water inside its outline as a
 * multipolygon (level 1's, far-levels.mjs levelSea) or []; roads: [{
 * road_class, parts }]; areas: [{ feature: { source_key }, shape }] in
 * precedence order; levels: of LEVELS. Calls onQuarter(index, built) for
 * each quarter in order, built: per level { level, name, bounds (plan mm),
 * vertices: [{ point: [east, north] mm, height }], triangles: [{ key,
 * corners }] (counter-clockwise from their front: above, or the sea's side
 * for the skirt), worst, beyond } (worst: the mesher's largest land error in
 * tolerances; beyond: where it breaks the bound, or null, far-mesh.mjs). Returns { partition }: with `withPartition`, the boundaries
 * the partition drew, [[a, b, leftId, rightId]] in plan mm (for tests).
 *
 * The ground's heights are surface's: with `surface.subdivision` k (the
 * graded field, ground-field.mjs), its vertexElevation is on a grid k
 * times finer than gridM, which the meshes and borders read as their
 * survey; the partition's grid stays gridM's. tolerances: { [key]: m },
 * level 0's vertical tolerance for the ground of a kind of shape (a
 * layer's key, as road:vehicle) tighter than the level's; its triangles
 * are held to it, and a border beside it is simplified within it. A
 * level's settings may carry `tolerances` of their own ({ [key]: m }, for
 * that level's triangles and simplification inside the quarter or group);
 * the shared borders are `tolerances`'.
 */
export function buildQuarters({ quarters, clip, gridM, surface, water, sea = [], roads, areas, openings = [], layers: givenLayers = null, levels = LEVELS, borderVerticalM = LEVEL0.vertical_tolerance_m, groups = [], onQuarter = () => {}, onGroup = () => {}, onProgress, withPartition = false, tolerances = {} }, meshWindow = meshTile) {
  const k0 = surface.subdivision ?? 1;
  invariant(Number.isInteger(k0) && k0 >= 1 && (gridM * 1000) % k0 === 0, "the survey's subdivision is a whole number dividing its spacing in millimetres");
  // G: the survey's spacing as the meshes read it (mm); PG: the partition's.
  const G = Math.round(gridM * 1000) / k0;
  const step = PARTITION_STEPS;
  const PG = Math.round(gridM * 1000) * step;
  // Each quarter's meshed square, in whole partition cells of the plan.
  const windows = quarters.map(({ rect: [x0, y0, x1, y1] }) => {
    invariant([x0, y0, x1, y1].every(Number.isInteger) && x0 < x1 && y0 < y1, "a quarter's rectangle is whole millimetres");
    const [c0, r0] = [Math.floor(x0 / PG) - MARGIN_CELLS, Math.floor(y0 / PG) - MARGIN_CELLS];
    const m = Math.max(Math.ceil(x1 / PG) + MARGIN_CELLS - c0, Math.ceil(y1 / PG) + MARGIN_CELLS - r0);
    return { c0, r0, m };
  });
  const windowOf = ([x0, y0, x1, y1]) => {
    const [c0, r0] = [Math.floor(x0 / PG) - MARGIN_CELLS, Math.floor(y0 / PG) - MARGIN_CELLS];
    return { c0, r0, m: Math.max(Math.ceil(x1 / PG) + MARGIN_CELLS - c0, Math.ceil(y1 / PG) + MARGIN_CELLS - r0) };
  };
  const groupWindows = groups.map((group) => windowOf(group.rect));
  // The partition's square: every window, its south-west corner the frame's origin.
  let X0 = Infinity, Y0 = Infinity, east = -Infinity, north = -Infinity;
  for (const { c0, r0, m } of [...windows, ...groupWindows]) {
    X0 = Math.min(X0, c0);
    Y0 = Math.min(Y0, r0);
    east = Math.max(east, c0 + m);
    north = Math.max(north, r0 + m);
  }
  const N = Math.max(east - X0, north - Y0);
  const [sx, sy] = [(X0 * PG) / 1000, (Y0 * PG) / 1000];
  const shift = (polygons) => polygons.map((polygon) => polygon.map((ring) => ring.map(([x, y]) => [x - sx, y - sy])));
  const rectIn = ([x0, y0, x1, y1]) => rectangle(round3(x0 / 1000 - sx), round3(y0 / 1000 - sy), round3(x1 / 1000 - sx), round3(y1 / 1000 - sy));
  const all = quarters.map((q) => q.rect);
  const box = [Infinity, Infinity, -Infinity, -Infinity];
  for (const rect of all) for (let i = 0; i < 4; i++) box[i] = i < 2 ? Math.min(box[i], rect[i]) : Math.max(box[i], rect[i]);

  // A tube's openings (tube.mjs; docs/STRUCTURES.md, A tube): first in the
  // place, ground like any in the partition and its check, taken out of
  // the tile by its writer (build-slice.mjs openGround).
  const base = [
    ...(water == null ? [] : [{ id: "sea:outside", polygons: combine(ClipType.Difference, rectangle(box[0] / 1000, box[1] / 1000, box[2] / 1000, box[3] / 1000), clip) }]),
    ...openings.map((o) => ({ id: o.id, polygons: intersect([o.polygon], clip) })),
    ...(givenLayers ?? [
      ...(water == null ? [] : [{ id: "sea", polygons: intersect(sea, clip) }]),
      { id: "road:vehicle", polygons: roads.filter((road) => road.road_class === "vehicle").flatMap((road) => road.parts.flat()) },
      { id: "road:pedestrian", polygons: roads.filter((road) => road.road_class === "pedestrian").flatMap((road) => road.parts.flat()) },
      ...areas.map((entry) => ({ id: `area:${entry.feature.source_key}`, polygons: entry.shape })),
    ]),
  ];
  // Every layer cut into the quarters, in precedence order, so the quarters'
  // lines are boundaries of the partition.
  const quarterBoxes = all.map(([x0, y0, x1, y1]) => ({ min_x: x0 / 1000, min_y: y0 / 1000, max_x: x1 / 1000, max_y: y1 / 1000 }));
  const quarterRects = all.map(rectIn);
  const layers = [];
  for (const layer of base) {
    const boxes = layer.polygons.map((polygon) => bounds([polygon]));
    quarters.forEach((quarter, k) => {
      const near = layer.polygons.filter((_, i) => boundsOverlap(boxes[i], quarterBoxes[k]));
      if (near.length === 0) return;
      const parts = atTile(`tile ${quarter.name}, cutting ${layer.id} to it`, () => intersect(shift(near), quarterRects[k]));
      if (parts.length > 0) layers.push({ id: `${quarter.name}|${layer.id}`, parts: [parts] });
    });
  }
  quarters.forEach((quarter, k) => layers.push({ id: `${quarter.name}|terrain`, parts: [quarterRects[k]] }));

  let tile = null;
  const rows = packedRows({ clip: rectIn(box), layers, gridM: round3(gridM * step), chunkCells: N, onProgress });
  try {
    for (let next = rows.next(); !next.done; next = rows.next()) tile ??= next.value[1].get("0,-1");
  } catch (error) {
    // A partition failure names its grid cell: said with the tiles holding
    // it and where it lies in the plan.
    if (!(error instanceof GroundCellFailure)) throw error;
    const [x, y] = [(X0 + error.cell[0] + 0.5) * PG, (Y0 + error.cell[1] + 0.5) * PG];
    const held = [...quarters, ...groups].filter(({ rect: [x0, y0, x1, y1] }) => x >= x0 && x <= x1 && y >= y0 && y <= y1).map((t) => t.name);
    throw new Error(`the ground partition, ${held.length ? `tile ${held.join(", ")}` : "outside every tile"}, at plan ${round3(x / 1000)}, ${round3(y / 1000)} m: ${error.message}`, { cause: error });
  }
  const owners = tile.owners;
  const nameIndex = new Map(quarters.map((quarter, k) => [quarter.name, k]));
  const ownerQuarter = Int32Array.from(owners, (id) => nameIndex.get(quarterNameOf(id)) ?? -1);
  const ownerKey = owners.map(keyOf);
  // A window's cells as a partition chunk of its own (rows north to south).
  const windowTile = ({ c0, r0, m }) => {
    const owner = new Int32Array(m * m).fill(OUTSIDE);
    const cuts = [];
    for (let wr = 0; wr < m; wr += 1) {
      const R = N - 1 - (r0 - Y0 + m - 1 - wr);
      for (let wc = 0; wc < m; wc += 1) {
        const at = c0 - X0 + wc + R * N;
        const code = tile.owner[at];
        owner[wc + wr * m] = code <= CUT ? CUT : code;
        if (code <= CUT) cuts.push({ cell: wc + wr * m, triangles: tile.triangles(at) });
      }
    }
    return { owner, cuts };
  };
  const isGroundIn = (k) => (o) => o >= 0 && ownerQuarter[o] === k;
  // A level's tolerances by kind of ground: its own (settings.tolerances),
  // or at level 0 `tolerances`.
  const kindTolerances = (settings) => settings.tolerances ?? (settings.level === 0 ? tolerances : {});
  function* borders() {
    for (const [k, quarter] of quarters.entries()) {
      const { c0, r0, m } = windows[k];
      const [ox, oy] = [c0 * PG, r0 * PG];
      const rect = [quarter.rect[0] - ox, quarter.rect[1] - oy, quarter.rect[2] - ox, quarter.rect[3] - oy];
      const { edges, ends } = borderEdges({ tile: windowTile(windows[k]), cells: m, G: PG, isGround: isGroundIn(k), survey: { G }, rect });
      yield {
        edges: edges.map(({ a, b, left }) => ({ a: [a[0] + ox, a[1] + oy], b: [b[0] + ox, b[1] + oy], key: ownerKey[left] })),
        ends: ends.map(([x, y]) => [x + ox, y + oy]),
      };
    }
  }
  const shared = sharedBorders({
    G, water, verticalM: borderVerticalM, surface, tolerances, borders: borders(),
    corners: quarters.flatMap(({ rect: [x0, y0, x1, y1] }) => [[x0, y0], [x1, y0], [x0, y1], [x1, y1]]),
  });

  quarters.forEach((quarter, k) => {
    const { c0, r0, m } = windows[k];
    const { owner, cuts } = windowTile(windows[k]);
    const n = m * step * k0;
    const heights = new Float64Array((n + 1) ** 2);
    atTile(`${levels.length ? `level ${levels.map((l) => l.level).join(", ")}, ` : ""}tile ${quarter.name}, reading the survey`, () => {
      for (let j = 0; j <= n; j += 1) for (let i = 0; i <= n; i += 1) heights[j * (n + 1) + i] = surface.vertexElevation(c0 * step * k0 + i, r0 * step * k0 + j) ?? NaN;
    });
    const survey = createSurvey(heights, n, G);
    const [ox, oy] = [c0 * PG, r0 * PG];
    const [x0, y0, x1, y1] = quarter.rect;
    // A level's meshing and its sea outside, an error in either said with where.
    const built = levels.map((settings) => atTile(`level ${settings.level}, tile ${quarter.name}`, () => {
      const mesh = meshWindow({
        tile: { owner, cuts }, cells: m, G: PG, survey, verticalM: settings.vertical_tolerance_m, outlineMm: Math.round(settings.outline_tolerance_m * 1000), waterM: water,
        verticalOf: (o) => (o >= 0 ? kindTolerances(settings)[ownerKey[o]] : null) ?? settings.vertical_tolerance_m,
        isGround: isGroundIn(k),
        isWater: (o) => o >= 0 && ownerKey[o] === "sea",
        isFlat: (o) => o >= 0 && ownerKey[o] === "sea:outside",
        // Level 0 simplifies nothing; level 1 keeps the roads' edges as the far levels do.
        keepsShape: settings.outline_tolerance_m === 0 ? () => false : (o) => o >= 0 && (ownerKey[o].startsWith("road:") || ownerKey[o].startsWith("opening:")),
        wetSlack: settings.level === 0,
        border: {
          rect: [x0 - ox, y0 - oy, x1 - ox, y1 - oy],
          keepOff: quarter.keepOff,
          keep: (p) => shared.keep.has(`${p[0] + ox},${p[1] + oy}`),
          wet: (p) => shared.wet.has(`${p[0] + ox},${p[1] + oy}`),
        },
      }, { name: quarter.name, level: settings.level, ox, oy, shared, heights });
      const vertices = mesh.vertices.map(({ point, height }) => ({ point: [point[0] + ox, point[1] + oy], height }));
      const triangles = mesh.triangles.map(({ owner: o, corners }) => ({ key: ownerKey[o], corners }));
      return { level: settings.level, name: quarter.name, bounds: quarter.rect, worst: mesh.worst, beyond: mesh.beyond, ...withSeaOutside(vertices, triangles, water, quarter.rect, shared) };
    }));
    onQuarter(k, built);
  });

  // Groups: tiles made of whole units (a cell of four quarters, an x2 or
  // x4 block of cells), meshed as one from the same partition and the same
  // borders. Within a group the units' owners of one key and label are one
  // owner, so the lines between its units are no boundary; a label (a
  // cell's kind) keeps its own owners, so where it changes the mesh has a
  // boundary both sides share. group: { name, rect (plan mm, the union of
  // its units), keepOff (the writer's for the group's tile, as a quarter's),
  // members: [{ unit (index into quarters), label }], levels };
  // onGroup(index, built), built per level { level, name, bounds, worst,
  // parts: { [label]: { vertices, triangles, worst } } }: worst over the
  // whole group, NaN where a pad cell has no data (the parts' worst is
  // their own).
  // Map just the members, keeping original owner order within each group.
  const byQuarter = new Map();
  for (const [o, q] of ownerQuarter.entries()) {
    if (!byQuarter.has(q)) byQuarter.set(q, []);
    byQuarter.get(q).push(o);
  }
  groups.forEach((group, g) => {
    const [x0, y0, x1, y1] = group.rect;
    const { c0, r0, m } = groupWindows[g];
    const labelOf = new Map(group.members.map(({ unit, label }) => [unit, label]));
    const merged = []; // new owner -> { label, key }
    const mergedAt = new Map();
    const OTHER = 0;
    merged.push({ label: null, key: null });
    const members = [...labelOf.keys()].flatMap((q) => byQuarter.get(q) ?? []).sort((a, b) => a - b);
    const remap = new Map();
    for (const o of members) {
      const label = labelOf.get(ownerQuarter[o]);
      if (label === undefined) continue;
      const id = `${label}|${ownerKey[o]}`;
      if (!mergedAt.has(id)) {
        mergedAt.set(id, merged.length);
        merged.push({ label, key: ownerKey[o] });
      }
      remap.set(o, mergedAt.get(id));
    }
    const mapped = (o) => o < 0 ? o : remap.get(o) ?? OTHER;
    const { owner, cuts } = windowTile({ c0, r0, m });
    const owner2 = Int32Array.from(owner, mapped);
    const cuts2 = cuts.map(({ cell, triangles }) => ({ cell, triangles: triangles.map((t) => ({ ...t, owner: mapped(t.owner) })) }));
    const n = m * step * k0;
    const heights = new Float64Array((n + 1) ** 2);
    // Where the survey has no data (far out in the water, beside a pad
    // cell), the water level: those parts are flat sea, and a missing
    // height would make the simplification drop their corners.
    atTile(`${group.levels.length ? `level ${group.levels.map((l) => l.level).join(", ")}, ` : ""}tile ${group.name}, reading the survey`, () => {
      for (let j = 0; j <= n; j += 1) for (let i = 0; i <= n; i += 1) heights[j * (n + 1) + i] = surface.vertexElevation(c0 * step * k0 + i, r0 * step * k0 + j) ?? water ?? NaN;
    });
    const survey = createSurvey(heights, n, G);
    const [ox, oy] = [c0 * PG, r0 * PG];
    const keyAt = (o) => (o > OTHER ? merged[o].key : null);
    const built = group.levels.map((settings) => atTile(`level ${settings.level}, tile ${group.name}`, () => {
      const mesh = meshWindow({
        tile: { owner: owner2, cuts: cuts2 }, cells: m, G: PG, survey, verticalM: settings.vertical_tolerance_m, outlineMm: Math.round((settings.outline_tolerance_m * 1000) / 2), waterM: water,
        verticalOf: (o) => (keyAt(o) == null ? null : kindTolerances(settings)[keyAt(o)]) ?? settings.vertical_tolerance_m,
        isGround: (o) => o > OTHER,
        // A pad cell's ground (no data; build-slice.mjs) is meshed and dropped.
        isDropped: (o) => o > OTHER && merged[o].label === "pad",
        isWater: (o) => keyAt(o) === "sea",
        isFlat: (o) => keyAt(o) === "sea:outside",
        keepsShape: (o) => (keyAt(o)?.startsWith("road:") || keyAt(o)?.startsWith("opening:")) ?? false,
        wetSlack: false,
        border: {
          rect: [x0 - ox, y0 - oy, x1 - ox, y1 - oy],
          keepOff: group.keepOff,
          keep: (p) => shared.keep.has(`${p[0] + ox},${p[1] + oy}`),
          wet: (p) => shared.wet.has(`${p[0] + ox},${p[1] + oy}`),
        },
      }, { name: group.name, level: settings.level, ox, oy, shared, heights });
      const vertices = mesh.vertices.map(({ point, height }) => ({ point: [point[0] + ox, point[1] + oy], height }));
      const triangles = mesh.triangles.map(({ owner: o, corners }) => ({ key: merged[o].key, label: merged[o].label, corners }));
      const all = withSeaOutside(vertices, triangles, water, group.rect, shared);
      const parts = {};
      for (const label of new Set(all.triangles.map((t) => t.label))) {
        const index = new Map();
        const partVertices = [];
        const partTriangles = all.triangles.filter((t) => t.label === label).map(({ key, corners }) => ({
          key,
          corners: corners.map((v) => {
            if (!index.has(v)) {
              index.set(v, partVertices.length);
              partVertices.push(all.vertices[v]);
            }
            return index.get(v);
          }),
        }));
        // The part's own worst, over its owners' triangles only: a pad
        // cell's (no data, no water level) reads NaN heights, which are
        // meshed and dropped, and must not make its neighbours' worst NaN.
        const partWorst = Math.max(0, ...[...mesh.worstOf].filter(([o]) => merged[o].label === label).map(([, w]) => w));
        parts[label] = { vertices: partVertices, triangles: partTriangles, worst: partWorst };
      }
      return { level: settings.level, name: group.name, bounds: group.rect, worst: mesh.worst, beyond: mesh.beyond, parts };
    }));
    onGroup(g, built);
  });
  return { partition: withPartition ? partitionBoundaries(tile, N, PG, owners, [X0 * PG, Y0 * PG]) : null };
}

// The quarters' shared borders (docs/SHAPES.md, Shared borders): borders,
// per quarter { edges: its border edges in plan mm as meshTile splits
// them, each with the key of the owner beside it; ends: the points where
// another boundary of its ground meets them } (borderEdges); corners: the
// quarters' corners. A point is wet if water lies beside it in any
// quarter. Along each line the points are cut into runs at junctions (a
// corner, or a point where a boundary meets the line in any quarter: where
// the owner beside it changes, or a shape touches it at a point; meshTile
// keeps each, so the neighbour must too) and each run is simplified by
// height (Douglas–Peucker at verticalM, from west to east or south to
// north; a point beyond the waterline's band on the water's other side
// from the chord is kept, as along a far tile's seam). A run beside ground
// of a kind with a tighter tolerance (buildQuarters, tolerances) is
// simplified within that. Returns { keep, wet }: sets of "x,y" keys;
// facesOutside(a, b): whether the sea outside the place lies beside the
// stretch of a line from a to b (plan mm) in any quarter; and
// crossingsOn(a, b): the points strictly between a and b on their line
// where the shore along it (the sea outside on one side, other ground on
// the other) crosses the water level between two kept points
// (waterCrossing), so that the tiles on both sides split their edge there
// alike (withSeaOutside).
function sharedBorders({ borders, corners, G, water, verticalM, surface, tolerances = {} }) {
  const keyOf2 = (p) => `${p[0]},${p[1]}`;
  const junction = new Set(corners.map(keyOf2));
  const wet = new Set();
  // A line stores just its varying coordinate and whether each endpoint
  // meets outside sea. Only non-outside owners need a set of material keys.
  // A crossing can belong to both axes, so consult both before simplifying.
  const lines = new Map();
  const keysAt = new Map();
  const outside = new Map();
  const ground = new Map();
  function mergeSpans(spans) {
    spans.sort((a, b) => a[0] - b[0]);
    let n = 0;
    for (const span of spans) {
      if (n && spans[n - 1][1] >= span[0]) spans[n - 1][1] = Math.max(spans[n - 1][1], span[1]);
      else spans[n++] = span;
    }
    spans.length = n;
  }
  for (const { edges, ends } of borders) {
    const sides = [new Map(), new Map()];
    for (const p of ends) junction.add(keyOf2(p));
    for (const { a, b, key } of edges) {
      const axis = a[0] === b[0] ? 1 : 0;
      const line = axis ? `x${a[0]}` : `y${a[1]}`;
      if (!lines.has(line)) lines.set(line, new Map());
      const points = lines.get(line);
      const sea = key === "sea:outside";
      for (const p of [a, b]) {
        points.set(p[axis], sea || points.get(p[axis]) === true);
        if (sea) continue;
        const id = keyOf2(p);
        if (!keysAt.has(id)) keysAt.set(id, new Set());
        keysAt.get(id).add(key);
        if (key === "sea") wet.add(id);
      }
      const beside = sides[Number(sea)];
      if (!beside.has(line)) beside.set(line, []);
      beside.get(line).push([Math.min(a[axis], b[axis]), Math.max(a[axis], b[axis])]);
    }
    // Coalesce within this quarter before retaining its spans. Only
    // membership in the union of closed intervals matters to along().
    for (const [i, beside] of sides.entries()) {
      const target = i ? outside : ground;
      for (const [line, spans] of beside) {
        mergeSpans(spans);
        if (!target.has(line)) target.set(line, []);
        for (const span of spans) target.get(line).push(span);
      }
    }
  }
  for (const side of [ground, outside]) for (const spans of side.values()) mergeSpans(spans);
  // The survey at a plan point (mm), as createSurvey's heightAt.
  const heightAt = ([X, Y]) => {
    const [i, j] = [Math.floor(X / G), Math.floor(Y / G)];
    const [u, v] = [X - i * G, Y - j * G];
    const h = (a, b) => surface.vertexElevation(a, b);
    const corners3 = u >= v ? [[G - u, i, j], [u - v, i + 1, j], [v, i + 1, j + 1]] : [[G - v, i, j], [v - u, i, j + 1], [u, i + 1, j + 1]];
    return corners3.reduce((sum, [w, a, b]) => sum + w * h(a, b), 0) / G;
  };
  // Near the water on a line (a review's proposal, 2026-11-23): a point of
  // the outline on it (the sea outside beside it in one quarter, other
  // ground in one) within half the borders' tolerance of the water level
  // (the waterline's band) is at the water in every tile (wet), decided
  // here from the survey all of them share, so a crossing of a tile's own
  // shore edge does not round onto a point the neighbour meshes from at
  // another height. The refusal (withSeaOutside) stays for one further off.
  const meetsOutside = ([x, y]) => lines.get(`x${x}`)?.get(y) || lines.get(`y${y}`)?.get(x);
  if (water != null) {
    for (const id of keysAt.keys()) {
      const p = id.split(",").map(Number);
      if (meetsOutside(p) && Math.abs(heightAt(p) - water) <= verticalM / 2) wet.add(id);
    }
  }
  const keep = new Set(junction);
  const crossings = new Map(); // line -> [point] where the shore along it crosses the water level
  const toWater = []; // kept points a crossing rounds onto
  const along = (stretches, line, middle) => (stretches.get(line) ?? []).some(([low, high]) => low <= middle && middle <= high);
  for (const [line, points] of lines) {
    const axis = line[0] === "x" ? 1 : 0;
    const fixed = Number(line.slice(1));
    const sorted = [...points.keys()].sort((a, b) => a - b).map((v) => axis ? [fixed, v] : [v, fixed]);
    const heights = sorted.map((p) => (wet.has(keyOf2(p)) ? water : heightAt(p)));
    let tolerance = verticalM;
    const score = (a, b, k) => {
      const t = (sorted[k][axis] - sorted[a][axis]) / (sorted[b][axis] - sorted[a][axis]);
      const chord = heights[a] + t * (heights[b] - heights[a]);
      if (water != null && Math.abs(heights[k] - water) > verticalM / 2 && (heights[k] - water) * (chord - water) < 0) return Infinity;
      return Math.abs(heights[k] - chord) / tolerance;
    };
    let from = 0;
    for (let k = 1; k < sorted.length; k += 1) {
      if (!junction.has(keyOf2(sorted[k])) && k < sorted.length - 1) continue;
      // The tightest tolerance of the owners beside the run's inner points.
      tolerance = verticalM;
      for (let i = from + 1; i < k; i += 1) {
        for (const key of keysAt.get(keyOf2(sorted[i])) ?? []) tolerance = Math.min(tolerance, tolerances[key] ?? verticalM);
        if (tolerances["sea:outside"] != null && meetsOutside(sorted[i])) tolerance = Math.min(tolerance, tolerances["sea:outside"]);
      }
      const stack = [[from, k]];
      while (stack.length > 0) {
        const [a, b] = stack.pop();
        let [worst, at] = [1, -1];
        for (let i = a + 1; i < b; i += 1) {
          const off = score(a, b, i);
          if (off > worst) [worst, at] = [off, i];
        }
        if (at < 0) continue;
        keep.add(keyOf2(sorted[at]));
        stack.push([a, at], [at, b]);
      }
      from = k;
    }
    // The shore along the line crossing the water level between two kept
    // points: split there, or, where the crossing rounds onto one of them,
    // that point at the water (wet), in both tiles.
    let last = -1;
    for (let k = 0; k < sorted.length; k += 1) {
      if (!keep.has(keyOf2(sorted[k]))) continue;
      const middle = (sorted[Math.max(last, 0)][axis] + sorted[k][axis]) / 2;
      const c = last >= 0 && along(outside, line, middle) && along(ground, line, middle) ? waterCrossing(sorted[last], heights[last], sorted[k], heights[k], water) : null;
      const end = c && [sorted[last], sorted[k]].find((p) => p[0] === c[0] && p[1] === c[1]);
      if (end) toWater.push(end);
      else if (c) {
        if (!crossings.has(line)) crossings.set(line, []);
        crossings.get(line).push(c);
      }
      last = k;
    }
  }
  for (const p of toWater) wet.add(keyOf2(p));
  // A stretch between kept points has one owner beside it in each quarter
  // (a change of owner is a junction, kept), so its middle decides.
  const lineOf = (a, b) => (a[0] === b[0] ? `x${a[0]}` : `y${a[1]}`);
  const axisOf = (a, b) => (a[0] === b[0] ? 1 : 0);
  const facesOutside = (a, b) => along(outside, lineOf(a, b), (a[axisOf(a, b)] + b[axisOf(a, b)]) / 2);
  const crossingsOn = (a, b) => {
    const axis = axisOf(a, b);
    const [low, high] = [Math.min(a[axis], b[axis]), Math.max(a[axis], b[axis])];
    return (crossings.get(lineOf(a, b)) ?? []).filter((c) => low < c[axis] && c[axis] < high);
  };
  return { keep, wet, facesOutside, crossingsOn };
}

// Where a straight edge from p to q (plan mm; heights hp, hq) crosses the
// water level, its ends on either side of it: the point, rounded to the
// millimetre (along a tile's side it stays on the side), the same from
// either end; it may round onto an end, which the caller then puts at the
// water. null where it does not cross.
function waterCrossing(p, hp, q, hq, water) {
  if (water == null || !((hp - water) * (hq - water) < 0)) return null;
  if (p[0] > q[0] || (p[0] === q[0] && p[1] > q[1])) [p, hp, q, hq] = [q, hq, p, hp];
  const t = (water - hp) / (hq - hp);
  return [Math.round(p[0] + t * (q[0] - p[0])), Math.round(p[1] + t * (q[1] - p[1]))];
}

// Whether a height is the water's as the tiles store it: within one stored
// unit (slice-stats.mjs HEIGHT_UNITS) of the water level. Stored, such a
// height and its copy at the water would be one vertex. Decided on the
// stored values, which the tiles on either side of a border share.
function nearWater(height, water) {
  return water != null && Math.abs(Math.round(height * HEIGHT_UNITS) - Math.round(water * HEIGHT_UNITS)) <= 1;
}

// The sea outside the place: flat at the water, its own vertices where the
// land's lie elsewhere, and a skirt from each outline edge down to it:
// every edge between land and the sea outside, whether the sea outside
// lies in this tile or across a side of its rectangle `rect` (plan mm), in
// the neighbour's (shared.facesOutside, sharedBorders: the outline runs
// along the line there; the skirt is the land's tile's). Where such an
// edge crosses the water level, its skirt's top would cross its foot (a
// bowtie), so the edge is first split at the crossing, at the water, in
// every triangle on it: in this tile from the edge's own heights
// (waterCrossing), along a side at the points sharedBorders found for both
// tiles (shared.crossingsOn). First, one rule near the water: a height
// within one stored unit of it is put at the water (nearWater), and an
// edge whose crossing rounds onto an end has that end put at the water
// instead of a split (along a side sharedBorders does it, for both tiles).
function withSeaOutside(vertices, triangles, water, rect, shared) {
  for (const v of vertices) if (nearWater(v.height, water)) v.height = water;
  // No data outside the outline is the sea's (survey-gaps.mjs: drawn as
  // sea, counted per cell): a vertex only the sea outside uses, with no
  // height, is at the water (not left beside its copy there, stored as 0 m).
  const onGround = new Set(triangles.filter((t) => t.key !== "sea:outside").flatMap((t) => t.corners));
  for (const t of triangles) if (t.key === "sea:outside") for (const v of t.corners) if (!onGround.has(v) && Number.isNaN(vertices[v].height)) vertices[v].height = water;
  const flat = new Map(); // vertex -> its copy at the water
  const atWater = (v) => {
    if (vertices[v].height === water) return v;
    if (!flat.has(v)) {
      flat.set(v, vertices.length);
      vertices.push({ point: vertices[v].point, height: water });
    }
    return flat.get(v);
  };
  const edgeOwner = new Map();
  const own = (triangle) => triangle.corners.forEach((a, k) => edgeOwner.set(`${a}>${triangle.corners[(k + 1) % 3]}`, triangle));
  triangles.forEach(own);
  const [x0, y0, x1, y1] = rect;
  const onSide = ([ax, ay], [bx, by]) => (ax === bx && (ax === x0 || ax === x1)) || (ay === by && (ay === y0 || ay === y1));
  const onRect = ([x, y]) => x === x0 || x === x1 || y === y0 || y === y1;
  const land = (triangle) => triangle.key !== "sea:outside" && triangle.key !== "sea";
  const shore = (triangle, a, b) => land(triangle) && edgeOwner.get(`${b}>${a}`)?.key === "sea:outside";
  for (const triangle of triangles) {
    triangle.corners.forEach((a, k) => {
      const b = triangle.corners[(k + 1) % 3];
      if (!shore(triangle, a, b)) return;
      const c = waterCrossing(vertices[a].point, vertices[a].height, vertices[b].point, vertices[b].height, water);
      const end = c && [a, b].find((v) => vertices[v].point[0] === c[0] && vertices[v].point[1] === c[1]);
      // Not a point on the tile's side: the neighbour meshes its own shore
      // edge from it and cannot know (refused below, naming it).
      if (end != null && !onRect(vertices[end].point)) vertices[end].height = water;
    });
  }
  // The splits: [a, b, point], the point strictly inside the edge a b; one
  // to an edge at most (an edge between two kept points along a side).
  const splits = [];
  for (const triangle of triangles) {
    triangle.corners.forEach((a, k) => {
      const b = triangle.corners[(k + 1) % 3];
      const [p, q] = [vertices[a].point, vertices[b].point];
      const across = edgeOwner.get(`${b}>${a}`);
      const found = across ? (shore(triangle, a, b) ? [waterCrossing(p, vertices[a].height, q, vertices[b].height, water)].filter(Boolean) : []) : onSide(p, q) ? shared.crossingsOn(p, q) : [];
      invariant(found.length <= 1, `the shore's edge from ${p.map((v) => v / 1000)} to ${q.map((v) => v / 1000)} m crosses the water level ${found.length} times`);
      const atEnd = found.length ? [p, q].find((e) => e[0] === found[0][0] && e[1] === found[0][1]) : null;
      if (atEnd) throw new Error(`the shore's edge from ${p.map((v) => v / 1000)} to ${q.map((v) => v / 1000)} m crosses the water level within a millimetre of its end at ${atEnd.map((v) => v / 1000)} m, on the tile's side: the tile beside it meshes its own shore from that point, and no rule both share puts it at the water`);
      if (found.length) splits.push([a, b, found[0]]);
    });
  }
  // Each cuts every triangle on its edge in two at a new vertex at the water.
  for (const [a, b, point] of splits) {
    const c = vertices.length;
    vertices.push({ point, height: water });
    for (const [u, v] of [[a, b], [b, a]]) {
      const triangle = edgeOwner.get(`${u}>${v}`);
      if (!triangle) continue;
      edgeOwner.delete(`${u}>${v}`);
      const w = triangle.corners[(triangle.corners.indexOf(u) + 2) % 3];
      const second = { ...triangle, corners: [c, v, w] };
      triangle.corners = [u, c, w];
      triangles.push(second);
      own(triangle);
      own(second);
    }
  }
  const seaBeyond = (a, b) => {
    const across = edgeOwner.get(`${b}>${a}`);
    if (across) return across.key === "sea:outside";
    const [p, q] = [vertices[a].point, vertices[b].point];
    return onSide(p, q) && shared.facesOutside(p, q);
  };
  const skirts = [];
  for (const triangle of triangles) {
    if (!land(triangle)) continue;
    triangle.corners.forEach((a, k) => {
      const b = triangle.corners[(k + 1) % 3];
      if (!seaBeyond(a, b)) return;
      const [a2, b2] = [atWater(a), atWater(b)];
      // Facing the sea, to the right of a → b seen from above.
      if (b2 !== b) skirts.push({ key: "skirt", label: triangle.label, corners: [a, b2, b] });
      if (a2 !== a) skirts.push({ key: "skirt", label: triangle.label, corners: [a, a2, b2] });
    });
  }
  for (const triangle of triangles) if (triangle.key === "sea:outside") triangle.corners = triangle.corners.map(atWater);
  return { vertices, triangles: [...triangles, ...skirts] };
}

/**
 * One cell's four quarters at level 0 (the slice's first form, kept for
 * tests): cell [west, south, east, north] plan metres, the rest as
 * buildQuarters. Returns { quarters (QUARTERS order, each { name, bounds,
 * vertices, triangles }), mesh: the whole cell's { vertices, triangles }
 * (vertices merged by position and height, each triangle with its quarter
 * index), worst, partition }.
 */
export function buildCell({ cell, ...options }) {
  const [w, s, e, n] = cell.map((value) => Math.round(value * 1000));
  const [xm, ym] = [Math.round((w + e) / 2), Math.round((s + n) / 2)];
  const rects = [[w, s, xm, ym], [xm, s, e, ym], [w, ym, xm, n], [xm, ym, e, n]];
  const quarters = [];
  let worst = 0;
  const { partition } = buildQuarters({
    ...options, levels: [LEVEL0], withPartition: true,
    // A cell with no tile address: each quarter's own rectangle is its lines.
    quarters: QUARTERS.map((name, k) => ({ name, rect: rects[k], keepOff: keepOffMm(rects[k], rects[k]) })),
    onQuarter: (k, [built]) => {
      quarters[k] = built;
      worst = Math.max(worst, built.worst);
    },
  });
  return { quarters, mesh: mergedMesh(quarters), worst, partition };
}

// Quarters' meshes as one: vertices merged by position and height.
export function mergedMesh(quarters) {
  const vertices = [];
  const index = new Map();
  const triangles = quarters.flatMap((quarter, q) => quarter.triangles.map(({ key, corners }) => ({
    quarter: q, key,
    corners: corners.map((v) => {
      const { point, height } = quarter.vertices[v];
      const id = `${point}:${height}`;
      if (!index.has(id)) {
        index.set(id, vertices.length);
        vertices.push({ point, height });
      }
      return index.get(id);
    }),
  })));
  return { vertices, triangles };
}

// The partition's owner boundaries (for tests): every edge of its cut
// triangles and whole cells that separates two owners, [[a, b, left,
// right]] in plan mm, from the cells' triangles as the mesher reads them.
function partitionBoundaries(tile, cells, G, owners, [ox, oy]) {
  const edges = new Map();
  const add = (a, b, owner) => edges.set(`${a}>${b}`, { a, b, owner });
  const W = cells * G;
  for (let cell = 0; cell < cells * cells; cell += 1) {
    const code = tile.owner[cell];
    if (code === OUTSIDE) continue;
    const [c, r] = [cell % cells, Math.floor(cell / cells)];
    const [X0, Y0] = [c * G, W - (r + 1) * G];
    const triangles = code <= CUT ? tile.triangles(cell) : [{ owner: code, corners: [[0, 0], [G, 0], [G, G]] }, { owner: code, corners: [[0, 0], [G, G], [0, G]] }];
    for (const { owner, corners } of triangles) {
      const p = corners.map(([u, v]) => `${X0 + u + ox},${Y0 + v + oy}`);
      for (let k = 0; k < 3; k += 1) add(p[k], p[(k + 1) % 3], owner);
    }
  }
  const out = [];
  for (const { a, b, owner } of edges.values()) {
    const twin = edges.get(`${b}>${a}`);
    const [left, right] = [owners[owner], twin ? owners[twin.owner] : null];
    if (left === right) continue;
    out.push([a.split(",").map(Number), b.split(",").map(Number), left, right]);
  }
  return out;
}

// The ground a mesh draws at a plan point (metres): { height, key } of its
// first ground triangle holding the point (not the skirt or the sea past
// the outline), the height interpolated in its plane; null where none
// does. The street objects stand on it (street-objects.mjs, build-slice.mjs).
export function groundUnder({ vertices, triangles }, p) {
  for (const { key, corners } of triangles) {
    if (key === "skirt" || key === "sea:outside") continue;
    const [a, b, c] = corners.map((v) => [vertices[v].point[0] / 1000, vertices[v].point[1] / 1000]);
    const d = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
    const u = ((b[0] - p[0]) * (c[1] - p[1]) - (b[1] - p[1]) * (c[0] - p[0])) / d;
    const v = ((c[0] - p[0]) * (a[1] - p[1]) - (c[1] - p[1]) * (a[0] - p[0])) / d;
    if (u < -1e-9 || v < -1e-9 || u + v > 1 + 1e-9) continue;
    return { key, height: u * vertices[corners[0]].height + v * vertices[corners[1]].height + (1 - u - v) * vertices[corners[2]].height };
  }
  return null;
}

// The keys of a mesh's triangles (not the skirt) that meet a disc (plan
// metres: centre p, radius r): holding p, or an edge nearer than r. The
// street objects' check of the drawn water (build-slice.mjs quarterObjects).
export function keysInDisc({ vertices, triangles }, p, r) {
  const keys = new Set();
  const near = (a, b) => {
    const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
    const l2 = dx * dx + dy * dy;
    const t = l2 === 0 ? 0 : Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2));
    return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy) < r;
  };
  for (const { key, corners } of triangles) {
    if (key === "skirt" || keys.has(key)) continue;
    const [a, b, c] = corners.map((v) => [vertices[v].point[0] / 1000, vertices[v].point[1] / 1000]);
    if (Math.min(a[0], b[0], c[0]) > p[0] + r || Math.max(a[0], b[0], c[0]) < p[0] - r || Math.min(a[1], b[1], c[1]) > p[1] + r || Math.max(a[1], b[1], c[1]) < p[1] - r) continue;
    const d = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
    const u = ((b[0] - p[0]) * (c[1] - p[1]) - (b[1] - p[1]) * (c[0] - p[0])) / d;
    const v = ((c[0] - p[0]) * (a[1] - p[1]) - (c[1] - p[1]) * (a[0] - p[0])) / d;
    if ((u >= 0 && v >= 0 && u + v <= 1) || near(a, b) || near(b, c) || near(c, a)) keys.add(key);
  }
  return [...keys];
}

// A plan line (metres) draped on a mesh (a quarter's): a point at every
// crossing with a mesh edge, as world [x, y, z] (x east, z south), the
// height the mesh's there. Pieces off the mesh are left out.
export function drapeOnMesh(line, { vertices, triangles }) {
  const ground = triangles.filter((triangle) => triangle.key !== "skirt" && triangle.key !== "sea:outside");
  const at = (v) => [vertices[v].point[0] / 1000, vertices[v].point[1] / 1000];
  const heightAt = (p) => {
    for (const { corners } of ground) {
      const [a, b, c] = corners.map(at);
      const d = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
      const u = ((b[0] - p[0]) * (c[1] - p[1]) - (b[1] - p[1]) * (c[0] - p[0])) / d;
      const v = ((c[0] - p[0]) * (a[1] - p[1]) - (c[1] - p[1]) * (a[0] - p[0])) / d;
      if (u < -1e-9 || v < -1e-9 || u + v > 1 + 1e-9) continue;
      return u * vertices[corners[0]].height + v * vertices[corners[1]].height + (1 - u - v) * vertices[corners[2]].height;
    }
    return null;
  };
  const edges = new Map();
  for (const { corners } of ground) corners.forEach((a, k) => edges.set([a, corners[(k + 1) % 3]].sort().join(), [a, corners[(k + 1) % 3]]));
  const out = [];
  for (let k = 1; k < line.length; k += 1) {
    const [p, q] = [line[k - 1], line[k]];
    const ts = [0, 1];
    for (const [u, v] of edges.values()) {
      const [a, b] = [at(u), at(v)];
      const den = (q[0] - p[0]) * (b[1] - a[1]) - (q[1] - p[1]) * (b[0] - a[0]);
      if (den === 0) continue;
      const t = ((a[0] - p[0]) * (b[1] - a[1]) - (a[1] - p[1]) * (b[0] - a[0])) / den;
      const s = ((a[0] - p[0]) * (q[1] - p[1]) - (a[1] - p[1]) * (q[0] - p[0])) / den;
      if (t > 0 && t < 1 && s >= 0 && s <= 1) ts.push(t);
    }
    for (const t of ts.sort((x, y) => x - y)) {
      const point = [p[0] + t * (q[0] - p[0]), p[1] + t * (q[1] - p[1])];
      if (k > 1 && t === 0) continue;
      const height = heightAt(point);
      if (height != null) out.push([round3(point[0]), height, round3(-point[1])]);
    }
  }
  return out.filter((point, k) => k === 0 || point[0] !== out[k - 1][0] || point[2] !== out[k - 1][2]);
}

// A plan line (metres) cut to a rectangle [x0, y0, x1, y1] (metres, on
// millimetres): the pieces inside. Where a segment crosses one of the
// rectangle's lines the point is made from the segment's ends in a fixed
// order and rounded to the millimetre along the line, so the quarters on
// either side of it end their pieces at the same point.
export function clipToRect(line, [x0, y0, x1, y1]) {
  const pieces = [];
  let current = null;
  const inside = ([x, y]) => x >= x0 && x <= x1 && y >= y0 && y <= y1;
  for (let k = 1; k < line.length; k += 1) {
    const [a, b] = [line[k - 1], line[k]];
    const flip = a[0] > b[0] || (a[0] === b[0] && a[1] > b[1]);
    const [lo, hi] = flip ? [b, a] : [a, b];
    const crossings = [];
    for (const [axis, value] of [[0, x0], [0, x1], [1, y0], [1, y1]]) {
      const d = hi[axis] - lo[axis];
      if (d === 0) continue;
      const t = (value - lo[axis]) / d;
      if (!(t > 0 && t < 1)) continue;
      const p = [lo[0] + t * (hi[0] - lo[0]), lo[1] + t * (hi[1] - lo[1])];
      p[axis] = value;
      p[1 - axis] = round3(p[1 - axis]);
      crossings.push([t, p]);
    }
    crossings.sort((p, q) => p[0] - q[0]);
    const points = [lo, ...crossings.map(([, p]) => p), hi];
    if (flip) points.reverse();
    for (let s = 1; s < points.length; s += 1) {
      const [p, q] = [points[s - 1], points[s]];
      if (p[0] === q[0] && p[1] === q[1]) continue;
      if (inside([(p[0] + q[0]) / 2, (p[1] + q[1]) / 2])) {
        if (!current) {
          current = [p];
          pieces.push(current);
        }
        current.push(q);
      } else current = null;
    }
  }
  return pieces;
}

// A barrier line without points closer than a centimetre (in plan) to the
// point before: a crossing of two mesh edges a millimetre apart gives a
// step whose direction is rounding, which a consumer standing a box on it
// turns any way. Its ends stay (an end on a border is shared).
function withoutShortSteps(line) {
  const near = (p, q) => Math.hypot(p[0] - q[0], p[2] - q[2]) < 0.01;
  const out = [line[0]];
  for (let k = 1; k < line.length - 1; k += 1) if (!near(line[k], out.at(-1))) out.push(line[k]);
  if (line.length > 1) {
    if (out.length > 1 && near(line.at(-1), out.at(-1))) out.pop();
    out.push(line.at(-1));
  }
  return out.length === 2 && near(out[0], out[1]) ? [] : out;
}

// A quarter's barriers: each barrier's even tops (barrier-tops.mjs, its
// `runs`) cut to the place and the quarter, its points' tops read from the
// run's own straight line, so a barrier that crosses a border has one top
// there either side, at either level; its foot its height below them (and
// `lower` more, with as much more height: a coarser level's ground lies up
// to its tolerance off). barriers: [{ source_key, barrier_class, height_m,
// thickness_m, lines, runs }]; quarter: { bounds: plan mm }. A barrier
// without runs is refused by name: there is no other way to draw it.
export function quarterBarriers(barriers, quarter, clip, lower = 0) {
  const [x0, y0, x1, y1] = quarter.bounds;
  const rect = [x0, y0, x1, y1].map((value) => value / 1000);
  return barriers.flatMap((barrier) => {
    if (!barrier.runs) throw new Error(`barrier ${barrier.source_key}: no even tops (barrier-tops.mjs runs): no other way to draw it`);
    return barrier.runs.flatMap((run) => {
      const plan = run.line.map(([x, y]) => [x, y]);
      const lines = clipLine(plan, clip).flatMap((line) => clipToRect(line, rect))
        .map((line) => withoutShortSteps(line.map(([x, y]) => [round3(x), round3(topAt(run.line, [x, y]) - run.height_m - lower), round3(-y)])))
        .filter((line) => line.length >= 2);
      return lines.length > 0 ? [{ source_key: barrier.source_key, barrier_class: barrier.barrier_class, height_m: round3(run.height_m + lower), thickness_m: barrier.thickness_m, lines }] : [];
    });
  });
}

