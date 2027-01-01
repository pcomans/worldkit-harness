// The build's tile writer, version 11 (docs/TILES3D_FORMAT.md): a tile's GLB
// from its stage tile, the world tree's tileset.json and subtrees, and the
// shared-side check. Read back with the build's own reader
// (pipeline/lib/glb-read.mjs). Made-up tiles only: no real place.

import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { crc32, deflateSync } from "node:zlib";

import { readTile, readSubtree } from "../pipeline/lib/glb-read.mjs";
import { createProjection } from "../pipeline/lib/projection.mjs";
import { T_LEVELS, childTiles, contentUri, subtreeUri, tileBounds, tileLonLat, tileSizeM } from "../pipeline/lib/quad-grid.mjs";
import { sideMismatches, tileGlb, writeWorld } from "../pipeline/lib/tiles3d-write.mjs";
import { editGlb, extendGlb, splitGlb } from "./cesium/tileset-glb.mjs";

const MATERIALS = JSON.parse(readFileSync(new URL("../assets/materials.json", import.meta.url), "utf8")).materials;
const SCRATCH = mkdtempSync(join(tmpdir(), "worldkit-tiles3d-write-"));
test.after(() => rmSync(SCRATCH, { recursive: true, force: true }));

// A made-up T0 tile in the east root, north of the equator.
const L = 18;
const X = 2 ** 18 + 100_000;
const Y = 2 ** 17 + 30_000;
const B = tileBounds(L, X, Y);
const projection = createProjection({ lon: (B.west + B.east) / 2, lat: (B.south + B.north) / 2 });
const rectOf = (l, x, y) => {
  const b = tileBounds(l, x, y);
  return [Math.round(projection.toPlan([b.west, 0])[0] * 1000), Math.round(projection.toPlan([0, b.south])[1] * 1000), Math.round(projection.toPlan([b.east, 0])[0] * 1000), Math.round(projection.toPlan([0, b.north])[1] * 1000)];
};
const RECT = rectOf(L, X, Y);
const H0 = (east, north) => 10 + 0.05 * east + 0.01 * north; // a made-up slope, metres

// Stage parts are in the place frame (x east, y up, z south, metres), with
// clockwise front faces: (a, b, c) given here counter-clockwise from
// above becomes (a, c, b).
function part(node, feature, tris, { normal = null, skirt = false, group = -1, extra = {} } = {}) {
  const positions = [];
  const normals = [];
  const indices = [];
  for (const t of tris) {
    const base = positions.length / 3;
    for (const p of t) positions.push(p[0], p[1], p[2]);
    const n = normal ?? groundNormal();
    for (let k = 0; k < 3; k += 1) normals.push(...n);
    indices.push(base, base + 2, base + 1);
  }
  return { node, feature, group, positions, normals, indices, ...(skirt ? { skirt: true } : {}), ...extra };
}
function groundNormal() {
  const n = [-0.05, 1, 0.01]; // up the made-up slope: dh/de = 0.05, dh/dn = 0.01, z south
  const len = Math.hypot(...n);
  return n.map((c) => c / len);
}
const P = (eMm, nMm) => [eMm / 1000, H0(eMm / 1000, nMm / 1000), -nMm / 1000];

/** Ground: a fan round the middle over the rectangle, corners and side middles on its sides. */
function groundTris([w, s, e, n]) {
  const [mx, my] = [Math.round((w + e) / 2), Math.round((s + n) / 2)];
  const ring = [[w, s], [mx, s], [e, s], [e, my], [e, n], [mx, n], [w, n], [w, my]];
  // counter-clockwise from above in x east, y up, z south: east, then north.
  const tris = [];
  for (let i = 0; i < ring.length; i += 1) {
    const a = ring[i];
    const b = ring[(i + 1) % ring.length];
    tris.push([P(mx, my), P(...a), P(...b)]);
  }
  return tris;
}
function skirtTris([w, s, e, n], depth) {
  const down = (p) => [p[0], p[1] - depth, p[2]];
  const quads = [[[w, s], [e, s]], [[e, s], [e, n]], [[e, n], [w, n]], [[w, n], [w, s]]];
  return quads.flatMap(([a, b]) => {
    const [A, Bp] = [P(...a), P(...b)];
    return [[A, down(A), Bp], [A, Bp, down(A)], [Bp, down(A), down(Bp)], [Bp, down(Bp), down(A)]]; // drawn from both sides
  });
}
const T0_TILE = (rect = RECT, extraParts = [], collision = undefined) => ({
  level: 0,
  palette: [["road:vehicle", "road_vehicle"], ["area:grass", "area_grass"]],
  parts: [part("ground", 0, groundTris(rect)), part("ground", 0, skirtTris(rect, 0.55), { skirt: true }), ...extraParts],
  ...(collision ? { collision } : {}),
});
/** The tile frame (metres from the north-west corner; x east, y up, z south) a place-frame point should land on: its longitude and latitude as fractions of the tile's sides (a point on the build's rectangle's side, within half a millimetre of that, which is far inside half a step). */
const expected = (p, _rect, l, y, x = X) => {
  const { W, H } = tileSizeM(l, y);
  const b = tileBounds(l, x, y);
  const [lon, lat] = projection.toLonLat([p[0], -p[2]]);
  return [((lon - b.west) / (b.east - b.west)) * W, p[1], ((b.north - lat) / (b.north - b.south)) * H];
};
/** Every source point has a decoded point within half a step on each axis. */
function assertNear(mesh, sources, rect, l = L, y = Y) {
  for (const p of sources) {
    const want = expected(p, rect, l, y);
    const hit = mesh.points.some((d) => [0, 1, 2].every((a) => Math.abs(d.tile[a] - want[a]) <= mesh.scale[a] / 2 + 1e-9));
    assert.ok(hit, `no decoded point within half a step of ${want}`);
  }
}
const write = (tile, at = { L, x: X, y: Y, rectMm: RECT }) => tileGlb(tile, { ...at, projection, materials: MATERIALS });

test("mapped wire, screens and banners change finish, keeping the barrier boxes and their collision at a cut", async () => {
  const { classify } = await import("../pipeline/lib/classify.mjs");
  const { quarterBarriers } = await import("../pipeline/lib/slice.mjs");
  const { FAR_LEVELS, farBarrier } = await import("../pipeline/lib/far-levels.mjs");
  const { tileStage } = await import("../pipeline/lib/tile-meshes.mjs");
  const line = [[-80, 0, 4], [0, 0, 5], [9, 3, 5]];
  function build(fence_type, level) {
    const fences = [fence_type, "wood", "screened_chainlink", "barbed_wire", "banner", undefined].map((type, i) => ({
      ...classify({ tags: { barrier: "fence", fence_type: type }, line }),
      source_key: "w" + i,
      runs: [{ height_m: 1.6, line: line.map(([x, y, h]) => [x, y + 4 * i, h]) }],
    }));
    const near = quarterBarriers(fences, { bounds: RECT });
    const barriers = level === 2 ? near.map(b => farBarrier(b, FAR_LEVELS[1])) : near;
    return tileStage({ vertices: [], triangles: [], palette: [], buildings: [], pieces: [], decks: [], barriers },
      { level, rect: RECT, skirt_m: 0.55, name: "cut" });
  }
  for (const level of [0, 1, 2]) {
    const stage = build("chain_link", level);
    assert.deepEqual(stage.parts.map(p => p.feature),
      ["fence_chain_link", "fence", "fence_screened", "fence_barbed", "fence_banner", "fence"].flatMap(f => [f, f]));
    assert.deepEqual(stage.collision, build(undefined, level).collision);
  }
  const read = type => readTile(write(build(type, 0)), { L, x: X, y: Y });
  const tile = read("chain_link");
  const hulls = t => t.collision().map(h => h.points.sort());
  assert.deepEqual(hulls(tile), hulls(read(undefined)));
  const [mesh] = tile.meshes();
  assert.equal(mesh.kind, "barriers_fence");
  const wire = mesh.primitives.find(p => p.material.name === "fence_chain_link");
  assert.equal(wire.indices.length, 72);
  // Each span begins with its two end faces, including after compression.
  for (const [first, x] of [[6, 0], [36, 0], [42, 9]]) {
    const xs = Array.from(wire.indices.slice(first, first + 6), i => wire.p[3 * i]);
    assert.ok(xs.every(v => Math.abs(v - expected([x, 0, 0], RECT, L, Y)[0]) < 0.08));
  }
});

test("a tile's GLB: the version-4 node tree, its address, the placement and 16-bit positions", () => {
  const glb = write(T0_TILE());
  const t = readTile(glb, { L, x: X, y: Y });
  const J = t.json;
  assert.equal(J.asset.extras.tile, `${L}/${X}/${Y}`);
  assert.deepEqual(J.scenes[0].nodes, [0]);
  assert.equal(J.nodes[0].name, "placement");
  assert.equal(J.nodes[0].matrix.length, 16);
  assert.ok(J.nodes[0].matrix.every(Number.isFinite));
  const kind = J.nodes[J.nodes[0].children[0]];
  assert.deepEqual(Object.keys(kind).sort(), ["children", "name"]);
  assert.equal(kind.name, "ground");
  const mesh = J.nodes[kind.children[0]];
  assert.equal(mesh.name, "ground_0");
  assert.ok(mesh.translation && mesh.scale);
  const pos = J.accessors[J.meshes[mesh.mesh].primitives[0].attributes.POSITION];
  assert.equal(pos.componentType, 5123);
  assert.ok(!pos.normalized);
  assert.equal(J.bufferViews[pos.bufferView].byteStride, 8);
  assert.deepEqual(J.extensionsRequired, ["EXT_meshopt_compression", "KHR_mesh_quantization"]);
  assert.deepEqual(J.extensionsUsed, ["EXT_mesh_features", "EXT_meshopt_compression", "EXT_structural_metadata", "KHR_mesh_quantization"]);
});

