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
| `clip_polygon` | The place boundary: one ring of at least three `[lon, lat]` points, not closed. With a water level the place's land is this outline and the piers the survey holds (Piers, below): terrain, areas, roads, barriers and points are clipped to the land, the cells built are those it meets, and a building is the place's, drawn whole, when its footprint's centroid stands on it (building-rules.mjs `buildingOnLand`, the one rule every program reads); steps are included whole when their midpoint lies inside. A place gives `clip_polygon` or `areas`, not both. |
| `areas` | Instead of `clip_polygon`: several named outlines in one world, `[{ "name": "east-island", "outline": [[lon, lat], ...] }, ...]`, each `name` lowercase letters, digits and hyphens and used once, each `outline` a ring as `clip_polygon`'s. The place's boundary is their union (areas that touch or overlap are one polygon; apart, several): everything `clip_polygon` governs reads it, the cells built are those round each area (and the sea cells of its `sea_area`), and the graded field holds only the ground near the roads (ground-field.mjs), not the box round all of them. One origin and one frame for all: the areas share borders, levels and the car start. |
| `osm` | The place's OSM data, `.osm` or `.pbf`, relative to `place.json`. |
| `terrain` | The elevation raster, a float32 GeoTIFF in lon/lat, relative to `place.json`, in EPSG:4326 (its GeographicTypeGeoKey; another is refused). Its heights' vertical datum is not in the raster: it is the fetch's record, `sources.json` `terrain.vertical_datum`, which the derive steps require (docs/FETCH.md, Datums). It must have data at every survey vertex the build meshes as land: inside the place's land (its outline and the piers made land, Piers below) and a margin round it (10 m, more on a grid coarser than about 4 m: CHUNK_FORMAT.md, No data in the survey); without `water_level_m`, every cell built, whole, and the margin round it. Any gap there refuses the build, named (CHUNK_FORMAT.md, No data in the survey). |
| `terrain_grid_m` | Optional, default 1. Terrain grid spacing in metres, whole millimetres up to 65.535 (the ground partition works on a millimetre lattice, CHUNK_FORMAT.md, Chunk grid). Smaller follows the ground more closely at more triangles; build time grows with the length of road and area outlines over the grid step. |
| `chunk_size_m` | Optional, default 128. The side of the square chunks the ground partition works in (CHUNK_FORMAT.md, Chunk grid), in metres; the far levels' sea is made a band of `tile_chunks` chunks at a time. It must be a whole multiple of `terrain_grid_m`, so chunk seams fall on grid lines. |
| `survey_heights` | Optional. Set to `"defaults_only"` to restrict trusted roof survey heights to buildings without a usable mapped height or floor count. Omit for the usual survey precedence in [HEIGHTS.md](HEIGHTS.md). |
| `terrain_survey` | An area may override the default with its own `terrain_survey` ([adding terrain](FETCH.md#adding-terrain-for-a-new-area)). Optional for the build, required by the fetch. A 3DEP survey name (letters, digits, `_` and `-`), for example `XX_Example_B23` (made up): the fetch locks the terrain export to that survey's rasters instead of 3DEP's best-available mix (docs/FETCH.md). The survey's rasters state the terrain's vertical datum (the catalog's `VerticalDatum`), so the fetch refuses a place naming none (docs/FETCH.md, Datums). |
| `water_level_m` | Required (owner, 2026-12-03): every place states it, the build refuses a place file without it, naming the field. Either `"none"` (the JSON string: no water is drawn, every cell built is meshed as the survey, and the world tree's metadata has no `water_level_m`) or an elevation in metres, in the raster's vertical datum (NAVD 88 for 3DEP): the height of the water. With it, the ground outside the outline is drawn as sea at that level (the one definition of sea: the outline's outside, and the survey under the water level inside it, docs/SHAPES.md, Water), and no-data in the raster there is no fault: it is counted per cell in `todo.json` (`no_data_outside_outline`). No-data on the land (inside the land, the outline and the piers made land, and its margin) still refuses the build, named, whether or not it runs off the raster's edge (CHUNK_FORMAT.md, No data in the survey). Set it for a place by the sea to the elevation 3DEP gives the hydro-flattened water next to the no-data (the flat water surface along the shore), so the sea meets the shore without a step; mean high water from a tide gauge is generally not that level. A trap, NOT YET BUILT: the water inside the outline is the survey at or under the level with no band, so a level 1 cm under the survey's flattened water silently turns a bay inside the outline into unknown ground (measured by a builder, 2026-11-26: -1.08 against the survey's -1.07; at -1.07 the whole bay drew as water and nothing else changed). The build is to refuse when a large flat share of the raster inside the outline lies just above the stated level, naming the measured value (PHP-146). |
| `sea_area` | Optional. One ring of `[lon, lat]` points, not closed (as `clip_polygon`'s): the area whose water is in scope (owner, 2026-11-25: water-only cells inside the area we choose to build are built as sea, from the map's coastline). Its sea cells are found by the build, never listed by hand (pipeline/lib/sea-area.mjs): they are the halving grid's cells (T2, grid level 16, each named `16/<x>/<y>` as `--cells` names them; docs/TILES3D_FORMAT.md). Every grid cell the ring takes in whole that the land meets none of (the outline and the piers made land, Piers below; a grid cell meeting any of the land is a land cell, built with the land) is sorted by the map into **shore** (a coastline, `natural=coastline`, runs into it or along its side: land and water both), **land** or **water** (OpenStreetMap draws the coastline with the land on its left; the side is read at the coastline nearest the cell's middle, which lies on the same side as the cell, since a coastline between them would be nearer), and each water cell into **sea**, **refused** or **undecided**, by what is mapped in it (a tagged point in it, a way with length or an area with area inside it) with keys not all known (below), each feature given one role by one table (`ROLES` in sea-area.mjs, the first row that fits). **Stands** (the cell is sea; owner, 2026-11-25, "sea, plus what stands on it": the cell decides only what the ground is, and a structure over or under the water is one object for the whole place, to be solved as a whole by the steps that draw it, never cell by cell): a bridge, its supports and anchorages and what is on its deck (`bridge=*` but `no`, `bridge:*`, `man_made=bridge`, `building=bridge` or `anchorage`); a tunnel or tube (`tunnel=*` but `no` and `building_passage`, `man_made=tunnel`); a breakwater or groyne; a seamark, beacon, buoy, mooring or lighthouse (any `seamark` or `seamark:*` key, `man_made=beacon`, `buoy`, `lighthouse`, `mooring` or `dolphin`, `mooring=*`); a cable or pipeline (`power=cable`, `man_made=pipeline`, `submarine=yes`). A deck standing in sea cells (a bridge's or approach's way, docs/DECKS.md) is drawn there by the deck planner, which plans decks anywhere in the place's grid cells, land or sea (DECKS.md, Where a deck is drawn); nothing else standing in a sea cell is drawn yet (a tunnel, a pier's support, a buoy, a bridge's outline). Every standing object is listed: said on the console and in `todo.json` `sea_area.standing` (each sea cell with the features in it, their keys not known, kind and role), `standing_objects` (each object once, with the sea cells it stands in, and `leaves_extract` when it runs past the map extract's edge: "structure incomplete in the extract", said on the console) and `standing_by_kind` (cells per kind). **Refuses** (the cell is refused, not built: unknown ground): a pier, jetty or quay (`man_made=pier`, `jetty` or `quay`, also behind `disused:`, `abandoned:`, `ruins:`, `demolished:` or `was:`) not made land (Piers, below: one the survey holds is the place's land, so its cells are land cells, never the sea area's; one seen in a water cell is one the survey does not hold, its height unknown); the water body itself carrying a key not known (a water tag with a physical key besides, such as `depth` or `salt`: it says more is there); water with a hole in it inside the cell (something in the water not mapped as water). `todo.json` `sea_area.refused` lists each such cell with every feature in it (its `role`), `refused_by_kind` counts the cells per refusing kind. **Land evidence**: everything else physical, a kind not in the table too (an islet, a beach, rock, a wetland, a land use, a building, a road or path not on a bridge or in a tunnel, a bench): most likely reclaimed land or an islet whose coastline is missing or wrong; the cell is **undecided**, listed with the features. **On the bridge is the bridge** (owner, 2026-12-09: "On the bridge = bridge"): whatever is mapped on or under a bridge's deck is part of the bridge: it stands with the bridge, never land evidence and never a refusal, whatever it is (a pier's foundation under the deck, a station on it, an islet under it), and the cell is sea; water under the deck is still water, its own role. On or under is read on its part in the cell: an area or a line meeting a bridge's outline (`man_made=bridge`, an area), or under a deck way's own line (the lead's reading of the ruling; the deck planner's deck ways, decks.mjs `deckWays`, every `bridge` value but `no`, with one exception: a boardwalk, `bridge=boardwalk`, so that a boardwalk over a wetland does not turn the wetland into water): an area the line passes over, a line it crosses or runs along; a point in an outline or in a deck's strip as the build draws it (the road's width, else 6 m). What only meets a strip's edge, drawn from a guessed width, is beside the bridge and keeps its own role: a pier beside the deck refuses its cell, a building or a wetland beside it is land evidence (review of the span, 2026-12-09). A cell whose side the map cannot say is undecided too: the coastline nearest its middle ends there (a loose end, not joined to another way), runs both ways there, is a closed ring wound clockwise (water inside, land outside: a data error, every such ring said on the console as a COASTLINE DATA ERROR and listed in `todo.json` `sea_area.clockwise_rings`), or lies past the map extract's edge on the straight way there (a coastline the extract left out could be nearer: a cell deep inland whose nearest coast lies outside the area is one; grow the sea area to the coastline round it and fetch again to decide it); and two side-by-side cells the coastline puts on opposite sides (land against water) with no coastline in either contradict each other (the coastline is wrong or missing between them): both are undecided. An undecided cell is not built, said on the console and listed in `todo.json` `sea_area.undecided` with why. Each sea cell is built as a full grid cell of the water at `water_level_m` and nothing under it, at every level (T0 to T4), its tiles water only but for the decks standing in it, its sides matching its neighbours' (outside the outline all ground is the sea outside, flat at the water level; slice.mjs). Shore, land, undecided, touched and refused cells are not built: unknown ground. Each feature is listed with its kind: what it is, its tags of OpenStreetMap's main feature keys (`bridge=yes + highway=motorway`, `seamark:type=buoy_lateral`); where none of its keys not known is a main key, those keys follow in brackets (`natural=water (salt)`). `todo.json` `sea_area` also lists the sea, shore and land cells and counts the cells taken in. A feature is listed unless every key it carries is known to be water or to describe nothing physical (`SEA_KEYS` and `nonPhysicalKey` in sea-area.mjs): water (`natural=water`, `bay` or `strait`, any `water=*`, `landuse=basin` or `reservoir`); a place's label that is no island (`place=*` but `island` and `islet`); a ferry route (`route=ferry`: a service over the water, nothing built, so every key it carries is known, its fare, timetable and who may board, but one of OpenStreetMap's main feature keys or of their families, such as `building:part`, and `embankment` or `cutting`: a ferry mapped on a road is still a road); a boundary of any kind (`boundary=*`, `admin_level`, `border_type`, `area=yes`: a line or area drawn on the map, nothing built); a power line over or a cable under the water (`power=line`, `minor_line` or `cable`, with `voltage`, `cables`, `wires`, `circuits`, `frequency`, `location`, `layer`); `type` on a relation; and a key that describes nothing physical, by rule: its first or last part (split at `:`) is `name` or ends in `_name`, is `ref` or ends in `_ref`, is `id` or ends in `_id`, is `source`, begins with `wiki`, is `addr` (an address), or is `operator`, `note`, `fixme` or `description`, read in any case (`FIXME`, `NOTE`); a seamark's key never is (`seamark:name` marks something in the water). So `name:es`, `alt_name`, `gnis:feature_id`, `wikimedia_commons`, `addr:street` and `source:geometry` are non-physical; `depth`, `salt` or `seamark:type` are physical and not known: listed, and on a water body they refuse the cell. A place file that still lists `sea_cells` is refused, naming `sea_area` as what replaced it. A sea cell may lie anywhere in the area: the earlier rule that a sea cell lie in a 4 × 4 block holding a land cell bounded a hand-typed list to completing the place's blocks (owner, 2026-11-21 and 2026-11-22: a list could not be used to cover ground nothing is known about); the stated area and the coastline now bound what is built. A sea cell's survey is never substituted: the raster is read as it is in a sea cell too (CHUNK_FORMAT.md, No data in the survey). Land within the survey margin of a sea cell (at least 10 m, CHUNK_FORMAT.md) reads the survey inside the sea cell, so an outline that near one needs survey data there, or the build refuses, naming the sea cell, the spot and the margin in metres: move the outline off the sea cell by at least the margin, or use a survey that covers it. With no land that near, a sea cell needs no survey, the raster need not reach it, and its own no-data is neither refused nor counted in `no_data_outside_outline` (it is known sea, not unknown ground); its water's triangles follow the survey grid where the raster has data (deterministic, all at the water level). The sea cells built are listed in `world.json` (`sea_cells`, CHUNK_FORMAT.md) and the build prints them. The fetch cuts the map extract to the outline and the sea area and writes the polygon it cut to and the extract's SHA-256, with the extract, to `data/clip.geojson` beside `place.json` (FETCH.md): the build reads that record to know the extract holds the sea area's map. The build refuses: a place without `water_level_m` (no water level is assumed); a `sea_area` that is not a ring; no record of the extract, a record it cannot read (naming it and what is wrong), one naming another extract or none (the extract's SHA-256 is not the record's), or one that leaves any of the sea area out (an extract cut to the outline only); a map with no coastline at all. A water cell with nothing mapped in it that the outline touches (on its line, or under a millimetre off: Sea cells: known limits, below) is not built either: said on the console and listed in `todo.json` `sea_area.touched`. A car start is a T2 cell with land in the grid cells built (`--start`), so never in a sea cell; the default is the middle of them. `--cells` may name sea cells (`16/<x>/<y>`) besides the land's. A grid cell neither meeting the land nor a sea cell is not built. |
| `far_levels` | Optional. The settings the build reads for its far levels (docs/SHAPES.md, The levels): an array of up to four entries, each an object with any of the settings the build reads from that entry, the rest its default. Entry 0 sets only the sea levels 0 and 1 are cut from (`tile_chunks`, `vertical_tolerance_m`, `outline_tolerance_m`, `min_area_m2`); entry 1 level 2's tolerances and its buildings' and barriers' rules (`vertical_tolerance_m`, `outline_tolerance_m`, `building_tolerance_m`, `min_building_m2`, `barrier_tolerance_m`: level 2 keeps every area and way, sharing exact borders with levels 0 and 1); entries 2 and 3 every setting of levels 3 and 4. Any other setting is refused, saying why. `tile_chunks` is a whole number of chunks, at least 1; the two tolerances must be positive; `open_areas` is `true` or `false`; `min_path_width_m`, `min_road_width_m` and `barrier_tolerance_m` may be `null` to drop what they govern; the rest are numbers of at least 0. |
| `graded_road_classes` | Optional. The `highway` values of the roads the way fit grades (docs/GRADING.md), from the vehicle classes classify.mjs draws. Default, all of them: `motorway`, `trunk`, `primary`, `secondary`, `tertiary` and their `_link` roads (through traffic at speed, where a change of grade is felt most); `busway` (a carriageway for buses only: driven, often on ramps); `road` (a road of unknown type, drawn as an unclassified road); `unclassified`, `residential` and `living_street` (the streets of a neighbourhood, driven every day); `service` (alleys, parking aisles and driveways: driven slowly, but driven, and often steep where they leave the street); `track` (driven on, unpaved). Footways, sidewalks, cycleways, pedestrian areas, platforms, steps and crossings are never graded: they keep their surveyed ground. Leave a class out to keep its surveyed ground too. |
| `grading` | Optional. The place's own grading settings (docs/GRADING.md), each a positive number, every one optional: `grade_change` (the change of grade over the base length, default 0.1; GRADING.md, What a steep city should expect, suggests 0.2–0.25 for steep places), `crossfall` (default 0.4) and `max_move_m` (default 2 m: the farthest the fit may move a graded road's centre line off the ground it reads, the survey or over a covered stretch the road's own grade, before the build fails and names the way, GRADING.md, The move limit; and the farthest the graded ground as drawn, road, edge or blend, may lie off the survey before the build fails and names the spot, GRADING.md, Large moves), `drivable_grade_change` and `drivable_crossfall` (the bounds the shipped road must meet or the build fails, default 0.3 and 0.6; GRADING.md, The gate on the shipped road). They hold for the whole place, every area alike. |
| `structure_inventory` | Optional. A public inventory of structures (docs/DECKS.md, The inventory of structures): `{ "reader": "fhwa-nbi-delimited", "url": "<the publisher's file>", "file": "data/<name>" }`, `reader` one the harness has (`INVENTORY_READERS` in deck-inventory.mjs; today the US National Bridge Inventory's delimited files), `url` https on that reader's publisher's host, `file` relative to `place.json`; no other field. The fetch gets the file and pins it by size and SHA-256 in `sources.json` (docs/FETCH.md, A public inventory of structures); the build refuses a place whose `sources.json` pins none, pins another reader, URL or file, or whose file is not at its pin, naming the file and both pins; it reads the file and lists its records against the decks, drawing nothing new. A place stating none builds and lists as before. |
| `object_palette` | Optional. Which variant of a street object's kind stands in an area of the place (docs/CHUNK_FORMAT.md, Street objects), from the place's evidence (dated photos: the detailed-content skill's research reference): `[{ "name": "<area>", "outline": [[lon, lat], ...], "<kind>": "<variant>", ... }]`, `name` lowercase letters, digits and hyphens, used once; `outline` a ring as `clip_polygon`'s; then one or more kinds with a model (`street_lamp`, `fire_hydrant`, `bench`), each naming one of its variants (`street_lamp`: `L1`, `L2`; `fire_hydrant`: `white`, `ochre`). For an object of that kind whose anchor lies in the outline, the first area in the list that names its kind picks its variant, unless a tag of its own names one (`lamp_mount=bent_mast`, `colour=white`). With no entry an object takes its kind's default, its form listed as a guess. Refused, naming the entry: an unknown kind, a kind without a model, a variant the kind does not have, a name used twice, an area naming no kind. It is place data: the harness holds no area of any real place. |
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
  docs/TILES3D_DECISIONS.md D25). Keep the outline at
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

Piers are land (owner, 2026-11-25; pipeline/lib/piers.mjs): a pier drawn
in the map is ground at its deck height, and the buildings standing on it
are the place's. Only with a water level (without one every cell built is
meshed as the survey, piers and all). A pier is `man_made=pier`, `jetty`
(the old tagging) or `quay`, also behind `disused:`, `abandoned:`,
`ruins:`, `demolished:` or `was:`, mapped as an area, that overlaps or
touches the outline (on a side or a corner) or lies in the sea area, and
reaches off the outline (one wholly inside it adds nothing to the land: it
is not decided, but listed in `todo.json` `piers.inside_outline` with its
pixels and how many show no deck, and said on the console when any do); it
is one object, decided whole, never cell by
cell.

