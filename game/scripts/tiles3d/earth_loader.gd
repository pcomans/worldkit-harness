class_name EarthLoader
extends TilesLoader
## Streams the Earth (docs/TILES3D_LOADER.md, The Earth): tiles by position on
## the halving grid (EarthFrame; the one world tree, TreeSource,
## docs/TILES3D_FORMAT.md version 8; a level-1 tile, the quarter, has four
## level-0 tiles, the sixteenths, which are WorldLoader's `quarters` here,
## parts_per_cell 16), asked of a WorldSource ("what is at this address?"),
## not read from one tileset.json. Everything else is TilesLoader's and
## WorldLoader's: the selection rule (error_k × geometricError), the queue,
## priorities and budget, Tiles3DBuild (one decode path), collision bodies,
## failures (a level-0 tile that fails stops the game, naming it), the
## re-base (WorldLoader._switch), edge walls, statistics.
##
## - Tiles exist on demand. Level-4 blocks within the draw distance (plus its
##   hysteresis) of the focus and of every source are made from the source's
##   answer; a refining tile's children are made when it first refines
##   (_request_block). A tile no longer visited is unloaded (WorldLoader) and
##   then forgotten: its entry, its quarter and cell entries go, its parent's
##   children are made again if it refines again. The bookkeeping stays the
##   size of the view.
## - The bookkeeping frame is the scene frame (origin_x and origin_z stay 0):
##   an EarthFrame, metres east and south of an origin at a level-0 tile
##   corner (EarthFrame.scene_at), its east-west scale the origin's latitude's.
## - Placement (docs/TILES3D_LOADER.md, Moving origin; PHP-245): each tile
##   decodes in its own frame (base steps east and south of its north-west
##   corner, metres up) and is placed in the scene frame in true metres from
##   its own address, as Cesium places a tile relative to its georeference:
##   its corner's whole base steps from the frame's origin (steps_to: 64-bit
##   from the address and the frame; a multiple of 2^13, exact in float32 to
##   2^37 steps) and the frame's metres a base step (tiles_s). Nothing is
##   anchored anywhere: no latitude and no distance from a start is out of
##   reach (beyond the built band, 84°, no tiles exist).
## - A re-base makes a new frame at the focus: when the focus is farther
##   than rebase_m from the origin, or when the frame's east-west scale is
##   off by more than SCALE_BOUND_M over the draw distance at the focus's
##   latitude (the scale change). Every tile node is placed again by its
##   address in the new frame (its offset changes by the same whole steps
##   for every tile), every position held is carried by the switch's map,
##   s1 · (p / s0 + Δ), every rectangle is made again in it. The scene never
##   holds large coordinates.
## - Beyond 84° the world is not built (EarthFrame's band): its cells have
##   no tiles, and it is the world's edge (WorldSource.edge_distance), with
##   walls for cars; no new frame is made while the focus is beyond it
##   (none can be: EarthFrame.at), and the game puts a player who flies on
##   back (main.gd, OUT_OF_DATA_M beyond it). Inside the band
##   a cell with no tile has no sea and no ground (unknown is not drawn as
##   something plausible, but as unknown: below); cars meet the edge walls
##   there, as at any edge of the data.
## - Where on Earth a scene position is: the frame's (lat_lon_at), the one
##   answer the game's indicator asks for.
## - No open-sea plane: water is drawn only where a tile has it.
## - Unknown is drawn loud (owner, 2026-11-23): within the draw distance of
##   the focus and of every source, a cell the source has no tile for (and
##   nothing marks as sea: no source marks sea today) is covered by a flat
##   surface in the configured unknown-ground colour at UNKNOWN_HEIGHT_M, with
##   no collision (nothing is known to stand on: a car or player there falls
##   and is put back by the fall rule, main.gd fall_floor; it is inside the
##   world, so flying over it is not leaving the world's edge). One quad per run of such
##   level-4 blocks along a block row (a block with no level-4 tile), and in a
##   block that has one, per run of such cells along a cell row; none where a
##   cell has a tile. A shown far tile changes nothing: a tile's ground and
##   water lie only in the cells it was built for (its buildings and decks
##   may reach over a neighbouring cell, as at level 2), so a block's unbuilt
##   cells keep their quads at every distance. A quad is placed as a tile is,
##   by the address of its run's first block or cell.

## The re-base distance when none is given (m): an Earth world must re-base
## (0, never, is refused): float32 positions lose millimetres from a few km.
const DEFAULT_REBASE_M := 2000.0
## The scale change: a new frame when the frame's east-west scale, against the
## true one at the focus's latitude, is off by more than this over the draw
## distance (m): 10 m over 10 km, decision 2's "about 0.1 %". The latitude
## change that triggers it is about (bound / draw) / tan(latitude): 7.6 km at
## 40°, 3.7 km at 60°, 0.67 km at 84°.
const SCALE_BOUND_M := 10.0

## The unknown surface's height (m): the source's zero (heights are the
## source's, untouched by the frame).
const UNKNOWN_HEIGHT_M := 0.0

