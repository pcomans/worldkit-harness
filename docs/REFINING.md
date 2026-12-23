# From a survey to a playable world

A build on your own disk still opens in the [earlier player](../game/README.md);
the [Bevy player](../player/README.md) opens published worlds only so far.

For a pinned world (`WK_WORLD_ROOT`), launch the staged project with
`godot --path "$OUT/player" -- --world=real --world-file="$OUT/tiles/tileset.json"`.
Set `OUT` to an absolute build path. Commands using `--path game` below
are for unpinned development builds only.

Start with the [pipeline flowchart](PIPELINES.md). The base terrain should
stand on public inputs alone. Use lower-cost agents for broad refinement
and higher-cost agents for individual heroes. Both contribute inputs to
the same builder.

To propose which buildings to tackle together, use
[family discovery](../.claude/skills/family-discovery/SKILL.md). A survey
can stand on its photographic evidence.

When implementing changes, run **one place build**. Terrain, street objects, decorated buildings and
heroes meet in [the same command](../pipeline/build-slice.mjs). The work
before it differs. A survey can supply a roof height, a photo can tell
you how many windows face the street, and a building family can describe
how those windows sit under a projecting storey.

| What needs to change? | Where to work | What the next build does |
|---|---|---|
| A hill, road, bridge approach or wall | [Terrain and structures](#terrain-and-structures) | Fits the surfaces and checks how they meet |
| Ordinary houses, shopfronts or street furniture | [Refining a block](#refining-a-block) | Dresses measured buildings and places mapped objects |
| A distinctive row of houses or a single landmark | [Heroes](#heroes) | Generates a family member or draws an individual design |
| A local exception such as a tunnel mouth | [A piece or a structure](#a-piece-or-a-structure) | Reads the place's authored solution alongside the derived geometry |

The [build diagram](build-pipeline.html) follows the calls in execution
order. The sections below explain which inputs to change and how to check
the result.

## Run a place

A [place](PLACE.md) points to its map extract, elevation rasters and,
where present, a [world tree](WORLD.md). The tree holds measurements,
decisions and authored inputs on the same halving grid as output tiles.
Each selection owns its measurements and generated lists. A building can span many tiles and
still have one source folder.

After [setup](PRACTICES.md) and [fetching the place](FETCH.md), set
`PLACE` to the place directory and `OUT` to an absolute output directory.
Surveyed places with mapped walls need the
[solver dependencies](MAPPED_WALLS.md#running-a-surveyed-build).
Run the build and open its tiles in the [earlier player](../game/README.md).

```sh
node tools/machine-lock.mjs run --name=place -- npm run build -- "$PLACE/place.json" "$OUT" --grade
godot --path game -- --world=real --world-file="$OUT/tiles/tileset.json"
```

The builder updates the tree's lists. For an experiment, pass
`--world="$COPY"` to the build to use a private copy of that tree. The
player's `--world-file` always points at the resulting tileset. Read the
build verdict even if the player opens. A failed build can leave a
playable world for investigation.

## Terrain and structures

**Prepare the measurements.** A terrain raster gives an elevation at a
location. At an overpass the builder also needs to know where a second
surface was measured and where the ground was hidden. With a local cloud
and survey record, run the relevant measurements when the source, map or
measurement method changes. Each writes into the world tree.

| Measurement | Command under the [machine lock](PRACTICES.md#running-the-tests) | Filed result |
|---|---|---|
| [Roof heights](HEIGHTS.md) | `node pipeline/derive-heights.mjs "$PLACE/place.json" "$CLOUD" --survey="$SURVEY"` | `roof-heights.json` |
| [Roof forms](HEIGHTS.md#roof-shapes) | `node pipeline/derive-roof-shapes.mjs "$PLACE/place.json" "$CLOUD" --survey="$SURVEY"` | `roof-shapes.json` |
| [Decks and ground beneath](DECKS.md) | `node pipeline/derive-decks.mjs "$PLACE/place.json" "$CLOUD" --survey="$SURVEY"` | `decks.json` |
| [Trees](CHUNK_FORMAT.md#street-objects) | `node pipeline/derive-trees.mjs "$PLACE/place.json" --inventory="$TREES" --reader=datasf-street-trees` (the inventory optional) | `trees.json` |

`CLOUD` is the local point-cloud directory. `SURVEY` is the survey JSON
with the acquisition date and vertical datum. See the
[measurement options](../pipeline/derive-heights.mjs) for coordinates and
survey metadata. The build reads the filed results. The connected wall fit
also reads the fetched points directly.

**Build the surfaces.** The order matters at a crossing.

1. Read the place, establish land and water, and separate map features by
   the surfaces they belong to. Check authored building inputs against
   today's map before solving the ground.
2. [Fit connected walls](MAPPED_WALLS.md) before road grading. This runs
   on graded builds with mapped surface walls and a fetched point cloud.
   Otherwise the build keeps the ordinary barriers and reports why.
   An incomplete fetch is an error.
3. With `--grade`, [fit vehicle roads](GRADING.md) and bring the
   surrounding ground to them. Include the ground from any authored
   pieces. Without grading, the build uses survey terrain. A place with
   pieces requires grading.
4. Plan decks, tunnel openings and barriers. A deck has its own height
   profile. A ground street can pass below it. The build records where
   it had to guess. Assemble buildings and objects, then mesh the five
   levels of detail.
5. Place the fitted walls against those actual surfaces. A barrier on a
   bridge needs support on the deck. A retaining face needs room in the
   slope. The fit replaces selected barrier runs and reshapes nearby
   terrain at T0–T2, preserving graded vehicle pavement and protecting
   tunnel cuts. The closest level includes wall collision. Check the
   finished ground and roads and place car starts on the result.

A wall's **purpose**, **support** and **effect on the bank** are separate
questions. A plausible wall can stand on the wrong surface or disappear
into the slope. Inspect both sides, the road above and any route below.
[Reading the wall report](MAPPED_WALLS.md#reading-the-result) explains
omissions, inferred support and changes inside authored ground.
[Photo review](MAPPED_WALLS.md#optional-photo-review) can supply a
missing purpose for a specific span in later builds.

### Overpass supports

Make the crossing convincing from street level. A pier can carry several
decks. Judge how it meets each slab, the ground and the bridge edges, and
whether the routes underneath stay clear.

The [deck report](DECKS.md#freeway-edges-undersides-and-mapped-piers)
shows generated columns, matching authored seats and reasons a mapped
site was skipped. Keep the mapped locations and footprints. Use survey
data and dated views to interpret the shape and record what you infer.
Leave spans floating where no support is mapped.

An exceptional support can live in the place as a
[piece or structure](#a-piece-or-a-structure) for subsequent builds.

### Repeating a graded build

A small selection still needs the connected wall beyond its edge and the
roads and ground around it. The first build computes those solutions.
Later builds [reuse them](../pipeline/lib/solve-cache.mjs) independently.
All checkouts share `~/.worldkit-cache/solutions`. Scratch can vary by build.

| Log entry | Inputs that can change this result |
|---|---|
| `roads` | Survey raster bytes and frame, road traces and widths, grade limits, covered stretches, passage elevations and authored profiles |
| `field` | The road solution, terrain grid, clip, water, building footprints and hand-built pieces |
| `automatic` | The field used to check what the ground would do without those pieces, using the mapped buildings |
| `window` | A terrain mesh at one level, including its survey margin, owner rules, cuts and shared border decisions |
| `walls` | The [connected survey and fit](MAPPED_WALLS.md#reusing-a-wall-solution), including observations beyond the selected cells |

Each line says `Saved` or `Reused` and shows a short fingerprint. Solver
sources and tool versions count too. A tree placement can change
without changing any of these inputs. A different
cell selection can change some of them. The build still assembles the
requested tiles, fits the walls to the current scene and checks the
shipped geometry every time. A stored solution says nothing about whether
the world passes those checks.

Between builds, [solver dependencies](INCREMENTAL_BUILDS.md#solver-source-identity)
determine which code edits invalidate a result. For example, editing
`look-facade.mjs` alone preserves the solver keys. Changing `way-fit.mjs`
invalidates roads and both fields. Editing a loaded checkout during a
build can still stop the build. Restart it with a stable checkout.

A `Reused window solution` line means the builder read a verified
[terrain mesh](INCREMENTAL_BUILDS.md#local-terrain-windows). These files
stay local even when a private remote is configured. Changing the ground
on one side of a seam can change the keys on both sides.
A `Contributor mesh` hit identifies a verified signed import.
[Opt out](CONTRIBUTOR_CACHE_PLAN.md) with `WK_PUBLIC_BUILD_CACHE=off`.

Each fingerprint has its own file. Concurrent cold builds may
compute the same result. With `WK_CACHE_REMOTE` configured, a local miss
for a regional solve tries the private rclone remote before solving. A verified regional result
is offered to the remote without replacing an existing entry. A corrupt
entry stops the build. Removing a local file allows a remote restore.
Keep solver data out of the
world tree, the player and version control.

JavaScript solver archives use independently compressed frames of at most
8 MiB of input each. For `field` and `automatic`, the reader gets the
vertex count from the current grid and reconstructs six typed arrays.
The writer reads back the staged file and compares it with the solve
before installation. Reads check the fingerprint, format, stored checksum,
frame lengths, decoded checksum and end of file. The wall solver uses its
own archive format.

The [archive change](INCREMENTAL_BUILDS.md#large-terrain-archives) changes
the shared source fingerprint for all solver stages, including walls.
Expect a cold solve unless a matching new entry is available. Earlier
checkouts keep their own entries. Never rename an older file to a new key.

## Refining a block

A building starts with its mapped outline and usable parts. Survey
measurements, map tags and stated defaults supply dimensions under the
[height rules](HEIGHTS.md). To add detail, choose **one** source per
building. File it under `<square>/buildings/<map key>/` in the smallest
world-tree square holding the outline.

| Result | Input | What controls the geometry | Count in `todo.json` → `fidelity.counts` |
|---|---|---|---|
| Massing | No building folder | Mapped box or height bands | `massing` |
| Decorated | [`look.json`](LOOKS.md) | The general renderer using catalogue choices | `configured` |
| Family hero | [`member.json`](FAMILIES.md) | A registered family with this member's fit and configuration | `family_hero` |
| Unique hero | [`building.json`](BUILDINGS.md) | Volumes and solids authored for this building | `unique_hero` |

Keep grey massing when the available views cannot support a recognizable
model of this building. The [look prompt](LOOKS.md#the-look-prompt) gives
the same standard for decoration and hero selection.

For an ordinary house, use dated views to record exposed faces, wall
finish, openings and roof details. The [looks batch](../tools/looks-batch.mjs)
takes a selection and the previous build's refusals, prepares the evidence,
asks a model for catalogue choices and checks the answers. This is a
separate authoring task with private imagery and service costs. Image
preparation uses ImageMagick 7. Check that `magick` is on the path.
Rebuilding a filed look needs neither the photographs nor a model call.

The renderer uses the measured box, neighbouring buildings and streets
to decide where those choices apply. Shared walls stay plain. Unseen
exposed faces get a recorded guess. Check `todo.json` → `looks` for what
was honoured, left undrawn or flagged. At street level (T0) the player
gets the generated detail. At T1–T4 it sees the building's coloured massing.

[Street objects](../pipeline/steps/place-objects.mjs) have their own map
anchors. A bench or hydrant is checked against its surroundings and
placed on the mesh for its level. Read `objects` and `objects_listed`
in `todo.json` to distinguish a placed object from an omitted one.

## Heroes

**Does the distinctive geometry repeat?** If several houses share a
projecting storey, mirrored entrances and the same roof construction,
one family can make them all. A catalogue style supplies defaults for
decoration. A building family constructs the repeated geometry.
See [Finding candidate families](FAMILIES.md#finding-candidate-families)
for using catalogue answers and architectural descriptions to find
similar buildings and judging the match from photos.

- **Family hero.** Select members from dated evidence. Keep the reviewed
  generator in the [family registry](../pipeline/families/index.mjs) and
  each building's measurements, membership evidence and configuration
  with the place. The build runs the named version once it has measured
  the boxes. It records the defaults used and a hash of the generated
  building file.
- **Unique hero.** For a handpicked landmark, retain the description and
  evidence with the place. Author the [building file](BUILDINGS.md) in
  the building's local frame with its base elevation, volumes, free
  solids, materials and distant forms. An authoring script can write that
  file. The build reads the file itself.

Both use the same solid checks and replace the original box and its
parts. Check the near form at T0 and the simpler hero at T1–T4.
For a road through a hero, both forms must leave clearance. The build
does not carve a passage into an authored solid.

### Follow one house through two builds

The [decoration example](../tests/look-wiring.test.mjs) and the
[family example](../tests/member-wiring.test.mjs) use the same made-up
[outline `w300`](../tests/fixtures/world-place.mjs). In the first
build, `look.json` dresses the house.
Find `w300` under `fidelity.configured` in `todo.json`. Its entry in
`looks` identifies the street face and the road it faces.

In the second build, `member.json` supplies a
[row of houses](../tests/fixtures/housing-member.mjs) with a projecting
upper floor. Find `w300` under `fidelity.family_hero`. Its entry in
`building_files` now identifies the family, the generated file's hash
and the box it replaces. The unique hero `w200` keeps its
own design in both builds. Keeping both inputs for `w300` would fail.

**Check the silhouette too.** In this example the decorated building
keeps the map's 18 m height. The housing member specifies 5.5 m walls
and a pitched roof. Its ridge sits 6.26 m above the base. Both fit the
same footprint. The family controls the shape, so compare its heights
with the survey and the dated views before accepting a real member.

The same block also shows when to choose a **unique hero**. The map
already has a 58 m tower on `w200`. Its [individual design](../tests/fixtures/world-place.mjs)
adds a stepped crown and joins two wings with a span 4 m above the base.
The space underneath opens up. The file marks the underside as a guess.
Inspect that opening from the street as well as checking the skyline.

## A piece or a structure

For a bridge, a [`structure.json`](STRUCTURES.md) can replace the plain
slabs along specified stretches. The planned road still supplies the
heights. A [landmark decision](DECKS.md#a-landmark) by itself records
design work still owed.

For a local ground problem, [hand the spot to an artist](HANDOFF.md).
A [piece](PIECES.md) supplies ground and solids in a footprint. Record
the spot decision, `piece.json` and `evidence.json` in the world tree.
Keep the techniques that generalise in the harness. Keep the individual
shape and measurements with the place.

## The fit record

A new map or a different survey can move the world beneath an authored
object. [Building resolution](../pipeline/steps/resolve-building-files.mjs)
checks the outline, members and support for all three building inputs.
Two inputs for one building or a stale fit stop the build. The error
names the building. Update the input and rebuild.

A base can still sit above the ground or be buried. The build records
edge differences over 3 cm in `looks[].steps` or `building_files[].steps`
without moving the building. These checks and the piece checks precede
the final wall edits. Inspect `walls.json` → `authored_ground` where
a wall changes a piece. An earlier fit check cannot certify the final join.

## Check the world

| Question | Inspect |
|---|---|
| Which survey measurements and designs were used? | `todo.json` fields `building_heights`, `roof_shapes`, `decks`, `looks`, `building_files` and `pieces` where present |
| Did we change a road, bank or wall? | `fit.json` on graded builds, `walls.json` when fitted, and `ground-check.json` for all five levels |
| What ships, and what remains open? | The verdict, `tiles/tileset.json`, the tree's [open lists](WORLD.md#the-generated-lists) and [suspect finder](SUSPECTS.md) |
| Does the result work in the game? | The same camera in both builds, a street approach and a distant view, each beside a dated reference captured in advance. Include a map pin and links to Google Street View and Google Earth for exploration. |

Use [the visual review procedure](../.claude/skills/human-visual-review/SKILL.md)
to record the comparison. Fix the source, rule or authored input and
rebuild. The [research handoff](LANDING_RESEARCH.md) describes how to
carry an improvement into this command.

## Four kinds of content

Rules derive surfaces and massing. Placement rules locate objects.
Building inputs describe architecture. Artists supply individual pieces
and structures. All four can be rebuilt from recorded inputs.

### Sources in priority order

Start with public map data and inventories. Use surveys for what they
measure directly, then dated views for authored details. Identify and
list inventions where evidence runs out. Record a local correction as
`seen` and preserve the source value beside it. The [working agreement](../AGENTS.md)
covers evidence marks and the priority of measured geometry. Keep
reference imagery outside assets, repositories and deployments.

### The plan for buildings

The [original design](model-notes/2026-11-26-building-models.md) and the
[roadmap](ROADMAP.md#buildings) describe the broader goal of procedural
coverage by type and a kit of reusable parts. Only reviewed parts from
a strong model enter the kit, drawn from hero and family work. Record
which model made each part. A less expensive model can adapt a family
for one building. Its output stays with that building.

For authoring, work across the block in [five passes](../.claude/skills/detailed-content/SKILL.md#five-stages-breadth-first).
Establish shape, add openings and roofs, refine secondary detail, choose
materials, then finish. These are review passes. Each rebuild reads the
current inputs in one go.
