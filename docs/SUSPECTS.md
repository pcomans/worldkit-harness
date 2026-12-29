# Suspects: where the drawn world is likely wrong

Problems are allowed; hidden problems are not. The build fails on what it
can judge itself (its unsolved spots, docs/GRADING.md; its checks). Much of
what is wrong with a drawn world it cannot judge: a road the fit lifted a
metre and a half, a building drawn 67 m tall over a podium the map says has
five storeys, a flight of steps drawn as a ramp. The suspect finder looks
for such places by **measurement** (no photo, no model) and lists them. The
top of its lists is where a person, or a judge model, looks first, with a
picture of the game beside a dated photo (docs/SHOOTOUTS.md, rule 9).

Suspects **never fail a build**. They are a separate kind from the build's
spots: a spot is something the build knows it did not solve and fails on
until it is decided; a suspect is a place where a measurement says the drawn
world may be wrong. Suspects need no decision files.

**Nothing found is dropped.** Every finding lands in exactly one of three
classes and is listed, with its numbers, in the list of the cell it lies
in; each summary counts every class, names per family every measured
finding at or above the family's stated size (and at least ten) and the
largest it does not show, and names, per stage item and per declaration,
the largest few:

- **ranked**: nothing covers it;
- **explained**: a declaration covers it (a piece's declared move, an
  accept's patch, a decision), listed with its own numbers and the
  declaration that covers it;
- **set apart**: the declared stage says it is known to be missing, listed
  with its size and the stage item that answers it.

A size that is not measured (a nominal stand-in) is said to be a guess
wherever it is shown, and is never ranked among measured sizes. A **flag**
(a fence's gap in the map, below) has a measured length but is not known
to be a fault: it is said to be "worth a look, not known to be a fault",
listed with the guesses, never ranked among measured faults, and fails
nothing. A ground finding read against the survey under or beside a mapped
deck is measured but **less sure** (Less sure under a deck, below): marked
so wherever it is shown, and ranked by its size with every other finding.

## Running it

```
node pipeline/suspects.mjs <place.json> <build-dir> [--world=<tree>]
  [--stage=<file>] [--signals=1,2,3,4,5] [--no-explain] [--set=<name>=<value>,...]
```

`<build-dir>` is the output of `pipeline/build-slice.mjs` for the place.
The finder runs after the build, as a command of its own:

- **It reads what the game draws.** It decodes the level-0 tiles as the
  game reads them (tests/reader.mjs, the format's reference reader), so
  every height it compares is the shipped one.
- **It cannot fail or slow the build.** It runs after the build has exited.
- **It is quick to run again** (about 2 s on the first test place, against
  a full build of 13 to 20 minutes), so thresholds and the stage can be
  changed and the lists read again without a build.

What it costs: a list is as fresh as the build it read. Each list names the
build it came from: a digest of its `todo.json`, `world.json` and every
coverage file and block index, which name every tile by its content's hash,
so a build that changes only geometry is another build. The build itself
computes the same identity and, when it writes its own lists into the
tree, marks every cell's suspect list from another build **STALE** in the
list itself (its pair rewritten whole from its own JSON with a `stale`
field, its Markdown opening with a STALE line), prints how many and which
cells, and recomputes the suspects' summaries with it: each list is then
marked STALE at the top of every summary above it ("these suspect lists
are from an older build; run the finder") and on each of its lines there. A summary also names every cell the current build
built that has no list. Run the finder after every full build; a cut-down
build lists the cells it built only.

The world tree (`--world`, by default the place's `world`, docs/WORLD.md)
gives it the pieces and accepts that explain moves, the declared stage
(`selections/<id>/stage.json`) and where to write the lists. A place
without a tree gets the flat list only; `--stage=<file>` gives such a place
a stage (with a tree, the selection's `stage.json` is the stage, and
`--stage` is refused). `--signals` picks the signals to run, `--no-explain`
lets no declaration explain anything (every finding is then ranked or set
apart), and `--set` changes a threshold (the table below). It exits 1 when a
list is edited by hand (it is not overwritten) or a cell's list is missing;
otherwise 0.

**Older harness versions refuse the tree.** A tree holding `stage.json` or
suspect lists is refused by every harness version before this one ("not a
file of the tree"): their scan does not know these files. Do not run the
finder on a shared tree until this change is merged into every harness
version that builds from that tree; run it on a copy until then.

## The signals

Every signal compares what is drawn with something independent of the
drawing: the survey, the map's tags, plain limits on shapes, the survey's
measured roofs, or the build's own lists. Each finding has a **size**, in metres where it can be measured,
and a **score** that weighs its size by how much of it there is. Scores are
compared only within a family (Ranking, below).

### 1. The survey against the drawn ground

The drawn level-0 ground (every ground triangle of every full cell's
quarters: terrain, roads, areas, the place's water) is sampled at the
survey's own grid vertices and compared with the bare-earth survey there.
Every connected patch of vertices more than `ground_m` (0.5 m) off the
survey is one finding: its peak (signed: + drawn above the survey), its
area and its excess volume. Score: the peak times √(area / 25 m²), at most
the peak.

Left out, and said here: vertices under a drawn building (hidden by it),
and the ground outside the place's outline (`sea:outside`, which the build
flattens to the water level whatever the survey has: the place's outline
is its own declaration).

**Declarations.** A vertex whose move a declaration covers is not dropped:
its patches are listed as **explained**, each with its own numbers and the
declaration (in a piece's footprint, a move up to the piece's declared
`max_move_m` with its tolerance; in an accepted patch's box grown by 1 m, a
move up to the accept's `size_m` with its margin). A vertex past its
allowance is not explained: its patch is ranked. The graded roads' own
moves are not declarations: the place's `max_move_m` is a limit, not an
explanation, so a road the fit lifts 1.5 m is a ranked finding of 1.5 m.

**Surface heights (roofs, trees).** The bare-earth survey has the canopy
and buildings taken out. A place's roofs are measured once from its
survey's point cloud by the derive step (docs/HEIGHTS.md); the finder reads
the build's list of those measurements (signal 4). Trees and other drawn
tops are not compared.

### 2. The map: what it says is special, drawn as plain ground or a plain box

A list of tags that say something is not plain ground or not a plain box
(`SPECIAL_TAGS` in pipeline/lib/suspects.mjs): `tunnel`, `bridge`, `layer`
other than 0, `covered`, `embankment`, `cutting`, `location` (underground,
on a roof, …), `highway=steps` and `highway=construction`, `man_made=*`,
`building:part`, `roof:shape` other than flat, `min_height`,
`building:min_level`, `railway=*` (but abandoned and the like) and
`natural=cliff`. A tag missing from this list is never asked about.

**Whether the build acts on a tag is read from its code**: each feature
with such a tag is drawn as the build would draw it with the tag and
without it (`classify.mjs` and `slice-draws.mjs`, the one function the
build sorts its features with; a building's height by `buildingHeight`).
When the two are the same, the build does not act on that tag there: a
`map_tag_not_drawn`. A way the build leaves as a gap because it is a
structure (a bridge, a tunnel, a deck, an approach, a parapet:
structures.mjs; a way left out for its tunnel tag) and a `man_made=bridge`
or `man_made=tunnel` outline (its own tags, its layer, belonging to it) are
a `structure_not_drawn`. A tag that changes what is drawn (a building's
height, a road made a gap) is acted on and listed only as these.

Features of one tag and value within 2 m of each other are one group (a
bridge of many ways, a flight of steps in two ways); points are never
grouped with lines or areas. Every member of a group is measured, the group
is led by its worst, and each member's own number is listed:

- a bridge: from where its ends meet the ground roads down to the lowest
  drawn ground under it (an estimate of its deck's clearance: no deck
  height is mapped);
- a tunnel: at each mouth (an end on a ground road), the drawn ground 10 m
  inside over the mouth's: the face its opening is missing from; looked at
  from 15 m outside, into the mouth;
- steps: the drawn rise from one end to the other;
- an open way on another layer: how far it sags under the straight line
  between its ends, or bulges over it, is said in its text as a hint (what
  a deck or a covered way there might span); it is **not** a measured size
  (a deck over flat ground reads 0), so the way's size is nominal and can
  meet no stage limit;
- a building part, a tower and the like: its top over its foot by its tags
  (height, else levels at 3 m, over `min_height`) against the height of the
  drawn box round **a point inside it** (its centroid, or the middle of its
  largest triangle: its corners lie on the outline's edges, where a
  point-in-outline test gives no answer), or its whole top when nothing is
  drawn round it;
- a roof shape with a `roof:height`; a `min_height`.

An object drawn all the same (a box, a road, an area) whose tag only says
more of its shape is a detail, its size not measured. Anything else not
measured gets a nominal 0.5 m (0.2 for a point), said to be a guess.

**Fences with a gap in the map** (`barrier_gap`, a flag). A fence, wall or
hedge whose end stops `gap_min_m` (0.2 m) to `gap_max_m` (10 m) short of
something it seems to close on: its own other end (a loop left open; the
line at least four times as long as the gap), another barrier's free end,
or another barrier's line or a building's outline it heads for (the
nearest point of it within 45° of the way the end runs). An end that
touches another barrier or a building (within 5 cm) is closed. Not
findings, and counted on the console by why: a gap a mapped gate or
entrance lies in (within its half width and 0.5 m), and a gap a road, path
or steps cross or reach (within its half width). A barrier whose ends lead
to nothing within 10 m is an open line by design and is not asked about;
retaining walls and guard rails are never asked about (they hold up a bank
or line a road), only met. Each finding gives the gap's length, measured,
and says plainly that whether it is a fault is **not known**: a fence along
a cliff may be left open on purpose. It is never ranked among measured
faults and fails nothing; a stage may answer it outright (`any_size`),
never by a size.

**This is the gap in the map data itself**: the map's line ends there. A
gap **our build** makes in a barrier is another kind, measured and ranked
(`barrier_cut`, signal 3, below).

**Building heights.** Each drawn building's height against its tags': a
height that is not the tags' (`building_height_differs`) is a fault of the
build. A box the build's never-buried net lifted (its entry in the build's
`todo.json` `buildings_lifted`, docs/CHUNK_FORMAT.md, `building`) is
compared by its **given** height: the height the net started from must be
the tags', and the drawn box the one the net says (its lifted roof over its
lowest ground); the lift itself is no difference, so the net never makes
this kind fire. A box taller than its tags that the build lists no lift for
is a difference (a silent override), and so is a lifted box drawn at
another height than the net's; a height tag and a level count more than a storey (3 m) apart
(`building_heights_disagree`) is the map disagreeing with itself, the box
following the height tag. Score: the difference; for the map against itself
half of it, a quarter where the storeys would be taller than 3 m (halls and
hangars have tall storeys). A drawn building is named by its footprint,
every point of every ring to the millimetre; one footprint shared by two
map buildings names neither, and the finder says so.

### 3. Shapes on the drawn geometry

- **Steep roads** (`road_steep`): along each drawn vehicle road, sampled
  every metre, the grade over a 10 m window (`grade_base_m`) and over a
  4 m one (`grade_short_m`, for a short hump the long window averages
  away), past `road_grade` (0.15); the window whose excess over the bound,
  as height over its length, is the larger counts. One finding per run past
  the bound, at its worst.
- **Roads tilted across** (`road_tilted`): every 2 m along it, the tilt
  between its two edges (a quarter metre in from each) past `crossfall`
  (0.08).
  For both, the survey's own grade or tilt there is given; where the survey
  is as steep (within 0.03), the drawn road may be right and the finding
  counts half. Score: the excess as height over the window or the width,
  times √(length over / window), at most once.
- **Steps the survey does not have** (`ground_step`): neighbouring grid
  vertices between which the drawn ground is steeper than `step_slope`
  (1 in 1, pieces.mjs `STEP_SLOPE`) and at least `step_m` (0.5) a metre
  steeper than the survey. A step both of whose vertices lie in one
  declaration's reach, no taller than the move it declares there, is
  listed as explained by it, with its size; a taller one is ranked. Score:
  the excess times √(vertices / 10), at most once.
- **A building's foot buried** (`building_buried`):
  every metre round each drawn building, 0.25 m outside its wall: the
  drawn ground raised more than `bury_m` (1 m) over the survey (the wall's
  foot buried), along at least 2 m. (A wall foot over the drawn ground,
  `building_floats`, was a kind until the owner unshipped it, 2026-12-12.) Inside the outline
  (at the points read inside it, below), ground raised more than `bury_m`
  over the survey and standing over the roof counts to `building_buried`
  too, and a ground so raised over the roof is said, with how far over it
  stands and the box's height. Score: the peak times √(length / 4 m), at
  most once.
- **A building not fitting its ground** (`ground_over_building`): the
  drawn ground standing more than `over_roof_m` (0.25 m) over its flat
  roof, inside its outline or outside its walls, or reaching more than
  `cover_share` (half) of the way up the drawn box from outside (and at
  least `bury_m`, 1 m). Read inside at the grid's own vertices at least
  0.25 m from every edge (a vertex on an edge or a corner is never read: a
  point-in-outline test there gives no answer, and an earlier false
  finding came from such lookups), or at one point well inside it when it
  holds none; outside, every metre round each wall, 0.25 m out. One
  finding per building, along at least two such points. **Its size**: how
  far up the box the ground reaches at its worst point, in metres over the
  box's foot; past the box's height it is over the roof, and the text says
  so with the box's height. **Its cause is named from the numbers**, all
  kept: the drawn ground there against the survey (`ground_minus_survey_m`),
  the survey's rise across the footprint (`footprint_rise_m`) and how far
  the box's foot lies under the survey's lowest point of it
  (`foot_under_ground_m`):
  - `slope`: the ground is the survey's (within `ground_m`, 0.5 m), and
    the box, its foot on the lowest point of its footprint and its roof
    flat, sits on a slope the survey has: "does not fit its slope; the
    cause is how the box is placed, not the ground";
  - `box_sunk`: the ground is the survey's, and the box's foot lies more
    than 0.5 m under its lowest point: "set into the ground";
  - `ground_moved`: the ground lies more than 0.5 m (and at most `bury_m`)
    off the survey there, said with how much;
  - `unknown`: the survey has no data at the worst point; said so.

  Where the box's foot is against the survey's lowest point of its
  footprint is said as it is (on it, under it, or over it: the build
  places the box by its own sampling of the ground, which is not always
  the survey's lowest point).

  This kind reads the survey for its cause and for the hand-off below; its
  size is drawn data only. **One cause, one report**: a point where the
  ground lies more than `bury_m` over the survey is never this kind's; the
  ground was raised there, and `building_buried` reports it (beside the
  walls and over the roof inside, the roof said). So ground raised over a
  flat survey round and over a shed is one `building_buried` suspect.

  **The never-buried net.** The build lifts a box's roof where the uphill
  wall would be under half its given height, to the highest ground of its
  outline + half that height, or to the top the laser saw if that is lower
  (docs/CHUNK_FORMAT.md, `building`; docs/HEIGHTS.md), and lists
  each lift in `todo.json` `buildings_lifted` (and, in a tree, the cell
  lists, docs/WORLD.md). For a single inferred commercial storey
  without a measured top the minimum is 2.8 m. The finder reads the
  recorded lift in either case and keeps three things apart:
  - **a lifted building** is listed as **explained** by the net (its
    `explained_by` kind `net`, id `buildings_lifted:<key>`, pointing to the
    build's list), never ranked, with the drawn ground's numbers (how far
    up its box at its worst wall point, the share, along how many metres
    more than half) and the net's (`lifted`: its kind, the given height and
    where it came from, whether that is the map's, the lowest and highest
    ground, the given and drawn roofs, the lift) and the build's sentence.
    Every lifted building drawn in the cells read is listed, whether or not
    the drawn ground reaches half its box;
  - **a lifted box drawn elsewhere than the net recorded it** (its foot
    off the recorded lowest ground by more than 5 mm, after the tiles'
    own lower drawing of wall feet, or its roof off the recorded roof by
    more than half a tile step, 0.051 m) is ranked as this kind's fault,
    cause `box_off_net`, both numbers said: the lift does not explain a
    box the build drew somewhere else (a box sunk whole, its height
    right, is caught here and nowhere else);
  - **ground over a roof** stays a ranked measured fault, a lifted
    building's too (said with its lift: the net should leave none, so one
    is worth a look as a fault of the build, or ground inside the outline
    higher than the outline's);
  - **a wall mostly covered by ground on a building the net did not lift**
    (more than half: exactly half is what the net leaves, and not
    reported) is ranked as before, its cause named. After the net it
    comes from drawn ground off the outline's ground (moved, or read 0.25 m
    out on a steep slope), or from a lift the build did not list.

  A drawn building the finder cannot name by its footprint gets no lift
  from the list and is read as drawn. A build from before the net (its
  `todo.json` without `buildings_lifted`) is said to be one, and every box
  is read as drawn.
- **Barriers the build opened where it should not.** The build opens a
  barrier wherever a gate is mapped on it or a road, path or steps meet it
  (`barrierOpenings`). The finder reads the outcome (the barrier lines in
  the level-0 tiles against the map, every 0.25 m where the build built the
  ground; a sample farther than 0.1 m from every drawn barrier is not
  drawn) and reports a **measured fault** (`barrier_cut`, at least
  `cut_min_m`, 1 m) in two cases only:
  - a stretch not drawn where no gate is mapped and no way meets the
    barrier: its full length (a cut at a tile's side not joined, a dropped
    segment, a line clipped by another rule);
  - **a way lying along the barrier**: within the build's opening, the
    way's line stays within its half width and 0.5 m of the barrier for a
    continuous stretch at least max(3 m, twice its width) long, measured
    along the barrier, and the way does not go through it (below). The
    size is the metres of the opening not drawn over that stretch,
    worded "a way runs along this barrier for N m and the build opened M m
    of it". A way going through in the same opening has its own opening
    left out of the count, and is named.

  Every other way meeting the barrier is either not reported, or at most
  a flag. To tell them apart, the finder follows the way back from where
  it meets the barrier and on past it, along the ways joined at its nodes
  (a road split at the barrier's node is two ways; a way passing through a
  node goes on both ways), up to 100 m, until it runs clear of the barrier
  (farther than its half width and 0.5 m); its own line between its first
  and last meeting is read too. **Not reported** (counted on the console,
  by why, the ways named):
  - a **true crossing**: clear on both sides somewhere there, at any angle
    and however long its opening (in through one gate and out through
    another counts: it is clear on the far side between them);
  - a way that **ends on a mapped gate or entrance** on the barrier;
  - a way that **ends on the barrier where a drawn area goes on beyond**:
    an area the build draws (a garden, a parking lot, a paved square, …)
    holding the point just beyond the end and not the point just before it.
    A land-use outline (`LAND_USE` in classify.mjs: generic land use, yards, bare land) does not
    count: it says what the land is for, not that a way goes on;
  - a way that touches the barrier and leaves on the side it came from
    without lying along it;
  - a way not decided: followed 100 m without coming clear of the barrier.

  **Flags** (unmeasured, worth a look, never ranked with measured faults):
  - `barrier_opened_for_dead_end`: a way that ends on or just short of the
    barrier with no gate mapped there and no way or drawn area going on
    beyond, where the build still opened the barrier; its text says that
    whether this is wrong is not known;
  - `barrier_wide_opening`: an opening only for ways that go through,
    longer than their widths by more than `wide_opening_m` (10 m): a way
    crossing at a shallow angle. Not a fault.

  Gates are cut to their width and are never faults. Inside a piece's
  footprint a cut is explained by the piece, which replaces what stands
  there (docs/PIECES.md). The barriers family shows every cut of 3 m or
  more; smaller ones are ranked and listed in their cells all the same.

A finding of signals 2 or 3 inside a piece's footprint is listed as
explained by the piece when its size is measured and no taller than the
move the piece declares (`max_move_m` with its tolerance; a road's grade
or tilt counted as height over its window or width): the piece declares
its own ground and solids there (the build checks its join, its steps and
its moves). A larger one, or one whose size is not measured, is ranked or
set apart like any other, as a ground move past the declaration is. It
keeps its numbers either way.

### Less sure under a deck

A bare-earth survey under a deck, or right beside one, may have measured
the deck, or been filled in by guesswork where the deck hid the ground. So
a ground finding read against the survey there has a less sure number:
the place may be wrong or the survey may be. This is about **trust in the
number, not the importance of the place**: whole quarters of a city can
lie under a freeway. So it is **a mark, not a demotion**: a marked
finding keeps its numbers, its class and its rank; it is ranked by its
size with every other finding of its family, in the same lists and the
same top list; it is never dropped, explained or set apart for it.

A deck is every way or area the map tags `bridge` (not `no`) or
`man_made=bridge`, and every road, path, railway or road area (`highway`,
`railway`, `area:highway`) on a `layer` above 0 (any of the levels of a
tag like `1;2`). Not a deck: a layer below 0 (a tunnel), and a building, a
tower, a generator or anything else on a layer: their layer orders them
over what they stand on, and they carry nothing over the ground the survey
could have missed. A finding is marked when its point (a patch's peak, a
step's worst vertex, a wall's worst sample) lies under a deck's outline
(not in a hole of it) or within `deck_near_m` (5 m) of its edge: a way's
centre line less half its drawn width, its centre line itself for a way
the build draws no width for (a railway, a way under construction). It is
said "survey less sure here: under (or N m beside) a mapped deck (its map
object)" in its text and in every line that lists it, and the per-kind
table counts, per kind, the ranked findings so marked. Marked and unmarked
findings do not join into one suspect, so each suspect's mark is true of
its leader and members.

**Which kinds**: only those whose size is read against the survey at that
point: `ground_off_survey`, `ground_step` and `building_buried`. Not the
roads' grade and tilt (`road_steep`, `road_tilted`: their size is the
drawn road's own; the survey's grade there only halves the score where it
is as steep, and under a deck that halving may be wrong too, which is not
marked), not
`ground_over_building` (its size is drawn data; its named cause reads the
survey and is as sure as the survey there), not the structures family
(drawn ground and the map), and not the build's own spots (the known
family: the build's own verdicts, which it fails on as they are).

### 4. Roof heights against the survey

Where the place has measured roof heights (docs/HEIGHTS.md), the build
lists every measured building in `todo.json` (`building_heights`): the map's
height, the survey's, which one it drew and why, the measured numbers and
the survey's flight date. The finder reads that list (a family of its own,
`roofs`: its evidence is a dated snapshot of a survey, not the drawn world
against itself or the map):

A measurement the build did not trust (any trust rule failed), or could
not use (the map says the building is newer than the survey, the outline
or its ground changed since), is not a measurement of the building as
drawn: what it shows is worth a look, **never a measured fault**.

- **The map and the survey disagree** (`map_survey_disagree`): their
  heights more than `survey_disagree_m` (3 m) apart, both numbers, which
  one is drawn, the reason and the flight date; tagged by the reason, so
  suspects of one reason join and a stage item may name one. Where the
  build drew the survey's height it is **explained** (by the build's
  measured height, `explained_by` kind `survey`: the drawn box is the
  measurement, and it is the map that disagrees, listed so the map can be
  fixed); where a declaration keeps the map's height, explained by that
  declaration. Otherwise it is a **flag** (worth a look, not known to be a
  fault): the measurement not trusted, the map newer, or a stepped roof
  whose map height is kept (its typical level is not the building's
  height). Where the outline or the ground changed since the measurement,
  its size is **not measured** (a guess). So this kind never ranks among
  measured faults: every difference past 3 m the build could act on, it
  did.
- **An outline with no roof in the survey** (`survey_no_roof`, a flag):
  a roof return on fewer than `no_roof_coverage` (20 %) of its cells. Not
  known to be a fault: the building may have been built after the survey,
  demolished since, or its outline lie off it; its size is the drawn box's
  height, said to be worth a look, never ranked among measured faults.
- **A stepped roof inside one outline** (`stepped_roof`): its cells'
  lowest returns (the roof's) spreading `stepped_m` (3 m, the trust rules'
  `STEPPED_M`) or more, each level over at least a fifth of the outline,
  drawn as one box. One box a building is a known limit (a main roof and a
  lower garage or porch), so it is a **flag**; it is **ranked** as a
  measured fault only where the measurement is otherwise trusted and of
  the building as drawn and the drawn box lies more than `stepped_off_m`
  (1 m) off the roof's main level (its typical roof), its size that
  distance. A stage may
  answer it at any size (roof steps are not modelled), as it may a roof
  shape.

The family is listed only where it holds a suspect: a build without
measured heights runs no signal 4, records none of its settings and lists
the families as before.

A height the build took from the survey is the one it should draw: signal
2's building heights compare such a box with the survey's height in the
build's list, so a box drawn other than the list says, or a survey height
missing from the list, is a `building_height_differs`. Signal 4 itself does not read the drawn boxes: run alone
(`--signals=4`), nothing checks that a survey height it explains is the
one drawn. Raised patches with
no outline (an unmapped structure) are not looked for: the study of the
first test place could not validate such a check.

**Decks** (docs/DECKS.md), a family of their own (`decks`, optional:
listed only where a build lists decks, todo.json `decks`), read from the
build's list, never measured again; one entry per deck (and per deck end
for `deck_end`), never one per station:

- `deck_off_measured` (ranked, measured): a measured deck drawn off its
  measurement, or its measurement off what is drawn round it, by more than
  `deck_off_m`: the drawn ground standing over its measured
  top (or its top measured on the ground: said so), a road's end giving it its height where the measured deck stood
  farther off, or its underside leaving a way mapped under it less than
  that way's clearance. Its size the largest, in metres.
- `deck_end`: one per deck end a ground road meets that the deck does
  not simply join at the road's height (docs/DECKS.md, Where a deck meets
  its road): **not joined** (why said; ranked as a measured fault on a
  measured deck when the deck and the road stand more than `deck_off_m`
  apart, else a flag), **carried on** along the road as the survey
  measures the deck running on beyond the map's bridge (a flag: the map's
  bridge may be short), or **carried on by a guessed transition** (a
  flag: a guess); and a joined end whose end face against a road tilted
  across is left past `END_FACE_M` after its end row is tilted (a flag).
  Its numbers hold the end face (what a level end would leave and what is
  left) and the deck ways crossing over a carried stretch with the room
  under them. Its size how far the deck's end and its road stood apart.
  Its map keys: the deck's and the roads'.
