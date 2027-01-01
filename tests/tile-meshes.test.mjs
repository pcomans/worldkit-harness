import assert from "node:assert/strict";
import test from "node:test";

import { tileStage, triangulate, waterMask } from "../pipeline/lib/tile-meshes.mjs";

test("a tiny paint clip triangulates kilometres from the origin", () => {
  const x = -5340.01, z = -2550.02;
  const ring = [[x, z], [x + 0.01, z], [x, z + 0.00105]];
  const { coords, roof } = triangulate([ring], "paint");
  assert.deepEqual(coords, ring.flat());
  assert.equal(roof.length, 3);
});

// Made-up shapes only, in plan millimetres round no real place.
// A tile's rectangle (plan mm, [west, south, east, north]) and a ground
// square filling it: two triangles, counter-clockwise from above.
const RECT = [0, 0, 10_000, 8_000];
const square = (key = "terrain", material = "terrain", heights = [1, 1, 1, 1]) => ({
  vertices: [[0, 0], [10_000, 0], [10_000, 8_000], [0, 8_000]].map((point, k) => ({ point, height: heights[k] })),
  triangles: [{ key, corners: [0, 1, 2] }, { key, corners: [0, 2, 3] }],
  palette: [{ key, material }],
  buildings: [],
  barriers: [],
  pieces: [],
  decks: [],
  objects: [],
});
const opts = (level = 0) => ({ level, rect: RECT, skirt_m: 0.5, name: "made-up" });

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const point = (P, i) => [P[3 * i], P[3 * i + 1], P[3 * i + 2]];
// A part's triangles as point triples, in drawn order.
const triangles = (part) => {
  const out = [];
  for (let t = 0; t < part.indices.length; t += 3) out.push([0, 1, 2].map((c) => point(part.positions, part.indices[t + c])));
  return out;
};
const area2 = (ring) => ring.reduce((s, p, k) => { const q = ring[(k + 1) % ring.length]; return s + p[0] * q[1] - q[0] * p[1]; }, 0) / 2;
const convex = (ring) => {
  let sign = 0;
  for (let k = 0; k < ring.length; k += 1) {
    const [a, b, c] = [ring[k], ring[(k + 1) % ring.length], ring[(k + 2) % ring.length]];
    const z = (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]);
    if (Math.abs(z) < 1e-9) continue;
    if (sign === 0) sign = Math.sign(z);
    else if (Math.sign(z) !== sign) return false;
  }
  return true;
};
// A convex cloud's plan polygon: its base points (every other one) as (x, z).
const cloudRing = (cloud) => {
  const ring = [];
  for (let i = 0; i < cloud.length; i += 6) ring.push([cloud[i], cloud[i + 2]]);
  return ring;
};

test("ground: one part per palette entry, world metres, clockwise winding, normals up", () => {
  const stage = tileStage(square("terrain", "terrain", [1.23456, 1.23456, 1.23456, 1.23456]), opts(0));
  const ground = stage.parts.filter((p) => p.node === "ground" && !p.skirt);
  assert.equal(ground.length, 1);
  const [part] = ground;
  assert.equal(part.feature, 0);
  assert.equal(part.group, -1);
  assert.ok(part.positions instanceof Float64Array && part.normals instanceof Float64Array && part.indices instanceof Int32Array);
  assert.deepEqual(stage.palette, [["terrain", "terrain"]]);
  // The first two drawn triangles are the ground's; x east, z = -north, heights in the tiles' units (0.1 mm).
  const [t0] = triangles(part);
  assert.deepEqual(t0.map((p) => [p[0], p[2]]), [[0, 0], [10, -8], [10, 0]]);
  assert.equal(t0[0][1], 1.2346);
  // Drawn clockwise from above: the drawn order's normal points down; the stored normal up.
  assert.ok(cross(sub(t0[1], t0[0]), sub(t0[2], t0[0]))[1] < 0);
  assert.deepEqual([...part.normals.slice(0, 3)], [0, 1, 0]);
});

