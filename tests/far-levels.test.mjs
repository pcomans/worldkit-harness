import assert from "node:assert/strict";
import test from "node:test";
import { Worker } from "node:worker_threads";

import { FAR_LEVELS, farBuilding, levelLayers, levelSea } from "../pipeline/lib/far-levels.mjs";
import { createSurvey, meshTile } from "../pipeline/lib/far-mesh.mjs";
import { ClipType, combine, intersect } from "../pipeline/lib/booleans.mjs";
import { area, bounds, canonicalMultiPolygon, distanceToLine, pointInMultiPolygon, rectangle } from "../pipeline/lib/geometry.mjs";
import { round3 } from "../pipeline/lib/util.mjs";
import { slopedRoof } from "../pipeline/lib/tile-meshes.mjs";
import { shownAreas } from "./helpers.mjs";
import { assertSharedEdges, assertWithinTolerance, buildLevelTiles, buildNoisy, orient, road, sideLines, surveyAt as surveyOf, trianglesOf } from "./far-helpers.mjs";

// The far levels (docs/SHAPES.md). A hand-made place run through each
// level directly (far-levels.mjs).

const g = 1;
const S = 32; // chunks of 32 m: far tiles of 32, 64 and 128 m
const WATER = 23;
// A slope with a hill and ripples, so the mesh needs survey points.
const elevation = (east, north) => 20 + 0.12 * east + 0.05 * north + 4 * Math.exp(-((east - 40) ** 2 + (north - 30) ** 2) / 450) +
  0.6 * Math.sin(east / 7) * Math.cos(north / 9);
const survey = (i, j) => round3(elevation(i * g, j * g));
// The survey surface at a plan point (metres): barycentric on its grid
// triangle, split from south-west to north-east, as the near tier draws it.
function surveyAt(east, north) {
  const [i, j] = [Math.floor(east / g), Math.floor(north / g)];
  const [u, v] = [east / g - i, north / g - j];
  return u >= v
    ? (1 - u) * survey(i, j) + (u - v) * survey(i + 1, j) + v * survey(i + 1, j + 1)
    : (1 - v) * survey(i, j) + (v - u) * survey(i, j + 1) + u * survey(i + 1, j + 1);
}

const clip = canonicalMultiPolygon([[[[2.113, 3.207], [137.521, 1.002], [141.007, 70.333], [118.25, 108.75], [30.5, 111.111], [0.5, 60.5]]]]);
const lot = rectangle(15.3, 62.1, 75.7, 102.4); // 2 432 m², paved
const patch = rectangle(40.25, 80.5, 41.25, 81.5); // 1 m² of grass in it
const areaEntries = [
  { key: "w901", shape: canonicalMultiPolygon([[[[62.2, 8.1], [118.4, 9.7], [121.3, 55.2], [64.1, 52.9]]]]) }, // park, 2 500 m²
  { key: "w902", shape: lot },
  { key: "w903", shape: patch },
  { key: "w904", shape: canonicalMultiPolygon([[[[100.1, 70.2], [106.3, 70.9], [105.8, 75.6]]]]) }, // 15 m²
  // Along a tile edge (x = 64), and touching one at a corner (x = 96).
  { key: "w905", shape: rectangle(64, 20.5, 80.3, 40.7) },
  { key: "w906", shape: canonicalMultiPolygon([[[[96, 60.2], [112.4, 57.1], [110.3, 72.6]]]]) },
].map(({ key, shape }) => ({ feature: { source_key: key }, shape, size: area(shape) }))
  .sort((a, b) => a.size - b.size);
const roads = [
  road("w801", "vehicle", 8, [[-5, 40.3], [50.7, 52.1], [100.2, 95.9], [150, 98.4]]),
  road("w802", "pedestrian", 2, [[10.5, 5.2], [33.3, 50.1], [70.3, 100.7]]),
  road("w803", "pedestrian", 4, [[120.1, -5], [124.2, 50.5], [125, 115]]),
];
// A level's sea for the build, in bands of its tiles, its parts kept as
// the build takes them (`parts`), for the checks.
function recorded(sea) {
  const parts = [];
  return { id: sea.id, parts, bands: (function* bands() {
    for (const band of sea.bands) {
      parts.push(...band.parts);
      yield band;
    }
  })() };
}
const seaOf = (level) => recorded(levelSea({ vertexElevation: survey }, clip, g, WATER, 16, level, S * level.tile_chunks));
const surface = { vertexElevation: survey };

// A level's tiles from the shared coarse-level mesher (far-helpers.mjs buildLevelTiles).
function meshLevel(level, layers = levelLayers(level, { turning: new Set(), sea: seaOf(level), roads, areas: areaEntries })) {
  const tiles = [];
  buildLevelTiles({
    level, number: 1, clip, layers, gridM: g, chunkCells: S / g, surface, water: WATER,
    write: (tile) => tiles.push(tile),
  });
  return { tiles, layers };
}
const levels = FAR_LEVELS.map((level) => meshLevel(level));

const key = (p) => `${p[0]},${p[1]}`;

// Mesh edges between two owners or ground and no ground, off the tile
// squares: [{ a, b, keys }] in plan metres.
function boundaryEdges(tiles) {
  const edges = new Map();
  for (const tile of tiles) {
    const size = Math.round(tile.size_m * 1000);
    const [west, south] = [tile.x * size, -(tile.z + 1) * size];
    const onSquare = (p, q) => [[0, west], [0, west + size], [1, south], [1, south + size]].some(([axis, line]) => p[axis] === line && q[axis] === line);
    for (const { key: owner, mm } of trianglesOf(tile)) {
      for (let k = 0; k < 3; k += 1) {
        const [p, q] = [mm[k], mm[(k + 1) % 3]];
        if (onSquare(p, q)) continue;
        edges.set(`${key(p)}>${key(q)}`, { p, q, owner });
      }
    }
  }
  return [...edges.values()].filter(({ p, q, owner }) => edges.get(`${key(q)}>${key(p)}`)?.owner !== owner)
    .map(({ p, q, owner }) => ({ a: p.map((v) => v / 1000), b: q.map((v) => v / 1000), owner, other: edges.get(`${key(q)}>${key(p)}`)?.owner ?? null }));
}

const doubledArea = ([a, b, c]) => orient(a, b, c);

