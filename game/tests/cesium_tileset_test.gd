extends SceneTree
## Cesium's tileset, tile-content and selection tests, translated to the
## game's side (PHP-241, group "tileset"): the world tree's reader
## (TreeSource) on made-up tileset.json files, the tile reader and builder
## (Tiles3DGlb, Tiles3DBuild) on made-up tiles, and the Earth loader's
## selection (EarthLoader over WorldLoader) on made-up worlds of one cell of
## flat ground. No real place, no Cesium sample data.
##
##   Godot --headless --path game --script res://tests/cesium_tileset_test.gd -- --scratch=<an empty directory to write in> --worlds=<dir>
##
## --worlds: the worlds of tests/cesium/tileset-worlds.mjs (the build's
## writer's meshopt files, which GDScript cannot encode): one, missing-t3,
## missing-t0. --scratch: copies of world one edited, and the files the
## sections write.
##
## Each section is one translated test, named as in docs/CESIUM_TESTS.md.
## A section checks what Cesium checks: where Cesium refuses, ours must
## refuse. Where Cesium reads input the contract does not allow
## (docs/TILES3D_FORMAT.md, version 5), the owner's rulings (PHP-241)
## apply: valid forms our writer never writes must be refused by name
## (tools/godot-tests.mjs declares the refusals we lack as known reds); our
## chosen behaviour is tested as it is (docs/CESIUM_TESTS.md, Conventions).
## Each says where it differs from Cesium. Tests of features with no plan
## (external tilesets, other volumes and grids, metadata, other content and
## glTF features, terrain) are not run here: docs/CESIUM_TESTS.md lists
## them.
##
## Translated from CesiumJS 1.148 (https://github.com/CesiumGS/cesium) and
## cesium-native v0.67.0 (https://github.com/CesiumGS/cesium-native), Apache
## License 2.0: sources, copyright and changes in tests/cesium/support.mjs.
## Changes: a tile file is one GLB of the contract (no b3dm, cmpt, i3dm or
## pnts); refine REPLACE only; a failed tile's parent kept drawn (Cesium
## draws a hole); the selection by distance rings on the ground, not
## screen-space error from a camera's height; malformed meshopt views and
## quantized accessors, a padded BIN chunk, absolute template URIs,
## transforms, unknown template placeholders, a root without geometric
## error, refine, bounding volume or content, more than one content, an
## octree, other subtree or available levels, and JSON or glTF subtrees
## refused by name (Cesium reads them).

const TestRun := preload("res://tests/support/test_run.gd")
const Fixture := preload("res://tests/support/tree_fixture.gd")
const Until := preload("res://tests/support/until.gd")
## The made-up cell (grid level 16) of tests/cesium/tileset-worlds.mjs: the
## south-west cell of its level-4 block, about 19.9° N, in the east root.
const CELL := Vector2i(80000, 40000)
## The tiles tileset-worlds.mjs takes away (grid level, x, y).
const MISSING_T3 := Vector3i(15, 40000, 20000)
const MISSING_T0 := Vector3i(18, 320001, 160002)
## A level-0 tile of the cell in world "one" (grid 18/320001/160002, the east
## root's e/t/18/57857/160002.glb): the writer's meshopt tile.
const T0 := Vector3i(18, 320001, 160002)
const Q := 65535.0


## The game's file reader with reads of paths holding any of `patterns`
## held until release() (the test's own: the loader is unchanged).
class HeldFiles extends Tiles3DFiles:
	var patterns: Array = []
	var held := []
	var holding := true

	func queue(path: String, done: Callable, on_failed := Callable()) -> void:
		if holding and patterns.any(func(p: String) -> bool: return path.contains(p)):
			held.append([path, done, on_failed])
			return
		super(path, done, on_failed)

	func release() -> void:
		holding = false
		var due := held
		held = []
		for h: Array in due:
			super.queue(h[0], h[1], h[2])


var failures := PackedStringArray()
var run: TestRun
var scratch := ""
var worlds := ""
## The game's materials by name (game/materials.json, as WorldLoader makes
## them: one lattice material each with its roughness).
var _materials := {}


func _initialize() -> void:
	var sections := ["tileset.version-refused", "tileset.extension-required-refused", "tileset.bad-json-refused", "tileset.refine-refused",
		"tileset.bounding-volume-refused", "tileset.implicit-roots-read", "tileset.empty-tiles", "uri.templates",
		"glb.magic-and-chunks", "glb.u16-positions", "glb.normalized-decode", "glb.required-extension-refused",
		"selection.distance-boundaries", "selection.coarse-and-near", "selection.parent-until-children-ready", "selection.empty-leaf-refines",
		"selection.failed-far-tile", "selection.failed-level-0",
		# Refusals of valid forms our writer never writes.
		"tileset.geometric-error-from-parent", "tileset.transform", "tileset.root-content-refused", "tileset.multiple-contents-refused",
		"tileset.octree-refused", "tileset.implicit-levels-refused", "tileset.subtree-forms-refused", "uri.template-unknown", "uri.resolve-absolute",
		"glb.meshopt-malformed-kept", "glb.quantization-malformed-kept", "glb.bin-padding-read",
		# Our chosen behaviour.
		"selection.failed-child-hole"]
	run = TestRun.start("cesium_tileset_test", sections, self, func() -> PackedStringArray: return failures, 900.0) as TestRun
	run.main(_body)


func _check(ok: bool, section: String, what: String) -> void:
	if not ok:
		failures.append("%s: %s" % [section, what])


func _body() -> void:
	for arg in OS.get_cmdline_user_args():
		if arg.begins_with("--scratch="):
			scratch = arg.trim_prefix("--scratch=")
		elif arg.begins_with("--worlds="):
			worlds = arg.trim_prefix("--worlds=")
	if scratch == "" or not DirAccess.dir_exists_absolute(scratch) or not DirAccess.get_files_at(scratch).is_empty() or not DirAccess.get_directories_at(scratch).is_empty():
		failures.append("--scratch=<an existing empty directory> is required (the made-up worlds are written there): %s" % scratch)
		return
	if worlds == "" or not FileAccess.file_exists(worlds.path_join("one/tileset.json")):
		failures.append("--worlds=<dir> must hold tests/cesium/tileset-worlds.mjs's worlds: %s" % worlds)
		return
	_version()
	_extension_required()
	await _bad_json()
	_refine()
	_bounding_volume()
	_implicit_roots()
	await _empty_tiles()
	_uri_templates()
	_magic_and_chunks()
	_u16_positions()
	_normalized()
	_required_extension()
	_distance_boundaries()
	await _coarse_and_near()
	await _parent_until_ready()
	await _empty_leaf_refines()
	await _failed_far_tile()
	await _failed_level_0()
	_geometric_error_from_parent()
	_transform()
	_root_content()
	_multiple_contents()
	_octree()
	_implicit_levels()
	_subtree_forms()
	_template_unknown()
	_resolve_absolute()
	_meshopt_malformed()
	_quantization_malformed()
	_bin_padding()
	await _failed_child_hole()
	var by_section := {}
	for f: String in failures:
		by_section[f.get_slice(":", 0)] = int(by_section.get(f.get_slice(":", 0), 0)) + 1
	print("cesium_tileset_test failures by section: %s" % JSON.stringify(by_section))


# --- tileset.json --------------------------------------------------------------

## The contract's tileset.json of the made-up world (one cell), through a
## JSON round trip (numbers as the reader gets them), `edit` applied, read
## by TreeSource: its problem or "".
func _tree(edit: Callable) -> String:
	return _tree_of(_tileset_data(edit))[1]


## The contract's tileset.json of the made-up world (one cell) through a
## JSON round trip (numbers as the reader gets them), `edit` applied.
func _tileset_data(edit := Callable()) -> Dictionary:
	var data: Dictionary = JSON.parse_string(JSON.stringify(Fixture.tileset(Fixture.middle(CELL)), "", true, true))
	if edit.is_valid():
		edit.call(data)
	return data


## `data` read by a new TreeSource (its directory "made-up"): [source, problem].
static func _tree_of(data: Dictionary) -> Array:
	var src := Fixture.Audit.new()
	return [src, src.read(data, "made-up")]


## d[key] = v, or no key when v is null.
static func _put(d: Dictionary, key: String, v: Variant) -> void:
	if v == null:
		d.erase(key)
	else:
		d[key] = v


## An implicit root's (r) bounding volume changed: `what`.
static func _bv_edit(what: String, r: Dictionary) -> void:
	match what:
		"none":
			r.erase("boundingVolume")
		"empty":
			r.boundingVolume = {}


## A glTF JSON using and requiring `ext`.
static func _require(j: Dictionary, ext: String) -> void:
	j.extensionsUsed.append(ext)
	j.extensionsRequired.append(ext)


## `edit` must make TreeSource refuse, naming `want`.
func _refuses(S: String, what: String, edit: Callable, want: String) -> void:
	var problem := _tree(edit)
	_check(problem != "" and problem.contains(want), S, "%s: %s, not a refusal naming %s" % [what, "accepted" if problem == "" else "refused \"%s\"" % problem, want])


func _accepts(S: String, what: String, edit: Callable) -> void:
	var problem := _tree(edit)
	_check(problem == "", S, "%s: refused: %s" % [what, problem])


