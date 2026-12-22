# World of cells: decisions to approve

> Historical record. The addressing and launch examples here are obsolete. Use [WORLD.md](WORLD.md) for current commands and addresses.

Historical proposal. For current tile addresses see the [halving grid](TILES3D_FORMAT.md#the-grid).
For current authored folders see [the world tree](WORLD.md).

Goal: a whole metropolitan region as one world the player can travel
through, and eventually the whole world. This page lists only the choices that get baked into saved data,
so changing them later means rebuilding everything. Each has the decision,
why, the evidence, what stays open, and a line for the owner.

Words used below:

- **Cell**: an 8-character plus code, 1/400° of latitude by 1/400° of
  longitude. North–south about 278 m everywhere; east–west about 278 m at
  the equator, 220 m at 38° N and 95 m at 70° N (calculated). A
  **quarter** is a quarter of a cell.
- **Step**: 1/2^19 of a cell side, the unit saved horizontal positions
  are counted in (point 2).
- **Common scale**: the one rule, set from the player's latitude, that
  turns steps into metres for every loaded cell (point 2).
- **Level**: a coarser copy of the world for drawing far away. Today:
  level 0 and 1 per quarter, 2 per cell, 3 per 2 × 2 cells, 4 per 4 × 4
  cells.
- **Origin**: the point the game counts positions from.
- **Draw call**: one request from the game to the graphics card to draw
  one piece of mesh.

"Measured" means measured 2026-11-18 on the owner's M1 Pro, in the native
game and in the browser build, on the two places built so far. Anything
else is marked as a calculation, an estimate or a guess.

## 1. The unit is the cell

**Decision.** A cell is built on its own, from its own inputs plus a fixed
margin around it. The quarter stays the smallest piece the game loads.
Rebuilding the whole grid later is allowed.

**Why.** Owner: "Cells should be independent, but the contracts between
shouldn't be." A region has hundreds of thousands of cells; only cells
built on their own can be built in parallel, rebuilt one at a time and
improved at different speeds.

**Evidence.** Today a build reads the whole place even when asked for a
few cells (the graded road heights are solved over the whole place), so
no cell is independent yet. The tile layout and loader already work per
quarter and cell.

**Open.** The margin's size, set by the rule that reads farthest (to be
found by the test in point 10).

Owner: approved 2026-11-18

## 2. Identity and coordinates

**Decision.**

- A cell is named world-wide by its plus code.
- Saved cell data carries no projection and no scale. Horizontal
  positions are whole numbers: fractions of the cell, 2^19 steps per cell
  side, counted from the cell's south-west corner. A step is at most
  0.53 mm (calculated). Heights are in true millimetres.
- Two neighbouring cells hold identical numbers on their shared edge,
  anywhere on Earth. Cutting at cell edges and deciding which cell owns
  what happen in these whole numbers.
- There are no projection regions. The game turns steps into flat metres
  with one common scale for all loaded cells, taken from the player's
  latitude. Cells stay straight rectangles. Cells far north or south of
  the player are drawn slightly too wide or too narrow (table below).
- The common cell width is snapped to steps of 2^-7 m (7.8 mm). Positions
  are always recomputed from the whole numbers, never added up in metres.
- First version: the scale is fixed for a play session and set again at
  a teleport, or behind a fade once the error passes about 0.1 % (about
  8 km north or south of where it was set, at 38° N; calculated).
  Changing it smoothly during play is a later step and needs the tests
  below. The saved data is the same either way, and a different
  flattening rule later needs no rebuild.
- Any build rule given in metres (a lane is 3.5 m wide) depends on the
  point or the object, never on the cell being built. An object that
  crosses a cell edge is built once.

**Why.** The owner's goal is eventually the whole world. The options this
replaces each fail there (calculated unless marked):

- One flat sheet for the whole world draws cells about 27 % too wide at
  37.8° N, and without limit toward the poles.
