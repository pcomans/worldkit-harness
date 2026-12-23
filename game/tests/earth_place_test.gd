extends SceneTree
## A built place in the world tree on the Earth loader (the one loader,
## PHP-218; it was slice_test, which ran on the WHFM place and the
## --tileset place loader), headless:
##   Godot --headless --fixed-fps 60 --path game --script res://tests/earth_place_test.gd -- --world=real --world-file=<world>/tileset.json
##     [--start=<a start's name>] [--stats=<the build's stats.json>] [--out=<file.json>] [--only=a,b,c,d,e,f]
## Loads the world round its start (the world's first, or --start's: the
## loader's car start there) and tests the start's cell, "the cell" below:
## its sixteen level-0 tiles, which the Earth loader keeps as `quarters`.
## The roads and the flattened reference ground come from the drawn level-0
## meshes (their road_vehicle surfaces; the ground less its skirts); the
## seams walked and driven across are the cell's middle lines (level-0 and
## level-1 borders). The cell's edge in (f) is the outer edge of the data (a
## world of that one cell; with more, (f) finds no land run up to the edge
## and says so).
## (a) a.counts: every level-0 tile loaded: its ground collision holds every
##     drawn ground triangle; a.stats: its ground triangles per feature key
##     against the build's stats.json (--stats; not run without it); a.barriers:
##     as many drawn barrier boxes as collision hulls at drawn corners;
## (b) drops walkers on a grid and at the seams and road edges, walks
##     and runs them (PlayerController.SPEEDS' walk and run), and reports falls through the ground, lost floor
##     contact and vertical speed;
## (c) drives the car with rigid wheels along the road from the car start
##     and along roads across each seam, at 5, 15 and 30 m/s, on the
##     cell, on the same triangles flattened, and on a flat box: chassis
##     vertical acceleration and each wheel's contact normal changes;
## (d) the same with the raycast car; (c) and (d) measure: only a car
## that falls (through the ground or off it) fails them, the readings are
## for reading, and a drive that never held its speed measured nothing
## (listed; none measured at all is "not run");
## (e) both cars dropped from 30 and 120 m at the car start must come to
##     rest on the ground (cars against thin barriers: car_barrier_test.gd);
## (f) the cell's edge: both cars driven at 30 and 40 m/s at each outer edge
##     with land up to it must stop inside the cell, on the ground (nothing
##     beyond the cell collides), from a start where a car overlaps nothing
##     but air; and the player's capsule stays off when it gets out of one
##     car and straight into another in the same tick. From the load on,
##     every physics frame: no level-0 ground or water collides at the outer
##     edge of the data while the wall there is not built
##     (Place.edge_wall_gaps).
## Prints a summary and writes everything to --out. Exits 1 when a check
## fails, a script error happens, or a section does not run
## (tests/support/test_run.gd): its sections are a.counts, a.stats,
## a.barriers, b.walkers, c.drives, d.drives, e.drop, f.edges and
## f.capsule; one that cannot run on a place (no wall, no land run up to the
## outer edge) says "not run: <reason>" and fails unless the caller passes
## --not-applicable=<section>,... `--only=` with a letter that is no section
## fails.

const FLAT_TESS_Y := -200.0
const FLAT_BOX_Y := -400.0
const RASTER := 0.25
const SPEEDS := [5.0, 15.0, 30.0]
const TestRun := preload("res://tests/support/test_run.gd")
const Place := preload("res://tests/support/place.gd")

var loader: WorldLoader
var report := {}
var failures: PackedStringArray = []
var run: TestRun
var _t0 := 0
var only := "abcdef"
var route_filter := ""
var start_cell := ""
var ground_filter := ""
var out_path := ""
var seam_x := 0.0
var seam_z := 0.0
var bounds := {}
## The start cell's level-0 tiles: {name, tile, glb}; and every level-0
## tile loaded, for (a).
var quarter_data: Array = []
var loaded_quarters: Array = []
var road := PackedByteArray()
var road_w := 0
var road_h := 0
var stats_path := ""


func _initialize() -> void:
	for arg in OS.get_cmdline_user_args():
		if arg.begins_with("--out="):
			out_path = arg.trim_prefix("--out=")
		elif arg.begins_with("--route="):
			route_filter = arg.trim_prefix("--route=")
		elif arg.begins_with("--ground="):
			ground_filter = arg.trim_prefix("--ground=")
		elif arg.begins_with("--only="):
			only = arg.trim_prefix("--only=").replace(",", "")
			if only == "":
				failures.append("--only= names no section (a to f): nothing would run")
			for letter in only:
				if not letter in "abcdef":
					failures.append("--only=%s: %s is no section letter (a to f)" % [only, letter])
		elif arg.begins_with("--start="):
			start_cell = arg.trim_prefix("--start=")
		elif arg.begins_with("--stats="):
			stats_path = arg.trim_prefix("--stats=")
	var sections := ["load"]
	for part: Array in [["a", ["a.counts", "a.barriers", "a.stats"]], ["b", ["b.walkers"]], ["c", ["c.drives"]], ["d", ["d.drives"]], ["e", ["e.drop"]], ["f", ["f.edges", "f.capsule"]]]:
		if part[0] in only:
			sections.append_array(part[1])
	run = TestRun.start("earth_place_test", sections, self, func() -> PackedStringArray: return failures, 600.0) as TestRun
	_t0 = Time.get_ticks_usec()
	run.main(_run, _write_report)


func _write_report() -> void:
	report.seconds = (Time.get_ticks_usec() - _t0) / 1e6
	report.failures = run.problems()
	if out_path != "":
		FileAccess.open(out_path, FileAccess.WRITE).store_string(JSON.stringify(report, "  "))


