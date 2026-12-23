# 3D Tiles loader of the earlier player

This describes the Godot player in `game/`, which the
[Bevy player](../player/README.md) replaces.

For a pinned world (`WK_WORLD_ROOT`), launch the staged project with
`godot --path "$OUT/player" -- --world=real --world-file="$OUT/tiles/tileset.json"`.
Set `OUT` to an absolute build path. Commands using `--path game` below
are for unpinned development builds only.

The game plays the world tree the build writes (docs/TILES3D_FORMAT.md,
the contract): walking, driving and collision, natively. One
loader: `EarthLoader` over `TreeSource` (The Earth, below). There is no web
build (unshipped 2026-12-12: game/README.md, Tests, Web is postponed).

## Architecture

All GDScript under `game/scripts/tiles3d/`:

| File | What |
|---|---|
| `tiles3d_glb.gd` (`Tiles3DGlb`) | One tile: GLB chunks, buffer views (meshopt-decoded on request; a tile not meshopt-compressed is refused by name), readers for exactly the contract's accessors (16-bit quantized positions), the feature table, the node graph. |
| `tiles3d_build.gd` (`Tiles3DBuild`) | Builds one tile in resumable units into ArrayMeshes (one per mesh node, a surface per primitive, material by name) and, at level 0, Shape3Ds from `extras.collision`; decodes each mesh node's quantization against the tile's address; the tile's lowest point (`low`). Touches no scene tree. |
| `tiles_loader.gd` (`TilesLoader`, extends `WorldLoader`) | The tile-building half: the selection rule, one build unit per loader step, placing meshes and bodies, the meshopt decoder (the native extension; without it the world is refused). |
| `earth_loader.gd` (`EarthLoader`, extends `TilesLoader`) | The loader: tiles by grid address from a `WorldSource`, on demand round the focus; placement from the address, the re-base, unknown ground, starts, the fall guard's floor (`floor_under`). |
| `world_source.gd` (`WorldSource`), `tree_source.gd` (`TreeSource`) | The one question the loader asks ("what is at this address?") and its one answer, the world tree: tileset.json and its subtrees. |
| `tiles3d_subtree.gd` (`Tiles3DSubtree`) | One binary subtree file of implicit tiling. |
| `earth_frame.gd` (`EarthFrame`) | The halving grid's whole numbers and the flat frame the world is drawn in. |
| `world_files.gd` (`WorldFiles`), `tiles3d_files.gd` (`Tiles3DFiles`) | Files from disk, or over HTTP: the queue, retries and time limits. |

`TilesLoader` reuses `WorldLoader` for everything that is not about where
tiles come from: `_update`/`_visit` (draw distance, look-ahead point, held
cars, teleport sources, a refining parent kept until all its children are
built and then swapped in one frame, `--force-level1`), the fetch
queue and priorities (`_pending`, `_priority`, `LEVEL_BIAS`), `_build` with
`BUILD_BUDGET_MS` (4 ms, at least one step a frame), the stats (`build_ms`,
`max_build_ms`, `max_frame_build_ms`, `max_step_ms`, `quarter_times`),
edge walls (`_add_edges`, from the cells built), ground rays, the tint, the
state view. A finished build marks a tile built only while it is still
building (a refused tile stays failed, or is fetched again).

### Local lights

`TilesLoader` places up to 16 fixtures per step between mesh and collision
placement. They enter the tile's node list hidden. Selection, frame
changes, cancellation and eviction follow the mesh lifecycle. During
a frame change the origin follows the tile scale while the light keeps
an orthonormal basis. Godot fades direct illumination over camera
distances 50–80 m. Lights have no shadows or GI bake contribution.

### Street objects

`EarthLoader.start` reads the world tree's `library.json` (version 2,
`ObjectLibrary`) before any tile and refuses the world without it.
`TilesLoader` places a tile's objects (`Tiles3DGlb.objects`) 8 per step
after its lights and before its collision, each a `MeshInstance3D` of the
library's mesh entering the tile's node list hidden, like a light: its
origin follows the tile scale, its basis is its own heading at its
`scale` (a tree's from its trunk), in metres. It is drawn out to its kind's `draw_m`
(`visibility_range_end`) and casts a shadow if its kind does. The
harness's own models are built from their solids, a surface per colour;
a tree's model is read from the hosted asset index or local `res://trees` (`TreeModels`,
docs/TREE_MODELS.md), its SHA-256 checked against the library's, and
shared by every tree of that model. A tile naming a model the library or
the game lacks fails, naming it. At level 0 an object with a collision
shape in the library (`ObjectLibrary.collision`: cylinder, capsule, box)
gets a `StaticBody3D` of its own on the world layer, the shape at the
object's scale and heading, placed by its tile as a records body's shapes
are (a frame change moves it), its RID among the records the ground's ray
leaves out; a box is a convex shape of its eight corners (its centre may
stand off the anchor); a cylinder or capsule whose centre does not stand
on the anchor's vertical fails the tile, naming it. It goes with its tile.

### Building a tile

A loader step is one unit of `Tiles3DBuild`:

