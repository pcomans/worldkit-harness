import assert from "node:assert/strict";
import { join } from "node:path";
import test from "node:test";

import { boxOnSlope, groundProfile } from "../pipeline/lib/buildings.mjs";
import { buildingHeight, classify } from "../pipeline/lib/classify.mjs";
import { canonicalMultiPolygon } from "../pipeline/lib/geometry.mjs";
import { readOsmFeatures } from "../pipeline/lib/osm.mjs";
import { loadPlace } from "../pipeline/lib/place.mjs";
import { createProjection } from "../pipeline/lib/projection.mjs";
import { createTerrainSurface } from "../pipeline/lib/terrain-surface.mjs";
import { loadTerrainRaster } from "../pipeline/lib/terrain-raster.mjs";
import { PLACE_PATH } from "./fixtures/synthetic/place.mjs";
import { hill, slope, writeTerrain } from "./fixtures/synthetic/terrain.mjs";
import { profileAt, temporaryDir } from "./helpers.mjs";

// Rounding budget: millimetre samples, float32 raster values.
const TOLERANCE_M = 0.003;

// The synthetic place's buildings as the real build reads them
// (build-slice.mjs: each outline rounded, its ground profile on the
// terrain surface, its box by boxOnSlope with the height its tags give),
// on terrain written as a raster file like the place's.
const place = loadPlace(PLACE_PATH);
const projection = createProjection(place.origin);
const buildings = [...readOsmFeatures(place.osm, projection)].filter((feature) => classify(feature)?.kind === "building")
  .map((feature) => ({ key: feature.source_key, tags: feature.tags, footprint: canonicalMultiPolygon(feature.area, { label: feature.source_key, round: true, validate: true }) }));
function surfaceOf(elevation) {
  const path = join(temporaryDir(), "terrain.tif");
  writeTerrain(path, elevation);
  return createTerrainSurface({ raster: loadTerrainRaster(path), projection, gridM: place.terrain_grid_m });
}
// The buildings whose outline lies on the raster (w110 runs past its east edge).
const profiles = (surface) => buildings.filter(({ key }) => key !== "w110").map((building) => ({ ...building, profile: groundProfile(building.footprint, surface) }));

function* edgesOf(profile) {
  for (const polygon of profile.polygons) {
    for (const ring of polygon) yield* ring.edges;
  }
}

test("on a uniform 25 % slope every profile sample is the plane's elevation", () => {
  const records = profiles(surfaceOf(slope));
  assert.ok(records.length >= 6);
  for (const { key, profile } of records) {
    for (const edge of edgesOf(profile)) {
      for (const [x, y, z] of edge) {
        assert.ok(Math.abs(y - slope(x, -z)) <= TOLERANCE_M, `${key} sample ${x},${z}: ${y} vs ${slope(x, -z)}`);
      }
    }
    // On a plane the lowest ground contact is a footprint vertex.
    const vertexMinimum = Math.min(...profile.polygons.flat().flatMap((ring) => ring.vertex_elevations_m));
    assert.equal(profile.base_elevation_m, vertexMinimum, key);
  }
  // w101 is 8 m wide east–west: its east wall stands 2 m higher than its west wall.
  const house = records.find((record) => record.key === "w101");
  const [vertices] = house.profile.polygons[0].map((ring) => ring.vertex_elevations_m);
  const rise = Math.max(...vertices) - Math.min(...vertices);
  assert.ok(Math.abs(rise - (0.25 * 8 + 0.1 * 20)) <= 0.05, `w101 ground rise ${rise}`);
  assert.equal(boxOnSlope(house.profile, buildingHeight(house.tags)).height_m, 9);
});

