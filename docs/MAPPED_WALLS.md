# Connected walls in the place build

A mapped barrier can cross a street in plan and belong to a bridge above
it. A retaining wall can have a plausible height while the slope beside
it still covers the wall. The build needs both the connected trace and
the surfaces it will meet.

## Running a surveyed build

The [ordinary build](build-pipeline.html#walls) runs the fit automatically
with `--grade`, surface ways tagged `barrier=wall` or `barrier=retaining_wall`
and a fetched point cloud recorded in the place's `sources.json`. It does not
need a separate study or a list of repairs.

The tested environment is Linux with Python 3.12, GNU coreutils, a C++20
compiler with OpenMP, the zstd development library and the usual Node
and osmium-tool setup. Use an executable scratch filesystem for the
temporary numerical libraries. With the place inputs already fetched
and the survey measurements filed, an example run is

```sh
python3 -m venv "$WK_SCRATCH/wall-env"
. "$WK_SCRATCH/wall-env/bin/activate"
python3 -m pip install -r pipeline/walls/requirements.txt
node tools/machine-lock.mjs run --name=place --budget-min=<minutes> -- npm run build -- "$PLACE/place.json" "$OUT" --grade
```

The adapter reads Web Mercator EPT with LAZ nodes, a local manifest,
the survey datum, the elevation rasters and the map extract record.
Separate terrain surveys retain their own bounds. The fit samples each
raster in its own grid and leaves the gap between them unobserved.
A way can leave survey coverage and re-enter it. Fit its covered runs
separately, keeping their original direction, tags and surveyed neighbours.
A gap is allowed only outside the place. Losing in-place wall length
or cutting a solid footprint stops the fit.

All rasters must use the same vertical datum as the points. The build verifies
the source records, manifest totals, node sizes and available checksums.
A fetched binary EPT or an incomplete fetch stops the wall fit by name.
Inspect the coverage before relying on the result. A request covering
all terrain areas can still meet a source that covers only some of them.

An ungraded build, a place without surface wall ways or a place without
a fetched cloud keeps the ordinary barriers and reports why. A local
[height measurement](HEIGHTS.md) may have just `point_cloud.folder`
and a datum pair (`horizontal`, `vertical`). That record alone can
outlive its measurement files. Any additional fetch fields or a
`nodes.json` manifest in the folder require the full survey checks.

## Where the geometry changes

1. [Fit](../pipeline/steps/fit-mapped-walls.mjs) the connected traces
   before road grading. Invalid survey inputs and unsupported map cuts
   fail before the whole-place road solve. A wall's height comes from the map
   and the ground at its two sides. That ground is the survey's own ground
   returns within two metres of the wall, because the elevation raster smears
   a step. Where there are none, the raster serves from 1.5 metres out.
   Under a bridge the ground may be hidden altogether. Where the survey saw
   it at both ends of such a gap, on a straight stretch, at one grade and at
   most nine metres apart, the ground runs straight between them and a mound
   the raster has against the wall there is lowered to it. Behind a hedge or a
   planter the survey has returns but none of the ground, and the raster falls
   towards the foot of the wall. Where the lowest of those returns lie along
   the line between the seen ground at both ends, at most twelve metres apart,
   the ground runs along that line and is raised to it. `inferredGround`
   records the metres of both.
   Classified first returns inform the neighbouring
   terrain. The ordinary road grade and any authored geometry are still
   assembled by the place builder.
2. [Place](../pipeline/steps/place-mapped-walls.mjs) the fit against
   the actual decks, roofs, cuts and openings. Keep the way IDs with
   the barrier runs. A mapped deck edge may need support beyond the
   measured road surface. Inferred support and direct contact are
   recorded separately.
3. [Rebuild the tiles](../pipeline/steps/mesh-wall-terrain.mjs).
   Replace the selected runs, change nearby ground in the three closest
   levels and include wall collision at the closest level. Verify the
   encoded mesh, check the final ground and road surface, and drape the
   starts on that ground. Distant levels retain their generalised forms.

The fit changes ground samples within eight metres of a placed wall.
Vehicle pavement keeps its graded triangles and heights. A bank vertex
within half a metre of the pavement or a tunnel cut also keeps its
height. The fit gains weight up to two metres from that edge. A road
does this on its own side of a wall alone: a road that ends on top of a
wall leaves the ground at the wall's foot to the fit, unless its
pavement reaches past the wall. A vertex within 2 cm of the
pavement keeps its height at every wall: it is the pavement's edge. The
triangles between vertices can still slope. Neighbouring tiles in the
same build share these limits. A separate clearance check lets banks
change beneath a high bridge. The ground at a wall's foot may also drop away
from a deck it touches.

The original tile records, placement and ground edits share one
private workspace for the lifetime of the build. The numerical
solver lives in [pipeline/walls](../pipeline/walls). A private
research replay uses that implementation to test other inputs and
produce comparisons.
Reference geometry, scores, inspection tools and highlight colours stay
out of the regular player.

## A wall the map lacks

A survey's bare-earth grid smears a vertical face into a bank of earth. Where
the map has the wall, the fit above puts the face back. Where it has none, the
build looks for the face in the survey itself (`pipeline/lib/unmapped-walls.mjs`)
and adds it as a line, `barrier=retaining_wall`. From there it is fitted, placed
and checked with the map's own walls: one way to shape the ground at a wall.

The grid only says where to look, and where the line runs. What counts is where
the laser hit the ground. Round a spot, 3 m each way, the ground hits must part
into two levels:

- at least 1.5 m apart, with no hit in at least half of that;
- each no steeper than 35° (a slope of 0.7) and no rougher than 0.35 m;
- at most 1.3 m apart in plan.

A run of such spots shorter than 3 m is left as it is. So are a bank of earth
or rock, whose hits go on all the way up; a cliff with steep ground over or
under it; a quay, where no ground was hit below; and a spot with too few hits.
The build's log counts the spots left, by reason. The map's own word goes
first: no wall is added within 3 m of a mapped wall, pier, bridge, cliff,
shore, water, [hand-made piece](PIECES.md) or [building that is gone](GRADING.md), whose light
wells went with it, in a building, or in a vehicle road, which gets
[its own wall at its edge](STRUCTURES.md#a-wall-beside-a-road). None stands across a
path or a flight of steps; along one it does, since a path's width is a guess.

**A wall runs on to the building it heads for.** Beside a building the laser hits
too little to tell two levels by, so a wall would end a metre or two short of
it, and the ground above would run out through the gap as a bank against the
building. A wall with a building straight ahead, at most 2.5 m from its end, goes
on to it, unless

- the laser hit low ground there on the wall's upper side: a passage;
- or high ground on its lower side: the terrace goes on, another way;
- or the map has something there: another wall, a path across, a road, water.

`todo.json` says how much of a wall is that (`run_on_m`): it was not seen.
A wall that ends beside a building without heading for it stays as it ends.

**The ground beside it is drawn again.** Where the laser hit no ground near such a
wall, the survey's grid runs from its foot to its crest as a ramp, and would lie against the wall and the
house as a bank. Up to 4 m from the wall, a pixel that lies over 0.5 m off the ground on its own side, towards
the other level, takes that ground's height: the ground hits up to 4 m away, the nearest counting most, that no
wall, found or mapped, and no building hides from it. Where the laser hit it, ground that slopes or steps on its own
side stays as surveyed. The ramp stays where no ground was hit within those 4 m, and past a wall's free end, where
nothing tells how the two levels meet. The wall is then fitted on this ground, as every wall is on the survey
as the build corrected it: beside buildings, on the sites of those that are gone and behind garage doors too.

A building's own deck is not the ground beside it, so its hits are left out
first ([the survey beside a building](GRADING.md)). Walls are only
looked for in a graded build (`--grade`) of a place with a fetched point cloud.
The log says when they are not.

**The step is measured, the wall is invented.** Each is listed in `todo.json`
(`unmapped_walls`: where, its height and length, how much of that is `run_on_m`, `invented`), and its key is
negative (`w-123`), as OSM numbers what is not in the map.

**Blocks agree.** A spot is judged by what lies round it. The spots lie half a
metre apart at the same places in every block, and a line is cut at the borders
of fixed squares of 28 m, inside which its bends are chosen. All of it, the fit
included, looks less than the 150 m a block sees past what it draws
([building in blocks](WORLD.md)). Only on the site of a building that is gone can the fit look farther, up to
207 m: the site is judged from up to 150 m, and the fit reads its ground from 57 m. A block corrects the survey
round everything it sees, well past those 150 m, so two blocks still read the same ground there.

## A lined slope

People also line slopes: the sides of a reservoir, a cutting, the bank at a
tunnel mouth. Such a face leans, so it is no wall to the fit above, and its
shape is already right in the survey. Only what it is made of is missing.
Where the map does not say, the build asks the laser hits
(`pipeline/lib/smooth-faces.mjs`). Rock and soil scatter them by 4 to 7 cm
about a smooth surface, and concrete by about 2 cm, the laser's own noise.
To see that, it reads the hits on steep ground one level finer than the rest
of the build does, and leaves out those on a building. Within 8 m of one, a hit
of that level counts as the nearest of the hits read before it does, up to 1 m
off. Where there is none, it is the building's inside the outline and the
ground's outside.
The face gets the material `area_concrete`. **No ground moves.**

A square metre counts when all of this holds (`SMOOTH`):

- it is steeper than 0.8, and the slopes round it are 1.2 (50°) or more in the
  middle: earth that a machine dressed is as smooth, but does not stand so
  steep;
- the hits within 1.25 m stray less than 2.3 cm from the curved surface that
  fits them best, in at least 35 of 100 of the square metres within 3 m.

A face starts from a square metre that has 20 such within 5 m, over which the
ground rises by 2 m or more, and 10 within 5 m that pass this too. From there it
runs on, up to 4 m, over what is as steep and strays less than 3 cm: a worn or
patched part. So a smooth patch of some 12 m² in a bank that is nearly as smooth
makes the bank round it concrete too. Rock starts at 3.6 cm. The outline is
evened over 3 m.
Rock and water the map names stay as they are, and so do the sites of [hand-made pieces](PIECES.md) and
of [buildings that are gone](GRADING.md). Over any other mapped area the
smaller one shows, as everywhere: a face in a wood or a park is concrete, and
no tree is planted on it.

**The smoothness is measured, the concrete is inferred.** Each face is listed
in `todo.json` (`lined_slopes`: where, its height, slope, stray and area,
`inferred`), and the player's marked view shows it in orange. Smooth bare rock
or packed earth steeper than 50° would be taken for concrete. A lined slope
under shrubs, a rough one of stone or gabions, and one gentler than 50° are missed.
The 2.3 cm hold for the survey they were set on, whose laser errs by some 2 cm. Before
the build reads another survey, measure its stray on known concrete and rock.
From afar, where [small areas are dropped](SHAPES.md), a face shows what lies under it.
Blocks agree as they do on a wall the map lacks.

## Reusing a wall solution

The [build cache](REFINING.md#repeating-a-graded-build) stores verified
survey data and predictions for the complete fit. A build
checks the place, source records, extract, terrain rasters, point cloud
metadata, solver sources and tool versions. It rereads the bytes of
every point cloud node used by the fit. A missing node or a mismatch
with a declared checksum still fails. A changed input that satisfies
its source record requires a fresh solve.

On reuse the build verifies the archive checksum, installs the solver
from this checkout in a fresh workspace, recompiles its native kernels
and verifies the material and prediction records. It loads no programs
from the archive and takes no prior fit from the place. Every build
captures its own scene and places the walls again, including the ground
edits and collision checks. Removing the archive costs one new solve. The
machine [keeps 10 GiB of archives](WORLD_STORAGE.md), those used last.

## Reading the result

`walls.json` beside the world tree records source fingerprints, ways,
connected structures, placed ways, tile readbacks and terrain changes.
A split wall has one coverage entry under its original map ID.
`surveyRuns` counts its fitted traces when there is more than one.
Lengths exclude unsurveyed continuations outside the place. The structure
count refers to connected groups after clipping.
`surface.gradePinned` counts neighbouring vertex entries held at the
existing grade by pavement, tunnel cuts and the ground raised behind a
garage's door. The count includes repeated
entries at tile edges and across levels. It excludes the pavement itself.
`surface.waterPinned` counts entries held at a shore, whichever tile the
water is in.
A way intersecting the build may have a connected neighbour entirely
outside it. Compare each way's `in_scope_m`, `outside_m`, `openings_m`
and `inPlace` in metres. `changed_m` compares sections with the original
barrier geometry at a 5 cm threshold. A change says nothing about
accuracy. A missing original counts as changed.

A solid `area=yes` footprint with a mapped rise is one body. A cell
selection that intersects its interior gets the whole shell, owned once
per level. Its `inPlace` perimeter includes any `owned_outside_m`
beyond the selected cells. Touching just the boundary gives no ownership.
Without a mapped rise a wall is drawn along the outline, as high as the survey
shows there. What the outline holds is wall, not a yard, so the ground beside it
stays as surveyed.
A real gate, cut or ambiguous support still interrupts the fit.

`roadContact` distinguishes seated, inferred, unsupported and withheld
spans. `surface` counts edited tiles, added and changed vertices and
missing support. Counts span detail levels and may include shared
vertices. `peak` is the largest absolute change in metres. Check the
build verdict as well. A world can be written even when a check fails.

For a complete example without private data, run the single-wall
[synthetic survey](../tests/bench/wall-survey.mjs) in the same environment.

```sh
node tools/machine-lock.mjs run --name=wall-test --budget-min=<minutes> -- node tests/bench/wall-survey.mjs
```

The checked piece field can differ from the fitted surface. The wall
method can change ground inside an authored footprint. The build warns
on that overlap. `authored_ground` records moved and inserted vertex
entries by piece and level, including the largest height change at a
pre-existing vertex. Piece checks describe the earlier field. The ground
partition, shipped road checks and car starts use the fitted surface.

The original trim decisions for replaced ways are in `initial`.
`todo.json` lists remaining omissions, including the actual map segments
withheld for lack of deck support or left clear at a crossing. The
retaining wall entries still describe the step in the input survey.

## What a wall does

The build reports one purpose per continuous **placed** span in
`walls.json` under `coverage[way].purposes`. A gate can split one way into
two spans. Each has a plan trace (`line`, segments in metres east and
north of `source.origin`), length, height description, support and the
reason for its classification. The top-level `purposes` counts the total,
unknown and reviewed spans. The build works offline.

A reviewed photo can explain an otherwise unknown span. Its `review`
carries the suggestion, confidence, observation, limitation and request
hash. The original rule remains under `rule`. A purpose changes the
report alone. A seat on a bank still has to hold the bank and a guard
on a bridge still needs the bridge underneath it. No photo sets the
wall's height, material, ground, clearance or collision.

### Optional photo review

When asked to investigate unknown walls in a cell, find the spans with
`purpose: "unknown"` in its `walls.json`. Check the fitted line against
the plan so a neighboring ledge or wall on another level cannot stand
in for the target. Use a full build to identify the complete span before
filing a decision. Ordinary builds never fetch photos or contact a model.

Use the [purpose guide](../tools/lib/wall-purpose/question.txt) and prepare
a private batch outside both repositories. Each batch is one request.
The tool checks supplied evidence. Photo collection is a separate task.

* `subjects.json` maps a short code starting with a letter to
  `{"way":"w123","span":"<span digest from walls.json>"}` for each
  subject. The mapping stays local.
* Each code has a folder. Put the marked plan in `plan.png` with the
  subject in red, a north arrow and the camera markers. Include one to
  four dated public views `A.png` through `D.png` and all four oblique
  views `N.png`, `E.png`, `S.png`, `W.png` aimed at the span. The letters
  are directions of sight. Export non-interlaced 8-bit PNGs with only
  IHDR, IDAT and IEND chunks. Check the visible pixels for private data.
  See the [packet instructions](../tools/lib/wall-purpose/common.txt).
* `facts.json` in each folder holds the public map `subject` with
  `tags` and `lengthMetres` (the placed span or its parent way),
  `touchingFeatures`, `extentMetres`, `symbolKey` and `views`.
  The subject can also have a boolean `gateOnWay`. Each touching feature
  has `sharedM`, `sharedNodes` and `tags`. Supply string values for the
  [allowed physical tags](../tools/lib/wall-purpose/request.mjs).
  Each view has `id`, `date` and `source` in image order, first A and
  any further lettered views, then N, E, S, W. Optional fields are
  `marker`, `bearingClockwiseFromPlanTop` and `tiltFromVertical`. Use the
  imagery's own dates. Keep local identifiers, game views, review notes
  and private data out of the codes, facts and images.

The first command checks the packet and prints the request hash. With
an existing receipt it prints the answers and cost. Only `--send` can
make a paid request. It requires a funded
`AI_GATEWAY_API_KEY`. Review the answers against the pictures before
accepting any. For example, for a batch with codes `a1` and `a2` where
only the first has a convincing explanation, run

```sh
node tools/wall-purpose.mjs "$OUT/walls.json" "$BATCH"
node tools/wall-purpose.mjs "$OUT/walls.json" "$BATCH" --send
node tools/wall-purpose.mjs "$OUT/walls.json" "$BATCH" --accept=a1 --to-world="$TREE"
```

Rebuilding with that world tree reads `wall-purposes.json` at its root.
Filing a different decision over an existing one stops. An explicit
unknown remains in the batch. A missing, incomplete or changed receipt
stops reuse. Check charges before attempting a fresh batch. The request
includes the [tested low effort setting](model-notes/2026-12-20-wall-purpose-helium.md).
Confidence is self-reported. Keep acceptance explicit until independent
validation establishes how accurately the model labels unseen walls.

The global `wall-purposes.json` uses version 3 with no `place` field.
The report’s version 2 span digest binds the way, map roles, mapped rise,
geographic trace (both endpoints per section) and contact. When hashes
differ, every corresponding endpoint must agree within 0.2 mm to allow
for solver rounding. Ambiguous matches stop the build. The build origin can move. Retain the original
report and version 1 reviews until every old span is matched against
its original evidence. Changing a version number cannot convert a hash. When the span changes or a rule now identifies it,
the build uses the current rule (including unknown), warns and lists the
old decision in `purposes.stale` with the way, digest and reason. Review
the changed trace before retiring the old record in the world tree.
On partial builds, `purposes.unmatched` lists decisions that may simply
lie outside the selected cells. Check those against a full build.
Malformed decisions, duplicate spans and files with a `place` field stop the build.
