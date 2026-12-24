// The build's readers of its own tiles decode a tile by its address (the
// format's angles, docs/TILES3D_FORMAT.md, Positions) and then call the
// projection they are given (its toPlan): never a plan rectangle rebuilt
// from world.json (the projection design's test 6, the readers'). A
// made-up world: one cell's T0 tiles, written by the build's writer with
// the build's projection; read with a made-up projection that is not
// linear in longitude and latitude, under which a rectangle lattice
// decodes metres off. No world.json beside the tree: the readers need none.

import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { readBuildSurfaces } from "../pipeline/lib/drive-routes.mjs";
import { createProjection } from "../pipeline/lib/projection.mjs";
import { createPlanLattice, tileBounds, tileSizeM, tilesUnder } from "../pipeline/lib/quad-grid.mjs";
import { tileGlb, writeWorld } from "../pipeline/lib/tiles3d-write.mjs";
import { treeTiles } from "./reader.mjs";

const MATERIALS = JSON.parse(readFileSync(new URL("../assets/materials.json", import.meta.url), "utf8")).materials;
const SCRATCH = mkdtempSync(join(tmpdir(), "worldkit-readers-address-"));
test.after(() => rmSync(SCRATCH, { recursive: true, force: true }));

// A made-up cell (grid level 16), its origin 1.5 km south-west of it, so
// its tiles lie well off the origin's meridian and parallel.
const CELL = { x: 70_000, y: 44_000 };
const b = tileBounds(16, CELL.x, CELL.y);
const build = createProjection({ lon: b.west - 0.017, lat: b.south - 0.013 });
const lattice = createPlanLattice(build);
// The reader's projection: the build's, its east scaled with north (a
// millionth per metre: 0.15 % at 1.5 km). Not linear in longitude and
// latitude, so a lattice of rectangles under it puts the cell's points
// about 2 m off (its lines on the origin's parallel and meridian are the
// build's), while across one tile it bends by 15 mm at most.
const K = 1e-6;
const other = {
  origin: build.origin,
  toPlan(ll) {
    const [e, n] = build.toPlan(ll);
    return [e * (1 + K * n), n];
  },
  toLonLat([e, n]) {
    return build.toLonLat([e / (1 + K * n), n]);
  },
};
// The ground's height, a made-up slope in longitude and latitude (metres).
const H = ([lon, lat]) => 20 + 3000 * (lon - b.west) - 2000 * (lat - b.south);

// Four triangles over each tile's rectangle, fanned from a point inside it
// (place frame: x east, y up, z south), counter-clockwise from above; the
// tiles over the cell (T1 to T4) too, as a world tree has them.
function stage(L, x, y) {
  const [w, s, e, n] = lattice.rect(L, x, y).map((v) => v / 1000);
  const P = ([pe, pn]) => [pe, H(build.toLonLat([pe, pn])), -pn];
  const m = [w + 0.37 * (e - w), s + 0.61 * (n - s)];
  const ring = [[w, s], [e, s], [e, n], [w, n]];
  const positions = [];
  const indices = [];
  ring.forEach((c, k) => {
    const base = positions.length / 3;
    for (const q of [m, c, ring[(k + 1) % 4]]) positions.push(...P(q));
    indices.push(base, base + 2, base + 1);
  });
  const normals = Array.from({ length: positions.length / 3 }, () => [0, 1, 0]).flat();
  return { level: 18 - L, palette: [["road:vehicle", "road_vehicle"]], parts: [{ node: "ground", feature: 0, group: -1, positions, normals, indices }], ...(L === 18 ? { collision: { convex: [] } } : {}) };
}
const tiles = [14, 15, 16, 17, 18].flatMap((L) => (L > 16 ? tilesUnder(16, CELL.x, CELL.y, L) : [{ L, x: CELL.x >> (16 - L), y: CELL.y >> (16 - L) }])
  .map((t) => ({ L, x: t.x, y: t.y, glb: tileGlb(stage(L, t.x, t.y), { L, x: t.x, y: t.y, rectMm: lattice.rect(L, t.x, t.y), projection: build, materials: MATERIALS }) })));
