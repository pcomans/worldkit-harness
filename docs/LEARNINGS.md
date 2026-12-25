# Learnings

What we found out building this harness: facts and lessons, each with its
evidence. Rules that follow from them are in [AGENTS.md](../AGENTS.md) and the
[detailed-content skill](../.claude/skills/detailed-content/SKILL.md); this
file says why.

The [illustrated terrain investigation](terrain/index.html) records the
Worldkit, 3dfier, Surface First, City4CFD and CityLODer comparisons, including
where the experiments misled us. Open the HTML file locally to flip between
matched views.

The [Solari trial](BEVY_SOLARI.md) records what Bevy's ray traced lighting did in
the Bevy player, and why the player does without it.

[The player in Safari and on an iPhone](SAFARI.md) holds everything found out
about memory, drawing programs and debugging there.

**Adding an entry.** Add one when a finding is likely to matter again: a
cause, a measured limit, a mistake and the check that prevents it. Put it
under its topic as a `###` heading that states the lesson, then say what
happened, why, and the prevention, and end with its mark in brackets, in the
words used for every report: **measured** (and by whom when only the
author of the change measured it), **read** (from code or docs), **claimed**
(not checked by anyone else) or **hypothesis** (a lesson from one case is a
hypothesis).

Where the evidence lives
outside the repository, describe it ("a 100-cell measurement run") instead of
giving a path. An entry that turns out wrong is corrected or deleted, not
left with a note. Entries written before the marks carry their evidence in
the text (a test file, a dated measurement) and have no mark.

## The grid

### Check the continuous drive across tile corners and structure boundaries

A 43-cell preview included every group of the main spans. All 51,479
samples along four major ways found pavement. The car still fell inside
the separate tunnel. Its line clipped the corner of an omitted cell for
about 16 m between two included cells. Trace each full route through the
grid, including short connectors, the tunnel and their joints. Check the
tile addresses against the actual export. An outline or a list of groups
cannot prove continuity. [measured by the author, 2026-12-14]

### Use the car's collision layers to check the driving envelope

The terrain query excludes the loader's record bodies. Under a stacked
road it returned a street at 4.23 m. A world-layer ray cast from between
the decks hit the intended lower deck at 38.69 m. Verify the start height
before judging the drive. Check colliding pieces across the lanes too.
In the same preview, a constant-depth girder projected 0.93 m above an
outer lane near a shallow landing while leaving the centre clear.
[measured by the author, 2026-12-14]

### Check long collision prisms in a physics engine

A seven-sided building prism with nearly collinear edges passed the
geometry checks. The physics engine refused the 14-point hull in both
directions of a drive, stopping the entire tile. Cycling through all 14 starting
vertices reproduced the refusal. Splitting along a shared diagonal into
four and five sides preserved the footprint and both shapes loaded.
The writer now stops merging roof triangles at five plan corners.
The previously refused tile then loaded. [measured by the author, 2026-12-14]

### Test a range from both of its ends

An offset taken through a bounded function overflowed 2²⁴, found only by
running from the far edge of the reach. Test a range from both of its ends,
not only near the start. [measured]

### The player places tiles on the halving grid

Tiles lie on the halving grid (WorldCRS84Quad, docs/TILES3D_FORMAT.md, The
grid) and each is placed from its own address in a frame whose origin
moves with the player: no shared
anchor, so no reach from one. The indicator can still show a T2 address. See [authored inputs](WORLD.md)
for the remaining uses outside the player. [read player/src/geo.rs, stream.rs]

### Lengths in the plan frame are not true metres

