class_name WorldLoader
extends Node3D
## The streaming core of the one loader (EarthLoader over TilesLoader over
## this; docs/TILES3D_LOADER.md): tiles of the halving grid round a focus,
## the player or the car being driven. Levels 0 and 1 on quarters
## (sixteenths and quarters of a cell), 2 on cells, 3 on 2 × 2-cell blocks,
## 4 on 4 × 4. The tiles form a tree; each frame a part of the world is
## drawn by exactly one tile of it:
##
## - A level-4 block is wanted within the draw distance (`draw_m`).
## - A tile refines, its children wanted, when the focus (or where it will
##   be in LOOKAHEAD_S, a car held, a destination about to be moved to)
##   comes within its level's ring start (the level's `ring_m` × `ring_scale`),
##   and stops refining beyond it plus the finer level's hysteresis.
## - A refining tile stays drawn until every child is built; then all the
##   children show in the same frame. It stays loaded, hidden, so going back
##   is instant. A tile no tile wants any more is freed.
##
## Levels 0, 1 and 2 share every border point, so they meet without seams;
## levels 3 and 4 hang skirts. Only level 0 collides; walls stand along the
## sides of built cells with no built cell beyond (EDGE_LAYER, cars).
##
## A promised file that does not come (after the retries WorldFiles makes)
## is a failed tile: drawn as a red box, listed in `failures`, never read as
## empty ground or sea.
##
## Builds are cut into steps (parse; mesh; collision; buildings and
## barriers), as many a frame as fit in BUILD_BUDGET_MS (at least one), and a
## tile counts as built only after its last step.
##
## Frames (docs/TILES3D_LOADER.md, Moving origin). The bookkeeping (rects,
## cells, quarters, `focus`) and the scene are one frame (EarthLoader: an
## EarthFrame; origin_x and origin_z stay 0). Every drawn or colliding node
## keeps its own numbers in its tile's frame, as the format decodes them
## (base steps east and south of the tile's north-west corner, metres up),
## and is placed in the scene by its tile's address (tile_node): its tile's
## corner in whole base steps from the frame's origin (steps_to, 64-bit) and
## the frame's metres a base step (`tiles_s`): the node's transform
## (tile_xform; the tile shader reads the corner back from it, exact, and
## the global tiles_s: tile.gdshaderinc), which serves culling and collision
## too.
## With `rebase_m` set, a focus farther than that from the origin moves it
## (_switch, first of the physics tick that finds it so): a new frame, every
## tile node placed again by its address in it, the edge walls made again,
## and every node in the group MOVES_WITH_FRAME (the player, the cars)
## carried to the new frame. Nothing is rebuilt: every tile's offset changes
## by the same whole base steps and the scale is the frame's, so a vertex two
## tiles share stays on the same bits in both, before and after.
## Every physics body outside the loader must have moved with it, else the
## place stops naming it. The switch's map from old scene positions to new
## ones (`carry`, a Callable Vector3 -> Vector3: EarthLoader._next_frame) is
## what the signals hand on; every listener carries the positions it holds
## with it.

signal ground_ready
signal loaded
## The place stopped (`_refuse`): a refused start (TilesLoader), or a
## level-0 tile that will not come (_stop_place), while loading or after.
## `why` names what and why (also the last entry of `failures`, logged as
## an error). main.gd holds the cars and the player and shows it.
signal failed(why: String)
## A re-base is switching now: scene positions are about to be carried to
## the new frame by `carry` (Callable: an old scene position in, its new one
## out; the class doc). Emitted before anything moves.
signal switching(carry: Callable)
## A re-base has switched: every scene position (the shared value, the tile
## nodes, walls, the nodes in MOVES_WITH_FRAME) carried by `carry`; positions
## held elsewhere are carried by it too (main.gd's _frame_changed).
signal frame_changed(carry: Callable)

## Nodes that move with a re-base (the player, the cars): a node with a
## `carry_frame(carry)` method carries every position it owns by the map (a
## car: its bodies, joints and safe point), any other Node3D is put where
## `carry` takes its position.
const MOVES_WITH_FRAME := "moves_with_frame"
## The largest origin (m, either axis): far beyond any place of format 2 (its
## grid positions reach 131 km from the place origin); a re-base beyond it is
## refused. Origins are 64-bit ints (GDScript int) in [-2^20, 2^20]: no
## arithmetic on them can overflow (their sums stay below 2^22).
const MAX_ORIGIN_M := 1 << 20

const WORLD_LAYER := 1
const WATER_LAYER := 1 << 4
## Walls along the outer edge of the data: there is no ground to collide
## with past it. Cars collide with them.
const EDGE_LAYER := 1 << 3
## Walls where a full cell meets a context cell: the player collides too.
const CONTEXT_LAYER := 1 << 5
## An edge wall follows the ground along its stretch of the edge: from
## EDGE_BELOW_M under the lowest ground there to EDGE_WALL_M over the
## highest (the heights the wall had over and under the water level).
const EDGE_WALL_M := 40.0
const EDGE_BELOW_M := 20.0
## A vertex of a level-0 tile's ground this near a side of its rectangle lies on it.
const EDGE_ON_M := 0.05
## How far ahead along its velocity the focus is also looked at (seconds).
const LOOKAHEAD_S := 2.0
## Build steps stop after this much time a frame (ms); one step always runs.
const BUILD_BUDGET_MS := 4.0
## Desires are recomputed when the focus has moved this far, or every
## UPDATE_S seconds, and after any tile is built.
const UPDATE_M := 4.0
const UPDATE_S := 0.25
## A car moving faster than this (m/s) holds the quarter under it.
const MOVING_MPS := 0.5
## Keep coarse coverage ahead at distance, but never delay the siblings
## needed to replace a parent under the player.
const LEVEL_BIAS := [0.0, 300.0, 200.0, 120.0, 0.0, 0.0]

## The terrain material marks unknown ground in the build. The player
## sets its display colour before loading tiles. Use --unknown-ground=ff00ff
## for the diagnostic colour. The terrain key never receives a level tint.
const UNKNOWN_GROUND := Color(1.0, 0.0, 1.0)
## The materials by name, read once from game/materials.json, the one table
## of the game's colours, roughness and metallic (the build writes the same
## into each tile, docs/TILES3D_FORMAT.md, Materials): {name: {colour,
## roughness, metallic}}. A table that does not read is said loudly and is
## empty (every tile then refuses its materials by name). `terrain` is
## unknown ground (UNKNOWN_GROUND, magenta); `piece` white: pieces carry
## their own colours per vertex (docs/PIECES.md).
static var MATERIALS: Dictionary = read_materials("res://materials.json")
## Each material's colour (MATERIALS'), by name.
static var COLORS: Dictionary = _colours_of(MATERIALS)
## The swatch texture library (docs/LOOKS.md, Textures), read once from
## SWATCH_DIR: {swatch id: {tile_m, roughness_mean, basecolor, normal,
## roughness (Texture2D)}}. A set that does not read whole is said loudly
## (SWATCHES FAILED) and the library is empty: every tile naming a swatch
## material is then refused by name, never drawn in another way.
const SWATCH_DIR := "res://textures/swatches"
const SWATCH_MAPS := ["basecolor", "normal", "roughness"]
static var SWATCHES: Dictionary = {} if RunOptions.hosted(RunOptions.value("world-file")) else read_swatches(SWATCH_DIR)
## A textured swatch's tile material name (pipeline/lib/swatch-library.mjs swatchMaterial).
const SWATCH_PREFIX := "swatch_"


## The materials table at `path` (game/materials.json's form), or {} with
## the reason pushed as an error: a missing or malformed table, a material
## without a colour of three numbers in [0, 1] or roughness and metallic in
## [0, 1], `terrain` not UNKNOWN_GROUND.
static func read_materials(path: String) -> Dictionary:
	var why := ""
	var out := {}
	var res: Resource = load(path) if ResourceLoader.exists(path) else null
	var data: Variant = (res as JSON).data if res is JSON else null
	if not data is Dictionary or data.get("format") != "worldkit/materials" or data.get("version") != 1.0 or not data.get("materials") is Dictionary:
		why = "not a worldkit/materials table of version 1"
	else:
		for name: String in data.materials:
			var m: Variant = data.materials[name]
			var c: Variant = m.get("colour") if m is Dictionary else null
			var ok: bool = c is Array and c.size() == 3 and m.get("roughness") is float and m.get("metallic") is float
			if ok:
				for v: Variant in c + [m.roughness, m.metallic]:
					ok = ok and v is float and v >= 0.0 and v <= 1.0
			if not ok:
				why = "material %s: not a colour of three numbers in [0, 1] with roughness and metallic in [0, 1]" % name
				break
			out[name] = {"colour": Color(c[0], c[1], c[2]), "roughness": float(m.roughness), "metallic": float(m.metallic)}
			# A material drawn in a swatch's texture set (building: massing.default).
			if m.has("swatch"):
				if not m.swatch is String or m.swatch == "":
					why = "material %s: swatch %s is not a swatch id" % [name, m.swatch]
					break
				out[name].swatch = m.swatch
		if why == "" and out.get("terrain", {}).get("colour") != UNKNOWN_GROUND:
			why = "terrain (unknown ground) is not magenta"
	if why != "":
		push_error("MATERIALS FAILED: %s: %s" % [path, why])
		return {}
	return out


