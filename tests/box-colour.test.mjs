// A building box's own colour (docs/TILES3D_FORMAT.md, version 5: a box
// with a colour is drawn in the `piece` material with COLOR_0; one without
// keeps the `building` material and no COLOR_0): from the build's mesh
// (pipeline/lib/tile-meshes.mjs tileStage) through the writer
// (pipeline/lib/tiles3d-write.mjs tileGlb) to the build's reader
// (pipeline/lib/glb-read.mjs readTile), and each refusal by name. A made-up
// T0 tile; no real place.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { readTile } from "../pipeline/lib/glb-read.mjs";
import { createProjection } from "../pipeline/lib/projection.mjs";
import { tileBounds } from "../pipeline/lib/quad-grid.mjs";
import { tileStage } from "../pipeline/lib/tile-meshes.mjs";
import { colorShort, tileGlb } from "../pipeline/lib/tiles3d-write.mjs";
import { editGlb } from "./cesium/tileset-glb.mjs";

const MATERIALS = JSON.parse(readFileSync(new URL("../assets/materials.json", import.meta.url), "utf8")).materials;
const L = 18;
const X = 2 ** 18 + 100_000;
const Y = 2 ** 17 + 30_000;
const B = tileBounds(L, X, Y);
const projection = createProjection({ lon: (B.west + B.east) / 2, lat: (B.south + B.north) / 2 });
const RECT = [Math.round(projection.toPlan([B.west, 0])[0] * 1000), Math.round(projection.toPlan([0, B.south])[1] * 1000), Math.round(projection.toPlan([B.east, 0])[0] * 1000), Math.round(projection.toPlan([0, B.north])[1] * 1000)];

// A box: a 6 × 4 m footprint `at` metres east and north of the tile's south-west corner.
const box = (at, extra = {}) => {
  const [e, n] = [RECT[0] / 1000 + at, RECT[1] / 1000 + at];
  return { footprint: [[[[e, n], [e + 6, n], [e + 6, n + 4], [e, n + 4]]]], base_elevation_m: 10, height_m: 9, ...extra };
};
const meshOf = (buildings) => ({ vertices: [], triangles: [], palette: [], buildings, barriers: [], pieces: [], decks: [], objects: [] });
const stageOf = (buildings) => tileStage(meshOf(buildings), { level: 0, rect: RECT, skirt_m: 0.55, name: "made-up" });
const glbOf = (buildings) => tileGlb(stageOf(buildings), { L, x: X, y: Y, rectMm: RECT, projection, materials: MATERIALS });
test("what is only collided with comes back where it stood, and is in no drawn mesh", () => {
  const stage = stageOf([{ footprint: [[[[0, 0], [5, 0], [5, 5], [0, 5]].map(([x, y]) => [x + RECT[0] / 1000 + 10, y + RECT[1] / 1000 + 10])]], base_elevation_m: 1, height_m: 4 }]);
  const [x, z] = [RECT[0] / 1000 + 20, -(RECT[1] / 1000 + 20)];
  // Taller than the drawn box, and past the tile's side: neither is cut.
  const positions = [[x - 40, -3, z], [x, 260, z], [x, -3, z - 7]];
  stage.collision.unseen = [{ positions: Float64Array.from(positions.flat()), indices: Int32Array.of(0, 1, 2) }];
  const tile = readTile(tileGlb(stage, { L, x: X, y: Y, rectMm: RECT, projection, materials: MATERIALS }), { L, x: X, y: Y });
  const hit = tile.collision().filter((c) => c.kind === "unseen");
  assert.equal(hit.length, 1);
  assert.equal(tile.meshes().length, 1);
  const [a, b, c] = hit[0].faces[0], span = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
  for (const [got, want] of [[span(a, b), Math.hypot(40, 263)], [span(b, c), Math.hypot(263, 7)], [b[1], 260]]) assert.ok(Math.abs(got - want) < 0.1, `${got} for ${want}`);
});
const buildingsOf = (bytes) => readTile(bytes, { L, x: X, y: Y }).meshes().find((m) => m.kind === "buildings");

const BRICK = [180, 90, 60];

