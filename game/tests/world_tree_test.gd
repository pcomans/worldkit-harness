extends SceneTree
## The one world tree (docs/TILES3D_FORMAT.md, version 8) read by the game,
## without a loader: the frame on the halving grid (EarthFrame), subtree
## files (Tiles3DSubtree), the world tree (TreeSource) from made-up files,
## and tiles the build's writer wrote (tests/world-tree-tiles.mjs, into
## <scratch>/tiles first: meshopt-compressed, the one tile format) built
## (Tiles3DBuild, with the native meshopt decoder) and placed from their
## address. Made-up places only (tests/support/tree_fixture.gd writes the
## tilesets and subtrees, and the writer's tiles with their JSON changed).
##
##   node tests/world-tree-tiles.mjs <scratch>/tiles
##   Godot --headless --path game --script res://tests/world_tree_test.gd -- --scratch=<scratch>
##
## Sections: frame (lattice numbers, rectangles, cells, 180° line, band),
## subtree (bits, Morton order, refusals), source (reads a world, its
## tiles, children, cells, starts, both roots' file names; refuses another
## format version, a cell not built whole, a sea tile, a water level that
## is not a number; a world with no water level: no water; the source
## gives the fall guard no height, water or other: main.gd measures a fall
## from the tiles built under the player, WorldLoader.floor_under),
## build (a level-0 tile's 16-bit positions placed exactly where its
## address puts them, the same floats for a point on a side two tiles
## share, a record's mesh over a grown rectangle, normals by the inverse
## transpose, collision (ground from its collision mesh, not the drawn
## one), the tile's lowest point (Tiles3DBuild.low: its meshes' lowest
## quantization t_y), a building box with its own colour drawn in its vertex
## colours; refuses another address, a tile not
## meshopt-compressed, float positions, a mesh node without its
## quantization or with one that disagrees with the address, ground over a
## grown rectangle, a transform on another node, a mesh node not
## `<kind>_0`, a material whose factors are not the game's, no placement, a
## node reached twice (a cycle), a kind node without exactly one mesh node,
## ground colliding with its drawn mesh, a collision mesh with another
## POSITION or a material, its node off its mesh node's transform). The
## source section also reads a world across the 180° line and anchors it
## there.

const TestRun := preload("res://tests/support/test_run.gd")
const Fixture := preload("res://tests/support/tree_fixture.gd")
const SECTIONS := ["frame", "subtree", "source", "stream", "build"]
## Made-up cells (grid level 16 (x, y)): one in the west root, one in the east.
const WEST_CELL := Vector2i(1000, 40000)
const EAST_CELL := Vector2i(65543, 40000)

var failures := PackedStringArray()
var run: TestRun
var scratch := ""
## The loader whose frame the build section draws in (EarthLoader.steps_to, tiles_s).
var _l: EarthLoader
## The meshopt decoder (the native extension): every tile is compressed.
var _decoder: Callable


func _initialize() -> void:
	run = TestRun.start("world_tree_test", SECTIONS, self, func() -> PackedStringArray: return failures, 120.0) as TestRun
	run.main(_body)


func _fail(text: String) -> void:
	failures.append(text)


func _check(ok: bool, what: String) -> void:
	if not ok:
		_fail(what)


func _body() -> void:
	for arg in OS.get_cmdline_user_args():
		if arg.begins_with("--scratch="):
			scratch = arg.trim_prefix("--scratch=")
	_frame()
	_subtree()
	if scratch == "" or not DirAccess.dir_exists_absolute(scratch):
		_fail("--scratch=<an existing directory> is required (the made-up worlds are written there): %s" % scratch)
		return
	await _source()
	await _stream()
	await _build()


func _frame() -> void:
	_check(EarthFrame.LON_STEPS == 1 << 32 and EarthFrame.CELL_STEPS == 1 << 15 and EarthFrame.COLS == 1 << 17, "frame: the lattice is 2^32 base steps round, 2^15 a cell, 2^17 cells")
	var f := EarthFrame.at(10.0, 20.0)
	_check(f.error == "" and f.x0 == 2386092942 and f.y0 == 1193046471, "frame: at(10, 20) is lattice (%d, %d), not (2386092942, 1193046471)" % [f.x0, f.y0])
	_metres_table()
	var c := EarthFrame.cell_at(10.0, 20.0)
	_check(c == Vector2i(int((200.0) / EarthFrame.CELL_DEG), int(100.0 / EarthFrame.CELL_DEG)), "frame: cell_at(10, 20) %s" % c)
	for level in 5:
		var r := f.rect_of(level, 7, 9)
		var w := float(r[2]) - float(r[0])
		var h := float(r[3]) - float(r[1])
		var side: float = EarthFrame.SIDE_CELLS[level]
		_check(absf(w - side * f.k_x) < 1e-6 and absf(h - side * f.k_z) < 1e-6, "frame: level %d's rectangle %.3f x %.3f m, not %s cells" % [level, w, h, side])
	for cell: Vector2i in [c, c + Vector2i(1, 0), c + Vector2i(0, 1)]:
		var r := f.rect_of(2, cell.x, cell.y)
		var mid := f.cell_of((float(r[0]) + float(r[2])) * 0.5, (float(r[1]) + float(r[3])) * 0.5)
		_check(mid == cell, "frame: the middle of cell %s's rectangle is in cell %s" % [cell, mid])
	var east := EarthFrame.at(0.0, 179.999)
	var r0 := east.rect_of(2, 0, EarthFrame.cell_at(0.0, 0.0).y)
	_check(float(r0[0]) > 100.0 and float(r0[0]) < 120.0, "frame: cell column 0 seen from 179.999° E starts %.1f m east (across the 180° line), not about 111 m" % float(r0[0]))
	_check(EarthFrame.position_problem(84.0, 0.0) != "" and EarthFrame.position_problem(-84.0, 0.0) != "", "frame: 84° N and S are outside the band")
	_check(EarthFrame.position_problem(83.99, 0.0) == "" and EarthFrame.position_problem(-83.998, 0.0) == "", "frame: 83.99° N and 83.998° S are inside the band")
	_check(EarthFrame.tile_id(0, 5, 6) == "18/5/6" and EarthFrame.tile_id(4, 5, 6) == "14/5/6" and EarthFrame.cell_id(3, 4) == "16/3/4", "frame: tile ids are grid addresses")
	_check(EarthFrame.cell_of_id("16/3/4") == Vector2i(3, 4) and EarthFrame.cell_of_id("17/3/4") == Vector2i(-1, -1), "frame: cell ids read back, other levels refused")
	var back := f.lat_lon(f.to_frame(10.001, 20.002).x, f.to_frame(10.001, 20.002).y)
	_check(absf(back[0] - 10.001) < 1e-7 and absf(back[1] - 20.002) < 1e-7, "frame: lat/lon round trip %s" % back)
	run.done("frame")


