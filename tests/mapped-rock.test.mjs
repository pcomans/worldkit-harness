// The rock the map names (docs/GRADING.md, Mapped rock): rock-grid.mjs, rock-mesh.mjs, mapped-rock.mjs.
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";

import { rectangle } from "../pipeline/lib/geometry.mjs";
import { groundCheck, groundCheckFailures } from "../pipeline/lib/ground-check.mjs";
import { boxEchoes } from "../pipeline/lib/ground-hits.mjs";
import { isNaturalRock, mappedRock, openRock } from "../pipeline/lib/mapped-rock.mjs";
import { createProjection } from "../pipeline/lib/projection.mjs";
import { gridAt, rockGrid } from "../pipeline/lib/rock-grid.mjs";
import { meshRock, ROCK_LEVELS } from "../pipeline/lib/rock-mesh.mjs";
import { toSource, WEB_MERCATOR, writeEpt } from "./fixtures/point-cloud.mjs";
import { temporaryDir } from "./helpers.mjs";

// A made-up slope with a knob of rock on it, a bush and a bridge. The ground echoes stop at the knob's foot.
const slope = (x) => 10 + 0.1 * x;
const KNOB = [15, 17], BUSH = [24, 10];
const from = ([a, b], x, y) => Math.hypot(x - a, y - b);
const knob = (x, y) => (from(KNOB, x, y) < 2.5 ? 2 - 0.5 * from(KNOB, x, y) + 0.15 * Math.sin(5 * x) * Math.sin(5 * y) : 0);
const truth = (x, y) => slope(x) + knob(x, y);
const GROUND = 1, MANY = 2;
function echoes({ bridge = false, bush = true } = {}) {
  const points = [];
  for (let x = 0.03; x < 32; x += 0.1) for (let y = 0.03; y < 32; y += 0.1) {
    const inBush = bush && from(BUSH, x, y) < 1.5;
    points.push(x, y, truth(x, y) + (inBush ? 1.2 : 0), inBush ? (Math.round(x * 10) % 2 ? MANY : 0) : knob(x, y) > 0.1 ? 0 : GROUND);
    if (inBush && Math.round(y * 10) % 3 === 0) points.push(x, y, truth(x, y), GROUND | MANY);
    if (bridge && from(KNOB, x, y) < 4) for (let n = 0; n < 3; n += 1) points.push(x, y, 40, 0);
  }
  return Float32Array.from(points);
}
const BOX = [0, 0, 32, 32];

test("a knob the ground echoes leave out is measured, a bush and a bridge are not", () => {
  const grid = rockGrid(echoes({ bridge: true }), BOX);
  for (const [x, y] of [KNOB, [14, 17], [15, 18.5], [5, 5], [28, 20]]) assert.ok(Math.abs(gridAt(grid, grid.z, x, y) - truth(x, y)) < 0.12, `${x}, ${y}: ${gridAt(grid, grid.z, x, y)}, not ${truth(x, y)}`);
  assert.ok(Math.abs(gridAt(grid, grid.z, ...BUSH) - slope(BUSH[0])) < 0.12, `under the bush: ${gridAt(grid, grid.z, ...BUSH)}`);
  assert.ok(gridAt(grid, grid.rocky, 14, 17) > 0 && gridAt(grid, grid.rocky, 19, 17) < 0);
});

test("a ledge with nothing rough near it stays rock, and what the survey did not see is not known", () => {
  const all = echoes({ bush: false }), seen = [];
  for (let k = 0; k < all.length; k += 4) if (all[k] < 20 || all[k] > 26) seen.push(...all.subarray(k, k + 4));
  const grid = rockGrid(Float32Array.from(seen), BOX);
  assert.ok(gridAt(grid, grid.rocky, 31, 31) > 0);
  assert.ok(Number.isNaN(gridAt(grid, grid.z, 23, 16)));
  // Rough ground beside it: what lies there is no ledge, and still no earth.
  const rough = Float32Array.from(seen);
  for (let k = 0; k < rough.length; k += 4) rough[k + 2] += 0.3 * Math.sin(5 * rough[k]) * Math.sin(5 * rough[k + 1]);
  const beside = rockGrid(rough, BOX);
  for (let x = 18; x < 28; x += 0.25) assert.ok(gridAt(beside, beside.rocky, x, 16) > 0, `${x}`);
});

