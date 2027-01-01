import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { cellBounds, cellOf, lineLat } from "../pipeline/lib/quad-grid.mjs";
import { readOsmFeatures } from "../pipeline/lib/osm.mjs";
import { loadPlace, placeClip, validatePlace } from "../pipeline/lib/place.mjs";
import { placeBuildings } from "../pipeline/lib/derive-heights.mjs";
import { levelsOutlineShiftM, surveyMarginM } from "../pipeline/lib/survey-gaps.mjs";
import { readTerrainGrid } from "../pipeline/lib/terrain-raster.mjs";
import { NO_DATA, joinPieces, writeGeoTiff } from "../tools/lib/terrain-pieces.mjs";
import { createProjection } from "../pipeline/lib/projection.mjs";
import { catalogFromFeatures, mergeCatalog } from "../tools/lib/catalog.mjs";
import { checkTerrainImage, dryRunIo, exportTiffBound, fetchPlace, fetchTerrain } from "../tools/lib/fetch-flow.mjs";
import { fetchCommand } from "../tools/lib/fetch-command.mjs";
import { eptBoxOf, planEptNodes, pointCloudArea } from "../tools/lib/point-cloud-fetch.mjs";
import {
  MAX_EXPORT_PIXELS,
  MAX_IMAGE_PX,
  checkGeofabrikRegion,
  recordedSnapshot,
  lockedTerrainUrl,
  ONE_THIRD_ARC_SECOND_DEG,
  osmPlan,
  skeletonPlace,
  snapToCells,
  surveyQuery,
  surveyRasters,
  terrainAreaText,
  requestPieces,
  terrainPieces,
  terrainRequest,
} from "../tools/lib/fetch-plan.mjs";
import { fakeMeta } from "./fetch-fakes.mjs";
import { eptSourcesOf } from "./fixtures/point-cloud.mjs";
import { PLACE_PATH } from "./fixtures/synthetic/place.mjs";
import { drawn, syntheticPlace, temporaryDir } from "./helpers.mjs";

const place = loadPlace(PLACE_PATH);
const projection = createProjection(place.origin);

test("the terrain request covers every chunk the clip polygon touches, the outline's cells whole and every building drawn whole, with the survey margin, in whole pixels", () => {
  const buildings = drawn(place);
  assert.ok(buildings.length > 0);
  const request = terrainRequest(place, buildings);
  const pixelM = place.terrain_grid_m / 2;
  const marginM = surveyMarginM({ gridM: place.terrain_grid_m, outlineShiftM: levelsOutlineShiftM(place.far_levels) });
  assert.ok(Math.abs(request.margin_m - (marginM + pixelM)) < 0.01);
  const [west, south, east, north] = request.bbox;
  assert.ok(Math.abs((east - west) / request.pixel_deg - request.width) < 1e-3);
  assert.ok(Math.abs((north - south) / request.pixel_deg - request.height) < 1e-3);
  // The synthetic clip polygon spans both sides of x = 0 and z = 0.
  assert.deepEqual(request.chunks, [{ x: -1, z: -1 }, { x: -1, z: 0 }, { x: 0, z: -1 }, { x: 0, z: 0 }]);
  // Every grid vertex a reader takes (each touched chunk's square and two
  // grid steps round it; every cell round the outline and the survey
  // margin round it; every building's outline and the margin round it)
  // lies at least one pixel inside the requested bbox, so its four pixel
  // centres exist.
  const g = place.terrain_grid_m;
  const inside = ([x, y], what) => {
    const [lon, lat] = projection.toLonLat([x, y]);
    const inset = Math.min(lon - west, east - lon, lat - south, north - lat);
    assert.ok(inset >= request.pixel_deg * 0.999, `${what} at ${x}, ${y} is only ${inset / request.pixel_deg} px inside`);
  };
  const cells = place.chunk_size_m / g;
  let checked = 0;
  for (const chunk of request.chunks) {
    for (let i = chunk.x * cells - 2; i <= (chunk.x + 1) * cells + 2; i += 1) {
      for (let j = -(chunk.z + 1) * cells - 2; j <= -chunk.z * cells + 2; j += 1) {
        inside([i * g, j * g], "chunk vertex");
        checked += 1;
      }
    }
  }
  assert.ok(checked > 1000);
  // The cells: the codes of the outline's corners' cells span them.
  const lonLat = place.clip_polygon;
  const bounds = [cellBounds(cellOf(Math.min(...lonLat.map((p) => p[1])), Math.min(...lonLat.map((p) => p[0])))), cellBounds(cellOf(Math.max(...lonLat.map((p) => p[1])), Math.max(...lonLat.map((p) => p[0]))))];
  const [x0, y0] = projection.toPlan([bounds[0].west, bounds[0].south]);
  const [x1, y1] = projection.toPlan([bounds[1].east, bounds[1].north]);
  for (const x of [x0 - marginM, x1 + marginM]) for (const y of [y0 - marginM, y1 + marginM]) inside([x, y], "the cells' margin");
  for (const b of buildings) for (const [x, y] of b.footprint.flat(2)) for (const dx of [-marginM, marginM]) for (const dy of [-marginM, marginM]) inside([x + dx, y + dy], `building ${b.key}`);
  for (const parameter of ["bboxSR=4326", "imageSR=4326", "format=tiff", "pixelType=F32", "compression=None", "f=image", `size=${request.width},${request.height}`]) {
    assert.ok(request.url.includes(`&${parameter}`) || request.url.includes(`?${parameter}`), parameter);
  }
  assert.ok(request.url.startsWith("https://elevation.nationalmap.gov/arcgis/rest/services/3DEPElevation/ImageServer/exportImage?bbox="));
  assert.throws(() => terrainRequest(place), /the place's buildings are required/u);
});

// A building drawn whole runs past every chunk and cell of the place (its
// centroid in the place, its outline far beyond): the roof step and the
// build read its ground along its whole outline, so the terrain holds it.
test("a building that runs past the place's chunks and cells gets its terrain", () => {
  const buildings = drawn(place);
  const plain = terrainRequest(place, buildings);
  const [, , plainEast] = plain.bbox;
  const [farEast] = projection.toLonLat([600, 0]);
  assert.ok(farEast > plainEast, "the long building reaches past the request without it");
  const long = { key: "w-long", tags: { building: "yes" }, footprint: [[[[-20, -5], [600, -5], [600, 5], [-20, 5]]]] };
  const request = terrainRequest(place, [...buildings, long]);
  const [west, south, east, north] = request.bbox;
  const reach = request.margin_m - place.terrain_grid_m / 2; // the survey margin, less the one pixel
  for (const [x, y] of long.footprint.flat(2)) {
    for (const [dx, dy] of [[-reach, -reach], [reach, reach]]) {
      const [lon, lat] = projection.toLonLat([x + dx, y + dy]);
      assert.ok(lon > west && lon < east && lat > south && lat < north, `the long building's ${x}, ${y} and the margin round it lie inside`);
    }
  }
  assert.deepEqual(request.parts.buildings, [...plain.parts.buildings.slice(0, 2), 600, plain.parts.buildings[3]]);
});

// A sea cell needs no terrain (docs/PLACE.md, sea_area: its water is the
// water level, its survey never read for it): a sea area kilometres out
// over the water adds nothing to the terrain request.
test("a sea area adds nothing to the terrain request", () => {
  const buildings = drawn(place);
  const plain = terrainRequest(place, buildings);
  const { lon, lat } = place.origin;
  const sea = { ...place, water_level_m: 0, sea_area: [[lon - 0.05, lat - 0.05], [lon + 0.05, lat - 0.05], [lon + 0.05, lat + 0.05], [lon - 0.05, lat + 0.05]] };
  validatePlace(sea, { files: false });
  assert.deepEqual(terrainRequest(sea, buildings), plain);
});

test("pixels are half a grid step, never coarser than 1/3 arc-second; a request larger than the service takes either way is planned in pieces", () => {
  assert.ok(Math.abs(terrainRequest({ ...place, terrain_grid_m: 50 }, drawn(place)).pixel_deg - ONE_THIRD_ARC_SECOND_DEG) < 1e-15);
  const wide = { ...place, clip_polygon: [[-30.2, 39.9], [-29.8, 39.9], [-29.8, 40.1], [-30.2, 40.1]] };
  // Wider and taller than one request takes: planned in pieces, not refused.
  const wideRequest = terrainRequest(wide, drawn(wide));
  assert.ok(wideRequest.width > MAX_IMAGE_PX && wideRequest.height > MAX_IMAGE_PX && new Set(wideRequest.pieces.map((p) => p.col)).size > 1);
});

test("the OSM plan reads a region file's snapshot time and cuts the clip polygon with osmium", () => {
  const plan = osmPlan("cache/geofabrik/example-region-261117.osm.pbf", "places/x/data/x.osm.pbf", { clipPath: "places/x/data/clip.geojson" });
  assert.deepEqual(plan.timestamp_command, ["osmium", "fileinfo", "--get=header.option.osmosis_replication_timestamp", "cache/geofabrik/example-region-261117.osm.pbf"]);
  assert.deepEqual(plan.extract_command, [
    "osmium", "extract", "--polygon", "places/x/data/clip.geojson", "--strategy", "smart", "--set-bounds", "--overwrite",
    "--output", "places/x/data/x.osm.pbf", "cache/geofabrik/example-region-261117.osm.pbf",
  ]);
});

test("a skeleton place is valid, centred on its clip polygon", () => {
  const box = [[-30.0225, 40.412], [-30.021, 40.412], [-30.021, 40.4132], [-30.0225, 40.4132]];
  const skeleton = skeletonPlace("test-hill", "Test hill", box, { waterLevel: "none" });
  validatePlace(skeleton, { files: false });
  // Its water level is the one it was given, a number or "none"; none given is refused (no default).
  assert.equal(skeleton.water_level_m, "none");
  assert.equal(skeletonPlace("test-hill", "Test hill", box, { waterLevel: -1.07 }).water_level_m, -1.07);
  assert.throws(() => skeletonPlace("test-hill", "Test hill", box), /a new place states its water level: --water-level <metres> or --water-level none/u);
  assert.deepEqual(skeleton.origin, { lon: -30.02175, lat: 40.4126 });
  assert.equal(skeleton.osm, "data/test-hill.osm.pbf");
  assert.equal(skeleton.spawn, undefined, "no spawn: the car starts in a cell the build is given (--start)");
});

const generateCatalog = (place) => catalogFromFeatures(place, readOsmFeatures(place.osm, createProjection(place.origin)));

test("the skeleton catalog lists every building of the place, with name and address from tags", () => {
  const { catalog, skipped } = generateCatalog(place);
  assert.deepEqual(skipped, []);
  assert.equal(catalog.place_id, "synthetic");
  // w107 lies outside the clip polygon; w104 and w105 are the courtyard's untagged rings.
  assert.deepEqual(catalog.units.map((unit) => unit.anchor_osm_key), ["w101", "w102", "w103", "w106", "w108", "w109", "w110", "w111", "w112", "r301"]);
  const house = catalog.units[0];
  assert.deepEqual(house, {
    unit_id: "b-w101", anchor_osm_key: "w101", name: null, address: "12 Synthetic Street",
    references: {}, zoom_level: 1, acceptance_records: [],
  });
  assert.equal(catalog.units[2].name, "Corner Hall");
});

test("a building with an unreadable footprint is skipped, not fatal to the catalog", () => {
  const good = { source_key: "w1", tags: { building: "yes" }, point: null, line: null, area: [[[[0, 0], [10, 0], [10, 10], [0, 10]]]] };
  const flat = { source_key: "w2", tags: { building: "yes" }, point: null, line: null, area: [[[[0, 0], [5, 0], [10, 0]]]] };
  const { catalog, skipped } = catalogFromFeatures(place, [good, flat]);
  assert.deepEqual(catalog.units.map((unit) => unit.anchor_osm_key), ["w1"]);
  assert.deepEqual(skipped.map((entry) => entry.source_key), ["w2"]);
});

test("regenerating the catalog adds new buildings and never changes or drops existing units", () => {
  const generated = generateCatalog(place).catalog;
  const accepted = { ...generated.units[0], zoom_level: 2, acceptance_records: [{ review_id: "r1", status: "accepted" }] };
  const gone = { ...generated.units[0], unit_id: "b-w999", anchor_osm_key: "w999" };
  const existing = { place_id: "synthetic", units: [accepted, gone] };
  const { catalog, added, missing } = mergeCatalog(existing, generated);
  assert.deepEqual(catalog.units.find((unit) => unit.unit_id === "b-w101"), accepted);
  assert.ok(catalog.units.some((unit) => unit.unit_id === "b-w999"));
  assert.equal(added.length, generated.units.length - 1);
  assert.deepEqual(missing, ["b-w999"]);
  // b-w101 re-anchored to w102 while w101 is still a building: a new b-w101
  // would collide with the existing unit.
  const reanchored = { place_id: "synthetic", units: [{ ...generated.units[0], anchor_osm_key: "w102" }] };
  assert.throws(() => mergeCatalog(reanchored, generated), /unit_id collision: b-w101 \(new building w101; existing unit anchored to w102\)/u);
});

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, "..");
const INDEX_PATH = join(HERE, "fixtures", "geofabrik-index.json");
const INDEX = JSON.parse(readFileSync(INDEX_PATH, "utf8"));
const REGION = "mid-atlantic-test";
const quiet = () => {};
const fromRoot = (path) => relative(ROOT, path);

