# 3D Tiles format, version 13: the world tree and its tiles

The build (`pipeline/build-slice.mjs`) writes the world as one OGC 3D Tiles
1.1 tileset: a `tileset.json`, subtree files and one GLB (glTF 2.0 binary)
per tile with content, on the halving grid (WorldCRS84Quad). It is the only tile format:
the [player](../player/README.md) reads it (`player/src/tile.rs`,
`player/src/release.rs`), the build's own checks and tests read it
(`pipeline/lib/glb-read.mjs`), and a general 3D Tiles viewer can
open it. This document is the contract between the writer
(`pipeline/lib/tiles3d-write.mjs`) and every reader: everything a reader must
handle is here, and nothing else occurs in the files.

**Changes from version 12.** An inferred building can place one shared
Blender kit. Its tile supplies the dimensions, architecture, tenant and
ornament. A player that treated the file as a finished model would draw
every part at the same location. This version refuses version 12.

**Changes from version 11** (2026-12-27, so that phones can load every
landmark up close). The GLBs of [structures](STRUCTURE_MODELS.md) and
landmarks are packed without loss, with the `EXT_meshopt_compression` the
tiles use. The tiles, the object library's form and the trees are as in
version 11. This player refuses version 11.

**Changes from version 10.** Object library version 3 adds reviewed
[structures](STRUCTURE_MODELS.md). A placement selects the variant once, with
model index zero. Its GLB changes with viewing distance. The release
asset index now lists both trees and structures in `models`, keyed by
path from the assets root. Version 10 worlds are refused.

**Changes from version 9** (2026-12-26). The existing fence node now includes
screens, barbed wire and banner sheets. Every painted street tile also names
a [detail map](../tools/street-study/README.md). Version 9 worlds are refused.

**Changes from version 8** (2026-12-26). Mapped chain-link spans have a
distinct material in the existing fence node. Version 8 worlds are refused.

**Changes from version 7** (2026-12-22). The world tree can mark a built
address as open water. Version 7 worlds are refused. The GLB contract is
unchanged. A general 3D Tiles viewer can traverse the tree but sees no
geometry at these addresses unless it implements the Worldkit water rule.

**Changes from version 6** (2026-12-20, so that a tree is drawn at its
size): each street object's entry holds `scale`, its model's uniform size
(Street objects, below). A version 6 world is refused.

**Changes from version 5** (2026-12-20, so that the game draws the street
objects, the trees among them): a T0 or T1 GLB may carry
`asset.extras.objects`, the street objects standing in it (Street objects,
below), and the world tree holds `library.json`, their models. A tile
without objects is written as in version 5; a version 5 world is refused.
They are extras the game reads, not glTF instances
(`EXT_mesh_gpu_instancing`): a tree's model is a file of the game's, not of
the world, so a general viewer does not show them.

**Changes from version 4** (owner, 2026-12-06, so that a decorated
building's far form can be its stacked boxes in the look's colours): a
building box may carry its own colour, drawn in the vertex-coloured `piece`
material with `COLOR_0` (and its own roughness and metallic) in the
`buildings` node; a box without one is drawn as before, in `building`
without `COLOR_0`. `COLOR_0` now goes with the `piece` material, not with
the node kind (Primitives; Materials). Nothing else changed: a world of
plain boxes writes the same GLBs as version 4, only its `format_version`
differs, and a version 4 world is refused.

**Changes from version 3** (owner, 2026-12-05, in place of the
transverse-Mercator plan): a tile's width W and height H in metres are the
WGS84 ellipsoid's at its middle latitude (Positions), not a sphere's, so
every tile's positions move and a version 3 world is refused. Nothing else
changed.

**Changes from version 2** (the converter's, PHP-218, owner 2026-12-02 and,
after PHP-223, 2026-12-03 "Switch, 16-bit + skirts"): the build writes the
tiles itself; tiles lie on the halving grid; one world tree of implicit tiling instead of a tileset per
place; positions are 16-bit quantized (`KHR_mesh_quantization`) over the
tile's own rectangle horizontally and the mesh's own height range
vertically, with no place origin and no `grid` or `exact` variants; each
GLB carries its own Earth-centred placement; skirts hang under every edge
on a tile's sides at every level; the finest level is the sixteenth (T0)
under the quarter (T1); geometric errors halve per level; materials carry
roughness and metallic. NOT YET BUILT in this version: mapped objects as
`EXT_mesh_gpu_instancing`, context cells, sea cells (the island).

## The grid

At level L the world is 2^L rows of tiles, each 180°/2^L high. From 60.47°
S to 60.47° N a row has 2^(L+1) tiles, each as wide in degrees as it is
high: OGC's WorldCRS84Quad. A tile is (L, x, y): x from 0 at 180° W
eastward in its own row, y from 0 at 90° S northward (3D Tiles' implicit
order; OGC's TileMatrix counts rows from the north). Its id is `L/x/y`.

**Where tiles widen.** The meridians draw together toward the poles, so
from level 7 down the tiles there are wider in degrees and a row has fewer
(D27):

| Latitude, north or south | Rows of level 7 from the equator | Tiles in a row | A T0 tile, at the ends of the band |
|---|---|---|---|
| to 60.46875° | 0 to 42 | 2^(L+1) | 76 x 76 to 38 x 76 m |
| to 75.9375° | 43 to 53 | 2^L | 75 x 77 to 37 x 77 m |
| to 82.96875° | 54 to 58 | 2^(L−1) | 74 x 77 to 38 x 77 m |
| on | 59 to 63 | 2^(L−2) | 75 x 77 m, narrowing to nothing at the pole |

The lines between are lines of level 7, so of every finer level, and a
wide tile's sides are lines of the narrow ones: on such a line one wide tile
has two narrow ones beside it. Levels 0 to 6 do not widen. `pipeline/lib/quad-grid.mjs`, `player/src/geo.rs` and
`tools/street-study/grid.py` implement this rule and are held to one table,
`tests/fixtures/grid-cases.json`. The builder stops at 84° (`BAND_ROWS`):
its local plan does not hold nearer a pole.

| Tile level | L | About, at 38° N |
|---|---|---|
| T4 | 14 | 965 x 1,219 m |
| T3 | 15 | 482 x 610 m |
| T2 (the cell) | 16 | 241 x 305 m |
| T1 (the quarter) | 17 | 121 x 152 m |
| T0 (the sixteenth) | 18 | 60 x 76 m |

**No shared step.** Points are not stored as whole steps of a world step
(PHP-223, owner 2026-12-03; docs/TILES3D_DECISIONS.md D22). Each mesh is quantized over its own tile's rectangle
(Positions), so two tiles of one level hold the same horizontal position
for a point on their shared side, and heights may differ between them by
under half of either tile's height step (at most 0.36 mm at T0, measured in
PHP-223); the skirts under every tile edge hide that.

