import assert from "node:assert/strict";
import test from "node:test";
import { Worker } from "node:worker_threads";

import { ClipType, UNITS_PER_METRE, clipPaths, frameOf, intersect, toPaths } from "../pipeline/lib/booleans.mjs";
import { area, rectangle } from "../pipeline/lib/geometry.mjs";
import { CUT } from "../pipeline/lib/far-mesh.mjs";
import { cutTriangles, partitionBand, partitionGround } from "../pipeline/lib/ground-partition.mjs";
import { tiledUnionArea, unionArea } from "./area-check.mjs";
import { assertTiles, inConvex, outlineLength, partitionChunkTriangles, partitionTriangles, shownAreas } from "./helpers.mjs";

const shown = (result, gridM) => {
  const areas = new Map();
  for (const [id, triangles] of partitionTriangles(result, gridM)) {
    areas.set(id, triangles.reduce((sum, [a, b, c]) => sum + ((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])) / 2, 0));
  }
  return areas;
};

test("a result fed back in, in another whole-metre frame, is the same lattice points", () => {
  // A slanted cut makes computed crossings; read in a frame 37 m further
  // west they are the same integers, offset by 37 m exactly.
  const result = intersect([[[[0.1234567, 0.3], [9.87654321, 1.1], [5.5, 8.123456789]]]], rectangle(2, 0, 7, 3.3333));
  const frame = frameOf([result]);
  const moved = toPaths(result, [frame[0] - 37, frame[1]]);
  const here = toPaths(result, frame);
  assert.deepEqual(moved, here.map((path) => path.map(({ x, y }) => ({ x: x + 37 * UNITS_PER_METRE, y }))));
  for (const point of here.flat()) assert.ok(Number.isSafeInteger(point.x) && Number.isSafeInteger(point.y));
  // Cut again where nothing changes, it comes back bit for bit.
  assert.deepEqual(intersect(result, rectangle(-40, -40, 40, 40)), result);
});

test("a hole is a hole whichever way its ring turns", () => {
  // The hole given counter-clockwise, like its outer ring: NonZero alone
  // would count it twice and fill it.
  const yard = [[[[0, 0], [10, 0], [10, 10], [0, 10]], [[3, 3], [7, 3], [7, 7], [3, 7]]]];
  assert.equal(area(intersect(yard, rectangle(-1, -1, 11, 11))), 84);
  const layers = [{ id: "area:a", parts: [yard] }];
  const areas = shown(partitionGround({ clip: rectangle(-2, -2, 12, 12), layers, gridM: 1, chunkCells: 16 }), 1);
  assert.ok(Math.abs(areas.get("area:a") - 84) < 1e-9 && Math.abs(areas.get("terrain") - (196 - 84)) < 1e-9, JSON.stringify([...areas]));
});

test("a multipolygon's overlapping polygons count as one region in every operation", () => {
  const overlapping = [...rectangle(0, 0, 4, 4), ...rectangle(2, 2, 6, 6)];
  assert.equal(area(intersect(overlapping, rectangle(1, 1, 5, 5))), 14);
  const frame = [0, 0];
  const metres = (polygons) => polygons.map((polygon) => polygon.map((path) => path.map(({ x, y }) => [x / UNITS_PER_METRE, y / UNITS_PER_METRE])));
  assert.equal(area(metres(clipPaths(ClipType.Difference, toPaths(rectangle(0, 0, 6, 6), frame), toPaths(overlapping, frame)))), 8);
});

// polygon-clipping 0.15.7 never returned from the difference of a 1 m
// terrain triangle and the sliver of a road ribbon touching its north-east
// corner, which a cell's partition makes. It stopped a real build. Run in a
// worker, so a hang fails the test instead of stopping npm test.
const HANG_SLIVER = [[[[0.9662937801495843, 0.9662937801495559], [1, 1], [0.9839859718532011, 1]]]];

