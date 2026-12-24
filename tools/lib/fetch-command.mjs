import { cacheRoot, stageDownload } from "../../pipeline/lib/shared-cache.mjs";
// The fetch's command line (tools/fetch_place.mjs, docs/FETCH.md): its
// arguments, the run it asks for, and what it prints. `network(options)`
// makes the io that reaches the network (networkIo; a test gives one that
// reaches its own server): a download's, and a dry run's source of answers.

import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { parseArgs } from "node:util";

import { loadPlace, validatePlace } from "../../pipeline/lib/place.mjs";
import { dryRunIo, fetchPlace, networkIo } from "./fetch-flow.mjs";
import { backUpInputs } from "./inputs-backup.mjs";
import { shellWord } from "./shell-word.mjs";
import { skeletonPlace, snapToCells } from "./fetch-plan.mjs";

// The most a dry run may read: indexes, checksums, EPT hierarchy files.
export const DRY_RUN_READ_BYTES = 64 * 1024 * 1024;

// root: the repository root. log: where lines go. Returns what it printed
// last (the dry run's total, or the bytes downloaded); throws on a refusal.
export async function fetchCommand(argv, { root, network = networkIo, log = console.log }) {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      "dry-run": { type: "boolean" },
      download: { type: "boolean" },
      "max-bytes": { type: "string" },
      cache: { type: "string" },
      ept: { type: "string" },
      geofabrik: { type: "string" },
      new: { type: "string" },
      name: { type: "string" },
      clip: { type: "string" },
      "place-dir": { type: "string" },
      "snap-to-cells": { type: "boolean" },
      "latest-snapshot": { type: "boolean" },
      "latest-inventory": { type: "boolean" },
      "terrain-survey": { type: "string" },
      "water-level": { type: "string" },
    },
  });
  if (Boolean(values["dry-run"]) === Boolean(values.download)) {
    throw new Error("Say what this run does: --dry-run (nothing downloaded) or --download --max-bytes <n> (a real download, at most n bytes), exactly one.");
  }
  if (values["dry-run"] && values["max-bytes"] != null) throw new Error("--max-bytes limits a download; a --dry-run downloads nothing: drop one of them");
  let maxBytes = null;
  if (values.download) {
    maxBytes = Number(values["max-bytes"]);
    if (!Number.isSafeInteger(maxBytes) || maxBytes <= 0) throw new Error("--download needs --max-bytes <n>: the most this run may download, in bytes, a positive whole number");
  }
  if (!values.geofabrik) throw new Error("--geofabrik <region> is required: the region's id in Geofabrik's index (index-v1.json)");

  let placePath;
  let place;
  let newPlace = null;
  if (values.new) {
    if (!values.clip || !values.name) throw new Error("--new needs --name and --clip");
    placePath = join(values["place-dir"] ? resolve(values["place-dir"]) : join(root, "places", values.new), "place.json");
    if (values.download && existsSync(placePath)) throw new Error(`${placePath} exists already: fetch it as an existing place (give its place.json), it is not overwritten`);
    let clip = values.clip.trim().split(/\s+/u).map((pair) => pair.split(",").map(Number));
    if (values["snap-to-cells"]) {
      const snapped = snapToCells(clip);
      clip = snapped.clip_polygon;
      log(`snapped to T2 cells ${snapped.cells.south_west} to ${snapped.cells.north_east}: ${snapped.cells.columns} × ${snapped.cells.rows} cells, ${snapped.width_m} × ${snapped.height_m} m, ${snapped.area_km2} km²`);
    }
    const water = values["water-level"];
    if (water !== undefined && water !== "none" && !(water.trim() !== "" && Number.isFinite(Number(water)))) throw new Error(`--water-level takes the water level in metres or none, not ${JSON.stringify(water)}`);
    newPlace = skeletonPlace(values.new, values.name, clip, { waterLevel: water === undefined || water === "none" ? water : Number(water), terrainSurvey: values["terrain-survey"] ?? null });
    place = { ...newPlace, osm: resolve(dirname(placePath), newPlace.osm), terrain: resolve(dirname(placePath), newPlace.terrain) };
  } else {
    if (positionals.length !== 1) throw new Error("usage: fetch_place.mjs <place.json> --geofabrik <region> (--dry-run | --download --max-bytes <n>)");
    if (values["snap-to-cells"] || values["terrain-survey"] || values["place-dir"] || values["water-level"] !== undefined) throw new Error("--snap-to-cells, --terrain-survey, --place-dir and --water-level are for --new; edit an existing place's place.json instead");
    placePath = resolve(positionals[0]);
    place = loadPlace(placePath);
  }
  validatePlace(place, { files: false, path: placePath });

  // A dry run reads the network's small answers through a metered io of its own.
  const io = values["dry-run"]
    ? dryRunIo({ root, meta: network({ root, maxBytes: DRY_RUN_READ_BYTES }), log })
    : network({ root, maxBytes });
  const commit = spawnSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" });
  const harness = commit.status === 0 ? commit.stdout.trim() : null;
  const cacheDir = values.cache ? resolve(values.cache) : join(cacheRoot(), "geofabrik");
  const run = (placePath,place) => fetchPlace({
    root, place, placePath, newPlace, region: values.geofabrik, latestSnapshot: Boolean(values["latest-snapshot"]), latestInventory: Boolean(values["latest-inventory"]), harness,
    cacheDir,
    eptUrl: values.ept ?? null,
  }, io);
  if (values.download) {
    io.pinDownloads = true;
    await stageDownload(placePath, staged => {
      const recipe = newPlace ? {...newPlace, osm:resolve(dirname(staged),newPlace.osm),
        terrain:resolve(dirname(staged),newPlace.terrain)} : loadPlace(staged);
      return run(staged,recipe);
    });
    backUpInputs(placePath, cacheDir, log);
  } else await run(placePath,place);
  let last;
  if (values.download) last = `downloaded ${io.downloaded()} bytes of the ${maxBytes} this run allowed`;
  else {
    const plan = io.plan();
    if (plan.bytes == null) {
      const why = [...plan.unplanned];
      if (plan.unsized.length) why.push(`${plan.unsized.length} of ${plan.files} downloads of unknown size (e.g. ${plan.unsized.slice(0, 3).join(", ")})`);
      throw new Error(`the dry run has no byte total:\n${why.join("\n")}\nRepeat the dry run with\nnode tools/fetch_place.mjs ${argv.map(shellWord).join(" ")}`);
    }
    last = `the dry run's total: ${plan.bytes} bytes against --max-bytes${plan.bound ? ", an upper bound" : ""}: ${plan.downloads} bytes in ${plan.files} downloads${plan.bound ? " (a terrain export counted at most, by its pixels in whole 256-pixel tiles and 64 KiB of header)" : ""} ` +
      `and ${plan.read} bytes of indexes, checksums and descriptions, which a download reads and counts again`;
  }
  log(last);
  return last;
}
