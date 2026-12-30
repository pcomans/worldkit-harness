# place.json

A place is one directory with a `place.json`. The pipeline builds it with
`node pipeline/build-slice.mjs <place.json> <output-dir> [--grade]`;
`tools/fetch_place.mjs` creates a skeleton and fetches its data
(docs/FETCH.md). `pipeline/lib/place.mjs` loads and validates it; unknown
fields are rejected, so a typo fails loudly.

A place of two areas, steep, graded with its own limits, reads (the
other fields as above):

```json
{
  "areas": [
    { "name": "north", "outline": [[-40.0370, 30.0765], [-40.0320, 30.0765], [-40.0320, 30.0780], [-40.0370, 30.0780]] },
    { "name": "south", "outline": [[-40.0370, 30.0750], [-40.0320, 30.0750], [-40.0320, 30.0762], [-40.0370, 30.0762]] }
  ],
  "grading": { "grade_change": 0.2, "max_move_m": 2 }
}
```

A one-outline place:

```json
{
  "id": "example-park",
  "display_name": "Example Park",
  "origin": { "lon": -40.0346, "lat": 30.0764 },
  "clip_polygon": [[-40.0370, 30.0750], [-40.0320, 30.0750], [-40.0320, 30.0780], [-40.0370, 30.0780]],
  "osm": "data/example-park.osm.pbf",
  "terrain": "data/terrain.tif",
  "terrain_grid_m": 1,
  "chunk_size_m": 128
}
```

