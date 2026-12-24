// The slice's level 0 for one cell (docs/SHAPES.md, The slice), on a
// synthetic place: a sloping survey with a pond, a seawall along the
// place's outline across the cell's north-east, a road junction, a path, a
// car park and a wall.

import assert from "node:assert/strict";
import test from "node:test";

import { FAR_LEVELS, levelSea } from "../pipeline/lib/far-levels.mjs";
import { canonicalMultiPolygon, pointInMultiPolygon, ribbonParts } from "../pipeline/lib/geometry.mjs";
import { sliceStats } from "../pipeline/lib/slice-stats.mjs";
import { tileStage } from "../pipeline/lib/tile-meshes.mjs";
import { LEVELS, QUARTERS, buildCell, buildQuarters as buildQuartersOf, quarterBarriers } from "../pipeline/lib/slice.mjs";
import { barrierTops } from "../pipeline/lib/barrier-tops.mjs";
import { keepOffMm } from "../pipeline/lib/tiles3d-write.mjs";
import { round3 } from "../pipeline/lib/util.mjs";
import { groundCheck, groundCheckFailures } from "../pipeline/lib/ground-check.mjs";
import { surveyGaps } from "../pipeline/lib/survey-gaps.mjs";
import { conformingProblems, coverageProblems, planOfQuarter, sharedBorderMismatches, sharedEdgeMismatches, skirtedBorders, verticalError } from "./slice-checks.mjs";

// Made-up rectangles with no tile address: each quarter's and group's
// keep-off from its own lines (tiles3d-write.mjs keepOffMm), as the build
// gives each tile the writer's (build-slice.mjs keepOffOf).
const withOwnKeepOff = (tiles) => tiles.map((t) => ({ ...t, keepOff: keepOffMm(t.rect, t.rect) }));
const buildQuarters = (options) => buildQuartersOf({ ...options, quarters: withOwnKeepOff(options.quarters), groups: withOwnKeepOff(options.groups ?? []) });

const WATER = 0;
const noise = (i, j) => (Math.sin(i * 12.9898 + j * 78.233) * 43758.5453) % 1;
// Inside the place: 2 to 6 m, rolling, lidar-like noise, a pond 1 m deep;
// beyond the outline the bay, 3 m down.
const clip = canonicalMultiPolygon([[[[-40.2, -30.6], [190.3, -25.1], [175.6, 70.4], [80.2, 170.9], [-35.1, 160.3]]]], { round: true });
const vertex = (i, j) => {
  if (!pointInMultiPolygon([i, j], canonicalMultiPolygon([[[[-42, -32], [192, -27], [177.6, 71.4], [81.2, 172.9], [-37, 162]]]]))) return -3;
  if (Math.hypot(i - 40, j - 35) < 9 + Math.sin(j)) return round3(-1 + 0.2 * noise(i, j));
  return round3(2 + 0.02 * i + 1.5 * Math.sin(i / 9) * Math.cos(j / 7) + 0.02 * noise(i, j));
};
const surface = { vertexElevation: vertex };
const cell = [3.3337, 5.7121, 133.9349, 141.2203];
const road = (key, roadClass, width, line) => ({ road_class: roadClass, width_m: width, feature: { source_key: key, line }, parts: ribbonParts(line, width) });
const roads = [
  road("w1", "vehicle", 6, [[-10, 70.3], [60.1, 70.6], [150, 72]]),
  road("w2", "vehicle", 4, [[60.1, 70.6], [64, 20], [70, -10]]),
  road("w3", "pedestrian", 2, [[10, 110], [68.6, 75], [120, 30]]),
];
const areas = [{ feature: { source_key: "a1" }, shape: canonicalMultiPolygon([[[[80, 10], [125, 12], [122, 50], [83, 47]]]]), material: "area_paved" }];
// The survey's ground between its 1 m vertices (two triangles a cell), as
// the build reads it for a barrier's even tops (build-slice.mjs groundHeight).
const surveyAt = (x, y) => {
  const [i, j] = [Math.floor(x), Math.floor(y)];
  const [u, v] = [x - i, y - j];
  return u >= v ? (1 - u) * vertex(i, j) + (u - v) * vertex(i + 1, j) + v * vertex(i + 1, j + 1) : (1 - v) * vertex(i, j) + (v - u) * vertex(i, j + 1) + u * vertex(i + 1, j + 1);
};
const barrier = (key, lines) => ({ source_key: key, barrier_class: "wall", height_m: 2, thickness_m: 0.3, lines, runs: lines.flatMap((line) => barrierTops(line, surveyAt, 2, key)) });
const wall = barrier("w1", [[[20, 120], [30.5, 95.2], [45, 90]]]);
const seaBands = [...levelSea(surface, clip, 1, WATER, 2, FAR_LEVELS[0], 128).bands];
const sea = seaBands.flatMap((band) => band.parts.flat());

const built = buildCell({ cell, clip, gridM: 1, surface, water: WATER, sea, roads, areas });
const { mesh, quarters } = built;
const P = (v) => mesh.vertices[v].point;

const orient = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
const ground = mesh.triangles.filter((t) => t.key !== "skirt");

test("every boundary of the partition is in the mesh, and the mesh's boundaries lie on the partition's", () => {
  const keyed = new Map(); // directed edge -> "quarter|key"
  for (const t of ground) t.corners.forEach((a, k) => keyed.set(`${P(a)}>${P(t.corners[(k + 1) % 3])}`, `${QUARTERS[t.quarter]}|${t.key}`));
  const vertexKeys = new Set(mesh.vertices.map((v) => `${v.point}`));
  // Partition boundaries between ground of two owners (not the cell's own outline).
  const inner = built.partition.filter(([, , , right]) => right != null);
  // Each partition vertex is a mesh vertex, or lies exactly on a mesh
  // boundary edge (a vertex in a straight run, which no shape needs).
  const meshBoundary = [];
  for (const [edge, owner] of keyed) {
    const twin = keyed.get(edge.split(">").reverse().join(">"));
    if (twin != null && twin !== owner) meshBoundary.push(edge.split(">").map((p) => p.split(",").map(Number)));
  }
  const onMesh = (p) => meshBoundary.some(([a, b]) => orient(a, b, p) === 0 && (p[0] - a[0]) * (p[0] - b[0]) <= 0 && (p[1] - a[1]) * (p[1] - b[1]) <= 0);
  for (const [a, b] of inner) assert.ok(onMesh(a) && onMesh(b), `partition vertex ${a} or ${b} not on the mesh's boundaries`);
  const onPartition = (p) => inner.some(([a, b]) => {
    const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const t = ((p[0] - a[0]) * (b[0] - a[0]) + (p[1] - a[1]) * (b[1] - a[1])) / length ** 2;
    return t >= 0 && t <= 1 && Math.abs(orient(a, b, p)) / length <= Math.SQRT1_2 + 1e-9;
  });
  let checked = 0;
  for (const [edge, owner] of keyed) {
    const twin = keyed.get(edge.split(">").reverse().join(">"));
    if (twin == null || twin === owner) continue;
    const [a, b] = edge.split(">").map((p) => p.split(",").map(Number));
    assert.ok(onPartition(a) && onPartition(b), `mesh boundary ${edge} (${owner} | ${twin}) off the partition's`);
    checked += 1;
  }
  assert.ok(checked > 100);
});

test("the roads' triangles are bounded by constrained edges another stage can grade", () => {
  // A road's boundary edges are boundaries of the partition (the mesher's
  // constraints, the test above): the road's interior can be replaced by
  // triangles another stage supplies with these edges.
  const roadEdges = new Set();
  for (const t of ground.filter((t) => t.key === "road:vehicle")) t.corners.forEach((a, k) => roadEdges.add(`${a}>${t.corners[(k + 1) % 3]}`));
  const rim = [...roadEdges].filter((edge) => !roadEdges.has(edge.split(">").reverse().join(">")));
  assert.ok(rim.length > 20);
  const inner = built.partition.filter(([, , left, right]) => left.endsWith("road:vehicle") !== (right ?? "").endsWith("road:vehicle"));
  for (const edge of rim) {
    const [a, b] = edge.split(">").map((v) => P(Number(v)));
    const on = (p) => inner.some(([u, v]) => {
      const length = Math.hypot(v[0] - u[0], v[1] - u[1]);
      const t = ((p[0] - u[0]) * (v[0] - u[0]) + (p[1] - u[1]) * (v[1] - u[1])) / length ** 2;
      return t >= 0 && t <= 1 && Math.abs(orient(u, v, p)) / length <= Math.SQRT1_2 + 1e-9;
    });
    assert.ok(on(a) && on(b), `road rim ${a} ${b}`);
  }
});

