# 3D Tiles: decisions about the format

Why the world's tiles are written as they are. [TILES3D_FORMAT.md](TILES3D_FORMAT.md)
is the contract itself, and [WORLD.md](WORLD.md) has the commands and the
addresses. A decision keeps its number, because code and tests cite it; the
numbers left out are of decisions that no longer bind anything.

Each entry says what was decided, by whom, why, on what evidence and what
lost. "Owner" is the project owner. The sizes in D3, D4, D8 and D9 were
measured in November 2026 on one place of 193 tiles, levels 0 to 4.

## Decisions

### D3. Compression: meshopt
- **Decision:** tiles use EXT_meshopt_compression.
- **Why:** under gzip, no form without a mesh decoder fitted the 11.51 MB
  that place then took while keeping normals.
- **Evidence (gzip, all tiles):** without a decoder 13.78 MB (positions on a
  shared grid) and 16.42 MB (exact positions); meshopt 7.02 MB and
  10.38 MB. Meshopt unpacks the largest tile in under 1 ms.
- **Lost:**
  - Draco: 9.20 MB with exact positions, but about ten times slower to
    unpack, and it reorders vertices and faces.
  - No decoder plus Brotli: fits only where the host serves Brotli at a high
    setting (9.80 MB at the best setting, 12.27 MB at a middle one).
  - No decoder with normals dropped: 10.75 MB, but normals recomputed per
    tile are expected to show seams in the shading at borders (not tested).

### D4. The EXT version of the meshopt extension, not the newer KHR one
- **Decision:** EXT_meshopt_compression (version-0 codec).
- **Why:** the tools the validators are built on could not read the KHR
  version, so feature ids could not be validated. The KHR version would have
  saved about 0.13 MB.

### D8. Tags travel as feature ids
- **Decision:** `_FEATURE_ID_0` per vertex (the same id on all three
  corners of a triangle), with EXT_mesh_features and an
  EXT_structural_metadata table giving each id's key and material.
- **Why:** it survives the reordering compressors do, costs about 0.02 MB,
  and CesiumJS can pick by it.
- **Lost:** primitive `extras` (not machine-readable for viewers); a side
  array with one value per triangle (breaks when triangles are reordered).

### D9. Collision travels in `extras` and in a draft physics extension
- **Decision:** each collider node carries `extras.collision` (shape, layer,
  body) and the draft KHR_physics_rigid_bodies form, listed as used but
  never required.
- **Why:** the physics standards are drafts and may still change. Convex
  shapes reuse the drawn mesh's positions; the cost is under 0.1 MB gzip.
  The player builds its colliders from the extension
  (`player/src/tile.rs`).

### D11. Skirts are baked into the tiles
- **Decision:** the tiles hold their skirts; a reader builds none.
- **Why:** the tile then holds exactly what is drawn, and a general viewer
  shows the same thing as the player.

### D19. The contract is strict (2026-11-19)
- **Decision (owner):** standard 3D Tiles 1.1 with meshopt GLBs is the world's
  file format, and where a choice is open the stricter one is taken: an
  extension docs/TILES3D_FORMAT.md does not name is refused, used or
  required; so are an unknown attribute and collision data in a tile that
  does not collide.
- **Where it stands:** docs/TILES3D_FORMAT.md, Refused input, says which of
  these the build's reader refuses today.

