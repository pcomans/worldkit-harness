import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { createProjection, metresPerDegree } from "../pipeline/lib/projection.mjs";

// The pinned table (tests/fixtures/projection-cases.json): metres a degree
// east and north on WGS84 at made-up latitudes, each checked against
// GeographicLib where it was written. The game's EarthFrame is checked
// against the same table (game/tests/world_tree_test.gd, frame).
const TABLE = JSON.parse(readFileSync(new URL("./fixtures/projection-cases.json", import.meta.url), "utf8")).metres_per_degree;
const near = (got, want, what) => assert.ok(Math.abs(got / want - 1) <= 1e-12, `${what}: ${got}, the table's ${want} (${(got / want - 1).toExponential(2)})`);
// Offsets of 2^-10 degree from origins exact in binary, so the degrees themselves carry no rounding:
// one origin 2^-10 west of 180°, whose point east is -180° (across the line).
const D = 2 ** -10;
const eastOf = (lon) => (lon + D >= 180 ? lon + D - 360 : lon + D);

test("the table has rows: an empty table checks nothing", () => {
  assert.ok(TABLE.length >= 9, `${TABLE.length} rows`);
});

test("metresPerDegree is the table's: N·cos(lat) east, M north", () => {
  for (const { lat, east_m, north_m } of TABLE) {
    const [east, north] = metresPerDegree(lat);
    near(east, east_m, `lat ${lat}: east`);
    near(north, north_m, `lat ${lat}: north`);
  }
});

test("createProjection: 2^-10 degree east and south of the origin is the table's metres, across 180° too", () => {
  for (const { lat, east_m, north_m } of TABLE) {
    for (const lon of [23.5, 180 - D]) {
      const p = createProjection({ lon, lat });
      const [e1, n1] = p.toPlan([eastOf(lon), lat]);
      near(e1, east_m * D, `origin ${lon}, ${lat}: 2^-10° east, east`);
      assert.equal(n1, 0, `origin ${lon}, ${lat}: 2^-10° east, north`);
      const [e2, n2] = p.toPlan([lon, lat - D]);
      assert.equal(e2, 0, `origin ${lon}, ${lat}: 2^-10° south, east`);
      near(n2, -north_m * D, `origin ${lon}, ${lat}: 2^-10° south, north`);
      const back = p.toLonLat([east_m * D, north_m * D]);
      assert.ok(Math.abs(back[0] - eastOf(lon)) < 1e-12 && Math.abs(back[1] - (lat + D)) < 1e-12, `origin ${lon}, ${lat}: toLonLat ${back}`);
    }
  }
});

// PHP-251: the plan wraps at 180°. Made-up origins only.
test("a point across 180° from the origin lands just beside it, not round the world", () => {
  const p = createProjection({ lon: 179.999, lat: 10 });
  const [east] = p.toPlan([-179.999, 10]); // 0.002° east, across 180°
  assert.ok(Math.abs(east - 0.002 * metresPerDegree(10)[0]) < 1e-6, `east ${east} m`);
  const q = createProjection({ lon: -179.999, lat: -20 });
  const [west] = q.toPlan([179.999, -20]); // 0.002° west, across 180°
  assert.ok(Math.abs(west + 0.002 * metresPerDegree(-20)[0]) < 1e-6, `west ${west} m`);
});

test("toLonLat gives longitudes in [-180, 180), across 180° too, and round-trips", () => {
  const p = createProjection({ lon: 179.999, lat: 10 });
  const [lon, lat] = p.toLonLat([0.002 * metresPerDegree(10)[0], 0]);
  assert.ok(Math.abs(lon - -179.999) < 1e-9 && lat === 10, `lon ${lon}`);
  for (const at of [[-179.9995, 10.001], [179.9995, 9.999]]) {
    const back = p.toLonLat(p.toPlan(at));
    assert.ok(Math.abs(back[0] - at[0]) < 1e-9 && Math.abs(back[1] - at[1]) < 1e-9, `${at} -> ${back}`);
  }
  const m = createProjection({ lon: 12.5, lat: 40 });
  const [lon2] = m.toLonLat(m.toPlan([12.75, 40.1]));
  assert.ok(Math.abs(lon2 - 12.75) < 1e-9);
});

test("a longitude that is not a number is refused", () => {
  assert.throws(() => createProjection({ lon: 10, lat: 0 }).toPlan([Number.NaN, 0]), /longitude/);
});
