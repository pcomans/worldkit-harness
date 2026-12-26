// The fetch sequence for a place (docs/FETCH.md), run against an io layer:
// networkIo really downloads and writes; dryRunIo records and logs what each
// step would do and touches neither the network nor the place's files. Both
// run the same steps and the same checks.

import { createHash } from "node:crypto";
import { copyFileSync, createReadStream, createWriteStream, existsSync, linkSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join, relative, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";

import { acquiredFiles } from "../../pipeline/lib/shared-cache.mjs";
import { classify } from "../../pipeline/lib/classify.mjs";
import { INVENTORY_READERS, recordedInventory } from "../../pipeline/lib/deck-inventory.mjs";
import { placeBuildings } from "../../pipeline/lib/derive-heights.mjs";
import { placeClip, terrainAreas } from "../../pipeline/lib/place.mjs";
import { readOsmFeatures } from "../../pipeline/lib/osm.mjs";
import { createProjection } from "../../pipeline/lib/projection.mjs";
import { checkSurveyBounds, loadTerrainRaster } from "../../pipeline/lib/terrain-raster.mjs";
import { fileDigest } from "../../pipeline/lib/file-inventory.mjs";
import { invariant, prettyJson, stableJson } from "../../pipeline/lib/util.mjs";
import {
  GEOFABRIK_INDEX,
  attribution,
  checkGeofabrikRegion,
  clipGeoJson,
  clipRings,
  MAX_EXPORT_PIXELS,
  MAX_IMAGE_PX,
  lockedTerrainUrl,
  datedFileName,
  osmPlan,
  recordedSnapshot,
  sourcesRecord,
  SurveyMiss,
  surveyCandidates,
  surveyQuery,
  surveyRasters,
  terrainAreaText,
  terrainRequest,
} from "./fetch-plan.mjs";
import { catalogFromFeatures, mergeCatalog } from "./catalog.mjs";
import { backedUpBytes, restoreRegion } from "./inputs-backup.mjs";
import { NO_DATA, joinPieces, pieceName } from "./terrain-pieces.mjs";
import { eptBoxOf, eptSourcesDatum, nodeFile, planEptNodes, pointCloudArea } from "./point-cloud-fetch.mjs";

// An extract of a real place has buildings or highways. One with neither came
// from the wrong region or clip polygon, and would build an empty world.
function assertPlaceContent(features) {
  invariant(
    features.some((feature) => ["building", "road", "steps"].includes(classify(feature)?.kind)),
    "The OSM data has no buildings and no highways: wrong Geofabrik region or clip polygon?",
  );
}

// A file the run replaces is fetched or made under its staged name (the
// same folder, ".part" before its extension, so tools still read its
// format), checked there, and renamed over the old one only when every
// step has passed, just before sources.json is written; the point-cloud
// folder likewise as a whole (data/point-cloud.part). A failed run removes
// what it staged and leaves the old files and folder with the old record.
export const stagedPath = (path) => path.replace(/(\.[^./]+)?$/u, (ext) => `.part${ext}`);

// What a dry run could not find out stops its byte total: said, and kept
// for its summary (dryRunIo unplanned). A real run never gets here unknowing.
const cannotPlan = (io, why) => {
  invariant(io.dryRun, `the fetch went on without knowing: ${why}`);
  io.unplanned(why);
};

// The Geofabrik region file (docs/FETCH.md, The map snapshot), kept in the
// cache under its own dated name (datedFileName: one rule for the name
// kept and the name recorded). With `pinned` (recordedSnapshot, the place's
// sources.json): that dated file, from the cache when the file of that name
// there has its MD5, else fetched from beside the region's "-latest" file,
// whose .md5 there must be the recorded MD5. Only Geofabrik answering that
// the .md5 is gone (HTTP 404 or 410) is "no longer given": then the inputs
// backup's copy is taken, if one is set and holds it, by the same MD5, and
// without one the refusal says a newer snapshot is taken only on request;
// any other failure is reported as itself. Without `pinned` (--latest-snapshot): the dated file "-latest"
// leads to today. A download is checked against its .md5 before it takes
// its name. A file in the cache under the old "-latest" naming is never
// used; a fetch that would download names such files and says to rename
// one if it is the snapshot. latestUrl: the region's "-latest" file from
// Geofabrik's index (null in a dry run without the index). Returns { file
// (the local path), in_hand (it is on disk now), url (the dated file's),
// md5_url, bytes, md5, from_cache, downloaded_at }.
export async function fetchRegionFile(io, { latestUrl, pinned = null, cacheDir }) {
  const folderOf = (url) => url.slice(0, url.lastIndexOf("/") + 1);
  const fromCache = (file, url, md5) => {
    // A cached file's download time is its file's, not this run's.
    const downloadedAt = io.modified(file);
    io.note(`${basename(file)}: already in the cache with MD5 ${md5} (downloaded ${downloadedAt}), not downloaded again`);
    return { file, in_hand: true, url, md5_url: url && `${url}.md5`, bytes: io.size(file), md5, from_cache: true, downloaded_at: downloadedAt };
  };
  const notInHand = (file, url, why) => {
    cannotPlan(io, why);
    return { file, in_hand: false, url, md5_url: url && `${url}.md5`, bytes: null, md5: pinned?.md5 ?? null, from_cache: false, downloaded_at: null };
  };
  // Files under the old naming (`<region>-latest.osm.pbf`), never read by MD5 here.
  const oldNamed = () => io.list(cacheDir).filter((name) => name.endsWith("-latest.osm.pbf"));
  const renameHint = (name, md5) => {
    const old = oldNamed();
    return old.length ? `; the cache holds ${old.join(", ")} under the old naming: if one is this snapshot (MD5 ${md5}), rename it to ${name}` : "";
  };
  // What the cache holds under the dated name: nothing, or a file whose own
  // MD5 is not the one wanted, said as exactly that.
  let cachedMd5 = null;
  const notCached = (name) => (cachedMd5 == null ? `${name} is not in the cache` : `the cache's ${name} has MD5 ${cachedMd5}, not the snapshot's`);
  let url;
  let name;
  let expectedMd5;
  if (pinned) {
    name = pinned.file;
    const file = join(cacheDir, name);
    url = latestUrl == null ? null : `${folderOf(latestUrl)}${pinned.file}`;
    cachedMd5 = io.exists(file) ? await io.md5(file) : null;
    if (cachedMd5 === pinned.md5) return fromCache(file, url, pinned.md5);
    if (url == null) return notInHand(file, url, `the recorded snapshot: ${notCached(name)}, and without Geofabrik's index its URL is not known${renameHint(pinned.file, pinned.md5)}`);
    let text;
    try {
      text = await io.getText(`${url}.md5`);
    } catch (error) {
      if (error.status === 404 || error.status === 410) {
        const bytes = backedUpBytes(name);
        if (bytes != null) {
          io.note(`${name}: Geofabrik no longer gives it (${error.message}); taking the inputs backup's copy (WK_INPUTS_REMOTE)`);
          await io.restore(name, file, {
            bytes,
            check: async (part) => {
              const md5 = await io.md5(part);
              invariant(md5 === pinned.md5, `the inputs backup's ${name} has MD5 ${md5}, the place records ${pinned.md5}: it is not the recorded snapshot`);
            },
          });
          // As from the cache: rclone keeps the file's own download time.
          return { file, in_hand: !io.dryRun, url, md5_url: `${url}.md5`, bytes, md5: pinned.md5, from_cache: true, downloaded_at: io.dryRun ? null : io.modified(file) };
        }
        throw new Error(`the recorded map snapshot ${pinned.file} (MD5 ${pinned.md5}, ${pinned.replication_timestamp}): ${notCached(name)}, and Geofabrik no longer gives it (${error.message})${process.env.WK_INPUTS_REMOTE ? ", and the inputs backup (WK_INPUTS_REMOTE) does not hold it" : ""}: it cannot be fetched again${renameHint(pinned.file, pinned.md5)}. A newer snapshot is taken only on request: --latest-snapshot`);
      }
      throw new Error(`the .md5 of the recorded map snapshot ${pinned.file} could not be read (${error.message}); ${notCached(name)}`);
    }
    if (text == null) return notInHand(file, url, `the .md5 of the recorded ${pinned.file} was not read`);
    expectedMd5 = text.trim().split(/\s+/u)[0];
    invariant(expectedMd5 === pinned.md5, `Geofabrik's ${pinned.file} has MD5 ${expectedMd5}, the place records ${pinned.md5}: it is not the recorded snapshot`);
  } else {
    const latest = await io.resolve(latestUrl);
    if (latest == null) return notInHand(null, null, "where Geofabrik's \"-latest\" file leads today was not asked");
    url = latest.url;
    name = datedFileName(url, `where ${latestUrl} led`);
    const text = await io.getText(`${url}.md5`);
    if (text == null) return notInHand(join(cacheDir, name), url, `the .md5 of ${name} was not read`);
    expectedMd5 = text.trim().split(/\s+/u)[0];
    const file = join(cacheDir, name);
    cachedMd5 = io.exists(file) ? await io.md5(file) : null;
    if (cachedMd5 === expectedMd5) return fromCache(file, url, expectedMd5);
  }
  const file = join(cacheDir, name);
  const old = renameHint(name, expectedMd5);
  if (old || cachedMd5 != null) io.note(`${notCached(name)}${cachedMd5 != null ? "; the download replaces it once checked" : ""}${old}`);
  const size = (await io.head(url))?.bytes ?? null;
  await io.download(url, file, {
    plan: size == null ? null : { bytes: size },
    check: async (part) => {
      const md5 = await io.md5(part);
      invariant(md5 === expectedMd5, `Downloaded ${name} has MD5 ${md5}, Geofabrik says ${expectedMd5}`);
    },
  });
  return { file, in_hand: !io.dryRun, url, md5_url: `${url}.md5`, bytes: size, md5: expectedMd5, from_cache: false, downloaded_at: io.now() };
}

// A dry run's scratch folders in the cache (`dry-run-<process id>`) whose
// process no longer runs: left by a dry run that was killed. Each is
// removed, and said. A folder whose process id is in use (its own run, or
// another process given that id since) is left alone.
function removeStaleScratch(io, cacheDir) {
  for (const name of io.list(cacheDir)) {
    const pid = /^dry-run-(\d+)$/u.exec(name)?.[1];
    if (pid == null || Number(pid) === process.pid || processRuns(Number(pid))) continue;
    rmSync(join(cacheDir, name), { recursive: true, force: true });
    io.note(`removed ${join(cacheDir, name)}: a dry run's scratch whose process (${pid}) no longer runs`);
  }
}

// Whether a process of that id runs (signal 0 tests, sends nothing; EPERM:
// it runs as another user).
function processRuns(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === "EPERM";
  }
}

