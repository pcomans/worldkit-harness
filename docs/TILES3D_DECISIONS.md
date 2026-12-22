# 3D Tiles experiment: decision log and open questions

> Historical record. The addressing and launch examples here are obsolete. Use [WORLD.md](WORLD.md) for current commands and addresses.

A running record for the experiment on branch `experiment/3d-tiles-loader`:
can the game load a standard OGC 3D Tiles 1.1 tileset (tileset.json + GLB
tiles) as its streamed world format, on desktop and in the single-threaded
web export. Newest entries go at the bottom of each list. Numbers are for
the sample place (193 tiles, levels 0 to 4) unless stated.

Related documents: `docs/TILES3D_FORMAT.md` (the file contract),
`docs/TILES3D_LOADER.md` (the loader), `game/addons/meshopt_decoder/`
(native decoder). The converter (`tools/tiles3d/`) was deleted on
2026-12-03 (PHP-218): the build writes the world tree itself
(`pipeline/lib/tiles3d-write.mjs`); entries naming it are history.
Entries about the web worker route (`Tiles3DJsFiles`, `tiles3d_glue.js`,
`tiles3d_worker.js`; deleted 2026-12-03) are history too.

How to read an entry: **Decision**, who made it, why, the evidence, and
what lost. "Owner" is the project owner; "orchestrator" is the session that
ran the experiment; "tile side" is the session that owns the tile format.

## Decisions

### D1. Approach: research first, then build one route (2026-11-18)
- **Decision:** read Godot's source and check libraries before building;
  then build the route the evidence favoured, spiking only what stayed open.
- **By:** orchestrator proposed three approaches (bake-off of all routes,
  direct reader at once, stock reader first); owner accepted the narrowed
  recommendation after the research came back.
- **Why:** the research answered most of what a full bake-off would have
  measured. Only the web decoder hand-off was still open, so only that was
  spiked.

### D2. Read the GLB ourselves; do not use Godot's GLTFDocument
- **Decision:** the game reads tiles with its own GDScript GLB reader.
- **By:** orchestrator, accepted by owner.
- **Why:** Godot 4.7.2's reader loads one tile in one call that cannot be
  split across frames, ignores primitive-level `extras` and feature-id
  attributes, and reads no collision layer from any physics extension.
- **Evidence:** source reading at the 4.7.2 tag. First in-game timings:
  largest step about 9 ms against 15.5 ms for today's loader (desktop, not
  yet a benchmark).
- **Cost, stated plainly:** this is our own reader for a standard file. It
  reads what `docs/TILES3D_FORMAT.md` lists and nothing else; a tileset from
  another producer would not load.
- **Correction recorded:** the earlier finding that Godot's position
  re-pack cannot be switched off from scripts was wrong. Import flag
  `IMPORT_FLAG_FORCE_DISABLE_MESH_COMPRESSION` (64) switches it off. That
  did not change the decision, because the other limits remain.
- **Lost:** a GDScript GLTFDocumentExtension (route a). It could handle
  quantized tiles and exact positions, but not frame slicing, tags or
  collision layers.

### D3. Compression: meshopt
- **Decision:** tiles use EXT_meshopt_compression.
- **By:** orchestrator, on measurements; owner agreed Draco is unsuitable.
- **Why:** under gzip, no variant without a mesh decoder fits the 11.51 MB
  budget while keeping normals.
- **Evidence (gzip, all tiles):** no decoder, exact positions 16.42 MB; no
  decoder, shared grid 13.78 MB; meshopt, exact positions 10.38 MB;
  meshopt, shared grid 7.02 MB. With full collision data the converter's
  final figures are 10.18 MB (exact) and 6.84 MB (grid). Meshopt unpacks
  the largest tile in under 1 ms.
- **Lost:**
  - Draco: 9.20 MB with exact positions, but about ten times slower to
    unpack and it reorders vertices and faces.
  - No decoder plus Brotli: fits only if the host serves Brotli at a high
    setting (9.80 MB at the best setting, 12.27 MB at a mid setting). The
    budget is in gzip. See Q4.
  - No decoder with normals dropped: 10.75 MB, but normals recomputed per
    tile are expected to show shading seams at borders (not tested).
  - A meshopt decoder written in GDScript: estimated tens of seconds for
    the whole place.

### D4. Use the EXT version of the meshopt extension, not the newer KHR one
- **Decision:** EXT_meshopt_compression (version-0 codec).
- **By:** orchestrator.
- **Why:** the tools the validators are built on cannot read the KHR
  version yet, so feature ids could not be validated. The KHR version would
  save about 0.13 MB.

### D5. The position requirement is "neighbours agree", not "identical to today's values"
- **Superseded** by D22 (2026-12-03): shared points are no longer bit-exact; same-level neighbours match exactly horizontally, within 0.36 mm vertically, under skirts.
- **Decision:** neighbouring tiles must produce bit-identical positions on
  shared borders. Matching today's exact values is not required.
- **By:** owner (challenged the original criterion); the tile side's note
  states the same as agreed with the owner.
- **Why:** games do not need millimetre accuracy; cracks come from
  neighbours disagreeing, not from imprecision.
- **Note:** this replaces the "identical bit for bit to the source data"
  criterion in the original brief. The `exact` encoding still meets the
  original criterion, so both are measured.

