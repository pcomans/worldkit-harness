# Incremental world builds

Local mesh reuse and offline transfer measurements

The [contributor cache guide](CONTRIBUTOR_CACHE_PLAN.md) covers automatic read-only access to WorldKit results, opt-out and the evidence required before enabling reuse.

The [grading benchmark](GRADING_LOCALITY_PROPOSAL.md#grading-gate-0-results) measured a survey edit on two synthetic cells. All three grading computations together used 8.05% of elapsed time. The regional solver is unchanged.

## Buildings and decorations changed on the land already made

A build makes the land first: the ground, roads, structures and walls
([build-land.mjs](../pipeline/build-land.mjs)). In it a building is its basic
massing: the map's outline at its measured height. The building files and the
tree lists are not given to these steps, so none can change the land. The
finished buildings and the street objects (lamps, benches, trees) are put on it
afterwards. Each object stands on the ground as its tile draws it, mapped walls
included.

What the later steps may read of the land is named in one list and saved with
its tiles ([saved-land.mjs](../pipeline/lib/saved-land.mjs)). Every build
reads it back from there, whether it made the land or an earlier one did, so
there is one path and both give the same bytes.
[main-build](../tools/main-build.mjs) keeps the land with the checkpoints,
keyed by everything but the buildings, the tree lists, the assets pin (models
and textures) and the recipe's `object_palette` and `paint_shares`. A change to the code, the map,
the survey or a decision makes the land again. So a lamp the map adds or a new
kind of object still does.

A block takes this for each building and tree it holds, its own and those in the ring.
Of the other tree lists it is given all but the trees, so that a tree no list
has still fails its build.
A hero across a border is therefore built in both blocks, and they agree on it
as they do today. [The test](../tests/saved-land.test.mjs) builds two
neighbouring cells apart, changes and removes a hero and moves a tree in one, and
compares every file with a build from nothing.

## Placement on a large selection

Deck segments, building and piece centroids, and street objects share
[one T0 ownership index](../pipeline/lib/quarter-owner.mjs) per build.
The deck step creates it at the first placement stage. Each 128 m bucket
keeps candidates in selection order. The original millimetre comparisons
choose the first match. West and south are included, east and north are
excluded. A missing neighbor leaves the point outside the selection.
Road validation has a different requirement because it must also read
the outer east and north edges.

**Decision.** Keep this index in the build's placement steps. Passing the
lookup through the deck result avoids retaining state across selections
and leaves the solver dependencies unchanged. The index remains in
memory as long as the deck result does.

For a lookup comparison, reconstruct 117,632 T0 rectangles in archived
statistics order. Query the center of each of the 468 tiles reporting
buildings or objects. All returned their original tile. Across three
passes the median exhaustive scan took 323 ms. Index creation and
queries together took 14 ms. These are center probes, not the original
placement workload. They cannot predict a regional build time.

The synthetic six-member conversion produced identical tile hashes,
generated lists and normalized reports before and after indexing, with
both warm and empty caches. The warm run reused both fields, roads and
45 meshes. [Ownership tests](../tests/quarter-owner.test.mjs) compare
against a scan on overlaps, sparse selections and boundary points.

## Tiles on every core

The ground of each level is made by the
[build's workers](../pipeline/lib/worker-pool.mjs), threads that run the
tasks in [tile-worker.mjs](../pipeline/tile-worker.mjs). There is one per
core. `WK_BUILD_WORKERS=<n>` sets another number, for a machine that has
other work, and also how many processes read the laser survey for the mapped
walls. One worker is the same path. Tests of one
place's ground call the same steps in turn (`buildQuarters`). In order:

1. **The partition**, in bands of 256 grid rows
   ([slice.mjs](../pipeline/lib/slice.mjs), `planPartition`, `cutBand`). A
   band also cuts and tiles the rows its own are checked against, so the
   joins between bands are checked like any other.
2. **Each quarter's borders** (`traceBorders`). The build then simplifies
   the lines quarters share, on its own thread.
3. **Each tile's mesh** (`meshPlanned`).

- **Same bytes for any number of workers.** A task gets plain data and reads
  nothing that changes while it runs. The build takes the results in the
  order it asked for them, one at a time. Checks, counts, log lines and the
  first failure reported therefore do not depend on which worker finishes
  first.
- **One copy of the ground.** The survey raster, the graded field and the
  finished partition lie in shared memory. Workers read heights through the
  same functions as the build
  ([shared-surface.mjs](../pipeline/lib/shared-surface.mjs)).
- **A failure stops the build.** An error in a tile, a worker that exits and
  one that runs out of memory all end the build and name the tile or the
  band.
- **The fitted walls too.** Each tile is read for the wall fitter, and
  refitted and read back, on the workers
  ([placed-tile.mjs](../pipeline/walls/placed-tile.mjs)). Only the fit
  between the two is one process.
- **Compressed sizes last.** `brotli_bytes` in `stats.json` is measured on
  the workers after the last step that changes a tile
  ([measure-tiles.mjs](../pipeline/steps/measure-tiles.mjs)).

[The tests](../tests/worker-pool.test.mjs) build a made-up place with one
worker and with four, each from an empty cache, and compare every file.

## A build's own copy of the code

Every build, however small, first copies the checkout's code to a private
folder and runs from there ([code-copy.mjs](../pipeline/lib/code-copy.mjs)).
The copy holds `pipeline/`, `tools/`, the installed npm packages and
`assets/materials.json`, with whatever is not committed. Its code files are
read-only. An edit to the checkout changes the next build, never the one
running.

- The version of each [solver source group](#solver-source-identity) is
  worked out from the copy, once on each thread that needs it.
- The installed models and textures are linked, not copied. They are data,
  pinned by `assets.lock.json`. Do not install other assets during a build.
- The copy is made in `WK_SCRATCH`, or the system's temporary folder, and is
  removed when the build ends. A build stopped by a signal leaves its
  `worldkit-code-…`, `worldkit-land-…` and `worldkit-walls-…` folders
  behind. The next build removes them once their process no longer runs.

[The test](../tests/code-copy.test.mjs) overwrites every pipeline file while
a build runs, then compares its tiles and saved results with those of an
undisturbed build.

## Local terrain windows

Ordinary builds [mesh near and far terrain](../pipeline/lib/mesh-window.mjs)
through the machine cache, each worker reading and saving its own windows.
A window is the square of survey and partition data used to triangulate one
tile at one level, including its margin.
The partition and shared borders are calculated first. For each window,
the builder hashes the [resolved inputs](../pipeline/lib/mesh-inputs.mjs),
then verifies a matching local archive or computes and verifies the mesh.
The log records `Reused window solution` or `Saved window solution` with
the first twelve characters of the digest. The complete digest names the file.

### Decision log

- **Reuse the terrain mesh only.** Key it by place and frame, tile and
  level, grid, exact heights and window-local owner ranks, ordered cuts, owner answers,
  water and tolerances, shared point membership and producer version.
  Recompute adjacent windows whenever their own inputs change. Resolve
  owner labels against the current partition after lookup. Assemble the
  scene, encode tiles and run validation every time.
- **Number surfaces within each window.** A smaller selection can assign
  surface 18 to the same patch that a wider build calls 38. Sort the
  distinct nonnegative partition indices in the raster and cut triangles
  together and number them from zero. Keep negative codes unchanged.
  Cache the ranked layout and evaluate every surface rule on the original
  index, recording its answer by rank. A change in boundaries, rank order
  in the layout, or any answer still changes the key. The mesher uses
  those same ranks. Before assembly, translate every triangle and every
  per-surface error back to the current partition in order. Fresh meshes,
  local hits and verified downloads all follow this rule.
  This producer change regenerates mesh archives on demand. Wall, road
  and grading keys are unaffected.
- **Share locally across worktrees.** Use the existing immutable archive
  and conflict checks. Corruption stops the build. Keep windows out of
  private remote synchronization to avoid a remote operation per tile.
  There is no public cache service. Whole-partition, assembly and encoded
  tile reuse below are experiments.
- **Bind the mesher's code, once per build.** A window binds the code that
  turns its key into a mesh ([Solver source identity](#solver-source-identity)).
  The build runs from [its own copy](#a-builds-own-copy-of-the-code), so the
  code is not read again for each window. Input comparisons run for every
  window. Small meshes can cost more to restore than compute. The larger replay below motivated local reuse.
- **Index shared points once per partition.** Fixed 256 m buckets select
  candidates. Test exact millimetre coordinates against the closed window
  bounds. A point on an edge counts for both neighbors. Bucket size has
  no bearing on which windows can affect each other.
- **Account for migration.** Adding the local-only policy changes shared
  cache code. Adopting this revision invalidates earlier wall, road and
  field keys once. Establish a compatible baseline before timing edits.
  Never replace a missing compatible result by renaming an older file.

Run [the CLI comparison](../tests/bench/local-windows.mjs) under the
machine lock with `WK_SCRATCH` set to an absolute scratch directory.
It uses disposable synthetic inputs, private cache roots and no remote.
It compares warm output with cold CLI builds. The survey edit also runs
with the original, uncached mesh callbacks to check input projection.

### Ordinary CLI measurements

One synthetic two-cell trial on Node 26.13.1, with concurrent machine load.
Elapsed time covers the CLI including verification, assembly and checks.
The machine queue exceeded 16 minutes and is excluded. A cold run populates
an empty cache. These comparisons measure all local reuse together.

| Edit | Windows reused | Grading stages reused | Warm | Cold |
| --- | ---: | ---: | ---: | ---: |
| Paint on two buildings | 45/45 | 3/3 | 9.09 s | 13.39 s |
| Survey change across a seam | 36/45 | 0/3 | 11.75 s | 12.74 s |
| Return to the original inputs | 45/45 | 3/3 | 8.13 s | 13.64 s |

The original and edited keys remained side by side. All tile inventories,
generated selections and normalized reports agreed. The separate survey
control computed all 45 meshes with the original callbacks and matched the
warm result. The fixture has no surveyed wall fit. These timings do not
predict full-region latency or capture time.

### Window transfer between checkouts

Run `node tests/bench/local-windows.mjs --transfer` under the machine
lock with an absolute scratch directory. The seed comes from the working
checkout. Two disposable copies run the contributor and cold builds.
The three paths share one installation of Node and the same npm bytes.
Only synthetic terrain windows cross checkout boundaries. The contributor
recomputes the three grading stages with each run.

These measurements use the ordinary CLI on Node 26.13.1. Three paired
trials per edit alternate run order. The denser fixture adds a 5 cm ripple
to the survey, raising the baseline tile triangle count from 4,589 to
101,585. Each cold build must save 45 unique windows. Each observed hit
must agree with the intersection of complete cold and seed keys.

| Edit | Hits | Payload | Cold | Local read | 100 Mbit/s, 10 ms | 20 Mbit/s, 50 ms |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Paint | 45 | 68,098 B | 11.66 s | 8.32 s | 8.78 s | 10.65 s |
| Survey edge | 36 | 50,090 B | 14.33 s | 10.65 s | 11.02 s | 12.52 s |
| Paint on denser terrain | 45 | 1,130,141 B | 29.10 s | 11.87 s | 12.42 s | 14.63 s |

Times are medians. The test preloads all 45 archives into each disposable
cache. Local read includes elapsed CLI time plus copy and digest checks
for the hits used. The original run did not time the unused nine copies
separately. The last two columns add an estimated serial request per hit
and one 6,346-byte index request. No actual network, signatures, connection
setup or provenance checks ran. Setup and queue time are excluded.

**Decision.** The denser paint case clears the 10% savings screen on both
modeled links. Plain paint clears it only on the faster link. For the
survey edit, the independent medians suggest a gain, but comparing within
each pair shows two slow-link regressions out of three and a median
11.4% slowdown. Treat that case as inconclusive. Keep recording both
median elapsed times and paired ratios. Measure actual request costs
before choosing a distribution policy.

All nine trials matched the cold tile inventory, generated selections,
inputs, normalized reports and diagnostics. A comment added to the
contributor's mesher forced all 45 misses and preserved output. In a
separate injected fault the test rotated valid archives among filenames.
The builder stopped on the first mismatched key. This tests misfiling,
not the authenticity of a publisher. A separate offline `npm ci` on the same
Mac reproduced all 1,799 inventory entries outside the executable link
directory and the five stage versions. The checkout trials used the
original installation. Injected changes to the Node version, operating
system or CPU architecture each changed the producer digests and stopped
the corresponding in-progress check. These tests do not measure another
machine or verify compatibility between different runtime binaries with
the same version. No public service was used.

## Solver source identity

The ordinary builder checks five groups of [producer dependencies](../pipeline/lib/solver-sources.mjs).
The place's roads read as a whole, the graded field and its automatic
comparison share one source group. Each road section, the wall fit, the
ground partition and terrain meshing have their own. Each stage still
hashes its own inputs.

A terrain window's key holds every value its mesher reads, so a saved
window is bound to little code: [mesh-inputs.mjs](../pipeline/lib/mesh-inputs.mjs),
what it imports, the archive format and the npm packages among those
imports. The lookup stops if that code imports a Node module, since a file
or a clock is not in the key. Changing how a build reports a fault, cuts the
partition or writes a tile keeps every saved window.

A road section is bound in the same way: to the fit ([way-fit.mjs](../pipeline/lib/way-fit.mjs))
and to the formulas between the survey's heights and the fit
([road-ground.mjs](../pipeline/lib/road-ground.mjs)). Its key holds those
heights. Most of the time roads take is in their sections, so an edit to
the loading steps reads the place's roads again but solves few of them.

The wall fit takes what it needs from the map and the place's settings from a
few files ([survey-plan.mjs](../pipeline/walls/transfer/survey-plan.mjs)), made
in seconds before every fit. Its key holds them, the survey's identity, the pixels of
it the build corrected and the fitter's own code. The code that makes them can change, and a saved fit stays
good while they come out the same. A block's key also holds its cells: only the
walls within 50 m of them are fitted, each from the first such stretch to the
last, and one mapped as an area whole (`near_walls`,
[observe.py](../pipeline/walls/transfer/observe.py)). What the fit decides about
a spot it reads from the wall near it, not from the whole of it: where its
samples stand from the map segment they are on (`network`,
[graph.py](../pipeline/walls/fit/graph.py)), and whether it stands on a bridge from
20 m of it (`ownership`, [parapets.py](../pipeline/walls/transfer/parapets.py)),
and whether the bridge's own railing is that wall from 75 m (`existing`, there).
[wall_reach.py](../tests/wall_reach.py) asks all three. The use a wall is given in `walls.json` (retaining, seat, guard) is
judged over the stretch a block has, and can differ between two blocks: it is a
label, and changes nothing drawn. Two things can still read farther. A deck is
measured from the nearest survey cell the fit has, so a long bridge by a wall can
be read from another cell in another block. And where a wall runs between decks at
two heights, which one it stands on is chosen along all of its stretch on the
bridge (`continuous`, parapets.py). The join refuses blocks that differ by it.

The place's roads and the field get heights through functions of the
steps that call them. Their keys do not hold those heights, so they stay
bound to the whole of those steps, and to [solve-place.mjs](../pipeline/solve-place.mjs),
which runs them. The rest of the build ([build-world.mjs](../pipeline/build-world.mjs))
comes after and binds nothing.

A change to a footprint can invalidate terrain even when the code is identical.

| Source edit between invocations | Grading group | Road sections | Wall fit | Windows |
| --- | --- | --- | --- | --- |
| Façade generation in `look-facade.mjs` | Reuse | Reuse | Reuse | Reuse |
| Placing objects in `street-objects.mjs` | Reuse | Reuse | Reuse | Reuse |
| Bridges in `decks.mjs` | Recompute | Reuse | Reuse | Reuse |
| Road fit in `way-fit.mjs` | Recompute | Recompute | Reuse | Reuse |
| Wall subprocess in `walls/fit/class.mjs` | Reuse | Reuse | Recompute | Reuse |
| Shared rules in `classify.mjs` | Recompute | Recompute | Recompute | Reuse |
| Tile planning in `slice.mjs` | Recompute | Reuse | Reuse | Reuse |
| Mesher in `far-mesh.mjs` | Recompute | Reuse | Reuse | Recompute |
| An npm package none of them imports | Reuse | Reuse | Reuse | Reuse |

The table assumes identical input values, runtime and installed dependencies.
It describes key eligibility. A missing or damaged object cannot supply a hit.
Tile assembly, placement and validation still run.

### Decision log

- **Separate cross-build reuse from changes during execution.** Trace static
  imports, reexports, JSON and literal package loads from the producer steps.
  Include the wall fitter’s copied scripts, native kernels, Python sources
  and the JavaScript helpers it loads from the checkout. For changes during
  execution, run from [a copy](#a-builds-own-copy-of-the-code).
- **Keep uncertain dependencies together.** All three groups include the Node
  version, platform, architecture, the archive format and the installed files
  of each package they import, with the packages those declare. Grading
  includes the build entry point and the material table too. This can
  invalidate more than necessary. Nested installations that could shadow a package
  and unsupported dynamic imports stop lookup. When adding a subprocess,
  a non-imported data file or a new producer step, register its inputs
  explicitly and test invalidation. The parser cannot infer arbitrary I/O.
- **Start a new key generation.** Existing entries stay in place. Do not
  relabel an older solution with a new key. A first adoption can require
  one cold solve per stage unless a compatible result is already available.
  The archive format, private synchronization and solver equations are unchanged.

## Resolved paint edits

Run the [transfer benchmark](#contributor-transfer-costs) with `--paint`.
It exercises the six-object regional scope. A podium and tower change
colour alongside a separate building. The runner verifies the two exact
changed files. It repeats the paint edit with a third building's footprint
enlarged and with that building deleted. A separate invalid pick must give
the ordinary CLI's refusal before a solution directory exists.

### Decision log

- **Resolve buildings before lookup.** Fable identified the risk of
  omitting a value that changes a material or inherited colour. Use the
  ordinary resolver to validate look identity, fit and part membership.
  Only files the world tree selected and the resolver accepted can
  participate. Keep the resolved grading arguments, including footprints,
  in the solver keys. Partitions retain their parameters and solver keys.
- **Omit only explicit palette choices.** The [projection](../tests/bench/finish-reuse.mjs)
  rereads each selected look, checks the raw digest against the initial
  inventory and compares the parsed result with the live record. Require a
  byte-exact round trip through the fixture writer's JSON encoding. A
  different encoding retains the raw file digest. In a private copy,
  mark only explicit wall colour picks that resolve to the palette entry
  for the zone's material. Retain inheritance instructions, unknown picks,
  material, fit, outline, storeys, part order, notes and every other input.
  Tag projected digests separately. Bind the palette, catalogue, resolver
  and projection code through the producer inventory. Always generate the
  façade from the untouched record.
- **Keep both boundary checks.** Derive task scopes from a single complete
  inventory at entry. Compare against a fresh unprojected inventory at exit.
  A paint change during the build still invalidates the run. The two checks
  cannot detect transient edits reverted between observations. Per-task
  input checks still run.
- **Isolate the experiment.** The runner operates on disposable, trusted
  fixtures. It cannot establish independence for arbitrary building edits.
  It always performs current tile assembly, encoding and validation in this
  mode. Ordinary builds do not use this projection.

Independent review found that the fixture helper shared a mutable tower
colour across buildings and subsequent fixtures. A regression test reproduced
the alias. Each member now receives independent answers. The pilot run is
excluded.

### Results

Three rotated trials per edit. Times in seconds are medians with ranges.
Each consumer began with no local entries. The link column adds modeled
transfer at 20 Mbit/s with 50 ms per serial request to local reader time.

| Edit | Clean CLI | Empty rehearsal | Local reader | With link |
|---|---:|---:|---:|---:|
| Paint on two buildings | 8.96 (8.81–9.37) | 11.59 (10.56–12.53) | 3.93 (3.88–4.27) | 4.37 |
| Paint and resize | 8.80 (8.76–10.52) | 11.39 (10.24–11.55) | 10.63 (10.13–10.70) | 10.68 |
| Paint and deletion | 8.85 (8.57–9.34) | 10.43 (10.08–10.47) | 10.59 (10.20–11.56) | 10.64 |

All nine readers matched the clean controls, including diagnostic logs and
tile bytes. Paint alone changed seven delivered GLBs and reused all six
regional entries. The input inventory changed only at the two intended
look files. The two geometry edits forced all six misses and cost more
than the ordinary build. The deliberately invalid colour produced the same
refusal before either build opened a solution directory. These measurements
do not cover a family generator change, public downloads or a live world.

A separate local check of the fine-grained rehearsal compared the same
two-building edit, the original single-building edit, the edge survey
edit and the unchanged baseline against independent clean outputs. With
the original baseline available, the four runs performed respectively
7, 5, 6 and 0 tile assemblies and the same number of encodings. Only the
survey edit performed terrain meshing, with nine windows recomputed.
These counts come from a single check per input. They do not establish
a timing advantage over the six-object approach.

## Contributor transfer costs

The [offline benchmark](../tests/bench/incremental-transfer.mjs) asks which
results are worth transferring to a contributor with an empty machine cache.
It runs entirely on made-up inputs. With the [machine lock and scratch
directory](#phase-0-result) configured, run

```sh
node tools/machine-lock.mjs run --name=fixture-transfer --budget-min=<minutes> -- nice -n 19 node tests/bench/incremental-transfer.mjs
```

The producer must match an independent clean build before its entries
become available. Each measured build has its own empty directory.
The runner rotates three execution orders per edit and records elapsed
time, object counts, bytes by stage and copy time in `report.json`.
The ordinary CLI measures the cost of building today. The empty rehearsal
includes instrumentation, dependency auditing and cache writes. The reader
runs the same rehearsal with access to a local inventory. It copies bytes
only for exact hits, checks their digest against the inventory and runs the
normal archive checks before installing them. No public endpoint is involved.

For each arm compare delivered tiles byte for byte, source and generated
inventories, six normalized reports and the diagnostic log. Ignore progress
formatting, cache messages, paths, timing and memory in logs. Check that
the number of computations agrees with misses, including nested mesh tasks.
Compare the producer inventory again after every trial. All three cases
exercise successful builds. A fixture bridge warning should persist.

### Decision log

- **Measure the whole edit.** Screen for at least 10% lower median elapsed
  time than the clean CLI for each edit class. Keep the instrumented empty
  control to distinguish the cost of rehearsal from work saved by reuse.
  A faster isolated stage alone cannot establish a contributor benefit.
- **Account for object count.** The model adds one index request and one
  serial request per hit, including payload transmission, to measured
  local copy and verification time. A miss in the index costs no request.
  Model 100 Mbit/s with 10 ms per request and 20 Mbit/s with 50 ms.
  These are sensitivity cases. No DNS, connection setup, authentication,
  retries, signature verification or parallel fetching are simulated.
- **Keep the trust boundary local.** A private parent process owns both
  sides of this experiment. It measures neither hostile input handling nor
  cross-machine compatibility. No contributor credential, public interface,
  distribution format or new source of production cache hits is introduced.

Fable recommended measuring latency and transfer separately, testing a
corrupted object and comparing final bytes. Independent review identified
an order bias in the pilot and requested a matched control and direct
checks for skipped work. The revised runner includes all three changes.
The [fault tests](../tests/incremental-transfer.test.mjs) change a staged
source after inventory and inject an extra computation. These are deliberate
faults, separate from observed benchmark outcomes.

### Results and decision

Three rotated trials per edit with simultaneous machine activity, in seconds.
The first three columns report measured medians with ranges. The last two
are modeled totals. The reader started with zero local entries on every trial.

| Edit | Clean CLI | Empty rehearsal | Local reader | 100 Mbit/s, 10 ms | 20 Mbit/s, 50 ms |
|---|---:|---:|---:|---:|---:|
| Unchanged | 8.90 (8.81–11.53) | 15.99 (12.98–19.91) | 5.09 (5.07–5.49) | 6.12 | 10.22 |
| Façade paint | 9.80 (8.84–12.81) | 13.94 (12.93–24.41) | 5.55 (5.16–7.71) | 6.46 | 10.13 |
| Survey at shared edge | 9.39 (8.73–10.07) | 13.26 (12.75–14.38) | 12.97 (11.18–13.38) | 14.16 | 18.89 |

The producer inventory contained 141 entries and occupied 19,706 bytes.
The following totals include that inventory. Each requested object had
a distinct key. No other machine or network was used.

| Edit | Objects copied | Total bytes | Actual work after lookup |
|---|---:|---:|---|
| Unchanged | 96 | 696,147 | No solver, terrain partition, mesh, assembly or encoding work |
| Façade paint | 86 | 590,835 | Five assemblies and five encodings |
| Survey at shared edge | 114 | 433,757 | Three solves, three partitions, nine meshes, six assemblies and six encodings |

All nine readers matched the clean CLI. All 45 tiles still reached the
writer. The unchanged and paint cases clear the screen on the faster
modeled link. Neither clears it on the slower link. The survey case fails
even locally. Reuse saved work relative to the instrumented empty control
but the overhead consumed the gain against the ordinary builder.

**Keep distribution disabled.** In the paint case, 80 of 86 requests
would fetch assembly or encoding results. At 50 ms each these alone cost
4 s in serial latency. Measure a smaller set of tasks before committing to
a distribution format. Prioritize verified regional solves and partitions
when their inputs match. Account for cold writes and skip speculative work
that loses to the ordinary path. These results cover one synthetic finish
pair and one survey change. They cannot predict a global hit rate, the
edit mix or platform eligibility.

### Regional results only

Append `--regional` to the offline command to test a smaller inventory.
The producer and reader bind the same sources. Cache the
roads, graded field, automatic field and three terrain partitions only.
Always assemble and encode all 45 tiles. A partition miss runs every mesh
in that partition. The following timings predate the [resolved paint
projection](#resolved-paint-edits).

| Edit | Clean CLI | Empty rehearsal | Local reader | 100 Mbit/s, 10 ms | 20 Mbit/s, 50 ms |
|---|---:|---:|---:|---:|---:|
| Unchanged | 12.14 (9.02–19.34) | 10.94 (10.70–15.82) | 8.53 (4.16–9.03) | 8.62 | 8.97 |
| Façade paint | 9.42 (9.10–9.45) | 11.02 (10.69–11.66) | 4.12 (4.09–4.48) | 4.21 | 4.56 |
| Survey at shared edge | 9.22 (9.12–16.09) | 11.00 (10.53–22.03) | 11.17 (10.97–20.44) | 11.18 | 11.22 |

Three rotated trials per edit, seconds as above. All nine matched clean
outputs and diagnostics. The first two edits fetched six objects totaling
226,036 bytes including the 851-byte inventory. The survey edit fetched
only the inventory and recomputed all six tasks. The producer and consumer
ran in separate processes on one machine. Machine load varied substantially.
Compare each reader with its own controls. The two experiments ran at
different times.

**Decision.** Focus further local experiments on regional reuse for
finish edits. Paint cleared the 10% screen under both link assumptions
even after rebuilding all assemblies and encodings. Misses still cost time.
On the survey edit the median reader spent 1.98 s outside the timed builder
on startup, verification and shutdown. This interval is comparable with
the gap to the ordinary CLI. Measure those costs separately before changing
the validation policy. A survey edit cannot safely reuse a partition from
this experiment. Do not generalize a fixture exception to arbitrary looks.

Fable requested explicit accounting for lost hits and all-miss costs.
Independent review confirmed that the runner requires six misses for a
survey edit and 45 assembly and encoding calls for every reader.

## Large terrain archives

A stored field passed its file checksum but ended inside the road mask.
In an isolated reproduction on Node 26.13.1, V8 serialized 4,294,975,527
bytes. One Zstandard call preserved only 8,231 bytes, the remainder after
4 GiB. The checksum covered the already truncated stream. Missing bytes
cannot be recovered from that file.

### Decision log

- **Frame JavaScript solver data.** Use one [versioned archive](../pipeline/lib/solution-archive.mjs)
  with 8 MiB input blocks. Separate the six dense field columns from V8
  metadata so the writer never needs a second grid-sized buffer. The
  metadata limit is 512 MiB for fields. Other stages use the full unsigned
  32-bit section length. Raw typed arrays require matching byte order.
- **Verify before sharing.** Hash the original bytes before compression
  and verify the stored bytes independently. Compare the staged result
  against the solve, including metadata order and exact column bytes.
  Derive column lengths from the current grid. Keep the existing immutable
  installation and conflict checks.
- **Invalidate through the existing source fingerprint.** Leave old files
  in place. This also changes road and wall keys because both include shared
  libraries. No solver equations or remote sync rules changed.

An offline synthetic field with 268,435,459 vertices (4,294,967,344 column
bytes) passed staged verification and a cache hit with computation forbidden.
Five sentinels per column survived, including the final vertex. The mostly
zero fixture tests size correctness only. The [regression suite](../tests/terrain-cache.test.mjs)
uses smaller fields crossing frame boundaries. The Phase 2D timings predate
the archive change.

### Regional check after the archive change

In a separate offline two-cell check, the original road reader reused its
matching result. The wall reader independently restored and verified the
original fit against 16,620 survey files. Wall fitting is outside the
terrain mesh stage. The archived field solver matched the new code after
forwarding the grid count. Only the terrain field was recomputed, using
a private key bound to the original field key, pinned snapshot and selection.

The field contained 781,476,992 vertices, 98.3% of the full region's count.
Its six arrays occupied 11.64 GiB. Computation took 394.49 s, saving and
verification another 40.05 s, and a forced cache hit 32.07 s. These are
single observations excluding site preparation and grid construction.
Transmitting the 22.96 MiB archive at 20 Mbit/s would add about 9.6 s
before latency and trust checks. This estimate makes a large field a
candidate for transfer when the inputs match and redistribution is allowed.

All 42 T0–T2 meshes made from the restored field matched the earlier
displacement-only replay, including owner order. Median meshing across
three trials took 9.41 s fresh, 1.07 s with standard checks, 0.53 s with
experimental checks and 2.18 s with six forced misses. These measurements
exclude partitioning and tile writing. The two existing deck clearance
diagnostics were unchanged. This isolated run did not test release parity.

### When does a local mesh hit pay?

Pair each hit with a fresh mesh for the same window. Divide the time to
describe the inputs and read a verified result by the fresh computation
time. Use the median of these ratios. A ratio above 100% means the hit
lost time. The screening target is 20% or less. Separately compare entire
builds because misses, validation and other stages still cost time.

| Sample | Verified hits per run | Median ratio | Slower hits per run |
| --- | ---: | ---: | ---: |
| Archived two-cell replay, standard checks | 42 | 11.0–14.5% | 0 |
| Archived two-cell replay, experimental checks | 42 | 5.2–6.2% | 0 |
| Synthetic survey edit, experimental checks | 36 | 60.1% | 3 |

The replay pairs recorded per-window durations by address and iteration
across three interleaved trials. It predates the solver source split.
The synthetic run uses the packed row builder after that split. Its
`edge-shadow/profile.json` records descriptor construction, original
computation and cache access in that order. Each result must match the
original mesh and ordered error map. The [runner](../tests/bench/incremental-finish.mjs)
checks the miss set against the changed keys and writes `shadowCost` to
`report.json`. The nine misses include a second computation and installation,
so only the 36 hits enter the ratio. The fixed measurement order makes
`savedMs` an estimate.

Across three alternating synthetic survey trials, median elapsed time
was 11.18 s with experimental checks and 11.69 s with full meshing and
the same downstream reuse. A separate empty-cache CLI build took 9.82 s.
In the median experimental trial the 45 windows spent 570 ms on overhead,
including 273 ms fingerprinting inputs, 162 ms checking sources and 8 ms
decoding hits. Timings exclude the machine queue.

**Decision.** Keep the experimental fingerprint optimizations in the
benchmark. Ordinary local reuse retains the standard checks. The larger
replay cleared the screening target even with those checks. The small
fixture remains a regression risk. Track the cost of whole builds.

## Phase 2D · Cache overhead

The [benchmark](../tests/bench/incremental-finish.mjs) compares three versions of the same survey edit. Each starts from a private copy of the verified baseline cache. The full-meshing reference computes every terrain mesh. The original incremental control reuses 36 meshes with the original cache checks. The candidate reuses the same meshes and reduces the cost of each check. Only the synthetic child loads the [experiment](../tests/bench/cache-overhead.mjs). The experiment measures different verification costs for the same cache format.

### Decision log

- **Reuse file handles and verified digests.** The CPU profile pointed to repeated file reads and hashing. Hold one descriptor and one byte snapshot per scanned producer file in the child. Check the current path against the open file's device and inode. Compare every byte again with an extra byte of read capacity to detect growth. Reopen and rehash on any difference. The complete producer digest must still match the loaded code. This costs memory and open files proportional to the source tree. Dispose of the handles when the child finishes.
- **Buffer fingerprint tokens.** Each ordered input fingerprint runs at creation, before lookup and before accepting a result. Those repeated passes detect input mutation. Feed whole tokens to SHA-256 in chunks instead of making one call per token. Preserve traversal order, signed zero and string encoding.
- **Verify the benchmark itself.** Pin the original cache module digest before adding timers or substituting the two optimizations in memory. Compare all 138 task keys and the executed tasks against the shadow run. Require 276 producer checks and 414 input fingerprints on every survey trial with window reuse. Retain the independent empty-cache output comparison and the original conflict, corruption and publication checks.

### Results

Three interleaved trials per strategy, Node 26.13.1 under concurrent load, with no OS file-cache flush. The [Phase 2 commands](#reproduce-phase-2) write measurements to `report.json`. Timings below are medians and ranges in milliseconds. Each row is summarized independently.

| Survey edit | Original incremental | Candidate incremental |
|---|---:|---:|
| Window cache overhead | 1,019 (998–1,039) | 530 (512–537) |
| Window producer verification | 488 (471–494) | 159 (152–163) |
| Window input fingerprints | 454 (452–477) | 294 (291–308) |
| Window descriptor construction | 20 (19–21) | 20 (20–21) |
| Window file lookup and decoding | 8 (8–8) | 7 (7–7) |
| Meshing including window overhead | 2,777 (2,743–2,834) | 2,394 (2,212–2,555) |
| Complete rehearsal | 12,493 (12,456–12,702) | 11,849 (10,491–12,477) |

Window overhead fell **48%**. It includes all time inside the window wrapper outside meshing, including audit setup and storage. It excludes the outer checkout inventories. The candidate also accelerated checks on terrain partitions, tile assembly and GLB encoding. Across all four task types, median producer verification fell from 1,455 to 470 ms. The full-meshing rehearsal used the candidate checks elsewhere and took 12,191 ms (11,559–12,854). The ordinary clean CLI took 9,319 ms in a single run. The small fixture and overlapping elapsed times leave the production benefit unknown. Keep this experiment isolated.

All three incremental pairs reused 36 of 45 windows, encoded six tiles and matched the clean inventories, selection files and normalized reports. All three candidate inventories matched the earlier survey capture inputs. The [fault tests](../tests/incremental-overhead.test.mjs) exercise in-place edits, replacement, deletion, changed inputs, truncated entries and conflicting writes in disposable files. These are injected failures. Independent review prompted explicit zero-call timing for fully reused runs. That reporting change was checked against the recorded profiles.

## Phase 2C · Reuse individual terrain meshes

The [fixture runner](../tests/bench/incremental-finish.mjs) exercises the existing mesher on two synthetic cells. A survey change west of their boundary requires nine of 45 terrain meshes and six tile encodes. Three coarse tiles receive different inputs but yield the same delivered bytes. All 45 tiles still reach the writer and the build runs the regional checks. Only the rehearsal skips tile encoding.

### Dependency boundary and decision log

1. **Keep the regional steps.** Recompute grading, partition ownership and shared borders for the edited survey. Change detection happens after those steps. A distant effect travels through their resolved outputs. The overlap forecast cannot grant a hit.
2. **Identify one meshing call.** The [descriptor](../pipeline/lib/mesh-inputs.mjs) binds address, level, origin, grid, exact height and window-local owner buffers, ordered cut triangles, per-owner answers, water, tolerances and border rules. Capture membership in both shared point sets throughout the partition window, including the margin. Sorting is valid because the mesher only asks membership questions. Reject unknown owners and out-of-window border probes. Retain low bits even when quantization might hide a difference.
3. **Constrain the exception.** The fixture's tile scope includes the producer, dependencies, runtime, flags and other source inputs, with [validated paint picks projected out](#resolved-paint-edits). Only the resolved window replaces the raw survey at the terrain mesh boundary. The footprint edit still invalidates every window. The benchmark loader checks the source digest and both call sites before exposing their local data. Review any change to the captured closures before updating that digest.
4. **Verify before skipping.** An empty-cache CLI build supplies the edited reference. A shadow run computes all original meshes. It compares every hit with the original result, and independently meshes each miss using the captured owner and border answers. Compare vertices, triangles, errors and the ordered per-owner errors. Only after full parity does the runner test skipping, using fresh copies of the verified baseline cache. Nested store access suspends the surrounding read audit only for cache operations. Each miss runs inside its own audit.
5. **Check the complete output.** Both sides must change at T0, T1 and T2. Compare shared positions, encoded sides, topology checks, delivered file inventories, generated selections and six normalized reports against the clean build. Existing tests inject a stale side and a stale output hash. The [window tests](../tests/incremental-meshing.test.mjs) perturb heights, owner codes, cuts, border decisions, tolerances and the loader source. These injections model possible regressions. No production cache failure was observed.

### Measurement

Before Phase 2D, the runner measured three pairs in alternating order. Each reference uses the same rehearsal and downstream cache with all terrain meshes computed. Each incremental run uses the new window cache. The timer for a window includes the mesh call, key construction, lookup, verification and storage. The CLI control has no rehearsal overhead. Timings exclude fixture setup and cache copying.

| Survey edit, median seconds (range) | Full meshing in rehearsal | Incremental meshing |
|---|---:|---:|
| Mesher alone | 2.90 (2.68–3.29) | 1.79 (1.77–1.81) |
| Mesher including window overhead | 2.90 (2.68–3.29) | 2.83 (2.83–2.94) |
| Complete rehearsal | 15.56 (13.71–15.71) | 13.07 (13.00–13.34) |

Node 26.13.1 under concurrent load. The ordinary clean CLI took 8.96 s in one run. Window overhead consumed about a second and one pair took longer inside the window timer with reuse. Variability outside that timer explains much of the difference in total elapsed time. No production speedup is established. This result motivated the separate overhead measurements in Phase 2D.

All three pairs matched the clean build. The baseline, paint, survey and clean survey inventories each matched all 51 files used for the earlier captures. Review reused the existing boundary images. No new render was taken.

**Review.** Fable reviewed the plan and identified closure dependencies, precision, source drift and the need for shadow comparisons. Independent code review found that a shadow miss originally compared one result with itself. The revised runner separately computes and times misses and the reviewer verified the correction.

## Phase 2B experiment

The [four-part plan](#2b-establish-the-limits-of-local-rebuilds) separates two questions. Which tasks might an edit affect? Which downstream tasks actually received different inputs? Only the second answer can authorize reuse.

The [runner](../tests/bench/incremental-finish.mjs) compares two synthetic survey rasters before the first skipping trial. It writes candidate tiles to `survey-forecast.json`. Its [locality tests](../tests/incremental-locality.test.mjs) cover moves, deletions, corners, height-only changes, malformed data and graph traversal. Run the Phase 2 commands below.

**Measured result.** The west-side edit changed 146 raster samples. Direct intersections alone missed three of the six changed GLBs. Overlapping reads identified nine candidates across five detail levels and missed none. All 2,178 probe elevations matched unrestricted sampling. Mixed old and new cell edges failed the pre-encoding check. Substituting a stale hash failed the file comparison.

Before Phase 2C, the edited build reused 39 of 45 assemblies and encodings. It still ran all 45 terrain meshes and the regional solves. It took 15.04 s versus 10.31 s clean, so this is a correctness result only. The paint edit took 6.76 s versus 11.84 s clean. Each is one observation under concurrent load. Reverting the paint using the verified edited cache required zero new assemblies. All edited inventories and normalized reports matched clean builds. The baseline, paint and survey tiles also matched the earlier review inputs byte for byte.

### Limits and decision log

- The 1 m fixture raster and 1 m triangulated surface use a 2 m read margin for interpolation. A probe enforces the pixel read boundary while requesting points on and inside each cell. This experiment still loads the whole TIFF. Automatic clipping and a local grading solve remain unproven.
- The benchmark recomputes all three solves and partitions on a survey edit. Phase 2B omitted the raw TIFF only from downstream assembly and encoding keys. These still bind the resolved mesh, settings, producer, toolchain, frame, materials and projection context. A geometry change from any neighbor travels through the resolved mesh. The remaining full-input keys deliberately keep footprint edits regional.
- Shared sides are compared as sorted sets of distinct ground positions and heights at the writer's precision. This diagnostic does not establish connectivity. The ground checks and the existing [encoded side check](../pipeline/lib/tile-sides.mjs) still run. Empty sides at the coverage boundary can be legitimate.
- Follow the union of old and new consumer relationships for changed roads. The graph test includes a long chain, a removed connection and a cycle. It uses supplied edges. Extracting a complete dependency graph from the road fitter remains future work.
- The fixture refuses surveyed wall fitting. It runs every validation step available to the synthetic recipe, regenerates reports and selections and compares all shipped hashes to empty-cache builds. A run's private staged results can seed another run only after verification. The test never publishes entries.

**Reviews.** Fable 5.2 reviewed the plan before implementation and flagged incomplete input keys, insufficient clean comparisons, missing wall coverage and quantization risk. A second independent review requested nonempty shared-side evidence, a mixed-revision seam test and a revert using the verified edited cache. The reviewer verified those changes. The fault injections simulate stale data. They are not evidence of an observed production cache failure.

## Phase 2 result

The [synthetic runner](../tests/bench/incremental-finish.mjs) changed one façade from red brick to charcoal. It rebuilt five of 45 tile meshes and GLBs, one at each detail level, without rerunning a solver or terrain partition. Reverting the finish reused all 45. Ordinary builds still use the standard pipeline. No release, shared cache or public service is involved.

The following measurements precede the Phase 2B change to survey invalidation.

| Fixture | Rehearsal | Clean CLI | New tile encodes |
|---|---:|---:|---:|
| Initial build | 18.74 s | 10.46 s | 45 |
| Paint edit | 5.91 s | 10.00 s | 5 |
| Revert | 7.18 s | Same inputs as initial build | 0 |
| West-side survey edit | 13.41 s | 10.41 s | 45 |
| Footprint edit | 13.07 s | 10.12 s | 45 |

Each timing is one observation under concurrent load. Cold and geometry runs paid extra for auditing, hashing, serialization and cache installation. These measurements do not predict production speed.

The review compared close, oblique and distant views of the façade and a view along the cell boundary for the survey edit. All four incremental PNGs matched their respective clean renders byte for byte. The edited building changed colour in all three views. The small rise by the boundary was subtle, so the ground fingerprints and both sides’ GLBs carry the stronger evidence for that edit.

### What crosses a tile boundary

[Grading](../pipeline/steps/grade-ground.mjs) computes a field over the selected region. Its near and coarse surfaces feed [terrain partitioning](../pipeline/lib/slice.mjs), which chooses shared side points for adjacent tiles. [Skirts](TILES3D_FORMAT.md#what-is-cut-at-a-tiles-sides-surfaces-not-objects) are drawn later along ground and water edges at every detail level. They hide small gaps from quantization and changes of detail. They have no collision and do not limit the influence of a grading input.

In the two-cell fixture we lifted terrain samples only west of the shared boundary. Six GLBs changed, one on each side at T0, T1 and T2. T3 and T4 retained their bytes. All five ground checks reported zero open edges and zero T-junctions. This measures one edit. A longer road, wall or coupled grade can reach farther. The experiment invalidates the full region for geometry edits. Any future narrowing must account for the complete affected solve and both sides of every changed border.

### Decision log

- **Reuse the partition before doing tile work.** The benchmark captures the ordered quarter and group results before consumers attach buildings or open the ground. It replays the shared near partition and each of the two far partitions through their original callbacks. This retains start surfaces, road triangles and ground checks. Holding all callback results in memory needs a separate scaling test.
- **Limit the exception to verified dependencies.** The [resolved paint experiment](#resolved-paint-edits) extends the original single-building trial. The runner binds the other inputs, producer, toolchain, flags, solver keys and partition parameters. An independent, unnormalized inventory detects source changes across the run. A production rule for arbitrary façade edits still needs evidence.
- **Use resolved content for each tile.** Rebuild building records on each run. Key assembly on the resolved mesh and settings, then key encoding on the assembly key and writer parameters. The predicted owner and ancestors only check the result. Every tile passes through the writer for statistics and Brotli size measurement. Road, drive, wall, review, tree and verdict stages run again. The fixture has no surveyed point cloud.
- **Check the result independently.** Compare the full delivered inventory, selection files and normalized reports to isolated empty-cache CLI builds. The reviewer requested a clean baseline, a separate source stability check and verification of changed files on both sides. All three checks are included.

### Reproduce Phase 2

Use the Phase 1 scratch and lock setup. The fixture runner generates its own inputs, disables remote synchronization and writes its forecast before the finish edit.

```sh
node --test tests/incremental-*.test.mjs
node tools/machine-lock.mjs run --name=phase2-fixture --budget-min=<minutes> -- nice -n 19 node tests/bench/incremental-finish.mjs
```

## Phase 1 result

The [rehearsal](../tests/bench/incremental-reuse.mjs) skipped three solves and 45 terrain mesh calls on unchanged input. Every served path and byte, generated selection file and normalized report matched an independent, empty-cache CLI build. The repeated builds also matched the profiled verdict. The builder still partitioned terrain, assembled and encoded tiles, and ran validation.

| Synthetic run | Solver executions | Terrain mesh calls | Elapsed |
|---|---:|---:|---:|
| Ordinary empty-cache CLI | — | — | 11.65 s |
| Rehearsal, empty | 3 | 45 | 13.18 s |
| Same producing inputs, local | 0 | 0 | 7.72 s |
| Same inputs, isolated copy | 0 | 0 | 8.75 s |
| Widened footprint, populated cache | 3 | 45 | 16.80 s |
| Widened footprint, ordinary empty-cache CLI | — | — | 11.71 s |

One run per case, Node 26.13.1 under concurrent load. Dashes indicate uninstrumented controls. The 48 objects occupied 241,788 payload-file bytes. Copying them on the same filesystem took 12 ms. This excludes transfer from a remote service. The copied run spent 0.73 s in the three cache reads and mesh cache calls, including verification and decoding, versus 3.84 s in the cold compute callbacks. Full-run timings also include broad source and input hashing. Against the ordinary control the copied case leaves roughly 2.9 s for network overhead. At an illustrative 50 ms per sequential request, 48 round trips alone cost 2.4 s. Measure actual request batching and remote latency before rollout.

**Eligibility.** Both unchanged runs reused 48 of 48 tasks. The footprint change invalidated all 48. A differing platform, architecture or Node binary also qualifies for zero hits. A contributor population hit rate cannot be inferred without the distribution of edits and compatible toolchains.

**Scope.** This early trial uses a whole-build identity only in the test child. It binds the entire synthetic input tree, command flags, installed dependencies, pipeline, tools, benchmark sources, game material and asset bytes, Node and platform to a single scope. Generated selection summaries and open lists are compared as outputs. Mesh order and border rectangles identify calls within that exact scope. The audit intercepts common Node file, directory, environment and subprocess reads inside synchronous compute callbacks. It cannot establish the completeness of previously captured state or native reads. The runner checks scope before and after, and never reuses a cache from an earlier experiment.

**Receipt evidence.** The [joined rehearsal](../tests/bench/joined-reuse.mjs) uses two local Git repositories, the real joined-build coordinator and the profiled builder. The synthetic harness commit pins the working producer by digest. The first build ran all 48 tasks. Its exact repeat reused the whole run. Committing only a README to the synthetic world produced a fresh receipt with the new commit and zero solve or mesh executions. The tile inventory and verdict were identical.

### Reproduce Phase 1

Use the same machine lock and scratch setup as Phase 0. The runner accepts no real place and disables remote sync in each child.

```sh
node --test --test-concurrency=1 tests/solve-cache.test.mjs tests/shared-cache.test.mjs tests/incremental-profile.test.mjs tests/incremental-reuse.test.mjs tests/main-build.test.mjs
node tools/machine-lock.mjs run --name=phase1-fixture --budget-min=<minutes> -- nice -n 19 node tests/bench/incremental-reuse.mjs
npm_config_offline=true node tools/machine-lock.mjs run --name=phase1-receipt --budget-min=<minutes> -- nice -n 19 node tests/bench/joined-reuse.mjs
```

### Decision log and review

- Keep broad invalidation in the experiment. A narrower key needs evidence for closures, shared edges, deletions and producer code. The current scope makes a real edit more expensive in this fixture. Keep public reads and mesh reuse disabled in ordinary builds.
- Harden the existing local [solver cache](../pipeline/lib/solve-cache.mjs). Recheck inputs on read and before commit. Use an atomic hard link to preserve a concurrent winner. Refuse conflicting decoded values, including different iteration order. A conflict marker blocks that key on this machine. It cannot revoke copies already sent elsewhere. Editing this library changes solver source fingerprints, so builds adopting this revision will miss older entries.
- Independent review caught missing mesh interception and insufficient tests for changed files, receipt identity, writer conflicts and interruption. The revised tests exercise these cases. The reviewer verified the fixes. The conflict and abrupt-exit tests inject these conditions. The ongoing world build was outside this experiment.

## Phase 0 result

A façade finish changed **5 of 45 tiles**, one at each displayed level. All 45 terrain fingerprints, all three solver keys and every served metadata file stayed identical. The cost of generating the terrain again would dominate a change that only needed a new façade.

**Decision.** Test reuse of the terrain partition and its shared edges before committing to a cache of finished tiles. The five affected mesh and write calls took 22.2% of total mesh time. Keeping the work outside those calls raises the estimate to 69.4%, above the 25% decision threshold. The remainder includes per-tile preparation as well as work across tiles. The experiment does not establish that this work is inherently global.

### How to reproduce

Set `WK_SCRATCH` to an existing scratch directory and use the machine's configured lock. The benchmark creates its own disposable inputs, outputs and cache directories under scratch. It does not take a world path. It disables remote sync for every build and keeps the results for inspection.

```sh
node --test tests/incremental-profile.test.mjs
node tools/machine-lock.mjs run --name=incremental-profile --budget-min=<minutes> -- nice -n 15 node tests/bench/incremental.mjs
```

The [runner](../tests/bench/incremental.mjs) generates two adjacent land cells with roads, mapped retaining walls, a hero building and configured façades. The cells are in different T3 groups and share a T4 ancestor. All buildings, cells and IDs are synthetic. One ordinary CLI build and an instrumented build each start with an empty cache. The runner compares every served path and SHA-256 digest, both exit statuses and the six build reports. The comparison excludes the timing fields in fit and stats, per-tile timing and peak memory. The unchanged repeat also compares the complete verdict.

Before doing any edited builds the runner saves `predictions.json`. Its [forecast](../tests/bench/incremental-analysis.mjs) only recognises a single change to the isolated fixture building's body colour. It assumes the owner and its ancestors need work, and rechecks all metadata. Other input changes escalate to all tiles. The benchmark always executes the existing builder. The forecasts do not authorize skipping any work.

| Input change | Candidate tiles | Changed tile files | Changed solver keys |
|---|---:|---:|---|
| Identical input, warm cache | 0 | 0 | None |
| Façade body colour | 5 | 5 | None |
| Footprint widened by two metres | 45 | 5 | Field and automatic field |
| Building and its look removed | 45 | 5 | Field and automatic field |

Even where output hashes match, the input change may require a new solve. This is why the forecast treats the two geometry cases conservatively. The automatic field measures the world without authored terrain pieces.

### Timings and limits

One run on Node 26.13.1 against harness revision `3f9c426d`. The uninstrumented control took 10.49 s. The profiled cold build took 9.80 s, the unchanged repeat 8.79 s and the clean finish edit 9.71 s. These are individual observations under concurrent load. The differences do not establish a speedup.

| Cold build measurement | Time |
|---|---:|
| Near and far meshing combined, excluding the terrain probe | 7.13 s |
| ↳ Mesh generation and writing attributable to individual tiles | 3.76 s |
| ↳ Remaining preparation, partitioning, assembly and checks | 3.37 s |
| Road, drive, statistics and verdict steps | 0.59 s |
| World tree and index step | 0.10 s |

The two indented rows partition the first row. The partition iterator alone used 1.35 s. A design that reuses only completed tile calls would still spend about 4.06 s outside them on the remaining mesh work, listed checks and index, before other preparation. This is an estimate for this fixture, not a lower bound for all architectures.

For each measured child, `profile.json` records startup, exclusive times (`self`), inclusive times (`total`), call counts, solver keys, per-tile timings, ground fingerprints and the verdict. `report.json` summarizes costs and prediction misses. [Instrumentation](../tests/bench/incremental-profile.mjs) wraps synchronous imports only in the child. It measures cache access separately from nested computation and compression. The ground probe hashes the vertices, triangles and openings presented to the tile writer before encoding. It does not prove final geometry parity after surveyed wall edits.

Startup and exclusive stage timers covered 98.6–98.8% of the five profiled child processes. The remainder includes launch, shutdown and reporting. The machine lock logged a separate 9 s CPU wait. Fixture creation, comparison and report serialization are outside the builder timing. The fixture has no point cloud, pinned download verification, live B2 transfer, signed player staging or joined-build receipt. Those costs remain unmeasured. This experiment makes no claim about a full world's speed. Use an independently scheduled build for representative evidence.

### Solver and native-code decision

Keep the current solver during incremental work. The [road fitter](../pipeline/lib/way-fit.mjs) draws runs in order, samples the survey, constructs constraints, solves heights, checks rounded geometry and can retry a rejected stretch. In the fixture, `fitWays` took 327 ms. Two least-squares setups and 13 constrained solves consumed 12.8 ms together. There was no conflicting-constraint slack solve. Larger connected roads can behave very differently.

[OSQP](https://osqp.org/docs/solver/index.html) supports the convex quadratic problem inside a run. Before a replacement trial, measure that part on representative difficult runs. Count setup, data conversion, repeated constraints and checking. Require the same feasibility decisions, conflict handling, rounded geometry and downstream verdicts. No OSQP comparison has been run.

[V8](https://v8.dev/blog/maglev) already compiles hot JavaScript to machine code. [Node single-executable packaging](https://nodejs.org/api/single-executable-applications.html) primarily changes distribution. Reconsider a [native addon](https://nodejs.org/api/n-api.html) only for a measured bottleneck that remains after avoiding repeated work.

### Independent review

Phase 0 review identified missing metadata checks, omitted shared costs, a solver assertion that could pass without observations and a timing hook that missed internal input verification. The benchmark now checks all served paths, reports the residual, requires each expected solver and times input pinning at the recipe boundary. The reviewer found no remaining material issue in the revised synthetic scope.

## Project plan and first outcome

A contributor changes one building's façade finish. The ordinary build explains which work that edit affects, produces the same complete world as a clean build and leaves the signed player alone. The contributor never has to select tiles, copy a previous build, or manage the cache.

Start with one measurable case. A finish change must leave footprint, height, openings, collision, grading and neighbouring design inputs unchanged to qualify. Establish this from the resolved inputs. A filename alone cannot establish it.

## What the cache already buys us

[Joined builds](../tools/main-build.mjs) can reuse an exact completed run. The [solver cache](../pipeline/lib/solve-cache.mjs) also reuses individual results across builds and worktrees. The [publisher](../tools/lib/world-host.mjs) skips objects already stored under their digest. That saves transfer after compilation. This project targets the computation in between.

| Earlier measurement | Computed | Reused |
|---|---:|---:|
| Road fit, 1,147 ways | 5,145.526 s | 1.273 s |
| Graded terrain field | 239.065 s | 3.228 s |

The historical field timing predates the [archive correction](#large-terrain-archives). Use the [verified regional check](#regional-check-after-the-archive-change) for restore evidence.

The run with both hits still took 5,370 s for 154 cells. Its recorded times include 1,985 s for levels 0–2, 756 s for levels 3–4, 578 s for road checks, 454 s for finalization and 189 s for sources. About 1,408 s remain outside those buckets. This run failed 28 checks. Use it to locate costs only. It cannot establish release quality or predict the larger world's duration.

## Milestones and exit criteria

### 0. Measure and predict before adding reuse

- Instrument [the existing pipeline](../pipeline/build-slice.mjs) with non-overlapping wall times. Include startup, input verification, computation, compression, cache I/O, wall placement, checks, indexing and receipt creation. Report waiting for the machine lock separately. Account for at least 95% of the elapsed build.
- Establish a passing, pinned fixture with adjacent cells, a shared edge, a wall, roads, a façade and a distant unaffected group. Repeat on representative real coverage before claiming real-world speedups. Keep real data outside the repository.
- Run two isolated clean builds at identical revisions. Compare every served file by hash, the complete path set, references, checks and verdict. Explicitly separate timing, run IDs and local paths in diagnostic reports. Explain any other difference before reuse.
- In a read-only test, predict affected tasks and costs for no change, one finish change, one footprint change and one deletion. Compare with actual clean output differences. Look for global material numbering, object ordering and other changes that alter distant tiles. Estimate the minimum elapsed time spent in unavoidable global work.
- **Decision point.** If the finish edit touches over a quarter of measured mesh time or global work alone exceeds the target, identify and address that cost first. Count seconds, not just tiles. Return with the evidence before designing a wider cache.

### 1. Prove safe reuse with unchanged content

- Put task-specific source dependencies ahead of the first edit test. The [two source groups](#solver-source-identity) separate wall fitting from grading. Further subdivision requires evidence for each exclusion. Include transitive dependencies, generated tables, tool versions, numerical settings and platform inputs. Keep broad keys for dependencies that cannot be bounded.
- Record a task's input digest, output hashes and dependencies. Include coordinate frame, grid address, level, neighbour inputs, membership and absence where relevant. Detect undeclared reads in tests. Unknown scope triggers an explained wider recomputation. Corruption or a failed verification stops the build.
- Use the existing shared cache and private B2 sync. Measure local hits, remote restores and cold execution separately, including bytes, remote requests and disk growth. Reuse identical bytes across worktrees. Do not add a cache per checkout.
- Write into private staging, verify, then atomically commit immutable results. Concurrent writers must agree on content. A killed writer cannot expose a partial result. A failed build never becomes a successful release.
- **Exit.** Change only non-producing metadata so the outer build key misses. Require zero new solver and mesh executions, a fresh accurate receipt and identical delivered bytes. Also test exact-run reuse, missing objects, damaged data, interrupted promotion and simultaneous builders. Provisional warm local target under 60 seconds for the metadata-only case after validation reuse.

### 2. Rebuild one façade end to end

- Trace [resolved buildings](../pipeline/steps/shape-buildings.mjs) through the [near partition](../pipeline/steps/mesh-near.mjs), far groups, writer and [final wall edits](../pipeline/steps/mesh-wall-terrain.mjs). T0 sixteenths, T1 quarters and T2 cells share boundaries. T3 and T4 use their own partitions. Follow actual consumers, including neighbouring façades, shared borders and index pages.
- First try reusing complete unaffected groups. Replay all required contributions to checks, start surfaces, collision, statistics, coverage, issue lists and object and asset references in deterministic order. A cached GLB alone cannot supply these. Run all validation initially.
- **Separate decision point.** If most time goes into remeshing unchanged terrain inside affected groups, measure a split between terrain generation and building assembly. Require identical final geometry after wall seating and seam checks before adopting the split.
- **Exit.** Compare the incremental result with a clean build at the edited revision. Explain every task that ran beyond prediction. No unrelated solver or distant mesh should run. Inspect matched views near the edit, across its boundary and at distance. A footprint edit must escalate safely.

### 2B. Establish the limits of local rebuilds

Test four complementary techniques in the isolated fixture before narrowing any production key. Keep the existing grid, solver order, validation, player and release format.

1. **Change detection.** Compare old and new source geometry and attributes. Seed both former and current footprints, including removals and newly occupied cells. Use the changed survey samples for raster edits. Geometry difference alone misses a change of height or material. [osm2pgsql tile expiry](https://osm2pgsql.org/news/2026/06/10/release-2.3.0.html) motivates the spatial comparison.
2. **Overlapping reads.** Give bounded operations a larger read area than their output area. Include interpolation and stencil dependencies. Trim to the owning cell on output. The grading brush's 20 m cap only bounds one influence. For road edits follow old and new host dependencies through dependent runs. Keep coupled or unproven solves regional.
3. **Shared edges.** As in [Unreal Landscape](https://dev.epicgames.com/documentation/unreal-engine/landscape-technical-guide-in-unreal-engine), both owners must agree on shared samples. Compare canonical shared samples before quantization, including endpoints, using WorldKit's existing shared-side rules. Retain final seam, collision and wall checks. Skirts never justify a cache hit.
4. **Change pruning.** Following [Bazel Skyframe](https://cr.bazel.build/designs/skyframe.html), stop invalidation at an unchanged value only for consumers whose complete inputs are unchanged. A matching edge cannot certify a tile's interior or a road network. Include producer, settings, frame, materials, topology, ordering and toolchain.

**Initial experiment.** Predict affected cells from changed samples in the west-side edit before running the builder. Record direct and overlapping reads separately. Recompute the complete regional grade and partitions. Check shared edges in the resolved terrain. Try pruning tile assembly and GLB encoding using their complete resolved arguments plus invariant producer and projection context. Treat the forecast as diagnostic only. Compare inventories, reports, selection lists and checks against empty-cache builds. Exercise movement, deletion, boundary and corner contact, a long dependency chain, malformed evidence and a stale seam. No live builds, network cache, public schema or runtime change.

### 3. Reduce the remaining validation and assembly cost

- Reuse a check only with identical checked evidence and checker version. Bind seam checks to both sides and road checks to the final shipped geometry. Recompute connected or global checks in full until their dependencies are proven. Reassemble global summaries from complete evidence, including cached failures.
- Always verify inventory completeness, references, release compatibility and verdict. Rebuild affected indexes and verify removal of stale objects from the active manifest. Exercise the existing publisher against an isolated store, including rollback. No live activation during development.
- **Exit.** Inject a broken shared edge, a missing dependency and a stale check. Require the same refusals as clean builds. Compare warm local, B2-only and cold times on the same input. Provisional target under two minutes end to end for one local finish edit on the baseline machine. Report medians and ranges over at least three runs. If the target is missed, publish the measured limiting stage.

#### Road validation at large selection sizes

An archived build with 7,352 cells recorded 19,849.808 s in the shipped
road check and failed 28 checks overall. Its 117,632 T0 rectangles made
each exhaustive coverage query expensive. That timing covers the whole
road check. It does not isolate the cost of finding a rectangle.

**Decision.** Rebuild a [spatial index](../pipeline/steps/check-roads.mjs)
for each graded build. The index narrows the search for each point while
retaining the exact closed rectangle comparisons. A point on a shared
edge can belong to either selected neighbor. The road check still reads
the final geometry and makes a fresh decision every time. This requires
no new persistent format, solver key or public download.

To isolate scaling, use the six-member fixture below. At the entrance to
`checkRoads` only, prepend 117,600 disjoint distant rectangles to the
32 local ones. Use 350 columns of 60 × 76 m rectangles starting 500 m
east and north. This puts every hit at the end of the scan, a worst case.
Time the complete road check including index construction. Use a separate
empty-cache reference with ordinary coverage, then reuse its local cache
for both strategies. The batch waited 11 s before starting.

| Three interleaved warm trials, seconds | Exhaustive scan | Indexed |
|---|---:|---:|
| Road check, median (range) | 161.752 (148.925–166.650) | 0.817 (0.607–1.162) |
| CLI, median (range) | 182.168 (169.556–184.238) | 14.488 (9.496–15.630) |

Every trial reused all 45 meshes. Inputs, tile inventory, selection files
and normalized reports matched the clean reference, including the five
shipped grade-change readings over the limit. The tiles matched the six
views' inputs. The [boundary test](../tests/road-coverage.test.mjs)
caught a deliberately excluded upper edge. Independent review confirmed
the worst-case ordering and the need to time the check separately.

Separately, reconstructing the archived T0 rectangles from their addresses
and frame gave identical coverage for 150 distinct locations from recorded
road conflicts, covered stretches, undrivable readings and worst ways.
All 150 were inside. Across two passes, building the index and querying
those points took 35–55 ms versus 244–248 ms for preparing and scanning
the rectangles. This sample cannot establish full-build speed or verdict
parity for the archived region. No regional rebuild ran.

### Acceptance case for replacing a building generator

Measure six existing buildings changed from individual looks to members of
one family. Keep the map and survey fixed. Include the owning squares and
ancestors of every building and all cells containing the review cameras.
A crop that omits camera ground is invalid. Capture six matched views
and check geometry, collision, neighboring ground and shared sides. Record
all warnings and failures, including unchanged ones. A paint-only result
does not establish this case.

1. Record queue time independently of execution. Attribute agent tokens,
   input preparation, cache checks, solves, rebuilt tiles, validation,
   player startup and captures separately. Mark unavailable counters unknown.
2. Establish a compatible baseline. A matching key on a damaged archive
   cannot authorize a hit. First look for a verified compatible result.
   Account for any one-time field recovery and any road or wall misses from
   a changed shared source fingerprint outside the warm trial. Never rename
   an old archive to a new key.
3. Require zero new terrain, road and wall solves for the warm building
   edit. Document actual hits, misses, bytes, affected work and the complete
   set of delivered differences. Compare against independently verified
   outputs for the same inputs and coverage.
4. Test the proposed targets of under 30 s for affected tiles and under
   60 s for six matched captures. These are unverified targets. A current
   cache restore can itself exceed the first target. Report the measured
   limiting stage and end-to-end latency including queue time.

#### Six synthetic conversions at 47fb1d3c

The ordinary builder wrote **45 tiles even though only eight changed**.
All three warm runs reused the road fit, both graded fields and 45 terrain
windows (48 local archives, 240,987 bytes). The fixture exercises no
separate wall solve. All five levels passed their ground checks.

| Work | Seconds |
|---|---:|
| Original six looks, empty cache | 15.91 |
| First build after conversion, using the original cache | 14.95 |
| Same conversion, separate empty cache | 17.33 |
| Two more builds using the original cache | 11.40, 11.16 |
| Six captures from the first warm build | 50.15 |

The first edit and six captures took 65.11 s combined, excluding input
preparation (52 ms) and unrelated comparison runs. The machine lock waited
14.9 minutes once for the entire experiment. Each capture started the game
separately. The six views spent 11.00 s in total waiting for the world to
settle. Startup time and agent token counts were not isolated.

To reproduce the inputs, use the [two-cell fixture](../tests/fixtures/world-place.mjs)
with the drawn hero. Replace the look ways with copies of w300, IDs
300–305, west edges at 38, 64, 83, 102, 121 and 140 m east, retaining
the 18 × 14 m footprints at 66 m north. Give each its own copy of the
w300 look with the corresponding map ID. Replace those looks with the
[housing v2 member](../tests/member-wiring.test.mjs) for each ID.
Run the [ordinary CLI control](../tests/bench/incremental.mjs) with
private cache roots and remote access off. Aim south from 95 m north
at each footprint's midpoint in longitude, 2.5 m above ground, pitch
14°, vertical field of view 64°, 800 × 500 pixels.

The clean and warm edited builds matched on tile hashes, generated lists
and normalized reports. All six edited views differed from the original
and matched the clean renders pixel for pixel. The changed GLBs numbered
three at T0, two at T1 and one each at T2, T3 and T4. All cameras had
full ground coverage in the same T2 cell. This leaves cross-cell camera
coverage, gameplay collision, a large regional restore and a real
storefront conversion unproven. A single cold comparison under variable
load cannot establish a speedup.

#### Where the warm build spent time

At 5ce0a678 three more warm builds timed the synchronous calls in
[the tile writer](../pipeline/steps/create-tile-writer.mjs). Three
interleaved controls ran without instrumentation. All six matched the
clean edited build on the inputs, tile inventory, generated lists and
normalized reports. Each reused 48 archives. The batch waited 17.5 minutes
for CPU capacity before starting.

| Seconds per build | Trial 1 | Trial 2 | Trial 3 |
|---|---:|---:|---:|
| Warm CLI with timers | 11.96 | 20.04 | 15.72 |
| Stage the 37 byte-identical tiles | 0.031 | 0.059 | 0.045 |
| Encode those tiles as GLB | 0.109 | 0.243 | 0.205 |
| Calculate their Brotli sizes for statistics | 0.540 | 1.339 | 0.761 |
| Check producer versions across all 48 tasks | 1.28 | 2.47 | 1.83 |
| Warm CLI without timers | 14.26 | 14.77 | 14.93 |

Classify each output by comparing its hash with the original look build.
Time `tileStage`, `tileGlb` and `brotliCompressSync` separately at each
address. This excludes palette construction, side adjustments, earlier
geometry work and validation. Time `solverVersion` twice per cache task.
It includes source scans and excludes task input hashing and archive reads.

**Decision.** Defer a persistent stage or GLB cache. Even a free lookup
for every byte-identical tile would save only 1.2–1.6% of elapsed time
in staging and encoding here. Output equality is known only after writing
and cannot authorize reuse. Brotli here measures a reporting cost that
the fitted wall path skips. Keep every producer check. Profile a larger
region before extrapolating these proportions.

### 4. Expand one edit class at a time

| Edit | Work to examine |
|---|---|
| Move or delete a building | Old and new bounds, owning groups, neighbours, empty groups, checks and index removals |
| Change a hero model | Near and far forms, collision, openings, ground contact and dependencies on other buildings |
| Change a tree or swatch | Placement, bounds, library and asset inventory. Reuse tiles only if their embedded references and geometry remain identical |
| Change a road, wall, water boundary or survey | Recompute the whole affected solve where dependencies are coupled. Establish clean parity before narrowing it |
| Change player code or avatar | Verify world compatibility and reuse the world for compatible player-only changes |

For each class, test additions, edits, reversions and deletions. Compare against clean builds and run an independent review before enabling reuse. Include a scaling test that grows distant unchanged coverage while holding the local edit fixed.

## Decision log and independent review

Fable 5.2 reviewed the initial proposal before implementation. It challenged the assumed speedup, the failing timing baseline, hidden global work, unstable numbering, broad invalidation and remote restore cost. It reviewed the proposal and timings, without repository access. The revised sequence above moves prediction, reproducibility, crash safety and dependency separation earlier. It gives the terrain split its own decision point.

- **One builder.** Use an empty cache for the clean reference. Avoid a divergent preview pipeline and keep the existing release format.
- **Optimise iteration first.** Solver replacement and per-road parallelism are outside this plan. A fast solver alone leaves the measured 89-minute repeat build.
- **Prove correctness before narrowing scope.** Retain regional computation whenever a local boundary cannot be justified. Never accept a missing check as a pass.
- **Keep proposals separate from decisions.** No new command, persisted cache schema or public contract is approved by this document. Present concrete before-and-after examples before any such change. Each implementation PR will include the decision, alternatives, measured timings, clean comparison and independent review findings.
