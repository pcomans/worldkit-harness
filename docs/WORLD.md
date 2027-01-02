# The world tree

Worldkit uses **one global grid** for authored records, build selection,
car starts, review lists and streamed tiles. [Grid arithmetic](../pipeline/lib/quad-grid.mjs)
and [the player's](../player/src/geo.rs) implement
the same south-origin convention. See [the tile format](TILES3D_FORMAT.md#the-grid)
for binary encoding and [world storage](WORLD_STORAGE.md) for repositories,
assets, releases and private data.

## Addresses

`L/x/y` denotes a tile `180° / 2^L` high. At level L there are `2^L` rows
north from −90°. A row has `2^(L+1)` columns east from −180°, each as wide
as it is high. Past 60.47° north or south [tiles widen](TILES3D_FORMAT.md#the-grid)
and a row has a half, a quarter or an eighth as many.
The west and south edges belong to the cell. Longitude wraps at 180°.
Use unsigned decimal integers without leading zeros. T0 through T4
correspond to grid levels 18 through 14. **Cell means T2, level 16.**

For a point in degrees, compute the column by flooring
`(lon + 180) * 65536 / 180` modulo 131072. The row is
`floor((lat + 90) * 65536 / 180)`, capped at 65535. Where tiles widen,
divide the column by 2, 4 or 8 before flooring. Determine ownership
from source geometry before rounding local mesh coordinates.

| Operation | Address or input |
| --- | --- |
| Build a subset | `--cells=16/54614/47442,16/54615/47442` |
| Choose where the game begins | Nothing to do: the build picks a road the car may use near the middle. `--start=16/54614/47442` names another cell of a whole place. A block's build takes none |
| Inspect the build | `world.json.grid_cells` includes accepted sea cells. `world.json.cells` is the sorted land subset used for review lists. |
| Select a position in the player | `--at <lat,lon>` starts at a point. |
| Locate a tile on disk | For an address with content use [contentUri](../pipeline/lib/quad-grid.mjs). The east subtree subtracts `2^L` from global x for storage, and widened tiles are stored under their level-7 tile. Built open water has no file. |

## The authored tree

A place recipe selects the shared root with `world`, relative to its
`place.json`. The build option `--world=<folder>` overrides that path for
a rehearsal. The place ID selects a frame and its generated files. Two
regions sharing a root can use different origins and overlapping cells.
Both read the same authored folder for a given feature.

## The folders

```text
world/
  16/54614/47442/buildings/w123/look.json
  15/27307/23721/spots/retaining_wall.w456/
    coverage.json
    decision.json
  spots/bridge_end.w789/                 spans both level-zero roots
    coverage.json
    notes.md
  wall-purposes.json                     geographic photo approvals
  selections/
    coast/
      frame.json
      stage.json                         optional
      16/54614/47442/open.json
      16/54614/47442/suspects.json
      15/27307/23721/summary.json
      summary.json
    harbour/
      frame.json
      16/54614/47442/open.json
```

The two cells in the example share parent `15/27307/23721`. A record
crossing their boundary belongs at that parent. Its `coverage.json` is
`["16/54614/47442","16/54615/47442"]`. List every intersected T2
cell once, including cells outside the current build. For a single-cell
record the folder already supplies its coverage. Omit the file.
A record contributes to a selection if their cell sets intersect.

Under the owning square, use `pieces/<id>/piece.json`,
`buildings/<key>/{building,look,member}.json` (exactly one),
`decks/<way>/profile.json`, `structures/<id>/structure.json` or
`spots/<encoded-id>/`. A root owner uses these same folders directly
under `world/`. Generated measurements, cell lists and summaries use
the same square paths **inside the selection**. Each selection may have
its own survey. A partial build updates only the land cells it builds
and the summaries above them.

A **spot** is one item on the build's list of unsolved spots (`todo.json`
`items`, docs/GRADING.md, Unsolved spots), named by the map object that
causes it, as `retaining_wall:w123`. Its folder is its id with every colon
as a dot, `retaining_wall.w123`; any character other than a–z, 0–9, `_`
and `-` (a dot among them) is written `%XX`, so the name is safe on every
file system and turns back into the id exactly. Only a spot with
hand-written content gets a folder: `decision.json` (one decision, the
fields of docs/PLACE.md, Decisions, and `"spot"`: the spot's id, which
must be the folder's, so a decision copied into another spot's folder is
caught), `notes.md`, or both, plus coverage when required.
An open spot nobody has written about appears only in the generated lists.

A **piece** (docs/PIECES.md) is a folder named by its id: `piece.json`,
`evidence.json` (below) and any notes or the script that writes it. A
**building folder** takes the building's map key (`w123`) in the smallest
square holding its outline. Keep [one building input](REFINING.md#refining-a-block)
there, with any notes or the script that writes it. A
[hero bridge](STRUCTURES.md#where-it-lives) has its own structure folder.
No image anywhere in the tree.

## Coordinate frames

Each `selections/<id>/frame.json` records the build origin for that
selection. The place ID and origin must match the recipe exactly.

In a standalone place with `WK_WORLD_ROOT` unset, the first derivation
of heights, decks, roof shapes or trees writes this frame if the selected
world is a new or empty directory beside `place.json`. Choose the directory
with `world` or `--world`. The download directory `data/` and symbolic
links are excluded. An existing tree still needs its original frame.

```json
{"format":"world-harness/world-frame","version":1,"place":"coast","origin":{"lon":-30,"lat":40}}
```

A profile or structure also carries a sibling `frame.json`. It fixes the
projection of the mapped line used to compute the digest and distances.
For example, a profile created in the selection above carries

```json
{"format":"world-harness/world-frame","version":1,"origin":{"lon":-30,"lat":40}}
```

Validate the mapped line in this source frame. Locate each station by
segment and fraction along that segment, then measure to that same point
in the build frame. Preserve the stored digest, ranges and heights.
A map edit invalidates the original digest even when the origin changes.

Piece version 2 vertices and accepted patches are geographic pairs
`[lon,lat]`. Project them at read time. Plan coordinates are east and
north in metres. Game coordinates are x east, y up and z south. Derived
deck stations, line digests and raster indices belong to the selection
frame. Changing an origin requires regenerating frame-dependent products.

## Which square

Start at T2. Walk to `(L−1, floor(x/2), floor(y/2))` until one
square contains all fixed geometry. Stop at the shared directory above
the two level-zero roots if the geometry crosses roots. The parent
relationship is arithmetic. Directory prefixes have no spatial meaning.
Use the whole building outline, piece footprint, deck way or borne
structure stretches, before clipping to a selection.

The geometry comes from the map snapshot, never from where the damage is
worst, so the square does not move between builds when only the build's
rules change:

| Kind | Its fixed geometry |
|---|---|
| `tunnel_mouth` | The tunnel way's end node (the spot's point). |
| `bridge_end` | All mapped lines in the connected bridge group, including stretches outside the selection. |
| `retaining_wall` | Every point of every way of the wall (ways joined at their ends are one wall). |
| `road_under_structure` | Under a deck: the points where the road's mapped line crosses the mapped lines of the structure ways in its id, those within the structure's own reach along the road (its half width either side of a crossing): a road under one deck twice is two spots, each filed by its own crossing. At a tunnel's mouth: the road's mapped end node there. Not the covered stretch, which the build widens by rule. (A road under a deck with no crossing point there, which the build does not make, would use its whole line.) |
| `road_moved_too_far` | The road way's whole mapped line. Not the stretches the fit moves too far, which move with the fit. |
| `ground_moved_too_far` | The whole mapped line or outline of the way or water named in its id. Not the patches' boxes, which move with the rules. (An id naming no map object, `ground_moved_too_far:null`, falls back on its largest move's point, which does move.) |
| `odd_water` | The water's mapped outline. |
| `sidewalk_in_hole` | The sidewalk way's whole mapped line. |
| `ground_on_wall` | The building's mapped outline. |
| `ground_on_stairs` | The flight's mapped line. |
| `solid_on_stairs` | The flight's mapped line. |
| `stairs_too_low` | The mapped line of the flight in its id. |

What a spot's id or square can depend on besides the map snapshot (each
a rule of the build, so a change of that rule can give a spot another id
or square, and its old folder is then stale and named, below):

- which barrier lines are walls: every mapped `retaining_wall`, and a
  fence, hedge or other barrier only where the survey steps across it
  (wall-steps.mjs: a "suspected" wall, a rule on the survey);
- how walls are grouped: ways joined at their ends are one wall, its id
  the first way's key;
- which crossings a road under a structure is filed by: those within the
  structure's own reach along the road, its half width from the road's
  classified width (classify.mjs, a rule) either side of a crossing; and
  where covered stretches merge, which spots there are and their `:2`
  numbering;
- which way a `ground_moved_too_far` is named by: the way that makes its
  largest move;
- which mapped ways belong to one bridge group.

Not among them: which cells a build builds. A cut-down build finds the
same spots, with the same ids, squares and sizes, as a full one (Cut-down
builds, below; tests/world-build.test.mjs compares the two).

## What the build checks

The build fails, and names the folder, when:

- a spot's folder is in another square than its geometry gives: it names the
  right path (`move it to 15/27307/23721/spots/retaining_wall.w123`); the same for a
  piece's folder;
- one spot, one piece or one building's file has two folders anywhere in
  the tree, or a building file's folder is in another square than its
  building's outline gives;
- a folder in the place's squares is for a spot the build does not find:
  a decision there fails as a stale decision always has ("remove it"), and a
  folder of notes alone fails the same way (a build without `--grade` only
  reports both). A partial build lists an absent spot as unchecked if any
  recorded coverage cell was omitted, even when the owner is an ancestor
  of the selected cells.
- a folder or file is not one of the tree's (a stray `decision.json` in a
  cell, a folder that is no grid square, a spot folder whose name is
  no id, a piece without `piece.json`); a hidden file or folder anywhere
  (but git's own at the root, and what an operating system leaves on its
  own, `.DS_Store` and `desktop.ini`, which are let be; `Thumbs.db`, a
  cache of a folder's image thumbnails, is refused, named; a
  temporary file left by an interrupted build is said to be one); a symbolic link anywhere, a piece's folder included;
  an image, by its name or by its header (PNG, JPEG, GIF, TIFF, BMP, WebP,
  HEIC/AVIF, each by its own header fields, such as a bitmap's file size
  and header size, so a note starting "BM" is not taken for one; a renamed
  image of another kind is not recognised);
