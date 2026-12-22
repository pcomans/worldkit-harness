// Made-up T0 tiles with a building file's part in a textured swatch, for the
// game's swatch test (game/tests/swatch_test.gd): written by the build's
// own code (building-draw, tile-meshes, tiles3d-write). Not a real place.
//   node tests/swatch-tile.mjs <out folder>
// good.glb: the made-up wheel, its hub in brick.0 (swatch_brick.0, the
// palette's roughness 0.9), its cars in glass.1 (piece); off.glb: the hub's
// factor 0.5, more than 0.01 off the map's mean; unknown.glb: the hub in
// swatch_brick.9, a swatch the game has no set for.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { buildingFileSolids } from "../pipeline/lib/building-draw.mjs";
import { fitCheck, readBuildingFile } from "../pipeline/lib/building-file.mjs";
import { PALETTE } from "../pipeline/lib/look-file.mjs";
import { createProjection } from "../pipeline/lib/projection.mjs";
import { T_LEVELS, tileBounds } from "../pipeline/lib/quad-grid.mjs";
import { readSwatchLibrary, tileMaterials } from "../pipeline/lib/swatch-library.mjs";
import { tileStage } from "../pipeline/lib/tile-meshes.mjs";
import { tileGlb } from "../pipeline/lib/tiles3d-write.mjs";
import { wheelNow, wheelOnly } from "./fixtures/building-files.mjs";

const [out] = process.argv.slice(2);
if (!out) throw new Error("usage: node tests/swatch-tile.mjs <out folder>");
mkdirSync(out, { recursive: true });
const GAME = JSON.parse(readFileSync(new URL("../game/materials.json", import.meta.url), "utf8")).materials;
const MATERIALS = tileMaterials(GAME, PALETTE, readSwatchLibrary(PALETTE));
const X0 = 2 ** 18 + 123_456;
const Y0 = 2 ** 17 + 45_678;
const L = T_LEVELS[0];
const B0 = tileBounds(L, X0, Y0);
const projection = createProjection({ lon: (B0.west + B0.east) / 2, lat: (B0.south + B0.north) / 2 });
const rectMm = [projection.toPlan([B0.west, 0])[0], projection.toPlan([0, B0.south])[1], projection.toPlan([B0.east, 0])[0], projection.toPlan([0, B0.north])[1]].map((v) => Math.round(v * 1000));
const file = wheelOnly();
file.volumes[0].swatch = "glass.1";
file.volumes[0].parts = [{ id: "hub", swatch: "brick.0", ranges: [[0, 12]] }, { id: "cars", swatch: "glass.1", ranges: [[12, 72], [84, 72]] }];
const building = readBuildingFile(file, "made-up.json");
const { near } = buildingFileSolids(file, building, fitCheck(building, wheelNow()));
const write = (name, change, materials = MATERIALS) => {
  // Ground (one paved square over the tile, so the feature table has a key, as every built tile's does) and the wheel.
  const [w, so, e, n] = rectMm;
  const vertices = [[w, so], [e, so], [e, n], [w, n]].map((point) => ({ point, height: 4 }));
  const triangles = [{ key: "made-up:paved", corners: [0, 1, 2] }, { key: "made-up:paved", corners: [0, 2, 3] }];
  const stage = tileStage({ palette: [{ key: "made-up:paved", material: "area_paved" }], vertices, triangles, buildings: [], barriers: [], pieces: [near], decks: [], objects: [] }, { level: 0, rect: rectMm, skirt_m: 0.5, name });
  const hub = stage.parts.find((p) => p.feature === "swatch_brick.0");
  if (!hub) throw new Error("no swatch_brick.0 part");
  change(hub);
  writeFileSync(join(out, `${name}.glb`), tileGlb(stage, { L, x: X0, y: Y0, rectMm, projection, materials }));
};
write("good", () => {});
write("off", (hub) => (hub.roughness = 0.5));
write("unknown", (hub) => (hub.feature = "swatch_brick.9"), { ...MATERIALS, "swatch_brick.9": MATERIALS["swatch_brick.0"] });
console.log(`wrote good.glb, off.glb, unknown.glb in ${out}`);
