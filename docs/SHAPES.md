# Ground as shapes: the far levels (step 1)

> Historical record. The addressing and launch examples here are obsolete. Use [WORLD.md](WORLD.md) for current commands and addresses.

The owner's rule: **everything is shapes.** Where something is and where its
edges lie (roads, areas, the land outline, the waterline, tile edges) is a
shape at every level of detail, never decided by a grid. A grid is only
survey input: the terrain heights. Believability beats exactness, some
pop-in is fine, grid or pixel artefacts never are.

Step 1 replaces the far tiles (heights every 8th vertex and a material per
8 × 8 block) with three coarser levels of triangle meshes built from
shapes. The near tier (format 4's heights and cut triangles) is unchanged;
meshes for full detail and collision are step 2.

## The levels

The builder draws five tile levels on the [global halving grid](TILES3D_FORMAT.md#the-grid).
A quarter is a meshing unit. Each quarter contains four T0 tiles.

| Level | Tile | Settings from | What the settings act on |
|---|---|---|---|
| 0 | sixteenth | the build's own (`slice.mjs LEVELS`: 0.03 m, no simplification) | every shape whole |
| 1 | quarter | the build's own (`LEVELS`: 0.15 m vertical, 0.5 m outline); its sea from `far_levels[0]` | the sea's outline (`tile_chunks`, `vertical_tolerance_m`, `outline_tolerance_m`, `min_area_m2` of entry 0) |
| 2 | cell | `far_levels[1]`: its tolerances, its buildings' and barriers' rules | meshed from the same partition and shared borders as levels 0 and 1, so its borders with them are exact: it keeps every area and way (it cannot drop a narrow path without breaking those borders) |
| 3 | 2 × 2 block | `far_levels[2]`, every setting | its own generalised source (below), skirts against level 2 |
| 4 | 4 × 4 block | `far_levels[3]`, every setting | the same, skirts against level 3 |

The settings, their defaults (entries 0 to 3) and why:

| Setting | [0] | [1] | [2] | [3] | Why |
|---|---|---|---|---|---|
| `tile_chunks` | 1 | (not read) | 4 | 8 | The chunks of the sea's bands (`levelSea` makes the sea a band of this many chunks at a time). |
| `vertical_tolerance_m` | 0.15 | 0.4 | 0.8 | 1.6 | About one pixel at the level's ring start on a 1440-pixel, 75° view (0.9 mrad a pixel). |
| `outline_tolerance_m` | 0.5 | 1.5 | 4 | 8 | How far an outline, centreline or footprint may move (the prototype's, `viewer/lod/DESIGN.md`). |
| `min_area_m2` | 50 | (not read) | 2000 | 8000 | Smaller areas are dropped and show what lies beneath; pieces of water and land smaller are dropped too (a pond becomes land, an islet water). |
| `open_areas` | (not read) | (not read) | true | true | Each area as it shows is opened by `outline_tolerance_m`, so a part narrower than twice that falls to what lies beneath. |
| `min_path_width_m` | (not read) | (not read) | none | none | Pedestrian ways narrower are dropped; `null` drops them all. |
| `min_road_width_m` | (not read) | (not read) | 4 | 4 | Vehicle ways narrower are dropped: tracks (3 m) go; service roads (4 m) stay. |
| `building_tolerance_m` | (not read) | 1 | 2 | 4 | Footprint simplification. |
| `min_building_m2` | (not read) | 0 | 50 | 100 | Smaller buildings are left out at the level. |
| `barrier_tolerance_m` | (not read) | 1.5 | none | none | Fences and walls simplified; `null` drops them. |

They are the place setting `far_levels` (docs/PLACE.md): up to four
entries, each giving any of the settings the build reads from it, the rest
the defaults. A setting the build does not read from that entry is refused
by name with the reason (`place.mjs`, `far-levels.mjs FAR_LEVEL_SETTINGS_READ`),
never taken and ignored. (The retired chunk build had three chunk-aligned
far levels with every setting; the `[0]` to `[2]` defaults are theirs.)

## From the same source shapes, made exact

Every level starts from the same source shapes the near tier uses (the OSM
areas and road ribbons the classifier made, the clip polygon, the
waterline) and goes through the same exact ground partition
(`ground-partition.mjs`), so its boundaries are snap-rounded to whole
millimetres as one partition, never rounded on their own afterwards.

1. **Select and simplify the source, before the partition.** Drop areas
   under `min_area_m2` (measured whole as mapped, as precedence measures
   them) and roads under the level's widths. Simplify each kept road's
   centreline (Douglas–Peucker, `outline_tolerance_m`), keeping every node
   it shares with another kept way (where one ends on another, or they
   cross), so junctions stay joined, and buffer it into ribbon parts as
   the near tier does (a rectangle per segment, round on the outer side of
   each bend and at an end that meets another kept way), the arcs drawn
   with as few chords as keep them within half the outline tolerance of
   the circle: a chord spanning θ of a circle of radius r lies r·(1 −
   cos(θ/2)) inside it, so θ = 2·acos(1 − e/r), e half the outline
   tolerance and r half the road's width (an 8 m road's quarter turn takes
   3, 2 and 1 chords at the defaults, where the near tier's 12-gon kept
   about 3 at every level). Each arc runs from
   one segment's corner to the next's, so the road keeps its full width. With `open_areas`, each kept area, in
   precedence order, becomes what the roads and areas above leave of it
   (Clipper2 differences; not the sea, which is made a band at a time and
   never held whole, so an area's sliver along the water narrower than
   twice the tolerance stays, under the sea where it is water), opened (shrunk, then grown back, by `outline_tolerance_m`,
   round corners within a 500th of it: Clipper2's offset) and without its
   pieces under `min_area_m2`; what it loses is left to the layers below.
   Area outlines are not simplified here: a simplified ring can cross
   itself, and the mesher simplifies them safely.
2. **Partition**: `partitionGround` on these layers, with the waterline's
   sea as the top layer (below), with the level's tile as its chunk, on a
   grid of 4 × 4 terrain cells. Its output is exact and checked as for the
   near tier. Its cells are a processing grid only: a boundary is the same
   shape at any grid, which only decides where along it the partition puts
   vertices. At the terrain grid itself the three partitions tripled the
   build (every cell visited three more times).
3. **Mesh each tile** (below), simplifying the partition's boundaries by
   keeping a subset of their own vertices, so every vertex of the mesh is a
   vertex of the exact partition, a survey point or a point on a survey
   edge, each on the survey; a boundary moves by under a millimetre only
   where it is split at its crossing with a survey edge (below).

## Meshing a tile

- **Constraint graph.** The edges of the partition's triangles that
  separate two owners, or ground from no ground (the land outline, the
  waterline), plus the tile's own edges where it has ground. Edges inside
  one owner (cell sides and diagonals) are dropped.
- **Chains.** The graph is cut at junctions (vertices of degree other than
  2, tile corners, the seam junctions below) into chains; a loop without a
  junction starts at its smallest vertex. Each chain knows the owner on
  either side.
- **Simplification.** Douglas–Peucker over the chain's own vertices with
  both tolerances: a vertex is kept if it lies more than half the
  `outline_tolerance_m` off the chord, or its height (or the survey's
  height under the chord there) more than `vertical_tolerance_m` off the
  chord's (the survey under the chord is checked too, since the chord can
  lie off the boundary on a slope). Half the tolerance at every level, as
  for the roads' arcs, so no boundary moves by more than half of it: a part
  between two boundaries then narrows by at most the tolerance. At levels
  2 and 3 the opening left every generalised part at least twice the
  tolerance wide, so it stays at least as wide as the tolerance, never a
  point. Level 1 keeps the slivers the near tier hands over (it does not
  open its areas), so a part narrower than the tolerance can close up
  there; where its sides would cross, crossing repair (below) puts back
  vertices.
  A road's boundary is not simplified across at all (a chain with a road
  on either side keeps every vertex more than a millimetre off its chord):
  the level already generalised the road's centreline and built its
  ribbon whole, and a road is about as wide as the tolerance, so
  simplifying its edges collapsed a dead end's square corners into a
  point and short stubs into spikes (owner, step-1 trial). A road's end
  that meets no other kept way, and that the map marks as no turning
  circle or loop, is square at its end node, as the near tier's dead end
  is (structures.mjs `capsOf`), so a dead end keeps its full width to the
  end and runs no farther.
- **Crossings repaired.** Simplified chains can cross each other, overlap,
  or pass through a vertex. Each conflict puts back the worst original
  vertex of the offending spans (never of a seam), until none is left.
  Putting back every vertex gives the partition again, which has no
  conflicts, so this ends.
- **Constrained triangulation** (Delaunator 5.1.0 and Constrainautor 4.1.0,
  integer millimetres from the tile's corner): the chain vertices, the
  simplified chains as constraints, then **greedy insertion** until each
  land triangle lies within `vertical_tolerance_m` of the survey
  everywhere, not only at survey vertices, and nowhere on the water's
  other side from it (below). Water triangles are flat at the water level
  and take nothing: they are not checked against the survey (Water). The survey is the terrain's piecewise-linear
  surface, so a triangle is farthest from it at a survey vertex inside it
  or a crossing of its edge with a survey edge (grid line or diagonal).
  Each round, every land triangle out of tolerance takes its worst such
  point (its worst farther than two millimetres from the tile's edge
  first, where the bound below is the tolerance itself) and adds, in this
  order:
  - on a simplified chain, that chain's worst original vertex, or, on a
    single original edge, a split there: at the survey vertex on it, or
    at the crossing rounded to the millimetre (under a millimetre off the
    boundary, as the partition's own rounding);
  - else a survey vertex of the survey edge it lies on, or the survey
    vertex itself, that the mesh lacks;
  - else, the survey edge's ends both in the mesh, that survey edge as a
    **break**: a constraint the owners flood across. A chain that crosses
    it takes a vertex where it does (as above), and the break is cut there
    and at every point of the mesh on it; a piece along a chain is that
    chain already;
  - else, where the survey edge's other end lies on the tile's edge and
    the seam dropped it, the midpoint of the stretch of the survey edge
    around the point, between the points of it the mesh has (halving
    down to the millimetre: a survey edge runs along a grid line or a
    diagonal, so every whole millimetre step along it lies on it);
  - else that point rounded to the millimetre.

  A break can pass through a boundary vertex up to a millimetre off
  its survey edge. On a steep crease the resulting height error can
  still exceed the bound. If a triangle would fail the final check at
  such a crossing on a side away from owner boundaries and seams, take
  the nearest whole millimetre on the survey edge and mesh again. Both
  ends of the survey edge must be present. If the point is already
  present or in the band along a tile side, the check still fails.

  Every addition is new: a whole millimetre strictly inside the tile that
  the mesh lacks, an original vertex of a chain, or a survey edge kept as
  a break, and there are finitely many of each, so this ends.

  **Land on the water's wrong side** is out of tolerance too: a point of a
  land triangle whose height lies below the water level where the survey
  lies more than half the vertical tolerance above it, or above where the
  survey lies that far below, is refined like any other (it ranks after
  points beyond the tolerance), and a seam keeps such a vertex. This is a
  preference, not a bound: where nothing is left to add, land may stay on
  the wrong side (a few points a level on the re-checks' shallow grounds),
  but never farther off the survey than the bound allows.
  Half the tolerance is the waterline's band (The land outline and the
  waterline): inside it the waterline's own vertices, at the water level,
  lie up to that far off the survey, and the land beside them with them,
  so the criterion cannot hold there and does not try. Beyond the band
  too, only the bound below is enforced.
- **The bound**, enforced on every tile of every build: the mesh lies
  within `vertical_tolerance_m` of the survey everywhere farther than the
  band from the tile's edge, and within twice it nearer. The band is two
  millimetres, or the side's keep-off distance where that is wider: the
  fewest whole millimetres the tile writer stores off that side (its
  16-bit step is the side's length / 65535, measured from the tile's true
  lines; about 5 to 6 mm at T3, 10 to 11 mm at T4: `tiles3d-write.mjs`
  keepOffMm, carried as each tile's `keepOff`), and no point is added in
  it, so the writer never stores one on a side in one tile only (docs/TILES3D_DECISIONS.md D25; PHP-218 downtown). Each
  triangle's worst point is found over the triangle and over its part
  farther than the band from the tile's edge (the triangle cut to
  the inner square: the same search on that polygon), and a mesh beyond
  either limit stops the build, naming the level, the tile and the point.
  It holds for land with the waterline at the water level because every
  waterline vertex lies on survey within half the tolerance of the water
  (the band, The land outline and the waterline).
  Two millimetres because a survey vertex a triangle needs may lie on the
  tile's edge, where the seam dropped it (Seams): the halving closes in on
  it to whole millimetres and stops at a stretch of at most two, whose
  midpoint rounds to an end; with a wider band it stops at the band. Within that band the mesh joins the seam's
  chord, within one tolerance of the survey along the edge, to points on
  the survey a millimetre or two inside, across survey triangles the
  chord does not follow, which is why twice the tolerance is allowed
  there and checked. On the third re-check's twelve kinds of ground, 16
  seeds each, every level held it, the band's worst at 1.76 tolerances
  (tinyponds), the slowest tile meshed in 0.8 s. Skirts hang from the
  seams, which are within one tolerance along their whole length
  (Seams). The build report gives, per level, the worst
  error in tolerances (`worst`, Files in CHUNK_FORMAT.md).
- **One owner per triangle**: each chain's sides seed the triangles beside
  it, which flood across unconstrained edges. Two simplified chains can
  meet at a junction in the wrong order without crossing, leaving a
  triangle between them that each claims for a different owner; their
  spans are refined, as crossing repair does, until none is left.
  Triangles outside the place are dropped; the sea's are the water's.

Vertex heights are the survey surface (the near tier's terrain surface) at
the vertex, except that every vertex of a water triangle, the waterline's
among them, is at `water_level_m` (Water, below). No normals ship: the
consumer derives them from each tile's triangles (CHUNK_FORMAT.md). Point
samples of the survey's own normals (1 m central differences) looked
blotchy on 30 m triangles; the mesh's own normals match its facets.

Clipper2's beta triangulator (clipper2-ts 2.0.1-19) was tried and not
used: it takes only closed polygons, so there is no way to add the survey
points inside them, and it merged a collinear vertex on a square's side,
which would drop seam vertices.

## Seams within a level

Neighbouring tiles of one level are built independently, in any order, and
share identical edge vertices, heights included:

- A tile edge's vertices are the partition's vertices on it, which the
  partition makes the same from either side.
- **Seam junctions** are the vertices on the edge where, on either side, the
  owner along the edge changes or an owner boundary or outline ends. Each
  tile reads both: its own cells and the neighbour's row of cells along
  the edge, which the partition hands over with the neighbour's tile.
- Before the graph is cut into chains, the tile's edge is split at every
  survey vertex on it and at both tiles' seam junctions (they lie on its
  line, so no shape changes, and both tiles split it at the same points).
- **Wet seam vertices**: where either tile's water reaches the edge (a
  stretch of it, or the point where a waterline ends on it), the vertices
  there are at the water level in both tiles. Each tile reads where its
  neighbours' water reaches its sides, a diagonal neighbour's at a corner,
  as it reads their junctions; otherwise the tile with only land there
  would draw the vertex on the survey, up to half the tolerance off the
  water (cracks of up to 0.2 m before this rule).
- Between junctions a seam is simplified, west to east or south to north
  whichever tile does it, by height alone
  (`vertical_tolerance_m` over these vertices), which bounds its height
  error along the whole edge, and is never changed by crossing repair or
  insertion, whose points lie strictly inside the tile.

## Where levels meet: skirts

Each tile hangs a skirt down from every edge of its ground on the tile's
square. None hangs from water (the sea and the sea outside the place):
every vertex of a water triangle lies at the place's one water level, in
every tile and at every level, so water meets water across a side at the
same height and a skirt under it closes no step; on the place's outer
edge it stood above the open sea drawn 0.3 m under the water and showed
as a faint dark line along the data's edge (2026-11-23). None hangs from
the file's own skirt either. `Whfm.hangs_skirt` is that one rule, for a
level's sides and a context part's open edges alike. Along a ground edge a level lies within its vertical tolerance of
the survey (the seam's vertices include every survey vertex on it), so
level L and level L − 1 differ there by at most `tol(L) + tol(L − 1)`, the
near tier (exact) counting as tolerance 0. The player stands in the finer
ring, so a gap shows only where the coarser edge is the higher one, and the
coarser tile's skirt covers it: **skirt depth of level L = tol(L − 1) +
tol(L)** (0.15, 0.55, 1.2 m at the defaults). The depth is in the file;
the consumer builds the skirt. The slice's levels 3 and 4 read the ground
at the survey's own vertices while the finer levels read it at half that
(the graded field, docs/GRADING.md): a cut or raise between the survey's
vertices, which the coarse grid cannot follow, left a coarse tile's border
metres off the finer ground (round F: up to 6.3 m at level 3). The coarse
levels therefore read, at each survey vertex, the survey plus the least
move of the field's vertices less than a survey cell from it
(ground-field.mjs `coarse`): on the survey's triangles that lies nowhere
above the field, and where nothing moves it is the field. A coarse border
under the finer ground is a step down seen from the finer side and needs
no skirt; over it, the skirt closes the gap. How far under: at a survey
vertex no more than the field's move changes between that vertex and a
neighbouring field vertex (tested), so the sink is as large as the
field's own steepest local change, which is large only where the field
moves the ground a lot (a road's edge cut metres into a slope: a sink of
4.2 m at a tunnel portal in the two-island trial); such moves are named by
the large-move rule (docs/GRADING.md, Large moves). Skirts hang under every tile edge at every level at the level's own
depth (docs/TILES3D_FORMAT.md, owner 2026-12-03): T0 and T1 0.55 m, T2 and
T3 their tolerance and the next coarser level's, T4 its tolerance and
T3's. No tile gets a deeper skirt of its own (PHP-218: the per-tile depth
and its limit are gone), so a coarse border more than a skirt over the
finer ground beside it shows a gap.

## The land outline and the waterline

- **The land outline** is the place's land, its outline and the piers the
  survey holds (PLACE.md, Piers), as for the near tier.
- **The waterline** (only when `water_level_m` is set) is, at full
  detail, where the ground meets the water: the boundary of the survey
  surface above `water_level_m`, exact on the survey's triangles. A sea
  is built a grid row at a time (the row's wet runs of whole cells and the
  wet parts of the triangles along the shore, united), the rows then
  united. Each level makes its sea a band at a time, a band being one row
  of the level's tiles: from the survey over the band and four of the
  level's outline tolerances either side (and beyond the clip polygon's
  bounds), as far as the opening and closing below look, so the band's sea
  is the one the whole place would give; the smoothing reads three of its
  deviations further where the raster has data. The partition takes each
  band as its work reaches it, so the sea is never held whole: its memory
  follows the place's width and the tile size, not its area.

  Each level draws its own shore from the survey as the level sees it:
  smoothed by a Gaussian of twice the level's `outline_tolerance_m`, then
  held within the level's `vertical_tolerance_m` of the survey. Held so, a
  survey vertex farther than the tolerance from the water keeps its side
  of it, so the smoothing is computed only within the tolerance of the
  water and next to it (where an edge's crossing reads both ends); the sea
  is the same as with the smoothing everywhere. Height
  noise under the vertical tolerance is no shape at that level: on a flat
  beach, where a few centimetres of lidar noise move the contour by metres,
  the smoothed shore loses the noise's teeth and spikes, which simplifying
  the raw contour kept (Douglas–Peucker keeps the farthest vertices, the
  noise's extremes); where the ground is steep (a seawall, riprap) the
  surface can move by no more than the tolerance, so the shore stays put
  and keeps its corners. A bay or point of radius R moves by about
  σ²/2R, at most the tolerance for any wider than twice it.

  **The waterline is generalised only as far as the ground is flat.** The
  level's sea is opened and closed by the outline tolerance (water and
  land narrower than twice it are gone), but only inside the **band**
  where the survey lies within half the level's vertical tolerance of the
  water; below the band is water and above it land, whatever the opening
  and closing say:

  water = (opened and closed sea ∩ band) ∪ (survey below the band).

  Why: the waterline's vertices are pinned at the water level (Water), and
  the bound holds the land beside them within the tolerance of the
  survey, so every point of the waterline must lie on survey near the
  water. The opening and closing alone moved it sideways by up to the
  outline tolerance, which on a cliff is metres of height: on the third
  re-check's grounds the survey along the levels' waterlines lay up to
  3.8 m off the water at level 1 (the cliff, 25 tolerances), 11.9 m at
  level 2 and 12 m at level 3 (12 m lidar spikes beside it). With the
  band it lies within half the tolerance, and the partition's millimetre
  rounding on steep ground: at most 0.61 tolerances (1.7 cm over half of
  it, on the cliff at level 1) at any waterline vertex of all twelve kinds,
  three seeds each, every level. Half is a conservative choice, not a
  requirement. The whole tolerance fails only for want of room for the
  partition's rounding: each vertex is rounded to the millimetre (up to
  0.71 mm sideways), which moves its survey height by that times the
  slope, up to 1.7 cm on the cliff, and a waterline along the edge of a
  whole-tolerance band broke the bound by that much (0.159 m against
  0.15 m). 0.85 of the tolerance held on the fifth re-check's seeds. Half
  leaves room for slopes up to 100 m in a metre at level 1 (7.5 cm over
  0.71 mm), more at the coarser levels, so it needs no limit on how steep
  the survey is. Gentle shores have a wide band and
  generalise freely (on a 2 % beach 7.5, 20 and 40 m wide at the three
  levels); cliffs and seawalls have a band a few centimetres wide and keep
  the full-detail contour, corners and all. The smoothing is unchanged:
  it only decides where in the band the line runs.

  Then, cut to the clip polygon, pieces of water under `min_area_m2`
  become land (a pond: land at the survey, under the water level by the
  survey's depth there), and pieces of land under it become water only
  inside the band: a speck at the water goes, while a rock, a pier or a
  breakwater standing more than half the tolerance above the water stays,
  as the part of it above the band, at every level. A piece that crosses
  a band line is judged whole: pieces of neighbouring bands that share a
  stretch of their band line are one piece, and a band is handed on once
  every piece in it is decided, at once for a piece that has reached
  `min_area_m2` (the sea itself), else where it ends. So the bands held at
  once are those a piece under `min_area_m2` spans, the place's width and
  at most that piece's extent. That is the level's top layer, "sea",
  drawn as water triangles (Water).

The contour, not the mapped coastline: a mapped coastline is a different
line (on the first test place the seawall top sits metres above the water), so
the shore would sit in two places.

**The visible shore at each level is that level's waterline shape**: land
and water triangles meet there and share its vertices, at the water
level, so where it lies does not depend on the level's mesh. It is a
generalisation of the full-detail shore within the band, the survey
there within half the vertical tolerance of the water, and the mesher
keeps it within half an outline tolerance of the level's sea. Measured
on the fourth re-check's shores (`shore2.mjs` in the round's notes, rows
across a 250 m shore near a water level of 0), the visible shore against
the full-detail one, per level:

| Shore | Level 1 | Level 2 | Level 3 |
|---|---|---|---|
| 2 % beach, ±1 cm noise | −0.70 … 0.65 m | −0.65 … 0.60 m | −0.65 … 0.60 m |
| 5 % beach, ±1 cm noise | ±0.30 m | ±0.30 m | −0.30 … 0.25 m |
| 50 % bank | ±0.10 m | ±0.10 m | −0.10 … 0.05 m |
| seawall 4.5 m | ±0.05 m | 0 … 0.05 m | 0 … 0.05 m |
| 2 % beach, 0.25 m ripples | −1.20 … 0.95 m | −3.00 … 2.60 m | −9.80 … 9.45 m |
| 2 % beach, 0.15 m sand bars | −0.20 … 0.45 m | 0.60 … 1.40 m | 3.05 … 5.20 m |

On a gentle rippled shore the band is tens of metres wide and each level
draws its own line in it: up to about 10 m from the full-detail shore at
level 3, and up to 9.2 m between two levels' shores on one row. Seen from
where each level starts (160, 450 and 900 m, a pixel 0.14, 0.41 and
0.81 m there), the largest offsets are about 8, 7 and 12 pixels, so on
such a beach the shore can visibly shift as a level switches; on steep
shores and seawalls the levels agree to centimetres. Ponds and creeks
follow the same rule: one a level keeps is water triangles; one it drops
(under its `min_area_m2`, narrower than twice its outline tolerance, or
lifted out of the water by its smoothing) is land at the survey.

## Water

Each far level draws its sea as triangles of the owner `sea` (material
`water`), flat at exactly `water_level_m`, and its land only landward of
its waterline: inside the place every point is land or water, with no
gap and no overlap (tests/far-water.test.mjs). Land and water share the
waterline's vertices, at the water level. The consumer draws the far
levels' water from these triangles and no plane over them; open sea
beyond the place's outline is its backdrop (CHUNK_FORMAT.md, Tiles).

Water triangles are not checked against the survey: they are flat
whatever lies beneath. Where the sea is ground within the band they
cover it, up to half the vertical tolerance above the water, by design,
and simplifying and triangulating the waterline lets them span ground
above the band too: on the 12 m lidar spikes (spikes, seed 53) the fifth
re-check found water triangles over survey up to 7.8 m above the water at
level 2 and 11.6 m at level 3, the spikes' slopes.

The near tier has no water triangles in step 1: until step 2 gives it
its own, from the same waterline, the consumer draws a water plane at
`water_level_m` within the near ring only, over the near ground, which is
the survey everywhere. The no-data fill is `water_level_m` itself, as
before the far levels (PLACE.md).

Earlier rounds drew the water as one plane over everything, near and
far, and the far shore was wherever far ground crossed it. Round 2
lifted far ground above the water to keep dropped ponds out of the
plane, which broke the mesher on steep shores; round 4 drew far ground at
the survey, so the visible shore moved with each level's mesh by the
tolerance over the slope (16 m on a 5 % beach at level 3), and flattened
water near the water level had to stop the build. With the water an
owned shape neither is needed: far ground never meets a plane, the
visible shore is the waterline shape, and flattened water at any height
builds.

## Fences, walls and buildings

Every level ships them compactly in the tile's binary file
(CHUNK_FORMAT.md, Tiles), without keys or JSON. Level 1, whose
`building_tolerance_m`, `min_building_m2` and `barrier_tolerance_m` are
all 0, changes none (footprints and lines whole) but still ships its own:
it once drew the near chunk records instead, which made the loader fetch
whole near-chunk binaries (ground and all) across the level-1 ring, from
150 to 400 m, about six times the near area. So one building has a far
shell per level in that level's tile and its near record in its chunk:
different files, shown by distance, the near record within the near ring
and a level's shell within that level's ring, never both at once.

- **Barriers**: each line of each near barrier record of the tile's chunks
  (already cut at chunk edges and the place, openings removed), simplified
  (Douglas–Peucker over its points, `barrier_tolerance_m` across,
  `vertical_tolerance_m` up), lowered by twice the level's vertical
  tolerance with its height raised as much, so it never floats above the
  coarser ground and its top stays. Barriers are not breaklines in the
  mesh in this step. Level 3 drops them.
- **Buildings**: one prism per near building, in the tile holding its
  chunk, never merged. The footprint is simplified with
  `building_tolerance_m` (kept as it was where a simplified ring would
  cross itself or another, or collapse, or reach into a neighbouring
  building's footprint: two buildings sharing a wall would otherwise
  overlap once simplified, two roofs in one place) and dropped under
  `min_building_m2`; walls start one vertical tolerance lower, so they
  reach the coarser ground, and the roof keeps its height.
- Plan points and heights are stored in decimetres, a third of a pixel
  where level 2 starts.
- Steps and trees are near only (not drawn); the street objects are in the
  T0 tiles, the lamps in the T1 tiles too, and in no far tile
  (CHUNK_FORMAT.md, Street objects).

## What it costs

Measured after the second round of fixes (2026-11-11, one build at a time
on an M-series Mac), before → after that round. The row-house benchmark
(the chunk build's `npm run bench`, since retired; 1 m grid, no water): 0.49 km² 15.8 → 14.7 s, 1.6 km²
51.0 → 47.6 s; live heap 81 and 173 MB, peak resident 0.57 and 1.0 GB,
both unchanged. Far levels per km² in all: level 1 0.33 MB (0.21 before:
it now ships its buildings and barriers, Fences, walls and buildings),
levels 2 and 3 0.19 and 0.17 MB as before; level 1's triangles 9.9 → 9.7 k
per km² (fewer arc vertices on the roads).

The first test place (1.6 km², 1 m grid, a water level): 84 → 66 s, peak
resident 0.80 → 0.83 GB. Where the 66 s go (a CPU profile): about 30 s
in the four ground partitions (the near tier's and the three far
levels'), 15 s meshing the far tiles (10 s of it the error search,
`worstPoint`), and 14 s making the far levels' seas, nearly all reading
and smoothing the survey along the shore (the island's whole shoreline,
at each level's Gaussian width), down from 36 s when the smoothing ran at
every grid vertex. An earlier version of this section put most of the
time in the error search and the unsimplified roads; the profile did not
bear that out.

After the fourth round, far ground drawn at the survey and the bound
enforced (2026-11-11, a busy machine, load 13 to 22): the first test place 64 s,
peak resident 0.83 GB, its land outline and waterline at every level the
same edges as before, its far-tile seams identical; the row houses at
0.49 km² 16.1 to 17.2 s against 15.7 to 16.2 s for the round before, run
alternately.

After the fifth round, the water as triangles and the waterline held to
its band (2026-11-11, load 6 to 10): the first test place 65 s, peak resident
0.89 GB, worst error per level 1.505, 1.398 and 1.351 tolerances (all
within two millimetres of a tile's edge), as in the fourth round. Its clip
polygon runs along the seawall, so no level has water inside it: each
level draws one piece of land without holes, its shared tile edges
identical. On the twelve kinds of ground, 16 seeds each, every level
held the bound (worst 1.76, 1.46 and 1.26 tolerances), the slowest place
built its three levels in 48 s with twelve builds side by side.

The seas no longer grow with the place: each level's is made a tile row
at a time and taken by the partition as it goes (The land outline and
the waterline), so what is held is a band the place's width and a tile
row (plus the opening's reach and any small piece crossing it) high.

## Known limits

What step 2 inherits from step 1:

- **Off the survey by a tile's edge.** Within two millimetres of a tile's
  edge far ground may lie up to twice the vertical tolerance off the
  survey (1.76 the worst seen); everywhere else within it. The build
  stops beyond either (The bound).
- **The near tier's water is a plane, for now.** Until step 2 gives the
  near tier water triangles from the same waterline, the consumer draws a
  water plane at `water_level_m` within the near ring (Water). That ring's
  shore is where the near ground crosses the plane: the full-detail
  contour, so ground within a few centimetres of the water over an area
  (a tidal flat, flattened water at the water level) fights the plane
  there. Temporary.
- **Dry basins are drawn flooded.** A level's sea is all survey below the
  water level, joined to the open sea or not, so dry ground below it, a
  basin behind a levee, is water (larger than `min_area_m2`), as it is
  under the near ring's plane.
- **The shore shifts between levels on gentle rippled beaches.** Each
  level's waterline is a generalisation of the full-detail shore within
  its band, up to about 10 m from it at level 3 on a 2 % beach with
  0.25 m ripples (The land outline and the waterline). On steep shores the
  levels agree to centimetres.
- **Harsh noise at level 1.** Level 1's band is ±7.5 cm. Survey noise
  larger than that (±10 cm on the test beach) reaches out of it, and the
  waterline cannot cross it there: specks of land a few hundredths of a
  square metre and sharp notches stay along the shore (five specks and
  ten turns sharper than a right angle on 256 m of the harsh test beach,
  up to 2.1 m from the noise-free shore). The specks are under one pixel
  at level 1's nearest distance (0.026 m² the largest, against 0.036 m²,
  a 0.135 m pixel at 150 m seen from 30° above the horizon or lower) and
  together under a hundredth of `min_area_m2`, as the test checks.
  Lidar-like noise (±2 cm) leaves none at any level.
- **Narrow structures: only those at the water vanish.** Land narrower
  than twice a level's outline tolerance inside the band, near the water,
  is opened away into the water as before, while a thin strip of an area
  along the water survives. A pier or breakwater whose top stands more
  than half the level's vertical tolerance above the water now survives
  at every level, since the waterline cannot move across it (as the part
  of it above the band).
- **Square tiles on the survey grid.** `far-mesh.mjs` assumes them (Step 2
  notes).
- **Clipper's nesting.** `clipPaths` reads a ring at a hole's depth by its
  orientation, so it depends on Clipper writing outer rings
  counter-clockwise (`booleans.mjs`, `polygonsOf`).
- **Memory follows the source data.** Seas are made a band at a time, but
  the roads and areas are held whole, so build memory still grows with
  the size of the source data.

## The slice (step 2, provisional)

Historical notes. Use the [current tile grid](TILES3D_FORMAT.md#the-grid) for addressing.

Every plus-code cell that touches the place's outline, at full detail and
at level 1, in quarters (`pipeline/build-slice.mjs`, `pipeline/lib/slice.mjs`;
CHUNK_FORMAT.md, Quarters). Level 0 is the far mesher with:

- **Exact boundaries**: the near tier's own layers (roads' ribbons, their bends and ends on the circle within 1 cm,
  areas whole, nothing dropped or opened), outline tolerance 0: every
  partition vertex off its neighbours' chord is kept, so the mesh's
  boundaries are the partition's (insertion splits them only where they
  cross a survey edge, rounded to the millimetre, as in step 1).
- **Land within 3 cm** of the survey, refined as the far levels are.
- **Water from level 1's waterline**: level 1's sea for the whole place
  (`levelSea` with level 1's settings), as the top layer, flat at the water
  level. Its vertices lie up to half level 1's tolerance (7.5 cm) off the
  survey, so a land triangle with a waterline corner may lie off the survey
  by that corner's offset more (`wetSlack`); elsewhere 3 cm holds.
- **Beyond the place's outline**, a quarter is `sea:outside`: flat water
  triangles that do not share the land's outline vertices (an owner the
  mesher leaves unchecked, `isFlat`), and a skirt of vertical triangles
  from the land's outline edges down to them (an outline along a seawall
  stands metres above the water).
- **One partition, quarters meshed one by one.** All the quarters are cut
  by one exact partition, in the place's metric frame (no global lattice
  yet): a square of whole partition cells around them, every layer cut into
  the quarters' rectangles (`<quarter>|road:vehicle`, …, and one
  `<quarter>|terrain` each), so every quarter line is a partition boundary
  like any other. Each quarter is then meshed alone (`meshTile` in border
  mode) on a square of the partition's cells around it, with its border
  decided beforehand for all quarters (Shared borders).