// The points where a shore edge (land beside the sea outside the place)
// crosses the water level, which the build splits there (slice.mjs
// withSeaOutside): at the water, on the land's open edge (the sea outside
// is not kept) between two neighbours on either side of the water, on their
// chord (within a millimetre: the point is rounded to one). Keys "x,y" mm.
function shoreSplits(triangles) {
  const edges = new Set(triangles.flatMap(({ mm }) => mm.map((p, k) => `${key(p)}>${key(mm[(k + 1) % 3])}`)));
  const heightOf = new Map();
  const beside = new Map(); // a vertex -> its neighbours along open edges
  for (const { mm, points } of triangles) {
    mm.forEach((p, k) => {
      heightOf.set(key(p), points[k][1]);
      const q = mm[(k + 1) % 3];
      if (edges.has(`${key(q)}>${key(p)}`)) return;
      for (const [u, v] of [[p, q], [q, p]]) {
        if (!beside.has(key(u))) beside.set(key(u), []);
        beside.get(key(u)).push(v);
      }
    });
  }
  const splits = new Set();
  for (const [at, around] of beside) {
    if (heightOf.get(at) !== WATER || around.length !== 2) continue;
    const [a, b] = around;
    const c = at.split(",").map(Number);
    const sides = (heightOf.get(key(a)) - WATER) * (heightOf.get(key(b)) - WATER);
    if (sides < 0 && distanceToLine(c, [a, b]) <= 1) splits.add(at);
  }
  return splits;
}

test("every far mesh's land lies within its level's vertical tolerance of the survey, its vertices on it but the waterline's and the shore's splits, at the water", () => {
  levels.forEach(({ tiles }, index) => {
    const tolerance = FAR_LEVELS[index].vertical_tolerance_m;
    let checked = 0;
    for (const tile of tiles) {
      const triangles = trianglesOf(tile);
      const wet = new Set(triangles.filter((t) => t.key === "sea").flatMap(({ mm }) => mm.map(key)));
      const splits = shoreSplits(triangles);
      for (const { key: owner, mm, points } of triangles) {
        if (owner === "sea") continue;
        mm.forEach(([east, north], k) => {
          const truth = surveyAt(east / 1000, north / 1000);
          if (wet.has(key([east, north])) || splits.has(key([east, north]))) assert.equal(points[k][1], WATER, `level ${index + 1}: the waterline at ${east},${north} at ${points[k][1]}`);
          else assert.ok(Math.abs(points[k][1] - truth) <= 0.0006, `level ${index + 1}: vertex ${east},${north} at ${points[k][1]}, survey ${truth}`);
        });
        const area2 = doubledArea(mm);
        assert.ok(area2 > 0, `level ${index + 1}: a triangle not counter-clockwise from above`);
        const [xs, ys] = [mm.map((p) => p[0]), mm.map((p) => p[1])];
        for (let i = Math.ceil(Math.min(...xs) / 1000); i <= Math.floor(Math.max(...xs) / 1000); i += 1) {
          for (let j = Math.ceil(Math.min(...ys) / 1000); j <= Math.floor(Math.max(...ys) / 1000); j += 1) {
            const p = [i * 1000, j * 1000];
            const w = [orient(mm[1], mm[2], p), orient(mm[2], mm[0], p), orient(mm[0], mm[1], p)];
            if (w.some((value) => value < 0)) continue;
            const mesh = (w[0] * points[0][1] + w[1] * points[1][1] + w[2] * points[2][1]) / area2;
            const error = Math.abs(mesh - survey(i, j));
            assert.ok(error <= tolerance + 0.0006, `level ${index + 1}: ${error.toFixed(3)} m off the survey at ${i},${j}`);
            checked += 1;
          }
        }
      }
    }
    assert.ok(checked > 10000, `level ${index + 1}: ${checked} survey vertices checked`);
  });
});

test("each owner keeps its area, to within its boundary's length times the level's outline tolerance", () => {
  levels.forEach(({ tiles, layers }, index) => {
    const tolerance = FAR_LEVELS[index].outline_tolerance_m;
    const expected = shownAreas(layers, clip);
    const shown = new Map();
    for (const tile of tiles) for (const { key: owner, mm } of trianglesOf(tile)) shown.set(owner, (shown.get(owner) ?? 0) + doubledArea(mm) / 2e6);
    const boundary = new Map();
    for (const { a, b, owner, other } of boundaryEdges(tiles)) {
      for (const id of [owner, other]) if (id) boundary.set(id, (boundary.get(id) ?? 0) + Math.hypot(b[0] - a[0], b[1] - a[1]));
    }
    for (const [id, want] of expected) {
      if (id === "sea") continue;
      const got = shown.get(id) ?? 0;
      const bound = tolerance * (boundary.get(id) ?? 0) + 0.01;
      assert.ok(Math.abs(got - want) <= bound, `level ${index + 1}: ${id} shows ${got.toFixed(2)} m², precedence gives ${want.toFixed(2)} m² (bound ${bound.toFixed(2)})`);
    }
    assert.ok([...shown.keys()].every((id) => expected.has(id)));
  });
});

test("boundaries lie on the level's source shapes, with no grid steps", () => {
  levels.forEach(({ tiles, layers }, index) => {
    const rings = [...clip, ...layers.flatMap((layer) => layer.parts.flat())].flat().map((ring) => [...ring, ring[0]]);
    const edges = boundaryEdges(tiles);
    assert.ok(edges.length > 50);
    for (const { a } of edges) {
      const off = Math.min(...rings.map((ring) => distanceToLine(a, ring)));
      assert.ok(off <= 0.002, `level ${index + 1}: boundary vertex ${a} lies ${off} m off every source shape`);
    }
    // No pixel steps: two short axis-aligned boundary edges meeting at a
    // right angle.
    const short = edges.filter(({ a, b }) => (a[0] === b[0] || a[1] === b[1]) && Math.hypot(b[0] - a[0], b[1] - a[1]) <= 1.5 * g);
    const at = new Map();
    for (const edge of short) for (const p of [edge.a, edge.b]) at.set(key(p), [...(at.get(key(p)) ?? []), edge]);
    for (const [vertex, meeting] of at) {
      const vertical = meeting.some(({ a, b }) => a[0] === b[0]);
      const horizontal = meeting.some(({ a, b }) => a[1] === b[1]);
      assert.ok(!(vertical && horizontal), `level ${index + 1}: a grid step at ${vertex}`);
    }
  });
});

