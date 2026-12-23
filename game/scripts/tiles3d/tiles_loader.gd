class_name TilesLoader
extends WorldLoader
## The tile-building half of the Earth loader (EarthLoader extends it; the
## one loader since PHP-218: the place loaders, WHFM and `--tileset=`, are
## gone). WorldLoader's tile states, queue, priorities, budget, collision
## bodies, edge walls and statistics, with tiles of the world tree
## (docs/TILES3D_FORMAT.md version 5):
##
## - Refinement, one rule: a tile refines while the focus (or a look-ahead
##   point, a held car, a teleport target) is nearer than `error_k` × its
##   geometricError × ring_scale and stops beyond that plus
##   `error_hysteresis` of it (docs/TILES3D_LOADER.md, Selection).
## - A tile builds in units (Tiles3DBuild) of one parse, one meshopt view,
##   one primitive's arrays or normal chunk, one mesh, one face chunk or a
##   few convex hulls; then two placing steps (meshes; collision). Each unit
##   is one WorldLoader step, so BUILD_BUDGET_MS, max_step_ms and the
##   per-level build times mean what they say.
## - Every tile is meshopt-compressed: it is read from files or HTTP and
##   decoded by the meshopt GDExtension (`decoder`); without it the world is
##   refused (on the web too: docs/TILES3D_LOADER.md, Backends).
## - A tile the reader refuses (Tiles3DBuild: anything outside
##   docs/TILES3D_FORMAT.md) is a failed tile: nothing of it is placed, it is
##   listed in `failures`, counted in `stats.refused` and drawn as a red box.
##   A level-0 tile that fails so fails the place, at any time (`_fail_tile`):
##   no collision would be under it. The loader then stops and emits
##   `failed` with the reason.

## How a tile's error turns into a refining distance: a tile refines while
## nearer than ERROR_K metres per metre of geometricError. Today's ring starts
## are 1125 × the level's vertical tolerance for levels 2 to 4 exactly (450 m
## at 0.4, 900 at 0.8, 1800 at 1.6) and 1067 × at level 1 (160 m at 0.15).
const ERROR_K := 1125.0
## Stops refining beyond the refining distance plus this fraction of it:
## today's hysteresis is 0.122 to 0.133 of the ring start at levels 2 to 4
## (60/450, 110/900, 220/1800).
const ERROR_HYSTERESIS := 0.125
var error_k := ERROR_K
var error_hysteresis := ERROR_HYSTERESIS
## The meshopt decoder (the native extension).
var decoder: Callable
## Per level, the tiles' geometricError (world level_vertical_tolerance_m).
var level_error: Array[float] = [0.03, 0.15, 0.4, 0.8, 1.6]
## Per tile built (the last BUILD_LOG): what it cost and where.
## {key, level, bytes (on disk), json_bytes, decoded_bytes (buffer 1
## after meshopt decoding), read_ms (on the
## read's thread), read_wait_ms (read start to bytes taken, frame-bound),
## stages ms (parse, decode, arrays, mesh, shape, records: main thread),
## place_ms (adding meshes, shapes and the body to the tree: main thread),
## steps, max_step_ms (the longest single main-thread step of this tile),
## build_ms (all its steps)}.
var build_log: Array = []
const BUILD_LOG := 1000


## `?<name>=<value>` on the web, "" when absent (RunOptions: the one parser).
static func _query(name: String) -> String:
	return RunOptions.value(name)


## An option from the command line (`--tiles-<name>=`), the URL on the web
## (`?<name>=`), else the project setting `worldkit/tiles3d/<name>`, else
## `default`.
static func option(name: String, default: String) -> String:
	var v := RunOptions.value(name if OS.has_feature("web") else "tiles-" + name)
	if v != "":
		return v
	return str(ProjectSettings.get_setting("worldkit/tiles3d/" + name, default))