## The frame's metres against the pipeline's pinned table
## (tests/fixtures/projection-cases.json: metres a degree east and north on
## WGS84 at made-up latitudes on the lattice; tests/projection.test.mjs holds
## pipeline/lib/projection.mjs to the same table): EarthFrame.metres_per_degree
## equals it, and a frame at each latitude has k_x and k_z (metres a cell side)
## of the table's metres times CELL_DEG, to 1e-12.
func _metres_table() -> void:
	var path := ProjectSettings.globalize_path("res://").path_join("../tests/fixtures/projection-cases.json").simplify_path()
	var text := FileAccess.get_file_as_string(path)
	var parsed: Variant = JSON.parse_string(text)
	if not parsed is Dictionary or not (parsed as Dictionary).get("metres_per_degree") is Array or (parsed.metres_per_degree as Array).size() < 9:
		_fail("frame: the metres table %s is missing or has fewer than 9 rows: nothing checked (%s)" % [path, FileAccess.get_open_error()])
		return
	var near := func(got: float, want: float) -> bool: return absf(got / want - 1.0) <= 1e-12
	for row: Dictionary in parsed.metres_per_degree:
		var lat := float(row.lat)
		var east := float(row.east_m)
		var north := float(row.north_m)
		var m := EarthFrame.metres_per_degree(lat)
		_check(m.size() == 2 and near.call(m[0], east) and near.call(m[1], north), "frame: metres_per_degree(%s) is %s, the table's [%s, %s]" % [lat, m, east, north])
		var f := EarthFrame.at(lat, 23.4567)
		_check(f.error == "" and f.lat == lat, "frame: at(%s, 23.4567) has latitude %s (%s), not the table's lattice latitude" % [lat, f.lat, f.error])
		_check(near.call(f.k_x, east * EarthFrame.CELL_DEG) and near.call(f.k_z, north * EarthFrame.CELL_DEG), "frame: at latitude %s a cell is %s x %s m, the table's %s x %s" % [lat, f.k_x, f.k_z, east * EarthFrame.CELL_DEG, north * EarthFrame.CELL_DEG])


func _subtree() -> void:
	_check(Tiles3DSubtree.morton(1, 0) == 1 and Tiles3DSubtree.morton(0, 1) == 2 and Tiles3DSubtree.morton(3, 1) == 7, "subtree: Morton order puts x in the even bits")
	var bit := Tiles3DSubtree.tile_index(2, 3, 1)
	_check(bit == 5 + 7, "subtree: tile (2, 3, 1) is bit %d, not 12" % bit)
	var bytes := Fixture.subtree_bytes(7, {0: true, 1: true, bit: true}, {bit: true}, {Tiles3DSubtree.morton(5, 9): true})
	var s := Tiles3DSubtree.parse(bytes, 7)
	_check(s.error == "", "subtree: a good file refused: %s" % s.error)
	_check(s.tile(0, 0, 0) and s.tile(1, 0, 0) and not s.tile(1, 1, 0) and s.tile(2, 3, 1), "subtree: tile bits read wrong")
	_check(s.content(2, 3, 1) and not s.content(0, 0, 0), "subtree: content bits read wrong")
	_check(s.child_subtree(5, 9) and not s.child_subtree(9, 5), "subtree: child subtree bits read wrong")
	_check(s.available() == [[0, 0, 0, false], [1, 0, 0, false], [2, 3, 1, true]], "subtree: available tiles %s" % [s.available()])
	_check(s.child_subtrees() == [Vector2i(5, 9)] and Tiles3DSubtree.demorton(Tiles3DSubtree.morton(77, 101)) == Vector2i(77, 101), "subtree: child subtrees %s" % [s.child_subtrees()])
	_check(Tiles3DSubtree.parse(Fixture.subtree_bytes(7, {0: true}, {1: true}, {}), 7).content_without_tile() == PackedInt32Array([1]), "subtree: content without its tile not found")
	var bad := bytes.duplicate()
	bad[0] = 0x41
	_check(Tiles3DSubtree.parse(bad, 7).error.contains("subt"), "subtree: another magic is not refused")
	bad = bytes.duplicate()
	bad.encode_u32(4, 2)
	_check(Tiles3DSubtree.parse(bad, 7).error.contains("version"), "subtree: version 2 is not refused")
	var counted := Tiles3DSubtree.parse(Fixture.subtree_bytes(7, {0: true}, {}, {}, 1), 7)
	_check(counted.error.contains("availableCount"), "subtree: a wrong availableCount is not refused: %s" % counted.error)
	_check(not counted.tile(0, 0, 0), "subtree: a refused file still answers")
	run.done("subtree")