test("the waterline runs where the survey is within the level's vertical tolerance of the water", () => {
  levels.forEach(({ tiles }, index) => {
    const level = FAR_LEVELS[index];
    let water = 0;
    for (const { a, b } of boundaryEdges(tiles).filter(({ owner, other }) => other !== null && (owner === "sea") !== (other === "sea"))) {
      water += 1;
      for (const p of [a, b]) assert.ok(Math.abs(surveyAt(...p) - WATER) <= level.vertical_tolerance_m, `level ${index + 1}: the waterline at ${p} lies on survey ${surveyAt(...p)} m`);
    }
    // The sea in the place is about 470 m²: a pond at level 1, gone from
    // level 2 (min_area_m2 500).
    assert.equal(water > 0, index === 0, `level ${index + 1}: ${water} waterline edges`);
  });
});

test("a 1 m² grass patch in a paved lot is gone at the coarsest level, the lot one owner", () => {
  assert.ok(shownAreas(levels[0].layers, clip).size > 0);
  const full = shownAreas([...levels[0].layers.slice(0, 3), ...areaEntries.map((entry) => ({ id: `area:${entry.feature.source_key}`, parts: [entry.shape] }))], clip);
  assert.ok(full.get("area:w903") > 0.99, "the patch shows at full detail");
  const coarsest = levels.at(-1);
  const triangles = coarsest.tiles.flatMap(trianglesOf);
  assert.ok(!triangles.some((triangle) => triangle.key === "area:w903"));
  for (const { mm, key: owner } of triangles) {
    const middle = [0, 1].map((axis) => (mm[0][axis] + mm[1][axis] + mm[2][axis]) / 3000);
    if (Math.hypot(middle[0] - 40.75, middle[1] - 81) < 0.5) assert.equal(owner, "area:w902");
  }
});

test("paths narrower than 3 m are gone from level 2 on, carriageways stay", () => {
  const keys = levels.map(({ tiles }) => new Set(tiles.flatMap((tile) => tile.palette.map((entry) => entry.key))));
  assert.ok(keys[0].has("road:pedestrian"));
  for (const level of [1, 2]) assert.ok(keys[level].has("road:vehicle"));
  // Level 2 keeps the 4 m path w803 (x 120 to 125) only, not the 2 m one,
  // w802 (x 10 to 70), which level 1 keeps.
  const pedestrian = (index) => levels[index].layers.find((layer) => layer.id === "road:pedestrian").parts;
  const westmost = (parts) => Math.min(...parts.map((part) => bounds(part).min_x));
  assert.ok(westmost(pedestrian(0)) < 15, "level 1 keeps w802");
  assert.ok(pedestrian(1).length > 0 && westmost(pedestrian(1)) > 110, `level 2's paths start at x ${westmost(pedestrian(1))}`);
  assert.ok(keys[1].has("road:pedestrian"));
  assert.ok(!keys[2].has("road:pedestrian"));
});

test("skirts cover the real gaps between tiles of neighbouring levels on steep, stepped ground", () => {
  // A 40 % slope with 3 m terraces every 10 m, a 6 m wall along the tile
  // edge x = 64 (at every level a tile edge), ripples and ±0.2 m of noise:
  // each level's tiles meet the next finer level's (the near tier's for
  // level 1, its survey) along tile edges, wherever the rings change.
  const vertex = (i, j) => round3(0.4 * j + 3 * Math.floor(i / 10) + (i >= 64 ? 6 : 0) + 0.5 * Math.sin(i / 7) * Math.cos(j / 5) + 0.4 * (((Math.sin(i * 12.9898 + j * 78.233) * 43758.5453) % 1 + 1) % 1 - 0.5));
  const square = rectangle(0, 0, 256, 256);
  const at = (segments, position) => {
    for (const [from, to, y0, y1] of segments) if (position >= Math.min(from, to) && position <= Math.max(from, to)) return from === to ? y0 : y0 + ((position - from) / (to - from)) * (y1 - y0);
    return null;
  };
  // Each level's tile-edge profiles: Map "axis:line" -> [[from, to, y0, y1]]
  // in absolute millimetres along the line, metres up.
  const profiles = FAR_LEVELS.map((level, index) => {
    const tiles = [];
    buildLevelTiles({
      level, number: index + 1, clip: square, layers: [], gridM: 1, chunkCells: 32, surface: { vertexElevation: vertex }, water: null,
      write: (tile) => tiles.push(tile),
    });
    const lines = new Map();
    for (const tile of tiles) {
      for (const [id, { spans, heights }] of sideLines(tile)) lines.set(id, [...(lines.get(id) ?? []), ...spans.map(([from, to]) => [from, to, heights.get(from), heights.get(to)])]);
    }
    return lines;
  });
  let worst = 0;
  FAR_LEVELS.forEach((level, index) => {
    // The real build's coarse levels' skirt (build-slice.mjs L3, L4): the
    // level's tolerance and the next finer level's (the survey's 0 here).
    const skirt = round3(level.vertical_tolerance_m + (index > 0 ? FAR_LEVELS[index - 1].vertical_tolerance_m : 0));
    for (const [id, segments] of profiles[index]) {
      const [axis, line] = id.split(":").map(Number);
      const finer = index > 0 ? profiles[index - 1].get(id) : null;
      // Where either profile bends, and between: both are linear between.
      const stops = new Set(segments.flatMap(([from, to]) => [from, to]));
      if (finer) for (const [from, to] of finer) stops.add(from).add(to);
      else for (const [from, to] of segments) for (let k = Math.ceil(Math.min(from, to) / 1000); k * 1000 <= Math.max(from, to); k += 1) stops.add(k * 1000);
      for (const position of stops) {
        const mine = at(segments, position);
        // The near tier along a grid line is the survey there.
        const theirs = finer ? at(finer, position) : surveyOf(vertex, ...(axis === 0 ? [line / 1000, position / 1000] : [position / 1000, line / 1000]));
        if (mine == null || theirs == null) continue;
        // The coarser edge above the finer one shows a gap from the finer
        // side, where the player is; its skirt must reach down past it.
        worst = Math.max(worst, (mine - theirs) / skirt);
        assert.ok(mine - theirs <= skirt + 0.001, `level ${index + 1} along ${id} at ${position}: ${(mine - theirs).toFixed(3)} m above the finer edge, skirt ${skirt} m`);
      }
    }
  });
  assert.ok(worst > 0.5, `the steepest gap is only ${worst.toFixed(2)} of its skirt`);
});

// The noisy places (buildNoisy), built once each.
const noisyBuilt = new Map();
function noisyLevels(seed) {
  if (!noisyBuilt.has(seed)) noisyBuilt.set(seed, buildNoisy(seed));
  return noisyBuilt.get(seed);
}