func _run() -> void:
	var world_file := RunOptions.value("world-file")
	if RunOptions.value("world") != "real" or world_file == "":
		for section in run.required:
			run.not_run(section, "give --world=real --world-file=<the world's tileset.json>")
		return
	var earth := EarthLoader.new()
	loader = earth
	loader.start_cell = start_cell
	root.add_child(loader)
	var files := Tiles3DFiles.new("", false)
	files.set_meta("world_kind", "real")
	files.set_meta("world_file", world_file)
	loader.start(files)
	# Every physics frame, from the start: no ground or water on the data's edge without its wall.
	var gaps_seen := {}
	physics_frame.connect(func() -> void:
		for gap: String in Place.edge_wall_gaps(loader):
			if not gaps_seen.has(gap):
				gaps_seen[gap] = true
				failures.append("level-0 tile %s collides at the edge of the data and the wall there is not built (a physics frame without it)" % gap))
	await loader.loaded
	report.engine = {"version": Engine.get_version_info().string, "physics_engine": ProjectSettings.get_setting("physics/3d/physics_engine"), "physics_ticks": Engine.physics_ticks_per_second}
	var cell := str(loader.index.car_start.cell)
	bounds = {"min_x": INF, "min_z": INF, "max_x": -INF, "max_z": -INF}
	for q: Dictionary in loader.quarters:
		if q.l0.state == "built":
			loaded_quarters.append({"name": q.name, "tile": q.l0, "glb": q.l0.glb})
		if q.cell != cell:
			continue
		if q.l0.state != "built":
			failures.append("the start cell's quarter %s is not loaded at level 0 (%s)" % [q.name, q.l0.state])
			continue
		quarter_data.append(loaded_quarters[-1])
		bounds.min_x = minf(bounds.min_x, q.rect[0])
		bounds.min_z = minf(bounds.min_z, q.rect[1])
		bounds.max_x = maxf(bounds.max_x, q.rect[2])
		bounds.max_z = maxf(bounds.max_z, q.rect[3])
	if quarter_data.is_empty():
		failures.append("no level-0 tile of the start cell %s loaded: nothing to test" % cell)
		return
	# The seams: the cell's middle lines (a level-1 and level-0 border each).
	seam_x = (float(bounds.min_x) + float(bounds.max_x)) / 2.0
	seam_z = (float(bounds.min_z) + float(bounds.max_z)) / 2.0
	run.done("load")
	_rasterise_roads()
	# The first physics ticks with the new shapes in the world.
	var physics_ms := []
	for i in 5:
		await physics_frame
		physics_ms.append(Performance.get_monitor(Performance.TIME_PHYSICS_PROCESS) * 1000.0)
	report.first_physics_ms = physics_ms
	if "a" in only:
		_test_tile_counts()
		_test_tile_barrier_collision()
	if "b" in only:
		await _test_walkers()
	_add_references()
	if "c" in only:
		await _test_drives("wheeled")
	if "d" in only:
		await _test_drives("raycast")
	if "e" in only:
		await _test_drop()
	if "f" in only:
		await _test_edges()


# --- (a) counts and load times.

# --- Roads: a raster of the road:vehicle triangles, and routes along them.

func _rasterise_roads() -> void:
	road_w = ceili((bounds.max_x - bounds.min_x) / RASTER)
	road_h = ceili((bounds.max_z - bounds.min_z) / RASTER)
	road.resize(road_w * road_h)
	road.fill(0)
	for q: Dictionary in quarter_data:
		var faces := _drawn_faces(q.tile, ["ground"], "road_vehicle")
		for t in range(0, faces.size(), 3):
			_raster_triangle(faces[t], faces[t + 1], faces[t + 2])


func _raster_triangle(a: Vector3, b: Vector3, c: Vector3) -> void:
	var tri := PackedVector2Array([Vector2(a.x, a.z), Vector2(b.x, b.z), Vector2(c.x, c.z)])
	var c0 := floori((minf(a.x, minf(b.x, c.x)) - bounds.min_x) / RASTER)
	var c1 := floori((maxf(a.x, maxf(b.x, c.x)) - bounds.min_x) / RASTER)
	var r0 := floori((minf(a.z, minf(b.z, c.z)) - bounds.min_z) / RASTER)
	var r1 := floori((maxf(a.z, maxf(b.z, c.z)) - bounds.min_z) / RASTER)
	for r in range(maxi(r0, 0), mini(r1, road_h - 1) + 1):
		for col in range(maxi(c0, 0), mini(c1, road_w - 1) + 1):
			var p := Vector2(bounds.min_x + (col + 0.5) * RASTER, bounds.min_z + (r + 0.5) * RASTER)
			if Geometry2D.is_point_in_polygon(p, tri):
				road[r * road_w + col] = 1


func on_road(p: Vector2) -> bool:
	var col := floori((p.x - bounds.min_x) / RASTER)
	var r := floori((p.y - bounds.min_z) / RASTER)
	return col >= 0 and r >= 0 and col < road_w and r < road_h and road[r * road_w + col] == 1


## Follows the road from `start` along `heading` (plan) for up to `length`
## metres: every 2 m, the centre of the road's cross-section perpendicular to
## the heading, around the point straight ahead; it stops 6 m inside the
## cell's edge, where the cell's collision ends.
func follow(start: Vector2, heading: Vector2, length: float) -> PackedVector2Array:
	var path := PackedVector2Array([start])
	var p := start
	var h := heading.normalized()
	var travelled := 0.0
	while travelled < length:
		var ahead := p + h * 2.0
		if ahead.x < bounds.min_x + 6.0 or ahead.x > bounds.max_x - 6.0 or ahead.y < bounds.min_z + 6.0 or ahead.y > bounds.max_z - 6.0:
			break
		if not on_road(ahead):
			var found := false
			for turn: float in [8.0, -8.0, 16.0, -16.0, 25.0, -25.0, 35.0, -35.0, 50.0, -50.0]:
				if not found and on_road(p + h.rotated(deg_to_rad(turn)) * 2.0):
					h = h.rotated(deg_to_rad(turn))
					ahead = p + h * 2.0
					found = true
			if not found:
				break
		var side := Vector2(-h.y, h.x)
		var lo := 0.0
		while lo > -10.0 and on_road(ahead + side * (lo - RASTER)):
			lo -= RASTER
		var hi := 0.0
		while hi < 10.0 and on_road(ahead + side * (hi + RASTER)):
			hi += RASTER
		# A junction widens the cross-section: hold the line through it.
		var centre := ahead + side * ((lo + hi) * 0.5) if hi - lo < 9.0 else ahead
		h = (h * 2.0 + (centre - p).normalized()).normalized()
		travelled += p.distance_to(centre)
		p = centre
		path.append(p)
	# Smoothed over five points, so the cross-sections' raster steps do not
	# read as corners.
	var smooth := path.duplicate()
	for i in range(2, path.size() - 2):
		smooth[i] = (path[i - 2] + path[i - 1] + path[i] + path[i + 1] + path[i + 2]) / 5.0
	return smooth