- **Level 1** is the same partition meshed with level 1's tolerances
  (vertical 0.15 m, outline 0.5 m, roads' edges not simplified across), on
  the same borders. It keeps the near tier's layers as they are: unlike
  step 1's level 1 it drops no area under 50 m² and does not generalise the
  roads' centrelines; the mesher simplifies their boundaries inside the
  quarter. Its skirt depth is 0.55 m (levels 1 and 2), for where it meets
  level 2.
- **Hand-over**: step 1's path, the mesher rebuilding the boundaries from
  the partition's per-cell triangles, not polylines.
- **Roads** are regions bounded by constrained edges (partition
  boundaries), so a grading stage can later replace their interior with
  its own triangles and heights, the rim kept as constraints.
- **Buildings** belong to one quarter (the one holding the footprint's
  centroid), with every version of them: its level-0 and level-1 records,
  and its shells at levels 2, 3 and 4 in the quarter's cell, x2 and x4
  tiles, made from the same record as step 1 makes them (CHUNK_FORMAT.md,
  Tiles: Records). A building is drawn by
  that quarter only, whole, at one level at a time: level 0 or 1 where the
  quarter is drawn, else its shell at the far level under the quarter's
  middle. The far tiles' own buildings are not drawn: they are cut along
  quarter lines by the far tiles' mask, so a building reaching across a
  quarter line lost the part over a drawn quarter while its own quarter was
  not drawn (an open side), or was drawn twice the other way round (seen
  2026-11-12). `game/tests/buildings_test.gd` checks both, per level and
  every frame of fly-ins.

### Buildings: parts, overlaps and raised bases

Which outlines are drawn, over what ground and from what height
(`pipeline/lib/building-rules.mjs`); every case is listed in `todo.json`
`buildings` (with where it is, world x, z) and counted on one line of the
build's output, never dropped unsaid:

- **(a) A part inside its building.** A polygon tagged `building:part`,
  whatever else it carries (a part is often tagged `building=*` too, or
  nothing else), that lies inside another drawn outline (at least 99 % of
  its area, `PART_INSIDE_SHARE`: the rest is the rounding of outlines mapped
  on shared nodes) is a part of that building, not a building of its own:
  it is drawn with it by rule (e). A part lying in another part belongs to
  the building that part belongs to: a part's host is never a part. A part
  belongs to its outline by
  containment alone: `type=building` relations are not read (the export
  gives them no geometry; on a real test block every relation's
  part lies inside its outline). A polygon tagged only `building:part`
  inside no outline is a part of no building: not drawn, listed
  (`lone_parts`, saying how far it lies outside the outline it overlaps
  most); so is a part of a building this build does not draw (a piece
  replaces it, its ground is water). Every polygon tagged `building:part`
  on the land is listed, drawn or not, with why. A part reaching past its
  outline is drawn inside it only, the area left out said
  (`outside_m2`). A measured roof of a part is listed as measured, not
  used (rule e).
- **(b) No ground point belongs to two buildings.** Where two drawn
  outlines overlap, the smaller (by area; equal areas by key) is drawn as
  its outline less every larger outline it overlaps: every clip listed
  (`overlaps_clipped`: both keys, the overlap's area, both areas), and what
  is left of each (`clipped`: its area, its pieces, any sliver under
  0.01 m² dropped; a building wholly inside larger outlines is left with
  nothing to draw, said). Its ground, height and the lists keep its mapped
  outline (its roof is measured on it, and its box stands on that
  outline's lowest ground); only what is drawn changes. A part rule (a)
  leaves out neither clips nor is clipped.
- **(c) A raised base.** An outline with its own `min_height`, or
  `building:min_level`, stands on that base over its outline's lowest
  ground (the ground its height is measured from), open beneath: a
  building bridging a street. `min_height` is used as given;
  `building:min_level` × 3 m (`METRES_PER_LEVEL`, a storey's height nobody
  measured: PROVISIONAL, flagged in its entry). Its top is its height as
  the build takes it (the map's, or the survey's measured roof,
  docs/HEIGHTS.md; the never-buried net still holds the roof); where its
  height comes from `building:levels` not above the levels its base
  skips (the 3D-building scheme counts them from the ground), the levels
  are read as standing on the base, and with no height at all the
  default guess stands on it, both said. A top less than 0.5 m over its
  base cannot be drawn: listed, not drawn. Each raised building is
  listed with its underside, its top and how far its outline's ground
  rises over the underside (a slope under it: the box reaches into the
  ground there, said, not hidden). A min_height or building:min_level
  the build's one metres parser (classify.mjs `parseMetres`: metres,
  or feet and inches written the map's way, `10'` or `12'6"`, the inches
  under 12) cannot read is listed with its building (`unread_bases`) and the
  building drawn as if it had none. A raised box is drawn at every level
  with its base and top (the far levels do not lower its foot to the
  ground); its underside is closed at levels 0 and 1 (the game draws
  every building's underside there) and left open at the far levels (2
  to 4: their triangles saved; from far off it is open from below). It
  collides from its base up (its hulls in the tile): a road under it is open. The graded
  field still keeps the survey under it (it masks every outline, as
  before), so a road through it keeps its fit.

- **(e) A building in parts, and a roof.** A building with parts (rule a)
  is one object, solved whole (`pipeline/lib/building-parts.mjs`) and owned,
  with all its parts, by the quarter holding its outline's centroid (so a
  part across a cell or quarter border is drawn whole by one tile). Each
  member spans heights over the building's foot (its outline's lowest
  ground, as a box's): the outline from its base to its top as the build
  takes them (the map's, the survey's by docs/HEIGHTS.md, rule c, the
  never-buried net), but only where no part stands (parts replace the
  outline's volume: an outline wholly covered by parts draws nothing
  itself; a piece of it narrower than 0.5 m everywhere, `SLIVER_M`,
  PROVISIONAL, is where the map's parts and outline do not quite meet: not
  drawn, its area listed); each part from its `min_height` or `building:min_level` to its
  `height` or `building:levels`, read as a building's are (rule c's reading
  of levels and bases, the never-buried net up to the part's own highest
  ground, each lift in the part's entry). A part with no height and no
  levels is drawn at its outline's top as the build takes it, said
  (`parts_no_height`); where that top is itself the default guess (its
  building has no height in the map), the part inherits the guess (`by`
  `outline_guess`). Every height listed carries its state (`height_state`,
  docs/TERMINOLOGY.md: `measured`, the map's tag or levels or the survey's;
  `invented`, the default guess on an outline or inherited by its part;
  counted as `parts_invented`), for the fill-in colour to read when it is
  built. Parts take the map's values only: the survey's roofs
  are measured on outlines (measured on a real test block, the roof
  measurement read on each part's own footprint passed the trust rules for
  3 of 52 parts: a part's footprint holds the parts standing in it). A
  **roof** (`building=roof`, `building:part=roof`: a roof on posts, no walls)
  is a slab 0.3 m thick (`ROOF_SLAB_M`, PROVISIONAL) under its top, on a
  row of posts: one walks under it between them. On a standalone, uncut
  ground-supported roof, a matching single-plane survey with at most
  5 cm RMS error can tilt both slab faces and trim the posts. The high
  edge stays at the existing top. The low underside must clear the
  ground by 2 m plus 51 mm for rounding. A vehicle ribbon, planned
  passage, conflicting mapped shape, parts or uncertain survey leaves
  the roof horizontal. The posts are invented
  (no post is in the map; each roof's entry lists them, `posts`, state
  `invented`, and counts them, `roof_posts`): one rule for every roof,
  as the bus canopies at The Crossing at East Cut stand (Street View,
  January 2025: one row of columns under each). Under each polygon of
  the slab as drawn, a row along its long axis (the major axis of its
  outer ring's second moments of area) through its middle: its reach
  along that line cut into equal stretches of at most 8 m
  (`ROOF_POST_SPACING_M`), a square post 0.4 m a side (`ROOF_POST_M`)
  turned with the axis in the middle of each, both PROVISIONAL; a post
  not wholly under the slab is not drawn, and a roof with a polygon no
  post fits under is not drawn, said. A drawn way through a roof (a
  building passage, rule d) runs under its slab: the roof is not opened
  (its pieces listed not cut, "open beneath"). Its posts stand clear of
  the drawn ribbon of every way drawn under it (a passage, a covered
  service lane or footway, steps: any way drawn on the ground), a row
  under each piece of the slab beside them; a roof with no room for a
  post left is not drawn, said. The posts are a member of the roof's own
  band stack: one band from the ground (a tolerance under the
  foot, as every building's lowest band) to the slab's underside, the
  slab's band on it, so the posts' top and the slab's base are one height
  computed once. They are ordinary building boxes and collide. Its top is its
  height as taken (for an outline the survey's may be taken, as for any
  building; a part's the map's); with no height but the default guess it is
  not drawn (a roof's height is never guessed), listed. Its `min_height`
  does not thicken it, it has no raised base (rule c) and it is not lifted
  by the net: where its slab's underside lies at or under the highest
  ground of its outline it is buried, not drawn, listed.

  **Nothing floats** (PHP-317, `pipeline/lib/rests-on.mjs`). Every box
  drawn at level 0 rests on something: the ground (its stored base at
  most level 0's vertical tolerance over the lowest ground under it, the
  ground the build reads), another box (whose stored top is its stored
  base to the millimetre, their plans overlapping by more than 0.01 m²:
  an edge holds nothing), or a box beside it, wall to wall (`TOUCH_M`,
  2 cm: a shared stretch of wall over half a metre) and reaching from at
  or under its base to at or over its top: a bridge between two
  buildings (rule c), a passage opening's slab between its building's
  walls (rule d). A box resting on nothing fails the build, each one
  said with its building, its heights and where it is. So a raised base
  (rule c) standing alone, with nothing under it or beside it, fails the
  build: it would float. Support reaches the ground: a box is held only
  by a box itself held, back to the ground, so two floating boxes side
  by side, or a stack of them, do not hold each other up.

  The building is drawn in **height bands**: cut at every member's base and
  top, each band one box over the union of the members spanning it, inside
  the outline as drawn (rule b), cleaned for drawing; two touching bands of
  one plan are one (two parts stacked on one plan draw no face between
  them). The lowest band stands on the ground like any box (lowered a
  tolerance at each level); every other band is a raised box whose base is
  the band below's stored top to the millimetre: each top moved to a whole
  number of the tiles' decimetres over the lowest box's base, at each level
  (`bandBoxes`; a band left under a decimetre is not drawn). No two boxes of
  one building share a volume or a face facing the same way; at levels 0
  and 1 a band's underside lies on the roof of the band under it (the game
  draws every underside there), inside the solid, never seen. A building
  passage (rule d) is cut in the lowest band, under that band's top. At the
  far levels (2 to 4) a building in parts is kept or dropped whole, by its
  outline's area as drawn against the level's `min_building_m2` (no part
  drops out of a building that stays: a tower never pops in over its
  podium); each band's polygons are simplified as a building's footprint is,
  kept out of other buildings, not of the building's own other bands.
  Listed in `todo.json` `buildings`: `parts` (per building: its outline's
  span and area drawn, each part's span, how it was read, whether drawn,
  its note and lift, the bands), `roofs`, `lone_parts`, and `parts_refused`
  (a building whose outline less its parts, or a band, will not clean into
  simple polygons: drawn as its outline's one box, its parts not, listed);
  counted on one line of the build's output (`parts_left_out`: parts of a
  drawn building not drawn, each with why).

  *Known limits* (the work: PHP-140 for the gap, PHP-128 for the rest): a gap narrower than 0.5 m between two
  parts is left open to the ground (a slit; only the outline's own slivers
  are dropped, `SLIVER_M`); the far levels' cost (on a real test block the
  building triangles at level 4 rose from 558 to 1,376, mostly from one
  building of 20 parts side by side, its facade redrawn once a band: the
  options are to simplify bands by height at the far levels, or to draw
  parts side by side as columns); parts' heights are the map's and are
  compared with the survey nowhere (a tower part mapped 83.1 m where the
  survey reads about 76 m).

A box whose base, its outline's lowest ground, lies more than a storey
(`METRES_PER_LEVEL`, 3 m, nobody measured) below the ground under its
footprint's centroid (an outline reaching down a slope, or off a pier's deck
or a seawall over the water) is listed in `todo.json` `buildings_low_base`
(its base, that ground, the drop, where) and said on the console; it is
drawn as before. With a water level, a building whose ground under
its centroid is water (the survey there at or under `water_level_m`: the
water inside the outline, a pier's part the survey shows as the water) is
not drawn: the survey shows nothing it stands on, and its box would stand
on the water's survey as if measured. It is listed in `todo.json`
`buildings_over_water` (that ground, where, why) and said on the console;
it is no longer among the buildings drawn, so a pier's lists name it as not
drawn. One whose centroid stands on land and reaches over the water is
drawn, and listed in `buildings_low_base` when its base lies more than a
storey below.

- **(g) A building file.** A building with a building file in the world
  tree is drawn from the file, not by these rules: no box, no bands, its
  parts not drawn; its solids at every level as docs/BUILDINGS.md, In the
  build, says (the massing at levels 0 and 1, the far form at 2 to 4, owned
  as its record would be). Its outline still masks the ground and keeps
  its neighbours' far footprints out of it.

- **(h) What the map puts below the ground** (PHP-324). One function
  answers whether a feature is below the ground, and why: `belowGround` in
  `pipeline/lib/classify.mjs`, from `location=underground` (the map's tag
  for "mainly under ground", OSM wiki Key:location, which the wiki's
  Key:layer names for this) and `tunnel` other than `no`. Every rule in
  `classify` reads that answer; what a kind does with it is its own:
  - a building, a barrier, steps or an area (not a road's) the map puts
    underground is not drawn: no box, no ground mask, no wall, nothing the
    area rules draw from its other tags;
  - a barrier or steps in a tunnel is not drawn, as before; a road or road
    area in a tunnel keeps its tunnel path (road types, structures, tunnel
    mouths), unchanged; a road line with `location=underground` alone is
    drawn as a road, as before, and a road area so tagged is not drawn
    (road types count it, `AREA_NOT_DRAWN.underground`);
  - a `tunnel` tag on a building, a non-road area or a point is not read,
    as before.

  Each feature in the place a rule draws as nothing for it, other than a
  road's, is listed in `todo.json` `below_ground` (key, what it would have
  been drawn as, the tags, where: an area's centroid or a line's first
  point, why; left out when there is none) and counted on the console;
  roads are counted in `road_types`. A negative `layer` alone is not below
  the ground (Key:layer: negative values "do not imply" underground; it
  orders crossing features), nor are negative `level`, `min_level` or
  `max_level` values (floor numbers, 0 only "usually" the ground floor,
  Key:level). Measured on San Francisco's map (2026-12-06, PHP-324): a
  30 m transit centre, a supermarket and a school carry `layer=-1`, the
  transit centre `min_level=-2` too; every station outline whose `level`
  values are all below 0 also carries `location=underground`. The first
  cases met were Embarcadero Station, drawn as a 6 m default box over
  Market Street, and the 16 fences of its concourse, drawn as 1.5 m fences
  across the street once the box was gone.

A footprint a rule changed is drawn one polygon a box (a tile's building
is one polygon with its holes); a raised box, a band and a roof's slab are
ordinary building records whose base stands above their ground
(CHUNK_FORMAT.md, Tiles). A building with no part that is not a roof is
shipped as before, byte for byte.

### Ways through buildings

Which ways the build draws through a building, and how
(`pipeline/lib/passages.mjs`); every case is listed in `todo.json`
`passages` and counted on one line of the build's output, every guessed
number with where it came from:

- **(d) A street-level passage is drawn through an opening.** A way tagged
  `tunnel=building_passage` with `level` absent or 0 that runs at least
  1 m inside a drawn building (as drawn, after the buildings' rules) is
  drawn as a road on the ground through it: the build reads it without
  its tunnel tag (it is no structure, a street ending on it makes no
  tunnel mouth, the fit grades it, the drive check judges it). Every
  program that reads the map's ways reads them so, through one function
  (`readAsDrawn`: the slice build, the drive check and its standalone
  command `check-decks.mjs`, the suspect finder, the deck derive step,
  the point-cloud fetch plan); which passages are drawn depends on the map
  alone (a network reaching a portal), never on the survey.
  - *Its ground.* Under a building the survey is not measured (its maker
    interpolated it), so the ground inside comes from the measured ground
    at the portals: the survey 1 m outside the outline along the way
    (`PORTAL_READ_M`), interpolated along every passage through that
    building as one network (each point inside the weighted mean of its
    neighbours by inverse length: straight between two portals, level
    from one). A vehicle road is graded on it as on a covered stretch (the
    fit reads it as its ground there, flat across); a path is not graded
    (no path is): its ground inside is the survey's. Every portal is
    listed with its measured height (`portals`). A passage whose network
    reaches no portal is left out as before (a tunnel), listed
    (`no_portal`).
  - *Its opening.* The building gets an opening along it: the way's
    ribbon, its drawn width (its `width` tag or its class's default:
    classify.mjs `structureWidth`, a second path until PHP-141, never the
    lane rule) plus
    0.5 m a side (`OPENING_MARGIN_M`, PROVISIONAL: no kerb or sidewalk rule
    exists yet), run on straight past an end on or outside the outline so a
    facade met at a slant is cut through whole. It is cut along the way
    into pieces of at most 4 m (`PIECE_M`, PROVISIONAL), each with its own
    ceiling: its `maxheight` tag, else the clearance the decks' guess rule
    leaves (4.5 m over a vehicle road, 2.5 m on foot: PROVISIONAL), over
    the highest drawn ground under that piece (every metre on its centre
    line and edges, and its corners), at least 0.5 m (`SLAB_M`,
    PROVISIONAL) under the building's top (capped there, said). So the
    ceiling follows the passage (on a 10 % grade a piece stands at most
    0.4 m over its guess at its low end), and a footway beside a road
    keeps its own 2.5 m. Where pieces overlap (a junction, two ways side
    by side) the higher ceiling holds the overlap, so neither loses its
    headroom; the step between two ceilings is the higher box's wall, a
    plain face. Nothing is merged: a wall left thinner than 1 m
    (`MIN_WALL_M`) beside an opening (between two passages, or between a
    passage and the facade) stands as it is and is listed with its area
    (`buildings_opened` `thin_walls`). A piece under a raised base high
    enough needs no opening; a piece with no room under the roof gets
    none: both listed, not cut.
  - *Drawn.* At levels 0 and 1 the building is its outline less its cut
    pieces, each polygon a box as before, and over each piece a box from
    its ceiling to the building's top (rule c's kind: its underside the
    ceiling, its walls the opening's walls, plain and colliding as drawn).
    A ceiling is moved up to a whole number of the tiles' decimetres under
    the stored top, so the roof is one (up to 0.1 m more headroom than
    planned). Levels 2 to 4 draw the building closed. Every polygon is
    cleaned for drawing; a piece whose box will not clean into a simple
    polygon (a sliver where pieces overlap, crossing itself once rounded
    to the millimetre) is not cut, and its way meets a wall there: a
    failure of the build (`walls_across`; the drive check also judges a
    vehicle passage's wall, as headroom);
    where the outline less its openings will not clean, the building is
    drawn closed, listed. The graded field masks every outline as before
    (openings included).
  - *A deck over a passage.* A newly drawn passage moves no deck: the
    deck planner does not raise a deck to clear it. Where it passes under
    a deck with less room than its clearance, both ways are named and the
    build fails (`under_decks`); nothing is raised, and a deck whose
    height is a guess is not drawn, decided before the fit, so nothing is
    graded as covered by it (docs/DECKS.md, A deck across a way).
  - *Listed* (`openings`, one entry per way and building): its class,
    drawn width and where it came from, the margin, its clearance and
    where it came from, its pieces (cut, capped, not cut and why), its
    ceilings' and ground's range and its largest headroom, `guess`: every
    opening is one; and `over_guess`, its pieces whose headroom at their
    low end stands more than 0.5 m (`OVER_GUESS_M`, PROVISIONAL) over the
    guess (a piece on a steep way, its ceiling over its highest ground:
    the pieces are cut by length, not by rise, which would need the ground
    before they are cut). A `maxheight` tag the one metres parser cannot
    read (it reads metres, and feet and inches written the map's way,
    `12'6"`) is said in the height's source, and listed with its way
    (`road_types` `maxheight_not_read`); `default` (the legal default)
    and `none` are known values with no number, read as the guess and not
    listed. Per building opened (`buildings_opened`, and a line of
    the build's output each): the area opened and its share of the
    footprint, in square metres and per cent. Counted in `counts`.
- **(e) Every passage listed** (`passages`): its class, level, the
  buildings it runs through and how far, its status (`drawn`, `upper`,
  `below`, `unknown_level`, `no_building`, `no_portal`) and why, how its
  ground was found.
- **(f) Above the ground, inside a building.** A way with a `layer` or
  `level` above 0 and no `bridge` or `tunnel` tag, running at least 1 m
  inside a drawn building, is no longer drawn on the ground inside it: its
  stretches inside are cut out (the rest drawn, cut ends square), it is
  not graded, and it is listed with why (`above_ground_not_drawn`). A
  passage above street level (`level` above 0) is left out as before (a
  hand-made piece later), listed; where one of its ends is a drawn deck's
  end, the list says so, whether it lies at the facade (within 1 m of the
  outline), and the deck's height there and whether it is measured
  (`meets_decks`).
- **(g) Other ways through a building** are drawn as before (on the
  ground, through the box) and listed: `covered=*` ways
  (`covered_through`; mostly under canopies) and ways with no such tag
  (`untagged_through`), each with the building and the length inside.

What it does not do: columns, kerbs or decoration in an opening.

## Shared borders

The near levels share one terrain partition. Each completed row passes the
cell and neighbour checks before the mesher uses it. The progress counter
reports settled rows. Reaching the last row still leaves border selection,
meshing and tile checks.

The builder stores a whole cell as its owner index. A cut cell points into
pages of integer words holding its triangle count, owners and millimetre
coordinates. The mesher expands the cells in the current window. Neighbouring
windows read the same triangle order. The chunk interface and tile files
keep their usual representation.

Border selection reads one quarter at a time. Each grid line records the
coordinates where edges meet it. Adjacent spans of the same side merge for
coverage queries. Owner changes, intersections and survey crossings stay
available for simplification. Memory still grows with the partition and the
number of crossings. The limited-heap test in `tests/partition-memory.test.mjs`
checks the full mesh digest on a water grid with overlapping read windows.

The owner's rule (2026-11-12): along a cell border, the detailed ground and
the level-1 ground share exactly the same points, positions and heights,
including every point where a road edge, area edge, waterline or barrier
crosses the border. Every quarter side follows it, at both quarter levels:

- **The border's points.** Each quarter's border edges (between its ground
  and no ground: its rectangle) are the partition's, the same from either
  side since there is one partition, split at every crossing with a survey
  edge (grid lines and diagonals). A side runs along x or y on whole
  millimetres, so every crossing is a whole millimetre on it, and the
  survey is linear between them: that polyline is the survey along the
  side exactly.
- **Decided once, for all quarters** (`sharedBorders`): along each line,
  junctions are the quarters' corners and every point where a boundary of
  either side's ground meets the line (`borderEdges`' ends): where the
  owner beside it changes (a road edge, area edge or waterline meeting it),
  or where a shape touches it at one point only (a sliver's tip the
  partition snapped onto the line, found in a far-shore test's level-3
  tiles, 2026-11-21: a T-junction 4 mm along a stretch of sea). The mesher
  ends its border's chains at each such point and keeps it, so the other
  side must too. Between junctions the points are simplified by
  height at level 0's tolerance (3 cm), west to east or south to north,
  keeping a point beyond the waterline's band on the water's other side
  from the chord (as a far tile's seam). A point is wet (at the water
  level) when water lies beside it in either quarter.
- **Both levels keep exactly those points**: the mesher splits the border
  as above, keeps the points named, and never refines it; it adds points
  only strictly inside the quarter. Level 1 is therefore not simplified
  along its border: its border is level 0's.
- **The bound beside a border**: farther than 2 mm from it the land lies
  within the level's tolerance, nearer within twice it (a survey vertex
  the border dropped is approached by halving, as along a far tile's
  seam). Quarter lines do not lie on survey lines, so the halving stops
  where a survey edge leaves the quarter.
- **The shore across a side** (`withSeaOutside`, `facesOutside`): the
  sea outside the place is the one owner whose heights are not the
  ground's (flat at the water). Its skirt hangs from every edge between
  the land and the sea outside, inside a tile or across its side where the
  sea outside lies in the neighbour, in the land's tile, down to the water
  at the same border points the neighbour's flat sea has. Each triangle
  keeps the owner the partition gave it. Where the outline runs along a
  side (a place grown by a whole cell of sea, 2026-11-21: 132 open edges
  and 8 T-junctions at each of levels 0 to 2 before) the side is the
  shore; where the outline meets a side at a slant, the partition's snap
  rounding can give the sub-millimetre sliver between them to the sea on
  one side and the land on the other (a trial place's steep shore,
  2026-11-13: three places 1 to 3 mm long), and a skirt a few millimetres
  long closes the step there. Where the land along the shore crosses the
  water level, the skirt from that edge would have its top cross its foot
  (two triangles folded onto each other, a bowtie; a review's probe,
  2026-11-23), so the edge is split there first, at the water, in every
  triangle on it: inside a tile from the edge's own heights, along a side
  at the point `sharedBorders` finds from the survey between the two kept
  points (`crossingsOn`), so both tiles split it at the same point. One
  rule near the water comes first (`nearWater`): a height within one
  stored unit of the water level (a tenth of a millimetre, slice-stats.mjs
  `HEIGHT_UNITS`) is put at the water, since stored it and the sea's copy of
  it would be one vertex (an edge of three triangles); and where a
  crossing rounds onto an end of its edge, that end is put at the water
  instead of a split. Along a side `sharedBorders` does that for both
  tiles (the point joins `wet`); a height is decided on its stored value,
  which both tiles share. A point of the outline on a side within half the
  borders' tolerance of the water level (the waterline's band: 1.5 cm at
  levels 0 to 2, at levels 3 and 4 half their own tolerance) is at the water in both tiles too, decided by
  `sharedBorders` from the survey they share (a review's proposal,
  2026-11-23: on 200 random shores at each of four slopes, levels 0 to 4,
  it removed all 15 refusals and added no failure of the whole-ground
  check). Where a tile's own shore edge still rounds onto a point on its
  side further off (a survey steeper than about 30 m a metre), the
  neighbour, which meshes its own shore from that point, cannot decide
  alike: the build refuses there, naming the level, the tile and the point. The whole-ground check fails on a fold
  (docs/GRADING.md, check 6). A vertex only the sea outside uses, where
  the survey has no data, is at the water (no data there is the sea's), and
  a tile never stores a height that is not a number: the tile writer
  refuses one, naming the level, the tile and the spot.
- **Barriers** are cut to a quarter where the crossing point is made from
  the segment's ends in a fixed order and rounded to the millimetre along
  the side; the end there takes its top from the barrier's own run (below),
  so both quarters, at either level, end the barrier at one point and
  height.
- **Barrier tops** (barrier-tops.mjs): along each barrier between its
  openings, the ground (the graded field) plus the class height is read
  every 0.25 m and at every map vertex, and the top is the fewest straight
  runs between map vertices (corners stay corners) that keep within 0.15 m
  under it and 0.4 m over it everywhere: it never sinks into a hump, and
  over a deeper dip it breaks and follows down rather than standing as a
  tall slab. Each run is its own line, its points' heights its foot: as
  tall as its top stands over the ground at most plus 0.1 m, rounded up to
  the decimetre, so its foot lies under the ground and the ground hides it.
  The runs are made per barrier before any tile cuts it, and a cut reads
  the top from the run's straight line, so a barrier has one top on both
  sides of a tile's side; levels 0 and 1 lower the foot by level 1's
  vertical tolerance (0.15 m) with the height raised as much, so a
  barrier's end on a quarter's side has one height at either level, and
  level 2 by twice its own more, as below. Drawing only: the ground and the plan line are
  unchanged. A barrier whose ground has no data under part of it is
  refused, naming the barrier and the spot, and the build stops: there is
  no other way to draw it (the drape it once fell back to was deleted on
  the owner's ruling, 2026-12-09).
- **Barrier inclines** (2026-12-13, owner request). The jagged tops
  command also reports two independent review signals, even without a
  zigzag. In `inclines.lines`, `climbs` are continuous ascents or descents
  of at least half a metre with each segment at least 60° from horizontal.
  This catches near-vertical runs while ignoring tiny joins. A `banks`
  entry means the drawn ground across the barrier's thickness slopes at
  least 60° with the same side uphill for 2 m or more, long enough to
  distinguish a bank from a single corner. Sample each segment in equal
  intervals up to 0.25 m at their midpoints. Report the least height of
  the top above the uphill ground (`exposed_m`) and the location of the
  steepest reading. Missing ground breaks the bank and its length is
  counted separately. Steep banks can be legitimate at retaining walls.
  The audit reports both signals. For build decisions see Severe bends in mapped barriers.
- **Zigzags** (2026-12-13, owner request). The same jagged tops command
  lists every vertical peak and dip with at least 0.5 m of relief on
  **both** sides within 4 m along the top, even on short lines or over
  missing ground. These review thresholds pick out abrupt reversals and
  exclude steady grades. Real crests can qualify too. Measure from each
  edge of a flat top, stopping at a higher peak (lower dip) or the end.
  In the JSON, `zigzags.turns` gives the smaller swing, the drawn line
  index before filtering, its estimated map way, and a three-point
  profile (before, turn, after), each [east, north, top, drawn ground]
  in metres with null for absent ground. A flat turn is located at its
  first vertex. The bend and float checks below remain independent.
- **Jagged tops: how a top is found wrong** (pipeline/jagged-tops.mjs,
  lib/jagged-tops.mjs; informational, it fails nothing). Right is a top
  that runs smooth along its line, at a steady height over the ground
  smoothed along it, its foot under the ground. `node
  pipeline/jagged-tops.mjs <build-dir> <place.json> [--json=<file>]` reads
  a finished build's level-0 tiles, chains each barrier kind's boxes into
  lines, names each by the map way it lies on (within 0.5 m, same class)
  and measures it over the tiles' own drawn ground (its "ground" only:
  water and a tile's skirts are no ground) every 0.25 m: `bend_m`, the
  largest second difference over 1 m steps of the top's height over the
  ground smoothed along the line (a straight line fitted within 4 m either
  side): how sharply the top turns in excess of the hill's own turning (a
  saw-tooth turns by its whole tooth at every tooth; an even top over a
  round hill hardly at all); `float_m`, the highest the foot stands over
  the ground. Bars: bend 0.5 m, float 0.05 m. The bend bar is from the
  review build's 333 measured lines (2026-12-09): half bend under 0.04 m,
  85 % under 0.37 m, the tail thin from 0.3 m to 0.5 m (20 lines) and 40
  over it; each way the owner marked jagged has a line over 0.95 m, and
  the natural-hill fences the review named sit at 0.18 to 0.44 m. A third
  number, how far the top's height over the smoothed ground varies (bar
  0.8 m), was dropped: over the bend bar it adds three lines, two retaining
  walls just over its bar (0.81 and 0.82 m) and a stretch of a way the
  bend already catches; its other finds were lines over water. Each line
  over a bar is printed with its numbers, where and a cause:
  `smeared_face` (the ground steps across the line by 1 m or more net of a
  uniform cross slope, `step_m`: a vertical face the 1 m survey smears,
  the even top following it), else `bumps` (the even top breaking to
  follow bumps and dips along the line). A line with no drawn ground under
  part of it is listed as not measured, never passed; a build with no
  barrier line is refused (nothing measured); float is read 0.5 m in from
  a line's ends (an end on a cut edge reads the ground beyond it); drawn
  lines under 1 m are counted, not judged. Boxes are read by the tests'
  reader of the format (tests/reader.mjs readTreeTile), which tells them
  apart by lib boxesOfTriangles, the one reader of boxes: a box is its two
  long sides that its ends join (the writer welds vertices on position and
  normal, so faces of two boxes in one plane can share them; a triangle on
  no box refuses the tile); lines join where two ends meet within 2 cm.

Checked by the build's `sideMismatches` and `tests/built-place-check.mjs`
(same-level sides that differ). A two-cell synthetic place in
`tests/slice.test.mjs` checks, at both levels (`tests/slice-checks.mjs`),
pairs of quarters sharing a stretch of side, each quarter's coverage and
conformity, and borders where skirts stand.

**Level 2 shares these borders too** (Far levels on plus codes, below): a
cell's sides are quarter sides, so level 2 is meshed on the same points.
Step 1's square far tiles and their quarter mask are gone.

Measured on the first test place (2026-11-12, an M1 Pro shared with other
builds, so times are loose): 39 cells, 156 quarters. Level 0: 780 k
triangles, 399 k vertices, 14.3 MB raw, 4.7 MB brotli. Level 1: 131 k
triangles, 74 k vertices, 2.5 MB, 0.9 MB brotli. The borders hold 15.4 k
vertices (the same at both levels); simplified by level 1's own
tolerance instead they would keep 5.3 k, so level 1 carries 10.1 k extra
vertices for its shared borders (14 % of its vertices, 65 a quarter).
Build 4.7 to 9 min (other builds running), peak resident 0.85 to 0.96 GB.

**Known limits**: 1 mm edges (insertion splits next to partition
vertices) and slivers (the sea's fans and the roads' long cross edges);
the survey's grid shows as square patches of insertion on rough ground; a
quarter's normals are one-sided at its edges; the partition is one square
over the whole data (memory grows with the data, 0.96 GB for the island).
Found by a review of the one build program (2026-11-23):

- Shore failures (the refusal near the water on a quarter line, a fold)
  need the survey below the water level along the outline.
- An outline exactly through a quarter's corner, with the survey a few
  millimetres below the water there, fails the whole-ground check; it is
  not refused (the same before the near-water rule).
- No data outside the outline in a built cell with a water level is drawn
  as sea and only counted per cell (`todo.json` `no_data_outside_outline`,
  no positions): unknown ground drawn as sea. Scheduled to change under
  the owner's visible-errors rule.
- Missing survey data is handled two ways: the quarters (levels 0 and 1)
  keep it missing and refuse; the level 2 to 4 groups put in the water
  level. Only the survey-gaps check before meshing
  (`pipeline/lib/survey-gaps.mjs`) keeps the second off the land.
- Level 0 and 1 meshes depend on survey data outside the survey-gaps
  margin; the difference that data makes stays within the levels'
  tolerances.
- Tiles store some vertices no triangle uses.

## Far levels on plus codes

Historical design. The [halving grid](TILES3D_FORMAT.md#the-grid) supersedes
the tile addresses, coverage and block indexes in this section.

The design note of 2026-11-12, migration steps 1 to 3: every level on the
plus-code lattice, coverage per area, block indexes, cells marked full,
context or none (`pipeline/build-slice.mjs`, CHUNK_FORMAT.md, Tiles,
coverage and block indexes; `game/scripts/world_loader.gd`).

| Level | Tile | Vertical / outline tolerance | Source | Borders | Skirt | Ring start |
|---|---|---|---|---|---|---|
| 0 | quarter | 0.03 m / 0 | near tier's layers, one exact partition | shared, exact | – | 0 |
| 1 | quarter | 0.15 / 0.5 | the same partition | the same points | 0.55 m (no longer needed) | 160 m |
| 2 | cell | 0.4 / 1.5 | the same partition | the same points | – | 450 m |
| 3 | x2 (2 × 2 cells) | 0.8 / 4 | step 1's generalised layers, own partition | own, shared within the level | 1.2 m | 900 m |
| 4 | x4 (4 × 4 cells) | 1.6 / 8 | step 1's generalised layers, own partition | own, shared within the level | 2.4 m | 1.8 km |

- **Levels 0, 1 and 2: one partition, one set of borders.** Each cell is
  meshed from the partition the quarters are cut from (`buildQuarters`
  groups): its four quarters' owners of one key are one owner, so the
  quarter lines inside the cell are no boundary, and its border keeps
  exactly the shared border's points, as the quarters do. Inside, the
  mesher simplifies with level 2's tolerances, the roads' edges not
  simplified across (as level 1).
- **Levels 3 and 4: generalised, own partitions.** Each takes step 1's
  generalisation of the source (`levelLayers`: areas under `min_area_m2`
  dropped, areas opened, narrow ways dropped, centrelines simplified) and
  its own sea (`levelSea`), and partitions every cell of its blocks once.
  Each block is a group of cells; its borders are decided once for the
  level (`sharedBorders` at the level's vertical tolerance), so
  neighbouring blocks of a level share their vertices. Where they meet a
  finer level they hang skirts of tol(k − 1) + tol(k).
- **Cell kinds.** `full` cells are in every level (a place's sea cells,
  PLACE.md `sea_area`, among them: the water at the water level only);
  `context` cells only in
  level 4, as each x4 block's context part (`c4`): meshed with the full
  cells of the block in one mesh, their owners apart, so the line between
  full and context cells is a boundary both parts share; the context part
  hangs its skirt from every open edge of its ground (none from its water:
  Where levels meet: skirts). A block's cells without data, and
  at level 3 its context cells, are meshed with it as `pad` and dropped.
  The demotion stand-in: `--context-beyond=N [--context-centre=<code>]`
  makes every cell farther than N cells (either axis) from the centre
  (default the start cell) context.
- **Buildings**: one per near record, owned by the quarter holding its
  centroid (a context cell's by that cell) and drawn by the one tile over
  it that is drawn, at its level: levels 2, 3 and 4 simplify footprints by
  1, 2 and 4 m and drop those under 0, 50 and 100 m², never merged.

### Loading (game/scripts/world_loader.gd)

- **A tree, one tile drawn per place.** x4 > x2 > cell > quarter at level
  1 > the same quarter at level 0. An x4 block is wanted within the draw
  distance. A tile refines (wants its children) when the viewer comes
  within its level's ring start × the ring scale, and stops beyond that
  plus the finer level's hysteresis (60, 60, 110, 220 m). The viewer is the
  focus, where it will be in 2 s at its velocity, a car being driven or
  moving, and any destination about to be moved to.
- **Children swap in together**: a refining tile stays drawn until every
  child is built, then the children show in the same frame; it stays
  loaded, hidden, for an instant way back. A tile no tile wants is freed.
- **Coverage first**: the region file, then the 5 × 5 areas around the
  viewer, then a block's index when it first refines. A promised file that
  does not come after two retries is a failed tile, a red box over its
  rectangle and a line in the debug text, never empty ground.
- **Builds in steps** (parse; mesh with skirts; collision at level 0;
  buildings and barriers) under a 4 ms budget a frame, at least one step;
  a tile counts as built after its last step. Fetches and builds go
  nearest first to where the viewer will be in 2 s, coarse levels a little
  earlier (they are few and cover much).
- **Walls**: along each side of a full cell with no full cell beyond:
  towards a context cell on a layer both the player and the cars collide
  with, elsewhere for the cars only (as before). A reset (a fall into the
  sea) waits until the ground at the destination is built, loading there
  first.
- **Haze**: depth fog in the sky's horizon colour, building from the camera
  (smoothstep from 0 to the draw distance) and full at the draw distance,
  so the view closes where loading stops; the open sea plane beyond the
  data stays, and the sky's ground below the horizon takes the haze's
  colour. A haze clear to half the draw distance met the sky in a hard
  line seen from the air (from 150 m the sea from 5 to 10 km is about 10
  pixels high), and the sky's default ground showed as a dark band
  (2026-11-12).
- **Runtime distances**: draw distance (default 10 km) and ring scale
  (default 1): keys `[` `]` and `-` `=`, a column of buttons at the right edge,
  `?draw=<m>&rings=<scale>` (natively `--draw=` `--rings=`).

### Decisions made while building

1. **Level 2 keeps the near tier's source**, not step 1's generalised one:
   generalised roads and areas cross a cell side at other points than the
   exact partition's, so the shared border could not be kept. Narrow paths
   and small areas therefore stay at level 2 (simplified inside the cell).
2. **Level 4's settings** beyond the note's tolerance (1.6 m) double level
   3's: outline 8 m, `min_area_m2` 8000, paths dropped, roads under 4 m
   dropped, buildings simplified by 4 m and dropped under 100 m² (the
   note's 400 m² was for block massing, not individual shells), no barriers.
3. **Context cells are meshed in level 3's partition too** (as `pad`, then
   dropped): the block mesher needs its ground to fill the block's
   rectangle. With real context data (no survey there) this would need a
   flat stand-in; with no survey under a pad cell the water level is used.
   A place without a water level (inland) leaves a pad cell beyond its
   raster with no height: its triangles' errors are NaN, the group's worst
   with them, and none of it is written. A boundary there (a street
   running on into the pad) has no worst vertex to put back when the mesh
   repairs a crossing, so its span's middle vertex is put back instead
   (far-mesh.mjs, refine; it stopped the build before, 2026-11-18).
4. **Skirts only from the coarser side** (levels 3, 4 and context parts),
   as step 1: a gap shows only where the coarser edge is the higher one.
   Level 1 keeps its 0.55 m skirt, harmless now that level 2 shares its
   border.
5. **The coverage file carries its area's quarter lattice lines** (41
   each way), so a client computes every tile's rectangle exactly without
   the projection; block indexes and tiles are named by content.
6. **`car_start` moves to `world.json`, `drive_legs` to `drive.json`**
   (fetched only by the drive test); the lattice leaves the index.
7. **The step-1 world pipeline** (`pipeline/build.mjs`, chunk grid, region
   indexes) is unchanged; only the slice stops reading it. (Retired
   2026-11-21: the slice build is the one build.)
8. **Fly-out test** checks every frame that each full quarter's middle and
   each context cell's middle within the draw distance is drawn by exactly
   one tile (a hole or a doubled tile otherwise; buildings follow their
   tile), and the windowed run saves frames; the note's magenta-pixel check
   is not done (the open sea plane covers everything below the horizon).
9. **A failed tile is drawn as a translucent red box** 30 m high over its
   rectangle, its parent left drawn where it was.

### Measured on the first test place (2026-11-12, M1 Pro)

Build (`island`, 39 full cells): 165 s, peak resident 0.88 GB (levels 0–2
116 s, level 3 17 s, level 4 27 s). With `--context-beyond=2` (14 full, 25
context): 78 s.

| Level | Tiles | Triangles | Raw | Brotli | Worst error (tolerances) |
|---|---|---|---|---|---|
| 0 | 156 quarters | 780 k | 14.3 MB | 4.7 MB | 1.45 |
| 1 | 156 quarters | 131 k | 2.5 MB | 0.88 MB | 1.0 |
| 2 | 39 cells | 51.9 k | 1.0 MB | 0.37 MB | 1.0 |
| 3 | 14 x2 | 11.9 k | 0.24 MB | 0.09 MB | 1.20 |
| 4 | 6 x4 | 6.1 k | 0.12 MB | 0.05 MB | 1.30 |

**Exact borders at level 2** cost 6,990 border vertices where simplifying
each side by level 2's own tolerance would keep 1,736: 5.3 k extra
vertices, 18 % of level 2's 29.5 k.

**A coarse tile is compared only with finer tiles it is drawn beside**
(`slice-checks.mjs skirtedBorders`): not with its own cells and quarters,
which the loader never draws beside it (one tile per place; a block's
children replace it together). Until 2026-11-13 the check compared them
too, along the lines between a block's own cells, where the block's
triangles run on across the line and its few vertices that happen to lie
on it say nothing of its height there. On the flat first test place that read
within the skirt; on a trial place's cliff an x2 tile and its own cell
read 15.6 m apart: a fault of the check, not of the ground. With it put
right, the two-island trial build reads level 3 with finer at most 0.80 m (skirt 1.2 m) and level 4
with finer 1.56 m (2.4 m). A context part (c4) is the exception: its
cells stay at level 4 while its own block's full cells are drawn at any
level, so it is compared with every finer tile, its own block's included,
along the line between its context and full cells (that comparison was
dropped with the others on 2026-11-13 and restored the same day).

**Loading** (the car start, draw distance 10 km, rings × 1): 123 files,
2.97 MB at the start (the old single index: 176 files, 2.21 MB, its
`index.json` alone 323 KB); the six block indexes are 35 KB each. Web
(headless Chromium, Compatibility, `?measure`): all built 1.56 s after the
start (old 2.05 s); 148 k primitives, WebAssembly 107 MB, JavaScript heap
88 MB, video 67 MB, the same as the old build within 1 %.

| Setting (web, at the start) | Files | MB | Tiles drawn L0–L4 | Primitives |
|---|---|---|---|---|
| draw 10 km, rings × 1 | 123 | 2.84 | 11, 41, 18, 3, 0 | 148 k |
| draw 1 km, rings × 1 | 116 | 2.72 | 11, 41, 18, 0, 0 | 148 k |
| draw 10 km, rings × 0.5 | 70 | 1.58 | 5, 19, 11, 5, 2 | 133 k |
| draw 10 km, rings × 2 | 207 | 5.34 | 27, 85, 11, 0, 0 | 201 k |

The island is about 2 km across: from the start every x4 block is within
a kilometre, so the draw distance changes little here; the ring scale is
what moves the cost. **Drive** (`?drive=150`, 42 legs round the island,
web): worst frame 45.7 ms, 1 frame over 33 ms (old code, same run: 104.6
ms, 4 frames); 1,167 files, 58.9 MB over the lap (old 1,077, 43.7 MB: the
cells' level-2 tiles now load as ancestors and the look-ahead loads a
little more); WebAssembly 128 MB, heap 23 MB, video 73 MB. Native (Forward+,
windowed): worst frame 25.0 ms (old 33.3 ms); the longest build step 14.6 ms
(a level-0 quarter's mesh), the most build work in one frame 16.3 ms (old
27.8 ms). **Fly-out** (native, windowed, 150 m up, 40 m/s loop and 35 m/s
across): 0 frames with a hole or a doubled tile in 14,980; worst frame
15.5 ms; 161 k triangles, video 184 MB.

**Margin at speed**: at 40 m/s a car crosses level 0's 160 m ring in 4 s;
the drive test's waits for a whole level-0 ring from nothing were at most
0.45 s on the web (median 0.16 s), so the ring is in about nine times
faster than the car reaches its edge; level 1's 450 m ring gives 11 s.

## Step 2 notes

Historical notes. Use the [current tile grid](TILES3D_FORMAT.md#the-grid) for addressing.

Step 2 moves the tiles to plus codes and adds full-detail meshes. The
review of step 1 found which parts of `far-mesh.mjs` assume a square tile
whose sides lie on the metric survey grid, and which do not:

- **Tied to square tiles on the survey grid**: the side and border cells
  (`sidesOf`, `borderCells`: a side is `X` or `Y` equal to 0 or `W`);
  `sideJunctions` (deleted with the chunk build's far levels, 2026-11-21), which names a junction by one coordinate along an
  axis-aligned side; seam splitting one survey step at a time
  (`splitSeams`), which relies on every survey vertex on a side lying on
  it, so that both tiles split it alike; the error search treating the
  tile's square as its seams (`worstPoint`, and the halving towards a seam
  vertex); and four-sided skirts. A plus-code tile is not square in metres
  and its sides do not run along survey grid lines, so these change.
- **Reusable as they are**: cutting the constraint graph into chains at
  junctions (`chainsOf`), Douglas–Peucker with both tolerances
  (`simplify`), crossing repair (`repair`), the constrained triangulation
  with owners flooded from the chains' sides, and greedy insertion with
  breaks against the survey's own piecewise-linear surface.
- **Hand over polylines**: the mesher rebuilds the owner boundaries from
  the partition's per-cell triangles (`forEdges`, `edgeMap`,
  `constraintEdges`), visiting every cut cell's triangles again. Step 2
  should have the partition hand over each tile's boundary polylines,
  tagged with the owners on either side, instead.

### Severe bends in mapped barriers

After cutting openings and replacements, before cutting tiles, the build
checks each continuous top of mapped walls, retaining walls and fences.
A severe reversal rises or falls at least 1 m on **both** flanks within
4 m of each edge. The whole reversal must fit in 8 m so a long plateau
does not count. A second check catches a kink that keeps climbing. A
deviation of at least 1 m from the midpoint of a 2 m chord along the
plan is severe. Check at vertices and where either chord end passes a
vertex. Steady grades have zero deviation. The metre threshold reserves
removal for distortions comparable to a low wall's full height.

At the owner's request (2026-12-13), one severe bend omits the entire
continuous stretch between openings, regardless of length. Local cuts
left detached, solid fragments. The same runs supply drawn boxes and
collision hulls. The source and ground stay intact. On 2026-12-14 the owner also asked
to remove visibly distorted barriers on inclines while keeping smooth
ones. For a smaller distortion, require a peak and dip (each at least
0.5 m on both sides) centred within 4 m of one another along the line.
One centre must lie on a steep climb or bank as defined under Barrier
inclines. This catches a repeated local zigzag while keeping an isolated
dip, a steady grade or a distant bank. The build reads the ground field
before tile cuts. The audit independently reads the finished meshes.

A steep stretch that stays drawn is listed in `flagged_barriers` in
`todo.json` for environment artist review. Climb and bank records give
the distances along the stretch. A `steep_zigzag` omission includes both
turn profiles and the incline readings.

In a [connected wall fit](MAPPED_WALLS.md) the original trim records for
replaced ways move to `walls.json`. A remaining omission on a fitted way
carries the source key, barrier class, review role, plan `line` in metres,
`length_m` and reason (`no_deck_support` or `crossing_clearance`).

Each ordinary trim omission in `todo.json` under `omitted_barriers` names the source key,
barrier class, strongest reason, severity in metres, three points on
the trigger and the entire original top (`whole_stretch`) as points
[east, north, top] for environment artist review.

The start node of a closed way is not an opening. When clipping leaves
two ends at that node, they form one stretch. On an uncut loop a climb
or bank can cross the start. Its distance starts near the end of the loop
and its length continues past the start. The retaining wall item points
to the omission list when any of its ways lost a stretch.