writeWorld({ out: join(SCRATCH, "tiles"), tiles, metadata: { water_level_m: 0, level_vertical_tolerance_m: [0.03, 0.15, 0.4, 0.8, 1.6], level_skirt_m: [0.55, 0.55, 1.2, 1.2, 2.4], draw_hysteresis_m: 440, starts: [{ name: "made-up", lat: b.south, lon: b.west, height_m: 0, heading_deg: 0 }] } });

// Where the writer put a plan point of tile (L, x, y): its own longitude
// and latitude under the build's projection, a point on a side of the
// build's rectangle on the tile's side (tiles3d-write.mjs uOf, vOf).
function written(L, x, y, [pe, pn]) {
  const [w, s, e, n] = lattice.rect(L, x, y);
  const t = tileBounds(L, x, y);
  const [lon, lat] = build.toLonLat([pe, pn]);
  const on = (mm, line) => Math.abs(mm - line) <= 1e-6; // the test stages doubles
  return [on(pe * 1000, w) ? t.west : on(pe * 1000, e) ? t.east : lon, on(pn * 1000, s) ? t.south : on(pn * 1000, n) ? t.north : lat];
}
// Half a 16-bit step of a T0 tile across and along at once, metres (each
// axis rounds to half its own step, W or H over 65535, so a point lies up to
// the diagonal of the two half steps off).
const { W, H: TH } = tileSizeM(18, CELL.y * 4);
const HALF = Math.hypot(W, TH) / 65535 / 2;

test("treeTiles decodes every T0 tile by its address, then the given projection's toPlan: each point within half a step", () => {
  const read = treeTiles(SCRATCH, { projection: other });
  assert.equal(read.length, 16);
  let checked = 0;
  for (const tile of read) {
    const [w, s, e, n] = lattice.rect(18, tile.x, tile.y).map((v) => v / 1000);
    const m = [w + 0.37 * (e - w), s + 0.61 * (n - s)];
    const want = [m, [w, s], [e, s], [e, n], [w, n]].map((q) => other.toPlan(written(18, tile.x, tile.y, q)));
    for (const t of tile.triangles) for (const [px, , pz] of t.points) {
      const off = Math.min(...want.map(([we, wn]) => Math.hypot(px - we, -pz - wn)));
      assert.ok(off <= HALF + 1e-6, `tile ${tile.id}: a point read at ${px}, ${-pz} lies ${off} m from where the writer put it under the reader's projection (half a step ${HALF} m)`);
      checked += 1;
    }
  }
  assert.equal(checked, 16 * 4 * 3);
});

test("readBuildSurfaces decodes by the address too: the ground's height over a point is the height written there", () => {
  const index = readBuildSurfaces(SCRATCH, { projection: other });
  for (const t of tilesUnder(16, CELL.x, CELL.y, 18)) {
    const [w, s, e, n] = lattice.rect(18, t.x, t.y).map((v) => v / 1000);
    for (const [fe, fn] of [[0.2, 0.3], [0.8, 0.7], [0.5, 0.9]]) {
      const ll = written(18, t.x, t.y, [w + fe * (e - w), s + fn * (n - s)]);
      const ground = index.at(other.toPlan(ll)).filter((g) => g.kind === "ground");
      assert.equal(ground.length, 1, `tile 18/${t.x}/${t.y}: one ground triangle over ${ll}`);
      // The ground is planar over each triangle in plan; the made-up
      // projection bends a tile by 15 mm at most, half a millimetre of
      // height on this slope.
      assert.ok(Math.abs(ground[0].z - H(ll)) < 0.005, `tile 18/${t.x}/${t.y} at ${ll}: the ground read ${ground[0].z} m, written ${H(ll)} m`);
    }
  }
});

test("a reader given no projection is refused by name, never read through another frame", () => {
  assert.throws(() => treeTiles(SCRATCH), /projection/);
  assert.throws(() => readBuildSurfaces(SCRATCH), /projection/);
});
