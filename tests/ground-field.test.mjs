// The graded ground (ground-field.mjs) meshed as the place's one surface
// (slice.mjs buildQuarters with the field as its survey, far-mesh.mjs
// verticalOf), the whole-ground check (ground-check.mjs) and the check read
// on the shipped ground (way-check.mjs measureShipped), on a synthetic
// cell: a rolling survey with a hump the roads cross, two vehicle roads
// meeting at a node, a third vehicle road the fit does not grade, a path,
// a building beside the road. Walls are not part of the field
// (docs/GRADING.md, Walls): gradedField takes none.

import assert from "node:assert/strict";
import { join } from "node:path";
import test from "node:test";

import { classify } from "../pipeline/lib/classify.mjs";
import { canonicalMultiPolygon, pointInMultiPolygon, ribbonParts } from "../pipeline/lib/geometry.mjs";
import { gradedField } from "../pipeline/lib/ground-field.mjs";
import { groundCheck, groundCheckFailures } from "../pipeline/lib/ground-check.mjs";
import { DEFAULT_LIMITS } from "../pipeline/lib/pavement-ways.mjs";
import { LEVELS, QUARTERS, buildCell, buildQuarters as buildQuartersOf, levelTolerances } from "../pipeline/lib/slice.mjs";
import { keepOffMm } from "../pipeline/lib/tiles3d-write.mjs";
import { MAX_MOVE_M, gradeGate, measureRibbon, measureShipped, movesOverLimit, outerSections } from "../pipeline/lib/way-check.mjs";
import { TriangleStore } from "../pipeline/lib/triangle-store.mjs";
import { gateGround } from "../pipeline/lib/gate-ground.mjs";
import { gradeGateByArea } from "../pipeline/lib/grade-gate-areas.mjs";
import { createProjection } from "../pipeline/lib/projection.mjs";
import { loadTerrainRaster } from "../pipeline/lib/terrain-raster.mjs";
import { createTerrainSurface } from "../pipeline/lib/terrain-surface.mjs";
import { workerPool } from "../pipeline/lib/worker-pool.mjs";
import { fitWays } from "../pipeline/lib/way-fit.mjs";
import { writeTerrain } from "./fixtures/synthetic/terrain.mjs";
import { temporaryDir } from "./helpers.mjs";
import { coverageProblems, planOfQuarter, sharedBorderMismatches, surveyAt, verticalError } from "./slice-checks.mjs";

// Made-up rectangles with no tile address: each quarter's and group's
// keep-off from its own lines (tiles3d-write.mjs keepOffMm), as the build
// gives each tile the writer's (build-slice.mjs keepOffOf).
const withOwnKeepOff = (tiles) => tiles.map((t) => ({ ...t, keepOff: keepOffMm(t.rect, t.rect) }));
const buildQuarters = (options) => buildQuartersOf({ ...options, quarters: withOwnKeepOff(options.quarters), groups: withOwnKeepOff(options.groups ?? []) });

const ROAD_M = 0.01;
const LAND_M = 0.03;
// How far the field may lie off the fit on the road (its 0.5 m grid's
// interpolation; 3.2 cm on the source project's place outside an unbuilt stretch).
const FIELD_M = 0.03;
// A survey on a 1 m grid, rolling, with two humps on w1 too sharp for the
// limits (the fit moves w1 by up to about a metre over them, so the brush
// reaches metres past its edges); inside a place with no water.
const hump = (i, j, x, y) => 2.4 * Math.exp(-((i - x) ** 2 + (j - y) ** 2) / 12);
const vertex = (i, j) => Math.round((5 + 0.03 * i + 0.8 * Math.sin(i / 7) * Math.cos(j / 9) + hump(i, j, 40, 70) + hump(i, j, 20, 69)) * 1000) / 1000;
const survey = ([x, y]) => surveyAt(vertex, 1, [x * 1000, y * 1000]);
const clip = canonicalMultiPolygon([[[[-60, -60], [200, -60], [200, 200], [-60, 200]]]], { round: true });
const cell = [3.3337, 5.7121, 133.9349, 141.2203];
const lines = { w1: [[-10, 70.3], [60.1, 70.6], [150, 72]], w2: [[60.1, 70.6], [64, 20], [70, -10]], w4: [[100, 72], [104, 120]] };
const ways = [
  { source_key: "w1", line: lines.w1, width_m: 6, road_class: "residential" },
  { source_key: "w2", line: lines.w2, width_m: 4, road_class: "service" },
];
const vehicle = (key, width) => ({ road_class: "vehicle", width_m: width, feature: { source_key: key, line: lines[key] }, parts: ribbonParts(lines[key], width) });
const roads = [
  vehicle("w1", 6), vehicle("w2", 4), vehicle("w4", 4),
  { road_class: "pedestrian", width_m: 2, feature: { source_key: "w3", line: [[10, 110], [68.6, 75], [120, 30]] }, parts: ribbonParts([[10, 110], [68.6, 75], [120, 30]], 2) },
];
// South of w1 (its edge at y ≈ 67.4): a building 1.9 m off it below the
// hump at x = 40, where the brush reaches without it.
const building = canonicalMultiPolygon([[[[36, 62.5], [44, 62.5], [44, 65.5], [36, 65.5]]]], { round: true });
const settings = { gridM: 1, limits: DEFAULT_LIMITS, surveyM: 1, noiseM: 0.02 };
const fit = fitWays(ways, (x, y) => survey([x, y]), settings);
const vehicleParts = roads.filter((r) => r.road_class === "vehicle").flatMap((r) => r.parts.flat());
const lineOf = Object.fromEntries(ways.map((way) => [way.source_key, way.line]));
const field = gradedField({ surface: { vertexElevation: vertex }, gridM: 1, fit, lines: lineOf, roads: vehicleParts, clip, buildings: [building] });
const open = gradedField({ surface: { vertexElevation: vertex }, gridM: 1, fit, lines: lineOf, roads: vehicleParts, clip });
const g = field.gridM;
const fieldAt = ([x, y]) => surveyAt(field.vertexElevation, g, [x * 1000, y * 1000]);
const options = { cell, clip, gridM: 1, water: null, sea: [], roads, areas: [] };
const graded = buildCell({ ...options, surface: field, tolerances: { "road:vehicle": ROAD_M } });
const read = (built) => built.quarters.map((quarter) => {
  quarter.palette = [...new Set(quarter.triangles.map((t) => t.key))].sort().map((key) => ({ key, material: key }));
  quarter.buildings = [];
  quarter.barriers = [];
  return planOfQuarter(quarter);
});
const shipped = read(graded);
const only = (keep) => shipped.map((q) => ({ ...q, triangles: q.triangles.filter((t) => keep(t.key)) }));

test("the field: the fit on the graded roads, the survey under the building, the ground beside the roads brushed to meet them", () => {
  assert.equal(g, 0.5);
  // On w1, away from its edges, the field is the fit at its vertices.
  for (const p of [[20, 70.5], [30, 70.5], [40, 70.5]]) {
    assert.equal(field.kindAt(p), "fit");
    assert.ok(Math.abs(field.vertexElevation(p[0] / g, p[1] / g) - fit.surfaceAt(p)) < 1e-6, `${p}`);
  }
  // The fit moves the road over the hump, so the ground beside it moves too.
  const move = field.moveAt([40, 68]);
  assert.ok(Math.abs(move) > 0.05, `the fit moved the road by only ${move}`);
  // North of w1 past the building, the ground follows the road's edge.
  const [edge, beside] = [[47, 74], [47, 74.5]];
  assert.equal(field.kindAt(edge), "fit");
  assert.equal(field.kindAt(beside), "brush");
  assert.ok(Math.abs(field.moveAt(edge)) > 0.01, `edge ${field.moveAt(edge)}`);
  assert.ok(Math.sign(field.moveAt(beside)) === Math.sign(field.moveAt(edge)) && Math.abs(field.moveAt(beside)) < Math.abs(field.moveAt(edge)) && Math.abs(field.moveAt(beside)) > 0.0005, `beside ${field.moveAt(beside)}`);
  // Beyond the most reach the field is the survey.
  for (const p of [[40, 90], [80, 100], [120, 40]]) assert.equal(fieldAt(p), survey(p), `${p}`);
  // Inside the cells the building's outline crosses: the survey, where
  // without it the brush moves the ground. At its wall the ground is moved
  // as if no building stood there.
  const under = [];
  for (let x = 37; x <= 43; x += 0.5) for (let y = 63.5; y <= 64.5; y += 0.5) {
    assert.equal(field.moveAt([x, y]), 0, `${x}, ${y}`);
    if (Math.abs(open.moveAt([x, y])) > 0.01) under.push([x, y]);
  }
  assert.ok(under.length > 20, `the brush reaches only ${under.length} points under the building without it: the test does not exercise it`);
  const wall = [];
  for (let x = 37; x <= 43; x += 0.5) wall.push([field.moveAt([x, 65.5]), open.moveAt([x, 65.5])]);
  assert.ok(wall.some(([, move]) => Math.abs(move) > 0.05), "the brush does not reach the wall: the test does not exercise it");
  for (const [held, move] of wall) assert.ok(Math.abs(held - move) < 1e-6, `${held} at the wall, ${move} without the building`);
  // The vehicle road the fit does not grade keeps the survey; where it
  // meets w1, within w1's half width and a cell of w1's fitted ground, it
  // takes w1's nearest fitted height.
  assert.equal(field.kindAt([103, 100]), "road-survey");
  assert.equal(field.kindAt([100.5, 75.5]), "fit");
  assert.ok(["road-survey", "road-brush"].includes(field.kindAt([101, 80])));
});

test("the graded ground as meshed: the roads within their tolerance of the field, the rest within the level's, twice that within 2 mm of a quarter's border", () => {
  const road = verticalError(only((key) => key === "road:vehicle"), field.vertexElevation, g, null);
  const rest = verticalError(only((key) => key !== "road:vehicle"), field.vertexElevation, g, null);
  // Heights ship in tenths of a millimetre.
  assert.ok(road.worstBeyondSlackInside <= ROAD_M + 0.00005, `roads ${JSON.stringify(road)}`);
  assert.ok(road.worst <= 2 * ROAD_M + 0.00005, `roads ${JSON.stringify(road)}`);
  assert.ok(rest.worstBeyondSlackInside <= LAND_M + 0.00005, `rest ${JSON.stringify(rest)}`);
  assert.ok(rest.worst <= 2 * LAND_M + 0.00005, `rest ${JSON.stringify(rest)}`);
  // The road's vertices on its graded stretch carry the fit's heights within that.
  let [count, worst] = [0, 0];
  for (const q of only((key) => key === "road:vehicle")) {
    for (const t of q.triangles) t.mm.forEach(([X, Y], k) => {
      const p = [X / 1000, Y / 1000];
      if (field.kindAt(p) !== "fit" || (X / 1000 / g) % 1 !== 0 || (Y / 1000 / g) % 1 !== 0 || fit.surfaceAt(p) == null) return;
      count += 1;
      worst = Math.max(worst, Math.abs(t.h[k] - fit.surfaceAt(p)));
    });
  }
  assert.ok(count > 50, `${count} road vertices on field vertices`);
  assert.ok(worst <= 0.00006, `a road vertex on a field vertex lies ${worst} m off the fit`);
});