## The world in `dir` read as the game reads it: {source} or {error}.
func _read(dir: String) -> Dictionary:
	var files := Tiles3DFiles.new("", false)
	root.add_child(files)
	var out: Dictionary = await Fixture.read_all(files, "real", dir.path_join("tileset.json"))
	files.queue_free()
	return out


func _middle(cell: Vector2i) -> Dictionary:
	return {"starts_lat": [(cell.y + 0.5) * EarthFrame.CELL_DEG - 90.0], "starts_lon": [(cell.x + 0.5) * EarthFrame.CELL_DEG - 180.0]}


func _source() -> void:
	var dir := scratch.path_join("world-a")
	Fixture.write_world(dir, [WEST_CELL, EAST_CELL], _middle(WEST_CELL))
	var read := await _read(dir)
	if read.has("error"):
		_fail("source: a good world refused: %s" % read.error)
		run.done("source")
		return
	var src: Fixture.Audit = read.source
	var t0 := src.tile(0, 4 * WEST_CELL.x + 1, 4 * WEST_CELL.y + 2)
	_check(str(t0.get("file", "")).ends_with("w/t/18/4001/160002.glb") and FileAccess.file_exists(str(t0.get("file", ""))), "source: the west level-0 tile's file %s" % t0.get("file"))
	_check(t0.get("tile") == "18/4001/160002" and absf(float(t0.get("error", 0.0)) - 0.1) < 1e-12, "source: the level-0 tile's address %s and error %s" % [t0.get("tile"), t0.get("error")])
	var e0 := src.tile(0, 4 * EAST_CELL.x, 4 * EAST_CELL.y)
	_check(str(e0.get("file", "")).ends_with("e/t/18/28/160000.glb") and FileAccess.file_exists(str(e0.get("file", ""))), "source: the east root's tile is named by its implicit x: %s" % e0.get("file"))
	_check(not src.tile(4, WEST_CELL.x >> 2, WEST_CELL.y >> 2).is_empty() and not src.tile(3, WEST_CELL.x >> 1, WEST_CELL.y >> 1).is_empty(), "source: the cell's level-3 and level-4 tiles")
	_check(src.children(2, WEST_CELL.x, WEST_CELL.y).size() == 4 and src.children(1, 2 * WEST_CELL.x, 2 * WEST_CELL.y).size() == 4, "source: a cell has 4 quarters, a quarter 4 sixteenths")
	_check(src.children(4, WEST_CELL.x >> 2, WEST_CELL.y >> 2).size() == 1, "source: a block with one built cell has one level-3 child")
	_check(src.cell_kind(WEST_CELL.x, WEST_CELL.y) == "full" and src.cell_kind(WEST_CELL.x + 1, WEST_CELL.y) == "none", "source: cell kinds")
	_check(src.level_error == [0.1, 0.2, 0.4, 0.8, 1.6], "source: the selection's errors %s, not halving from 1.6 at level 4" % [src.level_error])
	var start := src.start_near(0.0, 0.0)
	_check(absf(float(start.lat) - float(_middle(WEST_CELL).starts_lat[0])) < 1e-12 and absf(float(start.height) - 11.0) < 1e-9, "source: the start %s" % start)
	# A world across the 180° line (cells in the last column and the first):
	# its box there, not half the world wide (PHP-223's finding).
	var across := scratch.path_join("world-across")
	Fixture.write_world(across, [Vector2i(EarthFrame.COLS - 1, 40000), Vector2i(0, 40000)], _middle(Vector2i(0, 40000)))
	var read_across := await _read(across)
	_check(not read_across.has("error"), "source: a world across 180° refused: %s" % read_across.get("error", ""))
	if not read_across.has("error"):
		var box: Rect2i = Fixture.built_cells_box(read_across.source)
		_check(box.size == Vector2i(2, 1) and box.position == Vector2i(EarthFrame.COLS - 1, 40000), "source: a world across 180°: its cells' box %s, not 2 x 1 from the last column" % box)
	# Refusals, each naming what.
	var cases := [
		["format", {"format_version": 2}, [], [], "format_version"],
		["whole", {}, ["18/4001/160002"], [], "built whole"],
		["sea", {}, [], ["14/300/10000"], "incomplete open water"],
		["water", {"water_level_m": null}, [], [], "water_level_m"],
		["water-text", {"water_level_m": "0"}, [], [], "water_level_m"],
	]
	for c: Array in cases:
		var d := scratch.path_join("world-" + str(c[0]))
		var world: Dictionary = _middle(WEST_CELL)
		world.merge(c[1], true)
		Fixture.write_world(d, [WEST_CELL], world, c[2], c[3])
		var r := await _read(d)
		_check(r.has("error") and str(r.error).contains(str(c[4])), "source: world %s not refused naming %s: %s" % [c[0], c[4], r.get("error", "read")])
	# The water: a world's water_level_m is its water; left out, the world
	# has no water (docs/TILES3D_FORMAT.md, Water). Either way the water is
	# not where a fall is measured from: the source has no such height
	# (main.gd measures it from the lowest point of the tile built under the
	# player, WorldLoader.floor_under).
	_check(src.has_water and src.water_level == 0.0 and not ("fall_height" in src), "source: a world with water at 0 m: water %s at %s, a fall guard's height on the source %s" % [src.has_water, src.water_level, "fall_height" in src])
	var dry_dir := scratch.path_join("world-dry")
	Fixture.write_world(dry_dir, [WEST_CELL], _middle(WEST_CELL), [], [], ["water_level_m"])
	var dry := await _read(dry_dir)
	if dry.has("error"):
		_fail("source: a world with no water_level_m refused: %s" % dry.error)
	else:
		var d: TreeSource = dry.source
		_check(not d.has_water and not ("fall_height" in d), "source: a world with no water_level_m: water %s, a fall guard's height on the source %s (want no water, and none)" % [d.has_water, "fall_height" in d])
	var files := Tiles3DFiles.new("", false)
	root.add_child(files)
	var repeat: Dictionary = await EarthLoader.read_source(files, "repeat", dir.path_join("tileset.json"))
	files.queue_free()
	_check(str(repeat.get("error", "")).contains("the repeat world is gone"), "source: the repeat world is not refused: %s" % [repeat])
	run.done("source")


