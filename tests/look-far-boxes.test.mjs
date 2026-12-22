// A decorated building's far form (docs/LOOKS.md, From afar; PHP-222 branch
// 1): the build's own boxes for it (its record's bands, as the plain build
// draws them) in its look's colours, a colour per band: the face-area mix
// of the generated solids standing in that band (look-facade.mjs
// farSurfaces), put on each box by the band it carries (building-parts.mjs
// paintBoxes), at every far level and at T1. Made-up shapes and colours only.

import assert from "node:assert/strict";
import test from "node:test";

import { bandBoxes, bandedNearBoxes, bandedShells, paintBoxes } from "../pipeline/lib/building-parts.mjs";
import { buildingFileSolids } from "../pipeline/lib/building-draw.mjs";
import { fitCheck, readBuildingFile } from "../pipeline/lib/building-file.mjs";
import { farSurfaces, fitRecord, lookFacade, mixColour, toBuildingFile } from "../pipeline/lib/look-facade.mjs";
import { PALETTE, readLook } from "../pipeline/lib/look-file.mjs";
import { RECT, look, massing } from "./fixtures/look-outlines.mjs";

const square = (x0, y0, x1, y1) => [[[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]]];
const swatch = (id) => PALETTE.swatches.find((s) => s.id === id);
const rgb = (hex) => [1, 3, 5].map((k) => Number.parseInt(hex.slice(k, k + 2), 16));
// Three swatches of the palette, told apart by colour (made-up weights below).
const [S1, S2, S3] = (() => {
  const seen = new Map();
  for (const s of PALETTE.swatches) if (!seen.has(s.colour)) seen.set(s.colour, s);
  const distinct = [...seen.values()];
  // Two with different roughness or metallic, so the largest swatch's is told apart.
  const a = distinct[0];
  const b = distinct.find((s) => s.roughness !== a.roughness || s.metallic !== a.metallic);
  const c = distinct.find((s) => s !== a && s !== b);
  return [a, b, c];
})();
// A generated solid standing from z0 to z1 m over the base (only its heights and far mix are read).
const solid = (id, z0, z1, mix) => ({ id, vertices: [[0, 0, z0], [1, 0, z0], [0, 1, z1]], triangles: [], far_swatch_mix: mix.map(([s, area_m2]) => ({ swatch: s.id, area_m2 })) });
const surfaceOf = (list) => {
  const largest = [...list].sort((p, q) => q[1] - p[1])[0][0];
  return { colour: rgb(mixColour(list.map(([s, weight]) => ({ colour: s.colour, weight })))), roughness: largest.roughness, metallic: largest.metallic };
};

test("farSurfaces: each band's colour is the face-area mix of the solids standing in it, each weighted by the share of its height in the band; its roughness and metallic its largest swatch's", () => {
  const out = {
    key: "w900300",
    solids: [
      solid("a-core", 0, 10, [[S1, 100]]),
      solid("b-core", 10, 20, [[S2, 50], [S1, 50]]),
      solid("c-core", 0, 20, [[S3, 40]]), // half in each band
      solid("b-frame", 0, 20, []), // a frame: no far mix
      solid("cornice", 19.15, 20, [[S2, 10]]),
    ],
  };
  const got = farSurfaces(out, [{ lo_m: 0, hi_m: 10 }, { lo_m: 10, hi_m: 20 }]);
  assert.deepEqual(got, [surfaceOf([[S1, 100], [S3, 20]]), surfaceOf([[S2, 60], [S1, 50], [S3, 20]])]);
  // No bands (a building not in parts): one surface, every solid whole.
  assert.deepEqual(farSurfaces(out, null), [surfaceOf([[S1, 150], [S2, 60], [S3, 40]])]);
  // A band no generated solid stands in has no colour: refused, never guessed.
  assert.throws(() => farSurfaces(out, [{ lo_m: 0, hi_m: 20 }, { lo_m: 20, hi_m: 30 }]), /w900300: no generated solid with a far colour stands in its band from 20 to 30 m/u);
});

test("farSurfaces on a generated look: one band, the whole building's mix", () => {
  const read = readLook(look({ fit: fitRecord(RECT) }), "made-up/look.json");
  const out = lookFacade(read, massing({ outline: RECT, height: 30 }));
  const mix = new Map();
  for (const s of out.solids) for (const m of s.far_swatch_mix) mix.set(m.swatch, (mix.get(m.swatch) ?? 0) + m.area_m2);
  const [one] = farSurfaces(out, null);
  assert.deepEqual(one, surfaceOf([...mix].map(([id, w]) => [swatch(id), w])));
});

