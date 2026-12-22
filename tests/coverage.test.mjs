import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";

import { bounds, pointInRing, rectangle, ribbonParts } from "../pipeline/lib/geometry.mjs";
import { partitionGround } from "../pipeline/lib/ground-partition.mjs";
import { assertTiles, outlineLength, partitionTriangles, shownAreas } from "./helpers.mjs";

// The ground partition (ground-partition.mjs), which the real build's
// quarters and cells are cut by: each case's triangles tile its shape with
// no crack, overlap or T-junction. (The real build's ground, read back
// from its tiles, is checked in tests/synthetic-build.test.mjs.)

const key = (point) => `${point[0]},${point[1]}`;
const near = (actual, expected, tolerance, label) =>
  assert.ok(Math.abs(actual - expected) <= tolerance, `${label}: ${actual}, expected ${expected} ± ${tolerance}`);

test("a vertex the triangulator drops from a straight boundary is put back (no T-junction)", () => {
  // A small area whose base lies on the long straight top edge of a road:
  // the road's ring holds the area's base corners as collinear points. A
  // second area inside the road makes a hole in it, and earcut drops
  // collinear points from a polygon with holes; the partition must put them
  // back.
  const partition = partitionGround({
    clip: rectangle(0, 0, 8, 8),
    layers: [
      { id: "area:w1", parts: [[[[[5.5, 1], [7.5, 1], [6.5, 1.8]]]]] },
      { id: "area:w2", parts: [rectangle(5, 0.5, 5.2, 0.7)] },
      { id: "road:vehicle", parts: [rectangle(4.2, 0.4, 7.9, 1)] },
    ],
    gridM: 4,
    chunkCells: 32,
  });
  const triangles = [...partitionTriangles(partition, 4).values()].flat();
  const vertices = new Map(triangles.flat().map((point) => [key(point), point]));
  for (const [a, b, c] of triangles) {
    for (const [p, q] of [[a, b], [b, c], [c, a]]) {
      for (const v of vertices.values()) {
        if (key(v) === key(p) || key(v) === key(q)) continue;
        const cross = (q[0] - p[0]) * (v[1] - p[1]) - (q[1] - p[1]) * (v[0] - p[0]);
        const along = (v[0] - p[0]) * (q[0] - p[0]) + (v[1] - p[1]) * (q[1] - p[1]);
        const inside = Math.abs(cross) < 1e-9 && along > 0 && along < (q[0] - p[0]) ** 2 + (q[1] - p[1]) ** 2;
        assert.ok(!inside, `vertex ${key(v)} lies inside edge ${key(p)}–${key(q)}`);
      }
    }
  }
});

// Partition cases on a 4 m grid.
const partitionOf = (layers) => partitionGround({ clip: rectangle(-20, -28, 8, 8), layers, gridM: 4, chunkCells: 32 });
const groundTriangles = (result, gridM = 4) => [...partitionTriangles(result, gridM).values()].flat();

// A road edge 2 cm from a grid vertex: polyclip-ts threw "Unable to
// complete output ring" on the difference of it from a terrain triangle.
const ROAD_NEAR_VERTEX = [[[[-15.622034935999016, -23.622034935999014], [-12, -23.436844854808257], [-12, -20.019119348626354], [-12.020364871163146, -20.020364871163146]]]];

test("a road edge 2 cm from a grid vertex builds and tiles", () => {
  const layers = [{ id: "road:vehicle", parts: [ROAD_NEAR_VERTEX] }];
  assertLayerAreas(partitionOf(layers), layers, rectangle(-20, -28, 8, 8), "near-vertex road");
});


test("hot pixels near a grid edge are shared with the triangle across it", () => {
  // A road whose sharp end points at a grid edge of cell (0, 0) and stops
  // 0.3 mm short of it, on either side of its diagonal, of the grid line
  // north = 4 and of the grid line east = 4: the end's pixel lies on the
  // edge. The triangle across has no road; unless the pixel is shared
  // across the edge, it keeps a straight edge where the road's triangle has
  // a vertex, a T-junction.
  const s = Math.SQRT1_2;
  const ends = {
    // [end, unit direction along the edge, unit normal towards the road]
    "diagonal, south-east side": [[0.8042, 0.8038], [s, s], [s, -s]],
    "diagonal, north-west side": [[0.8038, 0.8042], [s, s], [-s, s]],
    "north = 4, south side": [[0.8042, 4 - 0.0003], [1, 0], [0, -1]],
    "north = 4, north side": [[0.8042, 4 + 0.0003], [1, 0], [0, 1]],
    "east = 4, west side": [[4 - 0.0003, 0.8042], [0, 1], [-1, 0]],
    "east = 4, east side": [[4 + 0.0003, 0.8042], [0, 1], [1, 0]],
  };
  for (const [name, [[x, y], along, away]] of Object.entries(ends)) {
    const ring = [[0, 0], [0.4, 1], [-0.5, 1.1]].map(([a, b]) => [x + a * along[0] + b * away[0], y + a * along[1] + b * away[1]]);
    const result = partitionOf([{ id: "road:vehicle", parts: [[[ring]]] }]);
    assertTiles(groundTriangles(result), rectangle(-20, -28, 8, 8), name);
  }
});

