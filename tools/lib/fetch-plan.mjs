// What fetching a place's data involves: the exact requests, commands and
// files (docs/FETCH.md). Pure functions; tools/fetch_place.mjs prints or runs
// the plan.

import { join } from "node:path";


import { ClipType, combine } from "../../pipeline/lib/booleans.mjs";
import { createChunkGrid } from "../../pipeline/lib/chunk-grid.mjs";
import { FRAME_TRANSFORMATION, verticalOfName } from "../../pipeline/lib/datum.mjs";
import { codeAt, lineLon, lineLat, span } from "../../pipeline/lib/quad-grid.mjs";
import { canonicalMultiPolygon, centroid, pointInMultiPolygon } from "../../pipeline/lib/geometry.mjs";
import { createProjection, metresPerDegree } from "../../pipeline/lib/projection.mjs";
import { PLACE_DEFAULTS, placeClip, placeOutlines } from "../../pipeline/lib/place.mjs";
import { levelsOutlineShiftM, surveyMarginM } from "../../pipeline/lib/survey-gaps.mjs";
import { NO_DATA } from "./terrain-pieces.mjs";
import { invariant } from "../../pipeline/lib/util.mjs";

const TERRAIN_IMAGE_SERVER = "https://elevation.nationalmap.gov/arcgis/rest/services/3DEPElevation/ImageServer";
export const TERRAIN_SERVICE = `${TERRAIN_IMAGE_SERVER}/exportImage`;
export const TERRAIN_CATALOG = `${TERRAIN_IMAGE_SERVER}/query`;
// The largest export the 3DEP service advertises: its maxImageWidth and
// maxImageHeight in its description (ImageServer?f=json: 8000 and 8000,
// read 2026-11-10 and again 2026-11-26), the service's own limit, not the
// harness's memory. It holds for each request: a request larger than it
// either way comes in pieces (terrainPieces).
export const MAX_IMAGE_PX = 8000;
// The most pixels the harness asks for in one export. The service refuses
// smaller images than its advertised limit: on 2026-11-18 a 3257 × 2574 px
// (8.38 Mpx) float32 export and a 2900 × 2900 px one failed with HTTP 500
// ("Error exporting image"), while 3257 × 2300 (7.49 Mpx), 3000 × 2400 and
// 4100 × 1000 px came back. Its real limit is not published; this stays
// well under the largest seen to work. A larger request is fetched in
// pieces and joined (tools/lib/terrain-pieces.mjs).
export const MAX_EXPORT_PIXELS = 4_000_000;
// The catalog field holding each raster's name. A survey is found by name:
// the live catalog (2026-11-18) names a survey's raster by the survey alone
// (XX_Example_B23); the form USGS_1M_10_x12y345_XX_Example_B23 is matched
// too.
export const RASTER_NAME_FIELD = "Name";
// 3DEP's seamless coverage is 1/3 arc-second (about 10 m); 1 m lidar exists
// in many places. Pixels are half a terrain grid step, never coarser than
// 1/3 arc-second, so the grid samples whatever detail the source has.
export const ONE_THIRD_ARC_SECOND_DEG = 1 / 10_800;
export const GEOFABRIK = "https://download.geofabrik.de";