## The swatch library under `dir` (game/textures/swatches: one folder per
## swatch with basecolor.png, normal.png, roughness.png and texture.json
## {format worldkit/swatch-texture, version 1, swatch, tile_m,
## roughness_mean}), or {} with the reason pushed as an error: a folder
## with a map missing or not loading, a texture.json that does not name its
## folder's swatch, a tile size or a roughness mean in [0, 1].
static func read_swatches(dir: String) -> Dictionary:
	var out := {}
	var why := ""
	var ids := DirAccess.get_directories_at(dir)
	if ids.is_empty():
		why = "no swatch folder"
	for id: String in ids:
		var at := dir.path_join(id)
		var res: Resource = load(at.path_join("texture.json")) if ResourceLoader.exists(at.path_join("texture.json")) else null
		var t: Variant = (res as JSON).data if res is JSON else null
		if not t is Dictionary or t.get("format") != "worldkit/swatch-texture" or t.get("version") != 1.0:
			why = "%s: no texture.json of worldkit/swatch-texture version 1" % at
			break
		if t.get("swatch") != id:
			why = "%s/texture.json: names swatch %s, not %s" % [at, t.get("swatch"), id]
			break
		if not t.get("tile_m") is float or float(t.tile_m) <= 0.0 or not t.get("roughness_mean") is float or float(t.roughness_mean) < 0.0 or float(t.roughness_mean) > 1.0:
			why = "%s/texture.json: tile_m %s or roughness_mean %s is not a size in metres and a roughness in [0, 1]" % [at, t.get("tile_m"), t.get("roughness_mean")]
			break
		var set := {"tile_m": float(t.tile_m), "roughness_mean": float(t.roughness_mean)}
		for map: String in SWATCH_MAPS:
			var path := at.path_join(map + ".png")
			var tex: Variant = load(path) if ResourceLoader.exists(path) else null
			if not tex is Texture2D:
				why = "%s: %s.png does not load as a texture" % [at, map]
				break
			set[map] = tex
		if why != "":
			break
		out[id] = set
	if why != "":
		push_error("SWATCHES FAILED: %s: %s" % [dir, why])
		return {}
	return out


## The swatch set a material of `key` is drawn in ({} for a flat material):
## a swatch material's own (swatch_<id>), or a table material's named swatch
## (building: massing.default).
static func swatch_of(key: String) -> Dictionary:
	if key.begins_with(SWATCH_PREFIX):
		return SWATCHES.get(key.trim_prefix(SWATCH_PREFIX), {})
	if MATERIALS.get(key, {}).has("swatch"):
		return SWATCHES.get(MATERIALS[key].swatch, {})
	return {}


static func _colours_of(materials: Dictionary) -> Dictionary:
	var out := {}
	for name: String in materials:
		out[name] = materials[name].colour
	return out
const LAND := ["terrain", "area_basin", "area_grass", "area_landuse", "area_leisure", "area_park", "area_paved", "area_sand", "area_water", "area_wood", "road_vehicle", "road_pedestrian", "skirt"]
## The level of a context part (its own material set and tint).
const CONTEXT := 5
## The debug tint by level (the viewer's "tint levels" colours, squared when
## applied): 0 as it is, 1 blue, 2 orange, 3 pink, 4 green, context violet.
## Materials the tint leaves alone: open water and water areas, and unknown
## ground (UNKNOWN_GROUND: tinted, it would read as another colour per level).
const UNTINTED := ["water", "area_water", "terrain"]
const TINTS := [Color.WHITE, Color("8fc4ff"), Color("ffb070"), Color("ff80d8"), Color("9ae69a"), Color("b9a0ff")]
## The tile-state view's colours.
const STATE_COLORS := {"wanted": Color(0.6, 0.6, 0.6), "loading": Color(1.0, 0.85, 0.2), "hidden": Color(0.35, 0.55, 1.0), "visible": Color(0.3, 0.85, 0.35), "failed": Color(1.0, 0.1, 0.1)}

## The colour unknown ground is drawn in (COLORS' `terrain`, and the
## Earth's cells with no tiles): UNKNOWN_GROUND unless set_unknown_ground
## sets another (its materials are made with the loader, in magenta).
var unknown_ground := UNKNOWN_GROUND
var files: WorldFiles
## world.json, with `drive_legs` once load_drive_legs() has run.
var index: Dictionary
## The world's water (WorldSource: has_water, water_level). Not where a fall
## is measured from: that is the tiles' (floor_under).
var has_water := true
var water_level := 0.0
var ground: StaticBody3D
var records: Node3D
var record_rids: Array[RID] = []
var water: StaticBody3D
var edges: Node3D
## Where to load around: from `focus_of` every frame when set (the game's
## player or car), else as set (tests).
var focus := Vector2.ZERO
var focus_of: Callable
## The focus's velocity (m/s, x and z), from its movement.
var velocity := Vector2.ZERO
## More places to load around at full detail (a destination the player is
## about to be moved to: main.gd's teleports), scene frame. The caller's
## alone: it sets them, clears them and moves them at a re-base
## (frame_changed); the loader only reads them.
var sources: Array[Vector2] = []
## The cars (Car nodes): one driven or moving holds the quarter under it; a
## parked one on a quarter without level 0 is frozen.
var cars: Array = []
## Cells drawn at level 1 at most (`--force-level1=<code>,...`).
var force_level1: PackedStringArray = []
## Level-0 tiles a full cell has: 16 sixteenths in the Earth world
## (EarthLoader.start sets it; 4 here is only the default before that).
var parts_per_cell := 4
## Runtime distances: the draw distance (x4 blocks wanted within it; the
## haze closes there) and a scale on every level's ring start.
var draw_m := 10000.0
var ring_scale := 1.0
## The draw distance's range (main.gd: `--draw=` and the distance keys are
## clamped to it).
const DRAW_MIN_M := 500.0
const DRAW_MAX_M := 40000.0
## Per level from world.json: where it starts, its hysteresis.
var ring_m: Array[float] = [0.0, 160.0, 450.0, 900.0, 1800.0]
var hysteresis_m: Array[float] = [60.0, 60.0, 110.0, 220.0, 440.0]
## Quarters known (from loaded block indexes): {id, name, cell, rect
## [min_x, min_z, max_x, max_z], l0, l1 (their tile nodes), dist, shown}.
var quarters: Array = []
## Whether the start is round the car start (start() without `at`): then
## the car start must lie in a level-0 tile (_start_problem).
var _check_start := true
## The place has stopped (_refuse): nothing more is refused or emitted.
var _stopped := false
## Every tile node by key "<id>@<level>" ("<x4>@5" for a context part):
## {key, id, level, kind, rect, file (its entry), state ("" | "wanted" |
## "fetching" | "arrived" | "building" | "built" | "failed"), parent,
## children (keys, or null until the block index is in), dist, visited,
## refining, shown, nodes}.
var tiles := {}
## Cells by code: {kind: "full" | "context", rect}.
var cells := {}
## The outer edge of the full data: [a, b] (x, z) per full cell's side.
var outer_sides: Array = []
## The same per full cell: {code: [[side, kind beyond], ...]}, side 0 x min,
## 1 x max, 2 z min, 3 z max (_side_of).
var _outer := {}
## Files fetched and their bytes, files dropped on arrival, tiles unloaded and
## built per level (5: context) with their build times (ms), the longest
## build work in one frame and the longest single step; level-0 tiles
## requested, and those let go again before they were ever drawn, by the state
## they had got to (a fetch or a build spent on a tile nobody saw).
var stats := {"files": 0, "bytes": 0, "dropped": 0, "unloaded": [0, 0, 0, 0, 0, 0], "built": [0, 0, 0, 0, 0, 0], "build_ms": [0.0, 0.0, 0.0, 0.0, 0.0, 0.0],
	"max_build_ms": [0.0, 0.0, 0.0, 0.0, 0.0, 0.0], "max_frame_build_ms": 0.0, "max_step_ms": 0.0,
	"l0_requested": 0, "l0_unseen": {"wanted": 0, "fetching": 0, "arrived": 0, "building": 0, "built": 0}}
## Files that failed to load (tiles, block indexes, coverage).
var failures: Array[String] = []
## Per level-0 build (the last 400): {name, bytes, triangles, collision_triangles, parse_ms, mesh_ms, shape_ms, records_ms, total_ms}.
var quarter_times: Array = []
var first_ground_ms := 0.0
var ground_ready_ms := 0.0
var all_built_ms := 0.0
## Per frame until everything wanted at the start is in: [frame ms, physics ms, state].
var load_frames: Array = []
## The level tint (set_tint) and the tile-state view (set_state_view).
var tint := false
var state_view := false

var _materials := {}
var _pending: Array = [] # fetches not yet handed to `files`
var _jobs: Array = [] # builds under way: {tile, bytes, step, ...}
var _t_start := 0
var _state := "idle"
var _last_focus := Vector2.INF
var _last_focus_t := 0.0
var _since_update := 0.0
var _stamp := 0
var _dirty := false
var _failed_boxes := {}
var _state_overlay: Control

## The scene's origin in the place frame (whole metres; see the class doc).
var origin_x := 0
var origin_z := 0
## Re-base when the focus is farther than this from the origin (m); 0: never.
var rebase_m := 0.0
## Re-bases switched, by cause (rebase_cause; EarthLoader adds "scale").
var rebase_causes := {"distance": 0, "scale": 0}
## Per switch: {from, to (the frames' labels), cause, tiles (tiles moved),
## nodes (transforms set), frame (physics frame), switch_ms, parts (ms per
## part), shift (the tiles' offsets' change, whole base steps x and z), s
## (tiles_s after it)}.
var rebases: Array = []
## The frame's metres a base step (x east-west, z north-south; y 1: heights
## are metres), as float32, the very numbers the shader global holds
## (tile.gdshaderinc; project.godot [shader_globals] tiles_s).
var tiles_s := Vector3.ONE
const TILES_S := &"tiles_s"
const GLASS := ["glass", "glass_clear"]
const TILE_GLASS := preload("res://shaders/tile_glass.gdshader")
const TILE_LIT := preload("res://shaders/tile_lit.gdshader")
const TILE_BACK := preload("res://shaders/tile_back.gdshader")