function inWorker(code, ms) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(code, { eval: true });
    const timer = setTimeout(() => {
      worker.terminate();
      reject(new Error(`no result in ${ms} ms`));
    }, ms);
    worker.on("message", (message) => {
      clearTimeout(timer);
      worker.terminate();
      resolve(message);
    });
    worker.on("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
  });
}

test("the hang repro: its ground cell comes back, right", async () => {
  const url = (path) => JSON.stringify(new URL(path, import.meta.url).href);
  const result = await inWorker(`
    const { parentPort } = require("node:worker_threads");
    Promise.all([import(${url("../pipeline/lib/ground-partition.mjs")}), import(${url("../pipeline/lib/geometry.mjs")})])
      .then(([{ partitionGround }, { rectangle }]) => {
        const sliver = ${JSON.stringify(HANG_SLIVER)};
        const ground = partitionGround({ clip: rectangle(-1, -1, 2, 2), layers: [{ id: "road:vehicle", parts: [sliver] }], gridM: 1, chunkCells: 4 });
        parentPort.postMessage({ chunks: ground.chunks.size });
      });
  `, 20000);
  assert.ok(result.chunks > 0);
});

// Partitions the layers on a flat 1 m grid and checks the result without a
// polygon library: every chunk's triangles tile its part of the clip
// polygon, and each layer shows the area precedence gives it, to within
// the millimetre rounding along the outlines.
function assertPartition(clip, layers, chunkCells = 4) {
  const ground = partitionGround({ clip, layers, gridM: 1, chunkCells });
  const S = chunkCells;
  for (const [key, chunk] of ground.chunks) {
    const { x, z } = chunk;
    const triangles = partitionChunkTriangles(chunk, 1).map(({ mm }) => mm.map((point) => point.map((value) => value / 1000)));
    assertTiles(triangles, inConvex(clip, rectangle(x * S, -(z + 1) * S, (x + 1) * S, -z * S)[0][0]), `chunk ${key}`);
  }
  const expected = shownAreas(layers, clip);
  const slack = 0.001 * [clip, ...layers.flatMap((layer) => layer.parts)].reduce((sum, shape) => sum + outlineLength(shape), 0) + 1e-6;
  for (const [id, areaShown] of shown(ground, 1)) assert.ok(Math.abs(areaShown - expected.get(id)) <= slack, `${id} shows ${areaShown} m², precedence gives ${expected.get(id)} m²`);
}

test("a crossing within a unit of a hot pixel's corner tiles", () => {
  // Built in 2³⁶ units per metre from the cell's origin: a road edge S and
  // an area edge E cross at X, 0.06 and 0.07 units inside the south-west
  // corner of the hot pixel (2, 10) mm, where E has a vertex. S clips that
  // corner. Clipper truncates X to the point below and left of the corner,
  // so the area's and the terrain's regions hold S cut at a point off S,
  // outside the pixel, while the road's region holds S whole. This stopped
  // the build until each cell's regions were made to share their segments
  // (joinCrossings).
  const m = ([x, y]) => [x / 2 ** 36, y / 2 ** 36];
  const s = (base, k) => [base[0] + 3 * k, base[1] - 4 * k]; // along S, through X = (171798691.9, 721554505.8)
  const e = (base, k) => [base[0] + k, base[1] + 2 * k]; // along E
  const onS = [171798694, 721554503];
  const inPixel = [171798692, 721554506]; // on E, in pixel (2, 10) mm
  const road = [[[s(onS, -1e7), s(onS, 1e7), [onS[0] - 4e7, onS[1] - 3e7]].map(m)]];
  const area = [[[inPixel, e(inPixel, -1e7), [inPixel[0] + 2e7, inPixel[1] + 1e7]].map(m)]];
  assertPartition(rectangle(-1, -1, 2, 2), [{ id: "road:vehicle", parts: [road] }, { id: "area:a", parts: [area] }]);
});