## The options both loaders of tiles read (this one and EarthLoader); the
## problem, or "".
func _read_options() -> String:
	# The stall time: the option (command line, URL, project setting), else STALL_S.
	var stall_option := option("stall-timeout-s", "")
	var stall := float(stall_option) if stall_option.is_valid_float() and float(stall_option) > 0.0 else WorldFiles.STALL_S
	files.stall_s = stall
	# The re-base distance (m; 0 never): 0 or a positive number.
	var rebase_text := option("rebase-m", str(rebase_m))
	if not rebase_text.is_valid_float() or not is_finite(float(rebase_text)) or float(rebase_text) < 0.0:
		return "rebase-m %s is not a re-base distance: 0 (never) or a positive number of metres" % rebase_text
	rebase_m = float(rebase_text)
	# The selection's two numbers: a value that is not a positive number is
	# refused (float() would read it as 0: never refine, and no word).
	for name in ["error-k", "error-hysteresis"]:
		var text := option(name, str(error_k if name == "error-k" else error_hysteresis))
		if not text.is_valid_float() or not is_finite(float(text)) or float(text) <= 0.0:
			return "%s %s is not a positive number" % [name, text]
		if name == "error-k":
			error_k = float(text)
		else:
			error_hysteresis = float(text)
	if RunOptions.value("force-level1") != "":
		force_level1 = RunOptions.value("force-level1").replace("+", "").split(",")
	if RunOptions.value("data-version") != "":
		files.cell_query = "?v=" + RunOptions.value("data-version")
	if OS.has_feature("web") and _query("v") != "":
		files.cell_query = "?v=" + _query("v")
	return ""


func _name() -> String:
	return "TilesLoader"


## Whether `v` is an Array of `n` finite numbers.
static func _numbers(v: Variant, n: int) -> bool:
	if not v is Array or (v as Array).size() != n:
		return false
	for x: Variant in v:
		if (typeof(x) != TYPE_FLOAT and typeof(x) != TYPE_INT) or not is_finite(float(x)):
			return false
	return true


## A tile URI as the contract has it: a path relative to tileset.json, inside
## its directory (no scheme, host, absolute path or parent directory).
static func _relative_uri(uri: Variant) -> bool:
	return uri is String and uri != "" and not uri.contains(":") and not uri.begins_with("/") and not uri.begins_with("\\") and not ".." in uri.replace("\\", "/").split("/")


# --- Selection -------------------------------------------------------------------

## Ring start of `level`: error_k × the level's error, scaled.
func ring_of(level: int) -> float:
	return error_k * level_error[level] * ring_scale


func _refines(t: Dictionary) -> bool:
	var start := error_k * float(t.error) * ring_scale
	return t.dist < start or (t.refining and t.dist < start * (1.0 + error_hysteresis))


## The loader's settings, for the measurements.
func describe() -> Dictionary:
	var out := {"loader": "tiles3d",
		"refused": int(stats.get("refused", 0)), "refetched": int(stats.get("refetched", 0)),
		"stall_s": files.stall_s,
		"stalled": files.get("stalled") if "stalled" in files else 0,
		"error_k": error_k, "error_hysteresis": error_hysteresis,
		"unit_slice_ms": 0.0}
	return out


# --- Building ----------------------------------------------------------------------

## One unit of a tile's build (Tiles3DBuild.step), then placing its meshes,
## then its collision. True after the last.
func _step(job: Dictionary) -> bool:
	var t: Dictionary = job.tile
	if not job.has("build"):
		var set: int = t.level
		job.bytes_in = (job.bytes as PackedByteArray).size()
		# The GLB's JSON chunk length (its header).
		job.json_bytes = (job.bytes as PackedByteArray).decode_u32(12) if job.bytes_in >= 16 else 0
		# How it decodes: in its own frame (base steps from its north-west
		# corner, metres up); placed in the scene by its address (tile_node).
		var placed := _placement(t)
		if placed.has("error"):
			job.erase("bytes")
			_fail_tile(job, t, str(placed.error))
			return true
		job.placement = placed
		job.build = Tiles3DBuild.new(job.bytes, decoder, t.level == 0, func(name: String) -> Material: return _material(set, name),
			{"tile": str(t.get("src", {}).get("tile", "")), "placement": placed, "open_water": t.file.get("open_water")})
		job.erase("bytes")
		job.phase = "build"
	var b: Tiles3DBuild = job.build
	var t_step := Time.get_ticks_usec()
	# _step_tile returns true or false; a step stopped by a script error
	# returns null instead: the tile fails, with what it placed taken away.
	var result: Variant = _step_tile(job, t, b)
	var done: bool = result is bool and result
	if result == null:
		_fail_tile(job, t, "placing it stopped on a script error (%s)" % job.get("last_what", ""))
		done = true
	# The longest step and what it was (stats.max_step_ms is WorldLoader's).
	var ms := (Time.get_ticks_usec() - t_step) / 1000.0
	if ms > float(stats.get("max_step_detail", {}).get("ms", 0.0)):
		stats.max_step_detail = {"ms": ms, "level": t.level, "what": job.get("last_what", "")}
	return done


