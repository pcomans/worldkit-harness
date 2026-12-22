// The synthetic world-tree place with the roof shapes' buildings
// (world-place.mjs, { sloped: true }) and a made-up point cloud of them: one
// LAS tile in a made-up Transverse Mercator (point-cloud.mjs), its roofs
// as SLOPED_BUILDINGS give them; a survey description beside it.

import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { createProjection } from "../../pipeline/lib/projection.mjs";
import { ORIGIN } from "./world-place.mjs";
import { SLOPED_BUILDINGS, ground, writeWorldPlace } from "./world-place.mjs";
import { SYNTHETIC_COMPOUND, gpsTimeOf, scenePoints, toSource, writeLas } from "./point-cloud.mjs";
import { FLOWN, SURVEY } from "./roof-place.mjs";

// A building's lowest outline ground: the plane rises east and north.
const lowestOf = (b) => ground(b.box[0], b.box[1]);

/** Writes the place, its point cloud (dir/points) and survey (dir/survey.json): { place, root, points, survey }. */
export function writeSlopedPlace(dir) {
  const { place, root } = writeWorldPlace(dir, { sloped: true });
  const projection = createProjection(ORIGIN);
  const gps = gpsTimeOf(FLOWN);
  const scene = scenePoints(SLOPED_BUILDINGS.map((b) => ({ ...b, roof: (e, n) => b.roof(e, n), lowest: lowestOf(b) })), ground, gps);
  const points = join(dir, "points");
  mkdirSync(points, { recursive: true });
  writeLas(join(points, "tile.las"), toSource(scene, projection, SYNTHETIC_COMPOUND), { wkt: SYNTHETIC_COMPOUND });
  writeFileSync(join(dir, "survey.json"), `${JSON.stringify(SURVEY, null, 1)}\n`);
  writeFileSync(join(dir, "sources.json"), `${JSON.stringify({ terrain: { vertical_datum: "NAVD88" } }, null, 1)}\n`);
  return { place, root, points, survey: join(dir, "survey.json") };
}