test("skirts hang under every ground and water edge on the tile's rectangle, at every level, both faces, the level's depth", () => {
  for (const level of [0, 1, 2, 3, 4]) {
    for (const [key, material, node] of [["terrain", "terrain", "ground"], ["sea", "water", "water"]]) {
      const stage = tileStage(square(key, material, [2, 2, 2, 2]), opts(level));
      const [part, skirt, ...rest] = stage.parts.filter((p) => p.node === node);
      assert.equal(rest.length, 0);
      // 2 ground triangles; the skirts a part of their own beside it, flagged, same feature: 4 sides, each 4 triangles (two quads, both faces).
      assert.equal(part.indices.length / 3, 2, `level ${level}, ${material}`);
      assert.equal(part.skirt, undefined);
      assert.deepEqual([skirt.skirt, skirt.feature, skirt.group], [true, part.feature, -1]);
      assert.equal(skirt.indices.length / 3, 16, `level ${level}, ${material}`);
      const low = triangles(skirt).flat().filter((p) => p[1] === 1.5);
      assert.ok(low.length > 0, "the skirt's foot is skirt_m below");
    }
  }
});

test("no skirt from an edge inside the tile, one corner on a side, or the build's own skirt triangles", () => {
  // A vertex in the middle: four triangles; only the four outer edges hang.
  const mesh = square();
  mesh.vertices.push({ point: [5_000, 4_000], height: 1 });
  mesh.triangles = [[0, 1, 4], [1, 2, 4], [2, 3, 4], [3, 0, 4]].map((corners) => ({ key: "terrain", corners }));
  const parts = tileStage(mesh, opts()).parts;
  assert.deepEqual(parts.map((p) => [p.indices.length / 3, p.skirt ?? false]), [[4, false], [16, true]]);
  const skirt = square("skirt", "skirt");
  assert.deepEqual(tileStage(skirt, opts()).parts.map((p) => [p.indices.length / 3, p.skirt ?? false]), [[2, false]]);
});

test("skirt depth must be positive; level a tile level; rect whole millimetres", () => {
  assert.throws(() => tileStage(square(), { ...opts(), skirt_m: 0 }), /skirt/);
  assert.throws(() => tileStage(square(), { ...opts(), level: 19 }), /level/);
  assert.throws(() => tileStage(square(), { ...opts(), rect: [0, 0, 10.5, 8] }), /rect/);
});

test("bad input refused by name: a vertex off whole millimetres, a height not a number, a material the game does not know", () => {
  const off = square();
  off.vertices[1].point = [10_000.5, 0];
  assert.throws(() => tileStage(off, opts()), /whole millimetres/);
  const nan = square();
  nan.vertices[2].height = Number.NaN;
  assert.throws(() => tileStage(nan, opts()), /height/);
  assert.throws(() => tileStage(square("area:x", "area_nowhere"), opts()), /area_nowhere/);
  const missing = square();
  missing.triangles[0].key = "road:vehicle";
  assert.throws(() => tileStage(missing, opts()), /road:vehicle/);
});

// A footprint ring in plan metres [east, north].
const building = (rings, base = 1, height = 10) => ({ footprint: [rings], base_elevation_m: base, height_m: height });
const OUTER = [[1, 1], [9, 1], [9, 7], [1, 7]];
const HOLE = [[3, 3], [3, 5], [6, 5], [6, 3]];
const L_SHAPE = [[1, 1], [9, 1], [9, 3], [3, 3], [3, 7], [1, 7]];

test("buildings: walls on every ring, a roof over the footprint less its holes, undersides at T0 and T1 only", () => {
  for (const level of [0, 1, 2]) {
    const mesh = square();
    mesh.buildings = [building([OUTER, HOLE])];
    const stage = tileStage(mesh, opts(level));
    const part = stage.parts.find((p) => p.node === "buildings");
    assert.equal(part.feature, "building");
    assert.equal(part.group, 0);
    const tris = triangles(part);
    const walls = tris.filter((t) => t[0][1] !== t[1][1] || t[1][1] !== t[2][1]);
    assert.equal(walls.length, 2 * 8);
    const flat = (y) => tris.filter((t) => t.every((p) => p[1] === y));
    const plan = (list) => list.reduce((s, t) => s + Math.abs(area2(t.map((p) => [p[0], p[2]]))), 0);
    assert.ok(Math.abs(plan(flat(11)) - (48 - 6)) < 1e-4, `roof area at level ${level}`);
    assert.ok(Math.abs(plan(flat(1)) - (level <= 1 ? 42 : 0)) < 1e-4, `underside at level ${level}`);
    assert.equal(stage.buildings, 1);
  }
});

