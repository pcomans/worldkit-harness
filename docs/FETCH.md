# Fetching a place's data

`tools/fetch_place.mjs` gets the OpenStreetMap and USGS 3DEP data a place
needs, with `--ept` the survey's lidar point cloud, and the public inventory
of structures the place states (A public inventory of structures, below),
records exactly what
it requested, and writes the attribution file and a skeleton building
catalog. The steps live in `tools/lib/fetch-flow.mjs` and run against an io
layer; the command line's arguments and output in `tools/lib/fetch-command.mjs`,
whose `network` (the io that reaches the network) is the one seam a test
answers through.

**Nothing is downloaded unless the run says so.** Every run names one of
two switches, and the tool refuses a run that names neither or both:

- `--dry-run`: downloads nothing and writes nothing to the place; the
  same steps and checks run, and each download, write, rename and
  writing command is logged instead of performed. It ends with the bytes
  a download would count against `--max-bytes`, at least (a limit of
  exactly that succeeds), or fails saying why it has none. What it reads
  and writes is in The dry run.
- `--download --max-bytes <n>`: a real download, limited to `n` bytes in
  this run. One running total counts every body's bytes as they arrive
  (metadata, region file, terrain, point-cloud nodes, downloads in
  parallel alike), together with the bytes set aside for downloads still
  to come; a chunk that takes the two past `n` stops its body. That chunk
  is counted but not written, so nothing past `n` is written to disk; the
  count can end one chunk over `n` for each download running at the time
  without a declared length (the review measured, with 50-byte chunks,
  1050 bytes for one such download through a 1000-byte limit, 1400 for
  eight). A body's declared length (asked unencoded; an encoded body's
  decoded bytes are what is counted) is held against what is left before it is read. The point cloud's nodes
  are sized first and set aside as a whole before any is downloaded; each
  node's download must declare its own size and may bring no more, and a
  node of unknown size stops the fetch. A stopped run says what it needed
  and how much was left. `--max-bytes` on a dry run is refused. There is
  no global switch: whoever runs a download decides, for that run, that
  this place's data may be fetched, and how much.

**Checked before publication.** Source downloads use temporary files
inside a private staging directory. Check the regional MD5, terrain
image geometry, node sizes and available checksums. Wait for outstanding
requests before discarding a failed run. A completed fetch materializes
verified read-only objects and a snapshot. Before promotion, check that
the recipe, catalogue and source records have not changed under the
fetch. Each metadata file is renamed separately and the checkout link
switches last. A remote sync error leaves the local snapshot in place.
A running build keeps using its original snapshot across a refresh.

```sh
# An existing place (its folder anywhere), the map snapshot its sources.json
# records:
node tools/fetch_place.mjs <place folder>/place.json --geofabrik <region id> --dry-run \
  [--cache <folder>] [--ept <URL of the survey's ept.json>]

# The same, for real, the region file kept in a cache folder of your choice:
node tools/fetch_place.mjs <place folder>/place.json --geofabrik <region id> \
  --download --max-bytes <n> [--cache <folder>] [--ept <URL of the survey's ept.json>]

# Geofabrik's newest map snapshot instead of the recorded one, asked for:
node tools/fetch_place.mjs <place folder>/place.json --geofabrik <region id> --latest-snapshot ...

# The place's inventory of structures as its publisher gives it today, pinned
# (a first fetch of it, or a new file in place of the pinned one), asked for:
node tools/fetch_place.mjs <place folder>/place.json --geofabrik <region id> --latest-inventory ...

# A new place (writes <place folder>/place.json; without --place-dir,
# places/<id>/ in the repository); use --clip= because the coordinates
# start with a minus sign; --snap-to-cells grows the box to whole T2
# cells; --terrain-survey sets terrain_survey; --water-level (required)
# sets water_level_m, metres or none (PLACE.md); a new place records no
# snapshot, so it says --latest-snapshot:
node tools/fetch_place.mjs --new <id> --name "<display name>" \
  --clip="<lon>,<lat> <lon>,<lat> ..." --water-level <metres|none> [--snap-to-cells] --terrain-survey <survey> \
  [--place-dir <place folder>] --geofabrik <region id> --latest-snapshot (--dry-run | --download --max-bytes <n>)
```

The terrain raster and the optional lidar point cloud (`--ept`) can have
different survey names. If you omit the terrain survey, the error includes
a 3DEP catalog link for the provisional bounds before reading buildings.
If the named survey misses, the fetcher lists rasters intersecting the
requested bounds, with their catalog names, IDs, dates and vertical datums.
Intersection alone does not guarantee usable pixels across the place.
Choose the terrain survey by name with `--terrain-survey` for a new place
or `terrain_survey` in an existing recipe.

A new place is refused when its `place.json` exists already: fetch it as
an existing place. A place's folder can live outside the repository (a
separate places repository); a successful download switches its `data/` link to
`~/.worldkit-cache/snapshots/<manifest digest>/data`. Other checkouts
retain their own selection. Snapshot files hard-link to read-only objects
by SHA-256. Never edit those files. Preserve any unversioned directory
or link before switching. The regional cache defaults to
`~/.worldkit-cache/geofabrik`. Commands run from the repository root; `sources.json` records
paths from the place's folder and names the cached region file `<cache>/…`,
so the record names no machine's folders.

## A place on the halving grid

