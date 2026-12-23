# Cesium's behaviour tests, translated (PHP-241)

Cesium's tests of externally visible behaviour, translated and run against
our 3D Tiles writer (pipeline/lib/tiles3d-write.mjs, quad-grid.mjs,
projection.mjs, fetch-plan), the build's reader (glb-read.mjs), and the
game's readers and loader (EarthFrame, TreeSource, Tiles3DSubtree,
Tiles3DGlb, EarthLoader). Only behaviour is translated, not Cesium's
internals. Sources: CesiumJS 1.148 and cesium-native v0.67.0, Apache
License 2.0. The licence text and attribution are in tests/cesium/LICENSE,
and each file's header lists its changes. Every coordinate is made up, of
the same edge-case kind as Cesium's: on the 180° line, the prime meridian
(where the two roots meet), the equator, the poles and the built band's
84° edges.

## What runs, and what is only listed

A test is translated when it checks, against our code, the same behaviour
as the Cesium test it cites, with Cesium's cases and values. Each test
names what it translates: a node test in its `cesiumTest(id, from, …)`
call, a Godot section in the comment beside it. Cases a test leaves out
are named in a comment, with the reason.

A translated test runs only where our format or contract promises the
behaviour (docs/TILES3D_FORMAT.md). Where ours does not do it yet, the test
is a known red on the ticket that fixes it. There are two kinds of
deliberate difference:
- inputs our contract refuses (docs/TILES3D_FORMAT.md, "Refused input"):
  the test checks the named refusal;
- game behaviour we chose (Conventions below): the test checks ours.

Each says so in a comment, with what Cesium does. Where Cesium itself
refuses an input or reports an error, a test expecting ours to refuse it is
a faithful translation.

Cesium's tests of features we have no plan for are not tests here. The
owner ruled on 2026-12-03 that they are listed in this document only: each
is an inventory row (below), "inventory, no test", with the ticket that
covers the feature (PHP-268 Earth-centred to geodetic conversion, PHP-271
other grids and volumes, PHP-272 tileset and subtree forms our writer never
writes, PHP-273 content and glTF features we do not use, PHP-274 terrain),
and screen-space-error selection (on the engine-trial roadmap; Conventions).

A contract test checks our writer or contract against itself. It is named
"(a contract test: …)", cites no Cesium test, and the Cesium test it
resembles is marked untranslated.

## Running them

- Node: `node --test tests/cesium*.test.mjs tests/tiles3d-write-tree.test.mjs`.
  A known red is node's own todo, `KNOWN RED <ticket>`, which does not
  fail the run.
- Godot: one file at a time, through the entries in tools/godot-tests.mjs:
  `cesium_subtree_test`, `cesium_maths_test`, `cesium_implicit_test`,
  `cesium_tileset_test` and `cesium_earth_test`. Each entry's `before`
  writes the made-up worlds the test reads, with the build's writer
  (tests/cesium/make-worlds.mjs, tests/cesium/tileset-worlds.mjs). A
  file's known reds are its entry's `red`, built with redOf: each failure
  line with its own ticket, judged by judgeRed. maskRed drops script line
  numbers and out-of-bounds indexes before failures are compared, and each
  failure is counted.
- tests/declared.mjs is the one list of node known reds (and skips:
  none).
- The validators: write the six edge worlds with
  tests/cesium/make-worlds.mjs and run tools/validate/validate.mjs on each
  (3d-tiles-validator, gltf-validator).

## Conventions that differ from Cesium's (read from both sources)

- **Rows.** Cesium's GeographicTilingScheme counts y from the north; ours
  counts from the south, so our y = 2^L − 1 − Cesium's y. Cesium's
  implicit tiling counts from the south too, as ours does.
- **A point on a line** belongs to the tile east and north of it here.
  Cesium gives it to the tile east and south.
- **Longitude 180°.** It is column 0 here (−180), and the projection
  gives longitudes in [−180, 180) (PHP-251). Cesium clamps it to the last
  column, and its negativePiToPi keeps +π.
- **A rectangle wider than half the circle.** Ours measures longitudes the
  shortest way round (EarthFrame), and takes the widest gap between built
  columns as outside (TreeSource.built_cells_box). No place of ours is
  wider than the lattice's reach. Cesium measures and centres the long way
  round. Tests: rect.normalized-wide-across-180, rect.center-wide-across-180.
- **A tile that fails to load.** The game keeps its parent drawn over its
  area and marks the failure. Cesium leaves a hole. Test:
  selection.failed-child-hole.
- **The selection's distance is on the ground.** This is what
  WorldLoader._dist does today: it measures from the focus (x, z) to a
  tile's rectangle, and heights are no part of it. It stays our convention
  until screen-space-error selection is planned (it is on the engine-trial
  roadmap): the lead's decision of 2026-12-03, recording what the code
  does. Cesium's screen-space-error and frustum tests are inventory
  rows until then. Cesium measures to the region's volume. Cesium's cases
  with a camera above or below a region are asked as that point on the
  ground, expecting 0. Tests: selection.distance-boundaries,
  selection.region-distance.
- **availableCount.** The subtree builders of the tests
  (tests/cesium/subtree-bytes.mjs, game/tests/support/tree_fixture.gd) give
  every constant and bitstream its availableCount, as our writer writes
  them and the contract asks. Cesium's test helper leaves it out unless
  asked; a test that needs it left out says so.

The tests that meet these conventions check our rule and name Cesium's in
a comment.

## Inventory

One row per Cesium test that a translated test cites, or that an inventory
pass looked at. The "here" column says, per row:
- translated: the tests citing it, marked `(Godot)` for a Godot section,
  and `[KNOWN RED <ticket>]`;
- inventory, no test: a feature we have no plan for, its ticket;
- untranslated: why no test of ours can ask it;
- internal, not translated: Cesium's internals;
- grouped row: a TEST_CASE container, whose own cases have rows.

Counts:
- translated: 355 rows;
- inventory, no test: 93;
- untranslated, with the reason: 55;
- internal, not translated: 331;
- grouped (a TEST_CASE container): 15.


### Cesium tests without a row

Not every Cesium test has a row: about 2,000 have none (counted by grep).
Most are internals. The behaviour tests among them, grouped by what they
test (read from Cesium's source, not each re-checked):
- **Features with no plan** (PHP-271 to PHP-274, and screen-space-error
  selection): Cesium3DTilesetSpec's selection, styling and metadata tests
  (in 405–558, 1074–1293, 1600–1756, 1807–1888, 4319, 4823–4997,
  5542–5575, 5771–6192, 6283–7111; those with a row are described by
  their row); ImplicitSubtreeSpec's subtree metadata (1567–2743,
  3006–3198); Implicit3DTileContentSpec 879, 1003–1017, 1197–1289,
  1465–1519, 1582–2166;
  TestImplicitTilingUtilities 442, 619, 629, 672, 749, 762, 811 (other
  volumes); MortonOrderSpec 97, 118, 143, 158 (octree Morton); glTF
  features (TestGltfReader 1701; GltfJsonLoaderSpec 671–751); terrain
  (TestLayerJsonTerrainLoader, 15 cases; TestQuantizedMeshContent
  857–1530); TestKhrTextureTransform (5 cases); TestTilesetContentManager
  945, 1048, 1133, 1742; TestTilesetSelectionAlgorithm 1267, 1421.
- **Inputs the contract refuses**, whose refusal a test of ours asks
  without citing them: ImplicitSubtreeSpec's glTF and GLB subtrees
  (implicit-subtree.forms-refused, tileset.subtree-forms-refused); GltfLoaderSpec
  4566–4638 (EXT_mesh_primitive_restart over strips, fans and loops:
  glb.non-triangles-refused).

### CesiumJS 1.148: packages/core/Specs/AttributeCompressionSpec.js

| line | what it checks | here |
|---|---|---|
| 15 |  | internal, not translated: oct-encoded normals / Cesium vertex packing, not KHR_mesh_quantization |
| 1046 |  | untranslated: zigzag delta decoding without heights: a quantized-mesh tile always has heights, so no file of ours can hold this input (the cases with heights are an inventory row, :1069, PHP-274). |
| 1069 |  | inventory, no test (no plan: PHP-274) |
| 1104 |  | untranslated: zigzag decoding refused when the u, v or height buffers are missing or of unequal lengths: API misuse. A quantized-mesh file has one vertexCount, so no file can hold this input. |
| 1135 |  | internal, not translated: JS arg checks |
| 1179 | Int8 [-127,0,127] → [-1,0,1], EPSILON2 | translated: maths.dequantize-byte |
| 1193 | [0,127,255] → [0,0.5,1], EPSILON2 | translated: quant.attribute-types-refused [KNOWN RED PHP-267] |
| 1207 | Int16 [-32767,0,32767] → [-1,0,1], EPSILON5 | translated: quant.attribute-types-refused [KNOWN RED PHP-267] |
| 1221 | Uint16 [0,32767,65535] → [0,0.5,1], EPSILON5 | translated: quant.edge-tiles-decode-to-their-sides |
| 1235 |  | internal, not translated: 32-bit normalized not valid glTF |
| 1252 |  | internal, not translated: same |
| 1269 |  | internal, not translated: colour packing |

### CesiumJS 1.148: packages/core/Specs/BoundingSphereSpec.js

| line | what it checks | here |
|---|---|---|
| 422 |  | internal, not translated: 2D |
| 428 |  | internal, not translated: 2D |
| 442 |  | internal, not translated: BoundingSphere.fromRectangle3D without a rectangle, a Cesium helper ours has no counterpart of |
| 448 | MAX_VALUE rect → centre 0, r = a | internal, not translated: culling volume |
| 460 | = fromPoints(subsample(rect,h)) | internal, not translated: culling volume |
| 1035 |  | internal, not translated: 2D |

### CesiumJS 1.148: packages/core/Specs/Cartesian3Spec.js

| line | what it checks | here |
|---|---|---|
| 1204 | (-115°, 37°) → exactly equal (toEqual) WGS84.cartographicToCartesian(Cartographic.fromDegrees(-115,37)) | translated: maths.geo-height-along-normal |
| 1215 | (-115°, 37°, 100000 m) → exact equality to cartographicToCartesian | translated: maths.geo-height-along-normal |
| 1227 | same, result param | internal, not translated: result plumbing |
| 1241 |  | internal, not translated: JS arg check |
| 1247 |  | internal, not translated: JS arg check |
| 1255 | MOON | internal, not translated: non-WGS84 default |
| 1268 | (150°, -40°) in radians → exact equality to cartographicToCartesian | translated: maths.geo-height-along-normal |
| 1279 | (150°, -40°, 100000) → exact equality | translated: maths.geo-height-along-normal |
| 1291 |  | internal, not translated: result plumbing |
| 1305 | MOON | internal, not translated: non-WGS84 default |
| 1318 |  | internal, not translated: JS arg check |
| 1324 |  | internal, not translated: JS arg check |
| 1330 | batch helpers incl. (90°,-70°,200000) and (-100°,40°,100000), exact vs cartographicArrayToCartesianArray; MOON variants EPSILON8; throws | internal, not translated: array convenience wrappers (cond.: translate :1455 if we have a batch API) |

### CesiumJS 1.148: packages/core/Specs/CartographicSpec.js

| line | what it checks | here |
|---|---|---|
| 24 | new Cartographic() → (0,0,0) | internal, not translated: class plumbing |
| 31 | (1,2,3) stored | internal, not translated: class plumbing |
| 38 | (150°, -40°, 100000 m) → identical (toEqual, exact) to Ellipsoid.WGS84.cartographicToCartesian of same | translated: maths.geo-height-along-normal |
| 50 | Ellipsoid.default=MOON; fromDegrees(23.47315,0.67416) → (1593514.338295244, 691991.9979835141, 20442.318221152018), EPSILON8 | internal, not translated: global default-ellipsoid switch; WGS84 only for us |
| 64 | (π/2, π/4, 100) stored | internal, not translated: constructor plumbing |
| 71 | same, result object reused | internal, not translated: result-param plumbing |
| 80 | undefined lon/lat → DeveloperError; height defaults 0 | internal, not translated: JS argument checks |
| 93 | (90°,45°,100) → lon exactly π/2, lat exactly π/4 (toEqual), h 100 | translated: maths.to-radians |
| 100 | same with result | internal, not translated: result-param plumbing |
| 109 | undefined → throws; height default 0 | internal, not translated: JS argument checks |
| 122 | ECEF (4094327.7921465295, 1909216.4044747739, 4487348.4088659193) → (25°, 45°, 0 m), absolute EPSILON8 (rad and m) | inventory, no test (no plan: PHP-268) |
| 128 | same as :122 | internal, not translated: duplicate with result param |
| 136 | same as :122, default ellipsoid | internal, not translated: default-param plumbing |
| 141 | MOON inverse of :50, EPSILON8 | internal, not translated: non-WGS84 default switch |
| 158 | undefined → throws | internal, not translated: JS argument check |
| 164 | round trip (35.766989°, 33.333602°, +3000 m) → ECEF → back, absolute EPSILON8 (1e-8 rad, 1e-8 m) | inventory, no test (no plan: PHP-268) |
| 176 | round trip (35.766989°, 33.333602°, **-3000 m**), absolute EPSILON8 | inventory, no test (no plan: PHP-268) |
| 188 |  | internal, not translated: clone |
| 195 |  | internal, not translated: clone |
| 204 |  | internal, not translated: clone |
| 210 |  | internal, not translated: equals |
| 219 | absolute per-field epsilon semantics | internal, not translated: equals (but documents matcher semantics) |
| 248 | "(1.123, 2.345, 6.789)" | internal, not translated: formatting |
| 253 |  | internal, not translated: clone |

### CesiumJS 1.148: packages/core/Specs/EllipsoidSpec.js

| line | what it checks | here |
|---|---|---|
| 66 |  | internal, not translated: ctor |
| 77 |  | internal, not translated: ctor |
| 88 | radii (1,2,3) → squared, 4th power, 1/r, 1/r², min 1, max 3 | internal, not translated: derived constants |
| 99 | same | internal, not translated: ctor |
| 110 | (-45°,15°,330000) → (0.68301270189221941, -0.6830127018922193, 0.25881904510252074), EPSILON15 (rel/abs) | translated: placement.up-is-geodetic-normal |
| 120 | same | internal, not translated: result plumbing |
| 134 | spaceCartesian (not on surface) → (0.6829975339864266, -0.68299753398642649, 0.25889908678270795), EPSILON15 — note: Cesium's geodeticSurfaceNormal(p) = normalize(p ⊙ 1/r²), which for off-surface points differs from the  | inventory, no test (no plan: PHP-268) |
| 143 | (0,0,0) → undefined | inventory, no test (no plan: PHP-268) |
| 149 |  | internal, not translated: result plumbing |
| 163 | (-45°,15°,330000) → spaceCartesian, EPSILON7 (rel/abs) | translated: maths.geo-height-along-normal |
| 169 |  | internal, not translated: result plumbing |
| 180 | [space, surface] → [spaceCartesian, surfaceCartesian], EPSILON7 | translated: maths.geo-height-along-normal |
| 197 |  | internal, not translated: result plumbing |
| 218 | surfaceCartesian → (25°,45°,0), absolute EPSILON8 | inventory, no test (no plan: PHP-268) |
| 227 |  | internal, not translated: result plumbing |
| 241 | (1e-50,1e-60,1e-70) → exactly (9.999999999999999e-11, 1.0067394967422763e-20, -6378137.0) | internal, not translated: Cesium's quiet radial fallback inside centerToleranceSquared=0.1 (scaleToGeodeticSurface.js:73); our boundary should refuse instead |
| 253 | (1e-150,1e-150,1e-150) → undefined | inventory, no test (no plan: PHP-268) |
| 261 | (0,0,0) → undefined | inventory, no test (no plan: PHP-268) |
| 267 | [spaceCartesian, surfaceCartesian] → [(-45°,15°,330000), (25°,45°,0)], absolute EPSILON7 (height within 1e-7 m) | inventory, no test (no plan: PHP-268) |
| 284 |  | internal, not translated: result plumbing |
| 299 | ellipsoid (1,2,3): (9,0,0) → (1,0,0) exact | inventory, no test (no plan: PHP-268) |
| 307 | (0,8,0) → (0,2,0) exact | inventory, no test (no plan: PHP-268) |
| 315 | (0,0,8) → (0,0,3) exact (pole-axis case) | inventory, no test (no plan: PHP-268) |
| 323 | ellipsoid (1,2,3): (4,5,6) → (0.2680893773941855, 1.1160466902266495, 2.3559801120411263), EPSILON16 | inventory, no test (no plan: PHP-268): scaleToGeodeticSurface on an ellipsoid of radii (1, 2, 3), as :299, :307 and :315 on WGS84 |
| 335 |  | internal, not translated: result plumbing |
| 349 | radial projection onto (1,2,3) | internal, not translated: geocentric projection not used |
| 402 | (0,0,0) → undefined | inventory, no test (no plan: PHP-268) |
| 409 |  | internal, not translated: horizon-culling helper |
| 452 |  | internal, not translated: plumbing / JS arg checks |
| 570 |  | internal, not translated: not used |
| 722 |  | internal, not translated: a JS argument check (getLocalCurvature without a position) |
| 728 | (0°,0°) → (1/a, a/b²), EPSILON8 | untranslated: no code of ours returns a curvature; the frame uses these radii as metres a degree (pipeline/lib/projection.mjs metresPerDegree, EarthFrame.metres_per_degree, held to tests/fixtures/projection-cases.json), and selection.region-distance asks the distance they give |
| 742 | (0°,90°) → (b/a², b/a²), EPSILON8 | untranslated: no code of ours returns a curvature; the frame uses these radii as metres a degree (pipeline/lib/projection.mjs metresPerDegree, EarthFrame.metres_per_degree, held to tests/fixtures/projection-cases.json), and selection.region-distance asks the distance they give |
| 758 |  | internal, not translated: private field |
| 766 |  | internal, not translated: a JS argument check (surfaceArea without a rectangle) |
| 772 | full-globe rectangle on (4,4,3) and (3,3,4), closed forms, EPSILON3 | internal, not translated: cond.: translate if we compute region areas |
| 813 |  | internal, not translated: pack |
| 819 |  | internal, not translated: a JS argument check (Ellipsoid.default set to undefined) |