test("the wall is drawn in a quarter, and the statistics are reported", () => {
  for (const quarter of quarters) quarter.barriers = quarterBarriers([wall], quarter);
  assert.ok(quarters.some((q) => q.barriers.length > 0), "the wall is drawn in a quarter");
  for (const line of quarters.flatMap((q) => q.barriers).flatMap((b) => b.lines)) for (const p of line) assert.ok(Number.isFinite(p[1]));
  const stats = sliceStats(quarters);
  assert.ok(stats.triangles > 0 && stats.shortest_edge_m > 0 && stats.smallest_angles_deg.length > 0);
});

// The quarters as their files give them.
for (const quarter of quarters) {
  quarter.palette = [...new Set(quarter.triangles.map((t) => t.key))].sort().map((key) => ({ key, material: key }));
  quarter.buildings = [];
  quarter.barriers = [];
}
const read = quarters.map((quarter) => planOfQuarter(quarter));

test("the land lies within 3 cm of the survey (6 cm within 2 mm of a quarter's border), but beside the waterline by its own offset", () => {
  const { worst, worstBeyondSlack, worstBeyondSlackInside } = verticalError(read, vertex, 1, WATER);
  // Heights are stored to a tenth of a millimetre.
  assert.ok(worstBeyondSlackInside <= 0.03 + 0.00005, `worst ${worstBeyondSlackInside}`);
  assert.ok(worstBeyondSlack <= 0.06 + 0.00005, `worst near a border ${worstBeyondSlack}`);
  assert.ok(worst > 0.03, "the pond's waterline, from level 1, lies off the survey by more than the tolerance");
});

test("the quarters' shared edges are the same vertices, heights included", () => {
  assert.deepEqual(sharedEdgeMismatches(read), []);
  assert.ok(read.every((q) => q.triangles.length > 100));
});

test("land and water cover each quarter with no gap or overlap", () => {
  assert.deepEqual(coverageProblems(read), []);
});

test("the mesh is conforming: no T-junctions, and the skirt joins land and sea edge for edge", () => {
  assert.deepEqual(conformingProblems(read, WATER), []);
  assert.ok(read.some((q) => q.triangles.some((t) => t.key === "skirt")));
  assert.ok(read.some((q) => q.triangles.some((t) => t.key === "sea")), "the pond is water");
});

test("each triangle has one owner, the shape it lies in", () => {
  for (const t of ground) {
    const c = t.corners.map(P).reduce((s, p) => [s[0] + p[0] / 3000, s[1] + p[1] / 3000], [0, 0]);
    const inPlace = pointInMultiPolygon(c, clip);
    assert.equal(t.key === "sea:outside", !inPlace, `${t.key} at ${c}`);
    const underRoad = (roadClass) => roads.some((r) => r.road_class === roadClass && r.parts.some((part) => pointInMultiPolygon(c, part)));
    if (t.key === "road:vehicle") assert.ok(underRoad("vehicle"), `${c}`);
    else if (t.key === "road:pedestrian") assert.ok(underRoad("pedestrian") && !underRoad("vehicle"), `${c}`);
    else if (inPlace && t.key !== "sea") assert.ok(!underRoad("vehicle") && !underRoad("pedestrian"), `${t.key} under a road at ${c}`);
    if (t.key === "area:a1") assert.ok(pointInMultiPolygon(c, areas[0].shape));
  }
});

// Two cells side by side, the second's west side the first's east side, at
// both levels: every pair of quarters sharing a stretch of border, at any
// levels, has the same vertices and heights along it, and a barrier
// crossing a border ends at the same point on either side.
test("quarters of neighbouring cells, at levels 0 and 1, share their borders vertex for vertex, heights included", () => {
  const crossing = barrier("w2", [[[100, 60], [140, 62]], [[120, 60.5], [120, 100]]]);
  const [w, s, e, n] = cell.map((value) => Math.round(value * 1000));
  const half = Math.round((e - w) / 2);
  const [xm, ym] = [w + half, Math.round((s + n) / 2)];
  const rects = [[w, s, xm, ym], [xm, s, e, ym], [w, ym, xm, n], [xm, ym, e, n], [e, s, e + half, ym], [e + half, s, e + 2 * half, ym], [e, ym, e + half, n], [e + half, ym, e + 2 * half, n]];
  const names = ["a-sw", "a-se", "a-nw", "a-ne", "b-sw", "b-se", "b-nw", "b-ne"];
  const built = [];
  buildQuarters({
    quarters: names.map((name, k) => ({ name, rect: rects[k] })), clip, gridM: 1, surface, water: WATER, sea, roads, areas,
    onQuarter: (k, levels) => levels.forEach((quarter) => built.push({ ...quarter, name: `${quarter.name}.l${quarter.level}` })),
  });
  const files = built.map((quarter) => {
    quarter.palette = [...new Set(quarter.triangles.map((t) => t.key))].sort().map((key) => ({ key, material: key }));
    quarter.buildings = [];
    quarter.barriers = quarterBarriers([crossing], quarter);
    return { ...planOfQuarter(quarter), barriers: quarter.barriers };
  });
  const { pairs, points, mismatches } = sharedBorderMismatches(files);
  assert.deepEqual(mismatches, []);
  assert.ok(pairs >= 4 * 10 && points > 300, `${pairs} pairs, ${points} points`);
  assert.deepEqual(coverageProblems(files), []);
  assert.deepEqual(conformingProblems(files, WATER), []);
  const level1 = files.filter((q) => q.name.endsWith(".l1"));
  const level0 = files.filter((q) => q.name.endsWith(".l0"));
  const count = (list) => list.reduce((sum, q) => sum + q.triangles.length, 0);
  assert.ok(count(level1) < count(level0) / 2, `level 1 ${count(level1)} triangles, level 0 ${count(level0)}`);
  const { worstBeyondSlackInside } = verticalError(level1, vertex, 1, WATER);
  assert.ok(worstBeyondSlackInside <= LEVELS[1].vertical_tolerance_m + 0.00005, `level 1 worst ${worstBeyondSlackInside}`);
  // The barrier along y = 60–62 crosses x = e (cells a and b) and the one along x = 120 crosses y = ym.
  const ends = files.flatMap((q) => q.barriers.flatMap((b) => b.lines.flatMap((line) => [line[0], line.at(-1)])));
  const key = (p) => `${Math.round(p[0] * 1000)},${Math.round(p[2] * 1000)}`;
  for (const [x, z] of [[e, null], [null, -ym]]) {
    const at = ends.filter((p) => (x != null ? Math.round(p[0] * 1000) === x : Math.round(p[2] * 1000) === z));
    assert.ok(at.length >= 4, `barrier ends on the line: ${at.length}`);
    assert.equal(new Set(at.map(key)).size, 1, "one crossing point");
    assert.equal(new Set(at.map((p) => Math.round(p[1] * 10000))).size, 1, "one height");
  }
});