test("the shipped road against the fit: the field within its grid's reach of the fit, the shipped road within the road's tolerance of the field", () => {
  // 45 points of every shipped road triangle (its barycentric eighths)
  // wherever the fit covers them. The field is the fit at its vertices but
  // linear across each 0.5 m cell, so where the fit bends inside a cell
  // (between its travel lines, past its side) the field is off it, by up to
  // FIELD_M (docs/GRADING.md, Heights only); the mesh adds at most twice the
  // road's tolerance to that, point by point.
  const W = [];
  for (let a = 0; a <= 8; a += 1) for (let b = 0; a + b <= 8; b += 1) W.push([a / 8, b / 8, (8 - a - b) / 8]);
  const [ship, field_, beyond] = [[], [], []];
  for (const q of only((key) => key === "road:vehicle")) {
    for (const t of q.triangles) {
      const P = t.mm.map(([X, Y], k) => [X / 1000, Y / 1000, t.h[k]]);
      for (const w of W) {
        const p = [0, 1].map((i) => w.reduce((sum, x, k) => sum + x * P[k][i], 0));
        const f = fit.surfaceAt(p);
        if (f == null) continue;
        const [s, d] = [Math.abs(w.reduce((sum, x, k) => sum + x * P[k][2], 0) - f), Math.abs(fieldAt(p) - f)];
        ship.push(s);
        field_.push(d);
        if (s > d + 2 * ROAD_M + 0.0001) beyond.push([s, d, p]);
      }
    }
  }
  assert.ok(ship.length > 50000, `${ship.length} samples`);
  assert.deepEqual(beyond.slice(0, 3), []);
  assert.ok(Math.max(...field_) <= FIELD_M, `field off the fit by ${Math.max(...field_)}`);
  // The humps bend the fit inside cells: this cell reaches the bound's half.
  assert.ok(Math.max(...field_) > FIELD_M / 2, `the field is never far off the fit here: ${Math.max(...field_)}`);
});

test("levels 1 and 2 hold the road to their own road tolerance, so it moves little when the level changes; the borders stay level 0's", () => {
  // The cell's four quarters at level 1 and the cell at level 2, as
  // build-slice.mjs builds them with --grade: the road held to the level's
  // tolerance times level 0's road over land (1 cm / 3 cm).
  const [w, s, e, n] = cell.map((v) => Math.round(v * 1000));
  const [xm, ym] = [Math.round((w + e) / 2), Math.round((s + n) / 2)];
  const quarters = QUARTERS.map((name, k) => ({ name, rect: [[w, s, xm, ym], [xm, s, e, ym], [w, ym, xm, n], [xm, ym, e, n]][k] }));
  const L2 = { level: 2, vertical_tolerance_m: 0.4, outline_tolerance_m: 1.5, skirt_m: 0 };
  // The rule the build uses (slice.mjs levelTolerances): 1 cm at level 0 is 5 cm at level 1, 13.3 cm at level 2.
  assert.deepEqual(levelTolerances({ "road:vehicle": ROAD_M }, LEVELS[1]), { "road:vehicle": 0.05 });
  assert.deepEqual(levelTolerances({ "road:vehicle": ROAD_M }, L2), { "road:vehicle": 0.133 });
  const scaled = (level) => ({ ...level, tolerances: levelTolerances({ "road:vehicle": ROAD_M }, level) });
  const build = (levels, l2) => {
    const out = { 0: [], 1: [], 2: [] };
    buildQuarters({
      ...options, surface: field, tolerances: { "road:vehicle": ROAD_M }, quarters, levels,
      groups: [{ name: "cell", rect: [w, s, e, n], members: quarters.map((_, unit) => ({ unit, label: "full" })), levels: [l2] }],
      onQuarter: (k, built) => built.forEach((b) => out[b.level].push(b)),
      onGroup: (k, [built]) => out[2].push({ ...built.parts.full, name: "cell", bounds: built.bounds }),
    });
    return Object.fromEntries(Object.entries(out).map(([level, list]) => [level, read({ quarters: list })]));
  };
  const held = build([LEVELS[0], scaled(LEVELS[1])], scaled(L2));
  const loose = build(LEVELS, L2);
  const roadError = (qs) => verticalError(qs.map((q) => ({ ...q, triangles: q.triangles.filter((t) => t.key === "road:vehicle") })), field.vertexElevation, g, null);
  for (const [level, tolerance] of [[1, 0.05], [2, (0.01 * 0.4) / 0.03]]) {
    const [tight, wide] = [roadError(held[level]), roadError(loose[level])];
    assert.ok(tight.worstBeyondSlackInside <= tolerance + 0.00005 && tight.worst <= 2 * tolerance + 0.00005, `level ${level}: ${JSON.stringify(tight)}`);
    // Held only to the land's tolerance the road lies farther off.
    assert.ok(wide.worst > tight.worst, `level ${level}: ${wide.worst} against ${tight.worst}`);
  }
  // Every level's border points are level 0's.
  for (const level of [1, 2]) {
    const border = (qs, rect) => new Set(qs.flatMap((q) => q.triangles.flatMap((t) => t.mm.map(([X, Y], k) => [X, Y, t.h[k]]))).filter(([X, Y]) => X === rect[0] || X === rect[2] || Y === rect[1] || Y === rect[3]).map((p) => p.join()));
    const rect = [w, s, e, n];
    assert.deepEqual([...border(held[level], rect)].sort(), [...border(held[0], rect)].sort(), `level ${level}`);
  }
});

test("the ground before a row of houses beside a road follows the road evenly, party walls and corners too", () => {
  const drop = 1, z = 5 - drop, road = [[-60, 0], [60, 0]];
  const mesh = { x: [-60, 60, 60, -60], y: [-3, -3, 3, 3], z: [z, z, z, z], triangles: [0, 1, 2, 0, 2, 3], triangleWay: ["w1", "w1"], travel: [] };
  const flat = { ways: [{ source_key: "w1", width_m: 6 }], unbuilt: [], mesh: () => mesh, heightAt: () => z, surfaceAt: () => z };
  const houses = [-2, -1, 0, 1].map((k) => canonicalMultiPolygon([[[[k * 6, 4], [k * 6 + 6, 4], [k * 6 + 6, 14], [k * 6, 14]]]], { round: true }));
  const row = gradedField({ surface: { vertexElevation: () => 5 }, gridM: 1, fit: flat, lines: { w1: road }, roads: ribbonParts(road, 6, "w1").flat(), clip, buildings: houses });
  const front = [];
  for (let x = -12; x <= 12; x += 0.5) front.push(row.moveAt([x, 4]));
  assert.ok(Math.max(...front) < -0.9 * drop && Math.max(...front) - Math.min(...front) < 0.02, `${front}`);
});

test("a building with room for a bank before it keeps the survey at its wall", () => {
  // The same building 1.6 m farther from the road's edge: 3.5 m.
  const back = canonicalMultiPolygon([[[[36, 60.9], [44, 60.9], [44, 63.9], [36, 63.9]]]], { round: true });
  const held = gradedField({ surface: { vertexElevation: vertex }, gridM: 1, fit, lines: lineOf, roads: vehicleParts, clip, buildings: [back] });
  const moved = [];
  for (let x = 37; x <= 43; x += 0.5) {
    assert.equal(held.moveAt([x, 64]), 0, `${x}`);
    moved.push(Math.abs(open.moveAt([x, 64])));
  }
  assert.ok(Math.max(...moved) > 0.01, "the brush does not reach this wall: the test does not exercise it");
});

test("the field's brush is no steeper than 1 in 4 on any field triangle without a road's anchor, up to a building's wall too", () => {
  let [worst, hidden] = [[0], 0];
  for (let i = Math.round(cell[0] / g); i < Math.round(cell[2] / g); i += 1) {
    for (let j = Math.round(cell[1] / g); j < Math.round(cell[3] / g); j += 1) {
      const K = (a, b) => field.kindAt([a * g, b * g]);
      const M = (a, b) => field.moveAt([a * g, b * g]);
      for (const [lower, tri] of [[true, [[i, j], [i + 1, j], [i + 1, j + 1]]], [false, [[i, j], [i + 1, j + 1], [i, j + 1]]]]) {
        const kinds = tri.map(([a, b]) => K(a, b));
        // The brush alone (a road's anchor in it: its own move, or no room
        // beside a mask).
        if (!kinds.some((x) => x.includes("brush")) || kinds.includes("fit")) continue;
        const [a, b, c] = tri.map(([x, y]) => M(x, y));
        const slope = Math.hypot(...(lower ? [(b - a) / g, (c - b) / g] : [(b - c) / g, (c - a) / g]));
        // What is left of the move, under the building: inside its outline.
        if (kinds.includes("mask") && tri.every(([a, b]) => a * g >= 36 && a * g <= 44 && b * g >= 62.5 && b * g <= 65.5)) {
          hidden = Math.max(hidden, slope);
          continue;
        }
        if (slope > worst[0]) worst = [slope, i * g, j * g, kinds.join()];
      }
    }
  }
  assert.ok(worst[0] > 0.05, `the brush is never steep here: ${worst}`);
  assert.ok(hidden > 0.25, `no step is hidden under the building here: ${hidden}`);
  assert.ok(worst[0] <= 0.25 + 1e-6, `${worst}`);
});