## Compare the same query with and without a distant city. No geometry
## needed here. earth_tree_test exercises the same queue with actual GLBs.
func _stream() -> void:
	var far := []
	for i in EarthLoader.IDLE_PAGES + 4:
		far.append(EAST_CELL + Vector2i(i * 4, 0))
	for extra: Array in [[], far]:
		var dir := scratch.path_join("stream-%d" % extra.size())
		Fixture.write_world(dir, [WEST_CELL] + extra, _middle(WEST_CELL))
		var loader := EarthLoader.new()
		var files := Tiles3DFiles.new("", false)
		root.add_child(loader)
		loader.add_child(files)
		loader.files = files
		var opening := await EarthLoader.read_source(files, "real", dir.path_join("tileset.json"))
		_check(opening.get("files", -1) == 1, "stream: opening read %s files" % opening.get("files"))
		var src: TreeSource = opening.source
		loader.source = src
		loader.frame = EarthFrame.scene_at(_middle(WEST_CELL).starts_lat[0], _middle(WEST_CELL).starts_lon[0])
		_check(not loader.ring_ready(Vector2.ZERO), "stream: unresolved ring passed as empty")
		_check(src.cell_kind(WEST_CELL.x, WEST_CELL.y) == "pending", "stream: unknown reported as absent")
		var problem := await loader.destination_problem(WEST_CELL)
		_check(problem == "" and src.cell_kind(WEST_CELL.x, WEST_CELL.y) == "full", "stream: west lookup %s" % problem)
		_check(files.reads_done == 4 and src.pages.size() == 3, "stream: extra %d, read %d files, pages %s" % [extra.size(), files.reads_done, src.pages.keys()])
		_check(src.cell_kind(EAST_CELL.x, EAST_CELL.y) == "pending", "stream: fetched the opposite hemisphere")
		problem = await loader.destination_problem(WEST_CELL + Vector2i(4, 0))
		_check(problem == "" and files.reads_done == 4 and src.cell_kind(WEST_CELL.x + 4, WEST_CELL.y) == "none", "stream: negative child bit caused a read")
		for cell: Vector2i in extra:
			problem = await loader.destination_problem(cell)
			_check(problem == "" and src.cell_kind(cell.x, cell.y) == "full", "stream: destination %s: %s" % [cell, problem])
			loader._trim_pages()
			_check(src.pages.size() <= EarthLoader.IDLE_PAGES, "stream: idle pages grew without bound")
		if not extra.is_empty():
			_check(src.cell_kind(WEST_CELL.x, WEST_CELL.y) == "pending", "stream: west page was not evicted")
			problem = await loader.destination_problem(WEST_CELL)
			_check(problem == "" and src.cell_kind(WEST_CELL.x, WEST_CELL.y) == "full", "stream: revisit %s" % problem)
			# A corrupt distant page must refuse a query without stopping the current world.
			var broken := src.page_path(Vector3i(14, EAST_CELL.x >> 2, EAST_CELL.y >> 2))
			FileAccess.open(broken, FileAccess.WRITE).store_8(0)
			problem = await loader.destination_problem(EAST_CELL)
			_check(problem.contains(broken) and not loader._stopped and src.cell_kind(EAST_CELL.x, EAST_CELL.y) == "pending", "stream: malformed destination published or stopped play: %s" % problem)
		loader.queue_free()
	run.done("stream")


func _material(name: String) -> Material:
	if name in ["terrain", "water", "building"]:
		return WorldLoader.tile_material(Color.WHITE, 0.35 if name == "water" else 0.92)
	if name == "piece":
		return WorldLoader.tile_material(Color.WHITE, 0.92, true)
	return null


## The writer's tile `name` (tests/world-tree-tiles.mjs, written into
## <scratch>/tiles before the test), or empty with a failure.
func _tile(name: String) -> PackedByteArray:
	var path := scratch.path_join("tiles").path_join(name + ".glb")
	var bytes := FileAccess.get_file_as_bytes(path)
	if bytes.is_empty():
		_fail("build: no tile %s (node tests/world-tree-tiles.mjs <scratch>/tiles writes it)" % path)
	return bytes


func _built(bytes: PackedByteArray, address: String, p: Dictionary, collide := true) -> Tiles3DBuild:
	return Tiles3DBuild.new(bytes, _decoder, collide, _material, {"tile": address, "placement": p}).run()


## Points in a fixed order (x, then z, then y): the writer orders a mesh's
## vertices for drawing (meshoptimizer's reorder), not as they were given.
static func _sorted(v: PackedVector3Array) -> Array:
	var out := Array(v)
	out.sort_custom(func(a: Vector3, b: Vector3) -> bool: return a.x < b.x or (a.x == b.x and (a.z < b.z or (a.z == b.z and a.y < b.y))))
	return out


