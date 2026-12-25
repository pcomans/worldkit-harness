// Behaviour of the ordinary builder at the survey boundary and after
// fitting. Numeric solver and transfer fixtures live with the study.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";

import { buildWorld } from "../pipeline/build-slice.mjs";
import { groundCheck, groundCheckFailures } from "../pipeline/lib/ground-check.mjs";
import { writeRoofPlace } from "./fixtures/roof-place.mjs";
import { START_CELL, writeSliceSynthetic } from "./fixtures/slice-synthetic.mjs";
import { temporaryDir } from "./helpers.mjs";

test("a declared, broken point survey stops a graded build before grading", async () => {
  const dir = temporaryDir(), out = join(dir, "out");
  const place = writeSliceSynthetic(dir);
  writeFileSync(join(dir, "sources.json"), JSON.stringify({ point_cloud: {} }));
  await assert.rejects(
    () => buildWorld([place, out, "--grade", `--start=${START_CELL}`]),
    /sources\.json.*point_cloud\.folder/,
  );
  assert.ok(!existsSync(join(out, "fit.json")), "road grading ran before survey validation");
  assert.ok(!existsSync(join(out, "tiles")));
});

test("select the wall fit by mapped ways and survey availability, independently of repair flags", async () => {
  const { wallSurvey } = await import("../pipeline/steps/fit-mapped-walls.mjs");
  const dir = temporaryDir(), placePath = join(dir, "place.json");
  const mapFeatures = [{ source_key: "w1", tags: { barrier: "wall" } }];
  const site = { placePath, mapFeatures };
  assert.match(wallSurvey(site, true).reason, /point cloud/);
  writeFileSync(join(dir, "sources.json"), JSON.stringify({ point_cloud: { folder: "scan" } }));
  assert.equal(wallSurvey(site, true).reason, undefined);
  assert.match(wallSurvey(site, false).reason, /ungraded/);
  mapFeatures[0].tags.barrier = "retaining_wall";
  assert.equal(wallSurvey(site, true).reason, undefined);
  mapFeatures[0].tags.barrier = "fence";
  assert.match(wallSurvey(site, true).reason, /no mapped walls/);
  writeFileSync(join(dir, "sources.json"), "{");
  mapFeatures[0].tags.barrier = "wall";
  assert.throws(() => wallSurvey(site, true), /sources\.json/);
});

test("a datum for local height measurements does not declare a fetched wall survey", async () => {
  const { fitMappedWalls, wallSurvey } = await import("../pipeline/steps/fit-mapped-walls.mjs");
  const dir = temporaryDir();
  const { place, points } = writeRoofPlace(dir);
  const site = { placePath: place, mapFeatures: [{ source_key: "w3", tags: { barrier: "retaining_wall" } }] };
  const file = join(dir, "sources.json");
  const sources = JSON.parse(readFileSync(file));
  const record = sources.point_cloud;
  const write = cloud => writeFileSync(file, JSON.stringify({ ...sources, point_cloud: cloud }));
  assert.match(wallSurvey(site, true).reason, /local measurement/u);
  write({ ...record, folder: "points/ept" });
  assert.match(wallSurvey(site, true).reason, /local measurement/u);
  write({ ...record, datum: { ...record.datum, horizontal: "unknown" } });
  assert.throws(() => wallSurvey(site, true), /horizontal datum/u);
  // The height reader consumes filed measurements after the source
  // folder has been archived. Its datum is still a valid record.
  write(record);
  renameSync(points, join(dir, "archive"));
  assert.match(wallSurvey(site, true).reason, /local measurement/u);
  renameSync(join(dir, "archive"), points);

  // A partial receipt or a manifest on disk must still reach the strict
  // survey checks, even if the place also has files for local measurements.
  for (const extra of [{ ept_url: "" }, { nodes_sha256: null }, { manifest_sha256: "" }, { datum: { ...record.datum, max_shift_m: 0 } }]) {
    write({ ...record, ...extra });
    assert.equal(wallSurvey(site, true).place, place);
  }
  write(record);
  writeFileSync(join(points, "nodes.json"), "{}");
  assert.equal(wallSurvey(site, true).place, place);
  assert.throws(() => fitMappedWalls({ site: { ...site, out: temporaryDir(), gradeTolerance: 0.01 } }), /Missing extract record.*clip.geojson/u);
});

test("the wall reader names a fetched binary EPT before looking for LAZ nodes", () => {
  const dir = temporaryDir();
  const { place } = writeRoofPlace(dir);
  const file = join(dir, "sources.json");
  const sources = JSON.parse(readFileSync(file));
  Object.assign(sources.point_cloud, { folder: "points/ept", ept_url: "https://survey.invalid/ept.json" });
  writeFileSync(file, JSON.stringify(sources));
  const plan = join(import.meta.dirname, "../pipeline/walls/transfer/survey-plan.mjs");
  const result = spawnSync(process.execPath, [plan, place, temporaryDir()], { encoding: "utf8" });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /ept\.json.*binary.*laszip/u);
});