// The most bytes a float32 export of width × height pixels is counted as
// in a dry run (fetchTerrain): its pixels padded to 256-pixel tiles, and
// 64 KiB for the TIFF's header, tags and tile tables.
export const exportTiffBound = (width, height) => 4 * Math.ceil(width / 256) * 256 * Math.ceil(height / 256) * 256 + 65536;

// The terrain (docs/FETCH.md, step 3) into its staged name: one export, or
// pieces into piecesDir joined into one raster; every export and the
// joined raster checked to be the image asked for. urlOf(request) gives a
// request's URL (with a survey lock). A piece that fails (after the busy
// replies asked again, fetchOk) stops the fetch, named. A piece is kept in
// piecesDir under its request, and one that is there is checked and not
// asked for again; the caller discards piecesDir once the whole fetch is in
// place. Returns { staged, bytes, seams }: bytes the staged file's size (null
// in a dry run).
export async function fetchTerrain(io, terrain, terrainPath, { urlOf = (request) => request.url, piecesDir }) {
  const staged = stagedPath(terrainPath);
  const asked = (piece) => ({ ...piece, pixel_deg: terrain.pixel_deg });
  // What a dry run counts for an export: at most its float32 pixels padded
  // to whole 256-pixel tiles each way, plus 64 KiB of header and tags
  // (exportTiffBound). The service sends 128-pixel tiles (two exports,
  // measured 2026-11-18: size = ceil(w/128)·ceil(h/128)·65536 bytes plus a
  // header of 1014 and 2886 bytes); a larger tile or header would take a
  // download past this bound, and its byte limit stops it, saying so.
  const pixels = (piece) => ({ bytes: exportTiffBound(piece.width, piece.height), bound: true });
  if (terrain.pieces.length === 1) {
    const bytes = await io.download(urlOf(terrain), staged, { plan: pixels(terrain), check: (part) => checkTerrainImage(part, terrain) });
    return { staged, bytes, seams: null };
  }
  // Too large for one export: pieces, joined into the one raster.
  io.note(`terrain: ${terrain.width} × ${terrain.height} px is more than one request takes (${MAX_IMAGE_PX} px a side, ${MAX_EXPORT_PIXELS} px), fetched in ${terrain.pieces.length} pieces, one at a time`);
  const piecePaths = terrain.pieces.map((piece) => join(piecesDir, `${createHash("sha256").update(urlOf(piece)).digest("hex").slice(0, 16)}-piece-${piece.row}-${piece.col}.tif`));
  for (const [k, piece] of terrain.pieces.entries()) {
    const label = pieceName(piece, k, terrain.pieces.length);
    try {
      if (io.exists(piecePaths[k])) {
        try {
          checkTerrainImage(piecePaths[k], asked(piece));
          io.note(`${label}: here from an earlier fetch`);
          continue;
        } catch (error) {
          // A machine lost right after the download may leave it without its contents.
          io.note(`${label}: asked for again, what is here is not it (${error.message})`);
          io.discard(piecePaths[k]);
        }
      }
      const size = await io.download(urlOf(piece), piecePaths[k], { plan: pixels(piece), check: (part) => checkTerrainImage(part, asked(piece)) });
      if (!io.dryRun) io.note(`${label}: checked ${size} bytes`);
    } catch (error) {
      throw new Error(`${label}: ${error.message}`, { cause: error });
    }
  }
  if (io.dryRun) {
    io.note(`would join ${terrain.pieces.length} pieces into ${staged}`);
    return { staged, bytes: null, seams: null };
  }
  let joined;
  try {
    joined = joinPieces(staged, piecePaths, terrain);
  } catch (error) {
    // Pieces that do not fit one another are asked for again.
    for (const path of piecePaths) io.discard(path);
    throw error;
  }
  io.note(`terrain: ${terrain.pieces.length} pieces joined; shared pixels: ${joined.seams.reduce((n, seam) => n + seam.compared, 0)} compared, largest difference ${Math.max(...joined.seams.map((seam) => seam.max_difference_m))} m`);
  // An assertion on the writer, not a check of the service: each piece
  // was checked against its request and the join checked them against the
  // first piece's grid, so only a fault in the join's own writing could
  // make the joined raster differ from the request. Kept for that.
  try {
    checkTerrainImage(staged, terrain);
  } catch (error) {
    io.discard(staged);
    throw new Error(`the joined terrain is not the image asked for, though every piece was: a fault in the join (${error.message})`);
  }
  // The size recorded is the joined file's (builds check the file
  // against it); the pieces' downloads were counted against --max-bytes.
  return { staged, bytes: io.size(staged), seams: joined.seams };
}