- `deck_too_steep`: a drawn deck steeper than the drivable grade (0.15)
  somewhere, its steepest stretch: ranked as a measured fault, sized by
  how far it drops past that grade, where the deck is measured and the
  stations either side are measured or joined; a flag otherwise. Where
  another deck way meets it within 10 m of that stretch, its stations may
  have read the neighbouring deck, and the entry says so and names it.
- `deck_needs_design` (a flag, never ranked with faults): every drawn
  deck: how much of it is measured and how much a guess, whether it stands
  over the ground with nothing drawn under it (unsupported) or is declared
  a landmark, its ends standing over the ground, the smears of the survey
  under it with both numbers. Its size the most it stands over the ground.
- `deck_on_ground` (a flag): a mapped structure way the survey shows on
  the ground, or its approach, drawn as a ground road.
- `deck_drive` (ranked, measured): a criterion the drive check failed on
  a bridge (docs/DRIVE-CHECK.md: steps, grade, smoothness, through,
  clearance and the rest), one entry per bridge and criterion, its size the
  failure's size in metres; a road on the ground as steep as its survey
  stays a flag.
- `deck_not_drawn` (a flag): a way the map says is unfinished
  (`highway=construction`, not drawn) along which the survey shows a
  built deck.

A structure way the build draws as a deck is not listed as a structure
not drawn (signal 2). A build with decks runs signal 4 for them even
without measured roof heights.

