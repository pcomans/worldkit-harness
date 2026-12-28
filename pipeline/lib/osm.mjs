// Reads an OSM file (.osm XML or .pbf) through `osmium export`, which assembles
// way and multipolygon-relation geometry. Returns one entry per OSM object:
//   { source_key: "w123", tags, point: [e,n] | null, line: [[e,n],...] | null, area: multipolygon | null }
// in plan coordinates, sorted by source key. Closed ways can carry both views;
// classification decides which one a feature uses. A line has consecutive
// repeated points removed, so a way whose nodes all coincide has a line of
// one point (the build lists it as skipped).
//
// osmium builds no area for an invalid polygon or multipolygon (for example a
// self-intersecting ring or unclosed outer ways), so such an object reaches the
// pipeline with no area view and is not listed in the manifest's `skipped`.
// Run `osmium export --show-errors` on the input to see them.

import { applyRoadSurveys } from "./road-surveys.mjs";
import { keepOffBanks, measureStreetRoom } from "./street-room.mjs";
import { spawnSync } from "node:child_process";
import { closeSync, mkdtempSync, openSync, readSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { StringDecoder } from "node:string_decoder";

import { compareSourceKeys, invariant } from "./util.mjs";

const PREFIX = { node: "n", way: "w", relation: "r" };

// A file's lines, read a megabyte at a time.
function* fileLines(path) {
  const fd = openSync(path, "r");
  try {
    const buffer = Buffer.alloc(2 ** 20);
    const decoder = new StringDecoder("utf8");
    let rest = "";
    for (let read; (read = readSync(fd, buffer)) > 0;) {
      const lines = (rest + decoder.write(buffer.subarray(0, read))).split("\n");
      rest = lines.pop();
      yield* lines;
    }
    rest += decoder.end();
    if (rest) yield rest;
  } finally {
    closeSync(fd);
  }
}

// osmium's GeoJSON text sequence, one feature per line. osmium writes it to a
// temporary file, read line by line, so the export is never one string in
// memory however large the place.
function* exportGeoJsonSeq(osmPath) {
  const dir = mkdtempSync(join(tmpdir(), "worldkit-osm-"));
  try {
    const output = join(dir, "features.geojsonseq");
    const result = spawnSync("osmium", ["export", "--attributes=type,id", "--output-format=geojsonseq", `--output=${output}`, osmPath], {
      encoding: "utf8",
      stdio: ["ignore", "ignore", "pipe"],
    });
    if (result.error?.code === "ENOENT") throw new Error("osmium not found: install osmium-tool (brew install osmium-tool)");
    if (result.error) throw new Error(`osmium export failed: ${result.error.message}`);
    invariant(result.status === 0, `osmium export failed: ${result.stderr.trim()}`);
    yield* fileLines(output);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function sortedTags(properties) {
  return Object.fromEntries(Object.keys(properties)
    .filter((key) => !key.startsWith("@"))
    .sort()
    .map((key) => [key, String(properties[key])]));
}

function projectLine(coordinates, projection) {
  const line = [];
  for (const coordinate of coordinates) {
    const point = projection.toPlan(coordinate);
    const last = line.at(-1);
    if (!last || last[0] !== point[0] || last[1] !== point[1]) line.push(point);
  }
  return line;
}

function projectArea(geometry, projection) {
  const polygons = geometry.type === "Polygon" ? [geometry.coordinates] : geometry.coordinates;
  return polygons.map((polygon) => polygon.map((ring) => ring.map((point) => projection.toPlan(point))));
}

export function readOsmFeatures(osmPath, projection, surveys) {
  return readOsmExport(exportGeoJsonSeq(osmPath), projection, surveys);
}

/**
 * A place's map as the build reads it, for whoever goes by the width a street
 * is drawn at: a street is no wider than its ground allows. raster: the
 * place's survey (terrain-raster.mjs loadPlaceTerrain), before any correction.
 */
export function readPlaceMap(place, projection, raster) {
  const features = readOsmFeatures(place.osm, projection, place.road_surveys);
  keepOffBanks(features, (p) => raster.sampleLonLat(...projection.toLonLat(p)));
  return features;
}

// The looks batch already holds osmium's export of the joined map.
export function readOsmExport(lines, projection, surveys = []) {
  const roads = [];
  const sources = new Map();
  for (const rawLine of lines) {
    const line = rawLine.replace(/^\u001e/u, "").trim();
    if (!line) continue;
    const feature = JSON.parse(line);
    const properties = feature.properties ?? {};
    const prefix = PREFIX[properties["@type"]];
    invariant(prefix && Number.isInteger(properties["@id"]), "osmium export feature lacks @type/@id");
    const sourceKey = `${prefix}${properties["@id"]}`;
    const entry = sources.get(sourceKey) ?? { source_key: sourceKey, tags: sortedTags(properties), point: null, line: null, area: null };
    const geometry = feature.geometry;
    if (geometry?.type === "Point") entry.point = projection.toPlan(geometry.coordinates);
    else if (geometry?.type === "LineString") {
      if (surveys.length && entry.tags.highway) roads.push({ id: sourceKey, tags: entry.tags, line: geometry.coordinates });
      else entry.line = projectLine(geometry.coordinates, projection);
    }
    else if (geometry?.type === "Polygon" || geometry?.type === "MultiPolygon") entry.area = projectArea(geometry, projection);
    sources.set(sourceKey, entry);
  }
  applyRoadSurveys(roads, surveys);
  for (const { id, tags, line } of roads) Object.assign(sources.get(id), { tags, line: projectLine(line, projection) });
  measureStreetRoom([...sources.values()]);
  return [...sources.values()].sort((a, b) => compareSourceKeys(a.source_key, b.source_key));
}