A pier under a bridge's deck is the bridge's (owner, 2026-12-09: "On the
bridge = bridge"; sea_area, above): in a water cell it stands with the
bridge and the cell is sea; it is not drawn yet (it comes with the bridge's
supports). The same pier with no deck over it still refuses its cell, and
so does one beside the deck that only meets the deck's drawn strip.

Its deck's height is the survey's, as it is (no water fill). The pier
joins the place's land when the survey holds it, by two tests:

- **The build's own survey check** (survey-gaps.mjs, the one function the
  build runs on all its land; CHUNK_FORMAT.md, No data in the survey)
  passes on the pier and the margin round it (10 m by default): every
  survey vertex the build would mesh for it has data.
- **The survey shows its deck**: of the raster's own pixels whose middle
  lies in the pier's mapped area off the outline (what it adds to the land;
  its pixels on the land are the land's, never its deck), at least half
  (`PIER_DECK_SHARE`, confirmed by the owner) stand
  more than the band above `water_level_m`; the band is half the coarsest
  level's vertical tolerance (0.8 m by default; SHAPES.md: a deck above it
  is land at every level). Read on the raster's pixels, not the build's
  grid, the decision is the same at every `terrain_grid_m`, and a narrow
  pier is read like a wide one. On the 36 piers of two waterfronts
  measured (2026-11-26), every decision is the same for any share from
  0.26 to 0.93.