## Routes: the road from the car start, and across each quarter seam a road
## followed 120 m back from the seam and 120 m on.
func routes() -> Array:
	var start: Dictionary = loader.index.car_start
	var s := Vector2(start.position[0], start.position[2])
	var list := [{"name": "car_start_road", "path": follow(s, Vector2(start.forward[0], start.forward[2]), 230.0)}]
	var crossings := []
	var z := float(bounds.min_z) + 1.0
	var run_start := NAN
	while z < float(bounds.max_z):
		var road_here := on_road(Vector2(seam_x, z))
		if road_here and is_nan(run_start):
			run_start = z
		elif not road_here and not is_nan(run_start):
			crossings.append({"seam": "x", "at": Vector2(seam_x, (run_start + z) * 0.5), "normal": Vector2(1.0, 0.0)})
			run_start = NAN
		z += RASTER
	var x := float(bounds.min_x) + 1.0
	run_start = NAN
	while x < float(bounds.max_x):
		var road_here := on_road(Vector2(x, seam_z))
		if road_here and is_nan(run_start):
			run_start = x
		elif not road_here and not is_nan(run_start):
			crossings.append({"seam": "z", "at": Vector2((run_start + x) * 0.5, seam_z), "normal": Vector2(0.0, 1.0)})
			run_start = NAN
		x += RASTER
	for c: Dictionary in crossings:
		var back := follow(c.at, -c.normal, 120.0)
		back.reverse()
		var on := follow(c.at, c.normal, 120.0)
		back.append_array(on.slice(1))
		if back.size() > 20:
			list.append({"name": "seam_%s_%.0f_%.0f" % [c.seam, c.at.x, c.at.y], "path": back})
	return list


# --- (b) walkers.

func _test_walkers() -> void:
	var plans := []
	var step := 25.0
	var directions := [Vector2(1, 0.4), Vector2(-0.4, 1), Vector2(-1, -0.4), Vector2(0.4, -1)]
	var k := 0
	var gx := float(bounds.min_x) + 8.0
	while gx < float(bounds.max_x) - 8.0:
		var gz := float(bounds.min_z) + 8.0
		while gz < float(bounds.max_z) - 8.0:
			var d: Vector2 = directions[k % 4].normalized()
			k += 1
			plans.append({"kind": "grid", "from": Vector2(gx, gz), "dir": d, "length": 24.0})
			gz += step
		gx += step
	# Across the seams, and along them exactly.
	var t := float(bounds.min_z) + 6.0
	while t < float(bounds.max_z) - 6.0:
		plans.append({"kind": "seam_across", "from": Vector2(seam_x - 5.0, t), "dir": Vector2(1, 0), "length": 10.0})
		plans.append({"kind": "seam_along", "from": Vector2(seam_x, t), "dir": Vector2(0, 1), "length": 10.0})
		t += 10.0
	t = float(bounds.min_x) + 6.0
	while t < float(bounds.max_x) - 6.0:
		plans.append({"kind": "seam_across", "from": Vector2(t, seam_z - 5.0), "dir": Vector2(0, 1), "length": 10.0})
		plans.append({"kind": "seam_along", "from": Vector2(t, seam_z), "dir": Vector2(1, 0), "length": 10.0})
		t += 10.0
	# Along road edges (an edge cell next to a road cell), and across them.
	var edges := _road_edges(40)
	for e: Dictionary in edges:
		plans.append({"kind": "road_edge_along", "from": e.at, "dir": e.along, "length": 10.0})
		plans.append({"kind": "road_edge_across", "from": e.at - e.across * 3.0, "dir": e.across, "length": 6.0})
	var results := []
	for speed: float in [PlayerController.SPEEDS.walk, PlayerController.SPEEDS.run]:
		results.append_array(await _walk(plans, speed))
	var summary := {}
	for r: Dictionary in results:
		var key := "%s@%d" % [r.kind, r.speed]
		var s: Dictionary = summary.get_or_add(key, {"walkers": 0, "fell_through": 0, "floor_lost_ticks": 0, "walkers_losing_floor": 0, "max_abs_vy": 0.0, "max_ground_gap": 0.0, "vy_spikes_over_3": 0, "stalled": 0})
		s.walkers += 1
		s.fell_through += 1 if r.fell else 0
		s.floor_lost_ticks += r.floor_lost
		s.walkers_losing_floor += 1 if r.floor_lost > 0 else 0
		s.max_abs_vy = maxf(s.max_abs_vy, r.max_abs_vy)
		s.max_ground_gap = maxf(s.max_ground_gap, r.max_gap)
		s.vy_spikes_over_3 += r.spikes
		s.stalled += 1 if r.travelled < r.length * 0.5 else 0
		if r.fell:
			failures.append("walker %s from %s fell through at %s" % [key, r.from, r.fell_at])
	report.walkers = {"summary": summary, "worst": _worst(results, "max_abs_vy", 8), "floor_lost": results.filter(func(r: Dictionary) -> bool: return r.floor_lost > 0).slice(0, 20)}
	print("(b) walkers: ", JSON.stringify(summary))
	var moved := results.filter(func(r: Dictionary) -> bool: return r.travelled >= r.length * 0.5)
	if results.is_empty():
		run.not_run("b.walkers", "none of %d walker plans starts and ends on open land" % plans.size())
	elif moved.is_empty():
		run.not_run("b.walkers", "every one of %d walkers stalled (under half its way): nothing walked" % results.size())
	else:
		run.done("b.walkers")