test("a whole built level has no T-junction or height mismatch on its shared tile edges, on noisy ground", () => {
  let compared = 0;
  for (const seed of [14, 38]) {
    for (const { level, tiles } of noisyLevels(seed).levels) compared += assertSharedEdges(assert, tiles, `seed ${seed}, level tolerance ${level.vertical_tolerance_m}`);
  }
  assert.ok(compared > 500, `${compared} shared edge vertices compared`);
});

test("a build error says where it occurred: the tile, and the level where it is one level's", () => {
  // A sliver of area one partition row tall reaching 140 km east: the
  // tile it is cut to first cannot hold it in its integer frame.
  const sliver = canonicalMultiPolygon([[[[70.5, 40.5], [140000, 40.5], [140000, 41.5], [70.5, 41.5]]]]);
  const layers = levelLayers(FAR_LEVELS[0], { turning: new Set(), sea: seaOf(FAR_LEVELS[0]), roads: [], areas: [{ feature: { source_key: "w999" }, shape: sliver, size: area(sliver) }] });
  assert.throws(() => meshLevel(FAR_LEVELS[0], layers), /^Error: tile 2,1, cutting area:w999 to it: a polygon reaches more than/u);
  // A survey that fails at one vertex (100, 50): the first tile meshed from
  // it, 2,1 (32 m tiles, read with their margin).
  const broken = { vertexElevation: (i, j) => (i === 100 && j === 50 ? survey.undefined.height : survey(i, j)) };
  assert.throws(() => buildLevelTiles({
    level: FAR_LEVELS[0], number: 2, clip, layers: levelLayers(FAR_LEVELS[0], { turning: new Set(), sea: seaOf(FAR_LEVELS[0]), roads, areas: areaEntries }), gridM: g, chunkCells: S / g, surface: broken, water: WATER, write: () => {},
  }), /^Error: tile 2,1: level 2, reading the survey: /u);
  // A mesher failure: a zigzag area's boundary over a band with no survey
  // (NaN, as a tile's heights carry it) in tile 1,1 (x and y 32 to 64 m):
  // its level and its tile named, then the mesher's own words.
  const ring = [];
  for (let k = 0; k <= 40; k += 1) ring.push([34 + k * 0.6, 40 + (k % 2) * 3]);
  for (let k = 40; k >= 0; k -= 1) ring.push([34 + k * 0.6, 55 + (k % 2) * 3]);
  const zigzag = canonicalMultiPolygon([[ring]]);
  const band = { vertexElevation: (i, j) => (j > 38 && j < 60 && i >= 30 && i <= 66 ? NaN : 10 * Math.sin(i) * Math.cos(j)) };
  assert.throws(() => buildLevelTiles({
    level: FAR_LEVELS[0], number: 2, clip: rectangle(0, 0, 128, 128), layers: levelLayers(FAR_LEVELS[0], { turning: new Set(), sea: null, roads: [], areas: [{ feature: { source_key: "w1" }, shape: zigzag, size: area(zigzag) }] }),
    gridM: 1, chunkCells: 32, surface: band, water: null, write: () => {},
  }), /^Error: tile 1,1: level 2: far tile: the boundary at \d+,\d+ has no survey to refine it by/u);
});

// The owner key of a level's ground at plan point p (metres), or null.
function ownerAt(tiles, p) {
  const mm = p.map((value) => Math.round(value * 1000));
  for (const tile of tiles) {
    for (const triangle of trianglesOf(tile)) {
      const [a, b, c] = triangle.mm;
      if (orient(a, b, mm) >= 0 && orient(b, c, mm) >= 0 && orient(c, a, mm) >= 0) return triangle.key;
    }
  }
  return null;
}

// How many pieces a level's ground of one owner falls into: its triangles
// joined across shared edges, tile seams included.
function pieces(tiles, owner) {
  const triangles = tiles.flatMap(trianglesOf).filter((triangle) => triangle.key === owner);
  const parent = triangles.map((_, k) => k);
  const find = (k) => (parent[k] === k ? k : (parent[k] = find(parent[k])));
  const byEdge = new Map();
  triangles.forEach(({ mm }, k) => {
    for (let corner = 0; corner < 3; corner += 1) {
      const edge = [key(mm[corner]), key(mm[(corner + 1) % 3])].sort().join(" ");
      if (byEdge.has(edge)) parent[find(k)] = find(byEdge.get(edge));
      else byEdge.set(edge, k);
    }
  });
  return new Set(triangles.map((_, k) => find(k))).size;
}

test("roads meeting at a T or crossing at an X stay joined at every level", () => {
  // Roads 4 m wide, the narrowest the coarsest level keeps. A main road
  // bent 3.9 m off its chord, under the coarsest level's outline
  // tolerance; a side road from the north ends at the bend (T), and a road
  // bent 3 m off its own chord crosses the main road at a shared node (X).
  const ways = [
    road("w811", "vehicle", 4, [[10, 60], [40, 62.6], [70, 63.9], [100, 62.6], [130, 60]]),
    road("w812", "vehicle", 4, [[70, 100], [70, 63.9]]),
    road("w813", "vehicle", 4, [[97, 25], [100, 62.6], [97, 98]]),
  ];
  FAR_LEVELS.forEach((level, index) => {
    const { tiles } = meshLevel(level, levelLayers(level, { turning: new Set(), sea: seaOf(level), roads: ways, areas: [] }));
    assert.equal(pieces(tiles, "road:vehicle"), 1, `level ${index + 1}: the roads fall apart`);
    // Around the crossing's shared node.
    for (const [dx, dy] of [[0, 0], [0.5, 0], [-0.5, 0], [0, 0.5], [0, -0.5]]) assert.equal(ownerAt(tiles, [100 + dx, 62.6 + dy]), "road:vehicle", `level ${index + 1}: no road at the crossing`);
  });
});

test("far ground lies within its level's vertical tolerance of the survey everywhere but along tile edges, where the build reports it", () => {
  // At points between survey vertices, on two noisy places; four more in
  // tests/far-bound.test.mjs.
  for (const seed of [14, 38]) assertWithinTolerance(seed, noisyLevels(seed), assert);
});