const INVENTORY_ON_REQUEST = "a new inventory file is pinned only on request: --latest-inventory (the publisher's file as it is today)";

// The pin must be of the place's reader, URL and file, or there is none to
// fetch again: refused, a new pin only on request.
function checkInventoryPin(given, pinned, placeDir) {
  const sourcesPath = join(placeDir, "sources.json");
  invariant(pinned, `${sourcesPath} pins no structure_inventory, so there is no inventory file to fetch again: ${INVENTORY_ON_REQUEST}`);
  for (const [key, value] of [["reader", given.reader], ["url", given.url], ["file", relative(placeDir, given.file)]]) {
    invariant(pinned[key] === value, `${sourcesPath}'s structure_inventory pins ${pinned[key]}, the place states ${value} (${key}): ${INVENTORY_ON_REQUEST}`);
  }
}

/**
 * The place's public inventory of structures (docs/FETCH.md, A public
 * inventory of structures): given, the place's structure_inventory (its
 * file absolute); pinned, the pin its sources.json records (null for
 * none); latest, take the publisher's file as it is today and pin it
 * (--latest-inventory). Without latest the pin must be of the place's
 * reader, URL and file, or the fetch is refused: a new pin only on
 * request. A file on disk at its pin is kept, not downloaded again; else
 * the publisher's file is asked for its size (a size other than the pin's
 * refused before downloading), downloaded to its staged name and checked
 * there: its size and SHA-256 the pin's, and read by its reader (a page
 * that is not the layout refused). Returns { staged (to commit, or null),
 * record (for sources.json: the pin, with the publisher, licence, the
 * file's last-modified time and the time fetched) }.
 */
export async function fetchStructureInventory(io, { given, placeDir, pinned, latest }) {
  const reader = INVENTORY_READERS[given.reader];
  invariant(reader, `no reader ${given.reader}`);
  const file = relative(placeDir, given.file);
  if (!latest) {
    checkInventoryPin(given, pinned, placeDir);
    if (io.exists(given.file) && io.size(given.file) === pinned.bytes && fileDigest(given.file) === pinned.sha256) {
      io.note(`${file}: on disk at its pin (SHA-256 ${pinned.sha256}, ${pinned.bytes} bytes), not downloaded again`);
      return { staged: null, record: pinned };
    }
  }
  const onRequest = INVENTORY_ON_REQUEST;
  const head = await io.head(given.url);
  const bytes = head?.bytes ?? null;
  if (pinned && !latest && bytes != null) invariant(bytes === pinned.bytes, `the publisher's ${given.url} is ${bytes} bytes, the place's sources.json pins ${pinned.bytes} bytes (SHA-256 ${pinned.sha256}): it is not the pinned file; ${onRequest}`);
  const staged = stagedPath(given.file);
  let sha256 = null;
  await io.download(given.url, staged, {
    plan: bytes == null ? null : { bytes },
    check: async (part) => {
      sha256 = fileDigest(part);
      if (pinned && !latest) invariant(io.size(part) === pinned.bytes && sha256 === pinned.sha256, `the publisher's ${given.url} has SHA-256 ${sha256}, the place's sources.json pins ${pinned.sha256}: it is not the pinned file; ${onRequest}`);
      try {
        reader.read(part);
      } catch (error) {
        throw new Error(`the publisher's ${given.url} does not read as ${given.reader}: ${error.message}`, { cause: error });
      }
    },
  });
  const { source } = reader;
  return {
    staged,
    record: {
      reader: given.reader, publisher: source.publisher, url: given.url, file,
      bytes: io.dryRun ? bytes : io.size(staged), sha256: io.dryRun ? null : sha256, last_modified: head?.last_modified ?? null, fetched_at: io.now(),
      licence: source.licence, licence_read: source.licence_read, credit: source.credit, layout: source.layout, coding_guide: source.coding_guide,
    },
  };
}

// Only a name miss warrants an unfiltered lookup. This uses the same
// metered IO and never supplies IDs for an export.
async function terrainLock(io, survey, bbox, setting) {
  const catalog = await io.getJson(surveyQuery(survey, bbox));
  if (!catalog) return null;
  try {
    return surveyRasters(catalog, survey);
  } catch (error) {
    if (!(error instanceof SurveyMiss)) throw error;
    let candidates;
    try {
      candidates = surveyCandidates(await io.getJson(surveyQuery(null, bbox)), bbox);
    } catch (cause) {
      throw new Error(`${error.message}\nCould not list intersecting rasters: ${cause.message}`, { cause });
    }
    throw new Error(`${error.message}\n${candidates}\nSelect the terrain survey by name with ${setting}. The point cloud is selected separately with --ept.`, { cause: error });
  }
}