test("on uneven ground the interpolated profile is the terrain surface the build meshes", () => {
  const surface = surfaceOf(hill);
  let checked = 0;
  for (const { key, profile } of profiles(surface)) {
    for (const edge of edgesOf(profile)) {
      for (let step = 0; step <= 40; step += 1) {
        const point = profileAt(edge, step / 40);
        const terrain = surface.elevationAt(point.x, -point.z);
        assert.ok(Math.abs(point.y - terrain) <= TOLERANCE_M, `${key} at ${point.x},${point.z}: ${point.y} vs surface ${terrain}`);
        checked += 1;
      }
    }
  }
  assert.ok(checked > 500, `only ${checked} profile points checked`);
});

test("the sampling rule is exact for any footprint on rough ground", () => {
  // A rough surface (no raster file) with a ditch along east = 10 that two
  // edges of this concave footprint cross between their vertices.
  const rough = (east, north) => 20 + 2 * Math.sin(east / 3) * Math.cos(north / 5) - 6 * Math.exp(-((east - 10) ** 2) / 4.5);
  const projection = createProjection({ lon: 0, lat: 0 });
  const raster = { sampleLonLat: (lon, lat) => rough(...projection.toPlan([lon, lat])) };
  const surface = createTerrainSurface({ raster, projection, gridM: 2 });
  const shape = [[0, 0], [17.3, 4.1], [12.2, 9.7], [7.7, 6.6], [3.1, 13.9], [-2.4, 8.2]];
  const footprint = canonicalMultiPolygon([[shape]], { round: true, validate: true });
  const profile = groundProfile(footprint, surface);
  let lowest = Infinity;
  for (const edge of profile.polygons[0][0].edges) {
    for (let step = 0; step <= 200; step += 1) {
      const point = profileAt(edge, step / 200);
      const truth = surface.elevationAt(point.x, -point.z);
      lowest = Math.min(lowest, truth);
      assert.ok(Math.abs(point.y - truth) <= 0.0015, `profile ${point.y} vs surface ${truth} at ${point.x},${point.z}`);
    }
  }
  // The base is the lowest ground contact along the whole outline: here the
  // ditch between vertices, not any vertex.
  // (A piecewise-linear profile has its minimum at a sample, so no point of
  // the outline lies below the base.)
  assert.ok(profile.base_elevation_m <= lowest + 0.0015);
  assert.ok(profile.base_elevation_m < Math.min(...profile.polygons[0][0].vertex_elevations_m));
});

test("profile samples stay ordered after rounding, even through grid vertices", () => {
  const projection = createProjection({ lon: 0, lat: 0 });
  const raster = { sampleLonLat: (lon, lat) => 10 + 0.2 * projection.toPlan([lon, lat])[0] };
  const surface = createTerrainSurface({ raster, projection, gridM: 4 });
  // Edges through (or within a millimetre of) grid vertices, where the three
  // line families cross almost at one point.
  let seed = 7;
  const random = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (let trial = 0; trial < 3000; trial += 1) {
    const vertex = [4 * Math.floor(random() * 20 - 10), 4 * Math.floor(random() * 20 - 10)];
    const angle = random() * Math.PI * 2;
    const reach = 1 + random() * 9;
    const a = [vertex[0] - Math.cos(angle) * reach, vertex[1] - Math.sin(angle) * reach];
    const b = [vertex[0] + Math.cos(angle) * reach * random(), vertex[1] + Math.sin(angle) * reach * random()];
    const triangle = [a, b, [vertex[0] + Math.sin(angle) * 5, vertex[1] - Math.cos(angle) * 5]];
    const footprint = canonicalMultiPolygon([[triangle]], { round: true });
    for (const edge of groundProfile(footprint, surface).polygons[0][0].edges) {
      const [sx, , sz] = edge[0];
      for (let index = 1; index < edge.length; index += 1) {
        const before = Math.hypot(edge[index - 1][0] - sx, edge[index - 1][2] - sz);
        const after = Math.hypot(edge[index][0] - sx, edge[index][2] - sz);
        assert.ok(after - before >= 0.0009, `trial ${trial}: samples ${index - 1} and ${index} are ${after - before} m apart`);
      }
    }
  }
});