var source: TreeSource
var false_colors := RunOptions.flag("false-colors")
var frame: EarthFrame
## Where to start (degrees); NAN: the source's first preset.
var start_lat := NAN
var start_lon := NAN
## Start the focus exactly at start_lat, start_lon (tests, view points):
## no car start is checked there (the source's start_near is not asked).
var exact_start := false
## The scale change's bound (m over the draw distance); SCALE_BOUND_M unless a
## test lowers it.
var scale_bound_m := SCALE_BOUND_M
## The start the source gave ({lat, lon, height, forward, name}).
var start_info := {}
## Tiles forgotten (unloaded and no longer in the bookkeeping).
var forgotten := 0
var _cells_changed := false
## The unknown surface (class doc): wanted this update, {Vector3i(level 4 or
## 2, i, j): true} (a block with no level-4 tile, or a cell with no tile in a
## block that has one), and the quads drawn, {"<level>/<row>/<first>/<last>":
## MeshInstance3D}, a run along a row.
var _unknown_wanted := {}
var unknown_quads := {}
var _missing_cells := {}
const MISSING_CELLS_KEPT := 20000
var _unknown_material: ShaderMaterial


## `--world=real` (web `?world=`), "" when not given: the one world, a world tree.
static func world_from_run() -> String:
	return RunOptions.value("world")


## `--world-file=<descriptor json>` (web `?world-file=`, relative to the page).
static func world_file_from_run() -> String:
	return world_file_at(RunOptions.value("world-file"))


## The world file `given` names (as `--world-file=` / `?world-file=` give it):
## on the web relative to the page, read over HTTP
## (main.gd _earth_files); natively a path. "" for "".
static func world_file_at(given: String) -> String:
	if given == "" or not OS.has_feature("web"):
		return given
	return str(JavaScriptBridge.eval("window.location.href.replace(/[^/]*([?#].*)?$/, '')")) + given


func _name() -> String:
	return "EarthLoader"


## Open the manifest only. Selection requests the relevant subtrees.
static func read_source(files: WorldFiles, kind: String, path: String) -> Dictionary:
	if kind != "real":
		return {"error": "--world=%s: only --world=real, the one world tree (the repeat world is gone, PHP-218): --world=real --world-file=<the world tree's tileset.json>" % kind}
	if OS.has_feature("web"):
		var web := WorldSource.page_path_problem("", path.trim_prefix(str(JavaScriptBridge.eval("window.location.href.replace(/[^/]*([?#].*)?$/, '')"))), true)
		if web != "":
			return {"error": "?world-file=" + web}
	var data: Variant = await _read_object(files, path)
	if data is String:
		return {"error": data}
	var source := TreeSource.new()
	var problem := source.read(data, path.get_base_dir())
	if problem != "":
		return {"error": "the %s world %s refused: %s" % [kind, path, problem]}
	return {"source": source, "files": 1}


## A JSON object read through `files`, or why not (a String).
static func _read_object(files: WorldFiles, path: String) -> Variant:
	var bytes: PackedByteArray = await files.fetch(path)
	if bytes.is_empty():
		return "%s did not load: %s%s" % [path.get_file().get_slice("?", 0), path, files.reason(path)]
	var data: Variant = JSON.parse_string(bytes.get_string_from_utf8())
	if not data is Dictionary:
		return "%s is not a JSON object: %s" % [path.get_file().get_slice("?", 0), path]
	return data


## The start's height when exact_start (m): a placeholder until its ground
## is in.
const EXACT_HEIGHT_M := 300.0
## Padding used to set the local overhead zoom range.
const VIEW_MARGIN_M := 5000.0