## Cesium3DTilesetSpec.js:341: a tileset of asset.version "2.0" is refused
## ("The tileset must be 3D Tiles version 0.0, 1.0, or 1.1"). Ours: the
## contract's tileset (1.1) read; 2.0 refused, naming asset.version, and a
## number 1.1 and none with it (Cesium's same check compares the string:
## claimed, its source, Cesium3DTileset.js, is not in our copy).
## Cesium3DTilesetSpec.js:5530 and TestTilesetJsonLoader.cpp:591 read a 1.0
## tileset whose implicit root is in the legacy 3DTILES_implicit_tiling
## extension; ImplicitTilesetSpec.js:189 and :211 gather that extension's
## tiling (:211 with its maximumLevel).
## A deliberate difference (the contract's tileset is 1.1, its implicit
## roots in `implicitTiling`: docs/TILES3D_FORMAT.md, Refused input):
## asset.version "1.0" and "0.0" are refused, naming asset.version, and a
## 1.1 root whose tiling is in the legacy extension is refused, naming
## implicitTiling. Left out: what Cesium draws from them.
func _version() -> void:
	const S := "tileset.version-refused"
	_accepts(S, "the contract's tileset", Callable())
	for v: Variant in ["2.0", "1.0", "0.0", 1.1, null]:
		_refuses(S, "asset.version %s" % [v], func(d: Dictionary) -> void: _put(d.asset, "version", v), "asset.version")
	for k in 2:
		var legacy := func(d: Dictionary) -> void:
			var r: Dictionary = d.root.children[k]
			r.extensions = {"3DTILES_implicit_tiling": r.implicitTiling}
			r.erase("implicitTiling")
		_refuses(S, "root %d's tiling in 3DTILES_implicit_tiling" % k, legacy, "implicitTiling")
	run.done(S)


## Cesium3DTilesetSpec.js:355: a tileset requiring an extension Cesium does
## not support is refused, naming it ("Unsupported 3D Tiles Extension:
## unsupported_extension"). Ours the same. TestTilesetReader.cpp:187 reads
## a tileset's top-level 3DTILES_content_gltf extension; a deliberate
## difference (the contract has no top-level extension fields:
## docs/TILES3D_FORMAT.md, tileset.json and Refused input): ours refuses
## it, used, with its `extensions` object, naming it. Left out: :187's
## 1.0 tileset, S2 volume and ADD refinement (tileset.version-refused,
## tileset.bounding-volume-refused, tileset.refine-refused).
func _extension_required() -> void:
	const S := "tileset.extension-required-refused"
	var ext := "unsupported_extension"
	_refuses(S, "extensionsRequired [%s]" % ext, func(d: Dictionary) -> void: d.merge({"extensionsUsed": [ext], "extensionsRequired": [ext]}, true), ext)
	var gltf := "3DTILES_content_gltf"
	var top := func(d: Dictionary) -> void: d.merge({"extensionsUsed": [gltf], "extensions": {gltf: {"extensionsUsed": ["EXT_meshopt_compression"]}}}, true)
	_refuses(S, "extensionsUsed [%s] with its extensions object" % gltf, top, gltf)
	run.done(S)


## Cesium3DTilesetSpec.js:371: a tileset.json that is not JSON is refused;
## TestTilesetContentManager.cpp:431 (a layer.json given as the tileset: no
## root tile).
## Ours: one that is not JSON, JSON that is not an object, a layer.json's
## JSON (refused naming asset.version), and no file at all, each refused
## naming the file, no source made.
func _bad_json() -> void:
	const S := "tileset.bad-json-refused"
	for c: Array in [["not-json", "{\"asset\": {\"version\": \"1.1\"", "is not a JSON object"], ["array", "[1, 2, 3]", "is not a JSON object"],
			["layer-json", "{\"tilejson\": \"2.1.0\", \"format\": \"quantized-mesh-1.0\", \"tiles\": [\"{z}/{x}/{y}.terrain\"]}", "asset.version"], ["missing", null, "did not load"]]:
		var dir := scratch.path_join("bad-json-" + str(c[0]))
		DirAccess.make_dir_recursive_absolute(dir)
		if c[1] != null:
			var f := FileAccess.open(dir.path_join("tileset.json"), FileAccess.WRITE)
			f.store_string(c[1])
			f.close()
		var files := Tiles3DFiles.new("", false)
		root.add_child(files)
		run.expect_errors(true)
		var out: Dictionary = await Fixture.read_all(files, "real", dir.path_join("tileset.json"))
		run.expect_errors(false)
		files.queue_free()
		var e := str(out.get("error", ""))
		_check(not out.has("source") and e.contains(str(c[2])) and e.contains("tileset.json"), S, "%s: %s, not a refusal naming tileset.json (%s)" % [c[0], "read" if out.has("source") else "\"%s\"" % e, c[2]])
	run.done(S)


## TestTileRefine.cpp:13, :23, :35: Cesium's getTileRefine reads "REPLACE"
## and "ADD", reads "replace" with a warning, and gives no value, with an
## error ("Tile contained an unknown refine value"), for "bad input";
## Cesium3DTileSpec.js:187 reads "replace" with a deprecation warning;
## TestTilesetJsonLoader.cpp:253 reads "add" as ADD; Cesium3DTilesetSpec.js
## :1261 and :1537, TestContentGroup.cpp:166, :347, TestTilesetJsonLoader.cpp:134
## and TestTilesetSelectionAlgorithm.cpp:589, :763 and :1738 read and draw
## tilesets refined by ADD. Ours: an implicit
## root's REPLACE read; "bad input" and "" (no value by Cesium's same rule)
## refused, naming refine; ADD, "add", "replace" and no refine at all
## refused too, a deliberate difference (the contract's refine is REPLACE
## exactly: docs/TILES3D_FORMAT.md, Refused input). Left out: what
## cesium-native's tileset loader does after the error
## (TilesetJsonLoader.cpp: a warning, the parent's refine kept), a fallback
## no cited test checks and ours does not have.
func _refine() -> void:
	const S := "tileset.refine-refused"
	for k in 2:
		_accepts(S, "root %d refine REPLACE" % k, func(d: Dictionary) -> void: d.root.children[k].refine = "REPLACE")
		for v: String in ["bad input", "", "replace", "ADD", "add"]:
			_refuses(S, "root %d refine %s" % [k, JSON.stringify(v)], func(d: Dictionary) -> void: d.root.children[k].refine = v, "refine")
		_refuses(S, "root %d without refine" % k, func(d: Dictionary) -> void: d.root.children[k].erase("refine"), "refine")
	run.done(S)


## Cesium3DTileSpec.js:161, :174: a tile without a bounding volume, or with
## one holding no sphere, region or box, is a RuntimeError;
## TestTileBoundingVolumes.cpp:169: an empty boundingVolume is no volume of
## any kind. TestTilesetJsonLoader.cpp:219 (NoBoundingVolumeTileset: children
## without a boundingVolume read, each dropped from the tree, no error): a
## deliberate difference (the owner's ruling: a valid form our writer never
## writes is refused by name); cesium-native drops them. Ours: an implicit
## root without boundingVolume, or with an empty one, and both roots
## without one, refused, naming boundingVolume. Cesium reads volumes that
## are not regions: a sphere (Cesium3DTileSpec.js:260;
## TestTilesetJsonLoader.cpp:182), a box (Cesium3DTileSpec.js:331;
## Implicit3DTileContentSpec.js:755; TestImplicitQuadtreeLoader.cpp:269;
## TestTilesetJsonLoader.cpp:200), an S2 cell (ImplicitTilesetSpec.js:148;
## TestImplicitQuadtreeLoader.cpp:521; TestTilesetSelectionAlgorithm.cpp
## :1058) and a cylinder (3DTILES_bounding_volume_cylinder); it refuses a
## sphere on a legacy implicit root (ImplicitTilesetSpec.js:276), which ours
## refuses on any root. A deliberate
## difference (the contract's volume is a region: docs/TILES3D_FORMAT.md,
## Refused input): root 0 with each in place of its region is refused,
## naming boundingVolume. Left out: root 1 with each (its missing and empty
## volume asked), the volumes' subdivision and what Cesium draws.
## Known red (PHP-262): TreeSource reads them (it should refuse "root
## <name>: no boundingVolume (a region)").
func _bounding_volume() -> void:
	const S := "tileset.bounding-volume-refused"
	for k in 2:
		for what: String in ["none", "empty"]:
			_refuses(S, "root %d boundingVolume %s" % [k, what], func(d: Dictionary) -> void: _bv_edit(what, d.root.children[k]), "boundingVolume")
	var neither := func(d: Dictionary) -> void:
		for r: Dictionary in d.root.children:
			r.erase("boundingVolume")
	_refuses(S, "both roots without a boundingVolume", neither, "boundingVolume")
	var forms := {
		"a sphere": {"sphere": [1000.0, 2000.0, 3000.0, 500.0]},
		"a box": {"box": [1000.0, 2000.0, 3000.0, 500.0, 0.0, 0.0, 0.0, 500.0, 0.0, 0.0, 0.0, 100.0]},
		"an S2 cell": {"extensions": {"3DTILES_bounding_volume_S2": {"token": "3", "minimumHeight": 0.0, "maximumHeight": 1000.0}}},
		"a cylinder": {"extensions": {"3DTILES_bounding_volume_cylinder": {"minRadius": 0.0, "maxRadius": 500.0, "height": 100.0}}},
	}
	for form: String in forms:
		_refuses(S, "root 0 boundingVolume %s, no region" % form, func(d: Dictionary) -> void: d.root.children[0].boundingVolume = forms[form].duplicate(true), "boundingVolume")
	run.done(S)