`--snap-to-cells` (with `--new`) replaces the clip polygon by the box round
its points grown outward to whole T2 cells (180° / 65536 each
way, `snapToCells` in `tools/lib/fetch-plan.mjs`): a side already on a cell
edge stays there. It prints the south-west and north-east cells, the
number of cells across and up, and the box's size in metres and km². A
place of whole cells has whole cells in its world tree (docs/WORLD.md).

`<region id>` is the region's id in Geofabrik's index
(https://download.geofabrik.de/index-v1.json, each feature's
`properties.id`; the ids are unique there): pick the smallest region
containing the place. The region file's URL is the index's
(`properties.urls.pbf`), never one made up from the id, so a change in
Geofabrik's folder layout is followed; an id the index lacks is refused
with the reason, and a path is not an id. **3DEP covers the United States
only**, so a place must be in the US (or bring its own terrain raster).
Paths in commands and in `sources.json` are relative to the repository root.

## What it does

1. **New place only:** writes a skeleton `place.json`: origin at the clip
   polygon's centroid, the default `terrain_grid_m` (1) and `chunk_size_m`
   (128), data under `data/`. (No spawn: the build starts the car on a
   road it picks.)
2. **OSM:** the map snapshot is settled first (The map snapshot, below):
   the one the place's `sources.json` records, or with `--latest-snapshot`
   Geofabrik's newest; a place recording none is refused unless the run
   says `--latest-snapshot`. Then Geofabrik's region index
   (https://download.geofabrik.de/index-v1.json): the region must exist by
   its id and contain every point of the clip polygon
   (`checkGeofabrikRegion`); a wrong region would give an empty extract.
   The region file is kept in the cache (`--cache`, default
   `~/.worldkit-cache/geofabrik/`) under its own dated name, checked
   against its MD5; its snapshot time is read
   (`osmium fileinfo --get=header.option.osmosis_replication_timestamp`)
   and, for a recorded snapshot, must be the recorded one. The clip polygon,
   with the place's sea area (docs/PLACE.md, `sea_area`: the build finds
   its sea cells from the coastline there, and refuses a water cell with
   anything mapped in it that is not water, so it must see that map), is
   the extract's record, `data/clip.geojson`: written and committed with
   the extract (staged as `data/clip.part.geojson`, above), rewritten once
   the extract is cut with its SHA-256 (`extract_sha256`), and read by the
   build of a place with a sea area, which refuses a record of another
   extract or one that leaves part of the sea area out. A sea cell needs
   nothing else fetched: the terrain and the point cloud are fetched for
   the outline only (a sea cell's water is the water level, its survey
   never read for it). It is cut out:
   `osmium extract --polygon data/clip.geojson --strategy smart --set-bounds`.
   The `smart` strategy keeps whole ways and multipolygons that cross the
   boundary, so buildings and roads at the edge are complete. An extract
   with no buildings and no highways fails (`assertPlaceContent`): the
   check guards against a wrong region or clip polygon. The build needs
   more than that: it starts the car on a vehicle road the car may use
   inside the start cell, and refuses a place with none there ("the start
   cell ... has no stretch of vehicle road"; `build-slice.mjs`, Where a car
   can start). A place of only trees and paths does not build.