// The terrain export for a place (docs/FETCH.md, Terrain, Area): the box
// round everything the pipeline reads terrain for, grown by the survey
// margin the build checks (survey-gaps.mjs surveyMarginM) and one pixel
// (a point read takes the pixel centres round it), in square lon/lat
// pixels, with the bbox snapped to whole pixels. What is read: every chunk
// the clip polygon touches; every T2 cell round the outline (the
// box of its cells, whole: the build meshes the cells built whole); and
// never a sea cell (docs/PLACE.md, sea_area: its water is the water level,
// its survey not needed; land near one reads the survey inside it, and the
// cell round the outline holds that); and every building the place draws, its whole footprint
// (`buildings`: placeBuildings in derive-heights.mjs, centroid in the
// place; the roof step and the build read the ground along the whole
// outline). `buildings` is required: [] says the place has none.
export function terrainRequest(place, buildings) {
  invariant(Array.isArray(buildings), "terrainRequest: the place's buildings are required (placeBuildings: each footprint is read whole); [] for none");
  const projection = createProjection(place.origin);
  const clip = placeClip(place, projection);
  const grid = createChunkGrid(place.chunk_size_m);
  const S = grid.size;
  const chunks = grid.split(clip);
  // A pixel's degrees from the metres a degree north at the origin (projection.mjs).
  const metresPerDegreeNorth = metresPerDegree(place.origin.lat)[1];
  const pixelDeg = Math.min(place.terrain_grid_m / 2 / metresPerDegreeNorth, ONE_THIRD_ARC_SECOND_DEG);
  const pixelM = pixelDeg * metresPerDegreeNorth;
  const marginM = surveyMarginM({ gridM: place.terrain_grid_m, outlineShiftM: levelsOutlineShiftM(place.far_levels) }) + pixelM;
  // Each part's box, plan metres [min_x, min_y, max_x, max_y] (a loop: a
  // large place's footprints hold more points than a call takes arguments).
  const boxOf = (points) => points.reduce((b, [x, y]) => [Math.min(b[0], x), Math.min(b[1], y), Math.max(b[2], x), Math.max(b[3], y)], [Infinity, Infinity, -Infinity, -Infinity]);
  const lonLatBox = ([west, south, east, north]) => [...projection.toPlan([west, south]), ...projection.toPlan([east, north])];
  const outline = placeOutlines(place).flat();
  // The outline's cells: its extreme coordinates out to whole cells (one
  // on a cell edge stays there, as snapToCells).
  const round = cellsRound(outline);
  const cells = lonLatBox([lineLon(16, round.west), lineLat(16, round.south), lineLon(16, round.east), lineLat(16, round.north)]);
  const parts = {
    chunks: [Math.min(...chunks.map(({ x }) => x * S)), Math.min(...chunks.map(({ z }) => -(z + 1) * S)), Math.max(...chunks.map(({ x }) => (x + 1) * S)), Math.max(...chunks.map(({ z }) => -z * S))],
    cells: boxOf([[cells[0], cells[1]], [cells[2], cells[3]]]),
    buildings: buildings.length ? boxOf(buildings.flatMap((b) => b.footprint.flat(2))) : null,
  };
  // The box round some parts, grown by the margin and snapped to whole
  // square lon/lat pixels from its west and south edges.
  const snapped = (boxes) => {
    const [west, south] = projection.toLonLat([Math.min(...boxes.map((b) => b[0])) - marginM, Math.min(...boxes.map((b) => b[1])) - marginM]);
    const [east, north] = projection.toLonLat([Math.max(...boxes.map((b) => b[2])) + marginM, Math.max(...boxes.map((b) => b[3])) + marginM]);
    const width = Math.ceil((east - west) / pixelDeg);
    const height = Math.ceil((north - south) / pixelDeg);
    return { width, height, bbox: [west, south, west + width * pixelDeg, south + height * pixelDeg].map((value) => Number(value.toFixed(9))) };
  };
  const all = Object.values(parts).filter(Boolean);
  const { width, height, bbox } = snapped(all);
  const pieces = requestPieces({ bbox, width, height, pixel_deg: pixelDeg });
  // How far the cells and buildings take the area past the chunks (the
  // same margin round both): metres each side, the size and pieces of the
  // chunks' area alone. Never a limit; said and recorded (docs/FETCH.md).
  const fromChunks = snapped([parts.chunks]);
  const r1 = (value) => Math.round(value * 10) / 10;
  const area = {
    parts: Object.fromEntries(Object.entries(parts).map(([key, box]) => [key, box && box.map((v) => Number(v.toFixed(3)))])),
    beyond_chunks_m: {
      west: r1(parts.chunks[0] - Math.min(...all.map((b) => b[0]))),
      south: r1(parts.chunks[1] - Math.min(...all.map((b) => b[1]))),
      east: r1(Math.max(...all.map((b) => b[2])) - parts.chunks[2]),
      north: r1(Math.max(...all.map((b) => b[3])) - parts.chunks[3]),
    },
    chunks_alone: { size: [fromChunks.width, fromChunks.height], pieces: terrainPieces(fromChunks.width, fromChunks.height).length },
  };
  return { url: exportUrl(bbox, width, height), bbox, width, height, pixel_deg: pixelDeg, margin_m: marginM, pieces, chunks: chunks.map(({ x, z }) => ({ x, z })), parts, area };
}