- a decision's `spot` is not its folder's spot;
- `frame.json` is missing, names no place or another place, or another
  origin than the place's;
- a decision names a piece not in the place's squares (if it is elsewhere in
  the tree, the build says where), or a piece is named by no decision;
- the place file itself still holds `decisions` or `pieces`.

Every rule about what a decision or a piece decides is unchanged from before
the tree (docs/PLACE.md, Decisions; docs/PIECES.md).

**Which folders a build reads.** The reader checks unique record IDs across
the shared tree and selects records by T2 coverage. It reads measurements
from this selection alone. An absent spot can be declared stale only when
the build covers its recorded cells.

## Cut-down builds

With `--cells=16/<x>/<y>,...`, each ID must be unique and intersect
the place's land or be an accepted sea cell. The selection must include
land for the car start. Without `--cells` the build includes all land
cells and accepted sea cells.

The player fades the end of the built world into the horizon, from about 220 m
inside it (`player/src/haze.rs`). In a build of a few cells that covers most
views, so compare how a place looks in builds that reach further round it.

[The selector](../pipeline/steps/read-site.mjs) intersects the set of
built IDs with the land cells of the selection. Only those IDs receive
new lists. The [start road](../pipeline/steps/write-world-tree.mjs) must
lie in the selected land.

The build meshes the selected grid cells, but reads the
map's roads, areas, barriers and buildings over every cell of the place,
finds every spot there and computes or reuses the whole-place fields
for graded builds (with and without the pieces). So it lists the same spots as a full build,
with the same ids, squares, folders and sizes, and judges every decision
on a spot it finds as a full build does.