And a pier reaching past the outline must lie in the map extract: its
record (`data/clip.geojson`, FETCH.md) must hold it whole, or what stands
on it there may not be in the map.

The land, the outline and those piers, is then what the outline was for
everything (`clip_polygon`): every cell it meets is built, its ground the
survey (the deck), the water round the pier drawn as at any shore (the
waterline inside the land, the sea outside it with a skirt down from the
land's edge), roads on it drawn and driven. Where the mapped pier's pixels
show the water (its rim, where the map lies off the survey: about 2 m on
one pier measured), the build draws the water there, inside the land, as
the survey says. `todo.json` `piers.land` lists each pier made land with
its cells, its pixels and how many of them show the water
(`water_pixels`), and the console names each pier with any.

A pier not held is not given a height: it is listed in `todo.json`
`piers.refused` and said on the console, with why and its counts: no data
under it or in its margin (named with the count and the first spot);
"outside the fetched terrain" when the pier and its margin reach past the
raster; its deck shown on under half its pixels (the survey's flattened
water: a floating pier, one under a bridge, a deck the survey left out);
no pixel of the survey in it; past the map extract, or no record of the
extract for a pier past the outline; mapped as a line or a point; an area
that is no valid polygon; meeting the land (the outline and the piers made
land before it by key) at a point only, touching it without a shared side
or area: the land would meet itself at a point, through which the ground
is not meshed, so the outline must be drawn to take the pier in or off it.
Each lists the map's buildings standing on it (centroid on the pier) by
what the build drew: `buildings_not_drawn`, and `buildings_drawn` (those
on its part inside the outline, the outline's). It is left
as it was: a water cell of the sea area holding it is refused, in a built
cell it is the water. The fetch plans the terrain and the point cloud by
the outline, never the land (FETCH.md, Piers are not planned for).

A building on a held pier is drawn as any building, its box on its
outline's lowest ground: one reaching off the deck over the water stands
from the water's survey there (CHUNK_FORMAT.md, Ground profiles), listed
by the general rule for any building whose base lies more than a storey
(3 m) below the ground under its centroid (`todo.json`
`buildings_low_base`). One whose centroid stands where the survey shows
the water (a pier's part over the water, the water inside the outline) is
not drawn, by the general rule for any building whose ground is water
(`todo.json` `buildings_over_water`; SHAPES.md).

Measured on a city's waterfront (2026-11-26): the terrain as the fetch now
asks for it (0.5 m pixels, locked to the survey) holds fixed piers on
pilings as well as piers on fill; a raster of the same survey fetched
earlier for a larger place (about 1.3 m pixels) had no data over most of
the same piers, and why is not known (asked again now at that pixel size,
it holds most of them). Floating piers show the survey's flattened water
and are refused, as is a pier under a bridge whose deck the survey left out
of its ground. NOT YET BUILT: floating things as their own kind, on the
water level plus a freeboard (PHP-147); today their
footways run out over the water with nothing under them.

A place file holds no decisions and no pieces: they live in the world tree
(`world`, docs/WORLD.md), one folder each, and a place file that still has
`decisions` or `pieces` is refused, saying to move them there.

## Decisions

A person's decision on one of the build's unsolved spots (docs/GRADING.md,
Unsolved spots) is one file, `decision.json`, in the spot's folder in the
world tree (docs/WORLD.md; the folder named by the spot's id in `todo.json`,
its colons as dots): `{ "spot": "<its id>", "decision": "...", "reason":
"...", "date": "...", "size_m": ..., "patches": [...] }`, `spot` the
folder's own spot (so a decision copied into another spot's folder is
caught), `decision` required, no other field,
`size_m` a positive number when given, `patches` a list of `{ "lon_lat":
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
whose ground moves past `max_move_m`, or a covered stretch with a problem),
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
where the item no longer fails; when the accept states no `size_m`; or when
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