// What a fetch says of its terrain's area (fetch-flow.mjs): what it holds,
// its size and pieces, and how far the cells and buildings take it past
// the place's chunks.
export function terrainAreaText(terrain, buildingCount) {
  const { beyond_chunks_m: beyond, chunks_alone: alone } = terrain.area;
  return `terrain area: the place's chunks, cells and ${buildingCount} buildings, whole, and ${terrain.margin_m.toFixed(3)} m round them: ` +
    `${terrain.width} × ${terrain.height} px in ${terrain.pieces.length} piece${terrain.pieces.length === 1 ? "" : "s"}; ` +
    `the cells and buildings reach past the chunks by ${beyond.west} m west, ${beyond.south} m south, ${beyond.east} m east and ${beyond.north} m north ` +
    `(the chunks alone: ${alone.size[0]} × ${alone.size[1]} px in ${alone.pieces} piece${alone.pieces === 1 ? "" : "s"})`;
}

// The export request for a lon/lat box of w × h square pixels.
export function exportUrl(box, w, h) {
  const query = [
    `bbox=${box.join(",")}`,
    "bboxSR=4326",
    "imageSR=4326",
    `size=${w},${h}`,
    "format=tiff",
    "pixelType=F32",
    // The service's no data written as NO_DATA and declared; without it,
    // as 0.0 and undeclared (terrain-pieces.mjs NO_DATA).
    `noData=${NO_DATA}`,
    "noDataInterpretation=esriNoDataMatchAny",
    "interpolation=RSP_BilinearInterpolation",
    "compression=None",
    "f=image",
  ].join("&");
  return `${TERRAIN_SERVICE}?${query}`;
}

// A request's pieces (terrainPieces, with its limits) on the request's own
// pixel grid: each with its bbox, those pixels' edges, and its URL. Finer
// than the 9 decimals of the whole (0.2 thousandths of a pixel): see
// terrain-pieces.mjs SEAM_LIMIT_M.
export function requestPieces({ bbox, width, height, pixel_deg: pixelDeg }, limits) {
  return terrainPieces(width, height, limits).map(({ row, col, width: w, height: h }) => {
    const box = [bbox[0] + col * pixelDeg, bbox[3] - (row + h) * pixelDeg, bbox[0] + (col + w) * pixelDeg, bbox[3] - row * pixelDeg].map((value) => Number(value.toFixed(12)));
    return { row, col, width: w, height: h, bbox: box, url: exportUrl(box, w, h) };
  });
}

// A request of width × height pixels cut into pieces the service takes:
// at most `side` pixels either way (MAX_IMAGE_PX) and `pixels` in all
// (MAX_EXPORT_PIXELS). Columns first, as few and as even as fit the side;
// then rows, as few and as even as fit both limits at the widest column.
// Every piece after the first of its row or column starts one pixel
// before the last one's end, so neighbours share a column or a row (the
// join compares them). Row by row from the north-west: [{ row, col,
// width, height }]. One piece, the whole request, where it fits. The
// limits must allow a full-side piece two rows (pixels ≥ 2 · side).
export function terrainPieces(width, height, { side = MAX_IMAGE_PX, pixels = MAX_EXPORT_PIXELS } = {}) {
  // A piece the full side wide must hold two rows (it shares one), within the pixels.
  invariant(side >= 2 && pixels >= 2 * side, `terrainPieces: limits of ${side} px a side and ${pixels} px in all cannot be kept: a piece ${side} px wide needs at least two rows, ${2 * side} px`);
  const runs = (total, most) => {
    if (total <= most) return [[0, total]];
    const step = Math.ceil((total - 1) / Math.ceil((total - 1) / (most - 1)));
    const out = [];
    for (let start = 0; start < total - 1; start += step) out.push([start, Math.min(start + step + 1, total) - start]);
    return out;
  };
  const columns = runs(width, side);
  const widest = Math.max(...columns.map(([, w]) => w));
  const rows = runs(height, Math.min(side, Math.max(2, Math.floor(pixels / widest))));
  return rows.flatMap(([row, h]) => columns.map(([col, w]) => ({ row, col, width: w, height: h })));
}