| Unit | Work | Bulk path |
|---|---|---|
| parse | GLB header, `JSON.parse_string` of the JSON chunk, the structure checked (`Tiles3DGlb._check_json`) | (one engine call) |
| decode | one meshopt view (`MeshoptDecoder.decode_gltf_buffer`) | native |
| arrays | a primitive's positions and indices, colours | positions: the uint16 lanes are blitted into the low halves of float32 words `0x4B00xxxx` (= 2^23 + q exactly) with three `Image.blit_rect`, read with `to_vector3_array()`, 2^23 off (exact); then placed by the mesh node's quantization in one `Transform3D * array` (`_place`): base steps a·q + origin horizontally, t_y + s_y·q vertically. Indices: the same blit trick widens uint16 to int32 and swaps the second and third corner where a placement mirrors. |
| arrays (chunks of 2048 vertices) | normals: int8 → `max(c/127, −1)`, back from the quantized space by the inverse transpose, normalized | a GDScript loop over `to_int32_array()` words (no bulk route for signed bytes) |
| mesh | one ArrayMesh a mesh node (`add_surface_from_arrays`, flags 0: float32 positions kept as they are) | engine |
| shape (chunks of 6000 triangles) | level 0: trimesh faces de-indexed, merged per tile (one ground shape, one water shape, one `Pieces`, one `Decks`); ground and water from their collision meshes (the drawn triangles less the skirts') | a GDScript loop (gather) |
| shape / records | `ConcavePolygonShape3D.set_faces`; up to 24 `ConvexPolygonShape3D` a unit | engine |

then placing steps: the MeshInstance3Ds, each placed from the tile's address
(`tile_node`); each ground or water shape added to the shared body in the
tree (`ground`/`water`), the tile's edge walls' heights read from all of
them (ground and water: a side that is all water has no vertex in the
ground shape alone) before the first goes in, and the walls made in that
first shape's step, so no physics tick has the tile's ground or water at
the edge without its wall (a tile unloaded loses its shapes and its walls
in one call); the tile's records `StaticBody3D` filled outside the tree;
that body added.

Positions are decoded on the CPU to float32 in the tile's own frame, not
kept as integers under a node transform: the collision shapes need float32
faces anyway (Godot's concave shapes take no non-uniform scale), the bulk
route above makes the decode cheap, and the meshes then hold exactly the
bits the contract defines, which the tests read back.

### Refusing a tile

A tile that does not keep docs/TILES3D_FORMAT.md is refused: the build
stops at the first problem, nothing of the tile is placed (its build is dropped before the
placing steps, and a failure while placing frees what was placed). It is
fetched once more past any cache (`?retry=1`, a copy damaged on the way);
refused again, it fails for good: listed in `failures` with the reason,
counted in `stats.refused` (`--measure`: `tiles3d.refused`, `refetched`)
and drawn as a red box.

**What stops the place, and what does not** (2026-11-21; owner: "these
need to fail loudly for now"). One rule, in `WorldLoader._tile_failed`:
- **A level-0 tile that will not come** (refused twice, or not arrived
  after the retries, including a download cut at its time limit) **stops
  the place** (`_stop_place`): there would be no ground or collision
  under it. The loader stops, logs an error and prints `TILES FAILED:`
  with the tile's key and the reason, and emits `failed`. While loading
  ("the place did not load: ..."): the ground is never ready, `ring_ready`
  stays false and the place never counts as loaded, so the car is not
  released; the game shows "The game stopped." and the reason. While
  playing ("while playing, a level-0 tile failed ..."): the game holds
  both cars (the wheeled car's wheels too) and the player where they are
  and shows the reason, so nothing drives into the hole. Whether a failure
  while playing should stop the game is the owner's open question; the
  rule is one function (`_stop_place`). The place stops once: `failed`
  is emitted once and the first reason is the one logged and shown; later
  failures (another tile already on its way) change nothing. No slab, no made-up ground, no
  retry beyond the one refetch.
- **A start that cannot go on stops the place** the same way (`_refuse`):
  tileset.json not loaded, including an address the request will not
  start, or not a JSON object; a world tree TreeSource refuses (The Earth,
  below); a `--start=` that names none of the world's starts; and a start
  that lies in no level-0 tile (the car and the player would be put over
  nothing: `WorldLoader._start_problem`, once the tiles round the start are
  known).
- **A tile build that never finishes** (a fault in the code, not the data)
  fails the tile once it has taken `WorldFiles.BUILD_LIMIT_S` (5 s) of its
  own build time, beside the download limit: as a refused tile (what it
  placed freed, fetched once more), so at level 0 it stops the place.
- **A tile of another level that will not come does not stop the place**:
  it is logged as an error (`tile failed: <key>: <why>`), listed in
  `failures` and drawn as a red box; its parent stays drawn there and the
  place loads.

**Time limits.** Every request, whatever the backend, has one time limit
in all: `WorldFiles.limit_s` = REQUEST_STALLS (6) stall times, doubled on
each retry (120, 240, 480 s with the 20 s default). A download that keeps
trickling bytes never stalls; at its limit it is cut ("not finished after
N s", a warning naming the file) and goes through the retries like a
stalled one, then fails as above. On the HTTP route it is the
request's `timeout`.

Every refusal is an explicit test with its own reason, in a debug and a
release export alike: every value read from the JSON has its type tested
before it is compared or used as an index (in a release export a mistyped
value is not stopped by a script error, it is read as something else).
All of the JSON is checked when the tile is parsed, one pass over each
list (`Tiles3DGlb._check_json`):

- the GLB: header, length, one JSON and one BIN chunk of whole words
  ending the file;
- asset version 2.0; extensions only those the contract names;
  `KHR_mesh_quantization` and `EXT_meshopt_compression` required and
  nothing else (a tile not meshopt-compressed is refused by name: every
  tile of the format is); two embedded buffers (the BIN chunk and meshopt's
  decoded buffer);
- every buffer view within its buffer, on a multiple of 8 bytes, no two
  over the same bytes; a compressed one with its data in the BIN chunk on
  a multiple of 8, its codec's first byte (0xA0, 0xE1, 0xD1), a mode,
  filter and stride the contract allows, decoding to its length and to no
  more than its codec can produce from its data (64, 12 and 4 times); buffer
  1 at most `MAX_DECODED_BYTES` (16 MiB, about 12 times the largest tile of
  the one built world tree, downtown: 1.38 MB of its 341 tiles, measured
  2026-12-03): a memory bomb is refused before anything is allocated;
- the node graph: kind nodes under the root, each kind once, one mesh
  node `<kind>_0` under each, convex collider nodes under those, hull
  nodes (leaves with a mesh) outside the scene; children in range, one
  parent each; the walk from the roots marks every node it meets and ends
  whatever the graph;
- meshes: each used once (a render mesh by its mesh node, a hull mesh by
  its collider); every accessor serving exactly one role (`POSITION`,
  `NORMAL`, `_FEATURE_ID_0`, `COLOR_0`, triangle indices, hull indices; a
  hull shares its render primitive's `POSITION`), none unused, each in a
  view of its own from its start (hulls share views, none overlapping);
  per role its component type, type, `normalized`, offsets aligned to its
  component, its view's stride, its bytes within the view; a primitive's
  attributes all of one count; triangle indices a positive multiple of
  three; hulls at least four points;
- the node graph's root `placement` node (a matrix of 16 finite numbers);
  each mesh node's quantization, a translation and a scale of three finite
  numbers (the scale's above 0), and no other transform anywhere; that it
  fits the tile's address (2n + 1 tile widths, ground and water n = 0) is
  checked when it is decoded (`Tiles3DBuild._quantization`);
- `asset.extras.tile`, the tile's own address, the one asked for; every
  material's roughness and metallic factors numbers in [0, 1], and those of
  a material drawn without vertex colours the game's (`game/materials.json`);
- every drawn primitive: triangles, exactly `POSITION`, `NORMAL`,
  `_FEATURE_ID_0` (and `COLOR_0` exactly in `piece` for pieces, decks and
  coloured building boxes, or in `glass` and `glass_clear` for pieces only), a material the
  game has, one feature id set on attribute 0 and table 0 naming 1 to the
  table's count of features, the tileset's compression;
- at level 0 the collision against the meshes: every ground, water,
  pieces and decks mesh node carries its trimesh on the contract's body
  and layer, pieces and decks of their drawn mesh, ground and water of a
  collision mesh of their own (format v3: the drawn triangles less the
  skirts', on a node outside the scene with the mesh node's translation and
  scale, per drawn primitive one triangle primitive sharing its `POSITION`,
  indices of its own; Tiles3DGlb checks its shape, the build reads it with
  the drawn positions); convex hulls hang under a buildings or barrier mesh node
  and use its very `POSITION` accessor; each barrier mesh node has one hull
  per box (twelve triangles); a buildings mesh node at least one hull (a
  building missing some of its hulls cannot be told: the format names no
  building). A tile that does not collide carries no collision.

What needs the data is checked when read: triangle indices below the
vertex count, feature ids below the table's count (both without a loop,
`Tiles3DGlb.all_below`), hull indices ascending below the vertex count,
every decoded position within 2^24 base steps of its tile's corner, in the
tile's own frame before it is placed (`Tiles3DBuild._place`, without a
loop: the float32 sums round to 2^24 or beyond exactly when one is out).
Level 0: every convex hull the physics engine cannot build (Jolt refuses
some: "Hull building failed") fails the tile, naming how many
(`TilesLoader._refused_hulls`: a shape query with the hull answers nothing
exactly when the engine could not build it); a refused hull would otherwise
be left out of its body with only an engine error, and its building would
not collide. Hulls are handed over about their own middle (whole metres, on
each axis where that is exact: not for a hull straddling zero; the shape's
node put there): Jolt builds a hull in float32 in the coordinates it is
given, and thin hulls kilometres from the origin failed (29 of 39 280 on a
12 km walk north at 60° N with the frame left at the start, all 4.8 km or
more out; none about their middle, 2026-11-23).

A build unit stopped by a script error fails the tile too, as a last
guard: every unit returns `true`, and a script error makes it return its
default. No refusal depends on it. tileset.json and the subtrees are
TreeSource's and Tiles3DSubtree's to refuse (The Earth, below). On the web
a world file's path must be relative to the page.

Per-stage times go to `stats.stage_ms` (totals) and, per level-0 tile, to
`quarter_times[i].stages` and `max_unit_ms`; `quarter_times` keeps today's
fields (`parse_ms` = parse + decode, `mesh_ms` = arrays + mesh + placing,
`shape_ms` = ground/water faces and shapes and placing them, `records_ms` =
convex hulls, records body). `stats.max_step_detail` names the longest step.

## Reading from a folder (desktop)

`--world=real --world-file=<world>/tiles/tileset.json` reads the world tree
from a folder on disk: `Tiles3DFiles` with a directory base, the same
loader, queue, priorities and builds as every other route (one way to
load). Every read, tileset.json
(`fetch`) and each tile (`queue`) alike, goes the same way: on a thread of its
own (`IN_FLIGHT` at a time), run from the main loop's frames whether or not
the files node is in the tree, so a read that blocks never holds the game.
Three limits, each loud and naming the file:

- **Time:** a read not finished within `WorldFiles.limit_s(0)`
  (`REQUEST_STALLS` stall times: 120 s by default, `--tiles-stall-timeout-s`
  scales it) fails: "not read within N s (the disk read's time limit)". A tile
  fails as one that did not arrive (at level 0 the place stops, naming the
  tile); tileset.json refuses the start. A thread cannot be stopped: the
  blocked one is kept and joined when its read returns (its bytes dropped).
- **Blocked threads:** while `Tiles3DFiles.BLOCKED_CAP` (`IN_FLIGHT`, 8)
  reads nobody waits for are left blocked (past their time limit, or their
  files node freed mid-read, as at a teleport), a read is not started and
  fails at once: "not read: N disk reads are blocked, the most there may
  be", naming the oldest. A stalled disk cannot pile up 8 more threads every
  time limit. The cap is on starting a read; the reads a files node still
  waits for (up to `IN_FLIGHT`) are not counted and may block too, so a
  stalled disk holds at most `BLOCKED_CAP` − 1 + `IN_FLIGHT` threads for
  each files node reading at the same time: 15 in the game, which reads
  through one files node at a time (stated, not a second cap).
- **Size of the JSON part:** `Tiles3DGlb.MAX_JSON_BYTES` (4 MiB), refused from
  the GLB header before anything is copied or parsed.

Every read's thread is listed (`Tiles3DFiles._threads`, static: a read may
outlive the files node that started it) and joined as soon as its read
returns, each frame of the main loop, with or without a files node; at quit
(the root leaving the tree) the reads still running are waited for, all
together, `Tiles3DFiles.QUIT_GRACE_MS` (1 s) at most, and joined; those
still blocked then are named in one error and the game exits (their threads
cannot be joined; Godot then warns of each at exit; that warning is the
record). Before, the quit waited for each read's time limit: 121 s with one
read blocked. Godot's warning fails a test (`tools/lib/godot-run.mjs`)
unless the test declares it (`EXPECTED AT EXIT`). A missing or empty file
fails at once ("missing or empty on disk"); on disk there is no retry. The files' `read_log` keeps each read's bytes, its time on
the thread and its wait until the game took the bytes; `TilesLoader.build_log`
keeps per tile built its bytes on disk, JSON and decoded sizes, read time,
the main-thread time of each build stage and of placing, and its longest
single step. A missing tile on disk is host_test's (no_tiles,
start_check).

## Moving origin (each tile placed from its address)

There is no fixed anchor and no shared lattice (PHP-245, the owner's Q5:
true metres east-west and origin shifting for long trips). The scene frame is an `EarthFrame`: metres
east (x) and south (z) of an origin at a level-0 tile corner
(`EarthFrame.scene_at`: the corner nearest the start or the focus, at most
half a sixteenth, about 38 m north-south, from it), its east-west scale the
origin latitude's. The loader's bookkeeping (rects, cells, quarters, `focus`)
and the scene are this one frame (`origin_x`, `origin_z` stay 0).

**A tile's own frame.** Each tile decodes as the format has it
(docs/TILES3D_FORMAT.md, Positions): base steps east and south of the
tile's north-west corner, metres up (`Tiles3DBuild` with placement k 0, m 1;
`EarthLoader._placement`). Its meshes, collision faces and hulls keep those
small numbers for as long as the tile is loaded; nothing is baked again.

**Placement, as Cesium does relative to its georeference.** A tile is placed
in the scene by its address: its corner's whole base steps from the frame's
origin, worked out in 64-bit from the address and the frame
(`EarthLoader.steps_to`: x = i · side − x0 the shorter way round the 180°
line, z = y0 − (j + 1) · side), and the frame's metres a base step
(`tiles_s`, `EarthLoader.scale_of`):

    scene = (own + tile_k) · tiles_s

`tiles_s` is a shader global (project.godot). `tile_k` reaches the shader
through the node's own transform, no per-node uniform: the node transform
(`WorldLoader.tile_xform`, set by `tile_node`) is the same placement in
float64, rounded once, the scale and the corner at k · s, and the shader
reads k back as that origin over `tiles_s`, rounded to its multiple of 2^13
(within the draw and re-base distances the division is off by a few steps
at most, far from the 2^12 that would round wrong). An instance uniform was
tried first and refused on Compatibility: it takes 16 slots of the global
shader buffer a node, and Compatibility's 4,096 slots hold 256 nodes
(measured: "Too many instances using shader instance variables" on
shadow_test:gl_compatibility, downtown). Every material of the world is one
vertex path, `game/shaders/tile.gdshaderinc` (`skip_vertex_transform`;
normals by 1 / s). Because the frame's origin is a level-0 corner, every
`tile_k` is a multiple of 2^13 steps, which float32 holds exactly to 2^37
steps (130 000 km east-west even at 84°): on a side two tiles of one level
share, A's `side + k_A` and B's `0 + k_B` are the same number, so the same
operations give the same bits (earth_tree_test, seams: bit for bit, drawn
and collision). The transform serves culling and collision too; a
collision shape's faces (and a hull's middle, `TILE_LOCAL`) stay small
numbers about their tile's corner, so the numbers Jolt holds stay small near
the scene's origin.

**Re-base.** With `rebase_m` set (2,000 m on the Earth), a focus farther
than that from the origin, or a frame whose east-west scale is off by more
than `SCALE_BOUND_M` over the draw distance at the focus's latitude (the
scale change), makes a new frame at the focus (`EarthLoader._next_frame`),
first of the physics tick that finds it so (`WorldLoader._switch`):
`tiles_s` set, every tile node and unknown quad placed again by its address
(its transform; `_place_tile_node`), the edge walls made again,
the failed-tile boxes moved, and every node in `MOVES_WITH_FRAME` (the
player, the cars) carried by the switch's map,
s1 · (p / s0 + Δ) per axis in float64, Δ the whole steps every tile's offset
changes by (east: the old origin less the new; south: the new less the old).
Every tile's offset changes by that same Δ, so nothing jumps: measured on a
200 km drive along 80° N (long_drive_test, below). Every physics body
outside the loader must have been carried, else the place stops naming it.
The scene never holds large coordinates, and no distance from the start or
latitude in the built band is out of reach (earth_band_test: 80° N and
70° S load with the 40 km draw distance).