test("two areas sharing an edge on a pixel's side tile", () => {
  // Their shared edge runs north at x = 4.0005 m: half a millimetre off the
  // cell edge, on the side between two columns of hot pixels (in Clipper's
  // units a hair west of it). Its vertices and the edge itself must go to
  // the same column; this stopped the build while the snap tested segments
  // against a pixel pulled in by a band and vertices against the pixel.
  const clip = rectangle(0, 0, 8, 8);
  for (const x of [4.0005, 4.0015, 3.9995]) {
    const a = rectangle(1, 0.5, x, 7.5);
    const b = rectangle(x, 0.2, 7, 7.7);
    assertPartition(clip, [{ id: "area:a", parts: [a] }, { id: "area:b", parts: [b] }]);
    assertPartition(clip, [{ id: "area:b", parts: [b] }, { id: "area:a", parts: [a] }], 1);
  }
});

test("one layer's polygons meeting under a millimetre from a cell's corner tile", () => {
  // Two thin triangles of one layer sharing an edge whose ends are not on
  // millimetres, cut by the cell at (120, 156): Clipper returned one of
  // their pieces in the cell as a hole of the other, a sliver 0.1 mm wide
  // at the corner, and the cell did not tile (a trial of the far levels'
  // sea on a real beach). Clipper left the two pieces unjoined, one nested
  // in the other as if a hole (booleans.mjs, clipPaths).
  const a = [[[417.3889999999956, 160], [120.01950427299016, 156.0209538522904], [119.99242218097788, 156]]];
  const b = [[[120.01950427299016, 156.0209538522904], [116.76790324533067, 156], [119.99242218097788, 156]]];
  assertPartition(rectangle(100, 140, 140, 180), [{ id: "area:a", parts: [[a, b]] }], 32);
});

test("a place 200 km from its origin tiles", () => {
  // Forty thin ribbons crossing in one cell, in four layers: many points
  // per chunk mesh, far from the origin (mesh point keys are chunk-local).
  const [ox, oy] = [200000, 200000];
  let state = 5;
  const random = () => (state = (state * 1664525 + 1013904223) >>> 0) / 2 ** 32;
  const ribbons = Array.from({ length: 40 }, () => {
    const [turn, width] = [random() * Math.PI, 0.002 + random() * 0.03];
    const [cx, cy] = [ox + 2.5 + (random() - 0.5) * 0.4, oy + 2.5 + (random() - 0.5) * 0.4];
    const [dx, dy, nx, ny] = [Math.cos(turn) * 3, Math.sin(turn) * 3, -Math.sin(turn) * width, Math.cos(turn) * width];
    return [[[cx - dx - nx, cy - dy - ny], [cx + dx - nx, cy + dy - ny], [cx + dx + nx, cy + dy + ny], [cx - dx + nx, cy - dy + ny]]];
  });
  const layers = ["road:a", "road:b", "area:c", "area:d"].map((id, at) => ({ id, parts: [ribbons.slice(at * 10, at * 10 + 10)] }));
  assertPartition(rectangle(ox - 0.5, oy - 0.5, ox + 6.5, oy + 6.5), layers);
});

test("a polygon farther than Clipper's integers reach from its frame stops the call", () => {
  // At 2³⁶ units per metre a coordinate is an exact integer up to 2⁵³
  // units, 131 km from the frame's origin.
  const long = [[[[0, 0], [140000, 0], [140000, 1], [0, 1]]]];
  assert.throws(() => intersect(long, rectangle(0, 0, 1, 1)), /a polygon reaches more than 131\.072 km from the frame at 0, 0/);
});