test("terrain checks and the road gate see the added summit with its material and winding", async () => {
  const { checkedSurface, acceptGround } = await import("../pipeline/walls/ground.mjs");
  const stage = {
    palette: [["road:vehicle", "asphalt"]],
    parts: [{
      node: "ground", feature: 0,
      positions: [0, 0, 0, 0, 0, -2, 2, 0, -2, 2, 0, 0, 1.00235378, 3, -1],
      indices: [0, 1, 4, 1, 2, 4, 2, 3, 4, 3, 0, 4],
    }, { node: "ground", skirt: true }, { node: "pieces" }],
  };
  const mesh = checkedSurface(stage, { name: "test", bounds: [0, 0, 2000, 2000] });
  const check = groundCheck(), graded = { shipped: [] };
  acceptGround(check, mesh, graded);
  const result = check.result();
  assert.deepEqual(groundCheckFailures(result), []);
  assert.equal(result.triangles, 4);
  assert.equal(graded.shipped.length, 4);
  for (const t of graded.shipped) {
    assert.equal(t.key, "road:vehicle");
    assert.deepEqual(t.corners.find(p => p[2] === 3), [1.00235378, 1, 3]);
  }
});

test("opening closures count only toward the partition check", async () => {
  const { acceptGround } = await import("../pipeline/walls/ground.mjs");
  const check = groundCheck(), graded = { shipped: [] };
  const mesh = {
    name: "two triangles", bounds: [0, 0, 1000, 1000],
    vertices: [[0, 0], [1000, 0], [1000, 1000], [0, 1000]].map(point => ({ point, height: 0 })),
    triangles: [{ key: "grass", corners: [0, 1, 2] }, { key: "opening:t1", corners: [0, 2, 3] }],
  };
  acceptGround(check, mesh, graded);
  assert.deepEqual(groundCheckFailures(check.result()), []);
  assert.deepEqual(graded.shipped.map(t => t.key), ["grass"]);
});

test("underground walls never make a place eligible for an above-ground fit", async () => {
  const { wallSurvey } = await import("../pipeline/steps/fit-mapped-walls.mjs");
  const dir = temporaryDir(), placePath = join(dir, "place.json");
  const mapFeatures = [
    { source_key: "w1", tags: { barrier: "wall", location: "underground" } },
    { source_key: "w2", tags: { barrier: "retaining_wall", tunnel: "yes" } },
  ];
  const site = { placePath, mapFeatures };
  writeFileSync(join(dir, "sources.json"), JSON.stringify({ point_cloud: { folder: "scan" } }));
  assert.match(wallSurvey(site, true).reason, /no mapped walls/);
  mapFeatures[1].tags.tunnel = "no";
  assert.equal(wallSurvey(site, true).place, placePath);
});

test("only unresolved wall spans remain in the delivered omission and flag lists", async () => {
  const { finalBarriers, fittedDescription } = await import("../pipeline/walls/diagnostics.mjs");
  const first = { source_key: "w1", reason: "dip" };
  const oldFlag = { source_key: "w1", reason: "steep" };
  const other = { source_key: "w2", reason: "dip" };
  const flags = { source_key: "w3", reason: "steep" };
  const original = { omittedBarriers: [first, other], flaggedBarriers: [oldFlag, flags] };
  const line = [[0, 0], [2, 0]];
  const coverage = {
    w1: {
      kind: "wall", inPlace: 5, sections: 3, openings_m: 1, outside_m: 0,
      unplaced: [{ line, length_m: 2, reason: "no_deck_support" }],
      roadContact: { withheld: 2, existing: 3 },
    },
  };
  const result = finalBarriers(original, coverage);
  assert.deepEqual(result.initial, { omitted_barriers: [first], flagged_barriers: [oldFlag] });
  assert.deepEqual(result.flaggedBarriers, [flags]);
  assert.deepEqual(result.omittedBarriers, [other, {
    source_key: "w1", barrier_class: "wall", review: "environment_artist",
    length_m: 2, line, reason: "no_deck_support",
  }]);
  assert.deepEqual(original.omittedBarriers, [first, other]);
  const text = fittedDescription(coverage, ["w1", "w2"], ["piece"], ["w1", "w2"]);
  assert.match(text, /5 m.*fitted/);
  assert.match(text, /2 m.*withheld/);
  assert.match(text, /3 m.*existing/);
  assert.match(text, /w2/);
  assert.match(text, /piece/);
  assert.doesNotMatch(text, /thin|left for an artist/);
  assert.equal(fittedDescription(coverage, ["w3"], [], []), null);
  const filled = { w1: { ...coverage.w1, unplaced: [], roadContact: {} } };
  assert.deepEqual(finalBarriers(original, filled).omittedBarriers, [other]);
});