**What the web lacks.** The web build is postponed (game/README.md, Tests).
The placement uses no instance uniform (above), so it has no per-node limit
on WebGL either, and Compatibility, the web's renderer, draws it on the
desktop (shadow_test and surface_decode_test on gl_compatibility); no web
build has run it: how the web reads tiles is in Backends, and the web tests
were removed with the web group (PHP-227).

**Tests.** earth_tree_test (seams: shared sides bit for bit as the GPU draws
them, `EarthChecks.drawn`; placed: every tile's ground over its rectangle),
earth_band_test (80° N and 70° S at 40 km), long_drive_test (the game's own
`--drive` over 200 km east-west at 80° N on a made-up strip world,
tests/made-up-world-tree.mjs `--strip-lat=80`: every leg driven, never
refused, a re-base a leg; across every re-base every drawn node moved by the
same whole steps and no drawn point within 8 km of the origin moved more
than 1 mm in float32; every node where its address puts it,
`EarthChecks.nodes_placed`), earth_drive_test (path: nodes and unknown quads
placed after every switch), above_rebase_test.

## Going to a start

The Earth's preset starts (F2, a host's `go_to` a start) are a full reset,
one function (`main.gd _restart_place`): everything of the place now goes
(its loader with every tile, its files and threads, the cars, the player);
as soon as the new loader knows its start, a new player is put there and
held (no physics, its own camera: the real scene comes in around it) until
the ground under it is built, then let go; no other camera is current at
any frame (no overview from above), and the player is never let go over
nothing. `earth_drive_test` (restart) watches every frame's camera and the
player's footing after each arrival (`tests/support/held_start.gd`).
`--teleport-to` is refused at the start as an unknown option
(`run_options.gd`, the strict check: "not an option of the game").