## Walkers on the plans that start and end on land (the ground body hit, above
## the water), all at once, walking or running.
func _walk(plans: Array, speed: float) -> Array:
	var walkers := []
	for plan: Dictionary in plans:
		var from: Vector2 = plan.from
		var to: Vector2 = from + plan.dir * plan.length
		var ok := true
		for f: float in [0.0, 0.25, 0.5, 0.75, 1.0]:
			ok = ok and _open_land(from.lerp(to, f))
		if not ok:
			continue
		var w := PlayerController.new(false)
		w.collision_mask = WorldLoader.WORLD_LAYER
		w.run_speed_mps = speed
		w.walk_speed_mps = speed
		root.add_child(w)
		w.global_position = Vector3(from.x, loader.ground_height(Vector3(from.x, 0.0, from.y)) + 0.3, from.y)
		walkers.append({"node": w, "plan": plan, "y": [], "floor": [], "gap": []})
	# Settle onto the ground, then walk.
	for i in 40:
		await physics_frame
	var ticks := 0
	for wk: Dictionary in walkers:
		ticks = maxi(ticks, ceili(wk.plan.length / speed * 60.0) + 10)
		var d: Vector2 = wk.plan.dir
		wk.node.input_override = Vector2(d.x, d.y)
		wk.start = wk.node.global_position
	var space := root.get_world_3d().direct_space_state
	var query := PhysicsRayQueryParameters3D.new()
	query.collision_mask = WorldLoader.WORLD_LAYER
	for tick in ticks:
		await physics_frame
		for wk: Dictionary in walkers:
			var w: PlayerController = wk.node
			if w.input_override != Vector2.ZERO and Vector2(w.global_position.x - wk.start.x, w.global_position.z - wk.start.z).length() >= wk.plan.length:
				w.input_override = Vector2.ZERO
			var p := w.global_position
			query.from = p + Vector3.UP * 30.0
			query.to = p + Vector3.DOWN * 60.0
			query.exclude = [w.get_rid()] + loader.record_rids
			var hit := space.intersect_ray(query)
			wk.y.append(p.y)
			wk.floor.append(w.is_on_floor())
			var touched := []
			for c in w.get_slide_collision_count():
				touched.append(w.get_slide_collision(c).get_collider().name)
			wk.get_or_add("touch", []).append([snappedf(p.x, 0.01), snappedf(p.z, 0.01), touched])
			wk.gap.append(p.y - hit.position.y if not hit.is_empty() else NAN)
	var results := []
	for wk: Dictionary in walkers:
		var w: PlayerController = wk.node
		var ys: Array = wk.y
		var floor_lost := 0
		var max_vy := 0.0
		var max_at := []
		var spikes := 0
		var max_gap := 0.0
		var fell := false
		var fell_at := Vector3.ZERO
		for i in ys.size():
			if i > 0:
				var vy: float = (ys[i] - ys[i - 1]) * 60.0
				if absf(vy) > max_vy:
					max_vy = absf(vy)
					max_at = wk.touch[i]
				if absf(vy) > 3.0:
					spikes += 1
			if not wk.floor[i]:
				floor_lost += 1
			var gap: float = wk.gap[i]
			if not is_nan(gap):
				max_gap = maxf(max_gap, absf(gap))
				if gap < -0.3 and not fell:
					fell = true
					fell_at = w.global_position
		var travelled := Vector2(w.global_position.x - wk.start.x, w.global_position.z - wk.start.z).length()
		results.append({"kind": wk.plan.kind, "speed": speed, "from": [snappedf(wk.plan.from.x, 0.1), snappedf(wk.plan.from.y, 0.1)], "length": wk.plan.length,
			"travelled": snappedf(travelled, 0.01), "floor_lost": floor_lost, "max_abs_vy": snappedf(max_vy, 0.001), "max_vy_at": max_at, "spikes": spikes,
			"max_gap": snappedf(max_gap, 0.001), "fell": fell, "fell_at": [fell_at.x, fell_at.y, fell_at.z]})
		w.queue_free()
	await physics_frame
	return results


## Whether a point is open land: a ray down meets the ground first (not a
## building or barrier), above the water.
func _open_land(p: Vector2) -> bool:
	var query := PhysicsRayQueryParameters3D.create(Vector3(p.x, 200.0, p.y), Vector3(p.x, -100.0, p.y), WorldLoader.WORLD_LAYER)
	var hit := root.get_world_3d().direct_space_state.intersect_ray(query)
	return not hit.is_empty() and hit.collider == loader.ground and hit.position.y > loader.water_level + 0.3


## Up to `count` points on road edges, spread out: a road cell beside a
## non-road cell to its east, the edge's direction from the raster's gradient
## over the cells around it.
func _road_edges(count: int) -> Array:
	var found := []
	for r in range(4, road_h - 4, 8):
		for col in range(4, road_w - 4):
			var i := r * road_w + col
			if road[i] == 1 and road[i + 1] == 0:
				var gx := 0.0
				var gz := 0.0
				for k in range(-2, 3):
					gx += float(road[i + k * road_w + 2]) - float(road[i + k * road_w - 2])
					gz += float(road[i + 2 * road_w + k]) - float(road[i - 2 * road_w + k])
				var across := -Vector2(gx, gz).normalized()
				found.append({"at": Vector2(bounds.min_x + (col + 1) * RASTER, bounds.min_z + (r + 0.5) * RASTER), "across": across, "along": Vector2(-across.y, across.x)})
	var picked := []
	var stride := maxf(1.0, float(found.size()) / count)
	var f := 0.0
	while int(f) < found.size() and picked.size() < count:
		picked.append(found[int(f)])
		f += stride
	return picked


func _worst(rows: Array, key: String, n: int) -> Array:
	var sorted := rows.duplicate()
	sorted.sort_custom(func(a: Dictionary, b: Dictionary) -> bool: return a[key] > b[key])
	return sorted.slice(0, n)


# --- References: the cell's land triangles flattened, and a flat box.

func _add_references() -> void:
	var flat := StaticBody3D.new()
	flat.collision_layer = WorldLoader.WORLD_LAYER
	root.add_child(flat)
	for q: Dictionary in quarter_data:
		var faces := _drawn_faces(q.tile, ["ground"])
		for i in faces.size():
			faces[i].y = FLAT_TESS_Y
		var shape := ConcavePolygonShape3D.new()
		shape.set_faces(faces)
		var collision := CollisionShape3D.new()
		collision.shape = shape
		flat.add_child(collision)
	var box := BoxShape3D.new()
	box.size = Vector3(2000.0, 10.0, 2000.0)
	var collision := CollisionShape3D.new()
	collision.shape = box
	collision.position = Vector3((bounds.min_x + bounds.max_x) * 0.5, FLAT_BOX_Y - 5.0, (bounds.min_z + bounds.max_z) * 0.5)
	var plane := StaticBody3D.new()
	plane.collision_layer = WorldLoader.WORLD_LAYER
	plane.add_child(collision)
	root.add_child(plane)


# --- (c), (d) drives.

func _make_car(kind: String) -> Car:
	var car: Car = WheeledCar.new() if kind == "wheeled" else RaycastCar.new()
	root.add_child(car)
	car.occupied = true
	return car


