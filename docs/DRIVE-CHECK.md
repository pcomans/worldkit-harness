# The drive check: can you drive it?

`node pipeline/check-decks.mjs <place.json> <build dir> [--json=<file>]
[--network] [--roads]` judges every mapped bridge of a build the way a driver would
meet it. It reads the build's tiles back from their bytes
(the world tree's T0 tiles, `pipeline/lib/glb-read.mjs`): the decks' slabs and the ground with its
road ribbons, the surfaces the game collides with. The build runs it too
(`todo.json` `drive_check`, one console line and a line per failing or
undrawn bridge), and the finder lists each failure as a measured fault
(`deck_drive`, docs/SUSPECTS.md).

Code: `pipeline/lib/drive-check.mjs` (one route), `drive-routes.mjs`
(bridges, their routes, reading a build), `drive-run.mjs` (the command and
the build), `road-limits.mjs` (the limits and their sources).

**How independent it is.** Its evidence is the drawn surfaces, read from
the tiles' bytes, never the deck planner's heights or lists. From the map
it takes each way's line and class, and from the build's deck list only
which ways the build says it draws as decks (so their missing stretches
are holes) and its reason for each it does not. Its limits of
independence: it shares with the planner the map's reading (`classify.mjs`:
classes and widths) and the limits (`road-limits.mjs`: the planner aims at
what the check judges); its tile reader is production code
(`pipeline/lib/glb-read.mjs`); the tests read the tiles through
`tests/reader.mjs` on the same reader. It does **not** compare a deck's height with the survey: a bridge
drawn consistently too high, its roads with it, passes. That comparison is
the planner's own evidence (and the finder's `deck_off_measured`), and
repeating it here would judge the planning by itself; the check asks only
whether what is drawn can be driven. Nor does it judge a slab's crossfall.

## Routes

Every mapped structure way in the place (not a tunnel) is accounted for:

- a **deck**: a deck's top drawn under at least half its line, or a way
  the build says it draws as a deck (its missing stretches are holes). A
  deck whose hidden run is not drawn (docs/DECKS.md, A way hidden under a
  deck) is driven from its first drawn end to its last only: the run not
  drawn is no hole, and the drawn end there is an end;
- **not drawn**, with the build's reason (`highway=construction`, another
  value drawn as nothing by rule or with no class at all, docs/CHUNK_FORMAT.md
  Road types; outside the place, one station, drawn as a road on the
  ground): listed;
- **not drawn** without a reason, or a deck drawn under less than half its
  line the build does not claim: a failure (`not_drawn`).