### D6. Produce two position encodings: `exact` and `grid`
- **Superseded** by D22 (2026-12-03): one encoding, 16-bit quantized.
- **Decision:** the converter writes both; the loader reads both.
- **By:** orchestrator.
- **Why:** `exact` meets the original criteria today. `grid` is where the
  format is heading and is about a third smaller.
- **Evidence:** `exact` matches today's tiles in all 193 tiles (1.6 million
  triangles, with tags). `grid`: 0 border failures across about 250,000
  shared vertices in the files, and 0 of about 34,000 checked in the built
  meshes.

### D7. Grid steps, and a metre grid for the experiment
- **Superseded** by D22 (2026-12-03): no world step; 16 bits over each tile.
- **Decision:** horizontal step 2^-7 m for levels 0 to 2 (one step, because
  they share border points), 2^-6 m at level 3, 2^-5 m at level 4; height
  2^-9 m; each kind of node (ground, buildings, and so on) has its own
  whole-number offset.
- **By:** tile side supplied the constraints; orchestrator applied them.
- **Why a power of two:** a decimal step (0.001 m) does not round-trip in
  32-bit floats; a power-of-two step is exact.
- **Why a metre grid here:** the tile side's proposed cell grid is not
  approved yet. The tile side says sizes and load behaviour carry over. See Q3.
- **Known cost:** snapping finished meshes flattens about 1,700 and flips
  about 280 of 1.1 million level-0 triangles. See Q2.

### D8. Tags travel as feature ids
- **Decision:** `_FEATURE_ID_0` per vertex (the same id on all three
  corners of a triangle), with EXT_mesh_features and an
  EXT_structural_metadata table giving each id's key and material.
- **By:** orchestrator.
- **Why:** it survives the reordering compressors do, costs about 0.02 MB,
  and CesiumJS can pick by it. Today's format groups triangles by palette
  entry, so there was never an id per triangle to preserve.
- **Lost:** primitive `extras` (not machine-readable for viewers); a side
  array with one value per triangle (breaks when triangles are reordered).

### D9. Collision travels in `extras`, mirrored in a draft physics extension
- **Decision:** each collider node carries `extras.collision` (shape, layer,
  body), plus the draft KHR_physics_rigid_bodies form, listed as used but
  never required.
- **By:** orchestrator; layout chosen by the converter agent.
- **Why:** both physics standards are drafts and Godot reads layers from
  neither, so the loader must map them itself either way. Convex shapes
  reuse the drawn mesh's positions; the cost is under 0.1 MB gzip.

### D10. The converter has its own GLB writer
- **Superseded (2026-12-03, PHP-218):** the converter is deleted; the
  build's own writer (`pipeline/lib/tiles3d-write.mjs`) writes the GLBs.
- **Decision:** write GLBs directly on the meshopt library, not through the
  general glTF toolkit used in the research.
- **By:** converter agent (a deviation from its brief, accepted).
- **Why:** the toolkit forced positions into quantization, misaligned the
  feature table, and could not share accessors between drawn meshes and
  collision hulls.

### D11. Skirts are baked into the tiles
- **Decision:** the tiles contain the skirts the game builds today; the
  loader builds none.
- **By:** converter agent.
- **Why:** the tile then holds exactly what is drawn, and a general viewer
  shows the same thing as the game.

### D12. Decoder: native extension on desktop; both web routes built
- **Decision:** desktop uses a small native extension wrapping the meshopt
  decoder (C++; the decoder is upstream code, the wrapper is ours). On web
  the loader supports both a native extension and a JavaScript worker,
  switchable at run time. The choice between them is open: see Q1.
- **By:** orchestrator; owner asked whether one code base could serve both
  platforms.
- **Evidence:**
  - Native on web works without special headers. It adds about 1.3 MB gzip
    to the engine download, about 140 ms to start, needs a different export
    template and a build toolchain pinned to Godot's version.
  - JavaScript worker: about 8 KB, runs on today's export, 0.5 ms worst
    blocking per tile, and avoids about 100 ms per tile that Godot's own
    downloader adds on web.
  - Both give byte-identical output.

### D13. Tile selection by the tileset's error values
- **Decision:** a tile refines while the viewer is nearer than 1125 times
  its `geometricError`. A "rings" mode reproduced today's rule exactly; it
  was deleted on 2026-11-20 (D21).
- **By:** orchestrator; implemented by the loader agent.
- **Why:** the brief asks for selection by the tileset's tree and error
  values. Today's ring distances are almost exactly 1125 times the error
  values, so one threshold reproduces today's behaviour.
- **Difference from today:** level 0 switches in at about 169 m, not 160 m,
  and the hysteresis bands differ. See Q7.

### D14. Grid positions are decoded to floats on the CPU
- **Decision:** the loader converts grid integers to 32-bit float positions
  before building meshes, using bulk operations with no per-vertex loop.
- **By:** loader agent.
- **Why:** collision needs world-space faces and Godot's concave shapes
  take no non-uniform scale; the tests can read exact bits back.

### D15. Not porting the cesium-native add-on to web
- **Decision:** route e is rejected.
- **By:** orchestrator.
- **Why:** cesium-native builds for web only with threads and other
  features the single-threaded export cannot use; a port is weeks of work
  and would still not carry our tags or collision layers.