func _test_drives(kind: String) -> void:
	var rows := []
	var all_routes := routes()
	report["routes"] = all_routes.map(func(r: Dictionary) -> Dictionary: return {"name": r.name, "points": r.path.size(), "from": [r.path[0].x, r.path[0].y], "to": [r.path[-1].x, r.path[-1].y]})
	for route: Dictionary in all_routes:
		if route_filter != "" and not route_filter in route.name:
			continue
		for ground: String in ["cell", "flat_triangles", "flat_box"]:
			if ground_filter != "" and not ground_filter in ground:
				continue
			for speed: float in SPEEDS:
				var car := _make_car(kind)
				var row := await _drive(car, route, ground, speed)
				car.queue_free()
				await physics_frame
				rows.append(row)
	report["drives_" + kind] = rows
	_track_image(all_routes, rows, kind)
	var section := ("c" if kind == "wheeled" else "d") + ".drives"
	var measured := rows.filter(func(r: Dictionary) -> bool: return r.steady_ticks > 0)
	if rows.is_empty():
		run.not_run(section, "no drive: no route%s" % ((" matches --route=" + route_filter) if route_filter != "" else ""))
	elif measured.is_empty():
		run.not_run(section, "none of %d drives held its speed, so nothing was measured" % rows.size())
	else:
		run.done(section)
	print("(%s) drives (measured, not judged: only a car that falls fails):" % ("c" if kind == "wheeled" else "d"))
	for r: Dictionary in rows:
		print("  %-26s %-14s %4.0f m/s  steady %5.1f m  |ay| p50 %5.2f p95 %5.2f p99 %6.2f max %6.2f  >5: %3d  seam max %6.2f  normal p99 %5.2f max %6.2f deg  hops %d  off road %3.0f%%  %s" % [
			r.route, r.ground, r.speed, r.steady_m, r.ay_p50, r.ay_p95, r.ay_p99, r.ay_max, r.ay_over_5, r.seam_ay_max, r.normal_p99, r.normal_max, r.hops, r.off_road_pct, r.end])
	for r: Dictionary in rows:
		if r.steady_ticks == 0:
			print("  not measured (never held its speed): %s %s %.0f m/s, ended: %s" % [r.route, r.ground, r.speed, r.end])
		if r.end == "fell":
			failures.append("(%s) %s on %s at %.0f m/s: the car fell (through the ground or off it) at %s" % ["c" if kind == "wheeled" else "d", r.route, r.ground, r.speed, r.end_at])


## Pure pursuit along the route at `speed` (slower where a corner ahead
## needs it) on one of the grounds; logs each tick while the car holds the
## speed (within 15 %, once it has reached it).
func _drive(car: Car, route: Dictionary, ground: String, speed: float) -> Dictionary:
	var path: PackedVector2Array = route.path
	var base_y := 0.0
	if ground == "flat_triangles":
		base_y = FLAT_TESS_Y
	elif ground == "flat_box":
		base_y = FLAT_BOX_Y
	var p0 := path[0]
	var h0 := (path[mini(3, path.size() - 1)] - p0).normalized()
	var y0 := loader.ground_height(Vector3(p0.x, 0.0, p0.y)) if ground == "cell" else base_y
	var forward := Vector3(h0.x, 0.0, h0.y)
	car.place(Transform3D(Basis.looking_at(forward, Vector3.UP), Vector3(p0.x, y0 + 0.45, p0.y)))
	for i in 30:
		await physics_frame
	car.launch(minf(speed, _corner_speed(path, 0)))
	var ays := PackedFloat32Array()
	var normal_steps := PackedFloat32Array()
	var seam_ay := 0.0
	var hops := 0
	var off_road := 0
	var steady_ticks := 0
	var last_vy := 0.0
	var last_normals: Array[Vector3] = car.wheel_normals().duplicate()
	var last_p := Vector2(p0.x, p0.y)
	var steady_m := 0.0
	var index := 0
	var end := "route end"
	var reached_speed := false
	var track := PackedVector2Array()
	for tick in 60 * 40:
		var b := car.body
		var pos := b.global_position
		if tick % 10 == 0:
			track.append(Vector2(pos.x, pos.z))
		var p := Vector2(pos.x, pos.z)
		while index < path.size() - 1 and path[index].distance_to(p) < maxf(6.0, 0.6 * absf(car.forward_speed())):
			index += 1
		if index >= path.size() - 1 and p.distance_to(path[-1]) < 8.0:
			break
		var target := path[index]
		var local := b.global_transform.affine_inverse() * Vector3(target.x, pos.y, target.y)
		var alpha := atan2(-local.x, -local.z)
		var lookahead := maxf(4.0, Vector2(local.x, local.z).length())
		car.set("steer_override", atan(2.0 * 2.8 * sin(alpha) / lookahead))
		var v := car.forward_speed()
		car.drive_input = clampf((minf(speed, _corner_speed(path, index)) - v) * 0.6, -1.0, 1.0)
		await physics_frame
		var vy := b.linear_velocity.y
		var ay := (vy - last_vy) * Engine.physics_ticks_per_second
		last_vy = vy
		var normals := car.wheel_normals()
		reached_speed = reached_speed or absf(v - speed) < 0.1 * speed
		if reached_speed and absf(v - speed) < 0.15 * speed:
			steady_ticks += 1
			steady_m += Vector2(b.global_position.x, b.global_position.z).distance_to(last_p)
			ays.append(absf(ay))
			if absf(p.x - seam_x) < 3.0 or absf(p.y - seam_z) < 3.0:
				seam_ay = maxf(seam_ay, absf(ay))
			for w in 4:
				if normals[w] != Vector3.ZERO and last_normals[w] != Vector3.ZERO:
					normal_steps.append(rad_to_deg(normals[w].angle_to(last_normals[w])))
				elif normals[w] == Vector3.ZERO and last_normals[w] != Vector3.ZERO:
					hops += 1
			if ground != "flat_box" and not on_road(p):
				off_road += 1
		last_normals = normals.duplicate()
		last_p = Vector2(b.global_position.x, b.global_position.z)
		if b.global_position.y < base_y - 5.0 or (ground == "cell" and b.global_position.y < loader.water_level - 2.0):
			end = "fell"
			break
		if b.global_transform.basis.y.dot(Vector3.UP) < 0.3:
			end = "overturned"
			break
	ays.sort()
	normal_steps.sort()
	var row := {"route": route.name, "ground": ground, "speed": speed, "steady_ticks": steady_ticks, "steady_m": snappedf(steady_m, 0.1),
		"ay_p50": _pct(ays, 0.5), "ay_p95": _pct(ays, 0.95), "ay_p99": _pct(ays, 0.99), "ay_max": ays[-1] if not ays.is_empty() else 0.0,
		"ay_over_2": _count_over(ays, 2.0), "ay_over_5": _count_over(ays, 5.0), "ay_over_10": _count_over(ays, 10.0), "seam_ay_max": seam_ay,
		"normal_p50": _pct(normal_steps, 0.5), "normal_p99": _pct(normal_steps, 0.99), "normal_max": normal_steps[-1] if not normal_steps.is_empty() else 0.0,
		"normal_over_1deg": _count_over(normal_steps, 1.0), "hops": hops, "off_road_pct": 100.0 * off_road / maxf(1.0, steady_ticks), "end": end,
		"progress": float(index) / maxf(1.0, path.size() - 1), "end_at": [car.body.global_position.x, car.body.global_position.y, car.body.global_position.z], "track": track}
	return row