// Level 2 on cells (docs/WORLD.md): each cell
// meshed from the quarters' partition as one group shares every border
// point with the quarters at levels 0 and 1 and with the other cell; a
// group with a "context" member keeps the line between them as a boundary
// both parts share, each part covering its own units.
test("cells at level 2 share their borders with the quarters, and a group's parts share the line between them", () => {
  const [w, s, e, n] = cell.map((value) => Math.round(value * 1000));
  const half = Math.round((e - w) / 2);
  const [xm, ym] = [w + half, Math.round((s + n) / 2)];
  const rects = [[w, s, xm, ym], [xm, s, e, ym], [w, ym, xm, n], [xm, ym, e, n], [e, s, e + half, ym], [e + half, s, e + 2 * half, ym], [e, ym, e + half, n], [e + half, ym, e + 2 * half, n]];
  const names = ["a-sw", "a-se", "a-nw", "a-ne", "b-sw", "b-se", "b-nw", "b-ne"];
  const level2 = { level: 2, vertical_tolerance_m: 0.4, outline_tolerance_m: 1.5 };
  const tiles = [];
  const parts = [];
  buildQuarters({
    quarters: names.map((name, k) => ({ name, rect: rects[k] })), clip, gridM: 1, surface, water: WATER, sea, roads, areas,
    groups: [
      { name: "a", rect: [w, s, e, n], levels: [level2], members: [0, 1, 2, 3].map((unit) => ({ unit, label: "full" })) },
      { name: "b", rect: [e, s, e + 2 * half, n], levels: [level2], members: [4, 5, 6, 7].map((unit) => ({ unit, label: "full" })) },
      { name: "ab", rect: [w, s, e + 2 * half, n], levels: [level2], members: [0, 1, 2, 3, 4, 5, 6, 7].map((unit) => ({ unit, label: unit < 4 ? "full" : "context" })) },
    ],
    onQuarter: (k, levels) => levels.forEach((quarter) => tiles.push({ ...quarter, name: `${quarter.name}.l${quarter.level}` })),
    onGroup: (k, [built]) => {
      if (built.name === "ab") for (const [label, part] of Object.entries(built.parts)) parts.push({ ...part, name: `ab.${label}`, bounds: label === "full" ? [w, s, e, n] : [e, s, e + 2 * half, n] });
      else tiles.push({ ...built.parts.full, name: `${built.name}.l2`, bounds: built.bounds });
    },
  });
  const read = (list) => list.map((tile) => {
    tile.palette = [...new Set(tile.triangles.map((t) => t.key))].sort().map((key) => ({ key, material: key }));
    tile.buildings = [];
    tile.barriers = [];
    return planOfQuarter(tile);
  });
  const files = read(tiles);
  const { pairs, mismatches } = sharedBorderMismatches(files);
  assert.deepEqual(mismatches, []);
  assert.ok(pairs >= 40 + 1 + 8, `${pairs} pairs`);
  assert.deepEqual(coverageProblems(files), []);
  const cells = files.filter((f) => f.name.endsWith(".l2"));
  const { worstBeyondSlackInside } = verticalError(cells, vertex, 1, WATER);
  assert.ok(worstBeyondSlackInside <= level2.vertical_tolerance_m + 0.00005, `level 2 worst ${worstBeyondSlackInside}`);
  // The two parts of one group: each covers its own cell, and they share the line between them.
  const split = read(parts);
  assert.equal(split.length, 2);
  assert.deepEqual(sharedBorderMismatches(split).mismatches, []);
  assert.deepEqual(coverageProblems(split), []);
});

// A steep shore meeting a quarter line at a slant (docs/SHAPES.md, Shared
// borders): the place's outline crosses the line between two quarters 2.9 mm
// south of where a partition cell's diagonal does, at 1 in 5.35. The
// partition's snap rounding gave the sub-millimetre sliver between the
// outline and the line to the sea outside on one side and to the land on
// the other, so the two quarters shared the stretch's ends but one had it
// at the water and the other on the land 4 m above: an open crack, at
// levels 0, 1 and 2. A skirt a few millimetres long closes it now
// (slice.mjs, withSeaOutside). The whole ground of each level, read as one
// surface, has no open edge.
test("where the place's outline meets a quarter line at a slant, the ground stays closed at every level", () => {
  const water = -1.08;
  const shore = canonicalMultiPolygon([[[[33.766, -3.217], [100, -3.217], [100, 80], [49.326, 80], [42.321, 42.536]]]], { round: true });
  const steep = { vertexElevation: (i, j) => (pointInMultiPolygon([i, j], shore) ? 2.9 + 0.01 * j : -3) };
  const line = 40431;
  const checks = [groundCheck(), groundCheck(), groundCheck()];
  buildQuarters({
    quarters: [{ name: "w", rect: [0, 0, line, 64000] }, { name: "e", rect: [line, 0, 80000, 64000] }], clip: shore, gridM: 1, surface: steep, water, sea: [], roads: [], areas: [],
    groups: [[0, 0, line, 64000], [line, 0, 80000, 64000]].map((rect, unit) => ({ name: `g${unit}`, rect, levels: [{ level: 2, vertical_tolerance_m: 0.4, outline_tolerance_m: 1.5 }], members: [{ unit, label: "full" }] })),
    onQuarter: (k, levels) => levels.forEach((built, l) => checks[l].add(built)),
    onGroup: (k, [built]) => checks[2].add({ ...built.parts.full, bounds: built.bounds }),
  });
  for (const [level, check] of checks.entries()) {
    const result = check.result();
    assert.equal(result.open_edges, 0, `level ${level}: ${JSON.stringify(result.examples.open.slice(0, 4))}`);
    assert.equal(result.same_way_edges, 0, `level ${level}: ${JSON.stringify(result.examples.same_way.slice(0, 4))}`);
    assert.ok(result.built_steps > 0 && result.triangles > 100, `level ${level}: ${result.triangles} triangles, ${result.built_steps} steps built`);
  }
});

// The place's outline along quarter lines (a place grown by a whole cell
// of sea, 2026-11-21: its east and north edges on cell lines, the cells
// beyond them built). Four quarters round a corner of the outline on
// quarter lines; each quarter also meshed alone at level 2. The rule:
// along every shared tile border both tiles have the same points at the
// same heights, and where the heights differ (the shore, from the land
// down to the water) a face joins them; each triangle is the place's or
// the sea outside's as the outline says. Cases: the place in the
// south-west quarter (its outer ring's corner), or everywhere but there
// (a hole's corner: the place on the lines' other side), or along part of
// the line and then off it at a slant back into its own side, or two
// polygons of the place meeting along the line (the place on both sides,
// not unioned); the lines on the
// partition's grid and off it; land or sea inside the place; with a water
// level and without (no sea outside: the ground runs on).
const onLines = [];
for (const shape of ["outer", "hole", "partial", "twin"]) {
  for (const [x, y] of [[40000, 32000], [40431, 32517]]) {
    for (const [water, inside] of [[-1.08, "land"], [-1.08, "sea"], [null, "land"]]) onLines.push({ shape, x, y, water, inside });
  }
}
for (const { shape, x, y, water, inside } of onLines) {
  test(`the place's outline along quarter lines (${shape} ring, ${x}, ${y} mm; ${inside} inside, water level ${water}): the ground is closed, its owners as the outline says, at every level`, () => {
    const [X, Y] = [x / 1000, y / 1000];
    const place = canonicalMultiPolygon({
      outer: [[[[-5, -5], [X, -5], [X, Y], [-5, Y]]]],
      hole: [[[[-5, -5], [85, -5], [85, 69], [-5, 69]], [[X - 20, Y - 15], [X, Y - 15], [X, Y], [X - 20, Y]]]],
      partial: [[[[-5, -5], [X, -5], [X, Y - 10], [X - 8, Y + 6], [-5, Y + 6]]]],
      twin: [[[[-5, -5], [X, -5], [X, Y], [-5, Y]]], [[[X, -5], [X + 12, -5], [X + 12, Y], [X, Y]]]],
    }[shape], { round: true });
    const roll = (i, j) => 0.3 * Math.sin(i / 5) * Math.cos(j / 4);
    const ground = { vertexElevation: (i, j) => round3((inside === "sea" ? -3 + 0.01 * i + 0.005 * j : 2.9 + 0.01 * j + 0.003 * i) + roll(i, j)) };
    const sea = water == null ? [] : [...levelSea(ground, place, 1, water, 2, FAR_LEVELS[0], 128).bands].flatMap((band) => band.parts.flat());
    const rects = [[0, 0, x, y], [x, 0, 80000, y], [0, y, x, 64000], [x, y, 80000, 64000]];
    const checks = [groundCheck(), groundCheck(), groundCheck()];
    const tiles = [[], [], []];
    buildQuarters({
      quarters: rects.map((rect, k) => ({ name: `q${k}`, rect })), clip: place, gridM: 1, surface: ground, water, sea, roads: [], areas: [],
      groups: rects.map((rect, unit) => ({ name: `g${unit}`, rect, levels: [{ level: 2, vertical_tolerance_m: 0.4, outline_tolerance_m: 1.5 }], members: [{ unit, label: "full" }] })),
      onQuarter: (k, levels) => levels.forEach((built, l) => tiles[l].push(built)),
      onGroup: (k, [built]) => tiles[2].push({ ...built.parts.full, bounds: built.bounds }),
    });
    for (const [level, list] of tiles.entries()) {
      assert.equal(list.length, 4, `level ${level}: ${list.length} tiles`);
      list.forEach((tile) => checks[level].add(tile));
      const result = checks[level].result();
      const where = `level ${level}: ${JSON.stringify({ open: result.examples.open.slice(0, 3), t: result.examples.t_junctions.slice(0, 3), steps: result.examples.open_steps.slice(0, 3) })}`;
      assert.equal(result.open_edges, 0, where);
      assert.equal(result.t_junctions, 0, where);
      assert.equal(result.open_steps, 0, where);
      assert.equal(result.same_way_edges, 0, where);
      assert.equal(result.over_shared_edges, 0, where);
      assert.equal(result.flipped_triangles, 0, where);
      assert.ok(Math.abs(result.area_difference_m2) < 1e-6 * result.tiles, where);
      assert.ok(result.triangles > 20 && list.every((tile) => tile.triangles.length > 0), `level ${level}: ${result.triangles} triangles`);
      // Land inside with a water level: the shore is a face down the lines.
      if (water != null && inside === "land") assert.ok(result.built_steps > 0, `level ${level}: no step built`);
      if (water != null && inside === "sea") assert.ok(list[0].triangles.some((t) => t.key === "sea"), `level ${level}: no water inside the place`);
      for (const tile of list) {
        for (const t of tile.triangles) {
          if (t.key === "skirt") continue;
          const c = t.corners.map((v) => tile.vertices[v].point).reduce((s, p) => [s[0] + p[0] / 3000, s[1] + p[1] / 3000], [0, 0]);
          if (water != null) assert.equal(t.key === "sea:outside", !pointInMultiPolygon(c, place), `level ${level}: ${t.key} at ${c}`);
          else assert.notEqual(t.key, "sea:outside");
        }
      }
    }
  });
}

