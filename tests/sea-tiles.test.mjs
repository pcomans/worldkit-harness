// The open sea a join adds (pipeline/lib/sea-tiles.mjs), on made-up patterns of cells.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { readTile } from "../pipeline/lib/glb-read.mjs";
import { createProjection } from "../pipeline/lib/projection.mjs";
import { createPlanLattice, lineLat, lineLon, tileId, tilesBeside, tilesOver } from "../pipeline/lib/quad-grid.mjs";
import { seaTiles } from "../pipeline/lib/sea-tiles.mjs";
import { tileStage } from "../pipeline/lib/tile-meshes.mjs";
import { refuseDifferingSides } from "../pipeline/lib/tile-sides.mjs";
import { tileGlb } from "../pipeline/lib/tiles3d-write.mjs";

const [X, Y, WATER] = [54612, 47440, 2.5]; // the south-west cell of a block
const projection = createProjection({ lon: lineLon(16, X + 6), lat: lineLat(16, Y + 6) });
const lattice = createPlanLattice(projection);
const make = (holds, blocks = []) => {
  const cells = Array.from({ length: 144 }, (_, i) => [i % 12, Math.floor(i / 12)]).filter(([i, j]) => holds(i, j)).map(([i, j]) => tileId(16, X + i, Y + j));
  return { cells, tiles: seaTiles({ sea: cells, built: new Set([...cells, ...blocks.filter((t) => t.L === 16).map((t) => tileId(t.L, t.x, t.y))]), blocks, projection, water: WATER, skirts: [1, 1, 2, 4, 8] }) };
};

test("sea all round is open water, with no file for any tile", () => {
  const { cells, tiles } = make(() => true);
  assert.equal(tiles.length, cells.length * 21 + 36 + 9);
  assert.ok(tiles.every((t) => t.openWater && !t.glb));
});

test("whatever cells are sea, each is covered once at every level, flat at the water, and all sides match", () => {
  let seed = 7;
  const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
  let files = 0;
  for (let round = 0; round < 40; round += 1) {
    const share = 0.3 + 0.65 * random(), kept = Array.from({ length: 144 }, () => random() < share);
    const { cells, tiles } = make((i, j) => kept[j * 12 + i]);
    refuseDifferingSides(tiles, WATER);
    for (const t of tiles.filter(({ glb }) => glb)) {
      files += 1;
      const n = 2 ** (16 - t.L), own = cells.map((id) => id.split("/").map(Number)).filter(([, x, y]) => Math.floor(x / n) === t.x && Math.floor(y / n) === t.y);
      const wanted = own.reduce((sum, [, x, y]) => { const [w, s, e, north] = lattice.rect(16, x, y); return sum + ((e - w) * (north - s)) / 1e6; }, 0);
      let area = 0;
      for (const m of readTile(t.glb, t).meshes().filter(({ kind }) => kind === "water")) {
        const indices = m.primitives.flatMap((p) => [...p.indices]);
        const flat = Array.from({ length: indices.length / 3 }, (_, k) => [0, 1, 2].map((c) => m.points[indices[3 * k + c]].tile));
        for (const [a, b, c] of flat) {
          const up = (b[2] - a[2]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[2] - a[2]);
          if ([a, b, c].some((p) => Math.abs(p[1] - WATER) > 0.01)) continue; // a skirt
          assert.ok(up > 0, "a triangle facing down, or with no area");
          area += up / 2;
        }
      }
      assert.ok(Math.abs(area / wanted - 1) < 1e-3, `${t.L}/${t.x}/${t.y}: ${area} m² of ${wanted}`);
    }
  }
  assert.ok(files > 200);
});

test("a side takes the points a finished block has on it, at every level", () => {
  const materials = JSON.parse(readFileSync(new URL("../assets/materials.json", import.meta.url), "utf8")).materials;
  // The block west of the sea, water too, with points of its own along its east side.
  const drawn = [14, 15, 16, 17, 18].flatMap((L) => {
    const n = 2 ** (L - 14);
    return Array.from({ length: n * n }, (_, k) => {
      const [x, y] = [(X >> 2) * n + (k % n), (Y >> 2) * n + Math.floor(k / n)], rect = lattice.rect(L, x, y), [w, s, e, t] = rect;
      if (k % n < n - 1) return { L, x, y, openWater: true };
      const side = [0.2, 0.31, 0.77].map((part) => [e, Math.round(s + part * (t - s))]);
      const points = [[w, s], [e, s], ...side, [e, t], [w, t]];
      const mesh = { vertices: points.map((point) => ({ point, height: WATER })), triangles: points.slice(2).map((_, c) => ({ key: "sea:outside", corners: [0, c + 1, c + 2] })), palette: [{ key: "sea:outside", material: "water" }], buildings: [], barriers: [], pieces: [], decks: [] };
      return { L, x, y, glb: tileGlb(tileStage(mesh, { level: 18 - L, rect, skirt_m: 1, name: "made-up" }), { L, x, y, rectMm: rect, projection, materials }) };
    });
  });
  const { tiles } = make((i, j) => i >= 4 && j < 4, drawn);
  refuseDifferingSides([...drawn, ...tiles], WATER);
  // One tile of each column that meets the block has a file; the rest of the sea has none.
  assert.equal(tiles.filter((t) => t.glb).length, 1 + 2 + 4 + 8 + 16);
});

// Where the grid's tiles widen (quad-grid.mjs span), a wide tile's side is two narrower ones'.
for (const [where, row] of [["north", 107 * 2 ** 9], ["south", 21 * 2 ** 9], ["far north", 118 * 2 ** 9]]) {
  test(`across the line where tiles widen in the ${where}, whatever cells are sea, all sides match`, () => {
    const west = 2 ** 16 + 640; // of the narrowest cells
    const projection = createProjection({ lon: lineLon(16, west + 8), lat: lineLat(16, row) });
    const field = Array.from({ length: 16 }, (_, k) => tilesOver(16, row - 8 + k, west, west + 16)).flat().map((t) => tileId(16, t.x, t.y));
    let seed = 11, corners = 0;
    const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
    for (let round = 0; round < 12; round += 1) {
      const share = round ? 0.4 + 0.5 * random() : 1, sea = field.filter(() => random() < share);
      const tiles = seaTiles({ sea, built: new Set(sea), blocks: [], projection, water: WATER, skirts: [1, 1, 2, 4, 8] });
      refuseDifferingSides(tiles, WATER);
      const at = new Map(tiles.map((t) => [tileId(t.L, t.x, t.y), t]));
      for (const t of tiles) for (const pair of [tilesBeside(t.L, t.x, t.y).south, tilesBeside(t.L, t.x, t.y).north]) {
        if (pair.length < 2 || t.L < 16 || !pair.some((n) => at.has(tileId(n.L, n.x, n.y)))) continue;
        assert.ok(t.glb, `${t.L}/${t.x}/${t.y}: a file, for the corner of the two beside it`);
        corners += 1;
      }
      // Without that corner the sides differ, and are refused.
      if (!round) {
        const wide = tiles.find((t) => t.glb && t.L === 16);
        assert.throws(() => refuseDifferingSides(tiles.map((t) => (t === wide ? { L: t.L, x: t.x, y: t.y, openWater: true } : t)), WATER), /side/u);
      }
    }
    assert.ok(corners > 100, `${corners} corners`);
  });
}