test("the check on the shipped ground of the synthetic cell: lines leaving the cell read on it and listed off the ground; the field's residual; a step and a hole fail", () => {
  const mesh = fit.mesh();
  const triangles = shipped.flatMap((q) => q.triangles).map((t) => ({ corners: t.mm.map(([X, Y], k) => [X / 1000, Y / 1000, t.h[k]]) }));
  const onCell = ([x, y]) => x >= cell[0] && y >= cell[1] && x <= cell[2] && y <= cell[3];
  const ownFailures = measureRibbon(mesh, DEFAULT_LIMITS, { noiseM: settings.noiseM, overlaps: false }).failures;
  assert.deepEqual(ownFailures, []);
  // Without the ground, the lines that leave the cell are unread whole.
  const unaware = measureShipped(mesh, { triangles }, DEFAULT_LIMITS, { noiseM: settings.noiseM });
  assert.ok(unaware.failures.some((f) => f.measure === "unread"));
  // With it, w1's west end and w2's south end are off it.
  const result = measureShipped(mesh, { triangles }, DEFAULT_LIMITS, { noiseM: settings.noiseM, ground: onCell });
  // The field read the same way, on its own 0.5 m triangles.
  const fieldTriangles = [];
  for (let i = Math.floor(cell[0] / g); i < Math.ceil(cell[2] / g); i += 1) {
    for (let j = Math.floor(cell[1] / g); j < Math.ceil(cell[3] / g); j += 1) {
      const c = (a, b) => [a * g, b * g, field.vertexElevation(a, b)];
      fieldTriangles.push({ corners: [c(i, j), c(i + 1, j), c(i + 1, j + 1)] }, { corners: [c(i, j), c(i + 1, j + 1), c(i, j + 1)] });
    }
  }
  const fieldRead = measureShipped(mesh, { triangles: fieldTriangles }, DEFAULT_LIMITS, { noiseM: settings.noiseM, ground: onCell });
  // Both read a little over the limit on w1 over the humps: the field's
  // 0.5 m grid cannot follow the fit's bends inside a cell (on the first
  // test place up to 0.138 against 0.1; docs/GRADING.md). Nothing else fails:
  // no line unread, no crossfall, nothing off w1's humps.
  for (const read of [result, fieldRead]) {
    assert.ok(read.failures.length > 0, "the field's residual is not exercised here");
    for (const f of read.failures) assert.ok(f.source_key === "w1" && f.measure === "grade_change_along" && f.value < DEFAULT_LIMITS.grade_change + 0.01 && f.at[0] > 10 && f.at[0] < 55, JSON.stringify(f));
  }
  assert.deepEqual([...new Set(result.off_ground.map((o) => o.source_key))].sort(), ["w1", "w2"]);
  // The lines leaving the cell are still read on it: the worst on w1 is
  // read where the fit's own is (on the cell, past the base length from its edge).
  const w1 = (r) => r.ways.find((w) => w.source_key === "w1").grade_change_along;
  assert.ok(w1(result).value > 0.05 && onCell(w1(result).at), JSON.stringify(w1(result)));
  // A real step in the road on the cell fails: every triangle east of
  // x = 120 raised by 8 cm.
  const stepped = triangles.map(({ corners }) => ({ corners: corners.reduce((sum, c) => sum + c[0], 0) / 3 > 120 ? corners.map(([x, y, z]) => [x, y, z + 0.08]) : corners }));
  const failed = measureShipped(mesh, { triangles: stepped }, DEFAULT_LIMITS, { noiseM: settings.noiseM, ground: onCell }).failures;
  assert.ok(failed.some((f) => f.source_key === "w1" && f.measure === "grade_change_along" && Math.abs(f.at[0] - 120) < 3), JSON.stringify(failed.slice(0, 3)));
  // A hole in the ground under a line on the cell is unread: on the line
  // itself (its profile), not only at a cross-section's end, so a hole on a
  // line taken for ground off the place would fail here.
  const holed = triangles.filter(({ corners }) => !corners.every(([x, y]) => Math.hypot(x - 110, y - 71.4) < 2));
  const sectionEnds = new Set(mesh.sections.flatMap(({ ids }) => ids.map((id) => `${mesh.x[id]},${mesh.y[id]}`)));
  const unread = measureShipped(mesh, { triangles: holed }, DEFAULT_LIMITS, { noiseM: settings.noiseM, ground: onCell }).failures.filter((f) => f.measure === "unread" && f.source_key === "w1");
  const onLine = unread.filter((f) => !sectionEnds.has(`${f.at[0]},${f.at[1]}`));
  assert.ok(onLine.length > 0 && onLine.every((f) => Math.hypot(f.at[0] - 110, f.at[1] - 71.4) < 2.5), JSON.stringify(unread));
});

test("the whole-ground check on the graded cell: every edge shared by two triangles but on the outline, no T-junction, the area once, no step", () => {
  const check = groundCheck();
  graded.quarters.forEach((quarter) => check.add(quarter));
  const { all_steps: steps, ...result } = check.result();
  assert.deepEqual(groundCheckFailures(result), []);
  assert.equal(result.open_edges, 0);
  assert.equal(result.t_junctions, 0);
  assert.equal(result.steps, 0);
  assert.deepEqual(steps, []);
  assert.ok(result.outer_edges > 0);
  assert.equal(result.area_difference_m2, 0);
  assert.deepEqual(coverageProblems(shipped), []);
  assert.deepEqual(sharedBorderMismatches(shipped).mismatches, []);
});

test("the whole-ground check finds a step, a T-junction, ground drawn twice and a hole; a face down a step is built", () => {
  const tile = (triangles, vertices) => ({ bounds: [0, 0, 2000, 1000], vertices: vertices.map(([x, y, h]) => ({ point: [x, y], height: h })), triangles: triangles.map((corners) => ({ corners })) });
  const run = (tiles) => {
    const check = groundCheck();
    tiles.forEach((t) => check.add(t));
    const { all_steps: steps, ...result } = check.result();
    return { ...result, steps };
  };
  // Two squares sharing x = 1000; the right one 5 cm higher there.
  const V = [[0, 0, 0], [1000, 0, 0], [1000, 1000, 0], [0, 1000, 0], [1000, 0, 0.05], [2000, 0, 0.05], [2000, 1000, 0.05], [1000, 1000, 0.05]];
  const squares = [[0, 1, 2], [0, 2, 3], [4, 5, 6], [4, 6, 7]];
  const stepped = run([tile(squares, V)]);
  assert.equal(stepped.open_edges, 2);
  assert.equal(stepped.open_steps, 2);
  assert.equal(stepped.worst_open_step_m, 0.05);
  assert.deepEqual(groundCheckFailures(stepped), ["2 open edges", "2 open steps (worst 0.05 m)"]);
  // A face down the step (two vertical triangles) closes it.
  const faced = run([tile([...squares, [1, 4, 7], [1, 7, 2]], V)]);
  assert.deepEqual(groundCheckFailures(faced), []);
  assert.equal(faced.built_steps, 2);
  assert.equal(faced.vertical_triangles, 2);
  assert.equal(faced.same_way_edges, 0);
  assert.equal(faced.folded_edges, 0);
  // The right square's west side from 5 cm under the left's to 5 cm over
  // it: the same face's top crosses its foot halfway, its two triangles
  // fold onto each other (a bowtie), though each edge runs both ways.
  const crossing = V.map(([x, y, h], k) => [x, y, k === 4 ? -0.05 : h]);
  const bowtie = run([tile([...squares, [1, 4, 7], [1, 7, 2]], crossing)]);
  assert.equal(bowtie.folded_edges, 1);
  assert.equal(bowtie.same_way_edges, 0);
  assert.equal(bowtie.flipped_triangles, 0);
  assert.deepEqual(groundCheckFailures(bowtie), ["1 edges where two upright triangles fold onto each other (the first in tile unnamed at 1, 0 m, heights 0 and 0.05 m)"]);
  // Split where the top crosses the foot, each part on one side of it: nothing folded.
  const split = run([tile([...squares, [1, 4, 8], [8, 7, 2]], [...crossing, [1000, 500, 0]])]);
  assert.equal(split.folded_edges, 0);
  // The same face wound the other way looks at the ground it hangs from (the
  // higher square): each of its edges with a square runs the square's way (its top and its foot).
  // A triangle turned over is named: its tile and its first corner.
  const over = run([{ ...tile([[0, 2, 1], [0, 2, 3], [4, 5, 6], [4, 6, 7]], V), name: "t1" }]);
  assert.equal(over.flipped_triangles, 1);
  assert.ok(groundCheckFailures(over).includes("1 triangles turned over (the first in tile t1 at 0, 0 m)"), JSON.stringify(groundCheckFailures(over)));
  const backwards = run([tile([...squares, [1, 7, 4], [1, 2, 7]], V)]);
  assert.equal(backwards.same_way_edges, 2);
  assert.deepEqual(groundCheckFailures(backwards), ["2 edges run the same way by both their triangles"]);
  // A T-junction: the right square's west side split at its middle.
  const W = [[0, 0, 0], [1000, 0, 0], [1000, 1000, 0], [0, 1000, 0], [2000, 0, 0], [2000, 1000, 0], [1000, 500, 0]];
  const t = run([tile([[0, 1, 2], [0, 2, 3], [1, 4, 6], [6, 4, 5], [6, 5, 2]], W)]);
  // The long edge holds the corner; its two halves are open on one side.
  assert.equal(t.t_junctions, 1);
  assert.equal(t.open_edges, 2);
  // Drawn twice: a triangle repeated; missing: one left out.
  const twice = run([tile([...squares.slice(0, 2), [0, 1, 2], [1, 5, 6], [1, 6, 2]], [[0, 0, 0], [1000, 0, 0], [1000, 1000, 0], [0, 1000, 0], [0, 0, 0], [2000, 0, 0], [2000, 1000, 0]])]);
  assert.ok(twice.over_shared_edges > 0 && twice.area_difference_m2 > 0);
  const hole = run([tile([[0, 1, 2], [0, 2, 3], [1, 5, 6]], [[0, 0, 0], [1000, 0, 0], [1000, 1000, 0], [0, 1000, 0], [0, 0, 0], [2000, 0, 0], [2000, 1000, 0]])]);
  assert.ok(hole.open_edges > 0 && hole.area_difference_m2 < 0);
});