func _init() -> void:
	ground = StaticBody3D.new()
	ground.name = "Ground"
	ground.collision_layer = WORLD_LAYER
	ground.collision_mask = 0
	add_child(ground)
	records = Node3D.new()
	records.name = "Records"
	add_child(records)
	water = StaticBody3D.new()
	water.name = "Water"
	water.collision_layer = WATER_LAYER
	water.collision_mask = 0
	add_child(water)
	edges = Node3D.new()
	edges.name = "Edges"
	add_child(edges)
	for set in CONTEXT + 1:
		_materials[set] = {}
		for key: String in COLORS:
			if MATERIALS[key].has("swatch") and swatch_of(key).is_empty():
				# A table material whose swatch has no set is not made: tiles
				# naming it are refused (the library said why, loudly).
				continue
			if key in GLASS:
				_materials[set][key] = _pane(key)
				continue
			_materials[set][key] = _pinked(tile_material(albedo_of(key), MATERIALS[key].roughness, key == "piece", swatch_of(key)), key)
		for id: String in SWATCHES:
			_materials[set][SWATCH_PREFIX + id] = tile_material(Color.WHITE, SWATCHES[id].roughness_mean, false, SWATCHES[id])
	# This loader's scale in the shader global (another loader before it may
	# have left its own there).
	_push_scale()
	set_process(false)
	# Before every other node's physics step code: a switch moves bodies
	# before anything reads or drives them this tick.
	process_physics_priority = -1000


## The start to use by name (main.gd's --start), set before start(); empty:
## the world's first.
var start_cell := ""


func _process(delta: float) -> void:
	if _state == "idle":
		return
	if _state != "streaming":
		load_frames.append([snappedf(delta * 1000.0, 0.01), snappedf(Performance.get_monitor(Performance.TIME_PHYSICS_PROCESS) * 1000.0, 0.01), _state])
	_read_focus()
	# A frame about to be left (the focus past rebase_m, as after a jump of
	# the car or the player to a far point): nothing selected or built in it,
	# the next physics tick switches first (_physics_process). Built here, a
	# tile or unknown quad at the far focus would be drawn a frame at a large
	# float32 position, off by up to half its spacing there (measured: 2.6 mm
	# at 110 km, long_drive_test jump).
	if _state == "streaming" and rebase_cause() != "":
		return
	_since_update += delta
	if _since_update >= UPDATE_S or focus.distance_to(_last_focus) >= UPDATE_M or _dirty:
		_update()
	_feed()
	_build()
	if _dirty:
		_update()
	if state_view and _state_overlay != null:
		_state_overlay.queue_redraw()
	if _state == "loading" and ground_ready_ms > 0.0 and _settled():
		all_built_ms = (Time.get_ticks_usec() - _t_start) / 1000.0
		_state = "settling"
	elif _state == "settling" and load_frames.filter(func(f: Array) -> bool: return f[2] == "settling").size() >= 4:
		_state = "streaming"
		loaded.emit()


func is_loaded() -> bool:
	return _state == "streaming"


# --- Coverage ----------------------------------------------------------------

## A latitude clipped to [-90, 90] (degrees).
static func clip_lat(lat: float) -> float:
	return clampf(lat, -90.0, 90.0)


## A longitude wrapped into [-180, 180) (degrees); one already inside is
## returned as it is (no rounding).
static func wrap_lon(lon: float) -> float:
	return lon if lon >= -180.0 and lon < 180.0 else fposmod(lon + 180.0, 360.0) - 180.0


## {lat, lon} (degrees, 64-bit) of a scene-frame point (EarthLoader's, by its frame).
func lat_lon_at(_scene: Vector3) -> Dictionary:
	return {}


## Makes the tiles wanted round `p` (EarthLoader's: the level-4 blocks
## within the draw distance).
func _want_areas(_p: Vector2) -> void:
	pass


func _tile(key: String, id: String, level: int, rect: Array, entry: Variant, parent: String) -> Dictionary:
	if tiles.has(key):
		return tiles[key]
	var t := {"key": key, "id": id, "level": level, "rect": rect, "file": entry, "state": "", "parent": parent,
		"children": null, "dist": INF, "visited": -1, "refining": false, "shown": false, "nodes": [], "generation": 0}
	tiles[key] = t
	return t


# --- Choosing ------------------------------------------------------------------

## Ring start of `level` (where it begins to be drawn), scaled.
func ring_of(level: int) -> float:
	return ring_m[level] * ring_scale


func _update() -> void:
	_dirty = false
	_since_update = 0.0
	var now := Time.get_ticks_msec() / 1000.0
	if _last_focus.is_finite() and now > _last_focus_t:
		var moved := (focus - _last_focus) / (now - _last_focus_t)
		# A jump (a teleport, a reset) is not travel.
		velocity = moved if moved.length() < 120.0 else Vector2.ZERO
	_last_focus = focus
	_last_focus_t = now
	_stamp += 1
	_want_areas(focus)
	var places := _sources_in_place()
	for p in places:
		_want_areas(p)
	# Where tiles refine: the focus, where it will be, held cars, sources.
	var held: Array[Vector2] = [focus]
	for car: Car in cars:
		var p := car.body.global_position
		if not car.body.freeze and (car.occupied or car.body.linear_velocity.length() > MOVING_MPS):
			held.append(Vector2(p.x + origin_x, p.z + origin_z))
	held.append_array(places)
	var points: Array[Vector2] = held.duplicate()
	points.append(focus + velocity * LOOKAHEAD_S)
	for key: String in tiles.keys():
		var t: Dictionary = tiles[key]
		if t.level < 4:
			continue
		t.dist = _dist(t.rect, points)
		if not (t.dist < draw_m or (t.state != "" and t.dist < draw_m + hysteresis_m[4])):
			continue
		if t.level == CONTEXT:
			t.visited = _stamp
			_request(t)
			_set_shown(t, t.state == "built")
		else:
			_visit(t, true, points, held)
	# Free what no tile wants any more.
	for key: String in tiles:
		var t: Dictionary = tiles[key]
		if t.visited != _stamp and t.state != "":
			_unload(t)
	_pending = _pending.filter(func(job: Dictionary) -> bool: return job.tile.state == "wanted")
	for job: Dictionary in _pending:
		job.priority = _priority(job)
	_pending.sort_custom(func(a: Dictionary, b: Dictionary) -> bool: return a.priority < b.priority)
	for q: Dictionary in quarters:
		q.dist = _dist(q.rect, [focus])
		q.shown = 0 if q.l0.shown else 1 if q.l1.shown else -1
	_freeze_cars()


## Visits a tile: requests it, decides whether it refines and what draws.
## can_draw: its parent leaves this part of the place to it.
func _visit(t: Dictionary, can_draw: bool, points: Array[Vector2], held: Array[Vector2]) -> void:
	t.visited = _stamp
	t.dist = _dist(t.rect, points)
	_request(t)
	var level: int = t.level
	var refine := false
	if level > 0:
		refine = _refines(t)
		for p in held:
			refine = refine or _dist(t.rect, [p]) == 0.0
		if level == 1 and force_level1.has(cell_of_tile(t)):
			refine = false
	# A tile not built whose children all are keeps them drawn.
	if not refine and t.state != "built" and t.children != null and not t.children.is_empty():
		var all_built := true
		for k: String in t.children:
			all_built = all_built and tiles[k].state == "built"
		refine = all_built
	t.refining = refine
	var kids: Array = []
	if refine:
		if t.children == null:
			_request_block(t)
		if t.children != null:
			for k: String in t.children:
				kids.append(tiles[k])
	var kids_ready := not kids.is_empty()
	for kid: Dictionary in kids:
		kids_ready = kids_ready and kid.state == "built"
	for kid: Dictionary in kids:
		_visit(kid, can_draw and kids_ready, points, held)
	_set_shown(t, can_draw and not kids_ready and t.state == "built")


## Whether a tile (level above 0) refines by the focus's distance: within its
## level's ring start, or still refining within it plus the finer level's
## hysteresis. TilesLoader decides by the tile's geometric error instead.
func _refines(t: Dictionary) -> bool:
	var level: int = t.level
	return t.dist < ring_of(level) or (t.refining and t.dist < ring_of(level) + hysteresis_m[level - 1])


func _set_shown(t: Dictionary, show: bool) -> void:
	if t.shown == show:
		return
	t.shown = show
	t.seen = t.get("seen", false) or show
	for node: Node in t.nodes:
		if node is Node3D:
			(node as Node3D).visible = show


func _request(t: Dictionary) -> void:
	if t.state != "":
		return
	if t.file == null:
		_tile_failed(t, "%s: no file in its index" % t.key)
		return
	t.state = "wanted"
	if t.level == 0:
		stats.l0_requested += 1
	if t.file.has("open_water"):
		t.state = "arrived"
		_jobs.append({"tile": t, "bytes": PackedByteArray(), "step": 0})
		return
	_pending.append({"tile": t, "path": files.cell_file(t.file.file), "priority": 0.0})


## A refining tile's children made (EarthLoader's: from the source).
func _request_block(_t: Dictionary) -> void:
	pass