// The catalog query for a survey's rasters within the terrain bbox: their
// ids, to lock the export to that survey instead of 3DEP's best-available
// mosaic. The ids are not stable, so they are looked up at each fetch and
// never stored. A null survey asks for all intersections for diagnosis.
export function surveyQuery(survey, bbox) {
  const query = [
    `where=${encodeURIComponent(survey === null ? "1=1" : `${RASTER_NAME_FIELD} LIKE '%${survey}%'`)}`,
    `geometry=${bbox.join(",")}`,
    "geometryType=esriGeometryEnvelope",
    "inSR=4326",
    "spatialRel=esriSpatialRelIntersects",
    "outFields=*",
    "returnGeometry=false",
    "f=json",
  ].join("&");
  return `${TERRAIN_CATALOG}?${query}`;
}

export class SurveyMiss extends Error {}

function catalogRows(response, label) {
  invariant(response?.error == null, `3DEP catalog query failed: ${JSON.stringify(response?.error)}`);
  const idField = response?.objectIdFieldName;
  invariant(typeof idField === "string" && Array.isArray(response.features), "3DEP catalog query returned no features list");
  invariant(response.exceededTransferLimit !== true, `3DEP catalog query for ${label} returned only the first ${response.features.length} rasters (exceededTransferLimit); paging is not implemented`);
  return response.features.map(feature => feature.attributes);
}

function acquisitionDate(response, rasters) {
  const dateFields = (response.fields ?? []).filter((field) => field.type === "esriFieldTypeDate");
  if (dateFields.length !== 1) return null;
  const days = rasters.map((attributes) => attributes[dateFields[0].name]).filter(Number.isFinite)
    .map((ms) => new Date(ms).toISOString().slice(0, 10)).sort();
  if (!days.length) return null;
  return days[0] === days.at(-1) ? days[0] : `${days[0]}/${days.at(-1)}`;
}

// An intersection alone establishes neither coverage nor a usable datum.
export function surveyCandidates(response, bbox) {
  const rows = catalogRows(response, "intersecting rasters");
  if (!rows.length) return `3DEP has no intersecting rasters for bbox ${bbox}`;
  return [
    `3DEP rasters intersecting bbox ${bbox} (full coverage unknown):`,
    ...rows.map(row => `  ${row[response.objectIdFieldName]}  ${row[RASTER_NAME_FIELD]}  acquired ${acquisitionDate(response, [row]) ?? "unknown"}  vertical datum ${row.VerticalDatum || "unknown"}`),
  ].join("\n");
}

// The survey's rasters in a catalog query response (an ArcGIS query result:
// objectIdFieldName, fields, features[].attributes). LIKE treats "_" as a
// wildcard and '%<survey>%' also matches longer survey names (…_B23 for
// _B2), so a raster's name must be the survey's or end in "_<survey>". A
// response cut short by the service's record limit (exceededTransferLimit)
// fails: paging is not implemented, and a place's bbox holds a few rasters.
// The acquisition date is known only when the catalog has exactly one date
// field: then it is the range of that field over the rasters (ISO dates),
// else null. vertical: the rasters' heights' vertical datum, from each
// one's VerticalDatum (pipeline/lib/datum.mjs code): a raster stating none,
// one the harness does not handle, or two among the rasters, refused.
export function surveyRasters(response, survey) {
  const rasters = catalogRows(response, `survey "${survey}"`).filter((attributes) => {
    const name = String(attributes?.[RASTER_NAME_FIELD] ?? "");
    return name === survey || name.endsWith(`_${survey}`);
  });
  if (!rasters.length) throw new SurveyMiss(`3DEP has no rasters of survey "${survey}" in this place's bbox`);
  const idField = response.objectIdFieldName;
  const verticals = new Set(rasters.map((attributes) => {
    const where = `3DEP catalog, survey "${survey}", raster ${attributes[idField]}`;
    invariant(typeof attributes.VerticalDatum === "string" && attributes.VerticalDatum.trim() !== "", `${where}: the catalog states no VerticalDatum: the terrain's heights would have no stated vertical datum`);
    return verticalOfName(attributes.VerticalDatum, where);
  }));
  invariant(verticals.size === 1, `3DEP catalog, survey "${survey}": its rasters state ${verticals.size} vertical datums (${[...verticals].join(", ")}): one terrain is on one`);
  const [vertical] = verticals;
  const ids = rasters.map((attributes) => attributes[idField]).sort((a, b) => a - b);
  return { ids, acquisition_date: acquisitionDate(response, rasters), vertical };
}