## Starts at start_lat, start_lon (or the source's first preset). `world_files`
## reads the world file (its path the files' meta `world_file`) and every tile
## by the paths the source gives.
func start(world_files: WorldFiles) -> void:
	parts_per_cell = 16
	files = world_files
	if files.get_parent() == null:
		add_child(files)
	_t_start = Time.get_ticks_usec()
	stats.refused = 0
	stats.forgotten = 0
	ground_ready.connect(_ground_under_start, CONNECT_ONE_SHOT)
	rebase_m = DEFAULT_REBASE_M
	var problem := _read_options()
	if problem != "":
		_refuse(problem)
		return
	if rebase_m <= 0.0:
		_refuse("rebase-m 0 (never): the Earth world must re-base (float32 positions lose millimetres a few km from the origin)")
		return
	var kind := str(files.get_meta("world_kind", ""))
	if files.has_method("open"):
		files.connect("texture_failed", _texture_failed)
		var hosted_error: String = await files.call("open", files.get_meta("world_file"), _install_asset)
		if hosted_error != "":
			_refuse(hosted_error)
			return
	var path := "hosted/tileset.json" if files.has_meta("release_id") else str(files.get_meta("world_file", ""))
	var read := await read_source(files, kind, path)
	if read.has("error"):
		_refuse(read.error)
		return
	source = read.source
	stats.files += int(read.files)
	# The street objects' models, beside tileset.json (docs/CHUNK_FORMAT.md, Street objects).
	var library_path := path.get_base_dir() + "/library.json"
	var library: Variant = await _read_object(files, library_path)
	if library is String:
		_refuse("the %s world's object library: %s" % [kind, library])
		return
	object_library = ObjectLibrary.new()
	object_library.trees.set_false_colors(false_colors)
	object_library.hosted = files.has_meta("release_id")
	var library_problem := object_library.read(library)
	if library_problem != "":
		_refuse("the %s world's object library %s refused: %s" % [kind, library_path, library_problem])
		return
	stats.files += 1
	for level in 5:
		level_error[level] = source.level_error[level]
	hysteresis_m[4] = source.draw_hysteresis_m
	has_water = source.has_water
	water_level = source.water_level
	decoder = Tiles3DGlb.native_decoder()
	if not decoder.is_valid():
		_refuse("the world's tiles are meshopt-compressed and the meshopt_decoder extension is not loaded")
		return
	if start_cell != "":
		# `--start=<name>` (main.gd): the world's start of that name.
		if not is_nan(start_lat):
			_refuse("--start=%s and a start point (--at-lat/--at-lon) both given: give one" % start_cell)
			return
		var named := source.presets().filter(func(p: Dictionary) -> bool: return p.name == "start %s" % start_cell)
		if named.is_empty():
			_refuse("--start=%s: the world has no start of that name (its starts: %s)" % [start_cell, ", ".join(source.presets().map(func(p: Dictionary) -> String: return str(p.name).trim_prefix("start ")))])
			return
		start_lat = float(named[0].lat)
		start_lon = float(named[0].lon)
	if is_nan(start_lat):
		var first: Dictionary = source.presets()[0]
		start_lat = float(first.lat)
		start_lon = float(first.lon)
	start_info = source.start_near(start_lat, start_lon) if not exact_start else {"lat": start_lat, "lon": start_lon, "height": EXACT_HEIGHT_M, "forward": Vector2(0.0, -1.0), "name": "exactly there"}
	_check_start = not exact_start
	if start_info.is_empty() or start_info.has("error"):
		_refuse("no start at %.6f, %.6f: %s" % [start_lat, start_lon, start_info.get("error", "the source has no start there")])
		return
	frame = EarthFrame.scene_at(float(start_info.lat), float(start_info.lon))
	if frame.error != "":
		_refuse("the start %s" % frame.error)
		return
	tiles_s = scale_of(frame)
	_push_scale()
	var p := frame.to_frame(float(start_info.lat), float(start_info.lon))
	var fw: Vector2 = start_info.forward
	var c := frame.cell_of(p.x, p.y)
	index = {"car_starts": [], "water_level_m": water_level if has_water else null}
	index.car_start = {"cell": EarthFrame.cell_id(c.x, c.y), "position": [p.x, float(start_info.height), p.y], "forward": [fw.x, 0.0, fw.y]}
	print("EARTH START %s: %.6f, %.6f (%s), frame latitude %.6f" % [kind, start_info.lat, start_info.lon, start_info.get("name", ""), frame.lat])
	for line: String in source.notes(frame):
		print(line)
	focus = p
	_state = "loading"
	_update()
	set_process(true)


## The car start on the ground once that is built (a ray down from its height).
func _ground_under_start() -> void:
	var p: Array = index.car_start.position
	var h := ground_height(Vector3(p[0], 0.0, p[2]), float(p[1]) + 1.0)
	if not is_nan(h):
		p[1] = h


## The drive test's legs (`--drive-legs=<build>/drive.json`, natively; read
## once, kept as index.drive_legs, which main carries at a re-base). None
## given or refused: [] and drive_legs_problem says why (main refuses the
## drive, naming it).
var drive_legs_problem := ""


func load_drive_legs() -> Array:
	if index.has("drive_legs"):
		return index.drive_legs
	index.drive_legs = []
	var path := RunOptions.value("drive-legs")
	if path == "":
		drive_legs_problem = "--drive needs --drive-legs=<the build's drive.json> (the legs are the build's, not the world tree's)"
		return index.drive_legs
	var got := drive_legs_from(path)
	if got.has("error"):
		drive_legs_problem = got.error
	else:
		index.drive_legs = got.legs
	return index.drive_legs


## The build's drive.json at `path` (version 2): each leg's start a
## latitude and longitude ({"lat", "lon"}, degrees), taken into this loader's
## frame (frame.to_frame); no world.json is read. Its dir (east, south) and
## the rest kept as they are: {legs}, or {error} naming what is wrong. A
## drive.json of another version (version 1 gave each start in the build's
## plan x, z) is refused, naming its version: no reader of the old form.
func drive_legs_from(path: String) -> Dictionary:
	var drive: Variant = JSON.parse_string(FileAccess.get_file_as_string(path)) if FileAccess.file_exists(path) else null
	if not drive is Dictionary or not drive.get("drive_legs") is Array:
		return {"error": "--drive-legs=%s: not a drive.json with drive_legs" % path}
	var version: Variant = drive.get("version")
	if not (version is float and version == 2.0):
		var named := str(int(version)) if version is float and version == floorf(version) else str(version)
		return {"error": "--drive-legs=%s: a drive.json of version %s (version 1 gave each start in the build's plan x, z); this game reads version 2, each start a latitude and longitude: build it again" % [path, named]}
	var legs := []
	for leg: Variant in drive.drive_legs:
		var from: Variant = leg.get("from") if leg is Dictionary else null
		if not from is Dictionary or (from as Dictionary).size() != 2 or not _numbers([from.get("lat"), from.get("lon")], 2) or not _numbers(leg.get("dir"), 2):
			return {"error": "--drive-legs=%s: a leg without from {lat, lon} and dir numbers: %s" % [path, leg]}
		var at := frame.to_frame(float(from.lat), float(from.lon))
		var copy: Dictionary = (leg as Dictionary).duplicate(true)
		copy.from = [at.x, at.y]
		legs.append(copy)
	return {"legs": legs}


