// One real build from a made-up EPT. Requires the wall solver dependencies
// and the machine lock. No installed place, experiment or cached fit.
import { spanId } from "../../pipeline/walls/purposes.mjs";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempDisposableSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { deserialize } from "node:v8";
import { zstdDecompressSync } from "node:zlib";
import { refuseUnlessLocked } from "../../tools/machine-lock.mjs";
import { buildWorld } from "../../pipeline/build-slice.mjs";
import { createProjection } from "../../pipeline/lib/projection.mjs";
import { fileDigest } from "../../pipeline/lib/file-inventory.mjs";
import { START_CELL, writeSliceSynthetic } from "../fixtures/slice-synthetic.mjs";
import { toSource, WEB_MERCATOR, writeEpt, writeLas } from "../fixtures/point-cloud.mjs";
import { hill } from "../fixtures/synthetic/terrain.mjs";

const read = file => JSON.parse(readFileSync(file));
const save = (file, value) => writeFileSync(file, JSON.stringify(value) + "\n");

function surveyedPlace(dir) {
  // Both ends of w402 reach the graded street without crossing it.
  // Its turn outside the survey must leave two independent runs and
  // one source ID in the tiles and coverage report.
  const file = writeSliceSynthetic(dir, {
    osm: text => text.replace(/(?<=<node id="6[78]" lat=")40\.0007655/gu, "40.0000766")
      .replace(/<way /u, '<node id="9501" lat="40.003" lon="-30.0001171"/>\n  <node id="9502" lat="40.003" lon="-29.9998243"/>\n  <way ')
      .replace('<nd ref="68"/>', '<nd ref="9501"/><nd ref="9502"/><nd ref="68"/>'),
  });
  const { origin, osm, terrain, clip_polygon } = read(file);
  const projection = createProjection(origin);
  const folder = join(dir, "survey");
  const points = [];
  for (let east = -150; east <= 150; east += 1)
    for (let north = -140; north <= 140; north += 1)
      points.push({ east, north, z: hill(east, north), cls: 2, gps: 1 });
  const cloud = toSource(points, projection, WEB_MERCATOR);
  writeEpt(folder, cloud);
  const key = "0-0-0-0", node = join(folder, "ept-data", key + ".laz");
  writeLas(join(folder, "input.las"), cloud, { wkt: WEB_MERCATOR });
  execFileSync("python3", ["-I", "-c", "import sys, laspy; laspy.read(sys.argv[1]).write(sys.argv[2])",
    join(folder, "input.las"), node]);
  const ept = join(folder, "ept.json");
  save(ept, { ...read(ept), dataType: "laszip" });
  const bytes = readFileSync(node).length, count = points.length;
  const ept_url = "https://survey.invalid/ept.json";
  const manifest = join(folder, "nodes.json");
  save(manifest, { ept_url, nodes: [{ key, points: count, bytes, sha256: fileDigest(node) }] });
  const bbox = [...projection.toLonLat([-330, -300]), ...projection.toLonLat([330, 300])];
  const extract_sha256 = fileDigest(osm);
  mkdirSync(join(dir, "data"));
  save(join(dir, "data/clip.geojson"), {
    type: "FeatureCollection", extract_sha256,
    features: [{ type: "Feature", geometry: { type: "Polygon", coordinates: [clip_polygon] } }],
  });
  save(join(dir, "sources.json"), {
    osm: { extract_sha256 }, terrain: { bbox, vertical_datum: "synthetic", sha256: fileDigest(terrain) },
    point_cloud: {
      folder: "survey", area_bbox: bbox, ept_url, bytes, nodes: 1, points: count,
      manifest_sha256: fileDigest(manifest),
      datum: { horizontal: "WGS 84", vertical: "synthetic", max_shift_m: 0 },
    },
  });
  return file;
}

refuseUnlessLocked();
using scratch = mkdtempDisposableSync(join(tmpdir(), "test-walls-"));
const place = surveyedPlace(join(scratch.path, "place"));
const out = join(scratch.path, "out");
const work = join(scratch.path, "work");
mkdirSync(work);
process.env.WK_SCRATCH = work;
process.env.WK_CACHE_ROOT = work;
delete process.env.WK_CACHE_REMOTE;
// A default Python environment must not leave bytecode in the data bundle.
delete process.env.PYTHONDONTWRITEBYTECODE;
let emitted = 0;
const pavement = new Map();
function roads(stage) {
  return stage.parts.filter(p => p.node === "ground" && !p.skirt && stage.palette[p.feature][0] === "road:vehicle")
    .map(p => [p.positions, p.indices]);
}
const result = await buildWorld([place, out, "--grade", "--start=" + START_CELL], {
  finish(_site, _world, scene) {
    let compared = 0;
    for (const [id, after] of pavement) {
      const input = readFileSync(join(scene, id + ".zst"));
      const before = roads(deserialize(zstdDecompressSync(input)).stage);
      assert.deepEqual(after, before, "Pavement changed in " + id);
      compared += before.length;
    }
    assert.ok(compared);
  },
  tile({ L, x, y }, stage, barriers) {
    if (L >= 16) pavement.set([L, x, y].join("-"), roads(stage));
    if (L !== 18) return;
    assert.ok(!barriers.some(b => b.source_key === "w402"));
    emitted += stage.palette.filter(([k]) => k === "fit/w402" || k === "same/w402").length;
  },
});
assert.deepEqual(result.failures, []);
assert.deepEqual(readdirSync(work), ["solutions"]);
const report = read(join(out, "walls.json"));
assert.deepEqual([report.ways, report.structures, report.placed], [1, 2, 1]);
assert.equal(report.coverage.w402.surveyRuns, 2);
assert.deepEqual(Object.keys(report.coverage), ["w402"]);
assert.ok(Math.abs(report.coverage.w402.plan - 539) < 0.1); // 2 × (300 − 22 − 8.5)
assert.ok(emitted && report.coverage.w402.sections > 0);
assert.ok(report.checked_tiles && report.surface.changed > 0);
assert.ok(report.surface.gradePinned > 0);
const parts = report.coverage.w402.purposes;
assert.equal(parts.length, 2);
for (const part of parts) {
  assert.equal(part.purpose, "unknown");
  assert.match(part.span, /^[0-9a-f]{64}$/u);
  assert.match(part.height, /Mapped dimension/);
}
assert.ok(Math.abs(parts[0].length_m + parts[1].length_m - report.coverage.w402.inPlace) < 1e-6);
assert.equal(report.purposes.unknown, 2);
assert.deepEqual(read(join(out, "fit.json")).gate.faults, []);
assert.ok(read(join(out, "tiles/tileset.json")).root);
// The same inputs in a fresh build use the same numerical solutions.
// Every tile is still drawn, placed, read back and checked afresh.
const again = join(scratch.path, "again");
const logs = [], log = console.log;
console.log = (...args) => logs.push(args.join(" "));
try {
  const replay = await buildWorld([place, again, "--grade", "--start=" + START_CELL]);
  assert.deepEqual(replay.failures, result.failures);
} finally {
  console.log = log;
}
for (const stage of ["roads", "field", "walls"]) assert.ok(logs.some(line => line.startsWith("Reused " + stage)), stage);
const hashes = root => readdirSync(root, { recursive: true, withFileTypes: true })
  .filter(f => f.isFile()).map(f => [join(f.parentPath, f.name).slice(root.length), fileDigest(join(f.parentPath, f.name))]).sort();
assert.deepEqual(hashes(join(again, "tiles")), hashes(join(out, "tiles")));
for (const file of ["walls.json", "world.json"])
  assert.deepEqual(read(join(again, file)), read(join(out, file)));
// Reviewed and stale labels alter only the report, even on a cache hit.
const world = join(scratch.path, "world"), labeled = join(scratch.path, "labeled");
mkdirSync(world);
  mkdirSync(join(world, "selections", read(place).id),{recursive:true});
save(join(world, "selections", read(place).id, "frame.json"), {
  format: "world-harness/world-frame", version: 1, place: read(place).id, origin: read(place).origin,
});
const decision = {
  way: "w402", purpose: "screen", model: "test/model", confidence: "high", best_view: "N",
  observation: "The wall hides bins.", limitation: "Only one side is visible.", request_sha256: "a".repeat(64),
};
save(join(world, "wall-purposes.json"), {
  format: "world-harness/wall-purposes", version: 3,
  decisions: [parts[0].evidence, {...parts[0].evidence,signature:"b".repeat(64)}]
    .map(evidence => ({ ...decision, evidence, span:spanId(decision.way,evidence) })),
});
const reviewed = await buildWorld([place, labeled, "--grade", "--start=" + START_CELL, "--world=" + world]);
assert.deepEqual(reviewed.failures, []);
const labels = read(join(labeled, "walls.json"));
assert.deepEqual(labels.coverage.w402.purposes.map(p => p.purpose), ["screen", "unknown"]);
assert.equal(labels.purposes.stale[0].way, "w402");
assert.deepEqual(hashes(join(labeled, "tiles")), hashes(join(out, "tiles")));
const node = join(scratch.path, "place/survey/ept-data/0-0-0-0.laz");
const damaged = readFileSync(node);
damaged[damaged.length - 3] ^= 1;
writeFileSync(node, damaged);
await assert.rejects(() => buildWorld([place, again, "--grade", "--start=" + START_CELL]), /Wall survey or fit failed|Changed survey bytes/);
console.log("Verified a repeated surveyed build and refusal of changed point data", { emitted, verdict: result.failures });
