# Measured roof heights

Problems are allowed; hidden problems are not. A building is drawn as a
flat-roofed box as tall as the map says: its `height` tag (in metres, or
in feet and inches written the map's way, `40'`: classify.mjs
`parseMetres`), else its `building:levels` × 3 m, else a default guess of
6 m. The map is often
right and sometimes not, and the default guess is a guess. A public lidar
survey has measured most roofs. On the first test place a study compared
them: of 221 heights the map tags, 193 lay within 1 m of the survey's roof;
of 59 default boxes, 3.

So, once per place, a **derive step** reads the survey's point cloud from
files on disk and writes a small heights file per square into the world
tree. The **height step in the build** reads those files and draws a
building with the survey's roof where the measurement passes its trust
checks and the precedence below takes it; otherwise with the map's height,
as before. Every height taken from the survey and every measurement not
used is listed, with both numbers, the reason and the survey's flight date.
With no heights file the building keeps its map height or default.
Local measurements need only the filed results at build time. The
[wall fit](MAPPED_WALLS.md) separately reads a fetched point cloud
on a graded build with mapped walls.

With `"survey_heights": "defaults_only"` in the place file, only a default
height can be replaced. The build still checks and reports the measurement.
A mapped height or floor count takes precedence even on a stepped roof
(`mapped_height`). A `keep_map_height` declaration also protects a default
when newer photographs conflict with a survey. Omitting the option retains
the normal precedence below.

## Deriving the heights

```
node pipeline/derive-heights.mjs <place.json> <point-cloud-folder> --survey=<survey.json>
  [--world=<tree>] [--crs=<file holding WKT>]
```

- **The point cloud** is a folder already on disk: LAS or LAZ tiles in it,
  and/or an Entwine Point Tiles copy (its `ept.json` in the folder or one
  folder down, its nodes in `ept-data/` beside it or in the folder; binary
  or LAZ nodes). Every node on disk is read: EPT nodes split the points
  between them, so each point is read once. Where tiles and an EPT are both
  given, an EPT point inside a tile's extent is not read again (it is that
  tile's point), and how many were skipped is said.
- **No network.** The step reads files only. Fetching a point cloud for a
  place is the fetch tool's (`tools/fetch_place.mjs --ept`, docs/FETCH.md,
  Point cloud): a real download only on an explicit `--download` under a
  byte limit, of the EPT nodes over the area this step and the deck step
  read, into the place's `data/point-cloud/`.
- **The point files are data only.** Nothing in their folder is run or
  imported; the step reads their bytes.
- **`--survey`** names the survey in a small file of four fields, kept
  beside the data, not in the repository: `{ "id": the survey's own name,
  "flown": "YYYY-MM-DD" (the last day, for a survey flown over several),
  "vertical_datum": its heights' vertical datum as the datum module's code
  (`NAVD88`; words, such as "NAVD88 (GEOID18), metres", are refused),
  "credit": the credit line its producer asks for }`. They are written
  into every heights file, and a heights file whose survey states another
  is refused (derive it again).
- **`--crs`** gives the files' coordinate system as WKT where they carry
  none (a LAS file with only GeoTIFF keys: the harness resolves no EPSG
  codes).
- `--world` stands in for the place's `world`.

It is run once per place, and again when the survey, the measuring method
or the map's outlines change. On the first test place it read 266 million
points (9 LAZ tiles and 4,639 EPT nodes) in about three minutes; the Python
study of the same points took about eleven.

**Coordinates.** Each file's points go to longitude and latitude by proj4
from the WKT the file carries (LAS 1.4 `LASF_Projection` 2112, in a VLR or
an EVLR; an EPT's `srs.wkt`), on the datum the source is on, then through
the datum module to the build's frame (docs/FETCH.md, Datums: NAD83(2011)
to WGS 84 by ESRI:108190, about 1.3 m on the first place), then to the
place's plan by the place's own projection (`pipeline/lib/projection.mjs`),
so points, terrain and outlines are in one frame and go through the same
projection. A LAS file's datum is its WKT's, horizontal and vertical, both
stated (WKT2, a bare NAD83, a TOWGS84 in it, no vertical system, or a
datum the module does not handle refused, named); an EPT's is
the fetch's record, `sources.json` `point_cloud.datum` beside the place
file, for the folder it names (docs/FETCH.md, Point cloud: the USGS copies
say WGS 84 and hold their sources' NAD83(2011)), and an EPT without that
record is refused. Every source's vertical datum and the survey's
`vertical_datum` are NAVD88, the only one the module allows. proj4 runs on a lattice over each file's
extent and every point is interpolated in it; the lattice is refined until
it is within 5 mm of proj4 at every cell's middle (checked, and the largest
error written into the file). An EPT in Web Mercator is taken to the plan
like any other system, so its stretched metres (1 / cos latitude) are not
read as metres. Heights are taken as they are: an EPT copy of a survey
keeps the survey's heights.

**What the step checks, and stops on.**

- The survey's ground returns (class 2), one in 50, against the place's
  terrain where they lie in the place: all of them together, and **each
  source on its own** (each tile, the EPT as a whole), so one source on
  another datum is not hidden among good ones. A median past 0.25 m for
  all of them, or past 0.5 m for one source (a tile of steep slopes reads
  a little low against the terrain's 1 m grid: −0.23 m on the first test
  place; a datum mistake is metres), means the survey's heights are not on
  the terrain's datum, or it is not the terrain's ground; a source whose
  ground spreads more than 1.5 m (its 95th less its 5th percentile off the
  terrain; at most 1.18 m there) holds ground of more than one datum.
  Either way nothing is written. A source with too few ground returns on
  the place for a sample of 20 (one in 50) is checked on every ground
  return it has there instead. A source with fewer than 20 in all cannot
  be checked: it is named on the console and in each file's checks
  (`checked: false`), its points are still read, and every building
  measured with any of them names it (`unchecked_sources`, the flag
  `unchecked_source`) and is not trusted: its height is listed, never
  drawn. An EPT copy of a tile's point is not read twice, the points on
  the tile's own edge included.
- The flight day the survey file gives must lie among the days of its
  points' GPS times, where those are dated (adjusted standard GPS time;
  files and nodes whose times are not are counted, not read for it).
- A heights file in the tree that was edited by hand is never replaced or
  removed: nothing is written, and the file is named.

## How a roof is measured

Each value is a named constant in `pipeline/lib/roof-heights.mjs`, chosen
from the study and tested on one place.

- The buildings are the build's own: every map feature the slice draws as a
  building whose footprint's centroid lies in the place, its outline to the
  millimetre.
- The outline is shrunk 1 m inward (0.5 m where that leaves under a quarter
  of it, not at all where even that leaves nothing): a wall's returns, and
  the map lying about 1 m off the points, stay out.
- It is read on 1 m cells whose middle lies inside. A **roof return** is
  one of class 0, 1 or 6 (never classified, unclassified, building), more
  than 1 m over the outline's lowest ground (the place's terrain, read as
  the build places its box). The terrain must hold every outline whole
  (the fetch's area does: docs/FETCH.md, Terrain): a building whose
  outline reads terrain the raster lacks stops the step before any point
  is read, each such building named with the first spot without terrain,
  its outline's extent and how far it runs past which edge of the raster
  ("fails: the terrain raster does not hold the ground of ..."). Ground is classes 2 and 20; noise (7, 18) and
  withheld returns are never read; vegetation, water and bridge decks count
  as neither roof nor ground.
- **The roof** (`roof_m`) is the median, over the cells with a roof return,
  of each cell's **lowest** roof return, over the outline's lowest ground:
  under a tree or a deck the lowest return is the roof, the highest the
  tree. **Its top** (`top_m`) is the 95th percentile of the same. Beside it,
  the median of each cell's **highest** roof return (`roof_high_m`): on one
  roof the two agree.
- **Its middle** (`middle_spread_m`): the 60th less the 40th percentile of
  the same lowest returns. On one roof the cells round the median lie
  together; where they do not, the median falls between two levels.
- **Its spread** (`spread_m`) is read on the same lowest returns as the
  roof: their 80th less their 20th percentile, so a level counts towards a
  step only where it covers at least a fifth of the outline (an eave, a
  porch or a corner of clutter does not). The first method read it on the
  highest returns, as the study did; the roof and its step then described
  different surfaces.
- **Its lowest level** (`low_level_m`): the 20th percentile of the same
  lowest returns, the spread's lower end: the level a fifth of the cells
  lie at or under. A stepped roof whose map height lies under it is
  contradicted by the survey (The precedence, 6).
- **Roof cells** (`roof_cells`): how many cells hold a roof return; its
  **coverage** is their share of the cells (`coverageOf`). The file
  stores the count, never the share. Nothing over the roof is counted: a
  tree, a deck or a crane over part of it leaves each cell's lowest
  return, the roof's, as it is. Method version 6: the overhang check
  (a cell's highest return more than 5 m over its lowest on more than 5 %
  of the roof: not trusted) is deleted (the owner, 2026-12-05: "Scan
  corrects it"); it distrusted towers for their own walls. Files of
  version 5, which hold its counts (`overhung_over`, `overhung_under`)
  and its `overhang` flag, are refused: derive the heights again.
  **Ground share**: ground returns among all returns in the cells.
- A building with no return at all inside it lies outside what the survey
  (or its files) covers: it gets no measurement, and is named on the
  console.

## The heights file

One file per square holding buildings of the place:
`selections/<id>/<square>/roof-heights.json`, each building filed in the smallest square
holding its outline (a T2 cell, an ancestor or the shared root), as a lifted building is. Not one file per
place: the tree models the world, so a file per square stays small, changes
only where buildings are measured again and merges per square, as the
lists do.

It is a generated file of the tree: its first line says the derive step
wrote it and carries a digest of the rest; it is written whole, sorted, with
no timestamps, so two runs on the same data write the same bytes. A build
that reads one edited by hand fails, naming it; so does one of another
place, square, survey or method version, or a building measured in two
files. A run of the derive step removes the heights files of the place's
squares it does not write (a square left with no building).

```json
{"generated": "Generated by the roof-height derive step …", "digest": "sha256:…",
  "format": "world-harness/roof-heights", "version": 2, "place": "<id>", "square": "16/54614/47442",
  "survey": { "id": "XX_Example_B21", "flown": "2021-06-01", "vertical_datum": "NAVD88", "credit": "Lidar: …" },
  "method": { "version": 6, "text": "how every number is read, in words" },
  "checks": { "tiles": 2, "ept_nodes": 40, "points_read": …, "points_withheld_or_noise": …, "ept_points_in_tiles": …,
              "lattice_error_mm": 0.5, "ground": { "sampled": …, "median_m": 0, "p05_m": -0.3, "p95_m": 0.3,
                                                   "sources": [ { "source": "tile-a.laz", "sampled": …, "checked": true, "median_m": 0, "p05_m": …, "p95_m": … }, … ] },
              "point_days": ["2021-06-01", "2021-06-01"], "undated_sources": …, "not_covered": ["w…"] },
  "buildings": [ { "source_key": "w123", "outline_digest": "sha256:…", "outline_m2": 240.1, "shrink_m": 1, "cells": 180,
                   "ground_m": 21.5, "points": 720, "roof_points": 720, "ground_share": 0, "roof_cells": 180,
                   "roof_m": 9, "roof_high_m": 9.2, "middle_spread_m": 0.1, "top_m": 9.3, "spread_m": 0.4, "low_level_m": 8.8,
                   "flags": [] } ] }
```

(The made-up names and day above stand for a survey's own.) Per building:
`outline_digest` (a digest of the outline it was measured on, over the
map's longitude and latitude to 1e-9°: an origin or projection changed
later leaves it matched; version 1 digested plan x, z and is refused by
name, to be derived again), `ground_m` (the lowest ground of the outline it was measured
over), `roof_m`, `roof_high_m` and `top_m` (over that ground),
`middle_spread_m`, `spread_m`, `low_level_m` (over that ground),
`roof_points`, `cells` and `roof_cells` (whole numbers: the roof cells at
most the cells, no roof cell exactly when no roof), `ground_share`,
`outline_m2`, and `flags`: `no_roof`, `stepped`, `two_levels`, `low_roof`, `low_coverage`,
`few_points`, `mostly_ground`, `tiny_outline`, each a rule below that the
numbers meet or fail (the build reads the numbers; it refuses a file whose
flags are not the ones its numbers give). A file of another method version
is refused: derive the heights again.

## The trust rules

A measurement is trusted when all of these hold. Each is a named constant
in `roof-heights.mjs`, with a comment that it was tested on one place:

| Rule | Constant |
|---|---|
| a roof return on at least 80 % of the cells | `MIN_COVERAGE` |
| at least 200 roof returns | `MIN_ROOF_POINTS` |
| an outline of at least 20 m² | `MIN_OUTLINE_M2` |
| under half of the returns ground (half or more: the survey saw mostly ground) | `MAX_GROUND_SHARE` |
| one roof, not two levels: the medians of the lowest and the highest returns within 1 m, and its middle within 1 m | `TWO_LEVELS_M` |
| a roof of at least 2 m (under it a carport, a shelter or clutter on the ground reads so) | `MIN_ROOF_M` |
| a spread under 3 m (3 m or more: a stepped roof, its own rule below) | `STEPPED_M` |
| the outline's digest is the current map outline's | |

## The precedence

For each building with a measurement, in this order (the first that holds
decides, `chooseHeight`):

1. **The outline changed** since it was measured (its digest is not the
   current outline's): the map's height, listed.
2. **The ground changed**: the build's lowest outline ground lies more than
   0.5 m off the ground it was measured over: the map's height, listed.
   (Within that, the measured roof keeps its elevation: the height drawn is
   the measured roof over the build's own lowest ground.)
3. **Declared**: the place declares "keep the map's height" for the
   building (below): the map's height, listed with the declaration's reason.
4. **The map says the building is newer than the survey**: tagged
   `building=construction` or any `construction=*` (not finished), or a
   `start_date` or `opening_date` (`YYYY`, `YYYY-MM` or `YYYY-MM-DD`) that
   may lie after the flight (a year or month holding days after it counts:
   it cannot be told). Other dates (`~1940`, `1940s`) are not read. Element
   timestamps are not read: they say when the map was edited, not when the
   building was built. (On the first test place no building carries such a
   tag: its latest `start_date` is 1948.)
5. **Not trusted**: any trust rule but the spread fails, among them low
   coverage and mostly ground: the map's height, listed with every rule
   it fails.
6. **A stepped roof** (spread 3 m or more): where the map has no height,
   the measured roof instead of the 6 m guess ("stepped roof, one box").
   Where the map's height or levels lie more than 1 m under the roof's
   lowest level (`low_level_m`, over the build's own lowest ground), the
   measured roof, drawn as one box at its typical roof ("stepped roof: the
   map's height lies under every level the survey measured"): no level a
   fifth of the roof covers is that low, so the map's height is not one of
   the building's levels. Otherwise the map's height or levels ("stepped
   roof: the map's height kept"). The rule is one-sided: a map height over
   the roof's top is kept, because it may be a building finished after the
   flight, and the survey cannot tell that from a wrong tag. Which of the
   two wins there (the survey's date against a date in the map) is an open
   question for the owner, not a rule here.
7. **The default guess**: replaced by the measured roof, always.
8. **A height tag or levels**: replaced by the measured roof when they are
   more than 1 m apart; within 1 m the map's stays (it is not overridden
   for noise; listed as "within 1 m").

The never-buried net (`pipeline/lib/buildings.mjs`, docs/WORLD.md) then
applies to whatever height was chosen. A one-storey retail or commercial
building inferred from levels alone keeps 2.8 m of uphill wall when no
laser top was accepted. Explicit heights, measured roofs, raised bases
and separate parts use the usual half-height rule. A lift of a measured
height is said to be one ("the survey's measured roof"). It lifts no roof
past the top the laser saw (`seen_top_m`: `top_m` over the measurement's
own ground), if that is at most 1 m under the given roof or over it: the
short uphill wall is then real. Half a metre of wall always stays over the
highest ground. This top counts even where the roof is not trusted, since
the trust rules ask which level is the roof and the net only how high
anything stood. It does not count for a changed outline, a building newer
than the survey or one with a declaration, nor where the laser saw a
roof on under 80 % of its cells: a shrub on open ground is no roof. One case
stays open: on a steep lot that was empty when surveyed and built on since,
with no `start_date` in the map, weeds and cars uphill can pass for a roof, and
the new building is then raised less than it should be.

## Declaring "keep the map's height"

Where the survey is wrong for a building (it was changed after the flight,
say) and the map is right, the place declares it in the world tree, as any
decision: a folder `building_height.<map key>` (the spot id
`building_height:<map key>`), filed in the smallest square holding the
building's outline, holding one `decision.json`:

```json
{ "spot": "building_height:w123", "decision": "keep_map_height", "reason": "a storey added after the survey", "date": "2026-11-15" }
```

The reason is required. Such a folder holds nothing else as its decision,
and no other folder holds this one. A declaration on a building with no
measurement fails the build ("remove it"), as a stale decision does; one in
another square fails it too, naming the right one. Without a declaration a
trusted measurement wins. A declaration never decides a spot.

## What is listed

Nothing is silent. No measurement fails the build, whatever it says. The
build fails only on a heights file it cannot read as written (edited by
hand; of another place, square, survey or method version; outside the
place's squares; a building measured in two files) and on a declaration
it cannot place (no measurement, another square), each named.

- **The console**: one line with how many buildings were measured, how
  many are drawn with the survey's height and how many keep the map's, each
  by reason; then a line per building, the survey's first, each with both
  numbers, the reason and the flight date. A measured building the build
  does not draw now (a piece replaces it, or it left the map) is named.
- **`todo.json`** `building_heights`: the survey, the files read, every
  measured building's entry (`used`: `survey` or `map`, `reason`, the
  map's height and rule, the survey's, their difference, the measured
  numbers and flags, any declaration, where it is), and those measured but
  not drawn.
- **The tree's cell lists** (`open.json`, `open.md`): every measured
  building touching the cell, filed as a lifted building is, and the
  survey once. **The summaries** count them by reason (`height_counts`) and
  list each once; a cell list written without the heights is named
  (`heights_not_listed`).
- A place without a heights file lists none of these: its `todo.json` and
  lists are as before.

The suspect finder reads the same list (docs/SUSPECTS.md, signal 4).

## Measured on the first test place

Its survey: 9 original LAZ tiles and 4,639 EPT
nodes for the rest (method 2, 2026-11-15).

- **The derive step**: 266 million points read in under three minutes
  (8.9 million EPT points inside a tile not read again); 301 buildings
  measured, 299 with a roof. The survey's ground against the terrain: a
  median of 0.000 m in all; each source within 0.02 m but a tile of steep
  slopes (−0.23 m), the widest spread 1.18 m; a tile with too
  few ground returns on the place for a sample checked on every one of
  them (210, median −0.12 m); a tile with none there not checked (no
  building holds a point of it). Against the study's own
  numbers (method 1), the roof of 268 of 291 buildings within 0.1 m, 284
  within 0.5 m; 4 more than 1 m apart, all small outlines with roofs at
  two levels, where laying the cells on whole metres of the plan (here) or
  on each outline's box (the study) moved the median from one level to the
  other. Method 2 does not trust such a roof.
- **The rules' counts**: a roof at two levels 67; a roof under 2 m 27;
  stepped 74 (by the highest returns' 90th less 10th percentile, method
  1's, 69; by the lowest returns' 90th less 10th, 143).
- **The build**: 31 buildings drawn with the survey's height (24 default
  guesses replaced, 5 heights or levels more than 1 m off, 2 stepped roofs
  with no map height), 5 of them under 3 m (2.3 to 2.8 m); 270 keep the
  map's (129 within 1 m, 114 not trusted, 27 stepped with a map height).
  Lifted by the never-buried net: 24, from 25 without heights (one no
  longer; one of the 24 lifts a survey height, a building whose roof
  stands at its uphill ground). Method 1 drew 44, among them a 4 m height
  tag replaced by 1.8 m and default boxes drawn at 1.0 to 1.9 m: none of
  those is drawn now (a roof at two levels, or under 2 m).
- **The cases looked at by hand**: a tower unfinished at survey time
  keeps its outline's 67 m height tag (the measurement
  overhung, stepped and at two levels; it reads 18.8 m); a small shed
  tagged 21 m keeps it (8 m², 11 roof returns; the survey 1.2 m); a
  building tagged 3 m is drawn 5.45 m and is still lifted; the two default
  boxes on the steepest ground keep 6 m (overhung) and stay lifted; a site
  bare at survey time keeps its 15 m (a roof on 10 % of its cells) and is
  flagged as having no roof in the survey.
- **The finder** (signal 4), suspects by kind: the map and the survey more
  than 3 m apart, 8 explained (the survey's height drawn) and 34 flags (46
  findings: measurements the build did not trust or use); stepped roofs, 2
  ranked as measured (a map height kept 1.1 and 1.2 m off the roof's main
  level) and 65 flags (72 findings); outlines with no roof, 3 flags. In
  all 430 suspects in the ranked class against 325 without heights; of
  them measured faults 202 against 199 (the 2 stepped roofs, and one
  building finding: a default box drawn at the survey's 3.8 m, the ground
  2.1 m up its wall on a slope); the other 102 are flags, listed apart
  from the measured.
- **A build without the heights file** is byte for byte the build of the
  harness before this change (every file but the two that carry times,
  `stats.json` and `fit.json`, whose other numbers match), tiles and tree
  lists alike, and so is the finder's output on it.

## Roof shapes

PHP-361 (step one: world-harness-data scratch/roofs-stepone/STUDY.md,
method B; the owner chose it and parked CGAL's straight skeleton). One way
each:

- **Read once, by a derive step.** `node pipeline/derive-roof-shapes.mjs
  <place.json> <point-cloud-folder> --survey=<survey.json>` reads the
  survey as the height step does (the same cells, sources and checks) and
  writes `roof-shapes.json` per square into the tree
  (`pipeline/lib/roof-shapes.mjs`, format `world-harness/roof-shapes`
  version 1, method version 4: version 1 threw on roof cells lying on
  one line, or read them flat with a plane error of 0, by where the
  building stood; version 2 still recorded a ridge direction for a level
  roof, which was noise; version 3 read a roof's fall across a row of
  cells from one or a few cells beside it). The build reads the files; it never opens
  the point cloud. A hand-edited file, one of another place, survey or
  method fails the build (world-tree.mjs, as the heights and decks files).
- **The reading.** Each roof cell's highest roof return over the lowest
  outline ground. Fitted: flat, one plane, a gable along the outline's
  long axis (its minimum-area rectangle's long side; the ridge's place
  across it read every 0.25 m, `ridge_offset_m`), a hip along it through
  its middle, and a gable free in direction, which only says which way the
  ridge runs (`ridge_vs_axis_deg`, recorded only where that free gable is
  a sloped fit: on a level roof every direction fits alike; so null there
  does not mean level, a gable or hip read along the axis can lack it). A
  gable falling less than a nanometre a metre is rounding, not a roof's
  fall, and is not fitted. A sloped fit needs a rise of at least 1 m, a pitch of 8 to
  60 degrees, an RMS at most 0.6 of the flat fit's and a median absolute
  residual at most 0.4 m. A skillion: one plane of at least 5 degrees so,
  fitting within 1.15 of the free gable. A hip: its fit sloped and under
  0.8 of the long-axis gable's RMS. Not read, with the reason in the file:
  under 20 roof cells (`few_cells`), roof cells on or near one line
  (`cells_on_one_line`: a narrow outline can leave one row of cells, or a
  row and a few beside it; one row fixes no plane, and the few alone would
  set the roof's fall across the row, so that fall cannot be read; the
  building keeps its height and is drawn flat, listed with this reason.
  Near one line: the cells' squared distances from their best line, each
  counted to at most one cell's spacing squared (a far cell is still one
  cell), sum to under (0.25 m / tan 5 degrees) squared, about 8.2 square
  metres: the scale at which cells scattering as far as a flat roof's may
  could alone tilt the plane to a skillion's least pitch. Some 9 cells off
  a long row, or two rows of 16, are under it. The rule asks that enough
  cells stand off the line, not what they say: enough cells a step higher
  still read as a fall. Measured from the cells' middle so that it
  does not depend on where the building stands), a ridge more than 10 degrees off the
  long axis (`off_axis`), or no one shape (`no_single_shape`: several
  ridges, a roof of parts, or a roof neither flat nor sloped: clutter,
  parapets, steps). Every value read is marked so; a pitch the
  survey did not read is a guess (30 degrees), said.
- **The rise threshold (1 m)** is the heights' own map tolerance
  (`MAP_TOLERANCE_M`), set from no roof's reading. The checks that do not
  depend on it (every flat-tagged building reads flat, every gable-tagged
  one the survey can read reads gabled) hold at every value from 0 to 3 m
  on the first test place: they do not fix it. Its effect there, islands
  against downtown: see Measured on the first test place, Roof shapes.
- **The choice**. The map's `roof:shape` wins, followed by a survey reading
  for the current outline. An explicit flat reading stays flat. Plain boxes
  support flat and gabled roofs. For decorated buildings, `chooseLookRoof`
  also draws hips and single slopes. When neither source gives a shape,
  it uses the catalogue's `roof_shape` and `ridge_axis`. Parallel stepped
  wings can each have a ridge. A hip joins the perimeter to a central ridge
  or apex. A single slope falls along the supplied downhill bearing or,
  by default, across the short dimension. The long axis is the default
  ridge direction. Unsupported combinations are reported.
  Estimated slopes start at 15 degrees and leave room for mapped floors
  where possible. When a measured slope would put the lowest eave below
  2 m, a shallower estimate is marked as a guess.
- **The drawing** (OSM2World's method, `roofPlanes`): the ridge along the
  long axis, where the survey read it across the axis (else through the
  rectangle's middle, a guess, said), the roof falling at its pitch
  with the distance from it over the whole outline, whatever its shape.
  The ridge is the box's top (its one height, as the precedence chose it);
  the eaves lie lower by the rise. The walls rise to the roof over them, a
  gable's end in the walls' material up to the ridge. A plain box has slopes in the
  roof swatch (`palette.json` `roof_default`, `swatch_roof.0`) on the
  buildings node. Where the ridge crosses a wall within `MIN_CORNER_M`
  (pieces.mjs, 5 cm: any two corners of a shape) of a corner, it meets the
  wall at that corner: a shorter wall piece folds to a line in a tile's
  16-bit positions. The outline is split along the ridge into each
  slope's region (the walls cut where the ridge crosses them, joined along
  the ridge where it runs inside), and each region is triangulated on its
  own, so slopes and walls share their points and every slope triangle
  lies on its own plane. A building collides as convex pieces of each
  region, from its base to the roof at their corners: each piece under one
  plane, so the roof exactly. A decorated building uses the same planes
  and ridge cuts in its near solid, which collides as triangles. Its far
  boxes retain the gable in the walls' mixed colour (docs/LOOKS.md).
- **Drawn flat, said** (todo.json `roof_shapes`, each building's shape,
  by what, its pitch read or guessed, and every flat one's reason): a
  building in parts (rule e), with openings (rule d), with an outline a
  rule changed, and a plain roof whose
  eaves would fall under 2 m over its base. Heroes drawn from building
  files are not listed: their files draw them.
- **The looks' `pitched_roof`** (catalogue) does not drive any of this:
  the dedicated `roof_shape` answer supplies the photo evidence.

## Limits

- **A US source, one survey a place.** The public source in mind is USGS
  3DEP's point clouds. Any survey in LAS, LAZ or EPT can be read, but
  nothing fetches one, and a place's heights come from one survey: a file
  of another survey fails the build until the heights are derived again.
- **A snapshot.** The survey is as old as its flight. A building finished
  after it (on the first test place, a tower unfinished at survey time and
  a site then bare) or demolished since disagrees with the map. The map
  wins where it says the building is newer, or the measurement fails a
  trust rule (both of those buildings do), or the place declares it;
  otherwise the survey's height is drawn, and listed.
- **No building class in some surveys.** Where roofs, trees, cranes and a
  bridge's parts share one class, the lowest return per cell keeps them
  apart as far as it can; a roof wholly under a tree reads the tree's
  lowest returns (no check refuses it since the overhang check was
  deleted, method 6).
- **Small or misplaced structures are not handled.** A small structure
  (a mast, a beacon, a small shed) whose outline is tiny, or lies off the structure, gets few or no
  roof returns: not trusted, the map's height kept, listed (and, with no
  roof, flagged by the finder). Unmapped structures (a raised patch with no
  outline) are not looked for: the study could not validate such a check.
- **One box a building.** A stepped roof is drawn as one box (the map's
  height, or the measured typical roof). A map height under the roof's
  lowest level is replaced; one over its top is kept (The precedence, 6),
  so a stepped roof the map tags too high stays too high. A building's parts are drawn by
  the map's values (docs/SHAPES.md, Buildings, rule e): the survey's roof is
  taken for the outline only, which then stands where no part does; a part
  tagged `building=*` too is measured like any building and listed, never
  used.
- **The datum.** Horizontally every source is taken to the build's frame
  by the datum module (Coordinates, above), as the terrain and the map are.
  Before that step a NAD83(2011) survey was read as WGS 84 and lay about
  1.3 m from them (the outlines fit the points best about 1 m east; with
  the step, best at no shift: docs/LEARNINGS.md, Sources). Vertically the
  survey must be on the terrain's datum: stated (NAVD88 both: the
  terrain's in its fetch's record, `sources.json` `terrain.vertical_datum`,
  which the step requires; docs/FETCH.md, Datums), checked by the ground
  medians, never shifted.
- **The thresholds were tested on one place**, every one of them, and
  some were fitted to it. Known weak points:
  - **The 1 m two-level limits** (the two medians, and the middle of the
    roof): they lean towards keeping the map. They refuse every misread
    found on the first test place, and with them some corrections that
    were likely good (tags of 6 m measured at 3 to 4 m, a 3-level tag
    measured at 4.5 m).
  - **The datum limits per source** (median 0.5 m, spread 1.5 m): the
    spread is set just above the widest source seen there (1.18 m, a tile
    of steep slopes); a place of steeper ground may be refused. Both fail
    towards refusing, never towards drawing a wrong datum.
  - **The 20 % share** a level must cover to count towards a step.
  - **The 2 m minimum roof**: a real roof under 2 m (a low shed) keeps the
    map's height.
- **The finder's `--signals=4` alone** does not check the drawn boxes: a
  survey height the build drew is explained by the build's list, and only
  signal 2's building heights (on by default) check that the box is drawn
  at that height.
- **Older harness versions refuse a tree holding `roof-heights.json`**
  ("not a file of the tree"): derive heights into a shared tree only once
  every harness building from it has this change.
- **LAZ decoding is not covered by `npm test`**: no LAZ encoder is at hand
  in Node, so the tests write uncompressed LAS (and a binary EPT). LAZ
  differs only in laz-perf handing on the same point records; it was
  checked on the first test place's tiles, against the study's numbers.

## Tests

`tests/roof-heights.test.mjs`: every trust rule at and just past its
boundary (a roof at two levels by either median or by its middle, a roof
under 2 m among them); the precedence and its order (a changed outline
before a declaration, the map newer before the trust rules, the ground
moved up or down, the default guess always replaced, a tag or levels kept
within 1 m and replaced past it, stepped roofs with and without a map
height, a stepped roof whose map height or levels lie under its lowest
level at 1 m and just past it, read from the build's own ground, and one
whose map height lies over its top kept, a declaration, the map newer by each tag and date form, and dates
not read); a survey height's lift worded as no conflict in the map; the
measuring (the lowest return under a tree, the spread, the lowest level,
percentiles); a roof read clean under a tree over a quarter of it
trusted and drawn at the survey's height, over a wrong tag and over the
default guess, its measurement holding no overhang counts; a heights file
of method version 5 (the overhang counts and flag), overhang counts or an
`overhang` flag in a file of method 6, a building without its lowest
level, or counts that do not add up, refused; LAS
files with the WKT in a VLR and an EVLR and a binary EPT in Web Mercator
taken to the plan; end to end on the synthetic world-tree place with a
made-up point cloud (a flat roof under noise and withheld returns, roofs
under a small and a big tree, two stepped roofs, an outline with only
ground, a tiny outline, a roof whose lowest returns lie at two levels, a
1.6 m roof, a tag within 1 m, a declared one, a moved outline, a building
gone from the map, a start date after the flight, a building read from
the EPT whose points also cover a tile): the same bytes twice, the files
by square, the console, `todo.json` (its measured but not drawn), the
drawn heights, the cell lists in figures and in words and the summaries,
the finder's kinds and classes, and a survey height drawn taller or
dropped from the build's list found as a difference; a hand-edited heights
file, every heights file edited, a building measured in two files, a file
of another place, one outside the place's squares, one in a square the
derive step clears; a stale, misfiled or reasonless declaration, one in
another spot's folder; a survey on another datum, its EPT alone on
another (beside good tiles), its EPT's ground on two, or flown on another
day; a build without heights files carrying no new field, the finder on it
with no signal 4, roofs family or settings of its own, a cut-down build naming the cell
whose list has none, and a rebuild after removing them byte for byte one
that never had them.

### Reviewed measurements for missing heights

A reviewer can resolve ambiguous survey returns for an ordinary building
with neither a height nor a floor count in the map. In the existing
`building_height.<key>` spot folder, a decision may read

```json
{
  "spot": "building_height:w123",
  "decision": "reviewed_roof_height",
  "size_m": 3.75,
  "date": "2026-12-13",
  "reason": "The ridge runs continuously above the shed. The higher returns belong to adjacent trees."
}
```

Measure metres above the lowest ground along the joined outline. The
automatic result must have failed its trust checks. Changed geometry,
changed ground, later construction, a map height or storey count, and
a trusted automatic result all take precedence. The height report
retains the automatic reading, the review evidence and the trust failures.
The slope safety check still applies.
