// Ground stretched into cliffs (ground-cliffs.mjs; docs/GRADING.md, Ground
// stretched into cliffs): every patch where the drawn ground is much
// steeper than the survey at the same place is found and listed with its
// place, size and height; ground as steep as the survey is not.
// Made-up grids only.

import assert from "node:assert/strict";
import test from "node:test";

import { canonicalMultiPolygon } from "../pipeline/lib/geometry.mjs";
import { CLIFF_BARS, drawnGrid, groundCliffs } from "../pipeline/lib/ground-cliffs.mjs";
import { FIELD_DEFAULTS, gradedField, surveyOnGrid } from "../pipeline/lib/ground-field.mjs";

// A field stand-in on a grid of spacing g over i, j in [0, n): survey(i, j)
// and drawn(i, j) heights (null: no ground there).
function gridOf({ n = 40, g = 0.5, survey, drawn = survey }) {
  return {
    gridM: g,
    forEachVertex: (fn) => { for (let j = 0; j < n; j += 1) for (let i = 0; i < n; i += 1) fn(i, j); },
    vertexElevation: (i, j) => (i < 0 || j < 0 || i >= n || j >= n ? null : drawn(i, j)),
    surveyElevation: (i, j) => (i < 0 || j < 0 || i >= n || j >= n ? null : survey(i, j)),
  };
}
const flat = () => 10;

test("the bars: an edge 0.25 m taller than the survey's joins a patch, a patch 1 m taller is listed (docs/GRADING.md)", () => {
  assert.deepEqual({ ...CLIFF_BARS }, { edge_excess_m: 0.25, list_excess_m: 1 });
  // An edge 0.2 m over is no cliff edge; 0.3 m over is.
  const step = (h) => (i) => (i >= 21 ? 10 + h : 10);
  assert.equal(groundCliffs(gridOf({ survey: flat, drawn: step(0.2) })).cliff_edges, 0);
  assert.ok(groundCliffs(gridOf({ survey: flat, drawn: step(0.3) })).cliff_edges > 0);
  // A step of exactly the listing bar is listed.
  assert.equal(groundCliffs(gridOf({ survey: flat, drawn: step(CLIFF_BARS.list_excess_m) })).patches.length, 1);
});

test("the result: edges read, edges without ground at an end, cliff edges and patches; nothing else", () => {
  const found = groundCliffs(gridOf({ survey: flat, drawn: (i) => (i >= 21 ? 13 : 10) }));
  assert.deepEqual(Object.keys(found).sort(), ["checked_edges", "cliff_edges", "patches", "skipped_edges"]);
});

test("a 3 m sheer step the survey does not have is one patch, with its place, size and height", () => {
  // The drawn ground rises 3 m within one cell, from i = 20 to i = 21, across the whole grid.
  const drawn = (i) => (i >= 21 ? 13 : 10);
  const found = groundCliffs(gridOf({ survey: flat, drawn }));
  assert.equal(found.patches.length, 1);
  const [p] = found.patches;
  assert.equal(p.excess_m, 3);
  assert.equal(p.height_m, 3);
  assert.equal(p.survey_relief_m, 0);
  assert.equal(p.move_m, 3);
  assert.equal(p.worst.slope, 6);
  assert.equal(p.worst.survey_slope, 0);
  // Its place: the worst edge's middle, and its box (plan metres).
  assert.ok(p.at[0] >= 10 && p.at[0] <= 10.5, `at ${p.at}`);
  assert.deepEqual(p.box, [10, 0, 10.5, 19.5]);
  assert.equal(p.extent_m, Math.round(Math.hypot(0.5, 19.5) * 1000) / 1000);
  assert.equal(p.vertices, 80);
  assert.equal(p.area_m2, 20);
  // Crossed by the 40 east edges from i = 20 and the 39 north-east ones; no north edge.
  assert.equal(found.cliff_edges, 79);
});

