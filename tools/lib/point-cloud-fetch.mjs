// What fetching a place's point cloud involves (docs/FETCH.md, Point
// cloud): the area the derive steps and wall fit read, and the nodes of a survey's
// Entwine Point Tiles (EPT) copy that hold it. Pure functions apart from
// the hierarchy reader handed in; tools/lib/fetch-flow.mjs runs the plan.

import { createRequire } from "node:module";

import { datumOfWkt } from "../../pipeline/lib/datum.mjs";
import { pointInMultiPolygon } from "../../pipeline/lib/geometry.mjs";
import { SEEN_MARGIN_M, STATION_M, deckWays, stationsOf } from "../../pipeline/lib/decks.mjs";
import { placeBuildings } from "../../pipeline/lib/derive-heights.mjs";
import { readOsmFeatures } from "../../pipeline/lib/osm.mjs";
import { eptNodeBounds } from "../../pipeline/lib/point-cloud.mjs";
import { placeClip } from "../../pipeline/lib/place.mjs";
import { createProjection } from "../../pipeline/lib/projection.mjs";
import { findStructures } from "../../pipeline/lib/structures.mjs";
import { readAsDrawn } from "../../pipeline/lib/passages.mjs";
import { invariant } from "../../pipeline/lib/util.mjs";

const require = createRequire(import.meta.url);
const proj4 = require("proj4");

// Points along each edge of the lon/lat box when it is taken into the
// EPT's coordinate system, so a system whose lines of constant lon or lat
// are curved still gets a box holding the whole area.
const EDGE_SAMPLES = 32;

function enclosingBox(boxes) {
  invariant(boxes.length > 0, "no area for the point cloud");
  return [
    Math.min(...boxes.map((b) => b[0])), Math.min(...boxes.map((b) => b[1])),
    Math.max(...boxes.map((b) => b[2])), Math.max(...boxes.map((b) => b[3])),
  ];
}

/**
 * The area for wall fitting and the height and deck measurements, as
 * one lon/lat box [west, south, east, north] enclosing all the terrain
 * exports (every chunk the place touches and the coverage margin),
 * every building the place draws whole (centroid
 * in the place: its whole footprint is read), and every structure way's
 * stations in the place grown by its half width, SEEN_MARGIN_M (the
 * no-ground corridor) and half a station (the station's reach along the
 * line). Reads the place's OSM extract (place.osm, absolute).
 * Returns { bbox, parts: { terrain, buildings, decks } } (each part's box,
 * or null where it has none).
 */
export function pointCloudArea(place, terrainBoxes) {
  const projection = createProjection(place.origin);
  const clip = placeClip(place, projection, { round: true, validate: true });
  const boxOf = (points) => {
    if (points.length === 0) return null;
    // One at a time: a call takes only so many arguments, and a city has more points.
    let [west, south, east, north] = [Infinity, Infinity, -Infinity, -Infinity];
    for (const [x, y] of points) [west, south, east, north] = [Math.min(west, x), Math.min(south, y), Math.max(east, x), Math.max(north, y)];
    return [...projection.toLonLat([west, south]), ...projection.toLonLat([east, north])];
  };
  const buildingPoints = placeBuildings(place, projection, clip).flatMap((b) => b.footprint.flat(2));
  // The map as the build reads it (passages.mjs readAsDrawn).
  const features = readAsDrawn([...readOsmFeatures(place.osm, projection, place.road_surveys)], clip).features;
  const deckPoints = [];
  for (const d of deckWays(features, findStructures(features))) {
    const grow = d.width_m / 2 + SEEN_MARGIN_M + STATION_M / 2;
    for (const { p } of stationsOf(d.feature.line)) {
      if (!pointInMultiPolygon(p, clip)) continue;
      deckPoints.push([p[0] - grow, p[1] - grow], [p[0] + grow, p[1] + grow]);
    }
  }
  const parts = { terrain: enclosingBox(terrainBoxes), buildings: boxOf(buildingPoints), decks: boxOf(deckPoints) };
  const bbox = enclosingBox(Object.values(parts).filter(Boolean)).map((value) => Number(value.toFixed(9)));
  return { bbox, parts };
}

/**
 * A lon/lat box [west, south, east, north] in an EPT's coordinate system
 * (its srs.wkt), as [minX, minY, maxX, maxY]: the box round its edges,
 * each sampled EDGE_SAMPLES times.
 */
