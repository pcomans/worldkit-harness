# Decks: ground over ground

Problems are allowed; hidden problems are not.

A bridge's, a ramp's or a viaduct's deck is drawn as its own plain slab,
never as ground. The ground stays one height per point and never reads a
deck; a deck is never draped on the ground. The harness measures what a
survey can measure (the deck's top, where it meets the ground, whether
the ground under it was seen) and lists, visibly, everything it does not:
distinctive towers, cables and trusses need a designer working from photos.

## Freeway edges, undersides and mapped piers

Ordinary elevated motorways, trunks, their links and primary or secondary
roads and links marked as expressways get two longitudinal girders. They
follow the retained slab rows without changing the road or terrain. So does a
busway on a bridge. Skip
authored roadways, tunnels, declared landmarks and special spans such as
suspension bridges.

On these same freeways, the provisional concrete parapet follows each
outer slab edge, including its tilt and mitred turns. Its traffic face
starts at the pavement boundary. Its inferred section rises 0.90 m and
projects 0.56 m outward at the lip, tapering back to the slab 0.46 m
below the surface. The road width and the deck mesh stay unchanged.

An edge must rise at least a metre above terrain somewhere along the
stretch. Its parapet can then continue down to a flush landing. The
build omits an interval buried more than 15 cm, one that turns too
tightly for the offset, conflicts with a
protected area or crosses a neighbouring roadway at a similar height.
It reserves space for the opposite parapet on another eligible freeway.
A shared end row alone leaves both runs intact. These are conservative
cuts at existing rows, so the ends can stop short of a fork. The build
does not infer a median, end treatment or transition to a ground rail.

Only an active mapped `bridge:support=pier`, `column` or `pillar` can
place a column and crossbeam. Exclude disused, abandoned, demolished,
removed, proposed and under-construction features. Keep the location
fixed at the point, halfway along an open line or at an area's centroid.

- Use a simple mapped outer ring as the shaft footprint. Leave multipart
  and hollow foundations to designers. Keep open lines aligned with the
  mapped path, with square ends and the tagged width (default 1.4 m).
- At a point use a round shaft for a tagged diameter, otherwise a square
  shaft of the tagged width or a 1.4 by 1.6 m default with clipped corners.
  Dimensions use the builder's length parser. Reject unreadable sizes.
- Fit the shaft beneath the deck and check its full footprint against
  obstacles. Reject a poor fit instead of shrinking or moving the shaft.
  Crossbeams follow the slab crossfall with chamfered ends. Check their
  full envelope for clearance. Omit blocked girder sections.

Leave spans without usable sites floating. Neither survey gaps nor
inventory span counts establish pier locations. The deck text identifies
parts with no mapped column drawn. A rejected site can still be valid for
another deck at the same interchange.

The inferred sections are orange and cut with the slab into colliding
tile pieces at every level. Each deck’s `lists.supports` in `todo.json`
lists the part, girder count, inferred parapet run count (`parapets`), placed and rejected map keys
and locations. The design flag stays open even with provisional geometry.

Each report separates generated columns (`sites`), matching piece seats
(`authored`, with the piece ID) and skipped candidates (`rejected`, with
the first `reason` the standard column failed). Read these per deck part.
The same mapped pier can have a seat on one deck and miss another.

The builder recognises an authored seat when a piece follows the same
single mapped ring (corresponding vertices within 1 mm) and a solid at
its centroid reaches the estimated slab underside from below with at
most 5 cm of embed. This is a reporting hint. A different outline or
off-centre bearings can escape it. Check the actual contact and clearance
in the built world.

## Ground road boundaries

After cutting out stretches carried onto decks, the build unites the
vehicle road ribbons. It follows the exposed perimeter, including holes
between carriageways. Internal seams and transverse end faces receive
no border. Each interval takes its treatment from the adjacent road and
its height from the graded pavement at most a metre apart.

Ground freeways use a provisional 0.90 m concrete barrier without the
deck lip. Residential streets can receive a 0.15 m high, 0.20 m wide
curb. Primary, secondary, tertiary and unclassified roads need curb,
sidewalk or crossing evidence. Side-specific tags, negative tags and
unpaved surfaces can rule out a street curb. Skip inferred raised edges
where the way specifies a flush or lowered curb. Any other paved road gets the
concrete barrier on a side without a curb where the ground 3 m past its edge
lies 1.5 m or more lower for 4 m or longer. Not where a building or a
mapped wall or fence stands within those 3 m, nor on a driveway, an alley, a parking
aisle or a track with no surface mapped. Leave openings at side
streets, driveways, entrance footprints, portal cuts and other paths. A barrier tapers over the last 6 m
where its edge meets a curb.

### Sidewalks and corners

Extend the curb into a single raised walk where that side has a sidewalk
tag, a roughly parallel mapped sidewalk within 4 m or a nearby mapped
crossing. The existing pedestrian path stays in the ground mesh. The walk
follows the graded heights along both edges. It is 2.4 m wide including
the curb. Where a mapped path runs along it, starting up to 3 m further
out, the two are one pavement: the walk reaches over the path to its far
side, or just onto it where that side is more than 8 m from the curb.
A mapped path never blocks a walk; steps and platforms do. The walk narrows
at other obstructions and steep cross slopes, and goes no further than
halfway to another walk's curb: two walks meet in the middle of a median, and
behind a block's corner. A curb alone can remain where a walk
will not fit.

In a park (`area_park` behind the curb) a road tagged `sidewalk=separate`
gets the curb alone: the path there runs behind planting. A mapped
`footway=sidewalk` within 4 m still brings the walk to the curb, and so
does a crossing, for its landing. A bare curb shorter than 4 m between two
walks carries the walk on. Where a walk ends and the curb goes straight on
bare, it narrows to it over 1.8 m, and its back lies on the ground there.
Round a corner it keeps its width.

Round a corner only between two walkable edges. Average the outline
over 4.5 m on either side of each sample near the turn. This pulls the
walk back into the block. A sample whose average would lie in the roadway
stays where it is: a street that narrows beside the corner bends that way.
Check the resulting strip against pavement, buildings, barriers, water,
low decks and authored footprints before drawing it.

For each accepted rounded span, add the strip between the original road
outline and the curb to the vehicle layer of the T0–T2 ground partition.
Keep the original turn when removing a close pair of curb samples. Cut
out obstacles as for the walk. The strip shares the ground surface and
its collision mesh. The source widths, grading, driving lines and distant
simplified roads stay unchanged. The raised curbs, walks and ground
barriers stop at T2 too. The edges of elevated freeways are drawn at
every level.

At a mapped `footway=crossing`, drop the walk to 8 mm above the ground
and flare back to its usual height over 1.8 m. Do the same where any other
mapped path crosses the outline of the pavement. Where a path leaves a walk
by its back or its end, the walk comes down to it in the same way, and the
curb only where it is that close. On a freeway link, use a
curb near the crossing (within 9 m of its footprint) before transitioning
to a concrete barrier. These distances are visual defaults. A crossing
recorded only as a point does not supply a crossing footprint.

At T0 the ground mesh can deviate from the sampled heights by more than
the 8 mm lip. Before writing the tile, intersect lowered walking faces
with its ground triangles in plan. Compare the two planes at each vertex
of the overlap. Raise each affected section of the walk and its bevel by
the largest shortfall to 3 mm clearance, up to 30 mm. The cap keeps a
larger terrain error from turning into a tall step. Keep cut vertices
and tile borders fixed. The original solids serve T1 and T2.

Ground borders use the same orange colliding solids as the raised
edges. The optional `inferred_road_edges` list in `todo.json` records
each planned run’s source way, kind and endpoints in local plan metres
before clipping to tiles. A run ends where the road, the kind or the
drawing does, and at every 256 m of the plan's grid: a block built alone
cuts a curb where the whole place does. Flags `sidewalk`, `corner` and `lowered` mean
the run includes that detail somewhere. Several runs can describe a
single corner. All profiles are inferred. Mismatched widths or heights
at deck landings can still leave gaps.

## What is a deck