// A coarse level's tile covers several rectangles (its cells), and one of
// its edges can run along the outline across two of them: on the outline
// wherever exactly one side is inside, judged on each rectangle's stretch
// of it (where two rectangles meet, the edge's middle has neither side
// strictly inside one).
test("the whole-ground check on a tile of several rectangles: an edge along the outline across two of them is on the outline", () => {
  // An L of three 1 m squares, one tile; its south and west edges each run across two squares.
  const L = [[0, 0], [2000, 0], [2000, 1000], [1000, 1000], [1000, 2000], [0, 2000]];
  const check = groundCheck();
  check.add({
    bounds: [[0, 0, 1000, 1000], [1000, 0, 2000, 1000], [0, 1000, 1000, 2000]],
    vertices: L.map((point) => ({ point, height: 0 })),
    triangles: [[0, 1, 2], [0, 2, 3], [0, 3, 4], [0, 4, 5]].map((corners) => ({ corners })),
  });
  const { all_steps: steps, ...result } = check.result();
  assert.deepEqual(groundCheckFailures(result), [], JSON.stringify(result.examples));
  assert.equal(result.outer_edges, 6);
  assert.equal(result.area_difference_m2, 0);
  assert.deepEqual(steps, []);
});

test("the check read on the shipped ground: on the fit's own triangles it reads what measureRibbon reads; a bump in the shipped ground fails", () => {
  const mesh = fit.mesh();
  const own = measureRibbon(mesh, DEFAULT_LIMITS, { noiseM: settings.noiseM, overlaps: false });
  const T = mesh.triangles;
  const triangles = Array.from({ length: T.length / 3 }, (_, t) => ({ corners: [0, 1, 2].map((k) => [mesh.x[T[3 * t + k]], mesh.y[T[3 * t + k]], mesh.z[T[3 * t + k]]]) }));
  const same = measureShipped(mesh, { triangles }, DEFAULT_LIMITS, { noiseM: settings.noiseM });
  assert.deepEqual(same.failures, own.failures);
  for (const way of own.ways) {
    const other = same.ways.find((w) => w.source_key === way.source_key);
    assert.ok(Math.abs(other.grade_change_along.value - way.grade_change_along.value) < 1e-9, way.source_key);
    assert.ok(Math.abs(other.crossfall.value - way.crossfall.value) < 1e-9, way.source_key);
  }
  // A 20 cm bump 2 m across on w1 at x = 120: the shipped ground with it.
  const bump = ([x, y, z]) => [x, y, z + 0.2 * Math.max(0, 1 - Math.hypot(x - 120, y - 71.53))];
  const bumped = triangles.map(({ corners }) => ({ corners: corners.map(bump) }));
  const failed = measureShipped(mesh, { triangles: bumped }, DEFAULT_LIMITS, { noiseM: settings.noiseM }).failures;
  assert.ok(failed.some((f) => f.source_key === "w1" && f.measure === "grade_change_along" && Math.hypot(f.at[0] - 120, f.at[1] - 71.53) < 3), JSON.stringify(failed.slice(0, 3)));
  // Ground that is not there is unread.
  const unread = measureShipped(mesh, { triangles: triangles.filter(({ corners }) => corners.every(([x]) => x < 100)) }, DEFAULT_LIMITS, { noiseM: settings.noiseM }).failures;
  assert.ok(unread.some((f) => f.measure === "unread" && f.source_key === "w1"));
});

// The road is the fit wherever the fit draws: every corner of every field
// cell a fit triangle touches is an anchor, also where the fit's triangles
// reach past the vehicle roads' outline (in a trial place a junction's
// edge ran just outside it, and an edge line read through a cell with a
// corner on the bank 1.2 m up: a change of grade of 0.42). Here the outline
// handed to the field is 1.5 m narrower than the fit's ribbon each side.
test("every corner of every field cell a fit triangle touches carries the fit, also past the roads' outline", () => {
  const narrow = roads.filter((r) => r.road_class === "vehicle").flatMap((r) => ribbonParts(lines[r.feature.source_key], r.width_m - 3).flat());
  const inner = gradedField({ surface: { vertexElevation: vertex }, gridM: 1, fit, lines: lineOf, roads: narrow, clip });
  const mesh = fit.mesh();
  const T = mesh.triangles;
  let [past, checked] = [0, 0];
  const offRoad = [];
  for (let t = 0; t < T.length / 3; t += 1) {
    const P = [0, 1, 2].map((m) => [mesh.x[T[3 * t + m]], mesh.y[T[3 * t + m]]]);
    for (const p of [...P, [(P[0][0] + P[1][0] + P[2][0]) / 3, (P[0][1] + P[1][1] + P[2][1]) / 3]]) {
      if (!narrow.some((polygon) => pointInMultiPolygon(p, [polygon]))) past += 1;
      const [i, j] = [Math.floor(p[0] / g), Math.floor(p[1] / g)];
      for (const [a, b] of [[i, j], [i + 1, j], [i, j + 1], [i + 1, j + 1]]) {
        checked += 1;
        const kind = inner.kindAt([a * g, b * g]);
        if (kind !== "fit") offRoad.push([a * g, b * g, kind]);
      }
    }
  }
  assert.ok(past > 100, `only ${past} of the fit's points lie past the outline: the test does not exercise it`);
  assert.deepEqual(offRoad.slice(0, 5), [], `${offRoad.length} of ${checked}`);
  // On the fit's own triangles the field is the fit, outline or not.
  for (const p of [[20, 72.5], [40, 68.5], [64.5, 30]]) assert.ok(Math.abs(inner.vertexElevation(p[0] / g, p[1] / g) - fit.surfaceAt(p)) < 1e-6, `${p}`);
});

// The move limit (docs/GRADING.md, The move limit): the fit moves w1's
// centre line by up to about a metre over the humps. Under a limit of half
// a metre the build fails and names w1: its largest move, where it is and
// the stretch over the limit along it. Nothing is changed on the road: the
// field still carries the fit there, whatever the place's limit.
test("the move limit: a way whose centre line the fit moves farther is named with its largest move, where and the stretch; the road is not changed", () => {
  const limit = 0.5;
  const over = movesOverLimit(fit, lineOf, (x, y) => survey([x, y]), limit, g / 2);
  assert.deepEqual(over.map((w) => w.source_key), ["w1"], JSON.stringify(over));
  const [w1] = over;
  // Its largest move is the largest of the fit's on its centre line, read every quarter metre.
  const [a, b] = lineOf.w1;
  let worst = null;
  for (let s = 0; s <= 1; s += 0.25 / Math.hypot(b[0] - a[0], b[1] - a[1])) {
    const p = [a[0] + s * (b[0] - a[0]), a[1] + s * (b[1] - a[1])];
    const move = fit.heightAt("w1", p) - survey(p);
    if (!worst || Math.abs(move) > Math.abs(worst.move)) worst = { move, p };
  }
  assert.ok(Math.abs(worst.move) > limit, `the fit moves w1 by only ${worst.move}: the test does not exercise the limit`);
  assert.ok(Math.abs(w1.largest_move_m - worst.move) < 0.03 && Math.hypot(w1.at[0] - worst.p[0], w1.at[1] - worst.p[1]) < 1, JSON.stringify({ w1, worst }));
  // The stretch over the limit spans the hump at x = 40 and lies within the line.
  assert.ok(w1.stretches.length >= 1 && w1.stretches.some(([from, to]) => from < 50 && to > 50 && to - from > 1), JSON.stringify(w1.stretches));
  for (const [from, to] of w1.stretches) {
    const mid = (from + to) / 2;
    const p = [a[0] + (mid / Math.hypot(b[0] - a[0], b[1] - a[1])) * (b[0] - a[0]), a[1] + (mid / Math.hypot(b[0] - a[0], b[1] - a[1])) * (b[1] - a[1])];
    assert.ok(Math.abs(fit.heightAt("w1", p) - survey(p)) > limit - 0.05, `${from}–${to}`);
  }
  // Under the default limit nothing is named.
  assert.ok(MAX_MOVE_M === 2 && Math.abs(worst.move) < MAX_MOVE_M);
  assert.deepEqual(movesOverLimit(fit, lineOf, (x, y) => survey([x, y]), MAX_MOVE_M, g / 2), []);
  // The road keeps the fit over the hump: no move-back, whatever limit the place sets.
  const placed = gradedField({ surface: { vertexElevation: vertex }, gridM: 1, fit, lines: lineOf, roads: vehicleParts, clip, settings: { max_move_m: limit } });
  for (const p of [[38, 70.5], [40, 70.5], [42, 70.5], [40, 68.5], [40, 72.5]]) {
    assert.equal(placed.kindAt(p), "fit");
    assert.ok(Math.abs(placed.vertexElevation(p[0] / g, p[1] / g) - fit.surfaceAt(p)) < 1e-6, `${p}`);
  }
});

// A place of two areas far apart (docs/PLACE.md, areas): the field holds
// only the blocks near the roads, not the box round both, and reads the
// same as each area's field alone.
test("the field over two areas 3 km apart holds the blocks near their roads only, and is each area's own field", () => {
  // A whole number of the grid's pitches where runs are cut (way-spans.mjs).
  const D = 12 * 256;
  const far = (i, j) => (i >= D / 2 ? vertex(i - D, j) : vertex(i, j));
  const twice = (list) => [...list, ...list.map((way) => ({ ...way, source_key: `${way.source_key}b`, line: way.line.map(([x, y]) => [x + D, y]) }))];
  const both = twice(ways);
  const bothFit = fitWays(both, (x, y) => surveyAt(far, 1, [x * 1000, y * 1000]), settings);
  const bothLines = Object.fromEntries(both.map((way) => [way.source_key, way.line]));
  const bothRoads = [...vehicleParts, ...vehicleParts.map((polygon) => polygon.map((ring) => ring.map(([x, y]) => [x + D, y])))];
  const bothClip = canonicalMultiPolygon([[[[-60, -60], [200 + D, -60], [200 + D, 200], [-60, 200]]]], { round: true });
  const two = gradedField({ surface: { vertexElevation: far }, gridM: 1, fit: bothFit, lines: bothLines, roads: bothRoads, clip: bothClip, buildings: [building] });
  assert.ok(two.stats.vertices < two.stats.box_vertices / 5, `${two.stats.vertices} of ${two.stats.box_vertices}`);
  for (let x = -40; x <= 180; x += 3.5) {
    for (let y = -40; y <= 180; y += 3.5) {
      assert.equal(two.moveAt([x, y]), field.moveAt([x, y]), `${x}, ${y}`);
      // (Plan metres round otherwise this far out.)
      const [seen, own] = [two.moveAt([x + D, y]), open.moveAt([x, y])];
      assert.ok(Math.abs(seen - own) < 1e-6, `${x + D}, ${y}: ${seen} against ${own}`);
    }
  }
});