func _build() -> void:
	var read := await _read(scratch.path_join("world-a"))
	if read.has("error"):
		_fail("build: the world refused: %s" % read.error)
		run.done("build")
		return
	_decoder = Tiles3DGlb.native_decoder()
	if not _decoder.is_valid():
		_fail("build: the meshopt_decoder extension is not loaded (every tile is meshopt-compressed)")
		run.done("build")
		return
	var src: Fixture.Audit = read.source
	var i := 4 * WEST_CELL.x + 1
	var j := 4 * WEST_CELL.y + 2
	var address := "18/%d/%d" % [i, j]
	# The tile's size by the contract's formula (pipeline/lib/quad-grid.mjs
	# tileSizeM gives 71.9165114668532 x 76.0134484152633 m for row 160002).
	var size := Tiles3DBuild.tile_size_m("18/4001/160002")
	_check(absf(size[0] - 71.9165114668532) < 1e-9 and absf(size[1] - 76.0134484152633) < 1e-9, "build: tile 18/4001/160002 is %s m, not 71.9165114668532 x 76.0134484152633" % [size])
	var frame := EarthFrame.scene_at(float(_middle(WEST_CELL).starts_lat[0]), float(_middle(WEST_CELL).starts_lon[0]))
	_l = EarthLoader.new()
	_l.frame = frame
	_l.tiles_s = EarthLoader.scale_of(frame)
	var p := _own(src, src.tile(0, i, j), frame)
	_check(not p.has("error"), "build: no placement: %s" % p.get("error", ""))
	for level in 5:
		var x := i >> level
		var y := j >> level
		var at := EarthFrame.tile_id(level, x, y)
		var place := _own(src, src.tile(level, x, y), frame)
		var baked := _built(_tile("water-%d" % level), at, place, level == 0)
		var sheet := {"height": 1.23454, "skirt": [0.55, 0.55, 1.2, 1.2, 2.4][level]}
		var made := Tiles3DBuild.new(PackedByteArray(), _decoder, level == 0, _material,
			{"tile": at, "placement": place, "open_water": sheet}).run()
		_check(made.error == "" and baked.error == "", "build: %s water %s %s" % [at, made.error, baked.error])
		if made.error != "" or baked.error != "":
			continue
		_check(absf(made.low - baked.low) < 1e-12 and made.triangles == 18, "build: %s water extent" % at)
		_check(_sorted(made.meshes[0].mesh.get_faces()) == _sorted(baked.meshes[0].mesh.get_faces()), "build: %s water faces" % at)
		_check(made.shapes.size() == int(level == 0), "build: %s water shapes" % at)
		if level == 0:
			_check(made.shapes[0].body == "water" and made.shapes[0].layer == "water" and
				_sorted(made.shapes[0].shape.get_faces()) == _sorted(baked.shapes[0].shape.get_faces()), "build: water collision")
	var bytes := _tile("ground")
	var b := _built(bytes, address, p)
	_check(b.error == "", "build: a good tile refused: %s" % b.error)
	if b.error == "":
		var mesh: ArrayMesh = b.meshes[0].mesh
		var v: PackedVector3Array = mesh.surface_get_arrays(0)[Mesh.ARRAY_VERTEX]
		var n: PackedVector3Array = mesh.surface_get_arrays(0)[Mesh.ARRAY_NORMAL]
		var k: Vector3 = p.k
		var m: Vector3 = p.m
		# q 0 and 65535 are the tile's sides exactly: float32(k) · float32(m)
		# and float32(k + 8192) · float32(m), one rounding each.
		var corner := Vector3(k.x, 0.0, k.z) * Vector3(m.x, 1.0, m.z)
		var far := (Vector3(k.x, 0.0, k.z) + Vector3(8192.0, 0.0, 8192.0)) * Vector3(m.x, 1.0, m.z)
		var want := _sorted(PackedVector3Array([Vector3(corner.x, 12.5, corner.z), Vector3(corner.x, 12.5, far.z), Vector3(far.x, 12.5, corner.z), Vector3(far.x, 12.5, far.z)]))
		var got := _sorted(v)
		_check(got == want, "build: placed positions %s, not %s" % [got, want])
		var r := frame.rect_of(0, i, j)
		if got.size() == 4:
			var d0 := _drawn(i, j, got[0])
			var d3 := _drawn(i, j, got[3])
			_check(absf(d0.x - float(r[0])) < 1e-3 and absf(d0.z - float(r[1])) < 1e-3 and absf(d3.x - float(r[2])) < 1e-3 and absf(d3.z - float(r[3])) < 1e-3, "build: the tile drawn off its rectangle %s: %s %s" % [r, d0, d3])
		# Within 10^-4: the mesh stores its normals compressed (measured
		# (0, 1, −0.000015) for a stored (0, 127, 0)).
		var up := n.size() == 4
		for nn: Vector3 in n:
			up = up and nn.distance_to(Vector3.UP) < 1e-4
		_check(up, "build: flat ground's normals %s, not 4 up" % n)
		_check(b.shapes.size() == 1 and b.shapes[0].body == "ground" and b.collision_triangles == 2, "build: the ground's collision: %d shapes, %d triangles" % [b.shapes.size(), b.collision_triangles])
		# Its lowest point: the ground mesh's quantization's t_y (no position
		# lies below it: y = t_y + s_y · q, q >= 0), here every vertex's 12.5.
		_check(b.low == 12.5, "build: a flat ground tile at 12.5 m: its lowest point %s, not 12.5" % b.low)
	# Ground collides from its collision mesh (the writer's: the drawn
	# triangles less the skirts'), never from the drawn one: one of two here.
	var less := _built(_tile("less"), address, p)
	_check(less.error == "" and less.collision_triangles == 1 and less.meshes[0].triangles == 2, "build: collision not from the collision mesh: %s, %d collision triangles (want 1), %s drawn (want 2)" % [less.error, less.collision_triangles, less.meshes[0].triangles if less.error == "" else "-"])
	_shared_sides(src, frame, i, j)
	_grown(src, frame, i, j)
	_normals(src, frame, i, j)
	_coloured(address, p)
	_coloured_hull(address, p)
	var ground := func(edit: Callable) -> PackedByteArray: return Fixture.edited(bytes, edit)
	# Ground quantized over a rectangle grown by one tile (its mesh node and
	# its collision node alike): the writer cuts ground on the tile's sides
	# and writes no such tile.
	var grown_q := Fixture.quantization(address, 1, 12.5, 1.0 / 65536.0)
	# A quantization changed on the mesh node and its collision node alike
	# (the collision node must carry its mesh node's: refused otherwise).
	var quant := func(edit: Callable) -> PackedByteArray:
		return Fixture.edited(bytes, func(json: Dictionary) -> void:
			edit.call(json.nodes[2])
			edit.call(json.nodes[3]))
	var grow_ground := func(json: Dictionary) -> void:
		for node: int in [2, 3]:
			json.nodes[node].translation = grown_q.translation
			json.nodes[node].scale = grown_q.scale
	var refusals := [
		["the address", ground.call(func(json: Dictionary) -> void: json.asset.extras.tile = "18/%d/%d" % [i, j + 1]), "names itself"],
		["not meshopt-compressed", ground.call(func(json: Dictionary) -> void: json.extensionsRequired.erase("EXT_meshopt_compression")), "not meshopt-compressed"],
		["float positions", ground.call(func(json: Dictionary) -> void: json.accessors[0].componentType = 5126), "POSITION"],
		["no translation", ground.call(func(json: Dictionary) -> void: json.nodes[2].erase("translation")), "translation"],
		["no scale", ground.call(func(json: Dictionary) -> void: json.nodes[2].erase("scale")), "scale"],
		["a rotation", ground.call(func(json: Dictionary) -> void: json.nodes[2].rotation = [0, 0, 0, 1]), "transform"],
		["a kind node's transform", ground.call(func(json: Dictionary) -> void: json.nodes[1].translation = [0, 0, 0]), "transform"],
		["a scale not of the rectangle", quant.call(func(n: Dictionary) -> void: n.scale[0] *= 1.5), "whole"],
		["a translation not of the rectangle", quant.call(func(n: Dictionary) -> void: n.translation[0] = 5.0), "agree"],
		["a north-south scale not of the rectangle", quant.call(func(n: Dictionary) -> void: n.scale[2] *= 1.0001), "agree"],
		["a zero height step", quant.call(func(n: Dictionary) -> void: n.scale[1] = 0.0), "scale"],
		["ground grown", ground.call(grow_ground), "n = 0"],
		["mesh node name", ground.call(func(json: Dictionary) -> void: json.nodes[2].name = "ground_1"), "ground_0"],
		["roughness", ground.call(func(json: Dictionary) -> void: json.materials[0].pbrMetallicRoughness.roughnessFactor = 0.5), "roughness"],
		["no address", ground.call(func(json: Dictionary) -> void: json.asset.erase("extras")), "asset.extras.tile"],
		["no placement node", ground.call(func(json: Dictionary) -> void: json.nodes[0].erase("matrix")), "placement"],
		# The kind node's child back to the placement: the walk meets node 0
		# again (one parent each, so only a cycle reaches a node twice).
		["a node reached twice", ground.call(func(json: Dictionary) -> void: json.nodes[1].children = [0]), "node 0 is reached twice"],
		["a kind node with two mesh nodes", ground.call(func(json: Dictionary) -> void: json.nodes[1].children = [2, 3]), "ground has 2 mesh nodes, not exactly one"],
		["ground colliding with its drawn mesh", ground.call(_drawn_collision), "a collision mesh of its own"],
		["a collision mesh's own POSITION", ground.call(func(json: Dictionary) -> void: json.meshes[1].primitives[0].attributes.POSITION = 1), "drawn primitive's POSITION"],
		["a collision mesh with a material", ground.call(func(json: Dictionary) -> void: json.meshes[1].primitives[0].material = 0), "collision mesh"],
		["a collision node off its mesh node", ground.call(func(json: Dictionary) -> void: json.nodes[3].translation = [0.0, 13.0, 0.0]), "not its mesh node's"],
	]
	for c: Array in refusals:
		var got := _built(c[1], address, p)
		_check(got.error.contains(str(c[2])), "build: %s not refused naming %s: %s" % [c[0], c[2], got.error if got.error != "" else "built"])
	var none := Tiles3DBuild.new(bytes, _decoder, true, _material, {"tile": address})
	_check(none.error.contains("placement"), "build: a tile without a placement is not refused: %s" % none.error)
	_l.free()
	run.done("build")


