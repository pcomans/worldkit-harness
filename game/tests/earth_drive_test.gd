extends SceneTree
## The game itself (main.tscn, in this process, headless) on an Earth world:
## a scripted drive or flight across the world, with re-bases and scale
## changes, measured (docs/TILES3D_LOADER.md, The Earth).
##
##   Godot --headless --fixed-fps 60 --path game --script res://tests/earth_drive_test.gd -- --world=real --world-file=<the world tree's tileset.json>
##     --at-lat=<deg> --at-lon=<deg> --mode=drive|flight|crossing --heading=<deg from north> --km=<distance> [--speed=40]
##     [--altitude=400] [--tiles-rebase-m=<m>] [--expect-scale] [--view-only] [--out=<json>]
##     [--approach-km=<km> --approach-speed=<m/s>] [--until-switch [--switch-cause=scale|distance]]
##
## --view-only: the time to the first view (the level-0 ground round the
## start, then everything wanted) and what it holds, nothing travelled (pass
## --not-applicable=travel,path,memory).
##
## drive: the raycast car, driven by a steering controller holding the
## heading at full throttle (40 m/s top speed), straight across the world: over
## block seams, through re-bases. The car does not collide with buildings,
## barriers, pieces or decks (collision exceptions with every records body, as
## they load, and its wheel rays past them): the street pattern of the block does not continue straight
## across a mirror seam, so a straight drive would end at the first building.
## It drives on the ground's collision alone, which is what this test is about.
## flight: a probe (a node carried at every re-base, the loader's focus),
## moved by the script at the speed and altitude given (above every
## building), along the heading: loading, re-bases and scale changes without
## ground contact. The player stays at the start, switched off: what is
## measured here is the loader following a moving focus. With --approach-km the first stretch
## is flown at --approach-speed, the rest at --speed.
##
## --until-switch (section switch): the flight goes on until the first
## re-base of --switch-cause (default scale) has switched (no such re-base
## within --km fails), instead of --km; then, settled (the tiles round the
## probe built in the new frame beside those built before), every built
## level 0-2 tile's ground, mapped by the
## shared value, over its rectangle in the new frame (EarthChecks.rects).
## crossing (section crossing, the real world; pass
## --not-applicable=travel,path,memory,restart): the player itself, flown by
## setting its position each tick (the game's own put-back rules run as in
## play) 100 m above the water level at --speed, from the start's place
## straight toward the other place's start (the world's start farthest from
## the nearest one) over the cells between (no
## tiles: at least 2 km of them, or it tests too little, so a put-back 1 km
## beyond a place's outline would show). Over the other place's start it is
## held until the ground round it is in, then let go: it sinks at the
## jetpack's slow descent and must stand on the other place's ground, with no
## put-back on the way. Then it is flown back to halfway along the cells
## between and let go there: nothing to stand on and no tile built under it,
## so the fall rule, measuring from the last built tile it was over ("fell
## to ... below the lowest point of the last built tile you were over"), must put it
## back, to where it last stood, the other place's ground.
## Sections:
## - travel: the distance travelled; the place never stopped (nothing
##   failed); at least one re-base (and with --expect-scale at least one
##   scale change).
## - path: the mover's path on Earth (its latitude and longitude every tick)
##   continuous: no tick moves it farther than its speed allows (plus 5 cm),
##   across every switch; drive: never more than a metre under the ground,
##   no reset. After every switch every node of the tiles and of the unknown
##   quads stands where its address puts it in the new frame
##   (EarthChecks.nodes_placed); after every switch of a flight the unknown
##   quads are drawn over the cells they name (EarthChecks.quads_placed; in
##   the real world at least one must be checked).
## - memory: the static memory and the tiles known stay bounded: the last
##   quarter of the run no higher than 1.3 times the second quarter's peak.
## - restart: then a full reset to the world's first preset start (F2,
##   main.gd earth_restart): every frame drawn with a player's own camera (no
##   overview camera), the player let go on built ground, not falling
##   (HeldStart).
## Reported (not judged): frame times (headless: no drawing), the
## backlog of tiles wanted and not built, re-bases (cause, switch times,
## tiles, nodes), reads (every tile's read time
## on its thread), tiles and surfaces
## shown per level (surfaces: a stand-in for draw calls, before culling; the
## engine's count needs a window), memory over time.