### CesiumJS 1.148: packages/core/Specs/FixedFrameTransformsSpec.js

| line | what it checks | here |
|---|---|---|
| 20 | UNIT_SPHERE, origin (1,0,0) [equator, lon 0] → columns E=(0,1,0), N=(0,0,1), U=(1,0,0), T=(1,0,0,1), exact | translated: placement.enu-equator-prime-meridian |
| 47 | same | internal, not translated: result plumbing |
| 77 | (0,0,1) → E=(0,1,0), **N=(-1,0,0)**, U=(0,0,1), exact | translated: placement.enu-north-pole |
| 107 | (0,0,-1) → E=(0,1,0), **N=(1,0,0)**, U=(0,0,-1), exact | translated: placement.enu-near-south-pole |
| 134 | WGS84, (0,0,0) → north-pole frame, T=(0,0,0,1) | internal, not translated: Cesium silently returns a frame at the centre; we should refuse |
| 156 |  | internal, not translated: other local frames, not used |
| 564 |  | internal, not translated: camera/2D/HPR |
| 1523 |  | internal, not translated: JS arg checks |

### CesiumJS 1.148: packages/core/Specs/GeographicProjectionSpec.js

| line | what it checks | here |
|---|---|---|
| 10 | default ellipsoid WGS84 | internal, not translated: ctor |
| 15 |  | internal, not translated: ctor |
| 21 | (0,0,10) → (0,0,10) | internal, not translated: Cesium 2D/Columbus-view plate carrée (x=lon·a, y=lat·a, z=h); cond.: translate if our quantization space is lon/lat/h scaled by a |
| 30 | (π, π/2, 0) → (π·a, π/2·a, 0), a=6378137, exact | translated: maths.to-degrees |
| 42 | unit sphere (-π, π/2) → (-π, π/2, 0) | internal, not translated: as above |
| 54 | result param | internal, not translated: a result-parameter variant of project (:30's case, asked by maths.to-degrees) |
| 69 | (π/2, π/4, 12) project→unproject exact | translated: maths.to-radians |
| 80 | result param | internal, not translated: a result-parameter variant of unproject (:69's value) |
| 94 |  | internal, not translated: a JS argument check (project without a cartesian) |

### CesiumJS 1.148: packages/core/Specs/MathSpec.js

| line | what it checks | here |
|---|---|---|
| 146 | 360 → exactly 2π | translated: maths.to-radians |
| 156 | π → exactly 180 | translated: maths.to-degrees |
| 166 | 3π/2 → -π/2, EPSILON16 | translated: maths.lon-convert-range, maths.lon-range-godot (Godot) |
| 172 | -π → -π | translated: maths.lon-convert-range, maths.lon-range-godot (Godot) |
| 179 | **+π → -π** (differs from negativePiToPi!) | translated: maths.lon-convert-range, maths.lon-range-godot (Godot) |
| 192 | π → π/2 | internal, not translated: quiet clamp; our boundary refuses out-of-range latitude |
| 198 | -π → -π/2 | internal, not translated: as above |
| 210 | 0→0; **+π→+π; -π→-π**; π±1, π±0.1 unchanged; π+0.1 → -π+0.1 and -π-0.1 → π-0.1 (EPSILON15); ±2π→0; ±3π→**+π**; ±4π→0; ±5π→π; ±6π→0 (exact) | translated: math.longitude-range (Godot) |
| 245 | 0→0, π→π, -π→π, ±2π→2π, ±3π→π, ... (EPSILON15 on non-exact) | translated: maths.lon-zero-to-two-pi, maths.lon-range-godot (Godot) |
| 283 | sign follows divisor: mod(-0.1,1)=0.9, mod(0.1,-1)=-0.9, ... EPSILON15 | translated: maths.lon-mod, maths.lon-range-godot (Godot) |
| 321 | (1, 1+1e-7, eps 1e-7) true, eps 1e-9 false; (3e6, 3e6+0.2, 1e-7) **true (relative)**, 1e-9 false | untranslated: equalsEpsilon is a Cesium utility. No code of ours compares numbers that way; the old test only checked the test's own matcher. |

### CesiumJS 1.148: packages/core/Specs/OrientedBoundingBoxSpec.js

| line | what it checks | here |
|---|---|---|
| 186 | invalid: rect wider than π with north/south straddling etc. throw | internal, not translated: culling volume |
| 298 |  | internal, not translated: OrientedBoundingBox.fromRectangle's result plumbing; ours has no oriented boxes |
| 339 | unit sphere, includes min=max=-1 → degenerate at centre | internal, not translated: culling volume (negative heights) |
| 426 | whole globe, 3/4 lon, (π,-π/4,π/2,π/4) [IDL-centred], polar caps (-π,π/4,π,π/2) and (-π,-π/2,π,-π/4), point-at-pole rects, EPSILON15 | internal, not translated: cond.: translate if we build OBBs for regions (antimeridian/pole cases are here) |
| 644 | e.g. Rectangle(π,0,-π,0) (west>east, zero width at antimeridian) → centre (-1,0,0), halfAxes 0; Rectangle(π,0,π,0) → same; (0,π/2,0,π/2) → (0,0,1), EPSILON15 | internal, not translated: cond.: as above |

### CesiumJS 1.148: packages/core/Specs/RectangleSpec.js

| line | what it checks | here |
|---|---|---|
| 18 |  | internal, not translated: ctor |
| 26 |  | internal, not translated: ctor |
| 34 | (-0.9,0.5,1.4,1.0) → 2.3 exact; **(2,-1,-2,1) (west>east, crosses antimeridian) → -2-2+2π exact** | translated: maths.projection-rect-across-180, maths.rect-size, maths.rect-width-across-180 (Godot) |
| 45 | → north-south = 0.5 exact | translated: maths.rect-size, maths.rect-width-across-180 (Godot) |
| 52 | (-10,-20,10,20)° → each exactly toRadians(v) | untranslated: fromDegrees: degrees to radians of a Cesium Rectangle. No code of ours holds a rectangle in radians (the tileset's regions are written as constants). The writer's conversion inside its placement is checked against the reference by maths.geo-* and placement.*. |
| 65 |  | internal, not translated: result plumbing |
| 80 |  | internal, not translated: ctor |
| 93 |  | internal, not translated: ctor |
| 108 | points (-0.1,0.3),(0,-0.2),(0.3,-0.1),(0.2,0.4) → (-0.1,-0.2,0.3,0.4) exact | translated: maths.rect-from-points |
| 126 | points at lon -178,-179,178,179 (lat 3,-4,3,4) → west=178°, east=-178°, south=-4°, north=4° (exact) | translated: maths.rect-points-across-180 [KNOWN RED PHP-260], rect.box-across-180 (Godot) |
| 144 |  | internal, not translated: result plumbing |
| 162 | same points via ECEF, EPSILON15 | inventory, no test (no plan: PHP-268) |
| 192 | same as :126 via ECEF round trip, exact toEqual | inventory, no test (no plan: PHP-268) |
| 210 |  | internal, not translated: result plumbing |
| 243 |  | internal, not translated: clone/equals |
| 402 |  | internal, not translated: JS arg check |
| 408 |  | internal, not translated: JS arg check |
| 414 |  | internal, not translated: JS undefined checks |
| 452 | west = 2π → throws (valid range [-π,π]) | translated: maths.rect-out-of-range-refused [KNOWN RED PHP-259], maths.rect-out-of-range-refused-godot (Godot) |
| 460 | south = 2π → throws ([-π/2,π/2]) | translated: maths.rect-out-of-range-refused [KNOWN RED PHP-259], maths.rect-out-of-range-refused-godot (Godot) |
| 468 | east = 2π → throws | translated: maths.rect-out-of-range-refused [KNOWN RED PHP-259], maths.rect-out-of-range-refused-godot (Godot) |
| 476 | north = 2π → throws | translated: maths.rect-out-of-range-refused [KNOWN RED PHP-259], maths.rect-out-of-range-refused-godot (Godot) |
| 484 | → (west, south) | translated: maths.rect-corners (Godot) |
| 491 |  | internal, not translated: plumbing |
| 506 | → (west, north) | translated: maths.rect-corners (Godot) |
| 528 | → (east, north) | translated: maths.rect-corners (Godot) |
| 550 | → (east, south) | translated: maths.rect-corners (Godot) |
| 572 | (-0.9,0.5,1.4,1.0) → ((w+e)/2,(s+n)/2) = (0.25, 0.75), absolute EPSILON11 | translated: maths.rect-centre (Godot) |
| 578 |  | internal, not translated: result plumbing |
| 586 | fromDegrees: (170,0,-170,0) → (180°,0); (160,0,-170,0) → (175°,0); (170,0,-160,0) → (-175°,0); **(160,0,140,0) → (-30°,0)** (west>east = 340° wide); absolute EPSILON11 rad. Note expected 180° → +π (negativePiToPi keeps + | translated: rect.center-across-180 (Godot), rect.center-wide-across-180 (Godot) |
| 616 |  | internal, not translated: a JS argument check (center without a rectangle) |
| 622 | (0.5,0.1,0.75,0.9) ∩ (0,0.25,1,0.8) → (0.5,0.25,0.75,0.8) exact | translated: maths.rect-intersection |
| 630 |  | internal, not translated: result plumbing |
| 644 | deg (170,-10,-170,10) ∩ (-175,5,-160,15) → (-175,5,-170,10); both orders; exact toEqual | translated: maths.projection-rect-across-180, maths.rect-intersection-across-180 (Godot) |
| 652 | (170,-10,-170,10) ∩ (160,5,175,15) → (170,5,175,10); both orders | translated: maths.projection-rect-across-180, maths.rect-intersection-across-180 (Godot) |
| 660 | (170,-10,-170,10) ∩ (175,5,-175,15) → (175,5,-175,10) (result still crosses); both orders | translated: maths.projection-rect-across-180, maths.rect-intersection-across-180 (Godot) |
| 668 | tile (-π, -45°, -90°, 45°) ∩ (170,-10,-170,10)° → (-180°,-10°,-170°,10°) exactly, both orders (fix: west +π normalised to -π) | translated: maths.projection-rect-across-180, maths.rect-intersection-across-180 (Godot) |
| 692 | rectangles touching at one corner → undefined, both orders | translated: maths.rect-intersection |
| 699 | share north edge → undefined | translated: maths.rect-intersection |
| 706 | inverted (south+0.1 > south) degenerate → undefined | translated: maths.rect-intersection |
| 713 | share east edge → undefined | translated: maths.rect-intersection |
| 720 | share west edge → undefined | translated: maths.rect-intersection |
| 727 | IDL rect (170,-10,-170,10)° vs rect starting at its east edge → undefined | translated: maths.projection-rect-across-180, maths.rect-intersection-across-180 (Godot) |
| 739 | IDL rect vs rect ending at its west edge → undefined | translated: maths.projection-rect-across-180, maths.rect-intersection-across-180 (Godot) |
| 751 | disjoint in latitude → undefined | translated: maths.rect-intersection |
| 758 | disjoint in longitude → undefined | translated: maths.rect-intersection |
| 765 | (0.5,0.1,0.75,0.9) ∪ (0.4,0,0.85,0.8) → (0.4,0,0.85,0.9) exact | translated: maths.rect-union |
| 773 |  | internal, not translated: result plumbing |
| 783 | (0.5,0.1,-0.5,0.9) ∪ (-0.85,0,-0.4,0.8) → (0.5,0,-0.4,0.9), EPSILON15 | translated: maths.projection-rect-across-180, maths.rect-union-across-180 (Godot) |
| 791 | (0.5,0.1,0.75,0.9) ∪ (0.6,0,-0.2,0.8) → (0.5,0,-0.2,0.9), EPSILON15 | translated: maths.projection-rect-across-180, maths.rect-union-across-180 (Godot) |
| 799 | (0.5,0.1,-0.4,0.9) ∪ (0.4,0,-0.5,0.8) → (0.4,0,-0.4,0.9), EPSILON15 | translated: maths.projection-rect-across-180, maths.rect-union-across-180 (Godot) |
| 807 | (-π,-π/2,π,0) ∪ (-π,0,π,π/2) → (-π,-π/2,π,π/2), EPSILON15 | translated: maths.rect-union-globe |
| 830 | rectangle grows to include a cartographic | untranslated: Rectangle.expand by a point: ours grows no rectangle point by point (a place's rectangle is its built cells, TreeSource.built_cells_box) |
| 838 | expand | untranslated: as :830: Rectangle.expand by a point: ours grows no rectangle point by point (a place's rectangle is its built cells, TreeSource.built_cells_box) |
| 846 | expand | untranslated: as :830: Rectangle.expand by a point: ours grows no rectangle point by point (a place's rectangle is its built cells, TreeSource.built_cells_box) |
| 854 | expand | untranslated: as :830: Rectangle.expand by a point: ours grows no rectangle point by point (a place's rectangle is its built cells, TreeSource.built_cells_box) |
| 862 | expand | untranslated: as :830: Rectangle.expand by a point: ours grows no rectangle point by point (a place's rectangle is its built cells, TreeSource.built_cells_box) |
| 870 | expand | untranslated: as :830: Rectangle.expand by a point: ours grows no rectangle point by point (a place's rectangle is its built cells, TreeSource.built_cells_box) |
| 880 | (-0.9,0.5,1.4,1.0): all four corners and centre → true (edges inclusive); each corner pushed out by 0.1 rad in one axis → false | translated: maths.rect-contains, maths.rect-contains-godot (Godot) |
| 911 | (170°,-10°,-170°,10°): corners + centre true; west-0.1, north+0.1, south-0.1, east+0.1 → false | translated: rect.contains-across-180 (Godot) |
| 947 | (0.1,-0.3,0.2,-0.4) → [NW,NE,SE,SW] ECEF exact (note north<south fixture) | internal, not translated: bounding-volume helper |
| 962 |  | internal, not translated: a result-parameter variant of subsample |
| 986 | (0.1,0.3,0.2,0.4) → 4 corners | internal, not translated: bounding-volume helper |
| 1001 | (0.1,-0.1,0.2,0.0) → 6 points: 4 corners + (west,0) and (east,0) on equator; lat exactly 0, lon EPSILON16 | internal, not translated: cond.: equator-straddling tiles need extra equator points for tight bounds — translate if we build bounds from corner sets. **No pole subsample test exists in 1.148.** |
| 1035 | 4 corners at h=100000 | internal, not translated: bounding-volume helper |
| 1065 |  | internal, not translated: a JS argument check (subsample without a rectangle) |
| 1071 | (0,0,0.5,0.5), lerps w=0.25,s=0.25,e=0.75,n=0.75 → (0.125,0.125,0.375,0.375) exact | translated: maths.rect-subsection, maths.rect-subsection-godot (Godot) |
| 1108 | same | internal, not translated: duplicate |
| 1142 | all lerps 0 → (w,s,w,s) | translated: maths.rect-subsection, maths.rect-subsection-godot (Godot) |
| 1176 | (0.1,0.1,0.9,0.9), lerps 0/1 → unchanged | translated: maths.rect-subsection, maths.rect-subsection-godot (Godot) |
| 1210 | (0.1,0.1,0.1,0.1) any lerps → unchanged | untranslated: A zero-area rectangle's subsection: no tile of ours has zero area. |
| 1246 | (45°,-90°,-45°,90°) [270° wide], w=0.25,e=0.75 → (112.5°,-90°,-112.5°,90°), EPSILON14 | translated: maths.projection-rect-across-180, maths.rect-subsection-godot (Godot) |
| 1280 | w=0.75,e=1 → (-112.5°,-90°,-45°,90°), EPSILON14 | translated: maths.projection-rect-across-180, maths.rect-subsection-godot (Godot) |
| 1314 | 0..1 → unchanged, EPSILON14 | translated: maths.projection-rect-across-180, maths.rect-subsection-godot (Godot) |
| 1348 |  | internal, not translated: arg validation of a helper (cond.: translate the out-of-range refusals if our subsection takes fractions) |
| 1426 |  | internal, not translated: JS arg checks |
| 1472 | → MAX_VALUE | internal, not translated: Rectangle.fromBoundingSphere, a Cesium helper ours has no counterpart of (no bounding spheres in the contract) |
| 1479 |  | internal, not translated: Rectangle.fromBoundingSphere, a Cesium helper ours has no counterpart of (no bounding spheres in the contract) |
| 1493 | sphere at (0,0,b) r=1000 → (-π/2, 1.5706400668742968, π, π/2) — odd west/east | internal, not translated: Cesium-specific pole result |
| 1507 |  | internal, not translated: a result-parameter variant of fromBoundingSphere |
| 1529 |  | internal, not translated: a JS argument check (fromBoundingSphere without a sphere) |
| 1537 |  | internal, not translated: pack |

### CesiumJS 1.148: packages/engine/Specs/Core/GeographicTilingSchemeSpec.js

| line | what it checks | here |
|---|---|---|
| 11 |  | internal, not translated: interface |
| 16 | 1×1 scheme, (0,0,0) → (-π,-π/2,π,π/2), EPSILON10 | translated: tiling.roots-cover-world, maths.tiling-scheme-godot (Godot) |
| 41 |  | internal, not translated: a result parameter (Cesium's API) |
| 68 | 2×2 scheme L1: (0,0)=NW,(1,0)=NE,(1,1)=SE,(0,1)=SW; rows share north/south, columns share west/east; NE.north > SE.north etc. | translated: tiling.numbered-from-southwest, maths.tiling-scheme-godot (Godot) |
| 99 | shared edges equal within EPSILON15 | translated: tiling.adjacent-share-sides, loader.180 (Godot), loader.180-equator (Godot), loader.equator (Godot), loader.meridian (Godot), loader.north-band (Godot), loader.south-band (Godot), tiling.cells-on-lines (Godot) |
| 129 |  | internal, not translated: the scheme's projection object |
| 135 | (0.1,0.2,0.3,0.4) rad → ×180/π, EPSILON13 | translated: maths.to-degrees |
| 158 |  | internal, not translated: a result parameter (Cesium's API) |
| 187 | scheme rect (0.1,0.2,0.3,0.4): (0.05,0.3),(0.2,0.1),(0.4,0.3),(0.2,0.5) → undefined | translated: tiling.outside-refused, maths.tiling-scheme-godot (Godot) |
| 202 | default 2×1: (-π/2, 0) L0 → (0,0); **(3π/4, π/2 = north pole) L1 → Cesium (3,0) = ours (3,1)** | translated: tiling.tile-of-tile-centre, maths.tiling-scheme-godot (Godot) |
| 222 | (0,0) L1 → Cesium (2,1) = **ours (2,1)** too: Cesium's southeast tile, counted from the north, is ours east and north, counted from the south | translated: tiling.point-on-line, loader.180 (Godot), loader.180-equator (Godot), loader.equator (Godot), loader.meridian (Godot), loader.north-band (Godot), loader.south-band (Godot), rect.contains-across-180 (Godot) |
| 231 | (π, -π/2) [antimeridian, south pole] L0 → (1,0) (clamped) | translated: tiling.corner-in-range, maths.tiling-scheme-godot (Godot) |
| 240 |  | internal, not translated: a result parameter (Cesium's API) |

### CesiumJS 1.148: packages/engine/Specs/Core/MortonOrderSpec.js

| line | what it checks | here |
|---|---|---|
| 4 |  | internal, not translated: JS arg check |
| 13 | x or y = -1 or 65536 → throws | translated: implicit-subtree.outside-refused [KNOWN RED PHP-246], implicit-subtree.outside-refused (Godot) [KNOWN RED PHP-248] |
| 28 | (0,0)=0,(1,0)=1,(0,1)=2,(1,1)=3,(2,0)=4,(3,0)=5,(2,1)=6,(3,1)=7,(7,5)=55,(65535,65535)=4294967295,(65535,0)=1431655765,(0,65535)=2863311530 | translated: coords.morton-and-tile-index-in-written-subtrees, morton.encode (Godot) |
| 46 |  | internal, not translated: a JS argument check (decode2D without input) |
| 52 | -1, 2^32 → throws | translated: implicit.decode-within-bits (Godot) [KNOWN RED PHP-248] |
| 61 |  | internal, not translated: a result-parameter variant of decode2D |
| 67 | inverse of :28 (e.g. 55 → [7,5]) | translated: morton.decode (Godot) |
| 85 | encode3D throws for undefined inputs | internal, not translated: a JS argument check (encode3D without inputs) |

### CesiumJS 1.148: packages/engine/Specs/Scene/Cesium3DTileSpec.js

| line | what it checks | here |
|---|---|---|
| 149 |  | internal, not translated: a tile object's destroy (memory lifecycle) |
| 161 | → RuntimeError | translated: tileset.bounding-volume-refused (Godot) [KNOWN RED PHP-262] |
| 174 | → RuntimeError | translated: tileset.bounding-volume-refused (Godot) [KNOWN RED PHP-262] |
| 187 | "replace" accepted with warning | translated: tileset.refine-refused (Godot) |
| 201 | content uri "" → an empty tile, with a deprecation warning | translated: tileset.root-content-refused (Godot) |
| 215 | inherits parent's / tileset's | translated: tileset.geometric-error-from-parent (Godot) |
| 249 |  | internal, not translated: a content bounding volume falling back to the tile's (ours has no content bounding volumes: the contract writes none) |
| 260 | a bounding sphere | translated: tileset.bounding-volume-refused (Godot) [KNOWN RED PHP-262] |
| 275 |  | inventory, no test (no plan: PHP-271) |
| 293 | region [-1.2,-1.2,0,0, **-34,-30**] → rectangle (-1.2,-1.2,0,0), min -34, max -30 | untranslated: tileset.tree-from-writer is a contract test of ours, not its translation |
| 313 | content region [-1.2,-1.2,0,0,-30,-34] (min>max!) accepted silently | inventory, no test (no plan: PHP-271) |
| 331 | an oriented bounding box | translated: tileset.bounding-volume-refused (Godot) [KNOWN RED PHP-262] |
| 408 | a tile transform moves its bounding sphere | translated: tileset.transform (Godot) [KNOWN RED PHP-275] |
| 542 |  | inventory, no test (no plan: PHP-272) |
| 591 |  | internal, not translated: rendering |
| 735 |  | internal, not translated: debug |
| 792 |  | internal, not translated: request scheduling |
| 864 | a tile transform scales its geometric error | translated: tileset.transform (Godot) [KNOWN RED PHP-275] |

### CesiumJS 1.148: packages/engine/Specs/Scene/Cesium3DTilesetSpec.js

| line | what it checks | here |
|---|---|---|
| 341 | asset.version "2.0" → RuntimeError "The tileset must be 3D Tiles version 0.0, 1.0, or 1.1" | translated: tileset.version-refused (Godot) |
| 355 | extensionsRequired ["unsupported_extension"] → RuntimeError "Unsupported 3D Tiles Extension: unsupported_extension" | translated: tileset.extension-required-refused (Godot) [KNOWN RED PHP-262] |
| 371 |  | translated: tileset.bad-json-refused (Godot) |
| 405 | tileset JSON 1.0 with properties loaded | untranslated: a 3D Tiles 1.0 tileset with properties, forms the contract does not have (1.0 refused: tileset.version-refused); ours reading its own tileset is tileset.implicit-roots-read |
| 492 | content with magic "xxxx" → tileFailed "Invalid tile content.", contentFailed | translated: format.magic, glb.magic-and-chunks (Godot) |
| 524 | 404 → contentFailed, error surfaced, no pending counters | translated: selection.failed-far-tile (Godot) |
| 558 | a tile whose content fails to process (b3dm version 0) → contentFailed, tileFailed | untranslated: b3dm content, which ours has not; a tile file that fails is selection.failed-far-tile (a missing file), a GLB that fails to read glb.magic-and-chunks |
| 681 | root without content: visited 5, drawn 4 | translated: tileset.empty-tiles (Godot) |
| 1074 | screen-space error not met → nothing visited | inventory, no test (screen-space-error selection: on the engine-trial roadmap, no ticket yet; ours selects by distance on the ground, Conventions; the lead's decision of 2026-12-03) |
| 1087 | outside the view frustum → nothing selected | untranslated: frustum culling; the game never culls by box (docs/TILES3D_FORMAT.md, Not handled: it selects by the tile's rectangle) |
| 1261 | additive refinement: root selected when its screen-space error is met | translated: tileset.refine-refused (Godot) |
| 1312 | root + 4 children, REPLACE; root suffices → visited 1, drawn 1 | translated: selection.coarse-and-near (Godot) |
| 1324 | visited 5, drawn 4 (root not drawn) | translated: selection.coarse-and-near (Godot) |
| 1335 | children wanted but loading → root still drawn (1), 4 pending | translated: selection.parent-until-children-ready (Godot) |
| 1353 |  | inventory, no test (no plan: PHP-271) |
| 1379 | C / E E / C C C C: root drawn until the 4 grandchildren load, then 4 drawn | translated: selection.parent-until-children-ready (Godot) |
| 1404 | C / E / C E / C: after zoom, 2 content tiles drawn | translated: selection.parent-until-children-ready (Godot) |
| 1428 |  | inventory, no test (no plan: PHP-272) |
| 1464 | REPLACE root, 4 children, child 3 content removed → 3 drawn (empty leaf does not block refinement) | translated: selection.empty-leaf-refines (Godot, WorldKit generates water at the content-free addresses) |
| 1488 |  | inventory, no test (no plan: PHP-272) |
| 1537 | a tileset of REPLACE and ADD tiles drawn | translated: tileset.refine-refused (Godot) |
| 1552 |  | internal, not translated: frustum/request-volume culling |
| 2343 | a tile request failing (404) raises tileFailed | translated: selection.failed-far-tile (Godot) |
| 3648 |  | internal, not translated: cache |
| 3765 | a tile transform propagated down the tree | translated: tileset.transform (Godot) [KNOWN RED PHP-275] |
| 4045 |  | internal, not translated: skipLevelOfDetail traversal |
| 5429 | implicit fixture (ADD, region root, subtreeLevels 2): visited 6, drawn 5 | translated: tileset.implicit-levels-refused (Godot); its ADD: tileset.refine-refused (Godot) |
| 5441 | a tileset with a JSON subtree drawn | translated: tileset.subtree-forms-refused (Godot) |
| 5453 | the tileset's root itself implicit (an octree: subtrees/0/0/0/0.subtree) | translated: tileset.octree-refused (Godot) |
| 5474 | REPLACE root with one child carrying implicitTiling (QUADTREE, subtreeLevels 3): child content URL ends "subtrees/0/0/0.subtree", coords L0 (0,0) | translated: tileset.implicit-roots-read (Godot) |
| 5492 |  | internal, not translated: debug labels |
| 5530 | a 1.0 tileset in the legacy 3DTILES_implicit_tiling extension drawn | translated: tileset.version-refused (Godot) |

### CesiumJS 1.148: packages/engine/Specs/Scene/GltfBufferViewLoaderSpec.js

| line | what it checks | here |
|---|---|---|
| 331 | bufferView 0: EXT_meshopt_compression {byteLength 124, byteStride 8, mode ATTRIBUTES, count 24} over the base64 at :155 → decoded 192 bytes byte-identical to base64 `fallbackPositionBufferBase64` at :153 | translated: meshopt.attributes-byte-exact |
| 356 | same vectors under KHR name | translated: glb.required-extension-refused [KNOWN RED PHP-263], glb.required-extension-refused (Godot) |
| 381 | KHR_meshopt_compression colours decoded | translated: glb.required-extension-refused [KNOWN RED PHP-263], glb.required-extension-refused (Godot) |

### CesiumJS 1.148: packages/engine/Specs/Scene/GltfJsonLoaderSpec.js

| line | what it checks | here |
|---|---|---|
| 600 | load throws if an unsupported extension is required (a cited line the inventory did not list) | translated: glb.required-extension-refused [KNOWN RED PHP-263], glb.required-extension-refused (Godot) |

### CesiumJS 1.148: packages/engine/Specs/Scene/GltfLoaderSpec.js

| line | what it checks | here |
|---|---|---|
| 698 | BoxVertexColors: COLOR_0 FLOAT VEC4, not normalized | translated: quant.attribute-types-refused [KNOWN RED PHP-267] |
| 1160 | Triangle with its index accessor's bufferView removed → loaded, indices undefined | translated: glb.primitive-without-indices [KNOWN RED PHP-275] |
| 1185 | TriangleWithoutIndices loaded | translated: glb.primitive-without-indices [KNOWN RED PHP-275] |
| 3211 | CESIUM_RTC → the model translated by its centre | translated: gltf.cesium-rtc-refused [KNOWN RED PHP-275] |
| 3221 | KHR_mesh_quantization, normalized UNSIGNED_BYTE POSITION, byteStride 4: accessor max 127 → loader min (0,0,0), **max dequantized to 127/255** each; normal min/max undefined | translated: quant.position-type-refused |
| 3257 | WEB3D_quantized_attributes loaded | translated: glb.required-extension-refused [KNOWN RED PHP-263], glb.required-extension-refused (Godot) |

### CesiumJS 1.148: packages/engine/Specs/Scene/Implicit3DTileContentSpec.js

| line | what it checks | here |
|---|---|---|
| 184 | a JSON subtree loaded | translated: implicit-subtree.forms-refused, tileset.subtree-forms-refused (Godot) |
| 202 | preorder child counts [2,4,0,0,0,0,4,0,0,0,0]: root has 2 children (L1 (0,0),(0,1)); each has 4 child-subtree placeholders | untranslated: implicit.tree-from-availability is a contract test of ours, not its translation |
| 222 |  | internal, not translated: lazy construction |
| 242 | placeholder subtree URLs = template({level,x,y}) | translated: uri.templates (Godot) |
| 271 |  | internal, not translated: lifecycle |
| 285 | preorder coords [L,x,y]: [0,0,0],[1,0,0],[2,0,0],[2,1,0],[2,0,1],[2,1,1],[1,0,1],[2,0,2],[2,1,2],[2,0,3],[2,1,3] | untranslated: implicit.tree-from-availability is a contract test of ours, not its translation |
| 323 | subtree root at L2 (2,1): its geometricError = root/4, its child (L3 (4,2)) = root/8; refine propagated | translated: implicit-loader.deeper-subtrees (Godot) |
| 383 |  | internal, not translated: Cesium's placeholder tile, a tree object ours has not |
| 395 |  | inventory, no test (no plan: PHP-272) |
| 412 |  | internal, not translated: tile extras kept on Cesium's tile objects; ours writes no extras on tiles |
| 424 |  | internal, not translated: a reference to the subtree object kept on each tile |
| 446 |  | internal, not translated: no subtree reference on placeholder tiles (Cesium's objects) |
| 466 |  | internal, not translated: the content object destroyed |
| 484 |  | internal, not translated: Cesium3DTileContent's default properties |
| 507 | root subtree → "https://example.com/0/0/0.subtree" | translated: uri.templates (Godot) |
| 519 | L0 (0,0) has no content (no URL); L1 (0,0) and (0,1) get template URLs | untranslated: implicit.tree-from-availability is a contract test of ours, not its translation |
| 559 | 8 placeholders at L2: (0,0),(1,0),(0,1),(1,1),(0,2),(1,2),(0,3),(1,3) (= child bits 0-3 and 8-11), URLs from subtree template | untranslated: implicit.child-subtrees is a contract test of ours, not its translation |
| 677 | a glTF JSON subtree loaded | translated: implicit-subtree.forms-refused, tileset.subtree-forms-refused (Godot) |
| 697 | a GLB subtree loaded | translated: implicit-subtree.forms-refused, tileset.subtree-forms-refused (Godot) |
| 713 | every implicit tile gets the root refine | translated: selection.coarse-and-near (Godot) |
| 734 | geometricError(L) = root/2^L exactly | translated: implicit-loader.deeper-subtrees (Godot) |
| 755 | box subdivision | translated: tileset.bounding-volume-refused (Godot) [KNOWN RED PHP-262] |
| 802 | an implicit root's transform given to its tiles | translated: tileset.transform (Godot) [KNOWN RED PHP-275] |
| 837 |  | untranslated: an argument check of Cesium's deriveBoundingVolumeS2 (parentIsPlaceholderTile undefined): no function of ours takes that argument. Deriving S2 cells is an inventory row (TestImplicitQuadtreeLoader.cpp:521) on PHP-271 (it cites :843, the parent tile's check). |
| 843 | throws if parentTile is undefined (a cited line the inventory did not list) | internal, not translated: a JS argument check (no parent tile given) |
| 896 | subdivides correctly using QUADTREE (a cited line the inventory did not list) | inventory, no test (no plan: PHP-271) |
| 930 | subdivides correctly using OCTREE (a cited line the inventory did not list) | translated: tileset.octree-refused (Godot) |
| 979 | throws if rootBox is undefined | internal, not translated: a JS argument check (no root box given) |
| 1035 |  | internal, not translated: JS arg checks |
| 1077 | root (-1°,-2°,3°,2°, h 0..20), L2 x=1 **y=3** → (0°,1°,1°,2°, 0..20) [y=3 is the northmost row], EPSILON9 abs | translated: region.implicit-subdivision-is-the-grid |
| 1087 |  | inventory, no test (no plan: PHP-271) |
| 1097 | root (90°,-45°,-90°,45°, 0..20) [crosses antimeridian], L1 x=1 y=0 → (**180°**,-45°,-90°,0°, 0..20), EPSILON9 | inventory, no test (no plan: PHP-271) |
| 1119 |  | internal, not translated: cache trimming |
| 1181 | 3DTILES_multiple_contents of one content transcoded as a regular tile | translated: tileset.multiple-contents-refused (Godot) [KNOWN RED PHP-275] |
| 1416 |  | inventory, no test (no plan: PHP-272) |
| 1428 | group metadata gets transcoded correctly (a cited line the inventory did not list) | inventory, no test (no plan: PHP-272) |

### CesiumJS 1.148: packages/engine/Specs/Scene/ImplicitAvailabilityBitstreamSpec.js

| line | what it checks | here |
|---|---|---|
| 5 |  | internal, not translated: ctor |
| 11 | lengthBits 17 with 2 bytes → RuntimeError | translated: implicit-subtree.bitstream-length [KNOWN RED PHP-255], implicit-subtree.bitstream-length (Godot) |
| 20 | constant true, 21 bits → all true | translated: implicit-subtree.constant-every-bit |
| 32 | bytes [0xfa,0x01], 9 bits → F,T,F,T,T,T,T,T,T | translated: implicit-subtree.bit-order, implicit-subtree.bit-order (Godot) |
| 48 | 10 bits: getBit(-1), getBit(10) → throw | translated: implicit-subtree.outside-refused [KNOWN RED PHP-246], implicit-subtree.outside-refused (Godot) [KNOWN RED PHP-248] |
| 62 | availableCount 3 kept as given | untranslated: Cesium stores a given availableCount (3, its bits 0x07) as given. With a count its bits agree with, storing and counting answer alike, so a translation only reads back the count the test wrote; no Cesium test gives a count unlike the bits, so how ours treats one (node keeps it, the game refuses it) has no Cesium test (both sides). |
| 71 | [0xff,0x02], 10 bits → 9 | translated: implicit-subtree.available-count [KNOWN RED PHP-275], implicit-subtree.available-count (Godot) |
| 80 |  | internal, not translated: lazy option |

### CesiumJS 1.148: packages/engine/Specs/Scene/ImplicitSubdivisionSchemeSpec.js

| line | what it checks | here |
|---|---|---|
| 4 | OCTREE 8, QUADTREE 4 | translated: implicit.subdivision-scheme |
| 18 | "BINARY_TREE" → throws | translated: implicit-loader.scheme-refused (Godot) |

### CesiumJS 1.148: packages/engine/Specs/Scene/ImplicitSubtreeSpec.js

| line | what it checks | here |
|---|---|---|
| 245 |  | internal, not translated: ctor |
| 255 |  | internal, not translated: ctor |
| 265 |  | internal, not translated: ctor |
| 271 |  | internal, not translated: plumbing |
| 288 |  | internal, not translated: a JS argument check (fromSubtreeJson without JSON or bytes) |
| 300 | binary subtree: tile "11010", content "11000", childSubtree "1111000010100000" (16 bits) → every bit reads back | translated: subtree.internal-buffer, subtree.internal-buffer (Godot) |
| 325 | same bits from external.bin; fetched once | translated: subtree.unused-external-buffer [KNOWN RED PHP-275], subtree.unused-external-buffer.game (Godot) |
| 367 | JSON subtree constants 1/1/0 | translated: subtree.quadtree-constants, subtree.quadtree-constants (Godot) |
| 390 | availability from a JSON subtree and external buffers | translated: implicit-subtree.forms-refused, tileset.subtree-forms-refused (Godot) |
| 437 | legacy key `bufferView` instead of `bitstream` | translated: subtree.legacy-buffer-view-refused [KNOWN RED PHP-275], subtree.legacy-buffer-view-refused (Godot) |
| 465 | subtree bytes at offset 8 inside a larger buffer | internal, not translated: JS typed-array view handling |
| 512 | contentAvailability.bitstream = 0 (same as tile) | translated: subtree.shared-bitstream, subtree.shared-bitstream (Godot) |
| 555 | an external buffer holding availability fetched | translated: subtree.unused-external-buffer [KNOWN RED PHP-275], subtree.unused-external-buffer.game (Godot) |
| 591 |  | translated: subtree.unused-external-buffer [KNOWN RED PHP-275], subtree.unused-external-buffer.game (Godot) |
| 633 | no contentAvailability → content bits all false | translated: subtree.missing-content-availability [KNOWN RED PHP-275], subtree.missing-content-availability (Godot) |
| 670 | binary subtree with constants tile 1, content 1, child 0 (5/5/16 bits) | translated: subtree.quadtree-constants, subtree.quadtree-constants (Godot) |
| 708 | octree getLevelOffset(2) = 9 | translated: subtree.level-offset, subtree.level-offset (Godot) |
| 741 | subtree root L2 (0,0), subtreeLevels 2: L0 tile and L5 tile → RuntimeError | translated: subtree.tile-outside-refused [KNOWN RED PHP-246], subtree.tile-outside-refused (Godot) [KNOWN RED PHP-248] |
| 802 | tile "11000": L1 (0,0) → index 1, available (tile+content); L1 (1,1) → index 4, unavailable | translated: subtree.tile-index, subtree.tile-index (Godot) |
| 878 | L0 and L5 vs subtree at L2 → RuntimeError | untranslated: getChildSubtreeIndex at a level other than the child subtrees' throws; readSubtree's childSubtree(x, y) takes no level, so that cannot be asked / Godot side: getChildSubtreeIndex at a level other than the child subtrees' throws; Tiles3DSubtree.child_subtree(x, y) takes no level, so there is nothing to ask (same on node). / getChildSubtreeIndex at a level other than the child subtrees' throws; readSubtree's childSubtree(x, y) and the game's child_subtree(x, y) take no level, so it cannot be asked (both sides). |
| 937 | child bits "100000000000000": L2 (0,0) → 0 available; L2 (1,1) → 3 unavailable | translated: subtree.child-subtree-index, subtree.child-subtree-index (Godot) |
| 1007 | octree 341 → 42 | inventory, no test (no plan: PHP-271) |
| 1042 |  | inventory, no test (no plan: PHP-271) |
| 1080 | octree, no buffers at all, constants 1/0/0 | translated: subtree.constant-only, subtree.constant-only (Godot) |
| 1121 |  | internal, not translated: lifecycle |
| 1206 | contentIsAvailableAtIndex(0, 100) over a subtree of two contents → DeveloperError | untranslated: a content index past the subtree's contents; ours has one content per subtree and refuses two (subtree.missing-content-availability) |
| 1247 | contentAvailability of two entries (constant 1; bitstream 10011 in an external buffer) → each content's availability | translated: subtree.missing-content-availability [KNOWN RED PHP-275], subtree.missing-content-availability (Godot) |
| 1295 | the same in the legacy schema | translated: subtree.missing-content-availability [KNOWN RED PHP-275], subtree.missing-content-availability (Godot) |
| 1529 |  | inventory, no test (no plan: PHP-272) |
| 2995 | throws without gltf | internal, not translated: a JS argument check (no glTF given) |
| 3216 | bufferView without byteOffset, 1 byte 0x1F, tile bits 5 → all 5 available; content/child constant 0 | translated: subtree.view-without-byte-offset [KNOWN RED PHP-247], subtree.view-without-byte-offset (Godot) |

### CesiumJS 1.148: packages/engine/Specs/Scene/ImplicitTileCoordinatesSpec.js

| line | what it checks | here |
|---|---|---|
| 45 | subtreeLevels 6, L4 (3,2) stored; z undefined | translated: implicit.coords-in-range |
| 63 |  | inventory, no test (no plan: PHP-271) |
| 82 | L-1; x-1; y-1; L0 x=4; L0 y=4 → throw | translated: implicit.coords-in-range, implicit.coords-outside-grid-refused [KNOWN RED PHP-254] |
| 109 | the constructor throws for invalid octree inputs | internal, not translated: a JS argument check (octree coordinates out of range) |
| 121 | undefined; scheme mismatch; subtreeLevels mismatch | internal, not translated: class plumbing |
| 147 | (0,0,0)+(0,0,0)=(0,0,0); (0,0,0)+(1,1,1)=(1,1,1); **(1,1,1)+(2,3,3)=(3,7,7)** [x = (x0<<L)+dx] | translated: implicit.descendant |
| 167 |  | inventory, no test (no plan: PHP-271) |
| 187 | offset undefined/-1; (0,0,0).ancestor(1) → throw | translated: implicit.parent-chain |
| 204 | (1,0,0)↑1=(0,0,0); (1,1,1)↑1=(0,0,0); (2,3,3)↑1=(1,1,1); (2,3,3)↑2=(0,0,0) | translated: coords.ancestors |
| 236 |  | inventory, no test (no plan: PHP-271) |
| 268 | descendant above ancestor; (1,0,0)→(2,3,3) not a descendant; mismatches → throw | untranslated: getOffsetCoordinates to a non-descendant throws; we have no offset function and readSubtree takes only coordinates relative to its root / getOffsetCoordinates to a non-descendant throws; we have no offset function. Its nearest form in ours, a subtree asked for coordinates outside it, is the missing bounds check (PHP-246 node, PHP-248 game), already checked by subtree.tile-outside-refused and implicit-subtree.outside-refused. |
| 305 | (0,0,0)→(2,3,3) = (2,3,3); **(1,1,1)→(2,2,2) = (1,0,0)** | translated: implicit.offset-in-subtree |
| 331 |  | inventory, no test (no plan: PHP-271) |
| 357 | childIndex undefined, -1, 10 → throw | untranslated: getChildCoordinates with an index outside 0..3 throws; childTiles takes no child index / getChildCoordinates with an index outside 0..3 throws; childTiles takes no child index. |
| 370 | (1,0,0): child0=(2,0,0), **child1=(2,1,0) (+x), child2=(2,0,1) (+y)**, child3=(2,1,1) | translated: coords.child-order |
| 390 |  | inventory, no test (no plan: PHP-271) |
| 426 | subtreeLevels 2: (0,0,0)→(0,0,0); (1,1,1)→(0,0,0); (2,3,3)→(2,3,3); (3,7,7)→(2,3,3) | translated: implicit.subtree-of-tile |
| 452 |  | inventory, no test (no plan: PHP-271) |
| 478 | (0,0,0) and (1,1,1) (in root subtree) → throw | untranslated: getParentSubtreeCoordinates of a root-subtree tile throws; we have no parent-subtree function (the old test cited it but checked nothing) / getParentSubtreeCoordinates of a root-subtree tile throws; we have no parent-subtree function. |
| 490 | (2,0,0)→(0,0,0); (2,3,3)→(0,0,0); (3,7,7)→(0,0,0); (4,0,0)→(2,0,0); (4,15,15)→(2,3,3) | translated: implicit.subtree-of-tile |
| 522 |  | inventory, no test (no plan: PHP-271) |
| 554 |  | internal, not translated: plumbing |
| 577 | self → false; (0,0,0)⊃(1,1,1) true; reverse false; (0,0,0)⊃(3,7,7) true; (1,0,0)⊃(2,3,3) false | translated: implicit.is-ancestor |
| 604 |  | inventory, no test (no plan: PHP-271) |
| 631 |  | internal, not translated: a JS argument check (isEqual with invalid inputs) |
| 638 | (mostly octree fixtures) | internal, not translated: equals |
| 679 | L0 true; L1, L2 false | translated: implicit.subtree-of-tile |
| 685 | subtreeLevels 2: L0 true, L1 false, L2 true, L3 false | translated: implicit.subtree-of-tile |
| 692 | L0 false, L1 true, L2 false, L3 true | translated: implicit.subtree-of-tile |
| 699 | L4 (3,2) → 1 | translated: coords.child-order, implicit.morton-relative (Godot) |
| 706 |  | inventory, no test (no plan: PHP-271) |
| 714 | L4 (5,11) → 155 | translated: coords.morton-and-tile-index-in-written-subtrees, implicit.morton-relative (Godot) |
| 721 |  | inventory, no test (no plan: PHP-271) |
| 729 | subtreeLevels 6, L3, morton 42 → (3, x=0, y=7) | translated: implicit.morton-relative, implicit.morton-relative (Godot) |
| 746 |  | inventory, no test (no plan: PHP-271) |
| 763 | L4 (5,11) → 85+155 = 240 | translated: coords.morton-and-tile-index-in-written-subtrees, coords.tile-index (Godot) |
| 773 |  | inventory, no test (no plan: PHP-271) |
| 784 | subtreeLevels 6, index 63 → L3 (0,7) | translated: coords.morton-and-tile-index-in-written-subtrees, coords.from-tile-index (Godot), implicit.morton-relative (Godot) |
| 803 |  | inventory, no test (no plan: PHP-271) |
| 822 | L4 (3,2) → {level:4,x:3,y:2} | translated: coords.template-values |
| 833 |  | inventory, no test (no plan: PHP-271) |

### CesiumJS 1.148: packages/engine/Specs/Scene/ImplicitTilesetSpec.js

| line | what it checks | here |
|---|---|---|
| 72 | QUADTREE, subtreeLevels 3, availableLevels 5, region bv, refine, geometricError 500, content & subtree URI templates resolved against tileset URL | translated: tileset.implicit-levels-refused (Godot); its refine ADD: tileset.refine-refused (Godot) |
| 94 |  | internal, not translated: Cesium's template of the tile JSON kept on its object |
| 108 |  | internal, not translated: other extensions kept on Cesium's template; the contract has none on a root |
| 126 |  | internal, not translated: Cesium's template of the content JSON kept on its object |
| 136 | no content → contentUriTemplates [] | translated: tileset.root-content-refused (Godot) |
| 148 | 3DTILES_bounding_volume_S2 read | translated: tileset.bounding-volume-refused (Godot) [KNOWN RED PHP-262] |
| 175 | implicit root with sphere → RuntimeError | translated: implicit-loader.sphere-refused (Godot) [KNOWN RED PHP-257] |
| 189 | implicit tiling gathered from the legacy 3DTILES_implicit_tiling extension | translated: tileset.version-refused (Godot) |
| 211 | maximumLevel in the legacy 3DTILES_implicit_tiling extension read | translated: tileset.version-refused (Godot) |
| 276 | a bounding sphere on a legacy implicit root refused | translated: tileset.bounding-volume-refused (Godot) [KNOWN RED PHP-262] |
| 322 | content URIs gathered from a contents array | translated: tileset.multiple-contents-refused (Godot) [KNOWN RED PHP-275] |
| 402 | content URIs gathered from 3DTILES_multiple_contents (legacy) | translated: tileset.multiple-contents-refused (Godot) [KNOWN RED PHP-275] |
| 442 | stores metadataSchema | internal, not translated: a constructor storing its argument (the metadata schema) |

### CesiumJS 1.148: packages/engine/Specs/Scene/Model/ModelReaderSpec.js

| line | what it checks | here |
|---|---|---|
| 240 | plain vs plain_interleaved, EPSILON3 | internal, not translated: interleaved float data read, a layout our writer never writes |
| 266 | Draco data read | translated: glb.required-extension-refused [KNOWN RED PHP-263], glb.required-extension-refused (Godot) |
| 292 | Specs/Data/Models/glTF-2.0/unitSquare/unitSquare11x11_meshopt.glb (EXT_meshopt_compression **+ KHR_mesh_quantization**: POSITION SHORT normalized min (-32767,-32767,0) max (32767,32767,0), node translation (0.5,0.5,0) sc | translated: quant.meshopt-equals-plain |
| 318 | KHR_meshopt_compression data read | translated: glb.required-extension-refused [KNOWN RED PHP-263], glb.required-extension-refused (Godot) |
| 331 | unitSquare11x11_quantized_interleaved.glb (KHR_mesh_quantization, SHORT normalized positions + node TRS) ≡ plain, EPSILON3 | translated: quant.position-type-refused |
| 357 | normalized USHORT texcoords ≡ float, EPSILON3 | translated: quant.attribute-types-refused [KNOWN RED PHP-267] |
| 383 | normalized USHORT texcoords, interleaved ≡ float | translated: quant.attribute-types-refused [KNOWN RED PHP-267] |
| 410 | KHR_mesh_quantization ≡ plain, EPSILON3 | translated: quant.attribute-types-refused [KNOWN RED PHP-267] |
| 436 | quantized USHORT texcoords, interleaved ≡ float | translated: quant.attribute-types-refused [KNOWN RED PHP-267] |
| 585 | deinterleaved floats of stride 24 | translated: quant.u16-stride-8-decode |
| 612 | byteOffset respected when deinterleaving | untranslated: an accessor byteOffset inside an interleaved view: our writer gives each accessor a view of its own and no byteOffset (glb-writer.mjs), so no tile of ours has one |
| 638 | [0,128,255] → 0, ~0.502, 1 (toBeCloseTo 5 dp) | translated: quant.attribute-types-refused [KNOWN RED PHP-267] |
| 660 | [0,65535,32768] → 0, 1 (5 dp), 32768/65535 (3 dp) | translated: glb.normalized-decode (Godot) |
| 679 | e.g. Uint16 [100,200,300], step (0.01,0.02,0.03), offset (1,2,3) → (2,6,12), 3 dp | internal, not translated: Cesium's internal quantization record (Draco/WEB3D); same arithmetic as our rectangle/height-range mapping, cond. |
| 818 | raw Uint16 [100..600] returned unchanged | translated: quant.u16-stride-8-decode, glb.u16-positions (Godot) |
| 882 | same as :660 from typedArray | internal, not translated: duplicate path |

### CesiumJS 1.148: packages/engine/Specs/Scene/Model/ModelRuntimePrimitiveSpec.js

| line | what it checks | here |
|---|---|---|
| 276 |  | internal, not translated: the renderer's dequantization pipeline stages (Cesium's draw setup, not a read) |

### CesiumJS 1.148: packages/engine/Specs/Scene/Model/ModelUtilitySpec.js

| line | what it checks | here |
|---|---|---|
| 37 |  | internal, not translated: a JS argument check (hasQuantizedAttributes of undefined) |

### CesiumJS 1.148: packages/engine/Specs/Scene/QuadtreeTileSpec.js

| line | what it checks | here |
|---|---|---|
| 14 |  | internal, not translated: globe plumbing |
| 120 | 3×3 L0: west of x0 is x2 (wrap), east of x2 is x0; north of row 0 and south of row 2 undefined | translated: maths.neighbours |
| 201 |  | translated: maths.neighbours |
| 224 |  | translated: maths.neighbours |
| 273 | 2×1 scheme: west of west-root's SW child = east-root's SE child; west of WNW = ENE; and the reverse | translated: maths.neighbours-across-180-in-writer |
| 296 |  | translated: maths.neighbours |
| 337 | counts 1/4/2/2; order NW,NE,SW,SE | internal, not translated: globe plumbing (order is Cesium's) |
| 387 |  | internal, not translated: a terrain tile's position cache |

### CesiumJS 1.148: packages/engine/Specs/Scene/ResourceCacheKeySpec.js

| line | what it checks | here |
|---|---|---|
| 398 |  | internal, not translated: cache |

### CesiumJS 1.148: packages/engine/Specs/Scene/TileBoundingRegionSpec.js

| line | what it checks | here |
|---|---|---|
| 42 |  | internal, not translated: ctor |
| 48 |  | internal, not translated: ctor |
| 64 |  | internal, not translated: ctor defaults |
| 74 |  | internal, not translated: ctor |
| 86 |  | internal, not translated: a JS argument check (distanceToCamera without a frame state) |
| 92 | camera at (west+1e-6, south, 0) → 0 exactly | translated: selection.distance-boundaries (Godot) |
| 101 | camera at (west, south, h=2) above max 1 → 1.0, EPSILON6 | translated: selection.distance-boundaries (Godot) |
| 109 | rect (-0.001,-0.001,0.001,0.001), h 0..10: camera (0,0,20) → 10 (EPSILON3); (0,0,5) → 0; SW corner −1e-4 rad each → ECEF distance to SW corner (EPSILON1); NE likewise | translated: selection.distance-boundaries (Godot) |
| 163 | GeographicTilingScheme tile (5,0,2) [= ours (5,3,2)], camera at mid-lon on its south edge, h 0 → distance < 1e-8·a (~0.064 m). Test quirk: `.south -= EPSILON8` sets an unused property, so the camera is exactly on the edg | translated: selection.distance-boundaries (Godot) |
| 192 | tile (4,3,2) [= ours (4,0,2)], camera on north edge → < 1e-8·a (same quirk) | translated: selection.distance-boundaries (Godot) |
| 221 |  | internal, not translated: 2D mode |
| 261 |  | internal, not translated: debug |
| 267 |  | internal, not translated: debug |
| 272 |  | internal, not translated: culling |
| 278 |  | internal, not translated: culling |

### CesiumJS 1.148: packages/engine/Specs/Scene/findMeshoptExtensionSpec.js

| line | what it checks | here |
|---|---|---|
| 4 |  | internal, not translated: helper |
| 13 |  | translated: meshopt.attributes-byte-exact |
| 28 | KHR_meshopt_compression found | translated: glb.required-extension-refused [KNOWN RED PHP-263], glb.required-extension-refused (Godot) |
| 44 | KHR_meshopt_compression preferred | translated: glb.required-extension-refused [KNOWN RED PHP-263], glb.required-extension-refused (Godot) |

### cesium-native v0.67.0: Cesium3DTiles/test/TestBoundingVolume.cpp

| line | what it checks | here |
|---|---|---|
| 33 | :74 region same spec array → BoundingRegion (Approx); others other volume types | untranslated: tileset.tree-from-writer is a contract test of ours, not its translation |
| 149 | volumes read from glTF-encoded tilesets | inventory, no test (no plan: PHP-272) |
| 262 | OBB conversion | internal, not translated: culling helper |
| 348 | :368 two bounding regions of two real cities (h 0..300), disjoint →  | untranslated: testIntersection of oriented boxes and of bounding regions: nothing of ours intersects two tile volumes (the loader selects by the focus's distance to a tile's rectangle, WorldLoader._dist; boundsOverlap is a plan-metre helper of the build, never used on tile regions). |

### cesium-native v0.67.0: Cesium3DTiles/test/TestFileFormat.cpp

| line | what it checks | here |
|---|---|---|
| 40 | first 4 bytes of a glb → "glTF"; custom length 9 → "testmagic"; "glb" (3 bytes) or empty → "" | translated: format.magic, glb.magic-and-chunks (Godot) |
| 78 | GltfBinary→"glTF", SubtreeBinary→"subt", b3dm/cmpt/i3dm/pnts; JSON types → "" | translated: format.magic |
| 102 | "glTF"/"subt" etc.; "nope", "", **"GLTF"** → Unknown (case-sensitive); round-trip | translated: format.magic, glb.magic-and-chunks (Godot) |
| 137 | detects tileset.json by `root`, glTF by `asset`, JSON subtree by `tileAvailability`, GeoJSON, layer.json | internal, not translated: content sniffing heuristics |
| 227 | "glTF...."→GltfBinary, "subt...."→SubtreeBinary, b3dm/cmpt/i3dm/pnts; `{"a":1}`, "ab", empty → Unknown | translated: format.magic, glb.magic-and-chunks (Godot) |

### cesium-native v0.67.0: Cesium3DTiles/test/TestImplicitTilingUtilities.cpp

| line | what it checks | here |
|---|---|---|
| 27 | container | grouped row (a TEST_CASE container): — |
| 28 | parent (11,2,3) → exactly 4 children in order **(12,4,6),(12,5,6),(12,4,7),(12,5,7)** (x fastest = Morton order) | translated: implicit.child-order |
| 59 | (11,2,3,4) → 8 children | inventory, no test (no plan: PHP-271) |
| 97 | base `"https://example.com"`, template `"tiles/{level}/{x}/{y}"`, (11,2,3) → `"https://example.com/tiles/11/2/3"` | translated: implicit.uri-template, implicit-loader.tileset-parse (Godot) |
| 106 | `{z}` | inventory, no test (no plan: PHP-271) |
| 117 | (11,2,3) → `morton2D_64_encode(2,3)` (= 14, derived; level ignored, absolute x/y) | translated: implicit.morton-relative, implicit.morton-relative (Godot) |
| 124 | morton3D | inventory, no test (no plan: PHP-271) |
| 133 | root (11,2,3), tile (12,5,6) → 1 | translated: implicit.morton-relative, implicit.morton-relative (Godot) |
| 141 | → 1 | inventory, no test (no plan: PHP-271) |
| 151 | (2,1,2) → (1,0,1) → (0,0,0) → nullopt | translated: implicit.parent-chain |
| 166 |  | inventory, no test (no plan: PHP-271) |
| 183 | subtreeLevels 5, (10,2,3) → (10,2,3); subtreeLevels 4 → (8,0,0) | translated: implicit.subtree-of-tile |
| 193 |  | inventory, no test (no plan: PHP-271) |
| 205 | root (0,0,0) + (11,2,3) → (11,2,3); (11,2,3)+(11,2,3) → (0,0,0); (11,2,3)+(12,5,7) → (1,1,1) | translated: implicit.offset-in-subtree |
| 220 |  | inventory, no test (no plan: PHP-271) |
| 236 | 0→1, 1→2, 2→4 | translated: implicit.level-denominator |
| 244 | root OBB centre (1,2,3), half-axes diag 10: (1,0,0)→centre (-4,-3,3) lengths (10,10,20); (1,1,0)→(6,-3,3); (1,0,1)→(-4,7,3). Exact | inventory, no test (no plan: PHP-271) |
| 269 |  | inventory, no test (no plan: PHP-271) |
| 303 | root rect `(1,2,3,4)` rad, h 10..20: (1,0,0) → W1 S2 E2 N3; (1,1,0) → W2 S2 E3 N3; (1,0,1) → W1 S3 E2 N4; heights stay 10..20. **Exact `==`** | translated: region.implicit-subdivision-is-the-grid |
| 344 | heights split 10..15 / 15..20 | inventory, no test (no plan: PHP-271) |
| 397 |  | inventory, no test (no plan: PHP-271) |
| 499 |  | inventory, no test (no plan: PHP-271) |
| 897 | JSON BoundingVolume with box+region+S2: child (1,1,0) region → W2 S2 E3 N3 h 10..20 (its box and S2 parts not asked here: inventory rows, PHP-271) | translated: implicit-loader.derived-regions |
| 959 |  | inventory, no test (no plan: PHP-271) |

### cesium-native v0.67.0: Cesium3DTiles/test/TestSubtreeAvailability.cpp

| line | what it checks | here |
|---|---|---|
| 91 | container | grouped row (a TEST_CASE container): — |
| 92 | levels 5, tile const true, subtree const false, content const false: isTileAvailable(4, morton(3,1)) true; isContentAvailable(5, morton(3,1)) false; isSubtreeAvailable(morton(3,1)) false | translated: implicit-subtree.constant-availability, implicit-subtree.constant-availability (Godot) |
| 122 | levels 5, bitstreams. Tile+content available: (0,0,0),(1,1,0),(2,2,2),(2,3,1). Unavailable: (1,1,1),(1,0,0),(2,0,2),(2,3,0),(3,0,4) and **illegal ids** (0,1,1),(2,12,1),(12,16,14) → false, no crash. Child subtrees availa | translated: implicit-subtree.bitstream-ids, implicit-subtree.outside-refused [KNOWN RED PHP-246], implicit-subtree.bitstream-ids (Godot), implicit-subtree.outside-refused (Godot) [KNOWN RED PHP-248] |
| 261 | levels 5. Available (tile=content): (0,0,0),(1,0,0),(1,1,0),(2,2,2),(2,3,2),(2,0,0),(3,1,0). Unavailable: (1,0,1),(1,1,1),(2,2,3),(2,3,1),(2,1,0),(3,2,0). Subtrees available (5,31,31),(5,30,28),(5,20,10),(5,11,1); unavai | grouped row (a TEST_CASE container): — |
| 295 | binary `subt` (helper) round-trips all of the above via `loadSubtree` | translated: implicit-subtree.bitstream-ids, implicit-subtree.bitstream-ids (Godot) |
| 344 | tile+content **constant 1**, child subtrees bitstream: every tile (incl. "unavailable" list) available; subtree list as above | translated: implicit-subtree.mixed-constant-bitstream, implicit-subtree.mixed-constant-bitstream (Godot) |
| 393 | tile/content const 1, subtree const 0: all tiles available, no child subtrees | translated: implicit-subtree.constants-only, implicit-subtree.constants-only (Godot) |
| 442 | same data as JSON + external buffer | translated: implicit-subtree.forms-refused, tileset.subtree-forms-refused (Godot) |
| 478 | JSON subtree, tiles and content bitstreams, child subtrees constant 0 | translated: implicit-subtree.forms-refused, tileset.subtree-forms-refused (Godot) |
| 514 | each → load fails (no value) | translated: implicit-subtree.ill-formed-refused [KNOWN RED PHP-255], implicit-subtree.ill-formed-refused (Godot) |
| 582 | `3DTILES_subtree` glTF subtree with constants loads | translated: implicit-subtree.forms-refused, tileset.subtree-forms-refused (Godot) |
| 629 | levels 5, false → (0,0,0),(4,15,15) unavailable; true → available | internal, not translated: in-memory construction API (writer side may want it) |
| 667 | set tile (4,15,15) unavailable → constant replaced by bitstream; set content / child-subtree (5,31,31) available; earlier bits survive buffer growth | untranslated: implicit-subtree.writer-bitstreams is a contract test of ours, not its translation |

### cesium-native v0.67.0: Cesium3DTiles/test/TestSubtreeInterop.cpp

| line | what it checks | here |
|---|---|---|
| 42 | conversion between 1.1 subtree JSON and Cesium's internal glTF `3DTILES_subtree` model | internal, not translated: Cesium's internal representation |

### cesium-native v0.67.0: Cesium3DTiles/test/TestTileBoundingVolumes.cpp

| line | what it checks | here |
|---|---|---|
| 25 | container | grouped row (a TEST_CASE container): — |
| 26 | spec box `[0,0,10, 100,0,0, 0,100,0, 0,0,10]` → centre (0,0,10), half-axis lengths 100,100,10; round-trip | inventory, no test (no plan: PHP-271) |
| 54 | `[0,0,10,141.4214]` round-trip | inventory, no test (no plan: PHP-271) |
| 74 | spec region `[-1.3197004795898053, 0.6988582109, -1.3196595204101946, 0.6988897891, 0, 20]` = W,S,E,N rad, minH, maxH → same values (Approx); set/get round-trips exactly | untranslated: tileset.tree-from-writer is a contract test of ours, not its translation |
| 102 |  | inventory, no test (no plan: PHP-271) |
| 130 |  | inventory, no test (no plan: PHP-271) |
| 169 | empty BoundingVolume → no box/sphere/region/S2 | translated: tileset.bounding-volume-refused (Godot) [KNOWN RED PHP-262] |

### cesium-native v0.67.0: Cesium3DTiles/test/TestTileRefine.cpp

| line | what it checks | here |
|---|---|---|
| 12 | container | grouped row (a TEST_CASE container): — |
| 13 | "REPLACE" → Replace; "ADD" → Add | translated: tileset.refine-refused (Godot) |
| 23 | "replace" → Replace **with a warning** (accepted) | translated: tileset.refine-refused (Godot) |
| 35 | "bad input" → no value, errors non-empty | translated: tileset.refine-refused (Godot) |

### cesium-native v0.67.0: Cesium3DTiles/test/TestTileTransform.cpp

| line | what it checks | here |
|---|---|---|
| 12 | 16 values 1..16 → **column-major** dmat4 cols (1,2,3,4),(5,6,7,8),(9,10,11,12),(13,14,15,16), eps 1e-14; 15 values → nullopt; **17 values → extras ignored**, still parsed | translated: tileset.transform (Godot) [KNOWN RED PHP-275] |
| 120 | writes 16 column-major values; clobbers a 17-element array to exactly 16 | untranslated: setTransform writes a tile transform as 16 numbers: no tile of ours has a transform (the contract: no transform anywhere in the tileset), so our writer has no input to give; tileset.tree-from-writer checks none is written. Reading one (:12) is tileset.transform. |

### cesium-native v0.67.0: Cesium3DTilesSelection/test/MockTilesetContentManager.cpp

| line | what it checks | here |
|---|---|---|
| 1 |  | internal, not translated: test helper |

### cesium-native v0.67.0: Cesium3DTilesSelection/test/SimplePrepareRendererResource.h

| line | what it checks | here |
|---|---|---|
| 1 |  | internal, not translated: test helper |

### cesium-native v0.67.0: Cesium3DTilesSelection/test/TestContentGroup.cpp

| line | what it checks | here |
|---|---|---|
| 166 | additive refinement with content groups | translated: tileset.refine-refused (Godot) |
| 347 | additive refinement with content groups | translated: tileset.refine-refused (Godot) |

### cesium-native v0.67.0: Cesium3DTilesSelection/test/TestGltfModifier.cpp

| line | what it checks | here |
|---|---|---|
| 67 |  | internal, not translated: modifier queues |

### cesium-native v0.67.0: Cesium3DTilesSelection/test/TestITwinRealityDataContentLoader.cpp

| line | what it checks | here |
|---|---|---|
| 179 |  | internal, not translated: iTwin client |

### cesium-native v0.67.0: Cesium3DTilesSelection/test/TestITwinRealityDataContentLoaderFactory.cpp

| line | what it checks | here |
|---|---|---|
| 20 |  | internal, not translated: iTwin client |

### cesium-native v0.67.0: Cesium3DTilesSelection/test/TestImplicitOctreeLoader.cpp

| line | what it checks | here |
|---|---|---|
| 59 | an implicit octree loaded | translated: tileset.octree-refused (Godot) |
| 258 | Test tile subdivision for implicit octree loader (a cited line the inventory did not list) | translated: tileset.octree-refused (Godot) |

### cesium-native v0.67.0: Cesium3DTilesSelection/test/TestImplicitQuadtreeLoader.cpp

| line | what it checks | here |
|---|---|---|
| 61 | loader: content template `content/{level}.{x}.{y}.b3dm`, subtrees `subtrees/{level}.{x}.{y}.json`, subtreeLevels 5, availableLevels 5 | grouped row (a TEST_CASE container): — |
| 78 | string tile id → Failed | internal, not translated: tile-id type plumbing |
| 98 | subtree tiles const true, content const false → tile (1,0,1) gets **empty content, Success, no request** | translated: implicit-loader.content-unavailable-not-fetched (Godot) |
| 134 | content const true; tile (2,1,1) fetches **`content/2.1.1.b3dm`** → Model, Success [data: 1.1/BatchTables/batchedWithJson.b3dm] | translated: implicit-loader.content-at-template, implicit-loader.content-at-template (Godot) |
| 187 | 20 zero bytes at content/2.1.1.b3dm → **Failed** | translated: implicit-loader.garbage-content-refused, implicit-loader.garbage-content-refused (Godot) |
| 261 | container | grouped row (a TEST_CASE container): — |
| 269 | OBB root half 20: (1,0,0) centre (-10,-10,0), (1,1,0) (10,-10,0), (1,0,1) (-10,10,0), (1,1,1) (10,10,0); half-axes 10,10,20. Child of (1,1,0): (2,2,0) (5,-15,0), (2,3,0) (15,-15,0), (2,2,1) (5,-5,0), (2,3,1) (15,-5,0), h | translated: tileset.bounding-volume-refused (Godot) [KNOWN RED PHP-262] |
| 381 | root region **whole globe** `(-π,-π/2,π,π/2)` h 0..100 (one implicit root): (1,0,0) = `[-π,-π/2]..[0,0]`, (1,1,0) = `[0,-π/2]..[π,0]`, (1,0,1) = `[-π,0]..[0,π/2]`, (1,1,1) = `[0,0]..[π,π/2]`; children of (1,1,0): (2,2,0) | translated: implicit-loader.derived-regions |
| 521 | an S2 volume subdivided | translated: tileset.bounding-volume-refused (Godot) [KNOWN RED PHP-262] |
| 583 | subtree: all tiles available, content only for (1,1,1) → of 4 children, **3 get empty content immediately**, (1,1,1) has none until loaded | translated: implicit-loader.children-without-content (Godot, WorldKit generates water at the content-free addresses) |

### cesium-native v0.67.0: Cesium3DTilesSelection/test/TestLayerJsonTerrainLoader.cpp

| line | what it checks | here |
|---|---|---|
| 107 |  | inventory, no test (no plan: PHP-274) |
| 584 |  | inventory, no test (no plan: PHP-274) |
| 950 | `QuadtreeTilingScheme(project(MAXIMUM_GLOBE_RECTANGLE), 2, 1)` — **our grid** | grouped row (a TEST_CASE container): — |
| 1004 | tile (0,0,0) = west hemisphere `(-π,-π/2,0,π/2)` h -1000..9000. Children (Approx / exact 0): **(1,0,0)** `W -π S -π/2 E -π/2 N 0`; **(1,1,0)** `W -π/2 S -π/2 E 0 N 0`; **(1,0,1)** `W -π S 0 E -π/2 N π/2`; **(1,1,1)** `W  | translated: region.implicit-subdivision-is-the-grid |
| 1101 | tile (1,0,1) `(-π,0,-π/2,π/2)` → (2,0,2) `W -π S 0 E -3π/4 N π/4`; (2,1,2) `W -3π/4 S 0 E -π/2 N π/4`; (2,0,3) `W -π S π/4 E -3π/4 N π/2`; (2,1,3) `W -3π/4 S π/4 E -π/2 N π/2` | translated: region.implicit-subdivision-is-the-grid |
| 1176 |  | inventory, no test (no plan: PHP-274) |

### cesium-native v0.67.0: Cesium3DTilesSelection/test/TestLoadedTileEnumerator.cpp

| line | what it checks | here |
|---|---|---|
| 22 |  | internal, not translated: enumeration helper |

### cesium-native v0.67.0: Cesium3DTilesSelection/test/TestTileLoadRequester.cpp

| line | what it checks | here |
|---|---|---|
| 101 |  | internal, not translated: request prioritisation |

### cesium-native v0.67.0: Cesium3DTilesSelection/test/TestTilesetContentManager.cpp

| line | what it checks | here |
|---|---|---|
| 358 | load-state transitions, retry, raster-overlay projections, external buffers/images, smooth normals, gltfUpAxis extras | internal, not translated: content-manager state machine, overlays |
| 431 | a layer.json given as the tileset → no root tile | translated: tileset.bad-json-refused (Godot) |
| 885 | no URL → the root promise resolved, no root tile | untranslated: ours is always given the world's tileset path, so there is no empty URL to ask; a missing or unreadable tileset is tileset.bad-json-refused (Godot) |

### cesium-native v0.67.0: Cesium3DTilesSelection/test/TestTilesetGltfLoader.cpp

| line | what it checks | here |
|---|---|---|
| 63 |  | inventory, no test (no plan: PHP-272) |

### cesium-native v0.67.0: Cesium3DTilesSelection/test/TestTilesetHeightQueries.cpp

| line | what it checks | here |
|---|---|---|
| 34 |  | inventory, no test (no plan: PHP-274) |

### cesium-native v0.67.0: Cesium3DTilesSelection/test/TestTilesetJsonLoader.cpp

| line | what it checks | here |
|---|---|---|
| 64 | container | grouped row (a TEST_CASE container): — |
| 67 | [data: 1.1/ReplaceTileset/tileset.json] synthetic parent → 1 root: GE 70, Replace, region h 0..88, W -1.3197209591796106 E -1.3196390408203893 S 0.6988424218 N 0.6989055782; 4 children GE 5/0/0/0, all Replace, region vol | untranslated: tileset.tree-from-writer is a contract test of ours, not its translation |
| 134 | a tileset with ADD refinement read | translated: tileset.refine-refused (Godot) |
| 182 | a tile with a sphere bounding volume | translated: tileset.bounding-volume-refused (Godot) [KNOWN RED PHP-262] |
| 200 | a tile with a box bounding volume | translated: tileset.bounding-volume-refused (Godot) [KNOWN RED PHP-262] |
| 219 | [data: NoBoundingVolumeTileset.json] **no error**, root ends up with no children (tile silently dropped) | translated: tileset.bounding-volume-refused (Godot) [KNOWN RED PHP-262] |
| 234 | [data: NoGeometricErrorTileset.json] no error; root GE 70, children **35** (= parent/2 substituted) | translated: tileset.geometric-error-from-parent (Godot) |
| 253 | [data: NoCapitalizedRefineTileset.json] lowercase refine accepted: root Add, children Replace, no errors | translated: tileset.refine-refused (Godot) |
| 274 | GE 70→210, 5→15 under scale-3 transform | internal, not translated: SSE convention |
| 293 | [data: EmptyTileTileset.json] child without content → Success + empty content | translated: tileset.empty-tiles (Godot) |
| 328 | [data: QuadtreeImplicitTileset.json: box, transform diag 2, content `content/{level}/{x}/{y}.b3dm`, REPLACE, QUADTREE subtreeLevels 2, availableLevels 6, subtrees `subtrees/{level}/{x}/{y}.subtree`] → root has exactly 1  | translated: tileset.implicit-roots-read (Godot), tileset.transform (Godot) [KNOWN RED PHP-275] |
| 351 | a tileset with an octree implicit tile (and a transform: tileset.transform) | translated: tileset.octree-refused (Godot) |
| 374 |  | inventory, no test (no plan: PHP-272) |
| 392 |  | inventory, no test (no plan: PHP-273) |
| 413 | container | grouped row (a TEST_CASE container): — |
| 416 | [data: ReplaceTileset/parent.b3dm] → Model, Success | translated: format.magic |
| 440 |  | inventory, no test (no plan: PHP-272) |
| 492 | [data: ImplicitTileset/tileset_1.1.json, subtrees/0.0.0.json, content/0/0/0.b3dm] implicit root (0,0,0): first load → **RetryLater** (subtree not yet fetched), second → Model, Success; URIs `subtrees/0.0.0.json`, `conten | translated: tileset.implicit-roots-read (Godot) |
| 591 | 1.0 `3DTILES_implicit_tiling` (the legacy extension) read | translated: tileset.version-refused (Godot) |
| 614 | [data: ErrorMissingContentTileset.json] 404 → Failed; log ends with "Received status code 404 for tile content nonexistent.b3dm" | translated: selection.failed-level-0 (Godot) |
| 645 |  | translated: glb.magic-and-chunks (Godot) |
| 666 |  | inventory, no test (no plan: PHP-273) |
| 827 |  | inventory, no test (no plan: PHP-273) |

### cesium-native v0.67.0: Cesium3DTilesSelection/test/TestTilesetSelection.cpp

| line | what it checks | here |
|---|---|---|
| 101 |  | internal, not translated: API shape |
| 156 |  | internal, not translated: API equivalence |

### cesium-native v0.67.0: Cesium3DTilesSelection/test/TestTilesetSelectionAlgorithm.cpp

| line | what it checks | here |
|---|---|---|
| 144 | [data: ReplaceTileset/*] tree parent → ll, lr, ul, ur; ll → ll_ll. Root starts ContentLoading, children Unloaded | grouped row (a TEST_CASE container): — |
| 208 | coarse enough view: 2 frames render only root; children stay Unloaded (never requested); tilesVisited 2 | translated: selection.coarse-and-near (Godot) |
| 260 | forbidHoles=true. Frame 1: children loading → render **root only**. Frame 2: all 4 children Failed → Cesium renders the **4 failed (empty) children** and fades root out (a hole) | translated: selection.failed-child-hole (Godot) |
| 347 | ll 404. F1: all loading → root. F2: ll Failed and refined → render **ll_ll, lr, ul, ur** (4). F3 zoom out so ll meets SSE: render **ll (failed, empty), lr, ul, ur** | translated: selection.failed-child-hole (Godot) |
| 507 | F1: children loading → render root only (load queue 4). F2: children Done → render exactly the 4 children; 1 tile fading out (root) | translated: selection.parent-until-children-ready (Godot) |
| 574 |  | internal, not translated: async plumbing |
| 581 |  | internal, not translated: API edge case |
| 589 | additive refinement selected | translated: tileset.refine-refused (Godot) |
| 763 | additive refinement: tiles drawn though a child cannot be | translated: tileset.refine-refused (Godot) |
| 866 |  | internal, not translated: multi-camera SSE |
| 1058 | a 3DTILES_bounding_volume_S2 tileset loaded | translated: tileset.bounding-volume-refused (Godot) [KNOWN RED PHP-262] |
| 1211 |  | inventory, no test (no plan: PHP-272) |
| 1338 |  | inventory, no test (no plan: PHP-272) |
| 1517 |  | inventory, no test (no plan: PHP-272) |
| 1726 | root (Model, region at 118°E 32°N ±0.001 rad, h 0..10) → child with **empty content** → grandchild pending. Update 1: root Refined, child Refined, grandchild Rendered(selected). After 3 updates with grandchild still load | translated: selection.parent-until-children-ready (Godot) |
| 1738 | additive-refined tiles faded out | translated: tileset.refine-refused (Godot) |
| 1824 |  | internal, not translated: SSE |

### cesium-native v0.67.0: Cesium3DTilesSelection/test/TestTilesetViewGroup.cpp

| line | what it checks | here |
|---|---|---|
| 38 | uses `EllipsoidTilesetLoader` = empty, unconditionally-refined REPLACE root with **two level-0 children (0,0,0) west, (0,1,0) east** on a 2×1 geographic scheme | grouped row (a TEST_CASE container): — |
| 52 | camera at 1.2·Rmax vs 1.1·Rmax on +X looking at origin: far max level < near max level, different render sets; moving the near view to 1.08·Rmax changes only the near set (fading not empty) and raises its max level; far  | translated: selection.coarse-and-near (Godot) |

### cesium-native v0.67.0: Cesium3DTilesSelection/test/TilesetLoaderTestUtility.cpp

| line | what it checks | here |
|---|---|---|
| 1 |  | internal, not translated: test helper |

### cesium-native v0.67.0: CesiumAsync/test/ExamplesAsyncSystem.cpp

| line | what it checks | here |
|---|---|---|
| 164 |  | internal, not translated: AsyncSystem |

### cesium-native v0.67.0: CesiumAsync/test/MockAssetAccessor.h

| line | what it checks | here |
|---|---|---|
| 1 |  | internal, not translated: test helpers |

### cesium-native v0.67.0: CesiumAsync/test/TestAsyncSystem.cpp

| line | what it checks | here |
|---|---|---|
| 45 |  | internal, not translated: AsyncSystem |

### cesium-native v0.67.0: CesiumAsync/test/TestCacheAssetAccessor.cpp

| line | what it checks | here |
|---|---|---|
| 140 |  | internal, not translated: cache |

### cesium-native v0.67.0: CesiumAsync/test/TestDiskCache.cpp

| line | what it checks | here |
|---|---|---|
| 23 |  | internal, not translated: cache |

### cesium-native v0.67.0: CesiumAsync/test/TestGunzipAssetAccessor.cpp

| line | what it checks | here |
|---|---|---|
| 35 |  | internal, not translated: HTTP plumbing |

### cesium-native v0.67.0: CesiumAsync/test/TestInternalTimegm.cpp

| line | what it checks | here |
|---|---|---|
| 10 |  | internal, not translated: time helper |

### cesium-native v0.67.0: CesiumAsync/test/TestResponseCacheControl.cpp

| line | what it checks | here |
|---|---|---|
| 11 |  | internal, not translated: cache |

### cesium-native v0.67.0: CesiumAsync/test/TestSharedAssetDepot.cpp

| line | what it checks | here |
|---|---|---|
| 58 |  | internal, not translated: asset sharing |

### cesium-native v0.67.0: CesiumClientCommon/test/TestFillWithRandomBytes.cpp

| line | what it checks | here |
|---|---|---|
| 12 |  | internal, not translated: client auth |

### cesium-native v0.67.0: CesiumClientCommon/test/TestJwtTokenUtility.cpp

| line | what it checks | here |
|---|---|---|
| 10 |  | internal, not translated: client auth |

### cesium-native v0.67.0: CesiumCurl/test/TestCurlAssetAccessor.cpp

| line | what it checks | here |
|---|---|---|
| 23 |  | internal, not translated: HTTP client |

### cesium-native v0.67.0: CesiumGeometry/test/TestAvailability.cpp

| line | what it checks | here |
|---|---|---|
| 20 | popcount: `0xFF>>i` has 8-i ones; 64×0xFC = 384 | internal, not translated: bit-count helper |
| 44 | constant vs bufferView accessors; shared buffer split 0..32 / 32..64 | internal, not translated: accessor plumbing |
| 110 | octree availability | inventory, no test (no plan: PHP-271) |
| 307 | subtreeLevels 3; tile availability constant true; content bitstream bytes `FF 0F 3F 00 00 00 00 00` → Morton 12,13,14,15 unavailable = level-2 indices 7..10 = tiles **(2,3,1),(2,0,2),(2,1,2),(2,0,3)**; child-subtree bits | translated: implicit-subtree.quadtree-availability, implicit-subtree.quadtree-availability (Godot) |
| 366 | all tiles L0..2 available; content false exactly for the 4 ids above | translated: implicit-subtree.quadtree-availability, implicit-subtree.quadtree-availability (Godot) |
| 397 | at level 3 (8×8) subtree available except the 4 ids above | translated: implicit-subtree.quadtree-availability, implicit-subtree.quadtree-availability (Godot) |
| 424 | marks child subtrees (3,0,0),(3,0,1),(3,0,2),(3,1,2) loaded | internal, not translated: Cesium availability-tree caching |

### cesium-native v0.67.0: CesiumGeometry/test/TestAxisAlignedBox.cpp

| line | what it checks | here |
|---|---|---|
| 7 | AABB basics | internal, not translated: geometry helper |

### cesium-native v0.67.0: CesiumGeometry/test/TestBoundingCylinderRegion.cpp

| line | what it checks | here |
|---|---|---|
| 17 | cylinder volumes | inventory, no test (no plan: PHP-271) |

### cesium-native v0.67.0: CesiumGeometry/test/TestBoundingSphere.cpp

| line | what it checks | here |
|---|---|---|
| 19 | sphere maths | internal, not translated: culling helper (sphere volumes unused by us — assumption) |

### cesium-native v0.67.0: CesiumGeometry/test/TestClipTriangleAtAxisAlignedThreshold.cpp

| line | what it checks | here |
|---|---|---|
| 9 | triangle clipping | internal, not translated: raster-overlay upsampling |

### cesium-native v0.67.0: CesiumGeometry/test/TestCullingVolume.cpp

| line | what it checks | here |
|---|---|---|
| 43 | frustum planes | internal, not translated: frustum culling |

### cesium-native v0.67.0: CesiumGeometry/test/TestIntersectionTests.cpp

| line | what it checks | here |
|---|---|---|
| 27 | ray tests | internal, not translated: picking helpers (reclassify :63 rayEllipsoid if we raycast the globe) |

### cesium-native v0.67.0: CesiumGeometry/test/TestOrientedBoundingBox.cpp

| line | what it checks | here |
|---|---|---|
| 298 | OBB maths | internal, not translated: box volumes / culling |

### cesium-native v0.67.0: CesiumGeometry/test/TestPlane.cpp

| line | what it checks | here |
|---|---|---|
| 10 | plane maths | internal, not translated: geometry helper |

### cesium-native v0.67.0: CesiumGeometry/test/TestRectangle.cpp

| line | what it checks | here |
|---|---|---|
| 12 | rect `(10,20,30,40)` and `(-30,-40,-10,-20)`: centre → -10; 15 outside on any side → 15; diagonal corners → sqrt(50); tol Epsilon13 | translated: maths.rect-signed-distance (Godot) |
| 74 | a(1,2,3,4) ∪ b(0,0,10,10) = (0,0,10,10); a ∪ c(1.5,2.5,3.5,4.5) = (1,2,3.5,4.5); a ∪ d(0.5,1.5,2.5,3.5) = (0.5,1.5,3,4); a ∪ e(10,11,12,13) = (1,2,12,13); commutative; exact | translated: maths.rect-union |

### cesium-native v0.67.0: CesiumGeometry/test/TestTransforms.cpp

| line | what it checks | here |
|---|---|---|
| 15 | **row-vector** products: `X*Y_UP_TO_Z_UP == X`, `Y*M == -Z`, `Z*M == Y`. With column vectors (M·v) that means Y_UP_TO_Z_UP maps +Y→+Z, +Z→−Y (derived) — glTF y-up to 3D Tiles z-up | untranslated: Cesium's own Y_UP_TO_Z_UP matrix; ours has none to ask. The writer's y-up turn is in every placement it writes, checked by placement.enu-equator-prime-meridian |
| 55 | `getUpAxisTransform(Y,Z) == Y_UP_TO_Z_UP` etc. | untranslated: as :15 (getUpAxisTransform; ours has no such call) |
| 114 | camera projection | internal, not translated: rendering |

### cesium-native v0.67.0: CesiumGeospatial/test/TestBoundingRegion.cpp

| line | what it checks | here |
|---|---|---|
| 19 | container | grouped row (a TEST_CASE container): — |
| 20 | region rect `(-0.001,-0.001,0.001,0.001)` rad, h 0..10, WGS84. Positions (ECEF of LLH) → sqrt(distance²): `(w+1e-6, s, 0)`→0; `(w, s, 11)`→1.0; `(0,0,20)`→10; `(0,0,5)`→0; `(e+1e-4, n+1e-4, 0)`→ECEF distance to `(e,n,0)` | translated: selection.region-distance (Godot) |
| 99 | zero-area rect `(-1.03,0.2292,-1.03,0.2292)` h 0..3: `(-1.03,0.2292,4)`→1; `h=3`→0; `h=2`→0; `(-1.02,0.2291,2)`→ECEF dist to `(-1.03,0.2292,2)`. Tol Epsilon6 | translated: selection.distance-boundaries (Godot) |
| 143 | region `(0,0,1,1)` h 0..1 vs plane through ellipsoid at (0,0) → Intersecting | internal, not translated: frustum culling |

### cesium-native v0.67.0: CesiumGeospatial/test/TestBoundingRegionBuilder.cpp

| line | what it checks | here |
|---|---|---|
| 14 | empty builder contains nothing; after `(0,0)` contains only it; after `(π,1)` contains `(0,0)`, `(1,0)`, `(0,1)`, not `(-1,0)`, `(0,-1)`. Then +`(-1,1)` → simple rect containing `(-1,0)` but not `(-3,0)`; or +`(-3,1)` →  | untranslated: the builder's empty start and expandToIncludePosition: its points span half the circle, and ours holds a place, never that wide (the builder's unions of rectangles, :78, are maths.rect-points-across-180 and maths.rect-union-across-180) |
| 78 | deg, tol Epsilon15: first-expand simple `(0.1,0.2,0.3,0.4)`rad kept; contained rect no-op. First-expand crossing `(175,-10,173,20)` (almost whole globe) kept; `(176,-9,172,19)` no-op. `(170,-10,175,20)` ∪ `(176,-10,-175, | translated: maths.rect-points-across-180 [KNOWN RED PHP-260], maths.rect-union-across-180 (Godot) |
| 188 | rect `(0.1,0.2,0.3,0.4)` h **-1..2**; contained rect → unchanged, returns false; `(0.05,0.15,0.35,0.45)` → grows, true. min height -0.5 → unchanged/false; -1.5 → min -1.5/true. max 1.5 → unchanged/false; 2.5 → max 2.5/tr | translated: maths.region-heights-grow |

### cesium-native v0.67.0: CesiumGeospatial/test/TestEarthGravitationalModel1996Grid.cpp

| line | what it checks | here |
|---|---|---|
| 198 | geoid grid load and height sampling | inventory, no test (no plan: PHP-274) |
| 218 | sampleHeight | inventory, no test (no plan: PHP-274) |

### cesium-native v0.67.0: CesiumGeospatial/test/TestGlobeAnchor.cpp

| line | what it checks | here |
|---|---|---|
| 19 | anchor transforms in EUN frames at (0,0) and (90°,0); eps 1e-10 | internal, not translated: engine-integration anchoring class |

### cesium-native v0.67.0: CesiumGeospatial/test/TestGlobeRectangle.cpp

| line | what it checks | here |
|---|---|---|
| 13 | builds `fromDegrees(0,20,10,30)`; no assertion | untranslated: fromDegrees example with no assertion: nothing to translate. |
| 21 | `GlobeRectangle::EMPTY.isEmpty()` true | untranslated: GlobeRectangle::EMPTY is empty: ours has no empty rectangle. |
| 23 | `(0.1,0.2,0.3,0.4)` equals itself/copy; not equal to w=0.11, s=0.202, e=0.300004, n=0.5 (exact compare) | untranslated: maths.rect-equality is a contract test of ours, not its translation |
| 49 | deg: `(-10,-20,30,40)` and `(10,-20,30,40)` → no second part, first == input. `(160,-20,-170,40)` → first `[160°, +π]`, second `[-π, -170°]`. `(170,-20,-160,40)` → **order flips**: first `[-π, -160°]`, second `[170°, +π] | untranslated: maths.rect-split-at-180 is a contract test of ours, not its translation |
| 115 | `(0.1,0.2,0.3,0.4)` vs w=0.10001 / s=0.2002 / e=0.30003 / n=0.4004 → equal at Epsilon3; w=0.11 / s=0.202 / e=0.301 / n=0.5 → not equal at Epsilon3 | untranslated: maths.rect-equality is a contract test of ours, not its translation |
| 157 | `(0.1,0.2,0.3,0.4)` → lon 0.2, lat 0.3. Wrapping `(3.0,0.2,-3.1,0.4)` → lon `3.0 + ((π-3.0)+(-3.1+π))*0.5` (≈3.0916, derived), lat 0.3. Wrapping `(3.1,0.2,-3.0,0.4)` → lon `-3.0 - ((π-3.1)+(-3.0+π))*0.5` (≈-3.0916, deriv | translated: rect.center-across-180 (Godot) |
| 186 | `(0.1,0.2,0.3,0.4)` contains all 4 corners `(0.1,0.2),(0.1,0.4),(0.3,0.4),(0.3,0.2)` and `(0.2,0.3)`; not `(0.0,0.2)` (edges inclusive). Wrapping `(3.0,0.2,-3.1,0.4)` contains `(+π,0.2)`, `(-π,0.2)`, `(3.14,0.2)`, `(-3.1 | translated: rect.contains-across-180 (Godot) |
| 203 | rect `(0,0,1,1)` rad: `(0.1,0.1)`→(0.1,0.1), `(0,0)`→(0,0), `(1,1)`→(1,1) exact. Wrapping deg `(175,0,-175,10)`: `(175,5)`→(0,0.5), `(180,10)`→(0.5,1), `(-180,0)`→(0.5,0) exact; `(-177.5,0)`→(0.75,0) eps 1e-6; `(-175,0)` | translated: rect.normalized-across-180 (Godot), rect.normalized-wide-across-180 (Godot) |

### cesium-native v0.67.0: CesiumGeospatial/test/TestLocalHorizontalCoordinateSystem.cpp

| line | what it checks | here |
|---|---|---|
| 11 | container; origin null island `(0,0,0)`, 1 m ECEF offsets: +Y = east, +Z = north, +X = up | grouped row (a TEST_CASE container): — |
| 19 | ENU at (0,0): ECEF `origin+(0,1,0)`→(1,0,0), `+(0,0,1)`→(0,1,0), `+(1,0,0)`→(0,0,1); tol abs 1e-10 | translated: placement.enu-equator-prime-meridian |
| 47 | same offsets → east (0,1,0), north (1,0,0), up (0,0,-1); 1e-10 | internal, not translated: other axis convention; translate only if Godot frame uses it |
| 75 | east (1,0,0), north (0,-1,0), up (0,0,1); 1e-10 | internal, not translated: other axis convention |
| 103 | east (1,0,0), north (0,0,1), up (0,1,0); 1e-10 | internal, not translated: other axis convention (Unity-style) |
| 131 | ESU with scale 1/100 → offsets ×100; 1e-10 | internal, not translated: scale option |
| 159 | null-island ESU → ESU at `fromDegrees(12,23,1000)`; point (1781,373,7777.2) via ECEF vs matrix agree, eps 1e-15 | internal, not translated: frame-to-frame matrix plumbing |

### cesium-native v0.67.0: CesiumGeospatial/test/TestProjection.cpp

| line | what it checks | here |
|---|---|---|
| 17 | projected-rect size in metres vs WGS84 radii (tol 1 m abs) | internal, not translated: Cesium SSE/raster helper; we only need CRS84 tile maths |

### cesium-native v0.67.0: CesiumGeospatial/test/TestS2CellBoundingVolume.cpp

| line | what it checks | here |
|---|---|---|
| 18 | S2 volume distances / plane / face 2 | untranslated: distance from a point to an S2 cell's planes: no code of ours measures to a volume or takes a point's height (the selection measures flat to the tile's rectangle). Reading an S2 volume is an inventory row (PHP-271); the flat distance to a region is selection.region-distance. |

### cesium-native v0.67.0: CesiumGeospatial/test/TestS2CellID.cpp

| line | what it checks | here |
|---|---|---|
| 17 | S2 tokens, centres, vertices, quadtree mapping | inventory, no test (no plan: PHP-271) |

### cesium-native v0.67.0: CesiumGeospatial/test/TestSimplePlanarEllipsoidCurve.cpp

| line | what it checks | here |
|---|---|---|
| 16 | coordinate pairs of three real places, used as fixtures | untranslated: fixtures for a flight curve we do not have; not a test case. |
| 42 | flight-path curve properties; :148 interpolates height via `cartesianToCartographic`; :190 path from -10 m point to +height point must not go through the far side (sum of distances via midpoint ≈ direct, Epsilon4) | internal, not translated: camera flight curve, not tile maths |
| 212 | `(0,0,0)` endpoint → nullopt | internal, not translated: flight curve |
| 225 | LLH-built curve == ECEF-built curve at 101 steps, Epsilon6 (indirectly validates the fixture pairs above) | internal, not translated: flight curve (fixture cross-check) |

### cesium-native v0.67.0: CesiumGltf/test/TestAccessorUtility.cpp

| line | what it checks | here |
|---|---|---|
| 27 | typed accessor access | internal, not translated: Cesium accessor helpers |
| 148 | float (0,1,2) exact; u8 normalized (0,127,255) → **v/255**; i8 normalized (−128,0,127),(−127,0,127) → **max(v/127, −1)** (so −128 and −127 both → −1); out-of-range index → nullopt (ours: its POSITION types refused; left out: the i8 rule, asked as NORMAL by quant.normal-int8-rule, and the out-of-range index of Cesium's accessor helper) | translated: quant.position-type-refused |
| 294 | getNormalAccessorView: VEC2, UNSIGNED_BYTE, or BYTE not normalized → invalid | translated: quant.attribute-types-refused [KNOWN RED PHP-267] |
| 370 | Test NormalFromAccessor (a cited line the inventory did not list) | translated: quant.normal-int8-rule [KNOWN RED PHP-266], glb.normalized-decode (Godot) |
| 475 |  | translated: metadata.feature-id-sets [KNOWN RED PHP-267] |
| 713 | getIndexAccessorView: VEC2, BYTE or normalized indices → invalid, no indices | translated: quant.index-types-refused [KNOWN RED PHP-267] |
| 795 | indices per face: triangles, strips and fans; points, lines and line loops → −1 | translated: glb.non-triangles-refused |
| 1065 | IndexFromAccessor: an index outside the accessor → −1 | internal, not translated: Cesium's index-by-position helper, which ours has no call like; an index past the primitive's vertices is asked by the contract test quant.index-out-of-range-refused [KNOWN RED PHP-265] |

### cesium-native v0.67.0: CesiumGltf/test/TestAccessorView.cpp

| line | what it checks | here |
|---|---|---|
| 16 | accessor view API | internal, not translated: Cesium class API |

### cesium-native v0.67.0: CesiumGltf/test/TestFeatureIdTextureView.cpp

| line | what it checks | here |
|---|---|---|
| 27 |  | translated: metadata.feature-id-texture-invalid |

### cesium-native v0.67.0: CesiumGltf/test/TestJsonValue.cpp

| line | what it checks | here |
|---|---|---|
| 11 |  | internal, not translated: JSON plumbing |

### cesium-native v0.67.0: CesiumGltf/test/TestKhrTextureTransform.cpp

| line | what it checks | here |
|---|---|---|
| 9 | KhrTextureTransform default constructor | internal, not translated: a class's default constructor |

### cesium-native v0.67.0: CesiumGltf/test/TestMetadataConversions.cpp

| line | what it checks | here |
|---|---|---|
| 65 |  | inventory, no test (no plan: PHP-273) |

### cesium-native v0.67.0: CesiumGltf/test/TestModel.cpp

| line | what it checks | here |
|---|---|---|
| 46 | forEachPrimitive over nested node matrices | translated: glb.transform-extras-and-trs |
| 123 | Check that the correct primitives are iterated over. (a cited line the inventory did not list) | translated: glb.transform-extras-and-trs |
| 201 | Check the node transform (a cited line the inventory did not list) | translated: glb.transform-extras-and-trs |
| 401 |  | internal, not translated: normal generation |
| 505 |  | internal, not translated: class plumbing |
| 679 |  | internal, not translated: model merging |
| 1392 |  | internal, not translated: scene traversal API |

### cesium-native v0.67.0: CesiumGltf/test/TestPropertyArrayView.cpp

| line | what it checks | here |
|---|---|---|
| 15 |  | inventory, no test (no plan: PHP-273) |

### cesium-native v0.67.0: CesiumGltf/test/TestPropertyAttributePropertyView.cpp

| line | what it checks | here |
|---|---|---|
| 226 |  | inventory, no test (no plan: PHP-273) |

### cesium-native v0.67.0: CesiumGltf/test/TestPropertyAttributeView.cpp

| line | what it checks | here |
|---|---|---|
| 123 |  | translated: metadata.view-without-extension [KNOWN RED PHP-270] |

### cesium-native v0.67.0: CesiumGltf/test/TestPropertyTablePropertyView.cpp

| line | what it checks | here |
|---|---|---|
| 602 |  | inventory, no test (no plan: PHP-273) |
| 1337 | STRING view: 3 strings read back through their offsets | translated: metadata.string-offsets-refused [KNOWN RED PHP-265] |

### cesium-native v0.67.0: CesiumGltf/test/TestPropertyTableView.cpp

| line | what it checks | here |
|---|---|---|
| 61 |  | translated: metadata.table-without-extension [KNOWN RED PHP-270] |
| 1062 | STRING property: 5 strings through UINT32 offsets | translated: metadata.string-offsets-refused [KNOWN RED PHP-265] |
| 1125 | (:1062) the strings read back | translated: metadata.string-offsets-refused [KNOWN RED PHP-265] |
| 1145 | (:1062) offset type UINT8, UINT64, "NONSENSE" or "" → error | translated: metadata.string-offsets-refused [KNOWN RED PHP-265] |
| 1181 | (:1062) offsets not ascending → error | translated: metadata.string-offsets-refused [KNOWN RED PHP-265] |
| 1193 | (:1062) the last offset past the values → error | translated: metadata.string-offsets-refused [KNOWN RED PHP-265] |

### cesium-native v0.67.0: CesiumGltf/test/TestPropertyTexturePropertyView.cpp

| line | what it checks | here |
|---|---|---|
| 614 |  | inventory, no test (no plan: PHP-273) |

### cesium-native v0.67.0: CesiumGltf/test/TestPropertyTextureView.cpp

| line | what it checks | here |
|---|---|---|
| 90 |  | translated: metadata.view-without-extension [KNOWN RED PHP-270] |

### cesium-native v0.67.0: CesiumGltf/test/TestPropertyType.cpp

| line | what it checks | here |
|---|---|---|
| 12 |  | translated: metadata.property-type-names [KNOWN RED PHP-275] |

### cesium-native v0.67.0: CesiumGltf/test/TestPropertyTypeTraits.cpp

| line | what it checks | here |
|---|---|---|
| 39 |  | untranslated: a compile-time type-trait test (IsMetadataScalar<uint8_t>): it has no runtime input. Scalar metadata values are an inventory row (PHP-273). |

### cesium-native v0.67.0: CesiumGltf/test/TestPropertyView.cpp

| line | what it checks | here |
|---|---|---|
| 38 |  | inventory, no test (no plan: PHP-273) |

### cesium-native v0.67.0: CesiumGltf/test/makeEnumValue.cpp

| line | what it checks | here |
|---|---|---|
| 1 |  | internal, not translated: test helper |

### cesium-native v0.67.0: CesiumGltfContent/test/TestGltfUtilities.cpp

| line | what it checks | here |
|---|---|---|
| 24 | :82 T=(1,2,3), R=90° about X, S=(2,4,8): `m·(10,20,30,1)` = scale→(20,80,240), rotate→(20,−240,80), translate→**(21,−238,83)** (derived from the stated T·R·S steps), Epsilon14 | translated: glb.transform-16-numbers, glb.transform-extras-and-trs, quant.u16-stride-8-decode |
| 151 | writes matrix, resets TRS | internal, not translated: writer helper |
| 214 |  | internal, not translated: helper |
| 323 |  | internal, not translated: model cleanup |
| 587 |  | internal, not translated: model cleanup |
| 696 |  | internal, not translated: model cleanup |
| 826 |  | internal, not translated: credits |

### cesium-native v0.67.0: CesiumGltfContent/test/TestIntersectRayGltf.cpp

| line | what it checks | here |
|---|---|---|
| 220 | [data: CesiumGltfContent/test/data/cube*.glb incl. cubeQuantized.glb] | internal, not translated: ray picking (reclassify if we pick against tiles) |

### cesium-native v0.67.0: CesiumGltfContent/test/TestSkirtMeshMetadata.cpp

| line | what it checks | here |
|---|---|---|
| 12 |  | untranslated: Cesium's in-memory SkirtMeshMetadata record, round-tripped through glTF extras: no file of the 3D Tiles or glTF specs holds it and no reader needs it. Whether it is needed at all is a question for the owner. |

### cesium-native v0.67.0: CesiumGltfConverters/test/ConvertTileToGltf.cpp

| line | what it checks | here |
|---|---|---|
| 1 |  | internal, not translated: test helper |

### cesium-native v0.67.0: CesiumGltfConverters/test/TestB3dmToGltfConverter.cpp

| line | what it checks | here |
|---|---|---|
| 25 | b3dm converted to glTF | translated: format.magic |

### cesium-native v0.67.0: CesiumGltfConverters/test/TestI3dmToGltfConverter.cpp

| line | what it checks | here |
|---|---|---|
| 25 | i3dm converted to glTF | translated: format.magic |

### cesium-native v0.67.0: CesiumGltfConverters/test/TestPntsToGltfConverter.cpp

| line | what it checks | here |
|---|---|---|
| 154 | pnts converted to glTF | translated: format.magic |

### cesium-native v0.67.0: CesiumGltfConverters/test/TestUpgradeBatchTableToExtStructuralMetadata.cpp

| line | what it checks | here |
|---|---|---|
| 411 | a b3dm batch table converted to EXT_structural_metadata | translated: format.magic |

### cesium-native v0.67.0: CesiumGltfReader/test/TestExtensionModelExtStructuralMetadata.cpp

| line | what it checks | here |
|---|---|---|
| 25 |  | inventory, no test (no plan: PHP-273) |

### cesium-native v0.67.0: CesiumGltfReader/test/TestGltfReader.cpp

| line | what it checks | here |
|---|---|---|
| 64 | JSON fields (accessor min/max, targets) parsed | internal, not translated: JSON plumbing |
| 206 | [data: DucksMeshopt/Duck.glb + Duck-vp-N-vt-N-vn-N.glb, N=3,6,9,12,15] after load, `EXT_meshopt_compression` **and `KHR_mesh_quantization` are removed** from extensionsUsed/Required; position/normal/texcoord ranges (posi | translated: quant.meshopt-equals-plain |
| 315 | 32-byte zero buffer; result: **model still returned with a warning**, bufferView left alone, no decoded buffer appended (buffers.size()==1) | translated: meshopt.malformed-kept [KNOWN RED PHP-265], glb.meshopt-malformed-kept (Godot) |
| 439 | u16 VEC2 data 1..16; result: model returned, accessor **left UNSIGNED_SHORT**, no new buffer/bufferView (silently not dequantized) | translated: quant.malformed-accessor-kept [KNOWN RED PHP-265], glb.quantization-malformed-kept (Godot) |
| 488 | u16 VEC3, count 3, stride 8, data shorts 1..16, min [1,2,3] max [9,10,11] → accessor becomes FLOAT, new buffer of 36 bytes; positions **(1,2,3), (5,6,7), (9,10,11)** (raw integer values as float, not normalized; node tra | translated: quant.u16-stride-8-decode, glb.u16-positions (Godot) |
| 514 | [data] 3 positions (0,0,0),(1,0,0),(0,1,0) | translated: glb.primitive-without-indices [KNOWN RED PHP-275] |
| 536 | [data] glb whose BIN chunk has padding → model + exactly 1 warning | translated: glb.bin-padding-refused [KNOWN RED PHP-275], glb.trailing-bytes-refused, glb.bin-padding-read (Godot) |
| 546 | BENTLEY_materials_line_style read | translated: glb.required-extension-refused [KNOWN RED PHP-263], glb.required-extension-refused (Godot) |
| 602 | each of the 7 primitive modes read as given | translated: glb.non-triangles-refused |
| 895 | line loop, strip and fan with primitive restart converted to lists | translated: glb.non-triangles-refused |
| 1062 | KHR_lights_punctual read | translated: glb.required-extension-refused [KNOWN RED PHP-263], glb.required-extension-refused (Godot) |
| 1118 |  | internal, not translated: JSON plumbing |
| 1159 | KHR_draco_mesh_compression read | translated: glb.required-extension-refused [KNOWN RED PHP-263], glb.required-extension-refused (Godot) |
| 1320 | a Draco attribute with more components than its accessor decoded | translated: glb.required-extension-refused [KNOWN RED PHP-263], glb.required-extension-refused (Godot) |
| 1351 | a Draco attribute with fewer components decoded | translated: glb.required-extension-refused [KNOWN RED PHP-263], glb.required-extension-refused (Godot) |
| 1385 | a Draco bufferView overflowing refused | translated: glb.required-extension-refused [KNOWN RED PHP-263], glb.required-extension-refused (Godot) |
| 1401 |  | internal, not translated: extension registry |
| 1460 |  | internal, not translated: image plumbing |
| 1485 |  | internal, not translated: JSON number plumbing |
| 1542 | accessor count 1e20 or 2^63 → a warning, count 0 | translated: quant.malformed-accessor-kept [KNOWN RED PHP-265] |
| 1585 | KHR_texture_basisu (KTX2) read | translated: glb.required-extension-refused [KNOWN RED PHP-263], glb.required-extension-refused (Godot) |
| 1597 | center [6378137,0,0] read | translated: gltf.cesium-rtc-refused [KNOWN RED PHP-275] |
| 1622 |  | internal, not translated: JSON plumbing |
| 1675 | images decoded from data URIs | untranslated: images in data URIs; the contract has no images (docs/TILES3D_FORMAT.md, The tiles: no textures), the build's reader reads no images, and the game's reader refuses a tile with images ("has images (the contract has none)"), a refusal no test asks |
| 1781 |  | internal, not translated: Cesium's reader API (a glTF and its external files read together); ours reads one GLB |
| 1963 | KHR_gaussian_splatting_compression_spz_2 decoded | translated: glb.required-extension-refused [KNOWN RED PHP-263], glb.required-extension-refused (Godot) |
| 2087 | an illegal Draco indices componentType replaced | translated: glb.required-extension-refused [KNOWN RED PHP-263], glb.required-extension-refused (Godot) |

### cesium-native v0.67.0: CesiumGltfWriter/test/TestGltfWriter.cpp

| line | what it checks | here |
|---|---|---|
| 63 | JSON glTF writer round-trips | internal, not translated: JSON writer plumbing (we write glb) |
| 541 | 11-byte buffer "HelloWorld!" → writeGlb → readGltf: no errors/warnings, buffer identical, byteLength 11, asset.version "2.0" | translated: glb.writer-layout |
| 586 | asset {version "2.0", generator "..."}, 8-byte BIN: alignment 4 → **84 bytes**, alignment 8 → **88 bytes** | translated: glb.writer-layout |
| 617 | buffer 2^32 bytes → error, no bytes | untranslated: a buffer of 2^32 bytes: our writer has no length check of its own (Node's range check of the 32-bit write throws, a crash naming nothing of ours), and no tile of ours comes near 4 GiB |

### cesium-native v0.67.0: CesiumITwinClient/test/TestConnection.cpp

| line | what it checks | here |
|---|---|---|
| 51 |  | internal, not translated: iTwin client |

### cesium-native v0.67.0: CesiumImage/test/TestImageAsset.cpp

| line | what it checks | here |
|---|---|---|
| 5 |  | internal, not translated: images |

### cesium-native v0.67.0: CesiumImage/test/TestImageDecoder.cpp

| line | what it checks | here |
|---|---|---|
| 15 |  | internal, not translated: images |

### cesium-native v0.67.0: CesiumImage/test/TestImageManipulation.cpp

| line | what it checks | here |
|---|---|---|
| 12 |  | internal, not translated: images |

### cesium-native v0.67.0: CesiumIonClient/test/TestConnection.cpp

| line | what it checks | here |
|---|---|---|
| 32 |  | internal, not translated: ion client |

### cesium-native v0.67.0: CesiumIonClient/test/TestParseLinkHeader.cpp

| line | what it checks | here |
|---|---|---|
| 9 |  | internal, not translated: ion client |

### cesium-native v0.67.0: CesiumJsonReader/test/TestArrayJsonHandler.cpp

| line | what it checks | here |
|---|---|---|
| 66 |  | internal, not translated: JSON reader plumbing |

### cesium-native v0.67.0: CesiumJsonReader/test/TestIntegerJsonHandler.cpp

| line | what it checks | here |
|---|---|---|
| 39 |  | internal, not translated: JSON reader plumbing |

### cesium-native v0.67.0: CesiumJsonWriter/test/TestJsonObjectWriter.cpp

| line | what it checks | here |
|---|---|---|
| 19 |  | internal, not translated: JSON writer plumbing |

### cesium-native v0.67.0: CesiumQuantizedMeshTerrain/test/TestLayer.cpp

| line | what it checks | here |
|---|---|---|
| 20 | :40 "EPSG:4326" → **2×1 root tiles**, rectangle = projected max globe rect; :81 root region = max globe rect, h −1000..9000 | inventory, no test (no plan: PHP-274) |

### cesium-native v0.67.0: CesiumQuantizedMeshTerrain/test/TestLayerWriter.cpp

| line | what it checks | here |
|---|---|---|
| 13 |  | internal, not translated: Cesium's JSON writer (layer.json) |

### cesium-native v0.67.0: CesiumQuantizedMeshTerrain/test/TestQuantizedMeshContent.cpp

| line | what it checks | here |
|---|---|---|
| 771 |  | inventory, no test (no plan: PHP-274) |

### cesium-native v0.67.0: CesiumRasterOverlays/test/ExamplesRasterOverlays.cpp

| line | what it checks | here |
|---|---|---|
| 59 |  | internal, not translated: raster overlays |

### cesium-native v0.67.0: CesiumRasterOverlays/test/TestAddRasterOverlayToGltf.cpp

| line | what it checks | here |
|---|---|---|
| 66 |  | internal, not translated: raster overlays |

### cesium-native v0.67.0: CesiumRasterOverlays/test/TestQuadtreeRasterOverlayTileProvider.cpp

| line | what it checks | here |
|---|---|---|
| 158 |  | internal, not translated: raster overlays |

### cesium-native v0.67.0: CesiumRasterOverlays/test/TestTileMapServiceRasterOverlay.cpp

| line | what it checks | here |
|---|---|---|
| 37 |  | internal, not translated: raster overlays |

### cesium-native v0.67.0: CesiumRasterOverlays/test/TestUpsampleGltfForRasterOverlay.cpp

| line | what it checks | here |
|---|---|---|
| 61 |  | internal, not translated: raster overlays |

### cesium-native v0.67.0: CesiumRasterOverlays/test/TestUrlTemplateRasterOverlay.cpp

| line | what it checks | here |
|---|---|---|
| 23 |  | internal, not translated: raster overlays |

### cesium-native v0.67.0: CesiumTilesetJson/test/TestMetadataQuery.cpp

| line | what it checks | here |
|---|---|---|
| 15 | findFirstPropertyWithSemantic | inventory, no test (no plan: PHP-272) |

### cesium-native v0.67.0: CesiumTilesetJson/test/TestTileset.cpp

| line | what it checks | here |
|---|---|---|
| 11 | tileset class helpers | internal, not translated: class plumbing |

### cesium-native v0.67.0: CesiumTilesetJsonReader/test/TestSubtreeFileReader.cpp

| line | what it checks | here |
|---|---|---|
| 37 | container | grouped row (a TEST_CASE container): — |
| 40 | JSON subtree constants tile=1, child=0 | translated: implicit-subtree.forms-refused, tileset.subtree-forms-refused (Godot) |
| 75 | failed request → no value, errors non-empty | translated: implicit-loader.fetch-failure (Godot) |
| 92 | API overload | internal, not translated: request plumbing |
| 120 |  | internal, not translated: request plumbing |
| 132 | JSON subtree constants tile=1, child=0, from bytes | translated: implicit-subtree.forms-refused |
| 158 | buffers with `uri` fetched relative to `http://example.com/subtree.json` | translated: implicit-subtree.forms-refused |
| 215 | declared 8, got 4 → byteLength becomes 4, **warning only** | translated: implicit-subtree.forms-refused |
| 257 | empty bytes → error | translated: implicit-subtree.header-refused, implicit-subtree.header-refused (Godot) |
| 271 | "not JSON" → error | translated: implicit-subtree.not-json-refused, implicit-subtree.not-json-refused (Godot) |
| 288 | subtreeLevels **1** (helper: 5 tiles → 1 byte), tiles (0,0,0),(1,0,0),(1,1,0) → bits 0,1,2; child const false. Result: 2 bufferViews, 1 buffer with bytes **{0x07, 0x07}** (content then tile availability) | translated: implicit-subtree.exact-bytes [KNOWN RED PHP-255], implicit-subtree.exact-bytes.game (Godot) |
| 319 | levels 2, constants (tile 1, subtree 0), binaryByteLength 0 → loads, no errors | translated: implicit-subtree.constants-only, implicit-subtree.constants-only (Godot) |
| 335 | "subt0123456" (11 bytes < 24-byte header) → error | translated: implicit-subtree.header-refused, implicit-subtree.header-refused (Godot) |
| 353 | uint64 at offset 8 set to 1000 → error | translated: implicit-subtree.header-refused, implicit-subtree.header-refused (Godot) |
| 374 | uint64 at offset 16 set to 1000 → error | translated: implicit-subtree.header-refused, implicit-subtree.header-refused (Godot) |
| 395 |  | internal, not translated: JSON-reader plumbing |
| 423 | a JSON subtree document's external buffers loaded | translated: implicit-subtree.forms-refused |
| 478 |  | internal, not translated: JSON-reader plumbing |

### cesium-native v0.67.0: CesiumTilesetJsonReader/test/TestTilesetReader.cpp

| line | what it checks | here |
|---|---|---|
| 19 | [data: `CesiumTilesetJsonReader/test/data/tileset.json`] asset.version "1.0", geometricError 494.50961650991815, root content "0/0/0.b3dm", root GE 268.37878244706053, refine ADD, root region `[-0.0005682966577418737, 0. | untranslated: tileset.tree-from-writer is a contract test of ours, not its translation |
| 107 |  | internal, not translated: JSON plumbing |
| 187 | a top-level 3DTILES_content_gltf extension read | translated: tileset.extension-required-refused (Godot) [KNOWN RED PHP-262] |
| 248 |  | internal, not translated: extension registry |
| 300 | [data: tileset-with-unsupported-properties.json] | internal, not translated: JSON plumbing |
| 363 |  | internal, not translated: JSON plumbing |

### cesium-native v0.67.0: CesiumTilesetJsonWriter/test/TestConditionalContentWriter.cpp

| line | what it checks | here |
|---|---|---|
| 60 |  | internal, not translated: Cesium's JSON writer (conditional content) |

### cesium-native v0.67.0: CesiumTilesetJsonWriter/test/TestSubtreeWriter.cpp

| line | what it checks | here |
|---|---|---|
| 71 | JSON subtree incl. propertyTables | internal, not translated: Cesium's JSON writer (a JSON subtree) |
| 166 |  | internal, not translated: Cesium's JSON writer (a JSON subtree) |
| 193 |  | internal, not translated: Cesium's JSON writer (a JSON subtree) |
| 219 |  | internal, not translated: Cesium's JSON writer (a JSON subtree) |
| 241 |  | untranslated: writing a subtree's property tables leaves out offset types equal to their defaults (UINT32): our writer's input has no property tables in any form, so it has no offset type to write or leave out. Subtree metadata is an inventory row (ImplicitSubtreeSpec.js:1529, PHP-272). |
| 429 |  | internal, not translated: Cesium's JSON writer (a JSON subtree) |
| 456 | buffer byteLength 11 with "HelloWorld!" → `writeSubtreeBinary` → read back with SubtreeFileReader: no errors/warnings, buffer bytes identical, byteLength 11 | untranslated: implicit-subtree.writer-round-trip, implicit-subtree.writer-round-trip (Godot) are contract tests of ours, not its translation |

### cesium-native v0.67.0: CesiumTilesetJsonWriter/test/TestTilesetWriter.cpp

| line | what it checks | here |
|---|---|---|
| 59 | read→write→compare: asset/tilesetVersion, properties, geometricError 45, root box, refine REPLACE, children with ADD, viewerRequestVolume, content boundingVolume sphere | untranslated: write, read, write a tileset and compare: nothing of ours reads a tileset and writes it again. |
| 117 |  | internal, not translated: JSON plumbing |
| 149 |  | internal, not translated: Cesium's JSON writer (an S2 volume) |
| 184 |  | internal, not translated: extension registry |
| 213 |  | internal, not translated: extension registry |
| 235 | identity `transform` dropped on write | internal, not translated: Cesium canonicalisation choice (translate only if our writer promises it) |
| 272 |  | internal, not translated: formatting |

### cesium-native v0.67.0: CesiumUtility/test/TestAttributeCompression.cpp

| line | what it checks | here |
|---|---|---|
| 15 |  | internal, not translated: oct-encoded normals (reclassify if our glb oct-encodes normals) |

### cesium-native v0.67.0: CesiumUtility/test/TestCreditReferencer.cpp

| line | what it checks | here |
|---|---|---|
| 10 |  | internal, not translated: credits |

### cesium-native v0.67.0: CesiumUtility/test/TestCreditSystem.cpp

| line | what it checks | here |
|---|---|---|
| 11 |  | internal, not translated: credits |

### cesium-native v0.67.0: CesiumUtility/test/TestDerivedValue.cpp

| line | what it checks | here |
|---|---|---|
| 7 |  | internal, not translated: utility class |

### cesium-native v0.67.0: CesiumUtility/test/TestDoublyLinkedList.cpp

| line | what it checks | here |
|---|---|---|
| 70 |  | internal, not translated: container |

### cesium-native v0.67.0: CesiumUtility/test/TestErrorList.cpp

| line | what it checks | here |
|---|---|---|
| 5 |  | internal, not translated: error plumbing |

### cesium-native v0.67.0: CesiumUtility/test/TestGetQueryValue.cpp

| line | what it checks | here |
|---|---|---|
| 9 |  | internal, not translated: URL plumbing |

### cesium-native v0.67.0: CesiumUtility/test/TestGzip.cpp

| line | what it checks | here |
|---|---|---|
| 23 |  | internal, not translated: gzip |

### cesium-native v0.67.0: CesiumUtility/test/TestIntrusivePointer.cpp

| line | what it checks | here |
|---|---|---|
| 26 |  | internal, not translated: smart pointer |

### cesium-native v0.67.0: CesiumUtility/test/TestJoinToString.cpp

| line | what it checks | here |
|---|---|---|
| 10 |  | internal, not translated: string helper |

### cesium-native v0.67.0: CesiumUtility/test/TestJsonHelpers.cpp

| line | what it checks | here |
|---|---|---|
| 6 |  | internal, not translated: JSON plumbing |

### cesium-native v0.67.0: CesiumUtility/test/TestMath.cpp

| line | what it checks | here |
|---|---|---|
| 11 | lerp(1,2,0)=1, 0.5→1.5, 1→2 | internal, not translated: trivial |
| 17 | no assertion | internal, not translated: doc snippet |
| 24 | (0, 0.01, 1e-2) true; (0, 0.1, 1e-2) false; (3699175.1634344, 3699175.2, 1e-7) true (relative); same at 1e-9 false | untranslated: As MathSpec.js:321 (equalsEpsilon example). |
| 50 | 270° → −90° exactly | translated: maths.lon-convert-range, maths.lon-range-godot (Godot) |
| 59 | e.g. roundUp(1.01,0.01)=2, roundUp(1.005,0.01)=1, roundDown(1.995,0.01)=2, roundDown(-1.01,0.01)=−2, roundUp(-1.995,0.01)=−2 | internal, not translated: tolerance-snapping helper (reclassify if we snap tile indices this way) |
| 79 | 0→0; **+π→+π; −π→−π**; π−1, −π+1, π−0.1, −π+0.1 unchanged; π+0.1 → −π+0.1 (eps 1e-15); ±2π→0; **±3π→+π**; ±4π→0; ±5π→+π; ±6π→0 | translated: math.longitude-range (Godot) |
| 103 | 0→0; ±π→π; −π+1 → π+1 (1e-15); **±2π→2π (not 0)**; ±3π→π; ±4π→2π; ±5π→π; ±6π→2π | translated: maths.lon-zero-to-two-pi, maths.lon-range-godot (Godot) |
| 129 | floored mod with sign of divisor: mod(−0.1,1)=0.9, mod(0.1,−1)=−0.9, mod(−1.1,−1)=−0.1 (1e-15), mod(1,−1)=−0.0 | translated: maths.lon-mod, maths.lon-range-godot (Godot) |

### cesium-native v0.67.0: CesiumUtility/test/TestScopeGuard.cpp

| line | what it checks | here |
|---|---|---|
| 15 |  | internal, not translated: utility |

### cesium-native v0.67.0: CesiumUtility/test/TestSpanHelper.cpp

| line | what it checks | here |
|---|---|---|
| 10 |  | internal, not translated: utility |

### cesium-native v0.67.0: CesiumUtility/test/TestStringHelpers.cpp

| line | what it checks | here |
|---|---|---|
| 12 |  | internal, not translated: utility |

### cesium-native v0.67.0: CesiumUtility/test/TestTransformIterator.cpp

| line | what it checks | here |
|---|---|---|
| 8 |  | internal, not translated: utility |

### cesium-native v0.67.0: CesiumUtility/test/TestTransformTuple.cpp

| line | what it checks | here |
|---|---|---|
| 10 |  | internal, not translated: utility |

### cesium-native v0.67.0: CesiumUtility/test/TestTreeTraversalState.cpp

| line | what it checks | here |
|---|---|---|
| 17 |  | internal, not translated: selection traversal bookkeeping |

### cesium-native v0.67.0: CesiumUtility/test/TestUri.cpp

| line | what it checks | here |
|---|---|---|
| 10 |  | internal, not translated: URI plumbing |
| 51 |  | internal, not translated: URI plumbing |
| 108 | ("https://www.example.com/", "/page/test") → "https://www.example.com/page/test"; protocol-relative base "//www.example.com" → https; unicode path percent-encoded | translated: uri.resolve-absolute (Godot) |
| 126 | "foo/bar" ↔ "foo%2Fbar", emoji | internal, not translated: URI plumbing |
| 138 |  | internal, not translated: path plumbing |
| 188 |  | internal, not translated: query plumbing |
| 206 | "https://example.com/{a}/{b}/{c}" → "…/aValue/bValue/cValue"; encoded chars around `{s}` preserved; **"…/{a" (unterminated) kept literally; "…/{}" → "…/" ; "…/a}" kept** | translated: uri.template-unknown (Godot) [KNOWN RED PHP-275], uri.templates (Godot) |
| 243 | placeholders preserved in query | internal, not translated: query plumbing |
| 260 |  | internal, not translated: URI plumbing |

### cesium-native v0.67.0: CesiumVectorData/test/TestGeoJsonObject.cpp

| line | what it checks | here |
|---|---|---|
| 51 |  | internal, not translated: vector data |

### cesium-native v0.67.0: CesiumVectorData/test/TestGeoJsonParser.cpp

| line | what it checks | here |
|---|---|---|
| 44 |  | internal, not translated: vector data |

### cesium-native v0.67.0: CesiumVectorData/test/TestGltfConverter.cpp

| line | what it checks | here |
|---|---|---|
| 31 |  | internal, not translated: vector data |

### cesium-native v0.67.0: CesiumVectorData/test/TestVectorRasterizer.cpp

| line | what it checks | here |
|---|---|---|
| 25 |  | internal, not translated: vector rasteriser |

### cesium-native v0.67.0: CesiumVectorOverlays/test/TestGeoJsonDocumentRasterOverlay.cpp

| line | what it checks | here |
|---|---|---|
| 196 |  | internal, not translated: raster overlays |

### cesium-native v0.67.0: CesiumVectorOverlays/test/TestVectorTilesRasterOverlay.cpp

| line | what it checks | here |
|---|---|---|
| 37 |  | internal, not translated: raster overlays |