// The shore where the land along the outline crosses the water level (a
// review's probe, 2026-11-23): the land's edge runs from below the water
// to above it, so its skirt down to the water (up to it, at the low end)
// had its top edge cross its foot, two triangles folded onto each other,
// a bowtie; the whole-ground check saw nothing, since upright triangles
// are neither turned over nor area. Cases: the outline inside a tile, on
// the quarter line (the skirt across the side, the sea in the neighbour),
// at a slant across the line. Every level: the ground closed, nothing
// folded, and no skirt triangle reaches both above and below the water.
for (const [name, ring] of [
  ["inside a tile", [[-5, -5], [60.3, -5], [60.3, 69], [-5, 69]]],
  ["on the quarter line", [[-5, -5], [40, -5], [40, 69], [-5, 69]]],
  ["at a slant across the quarter line", [[-5, -5], [50, -5], [62, 69], [-5, 69]]],
]) {
  test(`the land along the outline crossing the water level (${name}): its skirt is split where it crosses, nothing folded, at every level`, () => {
    const water = -1.08;
    const place = canonicalMultiPolygon([[ring]], { round: true });
    // From 3 m below the water level in the south to 3 m above in the north.
    const ground = { vertexElevation: (i, j) => round3(-3 + 0.09 * j + 0.2 * Math.sin(i / 3)) };
    const rects = [[0, 0, 40000, 64000], [40000, 0, 80000, 64000]];
    const tiles = [[], [], []];
    buildQuarters({
      quarters: rects.map((rect, k) => ({ name: `q${k}`, rect })), clip: place, gridM: 1, surface: ground, water, sea: [], roads: [], areas: [],
      groups: rects.map((rect, unit) => ({ name: `g${unit}`, rect, levels: [{ level: 2, vertical_tolerance_m: 0.4, outline_tolerance_m: 1.5 }], members: [{ unit, label: "full" }] })),
      onQuarter: (k, levels) => levels.forEach((built, l) => tiles[l].push(built)),
      onGroup: (k, [built]) => tiles[2].push({ ...built.parts.full, bounds: built.bounds }),
    });
    for (const [level, list] of tiles.entries()) {
      const check = groundCheck();
      list.forEach((tile) => check.add(tile));
      const { all_steps: steps, ...result } = check.result();
      assert.deepEqual(groundCheckFailures(result), [], `level ${level}: ${JSON.stringify(result.examples)}`);
      assert.ok(result.built_steps > 0, `level ${level}: no step built`);
      for (const tile of list) {
        for (const t of tile.triangles.filter((t) => t.key === "skirt")) {
          const heights = t.corners.map((v) => tile.vertices[v].height);
          assert.ok(!(heights.some((h) => h > water) && heights.some((h) => h < water)), `level ${level}, ${tile.name ?? "cell"}: a skirt triangle from ${Math.min(...heights)} to ${Math.max(...heights)} m at ${t.corners.map((v) => tile.vertices[v].point.map((c) => c / 1000))}`);
        }
      }
    }
  });
}