test("ground is quantized over the tile's rectangle: its sides are q 0 and 65535, the rest within half a step", () => {
  const t = readTile(write(T0_TILE()), { L, x: X, y: Y });
  const g = t.meshes().find((m) => m.kind === "ground");
  const { W, H } = tileSizeM(L, Y);
  assert.equal(g.n, 0);
  assert.deepEqual(g.translation.filter((_, a) => a !== 1), [0, 0]);
  assert.equal(g.scale[0], W / 65535);
  assert.equal(g.scale[2], H / 65535);
  assertNear(g, [...groundTris(RECT), ...skirtTris(RECT, 0.55)].flat(), RECT);
  const xs = new Set(g.points.map((p) => p.q[0]));
  const zs = new Set(g.points.map((p) => p.q[2]));
  assert.ok(xs.has(0) && xs.has(65535) && zs.has(0) && zs.has(65535));
  // The sides decode onto the tile's rectangle exactly.
  assert.ok(g.points.some((p) => p.q[0] === 65535 && p.tile[0] === W));
  assert.ok(g.points.some((p) => p.q[2] === 65535 && p.tile[2] === H));
});

// The format's definition (docs/TILES3D_FORMAT.md, Positions): a position
// is its longitude and latitude as fractions of the tile's sides. The
// writer takes them from the point's own longitude and latitude (the
// projection's toLonLat), not from fractions of the build's rectangle,
// whose lines are rounded to the millimetre; a point the build cut on a
// side of that rectangle (its membership) is put on the tile's side.
// Eight tiles in a row, so the rectangles' rounding takes many values.
test("every point decodes by its tile's address within half a 16-bit step of its own longitude and latitude; the sides onto the tile's sides exactly", () => {
  let checked = 0;
  for (let k = 0; k < 8; k += 1) {
    const at = { L, x: X + k, y: Y, rectMm: rectOf(L, X + k, Y) };
    const [w, s, e, n] = at.rectMm;
    const b = tileBounds(L, at.x, Y);
    // Interior points on whole millimetres, a 23 x 19 lattice not aligned to the 16-bit steps.
    const inner = [];
    for (let i = 1; i <= 23; i += 1) for (let j = 1; j <= 19; j += 1) inner.push([w + Math.round(((e - w) * i) / 24.3), s + Math.round(((n - s) * j) / 20.7)]);
    const tris = inner.map(([pe, pn]) => [P(pe, pn), P(pe + 1, pn), P(pe, pn + 1)]);
    const t = readTile(write({ ...T0_TILE(at.rectMm), parts: [...T0_TILE(at.rectMm).parts, part("ground", 0, tris)] }, at), at);
    const g = t.meshes().find((m) => m.kind === "ground");
    const ll = tileLonLat(L, at.x, Y);
    const decoded = g.points.map((d) => ll(d.tile[0], d.tile[2]));
    const step = [(b.east - b.west) / 65535, (b.north - b.south) / 65535];
    for (const [pe, pn] of inner.flatMap(([pe, pn]) => [[pe, pn], [pe + 1, pn], [pe, pn + 1]])) {
      const want = projection.toLonLat([pe / 1000, pn / 1000]);
      const off = Math.min(...decoded.map(([lon, lat]) => Math.max(Math.abs(lon - want[0]) / step[0], Math.abs(lat - want[1]) / step[1])));
      assert.ok(off <= 0.5 + 1e-6, `tile 18/${at.x}/${Y}: plan ${pe}, ${pn} mm decodes ${off.toFixed(3)} of a step from its own longitude and latitude (at most half)`);
      checked += 1;
    }
    // The sides: every point the build put on its rectangle's side decodes onto the tile's side.
    const sides = g.points.filter((d) => d.q[0] === 0 || d.q[0] === 65535 || d.q[2] === 0 || d.q[2] === 65535);
    assert.ok(sides.length >= 8, `tile 18/${at.x}/${Y}: ${sides.length} side points`);
    for (const [pe, pn] of [[w, s], [e, s], [e, n], [w, n], [w, Math.round((s + n) / 2)], [Math.round((w + e) / 2), n]]) {
      const want = [pe === w ? b.west : pe === e ? b.east : null, pn === s ? b.south : pn === n ? b.north : null];
      const hit = decoded.some(([lon, lat]) => (want[0] === null || lon === want[0]) && (want[1] === null || lat === want[1]));
      assert.ok(hit, `tile 18/${at.x}/${Y}: no point decodes exactly onto the side through plan ${pe}, ${pn} mm`);
    }
  }
  assert.equal(checked, 8 * 23 * 19 * 3);
});

test("vertically, each mesh's own range with its skirts; a flat mesh gets 2^-16 m", () => {
  const t = readTile(write(T0_TILE()), { L, x: X, y: Y });
  const g = t.meshes().find((m) => m.kind === "ground");
  const heights = [...groundTris(RECT), ...skirtTris(RECT, 0.55)].flat().map((p) => p[1]);
  const lo = Math.min(...heights);
  const hi = Math.max(...heights);
  assert.equal(g.translation[1], lo);
  assert.equal(g.scale[1], (hi - lo) / 65535);
  assert.ok(lo < Math.min(...groundTris(RECT).flat().map((p) => p[1])), "the skirts' feet are in the range");
  const [w, s, e, n] = RECT;
  const flat = (p) => [p[0], 3, p[2]];
  const water = part("water", 1, [[flat(P(w, s)), flat(P(e, n)), flat(P(e, s))]], { normal: [0, 1, 0] });
  const tile = { level: 0, palette: [["road:vehicle", "road_vehicle"], ["water", "water"]], parts: [water] };
  const m = readTile(write(tile), { L, x: X, y: Y }).meshes().find((k) => k.kind === "water");
  assert.equal(m.scale[1], 2 ** -16);
  assert.equal(m.translation[1], 3);
});

test("two tiles of one level hold the same q along their shared side", () => {
  const east = { L, x: X + 1, y: Y, rectMm: rectOf(L, X + 1, Y) };
  const north = { L, x: X, y: Y + 1, rectMm: rectOf(L, X, Y + 1) };
  assert.equal(east.rectMm[0], RECT[2]);
  const a = readTile(write(T0_TILE()), { L, x: X, y: Y }).meshes()[0].points;
  const b = readTile(write(T0_TILE(east.rectMm), east), east).meshes()[0].points;
  const c = readTile(write(T0_TILE(north.rectMm), north), north).meshes()[0].points;
  const onEast = new Set(a.filter((p) => p.q[0] === 65535).map((p) => `${p.q[2]}`));
  const onWest = new Set(b.filter((p) => p.q[0] === 0).map((p) => `${p.q[2]}`));
  assert.ok(onEast.size >= 3);
  assert.deepEqual([...onEast].sort(), [...onWest].sort());
  const onNorth = new Set(a.filter((p) => p.q[2] === 0).map((p) => `${p.q[0]}`));
  const onSouth = new Set(c.filter((p) => p.q[2] === 65535).map((p) => `${p.q[0]}`));
  assert.deepEqual([...onNorth].sort(), [...onSouth].sort());
});

test("a record past its tile: the rectangle grown by the fewest whole tiles, still 16 bits", () => {
  const [w, s, e, n] = RECT;
  const wide = e - w;
  // A made-up building 1.3 tile widths past the east side and a little past the north one.
  const far = [e + Math.round(1.3 * wide), n + 100];
  const corners = [P(w + 10, s + 10), P(...far), P(w + 10, n + 100)];
  const wall = part("buildings", "building", [corners], { normal: [0, 0, -1], group: 0 });
  const t = readTile(write(T0_TILE(RECT, [wall])), { L, x: X, y: Y });
  const m = t.meshes().find((k) => k.kind === "buildings");
  const { W, H } = tileSizeM(L, Y);
  assert.equal(m.n, 2);
  assert.equal(m.scale[0], (5 * W) / 65535);
  assert.equal(m.translation[0], -2 * W);
  assert.equal(m.scale[2], (5 * H) / 65535);
  assert.equal(m.translation[2], -2 * H);
  assertNear(m, corners, RECT);
});