// An export request (the whole terrain's, or a piece's: anything with a
// url) locked to the given rasters (ArcGIS lock-raster mosaic rule).
export function lockedTerrainUrl(request, ids) {
  const rule = { mosaicMethod: "esriMosaicLockRaster", lockRasterIds: ids };
  return `${request.url}&mosaicRule=${encodeURIComponent(JSON.stringify(rule))}`;
}

// The OSM steps on a region file already in hand (a dated Geofabrik file in
// the cache): read its replication timestamp, cut the clip polygon out with
// osmium into `osmOut`.
export function osmPlan(regionFile, osmOut, { clipPath }) {
  return {
    region_file: regionFile,
    timestamp_command: ["osmium", "fileinfo", "--get=header.option.osmosis_replication_timestamp", regionFile],
    extract_command: [
      "osmium", "extract", "--polygon", clipPath, "--strategy", "smart", "--set-bounds", "--overwrite",
      "--output", osmOut, regionFile,
    ],
  };
}

export const GEOFABRIK_INDEX = `${GEOFABRIK}/index-v1.json`;

// A region is named by its id in Geofabrik's region index (index-v1.json, a
// GeoJSON FeatureCollection whose features carry properties.id,
// properties.urls.pbf and the region polygon): its file's URL is the
// index's, not one made up from the name, so a change in Geofabrik's folder
// layout is followed. Checks that the region exists and contains every
// clip polygon vertex: a wrong region would give an empty extract and a
// featureless place. Returns { name, url } (url: its "-latest" file).
export function checkGeofabrikRegion(index, region, clipPolygon) {
  const feature = index.features.find((candidate) => candidate.properties?.id === region);
  invariant(feature, `Geofabrik's index has no region "${region}": a region is named by its id there (properties.id in ${GEOFABRIK_INDEX}), not by a path`);
  const url = feature.properties.urls?.pbf;
  invariant(typeof url === "string" && url.endsWith("-latest.osm.pbf"), `Geofabrik's index gives region "${region}" no "-latest.osm.pbf" file (urls.pbf: ${url})`);
  const { type, coordinates } = feature.geometry;
  const polygons = (type === "Polygon" ? [coordinates] : coordinates)
    .map((polygon) => polygon.map((ring) => ring.slice(0, -1)));
  const outside = clipPolygon.filter((point) => !pointInMultiPolygon(point, polygons));
  invariant(
    outside.length === 0,
    `The clip polygon is not inside Geofabrik region "${region}" (${feature.properties.name ?? region}): ` +
      `${outside.length} of its points lie outside, e.g. ${outside[0]?.join(", ")}`,
  );
  return { name: feature.properties.name ?? region, url };
}

// A dated Geofabrik region file's name from its URL (docs/FETCH.md, The map
// snapshot): the last part of the path, with no query or fragment, of
// letters, digits, ".", "_" and "-" only, ending in ".osm.pbf", and not a
// "-latest" file. One rule for the name a fetch keeps a file under and the
// name a record may give: what the newest snapshot is kept as, a later
// fetch of the recorded one accepts. `what` says where the URL came from.
export function datedFileName(url, what) {
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error(`${what} is not a URL: ${url}`);
  }
  const file = parsed.pathname.split("/").pop();
  invariant(parsed.search === "" && parsed.hash === "" && /^[A-Za-z0-9._-]+\.osm\.pbf$/u.test(file) && !file.endsWith("-latest.osm.pbf"),
    `${what} names no dated region file (a name of letters, digits, ".", "_" and "-" ending in .osm.pbf, not "-latest", no query): ${url}`);
  return file;
}