// A coarse survey grid (terrain_grid_m 16) with a water level (a review's
// probe, 2026-11-23): land by the outline reads the survey triangle it
// lies in, whose corner can be 14.5 m beyond the outline; a fixed 10 m
// margin did not read it, and the tile stored the missing height as 0 m,
// saying nothing. Now the margin follows the grid, so the up-front check
// refuses it; and a height that is not a number is refused where a tile
// would store it, naming the level, the tile and the spot.
test("a coarse survey grid with a water level: no data beyond the old 10 m margin is land the up-front check refuses; a tile never stores a missing height", () => {
  const G = 16;
  const clip = canonicalMultiPolygon([[[[-40, -40], [33.5, -40], [33.5, 100], [-40, 100]]]], { round: true });
  // No data from x 48 m east (vertex column 3), 14.5 m beyond the outline.
  const surface = { vertexElevation: (i, j) => (i * G >= 40 ? null : 5 + 0.01 * i + 0.001 * j) };
  const cells = [{ code: "C", rect: [-64, -64, 128, 128] }];
  const gaps = surveyGaps({ surface, gridM: G, cells, clip, water: 0, projection: { toLonLat: (p) => p }, outlineShiftM: 4 });
  assert.ok(gaps.land.length === 1 && gaps.land[0].at[0] === 48, JSON.stringify(gaps));
  assert.ok(gaps.marginM >= 14.5 + 1e-9, `${gaps.marginM}`);
  // Past the check (as a place it missed would be): the tile refuses to draw it (tile-meshes.mjs tileStage).
  const out = [];
  buildQuarters({ quarters: [{ name: "q", rect: [0, 0, 64000, 64000] }], clip, gridM: G, surface, water: 0, sea: [], roads: [], areas: [], levels: [LEVELS[0]], onQuarter: (k, [built]) => out.push(built) });
  const tile = { ...out[0], palette: [...new Set(out[0].triangles.map((t) => t.key))].map((key) => ({ key, material: "terrain" })), buildings: [], barriers: [] };
  assert.throws(() => tileStage({ ...tile, pieces: [], decks: [], objects: [] }, { level: 0, rect: [0, 0, 64000, 64000], skirt_m: 0.55, name: "q" }), /q: the ground's height at plan 3[23](\.\d+)?, -?[\d.]+ m is not a number/u);
});

// No data outside the outline, with a water level, is the sea's (drawn as
// sea, counted per cell: survey-gaps.mjs): a vertex only the sea outside
// uses is at the water, so no height that is not a number is left in the
// tile (before, such vertices stayed beside their copies at the water and
// were stored as 0 m).
test("no data outside the outline with a water level: the sea outside at the water, every height the tile stores a number", () => {
  const clip = canonicalMultiPolygon([[[[-40, -40], [20, -40], [20, 100], [-40, 100]]]], { round: true });
  const surface = { vertexElevation: (i, j) => (i >= 50 ? null : 0.5 + 0.01 * i + 0.002 * j) };
  const out = [];
  buildQuarters({ quarters: [{ name: "q", rect: [0, 0, 64000, 64000] }], clip, gridM: 1, surface, water: 0, sea: [], roads: [], areas: [], levels: LEVELS, onQuarter: (k, built) => out.push(...built) });
  for (const tile of out) {
    assert.deepEqual(tile.vertices.filter((v) => !Number.isFinite(v.height)).map((v) => v.point), [], `level ${tile.level}`);
    for (const t of tile.triangles.filter((t) => t.key === "sea:outside")) assert.ok(t.corners.every((v) => tile.vertices[v].height === 0));
    tileStage({ ...tile, palette: [...new Set(tile.triangles.map((t) => t.key))].map((key) => ({ key, material: "terrain" })), buildings: [], barriers: [], pieces: [], decks: [], objects: [] }, { level: tile.level, rect: [0, 0, 64000, 64000], skirt_m: 0.55, name: tile.name });
  }
});

// Land a hair from the water level (a review's probes, 2026-11-23). A
// height within a tenth of a millimetre of the water stores as the water
// (slice-files.mjs HEIGHT_UNITS), so it and the sea's copy of it at the
// water were one vertex: an edge of more than two triangles. And a shore
// edge whose crossing of the water level rounds onto an end was not split:
// its skirt folded. Now such a height is the water's, and such an end is
// put at the water. A beach (a wiggly outline where a gentle survey runs
// through the water level; the seeds that failed among 60) and a cliff
// (one row of the survey a hair above the water, the rows beside it 4 m
// below, the outline across them): the ground closed at every level.
const seeded = (seed) => (i, j, s = seed) => {
  let h = (i * 374761393 + j * 668265263 + s * 2147483647) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
};
const LEVELS_0_1 = [{ level: 0, vertical_tolerance_m: 0.03, outline_tolerance_m: 0, skirt_m: 0 }, { level: 1, vertical_tolerance_m: 0.15, outline_tolerance_m: 0.5, skirt_m: 0.55 }];
const nearWaterTiles = (ring, survey, water) => {
  const rects = [[0, 0, 40000, 64000], [40000, 0, 80000, 64000]];
  const tiles = [[], [], []];
  buildQuarters({
    quarters: rects.map((rect, k) => ({ name: `q${k}`, rect })), clip: canonicalMultiPolygon([[ring]], { round: true }), gridM: 1, surface: { vertexElevation: survey }, water, sea: [], roads: [], areas: [], levels: LEVELS_0_1,
    groups: rects.map((rect, unit) => ({ name: `g${unit}`, rect, levels: [{ level: 2, vertical_tolerance_m: 0.4, outline_tolerance_m: 1.5 }], members: [{ unit, label: "full" }] })),
    onQuarter: (k, levels) => levels.forEach((built, l) => tiles[l].push(built)),
    onGroup: (k, [built]) => tiles[2].push({ ...built.parts.full, name: built.name, bounds: built.bounds }),
  });
  return tiles;
};
const assertClosed = (tiles, label) => {
  for (const [level, list] of tiles.entries()) {
    const check = groundCheck();
    list.forEach((tile) => check.add(tile));
    const { all_steps: steps, ...result } = check.result();
    assert.deepEqual(groundCheckFailures(result), [], `${label}, level ${level}: ${JSON.stringify(result.examples)}`);
  }
};
for (const seed of [4, 11, 29, 34, 37]) {
  test(`a beach a hair from the water level (seed ${seed}): the ground closed at every level`, () => {
    const water = -1.08;
    const hash = seeded(seed);
    const ring = [[-5, -5]];
    for (let y = -5; y <= 69; y += 0.7) ring.push([round3(40 + 6 * Math.sin(y / 9 + seed) + 1.5 * Math.sin(y / 2.1 * seed) + 0.4 * (hash(Math.round(y * 10), 0) - 0.5)), round3(y)]);
    ring.push([-5, 69]);
    const survey = (i, j) => round3(water + 0.08 * (40 - i) + 0.1 * (hash(i, j) - 0.5) + 0.15 * Math.sin(j / 3.7 + seed));
    assertClosed(nearWaterTiles(ring, survey, water), `seed ${seed}`);
  });
}
for (const hair of [0.00004, 0.0002, 0.001]) {
  test(`a cliff's row ${hair * 1000} mm over the water level, the outline across it: the ground closed, the row's point on the outline at the water`, () => {
    const water = -1.08;
    const tiles = nearWaterTiles([[-5, -5], [40.5, -5], [40.5, 69], [-5, 69]], (i, j) => (j === 30 ? water + hair : water - 4), water);
    assertClosed(tiles, `${hair} m`);
    for (const [level, list] of tiles.entries()) {
      const at = list.flatMap((tile) => tile.vertices).filter(({ point }) => point[0] === 40500 && point[1] === 30000);
      assert.ok(at.length > 0 && at.every((v) => v.height === water), `level ${level}: ${at.map((v) => v.height)}`);
    }
  });
}

// The same near the line between two quarters, where both must decide
// alike from what they share. The outline along the line, the survey along
// it crossing the water a hair from a point the shared border keeps (a kink
// in the survey): that point is at the water in both quarters (the shared
// borders put it there). Where the outline crosses the line, a land height
// within half the borders' tolerance (1.5 cm) of the water: at the water
// in both (sharedBorders decides it for both; a review's proposal,
// 2026-11-23, before which 0.3 mm was refused). Further from it, on a
// survey so steep that a crossing in one quarter's own shore edge still
// rounds onto that point, it cannot be decided alike (the other quarter
// meshes its own edge from it): refused, naming the level and the tile.
test("near the water on a quarter line: both quarters put a point at the water alike, or the build refuses naming it", () => {
  const water = -1.08;
  const along = [[-5, -5], [40, -5], [40, 69], [-5, 69]];
  const slant = [[-5, -5], [45, -5], [35, 69], [-5, 69]];
  const atWaterInBoth = (tiles, label) => {
    assertClosed(tiles, label);
    for (const [level, list] of tiles.slice(0, 2).entries()) {
      for (const tile of list) {
        const at = tile.vertices.filter(({ point }) => point[0] === 40000 && point[1] === 32000);
        assert.ok(at.length > 0 && at.every((v) => v.height === water), `${label}, level ${level}, ${tile.name}: ${at.map((v) => v.height)}`);
      }
    }
  };
  for (const above of [0.00005, 0.0003]) {
    atWaterInBoth(nearWaterTiles(along, (i, j) => water + above + (j >= 32 ? -4 * (j - 32) : 0.5 * (32 - j)) + 0.01 * (i - 40), water), `along, ${above} m`);
  }
  const across = (above, slope = 4) => (i, j) => water + above - slope * (j - 32);
  for (const above of [0.00005, 0.0003, 0.01]) atWaterInBoth(nearWaterTiles(slant, across(above), water), `across, ${above} m`);
  // The refusal names the level and the tile, as every meshing error does:
  // from a quarter (levels 0 and 1) and from a group (level 2 alone).
  const refusal = (where) => new RegExp(`^Error: ${where}: the shore's edge from 40,32 to [\\d.]+,[\\d.]+ m crosses the water level within a millimetre of its end at 40,32 m, on the tile's side`, "u");
  const steep = across(0.02, 60);
  assert.throws(() => nearWaterTiles(slant, steep, water), refusal("tile q[01]: level 0"));
  const rects = [[0, 0, 40000, 64000], [40000, 0, 80000, 64000]];
  assert.throws(() => buildQuarters({
    quarters: rects.map((rect, k) => ({ name: `q${k}`, rect })), clip: canonicalMultiPolygon([[slant]], { round: true }), gridM: 1, surface: { vertexElevation: steep }, water, sea: [], roads: [], areas: [], levels: [],
    groups: rects.map((rect, unit) => ({ name: `g${unit}`, rect, levels: [{ level: 2, vertical_tolerance_m: 0.4, outline_tolerance_m: 1.5 }], members: [{ unit, label: "full" }] })),
  }), refusal("tile g[01]: level 2"));
});

// A shape that touches a quarter line at one point, from one side only (the
// partition can leave one so: a sliver's tip snapped onto the line; a
// far-shore test's level-3 tiles, 2026-11-21, a tip of land 4 mm along a
// stretch of sea). The quarter it lies in ends its border's chains at the
// tip and keeps it; the owner beside the line is the same on both sides of
// the tip, so the shared borders took it for no junction and the
// neighbour, simplifying the stretch, drew it as one edge: a T-junction,
// with a step in height where the survey bends there. Both quarters keep
// it now, at every level. Cases: the line on the partition's grid and off
// it, a plane and a rolling survey.
for (const [x, roll] of [[40000, 0], [40000, 0.3], [40431, 0], [40431, 0.3]]) {
  test(`a shape touching a quarter line at one point (${x} mm, roll ${roll} m): both quarters have the point, the ground closed at every level`, () => {
    const place = canonicalMultiPolygon([[[[-5, -5], [85, -5], [85, 69], [-5, 69]]]], { round: true });
    const ground = { vertexElevation: (i, j) => round3(2.9 + 0.01 * j + 0.003 * i + roll * Math.sin(i / 5) * Math.cos(j / 4)) };
    const tipY = 25.123;
    const tip = canonicalMultiPolygon([[[[x / 1000 - 10, tipY - 6], [x / 1000, tipY], [x / 1000 - 10, tipY + 6]]]], { round: true });
    const rects = [[0, 0, x, 64000], [x, 0, 80000, 64000]];
    const tiles = [[], [], []];
    buildQuarters({
      quarters: rects.map((rect, k) => ({ name: `q${k}`, rect })), clip: place, gridM: 1, surface: ground, water: null, sea: [], roads: [], areas: [{ feature: { source_key: "a1" }, shape: tip }],
      groups: rects.map((rect, unit) => ({ name: `g${unit}`, rect, levels: [{ level: 2, vertical_tolerance_m: 0.4, outline_tolerance_m: 1.5 }], members: [{ unit, label: "full" }] })),
      onQuarter: (k, levels) => levels.forEach((built, l) => tiles[l].push(built)),
      onGroup: (k, [built]) => tiles[2].push({ ...built.parts.full, bounds: built.bounds }),
    });
    const at = [x, Math.round(tipY * 1000)];
    for (const [level, list] of tiles.entries()) {
      assert.equal(list.length, 2, `level ${level}: ${list.length} tiles`);
      const check = groundCheck();
      list.forEach((tile) => check.add(tile));
      const result = check.result();
      const where = `level ${level}: ${JSON.stringify({ open: result.examples.open.slice(0, 3), t: result.examples.t_junctions.slice(0, 3) })}`;
      assert.equal(result.t_junctions, 0, where);
      assert.equal(result.open_edges, 0, where);
      assert.equal(result.open_steps, 0, where);
      assert.ok(result.triangles >= 10, `level ${level}: ${result.triangles} triangles`);
      assert.ok(list[0].triangles.some((t) => t.key === "area:a1"), `level ${level}: the shape is not drawn`);
      // The tip: a vertex of the quarter it lies in, and of its neighbour.
      for (const tile of list) assert.ok(tile.vertices.some(({ point }) => point[0] === at[0] && point[1] === at[1]), `level ${level}: ${tile.name} has no vertex at the tip`);
    }
  });
}

// The same two defects in a coarse level's blocks (build-slice.mjs, levels
// 3 and 4: groups of 2 x 2 units, borders simplified by the level's own
// tolerance): the place's outline along the line between two blocks or
// inside one (land inside, a water level), and a shape touching the line
// between two blocks at one point, the blocks read as one surface (as the
// build's whole-ground check reads levels 3 and 4).
const coarse = { level: 3, vertical_tolerance_m: 0.8, outline_tolerance_m: 4 };
const blockCases = [];
for (const [xs, ys] of [[[0, 20000, 40000, 60000, 80000], [0, 32000, 64000]], [[0, 20431, 40431, 60431, 80000], [0, 32517, 64000]]]) {
  for (const line of [2, 1]) blockCases.push({ xs, ys, kind: "outline", line, water: -1.08 });
  blockCases.push({ xs, ys, kind: "touch", line: 2, water: null });
}
for (const { xs, ys, kind, line, water } of blockCases) {
  test(`blocks of 2 x 2 units at a coarse level: ${kind === "outline" ? `the outline along x = ${xs[line]} mm, ${line === 2 ? "between blocks" : "inside a block"}` : `a shape touching x = ${xs[line]} mm, between blocks, at one point`}: the ground closed`, () => {
    const X = xs[line] / 1000;
    const place = canonicalMultiPolygon(kind === "outline" ? [[[[-5, -5], [X, -5], [X, 69], [-5, 69]]]] : [[[[-5, -5], [85, -5], [85, 69], [-5, 69]]]], { round: true });
    const ground = { vertexElevation: (i, j) => round3(2.9 + 0.01 * j + 0.003 * i + 0.3 * Math.sin(i / 5) * Math.cos(j / 4)) };
    const areas = kind === "touch" ? [{ feature: { source_key: "a1" }, shape: canonicalMultiPolygon([[[[X - 10, 19.123], [X, 25.123], [X - 10, 31.123]]]], { round: true }) }] : [];
    const units = [];
    for (let j = 0; j + 1 < ys.length; j += 1) for (let i = 0; i + 1 < xs.length; i += 1) units.push({ name: `u${i}${j}`, rect: [xs[i], ys[j], xs[i + 1], ys[j + 1]] });
    const blocks = [[0, 1, 4, 5], [2, 3, 6, 7]].map((members, b) => ({ name: `b${b}`, rect: [xs[2 * b], ys[0], xs[2 * b + 2], ys[2]], levels: [coarse], members: members.map((unit) => ({ unit, label: "full" })) }));
    const tiles = [];
    buildQuarters({
      quarters: units, clip: place, gridM: 1, surface: ground, water, sea: [], roads: [], areas, levels: [], borderVerticalM: coarse.vertical_tolerance_m, groups: blocks,
      onGroup: (k, [built]) => tiles.push({ ...built.parts.full, bounds: built.bounds }),
    });
    assert.equal(tiles.length, 2);
    const check = groundCheck();
    tiles.forEach((tile) => check.add(tile));
    const result = check.result();
    const where = JSON.stringify({ open: result.examples.open.slice(0, 3), t: result.examples.t_junctions.slice(0, 3), steps: result.examples.open_steps.slice(0, 3), same: result.examples.same_way.slice(0, 3) });
    for (const field of ["open_edges", "t_junctions", "open_steps", "same_way_edges", "over_shared_edges", "flipped_triangles"]) assert.equal(result[field], 0, `${field}: ${where}`);
    assert.ok(Math.abs(result.area_difference_m2) < 1e-6 * result.tiles, where);
    assert.ok(tiles.every((tile) => tile.triangles.length > 0), "a block drew nothing");
    if (kind === "outline") {
      assert.ok(result.built_steps > 0, "no skirt down the shore");
      for (const tile of tiles) {
        for (const t of tile.triangles) {
          if (t.key === "skirt") continue;
          const c = t.corners.map((v) => tile.vertices[v].point).reduce((sum, p) => [sum[0] + p[0] / 3000, sum[1] + p[1] / 3000], [0, 0]);
          assert.equal(t.key === "sea:outside", !pointInMultiPolygon(c, place), `${t.key} at ${c}`);
        }
      }
    } else {
      assert.ok(tiles[0].triangles.some((t) => t.key === "area:a1"), "the shape is not drawn");
      for (const tile of tiles) assert.ok(tile.vertices.some(({ point }) => point[0] === xs[line] && point[1] === 25123), `${tile.name ?? "a block"} has no vertex at the tip`);
    }
  });
}

// A group with a pad cell over no data, in a place without a water level
// (build-slice.mjs, levels 3 and 4: an x4 block reaches cells the raster
// need not cover). The pad's heights are missing, its triangles' errors
// NaN; it is meshed and dropped, and its NaN must not reach the worst of
// the part that is written. Before, build-slice.mjs took the group's
// worst for each part and stopped on round3(NaN) in writeTile.
test("a group's pad cell over no data, without a water level: the full part's worst is its own, finite", () => {
  const line = 40000;
  const inland = { vertexElevation: (i, j) => (i <= 42 ? round3(10 + 0.05 * i + 0.02 * j + 0.3 * Math.sin(i / 5) * Math.cos(j / 4)) : null) };
  const box = canonicalMultiPolygon([[[[0, 0], [80, 0], [80, 64], [0, 64]]]], { round: true });
  let built = null;
  buildQuarters({
    quarters: [{ name: "full", rect: [0, 0, line, 64000] }, { name: "pad", rect: [line, 0, 80000, 64000] }], clip: box, gridM: 1, surface: inland, water: null, sea: [], roads: [], areas: [],
    levels: [],
    groups: [{ name: "block", rect: [0, 0, 80000, 64000], levels: [{ level: 4, vertical_tolerance_m: 1.2, outline_tolerance_m: 4 }], members: [{ unit: 0, label: "full" }, { unit: 1, label: "pad" }] }],
    onGroup: (k, [level]) => { built = level; },
  });
  assert.ok(Number.isNaN(built.worst), `the group's worst over the pad too: ${built.worst}`);
  assert.ok(Number.isFinite(built.parts.full.worst) && built.parts.full.worst <= 1, `the full part's worst ${built.parts.full.worst}`);
  assert.ok(built.parts.full.triangles.length > 0 && built.parts.full.vertices.every((v) => Number.isFinite(v.height)));
});

// The same group with two winding roads running on from the full cell
// across the pad over no data (a second test place's x2 block, 2026-11-18,
// inland, its raster covering its chunks only, its streets running on into
// the pad cells). Simplified and repaired with no survey under them, the
// pad's boundaries had no worst vertex to put back, and the build stopped
// ("has no survey to refine it by"); now the span's middle vertex is put
// back. The full part is as finite and within its tolerance as without
// the roads.
test("a group's pad cell over no data with roads across it: the boundaries there are repaired, the full part finite", () => {
  const line = 40000;
  const inland = { vertexElevation: (i, j) => (i <= 42 ? round3(10 + 0.05 * i + 0.02 * j + 0.3 * Math.sin(i / 5) * Math.cos(j / 4)) : null) };
  const box = canonicalMultiPolygon([[[[0, 0], [80, 0], [80, 64], [0, 64]]]], { round: true });
  const wind = (y, phase) => Array.from({ length: 49 }, (_, k) => [5 + 1.5 * k, y + 6 * Math.sin((5 + 1.5 * k) / 2.1 + phase)]);
  const winding = [road("w1", "vehicle", 4, wind(32, 0)), road("w2", "pedestrian", 2, wind(40, 1))];
  let built = null;
  buildQuarters({
    quarters: [{ name: "full", rect: [0, 0, line, 64000] }, { name: "pad", rect: [line, 0, 80000, 64000] }], clip: box, gridM: 1, surface: inland, water: null, sea: [], roads: winding, areas: [],
    levels: [],
    groups: [{ name: "block", rect: [0, 0, 80000, 64000], levels: [{ level: 4, vertical_tolerance_m: 1.2, outline_tolerance_m: 4 }], members: [{ unit: 0, label: "full" }, { unit: 1, label: "pad" }] }],
    onGroup: (k, [level]) => { built = level; },
  });
  assert.ok(Number.isNaN(built.worst), `the group's worst over the pad too: ${built.worst}`);
  assert.ok(Number.isFinite(built.parts.full.worst) && built.parts.full.worst <= 1.2, `the full part's worst ${built.parts.full.worst}`);
  assert.ok(built.parts.full.triangles.length > 0 && built.parts.full.vertices.every((v) => Number.isFinite(v.height)));
});

// The other side of that rule: a cell of the place itself (label "full")
// over no data, the same roads across it. Its ground is written, so a span
// with no survey under it is not quietly kept: the mesher still fails,
// naming the place (an inland place's raster must cover its own cells).
test("a group's own cell over no data, roads across it: the mesher still fails there", () => {
  const line = 40000;
  const inland = { vertexElevation: (i, j) => (i <= 42 ? round3(10 + 0.05 * i + 0.02 * j + 0.3 * Math.sin(i / 5) * Math.cos(j / 4)) : null) };
  const box = canonicalMultiPolygon([[[[0, 0], [80, 0], [80, 64], [0, 64]]]], { round: true });
  const wind = (y, phase) => Array.from({ length: 49 }, (_, k) => [5 + 1.5 * k, y + 6 * Math.sin((5 + 1.5 * k) / 2.1 + phase)]);
  const winding = [road("w1", "vehicle", 4, wind(32, 0)), road("w2", "pedestrian", 2, wind(40, 1))];
  assert.throws(() => buildQuarters({
    quarters: [{ name: "full", rect: [0, 0, line, 64000] }, { name: "east", rect: [line, 0, 80000, 64000] }], clip: box, gridM: 1, surface: inland, water: null, sea: [], roads: winding, areas: [],
    levels: [],
    groups: [{ name: "block", rect: [0, 0, 80000, 64000], levels: [{ level: 4, vertical_tolerance_m: 1.2, outline_tolerance_m: 4 }], members: [{ unit: 0, label: "full" }, { unit: 1, label: "full" }] }],
    onGroup: () => {},
  }), /has no survey to refine it by/u);
});

// A quarter all of it sea, inside the outline and over data, builds as
// water at every level. (Land inside the outline with no data never reaches
// buildQuarters: the build refuses it up front, tests/survey-gaps.test.mjs.)
test("a quarter all of it sea, inside the outline and over data, builds as water at every level", () => {
  const box = canonicalMultiPolygon([[[[0, 0], [80, 0], [80, 64], [0, 64]]]], { round: true });
  const whole = (i, j) => (i >= -12 ? -1 : null);
  const sea = [...levelSea({ vertexElevation: whole }, box, 1, WATER, 2, FAR_LEVELS[0], 128).bands].flatMap((band) => band.parts.flat());
  const quarters = [{ name: "west", rect: [0, 0, 40000, 64000] }, { name: "east", rect: [40000, 0, 80000, 64000] }];
  const built = [];
  buildQuarters({ quarters, clip: box, gridM: 1, surface: { vertexElevation: whole }, water: WATER, sea, roads: [], areas: [], onQuarter: (k, levels) => built.push(...levels) });
  assert.equal(built.length, 4);
  for (const q of built) {
    assert.ok(Number.isFinite(q.worst), `${q.name} level ${q.level}: worst ${q.worst}`);
    assert.ok(q.triangles.length > 0 && q.triangles.every((t) => t.key === "sea" || t.key === "skirt"), `${q.name} level ${q.level}: ${[...new Set(q.triangles.map((t) => t.key))]}`);
  }
});

// Skirted borders on a steep cliff (tests/slice-checks.mjs skirtedBorders;
// a trial place's build, 2026-11-13: an x2 tile and its own cell
// 15.6 m apart on the line between two of its cells over the south cliff).
// A level-3 tile is never drawn beside its own cells (the loader draws one
// tile per place), and across the line between two of its cells its
// triangles run on: its few vertices that happen to lie on that line say
// nothing of its height there. A cell beside the tile, outside it, is
// compared, and fails beyond the skirt.
test("skirted borders on a steep cliff: a coarse tile is not compared with its own cells, a neighbour beyond its side is", () => {
  const cliff = (y) => (y < 40000 ? 0 : y > 60000 ? 30 : ((y - 40000) / 20000) * 30); // 30 m up over 20 m
  const tri = (corners) => ({ key: "terrain", mm: corners, h: corners.map(([, y]) => y / 200000 * 30) });
  // The x2 tile: four cells of 100 m, meshed coarsely (0 at its south side, 30 m at its north).
  // A vertex of it, H, happens to lie on the line between its cells, 50 m north of the cliff's foot.
  const [A, B, C, D, E, F, G, H] = [[0, 0], [100000, 0], [200000, 0], [0, 200000], [100000, 200000], [200000, 200000], [200000, 100000], [100000, 90000]];
  const x2 = { name: "x2.l3", tag: "l3", level: 3, bounds: [0, 0, 200000, 200000], triangles: [tri([A, B, H]), tri([A, H, D]), tri([H, E, D]), tri([B, C, G]), tri([B, G, H]), tri([H, G, F]), tri([H, F, E])],
    cells: [[0, 0, 100000, 100000], [100000, 0, 200000, 100000], [0, 100000, 100000, 200000], [100000, 100000, 200000, 200000]] };
  // A cell at level 2 along a line x = X, its heights h(y) every 5 m.
  const cell = (name, rect, X, h) => {
    const ys = Array.from({ length: 21 }, (_, k) => rect[1] + k * 5000);
    const middle = [(rect[0] + rect[2]) / 2, (rect[1] + rect[3]) / 2];
    return { name, tag: "l2", level: 2, bounds: rect, triangles: ys.slice(1).map((y, k) => ({ key: "terrain", mm: [[X, ys[k]], [X, y], middle], h: [h(ys[k]), h(y), 10] })) };
  };
  // Its own south-east cell, on the cliff along the line between its cells.
  const own = cell("own.l2", [100000, 0, 200000, 100000], 100000, cliff);
  // A neighbour east of it, along its east side: within the tolerances, 3 m
  // under the tile's border (a gap its skirt must close), and 3 m over it (a
  // step down to the coarser tile seen from the finer side: no gap).
  const near = cell("east.l2", [200000, 0, 300000, 100000], 200000, (y) => (y / 200000) * 30 - 0.7);
  const off = cell("east.l2", [200000, 0, 300000, 100000], 200000, (y) => (y / 200000) * 30 - 3);
  const over = cell("east.l2", [200000, 0, 300000, 100000], 200000, (y) => (y / 200000) * 30 + 3);
  const skirt = { 3: 1.2 };
  // Compared with its own cell there, the tile would read 21 m apart (its
  // vertices B and H on the line, read as a straight edge across the cliff).
  const passed = skirtedBorders([x2, own, near], skirt);
  assert.deepEqual(passed.problems, []);
  assert.deepEqual(passed.skirted["l3 with l2"], { stretches: 1, worst_apart_m: 0.7, worst_above_m: 0.7, skirt_m: 1.2, deepest_skirt_m: 1.2 });
  const failed = skirtedBorders([x2, own, off], skirt);
  assert.equal(failed.problems.length, 1);
  assert.match(failed.problems[0], /x2\.l3 lies 3\.000 m over east\.l2 at x 200000/u);
  const stepDown = skirtedBorders([x2, own, over], skirt);
  assert.deepEqual(stepDown.problems, []);
  assert.deepEqual(stepDown.skirted["l3 with l2"], { stretches: 1, worst_apart_m: 3, worst_above_m: 0, skirt_m: 1.2, deepest_skirt_m: 1.2 });
  // A tile's own skirt (its file's), deeper than the level's, is the one compared; deeper than the level's limit, it fails.
  assert.deepEqual(skirtedBorders([{ ...x2, skirt_m: 3.1 }, own, off], skirt).problems, []);
  const limited = skirtedBorders([{ ...x2, skirt_m: 3.1 }, own, off], skirt, { 3: 2.4 });
  assert.equal(limited.problems.length, 1);
  assert.match(limited.problems[0], /skirt 3\.1 m is deeper than its level's limit 2\.4 m/u);
});

// A context part (c4) is drawn beside its own block's finer tiles: the
// block's full cells are refined while its context cells stay at level 4,
// so the line between them is a border of both, compared like any other.
test("skirted borders: a context part is compared with its own block's finer tiles along the line between them", () => {
  // The x4 block: its west half context (the c4 part, flat at 0 along x = 200 m), its east half full.
  const ys = Array.from({ length: 9 }, (_, k) => k * 50000);
  const c4 = { name: "x4.c4", tag: "c4", level: 4, bounds: [0, 0, 400000, 400000], cells: [[0, 0, 200000, 400000]],
    triangles: ys.slice(1).map((y, k) => ({ key: "terrain", mm: [[200000, ys[k]], [200000, y], [100000, 200000]], h: [0, 0, 0] })) };
  // One of its own block's x2 tiles at level 3, inside the block, along that line.
  const x2 = (h) => ({ name: "x2.l3", tag: "l3", level: 3, bounds: [200000, 0, 400000, 200000], cells: [[200000, 0, 400000, 200000]],
    triangles: ys.slice(1, 5).map((y, k) => ({ key: "terrain", mm: [[200000, ys[k]], [200000, y], [300000, 100000]], h: [h, h, h] })) });
  const skirt = { 4: 2.4 };
  const passed = skirtedBorders([c4, x2(-1.5)], skirt);
  assert.deepEqual(passed.problems, []);
  assert.deepEqual(passed.skirted["c4 with l3"], { stretches: 1, worst_apart_m: 1.5, worst_above_m: 1.5, skirt_m: 2.4, deepest_skirt_m: 2.4 });
  const failed = skirtedBorders([c4, x2(-4)], skirt);
  assert.equal(failed.problems.length, 1);
  assert.match(failed.problems[0], /x4\.c4 lies 4\.000 m over x2\.l3 at x 200000/u);
});

test("a quarter or group meshed without its keep-off is refused, naming the tile (the writer's, tiles3d-write.mjs keepOffMm: no default)", () => {
  const flat = { vertexElevation: () => 5 };
  const box = canonicalMultiPolygon([[[[0, 0], [64, 0], [64, 64], [0, 64]]]]);
  assert.throws(() => buildQuartersOf({ quarters: [{ name: "q", rect: [0, 0, 64000, 64000] }], clip: box, gridM: 1, surface: flat, water: null, sea: [], roads: [], areas: [], levels: [LEVELS[0]] }), /tile q.*keepOff undefined: four whole millimetres/);
  assert.throws(() => buildQuartersOf({ quarters: [{ name: "q", rect: [0, 0, 64000, 64000] }], clip: box, gridM: 1, surface: flat, water: null, sea: [], roads: [], areas: [], levels: [], groups: [{ name: "g", rect: [0, 0, 64000, 64000], levels: [{ level: 2, vertical_tolerance_m: 0.4, outline_tolerance_m: 1.5 }], members: [{ unit: 0, label: "full" }] }] }), /tile g.*keepOff undefined: four whole millimetres/);
});

test("survey gaps visit overlapping margins once and still check land reaching into known sea", () => {
  const cells = [{code:"A", rect:[-40,0,0,20]}, {code:"B", rect:[0,0,40,20]}];
  const clip = [[[[-20,2],[-1,2],[-1,18],[-20,18]]]];
  const reads = new Set();
  const surface = { vertexElevation(i, j) {
    const key = i + "," + j;
    assert.ok(!reads.has(key), "duplicate survey visit " + key);
    reads.add(key);
    return j === 10 && [-50,0,9,10,41].includes(i) ? null : 1;
  }};
  const gaps = surveyGaps({surface, gridM:1, cells, clip, water:0, projection:{toLonLat:p=>p},
    outlineShiftM:0, knownSea:[cells[1].rect]});
  assert.deepEqual(gaps.land, [{code:"B", count:2, at:[0,10], lonLat:[0,10]}]);
  assert.deepEqual(gaps.outside, {A:1,B:1});
});

test("an offshore grid larger than a JS Set counts only the exposed margin", () => {
  const rect = [0,0,4096,4096];
  const gaps = surveyGaps({
    surface: {vertexElevation: () => null}, gridM: 1, cells: [{code:"A", rect}],
    clip: [[[[-100,-100],[-90,-100],[-90,-90],[-100,-90]]]], water: 0,
    projection: {toLonLat:p=>p}, outlineShiftM: 0, knownSea: [rect],
  });
  assert.deepEqual(gaps.land, []);
  assert.deepEqual(gaps.outside, {A: 4117 ** 2 - 4097 ** 2});
});

test("a fractional survey point exactly one margin from the coast still needs a height", () => {
  const rect = [-11,-1,-10.1,1];
  const gaps = surveyGaps({
    surface: {vertexElevation: (i,j) => i === -1 && j === 0 ? null : 1},
    gridM: 0.1, cells: [{code:"A", rect}], water: 0,
    clip: [[[[9.9,0],[10.9,0],[10.9,1],[9.9,1]]]],
    projection: {toLonLat:p=>p}, outlineShiftM: 0, knownSea: [rect],
  });
  assert.deepEqual(gaps.land.map(g => g.at), [[-0.1,0]]);
});

// A layer's overlapping polygons are joined as they are cut to a tile, and
// that can move an edge by a rounding step: every band of the partition's
// rows must cut a tile from the same polygons, or two bands place a point on
// the row between them differently.
test("a tile is cut from the same polygons in every band of rows, those beyond the band's rows too", () => {
  const side = 120_000, bandLine = 1016;
  const quarters = Array.from({ length: 10 }, (_, k) => ({ name: `strip/${k}`, rect: [0, k * side, side, (k + 1) * side] }));
  const outline = [[[[0, 0], [120, 0], [120, 1200], [0, 1200]]]];
  // Strips whose sides cross the band's line at half a millimetre, each with
  // another road over its far end.
  const strips = Array.from({ length: 10 }, (_, k) => {
    const [x, lean] = [round3(7 + 11 * k + 0.013 * k), 0.185];
    return [
      [[[x, bandLine - 20], [round3(x + 4), bandLine - 20], [round3(x + 4 + lean), bandLine + 20], [round3(x + lean), bandLine + 20]]],
      [[[round3(x - 1), bandLine + 14.4], [round3(x + 5), bandLine + 15.034], [round3(x + 5), bandLine + 35], [round3(x - 1), bandLine + 35]]],
    ];
  });
  const names = [];
  buildQuarters({
    quarters, clip: outline, gridM: 1, surface: { vertexElevation: () => 2 }, water: null, areas: [],
    roads: [{ road_class: "vehicle", width_m: 4, feature: { source_key: "w1" }, parts: [strips.flat()] }],
    onQuarter: (k) => names.push(quarters[k].name),
  });
  assert.deepEqual(names, quarters.map((q) => q.name));
});