test("a square that stands off all round it is not a slit or a spike in the rock, a cleft is kept", () => {
  const face = (x) => 6 * Math.min(1, Math.max(0, (x - 10) / 3)), cleft = (y) => (Math.abs(y - 24) < 0.6 ? 1.5 : 0);
  const points = [];
  for (let x = 0.03; x < 32; x += 0.1) for (let y = 0.03; y < 32; y += 0.1) {
    const stray = Math.abs(y - 16) > 0.12 ? 0 : Math.abs(x - 11.5) < 0.12 ? -2 : Math.abs(x - 20) < 0.12 ? 2 : 0;
    points.push(x, y, face(x) - (x > 14 ? cleft(y) : 0) + stray, GROUND);
  }
  const grid = rockGrid(Float32Array.from(points), BOX);
  for (const [x, y] of [[11.5, 16], [20, 16], [12.5, 8], [20, 24], [20, 8]]) {
    const z = face(x) - (x > 14 ? cleft(y) : 0);
    assert.ok(Math.abs(gridAt(grid, grid.z, x, y) - z) < 0.3, `${x}, ${y}: ${gridAt(grid, grid.z, x, y)}, not ${z}`);
  }
});

test("where bushes take up much of the rock its measured shape does not count, and no flat there is earth", () => {
  // Bare in the west and under one large bush in the east, whose top is 2 m up. Rough in the south, even in the north.
  const points = [], ground = (x, y) => slope(x) + (y < 12 ? 0.3 : 0) * Math.sin(5 * x) * Math.sin(5 * y);
  for (let x = 0.03; x < 64; x += 0.1) for (let y = 0.03; y < 32; y += 0.1) {
    const bush = x > 32;
    points.push(x, y, ground(x, y) + (bush ? 2 : 0), bush ? MANY : GROUND);
    if (bush && Math.round(y * 10) % 3 === 0) points.push(x, y, ground(x, y), GROUND | MANY);
  }
  const grid = rockGrid(Float32Array.from(points), [0, 0, 64, 32]), sure = (x) => gridAt(grid, grid.sure, x, 16);
  assert.ok(sure(20) > 0.99, `beside no bush: ${sure(20)}`);
  for (const x of [32, 40, 50]) assert.equal(sure(x), 0, `${x}`);
  assert.ok(gridAt(grid, grid.rocky, 20, 16) < 0, "earth beside no bush");
  for (const x of [32, 40, 50]) assert.ok(gridAt(grid, grid.rocky, x, 16) > 0, `earth at ${x}`);
  // It fades over metres: no upright step where the bush begins.
  for (let x = 20; x < 40; x += 0.5) assert.ok(Math.abs(sure(x) - sure(x + 0.5)) < 0.25, `from ${x}: ${sure(x)} to ${sure(x + 0.5)}`);
});

// A crag with steep sides, 8 m over level ground, its ground echoes only at the foot; the laser saw its sides too.
const crag = (x, y) => Math.min(8, Math.max(0, 8 * (11 - Math.hypot(x - 16, y - 16))));
function cragEchoes({ tree = false, unseen = () => false } = {}) {
  const points = [];
  for (let x = 0.03; x < 32; x += 0.1) for (let y = 0.03; y < 32; y += 0.1) {
    if (unseen(x, y)) continue;
    const z = crag(x, y), crown = tree && Math.hypot(x - 16, y - 16) < 2;
    points.push(x, y, z + (crown ? 1.5 + (Math.round(y * 10) % 5) : 0), crown ? (Math.round(x * 10) % 2 ? MANY : 0) : z > 0 ? 0 : GROUND);
  }
  return Float32Array.from(points);
}

test("a crag higher than one step is climbed, a tree on it far from any ground echo is not taken for rock", () => {
  const bare = rockGrid(cragEchoes(), BOX), grown = rockGrid(cragEchoes({ tree: true }), BOX);
  for (const [x, y] of [[16, 16], [16, 20], [24, 16], [25.5, 16], [2, 2]]) assert.ok(Math.abs(gridAt(bare, bare.z, x, y) - crag(x, y)) < 0.3, `${x}, ${y}: ${gridAt(bare, bare.z, x, y)}, not ${crag(x, y)}`);
  assert.ok(!(gridAt(grown, grown.z, 16, 16) > 8.5), `under the tree: ${gridAt(grown, grown.z, 16, 16)}`);
  assert.ok(Math.abs(gridAt(grown, grown.z, 16, 22) - 8) < 0.1);
});