## The speed for the sharpest turn in the next 30 m of the path: about
## 4.5 m/s² sideways.
func _corner_speed(path: PackedVector2Array, from: int) -> float:
	var slowest := INF
	for i in range(maxi(from, 1), mini(from + 15, path.size() - 6)):
		var turn := absf((path[i] - path[i - 1]).angle_to(path[i + 5] - path[i + 4]))
		var length := path[i - 1].distance_to(path[i + 5])
		slowest = minf(slowest, sqrt(4.5 * length / maxf(turn, 0.001)))
	return slowest


## The road raster with the routes (red) and the cars' tracks per ground
## (cell blue, flat triangles green, flat box orange), beside --out.
func _track_image(all_routes: Array, rows: Array, kind: String) -> void:
	if out_path == "":
		return
	var image := Image.create(road_w, road_h, false, Image.FORMAT_RGB8)
	for r in road_h:
		for col in road_w:
			image.set_pixel(col, r, Color(0.45, 0.45, 0.45) if road[r * road_w + col] == 1 else Color(0.9, 0.9, 0.85))
	var colors := {"cell": Color(0.1, 0.2, 0.9), "flat_triangles": Color(0.1, 0.7, 0.2), "flat_box": Color(0.95, 0.55, 0.1)}
	for row: Dictionary in rows:
		for q: Vector2 in row.track:
			_dot(image, q, colors[row.ground], 1)
	for route: Dictionary in all_routes:
		for q: Vector2 in route.path:
			_dot(image, q, Color(0.9, 0.1, 0.1), 2)
	image.save_png(out_path.get_basename() + "-tracks-%s.png" % kind)


func _dot(image: Image, q: Vector2, color: Color, radius: int) -> void:
	var col := int((q.x - bounds.min_x) / RASTER)
	var r := int((q.y - bounds.min_z) / RASTER)
	for dr in range(-radius, radius + 1):
		for dc in range(-radius, radius + 1):
			if col + dc >= 0 and col + dc < road_w and r + dr >= 0 and r + dr < road_h:
				image.set_pixel(col + dc, r + dr, color)


func _pct(sorted: PackedFloat32Array, f: float) -> float:
	return sorted[mini(sorted.size() - 1, int(sorted.size() * f))] if not sorted.is_empty() else 0.0


func _count_over(sorted: PackedFloat32Array, limit: float) -> int:
	var n := 0
	for v in sorted:
		if v > limit:
			n += 1
	return n


# --- (e) drops.

## Both cars dropped from 30 and 120 m at the car start: each must come to
## rest on the ground, not under it. (Cars against thin barriers:
## tests/car_barrier_test.gd.)
func _test_drop() -> void:
	var rows := []
	var start: Dictionary = loader.index.car_start
	var drop_at := Vector3(start.position[0], start.position[1], start.position[2])
	for kind: String in ["wheeled", "raycast"]:
		for height: float in [30.0, 120.0]:
			var car := _make_car(kind)
			car.occupied = false
			car.place(Transform3D(Basis.IDENTITY, drop_at + Vector3.UP * height))
			var lowest := INF
			for i in 60 * 8:
				await physics_frame
				lowest = minf(lowest, car.body.global_position.y)
			var rest := car.body.global_position
			var ground_y := loader.ground_height(rest)
			var under := is_nan(ground_y) or rest.y < ground_y - 0.2
			rows.append({"car": kind, "test": "drop", "height_m": height, "impact_mps": sqrt(2.0 * 9.8 * height), "rest_y": rest.y, "ground_y": null if is_nan(ground_y) else ground_y, "lowest_y": lowest, "through": under})
			if under:
				failures.append("%s dropped from %.0f m ended under the ground (or off it: ground %s)" % [kind, height, "none" if is_nan(ground_y) else "%.2f" % ground_y])
			car.queue_free()
			await physics_frame
	run.done("e.drop")
	report.drops = rows
	print("(e) drops:")
	for r: Dictionary in rows:
		print("  ", JSON.stringify(r))


# --- (f) the cell's edge, and getting straight into another car.

func _test_edges() -> void:
	var rows := []
	for edge: Array in [[Vector3.RIGHT, "east"], [Vector3.BACK, "south"], [Vector3.LEFT, "west"], [Vector3.FORWARD, "north"]]:
		var out: Vector3 = edge[0]
		# Runs of land 40 m long up to this edge, land 12 m either side too (a
		# car that bounces off the edge wall beside the bay ends in the bay,
		# which is not what this checks); the first run the raycast car at
		# 30 m/s gets to the edge on (others have a building or kerb in the
		# way) is driven by both cars at both speeds.
		var start := Vector3.INF
		var inside := 0
		for i in 40:
			var t := (i + 0.5) / 40.0
			var p := Vector3(lerpf(bounds.min_x, bounds.max_x, t), 0.0, lerpf(bounds.min_z, bounds.max_z, t))
			if out.x != 0.0:
				p.x = bounds.max_x - 40.0 if out.x > 0.0 else bounds.min_x + 40.0
			else:
				p.z = bounds.max_z - 40.0 if out.z > 0.0 else bounds.min_z + 40.0
			var clear := true
			for k in 9:
				for side: float in [-12.0, 0.0, 12.0]:
					var h := loader.ground_height(p + out * (k * 5.0) + out.cross(Vector3.UP) * side)
					clear = clear and not is_nan(h) and h > loader.water_level + 0.5
			if not clear:
				continue
			p.y = loader.ground_height(p)
			if _starts_inside(p, out):
				inside += 1
				continue
			var probe: Dictionary = await _edge_run("raycast", p, out, 30.0)
			if probe.outmost_edge_m < 4.0:
				start = p
				break
		if start == Vector3.INF:
			rows.append({"edge": edge[1], "starts_inside_skipped": inside, "skipped": "no clear land run up to it that a car gets to the data's outer edge on (water, something in the way, or the edge is not the data's)"})
			continue
		for kind: String in ["raycast", "wheeled"]:
			for speed: float in [30.0, 40.0]:
				var row: Dictionary = await _edge_run(kind, start, out, speed)
				row.edge = edge[1]
				row.starts_inside_skipped = inside
				rows.append(row)
				if not row.ok:
					failures.append("%s at %.0f m/s at the %s edge: %.1f m to the edge at most out, ended at y %.1f (ground %s)" % [kind, speed, edge[1], row.outmost_edge_m, row.end[1], row.ground_y])
	var driven := rows.filter(func(r: Dictionary) -> bool: return not r.has("skipped"))
	if driven.is_empty():
		run.not_run("f.edges", "no side of the start cell has a clear land run that a car gets to the data's outer edge on (a place of more than one cell has its outer edge away from the start cell; or water, or something in the way)")
	else:
		run.done("f.edges")
	# Out of one car and into another in the same tick: the capsule must stay
	# off (it used to come back on a physics frame later, at the seat, and
	# shove the car through the ground).
	var player := PlayerController.new(false)
	root.add_child(player)
	player.global_position = Vector3(bounds.min_x, 50.0, bounds.min_z)
	player.set_enabled(false)
	await physics_frame
	player.set_enabled(true)
	player.set_enabled(false)
	for i in 3:
		await physics_frame
	var capsule_off := player.collision_shape.disabled
	rows.append({"test": "out and straight back in", "capsule_off": capsule_off})
	if not capsule_off:
		failures.append("the player's capsule came back on while riding (out of one car and straight into another)")
	run.done("f.capsule")
	player.queue_free()
	report.edges = rows
	print("(f) edges:")
	for r: Dictionary in rows:
		print("  ", JSON.stringify(r))