test("buildings collide as convex prisms covering exactly the footprint", () => {
  for (const rings of [[OUTER], [OUTER, HOLE], [L_SHAPE]]) {
    const mesh = square();
    mesh.buildings = [building(rings)];
    const stage = tileStage(mesh, opts(0));
    const clouds = stage.collision.convex.filter((c) => c.node === "buildings");
    assert.ok(clouds.length >= 1);
    let total = 0;
    for (const c of clouds) {
      assert.equal(c.group, 0);
      const ring = cloudRing(c.points);
      assert.ok(convex(ring), `a convex piece: ${JSON.stringify(ring)}`);
      total += Math.abs(area2(ring));
      for (let i = 0; i < c.points.length; i += 6) assert.deepEqual([c.points[i + 1], c.points[i + 4]], [1, 11]);
    }
    const want = Math.abs(area2(rings[0])) - rings.slice(1).reduce((s, r) => s + Math.abs(area2(r)), 0);
    assert.ok(Math.abs(total - want) < 1e-4, `pieces' area ${total} against ${want}`);
    if (rings[0] === L_SHAPE || rings.length === 2) assert.ok(clouds.length >= 2);
  }
});

test("a footprint that is not one polygon, or crosses itself, is refused by name", () => {
  const two = square();
  two.buildings = [{ footprint: [[OUTER], [HOLE]], base_elevation_m: 0, height_m: 5 }];
  assert.throws(() => tileStage(two, opts()), /one polygon/);
  const bow = square();
  bow.buildings = [building([[[1, 1], [9, 7], [9, 1], [1, 7]]])];
  assert.throws(() => tileStage(bow, opts()), /footprint/);
});

test("barriers: a sheared box per segment, twelve triangles, its corners its collision", () => {
  const mesh = square();
  mesh.barriers = [{ barrier_class: "fence", height_m: 1.2, thickness_m: 0.1, lines: [[[2, 1, -2], [6, 2, -2], [6.005, 2, -2]]] }];
  const stage = tileStage(mesh, opts(0));
  const part = stage.parts.find((p) => p.node === "barriers_fence");
  assert.equal(part.feature, "fence");
  assert.equal(part.indices.length / 3, 12);
  assert.equal(stage.barrier_boxes, 1, "a segment under a centimetre in plan stands no box");
  const corners = stage.collision.convex.find((c) => c.node === "barriers_fence").points;
  assert.equal(corners.length, 24);
  // Corner 0 (x, y, z low) and 7: the box runs on half the thickness past each end; its top 1.2 m over its foot.
  const ys = [];
  for (let i = 1; i < 24; i += 3) ys.push(corners[i]);
  assert.ok(Math.abs(Math.min(...ys) - (1 - 0.05 / Math.sqrt(17))) < 1e-5, `lowest corner ${Math.min(...ys)}`);
  // Every drawn triangle faces out: its normal from the box's middle.
  for (const t of triangles(part)) {
    const mid = [(t[0][0] + t[1][0] + t[2][0]) / 3, (t[0][1] + t[1][1] + t[2][1]) / 3, (t[0][2] + t[1][2] + t[2][2]) / 3];
    const n = cross(sub(t[1], t[0]), sub(t[2], t[0]));
    const out = sub(mid, [4, 2.1, -2]);
    assert.ok(n[0] * out[0] + n[1] * out[1] + n[2] * out[2] < 0, "clockwise from outside");
  }
});

test("pieces and decks: flat shaded, coloured per vertex, a part per solid and surface, their collision their drawn parts (the writer's)", () => {
  const mesh = square();
  const solid = (roughness) => ({
    positions: [[1, 1, -1], [2, 1, -1], [1, 2, -1], [1, 1, -2]],
    groups: [
      { colour: [255, 0, 51], triangles: [[0, 1, 2]], roughness: null, metallic: null },
      { colour: [0, 255, 0], triangles: [[0, 3, 1]], roughness, metallic: 0 },
    ],
  });
  mesh.pieces = [solid(0.5)];
  mesh.decks = [solid(null)];
  const stage = tileStage(mesh, opts(0));
  const pieces = stage.parts.filter((p) => p.node === "pieces");
  assert.equal(pieces.length, 2);
  assert.deepEqual(pieces.map((p) => [p.group, p.feature, p.roughness ?? null, p.metallic ?? null]), [[0, "piece", null, null], [0, "piece", 0.5, 0]]);
  assert.deepEqual([...pieces[0].colors.slice(0, 4)], [1, 0, Math.fround(51 / 255), 1]);
  const [t] = triangles(pieces[0]);
  // Drawn a, c, b of the solid's a, b, c; the normal the front's.
  assert.deepEqual(t.map((p) => [p[0], p[1]]), [[1, 1], [1, 2], [2, 1]]);
  assert.deepEqual([...pieces[0].normals.slice(0, 3)], [0, 0, 1]);
  const decks = stage.parts.filter((p) => p.node === "decks");
  assert.deepEqual(decks.map((p) => [p.roughness ?? null, p.metallic ?? null]), [[null, null], [null, 0]]);
});