// A level's land and water inside a clip polygon, as polygons: the union of
// its triangles, and the rest.
function landAndWater(tiles, place) {
  const triangles = tiles.flatMap(trianglesOf);
  const union = (wet) => combine(ClipType.Union, triangles.filter(({ key: owner }) => (owner === "sea") === wet).map(({ mm }) => [mm.map((p) => p.map((value) => value / 1000))]), []);
  const [land, water] = [union(false), union(true)];
  // Together they are the place: no gap, no overlap.
  assert.ok(Math.abs(area(land) + area(water) - area(place)) < 0.01 && area(combine(ClipType.Intersection, land, water)) < 0.01);
  return { land, water };
}

test("a gentle beach keeps its bays and loses its noise at every level: no specks, no spikes, near the noise-free shore; harsh noise at level 1 leaves only specks too small to see", () => {
  // A 2 % beach rising east with slow bays (a 15 m swing every 107 m) and
  // noise per survey vertex: harsh (±0.1 m, moving the contour by up to
  // 5 m, more than any level's outline tolerance) and lidar-like (±2 cm,
  // up to 1 m).
  const hash = (i, j) => {
    const s = Math.sin(i * 12.9898 + j * 78.233) * 43758.5453;
    return s - Math.floor(s);
  };
  const square = rectangle(0.5, 0.5, 255.5, 255.5);
  // The shore without noise.
  const curve = Array.from({ length: 2561 }, (_, k) => [(2 - 0.3 * Math.sin(k / 10 / 17)) / 0.02, k / 10]);
  const off = (p) => p[0] > 0.501 && p[0] < 255.499 && p[1] > 0.501 && p[1] < 255.499;
  for (const noise of [0.2, 0.04]) {
    const vertex = (i, j) => round3(-2 + 0.02 * i + 0.3 * Math.sin(j / 17) + noise * (hash(i, j) - 0.5));
    const beach = { vertexElevation: vertex };
    FAR_LEVELS.forEach((level, index) => {
      const tiles = [];
      buildLevelTiles({
        level, number: index + 1, clip: square, layers: levelLayers(level, { turning: new Set(), sea: levelSea(beach, square, 1, 0, 16, level, 32 * level.tile_chunks), roads: [], areas: [] }), gridM: 1, chunkCells: 32,
        surface: beach, water: 0, write: (tile) => tiles.push(tile),
      });
      const { land, water } = landAndWater(tiles, square);
      // Harsh noise reaches out of level 1's band (survey within 7.5 cm of
      // the water), which its waterline cannot cross: specks of land and
      // notches stay there (docs/SHAPES.md, Known limits). The specks are
      // small enough not to matter: together under a hundredth of the
      // smallest piece the level keeps (min_area_m2), and each under one
      // pixel at the level's nearest distance. There, 150 m, a pixel of
      // the 1440-pixel 75° view is 0.9 mrad, 0.135 m across, 0.018 m²
      // face-on; seen from 30° above the horizon or lower (a camera up to
      // 75 m above the water) a flat speck's image is at most half its
      // face-on size, so a speck under 0.036 m² covers less than a pixel.
      if (noise > 0.04 && index === 0) {
        assert.equal(water.length, 1, `harsh noise, level 1: ${water.length} pieces of water`);
        const specks = land.map((piece) => area([piece])).sort((a, b) => b - a).slice(1);
        const pixel = (0.0009 * 150) ** 2 / Math.sin(Math.PI / 6);
        assert.ok(specks.every((size) => size < pixel), `harsh noise, level 1: a speck of land of ${specks[0]} m²`);
        assert.ok(specks.reduce((sum, size) => sum + size, 0) < level.min_area_m2 / 100, `harsh noise, level 1: ${specks.length} specks of land`);
        return;
      }
      assert.equal(land.length, 1, `noise ${noise}, level ${index + 1}: ${land.length} pieces of land`);
      assert.equal(water.length, 1, `noise ${noise}, level ${index + 1}: ${water.length} pieces of water`);
      const ring = water[0][0];
      ring.forEach((p, k) => {
        const [a, c] = [ring[(k + ring.length - 1) % ring.length], ring[(k + 1) % ring.length]];
        if (!off(p) || !off(a) || !off(c)) return;
        // No spike or notch: neither land nor water comes to a point
        // sharper than a right angle.
        const turn = Math.abs(Math.atan2(orient(a, p, c), (p[0] - a[0]) * (c[0] - p[0]) + (p[1] - a[1]) * (c[1] - p[1])));
        assert.ok(turn <= Math.PI / 2, `noise ${noise}, level ${index + 1}: a point at ${p}, turning ${(turn * 180 / Math.PI).toFixed(0)}°`);
        // Lidar-like noise: within the level's outline tolerance of the
        // shore without it.
        if (noise > 0.04) return;
        const far = Math.min(...curve.slice(Math.max(0, Math.round(p[1] * 10) - 200), Math.round(p[1] * 10) + 200).map((q) => Math.hypot(q[0] - p[0], q[1] - p[1])));
        assert.ok(far <= level.outline_tolerance_m, `level ${index + 1}: the shore at ${p} is ${far.toFixed(2)} m off the noise-free shore`);
      });
    });
  }
});

test("an area's parts thinner than twice the outline tolerance fall to what lies beneath from level 2 on", () => {
  // A park mapped 2 m past a road's far edge: a 2 m strip of park beside
  // the road, which level 1 keeps and levels 2 and 3 (outline tolerance
  // 1.5 and 4 m) give to the terrain beneath.
  const park = rectangle(30, 44, 110, 80);
  const parkEntry = { feature: { source_key: "w950" }, shape: park, size: area(park) };
  const way = road("w951", "vehicle", 8, [[-5, 50], [150, 50]]);
  FAR_LEVELS.forEach((level, index) => {
    const { tiles } = meshLevel(level, levelLayers(level, { turning: new Set(), sea: seaOf(level), roads: [way], areas: [parkEntry] }));
    assert.equal(ownerAt(tiles, [70, 45]), index === 0 ? "area:w950" : "terrain", `level ${index + 1}: the strip`);
    assert.equal(ownerAt(tiles, [70, 70]), "area:w950", `level ${index + 1}: the park`);
  });
});

test("a vehicle ribbon stops at the mapped end whether the level keeps the path beyond or drops it", () => {
  const ways = [
    road("w955", "vehicle", 8, [[60, 40], [60, 70]]),
    road("w956", "pedestrian", 3, [[60, 70], [60, 90]]),
  ];
  for (const level of FAR_LEVELS) {
    const { tiles } = meshLevel(level, levelLayers(level, { turning: new Set(), sea: seaOf(level), roads: ways, areas: [] }));
    assert.equal(ownerAt(tiles, [60, 69]), "road:vehicle");
    assert.equal(ownerAt(tiles, [60, 72]), level.min_path_width_m === null ? "terrain" : "road:pedestrian");
  }
});