## One car at `speed` from `start` straight out at the edge: full throttle
## until it stops there, then the brakes. ok: it got to the edge (within its
## half length and a little), not out past it, and ended on the ground.
## Whether a car set at `p` (on the ground) facing `out` would overlap
## anything but the ground: a building or a barrier. A car set inside a
## building is pushed out through its floor, down through the ground, and
## falls (measured on the test place: a run from inside a building at its west edge).
func _starts_inside(p: Vector3, out: Vector3) -> bool:
	var q := PhysicsShapeQueryParameters3D.new()
	var box := BoxShape3D.new()
	box.size = Vector3(2.4, 1.6, 5.2)
	q.shape = box
	q.transform = Transform3D(Basis.looking_at(out, Vector3.UP), p + Vector3.UP * 1.3)
	q.collision_mask = WorldLoader.WORLD_LAYER
	q.exclude = [loader.ground.get_rid()]
	return not loader.get_world_3d().direct_space_state.intersect_shape(q, 1).is_empty()


func _edge_run(kind: String, start: Vector3, out: Vector3, speed: float) -> Dictionary:
	var car := _make_car(kind)
	car.place(Transform3D(Basis.looking_at(out, Vector3.UP), start + Vector3.UP * 0.5))
	await physics_frame
	car.launch(speed)
	for wheel in (car.get("wheels") if car is WheeledCar else []):
		(wheel as RigidBody3D).linear_velocity = out * speed
	var outmost := INF
	for i in 60 * 5:
		car.drive_input = 1.0
		car.set("steer_override", 0.0)
		await physics_frame
		var q := car.body.global_position
		outmost = minf(outmost, loader.edge_distance(q.x, q.z))
		if car.body.linear_velocity.dot(out) < 1.0 and i > 10:
			car.occupied = false
	var end := car.body.global_position
	var ground_y := loader.ground_height(end)
	var ok := outmost < 4.0 and outmost > -1.0 and not is_nan(ground_y) and end.y > ground_y - 0.5
	car.queue_free()
	await physics_frame
	return {"car": kind, "speed_mps": speed, "start": [start.x, start.y, start.z], "outmost_edge_m": outmost, "end": [end.x, end.y, end.z], "ground_y": null if is_nan(ground_y) else ground_y, "ok": ok}


# --- The drawn level-0 tiles ------------------------------------------------------

## A built tile's drawn triangles (Godot's winding, in the scene) of the given
## kinds, of surface material `material` only when given; skirts left out.
static func _drawn_faces(t: Dictionary, kinds: Array, material := "") -> PackedVector3Array:
	var out := PackedVector3Array()
	for n: Variant in t.nodes:
		if not is_instance_valid(n) or not n is MeshInstance3D or not str((n as Node).get_meta("kind", "")) in kinds:
			continue
		var mi := n as MeshInstance3D
		var mesh := mi.mesh as ArrayMesh
		var xf := mi.global_transform
		for s in mesh.get_surface_count():
			var name := mesh.surface_get_name(s)
			if name == "skirt" or (material != "" and name != material):
				continue
			var arrays := mesh.surface_get_arrays(s)
			var pos: PackedVector3Array = arrays[Mesh.ARRAY_VERTEX]
			var idx: PackedInt32Array = arrays[Mesh.ARRAY_INDEX]
			for i in idx:
				out.append(xf * pos[i])
	return out


## A built tile's level-0 shape under the given shared body, or null.
func _shared_shape(t: Dictionary, body: StaticBody3D) -> ConcavePolygonShape3D:
	for n: Variant in t.nodes:
		if is_instance_valid(n) and n is CollisionShape3D and (n as Node).get_parent() == body:
			return (n as CollisionShape3D).shape as ConcavePolygonShape3D
	return null