test("a box with a colour arrives in the tile as that COLOR_0, drawn in the white `piece` material with its roughness and metallic", () => {
  const part = stageOf([box(5, { colour: BRICK, roughness: 0.35, metallic: 0.25 })]).parts.find((p) => p.node === "buildings");
  assert.equal(part.feature, "piece");
  assert.deepEqual([part.roughness, part.metallic], [0.35, 0.25]);
  const prims = buildingsOf(glbOf([box(5, { colour: BRICK, roughness: 0.35, metallic: 0.25 })])).primitives;
  assert.equal(prims.length, 1);
  const [prim] = prims;
  assert.deepEqual(prim.material, { name: "piece", roughness: 0.35, metallic: 0.25 });
  assert.ok(prim.colors, "the box's primitive carries COLOR_0");
  const want = [...BRICK.map((c) => colorShort(c / 255)), 65535];
  assert.equal(prim.colors.length, (prim.q.length / 3) * 4);
  for (let v = 0; v < prim.colors.length / 4; v += 1) assert.deepEqual([...prim.colors.slice(4 * v, 4 * v + 4)], want, `vertex ${v}'s colour`);
  // Without roughness or metallic: the piece material's own.
  const plain = buildingsOf(glbOf([box(5, { colour: BRICK })])).primitives[0];
  assert.deepEqual(plain.material, { name: "piece", roughness: MATERIALS.piece.roughness, metallic: MATERIALS.piece.metallic });
});

test("a box without a colour keeps the `building` material and no COLOR_0, beside a coloured one in the same tile", () => {
  const prims = buildingsOf(glbOf([box(5), box(20, { colour: BRICK })])).primitives;
  assert.deepEqual(prims.map((p) => [p.material.name, p.colors === null]).sort(), [["building", true], ["piece", false]]);
  const alone = buildingsOf(glbOf([box(5)])).primitives;
  assert.deepEqual(alone.map((p) => [p.material.name, p.material.roughness, p.material.metallic, p.colors]), [["building", MATERIALS.building.roughness, MATERIALS.building.metallic, null]]);
  assert.equal(stageOf([box(5)]).parts.find((p) => p.node === "buildings").colors, undefined);
});

test("refused by name: a malformed colour, and roughness or metallic without one", () => {
  for (const colour of [[256, 0, 0], [-1, 0, 0], [1.5, 0, 0], [1, 2], [1, 2, 3, 4], "red", null]) {
    assert.throws(() => stageOf([box(5, { colour })]), /building 0: its colour .* is not \[r, g, b\], each a whole number from 0 to 255/, JSON.stringify(colour));
  }
  for (const extra of [{ roughness: 0.5 }, { metallic: 0 }]) {
    assert.throws(() => stageOf([box(5, extra)]), /building 0: roughness or metallic without a colour/, JSON.stringify(extra));
  }
  for (const extra of [{ roughness: 1.5 }, { metallic: -0.1 }, { roughness: "0.5" }]) {
    assert.throws(() => stageOf([box(5, { colour: BRICK, ...extra })]), /building 0: its (roughness|metallic) .* is not a number from 0 to 1/, JSON.stringify(extra));
  }
});

test("the reader refuses COLOR_0 where the contract has none, and its absence where it has one", () => {
  const both = glbOf([box(5), box(20, { colour: BRICK })]);
  const primsOf = (json) => json.meshes[json.nodes.find((n) => n.name === "buildings_0").mesh].primitives;
  const named = (json, name) => primsOf(json).find((p) => json.materials[p.material].name === name);
  for (const pane of ["glass", "glass_clear"]) {
    const invalid = editGlb(both, (json) => { json.materials[named(json, "piece").material].name = pane; });
    assert.throws(() => buildingsOf(invalid), new RegExp(`material ${pane}: only pieces can use glass`, "u"));
  }
  const extra = editGlb(both, (json) => {
    named(json, "building").attributes.COLOR_0 = named(json, "piece").attributes.COLOR_0;
  });
  assert.throws(() => buildingsOf(extra), /a buildings primitive in material building has COLOR_0: only pieces, decks and a buildings primitive in material piece have it/);
  const missing = editGlb(both, (json) => {
    delete named(json, "piece").attributes.COLOR_0;
  });
  assert.throws(() => buildingsOf(missing), /a buildings primitive in material piece has no COLOR_0/);
});

test("the writer refuses colours on plain buildings, and a `piece` part without them", () => {
  const [part] = stageOf([box(5)]).parts;
  const write = (p) => tileGlb({ level: 0, palette: [], parts: [p] }, { L, x: X, y: Y, rectMm: RECT, projection, materials: MATERIALS });
  const colors = new Float32Array((part.positions.length / 3) * 4).fill(1);
  assert.throws(() => write({ ...part, colors }), /a buildings part in material building has colours: every part in material piece, glass or glass_clear, and only those, is coloured per vertex/);
  assert.throws(() => write({ ...part, feature: "piece" }), /a buildings part in material piece has no colours/);
  assert.throws(() => write({ ...part, roughness: 0.5 }), /a buildings part sets roughness or metallic: only on pieces, decks and a building box with its own colour/);
  assert.throws(() => write({ ...part, node: "barriers_wall", feature: "piece", colors }), /a barriers_wall part in material piece: only pieces, decks and buildings are coloured per vertex/);
});