### D16. Scale-up test set aside
- **Decision:** the idea of repeating a few tiles over a large area and
  deploying it is not part of this experiment.
- **By:** owner (the question was meant for another session).
- **Recorded for whoever takes it up:** repeated tiles need unique
  addresses or the browser cache hides network cost; a single tile list
  does not scale to the whole world; any deploy needs the owner's explicit
  go-ahead.

### D17. Working rules applied throughout
- Godot runs headless only. `tools/shot.mjs` is not used because it opens
  a window.
- Nothing is pushed, uploaded or deployed. Built binaries are not in git.
- Generated data, logs and reports stay outside the repository.

### D18. Stop after the benchmark and review (2026-11-18)
- **Decision:** the session stops once the running agents report. The
  review fixes, the drive-roughness investigation and a re-measure are not
  started.
- **By:** owner.
- **State at the stop (measured, medians):**
  - Download, gzip: today 11.51 MB; `exact` 10.19 MB; `grid` 6.86 MB.
  - All tiles built back to back, total: desktop 1179 ms (`exact`) against
    2586 ms today; web main thread 1537 ms (JavaScript worker) and 1823 ms
    (native extension) against 3049 ms today.
  - Largest blocking step, same benchmark, measured the earlier
    benchmark's way: desktop 19.8 ms against 24.4 ms; web 27.7 ms
    (JavaScript worker) and 33.0 ms (native extension) against 32.9 ms.
  - In the game, cold start to fully loaded: desktop about 380 ms against
    763 ms; web about 1440 ms (JavaScript worker) and 1770 ms (native
    extension) against 2400 ms.
  - Memory: desktop 87 MB against 103.5 MB in the load benchmark; web peak
    the same or lower.
  - The largest step in the new loader is always adding a level-0 ground
    shape to the shared collision body.
- **Bears on Q1:** the JavaScript worker is faster than the native
  extension on web on every measure, and needs no hosting change.