The plan frame is an equirectangular projection; until 2026-12-05 it was on
a sphere of the WGS84 equatorial radius, so north-south distances came out
about 0.3 % long and east-west ones about 0.1 % short at mid latitudes, and
a building file whose footprint lengths a modeller converted to true metres
with its own formula failed the fit by 7 cm in 48 m. Since 2026-12-05 it
uses the WGS84 ellipsoid's two radii at the origin (owner's decision): true
at the origin, off by about tan|lat0|·Δnorth/M east-west away from the
origin's parallel (at 37.8°, at most 61 / 365 / 852 ppm within 1 / 5 / 10 km;
the header of `pipeline/lib/projection.mjs`). Positions in latitude and
longitude are exact and the world is self-consistent, because everything
goes through the one projection, and the game's frame uses the same
formula. Anything fitted to the map (a building file's fit record, a piece)
still takes its lengths through the harness's projection, never from a map
tool or a formula of its own: away from the origin the plan is not true
metres. [read, the projection's code; the 7 cm measured by the wiring
author, 2026-11-26; the drift measured against GeographicLib, the
projection-ellipsoid record, 2026-12-05]

## Building a place

### A millimetre in plan can miss a steep crease by centimetres in height

The mesher can route a survey break through a boundary vertex up to a
millimetre off the survey edge. In the six-metre tile in
`tests/far-bound.test.mjs`, a triangle then crossed the bottom of a
crease 48 mm above the survey, beyond the 30 mm limit. Sampling the
survey edge at the crossing rounded along the edge to a whole millimetre
brought the tile within the same bound. The test also reads the heights
where the triangle sides cross the crease. [measured, 2026-12-17]

### A place builds as one process, and Node's default heap is the first wall

Measured: 25 dense city cells 506 s; 61 cells of a small place 679 s; 100
cells 2,403 s. Live heap reached 7.05 GB at 100 cells. Earlier "4.2 to 4.7 GB
peaks" were Node's default heap limit (about 4 GB), not the build's need: any
place past about 2.3 M level-0 triangles crashes without
`--max-old-space-size`. Heap climbs about 29 MB a cell through levels 0 and 1,
peaks in level 2 and the road gate, then drops to about 2.7 GB, so something is
held until then; what holds it is not known. [measured, a 100-cell measurement run,
2026-11-25; the cause a hypothesis] The 7 GB peak is about 2.9 GB held
(level-0 triangles kept for the road gate, the ground check's maps) plus
about 3.4 GB of the gate's own working memory; none of it needs holding all
at once. [measured by a block-build study, 2026-11-25; the split of the
held part derived]

### The road gate held an object for every half metre of road

The first build of the whole 6.3 km² world on a 28 GB machine ran out of its
14 GB JavaScript heap two and a half hours in, after every tile was made and
before anything was written. The gate on the shipped road made the field's
own triangles as objects (two, with their points, for each 0.5 m cell under a
road), kept every level-0 ground triangle the same way, and indexed both. Two
changes hold it down: the gate reads a stretch of roads at a time
(`pipeline/lib/grade-gate-areas.mjs`), and the ground's triangles wait for it
packed (`pipeline/lib/triangle-store.mjs`). Its answers are the same.
[the crash measured, its cause derived, 2026-12-24]

Prevention: what is held per metre of a place is held in typed arrays, and
its test runs a large made-up case in a small heap
(`tests/triangle-store.test.mjs`). The steps after the tiles run only at the
end of a full build, so a fault there costs the whole build: they are the
ones to test at scale first.

### A map extract reaches far past its place, so size nothing by its features

A world of 6.3 km² ran a 28 GB machine out of memory while grading the
ground. The field held blocks round every road and water in the extract, and
the extract carried 123,061 road polygons, some 50 km from the outline:
1,160,844,160 vertices and 39 GB of arrays, before the brush had allocated
its own. Fewer workers could not help, because the field is solved on one
thread. Nothing outside the outline moves, so the field now counts roads and
water only by the place. [measured, 2026-12-24]

Prevention: a step that allocates by the box of its features first cuts them
to the place, and its test adds features kilometres away and expects the
same size (`tests/ground-field.test.mjs`). To see what a growing build holds,
send its process SIGUSR1 and read `process.memoryUsage()` and the paused call
frames through Node's inspector: the array sizes named the cause in minutes,
where the log showed only the step before.

### Coarse levels cost by the place's box, not by its cells

Levels 3 and 4 and the index do not cost per cell [measured]. They appear to follow
the place's bounding box: 40 compact cells 40 s, 100 cells in a 3.7 × 6 km box
that is mostly water 515 s, most of it in one function that walks the whole
box. [claimed] The same 40 downtown cells plus one 50 m square on an island
across the water took 104.6 s at levels 3 and 4 against 19.5 s; on the
100-cell place 425 of 770 s there went into smoothing a sea band at every
vertex of the water, and the result was empty. [measured by a block-build
study's author, 2026-11-25, not independently reviewed]

### Build steps read far beyond a place's cells

Building ground reads up to 80 m beyond, graded ways up to 451 m, and a
retaining-wall line up to 2.6 km (each line is read whole). This is what makes
independent blocks hard. [measured] A road's fit depends on its hosts, and
theirs, transitively (at most 35 runs deep on one place), reaching 1 to 2 km
past a 4 × 4 block: roads must be solved before blocks are built. [measured
by a block-build study, 2026-11-25]

### Two builds give byte-identical tiles

A second build of the same 100 cells was identical. [measured]

### A build that depends on incidental map tags is fragile

A sea cell could not be built: the sea's map relation carries harmless id and
wiki tags that the sea-cell check refused as unknown; a sea cell had to sit in
a 4 × 4 block with land; and nothing derived sea cells from the coastline. The
first place's one sea cell stopped building with a newer map snapshot.
[measured, 2026-11-25]

### A building on a pier may be dropped

A method study found the coastline running through a building on a pier,
with the building's centroid on the water side, and concluded that today's
build would drop it. A pier can support a building beyond the coastline.
Use [pier coverage](PLACE.md#piers) for ownership and the structural deck
for its base. A centroid over water alone cannot rule out support.

### Check for a measurement before building a rule or a guess

Roof heights were first a map tag or a default guess; the survey's point
cloud already measured them (docs/HEIGHTS.md). Before designing a rule or a
guess for a value, check whether a source measures it. [measured]

### A number chosen after seeing one case fails on the next

A rule for which piers the survey holds reached 2.41 m from a pier's edge,
a figure chosen on one pier at one grid size; at a 0.5 m grid the largest
pier was refused. The rule that replaced it has no such number (the survey
check passes and at least half the mapped pier's pixels stand above the
water band), and its decision was the same for any share from 0.31 to 0.93
and at 0.5, 1 and 2 m grids. Try a rule on a second, different case before
trusting it, and prefer a rule whose result sits far from any threshold.
[measured by the reviewer and the author, 2026-11-26]

### Hang heights on a stored measured base, not a floor recomputed per build

A floor taken from the drawn ground along a building's front moved 4.09 m
between two builds of one building, because the second build's coastline
put part of that front under the water. The median round the whole outline
moved 0.002 m, but only while no coastline or pier rule cut it. A building
file's heights now hang on a stored base elevation with its source
(docs/BUILDINGS.md, Rules 2). [measured by an experiments agent,
2026-11-26]

### A whole-ground check reported holes that were not there past about 216 cells

Its edge key packed two vertex numbers as `a × 2²² + b` with no bound: above
2²² vertices (about 216 cells) two edges could share a key, and the check
reported 1,483 and 2,067 open edges on two grids just past that size where
there were none; a map past 2²⁴ entries (about 290 cells) would crash it.
The key is now exact below 2²⁴ with a named refusal above (docs/GRADING.md).
A silent limit in a check is found by building just past it. [measured by
the author and the reviewer, 2026-11-26]

### A place owns whole tile blocks

The game refuses two places with a tile at one spot, and a place's x2 and
x4 tiles are addressed by whole blocks of cells, so two neighbouring places cannot
share a block, even where each holds only some of its cells. Plan place
outlines and sea areas by block; the assembler does not check it yet
(PHP-177). [measured by the site builder, 2026-11-27]

### A height raster cannot hold a vertical face

The survey's raster smears a vertical pier or seawall face into a slope
about 2.5 m wide, and paths and areas draped on the ground follow it down
(a drop of 4.3 to 4.5 m to the water). The lidar shows the real edge
sharp, 0.5 to 0.6 m from last ground to first water; the map's pier
outline is up to 1.7 m off it either way, so cutting at the outline would
bend measured ground to the map. Place a vertical face by the lidar
(PHP-24). [measured by a diagnosis
agent, 2026-11-27, not independently checked]

### Validate inside the per-feature skip path

Phase 1 validated the whole output once at the end, outside the code that
skips a bad OSM object, and some failures (draping, roads, overlapping areas)
were not caught per object at all. One bad object could fail the build, or
leave an object half emitted and also listed as skipped. Build and validate
all of an object's records before adding any, inside the same try that
skips it.

### Filter after rounding, not before

Profile samples were deduplicated before millimetre rounding, so rounding
could still produce repeated or backward samples near grid vertices (about 3
in 60 000 edges). Apply ordering and spacing rules to the values that are
written, and test them with inputs that hit the corner case on purpose.

### Don't widen a failure to keep going

The first fix for a failing road union excluded every way in that chunk
from every chunk and rebuilt, so one sliver could silently delete a whole
street and call it "skipped". When a failure cannot be pinned on one input,
fail loudly and name the inputs; skip only what you can attribute exactly.

### Millimetre rounding can turn a sliver on its edge

A draped triangle along a grid line, a fraction of a millimetre wide, came
out facing sideways after its heights were rounded, and failed the winding
check. The first fix dropped every triangle thinner than 2 mm, which opened
see-through slits in walls and 5 m cracks in areas while all tests passed.
The ground is a height field: orient its triangles by their plan winding,
which rounding cannot flip, and keep a test that proves meshes have no
holes (tests/coverage.test.mjs).

### Round a partition as a whole, not point by point

Cutting roads and areas into the terrain, each region's boundary was
rounded to the millimetre on its own. Nearly coincident boundaries of
neighbouring regions rounded to different points, and every tolerance-based
repair (snapping to edges, spike removal, inserting near points) fixed one
case and broke another. Snap rounding fixed it at the root: every vertex
marks its millimetre pixel and every boundary is routed through the pixels
it passes, so boundaries that coincide come out identical. Half-open pixels
matter: a line grazing a pixel's corner must not count as passing through.

### Check a geometric guarantee where it is made, not only in tests

The zero-lift tiling was proven by tests on one fixture, but four sabotages
of the partition (no shared edge pixels, no collinear re-insertion, plain
rounding, dropped triangles) all built cleanly. The build now checks each
cell's tiling as it goes (exact integer area and paired edges) and its
edges against its neighbours', and stops naming the cell. When a stage
promises an invariant cheaply checkable at build time, check it there.

### Choose a geometry library on recorded inputs, not on its claims

The ground partition used polygon-clipping, with polyclip-ts as a fallback
for every step, each result checked by area. Each library threw on inputs
the other handled ("Unable to complete output ring", stack overflows),
polygon-clipping silently dropped regions, and later never returned on a
1 m triangle minus a road sliver, which stopped a real build; polyclip-ts
spent 6 minutes and 4 GB uniting 31 slivers. The fallback machinery (two
passes, cell restarts, per-call checks, a union a polygon at a time) grew
with each failure. A bake-off then ran 12 libraries on every boolean call
the tests, fuzz, review attacks and a real build had made (647 000 cases),
judged by a check with no polygon library (unionArea): only Clipper2 (the
TypeScript port and the C++ one in WebAssembly), Clipper1 and GEOS on a
nanometre grid were right on all of them; polygon-clipping and polyclip-ts
were not. Clipper2 replaced both, the fallback machinery went with them,
and the per-call area checks moved into the tests, which run the corpus
(docs/CORPUS.md). When a library keeps failing, stop adding defences around
it: record its inputs, measure the candidates on them, and keep the record
as the test suite.

### Make shared boundaries identical instead of tolerating their difference

Clipper truncates each crossing it computes to its integer grid, up to √2
units off the edges that cross there (about 2√2 when the crossing is cut
on a segment that ends at an earlier crossing). A region cut at that point
and a region holding the same edge whole then held two different segments
for one boundary, and the snap stage, deciding pixel by pixel, could route
them apart. A band along each pixel's side absorbed the difference; it was
first a fixed 1e-7 mm (at 2³⁰ units per metre a unit was larger, and cells
failed), then four units derived from the scale. It still left two ways to
stop the build: a crossing within a unit of a pixel's corner, and a shared
edge exactly half a millimetre off a cell edge (x = 4.0005, 4.0015,
3.9995), where vertices went to one pixel and the segment, tested against
the band, to none. Removing the band, so a segment passes a pixel only
through its inside, fixed the half-millimetre cases. Putting every vertex
of a cell into each segment passing within a few units of it (the join)
made the regions' shared boundaries the same segments between the same
integers, which fixed the crossing near a pixel's corner and left the
band nothing to absorb. Sharing one set of hot pixels between a cell's two
triangles was a simplification, not part of the fix. When a tolerance
absorbs a disagreement between two representations of one thing, look for
a way to make them one representation.

### A tie nobody decides is decided by something far away

Shortening one wall moved the ground beside it 127 m from the cut. Nothing
real reached that far: the survey values going in were the same. The ground
beside walls is a grid, a grid's squares can be split along either diagonal,
and the triangulator took one or the other depending on every point of the
200 m square. Of 11,680 links that differed, 11,678 were such diagonals.
Deciding every tie by position alone (`settle`, surface.py) stopped it at
10 m. When something changes far from an edit, compare the inputs first, then
look for equal choices.

The second cause was one yes or no for a whole connected patch: a wall's end
could turn it 115 m away, by 41 cm. Without those votes the ground agreed
with the survey as well as with them.

### Profile before tuning, and make repeated work see only its part

At a 4 m grid the benchmark took 66 s, 46 of them uniting every road
ribbon in the place once per terrain row. Cutting each layer into rows by
halving, skipping polygon work for cells no boundary reaches, and giving
each cell only the polygons near it brought the same build to 11 s and a
1 m grid to under a minute. When a stage loops over rows, cells or chunks,
check with a profile that each pass handles only its own share of the input.

### Hold only what the next step needs

The ground partition kept every grid cell until the end and the build held
every chunk's records until it wrote them, so a 1.6 km² place at a 1 m
grid ran out of heap (3.4 GB live). A cell's tiling depends only on its
four edge neighbours and a chunk is final once its row is, so the build
now works through the grid a few rows at a time and writes each chunk row
when it is finished. A cache of every grid vertex read (a V8 Map, which
also stops at 2²⁴ entries) and osmium's export read as one string (a
512 MB cap) went the same way. When a stage loops over cells, rows or
chunks, ask what each step needs from the others, and measure live heap as
well as peak memory at the largest real size (the chunk build's `npm run bench` did; it is retired). At a 1 m
grid now (live heap after a forced collection at each chunk row; the
synthetic row-house place, an M-series Mac under load, 2026-11-11), before
and after chunk format 4:

| Place | Format | Build | Live heap | Peak resident |
|---|---|---|---|---|
| 0.49 km² | 3 | 15.1 s | 57 MB | 0.44 GB |
| 0.49 km² | 4 | 14.1 s | 43 MB | 0.40 GB |
| 1.6 km² | 3 | 48.4 s | 119 MB | 0.73 GB |
| 1.6 km² | 4 | 37.4 s | 99 MB | 0.69 GB |
| 6.4 km² | 3 | 201 s | 334 MB | 1.85 GB |

Memory still grows with area, about 50 MB per km², through inputs held
whole for the build (OSM features, road parts and centrelines, layers cut
into rows, records waiting for their chunk row, the raster); the default
V8 heap of about 4 GB puts the limit near 60 km² at a 1 m grid.

### Ship what the game reads, and let it derive the rest

Format 3 shipped the ground as meshes: every vertex's position, normal and
UV as float32, indices as uint32, and the provenance (OSM keys, tags,
rules) beside them. The game reads none of the provenance and can compute
positions, normals and UVs from the heights and the cut cells' millimetre
corners. Format 4 ships a chunk's heights with an apron, a uint16 owner per
cell and 16 bytes per cut triangle, and moves provenance to bake-input
files the game never loads. On the row-house benchmark at a 1 m grid
(2026-11-11):

| | 0.49 km², 48 chunks | 1.6 km², 120 chunks |
|---|---|---|
| Format 3 output (JSON + binary) | 65.2 MB | 208.6 MB |
| Format 4 shipped | 9.7 MB | 28.1 MB |
| Format 4 bake input (not shipped) | 12.9 MB | 42.3 MB |
| Near chunk binary, smallest / median / largest | 99 / 219 / 264 KB | 100 / 236 / 298 KB |
| Far tiles (4 × 4 chunks each) | 4 × 20.5 KB | 16 × 20.5 KB |
| Manifest; largest region index | 618 B; 3.2 KB | 618 B; 8.2 KB |

A median near binary is 101 KB of heights and owners (fixed at 128 m
chunks and 1 m cells) and about 118 KB of cut triangles: 1 265 of 16 384
cells cut, 5.8 triangles each, in this dense synthetic grid of streets.
Over HTTP it compresses to 83 KB (gzip) or 55 KB (brotli). Before
designing a format's fields, list who reads each one; a field nobody reads
is the cheapest to remove, and data the consumer can derive exactly need
not travel.

### A processing grid is not a shape; keep it coarse

The far levels first ran the ground partition at the terrain grid, so
that every boundary got a vertex at every survey triangle edge. On
the first test place the three level partitions took 84 s on top of a 29 s
build. A partition's grid only decides where along a boundary its
vertices fall, not the boundary, so the far levels now partition on 4 × 4
terrain cells and add survey vertices exactly where the height needs them:
on a tile edge every one (they lie on its line), on a boundary only a
survey vertex lying exactly on it, which splits the edge without moving
it. The same build takes 47 s. When a stage works on a grid, ask whether
the grid decides the result or only organises the work, and size it for
the work.

### Find where an artefact comes from before working around it

Far ground drawn at the water level over a pond a level dropped would
fight the water plane, so round 2 lifted far ground half a tolerance above
the water. The lift bent the surface wherever the survey crosses the
water; the mesher then needed every water crossing as a vertex and the
waterline between them as constraints, and three rounds of fixes to those
broke the bound on steep and stepped shores, threw on ponds at tile
corners and hung for 16 minutes. The ground sat at the water level only
because the mesher clamped it there: drawn at the survey, as the near tier
draws it, it lies under the plane, which draws the pond. On the first test place
no far ground sat over survey below the water at all. Removing the lift
removed the water from the mesher. Before adding machinery against an
artefact, find which inputs make it and whether an earlier choice of
yours does.

### A thing drawn by where a surface crosses a plane is not a shape

The water was a plane over everything, and the far shore was where each
level's mesh crossed it. Four rounds moved that shore four ways (a lift,
a cut, the survey, a build stop for flat water), because where a coarse
mesh crosses a plane depends on the mesh, not on any shape. Round 5 made
the water an owned shape: triangles at the water level, the waterline's
vertices shared with the land. Pinning those vertices then showed the
waterline's own generalisation (opening and closing) moving it metres up
cliffs, which the plane had hidden; the line is now generalised only
inside the band where the survey lies near the water. When something's
edge keeps going wrong, check whether it is a shape at all.

### Far levels: what they cost

Format 5 (docs/SHAPES.md), at the default levels, an M-series Mac,
2026-11-11; base is format 4 at cbae96c, same machine and hour.

| Place | Build | Peak resident | Level 1 | Level 2 | Level 3 |
|---|---|---|---|---|---|
| Row houses, 0.49 km², 1 m grid | 14.8 s (base 10.7) | 423 MB (398) | 7.0 k triangles, 0.16 MB mesh, 1.51 MB in all per km² | 1.4 k, 0.03 MB, 1.36 MB | 1.0 k, 0.02 MB, 1.35 MB |
| Row houses, 1.59 km², 1 m grid | 45.7 s (33.8) | 678 MB (676) | 5.5 k, 0.12 MB, 1.46 MB | 1.3 k, 0.03 MB, 1.35 MB | 1.1 k, 0.02 MB, 1.34 MB |
| The first test place, 1.63 km², 1 m grid, 64 m chunks | 47 s (29) | 473 MB (485) | 56 k, 1.20 MB, 1.35 MB | 15 k, 0.32 MB, 0.42 MB | 5.9 k, 0.12 MB, 0.17 MB |

The row-house ground is a smooth slope, so its meshes are tiny and the far
records dominate: every row house at every level, as JSON records of about
200 bytes each, the same encoding as the near chunks'. The first test place's
mesh is 0.17 to 1.35 MB per km² against 15.5 MB for the near tier, and the
prototype's 0.36 to 2.39 MB (viewer/lod/DESIGN.md).

### Stiff ties want a direct solve

The way fit ties overlapping ways with a penalty heavy enough to hold them
within a millimetre. Solved by conjugate gradients with each way's own
block as preconditioner, a penalty that light left a footway 2.6 cm off
the street it overlaps, and one heavy enough took hundreds of iterations
on two ways or did not converge (2026-11-11). The heavier the ties, the
stiffer the system and the less a per-way preconditioner sees of it. A
sparse Cholesky in minimum degree order solves the same system directly,
however stiff, with no convergence test to choose, and the network of
chains joined at junctions keeps its fill small. Prevention: before
weakening a requirement to make an iterative solver converge, check
whether the system is small and sparse enough to factorise.

### Judge samples against a local fit, not the result

A robust weight taken against the smoothed result treats a kink in a
street's profile as an outlier, so it is smoothed harder and moved further:
a 25 % street meeting a level one moved 0.60 m where 0.31 m is the least
that passes. Judged against a local quadratic over the check's span, which
follows a kink or a vertical curve but not a wall or a pile, it moved
0.35 m (ribbon prototype and tests/way-grading.test.mjs, 2026-11-11).
Prevention: an outlier test should model everything the result is allowed
to keep.

### Make the check a constraint, not a target

The way fit's first model smoothed each way's profile with a fixed-weight
penalty chosen so a 25 % street meeting a level one passed the check. Just
outside that case it failed: a 12 % kink moved 2.35 times the least move,
the result ignored the place's limit, and harmless undulations that
already passed moved by up to 14 cm (review of 2026-11-11). Fitted as least
squares subject to the check as hard limits, passing ground comes back
unchanged and failing ground moves by the least amount, which an
independent solver confirms (tests/way-grading.test.mjs). Prevention: when
a result must pass a check, put the check into the problem as a
constraint; a weight tuned on one case is a guess about all the others.

### Let the check read what is drawn, and give the solver no loophole

A change of grade that subtracted the turning of the way (so a plane read
nothing at a corner) let the fit tilt a curved path and hide a change of
grade the path really had: the check read 0.15 where walking the drawn
centre line read 0.22. A check on only the centre line and edges missed
the sawtooth that tilt changes put on the lines between them, crossing the
cells' diagonals (up to 0.43 against a limit of 0.15). Prevention: measure
the drawn surface along the lines people use, and test the check against
an independent measurement of the drawn result, not of the model's
unknowns.

### A joint least-squares fit spreads change into what should stay

Fitting every way at once, a steep side street's transition was cheapest
in least squares when the level main street tilted too: its far edge moved
15 cm over 40 m. Fitting wider ways first and holding them fixed for
narrower ones leaves the main street alone, and turns a narrower way that
cannot meet its limit into a reported failure instead of a quiet compromise
(2026-11-11). Prevention: when one part of a model should yield to
another, solve them in that order rather than weighing them together.

### A fit on plan coordinates answers by where the thing stands

A narrow outline left one row of roof cells, which fixes no plane. The
plane's least-squares fit ran on plan coordinates as they are and judged
"no solution" by a pivot under 1e-12: near the plan's origin that threw
(and stopped a whole district's roof shapes), 250 m north the rounding in
the sums hid it and the row was read flat with a plane error of 0. A
check for the null alone would have kept the second (2026-12-17).
Prevention: fit on places taken from the points' own middle, decide "not
enough to fit" from the points' geometry in metres (their spread across
their best line) before fitting, and test the same shape at several
places, one as far out as projected coordinates run. The same test then
showed a second kind: on cells at exactly one height a gable's fitted
fall is ±1e-17, and `slope < 0` took its sign as a roof, so whether a
gable was found, and its ridge's direction, changed with the place.
Compare a fitted slope with a tolerance stated as rounding, and record a
direction only from a fit that passes its own checks. A third kind, found
by the change's reviewer: "is a fit possible" is not "is the fit read from
enough". A row of 60 cells with one cell beside it passed the check for
one line, and that one cell, a metre higher, made the roof a 45 degree
skillion with a plane error of 0. Prevention: ask how well the points fix
each thing the fit reads (here the fall across the line, by the points'
squared distances from it), with the limit worked out from the reading's
own tolerances, and count each point's say to a limit: a plain sum of
squares let one cell 3 m off stand in for nine beside the row (the second
reviewer's find). [measured, by the change's author,
tests/roof-shapes.test.mjs]

### Lengths are not whole numbers of spacings

`Math.ceil(length / spacing)` gave an 80 m way at 33° 81 station
intervals, because its length came out as 80.00000000000001; the extra
station put five changes of grade in a window built for four and made a
passing undulation fail. Arc lengths summed from rounded segment lengths
put a change exactly one span on inside the window it should start
(2026-11-11). Prevention: compare rounded lengths with a tolerance stated
as rounding, and test geometry at angles where the coordinates are not
round.

### One row over many unknowns makes a sparse system dense

Capping the total slack of every limit with one constraint (Σ e ≤ E) put
every slack into one row of the interior point method's system, so its
factor filled in: 14 ways took 25 s. Holding each limit to its own slack
took 4.4 s for the same least total (2026-11-11). Prevention: before
adding a constraint over many unknowns to a factored system, count the
fill it adds to GᵀΣG.

The dense row came back with the lexicographic slack (phase 2 holding the
slacks' total, 2026-11-12): kept out of the factor and added to each solve
by Sherman and Morrison's rank-one formula, it costs two more back
substitutions a step, and a held road took 2.4 s instead of 20 s.

### A smoothing measure must still see what it smooths away

A change of grade read over one chord of 4 m ignores the creases a
triangulation leaves, but it reads a step of height H as H / 4: a
staircase of 0.4 m steps passed a limit of 0.1, and the least-squares fit,
which goes as near the ground as the limits let it, found it, drawing a
25 % street meeting a level one as a saw of 130 % rises (2026-11-12).
Reading every chord up to 4 m keeps the creases at their own small size
and fails the step. Prevention: when a measure is made robust by
averaging, ask what the optimiser it constrains can hide inside the
average, and test that shape against it.

## Sources

### One frame for every source: a datum read under another's name put the lidar 1.3 m off the map

The survey's point cloud lay about 1.3 m from the terrain and the map. The
USGS's public EPT copy of the survey says Web Mercator on WGS 84, but its
sources are NAD83(2011) / a state plane system with NAVD88 heights, and
PDAL took them to EPSG:3857 by EPSG:9774, a null operation: the copy's
numbers are NAD83(2011) under WGS 84's name (each source's own bounds,
taken there with no shift, are the copy's bounds to the millimetre). The
terrain service, asked for EPSG:4326, applies ESRI:108190 to its NAD83
rasters (its NAD83 and WGS 84 exports of one window lie (−1.17, +0.54) m
apart, where ESRI:108190 gives (−1.162, +0.551) m), and the map is WGS 84,
so the two agreed and the lidar did not. The roof step's ground check never
saw it: it compares heights (median −0.002 m), and a horizontal shift shows
only on slopes. With the shift taken out, the survey's ground on slopes
against the terrain went from a median |dz| of 0.445 to 0.061 m, and the
roofs' fit to the map's footprints from 0.676 to 0.722, best at no shift
(it was best at about 1.3 m before). Prevention: every source states its
horizontal and vertical datum (the heights' as a code in its source
record, from what its provider publishes) and goes through one module
(pipeline/lib/datum.mjs) to one frame, WGS 84 as ESRI:108190 gives it; a
datum it does not handle, a bare "NAD83", WKT2, a source stating no
vertical datum and a source stating none are refused by name. The one exception, named in the module, is the bridge
inventory: "datum unstated, used only to match decks to inventory records,
at about 30 m". An EPT's own srs is not read for its datum: the fetch reads
its sources', each one checked on its own (a median over them hid one
shifted source of three, found in review). [measured by the author,
2026-12-04: the null operation, the service's two exports, the refit on
one place; the refit by a script of the author's own, not by the
pipeline's code]

### The terrain service's limit is per request; ours was the guard

The USGS 3DEP image service allows 8,000 × 8,000 px per request and in
practice about 7.5 Mpx; the fetch already sends bands of rows. The
8,000 px height refusal for a whole place was our own guard, not the
service. [measured]

### A terrain export locked to the survey's own pixel grid joins without resampling

Differences on shared rows were at most 0.2 mm. [measured]

### The point cloud streams

The roof step read 1.1 GB for 664 M points with memory flat in the point
count. For a batch: fetch, verify against the bucket's checksums, use,
delete. [measured]

### Survey coverage is a patchwork

Neighbouring areas can need surveys of different years, and not every
survey has a fast cloud copy. Check which survey covers each area before
planning a batch. [read]

### Check input coverage before building

A clip polygon near the raster edge, or no-data inside it, surfaced as a raw
sampling error deep inside meshing. Real coastal 3DEP crops have large
no-data regions. Check that the input covers everything the build will read,
once, up front, and name the first missing point.

### Pass the survey's own no-data value to the image service

The elevation image service fills the survey's no-data with 0.0 unless the
request passes the source's no-data value (-999999), and leaves out fully
empty 128 px tiles: the same pixel came back 0 or missing depending on how
the request was cut. Always pass it, and refuse an export that does not
declare it. [measured by the terrain fetch's author with probe requests,
2026-11-25]

### Fetch terrain fresh at the survey's own pixel size

Terrain fetched at 0.5 m, locked to the survey, held the decks of fixed
piers on pilings; a raster of the same survey fetched earlier for a larger
place at about 1.3 m showed most of them as no data, cause unknown
(docs/PLACE.md, Piers). Before concluding the survey lacks something, fetch
it again at its own grid. [measured by the piers author and a builder,
2026-11-26]

### About 1 % of building outlines change per map refresh

Over 77 days, 733 of 743 building outlines in one downtown box were
byte-identical; under the fit check's rule 9 (1.2 %) would go stale, almost
all real moves of 4 cm to 3 m, and no set of building parts changed. Seven of
the ten geometry changes kept the way's version (only nodes moved), so a fit
compares geometry, never the map object's version (docs/BUILDINGS.md, The
fit record and the fit check). [measured by an experiments agent,
2026-11-26]

### osmium needs sorted input

`osmium export` rejects a file unless nodes, then ways, then relations each
come in ascending id order. Real extracts are sorted; hand-written fixtures
must be too.

### Test the reader on the real producer's bytes

The synthetic GeoTIFF writer and the reader were written together, so they
agreed with each other. The first real 3DEP export was a padded 128 × 128
tile with extra GeoKeys, and its outer pixel centres read as missing through
floating-point noise. Keep one tiny real file from each producer as a fixture.

### The survey's flattened water is not sea level, and height zero is not either

The survey flattens open water to one value (-1.07 m at the first places),
and the build drew the sea there; the survey's heights are NAVD 88, whose
zero is not sea level either. Mean sea level at the nearest tide gauge is
about +0.97 m NAVD 88, so the water was drawn about 2 m low and piers
stood too tall over it (the owner saw it on the live site). Take a water
level from a source that measures the water (PHP-136).
[measured by the lead, 2026-11-27: survey value and gauge datums]

## The game

### A test that overrides the input it should exercise proves nothing about that input

The jetpack flew along the camera's look; the camera rests 8° down, so
"forward" dived 21 m/s at 150 m/s and ended in the water. No test flew by the
camera's own look. [measured, 2026-11-25]

### A put-back point must have something under it

A remembered point with nothing under it (water) makes the put-back loop:
the player is put there, falls in, and is put there again. [measured]

### One rule in one place instead of three partial fixes

While the camera is above, the player's position is not meaningful; leaving
the overhead view is the one place that decides where the player stands.
That rule replaced three partial fixes. [measured]

### A SubViewport costs little, but its container swallows the capturing click

All 3D in a SubViewport (to draw nothing under a UI column) cost at most
about 4 % frame time at 2× pixels and drew the same pixels, but a
SubViewportContainer swallowed the click that captures the mouse. The suite
stayed green because no test clicked into the world. [measured]

### The white line at the edge of built data is sky

It is the sky seen through an open step between built cells at their true
height and the flat unknown surface at 0 m. [measured]

### A check changed to accept the code's new rule cannot catch that rule

The Earth loader stopped putting unknown quads on a block's unbuilt cells
while the block's far tile was shown, on the belief that a far tile draws
its whole block, and the same commit let the unknown-surface check count
such a cell as drawn when it lay in a shown tile's rectangle. A far tile's
ground and water lie only in its built cells (its buildings and decks may
reach over a neighbour, as at level 2), so the sky showed through those
cells in the view from above, and the check passed for five days.
Prevention: a check must measure the premise the rule rests on (here, what
a tile draws), not restate the rule. [measured by the diagnosis of
2026-11-28 and a walk that looks for holes, red before the fix;
confirmed independently by the review's measure of every far tile's
triangles]

### Content-hashed tile names need no cache busting

Tiles are content-hashed in their names and cached for a year; the lists
that name them are always revalidated. [measured at a deploy: 2,375 shared names
byte-identical]

### A 25,000-triangle building in one tile ships, but costs one long loader step

A 24,844-triangle building went through the existing pieces route with no
format or game change (454 KB raw, 70 KB brotli at level 0) and was drawn
and hit by a ray. Its level-0 tile cost one loader step of about 33 ms
natively and about 95 to 108 ms in a browser, half the mesh build and half
the physics engine building its collider; levels 1 and 2 cost about 54 ms
frames each in a browser. Before such buildings are common, the step must be
split. [measured by an experiments agent on a busy machine, 2026-11-26]

### A cold first visit

The live site's first visit on a cold cache: 3.3 s to ground, 5.4 s loaded,
14.9 MB in 205 requests, nearly all compressed by the host. [measured by the
deployer's live check, 2026-11-25]

### Shader compiles follow draw situations, not world size

A renderer compiles a program per shader and per way of using it (colour or
depth, instanced or not, which light types reach the object), on first draw.
In an earlier project (the one the detailed-content method comes from)
one drive compiled 163 programs from 18 shaders during play and every hitch
was one of them; a warm-up that drew every (shader, use) pair behind the
loading screen compiled 561 at load and 0 after, in 6.6 s, about 80 ms per
cold program. Two shader resources with the same code count as two (41 of 133
were per-building copies), and a warm-up proves only what its camera drew.
[read, the earlier project's recorded measurements] So the budget counts draw
situations, and streamed content must bring none it has not declared. [hypothesis]

### Check a vertex attribute by its pixels

One renderer read a custom vertex attribute in some formats and quietly gave
0 in others, and a mesh without the attribute drew with the last value used.
Nothing reported an error. Before an attribute a shader reads is trusted,
draw it beside a reference given the values and compare the pixels, on every
graphics backend the game runs on. Every mesh drawn with the shader carries
it. [measured, 2026-11-29, PHP-30]

## Content, review and test method

### A clear space under a deck gives no pier location

The first freeway pass placed 14 inferred supports in one downtown grid
cell. The map supplied no usable pier there. Spacing and clearance could
show where a shaft would fit, but neither located a real one. The revised
pass keeps the underside and leaves the ground open. In the next cell two
dated views located a pier under a bend. The survey showed the deck but
could not resolve the shaft. Its footprint remains a visual estimate.
[measured by the author, 2026-12-14, freeway and artist builds]

### Check the underside from the street and in the exported tile

A low fence cut a visible gap in both girders because the obstacle check
treated its footprint as infinitely tall. A fixture reproduced the gap.
Using the barrier height and the allowance for its top kept the girders
continuous. The street view caught a different question from the mesh
check. At a hand-fitted pier, sampling the centre and eight corners of
each end in the near tile confirmed the foot entered the ground and the
shaft entered the slab below the road surface. Keeping these solids in
the pieces mesh also kept the road checker from reading a beam as a road.
[measured by the author, 2026-12-14, tests/freeway-supports-build.test.mjs,
tests/structure-build.test.mjs A1-21 and the two-cell build]

### Buildings from public photos alone came out mediocre

In the earlier project, buildings modelled from public photos only came out
mediocre until the owner's own footage was added: better input gave better
output. Public dated imagery comes first and the owner's photos fill the gaps
when the result is not good enough. [read, the earlier project's own account;
claimed]

### Look at the plan before the model

A building's front was built on an untagged canopy member that the map
merged into the outline; many render rounds and reviews missed it, and a
top-down plan of the map's members beside an aerial photo showed it at once.
[read, the earlier project's records]

### Give a describer the footprint; never let it guess depth from photos

Plan-depth errors reached −45 to −59 % without the footprint's sizes and
about 0 % with them (four cases, two judges). Builds from photos, footprint
and a description written first were preferred blind by the owner on both
test buildings, and only they avoided repeated form errors (nine doors for
six). This is about the plan depth of the whole building; a small unseen
size of a part the photos show may be a reasonable estimate (BUILDINGS.md,
Evidence marks). [read, the earlier project's describe and process tests;
two buildings: a first measurement]

### Structured building data fails where it cannot own form

In the earlier project structured per-building files never went away
(about 174 buildings were built from one file each by family generators);
prose was added in front of them, as a brief. Structure failed where it
could not own form (a facade spec on a fixed block: a 6 m block stood in
for a six-storey building and passed review on "no visible seam"), where
it blocked on unknowns (finished modules unplaced until every anchor was
measured, until labelled estimates were allowed), where the schema could
not say the real form (a bungalow as a flat box, windows dropped on four
faces while "the build stayed valid"), and where it was reviewed against
the spec instead of the photos. One family generator grew opt-in fields
for single buildings, 43 commits in ten working days; landmarks needed
free geometry until shared element families existed. Hence here: the file
owns form, any geometry may be given, unknowns are estimated and marked,
and review is against the photos (docs/BUILDINGS.md). [read, the earlier
project's history as summarised by its own agent, 2026-11-26; the owner
spot-checked the cited records]

### Cheaper models were weakest at reading photos

Describing three buildings, strong models got 88 to 93 % of the visible
facts right and cheaper ones 42 to 58 %; more reasoning did not help, and a
long description guide made the cheaper ones worse. Modelling from a
description, two cheap models matched the strong one on checklist scores,
but the owner preferred the strong one in 7 of 8 blind pairs, on broken
geometry. [read, the earlier project's tests, as summarised by its own
agent; a few buildings: a first measurement]

### Mechanical checks find what eyes miss

A ray check found three see-through holes in a building's shell
that two looks by eye had missed; a doorstep stopped about one
walking approach in six, which one test route passed. An automatic defect
detector took one fix round from 38 to 1, 65 to 0 and 166 to 3 findings. Of
the owner's eleven decided picks in a blind test, nine turned on broken
geometry, not form. [read, the earlier project's records]

### Give a reviewer about eight images, not twenty

Reviewers given about 20 images finished 0 of 5 times and cost 57 % of a
test's spend; with eight (four photos covering the sides, four matched
renders) the same formats finished 7 of 7 times in under five minutes. [read,
the earlier project's process test]

### A further look-review round on a decent first build buys little

After a first build, one or two review-and-fix rounds changed nothing the
owner could see in four of seven blind pairs; what stayed wrong was jank that
no review addressed. A free-form review grew a building from 336 to 781 mesh
nodes, "more like noise"; removing or simplifying is a valid fix. Give a
correction as a target measured against the photo, not "more" or "less": a
direction has no end point, so each pass overshoots and the next reverses it.
[read, the earlier project's review tests; one or two buildings each: the
preventions are hypotheses]

### Run the heavy checks once, on the final candidate

One building ran the full suite, a web build and the shader proof after each
of seven geometry and four material rounds, most of them sent back; a
material study was reviewed three times over outdated geometry. [read, the
earlier project's records; the prevention a hypothesis]

### Families and rules give breadth; a hero gives depth at great cost

In the earlier project one hero building took 168 commits over 12 weeks; two
families gave 113 and 61 buildings from about 130 and 55 commits, and
buildings complete at the first stage went from 8 to about 200 in six weeks. [measured, its
git history]

### Window grids measured from rectified photos beat windows placed by eye

Grid batches with a fitted camera and a rectified grid image lined up with
the photos almost column for column and were quick to verify; a unit whose
grid came from notes, without a camera fit, could not be checked and its
column count contradicted the photo. Exceptions need their per-storey
extents recorded, or they move sideways but keep the wrong height. [read, the
earlier project's review records]

### Fit one camera per photo before trusting an overlay

A building's description, reviewed three times against its photos, still
had the main wall 0.7 m short (the cornice line taken for the wall's top)
and every opening about a metre low: nobody had fitted a camera, and
comparing by eye agreed with the text. The other way round, a check camera
placed by hand (85 m from the building where the fitted one stands at 52 m)
made a correct tower look 3 to 6 m too tall. When something looks wrong and
an overlay must settle it, fit one camera per photo from rulers independent
of what is being checked (a known width, a dial, the footprint) and only
then read the overlay. It is a tool for a doubt, not a gate every building
passes (the detailed-content skill, Done). [measured by the visual reviewer,
2026-11-26, cameras fitted to three photos of one landmark]

### A lidar height histogram on a wall is not a ledge detector

Heights of the point cloud on a tower peaked every 2.0 m, on plain wall as
much as at ledges: the peaks are the scan lines' spacing. Stage tops matched
to those peaks are good only to that spacing; set them from a fitted photo.
[measured by the visual reviewer, 2026-11-26, one tower]

### Detail levels: stepped versions, ranges per instance, and few buffers on a phone

The earlier project drew trees at LOD0, LOD1 and a baked far impostor (a
tree's LOD0 to 35-60 m, the impostor from 90-140 m out to 600-900 m) and
parked cars and props at lod0 and lod1, each handing over by visibility
ranges; buildings had no LOD, and the web build only culled small building
meshes by size (up to 12 m long at 200 m, up to 50 m at 500 m). On a phone the
page was killed at 2 GB because graphics memory followed the number of GL
buffers (one per MultiMesh, about 8,500 small batches); regrouping into 256 m
batches, with each instance's range tested in its shader, fixed it at the
same frame time. Levels forced at one pose looked matched while at the real
switch the impostor was 5-15 % narrower. [read, the earlier project's code and
records]

### Placement must not depend on order

In the earlier project, rule-placed objects shared one occupancy state over
the whole map, so changing the order of layers changed which objects
survived. Seed by map id or world position and resolve conflicts locally.
[read, the earlier project's records]

### The process weight is itself a cost

The earlier project's working agreement grew to 435 lines with a 28,525-line
retrospective log, and rounds were spent on receipts and process records. [measured]

### Reuse the knowledge, not the geometry

None of the earlier project's built assets fit this harness's tiles: per-
building engine code, an old coordinate frame, a different ground. Its
evidence records, family grammars, defect list and review lessons carry
over. [read, a method study, 2026-11-25]

### Sabotage the contract to prove the tests check it

Phase 1 tests passed with every triangle flipped, although the chunk format
promises a winding. A test that passes against broken output does not test
that promise. For each promise in a format or rule (winding, sampling,
coverage), break the producer on purpose, once, and confirm a test fails;
then restore it from a copy of the file saved before the break. In phase
2b a sabotage loop restored with `git checkout <dirs>` and silently threw
away a step's uncommitted work along with the sabotage.

On one day (2026-11-26) reviewers' deliberate breaks found untested rules in
most branches: two of three breaks of a pier rule passed the tests; a new
wait for the ground passed both its tests when broken; a far-level band put
in the wrong cell's tile was caught by nothing; an inside-out shell passed a
solid check. A rule without a test that fails when it is undone is not
protected. [measured by the reviewers]

### An author's own break list is not evidence

Twice an author's own deliberate breaks all came back caught, and the
independent reviewer then found breaks the tests let through. The bridge
inventory: the author listed 12 breaks, all caught; the reviewer's first
round made 36, and 6 survived (after the fix round, 41 made and 39 caught,
the figure in the lead's log). The building colours: the author listed 10,
all caught; the reviewer made 11, and 1 survived. The 36/6 and 11/1
figures come from the reviewers' reports to the lead, not from the log.
An author breaks what they thought to test. Count only the independent
reviewer's breaks. [the lead's account, 2026-11-27; not re-checked here]

### Don't let axis-aligned fixtures hide geometry bugs

A gate at the end of a fence way opened no gap, but the fixture fence ran
due east, straight through a vertex of the 32-gon used to detect the gate, so
the test passed with the bug in place. Mutation testing found it. Draw test
geometry at odd angles, and confirm a test fails with the bug restored.

### A consistency check cannot see a consistent mistake

The per-cell tiling check compares a cell's regions with that cell's own
piece of the clip polygon. A wrong row cut, a dropped road part in a union,
or a whole cell given to the wrong layer all produce regions that tile
cleanly, so the check passed them. Know what each check compares against;
where both sides come from the same input, test the output against an
independent computation as well: each layer's area is tested against the
area precedence gives it, measured without a polygon library
(tests/helpers.mjs, shownAreas). A bound is not such a check: a road
ribbon's union was accepted if its area lay between its largest part's and
its parts' sum, which passed a ten-segment road with its middle rectangle
missing, and a phantom 15 m square and a roundabout that lost its island
passed a check that each part was covered. Overlapping parts make their
summed area no limit at all.

### A round trip proves agreement, not meaning

The chunk encoder and decoder walk one field table, and a test proves that
decoding the written files gives back exactly the records the pipeline
made. Shifting wall UVs by the chunk corner in both directions still passed
that test, while every wall's stored UVs were wrong for the consumer, who
reads the bytes directly. Next to a round-trip test, test what the stored
bytes mean as the consumer sees them, with a reader written from the
document rather than from the encoder (tests/reader.mjs: the ground's
triangles and heights rebuilt from the bytes, bit-equal vertices across
cells and chunks, far samples equal to near heights).

### A seam test needs input that exercises the seam rule

Ignoring the neighbouring tile's seam junctions altogether still passed
the test that neighbouring far tiles share identical edges: the fixture
had no boundary lying along a tile edge or touching one at a point, the
only cases where a tile's own cells do not show the junction. With an
area along x = 64 and a triangle touching x = 96, the sabotage fails the
test. Sabotage each rule of a guarantee, not only the guarantee as a
whole, and add the input that rule exists for.

### Test the junctions real places have

The way fit's tests passed while the trial place failed on 180 ways: the
tests had T junctions and crossings of clean straight ways only, and the
place's footways cross roads at kerbs, sidewalks join at corners, streets
hook in at 5°. Fixtures of those shapes (tests/way-junctions.test.mjs)
failed on the old model for the reasons the trial showed: a crossing with
its own surface on the road, stations 3.5 cm apart, one infeasible link
switching off the limits of a whole width class (2026-11-11). Prevention:
before trusting a model of how parts meet, dump the shapes the real place
has where it fails, and make each a synthetic fixture over a range.

### Check an output's invariant with code that does not share its construction

The way fit's fixtures all passed, and the first run on the trial place
stopped on its coverage invariant (every point of every centre line drawn
or listed), checked by the check's own segment-in-patch geometry: a loop
tighter than its width cut a corner unlisted, and earcut had left out a
corner lying straight between its neighbours, leaving a point with no
data and a seam (2026-11-11). Neither showed in any test that read the
surface through the fit's own lookup. Prevention: state each promise of
the output as an invariant, check it on every build with code that does
not share the construction, and run the real place before trusting the
fixtures.

### A part hosted by another part vanished until an invariant was tested

Buildings mapped in parts were drawn as height bands; a part standing on
another part was dropped and left a 10 m void, and every test passed. It
was found by a reviewer's attack and fixed with the invariant "every part is
drawn or listed", tested. [measured by the reviewer, 2026-11-26]

### A rule that held on one place failed on the next

The lidar rule for vertical faces found no false positives in its first
sample, 26 inland hits on both places; the lead proposed using it
everywhere. A larger sample by kind of edge found it good downtown and
wrong at the island place's water edges (14 of 40 clear faces), where
riprap, deck edges and low earth banks fool it (PHP-24). Score every rule
on every place, and on each kind of spot, before
trusting it. [claimed by the study agents, 2026-11-27, from raw-point
profiles; not independently checked]

### A plausible explanation is not a diagnosis

The lead explained deck ends hanging above the road as the map's bridge
ending early, to be fixed by carrying the deck on. Measured, that fix
mended 0 of 31 such ends downtown: most ran into buildings (PHP-135).
Measure the explanation on the cases
before proposing the fix. [claimed by the diagnosis agent, 2026-11-27;
not independently checked]

### Segment a building into parts before asking what each part looks like

The catalogue test (model-notes/2026-11-28-catalogue-pick.md) asked one
answer per zone for a whole building, with a "second part" field as the
patch: a lower part or "other faces", four answers more. It did not fit.
On a glass tower with a granite wing, and on a block of two differently
coloured halves, picks split by which part a model looked at; on one
tower, nine of ten runs said "other faces" and nothing says which faces.
The owner's verdict: wrong in shape (why two; which elements go where).
Nothing ties such an answer to geometry. Prevention: segment first, then
ask per part: parts from the map's building parts and from steps in roof
height in the lidar, faces from each part's outline. [measured, the run's
records; the owner's remark, 2026-11-28; the prevention a hypothesis]

### Tell a picker which building is meant by facts the harness has

In the same test the target was marked only by its outline on an aerial.
One parking structure's outline is the podium of an office tower standing
on it, and 7 of 10 runs took the building's family from the tower. The
owner asked whether the models always know what they are scoring. Give
the picker what the harness already knows of the target (storeys,
footprint size, height) beside the outline. [measured, the run's records;
the prevention a hypothesis]

### Check a test's inputs independently before the run

An independent check of the catalogue test's photos, before any model saw
them, found five photos showing mainly a neighbour, a building whose
facade runs on unbroken into the next one, a building not of the kind it
was chosen for, and a tower shown only in a photo taken during
construction. The collector had also kept a photo of a different building
in place of the right one, and found it only when it opened the photos at
full size (its contact sheet sorted the files by name). Even after the
fixes, at least three of the fourteen buildings were faults of the test
(the two entries above; the lead's count). Have someone other than the
collector open every input at full size against the outline before a
paid run. [measured by the checker and the collector, 2026-11-28; the
count of three the lead's]

### Review a paid run's harness before paying for it

The independent review of the catalogue test's runner, before the paid
run, found: the "blind" judging page of the dry run carried each model's
name about ten times in its source; a run that ran out of money would not stop, and
every later call would count as that model's failure; and the output
limit of 32,000 tokens could cut off the model that thinks longest (in
the run, one of its answers took 35,508). Each was fixed before the run,
and the review tested the stops on payment, wrong provider, missing
routing and credit-balance faults against a fake gateway. A blind
page is checked blind in its source, a run stops on money or routing
faults without scoring them, and the output limit is set from the longest
thinker. [measured by the reviewer and the runner's author, 2026-11-28]

### The same effort setting does not mean the same thinking

At one shared reasoning setting (`high`), one model made 26 of 28 picks
with no reasoning tokens and another used about 21,600 a call on average;
the first thought only when the setting was raised. A comparison that
gives models "the same settings" may still compare a model that thinks
with one that does not. Record the reasoning tokens of every call and
report them with the result. [measured, 2026-11-28;
model-notes/2026-11-28-catalogue-pick.md]

### An empty reply and an unknown answer are different outcomes

In the [wall photo study](model-notes/2026-12-20-wall-purpose-helium.md),
Helium used all 32,768 output tokens on reasoning for seven spans at
high effort. The service returned HTTP 200 with `finish_reason=length`
and no answer. With the same evidence and output limit, setting
`reasoning.effort` to `low` yielded seven complete records. The completed
pass over 39 spans cost $0.67, or $1.00 including the empty reply.
Check the finish reason and answer content before scoring. Only an
explicit “can't infer” counts as an abstention. Keep failed requests
in the cost record. [measured by the study author, 2026-12-20]

### A non-specialist judge marks obvious errors and little else

Shown the first blind page, the owner said he could judge only obvious
errors; he did not know words such as relief, projections or canopy, and
the parameter list had no grouping. A second page had grouped rows, the
catalogue's definition on every term and value, and a click to mark a
cell "obviously wrong", unmarked meaning fine or cannot tell. He made 7
marks on 2 of 14 buildings: too few to rank five models. Build the judging
page for the judge there is, and say in the result what that judging can
and cannot show. [measured, the marks file; the owner's remarks,
2026-11-28]

### Map our terms to an established vocabulary; do not pick from it

The harness had words for structure (faces, grids, parts) but no
vocabulary of styles, parts or materials. Established thesauri and
registers (the Getty Art & Architecture Thesaurus for parts and
materials, the US National Register's style list for families, the map's
tags for export) are written for cataloguers, not for a model picking
from photos, and the map's own tags are nearly empty downtown (of 781
buildings, 49 with a roof shape, 12 with a material, 0 with a style). The
catalogue keeps plain-English values and a separate map to those terms,
not shown to pickers, because a long vocabulary guide made cheap
describers worse in the earlier project (Cheaper models were weakest at
reading photos). [read, the vocabulary research of 2026-11-28, not checked
by an architect; that it holds for a pick list is a hypothesis]

### Families are defaults, not rules, and a short list misses kinds

The catalogue's families group buildings by era and construction (masonry
block, industrial loft, Late Modern and so on); use and size are kept as
separate axes, and a family's usual values are defaults a picker may
override, not rules. Written from eight buildings, the ten families had
no clear home for an open-deck garage, as their author expected: the
held-back one split five, three and two across ten runs, where nine of
the twelve buildings that are not garages got one family from all ten
(the other garage, one the list was written from, split too, but because
a tower stands on it: Tell a picker which building is meant).
Test a family list on buildings it was not written from before relying on
it. [measured, the run's records; the lead's design, 2026-11-28]

### A roof's highest-return median is not its ridge

The first housing members took their ridge from the survey's `roof_high_m`,
the median over the roof's cells of each cell's highest return. On a gable
most cells lie below the ridge, so that median sits well under it: of the
six rows the survey fits as a gable, five had slopes 25 to 45 % below the
fitted pitch, too shallow to show from the street, where the photos show the
shingle. The survey's gable fit
(`roof-shapes.json`: pitch, eave, ridge and its RMS) measures the pitch
itself. Take a roof's form from the fit, and where no single gable fits
(a row stepped in plan, a tree over the roof) say so and infer it from
members of the same type. [measured by the author, 2026-12-19]

### Match a game shot to the photo's frame before comparing

Street View's field of view in a Maps link is vertical, and the capture
keeps an off-centre clip of the page (`FRAME` in
`tools/lib/looks-capture.mjs`). Game shots taken with that angle as a
horizontal field and uncropped came out about 1.4 times too close and
shifted, so every form looked wrong against its photo. Shoot at the
viewport's size with the vertical angle, then cut the same clip; then
corners and gable apexes fall within about 20 of the photo's 1200 pixels across.
[measured by the author, 2026-12-19]

## Working method

### Stacking and wide reviews make a nine-hour branch

One UI branch took about nine hours from approved mock-up to landing: it was
stacked on unreviewed branches (three merge-and-rerun cycles), had one very
wide review brief, ran suites side by side, took scope added mid-branch and
held the deploy. [measured, 2026-11-25]

### A short break-it review finds the important things fast

A 30-minute break-it review found the important faults on one branch in
eight minutes of agent time; the first wide review of another branch took
2.3 hours to surface a dead mouse-look. [measured]

### Ask "is this needed at all" of the plan itself

The first roadmap planned 50,000 cells at uniform fidelity; a critical review
and the owner both pointed at the near need instead. A work item started
minutes after a decision that made it unnecessary was caught only by the
owner's question. [measured]

### A bar set past the approved version grows machinery

A hybrid with two coordinate treatments grew out of a bar set higher than the
approved first version; author and reviewer rounds kept refining it, because
the briefs set the bar and reviewers check against the brief. [measured, 2026-11-20]

### Generated numbers are not true numbers

"1,445 buildings" counted boxes, 528 of them opening slabs inside 9
buildings: the figure is 917. "Ground moved up to 8 m" was the maximum of the
unsolved spots. Have a figure re-derived independently, counting what the
words say. [measured]

### Play it before handing it over

At 1,000 m/s the owner found a hole in the world, a fall through the ground,
a rebuild 58 s behind and about ten wrong diagnostic lines within minutes.
The tests measured pieces (scripted, headless, no pixels); nobody had played
it, and a measured limit already said the rebuild could not keep up above
about 40 m/s. [measured, 2026-11-23]

### A pattern kill takes down more than its target

A research agent's `pkill -f` matched the desktop app's helpers and tool
servers and the owner's own processes. Kill only by PIDs you started. [measured]

### `npm test` is itself a heavy parallel job

The test runner starts test files across all cores, and many of them run a
pipeline build: one run takes a 10-core machine's load to 40 to 60 for
minutes. Count it as a suite when scheduling one suite at a time. [measured,
2026-11-25]

### Agents sharing one machine starve each other's heavy steps

With more than about five agents on one laptop, heavy steps slowed each
other: a road step took 1,196 s against 124 s at a load of 31 (another cause
not ruled out), and a game test failed 2 of 5 runs at loads of 23 to 31 and
passed alone. A load gate checked before a run lets two starts in the same
minute both pass. So one whole `npm test`, full suite or real place's build
runs at a time, scheduled by the lead; a waiting job waits for those, not
for a perfectly quiet machine. [the times and
failure counts measured by a builder and a reviewer, 2026-11-26; that the
load caused them is a suspicion; the five-agent figure is the lead's
reading]

### Measure a number or say "not measured"

"Under 8,000 px wide" was asserted for a terrain export without measuring:
8,000 px of a 0.5 m export is only about 3.2 km east to west at that
latitude. Twice in one evening a terrain number was a guess. [measured by
the lead afterwards, 2026-11-25; the rule is the lead's]

### Read the clock before writing a time

The lead wrote clock times and a date into its decision log and question
cards without reading the clock for about ninety minutes, off by up to five
hours and a calendar day; the wrong date reached a docs branch. Read `date`;
never estimate a time. [measured by the lead against `date`, 2026-11-25,
in its decision log's correction; the rule is the lead's]

### Machine-specific paths break together

176 scripts that hard-coded a tool's path all broke when the tool moved, and
scratch work in the system temp folder was lost on a restart. Keep machine
paths in one local file and durable work outside temp. [measured]

### After a fork or restart, list running agents before resuming any

Two copies of two agents ran for six minutes in the same folders. An agent
whose start folder was deleted could not run a shell and recreated the
folder. [measured]

### An agent stopped from the app cannot be resumed: reports go to disk too

Every running agent was stopped from the app before it reported; the
stopped agents could not be resumed, their work treated as cancelled, and
fresh agents had to rebuild their context from scratch folders. An agent
writes its report to a file in its scratch folder as well as returning it,
so the work survives a stop or the end of the lead's session. [read, the
lead's log, 2026-11-27]

### Never chain a branch delete after a push a pipe hides

A landing ran the push to main and the branch delete in one command, with
the output piped through `tail`. The push failed, its error lost, and the
delete went through: the commit survived only in the local object store,
and a second push landed it. A first push to a main failed once more that
day, the same retry going through; cause unknown. Push, read the result,
confirm the remote head, then delete in a separate step. [read, the
lead's log, 2026-11-27]

### A test that reads a finished build proves nothing about the pipeline

A suite that opens places built beforehand reads the same inputs on a branch
as on main, so a whole run of it says nothing about a pipeline change. A
pipeline change is shown by rebuilding the inputs and comparing
(`tools/compare-builds.mjs`). [2026-11-27]

### Keep machine paths out of recorded files

The first fetch dry run wrote absolute paths (`/Users/...`) into the
commands it records in `sources.json`. A committed provenance file must
read the same on any machine: record paths relative to the repository root
(or the place), and look at the actual output before committing.