## The Earth (`--world=real`)

`godot --path game -- --world=real --world-file=<world>/tiles/tileset.json
[--start=<name> | --at-lat=<deg> --at-lon=<deg> | --at-cell=16/x/y]`
plays the one world tree (docs/TILES3D_FORMAT.md). `--world=`
other than `real` is refused, and so are the place modes' options
(`--tileset=`, `--slice=`, `--cell=`, `--teleport-to=`, ...), as unknown
options (`run_options.gd`, the strict check: "not an option of the game").

**The grid and the frame** (`EarthFrame`). The halving grid
(WorldCRS84Quad): base step 180°/2^31, 2^32 of them round the circle,
latitude steps from 90° S; a cell is the grid's level-16 tile (2^15 base
steps a side), tile levels 0 to 4 its levels 18 to 14 (a sixteenth, a
quarter, a cell, 2 × 2 and 4 × 4 cells). The loader's cells and tile ids
are grid addresses (`16/x/y`, `L/x/y`); the indicator and a sidecar’s `cell_at_camera` use T2. The built band
is the whole cell rows from about 84° S to 84° N. The frame is metres east
(x) and south (z) of an origin at a level-0 tile corner, its east-west
scale the origin latitude's on the WGS84 ellipsoid (x =
N·cos(frame latitude)·Δlongitude, north = M·Δlatitude, N and M the radii of
curvature at the frame's latitude: `EarthFrame.metres_per_degree`, held to
the pipeline's table, tests/fixtures/projection-cases.json); whole numbers are 64-bit and refused beyond
their bounds, never wrapped or clamped; latitudes and longitudes are
float64 throughout. Placement and the re-base: Moving origin, above.