## How tile `t` decodes (Tiles3DBuild's placement: {sign, unit, side, k, m}):
## EarthLoader's, in the tile's own frame.
func _placement(t: Dictionary) -> Dictionary:
	return {"error": "%s: TilesLoader places no tile itself (EarthLoader)" % t.key}


static func fixture(spec: Dictionary, side: float) -> Light3D:
	var light: Light3D
	var basis := Basis.IDENTITY
	if spec.has("cone_deg"):
		var spot := SpotLight3D.new()
		spot.spot_angle = spec.cone_deg
		spot.spot_range = spec.range_m
		basis = Basis(Vector3.RIGHT, -PI / 2)
		light = spot
	else:
		var omni := OmniLight3D.new()
		omni.omni_range = spec.range_m
		light = omni
	light.light_color = Color8(spec.rgb[0], spec.rgb[1], spec.rgb[2])
	light.light_energy = spec.energy
	light.shadow_enabled = false
	light.light_bake_mode = Light3D.BAKE_DISABLED
	light.distance_fade_enabled = true
	light.distance_fade_begin = 50.0
	light.distance_fade_length = 30.0
	light.visible = false
	var at := Vector3(spec.at[0] * side, spec.at[1], spec.at[2] * side)
	light.transform = Transform3D(basis, at)
	return light


## Street objects placed per loader step (a tree's first use reads its model).
const OBJECTS_PER_STEP := 8
## The world's street object models (EarthLoader reads library.json).
var object_library: ObjectLibrary


## A street object of tile `t` (Tiles3DGlb.objects) as a node of the tile,
## its model from the library, turned by its heading, standing at its
## anchor; drawn out to its kind's range, shadowed if its kind casts one.
## "" or why not.
func _place_object(t: Dictionary, spec: Dictionary, side: float) -> String:
	if object_library == null:
		return "no object library read"
	var m := object_library.mesh(int(spec.kind), int(spec.variant), int(spec.model))
	if m == null:
		return object_library.error
	var k := object_library.kind(int(spec.kind))
	var size := float(spec.scale)
	var node := MeshInstance3D.new()
	node.name = "L%d_%s_object_%s" % [t.level, t.id, k.kind]
	node.mesh = m
	node.visible = false
	node.set_meta("kind", "object_" + str(k.kind))
	node.set_meta(STREET_OBJECT, true)
	node.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_ON if k.get("shadow", false) else GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
	node.visibility_range_end = float(k.draw_m)
	# Heading: 65536ths of a turn clockwise from north (-Z); turned -h about +Y.
	var turn := Basis(Vector3.UP, -float(spec.heading) / 65536.0 * TAU)
	var at := Vector3(float(spec.at[0]) * side, float(spec.at[1]), float(spec.at[2]) * side)
	# Its size: the tile's scale, uniform (the wind shader divides by it).
	tile_node(node, t.addr, Transform3D(turn.scaled(Vector3.ONE * size), at))
	add_child(node)
	t.nodes.append(node)
	# Its collision at level 0 (the library's shape at its size): a body of
	# its own, left out of the ground's ray as a record is; its shape placed
	# by its tile as a records body's are (at a frame change too), turned
	# with it, its own size.
	var hit := object_library.collision(int(spec.kind), int(spec.variant), int(spec.model), size) if t.level == 0 else {}
	if not hit.is_empty():
		var centre: Vector3 = hit.centre
		if not is_zero_approx(centre.x) or not is_zero_approx(centre.z):
			return "%s: its collision's centre %s is off its axis (the game places a shape on the anchor's vertical)" % [k.kind, centre]
		var body := StaticBody3D.new()
		body.name = "L%d_%s_object_%s_body" % [t.level, t.id, k.kind]
		body.collision_layer = WORLD_LAYER
		body.collision_mask = 0
		body.set_meta(STREET_OBJECT, true)
		var shape := CollisionShape3D.new()
		shape.shape = hit.shape
		shape.set_meta("kind", "object_" + str(k.kind))
		shape.set_meta(STREET_OBJECT, true)
		tile_node(shape, t.addr, Transform3D(turn, at + Vector3(0, centre.y, 0)))
		body.add_child(shape)
		add_child(body)
		t.nodes.append(body)
		record_rids.append(body.get_rid())
	return ""


func _place_light(t: Dictionary, spec: Dictionary, side: float) -> void:
	var light := fixture(spec, side)
	tile_node(light, t.addr, light.transform)
	add_child(light)
	t.nodes.append(light)