// A place folder (the synthetic place's recipe) whose sources.json records
// a map snapshot, and a cache holding that dated file: the synthetic map as
// a .pbf with the recorded replication timestamp. `cached: false` leaves
// the cache empty; `record` overrides the recorded osm fields.
const SNAPSHOT = { file: "mid-atlantic-test-261117.osm.pbf", replication_timestamp: "2026-11-17T21:24:30Z" };
function snapshotPlace({ cached = true, record = {}, source = join(dirname(PLACE_PATH), "place.osm") } = {}) {
  const dir = temporaryDir();
  const placePath = join(dir, "place", "place.json");
  mkdirSync(dirname(placePath), { recursive: true });
  const cacheDir = join(dir, "cache");
  mkdirSync(cacheDir);
  const pbf = join(dir, SNAPSHOT.file);
  assert.equal(spawnSync("osmium", ["cat", source, "-o", pbf, "--overwrite", `--output-header=osmosis_replication_timestamp=${SNAPSHOT.replication_timestamp}`]).status, 0);
  const md5 = createHash("md5").update(readFileSync(pbf)).digest("hex");
  if (cached) copyFileSync(pbf, join(cacheDir, SNAPSHOT.file));
  writeFileSync(join(dirname(placePath), "sources.json"), JSON.stringify({ osm: { provider: "geofabrik", resolved_url: `https://download.geofabrik.de/test-ocean/${SNAPSHOT.file}`, md5, replication_timestamp: SNAPSHOT.replication_timestamp, ...record } }));
  return { dir, placePath, placeDir: dirname(placePath), cacheDir, md5, pbf };
}

test("the dry run runs the whole fetch sequence, reading but writing and downloading nothing, and totals what it would download", async () => {
  const at = snapshotPlace();
  const io = dryRunIo({ root: ROOT, meta: fakeMeta({ index: INDEX }), log: quiet });
  await fetchPlace({ root: ROOT, place, placePath: at.placePath, newPlace: null, region: REGION, cacheDir: at.cacheDir }, io);
  const steps = io.calls.map((call) => `${call.step} ${call.path ?? call.url ?? call.command ?? call.text}`);
  const region = fromRoot(join(at.cacheDir, SNAPSHOT.file));
  const where = (path) => fromRoot(join(at.placeDir, path));
  const scratch = steps.find((step) => step.startsWith("inspect osmium extract")).split(" --output ")[1].split(" ")[0];
  const scratchDir = join(at.cacheDir, `dry-run-${process.pid}`);
  assert.equal(scratch, join(scratchDir, "extract.osm.pbf"), "the extract is cut in the named scratch folder beside the cache");
  assert.deepEqual(steps, [
    `note map snapshot: the recorded ${SNAPSHOT.file} (MD5 ${at.md5}, ${SNAPSHOT.replication_timestamp})`,
    "get https://download.geofabrik.de/index-v1.json",
    "note region check: the clip polygon lies inside Hand-made test region around lon -30, lat 40",
    `note ${SNAPSHOT.file}: already in the cache with MD5 ${at.md5} (downloaded ${statSync(join(at.cacheDir, SNAPSHOT.file)).mtime.toISOString()}), not downloaded again`,
    `write ${where("data/clip.part.geojson")}`,
    `run osmium extract --polygon ${where("data/clip.part.geojson")} --strategy smart --set-bounds --overwrite --output tests/fixtures/synthetic/place.part.osm ${region}`,
    `inspect osmium fileinfo --get=header.option.osmosis_replication_timestamp ${region}`,
    `note the dry run's scratch: ${scratchDir} (the place's extract is cut there to be read; removed at the end)`,
    `inspect osmium extract --polygon ${join(scratchDir, "clip.geojson")} --strategy smart --set-bounds --overwrite --output ${join(scratchDir, "extract.osm.pbf")} ${region}`,
    "note content check: the extract (cut in the dry run's scratch) has buildings or highways",
    // The record again, now naming the extract it was cut into by SHA-256.
    `write ${where("data/clip.part.geojson")}`,
    `note ${terrainAreaText(terrainRequest(place, drawn(place)), drawn(place).length)}`,
    // The survey lock: its rasters, and the vertical datum the record states.
    `get ${surveyQuery(place.terrain_survey, terrainRequest(place, drawn(place)).bbox)}`,
    "note survey lock: 2 rasters of XX_Example_B23, heights on NAVD88",
    "download tests/fixtures/synthetic/terrain.part.tif",
    // Every step passed: the staged files replace the old ones (the extract's
    // clip polygon with the extract), then the record.
    `rename ${where("data/clip.geojson")}`,
    "rename tests/fixtures/synthetic/place.osm",
    "rename tests/fixtures/synthetic/terrain.tif",
    `write ${where("sources.json")}`,
    `write ${where("ATTRIBUTION.md")}`,
    `write ${where("catalog.json")}`,
  ]);
  assert.ok(!existsSync(scratchDir), "the dry run's scratch is removed");
  assert.deepEqual(readdirSync(at.cacheDir), [SNAPSHOT.file], "nothing else left in the cache");
  assert.equal(io.calls.find((call) => call.path === "tests/fixtures/synthetic/terrain.part.tif").url, lockedTerrainUrl(terrainRequest(place, drawn(place)), [90377, 90412]));
  assert.ok(!existsSync(join(dirname(PLACE_PATH), "data")) && !existsSync(join(at.placeDir, "data")) && !existsSync(join(dirname(PLACE_PATH), "sources.json")));
  // The total: the terrain's export at most (the region file is in the cache; the fake answers read nothing).
  const terrain = terrainRequest(place, drawn(place));
  assert.deepEqual(io.plan(), { bytes: exportTiffBound(terrain.width, terrain.height), downloads: exportTiffBound(terrain.width, terrain.height), read: 0, bound: true, files: 1 });
  assert.match(JSON.parse(io.calls.filter((call) => call.path === where("data/clip.part.geojson")).at(-1).text).extract_sha256, /^[0-9a-f]{64}$/u);
  // The record names the dated file under <cache> and no machine's folders.
  const sources = JSON.parse(io.calls.find((call) => call.path === where("sources.json")).text);
  assert.equal(sources.osm.extract_command, `osmium extract --polygon data/clip.geojson --strategy smart --set-bounds --overwrite --output ${relative(at.placeDir, place.osm)} <cache>/${SNAPSHOT.file}`);
  assert.deepEqual([sources.osm.url, sources.osm.resolved_url, sources.osm.md5, sources.osm.replication_timestamp], ["https://download.geofabrik.de/test-ocean/mid-atlantic-test-latest.osm.pbf", `https://download.geofabrik.de/test-ocean/${SNAPSHOT.file}`, at.md5, SNAPSHOT.replication_timestamp]);
  assert.ok(!JSON.stringify(sources).includes(at.dir), "sources.json names no folder of this machine");
  // The cached file's own time, not this run's.
  assert.deepEqual([sources.osm.from_cache, sources.osm.downloaded_at], [true, statSync(join(at.cacheDir, SNAPSHOT.file)).mtime.toISOString()]);
  assert.equal(sources.point_cloud, undefined, "no point cloud unless asked for");
});