**Index streaming.** `TreeSource` opens the manifest, including both root
descriptors and the starts. Each requested T4 block follows the child bits
of its hemisphere's level-0 and level-7 pages. A clear bit proves the block
absent. Otherwise its level-14 page contains the whole block down to T0.
Only validated pages become visible. The build checks the complete tree
against its tiles and reads back each subtree before writing the manifest.

`EarthLoader` shares the file queue and its time limits with geometry.
Each selection requests the focus block and its collision neighbours first,
then known geometry, then other index pages. Refinement follows all known
children immediately. The tiles under the player and the siblings required
to replace their parents take priority. Other tiles use distance from the
current and predicted positions, level bias and a penalty for rectangles
entirely behind the camera. Selection refreshes demand every update. A completed read triggers another
update even at rest. Pages for active blocks, boundary neighbours and a
pending host destination stay resident, with up to 32 idle pages for reuse.
The camera can pan away without leaving a queue of obsolete page requests.

`cell_kind()` returns `pending` until the address is resolved, then `full`
or `none`. Unresolved coverage cannot satisfy the ground ring or create
unknown-ground quads or collision walls. A failed required read stops the
place and names the file. A failed remote destination check refuses that
command before restart.

Refused, naming what: another `format_version`, a root other than
the contract's two, a subtree file Tiles3DSubtree refuses, content above
grid level 14, open water with incomplete cell coverage, no water level or
no positive skirt depth, a tile below level 18, a content tile whose tile is
not available, a built cell without all its 4 quarters and 16 sixteenths,
a world with no start, a `water_level_m` that is not a number. A world
whose `water_level_m` is left out has no water. The geometric errors are
the root's 26 214.4 m halved per grid level: 0.1, 0.2, 0.4, 0.8 and 1.6 m
at levels 0 to 4. Distant places require no component search.