export function eptBoxOf(ept, bbox) {
  invariant(typeof ept?.srs?.wkt === "string" && ept.srs.wkt !== "", "the EPT names no srs.wkt: its coordinates cannot be placed");
  invariant(Array.isArray(ept.bounds) && ept.bounds.length === 6, "the EPT has no bounds");
  const toEpt = proj4("WGS84", ept.srs.wkt);
  const [w, s, e, n] = bbox;
  const points = [];
  for (let k = 0; k <= EDGE_SAMPLES; k += 1) {
    const t = k / EDGE_SAMPLES;
    points.push([w + (e - w) * t, s], [w + (e - w) * t, n], [w, s + (n - s) * t], [e, s + (n - s) * t]);
  }
  const xy = points.map((p) => toEpt.forward(p));
  return [Math.min(...xy.map((p) => p[0])), Math.min(...xy.map((p) => p[1])), Math.max(...xy.map((p) => p[0])), Math.max(...xy.map((p) => p[1]))];
}

// How far any one of an EPT's sources' bounds may lie from where its own
// bounds fall in the EPT with no datum shift (metres): the bounds come from
// the points, the reprojected box from its corners, and they agree to under
// half a millimetre (measured on a USGS copy's 16 sources, 2026-12-04); a datum
// transformation moves them by a metre or more (NAD83(2011) to WGS 84).
export const EPT_SOURCE_SHIFT_LIMIT_M = 0.1;

/**
 * The datum an EPT's points are on (pipeline/lib/datum.mjs; docs/FETCH.md,
 * Point cloud): its own srs names only the system it was written in, and a
 * copy reprojected with a null datum operation (the USGS copies: PDAL to
 * EPSG:3857 by EPSG:9774) keeps its sources' datum under that name. Read
 * from its ept-sources: manifest.json, and the metadata of every source
 * whose bounds meet `box` (the EPT's coordinates). Each must name its
 * horizontal and vertical datum in its WKT, all the same; each must have
 * been reprojected to the EPT's srs (filters.reprojection); and the
 * sources' bounds in the EPT must lie where their own bounds fall with no
 * datum shift (each one within EPT_SOURCE_SHIFT_LIMIT_M). read(path)
 * gives a file under the EPT's folder as JSON, or null where none was read
 * (a dry run): then null. Returns { horizontal, vertical, sources (how
 * many were read), max_shift_m (the largest source's shift, metres) }, or
 * refuses naming `where`.
 */
export async function eptSourcesDatum(ept, box, read, where) {
  const manifest = await read("ept-sources/manifest.json");
  if (manifest == null) return null;
  invariant(Array.isArray(manifest), `${where}: its ept-sources/manifest.json is not a list of sources`);
  const meets = manifest.filter((source) => Array.isArray(source?.bounds) && source.bounds.length === 6
    && source.bounds[0] <= box[2] && source.bounds[3] >= box[0] && source.bounds[1] <= box[3] && source.bounds[4] >= box[1]);
  invariant(meets.length > 0, `${where}: no source in its ept-sources/manifest.json meets the area: its datum cannot be read`);
  const eptSrs = `${ept.srs?.authority}:${ept.srs?.horizontal}`;
  const datums = new Map();
  let maxShift = 0;
  for (const source of meets) {
    const at = `${where}, source ${source.metadataPath}`;
    const meta = await read(`ept-sources/${source.metadataPath}`);
    if (meta == null) return null;
    const las = meta.metadata?.["readers.las"];
    const srs = las?.srs;
    invariant(typeof srs?.wkt === "string" && srs.wkt !== "", `${at}: its metadata names no srs.wkt`);
    const datum = datumOfWkt(srs.compoundwkt || srs.wkt, at);
    datums.set(`${datum.horizontal}/${datum.vertical}`, datum);
    const reprojection = (meta.pipeline ?? []).find((stage) => stage?.type === "filters.reprojection");
    invariant(reprojection?.out_srs === eptSrs, `${at}: reprojected to ${reprojection?.out_srs ?? "nothing"} (filters.reprojection), the EPT is ${eptSrs}`);
    // Its own bounds taken to the EPT with no datum shift (proj4 between
    // the two systems applies none: tests/datum.test.mjs).
    const toEpt = proj4(srs.wkt, ept.srs.wkt);
    const corners = [[las.minx, las.miny], [las.maxx, las.miny], [las.minx, las.maxy], [las.maxx, las.maxy]];
    invariant(corners.flat().every(Number.isFinite), `${at}: its metadata gives no bounds (minx, miny, maxx, maxy)`);
    const xy = corners.map((c) => toEpt.forward(c));
    const [x0, x1] = [Math.min(...xy.map((p) => p[0])), Math.max(...xy.map((p) => p[0]))];
    const [y0, y1] = [Math.min(...xy.map((p) => p[1])), Math.max(...xy.map((p) => p[1]))];
    const shift = [(source.bounds[0] + source.bounds[3]) / 2 - (x0 + x1) / 2, (source.bounds[1] + source.bounds[4]) / 2 - (y0 + y1) / 2];
    invariant(Math.hypot(...shift) <= EPT_SOURCE_SHIFT_LIMIT_M, `${at}: its bounds in the EPT lie (${shift.map((v) => v.toFixed(3)).join(", ")}) m from where they fall with no datum shift (limit ${EPT_SOURCE_SHIFT_LIMIT_M} m): the EPT's points are not on their sources' datum unchanged, and the harness reads them on no other`);
    maxShift = Math.max(maxShift, Math.hypot(...shift));
  }
  invariant(datums.size === 1, `${where}: its sources are on ${datums.size} datums (${[...datums.keys()].sort().join(", ")}): its points are on no one datum`);
  const [datum] = datums.values();
  return { horizontal: datum.horizontal, vertical: datum.vertical, sources: meets.length, max_shift_m: Number(maxShift.toFixed(3)) };
}