// root: repository root (commands run from it). place: the loaded place
// (absolute osm/terrain paths); placePath: its file, anywhere (a place's
// folder need not be in the repository). newPlace: the place.json object to
// write first, for a new place, or null. region: the Geofabrik region's id
// in its index. latestSnapshot: take Geofabrik's newest map snapshot;
// without it, the snapshot the place's sources.json records, and a place
// recording none is refused (docs/FETCH.md, The map snapshot). cacheDir:
// where Geofabrik region files are kept, each under its dated name
// (absolute; default cache/geofabrik in the repository). eptUrl: a survey's
// EPT description (ept.json) to fetch the place's point cloud from, or null
// for none. harness: the harness commit, recorded.
export async function fetchPlace({ root, place, placePath, newPlace, region, latestSnapshot = false, latestInventory = false, cacheDir = join(root, "cache", "geofabrik"), eptUrl = null, harness = null }, io) {
  const fromRoot = (path) => relative(root, path);
  const placeDir = dirname(placePath);
  const fromPlace = (path) => relative(placeDir, path);
  const sourcesPath = join(placeDir, "sources.json");
  const recordedSources = io.exists(sourcesPath) ? JSON.parse(io.readText(sourcesPath)) : null;
  const pinned = latestSnapshot ? null : recordedSnapshot(recordedSources);
  // The terrain's record states its heights' vertical datum, which only its
  // survey's rasters name (the 3DEP catalog's VerticalDatum; the service
  // itself states none): no survey, no stated datum (pipeline/lib/datum.mjs).
  const setting = newPlace ? "--terrain-survey" : "terrain_survey in place.json";
  if (!place.terrain_survey) {
    const catalog = surveyQuery(null, terrainRequest(place, []).bbox);
    throw new Error(`${placePath} names no terrain_survey: the terrain's vertical datum is its survey's rasters' (the 3DEP catalog's VerticalDatum), so the fetch locks the export to a survey. Choose one with ${setting}.\n3DEP catalog for the provisional bounds before reading buildings: ${catalog}`);
  }
  invariant(!latestInventory || place.structure_inventory, "--latest-inventory: the place states no structure_inventory (docs/PLACE.md)");
  // The inventory's pin, checked before anything is asked for (as the map
  // snapshot's): fetchStructureInventory refuses the same, later, by itself.
  if (place.structure_inventory && !latestInventory) checkInventoryPin(place.structure_inventory, recordedInventory(recordedSources, sourcesPath), placeDir);
  invariant(latestSnapshot || pinned, `${sourcesPath} records no map snapshot (osm: the dated file, its MD5 and replication timestamp), so there is none to fetch again: to take Geofabrik's newest, say so (--latest-snapshot)`);
  io.note(pinned ? `map snapshot: the recorded ${pinned.file} (MD5 ${pinned.md5}, ${pinned.replication_timestamp})` : "map snapshot: Geofabrik's newest, as asked (--latest-snapshot)");
  if (eptUrl) io.note(`terrain survey: ${place.terrain_survey}, point cloud (--ept): ${eptUrl}`);
  if (newPlace) await io.write(placePath, prettyJson(newPlace));

  const index = await io.getJson(GEOFABRIK_INDEX);
  let regionFound = null;
  if (index) {
    regionFound = checkGeofabrikRegion(index, region, clipRings(place).flat());
    io.note(`region check: the clip polygon lies inside ${regionFound.name}`);
  } else {
    cannotPlan(io, "no Geofabrik index was read: the region and its file were not checked");
  }

  // The extract's clip polygon is its record (the build reads it for sea
  // cells, docs/PLACE.md): staged and committed with the extract.
  const clipPath = join(placeDir, "data", "clip.geojson");
  const stagedClip = stagedPath(clipPath);
  const stagedOsm = stagedPath(place.osm);
  const staged = [];
  // A dry run's own scratch, a named folder in the cache (this process's
  // id in its name): the clip polygon and the place's extract cut there to
  // read, made only when the region file is in hand (so the cache folder
  // exists: a dry run never makes it), said, and removed at the end. A
  // scratch folder left by a dry run that was killed is removed first.
  const scratch = io.dryRun ? join(cacheDir, `dry-run-${process.pid}`) : null;
  if (scratch) removeStaleScratch(io, cacheDir);
  try {
    const regionGot = await fetchRegionFile(io, { latestUrl: regionFound?.url ?? null, pinned, cacheDir });
    // Run: into the staged extract. Recorded: paths from the place's
    // folder, the region file under <cache>. A dry run records the run and
    // cuts its own extract into its scratch, to read.
    const regionFile = fromRoot(regionGot.file ?? join(cacheDir, "<unknown>"));
    const osm = osmPlan(regionFile, fromRoot(stagedOsm), { clipPath: fromRoot(stagedClip) });
    const recorded = osmPlan(`<cache>/${basename(regionFile)}`, fromPlace(place.osm), { clipPath: fromPlace(clipPath) });
    const osmOut = io.dryRun ? join(scratch, "extract.osm.pbf") : stagedOsm;
    let replicationTimestamp = null;
    let features = null;
    await io.write(stagedClip, stableJson(clipGeoJson(place)));
    staged.push([stagedClip, clipPath], [stagedOsm, place.osm]);
    await io.run(osm.extract_command);
    if (regionGot.in_hand) {
      replicationTimestamp = (await io.inspect(osm.timestamp_command)).trim();
      if (pinned) invariant(replicationTimestamp === pinned.replication_timestamp, `${basename(regionFile)} has the MD5 recorded but its replication timestamp is ${replicationTimestamp}, the place records ${pinned.replication_timestamp}`);
      if (io.dryRun) {
        rmSync(scratch, { recursive: true, force: true });
        mkdirSync(scratch);
        io.note(`the dry run's scratch: ${scratch} (the place's extract is cut there to be read; removed at the end)`);
        writeFileSync(join(scratch, "clip.geojson"), stableJson(clipGeoJson(place)));
        await io.inspect(osmPlan(regionFile, osmOut, { clipPath: join(scratch, "clip.geojson") }).extract_command);
      }
      features = readOsmFeatures(osmOut, createProjection(place.origin));
      assertPlaceContent(features);
      io.note(`content check: the extract${io.dryRun ? " (cut in the dry run's scratch)" : ""} has buildings or highways`);
      // The record names the extract it was cut into (the build checks it).
      await io.write(stagedClip, stableJson(clipGeoJson(place, fileDigest(osmOut))));
    } else {
      io.note("no regional map in hand: timestamp, extraction and content checks skipped");
      const missing = eptUrl ? "final terrain extent and lidar download bytes" : "final terrain extent";
      cannotPlan(io, `The map extract determines the ${missing}. Cache ${regionGot.file ?? "the regional map"} first.`);
    }

    const surveys = [];
    for (const { name, place: region } of terrainAreas(place)) {
      if (name) io.note(`terrain for ${name}: ${region.terrain_survey}`);
      const result = await fetchSurvey(region, name);
      surveys.push({ name, ...result });
      invariant(result.record.terrain_vertical_datum === surveys[0].record.terrain_vertical_datum,
        `terrain for ${name} has a different vertical datum from the default`);
    }
    const terrainBoxes = surveys.map(s => s.terrain.bbox);
    checkSurveyBounds(terrainBoxes);
    const [{ terrain, record }] = surveys;

    async function fetchSurvey(place, name) {
      // The terrain holds every building the place draws, whole (its outline
      // is read for its ground): its buildings are the new extract's.
      let buildings = [];
      if (features) {
        const projection = createProjection(place.origin);
        buildings = placeBuildings({ ...place, osm: osmOut }, projection, placeClip(place, projection, { round: true, validate: true }));
      }
      const terrain = terrainRequest(place, buildings);
      io.note(features ? terrainAreaText(terrain, buildings.length)
        : `provisional terrain: ${terrain.width} × ${terrain.height} px for chunks and cells only, before including whole buildings`);
      // The survey lock: its rasters, their acquisition date and the vertical
      // datum their heights are on, as the catalog states it (the record
      // states it, terrain.vertical_datum; pipeline/lib/datum.mjs).
      let lockIds = null;
      let vertical = null;
      const survey = { name: place.terrain_survey, acquisition_date: null };
      const rasters = await terrainLock(io, place.terrain_survey, terrain.bbox, name ? `terrain_survey for area ${name} in place.json` : setting);
      if (rasters) {
        lockIds = rasters.ids;
        vertical = rasters.vertical;
        survey.acquisition_date = rasters.acquisition_date;
        io.note(`survey lock: ${rasters.ids.length} rasters of ${place.terrain_survey}, heights on ${vertical}`);
      } else {
        io.note("survey lock not run: no 3DEP catalog response was read in this dry run; the export is planned unlocked");
        cannotPlan(io, "the terrain's vertical datum is its survey's rasters' (the 3DEP catalog's VerticalDatum), and no catalog response was read");
      }
      const terrainRequestedAt = io.now();
      const terrainGot = await fetchTerrain(io, terrain, place.terrain, {
        urlOf: (request) => (lockIds ? lockedTerrainUrl(request, lockIds) : request.url),
        piecesDir: join(cacheDir, "terrain-pieces"),
      });
      staged.push([terrainGot.staged, place.terrain]);

      return { terrain, record: {
        terrain_bytes: terrainGot.bytes,
        terrain_seams: terrainGot.seams,
        terrain_requested_at: terrainRequestedAt,
        terrain_survey: survey,
        terrain_vertical_datum: vertical,
      } };
    }

    let pointCloud = null;
    if (eptUrl && features) {
      // The point-cloud folder is staged whole: a failed run leaves the old
      // folder as its record describes it, never a mix of two runs.
      const dir = join(placeDir, "data", "point-cloud");
      const stagedDir = `${dir}.part`;
      staged.push([stagedDir, dir]);
      pointCloud = await fetchPointCloud({ place: { ...place, osm: osmOut }, dir, stagedDir, fromPlace, terrainBoxes, eptUrl }, io);
    }

    // The place's public inventory of structures, by its pin (or a new one, asked for).
    let inventory = null;
    if (place.structure_inventory) {
      inventory = await fetchStructureInventory(io, { given: place.structure_inventory, placeDir, pinned: recordedInventory(recordedSources, sourcesPath), latest: latestInventory });
      if (inventory.staged) staged.push([inventory.staged, place.structure_inventory.file]);
    }

    // Every step passed: the staged files replace the old ones, then the record.
    const acquisition = [...staged];
    if (inventory && !inventory.staged) acquisition.push([place.structure_inventory.file, place.structure_inventory.file]);
    const files = io.pinDownloads && !io.dryRun ? acquiredFiles(placePath, acquisition) : null;
    for (const [from, to] of staged.splice(0)) io.commit(from, to);
    const sources = sourcesRecord(place, terrain, recorded, {
      harness,
      osm_url: regionFound?.url ?? null,
      osm_resolved_url: regionGot.url,
      osm_md5_url: regionGot.md5_url,
      osm_region_bytes: regionGot.bytes,
      osm_md5: regionGot.md5,
      osm_replication_timestamp: replicationTimestamp,
      osm_downloaded_at: regionGot.downloaded_at,
      osm_from_cache: regionGot.from_cache,
      ...record,
      point_cloud: pointCloud,
      structure_inventory: inventory?.record ?? null,
    });
    if (surveys.length > 1) {
      sources.terrain.areas = Object.fromEntries(surveys.slice(1).map(s =>
        [s.name, sourcesRecord(place, s.terrain, recorded, s.record).terrain]));
    }
    await io.write(join(placeDir, "sources.json"), stableJson(sources));
    await io.write(join(placeDir, "ATTRIBUTION.md"), attribution(place, { pointCloud, inventory: inventory?.record ?? null }));

    if (features) {
      const catalogPath = join(placeDir, "catalog.json");
      const { catalog, skipped } = catalogFromFeatures(place, features);
      for (const entry of skipped) io.note(`catalog: skipped ${entry.source_key}: ${entry.reason}`);
      const merged = io.exists(catalogPath) ? mergeCatalog(JSON.parse(io.readText(catalogPath)), catalog).catalog : catalog;
      await io.write(catalogPath, stableJson(merged));
    }
    io.discard(join(cacheDir, "terrain-pieces"));
    return files;
  } finally {
    // A failed run's staged files go; the old files and record stay, and the terrain's pieces for the next run.
    for (const [from] of staged) io.discard(from);
    if (scratch) rmSync(scratch, { recursive: true, force: true });
  }
}