- Fixed projection regions leave size jumps where two regions meet (size
  of the jump not checked). The earlier choice between two projections per
  region was set aside with the regions.
- Cells drawn at true size per row drift against the next row by about
  7.45 mm per cell at 38° N, so columns no longer line up.

An independent review on 2026-11-18 judged this design "sound with
changes"; the changes are in this point.

**Evidence** (calculated by the review's scripts, nothing measured in the
game).

Drawn too wide or too narrow, for a cell 2, 10 or 25 km north or south of
the player; in brackets the largest position error of any point within
that distance:

| Player latitude | 2 km | 10 km | 25 km |
|---|---|---|---|
| 0° | 0.000 % (0 m) | 0.000 % (0 m) | 0.001 % (0.07 m) |
| 38° | 0.02 % (0.24 m) | 0.12 % (6.1 m) | 0.31 % (38 m) |
| 60° | 0.05 % (0.54 m) | 0.27 % (13.6 m) | 0.68 % (85 m) |
| 70° | 0.09 % (0.86 m) | 0.43 % (21.5 m) | 1.1 % (135 m) |
| 80° | 0.18 % (1.8 m) | 0.89 % (45 m) | 2.2 % (281 m) |

- Rule per cell instead of per point: a road edge offset 3.5 m from its
  centre line, built by each cell with its own row's metres, lands on a
  different step on the two sides of a row boundary in 28 % of cases at
  37.8° N and in 99–100 % from 60° N. With a rule per point: 0 of 200,000.
  The locality test (point 10) cannot catch this: each cell builds the
  same alone or with its neighbours.
- Snapped cell width: 0 of 200,000 border vertices land on different
  32-bit floats in the two neighbours. Without the snap about 25 % do (at
  38–80° N; 12.5 % at the equator), off by one float step (up to 2 mm at
  38° N, 26 km from the origin).

**Open.**

- What bounds the region-wide road solve (point 5) and the survey
  blending (point 4), now that there are no projection regions.
- A terrain grid in latitude and longitude gets long and thin toward the
  poles: 2.9 to 1 at 70° N (calculated).
- Latitudes above about 85° are excluded.
- Longitude differences across the 180° line.
- How the file size changes: not measured.
- No earlier example was found of a flat world rescaled to the player's
  latitude. The review found none; not checked further.

**Must be tested before data is saved this way.**

- Border bytes: two neighbours across a row boundary hold identical edge
  numbers, at 37.8°, 60° and 70° N.
- A change of scale in the browser build: frame time, with a parked, a
  slow and a fast car.
- Whether Godot's physics accepts the uneven scale on its shapes.
- A synthetic place across the 180° line.
- All of these tests also run at the equator and near the poles, at
  about 80 to 84°. The exclusion above about 85° is part of what the
  owner sees with the proof.

Owner: approved 2026-11-18 on a condition: "Approved if we can prove that it works both at the equator and near the poles".

## 3. Moving origin

**Decision.** The game keeps the origin near the player and moves it as
the player travels. Mandatory. Each tile's mesh is stored and built local
to the tile. A change of the common scale happens only at an origin move
(see point 2).

**Why.** The game's numbers (32-bit floats) get coarser far from the
origin. Godot's own documentation puts the limit for a third-person game
at about 4–8 km.

**Evidence** (measured, native and browser alike). A 103 m car drive,
moved away from the origin:

| Distance from origin | Car path off by | Building collision |
|---|---|---|
| 10 km | about 3 cm | 4 footprints fail |
| 50 km | about 5 cm | 100 fail |
| 100 km | 1.7 m; positions snap to 7.8 mm steps | 439 fail |
| 100 km, origin moved to the player | 1.4 mm | none fail |

**Open.** How often and by how much it moves (whole tiles keep every
position on whole millimetres). A parked car and a slow crawl were
measured; fast flight was not.

Owner: approved 2026-11-18

## 4. Terrain: one shared store

**Decision.** Heights come from one shared terrain store on a global grid,
filled once and never changed afterwards. Every cell samples it with the
same rule, so neighbours agree on their edges without anything stored per
edge.