const TestRun := preload("res://tests/support/test_run.gd")
const HeldStart := preload("res://tests/support/held_start.gd")
const EarthChecks := preload("res://tests/support/earth_checks.gd")
const HudChecks := preload("res://tests/support/hud_checks.gd")
const SECTIONS := ["travel", "path", "memory", "restart", "hud"]

var failures := PackedStringArray()
var run: TestRun
var main: Node
var opt := {"view_only": false, "mode": "drive", "heading": 60.0, "km": 5.0, "speed": 40.0, "altitude": 400.0, "out": "", "expect_scale": false,
	"approach_km": 0.0, "approach_speed": 40.0, "until_switch": false, "switch_cause": "scale"}
var report := {}
var samples := []


func _initialize() -> void:
	for arg in OS.get_cmdline_user_args():
		for key in ["mode", "heading", "km", "speed", "altitude", "out", "approach-km", "approach-speed", "switch-cause"]:
			if arg.begins_with("--%s=" % key):
				var v := arg.trim_prefix("--%s=" % key)
				opt[key.replace("-", "_")] = v if key in ["mode", "out", "switch-cause"] else float(v)
		if arg == "--expect-scale":
			opt.expect_scale = true
		if arg == "--view-only":
			opt.view_only = true
		if arg == "--until-switch":
			opt.until_switch = true
	var sections := SECTIONS.duplicate()
	if opt.mode == "crossing":
		sections.append("crossing")
	if opt.until_switch:
		sections.append("switch")
	run = TestRun.start("earth_drive_test", sections, self, func() -> PackedStringArray: return failures, 3600.0) as TestRun
	run.main(_body, _write)


func _fail(text: String) -> void:
	failures.append(text)
	printerr("FAIL " + text)


func _write() -> void:
	report.failures = run.problems()
	if str(opt.out) != "":
		FileAccess.open(str(opt.out), FileAccess.WRITE).store_string(JSON.stringify(report, " "))


func _body() -> void:
	if EarthLoader.world_from_run() == "":
		for s in SECTIONS:
			run.not_run(s, "no --world=real and --world-file=<the world tree's tileset.json>")
		return
	var t0 := Time.get_ticks_msec()
	main = (load("res://main.tscn") as PackedScene).instantiate()
	root.add_child(main)
	while main.player == null:
		if main.loader != null and main.loader._stopped:
			_fail("travel: the place stopped while loading: %s" % [main.loader.failures])
			return
		if Time.get_ticks_msec() - t0 > 900000:
			_fail("travel: no ground within 900 s")
			return
		await process_frame
	report.first_ground_ms = Time.get_ticks_msec() - t0
	var l: EarthLoader = main.loader
	report.start = l.start_info.get("name", "")
	while not l.is_loaded():
		if l._stopped:
			_fail("travel: the place stopped while loading: %s" % [l.failures])
			return
		await process_frame
	report.all_loaded_ms = Time.get_ticks_msec() - t0
	report.view_at_start = _view(l)
	print("EARTH VIEW %s" % JSON.stringify(report.view_at_start))
	await _hud()
	if opt.view_only:
		# The first view only (time to it, what it holds): nothing travelled.
		report.describe = l.describe()
		print("EARTH FIRST VIEW " + JSON.stringify({"start": report.start, "first_ground_ms": report.first_ground_ms, "all_loaded_ms": report.all_loaded_ms, "view": report.view_at_start}))
		for s in SECTIONS:
			if s != "hud":
				run.not_run(s, "--view-only: nothing travelled")
		return
	# After every switch every node of the tiles and the unknown quads placed
	# by its address in the new frame (path).
	l.frame_changed.connect(func(_carry: Callable) -> void:
		report.nodes_after_switches = int(report.get("nodes_after_switches", 0)) + EarthChecks.nodes_placed(l, "path: after the switch to %s" % [l.rebases[-1].to], _fail))
	if opt.mode == "crossing":
		await _crossing(l)
		for sec in ["travel", "path", "memory", "restart"]:
			run.not_run(sec, "--mode=crossing: the player's own crossing, not the drive or flight these judge")
		return
	if opt.mode == "drive":
		await _drive(l)
	else:
		await _flight(l)
	_summarise(l)
	if l._stopped:
		run.not_run("restart", "the place stopped: %s" % [l.failures])
		return
	await _restart()