/**
 * The EPT's data nodes holding any point of `box` (in the EPT's own
 * coordinates, [minX, minY, maxX, maxY]; heights not limited): every node
 * with points whose cube meets the box across. Walks the hierarchy from
 * its root file: a key whose count is -1 has its own hierarchy file, read
 * with `hierarchy(key)` (an async function returning that file's JSON)
 * only where its cube meets the box. The nodes split the points between
 * them, coarse nodes holding a thin sample of a wide cube, so the nodes
 * reach beyond the box and hold more points than it.
 * Returns { nodes: [{ key, points }], hierarchy_files: [keys read] }, by key.
 */
export async function planEptNodes(ept, box, hierarchy) {
  invariant(ept.hierarchyType == null || ept.hierarchyType === "json", `EPT hierarchyType ${ept.hierarchyType}: only json is read`);
  invariant(["laszip", "binary"].includes(ept.dataType), `EPT dataType ${ept.dataType}: only laszip and binary are read`);
  const meets = (key) => {
    const b = eptNodeBounds(ept, key);
    return b.min[0] < box[2] && b.max[0] > box[0] && b.min[1] < box[3] && b.max[1] > box[1];
  };
  const nodes = new Map();
  const files = [];
  // A file's entries are its own node and nodes inside it, deeper down: a
  // file naming anything else (a loop back up, a stranger) is refused, so
  // the walk only goes down and ends.
  const within = (key, fileKey) => {
    const [d, x, y, z] = key.split("-").map(Number);
    const [fd, fx, fy, fz] = fileKey.split("-").map(Number);
    const shift = 2 ** (d - fd);
    return d >= fd && Math.floor(x / shift) === fx && Math.floor(y / shift) === fy && Math.floor(z / shift) === fz;
  };
  const read = async (fileKey) => {
    files.push(fileKey);
    const body = await hierarchy(fileKey);
    invariant(body && typeof body === "object", `EPT hierarchy file ${fileKey}.json is not a JSON object`);
    const deeper = [];
    for (const [key, count] of Object.entries(body)) {
      invariant(/^\d+-\d+-\d+-\d+$/u.test(key) && Number.isInteger(count), `EPT hierarchy file ${fileKey}.json: entry ${key}: ${count}`);
      invariant(within(key, fileKey), `EPT hierarchy file ${fileKey}.json names ${key}, which is not inside its node`);
      if (!meets(key)) continue;
      if (count === -1 && key !== fileKey) deeper.push(key);
      else if (count > 0) nodes.set(key, count);
    }
    for (const key of deeper) await read(key);
  };
  await read("0-0-0-0");
  const byKey = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
  return { nodes: [...nodes.entries()].sort(([a], [b]) => byKey(a, b)).map(([key, points]) => ({ key, points })), hierarchy_files: files.sort(byKey) };
}

// The node's data file name for the EPT's data type.
export const nodeFile = (ept, key) => `${key}.${ept.dataType === "laszip" ? "laz" : "bin"}`;
