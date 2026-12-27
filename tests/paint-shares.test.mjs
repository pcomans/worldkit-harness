// How often each paint is worn (tools/paint-shares.mjs, docs/PLACE.md). Made-up buildings only.
import assert from "node:assert/strict";
import test from "node:test";
import { fitRecord } from "../pipeline/lib/look-facade.mjs";
import { validatePlace } from "../pipeline/lib/place.mjs";
import { paintShares } from "../tools/paint-shares.mjs";
import { box, look, zoned } from "./fixtures/look-outlines.mjs";

const outline = box(0, 0, 19, 10);
const raw = (colour, material) => look({ fit: fitRecord(outline), overrides: { wall_colour: zoned(colour), wall_material: zoned(material) } });

test("painted walls are counted by colour, most worn first; brick and a colour nobody could tell are not", () => {
  const looks = [["green", "wood_siding"], ["white", "painted_smooth"], ["white", "metal_sheet"], ["red_brick", "brick"], ["cannot_tell", "painted_smooth"]];
  assert.deepEqual(Object.entries(paintShares(looks.map(([c, m], k) => ({ label: `made-up/${k}`, raw: raw(c, m) })))), [["white", 2], ["green", 1]]);
});

test("a place's paint_shares are colours with whole numbers above 0", () => {
  const base = { id: "made-up", display_name: "Made up", origin: { lon: 0, lat: 0 }, clip_polygon: [[0, 0], [0.01, 0], [0, 0.01]], osm: "a.pbf", terrain: "a.tif", terrain_grid_m: 1, chunk_size_m: 128, water_level_m: "none" };
  const check = (paint_shares) => validatePlace({ ...base, paint_shares }, { files: false });
  check({ white: 3, green: 1 });
  for (const wrong of [{}, [], null, { white: 0 }, { white: 0.5 }, { white: "3" }]) assert.throws(() => check(wrong), /place\.paint_shares/u, JSON.stringify(wrong));
});