test("a kept road keeps its full width to a square end at every level: no point, no spike", () => {
  // A main road, a 45 m dead-end service road and a 12 m stub off it, the
  // service roads 4 m wide: the coarsest level keeps them, its outline
  // tolerance as large as their width.
  const ways = [
    road("w961", "vehicle", 8, [[-5, 40], [150, 40]]),
    road("w962", "vehicle", 4, [[60, 40], [61.3, 85]]),
    road("w963", "vehicle", 4, [[60.7, 63], [72.7, 64.1]]),
  ];
  const side = (way, t, offset) => {
    const [[ax, ay], [bx, by]] = way.feature.line;
    const length = Math.hypot(bx - ax, by - ay);
    const [ux, uy] = [(bx - ax) / length, (by - ay) / length];
    return [ax + t * ux - offset * uy, ay + t * uy + offset * ux];
  };
  FAR_LEVELS.forEach((level, index) => {
    const { tiles } = meshLevel(level, levelLayers(level, { turning: new Set(), sea: seaOf(level), roads: ways, areas: [] }));
    for (const way of ways.slice(1)) {
      const [[ax, ay], [bx, by]] = way.feature.line;
      const length = Math.hypot(bx - ax, by - ay);
      // Full width (to a quarter metre inside each edge) from the main road
      // to the end, and a square end: as wide at its very end.
      for (let t = 4.5; t <= length; t += 0.5) {
        for (const offset of [-1.75, 0, 1.75]) assert.equal(ownerAt(tiles, side(way, t, offset)), "road:vehicle", `level ${index + 1}: ${way.feature.source_key} narrows ${t.toFixed(1)} m along, ${offset} m off its centreline`);
      }
      // ... and no farther: the dead end ends at its node, as the near
      // tier's does (structures.mjs capsOf), not half its width beyond.
      for (const offset of [-1.75, 0, 1.75]) assert.notEqual(ownerAt(tiles, side(way, length + 1.25, offset)), "road:vehicle", `level ${index + 1}: ${way.feature.source_key} runs on past its end, ${offset} m off its centreline`);
    }
    // No corner of the road sharper than the source's square corners, less
    // a degree for millimetre rounding on short edges; where the land's
    // outline (the place's, or the waterline) cuts the road, its corners
    // are the source's.
    const mmKey = (p) => key(p.map((value) => Math.round(value * 1000)));
    const outline = new Set(boundaryEdges(tiles).filter(({ owner, other }) => other === null || other === "sea" || owner === "sea").flatMap(({ a, b }) => [mmKey(a), mmKey(b)]));
    const roadOnly = combine(ClipType.Union, tiles.flatMap(trianglesOf).filter((triangle) => triangle.key === "road:vehicle").map(({ mm }) => [mm.map((p) => p.map((value) => value / 1000))]), []);
    for (const ring of roadOnly.flat()) {
      ring.forEach((p, k) => {
        if (outline.has(mmKey(p))) return;
        const [a, c] = [ring[(k + ring.length - 1) % ring.length], ring[(k + 1) % ring.length]];
        const turn = Math.atan2(orient(a, p, c), (p[0] - a[0]) * (c[0] - p[0]) + (p[1] - a[1]) * (c[1] - p[1]));
        assert.ok(Math.PI - turn >= (89 * Math.PI) / 180, `level ${index + 1}: the road comes to a ${((Math.PI - turn) * 180 / Math.PI).toFixed(0)}° point at ${p}`);
      });
    }
  });
});

// A dead end the map marks as a turning circle or loop stays round, as the
// near tier's does (structures.mjs capsOf): the far tier is told those
// nodes (`turning`). A dead end without one beside it stays square. The
// stubs are 8 m wide so that the coarsest level's cap, its arc within 2 m
// of the circle, still has two chords (on a 4 m road it is one chord: the
// square end).
test("a far level's dead end the map marks as a turning circle runs round past its node", () => {
  const ways = [
    road("w971", "vehicle", 8, [[-5, 40], [150, 40]]),
    road("w972", "vehicle", 8, [[60, 40], [61.3, 85]]),
    road("w973", "vehicle", 8, [[100, 40], [101.3, 85]]),
  ];
  const along = (way, t) => {
    const [[ax, ay], [bx, by]] = way.feature.line;
    const length = Math.hypot(bx - ax, by - ay);
    return [ax + ((length + t) * (bx - ax)) / length, ay + ((length + t) * (by - ay)) / length];
  };
  FAR_LEVELS.forEach((level, index) => {
    const { tiles } = meshLevel(level, levelLayers(level, { sea: seaOf(level), roads: ways, areas: [], turning: new Set(["61.3,85"]) }));
    assert.equal(ownerAt(tiles, along(ways[1], 1.25)), "road:vehicle", `level ${index + 1}: the turning circle's end is cut at its node`);
    assert.notEqual(ownerAt(tiles, along(ways[2], 1.25)), "road:vehicle", `level ${index + 1}: the plain dead end runs on past its node`);
  });
});

test("a level smooths the survey for its shore only near the water: elsewhere it reads each survey vertex once", () => {
  // The smoothing (a Gaussian of twice the outline tolerance, held within
  // the vertical tolerance) can only change which side of the water a
  // vertex lies on, or where an edge crosses the water, near the water:
  // farther than the Gaussian's reach (and the next vertex) from every
  // vertex within the vertical tolerance of the water, each survey vertex
  // is read once. A 10 % beach in a 256 m square.
  const vertex = (i, j) => round3(-10 + 0.1 * i + 2 * Math.sin(j / 23));
  const square = rectangle(0.5, 0.5, 255.5, 255.5);
  FAR_LEVELS.forEach((level, index) => {
    const reads = new Map();
    const counted = { vertexElevation: (i, j) => {
      reads.set(`${i},${j}`, (reads.get(`${i},${j}`) ?? 0) + 1);
      return vertex(i, j);
    } };
    [...levelSea(counted, square, 1, 0, 16, level, 512).bands]; // one band
    const reach = Math.ceil(3 * 2 * level.outline_tolerance_m) + 1;
    const near = [...reads.keys()].map((at) => at.split(",").map(Number)).filter(([i, j]) => Math.abs(vertex(i, j)) <= level.vertical_tolerance_m);
    const far = ([i, j]) => near.every(([a, b]) => Math.max(Math.abs(a - i), Math.abs(b - j)) > reach);
    const again = [...reads].filter(([at, count]) => count > 1 && far(at.split(",").map(Number)));
    assert.ok(near.length > 0);
    assert.deepEqual(again.slice(0, 3), [], `level ${index + 1}: ${again.length} survey vertices far from the water read more than once`);
  });
});