func _step_tile(job: Dictionary, t: Dictionary, b: Tiles3DBuild):
	if job.phase == "build":
		var finished := b.step(0.0)
		job.last_what = b.last_stage
		if not finished:
			return false
		if b.error != "":
			_fail_tile(job, t, b.error)
			return true
		# Where a fall over it is measured from (WorldLoader.floor_under).
		t.low = b.low
		job.phase = "meshes"
		return false
	var t0 := Time.get_ticks_usec()
	job.last_what = "place " + str(job.phase)
	var nodes: Array = t.nodes
	if job.phase == "meshes":
		for m: Dictionary in b.meshes:
			var instance := MeshInstance3D.new()
			instance.name = "L%d_%s_%s" % [t.level, t.id, m.name]
			instance.mesh = m.mesh
			instance.visible = false
			instance.set_meta("kind", m.kind)
			tile_node(instance, t.addr)
			add_child(instance)
			nodes.append(instance)
		job.place_mesh_ms = (Time.get_ticks_usec() - t0) / 1000.0
		job.phase = "collision" if b.glb == null or b.glb.lights.is_empty() else "lights"
		if job.phase == "collision" and b.glb != null and not b.glb.objects.is_empty():
			job.phase = "objects"
			job.object_at = 0
		if job.phase == "lights":
			t.light_specs = b.glb.lights
			t.light_side = job.placement.side
			job.light_at = 0
		# The shared bodies' shapes (water, ground), then the records. The
		# walls' heights come from all the shared shapes before the first
		# goes in, and the walls are made in that first shape's step
		# (_edge_heights): a side that is all water (a coast) has no ground
		# vertex on it, and with the walls made in a later step a tick had
		# that tile's edge water and no wall (seen on the first place,
		# 2026-11-23, a tile mid-build during a re-base).
		var by_body := func(body: String) -> Array: return b.shapes.filter(func(x: Dictionary) -> bool: return x.body == body)
		job.shapes = by_body.call("water") + by_body.call("ground")
		job.shared_count = (job.shapes as Array).size()
		job.shapes.append_array(b.shapes.filter(func(x: Dictionary) -> bool: return x.body != "water" and x.body != "ground"))
		job.shape_at = 0
		job.place_shape_ms = 0.0
		job.place_ground_ms = 0.0
		return false
	if job.phase == "lights":
		# Bound each loader step even for a tile with a large concourse.
		var end := mini(job.light_at + 16, b.glb.lights.size())
		for i in range(job.light_at, end):
			_place_light(t, b.glb.lights[i], job.placement.side)
		job.light_at = end
		job.place_mesh_ms += (Time.get_ticks_usec() - t0) / 1000.0
		if end == b.glb.lights.size():
			job.phase = "collision" if b.glb.objects.is_empty() else "objects"
			job.object_at = 0
		return false
	if job.phase == "objects":
		# The street objects (docs/TILES3D_FORMAT.md, Street objects), a few a step.
		var last := mini(job.object_at + OBJECTS_PER_STEP, b.glb.objects.size())
		for i in range(job.object_at, last):
			var problem := _place_object(t, b.glb.objects[i], job.placement.side)
			if problem != "":
				_fail_tile(job, t, "street object %d: %s" % [i, problem])
				return true
		job.object_at = last
		job.place_mesh_ms += (Time.get_ticks_usec() - t0) / 1000.0
		if last == b.glb.objects.size():
			job.phase = "collision"
		return false
	# Collision, level 0: the shared ground and water bodies and a records body per tile,
	# one step a ground or water shape (added to the shared body in the
	# tree, as today), then the tile's records body filled outside the tree,
	# then that body added.
	var shapes: Array = job.shapes
	var at: int = job.shape_at
	if at < int(job.shared_count):
		var s: Dictionary = shapes[at]
		# Before the first shape goes in: the walls' heights from every shared
		# shape of the tile, ground and water.
		var walls := false
		if at == 0:
			walls = _edge_heights(t, shapes.slice(0, int(job.shared_count)).map(func(x: Dictionary) -> Shape3D: return x.shape))
		var collision := CollisionShape3D.new()
		collision.shape = s.shape
		collision.name = t.id
		# Its kind (ground, water; records: buildings, barriers_*, pieces, decks):
		# what a ray or a contact met (earth_tree_test, collides).
		collision.set_meta("kind", s.kind)
		tile_node(collision, t.addr, Transform3D(Basis.IDENTITY, s.origin))
		var shared: StaticBody3D = ground if s.body == "ground" else water
		shared.add_child(collision)
		nodes.append(collision)
		# The walls in the same step as the first shape: no tick with this
		# tile's ground or water at the edge and no wall.
		if walls:
			_add_walls()
		job.last_what = "place %s shape (%d triangles)" % [s.body, s.triangles]
		job.shape_at = at + 1
		job.place_ground_ms += (Time.get_ticks_usec() - t0) / 1000.0
		return false
	if at < shapes.size():
		var refused := _refused_hulls(shapes.slice(at))
		if refused != "":
			_fail_tile(job, t, refused)
			return true
		var body := StaticBody3D.new()
		body.name = t.id
		body.collision_layer = WORLD_LAYER
		body.collision_mask = 0
		for s: Dictionary in shapes.slice(at):
			if s.body != "records":
				push_error("tile %s: a %s shape after the records" % [t.key, s.body])
				continue
			var collision := CollisionShape3D.new()
			collision.shape = s.shape
			collision.set_meta("kind", s.kind)
			tile_node(collision, t.addr, Transform3D(Basis.IDENTITY, s.origin))
			if s.name != "":
				collision.name = s.name
			body.add_child(collision)
		job.body = body
		job.last_what = "fill records body (%d shapes)" % body.get_child_count()
		job.shape_at = shapes.size()
		job.place_shape_ms += (Time.get_ticks_usec() - t0) / 1000.0
		return false
	if job.has("body"):
		var body: StaticBody3D = job.body
		records.add_child(body)
		nodes.append(body)
		record_rids.append(body.get_rid())
		t.body = body
		job.last_what = "add records body"
		job.erase("body")
		job.place_shape_ms += (Time.get_ticks_usec() - t0) / 1000.0
		return false
	_log_build(job, t, b)
	t.triangles = b.triangles
	t.ground_m2 = b.ground_m2
	t.shown = false
	if t.level <= 1:
		t.glb = b.glb
	if t.level == 0:
		var times: Dictionary = b.times
		var parse_ms: float = times.parse + times.decode
		var mesh_ms: float = times.arrays + times.mesh + float(job.place_mesh_ms)
		var shape_ms: float = times.shape + float(job.place_ground_ms)
		var records_ms: float = times.records + float(job.place_shape_ms)
		quarter_times.append({
			"name": t.id, "bytes": job.bytes_in, "triangles": b.triangles, "collision_triangles": b.collision_triangles,
			"parse_ms": parse_ms, "mesh_ms": mesh_ms, "shape_ms": shape_ms, "records_ms": records_ms,
			"total_ms": parse_ms + mesh_ms + shape_ms + records_ms,
			"stages": times.duplicate(), "max_unit_ms": b.max_unit_ms,
		})
		if quarter_times.size() > 400:
			quarter_times.pop_front()
	_stage_totals(b.times)
	job.erase("build")
	return true


