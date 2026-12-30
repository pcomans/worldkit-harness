# Tiles and the ground they are cut from

The build (`pipeline/build-slice.mjs`) writes a place as the world tree
(docs/TILES3D_FORMAT.md, the contract between the build and the game:
glTF tiles on the halving grid, T0 to T4). This document holds the rules
the build draws by: the frame, the ground and the rules that decide what
shows on it, the road types, the street objects' rules and the build's
other files.

The older chunk format (a manifest, region indexes, chunk files of
records and far tiles, written by `pipeline/build.mjs`) was retired on
2026-11-21 with that program; nothing read it. Git history keeps it.

## Units and coordinates

- 1 unit = 1 metre. Every coordinate and elevation is rounded to the
  millimetre (0.001) before it is stored.
- World axes: **+X east, +Y up, −Z north**. The origin is the
  place origin at elevation 0 (the terrain raster's vertical datum, NAVD 88
  for USGS 3DEP).
- Horizontal projection: equirectangular around the origin on the WGS84
  ellipsoid, scaled at the origin latitude: `east = N(lat0)·cos(lat0)·Δlon`,
  `north = M(lat0)·Δlat` (radians; N and M the prime-vertical and meridional
  radii of curvature, `metresPerDegree` in `pipeline/lib/projection.mjs`);
  `x = east`, `z = −north`.
- Plan points are `[x, z]`; 3D points `[x, y, z]`.
- **Ring orientation:** outer rings run counter-clockwise seen from above
  (+Y), holes clockwise. In raw `[x, z]` numbers that is a negative signed
  area for outer rings (because z = −north). Rings are not closed (the
  first point is not repeated).

## Chunk grid

The ground partition (`pipeline/lib/ground-partition.mjs`) works in square
chunks: chunk `(x, z)` covers world `x ∈ [x·S, (x+1)·S)` and `z ∈ [z·S,
(z+1)·S)`, `S = chunk_size_m` (a place setting, 128 by default), `n = S /
g` grid cells a side, `g = terrain_grid_m` (1 by default, whole
millimetres up to 65.535 m), so chunk seams fall on grid lines. The
build's tiles are cut from it on the [global halving grid](TILES3D_FORMAT.md#the-grid).

## Ground

The ground is the terrain surface (The terrain surface) tiled by what shows
on it: roads over areas over bare terrain (The ground tiling), cut into
the tiles (Tiles). What shows is its owner's palette entry: a key and a
material.

### Ground materials

A closed list; the consumer maps each to a material.