**Why.** Today each place fetches its own terrain for its own box. The
same pixel fetched twice can differ by up to 0.2 mm, so rounding to the
millimetre does not make two fetches agree; only reading the same stored
copy does.

**Evidence.** The 0.2 mm difference is recorded in the fetch notes. The
rest follows from the rule, untested at region scale.

**Open.**

- Where two surveys meet (different years and resolutions): one rule,
  decided once in the store, for example a blend band. Not designed.
- The store's grid spacing and anchor (today's grid is anchored to each
  place's origin).
- The independent review also proposed an edge record per cell side, as a
  check; this page proposes none and relies on the test in point 10.

Owner: approved 2026-11-18

## 5. Roads, barriers, bridges and tunnels: settled region-wide

**Decision.** Road heights and slopes, barrier tops, and bridge and tunnel
decks are solved once for the whole region as a network, keyed by map id,
before any cell is built. Cells read them and never solve them.

**Why.** Today road heights are a fit over whole roads in a set order,
moving roads by up to 7.4 m. A cell that solved its own share would get a
different answer depending on what else it saw. A bridge crosses many
cells and must be one object.

**Evidence.** The 7.4 m largest move is measured. That fixing only the
heights where a road crosses a cell edge leaves kinks at the edge is an
inference; no source found.

**Open.** How a map update re-solves only the changed roads and names the
cells to rebuild.

Owner: approved 2026-11-18

## 6. Water: shapes with their own heights

**Decision.** Water is stored as shapes, each with its own height,
replacing the single water level per place. The open sea plane follows the
player.

**Why.** A region holds lakes, reservoirs, ponds behind levees and rivers,
each at its own height. One level cannot draw them.

**Evidence.** None measured; it follows from the map.

**Open.** Where the heights come from (map plus terrain store; rule not
designed).

Owner: approved 2026-11-18

## 7. Levels: halving above the cell, far buildings merged

**Decision.** Above the cell, each level doubles the side: 2 × 2, 4 × 4,
8 × 8 cells and so on, never the plus code's jump to the 20 × 20 area.
Far levels merge buildings into block shapes. Where two different levels
meet there is a planned seam treatment: skirts (walls hanging down from
the edge, as today) or stitching (matching the edge vertices). Every
shipped terrain system has one; which to use is open.

**Why.** Today's farthest level barely shrinks: per km² it is only 1.4 to
1.6 times lighter than the next finer level, because it keeps nearly every
building as its own shape (362 of 401 in the second place).

**Evidence** (measured, browser build, four views over both places).

- Up to about 680 draw calls ran at a mean 3.8–5.1 ms a frame. Draw calls
  are not the first limit on this machine. Phones were not measured.
- 70–76 % of the calls are ground, roads and water, because each tile's
  ground has one surface per mapped area.
