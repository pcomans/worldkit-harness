// Buildings taken out of a finished tile (pipeline/lib/replace-building.mjs).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { readTile } from "../pipeline/lib/glb-read.mjs";
import { createProjection } from "../pipeline/lib/projection.mjs";
import { tileAt } from "../pipeline/lib/quad-grid.mjs";
import { replaceBuilding } from "../pipeline/lib/replace-building.mjs";
import { LANDMARK } from "../pipeline/lib/structure-models.mjs";
import { tileStage } from "../pipeline/lib/tile-meshes.mjs";
import { tileGlb, tileLinesMm } from "../pipeline/lib/tiles3d-write.mjs";

const MATERIALS = JSON.parse(readFileSync(new URL("../assets/materials.json", import.meta.url), "utf8")).materials;
const projection = createProjection({ lon: 20.0005, lat: 12.0005 });

test("a coarse tile's box is taken out by its outline, and refused if its neighbour's shares its corners", () => {
  const L = 16, tile = { L, ...tileAt(L, ...projection.toLonLat([0, 0])) };
  const rectMm = tileLinesMm(L, tile.x, tile.y, projection).map(Math.round), options = { projection, materials: MATERIALS };
  const [ox, oy] = [(rectMm[0] + rectMm[2]) / 2000, (rectMm[1] + rectMm[3]) / 2000];
  const lot = (x0, x1) => [[[[ox + x0, oy], [ox + x1, oy], [ox + x1, oy + 20], [ox + x0, oy + 20]]]];
  const drawn = (...lots) => tileGlb(tileStage({ palette: [], vertices: [], triangles: [], barriers: [], decks: [], pieces: [], objects: [],
    buildings: lots.map((footprint) => ({ footprint, base_elevation_m: 3, height_m: 9 })) }, { level: 2, rect: rectMm, skirt_m: 1, name: "made-up" }), { ...tile, rectMm, ...options });
  const boxes = (bytes) => readTile(bytes, tile).meshes().filter((m) => m.kind === "buildings").flatMap((m) => m.primitives).reduce((sum, p) => sum + p.indices.length / 3, 0);
  const building = { key: "w1", footprint: lot(0, 10), others: [], lamps: [], near: null, stood: null,
    object: { kind_index: LANDMARK.index, variant_index: 0, model_index: 0, flags: 0, heading: 0, scale: 1, position: [ox + 5, 3, -(oy + 10)] } };
  const put = (...lots) => boxes(replaceBuilding(drawn(...lots), tile, building, options));
  assert.equal(put(lot(0, 10), lot(13, 23)), boxes(drawn(lot(13, 23))));
  assert.throws(() => put(lot(0, 10), lot(10, 20)), /w1 is drawn as one with what stands beside it/);
  // One beside it that touches along a wall, where the building itself is too small to be drawn.
  assert.equal(put(lot(10, 20)), boxes(drawn(lot(10, 20))));
});