test("collision at T0 only, and only the convex records: ground, water, pieces and decks collide as their drawn parts", () => {
  const mesh = square();
  mesh.buildings = [building([OUTER])];
  const stage = tileStage(mesh, opts(0));
  assert.deepEqual(Object.keys(stage.collision), ["convex"]);
  assert.equal(tileStage(mesh, opts(1)).collision, undefined);
});

test("street objects are carried: each by kind, variant, model, flags, heading, size and anchor, drawn by the game, not as parts", () => {
  const mesh = square();
  mesh.objects = [{ kind_index: 16, variant_index: 2, model_index: 1, flags: 5, position: [1, 1, -1], heading: 900, scale: 0.8 }];
  const stage = tileStage(mesh, opts());
  assert.deepEqual(stage.objects, [{ kind: 16, variant: 2, model: 1, flags: 5, heading: 900, scale: 0.8, at: [1, 1, -1] }]);
  assert.equal(stage.parts.some((p) => p.node === "objects"), false);
  // None: no list.
  assert.equal(tileStage(square(), opts()).objects, undefined);
});

// --- The water mask's raster (docs/TILES3D_FORMAT.md, The water mask;
// the water design's N3): waterMask, not yet called by the build. Made-up
// tiles and shapes, plan millimetres; a texel's closed square counts, so a
// texel is water where any water triangle touches it, then texels of cells
// the tile was not built for are 0.
const N = 256;
const texel = (mask, c, r) => mask[r * N + c];
/** A tile mesh of water triangles (plan mm [east, north], counter-clockwise) and, optionally, ground ones. */
const waterMesh = (water, ground = []) => {
  const vertices = [];
  const triangles = [];
  for (const [key, tris] of [["sea", water], ["terrain", ground]]) {
    for (const tri of tris) triangles.push({ key, corners: tri.map((point) => vertices.push({ point, height: 0 }) - 1) });
  }
  return { vertices, triangles, palette: [{ key: "sea", material: "water" }, { key: "terrain", material: "terrain" }], buildings: [], barriers: [], pieces: [], decks: [], objects: [] };
};
const cellOf = (L, x, y) => `16/${x >> (L - 16)}/${y >> (L - 16)}`;
// A made-up T0 tile: texels 240 × 300 mm.
const T0 = { L: 18, x: 300_001, y: 140_002, rect: [100_000, 200_000, 161_440, 276_800] };
/** Every texel whose closed square holds the plan point (east, north) mm on tile `rect`: [[c, r]]. */
const texelsAt = ([w, s, e, n], [east, north]) => {
  const out = [];
  const [U, V] = [(east - w) * N, (n - north) * N];
  for (let c = 0; c < N; c += 1) {
    if (!(c * (e - w) <= U && U <= (c + 1) * (e - w))) continue;
    for (let r = 0; r < N; r += 1) if (r * (n - s) <= V && V <= (r + 1) * (n - s)) out.push([c, r]);
  }
  return out;
};

/**
 * Whether the closed triangle `tri` (plan mm) meets the closed square of
 * texel (c, r) on tile `rect`: a corner of either inside the other, or an
 * edge of one crossing or touching an edge of the other. In the frame
 * scaled by 256 (texel lines whole numbers), exact in doubles at T0. For
 * triangles with area (not the raster's own separating axes).
 */