## What is cut at a tile's sides: surfaces, not objects

**The one rule** (owner, 2026-12-03; docs/TILES3D_DECISIONS.md D26): *cut
surfaces, keep objects.* Anything continuous across tiles (the ground, the
roads on it, the water, bridge decks) is cut at the tile's sides, each tile
holding its own piece. A separate object (a building, a street object) is
kept whole in one tile, overhanging its sides where it does (Positions: a
record's mesh grows n).

**Shared sides are identical** (owner, 2026-12-03; D25; as Cesium's
quantized-mesh terrain): a cut surface's point on a tile's side lies exactly
on it; two tiles of one level put the same points on the side they share (no
point on it that only one of them has, so no T-junction); the skirts under
every tile edge hide what is left between levels. The build makes it so:
each side's points are decided once for both tiles at every level
(`pipeline/lib/slice.mjs` sharedBorders), and a ground or water point
nearer a side than the writer's keep-off, not on it, is moved to it
(`pipeline/lib/tile-sides.mjs` offSides), so the writer never stores it on
the side in one tile only. One definition of a side (2026-12-05): the
writer quantizes from the tile's true lines (Positions); a point is on a
side only where its whole millimetre is the build's rectangle's line (the
true line rounded to the millimetre), as the build's 64-bit stage holds it,
compared exactly; the keep-off is the writer's own answer, per side, the
fewest whole millimetres it stores off the side
(`pipeline/lib/tiles3d-write.mjs` keepOffMm), which the mesher's edge band
and offSides both take. The build refuses a world tree
whose neighbours still differ on a side, naming both tiles and the side
(refuseDifferingSides); a reader may rely on it. **The side two tiles share
is where the cells on both sides are built** (D25, 2026-12-04): a T3 or T4
tile holds ground and water only over its built cells and its squares of bare
land (Subtrees: a cell counts as built here where it or a square over it is
available), so along a T3 side (two cells)
or T4 side (four) the points are identical on each stretch where the cell on
each side is built, a stretch's ends included (a point within one 16-bit
step of a cell line lies on both stretches beside it). Beside a cell not
built, a tile's side is the edge of the built world: its skirt hangs there
and nothing is known of that cell at any distance, as beside a T0 to T2 tile with
no neighbour. A point on a side over its own tile's cells not built is
refused. **Where tiles widen** a wide tile's north or south side is
two narrow tiles' sides: each stretch holds the same points in both, the
narrow tiles' shared corner among them. A place on the two sides is stored
in 16-bit steps of different tiles, so the two may differ by one step of the
wide tile along the side; the skirts hide it.

## Files

```
<world>/
  tileset.json
  w/s/<L>/<x>/<y>.subtree   the west root's subtrees, at L 0, 7 and 14
  w/t/<L>/<x>/<y>.glb       the west root's tiles, at L 14 to 18
  e/s/…, e/t/…              the east root's, the same way
  7/<x>/<y>/s/<l>/…         a widened root's subtrees, at its levels 0 and 7
  7/<x>/<y>/t/<l>/…         its tiles, at its levels 7 to 11
  library.json              the street objects' models (docs/CHUNK_FORMAT.md, Street objects)
  build.json …              the build's own records (never read by the game)
```

Each root has its own templates (`w/…` west, `e/…` east, and the root's
own id in a widened band, tileset.json): template
variables are a root's implicit coordinates (3D Tiles), and every root's
implicit coordinates are the same numbers, so one template for all would
give several tiles one file name. A reader takes each root's URIs from
tileset.json as they are; files are never named by the grid's x.

## tileset.json

```json
{ "asset": { "version": "1.1", "generator": "worldkit pipeline" },
  "schema": { "id": "worldkit_world", "classes": { "world": { … } } },
  "metadata": { "class": "world", "properties": { … } },
  "geometricError": 52428.8,
  "root": { "boundingVolume": { "region": [-π, -π/2, π, π/2, -4096, 12288] },
            "geometricError": 52428.8, "refine": "REPLACE",
            "children": [ <west root>, <east root> ] } }
```

- The explicit root has no content. Its two children are the grid's two
  level-0 tiles, in that order: west `region` `[-π, -π/2, 0, π/2, -4096,
  12288]`, east `[0, -π/2, π, π/2, -4096, 12288]`, each `geometricError`
  26214.4, `refine` `REPLACE`, and

  ```json
  "content": { "uri": "w/t/{level}/{x}/{y}.glb" },
  "implicitTiling": { "subdivisionScheme": "QUADTREE", "subtreeLevels": 7,
                      "availableLevels": 19, "subtrees": { "uri": "w/s/{level}/{x}/{y}.subtree" } }
  ```

  (the east root's with `e/` for `w/`).

  Implicit level L of a root is grid level L, and its (x, y) are the grid's
  less the root's: the east root's tile x is the grid's x − 2^L. **A reader
  takes the grid's x as the implicit x plus 2^L for the east root.** The
  templates name files by the implicit (level, x, y), which for the east
  root is the grid's x − 2^L.
- **Where tiles widen**, a level-7 tile is no quarter of a level-6 tile, so
  each one with a built tile in it is a root of its own: a further child of
  the explicit root, after the two hemispheres, by row and then column. Its
  `region` is the tile's, its `geometricError` 204.8 (the grid's at level 7),
  its templates begin with its id (`7/<x>/<y>/t/{level}/{x}/{y}.glb`), its
  `subtreeLevels` are 7 and its `availableLevels` 12. Its implicit level l is
  grid level l + 7, and its (x, y) are the grid's less its corner's. The
  hemispheres' trees hold nothing there. A world with no tile past 60.47° has
  the two hemispheres alone.