3. **Terrain:** one 3DEP ImageServer `exportImage` request, in the same form
   as the committed fixture (tests/fixtures/3dep/README.md): `bboxSR` and
   `imageSR` 4326, `pixelType=F32`, `format=tiff`, `compression=None`,
   bilinear resampling, `noData=-999999`.
   - **No data:** every export is asked for `noData=-999999` and must
     declare it (GDAL_NODATA), or it is refused (`checkTerrainImage`).
     Asked without it, the service writes the survey's no data as 0.0
     and declares no no-data value, and leaves out of the file each
     128-pixel tile that holds no data at all, which the reader reads as
     missing: a no-data pixel then came back as 0.0 or as missing by where
     the request's tile grid fell, and two requests cut differently
     disagreed on it (measured 2026-11-26: the survey's own 1 m tile holds
     no zeros there, only water at −1.07 m and its no-data value; asked
     with `noData`, two cuts agreed on every pixel). The service states
     no no-data value of its own (its description and a raster's info
     carry none); −999999 is the 1 m survey tiles' own and lies outside
     any elevation on Earth (`NO_DATA` in `tools/lib/terrain-pieces.mjs`).
   - **Area:** the box round everything the pipeline reads terrain for,
     grown by the survey margin the build checks (`surveyMarginM` in
     `survey-gaps.mjs`: 10 m at a 1 m grid and the default levels, more on
     a coarse grid) and one pixel, snapped to whole pixels
     (`terrainRequest`): every chunk the clip polygon touches; every
     T2 cell round the outline (the box of the outline's cells, a
     coordinate on a cell edge taking no cell beyond: without a water level
     the build meshes the cells built whole, and checks the survey there and
     in the margin round them: CHUNK_FORMAT.md, No data in the survey), and
     never a sea cell (PLACE.md, `sea_area`: its water is the water level;
     land near one reads the survey inside it only within the margin, which
     the area holds); and every building whose centroid lies in the
     outline (`placeBuildings` on the outline alone), its whole footprint (the
     roof step and the build read the ground along its whole outline). The
     buildings are the new extract's, so the area is known only once the
     extract is cut: a dry run without the region file in hand plans the
     terrain without them and has no total, saying so. What else reads
     terrain past the cells and is not covered (the graded roads, retaining
     walls and the drive check read whole ways that touch the place): see
     Terrain readers below.
   - **Pixel size:** half a terrain grid step (0.5 m for the default 1 m grid),
     never coarser than 1/3 arc-second (about 10 m), 3DEP's seamless
     resolution. Square in degrees, as the service returns them. 1 m lidar
     exists in many places; the grid samples whatever the source has.
   - **Size limit and pieces:** one export is at most 8000 px either way:
     the 3DEP service's own limit, not the harness's memory (its
     `maxImageWidth` and `maxImageHeight` in its `?f=json` description:
     8000 and 8000, read 2026-11-10 and 2026-11-26). It refuses images far
     smaller than that too: on 2026-11-18 a 3257 × 2574 px float32 export
     (8.38 Mpx) and a 2900 × 2900 px one failed with HTTP 500, "Error
     exporting image", while 3257 × 2300 (7.49 Mpx), 3000 × 2400 and
     4100 × 1000 px came back. Its real limit is not published. A request
     larger than 8000 px either way or than `MAX_EXPORT_PIXELS` (4 Mpx) is
     cut into pieces (`terrainPieces` in fetch-plan.mjs): columns first,
     as few and as even as fit 8000 px, then rows, as few and as even as
     fit both limits at the widest column (a request no wider than 8000 px
     is one column of full-width rows). All are on the whole request's
     pixel grid, each sharing its first row and first column with the
     pieces before it. They are fetched one at a time into
     `terrain-pieces/` in the regional cache and joined, without resampling, into the one
     `terrain.tif` the pipeline reads (`tools/lib/terrain-pieces.mjs`: a
     float32 GeoTIFF in strips, PixelIsArea, EPSG:4326, missing pixels
     −999999 named in GDAL_NODATA; a piece is kept under
     the request it answers until the whole fetch is in place, so a fetch that
     fails later, or is stopped, given again asks only for the rest). The join compares
     every shared pixel, the same pixel exported twice, and stops where
     they differ by more than 1 mm or one is missing where the other is
     not; `sources.json` lists the pieces and what each one's shared pixels
     compared. The 1 mm is not a guess at equality: the service resamples
     each export on its own, and the same pixel exported twice came back
     up to 0.2 mm apart (a city place, 3 pieces) and 0.7 mm apart (100
     cells, 36 pieces, 75,515 shared pixels), measured 2026-11-26; a real
     fault (a piece off its grid, another raster) moves pixels far more.
     The fetch says how far the place's cells and buildings take the area
     past its chunks (metres each side, and the chunks' area alone in
     pixels and pieces), and `sources.json` records it (`terrain.area`)
     with every piece. A piece that fails (after the busy replies are asked again,
     below) stops the fetch, named by its number, rows and columns.
   - **Checked:** every export (the one export, or each piece) must read
     as a float32 GeoTIFF in EPSG:4326 of the requested size and pixel size with its
     corner at the requested bbox's (`checkTerrainImage`), on its `.part`
     file, before it is kept: an error page sent with HTTP 200 stops the
     fetch and leaves the old `terrain.tif`. The joined raster is checked
     the same way, as an assertion on the join's own writing: with every
     piece checked and the join checking the pieces against the first
     piece's grid, only a fault in the writer could trip it.
   - **Busy replies:** HTTP 429, 502, 503 and 504 are asked again after 5,
     20 and 60 s; any other failure stops the fetch.
   - **Survey lock** (`place.json` must name a `terrain_survey`, for
     example `XX_Example_B23`, made up; a place naming none is refused
     before anything is asked for, since only the survey's rasters state the
     terrain's vertical datum): 3DEP's default mosaic picks the best
     available raster at each point, which can mix surveys of different
     years. Before the export, one catalog query
     (`ImageServer/query?where=Name LIKE '%<survey>%'`, within the terrain
     bbox, `outFields=*`, `f=json`) finds the survey's rasters; their names
     are matched again exactly, a name being the survey's or ending in
     `_<survey>` (LIKE reads `_` as any character, and `%…%` would also
     match `_B23` for `_B2`), and the export gets a lock-raster mosaic rule
     (`mosaicRule={"mosaicMethod":"esriMosaicLockRaster","lockRasterIds":[...]}`).
     Raster ids are not stable, so they are looked up at every fetch and
     never stored. If no raster matches, one more catalog query without
     the name filter lists intersections within the same byte budget and
     the fetch stops. A truncated response (`exceededTransferLimit`)
     also stops the fetch because paging is not implemented.
     Each raster's `VerticalDatum` (the
     catalog's words, such as "North American Vertical Datum of 1988 (NAVD
     88)") is read as the datum module's code (`NAVD88`); a raster stating
     none, one the harness does not know, or two among the rasters stops
     the fetch. The dry run asks the query too (a
     dry run whose answer is missing notes that the lock was not run,
     plans the export unlocked, and has no total: the vertical datum is
     not known). That the catalog's
     `Name` field holds names like `USGS_1M_10_x12y345_XX_Example_B23`
     is also to be confirmed at the first real fetch.
4. **Point cloud** (only with `--ept <URL of ept.json>`, after the OSM
   extract, whose buildings and decks set its area): see Point cloud below.
5. **Inventory of structures** (only when `place.json` states a
   `structure_inventory`): see A public inventory of structures below.