| Index | Key | Used for |
|---|---|---|
| 0 | `terrain` | Ground the map says nothing about: no mapped area or way covers it, or its area matches no rule. The build marks it magenta. The player draws it a neutral grey. |
| 1 | `area_grass` | `landuse=grass\|meadow\|village_green\|recreation_ground\|cemetery`, `leisure=golf_course`, `golf=rough\|driving_range\|practice`. |
| 2 | `area_landuse` | Any other `landuse=*`. |
| 3 | `area_leisure` | Play surfaces of grass: `leisure=pitch\|playground\|dog_park\|track` (Play surfaces, below). |
| 4 | `area_park` | `leisure=park\|garden\|common\|nature_reserve`. |
| 5 | `area_paved` | `amenity=parking`, `place=square`, `highway=*` with `area=yes` or on a multipolygon relation (an area by definition, `area=yes` or not), play surfaces of asphalt or concrete. |
| 6 | `area_sand` | `natural=sand\|beach\|shingle`, `golf=bunker`, play surfaces of sand. |
| 7 | `area_water` | `natural=water`, any `water=*` but `basin`, `landuse=reservoir`; not with `covered=yes`. |
| 8 | `area_wood` | `natural=wood`, `landuse=forest`, `wetland=swamp\|mangrove`. |
| 9 | `road_vehicle` | Vehicle roads. |
| 10 | `road_pedestrian` | Pedestrian ways. |
| 11 | `water` | The sea (palette keys `sea`, `sea:outside`): flat at `water_level_m`. |
| 12 | `area_basin` | `water=basin`, `landuse=basin`: a stormwater basin, ground (docs/GRADING.md, Inland water). |
| 13 | `area_turf` | Grass kept even, or made to look so: `golf=green\|tee\|fairway`, play surfaces of artificial turf. |
| 14 | `area_court` | Hard courts, painted for their game. The paint is inferred. |
| 15 | `area_rubber` | Running tracks and the soft floors of playgrounds. Inferred where the map gives no `surface`. |
| 16 | `area_scrub` | `natural=scrub\|heath\|shrubbery`. The map does not place its bushes: the player's are inferred. |
| 17 | `area_grassland` | `natural=grassland`: long dry grass. |
| 18 | `area_rock` | `natural=bare_rock\|scree`, `man_made=breakwater\|groyne`. |
| 19 | `area_wetland` | Other `natural=wetland`: mud, with rough grass in patches. |
| 20 | `area_yard` | Land in use, taken to be paved: `landuse=industrial\|retail\|commercial\|garages\|depot\|port`, `amenity=school`, `man_made=reservoir_covered`, and water with `covered=yes`: what is seen is its cover. The paving is inferred. |
| 21 | `area_bare` | Land laid open, taken to be earth and gravel: `landuse=construction\|brownfield\|landfill\|railway\|quarry`. The earth is inferred. |
| 22 | `area_earth` | Play surfaces of earth, clay, gravel or bark, and `wetland=tidalflat`. |
| 23 | `area_concrete` | A steep face that the survey measured as smooth as concrete ([A lined slope](MAPPED_WALLS.md#a-lined-slope)). The concrete is inferred. |

Area rules are tried in the order they stand in `AREA_RULES`
([classify.mjs](../pipeline/lib/classify.mjs)); the first match wins. A polygon that is also a building is
a building.

**Play surfaces.** A pitch, playground, dog park or track is made of what its
`surface` says. A value the rules do not know says nothing. Without one, what
its game is played on decides (`PLAYED_ON`: tennis on a court, boules on
earth), then a track or a playground is rubber, and everything else grass. A
track drawn as one loop, and not said to be an area, holds a field of grass:
its lanes are not drawn.

### Areas and roads

- An area owns ground where it shows: roads cover areas; where areas
  overlap, the smaller, more specific one shows, by its whole area as
  mapped (not cut to the clip polygon); of two equal areas, the one with
  the lower source key.
- A road class (`road:vehicle`, `road:pedestrian`) owns the union of that
  class's ribbons. Vehicle roads cover pedestrian ways.
- Ribbon width: Road widths, below. One width per way, centred on its
  line: the ribbon and the drive check's ground roads take it from
  `classify.mjs` `roadWidth`. A structure way (a deck, a tube, a building
  passage) keeps its class's width until PHP-141 (Road widths, Decks).
- Ways tagged `tunnel=*` (other than `no`) are left out. Bridges, and the
  other ways on a structure (docs/GRADING.md, Structures are not ground),
  are not ground: no ribbon is drawn for them. In the slice's tiles
  (Tiles, below) each is drawn as a deck, a plain slab of its own
  (docs/DECKS.md). `highway=steps` is no road: stairs are solids of their own (docs/STRUCTURES.md, Stairs).

### Road widths

The way's `width` tag when it is under 50 m and either at least 0.5 m
for the pedestrian class or more than 0.5 m for a vehicle road
(`parseMetres`: metres, or feet and inches the map's way, `16'` or
`12'6"`) is the width. Otherwise a path takes its class's
width, and a vehicle road the **lane rule**: lanes × the class's lane
width + 2.0 m of edges (both gutters or edge strips together), plus what
the map puts on the carriageway beside them:

| Class | `highway=` and width (m) |
|---|---|
| vehicle, a lane | motorway, motorway_link 3.6; track 2.5; every other 3.0 |
| pedestrian, the path | pedestrian 4; platform 3; footway, path, cycleway, bridleway 2 |

- **Lanes**: `lanes`; else `lanes:forward` + `lanes:backward` (+
  `lanes:both_ways`), a direction not tagged one lane on a two-way road;
  else, untagged: one lane for a service road or a track; a one-way road
  its class's count (`ONE_WAY_LANES`: motorway, trunk, primary and
  tertiary 2, secondary 3, every other 1: the length-weighted median lane
  count of the tagged one-way ways of each class in the three measured
  places, 2026-12-10; the motorway's and trunk's kept at 2, no untagged one
  there); a two-way road two (one-way: `oneway` yes, 1, true, -1,
  reversible or alternating, a roundabout, a motorway or its link unless
  `oneway=no`).
- **Parking** per side on the carriageway: parallel 2.2 m, diagonal 4.5 m,
  perpendicular 5.0 m, half on the kerb 1.0 m, from `parking:<side|both>=
  lane|half_on_kerb` with `:orientation` (parallel when none), or the older
  `parking:lane:<side|both>=parallel|diagonal|perpendicular|marked` with its
  position `parking:lane:<side>:<orientation>` (on the street when none, or
  when it only repeats the orientation; the misspelt `parking:lanes:*` read
  as the older). For a parking lane, each side's
  orientation overrides `parking:both:orientation`, even when the lane
  itself is tagged `parking:both=lane`. Parking beside the carriageway
  (`street_side`, `on_kerb`, a lay-by, `separate`) adds nothing.
- **Bike lanes**: 1.5 m per side tagged `lane` or `opposite_lane`
  (`cycleway:<side|both>`, or a bare `cycleway` on both sides of a two-way
  road, one of a one-way road); a track, a separate way or a shared lane
  adds nothing. The OSM wiki (Key:width) counts cycle lanes in the
  carriageway; downtown, the 25 ways with one are 4.7 m narrower than the
  city's kerb lines without them (fable-road-widths STEPBACK, 2026-12-10).

- **Room between sidewalks**: where a sidewalk (`footway=sidewalk`, on the
  ground) is mapped on both sides along at least half a street, with no other
  street before it, the median distance between the two lines less 2 m a side
  is the room its curbs have (`street-room.mjs`). A street narrower by the
  rule above is widened to it, by one parallel parking lane a side (4.4 m) at
  most; it never narrows one. A piece of a named street without its own room
  takes that of a measured piece it joins, the smaller of two, so its curb
  does not jump; it hands it no further, and a carriageway with another
  street before the sidewalk takes none. Where the wider street would reach
  into a bank or over a drop (ground steeper than 1 in 2 between the edge the
  rule above gives and the wider one, along its sides or round its ends), or
  beside the street over ground more than 2 m above or below its middle (a planted
  mound), the
  whole piece keeps the width of the rule above: the build levels a street's
  full width and would cut the hill (`readPlaceMap`, `keepOffBanks`). Not for service roads and tracks.

The map often leaves parking untagged. On the curb lines San Francisco and
Washington publish (943 and 249 km of undivided street), the lane rule alone
drew 52 % and 39 % of the length over 2 m too narrow; with the room 28 % and
9 %, and 4 % and 8 % over 2 m too wide (median error 2.4 and 1.6 m before,
1.1 and 1.0 m with it). Divided streets keep their widths. With a sidewalk on
one side only the same step made Washington worse, so it is not taken. A
cycle track mapped before the sidewalk does not stop the street: in both
cities it lies between the curbs. Where tracks run behind the curb the street
is drawn over them; no such city was measured. These figures were taken
without the banks: in San Francisco they hold back 107 of 4,750 widened pieces,
20 of 585 km. San Francisco's curb lines come from working drawings and can be
metres off for one street. Against the curbs in the 2023 USGS survey (417
streets) the average error falls from 3.3 to 1.6 m, and 64 % of the streets
over 2 m too narrow become 21 %.

Where the other numbers come from: the road-widths trial (world-harness-data,
world-test-plan/trial-road-widths, NOTES.md) measured 18 stretches on a
0.25 m aerial photo; the lane width and edge are round numbers between the
constants tuned on each half of them (median error 2.4 m with the old class
widths, 0.9 m with this rule). The parking and bike lane widths are from
street design practice, not tuned. Every width but a mapped one is a guess.

A tag the rule cannot read (a lane count that is not a whole number from 1,
a tagged count giving 50 m or more, an unknown parking value or
orientation, an unreadable `width`) adds nothing: it is said in the width's
`from`, listed by the build, `todo.json` `road_types` `width_not_read`,
one console line each, and **fails the build**, each way named (`classify.mjs`
`roadWidthFailures`): the map says something about the width that the build
could not use; mend the tag or teach the parser. The map's centre line is drawn as the road's middle
(`placement` is not read), and no junction widening or turn pocket is
added.

**Decks, a second path until PHP-141** (the owner, 2026-12-10): a
structure way (structures.mjs: a bridge, a deck, an approach, a tube; and
a building passage, `tunnel=building_passage`, whose width is its
opening's, not its lanes': its opening, its drawn road and its drive check)
is drawn, read and judged at its class's width as before the lane rule
(`classify.mjs` `structureWidth`, `STRUCTURE_WIDTHS_M`: motorway 12;
trunk, primary 10; secondary 9; tertiary 8; links, busway, unclassified,
residential, road 6; living_street 5; service 4; track 3; a mapped `width`
or a width from the place's `road_surveys` wins), and so is the ground road a deck is read along beyond its end or
between two decks (decks.mjs `roadNetwork`): a deck's width is another
quantity with better sources (docs/DECKS.md), and the lane rule on a deck
widened its survey strip onto the decks beside it. It goes when PHP-141
lands.

### Road types

Every map feature with a `highway` value (not a point) is put in one group
by a stated rule (`classify.mjs`). Every value the OSM wiki's
[Key:highway](https://wiki.openstreetmap.org/wiki/Key:highway) documents
for a way (checked 2026-11-19) has a group, so a documented value never
fails a build:

| Group | Values | What the build does |
|---|---|---|
| a class | the table above | drawn as a ribbon on the ground; a deck on a structure (docs/DECKS.md); nothing in a tunnel (`tunnel=*`); a building passage at street level through a drawn building through its opening (docs/SHAPES.md, Ways through buildings), any other left out as a tunnel and listed |
| an area | `services`, `rest_area` (documented for areas and nodes only) | a closed way or multipolygon with one drawn by the area rules as land use (`area_landuse`: the parking, grass and buildings in it draw over it) |
| drawn as nothing, by rule (`ROAD_TYPES_NOT_DRAWN`) | `construction`, `proposed` | not built: under construction, or only planned (a bridge of one is still listed with the decks) |
| | `corridor` | a hallway inside a building: no outdoor surface |
| | `elevator`, `ladder`, `via_ferrata` | a lift, a ladder, a climbing route: no surface to drive or walk along |
| | `bus_guideway` | a guided track for buses only, between kerbs a car cannot drive: a track, like a railway, which the build does not draw either; its ground stays the survey's |
| | `escape` | an arrester bed for runaway trucks: loose gravel, not a road surface; its ground stays the survey's |
| | `raceway` | a racing course, from a kart track to a dirt circuit: no width or surface to default to; its ground stays the survey's |
| | `emergency_bay` | mapped as a line along a carriageway's edge: the carriageway is drawn; mapped as an area, the area rules draw it |
| | `steps` | a flight of steps: drawn as stairs where it lies in the open on the ground (stairs.mjs), as nothing on a structure, indoors or in a tunnel; the ground under one stays the survey's unless the flight is dug into a hillside (a flight still opens a barrier it crosses). |
| no class | any value not documented | drawn as nothing, counted, and **fails the build**, its ways named |

Any feature with a `highway` value and `area=yes`, a multipolygon (an area
by definition), or an area value is drawn by the area rules (`area_paved`,
or `area_landuse` for an area value), unless it has no area to draw (a way
that does not close, or one osmium cannot make a polygon of) or lies in a
tunnel: then it draws nothing, said with that reason.

**Counted, never silent.** The slice build (`build-slice.mjs`) counts every
`highway` feature in the place in `todo.json` `road_types` and prints them
on one line:

- `classified`: per value, `ways` and how many lie on the `ground`, on a
  structure (`deck`), in a `tunnel`, or in a `building_passage`
  (`tunnel=building_passage`), counts of zero left out;
- `areas`: per value, the features the area rules draw;
- `not_drawn`: per value, per reason, the features drawn as nothing by a
  rule above (an area with no area to draw, or in a tunnel, among them);
- `steps`: how many flights of steps, each listed as built or left out
  (`stairs`, `stairs_left_out`; docs/STRUCTURES.md, Stairs);
- `unclassified`: per value, its ways and their keys. Each value fails the
  build ("road type highway=X has no class (classify.mjs): N ways drawn as
  nothing (w1 w2 ...)").

A road type the rules do not know is a listed fault, never a hole: give it
a class, an area rule, or a reason to draw nothing in `classify.mjs`, never
a place's own exception.

**Bus carriageways.** `highway=busway`, "a dedicated, separate roadway for
buses" (OSM wiki
[Tag:highway=busway](https://wiki.openstreetmap.org/wiki/Tag:highway%3Dbusway),
checked 2026-11-19), is a vehicle road by the same rules as every other:
drawn on `road:vehicle`, graded (in the default `graded_road_classes`,
docs/PLACE.md), a deck where it is a bridge, judged by the drive check. The
wiki gives no width: its lanes are an ordinary road's 3.0 m (Road widths),
**PROVISIONAL**, an inference; a `width` tag wins. It ranks under the
classified roads and over local streets where ways share ground
(docs/GRADING.md, One order). Its grade limits are PROVISIONAL too
(docs/DRIVE-CHECK.md, Limits): a link road's 7 % on the ground, and on its
decks the 10 % the transit chapter of the design manual allows diesel
transit vehicles on short ramps.

**A road of unknown type** (`highway=road`, the wiki's placeholder until
someone classifies it): the map says a road is there, so it is drawn as the
least important road, with an unclassified road's lanes, ranked and judged
with it (PROVISIONAL).

**The player's car** (`classify.mjs` `carMayUse`): a vehicle road is
closed to it when the first of `motorcar`, `motor_vehicle`, `vehicle`,
`access` the way carries (the most specific decides, OSM wiki Key:access)
is `no`, `private` (only with the owner's leave), `permit` (only with a
permit the player has none of), `agricultural` or `forestry` (only for
farm or forestry vehicles: decided 2026-11-20, the player's car is
neither, so a track so tagged is closed to it as a private one is); with
none of them, by what its class
implies: a busway's `access=no` (the wiki's implied tags: `access=no`,
`bus=designated`, `emergency=yes`), every other class open. Every other
value leaves it open: `yes`, `designated`, `permissive`, `destination` and
`delivery` (the public may drive there to reach or serve a place on it),
`customers`. So a busway whose own tags open it (`access=yes`) is open.
Only the car's start reads it (`world.json` `car_start`: the longest
straight stretch of a road the car may use); the road is drawn, graded and
solid the same either way.

### Areas above the ground

Every area is draped on the ground, including one the map puts above it:
on a `layer` above 0, a `level` above 0 (the first of a `3;4` list), or
`location=roof`/`rooftop` (a park on a roof, a plaza on a deck). Not
solved; the slice build lists each in `todo.json` `areas_above_ground`
(key, material, why, world position) and on one line. It does not fail
the build.

## The build's files

A build directory holds:

| Path | What |
|---|---|
| `world.json`, `tiles/` | The world tree (docs/TILES3D_FORMAT.md), with `tiles/library.json`, the street objects' models (Street objects, below): the frame, the levels, the cells built (`grid_cells`, the grid cells (T2) built; `cells`, the T2 cells of the hand work they build whole; `sea_cells`, the sea cells (T2 ids, docs/PLACE.md `sea_area`) among the grid cells built, when there are any), the car start, the water level when the place has one; the tiles. |
| `stats.json` | Counts per tile and level, mismatched shared sides with their sizes, sizes, times, memory, worst vertical error (tests and measurement). |
| `todo.json` | The build's data: everything listed, guessed or not drawn. |
| `ground-check.json` | The ground check's findings. |

## Street objects

The street lamps, benches and fire hydrants of the map, and the trees and
hydrants of the place's lists (Trees and Hydrants, below), are drawn as our own
low-polygon models in a San Francisco look. No rule makes one up, and nothing
is moved but a hydrant, to its curb. They are
judged and placed once the land is finished
([place-objects.mjs](../pipeline/steps/place-objects.mjs)), so changing them
never changes it, and written into its tiles (docs/TILES3D_FORMAT.md, Street
objects).

**The one kind table** (`pipeline/lib/street-objects.mjs` `OBJECT_KINDS`;
classify.mjs reads its point kinds from it): per kind the map tags
that select it, whether a model draws it and, for those that do, its
footprint radius, the tile levels that show it, its draw range and its
variants with what selects each. A kind's index in the table is its index
in the tiles, so an entry is only added at the end: the three kinds with
the harness's own models came first, the tree (Trees, below) last.

| Kind | Tags | Radius | Levels | Draw range | Variants (selected by) |
|---|---|---|---|---|---|
| `street_lamp` | `highway=street_lamp` | 0.25 m | T0, T1 | 320 m | `L1` galvanised bent mast (`lamp_mount=bent_mast`; the default), `L2` slate-blue pole with two lanterns (the palette only) |
| `bench` | `amenity=bench` | 0.9 m | T0 | 100 m | `back_metal` (the default), `back_wood`, `backless_metal`, `backless_wood` (`backrest`, `material`), `concrete` (`material=concrete`) |
| `fire_hydrant` | `emergency=fire_hydrant` | 0.25 m | T0 | 100 m | `white` (low pressure in the place's hydrant list, `colour=white`; the default), `ochre` (the palette only), `high_blue`, `high_red`, `high_black` (high pressure in the list, by the colour of its top) |
| `tree` | `natural=tree`, from the place's tree list, and planted by rule in mapped woods | 0.3 m | T0, T1 | 400 m | one per modelled species or named hybrid, `unknown` (no species, or one with no study; the default) |

Listed by kind and count, no model yet: `waste_basket`,
`bicycle_parking`, `bollard`, `drinking_water`, `picnic_table`,
`post_box`, `utility_pole` (`power=pole`), `street_cabinet`, `bus_stop`,
`information_board` (`tourism=information` with `information=board` or
`map`), `traffic_signals`, `traffic_sign` (`traffic_sign=*`,
`highway=stop`, `highway=give_way`), `traffic_calming` (any value). A
point of no kind here (a camera) is ignored. The draw ranges are
those of the earlier project's street furniture; a T0 tile is drawn to about 160 m, so a bench
or hydrant shown to the end of T0 costs nothing that matters.

**A variant**: a tag that names one wins; else the place's palette for the
area holding the anchor (docs/PLACE.md, `object_palette`); else the
kind's default, its form recorded as a guess (a `lamp_mount` naming a form
no model draws, `straight_mast`, is drawn as L1 and its form listed as a
guess: the reference research's recommendation).

**The checks**, in this order, each at the anchor's disc (the mapped node
and the kind's radius); the first that holds decides, and the object is
listed with its reason and map id, not drawn:

1. not in a full quarter of the build: ignored (as every feature outside);
2. a kind without a model: `no_model`;
3. `indoor=yes` or any `level` tag (but a hydrant's `level=0`): `indoor`;
4. a drawn building (a map box or a building file): `inside_building`;
5. the footprint of a hand-made piece with solids (the piece draws what
   stands there): `in_piece`. A piece of ground alone keeps the objects on it;
6. ground cut out for a tunnel, a subway entrance or stairs dug into a
   hillside: `in_opening`;
7. a water area (`area_water`), the sea outside the place's land (with a
   water level), or, read in the anchor's quarter's T0 mesh, the drawn sea
   within the disc (the survey under the water level inside the land; a
   disc reaching over the quarter's side into the next quarter's drawn sea
   is not seen there): `on_water`;
8. a drawn deck's ribbon or a `man_made=bridge` outline: `on_deck`;
9. a drawn vehicle road's ribbon (the class's or tagged width):
   `on_carriageway`.

A mapped object on a median between two carriageways passes (the map put
it there). The checks read the plan, so they cannot tell under from on: an
object under a deck (a footbridge over a path) is listed `on_deck` as one
on it is, and one in a building passage `inside_building` (the passage is
inside the building's outline). Both are listed, never drawn wrong; a rule
that reads heights would draw them, later. Structural pier footprints participate in the same
`on_deck` check (see [Piers](PLACE.md#piers)).

**Height**: the ground the tile draws under the anchor, read from that
finished tile, its walls placed (land-tiles.mjs `standObjects`): at T0 the
drawn, graded ground, at T1 its own ground (within its tolerance). A lamp, a
bench or a hydrant stands on the sidewalk the build lays on that ground, where
there is one; a tree grows from the ground under it.
A tree on ground steeper than 0.23 m to the metre stands deeper, 2 m at
most, so that no root hangs in the air downhill: the roots of a big tree
reach about 1.3 m from the trunk and 0.3 m down.
No ground there fails the build, naming the object.

**Heading** (degrees clockwise from north; the model's front, -Z, faces
it): a `direction` tag in degrees or a compass point, measured; else, a
guess by rule: a bench faces the nearest drawn road or path within 30 m,
or water within 25 m (a water area, or the sea's edge) when that is
nearer (the idea of MapNG's benchFacing.js, MIT); a lamp's arm points to
the nearest vehicle road's centre line within 50 m; a hydrant faces the street
whose curb it stands at, else as a lamp does. A guessed heading or form is drawn in normal colours,
the object listed as guessed in the build's data. A `direction`
outside 0 to 360 or not a number or compass point is not read: the rule
gives the heading and the tag is listed. A tag that selects no variant
(`colour=red` on a hydrant, `lamp_mount=wall`, `material=stone`) is never
quietly overruled by the palette: the palette's or the default variant is
drawn, its form a guess, the tag listed (`tags_not_read`).

**The build's data** (`todo.json`): `objects`, every drawn object (map id,
kind, variant, quarter and cell, world position, heading, where its
heading and form come from, and its evidence: position measured, or a guess
(flag 8) for a planted tree and for a hydrant moved to its curb, by `moved_m`, height
the drawn ground, its sidewalk included, heading and form measured, tag, palette or guess);
`objects_listed`, every one not drawn with its reason and why; and
`objects_by_kind`, per kind the drawn count and the listed counts by
reason; and `objects_tags_not_read`, every drawn object with a tag no rule
read. The console says the same on one line.

**Trees.** The build places a place's trees from its tree list, never
from the map's points directly: one `trees.json` per T2 cell of the
world tree (docs/WORLD.md), written by the tree derive step

    node pipeline/derive-trees.mjs <place.json> [--inventory=<file> --reader=<name>] [--world=<tree>]

from the map's trees (`natural=tree` points) on the place's land and, where
the place has one, a public inventory of trees read by its named reader
(`pipeline/lib/tree-inventory.mjs`; `datasf-street-trees` reads the San
Francisco Street Tree Inventory's CSV export, DataSF `tkzw-k3nq`, ODC
PDDL, refusing the archived export by name and leaving out stumps, empty
planting and potential sites, basins and shrubs, each counted). A map tree
and an inventory record are one tree when each is the other's nearest
within 5 m (measured on a city's street trees: matched pairs lie a median
2.2 m and a 90th percentile 3.7 m apart): it stands where the map has it,
with the inventory's species and trunk; an unmatched record is a tree the
map lacks, where the inventory has it; an unmatched map tree keeps the
species its own `species`, `taxon` or `genus` tag gives. Records the
inventory writes at one spot (several trees, their places not known) are
kept, flagged `stacked`, matched to nothing and listed by the build
`position_unknown`, not drawn. A map species whose genus differs from the
inventory's is flagged `species_differs`.

Each tree in the list: `source_key` (the map key, or `inventory:<id>`),
`at` (lon, lat, 7 decimals), `species` as written, `taxon` (genus and
epithet, lower case: `pipeline/lib/tree-species.mjs`, the one rule every
species name is read by, dropping common names and cultivars except for
a registered cultivar in place of the epithet), `variant`
(the species study's, or null), `dbh_cm` (the trunk's diameter at breast
height), `position_from` (`map` or `inventory`), `species_from`
(`inventory`, `map:<tag>` or null), `map_key`, `inventory_id`, `apart_m`
(a matched pair's distance) and `flags`. The file's `survey` names its
sources (`map_sha256`, the map extract's SHA-256, and the inventory's), and
`sources` says what each is, its credit and licence, and what was left
out. A build refuses a list whose map trees are not the map's now (one
gone, one moved more than 5 cm, one in a quarter built missing from it),
naming each with the command that derives it again, and a list edited by
hand. Without a list every map tree in a quarter built is listed
`no_tree_list`.

The build looks up the original species name again in `TREE_ASSETS` in
`tree-species.mjs`, so a new model can serve a tree in an older list. Each
variant names a seeded Blender study. Several variants can share a study.
A tree with no species, or one with no study, is drawn
as `unknown`, its form a guess, the species listed in `tags_not_read`: the
stand-in for what the harness does not know, a magenta trunk and crown,
drawn to stand out. A tree faces no way: it is turned by a hash of its id,
a guess. Its model is one of its variant's in the game's tree models
(docs/TREE_MODELS.md): the one nearest its trunk's size (`dbh_cm`), among
those within 1.35 times of it chosen by a hash of its id; with no size, any
by the hash, its size a guess (`evidence.size` `guess`, flag 4). Its record
in `todo.json` `objects` carries `tree`: its `dbh_cm`, `position_from`,
`species_from` and `inventory_id`, and `model_from`; `tree_list` names the
list read.

**Hydrants.** A place can have a list of its fire hydrants, one
`hydrants.json` per T2 cell of the world tree, which the build then places
instead of the map's points. First the inventory is downloaded, once, then
the derive step joins it to the map's (`emergency=fire_hydrant` points):

    node tools/fetch-hydrants.mjs <reader> <file>
    node pipeline/derive-hydrants.mjs <place.json> --inventory=<file> --reader=<reader> [--tops=<file>] [--world=<tree>]

The reader (`pipeline/lib/hydrant-inventory.mjs`) names the publisher's map
service, its layers and columns, which rows are no hydrant of the street, and how far
its positions can be off; `sfdem-hydrants` reads San Francisco's two networks,
published by its Department of Emergency Management. A mapped hydrant and a
record within that distance are one hydrant, the pairs first that are nearest for
how far off the record can be, each in one pair at most (one the map gives a
blue, red or black `bonnet:colour` is no low-pressure record): it stands where the map has it, on the network the
inventory says. The rest of both lists are hydrants of their own.

A high-pressure hydrant's top has a colour: the map's `bonnet:colour`, else
that of the first zone of the `--tops` file it is in (`evidence`, and `zones` of
`top`, optional `outline` and optional `above_m`, the ground's height), its form then a
guess. The colour is paint: each form is modelled once
([studies/fire-hydrants](../studies/fire-hydrants/README.md)) and
`object-models.mjs` `HYDRANTS` paints the variants.

Each hydrant in the list: `source_key` (the map key, or `inventory:<id>`),
`at`, `pressure` (`high`, `low`, or null for a mapped one no record matches),
`top`, `top_from` (`map:bonnet:colour` or `zone`), `position_from`, `map_key`,
`inventory_id` and `apart_m`. The file's `survey` and `sources`, and when a
build refuses it, are as a tree list's; `sources.tops` holds the tops file. In
`todo.json` a drawn one carries `hydrant`, and `hydrant_list` names the list
read. A place without a list has the map's own hydrants: not every town
publishes an inventory.

A hydrant is put at the curb (`street-objects.mjs` `curbside`), on the side of
the street it is on: its middle 0.55 m behind the drawn road's edge, at the
nearest spot where none of the checks above holds, no other object stands and no
other hydrant within 1 m. It moves 8 m at most, or 15 m for a
low-pressure one only the inventory has. A service way's curb counts as 5 m
farther than a street's; a motorway's and a track's never count. Where its side
is a median (another street within 8 m behind it), it goes across the street. One with no such spot stays
where it is, and the checks judge it there. So do one tagged
`fire_hydrant:position` other than `sidewalk`, and one in a piece or on a deck.

**Planted trees.** No source says where in a wood each tree stands, so a
rule plants the areas drawn as `area_wood`
([planted-trees.mjs](../pipeline/lib/planted-trees.mjs)). The plan is cut
into squares of 11 m and each holds at most one tree, off its middle by a
hash of the square. So the same wood always gets the same trees, and blocks
built apart agree. That is 83 trees to the hectare: in 19 woods of one
city a laser survey shows 57 to 113 tree tops to the hectare, 79 in the
middle one.

- **None** stands within 1.5 m of a building, road, path, flight of stairs,
  deck or mapped wall or fence, within 4 m of a tree of the place's list or
  another drawn object, where a smaller mapped area covers the wood, or
  where any other object would be refused (above; only these are listed).
- **Its kind** is drawn from the shares the place gives its woods
  (docs/PLACE.md, `object_palette`, `wood`), of needle trees or broadleaved
  ones alone where the wood's `leaf_type` says so. Where the place gives
  none it is `unknown`.
- **Its model** is one of its kind's by a hash. Beside a building it is one
  whose crown has room, or no tree.

Everything about it is a guess: `evidence.position` is `guess` (flag 8), its
record names the `wood`, and the player's debug view draws it orange.

**The library** (`tiles/library.json`, beside `tileset.json`, the one file
the game reads the objects' models from; `pipeline/lib/object-models.mjs`),
written once a place: `format` `world-harness/object-library`, `version` 3,
`frame` (metres, +X right, +Y up, the front toward -Z, the anchor at the
origin on the ground; an object at heading h is turned -h about +Y), and
per kind with a model its `index`, `radius_m`, `levels`, `draw_m`, `shadow`
and `variants`. A [structure](STRUCTURE_MODELS.md) has a configuration, ordered
`lods` and `colliders`. The anchor is the mapped rectangle's centre and
its front faces +Z before the turn. A tree's variant has `models`, each the file the game
reads from the release's `trees/` (`file`, `bytes`, `sha256`: the game refuses
another), its `seed`, `dbh_cm`, `height_m`, `crown_radius_m` and its
`collision`, its trunk: a cylinder of the model's trunk radius up to 0.4 of
its height or 3 m (docs/TREE_MODELS.md). The harness's own models' variants
have their `index`, `selected_by`, `form_evidence`
(`seen`, or `guess` for the bench: no photo of one at the places),
`source`, `collision` (one simple shape: a capsule, a box or a cylinder,
with its sizes and `centre_m`, its centre in the model's frame, standing on
the ground) and `solid` in the building file's solid form: `positions`
and `groups` of `colour`, `roughness`, `metallic` (null: the game's own)
and `triangles`, counter-clockwise from outside. Every footing (a pole's
base, a bench's legs, a hydrant's flange) reaches 0.3 m below the model's
ground plane, and nothing reaches below 0.35 m, so a model stands on
sloped ground without a gap under it up to a slope of about 1 in 2.8;
on steeper ground a gap can appear under the footing farthest downhill.

**Existing model maintenance.** Hand-authoring street geometry in
`object-models.mjs` is deprecated. Do not use it for new content.
[Author models in Blender](../AGENTS.md#model-in-blender).

A model can be replaced in the library without
rebuilding the tiles when its kind's footprint radius (`radius_m`) and its
`collision` stay the same: a rebuild then changes only `tiles/library.json`.
New tree kinds and models need no rebuild ([New trees in a finished
world](TREE_MODELS.md#new-trees-in-a-finished-world)). For the others, a
wider model needs `radius_m` raised and the place rebuilt (the position
checks read the radius), and its `collision` updated: the position
checks' radius and the collision shape are two separate numbers, and
neither follows the solid by itself. Each variant is checked at every build (within its kind's budget, closed and
facing outward) or the build stops naming it. Budgets: lamp 150 to 250
triangles, bench 120 to 200, hydrant 80 to 1,500 (the floor for the default
variant only: a backless bench and a concrete block need fewer). The lamp
draws the same model at T1: about 190 triangles is cheap at that range.

## The terrain surface

The terrain is a regular plan grid with spacing `terrain_grid_m`, aligned
to the origin. Grid vertex `(i, j)` sits at `east = i·g, north = j·g` and
takes the raster elevation there (bilinear between raster pixel centres),
rounded to the millimetre. Each grid cell is split into two triangles by
its diagonal from the south-west corner to the north-east corner. The
terrain surface is the resulting piecewise-linear, continuous surface, and
it is defined wherever the raster has data, also outside the clip polygon.

The raster is a float32 GeoTIFF in a geographic lon/lat model with
PixelIsArea georeferencing. A pixel is missing when it equals the file's
GDAL_NODATA value, is not finite, or lies outside −11 000…9 000 m; with the
place's `water_level_m` set, a missing pixel joined to the raster's edge
through other missing pixels (side to side) takes `survey_water_level_m`
when specified, otherwise `water_level_m`. A
point whose four surrounding pixel centres are not all present (inside the
raster and not missing) has no elevation.

### No data in the survey

Read once, before any meshing (`pipeline/lib/survey-gaps.mjs`): every
survey grid vertex the build meshes as land must have a height. Land is
the ground inside the place's land (its outline and piers, PLACE.md,
Piers) and a margin round it; without a
water level, every cell built, whole, and the margin round it (the ground
outside the outline is then meshed as terrain too). The margin follows the
grid (`surveyMarginM`): the farthest a level's simplification moves the
outline (half the coarsest level's outline tolerance, 4 m by default) plus
a survey cell's diagonal (`terrain_grid_m`·√2), the reach of a point's
interpolation, and never less than 10 m: 10 m up to a grid of about 4.2 m
at the default levels, 26.6 m at a 16 m grid. The raster is read as it is: a
water level's fill of no-data that runs off the raster's edge (above) is
no height either. Any no-data there refuses the build, naming every cell
with its count of vertices and the first spot (plan metres and lon/lat).

An outline may reach over open water where the survey ends. Inside the sea
area, water by such a hole is taken out of the land first, in squares of some
20 m, where the map's coastline says it is water and nothing else is mapped
there (`pipeline/lib/uncovered-water.mjs`): it is then sea like the rest, and
listed in `todo.json` `open_water_without_survey` with what stands in it. A
square in which the survey shows ground above the water stays land. A hole on
land, by the coast (in a square the coastline runs through, or within the margin of one)
or where the map cannot decide is refused as above.
`pipeline/check-outline.mjs` asks this of a whole place at once, before any
block is built.

With a water level, the ground outside the outline is drawn as sea (the
one definition of sea: the outline's outside, and the survey under the
water level inside it, docs/SHAPES.md). No-data there is no fault: the
survey does not cover open water. It is counted per cell in `todo.json`
`no_data_outside_outline` and said on the console. (The fetch still sizes
the terrain request by chunks, for the retired chunk build: docs/FETCH.md.)
A place's sea cells (docs/PLACE.md, `sea_area`) are read the same way,
the survey never substituted: land within the margin of a sea cell needs
the survey inside it, and the refusal then names the sea cell and says
why. A vertex with no data inside a sea cell (on its lines too) that is
not land is known sea, not unknown ground: it is not counted.

## The ground tiling

The ground's triangles, uncut cells included, are one tiling of the
place's part of each chunk, which the build checks as it makes it:

- **Each terrain grid cell is tiled exactly.** The triangles of a cell
  cover the cell's part of the place once: no gap, no overlap, and no
  T-junction (every vertex on a shared boundary is a vertex of the
  triangles on both sides, whichever owners they belong to).
- **No lift.** Every triangle lies within one terrain triangle, so in its
  plane, and its corners are on the terrain surface by construction (their
  heights are interpolated from the heights, Ground).
- **Seams match.** Neighbouring cells meet edge to edge with the same
  vertices, so neighbouring chunks do too. Chunk seams are grid lines.
- **Precedence decides what shows.** Vehicle roads cover pedestrian ways,
  which cover areas (in the order given under Areas and roads), which cover
  the terrain. Boundaries are rounded to the millimetre grid as a whole, so
  coinciding boundaries stay identical, and each lies within a millimetre
  of where its source puts it.

A build that cannot meet this stops, naming the grid cell and its layers,
and writes nothing. `pipeline/lib/ground-partition.mjs` describes how the
tiling is made and checked.

## Ground profiles

A building's ground profile (`pipeline/lib/buildings.mjs groundProfile`),
from which the build stands its box on the lowest ground of its outline
and lifts its roof where the ground would bury it (`boxOnSlope`).
`polygons` mirrors the footprint: `polygons[p][r]` is the profile of ring
`r` of polygon `p`, holes included (a courtyard wall meets the ground too).
Coordinates are world `[x, y, z]`.

- `vertex_elevations_m[i]`: the terrain surface elevation at footprint
  vertex `i`.
- `edges[i]`: samples `[x, y, z]` along the edge from vertex `i` to vertex
  `i + 1` (the last edge closes the ring), ordered along the edge. The
  first sample is vertex `i` and the last is vertex `i + 1`, with exactly
  their footprint coordinates and `vertex_elevations_m` values.
- `base_elevation_m`, `max_elevation_m`: the lowest and highest sample;
  `max − base` is the fall across the footprint.

**Sampling rule.** An edge is sampled at its two end vertices and at every
point where it crosses an edge of the terrain triangulation: the grid lines
`east = k·g` and `north = k·g` and the diagonals `east − north = k·g`, for
integer `k`. A crossing closer than 1 mm (along the edge) to the previous
kept sample or to the edge's end is dropped. Each sample's `y` is the
terrain surface elevation at its rounded `[x, z]`.

Between two consecutive samples the edge stays inside one terrain triangle,
where the terrain is a plane, so **linear interpolation between consecutive
samples reproduces the terrain under the edge exactly** (to millimetre
rounding). A family that builds from these samples meets exactly the
ground the player walks on. Families never sample terrain themselves.
Because the profile is piecewise linear, no point of the outline is lower
than `base_elevation_m`. The ground inside the footprint is not sampled;
buildings have no interiors.