test("a boolean sliver of 0.0006 mm² is kept: snapped, it is half a square millimetre of ground", () => {
  // From the fuzz (seed 501): in cell (104, 70) the bare terrain north of
  // the diagonal is a sliver between a footway's east edge and a street's
  // south edge. Dropped as numerical noise before snapping, it left the
  // triangle its corners snap to (0.5 mm²) to nobody, and the cell could
  // not tile with either polygon library.
  const vehicle = [[[[15.901923388646683, 71], [16.4999991, 70.40192428864668], [17.9999991, 70.0000005], [18.00001656096814, 70.00000517865232], [18.000016560995373, 70.00000050005082], [119.28505000311341, 70.00059001255087], [119.28539702236341, 70], [126.24624301663735, 70], [125.65808730794564, 71]]]];
  const pedestrian = [[[[102.0004672438464, 70], [104.0004672438474, 70], [104.0004682438474, 71], [102.0004682438464, 71]]]];
  const layers = [{ id: "road:vehicle", parts: [vehicle] }, { id: "road:pedestrian", parts: [pedestrian] }];
  const clip = rectangle(100, 66, 110, 75);
  const gridM = 1;
  assertLayerAreas(partitionGround({ clip, layers, gridM, chunkCells: 128 }), layers, clip, "a sliver of terrain", gridM);
});

test("a hot pixel exactly on a diagonal is shared, though its computed distance to it is not 0", () => {
  // From an independent review: an area's apex 0.18 mm south-east of the
  // diagonal of cell (0, 0) at a 2 m grid snaps to pixel (977, 977) mm, on
  // the diagonal, whose float distance to it comes out above 0. With an
  // exact zero tolerance the triangle across never sees the pixel and keeps
  // a straight edge where the area's triangle has a vertex.
  const apex = [0.97715, 0.9769];
  const area = [[[apex, [apex[0] + 0.6, apex[1] - 1.2], [apex[0] + 1, apex[1] - 0.2]]]];
  const layers = [{ id: "area:w1", parts: [area] }];
  const clip = rectangle(-12, -12, 12, 12);
  const gridM = 2;
  assertLayerAreas(partitionGround({ clip, layers, gridM, chunkCells: 32 }), layers, clip, "apex by the diagonal", gridM);
});

test("a 2 mm area at a grid vertex tiles: a line grazing a pixel's corner does not pass through it", () => {
  // From the review's fuzz (seed 21): with closed pixels, a boundary that
  // only touches a hot pixel's corner is routed through it on one side and
  // not the other.
  const speck = [[[[88.00000002, 53.999999999], [88.00200002, 54.000999999], [88.00100002, 54.001999999000006]]]];
  const clip = rectangle(86, 52, 91, 57);
  const gridM = 1;
  const result = partitionGround({ clip, layers: [{ id: "area:w0", parts: [speck] }], gridM, chunkCells: 64 });
  assertTiles(groundTriangles(result, gridM), clip, "speck");
});

test("a vertex a hair short of its pixel's edge stays in its ring", () => {
  // From the review's 2520 m benchmark place: two road ribbons meet at
  // east −90.293 50000008 m, 0.08 µm west of the half-millimetre where
  // pixel −90294 ends and −90293 begins. The vertex rounds into pixel
  // −90294, but lies in the band the pass-through test leaves to no pixel
  // (then 1e-7 mm wide); it vanished from its region's ring and the cell
  // could not tile with either polygon library.
  const vehicle = [[[[-90.35587069516954, -811], [-90.14336406800986, -812], [-79.92006192737647, -812], [-80.13256855453615, -811]]]];
  const pedestrian = [[[[-92.4054640181817, -811], [-92.19287090074204, -812], [-90.14817450901761, -812], [-90.36076762645727, -811]]]];
  const layers = [
    { id: "road:vehicle", parts: [vehicle] },
    { id: "road:pedestrian", parts: [pedestrian] },
    { id: "area:w1", parts: [rectangle(-100, -820, -80, -800)] },
  ];
  const clip = rectangle(-94, -815, -88, -808);
  const gridM = 1;
  assertLayerAreas(partitionGround({ clip, layers, gridM, chunkCells: 128 }), layers, clip, "vertex in the band", gridM);
});