// The map snapshot a place's sources.json records (docs/FETCH.md, The map
// snapshot): the dated Geofabrik file its last fetch used, by file name,
// MD5 and replication timestamp; null when it records none. A record that
// names some of them and not the others, or names them in another form, is
// refused, not guessed round.
export function recordedSnapshot(sources) {
  const osm = sources?.osm;
  if (osm == null) return null;
  invariant(osm.provider === "geofabrik", `sources.json records its map from "${osm.provider}", not a Geofabrik file: there is no dated file to fetch again`);
  const fields = { resolved_url: osm.resolved_url, md5: osm.md5, replication_timestamp: osm.replication_timestamp };
  const missing = Object.entries(fields).filter(([, value]) => typeof value !== "string" || value.trim() === "").map(([key]) => key);
  invariant(missing.length === 0, `sources.json records a map snapshot without ${missing.join(", ")} (osm): it cannot be fetched again by checksum`);
  invariant(/^[0-9a-f]{32}$/u.test(fields.md5), `sources.json's osm.md5 is not an MD5 (32 lower-case hex digits): ${fields.md5}`);
  invariant(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/u.test(fields.replication_timestamp), `sources.json's osm.replication_timestamp is not a UTC time (YYYY-MM-DDThh:mm:ssZ): ${fields.replication_timestamp}`);
  return { file: datedFileName(fields.resolved_url, "sources.json's osm.resolved_url"), md5: fields.md5, replication_timestamp: fields.replication_timestamp };
}

// The extract's polygon (docs/FETCH.md): the place's outline and its sea
// area (docs/PLACE.md, sea_area), whose map (its coastline, and what is
// mapped in its water) the build reads to find its sea cells; rings not
// closed. A sea cell needs nothing else fetched: no terrain, no lidar.
export const clipRings = (place) => [...placeOutlines(place), ...(place.sea_area ? [place.sea_area] : [])];
// The extract's record (docs/FETCH.md): its polygon as GeoJSON and, once
// the extract is cut, the extract's SHA-256 (extract_sha256), which the
// build of a place with sea cells checks.
// The polygon is the rings' union: osmium reads the overlapping parts of a
// multipolygon as holes in each other (measured: a sea area drawn round the
// outline cut the outline's own map out of the extract).
export function clipGeoJson(place, extractSha256 = null) {
  const union = clipRings(place).map((ring) => [[ring]]).reduce((all, polygon) => combine(ClipType.Union, all, polygon));
  const polygons = union.map((polygon) => polygon.map((ring) => [...ring, ring[0]]));
  const geometry = polygons.length === 1 ? { type: "Polygon", coordinates: polygons[0] } : { type: "MultiPolygon", coordinates: polygons };
  return { type: "FeatureCollection", ...(extractSha256 ? { extract_sha256: extractSha256 } : {}), features: [{ type: "Feature", properties: { place: place.id }, geometry }] };
}

// A new place.json: origin at the clip polygon's centroid, data files under
// data/, the default terrain grid and chunk size.
// terrainSurvey: the place's terrain_survey (docs/PLACE.md), or null.
// waterLevel: the place's water level in metres, or "none" (no water
// drawn): required, a new place states it (docs/PLACE.md, water_level_m).
export function skeletonPlace(id, displayName, clipPolygon, { waterLevel, terrainSurvey = null } = {}) {
  if (waterLevel === undefined) throw new Error("a new place states its water level: --water-level <metres> or --water-level none (no water drawn)");
  // Work in metres around the first point, which keeps the arithmetic precise.
  const local = createProjection({ lon: clipPolygon[0][0], lat: clipPolygon[0][1] });
  const [ring] = canonicalMultiPolygon([[clipPolygon.map((point) => local.toPlan(point))]])[0];
  const toDegrees = (plan) => local.toLonLat(plan).map((value) => Number(value.toFixed(7)));
  const [lon, lat] = toDegrees(centroid([[ring]]));
  return {
    id,
    display_name: displayName,
    origin: { lon, lat },
    clip_polygon: clipPolygon,
    osm: `data/${id}.osm.pbf`,
    terrain: "data/terrain.tif",
    terrain_grid_m: PLACE_DEFAULTS.terrain_grid_m,
    chunk_size_m: PLACE_DEFAULTS.chunk_size_m,
    water_level_m: waterLevel,
    ...(terrainSurvey ? { terrain_survey: terrainSurvey } : {}),
  };
}

// --- A place box on whole T2 cells ----------------------------------------

// T2 cells per degree, as
// pipeline/lib/quad-grid.mjs counts them.
const CELLS_A_DEGREE = 2 ** 16 / 180;
// A coordinate within this many cells of a cell edge is on it (floating
// point: (-30.3 + 180) · 400 is not exactly a whole number).
const ON_EDGE_CELLS = 1e-6;
// The cell edge (its index, `offset` 180 for longitude, 90 for latitude)
// at or past a coordinate, rounding with `round` (Math.floor west and
// south, Math.ceil east and north); a coordinate on an edge is on it.
// wide: how many of the narrowest cells wide these are, in whose numbers the answer is.
function cellIndexOf(value, offset, round, wide = 1) {
  const cells = (value + offset) * CELLS_A_DEGREE / wide;
  const nearest = Math.round(cells);
  return (Math.abs(cells - nearest) < ON_EDGE_CELLS ? nearest : round(cells)) * wide;
}