| Field | Meaning |
|---|---|
| `id` | Lowercase letters, digits and hyphens. Names the output and data files. |
| `display_name` | Human name, written to the manifest. |
| `origin` | `{lon, lat}` (WGS 84 degrees, as every lon/lat in the place file: the build's frame, docs/FETCH.md, Datums, \|lat\| < 85): world `x = z = 0`. Every coordinate in the place is projected around it (pipeline/lib/projection.mjs). |
| `clip_polygon` | The place boundary: one ring of at least three `[lon, lat]` points, not closed. With a water level coverage includes accepted pier extensions (Piers, below). The terrain excludes structural decks, the cells built are those it meets, and a building is the place's, drawn whole, when its footprint's centroid stands on it (building-rules.mjs `buildingOnLand`, the one rule every program reads); steps are included whole when their midpoint lies inside. A place gives `clip_polygon` or `areas`, not both. |
| `areas` | Instead of `clip_polygon`: several named outlines in one world, `[{ "name": "east-island", "outline": [[lon, lat], ...] }, ...]`, each `name` lowercase letters, digits and hyphens and used once, each `outline` a ring as `clip_polygon`'s. The place's boundary is their union (areas that touch or overlap are one polygon; apart, several): everything `clip_polygon` governs reads it, the cells built are those round each area (and the sea cells of its `sea_area`), and the graded field holds only the ground near the roads (ground-field.mjs), not the box round all of them. One origin and one frame for all: the areas share borders, levels and the car start. |
| `osm` | The place's OSM data, `.osm` or `.pbf`, relative to `place.json`. |
| `terrain` | The elevation raster, a float32 GeoTIFF in lon/lat, relative to `place.json`, in EPSG:4326 (its GeographicTypeGeoKey; another is refused). Its heights' vertical datum is not in the raster: it is the fetch's record, `sources.json` `terrain.vertical_datum`, which the derive steps require (docs/FETCH.md, Datums). It must have data at every survey vertex the build meshes as land: inside the place's land (its outline and the piers made land, Piers below) and a margin round it (10 m, more on a grid coarser than about 4 m: CHUNK_FORMAT.md, No data in the survey); without `water_level_m`, every cell built, whole, and the margin round it. Any gap there refuses the build, named (CHUNK_FORMAT.md, No data in the survey). |
| `terrain_grid_m` | Optional, default 1. Terrain grid spacing in metres, whole millimetres up to 65.535 (the ground partition works on a millimetre lattice, CHUNK_FORMAT.md, Chunk grid). Smaller follows the ground more closely at more triangles; build time grows with the length of road and area outlines over the grid step. |
| `chunk_size_m` | Optional, default 128. The side of the square chunks the ground partition works in (CHUNK_FORMAT.md, Chunk grid), in metres; the far levels' sea is made a band of `tile_chunks` chunks at a time. It must be a whole multiple of `terrain_grid_m`, so chunk seams fall on grid lines. |
| `survey_heights` | Optional. Set to `"defaults_only"` to restrict trusted roof survey heights to buildings without a usable mapped height or floor count. Omit for the usual survey precedence in [HEIGHTS.md](HEIGHTS.md). |
| `terrain_survey` | An area may override the default with its own `terrain_survey` ([adding terrain](FETCH.md#adding-terrain-for-a-new-area)). Optional for the build, required by the fetch. A 3DEP survey name (letters, digits, `_` and `-`), for example `XX_Example_B23` (made up): the fetch locks the terrain export to that survey's rasters instead of 3DEP's best-available mix (docs/FETCH.md). The survey's rasters state the terrain's vertical datum (the catalog's `VerticalDatum`), so the fetch refuses a place naming none (docs/FETCH.md, Datums). |
| `water_level_m` | Required. Set the playable sea elevation in metres in the terrain’s vertical datum, or `"none"` for a dry world. For a mean sea surface, convert local gauge observations to that datum. The waterline, tile metadata, open water and floating docks share this level. Check low streets and shore approaches before release. |
| `survey_water_level_m` | Optional for a wet world. Set the surveyed water elevation when the terrain raster flattens water to a different height. Defaults to `water_level_m`. The builder uses this threshold for pier evidence, unsupported buildings and edge-connected missing raster samples. Missing survey coverage on land still fails the bake. |
| `sea_area` | Optional. One ring of `[lon, lat]` points, not closed (as `clip_polygon`'s): the area whose water is in scope (owner, 2026-11-25: water-only cells inside the area we choose to build are built as sea, from the map's coastline). Its sea cells are found by the build, never listed by hand (pipeline/lib/sea-area.mjs): they are the halving grid's cells (T2, grid level 16, each named `16/<x>/<y>` as `--cells` names them; docs/TILES3D_FORMAT.md). Every grid cell the ring takes in whole that the land meets none of (the outline and accepted coverage extensions, Piers below; a grid cell meeting any of the land is a land cell, built with the land) is sorted by the map into **shore** (a coastline, `natural=coastline`, runs into it or along its side: land and water both), **land** or **water** (OpenStreetMap draws the coastline with the land on its left; the side is read at the coastline nearest the cell's middle, which lies on the same side as the cell, since a coastline between them would be nearer), and each water cell into **sea**, **refused** or **undecided**, by what is mapped in it (a tagged point in it, a way with length or an area with area inside it) with keys not all known (below), each feature given one role by one table (`ROLES` in sea-area.mjs, the first row that fits). **Stands** (the cell is sea; owner, 2026-11-25, "sea, plus what stands on it": the cell decides only what the ground is, and a structure over or under the water is one object for the whole place, to be solved as a whole by the steps that draw it, never cell by cell): a bridge, its supports and anchorages and what is on its deck (`bridge=*` but `no`, `bridge:*`, `man_made=bridge`, `building=bridge` or `anchorage`); a tunnel or tube (`tunnel=*` but `no` and `building_passage`, `man_made=tunnel`); a breakwater or groyne; a seamark, beacon, buoy, mooring or lighthouse (any `seamark` or `seamark:*` key, `man_made=beacon`, `buoy`, `lighthouse`, `mooring` or `dolphin`, `mooring=*`); a cable or pipeline (`power=cable`, `man_made=pipeline`, `submarine=yes`). A deck standing in sea cells (a bridge's or approach's way, docs/DECKS.md) is drawn there by the deck planner, which plans decks anywhere in the place's grid cells, land or sea (DECKS.md, Where a deck is drawn); nothing else standing in a sea cell is drawn yet (a tunnel, a pier's support, a buoy, a bridge's outline). Every standing object is listed: said on the console and in `todo.json` `sea_area.standing` (each sea cell with the features in it, their keys not known, kind and role), `standing_objects` (each object once, with the sea cells it stands in, and `leaves_extract` when it runs past the map extract's edge: "structure incomplete in the extract", said on the console) and `standing_by_kind` (cells per kind). **Refuses** (the cell is refused, not built: unknown ground): a pier, jetty or quay (`man_made=pier`, `jetty` or `quay`, also behind `disused:`, `abandoned:`, `ruins:`, `demolished:` or `was:`) outside accepted coverage (see Piers below); a water body also mapped as something else (a water tag with another main feature key besides, such as `landuse=industrial`; its depth, its salt or a map import's own numbers are the water's own); water with a hole in it inside the cell (something in the water not mapped as water). `todo.json` `sea_area.refused` lists each such cell with every feature in it (its `role`), `refused_by_kind` counts the cells per refusing kind. **Land evidence**: everything else physical, a kind not in the table too (an islet, a beach, rock, a wetland, a land use, a building, a road or path not on a bridge or in a tunnel, a bench): most likely reclaimed land or an islet whose coastline is missing or wrong; the cell is **undecided**, listed with the features. **On the bridge is the bridge** (owner, 2026-12-09: "On the bridge = bridge"): whatever is mapped on or under a bridge's deck is part of the bridge: it stands with the bridge, never land evidence and never a refusal, whatever it is (a pier's foundation under the deck, a station on it, an islet under it), and the cell is sea; water under the deck is still water, its own role. On or under is read on its part in the cell: an area or a line meeting a bridge's outline (`man_made=bridge`, an area), or under a deck way's own line (the lead's reading of the ruling; the deck planner's deck ways, decks.mjs `deckWays`, every `bridge` value but `no`, with one exception: a boardwalk, `bridge=boardwalk`, so that a boardwalk over a wetland does not turn the wetland into water): an area the line passes over, a line it crosses or runs along; a point in an outline or in a deck's strip as the build draws it (the road's width, else 6 m). What only meets a strip's edge, drawn from a guessed width, is beside the bridge and keeps its own role: a pier beside the deck refuses its cell, a building or a wetland beside it is land evidence (review of the span, 2026-12-09). A cell whose side the map cannot say is undecided too: the coastline nearest its middle ends there (a loose end, not joined to another way), runs both ways there, is a closed ring wound clockwise (water inside, land outside: a data error, every such ring said on the console as a COASTLINE DATA ERROR and listed in `todo.json` `sea_area.clockwise_rings`), or lies past the map extract's edge on the straight way there (a coastline the extract left out could be nearer: a cell deep inland whose nearest coast lies outside the area is one; grow the sea area to the coastline round it and fetch again to decide it); and two side-by-side cells the coastline puts on opposite sides (land against water) with no coastline in either contradict each other (the coastline is wrong or missing between them): both are undecided. An undecided cell is not built, said on the console and listed in `todo.json` `sea_area.undecided` with why. Each sea cell is built as a full grid cell of the water at `water_level_m` and nothing under it, at every level (T0 to T4), its tiles water only but for the decks standing in it, its sides matching its neighbours' (outside the outline all ground is the sea outside, flat at the water level; slice.mjs). A shore cell that is mostly water inside the sea area (at least half of the middles of its sixteen parts) is built as sea, one the ring takes in only partly too (such a cell is read for its coast alone: open water the ring cuts is left out), so that the sea reaches the coast: the land in it lies under that water and nothing standing in it is drawn (`sea_area.shore_built`). Other shore cells, land, undecided, touched and refused cells are not built: unknown ground. Each feature is listed with its kind: what it is, its tags of OpenStreetMap's main feature keys (`bridge=yes + highway=motorway`, `seamark:type=buoy_lateral`); where none of its keys not known is a main key, those keys follow in brackets (`natural=water (salt)`). `todo.json` `sea_area` also lists the sea, shore and land cells and counts the cells taken in. A feature is listed unless every key it carries is known to be water or to describe nothing physical (`SEA_KEYS` and `nonPhysicalKey` in sea-area.mjs): water (`natural=water`, `bay` or `strait`, any `water=*`, `landuse=basin` or `reservoir`, and the line of a river, a tidal channel, a fairway or a flow, `waterway=river`, `tidal_channel`, `fairway`, `flowline` or `dock`; a stream or a ditch runs on land); a place's label that is no island (`place=*` but `island` and `islet`); a ferry route (`route=ferry`: a service over the water, nothing built, so every key it carries is known, its fare, timetable and who may board, but one of OpenStreetMap's main feature keys or of their families, such as `building:part`, and `embankment` or `cutting`: a ferry mapped on a road is still a road); a boundary of any kind, a nature reserve too, with what it says of itself (who may enter, who owns it, an import's marks) read as a ferry route's, but not what the ground is (`landcover`, `surface`, `wetland`, `golf`), and never a marker's stone (`boundary=marker` with its keys) (`leisure=nature_reserve`, `boundary=*`, `admin_level`, `border_type`, `area=yes`: a line or area drawn on the map, nothing built); a power line over or a cable under the water (`power=line`, `minor_line` or `cable`, with `voltage`, `cables`, `wires`, `circuits`, `frequency`, `location`, `layer`); `type` on a relation; and a key that describes nothing physical, by rule: its first or last part (split at `:`) is `name` or ends in `_name`, is `ref` or ends in `_ref`, is `id` or ends in `_id`, is `source`, begins with `wiki`, is `addr` (an address), or is `operator`, `note`, `fixme` or `description`, read in any case (`FIXME`, `NOTE`); a seamark's key never is (`seamark:name` marks something in the water). So `name:es`, `alt_name`, `gnis:feature_id`, `wikimedia_commons`, `addr:street` and `source:geometry` are non-physical; `depth`, `salt` or `seamark:type` are physical and not known: listed, and on a water body they refuse the cell. A place file that still lists `sea_cells` is refused, naming `sea_area` as what replaced it. A sea cell may lie anywhere in the area: the earlier rule that a sea cell lie in a 4 × 4 block holding a land cell bounded a hand-typed list to completing the place's blocks (owner, 2026-11-21 and 2026-11-22: a list could not be used to cover ground nothing is known about); the stated area and the coastline now bound what is built. A sea cell's survey is never substituted: the raster is read as it is in a sea cell too (CHUNK_FORMAT.md, No data in the survey). Land within the survey margin of a sea cell (at least 10 m, CHUNK_FORMAT.md) reads the survey inside the sea cell, so an outline that near one needs survey data there, or the build refuses, naming the sea cell, the spot and the margin in metres: move the outline off the sea cell by at least the margin, or use a survey that covers it. With no land that near, a sea cell needs no survey, the raster need not reach it, and its own no-data is neither refused nor counted in `no_data_outside_outline` (it is known sea, not unknown ground); its water's triangles follow the survey grid where the raster has data (deterministic, all at the water level). The sea cells built are listed in `world.json` (`sea_cells`, CHUNK_FORMAT.md) and the build prints them. The fetch cuts the map extract to the outline and the sea area and writes the polygon it cut to and the extract's SHA-256, with the extract, to `data/clip.geojson` beside `place.json` (FETCH.md): the build reads that record to know the extract holds the sea area's map. The build refuses: a place without `water_level_m` (no water level is assumed); a `sea_area` that is not a ring; no record of the extract, a record it cannot read (naming it and what is wrong), one naming another extract or none (the extract's SHA-256 is not the record's), or one that leaves any of the sea area out (an extract cut to the outline only); a map with no coastline at all. A water cell with nothing mapped in it that the outline touches (on its line, or under a millimetre off: Sea cells: known limits, below) is not built either: said on the console and listed in `todo.json` `sea_area.touched`. A car start is a T2 cell with land in the grid cells built (`--start`), so never in a sea cell; the default is the middle of them. `--cells` may name sea cells (`16/<x>/<y>`) besides the land's. A grid cell neither meeting the land nor a sea cell is not built. |
| `far_levels` | Optional. The settings the build reads for its far levels (docs/SHAPES.md, The levels): an array of up to four entries, each an object with any of the settings the build reads from that entry, the rest its default. Entry 0 sets only the sea levels 0 and 1 are cut from (`tile_chunks`, `vertical_tolerance_m`, `outline_tolerance_m`, `min_area_m2`); entry 1 level 2's tolerances and its buildings' and barriers' rules (`vertical_tolerance_m`, `outline_tolerance_m`, `building_tolerance_m`, `min_building_m2`, `barrier_tolerance_m`: level 2 keeps every area and way, sharing exact borders with levels 0 and 1); entries 2 and 3 every setting of levels 3 and 4. Any other setting is refused, saying why. `tile_chunks` is a whole number of chunks, at least 1; the two tolerances must be positive; `open_areas` is `true` or `false`; `min_path_width_m`, `min_road_width_m` and `barrier_tolerance_m` may be `null` to drop what they govern; the rest are numbers of at least 0. |
| `graded_road_classes` | Optional. The `highway` values of the roads the way fit grades (docs/GRADING.md), from the vehicle classes classify.mjs draws. Default, all of them: `motorway`, `trunk`, `primary`, `secondary`, `tertiary` and their `_link` roads (through traffic at speed, where a change of grade is felt most); `busway` (a carriageway for buses only: driven, often on ramps); `road` (a road of unknown type, drawn as an unclassified road); `unclassified`, `residential` and `living_street` (the streets of a neighbourhood, driven every day); `service` (alleys, parking aisles and driveways: driven slowly, but driven, and often steep where they leave the street); `track` (driven on, unpaved). Footways, sidewalks, cycleways, pedestrian areas, platforms, steps and crossings are never graded: they keep their surveyed ground. Leave a class out to keep its surveyed ground too. |
| `road_surveys` | Optional local measurements for vehicle ways that have no explicit width. A measured width also holds where the way runs through a building passage or over a bridge. Each entry has `key` (map ID), `mapped` (original longitude and latitude pairs, in order), `width_m`, `evidence` (what was measured and how) and optionally `line` (surveyed pairs). Shared nodes stay put. For a mapped vehicle route that dated photos show to be a walk, set `highway` to `footway`. If its measured end joins only a flight of steps, `stair_join` names the steps way to move with that `terminal`, preserving their shared endpoint. A measured dead end can move when named in `terminal` as `start` or `finish`. A changed map line needs fresh review. Give street-study/roads.mjs this same place file as its third argument when painting. |
| `grading` | Optional. The place's own grading settings (docs/GRADING.md), each a positive number, every one optional: `grade_change` (the change of grade over the base length, default 0.1; GRADING.md, What a steep city should expect, suggests 0.2–0.25 for steep places), `crossfall` (default 0.4) and `max_move_m` (default 2 m: the farthest the fit may move a graded road's centre line off the ground it reads, the survey or over a covered stretch the road's own grade, before the build fails and names the way, GRADING.md, The move limit; and the farthest the graded ground as drawn, road, edge or blend, may lie off the survey before the build fails and names the spot, GRADING.md, Large moves), `drivable_grade_change` and `drivable_crossfall` (the bounds the shipped road must meet or the build fails, default 0.3 and 0.6; GRADING.md, The gate on the shipped road). They hold for the whole place, every area alike. |
| `structure_inventory` | Optional. A public inventory of structures (docs/DECKS.md, The inventory of structures): `{ "reader": "fhwa-nbi-delimited", "url": "<the publisher's file>", "file": "data/<name>" }`, `reader` one the harness has (`INVENTORY_READERS` in deck-inventory.mjs; today the US National Bridge Inventory's delimited files), `url` https on that reader's publisher's host, `file` relative to `place.json`; no other field. The fetch gets the file and pins it by size and SHA-256 in `sources.json` (docs/FETCH.md, A public inventory of structures); the build refuses a place whose `sources.json` pins none, pins another reader, URL or file, or whose file is not at its pin, naming the file and both pins; it reads the file and lists its records against the decks, drawing nothing new. A place stating none builds and lists as before. |
| `object_palette` | Optional. Which variant of a street object's kind stands in an area of the place (docs/CHUNK_FORMAT.md, Street objects), from the place's evidence (dated photos: the detailed-content skill's research reference): `[{ "name": "<area>", "outline": [[lon, lat], ...], "<kind>": "<variant>", ... }]`, `name` lowercase letters, digits and hyphens, used once; `outline` a ring as `clip_polygon`'s; then one or more kinds with a model (`street_lamp`, `fire_hydrant`, `bench`), each naming one of its variants (`street_lamp`: `L1`, `L2`; `fire_hydrant`: `white`, `ochre`, and the high-pressure ones, which the hydrant list chooses before any palette). For an object of that kind whose anchor lies in the outline, the first area in the list that names its kind picks its variant, unless a tag of its own names one (`lamp_mount=bent_mast`, `colour=white`). With no entry an object takes its kind's default, its form listed as a guess. Refused, naming the entry: an unknown kind, a kind without a model, a variant the kind does not have, a name used twice, an area naming no kind. An area may also give `wood`, the trees its mapped woods are planted with and how common each is, from a source such as a forest survey: `"wood": { "blue_gum": 15.9, "monterey_pine": 8.4 }`, by the variants of `tree` (docs/CHUNK_FORMAT.md, Planted trees). It is place data: the harness holds no area of any real place. |
| `building_cuteness` | Optional number from 0 to 1. Controls how often inferred facades use playful paint, scalloped awnings and planters. Leave it out for stable variation from building to building. Changing this setting reuses the land and preserves mapped materials, architecture and tenants. |
| `paint_shares` | Optional. How many of the place's painted buildings wear each wall colour, by the catalogue's words: `{ "white": 700, "green": 150 }`. A building nobody has looked at draws its paint partly from these (docs/LOOKS.md, Inferred looks). Counted, not chosen: `node tools/paint-shares.mjs <place.json> --write` counts the looks in the place's world. A change asks for the buildings again, not the ground. |
| `world` | Optional. The world tree's folder, relative to `place.json` (docs/WORLD.md): where the place's decisions on its unsolved spots (Decisions, below) and its hand-made pieces (docs/PIECES.md) live, one folder each in grid squares. Generated lists live under `selections/<id>/`. Its `frame.json` must name this place's `origin`. `--world=<folder>` on build-slice.mjs stands in for it (a scratch copy of the tree). Without it a place has no decisions and no pieces. |

Optional fields left out of the file take their default when the place is
loaded (`PLACE_DEFAULTS` in place.mjs). Fields are added only when a real
place needs them. The synthetic test
place is `tests/fixtures/synthetic/place.json` (its `terrain.tif` is
written by the tests, `tests/helpers.mjs` `syntheticPlace`; the real build
builds it from `tests/fixtures/slice-synthetic.mjs`).

### Sea cells: known limits

- **Untagged ways are never seen.** The map is read through `osmium
  export`, which drops untagged ways and relations that are not areas: a
  coastline or island mapped as a relation over untagged ways, other than
  a multipolygon, is not seen in a sea cell, and nothing refuses it.
- **A water cell the outline lies on the line of, or passes within half
  a millimetre of, is not built** (`todo.json` `sea_area.touched`; an
  outline drawn on cell lines, as `--snap-to-cells` draws it, touches its
  neighbours). The land's tiles would stand ground on the line,
  with a skirt down to the water, where the sea cell's tiles have only the
  water at the same points: the border the two cells' tiles share would not
  match (the build's own same-level side check would refuse it,
  docs/TILES3D_DECISIONS.md D25). `pipeline/check-outline.mjs` names such
  cells before a build. Keep the outline at
  least a millimetre off the line. The build rounds the outline's vertices
  to whole millimetres in plan, as it does the cell lines, so a vertex is
  on a line or at least 1 mm off it; a
  slanted edge between two vertices can still pass a cell's corner at any
  distance, and within half a millimetre the cell is not built. What can really be
  written: place files hold seven decimals of a degree, about 9 mm east to
  west (at 38° north) and 11 mm north to south.
- **`water=*` is cleared for any value.**
- **The coastline is trusted where it is consistent.** A cell's side is
  read from the coastline's direction where it is nearest. What is caught,
  each making the cells it decides undecided: a closed ring wound
  clockwise; a loose end or a way reversed among split ways at the nearest
  point; two side-by-side cells the coastline puts on opposite sides with
  no coastline in either; land evidence mapped in a water cell. What is
  not: an open coastline drawn the wrong way round over a stretch whose
  cells all agree with each other and hold nothing mapped, which builds
  land as sea. And `osmium extract --strategy smart` keeps every way with a
  node inside the polygon, so a coastline way that crosses the polygon with
  no node inside it (an island cutting a corner of the extract) is left out:
  a cell on that island whose nearest known coast is farther than the
  missing way, with nothing mapped in it, is built as sea; with anything
  mapped on it, or a neighbour the known coast decides the other way, it is
  undecided.
- **A sea cell needs no data of its own past the map, and its margin is
  read like any built cell's.** The survey margin round a sea cell
  (CHUNK_FORMAT.md, No data in the survey) beyond it, where its neighbour
  is not built (shore, land, a refused cell, or past the sea area) and
  the raster has no data, is counted in `no_data_outside_outline` under
  the sea cell, as a margin beyond any cell built is.
- **Re-cutting a place's map changes the world at its edges.** The build
  reads map context outside the outline (road widths that reach in, the
  ways a deck meets past the edge), so an extract cut to another polygon
  builds a slightly different world near the outline. A sea area widens
  the extract: the land the area takes in (its shore, roads near the
  outline) is in it too.

### Piers

The build distinguishes **coverage**, **terrain** and **support**. Coverage
determines the cells to bake and which features belong to the place. The
terrain mask removes structural footprints from coverage. The deck supports
buildings and carries collision independently of the water below it.

With a water level, `pipeline/lib/piers.mjs` checks each mapped area once
before tile selection. Active `man_made=pier` and `man_made=jetty` areas
are candidates even inside the outline. A point provides no deck
footprint. A quay or lifecycle tag alone does not establish an open deck.

- For a fixed deck, at least half the survey pixels must stand above
  the survey water level plus half the coarsest vertical tolerance. Use the median
  of those elevated pixels. When extending coverage, measure the part
  outside the outline so the approach cannot establish a deck by itself.
- For `floating=yes`, the map establishes the deck even where the survey
  shows water. The assumed top is 0.60 m above the playable sea surface. Slab thickness
  is an estimate of 0.85 m for floating decks and 0.45 m for fixed decks.
- Extensions require the recorded map extract, survey coverage including
  the margin and a valid coverage union. Unresolved features in sea cells
  still prevent those cells from being classified as open water.

A pier mapped as a line, most often a marina's dock, is as wide as its
`width` tag or 2 m. Off the outline it stands at the height the survey
shows, or else it floats like `floating=yes`, as far as the survey shows
water. It adds no coverage and its square is built as sea. One tagged
`floating=no` with no deck in the survey, or one the survey shows inside the
outline, is listed as refused. Where two docks overlap, the first by key
covers the overlap.

The deck cutter clips the solid to the finest tiles. All five levels
use those pieces. The build and roof derivation use the same support
height when one deck contains the building’s centroid and overlaps its
footprint. This permits overhangs. Multiple matching decks stop the bake.
Walls meet the slab at every detail level without the extra depth used
on simplified terrain. Authored bases remain explicit. A disagreement
with the deck elevation is reported. Mapped barriers sample the deck.
Street objects on decks follow the deck exclusion rule.

In `todo.json`, `piers.decks` records the planned structures, heights,
assumptions and cells. `piers.land` records **coverage extensions** only.
`piers.inside_outline` records survey counts regardless of deck status.
`piers.refused` includes the reason an extension was refused. Without a
water level the outline alone controls the survey mesh.

A place file holds no decisions and no pieces: they live in the world tree
(`world`, docs/WORLD.md), one folder each, and a place file that still has
`decisions` or `pieces` is refused, saying to move them there.

## Decisions

A person's decision on one of the build's unsolved spots (docs/GRADING.md,
Unsolved spots) is one file, `decision.json`, in the spot's folder in the
world tree (docs/WORLD.md; the folder named by the spot's id in `todo.json`,
its colons as dots): `{ "spot": "<its id>", "decision": "...", "reason":
"...", "date": "...", "size_m": ..., "step_m": ..., "patches": [...] }`, `spot` the
folder's own spot (so a decision copied into another spot's folder is
caught), `decision` required, no other field,
`size_m` a positive number when given, `step_m` one too (in an accept of a
missing wall: the survey's step across it, in metres), `patches` a list of `{ "lon_lat":
[lon, lat], "size_m": ..., "lon_lat_box": [west, south, east, north],
"excess_m3": ..., "by": [...] }` (degrees, 9 decimals), every field
required; the build reads each patch into the place's world x, z, and a
patch giving the old `at` and `box` (plan x, z) is refused by name. A spot with a decision is listed as decided. Ids are
made from OSM way ids, so they hold only while those ways are unchanged: a
way split, merged or renumbered in a newer map gives its spots new ids, and
its old decisions turn stale. A decision whose spot the build no longer
finds (`stale`) fails the build, which names its folder and says to remove
it. `"decision": "accept"` (exactly, in lower case) lets the build pass on
an item that fails it (a `road_moved_too_far`, a `ground_moved_too_far`, a
`tunnel_mouth`, `bridge_end`, `retaining_wall` or `road_under_structure`
whose ground moves past `max_move_m`, a `retaining_wall` the build did not
put there across a step of at least that, a `sidewalk_in_hole` deeper than it, a `ground_on_wall` past it, a `ground_on_stairs`, a `solid_on_stairs`, a `stairs_too_low`,
or a covered stretch with a problem),
with the item's size as `size_m` (the largest move of the ground there, in
metres) and every patch of ground past the limit it covers as `patches`; a
failing item in `todo.json` carries that accept, ready to read and copy, as
`to_accept` (its patches in the file's form, `[lon, lat]`; the rest of
`todo.json` is in world x, z). Each accepted patch binds which patch it is
(`lon_lat`: a patch found is the accept's when that point lies within 1 m
of the patch's ground), its extent (`lon_lat_box`, read as the world x, z
box holding its corners: every vertex of the patch must lie inside it
grown by 1 m), its excess (`excess_m3`: each vertex's move past
the limit times the field cell's area, summed), its peak move (`size_m`) and
its causes (`by`, the keys of the ways or waters that make it); `todo.json`
lists the patch's area too, which an accept does not carry and nothing
binds. The build fails again, and names the patch or the entry, when the
item's size grows past `size_m` by more than 0.1 m; when a patch is found
that no accepted `at` lies on (a new patch, or one moved away); when any of
a patch's ground lies outside its accepted boxes grown by 1 m (the road
lengthened by 2 m or more, or new ground joined to it; two accepted patches
joined by new ground between them); when its excess grows past the accepted
by more than 5 % (the road widened inside its box); when its peak grows past
its `size_m` by more than 0.1 m; when a way or water not in its `by` makes
it (a new road beside it, or another road in its place); when an accepted
patch lies on no patch the build finds (the problem there is gone: remove
the entry, which would otherwise cover a new patch at that spot later), even
where the item no longer fails; when the ground moved too far and the accept
states no `size_m`; when a wall is missing and it states no `step_m`, or the
step is more than 0.1 m past it; when it states a `step_m` and no wall is
missing; or when
the decision is anything but `"accept"`. `"decision": "piece"` with
`"piece": "<id>"` (one of the pieces in the tree) and `"max_move_m"` (the
piece file's own, repeated; no `size_m` or `patches`) says that piece
resolves the spot (docs/PIECES.md): it passes while the piece's footprint
touches the spot (any part of its geometry: its point or ends, any point of
any of its ways' lines, its ground past the limit) and nothing past the move
limit attributed to it lies outside the footprint; it fails, saying which,
otherwise, and when its `max_move_m` differs from the piece's. Every spot a
piece's footprint touches must be acknowledged by that piece in exactly one
way: such a decision, or its id in the piece file's `touches` (the piece
overlaps it but does not change it; the spot is then decided like any other,
an accept included; a spot that fails without the piece and not with it
cannot go there); neither, or both, fails the build, naming the spot and the
piece. What a footprint touches is read with each spot's ground past the
limit measured without the pieces, and `todo.json` lists a touched spot's
size without them (`size_before_piece_m`) beside its size with them. A
`road_moved_too_far` (the fit's own move) is not a piece's to resolve: list
it in `touches` and accept it. No other decision changes whether the build
passes. (A building's `"decision": "keep_map_height"`, in its own
`building_height.<map key>` folder, keeps the map's height against a
measured roof: docs/HEIGHTS.md. It decides no spot. Nor does a deck's
`"decision": "landmark"`, in its own `deck.<map key>` folder: the bridge
gets its own design later, the build still draws its plain deck and lists
it as a landmark that needs design: docs/DECKS.md.) Builds are deterministic, so an unchanged place keeps its accepts; a
map edit or a new survey that takes a patch past what its accept binds fails
the build, to be looked at again. A build without `--grade` finds no moves
of the ground: it prints stale decisions without failing, and says nothing
about accepted patches.

An accept for a wall the ground beside it is moved past the limit at two
spots (the two patches as `todo.json` lists them), in the file
`spots/retaining_wall.w123/decision.json` of the wall's square:

```json
{
  "spot": "retaining_wall:w123",
  "decision": "accept", "reason": "the road's edge cut into the bank; an artist rebuilds the wall", "date": "2026-11-14",
  "size_m": 4.0,
  "patches": [
    { "lon_lat": [-29.992817413, 39.987392145], "size_m": 4.0, "lon_lat_box": [-29.992893636, 39.987360704, -29.992735326, 39.987437061], "excess_m3": 61.4, "by": ["w7"] },
    { "lon_lat": [-29.992319029, 39.987526892], "size_m": 2.6, "lon_lat_box": [-29.992336619, 39.987513418, -29.992307302, 39.987540367], "excess_m3": 2.1, "by": ["w7", "w9"] }
  ]
}
```

A third patch found beside that wall in a later build fails the build
again and is named; so does either of these with ground outside its box
grown by 1 m (in its place's world x, z, the example's origin 30° W, 40° N:
x 605–620.5, z 1397.5–1408 for the first), its excess past
64.47 or 2.205 m³ (5 % more), its peak past 4.1 or 2.7 m, or made by a way
other than those in its `by` (w7, or w7 and w9). If the road's cut is
undone and a patch is no longer found, its entry fails the build too, to
be removed.

## Structures

The optional `structures` list attaches a [configured Blender asset](STRUCTURE_MODELS.md)
to a reviewed map outline. Leave it out for places with no reviewed members.