// Plan area of triangles [[east, north] × 3].
const trianglesArea = (triangles) => triangles.reduce((sum, [a, b, c]) => sum + ((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])) / 2, 0);

// Checks that each layer shows exactly where it should: the area precedence
// gives it inside the clip polygon, measured without a polygon library
// (shownAreas), to within the millimetre rounding along the outlines it can
// have (its own parts', the earlier layers' and the clip polygon's), and
// that the regions tile the clip.
function assertLayerAreas(result, layers, clip, label, gridM = 4) {
  const visual = new Map([...partitionTriangles(result, gridM)].map(([id, triangles]) => [id, trianglesArea(triangles)]));
  const expected = shownAreas(layers, clip);
  let outline = outlineLength(clip);
  for (const layer of layers) {
    outline += outlineLength(layer.parts.flat());
    near(visual.get(layer.id) ?? 0, expected.get(layer.id), outline * 0.001, `${label}: ${layer.id} area`);
  }
  assertTiles(groundTriangles(result, gridM), clip, label);
}

// Overlapping roads and areas at odd angles, wide enough for whole cells
// inside each layer.
const STREETS = [
  ...ribbonParts([[-19.1, -26.3], [7.4, -3.2]], 4),
  ...ribbonParts([[-16.7, 6.1], [5.2, -26.9]], 2.5),
  [[[[-9.3, -1.7], [-3.9, -4.4], [-1.6, 1.2], [-7.7, 3.9]]]],
];
const PARK = [[[[-18.2, -20.6], [3.3, -26.1], [6.4, 4.7], [-15.9, 2.2]]]];
const POND = [[[[-14.1, -15.3], [-6.2, -17.9], [-4.4, -8.8], [-12.7, -7.1]]]];
const MIXED_LAYERS = [
  { id: "road:vehicle", parts: STREETS },
  { id: "road:pedestrian", parts: ribbonParts([[-19.5, -10.2], [7.7, -12.9]], 2) },
  { id: "area:w2", parts: [POND] },
  { id: "area:w1", parts: [PARK] },
];

test("a boundary less than a millimetre inside a cell still cuts it", () => {
  // An area whose edges run along grid lines 0.6 to 0.9 mm inside the
  // cells: those cells must be cut, not taken whole by whichever side holds
  // their centre. Snapped to the millimetre its edges lie at 4.001 and
  // 11.999, so it shows exactly 7.998² m², as with every cell cut.
  const layers = [{ id: "area:w1", parts: [rectangle(4.0007, 4.0009, 11.9992, 11.9994)] }];
  const gridM = 4;
  const result = partitionGround({ clip: rectangle(0, 0, 16, 16), layers, gridM, chunkCells: 32 });
  const shown = new Map();
  for (const [id, triangles] of partitionTriangles(result, gridM)) shown.set(id, trianglesArea(triangles));
  near(shown.get("area:w1"), 7.998 ** 2, 1e-9, "area");
  near(shown.get("terrain"), 16 ** 2 - 7.998 ** 2, 1e-9, "terrain");
});

test("an area with holes shows around them, the holes' terrain included", () => {
  // A large hole across several rows (cut into notches), and a small one
  // inside cell (-3, -4), which stays a hole in that cell's pieces.
  const yard = [[
    [[-17.3, -24.6], [5.1, -23.9], [6.2, 3.7], [-16.4, 2.9]],
    [[-6.7, -11.1], [-2.2, -11.4], [-1.3, -6.6], [-5.9, -5.2]],
    [[-10.7, -13.1], [-9.2, -13.4], [-9, -12.2], [-10.5, -12.1]],
  ]];
  const layers = [{ id: "area:w1", parts: [yard] }];
  assertLayerAreas(partitionOf(layers), layers, rectangle(-20, -28, 8, 8), "area with a hole");
});