func _priority(job: Dictionary) -> float:
	var ahead := focus + velocity * LOOKAHEAD_S
	var t: Dictionary = job.tile
	var here := _dist(t.rect, [focus])
	var distance := minf(here, _dist(t.rect, [ahead]))
	if here == 0.0:
		return -100.0 + t.level
	# A refinement is visible only when every sibling is built. This also
	# gives ancestors of the visible group priority over distant scenery.
	if tiles.has(t.parent) and _dist(tiles[t.parent].rect, [focus]) == 0.0:
		return -80.0 + t.level
	# A pending move holds a second collision ring until it is safe to land.
	if t.level == 0 and not sources.is_empty() and _dist(t.rect, _sources_in_place()) < ring_of(1):
		return -60.0
	var camera := get_viewport().get_camera_3d() if is_inside_tree() else null
	var behind := 0.0
	if camera != null:
		var dir := -camera.global_transform.basis.z
		var r: Array = t.rect
		# The support corner furthest forward: never penalize a rectangle
		# straddling the camera plane, or an overhead view.
		var corner := Vector2(r[2] if dir.x > 0 else r[0], r[3] if dir.z > 0 else r[1])
		var eye := Vector2(camera.global_position.x + origin_x, camera.global_position.z + origin_z)
		if Vector2(dir.x, dir.z).dot(corner - eye) < -1.0:
			behind = 160.0
	return distance + behind + LEVEL_BIAS[t.level]


## Hands pending fetches to `files` while it has room.
func _feed() -> void:
	while not _pending.is_empty() and files.busy() < WorldFiles.IN_FLIGHT:
		var job: Dictionary = _pending.pop_front()
		var t: Dictionary = job.tile
		t.state = "fetching"
		var generation: int = t.generation
		files.queue(job.path, func(bytes: PackedByteArray) -> void:
			_count(bytes)
			if t.state != "fetching" or t.generation != generation:
				stats.dropped += 1
				return
			t.state = "arrived"
			_jobs.append({"tile": t, "bytes": bytes, "step": 0, "read": files.last_read()}),
			func() -> void:
				if t.state != "fetching" or t.generation != generation:
					return
				_tile_failed(t, "%s: did not arrive (%s)%s" % [t.key, job.path, files.reason(job.path)])
				_dirty = true)


func _count(bytes: PackedByteArray) -> void:
	stats.files += 1
	stats.bytes += bytes.size()


# --- Building --------------------------------------------------------------------

## Runs build steps, the most wanted tile first, until BUILD_BUDGET_MS (at
## least one step a frame).
func _build() -> void:
	if not _jobs.is_empty():
		var live := []
		for job: Dictionary in _jobs:
			if job.tile.state == "arrived" or job.tile.state == "building":
				live.append(job)
			else:
				_drop_job(job)
		_jobs = live
		for job: Dictionary in _jobs:
			job.priority = _priority(job)
		_jobs.sort_custom(func(a: Dictionary, b: Dictionary) -> bool: return a.priority < b.priority)
		var t0 := Time.get_ticks_usec()
		while not _jobs.is_empty():
			var job: Dictionary = _jobs[0]
			var t1 := Time.get_ticks_usec()
			job.tile.state = "building"
			var done := _step(job)
			var ms := (Time.get_ticks_usec() - t1) / 1000.0
			job.ms = float(job.get("ms", 0.0)) + ms
			job.max_step_ms = maxf(float(job.get("max_step_ms", 0.0)), ms)
			job.steps = int(job.get("steps", 0)) + 1
			stats.max_step_ms = maxf(stats.max_step_ms, ms)
			if not done and job.ms > WorldFiles.BUILD_LIMIT_S * 1000.0:
				_jobs.pop_front()
				_build_failed(job, "its build did not finish within %.0f s of build time" % WorldFiles.BUILD_LIMIT_S)
				_dirty = true
				continue
			if done:
				_jobs.pop_front()
				var t: Dictionary = job.tile
				# A tile whose file the reader refused (_step) stays failed (or,
				# TilesLoader, is fetched again): only one still building is built.
				if t.state == "building":
					t.state = "built"
					stats.built[t.level] += 1
					stats.build_ms[t.level] += job.ms
					stats.max_build_ms[t.level] = maxf(stats.max_build_ms[t.level], job.ms)
					if t.level == 0 and first_ground_ms == 0.0:
						first_ground_ms = (Time.get_ticks_usec() - _t_start) / 1000.0
				_dirty = true
			if (Time.get_ticks_usec() - t0) / 1000.0 > BUILD_BUDGET_MS:
				break
		stats.max_frame_build_ms = maxf(stats.max_frame_build_ms, (Time.get_ticks_usec() - t0) / 1000.0)
	if ground_ready_ms == 0.0 and _state == "loading" and ring_ready():
		# The level-0 tiles round the start are known now (in both loaders).
		var outside := _start_problem() if _check_start else ""
		if outside != "":
			_stop_place(outside)
			return
		ground_ready_ms = (Time.get_ticks_usec() - _t_start) / 1000.0
		ground_ready.emit()


## Where the car start lies must be a level-0 tile ("" when it is): else the
## car and the player would be put over nothing. Both loaders check it once
## the tiles round the start are known (TilesLoader at once, from tileset.json).
func _start_problem() -> String:
	var p: Array = index.car_start.position
	for q: Dictionary in quarters:
		var r: Array = q.rect
		if p[0] >= float(r[0]) and p[0] <= float(r[2]) and p[2] >= float(r[1]) and p[2] <= float(r[3]):
			return ""
	return "the car start (%.1f, %.1f, %.1f) lies in no level-0 tile, so the car and the player would be put over nothing" % [p[0], p[1], p[2]]


## One step of a tile's build, true after the last: TilesLoader's (Tiles3DBuild).
func _step(_job: Dictionary) -> bool:
	push_error("WorldLoader._step: only TilesLoader builds tiles")
	return true


## A tile freed: its nodes out of the world at once (_discard; a body left in
## the tree until the frame's end would still collide, and be met by the
## physics code that runs after this, even at a switch), its walls made again.
func _unload(t: Dictionary) -> void:
	for node: Node in t.nodes:
		if node is StaticBody3D and node.has_meta(STREET_OBJECT):
			record_rids.erase((node as StaticBody3D).get_rid())
		_discard(node)
	if t.has("edge_heights"):
		t.erase("edge_heights")
		_add_walls()
	if t.get("body") != null:
		record_rids.erase(t.body.get_rid())
	if t.state == "built":
		stats.unloaded[t.level] += 1
	if t.level == 0 and not t.get("seen", false) and (stats.l0_unseen as Dictionary).has(t.state):
		stats.l0_unseen[t.state] += 1
	t.seen = false
	if _failed_boxes.has(t.key):
		_discard(_failed_boxes[t.key])
		_failed_boxes.erase(t.key)
	t.nodes = []
	t.erase("body")
	t.erase("decoded")
	t.erase("low")
	t.state = ""
	t.shown = false
	t.refining = false
	t.generation += 1


## A tile whose build did not finish within WorldFiles.BUILD_LIMIT_S: failed
## as one that did not arrive (TilesLoader frees what it placed).
func _build_failed(job: Dictionary, why: String) -> void:
	_tile_failed(job.tile, "%s: %s" % [job.tile.key, why])


## A tile that will not come (no file, did not arrive, refused), in both
## loaders: failed, a red box over it. A level-0 tile stops the place
## (_stop_place); a tile of another level is logged as an error and
## listed in `failures` (`what`: its key and why), and the place goes on,
## its parent drawn there.
func _tile_failed(t: Dictionary, what: String) -> void:
	t.state = "failed"
	_show_failed(t)
	if t.level == 0:
		_stop_place("a level-0 tile failed, so there is no ground or collision under it: %s" % what)
		return
	failures.append(what)
	push_error("%s: tile failed: %s" % [_name(), what])


## The one rule for what the place cannot go on without (a level-0 tile) that
## will not come
## (owner, 2026-11-21: "these need to fail loudly for now"): the place
## stops, while loading and after. Whether a failure while playing should
## stop it is the owner's open question; a different rule changes this
## function only.
func _stop_place(what: String) -> void:
	if _state == "streaming":
		_refuse("while playing, %s" % what)
	else:
		_refuse("the place did not load: %s" % what)


## A place that cannot go on (a refused start, a level-0 tile that will not
## come): the error logged and printed and listed in `failures`, the loader
## stopped, `failed` emitted once (not an assert: those are stripped from
## release exports). Later calls do nothing.
func _refuse(why: String) -> void:
	# Once stopped, stopped: the first reason stays the one given and shown.
	if _stopped:
		return
	_stopped = true
	push_error("%s: %s" % [_name(), why])
	printerr("TILES FAILED: " + why)
	failures.append(why)
	_state = "idle"
	failed.emit(why)
	# Nothing will load: a headless run with --quit ends instead of waiting.
	if RunOptions.flag("quit") and is_inside_tree():
		get_tree().quit(3)


func _name() -> String:
	return "WorldLoader"


## A failed tile: a red box over its rectangle round the start's height, so the
## failure cannot be missed (and a line in the debug text: `failures`).
func _show_failed(t: Dictionary) -> void:
	if _failed_boxes.has(t.key):
		return
	var r: Array = t.rect
	var box := BoxMesh.new()
	box.size = Vector3(float(r[2]) - float(r[0]), 30.0, float(r[3]) - float(r[1]))
	var material := StandardMaterial3D.new()
	material.albedo_color = Color(1.0, 0.0, 0.0, 0.5)
	material.transparency = BaseMaterial3D.TRANSPARENCY_ALPHA
	material.shading_mode = BaseMaterial3D.SHADING_MODE_UNSHADED
	box.material = material
	var instance := MeshInstance3D.new()
	instance.gi_mode = GeometryInstance3D.GI_MODE_DISABLED
	instance.name = "Failed_" + str(t.id)
	instance.mesh = box
	instance.set_meta("tile", t.key)
	_place_failed_box(instance)
	add_child(instance)
	_failed_boxes[t.key] = instance