test("a level's sea is made a band at a time, its pieces judged whole across the bands", () => {
  // A tall place, sea along its west side, at level 2 (outline tolerance
  // 1.5 m, pieces under 500 m² dropped) in bands of 64 m: a 225 m² pond
  // across the band line at 64 m (dropped: land), a 100 m² islet in the sea
  // across the line at 128 m (dropped, but it stands 2 m above the water:
  // land), a 100 m² speck at the water across the line at 192 m (dropped:
  // water), and a channel 6 m wide and
  // 200 m long, 384 m² in each band it crosses and 1 200 m² in all (kept).
  const level = FAR_LEVELS[1];
  const square = rectangle(0.5, 0.5, 255.5, 1023.5);
  const islet = (i, j) => i >= 10 && i <= 20 && j >= 120 && j <= 130;
  const speck = (i, j) => i >= 10 && i <= 20 && j >= 184 && j <= 194;
  const wet = (i, j) => (i < 40 && !islet(i, j) && !speck(i, j)) || (i >= 100 && i <= 115 && j >= 57 && j <= 72) || (i >= 150 && i <= 156 && j >= 300 && j <= 500);
  const vertex = (i, j) => (speck(i, j) ? 0.1 : wet(i, j) ? -2 : 2);
  let north = -Infinity;
  const counted = { vertexElevation: (i, j) => {
    north = Math.max(north, j);
    return vertex(i, j);
  } };
  const sea = levelSea(counted, square, 1, 0, 16, level, 64);
  const bands = sea.bands[Symbol.iterator]();
  const parts = [...bands.next().value.parts];
  // The first band waits only for the pond's next band, not for the place.
  assert.ok(north <= 256, `the first band read the survey ${north} m north`);
  for (const band of { [Symbol.iterator]: () => bands }) parts.push(...band.parts);
  const whole = [...levelSea({ vertexElevation: vertex }, square, 1, 0, 16, level, 2048).bands].flatMap((band) => band.parts);
  const shape = (pieces) => combine(ClipType.Union, pieces.flat(), []);
  const [banded, single] = [shape(parts), shape(whole)];
  assert.ok(Math.abs(area(banded) - area(single)) < 1e-6, `banded ${area(banded)} m², whole ${area(single)} m²`);
  assert.ok(area(combine(ClipType.Xor, banded, single)) < 1e-6);
  const isSea = (p) => pointInMultiPolygon(p, banded);
  assert.equal(isSea([107.5, 64.5]), false, "the pond");
  assert.equal(isSea([15, 125]), false, "the islet");
  assert.equal(isSea([15, 189]), true, "the speck");
  assert.equal(isSea([153, 400]), true, "the channel");
  assert.equal(isSea([20, 600]), true, "the sea");
});

test("a road's bend has as many arc vertices as the level's outline tolerance needs", () => {
  // An 8 m road on flat ground bending 90° at (70, 50), its end at
  // (110, 90) on a cross road. The outer side of the bend is an arc of
  // radius 4 m around the bend's node; drawn within half the outline
  // tolerance (the most any boundary moves), it needs ceil(90° / θ)
  // chords, θ = 2·acos(1 − (tolerance / 2) / 4 m): 6, 2 and 1 at the
  // three levels, so 7, 3 and 2 vertices 4 m from the node, the two
  // segments' corners among them.
  const flat = { vertexElevation: () => 30 };
  const square = rectangle(0.5, 0.5, 127.5, 127.5);
  const ways = [
    road("w971", "vehicle", 8, [[-5, 50], [70, 50], [70, 90], [110, 90]]),
    road("w972", "vehicle", 8, [[110, 140], [110, 90], [110, 20]]),
  ];
  FAR_LEVELS.forEach((level, index) => {
    const tiles = [];
    buildLevelTiles({
      level, number: index + 1, clip: square, layers: levelLayers(level, { turning: new Set(), sea: null, roads: ways, areas: [] }), gridM: 1, chunkCells: 32,
      surface: flat, water: null, write: (tile) => tiles.push(tile),
    });
    const chords = Math.ceil((Math.PI / 2) / (2 * Math.acos(1 - level.outline_tolerance_m / 2 / 4)));
    const onArc = new Set(boundaryEdges(tiles).filter(({ owner, other }) => owner === "road:vehicle" || other === "road:vehicle")
      .flatMap(({ a, b }) => [a, b]).filter((p) => Math.abs(Math.hypot(p[0] - 70, p[1] - 50) - 4) <= 0.002 && p[0] >= 70 && p[1] <= 50).map(key));
    // The outer corner's quarter: east and south of the node.
    for (const corner of ["70,46", "74,50"]) assert.ok(onArc.has(corner), `level ${index + 1}: no corner at ${corner}`);
    assert.equal(onArc.size, chords + 1, `level ${index + 1}: ${[...onArc].join(" ")}`);
  });
});

test("distant walls retain small bends that anchor roof facets", () => {
  const ring = [[0, 0], [20, 0], [20, 12], [0, 12], [0.02, 5]];
  const footprint = [[ring]];
  const corners = ring.map(([x, y]) => [x, y, -0.1 * y]);
  const facets = corners.map((p, i) => [p, corners[(i + 1) % ring.length], [10, 6, -0.6]]);
  const box = { footprint, base_elevation_m: 0, height_m: 8 };
  for (const building_tolerance_m of [1, 2, 4]) {
    const level = { building_tolerance_m, min_building_m2: 0, vertical_tolerance_m: 0.4 };
    assert.equal(farBuilding(box, level).footprint[0][0].length, 4);
    const far = farBuilding({ ...box, roof: { planes: { facets } } }, level);
    const walls = far.footprint[0].map((r) => r.map(([x, y]) => [x, -y]));
    slopedRoof(walls, far.roof.planes, far.base_elevation_m, 8, "test level");
    assert.deepEqual(far.footprint, footprint);
  }
});