test("each road and area shows exactly where precedence puts it, whole cells included", () => {
  for (const gridM of [4, 1]) {

    const result = partitionGround({ clip: rectangle(-20, -28, 8, 8), layers: MIXED_LAYERS, gridM, chunkCells: 32 });
    // At 1 m most cells lie wholly in one region and need no polygon operations.
    const cells = (28 / gridM) * (36 / gridM);
    if (gridM === 1) assert.ok(result.cutCells < cells / 2, `${result.cutCells} of ${cells} cells cut`);
    assertLayerAreas(result, MIXED_LAYERS, rectangle(-20, -28, 8, 8), `${gridM} m grid`, gridM);
  }
});


// Jittery ribbons whose parts polyclip-ts could not unite whole ("Unable
// to complete output ring"), from an independent review (seed 7, 5 of
// 1200): united cell by cell, they show exactly their ribbon.
const RIBBON_THROWS = JSON.parse(readFileSync(join(import.meta.dirname, "fixtures", "ribbon-throws.json"), "utf8"));

test("jittery ribbons that could not be united whole show exactly their ribbon", () => {
  for (const [index, { width, line }] of RIBBON_THROWS.entries()) {
    const layers = [{ id: "road:vehicle", parts: ribbonParts(line, width) }];
    const box = bounds(layers[0].parts.flat());
    const clip = rectangle(Math.floor(box.min_x) - 1, Math.floor(box.min_y) - 1, Math.ceil(box.max_x) + 1, Math.ceil(box.max_y) + 1);
    assertLayerAreas(partitionGround({ clip, layers, gridM: 4, chunkCells: 32 }), layers, clip, `case ${index}`);
  }
});

test("a ribbon shows exactly its parts' union", () => {
  // A straight 10-segment road, 6 m wide.
  const layers = [{ id: "road:vehicle", parts: ribbonParts(Array.from({ length: 11 }, (_, k) => [k * 10, 0]), 6) }];
  const clip = rectangle(-8, -8, 108, 48);
  assertLayerAreas(partitionGround({ clip, layers, gridM: 4, chunkCells: 32 }), layers, clip, "straight road");
});

test("a densely noded arc shows exactly its parts' union", () => {
  // 0.3 m between nodes: its parts overlap by the dozen in each cell, and
  // every cell's operations count them as one region.
  const line = Array.from({ length: 60 }, (_, k) => [3 + 14 * Math.cos(k / 47), -10 + 14 * Math.sin(k / 47)]);
  const layers = [{ id: "road:vehicle", parts: ribbonParts(line, 6) }];
  const clip = rectangle(-20, -28, 8, 8);
  assertLayerAreas(partitionGround({ clip, layers, gridM: 4, chunkCells: 32 }), layers, clip, "dense arc");
});

test("a closed loop's ribbon keeps the island inside it as terrain", () => {
  // A turning circle or roundabout, 6 m wide, around (3, 1), with islands
  // of 0.5 to 37 m radius; the smallest lies inside one terrain triangle,
  // where a cell's union of the ribbon's parts has a hole.
  for (const radius of [3.6, 6, 10, 40]) {
    const line = Array.from({ length: 17 }, (_, k) => [3 + radius * Math.cos((2 * Math.PI * k) / 16), 1 + radius * Math.sin((2 * Math.PI * k) / 16)]);
    const layers = [{ id: "road:vehicle", parts: ribbonParts(line, 6) }];
    const clip = rectangle(-48, -48, 48, 48);
    const result = partitionGround({ clip, layers, gridM: 4, chunkCells: 32 });
    assertLayerAreas(result, layers, clip, `radius ${radius}`);
    const road = partitionTriangles(result, 4).get("road:vehicle");
    assert.ok(road.every((triangle) => !pointInRing([3, 1], triangle)), `radius ${radius}: road over the island's middle`);
  }
});

test("the ground partition takes a clip polygon on millimetres only", () => {
  assert.throws(() => partitionGround({ clip: rectangle(-20, -28, 8.0004, 8), layers: [], gridM: 4, chunkCells: 32 }), /clip polygon's vertices must lie on millimetres/u);
});



test("a layer's overlapping parts show as one region, in any order", () => {
  // The streets overlap one another and the park's paths cross: no
  // whole-place union is made; each cell's operations count a layer's
  // polygons as one region.
  for (const parts of [STREETS, [...STREETS].reverse()]) {
    const layers = [{ id: "road:vehicle", parts }, ...MIXED_LAYERS.slice(1)];
    assertLayerAreas(partitionOf(layers), layers, rectangle(-20, -28, 8, 8), "united per cell");
  }
});