// The downloaded terrain must be the image asked for: a float32 GeoTIFF of
// the requested size and pixel size whose corner is the requested bbox's
// (within a hundredth of a pixel), not an error message saved under its
// name. Checked on the staged file, before it replaces anything.
export function checkTerrainImage(path, terrain) {
  let raster;
  try {
    raster = loadTerrainRaster(path);
  } catch (error) {
    throw new Error(`${path}: the terrain export is not a readable GeoTIFF (${error.message}); the service may have sent an error instead`);
  }
  // Asked with noData (fetch-plan.mjs), an export declares it: one that
  // does not wrote its no data as a value of its own (0.0), and is refused.
  invariant(raster.noData === NO_DATA, raster.noData == null
    ? `${path}: the terrain export declares no no-data value (GDAL_NODATA absent), ${NO_DATA} was asked for (noData=${NO_DATA}): the service writes its no data as 0.0 and declares none when not asked`
    : `${path}: the terrain export declares the no-data value ${raster.noData} (GDAL_NODATA), ${NO_DATA} was asked for (noData=${NO_DATA})`);
  const [width, height] = raster.size;
  invariant(width === terrain.width && height === terrain.height, `${path}: the terrain export is ${width} × ${height} px, ${terrain.width} × ${terrain.height} were asked for`);
  const [dx, dy] = raster.pixelSize;
  invariant(Math.abs(dx - terrain.pixel_deg) <= terrain.pixel_deg * 1e-6 && Math.abs(dy - terrain.pixel_deg) <= terrain.pixel_deg * 1e-6, `${path}: the terrain export's pixels are ${dx} × ${dy}°, ${terrain.pixel_deg}° were asked for`);
  const [left, top] = raster.corner;
  const off = Math.max(Math.abs(left - terrain.bbox[0]), Math.abs(top - terrain.bbox[3])) / terrain.pixel_deg;
  invariant(off < 0.01, `${path}: the terrain export's corner lies ${off.toFixed(3)} px from the requested bbox's`);
  return `${width} × ${height} px float32 GeoTIFF at the requested bbox`;
}

// Data nodes downloaded at once.
const NODE_DOWNLOADS = 8;

// Who publishes an EPT copy, by its host, for the record and the credit.
// A host not listed is recorded as given and its credit flagged as unknown.
export const EPT_PUBLISHERS = Object.freeze({
  "usgs-lidar-public.s3.amazonaws.com": {
    provider: "usgs-3dep-ept",
    credit: "U.S. Geological Survey, 3D Elevation Program (3DEP): the survey's classified lidar points, from the Entwine Point Tiles copy on the USGS 3DEP public bucket (AWS Open Data). USGS data is in the public domain; please credit \"U.S. Geological Survey, 3D Elevation Program (3DEP)\" and the survey.",
  },
});

export function eptPublisher(eptUrl) {
  const host = new URL(eptUrl).host;
  return EPT_PUBLISHERS[host] ?? { provider: `ept:${host}`, credit: null };
}