6. **`sources.json`:** the exact URLs and commands, the region's `-latest`
   file as the index gives it, the dated file this fetch used (The map
   snapshot), its size, MD5, replication timestamp and download
   time, the terrain request time, bbox, size, pixel size, bytes (and its
   pieces and seams), the point cloud's record, the inventory's pin and
   record, and the harness commit that fetched. With a survey lock, `terrain.survey` records
   the survey's name and acquisition date (the date, or first/last date, of
   the catalog's one date field over the locked rasters; `null` when the
   catalog has no single date field), and `terrain.url` is the request
   without the lock's raster ids. `terrain.transformation` names the
   service's own transformation from its NAD83 rasters to the EPSG:4326
   export, ESRI:108190, and `terrain.vertical_datum` the vertical datum
   its heights are on, the catalog's `VerticalDatum` for the survey's
   rasters as the datum module's code (`NAVD88`; Datums).
7. **`ATTRIBUTION.md`:** OpenStreetMap (ODbL 1.0, share-alike for anything
   derived and shared) and USGS 3DEP (public domain), the lidar point
   cloud's source when one was fetched, and the inventory's credit and
   licence when the place states one.
8. **`catalog.json`:** a skeleton building catalog from the OSM extract
   (docs/CATALOG.md); if one exists, new buildings are added and nothing is
   changed or dropped. Unreadable footprints are skipped and reported.