**Tiles on demand, forgotten when gone.** Level-4 tiles within the draw
distance (plus its hysteresis) of the focus and of every streaming source
are made from the source's answer; a tile's children when it first refines.
A tile no longer visited is unloaded (WorldLoader) and then forgotten: its
entry, its quarter and cell entries; its parent makes its children again if
it refines again. A quarter (level 1) has four level-0 tiles, the
sixteenths: they are WorldLoader's `quarters` here (`parts_per_cell` 16).
Every tile is its own load: nothing is cached by file (no shared ArrayMesh,
Shape3D or buffer, no instancing; the materials are shared by name).

**The re-base and the scale change.** One mechanism: a new frame at the
focus and its shared value, one switch (Moving origin, above).
`--tiles-rebase-m` defaults to 2000 m (0, never, is refused). A new frame
is due when the focus is farther than that from the origin, **or** when the
frame's east-west scale against the true one at the focus's latitude,
|e(lat) / e(frame lat) − 1| with e the metres a degree east
(`EarthFrame.metres_per_degree`), times the draw distance passes
`SCALE_BOUND_M` = 10 m. The switch maps every position held by the shared
value's map (a shift and, with a scale change, an east-west scale), makes
every rectangle again in the new frame and the edge walls with them; a body
outside the loader that did not move with its map (within 1 mm) stops the
game, naming it. Each switch is logged with its cause (`rebases[].cause`,
`rebase_causes`: distance, scale). `switching(carry)` and
`frame_changed(carry)` hand on the switch's map itself (a Callable: an old
scene position in, the new one out); every listener carries the positions
it holds with it (main.gd's safe point and waiting moves, the tests'
recorded points; a car moves its parts together by the map's shift at its
chassis).

**Not built, and the band.** Beyond the band the world is not defined: a
start there is refused (exit 2); no new frame is made while the focus is
beyond it. Inside the band a cell the world tree has no tile for is not
built: no ground, no sea plane; cars meet the edge walls along the data's
edge. **The fall guard** (main.gd `fall_floor`, one rule in every world): a
car or player who falls 3 m (`FALL_RESET_M`) below the lowest point of the
last built tile they were over is put back where they last stood. While
they are over a built tile (`EarthLoader.floor_under`: the finest built tile
at the point, by its address), that tile is the last one; over a hole in the
data or the cells between places it stays the one they were last over. The
water has nothing to do with it. A tile's lowest point is its meshes' least
quantization `t_y` (`Tiles3DBuild.low`: no position lies below it), not its
bounding region: the implicit regions all carry the root's -4096 to
12288 m. It includes the skirts: they are part of the ground mesh (the
writer quantizes a mesh over all its vertices, skirts and all), so the
lowest point is at least a skirt's depth below the tile's lowest ground. On
flat ground that puts a fall through a hole back within metres; on a slope
the tile's lowest point can lie far below the hole (the tile's whole drop,
plus its skirt), and the fall runs that far before the guard acts.

**Missing coverage.** Within the draw distance of
the focus and of every streaming source, a cell the world tree has no tile
for is covered by a flat surface in the one colour for unknown ground,
warm grey by default or magenta with `--false-colors`, at 0 m (`EarthLoader.UNKNOWN_HEIGHT_M`),
with no collision: nothing is known to stand on there, so a car or player
falls and is put back by the fall guard. By rule from the source's answer:
one quad per run of level-4 blocks with no tile along a block row, and in a
block that has a level-4 tile, one per run of its cells with none along a
cell row; none where a cell has a tile. A tile's ground and water lie only
in the cells it was built for, so a block's unbuilt cells keep their quads
at every distance. The quads are placed from the frame's rectangles and
made again in the new frame at every switch. earth_real_test (from each
start of the made-up two-place world tree) checks that every place in a
cell the source lacks is under exactly one quad, and every place in a cell
it has under none.

**The out-of-data rule.** A player farther than `OUT_OF_DATA_M` (1 km)
beyond the world's edge (the built band's lines, 84° S and N) is put back
where they last stood on the ground (main.gd `_guard_player`: once the
ground there is built, on top of what stands there then, never at the
remembered height). The cells between the places have no tiles but are part
of the world (drawn as unknown ground), so a player flies from one place to
the other (earth_drive_test:near-crossing); one who comes down there has
nothing to stand on and is put back by the fall guard. Flight and overhead
panning can cross the former place margin. The camera still uses the local
area around the player to set its initial framing and zoom range. While
the player is held on foot, the camera keeps the original latitude and
longitude so successive origin shifts do not displace the return point.

