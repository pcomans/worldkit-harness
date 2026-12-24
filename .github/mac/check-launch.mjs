import { readFileSync } from "node:fs";

/** Refuses a launch that did not open one release, stand the player on its ground and draw it whole. */
export function checkLaunch(log, picture) {
  const lines = log.replaceAll(/\x1b\[[0-9;]*m/g, "");
  const error = lines.match(/^.*(?:\bERROR\b|panicked at).*$/m);
  if (error) throw new Error(error[0]);
  if (lines.match(/ release [0-9a-f]{64}$/gm)?.length !== 1) throw new Error("Expected the app to open one release");
  for (const mark of ["ground under the player", "trees and textures too"])
    if (!lines.includes("load: " + mark)) throw new Error("The app never logged: " + mark);
  if (picture.subarray(1, 4).toString() !== "PNG") throw new Error("Expected a picture of the start");
}

if (import.meta.main) checkLaunch(readFileSync(process.argv[2], "utf8"), readFileSync(process.argv[3]));