## (a) each loaded level-0 tile's collision against what it draws (a.counts:
## each shared shape holds its surface triangles, excluding skirts) and its ground and water triangles
## per feature key against the build's stats.json (a.stats: `--stats=`;
## without it a.stats is not run, which fails unless declared not
## applicable).
func _test_tile_counts() -> void:
	var expected := {}
	var stats_read := false
	if stats_path != "":
		var stats: Variant = JSON.parse_string(FileAccess.get_file_as_string(stats_path)) if FileAccess.file_exists(stats_path) else null
		if not stats is Dictionary or not stats.get("tiles") is Array:
			failures.append("--stats=%s: no place's stats.json there" % stats_path)
		else:
			stats_read = true
			for q: Dictionary in stats.tiles:
				if int(q.level) == 0:
					expected[q.name] = q
	var rows := []
	for q: Dictionary in loaded_quarters:
		var glb: Tiles3DGlb = q.glb
		var generated: bool = q.tile.src.has("open_water")
		var features := [] if generated else glb.features()
		var by_key := {}
		var water := 0
		var total := 0
		if generated:
			var drawn: Array = q.tile.nodes.filter(func(n): return n is MeshInstance3D)
			if drawn.size() != 1 or drawn[0].get_meta("kind") != "water" or drawn[0].mesh.get_faces().size() != 54:
				failures.append("%s: expected a water surface with four double-sided skirts" % q.name)
			total = 2
			water = 2
			by_key["sea:outside"] = 2
		for m: Dictionary in ([] if generated else glb.mesh_nodes()):
			if m.kind != "ground" and m.kind != "water":
				continue
			for prim: Dictionary in glb.json.meshes[m.mesh].primitives:
				var pos := glb.positions(int(prim.attributes.POSITION))
				var idx := glb.triangle_indices(int(prim.indices), pos.size())
				var ids := glb.feature_ids(int(prim.attributes._FEATURE_ID_0))
				# The tile's sides: ground and water are quantized over the tile's
				# own rectangle (docs/TILES3D_FORMAT.md, Positions: n = 0), so its
				# outermost stored numbers are its sides.
				var lo := Vector2(INF, INF)
				var hi := Vector2(-INF, -INF)
				for v in pos:
					lo = lo.min(Vector2(v.x, v.z))
					hi = hi.max(Vector2(v.x, v.z))
				for t in idx.size() / 3:
					# A skirt (in its owner's primitive and feature: drawn, never
					# collided with, not in the build's counts) hangs from a side:
					# all three corners on that side's line, which no ground
					# triangle has (it would have no area in plan).
					var tri := [pos[idx[3 * t]], pos[idx[3 * t + 1]], pos[idx[3 * t + 2]]]
					if tri.all(func(v: Vector3) -> bool: return v.x == lo.x) or tri.all(func(v: Vector3) -> bool: return v.x == hi.x) \
							or tri.all(func(v: Vector3) -> bool: return v.z == lo.y) or tri.all(func(v: Vector3) -> bool: return v.z == hi.y):
						continue
					var f: Dictionary = features[ids[idx[3 * t]]]
					by_key[f.key] = int(by_key.get(f.key, 0)) + 1
					total += 1
					water += 1 if f.material == "water" else 0
		var timed := loader.quarter_times.filter(func(t: Dictionary) -> bool: return t.name == q.name)
		if timed.is_empty():
			failures.append("%s: loaded at level 0, but the loader timed no build of it" % q.name)
			continue
		var times: Dictionary = timed[0]
		if stats_read:
			if not expected.has(q.name):
				failures.append("%s: loaded at level 0, but stats.json has no level-0 entry for it" % q.name)
			else:
				var want: Dictionary = expected[q.name]
				if total != int(want.triangles):
					failures.append("%s: %d triangles, stats say %d" % [q.name, total, want.triangles])
				for key: String in want.triangles_by_key:
					if int(by_key.get(key, -1)) != int(want.triangles_by_key[key]):
						failures.append("%s %s: %d triangles, stats say %d" % [q.name, key, by_key.get(key, -1), want.triangles_by_key[key]])
		if int(times.collision_triangles) != total - water:
			failures.append("%s: %d collision triangles, expected %d" % [q.name, times.collision_triangles, total - water])
		for pair: Array in [[loader.ground, total - water], [loader.water, water]]:
			var shape := _shared_shape(q.tile, pair[0])
			var faces := 0 if shape == null else shape.get_faces().size() / 3
			if faces != pair[1]:
				failures.append("%s: %s holds %d faces, expected %d" % [q.name, pair[0].name, faces, pair[1]])
		rows.append({"name": q.name, "triangles": total, "water": water, "by_key": by_key, "times": times, "stats_compared": stats_read})
	report.counts = rows
	if rows.size() < loaded_quarters.size():
		failures.append("(a) counts: %d of %d level-0 quarters checked" % [rows.size(), loaded_quarters.size()])
	run.done("a.counts")
	if stats_path == "":
		run.not_run("a.stats", "no --stats=<the build's stats.json>: the tiles' triangles per key are not compared with the build's count")
	elif stats_read:
		run.done("a.stats")
	print("(a) counts checked; build per quarter (ms): ", ", ".join(loader.quarter_times.map(func(t: Dictionary) -> String: return "%s %.1f" % [t.name, t.total_ms])))


## Barriers: as many drawn boxes (12 triangles each of the barriers_<class>
## nodes) as collision shapes of eight points that are all drawn barrier
## corners (each within a millimetre of one): what stops a car is what is
## drawn.
func _test_tile_barrier_collision() -> void:
	var shapes := []
	for body in loader.records.get_children():
		for child in body.get_children():
			if child is CollisionShape3D and (child as CollisionShape3D).shape is ConvexPolygonShape3D:
				var points := ((child as CollisionShape3D).shape as ConvexPolygonShape3D).points
				if points.size() == 8:
					var placed := PackedVector3Array()
					for p in points:
						placed.append((child as CollisionShape3D).global_transform * p)
					shapes.append(placed)
	var boxes := 0
	# Drawn barrier corners by the centimetre they fall in.
	var drawn := {}
	for q: Dictionary in loaded_quarters:
		var faces := _drawn_faces(q.tile, ["barriers_fence", "barriers_wall", "barriers_retaining_wall", "barriers_hedge", "barriers_guard_rail"])
		boxes += faces.size() / 36
		for p in faces:
			(drawn.get_or_add(Vector3i((p * 100.0).floor()), []) as Array).append(p)
	var matched := 0
	for placed: PackedVector3Array in shapes:
		var all_drawn := true
		for p in placed:
			all_drawn = all_drawn and _near_drawn(drawn, p)
		matched += 1 if all_drawn else 0
	report.barrier_collision = {"boxes": boxes, "shapes": shapes.size(), "matched": matched, "missing": boxes - matched}
	if boxes == 0:
		run.not_run("a.barriers", "no barrier boxes in the level-0 tiles loaded")
	else:
		if matched != boxes:
			failures.append("barrier collision: %d drawn boxes, %d collision shapes at drawn corners" % [boxes, matched])
		run.done("a.barriers")
	print("(a) barrier collision: %d boxes drawn, %d eight-point shapes all at drawn barrier corners" % [boxes, matched])


## Whether a drawn corner (in `drawn`, by centimetre) lies within a millimetre of `p`.
static func _near_drawn(drawn: Dictionary, p: Vector3) -> bool:
	var at := Vector3i((p * 100.0).floor())
	for dx in [-1, 0, 1]:
		for dy in [-1, 0, 1]:
			for dz in [-1, 0, 1]:
				for q: Vector3 in drawn.get(at + Vector3i(dx, dy, dz), []):
					if p.distance_to(q) <= 0.001:
						return true
	return false
