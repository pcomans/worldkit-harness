// The synthetic place (place.json beside this file): an origin in open ocean
// (no real place), a pentagonal clip polygon and the hand-written place.osm.
// Its terrain.tif is written by terrain.mjs, not committed.

import { fileURLToPath } from "node:url";

import { loadPlace } from "../../../pipeline/lib/place.mjs";
import { createProjection } from "../../../pipeline/lib/projection.mjs";

export const PLACE_PATH = fileURLToPath(new URL("./place.json", import.meta.url));
export const ORIGIN = loadPlace(PLACE_PATH).origin;

// A ring authored in plan metres, as [lon, lat] for a place's clip_polygon.
export function planRingToLonLat(ring) {
  const projection = createProjection(ORIGIN);
  return ring.map((point) => projection.toLonLat(point).map((value) => Number(value.toFixed(9))));
}