## TestTilesetJsonLoader.cpp:328 and :492, Cesium3DTilesetSpec.js:5474: an
## implicit root is expanded into its implicit tiles, the subtree read
## before any content (Cesium: "RetryLater" until it is), the content's and
## subtree's URIs the templates filled. Ours: TreeSource driven by hand on
## the writer's one-cell world ("one"): two roots (west at x 0, east at 2^L); asked first for
## exactly the two level-0 subtrees; no tile known before the subtrees are
## read; then the level-7 and level-14 subtrees named by their parents'
## child bits; then every tile's file is its root's template filled, under
## the tileset's directory. Left out: :328's box volume, transform and
## b3dm content, which Cesium reads and the contract does not have (the
## transform refused: tileset.transform; boxes and b3dm have no plan), and
## :492's JSON subtree (no plan).
func _implicit_roots() -> void:
	const S := "tileset.implicit-roots-read"
	var dir := worlds.path_join("one")
	var data: Variant = JSON.parse_string(FileAccess.get_file_as_string(dir.path_join("tileset.json")))
	var src := Fixture.Audit.new()
	var problem := src.read(data, dir)
	_check(problem == "", S, "the one-cell world refused: %s" % problem)
	_check(src.roots.size() == 2 and src.roots[0].name == "west" and int(src.roots[0].x_offset) == 0 and src.roots[1].name == "east" and int(src.roots[1].x_offset) == 1, S, "roots %s, not west (x offset 0) and east (1)" % [src.roots])
	var first: Array = src.more_files()
	first.sort()
	_check(first == [dir.path_join("e/s/0/0/0.subtree"), dir.path_join("w/s/0/0/0.subtree")], S, "first asked for %s, not the two roots' level-0 subtrees" % [first])
	_check(src.tile(0, T0.y, T0.z).is_empty() and src.tile(4, CELL.x >> 2, CELL.y >> 2).is_empty(), S, "a tile is known before its subtree is read")
	var order := []
	var guard := 0
	while problem == "" and not src.more_files().is_empty() and guard < 20:
		guard += 1
		for p: String in src.more_files():
			order.append(p.trim_prefix(dir + "/"))
			problem = src.add_file(p, FileAccess.get_file_as_bytes(p))
			if problem != "":
				break
	_check(problem == "", S, "subtrees refused: %s" % problem)
	_check(src.subtrees_read == 4 and order.slice(2) == ["e/s/7/28/78.subtree", "e/s/14/3616/10000.subtree"], S, "subtrees read %d in the order %s, not the two level-0 ones then e/s/7/28/78 and e/s/14/3616/10000" % [src.subtrees_read, order])
	for c: Array in [[0, T0.y, T0.z, "e/t/18/57857/160002.glb", "18/320001/160002"], [4, CELL.x >> 2, CELL.y >> 2, "e/t/14/3616/10000.glb", "14/20000/10000"],
			[2, CELL.x, CELL.y, "e/t/16/14464/40000.glb", "16/80000/40000"]]:
		var t := src.tile(c[0], c[1], c[2])
		_check(str(t.get("file", "")) == dir.path_join(c[3]) and str(t.get("tile", "")) == c[4] and absf(float(t.get("error", -1.0)) - src.level_error[c[0]]) == 0.0, S,
			"tile %s/%s/%s: %s, not file %s, tile %s" % [c[0], c[1], c[2], t, c[3], c[4]])
	run.done(S)


## TestTilesetJsonLoader.cpp:293 (a tile without content loads as empty)
## and Cesium3DTilesetSpec.js:681 (a root without content is visited, not
## drawn). Ours: grid levels 0 to 13 are available without content
## (traversed, never tiles); every tile is at game levels 0 to 4, 23 for a
## cell (1 + 1 + 1 + 4 + 16); a block's children are only the available
## ones. (An empty tile among drawn ones, :1464: selection.empty-leaf-refines.)
func _empty_tiles() -> void:
	const S := "tileset.empty-tiles"
	var files := Tiles3DFiles.new("", false)
	root.add_child(files)
	var r: Dictionary = await Fixture.read_all(files, "real", worlds.path_join("one").path_join("tileset.json"))
	if r.has("error"):
		_check(false, S, "the one-cell world refused: %s" % r.error)
	else:
		var src: Fixture.Audit = r.source
		var levels := {}
		for key: String in src._tiles:
			levels[int(key.get_slice("/", 0))] = int(levels.get(int(key.get_slice("/", 0)), 0)) + 1
		_check(levels == {0: 16, 1: 4, 2: 1, 3: 1, 4: 1}, S, "tiles by game level %s, not {0: 16, 1: 4, 2: 1, 3: 1, 4: 1}" % levels)
		_check(src.children(4, CELL.x >> 2, CELL.y >> 2) == [[3, CELL.x >> 1, CELL.y >> 1]], S, "the block's children %s, not its one available level-3 tile" % [src.children(4, CELL.x >> 2, CELL.y >> 2)])
		_check(src.children(2, CELL.x, CELL.y).size() == 4 and src.children(0, T0.y, T0.z).is_empty(), S, "the cell's children %s; a level-0 tile's %s" % [src.children(2, CELL.x, CELL.y), src.children(0, T0.y, T0.z)])
	files.queue_free()
	run.done(S)


## TestUri.cpp:206 and Implicit3DTileContentSpec.js:242, :507: a
## template's placeholders are filled (each wherever it appears); a
## subtree's file is the template at its coordinates, the root's at (0, 0,
## 0). Ours: TreeSource._fill with {level}, {x}, {y}. (Resolving the filled
## URI under the tileset's directory: tileset.implicit-roots-read.) Left
## out: TestUri.cpp:206's unknown placeholders and stray braces
## (uri.template-unknown) and TestUri.cpp:108's resolving against a host
## (uri.resolve-absolute), which Cesium does and the contract does not have.
func _uri_templates() -> void:
	const S := "uri.templates"
	for c: Array in [["w/s/{level}/{x}/{y}.subtree", 0, 0, 0, "w/s/0/0/0.subtree"], ["e/t/{level}/{x}/{y}.glb", 18, 57856, 160000, "e/t/18/57856/160000.glb"],
			["{x}/{y}/{x}-{level}", 3, 5, 6, "5/6/5-3"]]:
		var got := TreeSource._fill(c[0], c[1], c[2], c[3])
		_check(got == c[4], S, "%s at (%s, %s, %s): %s, not %s" % [c[0], c[1], c[2], c[3], got, c[4]])
	run.done(S)


# --- Tiles ---------------------------------------------------------------------

## The writer's level-0 tile T0 of world "one".
func _t0_bytes() -> PackedByteArray:
	return FileAccess.get_file_as_bytes(worlds.path_join("one/e/t/18/%d/%d.glb" % [T0.y - (1 << 18), T0.z]))


## A tile built as the loader builds it (EarthLoader._placement): in its
## own frame, base steps from its north-west corner (TreeSource.steps' sign
## and side; k 0, m 1), the native meshopt decoder (or `decoder`), the
## game's materials (WorldLoader.tile_material, as the loader makes them).
func _build(bytes: PackedByteArray, at: Vector3i, collide: bool, tile := "", decoder := Tiles3DGlb.native_decoder()) -> Tiles3DBuild:
	var address := tile if tile != "" else "%d/%d/%d" % [at.x, at.y, at.z]
	if _materials.is_empty():
		for key: String in WorldLoader.MATERIALS:
			_materials[key] = WorldLoader.tile_material(Color.WHITE, float(WorldLoader.MATERIALS[key].roughness), key == "piece")
	return Tiles3DBuild.new(bytes, decoder, collide, func(name: String) -> Material: return _materials.get(name), {"tile": address, "placement": _own_placement(at)}).run()


## Tile `at`'s (grid level, x, y) placement in its own frame
## (EarthLoader._placement): TreeSource.steps' sign and side, k 0, m 1.
static func _own_placement(at: Vector3i) -> Dictionary:
	var f := EarthFrame.at_lattice(CELL.x * EarthFrame.CELL_STEPS, CELL.y * EarthFrame.CELL_STEPS)
	var p := Fixture.Audit.new().steps({"addr": Vector3i(EarthFrame.FINEST_GRID_LEVEL - at.x, at.y, at.z)}, f)
	return {"sign": p.sign, "unit": p.unit, "side": p.side, "k": Vector3.ZERO, "m": Vector3.ONE}


## The tile's reading problem: Tiles3DGlb.parse's, else the build's.
func _problem(bytes: PackedByteArray, at: Vector3i, collide: bool) -> String:
	var g := Tiles3DGlb.parse(bytes)
	if g.error != "":
		return g.error
	return _build(bytes, at, collide).error


## TestFileFormat.cpp:40, :102, :227 and Cesium3DTilesetSpec.js:492: a
## file's kind is its first four bytes, case-sensitive ("glTF" a binary
## glTF; "b3dm", "cmpt", "i3dm", "pnts", "subt" other kinds; "GLTF", "nope",
## JSON or fewer than four bytes no known kind), and a tile whose content
## has an unknown magic ("xxxx") fails; TestTilesetJsonLoader.cpp:645: a
## composite tile shorter than its 16-byte header fails, without crashing.
## Ours: the game's tile reader takes a binary glTF only: the writer's tile
## read; each of the others refused. Left out: reading b3dm, cmpt, i3dm or
## pnts content as Cesium does (no reader of ours: a tile is one GLB), and
## TestGltfReader.cpp:536's padded BIN chunk, which Cesium reads with a
## warning and the contract does not have (glb.bin-padding-read).
func _magic_and_chunks() -> void:
	const S := "glb.magic-and-chunks"
	var bytes := _t0_bytes()
	_check(Tiles3DGlb.parse(bytes).error == "", S, "the writer's tile refused: %s" % Tiles3DGlb.parse(bytes).error)
	var cases := {}
	for magic: String in ["GLTF", "gltf", "nope", "b3dm", "cmpt", "i3dm", "pnts", "subt", "xxxx"]:
		var b := bytes.duplicate()
		var m := magic.to_ascii_buffer()
		for i in 4:
			b[i] = m[i]
		cases["magic " + magic] = b
	cases["JSON {\"a\":1}"] = "{\"a\":1}".to_utf8_buffer()
	cases["3 bytes"] = bytes.slice(0, 3)
	cases["2 bytes"] = bytes.slice(0, 2)
	cases["no bytes"] = PackedByteArray()
	var cmpt := "cmpt".to_ascii_buffer()
	cmpt.resize(12)
	cases["a 12-byte cmpt"] = cmpt
	for what: String in cases:
		var g := Tiles3DGlb.parse(cases[what])
		_check(g.error != "", S, "%s: read, not refused" % what)
	run.done(S)


## The writer's tile T0 (world "one"), `edit` applied to its JSON
## (Fixture.edited: its BIN chunk as written).
func _t0(edit := Callable()) -> PackedByteArray:
	return Fixture.edited(_t0_bytes(), edit) if edit.is_valid() else _t0_bytes()


