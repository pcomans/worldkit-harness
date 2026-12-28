import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readOsmExport } from "../pipeline/lib/osm.mjs";
import { createProjection } from "../pipeline/lib/projection.mjs";
import { classify, roadWidth, structureWidth } from "../pipeline/lib/classify.mjs";
import { asDrawn } from "../pipeline/lib/passages.mjs";
import { writeTerrain } from "./fixtures/synthetic/terrain.mjs";

const original = [[0,0],[0,0.001],[0,0.002]];
const line = [[0,0],[0.00001,0.001],[0,0.002]];
const survey = { key: "w1", mapped: original, line, width_m: 3.4, evidence: "Measured between the two curbs in the survey." };
const feature = (id, coordinates) => JSON.stringify({
  properties: { "@type": "way", "@id": id, highway: "service" },
  geometry: { type: "LineString", coordinates },
});
const read = (s, extra = []) => readOsmExport([feature(1, original), ...extra], { toPlan: p => p }, [s]);

test("a surveyed road changes width and alignment together before projection", () => {
  const [road] = read(survey);
  assert.deepEqual(road.line, line);
  assert.equal(roadWidth(road.tags).width_m, 3.4);
  assert.match(roadWidth(road.tags).from, /survey/);
});

test("a road measurement cannot silently move a junction or survive a changed map", () => {
  assert.throws(() => read(survey, [feature(2, [original[1], [1,1]])]), /w1.*junction/);
  assert.throws(() => read({ ...survey, mapped: line }), /w1.*map/);
  assert.throws(() => read({ ...survey, key: "w7" }), /w7.*missing/);
  assert.throws(() => read({ ...survey, evidence: "" }), /w1.*evidence/);
});

test("a measured dead end can stop short of the brink, but a shared end stays put", () => {
  const tip = [[0,0.0001], ...original.slice(1)];
  const measured = { ...survey, line: tip, terminal: "start" };
  assert.deepEqual(read(measured)[0].line, tip);
  assert.throws(() => read({ ...survey, line: tip }), /w1.*end/);
  assert.throws(() => read(measured, [feature(3, [[-1,0], original[0]])]), /w1.*junction/);
});

test("surveyed pedestrian access changes the ribbon class as well as its width", () => {
  const [walk] = read({ ...survey, width_m: 1.5, highway: "footway", evidence: "Arbor, steps and a continuous narrow path." });
  assert.equal(walk.tags.highway, "footway");
  assert.equal(roadWidth(walk.tags).road_class, "pedestrian");
  assert.equal(roadWidth(walk.tags).width_m, 1.5);
  assert.throws(() => read({ ...survey, highway: "other" }), /w1.*highway/);
});

test("a surveyed walking route and its named stair flight keep one shared endpoint", () => {
  const tip = [0.00004, 0.002];
  const s = { ...survey, line: [...original.slice(0, -1), tip], highway: "footway", terminal: "finish", stair_join: "w2" };
  const stair = feature(2, [original.at(-1), [0.002,0.002]]).replace("service", "steps");
  const [walk, flight] = read(s, [stair]);
  assert.deepEqual(walk.line.at(-1), tip);
  assert.deepEqual(flight.line[0], tip);
  assert.throws(() => read(s, [stair, feature(3, [original.at(-1), [1,1]])]), /junction/);
  assert.throws(() => read(s, [stair.replace("steps", "service")]), /stair/);
});

test("a surveyed road keeps its measured width when it is drawn through a building", () => {
  const passage = JSON.parse(feature(1, original));
  passage.properties.tunnel = "building_passage";
  const roads = readOsmExport([JSON.stringify(passage)], { toPlan: p => p }, [survey]);
  const [road] = asDrawn(roads, new Set(["w1"]));
  assert.equal(road.tags.tunnel, undefined);
  assert.equal(classify(road).width_m, 3.4);
});

test("a surveyed bridge keeps its measured width", () => {
  const [bridge] = read(survey);
  assert.equal(structureWidth({ ...bridge.tags, bridge: "yes" }).width_m, 3.4);
});

test("the street painter takes the surveys the build takes, and leaves bridges out", () => {
  const dir = mkdtempSync(join(tmpdir(), "worldkit-painter-"));
  const [map, place, out] = ["map.geojsonseq", "place.json", "out.json"].map(name => join(dir, name));
  const ground = { type: "Feature", id: "w1", ...JSON.parse(feature(1, original)) };
  const bridge = { ...ground, properties: { ...ground.properties, bridge: "yes" } };
  const origin = { lon: original[0][0], lat: original[0][1] };
  writeFileSync(place, JSON.stringify({ origin, terrain: "terrain.tif", water_level_m: "none", road_surveys: [survey] }));
  writeTerrain(join(dir, "terrain.tif"), () => 5, { origin });
  for (const [road, ids] of [[bridge, []], [ground, ["w1"]]]) {
    writeFileSync(map, JSON.stringify(road));
    execFileSync(process.execPath, ["tools/street-study/roads.mjs", map, out, place]);
    const { roads } = JSON.parse(readFileSync(out));
    assert.deepEqual(roads.map(r => r.id), ids);
    for (const r of roads) assert.equal(r.width_m, 3.4);
  }
  rmSync(dir, { recursive: true });
});

test("the street painter widens a street to its sidewalks, but not into a bank, as the build does", () => {
  const dir = mkdtempSync(join(tmpdir(), "worldkit-painter-"));
  const [map, place, out] = ["map.geojsonseq", "place.json", "out.json"].map(name => join(dir, name));
  const origin = { lon: 0, lat: 0 }, { toLonLat } = createProjection(origin);
  const way = (id, tags, y) => ({ type: "Feature", id, properties: { "@type": "way", "@id": Number(id.slice(1)), ...tags }, geometry: { type: "LineString", coordinates: [[-30, y], [30, y]].map(p => toLonLat(p)) } });
  const walk = { highway: "footway", footway: "sidewalk" };
  writeFileSync(map, [way("w1", { highway: "residential" }, 0), way("w2", walk, 7), way("w3", walk, -7)].map(f => JSON.stringify(f)).join("\n"));
  writeFileSync(place, JSON.stringify({ origin, terrain: "terrain.tif", water_level_m: "none" }));
  for (const [ground, width] of [[() => 5, 10], [(east, north) => 5 + 2 * Math.max(0, north - 3), 8]]) {
    writeTerrain(join(dir, "terrain.tif"), ground, { origin });
    execFileSync(process.execPath, ["tools/street-study/roads.mjs", map, out, place]);
    assert.deepEqual(JSON.parse(readFileSync(out)).roads.map(r => r.width_m), [width]);
  }
  rmSync(dir, { recursive: true });
});

test("a road survey with a field nobody reads is refused by name", () => {
  assert.throws(() => read({ ...survey, stair_joint: "w2" }), /w1.*stair_joint/);
  const { line: _, ...widthOnly } = survey;
  assert.throws(() => read({ ...widthOnly, terminal: "start" }), /w1.*terminal/);
});