## The crossing section (the header).
func _crossing(l: EarthLoader) -> void:
	var src := l.source as TreeSource
	if src == null or src.starts.size() < 2:
		_fail("crossing: needs a world tree with two starts (two places)")
		return
	var player := main.player as CharacterBody3D
	var ll0: Dictionary = l.lat_lon_at(player.global_position)
	var from := _nearest_start(src, ll0.lat, ll0.lon)
	var to := _farthest_start(src, from)
	var resets0: int = main.resets
	var y: float = l.water_level + 100.0
	player.global_position.y = y
	var there := PackedFloat64Array([float(src.starts[to].lat), float(src.starts[to].lon)])
	var over := await _fly(l, there, y, 0.0)
	report.crossing = {"from": src.starts[from].name, "to": src.starts[to].name, "speed": opt.speed, "flown_m": over.flown, "cells_without_tiles_m": over.gap}
	if over.why != "":
		_fail("crossing: on the way to %s: %s" % [src.starts[to].name, over.why])
		return
	if float(over.gap) < 2000.0:
		_fail("crossing: %.0f m over cells without tiles on the way: too little to test (want 2 km)" % over.gap)
		return
	var xz := Vector2(player.global_position.x, player.global_position.z)
	var t0 := Time.get_ticks_msec()
	while not (l.ring_ready(xz) and l.level1_ready(xz)):
		if Time.get_ticks_msec() - t0 > 300000:
			_fail("crossing: the ground at %s not in within 300 s" % src.starts[to].name)
			return
		player.global_position = Vector3(xz.x, y, xz.y)
		player.velocity = Vector3.ZERO
		await physics_frame
	var landed := await _sink(player, 120.0)
	var p := player.global_position
	var ll: Dictionary = l.lat_lon_at(p)
	var c := l.frame.cell_of(p.x, p.z)
	report.crossing.landed = {"on_floor": landed, "place": _nearest_start(src, ll.lat, ll.lon), "cell": src.cell_kind(c.x, c.y), "resets": main.resets - resets0, "last_reset": main.last_reset}
	if main.resets != resets0:
		_fail("crossing: put back on the way to %s: %s" % [src.starts[to].name, main.last_reset])
		return
	if not landed or _nearest_start(src, ll.lat, ll.lon) != to or src.cell_kind(c.x, c.y) != "full":
		_fail("crossing: not standing on %s's ground after the descent: %s" % [src.starts[to].name, report.crossing.landed])
		return
	# Back to halfway along the cells between, let go there.
	var back := PackedFloat64Array([float(src.starts[from].lat), float(src.starts[from].lon)])
	var half := await _fly(l, back, y, float(over.gap) * 0.5)
	if half.why != "":
		_fail("crossing: on the way back to the cells between: %s" % half.why)
		return
	var fall_ticks := 0
	while main.resets == resets0:
		fall_ticks += 1
		if fall_ticks > 120 * Engine.physics_ticks_per_second:
			_fail("crossing: let go over the cells between at %s, not put back within 120 s" % player.global_position)
			return
		await physics_frame
	for i in 10:
		await physics_frame
	p = player.global_position
	ll = l.lat_lon_at(p)
	report.crossing.gap_fall = {"why": main.last_reset, "s": float(fall_ticks) / Engine.physics_ticks_per_second, "back_at_place": _nearest_start(src, ll.lat, ll.lon)}
	print("EARTH CROSSING " + JSON.stringify(report.crossing))
	if not str(main.last_reset).begins_with("fell to") or not str(main.last_reset).contains("below the lowest point of the last built tile you were over ("):
		_fail("crossing: let go over the cells between, put back by another rule: %s" % main.last_reset)
		return
	await _sink(player, 30.0)
	p = player.global_position
	ll = l.lat_lon_at(p)
	if _nearest_start(src, ll.lat, ll.lon) != to or main.resets != resets0 + 1:
		_fail("crossing: after the fall put back at %s (%.6f, %.6f, nearest place %s), not on %s's ground where it last stood (%d put-backs)" % [p, ll.lat, ll.lon, src.starts[_nearest_start(src, ll.lat, ll.lon)].name, src.starts[to].name, main.resets - resets0])
		return
	run.done("crossing")