test("a face stepping north is found by the north edges: its worst edge is one", () => {
  const drawn = (i, j) => (j >= 21 ? 13 : 10);
  const found = groundCliffs(gridOf({ survey: flat, drawn }));
  assert.equal(found.patches.length, 1);
  const [p] = found.patches;
  assert.equal(p.excess_m, 3);
  // A north edge: 3 m over 0.5 m (a north-east one is 3 m over 0.71 m).
  assert.equal(p.worst.slope, 6);
  assert.equal(p.worst.ends[0][0], p.worst.ends[1][0]);
  assert.deepEqual([p.worst.ends[0][1], p.worst.ends[1][1]], [10, 10.5]);
  assert.equal(found.cliff_edges, 79);
});

test("a step in a diagonal strip of ground one point wide (ground between two masks) is one patch: its ends touch only at a corner", () => {
  // Drawn ground only at i = j, stepping 3 m between (19, 19) and (20, 20).
  const drawn = (i, j) => (i !== j ? null : i >= 20 ? 13 : 10);
  const found = groundCliffs(gridOf({ survey: flat, drawn }));
  assert.equal(found.cliff_edges, 1);
  assert.equal(found.patches.length, 1);
  assert.equal(found.patches[0].vertices, 2);
  assert.equal(found.patches[0].excess_m, 3);
});

test("a face rising to the north-east is steepest across the diagonal edges, and is judged there", () => {
  // 1 m a step in i + j: 1 m across an east or north edge, 2 m across a north-east one.
  const drawn = (i, j) => 10 + Math.max(0, Math.min(3, i + j - 40));
  const found = groundCliffs(gridOf({ survey: flat, drawn }));
  assert.equal(found.patches.length, 1);
  const [p] = found.patches;
  assert.equal(p.excess_m, 2);
  assert.equal(p.worst.step_m, 2);
  assert.equal(p.height_m, 3);
  const [[x0, y0], [x1, y1]] = p.worst.ends;
  assert.deepEqual([x1 - x0, y1 - y0], [0.5, 0.5]);
});

test("ground as steep as the survey (a real cliff drawn as surveyed) is not listed", () => {
  const cliff = (i) => (i >= 21 ? 16 : 10);
  const found = groundCliffs(gridOf({ survey: cliff, drawn: cliff }));
  assert.equal(found.patches.length, 0);
  assert.ok(found.checked_edges > 0);
});

test("a road cut whose bank the brush eases at 1 in 4 is not a cliff", () => {
  // Drawn 2 m below the survey over i < 10, rising back at 1 in 4 (0.125 m a cell).
  const drawn = (i) => 10 - Math.max(0, Math.min(2, 2 - (i - 10) * 0.125));
  const found = groundCliffs(gridOf({ survey: flat, drawn }));
  assert.equal(found.patches.length, 0);
});

test("a cut into a real slope is judged against the survey's slope there, not against flat", () => {
  // The survey slopes 1 in 1 (0.5 m a cell): steep but real. The drawn
  // ground follows it except a 3 m cut at i <= 20, j < 20, which leaves a
  // sheer face 3 m above the survey's own step.
  const slope = (i) => 0.5 * i;
  const drawn = (i, j) => slope(i) - (i <= 20 && j < 20 ? 3 : 0);
  const found = groundCliffs(gridOf({ survey: slope, drawn }));
  assert.equal(found.patches.length, 1);
  assert.equal(found.patches[0].excess_m, 3);
  assert.equal(found.patches[0].move_m, -3);
});

test("two cliffs apart are two patches, the larger first", () => {
  const drawn = (i, j) => (i >= 21 && j < 5 ? 12 : i >= 21 && j >= 30 ? 14 : 10);
  const found = groundCliffs(gridOf({ survey: flat, drawn }));
  assert.equal(found.patches.length, 2);
  assert.equal(found.patches[0].excess_m, 4);
  assert.equal(found.patches[1].excess_m, 2);
});

test("a step below the listing bar is not listed; one just past it is", () => {
  const step = (h) => (i) => (i >= 21 ? 10 + h : 10);
  assert.equal(groundCliffs(gridOf({ survey: flat, drawn: step(CLIFF_BARS.list_excess_m - 0.05) })).patches.length, 0);
  assert.equal(groundCliffs(gridOf({ survey: flat, drawn: step(CLIFF_BARS.list_excess_m + 0.05) })).patches.length, 1);
});

