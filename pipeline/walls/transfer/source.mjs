// Keep the identifiers independent of the local installation and output path.
import fs from "node:fs";
import { dirname, join, resolve } from "node:path";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { readExtractRecord } from "../../lib/extract-record.mjs";
import { terrainAreas } from "../../lib/place.mjs";
import { readTerrainGrid } from "../../lib/terrain-raster.mjs";
import { readOsmFeatures } from "../../lib/osm.mjs";
import { createProjection } from "../../lib/projection.mjs";

function fingerprint(path, expected) {
  const hash = createHash("sha256");
  const chunk = Buffer.allocUnsafe(1024 * 1024);
  const fd = fs.openSync(path, "r");
  try {
    let n;
    while ((n = fs.readSync(fd, chunk))) hash.update(chunk.subarray(0, n));
  } finally {
    fs.closeSync(fd);
  }
  const actual = hash.digest("hex");
  if (expected != null && expected !== actual)
    throw Error("Changed source " + path);
  return actual;
}

// The ordinary builder decides which areas share a survey. Keep their
// separate bounds for sampling and include every raster in replay identity.
export function terrainInputs(place, record) {
  return terrainAreas(place).map(({ name, place: region }) => {
    const data = name == null ? record.terrain : record.terrain.areas?.[name];
    if (!data) throw Error("Missing terrain survey for " + name);
    if (name != null && (!data.vertical_datum || data.vertical_datum !== record.terrain.vertical_datum))
      throw Error("Terrain datum mismatch for " + name);
    const { bbox, sha256, bytes } = data;
    return { name, file: region.terrain, bbox, sha256, bytes };
  });
}

export function placeIdentity(placePath) {
  const base = dirname(resolve(placePath));
  const sources = join(base, "sources.json");
  const place = JSON.parse(fs.readFileSync(placePath));
  const record = JSON.parse(fs.readFileSync(sources));
  const osm = resolve(base, place.osm);
  const points = resolve(base, record.point_cloud.folder);
  const clip = readExtractRecord(placePath, osm);
  if (clip.error || clip.missing)
    throw Error(clip.error || "Missing extract record " + clip.path);
  const [terrain, ...areas] = terrainInputs(place, record).map(
    ({ name, file, sha256, bytes }) => {
      const path = resolve(base, file);
      if (bytes != null && bytes !== fs.statSync(path).size)
        throw Error("Terrain size differs from sources.json for " + path);
      return [name, fingerprint(path, sha256)];
    },
  );
  return {
    place: fingerprint(placePath),
    source: fingerprint(sources),
    origin: place.origin,
    clip: fingerprint(clip.path),
    osm: fingerprint(osm, record.osm.extract_sha256),
    terrain: terrain[1],
    ...(areas.length && { areaTerrain: Object.fromEntries(areas) }),
    ept: fingerprint(join(points, "ept.json")),
    nodes: fingerprint(
      join(points, "nodes.json"),
      record.point_cloud.manifest_sha256,
    ),
  };
}

export function bridgeOutlines(file, { origin, osm }) {
  if (!osm || !Number.isFinite(origin?.lat) || !Number.isFinite(origin?.lon))
    throw Error("Missing capture identity");
  fingerprint(file, osm);
  const outlines = [];
  for (const f of readOsmFeatures(file, createProjection(origin))) {
    if (f.tags.man_made === "bridge" && f.area)
      outlines.push({ key: f.source_key, area: f.area });
  }
  return outlines;
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  const [action, file] = process.argv.slice(2);
  if (action === "grid") {
    // Use the same geographic frame, raster tie point and no-data interpretation as the place.
    const { value, ...grid } = readTerrainGrid(file);
    console.log(JSON.stringify(grid));
  } else if (action === "bridges") {
    const identity = JSON.parse(fs.readFileSync(0));
    console.log(JSON.stringify(bridgeOutlines(file, identity)));
  } else if (action === "identity")
    console.log(JSON.stringify(placeIdentity(file)));
  else throw Error("Expected grid TERRAIN, identity PLACE or bridges OSM");
}