test("a height counts less and less towards ground the survey did not see", () => {
  const unseen = (x, y) => x > 14 && x < 18 && y > 14 && y < 18;
  const area = rockArea(rectangle(4, 4, 28, 28)), rock = mappedRock({ open: [{ area, open: area.shape }], grids: [rockGrid(cragEchoes({ unseen }), BOX)], moved: () => 0 });
  const heights = Array.from({ length: 61 }, (_, k) => rock.height(10_000 + k * 100, 16_000, 5));
  assert.equal(heights[60], 5);
  assert.ok(Math.abs(heights[0] - 8) < 0.1);
  heights.slice(1).forEach((z, k) => assert.ok(Math.abs(z - heights[k]) < 1.5, `a step of ${z - heights[k]} m at ${10 + k / 10}`));
});

test("two blocks that see a rock from other boxes measure it alike", () => {
  const all = cragEchoes(), [one, two] = [rockGrid(all, BOX), rockGrid(all, [-3.1, -7.3, 40, 33])];
  for (let x = 1.1; x < 31; x += 0.9) for (let y = 1.1; y < 31; y += 0.9) {
    assert.equal(gridAt(one, one.z, x, y), gridAt(two, two.z, x, y), `the height at ${x}, ${y}`);
    // Whether a flat is a ledge is decided from the 8 m about it: only where both boxes hold them.
    if (Math.max(Math.abs(x - 16), Math.abs(y - 16)) < 6) assert.equal(gridAt(one, one.rocky, x, y), gridAt(two, two.rocky, x, y), `rock at ${x}, ${y}`);
  }
});

const rockArea = (shape, natural = "bare_rock") => ({ material: "area_rock", feature: { source_key: "w1", tags: { natural } }, shape });
const OUTLINE = rectangle(8, 9, 24, 23);
const rockOf = () => mappedRock({ open: openRock({ areas: [rockArea(OUTLINE)], over: [], clip: rectangle(0, 0, 32, 32) }), grids: [rockGrid(echoes(), BOX)], moved: () => 0.5 });
/** The slope as a tile's mesh of `step`-metre squares, half a metre raised by the grading. */
function tile([x0, y0, x1, y1], step) {
  const vertices = [], triangles = [], at = new Map();
  const v = (x, y) => { const id = `${x},${y}`; if (!at.has(id)) { at.set(id, vertices.length); vertices.push({ point: [x * 1000, y * 1000], height: slope(x) + 0.5 }); } return at.get(id); };
  for (let x = x0; x < x1; x += step) for (let y = y0; y < y1; y += step) {
    const key = x >= 8 && x < 24 && y >= 9 && y < 23 ? "area:w1" : "terrain", [a, b, c, d] = [v(x, y), v(x + step, y), v(x + step, y + step), v(x, y + step)];
    triangles.push({ key, corners: [a, b, c] }, { key, corners: [a, c, d] });
  }
  return { bounds: [x0, y0, x1, y1].map((m) => m * 1000), vertices, triangles };
}
const settled = (mesh, level) => { meshRock(mesh, rockOf(), { level, keepOff: [2, 2, 2, 2] }); return mesh; };
/** The mesh's height at a plan point (m). */
function heightIn({ vertices, triangles }, x, y) {
  for (const { corners } of triangles) {
    const [a, b, c] = corners.map((v) => vertices[v]), [p, q, r] = [a, b, c].map(({ point }) => point.map((m) => m / 1000));
    const area = (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]);
    const s = ((x - p[0]) * (r[1] - p[1]) - (y - p[1]) * (r[0] - p[0])) / area, t = ((q[0] - p[0]) * (y - p[1]) - (q[1] - p[1]) * (x - p[0])) / area;
    if (s >= 0 && t >= 0 && s + t <= 1) return a.height + s * (b.height - a.height) + t * (c.height - a.height);
  }
  return NaN;
}