// The point cloud (docs/FETCH.md, Point cloud): the survey's EPT nodes over
// the area the derive steps and wall fit read, into stagedDir, made fresh (ept.json, the
// hierarchy files read, ept-data/, and last nodes.json, the manifest of
// every node: key, points, bytes, ETag); the caller renames it over dir
// when the whole run has passed. Every node's size is asked first; a node
// of unknown size stops the fetch; the whole is set aside against the
// run's byte limit before any node is downloaded, and each node's GET may
// bring no more than its own size. A node already in dir at its size and
// matching MD5 ETag is linked into stagedDir, not downloaded
// again; a new one is checked (size, MD5) as .part before it takes its
// name. Returns its record for sources.json (its folder: dir's).
export async function fetchPointCloud({ place, dir, stagedDir, fromPlace, terrainBoxes, eptUrl }, io) {
  invariant(/\/ept\.json$/u.test(eptUrl), `--ept must name an EPT description ending in /ept.json, not ${eptUrl}`);
  const base = eptUrl.slice(0, -"ept.json".length);
  const ept = await io.getJson(eptUrl);
  if (!ept) {
    cannotPlan(io, "no EPT description was read: the point cloud is not planned");
    return null;
  }
  io.discard(stagedDir);
  const area = pointCloudArea(place, terrainBoxes);
  const box = eptBoxOf(ept, area.bbox);
  // The datum its points are on: its sources' (pipeline/lib/datum.mjs),
  // recorded for the derive steps, which read no EPT without it.
  const datum = await eptSourcesDatum(ept, box, (path) => io.getJson(`${base}${path}`), `the EPT at ${eptUrl}`);
  if (datum) io.note(`point cloud datum: ${datum.horizontal}, heights ${datum.vertical}, from ${datum.sources} of its sources (each one's bounds within ${datum.max_shift_m} m of no datum shift)`);
  else {
    invariant(io.dryRun, `the EPT at ${eptUrl}: its ept-sources were not read: its datum is unknown`);
    cannotPlan(io, "the point cloud's datum: its EPT's ept-sources were not read");
  }
  await io.write(join(stagedDir, "ept.json"), prettyJson(ept));
  const plan = await planEptNodes(ept, box, async (key) => {
    const body = await io.getJson(`${base}ept-hierarchy/${key}.json`);
    invariant(body, `EPT hierarchy file ${key}.json: no response`);
    await io.write(join(stagedDir, "ept-hierarchy", `${key}.json`), stableJson(body));
    return body;
  });
  invariant(plan.nodes.length > 0, `the EPT at ${eptUrl} has no node over the place's area: another survey's copy?`);
  const nodes = plan.nodes.map((node) => ({ ...node, file: nodeFile(ept, node.key) }));
  const sized = await pool(nodes, NODE_DOWNLOADS, async (node) => ({ ...node, ...(await io.head(`${base}ept-data/${node.file}`)) }));
  const points = sized.reduce((n, node) => n + node.points, 0);
  const unknown = sized.filter((node) => !Number.isSafeInteger(node.bytes));
  if (!io.dryRun) invariant(unknown.length === 0, `${unknown.length} EPT nodes have no size (no Content-Length on HEAD), e.g. ${unknown[0]?.file}: their download cannot be held to the byte limit; stopped before downloading any`);
  // A dry run may not know every node's size: then it has no total, not 0.
  const unsized = unknown.length;
  const bytes = unsized ? null : sized.reduce((n, node) => n + node.bytes, 0);
  const todo = [];
  for (const node of sized) {
    const path = join(dir, "ept-data", node.file);
    if (Number.isSafeInteger(node.bytes) && io.exists(path) && io.size(path) === node.bytes && isMd5(node.etag) && (await io.md5(path)) === node.etag) {
      io.link(path, join(stagedDir, "ept-data", node.file));
      continue;
    }
    todo.push(node);
  }
  const todoUnsized = todo.filter((node) => !Number.isSafeInteger(node.bytes)).length;
  const todoBytes = todo.reduce((n, node) => n + (node.bytes ?? 0), 0);
  const sizeText = (n, count) => (n ? `${n} of them of unknown size` : `${count} bytes`);
  io.note(`point cloud: ${nodes.length} EPT nodes over the area (${points} points, ${sizeText(unsized, bytes)}), ${todo.length} to download (${sizeText(todoUnsized, todoBytes)})`);
  if (todoUnsized) cannotPlan(io, `${todoUnsized} EPT nodes to download have no size (HEAD not answered with one)`);
  else io.reserve(todoBytes, `the point cloud's ${todo.length} EPT nodes`);
  await pool(todo, NODE_DOWNLOADS, async (node) => {
    await io.download(`${base}ept-data/${node.file}`, join(stagedDir, "ept-data", node.file), {
      expect: node.bytes,
      check: async (part) => {
        const size = io.size(part);
        invariant(size === node.bytes, `${node.file}: ${size} bytes downloaded, the server said ${node.bytes}`);
        if (isMd5(node.etag)) invariant((await io.md5(part)) === node.etag, `${node.file}: its MD5 is not its ETag ${node.etag}`);
      },
    });
  });
  const manifest = sized.map(({ key, points: n, bytes: b, etag }) => ({ key, points: n, bytes: b ?? null, etag: etag ?? null }));
  // Last: the manifest says the folder is complete.
  await io.write(join(stagedDir, "nodes.json"), stableJson({ ept_url: eptUrl, nodes: manifest }));
  const publisher = eptPublisher(eptUrl);
  return {
    // From the URL's host (EPT_PUBLISHERS); a host not known is recorded
    // as given, and the credit flagged in ATTRIBUTION.md.
    provider: publisher.provider,
    credit: publisher.credit,
    ept_url: eptUrl,
    srs: { horizontal: ept.srs?.horizontal ?? null, vertical: ept.srs?.vertical ?? null },
    // The datum its points are on, from its sources (eptSourcesDatum): what
    // the derive steps read it on (pipeline/lib/point-cloud.mjs eptDatumOf).
    datum,
    // The area the derive steps read (lon/lat), its parts, and that area in
    // the EPT's own coordinates.
    area_bbox: area.bbox,
    area_parts: area.parts,
    ept_box: box.map((value) => Number(value.toFixed(3))),
    folder: fromPlace(dir),
    nodes: nodes.length,
    points,
    bytes,
    hierarchy_files: plan.hierarchy_files.length,
    nodes_sha256: createHash("sha256").update(nodes.map((node) => node.key).join("\n")).digest("hex"),
    fetched_at: io.now(),
  };
}

const isMd5 = (etag) => typeof etag === "string" && /^[0-9a-f]{32}$/u.test(etag);

// Runs `work` over `items`, at most `width` at a time; results in order.
// After a failure no new item starts, the ones running are waited for, and
// the first failure is thrown: nothing is left running behind the caller.
async function pool(items, width, work) {
  const out = new Array(items.length);
  let next = 0;
  let failure = null;
  const worker = async () => {
    while (next < items.length && !failure) {
      const at = next;
      next += 1;
      try {
        out[at] = await work(items[at]);
      } catch (error) {
        failure ??= error;
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(width, items.length) }, worker));
  if (failure) throw failure;
  return out;
}

// The User-Agent of every request: the harness, no person or machine.
const USER_AGENT = "worldkit-fetch/1";

// A reply saying the server is busy or its gateway failed, or a connection
// that failed before any reply, is asked again after these waits (seconds);
// any other failure stops the fetch at once.
const RETRY_STATUSES = new Set([429, 502, 503, 504]);
const RETRY_WAITS_S = [5, 20, 60];