// A map extract reaches far past the place it was cut for. Nothing outside
// the outline moves, so roads and ponds out there must cost no memory and
// change nothing, while a pond across the outline still reads its whole edge.
test("the field holds nothing for roads and ponds far outside the place, and is the same with and without them", () => {
  const square = (x, y, r) => [[[x - r, y - r], [x + r, y - r], [x + r, y + r], [x - r, y + r]]];
  const across = { source_key: "w8", shape: [[[[150, 20], [900, 20], [900, 40], [150, 40]]]] };
  const args = { surface: { vertexElevation: vertex }, gridM: 1, fit, lines: lineOf, clip };
  const alone = gradedField({ ...args, roads: vehicleParts, water: [across] });
  const farRoads = [-1, 1].flatMap((n) => [20000, 40000].map((d) => square(n * d, d, 300)));
  const pond = { source_key: "w9", shape: [square(3000, 3000, 200)] };
  const extract = gradedField({ ...args, roads: [...farRoads, ...vehicleParts], water: [across, pond] });
  assert.equal(extract.stats.vertices, alone.stats.vertices);
  assert.equal(extract.stats.box_vertices, alone.stats.box_vertices);
  assert.ok(alone.stats.vertices < 2e6, `${alone.stats.vertices} vertices`);
  assert.deepEqual(extract.waters[0], alone.waters[0]);
  assert.deepEqual(extract.waters.map((w) => w.source_key), ["w8", "w9"]);
  // The edge outside the outline is read too: the range over the whole edge.
  const edge = [];
  for (const [[x0, y0], [x1, y1]] of [[[150, 20], [900, 20]], [[900, 20], [900, 40]], [[900, 40], [150, 40]], [[150, 40], [150, 20]]]) {
    const n = 2 * Math.hypot(x1 - x0, y1 - y0);
    for (let k = 0; k < n; k += 1) edge.push(surveyAt(vertex, 1, [(x0 + ((x1 - x0) * k) / n) * 1000, (y0 + ((y1 - y0) * k) / n) * 1000]));
  }
  assert.ok(alone.waters[0].edge_range_m >= Math.max(...edge) - Math.min(...edge) - 0.5, `${alone.waters[0].edge_range_m}`);
  for (let x = -60; x <= 200; x += 2.5) for (let y = -60; y <= 200; y += 2.5) assert.equal(extract.moveAt([x, y]), alone.moveAt([x, y]), `${x}, ${y}`);
});

// The field holds only the blocks of 64 × 64 vertices near a road (within
// twice the pad, the most reach and four cells, of its outline's box),
// which must hold every vertex the brush moves. A road whose box ends 3 m
// short of a block's side, its fit 3 m off a spike at its east end: the
// brush runs on 20 m east of the road, through the next block.
test("the field's blocks hold all the brush moves past the road's box", () => {
  const spike = (i, j) => 6 * Math.exp(-((i - 62) ** 2 + j ** 2) / 8);
  const height = (i, j) => Math.round(spike(i, j) * 1000) / 1000;
  const line = [[0, 0], [65, 0]];
  const short = fitWays([{ source_key: "w1", line, width_m: 6, road_class: "residential" }], (x, y) => surveyAt(height, 1, [x * 1000, y * 1000]), settings);
  const box = canonicalMultiPolygon([[[[-60, -60], [200, -60], [200, 60], [-60, 60]]]], { round: true });
  const spiked = gradedField({ surface: { vertexElevation: height }, gridM: 1, fit: short, lines: { w1: line }, roads: ribbonParts(line, 6, "w1").flat(), clip: box, settings: { max_move_m: 10 } });
  assert.ok(Math.abs(spiked.moveAt([68, 0])) > 3, `the fit moves the road's end by only ${spiked.moveAt([68, 0])}`);
  // The road's box ends at x = 68 (its round cap), 3 m short of the next block's side.
  const h = spiked.gridM;
  assert.equal((68 / h - Math.floor((-3 - 20 - 4 * h) / h)) % 64, 58);
  // East of the road the brush runs on into the next block, falling with distance.
  const moves = [72, 76, 80, 84].map((x) => [spiked.kindAt([x, 0]), Math.abs(spiked.moveAt([x, 0]))]);
  assert.ok(moves.every(([kind, move], k) => kind === "brush" && move > 0.1 && (k === 0 || move < moves[k - 1][1])), JSON.stringify(moves));
});

// The build's gate (way-check.mjs gradeGate, docs/GRADING.md): the cell's
// graded road as shipped passes it, its excess over the limit over w1's
// humps explained by the field's own; a step, a hole and a tolerance blown
// in the shipped ground are faults of the mesh.
test("the gate on the shipped road: the cell passes; a step, a bump off the field, a hole and a tilt are faults; the field's own excess is listed", () => {
  const mesh = fit.mesh();
  const triangles = shipped.flatMap((q) => q.triangles).map((t) => ({ key: t.key, corners: t.mm.map(([X, Y], k) => [X / 1000, Y / 1000, t.h[k]]) }));
  const onCell = ([x, y]) => x >= cell[0] && y >= cell[1] && x <= cell[2] && y <= cell[3];
  const gate = (list) => gradeGate({ fitMesh: mesh, shipped: { triangles: list }, fieldAt: field.vertexElevation, g, limits: DEFAULT_LIMITS, noiseM: settings.noiseM, ground: onCell, toleranceM: ROAD_M });
  const passed = gate(triangles);
  assert.deepEqual(passed.faults, []);
  assert.ok(passed.shipped_failures.grade_change_along > 0, "the shipped road never reads over the limit here: the field's excess is not exercised");
  assert.ok(passed.field_excess.grade_change_along.count > 0 && Object.keys(passed.field_excess.grade_change_along.ways).join() === "w1", JSON.stringify(passed.field_excess));
  assert.ok(passed.road_off_field_m > 0 && passed.road_off_field_m <= 2 * ROAD_M + 0.0001, `${passed.road_off_field_m}`);
  // The field's own excess is the field's, not the mesher's: the field's own
  // triangles shipped, held to a tenth of a millimetre (so the tolerance
  // explains next to nothing), read over the limit only where the field
  // does, and fail nothing.
  const own = [];
  for (let i = Math.floor(cell[0] / g); i < Math.ceil(cell[2] / g); i += 1) {
    for (let j = Math.floor(cell[1] / g); j < Math.ceil(cell[3] / g); j += 1) {
      const c = (a, b) => [a * g, b * g, field.vertexElevation(a, b)];
      own.push({ key: "road:vehicle", corners: [c(i, j), c(i + 1, j), c(i + 1, j + 1)] }, { key: "road:vehicle", corners: [c(i, j), c(i + 1, j + 1), c(i, j + 1)] });
    }
  }
  const itself = gradeGate({ fitMesh: mesh, shipped: { triangles: own }, fieldAt: field.vertexElevation, g, limits: DEFAULT_LIMITS, noiseM: settings.noiseM, ground: onCell, toleranceM: 0.0001 });
  assert.ok(itself.shipped_failures.grade_change_along > 0, "the field's own triangles never read over the limit: its excess is not exercised");
  assert.deepEqual(itself.faults, []);
  // A 20 cm step across w1 at x = 120 reads over the limit past the field's
  // own reading and the tolerance's reach (a step of H reads H / b over a
  // chord b; the tolerance explains 8 cm / b, the limit 0.1 · b).
  const step = gate(triangles.map(({ key, corners }) => ({ key, corners: corners.reduce((sum, c) => sum + c[0], 0) / 3 > 120 ? corners.map(([x, y, z]) => [x, y, z + 0.2]) : corners })));
  assert.ok(step.faults.some((f) => f.source_key === "w1" && f.measure === "grade_change_along" && Math.abs(f.at[0] - 120) < 3), JSON.stringify(step.faults.filter((f) => f.measure !== "off_field").slice(0, 3)));
  // A 3 cm bump in w1 is within what the readings can tell from the tolerance, but off the field.
  const bump = gate(triangles.map(({ key, corners }) => ({ key, corners: corners.map(([x, y, z]) => [x, y, z + 0.03 * Math.max(0, 1 - Math.hypot(x - 90, y - 70.6) / 3)]) })));
  assert.ok(bump.faults.length > 0 && bump.faults.every((f) => f.measure === "off_field" && Math.hypot(f.at[0] - 90, f.at[1] - 70.6) < 3), JSON.stringify(bump.faults.slice(0, 3)));
  // A hole under w1.
  const hole = gate(triangles.filter(({ corners }) => !corners.every(([x, y]) => Math.hypot(x - 110, y - 71.4) < 2)));
  assert.ok(hole.faults.some((f) => f.measure === "unread" && f.source_key === "w1"), JSON.stringify(hole.faults.slice(0, 3)));
  // w2's east half 1.6 m up over 12 m: its cross-sections tilt past the crossfall limit.
  const tilted = gate(triangles.map(({ key, corners }) => ({ key, corners: corners.map(([x, y, z]) => [x, y, Math.hypot(x - 64, y - 35) < 6 && x > 64 ? z + 1.6 : z]) })));
  assert.ok(tilted.faults.some((f) => f.source_key === "w2" && f.measure === "crossfall"), JSON.stringify(tilted.faults.filter((f) => f.measure !== "off_field").slice(0, 3)));
});

