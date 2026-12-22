// The synthetic world-tree place with the roof tests' buildings
// (world-place.mjs, { roofs: true }) and a made-up point cloud of them
// (point-cloud.mjs): two LAS tiles in a made-up Transverse Mercator (the
// east cell's buildings, split between them; one keeps its WKT in an EVLR)
// and a binary EPT in Web Mercator (the west building, and the first
// building's points again, which lie inside a tile and must not be read
// twice), with noise and withheld returns high over the first building.
// A survey description beside it, outside the point folder.

import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { createProjection } from "../../pipeline/lib/projection.mjs";
import { ORIGIN } from "./world-place.mjs";
import { ROOF_BUILDINGS, ground, writeWorldPlace } from "./world-place.mjs";
import { SYNTHETIC_COMPOUND, WEB_MERCATOR, gpsTimeOf, scenePoints, toSource, writeEpt, writeLas } from "./point-cloud.mjs";

export const FLOWN = "2024-05-02";
export const SURVEY = { id: "SYNTHETIC_SURVEY_A", flown: FLOWN, vertical_datum: "NAVD88", credit: "Made-up survey for the tests." };

// A building's lowest outline ground: the plane rises east and north, so
// its south-west corner (the fixture's ground there is the plane).
const lowestOf = (b) => ground(b.box[0], b.box[1]);

/**
 * Writes the place (dir/place.json, its tree dir/world), the point cloud
 * (dir/points) and the survey (dir/survey.json). Options: shift (metres
 * added to every height of the point cloud: a survey on another datum),
 * eptShift (metres added to the EPT's alone, or a function of the point's
 * index giving them: one source on another datum, or on two), eptGround
 * (how many ground returns of the west building's scene the EPT keeps),
 * flown (the day the survey file says). Returns { place, root, points,
 * survey, counts } (counts: roof returns written per building key).
 */
export function writeRoofPlace(dir, { shift = 0, eptShift = 0, eptGround = Infinity, flown = FLOWN } = {}) {
  const { place, root } = writeWorldPlace(dir, { roofs: true });
  const projection = createProjection(ORIGIN);
  const gps = gpsTimeOf(FLOWN);
  const scene = (list) => scenePoints(list.map((b) => ({ ...b, lowest: lowestOf(b) })), ground, gps).map((p) => ({ ...p, z: p.z + shift }));
  const east = ROOF_BUILDINGS.filter((b) => b.box[0] > 0);
  const west = ROOF_BUILDINGS.filter((b) => b.box[0] < 0);
  const first = scene(east.filter((b) => b.box[1] < 120));
  const second = scene(east.filter((b) => b.box[1] > 120));
  // Noise (class 7) and withheld returns 30 m over a quarter of w50's
  // roof: read, they would count among its roof returns (the end-to-end
  // test pins w50's roof_points to the returns written).
  const w50 = ROOF_BUILDINGS.find((b) => b.id === 50);
  const junk = [];
  for (let e = 25.25; e < 34; e += 1) for (let n = 103.25; n < 108; n += 1) {
    junk.push({ east: e, north: n, z: lowestOf(w50) + 39 + shift, cls: 7, gps }, { east: e + 0.5, north: n, z: lowestOf(w50) + 40 + shift, cls: 1, withheld: true, gps });
  }
  const points = join(dir, "points");
  mkdirSync(points, { recursive: true });
  writeLas(join(points, "tile-a.las"), toSource([...first, ...junk], projection, SYNTHETIC_COMPOUND), { wkt: SYNTHETIC_COMPOUND, evlr: true });
  writeLas(join(points, "tile-b.las"), toSource(second, projection, SYNTHETIC_COMPOUND), { wkt: SYNTHETIC_COMPOUND });
  // The EPT: the west building, and w50's points again (inside tile a).
  const again = scene([w50]);
  // eptGround: how many of the west scene's ground returns the EPT keeps
  // (a thin source: its ground hard to check, its roofs all there).
  let kept = 0;
  const thinned = scene(west).filter((p) => p.cls !== 2 || (kept += 1) <= eptGround);
  writeEpt(join(points, "ept"), toSource([...thinned, ...again].map((p, k) => ({ ...p, z: p.z + (typeof eptShift === "function" ? eptShift(k) : eptShift) })), projection, WEB_MERCATOR));
  writeFileSync(join(dir, "survey.json"), `${JSON.stringify({ ...SURVEY, flown }, null, 1)}\n`);
  // The fetch's record beside the place file: the terrain's vertical datum,
  // and the datum the EPT's points are on (made up on the frame's), which
  // the derive steps read them on.
  writeFileSync(join(dir, "sources.json"), `${JSON.stringify({ terrain: { vertical_datum: "NAVD88" }, point_cloud: { folder: "points", datum: { horizontal: "WGS 84", vertical: "NAVD88" } } }, null, 1)}\n`);
  // The roof returns of each building inside its outline shrunk 1 m (the
  // cells it is read on), as written once.
  const counts = {};
  for (const b of ROOF_BUILDINGS) {
    const [x0, y0, x1, y1] = b.box;
    counts[`w${b.id}`] = scene([b]).filter((p) => p.cls === 1 && p.east > x0 + 1 && p.east < x1 - 1 && p.north > y0 + 1 && p.north < y1 - 1).length;
  }
  return { place, root, points, survey: join(dir, "survey.json"), counts };
}