### D22. One format, 16-bit quantization over the tile's rectangle, skirts on every edge (2026-12-03)
- **Decision (owner's words: "Switch, 16-bit + skirts"):** after PHP-223,
  tile positions use standard 3D Tiles mesh quantization
  (`KHR_mesh_quantization`), 16 bits, over each tile's own rectangle
  horizontally and its own height range vertically, as Cesium's quantized
  mesh does; aligned to the rectangle, never to each mesh's bounding box.
  The writer refuses anything below 16 bits. Skirts hang under every tile
  edge, not only where levels meet. Neighbours must agree on a shared
  side; matching the source to the bit is not asked, since cracks come from
  neighbours disagreeing, not from imprecision.
- **By:** owner, on PHP-223's report (confirmed independently twice).
- **Why:** rectangle alignment makes same-level neighbours match exactly
  horizontally; they differ by at most about 0.36 mm vertically at T0
  (measured, PHP-223 rect16), and the skirts hide it. At 14 bits the car got
  clearly worse (measured).
- **Lost:** 32-bit floats on a fixed step per level, counted from sea level.
  That capped the world's height range, and outside viewers drew it a few
  millimetres off.
- **The contract:** docs/TILES3D_FORMAT.md (Positions, Normals, Node tree
  and placement). A record's mesh (a building overhangs its tile) is quantized over
  the tile's rectangle grown by n whole tiles on every side, n the smallest
  that holds it; ground and water have n = 0. The rectangle's lattice stays,
  16 bits stay, only the span grows.

### D23. A world with no drivable road starts on foot (2026-12-03): withdrawn
- **Was (owner, 2026-12-03, PHP-218 item c):** a staged build with no
  drivable road (the survey stage, roads left out) named one walking start
  at the middle of its start cell.
- **Withdrawn (owner, 2026-12-04, "Delete, keep shots"):** the stages demo
  and staged builds are deleted; the player explores the finished world.
  Every build draws its roads, so every world's starts are its car starts,
  one per start cell; a start cell with no vehicle road the car may use is
  refused by name (`pipeline/build-slice.mjs`), never given a walking start.
  The format stays strict: every world has a start.

### D24. Decks are cut on the tile's sides, as the ground is (2026-12-03)
- **Decision (owner, 2026-12-03, PHP-218 item b):** the build cuts deck
  pieces at tile edges the same way as ground: n = 0 like ground, no format
  change, no snapping. Decks only; buildings and street objects stay as they
  are (D26: cut surfaces, keep objects).
- **By:** owner; applied by php-218-dewhfm: `pipeline/lib/decks.mjs`
  `clipSolidToRect` cuts each meshed piece to every T0 tile it lies in (a
  point on a side put exactly on it), the build ships each part with its
  tile; the writer refuses decks outside the tile's rectangle, as ground and
  water (`tiles3d-write.mjs` INSIDE_RECT; only ground and water have skirts
  and are compared on shared sides). Tests first: tests/deck-clip.test.mjs,
  tests/tiles3d-write.test.mjs, each with a break caught.
- **Why:** pieces cut at station rows and quantized over a tile grown by
  one tile left cracks of about 3 mm between neighbouring tiles' pieces at
  a shared row (measured: F1rLong, one piece ending at x 191.9985 m, the
  next starting at 192.0015 m). Cut on the side, both tiles hold the same
  points there (q = 0 and 65535).
- **Measured after it:** structure-build 29 of 31 (was 23 of 31); the two
  left: A1-53's rows 1.1 to 1.2 mm from the build's own against its 1 mm
  (the 16-bit plan step at n = 0, about 1 mm on a 66 m tile), and A1-01's
  walk 0.02 mm higher when the road is raised (one decks node per tile, its
  heights quantized over the node's own range).

### D25. Shared tile sides are identical, as in quantized-mesh terrain (2026-12-03)
- **Decision (owner's words: "do what Cesium's quantized-mesh terrain
  does"):** every tile is cut at its sides; a point on a side lies exactly on
  it; same-level neighbours share identical side points; skirts on every
  tile hide what is left between levels. The build makes each shared side
  identical in both tiles; the writer and the format do not change.
- **Between blocks built apart (2026-12-26):** both have the same points on
  the side, at heights that may differ by 1 cm, in T3 and T4 by the level's
  vertical tolerance (docs/WORLD.md, Building in blocks): each grades a road
  by what it knows of the roads beyond. Measured over fifteen blocks: 0.5 mm
  in T0, 2 mm in T3 and T4, and one point of 26 cm in T4. Inside a block
  nothing changes.
- **By:** owner, on PHP-218's downtown review (two T3 sides, 15/10486/23262
  east and 15/10487/23262 north, 781 mm and 670 mm apart).
- **Cause (measured, PHP-218):** a ground point the build kept a few
  millimetres inside a side, within half the tile's 16-bit step (the side's
  length / 65535, about 9 mm at T3), is stored on the side by the writer's
  rounding; the neighbour has no point there. The build's own ground check,
  before the writer, found no T-junction.
- **How (mine, PHP-218, for the lead):** such a point is kept more than
  half a step off the side, at the nearest whole millimetre (since
  2026-12-05 the writer's own keep-off, below), its height
  kept (`pipeline/lib/tile-sides.mjs` offSides); a point on a side never
  moves (its neighbour has it there). Chosen over putting it on the side
  in both tiles because it touches one tile only, and the move (at most
  half a step plus a millimetre: about 5 mm at T3, 10 mm at T4) is the size
  of the writer's own rounding. Downtown's T3 sides have strips 1 to 4 mm
  wide along them (measured: points 1, 2 and 4 mm in on one line; two
  points 4 and 2 mm in on a slant, under a sliver reaching 24 m along the
  side), so where a move folds or flattens a triangle, two of its corners
  now on one line along the side less than a step apart become one point
  and the triangles between them are dropped (an edge collapse, as a
  simplifier does; the writer's rounding would put them at the same or the
  next q anyway). The build refuses any other fold, a moved point whose
  height is more than the level's vertical tolerance off the old ground
  where it lands, and new ground anywhere more than that tolerance off the
  old: **the strip between the side and the moved point is ground like any
  other** (the lead, 2026-12-03, deciding the strip this entry first left
  out). In a block's build, a neighbour's far tile, of which it holds only
  the cells round the block, is not judged: the join leaves it out, and the
  neighbour's own build judges the whole tile (2026-12-29). Both grounds are flat on each piece where an old and a new triangle
  overlap, so they are compared exactly at each piece's corners (a corner
  of either inside the other, and where their edges cross). Snapping the
  point onto the side in both tiles instead was not chosen: every tile of a
  level would have to be meshed before any is written, so each neighbour
  could split its side at the point, and the side's line there stands
  about 0.9 m off the ground a millimetre in (downtown, measured), so one
  of the two tiles' ground would move as far either way. Side points were already locked at
  every level (meshoptimizer's LockBorder is the idea): T0 to T2 are meshed
  in one partition on one set of shared borders, T3 and T4 each in one per
  level with every block a group of the same cells
  (`pipeline/lib/slice.mjs` sharedBorders, keep and wet).
- **Root cause and fix (PHP-218, measured; the lead, 2026-12-03: fix it at
  the cause, keep the refusal as the guard):** downtown's strips were the
  mesher's own points. A T3 tile's shared border is simplified at the
  level's own tolerance (0.8 m), the tolerance its inside is held to, so
  where the border dropped a survey edge's crossing the inside cannot meet
  0.8 m near the side, and the mesher halves that survey edge towards the
  side down to whole millimetres (docs/SHAPES.md, The bound): points 4, 2
  and 1 mm in on survey rows (15/10486/23262 west side, rows −463000 and
  −468000; east side 6, 3 and 1 mm on rows −40000 and −44000), all
  `terrain`, no layer vertex within 6 mm of a cell line. It stopped in a
  band of 2 mm, where the bound is twice the tolerance: a band chosen when
  tiles kept whole millimetres, inside T3's half step (about 4.6 mm). The
  fix is in the mesher (`pipeline/lib/far-mesh.mjs`): the band is the
  tile's keep-off distance where that is wider than 2 mm (the same one
  offSides uses), and no point is added in it, the halving stopping at its
  edge. No tolerance changed; the band of twice the tolerance is wider (5
  mm at T3, 10 mm at T4). offSides and the strip check stay, as the guard.
- **One definition of a side (2026-12-05, the joined place: two T3 sides
  refused, gaps 398 and 407 mm on steep ground; the lead, after the
  on-track check):** the keep-off was floor(half a step) + 1 mm from the
  build's rectangle, but the writer measures from the tile's true lines (up
  to 0.5 mm inside or outside that rectangle's sides), and the stage held
  positions as 32-bit metres (up to 0.12 mm off at 2 to 4 km from the
  origin, 3.9 mm at 32 to 64 km), so a kept-off point could still be stored
  on the side in one tile only. Now the stage is 64-bit (a whole
  millimetre reaches the writer unmoved), the writer puts a point on a side
  only where its coordinate is the rectangle's line, compared exactly (no
  allowance), and the keep-off is the writer's own, per side
  (`tiles3d-write.mjs` keepOffMm: the fewest whole millimetres its
  quantizer stores off that side, from the tile's true lines), carried to
  the mesher's band (each quarter and group's `keepOff`, `slice.mjs`
  buildQuarters) and to offSides. Not chosen: widening the keep-off by half
  a millimetre (it moved points that needed no move and folded a triangle
  at T0, and missed the 32-bit error); quantizing from the rounded
  rectangle (it would make the build's rounding the format, and readers
  decode by the address); cutting on the true lines (the build's meshes are
  whole millimetres).
  2026-12-05: the owner's meaning (his words): "we have a standard. We are
  following and we need to keep following that standard". The sentence
  'the writer and the format do not change' above is our paraphrase, not
  his words. The format is unchanged; the writer's on-side test is exact
  now that the stage is 64-bit, and it owns the keep-off (keepOffMm).
- **Guard:** the build refuses a world tree whose same-level neighbours
  differ on a side, naming both tiles, the side and the gap, before
  writing it (refuseDifferingSides, on tiles3d-write.mjs sideMismatches);
  before, it counted them and wrote the tree. Since 2026-12-24 it compares
  heights too: until then it asked only for a point at the same place, and a
  tile lifted a metre passed. Where both have a point, its ground, and
  its water, may each differ by the two tiles' height rounding, no more.
- **Sides beside cells not built (2026-12-04, the island and the 41-cell
  downtown, refused 12 and 2 sides):** a T3 or T4 tile is a block of cells
  and ships only its built ones (build-slice.mjs: a block's cells not built
  are "pad", meshed and dropped), so where its cell is built and the facing
  cell is not, its side points have no partner: the edge of the built
  world, not a crack (measured on cut-downs of both: every unpartnered point
  lay there, every point where both cells are built had its partner, cell
  corners included). The check compares a side only on the stretches where
  the cells on both sides are built, ends included, and refuses a point over
  its own tile's cells not built; it reads which cells are built from the T2
  tiles it is given (one rule at every level: a T0 to T2 tile lies in one
  cell). Not chosen: shipping ground over cells not built (it would pop away
  on refining, and the water mask is 0 there), skipping a side whose cells
  differ (that drops its built stretch too), a list of built cells beside
  the tiles (a second record of what the T2 tiles say).
- **The contract:** docs/TILES3D_FORMAT.md, What is cut at a tile's sides.

### D26. Cut surfaces, keep objects (2026-12-03)
- **Decision (owner's one rule: "cut surfaces, keep objects"):** anything
  continuous across tiles (ground, roads, water, bridge decks) is cut at
  tile sides; separate objects (buildings, street objects) stay whole in one
  tile.
- **By:** owner, PHP-218.
- **The contract:** docs/TILES3D_FORMAT.md, What is cut at a tile's sides.

### D27. Tiles widen toward the poles, in bands (2026-12-31)
- **Decision:** a tile's width in degrees doubles where it would be narrower
  than about half its height: from 60.47°, 75.94° and 82.97°.
- **Why:** a T0 tile was 60 x 76 m at 38° but 26 x 77 m at 70° and 8 x 77 m
  at 84°, so the same ground took up to ten times the tiles.
- **By:** owner, over a cube grid such as S2. A cube has one rule for the
  whole planet, but changes every address, and its tiles are skewed: corners
  of 69° and 111° at 37.8° N, 122.4° W. In bands every address, file and byte
  below 60.47° stays.
- **The lines are lines of level 7**, where an index page of the tree begins:
  each widened level-7 tile is a root with its own files, so an implicit
  quadtree needs no exception inside it. 60.47° is the first such line past
  60°.
- **The format version stays 13.** A world with no tile past 60.47° is byte
  for byte what it was, so players and worlds of before and after open each
  other. A world with tiles there needs a player with this rule: an older one
  refuses the whole world at the first root it does not know, so that player
  has to be out before the first such world. A tile addressed the old way
  there is refused by name.
- **Not in it:** the polar caps. The builder's local plan still ends at 84°.
- **The contract:** docs/TILES3D_FORMAT.md, The grid.