async function fetchOk(url, method = "GET", waits = RETRY_WAITS_S) {
  for (let attempt = 0; ; attempt += 1) {
    let response = null;
    let why;
    try {
      // Bodies unencoded where the server allows, so a declared length is
      // the bytes that come.
      response = await fetch(url, { method, headers: { "User-Agent": USER_AGENT, "Accept-Encoding": "identity" } });
      if (response.ok) return response;
      why = `HTTP ${response.status}`;
    } catch (error) {
      why = `${error.message}${error.cause ? ` (${error.cause.code ?? error.cause.message})` : ""}`;
    }
    if ((response && !RETRY_STATUSES.has(response.status)) || attempt >= waits.length) {
      // The status, where the server answered, for a caller to tell "gone" from a failure.
      throw Object.assign(new Error(`${method} ${url} failed: ${why}${attempt ? ` (asked ${attempt + 1} times)` : ""}`), { status: response?.status ?? null });
    }
    await response?.body?.cancel();
    console.log(`${method} ${url}: ${why}, asked again in ${waits[attempt]} s`);
    await new Promise((done) => setTimeout(done, waits[attempt] * 1000));
  }
}

function runCommand(root, command) {
  const result = spawnSync(command[0], command.slice(1), { cwd: root, encoding: "utf8", maxBuffer: 2 ** 24 });
  invariant(!result.error && result.status === 0, `${command.join(" ")} failed: ${result.error?.message ?? result.stderr.trim()}`);
  return result.stdout;
}

async function md5File(path) {
  const hash = createHash("md5");
  await pipeline(createReadStream(path), hash);
  return hash.digest("hex");
}

const writeText = (path, text) => {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
};

// A response's declared length in bytes, or null: none, or the body is
// encoded (gzip and the like), when the length is the encoded size and the
// bytes counted are the decoded ones.
function declaredLength(response) {
  const encoding = (response.headers.get("content-encoding") ?? "identity").toLowerCase();
  const length = Number(response.headers.get("content-length"));
  return encoding === "identity" && response.headers.has("content-length") && Number.isSafeInteger(length) ? length : null;
}

/**
 * The real io: downloads and writes. retryWaits: the seconds to wait before
 * asking again after a busy reply or a failed connection (RETRY_WAITS_S;
 * a test gives shorter ones). maxBytes: the most this run may
 * download. One running total counts every body's bytes as they arrive
 * (metadata and downloads alike, every download in parallel), plus the
 * bytes set aside (reserve) for downloads to come; a chunk that takes the
 * two past the limit stops its body, counted but not written: nothing past
 * the limit reaches the disk, and the count can end one chunk over it for
 * each download then running without a declared length. A body's declared length is held
 * against what is left before it is read. A download with `expect` (its
 * size, known from HEAD and set aside with reserve) must declare that size
 * and bring no more; its bytes come out of its own share. A download goes
 * to `<path>.part`, is checked there (`check(part)`), and only then takes
 * its name; a stopped or failing download leaves no file and the old one
 * in place.
 */
export function networkIo({ root, maxBytes, retryWaits = RETRY_WAITS_S }) {
  invariant(Number.isSafeInteger(maxBytes) && maxBytes > 0, "a real fetch needs a byte limit (--max-bytes)");
  let used = 0;
  let reserved = 0;
  const left = () => maxBytes - used - reserved;
  const refuse = (bytes, what) => `${what} need${what.endsWith("s") ? "" : "s"} ${bytes} bytes; this run may download ${maxBytes} bytes and has ${maxBytes - used} left${reserved ? ` (${reserved} set aside)` : ""}: stopped before downloading it`;
  // Counts one chunk; `share` is a reserved download's own share left.
  const take = (n, label, share = null) => {
    used += n;
    if (share) {
      const from = Math.min(n, share.left);
      share.left -= from;
      reserved -= from;
    }
    if (used + reserved > maxBytes) throw new Error(`${label}: the run passed its limit of ${maxBytes} bytes; stopped`);
  };
  // Reads a body through the meter into chunks (for text).
  const readText = async (response, label) => {
    const declared = declaredLength(response);
    if (declared != null && declared > left()) {
      await response.body?.cancel().catch(() => {});
      throw new Error(refuse(declared, label));
    }
    const chunks = [];
    try {
      for await (const chunk of response.body) {
        take(chunk.length, label);
        chunks.push(chunk);
      }
    } catch (error) {
      await response.body?.cancel().catch(() => {});
      throw error;
    }
    return Buffer.concat(chunks).toString("utf8");
  };
  return {
    dryRun: false,
    getJson: async (url) => JSON.parse(await readText(await fetchOk(url, "GET", retryWaits), url)),
    getText: async (url) => readText(await fetchOk(url, "GET", retryWaits), url),
    // Where a URL leads (redirects followed) and its declared length.
    async resolve(url) {
      const response = await fetchOk(url, "HEAD", retryWaits);
      return { url: response.url, bytes: declaredLength(response) };
    },
    async head(url) {
      const response = await fetchOk(url, "HEAD", retryWaits);
      return { bytes: declaredLength(response), etag: (response.headers.get("etag") ?? "").replaceAll('"', "") || null, last_modified: response.headers.get("last-modified") };
    },
    // Sets bytes aside for downloads to come (download with `expect`
    // draws on them), or stops when they do not fit.
    reserve(bytes, what) {
      invariant(Number.isSafeInteger(bytes) && bytes >= 0, `${what}: ${bytes} is not a byte count`);
      invariant(bytes <= left(), refuse(bytes, what));
      reserved += bytes;
    },
    // Downloads url into path through `<path>.part` and check(part);
    // returns the bytes written.
    async download(url, path, { expect = null, check = null } = {}) {
      mkdirSync(dirname(path), { recursive: true });
      const share = expect == null ? null : { left: expect };
      const part = `${path}.part`;
      let got = 0;
      let response = null;
      try {
        if (share) invariant(Number.isSafeInteger(expect) && expect <= reserved, `${url}: ${expect} bytes expected, more than set aside (${reserved})`);
        response = await fetchOk(url, "GET", retryWaits);
        const declared = declaredLength(response);
        if (share) {
          invariant(declared == null || declared === expect, `${url}: ${declared} bytes declared, ${expect} were set aside for it (its size on HEAD): stopped before reading it`);
        } else if (declared != null) {
          invariant(declared <= left(), refuse(declared, url));
        }
        const meter = new Transform({
          transform(chunk, _encoding, done) {
            got += chunk.length;
            if (declared != null && got > declared) return done(new Error(`${url}: more bytes than its declared ${declared}`));
            if (share && got > expect) return done(new Error(`${url}: more bytes than the ${expect} set aside for it`));
            try {
              take(chunk.length, url, share);
            } catch (error) {
              return done(error);
            }
            return done(null, chunk);
          },
        });
        await pipeline(Readable.fromWeb(response.body), meter, createWriteStream(part));
        if (check) await check(part);
      } catch (error) {
        // A body refused before it was read is cancelled, not left open.
        if (response?.body && !response.body.locked) await response.body.cancel().catch(() => {});
        rmSync(part, { force: true });
        throw error;
      } finally {
        // What a reserved download did not use goes back.
        if (share) reserved -= share.left;
      }
      renameSync(part, path);
      return got;
    },
    // Takes a regional map of `bytes` bytes from the inputs backup, under
    // the same limit, `.part` and check as a download.
    async restore(name, path, { bytes, check }) {
      invariant(bytes <= left(), refuse(bytes, `the inputs backup's ${name}`));
      mkdirSync(dirname(path), { recursive: true });
      const part = `${path}.part`;
      try {
        restoreRegion(name, part);
        take(statSync(part).size, name);
        await check(part);
      } catch (error) {
        rmSync(part, { force: true });
        throw error;
      }
      renameSync(part, path);
    },
    // A staged file or folder takes its final name (a folder: the old one
    // set aside, the staged one renamed, the old one removed); a staged
    // file or folder is removed; a file is linked (copied across devices).
    commit(from, to) {
      if (existsSync(to) && statSync(to).isDirectory()) {
        const aside = `${to}.old`;
        rmSync(aside, { recursive: true, force: true });
        renameSync(to, aside);
        renameSync(from, to);
        rmSync(aside, { recursive: true, force: true });
      } else {
        renameSync(from, to);
      }
    },
    discard: (path) => rmSync(path, { recursive: true, force: true }),
    link(from, to) {
      mkdirSync(dirname(to), { recursive: true });
      try {
        linkSync(from, to);
      } catch (error) {
        if (error.code !== "EXDEV") throw error;
        copyFileSync(from, to);
      }
    },
    md5: md5File,
    run: async (command) => runCommand(root, command),
    // A command that only reads (or writes only the run's own scratch).
    inspect: async (command) => runCommand(root, command),
    exists: existsSync,
    list: (dir) => (existsSync(dir) ? readdirSync(dir) : []),
    size: (path) => statSync(path).size,
    modified: (path) => statSync(path).mtime.toISOString(),
    readText: (path) => readFileSync(path, "utf8"),
    write: async (path, text) => writeText(path, text),
    now: () => new Date().toISOString(),
    note: (text) => console.log(text),
    downloaded: () => used,
  };
}