### 5. What the build already knows

Every spot of `todo.json`, under its own id, its size the largest of its
size and its size without the pieces; a spot a decision covers that does not
fail (accepted, a piece, decided) is explained by its decision. Every part
of a piece that is a guess or seen with its shape inferred, named
`piece_part:<piece>:<ground or solid><index>`, its size not measured
(nominal 1 for a guess, 0.5 for an inferred shape). Every reason the build
fails on a piece for its acknowledgements (`todo.json` `pieceFailing`, a
spot in its `touches` its footprint does not touch and the like), as
`piece_failing:<piece>` at the piece's footprint: it has no size (a
failure, not a measure), is labelled "fails the build", never a guess, and
leads its family; the build prints each reason too. These put the
build's own knowledge in the same lists; `--signals=1,2,3` leaves them out.

## The stage: what is known to be missing

The owner judges a view knowing what is not built yet; a judge that is not
told keeps flagging a known gap (docs/SHOOTOUTS.md, rule 9). The finder
reads the same declaration.

The stage is **hand-written, in the world tree**: `selections/<id>/stage.json`, beside `frame.json`. It belongs to the place, not to the
harness (what is modelled is a fact of each place's work), and is versioned
with the lists it describes; the frame stays the frame. It is plain data
with plain-language text, so the same file is what a judge reads:

```json
{
  "format": "world-harness/stage", "version": 1,
  "judged": "The shape and position of the ground, the roads and paths, the building boxes and the structures, at ordinary play distance.",
  "not_judged": ["road markings", "surface colour and texture", "plants"],
  "known_missing": [
    { "id": "bridges", "text": "Bridges are not drawn: a gap is left over the ground under them. A bridge end that moves the ground past 2 m is still a suspect.",
      "covers": [ { "kind": "structure_not_drawn", "tag": "bridge", "any_size": true }, { "kind": "spot", "tag": "bridge_end", "up_to_m": 2 } ] },
    { "id": "plain-boxes", "text": "Buildings are plain boxes: roof shapes, and parts off the box by up to 3 m, are not modelled. A part off by more is still a suspect.",
      "covers": [ { "kind": "map_tag_not_drawn", "tag": "roof:shape", "any_size": true }, { "kind": "map_tag_not_drawn", "tag": "building:part", "up_to_m": 3 } ] }
  ]
}
```

Every cover states its size rule, one of two, or the stage is refused
(and see the rule on ground measured against the survey, below):
`up_to_m` (it answers a finding whose **measured** size is at most that) or
`"any_size": true` (said outright). A size that is not measured never
satisfies `up_to_m`. An item answers a finding when one of its covers names
the finding's kind, its tag (when given: the finding's tag, or its key, so
`building:part` answers `building:part=yes`; a spot's tag is its kind) and
its size rule holds. So a roof shape is set apart, and a building part 52 m
under its box is not.

A finding the stage answers is **set apart, never ranked**: its cell's list
shows it under "Known to be missing" with its size and the item's id; each
summary shows, per stage item, how many it sets apart, the largest size,
how many of them are not measured, and the few largest by name. Every
summary opens, and every run of the finder prints, a plain table per kind
of finding: how many in all, ranked, explained and set apart, the share of
that kind set apart, and the largest set apart. It is a statement, not an
alarm: it shows at a glance how much of a kind the stage answers, however
its items are split. Without a stage nothing is set apart, and every list
says so.

**A rule: a measured fault of the drawn ground, or of what the build drew,
is never answered at any size.** A cover of `ground_off_survey`,
`ground_step`, `building_buried`,
`ground_over_building` or `barrier_cut` must state `up_to_m`;
`"any_size": true` on one of them is refused. Known to be missing is for
what is not modelled (bridges, tunnels, roofs), not for a measured error
of unlimited size. A flag (`barrier_gap`) is not a measured fault: a stage
may answer it outright; a size limit never answers it (its size counts as
not measured).

A declaration (a piece, an accept, a decision) explains before the stage
sets apart: a finding both would cover is listed as explained.

## Ranking

**Families.** Sizes of different kinds are not comparable (a metre of
ground off the survey, a road's excess grade over a window, a building part
above its box), so findings are ranked only within their family:

| Family | Kinds |
|---|---|
| ground | ground off the survey, steps the survey does not have |
| structures | structures and map tags not drawn |
| roads | steep roads, roads tilted across |
| buildings | buildings off the ground, buildings not fitting their ground, building heights |
| barriers | barriers the build cut; fences with a gap in the map, barriers opened for a dead end and long openings for true crossings (flags) |
| roofs | the map's height and the survey's apart, stepped roofs; outlines with no roof in the survey (flags) |
| known | the build's spots, piece parts, pieces it fails on |

Within a family, a failure of the build (a piece it fails on) comes first,
labelled "fails the build"; then measured findings, by score, those where
the survey is less sure among them, labelled so; findings whose size is
not measured follow, apart, labelled "size not measured (a guess)", and
flags with them, labelled "worth a look, not known to be a fault".

**What a summary shows of a family.** Every measured suspect at or above
the family's stated size, and at least ten, at most `per_cell` from one
cell; then, by name, size and cell, the largest measured suspect it does
not show (one the cap of a cell cut included). The sizes, chosen:

| Family | Shown from | Size |
|---|---|---|
| ground | 1 m | metres off the survey, or of a step |
| structures | 3 m | metres (a clearance, a face, a part off its box) |
| roads | 25 % | the grade or the tilt |
| buildings | 1 m | metres (a gap, a raise, a height, how far up a box the ground reaches) |
| barriers | 3 m | metres of a barrier the build opened where it should not |
| roofs | 3 m | metres between the map's height and the survey's, or of a roof's spread |
| known | 2 m | the spot's size (the default move limit) |

**Joining.** Only findings of one class, one kind and one tag join (and of
one declaration or stage item): each joins the first suspect of its kind
whose place lies within `near_m` (25 m) of its own, or starts one; leaders
are taken measured first, lines and areas before points, then by score, so
a point never leads lines or areas. A suspect's score is its leader's plus a
quarter of each other member's (each at most the leader's). Every member is
kept with its own numbers and look-at point, in the JSON and in the
Markdown. Suspects of other kinds, families or classes within 25 m are
named under each ("near it, listed apart"), so one place found by two
families is seen as one place.

