import assert from "node:assert/strict";
import test from "node:test";
import { readBuildingFile } from "../pipeline/lib/building-file.mjs";
import { blockWithTower } from "./fixtures/building-files.mjs";

const surface = () => ({
  cover: "garden", ring: [[0, 0], [6, 0], [6, 3], [0, 3]], height_m: 11,
  assets: [{ kind: "bench", variant: "back_wood", at: [2, 1], heading_deg: 90 }],
  ev: "inferred: terrace planting and furniture",
});
const read = (s) => readBuildingFile({ ...blockWithTower(), model: "tower", landscape: [s] }, "tower.json");

test("a terrace keeps its evidence and refuses a misplaced prop or broken deck", () => {
  const s = surface();
  const b = read(s);
  assert.deepEqual(b.landscape, [s]);
  assert.equal(b.marks.get("landscape[0].assets.0.at.0").mark, "inferred");
  assert.throws(() => read({ ...s, height_m: -1 }), /below/);
  assert.throws(() => read({ ...s, cover: "water" }), /cover/);
  assert.throws(() => read({ ...s, ring: [[0,0],[3,3],[0,3],[3,0]] }), /ring/);
  s.assets[0].at = [8, 1];
  assert.throws(() => read(s), /outside/);
});

test("a rotated garden spans tiles but each asset has a single anchor at deck height", async () => {
  const { worldLandscape, surfacePieces, resolveAsset } = await import("../pipeline/lib/landscape.mjs");
  const s = surface();
  const [garden] = worldLandscape("tower", [s], ([u, v]) => [10-v, -u], 3, -90);
  assert.deepEqual(garden.assets[0].at, [9, 2]);
  assert.equal(garden.assets[0].heading_deg, 0);
  assert.equal(garden.height, 14);
  const rect = { min_x: 5, min_y: 0, max_x: 11, max_y: 3 };
  const [piece] = surfacePieces([garden], rect);
  assert.equal(piece.groups[0].cover, "area_wood");
  assert.ok(piece.positions.every(([x,y,z]) => y === 14 && x >= 7 && z >= -3));
  const ref = garden.assets[0];
  assert.equal(resolveAsset(ref, [], new Map()).variant_index, 1);
  assert.throws(() => resolveAsset({ ...ref, variant: "no-such-model" }, [], new Map()), /no-such-model/);
  assert.throws(() => resolveAsset({ ...ref, kind: "tree", variant: "unknown", model: 5 }, [], new Map()), /model/);
});

test("park material travels on the elevated piece, leaving the road unchanged", async () => {
  const { withBuildings } = await import("../pipeline/lib/land-tiles.mjs");
  const { worldLandscape, surfacePieces } = await import("../pipeline/lib/landscape.mjs");
  const areas = worldLandscape("tower", [surface()], ([x,y]) => [x,-y], 2, 0);
  const pieces = surfacePieces(areas, { min_x:0, min_y:0, max_x:10, max_y:10 });
  const land = { level:0, palette:[["road","road_vehicle"]], parts:[], collision:{convex:[]}, name:"roof", skirt_m:0.1 };
  const result = withBuildings(land, [0,0,10000,10000], { buildings:[], objects:[], pads:[], pieces });
  assert.equal(result.parts[0].node, "pieces");
  assert.equal(result.palette[result.parts[0].feature][1], "area_wood");
  assert.equal(result.parts[0].positions[1], 13);
  assert.equal(result.parts[0].normals[1], 1);
  assert.equal(result.palette[0][1], "road_vehicle");
});

test("tree refresh keeps an authored garden anchor and refuses a lost model", async () => {
  const { treeFinder } = await import("../pipeline/lib/update-world.mjs");
  const { createProjection } = await import("../pipeline/lib/projection.mjs");
  const { resolveAsset } = await import("../pipeline/lib/landscape.mjs");
  const { OBJECT_KINDS } = await import("../pipeline/lib/object-kinds.mjs");
  const variant = OBJECT_KINDS.find(k => k.kind === "tree").variants[1].name;
  const models = [{ crown_radius_m: 2, seed: 1 }];
  const trees = new Map([[variant, models]]);
  const ref = resolveAsset({ kind: "tree", variant, model: 0 }, [], trees);
  const find = treeFinder([], createProjection({ lon: 0, lat: 0 }), { treeModels: trees }, () => ({ name: variant, models }));
  const tile = { L:18, x:262144, y:131072 };
  const obj = { at:[0.43, 23, 0.7], flags:ref.flags, variant:ref.variant_index, heading:45, model:0, scale:1 };
  assert.deepEqual(find(tile, obj), obj);
  // The old library had this species first, before the new first species arrived.
  assert.equal(ref.variant_index, 1);
  assert.deepEqual(find(tile, { ...obj, variant: 0 }), obj);
  trees.set(variant, []);
  assert.throws(() => find(tile, obj), /model/);
});

test("furniture references use the structure catalogue without counting landmarks", async () => {
  const { resolveAsset } = await import("../pipeline/lib/landscape.mjs");
  const { validateVariant } = await import("../pipeline/lib/structure-models.mjs");
  const item = { name: "patio-seat", config: { family: "furniture", width: 0.5, depth: 0.6, item: "chair" },
    lods: [10,32,73,150].map((until_m,i) => ({ file: "patio-seat-"+i+".glb", sha256:"a".repeat(64), bytes:1200, triangles:96, until_m })),
    colliders: [{shape:"box", centre_m:[0,0.4,0],size_m:[0.5,0.8,0.6]}] };
  validateVariant(item);
  const ref = {kind:"structure", variant:item.name, at:[1,2], heading_deg:0};
  assert.equal(resolveAsset(ref, [{config:{family:"landmark"}}, item], new Map()).variant_index, 0);
});
