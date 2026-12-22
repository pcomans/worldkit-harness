extends SceneTree
## A long east-west drive by the game's own --drive (main.gd _start_drive)
## on the made-up strip world (tests/made-up-world-tree.mjs --strip-lat=80:
## stops every 10 km along 80° N over 200 km, a leg at each), the frame's
## origin moving all the way (docs/TILES3D_LOADER.md, Moving origin; PHP-245):
##
## - drive: every leg driven, the place never stopped or refused anything,
##   no reset, never under the ground; the car's own positions (latitude
##   and longitude every tick, the loader's lat_lon_at) span at least
##   SPAN_M east-west.
## - rebases: the origin moved at least once per leg after the first.
## - jump: at every re-base, every drawn node of every tile and of the
##   unknown surface moved by the same whole base steps (its tile corner
##   as the GPU reads it, EarthChecks.tile_k: one map for all, so nothing
##   jumps in float64), and its mesh's box corners as the GPU places them (the tile
##   shader's (v + tile_k) * tiles_s, emulated: EarthChecks.drawn) before
##   the switch, carried by the switch's map, against where they are drawn
##   after it: within JUMP_M (float32) for the points within NEAR_M of the
##   scene's origin before and after the switch (beyond, float32 itself
##   holds a position only to more than half a millimetre: the largest
##   reported). Every node also stands
##   where its address puts it in the new frame (EarthChecks.nodes_placed).
##
##   Godot --headless --path game --fixed-fps 60 --script res://tests/long_drive_test.gd -- --world=real --world-file=<strip>/tileset.json --drive=1800 --drive-legs=<strip>/drive/drive.json
##
## Exit 1 when a check fails, an error is logged or a section does not run.

const TestRun := preload("res://tests/support/test_run.gd")
const EarthChecks := preload("res://tests/support/earth_checks.gd")
const SECTIONS := ["drive", "rebases", "jump"]
## The east-west span the car's positions must cover (m).
const SPAN_M := 200000.0
## The largest move of a drawn point across a re-base (m).
const JUMP_M := 0.001
## The float32 check's reach from the scene's origin (m).
const NEAR_M := 8000.0

var failures := PackedStringArray()
var run: TestRun
var main: Node
var report := {"jump": {"switches": 0, "points": 0, "near_points": 0, "near_switches": 0, "max_f32_near_m": 0.0, "max_f32_far_m": 0.0, "far_at_m": 0.0}}
var _before := []


func _initialize() -> void:
	run = TestRun.start("long_drive_test", SECTIONS, self, func() -> PackedStringArray: return failures, 5400.0) as TestRun
	run.main(_body)


func _fail(text: String) -> void:
	failures.append(text)
	printerr("FAIL " + text)


func _body() -> void:
	if EarthLoader.world_from_run() == "" or not RunOptions.has("drive") or RunOptions.value("drive-legs") == "":
		for s in SECTIONS:
			run.not_run(s, "needs --world=real --world-file=<the strip world's tileset.json> --drive=<s> --drive-legs=<its drive/drive.json>")
		return
	var t0 := Time.get_ticks_msec()
	main = (load("res://main.tscn") as PackedScene).instantiate()
	root.add_child(main)
	while main.loader == null:
		await process_frame
	var l: EarthLoader = main.loader
	l.switching.connect(func(_carry: Callable) -> void: _before = _drawn_now(l))
	l.frame_changed.connect(func(carry: Callable) -> void:
		_judge_jump(l, carry)
		report.nodes_after_switches = int(report.get("nodes_after_switches", 0)) + EarthChecks.nodes_placed(l, "jump: after the switch to %s" % [l.rebases[-1].to], _fail))
	var lon_lo := INF
	var lon_hi := -INF
	var lat_at := NAN
	var started := false
	while main._drive_report.is_empty():
		if l._stopped:
			break
		if Time.get_ticks_msec() - t0 > 5000000:
			_fail("drive: not ended within 5000 s")
			break
		if not main._drive.is_empty():
			started = true
		if started and main.driving != null:
			var ll: Dictionary = l.lat_lon_at(main.driving.body.global_position)
			# Unwrapped round the start's longitude (the strip does not cross the 180° line; checked by the span).
			lon_lo = minf(lon_lo, float(ll.lon))
			lon_hi = maxf(lon_hi, float(ll.lon))
			lat_at = float(ll.lat)
		await physics_frame
	var d: Dictionary = main._drive_report
	var span := (lon_hi - lon_lo) * EarthFrame.metres_per_degree(lat_at)[0] if lon_hi >= lon_lo else 0.0
	report.drive = {"legs": d.get("legs", 0), "legs_driven": d.get("legs_driven", 0), "resets": d.get("resets", -1), "below_ground_ticks": d.get("below_ground_ticks", -1),
		"lowest_above_ground": d.get("lowest_above_ground", NAN), "span_m": span, "lat": lat_at, "stopped": l._stopped, "failures": l.failures, "s": (Time.get_ticks_msec() - t0) / 1000.0}
	report.rebases = {"count": l.rebases.size(), "causes": l.rebase_causes}
	print("LONG DRIVE " + JSON.stringify(report))
	if l._stopped or not l.failures.is_empty():
		_fail("drive: the place stopped or refused: %s" % [l.failures])
	elif d.is_empty():
		_fail("drive: no drive report")
	else:
		if int(d.legs_driven) != int(d.legs) or int(d.legs) < 2:
			_fail("drive: %d of %d legs driven" % [d.legs_driven, d.legs])
		if int(d.resets) != 0 or int(d.below_ground_ticks) != 0:
			_fail("drive: %d resets, %d ticks under the ground" % [d.resets, d.below_ground_ticks])
		if span < SPAN_M:
			_fail("drive: the car's positions span %.0f m east-west, want at least %.0f" % [span, SPAN_M])
	run.done("drive")
	var legs := int(d.get("legs", 0))
	if l.rebases.size() < legs - 1 or legs < 2:
		_fail("rebases: %d re-bases over %d legs, want one a leg after the first at least" % [l.rebases.size(), legs])
	run.done("rebases")
	# Judged near the origin on both sides: a switch at a leg's start (the car
	# put 10 km on) has none, so each leg must also re-base while driving
	# (the list's --tiles-rebase-m, shorter than a leg's run).
	if int(report.jump.switches) < legs - 1 or int(report.jump.get("shifts", 0)) < legs - 1 or int(report.jump.near_switches) < legs - 1 or int(report.jump.near_points) == 0:
		_fail("jump: %d switches judged (%d with nodes, %d with points near the origin both sides), %d points (%d near): too few" % [report.jump.switches, report.jump.get("shifts", 0), report.jump.near_switches, report.jump.points, report.jump.near_points])
	run.done("jump")