// The dry run's io (docs/FETCH.md, The dry run): every download, write,
// rename and writing command is recorded in `calls` and logged, never done.
// What it reads is real: local files (their MD5 too), read-only commands
// (`inspect`: the region file's timestamp, the extract cut into the dry
// run's scratch) and, through `meta`, the one source of every network
// answer: getJson, getText (an .md5), resolve (where a URL leads) and head
// (a file's size), and `downloaded()`, the bytes those answers took. The
// command line's meta is the network (networkIo); a test gives its own,
// and a meta answering null is a question the dry run could not ask. It
// sums what the run would count against --max-bytes: each download's size
// (its `expect`, or its `plan`: exact, or an upper bound), plus what the
// answers took, which a download reads and counts again. A download of
// unknown size, or a step that could not be planned (`unplanned`), leaves
// the run without a total (`plan()`): never counted as 0.
export function dryRunIo({ root, meta, log = console.log }) {
  invariant(meta && ["getJson", "getText", "resolve", "head"].every((f) => typeof meta[f] === "function"), "a dry run needs its source of network answers (meta: getJson, getText, resolve, head)");
  const calls = [];
  const fromRoot = (path) => relative(root, path);
  const record = (call, line) => {
    calls.push(call);
    log(line);
  };
  const total = { bytes: 0, bound: false, files: 0, unsized: [], unplanned: [] };
  return {
    calls,
    dryRun: true,
    async getJson(url) {
      record({ step: "get", url }, `GET ${url}`);
      return meta.getJson(url);
    },
    async getText(url) {
      record({ step: "get", url }, `GET ${url}`);
      return meta.getText(url);
    },
    async resolve(url) {
      record({ step: "head", url }, `HEAD ${url}`);
      return meta.resolve(url);
    },
    async head(url) {
      record({ step: "head", url }, `HEAD ${url}`);
      return meta.head(url);
    },
    reserve(bytes, what) {
      record({ step: "note", text: `would set aside ${bytes} bytes for ${what}` }, `note: would set aside ${bytes} bytes for ${what}`);
    },
    // Records the download and its size; runs no check (there is no file).
    async download(url, path, { expect = null, plan = null } = {}) {
      const bytes = Number.isSafeInteger(expect) ? expect : Number.isSafeInteger(plan?.bytes) ? plan.bytes : null;
      total.files += 1;
      if (bytes == null) total.unsized.push(fromRoot(path));
      else {
        total.bytes += bytes;
        total.bound ||= Boolean(plan?.bound);
      }
      record({ step: "download", url, path: fromRoot(path), bytes }, `GET ${url}\n    -> ${fromRoot(path)} (${bytes == null ? "size not known" : `${plan?.bound ? "at most " : ""}${bytes} bytes`})`);
      return null;
    },
    async restore(name, path, { bytes }) {
      total.files += 1;
      total.bytes += bytes;
      record({ step: "restore", name, path: fromRoot(path), bytes }, `restore ${name} from the inputs backup\n    -> ${fromRoot(path)} (${bytes} bytes)`);
    },
    unplanned(why) {
      total.unplanned.push(why);
      record({ step: "unplanned", text: why }, `NOT PLANNED: ${why}`);
    },
    // { bytes, downloads, read, bound, files }: bytes, what a download would
    // count against --max-bytes (its downloads' bytes plus the answers read,
    // `bound` where an export's size is its upper bound), when every
    // download's size is known and every step was planned; else
    // { bytes: null, files, unsized, unplanned }.
    plan() {
      if (total.unsized.length || total.unplanned.length) return { bytes: null, files: total.files, unsized: [...total.unsized], unplanned: [...total.unplanned] };
      const read = meta.downloaded?.() ?? 0;
      return { bytes: total.bytes + read, downloads: total.bytes, read, bound: total.bound, files: total.files };
    },
    commit(from, to) {
      record({ step: "rename", path: fromRoot(to), from: fromRoot(from) }, `rename ${fromRoot(from)} -> ${fromRoot(to)}`);
    },
    discard() {},
    link(from, to) {
      record({ step: "link", path: fromRoot(to), from: fromRoot(from) }, `link ${fromRoot(from)} -> ${fromRoot(to)}`);
    },
    md5: md5File,
    async run(command) {
      record({ step: "run", command: command.join(" ") }, `run ${command.join(" ")}`);
      return "";
    },
    async inspect(command) {
      record({ step: "inspect", command: command.join(" ") }, `inspect ${command.join(" ")}`);
      return runCommand(root, command);
    },
    exists: existsSync,
    list: (dir) => (existsSync(dir) ? readdirSync(dir) : []),
    size: (path) => statSync(path).size,
    modified: (path) => statSync(path).mtime.toISOString(),
    readText: (path) => readFileSync(path, "utf8"),
    async write(path, text) {
      record({ step: "write", path: fromRoot(path), text }, `write ${fromRoot(path)} (${Buffer.byteLength(text)} bytes)`);
    },
    now: () => "dry-run-time",
    note(text) {
      record({ step: "note", text }, `note: ${text}`);
    },
    downloaded: () => 0,
  };
}
