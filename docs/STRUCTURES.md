# Structures: a hero bridge as one file

A structure file holds one structure (a bridge, a viaduct) as a hero asset:
authored and generated whole, split into map squares only when tiles are
written. It replaces the build's own plain slabs on the roads it bears;
the roads' heights still come from the build's plan, never from the file.
The build fits the roadways to the map and the planned decks. It draws
their slabs, tunnel shells and authored structural members together.

A structure **bears** a way: its roadway draws the borne stations. The
deck's own word "carried" (a slab carried on along its road,
docs/DECKS.md) is not used for this.

## Where it lives

`<square>/structures/<id>/structure.json` in the world tree
(docs/WORLD.md), beside an optional `notes.md` and the script that wrote
it (its name and SHA-256 in the file's `made_by`; the build never runs it,
and refuses a folder whose script's digest is not the file's). Include the source `frame.json` and, for a structure spanning cells,
`coverage.json` as specified in [WORLD.md](WORLD.md). Other files,
subfolders and images are refused. The
folder is named by the file's `id` (lowercase letters, digits, hyphens),
one folder an id in the whole tree. `<square>` is the smallest containing grid
square holding every point of every stretch the file bears; a folder in
another square is refused, naming the right one. Read the structures intersecting the selection.

## The file

```json
{
  "format": "world-harness/structure", "version": 1, "id": "girder-crossing",
  "note": "free text",
  "written": { "model": "<model id>", "date": "2026-01-20", "description": "what it was written from" },
  "made_by": { "script": "make.mjs", "sha256": "<64 hex>" },
  "roadways": [
    { "id": "road", "ways": [ { "key": "w900101", "line_digest": "sha256:…", "s": [0, 120] } ],
      "width_m": 9.0, "u_m": 0.0, "thickness_m": 0.4, "clearance_m": 4.5, "colour": "#55565a",
      "ev": "measured: deck edges", "ev_by": { "clearance_m": "seen: posted sign" } }
  ],
  "frame": { "roadway": "road", "offset_m": 0.0, "ev": "measured: deck middle on the map line" },
  "crosses": [], "panels": {}, "parts": []
}
```

| Field | Meaning |
|---|---|
| `format`, `version` | `world-harness/structure`, 1. Any other is refused by name. |
| `id` | Its folder's name. |
| `written` | The model, the date and the description it was written from: the hero record, so it can be redone when a better model exists. |
| `made_by` | Optional: the script that wrote it and its SHA-256. |
| `roadways` | The roads it bears (Roadways). |
| `frame` | The roadway whose line is the structure's axis, and the axis's sideways offset (read by the parts' steps). |
| `crosses` | The keys of drawn deck ways that pass through its roadways' strips at another height, which it does not bear (The two-way check). |
| `panels` | Named lists of panel runs `{ s, length_m }` (read by the parts' steps). |
| `parts` | The structure's members (The parts). |

Every field is known: an unknown one is refused, naming its path.

### Roadways

| Field | Meaning |
|---|---|
| `ways` | The borne stretches, in order along the road: `{ key, line_digest }`, with an optional `"s": [from, to]`, metres along the way's line from its first node (the deck derive step's stationing). Without `s`, the whole way. |
| `width_m` | The width of the slab the structure draws. |
| `u_m` | The slab's middle's offset from its own way's drawn line, positive to the left looking along the way. |
| `thickness_m` | The slab's thickness. |
| `clearance_m` | **Required**: the headroom over the surface. It has no default. |
| `colour` | The slab's colour, `"#rrggbb"`. |

### Evidence

Every number is marked as in a building file (docs/BUILDINGS.md, Evidence
marks; `building-file.mjs markNumbers`, read the same for both): `ev`
covers an object, `ev_by` a path in it, the longest path wins; a mark is
`"<measured|seen|inferred|plain|guess>: <note>"`, the note required. A
number no mark covers, an `ev_by` path covering no number, another mark
word and a mark with no note are refused, naming the path. A borne
stretch's key, digest and range are addresses, not measures: they take no
mark.

### The parts

A structure can contain tubes, rectangular bars and round cables.
Other kinds are refused. Use bars for rectangular members including
girders, columns, truss webs and rails. Group paths sharing one section,
evidence and distance limit.

```json
{ "id": "columns", "kind": "bar", "along": "road", "way": "w900101",
  "size_m": [2, 3], "colour": "#a9a69d", "through_level": 4,
  "paths": [[[30, -3, "water"], [30, -3, -0.4]], [[30, 3, "water"], [30, 3, -0.4]]],
  "ev": "measured: pier schedule" }
```

Each point gives station in metres from the start of the named map way,
offset left of the borne roadway centre in metres, and height above the
planned road surface there in metres. The water token puts the endpoint
one metre below the water level. A path follows straight segments between
points. Sample a curve at the bends. A bar's section is width and depth
in metres, with width along the road for vertical posts. A cable uses
`"kind": "cable"` and `diameter_m` in place of `size_m`.

The build closes and checks each swept solid, clips it to the tiles, and
keeps it through the requested level (0 for close detail to 4 for the
silhouette, default 4). The default limit is 4,000,000 member triangles per
structure before clipping. For an authored hero structure, set
`"geometry_budget": "unlimited"` at the top of `structure.json` to lift
this limit for that structure alone. Omit the field for the default.
Other values are rejected. Mesh and collision checks still apply. The build
lists each group's triangle count and omitted paths outside the drawn
runs in `todo.json`. Members ship as colliding pieces. The drive checker reads slab heights
independently so that it cannot follow a beam as pavement. Check the
exported pieces against the full lane envelope and drive each level in
the game. In particular, taper a girder where a box becomes shallow near
a landing. A constant section can project through the driving surface.

## A tube

The tunnel step's first part (bridge step S5, slice 1: the closed bore;
the owner, 2026-12-09, "the bridge includes the tunnel"). A `tube` part is
a box shell round one or more levels, each level one roadway of the file
bearing one way, stacked bottom to top:

```json
{ "id": "bore", "kind": "tube", "s": [0, 170.483], "along": "upper",
  "section": { "kind": "box", "inner_width_m": 21.4, "wall_m": 0.8, "invert_m": 1.0 },
  "levels": [ { "roadway": "lower", "clear_m": 4.88 }, { "roadway": "upper", "clear_m": 9.28, "top": { "roof_m": 1.0 } } ],
  "sides": { "left": [ { "s": [0, 170.483], "is": "wall" } ], "right": [ { "s": [0, 170.483], "is": "wall" } ] },
  "ends": { "start": { "portal": { "outline": [[-13, -9], [13, -9], [13, 17], [-13, 17]], "depth": 1.0, "ev": "guess: …" } },
            "end": { "portal": { … } } },
  "colour": "#8f8b84", "inner_colour": "#6e6a64", "ev": "guess: …" }
```

- **Its frame** is `along`'s roadway: `s` is metres along that way, each
  end a station of its plan. The other levels are read across by their
  own lines (each section at the nearest point of the level's way), so a
  level may run on its own line and in either direction.
- **Its heights are the plan's.** Each level's way is a deck way the
  build plans as any (its map tunnel tag read as the tube, structures.mjs
  reason `tube`, its road class as without it): the top level by its plan
  (the guess rule between its ends, or its reading); **a level under
  another by its hand deck profile only** (DESIGN 1.8: refused, naming the
  way and `profile`, without one). A tube's way is never lifted onto the
  ground or listed under it, raises nothing over it and is raised for
  nothing (decks.mjs, build-slice.mjs `waysUnder`), covers no ground road
  crossing over it (covered.mjs: no covered stretch, no
  `road_under_structure`), but a ground road ending on its node meets it
  at a mouth as at a tunnel's (covered.mjs: the road read on its own grade
  from the mouth, the survey there being the hillside over the headwall;
  review F2, 2026-12-10), and has no
  `tunnel_mouth` or `bridge_end` spot (it draws its own faces).
- **The shell**: walls at u ±(inner_width_m / 2 + wall_m); its bottom the
  lowest level's top less its roadway's `thickness_m` less `invert_m`; its
  top the top level's top plus its `clear_m` plus `roof_m`. Inside each,
  a floor under every level (the invert under the lowest, the slab between
  two levels), the level's shoulders beside its roadway's slab, the room
  of `clear_m` over it. Drawn in the decks section with the roadways, cut
  on the T0 tiles' sides (D24), at T0 to T2 only; T3 and T4 draw the ground
  whole and no tube. Each solid is closed and outward before it is cut, or
  the build stops (solid-checks.mjs).