## Every drawn node of the tiles and the unknown surface: its tile offset
## (the tile corner the GPU reads, EarthChecks.tile_k), its mesh box's corners
## (the node's own numbers) and where the GPU draws them now.
func _drawn_now(l: EarthLoader) -> Array:
	var out := []
	var nodes: Array = l.unknown_quads.values()
	for key: String in l.tiles:
		nodes.append_array(l.tiles[key].nodes)
	for node: Variant in nodes:
		if not is_instance_valid(node) or not node is MeshInstance3D or (node as MeshInstance3D).mesh == null:
			continue
		var box := (node as MeshInstance3D).mesh.get_aabb()
		var corners := PackedVector3Array([box.position, box.end, Vector3(box.position.x, box.end.y, box.end.z), Vector3(box.end.x, box.position.y, box.position.z)])
		var drawn := PackedVector3Array()
		for v in corners:
			drawn.append(EarthChecks.drawn(l, node, v))
		out.append([node, EarthChecks.tile_k(node, l), corners, drawn])
	return out


## Every node moved by the same whole base steps (its tile offset after less
## before: the design's map is s1 · (p / s0 + Δ) for every point, so with
## one Δ nothing jumps in float64); each point drawn before the switch,
## carried by the switch's map, against where it is drawn now (float32).
func _judge_jump(l: EarthLoader, carry: Callable) -> void:
	report.jump.switches += 1
	var shift := Vector3.INF
	var near := 0
	for e: Array in _before:
		var node: Variant = e[0]
		if not is_instance_valid(node):
			continue
		var moved: Vector3 = EarthChecks.tile_k(node, l) - (e[1] as Vector3)
		if shift == Vector3.INF:
			shift = moved
		elif moved != shift:
			_fail("jump: across the switch to %s %s's tile offset moved by %s base steps, another node's by %s: not one map for every tile" % [l.rebases[-1].to, node.name, moved, shift])
			return
		var corners: PackedVector3Array = e[2]
		for i in corners.size():
			var after := EarthChecks.drawn(l, node, corners[i])
			var was: Vector3 = e[3][i]
			var carried: Vector3 = carry.call(was)
			var f32 := carried.distance_to(after)
			report.jump.points += 1
			# Judged where float32 holds a position to better than JUMP_M on
			# both sides of the switch: a point drawn beyond NEAR_M before it
			# (a long unknown run's far corner; the car put at a leg's start
			# tens of km off) was already off by up to half its float32
			# spacing there, which no placement can carry away (reported).
			if after.length() <= NEAR_M and was.length() <= NEAR_M:
				near += 1
				report.jump.max_f32_near_m = maxf(report.jump.max_f32_near_m, f32)
				if f32 > JUMP_M:
					_fail("jump: %s corner %d, %.0f m from the origin, moved %.4f m across the switch to %s (as drawn, float32): %s before, carried to %s, %s now" % [node.name, i, after.length(), f32, l.rebases[-1].to, was, carried, after])
					return
			elif f32 > report.jump.max_f32_far_m:
				report.jump.max_f32_far_m = f32
				report.jump.far_at_m = after.length()
	report.jump.shifts = int(report.jump.get("shifts", 0)) + (1 if shift != Vector3.INF else 0)
	report.jump.near_points += near
	report.jump.near_switches += 1 if near > 0 else 0
	_before = []
