// Local plan frame around a place origin: the one projection of the harness.
//
// Plan coordinates are [east, north] in metres from the origin: an
// equirectangular projection on the WGS84 ellipsoid, with the origin
// latitude's two radii of curvature. North is M(lat0)·Δlat (the meridional
// radius), east N(lat0)·cos(lat0)·Δlon (the prime-vertical radius times
// cos(lat0)); metresPerDegree gives both, and every other place that turns
// degrees into metres (tile sizes, pixel sizes, the view tools) calls it.
// The game's EarthFrame.metres_per_degree is its one copy in GDScript; both
// are held to one table (tests/fixtures/projection-cases.json).
//
// It is true at the origin and drifts away from the origin's parallel:
// east-west lengths at Δnorth from it come out too long by about
// tan|lat0|·Δnorth/M0 (north) or too short (south); north-south lengths stay
// within about 15 ppm at 10 km. Measured against GeographicLib (the
// projection-ellipsoid record): within 1 / 5 / 10 km of the origin at most
// 61 / 365 / 852 ppm at 37.8°, 135 / 813 / 1,900 at 60°, 443 / 2,666 / 6,243
// at 80°, under 1 ppm at the equator; at the 84 km size limit (docs/KNOWN_LIMITATIONS.md)
// about 1.0 % at 37.8° and 2.3 % at 60° (from the same model). The world is
// still self-consistent (OSM, terrain, clip polygon and typed content all go
// through this one projection); typed metres fit the map best near the
// origin.
// World coordinates follow Godot: +X east, +Y up, -Z north, so world
// [x, z] = [east, -north].
// Plan lives inside a build: what the harness stores or ships of a place on
// the Earth (pieces, accepts' patches, the tree's lists, the roof heights'
// outline digests, drive.json) is [lon, lat], read through this projection,
// and its readers decode tiles by their address (quad-grid.mjs tileLonLat).
// Not yet: decks.json's plan line digests and cells (docs/DECKS.md; its
// method version names the frame they were measured in).

/** WGS84: semi-major axis a (m) and flattening f. */
export const WGS84 = Object.freeze({ a: 6_378_137, f: 1 / 298.257223563 });
const E2 = WGS84.f * (2 - WGS84.f);
const DEG = Math.PI / 180;
// Longitudes wrap at 180° (PHP-251): a difference, or a longitude, into
// [-180, 180). Only a value outside it is moved, so every other value is
// exactly as before (no float rounding added to a place's plan).
const wrap = (d) => (d >= 180 ? d - 360 * Math.floor((d + 180) / 360) : d < -180 ? d + 360 * Math.ceil((-180 - d) / 360) : d);

/**
 * Metres a degree at latitude `lat` (degrees) on WGS84: [east, north], east
 * N(lat)·cos(lat)·π/180, north M(lat)·π/180.
 */
export function metresPerDegree(lat) {
  if (!Number.isFinite(lat) || Math.abs(lat) > 90) throw new Error(`metresPerDegree: latitude ${lat} is not one`);
  const s = Math.sin(lat * DEG);
  const w = 1 - E2 * s * s;
  return [(WGS84.a / Math.sqrt(w)) * Math.cos(lat * DEG) * DEG, ((WGS84.a * (1 - E2)) / (w * Math.sqrt(w))) * DEG];
}

// origin: { lon, lat }, already validated with the place.
export function createProjection(origin) {
  const lon0 = origin.lon;
  const lat0 = origin.lat;
  const [kEast, kNorth] = metresPerDegree(lat0);
  return {
    origin: { lon: lon0, lat: lat0 },
    toPlan([lon, lat]) {
      if (!Number.isFinite(lon)) throw new Error(`projection: longitude ${lon} is not a number`);
      return [kEast * wrap(lon - lon0), kNorth * (lat - lat0)];
    },
    toLonLat([east, north]) {
      return [wrap(lon0 + east / kEast), lat0 + north / kNorth];
    },
  };
}