# --- Tiles from the source ---------------------------------------------------------

## Where a fall at scene (x, z) is measured from (main.gd _guard_player,
## _guard_car): the deepest tile built there (the finest level; its address
## from the point's latitude and longitude, a point on a tile line in the
## tile east and north of it, as EarthFrame.cell_at) with a lowest point
## (Tiles3DBuild.low: its meshes' least quantization t_y, below which none of
## its positions lies; a tile with no mesh has none, and the next coarser is
## asked), {key, level, low (m)}; {} where none is built. Not the tile's
## region: version 5's implicit regions all carry the root's heights
## (docs/TILES3D_FORMAT.md).
func floor_under(x: float, z: float) -> Dictionary:
	if frame == null:
		return {}
	var ll := frame.lat_lon(x, z)
	var u := (ll[1] + 180.0) / EarthFrame.CELL_DEG
	var v := (ll[0] + 90.0) / EarthFrame.CELL_DEG
	for level in EarthFrame.SIDE_CELLS.size():
		var side: float = EarthFrame.SIDE_CELLS[level]
		var i := posmod(floori(u / side), roundi(EarthFrame.COLS / side))
		var t: Dictionary = tiles.get("%s@%d" % [tile_id(level, i, floori(v / side)), level], {})
		if t.get("state", "") == "built" and not is_nan(float(t.get("low", NAN))):
			return {"key": t.key, "level": level, "low": float(t.low)}
	return {}


## A tile's id by its address: its grid address "L/x/y" (EarthFrame.tile_id).
static func tile_id(level: int, i: int, j: int) -> String:
	return EarthFrame.tile_id(level, i, j)


## The tile at an address, made from the source's answer if not known yet;
## {} where the source has none. A level-1 tile (a quarter) is made with its
## four level-0 tiles (sixteenths), each a `quarters` entry (WorldLoader's
## name for the level-0 parts) with the quarter as its level-1 tile.
func _make_tile(level: int, i: int, j: int, parent: String) -> Dictionary:
	var id := tile_id(level, i, j)
	var key := "%s@%d" % [id, level]
	if tiles.has(key):
		return tiles[key]
	var src := source.tile(level, i, j)
	if src.is_empty():
		return {}
	var t := _tile(key, id, level, frame.rect_of(level, i, j), src, parent)
	t.error = float(src.error)
	t.box = src.box
	t.src = src
	t.addr = Vector3i(level, i, j)
	if level <= 2:
		var shift := 2 - level
		t.cell = EarthFrame.cell_id(i >> shift, j >> shift)
	# Made in this update: not forgotten before its first visit (the next one).
	t.visited = _stamp
	if level == 2:
		cells[id] = {"kind": "full", "rect": t.rect}
		_cells_changed = true
	if level == 1:
		t.children = []
		for a: Array in source.children(1, i, j):
			var t0 := _make_tile(a[0], a[1], a[2], key)
			t.children.append(t0.key)
			quarters.append({"id": t0.id, "name": t0.id, "cell": t.cell, "rect": t0.rect, "l0": t0, "l1": t, "dist": INF, "shown": -1})
		if (t.children as Array).size() != 4:
			_stop_place("%s: a quarter with %d sixteenths built, not 4" % [key, (t.children as Array).size()])
	elif level == 0:
		t.children = []
	return t


## Rebuild demand on selection, so a camera pan never leaves a backlog of
## reads for old views. Active pages stay resident, plus a small idle cache.
const IDLE_PAGES := 32
var _keep := {}
var _wanted := {}
var _urgent := {}
var _reading := {}
var _preflight := {}


func _resolved(i: int, j: int, urgent := false) -> bool:
	var key := source.missing_page(i, j, _keep)
	if key == TreeSource.RESOLVED:
		return true
	_wanted[key] = true
	if urgent:
		_urgent[key] = true
	return false


## A full block can acquire collision on any side. Resolve the four
## adjacent blocks first so an unknown neighbour never becomes an edge.
func _block_ready(i: int, j: int, urgent := false) -> bool:
	if not _resolved(i, j, urgent):
		return false
	if not source.pages.has(Vector3i(14, i, j)):
		return true
	var ready := true
	for d: Vector2i in [Vector2i.LEFT, Vector2i.RIGHT, Vector2i.UP, Vector2i.DOWN]:
		if not _resolved(posmod(i + d.x, EarthFrame.BLOCK_COLS), j + d.y, urgent):
			ready = false
	return ready


func _trim_pages() -> void:
	if source.pages.size() > IDLE_PAGES:
		var idle := []
		for key: Vector3i in source.pages:
			if not _keep.has(key) and not _preflight.has(key):
				idle.append(key)
		for i in range(idle.size() - IDLE_PAGES):
			var key: Vector3i = idle[i]
			if files.has_method("forget"):
				files.call("forget", source.page_path(key))
			source.pages.erase(key)
			if key.x == 14:
				_missing_cells.erase(Vector2i(key.y, key.z))