test("unionArea measures overlapping polygons, holes and crossings without a polygon library", () => {
  assert.equal(unionArea([]), 0);
  assert.equal(unionArea([rectangle(0, 0, 4, 4)]), 16);
  // Two squares overlapping by a 2 m square, in one multipolygon and in two.
  assert.equal(unionArea([[...rectangle(0, 0, 4, 4), ...rectangle(2, 2, 6, 6)]]), 28);
  assert.equal(unionArea([rectangle(0, 0, 4, 4), rectangle(2, 2, 6, 6)]), 28);
  // A hole, whichever way its ring turns, and a square inside it.
  const holed = (hole) => [[[[0, 0], [10, 0], [10, 10], [0, 10]], hole]];
  assert.equal(unionArea([holed([[3, 3], [7, 3], [7, 7], [3, 7]])]), 84);
  assert.equal(unionArea([holed([[3, 3], [3, 7], [7, 7], [7, 3]])]), 84);
  assert.equal(unionArea([holed([[3, 3], [7, 3], [7, 7], [3, 7]]), rectangle(4, 4, 6, 6)]), 88);
  // Two equilateral triangles turned half a turn apart: a hexagram, 4/3 of
  // either triangle (each point is a ninth of one).
  const r = 2;
  const triangle = (turn) => [[[0, 1, 2].map((k) => [r * Math.cos(turn + (2 * Math.PI * k) / 3), r * Math.sin(turn + (2 * Math.PI * k) / 3)])]];
  const star = (4 / 3) * area(triangle(0));
  assert.ok(Math.abs(unionArea([triangle(Math.PI / 2), triangle(-Math.PI / 2)]) - star) < 1e-12);
  // Many slivers fanned around a point, against the tiled measure.
  const fan = Array.from({ length: 30 }, (_, k) => [[[[0, 0], [5 * Math.cos(k / 10), 5 * Math.sin(k / 10)], [5 * Math.cos(k / 10 + 0.3), 5 * Math.sin(k / 10 + 0.3)]]]]);
  assert.ok(Math.abs(unionArea(fan) - tiledUnionArea(fan)) < 1e-9);
});

test("a partition cut in bands of rows is the whole one, cell for cell, wherever the bands meet", () => {
  // Shapes crossing many rows at every slope, some off the millimetre grid's
  // easy lines, so that cells either side of a band's edge share cut sides.
  const star = (cx, cy, r, points, turn) => [[Array.from({ length: points }, (_, k) => {
    const [reach, at] = [k % 2 ? r : r * 0.55, turn + (k / points) * 2 * Math.PI];
    return [Math.round((cx + reach * Math.cos(at)) * 1000) / 1000, Math.round((cy + reach * Math.sin(at)) * 1000) / 1000];
  })]];
  const layers = [star(22, 25, 17, 10, 0.2), star(38, 31, 21, 14, 0.7), star(12, 44, 11, 6, 1.1), star(47, 9, 12, 8, 0.4)]
    .map((polygons, k) => ({ id: `area:${k}`, owner: 10 + 3 * k, parts: [polygons] }));
  // One layer of overlapping polygons that start on different rows.
  layers.push({ id: "road:vehicle", owner: 40, parts: [star(30, 40, 24, 9, 0.1), star(33, 22, 20, 7, 0.9), star(26, 30, 26, 11, 0.5), star(35, 14, 13, 5, 0.3)] });
  const [columns, rows, gridM] = [16, 16, 4];
  const cut = (size) => {
    const cells = [];
    for (let first = 0; first < rows; first += size) {
      const end = Math.min(rows, first + size);
      const owner = new Int32Array((end - first) * columns);
      const { words } = partitionBand({ clip: rectangle(1, 1, 61, 62), layers, terrain: 99, gridM, columns, rows: [first, end], owner });
      cells.push(...Array.from(owner, (code) => (code <= CUT ? cutTriangles(words, code) : code)));
    }
    return cells;
  };
  const whole = cut(rows);
  assert.ok(whole.filter((cell) => typeof cell === "object").length > 60, "the place has cut cells");
  assert.deepEqual([...new Set(whole.flatMap((cell) => (typeof cell === "object" ? cell.map((t) => t.owner) : cell)))].sort((a, b) => a - b), [-1, 10, 13, 16, 19, 40, 99].filter((o) => o >= 0 || whole.includes(o)));
  for (const size of [1, 3, 7]) assert.deepEqual(cut(size), whole, `bands of ${size} rows`);
});