test("paintBoxes: each box takes its band's surface and loses its band; a box without its band on a banded record is refused; a plain record's boxes stay plain", () => {
  const bands = [{ lo_m: 0, hi_m: 10, plan: [square(0, 0, 20, 20)] }, { lo_m: 10, hi_m: 30, plan: [square(5, 5, 15, 15)] }];
  const surfaces = [{ colour: [10, 20, 30], roughness: 0.5, metallic: 0 }, { colour: [200, 100, 50], roughness: 0.2, metallic: 0.8 }];
  const record = { source_key: "w900300", footprint: square(0, 0, 20, 20), base_elevation_m: 4, height_m: 30, polys: bands.flatMap((b) => b.plan.map((p) => [p])), bands, surfaces };
  const boxes = bandBoxes(bands, 4, 0.5);
  const painted = paintBoxes(record, boxes);
  assert.deepEqual(painted, boxes.map(({ band, ...b }) => ({ ...b, ...surfaces[band] })));
  assert.ok(painted.every((b) => !("band" in b)));
  // Near (levels 0 and 1) and far (2 to 4) boxes carry their band to the paint.
  assert.deepEqual(paintBoxes(record, bandedNearBoxes(record, 0.5)).map((b) => b.colour), [surfaces[0].colour, surfaces[1].colour]);
  const level = { vertical_tolerance_m: 1, building_tolerance_m: 2, min_building_m2: 10 };
  assert.deepEqual(paintBoxes(record, bandedShells(record, level, [])).map((b) => b.colour), [surfaces[0].colour, surfaces[1].colour]);
  // A box that lost its band on the way: refused, the colour never dropped silently.
  assert.throws(() => paintBoxes(record, boxes.map(({ band: _, ...b }) => b)), /w900300: a box without its band/u);
  assert.throws(() => paintBoxes(record, [{ ...boxes[0], band: 7 }]), /w900300: a box of band 7, which it does not have/u);
  // A plain banded record: no colour, the band stripped all the same, and refused without it.
  const plain = { ...record, surfaces: undefined };
  assert.deepEqual(paintBoxes(plain, boxes), boxes.map(({ band: _, ...b }) => b));
  assert.throws(() => paintBoxes(plain, boxes.map(({ band: _, ...b }) => b)), /w900300: a box without its band/u);
  // An unbanded record: its one surface on every box.
  const whole = { source_key: "w900301", footprint: square(0, 0, 20, 20), base_elevation_m: 4, height_m: 30, polys: [square(0, 0, 20, 20)], surfaces: [surfaces[1]] };
  assert.deepEqual(paintBoxes(whole, [{ footprint: square(0, 0, 20, 20), base_elevation_m: 3, height_m: 31 }]), [{ footprint: square(0, 0, 20, 20), base_elevation_m: 3, height_m: 31, ...surfaces[1] }]);
  // Surfaces that do not match the bands: refused.
  assert.throws(() => paintBoxes({ ...record, surfaces: [surfaces[0]] }, boxes), /w900300: 1 surface for 2 bands/u);
});

test("a look's building file is drawn near only: its far form is its record's boxes, never the file's", () => {
  const read = readLook(look({ fit: fitRecord(RECT) }), "made-up/look.json");
  const out = lookFacade(read, massing({ outline: RECT, height: 30 }));
  const file = toBuildingFile(out);
  assert.ok(file.volumes.every((v) => v.far === "none"), `every volume far "none": ${file.volumes.map((v) => `${v.id} ${v.far}`).join(", ")}`);
  const building = readBuildingFile(file, "made-up/building.json");
  const fitted = fitCheck(building, { map_id: "w900300", snapshot: "unknown", outline: RECT, members: [], stands_on: "ground" });
  const drawn = buildingFileSolids(file, building, fitted, { far: false });
  assert.equal(drawn.far, null);
  assert.deepEqual(Object.keys(drawn.triangles), ["near"]);
  assert.deepEqual(Object.keys(drawn.colours), ["near"]);
  assert.deepEqual(out.report.checked, { near: drawn.triangles.near });
});