function meets([w, s, e, n], tri, c, r) {
  const P = tri.map(([east, north]) => [(east - w) * N, (n - north) * N]);
  const [W, H] = [e - w, n - s];
  const Q = [[c * W, r * H], [(c + 1) * W, r * H], [(c + 1) * W, (r + 1) * H], [c * W, (r + 1) * H]];
  const turn = (a, b, p) => Math.sign((b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]));
  const inSquare = (p) => Q[0][0] <= p[0] && p[0] <= Q[2][0] && Q[0][1] <= p[1] && p[1] <= Q[2][1];
  const inTriangle = (p) => {
    const t = [0, 1, 2].map((i) => turn(P[i], P[(i + 1) % 3], p));
    return !(t.includes(1) && t.includes(-1));
  };
  const onSegment = (a, b, p) => Math.min(a[0], b[0]) <= p[0] && p[0] <= Math.max(a[0], b[0]) && Math.min(a[1], b[1]) <= p[1] && p[1] <= Math.max(a[1], b[1]);
  const cross = (a, b, p, q) => {
    const [d1, d2, d3, d4] = [turn(a, b, p), turn(a, b, q), turn(p, q, a), turn(p, q, b)];
    if (d1 * d2 < 0 && d3 * d4 < 0) return true;
    return (d1 === 0 && onSegment(a, b, p)) || (d2 === 0 && onSegment(a, b, q)) || (d3 === 0 && onSegment(p, q, a)) || (d4 === 0 && onSegment(p, q, b));
  };
  if (P.some(inSquare) || Q.some(inTriangle)) return true;
  return [0, 1, 2].some((i) => [0, 1, 2, 3].some((j) => cross(P[i], P[(i + 1) % 3], Q[j], Q[(j + 1) % 4])));
}