// The lines of the box round some points ([lon, lat]) grown outward to whole
// cells (quad-grid.mjs lineLon and lineLat, level 16), and the most columns of
// cells a row of it has. Where rows are of cells of several widths, its sides
// are on lines of the widest, which are lines of the others too.
function cellsRound(points) {
  const [lons, lats] = [0, 1].map((k) => points.map((p) => p[k]));
  const [south, north] = [cellIndexOf(Math.min(...lats), 90, Math.floor), cellIndexOf(Math.max(...lats), 90, Math.ceil)];
  const spans = [south, Math.max(south, north - 1)].map((row) => span(16, Math.min(2 ** 16 - 1, row))), widest = Math.max(...spans);
  const narrowest = south < 2 ** 15 && north > 2 ** 15 ? 1 : Math.min(...spans);
  const [west, east] = [cellIndexOf(Math.min(...lons), 180, Math.floor, widest), cellIndexOf(Math.max(...lons), 180, Math.ceil, widest)];
  return { west, south, east, north, columns: (east - west) / narrowest };
}

/**
 * The box round `points` ([lon, lat] pairs) grown outward to whole 8-digit
 * T2 cells (docs/FETCH.md, A place on the T2 grid): a place
 * made of whole cells, so its world tree's cells (docs/WORLD.md) are whole
 * too. A side already on a cell edge stays there. Returns { clip_polygon
 * (its four corners, south-west first, counter-clockwise), cells: {
 * south_west, north_east (their codes), columns, rows }, width_m, height_m,
 * area_km2 } (sizes at the box's middle latitude, by the place projection).
 */
export function snapToCells(points) {
  invariant(Array.isArray(points) && points.length >= 2 && points.every((p) => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite)), "snapToCells: give at least two [lon, lat] points");
  const lons = points.map((p) => p[0]);
  const lats = points.map((p) => p[1]);
  invariant(Math.max(...lons)>Math.min(...lons) && Math.max(...lats)>Math.min(...lats), "snapToCells: the points span no width or no height");
  const { west: i0, south: j0, east: i1, north: j1, columns } = cellsRound(points);
  invariant(i1 > i0 && j1 > j0, "snapToCells: the points span no width or no height");
  const lon = (i) => lineLon(16,i);
  const lat = (j) => lineLat(16,j);
  const [west, east, south, north] = [lon(i0), lon(i1), lat(j0), lat(j1)];
  const projection = createProjection({ lon: (west + east) / 2, lat: (south + north) / 2 });
  const [x0, y0] = projection.toPlan([west, south]);
  const [x1, y1] = projection.toPlan([east, north]);
  const round3 = (value) => Math.round(value * 1000) / 1000;
  return {
    clip_polygon: [[west, south], [east, south], [east, north], [west, north]],
    cells: { south_west: codeAt(i0/span(16,j0),j0), north_east: codeAt(i1/span(16,j1-1)-1,j1-1), columns, rows: j1 - j0 },
    width_m: round3(x1 - x0),
    height_m: round3(y1 - y0),
    area_km2: round3(((x1 - x0) * (y1 - y0)) / 1e6),
  };
}