## TestGltfReader.cpp:488 and ModelReaderSpec.js:818: u16 VEC3 positions
## with stride 8 read as (1, 2, 3), (5, 6, 7), ... (the fourth short
## skipped), the raw numbers, not normalized. Ours: the writer's tile T0,
## its ground's positions (u16, stride 8) decoded, their pad shorts set to
## 65535 as they are decoded (the build's decoder wrapped): the built
## ground (in the tile's own frame, base steps from its north-west corner)
## has vertex i at position i's q: x and z q / 65535 of the tile's side, the
## height t_y + q · s_y, whatever the pads hold; every vertex checked.
func _u16_positions() -> void:
	const S := "glb.u16-positions"
	var bytes := _t0_bytes()
	var g := Tiles3DGlb.parse(bytes)
	var ground := {}
	for m: Dictionary in g.mesh_nodes():
		if m.kind == "ground":
			ground = m
	if g.error != "" or ground.is_empty():
		_check(false, S, "the writer's tile T0: %s" % (g.error if g.error != "" else "no ground mesh node"))
		run.done(S)
		return
	var a := int(g.json.meshes[ground.mesh].primitives[0].attributes.POSITION)
	var view := int(g.json.accessors[a].bufferView)
	var mo: Dictionary = g.json.bufferViews[view].extensions.EXT_meshopt_compression
	var packed := bytes.slice(0)
	var src := g.bin.slice(int(mo.get("byteOffset", 0.0)), int(mo.get("byteOffset", 0.0)) + int(mo.byteLength))
	g.decode_view(view, Tiles3DGlb.native_decoder())
	var qs := g.positions(a)
	var native := Tiles3DGlb.native_decoder()
	var padded := [0]
	var decoder := func(source: PackedByteArray, count: int, stride: int, mode: String, filter: String) -> PackedByteArray:
		var out: PackedByteArray = native.call(source, count, stride, mode, filter)
		if source == src and stride == 8:
			for v in count:
				out.encode_u16(8 * v + 6, 65535)
			padded[0] += 1
		return out
	var b := _build(packed, T0, true, "", decoder)
	var built: Array = b.meshes.filter(func(m: Dictionary) -> bool: return m.kind == "ground")
	if b.error != "" or built.is_empty() or padded[0] == 0 or qs.is_empty():
		_check(false, S, "T0 not built with its pads set: %s, %d ground meshes, positions view padded %d times, %d positions" % [b.error, built.size(), padded[0], qs.size()])
		run.done(S)
		return
	var side: float = _own_placement(T0).side
	var t: PackedFloat64Array = ground.translation
	var sc: PackedFloat64Array = ground.scale
	var verts: PackedVector3Array = (built[0].mesh as ArrayMesh).surface_get_arrays(0)[Mesh.ARRAY_VERTEX]
	# Every vertex by index: vertex i is position i (the build keeps the
	# accessor's order), as Cesium's positions[i].
	_check(verts.size() == qs.size(), S, "%d vertices built of %d positions" % [verts.size(), qs.size()])
	var wrong := []
	for i in mini(verts.size(), qs.size()):
		var q := qs[i]
		var want := Vector3(q.x / Q * side, t[1] + q.y * sc[1], q.z / Q * side)
		if verts[i].distance_to(want) >= 1e-3 and wrong.size() < 4:
			wrong.append("vertex %d at %s, not %s (q %s)" % [i, verts[i], want, q])
	_check(wrong.is_empty(), S, "of %d vertices: %s" % [qs.size(), "; ".join(wrong)])
	run.done(S)


## TestAccessorUtility.cpp:370: normalized signed-byte normals (0, 127, 0),
## (−128, 0, 0), (0, 0, 127) read max(c / 127, −1): (0, 1, 0), (−1, 0, 0),
## (0, 0, 1); ModelReaderSpec.js:660: normalized u16 [0, 65535, 32768]
## reads 0, 1, 32768 / 65535. Ours: NORMAL int8 through normals_into
## (which normalizes the vector, so the rule shows only beside another
## component: (−128, 127, 0) and (−127, 127, 0) both (−0.7071, 0.7071, 0));
## COLOR_0's u16 alpha as the game keeps it, a byte: 0, 255, 128 (and
## 32767 127). Left out: Cesium's float normals (ours are int8).
func _normalized() -> void:
	const S := "glb.normalized-decode"
	var g := Tiles3DGlb.parse(_t0_bytes())
	var words := PackedByteArray([0, 127, 0, 0, 0x80, 0, 0, 0, 0, 0, 127, 0, 0x80, 127, 0, 0, 0x81, 127, 0, 0]).to_int32_array()
	var out := PackedVector3Array()
	out.resize(5)
	g.normals_into(0, out, 0, 5, words)
	var h := sqrt(0.5)
	for c: Array in [[0, Vector3(0, 1, 0)], [1, Vector3(-1, 0, 0)], [2, Vector3(0, 0, 1)], [3, Vector3(-h, h, 0)], [4, Vector3(-h, h, 0)]]:
		_check(out[c[0]].distance_to(c[1]) < 1e-6, S, "normal %d: %s, not %s" % [c[0], out[c[0]], c[1]])
	for c: Array in [[0, 0], [65535, 255], [32768, 128], [32767, 127]]:
		_check(Tiles3DGlb._srgb8_alpha(c[0]) == c[1], S, "alpha %d: %d, not %d" % [c[0], Tiles3DGlb._srgb8_alpha(c[0]), c[1]])
	run.done(S)


## GltfJsonLoaderSpec.js:600: a glTF requiring an extension Cesium does not
## support is refused ("Unsupported glTF Extension:
## NOT_supported_extension"). Cesium reads the extensions it supports:
## KHR_meshopt_compression (GltfBufferViewLoaderSpec.js:356, :381;
## ModelReaderSpec.js:318; findMeshoptExtensionSpec.js:28, :44),
## WEB3D_quantized_attributes (GltfLoaderSpec.js:3257),
## KHR_draco_mesh_compression (ModelReaderSpec.js:266;
## TestGltfReader.cpp:1159, :1320, :1351, :1385, :2087), BENTLEY_materials_line_style (:546),
## KHR_lights_punctual (:1062), KHR_texture_basisu (:1585) and
## KHR_gaussian_splatting_compression_spz_2 (:1963). Ours: the writer's
## tile T0 builds; with each used and required as Cesium's file has it (or
## only used: the line style and the lights) it is refused, naming it: a
## deliberate difference for those Cesium reads (docs/TILES3D_FORMAT.md, The
## tiles, and Refused input). Left out: what Cesium decodes with them.
func _required_extension() -> void:
	const S := "glb.required-extension-refused"
	var at := T0
	var base := _problem(_t0(), at, true)
	_check(base == "", S, "the writer's tile T0 refused: %s" % base)
	for c: Array in [["NOT_supported_extension", true], ["KHR_meshopt_compression", true], ["WEB3D_quantized_attributes", true],
			["KHR_draco_mesh_compression", true], ["BENTLEY_materials_line_style", false], ["KHR_lights_punctual", false],
			["KHR_texture_basisu", true], ["KHR_gaussian_splatting_compression_spz_2", true]]:
		var ext: String = c[0]
		var required: bool = c[1]
		var edit := func(j: Dictionary) -> void:
			if required:
				_require(j, ext)
			else:
				j.extensionsUsed.append(ext)
		var problem := _problem(_t0(edit), at, true)
		_check(problem != "" and problem.contains(ext), S, "%s %s: %s, not refused naming it" % [ext, "used and required" if required else "used", "built" if problem == "" else "\"%s\"" % problem])
	run.done(S)


# --- Selection -----------------------------------------------------------------

## TileBoundingRegionSpec.js:92, :101, :109, :163, :192 and
## TestBoundingRegion.cpp:99: the distance from a point to a region is 0 on
## and inside it (1e-6 inside the west side; on a tile's south and north
## sides), the distance to the nearest side or corner outside, a zero-area
## region's the distance to its point. Ours: WorldLoader._dist in the frame.
## A declared convention (docs/CESIUM_TESTS.md, Conventions): the
## selection's distance is measured on the ground, from a focus (x, z) to a
## tile's rectangle; heights are no part of it. So Cesium's points above a
## region are asked as those points on the ground, 0 m: :101's (a corner of
## a region of heights 0 to 1, at height 2: 1 m there), :109's (the centre
## of heights 0 to 10, at height 20: 10 m; at height 5: 0) and
## TestBoundingRegion.cpp:99's (a zero-area region of heights 0 to 3, its
## point at height 4: 1 m; at 3 and 2: 0). And the ring rule
## (TilesLoader._refines): a level-4 tile (error 1.6) refines strictly
## within 1125 × 1.6 = 1800 m, and once refining until 1800 × 1.125 =
## 2025 m: our own rule, no Cesium test (Cesium refines by screen-space
## error), kept here as the one test of those two edges.
func _distance_boundaries() -> void:
	const S := "selection.distance-boundaries"
	var r := [0.0, 0.0, 10.0, 10.0]
	for c: Array in [[Vector2(1e-6, 0), 0.0, ""], [Vector2(0, 0), 0.0, ""], [Vector2(5, 5), 0.0, ""], [Vector2(10, 10), 0.0, ""], [Vector2(-3, -4), 5.0, ""], [Vector2(13, 14), 5.0, ""], [Vector2(-2, 5), 2.0, ""], [Vector2(5, 12), 2.0, ""],
			[Vector2(0, 0), 0.0, " (a corner at height 2 over heights 0 to 1: Cesium 1 m)"], [Vector2(5, 5), 0.0, " (the centre at height 20 over heights 0 to 10: Cesium 10 m)"], [Vector2(5, 5), 0.0, " (the centre at height 5 over heights 0 to 10: Cesium 0)"]]:
		var d := WorldLoader._dist(r, [c[0]])
		_check(absf(d - float(c[1])) < 1e-6, S, "point %s%s to [0, 0, 10, 10]: %s, not %s" % [c[0], c[2], d, c[1]])
	var zero := [2.0, 2.0, 2.0, 2.0]
	for c: Array in [[Vector2(2, 2), 0.0, ""], [Vector2(5, 6), 5.0, ""], [Vector2(2, 2), 0.0, " at height 4 over heights 0 to 3 (Cesium 1 m)"], [Vector2(2, 2), 0.0, " at height 3 (Cesium 0)"], [Vector2(2, 2), 0.0, " at height 2 (Cesium 0)"]]:
		_check(absf(WorldLoader._dist(zero, [c[0]]) - float(c[1])) < 1e-6, S, "point %s%s to the zero-area region at (2, 2): %s, not %s" % [c[0], c[2], WorldLoader._dist(zero, [c[0]]), c[1]])
	var f := EarthFrame.at_lattice(CELL.x * EarthFrame.CELL_STEPS, CELL.y * EarthFrame.CELL_STEPS)
	for level in 5:
		var side := int(EarthFrame.SIDE_CELLS[level] * 4)
		var tr := f.rect_of(level, CELL.x * 4 / side, CELL.y * 4 / side)
		var mx := (float(tr[0]) + float(tr[2])) * 0.5
		# A Vector2 holds 32 bits: a point on the side is held up to half its
		# last bit off it (level 0's south side on the ellipsoid frame, 1.6e-6
		# m outside, measured 2026-12-05), so it is that far away at most.
		for z: float in [float(tr[1]), float(tr[3])]:
			var p := Vector2(mx, z)
			var d := WorldLoader._dist(tr, [p])
			_check(d <= absf(float(p.y) - z), S, "level %d: a point on its side at z %.4f is %s m away, more than its own 32-bit rounding (%s m)" % [level, z, d, absf(float(p.y) - z)])
	var l := EarthLoader.new()
	l.level_error = [0.1, 0.2, 0.4, 0.8, 1.6]
	for c: Array in [[1800.0, false, false], [1799.999, false, true], [2000.0, true, true], [2024.999, true, true], [2025.0, true, false]]:
		var t := {"error": 1.6, "dist": c[0], "refining": c[1]}
		_check(l._refines(t) == c[2], S, "a level-4 tile %s m away%s: refines %s, not %s" % [c[0], " (refining)" if c[1] else "", l._refines(t), c[2]])
	l.free()
	run.done(S)