- That is the one world tree: no roots but these, none for a region (the
  owner's "one world implicit tree with no regional roots": WorldCRS84Quad
  has two level-0 tiles by definition, and a single 3D Tiles quadtree root
  splits its region in four, so it cannot be them; agreed with the lead,
  2026-12-02).
- **geometricError** halves per level (3D Tiles' implicit rule): 26214.4 m
  at L0, so 1.6 m at T4, 0.8, 0.4, 0.2 and 0.1 m at T0. In metres: there is
  no transform anywhere in the tileset. The player's selection error of a
  tile at grid level L is the root's geometricError / 2^L.
- No other top-level field occurs (no `extensions`, `extensionsUsed`,
  `properties`, `groups`, `statistics`).

### Subtrees

Binary subtree files of 3D Tiles 1.1 ("subt", version 1, 24-byte header,
JSON, binary body, both padded to 8 bytes), one per available subtree root:
at L0 (the two hemispheres), at L7 and at L14 (one per built T4 tile, covering T4
to T0 and two empty levels below). Each has `tileAvailability`,
`contentAvailability` (one) and `childSubtreeAvailability`, each a
`constant` (0 or 1) or a `bitstream` (one buffer, buffer views on multiples
of 8 bytes) with `availableCount`. Bits are in Morton order per level, levels
one after another from the subtree's root, bit i in byte i/8 at bit i mod 8.

- Levels 0 to 13 are available where a built tile lies below, without
  content. In a world [seen from space](BARE_LAND.md#seen-from-space) they have
  content, and lie also where nothing finer does: levels 0 to 3 cover the Earth.
- Levels 14 to 18 use the two existing availability bits at each address.

| Tile | Content | Meaning |
| --- | --- | --- |
| 0 | 0 | Unbuilt. Keep the unknown ground. |
| 1 | 1 | Built. Read the GLB at the template URI. A failed read is an error. |
| 1 | 0 | From level 14 on, built open water. Generate it locally, with no file request. At levels 0 to 13, nothing of its own: see what is below. |
| 0 | 1 | Invalid. |

Every available tile has an available parent except at the roots. A cell is
full when its T2 tile is available with finer tiles under it. It then has all
four T1 and sixteen T0 descendants available. Selection, edge walls and refinement use tile
availability. Each address has its own content bit. A water parent says
nothing about the content of its children.

**A T4, T3 or T2 tile may stand alone:** available, with none of its four
children. It is then all there is of its place, land or open water, and covers
its whole rectangle ([bare land](BARE_LAND.md)). A reader keeps it at any
distance, as there is nothing to refine it to. Its file says so
(`asset.extras.alone`), and a reader makes what it draws solid: it has no
collider nodes. Where a T4 tile has some cells built, each of its other squares
may be such a tile, a T3 or a T2; the T4 and T3 tiles over them then draw that
ground too. A square without a tile is unbuilt ground.

An open-water address requires its whole footprint: every square of it, down to
cells, is built or a tile that stands alone. It also requires a
finite `water_level_m` and a positive `level_skirt_m[T]`. The builder checks
the original triangles, skirts, collision and shared sides before omitting
a file. Only a complete flat rectangle of two `sea:outside` triangles at
the water level qualifies, with no openings, other geometry, masks,
lights or objects. Both diagonals qualify. No cell label grants eligibility.

Generate the water material over the four corners at the world's height
rounded as in the baker (`floor(m * 10000 + 0.5) / 10000`). Split southwest
to northeast. Add the same double-sided skirts on all four edges as the
baker, using the level's depth. Decode the corners through the same 16-bit
placement as the GLB, including the vertical range from skirt bottom to
surface. At T0 only, the two surface triangles collide on the water body
and layer. Keep the skirt bottom as the tile's lowest point.

### World metadata (class `world`)

| Property | Type | Meaning |
|---|---|---|
| `format_version` | UINT16 | 13. Refuse another. |
| `water_level_m` | FLOAT64 | Optional: the water's height. Absent: no water is drawn (the place says `"none"`, PLACE.md). Present, it must be a number. |
| `level_vertical_tolerance_m` | FLOAT64[5] | T0 to T4: how far a tile's land may lie off the survey (the build's meshing tolerance; not the selection's error). |
| `level_skirt_m` | FLOAT64[5] | T0 to T4: the skirts' depth baked in the tiles. |
| `draw_hysteresis_m` | FLOAT64 | The draw distance's hysteresis. |
| `starts_name` | STRING[] | Starts, at least one, the first the default: a name each (the cell id it is in). A car start on a road: one the build picks, or one per cell given (`build-slice.mjs --start=<cell>,...`). A world with none is refused; the build of one block may have none until it is joined. |
| `starts_lat`, `starts_lon` | FLOAT64[] | Each start's latitude and longitude, degrees. |
| `starts_height_m` | FLOAT64[] | Its height (the ground under it). |
| `starts_heading_deg` | FLOAT64[] | Its heading, degrees clockwise from north. |

## A tile's GLB

One glTF 2.0 binary: a 12-byte header, a JSON chunk, one BIN chunk. Buffers,
views and compression as version 2 (unchanged below): buffer 0 the BIN chunk;
always a buffer 1 `{ byteLength, extensions: { EXT_meshopt_compression: {
fallback: true } } }`, its byteLength at least 4 (a tile with no mesh
compresses nothing, and a 0-byte buffer is a glTF validator error); every
view on a multiple of 8 bytes; codecs `0xA0` (attributes), `0xE1`
(triangles), `0xD1` (hull indices); the OCTAHEDRAL filter on NORMAL only.

- **extensionsRequired**: `EXT_meshopt_compression`,
  `KHR_mesh_quantization` (POSITION is uint16, NORMAL int8).
- **extensionsUsed**, sorted: `EXT_mesh_features`,
  `EXT_meshopt_compression`, `EXT_structural_metadata`,
  `KHR_mesh_quantization`, and `KHR_physics_rigid_bodies` in a T0 tile
  with a collider (every T0 tile with a mesh).
- **asset.extras**: `{ "tile": "L/x/y" }`, the tile's own address. The
  build's reader refuses a tile whose address is not the one it asked for.
  `"alone": true` beside it: there is no finer tile of this place, so it is
  the ground one stands on.

### Node tree and placement

`scenes[0].nodes` is `[0]`: node 0, named `placement`, with a `matrix` (16
numbers, column-major, float64 in the JSON) and as `children` the tile's
kind nodes. Below it only the mesh nodes have a transform (their
quantization, Positions).

**The placement** maps the tile's frame to the Earth. The tile's frame is
metres: x east, y up, z south, from the tile's north-west corner at height
0. For a viewer, after 3D Tiles' usual turn of glTF's y-up to z-up, a point
(x, y, z) of the tile's frame lands on the WGS84 ellipsoid's Earth-centred,
Earth-fixed frame at

```
P = C + x·E + y·U − z·N
```

with C the Earth-centred point of the tile's north-west corner at height 0
(WGS84), E, N, U the east, north and up unit vectors there. (So `matrix` =
Y_UP⁻¹ · [E | U | −N | C], Y_UP the turn 3D Tiles applies.) It is flat
across the tile, and the tile's rectangle in it is the rectangle of the
tile's width W at its middle latitude by its height H (below): a viewer sees
a T4 tile's far (south-east) corner about 0.2 m off its true WGS84 point
(measured, 2026-12-05: 0.234 m at the equator, 0.211 m at 37.8° N, 0.186 m
at 60° N; the projection-ellipsoid record's probe; from curvature and the
narrowing toward the pole, which the flat rectangle leaves out). **The player does not use it**:
it places the tile's frame on the ellipsoid from the tile's address, decodes
positions with the mesh nodes' quantization (Positions) and sets each vertex
where its longitude, latitude and height are, to within a centimetre
(`player/src/geo.rs` Bend). A file's fractions of W and H are fractions of
its sides in degrees. What it leaves out is worth metres on a T4 tile near
84°, where two narrow tiles and a wide one would not meet. A general viewer
sees that gap.

**Kind nodes** under `placement`, those the tile has, in this order:
`ground`, `water`, `buildings`, `barriers_fence`, `barriers_wall`,
`barriers_retaining_wall`, `barriers_hedge`, `barriers_guard_rail`,
`pieces`, `decks` (what each draws: version 2's table; buildings' undersides
at T0 and T1). A kind node has `name`, `children` and nothing else. Its
children are its **mesh nodes**, exactly one, named `<kind>_0`, with a
`mesh`, a `translation` and a `scale` (its quantization, Positions) and
nothing else; a mesh node may have convex collider nodes as children
(Collision). Hull nodes lie outside the scene, with a mesh and the same
`translation` and `scale` as their mesh node.

**Skirts are baked at every level** (owner, 2026-12-03): vertical quads,
both faces, under every ground and water edge that lies on the tile's
rectangle, the level's `level_skirt_m` deep, in their owner's primitive and
feature. They are drawn, never collided with (PHP-223: skirts in the
collision did not help).

### Positions

`POSITION` is VEC3 UNSIGNED_SHORT (5123), not normalized, stride 8, each
component a whole number q in [0, 65535]. **16 bits, never fewer**: the
writer refuses a quantization of fewer bits (PHP-223: 14 bits made the car
clearly worse). Each mesh node's `translation` (t) and `scale` (s) map q
to the tile's frame (x = t_x + s_x·q_x, likewise y and z), the standard
`KHR_mesh_quantization` decode:

- **Horizontally, the tile's rectangle**, not the mesh's bounding box: with
  W = N(φ_mid)·cos(φ_mid)·Δλ and H = M(φ_mid)·Δφ the tile's width and
  height in metres (N and M the WGS84 ellipsoid's prime-vertical and
  meridional radii of curvature, φ_mid the tile's middle latitude, Δλ = Δφ =
  π/2^L the tile's side in radians; `metresPerDegree` in
  pipeline/lib/projection.mjs, held to tests/fixtures/projection-cases.json,
  and `metres_per_degree` in player/src/geo.rs), s_x = (2n+1)·W/65535, t_x = −n·W, s_z =
  (2n+1)·H/65535, t_z = −n·H, for a whole n ≥ 0: the quantization covers the
  tile's rectangle grown by n whole tiles on every side. **Ground, water
  and decks have n = 0** (they are cut on the tile's sides; the writer
  refuses any of them outside its rectangle; decks since the owner's
  decision of 2026-12-03, docs/TILES3D_DECISIONS.md D24). A record's mesh
  (buildings, barriers, pieces) has the smallest n that holds it (records overhang: a
  building belongs whole to one tile). So q = 0 and 65535 of an n = 0 mesh
  are the tile's west and east sides (north and south for z), and two
  tiles of one level hold the same q along their shared side.
- **Vertically, the mesh's own height range**: t_y = the mesh's lowest
  point (with its skirts), s_y = (highest − lowest)/65535 (a flat mesh: s_y
  = 2^-16 m, so a reader never divides by 0).

`min` and `max` are given in q. **A reader decodes horizontally from the
tile's address**: the point's angle east of the tile's west side is
((2n+1)·q_x/65535 − n)·Δλ, south of its north side ((2n+1)·q_z/65535 −
n)·Δφ, n taken from s_x (s_x·65535/W, a whole odd number within 10^-9 of
it, else the tile is refused), and checks that t_x, s_z, t_z agree with that
n; it takes the height as t_y + s_y·q_y. So the horizontal decode is exact
from the address, the same on both sides of a shared side.

### Normals

`NORMAL` is VEC3 BYTE normalized (int8, octahedral-filtered), stride 4, in
the quantized space (glTF transforms normals by the mesh node's inverse
transpose): n_stored ∝ (s_x·n_east, s_y·n_up, s_z·n_south) of the true
normal n, then normalized. A viewer shades truly with the node's scale; a
reader in metres takes n ∝ (n_x / s_x, n_y / s_y, n_z / s_z), normalized.
The winding is the writer's before its corners are put on the 16-bit
steps, so a triangle thinner than a step can read back turned over or
with no area (a roof sliver: measured on a real build, 2026-12-04); its
`NORMAL` still names its front, and a reader telling faces apart reads that.

### Primitives, accessors, features, collision

As version 2 (`_FEATURE_ID_0`, `COLOR_0` on vertex-coloured materials
(see Materials), indices,
welding, winding counter-clockwise from the front, the feature table with
`key` and `material`, the T0 collision in `extras.collision` and
`KHR_physics_rigid_bodies`, convex hulls sharing their render primitive's
`POSITION`), with these changes:

- one primitive per **material**, a material being a name with its
  roughness and metallic;
- in `pieces`, a [building's triangles](BUILDINGS.md#in-the-build) carry
  its map ID in the feature table's `key`. Several buildings can share a primitive.
- a convex hull's points are render vertices, as stored (quantized as its
  mesh node).
- **ground and water collide without their skirts**: a T0 tile's ground and
  water mesh nodes name, in `extras.collision.mesh` and as the collider's
  geometry, a second mesh on a node outside the scene with the same
  `translation` and `scale`: one triangle primitive per drawn primitive,
  sharing its `POSITION` accessor, with the drawn primitive's triangles less
  the skirts'. (A reader builds the land and water collision from that mesh,
  never from the drawn one.)
- **what is collided with and not drawn** (a building with a
  [landmark](STRUCTURE_MODELS.md#landmarks) model): a T0 tile's `placement`
  holds, after its kind nodes, one collider node per closed solid, whose
  geometry and `extras.collision.mesh` name a mesh on a node outside the
  scene. `extras.collision.unseen` is true. The mesh is quantized over a
  rectangle grown by whole tiles where the building reaches past its own.

### Architectural lights

Only a T0 GLB may carry `asset.extras.lights`. When present this is a
nonempty array of the building lights (docs/BUILDINGS.md), without evidence
fields. Each entry has `rgb`, `energy`, `range_m`, optional `cone_deg` and
an `at` triple in tile coordinates [east fraction u, elevation in metres,
south fraction v]. The origin is the north-west corner. Fractions may
extend outside [0, 1] for an overhanging building. The same T0 owner as
the near solid carries all its fixtures once. No change to mesh accessors,
collision, material indices or tiles without lights.

### Street objects

A GLB may carry `asset.extras.objects`: when present, a nonempty
array of the street objects whose anchor is in the tile's quarter, at the
levels their kind shows (docs/CHUNK_FORMAT.md, Street objects): T0 and T1,
a [landmark](STRUCTURE_MODELS.md#landmarks) or full runtime facade at every level,
and the ground floor of a described building at T0. Each ordinary entry
has exactly `kind`, `variant` and `model` (whole numbers: the kind's index
in the kind table, the variant's index and, for a tree, its model's index
among the variant's in `library.json`; 0 for the harness's own models),
`flags` (whole: 1 heading guessed, 2 form guessed, 4 size guessed, 8
position guessed),
`heading` (65536ths of a turn clockwise from north, 0 to 65535), `scale`
(the model's uniform size, positive: 1 for the harness's own models, a
tree's from its trunk, docs/TREE_MODELS.md, Sizes) and `at`, the anchor in
tile coordinates as a light's [east fraction u, height in metres, south
fraction v], standing on the ground that level's mesh draws, or on the
sidewalk on it (docs/CHUNK_FORMAT.md, Street objects, Height). The reader
turns the model -heading about +Y, scales it by `scale` in metres (not by
the tile's frame) and places it at `at`; at level 0 it gives it the
library's collision shape at that scale. The writer refuses an entry with
other keys, a number not whole, a heading over 65535 or a
scale not positive, naming the tile and the entry.

Only the `facade` kind requires one more key, `facade`. The quarter
containing the building centre owns the entire building. A full-building
facade carries the same configuration at every level. When the kit fits
only the shop floor below a described building, T0 contains the facade and
the named upper pieces. The other levels retain the full painted boxes.
A landmark replacement removes both the facade and any named pieces.
The facade anchor is the midpoint of the longest
usable street edge at the building base. Local +X follows that edge
counterclockwise, +Y points up and -Z into the lot. The finest tile
collides with each extruded volume. Courtyards and passages stay open.

The library's `street-front` variant declares `config.family = "facade"`
and `config.layout = 8`. Rebuild the tiles and use the matching player.
Layout 8 requires the exposed wall heights in `sides` and adds shared
interiors, furniture and screened venue entrances to the kit. The player
fits a room behind several panes when the outline and grade permit one.
The same display keys serve shallower wells. No room or furniture
transforms are written into a tile.
Both close libraries must contain all the letters
and merchandise their tenants use. The builder and the updater check this
against the packed Blender parts. With the same layout, four filenames
and distance limits, the updater can refresh the kit for every instance
without rebuilding tiles.

- `key` is the mapped way or relation. A landmark update removes the
  whole object and its collision by this key.
- `volumes` holds up to 128 solids in this same frame, including
  setbacks and the parts above passages. `bottom` and `top` measure
  heights from the anchor in metres. The lower edge can extend below
  the sidewalk. The entire building has at most 2,048 vertices.
- Each volume's `outline` is an array of local [X, depth] pairs in metres. The first
  loop runs counterclockwise. Each index in `holes` starts a clockwise
  courtyard. Each loop closes implicitly. `roof` holds triples of vertex
  indices in counterclockwise order. The player fits two shared Blender
  half-triangles to each triangle.
- Building `floors` is an integer from 1 through 128. `style`
  is `victorian`, `edwardian`, `modern`, `commercial`, `deco`, `classical` or `timber`. A mapped
  `finish` selects `brick`, `plaster`, `chalk` (siding) or `slate`.
  Otherwise `auto` picks from the style. Building `seed` is an unsigned
  16-bit choice. A second unsigned 16-bit seed, `block`, groups the
  shop paint and awnings of neighboring buildings. `cuteness` runs
  independently from 0 to 1.
- Each volume lists `windows`, the outer edge indices eligible for
  upper-floor joinery, and `sides`, the other outer walls that rise at
  least a storey above what stands beside them. Each side has its `edge`
  and a `foot`, the height above the anchor from which it is free: the
  roof of its highest neighbour, or 0. A volume's `fronts` are ordered by outer
  `edge` index, a subset of these edges. Each contains `start`
  and `end` distances along that edge and a `grade` array of relative
  ground heights at evenly spaced samples over the **whole** edge,
  including both ends. `depth` is the available recess, 1.35 for a
  full display, 0.48 for a shallow one or 0.26 at a tight turn.
  All distances are in metres.
- A front's optional `gallery` is a pair of offsets in metres along the
  edge. The interval lies within the front, spans at least 2 m and follows
  the longest continuous stretch of an adjacent mapped first-floor walk.
  The rail is part of the building. It adds no traversable surface.
- Each front's `shops` are ordered from left to right as seen from the
  street. Each has a `tenant` and extends from the previous boundary to
  its own `end`. Any remaining span serves the front's `suites` through a
  shared entrance. If both lists are empty, `display` can point to a
  nearby shop in the same volume by its [front index, shop index] pair.
  Only the owner carries the tenant. A front with none of these is
  residential.
- Each suite has a `tenant` and a `level` in map storeys. Zero means a
  shared street entrance, negative values are below ground and null means
  an indoor location without a known level. The directory can list an
  occupant even when no upper window fits at the indicated level.
- Each tenant has its mapped `name` (or the empty string), an optional
  `secondary` label in another script, an independent unsigned 16-bit
  `seed`, a `family` for signs and finishes, and a `stock` list of shared
  displays, primary display first. Both labels retain the original spelling.
  NFC applies only during glyph lookup. See [businesses.mjs](../pipeline/lib/businesses.mjs).

The four files of `street-front` are component libraries. Each material
names its component, a colon, a paint and the original distance level.
A letter component encodes its typeface, Unicode scalar and advance in
thousandths of an em. The player shares mesh and material handles by
file and component. The indoor displays sit behind glass.

### Materials

One glTF material per (name, roughness, metallic) the tile uses, `name` the
material key (`terrain`, `area_*`, `road_vehicle`,
`road_pedestrian`, `water`, `skirt`, `building`, the barrier classes, `fence_chain_link`,
`fence_screened`, `fence_barbed`, `fence_banner`,
`piece`, `glass`, `glass_clear`, and `swatch_<id>` for each textured swatch:
pipeline/lib/swatch-library.mjs tileMaterials), `pbrMetallicRoughness` with
`baseColorFactor` (the linear form of the colour in `assets/materials.json`,
or the swatch's palette colour, alpha 1, white for materials with
vertex colours), `metallicFactor` and `roughnessFactor`: a piece's or deck's
group's own, or a coloured building box's own, where it sets one, else the
material's in `assets/materials.json` (a swatch's: the palette's). A reader
maps the name to its own material and takes roughness and metallic from
the factors.

**Fence sheets**. A mapped `barrier=fence` uses the following materials
inside `barriers_fence`. Untyped and other fences keep `fence`.

| `fence_type` | Material | World swatch |
| --- | --- | --- |
| `chain_link` | `fence_chain_link` | `finish.wire` |
| `screened_chainlink` | `fence_screened` | `finish.screen` |
| `barbed_wire` | `fence_barbed` | `finish.barbed` |
| `banner` | `fence_banner` | `finish.banner` |

Each sheet primitive preserves the twelve triangles
of each barrier box together. Its first two triangles make the start face
and the next two the end face. Each face is a vertical rectangle across
the run. The player uses the centres of these ends to draw a single sheet
with a top rail and upright posts. The weave and frame dimensions
are inferred. The world supplies the wire openings in the alpha channel of
`finish.wire` and the galvanised frame texture in `finish.zinc`. The box and its T0 collision hull are the same as for a
plain fence. General glTF viewers see the box.

**Swatch materials** (PHP-318; docs/LOOKS.md, Textures): a building file's
part in a textured swatch is a `pieces` primitive in `swatch_<id>`, without
`COLOR_0`. The tile carries no texture, image or UV for it: the release
holds the texture set and the player maps it face-aligned from the
positions and normals. The player draws the set's roughness map as it is.
A `swatch_<id>` the release has no set for is drawn magenta. The plain
boxes' `building` is drawn in `massing.default`'s set.

**Glass** uses two entries in the material table, both confined to
`pieces`. The player draws `glass` darker and more opaque than `glass_clear`. The name determines the treatment. A viewer using only glTF
factors sees opaque colours. These materials use the existing vertex
attributes and collision shapes. Rebuild tiles to pick up the distinction,
as a previously built `piece` has no record of which faces were panes.

**Vertex colours**. A primitive carries `COLOR_0` (normalized
UNSIGNED_SHORT VEC4, linear, alpha 65535) exactly when its material is
`piece`, `glass` or `glass_clear`. Decks use `piece`. Pieces may use any of
the three or a textured swatch material. A
`buildings` primitive is in `building` (the plain boxes, no `COLOR_0`), in
`swatch_roof.0` (a plain box's sloped roof, its slopes: docs/HEIGHTS.md,
Roof shapes; no `COLOR_0`) or in
`piece` (the boxes with their own colour, per vertex as every `piece`
primitive; the build gives each such box one colour, a whole sRGB `[r, g,
b]`, on every vertex: `pipeline/lib/tile-meshes.mjs`); a buildings node,
as every node, has one primitive per material (name, roughness, metallic).
`piece` on any other node kind, `COLOR_0` on a primitive in another
material, and a vertex-coloured primitive without it are refused by the writer, by
the build's reader ("a <kind> primitive in material <m> has COLOR_0", "…
has no COLOR_0").

### The water mask

The water node goes in P3 (the water design): until then the build still
writes water as the `water` node above and writes no mask (NOT YET BUILT:
the raster, `pipeline/lib/tile-meshes.mjs` waterMask, is not called yet),
and the player reads none. The writer and
the build's reader (`pipeline/lib/glb-read.mjs`) handle masks now.

A tile that holds water carries a **water mask**, and only such a tile: a
tile without water carries none. It is CesiumJS's `WATERMASK` convention
for water masks in 3D Tiles GLB terrain (quantized-mesh's mask in a PNG):
we borrow its encoding, not its meaning (CesiumJS's mask shades a terrain
surface that is the water; ours clips a flat surface over the holes in the
ground). In the tile's JSON:

```json
"extensions": { "EXT_structural_metadata": {
  "schema": { "id": "worldkit_features", "classes": {
    "feature":    { ...as above, iff the tile has a mesh... },
    "water_mask": { "properties": { "water": {
        "type": "SCALAR", "componentType": "UINT8", "normalized": true,
        "semantic": "WATERMASK" } } } } },
  "propertyTables":   [ ...the feature table, iff the tile has a mesh... ],
  "propertyTextures": [ { "class": "water_mask",
        "properties": { "water": { "index": 0, "texCoord": 0, "channels": [0] } } } ] } },
"textures": [ { "sampler": 0, "source": 0 } ],
"samplers": [ { "magFilter": 9728, "minFilter": 9728, "wrapS": 33071, "wrapT": 33071 } ],
"images":   [ { "bufferView": <k>, "mimeType": "image/png" } ]
```

- A class is in the schema iff the tile uses it: `feature` iff a property
  table, `water_mask` iff a mask.
- **The image** is a PNG, 256 × 256, 8-bit greyscale (colour type 0), not
  interlaced, in its own uncompressed view of buffer 0 on a multiple of 8
  bytes. It covers the tile's rectangle (the n = 0 rectangle ground is
  quantized over, Positions): column c covers the east fractions [c/256,
  (c+1)/256] of it, row r the south fractions [r/256, (r+1)/256], so row 0
  is the north row (quantized-mesh's order). Values are 255 (water) and 0
  (land), nothing else, and at least one is 255. 256 texels a side line up
  with the cell lines at every tile level (64 a cell at T4, 128 at T3, 256
  at T2; a T1 or T0 tile lies in one cell).
- **No primitive references it**: it belongs to the tile, not to a mesh,
  and CesiumJS reads it by class. `texCoord` 0 is written because the
  schema requires one.
- **A texel is water** where any water of the tile touches its closed
  square (an edge or a point counts), within the cells the tile was built
  for: the texels of a T3's or T4's cells not built are 0. So every point
  of the water, its shore included, lies in a water texel; the cost is a
  fringe of at most one texel under the land round the water.
- An all-water tile carries a full mask of 255, like any other.
- NOT YET BUILT (P3): the design's reader check "a water texel outside the
  tile's built cells" is done nowhere yet. glb-read cannot do it (a GLB does
  not say which cells its tile was built for); it goes in `writeWorld` or
  the P3 build, which know the built cells. Until then only the raster's
  own AND with the built cells keeps such texels out.
- Only in a world with `water_level_m`: the writer refuses a tile with a
  mask in a world without one (world: "tile <id> carries a water mask, and
  the world has no water_level_m (no water)").
- **Validators** (3d-tiles-validator 0.6.1, glTF validator 2.0.0-dev.3.10):
  no error and no warning; the 3D Tiles validator's info
  `METADATA_SEMANTIC_UNKNOWN` (`WATERMASK` is CesiumJS's convention, not a
  registered semantic); the glTF validator's `UNUSED_OBJECT` for the
  texture (it does not know `EXT_structural_metadata`). Neither checks the
  image's bytes (a truncated PNG is only a warning) nor `texCoord`: our
  readers do (Refused input).

### A tile with no mesh

An all-water T0 or T1 tile of a built cell (a cell is built whole, Subtrees)
has no mesh. Its one form:

- `scene` 0, `scenes` `[{ "nodes": [0] }]`; `nodes` the placement alone
  (its name and matrix, no children); no `meshes`, `accessors` or
  `materials`;
- `extensionsUsed` the list above without `KHR_physics_rigid_bodies` (it
  has no collider); `extensionsRequired` as every tile's;
- `EXT_structural_metadata`: the schema with the class `water_mask` alone,
  and the mask's property texture; no property table (a table counts at
  least one feature, and this tile has none);
- one view, the mask's image, in buffer 0, and buffer 1 of 4 bytes.

The writer refuses a tile with neither a mesh nor a mask.

## Refused input (deliberate differences from Cesium)

The owner ruled on this list on 2026-12-03 (PHP-241). Our writer never writes
any input below. The build's reader is to refuse each one loudly, with the
named error given here, and never read it by another route. Some of these
inputs are valid 3D Tiles or glTF that Cesium reads; for others Cesium reports
an error too. Each test's comment says which.

Each item has a test in the translated Cesium tests (docs/CESIUM_TESTS.md),
named by its id. Where it does not yet refuse by name, the test is a known red
on the ticket named.

The build's reader is pipeline/lib/glb-read.mjs (readSubtree, readTile). The
player is no validator. It refuses a world of another `format_version` or
without a start, a subtree or GLB that is not one or is cut short, and an
accessor of another component type (`player/src/release.rs`,
`player/src/tile.rs`); of the rest it relies on the writer.

**Subtrees**
- **No `contentAvailability`, or more than one entry in it.** Build: NOT YET
  (PHP-275; it reads the subtree as if no tile had content, or reads the first
  entry). Test: subtree.missing-content-availability.
- **A bitstream without `availableCount`.** Build: NOT YET (PHP-275). Test:
  implicit-subtree.available-count.
- **A buffer view not on a multiple of 8 bytes.** Build: NOT YET (PHP-255; it
  reads it). Test: implicit-subtree.exact-bytes.
- **More than one buffer, even one no availability uses, or an external buffer
  (one with a `uri`).** Build: NOT YET (PHP-275; it reads it). Test:
  subtree.unused-external-buffer.
- **A version other than 1.** Build: "not a subtree file (subt, version 1)".
  Test: implicit-subtree.header-refused.
- **Availability in the legacy schema: a bitstream named by `bufferView`
  instead of `bitstream`.** Build: NOT YET (PHP-275; it crashes with an
  unnamed TypeError). Test: subtree.legacy-buffer-view-refused.
- **A subtree that is not a binary "subt" file: JSON, or a glTF.** Build: "not
  a subtree file (subt, version 1)". Test: implicit-subtree.forms-refused.

**tileset.json.** The build has no reader of it, so no test here asks what one
refuses. Its writer's form is the contract (tileset.json, above): version
"1.1", no top-level extensions, no `transform`, regions only, REPLACE, and
QUADTREE with 7 subtree levels and 19 available levels.

**A tile's GLB**
- **Content of another kind: b3dm, i3dm, pnts or cmpt (its magic).** Build:
  "not a glTF 2 binary". Test: format.magic.
- **A glTF extension outside the contract's list (The tiles: extensionsUsed
  and extensionsRequired), used or required.** Build: NOT YET (PHP-263; it
  reads them). Test: glb.required-extension-refused.
- **Bytes after the GLB's stated length.** Build: "GLB length does not match".
  Test: glb.trailing-bytes-refused.
- **Node 0 not the placement with 16 finite numbers, or a mesh node with a
  `matrix` or `rotation`.** Build: "node 0 is not the placement with 16 finite
  numbers", "<kind>'s mesh node is not <kind>_0 with a mesh and no matrix or
  rotation". Tests: glb.transform-extras-and-trs, glb.transform-16-numbers.
- **A BIN chunk with more than 3 bytes of padding.** Build: NOT YET (PHP-275;
  it reads it). Test: glb.bin-padding-refused.
- **`CESIUM_RTC`.** Build: NOT YET (PHP-275; it reads the tile and ignores the
  centre). Test: gltf.cesium-rtc-refused.
- **An attribute the contract does not have, or of another type:** `NORMAL`
  other than normalized BYTE (BYTE not normalized too), `COLOR_0` other than
  normalized UNSIGNED_SHORT, any `TEXCOORD_n`; feature ids not a scalar
  UNSIGNED_BYTE or UNSIGNED_SHORT, normalized, or naming an attribute the
  primitive does not have. Build: NOT YET (PHP-267; it reads them). Tests:
  quant.attribute-types-refused, metadata.feature-id-sets.
- **Metadata the contract does not have:** feature ids in a texture, a
  property attribute, a property of a type the schema does not name; feature
  ids or property attributes without `EXT_structural_metadata`. Build: "mesh
  <m> primitive <p>: feature ids in a texture (feature id set <k>): the
  format's feature ids are the vertex attribute _FEATURE_ID_0" (also when the
  tile carries a water mask); the rest NOT YET (PHP-275 and PHP-270; it reads
  them). Tests: metadata.feature-id-texture-invalid,
  metadata.property-type-names, metadata.view-without-extension,
  metadata.table-without-extension.
- **Any property texture other than the water mask** (another class, index,
  `texCoord` or channels; a second property texture; a texture, sampler or
  image other than the mask's; an image other than a whole 256 × 256 8-bit
  grey PNG without interlace). Cesium reads any property texture. Reason: the
  mask is the format's only texture (The water mask). Build: "property texture
  <i>: not the water mask (<what differs>)", "property textures: <n>, not the
  water mask alone", "schema class water_mask: not the water mask's",
  "textures, samplers and images: not the water mask's alone", and for the
  image "water mask: the PNG is <w> × <h>, bit depth <b>, colour type <c>, …:
  not 256 × 256, 8-bit grey …", "water mask: the PNG's data does not inflate",
  "water mask: the PNG's <type> chunk: bad CRC" and the rest of the PNG's
  (truncated, chunks out of order, no IEND, a row filter other than 0 to 4,
  the image's view off 8 bytes). Tests: tests/tiles3d-write.test.mjs, "the
  reader refuses a mask that is not the format's, each by name".
- **Mask values other than 0 and 255.** quantized-mesh allows values in
  between for anti-aliasing. Reason: the mask is binary. Build (reader and
  writer): "water mask: value <v> at column <c>, row <r>, not 0 or 255"; and a
  mask with no 255 (a tile without water carries none): "water mask: no water
  texel (255): a tile without water carries no mask". Tests:
  tests/tiles3d-write.test.mjs, the reader's and the writer's refusals.
- **A meshopt view whose count × stride is not its length, or whose data lies
  outside the BIN chunk.** Build: NOT YET for some (PHP-265; a RangeError
  naming nothing). Test: meshopt.malformed-kept.
- **A POSITION accessor whose count, offset or view does not fit.** Build: NOT
  YET for some (PHP-265; a RangeError naming nothing). Tests:
  quant.malformed-accessor-kept.
- **A drawn primitive without indices, or whose index accessor has no
  bufferView.** Build: NOT YET (PHP-275; it throws an unnamed TypeError).
  Test: glb.primitive-without-indices.
- **A `POSITION` other than VEC3 UNSIGNED_SHORT, not normalized** (FLOAT,
  normalized UNSIGNED_BYTE, BYTE or SHORT). Build: "POSITION is not VEC3
  UNSIGNED_SHORT, not normalized". Test: quant.position-type-refused.
- **A drawn primitive that is not triangles** (points, lines, line loops or
  strips, triangle strips or fans). Build: "a drawn primitive that is not
  triangles". Test: glb.non-triangles-refused.
- **Indices typed other than a scalar, of a signed type, or normalized.**
  Build: NOT YET (PHP-267; it reads them). Test: quant.index-types-refused.
- **An index past the primitive's vertices.** Build: NOT YET (PHP-265; it
  reads a corner of no numbers). Test: quant.index-out-of-range-refused.
- **A feature table's string offsets of a type other than UINT32, not
  ascending, or past their values.** Build: NOT YET (PHP-265; it reads them).
  Test: metadata.string-offsets-refused.

## Not handled

- UVs and tangents: none; one texture, the water mask.
- Tight bounding boxes for viewers (`TILE_BOUNDING_BOX`): not written. A
  viewer culls by the derived regions; content overhanging its tile may pop
  at a view's edge in a viewer (exp-implicit). The player selects by the
  tile's rectangle.
- Context cells are unsupported.