- **Refused, naming the file, the part and where:** a roadway's slab past
  the inner faces at any station (its `u_m` to the left along its own way,
  as its slab is drawn: against the frame's for a level whose way runs the
  other way); a level's `clear_m` under its roadway's
  `clearance_m`; the slab between two levels under `MIN_SLAB_M` (0.3 m),
  naming both levels, the station and the room; `top: "open"`, an `arch`
  section, a side not a wall (the tunnel step's second part).
- **The ground: opened at the two portals only** (the lead's rule,
  2026-12-09), and in front of them in the roads' room (A portal's room,
  below). The drawn T0 ground is sampled across the shell every
  0.25 m along it. A **portal zone** runs from a face's plane inward up the
  hill's flank to the first station where the ground across the shell's
  whole width lies over its top (found to the millimetre); where the
  ground falls again by more than 0.05 m before that, the zone ends at the
  flank's top. Ground inside the shell (over its bottom and under its top
  by more than a millimetre) anywhere between the two zones is **refused**
  by its s range ("ground inside the shell at T0"); a ground road drawn
  inside the shell is refused by its station. The **opening** is the
  shell's plan over each zone: a layer first in the ground partition at
  T0, T1 and T2 (slice.mjs), ground in the partition and its checks, then
  taken out of the tile and listed in `stats.json` per tile with its area
  (ground + water + openings = the tile's area). Its outer edge is the
  face's slab's outer surface exactly (the face's plane moved outward by
  the portal's `depth`): the ground under the slab is opened too (the
  lead, 2026-12-10: on the island the survey's headwall stood over the
  road there and stopped the car; the slab hides what is removed, and
  under each hole the face is solid to the level's floor). Ground in front
  of the slab is whole. Its inner edge stands where the ground meets the
  shell's top (found to the millimetre at T0). `OPENING_REACH_M` (2 m,
  Q16) is the reach the cases allow the coarser levels' edges; it is
  reported with each opening in todo.json (`reach_m`), not checked by the
  build.
- **A portal's room** (PHP-363, PHP-372; the owner's "Yes, CSG",
  2026-12-11; tube.mjs `portalRoom`): the roads' space in front of each
  face, taken out of the ground. A level is in it when a drawn deck
  continues it there (its own way past the face, or the decks meeting its
  end node, one after another; at a fork the one straight on, the least
  turn from the way into the node, two turning alike stopping it: the
  island's east mouth, the lower road w1212176124 followed, not the exit
  w1034687989 veering off). **One
  room for all its levels**, so no wall stands on a road: it runs from
  the face's slab's outer surface outward along the frame level's way
  and its decks (else the lowest decked level's), every 0.5 m and at its
  corners (mitred), its first row on the face's slab's outer surface,
  square across the tube's axis, the edge the opening ends on (squared on
  a deck leaving the face off the axis, it left a wedge of ground between
  the two: the island's east face, 2026-12-12); each row at least the face's hole wide (the inner
  width) and as wide as every level's drawn slab there (a deck a
  structure's roadway bears, as drawn: the roadway's rows, wider than its
  class's plan; the Bay Bridge's decks into the island's tunnel). Its floor is the
  lowest top of the levels. The drawn T0
  ground **stands in the room** where it is more than `THROUGH_GROUND_M`
  (0.05 m, the see-through's reading) over the floor anywhere across the
  row (every slab lies inside the row, its top at the floor or over it:
  one reading for all). The room ends one row after the last such row,
  once 2 m pass with none (a portal whose first 2 m hold none has no
  room), or where its line or every level's slab ends. Its plan is an
  **opening** like the portals' (one layer of the ground partition, T0 to
  T2, listed per tile), out to its walls' and its end wall's outer faces
  (the ground's cut edge stands under a wall's top, never on the floor's
  or a slab's edge), drawn with: a **wall** on
  each side, `wall_m` thick outside the room, from 0.5 m under the ground
  at it (and 1.5 m under the floor) to at least 0.1 m over it, but
  0.05 m under the top of a deck that crosses it (an exit forking off: no
  wall stands across its road; `wall_edits` lists the wall's heights before
  this); a **floor**, 1.5 m
  deep, its top 0.05 m under the floor's level (a shoulder beside the
  slab); and an **end wall** across the last row, 0.1 m over the ground
  there, under every level's slab. Each solid is checked closed with
  the tube's. **Refused, naming the end:** ground still in the room past
  `ROOM_MAX_M` (400 m: MapNG's longest approach cutting); ground standing
  more than 0.05 m over a level's slab past the end wall (its own drawn
  rows and its decks', each read across, out to the room's longest reach
  from the face): its road would run into the hill (the room is not run
  on past a dip to it; one run on so ran 163.5 m through a 21 m deep
  valley to a knoll, the review of d28980dc); a level met by no drawn deck (a ground road)
  under a room's floor; **a level's slab ending (or starting) inside the
  room**: every level's slab reaches every row and runs on past the end
  wall, so no floor step or wall stands across a road (both of the
  island's mouths measured so, PHP-363; a stacked portal where a level
  truly ends in its room has none yet, and would need its own rule);
  a room row inside the shell (in plan: square across the frame's line
  between its ends, within its half width; a point past an end is
  outside); a room of under two rows. Listed in `todo.json` under the
  part's `rooms` (its levels, the line it follows, how far out, whether it
  ends open or walled).
- **The faces**: a portal defaults to an orange stand-in. An artist can
  supply a `colour` (`#rrggbb`) with a `seen:`, `measured:` or `inferred:`
  source in the portal's `ev`. Each face has an
  `outline` in (u, height over the frame's roadway top at that end), a
  slab `depth` thick in front of the face's plane, a hole the inner width
  wide over each level's room. The build refuses a face that does not
  reach past the shell on both sides and over its top, or does not hide
  its opening's edge seen along the axis (every point of the edge inside
  the outline), naming the end.