## The player flown straight toward (lat, lon) at --speed, at height y, its
## position set each tick; stops over the target, or `after_gap_m` metres
## into the cells without tiles when that is above 0. {why ("" or the
## put-back's), flown, gap: the longest run over cells without tiles (m)}.
func _fly(l: EarthLoader, target: PackedFloat64Array, y: float, after_gap_m: float) -> Dictionary:
	var player := main.player as CharacterBody3D
	var resets0: int = main.resets
	var out := {"why": "", "flown": 0.0, "gap": 0.0}
	var run_m := 0.0
	var dt := 1.0 / Engine.physics_ticks_per_second
	while true:
		await physics_frame
		if main.resets != resets0:
			out.why = "put back after %.0f m (%.0f m over cells without tiles): %s" % [out.flown, run_m, main.last_reset]
			return out
		var p := player.global_position
		var ll: Dictionary = l.lat_lon_at(p)
		var m := EarthFrame.metres_per_degree(float(ll.lat))
		var d := Vector2((target[1] - float(ll.lon)) * m[0], -(target[0] - float(ll.lat)) * m[1])
		if d.length() < float(opt.speed) * dt * 2.0:
			return out
		var step := d.normalized() * float(opt.speed) * dt
		player.global_position = Vector3(p.x + step.x, y, p.z + step.y)
		player.velocity = Vector3.ZERO
		out.flown += step.length()
		var c := l.frame.cell_of(p.x, p.z)
		run_m = run_m + step.length() if l.source.cell_kind(c.x, c.y) == "none" else 0.0
		out.gap = maxf(out.gap, run_m)
		if after_gap_m > 0.0 and run_m >= after_gap_m:
			return out
		if out.flown > 50000.0:
			out.why = "50 km flown without reaching %s" % [target]
			return out
	return out


## Lets the player sink (nothing pressed) until it stands on the floor, at
## most `limit_s` seconds of game time; true when it does.
func _sink(player: CharacterBody3D, limit_s: float) -> bool:
	for i in int(limit_s * Engine.physics_ticks_per_second):
		await physics_frame
		if player.is_on_floor() and not player.get_meta("resetting", false):
			return true
	return false


## hud: the game's 2D on the Earth once loaded (HudChecks: the debug text,
## the indicator's lines), no all-L0 button and no O key (all L0 is gone: the
## Earth has none; O is bound to nothing and says nothing).
func _hud() -> void:
	var dev := HudChecks.overlay(main)
	for k in 20:
		await process_frame
	var text: String = dev.hud_source
	report.hud = {"checks": HudChecks.debug_text(text, true, "hud (the Earth)", _fail)}
	var where: String = main.ui.indicator.shown
	if not where.begins_with("--view=") or not where.contains(" --world-file="):
		_fail("hud: the where indicator on the Earth: %s" % where)
	if "_all_l0_button" in dev:
		_fail("hud: the developer overlay still has an all-L0 button")
	if main.has_method("refuse_all_l0"):
		_fail("hud: the game still has refuse_all_l0 (O's all-L0 note)")
	var o := InputEventKey.new()
	o.physical_keycode = KEY_O
	o.keycode = KEY_O
	o.pressed = true
	Input.parse_input_event(o)
	for k in 20:
		await process_frame
	text = dev.hud_source
	report.hud.o_note = Array(text.split("\n")).filter(func(x: String) -> bool: return x.contains("all L0"))
	if not (report.hud.o_note as Array).is_empty():
		_fail("hud: O on the Earth still says something about all L0: %s" % [report.hud.o_note])
	run.done("hud")


func _restart() -> void:
	var preset: Dictionary = (main.loader as EarthLoader).source.presets()[0]
	var held := HeldStart.new()
	held.watch(self, main)
	var before: int = main.place_teleports
	main.earth_restart(float(preset.lat), float(preset.lon))
	var t0 := Time.get_ticks_msec()
	while int(main.place_teleports) == before and Time.get_ticks_msec() - t0 < 600000:
		if main.loader != null and main.loader._stopped:
			_fail("restart: the place stopped: %s" % [main.loader.failures])
			break
		await process_frame
	for k in HeldStart.ARRIVAL_TICKS + 10:
		await physics_frame
	held.stop()
	report.restart = {"to": preset.name, "ms": Time.get_ticks_msec() - t0, "frames": held.frames, "arrivals": held.arrivals, "problems": held.problems}
	print("EARTH RESTART %s" % JSON.stringify(report.restart))
	for p: String in held.problems:
		_fail("restart: " + p)
	if held.arrivals != 1:
		_fail("restart: %d arrivals after the reset to %s, not 1" % [held.arrivals, preset.name])
	run.done("restart")