test("decks are cut on the tile's sides as ground is (owner 2026-12-03, D24): one inside its rectangle is quantized over it (n 0); one off it is refused by name", () => {
  const [w, s, e, n] = RECT;
  const deck = (tris) => part("decks", "piece", tris, { normal: [0, 1, 0], group: 0, extra: { colors: Float32Array.from(tris.flatMap(() => [0.3, 0.3, 0.3, 1, 0.3, 0.3, 0.3, 1, 0.3, 0.3, 0.3, 1])) } });
  const flat = (eMm, nMm) => [eMm / 1000, 30, -nMm / 1000];
  const inside = deck([[flat(w, s), flat(e, n), flat(e, s)]]);
  const t = readTile(write({ ...T0_TILE(), parts: [...T0_TILE().parts, inside] }), { L, x: X, y: Y });
  assert.equal(t.meshes().find((k) => k.kind === "decks").n, 0);
  const off = deck([[flat(w, s), flat(e + 50, n), flat(e, s)]]);
  assert.throws(() => write({ ...T0_TILE(), parts: [...T0_TILE().parts, off] }), /decks .* outside the tile's rectangle .* decks are cut on the tile's sides/);
});

test("refused by name: ground off its rectangle, a rectangle not the tile's, a wrong level, a surface on ground", () => {
  const [w, s, e, n] = RECT;
  const out = part("ground", 0, [[P(w, s), P(e + 50, n), P(e, s)]]);
  assert.throws(() => write({ ...T0_TILE(), parts: [out] }), /ground .* outside the tile's rectangle/);
  assert.throws(() => write(T0_TILE(), { L, x: X, y: Y, rectMm: [w + 5, s, e, n] }), /rectangle .* is not tile 18\//);
  assert.throws(() => write({ ...T0_TILE(), level: 1 }), /level 1, tile 18\/.* is T0/);
  const rough = { ...part("ground", 0, groundTris(RECT)), roughness: 0.5 };
  assert.throws(() => write({ ...T0_TILE(), parts: [rough] }), /roughness .* only on pieces, decks and a building box with its own colour/);
  assert.throws(() => write({ ...T0_TILE(), parts: [part("ground", 0, groundTris(RECT), { normal: [0, 0, 0] })] }), /normal/);
});

test("normals are stored in the quantized space; the inverse transpose gives them back", () => {
  const t = readTile(write(T0_TILE()), { L, x: X, y: Y });
  const g = t.meshes().find((m) => m.kind === "ground");
  const want = groundNormal();
  let checked = 0;
  for (const p of g.points) {
    const n = [0, 1, 2].map((a) => p.stored_normal[a] / g.scale[a]);
    const len = Math.hypot(...n);
    if (n[1] / len < 0.5) continue; // skirts' feet hold their own normals
    for (let a = 0; a < 3; a += 1) assert.ok(Math.abs(n[a] / len - want[a]) < 0.02, `normal ${n.map((c) => c / len)} vs ${want}`);
    checked += 1;
  }
  assert.ok(checked > 0);
});

test("triangles stay counter-clockwise from above", () => {
  const t = readTile(write(T0_TILE()), { L, x: X, y: Y });
  const g = t.meshes().find((m) => m.kind === "ground");
  let up = 0;
  for (const [a, b, c] of g.triangles) {
    const [u, v] = [[0, 1, 2].map((k) => b[k] - a[k]), [0, 1, 2].map((k) => c[k] - a[k])];
    if (u[1] * v[2] - u[2] * v[1] === 0 && u[0] * v[2] - u[2] * v[0] === 0) continue;
    const ny = u[2] * v[0] - u[0] * v[2];
    if (Math.abs(ny) > 1e-6) assert.ok(ny > 0, "a ground triangle faces down"), (up += 1);
  }
  assert.equal(up, 8);
});

test("materials: the game's colour (linear), roughness and metallic; a piece's own surface is its own material", () => {
  const [w, s, e, n] = RECT;
  const colors = (k) => Array.from({ length: k }, () => [1, 0.5, 0.25, 1]).flat();
  const a = part("pieces", "piece", [[P(w + 5, s + 5), P(w + 9, s + 5), P(w + 5, s + 9)]], { normal: [0, 1, 0], group: 0, extra: { roughness: 0.4, metallic: 0.6 } });
  a.colors = colors(3);
  const b = part("pieces", "piece", [[P(w + 15, s + 5), P(w + 19, s + 5), P(w + 15, s + 9)]], { normal: [0, 1, 0], group: 1 });
  b.colors = colors(3);
  const t = readTile(write(T0_TILE(RECT, [a, b])), { L, x: X, y: Y });
  const mats = t.json.materials;
  const road = mats.find((m) => m.name === "road_vehicle");
  const lin = (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  assert.deepEqual(road.pbrMetallicRoughness.baseColorFactor.slice(0, 3).map((c) => +c.toFixed(5)), MATERIALS.road_vehicle.colour.map((c) => +lin(c).toFixed(5)));
  assert.equal(road.pbrMetallicRoughness.roughnessFactor, MATERIALS.road_vehicle.roughness);
  assert.equal(road.pbrMetallicRoughness.metallicFactor, MATERIALS.road_vehicle.metallic);
  const pieces = mats.filter((m) => m.name === "piece").map((m) => [m.pbrMetallicRoughness.roughnessFactor, m.pbrMetallicRoughness.metallicFactor]);
  assert.deepEqual(pieces.sort(), [[0.4, 0.6], [MATERIALS.piece.roughness, MATERIALS.piece.metallic]].sort());
  assert.throws(() => write({ ...T0_TILE(), palette: [["road:x", "no_such_material"]] }), /no_such_material.*assets\/materials.json/);
});

test("T0 collision: ground without its skirts, hulls on render vertices, KHR_physics_rigid_bodies", () => {
  const [w, s, e, n] = RECT;
  const box = [[w + 20, s + 20], [w + 30, s + 20], [w + 30, s + 30]];
  const wall = part("buildings", "building", [[P(...box[0]), P(...box[1]), P(...box[2])]], { normal: [0, 1, 0], group: 0 });
  const t = readTile(write(T0_TILE(RECT, [wall], { convex: [{ node: "buildings", group: 0, points: box.flatMap((p) => P(...p)) }] })), { L, x: X, y: Y });
  assert.ok(t.json.extensionsUsed.includes("KHR_physics_rigid_bodies"));
  const shapes = t.collision();
  const land = shapes.find((sh) => sh.body === "ground");
  assert.equal(land.shape, "trimesh");
  assert.equal(land.faces.length, 8, "the 8 ground triangles, none of the 16 skirt ones");
  const hull = shapes.find((sh) => sh.shape === "convex");
  assert.equal(hull.points.length, 3);
  const g = t.meshes().find((m) => m.kind === "ground");
  assert.equal(g.triangles.length, 24, "the skirts are drawn, from both sides");
  // Without collision outside T0.
  const L1 = 17;
  const [x1, y1] = [X >> 1, Y >> 1];
  const t1 = readTile(write({ ...T0_TILE(rectOf(L1, x1, y1)), level: 1 }, { L: L1, x: x1, y: y1, rectMm: rectOf(L1, x1, y1) }), { L: L1, x: x1, y: y1 });
  assert.equal(t1.collision().length, 0);
});

test("the placement puts the tile's north-west corner and its far corner on the ellipsoid", () => {
  const t = readTile(write(T0_TILE()), { L, x: X, y: Y });
  const M = t.json.nodes[0].matrix;
  const apply = (p) => {
    const r = [0, 1, 2].map((k) => M[k] * p[0] + M[4 + k] * p[1] + M[8 + k] * p[2] + M[12 + k]);
    return [r[0], -r[2], r[1]]; // 3D Tiles' y-up to z-up
  };
  const ecef = (lon, lat) => {
    const a = 6378137;
    const f = 1 / 298.257223563;
    const e2 = f * (2 - f);
    const [p, l] = [(lat * Math.PI) / 180, (lon * Math.PI) / 180];
    const nn = a / Math.sqrt(1 - e2 * Math.sin(p) ** 2);
    return [nn * Math.cos(p) * Math.cos(l), nn * Math.cos(p) * Math.sin(l), nn * (1 - e2) * Math.sin(p)];
  };
  const d = (u, v) => Math.hypot(...u.map((c, k) => c - v[k]));
  assert.ok(d(apply([0, 0, 0]), ecef(B.west, B.north)) < 1e-6);
  const { W, H } = tileSizeM(L, Y);
  assert.ok(d(apply([W, 0, H]), ecef(B.east, B.south)) < 0.5, `${d(apply([W, 0, H]), ecef(B.east, B.south))} m`);
});

// --- The world tree.
const glbOf = (l, x, y) => write({ ...T0_TILE(rectOf(l, x, y)), level: 18 - l }, { L: l, x, y, rectMm: rectOf(l, x, y) });
function cellTiles(cx, cy) {
  const out = [];
  const add = (l, x, y) => {
    out.push({ L: l, x, y, glb: glbOf(l, x, y) });
    if (l < 18) for (const c of childTiles(l, x, y)) add(c.L, c.x, c.y);
  };
  add(16, cx, cy);
  return out;
}
const META = { water_level_m: 0, level_vertical_tolerance_m: [0.03, 0.15, 0.4, 0.8, 1.6], level_skirt_m: [0.55, 0.55, 0.875, 1.75, 3.5], draw_hysteresis_m: 440, starts: [{ name: "a", lat: (B.south + B.north) / 2, lon: (B.west + B.east) / 2, height_m: 12, heading_deg: 90 }] };

test("the world tree: tileset.json with two roots, subtrees at L0, L7, L14, content where the tiles are", () => {
  const out = join(SCRATCH, "world");
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  const [cx, cy] = [X >> 2, Y >> 2];
  const tiles = [{ L: 14, x: cx >> 2, y: cy >> 2, glb: glbOf(14, cx >> 2, cy >> 2) }, { L: 15, x: cx >> 1, y: cy >> 1, glb: glbOf(15, cx >> 1, cy >> 1) }, ...cellTiles(cx, cy)];
  writeWorld({ out, tiles, metadata: META });
  const ts = JSON.parse(readFileSync(join(out, "tileset.json"), "utf8"));
  assert.equal(ts.asset.version, "1.1");
  assert.equal(ts.metadata.properties.format_version, 13);
  assert.deepEqual(ts.metadata.properties.starts_name, ["a"]);
  assert.equal(ts.root.children.length, 2);
  assert.equal(ts.root.children[1].content.uri, "e/t/{level}/{x}/{y}.glb");
  assert.equal(ts.root.children[0].implicitTiling.subtrees.uri, "w/s/{level}/{x}/{y}.subtree");
  assert.equal(ts.root.children[0].geometricError, 26214.4);
  for (const f of ["w/s/0/0/0.subtree", "e/s/0/0/0.subtree"]) assert.ok(existsSync(join(out, f)), f);
  const ix = (l, x) => x - 2 ** l; // east root
  assert.ok(existsSync(join(out, `e/s/7/${ix(7, X >> 11)}/${Y >> 11}.subtree`)));
  assert.ok(existsSync(join(out, `e/s/14/${ix(14, X >> 4)}/${Y >> 4}.subtree`)));
  assert.ok(existsSync(join(out, `e/t/18/${ix(18, X)}/${Y}.glb`)));
  // The L14 subtree: content at its root (the T4 tile) and at the 16 T0 tiles.
  const st = readSubtree(readFileSync(join(out, `e/s/14/${ix(14, X >> 4)}/${Y >> 4}.subtree`)));
  assert.equal(st.content(0, 0, 0), true);
  assert.equal(st.content(4, X & 15, Y & 15), true);
  assert.equal(st.available(4, (X & 15) ^ 1, Y & 15), true);
  assert.equal(st.content(4, (X & 12) ^ 8, Y & 15), false);
  const root = readSubtree(readFileSync(join(out, "e/s/0/0/0.subtree")));
  assert.equal(root.available(0, 0, 0), true);
  assert.equal(root.content(0, 0, 0), false);
  assert.equal(root.childSubtree(ix(7, X >> 11), Y >> 11), true);
  const west = readSubtree(readFileSync(join(out, "w/s/0/0/0.subtree")));
  assert.equal(west.available(0, 0, 0), true);
  assert.equal(west.childSubtrees(), 0);
});

test("the world tree refuses a tile without its parent, a cell not whole, and no start", () => {
  const out = join(SCRATCH, "refused");
  const [cx, cy] = [X >> 2, Y >> 2];
  const whole = cellTiles(cx, cy);
  const up = [{ L: 14, x: cx >> 2, y: cy >> 2, glb: glbOf(14, cx >> 2, cy >> 2) }, { L: 15, x: cx >> 1, y: cy >> 1, glb: glbOf(15, cx >> 1, cy >> 1) }];
  assert.throws(() => writeWorld({ out, tiles: [up[0], ...whole], metadata: META }), /16\/.* has no parent tile 15\//);
  assert.throws(() => writeWorld({ out, tiles: [...up, ...whole.filter((t) => !(t.L === 18 && t.x === X && t.y === Y))], metadata: META }), /cell 16\/.* is not whole/);
  assert.throws(() => writeWorld({ out, tiles: [...up, ...whole], metadata: { ...META, starts: [] } }), /start/);
  // A water level that is there must be a number; leaving it out is the way to say no water (the test below).
  for (const bad of [undefined, null, "none", Number.NaN]) assert.throws(() => writeWorld({ out, tiles: [...up, ...whole], metadata: { ...META, water_level_m: bad } }), /world: water_level_m .* must be a number, or left out \(no water\)/u, String(bad));
  // Never over a folder that holds anything.
  mkdirSync(out, { recursive: true });
  writeFileSync(join(out, "keep.txt"), "x");
  assert.throws(() => writeWorld({ out, tiles: [...up, ...whole], metadata: META }), /already holds/);
  assert.ok(existsSync(join(out, "keep.txt")));
});

test("a world without a water level: written, its metadata without water_level_m (no water drawn); with one, it is there", () => {
  const [cx, cy] = [X >> 2, Y >> 2];
  const tiles = [{ L: 14, x: cx >> 2, y: cy >> 2, glb: glbOf(14, cx >> 2, cy >> 2) }, { L: 15, x: cx >> 1, y: cy >> 1, glb: glbOf(15, cx >> 1, cy >> 1) }, ...cellTiles(cx, cy)];
  const { water_level_m: _, ...dry } = META;
  for (const [name, metadata, want] of [["dry", dry, undefined], ["wet", { ...META, water_level_m: -1.07 }, -1.07]]) {
    const out = join(SCRATCH, `water-${name}`);
    writeWorld({ out, tiles, metadata });
    const { properties } = JSON.parse(readFileSync(join(out, "tileset.json"), "utf8")).metadata;
    assert.equal(Object.hasOwn(properties, "water_level_m"), want !== undefined, name);
    assert.equal(properties.water_level_m, want, name);
    assert.equal(properties.draw_hysteresis_m, META.draw_hysteresis_m, name);
  }
});

// The T2 tile (grid level 16) of the cell both made-up T0 tiles lie in: the
// side check reads which cells are built from the T2 tiles given with them.
const CELL_TILE = (() => {
  const [cx, cy] = [X >> 2, Y >> 2];
  assert.equal((X + 1) >> 2, cx, "the made-up T0 tile and its east neighbour lie in one cell");
  const rectMm = rectOf(16, cx, cy);
  return { L: 16, x: cx, y: cy, glb: write({ ...T0_TILE(rectMm), level: 2 }, { L: 16, x: cx, y: cy, rectMm }) };
})();

test("sideMismatches finds a point on a shared side that only one tile has", () => {
  const east = { L, x: X + 1, y: Y, rectMm: rectOf(L, X + 1, Y) };
  const a = { L, x: X, y: Y, glb: write(T0_TILE()) };
  assert.deepEqual(sideMismatches([CELL_TILE, a, { ...east, glb: write(T0_TILE(east.rectMm), east) }]), []);
  // A T-junction: the east tile's west side gets one more point.
  const [w, s, , n] = east.rectMm;
  const extra = part("ground", 0, [[P(w, s), P(w + 20, Math.round(s + (n - s) / 4)), P(w, Math.round(s + (n - s) / 4))]]);
  const tile = T0_TILE(east.rectMm, [extra]);
  const found = sideMismatches([CELL_TILE, a, { ...east, glb: write(tile, east) }]);
  assert.equal(found.length, 1);
  assert.equal(found[0].side, "east");
  assert.equal(found[0].a, `${L}/${X}/${Y}`);
  assert.equal(found[0].only_a + found[0].only_b, 1);
});

test("sideMismatches gives each differing side's gap in mm: the unpartnered point's height off the neighbour's side line", () => {
  const east = { L, x: X + 1, y: Y, rectMm: rectOf(L, X + 1, Y) };
  const a = { L, x: X, y: Y, glb: write(T0_TILE()) };
  const [w, s, , n] = east.rectMm;
  const my = Math.round((s + n) / 2);
  const q = Math.round(s + (n - s) / 4);
  // The neighbour's side line runs straight between its points at s and my: the extra point stands 7 mm above it.
  const t = (q - s) / (my - s);
  const line = (1 - t) * H0(w / 1000, s / 1000) + t * H0(w / 1000, my / 1000);
  const raised = [w / 1000, line + 0.007, -q / 1000];
  const extra = part("ground", 0, [[P(w, s), P(w + 20, q), raised]]);
  const found = sideMismatches([CELL_TILE, a, { ...east, glb: write(T0_TILE(east.rectMm, [extra]), east) }]);
  assert.equal(found.length, 1);
  assert.ok(Math.abs(found[0].gap_mm - 7) < 0.5, `gap ${found[0].gap_mm} mm, 7 mm wanted`);
  // Skirt bottoms on the side are not the side's line: the gap is not 550 mm.
  const flat = sideMismatches([CELL_TILE, a, { ...east, glb: write(T0_TILE(east.rectMm, [part("ground", 0, [[P(w, s), P(w + 20, q), [w / 1000, line, -q / 1000]]])]), east) }]);
  assert.ok(flat[0].gap_mm < 0.5, `gap ${flat[0].gap_mm} mm on the line`);
});

test("sideMismatches compares heights where both tiles have a point: refused past their rounding, not within it", () => {
  const east = { L, x: X + 1, y: Y, rectMm: rectOf(L, X + 1, Y) };
  const a = { L, x: X, y: Y, glb: write(T0_TILE()) };
  const lifted = (dy) => {
    const tile = T0_TILE(east.rectMm);
    return sideMismatches([CELL_TILE, a, { ...east, glb: write({ ...tile, parts: tile.parts.map((p) => ({ ...p, positions: p.positions.map((v, k) => (k % 3 === 1 ? v + dy : v)) })) }, east) }]);
  };
  const found = lifted(0.02);
  assert.equal(found.length, 1);
  assert.deepEqual([found[0].side, found[0].only_a, found[0].only_b], ["east", 0, 0]);
  assert.ok(found[0].apart >= 3, `${found[0].apart} points at another height`);
  assert.ok(Math.abs(found[0].gap_mm - 20) < 1, `gap ${found[0].gap_mm} mm, 20 mm wanted`);
  assert.deepEqual(lifted(0.00001), []);
});

test("sideMismatches at a shore: a pond that touches the side under both tiles' ground is no gap; ground against the neighbour's water alone is", () => {
  const east = { L, x: X + 1, y: Y, rectMm: rectOf(L, X + 1, Y) };
  const a = { L, x: X, y: Y, glb: write(T0_TILE()) };
  const [w, s, , n] = east.rectMm;
  const my = Math.round((s + n) / 2);
  const low = ([x, y, z]) => [x, y - 0.3, z];
  const water = (points) => part("water", 0, [points]);
  const pond = T0_TILE(east.rectMm, [water([low(P(w, my)), low(P(w + 20000, my - 5000)), low(P(w + 20000, my + 5000))])]);
  assert.deepEqual(sideMismatches([CELL_TILE, a, { ...east, glb: write(pond, east) }]), []);
  const flooded = T0_TILE(east.rectMm);
  flooded.parts = flooded.parts.filter((p) => !p.skirt).map((p) => ({ ...p, node: "water", positions: p.positions.map((v, k) => (k % 3 === 1 ? v - 2 : v)) }));
  const found = sideMismatches([CELL_TILE, a, { ...east, glb: write(flooded, east) }]);
  assert.equal(found.length, 1);
  assert.ok(Math.abs(found[0].gap_mm - 2000) < 1, `gap ${found[0].gap_mm} mm`);
});

test("sideMismatches where land ends on the side: its top over water both tiles have is no gap; that water at two heights is", () => {
  const east = { L, x: X + 1, y: Y, rectMm: rectOf(L, X + 1, Y) };
  const flooded = (tile, dy) => tile.parts.filter((p) => !p.skirt).map((p) => ({ ...p, node: "water", positions: p.positions.map((v, k) => (k % 3 === 1 ? v + dy : v)) }));
  const bank = T0_TILE();
  const a = { L, x: X, y: Y, glb: write({ ...bank, parts: [...bank.parts, ...flooded(bank, -2)] }) };
  const sea = (dy) => {
    const tile = T0_TILE(east.rectMm);
    return sideMismatches([CELL_TILE, a, { ...east, glb: write({ ...tile, parts: flooded(tile, dy) }, east) }]);
  };
  assert.deepEqual(sea(-2), []);
  const found = sea(-2.5);
  assert.equal(found.length, 1);
  assert.ok(Math.abs(found[0].gap_mm - 500) < 1, `gap ${found[0].gap_mm} mm, the water's 500 mm wanted`);
});

test("sideMismatches where land ends on the side against the neighbour's water: its face must come down to it, its skirt does not count", () => {
  const east = { L, x: X + 1, y: Y, rectMm: rectOf(L, X + 1, Y) };
  const [, s, e, n] = RECT;
  const my = Math.round((s + n) / 2);
  const beside = (drop, face) => {
    const down = (p) => [p[0], p[1] - drop, p[2]];
    const quads = [[P(e, s), P(e, my)], [P(e, my), P(e, n)]];
    const quay = part("ground", 0, quads.flatMap(([a, b]) => [[a, down(a), b], [b, down(a), down(b)]]));
    const sea = T0_TILE(east.rectMm);
    sea.parts = sea.parts.filter((p) => !p.skirt).map((p) => ({ ...p, node: "water", positions: p.positions.map((v, k) => (k % 3 === 1 ? v - drop : v)) }));
    return sideMismatches([CELL_TILE, { L, x: X, y: Y, glb: write(T0_TILE(RECT, face ? [quay] : [])) }, { ...east, glb: write(sea, east) }]);
  };
  // 0.55 m is the skirt's own depth: its bottom, or the face's foot, is at the water.
  for (const drop of [0.55, 2]) {
    assert.deepEqual(beside(drop, true), [], `a face of ${drop} m`);
    const found = beside(drop, false);
    assert.equal(found.length, 1, `no face, ${drop} m`);
    assert.equal(found[0].apart, 3, `every point of the side, ${drop} m`);
    assert.ok(Math.abs(found[0].gap_mm - drop * 1000) < 1, `gap ${found[0].gap_mm} mm, ${drop * 1000} mm wanted`);
  }
});

// PHP-249: every implicit tile's region has the root's heights (−4096 to
// 12288 m); a viewer culls by it, so ground beyond them is refused by name.
test("refused by name: a point above or below the world's heights (−4096 to 12288 m)", () => {
  const lift = (dy) => ({ ...T0_TILE(), parts: T0_TILE().parts.map((p) => ({ ...p, positions: p.positions.map((v, k) => (k % 3 === 1 ? v + dy : v)) })) });
  assert.throws(() => write(lift(-4110 - 20)), /heights .*-4096.*12288/);
  assert.throws(() => write(lift(12300)), /heights .*-4096.*12288/);
  assert.ok(write(lift(-4000)).length > 0);
  assert.ok(write(lift(12200)).length > 0);
});

// PHP-250: the world is built only within the band of whole cell rows
// 2185 to 63350 (about 84° S to 84° N); a tile
// outside it (a pole row is millimetres wide) is refused by name.
test("refused by name: a tile outside the built band (about 84° S to 84° N); its edge rows inside it, and a T3 or T4 tile straddling its edge, are written", () => {
  const at = (l, x, y) => {
    const b = tileBounds(l, x, y);
    const pr = createProjection({ lon: (b.west + b.east) / 2, lat: (b.south + b.north) / 2 });
    const r = [Math.round(pr.toPlan([b.west, 0])[0] * 1000), Math.round(pr.toPlan([0, b.south])[1] * 1000), Math.round(pr.toPlan([b.east, 0])[0] * 1000), Math.round(pr.toPlan([0, b.north])[1] * 1000)];
    const tile = { level: T_LEVELS.indexOf(l), palette: [["area:grass", "area_grass"]], parts: [{ node: "ground", feature: 0, group: -1, positions: [r[0] / 1000, 1, -r[1] / 1000, r[2] / 1000, 1, -r[1] / 1000, r[2] / 1000, 1, -r[3] / 1000], normals: [0, 1, 0, 0, 1, 0, 0, 1, 0], indices: [0, 2, 1] }] };
    return () => tileGlb(tile, { L: l, x, y, rectMm: r, projection: pr, materials: MATERIALS });
  };
  for (const [l, x, y] of [[18, 12345, 0], [18, 54321, 2 ** 18 - 1], [16, 777, 0], [18, 1000, 2185 * 4 - 1], [18, 1000, 63351 * 4], [14, 10, Math.floor(2185 / 4) - 1], [14, 10, Math.floor(63351 / 4) + 1]]) {
    assert.throws(at(l, x, y), /outside the built band/, `tile ${l}/${x}/${y}`);
  }
  for (const [l, x, y] of [[18, 1000, 2185 * 4], [18, 1000, 63351 * 4 - 1], [16, 777, 2185], [16, 777, 63350], [14, 10, Math.floor(2185 / 4)], [15, 10, Math.floor(63350 / 2)]]) {
    assert.ok(at(l, x, y)().length > 0, `tile ${l}/${x}/${y}, a row on the band's edge`);
  }
});

// --- The water mask (docs/TILES3D_FORMAT.md, The water mask; the water
// design's N1 and N2): a 256 × 256 8-bit grey PNG over the tile's
// rectangle in an EXT_structural_metadata property texture, 255 water, 0
// land, rows north to south. Made-up masks. The PNGs of the reader's
// cases are made here (pngOf), not by the writer under test.
const MN = 256;
const maskOf = (texels) => {
  const m = new Uint8Array(MN * MN);
  for (const [c, r] of texels) m[r * MN + c] = 255;
  return m;
};
const NW = maskOf([[0, 0]]);
const WATER_CLASS = { properties: { water: { type: "SCALAR", componentType: "UINT8", normalized: true, semantic: "WATERMASK" } } };
const WATER_TEXTURE = { class: "water_mask", properties: { water: { index: 0, texCoord: 0, channels: [0] } } };
const masked = (mask = NW, tile = T0_TILE()) => write({ ...tile, water_mask: mask });

/** A PNG chunk: length, type, data, CRC (big-endian). */
const chunk = (type, data) => {
  const body = Buffer.concat([Buffer.from(type, "latin1"), Buffer.from(data)]);
  const out = Buffer.alloc(body.length + 8);
  out.writeUInt32BE(data.length, 0);
  body.copy(out, 4);
  out.writeUInt32BE(crc32(body), body.length + 4);
  return out;
};
/**
 * A PNG of `pixels` (row by row, `channels` bytes a pixel, 8 bits), each
 * row filtered by filters(r) (0 none, 1 sub, 2 up, 3 average, 4 Paeth);
 * header fields overridable; `extra` chunks before the IDAT.
 */
function pngOf(pixels, { width = MN, height = MN, channels = 1, depth = 8, colour = 0, interlace = 0, filterMethod = 0, filters = () => 0, extra = [] } = {}) {
  const stride = width * channels;
  const raw = Buffer.alloc(height * (stride + 1));
  const at = (r, i) => (r < 0 || i < 0 ? 0 : pixels[r * stride + i]);
  for (let r = 0; r < height; r += 1) {
    const f = filters(r);
    raw[r * (stride + 1)] = f;
    for (let i = 0; i < stride; i += 1) {
      const [a, b, c] = [at(r, i - channels), at(r - 1, i), at(r - 1, i - channels)];
      const p = a + b - c;
      const paeth = Math.abs(p - a) <= Math.abs(p - b) && Math.abs(p - a) <= Math.abs(p - c) ? a : Math.abs(p - b) <= Math.abs(p - c) ? b : c;
      const predict = [0, a, b, (a + b) >> 1, paeth][f] ?? 0;
      raw[r * (stride + 1) + 1 + i] = (at(r, i) - predict) & 255;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr.set([depth, colour, 0, filterMethod, interlace], 8);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), ...extra, chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}
/** The written tile with its mask's image replaced by `png` (a new view at the BIN's end). */
const withImage = (glb, png, fields = {}) => extendGlb(glb, (j, view) => (j.images[0].bufferView = view(new Uint8Array(png), fields)));
/** A PNG's chunks: [{ type, at (its length field's offset), data }]. */
const chunksOf = (png) => {
  const out = [];
  for (let at = 8; at < png.length; ) {
    const len = png.readUInt32BE(at);
    out.push({ type: png.toString("latin1", at + 4, at + 8), at, data: png.subarray(at + 8, at + 8 + len) });
    at += 12 + len;
  }
  return out;
};
const imageOf = (glb) => {
  const { json, bin } = splitGlb(glb);
  const v = json.bufferViews[json.images[0].bufferView];
  return Buffer.from(bin.subarray(v.byteOffset, v.byteOffset + v.byteLength));
};

test("a tile with a water mask: the property texture, texture, sampler and image exactly as the format says, its own 8-byte view; read back the same, rows north to south", () => {
  const glb = masked();
  const t = readTile(glb, { L, x: X, y: Y });
  const J = t.json;
  const meta = J.extensions.EXT_structural_metadata;
  assert.deepEqual(meta.schema, { id: "worldkit_features", classes: { feature: { properties: { key: { type: "STRING" }, material: { type: "STRING" } } }, water_mask: WATER_CLASS } });
  assert.deepEqual(meta.propertyTextures, [WATER_TEXTURE]);
  assert.equal(meta.propertyTables.length, 1);
  assert.deepEqual(J.textures, [{ sampler: 0, source: 0 }]);
  assert.deepEqual(J.samplers, [{ magFilter: 9728, minFilter: 9728, wrapS: 33071, wrapT: 33071 }]);
  assert.equal(J.images.length, 1);
  const k = J.images[0].bufferView;
  assert.deepEqual(J.images[0], { bufferView: k, mimeType: "image/png" });
  const view = J.bufferViews[k];
  assert.deepEqual(Object.keys(view).sort(), ["buffer", "byteLength", "byteOffset"]);
  assert.equal(view.buffer, 0);
  assert.equal(view.byteOffset % 8, 0, "the image's view on a multiple of 8 bytes");
  assert.deepEqual(J.extensionsUsed, ["EXT_mesh_features", "EXT_meshopt_compression", "EXT_structural_metadata", "KHR_mesh_quantization"]);
  assert.ok(!/TEXCOORD|texCoord|propertyTextures/u.test(JSON.stringify(J.meshes)), "no primitive references the mask");
  // The image itself, read here: a 256 × 256 8-bit grey PNG, not interlaced.
  const png = imageOf(glb);
  const [ihdr] = chunksOf(png);
  assert.equal(ihdr.type, "IHDR");
  assert.deepEqual([ihdr.data.readUInt32BE(0), ihdr.data.readUInt32BE(4), ...ihdr.data.subarray(8)], [256, 256, 8, 0, 0, 0, 0]);
  // Read back: the north-west texel alone is water, and a made-up mask of many texels is the same bytes.
  assert.deepEqual(t.water_mask, NW);
  let seed = 11;
  const many = maskOf(Array.from({ length: 3000 }, () => [(seed = (seed * 48271) % 2147483647) % MN, (seed = (seed * 48271) % 2147483647) % MN]));
  assert.deepEqual(readTile(masked(many), { L, x: X, y: Y }).water_mask, many);
  // A tile without a mask has none of it.
  const plain = readTile(write(T0_TILE()), { L, x: X, y: Y });
  assert.equal(plain.water_mask, null);
  for (const key of ["textures", "samplers", "images"]) assert.equal(plain.json[key], undefined, key);
  assert.equal(plain.json.extensions.EXT_structural_metadata.propertyTextures, undefined);
  assert.deepEqual(Object.keys(plain.json.extensions.EXT_structural_metadata.schema.classes), ["feature"]);
});

test("a tile with no mesh (all water) is the format's one form: the placement alone, the mask, no property table, two buffers", () => {
  const all = new Uint8Array(MN * MN).fill(255);
  const glb = write({ level: 0, palette: [], parts: [], water_mask: all, collision: { convex: [] } });
  const { json, bin } = splitGlb(glb);
  assert.deepEqual(json.nodes, [{ name: "placement", matrix: json.nodes[0].matrix }]);
  assert.equal(json.nodes[0].matrix.length, 16);
  assert.deepEqual(json.scenes, [{ nodes: [0] }]);
  for (const key of ["meshes", "accessors", "materials"]) assert.equal(json[key], undefined, key);
  assert.deepEqual(json.extensionsUsed, ["EXT_mesh_features", "EXT_meshopt_compression", "EXT_structural_metadata", "KHR_mesh_quantization"]);
  assert.deepEqual(json.extensionsRequired, ["EXT_meshopt_compression", "KHR_mesh_quantization"]);
  assert.deepEqual(Object.keys(json.extensions), ["EXT_structural_metadata"]);
  assert.deepEqual(json.extensions.EXT_structural_metadata, { schema: { id: "worldkit_features", classes: { water_mask: WATER_CLASS } }, propertyTextures: [WATER_TEXTURE] });
  assert.equal(json.bufferViews.length, 1);
  assert.deepEqual(json.images, [{ bufferView: 0, mimeType: "image/png" }]);
  assert.deepEqual(json.buffers, [{ byteLength: bin.length }, { byteLength: 4, extensions: { EXT_meshopt_compression: { fallback: true } } }]);
  const t = readTile(glb, { L, x: X, y: Y });
  assert.deepEqual(t.meshes(), []);
  assert.deepEqual(t.features, []);
  assert.deepEqual(t.water_mask, all);
  // A tile with neither a mesh nor a mask holds nothing: refused.
  assert.throws(() => write({ level: 0, palette: [], parts: [], collision: { convex: [] } }), /no mesh and no water mask/);
});

test("the writer refuses a mask of another size, values other than 0 and 255, or no water; a world without water_level_m refuses a tile with a mask", () => {
  const off = maskOf([[0, 0]]);
  off[7 * MN + 5] = 128;
  assert.throws(() => masked(off), /water mask: value 128 at column 5, row 7, not 0 or 255/);
  assert.throws(() => masked(new Uint8Array(128 * 128).fill(255)), /water mask: 16384 values, not 256 × 256/);
  assert.throws(() => masked(new Uint8Array(MN * MN)), /water mask: no water texel \(255\): a tile without water carries no mask/);
  const [cx, cy] = [X >> 2, Y >> 2];
  const tiles = [{ L: 14, x: cx >> 2, y: cy >> 2, glb: glbOf(14, cx >> 2, cy >> 2) }, { L: 15, x: cx >> 1, y: cy >> 1, glb: glbOf(15, cx >> 1, cy >> 1) }, ...cellTiles(cx, cy).map((t) => (t.L === L && t.x === X && t.y === Y ? { ...t, glb: masked() } : t))];
  const { water_level_m: _, ...dry } = META;
  assert.throws(() => writeWorld({ out: join(SCRATCH, "mask-dry"), tiles, metadata: dry }), new RegExp(`world: tile ${L}/${X}/${Y} carries a water mask, and the world has no water_level_m \\(no water\\)`, "u"));
  assert.equal(writeWorld({ out: join(SCRATCH, "mask-wet"), tiles, metadata: META }).tiles, tiles.length);
});

test("the reader decodes a mask filtered any of the PNG's five ways", () => {
  let seed = 5;
  const mask = maskOf(Array.from({ length: 9000 }, () => [(seed = (seed * 48271) % 2147483647) % MN, (seed = (seed * 48271) % 2147483647) % MN]));
  const glb = withImage(masked(), pngOf(mask, { filters: (r) => r % 5 }));
  assert.deepEqual(readTile(glb, { L, x: X, y: Y }).water_mask, mask);
});

test("the reader refuses a mask that is not the format's, each by name", () => {
  const base = masked();
  const png = imageOf(base);
  const at = { L, x: X, y: Y };
  const edit = (f) => editGlb(base, f);
  const meta = (j) => j.extensions.EXT_structural_metadata;
  const idat = chunksOf(png).find((c) => c.type === "IDAT");
  const short = (() => {
    // 20 bytes cut off the IDAT's data, its length and CRC made right: the zlib stream ends early.
    const data = idat.data.subarray(0, idat.data.length - 20);
    return Buffer.concat([png.subarray(0, idat.at), chunk("IDAT", data), png.subarray(idat.at + 12 + idat.data.length)]);
  })();
  const badCrc = Buffer.from(png);
  badCrc[idat.at + 8 + idat.data.length] ^= 1;
  const value = maskOf([[0, 0]]);
  value[7 * MN + 5] = 128;
  const rgb = new Uint8Array(MN * MN * 3).fill(255);
  const ga = new Uint8Array(MN * MN * 2).fill(255);
  const cases = [
    ["a value other than 0 and 255", withImage(base, pngOf(value)), /water mask: value 128 at column 5, row 7, not 0 or 255/],
    ["another size", withImage(base, pngOf(new Uint8Array(128 * 128).fill(255), { width: 128, height: 128 })), /water mask: the PNG is 128 × 128, bit depth 8, colour type 0, .*: not 256 × 256, 8-bit grey/],
    ["no water texel", withImage(base, pngOf(new Uint8Array(MN * MN))), /water mask: no water texel \(255\): a tile without water carries no mask/],
    ["a truncated PNG (20 bytes off the IDAT)", withImage(base, short), /water mask: the PNG's data does not inflate/],
    ["a bad CRC", withImage(base, badCrc), /water mask: the PNG's IDAT chunk: bad CRC/],
    ["the PNG cut short (no IEND)", withImage(base, png.subarray(0, png.length - 12)), /water mask: the PNG does not end with IEND/],
    ["the PNG cut inside a chunk", withImage(base, png.subarray(0, png.length - 5)), /water mask: the PNG's chunk at byte \d+ runs past its \d+ bytes/],
    ["255 rows of data under a 256-row header", withImage(base, (() => {
      const rows = pngOf(new Uint8Array(MN * 255).fill(255), { height: 255 });
      const [ihdr] = chunksOf(rows);
      const head = Buffer.from(ihdr.data);
      head.writeUInt32BE(MN, 4);
      return Buffer.concat([rows.subarray(0, 8), chunk("IHDR", head), rows.subarray(8 + 12 + 13)]);
    })()), /water mask: the PNG's data inflates to 65535 bytes, not 256 rows of 1 \+ 256/],
    ["not a PNG", withImage(base, Buffer.concat([Buffer.from("GIF89a\0\0"), png.subarray(8)])), /water mask: not a PNG/],
    ["a chunk other than IHDR, IDAT and IEND", withImage(base, pngOf(maskOf([[0, 0]]), { extra: [chunk("tEXt", Buffer.from("a\0b"))] })), /water mask: the PNG's tEXt chunk: not IHDR, IDAT or IEND/],
    ["a row filter type 5", withImage(base, pngOf(maskOf([[0, 0]]), { filters: (r) => (r === 3 ? 5 : 0) })), /water mask: row 3 has filter type 5, not 0 to 4/],
    ["an RGB PNG", withImage(base, pngOf(rgb, { channels: 3, colour: 2 })), /water mask: the PNG is 256 × 256, bit depth 8, colour type 2, .*: not 256 × 256, 8-bit grey/],
    ["a grey and alpha PNG", withImage(base, pngOf(ga, { channels: 2, colour: 4 })), /water mask: the PNG is 256 × 256, bit depth 8, colour type 4, .*: not 256 × 256, 8-bit grey/],
    ["texCoord 9", edit((j) => (meta(j).propertyTextures[0].properties.water.texCoord = 9)), /property texture 0: not the water mask \(texCoord 9, not 0\)/],
    ["another texture index", edit((j) => (meta(j).propertyTextures[0].properties.water.index = 1)), /property texture 0: not the water mask \(index 1, not 0\)/],
    ["another channel", edit((j) => (meta(j).propertyTextures[0].properties.water.channels = [1])), /property texture 0: not the water mask \(channels \[1\], not \[0\]\)/],
    ["another class", edit((j) => (meta(j).propertyTextures[0].class = "feature")), /property texture 0: not the water mask \(class "feature", not "water_mask"\)/],
    ["a second property texture", edit((j) => meta(j).propertyTextures.push(structuredClone(WATER_TEXTURE))), /property textures: 2, not the water mask alone/],
    ["another semantic", edit((j) => (meta(j).schema.classes.water_mask.properties.water.semantic = "MASK")), /schema class water_mask: not the water mask's/],
    ["a linear sampler", edit((j) => (j.samplers[0].magFilter = 9729)), /textures, samplers and images: not the water mask's alone/],
    ["another mime type", edit((j) => (j.images[0].mimeType = "image/jpeg")), /textures, samplers and images: not the water mask's alone/],
    ["the image's view off 8 bytes", extendGlb(base, (j, view) => {
      const k = view(new Uint8Array(Buffer.concat([Buffer.alloc(4), png])));
      Object.assign(j.bufferViews[k], { byteOffset: j.bufferViews[k].byteOffset + 4, byteLength: png.length });
      j.images[0].bufferView = k;
    }), /water mask: the image's view \d+ at byte \d+: not on a multiple of 8/],
    ["feature ids in a texture", edit((j) => j.meshes[0].primitives[0].extensions.EXT_mesh_features.featureIds.push({ featureCount: 1, texture: { index: 0, texCoord: 0, channels: [0] } })), /feature ids in a texture/],
  ];
  for (const [what, glb, named] of cases) assert.throws(() => readTile(glb, at), named, what);
});

test("objects: a tile of any level carries them in asset.extras.objects, each anchored in tile fractions, with its size; refused by name when malformed", () => {
  const [w, s, e, n] = RECT;
  const middle = [(w + e) / 2000, 12.5, -(s + n) / 2000];
  const tree = { kind: 16, variant: 3, model: 1, flags: 5, heading: 16384, scale: 1.25, at: middle };
  const glb = write({ ...T0_TILE(), objects: [tree] });
  const { objects } = readTile(glb, { L, x: X, y: Y }).json.asset.extras;
  assert.equal(objects.length, 1);
  const [u, height, v] = objects[0].at;
  assert.deepEqual({ ...objects[0], at: null }, { kind: 16, variant: 3, model: 1, flags: 5, heading: 16384, scale: 1.25, at: null });
  assert.ok(Math.abs(u - 0.5) < 1e-3 && Math.abs(v - 0.5) < 1e-3 && height === 12.5, `the tree at ${objects[0].at}, not the tile's middle`);
  // A tile without objects carries none.
  assert.equal(readTile(write(T0_TILE()), { L, x: X, y: Y }).json.asset.extras.objects, undefined);
  const l2 = { L: L - 2, x: Math.floor(X / 4), y: Math.floor(Y / 4), rectMm: rectOf(L - 2, Math.floor(X / 4), Math.floor(Y / 4)) };
  assert.equal(readTile(write({ ...T0_TILE(l2.rectMm), level: 2, objects: [tree] }, l2), l2).json.asset.extras.objects.length, 1);
  // Refused, named: a heading of a full turn, a size of none, a key missing.
  assert.throws(() => write({ ...T0_TILE(), objects: [{ ...tree, heading: 65536 }] }), /objects\[0\]: heading/);
  assert.throws(() => write({ ...T0_TILE(), objects: [{ ...tree, scale: 0 }] }), /objects\[0\]: scale/);
  const { scale: _scale, ...noScale } = tree;
  assert.throws(() => write({ ...T0_TILE(), objects: [noScale] }), /objects\[0\]: keys/);
  const { model: _model, ...noModel } = tree;
  assert.throws(() => write({ ...T0_TILE(), objects: [noModel] }), /objects\[0\]: keys/);
});

test("pack a build with its models, check every byte, and refuse what is damaged or incomplete", async () => {
  const { publish } = await import("../tools/world-release.mjs");
  const { digest } = await import("../pipeline/lib/file-inventory.mjs");
  const store = join(SCRATCH,"releases");
  const build = join(SCRATCH,"ready");
  const tiles = join(build,"tiles"), assets = join(build,"assets");
  mkdirSync(tiles,{recursive:true});
  mkdirSync(join(assets,"trees/test"),{recursive:true});
  writeFileSync(join(assets,"materials.json"),"{}");
  const x = X >> 4, y = Y >> 4;
  writeWorld({out:tiles, tiles:[{L:14,x,y,glb:glbOf(14,x,y)}, {L:15,x:X>>3,y:Y>>3,glb:glbOf(15,X>>3,Y>>3)}, ...cellTiles(X>>2,Y>>2).map(t => t.L === 16 ? {L:t.L,x:t.x,y:t.y,openWater:true} : t)], metadata:META});
  const meta = {world:"a".repeat(40),harness:"b".repeat(40),assets:"c".repeat(40),downloads:"d".repeat(64),
    toolchain:{node:process.version},flags:["--grade"]};
  const model = "trees/test/0.glb";
  const make = value => {
    writeFileSync(join(assets,model),value);
    writeFileSync(join(tiles,"library.json"),JSON.stringify({format:"world-harness/object-library",version:3,
      kinds:[{index:0,draw_m:10,variants:[{index:0,name:"test",models:[{file:"test/0.glb",sha256:digest(value)}]}]}]}));
    return publish(build,store,meta);
  };
  const index = join(tiles,"tileset.json");
  const original = readFileSync(index);
  const invalid = JSON.parse(original);
  invalid.root.children[0].implicitTiling.availableLevels = 17;
  writeFileSync(index,JSON.stringify(invalid));
  assert.throws(() => make("bad"),/templates/);
  writeFileSync(index,original);
  const a = make("A");
  const {pack} = await import("../tools/world-release.mjs");
  const {inputKey} = await import("../tools/main-build.mjs");
  const {cpSync} = await import("node:fs");
  const receipt = {harness:meta.harness, places:meta.world, data:{files:1,sha256:digest("input\t"+digest("source"))}, place:"demo",
    flags:meta.flags, toolchain:meta.toolchain, verdict:"", release:{assets:meta.assets,
      files:JSON.parse(readFileSync(join(a,"release.json"))).files}};
  receipt.key = inputKey(receipt);
  const joined = join(SCRATCH,receipt.key);
  cpSync(build,join(joined,"out"),{recursive:true});
  const save = () => writeFileSync(join(joined,"complete.json"),JSON.stringify(receipt));
  save();
  const assetFile = join(joined,"places/assets.lock.json");
  const assetPin = {commit:meta.assets,files:{[model]:digest("A")}};
  mkdirSync(join(joined,"places"));
  writeFileSync(assetFile,JSON.stringify(assetPin));
  assert.throws(() => pack(joined,store),/acquisition/);
  receipt.release.downloads = meta.downloads;
  save();
  // Built before its pin's streets were staged: published, its streets would be bare.
  writeFileSync(assetFile,JSON.stringify({...assetPin,files:{...assetPin.files,"streets/18_5_6.webp":digest("map")}}));
  assert.throws(() => pack(joined,store),/Missing pinned asset out\/assets\/streets\/18_5_6\.webp/);
  writeFileSync(assetFile,JSON.stringify({...assetPin,files:{[model]:digest("B")}}));
  assert.throws(() => pack(joined,store),{message:`out/assets/${model}: expected ${digest("B")} from places/assets.lock.json, got ${digest("A")}`});
  writeFileSync(assetFile,JSON.stringify(assetPin));
  const packed = pack(joined,store);
  assert.equal(JSON.parse(readFileSync(join(packed,"release.json"))).downloads,meta.downloads);
  const {previewId} = await import("../tools/world-release.mjs");
  const place = join(joined,"places/demo");
  mkdirSync(join(place,"data"),{recursive:true});
  writeFileSync(join(place,"data/input"),"source");
  writeFileSync(join(place,"sources.json"),"{}");
  const pin = {sources:digest("{}"),files:{input:digest("source")}};
  writeFileSync(join(place,"downloads.lock.json"),JSON.stringify(pin));
  assetPin.files["textures/test.png"] = digest("test");
  mkdirSync(join(joined,"out/assets/textures"));
  writeFileSync(join(joined,"out/assets/textures/test.png"),"test");
  writeFileSync(assetFile,JSON.stringify(assetPin));
  const verdict = "the build fails: 1 reason (above)";
  const originalReceipt = receipt.release;
  delete receipt.release;
  receipt.verdict = verdict;
  save();
  writeFileSync(join(joined,"build.out.log"),verdict+"\n");
  assert.throws(()=>pack(joined,store),/successful/);
  const proof = previewId(joined);
  for (const [flags, reason] of [[[], /--grade/], [["--grade","--cells=16/1/1"], /--cells/]]) {
    const key = inputKey({...receipt,flags});
    const other = join(SCRATCH,key);
    cpSync(joined,other,{recursive:true});
    writeFileSync(join(other,"complete.json"),JSON.stringify({...receipt,flags,key}));
    assert.throws(()=>previewId(other),reason);
  }
  writeFileSync(assetFile,JSON.stringify({commit:meta.assets,files:{[model]:digest("A")}}));
  assert.throws(()=>pack(joined,store,"--preview="+proof),/preview/i);
  writeFileSync(assetFile,JSON.stringify(assetPin));
  const candidate = pack(joined,store,"--preview="+proof);
  assert.equal(JSON.parse(readFileSync(join(candidate,"release.json"))).preview.verdict,verdict);
  writeFileSync(join(joined,"out/assets/materials.json"),"edited");
  assert.throws(()=>pack(joined,store,"--preview="+proof),/preview/i);
  writeFileSync(join(joined,"out/assets/materials.json"),"{}");
  writeFileSync(join(joined,"build.out.log"),"crash");
  assert.throws(()=>previewId(joined),/verdict.*build\.out\.log/);
  receipt.verdict = "";
  rmSync(join(joined,"out/assets/textures"),{recursive:true});
  receipt.release = originalReceipt;
  save();
  delete assetPin.files["textures/test.png"];
  writeFileSync(assetFile,JSON.stringify(assetPin));
  writeFileSync(join(joined,"out/assets",model),"unexpected");
  assert.throws(() => pack(joined,store),/Changed file/);
  const library = JSON.parse(readFileSync(join(tiles,"library.json")));
  // Bare land has no trees and nothing on its streets, at any level.
  writeFileSync(join(tiles,"library.json"),JSON.stringify({...library,kinds:[]}));
  assert.ok(existsSync(publish(build,store,meta)));
  writeFileSync(join(tiles,"library.json"),JSON.stringify({...library,kinds:undefined}));
  assert.throws(() => publish(build,store,meta),/Invalid library/);
  delete library.kinds[0].draw_m;
  writeFileSync(join(tiles,"library.json"),JSON.stringify(library));
  assert.throws(() => publish(build,store,meta),/draw_m/);
  const b = make("B");
  assert.notEqual(b,a);
  assert.equal(readFileSync(join(a,"assets",model),"utf8"),"A");
  assert.equal(readFileSync(join(b,"assets",model),"utf8"),"B");
  rmSync(join(b,"tiles/library.json"));
  assert.throws(() => make("B"), /library.json/);
  writeFileSync(join(assets,model),"changed");
  assert.throws(() => publish(build,store,meta),/0.glb/);
  rmSync(join(tiles,"w/s/0/0/0.subtree"));
  assert.throws(() => make("C"), /subtree/);
});

test("open water stays available without a file, independently of its parent and siblings", () => {
  const out = join(SCRATCH, "sea");
  const tiles = [14, 15].map((L) => {
    const x = X >> (18 - L), y = Y >> (18 - L);
    return { L, x, y, glb: glbOf(L, x, y) };
  });
  tiles.push(...cellTiles(X >> 2, Y >> 2));
  for (const t of tiles) if (t.L === 16 || (t.L === 18 && t.x === X && t.y === Y)) {
    t.openWater = true;
    delete t.glb;
  }
  writeWorld({ out, tiles, metadata: META });
  const page = readSubtree(readFileSync(join(out, subtreeUri(14, X >> 4, Y >> 4))));
  for (const t of tiles) {
    const d = t.L - 14, mask = (1 << d) - 1;
    assert(page.available(d, t.x & mask, t.y & mask));
    assert.equal(page.content(d, t.x & mask, t.y & mask), !t.openWater);
    assert.equal(existsSync(join(out, contentUri(t.L, t.x, t.y))), !t.openWater);
  }
  const { water_level_m, ...dry } = META;
  assert.throws(() => writeWorld({ out, tiles, metadata: dry }), /water_level_m/);
  tiles[0] = { ...tiles[0], openWater: true, glb: undefined };
  assert.throws(() => writeWorld({ out, tiles, metadata: META }), /incomplete/);
});

test("the water certificate rejects holes, other keys, side geometry and extra records", async () => {
  const { openWater } = await import("../pipeline/lib/open-water.mjs");
  const { tileStage } = await import("../pipeline/lib/tile-meshes.mjs");
  const rect = [0, 0, 1000, 1000], key = "sea:outside";
  const mesh = {
    vertices: [[0,0], [1000,0], [1000,1000], [0,1000]].map(point => ({ point, height: -1 })),
    triangles: [[0,1,2], [0,2,3]].map(corners => ({ key, corners })),
    palette: [{ key, material: "water" }], buildings: [], barriers: [],
  };
  const stage = tileStage(mesh, { rect, level: 0, skirt_m: 0.55 });
  const accepts = (m, s) => openWater({ ...mesh, ...m }, { ...stage, ...s }, -1, rect);
  assert(accepts());
  assert(accepts({ triangles: [[1,2,3], [1,3,0]].map(corners => ({ key, corners })) }));
  assert(!accepts({ openings: [{}] }));
  assert(!accepts({ triangles: mesh.triangles.map(t => ({ ...t, key: "sea" })) }));
  assert(!accepts({ triangles: [mesh.triangles[0], mesh.triangles[0]] }));
  assert(!accepts({ vertices: mesh.vertices.map(v => ({ ...v, height: -2 })) }));
  for (const node of ["decks", "pieces", "ground", "barriers_wall"])
    assert(!accepts({}, { parts: [...stage.parts, { node }] }));
  for (const field of ["objects", "lights", "water_mask"]) assert(!accepts({}, { [field]: [{}] }));
  mesh.vertices[0].point[0] = 1;
  assert(!accepts());
});