func _place_failed_box(box: MeshInstance3D) -> void:
	var t: Variant = tiles.get(str(box.get_meta("tile")))
	if t == null:
		return
	var r: Array = t.rect
	box.position = Vector3((float(r[0]) + float(r[2])) * 0.5 - origin_x, float(index.car_start.position[1]), (float(r[1]) + float(r[3])) * 0.5 - origin_z)


# --- Moving origin (re-base) -------------------------------------------------------

## A place-frame point in the scene frame, and back (heights are the same).
func to_scene(p: Vector3) -> Vector3:
	return Vector3(p.x - origin_x, p.y, p.z - origin_z)


func to_place(p: Vector3) -> Vector3:
	return Vector3(p.x + origin_x, p.y, p.z + origin_z)


## `sources` (scene frame) in the place frame.
func _sources_in_place() -> Array[Vector2]:
	var out: Array[Vector2] = []
	for p in sources:
		out.append(Vector2(p.x + origin_x, p.y + origin_z))
	return out


## The meta a node keeps its tile's address in (tile_node): Vector3i(level,
## i, j), the tile whose north-west corner its own numbers are about.
const TILE_AT := &"tile_at"
## A node's own transform after its tile corner's (tile_node's `local`).
const TILE_LOCAL := &"tile_local"


## The scale into the shader global (every tile material reads it: the
## tiles drawn by it from the next frame on).
func _push_scale() -> void:
	RenderingServer.global_shader_parameter_set(TILES_S, tiles_s)


## Tile `addr`'s north-west corner in whole base steps from the frame's
## origin (x east, z south; y 0), exact in float32 (EarthLoader). Here: none.
func steps_to(_addr: Vector3i) -> Vector3:
	push_error("WorldLoader.steps_to: only a loader with a frame places tiles (EarthLoader)")
	return Vector3(NAN, NAN, NAN)


## The node transform of something whose own numbers are in tile `addr`'s
## frame: the frame's scale, and the tile's corner in the scene (its whole
## steps times the scale, in float64, rounded once). A mesh's vertices are
## the shader's (tile.gdshaderinc: it reads the corner back from the
## origin, exact, and leaves the basis); a collision shape's faces stay
## small numbers about its tile's corner.
func tile_xform(addr: Vector3i) -> Transform3D:
	var k := steps_to(addr)
	return Transform3D(Basis.from_scale(tiles_s), Vector3(float(k.x) * float(tiles_s.x), 0.0, float(k.z) * float(tiles_s.z)))


## A node drawn or colliding in tile `addr`'s frame: the address kept on it
## (meta TILE_AT) and its transform set (tile_xform; a drawn node's tile
## corner is read back from it by the tile shader); every switch sets it
## again (_place_tile_node). A records body is not one: its shapes are.
## A street object's node (TilesLoader._place_object): placed like a light.
const STREET_OBJECT := &"street_object"


func tile_node(node: Node3D, addr: Vector3i, local := Transform3D.IDENTITY) -> void:
	node.set_meta(TILE_AT, addr)
	if local != Transform3D.IDENTITY:
		node.set_meta(TILE_LOCAL, local)
	var placed := tile_xform(addr) * local
	# Light and street object origins use tile steps, but a light's cone and
	# range and an object's model live in metres: their basis is their own.
	node.transform = Transform3D(local.basis, placed.origin) if node is Light3D or node.has_meta(STREET_OBJECT) else placed


## A node of a tile (or of the unknown surface) at a switch: placed again by
## its address in the new frame; a records body's shapes each, set with the
## body out of the tree (one shape rebuild, not one per hull). A drawn or
## colliding node without its address would stay in the old frame: the place
## stops, naming it. Returns the nodes placed.
func _place_tile_node(node: Node) -> int:
	if not is_instance_valid(node):
		return 0
	if node is StaticBody3D:
		var body := node as StaticBody3D
		var parent := body.get_parent()
		if parent != null:
			parent.remove_child(body)
		var n := 0
		for child: Node in body.get_children():
			n += _place_tile_node(child)
		if parent != null:
			parent.add_child(body)
		return n
	if not node is Node3D:
		return 0
	if not node.has_meta(TILE_AT):
		_refuse("a re-base found %s without its tile address (WorldLoader.tile_node): it would stay in the old frame" % node.get_path())
		return 0
	tile_node(node as Node3D, node.get_meta(TILE_AT), node.get_meta(TILE_LOCAL) if node.has_meta(TILE_LOCAL) else Transform3D.IDENTITY)
	(node as Node3D).reset_physics_interpolation()
	return 1


## Why a new frame is due now ("distance": the focus farther than `rebase_m`
## from the origin; EarthLoader adds "scale"), or "".
func rebase_cause() -> String:
	if rebase_m > 0.0 and focus_offset().length() > rebase_m:
		return "distance"
	return ""


## The focus less the origin (m): where the focus is in the scene frame.
func focus_offset() -> Vector2:
	return Vector2(focus.x - origin_x, focus.y - origin_z)


## The east-west scale error at scene position `p` (a fraction: east-west
## lengths drawn that much too long or short there): 0 in a place, whose
## frame is the place's own (EarthLoader: the frame's scale against `p`'s
## latitude).
func scale_error_at(_p: Vector3) -> float:
	return 0.0


## Every physics tick, first (process_physics_priority), before the bodies
## step: the focus read and, when a re-base is due (rebase_cause), the
## switch, at once. A body's position read here is the one the physics
## server holds (read in the frame, it would be a step behind, and moving it
## from there would undo that step: measured, the car lost a tick's travel).
## Checked every tick, not every frame: a slow frame runs up to 8 ticks
## (Engine.max_physics_steps_per_frame) before the next frame, and a check
## once a frame let the focus run that far past rebase_m first (133 m at
## 1,000 m/s; measured 2026-11-24, 33 m with two ticks in a frame).
func _physics_process(_delta: float) -> void:
	if _state != "streaming":
		return
	_read_focus()
	var cause := rebase_cause()
	if cause != "":
		_switch(cause)


## `focus` from `focus_of` (the scene position it gives, in the place frame),
## when set.
func _read_focus() -> void:
	if focus_of.is_valid():
		var p: Vector3 = focus_of.call()
		focus = Vector2(p.x + origin_x, p.z + origin_z)


## Why (x, z) (place frame, metres) cannot be an origin, or "": each must be a
## finite number within ±MAX_ORIGIN_M. Checked on the float, before it is
## rounded to a whole number: roundi of NaN, an infinity or anything past
## 2^63 gives INT64_MIN or INT64_MAX, and absi(INT64_MIN) is negative.
static func origin_problem(x: float, z: float) -> String:
	for v: float in [x, z]:
		if not is_finite(v) or absf(v) > MAX_ORIGIN_M:
			return "(%s, %s) m is not within the origin's range of ±%d m" % [x, z, MAX_ORIGIN_M]
	return ""


## A re-base to the focus: {frame (for _adopt_frame), s (tiles_s in it),
## shift (whole base steps every tile's offset changes by), carry (the map
## of scene positions)}, or {error} (EarthLoader). Here: none.
func _next_frame() -> Dictionary:
	return {"error": "WorldLoader: only a loader with a frame re-bases (EarthLoader)"}


## Every physics body in the tree outside this loader, by its position now.
func _bodies_outside() -> Dictionary:
	var out := {}
	var stack: Array[Node] = [get_tree().root]
	while not stack.is_empty():
		var n: Node = stack.pop_back()
		if n == self:
			continue
		if n is CollisionObject3D:
			out[n] = (n as Node3D).global_position
		stack.append_array(n.get_children())
	return out


## The switch, first of a physics tick: the new frame's scale in the shader
## global, the frame adopted, every tile node placed again by its address
## in it (its transform), the edge walls made again, the movers
## carried. Nothing is built, read or freed. Every physics
## body outside the loader must have been carried.
func _switch(cause: String) -> void:
	var next := _next_frame()
	if next.has("error"):
		_refuse(str(next.error))
		return
	var carry: Callable = next.carry
	switching.emit(carry)
	# The switch's own time: from here to before frame_changed (not what the
	# signals' receivers spend).
	var t0 := Time.get_ticks_usec()
	var before := _bodies_outside()
	var parts := {"bodies_ms": (Time.get_ticks_usec() - t0) / 1000.0}
	var from: Variant = _frame_label()
	var tp := Time.get_ticks_usec()
	tiles_s = next.s
	_push_scale()
	_adopt_frame(next, carry)
	parts.shared_ms = (Time.get_ticks_usec() - tp) / 1000.0
	tp = Time.get_ticks_usec()
	var moved := 0
	var nodes := 0
	for key: String in tiles:
		var t: Dictionary = tiles[key]
		if (t.nodes as Array).is_empty():
			continue
		for node: Node in t.nodes:
			nodes += _place_tile_node(node)
		moved += 1
	for node: Node in _tile_extras():
		nodes += _place_tile_node(node)
	parts.tiles_ms = (Time.get_ticks_usec() - tp) / 1000.0
	tp = Time.get_ticks_usec()
	_walls_after_switch()
	parts.edges_ms = (Time.get_ticks_usec() - tp) / 1000.0
	tp = Time.get_ticks_usec()
	# Moved with their interpolation reset, or they are drawn a frame in the
	# old frame.
	for box: MeshInstance3D in _failed_boxes.values():
		_place_failed_box(box)
		box.reset_physics_interpolation()
	_carry_movers(carry)
	parts.movers_ms = (Time.get_ticks_usec() - tp) / 1000.0
	var left := PackedStringArray()
	# Every body was carried by the map itself (a mover's, the map of its own
	# position): within 1 mm of where the map takes it (main's bound; carried
	# so, it is there bit for bit). A body left in the old frame is off by the
	# whole shift.
	for body: Node3D in before:
		if not is_instance_valid(body) or not body.is_inside_tree():
			continue
		var want: Vector3 = carry.call(before[body])
		if body.global_position.distance_to(want) > 0.001:
			left.append("%s at (%.2f, %.2f, %.2f)" % [body.get_path(), body.global_position.x, body.global_position.y, body.global_position.z])
	rebase_causes[cause] = int(rebase_causes.get(cause, 0)) + 1
	rebases.append({"from": from, "to": _frame_label(), "cause": cause, "tiles": moved, "nodes": nodes, "frame": Engine.get_physics_frames(),
		"switch_ms": (Time.get_ticks_usec() - t0) / 1000.0, "parts": parts, "shift": next.shift, "s": [tiles_s.x, tiles_s.z]})
	if rebases.size() > 400:
		rebases.pop_front()
	_dirty = true
	frame_changed.emit(carry)
	if not left.is_empty():
		_refuse("a re-base from %s to %s left %d physics bodies in the old frame (not carried to the new one; add them to the group %s): %s" % [from, _frame_label(), left.size(), MOVES_WITH_FRAME, ", ".join(left)])


