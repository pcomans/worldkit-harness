// Cesium's implicit-region and quantized-position tests, translated to the
// build's writer (pipeline/lib/tiles3d-write.mjs) and reader
// (pipeline/lib/glb-read.mjs) on made-up tiles at the edge lines: the
// region a 3D Tiles viewer derives for an implicit tile from our tileset's
// roots is the grid's tile (quad-grid tileBounds) with the root's heights;
// 16-bit positions decode to the tile's sides exactly and its heights
// within half a step, negative heights too.
//
// Translated from CesiumJS 1.148 (packages/engine/Specs/Scene/
// Implicit3DTileContentSpec.js; packages/core/Specs/
// AttributeCompressionSpec.js) and cesium-native v0.67.0
// (Cesium3DTiles/test/TestImplicitTilingUtilities.cpp,
// Cesium3DTilesSelection/test/TestLayerJsonTerrainLoader.cpp): Apache
// License 2.0; sources, copyright and changes in tests/cesium/support.mjs.
//
// Each case says what it changes from Cesium and what it leaves out.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";

import { readTile } from "../pipeline/lib/glb-read.mjs";
import { rootOf, tileBounds, tileSizeM } from "../pipeline/lib/quad-grid.mjs";
import { implicitRoot } from "../pipeline/lib/tiles3d-write.mjs";
import { glbOf } from "./cesium/make-worlds.mjs";
import { EPS, cesiumTest, near } from "./cesium/support.mjs";
import { cleanup, writeCells } from "./cesium/world.mjs";

test.after(cleanup);
const DEG = Math.PI / 180;
const ICS = "packages/engine/Specs/Scene/Implicit3DTileContentSpec.js";

/** The built band's first and last cell rows (grid level 16; pipeline/lib/quad-grid.mjs). */
const BAND = [2185, 63350];

/** Made-up tiles on the edge lines, (L, x, y) of the grid: [L, x, y, what]; `poles` adds the pole rows (outside the band). */
function edgeTiles(poles = true) {
  const out = [];
  for (const L of [14, 16, 18]) {
    const cols = 2 ** (L + 1);
    const rows = 2 ** L;
    out.push(
      [L, 0, rows / 2, "east of 180°, north of the equator"],
      [L, cols - 1, rows / 2 - 1, "west of 180°, south of the equator"],
      [L, cols / 2 - 1, rows / 2, "west of the prime meridian (the west root's last column)"],
      [L, cols / 2, rows / 2 - 1, "east of the prime meridian (the east root's first column)"],
      [L, 23456 % (cols / 8), Math.floor(BAND[0] * 2 ** (L - 16)), "the band's southern edge (84° S)"],
      [L, 65432 % (cols / 8), Math.floor((BAND[1] + 1) * 2 ** (L - 16)) - 1, "the band's northern edge (84° N)"],
    );
    if (poles) out.push([L, 12345 % (cols / 8), 0, "on the south pole"], [L, 54321 % (cols / 8), rows - 1, "on the north pole"]);
  }
  return out;
}

cesiumTest("region.implicit-subdivision-is-the-grid", `${ICS}:1077; cesium-native Cesium3DTiles/test/TestImplicitTilingUtilities.cpp:303; cesium-native Cesium3DTilesSelection/test/TestLayerJsonTerrainLoader.cpp:1004,1101`, () => {
  // Cesium: a viewer derives an implicit tile's region from its root's:
  // west + x·Δλ/2^L, south + y·Δφ/2^L (y from the south), the root's
  // heights; a root's children and a level-1 tile's children are its
  // quarters. Ours: the two roots, and in a widened band the root the writer
  // gives its tiles, in the tileset.json the writer puts on
  // disk give each grid tile exactly: every tile at levels 1 and 2, and
  // tiles on the 180° line, the prime meridian, the equator and both poles
  // at levels 14 to 18. Left out: a root across 180° (Implicit3DTileContentSpec.js:1097:
  // no root of ours crosses it), and the terrain loader's load states
  // (TestLayerJsonTerrainLoader.cpp:1004: children only once the tile's
  // content is loaded, retry later before; a viewer's, not ours).
  const w = writeCells("region", [[0, 2 ** 15]]);
  const roots = JSON.parse(readFileSync(join(w.dir, "tileset.json"), "utf8")).root.children;
  assert.equal(roots.length, 2);
  const coarse = [];
  for (const L of [1, 2]) for (let x = 0; x < 2 ** (L + 1); x += 1) for (let y = 0; y < 2 ** L; y += 1) coarse.push([L, x, y, "a coarse tile"]);
  for (const [L, x, y, what] of [...coarse, ...edgeTiles()]) {
    const { root, level, ix, iy } = rootOf(L, x, y);
    const [rw, rs, re, rn, hLo, hHi] = (roots["we".indexOf(root)] ?? implicitRoot(root).tile).boundingVolume.region;
    const n = 2 ** level;
    const derived = [rw + (ix * (re - rw)) / n, rs + (iy * (rn - rs)) / n, rw + ((ix + 1) * (re - rw)) / n, rs + ((iy + 1) * (rn - rs)) / n];
    const b = tileBounds(L, x, y);
    const grid = [b.west, b.south, b.east, b.north].map((v) => v * DEG);
    derived.forEach((v, i) => assert.ok(Math.abs(v - grid[i]) <= 1e-12, `${L}/${x}/${y} (${what}): side ${i} derived ${v}, the grid's ${grid[i]}`));
    assert.deepEqual([hLo, hHi], [-4096, 12288], `${L}/${x}/${y}: the root's heights, every implicit tile's`);
  }
  // The poles and ±180 exactly (Cesium keeps an east side of +π, not −π).
  assert.deepEqual(roots.map((r) => r.boundingVolume.region.slice(0, 4)), [[-Math.PI, -Math.PI / 2, 0, Math.PI / 2], [0, -Math.PI / 2, Math.PI, Math.PI / 2]]);
  assert.equal(roots[0].boundingVolume.region[0], -Math.PI);
  assert.equal(roots[1].boundingVolume.region[2], Math.PI);
  assert.equal(roots[0].boundingVolume.region[2], 0);
  assert.equal(roots[1].boundingVolume.region[0], 0);
});