## The loader on world `name` of tileset-worlds.mjs (or the world in `dir`
## when given), reads of paths holding any of `held` held, exactly at (lat,
## lon) `at` when given: started.
func _loader(name: String, held: Array, at := Vector2(NAN, NAN), dir := "") -> EarthLoader:
	var l := EarthLoader.new()
	if not is_nan(at.x):
		l.exact_start = true
		l.start_lat = at.x
		l.start_lon = at.y
	root.add_child(l)
	var files := HeldFiles.new("", false)
	files.patterns = held
	files.set_meta("world_kind", "real")
	files.set_meta("world_file", (dir if dir != "" else worlds.path_join(name)).path_join("tileset.json"))
	await l.start(files)
	return l


## The levels of the tiles shown over place point `p` (frame metres).
static func _shown_over(l: EarthLoader, p: Vector2) -> Array:
	var out := []
	for key: String in l.tiles:
		var t: Dictionary = l.tiles[key]
		if t.get("shown", false) and WorldLoader._inside(t.rect, p.x, p.y):
			out.append(int(t.level))
	out.sort()
	return out


## Until the loader has nothing wanted unbuilt (or stopped), then a little
## longer and again (what the settled state asks for next): whether it did.
func _settle(l: EarthLoader, limit_s: float) -> bool:
	var a: Dictionary = await Until.done(self, func() -> bool: return l._stopped or l._settled(), limit_s)
	await Until.done(self, func() -> bool: return false, 0.6)
	var b: Dictionary = await Until.done(self, func() -> bool: return l._stopped or l._settled(), limit_s)
	return a.done and b.done


## TestTilesetSelectionAlgorithm.cpp:208 (a view coarse enough: only the
## root drawn, its children never requested), Cesium3DTilesetSpec.js:1312
## (the root suffices: it alone drawn), :1324 (closer: the four children
## drawn, the root not) and TestTilesetViewGroup.cpp:52 (a closer view
## selects deeper levels). Ours: started 2300 m west of the cell, outside
## every ring: the level-4 tile alone shown, nothing below it with a state,
## no level-0 tile requested. Then the focus moved east toward point P (20 m
## inside the cell's west side): from D m west of the side, P is drawn at
## level 3 (D 1500), 2 (800), 1 (300), 0 (100) and 0 at P itself, one tile
## over it each time (rings 1800, 900, 450, 225 m). One level shown at a
## time: each tile refines REPLACE, as its root does
## (Implicit3DTileContentSpec.js:713: refine passed down the tree).
func _coarse_and_near() -> void:
	const S := "selection.coarse-and-near"
	var f := EarthFrame.at_lattice(CELL.x * EarthFrame.CELL_STEPS, CELL.y * EarthFrame.CELL_STEPS)
	var r0 := f.rect_of(2, CELL.x, CELL.y)
	var ll := f.lat_lon(float(r0[0]) - 2300.0, (float(r0[1]) + float(r0[3])) * 0.5)
	var l: EarthLoader = await _loader("one", [], Vector2(ll[0], ll[1]))
	l.rebase_m = 50000.0
	if l._stopped or l.frame == null:
		_check(false, S, "the loader stopped at the start: %s" % [l.failures])
		l.queue_free()
		run.done(S)
		return
	var r := l.frame.rect_of(2, CELL.x, CELL.y)
	var p := Vector2(float(r[0]) + 20.0, (float(r[1]) + float(r[3])) * 0.5 + 13.0)
	var ok := await _settle(l, 120.0)
	_check(ok and not l._stopped, S, "not settled from 2300 m west (stopped %s, failures %s)" % [l._stopped, l.failures])
	var below := []
	for key: String in l.tiles:
		if int(l.tiles[key].level) < 4 and l.tiles[key].state != "":
			below.append("%s %s" % [key, l.tiles[key].state])
	_check(_shown_over(l, p) == [4] and below.is_empty() and int(l.stats.l0_requested) == 0, S,
		"from 2300 m west (focus %.1f m from the cell): levels %s shown over P, not [4]; tiles below level 4 with a state %s; level-0 tiles requested %d" % [WorldLoader._dist(r, [l.focus]), _shown_over(l, p), below.slice(0, 4), l.stats.l0_requested])
	for c: Array in [[1500.0, 3], [800.0, 2], [300.0, 1], [100.0, 0], [-20.0, 0]]:
		l.focus = Vector2(float(r[0]) - float(c[0]), p.y)
		ok = await _settle(l, 120.0)
		var shown := _shown_over(l, p)
		_check(ok and not l._stopped and shown == [c[1]], S, "focus %s m west of the cell's side: levels %s shown over P, not [%d] (settled %s, stopped %s, failures %s)" % [c[0], shown, c[1], ok, l._stopped, l.failures.slice(0, 2)])
	l.queue_free()
	await process_frame
	run.done(S)


## Cesium3DTilesetSpec.js:1335 (children wanted but loading: the root still
## drawn), :1379, :1404 (a root drawn until its content-bearing descendants
## below empty tiles load, then they), TestTilesetSelectionAlgorithm.cpp:507
## (children loading: the root alone drawn; children done: they instead,
## asked over one point, so that all four are drawn is left out)
## and :1726 (the nearest loaded ancestor stays drawn while a grandchild
## loads, through a tile without content). Ours: the level-1 and level-0 files held at the
## start: the level-2 tile alone shown over the start for 40 frames and half
## a second at least; released, level 0 alone there once settled. In
## Cesium's cases the tiles between are empty (or refined unconditionally);
## ours has no empty tile below the first drawn level (the contract refuses
## one), so the level-1 tiles between are held, not empty.
func _parent_until_ready() -> void:
	const S := "selection.parent-until-children-ready"
	var l: EarthLoader = await _loader("one", ["/t/17/", "/t/18/"])
	var files := l.files as HeldFiles
	if l._stopped or l.frame == null:
		_check(false, S, "the loader stopped at the start: %s" % [l.failures])
		l.queue_free()
		run.done(S)
		return
	# A point near the start, not on a tile's side (the start is the cell's middle, a corner of four level-0 tiles).
	var start := l.frame.to_frame(float(l.start_info.lat), float(l.start_info.lon)) + Vector2(13.0, 7.0)
	var w: Dictionary = await Until.done(self, func() -> bool: return _shown_over(l, start) == [2] and files.held.size() >= 4, 120.0)
	_check(w.done, S, "the level-2 tile not shown over the start with its level-1 files held (shown %s, held %d)" % [_shown_over(l, start), files.held.size()])
	var wrong := []
	var frames := 0
	var t0 := Time.get_ticks_msec()
	while frames < 40 or Time.get_ticks_msec() - t0 < 500:
		await process_frame
		frames += 1
		var shown := _shown_over(l, start)
		if shown != [2] and wrong.size() < 3:
			wrong.append("frame %d: %s" % [frames, shown])
	_check(wrong.is_empty(), S, "while the level-1 files were held: %s shown over the start, not [2]" % [wrong])
	files.release()
	var ok := await _settle(l, 240.0)
	_check(ok and not l._stopped and l.failures.is_empty() and _shown_over(l, start) == [0], S, "released: levels %s shown over the start, not [0] (settled %s, failures %s)" % [_shown_over(l, start), ok, l.failures.slice(0, 2)])
	l.queue_free()
	await process_frame
	run.done(S)