func _install_asset(asset: String, spec: Dictionary, data: Variant) -> bool:
	if asset.begins_with("trees/"):
		return object_library.install_tree(asset.trim_prefix("trees/"), spec, data)
	var id := asset.trim_prefix("swatches/")
	if not spec.get("tile_m") is float or spec.tile_m <= 0 or not spec.get("roughness_mean") is float or spec.roughness_mean < 0 or spec.roughness_mean > 1:
		return false
	# Keep the same material resource on already-built mesh surfaces.
	var keys := [SWATCH_PREFIX + id]
	for key: String in MATERIALS:
		if MATERIALS[key].get("swatch") == id:
			keys.append(key)
	for layer in CONTEXT + 1:
		for key: String in keys:
			if data.is_empty():
				var m := _pinked(tile_material(Color.WHITE, spec.roughness_mean), key)
				m.set_meta("awaiting_maps", true)
				m.set_shader_parameter("roughness_mean", spec.roughness_mean)
				_materials[layer][key] = m
			else:
				var m: ShaderMaterial = _materials[layer][key]
				m.set_shader_parameter("albedo", Color.WHITE)
				m.set_shader_parameter("tile_m", spec.tile_m)
				for map in ["basecolor", "normal", "roughness"]:
					m.set_shader_parameter("albedo_map" if map == "basecolor" else map + "_map", data[map])
				m.set_shader_parameter("textured", true)
				m.remove_meta("awaiting_maps")
	return true


func _texture_failed(asset: String, reason: String) -> void:
	for t: Dictionary in tiles.values():
		if t.state not in ["arrived", "building", "built"] or not t.file.has("file"):
			continue
		var key := str(t.file.file).trim_prefix("hosted/")
		if asset in files.get("tiles").get(key, {}).get("assets", []):
			_unload(t)
			_tile_failed(t, "%s: %s" % [t.key, reason])
			_dirty = true


func _read_page(key: Vector3i) -> void:
	if _reading.has(key):
		return
	var path := source.page_path(key)
	var request := {"error": ""}
	_reading[key] = request
	var finish := func(bytes: PackedByteArray) -> void:
		_reading.erase(key)
		if _stopped:
			return
		if bytes.is_empty():
			request.error = "%s did not load: %s%s" % [path.get_file(), path, files.reason(path)]
		else:
			_count(bytes)
			request.error = source.install(key, bytes)
		if request.error != "" and _wanted.has(key):
			_refuse("the real world %s refused: %s" % [files.get_meta("world_file"), request.error])
		_dirty = true
	files.queue(path, finish, finish.bind(PackedByteArray()))


func _feed() -> void:
	# Resolve the focus block and collision neighbours first. Giving every
	# freed slot to the next index page starves already discoverable tiles.
	for key: Vector3i in _urgent:
		if files.busy() >= WorldFiles.IN_FLIGHT:
			return
		_read_page(key)
	super()
	for key: Vector3i in _wanted:
		if files.busy() >= WorldFiles.IN_FLIGHT:
			break
		_read_page(key)


func _settled() -> bool:
	return _wanted.is_empty() and super() and not (files.has_method("textures_pending") and files.call("textures_pending"))


## A host destination uses the same read, but failure outside the current
## view refuses only that command. Keep its ancestors until the query ends.
func destination_problem(cell: Vector2i) -> String:
	var problem := ""
	while not _stopped:
		var key := source.missing_page(cell.x >> 2, cell.y >> 2, _preflight)
		if key == TreeSource.RESOLVED:
			break
		_refresh_priorities()
		_read_page(key)
		var request: Dictionary = _reading[key]
		while _reading.has(key) and not _stopped:
			await get_tree().process_frame
		if request.error != "":
			problem = request.error
			break
	_preflight.clear()
	_dirty = true
	return "world stopped" if _stopped else problem


## Level-4 blocks within the draw distance of `p` (one already known stays
## while it is wanted, within the draw distance and its hysteresis:
## WorldLoader._update).
func _want_areas(p: Vector2) -> void:
	if frame == null or source == null:
		return
	var centre := frame.cell_of(p.x, p.y)
	_block_ready(centre.x >> 2, centre.y >> 2, true)
	var reach := draw_m
	# The blocks' range by cells from the focus's cell, one cell more each
	# way (the focus lies anywhere in its cell); each block then by its own
	# distance.
	var span := Vector2(reach / frame.k_x + 1.0, reach / frame.k_z + 1.0)
	var c := frame.cell_of(p.x, p.y)
	var i0 := floori((c.x - span.x) / 4.0)
	var i1 := floori((c.x + span.x) / 4.0)
	if i1 - i0 + 1 > EarthFrame.BLOCK_COLS:
		i1 = i0 + EarthFrame.BLOCK_COLS - 1
	var j0 := maxi(floori((c.y - span.y) / 4.0), 0)
	var j1 := mini(floori((c.y + span.y) / 4.0), EarthFrame.ROWS / 4 - 1)
	for j in range(j0, j1 + 1):
		for ii in range(i0, i1 + 1):
			var i := posmod(ii, EarthFrame.BLOCK_COLS)
			var key := tile_id(4, i, j) + "@4"
			if tiles.has(key):
				_unknown_cells_of(i, j)
				continue
			if _dist(frame.rect_of(4, i, j), [p]) >= reach:
				continue
			if not _block_ready(i, j):
				continue
			var made := _make_tile(4, i, j, "")
			if made.is_empty():
				_unknown_wanted[Vector3i(4, i, j)] = true
			else:
				_unknown_cells_of(i, j)


