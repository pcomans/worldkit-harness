// The one datum path (pipeline/lib/datum.mjs, docs/LEARNINGS.md One frame
// for every source): the step from NAD83(2011) to the build's frame against
// PROJ's own numbers, the refusals, the datums a WKT names, the point
// cloud's transform, the terrain's GeoKeys and the survey's vertical code.
// Made-up points and coordinate systems only.

import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

import { BUILD_FRAME, datumOfWkt, horizontalStep, requireVertical, verticalOfName } from "../pipeline/lib/datum.mjs";
import { readSurvey } from "../pipeline/lib/derive-heights.mjs";
import { eptDatumOf, findSources, planTransform } from "../pipeline/lib/point-cloud.mjs";
import { metresPerDegree } from "../pipeline/lib/projection.mjs";
import { createProjection } from "../pipeline/lib/projection.mjs";
import { validateSurvey } from "../pipeline/lib/roof-heights.mjs";
import { loadTerrainRaster, terrainVerticalOf } from "../pipeline/lib/terrain-raster.mjs";
import { eptSourcesDatum } from "../tools/lib/point-cloud-fetch.mjs";
import { writeGeoTiff } from "../tools/lib/terrain-pieces.mjs";
import { writeDeckPlace } from "./fixtures/deck-place.mjs";
import { writeRoofPlace } from "./fixtures/roof-place.mjs";
import { ORIGIN } from "./fixtures/synthetic/place.mjs";
import { NAD83_2011_COMPOUND, NAD83_2011_TM, SYNTHETIC_COMPOUND, SYNTHETIC_TM, WEB_MERCATOR, eptSourcesOf, gpsTimeOf, toSource, writeEpt, writeLas } from "./fixtures/point-cloud.mjs";
import { temporaryDir } from "./helpers.mjs";

const require = createRequire(import.meta.url);
const proj4 = require("proj4");

// PROJ 9.9's own ESRI:108190 inverted (cct -I, h = 0), at made-up points:
// NAD83(2011) [lat, lon] -> WGS 84 [lat, lon].
const PROJ_REFERENCE = [
  [[40.0, -30.0], [40.000008218145, -29.999987430311]],
  [[40.01, -29.98], [40.010008219189, -29.979987424099]],
  [[37.5, -100.0], [37.500006402668, -100.000008681838]],
];
const metresApart = ([lon1, lat1], [lon2, lat2]) => { const [east, north] = metresPerDegree(lat1); return Math.hypot((lon1 - lon2) * east, (lat1 - lat2) * north); };

test("NAD83(2011) to the frame is ESRI:108190 inverted, within 0.1 mm of PROJ's own; the frame itself goes through unchanged", () => {
  const step = horizontalStep("NAD83(2011)", "a made-up source");
  for (const [[lat, lon], [wantLat, wantLon]] of PROJ_REFERENCE) {
    const [gotLon, gotLat] = step([lon, lat]);
    assert.ok(metresApart([gotLon, gotLat], [wantLon, wantLat]) < 1e-4, `${lat}, ${lon}: ${gotLat}, ${gotLon}, PROJ ${wantLat}, ${wantLon}`);
    // And it is a step of about a metre, not nothing.
    assert.ok(metresApart([gotLon, gotLat], [lon, lat]) > 0.9);
  }
  const point = [-30, 40];
  assert.equal(horizontalStep("WGS 84", "the map")(point), point, "the frame: the same point back, not a copy");
  assert.deepEqual(BUILD_FRAME, { horizontal: "WGS 84", vertical: "NAVD88" });
});

