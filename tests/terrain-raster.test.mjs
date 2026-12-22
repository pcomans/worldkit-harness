// The raster reader (pipeline/lib/terrain-raster.mjs), which the build
// loads: strips and tiles, PixelIsPoint and PixelIsArea, a real 3DEP export,
// and which no-data a water level fills.

import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { createProjection } from "../pipeline/lib/projection.mjs";
import { loadTerrainRaster } from "../pipeline/lib/terrain-raster.mjs";
import { ORIGIN } from "./fixtures/synthetic/place.mjs";
import { NO_DATA, hill, writeTerrain } from "./fixtures/synthetic/terrain.mjs";

test("tiled and stripped rasters of the same terrain read identically, holes included", () => {
  const dir = mkdtempSync(join(tmpdir(), "worldkit-raster-"));
  try {
    const holed = (east, north) => (Math.hypot(east + 40, north - 40) < 10 ? NO_DATA : hill(east, north));
    writeTerrain(join(dir, "strips.tif"), holed);
    writeTerrain(join(dir, "tiles.tif"), holed, { tiled: true });
    const strips = loadTerrainRaster(join(dir, "strips.tif"));
    const tiles = loadTerrainRaster(join(dir, "tiles.tif"));
    const projection = createProjection(ORIGIN);
    let compared = 0;
    // Steps that land on tile edges, the padded last tiles and beyond the raster.
    for (let east = -170; east <= 170; east += 3.7) {
      for (let north = -150; north <= 150; north += 3.3) {
        const [lon, lat] = projection.toLonLat([east, north]);
        const value = strips.sampleLonLat(lon, lat);
        assert.equal(tiles.sampleLonLat(lon, lat), value, `east ${east}, north ${north}`);
        if (value != null) compared += 1;
      }
    }
    assert.ok(compared > 5000);
    const [lon, lat] = projection.toLonLat([-40, 40]);
    assert.equal(strips.sampleLonLat(lon, lat), null, "a no-data pixel is missing, not an elevation");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a water level fills only no-data joined to the raster's edge: a void enclosed by data stays missing (the raster reader both builds load)", () => {
  const dir = mkdtempSync(join(tmpdir(), "worldkit-raster-"));
  try {
    // A void at (-40, 40), enclosed by data; a pond at (60, -40) joined to the
    // raster's south edge by a 6 m channel down x = 60.
    const voided = (e, n) => (Math.hypot(e + 40, n - 40) < 5 || Math.hypot(e - 60, n + 40) < 5 || (Math.abs(e - 60) < 3 && n < -40) ? NO_DATA : hill(e, n));
    writeTerrain(join(dir, "voids.tif"), voided);
    const projection = createProjection(ORIGIN);
    const at = (east, north) => projection.toLonLat([east, north]);
    const dry = loadTerrainRaster(join(dir, "voids.tif"));
    const wet = loadTerrainRaster(join(dir, "voids.tif"), 1.25);
    // Without a water level both are missing; with one, only the joined pond fills.
    for (const raster of [dry, wet]) assert.equal(raster.sampleLonLat(...at(-40, 40)), null, "the enclosed void");
    assert.equal(dry.sampleLonLat(...at(60, -40)), null);
    assert.equal(wet.sampleLonLat(...at(60, -40)), 1.25, "the pond joined to the edge");
    assert.equal(wet.sampleLonLat(...at(60, -120)), 1.25, "its channel");
    assert.equal(wet.sampleLonLat(...at(0, 0)), dry.sampleLonLat(...at(0, 0)), "data as it is");
    // Over a 1 m grid: data as it was away from both gaps, the void still
    // missing well inside it, the pond and its channel filled well inside them.
    let [void_, filled, kept] = [0, 0, 0];
    for (let east = -150; east <= 150; east += 1) {
      for (let north = -130; north <= 130; north += 1) {
        const [d, w] = [dry.sampleLonLat(...at(east, north)), wet.sampleLonLat(...at(east, north))];
        const [toVoid, toPond] = [Math.hypot(east + 40, north - 40), Math.min(Math.hypot(east - 60, north + 40), north < -40 ? Math.abs(east - 60) : Infinity)];
        if (toVoid < 2) {
          assert.equal(w, null, `the void at ${east}, ${north}`);
          void_ += 1;
        } else if (toPond < 1) {
          assert.equal(w, 1.25, `the pond or channel at ${east}, ${north}`);
          filled += 1;
        } else if (toVoid > 8 && toPond > 6) {
          assert.equal(w, d, `data at ${east}, ${north}`);
          kept += 1;
        }
      }
    }
    assert.ok(void_ > 5 && filled > 50 && kept > 50000, `${void_} void, ${filled} filled, ${kept} kept`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("PixelIsPoint and PixelIsArea rasters of the same terrain read identically", () => {
  const dir = mkdtempSync(join(tmpdir(), "worldkit-raster-"));
  try {
    writeTerrain(join(dir, "area.tif"), hill);
    writeTerrain(join(dir, "point.tif"), hill, { pixelIsPoint: true });
    const area = loadTerrainRaster(join(dir, "area.tif"));
    const point = loadTerrainRaster(join(dir, "point.tif"));
    const projection = createProjection(ORIGIN);
    for (let east = -165; east <= 165; east += 5.3) {
      for (let north = -145; north <= 145; north += 4.9) {
        const [lon, lat] = projection.toLonLat([east, north]);
        assert.equal(point.sampleLonLat(lon, lat), area.sampleLonLat(lon, lat), `east ${east}, north ${north}`);
      }
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// A real USGS 3DEP ImageServer export, kept unnamed (tests/fixtures/3dep/README.md).
// Where it lies is read here from its own GeoTIFF tags, by a few lines
// independent of terrain-raster.mjs, so no coordinate is written in the
// repository: ImageWidth (256), ModelPixelScale (33550), ModelTiepoint
// (33922, pixel 0, 0 at its corner: PixelIsArea).
const REAL_CROP = fileURLToPath(new URL("./fixtures/3dep/real-crop.tif", import.meta.url));
function tiffTags(path) {
  const b = readFileSync(path);
  assert.equal(b.toString("latin1", 0, 2), "II");
  const ifd = b.readUInt32LE(4);
  const size = { 3: 2, 4: 4, 12: 8 };
  const tags = {};
  for (let k = 0; k < b.readUInt16LE(ifd); k += 1) {
    const e = ifd + 2 + 12 * k;
    const [tag, type, count] = [b.readUInt16LE(e), b.readUInt16LE(e + 2), b.readUInt32LE(e + 4)];
    if (!size[type]) continue;
    const at = size[type] * count > 4 ? b.readUInt32LE(e + 8) : e + 8;
    tags[tag] = Array.from({ length: count }, (_, n) => (type === 3 ? b.readUInt16LE(at + 2 * n) : type === 4 ? b.readUInt32LE(at + 4 * n) : b.readDoubleLE(at + 8 * n)));
  }
  return tags;
}
const TAGS = tiffTags(REAL_CROP);
const CROP = { left: TAGS[33922][3], top: TAGS[33922][4], pixel: TAGS[33550][0], size: TAGS[256][0] };
const cropCentre = (column, row) => [CROP.left + (column + 0.5) * CROP.pixel, CROP.top - (row + 0.5) * CROP.pixel];

test("a real 3DEP export reads with sane elevations at its stated position", () => {
  const raster = loadTerrainRaster(REAL_CROP);
  const values = [];
  for (let row = 0; row < CROP.size; row += 1) {
    for (let column = 0; column < CROP.size; column += 1) values.push(raster.sampleLonLat(...cropCentre(column, row)));
  }
  assert.ok(values.every((value) => value != null), "every pixel centre has data");
  const [low, high] = [Math.min(...values), Math.max(...values)];
  // A hillside: a few hundred metres up, several metres of relief.
  assert.ok(low > 250 && high < 450, `elevations ${low}..${high} m`);
  assert.ok(high - low > 3 && high - low < 40, `relief ${high - low} m`);
  // Georeferencing: data exactly between the outer pixel centres, none beyond.
  const half = CROP.pixel / 2;
  assert.equal(raster.sampleLonLat(CROP.left + half * 0.5, CROP.top - CROP.pixel), null);
  assert.equal(raster.sampleLonLat(CROP.left + CROP.size * CROP.pixel - half * 0.5, CROP.top - CROP.pixel), null);
  assert.notEqual(raster.sampleLonLat(...cropCentre(CROP.size - 1, CROP.size - 1)), null);
  // Bilinear between centres: the midpoint of two neighbours is their mean.
  const [a, b] = [raster.sampleLonLat(...cropCentre(10, 12)), raster.sampleLonLat(...cropCentre(11, 12))];
  const [lonA, latA] = cropCentre(10, 12);
  assert.ok(Math.abs(raster.sampleLonLat(lonA + half, latA) - (a + b) / 2) < 1e-6);
});

test("area rasters preserve disjoint coverage, refuse seams and report uncovered outlines", async (t) => {
  const { loadPlaceTerrain } = await import("../pipeline/lib/terrain-raster.mjs");
  const { writeGeoTiff } = await import("../tools/lib/terrain-pieces.mjs");
  const dir = mkdtempSync(join(tmpdir(), "worldkit-raster-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const place = { terrain: join(dir, "terrain.tif"), terrain_survey: "A", areas: [
    { name: "west", outline: [[1.1, 1.8], [1.2, 1.8], [1.2, 1.9]] },
    { name: "east", terrain_survey: "B", outline: [[2.1, 1.8], [2.2, 1.8], [2.2, 1.9]] },
  ] };
  const save = (name, left, z) => writeGeoTiff(join(dir, name), {
    width: 4, height: 4, left, top: 2, dx: 0.1, dy: 0.1, values: new Float32Array(16).fill(z),
  });
  save("terrain.tif", 1, 10);
  save("terrain-east.tif", 2, 20);
  const raster = loadPlaceTerrain(place);
  assert.equal(raster.sampleLonLat(1.1, 1.8), 10);
  assert.equal(raster.sampleLonLat(2.1, 1.8), 20);
  assert.equal(raster.sampleLonLat(1.7, 1.8), null);
  save("terrain-east.tif", 1.2, 20);
  assert.throws(() => loadPlaceTerrain(place), /overlap/u);
  save("terrain-east.tif", 3, 20);
  assert.throws(() => loadPlaceTerrain(place), /east.*coverage/u);
});