## The cells of block (i, j) (it has a level-4 tile) the source has none for
## (asked of the source once per block: _missing_cells, emptied past
## MISSING_CELLS_KEPT blocks).
func _unknown_cells_of(i: int, j: int) -> void:
	var block := Vector2i(i, j)
	if not _missing_cells.has(block):
		if _missing_cells.size() >= MISSING_CELLS_KEPT:
			_missing_cells.clear()
		var missing := []
		for dj in 4:
			for di in 4:
				if source.cell_kind(4 * i + di, 4 * j + dj) != "full":
					missing.append(Vector3i(2, 4 * i + di, 4 * j + dj))
		_missing_cells[block] = missing
	for c: Vector3i in _missing_cells[block]:
		_unknown_wanted[c] = true


## The unknown surface as wanted this update: runs along each row made into
## quads, those no longer wanted freed (the class doc).
func _update_unknown() -> void:
	var rows := {}
	for a: Vector3i in _unknown_wanted:
		rows.get_or_add(Vector2i(a.x, a.z), []).append(a.y)
	var now := {}
	for row: Vector2i in rows:
		var cols: Array = rows[row]
		cols.sort()
		var first: int = cols[0]
		var last: int = cols[0]
		for k in range(1, cols.size() + 1):
			if k < cols.size() and int(cols[k]) == last + 1:
				last = cols[k]
				continue
			now["%d/%d/%d/%d" % [row.x, row.y, first, last]] = true
			if k < cols.size():
				first = cols[k]
				last = cols[k]
	for key: String in unknown_quads.keys():
		if not now.has(key):
			_discard(unknown_quads[key])
			unknown_quads.erase(key)
	for key: String in now:
		if unknown_quads.has(key):
			continue
		var quad := MeshInstance3D.new()
		quad.name = "Unknown_" + key.replace("/", "_")
		quad.mesh = _unknown_quad(key)
		var k := key.split("/")
		tile_node(quad, Vector3i(int(k[0]), int(k[2]), int(k[1])))
		add_child(quad)
		unknown_quads[key] = quad


## A quad over its run "<level>/<row>/<first>/<last>", in the frame of its
## first block or cell (base steps from its north-west corner: placed by
## that address as a tile is).
func _unknown_quad(key: String) -> PlaneMesh:
	var k := key.split("/")
	var side := float(int(EarthFrame.SIDE_CELLS[int(k[0])] * EarthFrame.CELL_STEPS))
	var w := side * float(int(k[3]) - int(k[2]) + 1)
	var plane := PlaneMesh.new()
	plane.size = Vector2(w, side)
	plane.center_offset = Vector3(w * 0.5, UNKNOWN_HEIGHT_M, side * 0.5)
	plane.material = unknown_material()
	return plane


## The material of the cells with no tiles (made once): what the
## StandardMaterial3D it was drew, albedo only, roughness 1, in the unknown
## ground's colour (set_unknown_ground).
func unknown_material() -> ShaderMaterial:
	if _unknown_material == null:
		_unknown_material = tile_material(unknown_ground, 1.0)
	return _unknown_material


## The rectangle [min x, min z, max x, max z] (frame metres) of an unknown
## run "<level>/<row>/<first>/<last>".
func unknown_rect(key: String) -> Array:
	return _run_rect(frame, key)


## An unknown run's rectangle in frame `f`'s metres.
static func _run_rect(f: EarthFrame, key: String) -> Array:
	var p := key.split("/")
	var level := int(p[0])
	var a := f.rect_of(level, int(p[2]), int(p[1]))
	var b := f.rect_of(level, int(p[3]), int(p[1]))
	return [a[0], a[1], float(a[0]) + (int(p[3]) - int(p[2]) + 1) * (float(b[2]) - float(b[0])), a[3]]


## A refining tile's children, from the source (synchronously: the rule or
## an index the source holds).
func _request_block(t: Dictionary) -> void:
	var kids := []
	var addr: Vector3i = t.addr
	for a: Array in source.children(addr.x, addr.y, addr.z):
		var k := _make_tile(a[0], a[1], a[2], t.key)
		if not k.is_empty():
			kids.append(k.key)
	t.children = kids
	_dirty = true
	if _cells_changed:
		_cells_changed = false
		_add_edges()


func _refresh_priorities() -> void:
	if files.has_method("reprioritize"):
		var demand := {}
		for t: Dictionary in tiles.values():
			if t.state not in ["", "failed"] and t.file.has("file"):
				demand[t.file.file] = _priority({"tile":t})
		for key: Vector3i in _wanted:
			demand[source.page_path(key)] = -110.0 if _urgent.has(key) or key.x != 14 else _dist(frame.rect_of(4, key.y, key.z), [focus])
		for key: Vector3i in _preflight:
			demand[source.page_path(key)] = -120.0
		files.call("reprioritize", demand)