## Every node in MOVES_WITH_FRAME carried by the switch's map (`carry`).
func _carry_movers(carry: Callable) -> void:
	for node: Node in get_tree().get_nodes_in_group(MOVES_WITH_FRAME):
		# Each mover carried by the map: one that owns more positions (a car:
		# its bodies, joints and safe point) carries each itself; any other is
		# put where the map takes it.
		if node.has_method("carry_frame"):
			node.call("carry_frame", carry)
		elif node is Node3D:
			(node as Node3D).global_position = carry.call((node as Node3D).global_position)
		if node is Node3D:
			(node as Node3D).reset_physics_interpolation()


## The frame now, for the record of a switch.
func _frame_label() -> Variant:
	return [origin_x, origin_z]


## The new frame taken at a switch (`next` from _next_frame, `carry` the
## map): EarthLoader's.
func _adopt_frame(_next: Dictionary, _carry: Callable) -> void:
	push_error("WorldLoader._adopt_frame: only a loader with a frame re-bases (EarthLoader)")


## The edge walls in the new frame at a switch.
func _walls_after_switch() -> void:
	_add_walls()


## The placed nodes that are no tile's (tile_node): EarthLoader's unknown
## surface.
func _tile_extras() -> Array:
	return []


## A job no longer wanted (its tile unloaded or failed): what it holds
## outside the tree is freed (TilesLoader).
func _drop_job(_job: Dictionary) -> void:
	pass


## A node out of the tree at once (out of the physics space before the next
## step) and freed.
static func _discard(node: Node) -> void:
	if not is_instance_valid(node):
		return
	if node.get_parent() != null:
		node.get_parent().remove_child(node)
	node.queue_free()


# --- Questions -------------------------------------------------------------------

## Draws the given cells at level 1 at most from now on (`--force-level1`;
## tests and screenshots).
func set_force_level1(forced: PackedStringArray) -> void:
	force_level1 = forced
	_update()


## The full cells whose rectangle lies within `radius` of `p`.
func _full_cells_near(p: Vector2, radius: float) -> Array:
	var out := []
	for code: String in cells:
		if cells[code].kind == "full" and _dist(cells[code].rect, [p]) < radius:
			out.append(code)
	return out


func _quarters_of(code: String) -> Array:
	return quarters.filter(func(q: Dictionary) -> bool: return q.cell == code)


## Every full quarter within ring 1's start of `at` (scene frame) is drawn (at
## level 0 or 1), those of the forced cells at level 1.
func level1_ready(scene_at: Vector2) -> bool:
	var at := Vector2(scene_at.x + origin_x, scene_at.y + origin_z)
	if not _coverage_in(at):
		return false
	for code: String in _full_cells_near(at, ring_of(1)):
		var qs := _quarters_of(code)
		if qs.size() < parts_per_cell:
			return false
		for q: Dictionary in qs:
			if _dist(q.rect, [at]) >= ring_of(1):
				continue
			if not (q.l0.shown or q.l1.shown) or (force_level1.has(q.cell) and not q.l1.shown):
				return false
	return true


## Every full quarter within ring 1's start (level 0's reach) of `at` (scene
## frame; default the focus) has level 0 built. False until the coverage is in.
func ring_ready(at := Vector2(NAN, NAN)) -> bool:
	var p := focus if is_nan(at.x) else Vector2(at.x + origin_x, at.y + origin_z)
	if not _coverage_in(p):
		return false
	for code: String in _full_cells_near(p, ring_of(1)):
		if force_level1.has(code):
			continue
		var qs := _quarters_of(code)
		if qs.size() < parts_per_cell:
			return false
		for q: Dictionary in qs:
			if _dist(q.rect, [p]) < ring_of(1) and q.l0.state != "built":
				return false
	return true


## Whether what is under `p` is known (EarthLoader's: once the frame and the
## source are).
func _coverage_in(_p: Vector2) -> bool:
	return false


## Everything wanted now is built (or failed): for a shot that must wait
## for it (ViewShot).
func is_settled() -> bool:
	return _settled()


## Everything wanted now is built (or failed).
func _settled() -> bool:
	if not _pending.is_empty() or not _jobs.is_empty() or files.busy() > 0:
		return false
	for key: String in tiles:
		var state: String = tiles[key].state
		if state != "" and state != "built" and state != "failed":
			return false
	return true


## A parked car (not driven, not moving) on a quarter whose level 0 is not
## built is frozen, still; it moves again once level 0 is back under it.
func _freeze_cars() -> void:
	for car: Car in cars:
		var p := car.body.global_position
		var solid := solid_at(p.x, p.z)
		var bodies: Array = [car.body]
		bodies.append_array(car.get("wheels") if car.get("wheels") != null else [])
		if not solid and not car.body.freeze and not car.occupied and car.body.linear_velocity.length() <= MOVING_MPS:
			for body: RigidBody3D in bodies:
				body.linear_velocity = Vector3.ZERO
				body.angular_velocity = Vector3.ZERO
				body.freeze = true
		elif solid and car.body.freeze:
			for body: RigidBody3D in bodies:
				body.freeze = false


## From the nearest of `points` (x, z) to a rectangle [min_x, min_z, max_x,
## max_z] (0 inside).
static func _dist(r: Array, points: Array) -> float:
	var best := INF
	for p: Vector2 in points:
		var dx := maxf(0.0, maxf(float(r[0]) - p.x, p.x - float(r[2])))
		var dz := maxf(0.0, maxf(float(r[1]) - p.y, p.y - float(r[3])))
		best = minf(best, Vector2(dx, dz).length())
	return best


static func _inside(r: Array, x: float, z: float) -> bool:
	return x >= float(r[0]) and x <= float(r[2]) and z >= float(r[1]) and z <= float(r[3])


## The quarter holding scene (x, z), or {}.
func quarter_dict_at(x: float, z: float) -> Dictionary:
	return _quarter_at_place(x + origin_x, z + origin_z)


func _quarter_at_place(x: float, z: float) -> Dictionary:
	for q: Dictionary in quarters:
		if _inside(q.rect, x, z):
			return q
	return {}


## Which quarter (x, z) lies in ("<cell>-<quarter>"), or "" (none known).
func quarter_at(x: float, z: float) -> String:
	return quarter_dict_at(x, z).get("name", "")


## Which full cell scene (x, z) lies in, or "".
func cell_at(x: float, z: float) -> String:
	return _cell_at_place(x + origin_x, z + origin_z)


func _cell_at_place(x: float, z: float) -> String:
	for code: String in cells:
		if cells[code].kind == "full" and _inside(cells[code].rect, x, z):
			return code
	return ""


## The kind of the cell at scene (x, z): "full", "context", or "none".
func kind_at(x: float, z: float) -> String:
	return _kind_at_place(x + origin_x, z + origin_z)


func _kind_at_place(x: float, z: float) -> String:
	for code: String in cells:
		if _inside(cells[code].rect, x, z):
			return cells[code].kind
	return "none"


## The tiles drawn whose ground covers (x, z): a context part over a
## context cell, any other tile over a full cell (for the tests: one).
func drawn_at(scene_x: float, scene_z: float) -> Array:
	var x := scene_x + origin_x
	var z := scene_z + origin_z
	var out := []
	var kind := _kind_at_place(x, z)
	if kind == "none":
		return out
	for key: String in tiles:
		var t: Dictionary = tiles[key]
		if t.shown and _inside(t.rect, x, z) and (t.level == CONTEXT) == (kind == "context"):
			out.append(key)
	return out


## The level drawn at (x, z): 0 to 4, 5 for a context part, -1 nothing.
func level_at(x: float, z: float) -> int:
	var drawn := drawn_at(x, z)
	return int(tiles[drawn[0]].level) if not drawn.is_empty() else -1


## What is under scene (x, z), looked for from `from_height` down, where no
## ground is (ground_height NAN there): "outside" (no cell of the data),
## "water" (the water's surface, which collides only where level 0 is
## built: nothing to stand on), "nothing" (level 0 built there, but neither
## ground nor water below: open water beyond the shore, or a hole in the
## ground), "not built" (level 0 not in there).
func nothing_below(x: float, z: float, from_height := 5000.0) -> String:
	if kind_at(x, z) == "none":
		return "outside"
	var query := PhysicsRayQueryParameters3D.create(Vector3(x, from_height, z), Vector3(x, -100.0, z), WATER_LAYER)
	if not get_world_3d().direct_space_state.intersect_ray(query).is_empty():
		return "water"
	return "nothing" if solid_at(x, z) else "not built"