## Tiles and surfaces shown per level, triangles, files, memory: the view now.
func _view(l: EarthLoader) -> Dictionary:
	var s := l.summary()
	var surfaces := [0, 0, 0, 0, 0, 0]
	for key: String in l.tiles:
		var t: Dictionary = l.tiles[key]
		if not t.shown:
			continue
		for node: Node in t.nodes:
			if node is MeshInstance3D:
				surfaces[t.level] += (node as MeshInstance3D).mesh.get_surface_count()
	var where := l.lat_lon_at(Vector3(l.focus.x, 0.0, l.focus.y))
	return {"lat": where.lat, "lon": where.lon, "shown": s.shown, "triangles_shown": s.triangles_shown, "surfaces_shown": surfaces,
		"surfaces_total": surfaces.reduce(func(a: int, b: int) -> int: return a + b, 0), "tiles_known": l.tiles.size(),
		"static_mb": OS.get_static_memory_usage() / 1048576.0, "objects": Performance.get_monitor(Performance.OBJECT_COUNT)}


## Metres between two [lat, lon] (equirectangular, fine for one tick).
static func _metres(a: PackedFloat64Array, b: PackedFloat64Array) -> float:
	var m := EarthFrame.metres_per_degree((a[0] + b[0]) * 0.5)
	var dx := (fposmod(b[1] - a[1] + 180.0, 360.0) - 180.0) * m[0]
	return Vector2(dx, (b[0] - a[0]) * m[1]).length()


var _track := {"distance": 0.0, "worst_jump": 0.0, "jumps": 0, "ticks": 0, "below": 0, "lowest": INF, "last": PackedFloat64Array(), "frames": [], "backlog": []}


## One tick of the path's record (the mover at scene position p, at `speed`).
func _record(l: EarthLoader, p: Vector3, speed: float, delta: float) -> void:
	var w := l.lat_lon_at(p)
	var here := PackedFloat64Array([w.lat, w.lon])
	if not _track.last.is_empty():
		var d := _metres(_track.last, here)
		_track.distance += d
		var allowed := speed * delta * 1.5 + 0.05
		if d > allowed:
			_track.jumps += 1
			if _track.jumps <= 5:
				_fail("path: a tick moved %.3f m on Earth at %.1f m/s (allowed %.3f), at %.6f, %.6f, %d re-bases so far" % [d, speed, allowed, w.lat, w.lon, l.rebases.size()])
		_track.worst_jump = maxf(_track.worst_jump, d - speed * delta)
	_track.last = here
	_track.ticks += 1


## At every switch the put-back note's place (main.gd put_back_where) for
## the player's position, worked out before the switch and after it from the
## carried position: the same latitude and longitude (within 2e-5°: the
## note gives five decimals), as the note stays on screen across a switch.
var _note_checks := 0


func _check_note_across_switches(l: EarthLoader) -> void:
	var before := {}
	var lat_lon := RegEx.create_from_string("(\\d+\\.\\d+)° ([NS])  (\\d+\\.\\d+)° ([EW])")
	var parse := func(text: String) -> Vector2:
		var m := lat_lon.search(text)
		if m == null:
			return Vector2(INF, INF)
		return Vector2(float(m.get_string(1)) * (1.0 if m.get_string(2) == "N" else -1.0), float(m.get_string(3)) * (1.0 if m.get_string(4) == "E" else -1.0))
	l.switching.connect(func(_carry: Callable) -> void:
		before.at = (main.player as Node3D).global_position
		before.text = main.put_back_where(before.at))
	l.frame_changed.connect(func(carry: Callable) -> void:
		var after: String = main.put_back_where(carry.call(before.at))
		var a: Vector2 = parse.call(before.text)
		var b: Vector2 = parse.call(after)
		_note_checks += 1
		if not a.is_finite() or a.distance_to(b) > 2.0e-5:
			_fail("path: the put-back note's place is %s before a switch, %s after it (not one latitude and longitude)" % [before.text, after]))