test("a face spread over two cells is one patch whose height is the whole face", () => {
  // 2 m a cell over two cells (slope 4): 4 m in all.
  const drawn = (i) => 10 + Math.max(0, Math.min(4, (i - 20) * 2));
  const found = groundCliffs(gridOf({ survey: flat, drawn }));
  assert.equal(found.patches.length, 1);
  assert.equal(found.patches[0].height_m, 4);
  assert.equal(found.patches[0].excess_m, 2);
});

test("the check refuses to pass when it read nothing", () => {
  assert.throws(() => groundCliffs({ gridM: 0.5, forEachVertex: () => {}, vertexElevation: () => 10, surveyElevation: () => 10 }), /read no ground/);
  assert.throws(() => groundCliffs(gridOf({ survey: () => null })), /read no ground/);
});

test("a NaN height fails loudly, naming where", () => {
  const drawn = (i, j) => (i === 5 && j === 7 ? NaN : 10);
  assert.throws(() => groundCliffs(gridOf({ survey: flat, drawn })), /at plan 2\.5, 3\.5 is not a number/);
});

// The real mechanism on the graded field: a road raised 3 m beside a
// building, where the brush has no room (ground-field.mjs: "an anchor
// beside a mask ... the whole difference is taken in that one cell").
function fitOf(strips) {
  const [x, y, z, triangles, triangleWay] = [[], [], [], [], []];
  for (const [key, [x0, x1, low, high]] of Object.entries(strips)) {
    for (const P of [[[x0, -3, low], [x1, -3, low], [x1, 3, high]], [[x0, -3, low], [x1, 3, high], [x0, 3, high]]]) {
      for (const [a, b, c] of P) triangles.push(x.push(a) - 1) && y.push(b) && z.push(c);
      triangleWay.push(key);
    }
  }
  const at = (key, p) => {
    const [x0, x1, low, high] = strips[key];
    return p[0] >= x0 && p[0] <= x1 && Math.abs(p[1]) <= 3 ? low + ((p[1] + 3) / 6) * (high - low) : null;
  };
  return {
    ways: Object.keys(strips).map((key) => ({ source_key: key, width_m: 6 })),
    unbuilt: [],
    mesh: () => ({ x: Float64Array.from(x), y: Float64Array.from(y), z: Float64Array.from(z), triangles: Uint32Array.from(triangles), triangleWay }),
    heightAt: at,
    surfaceAt: (p) => Object.keys(strips).map((key) => at(key, p)).find((v) => v != null) ?? null,
  };
}

// The graded field as groundCliffs reads it: its vertices over x -10..50,
// y -10..25 (the road and the building with room round them), and the
// survey on its grid.
const asCliffField = (field, surface) => ({
  gridM: field.gridM,
  forEachVertex: (fn) => { for (let j = -20; j <= 50; j += 1) for (let i = -20; i <= 100; i += 1) fn(i, j); },
  vertexElevation: field.vertexElevation,
  surveyElevation: surveyOnGrid(surface, FIELD_DEFAULTS.subdivision),
});

test("on the graded field: a road raised against a building is a cliff; the same road in the open is not", () => {
  const surface = { vertexElevation: () => 10 };
  const square = canonicalMultiPolygon([[[[-60, -60], [160, -60], [160, 60], [-60, 60]]]], { round: true });
  const road = [[[0, -3], [40, -3], [40, 3], [0, 3]]];
  const fieldOf = (buildings) => gradedField({ surface, gridM: 1, fit: fitOf({ a: [0, 40, 13, 13] }), lines: { a: [[0, 0], [40, 0]] }, roads: [road], clip: square, buildings });
  const open = fieldOf([]);
  assert.equal(open.gridM, 0.5);
  // The field carries nothing for this check alone.
  assert.equal(open.surveyElevation, undefined);
  assert.equal(open.forEachVertex, undefined);
  assert.equal(groundCliffs(asCliffField(open, surface)).patches.length, 0);
  // A building hard against the road's north side, from y = 3.5.
  const against = fieldOf([canonicalMultiPolygon([[[[5, 3.5], [35, 3.5], [35, 20], [5, 20]]]], { round: true })]);
  const found = groundCliffs(asCliffField(against, surface));
  assert.equal(found.patches.length, 1);
  assert.ok(found.patches[0].excess_m > 2.5, `excess ${found.patches[0].excess_m}`);
  assert.equal(found.patches[0].move_m, 3);
});