**Where on Earth** (main.gd's indicator, `WhereIndicator`) asks the loader
one question, `lat_lon_at(scene position)`, answered from the frame. The
cell shown is `EarthFrame.cell_at` of that latitude and longitude.
The height shown is the height above the source's zero as the tiles have it.
The debug text's frame lines give the frame's origin (latitude and
longitude), the player's distance from it and the scale error at the
player, and the re-bases, done (by cause) and under way. A put-back note
gives the place as latitude and longitude, which a re-base meanwhile does
not change.

**Starts.** `--start=<name>` starts at the world's start of that name
(refused with the names when none is); `--at-lat=<deg> --at-lon=<deg>` or
`--at-cell=16/x/y` at the world's start nearest that point (with
`--exact-start`, the point itself, 300 m up); none given, the world's first
start. F2 lists the world's starts; 1 to 9 goes there (Going to a start,
above). A held start waits for ground under the player at most
`START_GROUND_S` (120 s); then the game stops, saying the start has no
ground and where (start_ground_test).

**Limits of the Earth today:**

- Context cells are unsupported. T0 and T1 can carry [street objects](TILES3D_FORMAT.md). At levels
  14–18 a built address without content generates [open water](TILES3D_FORMAT.md#subtrees).
  It enters the ordinary build queue without a fetch and uses the same
  material, placement, collision, edge walls and unload path. A mixed sea
  cell can still carry GLBs at any level.
- Hull collision accuracy: a hull is handed to the engine about its own
  middle and placed back by its node, so a contact on it lies off the drawn
  roof by the float32 rounding of that sum: about 0.3 mm at the frame's
  origin, about 5 mm at 10 km, about 1.5 cm at 19 km (measured by the
  review, 2026-11-23, rays down onto placed hulls).
- The hull check's cost (`TilesLoader._refused_hulls`: the engine builds
  every hull of a tile's records in one shape query each, in the loader
  step that adds the records body): up to about 15 ms in that one step on
  the worst tile (measured by the review, 2026-11-23).
- The frame's scale is right at its origin only: with the frame at the
  focus, east-west lengths at the view's north and south edges (10 km) are
  off by 0.13 % at 40°, 0.27 % at 60°, 0.89 % at 80° and 1.5 % at 84°
  (calculated), and up to 0.1 % more just before a scale change (its
  trigger); the switch itself is immediate, at any speed.
- The edge walls along the data's edge stop cars only: a player on foot
  walks off the data and falls, and is put back where they last stood.

## Backends

One way to read a tile: every tile is meshopt-compressed, fetched from files
(a path) or HTTP (a URL, and always on the web) and decoded by the
`meshopt_decoder` GDExtension, view by view in loader steps. Without the
extension the world is refused at the start; a tile not meshopt-compressed
is refused by name (PHP-218: the plain-tile route and the `backend` option
are gone).

For an HTTPS channel, `HostedFiles` pins the release for the session,
resolves spatial addresses through sparse subtree pages and requests the
GLB, tree models and compressed maps concurrently. Pending HTTP reads and
retries follow the closest current consumer of each digest. Obsolete jobs
release their selection slots. Active transfers finish within the same
eight-request transport limit. All downloaded and cached bytes are verified.