A decision or a notes folder whose spot the build does not find is judged
("remove it") only by a build that builds all cells recorded for that spot. A cut-down build that does not lists
it as **not checked in this build** and does not fail on it: it never tells
anyone to remove a decision it has not looked at whole.

**Its verdict.** A cut-down build prints every failure in one of two
groups, both always printed, even when empty:

- **in the cells built**: every failing spot that touches a grid cell it
  builds (its lines, points and ground as the lists read touching, below,
  against the grid cells' rectangles), and every problem of the tree, a
  decision, a piece or its evidence that it could judge, and every check of
  the tiles it built;
- **elsewhere in the place (not built here; a full build fails on these)**:
  every failing spot that touches no cell it builds.

Any failure a piece is involved in is always in the first group, in every
build: a spot a footprint touches (acknowledged or not), a spot a piece
decision names, a spot a piece makes fail, and every problem of a piece
itself (its join, its ground inside, its declared move, what it replaces,
its evidence). Only a failing spot no piece is involved in, with nothing
of it (its lines, points, ground past the limit with or without the
pieces) in a grid cell built, goes to the second group.

It exits non-zero only for the first group. The second group is never
silent: it is printed, and `todo.json` lists its spots
(`failing_elsewhere`). A full build is unchanged: it fails on every
failure. One limit remains: a piece's ground can push a spot just outside
its footprint, and outside the cells built, past the limit; that spot shows
under "elsewhere". Only a full build is the final word.

A piece whose footprint's middle lies in a grid cell this build does not
build has its ground laid (the field is solved whole) but its solids not
shipped: a bare cutting where the piece's walls should be. The build says
so, per piece, in its output and in `todo.json` (`pieces_not_shipped`),
naming grid cells: "its ground is in built cell(s) …; its solids ship with
cell …, which this build does not build — add that cell to see the piece".
A building file whose owner grid cell is not built says the same ("not
shipped: its owner, grid cell …, is not built here").

## Building in blocks

A block is a T4 tile, 4 × 4 cells. Each can be built on its own machine,
and the finished builds put together:

```sh
node tools/cloud-block.mjs "${WK_CLOUD_ARGS[@]}" --block=14/<x>/<y> --budget-min=<minutes> --to=<folder>
WK_WORLD_ROOT=<world checkout> node pipeline/join-blocks.mjs <output-dir> <folder>/<key> ...
```

[The first command](../tools/cloud-block.mjs) rents a cloud machine and runs
[the main build](../tools/main-build.mjs) there with `--block`. What the
build saves is on a drive of the block's own, which outlives the machine: a
lost machine costs the step it was in, and the next one goes on by itself.
The drive also makes the next build of the block short, as only what changed
is worked out again. `--base` makes the drive the blocks' drives are copied
from, once per project. Drives cost money until someone deletes them.

Every attempt leaves its trace in `<folder>/traces/<machine>.log`: all the
build wrote, its errors with their stacks, the machine's memory and disk, and
how it ended. What a lost machine still left on the drive is saved by the next
one, as `<machine>.left.log`.

`--fetch` gets a place's data for all blocks at once: it runs
[the fetch](FETCH.md) on a machine with the base drive, so the data never
passes through your computer. The changed pins and sources come back to your
checkout. `--measure` then takes
[the measurements](REFINING.md#terrain-and-structures) of roofs, decks and
trees there, and those come back the same way. Commit what the fetch changed
first. Land both on the places' main before you build blocks: that is what
blocks are built from.

A block's build also holds the cells round it: one each way, and more where
cells are narrow, far north and south (`ringCells`). Of the rest of the place it
solves only the roads that run into those cells, each whole, and the
stretches of wall within 50 m of them (`near_walls`,
[observe.py](../pipeline/walls/transfer/observe.py)). The survey is corrected
beside the buildings near all of these and the bridges they lead onto, each with
all it is joined to (`aboutBlock`,
[reach.mjs](../pipeline/lib/reach.mjs)). So a block costs about
the same in a town or on a continent. The ring is there so that the
block's edge is drawn as its neighbour draws it. It is left out of the joined
world: each cell comes from its own block's build. Nothing is moved to make
blocks fit. What a block draws may depend on what lies past its ring only
through the map and the survey, never through a road solved there: a long
bridge follows its roads for a short way from each end (`FADE_M`,
[decks.mjs](../pipeline/lib/decks.mjs)). Water the map does not hold, joined
to the sea only past the ring, is drawn as dry ground.

**What a rule may look at.** Two blocks each decide about what stands on
their border, so whatever decides must lie where both see it: within 150 m
(`REACH_M`, [reach.mjs](../pipeline/lib/reach.mjs)) of the thing, with all
the rules that build on one another counted together. Both must see it alike,
so it is read from the map, the survey or what is drawn near the thing, not
from which roads or walls were made first or how a road goes on. A rule that looks round
a thing asks `within` or `reach`, which refuse more. Something long, like a
wall, is decided spot by spot from what is near each spot, never from the
whole of it, and which of two things gives way is read off those two alone.
[block-locality.test.mjs](../tests/block-locality.test.mjs) asks rules from
both sides of a border, on places made at random, in seconds: add yours there.

**After an edit to a building** (`buildings/<key>/`), only the blocks that
hold it are built again, seldom more than four. A block's build is given the
building folders of the cells it holds and no others
([place-files.mjs](../tools/lib/place-files.mjs)), so a rule cannot read one
farther off. Give the cloud command for every block with their `--to` folder
and `--harness=<the commit they were built from>`: it says `REUSED` for a block
that would come out the same, without starting a machine. Then join.

**After an edit to the land in one spot**, a tunnel dug or a bridge's profile
(`decks/`, `pieces/`, `spots/` and `structures/`), the blocks that hold its cells,
their own or round them, are built again and the others stay. Such a file is given to every block,
for a road or a bridge may carry what it does farther. So give
the command only for those blocks, with a `--to` folder of their own and
`--harness=<the commit the others were built from>`. To hear which they are, commit
the edit and give the join all the finished blocks with `WK_WORLD_ROOT` at that
commit: it names them and stops. Then join the new ones with the rest. What a road or a bridge carries
on leads through the sides of the blocks built again, where the join refuses a step or a
neighbour drawn otherwise (below): then build that neighbour again too. An older block
may still grade such a road, inside, as it was before the edit.
Keep the edit to the land apart from edits to
buildings and the assets pin: the pin must stay that of the other blocks, and
[update-world.mjs](../pipeline/update-world.mjs) brings new models into the joined world afterwards.

Any other file of the place, such as its `place.json`, the measured decks or the assets pin, is every block's.

**After a change of the code**, every block is built again, unless the change is
shown to leave the others as they are: a fix for a block that stopped, say. Build
that block with the new commit, and with it a few of the finished ones, unlike each
other. Give the join both builds of each: it takes blocks of both commits where every
block given twice has the same tiles, file for file, and the same verdict, and
refuses them otherwise.

[The
join](../pipeline/lib/join-blocks.mjs) refuses builds of different code,
places, data or tools, or of different files of a building both hold, by the record each build keeps (`complete.json`), a
block older than an edit to the land in its cells, such an edit in cells no block given holds, a
block built without a neighbouring cell the world has, any step where two
blocks meet that could be seen (over 1 cm; in the two farthest levels, over
what the level keeps to its surface), open water included, a point there that
only one of them has, and any tile at a block's side that the two blocks'
builds draw more than 7 cm apart (a bridge: 3 cm): each may lie 3 cm off its
surface, and two builds grade a road by what each knows of the roads it leads
to. (Ground:
in the half of the tile next to the block. A road is graded a little
differently at the ring's outer side, and that fades on the way in.) It names neighbouring blocks that
were not given: the world ends there.

The [flat roof pass](../pipeline/roofs/README.md) runs automatically after
tile ownership is resolved. A standalone build runs it directly. Both use
the shared Blender kit and the finished building surfaces.

A joined world is whole: its tiles, the assets the world pins (staged from
`WK_ASSETS`, and refused if the blocks were built with others) and a
`complete.json` that names every block and file. [Publish](PUBLISHING.md) it
as you would one build.

Blocks with land are built, and blocks of sea that something is drawn in, a
bridge say: the join names those it lacks. It makes the rest of the place's sea
itself, from the list of sea cells in each build's `todo.json`
([sea-tiles.mjs](../pipeline/lib/sea-tiles.mjs)).

The blocks need one origin, and a car start in at least one block's own
cells. The joined world holds `tiles/` and `world.json`. The lists each
build writes stay with that build.

## The generated lists

Every build with a tree writes, for each cell it builds:

- `open.json` and `open.md`: every spot that **touches** the cell, wherever
  its files live (in the cell, in a higher square, in a neighbour), with the
  path of its folder, or where its folder would go, its kind, status,
  sizes, and for a spot a piece resolves, how many of the piece's parts are
  guesses; the pieces whose footprint touches the cell; and their photos
  needed (below). A spot touches a cell when any part of its geometry as a
  footprint reads it (docs/PIECES.md, What a footprint touches: its point
  and ends, every point of every way's line, its ground past the move limit
  without the pieces), its fixed geometry, or the footprint of the piece
  that resolves it, lies in the cell.

  Status: `failing` (it fails this build), `open` (no decision, not
  failing), `accepted` (`"decision": "accept"`), `piece` (resolved by a
  piece), `decided` (any other decision, on a spot that does not fail).

  They also list **the buildings lifted so that none is buried**
  (`buildings_lifted`): every building whose outline touches the cell and
  whose roof the build's never-buried net lifted (docs/CHUNK_FORMAT.md,
  `building`: where the uphill ground would leave a wall under half the
  height the map gives, the roof is lifted to the highest ground of the
  outline + half that height, subject to the laser's observed top). For
  a ground-level `building=retail` or `commercial` with only a single
  mapped storey and no observed top, the minimum uphill wall is 2.8 m
  (`commercial_wall_m`) so the door and lintel can fit. The rule is
  independent of tenants. A lifted building is filed as a piece is: in
  the smallest square holding its outline (`square`, and whether that is
  this cell, `filed_here`), and listed in every cell its outline touches.
  Each entry has its numbers: the height given and where it came from
  (`height_rule`: the map's height tag, its levels × 3 m, or the default
  guess; `tagged` when it is the map's), the lowest and highest ground of
  its outline and the rise between them, the roof the given height makes
  and the roof drawn, the lift in metres, where it is (`at`: `[lon, lat]` of
  its outline's middle in the tree's lists, world x, z in `todo.json`; and
  its geographic position), and a sentence. Two kinds, each
  listed and counted apart: **height and ground disagree** (`class`
  `height_and_ground_disagree`: the ground reaches the roof the given
  height makes, or comes within 0.5 m of it; a conflict in the map's data
  when the height is a map tag, and the default guess too low for the
  ground otherwise) and **lifted** (the given roof still stood above the
  ground). The build prints the same lines and keeps them all in
  `todo.json` (`buildings_lifted`), with or without a tree. Every building
  of the place is placed and listed, whether or not this build draws it,
  so a cut-down build (`--cells`) lists the same lifts as a full one, and
  a built cell lists a neighbour's building that reaches into it; a cell
  not built keeps the list of its last build, as its spots do. A lift never
  fails the build: it is listed so that the map is never overridden in
  silence. The suspect finder lists each lifted building as explained by
  the net (docs/SUSPECTS.md).

For each ancestor square holding a cell built, and for the root,
`summary.json` and `summary.md`: the totals by status and by kind over every
spot touching its cells, the ten worst cells (most failing, then most open),
the spots filed in the square itself, how many spots are filed at each level
(cell, L15 through L0, root: how many rise), the photos needed, and the
buildings lifted, each once, counted by kind and by whether the height is
the map's or the default guess (`lifted_counts`). A cell list is version 3:
every place it names (`at`) is [lon, lat], 9 decimals. A list of an earlier
version (its places in plan x, z) is refused by name and its cell left out
of the summaries (`left_out`) until it is rebuilt.

Each generated file's first line says it is generated and not to be edited,
and carries a digest of the rest. A build overwrites the lists of the cells
it builds. It recomputes every summary above them from the `open.json` of
**every** cell under it, built now or before (a cell not built keeps its
list). Each cell list records the build that wrote it (`build`: how many
cells that build wrote and a digest of their codes); a summary marks every
entry it takes only from lists of an earlier build (`from_earlier_build`,
naming the cells; "may be out of date" in `summary.md`) and names those
cells at its top (`earlier_build_cells`), so a lift, spot or photo needed
that a cut-down build has since removed from its own cell stays visible as
possibly out of date until its other cells are rebuilt. A cell's list it reads (`open.json` or `open.md`), or a summary it
would replace, whose digest does not match was edited by hand: the build
fails, naming it and the way back, and leaves it as it is (a list is left
out of the summaries). A full build removes the lists of a cell no longer
in the place (inside this selection; only intact generated
files, never a hand-written one), so they stop feeding the summaries.
Every generated file is written whole: to a temporary file beside it,
renamed over it. Output is deterministic: sorted, no timestamps, so two
identical builds write identical files and the tree's history shows what
changed.

**Measured roof heights.** With a survey's point cloud on disk, the derive
step (`node pipeline/derive-heights.mjs`, docs/HEIGHTS.md) writes a
`roof-heights.json` under `selections/<id>/` in each square holding buildings of the place, each
building filed in the smallest square holding its outline (as a lifted
building is). It is a generated file like the lists (its first line, its
digest, never edited by hand: a build reading an edited one fails, naming
it), but written by that step, never by the build, which only reads it;
a measurement outside its selection fails the build. Derivation removes
obsolete measurements within that selection. A
building's declaration "keep the map's height" is a decision in a folder
`building_height.<map key>`, filed in the same square, with
`"decision": "keep_map_height"` and a required reason; one on a building
with no measurement fails the build as a stale decision does. With heights,
each cell's `open.json` and `open.md` also list every measured building
touching the cell (`building_heights`: the height drawn and the other
number, the reason, the survey's flight date), the survey once (`survey`),
and each summary counts them by reason (`height_counts`); a place without a
heights file lists neither, and its lists are as before. **Harness versions
before the heights refuse a tree holding `roof-heights.json`** ("not a file
of the tree"), as they refuse the suspects' lists.

**Measured decks** (docs/DECKS.md): `decks.json`, written by the deck
derive step (`pipeline/derive-decks.mjs`) into the smallest square holding
each structure way's stations in the place, under the same rules as
`roof-heights.json` (generated, its digest checked, never edited by hand;
one outside the place's squares fails the build; the step removes those of
the place's squares it no longer writes). A deck's declaration "a
landmark, its own design later" is a decision in a folder `deck.<map key>`,
filed by the complete mapped line before clipping. Include `coverage.json`
for multiple touched T2 cells. Use
`"decision": "landmark"` and a required reason; one on a way the build does
not draw as a deck fails the build. **Harness versions before the decks
refuse a tree holding `decks.json`.**

**The place's trees** (docs/CHUNK_FORMAT.md, Trees): `trees.json`, written
by the tree derive step (`pipeline/derive-trees.mjs`) into each grid
cell holding trees of the place, under the same rules as
`roof-heights.json` (generated, its digest checked, never edited by hand;
one outside the place's squares fails the build; the step removes those of
the place's squares it no longer writes). **Harness versions before the
trees refuse a tree holding `trees.json`.**

**The place's fire hydrants** (docs/CHUNK_FORMAT.md, Hydrants):
`hydrants.json`, written by `pipeline/derive-hydrants.mjs` under the same rules.
**Harness versions before the hydrant lists refuse a tree holding one.**

**Suspects.** The suspect finder (`node pipeline/suspects.mjs`, run after
a build) writes its own lists beside these: each cell's `suspects.json` and
`suspects.md`, each square's `suspects-summary.json` and `.md`, the root's
holding the whole tree's top lists, with the stage the tree declares in
`stage.json` (what is known to be missing). They are places where a
measurement says the drawn world may be wrong; they never fail a build. The
same rules hold for them: generated, digested, never edited or merged by
hand; a build pruning a cell prunes them and recomputes their summaries
(printing their problems, never failing on them). docs/SUSPECTS.md says
what they are and how they are found. **Harness versions before the
suspect finder refuse a tree holding `stage.json` or suspect lists** ("not
a file of the tree"): do not run the finder on a shared tree until every
harness version building from it has this change.

`node pipeline/world-lists.mjs <tree>/selections/<id>` recomputes every summary (the
suspects' too) from the cells' lists without a build, checking every cell list's and summary's
digest the same way (exit 1, naming each edited file).

**Working in one tree at once.** One build per checkout of the tree at a
time: two builds writing one tree race on the summaries. Commit the
hand-written files and the lists on their own branches as usual; on a merge
conflict in any generated file, never merge it by hand: take either side
(`git checkout --ours` or `--theirs`), then run
`node pipeline/world-lists.mjs <tree>/selections/<id>` (or rebuild the cell). A summary is
never hand-merged; a build or the command refuses one that was.

`todo.json` stays the build's full record. Each item there also names its
square and folder, and `photos_needed` lists every entry of the shot list
(below).

## Photo evidence

The shapes of hand-made parts come from photos, not from the survey or the
map. Every visible part of a piece in the tree, each ground patch and each
solid, carries `evidence`, one of:

```json
{ "seen": { "source": "Street View, from the trench road", "date": "2025-06",
            "shows": "a flat concrete face with one opening",
            "inferred": "its height, from the opening's",
            "settle": "a photo of the face with a car or a sign beside it" } }
{ "guess": "the floor's level, read from the survey", "settle": "a photo along the road into the opening" }
```

`seen`: the photo's `source`, its `date` (YYYY-MM or YYYY-MM-DD: the photo's
own date where the source shows one, else the day it was looked at, said so
in `source`), what it `shows` of this part (honestly: a top view shows
where a wall is, not its height), and, where any of the part's shape is
`inferred` rather than seen (its dimensions, usually), what that is and
what a photo would have to show to `settle` it: the two go together.
`guess`: why, and from what it was inferred, and `settle`: what a photo
would have to show to replace it. The build fails, naming the piece and the
part, when a part has neither, and refuses a label of another shape.

`evidence.json` beside `piece.json` lists the public sources searched for
the piece: `[{ "source": "Street View | Maps photos | satellite top view |
web …", "checked": "YYYY-MM-DD", "result": "what was found, or why it fell
short" }]`. Public imagery is searched first; only then does a part go on
the owner's list. A piece with any guessed part and no search recorded
fails the build: a guess is allowed only after looking. A record whose
result is in doubt (two looks that disagree) adds `"conflict"` (what is in
doubt) and `"settle"` (what a photo would have to show).

**Photos needed.** Listed in `todo.json` (`photos_needed`), in the lists of
every cell the piece's footprint touches and in the summaries above them:
every guessed part (`guess`), every seen part with some of its shape
inferred (`seen, shape inferred`: what was seen, what is inferred), and
every search record in doubt (`evidence conflict to settle`), each with the
piece, the part, where (`at`, of its plan's middle, or the footprint's:
`[lon, lat]` in the tree's lists, world x, z in `todo.json`; and its
latitude and longitude), what would settle it and what was already
searched. A seen part with nothing inferred stays off it. The counts are
kept apart: "9 parts: 6 guessed, 3 seen with shape inferred". It is the
owner's shot list.

Evidence is text only. No image, and nothing taken from one (a tracing, a
measurement read off pixels), goes into the repository or the tree; the
build refuses an image file in the tree. Photo-measured values belong in
building files, kept only in a private repository (docs/BUILDINGS.md, Not
yet built). Reference photos stay in a private
folder the build never reads.

**What the build cannot check.** That a part looks like its photo: that is
a reviewer's judgment, side by side, from the photo and the game. That a
`seen` part's photo shows what its label says. That a guess is as plain as
it can be (a flat wall, not invented detail): a reviewer's judgment too.
The build checks only that every part is labelled, that a guess came after
a search, and lists the guesses. A `seen` part whose label simply leaves
out `inferred`, though some of its shape was guessed, cannot be detected:
catching it is the reviewer's job.

## When the map changes

Spot ids are made from OpenStreetMap ids. A new snapshot can change them: a
way split in two, merged or redrawn gets new ids, and its spots new ids
with it. The build then finds no spot for the old folder and fails, naming
the folder ("remove it, or move its notes to the spot's new id"). Where the
folder sits in the tree says where the old spot was, which helps find the
new spot to move the decision to; the decision's content must be checked
again, since its sizes and patches were for the old geometry.

## The Earth in the game

The [Bevy player](../player/README.md) opens a published world, or a build on disk with
`--world <output>`. It reads the [tile tree](TILES3D_FORMAT.md)
and its sibling `library.json`, checks the packaged models and streams
tiles by global address. The player's local origin can move without
changing those addresses. Uncovered ground remains unknown. The game
never reads the authored folders.

## No real places in harness code, tests or fixtures

The rule and its reason are in AGENTS.md (Guardrails); this says what it
covers. Real map data there is a real map id, a real cell ID, a
real coordinate, or an extract of a survey or a map; made-up ids, codes and
open-sea coordinates stand in for them. A test that needs a real place reads
it by argument from outside the repository. Review enforces the rule; no test
does. One exception on main is open: the real survey crop
`tests/fixtures/3dep/real-crop.tif` (it checks the raster reader against what
the real producer writes).

## Limits

- Each selection has one origin. Keep the selection ID stable while reusing its measurements.
- A cut-down build solves the graded field over the whole place, so it
  saves only the meshing's time (Cut-down builds).
- A cell's list is as old as the last build of that cell; summaries mix
  cells built at different times when builds are cut down, and mark what
  they take only from an earlier build's lists. A cell whose
  list was edited by hand is left out of every summary above it, and each
  says so at its top ("Not complete: cell … left out"), with the way back.

## Tests

`tests/world-tree.test.mjs` (made-up places in open sea): a spot's square
inside one cell, across a cell's border, an ancestor boundary and a root
border; folder names; a folder in the wrong square named with the right
one; a stale notes-only folder, and not checked where the build does not
cover its square; one decision per file, naming its own spot; the tree's
own shape (frame, stray files, hidden files, links, images by name and by
content, squares that are invalid grid addresses); a decision's own checks (restated
from the place file's); evidence labels, seen parts with inferred shape and
searches in doubt on the shot list; the lists, their summaries, a cut-down
rewrite, hand-edited lists and summaries refused, the summaries
recomputed by the command, a full build pruning a cell no longer in the
place; the cell function shared by a square and the cells touched.
`tests/never-buried.test.mjs`: the lifted buildings in each cell their
outline touches, filed by the square holding it, once each in the
summaries with their kinds counted, and a cell list from before the net
named.

`tests/world-build.test.mjs` runs `pipeline/build-slice.mjs` end to end on
a synthetic place with a tree (a piece over a hill the street's end cuts, a
piece decision, an accept at the root and one far west, notes, a shed the
piece replaces, a street under one bridge twice): twice, the trees compared
byte for byte; the size without the piece and the spots the footprint
touches; a cut-down build against a full one (the same spots, ids,
squares, folders and sizes; a stale decision outside the cut not checked,
the full build failing on it); then spoilt, each failure named: a misplaced
folder, a stale folder, an unlabelled part, a hand-edited list, a footprint
touching the mouth only by the ground the street moves without the pieces,
and one over the masked shed touching nothing.