**Names.** A spot or a piece's part keeps its own id. Otherwise
`<kind>:<map object>`, the object its finding names (a road, a building, a
tag group's worst member) or the one nearest its place (a drawn vehicle
road within its half width and 3 m, else a drawn or special object within
10 m), as `ground_off_survey:w123`; with none, its latitude and longitude,
`ground_off_survey:40.000000000,-30.000000000`. A second suspect of one name is numbered,
`road_steep:w123:2`, as spots are.

**Where to look.** Each suspect has a look-at point (world x, z, its drawn
height, latitude and longitude, location string) and, where meaningful, a view:
along a road (from 15 m back), at a building's wall, into a tunnel's mouth,
a spot's own view, or else from the nearest drawn vehicle road within 60 m,
looking at it (world x, z and a compass heading, 0° north, 90° east).

**The top list** in each summary takes turns across the families: the first
measured suspect of each family, then the second of each, and so on, down
to `top` (40), at most `per_cell` (5) from one cell in each family. It
compares no score across families; it shows each family's strongest side by
side, so a weak family's first stands beside a strong family's first. A
finding marked less sure takes its place in it by its size. The sizes not
measured and the flags follow, apart, in turns too. Each family's own list
(above) follows it. Where the cap of one cell cuts a family's list, the
summary says how many were cut in which cell and names the worst left out.