## As WorldLoader's, then: the tiles no longer visited (unloaded by
## WorldLoader) are forgotten. A focus that is not a finite position stops
## the game.
func _update() -> void:
	_unknown_wanted = {}
	_keep.clear()
	_wanted.clear()
	_urgent.clear()
	super()
	if _stopped or frame == null:
		return
	_refresh_priorities()
	_update_unknown()
	if not focus.is_finite():
		_stop_place("the focus is not a position: %s" % focus)
		return
	var gone := {}
	for key: String in tiles:
		var t: Dictionary = tiles[key]
		if t.visited != _stamp and t.state == "" and t.level > 0:
			gone[key] = true
	# A level-0 tile goes with its level-1 tile (which lists it as its child).
	for key: String in tiles:
		var t: Dictionary = tiles[key]
		if t.level == 0 and t.visited != _stamp and t.state == "" and (gone.has(t.parent) or not tiles.has(t.parent)):
			gone[key] = true
	# Hysteresis may keep blocks outside the new draw radius alive.
	for key: String in tiles:
		var t: Dictionary = tiles[key]
		if t.level == 4 and not gone.has(key):
			_block_ready(t.addr.y, t.addr.z)
	_trim_pages()
	if gone.is_empty():
		return
	for key: String in gone:
		var t: Dictionary = tiles[key]
		tiles.erase(key)
		forgotten += 1
		if t.level == 2:
			cells.erase(t.id)
			_cells_changed = true
		var parent: Variant = tiles.get(str(t.parent))
		if parent != null and parent.level > 1:
			parent.children = null
	stats.forgotten = forgotten
	quarters = quarters.filter(func(q: Dictionary) -> bool: return tiles.has(q.l1.key))
	if _cells_changed:
		_cells_changed = false
		_add_edges()


## As WorldLoader's, and the cells with no tiles too.
func set_unknown_ground(colour: Color) -> void:
	super(colour)
	if _unknown_material != null:
		_unknown_material.set_shader_parameter("albedo", colour)


# --- Questions in the frame ------------------------------------------------------

func _kind_at_place(x: float, z: float) -> String:
	if frame == null:
		return "none"
	var c := frame.cell_of(x, z)
	return source.cell_kind(c.x, c.y)


func _cell_at_place(x: float, z: float) -> String:
	if frame == null:
		return ""
	var c := frame.cell_of(x, z)
	return EarthFrame.cell_id(c.x, c.y) if source.cell_kind(c.x, c.y) == "full" else ""


func _full_cells_near(p: Vector2, radius: float) -> Array:
	var out := []
	if frame == null:
		return out
	var c := frame.cell_of(p.x, p.y)
	var nx := ceili(radius / frame.k_x) + 1
	var nz := ceili(radius / frame.k_z) + 1
	for dj in range(-nz, nz + 1):
		for di in range(-nx, nx + 1):
			var col := posmod(c.x + di, EarthFrame.COLS)
			var row := c.y + dj
			if source.cell_kind(col, row) != "full":
				continue
			if _dist(frame.rect_of(2, col, row), [p]) < radius:
				out.append(EarthFrame.cell_id(col, row))
	return out


## The world's edge (WorldSource.edge_distance): the band's lines, 84° S
## and 84° N, in both Earth worlds; a cell without tiles does not end it.
func edge_distance(x: float, z: float) -> float:
	if frame == null or source == null:
		return -INF
	return source.edge_distance(frame, x, z)


func _coverage_in(p: Vector2) -> bool:
	if frame == null or source == null:
		return false
	var c := frame.cell_of(p.x, p.y)
	var radius := ring_of(1)
	var nx := ceili(radius / frame.k_x) + 1
	var nz := ceili(radius / frame.k_z) + 1
	for j in range((c.y - nz) >> 2, ((c.y + nz) >> 2) + 1):
		for col in range((c.x - nx) >> 2, ((c.x + nx) >> 2) + 1):
			var i := posmod(col, EarthFrame.BLOCK_COLS)
			if _dist(frame.rect_of(4, i, j), [p]) < radius and source.missing_page(i, j) != TreeSource.RESOLVED:
				return false
	return true


## {lat, lon} (degrees, 64-bit) of a scene position, by the frame
## (EarthFrame.lat_lon): where on Earth it is (WorldLoader.lat_lon_at, the
## one question the indicator asks). Heights are the source's as the tiles
## have them (above the source's zero), untouched by the frame.
func lat_lon_at(scene: Vector3) -> Dictionary:
	var ll := frame.lat_lon(scene.x, scene.z)
	return {"lat": ll[0], "lon": ll[1]}


# --- Placement and the re-base ----------------------------------------------------

## The frame's metres a base step (x east-west, z north-south; y 1): the
## shader's tiles_s.
static func scale_of(f: EarthFrame) -> Vector3:
	return Vector3(f.k_x / EarthFrame.CELL_STEPS, 1.0, f.k_z / EarthFrame.CELL_STEPS)