test("the water mask covers every water triangle: corners, edge middles and 200 points inside each, a 5 cm sliver along a side too", () => {
  const [w, s, e, n] = T0.rect;
  const water = [
    [[w + 3_001, s + 5_003], [w + 20_017, s + 9_011], [w + 9_007, s + 30_029]],
    [[w + 30_000, n - 40_000], [w + 55_555, n - 33_333], [w + 41_111, n - 2_222]],
    // Slivers 5 cm wide along the west and north sides: no texel's centre lies in them.
    [[w, s + 10_000], [w + 50, s + 30_000], [w, s + 50_000]],
    [[w + 20_000, n], [w + 40_000, n], [w + 30_000, n - 50]],
  ];
  const ground = [[[e - 5_000, s + 1_000], [e - 1_000, s + 1_000], [e - 1_000, s + 5_000]]];
  const mask = waterMask(waterMesh(water, ground), { ...T0, built: new Set([cellOf(T0.L, T0.x, T0.y)]) });
  assert.ok(mask instanceof Uint8Array && mask.length === N * N);
  let seed = 7;
  const random = () => (seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31;
  for (const [k, tri] of water.entries()) {
    const points = [...tri, ...[0, 1, 2].map((i) => tri[i].map((v, a) => (v + tri[(i + 1) % 3][a]) / 2))];
    for (let i = 0; i < 200; i += 1) {
      let [a, b] = [random(), random()];
      if (a + b > 1) [a, b] = [1 - a, 1 - b];
      points.push([0, 1].map((ax) => tri[0][ax] + a * (tri[1][ax] - tri[0][ax]) + b * (tri[2][ax] - tri[0][ax])));
    }
    for (const p of points) for (const [c, r] of texelsAt(T0.rect, p)) assert.equal(texel(mask, c, r), 255, `water triangle ${k}: the point ${p} lies in texel ${c}, ${r}, not water`);
  }
  // Ground is not water: the ground triangle's texels away from the water are 0.
  for (const [c, r] of texelsAt(T0.rect, [e - 2_000, s + 2_000])) assert.equal(texel(mask, c, r), 0);
  assert.deepEqual(new Set(mask), new Set([0, 255]));
  // And no more: the mask is exactly the texels the slanted water triangles meet,
  // so a texel in a triangle's bounding box but clear of it is 0.
  const wrong = [];
  let clear = 0;
  for (let r = 0; r < N; r += 1) {
    for (let c = 0; c < N; c += 1) {
      const want = water.some((tri) => meets(T0.rect, tri, c, r));
      if ((texel(mask, c, r) === 255) !== want) wrong.push(`${c},${r}`);
      if (!want) clear += 1;
    }
  }
  assert.deepEqual(wrong.slice(0, 10), [], `${wrong.length} texels unlike the triangles they meet`);
  assert.ok(clear < N * N && clear > 0);
});

test("a water edge exactly on a texel line marks the texels on both sides of it, and no more", () => {
  const [w, , , n] = T0.rect;
  // Columns 10 to 20's lines (240 mm a texel) and rows 5 to 10's (300 mm).
  const [x0, x1, y0, y1] = [w + 2_400, w + 4_800, n - 3_000, n - 1_500];
  const mask = waterMask(waterMesh([[[x0, y0], [x1, y0], [x1, y1]], [[x0, y0], [x1, y1], [x0, y1]]]), { ...T0, built: new Set([cellOf(T0.L, T0.x, T0.y)]) });
  const got = [];
  for (let r = 0; r < N; r += 1) for (let c = 0; c < N; c += 1) if (texel(mask, c, r)) got.push(`${c},${r}`);
  const want = [];
  for (let r = 4; r <= 10; r += 1) for (let c = 9; c <= 20; c += 1) want.push(`${c},${r}`);
  assert.deepEqual(got, want);
});

test("the mask is cut to the cells the tile was built for: water crossing a cell line 7 mm into an unbuilt cell leaves that cell 0 (T4 and T3)", () => {
  // Made-up T4 and T3 tiles whose cells are 64 and 128 texels a side; one cell unbuilt in each.
  for (const { L, x, y, rect, unbuilt, tri, inside } of [
    // T4: 4000 × 4800 mm texels; the unbuilt cell is the second from the west in the north row; the water crosses its west line.
    { L: 14, x: 18_751, y: 8_752, rect: [0, 0, 1_024_000, 1_228_800], unbuilt: [1, 0], tri: [[200_000, 1_218_800], [256_007, 1_178_800], [200_000, 1_128_800]], inside: [63, 10] },
    // T3: the unbuilt cell is the south-west one; the water crosses its north line.
    { L: 15, x: 37_503, y: 17_505, rect: [0, 0, 512_000, 614_400], unbuilt: [0, 1], tri: [[10_000, 400_000], [60_000, 400_000], [35_000, 307_193]], inside: [17, 127] },
  ]) {
    const k = 2 ** (16 - L);
    const built = new Set();
    for (let i = 0; i < k; i += 1) for (let j = 0; j < k; j += 1) if (!(i === unbuilt[0] && j === unbuilt[1])) built.add(`16/${x * k + i}/${y * k + (k - 1 - j)}`);
    const mask = waterMask(waterMesh([tri]), { L, x, y, rect, built });
    const side = N / k;
    for (let r = 0; r < N; r += 1) {
      for (let c = 0; c < N; c += 1) {
        const cell = `16/${x * k + Math.floor(c / side)}/${y * k + (k - 1 - Math.floor(r / side))}`;
        if (!built.has(cell)) assert.equal(texel(mask, c, r), 0, `T${18 - L}: texel ${c}, ${r} of unbuilt cell ${cell} is water`);
      }
    }
    assert.equal(texel(mask, ...inside), 255, `T${18 - L}: the water's texel beside the line`);
  }
  // A T0 tile of an unbuilt cell: nothing of it is water, so no mask.
  assert.equal(waterMask(waterMesh([[[T0.rect[0], T0.rect[1]], [T0.rect[2], T0.rect[1]], [T0.rect[2], T0.rect[3]]]]), { ...T0, built: new Set(["16/1/1"]) }), null);
});

test("no water in the tile: no mask", () => {
  const [w, s, e] = T0.rect;
  assert.equal(waterMask(waterMesh([], [[[w, s], [e, s], [e, s + 1_000]]]), { ...T0, built: new Set([cellOf(T0.L, T0.x, T0.y)]) }), null);
});

test("long convex buildings keep small collision prisms over the entire footprint", () => {
  const ring = [[1, 1], [46, 1.01], [88, 1.03], [99, 3], [94, 6], [39, 5.99], [3, 5]];
  const mesh = square();
  mesh.buildings = [building([ring])];
  const clouds = tileStage(mesh, opts(0)).collision.convex;
  assert.ok(clouds.every(c => cloudRing(c.points).length <= 5));
  const area = clouds.reduce((sum, c) => sum + Math.abs(area2(cloudRing(c.points))), 0);
  assert.ok(Math.abs(area - Math.abs(area2(ring))) < 1e-4);
});