// The drivability bound (docs/GRADING.md, The gate on the shipped road):
// whatever the cause, a shipped line reading a change of grade over
// `drivable.grade_change`, or a cross-section a tilt over
// `drivable.crossfall`, fails the build, even where the field reads the
// same (which explains it as no fault of the mesh); the worst ways are
// listed, worst first.
test("the drivability bound fails the shipped road over it whatever the cause, and lists the worst ways", () => {
  const mesh = fit.mesh();
  const triangles = shipped.flatMap((q) => q.triangles).map((t) => ({ key: t.key, corners: t.mm.map(([X, Y], k) => [X / 1000, Y / 1000, t.h[k]]) }));
  const onCell = ([x, y]) => x >= cell[0] && y >= cell[1] && x <= cell[2] && y <= cell[3];
  const gate = (list, drivable) => gradeGate({ fitMesh: mesh, shipped: { triangles: list }, fieldAt: field.vertexElevation, g, limits: DEFAULT_LIMITS, noiseM: settings.noiseM, ground: onCell, toleranceM: ROAD_M, ...(drivable ? { drivable } : {}) });
  // The cell as shipped is drivable at the default bounds.
  const passed = gate(triangles);
  assert.deepEqual(passed.undrivable, []);
  assert.deepEqual(passed.drivable, { grade_change: 0.3, crossfall: 0.6 });
  assert.deepEqual(passed.worst_ways.map((w) => w.source_key).sort(), ["w1", "w2"]);
  const score = (w) => w.value / w.bound;
  assert.ok(passed.worst_ways.every((w, k) => k === 0 || score(passed.worst_ways[k - 1]) >= score(w)), JSON.stringify(passed.worst_ways));
  // Its readings over w1's humps are the field's own (no fault of the
  // mesh: the field reads them too); a bound under them fails the build
  // all the same.
  assert.ok(passed.field_excess.grade_change_along.count > 0, JSON.stringify(passed.field_excess));
  const tight = gate(triangles, { grade_change: DEFAULT_LIMITS.grade_change / 2, crossfall: 0.6 });
  assert.deepEqual(tight.faults, []);
  assert.ok(tight.undrivable.length > 0 && tight.undrivable.every((f) => f.measure === "grade_change_along"), JSON.stringify(tight.undrivable.slice(0, 3)));
  assert.ok(tight.undrivable.some((f) => f.source_key === "w1" && f.at[0] > 10 && f.at[0] < 55), JSON.stringify(tight.undrivable.slice(0, 3)));
  // w2's east half 1.6 m up over 12 m tilts its cross-sections over 0.6.
  const tilted = gate(triangles.map(({ key, corners }) => ({ key, corners: corners.map(([x, y, z]) => [x, y, Math.hypot(x - 64, y - 35) < 6 && x > 64 ? z + 1.6 : z]) })));
  assert.ok(tilted.undrivable.some((f) => f.source_key === "w2" && f.measure === "crossfall" && f.value > 0.6), JSON.stringify(tilted.undrivable.slice(0, 3)));
  assert.equal(tilted.worst_ways[0].source_key, "w2");
  // The ribbon's outermost strip: w1's south edge (y ≈ 67.4) raised 0.4 m
  // over its outermost quarter metre between x = 80 and 90 tilts the
  // outermost field cell over 0.6, which the fit's own sections (edge to
  // edge, 6 m) do not see; read out to the outline (ribbons), it fails.
  const ribbons = { lines: lineOf, widths: { w1: 6, w2: 4 } };
  const lip = triangles.map(({ key, corners }) => ({ key, corners: corners.map(([x, y, z]) => [x, y, x > 80 && x < 90 && y - (70.6 + (1.4 * (x - 60.1)) / 89.9 - 3) > -0.01 && y - (70.6 + (1.4 * (x - 60.1)) / 89.9 - 3) < 0.26 ? z + 0.4 : z]) }));
  assert.ok(lip.some(({ corners }, k) => corners.some((c, m) => c[2] !== triangles[k].corners[m][2])), "the lip moves no corner");
  assert.ok(!gate(lip).undrivable.some((f) => f.measure === "crossfall"), "the fit's own sections see the lip: the test does not need the outline");
  const outline = gradeGate({ fitMesh: mesh, shipped: { triangles: lip }, fieldAt: field.vertexElevation, g, limits: DEFAULT_LIMITS, noiseM: settings.noiseM, ground: onCell, toleranceM: ROAD_M, ribbons });
  assert.ok(outline.undrivable.some((f) => f.source_key === "w1" && f.measure === "crossfall" && f.value > 0.6 && f.at[0] > 79 && f.at[0] < 91), JSON.stringify(outline.undrivable.slice(0, 3)));
  assert.ok(outline.outer_sections > 100, `${outline.outer_sections}`);
  // Where the fit leaves the stretch unbuilt (on the survey, listed), its outline is not read.
  const left = gradeGate({ fitMesh: mesh, shipped: { triangles: lip }, fieldAt: field.vertexElevation, g, limits: DEFAULT_LIMITS, noiseM: settings.noiseM, ground: onCell, toleranceM: ROAD_M, ribbons: { ...ribbons, unbuilt: [{ source_key: "w1", from_m: 86, to_m: 102 }] } });
  assert.ok(!left.undrivable.some((f) => f.measure === "crossfall" && f.at[0] > 79 && f.at[0] < 91), JSON.stringify(left.undrivable.slice(0, 3)));
  // ...and it is listed as not read.
  assert.deepEqual(left.outline_unread.map(({ source_key, length_m }) => [source_key, length_m]), [["w1", 16]]);
  // As shipped, the outline's strips are drivable too.
  assert.deepEqual(gradeGate({ fitMesh: mesh, shipped: { triangles }, fieldAt: field.vertexElevation, g, limits: DEFAULT_LIMITS, noiseM: settings.noiseM, ground: onCell, toleranceM: ROAD_M, ribbons }).undrivable, []);
  // A metre's step across w1 at x = 120 reads a change of grade over 0.3.
  const step = gate(triangles.map(({ key, corners }) => ({ key, corners: corners.reduce((sum, c) => sum + c[0], 0) / 3 > 120 ? corners.map(([x, y, z]) => [x, y, z + 1]) : corners })));
  assert.ok(step.undrivable.some((f) => f.source_key === "w1" && f.measure === "grade_change_along" && Math.abs(f.at[0] - 120) < 3), JSON.stringify(step.undrivable.slice(0, 3)));
});

// The build reads the gate a stretch of roads at a time on its workers
// (grade-gate-areas.mjs): the same report, however small the stretches and
// however many the workers, on a road that passes and on ones with a step, a
// hole and a tilt, inside a cell and with an outline. The workers open the
// ground and the check's own ground from what they are sent, so the survey
// here is a raster of the same heights, with a way at a hand profile and a
// stretch under a deck left out.
test("the gate read a stretch at a time on workers finds what the whole gate finds", async () => {
  const origin = { lon: 10, lat: 20 };
  const file = join(temporaryDir(), "survey.tif");
  // Pixel centres on the field's 1 m grid.
  writeTerrain(file, (x, y) => vertex(Math.round(x), Math.round(y)), { origin, extent: { halfEastM: 250.5, halfNorthM: 250.5, pixelM: 1 } });
  const surface = createTerrainSurface({ raster: loadTerrainRaster(file), projection: createProjection(origin), gridM: 1 });
  const field = gradedField({ surface, gridM: 1, fit, lines: lineOf, roads: vehicleParts, clip, buildings: [building] });
  const triangles = shipped.flatMap((q) => q.triangles).map((t) => ({ key: t.key, corners: t.mm.map(([X, Y], k) => [X / 1000, Y / 1000, t.h[k]]) }));
  const holed = triangles.filter(({ corners }) => !corners.every(([x, y]) => Math.hypot(x - 110, y - 71.4) < 2));
  const lift = (x, y) => (x > 124 ? 1 : 0) + (Math.hypot(x - 64, y - 35) < 6 && x > 64 ? 1.6 : 0) + (x > 80 && x < 90 && y > 67 && y < 67.95 ? 0.4 : 0);
  const faulty = holed.map(({ key, corners }) => ({ key, corners: corners.map(([x, y, z]) => [x, y, z + lift(x, y)]) }));
  const ribbons = { lines: lineOf, widths: { w1: 6, w2: 4 }, unbuilt: [{ source_key: "w1", from_m: 20, to_m: 30, reason: "made up" }] };
  const input = { fitMesh: fit.mesh(), g, limits: DEFAULT_LIMITS, noiseM: settings.noiseM, toleranceM: ROAD_M, drivable: { grade_change: 0.1, crossfall: 0.3 }, ribbons };
  const everywhere = { quarters: [{ rect: cell.map((v) => v * 1000) }], clip, sea: [], carried: [], profiled: new Set() };
  const partly = { ...everywhere, carried: [{ line: [[60, 70.6], [75, 70.8]], half: 4, box: [56, 66, 79, 75] }], profiled: new Set(["w2"]) };
  // (The sections' and the outline's readings come stretch by stretch.)
  const inOrder = ({ field_triangles: _, ...report }) => ({ ...report, undrivable: report.undrivable.map((u) => JSON.stringify(u)).sort() });
  for (const [list, where] of [[triangles, everywhere], [faulty, everywhere], [faulty, partly]]) {
    const { ground, left } = gateGround(where);
    const report = gradeGate({ ...input, shipped: { triangles: list }, fieldAt: field.vertexElevation, ground });
    const whole = inOrder({ ...report, left });
    assert.ok(whole.undrivable.length > 0 && whole.outer_sections > 0);
    if (where === partly) assert.ok(left.carried > 0 && left.profiled > 0, JSON.stringify(left));
    else if (list === faulty) assert.deepEqual([...new Set(whole.faults.map((f) => f.measure))].sort(), ["crossfall", "grade_change_along", "off_field", "unread"]);
    // The build hands its triangles over packed.
    const packed = new TriangleStore();
    for (const triangle of list) packed.push(triangle);
    for (const [size, tiles] of [[1, 4], [3, 1]]) {
      await using workers = workerPool({ size });
      assert.deepEqual(inOrder(await gradeGateByArea({ ...input, workers, shipped: { triangles: packed }, field: field.shared, ground: where, tiles })), whole, `${size} workers, ${tiles} tiles`);
    }
  }
});

// A raise and a lowering that reach a vertex alike (docs/GRADING.md, The
// brush): a road over a sharp ridge and, 6 m on, a sharp ditch, which the
// fit lowers and raises by 1.2 m, a wall 6 m beside it. Where the two
// brushes, or both held to the same nearest mask, reach a vertex equally,
// it was left neither a raise nor a lowering and stayed at 0 among moved
// neighbours: a triangle at 1 in 1.4 (a trial place, 2026-11-13: 122
// triangles up to 1 in 0.6 beside the stretches the move limit holds).
test("the brush where a raise and a lowering reach a vertex alike: no triangle without a fit or mask corner steeper than 1 in 4", () => {
  const ground = (x) => 1.5 * Math.exp(-(x * x) / 2) - 1.5 * Math.exp(-((x - 6) ** 2) / 2);
  const height = (i) => Math.round(ground(i) * 1000) / 1000;
  const line = [[-40, 0.3], [50, 0.3]];
  const ridge = fitWays([{ source_key: "w1", line, width_m: 6, road_class: "residential" }], (x, y) => surveyAt(height, 1, [x * 1000, y * 1000]), settings);
  const box = canonicalMultiPolygon([[[[-60, -60], [80, -60], [80, 60], [-60, 60]]]], { round: true });
  const brushed = gradedField({ surface: { vertexElevation: height }, gridM: 1, fit: ridge, lines: { w1: line }, roads: ribbonParts(line, 6, "w1").flat(), clip: box });
  assert.ok(brushed.moveAt([0, 0.3]) < -1 && brushed.moveAt([6, 0.3]) > 1, `${brushed.moveAt([0, 0.3])}, ${brushed.moveAt([6, 0.3])}`);
  const h = brushed.gridM;
  let worst = [0];
  for (let i = -60 / h; i < 70 / h; i += 1) {
    for (let j = -30 / h; j < 30 / h; j += 1) {
      for (const [lower, tri] of [[true, [[i, j], [i + 1, j], [i + 1, j + 1]]], [false, [[i, j], [i + 1, j + 1], [i, j + 1]]]]) {
        const kinds = tri.map(([a, b]) => brushed.kindAt([a * h, b * h]));
        if (!kinds.some((k) => k.includes("brush")) || kinds.includes("fit") || kinds.includes("mask")) continue;
        const [a, b, c] = tri.map(([x, y]) => brushed.moveAt([x * h, y * h]));
        const slope = Math.hypot(...(lower ? [(b - a) / h, (c - b) / h] : [(b - c) / h, (c - a) / h]));
        if (slope > worst[0]) worst = [slope, i * h, j * h, kinds.join()];
      }
    }
  }
  assert.ok(worst[0] > 0.2 && worst[0] <= 0.25 + 1e-6, `${worst}`);
});