## Why a tile's convex hulls cannot all collide, or "": how many of them the
## physics engine refuses to build. Jolt refuses some hulls ("Hull building
## failed ..."); such a hull is left out of its body with only an engine error
## logged, and its building would not collide. A shape query with the hull (no
## motion, no collision mask: it meets nothing) has the engine build it now
## and answers nothing ([]) exactly when it could not
## (PhysicsDirectSpaceState3D.cast_motion; a hull built is kept for the body,
## not built twice). A refused hull fails the tile by the one failure rule (a
## level-0 tile stops the place, naming it).
func _refused_hulls(shapes: Array) -> String:
	return refused_hulls(shapes, get_world_3d().direct_space_state)


## The check of _refused_hulls in `space` (any physics space: the query meets nothing).
static func refused_hulls(shapes: Array, space: PhysicsDirectSpaceState3D) -> String:
	var query := PhysicsShapeQueryParameters3D.new()
	query.collision_mask = 0
	var hulls := 0
	var refused := PackedStringArray()
	for s: Dictionary in shapes:
		if s.type != "convex":
			continue
		hulls += 1
		var shape: ConvexPolygonShape3D = s.shape
		query.shape_rid = shape.get_rid()
		query.transform = Transform3D(Basis.IDENTITY, s.origin)
		if space.cast_motion(query).is_empty():
			refused.append("%s hull of %d points at %s" % [s.kind, shape.points.size(), s.origin])
	if refused.is_empty():
		return ""
	return "%d of its %d convex hulls refused by the physics engine (they would not collide): %s" % [refused.size(), hulls, ", ".join(refused.slice(0, 3)) + (" ..." if refused.size() > 3 else "")]