## Tile `addr`'s (level, i, j) north-west corner in whole base steps from the
## frame's origin (x east, z south), 64-bit from the address and the frame,
## the shorter way round the 180° line. A multiple of 2^13 (the frame's
## origin is a level-0 corner): exact in float32 to 2^37 steps, which the
## view never reaches (east-west at 84° a base step is about 1 mm: 2^37 of
## them are 130 000 km).
func steps_to(addr: Vector3i) -> Vector3:
	var side := int(EarthFrame.SIDE_CELLS[addr.x] * EarthFrame.CELL_STEPS)
	var kx := EarthFrame.wrap_diff(addr.y * side - frame.x0, EarthFrame.LON_STEPS)
	var kz := frame.y0 - (addr.z + 1) * side
	return Vector3(float(kx), 0.0, float(kz))


## How tile `t` decodes (Tiles3DBuild): in its own frame, base steps from its
## north-west corner (the source's sign and side; k 0, m 1).
func _placement(t: Dictionary) -> Dictionary:
	var p := source.steps(t.src, frame)
	if p.has("error"):
		return {"error": "%s: %s" % [t.key, p.error]}
	return {"sign": p.sign, "unit": p.unit, "side": p.side, "k": Vector3.ZERO, "m": Vector3.ONE}


## Tile `t`'s rectangle in its own frame: [0, 0, side, side] base steps.
func own_rect(t: Dictionary) -> Array:
	var side := float(int(EarthFrame.SIDE_CELLS[(t.addr as Vector3i).x] * EarthFrame.CELL_STEPS))
	return [0.0, 0.0, side, side]


## As WorldLoader's ("distance"), and "scale" when the frame's east-west
## scale against the focus's latitude is off by more than scale_bound_m over
## the draw distance; none while the focus is beyond the built band (no frame
## can be made there: the class doc).
func rebase_cause() -> String:
	if frame == null or _stopped:
		return ""
	var ll := frame.lat_lon(focus.x, focus.y)
	if EarthFrame.position_problem(ll[0], ll[1]) != "":
		return ""
	var why := super()
	if why == "" and frame.scale_error(ll[0]) * draw_m > scale_bound_m:
		why = "scale"
	return why


## The frame's east-west scale against the true one at scene position `p`'s
## latitude.
func scale_error_at(p: Vector3) -> float:
	if frame == null:
		return 0.0
	var q := to_place(p)
	return frame.scale_error(frame.lat_lon(q.x, q.z)[0])


## A new frame at the focus (WorldLoader._next_frame): its scale, the whole
## base steps every tile's offset changes by (Δ: the old origin less the new
## one east, the new less the old south), and the map of scene positions,
## s1 · (p / s0 + Δ) per axis in float64, rounded once (heights untouched):
## a tile point the old frame drew at p is drawn there by the new one.
func _next_frame() -> Dictionary:
	var ll := frame.lat_lon(focus.x, focus.y)
	var next := EarthFrame.scene_at(ll[0], ll[1])
	if next.error != "":
		return {"error": "a re-base to %.6f, %.6f: %s" % [ll[0], ll[1], next.error]}
	var s0 := tiles_s
	var s1 := scale_of(next)
	var dx := EarthFrame.wrap_diff(frame.x0 - next.x0, EarthFrame.LON_STEPS)
	var dz := next.y0 - frame.y0
	var carry := func(p: Vector3) -> Vector3:
		return Vector3(float(s1.x) * (float(p.x) / float(s0.x) + float(dx)), p.y, float(s1.z) * (float(p.z) / float(s0.z) + float(dz)))
	return {"frame": next, "s": s1, "shift": [dx, dz], "carry": carry}


func _frame_label() -> Variant:
	return [snappedf(frame.lat, 1e-7), snappedf(frame.lon, 1e-7)]


## The new frame: every rectangle made again in it, the focus carried.
func _adopt_frame(next: Dictionary, carry: Callable) -> void:
	frame = next.frame
	for key: String in tiles:
		var t: Dictionary = tiles[key]
		var a: Vector3i = t.addr
		t.rect = frame.rect_of(a.x, a.y, a.z)
	for code: String in cells:
		var col_row := EarthFrame.cell_of_id(code)
		cells[code].rect = frame.rect_of(2, col_row.x, col_row.y)
	for q: Dictionary in quarters:
		q.rect = q.l1.rect
	var f: Vector3 = carry.call(Vector3(focus.x, 0.0, focus.y))
	focus = Vector2(f.x, f.z)
	if _last_focus.is_finite():
		var lf: Vector3 = carry.call(Vector3(_last_focus.x, 0.0, _last_focus.y))
		_last_focus = Vector2(lf.x, lf.z)


func _walls_after_switch() -> void:
	_add_edges()


func _tile_extras() -> Array:
	return super() + unknown_quads.values()


func describe() -> Dictionary:
	var out := super()
	out.loader = "earth"
	out.world = source.kind if source != null else ""
	out.frame = [frame.lat, frame.lon] if frame != null else []
	out.rebase_m = rebase_m
	out.rebase_causes = rebase_causes
	out.forgotten = forgotten
	out.start = start_info.get("name", "")
	return out