test("the ground takes the knob's shape on top of the grading, and nothing round the rock moves", () => {
  const mesh = settled(tile([0, 0, 32, 32], 1), 0), before = tile([0, 0, 32, 32], 1);
  for (let x = 12.3; x < 18; x += 0.7) for (let y = 14.2; y < 20; y += 0.7) if (Math.abs(from(KNOB, x, y) - 2.5) > 0.4) assert.ok(Math.abs(heightIn(mesh, x, y) - truth(x, y) - 0.5) < 0.25, `${x}, ${y}: ${heightIn(mesh, x, y)}, not ${truth(x, y) + 0.5}`);
  for (const [x, y] of [[8, 15.5], [16.5, 9], [4, 4], [24, 20.5], [28.3, 9.1]]) assert.ok(Math.abs(heightIn(mesh, x, y) - heightIn(before, x, y)) < 1e-6);
  const keyAt = (x, y) => mesh.triangles.find((t) => t.corners.every((_, k) => { const [p, q] = [mesh.vertices[t.corners[k]].point, mesh.vertices[t.corners[(k + 1) % 3]].point]; return (q[0] - p[0]) * (y * 1000 - p[1]) - (q[1] - p[1]) * (x * 1000 - p[0]) >= 0; })).key;
  assert.deepEqual([keyAt(14.1, 17.1), keyAt(20.1, 17.1), keyAt(4.1, 4.2)], ["area:w1", "earth", "terrain"]);
  assert.ok(mesh.triangles.length < 9000, `${mesh.triangles.length} triangles`);
  const far = ROCK_LEVELS.map((_, level) => settled(tile([0, 0, 32, 32], 2), level).triangles.length);
  assert.ok(far[0] > 1.3 * far[1] && far[1] > 1.2 * far[2], `${far}`);
});

test("a knob no edge of the mesh runs over is found inside its triangle", () => {
  const mesh = tile([3, -3, 35, 29], 32);
  assert.equal(mesh.triangles.length, 2);
  assert.ok(Math.abs(heightIn(settled(mesh, 0), ...KNOB) - truth(...KNOB) - 0.5) < 0.25);
});

test("a triangle too thin for its new corners, rounded to the millimetre, is not turned over", () => {
  // 13 mm thick over its short edge, 1 mm over its long one.
  const point = (x, y) => ({ point: [x, y], height: slope(x / 1000) + 0.5 });
  const thin = [[14_000, 17_000], [14_600, 17_001], [22_000, 17_026]];
  const mesh = { bounds: [0, 0, 32_000, 32_000], vertices: thin.map((p) => point(...p)), triangles: [{ key: "area:w1", corners: [0, 1, 2] }] };
  meshRock(mesh, rockOf(), { level: 0, keepOff: [2, 2, 2, 2] });
  for (const { corners } of mesh.triangles) {
    const [[ax, ay], [bx, by], [cx, cy]] = corners.map((v) => mesh.vertices[v].point);
    assert.ok((bx - ax) * (cy - ay) - (by - ay) * (cx - ax) > 0, `${corners.map((v) => mesh.vertices[v].point.join(" "))}`);
  }
});

test("rock that ends upright over the sea opens no gap along the shore, and the sea stays flat", () => {
  const line = 17_000, end = 32_000;
  // The second time the survey has the rock's foot under the water.
  for (const [water, shore] of [[5, (x) => slope(x) + 0.5], [13, () => 13.2]]) for (const level of [0, 1, 2]) {
    // The land over the line and the sea under it, each with its own corners on the line, and the strip between them.
    const land = [[0, line], [12_000, line], [18_000, line], [end, line], [end, end], [0, end]], sea = [[0, line], [12_000, line], [18_000, line], [end, line], [0, 0], [end, 0]];
    const mesh = {
      bounds: [0, 0, end, end],
      vertices: [...land.map(([x, y]) => ({ point: [x, y], height: shore(x / 1000) })), ...sea.map((point) => ({ point, height: water }))],
      triangles: [
        ...[[0, 1, 5], [1, 2, 5], [2, 4, 5], [2, 3, 4]].map((corners) => ({ key: "area:w1", corners })),
        ...[[7, 6, 10], [8, 7, 10], [8, 10, 11], [9, 8, 11]].map((corners) => ({ key: "sea:outside", corners })),
        ...[0, 1, 2].flatMap((a) => [[a, a + 7, a + 1], [a, a + 6, a + 7]]).map((corners) => ({ key: "skirt", corners })),
      ],
    };
    const failures = () => { const check = groundCheck(); check.add(mesh); return groundCheckFailures(check.result()); };
    assert.deepEqual(failures(), []);
    meshRock(mesh, rockOf(), { level, keepOff: [2, 2, 2, 2] });
    assert.ok(mesh.triangles.length > 14);
    assert.deepEqual(failures(), [], `level ${level}, water at ${water} m`);
    assert.ok(mesh.triangles.filter((t) => t.key === "sea:outside").every((t) => t.corners.every((v) => mesh.vertices[v].height === water)));
  }
});