cesiumTest("quant.edge-tiles-decode-to-their-sides", `packages/core/Specs/AttributeCompressionSpec.js:1221`, () => {
  // Cesium: normalized 16-bit values 0, 32767, 65535 dequantize to 0, 0.5,
  // 1 (EPSILON5). Ours (not normalized: KHR_mesh_quantization's translation
  // and scale, which with n = 0 is the same c/65535 of the tile's side):
  // the writer's 16-bit positions put q 0 and 65535 on the tile's sides (an
  // n = 0 mesh), the middle q at half the side (EPSILON5) and every q at
  // q/65535 of the way (within a millimetre); heights, negative ones too,
  // within half a step. On the edge tiles at T0, T2 and T4, at made-up
  // heights. (Our one normalized 16-bit attribute, COLOR_0, is read by the
  // game, not by glb-read.)
  for (const [L, x, y, what] of edgeTiles(false)) {
    for (const h of [-1234.5, 0, 6789.25]) {
      const t = readTile(glbOf(L, x, y, h), { L, x, y });
      const ground = t.meshes().filter((m) => m.kind === "ground");
      assert.ok(ground.length >= 1, `${L}/${x}/${y}: no ground mesh`);
      const { W, H } = tileSizeM(L, y);
      for (const m of ground) {
        assert.equal(m.n, 0, `${L}/${x}/${y}: ground over its own rectangle`);
        const qs = m.points.map((p) => p.q);
        for (const a of [0, 2]) {
          assert.equal(Math.min(...qs.map((q) => q[a])), 0, `${L}/${x}/${y} (${what}) h ${h}: axis ${a} reaches q 0`);
          assert.equal(Math.max(...qs.map((q) => q[a])), 65535, `${L}/${x}/${y} (${what}) h ${h}: axis ${a} reaches q 65535`);
        }
        for (const [a, side] of [[0, W], [2, H]]) {
          // Cesium's middle value: q 32767 (or 32768, ours) is half the side (EPSILON5).
          const mids = m.points.filter((p) => p.q[a] === 32767 || p.q[a] === 32768);
          assert.ok(mids.length > 0, `${L}/${x}/${y} h ${h}: axis ${a} has a middle q`);
          for (const p of mids) near(p.tile[a] / side, 0.5, EPS(5), `${L}/${x}/${y} h ${h}: q ${p.q[a]} on axis ${a}, of the side`);
        }
        for (const p of m.points) {
          const want = [(p.q[0] / 65535) * W, null, (p.q[2] / 65535) * H];
          assert.ok(Math.abs(p.tile[0] - want[0]) < 1e-3 && Math.abs(p.tile[2] - want[2]) < 1e-3, `${L}/${x}/${y}: q ${p.q} decodes to ${p.tile}, the rectangle says ${want}`);
          assert.ok(p.tile[0] >= -1e-9 && p.tile[0] <= W + 1e-9 && p.tile[2] >= -1e-9 && p.tile[2] <= H + 1e-9, `${L}/${x}/${y}: ${p.tile} outside the tile`);
        }
        const tops = m.points.filter((p) => Math.abs(p.tile[1] - h) <= m.scale[1] / 2 + 1e-9);
        assert.ok(tops.length >= 4, `${L}/${x}/${y} h ${h}: ${tops.length} points decode to the ground's height within half a step (${m.scale[1]})`);
        assert.ok(m.points.every((p) => p.tile[1] <= h + m.scale[1] / 2 + 1e-9), `${L}/${x}/${y} h ${h}: a point above the ground (skirts hang below it)`);
      }
    }
  }
});