func _drive(l: EarthLoader) -> void:
	var car: Car = main.cars[0]
	# Driven by this script, not main.gd (which sets a driven car's input from
	# the keyboard every tick): occupied (held, streamed round), the focus on
	# it, the player switched off where it stands.
	car.occupied = true
	main.player.set_enabled(false)
	l.focus_of = func() -> Vector3: return car.body.global_position
	var heading := deg_to_rad(float(opt.heading))
	var target := Vector3(sin(heading), 0.0, -cos(heading))
	# The line driven: from the car start.
	var line0 := car.body.global_position
	# Carried by every switch (a Dictionary: a lambda captures a local by value).
	var line := {"at": line0}
	l.frame_changed.connect(func(carry: Callable) -> void: line.at = carry.call(line.at))
	_check_note_across_switches(l)
	var excepted := {}
	var bodies: Array = [car.body]
	bodies.append_array(car.get("wheels") if car.get("wheels") != null else [])
	car.place(Transform3D(Basis.looking_at(target, Vector3.UP), car.body.global_position + Vector3.UP * 0.5))
	var t_start := Time.get_ticks_msec()
	var stuck := 0
	while _track.distance < float(opt.km) * 1000.0:
		await physics_frame
		if l._stopped:
			_fail("travel: the place stopped while driving: %s" % [l.failures])
			return
		# No collision with what stands on the ground (see the header).
		for body: Node in l.records.get_children():
			if body is StaticBody3D and not excepted.has(body.get_instance_id()):
				excepted[body.get_instance_id()] = true
				for b: PhysicsBody3D in bodies:
					b.add_collision_exception_with(body)
		# The raycast car's wheel rays past them too (its own query's exclusions).
		if car is RaycastCar:
			var ray: PhysicsRayQueryParameters3D = car.get("_ray")
			ray.exclude = [car.body.get_rid()] + l.record_rids
		# Pure pursuit: toward the point on the line 25 m ahead of the car's
		# projection onto it.
		var forward := -car.body.global_transform.basis.z
		forward.y = 0.0
		var at: Vector3 = line.at
		var rel := car.body.global_position - at
		rel.y = 0.0
		var aim := at + target * (rel.dot(target) + 25.0) - car.body.global_position
		aim.y = 0.0
		var err := forward.normalized().signed_angle_to(aim.normalized(), Vector3.UP)
		car.drive_input = 1.0
		car.steer_input = clampf(-err * 3.0, -1.0, 1.0)
		car.handbrake = false
		var p := car.body.global_position
		var ground := l.ground_height(p, p.y + 3.0)
		if not is_nan(ground):
			_track.lowest = minf(_track.lowest, p.y - ground)
			if p.y < ground - 1.0:
				_track.below += 1
		var speed := car.body.linear_velocity.length()
		_record(l, p, speed, 1.0 / Engine.physics_ticks_per_second)
		_sample(l)
		stuck = stuck + 1 if speed < 1.0 else 0
		if stuck > 600:
			_fail("travel: the car stood still for 10 s at %s (%.0f m driven; %s)" % [l.lat_lon_at(p), _track.distance, "upside down" if car.body.global_transform.basis.y.y < 0.0 else "upright"])
			return
		if Time.get_ticks_msec() - t_start > 3000000:
			_fail("travel: %.0f m driven in 3000 s" % _track.distance)
			return
	if main.resets > 0:
		_fail("path: %d resets while driving (the car or the player fell)" % main.resets)
	report.note_checks = _note_checks
	if _note_checks == 0:
		_fail("path: no switch while driving: the put-back note's place across a switch tested nothing")
	if _track.below > 0:
		_fail("path: %d ticks more than a metre under the ground" % _track.below)