Geometry waits for required tree meshes. Until a swatch has all three
maps, the mesh draws with its baked colour and the swatch mean roughness.
The loader updates the shared shader material in place when the set is ready.
A failed map fails its dependent tiles even if already drawn. A capture
waits for the textures to finish. See
[the runtime file layout](PUBLISHING.md#runtime-files-and-caching).

Concurrency (`WorldFiles.IN_FLIGHT`, 8), order (the loader's priorities)
and retries (`RETRIES` after `RETRY_S`) are decided in GDScript. Natively
each request in flight has a connection of its own, kept open for the next
file (`http_connection.gd`; `http_files_test`). No request waits for ever,
and a slow connection is not a dead one:

- A tile request **stalls** when it gets no bytes for the stall time
  (`stall-timeout-s`, 20 s) while no other request of the loader gets any
  either: a slow but flowing
  download never stalls, and tiles queued behind a slow server share its
  progress. A stalled tile alone is given up (its fetch aborted) and goes
  through the retries, each of which may stall twice as long as the try
  before.

`--measure` reports `stalled` on the HTTP route.

Options (command line after `--`; on the web the URL query; else the project
setting `worldkit/tiles3d/<name>`):

| Option | Command line | Web | Default |
|---|---|---|---|
| world | `--world=real` | `?world=real` | none: refused without it |
| world file | `--world-file=<path or URL of the world tree's tileset.json>` | `?world-file=<URL relative to the page>` | none: refused without it |
| error threshold | `--tiles-error-k=<m per m of error>` | `?error-k=` | 1125 |
| hysteresis | `--tiles-error-hysteresis=<fraction>` | `?error-hysteresis=` | 0.125 |
| stall time (s) | `--tiles-stall-timeout-s=` | `?stall-timeout-s=` | tileset.json's `stall_timeout_s`, else 20 |
| drive legs | `--drive-legs=<the build's drive.json>` (version 2: each leg's start a latitude and longitude, taken into the loader's frame; no world.json read; EarthLoader.drive_legs_from) | none | none: `--drive` refuses without it, naming it |
| version | `--data-version=` | `?v=` | none (appended to every file URL) |
| re-base distance (m) | `--tiles-rebase-m=` | `?rebase-m=` | 0: never (else at least 100) |

`--measure` / `?measure` prints the same MEASURE line as today plus a
`tiles3d` object (threshold). `--drive` / `?drive` works when drive
legs are given. View shots (`--view`, `--top`) work: the loader starts
exactly at the camera's point.

## Selection

One rule. 3D Tiles' screen-space error of a tile is `e · H / (2 d
tan(fov/2))`; refining while it exceeds a pixel threshold `ρ` is, for a
fixed screen, `d < K · e` with `K = H / (2 tan(fov/2) ρ)`. A tile refines
while the focus (or any of WorldLoader's refine points) is nearer than
`K · e · ring_scale`, and keeps refining until `(1 + h)` times that, with
`K = 1125` and `h = 0.125` (for a 900 px high view at 75° that is ρ ≈ 0.5
px). With the world tree's geometric errors (0.2, 0.4, 0.8 and 1.6 m at
levels 1 to 4) levels 1 to 4 start refining at 225, 450, 900 and 1800 m
and stop at 253.1, 506.25, 1012.5 and 2025 m. The draw distance's
hysteresis is the world's `draw_hysteresis_m` (WorldLoader's `_update`).
The threshold and the hysteresis (options above) must be positive numbers:
anything else refuses the start, with its reason. `lod_test` checks which
level each tile wants on a synthetic tile tree. There is no all L0 (level 0
at any distance): `--lod` is no option of the game (the strict check refuses
it, as any unknown option) and O is bound to nothing.

## Tests

Headless; every input is an argument, run through `node
tools/godot-tests.mjs` (game/README.md, Tests: the command, its list and its
verdicts). Each Godot test reports through `tests/support/test_run.gd`: run
without its arguments it is "not run", a failure, and so is a crash, a hang
or a section left open (`--not-applicable=<section>` declares a section
that does not apply to the data given). Any error logged fails a test,
except where a case names the one it provokes and checks it. The loader's
own:

- `world_tree_test` (no data: tilesets and subtrees written by the test,
  tiles by the build's writer first, `tests/world-tree-tiles.mjs`): the
  frame's numbers, the subtree reader and its refusals, TreeSource on
  made-up worlds and its refusals, and a tile's build with the native
  decoder (16-bit positions placed exactly, shared sides the same floats, a
  grown record mesh, normals, collision from the collision mesh, the lowest
  point; refusals one break at a time on the writer's tile, among them a
  tile not meshopt-compressed, a node reached twice and a kind node without
  exactly one mesh node).
- `earth_tree_test` (a made-up world tree from the build's own writer;
  `:west` from its other start, `:dry` with no water level): loaded, water,
  the fall guard's floor against each built level-0 tile's file, the
  sixteenths, placement, cell lines, seams bit for bit, drive legs,
  collision.
- `earth_place_test` (`--earth-real`, a built place, its start's cell):
  every level-0 tile's ground collision against its drawn ground, the
  ground triangles per feature key against the build's `stats.json`,
  barriers' boxes against their hulls; walkers dropped and walked across
  the seams; both cars driven across them and dropped; the data's edge.
- `earth_real_test` (two made-up places): each seen from the other, placed
  where its grid squares are on Earth within 1 cm, the unknown surface over
  the cells no place has, and only there.
- `earth_band_test` (80° N and 70° S at the 40 km draw distance),
  `earth_drive_test` (a flight with re-bases; the near-crossing between two
  places), `long_drive_test` (200 km at 80° N), `flight_test`,
  `start_ground_test`, `lod_test`, `materials_test`.
- `tiles3d_folder_test` (a made-up world tree): every read on its own
  thread; a tile's JSON part over the cap; a blocked read of a level-0
  tile, of tileset.json and of a subtree file cut at the time limit while
  frames go on; threads joined after a loader is freed mid-read; the
  blocked-read cap; a read blocked at quit.
- `tiles3d_decoder_test` (a made-up world tree; digests from
  `tests/decode-digests.mjs`): every compressed view of every tile decoded
  by the native extension, byte for byte against npm `meshoptimizer`.
- `tiles3d_fuzz` (a made-up world tree): one built tile of each level,
  mutated 200 ways each (JSON values, structure, swaps, truncation, BIN
  bits), built with the loader's own address and placement: no script
  error, no error a refusal does not explain.

Not covered by a test now: the HTTP route's time limits, and the reader's full list of refusals (world_tree_test refuses
a selection of them; the fuzz shows none is reached by a script error).

## Known gaps

- **The look-ahead** (older than the jetpack's flight steps): the loader's
  `_update` runs twice in some frames, reads no motion the second time and
  sets `velocity` to 0, so look-ahead tiles are requested and dropped again
  (232 level-0 tiles let go unseen in one 60 m/s crossing, 2026-11-23);
  above 120 m/s (`moved.length() < 120.0`) all motion reads as a jump and
  there is no look-ahead at all.
- The largest step is adding a level-0 ground `ConcavePolygonShape3D` to the
  shared ground body (Jolt builds its tree then): 6 to 9 ms natively.
- JSON parse of a level-0 tile (up to ~2 ms natively) and placing are single
  units; normals and face de-indexing are GDScript loops (chunked).
- `--drive` needs the build's drive legs (`--drive-legs=<drive.json>`,
  version 2: each start a latitude and longitude; a version-1 file, its
  starts in the build's plan x, z, is refused by name).
- Not exercised by the data: UNSIGNED_INT indices, UNSIGNED_SHORT feature
  ids, a kind split into several mesh nodes.
- The checks of Refusing a tile cost build time (docs/TILES3D_DECISIONS.md,
  Q21).
- Not decided: a level-0 tile failing while playing stops the game (see
  above); the owner has been asked.
- The web: postponed, and not ported to the world tree (Backends).