// Two buildings sharing a wall (two neighbours in a trial place,
// both 6 m): A has a notch 0.6 m deep in its east wall that B's tab
// fills. Simplified at a far level's metre, A's notch goes and A's roof
// covers B's tab: two buildings drawn in one place. Kept out of its neighbours' footprints, A stays as it was
// there; alone, it is simplified as before.
test("a far level's simplified building stays out of its neighbours' footprints", () => {
  const fp = (ring) => canonicalMultiPolygon([[ring]], { round: true, validate: true });
  const a = fp([[0, 0], [10, 0], [10, 4], [9.4, 4.2], [9.4, 5.8], [10, 6], [10, 10], [0, 10]]);
  const b = fp([[10, 0], [20, 0], [20, 10], [10, 10], [10, 6], [9.4, 5.8], [9.4, 4.2], [10, 4]]);
  assert.ok(area(intersect(a, b)) < 1e-6, "the two footprints share a wall only");
  const level = { building_tolerance_m: 1, min_building_m2: 0, vertical_tolerance_m: 0.4 };
  const record = (footprint) => ({ footprint, base_elevation_m: 0, height_m: 6 });
  const others = [a, b].map((footprint) => ({ footprint, box: bounds(footprint) }));
  const alone = farBuilding(record(a), level);
  assert.ok(area(intersect(alone.footprint, b)) > 0.1, `simplified alone, A covers ${area(intersect(alone.footprint, b))} m² of B: the test does not exercise it`);
  const [kept, other] = [farBuilding(record(a), level, others), farBuilding(record(b), level, others)];
  assert.ok(area(intersect(kept.footprint, b)) < 1e-4 && area(intersect(other.footprint, a)) < 1e-4);
  assert.ok(area(intersect(kept.footprint, other.footprint)) < 1e-4);
});

// A boundary span with no survey under it cannot be refined: the mesher
// fails there, naming the place, instead of looping for ever (a build hung
// so in the source project's place, 2026-11-13). An area's zigzag
// outline across a band of the tile without survey data, the ground beside
// it rough enough to need refining. Run in a worker stopped after 20 s, so
// a mesher that loops fails the test instead of hanging the suite.
test("the mesher fails on a boundary span it cannot refine, instead of hanging", async () => {
  const source = `
    import { parentPort } from "node:worker_threads";
    import { OUTSIDE, createSurvey, meshTile } from ${JSON.stringify(new URL("../pipeline/lib/far-mesh.mjs", import.meta.url).href)};
    import { rectangle } from ${JSON.stringify(new URL("../pipeline/lib/geometry.mjs", import.meta.url).href)};
    import { partitionGround } from ${JSON.stringify(new URL("../pipeline/lib/ground-partition.mjs", import.meta.url).href)};
    const ring = [];
    for (let k = 0; k <= 40; k += 1) ring.push([34 + k * 0.6, 40 + (k % 2) * 3]);
    for (let k = 40; k >= 0; k -= 1) ring.push([34 + k * 0.6, 55 + (k % 2) * 3]);
    const tiles = new Map();
    partitionGround({ clip: rectangle(0, 0, 96, 96), layers: [{ id: "a", parts: [[[ring]]] }], gridM: 4, chunkCells: 8, onChunkRow: (_, done) => done.forEach((tile, at) => tiles.set(at, tile)) });
    const tile = tiles.get("1,-2");
    const isGround = (owner) => owner !== OUTSIDE;
    const heights = new Float64Array(33 ** 2).map((_, k) => (Math.floor(k / 33) > 6 && Math.floor(k / 33) < 28 ? NaN : 10 * Math.sin(k % 33) * Math.cos(Math.floor(k / 33))));
    try {
      meshTile({ tile, cells: 8, G: 4000, isGround, keepsShape: () => false, survey: createSurvey(heights, 32, 1000), outlineMm: 500, verticalM: 0.15 });
      parentPort.postMessage({ threw: null });
    } catch (error) {
      parentPort.postMessage({ threw: error.message });
    }
  `;
  const worker = new Worker(new URL(`data:text/javascript,${encodeURIComponent(source)}`));
  const result = await new Promise((resolve) => {
    const timer = setTimeout(() => resolve({ hung: true }), 20000);
    worker.on("message", (message) => { clearTimeout(timer); resolve(message); });
    worker.on("error", (error) => { clearTimeout(timer); resolve({ threw: String(error) }); });
  });
  await worker.terminate();
  assert.ok(!result.hung, "the mesher did not end within 20 s");
  assert.match(result.threw ?? "", /has no survey to refine it by/u);
});

test("a road known but not drawn holds the point where it meets one that is, as when both are drawn", () => {
  const street = road("w1", "vehicle", 8, [[0, 0], [50, 0.2], [100, 0]]);
  const path = road("w2", "pedestrian", 4, [[50, 0.2], [50, 60]]);
  const streetOf = (drawn, beyond) => levelLayers(FAR_LEVELS[0], { turning: new Set(), sea: null, roads: drawn, areas: [], beyond }).find((layer) => layer.id === "road:vehicle").parts;
  assert.notDeepEqual(streetOf([street], []), streetOf([street, path], []));
  assert.deepEqual(streetOf([street], [path]), streetOf([street, path], []));
});

test("a tile's mesh does not depend on the order its cells were cut in", () => {
  const [cells, G] = [8, 1000];
  const heights = Array.from({ length: (cells + 1) ** 2 }, (_, k) => 5 + ((k * 7) % 5) / 10);
  const owner = Array.from({ length: cells * cells }, (_, k) => { const [c, r] = [k % cells, cells - 1 - Math.floor(k / cells)]; return c === r ? -2 : c > r ? 0 : 1; });
  const cuts = Array.from({ length: cells }, (_, c) => ({ cell: c + (cells - 1 - c) * cells, triangles: [{ owner: 0, corners: [[0, 0], [G, 0], [G, G]] }, { owner: 1, corners: [[0, 0], [G, G], [0, G]] }] }));
  const mesh = (order) => meshTile({ tile: { owner, cuts: order }, cells, G, isGround: () => true, keepsShape: () => false, survey: createSurvey(heights, cells, G), outlineMm: 500, verticalM: 0.1 });
  const other = cuts.map(({ cell, triangles }) => ({ cell, triangles: triangles.toReversed().map(({ owner: o, corners: [a, b, c] }) => ({ owner: o, corners: [b, c, a] })) }));
  assert.ok(mesh(cuts).triangles.length > 20);
  assert.deepEqual(mesh(other).vertices, mesh(cuts).vertices);
});
