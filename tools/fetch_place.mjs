#!/usr/bin/env node
// [Get a place's data] Fetches a place's map and terrain data, and its point cloud with --ept.
//
// Fetches a place's OSM and terrain data, and with --ept its point cloud
// (docs/FETCH.md).
//
//   node tools/fetch_place.mjs <place.json> --geofabrik <region id> (--dry-run | --download --max-bytes <n>) \
//     [--latest-snapshot] [--cache <folder>] [--ept <url of ept.json>]
//   node tools/fetch_place.mjs --new <id> --name "<display name>" --clip="<lon>,<lat> <lon>,<lat> ..." \
//     --water-level <metres|none> [--place-dir <folder>] [--snap-to-cells] [--terrain-survey <survey>] --geofabrik <region id> --latest-snapshot ...
//
// Nothing is downloaded unless the run says so: --dry-run runs every step,
// reading the network's small answers (indexes, checksums, sizes) and local
// files, and downloads nothing; it ends with the bytes a download would
// count against --max-bytes, or fails saying why it has no total. --download
// downloads, and needs --max-bytes, the most this run may download.
// Exactly one of the two. The map snapshot is the one the place's
// sources.json records, unless --latest-snapshot asks for Geofabrik's
// newest (docs/FETCH.md, The map snapshot). The steps are
// tools/lib/fetch-command.mjs's.

import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { fetchCommand } from "./lib/fetch-command.mjs";

fetchCommand(process.argv.slice(2), { root: resolve(dirname(fileURLToPath(import.meta.url)), "..") }).catch((error) => {
  console.error(error.message);
  process.exit(1);
});