## Where the GPU draws level-0 tile (i, j)'s own point `v` in the loader's
## frame: the tile shader's line, (own + tile_k) · tiles_s, float32 as there,
## tile_k the loader's own (EarthLoader.steps_to).
func _drawn(i: int, j: int, v: Vector3) -> Vector3:
	return (v + _l.steps_to(Vector3i(0, i, j))) * _l.tiles_s


## Ground colliding with its drawn mesh (skirts and all): its collision
## (extras and collider) names the drawn mesh and node; the collision mesh,
## its node, its indices and their view taken out (the views after it, the
## feature table's, renumbered).
static func _drawn_collision(json: Dictionary) -> void:
	json.nodes[2].extras.collision.mesh = 0
	json.nodes[2].extensions.KHR_physics_rigid_bodies.collider.geometry.node = 2
	json.nodes.pop_back()
	json.meshes.pop_back()
	var view := int(json.accessors.pop_back().bufferView)
	json.bufferViews.remove_at(view)
	for prop: Dictionary in json.extensions.EXT_structural_metadata.propertyTables[0].properties.values():
		for key: String in ["values", "stringOffsets"]:
			if prop[key] > view:
				prop[key] -= 1


## The writer's tile `name` built as level-0 tile (i, j): {v, n (its first
## mesh's vertices and normals, the writer's order), p, low}, or {error}.
func _placed(src: Fixture.Audit, frame: EarthFrame, name: String, i: int, j: int, collide := true) -> Dictionary:
	var p := _own(src, {"addr": Vector3i(0, i, j)}, frame)
	var b := _built(_tile(name), "18/%d/%d" % [i, j], p, collide)
	if b.error != "":
		return {"error": b.error}
	var arrays: Array = (b.meshes[0].mesh as ArrayMesh).surface_get_arrays(0)
	return {"v": arrays[Mesh.ARRAY_VERTEX], "n": arrays[Mesh.ARRAY_NORMAL], "p": p, "low": b.low}