- **Small dips in generated side walls** (owner, 2026-12-13, GH-7).
  Work outward from the portal on each side separately. At each row take
  the greatest forward slope to a sample within one opening width, using
  the first such sample on a tie. This line clears every intervening top.
  Only join a dip at least 0.5 m below both ends, with a joining grade at
  most 20% in magnitude. Keep both ends, the footprint and the footing.
  Clipping to the minimum would expose the cut ground.
  Apply the span only if every lift is **under 1 m** and no other drawn
  deck crosses the wall in plan. Otherwise retain the entire original
  span for an environment artist. A large lift can close a real opening
  between columns. Resume from the far end in either case. Raised top
  panels use the orange invented colour. The sides keep their material.
  The room's `wall_edits` in `todo.json` lists these spans when present.
  `review` is `environment_artist` for a held span and null for an
  applied one. `blocked` is true when another deck crosses the wall.
  `side` faces the portal, `out_m` gives distances from the face and
  `at` is the world position on the original top at the largest proposed
  lift (`proposed_lift_m`). Each `profile` row gives distance, original
  height and built height in metres. Mapped barriers are separate.
- **The map's walls at a face**: a face holds the map's walls as a
  piece's footprint does (docs/PIECES.md, What it replaces; the lead,
  2026-12-10, review F3). Its footprint runs across its outline's width
  from its slab's outer surface (its plane outward by its `depth`) back
  behind its plane as far as its end's opening is cut (the opening's `s`):
  a wall is cut where the ground is opened and under the slab, nowhere
  else (the lead, 2026-12-10: a real headwall ran slantwise, up to 0.3 m
  behind the face's plane, across the road). A wall's stretch inside it is
  cut out (the pieces' clip); the rest of the wall is drawn (a wing past
  the face's width, a wall in front of the slab, one over the bore past
  the opening). The
  portal lists each wall it holds in its `replaces` (map keys): a wall held
  and not listed, or listed and not held, fails the build, by name. Listed
  in `todo.json` under the part's faces (`replaces`). Found in native play
  on a real place: drawn, the map's headwall stood across the carriageway
  at the face.
- **The hand-over**: a piece's solid inside a tube's shell is refused,
  naming the piece and the solid (the tube draws its portals).
- `todo.json structures[].parts` lists each tube: its levels and their
  plans, its openings (end, s range) and faces, each with its evidence.

## Subway entrances

The build can open the ground for a short, static escalator ending at a
closed landing. It uses the same opening polygons and closed deck solids
as tube portals at T0–T2. Farther out, the terrain stays whole. No
station interior or vehicle passage is implied.

[The planner](../pipeline/steps/plan-entrances.mjs) matches one level-zero
`railway=subway_entrance` point at the start of one straight 6–18 m
`highway=steps` way marked `incline=down`, `conveying=reversible` and
levels zero and minus one. The map reader supplies projected positions,
so points must coincide exactly. Elevators, tunnel continuations and
ambiguous matches do not qualify. The full canopy footprint must clear
vehicle roads, buildings and other openings. A mapped retaining wall
around the run shortens the cut to leave room for its return. The well
has independent rails even if a later pass trims the wall.

The upper landing takes the built ground height. Terrain samples around
the opening seat the lining. The generic flight descends 42% of the
opening length, capped at 4.5 m. The estimated shape includes a 2.6 m
canopy with orange edges. See `todo.json` under `subway_entrances` for
the entrance point, way, depth, the inferred depth flag, any matched
retaining wall and the invented parts.

The entrance step runs after grading and needs no wall fit. At T0–T2
the mesher partitions a strip of pavement between the well and the
outside edge of the canopy footprint. It keeps the strip separate
through triangulation so an overlapping footway cannot carry the new
slope beyond that edge. The inner edge meets the landing height. The
outer edge keeps the surrounding elevation. Intermediate vertices
interpolate between the two. The strip then takes the pedestrian
material and shares the ground mesh used for collision and validation.
If wall placement runs, it receives the cut as a protected opening,
just as it does for a tunnel portal.

## Vehicle entrances

During building, after road grading, the structure step looks for an
OSM `amenity=parking_entrance` or a basement `entrance=service` at the
exact end of a single `highway=service` road. The road can be mapped in
either direction. A `level=-1` endpoint supplies direct evidence. For
parking without that level, the road must first stand 1.5 m above the door
between 6 m and 30 m along it (a mean slope of 25% down to 5%): sooner is a
cliff, later a street that climbs on its own. The road must be at least 8 m long and 3–9 m
wide. It may curve: the map draws a curve in short segments, so the last
segment says nothing about the ramp. The door faces the road's direction
2 m out.

The road already supplies the ramp, grade and collision. Nothing cuts,
lowers or repaves it. If the survey misses a mapped basement descent,
the door still sits on the built road and the slope remains missing.
The wall resolver has no role in placement. What is drawn there is made of
closed solids with world collision at T0–T2, clipped like a
portal. The orange strip marks the invented geometry. The build lists
the endpoint, way, sampled drop and invented parts in `todo.json` under
`vehicle_entrances`. There is no underground interior.

Where a building stands within 2 m behind the middle 3 m of the entrance, it gets a closed
roller door in a concrete frame. A ramp dug below the street ends at a wall
as high as the street behind it: the concrete over the door reaches the
highest ground known up to half the road's width and 2 m behind the door.

With no building over it, a door would stand in the middle of the paving.
Dated street photos of such ramps show a dark opening under a concrete
beam, and low concrete walls round the ramp that keep people from falling
in. So it gets a dark opening, 2.65 m high, or as low as 2.1 m where less
fits under the ground right behind it, and its beam goes on 1.05 m over that ground as
a guard. The walls beside the ramp carry the same guard. Where the survey behind the door
was [raised to the level over the garage](GRADING.md), the drawn ground climbs to it over its first
one or two metres: the garage's roof covers them, solid from the ramp's foot, to 2 m behind the door and 5 cm under that level. Where the highest ground
behind stands less than 1.3 m over the ramp's foot, not even 2.1 m and the beam
fit under a guard. Where the ground within 3 m behind its middle rises less than
1 m, the opening would stand by itself. In both cases nothing is drawn, and the entrance is listed in `todo.json` under `vehicle_entrances_left_out`, with why.

The frame occupies the last metre of the road. A building at the edge
can trim a jamb if at least 1.5 m remains on each side of the centre.
Skip shared nodes, passages, bridges and conflicts with other roads,
buildings, openings or already placed doors.

The banks beside its ramp are walled as any road's are ([A wall beside a road](#a-wall-beside-a-road)).

## The roads it bears

**The structure holds no road height, and no other measure of the road.**
A borne way is planned by the build as any deck (docs/DECKS.md, The
heights), at the way's own width (the map's `width`, else its class's,
classify.mjs `structureWidth`: a second path until PHP-141, where a
ground road takes the lane rule, docs/CHUNK_FORMAT.md, Road widths; and,
as before, the road read beyond a deck's end at its class's width too):
its derived reading or its hand deck profile, its joins, its overlaps and
their tilt, exactly as without the structure. The derive step reads it at
that width, the hidden-under and overlap rules use it, and the decks file
records it: a structure file never widens a reading strip and never makes
a decks file stale. The plan is always the whole place's, in a cut-down
build too.