## Cesium3DTilesetSpec.js:1464: a REPLACE root with content over four
## children, the fourth's content removed (an empty leaf), every tile
## wanted: the root refines and the three children with content are drawn.
## Ours: the writer's world one copied, its level-0 tile 18/320003/160003
## made available without content (a sea tile: its content bit cleared in
## its level-14 subtree, that bitstream's availableCount one less, its file
## removed), started at the cell's middle (a corner of that tile's level-1
## parent, 17/160001/80001, so level 0 is wanted there): the place loads,
## nothing failed or logged; the parent is not shown, each of its three
## other level-0 tiles is shown alone over its middle, and nothing over the
## sea tile's. Known red (PHP-269): TreeSource refuses the sea tile (the
## contract's "until the game draws the sea there"); once the game draws
## the sea there, "nothing over it" wants a second look.
func _empty_leaf_refines() -> void:
	const S := "selection.empty-leaf-refines"
	var sea := Vector3i(18, CELL.x * 4 + 3, CELL.y * 4 + 3)
	var dir := scratch.path_join("world-sea-leaf")
	_copy_dir(worlds.path_join("one"), dir)
	var made := _without_content(dir, sea)
	if made != "":
		_check(false, S, "the sea tile not made: %s" % made)
		run.done(S)
		return
	run.expect_errors(true)
	var l: EarthLoader = await _loader("", [], Vector2(NAN, NAN), dir)
	var ok := await _settle(l, 240.0)
	var caught := run.expect_errors(false)
	if l._stopped or l.frame == null:
		_check(false, S, "the place stopped: %s" % [str(l.failures[0]).replace(dir, "<world>") if not l.failures.is_empty() else "no reason given"])
	else:
		_check(ok and l.failures.is_empty() and caught.is_empty(), S, "not settled cleanly (settled %s, failures %s, errors logged %s)" % [ok, l.failures.slice(0, 2), Array(caught).slice(0, 2)])
		for c: Array in [[sea.y - 1, sea.z - 1, [0]], [sea.y, sea.z - 1, [0]], [sea.y - 1, sea.z, [0]], [sea.y, sea.z, []]]:
			var r := l.frame.rect_of(0, c[0], c[1])
			var mid := Vector2((float(r[0]) + float(r[2])) * 0.5, (float(r[1]) + float(r[3])) * 0.5)
			_check(_shown_over(l, mid) == c[2], S, "levels %s shown over the middle of 18/%d/%d, not %s" % [_shown_over(l, mid), c[0], c[1], c[2]])
	l.queue_free()
	await process_frame
	run.done(S)


## East-root tile `t` (grid level, x, y; level 14 to 20) of the world in
## `dir` made available without content: its content bit cleared in its
## subtree (the level-14 one) and that bitstream's availableCount one less,
## its file removed. "" or what stopped it.
static func _without_content(dir: String, t: Vector3i) -> String:
	var ix := t.y - (1 << t.x)
	var d := t.x - 14
	var sx := ix >> d
	var sy := t.z >> d
	var path := dir.path_join("e/s/14/%d/%d.subtree" % [sx, sy])
	var bytes := FileAccess.get_file_as_bytes(path)
	if bytes.size() < 24:
		return "no subtree %s" % path.replace(dir, "<world>")
	var n := bytes.decode_u64(8)
	var json: Variant = JSON.parse_string(bytes.slice(24, 24 + n).get_string_from_utf8())
	if not json is Dictionary or not (json.get("contentAvailability", [{}])[0] as Dictionary).has("bitstream"):
		return "%s: no content bitstream" % path.replace(dir, "<world>")
	var body := bytes.slice(24 + n, 24 + n + bytes.decode_u64(16))
	var ca: Dictionary = json.contentAvailability[0]
	var view: Dictionary = json.bufferViews[int(ca.bitstream)]
	var bit := Tiles3DSubtree.tile_index(d, ix - (sx << d), t.z - (sy << d))
	var at := int(view.get("byteOffset", 0.0)) + (bit >> 3)
	if (body[at] >> (bit & 7)) & 1 == 0:
		return "%s: tile %d/%d/%d has no content to clear" % [path.replace(dir, "<world>"), t.x, t.y, t.z]
	body[at] &= ~(1 << (bit & 7))
	ca.availableCount = int(ca.availableCount) - 1
	_write(path, Fixture.subtree_join(JSON.stringify(json).to_utf8_buffer(), body))
	DirAccess.remove_absolute(dir.path_join("e/t/%d/%d/%d.glb" % [t.x, ix, t.z]))
	return ""


## Cesium3DTilesetSpec.js:524 and :2343: a tile request that fails (404)
## marks the tile's content failed and reports the failure ("404"; the
## tileFailed event). Ours: a level-3
## tile's file missing: the failure listed, naming the tile, and logged as
## an error; the place goes on (only level 0 stops it). Left out:
## what is drawn there: Cesium draws a failed tile as a hole
## (TestTilesetSelectionAlgorithm.cpp:260, :347), ours keeps its parent
## (selection.failed-child-hole).
func _failed_far_tile() -> void:
	const S := "selection.failed-far-tile"
	run.expect_errors(true)
	var l: EarthLoader = await _loader("missing-t3", [])
	var ok := await _settle(l, 240.0)
	var caught := run.expect_errors(false)
	var id := EarthFrame.tile_id(3, MISSING_T3.y, MISSING_T3.z)
	_check(ok and not l._stopped, S, "the place stopped or did not settle: %s" % [l.failures.slice(0, 2)])
	_check(l.failures.size() == 1 and l.failures[0].contains(id), S, "failures %s, not one naming %s" % [l.failures, id])
	_check(Array(caught).any(func(e: String) -> bool: return e.contains(id) and e.contains("tile failed")), S, "no error logged naming %s: %s" % [id, caught])
	l.queue_free()
	await process_frame
	run.done(S)


## TestTilesetJsonLoader.cpp:614: missing content is a failed tile, the log
## naming the file. Ours: a level-0 tile's file missing stops the place,
## "the place did not load: a level-0 tile failed", naming the tile, and the
## error logged names it. Left out: Cesium goes on without that tile; ours
## stops the place, as docs/TILES3D_LOADER.md fixes for a level-0 tile that
## will not come (no ground or collision under it).
func _failed_level_0() -> void:
	const S := "selection.failed-level-0"
	run.expect_errors(true)
	var l: EarthLoader = await _loader("missing-t0", [])
	await Until.done(self, func() -> bool: return l._stopped, 240.0)
	var caught := run.expect_errors(false)
	var id := EarthFrame.tile_id(0, MISSING_T0.y, MISSING_T0.z)
	var first := l.failures[0] if not l.failures.is_empty() else ""
	_check(l._stopped and first.contains("the place did not load") and first.contains("level-0 tile failed") and first.contains(id), S, "stopped %s, first failure \"%s\": not the place stopped naming %s" % [l._stopped, first, id])
	_check(Array(caught).any(func(e: String) -> bool: return e.contains(id)), S, "no error logged naming %s: %s" % [id, caught])
	l.queue_free()
	await process_frame
	run.done(S)


# --- Refusals: valid forms our writer never writes, refused by name -----------
# (the owner's ruling, PHP-241: docs/TILES3D_FORMAT.md, Refused input).

## TestTilesetJsonLoader.cpp:234 (NoGeometricErrorTileset: a root of
## geometricError 70 over children without one; read, each child half its
## parent's) and Cesium3DTileSpec.js:215 (a tile without geometricError
## read, with a deprecation warning, its parent's taken). A deliberate difference (the owner's ruling: a valid form our
## writer never writes is refused by name): both implicit roots without
## geometricError refused, naming geometricError. Cesium reads them.
func _geometric_error_from_parent() -> void:
	const S := "tileset.geometric-error-from-parent"
	var edit := func(d: Dictionary) -> void:
		for r: Dictionary in d.root.children:
			r.erase("geometricError")
	_refuses(S, "both roots without geometricError", edit, "geometricError")
	run.done(S)


## TestTileTransform.cpp:12 (a transform of the 16 numbers 1 to 16 read
## column-major; 15 numbers no transform; 17 the first 16),
## TestTilesetJsonLoader.cpp:328 (an implicit root with the transform the
## diagonal 2, read and given to its tiles), Cesium3DTileSpec.js:408, :864
## (a tile's transform moves its bounding sphere, scales its geometric
## error), Cesium3DTilesetSpec.js:3765 (a tile's transform propagated down
## the tree) and Implicit3DTileContentSpec.js:802 (an implicit root's
## transform given to its tiles). A deliberate difference (the
## owner's ruling): each refused, naming transform. Cesium reads them. (15
## and 17 numbers are not valid 3D Tiles: Cesium's reader takes them all
## the same, so ours refuses them too.) Known red (PHP-275): TreeSource
## ignores a transform (it should refuse "root <name>: a transform (the
## contract has none)").
func _transform() -> void:
	const S := "tileset.transform"
	var wrong := PackedStringArray()
	var diagonal := [2.0, 0.0, 0.0, 0.0, 0.0, 2.0, 0.0, 0.0, 0.0, 0.0, 2.0, 0.0, 0.0, 0.0, 0.0, 1.0]
	for c: Array in [["the east root, the diagonal 2", 1, diagonal], ["the explicit root, 1 to 16", -1, range(1, 17)], ["the explicit root, 15 numbers", -1, range(1, 16)], ["the explicit root, 17 numbers", -1, range(1, 18)]]:
		var edit := func(d: Dictionary) -> void:
			var t: Dictionary = d.root if int(c[1]) < 0 else d.root.children[int(c[1])]
			t.transform = (c[2] as Array).duplicate()
		var problem := _tree(edit)
		if not problem.contains("transform"):
			wrong.append("%s: %s" % [c[0], "accepted" if problem == "" else "refused \"%s\"" % problem])
	_check(wrong.is_empty(), S, "%s; not refused naming transform" % "; ".join(wrong))
	run.done(S)


## ImplicitTilesetSpec.js:136 (an implicit root without content: read, no
## content templates) and Cesium3DTileSpec.js:201 (a content uri "": read
## as an empty tile, with a deprecation warning). A deliberate difference
## (the contract gives each implicit root its content template:
## docs/TILES3D_FORMAT.md, tileset.json and Refused input): an implicit
## root without content, with content of no uri, or a uri "" is refused,
## naming the content or the uri template. Cesium reads them.
func _root_content() -> void:
	const S := "tileset.root-content-refused"
	for k in 2:
		_refuses(S, "root %d without content" % k, func(d: Dictionary) -> void: d.root.children[k].erase("content"), "content")
		_refuses(S, "root %d content {}" % k, func(d: Dictionary) -> void: d.root.children[k].content = {}, "content")
		_refuses(S, "root %d content uri \"\"" % k, func(d: Dictionary) -> void: d.root.children[k].content.uri = "", "uri template")
	run.done(S)