test("report the measured change inside authored ground without changing the fit", async () => {
  const { groundOverlap } = await import("../pipeline/walls/diagnostics.mjs");
  const ground = { id: "cut", footprint: [[[[0, 0], [0, 2], [2, 2], [2, 0]]]] };
  const audit = groundOverlap([{ ground }]);
  const incoming = [[1, 12, -1, 2.5, 8, -1]];
  const groundEdits = [{ positions: [1, 17, -1, 2.5, 10, -1, 0.4, 23, -0.5] }];
  const before = structuredClone(groundEdits);
  audit.measure(0, "tile", incoming, groundEdits);
  audit.measure(1, "parent", incoming, groundEdits);
  assert.deepEqual(audit.rows, [0, 1].map(level => ({
    id: "cut", level, changed: 1, inserted: 1, peak_m: 5,
    at: { tile: level ? "parent" : "tile", plan: [1, 1], from_m: 12, to_m: 17 },
  })));
  assert.deepEqual(groundEdits, before);
});

test("the land takes every tile with its fitted walls, and a wall gone missing stops it", async () => {
  const { createHash } = await import("node:crypto");
  const { serialize } = await import("node:v8");
  const { zstdCompressSync } = await import("node:zlib");
  const { createProjection } = await import("../pipeline/lib/projection.mjs");
  const { tileLinesMm } = await import("../pipeline/lib/tiles3d-write.mjs");
  const { workerPool } = await import("../pipeline/lib/worker-pool.mjs");
  const { readLand } = await import("../pipeline/lib/land-tiles.mjs");
  const { fitTiles, planNoWalls } = await import("../pipeline/walls/transfer/tiles.mjs");
  const { flatTile } = await import("./cesium/make-worlds.mjs");
  const dir = temporaryDir(), input = temporaryDir();
  function save(root, name, value) {
    const bytes = Buffer.isBuffer(value) ? value : JSON.stringify(value);
    writeFileSync(join(root, name), bytes);
    return createHash("sha256").update(bytes).digest("hex");
  }
  const origin = { lon: 0, lat: 0 }, projection = createProjection(origin);
  const materials = JSON.parse(readFileSync(new URL("../assets/materials.json", import.meta.url))).materials;
  const L = 18, x = 2 ** L, y = x / 2, id = [L, x, y].join("-");
  const rectMm = tileLinesMm(L, x, y, projection).map(Math.round);
  const opts = { L, x, y, rectMm }, stage = { ...flatTile(0, rectMm), barrier_boxes: 0 };
  // The walls are fitted beside a building's basic massing, here a sloped roof's; the land keeps none of it.
  const roof = { node: "buildings", feature: "swatch_roof.0", group: 0, positions: Float64Array.of(1, 9, -1, 2, 9, -1, 1, 9, -2), normals: Float64Array.of(0, 1, 0, 0, 1, 0, 0, 1, 0), indices: Int32Array.of(0, 1, 2) };
  const stageSha256 = save(dir, id + ".zst", zstdCompressSync(serialize({ stage: { ...stage, buildings: 1, parts: [...stage.parts, roof] }, opts, barriers: [] })));
  const sourceHash = save(dir, "index.json", {
    node: process.version, origin, identity: { origin }, index: [{ ...opts, id, stageSha256 }],
    mapHash: save(dir, "map.json", { origin }), materialsHash: save(dir, "materials.zst", zstdCompressSync(serialize(materials))),
  });
  const plan = { sourceHash, ways: ["w1"], tiles: {}, coverage: save(input, "coverage.json", { w1: { sections: 0 } }),
    sections: save(input, "sections.npy", []), surface: save(input, "surface.json", {}) };
  save(input, "plan.json", plan);
  await using workers = workerPool({ size: 1 });
  const placed = async (from) => {
    const land = temporaryDir();
    return { pieces: await fitTiles(dir, from, { workers, land }), tile: readLand(land, { L, x, y }) };
  };
  assert.deepEqual((await placed(input)).tile, { opts, stage: { ...stage, buildings: 0 }, barriers: [] });
  const face = { key: "w1", material: "wall", changed: true, support: false, vertices: [0, 0, 5, 1, 0, 5, 0, 0, 7] };
  plan.tiles[id] = save(input, id + ".json", { ground: [], pieces: [face] });
  save(input, "plan.json", plan);
  const fitted = await placed(input);
  assert.equal(fitted.pieces, 1);
  assert.deepEqual(fitted.tile.stage.parts.slice(0, -1), stage.parts);
  assert.deepEqual(fitted.tile.stage.palette.at(-1), ["fit/w1", "piece"]);

  // A place or block with no wall to fit keeps every tile; a wall gone missing still stops it.
  const none = join(temporaryDir(), "placement");
  planNoWalls(dir, none);
  const kept = await placed(none);
  assert.deepEqual([kept.pieces, kept.tile.stage.parts], [0, stage.parts]);
  save(none, "plan.json", { ...JSON.parse(readFileSync(join(none, "plan.json"))), ways: ["w1"] });
  await assert.rejects(placed(none), /Empty plan for a nonempty placement/);
});