### D20. Second review round: strictness and failure rules (2026-11-20)
- **Decisions** (the stricter where the docs left room; see Q22 for the
  findings):
  - Every value read from a tile's JSON is type-tested before it is
    compared or used; a key present with `null` is a key with a wrong
    value, not an absent one.
  - Each accessor serves exactly one role, each sits in a view of its own
    from its start (hull indices share views, without overlap), no
    accessor or mesh is unused, no two views cover the same bytes, views
    and compressed data start on multiples of 8 bytes, accessor offsets on
    multiples of their component size.
  - Duplicated mesh nodes or primitives are refused (a mesh drawn by two
    nodes; an accessor in two roles); a renamed or doubled kind node and a
    misnamed mesh node are refused.
  - A building missing some of its hulls cannot be told (the format names
    no building): a buildings mesh node needs at least one hull. A barrier
    mesh node needs one hull per box (twelve triangles), each of eight
    points.
  - Decoded sizes are capped before allocating: buffer 1 at 16 MiB (the
    largest tile of the two built places decodes to 0.93 MB: about 17
    times), each compressed view at what its codec can produce from its
    data (64, 12 and 4 times; the sample's largest are 62, 6 and 2), and the
    codec's first byte checked; natively and in the web worker.
  - Stalls: a tile request fails when no bytes come for the
    stall time while nothing else of its worker (or, natively, of the
    loader) progresses; only that tile fails; each retry may stall twice as
    long. **Added 2026-11-21:** and one time limit in all per request,
    every backend (`SliceFiles.limit_s`: 6 stall times, doubled each
    retry), so a download that keeps trickling bytes ends too (it held
    loading for ever before). A worker that does not answer a ping for the stall time is hung
    and replaced. Restarts: 4, one given back every 16 tiles delivered. The
    stall time is the option `stall-timeout-s`, else tileset.json's
    `stall_timeout_s`, else 20 s.
  - A refused tile is fetched once more past any cache, then fails for
    good. **Changed 2026-11-21 (owner: "these need to fail loudly for
    now"):** a level-0 tile that fails for good (refused twice, or not
    arrived) fails the place, at load time and after: the loader stops,
    the failure is logged and printed with the tile's key and reason
    (`TILES FAILED: the place did not load: ...`), the ground is never
    ready and the place never counts as loaded, and the game holds the
    cars and the player and shows the reason. No slab, no made-up ground,
    no further retry. Before, the place loaded around it with a red box
    and no collision, and a car fell through (and, with the start on that
    tile, was put back there again and again). Rule after loading (the one
    rule, chosen as the simplest, kept until the owner decides): the same
    stop, saying "while playing, a level-0 tile failed ..."; the alternatives are holding the
    car only near the hole, or walling it. The rule is one function
    (`WorldLoader._stop_place`) and the same in the WHFM loader, which
    before waited for "loaded" for ever. Tiles of other levels that will
    not come: logged as an error, listed and a red box; the place goes on.
    A start that cannot fetch tileset.json or world.json (also a request
    that will not start) stops the place the same way (before: a silent
    wait), and so do an index that is not a JSON object, an unknown
    `--start` cell (before: the default start, silently) and a car start in
    no level-0 tile (before: loaded over nothing), in both loaders. A tile
    build past `SliceFiles.BUILD_LIMIT_S` of build time fails as a refused
    tile (before: a silent hang).
  - A tile's JSON chunk is capped at 4 MiB (the largest of the built
    place's 772 tiles is 546 KB), checked before it is copied or parsed,
    natively and in the web worker (2026-11-21; a 40 MB one was accepted);
    `tests/tiles3d-limits.test.mjs` pinned the two values to one (removed while web is postponed: game/README.md, Tests, Web is postponed).
  - `convert.mjs --no-collision` writes `collision: false` into the
    tileset's metadata and the game refuses such a tileset whole: the
    reader's rule (level-0 tiles carry collision) is the right side; the
    option's output is for measuring sizes only.
  - On the web worker route the worker checks triangle index and feature
    id ranges (fast in JavaScript, off the game's thread) and the game
    skips its own bulk checks of those for packages.
- **By:** the session fixing the second review's findings.

### D19. The loader refuses what the contract does not allow (2026-11-19)
- **Decision:** the owner made standard 3D Tiles 1.1 (meshopt GLB) the
  game's file format on condition that the review's fixes (Q16) are done;
  they were done on `world/loader-fixes`. Where the docs did not settle a
  choice, the stricter one was taken:
  - extensions: any not named in docs/TILES3D_FORMAT.md is refused, used
    or required (glTF would let a reader ignore an unknown used one; the
    contract says none occurs);
  - an unknown material name refuses the tile (it was drawn as terrain
    with an error);
  - drawn vertices outside the tile's bounding volume (2 mm) refuse it
    (the contract defines the box from those vertices);
  - collision data in a tile that does not collide, a drawn ground, water,
    pieces or decks mesh node without its collision, and drawn buildings
    or barriers without hulls refuse it;
  - `COLOR_0` outside pieces and decks, any attribute beyond the
    contract's, `normalized` other than the contract's, and a hull of
    fewer than four points refuse it;
  - on the web the tileset address must be a page-relative path; tile
    URIs must be relative and inside the tileset's directory;
  - a place without a car start starts in the middle of its level-0 tiles
    (not refused): the owner's condition was that it load and say so.
- **By:** the session fixing the review findings, on the owner's brief.
- **How the checks stay cheap:** range checks of indices and feature ids
  run without per-value loops (`Tiles3DGlb.all_below`: byte shuffles into
  floats and two exact transforms; triangle indices inside the shuffle that
  already widens them; feature ids once per tile); the bounds come free
  from the meshes' AABBs; finiteness is one transform; buffer views are
  checked in one pass a tile. Hull indices (few) and 32-bit indices (never
  in the data) are checked by loops. What they cost: see Q21.

### D21. Integration: one selection rule, undersides by the loader's rule, honest tests (2026-11-20)
- **Decision:** on `world/integration`, after merging `world/loader-fixes`
  and `main` (bus roads, test honesty, buildings over streets):
  - **One selection rule.** "rings" is deleted: the option
    (`--tiles-select`, `?select=`), its code, and the tileset property it
    alone read (`level_ring_m`). The format is version 2 (a removed
    property bumps it, as docs/CHUNK_FORMAT.md does); the loader refuses 1
    (a loader test section checks it). Within version 2, before anything
    was kept on it, `level_hysteresis_m` (five values, one read) became one
    `draw_hysteresis_m`. `tiles3d_select_test` checks the one rule alone:
    no hole, nothing doubled, and every drawn tile where the rule puts it.
    The threshold and hysteresis options refuse a value that is not a
    positive number (a typo read as 0 never refined, silently).
  - **Undersides by one rule.** main's passages made the WHFM loader draw
    buildings' undersides at levels 0 and 1; the converter drew none, so a
    tileset left a raised base or a passage's slab open from below. Both
    now ask `WorldLoader.draws_undersides(level)`; `Whfm.build_buildings`
    has no default, so every caller (the test rig too) says which.
    whfm_test pins the rule's values; `openings_test` checks, at every
    passage drawn with an opening, that the way is open at street level
    and that wherever a building collides over it its underside is drawn.
  - **One grid decode.** The loop the grid decode fell back to for
    offsets at or below −2^23 steps is gone: the converter and the loader
    refuse such offsets (a place more than 65 km from its origin), and the
    refuse test checks the one decode's bits at the range's ends.
  - **The tiles tests report through main's `test_run.gd`**: without their
    arguments they fail ("not run") instead of printing SKIP and exiting
    0; a crash, a hang or an error logged fails them, except an error a
    case names and checks (the loader test's refusals; the refuse test's
    one JSON parse error; the fuzzing's decoder error on an undecodable
    view). (A first version took every error in the refuse test and the
    fuzzing as expected; the review caught it.)
- **By:** owner's brief (one way to do each thing; a check that did not
  run fails); carried out by the integration session.
- **Why no "rings":** no test or decision needed it: it existed to compare
  the two loaders like for like (D13). The difference it showed is Q7.
- **Evidence (the 193-tile place with passages, converted from its existing
  build):** at the 56 drawn passages through buildings, the tileset and the
  WHFM place agree point for point: open at street level at all 56,
  covered with a drawn underside at the same 45 (the ceiling height the
  same to a millimetre); converted without the undersides, 0 of the 45
  drawn, and the compare test fails on every level-0 and level-1 tile with
  an opening. In `grid` 43 are covered at the point (3 WHFM ceilings
  missing and 1 extra by the review's probe: the points lie on the
  ceilings' edges, Q23). Verify, both validators and the
  compare test's (a), (b) and (d) pass on all four variants; its (c)
  fails in `grid` (Q23).

### D22. One format, 16-bit quantization over the tile's rectangle, skirts on every edge (2026-12-03)
- **Decision (owner's words: "Switch, 16-bit + skirts"):** after PHP-223,
  tile positions use standard 3D Tiles mesh quantization
  (`KHR_mesh_quantization`), 16 bits, over each tile's own rectangle
  horizontally and its own height range vertically, as Cesium's quantized
  mesh does; aligned to the rectangle, never to each mesh's bounding box.
  The writer refuses anything below 16 bits. Skirts hang under every tile
  edge, not only where levels meet. Retired: D5's bit-exact shared points,
  the biased float32 2^23+q encoding with its fixed per-level steps and its
  decode from the address alone, and the 2^-9 m height step.
- **By:** owner, on PHP-223's report (confirmed independently twice).
- **Why:** heights counted from sea level in 2^23 steps capped the world's
  height range, and outside viewers draw that encoding a few millimetres
  off. Rectangle alignment makes same-level neighbours match exactly
  horizontally; they differ by at most about 0.36 mm vertically at T0
  (measured, PHP-223 rect16), and the skirts hide it. At 14 bits the car got
  clearly worse (measured).
- **Unchanged:** the halving grid, one implicit world tree with `w/` and `e/`
  templates, the per-tile Earth-centred placement, error halving, materials,
  instancing, one loader, deleting the converter and WHFM.
- **The contract:** docs/TILES3D_FORMAT.md version 3 (Positions, Normals,
  Node tree and placement). Reading added there (PHP-218, mine, for the
  lead): a record's mesh (a building overhangs its tile) is quantized over
  the tile's rectangle grown by n whole tiles on every side, n the smallest
  that holds it; ground and water have n = 0. The rectangle's lattice stays,
  16 bits stay, only the span grows.
- **Supersedes:** D5, D6, D7; Q2 and Q3 are settled by it.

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
  out). Both grounds are flat on each piece where an old and a new triangle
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
  before, it counted them and wrote the tree.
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

## Open questions

### Q1. Which decoder route on web?
- **Options:** native extension (one code path; heavier engine download and
  build setup) or JavaScript worker (lighter and faster to fetch; a second
  code path of about 125 lines).
- **Waiting on:** the benchmark; then the owner's choice.
- **Orchestrator's lean:** JavaScript on web.

### Q2. Ship `exact` or `grid`, and where does snapping happen?
- Snapping finished meshes flips and flattens a small number of triangles,
  and driving on `grid` is slightly rougher (higher peak in vertical jolts).
- The tile side says snapping belongs in the step that cuts the ground into
  tiles. That work is not started.
- **Waiting on:** owner and tile side.

### Q3. Metre grid or cell grid?
- The tile side proposes whole-number steps across the plus-code cell; not
  approved yet.
- On a cell grid a standard reader could differ by about 0.1 mm between a
  level-1 and a level-2 tile (reasoned, not tested). Our reader places
  points from the whole numbers, so it would not.
- **Waiting on:** owner's approval of the tile side's design.

### Q4. Which compression does the hosting apply to tile files?
- Not known whether tile files are served with gzip or Brotli, or at what
  setting. All budgets so far are in gzip.
- **Waiting on:** a check of the real hosting.

### Q5. Benchmark and independent review
- Running at the time of writing: load time, largest blocking step and
  memory against today's loader, desktop and both web routes; and a review
  of the whole branch by an agent that did not write it.

### Q6. What does whole-world scale need?
- A rule-based tile index (implicit tiling) in place of one list, and
  re-centring the origin as the player moves. Neither is built here.
- Tiles local to their own cell. Today a grid tile's offsets count steps
  from the place's origin, and the loader refuses (the converter does not
  write) a tile reaching more than about 65 km west or north of it, or
  about 131 km east or south, at the horizontal step of levels 0 to 2
  (docs/TILES3D_FORMAT.md, Grid positions). A world in one place-origin
  tileset would hit that. The limit goes away only if tiles become local
  to their own cell, as world decisions 2 (positions in steps across the
  cell) and 3 (each tile's mesh local to the tile, a moving origin) in
  docs/WORLD_OF_CELLS_DECISIONS.md require; it stays until stages 2 and 3
  actually write tile-local frames.

### Q7. Is the changed level-0 switch distance acceptable?
- About 169 m by error values against 160 m by the WHFM loader's rings,
  with a narrower hysteresis band. Fixable by changing level 1's error
  value in the tileset (the "rings" mode that could also have kept it was
  deleted, D21).

### Q8. Tall buildings on the grid
- 59 of 185 tiles with buildings use a coarser height step for the
  buildings node because of towers over 126 m. Acceptable, or should tall
  buildings be stored differently?

### Q9. Draft standards
- KHR_physics_rigid_bodies and EXT_mesh_features are still drafts and may
  change. The loader depends only on `extras` for collision.

### Q10. Paths the data never exercised
- 32-bit indices, 16-bit feature ids, a kind split over several mesh
  nodes, more than one car start.

### Q11. Problems in existing tests, found in passing
- A buildings test fails on the base commit. A tunnelling check does not
  run on the sample place and still reports no failures.

### Q12. Upstream Godot work
- An open Godot pull request (120205) adds meshopt, Draco and quantization
  to the built-in reader. If merged, the native extension may become
  unnecessary; it would not fix frame slicing, tags or collision layers.

### Q13. Not measured
- Phones and slower machines. Behaviour in a background browser tab.

### Q14. Upkeep if the native web route is chosen
- The web toolchain must match Godot's exact version and be re-pinned when
  Godot's templates move. A first headless import with any such extension
  crashes once on exit (an engine bug; workaround in the addon's README).
  How release builds obtain the binaries is not decided.

### Q15. Smaller still?
- Dropping stored normals would bring `exact` to about 7.7 MB, at the risk
  of shading seams. Not pursued.

### Q16. Review findings (fixed 2026-11-19 on `world/loader-fixes`, except where open)
An independent review of the branch found no blockers for our own tiles,
and these items. Each is marked with what was done and the test that shows
it; the tests are listed in docs/TILES3D_LOADER.md, Tests.
- **Fixed: tile contents were not checked against themselves** (indices
  past the vertex count, data shorter than declared, and more); such a tile
  could count as built. The reader now refuses a tile that breaks the
  contract in any way it reads (D19 lists the checks), and the loader
  places nothing of a refused tile, lists and counts it and draws a red
  box. (Corrected in the second round: the first round's claim "38 ways
  on all four variants" overstated it; some cases did not apply to every
  variant. See Q22 for the current per-variant count.) Tests:
  `tiles3d_refuse_test.gd` corrupts a real tile 38 ways
  (truncated, bad chunks, unknown required or used extensions, missing,
  mistyped and short accessors, counts that differ, indices and feature
  ids out of range, non-power-of-two, negative or missing grid steps and
  offsets, a transform on `exact`, a non-finite position, vertices outside
  the bounding volume, a node with two parents, collision missing or on
  the wrong body or accessor, hull indices out of range, buildings without
  hulls, collision in a tile that does not collide, broken web packages, a
  script error) and requires each refused for its reason with nothing
  built, and the unchanged tile, rewritten and as a web package, built;
  `tiles3d_loader_test.gd` (refused case) runs the loader over a tileset
  with one truncated level-0 tile: refused once with its reason, red box,
  nothing placed, its neighbours built. The compare test still passes on
  all four variants of the sample and both variants of the second place
  (no false refusals).
- **Fixed: the web build accepted any tileset address in the link.** On the
  web `?tileset=` must be a path relative to the page (no scheme, host,
  absolute path or `..`), and tile URIs in tileset.json must be relative
  and inside its directory. Not covered by an automated test.
- **Fixed: a script error inside a build step did not fail the tile.**
  Every build unit returns true; one stopped by a script error returns its
  default instead and the tile is refused; a placing step stopped the same
  way fails the tile and frees what it placed. Test: the refuse test's
  last case injects a failing unit.
- **Fixed: a dead web worker left tiles fetching for ever.** (The
  timeout described here was replaced by stall times in the second round:
  D20, Q22.) The glue
  replaces a worker that dies (uncaught error, unreadable message) and
  fails its tiles, which the retries then fetch again; the game gives up a
  tile with no answer after `job-timeout-s` (20 s) and the glue replaces
  that worker; after 4 restarts with no worker left every tile fails at
  once with `TILES FAILED`. HTTP requests (native route) have the same
  timeout. Test (removed while web is postponed: game/README.md, Tests, Web is postponed): `game/tests/web/tiles3d_worker_failure.mjs` (a worker
  that crashes, one that never answers, a missing decoder, and on the
  native route a request that is never answered).
- **Fixed: a physics body leaked if a tile was unloaded mid-build.** The
  moment was between filling a level-0 tile's records body (outside the
  tree) and adding it: the unload dropped the job and the body with it,
  an orphan with its shapes. `TilesLoader._unload` now frees it. Test:
  `tiles3d_loader_test.gd` (unload case) unloads tiles at that moment
  (made to fall on a frame's end), mid-build and once built, 12 times,
  then everything: nodes, bodies, shapes, orphan nodes and ray-excluded
  bodies back to their counts before the first tile. The base commit
  fails it (88 orphan nodes after four such unloads).
- **Fixed: the fast grid decode assumed a positive power-of-two step.**
  The reader refuses a step that is not `2^e` (e in −30..30), a missing
  scale or translation, and an offset that is not whole steps or too
  large for the exact decode. Test: the refuse test's grid cases.
- **Fixed: the loader failed on a place without a car start.** It now
  makes one up over the level-0 quarter nearest the middle of the place,
  puts it on the ground once built, and says so. Test:
  `tiles3d_loader_test.gd` (no car start case) loads to streaming.
- **Open: with the extension in the project, a fresh clone without built
  binaries prints a load error on every desktop run, and only
  Apple-silicon macOS and web binaries are listed.** Fixing it means
  building and distributing binaries for other platforms or changing how
  the addon is enabled, which needs a decision on how release builds get
  the binaries (Q14). Not changed.
- **Fixed: tests weaker than claimed.**
  - The barrier comparison was circular (the compare test drew barriers
    with a copy of the converter's code). It now compares with the
    engine's own `BoxMesh`, as the game draws barriers today, face by
    face. That showed the converter splits half the box faces (6474 of
    12948 in the sample, 12069 of 24138 in the second place) along the
    other diagonal than `BoxMesh`; both draw the same flat parallelogram,
    so the test accepts either diagonal but requires the face's corners,
    facing and normal (within 5°; worst 1.2° and 1.7°).
  - The border test passed if it found no neighbours: it now fails when
    more than one tile was compared and no neighbour pair or shared vertex
    was found.
  - The desktop decoder was not compared byte for byte in a committed
    test: `tiles3d_decoder_test.gd` compares every compressed view of a
    tileset (6113 in the sample) decoded by the extension with digests
    from the official decoder (`tools/tiles3d/decode-digests.mjs`).
  - Malformed tiles, retries, worker failure and unloading mid-build now
    have the tests above.

### Q17. Is driving really rougher on `grid`?
- One run showed a higher peak in vertical jolts on the wheeled car (18.8
  against 13.8). Drives on `exact` also differ slightly from today's with
  bit-identical geometry, so the measure is sensitive.
- Suspected cause: the triangles flipped or flattened by snapping finished
  meshes. Not investigated. See Q2.

### Q18. Why does a cold start transfer more tile data than today?
- To reach "playable", the browser fetched about 1.2 MB gzip of place data
  today, about 1.7 MB with `grid` and about 2.7 MB with `exact`, in 76
  requests against 42 (JavaScript worker route). The whole place is
  smaller, but the first load is larger. Cause not investigated.
- **Likely cause (reasoned from the benchmark's own numbers, not
  tested):** the count is taken at "playable", not at "all loaded". The
  worker fetches a tile in a few milliseconds where Godot's `HTTPRequest`
  takes about 115 ms, so with eight in flight it has fetched far more of
  the wanted tiles by the time the build reaches playable; the native web
  route, which fetches with `HTTPRequest`, has 41 at that point. To "all
  loaded" the counts are close: 98 requests against today's 100.

### Q19. The native web route's largest step equals today's
- By the earlier benchmark's definition the native extension on web
  measures 33.0 to 33.5 ms against 32.9 ms today: equal within noise, not
  better. The extension-enabled template is about 20 % slower on the same
  engine work.

### Q20. Benchmark caveats
- Another project's processes loaded the machine during parts of the run;
  those runs were kept and widen some ranges.
- Not measured: phones, real GPU frame times, a compressing server (sizes
  were computed from files), worker memory.

### Q21. The checks cost more than a few percent of build time
- Measured 2026-11-20 after the second round, `tiles3d_bench_load` (every
  tile built from RAM, base and fixed code interleaved, 3 processes × 3
  passes a round, two rounds, load average 7 to 31; median [range] of the
  later round):
  - desktop `exact`: total 1251 [1226–1327] → 1370 [1322–1403] ms (+9.5 %;
    the other round +9.8 %); `grid` 1218 → 1358 ms (+11.5 %; +11.6 %);
    largest step 17.8 → 17.9 ms (unchanged), largest unit 2.5 → 3.6 ms.
  - web, 2 × 3 runs × 3 passes: worker route `exact` 1582 [1555–1655] →
    1719 [1698–1798] ms (+8.7 %), `grid` +8.4 %; native route `exact` 1891 →
    2072 ms (+9.6 %), `grid` +9.3 %; largest step 24.8 → 25.1 and 30.4 →
    30.6 ms.
- Where (desktop, per pass): the JSON pass about 85 ms (views 23,
  accessors 20, meshes 16, nodes 14, tables and top 8; GDScript costs about
  0.1 µs a dictionary read or test, and a level-0 tile has thousands of
  hull nodes, meshes and accessors); triangle index ranges about 18 ms
  (4.8 million indices); feature id ranges about 8 ms; finite positions
  4 ms. The first round's estimate of the JSON checks (45 ms) predates the
  full type tests the second review required.
- Cuts applied: each accessor checked once for its role in one pass;
  views in one pass; on the web worker route the worker checks index and
  feature id ranges (the worker route's main thread no longer pays them).
- Not applied: the index range check in the native decoder (it would
  save about 18 ms, 1.5 %, on the desktop and the web native route, but
  needs a rebuild of the decoder binaries); dropping the feature id check
  (the tags are planned to carry road data).
- **Open:** below a few percent needs the JSON checks off the main
  thread (a worker thread natively; the web worker validating the JSON in
  JavaScript, as it already checks ranges), or a format with fewer
  objects per hull (one hull accessor per mesh node with ranges). Neither
  is done.
- **Waiting on:** the owner.

### Q22. Second review round (fixed 2026-11-20 on `world/loader-fixes`)
The second independent review passed the branch with must-fixes; each is
marked with what was done and the test that shows it.
- **Fixed: refusals depended on script errors.** In a release export a
  script error stops nothing, so a mistyped value was read as something
  else. Every value read from the JSON is now type-tested first, all in
  one pass when the tile is parsed (`Tiles3DGlb._check_json`); a key with
  `null` counts as present. Test: `tiles3d_fuzz.gd`, seeded, run through
  the editor, the debug template and the release template (the same
  export) on both places' plain variants and through the editor on the
  compressed ones, replaying the review's own case list too: 29,520 cases in the editor
  (8 variants, 23,822 refused, 5,698 built, 0 script errors) and 14,760 each
  in the debug and release templates (plain variants): the two outputs
  agree line for line (same refusals, same reasons, same built digests),
  and with the editor's. Of the built cases that drew something other than
  the unchanged tile, all but two are bit flips in the BIN data (positions,
  normals, colours within their bounds: not detectable without
  checksums); the two are value swaps that keep every rule (a grid offset
  moved by one step inside the bounding volume; two hulls of one mesh node
  exchanged).
- **Fixed: one accessor in two roles built a wrong mesh** (NORMAL read
  from its primitive's POSITION). Each accessor serves one role, each in a
  view of its own; the accessor check is per role, once a tile. Test: the
  refuse test's "one accessor in two roles" (and "primitive duplicated").
- **Fixed: a 41 KB tile could make the reader allocate 3.1 GB.** Decoded
  sizes are capped before anything is allocated (D20), natively and in
  the worker. Tests: the refuse test's "decoded buffer over the cap",
  "decoded view more than its codec makes", "meshopt codec byte";
  `game/tests/web/tiles3d_worker_test.mjs` the same in the worker (removed while web is postponed: game/README.md, Tests, Web is postponed).
- **Fixed: worker failure handling on slow connections** (one timeout
  killed a worker's every tile; a fixed restart budget; total-time
  timeouts; a refused tile blocked "loaded"). See D20. Test:
  `tiles3d_worker_failure.mjs`: a crashing worker, a hung one, every
  answer 3 s late with a 2 s stall time (all load on retries), a server
  answering one tile at a time 400 ms each to one worker (nothing stalls),
  a truncated tile and a refused one near the start (since 2026-11-21: the
  place fails, naming the tile), no decoder (fails at once), and on the
  native route an unanswered request. The loader test checks a refused
  level-0 tile is fetched once more and then fails the place (D20).
- **Fixed: alignment, empty primitives, duplicates, renamed kinds**
  (D20). Tests: the refuse test's "accessor offset not aligned", "view
  offset not on 8 bytes", "no triangles", "mesh node duplicated",
  "primitive duplicated", "kind node renamed", "one kind twice", "mesh
  node misnamed", "a barrier hull too many", "a barrier hull not a box's
  corners".
- **Fixed: mutations the tests did not catch**: decoded size, hull
  ascending, accessor stride, feature count, colour count, extra
  attribute, grid maximum offset, finite positions (plain exact, and in a
  web package of each exact variant; grid positions cannot be
  non-finite), power of two (both encodings: a scale on an exact tile is
  refused the same way). The graph walk marks every node it meets and
  ends on its own: "a cycle" and "node with two parents" cases.
- **The refuse test, per variant** (66 cases; the rest name why they do
  not apply): sample place `exact` 57 refused, `exact-plain` 58, `grid` 58,
  `grid-plain` 58; second place 55, 55, 55 and 56 (no barriers, pieces or
  decks in its first level-0 tile).
- **Fixed: `--no-collision` tilesets** (80 of 193 tiles refused): the
  reader's rule stays, the converter marks such a tileset and the game
  refuses it whole with its reason (D20). Test: the loader test's
  "no collision" case; a converted `--no-collision` tileset refused by the
  game.
- **Cost** (D20 cuts applied: one pass per role; the worker checks index
  and feature id ranges for the web worker route): see Q21.

### Q23. Grid snapping at the end of the pipeline: a border T-junction, flattened and flipped triangles
- The compare test's border check (c) fails in `grid` and `grid-plain` on
  the 193-tile place with passages, at one vertex on a quarter's side: on
  one side it is a corner of drawn triangles; on the other side (the
  neighbour's level-1 and level-2 tiles; the level-0 pair passes) two of
  today's vertices a few millimetres apart snap onto one point, every
  triangle using the vertex becomes zero-area, and the drawn edge runs
  straight past it. A T-junction on one line (same height and plan line),
  not a gap. The compare test is the right check and stays red; it is the
  one border check (`verify.mjs`'s own, which accepted a vertex on
  zero-area triangles or skirts and paired overlapping parent and child
  tiles, was deleted).
- Not from this work: the converter of 4169103 run on the same build
  fails on the same vertex; the place build with passages brought it in.
- The same cause, from snapping finished meshes: 1,749 zero-area and 237
  flipped level-0 ground triangles (`verify.mjs` (d)).
- On `grid`, 3 passage ceilings looked missing and 1 extra against the
  WHFM place (openings_test: 43 covered against 45). Explained
  (2026-11-27, measured with rays round each point): no ceiling is
  missing. Each of the 4 points (a vertex of the passage's way) lies on
  its ceiling's edge; both loaders have the same ceiling (within 1 mm)
  5 mm to one side and none 5 mm to the other, and the one ray up at the
  point decides a tie that snapping flips. `openings_test` now compares a
  passage covered at its point or within 2 cm of it (on exact too; 2 cm
  chosen, about 2.5 snapping steps, where 5 mm settled all 4), and passes on grid;
  a ceiling gone from the tileset still fails it (checked by a deliberate
  break).
- Not fixed here: snapping belongs inside the build (Q2), the next step.