## ImplicitTilesetSpec.js:322 (an implicit root's `contents` array: each
## content's uri template gathered) and :402 (the same in the legacy
## 3DTILES_multiple_contents extension). A deliberate difference (the
## contract gives each implicit root one content: docs/TILES3D_FORMAT.md,
## Refused input): an implicit root whose contents are a `contents` array,
## or the legacy extension's, of two or of one (Implicit3DTileContentSpec.js
## :1181, a single content transcoded as a regular tile), is refused,
## naming the `contents` or the extension (not a missing `content`, which
## tileset.root-content-refused asks). Cesium reads them. Left out: a root
## with both `content` and `contents` (not valid 3D Tiles). Known red
## (PHP-275): TreeSource refuses each as having no content ("no content or
## subtrees uri template"), naming neither.
func _multiple_contents() -> void:
	const S := "tileset.multiple-contents-refused"
	for k in 2:
		var arr := func(d: Dictionary) -> void:
			var r: Dictionary = d.root.children[k]
			r.contents = [r.content, {"uri": "w/t2/{level}/{x}/{y}.glb"}]
			r.erase("content")
		_refuses(S, "root %d with a contents array" % k, arr, "contents")
		var legacy := func(d: Dictionary) -> void:
			var r: Dictionary = d.root.children[k]
			r.extensions = {"3DTILES_multiple_contents": {"contents": [r.content, {"uri": "w/t2/{level}/{x}/{y}.glb"}]}}
			r.erase("content")
		_refuses(S, "root %d with 3DTILES_multiple_contents" % k, legacy, "3DTILES_multiple_contents")
		var single := func(d: Dictionary) -> void:
			var r: Dictionary = d.root.children[k]
			r.extensions = {"3DTILES_multiple_contents": {"contents": [r.content]}}
			r.erase("content")
		_refuses(S, "root %d with 3DTILES_multiple_contents of one" % k, single, "3DTILES_multiple_contents")
	run.done(S)


## Implicit3DTileContentSpec.js:930, TestImplicitOctreeLoader.cpp:59, :258
## and TestTilesetJsonLoader.cpp:351 (an OCTREE implicit root subdivided
## into eight), and Cesium3DTilesetSpec.js:5453 (the tileset's root itself
## implicit, an octree: its subtree "subtrees/0/0/0/0.subtree"). A
## deliberate difference (the contract's implicit roots are QUADTREE, the
## two children of a root with no content: docs/TILES3D_FORMAT.md,
## tileset.json and Refused input): an implicit root of OCTREE is refused,
## naming implicitTiling; a tileset whose root is itself implicit, naming
## the root. Cesium reads them. Left out: the octree's children and
## volumes (ours reads none); :351's transform (tileset.transform).
func _octree() -> void:
	const S := "tileset.octree-refused"
	for k in 2:
		_refuses(S, "root %d OCTREE" % k, func(d: Dictionary) -> void: d.root.children[k].implicitTiling.subdivisionScheme = "OCTREE", "implicitTiling")
	var top := func(d: Dictionary) -> void:
		var it: Dictionary = (d.root.children[0].implicitTiling as Dictionary).duplicate(true)
		it.subdivisionScheme = "OCTREE"
		d.root.implicitTiling = it
		d.root.content = (d.root.children[0].content as Dictionary).duplicate(true)
		d.root.erase("children")
	_refuses(S, "the tileset's root itself an implicit OCTREE", top, "the root is not the contract's")
	run.done(S)


## ImplicitTilesetSpec.js:72 (an implicit root of subtreeLevels 3 and
## availableLevels 5, read) and Cesium3DTilesetSpec.js:5429 (an implicit
## root of subtreeLevels 2, drawn). A deliberate difference (the contract's
## implicit roots have subtreeLevels 7 and availableLevels 19:
## docs/TILES3D_FORMAT.md, Refused input): an implicit root of Cesium's 3
## and 5, of subtreeLevels 2, 6 or 8, or of availableLevels 18 or 20 is
## refused, naming implicitTiling. Cesium reads any. The numbers are given
## as JSON gives them (floats), so each case differs from the contract in
## its levels alone. Left out: :72's region, geometricError 500 and
## templates resolved against the tileset's URL (tileset.implicit-roots-read
## and uri.templates ask ours); the refine ADD of :72 and :5429
## (tileset.refine-refused); :5429's counts of tiles visited and drawn.
func _implicit_levels() -> void:
	const S := "tileset.implicit-levels-refused"
	for k in 2:
		for c: Array in [[3.0, 5.0], [2.0, 19.0], [6.0, 19.0], [8.0, 19.0], [7.0, 18.0], [7.0, 20.0]]:
			var edit := func(d: Dictionary) -> void:
				d.root.children[k].implicitTiling.subtreeLevels = c[0]
				d.root.children[k].implicitTiling.availableLevels = c[1]
			_refuses(S, "root %d subtreeLevels %d, availableLevels %d" % [k, int(c[0]), int(c[1])], edit, "implicitTiling")
	run.done(S)


## TestSubtreeFileReader.cpp:40 (a JSON subtree read: tiles constant 1,
## child subtrees 0) and :423 (a JSON subtree's external buffers fetched),
## TestSubtreeAvailability.cpp:442, :478 (JSON subtrees, bitstreams in an
## external buffer, and constants mixed with them) and :582 (a glTF
## subtree, 3DTILES_subtree, read); ImplicitSubtreeSpec.js:390 (JSON and
## external buffers), Implicit3DTileContentSpec.js:184 (a JSON subtree),
## :677 (a glTF JSON subtree) and :697 (a GLB subtree), and
## Cesium3DTilesetSpec.js:5441 (a tileset drawn with a JSON subtree). A
## deliberate difference (the contract's subtrees are binary "subt" files:
## docs/TILES3D_FORMAT.md, Subtrees and Refused input): TreeSource given,
## for a root's first subtree, the JSON of Cesium's constants, that JSON
## with two external buffers, a glTF JSON with 3DTILES_implicit_tiling's
## subtree, or a GLB (its 12-byte header and an empty JSON chunk, 24 bytes,
## as long as a subtree's header) refuses it ("not a subtree file"). Cesium
## reads them. Left out: the subtrees' availability and what Cesium draws
## (ours refuses each by its header).
func _subtree_forms() -> void:
	const S := "tileset.subtree-forms-refused"
	var json := JSON.stringify({"tileAvailability": {"constant": 1}, "contentAvailability": [{"constant": 1}], "childSubtreeAvailability": {"constant": 0}}).to_utf8_buffer()
	var external := JSON.stringify({"tileAvailability": {"constant": 1}, "contentAvailability": [{"constant": 1}], "childSubtreeAvailability": {"constant": 0},
		"buffers": [{"uri": "made-up-a.bin", "byteLength": 8.0}, {"uri": "made-up-b.bin", "byteLength": 4.0}]}).to_utf8_buffer()
	var gltf_json := JSON.stringify({"asset": {"version": "2.0"}, "extensionsUsed": ["3DTILES_implicit_tiling"],
		"extensions": {"3DTILES_implicit_tiling": {"tileAvailability": {"constant": 1}, "childSubtreeAvailability": {"constant": 0}}}}).to_utf8_buffer()
	var glb := PackedByteArray([0x67, 0x6C, 0x54, 0x46, 2, 0, 0, 0, 24, 0, 0, 0, 4, 0, 0, 0, 0x4A, 0x53, 0x4F, 0x4E, 0x7B, 0x7D, 0x20, 0x20])
	for c: Array in [["a JSON subtree", json], ["a JSON subtree with external buffers", external], ["a glTF JSON subtree", gltf_json], ["a GLB", glb]]:
		var got := _tree_of(_tileset_data())
		var src: Fixture.Audit = got[0]
		var files: Array = src.more_files()
		if got[1] != "" or files.is_empty():
			_check(false, S, "set-up: the tileset refused (%s) or no subtree asked" % got[1])
			continue
		var problem := src.add_file(files[0], c[1])
		# Every refusal of add_file names the file's path; the refusal asked is of its header.
		_check(problem.contains("not a subtree file"), S, "%s as %s: %s, not a refusal naming the subtree file's header" % [c[0], files[0], "accepted" if problem == "" else "refused \"%s\"" % problem])
	run.done(S)

## TestUri.cpp:206 (placeholders given are filled, wherever they are;
## percent-encoded characters kept; an unterminated "{a" kept, "{}" filled
## with nothing, a stray "a}" kept). A deliberate difference (the owner's
## ruling): a content template with a placeholder other than {level}, {x}
## and {y}, a stray brace or a percent sign is refused, naming the uri
## template. Cesium fills or keeps them. Known red (PHP-275): TreeSource
## reads them (it should refuse "uri template <t>: a placeholder other than
## {level}, {x} and {y}, or a stray brace").
func _template_unknown() -> void:
	const S := "uri.template-unknown"
	var wrong := PackedStringArray()
	for t: String in ["w/t/{level}/{x}/{y}/{a}.glb", "w/t/%7B{level}%7D/{x}/{y}.glb", "w/t/{level}/{x}/{y}{a.glb", "w/t/{level}/{x}/{y}/{}.glb", "w/t/{level}/{x}/{y}a}.glb"]:
		var problem := _tree(func(d: Dictionary) -> void: d.root.children[0].content.uri = t)
		if not problem.contains("uri template"):
			wrong.append("%s: %s" % [t, "accepted" if problem == "" else "refused \"%s\"" % problem])
	_check(wrong.is_empty(), S, "%s; not refused naming the uri template" % "; ".join(wrong))
	run.done(S)


## TestUri.cpp:108 (a rooted path resolved against its base's host: base
## https://www.example.com/ and /page/test give
## https://www.example.com/page/test; a protocol-relative base likewise; a
## path of non-ASCII letters percent-encoded). A deliberate difference (the
## owner's ruling): a content template that is a URL, protocol-relative or
## rooted (non-ASCII too) is refused, naming the uri template. Cesium
## resolves them.
func _resolve_absolute() -> void:
	const S := "uri.resolve-absolute"
	for t: String in ["https://www.example.com/page/test/{level}/{x}/{y}.glb", "//www.example.com/page/test/{level}/{x}/{y}.glb", "/page/test/{level}/{x}/{y}.glb", "/pâge/{level}/{x}/{y}.glb"]:
		_refuses(S, "the west root's content %s" % t, func(d: Dictionary) -> void: d.root.children[0].content.uri = t, "uri template")
	run.done(S)


