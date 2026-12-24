// The map extract's record (docs/FETCH.md): the polygon the fetch cut the
// extract to and the extract's SHA-256, written with it to
// data/clip.geojson beside place.json. Read by the sea area (build-slice.mjs)
// and by the piers (piers.mjs), so both know what the extract holds.

import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

import { fileDigest } from "./file-inventory.mjs";
import { invariant } from "./util.mjs";

/**
 * The record beside a place file: { path, polygons ([lon, lat] polygons)
 * } when it is there, readable and the record of `osmPath`; { path,
 * missing: true } when there is none; { path, error } (what is wrong, said
 * as the build says it) otherwise.
 */
export function readExtractRecord(placePath, osmPath) {
  const path = join(dirname(resolve(placePath)), "data", "clip.geojson");
  if (!existsSync(path)) return { path, missing: true };
  let json;
  let polygons;
  try {
    json = JSON.parse(readFileSync(path, "utf8"));
    invariant(json?.type === "FeatureCollection" && Array.isArray(json.features), "not a FeatureCollection");
    polygons = json.features.flatMap(({ geometry } = {}, k) => {
      invariant(["Polygon", "MultiPolygon"].includes(geometry?.type), `feature ${k}'s geometry is ${geometry?.type ?? JSON.stringify(geometry)}, not a Polygon or MultiPolygon`);
      return geometry.type === "Polygon" ? [geometry.coordinates] : geometry.coordinates;
    });
  } catch (error) {
    return { path, error: `the map extract's record ${path} cannot be read: ${error.message}; the fetch writes it (tools/fetch_place.mjs)` };
  }
  const sha = fileDigest(osmPath);
  if (json.extract_sha256 !== sha) return { path, error: `the map extract's record ${path} is not the record of the extract ${osmPath}: it names ${json.extract_sha256 == null ? "no extract" : `the extract of SHA-256 ${json.extract_sha256}`}, this one's is ${sha}; fetch the place again (tools/fetch_place.mjs writes both)` };
  return { path, polygons };
}