## A tile refused by the reader, or whose placing failed: whatever of it was
## placed is freed (nothing half-built stays). The first time it is fetched
## once more, past any cache (`?retry=1`: a damaged copy on the way); the
## second time it fails for good: listed in `failures`, counted in
## `stats.refused`, drawn as a red box: WorldLoader._tile_failed, whose rule
## stops the place for a level-0 tile.
func _fail_tile(job: Dictionary, t: Dictionary, why: String) -> void:
	_free_job_body(job)
	for node: Node in t.nodes:
		if is_instance_valid(node):
			if node is StaticBody3D and node.has_meta(STREET_OBJECT):
				record_rids.erase((node as StaticBody3D).get_rid())
			node.queue_free()
	if t.get("body") != null:
		record_rids.erase(t.body.get_rid())
		t.erase("body")
	t.erase("light_specs")
	t.erase("light_side")
	t.nodes = []
	job.erase("build")
	if not t.file.has("open_water") and not t.get("refetched", false):
		t.refetched = true
		stats.refetched = int(stats.get("refetched", 0)) + 1
		push_warning("tile %s refused (%s): fetching it once more" % [t.key, why])
		var path := files.cell_file(t.file.file)
		t.state = "wanted"
		_pending.append({"tile": t, "path": path + ("&" if path.contains("?") else "?") + "retry=1", "priority": 0.0})
		return
	stats.refused = int(stats.get("refused", 0)) + 1
	_tile_failed(t, "%s: %s" % [t.key, why])


## A build past WorldFiles.BUILD_LIMIT_S: as a refused tile (what it placed
## freed, fetched once more, then failed).
func _build_failed(job: Dictionary, why: String) -> void:
	_fail_tile(job, job.tile, why)


func _drop_job(job: Dictionary) -> void:
	_free_job_body(job)
	job.erase("build")


## Freed (a teleport, a quit, a test) while a records body waits filled
## outside the tree: no tree holds it, so it goes with the loader.
func _notification(what: int) -> void:
	if what == NOTIFICATION_PREDELETE:
		for job: Dictionary in _jobs:
			_free_job_body(job)


## The records body filled outside the tree and not added yet, freed.
static func _free_job_body(job: Dictionary) -> void:
	if job.has("body"):
		var body: Node = job.body
		if is_instance_valid(body) and body.get_parent() == null:
			body.free()
		job.erase("body")


func _log_build(job: Dictionary, t: Dictionary, b: Tiles3DBuild) -> void:
	var read: Dictionary = job.get("read", {})
	var glb := b.glb
	build_log.append({"key": t.key, "level": t.level, "bytes": job.bytes_in,
		"json_bytes": job.get("json_bytes", 0),
		"decoded_bytes": maxi(glb._fallback_length, 0) if glb != null else 0,
		"read_ms": read.get("read_ms", -1.0), "read_wait_ms": read.get("wait_ms", -1),
		"stages": b.times.duplicate(), "place_ms": float(job.get("place_mesh_ms", 0.0)) + float(job.get("place_ground_ms", 0.0)) + float(job.get("place_shape_ms", 0.0)),
		"steps": int(job.get("steps", 0)) + 1, "max_step_ms": float(job.get("max_step_ms", 0.0)), "build_ms": float(job.get("ms", 0.0))})
	if build_log.size() > BUILD_LOG:
		build_log.pop_front()


## Build time per stage over all tiles (ms), in stats.
func _stage_totals(times: Dictionary) -> void:
	var totals: Dictionary = stats.get_or_add("stage_ms", {})
	for k: String in times:
		totals[k] = float(totals.get(k, 0.0)) + float(times[k])


## The game's material of that name for a level's set; null for a name the
## game does not have (the tile is then refused).
func _material(set: int, name: String) -> Material:
	return _materials[set].get(name)


## Unloading a tile mid-build: besides what WorldLoader frees (the nodes
## placed), the records body filled but not yet in the tree (job.body), which
## no tree or list holds and would leak; and the build itself.
func _unload(t: Dictionary) -> void:
	for job: Dictionary in _jobs:
		if is_same(job.tile, t):
			_free_job_body(job)
			job.erase("build")
	super(t)
	t.erase("light_specs")
	t.erase("light_side")
	t.erase("glb")
	t.erase("refetched")