## A GLB's chunks: {json (parsed), bin}.
static func _glb_parts(bytes: PackedByteArray) -> Dictionary:
	var at := 20 + bytes.decode_u32(12)
	return {"json": JSON.parse_string(bytes.slice(20, at).get_string_from_utf8()), "bin": bytes.slice(at + 8, at + 8 + bytes.decode_u32(at))}


## A GLB of chunks {json, bin}: the JSON padded with spaces, the BIN chunk
## with zeros, to whole words.
static func _glb_join(g: Dictionary) -> PackedByteArray:
	var text := JSON.stringify(g.json, "", true, true).to_utf8_buffer()
	while text.size() % 4 != 0:
		text.append(0x20)
	var bin: PackedByteArray = (g.bin as PackedByteArray).duplicate()
	while bin.size() % 4 != 0:
		bin.append(0)
	var out := PackedByteArray()
	out.resize(20)
	out.encode_u32(0, Tiles3DGlb.GLB_MAGIC)
	out.encode_u32(4, 2)
	out.encode_u32(12, text.size())
	out.encode_u32(16, Tiles3DGlb.CHUNK_JSON)
	out.append_array(text)
	var head := PackedByteArray()
	head.resize(8)
	head.encode_u32(0, bin.size())
	head.encode_u32(4, Tiles3DGlb.CHUNK_BIN)
	out.append_array(head)
	out.append_array(bin)
	out.encode_u32(8, out.size())
	return out


## TestGltfReader.cpp:315 (an EXT_meshopt_compression view whose count times
## byteStride overflows, count 0 or -1, byteStride 0 or -4, or byteOffset
## and byteLength int64 max: the model kept, with warnings, the view not
## decoded). A deliberate difference (the owner's ruling): the game's reader
## refuses each, naming the view's meshopt data. Cesium keeps the model.
## Ours: the writer's level-0 tile (world one) with its first ATTRIBUTES
## view so changed.
func _meshopt_malformed() -> void:
	const S := "glb.meshopt-malformed-kept"
	var base := _glb_parts(_t0_bytes())
	var i := -1
	for k in (base.json.bufferViews as Array).size():
		var ext: Variant = base.json.bufferViews[k].get("extensions", {}).get("EXT_meshopt_compression")
		if ext is Dictionary and Tiles3DGlb._eq(ext.get("mode"), "ATTRIBUTES"):
			i = k
			break
	var plain_error := Tiles3DGlb.parse(_glb_join(base)).error
	if i < 0 or plain_error != "":
		_check(false, S, "the writer's tile, joined again: no ATTRIBUTES view (%d), or refused: %s" % [i, plain_error])
		run.done(S)
		return
	const BIG := 9223372036854775807
	for c: Array in [["count 2^62 + 4", {"count": (1 << 62) + 4}], ["count int64 max / 4 + 1", {"count": BIG / 4 + 1}], ["count 0", {"count": 0}], ["count -1", {"count": -1}],
			["byteStride 0", {"byteStride": 0}], ["byteStride -4", {"byteStride": -4}], ["byteOffset and byteLength int64 max", {"byteStride": -4, "count": 8, "byteOffset": BIG, "byteLength": BIG}]]:
		var g := _glb_parts(_t0_bytes())
		(g.json.bufferViews[i].extensions.EXT_meshopt_compression as Dictionary).merge(c[1], true)
		var e := Tiles3DGlb.parse(_glb_join(g)).error
		_check(e.contains("buffer view %d: meshopt" % i), S, "%s: %s, not refused naming the view's meshopt data" % [c[0], "read" if e == "" else "refused \"%s\"" % e])
	run.done(S)


## Case k of glb.quantization-malformed-kept on the writer's tile T0's JSON `j`:
## its POSITION is accessor 0 over view 0 (13 positions, stride 8). Count 14
## is set on every attribute of the primitive (they agree), so that
## POSITION's view is too short for it.
static func _quantization_edit(j: Dictionary, k: int) -> void:
	const BIG := 9223372036854775807
	var a: Dictionary = j.accessors[0]
	var v: Dictionary = j.bufferViews[0]
	match k:
		0: a.count = (1 << 62) + 2
		1: a.count = BIG / 4 + 1
		2: a.count = 0
		3: a.count = -1
		4:
			var attrs: Dictionary = j.meshes[0].primitives[0].attributes
			for key: String in attrs:
				j.accessors[int(attrs[key])].count = 14
		5: a.byteOffset = -8
		6: v.byteOffset = -8
		7:
			a.byteOffset = BIG
			v.byteOffset = BIG
		8: v.byteStride = 2


## TestGltfReader.cpp:439 (a KHR_mesh_quantization POSITION accessor whose
## count times stride overflows, count 0, -1 or past its buffer, an accessor
## or view byteOffset of -8, both offsets int64 max, or a byteStride smaller
## than one element: the model kept). A deliberate difference (the owner's
## ruling): the game's reader refuses each, naming the accessor, its count
## or its view. Cesium keeps the model. Ours: the writer's tile T0's POSITION
## (accessor 0, view 0) so changed. Which rule refuses each: counts past
## 2^32 or below 0 the attribute's count (not a whole number up to 2^32);
## count 0 the primitive's counts agreeing (its NORMAL, after POSITION, has
## 13); count 14, on every attribute, POSITION's view too short; the offsets and the stride the accessor's or the view's.
func _quantization_malformed() -> void:
	const S := "glb.quantization-malformed-kept"
	for k in 9:
		var c: Array = [["count 2^62 + 2", "attribute POSITION"], ["count int64 max / 4 + 1", "attribute POSITION"], ["count 0", "the primitive's others 0"],
			["count -1", "attribute POSITION"], ["count 14 on every attribute, past POSITION's view", "POSITION accessor 0"], ["the accessor's byteOffset -8", "POSITION accessor 0"],
			["the view's byteOffset -8", "buffer view 0"], ["both offsets int64 max", "buffer view 0"], ["byteStride 2", "buffer view 0"]][k]
		var e := Tiles3DGlb.parse(_t0(func(j: Dictionary) -> void: _quantization_edit(j, k))).error
		_check(e.contains(c[1]), S, "%s: %s, not refused naming %s" % [c[0], "read" if e == "" else "refused \"%s\"" % e, c[1]])
	run.done(S)


## TestGltfReader.cpp:536 (TriangleWithPaddingInGlbBin.glb: a BIN chunk more
## than 3 bytes longer than buffer 0, read with a warning). A deliberate
## difference (the owner's ruling): the game's reader refuses the plain
## tile with its BIN chunk 4 bytes longer than buffer 0, naming buffer 0.
## Cesium reads it.
func _bin_padding() -> void:
	const S := "glb.bin-padding-read"
	var g := _glb_parts(_t0())
	var base := Tiles3DGlb.parse(_glb_join(g)).error
	var bin: PackedByteArray = g.bin
	bin.append_array(PackedByteArray([0, 0, 0, 0]))
	g.bin = bin
	var e := Tiles3DGlb.parse(_glb_join(g)).error
	_check(base == "" and e.contains("buffer 0 has"), S, "the writer's tile T0 joined again: %s; with 4 bytes more in its BIN chunk: %s, not refused naming buffer 0" % ["read" if base == "" else "refused \"%s\"" % base, "read" if e == "" else "refused \"%s\"" % e])
	run.done(S)


# --- Worlds edited from the writer's, and our chosen behaviour -------------------

## Writes text or bytes to `path` (its directory made).
static func _write(path: String, data: Variant) -> void:
	DirAccess.make_dir_recursive_absolute(path.get_base_dir())
	var f := FileAccess.open(path, FileAccess.WRITE)
	if data is PackedByteArray:
		f.store_buffer(data)
	else:
		f.store_string(str(data))
	f.close()


## A point near `l`'s start (13 m east, 7 m south: on no tile's side).
static func _near_start(l: EarthLoader) -> Vector2:
	return l.frame.to_frame(float(l.start_info.lat), float(l.start_info.lon)) + Vector2(13.0, 7.0)


## Copies the files under `from` into `to` (directories made).
static func _copy_dir(from: String, to: String) -> void:
	DirAccess.make_dir_recursive_absolute(to)
	for f: String in DirAccess.get_files_at(from):
		DirAccess.copy_absolute(from.path_join(f), to.path_join(f))
	for d: String in DirAccess.get_directories_at(from):
		_copy_dir(from.path_join(d), to.path_join(d))


## TestTilesetSelectionAlgorithm.cpp:260, :347 (ReplaceTileset: a REPLACE
## root over children whose content fails: they are drawn empty, a hole,
## and the root no longer drawn). A deliberate difference (game behaviour,
## chosen: docs/TILES3D_LOADER.md, a tile of another level that will not
## come): ours keeps the parent drawn there and draws a red box. Cesium
## draws a hole. The missing-t3 world (its level-3 tile's file gone),
## settled: the failure listed once, the level-4 parent alone shown over
## the failed tile's area near the start, one red box.
func _failed_child_hole() -> void:
	const S := "selection.failed-child-hole"
	run.expect_errors(true)
	var l: EarthLoader = await _loader("missing-t3", [])
	var ok := await _settle(l, 240.0)
	run.expect_errors(false)
	if not ok or l._stopped or l.frame == null:
		_check(false, S, "the place stopped or did not settle: %s" % [l.failures.slice(0, 2)])
	else:
		var p := _near_start(l)
		_check(l.failures.size() == 1, S, "failures %s, not one" % [l.failures])
		_check(_shown_over(l, p) == [4], S, "levels %s shown over the failed level-3 tile's area near the start, not [4] (its parent kept, not a hole)" % [_shown_over(l, p)])
		_check(l._failed_boxes.size() == 1, S, "%d red boxes, not one" % l._failed_boxes.size())
	l.queue_free()
	await process_frame
	run.done(S)