// A fit stand-in of given triangles ([[x, y, z] × 3] per way), as gradedField reads one.
function fitOf(byWay, widths) {
  const [x, y, z, triangles, triangleWay] = [[], [], [], [], []];
  for (const [key, list] of Object.entries(byWay)) {
    for (const P of list) {
      for (const [a, b, c] of P) triangles.push(x.push(a) - 1) && y.push(b) && z.push(c);
      triangleWay.push(key);
    }
  }
  const covering = (key, p) => {
    for (let t = 0; t < triangleWay.length; t += 1) {
      if (key != null && triangleWay[t] !== key) continue;
      const P = [0, 1, 2].map((m) => [x[3 * t + m], y[3 * t + m], z[3 * t + m]]);
      const det = (P[1][0] - P[0][0]) * (P[2][1] - P[0][1]) - (P[2][0] - P[0][0]) * (P[1][1] - P[0][1]);
      const b = ((p[0] - P[0][0]) * (P[2][1] - P[0][1]) - (P[2][0] - P[0][0]) * (p[1] - P[0][1])) / det;
      const c = ((P[1][0] - P[0][0]) * (p[1] - P[0][1]) - (p[0] - P[0][0]) * (P[1][1] - P[0][1])) / det;
      if (b >= -1e-9 && c >= -1e-9 && b + c <= 1 + 1e-9) return (1 - b - c) * P[0][2] + b * P[1][2] + c * P[2][2];
    }
    return null;
  };
  return {
    ways: Object.keys(byWay).map((key) => ({ source_key: key, width_m: widths[key] })),
    unbuilt: [],
    mesh: () => ({ x: Float64Array.from(x), y: Float64Array.from(y), z: Float64Array.from(z), triangles: Uint32Array.from(triangles), triangleWay }),
    heightAt: (key, p) => covering(key, p),
    surfaceAt: (p) => covering(null, p),
  };
}
const level = () => 10;
const square = canonicalMultiPolygon([[[[-40, -40], [80, -40], [80, 40], [-40, 40]]]], { round: true });
const rect = (x0, y0, x1, y1) => [[[x0, y0], [x1, y0], [x1, y1], [x0, y1]]];

// Past the fit's side (its triangles 0.4 m short of the ribbon's outline)
// the field carries the fit's own tilt across (1 in 10), not the plane of
// the sliver along its side (a crease of 1 cm over 2 cm, as a junction's
// clipping leaves): carried on 0.4 m, that plane rose 0.2 m (held to 1 in
// 2) where the road rises 4 cm.
test("past the fit's side the field carries the fit's own tilt, not a sliver's plane", () => {
  const h = (p) => 10 + 0.1 * p[1];
  const strip = [[[0, -2.6], [20, -2.6], [20, 2.6]], [[0, -2.6], [20, 2.6], [0, 2.6]]].map((P) => P.map((p) => [...p, h(p)]));
  const sliver = [[[0, 2.6, h([0, 2.6])], [20, 2.6, h([0, 2.6])], [10, 2.62, h([0, 2.62]) + 0.01]]];
  const fit = fitOf({ a: [...strip, ...sliver] }, { a: 6 });
  const field = gradedField({ surface: { vertexElevation: level }, gridM: 1, fit, lines: { a: [[0, 0], [20, 0]] }, roads: [rect(0, -3, 20, 3)], clip: square });
  for (const x of [8, 10, 12]) {
    assert.equal(field.kindAt([x, 3]), "fit");
    const z = field.vertexElevation(x / field.gridM, 3 / field.gridM);
    assert.ok(Math.abs(z - h([x, 3])) < 0.02, `at (${x}, 3): ${z} against the fit's tilt carried on, ${h([x, 3])}`);
  }
});

// Two ways whose fits stop 2 m apart at heights 0.7 m apart, their
// ribbons meeting (a way ending beside another it does not join, as in a
// trial place): the field between them ramps
// from one to the other, not a step where one is nearer.
test("between two ways' fits at different heights the field ramps from one to the other", () => {
  const strip = (x0, x1, z) => [[[x0, -3, z], [x1, -3, z], [x1, 3, z]], [[x0, -3, z], [x1, 3, z], [x0, 3, z]]];
  const fit = fitOf({ a: strip(0, 20, 10), b: strip(22, 42, 10.7) }, { a: 6, b: 6 });
  const field = gradedField({ surface: { vertexElevation: level }, gridM: 1, fit, lines: { a: [[0, 0], [20, 0]], b: [[22, 0], [42, 0]] }, roads: [rect(0, -3, 21, 3), rect(21, -3, 42, 3)], clip: square });
  const g = field.gridM;
  const along = [];
  for (let x = 19; x <= 23; x += g) along.push(field.vertexElevation(x / g, 0));
  assert.ok(Math.abs(along[0] - 10) < 1e-6 && Math.abs(along.at(-1) - 10.7) < 1e-6, JSON.stringify(along));
  const steps = along.slice(1).map((z, k) => z - along[k]);
  assert.ok(steps.every((d) => d >= -1e-6 && d <= 0.25), `steps along the gap: ${JSON.stringify(steps)}`);
});

// The blend's weights fade to nothing at the end of each way's reach
// (1 / d − 1 / reach): two parallel ways' fits 4 m apart, 1 m apart in
// height, the strip between them road. Half a metre from the higher one,
// the ground is within a centimetre of it; with weights of 1 / d alone the
// lower one, 3.5 m off and just within its reach, still pulls it 12 cm down.
test("between two ways' fits side by side the blend takes the nearer one's height at its side: the farther one's weight fades to nothing at its reach", () => {
  const strip = (y0, y1, z) => [[[0, y0, z], [40, y0, z], [40, y1, z]], [[0, y0, z], [40, y1, z], [0, y1, z]]];
  const fit = fitOf({ a: strip(-3, 3, 10), b: strip(7, 13, 11) }, { a: 6, b: 6 });
  const field = gradedField({ surface: { vertexElevation: level }, gridM: 1, fit, lines: { a: [[0, 0], [40, 0]], b: [[0, 10], [40, 10]] }, roads: [rect(0, -3, 40, 13)], clip: square });
  const g = field.gridM;
  for (const x of [10, 20, 30]) {
    const [near, middle] = [field.vertexElevation(x / g, 6.5 / g), field.vertexElevation(x / g, 5 / g)];
    assert.ok(Math.abs(near - 11) < 0.01, `${x}: half a metre from b, ${near}`);
    assert.ok(middle > 10.2 && middle < 10.8, `${x}: between them, ${middle}`);
  }
});

// The coarse levels' ground (field.coarse, on the survey's 1 m grid) lies
// nowhere above the field, so a coarse tile's border is never over the
// finer ground beside it (docs/SHAPES.md, Where levels meet: skirts); where
// nothing moves it is the field. Read at the vertex alone, the field's cut
// and raise over w1's humps left it up to decimetres above the field.
test("the coarse levels' ground lies nowhere above the field, and is the field where nothing moves", () => {
  const coarseAt = ([x, y]) => surveyAt(field.coarse.vertexElevation, 1, [x * 1000, y * 1000]);
  let [above, below, equal] = [0, 0, 0];
  for (let x = 0; x <= 130; x += 0.37) for (let y = 10; y <= 130; y += 0.41) {
    const [c, f] = [coarseAt([x, y]), fieldAt([x, y])];
    above = Math.max(above, c - f);
    if (c < f - 0.01) below += 1;
    if (Math.abs(c - f) < 1e-9) equal += 1;
  }
  assert.ok(above < 1e-9, `the coarse ground lies ${above} m over the field`);
  assert.ok(below > 100, `the field moves little here: ${below}`);
  assert.ok(equal > 50000, `${equal}`);
  for (const p of [[40, 90], [80, 100], [120, 40]]) assert.equal(coarseAt(p), fieldAt(p), `${p}`);
});

// How far the coarse ground sinks under the field (docs/SHAPES.md, Where
// levels meet: skirts): at a survey vertex it takes the least move of the
// field's vertices less than a survey cell from it, so it lies under the
// field there by no more than the field's move changes between that vertex
// and one of its eight neighbours. Read over a wider neighbourhood, it sank
// farther (a skirt's depth past what the finer ground shows).
test("the coarse ground lies under the field at a survey vertex by no more than the move changes to a neighbouring field vertex", () => {
  const h = field.gridM;
  let [worst, sunk] = [0, 0];
  for (let i = 0; i <= 130; i += 1) for (let j = 10; j <= 130; j += 1) {
    const sink = fieldAt([i, j]) - field.coarse.vertexElevation(i, j);
    let step = 0;
    for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]]) step = Math.max(step, Math.abs(field.moveAt([i, j]) - field.moveAt([i + di * h, j + dj * h])));
    worst = Math.max(worst, sink - step);
    if (sink > 0.01) sunk += 1;
  }
  assert.ok(sunk > 100, `the coarse ground sinks at only ${sunk} vertices: the test does not exercise it`);
  assert.ok(worst < 1e-6, `the coarse ground sinks ${worst} m past the move's change to a neighbour`);
});