## Two tiles of one level hold the same q along their shared side (at n = 0):
## both must place such a point at the same floats, east-west and north-south.
func _shared_sides(src: Fixture.Audit, frame: EarthFrame, i: int, j: int) -> void:
	# West tile (i, j): two points on its east side (q x 65535); east tile
	# (i + 1, j): the same two on its west side (q x 0). North tile (i, j):
	# two on its south side (z is south: q z 65535); south tile (i, j - 1):
	# the same two on its north side (q z 0). Each has one point inside.
	var west := _placed(src, frame, "side-west", i, j)
	var east := _placed(src, frame, "side-east", i + 1, j)
	var north := _placed(src, frame, "side-north", i, j)
	var south := _placed(src, frame, "side-south", i, j - 1)
	for d: Dictionary in [west, east, north, south]:
		if d.has("error"):
			_fail("build: a shared-side tile refused: %s" % d.error)
			return
	# A tile's points drawn, those on one side (the two with the largest or
	# smallest x or z), in a fixed order.
	var side := func(d: Dictionary, ii: int, jj: int, axis: int, largest: bool) -> Array:
		var drawn := PackedVector3Array()
		for v: Vector3 in d.v:
			drawn.append(_drawn(ii, jj, v))
		var all := Array(drawn)
		all.sort_custom(func(a: Vector3, b: Vector3) -> bool: return a[axis] > b[axis] if largest else a[axis] < b[axis])
		return _sorted(PackedVector3Array(all.slice(0, 2)))
	var w: Array = side.call(west, i, j, 0, true)
	var e: Array = side.call(east, i + 1, j, 0, false)
	var no: Array = side.call(north, i, j, 2, true)
	var so: Array = side.call(south, i, j - 1, 2, false)
	var xz := func(a: Array) -> Array: return a.map(func(v: Vector3) -> Vector2: return Vector2(v.x, v.z))
	_check(west.v.size() == 3 and east.v.size() == 3 and xz.call(w) == xz.call(e), "build: an east-west shared side placed apart: %s against %s" % [w, e])
	_check(north.v.size() == 3 and south.v.size() == 3 and xz.call(no) == xz.call(so), "build: a north-south shared side placed apart: %s against %s" % [no, so])


## A building box with its own colour (format version 5): drawn from its
## COLOR_0 in the vertex-coloured `piece` material, every vertex its colour
## (sRGB 180, 90, 60), beside a plain box in the `building` material with no
## colours; COLOR_0 in material building, or none in material piece,
## refused.
func _coloured(address: String, p: Dictionary) -> void:
	var bytes := _tile("coloured")
	var b := _built(bytes, address, p, false)
	if b.error != "":
		_fail("build: the coloured buildings tile refused: %s" % b.error)
		return
	var built: Array = b.meshes.filter(func(m: Dictionary) -> bool: return m.kind == "buildings")
	_check(built.size() == 1, "build: %d buildings meshes, not 1" % built.size())
	if built.size() != 1:
		return
	var mesh: ArrayMesh = built[0].mesh
	var by_name := {}
	for s in mesh.get_surface_count():
		by_name[mesh.surface_get_name(s)] = s
	_check(by_name.keys().size() == 2 and by_name.has("piece") and by_name.has("building"), "build: buildings surfaces %s, not piece and building" % [by_name.keys()])
	if by_name.has("piece"):
		var arrays := mesh.surface_get_arrays(by_name.piece)
		var colors: Variant = arrays[Mesh.ARRAY_COLOR]
		var want := Color8(180, 90, 60)
		var each := colors is PackedColorArray and (colors as PackedColorArray).size() == (arrays[Mesh.ARRAY_VERTEX] as PackedVector3Array).size() and (colors as PackedColorArray).size() > 0
		if each:
			for c: Color in colors:
				each = each and c.is_equal_approx(want)
		_check(each, "build: the coloured box's vertex colours %s, not each %s" % [colors, want])
		var mat := mesh.surface_get_material(by_name.piece) as ShaderMaterial
		_check(mat != null and mat.get_shader_parameter("vertex_colour") == true, "build: the coloured box not drawn in a vertex-coloured material")
	if by_name.has("building"):
		var plain: Variant = mesh.surface_get_arrays(by_name.building)[Mesh.ARRAY_COLOR]
		_check(plain == null or (plain as PackedColorArray).is_empty(), "build: the plain box carries vertex colours %s" % [plain])
	# A primitive given the other's material (accessors untouched, so only
	# the contract's colour rule can refuse it): the coloured box's COLOR_0
	# in material building, the plain box in piece without one.
	var swap := func(from: String, to: String) -> PackedByteArray:
		return Fixture.edited(bytes, func(json: Dictionary) -> void:
			var index := {}
			for k in json.materials.size():
				index[json.materials[k].name] = k
			for prim: Dictionary in json.meshes[0].primitives:
				if int(prim.material) == index[from]:
					prim.material = index[to]
					return)
	var refusals := [
		["COLOR_0 in material building", swap.call("piece", "building"), "in material building, not POSITION, NORMAL, _FEATURE_ID_0"],
		["no COLOR_0 in material piece", swap.call("building", "piece"), "in material piece, not POSITION, NORMAL, _FEATURE_ID_0 and COLOR_0"],
	]
	for c: Array in refusals:
		var got := _built(c[1], address, p, false)
		_check(got.error.contains(str(c[2])), "build: %s not refused naming %s: %s" % [c[0], c[2], got.error if got.error != "" else "built"])