test("scree keeps the terrain's shape, beside bare rock too", () => {
  assert.deepEqual(openRock({ areas: [rockArea(OUTLINE, "scree")], over: [], clip: rectangle(0, 0, 32, 32) }), []);
  const scree = { material: "area_rock", feature: { source_key: "w3", tags: { natural: "scree" } }, shape: rectangle(16, 10, 24, 23) };
  const bare = rockArea([[[[8, 9], [24, 9], [24, 10], [16, 10], [16, 23], [8, 23]]]]);
  const open = openRock({ areas: [bare, scree], over: [], clip: rectangle(0, 0, 32, 32) });
  const mesh = tile([0, 0, 32, 32], 1);
  for (const t of mesh.triangles) if (t.key === "area:w1" && t.corners.every((v) => mesh.vertices[v].point[0] >= 16_000 && mesh.vertices[v].point[1] >= 10_000)) t.key = "area:w3";
  meshRock(mesh, mappedRock({ open, grids: open.map(() => rockGrid(echoes(), BOX)), moved: () => 0.5 }), { level: 0, keepOff: [2, 2, 2, 2] });
  // The knob reaches into it, and is not measured there.
  for (const { point: [x, y], height } of mesh.vertices) if (x >= 16_000 && y >= 10_000) assert.ok(Math.abs(height - slope(x / 1000) - 0.5) < 1e-6, `${x}, ${y}: ${height}`);
  const earth = mesh.triangles.filter((t) => t.key === "earth").map((t) => t.corners.map((v) => mesh.vertices[v].point));
  assert.ok(earth.length > 0 && earth.every((points) => points.every(([x]) => x <= 16_000) || points.every(([, y]) => y <= 10_000)));
});

test("tiles of any two levels meet along a side that runs over the knob", () => {
  for (const [west, east] of [[0, 0], [0, 1], [2, 0], [1, 2]]) {
    const check = groundCheck();
    check.add({ name: "west", ...settled(tile([0, 0, 16, 32], 2), west) });
    check.add({ name: "east", ...settled(tile([16, 0, 32, 32], 2), east) });
    assert.deepEqual(groundCheckFailures(check.result()), [], `levels ${west} and ${east}`);
  }
});

test("a path, a building and a smaller lawn on the rock keep their ground, a breakwater is not measured", () => {
  const lawn = { material: "area_park", feature: { source_key: "w2", tags: {} }, shape: rectangle(10, 11, 13, 13) }, big = { ...lawn, shape: rectangle(0, 0, 32, 32) };
  const open = openRock({ areas: [lawn, rockArea(OUTLINE), big], over: rectangle(18, 0, 20, 32), clip: rectangle(0, 0, 32, 32) });
  const rock = mappedRock({ open, grids: [rockGrid(echoes(), BOX)], moved: () => 0 });
  for (const [x, y] of [[12, 12], [19, 15], [2, 2], [18.01, 15]]) assert.equal(rock.weight(x * 1000, y * 1000), 0, `${x}, ${y}`);
  for (const [x, y] of [[15, 17], [17, 15], [21, 15]]) assert.equal(rock.weight(x * 1000, y * 1000), 1, `${x}, ${y}`);
  assert.ok(!isNaturalRock({ material: "area_rock", feature: { tags: { man_made: "breakwater" } } }));
});

test("every echo over a box is read from the place's point cloud, noise left out", async () => {
  const dir = temporaryDir(), placePath = join(dir, "place.json"), origin = { lon: -30, lat: 40 }, projection = createProjection(origin), boxes = [[0, 0, 10, 10], [20, 20, 30, 30]];
  writeFileSync(placePath, "{}");
  const read = () => boxEchoes({ placePath, origin, boxes });
  assert.match((await read()).reason, /no declared point cloud/u);
  const points = [];
  for (let east = 0.3; east < 40; east += 1) for (let north = 0.3; north < 40; north += 1) points.push({ east, north, z: 5, cls: 2, gps: 0 }, { east, north, z: 6, cls: 1, returns: 3, gps: 0 }, { east, north, z: 25, cls: 7, gps: 0 }, { east, north, z: 25, cls: 1, withheld: true, gps: 0 });
  writeEpt(join(dir, "cloud"), toSource(points, projection, WEB_MERCATOR));
  writeFileSync(join(dir, "sources.json"), JSON.stringify({ point_cloud: { folder: "cloud", datum: { horizontal: "WGS 84", vertical: "NAVD88" }, nodes: 2 } }));
  const { echoes: lists } = await read();
  assert.deepEqual(lists.map((list) => list.length / 4), [200, 200]);
  for (const list of lists) for (let k = 0; k < list.length; k += 4) assert.ok(list[k + 3] === 1 ? Math.abs(list[k + 2] - 5) < 0.01 : list[k + 3] === 2 && Math.abs(list[k + 2] - 6) < 0.01);
});