func _flight(l: EarthLoader) -> void:
	main.player.set_enabled(false)
	var probe := Node3D.new()
	probe.name = "FlightProbe"
	probe.add_to_group(WorldLoader.MOVES_WITH_FRAME)
	main.add_child(probe)
	var p: Vector3 = main.player.global_position
	probe.global_position = Vector3(p.x, float(opt.altitude), p.z)
	l.focus_of = func() -> Vector3: return probe.global_position
	var heading := deg_to_rad(float(opt.heading))
	var dir := Vector3(sin(heading), 0.0, -cos(heading))
	# At every switch the unknown quads are drawn over the cells they name, in
	# the new frame (EarthChecks.quads_placed: their meshes by the shared value).
	l.frame_changed.connect(func(_carry: Callable) -> void:
		report.quads_after_switches = int(report.get("quads_after_switches", 0)) + EarthChecks.quads_placed(l, "path: after a switch", _fail))
	var rebases0 := l.rebases.size()
	var t_start := Time.get_ticks_msec()
	while true:
		await physics_frame
		if l._stopped:
			_fail("travel: the place stopped while flying: %s" % [l.failures])
			return
		var dt := 1.0 / Engine.physics_ticks_per_second
		var speed: float = opt.approach_speed if _track.distance < float(opt.approach_km) * 1000.0 else opt.speed
		probe.global_position += dir * speed * dt
		_record(l, probe.global_position, speed, dt)
		_sample(l)
		if opt.until_switch:
			var switched: Array = l.rebases.slice(rebases0).filter(func(r: Dictionary) -> bool: return r.cause == opt.switch_cause)
			if not switched.is_empty():
				report.switch = {"cause": opt.switch_cause, "at_km": _track.distance / 1000.0, "switch_ms": switched[0].switch_ms, "tiles": switched[0].tiles, "nodes": switched[0].nodes,
					"frame_lat": l.frame.lat}
				break
			if _track.distance >= float(opt.km) * 1000.0:
				_fail("travel: no re-base for %s within %.1f km (re-bases %s)" % [opt.switch_cause, opt.km, l.rebase_causes])
				return
		elif _track.distance >= float(opt.km) * 1000.0:
			break
		if Time.get_ticks_msec() - t_start > 3000000:
			_fail("travel: %.0f m flown in 3000 s" % _track.distance)
			return
	if not opt.until_switch:
		return
	print("EARTH SWITCH " + JSON.stringify(report.switch))
	# Settled: tiles built in the new frame beside those built before it.
	if not await _settled(l, 600.0):
		_fail("switch: not settled within 600 s of the switch")
		return
	report.rects_after_switch = EarthChecks.rects(l, "switch: after the %s re-base" % opt.switch_cause, _fail)
	run.done("switch")


## The world's start nearest (lat, lon) (its index in TreeSource.starts):
## the place a point is in, a start standing in each place.
static func _nearest_start(src: TreeSource, lat: float, lon: float) -> int:
	var best := -1
	var best_d := INF
	for k in src.starts.size():
		var s: Dictionary = src.starts[k]
		var m := EarthFrame.metres_per_degree(lat)
		var d := Vector2((float(s.lat) - lat) * m[1], (fposmod(float(s.lon) - lon + 180.0, 360.0) - 180.0) * m[0]).length()
		if d < best_d:
			best_d = d
			best = k
	return best


## The start farthest from start `from`: the other place's.
static func _farthest_start(src: TreeSource, from: int) -> int:
	var best := -1
	var best_d := -1.0
	var a: Dictionary = src.starts[from]
	for k in src.starts.size():
		var s: Dictionary = src.starts[k]
		var m := EarthFrame.metres_per_degree(float(a.lat))
		var d := Vector2((float(s.lat) - float(a.lat)) * m[1], (fposmod(float(s.lon) - float(a.lon) + 180.0, 360.0) - 180.0) * m[0]).length()
		if d > best_d:
			best_d = d
			best = k
	return best


## Everything wanted built (bounded by `limit_s` wall seconds).
func _settled(l: EarthLoader, limit_s: float) -> bool:
	var t0 := Time.get_ticks_msec()
	while not l.is_settled():
		await physics_frame
		if l._stopped or Time.get_ticks_msec() - t0 > limit_s * 1000.0:
			return false
	return true




var _last_sample := 0
## Read times (ms, on the read's thread) of every tile read, from the build
## log.
var _reads := {"load": []}


func _sample(l: EarthLoader) -> void:
	_track.frames.append(Performance.get_monitor(Performance.TIME_PROCESS) * 1000.0)
	# New build-log entries (the log keeps only its last 1 000): from the end
	# back to the first one already counted.
	for k in range(l.build_log.size() - 1, -1, -1):
		var e: Dictionary = l.build_log[k]
		if e.has("counted"):
			break
		e.counted = true
		if float(e.read_ms) >= 0.0:
			_reads.load.append(float(e.read_ms))
	var now := Time.get_ticks_msec()
	if now - _last_sample < 1000:
		return
	_last_sample = now
	var s := l.summary()
	if samples.size() % 15 == 0:
		print("progress: %.2f km, %d re-bases %s, backlog %d, static %.0f MB, tiles %d" % [_track.distance / 1000.0, l.rebases.size(), l.rebase_causes, l.summary().pending + l.summary().building, OS.get_static_memory_usage() / 1048576.0, l.tiles.size()])
	samples.append({"t_ms": now, "km": snappedf(_track.distance / 1000.0, 0.01), "static_mb": snappedf(OS.get_static_memory_usage() / 1048576.0, 0.1),
		"tiles_known": l.tiles.size(), "built": s.built, "backlog": s.pending + s.building, "rebases": l.rebases.size()})