test("a datum the harness does not handle is refused by name, with where it was met", () => {
  for (const datum of ["NAD83", "NAD83(HARN)", "ETRS89", "", undefined, null]) {
    assert.throws(() => horizontalStep(datum, "source X"), /^Error: source X: horizontal datum \S+ is not one the harness handles \(WGS 84, NAD83\(2011\);/u, String(datum));
  }
  assert.throws(() => horizontalStep("NAD83", "source X"), /a bare NAD83 names no realization/u);
  for (const code of ["NAVD88 (GEOID18), metres", "NGVD29", "EGM2008", "ellipsoidal", ""]) assert.throws(() => requireVertical(code, "survey.json"), /^Error: survey\.json: vertical datum .* is not one the harness handles \(NAVD88\)/u);
  assert.equal(requireVertical("NAVD88", "survey.json"), "NAVD88");
  assert.equal(verticalOfName("North American Vertical Datum of 1988 (NAVD 88)", "the catalog"), "NAVD88");
  assert.throws(() => verticalOfName("Mean Lower Low Water", "the catalog"), /^Error: the catalog: vertical datum "Mean Lower Low Water" is not one the harness knows/u);
});

// Made-up coordinate systems on real datums, in WKT1 and WKT2.
const TM = (geogcs) => `PROJCS["made-up TM",${geogcs},PROJECTION["Transverse_Mercator"],PARAMETER["latitude_of_origin",40],PARAMETER["central_meridian",-30],PARAMETER["scale_factor",1],PARAMETER["false_easting",1000],PARAMETER["false_northing",2000],UNIT["metre",1]]`;
const GEOG_NAD83 = 'GEOGCS["NAD83",DATUM["North_American_Datum_1983",SPHEROID["GRS 1980",6378137,298.257222101,AUTHORITY["EPSG","7019"]],AUTHORITY["EPSG","6269"]],PRIMEM["Greenwich",0],UNIT["degree",0.0174532925199433]]';
const GEOG_TOWGS = 'GEOGCS["made-up",DATUM["made_up",SPHEROID["GRS 1980",6378137,298.257222101],TOWGS84[1,2,3,0,0,0,0]],PRIMEM["Greenwich",0],UNIT["degree",0.0174532925199433]]';
const GEOG_OTHER = 'GEOGCS["made-up",DATUM["Made_Up_Datum",SPHEROID["GRS 1980",6378137,298.257222101]],PRIMEM["Greenwich",0],UNIT["degree",0.0174532925199433]]';
const NAVD88_VERT = 'VERT_CS["NAVD88 height - Geoid18 (m)",VERT_DATUM["North American Vertical Datum 1988",2005,AUTHORITY["EPSG","5103"]],UNIT["metre",1],AXIS["Up",UP],AUTHORITY["EPSG","5703"]]';
const MADE_UP_VERT = 'VERT_CS["made-up heights",VERT_DATUM["made-up datum",2005],UNIT["metre",1],AXIS["Up",UP]]';
const WKT2_NAD83_2011 = 'PROJCRS["made-up",BASEGEOGCRS["NAD83(2011)",DATUM["NAD83 (National Spatial Reference System 2011)",ELLIPSOID["GRS 1980",6378137,298.257222101,LENGTHUNIT["metre",1]],ID["EPSG",1116]],PRIMEM["Greenwich",0,ANGLEUNIT["degree",0.0174532925199433]],ID["EPSG",6318]],CONVERSION["made-up",METHOD["Transverse Mercator",ID["EPSG",9807]]],CS[Cartesian,2],AXIS["easting",east],AXIS["northing",north],LENGTHUNIT["metre",1]]';

// WKT2 around NAD83(2011) with its own transformation (a BOUNDCRS): proj4 applies the file's.
const WKT2_BOUND = `BOUNDCRS[SOURCECRS[${WKT2_NAD83_2011}],TARGETCRS[GEOGCRS["WGS 84",DATUM["World Geodetic System 1984",ELLIPSOID["WGS 84",6378137,298.257223563]],CS[ellipsoidal,2],AXIS["latitude",north],AXIS["longitude",east],ANGLEUNIT["degree",0.0174532925199433]]],ABRIDGEDTRANSFORMATION["made-up",METHOD["Position Vector transformation (geog2D domain)",ID["EPSG",9606]],PARAMETER["X-axis translation",1,ID["EPSG",8605]]]]`;

test("the datums a WKT1 names: by EPSG code or name, horizontal and vertical, both stated; WKT2, plain NAD83, a TOWGS84, no vertical and an unknown datum refused", () => {
  assert.deepEqual(datumOfWkt(`COMPD_CS["made-up",${NAD83_2011_TM},${NAVD88_VERT}]`, "a.las"), { horizontal: "NAD83(2011)", vertical: "NAVD88" });
  assert.deepEqual(datumOfWkt(SYNTHETIC_COMPOUND, "b.las"), { horizontal: "WGS 84", vertical: "NAVD88" });
  // A WKT with no vertical system: its heights are on no stated datum.
  for (const [wkt, name] of [[NAD83_2011_TM, "a.las"], [SYNTHETIC_TM, "b.las"], [WEB_MERCATOR, "ept.json"]]) {
    assert.throws(() => datumOfWkt(wkt, name), new RegExp(`^Error: ${name.replace(".", "\\.")}: its WKT names no vertical datum \\(no VERT_DATUM\\)`, "u"));
  }
  // WKT2, plain or wrapped with its own transformation: refused by its root, before anything is read.
  assert.throws(() => datumOfWkt(WKT2_NAD83_2011, "c.las"), /^Error: c\.las: its WKT is PROJCRS\[\.\.\.\], not WKT1 \(PROJCS, GEOGCS, COMPD_CS\): the harness reads WKT1 only/u);
  assert.throws(() => datumOfWkt(WKT2_BOUND, "c.las"), /^Error: c\.las: its WKT is BOUNDCRS\[\.\.\.\], not WKT1/u);
  assert.throws(() => datumOfWkt("+proj=longlat +datum=WGS84", "c.las"), /^Error: c\.las: its WKT is "\+proj=longlat \+datum=WGS84", not WKT1/u);
  assert.throws(() => datumOfWkt(TM(GEOG_NAD83), "d.las"), /^Error: d\.las \(datum "North_American_Datum_1983"\): horizontal datum "NAD83" is not one the harness handles .*a bare NAD83 names no realization/u);
  assert.throws(() => datumOfWkt(TM(GEOG_TOWGS), "e.las"), /^Error: e\.las: its WKT carries its own TOWGS84 transformation/u);
  assert.throws(() => datumOfWkt(TM(GEOG_OTHER), "f.las"), /^Error: f\.las: horizontal datum "Made_Up_Datum" is not one the harness knows/u);
  assert.throws(() => datumOfWkt(`COMPD_CS["x",${SYNTHETIC_TM},${MADE_UP_VERT}]`, "g.las"), /^Error: g\.las: vertical datum "made-up datum" is not one the harness knows/u);
});

test("proj4 takes a NAD83(2011) WKT to lon/lat on its own datum (no shift of its own): the datum step is the module's alone", () => {
  // Were proj4 to start shifting NAD83(2011) on its way to "WGS84", the
  // module's step would be applied twice: this fails first.
  const own = proj4(NAD83_2011_TM, "+proj=longlat +ellps=GRS80 +no_defs");
  const viaWgs = proj4(NAD83_2011_TM, "WGS84");
  for (const xy of [[1000, 2000], [4000, -3000], [-2500, 6000]]) assert.ok(metresApart(own.forward(xy), viaWgs.forward(xy)) < 1e-6);
});

test("the point cloud's transform: a NAD83(2011) source lands where the frame has it; read without the step it lands a metre off", () => {
  const projection = createProjection(ORIGIN);
  const plan = [{ east: 10, north: 20 }, { east: -300, north: 250 }, { east: 400, north: -350 }];
  // The points' NAD83(2011) coordinates: the frame's lon/lat taken back by PROJ's numbers' inverse (proj4, the fixture's).
  const source = toSource(plan, projection, NAD83_2011_TM, "NAD83(2011)");
  const box = { min: [Math.min(...source.map((p) => p.x)) - 10, Math.min(...source.map((p) => p.y)) - 10], max: [Math.max(...source.map((p) => p.x)) + 10, Math.max(...source.map((p) => p.y)) + 10] };
  const right = planTransform(NAD83_2011_TM, "NAD83(2011)", projection, box, "a.las");
  const wrong = planTransform(NAD83_2011_TM, "WGS 84", projection, box, "a.las");
  source.forEach((p, k) => {
    const got = right.toPlan(p.x, p.y, [0, 0]);
    assert.ok(Math.hypot(got[0] - plan[k].east, got[1] - plan[k].north) < 0.01, `${JSON.stringify(got)} for ${JSON.stringify(plan[k])}`);
    const off = wrong.toPlan(p.x, p.y, [0, 0]);
    assert.ok(Math.hypot(off[0] - plan[k].east, off[1] - plan[k].north) > 0.9, "the old reading, with no step: a metre off");
  });
  assert.throws(() => planTransform(NAD83_2011_TM, undefined, projection, box, "a.las"), /^Error: a\.las: horizontal datum undefined is not one the harness handles/u);
  assert.throws(() => planTransform(NAD83_2011_TM, "NAD83", projection, box, "a.las"), /^Error: a\.las: horizontal datum "NAD83"/u);
  // The transform reads WKT1 with no transformation of its own, as datumOfWkt does (an EPT's srs reaches it without datumOfWkt).
  assert.throws(() => planTransform(WKT2_BOUND, "NAD83(2011)", projection, box, "ept.json"), /^Error: ept\.json: its WKT is BOUNDCRS\[\.\.\.\], not WKT1/u);
  assert.throws(() => planTransform(TM(GEOG_TOWGS), "WGS 84", projection, box, "ept.json"), /^Error: ept\.json: its WKT carries its own TOWGS84 transformation/u);
});

test("an EPT's datum is its fetch's record (sources.json point_cloud.datum), for the folder it names; none, or another folder's, is refused", () => {
  const dir = temporaryDir();
  const placePath = join(dir, "place.json");
  writeFileSync(placePath, "{}");
  mkdirSync(join(dir, "data", "point-cloud"), { recursive: true });
  const folder = join(dir, "data", "point-cloud");
  assert.throws(() => eptDatumOf(placePath, folder), /no sources\.json beside the place file: an EPT's datum is the fetch's record/u);
  const record = (pointCloud) => writeFileSync(join(dir, "sources.json"), JSON.stringify({ point_cloud: pointCloud }));
  record({ folder: "data/point-cloud" });
  assert.throws(() => eptDatumOf(placePath, folder), /records no datum for the point cloud \(point_cloud\.datum\)/u);
  record({ folder: "data/other", datum: { horizontal: "NAD83(2011)", vertical: "NAVD88" } });
  assert.throws(() => eptDatumOf(placePath, folder), /records the point cloud of data\/other, not .*data\/point-cloud/u);
  record({ folder: "data/point-cloud", datum: { horizontal: "NAD83", vertical: "NAVD88" } });
  assert.throws(() => eptDatumOf(placePath, folder), /horizontal datum "NAD83" is not one the harness handles/u);
  record({ folder: "data/point-cloud", datum: { horizontal: "NAD83(2011)", vertical: "NGVD29" } });
  assert.throws(() => eptDatumOf(placePath, folder), /vertical datum "NGVD29" is not one the harness handles/u);
  record({ folder: "data/point-cloud", datum: { horizontal: "NAD83(2011)", vertical: "NAVD88", sources: 3, max_shift_m: 0 } });
  assert.deepEqual(eptDatumOf(placePath, folder), { horizontal: "NAD83(2011)", vertical: "NAVD88" });
});

test("the terrain is read as EPSG:4326 (its GeographicTypeGeoKey); another geographic system refused", () => {
  const dir = temporaryDir();
  const grid = { width: 4, height: 3, left: -30.001, top: 40.001, dx: 0.0005, dy: 0.0005, values: Float32Array.from({ length: 12 }, (_, k) => 10 + k) };
  const good = join(dir, "good.tif");
  writeGeoTiff(good, grid);
  assert.ok(loadTerrainRaster(good).sampleLonLat(-30.00075, 40.00075) != null);
  // The same raster saying NAD83 (4269) in its GeographicTypeGeoKey.
  const bytes = readFileSync(good);
  const key = Buffer.from(new Uint16Array([2048, 0, 1, 4326]).buffer);
  const at = bytes.indexOf(key);
  assert.ok(at > 0);
  bytes.writeUInt16LE(4269, at + 6);
  writeFileSync(join(dir, "nad83.tif"), bytes);
  assert.throws(() => loadTerrainRaster(join(dir, "nad83.tif")), /nad83\.tif: GeographicTypeGeoKey 4269: the terrain is read only as EPSG:4326/u);
});

test("the terrain's vertical datum is its fetch's record (sources.json terrain.vertical_datum), from the catalog; none, or one the harness does not handle, refused", () => {
  const dir = temporaryDir();
  const placePath = join(dir, "place.json");
  writeFileSync(placePath, "{}");
  assert.throws(() => terrainVerticalOf(placePath), /no sources\.json beside the place file/u);
  const record = (sources) => writeFileSync(join(dir, "sources.json"), JSON.stringify(sources));
  record({ point_cloud: { folder: "points" } });
  assert.throws(() => terrainVerticalOf(placePath), /sources\.json: records no vertical datum for the terrain \(terrain\.vertical_datum\): fetch it again/u);
  record({ terrain: { url: "u" } });
  assert.throws(() => terrainVerticalOf(placePath), /records no vertical datum for the terrain \(terrain\.vertical_datum\)/u);
  record({ terrain: { vertical_datum: "NGVD29" } });
  assert.throws(() => terrainVerticalOf(placePath), /sources\.json terrain\.vertical_datum: vertical datum "NGVD29" is not one the harness handles \(NAVD88\)/u);
  record({ terrain: { vertical_datum: "NAVD88" } });
  assert.equal(terrainVerticalOf(placePath), "NAVD88");
});

test("the derive steps refuse a place whose record states no vertical datum for its terrain, named", { timeout: 120_000 }, async () => {
  const runCli = (script, args) => new Promise((done) => {
    execFile(process.execPath, [fileURLToPath(new URL(`../pipeline/${script}`, import.meta.url)), ...args], { maxBuffer: 64 * 2 ** 20 }, (error, stdout, stderr) => done({ code: error ? error.code : 0, output: `${stdout}${stderr}` }));
  });
  const roof = writeRoofPlace(join(temporaryDir(), "roof"));
  const sourcesPath = join(dirname(roof.place), "sources.json");
  const { terrain: _, ...noTerrain } = JSON.parse(readFileSync(sourcesPath, "utf8"));
  writeFileSync(sourcesPath, JSON.stringify(noTerrain));
  const heights = await runCli("derive-heights.mjs", [roof.place, roof.points, `--survey=${roof.survey}`]);
  assert.notEqual(heights.code, 0);
  assert.match(heights.output, /sources\.json: records no vertical datum for the terrain \(terrain\.vertical_datum\)/u);
  const deck = writeDeckPlace(join(temporaryDir(), "deck"));
  rmSync(join(dirname(deck.place), "sources.json"));
  const decks = await runCli("derive-decks.mjs", [deck.place, deck.points, `--survey=${deck.survey}`]);
  assert.notEqual(decks.code, 0);
  assert.match(decks.output, /no sources\.json beside the place file/u);
});

test("a survey states its heights' vertical datum as a code (NAVD88); words are refused", () => {
  const survey = { id: "S", flown: "2024-01-01", vertical_datum: "NAVD88", credit: "c" };
  assert.equal(validateSurvey(survey, "survey.json"), survey);
  assert.throws(() => validateSurvey({ ...survey, vertical_datum: "NAVD88 (GEOID18), metres" }, "survey.json"), /^Error: survey\.json\.vertical_datum: vertical datum "NAVD88 \(GEOID18\), metres" is not one the harness handles \(NAVD88\)/u);
});

test("an EPT's datum, read from its ept-sources: its sources' own datum, every one the same, reprojected to the EPT's srs with no datum shift; else refused", async () => {
  const ept = { srs: { authority: "EPSG", horizontal: "3857", wkt: WEB_MERCATOR } };
  // Two made-up source tiles 400 m square on NAD83(2011), a third far off.
  const tiles = [{ name: "a", box: [800, 1800, 1200, 2200] }, { name: "b", box: [1200, 1800, 1600, 2200] }, { name: "far", box: [90000, 90000, 90400, 90400] }];
  const toEpt = proj4(NAD83_2011_TM, WEB_MERCATOR);
  const [x0, y0] = toEpt.forward([900, 1900]);
  const [x1, y1] = toEpt.forward([1500, 2100]);
  const box = [x0, y0, x1, y1];
  const read = (files) => async (path) => structuredClone(files[path] ?? null);
  const datum = await eptSourcesDatum(ept, box, read(eptSourcesOf(ept, tiles)), "EPT X");
  assert.deepEqual(datum, { horizontal: "NAD83(2011)", vertical: "NAVD88", sources: 2, max_shift_m: 0 });
  // Each source is checked: one of three shifted by a real datum transformation is refused, named, with its shift.
  const c = { name: "c", box: [1000, 1800, 1400, 2200] };
  await assert.rejects(eptSourcesDatum(ept, box, read(eptSourcesOf(ept, [tiles[0], { ...tiles[1], shiftM: [-1.2, 0.6] }, c])), "EPT X"), /^Error: EPT X, source b\.json: its bounds in the EPT lie \(-1\.200, 0\.600\) m from where they fall with no datum shift \(limit 0\.1 m\): the EPT's points are not on their sources' datum unchanged/u);
  await assert.rejects(eptSourcesDatum(ept, box, read(eptSourcesOf(ept, [tiles[0], { ...tiles[1], shiftM: [-1.2, 0.6] }, { ...c, shiftM: [-1.2, 0.6] }])), "EPT X"), /EPT X, source b\.json: its bounds in the EPT lie \(-1\.200, 0\.600\) m/u);
  // Within the limit: the largest shift is recorded, in metres.
  const near = await eptSourcesDatum(ept, box, read(eptSourcesOf(ept, [tiles[0], { ...tiles[1], shiftM: [0.03, -0.04] }, c])), "EPT X");
  assert.equal(near.max_shift_m, 0.05);
  // Sources on two datums (b in a made-up TM on WGS 84, over the same ground).
  await assert.rejects(eptSourcesDatum(ept, box, read(eptSourcesOf(ept, [tiles[0], { name: "b", box: [50150, 19800, 50550, 20200], wkt: SYNTHETIC_TM, compound: SYNTHETIC_COMPOUND }])), "EPT X"), /EPT X: its sources are on 2 datums \(NAD83\(2011\)\/NAVD88, WGS 84\/NAVD88\)/u);
  // Reprojected to another system than the EPT's.
  await assert.rejects(eptSourcesDatum(ept, box, read(eptSourcesOf(ept, [{ ...tiles[0], outSrs: "EPSG:4326" }])), "EPT X"), /EPT X, source a\.json: reprojected to EPSG:4326 \(filters\.reprojection\), the EPT is EPSG:3857/u);
  // A source stating no vertical system.
  await assert.rejects(eptSourcesDatum(ept, box, read(eptSourcesOf(ept, [{ ...tiles[0], compound: NAD83_2011_TM }])), "EPT X"), /EPT X, source a\.json: its WKT names no vertical datum/u);
  // Plain NAD83, no realization.
  const plain = NAD83_2011_TM.replace('DATUM["NAD83 (National Spatial Reference System 2011)"', 'DATUM["North_American_Datum_1983"').replace('AUTHORITY["EPSG","1116"]', 'AUTHORITY["EPSG","6269"]');
  await assert.rejects(eptSourcesDatum(ept, box, read(eptSourcesOf(ept, [{ ...tiles[0], wkt: plain, compound: plain }])), "EPT X"), /horizontal datum "NAD83" is not one the harness handles/u);
  // No source over the box; no manifest (a dry run that read none: null, not a datum).
  await assert.rejects(eptSourcesDatum(ept, box, read(eptSourcesOf(ept, [tiles[2]])), "EPT X"), /EPT X: no source in its ept-sources\/manifest\.json meets the area/u);
  assert.equal(await eptSourcesDatum(ept, box, read({}), "EPT X"), null);
});

test("the derive step reads a LAS tile on the datum its WKT names: a NAD83(2011) tile's points land where the frame has them", async () => {
  const projection = createProjection(ORIGIN);
  const survey = { id: "S", flown: "2024-01-01", vertical_datum: "NAVD88", credit: "c" };
  const gps = gpsTimeOf(survey.flown);
  // Ground returns every 2 m over 60 × 60 m, made up, on a flat terrain at 0 m.
  const plan = [];
  for (let e = -30; e <= 30; e += 2) for (let n = -30; n <= 30; n += 2) plan.push({ east: e, north: n, z: 0, cls: 2, gps });
  const dir = temporaryDir("datum-las");
  const path = join(dir, "tile.las");
  writeLas(path, toSource(plan, projection, NAD83_2011_COMPOUND, "NAD83(2011)"), { wkt: NAD83_2011_COMPOUND });
  const read = async (wktPath) => {
    const got = [];
    await readSurvey({
      projection, survey, sources: { tiles: [wktPath], ept: null },
      surface: { elevationAt: () => 0 }, clip: [[[[-40, -40], [40, -40], [40, 40], [-40, 40]]]],
      add: (east, north) => got.push([east, north]),
    });
    return got;
  };
  const got = await read(path);
  assert.equal(got.length, plan.length);
  const worst = Math.max(...got.map(([e, n], k) => Math.hypot(e - plan[k].east, n - plan[k].north)));
  assert.ok(worst < 0.01, `a NAD83(2011) tile's points land within 1 cm of where they were made (worst ${worst.toFixed(4)} m)`);
  // An EPT holding the same points on NAD83(2011) under Web Mercator's name
  // (as the USGS copies do), read on the datum its fetch recorded.
  const eptDir = join(dir, "ept-folder");
  writeEpt(join(eptDir, "ept"), toSource(plan, projection, WEB_MERCATOR, "NAD83(2011)"));
  const fromEpt = [];
  await readSurvey({
    projection, survey, sources: findSources(eptDir), eptDatum: { horizontal: "NAD83(2011)", vertical: "NAVD88" },
    surface: { elevationAt: () => 0 }, clip: [[[[-40, -40], [40, -40], [40, 40], [-40, 40]]]],
    add: (east, north) => fromEpt.push([east, north]),
  });
  assert.equal(fromEpt.length, plan.length);
  const nearest = ([e, n]) => Math.min(...plan.map((p) => Math.hypot(e - p.east, n - p.north)));
  const worstEpt = Math.max(...fromEpt.map(nearest));
  assert.ok(worstEpt < 0.01, `the EPT's points land within 1 cm of where they were made (worst ${worstEpt.toFixed(4)} m)`);
  // The same tile on another vertical datum than the survey's: refused.
  const other = join(dir, "other.las");
  writeLas(other, toSource(plan, projection, NAD83_2011_COMPOUND, "NAD83(2011)"), { wkt: NAD83_2011_COMPOUND.replace('"NAVD88 height"', '"made-up height"').replace('"North American Vertical Datum 1988",2005,AUTHORITY["EPSG","5103"]', '"made-up datum",2005').replace(',AUTHORITY["EPSG","5703"]]]', ']]') });
  await assert.rejects(read(other), /other\.las: vertical datum "made-up datum" is not one the harness knows/u);
  // A tile whose WKT names no vertical system: refused, named (no exception for it).
  const bare = join(dir, "bare.las");
  writeLas(bare, toSource(plan, projection, NAD83_2011_TM, "NAD83(2011)"), { wkt: NAD83_2011_TM });
  await assert.rejects(read(bare), /bare\.las: its WKT names no vertical datum \(no VERT_DATUM\)/u);
});