// Inland water (docs/GRADING.md): a pond whose mapped outline's ground
// varies 0.3 m lies flat at its outline's lowest height, to its mapped
// edge; one mapped across a slope (3 m along its outline) is left as the
// ground is and named.
test("inland water: a pond flat at its outline's lowest height to its mapped edge; one across a slope named, not flattened", () => {
  const strip = [[[-5, -33, 10], [40, -33, 10], [40, -27, 10]], [[-5, -33, 10], [40, -27, 10], [-5, -27, 10]]];
  const fit = fitOf({ r: strip }, { r: 6 });
  const run = (height, outline) => {
    const pond = canonicalMultiPolygon([[outline]], { round: true });
    return { pond, field: gradedField({ surface: { vertexElevation: height }, gridM: 1, fit, lines: { r: [[-5, -30], [40, -30]] }, roads: [rect(-5, -33, 40, -27)], clip: square, water: [{ source_key: "w7", shape: pond }] }) };
  };
  // A bowl 2 m deep, its rim 0.3 m higher on the east than the west.
  const bowl = (i, j) => 10 + 0.015 * (i - 10) - 2 * Math.exp(-((i - 10) ** 2 + j ** 2) / 20);
  const { pond, field } = run(bowl, [[4, -6], [16, -6], [16, 6], [4, 6]]);
  assert.equal(field.waters.length, 1);
  const [w] = field.waters;
  assert.ok(w.flattened && w.edge_range_m < 1 && w.edge_range_m > 0.1, JSON.stringify(w));
  const g = field.gridM;
  for (let x = 3.5; x <= 16.5; x += g) {
    for (let y = -6.5; y <= 6.5; y += g) {
      const inside = pointInMultiPolygon([x, y], pond);
      if (inside) assert.ok(Math.abs(field.vertexElevation(x / g, y / g) - w.level_m) < 1e-6, `${x}, ${y}: ${field.vertexElevation(x / g, y / g)} ${w.level_m} ${field.kindAt([x, y])}`);
    }
  }
  // Its level is the outline's lowest ground (the west edge's middle), not the bowl's bottom.
  assert.ok(Math.abs(w.level_m - bowl(4, 0)) < 0.05, `${w.level_m} against ${bowl(4, 0)}`);
  // Across a slope of 1 in 4: 3 m along its outline, left as it is.
  const slope = (i) => 10 + 0.25 * i;
  const across = run(slope, [[4, -6], [16, -6], [16, 6], [4, 6]]);
  assert.ok(across.field.waters.length === 1 && !across.field.waters[0].flattened && across.field.waters[0].edge_range_m > 2.9, JSON.stringify(across.field.waters));
  for (const p of [[6, 0], [10, 0], [14, 3]]) assert.equal(across.field.moveAt(p), 0);
});

// The survey reads a pond's water as a flat sheet. Its outline is often
// mapped a few metres up the bank, where the ground stands higher.
test("inland water: still water whose outline runs up its bank lies flat; a tank standing above its outline does not", () => {
  const strip = [[[-5, -33, 10], [40, -33, 10], [40, -27, 10]], [[-5, -33, 10], [40, -27, 10], [-5, -27, 10]]];
  const run = (height) => gradedField({ surface: { vertexElevation: height }, gridM: 1, fit: fitOf({ r: strip }, { r: 6 }), lines: { r: [[-5, -30], [40, -30]] }, roads: [rect(-5, -33, 40, -27)], clip: square,
    water: [{ source_key: "w7", shape: canonicalMultiPolygon([[[[4, -6], [16, -6], [16, 6], [4, 6]]]], { round: true }) }] });
  // Water at 10 m, and a bank from x = 13 up to 2.1 m above it at the outline's east side.
  const pond = run((i) => 10 + 0.7 * Math.max(0, i - 13));
  assert.ok(pond.waters[0].flattened && pond.waters[0].edge_range_m > 2, JSON.stringify(pond.waters));
  assert.equal(pond.waters[0].level_m, 10);
  for (const x of [5, 10, 15, 16]) assert.ok(Math.abs(pond.vertexElevation(x / pond.gridM, 0) - 10) < 1e-6, `${x}`);
  // Longer than what every block sees of it: each could find another level.
  const long = gradedField({ surface: { vertexElevation: (i) => 10 + 0.7 * Math.max(0, i - 13) }, gridM: 1, fit: fitOf({ r: strip }, { r: 6 }), lines: { r: [[-5, -30], [40, -30]] }, roads: [rect(-5, -33, 40, -27)], clip: square,
    water: [{ source_key: "w7", shape: canonicalMultiPolygon([[[[-150, -6], [16, -6], [16, 6], [-150, 6]]]], { round: true }) }] });
  assert.ok(!long.waters[0].flattened, JSON.stringify(long.waters));
  // A covered tank: as flat inside, 2 m above the ground at its outline.
  const tank = run((i, j) => (i > 5 && i < 15 && Math.abs(j) < 5 ? 12 : i > 14 ? 11.5 : 10));
  assert.ok(!tank.waters[0].flattened, JSON.stringify(tank.waters));
});

test("stormwater basins are ground of their own class; ponds, lakes and reservoirs are water", () => {
  const area = (tags) => classify({ tags, point: null, line: null, area: [[[[0, 0], [1, 0], [1, 1]]]] })?.material;
  assert.equal(area({ natural: "water", water: "basin" }), "area_basin");
  assert.equal(area({ landuse: "basin" }), "area_basin");
  assert.equal(area({ natural: "water" }), "area_water");
  assert.equal(area({ natural: "water", water: "pond" }), "area_water");
  assert.equal(area({ landuse: "reservoir" }), "area_water");
});

// The blocks' margin is twice the pad (the most reach and four cells) past
// each road's box, not once: a brushed vertex is held within the slope of
// the nearest mask, read up to the most reach past it, so a mask up to
// twice the pad past a road can hold the brush within its reach, where
// another road keeps the field's box open that far. A road whose box ends
// one pad short of a block's side, its fit over 4 m off a spike at its end,
// a second road 60 m north running on east; the sea 23 m past the first
// road's end, in the next block: within 21 m of it the brush is held to
// 1 in 4·√2 of it (with a margin of one pad that block is not held, nor
// the sea, and the brush runs on unheld).
test("the field's block margin holds water that holds the brush, twice the pad past the road", () => {
  const spike = (i, j) => 9 * Math.exp(-((i - 74.5) ** 2 + j ** 2) / 8);
  const height = (i, j) => Math.round(spike(i, j) * 1000) / 1000;
  const line = [[0, 0], [77.5, 0]];
  const short = fitWays([{ source_key: "w1", line, width_m: 6, road_class: "residential" }], (x, y) => surveyAt(height, 1, [x * 1000, y * 1000]), settings);
  const box = canonicalMultiPolygon([[[[-60, -60], [260, -60], [260, 100], [-60, 100]]]], { round: true });
  const bay = canonicalMultiPolygon([[[[103.5, -5], [107, -5], [107, 5], [103.5, 5]]]], { round: true });
  const north = [[0, 60], [200, 60]];
  const spiked = gradedField({ surface: { vertexElevation: height }, gridM: 1, fit: short, lines: { w1: line }, roads: [...ribbonParts(line, 6, "w1").flat(), ...ribbonParts(north, 6, "w2").flat()], clip: box, sea: bay });
  const h = spiked.gridM;
  // The road's box ends at x = 80.5 (its round cap); a pad (22 m) past it is the last vertex before a block's side, x = 103.
  assert.equal((102.5 / h - Math.floor((-3 - 20 - 4 * h) / h)) % 64, 63);
  const end = Math.abs(spiked.moveAt([80.5, 0]));
  assert.ok(end > 4.2, `the fit moves the road's end by only ${end}`);
  assert.equal(spiked.kindAt([105, 0]), "mask");
  const slope = 0.25 / Math.SQRT2;
  for (const x of [83, 84, 85, 86]) {
    const move = Math.abs(spiked.moveAt([x, 0]));
    assert.ok(move <= slope * (103.5 - x) + 1e-6, `at x = ${x} the brush moves ${move}, over ${slope * (103.5 - x)} (1 in 4·√2 of the sea)`);
  }
  // The sea holds it there: unheld it would be larger.
  assert.ok(Math.abs(spiked.moveAt([84, 0])) < end * 0.9, `${spiked.moveAt([84, 0])} against the end's ${end}`);
});

// The outer sections the gate reads (way-check.mjs outerSections): from the
// outline to a cell inside it, where the fit's cross-section stops short of
// the outline (a fit 5 m wide on a way mapped 6 m wide), carried out to it.
test("the gate's outer sections run from the mapped outline, not from where the fit stops short of it", () => {
  const fitMesh = { x: Float64Array.from([10, 10]), y: Float64Array.from([-2.5, 2.5]), sections: [{ ids: [0, 1], way: "w1" }] };
  const { x, y, sections } = outerSections(fitMesh, { lines: { w1: [[0, 0], [20, 0]] }, widths: { w1: 6 } }, 0.5);
  assert.equal(sections.length, 2);
  const ends = sections.map(({ ids: [a, b] }) => [[x[a], y[a]], [x[b], y[b]]]);
  assert.deepEqual(ends.map(([e]) => Math.abs(e[1])), [3, 3]);
  assert.deepEqual(ends.map(([, i]) => Math.abs(i[1])), [2.5, 2.5]);
});

test("judged moves (docs/DECKS.md): a cut into a smear counts only past the measured ground; fills and untouched ground as before", () => {
  const box = [-60, -60, 200, 200];
  const deepest = (f) => f.largestMove(box, (x, y, move) => move < 0);
  const highest = (f) => f.largestMove(box, (x, y, move) => move > 0);
  const cut = deepest(field);
  const fill = highest(field);
  assert.ok(cut && cut.move_m < -1 && fill && fill.move_m > 0, JSON.stringify({ cut, fill }));
  // The survey 1 m over the measured ground everywhere: every cut 1 m less deep, never past 0; fills unchanged.
  const judged = field.judged(() => 1);
  assert.ok(Math.abs(deepest(judged).move_m - (cut.move_m + 1)) < 1e-6, JSON.stringify(deepest(judged)));
  assert.deepEqual(highest(judged), fill);
  assert.ok(judged.judged_vertices > 0);
  // A smear deeper than every cut: no cut left; the fills still there.
  const deep = field.judged(() => 100);
  assert.equal(deepest(deep), null);
  assert.deepEqual(highest(deep), fill);
  // Nowhere: the field as it is.
  const none = field.judged(() => 0);
  assert.deepEqual([deepest(none), none.judged_vertices], [cut, 0]);
  assert.deepEqual(none.movedPatches(1), field.movedPatches(1));
});