## The lists

`<build-dir>/suspects.json`: everything, flat: the settings, the signals
run, what explained moves, the stage, the counts per class, the table per
kind, each
family's top, the top in turns, what each declaration explains and what
each stage item sets apart (with their largest), the cuts of the cell cap,
and every suspect of every class. It is the record of a run.

In the world tree, beside the build's lists (docs/WORLD.md, The generated
lists):

```
<cell>/suspects.json, suspects.md            every suspect whose look-at point lies in the cell: ranked per family, explained, set apart; pointers to findings here listed with a suspect of another cell
<square>/suspects-summary.json, .md          each ancestor and the root: totals, the stage, the top in turns, each family's top, what is explained and set apart, outside the cells built
```

A cell's list holds all its suspects (format version 3, which carries the
less sure mark and the flags and has the barriers family; a list of
another version is named and left out of the summaries, never misread). A finding that joined a suspect filed
in another cell (its leader's) is pointed to from its own cell's list
("listed with a suspect in another cell", with its size). A suspect whose
look-at point lies in no cell the build built (a map object reaching past
them) is filed with the nearest built cell, said so in its line, and listed
in every summary above it under "Outside the cells built".

They follow the tree's conventions for generated files: the first line says
it is generated and by what, with a digest of the rest; every file is
written whole (a temporary file renamed over it); sorted, no timestamps, so
two runs on one build write the same bytes. A cell's two files are written
as a pair: when either was edited by hand, neither is replaced, the edited
one is named, and the cell is left out of every summary above it, which
says so. A cell the current build built whose list is missing is named in
the summaries and is a failure of the finder and of
`node pipeline/world-lists.mjs <tree>/selections/<id>` (exit 1), as is a list of another
format. On a merge conflict in a
generated file, take either side and run `world-lists.mjs`, as for the
build's lists. The build keeps the suspect lists: a full build that prunes
a cell no longer in the place prunes its suspect lists too, and every build
recomputes the suspects' summaries with its own identity, printing their
problems; it never fails on them.

## Thresholds

| Setting | Default | What |
|---|---|---|
| `ground_m` | 0.5 | Signal 1: drawn ground this far off the survey |
| `step_slope` | 1 | Signal 3: a step is drawn ground steeper than this (pieces.mjs `STEP_SLOPE`) … |
| `step_m` | 0.5 | … and this much a metre steeper than the survey |
| `road_grade` | 0.15 | Signal 3: a vehicle road steeper than this … |
| `grade_base_m` | 10 | … over this window … |
| `grade_short_m` | 4 | … or this one |
| `crossfall` | 0.08 | Signal 3: a vehicle road tilted across more than this |
| `bury_m` | 1 | Signal 3: the ground beside a wall raised this far over the survey (also: the least the ground reaches up a box, and past it the ground is building_buried's) |
| `over_roof_m` | 0.25 | Signal 3: the drawn ground this far over a box's roof |
| `cover_share` | 0.5 | Signal 3: the drawn ground more than this share of the way up a box (the never-buried net explains a recorded lift, including the minimum uphill wall for a single inferred commercial storey) |
| `deck_near_m` | 5 | A ground finding read against the survey this close to a mapped deck is less sure |
| `gap_min_m` | 0.2 | Signal 2: a barrier's end this far … |
| `gap_max_m` | 10 | … to this far short of what it seems to close on is worth a look |
| `cut_min_m` | 1 | Signal 3: the metres of a barrier the build opens where no gate or way is, or over a way lying along it, at least |
| `wide_opening_m` | 10 | Signal 3: an opening for true crossings this much longer than their widths is a flag |
| `survey_disagree_m` | 3 | Signal 4: the map's height and the survey's this far apart, more |
| `no_roof_coverage` | 0.2 | Signal 4: an outline with a roof return on fewer than this share of its cells has no roof in the survey (a flag) |
| `stepped_m` | 3 | Signal 4: a roof spreading this much or more inside one outline is stepped |
| `stepped_off_m` | 1 | Signal 4: a stepped roof is a measured fault only where the drawn box lies more than this off its main level |
| `deck_off_m` | 0.5 | Signal 4: a measured deck drawn more than this off its measurement, or leaving this much less than a way's clearance under it, is a measured fault (recorded only for a build that lists decks) |
| `near_m` | 25 | Findings of one kind this close join one suspect |
| `per_cell` | 5 | At most this many suspects from one cell in each family of a summary's top |
| `top` | 40 | The length of each summary's top list |

## Measured on the first test place

Full build of the two-island place at the harness's head (graded, its one
piece, the six spots that fail it), the finder with the default settings
and a stage of seven items.

**What the measuring signals find of the build's own failing spots** (with
`--signals=1,2,3`; a target is found when a ranked finding looks at a point
within 10 m of the spot's point or largest move, or inside one of its
patches' boxes grown by 5 m):

- The six failing spots are four places: a bridge's end, the road under it
  and the bank of a retaining wall beside them lie within about 15 m of each
  other, and one ground finding there (6.8 m below the survey) is first in
  the ground family. The other three walls' places are second, fifth and
  sixth in the ground family (6.6, 3.7 and 2.5 m).
- **This is not independent evidence.** The build fails these spots
  because its field moves the ground more than 2 m off the survey there;
  signal 1 measures the drawn ground against the same survey. That it finds
  them shows that it reads the shipped tiles right, not that it finds what
  the build cannot.
- At the tunnel's mouth the place's piece builds, the piece's ground
  14.8 m off the survey and its 14.8 m step are **explained** by the piece
  (it declares 15 m), listed with its declaration. The tunnel's face there
  (21.9 m) is taller than the move the piece declares, so the piece does
  not explain it; the stage's tunnels item sets it apart, with its size.
  With `--no-explain` the piece's ground is first in the ground family.

**The whole run** (all signals): 320 suspects, 182 ranked, 3 explained,
135 set apart (42 % of all, most of them small objects, retaining walls
below the move limit, bridges and steps: the table per kind says which).
Per family, measured: ground 26 (11 shown; the
largest not shown, a 1.04 m step the cap of one cell cut, named), structures
4 (a building part drawn 52 m too tall over its podium leads), roads 76 (12
shown; the largest not shown a tilt of 23 %, named), buildings 3, known 7.

**Kept tests of faults the build does not know** (tests/suspects-inject.test.mjs,
on the synthetic place): faults written into the shipped tiles, each found
with its own numbers in its class, none of them without the faults: ground
1.5 m up off the roads; a building lifted 1 m (a gap under its walls); a
1.2 m hump with 20 % flanks on a road (read by the short window); a 20 %
ramp over ±10 m; a 3 m bump inside a piece's footprint (explained, 3 m); a
2.5 m patch 10 m from a 4 m one (both listed with their numbers); a bridge
mapped only as `layer=1` on a road (ranked, its size not measured, its sag
said as a hint).

### The three checks of the owner's labelled cases, on the first test place

The same full build, the finder with the default settings and the stage of
seven items (about 2.5 s). New:

- 22 suspects of a building not fitting its ground (25 findings), all
  ranked: every one `slope`, the drawn ground within 0.02 m of the survey
  at its worst point. The cause is the build's own rule for buildings (its
  foot on the lowest point of its footprint, its roof flat), on slopes the
  survey has; 10 with the ground over the roof. Led by w1375946326: the
  survey rises 11.4 m across it, the ground 11.4 m up its 6 m box, 5.4 m
  over its roof.
