// The synthetic place (tests/fixtures/synthetic) for the real build
// (pipeline/build-slice.mjs), written by the one writer of it
// (tests/helpers.mjs syntheticPlace) with a larger raster: the real build
// meshes every cell it builds whole, so the raster covers the place's
// cells and 10 m round them (the synthetic raster covers the outline only,
// which the chunk build's tests of its raster checks rely on). The car
// starts on the service road w209 in START_CELL.

import { execFile } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { cellOf } from "../../pipeline/lib/quad-grid.mjs";
import { syntheticPlace } from "../helpers.mjs";
import { ORIGIN } from "./synthetic/place.mjs";
import { markMadeUp } from "./made-up.mjs";

const BUILD = fileURLToPath(new URL("../../pipeline/build-slice.mjs", import.meta.url));
// The raster: the T2 cells the build builds whole (two, 16/54612/47331 and
// 16/54613/47331: plan x -312 m to 156 m, y -170 m to 136 m) and their
// 10 m margin, in 2 m pixels.
export const SLICE_EXTENT = Object.freeze({ halfEastM: 330, halfNorthM: 300, pixelM: 2 });
/** The cell (8 digits, no "+") holding the car's start road w209, north-east of the origin. */
export const START_CELL = cellOf(ORIGIN.lat + 0.001, ORIGIN.lon + 0.001).replace("+", "");

/**
 * Writes the place into dir: terrain.tif and place.json (syntheticPlace's,
 * with `extent`, default SLICE_EXTENT), and with `osm(text)` a copy of the
 * map changed by it. Returns the place file's path.
 */
export function writeSliceSynthetic(dir, { osm, extent = SLICE_EXTENT, ...options } = {}) {
  mkdirSync(dir, { recursive: true });
  const place = syntheticPlace(dir, { ...options, extent });
  if (osm) {
    const copy = join(dir, "place.osm");
    writeFileSync(copy, osm(readFileSync(place.osm, "utf8")));
    place.osm = copy;
  }
  writeFileSync(join(dir, "place.json"), `${JSON.stringify(place, null, 1)}\n`);
  markMadeUp(dir, "tests/fixtures/slice-synthetic.mjs");
  return join(dir, "place.json");
}

/** Runs the real build on the synthetic place: { code, output } (stdout and stderr). */
export const buildSlice = (place, out, args = []) => execBuild(place, out, [`--start=${START_CELL}`, ...args]);

/** Runs the real build on a place: { code, output } (stdout and stderr). */
export function execBuild(place, out, args) {
  return new Promise((done) => {
    execFile(process.execPath, [BUILD, place, out, ...args], { maxBuffer: 64 * 2 ** 20 },
      (error, stdout, stderr) => done({ code: error ? error.code : 0, output: `${stdout}${stderr}` }));
  });
}