func _summarise(l: EarthLoader) -> void:
	report.mode = opt.mode
	report.distance_m = _track.distance
	report.ticks = _track.ticks
	report.worst_extra_m_in_a_tick = _track.worst_jump
	report.lowest_above_ground_m = _track.lowest
	report.resets = main.resets
	report.rebases = l.rebases.map(func(r: Dictionary) -> Dictionary: return {"cause": r.cause, "to": r.to, "tiles": r.tiles, "nodes": r.nodes, "switch_ms": r.switch_ms})
	report.rebase_causes = l.rebase_causes
	report.view_at_end = _view(l)
	report.samples = samples
	var frames: Array = _track.frames.duplicate()
	frames.sort()
	if not frames.is_empty():
		report.frame_ms = {"n": frames.size(), "median": frames[frames.size() / 2], "p99": frames[int(frames.size() * 0.99)], "max": frames[-1],
			"over_25": frames.filter(func(f: float) -> bool: return f > 25.0).size(), "over_50": frames.filter(func(f: float) -> bool: return f > 50.0).size()}
	report.read_ms = {}
	for kind: String in _reads:
		var reads: Array = _reads[kind]
		reads.sort()
		if not reads.is_empty():
			report.read_ms[kind] = {"n": reads.size(), "median": reads[reads.size() / 2], "p90": reads[int(reads.size() * 0.9)], "max": reads[-1],
				"sum_s": reads.reduce(func(a: float, b: float) -> float: return a + b, 0.0) / 1000.0}
	var backlog := samples.map(func(s: Dictionary) -> int: return int(s.backlog))
	report.backlog_max = backlog.max() if not backlog.is_empty() else 0
	report.describe = l.describe()
	print("EARTH DRIVE " + JSON.stringify({"mode": opt.mode, "km": snappedf(_track.distance / 1000.0, 0.01), "rebases": l.rebase_causes, "frame_ms": report.get("frame_ms"), "read_ms": report.get("read_ms"), "backlog_max": report.backlog_max, "first_ground_ms": report.first_ground_ms}))
	var travelled: bool = _track.distance >= float(opt.km) * 1000.0 or (opt.until_switch and report.has("switch"))
	if travelled and not l._stopped:
		if l.rebases.is_empty():
			_fail("travel: no re-base over %.0f m" % _track.distance)
		if opt.expect_scale and int(l.rebase_causes.scale) < 1:
			_fail("travel: no scale change (re-bases: %s)" % [l.rebase_causes])
		run.done("travel")
	if l.source.kind == "real" and opt.mode == "flight" and (l.rebases.is_empty() or int(report.get("quads_after_switches", 0)) == 0):
		_fail("path: in the real world no unknown quad was checked after a switch (%d re-bases)" % l.rebases.size())
	if _track.ticks > 0:
		run.done("path")
	# Memory: the last quarter no higher than 1.3 x the second quarter's peak.
	if l.source.kind == "real":
		run.not_run("memory", "the real world: the view's content changes from place to place on the way, so its memory is not comparable")
	elif opt.until_switch:
		run.not_run("memory", "the flight ends at the switch it waits for: too short to compare quarters")
	elif samples.size() >= 8:
		var q := samples.size() / 4
		var second: Variant = samples.slice(q, 2 * q).map(func(s: Dictionary) -> float: return s.static_mb).max()
		var last: Variant = samples.slice(3 * q).map(func(s: Dictionary) -> float: return s.static_mb).max()
		var tiles2: Variant = samples.slice(q, 2 * q).map(func(s: Dictionary) -> int: return s.tiles_known).max()
		var tiles4: Variant = samples.slice(3 * q).map(func(s: Dictionary) -> int: return s.tiles_known).max()
		report.memory = {"second_quarter_peak_mb": second, "last_quarter_peak_mb": last, "tiles_known_second": tiles2, "tiles_known_last": tiles4}
		if last > 1.3 * second:
			_fail("memory: static memory rose from a peak of %.1f MB (second quarter) to %.1f MB (last quarter)" % [second, last])
		run.done("memory")
	else:
		run.not_run("memory", "%d samples (a second each): too short to judge" % samples.size())