// The drawn ground read from a build's tiles: its triangles (plan [x, y, z])
// sampled at the field's grid points.
test("drawn grid: a triangle's heights at the grid points inside it, nothing outside", () => {
  // A plane z = 10 + x over the square 0..2 (two triangles), grid 0.5 m.
  const plane = ([x, y]) => [x, y, 10 + x];
  const tris = [[[0, 0], [2, 0], [2, 2]], [[0, 0], [2, 2], [0, 2]]].map((t) => ({ points: t.map(plane) }));
  const grid = drawnGrid(tris, 0.5);
  assert.equal(grid.gridM, 0.5);
  assert.equal(grid.vertexElevation(2, 2), 11);
  assert.equal(grid.vertexElevation(4, 4), 12);
  assert.equal(grid.vertexElevation(0, 3), 10);
  assert.equal(grid.vertexElevation(5, 0), null);
  assert.equal(grid.vertexElevation(-1, 0), null);
  let n = 0;
  grid.forEachVertex(() => { n += 1; });
  assert.equal(n, 25);
});

test("drawn grid: a sheer step drawn by the mesh is found against a flat survey; a vertical triangle adds no height", () => {
  // Low ground x 0..5, high ground x 5.5..10 (3 m up), joined by a steep
  // strip 5..5.5, and a vertical wall triangle standing at x = 5.
  const quad = (x0, x1, z0, z1) => [[[x0, 0, z0], [x1, 0, z1], [x1, 10, z1]], [[x0, 0, z0], [x1, 10, z1], [x0, 10, z0]]];
  // The wall triangle first (the first triangle over a point gives its
  // height), its plan area under 1e-12 m², as a wall's is when rounded.
  const tris = [[[5, 0, 0], [5, 10, 0], [5 + 5e-14, 5, 30]], ...quad(0, 5, 10, 10), ...quad(5, 5.5, 10, 13), ...quad(5.5, 10, 13, 13)].map((points) => ({ points }));
  const grid = drawnGrid(tris, 0.5);
  assert.equal(grid.vertexElevation(10, 4), 10);
  assert.equal(grid.vertexElevation(10, 0), 10);
  const found = groundCliffs({ ...grid, surveyElevation: () => 10 });
  assert.equal(found.patches.length, 1);
  assert.equal(found.patches[0].excess_m, 3);
});

test("drawn grid: where two triangles overlap, the first gives the height", () => {
  const grid = drawnGrid([{ points: [[0, 0, 1], [1, 0, 1], [1, 1, 1]] }, { points: [[0, 0, 5], [1, 0, 5], [1, 1, 5]] }], 0.5);
  assert.equal(grid.vertexElevation(2, 1), 1);
  assert.equal(Object.hasOwn(grid, "kindAt"), false);
});

test("the survey on a finer grid: on its triangles (south-west to north-east), null where a corner has none", () => {
  // A survey plane z = i + 10 j on its own 1 m grid, read on the 0.5 m grid.
  const plane = { vertexElevation: (i, j) => i + 10 * j };
  const at = surveyOnGrid(plane, 2);
  assert.equal(at(2, 2), 11);
  assert.equal(at(1, 0), 0.5);
  assert.equal(at(0, 1), 5);
  assert.equal(at(1, 1), 5.5);
  // North of the diagonal, on the triangle (0, 0), (0, 1), (1, 1); a plane
  // reads the same on either, so a fold: high at (0, 1) only.
  const fold = { vertexElevation: (i, j) => (i === 0 && j === 1 ? 4 : 0) };
  assert.equal(surveyOnGrid(fold, 4)(1, 3), 2);
  assert.equal(surveyOnGrid(fold, 4)(3, 1), 0);
  const holed = { vertexElevation: (i, j) => (i === 1 && j === 1 ? null : 0) };
  assert.equal(surveyOnGrid(holed, 2)(1, 1), null);
  assert.equal(surveyOnGrid(holed, 2)(1, 0), 0);
});