test("a place stating a structure inventory: refused without a pin unless asked; the dry run plans it and records it in sources.json and ATTRIBUTION.md", async () => {
  const at = snapshotPlace();
  const url = "https://www.fhwa.dot.gov/bridge/nbi/2099/delimited/XX99.txt";
  const stating = { ...place, structure_inventory: { reader: "fhwa-nbi-delimited", url, file: join(at.placeDir, "data", "XX99.txt") } };
  const meta = () => fakeMeta({ index: INDEX, heads: { [url]: { bytes: 4321, etag: null, last_modified: "Thu, 01 Jan 2099 00:00:00 GMT" } } });
  const run = (io, latestInventory) => fetchPlace({ root: ROOT, place: stating, placePath: at.placePath, newPlace: null, region: REGION, cacheDir: at.cacheDir, latestInventory }, io);
  // Refused at the start, before the map's index, region file or terrain is asked for.
  const early = dryRunIo({ root: ROOT, meta: meta(), log: quiet });
  await assert.rejects(run(early, false), /pins no structure_inventory.*--latest-inventory/u);
  assert.deepEqual(early.calls.filter((call) => ["get", "head", "download"].includes(call.step)), []);
  await assert.rejects(fetchPlace({ root: ROOT, place, placePath: at.placePath, newPlace: null, region: REGION, cacheDir: at.cacheDir, latestInventory: true }, dryRunIo({ root: ROOT, meta: meta(), log: quiet })), /--latest-inventory: the place states no structure_inventory/u);
  const io = dryRunIo({ root: ROOT, meta: meta(), log: quiet });
  await run(io, true);
  const where = (path) => fromRoot(join(at.placeDir, path));
  const steps = io.calls.map((call) => `${call.step} ${call.path ?? call.url ?? call.command ?? call.text}`);
  assert.ok(steps.indexOf(`head ${url}`) > steps.indexOf("download tests/fixtures/synthetic/terrain.part.tif") && steps.includes(`download ${where("data/XX99.part.txt")}`) && steps.includes(`rename ${where("data/XX99.txt")}`), steps.join("\n"));
  assert.equal(io.plan().downloads, exportTiffBound(terrainRequest(place, drawn(place)).width, terrainRequest(place, drawn(place)).height) + 4321);
  const sources = JSON.parse(io.calls.find((call) => call.path === where("sources.json")).text);
  assert.deepEqual([sources.structure_inventory.url, sources.structure_inventory.file, sources.structure_inventory.bytes, sources.structure_inventory.sha256, sources.structure_inventory.last_modified], [url, "data/XX99.txt", 4321, null, "Thu, 01 Jan 2099 00:00:00 GMT"]);
  assert.match(io.calls.find((call) => call.path === where("ATTRIBUTION.md")).text, /## Inventory of structures\n\nFederal Highway Administration/u);
});

// A dry run used to compare a stand-in MD5 with itself and call any file
// in the cache "already in the cache with Geofabrik's MD5". Now it reads
// the cached file's own MD5: a file that is not the recorded snapshot is
// not taken, and what the dry run cannot learn leaves it without a total.
// A dry run killed while it works leaves its scratch folder in the cache;
// the next dry run removes it (its process no longer runs) and says so. A
// scratch folder whose process runs is left alone.
test("a killed dry run's scratch is removed by the next dry run, saying so; a running one's is left", async () => {
  const at = snapshotPlace();
  writeFileSync(at.placePath, JSON.stringify({ ...JSON.parse(readFileSync(PLACE_PATH, "utf8")), osm: join(dirname(PLACE_PATH), "place.osm"), terrain: join(at.dir, "terrain.tif") }));
  const child = spawn(process.execPath, [join(HERE, "fixtures", "dry-run-held.mjs"), ROOT, at.placePath, at.cacheDir, INDEX_PATH], { stdio: ["ignore", "pipe", "inherit"] });
  await new Promise((done, fail) => {
    child.stdout.on("data", (chunk) => { if (String(chunk).includes("held")) done(); });
    child.on("exit", (code) => fail(new Error(`the held dry run ended before it was held (${code})`)));
  });
  const left = join(at.cacheDir, `dry-run-${child.pid}`);
  assert.ok(existsSync(join(left, "extract.osm.pbf")), "its scratch, with the extract, is there while it runs");
  const ended = new Promise((done) => child.on("exit", done));
  process.kill(child.pid, "SIGKILL");
  await ended;
  assert.ok(existsSync(left), "a killed dry run leaves its scratch");
  // A scratch folder of a process that runs (this test's parent) is not touched.
  const live = join(at.cacheDir, `dry-run-${process.ppid}`);
  mkdirSync(live);
  const io = dryRunIo({ root: ROOT, meta: fakeMeta({ index: INDEX }), log: quiet });
  await fetchPlace({ root: ROOT, place, placePath: at.placePath, newPlace: null, region: REGION, cacheDir: at.cacheDir }, io);
  assert.ok(!existsSync(left), "the next dry run removed it");
  assert.ok(io.calls.some((call) => call.text === `removed ${left}: a dry run's scratch whose process (${child.pid}) no longer runs`));
  assert.ok(existsSync(live), "a running process's scratch is left");
  assert.deepEqual(readdirSync(at.cacheDir).sort(), [`dry-run-${process.ppid}`, SNAPSHOT.file].sort());
});

test("an uncached dry run labels provisional terrain and gives the same dry command for after caching", async () => {
  const at = snapshotPlace({ cached: false });
  writeFileSync(at.placePath, readFileSync(PLACE_PATH));
  const cache = join(at.dir, "a builder's cache");
  const dated = `https://download.geofabrik.de/test-ocean/${SNAPSHOT.file}`;
  const network = () => fakeMeta({ index: INDEX, answers: { [`${dated}.md5`]: at.md5 }, heads: { [dated]: { bytes: 1441 } } });
  const args = [at.placePath, "--geofabrik", REGION, "--cache", cache, "--ept", "https://example.invalid/ept.json", "--dry-run"];
  const lines = [];
  await assert.rejects(fetchCommand(args, { root: ROOT, network, log: line => lines.push(line) }), error => {
    assert.match(error.message, /no byte total/);
    assert.ok(error.message.includes(join(cache, SNAPSHOT.file)));
    assert.match(error.message, /final terrain extent.*lidar.*bytes/);
    const repeat = error.message.split("\n").at(-1);
    assert.match(repeat, /^node tools\/fetch_place\.mjs /);
    const words = spawnSync("sh", ["-c", `printf '%s\\n' ${repeat}`], { encoding: "utf8" });
    assert.deepEqual(words.stdout.trim().split("\n"), ["node", "tools/fetch_place.mjs", ...args]);
    return true;
  });
  assert.ok(lines.some(line => line.includes("provisional terrain") && !line.includes("0 buildings")));
  assert.ok(!existsSync(cache));
});

// A dry run never makes a missing cache folder (its scratch is made only
// when the region file is in hand, so in an existing cache).
test("a dry run with no cache folder leaves none behind", async () => {
  const at = snapshotPlace({ cached: false });
  const cacheDir = join(at.dir, "no-cache-yet");
  const dated = `https://download.geofabrik.de/test-ocean/${SNAPSHOT.file}`;
  const io = dryRunIo({ root: ROOT, meta: fakeMeta({ index: INDEX, answers: { [`${dated}.md5`]: `${at.md5}  x\n` }, heads: { [dated]: { bytes: 1441, etag: null } } }), log: quiet });
  await fetchPlace({ root: ROOT, place, placePath: at.placePath, newPlace: null, region: REGION, cacheDir }, io);
  // The region file not in hand: no extract, so the terrain's buildings are not known.
  assert.deepEqual(io.plan().unplanned, [`The map extract determines the final terrain extent. Cache ${join(cacheDir, SNAPSHOT.file)} first.`]);
  assert.ok(!existsSync(cacheDir), "no cache folder made");
});

test("the dry run never calls a cached file the recorded snapshot unless its own MD5 is, and says when it has no total", async () => {
  const at = snapshotPlace({ cached: false });
  writeFileSync(join(at.cacheDir, SNAPSHOT.file), "a stand-in region file");
  const io = dryRunIo({ root: ROOT, meta: fakeMeta({ index: INDEX }), log: quiet });
  await fetchPlace({ root: ROOT, place, placePath: at.placePath, newPlace: null, region: REGION, cacheDir: at.cacheDir }, io);
  assert.ok(!io.calls.some((call) => call.text?.includes("already in the cache")), "a file with another MD5 is not the snapshot");
  // The .md5 beside the dated file was not given: no total, and it says why.
  const plan = io.plan();
  assert.equal(plan.bytes, null);
  const buildingsUnknown = `The map extract determines the final terrain extent. Cache ${join(at.cacheDir, SNAPSHOT.file)} first.`;
  assert.deepEqual(plan.unplanned, [`the .md5 of the recorded ${SNAPSHOT.file} was not read`, buildingsUnknown]);
  // With its .md5 and size known: the dated file beside "-latest" is planned, and counted;
  // the terrain is planned over the cells alone, and the run has no total (its buildings unknown).
  const dated = `https://download.geofabrik.de/test-ocean/${SNAPSHOT.file}`;
  const size = statSync(at.pbf).size;
  const known = dryRunIo({ root: ROOT, meta: fakeMeta({ index: INDEX, answers: { [`${dated}.md5`]: `${at.md5}  ${SNAPSHOT.file}\n` }, heads: { [dated]: { bytes: size, etag: null } } }), log: quiet });
  await fetchPlace({ root: ROOT, place, placePath: at.placePath, newPlace: null, region: REGION, cacheDir: at.cacheDir }, known);
  const bound = exportTiffBound(terrainRequest(place, []).width, terrainRequest(place, []).height);
  assert.deepEqual(known.calls.filter((call) => call.step === "download").map((call) => [call.url, call.bytes]), [[dated, size], [lockedTerrainUrl(terrainRequest(place, []), [90377, 90412]), bound]]);
  assert.deepEqual(known.plan(), { bytes: null, files: 2, unsized: [], unplanned: [buildingsUnknown] });
});

test("a place recording no map snapshot is refused unless the newest is asked for; with it, a dry run that cannot ask where \"-latest\" leads has no total", async () => {
  const io = dryRunIo({ root: ROOT, meta: fakeMeta({ index: INDEX }), log: quiet });
  await assert.rejects(fetchPlace({ root: ROOT, place, placePath: PLACE_PATH, newPlace: null, region: REGION }, io), /records no map snapshot .*--latest-snapshot/u);
  assert.deepEqual(io.calls, [], "refused before anything is asked");
  const latest = dryRunIo({ root: ROOT, meta: fakeMeta({ index: INDEX }), log: quiet });
  await fetchPlace({ root: ROOT, place, placePath: PLACE_PATH, newPlace: null, region: REGION, latestSnapshot: true }, latest);
  assert.ok(latest.calls.some((call) => call.text === "map snapshot: Geofabrik's newest, as asked (--latest-snapshot)"));
  assert.equal(latest.plan().bytes, null);
  assert.match(latest.plan().unplanned[0], /where Geofabrik's "-latest" file leads today was not asked/u);
  // A record naming a snapshot only in part is refused, not guessed round.
  const partial = snapshotPlace({ record: { md5: undefined } });
  await assert.rejects(fetchPlace({ root: ROOT, place, placePath: partial.placePath, newPlace: null, region: REGION, cacheDir: partial.cacheDir }, dryRunIo({ root: ROOT, meta: fakeMeta({ index: INDEX }), log: quiet })), /without md5/u);
  // A snapshot whose MD5 matches and timestamp does not is refused.
  const other = snapshotPlace({ record: { replication_timestamp: "2026-11-18T00:00:00Z" } });
  await assert.rejects(fetchPlace({ root: ROOT, place, placePath: other.placePath, newPlace: null, region: REGION, cacheDir: other.cacheDir }, dryRunIo({ root: ROOT, meta: fakeMeta({ index: INDEX }), log: quiet })), /replication timestamp is 2026-11-17T21:24:30Z, the place records 2026-11-18T00:00:00Z/u);
});

test("the fetch stops on a region that does not contain the place, or an extract without buildings or highways", async () => {
  const at = snapshotPlace();
  const far = dryRunIo({ root: ROOT, meta: fakeMeta({ index: INDEX }), log: quiet });
  await assert.rejects(
    fetchPlace({ root: ROOT, place, placePath: at.placePath, newPlace: null, region: "far-away-test", cacheDir: at.cacheDir }, far),
    /not inside Geofabrik region "far-away-test"/u,
  );
  assert.equal(far.calls.filter((call) => call.step !== "note").length, 1, "nothing is downloaded after a failed region check");
  // A sea area reaching outside the region (east of lon -29) is refused too: the extract is cut to take it in.
  const sea = { ...place, sea_area: [[place.origin.lon, place.origin.lat], [-28.5, place.origin.lat], [-28.5, place.origin.lat + 0.01], [place.origin.lon, place.origin.lat + 0.01]] };
  await assert.rejects(
    fetchPlace({ root: ROOT, place: sea, placePath: at.placePath, newPlace: null, region: REGION, cacheDir: at.cacheDir }, dryRunIo({ root: ROOT, meta: fakeMeta({ index: INDEX }), log: quiet })),
    /not inside Geofabrik region "mid-atlantic-test".*2 of its points/u,
  );
  const dir = temporaryDir();
  writeFileSync(join(dir, "trees.osm"), TREES_ONLY_OSM);
  const trees = snapshotPlace({ source: join(dir, "trees.osm") });
  await assert.rejects(
    fetchPlace({ root: ROOT, place, placePath: trees.placePath, newPlace: null, region: REGION, cacheDir: trees.cacheDir }, dryRunIo({ root: ROOT, meta: fakeMeta({ index: INDEX }), log: quiet })),
    /no buildings and no highways: wrong Geofabrik region or clip polygon/u,
  );
});

test("the command line runs the dry run, and downloads only when the run says so, under a byte limit", async () => {
  const run = (...args) => spawnSync(process.execPath, [join(ROOT, "tools", "fetch_place.mjs"), ...args], { encoding: "utf8" });
  // A place recording its snapshot, the dated file in the cache: the network's answers (its one seam) here the index, 1234 bytes read.
  const at = snapshotPlace();
  writeFileSync(at.placePath, JSON.stringify({ ...JSON.parse(readFileSync(PLACE_PATH, "utf8")), osm: join(dirname(PLACE_PATH), "place.osm"), terrain: join(at.dir, "terrain.tif") }));
  const lines = [];
  await fetchCommand([at.placePath, "--geofabrik", REGION, "--cache", at.cacheDir, "--dry-run"], { root: ROOT, network: () => fakeMeta({ index: INDEX, read: 1234 }), log: (line) => lines.push(line) });
  assert.ok(lines.some((line) => line.includes(terrainRequest(place, drawn(place)).url)));
  const terrain = terrainRequest(place, drawn(place));
  const bound = exportTiffBound(terrain.width, terrain.height);
  assert.ok(bound > 4 * terrain.width * terrain.height + 65535, "the export is counted above its pixels, header included");
  assert.equal(lines.at(-1), `the dry run's total: ${bound + 1234} bytes against --max-bytes, an upper bound: ${bound} bytes in 1 downloads (a terrain export counted at most, by its pixels in whole 256-pixel tiles and 64 KiB of header) and 1234 bytes of indexes, checksums and descriptions, which a download reads and counts again`);
  assert.ok(!existsSync(join(at.cacheDir, `dry-run-${process.pid}`)), "its scratch is gone");
  // No switch, both switches, or a download without its limit: refused before anything runs.
  for (const args of [[], ["--dry-run", "--download", "--max-bytes", "10"], ["--download"], ["--download", "--max-bytes", "0"], ["--download", "--max-bytes", "2.5"]]) {
    const refused = run(PLACE_PATH, "--geofabrik", REGION, ...args);
    assert.equal(refused.status, 1, args.join(" "));
    assert.match(refused.stderr, /--dry-run \(nothing downloaded\) or --download|--download needs --max-bytes/u, args.join(" "));
    assert.equal(refused.stdout, "", `nothing ran for ${args.join(" ")}`);
  }
  // A byte limit on a dry run, which downloads nothing, is refused rather than ignored.
  const limited = run(PLACE_PATH, "--geofabrik", REGION, "--dry-run", "--max-bytes", "10");
  assert.equal(limited.status, 1);
  assert.match(limited.stderr, /--max-bytes limits a download; a --dry-run downloads nothing/u);
  // The network is the dry run's one source of answers: no stand-in files.
  for (const flag of ["--index-file", "--catalog-file"]) {
    const gone = run(PLACE_PATH, "--geofabrik", REGION, "--dry-run", flag, INDEX_PATH);
    assert.equal(gone.status, 1);
    assert.match(gone.stderr, new RegExp(`Unknown option '${flag}'`, "u"));
  }
  // A new place may live outside the repository and be snapped to T2 cells.
  const dir = temporaryDir();
  // A new place records no snapshot: it takes Geofabrik's newest only when the run says so.
  const newArgs = ["--new", "test-hill", "--name", "Test hill", "--clip=-30.0215,40.4121 -30.0161,40.4148", "--snap-to-cells", "--terrain-survey", SURVEY, "--place-dir", join(dir, "test-hill"), "--geofabrik", REGION, "--dry-run"];
  // A new place without its water level: refused, naming the option.
  const dry = run(...newArgs);
  assert.equal(dry.status, 1);
  assert.match(dry.stderr, /a new place states its water level: --water-level <metres> or --water-level none/u);
  for (const bad of ["None", "x", ""]) assert.match(run(...newArgs, `--water-level=${bad}`).stderr, /--water-level takes the water level in metres or none/u, bad);
  const made = run(...newArgs, "--water-level", "none");
  assert.equal(made.status, 1);
  assert.match(made.stdout, /snapped to T2 cells .* 3 × 2 cells/u);
  assert.match(made.stderr, /records no map snapshot .*--latest-snapshot/u);
  assert.ok(!existsSync(join(dir, "test-hill")), "a dry run writes no place folder");
});

test("a box is snapped outward to whole T2 cells; a side on a cell edge stays", () => {
  const snapped = snapToCells([[-30.0215, 40.4121], [-30.0161, 40.4148]]);
  const west=-30.02288818359375, south=40.41046142578125;
  const east=west+3*180/65536, north=south+2*180/65536;
  assert.deepEqual(snapped.clip_polygon, [[west,south],[east,south],[east,north],[west,north]]);
  assert.deepEqual([snapped.cells.columns,snapped.cells.rows],[3,2]);
  assert.equal(snapped.cells.south_west,cellOf(40.4121,-30.0215));
  assert.equal(snapped.cells.north_east,cellOf(40.4148,-30.0161));
  assert.equal(cellBounds(snapped.cells.south_west).west,west);
  assert.deepEqual(snapToCells(snapped.clip_polygon).clip_polygon,snapped.clip_polygon);
  assert.ok(Math.abs(snapped.height_m / 2 - 305) < 1, String(snapped.height_m));
  assert.ok(Math.abs(snapped.area_km2 - (snapped.width_m * snapped.height_m) / 1e6) < 0.001);
  // Across the line where tiles widen (quad-grid.mjs span) both sides are on lines of the wide cells.
  const line = lineLat(16, 107 * 512), deg = 180 / 65536;
  const across = snapToCells([[-30 + 1.1 * deg, line - 0.5 * deg], [-30 + 2.9 * deg, line + 0.5 * deg]]);
  const [[w, s], , [e, n]] = across.clip_polygon;
  assert.deepEqual([across.cells.columns, across.cells.rows], [Math.round((e - w) / deg), 2]);
  for (const lon of [w, e]) assert.equal((((lon + 180) / deg) % 2), 0);
  assert.deepEqual([across.cells.south_west, across.cells.north_east], [cellOf(s + deg / 2, w + deg / 2), cellOf(n - deg / 2, e - deg / 2)]);
  assert.deepEqual(snapToCells(across.clip_polygon).clip_polygon, across.clip_polygon);
  assert.throws(() => snapToCells([[-30, 40]]), /at least two/u);
  assert.throws(() => snapToCells([[-30.0225, 40.41], [-30.0225, 40.415]]), /no width or no height/u);
});

// The record a pinned fetch reads (recordedSnapshot): only in its exact
// form; anything else is refused, not guessed round.
test("a recorded snapshot is taken only in its exact form: a dated name, a lower-case MD5, a UTC time", () => {
  const good = { provider: "geofabrik", resolved_url: "https://download.geofabrik.de/test-ocean/mid-atlantic-test-261117.osm.pbf", md5: "0123456789abcdef0123456789abcdef", replication_timestamp: "2026-11-17T21:24:30Z" };
  assert.deepEqual(recordedSnapshot({ osm: good }), { file: "mid-atlantic-test-261117.osm.pbf", md5: good.md5, replication_timestamp: good.replication_timestamp });
  assert.equal(recordedSnapshot({}), null);
  const refused = [
    [{ md5: good.md5.toUpperCase() }, /osm\.md5 is not an MD5 \(32 lower-case hex digits\)/u],
    [{ md5: good.md5.slice(1) }, /osm\.md5 is not an MD5/u],
    [{ resolved_url: "https://download.geofabrik.de/test-ocean/mid-atlantic-test-latest.osm.pbf" }, /osm\.resolved_url names no dated region file .*not "-latest"/u],
    [{ resolved_url: "https://download.geofabrik.de/test-ocean/x.osm.pbf?a=/../y.osm.pbf" }, /names no dated region file .*no query/u],
    [{ resolved_url: "https://download.geofabrik.de/test-ocean/x.pbf" }, /names no dated region file/u],
    [{ resolved_url: "not a url" }, /osm\.resolved_url is not a URL/u],
    [{ replication_timestamp: " " }, /without replication_timestamp/u],
    [{ replication_timestamp: "2026-11-17 21:24" }, /osm\.replication_timestamp is not a UTC time/u],
    [{ provider: "osm-api" }, /from "osm-api", not a Geofabrik file/u],
  ];
  for (const [change, why] of refused) assert.throws(() => recordedSnapshot({ osm: { ...good, ...change } }), why, JSON.stringify(change));
});

test("the Geofabrik region must exist and contain the clip polygon", () => {
  // A hand-made index in the shape of Geofabrik's index-v1.json.
  const index = INDEX;
  // Its file's URL is the index's, whatever folder Geofabrik keeps it in.
  assert.deepEqual(checkGeofabrikRegion(index, "mid-atlantic-test", place.clip_polygon), { name: "Hand-made test region around lon -30, lat 40", url: "https://download.geofabrik.de/test-ocean/mid-atlantic-test-latest.osm.pbf" });
  const moved = { ...index, features: index.features.map((f) => ({ ...f, properties: { ...f.properties, urls: { pbf: f.properties.urls.pbf.replace("/test-ocean/", "/test-ocean/a-new-folder/") } } })) };
  assert.equal(checkGeofabrikRegion(moved, "mid-atlantic-test", place.clip_polygon).url, "https://download.geofabrik.de/test-ocean/a-new-folder/mid-atlantic-test-latest.osm.pbf");
  assert.throws(() => checkGeofabrikRegion(index, "far-away-test", place.clip_polygon), /not inside Geofabrik region "far-away-test".*5 of its points/u);
  // A region is named by its id: a path, or an id the index lacks, is refused with the reason.
  assert.throws(() => checkGeofabrikRegion(index, "test-ocean/mid-atlantic-test", place.clip_polygon), /Geofabrik's index has no region "test-ocean\/mid-atlantic-test": a region is named by its id there/u);
  assert.throws(() => checkGeofabrikRegion(index, "no-such-test", place.clip_polygon), /Geofabrik's index has no region "no-such-test"/u);
  // The index's file must be a "-latest" one: anything else is not followed.
  for (const pbf of ["https://download.geofabrik.de/test-ocean/mid-atlantic-test-261117.osm.pbf", "https://download.geofabrik.de/test-ocean/mid-atlantic-test.osm.pbf", undefined]) {
    const odd = { ...index, features: index.features.map((f) => ({ ...f, properties: { ...f.properties, urls: { pbf } } })) };
    assert.throws(() => checkGeofabrikRegion(odd, "mid-atlantic-test", place.clip_polygon), /gives region "mid-atlantic-test" no "-latest\.osm\.pbf" file/u, String(pbf));
  }
  const straddling = place.clip_polygon.map(([lon, lat], i) => (i === 0 ? [lon - 2, lat] : [lon, lat]));
  assert.throws(() => checkGeofabrikRegion(index, "mid-atlantic-test", straddling), /1 of its points lie outside/u);
});

const TREES_ONLY_OSM = `<?xml version="1.0" encoding="UTF-8"?>
<osm version="0.6" generator="hand-written">
  <node id="1" lat="40.0001" lon="-30.0001"><tag k="natural" v="tree"/></node>
</osm>
`;

// A hand-made response in the shape of an ArcGIS ImageServer catalog query
// (objectIdFieldName, fields, features[].attributes); the names follow
// 3DEP's 1 m DEM naming. Not a real response.
const CATALOG_PATH = join(HERE, "fixtures", "3dep-catalog-query.json");
const CATALOG = JSON.parse(readFileSync(CATALOG_PATH, "utf8"));
const SURVEY = "XX_Example_B23";

test("a survey's rasters are found by name, exactly, with their acquisition dates", () => {
  // The third raster only matches the query because LIKE reads "_" as any character.
  assert.deepEqual(surveyRasters(CATALOG, SURVEY), { ids: [90377, 90412], acquisition_date: "2023-03-01/2023-04-01", vertical: "NAVD88" });
  assert.throws(() => surveyRasters(CATALOG, "CA_Elsewhere_2019"), /no rasters of survey "CA_Elsewhere_2019"/u);
  // A survey whose name begins another's is not that one.
  assert.throws(() => surveyRasters(CATALOG, "XX_Example_B2"), /no rasters of survey "XX_Example_B2"/u);
  // A response cut short by the service's record limit fails.
  assert.throws(() => surveyRasters({ ...CATALOG, exceededTransferLimit: true }, SURVEY), /returned only the first 3 rasters \(exceededTransferLimit\)/u);
  assert.throws(() => surveyRasters({ error: { code: 400, message: "Invalid field: Name" } }, SURVEY), /catalog query failed.*Invalid field/u);
  // Without exactly one date field the date is unknown, not guessed.
  const twoDates = { ...CATALOG, fields: [...CATALOG.fields, { name: "LoadDate", type: "esriFieldTypeDate" }] };
  assert.equal(surveyRasters(twoDates, SURVEY).acquisition_date, null);
  // Their heights' vertical datum, as the catalog states it per raster
  // (VerticalDatum), the datum module's code; another, none, or two refused.
  const withVertical = (...verticals) => ({ ...CATALOG, features: CATALOG.features.map((f, k) => ({ attributes: { ...f.attributes, VerticalDatum: verticals[k] } })) });
  assert.throws(() => surveyRasters(withVertical("National Geodetic Vertical Datum of 1929", "National Geodetic Vertical Datum of 1929"), SURVEY), /raster 90412: vertical datum "National Geodetic Vertical Datum of 1929" is not one the harness knows/u);
  assert.throws(() => surveyRasters(withVertical(undefined, "North American Vertical Datum of 1988 (NAVD 88)"), SURVEY), /raster 90412: the catalog states no VerticalDatum: the terrain's heights would have no stated vertical datum/u);
  const { VerticalDatum, ...noField } = CATALOG.features[0].attributes;
  assert.equal(VerticalDatum, "North American Vertical Datum of 1988 (NAVD 88)");
  assert.throws(() => surveyRasters({ ...CATALOG, features: [{ attributes: noField }, CATALOG.features[1]] }, SURVEY), /raster 90412: the catalog states no VerticalDatum/u);
  const query = new URL(surveyQuery(SURVEY, [-30.1, 39.9, -29.9, 40.1]));
  assert.equal(query.origin + query.pathname, "https://elevation.nationalmap.gov/arcgis/rest/services/3DEPElevation/ImageServer/query");
  assert.equal(query.searchParams.get("where"), `Name LIKE '%${SURVEY}%'`);
  assert.equal(query.searchParams.get("geometry"), "-30.1,39.9,-29.9,40.1");
  assert.equal(query.searchParams.get("returnGeometry"), "false");
});

test("a terrain survey miss lists intersecting rasters without selecting one or fetching the separate lidar", async () => {
  const at = snapshotPlace();
  const terrain_survey = "XX_Example_1_B23";
  const eptUrl = "https://example.invalid/XX_Example_1_B23/ept.json";
  const bbox = terrainRequest(place, drawn(place)).bbox.join(",");
  const run = async (nearby, reason) => {
    const meta = fakeMeta({ index: INDEX, catalog: { ...CATALOG, features: [] } });
    const get = meta.getJson;
    meta.getJson = async (url) => new URL(url).searchParams.get("where") === "1=1" ? nearby : get(url);
    const io = dryRunIo({ root: ROOT, meta, log: quiet });
    await assert.rejects(fetchPlace({ root: ROOT, place: { ...place, terrain_survey }, placePath: at.placePath,
      newPlace: null, region: REGION, cacheDir: at.cacheDir, eptUrl }, io), (error) => {
      assert.match(error.message, /no rasters of survey "XX_Example_1_B23"/u);
      assert.match(error.message, reason);
      return true;
    });
    const queries = io.calls.filter(call => call.url && new URL(call.url).searchParams.has("where"));
    assert.deepEqual(queries.map(call => new URL(call.url).searchParams.get("geometry")), [bbox, bbox]);
    assert.ok(io.calls.some(call => call.text?.includes("point cloud") && call.text.includes(eptUrl)));
    assert.ok(!io.calls.some(call => call.step === "download" || call.step === "rename" || call.url === eptUrl));
  };
  await run(CATALOG, /intersecting.*90412.*XX_Example_B23.*2023-03-01.*NAVD 88.*90377.*2023-04-01/su);
  await run({ ...CATALOG, features: [] }, /no intersecting rasters/u);
  await run({ ...CATALOG, exceededTransferLimit: true }, /exceededTransferLimit/u);
});

test("a place naming a terrain survey fetches its terrain locked to it, and stores the name, never the ids", async () => {
  const surveyed = { ...place, terrain_survey: SURVEY };
  validatePlace(surveyed, { files: false });
  const at = snapshotPlace();
  const io = dryRunIo({ root: ROOT, meta: fakeMeta({ index: INDEX, catalog: CATALOG }), log: quiet });
  await fetchPlace({ root: ROOT, place: surveyed, placePath: at.placePath, newPlace: null, region: REGION, cacheDir: at.cacheDir }, io);
  const terrain = terrainRequest(surveyed, drawn(surveyed));
  const query = io.calls.findIndex((call) => call.url === surveyQuery(SURVEY, terrain.bbox));
  const download = io.calls.findIndex((call) => call.path === "tests/fixtures/synthetic/terrain.part.tif");
  assert.ok(query >= 0 && query < download, "the catalog is queried before the terrain download");
  assert.equal(io.calls[download].url, lockedTerrainUrl(terrain, [90377, 90412]));
  const rule = JSON.parse(new URL(io.calls[download].url).searchParams.get("mosaicRule"));
  assert.deepEqual(rule, { mosaicMethod: "esriMosaicLockRaster", lockRasterIds: [90377, 90412] });
  const sources = JSON.parse(io.calls.find((call) => call.path === fromRoot(join(at.placeDir, "sources.json"))).text);
  assert.deepEqual(sources.terrain.survey, { name: SURVEY, acquisition_date: "2023-03-01/2023-04-01" });
  // The record names the service's transformation to EPSG:4326, the frame's (pipeline/lib/datum.mjs).
  assert.equal(sources.terrain.transformation, "ESRI:108190 (WGS_1984_(ITRF00)_To_NAD_1983): the 3DEP service's own, from its NAD83 rasters to the EPSG:4326 export");
  // And the vertical datum its heights are on, as the catalog states it for the survey's rasters.
  assert.equal(sources.terrain.vertical_datum, "NAVD88");
  assert.equal(sources.terrain.url, terrain.url);
  assert.ok(!JSON.stringify(sources).includes("90412"), "sources.json holds no raster id");
  // Without a catalog response the dry run says so and requests the unlocked
  // export, and has no total: the terrain's vertical datum is unknown.
  const bare = dryRunIo({ root: ROOT, meta: fakeMeta({ index: INDEX, catalog: null }), log: quiet });
  await fetchPlace({ root: ROOT, place: surveyed, placePath: at.placePath, newPlace: null, region: REGION, cacheDir: at.cacheDir }, bare);
  assert.ok(bare.calls.some((call) => call.text?.startsWith("survey lock not run")));
  assert.deepEqual(bare.plan().unplanned, ["the terrain's vertical datum is its survey's rasters' (the 3DEP catalog's VerticalDatum), and no catalog response was read"]);
  // A place naming no survey: its terrain would state no vertical datum, refused before anything is fetched.
  const { terrain_survey: _, ...unlocked } = surveyed;
  const none = dryRunIo({ root: ROOT, meta: fakeMeta({ index: INDEX }), log: quiet });
  await assert.rejects(fetchPlace({ root: ROOT, place: unlocked, placePath: at.placePath, newPlace: null, region: REGION, cacheDir: at.cacheDir }, none), (error) => {
    assert.match(error.message, /names no terrain_survey: the terrain's vertical datum is its survey's rasters' \(the 3DEP catalog's VerticalDatum\), so the fetch locks the export to a survey/u);
    assert.ok(error.message.includes(surveyQuery(null, terrainRequest(unlocked, []).bbox)));
    return true;
  });
  assert.deepEqual(none.calls, [], "refused before any step");
  assert.equal(bare.calls.find((call) => call.path === "tests/fixtures/synthetic/terrain.part.tif").url, terrain.url);
  // The command line asks the catalog through the network's answers.
  const cli = snapshotPlace();
  writeFileSync(cli.placePath, JSON.stringify({ ...JSON.parse(readFileSync(PLACE_PATH, "utf8")), osm: join(dirname(PLACE_PATH), "place.osm"), terrain: join(cli.dir, "terrain.tif"), terrain_survey: SURVEY }));
  const lines = [];
  await fetchCommand([cli.placePath, "--geofabrik", REGION, "--cache", cli.cacheDir, "--dry-run"], { root: ROOT, network: () => fakeMeta({ index: INDEX, catalog: CATALOG }), log: (line) => lines.push(line) });
  assert.ok(lines.includes("note: survey lock: 2 rasters of XX_Example_B23, heights on NAVD88"));
});

// An export in pieces in a dry run: every piece counted at its bound, none unknown.
test("a dry run counts each piece of a terrain export at its bound", async () => {
  const terrain = { width: 3000, height: 2600, pixel_deg: 1e-5, url: "https://example.invalid/whole", bbox: [0, 0, 0.03, 0.026], pieces: [{ row: 0, col: 0, width: 3000, height: 1300, url: "https://example.invalid/piece0", bbox: [0, 0.013, 0.03, 0.026] }, { row: 1299, col: 0, width: 3000, height: 1301, url: "https://example.invalid/piece1", bbox: [0, 0, 0.03, 0.01301] }] };
  const dir = temporaryDir();
  const io = dryRunIo({ root: ROOT, meta: fakeMeta(), log: quiet });
  await fetchTerrain(io, terrain, join(dir, "terrain.tif"), { piecesDir: join(dir, "pieces") });
  assert.deepEqual(io.calls.filter((call) => call.step === "download").map((call) => call.bytes), [exportTiffBound(3000, 1300), exportTiffBound(3000, 1301)]);
  assert.deepEqual(io.plan(), { bytes: exportTiffBound(3000, 1300) + exportTiffBound(3000, 1301), downloads: exportTiffBound(3000, 1300) + exportTiffBound(3000, 1301), read: 0, bound: true, files: 2 });
  assert.ok(!existsSync(join(dir, "pieces")) && !existsSync(join(dir, "terrain.part.tif")), "nothing written");
});

// No Geofabrik index read: the region is not checked, and the dry run has no total for that reason alone.
test("a dry run that read no Geofabrik index has no total, saying so", async () => {
  const at = snapshotPlace();
  const io = dryRunIo({ root: ROOT, meta: fakeMeta(), log: quiet });
  await fetchPlace({ root: ROOT, place, placePath: at.placePath, newPlace: null, region: REGION, cacheDir: at.cacheDir }, io);
  assert.deepEqual(io.plan(), { bytes: null, files: 1, unsized: [], unplanned: ["no Geofabrik index was read: the region and its file were not checked"] });
});

// --- The point cloud (docs/FETCH.md, Point cloud) ---------------------------------

// Web Mercator as the public EPT copies of 3DEP name it.
const WEB_MERCATOR_WKT = 'PROJCS["WGS 84 / Pseudo-Mercator",GEOGCS["WGS 84",DATUM["WGS_1984",SPHEROID["WGS 84",6378137,298.257223563]],PRIMEM["Greenwich",0],UNIT["degree",0.0174532925199433]],PROJECTION["Mercator_1SP"],PARAMETER["central_meridian",0],PARAMETER["scale_factor",1],PARAMETER["false_easting",0],PARAMETER["false_northing",0],UNIT["metre",1],AXIS["X",EAST],AXIS["Y",NORTH],EXTENSION["PROJ4","+proj=merc +a=6378137 +b=6378137 +lat_ts=0.0 +lon_0=0.0 +x_0=0.0 +y_0=0 +k=1.0 +units=m +nadgrids=@null +wktext +no_defs"]]';

test("the EPT nodes over an area are found by walking its hierarchy, reading only the files that meet it", async () => {
  const ept = { bounds: [0, 0, 0, 100, 100, 100], dataType: "laszip", hierarchyType: "json", srs: { wkt: WEB_MERCATOR_WKT } };
  const files = {
    "0-0-0-0": { "0-0-0-0": 5, "1-0-0-0": 3, "1-1-0-0": -1, "1-0-1-0": -1, "1-1-1-0": 4, "1-1-0-1": 0 },
    "1-1-0-0": { "1-1-0-0": 7, "2-2-0-0": 1, "2-3-1-0": 9, "2-2-0-1": 2 },
  };
  const asked = [];
  const plan = await planEptNodes(ept, [60, 10, 70, 20], async (key) => {
    asked.push(key);
    assert.ok(files[key], `hierarchy file ${key} read although it does not meet the area`);
    return files[key];
  });
  // 2-2-0-1 is above 2-2-0-0 (heights are not limited) and meets the area across.
  assert.deepEqual(plan.nodes, [{ key: "0-0-0-0", points: 5 }, { key: "1-1-0-0", points: 7 }, { key: "2-2-0-0", points: 1 }, { key: "2-2-0-1", points: 2 }]);
  assert.deepEqual(asked, ["0-0-0-0", "1-1-0-0"]);
  assert.deepEqual(plan.hierarchy_files, ["0-0-0-0", "1-1-0-0"]);
  // An area touching a node's edge only does not take it.
  const edge = await planEptNodes(ept, [50, 50, 60, 60], async (key) => files[key] ?? {});
  assert.ok(!edge.nodes.some((n) => n.key === "1-0-0-0"));
  await assert.rejects(planEptNodes({ ...ept, hierarchyType: "gzip" }, [0, 0, 1, 1], async () => ({})), /hierarchyType gzip/u);
  await assert.rejects(planEptNodes(ept, [0, 0, 1, 1], async () => ({ "0-0-0-0": "five" })), /entry 0-0-0-0: five/u);
});

test("the point cloud's area holds the terrain's, every building drawn whole and every deck's corridor", () => {
  const terrain = terrainRequest(place, drawn(place));
  const { bbox, parts } = pointCloudArea({ ...place, osm: join(dirname(PLACE_PATH), "place.osm") }, [terrain.bbox]);
  const holds = (outer, inner) => outer[0] <= inner[0] && outer[1] <= inner[1] && outer[2] >= inner[2] && outer[3] >= inner[3];
  assert.ok(holds(bbox, terrain.bbox));
  assert.ok(parts.buildings && holds(bbox, parts.buildings));
  const clip = placeClip(place, projection, { round: true, validate: true });
  for (const b of placeBuildings(place, projection, clip)) {
    for (const p of b.footprint.flat(2)) {
      const [lon, lat] = projection.toLonLat(p);
      assert.ok(lon >= bbox[0] && lon <= bbox[2] && lat >= bbox[1] && lat <= bbox[3], `${b.key} reaches outside the area`);
    }
  }
  // In an EPT's coordinates the box holds the lon/lat box's corners.
  const box = eptBoxOf({ bounds: [0, 0, 0, 1, 1, 1], srs: { wkt: WEB_MERCATOR_WKT } }, bbox);
  const merc = ([lon, lat]) => [(lon * Math.PI / 180) * 6378137, Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360)) * 6378137];
  for (const corner of [[bbox[0], bbox[1]], [bbox[2], bbox[3]]]) {
    const [x, y] = merc(corner);
    assert.ok(x >= box[0] - 1e-6 && x <= box[2] + 1e-6 && y >= box[1] - 1e-6 && y <= box[3] + 1e-6);
  }
});

test("the point cloud's area is found over more building corners than one call takes arguments", () => {
  const [lon, lat] = projection.toLonLat(projection.toPlan([place.origin.lon, place.origin.lat]));
  const RING = 1500, HOUSES = 100, nodes = [], ways = [];
  for (let h = 0; h < HOUSES; h += 1) {
    for (let k = 0; k < RING; k += 1) nodes.push(`<node id="${9e6 + h * RING + k}" version="1" lat="${lat + 3e-5 * Math.sin((2 * Math.PI * k) / RING)}" lon="${lon + 3e-5 * Math.cos((2 * Math.PI * k) / RING)}"/>`);
    ways.push(`<way id="${8e6 + h}" version="1">${Array.from({ length: RING + 1 }, (_, k) => `<nd ref="${9e6 + h * RING + (k % RING)}"/>`).join("")}<tag k="building" v="yes"/></way>`);
  }
  const osm = join(temporaryDir(), "place.osm");
  writeFileSync(osm, `<?xml version="1.0"?>\n<osm version="0.6">\n${[...nodes, ...ways].join("\n")}\n</osm>\n`);
  const { parts } = pointCloudArea({ ...place, osm }, [[lon - 1e-3, lat - 1e-3, lon + 1e-3, lat + 1e-3]]);
  assert.ok(Math.abs(parts.buildings[0] - (lon - 3e-5)) < 1e-7 && Math.abs(parts.buildings[3] - (lat + 3e-5)) < 1e-7);
});

test("the dry run plans the point cloud from an EPT: its description and hierarchy kept, every node sized, then fetched", async () => {
  const osmPlace = { ...place, osm: join(dirname(PLACE_PATH), "place.osm") };
  const centre = eptBoxOf({ bounds: [0, 0, 0, 1, 1, 1], srs: { wkt: WEB_MERCATOR_WKT } }, [place.origin.lon, place.origin.lat, place.origin.lon, place.origin.lat]);
  const [cx, cy] = [centre[0], centre[1]];
  const ept = { bounds: [cx - 6000, cy - 6000, -1000, cx + 4000, cy + 4000, 9000], dataType: "laszip", hierarchyType: "json", points: 25, srs: { authority: "EPSG", horizontal: "3857", wkt: WEB_MERCATOR_WKT } };
  const base = "https://example.invalid/survey/";
  const responses = {
    [`${base}ept.json`]: ept,
    [`${base}ept-hierarchy/0-0-0-0.json`]: { "0-0-0-0": 10, "1-0-0-0": 4, "1-1-1-0": -1 },
    [`${base}ept-hierarchy/1-1-1-0.json`]: { "1-1-1-0": 6, "2-2-2-0": 3, "2-3-3-0": 2 },
    // Its sources: one made-up tile on NAD83(2011) over the place.
    ...Object.fromEntries(Object.entries(eptSourcesOf(ept, [{ name: "tile", box: [0, 1000, 2000, 3000] }])).map(([path, body]) => [`${base}${path}`, body])),
  };
  const at = snapshotPlace();
  const where = (path) => fromRoot(join(at.placeDir, path));
  const fetchFor = (io, eptUrl = `${base}ept.json`) => fetchPlace({ root: ROOT, place: osmPlace, placePath: at.placePath, newPlace: null, region: REGION, cacheDir: at.cacheDir, eptUrl }, io);
  // Every node's size known (HEAD): planned and counted.
  const sizes = { "0-0-0-0": 1000, "1-1-1-0": 600, "2-2-2-0": 300 };
  const io = dryRunIo({ root: ROOT, meta: fakeMeta({ index: INDEX, answers: responses, heads: (url) => ({ bytes: sizes[url.split("/").pop().replace(".laz", "")] ?? null, etag: null }) }), log: quiet });
  await fetchFor(io);
  const after = io.calls.slice(io.calls.findIndex((call) => call.path === "tests/fixtures/synthetic/terrain.part.tif") + 1).map((call) => `${call.step} ${call.path ?? call.url ?? call.text}`);
  // Fetched into the staged folder, renamed over the old one at the end.
  const dir = where("data/point-cloud.part");
  assert.deepEqual(after.slice(0, 14), [
    `get ${base}ept.json`,
    // The datum its points are on: read from its sources.
    `get ${base}ept-sources/manifest.json`,
    `get ${base}ept-sources/tile.json`,
    "note point cloud datum: NAD83(2011), heights NAVD88, from 1 of its sources (each one's bounds within 0 m of no datum shift)",
    `write ${dir}/ept.json`,
    `get ${base}ept-hierarchy/0-0-0-0.json`,
    `write ${dir}/ept-hierarchy/0-0-0-0.json`,
    `get ${base}ept-hierarchy/1-1-1-0.json`,
    `write ${dir}/ept-hierarchy/1-1-1-0.json`,
    `head ${base}ept-data/0-0-0-0.laz`,
    `head ${base}ept-data/1-1-1-0.laz`,
    `head ${base}ept-data/2-2-2-0.laz`,
    "note point cloud: 3 EPT nodes over the area (19 points, 1900 bytes), 3 to download (1900 bytes)",
    "note would set aside 1900 bytes for the point cloud's 3 EPT nodes",
  ]);
  const terrain = terrainRequest(osmPlace, drawn(osmPlace));
  assert.deepEqual(io.plan(), { bytes: 1900 + exportTiffBound(terrain.width, terrain.height), downloads: 1900 + exportTiffBound(terrain.width, terrain.height), read: 0, bound: true, files: 4 });
  assert.deepEqual(after.filter((line) => line.startsWith("download")), [0, 1, 2].map((k) => `download ${dir}/ept-data/${["0-0-0-0", "1-1-1-0", "2-2-2-0"][k]}.laz`));
  const sources = JSON.parse(io.calls.find((call) => call.path === where("sources.json")).text);
  assert.equal(sources.point_cloud.ept_url, `${base}ept.json`);
  assert.deepEqual([sources.point_cloud.nodes, sources.point_cloud.points, sources.point_cloud.folder], [3, 19, "data/point-cloud"]);
  assert.deepEqual(sources.point_cloud.datum, { horizontal: "NAD83(2011)", vertical: "NAVD88", sources: 1, max_shift_m: 0 });
  assert.ok(after.includes(`write ${dir}/nodes.json`) && after.indexOf(`write ${dir}/nodes.json`) > after.lastIndexOf(`download ${dir}/ept-data/2-2-2-0.laz`), "the manifest is written last");
  assert.deepEqual(io.calls.filter((call) => call.step === "rename").map((call) => `${call.from} -> ${call.path}`).at(-1), `${dir} -> ${where("data/point-cloud")}`);
  assert.match(io.calls.find((call) => call.path === where("ATTRIBUTION.md")).text, /## Lidar point cloud/u);
  // Nodes of unknown size: no total, and the dry run says so; never a plan of 0 bytes.
  const unsized = dryRunIo({ root: ROOT, meta: fakeMeta({ index: INDEX, answers: responses }), log: quiet });
  await fetchFor(unsized);
  assert.ok(unsized.calls.some((call) => call.text === "point cloud: 3 EPT nodes over the area (19 points, 3 of them of unknown size), 3 to download (3 of them of unknown size)"));
  assert.ok(!unsized.calls.some((call) => /set aside 0 bytes/u.test(call.text ?? "")));
  assert.equal(unsized.plan().bytes, null);
  assert.deepEqual(unsized.plan().unplanned, ["3 EPT nodes to download have no size (HEAD not answered with one)"]);
  // Its sources not read: its datum unknown, no total, said.
  const sourceless = dryRunIo({ root: ROOT, meta: fakeMeta({ index: INDEX, answers: Object.fromEntries(Object.entries(responses).filter(([url]) => !url.includes("ept-sources"))), heads: (url) => ({ bytes: sizes[url.split("/").pop().replace(".laz", "")] ?? null, etag: null }) }), log: quiet });
  await fetchFor(sourceless);
  assert.deepEqual(sourceless.plan().unplanned, ["the point cloud's datum: its EPT's ept-sources were not read"]);
  // No EPT description read: not planned, said.
  const blind = dryRunIo({ root: ROOT, meta: fakeMeta({ index: INDEX }), log: quiet });
  await fetchFor(blind);
  assert.deepEqual(blind.plan().unplanned, ["no EPT description was read: the point cloud is not planned"]);
  // An EPT with no node over the place stops the fetch; a URL that is not an ept.json too.
  const elsewhere = { ...responses, [`${base}ept.json`]: { ...ept, bounds: [0, 0, -1000, 10000, 10000, 9000] } };
  await assert.rejects(fetchFor(dryRunIo({ root: ROOT, meta: fakeMeta({ index: INDEX, answers: elsewhere }), log: quiet })), /has no node over the place's area/u);
  await assert.rejects(fetchFor(dryRunIo({ root: ROOT, meta: fakeMeta({ index: INDEX, answers: responses }), log: quiet }), `${base}points.laz`), /must name an EPT description/u);
});

test("a terrain export is checked to be the image asked for: size, pixel size, corner and its no-data value", () => {
  const dir = temporaryDir();
  const grid = readTerrainGrid(syntheticPlace(dir).terrain);
  // A 3DEP export has square pixels (pixel_deg both ways).
  const pixel = grid.dx;
  const values = new Float32Array(grid.width * grid.height);
  for (let r = 0; r < grid.height; r += 1) for (let c = 0; c < grid.width; c += 1) values[r * grid.width + c] = grid.value(c, r) ?? NO_DATA;
  const path = join(dir, "square.tif");
  writeGeoTiff(path, { ...grid, dy: pixel, values });
  const { width, height, left, top } = grid;
  const asked = { width, height, pixel_deg: pixel, bbox: [left, top - height * pixel, left + width * pixel, top] };
  assert.match(checkTerrainImage(path, asked), new RegExp(`${width} × ${height} px float32 GeoTIFF`, "u"));
  assert.throws(() => checkTerrainImage(path, { ...asked, width: width + 1 }), /asked for/u);
  assert.throws(() => checkTerrainImage(path, { ...asked, bbox: [left + pixel, ...asked.bbox.slice(1)] }), /px from the requested bbox's/u);
  assert.throws(() => checkTerrainImage(path, { ...asked, pixel_deg: pixel * 1.001 }), /pixels are .* were asked for/u);
  const error = join(dir, "error.tif");
  writeFileSync(error, '{"error":{"code":500,"message":"Error exporting image"}}');
  assert.throws(() => checkTerrainImage(error, asked), /not a readable GeoTIFF/u);
  // An export declaring no no-data value (the service fills its no data
  // with 0.0 then): refused.
  const undeclared = join(dir, "undeclared.tif");
  writeGeoTiff(undeclared, { ...grid, dy: pixel, values }, { noData: null });
  assert.throws(() => checkTerrainImage(undeclared, asked), /declares no no-data value \(GDAL_NODATA absent\), -999999 was asked for/u);
  // One declaring another value: refused, saying both.
  const other = join(dir, "other.tif");
  writeGeoTiff(other, { ...grid, dy: pixel, values }, { noData: -9999 });
  assert.throws(() => checkTerrainImage(other, asked), /declares the no-data value -9999 \(GDAL_NODATA\), -999999 was asked for/u);
});

test("a terrain export too large for one request comes in pieces of rows and columns sharing a row or column, joined pixel for pixel", () => {
  // The synthetic place at a fine grid: more pixels than one request takes, narrower than its side: one column of rows.
  const fine = { ...place, terrain_grid_m: 0.2 };
  const whole = terrainRequest(fine, drawn(fine));
  assert.ok(whole.width * whole.height > MAX_EXPORT_PIXELS && whole.width <= MAX_IMAGE_PX);
  assert.ok(whole.pieces.length > 1 && whole.pieces.every((piece) => piece.col === 0 && piece.width === whole.width));
  whole.pieces.forEach((piece, k) => {
    assert.ok(piece.width * piece.height <= MAX_EXPORT_PIXELS);
    if (k > 0) assert.equal(piece.row, whole.pieces[k - 1].row + whole.pieces[k - 1].height - 1, "each piece starts on the last row of the piece above");
    assert.ok(Math.abs(piece.bbox[3] - (whole.bbox[3] - piece.row * whole.pixel_deg)) < 1e-8);
    assert.match(piece.url, new RegExp(`size=${whole.width},${piece.height}&`, "u"));
  });
  assert.equal(whole.pieces.at(-1).row + whole.pieces.at(-1).height, whole.height);
  assert.equal(terrainRequest(place, drawn(place)).pieces.length, 1, "a place that fits is one request, as before");
  // A request wider and taller than the service's side (as a place of about
  // 100 cells): columns and rows, every piece within both limits, each
  // sharing its first row and column, together covering it once.
  for (const [width, height] of [[11387, 11947], [8001, 3], [3, 8001], [16000, 2]]) {
    const pieces = terrainPieces(width, height);
    const cols = [...new Set(pieces.map((p) => p.col))];
    const rows = [...new Set(pieces.map((p) => p.row))];
    assert.equal(pieces.length, cols.length * rows.length);
    assert.ok(pieces.every((p) => p.width <= MAX_IMAGE_PX && p.height <= MAX_IMAGE_PX && p.width * p.height <= MAX_EXPORT_PIXELS), `${width} × ${height}`);
    for (const [starts, key, size, total] of [[cols, "col", "width", width], [rows, "row", "height", height]]) {
      const spans = starts.map((start) => [start, pieces.find((p) => p[key] === start)[size]]);
      assert.equal(spans[0][0], 0);
      spans.forEach(([start], k) => { if (k > 0) assert.equal(start, spans[k - 1][0] + spans[k - 1][1] - 1, `${width} × ${height}: each ${key} starts on the last of the one before`); });
      assert.equal(spans.at(-1)[0] + spans.at(-1)[1], total);
    }
  }
  assert.ok(terrainPieces(11387, 11947).length > 2 && new Set(terrainPieces(11387, 11947).map((p) => p.col)).size === 2);
  // Limits that cannot give a full-side piece two rows: refused, naming both.
  assert.throws(() => terrainPieces(100, 100, { side: 40, pixels: 79 }), /limits of 40 px a side and 79 px in all cannot be kept: a piece 40 px wide needs at least two rows, 80 px/u);
  assert.equal(terrainPieces(100, 100, { side: 40, pixels: 80 }).every((p) => p.width * p.height <= 80 && p.width <= 40 && p.height <= 40), true);
  // Each piece's box is its pixels' to a hundred-thousandth of one: the service lays its
  // pixels in the box, and on a cliff a thousandth of a pixel to the side is a millimetre.
  const large = { bbox: [10.123456789, 45.123456789, 10.231513014, 45.202065248], width: 23987, height: 17450, pixel_deg: 4.5047827810764665e-6 };
  for (const { row, col, width, height, bbox: [west, south, east, north] } of requestPieces(large)) {
    const off = [west - (large.bbox[0] + col * large.pixel_deg), north - (large.bbox[3] - row * large.pixel_deg), east - west - width * large.pixel_deg, north - south - height * large.pixel_deg];
    assert.ok(off.every((v) => Math.abs(v) < 1e-5 * large.pixel_deg), `row ${row}, column ${col}: ${off.map((v) => (v / large.pixel_deg).toExponential(1))} px off`);
  }
  // Pieces cut from a real raster and joined give it back; a shared pixel that disagrees stops the join.
  const dir = temporaryDir();
  const source = readTerrainGrid(syntheticPlace(dir).terrain);
  const rows = [[0, 40], [39, 50], [88, source.height - 88]];
  const plan = { width: source.width, height: source.height, pieces: rows.map(([row, height]) => ({ row, col: 0, width: source.width, height })) };
  // change: added to the shared row's pixel 3 ("hole": made missing);
  // shift: the piece's corner moved by that many pixels east.
  const cut = (k, change = 0, shift = 0) => {
    const [row, height] = rows[k];
    const values = new Float32Array(source.width * height);
    for (let r = 0; r < height; r += 1) {
      for (let c = 0; c < source.width; c += 1) {
        const v = source.value(c, row + r) ?? NO_DATA;
        values[r * source.width + c] = r === 0 && c === 3 ? (change === "hole" ? NO_DATA : v + change) : v;
      }
    }
    const path = join(dir, `piece-${k}-${change}-${shift}.tif`);
    writeGeoTiff(path, { ...source, height, left: source.left + shift * source.dx, top: source.top - row * source.dy, values });
    return path;
  };
  const joined = join(dir, "joined.tif");
  const result = joinPieces(joined, [cut(0), cut(1), cut(2)], plan);
  assert.deepEqual(result.seams.map((seam) => [seam.compared, seam.max_difference_m]), [[source.width, 0], [source.width, 0]]);
  const back = readTerrainGrid(joined);
  for (let r = 0; r < source.height; r += 7) for (let c = 0; c < source.width; c += 5) assert.equal(back.value(c, r), source.value(c, r));
  assert.deepEqual([back.left, back.top, back.dx, back.dy], [source.left, source.top, source.dx, source.dy]);
  assert.throws(() => joinPieces(join(dir, "bad.tif"), [cut(0), cut(1, 0.5), cut(2)], plan), /terrain piece 2 of 3 \(rows 39 to 88, .*\) disagrees with the pieces before it/u);
  // A pixel missing in one piece of the two that share it.
  assert.ok(source.value(3, rows[1][0]) != null);
  assert.throws(() => joinPieces(join(dir, "bad.tif"), [cut(0), cut(1, "hole"), cut(2)], plan), /terrain piece 2 of 3 .* disagrees with the pieces before it on the pixels they share: .* largest difference 0\.0000 m, 1 missing in one only/u);
  // A piece of the right size, one pixel off the first piece's grid.
  assert.throws(() => joinPieces(join(dir, "bad.tif"), [cut(0), cut(1, 0, 1), cut(2)], plan), /terrain piece 2 of 3 .* is not on the first piece's pixel grid \(1\.000 px off\)/u);
  assert.throws(() => joinPieces(join(dir, "bad.tif"), [cut(0), cut(2), cut(1)], plan), /terrain piece 2 of 3 .*: .* px, .* were asked for/u);
});

test("each area export is locked, recorded and staged under its own name", async () => {
  const { clip_polygon: outline, ...shared } = place;
  const second = "XX_East_B21";
  const surveyed = { ...shared, terrain_survey: SURVEY, areas: [
    { name: "west", outline },
    { name: "east", outline: outline.map(([x, y]) => [x + 0.02, y]), terrain_survey: second },
  ] };
  const at = snapshotPlace();
  const meta = fakeMeta({ index: INDEX, catalog: CATALOG });
  const get = meta.getJson;
  meta.getJson = async url => url.includes(second)
    ? JSON.parse(JSON.stringify(CATALOG).replaceAll(SURVEY, second)) : get(url);
  const io = dryRunIo({ root: ROOT, meta, log: quiet });
  await fetchPlace({ root: ROOT, place: surveyed, placePath: at.placePath, newPlace: null, region: REGION, cacheDir: at.cacheDir }, io);
  const { terrain } = JSON.parse(io.calls.find(call => call.path === fromRoot(join(at.placeDir, "sources.json"))).text);
  assert.equal(terrain.survey.name, SURVEY);
  assert.equal(terrain.areas.east.survey.name, second);
  assert.ok(terrain.bbox[2] < terrain.areas.east.bbox[0]);
  assert.ok(io.calls.some(call => call.path?.endsWith("/terrain-east.part.tif") && call.url.includes("mosaicRule")));
  assert.ok(io.calls.some(call => call.path?.endsWith("/terrain-east.tif")));

  // There is no building or deck in the other area to grow the cloud
  // request for us. Its ground must still be available to the wall fit.
  const base = "https://survey.invalid/";
  const srs = { authority: "EPSG", horizontal: "3857", wkt: WEB_MERCATOR_WKT };
  const { lon, lat } = place.origin;
  const [x, y] = eptBoxOf({ bounds: [0, 0, 0, 1, 1, 1], srs }, [lon, lat, lon, lat]);
  const ept = { bounds: [x - 4000, y - 4000, -4000, x + 4000, y + 4000, 4000], dataType: "laszip", hierarchyType: "json", points: 25, srs };
  const answers = {
    "ept.json": ept,
    "ept-hierarchy/0-0-0-0.json": { "0-0-0-0": 10, "1-1-1-0": 5, "2-3-2-1": 10 },
    ...eptSourcesOf(ept, [{ name: "tile", box: [0, 1000, 4000, 3000] }]),
  };
  const survey = dryRunIo({ root: ROOT, log: quiet, meta: {
    ...meta, getJson: async url => url.startsWith(base) ? answers[url.slice(base.length)] : meta.getJson(url),
    head: async () => ({ bytes: 1000, etag: null }),
  } });
  await fetchPlace({ root: ROOT, place: surveyed, placePath: at.placePath, newPlace: null, region: REGION, cacheDir: at.cacheDir, eptUrl: base + "ept.json" }, survey);
  const { point_cloud } = JSON.parse(survey.calls.find(call => call.path === fromRoot(join(at.placeDir, "sources.json"))).text);
  assert.equal(point_cloud.area_parts.terrain[0], terrain.bbox[0]);
  assert.equal(point_cloud.area_parts.terrain[2], terrain.areas.east.bbox[2]);
  assert.ok(survey.calls.some(call => call.step === "head" && call.url === base + "ept-data/2-3-2-1.laz"));
});