Downloaded data (a place's `data/`, the cache) stays out of Git;
commit `place.json`, `sources.json`, `downloads.lock.json`, `ATTRIBUTION.md`
and `catalog.json` with the place. A successful acquisition records the
source file digest and each downloaded file's SHA-256. A configured
[remote cache](WORLD_STORAGE.md#shared-build-cache) receives that snapshot
after local metadata is written. An optional
[inputs backup](WORLD_STORAGE.md#backing-up-inputs) receives it too, with
the regional map. Source fetches retain their byte limits.
A build can restore missing pinned files independently of a source fetch.

## The map snapshot

A place's map is one dated Geofabrik file (a day's snapshot of the
region), and its way ids, and so its world tree's spots, hold for that
snapshot only. `sources.json` records it: `osm.resolved_url` (the dated
file, by its name), `osm.md5` and `osm.replication_timestamp`. A fetch of
a place that records one takes that file again:

- from the cache, when a file there under its name has the recorded MD5;
- else from beside the region's "-latest" file as the index gives it (the
  folder Geofabrik keeps the region's dated files in, wherever that is
  today), its `.md5` there required to be the recorded MD5, the download
  checked against it, and its snapshot time against the recorded one;
- else, when Geofabrik answers that it no longer has it (HTTP 404 or 410
  for its `.md5`), from your own
  [inputs backup](WORLD_STORAGE.md#backing-up-inputs), if you set one and
  it holds the file: checked against the recorded MD5, and counted against
  the byte limit;
- and without such a copy, the fetch is refused, naming the file, its MD5 and
  time, and saying that a newer snapshot is taken only on request. Any
  other failure (a server error, a refusal such as 403, a busy reply or
  a cut connection still failing after the retries, the byte limit) is
  reported as "could not be read", as itself, and says nothing of a
  newer snapshot. It never follows "-latest" on its own.

A file in the cache under the dated name whose own MD5 is not the
snapshot's is said to be exactly that ("the cache's <name> has MD5 ...,
not the snapshot's"), not "not in the cache"; a download replaces it
only once the new file has passed its check.

**One name rule.** A region file is kept in the cache, and recorded,
only under a dated name (`datedFileName` in fetch-plan.mjs): the last
part of its URL's path, no query or fragment, letters, digits, `.`, `_`
and `-` only, ending in `.osm.pbf`, not a `-latest` file. The same rule
holds for a recorded `resolved_url` and for where `-latest` leads with
`--latest-snapshot`, so whatever a fetch of the newest keeps, a later
fetch of the recorded snapshot accepts; anything else is refused before
it is downloaded.

**The cache's old naming.** Before 2026-11-21 the fetch kept the region
file as `<region path, "/" as "_">-latest.osm.pbf`, whatever day it
held. Such a file is never taken as a snapshot (its name does not say
which). When the recorded file is not in the cache under its dated name,
the fetch names any `*-latest.osm.pbf` files there and says to rename
the one whose MD5 is the recorded MD5 to the dated name (the record's
`resolved_url` gives it); renamed, it is the snapshot.

`--latest-snapshot` asks for Geofabrik's newest: where the region's
"-latest" file leads today, recorded as the place's snapshot from then on.
A newer snapshot can renumber ways and leave decisions in the world tree
stale (docs/PLACE.md, Decisions), so it is the person's choice, said on
the command line. A record naming a snapshot only in part (no MD5, say) is
refused, not guessed round; so is a record of a map from another provider
(a place whose map came another way has no dated file to fetch again).

## The dry run

A dry run is for knowing, before a download, what it would bring and how
big it is: its total is a limit to give `--max-bytes`, never below what
the download counts (`dryRunIo` in fetch-flow.mjs, the command line in
fetch-command.mjs).

On a first run without the regional map, the provisional terrain size
covers chunks and cells. Whole buildings can extend beyond them, and
buildings and decks determine which lidar nodes to fetch. The dry run
names the missing cache file and prints the command to repeat once the
dated map is there. A real fetch caches the map after checking its MD5,
even if the remaining budget stops the fetch later.

For a terrain download split across requests, each checked piece reports
its number, pixel range and byte count. The join reports how many shared
pixels it compared and the largest height difference.

- **What it reads.** Local files: the cache's files by their real MD5 (a
  file there is the snapshot only if its own MD5 is), the region file's
  snapshot time (`osmium fileinfo`) and, to plan the point cloud, the
  region file itself, from which it cuts the place's extract (so the
  point cloud's area is the grown place's, not an old extract's). The
  network, its one source of answers (no stand-in files): Geofabrik's
  index, an `.md5`, where a URL leads, a file's size on HEAD, an EPT's
  description and hierarchy files, the 3DEP catalog query, through a
  metered reader of at most 64 MB.
- **What it writes.** Nothing to the place and no download. One scratch
  folder in the cache, `<cache>/dry-run-<process id>/`, made only when
  the region file is in hand (so a dry run never makes a missing cache
  folder), named when it is made, holds the clip polygon and the place's
  extract (the size of the place's map, not of the region), and is
  removed at the end. A dry run that is killed leaves it; the next dry
  run removes every `dry-run-<id>` folder whose process no longer runs
  (asked with signal 0, which sends nothing) and says so. A folder whose
  process id is in use, its own or another process's that was given the
  id since, is left alone.
- **Its total** is what a download counts against `--max-bytes`: every
  download's size (a region file or point-cloud node by its HEAD, exact)
  plus the bytes of the network's answers it read, which the download
  reads and counts again. A terrain export's size is not known before it
  is made, so it is counted at its upper bound (`exportTiffBound`): its
  float32 pixels padded to whole 256-pixel tiles each way, and 64 KiB of
  header. The service sends 128-pixel tiles (two exports measured on
  2026-11-18: ceil(w/128) · ceil(h/128) · 65536 bytes and a header of
  1014 and 2886 bytes), well inside the bound; a service that changed to
  larger tiles would take a download past the limit, which stops it,
  saying so, with nothing kept. The total line says when it holds such a
  bound.
- **No total.** When a size or a step cannot be known (no size on HEAD,
  an answer it could not ask, a region file not in hand to cut the
  extract from, and so the terrain's buildings not known, no index), the dry run says so as it goes ("NOT PLANNED:
  ..."), and the command line fails at the end with "the dry run has no
  byte total", listing why. A dry run without a total never looks like
  one with nothing to fetch.

## Datums

Every geographic source states its horizontal and vertical datum and goes
through one module, `pipeline/lib/datum.mjs`, to the build's one frame:
horizontally WGS 84 as ESRI:108190 (`WGS_1984_(ITRF00)_To_NAD_1983`) gives
it from NAD83, vertically NAVD88. ESRI:108190 is what the 3DEP terrain
service applies to an export asked for in EPSG:4326 (its NAD83 and WGS 84
exports of one window lie (−1.17, +0.54) m apart; ESRI:108190 by PROJ
gives (−1.162, +0.551) m, measured 2026-12-04), and the map is drawn in
WGS 84. Handled: horizontally `WGS 84` (the frame) and `NAD83(2011)`
(ESRI:108190 inverted, by proj4's `+towgs84`, within 0.1 mm of PROJ's
own); vertically `NAVD88`. Anything else is refused, naming the source
and the datum: a bare `NAD83` (no realization: its realizations lie up to
a metre apart), a WKT carrying its own `TOWGS84` (the module chooses the
transformation, never a file), WKT2 (named by its root: it can wrap a
system with its own transformation, a `BOUNDCRS`, and no source the
harness reads writes it; every WKT goes through `requireWkt1` before
proj4), any other vertical datum. A source that
states no datum is refused too, but for one exception named in the
module: the bridge inventory, "datum unstated, used only to match decks to
inventory records, at about 30 m" (A public inventory of structures).

| Source | States its datum by | Where |
|---|---|---|
| Map (OSM extract) | its definition: WGS 84 (the frame; nothing to read) | — |
| Place file, T2 addresses | their definition: WGS 84 (the frame; nothing to read) | — |
| Terrain | horizontally its GeographicTypeGeoKey, 4326 only; vertically its record, `sources.json` `terrain.vertical_datum`, from the 3DEP catalog's `VerticalDatum` for the survey's rasters (the service's exports state none) | `terrain-raster.mjs` (the raster), `terrainVerticalOf` (the record, read by the derive steps) |
| LAS / LAZ tiles | their WKT1 (or `--crs`): its datum and its vertical datum (a `COMPD_CS`), both stated; a tile with no vertical system is refused | `datum.mjs datumOfWkt` from `derive-heights.mjs readSurvey`, `point-cloud.mjs planTransform` |
| EPT | the fetch's record, `sources.json` `point_cloud.datum`, for the folder it names; never the EPT's own `srs` | `point-cloud.mjs eptDatumOf` |
| Survey description | `survey.json` `vertical_datum`, a code (`NAVD88`) | `roof-heights.mjs validateSurvey`, `decks.mjs validateDecks` |
| Bridge inventory | none: the named exception | `nbi.mjs readNbiDelimited` |

A survey's sources and its `vertical_datum` each pass `requireVertical`,
which allows NAVD88 only, so they are on one vertical datum with no
comparison between them.

**Heights: record only** (the owner's decision, 2026-12-04). Each source's
height datum is a required code in its source record, taken from what the
provider publishes: the terrain's in `sources.json` `terrain.vertical_datum`
(the 3DEP catalog's `VerticalDatum`), the point cloud's in `point_cloud.datum`
(its sources' WKT `VERT_DATUM`), a LAS tile's in its own WKT, the survey's in
`survey.json` `vertical_datum`. A missing or unknown one is refused by name;
no raster is rewritten to carry it. NAVD88 is the only row today. The
owner's reasoning: at planet scale every source must state its height
datum, and every one is converted through one function (`requireVertical`;
with one row, the identity); a new region adds a row to the datum table,
never a new path; and the derive steps' ground check (the lidar against
the terrain, a source more than 0.25 m off refused, docs/HEIGHTS.md) is
what confirms each region's row.

## Terrain readers

Everything that reads the terrain, and how far past the place's chunks it
reads (from the code at the time of writing; "the place": the outline,
`clip_polygon` or the union of `areas`):

| Reader | Reads | Held by the fetch's area |
|---|---|---|
| build: the survey check and the meshes (`survey-gaps.mjs`, `slice.mjs`) | every cell built, whole, and the survey margin round it (10 m at a 1 m grid; without a water level all of it as land) | yes (the cells, the margin) |
| build and roof step: a building's ground (`buildings.mjs groundProfile`, `derive-heights.mjs readingAreas`) | every building drawn (centroid in the place), along its whole outline, however far it runs | yes (each footprint, the margin) |
| roof and deck steps: the survey's ground against the terrain (`derive-heights.mjs readSurvey`) | ground returns inside the place | yes |
| build `--grade`: the way fit and the covered stretches (`build-slice.mjs` survey) | every graded way with a point in the place, whole | **no**: a way can run hundreds of metres past the cells; past the raster's edge its missing survey is counted as 0 (a known fault, not changed here) |
| build: retaining walls (`wall-steps.mjs`) | every barrier line with a point in the place, whole | **no** (a missing height is skipped) |
| build: decks (`decks.mjs` groundAt, surveyAt) | stations in the place, and a carried deck's ends along the road it carries on to | stations: yes; carried ends: not measured |
| drive check (`drive-run.mjs`, `drive-check.mjs` surveyAt) | points of its routes on what the build drew (the cells built) | yes (the cells) |
| suspects (`suspects.mjs`) | the built quarters' grid vertices | yes (the cells) |

Measured on two real places (2026-11-26, the map snapshot of 2026-11-17;
the place's buildings with `placeBuildings`, graded ways and barrier
lines with a point in the place): on a 25-cell city place (128 m chunks)
no building ran past the old area (the chunks and 3.3 m), 35 of 617 ran
past the cells, at most 24.9 m; graded ways ran up to 264 m past the
cells, barrier lines 63 m. On a 100-cell place of two islands and a city
box (64 m chunks), one building of 1486 ran 39.3 m past the old area
(the roof step stopped on it), 46 ran past the cells, at most 79.5 m;
graded ways up to 451 m, one barrier line 2.6 km.

A reader that meets the raster's edge: the roof step refuses before it
reads a point, naming each building, the first spot without terrain, its
outline's extent and how far it runs past which edge of the raster
(docs/HEIGHTS.md). The build reads the same ground (`groundProfile`) and
still stops there with the surface's own error, naming the spot only.

## Point cloud

The derive steps (docs/HEIGHTS.md, docs/DECKS.md) read a survey's point
cloud from disk; `--ept` fetches it from the survey's public Entwine Point
Tiles copy (3DEP keeps one per work unit on the AWS Open Data bucket
`usgs-lidar-public`; the URL names the copy's `ept.json`). The code is in
`tools/lib/point-cloud-fetch.mjs`.

- **The area** (`pointCloudArea`) includes all terrain exports, every
  building whose centroid lies in the outline
  (its whole footprint is read), and every structure way's stations in the
  outline grown by its half width, the no-ground corridor (`SEEN_MARGIN_M`)
  and half a station. The enclosing rectangle includes the gaps between
  disjoint exports. Check the planned bytes and confirm that the chosen
  EPT covers the new ground. [Wall fitting](MAPPED_WALLS.md) reads the
  fetched LAZ nodes across that area. The fetch converts the rectangle
  to the EPT's own coordinates (its
  `srs.wkt`, each edge sampled so a curved edge is held; with no datum
  step, so the area is up to the datum shift, a metre or so, off where its
  points lie, which the margins hold).
- **The datum** (`eptSourcesDatum`): an EPT's `srs` names the system it
  was written in, not the datum its points are on. The USGS copies were
  reprojected from their sources to EPSG:3857 by PDAL with EPSG:9774, a
  null operation, so their numbers stay on the sources' datum
  (NAD83(2011) on the first place) under WGS 84's name. The fetch reads
  the copy's `ept-sources/manifest.json` and the metadata of every source
  whose bounds meet the area: each must name its horizontal and vertical
  datum in its WKT, all the same; each must have been reprojected to the
  EPT's srs (`filters.reprojection`); and the sources' bounds in the EPT
  must lie where their own bounds fall with no datum shift (each source
  within 0.1 m, so one shifted source among good ones is not hidden; a
  datum transformation moves them a metre or more). Anything else stops
  the fetch, named; a dry run that could not read them has no total. On
  the first place: 16 sources, NAD83(2011) and NAVD88, each within 0.5 mm
  (measured 2026-12-04).
- **Pier coverage.** The fetch plans terrain and point-cloud bounds from
  the outline. [Pier extensions](PLACE.md#piers) are decided after the
  fetch. A pier past the terrain margin is refused. A building beyond the
  point cloud is listed as unmeasured.
- **The nodes** (`planEptNodes`): the hierarchy is walked from its root
  file, a sub-hierarchy file read only where its cube meets the area (a
  file naming any node not inside its own, such as one looping back up,
  stops the fetch), and
  every node with points whose cube meets the area across (heights not
  limited) is taken. The nodes split the points between them, coarse ones
  holding a thin sample of a wide cube, so they reach beyond the area and
  hold more points than it. An EPT with no node over the area stops the
  fetch (another survey's copy?).
- **The download**: every node is sized first (HEAD; a node without a
  size stops the fetch, and leaves a dry run without a total), the total set aside against the run's limit,
  then fetched 8 at a time into `data/point-cloud/ept-data/`, each within
  its own size and checked as `.part` against its size and, where its ETag
  is a plain MD5, its MD5. A staged node can be reused only when its size
  and MD5 match a plain MD5 ETag. Budget for a new download when that
  check is unavailable. `ept.json` and the hierarchy files read are
  kept beside it, and `data/point-cloud/nodes.json` lists every node (key,
  points, bytes, ETag). The folder is what the derive steps take as
  `<point-cloud-folder>`.
- **The record** (`sources.json` `point_cloud`): the EPT's URL, its
  publisher and credit by the URL's host (`EPT_PUBLISHERS` in
  fetch-flow.mjs: the USGS 3DEP public bucket; any other host is recorded
  as `ept:<host>` with no credit, and `ATTRIBUTION.md` says the credit is
  not known and must be added), its coordinate system, `datum` (`{
  horizontal, vertical, sources, max_shift_m }`, the datum its points are on,
  which the derive steps read it on), the area (lon/lat, its parts, and in the EPT's
  coordinates), the number of nodes, points and bytes, the hierarchy files
  read, a SHA-256 of the node keys and the time.
- **Undated times:** the public EPT copy's GPS times read as undated (not
  adjusted standard GPS time; 2026-11-18, all 6304 nodes of one place), so
  the derive steps cannot check the flight day from it and say so; the
  survey's tiles carry dated times.
- **Not checked here:** that the copy is of the survey the terrain is
  locked to. The derive steps check its ground against the terrain and its
  GPS days against `survey.json` (docs/HEIGHTS.md); the URL names the work
  unit, and choosing it is the person's.

## A public inventory of structures

A place may state a public inventory of structures (docs/PLACE.md,
`structure_inventory`: its reader, the publisher's URL and the file to keep
it in); the build reads it at its pin and lists it against the decks
(docs/DECKS.md, The inventory of structures). The fetch
(`fetchStructureInventory` in fetch-flow.mjs) gets it like the map
snapshot: **pinned, a new one only on request.**

- **Its datum:** none stated (the record format gives degrees, minutes
  and seconds and names no datum). It is the one source let through
  without one, the exception named in the datum module (`UNSTATED_DATUM`
  in pipeline/lib/datum.mjs; Datums, above): "datum unstated, used only to
  match decks to inventory records, at about 30 m" (the owner's decision,
  2026-12-04). Any other source stating no datum is refused.
- **The pin** is `sources.json` `structure_inventory`: the reader, URL and
  file, its bytes and SHA-256, the publisher's `Last-Modified` time, the
  time fetched, and the publisher, credit, licence (as the publisher's
  pages state it, with what was read and when), its record layout and
  coding guide, all from the reader's source record (`NBI_SOURCE` in
  pipeline/lib/nbi.mjs). The build checks the file against the pin's size
  and SHA-256 and refuses another file, naming it and both pins.
- **With a pin** of the place's reader, URL and file: a file on disk at
  the pin is kept, not downloaded again. Else the publisher's file is asked
  for its size (one other than the pin's refused before downloading) and
  downloaded to its staged name (`.part` before the extension, as the
  terrain), and its size and SHA-256 must be the pin's or the fetch is
  refused, naming both. A pin of another reader, URL or file is refused.
- **No pin, or a new file:** refused unless the run says
  `--latest-inventory`: the publisher's file as it is today, pinned. It is
  pinned only once it reads in its reader's layout (an error page sent with
  HTTP 200, or a header with no record, is refused, nothing kept). A
  missing or other pin is refused at the start, before the map, terrain
  or point cloud is asked for. A publisher re-issues such files (the
  NBI once a year, under a new URL), so a change is the person's choice,
  as a newer map snapshot is.
- **The dry run** plans it at the size the publisher gives on HEAD and
  holds that against the pin.

**The readers.** One a publisher's format, named in `INVENTORY_READERS`
(pipeline/lib/deck-inventory.mjs); a place's URL must be https on the
reader's publisher's host, whose format and licence the reader knows.
Today one: `fhwa-nbi-delimited`, the US National Bridge Inventory's
delimited files (FHWA; one file per state per year, for example
`https://www.fhwa.dot.gov/bridge/nbi/2025/delimited/<state>25.txt`; 2025
is the newest year published, read 2026-11-27). Its columns are read at
the positions of the publisher's NBI Record Format
(https://www.fhwa.dot.gov/bridge/nbi/format.cfm: the items in order, an
item with segments as its segments; measured on the 2025 California
file: its header names the format's 118 items and segments in that order,
then the download-only fields but "Washington Headquarters Use"), the
header checked to name the expected item at every column read, and its
values coded as the Recording and Coding Guide (report FHWA-PD-96-001,
1995, https://www.fhwa.dot.gov/bridge/mtguide.pdf) says. The download page
says delimited files are comma separated with a single quote as text
qualifier. Both FHWA pages answered "SERVER ERROR" on 2026-11-27 and were
read from the Internet Archive's copies (2026-07-15 and 2026-07-18); the
data files themselves answer.

**The NBI's licence, as its publisher states it:** none. The download page
names no licence or terms; every file's link passes through a notice
(`disclaim.cfm`) that quotes only 23 U.S.C. 409 (data compiled for highway
safety may not be discovered or admitted as evidence in an action for
damages at a location it names). data.gov's catalog record of the
National Bridge Inventory, publisher FHWA, carries the U.S. Public Domain
label (http://www.usa.gov/publicdomain/label/1.0/); another, older record
of it says CC0 with "otherRestrictions". As a work of the U.S. federal
government (17 U.S.C. 105) it is in the public domain in the United
States; the credit asked for nowhere, given anyway: "Federal Highway
Administration, U.S. Department of Transportation: National Bridge
Inventory".

## Why Geofabrik and osmium, not Overpass

Both give the same ODbL data with the same attribution. For a small place,
Overpass downloads only a few megabytes where a Geofabrik region is hundreds
of megabytes (once, then cached). Geofabrik wins on what matters most here:

- **A frozen, checkable snapshot.** A Geofabrik file is a published file
  with an MD5 and a replication timestamp in its header. Recording both pins
  exactly which OSM data a place was built from, and the region file can be
  kept to rebuild or re-cut the place later. Overpass answers from a live,
  changing database; its `[date:...]` attic queries can freeze a date, but
  the answer depends on the server's state and version, with nothing to
  check it against.
- **Reproducible cuts.** Re-running the same `osmium extract` on the same
  file gives the same extract, offline. osmium is already the pipeline's OSM
  reader.
- **Complete edges.** `--strategy smart` completes ways and multipolygons
  crossing the boundary; with Overpass the query has to recurse correctly to
  get the same.
- **No usage limits.** Public Overpass instances have fair-use quotas and
  query timeouts; a file download has neither.

## What the first real fetch found (2026-11-18)

The first real run of the network io, on one owner-approved place (1.2 km²
of T2 cells, a survey locked by name, with its EPT point cloud):

- **The export limit** is not the advertised 8000 px: see Bands above.
- **The catalog's `Name`** of a survey's raster is the survey's own name
  (one raster for the whole survey, its footprint the survey's), not the
  `USGS_1M_…_<survey>` form the code had expected; the exact match takes
  both. Its one date field (`AcquisitionDate`) gave the flight day.
- **Geofabrik's `-latest`** URL redirects to the day's dated file; the
  `.md5` beside `-latest` and the dated file could differ across a
  midnight, so the dated file and its own `.md5` are fetched.
- **Transient failures:** a 3DEP export answered HTTP 502 once, and DNS
  lookups for the EPT bucket failed now and then under 8 parallel requests
  (`ENOTFOUND`); both are asked again (Busy replies, above).
- **Two shared rows** of the banded export differed by at most 0.2 mm:
  the same pixel exported twice is not bit-identical, so the seam check
  allows 1 mm.

## Not yet

- A survey's catalog paging (`exceededTransferLimit`) is refused, not
  handled.
- Nothing checks that an EPT copy is of the survey the terrain is locked
  to (Point cloud, Not checked here).
- **Rasters fetched before `noData` was asked for** (before 2026-11-26)
  hold 0.0 where the survey has no data, near its edge (up to a 128-pixel
  tile from the data): measured, a place by the water held about 675,000
  such pixels, none within 90 m of its outline, so no land is drawn at
  0 m; but the build's count of no data outside the outline
  (`no_data_outside_outline`) is too low there. They keep them until
  fetched again. Not changed.
- **A survey whose own no-data value came through as a number:** every
  export declares −999999, and the reader takes no data only where a pixel
  equals that (or is not finite, or lies outside −11000 to 9000 m). A
  survey whose no data the service passed through as its own value, say
  −9999, under the −999999 declaration would read as an elevation of
  −9999 m within that range; nothing checks it. Not seen on the survey
  fetched so far (its no data comes back as −999999), so not testable
  there.
- **A missing survey value becomes 0 in the way fit**
  (`build-slice.mjs` `survey()`, the `--grade` fit's reading of the
  survey): a graded way that runs past the raster's edge reads `null`,
  which JavaScript multiplies as 0, so the fit sees ground at 0 m there.
  A different fault from the one above (in the build, on any raster),
  still open.

## Adding terrain for a new area

The tile author finds the survey. Check the catalog footprint and date,
probe the actual export on land at both ends and at low spots, and compare
the vertical datum with the existing record. A catalog hit alone can
return only missing pixels. Keep the default `terrain_survey` for the
original areas. On a new area with a different source, add the survey name
to that area's object, for example `"terrain_survey": "XX_East_2021"`.

Run the usual fetch dry run, check the byte total and the survey locks,
then fetch and build the boundary tiles. Read the coverage and seam
reports and inspect the road joins in the game. The main export stays at
`terrain`. A distinct survey on area `east` writes `terrain-east.tif`
beside it and records its own request, date, datum and shared-pixel
checks in `sources.json` under `terrain.areas.east`. The lock covers
terrain only. A point cloud has its own source and coverage.

Separate exports must have the same vertical datum and disjoint bounds
including their margins. A touching or overlapping pair needs a measured
join before it can be used. No elevation is interpolated across a gap.
The build checks the source names, bounds and missing land samples.

For a source with different acquisition or decoding rules, keep those
rules in a clearly named source module under `tools/lib/`. Record which
survey and format it handles and test its output against known samples.
Keep survey names in place data. Avoid chains of place-specific conditions
in the build. Two short source readers can stay separate until the common
operations are clear.