- 1 ranked barrier cut (3 findings) and 1 explained by the place's piece
  (a retaining wall it replaces): the fence w864175940, where a 2 m path,
  8 m long, lies 0–0.7 m from it for 9.9 m (4.9 m opened over that
  stretch) and a 2 m flight of steps lies 0.6 m from it its whole 11 m
  (3.8 and 1.2 m opened at its two openings). 2 flags of a barrier opened
  for a dead end (a sidewalk ending 0.67 m short of a fence, 1.7 m opened;
  a footway ending on a retaining wall inside one lawn, 0.8 m opened). Not
  reported: 64 ways going through, 4 ending at a mapped gate, 4 ending
  where a drawn area (a parking lot, a garden, a paved square) goes on
  beyond. No long opening for a true crossing; no stretch dropped where no
  way meets a barrier.
- 5 fences with a gap in the map, flagged (6 findings, 1.8 to 6.4 m), and
  11 gaps not flagged for a road, path or steps crossing them.
- 12 ground findings under or beside one of the map's 34 decks, marked
  (5 ranked suspects), ranked with the rest: the ground family's first is
  a road's ground 6.8 m below the survey, 0.6 m beside a deck.

Against the owner's notes on 25 cases:

- **Ground over roofs** (two cases): both found, both `slope`. The
  buildings he saw near w8916443 are w1375946326 (above), with
  w1249412140, w1228080321, w1228080320 and w291188988 beside it (the
  ground 3.5 to 5.8 m up their 6 m boxes, the survey rising as much across
  them); the other is w291189050 (the survey rising 5.6 m across it, the
  ground 2.6 m over its 3 m roof).