## A box with its own colour and its convex hull at level 0, beside a plain
## box and its hull (PHP-222 branch 1: a coloured box with its T0 collision):
## the tile builds; each hull is exactly its own box's eight drawn corners,
## the coloured box's read from the piece primitive and the plain box's from
## the building one; the coloured box keeps its colour.
func _coloured_hull(address: String, p: Dictionary) -> void:
	var b := _built(_tile("coloured-hull"), address, p)
	if b.error != "":
		_fail("build: a coloured box with its hull refused: %s" % b.error)
		return
	var built: Array = b.meshes.filter(func(m: Dictionary) -> bool: return m.kind == "buildings")
	_check(built.size() == 1, "build: %d buildings meshes, not 1" % built.size())
	if built.size() != 1:
		return
	var mesh: ArrayMesh = built[0].mesh
	var corners := {}
	for s in mesh.get_surface_count():
		var arrays := mesh.surface_get_arrays(s)
		corners[mesh.surface_get_name(s)] = _sorted(arrays[Mesh.ARRAY_VERTEX])
		if mesh.surface_get_name(s) == "piece":
			var each := true
			for c: Color in (arrays[Mesh.ARRAY_COLOR] as PackedColorArray):
				each = each and c.is_equal_approx(Color8(180, 90, 60))
			_check(each and (arrays[Mesh.ARRAY_COLOR] as PackedColorArray).size() == 8, "build: the coloured box beside its hull lost its colour: %s" % [arrays[Mesh.ARRAY_COLOR]])
	_check(corners.keys().size() == 2 and corners.has("piece") and corners.has("building") and corners.piece.size() == 8 and corners.building.size() == 8, "build: buildings surfaces %s, not a piece box and a building box of 8 corners each" % [corners])
	var hulls: Array = b.shapes.filter(func(s: Dictionary) -> bool: return s.type == "convex")
	_check(hulls.size() == 2 and b.shapes.size() == 2, "build: %d convex hulls of %d shapes, not 2 of 2" % [hulls.size(), b.shapes.size()])
	var found := {}
	for h: Dictionary in hulls:
		_check(h.kind == "buildings" and h.body == "records" and h.layer == "world", "build: a box hull on %s, %s, %s" % [h.kind, h.body, h.layer])
		var points := _sorted(Transform3D(Basis.IDENTITY, h.origin) * (h.shape as ConvexPolygonShape3D).points)
		for name: String in corners:
			if points == corners[name]:
				found[name] = true
	_check(found.has("piece") and found.has("building"), "build: the hulls are not each its own box's corners (matched %s)" % [found.keys()])


## A record's mesh over the rectangle grown by n = 1 tile: q 0 and 65535 are a
## whole tile west and east of the tile's sides.
func _grown(src: Fixture.Audit, frame: EarthFrame, i: int, j: int) -> void:
	var got := _placed(src, frame, "grown", i, j, false)
	if got.has("error"):
		_fail("build: a grown record mesh refused: %s" % got.error)
		return
	var lo := Vector3(INF, INF, INF)
	var hi := -lo
	for own: Vector3 in got.v:
		var v := _drawn(i, j, own)
		lo = lo.min(v)
		hi = hi.max(v)
	var r := frame.rect_of(0, i, j)
	var w := float(r[2]) - float(r[0])
	var h := float(r[3]) - float(r[1])
	_check(got.v.size() == 3 and absf(lo.x - (float(r[0]) - w)) < 2e-3 and absf(lo.z - (float(r[1]) - h)) < 2e-3 and absf(hi.x - (float(r[2]) + w)) < 2e-3 and absf(hi.z - (float(r[3]) + h)) < 2e-3, "build: a grown mesh's corners from %s to %s, not a tile beyond %s" % [lo, hi, r])
	_check(absf(lo.y - 3.0) < 1e-6 and absf(hi.y - 3.0) < 1e-6, "build: a grown mesh's heights %s to %s, not its translation 3" % [lo.y, hi.y])
	_check(got.low == 3.0, "build: a record mesh quantized from 3 m: the tile's lowest point %s, not 3" % got.low)


## A normal stored in the quantized space, n_stored ∝ (s_x·n_e, s_y·n_up,
## s_z·n_s) (the writer's), comes back as the true normal (the frame's scale
## here is the tile's within 10^-3).
func _normals(src: Fixture.Audit, frame: EarthFrame, i: int, j: int) -> void:
	var truth := Vector3(0.6, 0.8, 0.0)
	var got := _placed(src, frame, "normals", i, j)
	if got.has("error"):
		_fail("build: a sloped tile refused: %s" % got.error)
		return
	# Drawn as the tile shader turns it (tile_normal_to_view: 1 / tiles_s).
	var worst := 0.0
	for stored: Vector3 in got.n:
		worst = maxf(worst, (stored / _l.tiles_s).normalized().distance_to(truth))
	_check(got.n.size() == 3 and worst < 0.02, "build: a normal stored in the quantized space came back up to %s from %s (%d normals)" % [worst, truth, got.n.size()])


## A tile's decode as EarthLoader asks it (EarthLoader._placement): its own
## frame, base steps from its north-west corner (the source's sign and side,
## k 0, m 1).
func _own(src: Fixture.Audit, t: Dictionary, frame: EarthFrame) -> Dictionary:
	var p := src.steps(t, frame)
	if p.has("error"):
		return p
	return {"sign": p.sign, "unit": p.unit, "side": p.side, "k": Vector3.ZERO, "m": Vector3.ONE}