export function attribution(place, { pointCloud = null, inventory = null } = {}) {
  const structures = inventory
    ? `
## Inventory of structures

${inventory.credit}. ${inventory.licence}
File fetched: ${inventory.url}. Its size, SHA-256, last-modified time and
the date fetched are in sources.json.
`
    : "";
  const lidar = pointCloud
    ? `
## Lidar point cloud

${pointCloud.credit ?? `NOT KNOWN TO THE HARNESS: the point cloud's publisher and credit. Its host is not one the fetch tool knows (EPT_PUBLISHERS in tools/lib/fetch-flow.mjs); add the credit and licence its publisher gives before sharing anything made from it.`}
Copy fetched: ${pointCloud.ept_url}. The nodes fetched, their area and the
date are in sources.json.
`
    : "";
  return `# Data attribution: ${place.display_name}

## OpenStreetMap

Map data © OpenStreetMap contributors, available under the Open Database
License (ODbL) 1.0: https://www.openstreetmap.org/copyright

In ODbL terms, the place's OSM extract, chunk records and catalog are
derived databases, and a game built from them is a Produced Work. Private
use needs nothing more. A Produced Work used publicly must carry this
attribution, and the derived database it was made from must then be offered
under the ODbL (share-alike); a derived database shared publicly must
itself be under the ODbL.

Extract: Geofabrik (https://download.geofabrik.de); region, file checksum and
OSM snapshot time are in sources.json.

## Elevation

U.S. Geological Survey, 3D Elevation Program (3DEP), via the 3DEP Elevation
ImageServer. USGS data is in the public domain; please credit "USGS 3D
Elevation Program". The exact request and its date are in sources.json.
${lidar}${structures}`;
}

// sources.json: what was requested and when. `fetched` holds the values only
// a real fetch knows (dates, checksums, sizes, the OSM snapshot time, the
// terrain survey's acquisition date, the point cloud's nodes). terrain.url
// never carries a survey lock's raster ids. `osm.extract_command` is the
// command as recorded: paths relative to the place's folder, the region file
// under `<cache>` (wherever the fetch kept it), so the record names no
// machine's folders. `harness` is the harness commit that fetched.
// What the record names as the terrain's transformation (sources.json terrain.transformation).
export const TERRAIN_TRANSFORMATION = `${FRAME_TRANSFORMATION}: the 3DEP service's own, from its NAD83 rasters to the EPSG:4326 export`;

export function sourcesRecord(place, terrain, osm, fetched) {
  const record = {
    place_id: place.id,
    harness: fetched.harness ?? null,
    osm: {
      provider: "geofabrik",
      // The region's "-latest" file as Geofabrik's index gives it.
      url: fetched.osm_url,
      // The dated file this fetch used (the recorded snapshot, or the one
      // "-latest" led to with --latest-snapshot), and its .md5.
      resolved_url: fetched.osm_resolved_url,
      md5_url: fetched.osm_md5_url,
      region_bytes: fetched.osm_region_bytes ?? null,
      extract_command: osm.extract_command.join(" "),
      md5: fetched.osm_md5,
      replication_timestamp: fetched.osm_replication_timestamp,
      downloaded_at: fetched.osm_downloaded_at,
      // Whether this run found the region file already in its cache.
      from_cache: fetched.osm_from_cache ?? false,
    },
    terrain: {
      provider: "usgs-3dep",
      url: terrain.url,
      bbox: terrain.bbox,
      size: [terrain.width, terrain.height],
      pixel_deg: terrain.pixel_deg,
      // Its pieces (terrainPieces): each piece's bbox, size and first row
      // and column, and what the join found on the pixels each shares with
      // the pieces before it (null for one piece: nothing shared).
      pieces: terrain.pieces.map((p) => ({ bbox: p.bbox, size: [p.width, p.height], first_row: p.row, first_column: p.col })),
      seams: fetched.terrain_seams ?? null,
      // What the area holds, and how far its cells and buildings take it
      // past the place's chunks (terrainRequest area).
      area: terrain.area,
      bytes: fetched.terrain_bytes ?? null,
      requested_at: fetched.terrain_requested_at,
      // The survey the export was locked to, by name (its raster ids change).
      survey: fetched.terrain_survey,
      // The service's transformation from its NAD83 rasters to the export's
      // EPSG:4326: the one that defines the build's frame (pipeline/lib/datum.mjs).
      transformation: TERRAIN_TRANSFORMATION,
      // The vertical datum its heights are on, as the catalog states it for
      // the survey's rasters (pipeline/lib/datum.mjs code; null only in a dry
      // run that read no catalog, which has no total): what the derive steps
      // read it on (pipeline/lib/terrain-raster.mjs terrainVerticalOf).
      vertical_datum: fetched.terrain_vertical_datum ?? null,
    },
  };
  if (fetched.point_cloud) record.point_cloud = fetched.point_cloud;
  // The public inventory of structures and its pin (fetch-flow.mjs fetchStructureInventory).
  if (fetched.structure_inventory) record.structure_inventory = fetched.structure_inventory;
  return record;
}