## Where a fall at scene (x, z) is measured from (main.gd _guard_player,
## _guard_car): the deepest tile built there and its lowest point,
## {key, level, low}; {} where none is built. EarthLoader's (by address).
func floor_under(_x: float, _z: float) -> Dictionary:
	push_error("WorldLoader.floor_under: only EarthLoader knows its tiles by address")
	return {}


## Whether (x, z) has collision: its quarter's level 0 is built.
func solid_at(x: float, z: float) -> bool:
	var q := quarter_dict_at(x, z)
	return not q.is_empty() and q.l0.state == "built"


## The sides of full cells with no full cell beyond (outer_sides, _outer),
## from the coverage known; then the walls along them (_add_walls).
func _add_edges() -> void:
	outer_sides = []
	_outer = {}
	for code: String in cells:
		if cells[code].kind != "full":
			continue
		var r: Array = cells[code].rect
		var cx := (float(r[0]) + float(r[2])) * 0.5
		var cz := (float(r[1]) + float(r[3])) * 0.5
		var beyond := [Vector2(r[0] - 1.0, cz), Vector2(r[2] + 1.0, cz), Vector2(cx, r[1] - 1.0), Vector2(cx, r[3] + 1.0)]
		for side in 4:
			var kind := _kind_at_place(beyond[side].x, beyond[side].y)
			if kind == "full":
				continue
			outer_sides.append(_side_of(r, side))
			_outer.get_or_add(code, []).append([side, kind])
	_add_walls()


## The ends [a, b] (x, z) of side `side` (0 x min, 1 x max, 2 z min, 3 z
## max) of rectangle `r`.
static func _side_of(r: Array, side: int) -> Array:
	var x := float(r[2]) if side == 1 else float(r[0])
	var z := float(r[3]) if side == 3 else float(r[1])
	return [Vector2(x, z), Vector2(x, float(r[3])) if side < 2 else Vector2(float(r[2]), z)]


## The cell a tile of level 0 to 2 lies in: its `cell`, which EarthLoader
## gives every tile of level 0 to 2 it makes (_make_tile, the only maker of
## tiles; grid ids). A tile without one is refused loudly, the error naming
## it, and "" (no cell) returned.
static func cell_of_tile(t: Dictionary) -> String:
	if not t.has("cell"):
		push_error("WorldLoader.cell_of_tile: tile %s has no cell (EarthLoader._make_tile gives every tile of level 0 to 2 one)" % t.get("key", "?"))
		return ""
	return str(t.cell)


## The sides of a level-0 tile's rectangle that lie on an outer side of
## its cell (_outer): [[side, kind beyond], ...].
func _outer_of(t: Dictionary) -> Array:
	var cell := cell_of_tile(t)
	var r: Array = t.rect
	var cell_rect: Array = cells[cell].rect if cells.has(cell) else []
	var out := []
	for pair: Array in _outer.get(cell, []):
		var k: int = [0, 2, 1, 3][pair[0]]
		if absf(float(r[k]) - float(cell_rect[k])) <= EDGE_ON_M:
			out.append(pair)
	return out


## A level-0 tile on the outer edge: the lowest and highest point on each of
## its sides there (t.edge_heights, Vector2(low, high) by side) of `shapes`,
## ALL its ground and water shapes (ConcavePolygonShape3D, their faces in the
## tile's own frame, as built), given before any of them goes into the
## physics space: from their vertices within EDGE_ON_M of the side (in the
## tile's own frame: heights are the same in every frame, so a re-base
## keeps them). A side that is all water (a coast) has its wall from
## the water's vertices. The caller then makes the walls (_add_walls) in the
## step that adds the first of those shapes, so no physics tick has ground or
## water at the edge without its wall. True when the tile has a side on the
## edge (walls to make), else false and nothing is set.
func _edge_heights(t: Dictionary, shapes: Array) -> bool:
	var on := _outer_of(t)
	if on.is_empty():
		return false
	var r := own_rect(t)
	var lines := [float(r[0]), float(r[2]), float(r[1]), float(r[3])]
	var heights := {}
	for pair: Array in on:
		heights[pair[0]] = Vector2(INF, -INF)
	for shape: ConcavePolygonShape3D in shapes:
		for v: Vector3 in shape.get_faces():
			for side: int in heights:
				if absf((v.x if side < 2 else v.z) - lines[side]) <= EDGE_ON_M:
					var h: Vector2 = heights[side]
					heights[side] = Vector2(minf(h.x, v.y), maxf(h.y, v.y))
	t.edge_heights = heights
	return true


## Tile `t`'s rectangle [min x, min z, max x, max z] in its own frame
## (EarthLoader: [0, 0, side, side] base steps).
func own_rect(_t: Dictionary) -> Array:
	push_error("WorldLoader.own_rect: only a loader with a frame places tiles (EarthLoader)")
	return [NAN, NAN, NAN, NAN]


## Walls along the outer edge, one per built level-0 tile on it and side,
## following that tile's ground there (_edge_heights): towards a context
## cell on CONTEXT_LAYER and EDGE_LAYER (the player and cars stay on full
## cells), else on EDGE_LAYER (cars). Where no level-0 tile is built there
## is no ground to stand on, and no wall.
func _add_walls() -> void:
	# Out of the world at once (not at the frame's end): the new walls take
	# their names and places in the same call.
	for child in edges.get_children():
		edges.remove_child(child)
		child.queue_free()
	var thick := 2.0
	var outward := [Vector2(-1.0, 0.0), Vector2(1.0, 0.0), Vector2(0.0, -1.0), Vector2(0.0, 1.0)]
	for q: Dictionary in quarters:
		var t: Dictionary = q.l0
		if not t.has("edge_heights"):
			continue
		for pair: Array in _outer_of(t):
			var side: int = pair[0]
			var h: Vector2 = t.edge_heights.get(side, Vector2(INF, -INF))
			if h.x > h.y:
				push_error("%s: level-0 tile %s has no ground on its side %d, at the edge of the data: no wall there" % [_name(), t.id, side])
				continue
			var bottom := h.x - EDGE_BELOW_M
			var height := h.y + EDGE_WALL_M - bottom
			var ends: Array = _side_of(t.rect, side)
			var along: Vector2 = ends[1] - ends[0]
			var middle: Vector2 = (ends[0] + ends[1]) * 0.5 + outward[side] * thick * 0.5
			var shape := BoxShape3D.new()
			shape.size = Vector3(thick, height, along.y + 2.0 * thick) if side < 2 else Vector3(along.x + 2.0 * thick, height, thick)
			var wall := StaticBody3D.new()
			wall.name = "Edge_%s_%d" % [t.id, side]
			wall.collision_layer = CONTEXT_LAYER | EDGE_LAYER if pair[1] == "context" else EDGE_LAYER
			wall.collision_mask = 0
			var collision := CollisionShape3D.new()
			collision.shape = shape
			wall.add_child(collision)
			wall.position = Vector3(middle.x - origin_x, bottom + height * 0.5, middle.y - origin_z)
			edges.add_child(wall)


## Distance from scene (x, z) to the outer edge of the full data (negative
## outside it).
func edge_distance(x: float, z: float) -> float:
	var px := x + origin_x
	var pz := z + origin_z
	var p := Vector2(px, pz)
	var best := INF
	for side: Array in outer_sides:
		best = minf(best, p.distance_to(Geometry2D.get_closest_point_to_segment(p, side[0], side[1])))
	return best if _cell_at_place(px, pz) != "" else -best


## The top of whatever collides under `at` (the ground, a building's roof, a
## deck), from `from_height` down; NAN where nothing is built.
func top_height(at: Vector3, from_height := 200.0) -> float:
	var query := PhysicsRayQueryParameters3D.create(Vector3(at.x, from_height, at.z), Vector3(at.x, -100.0, at.z), WORLD_LAYER)
	var hit := get_world_3d().direct_space_state.intersect_ray(query)
	return hit.position.y if not hit.is_empty() else NAN


## The ground under a point (buildings and barriers left out), or NAN where
## nothing collides: a ray down.
func ground_height(at: Vector3, from_height := 200.0) -> float:
	var query := PhysicsRayQueryParameters3D.create(Vector3(at.x, from_height, at.z), Vector3(at.x, -100.0, at.z), WORLD_LAYER, record_rids)
	var hit := get_world_3d().direct_space_state.intersect_ray(query)
	return hit.position.y if not hit.is_empty() else NAN


# --- Debug -------------------------------------------------------------------------

## A material key's colour: COLORS', unknown ground in unknown_ground.
func colour_of(key: String) -> Color:
	return unknown_ground if key == "terrain" else COLORS[key]


## The albedo uniform of the material of `key`: its colour, white where it
## is drawn in a swatch's texture set (the maps carry the colour).
func albedo_of(key: String) -> Color:
	return Color.WHITE if not swatch_of(key).is_empty() else colour_of(key)


## Unknown ground drawn in `colour` from now on, by the tiles loaded already
## (their materials are this loader's, shared) and those loaded later.
func set_unknown_ground(colour: Color) -> void:
	unknown_ground = colour
	for set in _materials:
		(_materials[set]["terrain"] as ShaderMaterial).set_shader_parameter("albedo", colour)