Every structure way (structures.mjs, docs/GRADING.md "Structures are not
ground") that is not a tunnel: a way tagged `bridge=*`, a way on a `layer`
above 0 inside a `man_made=bridge` outline, an untagged way running onto
one inside an outline (an approach); and a ground road between two decks
that the survey measures as deck along its whole length (The heights,
Between two decks). Those the build draws as a road or
path (classify.mjs, a `highway=busway` among them) are drawn as decks,
when any of their stations (below) lies in the place; others are listed,
not drawn, with the reason (docs/CHUNK_FORMAT.md, Road types: a value
drawn as nothing by rule says its reason, any other "no class for it").
Where the survey shows a built deck along one the listing says so ("the
survey shows a built deck at N of its M stations", after "the map says it
is not finished, but" for `highway=construction` only) and the finder
flags it. A road on a `layer` above 0 with no bridge tag and
no outline stays on the ground, unless the survey shows it up there (Raised
walkways, below). Mapped pier polygons use the same solid cutter as road decks.
[Their support elevations](PLACE.md#piers) are independent of road profiles.

## Raised walkways

A map often raises a plaza or an upper level with `layer` alone and tags only
the bridges between them. Drawn on the ground, such a plaza leaves its bridges
ending in the air. So a way on a `layer` above 0 with no bridge tag, tunnel or
outline, that joins a deck at a node or through other such ways
(`raisedWays`), is measured as a deck is. One that lies in a mapped building
is that building's roof or floor and is left out.

Surveys leave most of these unclassified. A way the survey gives a deck class
is read as any deck. Otherwise, where a station has no dense deck
class, its level is the one most of its unclassified points lie on (60 %
within 0.25 m, at a deck's density), 2 m or more over the terrain. Of those
the longest run one can walk is kept, with no step of 2 m or more, so a
canopy or a bridge over part of it is not taken for the floor. One over most of
it is.

The build draws the way as a deck where a third of its stations or more show
it up there, and twice as many as read the ground (`raisedMeasured`). A
station with no return, under a tree or a canopy, says neither. It must also
reach a deck through others drawn so, at the level it is joined to: a road on
the ground under an unclassified bridge reads that bridge, but joins its own
deck far below it. Where the survey has no class for the deck it joins there is
no level to compare, and the walkway's own reading stands. All others stay on the ground. `todo.json` `decks.raised`
lists every one in the place, drawn or not, with why. Plazas mapped as areas are
not raised.

### The level around a raised walkway

The map draws a line across what is often a plaza standing over the street.
Drawn alone, the walkway is a bridge in the air a few metres from the walls it
should reach. So the derive step follows its level sideways (`levelAround`):
from its own strip on through 1 m cells side by side, outside the mapped
buildings, where as many points as a deck needs lie within 0.5 m of its height,
and no fewer than lie under it. A court open to the street, the street itself,
a roof a storey up, a plaza across a gap and the hillside it lands on (less than
2 m over the terrain) end it. Trees over it do not. It is
filed with the walkway as `level`, at most 25 m from its line.

The build draws those cells beside each raised walkway it draws, at the
walkway's height (`deck-terraces.mjs`): closed up to a wall within 1.5 m, gaps
under 10 m² floored over, its free edges straight to within a cell, less ledges
narrower than 1.5 m. A mapped flight of steps stays open at its width wherever
it runs through cells that are not on the level. Where the walkway itself
goes down stairs (steeper than 1 in 4 over more than 1 m) the terrace ends. `around_m2` in `todo.json` `decks.raised` says how
much, `left_out_m2` how much of the level is drawn by nothing (pieces too small
or narrow to stand on), and `runs_on` that the level goes on past those 25 m, undrawn there. Between walkways
of different height whose levels touch it slopes evenly from one's edge to the
other's; between two arms of one walkway it takes the nearer arm's height. It has no columns: what holds it up is not measured. A level more than
0.5 m off its walkway is not drawn.

## Gangways to floating docks

A mapped pedestrian bridge with an endpoint on a floating dock takes
its landing heights from the planned decks. For a shore endpoint, the
baker requires a connected ground path above the playable sea surface.
An ambiguous or missing landing leaves the span undrawn with a reason
in `todo.json`. An authored bridge profile retains control.

Survey heights record a particular tide. The planner pins the endpoints
for the selected water level and interpolates the slope through the same
bridge solver that feeds the slab mesh and walking collision. The assumed slab thickness is 0.22 m. The report
records both elevations and their sources in `lists.gangway.landings`.
A crossing underneath cannot raise the gangway off its landings. A
clearance conflict goes through the ordinary deck failure check.

## Where a deck is drawn

"In the place", for a deck the build plans and draws, is **anywhere in the
place's grid cells** (T2, grid level 16; docs/TILES3D_FORMAT.md), land or
sea, built by this build or not: every grid cell meeting the place's land
(the outline and accepted pier coverage), its part outside the outline too,
and every sea cell (docs/PLACE.md, `sea_area`; not a shore cell built as
sea). So a bridge leaving the
outline over the water is drawn on to the edge of the land's grid cells,
and across the sea cells to the far shore; a deck leaving the place's grid
cells ends there, at the place's edge (`place_edge`, The lists). One rule
for every step of the plan and for the derive step (`deckInPlace`,
pipeline/lib/place-cells.mjs `placeGridCells`, which both the build and
the derive step call): the derive step's readings, the hand profiles'
fit, the guessed decks over a passage, the stretches between two decks,
the carry along a road, the ways under a deck, the inventory's listing. So
a bridge over the sea cells is measured there by the survey, as on land
(bridge step S4, 2026-12-10: the derive step read the outline only, and a
2.7 km span over the sea was drawn as a straight guess up to 22 m under
the survey's deck). A stretch drawn outside the outline stands over the sea outside
(the ground there is drawn flat at the water level, CHUNK_FORMAT.md), and
nothing under it is drawn (no ground road outside the outline).

The selection's generated `decks.json` uses the smallest square containing
the stations on land, or all stations when none are on land. Authored
landmarks and profiles use the full mapped line before clipping. See
[the bridge example](PIPELINES.md#follow-one-bridge).

## The derive step

`node pipeline/derive-decks.mjs <place.json> <point-cloud-folder>
--survey=<survey.json>` (beside `derive-heights.mjs`, docs/HEIGHTS.md;
the same reading of LAS, LAZ and EPT, the same checks of the survey's
ground against the place's terrain per source, a source too thin to check
named and every deck it touches not trusted, the flight day among the
points' days, no network) files, for every structure way in the place
(its stations in the place's grid cells, land or sea: Where a deck is
drawn), a `decks.json` in the world tree (docs/WORLD.md): generated, its
digest checked, never edited by hand, one survey a place, filed in the
smallest square holding the way's stations on the outline, its method versioned
(only the current method is read: below).

Per way: its line's digest and width (a way changed since it was
measured is not read), and per **station** every `STATION_M` (2 m) along
it in the place, over ±1 m along and its drawn half width across: the
bridge-deck class's returns (ASPRS class 17: their count, median and 10th
and 90th percentiles) and the ground's (classes 2 and 20: count and
median). And the 1 m cells within its half width and `SEEN_MARGIN_M`
(10 m) more of its line with **no ground return at all**: where the
bare-earth survey under and beside the deck is the survey's own
interpolation, not a measurement.

And beyond each end of a drawn deck way, along the ground road that runs
on from it (`carryPath`, below: the same road the build carries a deck on
along), stations every 2 m from the end over that road's half width, read
the same way (`beyond`: the roads read and a digest of the line, so a
road changed since is not read). And every ground road between two
decks (`stretchesBetween`, The heights, Between two decks), read as a
structure way is, with no reading beyond it. Method version 4 (not 3: an
unmerged branch and decks files on disk already carry 3 with other
contents, and would be read as current) added those; method version 5
(2026-12-05) is the same reading in the plan frame on the WGS84 ellipsoid
(pipeline/lib/projection.mjs), whose plan line digests and cells differ
from method 4's sphere frame; method version 6 (2026-12-10, bridge step S4)
reads every deck in the place's grid cells, land and sea, as the build plans
it (pipeline/lib/place-cells.mjs), where version 5 read the outline only and
so measured nothing of a deck over a sea area's cells. Method 7
distinguishes a narrow footbridge from the terrain under it. On a mapped
footway bridge with no class 17 points, every station must show a dense
sheet of unclassified points on both sides of the centre line. The reader
samples within 0.25 m along and 0.75 m across. At least 70% must fall
within 0.25 m of the median. Ground returns must be at least 2.5 m lower,
with full ground density at two or more stations. At least three stations
must agree, with a connecting grade no greater than 0.75. This also
covers stepped walkways. The original density and spread checks still
apply. The entry records `surface_class: 1` for that measurement and keeps
the separate ground observations.

Method 8 reads the walkways the map raises and names no bridge
(Raised walkways).

Only version 9 is read. A build given a decks file of any other method stops at
once, before drawing anything, naming each such file, its method, the
method needed and the command that derives the decks again ("a decks file
of another method stops the build: <file>: decks of method version 2;
this harness reads method version 9 only: derive the decks again (node
pipeline/derive-decks.mjs ...)"); it never carries on drawing fewer decks
from it. Earlier, files of methods 1 and 2 were still read, drawing no
reading beyond a deck's end or no road between decks from them, said
only on the console. Every place derived before method 9 must derive its
decks again before it builds.

A survey without a deck class (decks in the unclassified class) is handled
for footbridges and raised walkways only. The others have no deck returns and
are drawn by the guess rule.
Reading their height off first returns is untested and not built.

## The trust rules

Each station, in the build (decks.mjs `judgeStations`), each failure
counted and listed per deck:

- **Enough returns**: at least `MIN_DECK_DENSITY` (10) deck returns per
  m² of its strip, else "few returns".
- **One level**: the deck returns' 90th less 10th percentile at most
  `STACKED_M` (1 m), else "stacked" (two decks over each other, or a
  deck crossing it). Stacked stations are flagged and not measured;
  separating the two levels is not done.
- **A drivable grade**: a station standing off both its neighbouring deck
  stations, the same way, by more than `DECK_GRADE` (0.15) over the
  distance to each is a "spike", not measured.
- **The ground, from an end**: a station with no deck return, at least
  `MIN_GROUND_DENSITY` (5) ground returns per m², in a run of such
  stations from an end of the way in the place, is the road measured on
  the ground there. Between two decks it is "no deck returns", not ground.
- **Not hidden under a higher deck**: a station reading the top of a deck
  on a higher layer over it, in the deck class or the ground class, is
  "hidden", not measured (A way hidden under a deck, below); a hidden
  station also ends the ground's run from an end.
- Every other station is named too: "no deck returns" (ground, too thin
  or not from an end), "no returns" (nothing at all). Every station the
  derive step measured stays a station of the deck in the build.

And per deck: its line or width changed since it was measured, or a
source whose ground could not be checked put a point in it: not read.
**The map newer than the survey** (`start_date` or `opening_date` after
the flight, `construction=*`: roof-heights.mjs `mapNewerThanSurvey`) and no
deck station: not measured ("the map says it is newer than the survey,
and the survey has no deck there").

### A way hidden under a deck

The survey is flown from above: where one deck lies over another, it
reads the upper deck's top, and a way under it reads that top too. So a
reading under a higher deck is not taken for the way's own
(`hiddenUnder`, read the same by every deck rule of the build):

- **A hidden station**: a station of a measured way (a deck way, or a
  ground road between two decks) where a deck way on a **higher `layer`**
  (the map's tag, none being 0; on a way the decks files measure, the
  ways this rule reads, a tag that is not a whole number refuses the
  build, naming the way) covers it, and whose reading is that
  deck's top. Covers: the station's point lies within the upper deck's
  drawn half width of its line, in a run of such stations along the way
  that reaches no node the two ways share. A run reaching one (a station
  of it within `STATION_M` of the node) is the way running onto the deck
  there, not under it; any other covered run of the same way is under it.
  Its top: the station's reading lies within `STACKED_M` (1 m, the one-level
  tolerance above) of the upper deck's own reading at its station nearest
  there (within `STATION_M` / 2 along it). A reading is the deck class's
  median where the station has deck returns, else the ground class's
  where it has ground returns: the survey classes a deck's top as ground
  in places (a real place, 2026-11-30: an island viaduct's upper road),
  on either deck. Where the upper deck has no reading within `STATION_M`
  / 2 of that station's foot (its record ends, as at the place's edge, or
  it has no return there), its reading nearest the foot within `STACKED_M`
  / `DECK_GRADE` (6.667 m) along it stands for it: on a drivable grade the
  top moves no more than `STACKED_M` over that distance (listed in the
  why: "N of them where that deck has no reading at its foot"). Farther
  from any reading of it, or under an upper deck not measured (no entry,
  its line changed), there is nothing to compare, and the station is
  judged by the other rules. A station reading two levels stays
  "stacked"; one reading a surface more than `STACKED_M` under the top is
  the way's own, measured.
- **Out of reach** (2026-12-12, the island's eastbound exit, Board
  msg_fd1f3e24: the survey's deck over it reaches 23 m off the upper
  road's line, its drawn half width 6 m): at a hidden station the way lies
  under the deck, at least its clearance (`clearanceOf`: the map's
  `maxheight`, else 4.5 m for a vehicle road, 2.5 m other) and the deck's
  thickness (`DECK_THICKNESS_M`, 1 m) under the deck's reading there
  (the build's own clearance for a way under a deck, the one a guessed deck
  is stood at; road-limits' `clearance_m`, the drive check's, is a second
  value for it, which Board msg_c565bb9f makes one); at
  x m along from it, at most its class's grade on a deck (road-limits
  `deck_grade`, the place's `road_limits` taken as the drive check takes
  them; none for steps) times x higher. A station of it whose reading lies
  above the lowest such bound over its hidden stations is not its own
  either: hidden, by that station's deck (its mark's `reach`: from where,
  the bound). No number of its own: the clearance, thickness and grade are
  the build's and the drive check's. Where the way comes out from under
  the deck, its reading steps down within reach and the stretch is its own.
- **Its own surface under the top**: on a way the map tags on the ground
  (no bridge, tunnel or raised-layer tag: a ground road, an approach in a
  bridge's outline, a profiled ground road), a hidden station with the
  deck class over it whose ground class lies within that bound, at least
  `MIN_GROUND_DENSITY` returns per m², is the road measured on the ground
  there (status "ground", from an end as any). On a way the map tags as a
  structure the ground class under it is the terrain, never its surface.
- **Not measured**: a hidden station is untrusted, listed as "hidden" with
  the deck over it (`measurement.failures`, `measurement.hidden_under`).
- **Filled only between two of the way's own stations**: a hidden run
  (hidden stations, with the untrusted stations next to them) is filled as
  any untrusted station is (joined or a guess, The heights) only where one
  of the way's own measured stations (on a deck, or on the ground) lies on
  each side of it. A run with no own station beyond it towards one end of
  the way's stretch in the place has nothing to take its height from: it is
  **not drawn**, and listed (`lists.hidden_not_drawn`: which end, from and
  to where, how many hidden stations, the decks over them; in the deck's
  text), and the drawn end there meets nothing, its join `hidden_cut`;
  the drive check drives the deck along its drawn stretch only, from end
  to end as listed. A deck beside that end does not tilt toward it as an
  overlap: nothing lies beside a slab's end at a cut. Its stations stay stations of the deck, with no height. This is
  decided as the measurement is read, before any station holds a height
  (`planDecks`, `hiddenSpan`): no joint, road's end, solve, smoothing or
  slab part reads a height for it. A way left with fewer than two stations
  to draw is not drawn ("hidden: not drawn: ..."). A hand profile gives
  such a run its heights (A hand deck profile).
- **A way hidden, not measured**: a way with hidden stations and no
  station of its own measured (on a deck or on the ground) is **not
  drawn**, its status `not_drawn` and its why saying so ("hidden: not
  measured: at N of its M stations in the place it lies under the deck wB
  on a higher layer (layer 2 over 1) and reads that deck's surface ...").
  It is drawn neither at the top nor by the guess rule: the survey does
  not see it. A way under a deck only where it crosses it keeps its own
  measured stations and is drawn from them, the crossing joined.
- A hidden station is no trusted deck station: a ground road between two
  decks reading a higher deck's top is not drawn as a deck there (Between
  two decks), and a hidden way over a passage is not drawn for being
  hidden (A deck across a way).

**Its weak points.** A covered run reaching a shared node is taken as the
way running onto the deck, even where the way lies under the deck along
that whole run: a lower way that runs under the deck and then rises to
meet it at a shared node, a way joined to the deck at nodes at both ends
of one covered run, and a crossing the map joins to the deck by a node
are drawn at the deck's top there. From the top alone they cannot be
told from a ramp leaving the deck at a split. It reads the map's `layer`
tags: a lower way tagged on the same layer as the deck over it is not
found, and its stations read the top as before. It reads the upper deck's drawn width (the map's
`width`, else its class's): a deck wider than drawn covers ways whose line
lies outside that width, and those are found only where the way is first
covered within that width and then reads the top out of its reach; a way
never within it is not found (the general fix, reading the deck's extent
from the survey, is PHP-141). Where the upper deck has no reading within
`STACKED_M` / `DECK_GRADE` of a station's foot (its record ends there by
more, or a longer hole), the station is not compared, and only the reach
decides it. Out of reach leans on the map's `layer` and on its clearance:
a lower way the map has under a deck that truly runs at the deck's height
beside it (a layer tag wrong, a ramp joining the deck at no shared node)
is hidden where it reads that height, and its run cut. Where a hidden
lower deck used to be drawn as one surface with the deck over it, that
deck is not tilted towards the lower deck's readings: off its own line it
is drawn from the readings along that line only, and may stand under the
survey's reading of its top there by up to its class's crossfall over the
distance. A deck tilted toward a partner beside an ordinary end of
that partner's slab can stand over both their heights where the span
across to that end is short; only a slab's end at a cut is never an
overlap's nearest point. No new number: `STACKED_M` and the drawn width are the rules'
own.

**Known weak points: fitted on one place.** Every threshold here was
chosen on the first test place (2,140 stations in the place on the 30
structure ways the derive step measured; the study's 2,277 counted the
same ways' stations with its own clip of the place), one survey of 2023:
`MIN_DECK_DENSITY`, `STACKED_M`, `DECK_GRADE`, `MIN_GROUND_DENSITY`,
`ON_GROUND_SHARE`, `ON_GROUND_MIN_STATIONS`, `END_BLEND_M`, `END_JOIN_M`,
`JOIN_MAX_M`, `SEEN_MARGIN_M`, `SMEAR_M`, `UNDER_GROUND_M`,
`JOINT_STEP_M`, and the reliance on the survey classing decks as ASPRS
class 17 at all. Each stays a weak point until other places are measured.

## The heights

- **Measured**: each trusted deck station holds its median; a station
  measured on the ground holds the ground's median there.
- **Where a ground road meets it**: where the road's drawn height at the
  shared node and the measured deck there (its end station, else its
  nearest measured station within `END_BLEND_M`, 10 m) lie within
  `END_JOIN_M` (1 m) of each other, the deck's end takes the road's height,
  so the road joins it instead of ending at a ledge; measured stations
  within `END_BLEND_M` of that end are let go, the deck running straight
  from the road to the first measured station beyond, and how far the two
  stood apart is listed. Farther apart, the deck keeps its measurement
  and the end is carried on along its road, or listed as not joined
  (below, Where a deck meets its road).
- **Between**: every other station straight between the held ones round
  it, along its way and through the nodes deck ways share (one network,
  harmonic on its stations' chains: a shared node has one height; where
  two held heights meet there they are averaged, and a step of more than
  `JOINT_STEP_M`, 0.5 m, is listed). A station between two measured
  stations, or a measured one and a road's joined end, no more than
  `JOIN_MAX_M` (20 m) apart is "joined"; every other is a "guess". A deck
  with no measured station is a guess all along, however short.
- **The guess rule** (no measurement, or none read): each end at the
  ground road it meets, straight between. What the fit moved that road off
  the survey by fades out within `FADE_M` (150 m) of the end: past it the
  deck runs between the survey's heights at its ends, so that a block which
  does not hold a far end's road draws the same deck (WORLD.md, Building in
  blocks). An end meeting nothing (a deck
  leaving the place, a footbridge in mid air) keeps the height beyond it,
  and a deck with nothing held anywhere reads the survey at its free ends
  (ends with one link; a joint never reads the survey). Then, where a
  drawn road crosses under a guessed stretch (a station is put there, on
  the station grid: its along position to the millimetre, as every
  station's; the raise and the clearance check below both read that one
  station, so a raise meets the clearance exactly where it is checked,
  where before the check read the exact crossing up to half a millimetre
  down a steep raise's fall and could miss it by rounding), the deck is raised to that road's ground plus its `maxheight`
  (else `CLEARANCE_M`: 4.5 m under a vehicle road, 2.5 m under any other
  way) plus the slab's thickness, falling off straight either side to the
  stretch's held ends (its fixed stations and joints, which keep their
  heights): at the class's drivable grade (road-limits.mjs: a ramp's 7 %,
  a local road's 15 %; less `TRANSITION_MARGIN`) where that reaches them.
  A deck end held only by the height of the ground road it meets (no
  measured deck near it, not a joint) that the fall cannot reach at that
  grade is **let go** of the road's height: the deck falls on at the grade
  to its end, and is carried on along the road from there to meet it (a
  guessed transition, below; said in the raise's list as `freed`). **This
  draws approach ramps the map does not have**: on a place with no point
  cloud, a guessed deck over a road can run on along its road as slab for
  30 to 80 m (more for freeways' 5 %, up to the 100 m reach), all of it a
  guess, listed as one. Any
  other held station out of reach: **the grade gives way**, listed with the
  grade and by how much it passes the class's; at a held station itself
  it cannot be raised: **the clearance gives way**, listed by how much.
  (Before, the fall was at `DECK_GRADE`, 15 %, for every class, and a road
  end always held: a short ramp over a road fell 40 % to its road.)
  Measured and joined stations are never raised. The steepest grade drawn
  is listed for every deck.
- **Where the deck really starts**: a structure way whose every station in
  the place is measured on the ground (at least `ON_GROUND_SHARE`, 80 %,
  of them, none of a deck, and at least `ON_GROUND_MIN_STATIONS`, 5,
  stations) is drawn as a ground road (`findStructures`' `onGround`:
  graded, ribboned and joined like any road) and listed; so is an
  approach that was a structure only through such a way. A
  mapped bridge measured on the ground at one end only is drawn there as
  a slab lying on the measured ground (listed as "measured on the ground");
  cutting such a way into a ground road and a deck is not done.
- **Between two decks** (the mirror of the rule above, approved by the
  owner 2026-11-27): a stretch of ground road the map does not tag as a
  structure, running from one drawn deck to another, that the survey
  measures as one clean deck along its whole length is drawn as a measured
  deck (`decksBetween`; `findStructures`' `between`, its structure reason
  `between`). **The stretch** (`stretchesBetween`, from the map alone, read
  the same by the derive step and the build): from an end of a drawn deck
  way, the road it runs on into (`carryPath`, below, without its 100 m
  reach: on through way splits, never through a junction, within 60° at
  each), where that road ends, whole ways, at an end of another drawn deck
  way (in the build, read on the structures after the on-ground rule, so
  a deck it draws as a ground road, or an approach found only through
  one, is never an end; the derive step reads the map as mapped, a
  superset); other ground roads may end there too (a merge at the deck's end is
  no junction on the way). `carryPath` starts only from a deck end a single
  road meets, so a stretch with roads merging at both its decks' ends is
  not found. **All must hold**, for every way of it: measured (its entry
  in the decks files), its line and width as measured and its sources checked
  (`readMeasurement`); every station a trusted deck station by the trust
  rules (enough returns, one level: a stacked station fails it, no spike);
  and every station's deck more than `END_JOIN_M` (1 m) over the survey's
  ground there (a station with no survey ground under it fails it: never
  read as 0). 1 m is the join tolerance: a deck end within it meets its
  road at the road's height, so a surface within 1 m of the ground is one
  the ground road already meets, not a deck standing over it. **And its height
  profile is one drivable run** (the lead's decision, 2026-11-28, after
  two reviews; it replaces a check that each end lay within 1 m of its
  deck): from the first end deck's trusted deck station nearest the node
  they share, through every station of the stretch, to the second end
  deck's, every two consecutive heights lie within `DECK_GRADE` (15 %)
  times their distance (plus only the 1e-9 the trust rules use against
  rounding). `DECK_GRADE` is the trust rules' drivable grade, the one a
  station must keep to its neighbours not to be a spike (The trust
  rules), fitted on the first test place. One height per place along the
  road: where an end deck's station lies on the node, its reading is the
  height there and the stretch's own station there is left out, because
  the end deck is the measured thing already drawn and the stretch is
  being judged against it (two readings of one spot differ by a few
  centimetres: downtown 0.01 m; at distance 0 no grade allows any step);
  at a way split inside the stretch, the first way's reading is the
  height at the split (the same reason, a choice made by the author,
  not by the lead). **An end deck must be measured near its end**: a
  trusted deck station within `END_BLEND_M` (10 m) of the node, the
  window by which a deck end meets its road (Where a deck meets its road),
  else the stretch is refused ("the end deck wX is not measured near its
  end"): a deck whose height at the node is unknown cannot anchor the
  profile, however gentle the grade to a far station. Where more than one
  drawn deck ends at a node of the stretch, each is tried (the stretch
  links two drawn decks: it need run on with one of them, not with every
  deck there), and the stretch is drawn if its profile is one drivable run
  between some deck at each node, so the verdict never depends on the
  ways' map keys; a refusal names every pair tried (decided by the lead,
  2026-11-28, after the third review). No number is new.
  The profile refuses a ground road under a viaduct at another height than
  its end decks (the review's made-up A1a, A1b, A7: end decks at 12 m,
  the stretch reading 25 m), a flat stretch between decks at two heights
  (A2: 12 and 30 m), and a higher deck read over the middle of a stretch
  continuous with both (A12: a 10 m jump inside it), each of which was
  drawn and then moved the measured end decks or held the jump. Against
  the 1 m end check it replaces, an end deck's nearest station 8 m off and
  1.1 m different now passes (1.2 m allowed), and one 2 m off and 0.5 m
  different is now refused (0.3 m allowed). An end deck with no trusted
  deck station near its end (not measured, its measurement not read,
  measured on the ground, or a guess not drawn over a passage) anchors
  nothing, so the stretch is refused. Then each
  way of it is a deck way like any measured one (its stations held at
  their medians, joined to its neighbours at the shared nodes, which become
  joints, the roads under it covered), listed in todo.json `decks` with
  structure `between`, status `measured`, and why ("no bridge tag in the
  map, but the survey ... measures one deck along the whole of it ...
  between the decks wA and wB"). Otherwise nothing changes, for the whole
  stretch (no part of it is drawn as deck), and the console says why for
  each stretch not drawn; todo.json `decks.between` lists every stretch
  found in the place (its ways, its two decks, `drawn` and why), drawn or
  not, so each can be looked at. Nothing of its tags is read (an `embankment` tag
  and none are the same), nothing of a place. Like the on-ground rule it is
  decided before the fit, from the decks files; the drive check and the
  finder read the build's decks list for it. On the downtown test place (2026-11-27, its
  bridges stage derived again by this rule's branch and built for the nine
  cells round it, against main's build of the same cells; numbers in the
  lead's data folder, `world-test-plan/deck-between/`): of its 71 deck
  ways, 2 stretches between decks, both tagged `embankment=yes`; one, a
  motorway's 50.5 m, is drawn as a measured deck (27 stations, 17.2 to
  20.9 m over the survey's ground), the deck before it now ending in a
  joint (the drive check's two 17.2 m steps there gone); the other, a
  real elevated ramp (it rises from about 33.7 m to 44.1 m, meeting both
  its decks within 0.12 m; the review's reading of the same files,
  2026-11-28), reads two levels at the 7 stations of its first 12 m,
  where the motorway's deck passes over it, so it is refused on those
  stacked stations and stays drawn as a ground road. The island test
  place has no stretch between decks. With the profile rule (2026-11-28,
  read from the same decks files, no new derive): the drawn motorway
  stretch is still drawn (its steps 0.01 to 0.07 m per 2 m against 0.3 m
  allowed; at its ends the decks' readings of the shared nodes, 0 and
  0.01 m off the stretch's own); the ramp is refused, as before, on its
  stacked stations, and had the motorway alone been read over its first
  12 m, the profile would refuse it on that 9 m jump.
- **A known false positive of the rule**: a lidar deck reading at a
  station says that a deck is there and how high, not WHICH deck it is: a
  road under a viaduct reads the viaduct. So a road really on the ground,
  running under a viaduct along its whole length between two decks whose
  own ends also lie under that same overhead deck (the review's made-up
  A8 and A8b: the end decks' last stations, or the whole end decks, read
  the viaduct too; and A1c, end decks at the viaduct's own height), reads
  exactly as the approved case (one clean deck at every station, its
  profile one drivable run with both decks) and is drawn as a deck at the viaduct's
  height. Its shape: end decks that themselves lie under the same overhead
  deck. Where the end decks are read at their own, other height, the
  profile refuses it (A1a, A2, A7). The ground-class
  returns under the deck reading were measured on the decks files already
  on disk (2026-11-28; the lead's data folder,
  `world-test-plan/deck-between-fix/`) and do not tell the two apart: the
  one real drawn stretch has no ground return at any of its 27 stations
  (a parallel deck way covers it), but the mapped decks over open ground
  have ground returns at 47 % (downtown) and 61 % (island) of their
  trusted stations, and the five ground roads under a mapped deck that the
  readings beyond deck ends cover have them at 13 to 56 % of theirs,
  mostly sparse. "No ground returns under it" would refuse a true elevated
  stretch over open ground and is fitted to the one case; with one true
  stretch and five negatives the data is too thin for any number. So no
  rule is added: every stretch drawn is listed (todo.json `decks.between`
  and `decks.decks` with structure `between`) for a reviewer to look at,
  and the owner decides whether the rule needs another discriminator.
  Where the overhead deck lies on a higher `layer` than the stretch's way
  and covers its line, the stations reading it are hidden (A way hidden
  under a deck) and the stretch is refused; the false positive stands where
  the map puts both on one layer, or the overhead deck's drawn width does
  not cover the way's line.

## Where a deck meets its road

A road and its bridge must meet: whether a road connects to its bridge is
the skeleton's job, not a designer's. A deck end standing over the road
that runs on from it, by more than `END_JOIN_M` (the join tolerance,
1 m), is **carried on along that road as deck** until it meets the road
(`decks.mjs carryEnds`). It works from the map alone, and takes the
survey's measurement where there is one, as building heights do.

**The road that runs on** (`carryPath`, read the same way by the derive
step): the one drawn ground road meeting the deck's end node, which must
start or end there (a road passing through it is a junction) and leave
within `CARRY_TURN_DEG` (60°) of the deck's direction; on through way
splits (a node it shares with one other road way only, both ending there,
within 60°: a way split in the map, not a junction); stopping at a
junction (a node it shares with another road), at a node of any structure
way (a bridge or tunnel begins there), where the road ends, where it turns
more sharply, at the place's edge, and at `CARRY_REACH_M` (100 m); never
along steps.

**Map only (no measurement beyond the end): a transition.** From the
deck end's height down along the road at the class's drivable grade (the
stricter of the deck's and the road's classes, road-limits.mjs: a ramp's
7 %, a freeway's 5 %, a local road's 15 %; less `TRANSITION_MARGIN`,
0.2 %, as the tiles hold millimetres) until it meets the drawn road, as
far as it needs. Labelled a **guess** and listed with both heights, its
length and grade. What moves, and why: the deck is carried on, as slab
above the ground; **the ground is never moved**. The ground field is
shared by everything round the road (buildings, areas, other roads) and
its moves are held to the grading's move limit and listed; the road's
drawn ground is the survey's ground (or the grading's, within the limit),
and where a deck end stands over it, the survey shows no embankment at
the deck's height there, so it is the deck that is missing, not the
ground. (On the first test place the survey shows the deck running on
30 m past the map's short bridge; nowhere the ground rising to a deck
the map ends short of.) A road raised on the ground is therefore not
built; a mix is not either.

**With a point cloud: the deck as measured.** Where the survey's deck
runs on along the road beyond the map's end of the bridge (the reading
beyond it: trusted deck stations, by the trust rules' density and
one-level rules, each within `DECK_GRADE` of the last over the distance
between them, so a deck crossing over the road ahead, an overpass, is
not taken for this one; and the readings not used where the road changed
since, or a source whose ground could not be checked put points in it),
the deck is carried at the **measured heights** until they meet the
drawn road, listed as "the survey's deck running on N m beyond the map's
bridge, measured" with its steepest measured grade. Where the reading
stops before the deck meets the road, the rest is the map-only
transition after it (its length listed as a guess). **Where no transition
fits (the road falls away faster than the class's grade, or stops first)
and the reading stopped within `END_JOIN_M` (1 m) over the drawn road, the
deck ends at the reading's last station at its measured height**, and the
step down to the road there (at most `END_JOIN_M`) is left and listed in
the join (`step`: the deck's height, the road's, the step), never hidden.
The principle: **the measured side is kept; the derived side yields.** The
derived side here is the drawn road (graded from the bare-earth survey,
which under a ramp has no ground returns); it is not raised to the deck
because the grading is solved before the decks are planned, and holds no
height for a road at a deck's end (a later change). Where a transition
fits it is kept: on the two test places the four ends whose reading
stopped within the tolerance with a transition fitting have guessed tails
of 0.5 to 3.3 m that stand within 0.16 m of the ground the survey reads
one station past the reading's end (measured 2026-11-26). Only the
reading's end is read: a run that reaches the road meets it where it
crosses it, as before. **Open, not changed here:** the cap at
`END_JOIN_M` makes a cliff in the rule: a reading ending 1.00 m over its
road is carried with a listed step, one ending 1.02 m over is not carried
at all and the slab ends at the map's end with a drop of metres (the work:
PHP-137). Where the ground rises
to meet the deck at the mapped end (an embankment), the deck end is within
the join tolerance of the road and joins it as before: the road follows
its ground to it. Where neither is measured, the map-only transition.

**Where the road stops first** (a junction, most often) and the deck would
stand no more than `END_JOIN_M` over it there, the deck takes the road's
height there, as an end that near its road does at the map's end of the
bridge: straight down from its last measured height, steeper than the
class's grade, and listed with both grades and the stop (`grade`,
`past_grade`, `stop`). At most `LAND_GRADE_MAX` (25 %, a chosen value):
steeper, it is not joined, as before. Nor is it landed where that line would
run more than `UNDER_GROUND_M` under the ground on the way (a road that
humps up, then falls away to its junction), nor where only the reach or the
place's edge cuts the road: what is drawn would depend on where the place is
cut. On the first test place four ends of 191 that
meet a road are landed so, 0.23 to 0.41 m over it at the class's grade and
12 to 21 % steep as drawn (2026-12-30). Before, each was a slab in the air a
few metres from its street. This also takes in a reading that ends just
past the cliff above, where a stop is near.

**Not joined, listed, never a hidden step**: the deck end lies below its
road (carrying it on would put it under the drawn ground; lowering the
road would move the ground); the road stops (a junction, its end, a
structure, the reach, the place's edge) or falls away with the deck, the
deck there still over it at the class's grade and not landed as above, and
the reading's end, if any, more than the join tolerance over it; no road
runs on (two roads at the end, a road passing through it, a turn sharper
than 60°, another deck way meeting it there too); two ends' transitions
would overlap on one road (a road between two decks both over it); a
class with no grade (steps). Nothing is carried there.

**Drawn**: the carried stations (every 2 m along the road, the last at
the road's height where they meet, or at a step end at the deck's last
measured height) are the deck's own, its slab running on unbroken. The slab is level across, but a road may be tilted across
where they meet (on the first test place about 1 m over its 6 m width): a
level end would stand over the road at one edge and under it at the
other. So the carried stretch's last row is tilted to the road's
crossfall there, the tilt growing from none at the deck's mapped end (not
at a step end, which does not meet the road: its slab stays level across,
the reading holding one height a station, and the step is listed); an
end joined at its road's height is tilted the same way, the tilt fading
over `END_BLEND_M` (10 m) into the deck. The tilt is **one plane across**,
through the difference of the road's drawn heights at its two edges, and
**capped at the class's crossfall** (road-limits.mjs: 6 %, the maximum
superelevation the cited radius table is designed for, its design basis
and not an upper bound of practice; a path's 1:48; a place may override
it), less `TRANSITION_MARGIN`: the road's edges at a deck's end
often read the banks beside it (up to 24 % on the first test place),
not a road built tilted that much. A **crown** (both edges below, or
above, the middle) gives no tilt: a deck has one cross slope, a built
crown is about 2 % (6 cm over a 3 m half width, under `END_FACE_M`), and
both edges falling away from the middle is the banks again. A slab part
with a tilted row has a middle vertex in every row, so its line keeps the
stations' heights. Each such end lists the road's edges against its
middle, its crossfall through them, whether the tilt was capped, what a
level end would leave (the slab over the road at one edge, the road over
the slab at the other) and what is left after the tilt; past
`END_FACE_M` (0.1 m) it is said in the console, todo.json and the finder
as an end face left, never hidden. Where the road's ground there is
tilted past its class's crossfall, the join says so (`ground_past_limit`;
in words and in the finder's numbers, `ground_at_fault`): the road's
ground is at fault, not the deck, so the fix belongs to the ground. The drive check holds every slab to
its class's crossfall. A deck way crossing over (or under) the road
within the carried stretch (an overpass, no shared node) is listed with
the room between the two slabs and the clearance the road's class needs;
where it lies within the slab's thickness of the carried deck, or leaves
less than `MIN_HEADROOM_M` (2.4 m, a path's clearance, the least the road
limits name: under it no one walks upright) between the slabs, there is
no room, and the end is not joined; with more, but less than the class's
clearance, it is carried and listed short. That stretch of the road is drawn as deck, not as ribbon
too: the road is drawn in its other pieces, ending square at the slab, at
every level, and the cars' starts and drive runs use only those pieces.
Its junctions are kept (it never crosses one); the ways crossing under it
are listed with the slab's underside over them (and judged by the drive
check's clearance); barriers keep their openings as before. The ground
under it is not touched: the grading and the field read the whole road as
before (no rule for the ground under decks), and the build's gate on the
graded road does not read its ground under the carried stretch, where the
road is not shipped (counted in fit.json `gate.under_carried_decks` and
on the console).

**Listed**: every end of every drawn deck has one join in its
`lists.joins` (todo.json): `joined` (the road's height, the measured
deck's), `measured_continuation`, `guessed_transition` or `not_joined`
(with why), and, with no ground road at it, `joint`, `place_edge`,
`no_road` or `hidden_cut` (the deck ends where a hidden run is not drawn:
A way hidden under a deck). A carried join holds both heights and how far apart, its
length, its measured and guessed metres, the grade of its guessed part
and why it is a guess, where it meets the road and at what height, the
road stretches drawn as deck (along each road's own line), and the ways
under it. One console line an end a road meets, and a count; the bridge
spot says how many ends were carried and how many not joined; the finder
has one `deck_end` entry an end that is carried or not joined.

**Known weak points.** `CARRY_REACH_M` (100 m) is chosen from one place:
at a ramp's 7 % it covers 7 m, more than any end stood over its road
there (5.06 m); `END_FACE_M` (0.1 m) is twice the slab's lift over the ground; `MIN_HEADROOM_M` (2.4 m) is a provisional path clearance;
`CARRY_TURN_DEG` (60°) is the drive check's continuation
angle, not measured; `END_JOIN_M` (1 m) is the existing join tolerance,
and the reading's end ended where no transition fits reuses it as the
largest step it leaves, measured on one end (the ramp's 52 m reading,
ending 0.22 m over its road) and synthetic cases, and it comes first: a
reading ending 0.5 m over a falling road keeps that step where one ending
1.2 m over is landed at the junction; `LAND_GRADE_MAX` (25 %) is chosen from
four ends of one place, the same for every class;
the measured run's step rule reuses `DECK_GRADE` (15 %); the transition's
grade is the class limit, whose pairing with map classes is provisional
(road-limits.mjs). The transition is straight: its corners at both ends
are not smoothed (the held profile rule's job), and the drive check fails
them where the change of grade passes the class's smoothness limit. A
guessed deck with no way under it still runs straight between the road
heights at its two ends, however steep that makes it (listed as too
steep): only a clearance raise lets an end go.

## The profile within its measurement

A measured deck's height at a station is the median of its returns, and
neighbouring stations scatter a few centimetres about the deck's true
line (on the test places up to about 4 cm, a grade changing 2 to 4 %
within a few metres and back). The drive check reads that scatter as
changes of grade a car would feel (its smoothness, the class's crest K).
So **each drawn run of a deck's stations is given the least change of
grade, with every height within `SMOOTH_M` (5 cm) of its plan**: the
least squares of the change of grade per metre, weighted by length,
solved with each height held inside its 5 cm (`smoothProfiles`, after
the heights, the ends and the carried stretches above, before the
corners and the overlaps). 5 cm is a chosen value: the drive check's own
step tolerance (`STEP_M`), a departure no wheel notices, and half the
median spread of a station's own returns (their 10th to 90th
percentile: 0.10 and 0.11 m on the two test places' decks). Free to
move: measured stations (on the deck or on the ground), joined ones and
the measured stations of a carried stretch. Held: a joint (a node other
deck ways share: its height is theirs too), a road's end (where the deck
meets its road), a carried stretch's last station (where it meets the
road), each run's two ends (the road's end and the carried stretch's last
station are always a run's end), and every guess (its height a rule's: a
road's end, a clearance raise, a transition at its class's grade, which
smoothing could steepen past it). A corner sharper than 5 cm can round (a
grade changing by several per cent at once: a fold, a deck end at a road
on another grade) stays as it is, and the check still finds it. How many
stations moved and the largest move are listed (`lists.smoothed`).

## Its line's corners

The map draws a road's line as straight pieces between its nodes, and a
slab drawn along it turns at each node at once: on the test places a node
turning 2° to 30° read as a radius of 11 to 250 m in the drive check
(its plan), against the class's minimum radius (road-limits.mjs: 70 m for
a ramp, 254 m for a motorway, from its design speed). A real road turns
on a curve. So **the slab follows its line with every corner rounded**: a
circular arc tangent to the two straight pieces, of the class's minimum
radius with `PLAN_MARGIN` (10 %) to spare, else the widest arc that fits.
An arc fits when it starts and ends within half of each piece (so two
arcs never meet) and short of a node another deck way shares (a joint or
a branch, where the other deck's end is fixed: a corner at such a node
itself stays sharp). Read along the deck's drawn line (its mapped line
with any stretch carried on along its roads, so the corner where a
carried stretch leaves the deck's line is rounded too). Each station
keeps its distance along the line and moves onto the arc, its height
unchanged; the deck's ends and every shared node stay on the mapped line.
The rows are meshed through the moved stations as before (What is drawn).

**How far it moves the deck.** A station on the arc moves off the map's
line at most at the corner itself, by R (sec(θ/2) − 1) for radius R and
turn θ (the arc lies inside the corner). That is capped at
`PLAN_MOVE_SHARE`, a quarter of the deck's width, so the map's line stays
within the slab's middle half (the drive check follows a slab carried
along a road only while its middle lies within a quarter width of the
road's line). A corner whose arc would move it further is **not
rounded**, and listed with the move and the cap; so is a corner at a node
another deck way shares (its end is fixed there). On the test places the
largest move was 0.79 and 1.02 m, on 12 m decks (cap 3 m).

**Which decks.** Every drawn deck, whatever its class and however its
height is known: the line is the map's either way. A footbridge's sharp
corner is held by the same cap: on a 2 m path an 88° corner at its widest
fitting radius (1.41 m) would move 0.55 m, past 0.5 m, and is listed, not
rounded.

**PLAN_MARGIN** (10 %) is a chosen value, not derived: the drawn arc is a
polygon of rows every 2 m (stations) read by the drive check over 5 m
chords, and a radius exactly at the class's minimum would read a hair
under it; 10 % was chosen and only that value measured (on the two test
places no rounded corner at the aimed radius fails plan).

What it cannot do, listed (`lists.corners`: the corners rounded, the
largest move, the radius aimed at, each corner the map draws tighter
than that with its turn, its radius and where, and each corner not
rounded with why): where the map's own
pieces are too short for the class's radius at the turn they make (a
loop ramp mapped in 6 m pieces turning 9° at each, a radius of about
35 m), the arc is that tighter one, and the drive check fails it for
plan. That is the map's line, not a corner of the drawing.

## Where two decks overlap

At a fork, a merge or two carriageways side by side, two decks' slabs
overlap in plan (each is drawn at its class's width, wider than the gap
between the two mapped lines), and each deck is measured along its own
line: at nearly one height, the two level slabs run through each other
(on the test places 0.05 to 0.30 m apart, 3 to 6 m between the lines).
The road there is one surface, so the rule is the same for every overlap:
**each slab's half facing the other is tilted across to the straight line
between the two decks' heights at their lines**, and both read one
surface where they overlap; each deck's own line keeps its height. The
heights are the decks' drawn tops (a station lifted onto the ground is
read there, What is drawn: two decks each lifted differently would
otherwise disagree by up to the lift). Read
at every drawn station: the nearest other deck's line on each side,
beside it (the direction to it at least `OVERLAP_ALONG_DEG`, 15°, off
the deck's own, and where its nearest point is the other line's first or
last at least `OVERLAP_END_DEG`, 60°, off: not the next way of one deck
running on ahead), farther than
`MESH_GAP_M` (0.5 m: at a shared node the two are one height already),
nearer than the two half widths, and with the two heights less than
`DECK_THICKNESS_M` apart (more is one deck over the other: stacked, not
overlapping, and untouched). The facing edge is tilted to the straight
line from the deck's height at its own line to the other's at the foot of
that edge on the other's line: at a fork whose ramp turns away, the
station's own foot reads the other deck where the edge is not (measured:
dropping this put six through-failures back at the second test place).
`OVERLAP_ALONG_DEG` (15°) is a chosen
value: the first rule read another deck as beside only within 30° of
square, and missed a ramp leaving a motorway at 30° at the second test
place (0.1 m through each other); 15° keeps only the next way of one deck
running straight on out, and was the one value measured. `OVERLAP_END_DEG`
(60°) is the harness's "runs on" angle (`CARRY_TURN_DEG`, the drive
check's `CONTINUE_DEG`): another line's end within 60° of the deck's
direction is a way running on from it, not beside it. The tilt is **capped at the class's
crossfall** (road-limits.mjs, less `TRANSITION_MARGIN`), together with any
tilt the station has already (an end's, above): what the cap leaves
between the slab and the other deck's line is listed, never hidden
(`lists.overlaps`: the other deck, the stations, the steepest tilt, and
where capped how many and how much is left; in the deck's text and one
console count), and the drive check still finds the two slabs through
each other there. Every height stays as planned; only the rows' tilt
across changes.

## A sidewalk beside its street

Where the map draws a street's sidewalk as a bridge of its own, both slabs
are drawn at their class's width, which leaves open air between them where
the real deck is one. The strip between the sidewalk's edge and the nearest
deck's is filled (`pipeline/lib/deck-joints.mjs`), as thick as a deck and
sloping from the one top to the other, where they run side by side:

- only from a way tagged `footway=sidewalk`, and only to a road: a path may be a bridge of its own;
- only on the side of the nearer road, which is its street: what stands off the other side is another bridge;
- only up to 8 m wide, and with the two tops at most 1 m apart (a deck at another level is passed over);
- never past another sidewalk or path, and never at a deck an artist's structure draws.

A retaining wall under the bridge ends below the strip as it does below a
deck.

The strip is inferred: the map says the sidewalk belongs to a street, not
how wide the deck is. Each is listed with its sidewalk (`lists.filled_to_street`:
the ways beside it, the length and the widest gap).

## What is drawn

A plain slab per deck: its top at the stations' heights (mitred at each; a
corner of 45° or more takes a station of its own, and the straight rows that
would run into its mitre are left out),
`DECK_THICKNESS_M` (1 m, a stated value, not measured) thick, its sides
and ends. Where the drawn ground stands at most `UNDER_GROUND_M` (0.3 m)
over a station's top, the slab is drawn `DRAW_OVER_GROUND_M` (5 cm) over
that ground, so the two do not fight for pixels, and the stations so
lifted are counted (`lifted_onto_ground`). Where it stands higher, the
slab is drawn at its own height (under the drawn ground) and listed with
both numbers (`under_ground`); for a measured deck the finder ranks it as
a measured fault. A height is never changed silently. Only the freeway pass above
adds provisional members under the slab. Each deck's slab is meshed in pieces between
its rows, then cut on the T0 tiles' sides as the ground is (the owner,
2026-12-03; docs/TILES3D_DECISIONS.md D24; decks.mjs `clipSolidToRect`):
every part goes to the tile holding it (T0 and T1, T0 colliding: walkable
and drivable), its cell (T2) and its blocks (T3 and T4), in the tiles'
`decks` node (docs/TILES3D_FORMAT.md), so neighbouring tiles' parts meet
on their shared side at the same points. The game draws and collides them as it does
a piece's solids.

The slab's rows: each piece of a slab cut at a tile's side is meshed from
the whole part (its rows' turns read across the cut), so neighbouring
pieces meet row on row; a station within `MESH_GAP_M` (0.5 m) of the
last one kept (a crossing's or a joint's beside a regular one) makes no
row of its own, and a row that would cross the one before it (a tight
turn's inside) is left out: rows that close, turned apart, fold the slab
and open a crack beside the fold. Where two deck ways meet end to end at
a node only they share, both slabs end on one row there, square to the
direction from the one's last station before the node to the other's
first after it, so they meet edge to edge. The drive check
(docs/DRIVE-CHECK.md) judges the result.

## A deck across a way

Where a deck as planned would leave less room under its slab than a drawn
way's clearance (its `maxheight` tag, else the guess rule's 4.5 m over a
vehicle road, 2.5 m on foot) where that way crosses under it, a road the
guess rule could not raise it clear of, or a building passage (which
raises no deck: docs/SHAPES.md, Ways through buildings), the conflict is
a failure of the build naming both ways (`todo.json` `passages`
`under_decks` for a passage). A deck whose height is a guess is then not
drawn (status `not_drawn`, its why saying so): drawing less and listing
more, rather than a slab left standing across the road. A measured deck
stays drawn as measured. Nothing is raised either way. Over a passage
this is decided from the map before the fit
(`guessedDecksOverPassages`): a guessed deck crossing over a drawn
passage is not drawn whatever its guess (a passage moves no deck, so the
guess rule cannot raise it clear), and nothing is graded as covered by
it: a way is covered only by what is drawn. Over a road it can only be
found once the deck is planned, after the fit; a guessed deck dropped
then says that the way under it was graded as covered by it. The drive check
reads a slab over a road, or standing through it, as every check does
(docs/DRIVE-CHECK.md, `clearanceOver`).

A deck end whose way it met is no longer drawn on the ground (a way the
map puts above the ground inside a drawn building: docs/SHAPES.md, rule
f) meets no road; the end's join (`lists.joins`) and the end itself
(`lists.ends`) name that way and why (`ways_not_drawn`), so a change in
the end's height is explained.

## The ground under a deck

Never one rule for every deck: whole neighbourhoods can lie under a
freeway. Point by point:

- Where the derive step read ground returns, the survey is that ground,
  and stands.
- Where it read none, the survey is its interpolation, and stands too,
  unless it **provably rises towards the deck**: along a ground road that
  passes under a deck (a covered stretch, docs/GRADING.md), a run of its
  centre line with no ground return, bounded both sides by measured
  ground, where the survey rises more than `SMEAR_M` (1 m) over the
  straight line between the survey at the two bounding points, with a
  drawn deck over the survey along the run. That is a **smear** (the deck,
  or its banks, carried into the bare-earth survey). There the line
  through the measured ground replaces the survey as what the ground is
  judged against: a cut into the smear, down to the line, is not a large
  move; a cut past the line counts by how far it goes under it; a fill,
  and ground left as surveyed, as before (ground-field.mjs `judged`). It
  applies along the road's half width and the brush's reach. Every smear
  is listed with both numbers (the survey, the line, the ground drawn,
  the deck over it) as a guess: the ground under the deck was not seen.
- Without a decks file nothing under a deck is judged differently; the
  finder marks such ground findings "less sure", as before.

The ground drawn is the build's as before: the drawn road under a smear
already follows its own grade (covered.mjs); the rule changes what the
ground is judged against, not the field.

## The lists

- **todo.json `decks`**: the survey and files, every structure way (its
  status: `measured`, `guess`, `on_ground`, `not_drawn`, and why), its
  measurement (read or not and why, its stations, the trust failures),
  its shares (measured, on the ground, joined, at a road's end, guess),
  its drawn length, the most it stands over the ground, its ends (their
  heights, how far over the ground, the roads they join or do not, the
  measured height let go there; each end is an end of the deck, a joint
  with another deck way, or the place's edge), the ways under it with the
  underside's clearance
  over each, and `needs_design`: **"unsupported"** for every deck that
  stands more than `UNSUPPORTED_M` (2 m) over the ground (provisional members still
  need design), **"landmark"** for a declared landmark. Every end of a deck
  (not a joint, not the place's edge) standing more than `END_ABOVE_M`
  (0.5 m) over the ground is listed as "deck end above ground by X m": no
  abutment is drawn. Where the clearance raise could not be met drivably,
  which gave way and by how much (`raise`); joint steps; the drawn ground
  over its top (`under_ground`); the count of stations drawn on the
  ground (within `UNDER_GROUND_M` under it, or less than 0.05 m over it:
  `lifted_onto_ground`, also in its text); the steepest grade drawn, and
  past `DECK_GRADE` (0.15) **too steep** (`too_steep`, in its text too):
  the drop over its length, what holds the stations either side (measured
  or joined both, or not), how many stretches are past it, and the other
  deck ways meeting it within `END_BLEND_M` of it ("stations near a branch
  may read the neighbouring deck": two ramps branching over one another
  leave both decks' returns in each one's strip near the branch). Nothing
  is smoothed past `SMOOTH_M`: the measured heights are drawn within 5 cm
  of what they are (The profile within its measurement). A guess whose
  measurement was read but not used says why (no deck at any station; or
  the ground at its stations, but fewer than `ON_GROUND_MIN_STATIONS` for
  "on the ground"). The smears, each with its numbers. One line per deck
  on the console, and a count.
- **Where it meets its roads**: `lists.joins`, one an end (above, Where
  a deck meets its road), and `carried_m`, the metres carried on along
  its roads (not in its drawn length or shares).
- **The bridge spots** (`bridge_end`) say how their ways are drawn, and
  at how many ends the deck takes the road's height, how many are carried
  on along the road and how many are not joined.
- **An end in mid-air** (`ends-in-air.mjs`): a drawn deck's end more than 1.5 m
  over dry ground where the map goes on, with no building, flight of stairs, piece or other deck
  within 1 m to go on to, and no structure file that draws it. Its `bridge_end` spot fails the build until accepted.
- **The finder** (docs/SUSPECTS.md, Decks): one entry per deck, and one
  `deck_end` per end carried or not joined (not joined on a measured deck
  a measured fault ranked by how far apart they stand; carried, measured
  or guessed, a flag); measured faults ranked by size (the ground over a measured
  top, a clearance short under a measured deck, a road's end far off the
  measured deck; a measured deck too steep between measured or joined
  stations), guesses and needs design flags (and too steep elsewhere).

## A landmark

A bridge a place wants designed later (its towers, its cables) is
declared with a folder `deck.<map key>` in the smallest square holding
the complete mapped line before clipping. Include `coverage.json` when
the line touches multiple T2 cells. For example, `decision.json` can contain

```json
{ "spot": "deck:w123", "decision": "landmark", "reason": "the island's suspension bridge, its own design later", "date": "2026-11-17" }
```

The build still draws its measured plain deck and lists it under
"landmark, needs design". A landmark on a way the build does not draw as a
deck fails the build; so does a deck folder holding another decision.

## A hand deck profile

A deck way the survey cannot measure (a lower deck under an upper one: A
way hidden under a deck) may be given its heights by hand: a file in the
world tree, one a way,
`<square>/decks/<its map key>/profile.json` in the smallest grid
square containing its complete map line. Include the source `frame.json`
and, for multiple cells, `coverage.json` as specified in [WORLD.md](WORLD.md).
A way has one profile. Its body follows.

```json
{ "format": "world-harness/deck-profile", "version": 1, "way": "w123",
  "line_digest": "sha256:…",
  "stations": [[0, 33.03, "measured", "its own surface beside the deck"], [2, 33.09, "guess", "the deck's top less 8.6 m"]],
  "sources": ["who made it, when, from what"] }
```

Each station is `[s, z, evidence, basis]`: `s` metres along the way's
line from its first node (the derive step's stationing), `z` its height
in the survey's datum, `evidence` one of `measured`, `seen`, `guess`
(docs/TERMINOLOGY.md), `basis` how it is known, in words.

**This is a second input path for a deck's heights**, beside the derive
step's reading. It exists for ways the reader cannot measure, and is
removed when a reader that separates stacked decks exists
(SECOND-PATH(PHP-155); stacked decks: PHP-21).

**A ground road under a deck** (the owner, 2026-12-09: covered ground
roads get hand profiles, marked, and they are permanent, as in tunnels:
the one way to give such a road its heights, not part of the second path
above, which covers profiles on decks a reader could later measure): a
way the map draws on the ground (no bridge, tunnel or other structure tag)
may have a profile where a deck way on a higher layer lies over it (a
station of it in the place under that deck as the hidden rule says,
decks.mjs `underDeck`: within its drawn half width, in a covered run that
does not run onto the deck at a node they share; a road only meeting the
deck at its end node is not under it). With one it is a structure way
(structures.mjs `findStructures`, reason `profile`, `structure:
"profile"` in todo.json `decks`): no ground ribbon is drawn for it, the
fit does not read it (but where it lies on the ground at an end: below),
and it is planned and drawn as a deck from the
profile, meeting its neighbouring decks and roads at its ends as any
deck does. The derive step does not measure it (a ground road there), so
nothing is replaced. A profile on a ground road no deck covers is
refused by name: its heights are the ground's.

**Graded where it lies on the ground** (2026-12-11, the eastbound
on-ramp to the lower deck: with its profile the fit no longer held the
ground to it, and the ground beside it, its banks, rose into its room
over its measured stretch, 1.4 m over its slab): from each end of such a
way, or of an untagged approach with a profile (reason `approach`: a way
the map draws on the ground, a structure way only because it runs onto
one inside a bridge outline; 2026-12-12, the exit ramp at a fork under
an upper deck, 0.6 to 0.85 m under the survey there and left ungraded),
whose profile lies within [the survey − the move limit, the survey +
`DRAW_OVER_GROUND_M`] (the fit's own limit under the ground, the deck's
own "drawn on the ground" over it), the run of its stations inward while
they stay within it is graded (deck-profile.mjs `groundedRuns`): the fit
reads the profile there as its ground (level across it, as a covered
road's own grade is read), and the field holds the ground round it as
round any graded road (its ribbon's outline is road to the field; round
at the way's own ends, square where the run ends inside the way: past
there the road is its deck, and a round cap held the run's end height
half its width on, up to 2.7 m off a survey rising past the move limit
at the exit ramp's run end), so the ground in its room stands at it and
its deck is drawn on that ground. Nothing else changes: no ribbon is drawn for it, it is no
covered stretch, and the gate on the shipped roads does not read its own
lines and sections there, by its key (the road is not shipped there, its
deck is; counted, `gate.under_profiled_decks`). Every other road there is
read as anywhere: a street beside it whose edge stands over its cut is
undrivable, named (never a place left out). Only from an end: a profile crossing that
band mid-way (a raised way passing a bank) is not the road on the
ground; a way within it from both ends, raised between, is refused by
name. A profile deeper under the survey than the move limit is not
graded: the ground stands in its room and fails the build there (rule
(b), DRIVE-CHECK.md, See-through). Listed: fit.json `profiled`, and a
line in the build's output, `graded at its profile`.

**One source a way.** Where a way has a profile, the build reads it
instead of the way's derived reading, never merged with it: every deck
rule reads the profile's stations as that way's (deck-profile.mjs
`applyDeckProfiles`, before any of them). Its stations are stations of
the deck; between them, and past them to the way's ends, the heights are
straight between them, as between any held stations (The heights). The
derived reading it replaces is listed (`measurement.replaced`, beside
`measurement.source: "profile"` and the profile's counts by evidence,
todo.json `decks`; in the deck's text). The readings along the road
beyond the way's ends (Where a deck meets its road) are the road's, not
the way's, and stay read.

**Evidence to the harness's statuses**: `measured` is measured; `seen`
and `guess` are not measured by the survey: joined where they lie between
two of the profile's measured stations no more than `JOIN_MAX_M` (20 m)
apart (the joined rule, The heights), else a guess. Each station keeps its
evidence word. A guess is held at the profile's height, never smoothed or
raised (a clearance it cannot give is listed as given way, The
heights), and stays a guess in the shares, the text and the finder. Where a
road meets the way's end, the profile's stations stand as measured ones
do: within `END_JOIN_M` of the road the end takes the road's height and
the stations within `END_BLEND_M` are let go; farther, not joined, listed.
Its measured and joined stations are smoothed within `SMOOTH_M` as any
are (The profile within its measurement). The deck's status is
`measured` with any measured station, else `guess`.

**Measured geometry is never bent to hand geometry.** Where the derive
step truly measured the way in the place (a trusted deck station, or the
road measured on the ground; not a hidden station, which reads another
deck's top), the profile, straight between its stations, lies within
`STACKED_M` (1 m, the trust rules' one-level tolerance: two heights
within it are one surface) of that measurement, or the build is refused,
naming every such station with both heights.

**Refused by name**, the build stopped before anything is drawn (or, for
the file's own form, as the tree is read): the format or version not the
one read (`world-harness/deck-profile`, version 1); a field missing or
extra; evidence not one of the words; stations not strictly in order
along the way; no source; the folder not its way's; the way not a deck way
the build draws (a class drawn as nothing, a way the map no longer has),
or a ground road no deck on a higher layer covers; its line in the map not the one the profile was made on (its
`line_digest`, the decks files' `lineDigest`); a station outside the way
(before 0 or past its length); the way's stations in the place not
covered by the profile's (its first after the way's first in the place,
or its last before the way's last: a profile holds the way's end station,
off the 2 m grid or not, the joint where two ways' profiles meet); a truly measured station more than
`STACKED_M` from it.

## A structure file

A deck way a structure file bears (docs/STRUCTURES.md) is planned here
as any deck, at its own width, and its borne stations are drawn by the
structure's roadway, not by the build: listed with its plan's status, as
any deck, and with the file bearing it (`structure_file`) and who draws
which stations (`drawn_by`). One way to give a way a hand height: its
profile above. One way to mesh a road surface: `deckMesh`, run by the
build or by a structure.

## The inventory of structures

A place may state a public inventory of structures (docs/PLACE.md,
`structure_inventory`), fetched and pinned by its fetch step (docs/FETCH.md,
A public inventory of structures). The build reads it at its pin (another
file refuses the build, named) with its named reader and **lists** its
records against the decks; it draws nothing from it (pipeline/lib/
deck-inventory.mjs). It is the first of the owner's sources in order for
bridge and ramp structures (REFINING.md, Sources in priority order): public
map data and inventories, then the lidar and survey, then photos for an
artist, then invention by rule in the fill-in colour.

**What the inventory gives**, today the US National Bridge Inventory (the
reader `fhwa-nbi-delimited`, pipeline/lib/nbi.mjs; its layout checked on
the 2025 California file: its header names the record format's 118 items
and segments in order, then the download-only fields but "Washington
Headquarters Use"; 94 of its 25,975 records leave Item 106 blank, read as
not given, like 0000), per structure: one
point (Items 16 and 17; the coding guide puts it at "the beginning of the
bridge in the direction of the inventory or any other consistent point"),
its length (49), the spans in its main unit and its approach spans (45,
46), its longest span (48), its deck width out to out (52) and roadway
width curb to curb (51), the type of its main and approach spans (43, 44:
material and design, such as prestressed concrete continuous box girder),
the year built and reconstructed (27, 106), the lanes on it (28A), the
service on it (42A), whether it is one of a parallel pair (101), the
facility carried and the feature crossed (7, 6A). **What it does not:**
where its piers or bents stand, each span's length, its column or abutment
type, its barrier's kind (Item 36A says only whether a railing meets the
standard; not read), its deck's depth, a line or a bearing. A record is a
structure, not a map way: one record may cover many ways, one way several
records; and the inventory holds highway structures only (a footbridge of a
transit centre or a private one is not in it). **Its point states no
datum**: it is the one source the datum module lets through without one,
by its named exception (`UNSTATED_DATUM` in pipeline/lib/datum.mjs, the
owner's decision of 2026-12-04): "datum unstated, used only to match decks
to inventory records, at about 30 m". So it is used for nothing else; any
other source stating no datum is refused (docs/FETCH.md, Datums).

**The rule** (`matchInventory`). Decks are every structure way the build
treats as one (What is a deck), drawn or not, joined into **runs** where the
map splits a way end to end (a node that is an end of exactly two deck ways
and lies on no other, turning less than `CARRY_TURN_DEG`, 60°); a fork or a
merge ends a run. A record is **matched** when one run lies within
`INVENTORY_NEAR_M` (15 m) of its point and no other run lies within the
nearest's distance plus the margin, `AMBIGUITY_MARGIN_M` (8 m) or half the
record's deck width, whichever is larger (a deck that close may be the
record's, or on its deck: a street and its sidewalks), and its structure
length fits the run: at least the run's length less the larger of
`LENGTH_TOLERANCE_SHARE` (20 %) and `LENGTH_TOLERANCE_M` (10 m). Within
that tolerance either way it covers the whole run; on a longer run it
covers the ways every placing of the structure (its length, holding the
point, inside the run) shares, and always the way its point lies by; the
ways only some placing reaches are listed as `may_cover`, not matched. Two
runs or more within the margin: **ambiguous**, listed with each candidate,
its distance and whether its length fits, and given to none, not to the
nearer nor to the one whose length fits. None within 15 m, the one near it
too short (the structure runs on past where the run ends, said with why
it ends there: no deck way on, a fork or a merge, a turn sharper than
60°), or no structure length: **unmatched**, listed with why and the
nearest deck. 15 m is inclusive (a record at 15 m is near). A record is
listed when its point lies in the place or within 15 m of a deck; a record
with no readable position is listed as `unplaced`. A file with a header
and no record is refused, named: no inventory is listed as an empty one.

**How it was chosen**: the near distance from the coding guide's point and
the study's joined records (0.3 to 8.5 m from their ways; a point on the
edge of a 25 m deck lies 12.5 m from its middle); the margin on the
downtown place, where decks run 3 to 20 m apart (a bus ramp's record 1.2 m
from its busway and 13.4 m from a freeway ramp is the busway's; one 11.9 m
from a freeway and 16.3 m from the on-ramp it names is not known); a first
rule that gave a record to the run whose length fitted when the nearer was
too short gave the bus ramp's record to that freeway ramp, and was
dropped. Tried then, unchanged, on the island place. **Known weak points**:
every value above is chosen on these two places; **what it reads is not
compared**: a record's facility and service are not compared with the way, so a record near
one deck of another level can be matched to it; a structure the map splits
at a fork is too long for any run near it and stays unmatched; a street
and its sidewalks on one deck make its record ambiguous; one inventory
file a place (PHP-145).

**Listed** (todo.json `structure_inventory`; only for a place stating one):
the source (reader, publisher, URL, file, bytes, SHA-256, time fetched,
licence, credit); the rule's values; counts; per drawn deck (status
`measured` or `guess`) the records matched to it (each with its distance,
its distance along the run from its point, and the inventory's deck and
roadway widths, structure length, span counts, longest span, main and
approach types and years), the records it is a candidate of (`ambiguous`)
and those that may cover it, **the width it is drawn at and where that
comes from** (classify.mjs `structureWidth`: the map's `width` where it
reads as metres between 0.5 and 50, else its class's width,
`STRUCTURE_WIDTHS_M`, until PHP-141; the map's `lanes` is not read); every record listed, matched, ambiguous or
unmatched, with what it says; and **`width_disagrees`**: each drawn deck
whose drawn width differs from a matched record's deck width by more than
`WIDTH_TOLERANCE_SHARE` (20 %) of it, with both numbers. The console says
the counts, each disagreement and each ambiguous record. Its deck width is
the whole structure's: a record over a road and its sidewalks, or over two
carriageways, gives the deck's width, not one way's.

**On the two test places** (2026-11-27; the NBI's 2025 California file,
25,975 records, one with no readable position; numbers in the lead's data
folder, `world-test-plan/bridge-inventory/`). The island place (a full
build of this branch): 17 records listed, 5 matched (two ramps, each on
part of its run; three on one way the map says is under construction, not
drawn), 9 ambiguous (the bridge's double deck, ramps 2 to 6 m apart, a
street's sidewalks), 3 unmatched (one too long for the ways the map joins,
two over 15 m from any deck); of its 22 drawn decks 2 have a record, 14
only ambiguous ones, 6 none; 2 widths disagree: an off-ramp drawn 6 m, its
record 18 m; another ramp drawn 6 m, its record 9.1 m (the lidar read
9.0 m). The downtown place (this branch's listing against the decks of an
earlier build of it, not a build of this branch): 13 listed, 4 matched, 5
ambiguous (the street whose deck is drawn 9 m and whose record says 24.9 m
among them: its record lies 1.8 m from a sidewalk and 12.6 m from the
street), 4 unmatched (three structures the map splits at forks, one 29 m
from any deck); of its 64 drawn decks 7 have a record, 12 only ambiguous
ones, 45 none; 7 widths disagree: four ways of one off-ramp drawn 6 m, its
record 12 m; two bus ramps drawn 6 m, 7.6 m; a freeway way drawn 12 m
whose matched record is a bus storage ramp's 8.5 m (a record of another
level, likely matched wrongly: what it reads is not compared, above). So
the rule gives a record to few decks, and lists the rest: the first branch
to draw from it starts by resolving the ambiguous ones.

**Nothing drawn changes**: with and without an inventory, every tile, the
world and the drive check are the same bytes (tests/deck-inventory-build.test.mjs;
the build's timings differ between any two builds); measured on the island
place, its 580 tiles and every other file but the timings the same bytes
as main's build, its todo.json the same but for `structure_inventory`, its
world tree's lists the same.

**What follows**, each its own branch, in the owner's order of sources:
deck widths from the inventory where a deck has a record and from the
lidar's edges where a deck stands alone (PHP-141); side barriers from the
lidar (PHP-142); piers at mapped locations only (Freeway edges, undersides and mapped piers); landmark structures by an artist from photos (ROADMAP.md).

## What changes for a place

- **No structure way**: nothing; no `decks` in todo.json, every tile's
  decks section a count of 0 (version 10, the one layout).
- **Structure ways and no decks file**: every deck drawn by the guess rule
  (where there was a gap), listed as a guess and, where it stands over
  the ground, unsupported; the bridge spots say so; nothing is judged
  differently under them. What this change does there: a guessed deck
  raised over a way under it falls at its class's grade (not 15 % for
  every class), and a road end it cannot reach at that grade is let go and
  carried on along its road (a guessed transition, its road's ribbon left
  out under it); every deck lists its joins (`lists.joins`, `carried_m`)
  and its ends' words; the drive check reads approaches on through way
  splits (Routes, docs/DRIVE-CHECK.md). A deck with no way under it is
  drawn as before.
- **A decks file of another method than 5** (1 to 4, derived before
  2026-12-05): the build stops, naming the file and the command that
  derives the decks again. Of method 4 (and 5): each stretch between two decks
  the survey measures as one clean deck, one drivable run with both, is drawn
  as a measured deck (The heights, Between two decks), its neighbours'
  ends joints with it.
- **A hand deck profile** (`<square>/decks/<way>/profile.json`): that
  way's heights from it, the derived reading it replaces listed (A hand
  deck profile).
- **An inventory of structures** (`structure_inventory`): listed against
  the decks (The inventory of structures); nothing drawn changes. Without
  one, nothing is listed and todo.json has no `structure_inventory`.
- **A decks file**: the measured decks, the ground roads, the smears.
  Where the place's roof heights were measured on another survey than its
  decks, the build says so (todo.json `decks.survey_differs`).

## Not done

Left out of this change: retaining walls (a vertical
step in the ground, which the field cannot hold yet: docs/HANDOFF.md),
separating stacked decks, surveys without a deck class, cutting a mapped
bridge into a ground road and a deck where the survey shows only its end
on the ground, a deck in a context cell (level 4 only), and judging ground
under a deck off a mapped way. Where a deck meets its road: smoothing a
transition's corners (the held profile rule), a deck end below its road, a
guessed deck steeper than its class between its two road ends, break lines
(a deck end running into a hillside may still fail the drive check), and
the construction ways.

Known limits of decided work (the work: PHP-75, PHP-137, PHP-141 to
PHP-144): at a mapped bridge's end the deck takes the road's height
(The heights), which bends measured decks by up to about 0.5 m against the
yield order (AGENTS.md, Guardrails; measured 2026-11-26: on a city's downtown 6 of 15
joined ends by more than 0.1 m, at most 0.41 m; on a small place 4 of 9, at
most 0.48 m); a carried deck ends in a listed step; side barriers are inferred on exposed freeway edges, and end walls
are missing; a deck is drawn at its class's width, which the
inventory of structures shows wrong by up to two to three times (The
inventory of structures). That width is a second path, kept until PHP-141
(the owner, 2026-12-10): a ground road is drawn by the lane rule
(docs/CHUNK_FORMAT.md, Road widths), a deck way, the strip its survey is
read in, and the road read beyond a deck's end or between two decks
(decks.mjs `roadNetwork`) at the class's width as before (classify.mjs
`structureWidth`, `STRUCTURE_WIDTHS_M`); so where a deck meets its road
the two may differ in width (the joints accepted on 2026-11-30). It goes
when PHP-141 reads deck widths from the inventory and the survey.
The Bay Bridge's decks are drawn at their inventory roadway widths by a
structure file (places `849V/structures/bay-bridge-decks`: 17.7 m a level
west, 24 m a deck east; the owner's choice of 2026-12-09, a structure file
for the bridge's width; its lower levels under the upper, u_m measured
from the map), so the class width there is only the plan's and the reading
strip's. Every other deck keeps the class width: PHP-141 stays open for them
(Board msg_5882fb32 drew the Bay Bridge only, by the owner's structure-file
path; the rule reading a deck's width from the inventory and the survey is
not built), and this second path goes when that rule lands.

A known limit: a deck whose height is a guess (no measured deck station
read for it) that crosses over a drawn street-level building passage is
not drawn (A deck across a way, `guessedDecksOverPassages`). It is listed
as a failure of the build naming both ways (`todo.json` `passages`
`under_decks`), so it is visible, not silently dropped. In a place with
no measured deck data at all, every deck is a guess, so a real footbridge
over a building passage would be missing from the world. No fix is
planned yet: it needs a rule for a deck's height over a passage that does
not depend on measured data.

## On the two test places: overlaps, corners, the profile

Measured 2026-11-24 (branch `fix/decks-drive`; each rule's last stage
rebuilt on both test places, numbers in the places' work folder, outside
the repository). Bridges failing the drive check, before and after each
rule in turn, first place / second place: before 10 of 22 / 30 of 33;
overlaps one surface 9 / 28; the plan's edges read to 2 mm (the check)
9 / 28; corners rounded 8 / 24; the profile within 5 cm 10 / 25 (five
bridges at 0.05 m through: the overlap read the planned tops, not the
lifted ones); the feet and inches
parser 10 / 25; diverging decks read at their own feet 10 / 21; at the
drawn (lifted) tops 8 / 21. The builds' own failures are unchanged (6 /
30 and the gate's 12 readings).

What is left is listed per bridge in the build's drive check; by
mechanism: a deck end level across against a road tilted across (the
road's ground past its crossfall at most of them: a rule for the ground at
a deck's end, not done); a road continuing a deck that the map does not
tag as a structure while the survey shows it elevated, 8 to 21 m over the
ground road (the measured run stops at a junction or a node; such a road
between two decks is drawn as a deck since: The heights, Between two
decks); the map's
line turning tighter than its class's radius (a loop ramp in short
pieces, a 30 degree kink 16 m after a fork); two decks side by side
0.3 m apart 2.75 m apart (11 % across, past any crossfall); the
graded ground road judged within 40 m of a bridge; folds where a ramp's
stations read the deck it branches under; guessed footbridges ending in
the air; building boxes over roads under a deck.

## On the first test place

**Where a deck meets its road** (2026-11-17, branch `phase2t/deck-ends`;
numbers and pictures in the place's work folder, outside the repository).
Of the ten deck ends a ground road meets in the place:

- **With the decks files derived again (method 2)**: nine joined at the
  road's height as before (five where the deck's returns begin a few
  metres in at the ground's height, three on an embankment, one footbridge);
  **the short ramp's end**, 5.06 m over its road, is carried on 33.3 m
  along it: the survey's deck running on 30 m beyond the map's bridge
  (52.1 down to 48.7 m, steepest 12 %), then 3.3 m guessed at 11.8 %, to
  meet the road at 48.3 m. The drive check no longer finds its 5.06 m
  step (its other changes in docs/DRIVE-CHECK.md). 31 of the build's 571
  tiles change (that stretch, and the decks' ends tilted to their roads,
  at every level); the drawn ground within 30 m of the stretch moves at
  most 4 cm (the ribbon's tighter meshing gone).
- **With the method-1 files (no readings beyond)**: the same end is
  carried on by the map-only transition, 31.8 m at 11.8 % from 52.08 m.
- **Map only (no decks file)**: every deck a guess; the short ramp's
  guess, raised to clear the ramp under it, cannot fall to its road's
  height at its class's grade: its end is let go at 51.6 m and carried on
  28.9 m (main drew it falling 40 % to the road, and short of the
  clearance by 0.41 m). The other nine ends join, as before.
- Where the road the deck meets is tilted across (at the short ramp about
  1 m over its 6 m width: the embankment's edge), a level end stood up to
  0.77 m over one edge of the road and 0.25 m under the other. Read
  through its edges, the ten ends' roads are tilted 0.2 to 14 % across
  (17 % at the map-only carried end); seven past their class's cap (6 %
  for five roads, 1:48 for two footbridges), and four with both edges below
  the middle (in part a crown, not followed). With the tilt capped
  (2026-11-18, branch `phase2u/deck-end-limits`), seven ends' faces are
  left past `END_FACE_M`, listed with their numbers (survey build; the
  slab over the road at one edge): the short ramp's carried end 0.39 m
  (crossfall 11 %; 0.60 m map only, 17 %), its start 0.60 m (14 %), the
  long trail's footbridge end 0.19 m (a path), the fork's ramp end 0.14 m
  (8 %), a ramp off the lower deck 0.12 m (8 %), the abutment-walled ramp
  0.25 m (both edges below its middle: no tilt), the ramp beside the trail
  0.15 m (9 %). The uncapped tilt of the branch before left them within
  0.05 m, by tilting slabs up to 17 % across. The drive check holds every
  slab to its class's crossfall now, and fails those ends' edges as steps.
- The carried slab follows its road's polyline: at the short ramp the road
  turns at a vertex at a radius of 39.7 m, under its class's 43.9 m, and
  the drive check fails it for plan.

The study (2026-11-16, branch `study/decks`) and this build's run
(2026-11-17) are in the place's notes, outside the repository. In short:

- **What the survey holds.** Along 30 structure ways, 2,140 stations in
  the place; 1,856 with a deck return. Where the scanner saw under a
  deck, the bare-earth survey is that ground (median 0.09 m off); where it
  did not, an interpolation, harmless in 9 of 10 stretches under a deck
  along a road, and once a smear of over 6 m under a low ramp.
- **The run** (a full build, 2026-11-17, after the review's fixes): 42
  structure ways; 20 measured, 2 a guess (a 6 m and a 2 m footbridge with
  no deck in the survey, both between ground roads; the 2 m one has the
  ground at both its stations, below the 5-station minimum for "on the
  ground", and says so), none on the ground,
  20 not drawn (7 `highway=construction`, 6 of them with a built deck in
  the survey, flagged; 12 outside the place; 1 with one station in it).
  3.5 km of deck drawn: 88 % of it measured, 5 % measured on the ground,
  4 % joined, 0.5 % at a road's end, 2 % a guess. Stations not trusted:
  24 stacked, 12 with no deck return, 4 few returns, 1 spike, 1 with no
  returns. **Needs design: 20 decks, all unsupported** (standing 6 to
  56 m over the ground), no landmark declared. No guess raised, no joint
  step. 121 stations drawn on the ground within 0.3 m of it. One road
  end not joined (a ramp's, 5.1 m below the measured deck: the map's end
  of that ramp is not where it meets the ground); one deck (the long
  trail's) has the drawn ground 0.67 m over its top measured on the
  ground at 2 stations near its end; 1 end of a deck listed above the
  ground; 7 ends at the place's edge. One smear (6.1 m) under a low ramp: judged
  against the measured ground, that road spot falls from 6.8 m to 5.1 m
  and still fails: the rest is the road's brush cutting the banks under
  the deck's edges, a wall (docs/HANDOFF.md). The other five failing
  spots (a bridge's end beside an abutment wall, four retaining walls)
  are walls and unchanged. Four drawn decks are steeper than drivable
  somewhere. The worst is where two ramps branch over one another: the
  lower ramp's first stations read the upper ramp's deck (60 m against its
  own 51.7 m), the trust rules drop them, and its fall to its own deck
  lands between guessed stations, 2.76 m over 2 m; the upper ramp's last
  stations, near the same branch, rise 0.61 m over 2 m between measured
  ones. Both say the branch ("stations near a branch may read the
  neighbouring deck"); nothing is smoothed. The finder lists 34 deck
  findings (29 suspects once joined): **4 measured faults**, ranked by
  size (the end not joined, 5.057 m, first of all the finder's measured
  faults; the ground 0.673 m over the long trail's top measured on the
  ground; the upper ramp too steep by 0.31 m; the trail too steep by
  0.001 m at a grade of 0.151); the rest are flags (25 suspects: the 20
  decks needing design, the 6 unfinished ways built in the survey, and
  too steep between guesses on the lower ramp and on the long viaduct
  among its stacked stations; nearby ones of a kind joined).