- One surface per tile would cut the calls to about a third (estimate, not
  measured; assumes the ground's materials can share one surface).

**Open.** Skirts or stitching; how many levels; the block-merge rule.

Owner: approved 2026-11-18

## 8. Downloads: what can be seen first, the rest by distance

**Decision.** Only what can be seen from the start downloads first;
everything else loads by distance from the player.

**Why.** The owner chose the review's variant on 2026-11-18: "works for
me!". Nobody should wait for what they cannot see, and long views must
still show something.

**Evidence.** None measured at region scale. The review warns (estimate,
not measured): a coarse level from a 10 m elevation model can sit metres
off a detailed cell on ridges; build it from the best elevation data,
simplified.

**Open.**

- The seam between coarse ground and detailed ground.
- Where a cell is not built yet the player teleports across the gap.
  Owner: teleport is a stopgap.

Owner: approved 2026-11-18

## 9. File format: own format for the game, 3D Tiles as a check

**Decision.** The game keeps the harness's own tile format. The harness
adds an export to OGC 3D Tiles 1.1 (an open standard for streaming 3D map
tiles, with glTF meshes inside), checked with the official validator and
viewed in a standard viewer as a second opinion. Adopt one finding now:
ship ready-made normals and building meshes, which load about twice as
fast.

**Why.** The owner said he "strongly prefer[s] using a battle-tested
format". The measurements below are what that choice would cost today.

**Evidence** (measured on the second place's 193 tiles).

- **Valid.** The export passed the official validator in every variant: 0
  errors, 0 warnings.
- **Size.** Godot's built-in reader reads only the plain variant, which
  is 2.3 times today's download: 26.75 vs 11.51 MB gzip.
- **Smaller variants refused.** Quantized, meshopt and Draco (the
  compressed glTF variants) fail to load in Godot on desktop and in the
  browser. Two of them would be smaller than today: meshopt 10.13 MB,
  Draco 6.11 MB gzip. The quantized one loads with a small add-on written in
  GDScript, but its positions are then off by up to 3.5 mm.
- **Exactness.** Read through the built-in reader, only 184 of 654,926
  drawn vertices came back exact; the test run reported errors up to
  2.7 mm, so shared tile borders no longer match bit for bit. Collision
  ground from the physics variant did come back exact (11,223 of 11,223
  faces).
- **Lost.** Collision layers (water on its own layer) and the per-triangle
  owner the car reads (which road or area it is on). Reported by the test
  run.
- **Speed.** Loading all tiles took 1766 ms as plain glTF vs 3084 ms in
  today's format in the browser (1191 vs 2631 ms native); the gain comes
  from the ready-made normals and building meshes, not the format. In the
  browser the longest single step stayed the same (33 vs 34 ms), so no
  less stutter there.
- **The full 3D Tiles add-on** (C++) does not run in Godot's browser build
  today.

**Open.**

- Whether to revisit if Godot's reader gains the compressed variants and
  exact positions.
- At the owner's request an experiment is planned to make Godot read the
  standard's compressed variants on desktop and in the browser. This
  decision is revisited on its result.

Owner: approve / change

## 10. The tests: locality and shared borders

**Decision.** A cell built alone, built with its neighbours, or built in
reverse order gives byte-identical files. Identical means on the same
platform (machine type and build tools); results across platforms are
compared separately. This replaces "must match today's build".

Next to it, a border-bytes test: two neighbours across a row boundary
hold identical numbers on their shared edge, at 37.8°, 60° and 70° N. The
locality test cannot catch a build rule that depends on the cell being
built (point 2).

**Why.** Matching today's build can pass for the wrong reason: today's
cut-down builds still read the whole place. Each locality failure names
one rule that still reads too far.

**Evidence.** Two builds of the same input are byte-identical today.

**Open.** What counts as a platform, and what to do when two platforms
differ.

Owner: approved 2026-11-18

## 11. Each cell records what it was built from

**Decision.** Every cell records which map snapshot and which survey it
was built from.

**Why.** Cells will be built months apart against different snapshots and
surveys; an update must know which cells are out of date.

**Evidence.** None needed; it is bookkeeping.

**Open.** Whether to also record the version of the shared road network
and terrain store each cell read (the review suggests it).

Owner: approved 2026-11-18

## Not decided here

- **Hosting.** Stays on the current host for now (owner's decision). A cap
  of 15,000 files per deployment was reported; not checked.
- Textures and materials.
- Phones.
- Map updates over time.
- Which survey year wins where several exist.

## First steps after approval

1. A repeated-tiles world test rig: a few tiles, mirrored and repeated
   to cover the world. It runs the tests from point 2 in the browser
   before any real place is saved in the new form: border numbers across
   a row of cells, the common scale, the moving origin, far latitudes
   and the 180° line.
2. Build the terrain store for the existing second place plus one cell of
   margin.
3. Run the locality test on its 20 cells: each alone, all together, then
   in reverse order. Each mismatch is a rule to fix.
4. Then an adjacent rectangle, built as a separate package.