func set_tint(on: bool) -> void:
	tint = on
	for set in CONTEXT + 1:
		# Squared: the viewer's colours once over pale web lighting read too faintly.
		var factor: Color = TINTS[set] * TINTS[set] if on else Color.WHITE
		for key: String in _materials[set]:
			# Water stays water at every level: tinted, the sea of the
			# coarse tiles read as dark grey slabs beside the open sea.
			var base: Color = albedo_of(key) * (Color.WHITE if key in UNTINTED else factor)
			base.a = 1.0
			(_materials[set][key] as ShaderMaterial).set_shader_parameter("albedo", base)


## The hole view (main.gd toggle_pink): the open sea plane hidden, and every
## ground material's back faces drawn in `color`, unshaded (a next pass that
## culls front faces), so the ground seen from below or through a crack is
## pink rather than whatever lies beyond.
## The state is kept: the open sea plane, added when loading starts (after a
## `?pink` at start-up), and any material made later read it (_pinked).
var pink := false
var _pink_back: ShaderMaterial = null


func set_pink(on: bool, color: Color) -> void:
	pink = on
	_pink_back = null
	if on:
		_pink_back = ShaderMaterial.new()
		_pink_back.shader = TILE_BACK
		_pink_back.set_shader_parameter("albedo", color)
	for set in _materials:
		for key: String in _materials[set]:
			_pinked(_materials[set][key], key)


## A material of `key` with the hole view's back-face pass if it is on (none
## otherwise). Skirts are left as they are: seen from behind they are the
## coarse levels' deliberate overlap, not a hole.
func _pinked(material: ShaderMaterial, key: String) -> ShaderMaterial:
	if (key in LAND or key == "water") and key != "skirt":
		material.next_pass = _pink_back
	return material


## The vertex format of the surface bytes: CUSTOM0 as four half floats (red
## the roughness byte / 255, green the metallic byte / 255, blue and alpha
## 0), 8 bytes a vertex. The smallest format measured to work in both
## renderers (game/tests/surface_decode_test.gd, Godot 4.7.2): in the
## Compatibility renderer an RGBA8 or an RG_HALF CUSTOM0 reaches the shader
## with its green as 0, so metallic was never drawn (docs/LEARNINGS.md).
## Every vertex-coloured mesh drawn with tile_lit.gdshader carries it.
const SURFACE_FORMAT := Mesh.ARRAY_CUSTOM_RGBA_HALF << Mesh.ARRAY_FORMAT_CUSTOM0_SHIFT


## One vertex's CUSTOM0 in SURFACE_FORMAT for surface bytes (roughness, metallic).
static func surface_custom0(roughness_byte: int, metallic_byte: int) -> PackedByteArray:
	var out := PackedByteArray()
	out.resize(8)
	out.encode_half(0, roughness_byte / 255.0)
	out.encode_half(2, metallic_byte / 255.0)
	return out


## The pane and its optional opaque lining share the exact tile transform.
## Godot draws the lining in the opaque pass before blending the pane.
## Clear glazing leaves the authored space visible and has no lining.
static func _pane(key: String) -> ShaderMaterial:
	var pane := ShaderMaterial.new()
	pane.shader = TILE_GLASS
	pane.set_shader_parameter("albedo", Color.WHITE)
	pane.set_shader_parameter("vertex_colour", true)
	pane.set_shader_parameter("roughness", MATERIALS[key].roughness)
	pane.set_shader_parameter("opacity", 0.16 if key == "glass_clear" else 0.58)
	if key == "glass":
		pane.next_pass = tile_material(Color(0.045, 0.055, 0.07), 0.95)
	return pane


## A lit material of the world (tile_lit.gdshader: a StandardMaterial3D's
## look with the tiles' vertex path): albedo `color` (sRGB), `roughness`,
## the vertex colour (sRGB) as albedo where `vertex_colour`; where `swatch`
## (a set of SWATCHES) is given, drawn in its maps (face-aligned at its
## tile_m; `color` a tint, the roughness the map's as it is, `roughness`
## its mean). Panes share the same surface and vertex code, with alpha
## enabled at shader compile time.
static func tile_material(color: Color, roughness: float, vertex_colour := false, swatch := {}) -> ShaderMaterial:
	var material := ShaderMaterial.new()
	material.shader = TILE_LIT
	material.set_shader_parameter("albedo", color)
	material.set_shader_parameter("roughness", roughness)
	material.set_shader_parameter("vertex_colour", vertex_colour)
	material.set_shader_parameter("textured", not swatch.is_empty())
	if not swatch.is_empty():
		material.set_shader_parameter("albedo_map", swatch.basecolor)
		material.set_shader_parameter("normal_map", swatch.normal)
		material.set_shader_parameter("roughness_map", swatch.roughness)
		material.set_shader_parameter("tile_m", swatch.tile_m)
		material.set_shader_parameter("roughness_mean", swatch.roughness_mean)
	return material


## The tile-state view: a map in a corner of `parent` (on a CanvasLayer),
## every tile wanted now coloured by its state, finer over coarser.
func set_state_view(on: bool, parent: Node = null) -> void:
	state_view = on
	if on and _state_overlay == null and parent != null:
		var map := StateMap.new()
		map.loader = self
		_state_overlay = map
		parent.add_child(map)
	if _state_overlay != null:
		_state_overlay.visible = on


## A tile's state as the state view names it: wanted, loading, hidden
## (built, not drawn), visible, failed; "" when not wanted.
static func view_state(t: Dictionary) -> String:
	match t.state:
		"failed":
			return "failed"
		"built":
			return "visible" if t.shown else "hidden"
		"fetching", "arrived", "building":
			return "loading"
		"wanted":
			return "wanted"
	return ""


## Plan area (m², x and z) of ground triangles [from, to) of `indices` (three
## a triangle) over `positions`, drawn in `material`: Vector2(unknown ground,
## all ground). Ground is the land materials but skirts; open water is not.
## A level-0 tile's sum is its `ground_m2` (both loaders), for summary().
static func ground_m2(material: String, positions: PackedVector3Array, indices: PackedInt32Array, from: int, to: int) -> Vector2:
	if not material in LAND or material == "skirt":
		return Vector2.ZERO
	var twice := 0.0
	for k in range(from, to, 3):
		var a := positions[indices[k]]
		var b := positions[indices[k + 1]]
		var c := positions[indices[k + 2]]
		twice += absf((b.x - a.x) * (c.z - a.z) - (b.z - a.z) * (c.x - a.x))
	return Vector2(twice / 2.0 if material == "terrain" else 0.0, twice / 2.0)


## Counts for the debug text and the measurements.
func summary() -> Dictionary:
	var shown := [0, 0, 0, 0, 0, 0]
	var built := [0, 0, 0, 0, 0, 0]
	var triangles := [0, 0, 0, 0, 0, 0]
	var states := {"wanted": 0, "loading": 0, "hidden": 0, "visible": 0, "failed": 0}
	# Unknown and all ground of the level-0 tiles shown (ground_m2).
	var ground_m2 := Vector2.ZERO
	for key: String in tiles:
		var t: Dictionary = tiles[key]
		var s := view_state(t)
		if s != "":
			states[s] += 1
		if t.state == "built":
			built[t.level] += 1
		if t.shown:
			shown[t.level] += 1
			triangles[t.level] += int(t.get("triangles", 0))
			if t.level == 0:
				ground_m2 += t.ground_m2
	return {"shown": shown, "built": built, "triangles_shown": triangles, "states": states,
		"unknown_ground_m2": ground_m2.x, "level0_ground_m2": ground_m2.y,
		"level0_shown": shown[0], "level1_shown": shown[1], "level0_built": built[0], "level1_built": built[1],
		"level0_triangles": triangles[0], "level1_triangles": triangles[1],
		"pending": _pending.size(), "building": _jobs.size(), "files": stats.files, "bytes": stats.bytes, "dropped": stats.dropped,
		"failed": failures.size(), "draw_m": draw_m, "ring_scale": ring_scale,
		"origin": [origin_x, origin_z], "rebases": rebases.size()}


## The state view's map: the tiles wanted now around the focus, by state.
class StateMap extends Control:
	var loader: WorldLoader
	const SIDE := 260.0

	func _ready() -> void:
		mouse_filter = Control.MOUSE_FILTER_IGNORE
		anchor_left = 1.0
		anchor_right = 1.0
		# Left of main.gd's column of distance buttons.
		offset_left = -SIDE - 124.0
		offset_right = -124.0
		offset_top = 250.0
		offset_bottom = 250.0 + SIDE

	func _draw() -> void:
		draw_rect(Rect2(Vector2.ZERO, size), Color(0, 0, 0, 0.55))
		var span := maxf(2.2 * loader.ring_of(4), 1000.0)
		var k := SIDE / span
		var c := loader.focus
		for level: int in [WorldLoader.CONTEXT, 4, 3, 2, 1, 0]:
			for key: String in loader.tiles:
				var t: Dictionary = loader.tiles[key]
				if t.level != level or t.visited != loader._stamp:
					continue
				var s := WorldLoader.view_state(t)
				if s == "":
					continue
				var r: Array = t.rect
				var a := Vector2((float(r[0]) - c.x) * k + SIDE * 0.5, (float(r[1]) - c.y) * k + SIDE * 0.5)
				var b := Vector2((float(r[2]) - c.x) * k + SIDE * 0.5, (float(r[3]) - c.y) * k + SIDE * 0.5)
				var rect := Rect2(a, b - a).intersection(Rect2(Vector2.ZERO, size))
				if rect.size.x <= 0.0 or rect.size.y <= 0.0:
					continue
				var color: Color = WorldLoader.STATE_COLORS[s]
				if s == "visible" or s == "failed":
					draw_rect(rect, Color(color, 0.55))
				draw_rect(rect, color, false, 1.0)
		draw_circle(Vector2(SIDE, SIDE) * 0.5, 3.0, Color.WHITE)