- **Fences not closed** (two cases): one found, one not. The fence
  w864175940 is the build's cut above: its gap is ours, not the map's,
  opened for a path and steps that lie along the fence. (Earlier rules, by
  angle, by excess and by side alone, were tried after looking at this
  case; it is not independent evidence for this rule either.) The other,
  w1164820773, is open in the map by a whole side: its ends lie 99 m apart
  on a 133 m line, near nothing: an open line by these rules, not a gap of
  up to 10 m. A rule for a U-shaped fence would be another rule (the open
  side against the length); it is not made here.
- **The two largest ground numbers** were thought to lie beside or under
  decks: the 6.8 m one does (0.6 m beside a mapped deck: marked);
  w1055870071's 6.6 m patch lies 95 m from the nearest mapped deck, so it
  is not marked.

### With the never-buried net, on the first test place

Full graded build of the same place with the net (2026-11-15), the finder
with its default settings and no stage: of its 301 buildings the net lifted
25: 12 where height and ground disagree (7 by a height tag of the map,
5 the default guess) and 13 with the given roof still above the ground;
3 of the 13 by under 3 cm, one of them too little to change its drawn box
(heights are stored in decimetres). The other 276 boxes are drawn exactly
as before the net, base and height, in every level-0 tile. The finder: 25
`ground_over_building` findings, all explained by the net, none ranked;
no ground over a roof; no lifted box drawn off the net's numbers
(`box_off_net`); no `building_floats`, `building_buried` or
`building_height_differs`. Before the net the same build had 22
`ground_over_building` suspects, all ranked, 10 of them with the ground
over the roof (above).

## What it cannot see, and its weak points

- **Surface heights only where measured** (above, signal 4): roofs are
  compared with a survey only where the place has derived heights
  (docs/HEIGHTS.md), as of the survey's flight; trees and other tops are
  not compared, and a structure with no outline is not looked for.
- **A survey that is wrong** is taken as right. Under a deck the bare-earth
  survey is interpolated; over water it is flat; a drawn road may be truer
  than the survey under it.
- **Sizes are not all measured.** A bridge's clearance is an estimate from
  its ends; a tunnel's face is read 10 m in; a way's sag is read against
  the straight line between its ends, which means little for a long way
  over a hill; a tag with nothing to measure gets a nominal size, said to
  be a guess and listed apart from measured sizes.
- **The tag list is a list.** Which of the listed tags the build acts on is
  read from its code; which tags are special at all is not.
- **Scores within a family are a choice.** Coverage factors and halves are
  set by hand and written above; the order within a family is a judgment,
  not a measurement. Across families no score is compared.