**`width_m` is only how wide the structure draws.** Each roadway's slab is
the build's deck mesher (`deckMesh`) run over the way's unchanged plan
stations, along the way's own drawn line, at the roadway's width,
thickness and colour, shifted by `u_m`. Across the slab it draws the
plan's surface: a row the plan tilts (an overlap, an end at a road's
crossfall) is drawn at the plan's tilted height where the slab's edge lies,
the tilt continued straight past the plan's own edge where the slab is wider.
The structure draws the plan; it does not correct it. The drive check judges a borne stretch at the roadway's
`width_m` (docs/DRIVE-CHECK.md, Widths), as it is drawn.

**What is equal, and what is not.** On every station row the structure's
slab equals the build's plan: its line point, its heights across (the
plan's tilt read where its edges lie) and its tops, as the build's own slab
draws that row. Between two rows each slab is its own triangulation of
that plan at its own width: where the plan's tilt across changes from one
row to the next (an end's tilt fading, a stretch lifted onto the ground),
the quad between the rows is warped, and two slabs of different widths
read it differently there, by up to 29.1 mm at twice the way's width with
the steepest end tilt the build allows. Nothing between rows is claimed
equal.

**At most twice the way's width.** A roadway's `width_m` more than
`MAX_WIDTH_SHARE` (2) times its way's own width is refused, naming both
widths: beyond that the slab's surface between station rows can leave the
plan by more than the near tile level's tolerance. A wider slab needs the
mesher to keep the plan width's edge vertices (PHP-134).

**One drawing a station.** Every borne station is planned and never
drawn by the build: its roadway draws it. A borne way's entry in
`todo.json decks` keeps `status` (the plan's: `measured`, `guess`, ...)
and `structure` (the way's structure reason) as every deck's does, and
adds `structure_file` (the file's id, or the list of ids where several
files bear it) and `drawn_by`, always a list: `[[owner, [from, to]]]`
along the way, the owner `build` or `structure:<id>`. Stations of a way
outside its borne ranges are drawn by the build as before, at the way's
own width. The slab is cut where it crosses a quarter's side by the
deck rule (docs/DECKS.md, What is drawn: each stretch between stations to
the quarter holding its middle) and ships in the tiles' decks section.

**Where two slabs hand over**, at every end of a borne range: in the
middle of a way (the build and a roadway, two roadways of one file, or
two files), or at a join with another deck way (drawn by the build or by
a roadway), both draw one row on the same station, mitred as the whole
run's row there; a station within the mesher's gap of it makes no row of
either. A range's ends are matched to the plan's stations to 1 mm, and an
end within 1 mm of the way's end is that end (a node read back from the
map lies a millimetre or so off). Both slabs are capped there. The line
point and the heights along the row agree. Every hand-over where the two
widths differ is listed, whichever way is on the other side, once in
each file it touches (`todo.json structures[].handovers`: the way, s,
this roadway's width, and the other side's: `build_width_m`, or
`other_roadway` of the same file, or `other_structure`, with
`other_width_m`; `other_way` where the other side is another way),
never refused and never blended.

**A range bears at least one station's stretch.** A range shorter than
`STATION_M` (2 m) is refused by the reader, naming the file, the field and
its length; a borne stretch that owns no station's stretch of the plan
(both ends on one station) is refused at the plan.

**Outside this build.** The world is one tree, and a build covers the
place's squares only. A well-formed file, in its right square, whose ways
are not in the place is not drawn and is listed `outside_this_build:
true`; one whose ways the map lacks is listed so only when its folder is
outside the place's squares (filed in them, it is refused, naming the
keys). A file whose ways are in the map is checked for its square
wherever they lie. Which stations of a way lie in the place is the
plan's word: a borne stretch is cut at the plan's own stations outside
the place; each run of two or more stations in the place is borne, and
every other run, a middle one too, is listed under its way
(`outside_this_build`: `[[from, to], ...]`, with `outside_why`: outside
the place, or in it at one station only, too short to draw). A way whose
plan says it lies outside the place is listed whole. A file's own
form and its folder are checked wherever it lies: a malformed file
anywhere in the tree is refused.

`todo.json structures` lists each file: its id, folder, square, its
roadways with the ways and ranges they bear and each way's plan status,
its `crosses` and its hand-overs.

## The two-way check

A roadway's strip is its slab widened by `STRIP_M` (1 m) on each side,
along its borne range. Heights are compared on the plans, never on the
drawn tops: the roadway's planned height there (read between its rows), a
deck way's planned station heights, a ground road's drawn ground. Every
drawn road way (a deck way or a ground road) with a station inside a
strip, that station not borne by the same file (a file's own roadways are
its design; a station another file bears is judged as one the build
draws):

- within `SAME_ROAD_M` (2 m) of the roadway's height there: the same road,
  refused, naming it, and both files where another file bears it
  (nothing is drawn twice);
- a **deck way** at another height (drawn by the build or borne by
  another file): must be listed in `crosses`;
- a **ground road** at another height (a street under the approach): neither
  borne nor listed.

A way meeting a borne stretch's end at a node is a join: its stations
within `END_BLEND_M` (10 m) of that node are the join's, not judged. A
`crosses` key that is no deck way in a strip at another height is refused.

## What refuses

The build stops before anything is drawn, naming the file, the roadway
and the way, and where:

- the file's own form: an unknown field, another format or version, a
  number with no mark, an `ev_by` path covering none, a mark word not in
  the list or with no note, a roadway with no `clearance_m`, any part (The
  parts); a folder in the wrong square, twice, or holding a stray file;
- a way the map lacks; a way whose line is not the one the file was made
  on (its `line_digest`, the decks files' `lineDigest`);
- a range outside the way, shorter than `STATION_M`, or whose end is not
  a station of the way's plan (every `STATION_M`, its ends, the nodes it
  shares with another deck way, its corners of 45° or more, where a way
  runs under it, and its hand profile's stations); a stretch owning no station;
- stretches of one roadway not meeting end to end at shared nodes, in
  order (each stretch runs along its way's own direction);
- a third road way at a node inside a borne road (a fork; a branch at a
  stretch's end is the build's ordinary join, and a range may stop before
  a fork);
- a stretch borne twice, by two roadways or two files;
- a borne way that is not a deck way the build draws (a ground road, a
  class drawn as nothing); a landmark decision on a borne way; a roadway
  more than twice its way's own width;
- a borne way with no plan heights in the place (not drawn: hidden and
  not measured, say), or a range with a stretch of no heights there: a
  hand deck profile gives them (docs/DECKS.md, A hand deck profile);
- a borne way's map line off its roadway's slab middle by more than half
  `width_m` less `LINE_MARGIN_M` (0.5 m) at any row: the drive check reads
  the road under the map line;
- the two-way check's refusals.

## Not done

The parts and everything they bring (the frame's axis, panels, the near
and far forms, members' owners and reach, clearance envelopes, budgets);
borne ground roads and tunnel ways; forks and branches inside a borne
road; a stretch running against its way's direction; the drive check
reading a structure's clearance (`clearance_m` is read and listed only).

## Stairs

Each open flight the map draws on the ground (`highway=steps`) is built as
one closed solid (`pipeline/lib/stairs.mjs`). The map gives its line, its
width where tagged and its surface; the ground at its ends and along it
gives the heights. The risers are even, about 0.18 m, and each tread starts
where the ground reaches the one below, so level ground along a flight
becomes a landing. Where the survey shows a bank too steep for that, but the
flight climbs no more than 0.7 m a metre from end to end, its treads are
even (`evenly`) and it is dug into the bank. Where that bank runs on past an
end, the whole flight is carried straight on over it, up to 2.5 m
(`carried_on_m`), but not onto another flight or a mapped wall. The bank can
stand metres over such a flight's treads; its side walls are as high. A
flight with no `width` tag is 2 m wide. Where that finds no place beside a
building, its line moves to the middle of the room the buildings leave, and
the flight is as wide as that room at its tightest, down to about 0.9 m
(`width_m`). It makes room in the same way for a mapped wall that runs
beside its line, inside those 2 m; where too little is left, it keeps its
width. A wall that meets its line is opened for it instead. The flight
covers the ground. Where a hillside beside it stands more than 0.15 m over a
tread, the flight is dug in (`dug_in`): the ground is opened along it, and a
low wall at each side, inside its width, holds the bank. Where two dug
flights meet, their cuts join: a wall passes under the other's treads and
holds the bank everywhere else. A path that joins a dug flight midway from
uphill steps down over its wall. A flight that turns by more than 60° with
no room for its treads to fan is split there: each leg is a flight (`leg`),
and they meet on the ground at the corner. A leg within half the width is
left out and listed. Where a leg cannot be built, the line stays whole. A
bend too tight for walls leaves the flight as it was (`not_dug_in`). Which
way is up is the ground's, not the map's `incline`. A flight that ends on a
node of a deck drawn more than 0.5 m over the ground climbs to it in even
treads, solid down to the ground (`to_deck`). So does one that ends on a
building's roof where a way the map raises runs on it, where that is no
steeper than stairs. It meets the roof at the outside of the wall, so a
flight inside the outline is left out. A flight between two such levels
hangs between them as a slab (`hung`). The `bridge` or `layer` tag of a
flight up to one is no reason to leave it out, unless its other end is at a
raised way that is not drawn. Of stairs mapped as several ways only the one
that meets the deck does; the others stay on the ground. A flight mapped on
to a road's centre line or a building's door ends at the edge.

`todo.json` lists every flight built (`stairs`) and every one left out, with
why (`stairs_left_out`): indoors, in a tunnel, on a bridge or another
layer (but for one up to a raised level that is drawn),
an escalator, ground climbing under 0.3 m, up to a way the map raises that is
not drawn over the ground where it would climb no more than a ramp (1 in 12), too steep for stairs or falling
more than 1 m again (a flight over a crest), bends too close together for
its width, or a building, road, water,
piece or opening in its way, by name. The treads are inferred:
`step_count` is only checked against
the height built (`stairs_too_low`, docs/GRADING.md), and handrails are not drawn.

## A rail ramp

Where the map shows a railway in a cutting (`cutting`) joined to one in a
tunnel (`tunnel`), the survey holds the ramp down to the tunnel but nothing
closes its low end. The build puts a tunnel mouth there
(`pipeline/steps/plan-rail-ramps.mjs`): a concrete frame from side to side of
the trench, a dark closed face, and a cover at the street's level over the
ground behind it. It stands where the ramp's floor gets too steep for a track,
within 45 m of the mapped joint, and only where the ramp is at least 2.5 m deep.
Tracks that share a trench share its mouth, unless their halves of it close at
different places. A mouth that would stand in a building, on a
road or in another opening is not built. `todo.json` `rail_ramps` lists both
the mouths and the joints without one, with why. Each joint without one is
also a `tunnel_mouth` spot that fails the build until it is decided. The cutting's sides get the
walls of the next section. Tracks are not drawn, and there is no tunnel inside.

## A road tunnel's front

A mapped road tunnel is not drawn. Where a road on the ground goes into one,
the build closes its end with a concrete front with a dark face for each road
(`pipeline/steps/plan-road-mouths.mjs`). Tunnels side by side share a front, and
a path beside a road gets its own opening where there is room. The front stands
where a building, or ground 2.5 m above the road, starts to cover the road,
within 12 m of the mapped end. A building open beneath covers nothing.
`todo.json` `road_tunnels` lists the fronts and the ends without one, with why.
A road's end without a front fails the build at its `tunnel_mouth` spot, unless
a hand-made piece stands there. There is no tunnel inside, and no way through.
A tunnel for paths alone gets no front: it is built open (below) or only listed.

## A foot underpass

A mapped foot tunnel of 5 to 40 m, straight, with a path or stairs in the open
at both ends, is built to be walked through where the ground shows a bank over it
(`pipeline/steps/plan-foot-underpasses.mjs`). Each end stands at the foot of the
bank, at most 6 m past the mapped one. The floor runs straight between the ground
there, at most 1 in 12. The way through is as wide as its path, 3 m at least, and 2.4 m high. That
section, the walls and the portals are invented, and marked at both ends. The ground
over it, and a road on it, stay as they are: it must lie over the roof all
the way, and is opened only from each end to where it does, 6 m at most.

`todo.json` `foot_underpasses` lists those built, and those left as a gap with why:
a bank too low or too gentle, a bend, a junction inside, or a road, building or water at an end.
Everything it reads lies within 56 m, so two blocks decide alike.

## A wall beside a road

A graded road joins the survey in one sheet of ground, so a drop that a real
wall holds, but the map does not show, comes out as a bank of earth steeper
than earth can stand. A graded build puts a plain concrete wall there
(`pipeline/lib/bank-walls.mjs`), beside vehicle roads on the ground and railways in a cutting.

It starts where the ground within 4 m of the road's edge (8 m of a railway's) rises or falls at least 1 m,
with some metre of it at 45° or steeper, and goes on while the bank keeps
half of both. Runs under 4 m are left alone, but for one at a garage door (below).
Steep is not enough: planted soil and rock stand steeper than 45° too. A wall
is a step, so at least 0.38 of the survey's drop must lie in its steepest metre
(the drop from 2 m before that metre to 2 m past it, the middle value over the run within 100 m each way). It is read from the survey at its own
resolution: a 1 m grid smears a wall into a slope. The limit was set on 24
places with dated street photos and then tried on 24 others, labelled before
their numbers were read. A third of each could not be judged. Of the rest it
kept 7 of 8 walls and refused 5 of 8 others in the first set, and 8 of 8 and 6 of 8
in the second. What it still walls wrongly: overgrown banks, and steps that
are something else (a pier's edge, a plaza).
Ways of one width that meet end to end, with no other road there, are walled as one road, each with its own
length of the wall. Where two walls want the same place, the one that holds
the higher bank there, by more than 0.5 m, has it, and of two alike the one of the way with the lower number. The wall follows the road's
edge round bends, stands at the foot of the bank and covers the slope as far as it is steeper than 45°, with
its top at the bank's crest, or level with the road where the ground falls
away. The top is a narrow coping on the open side, with ground behind it. It stops at
another ground road, the other leg of a sharp turn, a building, water, a
piece, a tunnel opening, a subway or garage entrance, a flight of steps or a
railway on the ground. A mapped wall takes its place, also just inside the road's edge,
since a mapped width is a guess. A fence is not in its way.
A bank that rises within 8 m of an underground garage's door, beside the
door's own road, needs no such step, up to 30 m along the ramp: a ramp is cut between walls, and a
survey blurs a cut that narrow into a slope. A wall that starts within 3 m of the door may be as short as 2 m.
Where its bank gives out, a wall into a rising bank runs out too: 45° in from its full depth to its coping,
and as low as what of the bank it still covers. Against a garage's door, another wall or an obstacle it keeps its depth.
Within 30 m of the door a sidewalk, a lane or a path on top of the bank does not stop the wall, nor does a
building that stands on top of the bank behind its face. The wall ends just under what it holds up. A bank under 1 m,
or one that rises less than 45° anywhere, gets none beside a ramp either.
Beside a ramp to an entrance with no building over it, the wall's coping goes on 1.05 m over the ground as a guard,
but not under a deck or within 1 m of a building behind it.
Nor does one where the road passes under a bridge deck with at least 3 m
between the road and the deck's top, or within 20 m along the road from there: a survey from the
air cannot see the ground under a deck, so its slope there is a guess, and a
deck's end is held by concrete. There the bank is looked for within 12 m of the road's
edge, unless one at the edge itself holds and level ground parts it from the next. A sidewalk
(`footway=sidewalk`) that runs beside the road at the foot of the bank does not stop
the wall: it stands at the foot of the bank, also where that lies within the
sidewalk's mapped width, which is a guess. Nor does a road or path on top of the
bank stop it: the wall holds that up, and ends just under it. Under the deck
it ends inside the slab. The same goes for a railway in a cutting.

The wall is inferred: the survey shows the drop, not what holds it. Each is
listed in `todo.json` (`bank_walls`: its way, the side of it, where, its
length, height and depth, and as `guard_m` how much of it carries a guard). Neither the road nor the ground is changed.
Where the survey's laser hit level ground on both sides of the drop, the wall is
[one the map lacks](MAPPED_WALLS.md#a-wall-the-map-lacks) instead, which takes the place of one here as a mapped wall does.
