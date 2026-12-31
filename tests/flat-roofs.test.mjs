import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { createProjection } from "../pipeline/lib/projection.mjs";
import { tileAt } from "../pipeline/lib/quad-grid.mjs";
import { tileGlb, tileLinesMm } from "../pipeline/lib/tiles3d-write.mjs";
import { parseGlb } from "../pipeline/lib/glb-read.mjs";
import { finishRoofs } from "../pipeline/roofs/assemble.mjs";

test("a finished world gets shared fixtures and a finish without changing the source buffers", () => {
  const projection = createProjection({ lon: 10, lat: 20 });
  const fine = tileAt(18, 10, 20);
  const [w, s, e, n] = tileLinesMm(18, fine.x, fine.y, projection);
  const X = (w + e) / 2000,
    Z = -(s + n) / 2000;
  const positions = [X - 8, 10, Z - 8, X - 8, 10, Z + 8, X + 8, 10, Z + 8, X + 8, 10, Z - 8];
  const tiles = [18, 17, 16, 15, 14].map((L) => {
    const tile = { L, ...tileAt(L, ...projection.toLonLat([X, -Z])) };
    const rectMm = tileLinesMm(L, tile.x, tile.y, projection).map(Math.round);
    const part = {
      node: "buildings",
      feature: 0,
      group: -1,
      positions,
      normals: positions.map((_, i) => (i % 3 === 1 ? 1 : 0)),
      indices: [0, 2, 1, 2, 0, 3],
    };
    return {
      ...tile,
      glb: tileGlb(
        { level: 18 - L, palette: [["w1", "swatch_roof_test"]], parts: [part] },
        {
          ...tile,
          rectMm,
          projection,
          materials: { swatch_roof_test: { colour: [1, 1, 1], roughness: 1, metallic: 0 } },
        },
      ),
    };
  });
  const source = parseGlb(tiles[0].glb).bin;
  const library = { kinds: [] };
  const result = finishRoofs({ tiles, projection, library, features: () => [] });
  assert.equal(result.sites, 1);
  const { json, bin } = parseGlb(tiles[0].glb);
  assert.deepEqual(bin.subarray(0, source.length), source);
  assert(json.materials.some((m) => m.name.startsWith("swatch_roof_flat")));
  assert(json.asset.extras.objects.length);
  const catalogue = JSON.parse(readFileSync(new URL("../assets/models/structures/library.json", import.meta.url)));
  const facade = catalogue.variants.find((v) => v.config.family === "facade");
  const switches = facade.lods.slice(0, -1).map((l) => l.until_m);
  for (const fixture of library.kinds[0].variants) {
    assert.deepEqual(fixture.lods.map((l) => l.until_m), [...switches, 1500], fixture.name);
  }
  for (const o of json.asset.extras.objects) assert.match(library.kinds[0].variants[o.variant].name, /^flatkit-/);
});