- **Joining by distance.** Findings of one kind within 25 m become one
  suspect; every member stays listed with its numbers, but the suspect has
  one line in the top lists.
- **Freshness.** A list is as old as the build it read; a summary marks
  lists of an older build STALE (the build marks them when it rebuilds)
  and names cells with no list. A list of the finder's first format
  (version 1) is named as of another format and left out, never read as
  this one.
- **Barrier cuts are read coarsely.** A way that runs along a barrier and
  then truly crosses it at a shallow angle is a true crossing, so its
  stretch along is not reported as a cut; the extra opening shows only as
  a wide-opening flag, and only when it is more than 10 m longer than the
  way's width. The "runs along for N m" figure can overstate: where the
  way's line, laid onto the barrier, wraps round a corner, a way 8.25 m
  long was reported as 9.9 m along. A way ending on a barrier with a
  separate, unjoined way starting just beyond gives only a dead-end flag.
  The console's counts of ways "ending at a gate" and with an "area
  beyond" are per way and opening, so one way can be counted more than
  once.

## Tests

`tests/suspects.test.mjs` (made-up rasters, maps and lists): the raster;
each signal finding what it is for and not what it is not; moves and steps
a declaration covers listed as explained with their numbers, those past it
ranked; the short and long grade windows; the tags the build acts on read
from its code, a bridge outline's own tags; a building part looked up by a
point inside it (its corners on a millimetre-rounded outline's edge give no
answer), every member measured, the group led by its worst; sizes measured
or said to be guesses; the stage's size rules (refused without one, a guess
never meeting a limit); classes, joining by kind, a point never leading
lines, near suspects named; the families, the top in turns, the cell cap's
worst named, a family showing every finding past its stated size and naming
the largest it does not show; the table per kind; a failure of the build
leading its family;
the lists in a tree (pointers to other cells, what is explained and set
apart with their largest, hand edits refused with their pair, a missing
cell named, a list of the first format named and left out, a generated
list at the wrong level said to be one); a building not fitting its
ground (over its roof, read off its edges; its size how far up the box
the ground reaches, a single point over the roof included; less than half
a wall not flagged, more flagged (exactly half not, never-buried.test); the cause named: slope, a box set into
the ground, ground moved; ground raised over a flat survey round and over
a shed one `building_buried` suspect saying the roof, not this kind);
decks (a ground finding under or beside one marked with its numbers and
ranked by size with the rest, in the same lists and top; a road's grade,
one far away, one in a deck's hole, a tunnel, a building, tower or
generator on a layer not; a layer like `1;2` a deck; counted in the
table); fences (a loop left open flagged as worth a look; a gate or a
path in the gap, an end touching another barrier, a closed loop, an open
line, a gap under the least, a retaining wall: not; an end heading for a
building flagged, one running beside it not; two fences' ends one finding;
a flag never before a measured fault); a way meeting a barrier (through at
90°, 45° and 3.4°, the last lying on it for 50 m; in and out through two
gates; along when on it for 20 m, not for 2 m; ending on a gate, with a
garden beyond, or a dead end; a path split at the barrier's node going
through; five short joined ways followed past the fourth until clear); a
barrier the build opened where it should not (a stretch
drawn for nothing; the opening over a stretch a way lies along, a
through way's gap not counted; a dead end a flag; a long opening for true
crossings a flag, an 8 m way at 45° neither; through, gate, area beyond,
touching and undecided not reported; explained inside a piece; nothing
where nothing was built or the tiles draw it).
`tests/suspects-build.test.mjs` runs the real build and the finder end to
end on the synthetic world-tree place: the same lists twice; its failing
street found by measurement; the bridge set apart; the tunnel's face at
the piece's mouth (taller than the piece's declared move) set apart by the
stage; the piece's cutting explained by the piece, ranked with
`--no-explain`; a second build keeping the lists; a rebuild over other terrain marking them
STALE in every summary, the finder on the new build making them current; a
hand edit refused. `tests/suspects-inject.test.mjs`: the faults above;
the place's fence left 2 m open flagged, the one with a gate in its gap
and the open line never; of the ways meeting fences, only one lying
along a fence for 28 m is a measured cut (at each of its two openings) and
one ending on a plain fence a flag, while the ways going through (square;
at 45°, 4 m and 8 m wide; at 5.7°; a path split at a node of the fence,
which fails if joined ways are not followed), one ending on a gate, a path
in and out through two gates, and steps ending on a retaining wall with a
garden beyond are not reported; and,
on a second copy of the same build, ground raised 9 m over the survey
round and through a 6 m shed (one `building_buried` suspect, the roof
said; no `ground_over_building`), a fence's drawn corner moved off its map
line (a stretch the build dropped: `barrier_cut`, before the map's own
gap, which stays a flag), and a ground fault beside the way mapped on
layer 1 (marked) ranked after a larger one far from any deck.
`tests/roof-heights.test.mjs`: signal 4 (docs/HEIGHTS.md): its thresholds
at 3 m, 20 % coverage and the spread's boundary; the map and the survey
apart explained where the survey's height is drawn or a declaration keeps
the map's, a flag where the measurement is not trusted, the map newer or
a stepped roof's map height kept, not measured for a moved outline; a
stepped roof a flag, ranked only when drawn more than 1 m off its main level; an outline with only
ground flagged; no height difference for the survey's heights, and one
for a survey height drawn taller or dropped from the build's list; and a
build without heights: no signal 4, no roofs family, none of its settings.
`tests/piece-failing.test.mjs`: a piece's failing acknowledgements printed,
each, by a full and a cut-down build, and listed by the finder.
`tests/never-buried.test.mjs`: the build's never-buried net (a flat
building as before; a wall at half the height not lifted, just under
lifted, just over not; the two kinds, from a height tag and from the
default guess; a building across a big rise) and the finder against it: a
lifted building explained by the net with its numbers, even with the
ground drawn flat round it; ground over a lifted roof ranked, the lift
said; a wall covered exactly half on a building not lifted not reported,
more than half ranked; the heights of lifted boxes quiet, a lifted box
drawn at the given height, a given height not the tags' and a taller box
with no lift listed each a difference; a lifted box sunk whole 2 m, or its
roof alone 0.3 m low, ranked (`box_off_net`), within the tiles' steps not;
ground raised over the survey beside a lifted box left out of its
numbers; end to end on the synthetic
world-tree place with buildings on its hill (a 3 m height tag and a
default guess the ground passes, 3 levels lifted with the roof above the
ground, one on gentle ground not lifted) and one on a ramp across the
border of two cells: said on the console, in `todo.json` and in every
cell's list its outline touches, the same in a cut-down build of one cell,
explained by the finder and nothing
ranked; then lifted boxes drawn off the net in the tiles (one at its
given height, one sunk whole 2 m: ranked) and a lift dropped from the
build's list (the half-buried wall and the height ranked).