The summary counts them: "N bridges mapped: X pass, Y fail, Z not drawn".
A bridge is a chain of deck ways joined end to end where only they meet
and no road does. A route is the chain plus, at each end, every road or
deck way through the end's node that heads on within 60° of it: a deck
for 40 m (`APPROACH_M`); a road on through way splits (a node it shares
with one other road way only, both ending there, within 60°) for up to
150 m (`ROUTE_REACH_M`), judged only to 40 m past where the traveller is
last on a deck, so a deck the build carries on along the road beyond the
map's bridge (docs/DECKS.md, Where a deck meets its road) is judged with
40 m of road after it, and a route with no such deck judges 40 m of road
as before (now also across a way split within those 40 m).
When the route begins on stacked surfaces without an approach, trace
each starting height forward. Assign each new top to the nearest previous
level and keep its closest continuation. A short portal roof drops out
when no top continues it. A jump on one road stays visible even if the
other road is smooth. If multiple distinct levels persist, check the
highest and flag `ambiguous_level` for independent checks in play.
A traveller follows the drawn surface every 0.25 m: on a deck way's
stretch the deck top nearest where its own grade over the last metre takes
it (where two slabs lie on each other within 0.1 m, the one it is on,
else the one under more of its line over the next 20 m, then the one
centred on it: a ramp branching off a viaduct stays on the ramp, the
viaduct on the viaduct). On a road's stretch, the slab it leaves the
bridge on while a slab top runs on under it within a step of where its
grade takes it (a step being the class's grade on a deck, `deck_grade`,
over 0.25 m and 0.05 m: what is followed is a slab, so a busway's 10 %
and not its road's 7 %),
above the ground; else the ground, for the rest of that road. Leaving the
bridge is read outward at both ends: forward past its last deck stretch,
and backward from its first (the slab chosen there is the deck stretch's
own choice, as at a route's start). It never steps onto a slab from the
ground along a road (an overpass or a crossing slab ahead is not
followed). It takes from the build no length of a carried deck: only the
drawn surfaces. Only the part in
the place, and in the grid cells the build built (`world.json`
`grid_cells`; a cut-down `--cells` build), is judged: a route is cut at their
edge, and the plan is not read where the slab's width reaches past it.

## Criteria

| | Criterion | Fails when |
|---|---|---|
| 1 | grade | the drawn grade over a measuring chord passes the class's maximum. On a deck (a deck way's stretch, or a slab followed along a road): a fault. On a road on the ground, where the survey's ground is as steep: a flag naming the survey's grade (steep streets exist); steeper than the survey: a fault |
| 2 | smoothness | the change of grade between the chord behind and the chord ahead, per metre, passes the class's limit (a road's: 1 / (100 K), K its minimum crest K) |
| 3 | steps | the surface jumps more than 0.05 m beyond its grade's rise between two samples and stays a jump at a 0.02 m step (a vertical face, not a steep slope); a deck stretch with no deck drawn (a hole); the slab's middle, read across the line every 0.5 m, jumps more than 0.3 m sideways (two slabs offset at a joint or a tile's cut); or, where the traveller steps between a slab and the ground, the slab's top and the road beyond, read across the line 0.25 m inside its edges and halfway, stand apart by as much (a slab level across against a road tilted across; where the road's ground there is tilted past its class's crossfall, said so: the ground is at fault, not the deck) |
| 4 | dangling | a route ends on a deck with nothing drivable beyond it (no road or deck heading on, not the place's edge, not a tunnel's mouth), at whatever height: standing over the ground, or ending against it; or its road read ends with the traveller still on a slab followed along it |
| 5 | plan | the drawn deck's centre line (read across the slab every metre, each edge found exactly to 2 mm: `EDGE_FIND_M`) turns faster than 1 / (minimum radius) between two 5 m chords; its drawn width more than 25 % off the class's width, or where a structure file's roadway bears the way, off that roadway's `width_m` (Widths, below) |
| 6 | ground | the drawn ground stands more than 0.05 m over the deck's top |
| 7 | clearance | where a mapped road crosses under a deck (a deck way's stretch, or a slab followed along a road), the slab's underside (or anything drawn lower over it there, a building's box included: `clearanceOver`, the one reading of what is over a road, which the passages' headroom uses too) stands less than the road class's clearance over what is drawn nearest below: the road, or another deck between (named as such); and anywhere another deck's slab lies under this one, less than that deck's class's clearance (its class from the map) below the underside, away from a joint with a deck beyond |
| 8 | comfort | reported: the peak vertical acceleration at the class's design speed, v² times the change of grade per metre; the AASHTO comfort value is 0.3 m/s² |
| 9 | through | another deck's slab stands within this one's thickness (more than 0.05 m off its top: two slabs through each other), away from a joint with a deck beyond; ranked by that offset; the failure names the other slab's way (the drawn deck ways whose line passes within their half width of the point, from the map; all of them where several do, or says that none does and names the ground roads there, along which a deck may be carried on) |
| 10 | crossfall | the slab's own top tilted across more than the class's crossfall, read every 0.5 m at the line and 0.25 m inside its edges along the slab's own rows (each top triangle's edge most nearly square to the line, within 25° of square: its row, not the quad's diagonal, whose rise along a graded slab would cancel part of the crossfall; a row level across reads 0 however it is turned at a joint, where reading straight across the line would read the rise between turned rows, a false 19 % at one joint of the first test place), near joints too |
| – | not_drawn | a mapped structure way with no deck drawn (or under half its line) and no reason from the build |

The measuring chord is half of 3 K, at least 5 m: the length a crest curve
of that class needs for a 3 % change of grade. A drawn surface's
millimetre seams are not holes. Plan and width are not read within a slab's
width of its ends, where two slabs lie on each other, or across a slab
cut into the next tile's piece. Each criterion is reported once per route
at its worst place, with its value, its limit, where (metres along the
route, world position, T2 cell) and a size in metres for ranking.

## Limits

These are **US car-design limits**, taken at the lowest design speed of
each class in rolling terrain; other countries' tables differ, and a place
overrides any class with a reason (below). By map class, from
`pipeline/lib/road-limits.mjs`, checked 2026-11-17:

| Class | Design speed (provisional) | Max grade | Source |
|---|---|---|---|
| motorway, trunk | 50, 45 mph | 5 % | TxDOT RDM Table 4-11, freeway, rolling (see below) |
| motorway_link, trunk_link | 30 mph | 7 % | TxDOT RDM 15.7.3, Table 15-2: ramps at 25–30 mph (verified) |
| busway | 25 mph | 7 % on the ground, 10 % on a deck | **provisional, inferred**: no source gives a busway's limits. On the ground it is judged as the link road it is drawn as (Table 15-2's 7 %). On a deck (its bridges and ramps: the stretches read on a slab, and the deck planner's profile) the allowance of TxDOT RDM 22.3.2 (Profiles, transit; checked 2026-11-19), which reads in full "For diesel powered vehicles short upgrades of up to 6% are acceptable and short ramps may be up to 10%." It names no busway and gives no length for "short", so the 10 % is applied to the whole deck. |
| primary | 40 mph | 9 % | Table 4-11, arterial, rolling (see below) |
| secondary, tertiary (and links) | 25–35 mph | 12 % | Table 4-11, collector, rolling (see below) |
| residential, unclassified, road (unknown type), service, living_street | 15–25 mph | 15 % | Table 4-11 notes: up to 15 % in very constrained conditions (verified) |
| paths (footway, cycleway, path, pedestrian, bridleway, track) | – | 8.3 % (1:12) | **provisional, not a road standard**: an accessible ramp run's maximum (2010 ADA Standards 405.2, verified as that rule) |
| steps | – | none | **provisional**: judged for steps, holes and their ends only |

**Table 4-11, verified only in part.** The published page, as read on
2026-11-17, gives in its rows, in order, freeway rolling 5 5 4 4 4 4 4,
arterial rolling 9 8 8 7 7 6 6, collector rolling 12 12 12 11 10 10 9 8 8
7, and its columns are 15 to 80 mph; the page as read does not show which
column each row starts in. Each class's first (largest) value is taken
here, the one for its lowest design speed. A second summary (a county's
appendix) gives 10 % for urban collectors in rolling terrain at 30 mph:
the collector value may be too lenient. Treat these three as unverified.

- **Change of grade (roads)**: minimum crest K by design speed, TxDOT RDM
  4.8, Table 4-12 (AASHTO's stopping-sight-distance control): 15 mph
  3 ft/%, 20 mph 7, 25 mph 12, 30 mph 19, 35 mph 29, 40 mph 44, 45 mph 61,
  50 mph 84. **Paths are not judged by a car's sight-distance curve**:
  their change of grade is 2 % a metre, their radius 3 m and their comfort
  speed 15 km/h, all provisional, not from a standard.
- **Turn**: minimum radius at 6 % superelevation, TxDOT RDM 4.7, Table
  4-6: 15 mph 39 ft, 20 mph 81, 25 mph 144, 30 mph 231, 35 mph 340,
  40 mph 485, 45 mph 643, 50 mph 833.
- **Comfort**: AASHTO, 1994 edition, sag curves: comfortable while the
  vertical acceleration stays within 0.3 m/s².
- **Clearance**: AASHTO, 16 ft (4.9 m) over freeways and arterials, 14 ft
  (4.3 m) over other highways (as reproduced in FDOT Roadway Design
  Bulletin RDB10-10). Over a path 2.4 m (provisional).
- **Crossfall**: 6 % for every road class, the maximum superelevation the
  turn table above (TxDOT RDM 4.7, Table 4-6) is designed for: its design
  basis, not an upper bound of practice (tables for 8 % exist, and rural
  highways may be designed steeper: a place overrides). A path's 1:48 (2.08 %), the 2010 ADA
  Standards 403.3 cross slope of a walking surface (verified 2026-11-18);
  steps none.

Sources: [TxDOT 4.8.1 Grades](https://www.txdot.gov/manuals/des/rdw/chapter-4--basic-design-criteria/4-8-vertical-alignment/4-8-1-grades.html),
[TxDOT 15.7.3 Ramp Geometrics](https://www.txdot.gov/manuals/des/rdw/chapter-15-grade-separations-and-interchanges-/15-7-ramps---direct-connectors-/15-7-3-ramp-geometrics.html),
[TxDOT 4.8 Vertical Alignment](https://www.txdot.gov/manuals/des/rdw/chapter-4--basic-design-criteria/4-8-vertical-alignment.html),
[TxDOT 22.3.2 Profiles (transit)](https://www.txdot.gov/manuals/des/rdw/chapter-22-transit/22-3-roadway-design/22-3-2-profiles.html),
[TxDOT 4.7 Horizontal Alignment](https://www.txdot.gov/manuals/des/rdw/chapter-4--basic-design-criteria/4-7-horizontal-alignment.html),
[AASHTO 1994 sag curves, quoted](https://www.webpages.uidaho.edu/niatt_labmanual/Chapters/geometricdesign/professionalpractice/SagVerticalCurves.htm),
[FDOT RDB10-10](https://www.fdot.gov/docs/default-source/content-docs/roadway/bulletin/RDB10-10.pdf),
[2010 ADA Standards 405.2](https://www.access-board.gov/ada/guides/chapter-4-ramps-and-curb-ramps/),
[2010 ADA Standards 403.3](https://www.access-board.gov/ada/guides/chapter-4-accessible-routes/).
The tables are one agency's printing of the AASHTO policy, read in US
units and converted. **Provisional** (not checked against a published
standard): the design speed given each map class, the path and steps
limits, the tolerances (step 0.05 m, sideways 0.3 m, ground 0.05 m, the
0.5 m wording threshold for a dead end, width 25 %, through 0.05 m), the
60° continuation and the 5 m plan chord.

A place may change a class's grade, its grade on a deck (`deck_grade`; a
class without its own is its grade), design speed or crossfall, with a
reason (steep cities exist): `"road_limits": { "residential": { "grade":
0.25, "reason": "…" } }` in the place file.

## Passages

Each street-level building passage the build draws through an opening
(docs/SHAPES.md, Ways through buildings), of a vehicle class, is a route
of its own (`drive-routes.mjs` `passageRoutes`, `checkPassages`): the
passage way, and the drawn ground roads through each end heading on within
60° of it, for 40 m each way (`PASSAGE_APPROACH_M`). It is judged by the
criteria above over the drawn ground (steps at its portals and anywhere
along it, the covered stretch's grade and smoothness, a ground road's
grade a flag where the survey is as steep), and by two of its own:

| | Criterion | Fails when |
|---|---|---|
| 11 | headroom | along the passage way, every 0.5 m, the lowest thing drawn over the road (`clearanceOver`, the same reading criterion 7 uses: the base of a box, the opening's ceiling or a raised building, docs/SHAPES.md; or a deck's slab) stands less than the way's `maxheight` tag, else its class's clearance (Limits), over the drawn road; where a box or a slab stands through the road (its top more than 0.05 m over it: no opening drawn there, or a deck drawn across it), the road runs into it: no headroom at all |
| 12 | portal | an end of the passage way on or outside its building's outline (within 0.5 m of it) has no drawn ground road running on beyond it: the passage does not meet the street there; or a street running on beyond it has, within 40 m, less than its own class's clearance under what is drawn over it, read as in 11 (a deck's slab standing across it: the passage does not reach the street) |

The buildings are read from the level-0 tiles as drawn (`readBuildSurfaces`
`buildingsAt`), never from the build's plan of the openings. Listed in
`todo.json` `drive_check` `passages` (each with its verdict, criteria,
failures, least headroom and what it needs) and counted in its summary
(`summary.passages`); like the bridges', it does not fail the build.

## See-through

Criterion 6 reads the ground over a deck's top along a route's line. The
see-through list (`see_through`, drive-check.mjs `groundOverSlabs`) reads
it over every slab's top the check reads, not only along a line: on a world
grid every 0.5 m (`SEE_THROUGH_SAMPLE_M`), a point where the drawn ground
stands more than 0.05 m over a slab's top with nothing drawn facing down
between (a slab's underside: a roof) is a see-through point. The ground's
underside is not drawn, so standing on that top the world beyond shows
through the hill (the owner's review of the island tunnel, 2026-12-10: the
lower roadway's slab drawn through the shell's wall). Each spot is one
slab's points joined across the grid: where the ground stands highest
over it, the top there, by how much, its area, its cell, and its class
from the build's tubes (tube.mjs `seeThroughClasses`), so a new spot shows
among the standing ones: `roof`, a tube's roof under the hill (inside its
shell at its top: the tiles do not tell a road's slab from a shell's roof;
whether roofs are listed at all is the owner's question, PHP-371);
`approach`, past a tube's ends within its half width of a level's way or a
way meeting one at an end; `other`, anything else (beside a shell along its
length included). The standalone command reads no tube plan: its spots are
not classed, and its line says so.

**The ground in a drawn road's room fails the build** (the harness plan,
item 2b, 2026-12-11): every spot outside a tube's shell (`approach` or
`other`) is named by the drawn deck whose line lies nearest (within 30 m;
past that it is named as having none), its spots joined, one reason a
road: `ground in a drawn road's room: <way>: the drawn ground stands up to
<m> over its slab's top ...` (tube.mjs `groundInRoadRoom`; todo.json
`ground_in_road_room`). A `roof` spot is the shell's own and does not fail,
and neither does ground under 0.5 m over the slab (tube.mjs
`ROOM_MIN_OVER_M`: invisible specks, dropped, not listed).
The rest of the check is listed, not failing the build.

## Failing the build?

The build lists the check's result and does not fail on it; the
standalone command exits 1 when a bridge fails. Recommended to keep it so
for now: the build already fails on six ground spots, and of the first
place's bridges most fail (below), largely on what only better deck
heights and connections can fix (docs/DECKS.md). Failing the build on it
now would only add reasons to an already failing build. Once the bridges
pass, failing the build on a new failure keeps them passing.

## Every road

`--roads` follows every road a car may use, from where the car starts, and
writes `drive-roads.json` next to the result (`pipeline/lib/road-flood.mjs`).
It reads what the player's car collides with from the tiles, and asks at each
half metre along and across a road, at every height there is ground, whether
the car fits: what stands on part of a road is driven round, what leaves no way
past is a **stop**, and the command exits 1. Each road is also followed by
itself, and at a junction the car must get from each road to every other
without going further out than the junction, so a wall is named though both
its sides are reached another way.

- **ends**: a stop within 10 m of where the road ends anyway: a driveway at
  its garage.
- **edges**: the only way on goes over an upright edge of 4 to 15 cm.
- **tilts**: a road leaning more than 15 % to one side.
- **not reached**: roads the car cannot come to from its start. Those that
  leave what was built may be reached from there.
- **not judged**: roads in a tunnel. Whether a tunnel is open, and what is in
  it, needs a look in the game.

It does not see a crack shorter than half a metre along the road, a step under
0.3 m without a face, or a fault on a deck much narrower than its mapped road
with open ground beside it. Where a wall leaves only the last few metres of a
road past it, beside a junction, it may name none. The heights it takes for a wall and an edge are the
check's own, not measured with the player's physics.

## The network (a report only)

`--network` judges every drawn road on the ground with the general
criteria (grade against the survey, smoothness, steps; plan is read on
decks only) and writes `drive-network.json` next to the result: counts per
criterion and the ten worst. It is not wired into the build or the
finder.

## On the first test place

Judged by this check (2026-11-17, branch `phase2t/deck-ends`): main's
build with its decks files and without them, and this branch's (where a
deck meets its road, docs/DECKS.md) with the decks files derived again
(method 2), with the old files (method 1) and without them (map only):

| | Main, map only | This branch, map only | Main | This branch, method 1 | This branch, method 2 |
|---|---|---|---|---|---|
| bridges mapped | 22 | 22 | 22 | 22 | 22 |
| pass | 2 | 2 | 4 | 4 | 4 |
| fail | 12 | 12 | 10 | 10 | 10 |
| not drawn (the build's reason) | 8 | 8 | 8 | 8 | 8 |
| grade | 2 | 2 | 4 | 4 | 4 |
| smoothness | 5 | 5 | 6 | 6 | 6 |
| plan | 5 | 6 | 5 | 6 | 6 |
| through | 5 | 5 | 3 | 3 | 3 |
| steps | 8 | 2 | 7 | 1 | 1 |
| dangling | 1 | 1 | 1 | 1 | 1 |
| ground | 8 | 8 | 1 | 1 | 1 |
| clearance | 4 | 3 | 0 | 0 | 0 |

**The plan's edges found to 2 mm, exactly** (2026-11-24). The slab's
edges across the line were found by stepping out 0.1 m, so its centre was
read to ±0.05 m; over the 5 m chords that is up to about 1° of turn. Where
a slab runs along the route's line that never shows, but where it leaves
the line (a slab drawn round a curve that the map's coarser line cuts), a
true arc of 300 m read as 125 m (a motorway's least is 254 m). The edge is
now stepped out the same way and found within the last step by halving
it, to `EDGE_FIND_M` (2 mm), and both read the slab's triangles exactly:
the seam allowance every other reading uses (a few millimetres past a
triangle's edge, measured in the triangle's own coordinates) reaches
centimetres past the far corner of the long thin triangles across a slab,
and read that way the centre wandered by 1.7 cm, a true 300 m arc reading
as 176 to 200 m. Read exactly, on the test place's cases: a true arc of
300 or 260 m passes whether the route follows the slab's own line or the
map's 20 m chords; 230 and 150 m fail; kinks of 2, 5 and 10° at one vertex
read 143, 63 and 32 m and fail. The 5 m chords and the limits are
unchanged.

A first version read the slab across the line (sideways, through, the
clearance to a deck beneath, plan and width) only at samples whose
distance along the route was a multiple of 0.5 m (1 m for plan). The
samples lie 0.25 m apart from the route's start, each stretch's last one
at its end, so after an approach of odd length none fell on that grid and
those criteria were never read on the route. They are now read every
second (fourth) sample. What that hid: on main, a ramp whose drawn centre
turns at a radius of 22 m (at least 70 m for its class), a viaduct at
194 m (at least 254 m) and two slabs 0.23 m through each other, on a
bridge that passed (5 pass and 9 fail became 4 and 10); on main's map-only
build also three more slabs through each other (0.21, 0.94 and 0.95 m)
and a deck 1.35 m over another (4.88 m needed).

The slab's end is now read across the line too, where the traveller steps
between a slab and the road: on main, seven bridges' ends stand 0.08 to
0.30 m over the road at one edge (a slab level across against a road
tilted across). This branch tilts every deck end it joins to its road, or
carries on along it, to the road's crossfall there: those are gone; what
is left is the short ramp's start, where the road is not straight across
(0.39 m under at one edge; listed in its joins past `END_FACE_M`).

The short ramp: with decks files its 5.06 m step is gone (carried on along
its road, measured or by the transition). It still fails grade (its road
on the ground at its other end, 12.2 % against 12 %, as on main),
smoothness (a corner where its own road meets it) and steps at its start's
edge (above), and now plan: the carried slab follows its road's polyline,
which turns at a vertex at a radius of 39.7 m (at least 43.9 m for its
class). Map only, its clearance over the ramp under it is met and its 40 %
fall to its road is gone; it fails grade by 0.006 at its start (12.6 %
over the first chord, where its start is drawn 5 cm over its road),
smoothness at the transition's corner and the same start edge. Map only,
the westbound deck at the tunnel reads a radius of 250 m against 254 m
(plan), at 0.004 against 0.0039 per metre, which main's map-only build
does not: not investigated further. A first version of the reading on
roads followed a carriageway's slab lying alongside its road and found two
false 0.08 m steps on main: a slab followed off a bridge must be centred
on the road's line.

**The end tilt capped, crossfall judged** (2026-11-18, branch
`phase2u/deck-end-limits`). The previous builds (d34bd73) and this
branch's, all judged by this check:

| | d34bd73, map only | This branch, map only | d34bd73, survey | This branch, survey |
|---|---|---|---|---|
| pass / fail / not drawn | 1/13/8 | 2/12/8 | 3/11/8 | 4/10/8 |
| crossfall | 2 | 0 | 3 | 0 |
| steps | 2 | 8 | 1 | 7 |
| clearance | 3 | 3 | 0 | 0 |
| (others: grade, smoothness, plan, through, ground, dangling) | unchanged | | unchanged | |

Better: the slabs the uncapped tilt drew tilted past their class's
crossfall (the short ramp 13 to 17 %, a footbridge 2.2 % against 1:48)
pass crossfall, and the footbridge passes again. Worse, as expected: the
ends whose roads read steeper across than the cap, or as a crown, keep
their end face, and the check fails their edges as steps (0.07 to 0.53 m;
listed in docs/DECKS.md). Five of those edge steps, on both builds, are
where the road's ground beyond is itself tilted past 6 % (6 to 17 %
across): said so, the ground at fault. Read straight across the route's
line, a first version of the crossfall reading found 9.6 % on the inside
of a ramp's tight turn (rows bunched there, level across); read along the
rows, it reads none.

The eight not drawn: seven ways the map tags `highway=construction`, one
with a single station in the place, each with the build's reason. The
first commit of this check failed 10 of main's bridges, not 9: its
traveller hopped between overlapping slabs and read false steps there.

What the check finds, among others:
- **The off-ramp at the branch**: it reads the viaduct's deck and falls
  8 m at a joint, a 95 % grade, a peak vertical acceleration of
  21.4 m/s².
- **The short ramp whose near end stands 5 m above its road**: a 5.06 m
  step on main (gone with the deck carried on along its road, above).
- **The ground standing over a deck** (the long trail's end): 0.67 m.

The slab's mesh and joint fixes (the branch before this one) change 34 of the build's 571 tiles (those
holding the interchange's decks, at every level); the ground is
unchanged. Of 108,348 points 0.5 m apart under a deck's top in either
build, 3 are covered only on main and 15 only on this branch; 99 have a
top more than 5 cm off, the most 0.64 m, at the off-ramp's fold, where
rows that would cross are left out.

The network report (on that branch's build: 631 drawn roads on the ground, paths judged by their
own provisional limits): smoothness past its limit 146 times, grade past
its limit 8 times as a fault and 80 times as a flag where the survey's
ground is as steep.

## Widths

A route's stretch is judged at its way's width: a ground road's
(classify.mjs `roadWidth`), a deck way's its class's (`structureWidth`),
and where a structure file's roadway bears a deck way (docs/STRUCTURES.md),
that roadway's `width_m` along the stretch it bears (todo.json
`structures`, read by drive-run.mjs `borneWidths`; the build passes the
same listing it writes). That width sets the plan's width criterion, the
reach of every reading across the slab (edges, crossfall, the sideways
centre, the slab a traveller follows) and the half width within which a
deck way is the other slab a "through" names or the lower deck under a
clearance. Both callers give the listing; a missing one is refused, never
read as none (the Bay Bridge's 17.7 m levels on 12 m motorway ways: Board
msg_5882fb32).
