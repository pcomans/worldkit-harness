extends SceneTree
## The jetpack across a place at its flight steps, in the game itself
## (main.tscn, in this process, headless), with re-basing on: what streaming
## does at each speed, and that a flight at the top speed ends as it should.
##
## Each speed (`--speeds=`, steps of PlayerController.SPEEDS.jetpack_steps):
## the player is held FLY_ABOVE_M over the water level at one end of the
## line through the middle of the place's full cells along their longer side,
## until the level-0 ring there is built, loading has settled and the origin
## has been re-based to within the re-base distance; then flies
## level along the line at that step (flight_override, the speed reached
## within PlayerController.FLIGHT_RESPONSE_S) until past the other end. Per
## speed it reports (one FLIGHT line, and a line in `--out`):
##   - seconds over the data; the share of frames over a full quarter whose
##     level 0 is drawn under the player, and of samples (every 15 frames)
##     with the whole level-0 ring built (WorldLoader.ring_ready);
##   - the backlog (tiles wanted, loading or building: all levels and level
##     0) every 15 frames: median, peak and the series;
##   - level-0 tiles requested and let go unseen, by how far they got
##     (WorldLoader.stats l0_requested, l0_unseen);
##   - real frame times (median, 99th percentile, worst), headless: no
##     drawing, so the CPU's share only;
##   - re-bases: count, per minute, switch times (median, worst); the
##     farthest the player got from the origin in use, read every frame (and
##     the float32 spacing there);
##   - static memory at the start and at most.
## Run it with `--max-fps 60` (frames paced in real time, as a window at 60
## Hz) rather than --fixed-fps: streaming runs on real time.
##
## In the Earth world (`--world=real --world-file=<json>`, as the game
## takes them, with its --at-lat/--at-lon): the line runs EARTH_LINE_M north
## from the player's start, there and back by turns (each flight starts where
## the last ended, the last flies north): shorter than the Earth's re-base distance, so the flights
## stay in the start's frame (re-bases at speed are earth_drive_test's). The
## past_edge flight then goes on north: in a place past the data's edge; on
## the Earth past the world's edge, the built band's 84° N (start within a
## few km of it).
##
## Sections:
## - hover: the jet level along the heading while the player hovers at the
##   top step (it sinks slowly; the jet is not pointed along that sink).
## - flights: every speed flown to the far end, the place never stopped, no
##   error; at the top speed the speed reached (within 2 %); in an Earth
##   world, on every frame, the debug text's distance from the frame's origin
##   and its position line from one reading (HudChecks.frame_distance); the jet
##   (JetVisual) shown, and the avatar hidden, on every frame of a flight at
##   JetVisual.SHOW_MPS or more and on none below (after its first frame).
## - past_edge: fly beyond the old place margin without a reset.
##
##   node tools/godot-test.mjs -- --headless --max-fps 60 --path game --script res://tests/flight_test.gd -- --world=real --world-file=<the world tree's tileset.json> [--at-lat=<deg> --at-lon=<deg>] --speeds=20,60,150,300,600,1000 --past-edge [--out=<file.jsonl>]
##
## Exit 1 when a check fails, an error is logged or a section does not run.

const TestRun := preload("res://tests/support/test_run.gd")
const HudChecks := preload("res://tests/support/hud_checks.gd")
## The developer overlay (its debug text is read every frame of a flight).
var _dev: DeveloperOverlay
const FLY_ABOVE_M := 300.0
## Inside the data's ends, where a flight starts and ends (m).
const INSET_M := 30.0
## An Earth world's line (m): under EarthLoader.DEFAULT_REBASE_M (2 km).
const EARTH_LINE_M := 1800.0

var failures := PackedStringArray()
var report := {"flights": []}
var run: TestRun
var main: Node
var loader: WorldLoader
var out_path := ""


func _initialize() -> void:
	run = TestRun.start("flight_test", ["hover", "flights", "past_edge"], self, func() -> PackedStringArray: return failures, 3000.0) as TestRun
	run.main(_run, func() -> void: print("FLIGHTS " + JSON.stringify(report.get("summary", {}))))


func _fail(text: String) -> void:
	print("FAIL ", text)
	failures.append(text)


static func _at(sorted: Array, q: float) -> float:
	return float(sorted[mini(sorted.size() - 1, int(sorted.size() * q))]) if not sorted.is_empty() else -1.0


func _run() -> void:
	var speeds := []
	var past_edge := false
	for arg in OS.get_cmdline_user_args():
		if arg.begins_with("--speeds="):
			speeds = Array(arg.trim_prefix("--speeds=").split(",", false)).map(func(v: String) -> float: return float(v))
		if arg.begins_with("--out="):
			out_path = arg.trim_prefix("--out=")
		past_edge = past_edge or arg == "--past-edge"
	var steps: Array = PlayerController.SPEEDS.jetpack_steps
	var earth := EarthLoader.world_from_run() != ""
	var bad := speeds.filter(func(v: float) -> bool: return not v in steps or v <= 0.0)
	if not earth or speeds.is_empty() or not bad.is_empty():
		for section in run.required:
			run.not_run(section, "give --world=real --world-file=<the world tree's tileset.json>; and --speeds=<flight steps of %s>%s" % [steps.slice(1), " (not steps: %s)" % [bad] if not bad.is_empty() else ""])
		return
	if Engine.max_fps == 0:
		print("note: no --max-fps: frames are not paced in real time")
	main = (load("res://main.tscn") as PackedScene).instantiate()
	root.add_child(main)
	var until := Time.get_ticks_msec() + 300000
	while (main.get("player") == null or not (main.get("loader") as WorldLoader).is_loaded()) and Time.get_ticks_msec() < until:
		await process_frame
	loader = main.get("loader")
	_dev = HudChecks.overlay(main)
	if main.get("player") == null or not loader.is_loaded():
		for section in run.required:
			run.not_run(section, "the place did not load within 300 s (%s)" % "; ".join(loader.failures))
		return
	var line := _line() if not earth else _earth_line()
	report.line = {"from": [line[0].x, line[0].y], "to": [line[1].x, line[1].y], "length_m": line[0].distance_to(line[1])}
	print("line %s" % report.line)
	if earth:
		# Scene positions in the Earth's frame: carried at a re-base (none is
		# expected on a line this short; one would not throw the line off).
		loader.frame_changed.connect(func(carry: Callable) -> void:
			for k in 2:
				var c: Vector3 = carry.call(Vector3(line[k].x, 0.0, line[k].y))
				line[k] = Vector2(c.x, c.z))
	await _hover(line[0])
	var flown := 0
	for k in speeds.size():
		# In an Earth world there and back by turns, the last one north (the
		# past_edge flight goes on that way).
		var leg := line if not earth or (speeds.size() - 1 - k) % 2 == 0 else [line[1], line[0]]
		var ok := await _flight(float(speeds[k]), leg, past_edge and k == speeds.size() - 1)
		if not ok:
			break
		flown += 1
	if flown == speeds.size():
		run.done("flights")
	if not past_edge:
		run.not_run("past_edge", "give --past-edge")
	_summary()


## An Earth world's line: from the player's start EARTH_LINE_M north (scene
## frame: the Earth loader's origin is 0, so it is also what _flight takes
## as the place frame).
func _earth_line() -> Array:
	var p: Vector3 = (main.get("player") as PlayerController).global_position
	return [Vector2(p.x, p.z), Vector2(p.x, p.z - EARTH_LINE_M)]


## The line through the middle of the full cells' bounding box along its
## longer side, INSET_M inside its ends (place frame, x and z).
func _line() -> Array:
	var lo := Vector2(INF, INF)
	var hi := Vector2(-INF, -INF)
	for code: String in loader.cells:
		if loader.cells[code].kind != "full":
			continue
		var r: Array = loader.cells[code].rect
		lo = lo.min(Vector2(r[0], r[1]))
		hi = hi.max(Vector2(r[2], r[3]))
	var mid := (lo + hi) * 0.5
	if hi.x - lo.x >= hi.y - lo.y:
		return [Vector2(lo.x + INSET_M, mid.y), Vector2(hi.x - INSET_M, mid.y)]
	return [Vector2(mid.x, lo.y + INSET_M), Vector2(mid.x, hi.y - INSET_M)]


func _flight(speed: float, line: Array, past_edge: bool) -> bool:
	var player: PlayerController = main.get("player")
	var from: Vector2 = line[0]
	var to: Vector2 = line[1]
	var dir := (to - from).normalized()
	var length := from.distance_to(to)
	var height := loader.water_level + FLY_ABOVE_M
	# Held at the start until its ring is built and loading has settled: put
	# back there every frame, hovering at the flight step (its physics on, so
	# its floor contact is its own, not one left from the ground).
	player.jetpack_step = (PlayerController.SPEEDS.jetpack_steps as Array).find(speed)
	player.flight_override = Vector3.ZERO
	player.input_override = Vector2.ZERO
	var t0 := Time.get_ticks_msec()
	while Time.get_ticks_msec() - t0 < 120000:
		player.velocity = Vector3.ZERO
		player.global_position = loader.to_scene(Vector3(from.x, height, from.y))
		await process_frame
		var at := Vector2(player.global_position.x, player.global_position.z)
		# The origin re-based to the start too (the scene position is the
		# offset from the origin in use), so every flight starts alike.
		if loader.ring_ready(at) and loader.is_settled() and at.length() <= loader.rebase_m:
			break
	if not loader.ring_ready(Vector2(player.global_position.x, player.global_position.z)) or Vector2(player.global_position.x, player.global_position.z).length() > loader.rebase_m:
		_fail("flights: at %.0f m/s the ring at the start was not built, or the origin not re-based there, within 120 s" % speed)
		return false
	var stats0 := loader.stats.duplicate(true)
	var rebases0 := loader.rebases.size()
	var resets0: int = main.get("resets")
	var memory0 := Performance.get_monitor(Performance.MEMORY_STATIC)
	var memory_max := memory0
	player.flight_override = Vector3(dir.x, 0.0, dir.y)
	player.input_override = Vector2(0.0, -1.0)
	var frames := PackedFloat32Array()
	var over := 0
	var l0_drawn := 0
	var l1_drawn := 0
	var ring_samples := 0
	var ring_built := 0
	var backlog := []
	var top := 0.0
	var farthest := 0.0
	var start_us := Time.get_ticks_usec()
	var start_frame := Engine.get_physics_frames()
	var last_us := start_us
	var n := 0
	var limit_s := length / speed + 60.0
	var done := false
	var jet: JetVisual = player.get_node_or_null("Jet")
	var jet_wrong := 0
	var jet_shown := 0
	# In an Earth world, every frame: the frame line's distance from you and
	# the position line from one reading (HudChecks.frame_distance).
	var earth := loader is EarthLoader
	var text_wrong := PackedStringArray()
	var text_checked := 0
	if jet == null:
		_fail("flights: the player has no jet (JetVisual.attach)")
		return false
	while not done:
		await process_frame
		n += 1
		if n > 1:
			var want_jet := speed >= JetVisual.SHOW_MPS
			jet_shown += 1 if jet.visible else 0
			if jet.visible != want_jet or player.avatar_pivot.visible == want_jet:
				jet_wrong += 1
			if earth:
				text_checked += HudChecks.frame_distance(_dev.hud_source, "flights: at %.0f m/s, frame %d" % [speed, n], func(t: String) -> void: text_wrong.append(t))
		var now := Time.get_ticks_usec()
		frames.append((now - last_us) / 1000.0)
		last_us = now
		var p := player.global_position
		# The scene position is the offset from the origin in use.
		farthest = maxf(farthest, Vector2(p.x, p.z).length())
		var place := Vector2(float(loader.origin_x) + p.x, float(loader.origin_z) + p.z)
		top = maxf(top, player.velocity.length())
		var q := loader.quarter_dict_at(p.x, p.z)
		if not q.is_empty():
			over += 1
			l0_drawn += 1 if q.l0.shown else 0
			l1_drawn += 1 if q.l1.shown else 0
		if n % 15 == 0:
			ring_samples += 1
			ring_built += 1 if loader.ring_ready(Vector2(p.x, p.z)) else 0
			var wanted := 0
			var wanted_l0 := 0
			for key: String in loader.tiles:
				var t: Dictionary = loader.tiles[key]
				if t.state in ["wanted", "fetching", "arrived", "building"]:
					wanted += 1
					wanted_l0 += 1 if t.level == 0 else 0
			backlog.append([snappedf((now - start_us) / 1e6, 0.01), wanted, wanted_l0, snappedf((place - from).dot(dir), 1.0)])
			memory_max = maxf(memory_max, Performance.get_monitor(Performance.MEMORY_STATIC))
		if not str(main.get("_place_failure")).is_empty():
			_fail("flights: at %.0f m/s the place stopped: %s" % [speed, main.get("_place_failure")])
			return false
		done = (place - from).dot(dir) >= length
		if (now - start_us) / 1e6 > limit_s:
			_fail("flights: at %.0f m/s not across %.0f m within %.0f s (at %.0f m)" % [speed, length, limit_s, (place - from).dot(dir)])
			return false
	var seconds := (Time.get_ticks_usec() - start_us) / 1e6
	var fs := Array(frames)
	fs.sort()
	var waits := []
	var bl := backlog.map(func(b: Array) -> int: return b[1])
	bl.sort()
	var bl0 := backlog.map(func(b: Array) -> int: return b[2])
	bl0.sort()
	# The re-bases switched in flight (not one the jump to the start began).
	var switched: Array = loader.rebases.slice(rebases0).filter(func(x: Dictionary) -> bool: return int(x.frame) >= start_frame)
	var switch_ms := switched.map(func(r: Dictionary) -> float: return r.switch_ms)
	switch_ms.sort()
	var unseen := {}
	for k: String in loader.stats.l0_unseen:
		unseen[k] = int(loader.stats.l0_unseen[k]) - int(stats0.l0_unseen[k])
	var r := {
		"speed_mps": speed, "top_speed_mps": top, "length_m": length, "seconds": seconds, "rebase_m": loader.rebase_m, "max_fps": Engine.max_fps,
		"frames_over_quarters": over, "l0_drawn_under": float(l0_drawn) / maxf(over, 1.0), "l0_or_l1_drawn_under": float(l0_drawn + l1_drawn) / maxf(over, 1.0),
		"ring_built_share": float(ring_built) / maxf(ring_samples, 1.0), "ring_samples": ring_samples,
		"backlog": {"median": _at(bl, 0.5), "peak": bl[-1] if not bl.is_empty() else -1, "l0_median": _at(bl0, 0.5), "l0_peak": bl0[-1] if not bl0.is_empty() else -1},
		"l0_requested": int(loader.stats.l0_requested) - int(stats0.l0_requested), "l0_unseen": unseen,
		"files": int(loader.stats.files) - int(stats0.files), "dropped_on_arrival": int(loader.stats.dropped) - int(stats0.dropped),
		"frames": {"n": fs.size(), "p50_ms": _at(fs, 0.5), "p99_ms": _at(fs, 0.99), "max_ms": fs[-1] if not fs.is_empty() else -1.0},
		"rebases": {"n": switched.size(), "per_minute": switched.size() / seconds * 60.0, "switch_ms_median": _at(switch_ms, 0.5), "switch_ms_max": switch_ms[-1] if not switch_ms.is_empty() else -1.0,
			"causes": switched.map(func(x: Dictionary) -> String: return x.cause), "farthest_m": farthest, "float32_spacing_there_m": _spacing(farthest), "tiles": switched.map(func(x: Dictionary) -> int: return x.tiles)},
		"static_memory_mb": {"start": memory0 / 1048576.0, "max": memory_max / 1048576.0},
		"resets": int(main.get("resets")) - resets0, "backlog_series": backlog,
		"jet": {"shown_frames": jet_shown, "frames": n - 1, "wrong_frames": jet_wrong},
		"text": {"checked_frames": text_checked, "wrong_frames": text_wrong.size()},
	}
	print("FLIGHT " + JSON.stringify(r))
	(report.flights as Array).append(r)
	if out_path != "":
		var f := FileAccess.open(out_path, FileAccess.READ_WRITE if FileAccess.file_exists(out_path) else FileAccess.WRITE)
		f.seek_end()
		f.store_line(JSON.stringify(r))
		f.close()
	if top < speed * 0.98:
		_fail("flights: at %.0f m/s the player reached only %.1f m/s" % [speed, top])
	if earth and text_checked < n - 1:
		_fail("flights: at %.0f m/s the debug text's distance from you was checked on %d of %d frames" % [speed, text_checked, n - 1])
	if not text_wrong.is_empty():
		_fail("%s (and %d frames more)" % [text_wrong[0], text_wrong.size() - 1])
	if jet_wrong > 0:
		_fail("flights: at %.0f m/s the jet was %s on %d of %d frames (it shows from %.0f m/s, the avatar hidden)" % [speed, "hidden" if speed >= JetVisual.SHOW_MPS else "shown", jet_wrong, n - 1, JetVisual.SHOW_MPS])
	if int(r.resets) != 0:
		_fail("flights: at %.0f m/s the player was put back %d times over the data (%s)" % [speed, r.resets, main.get("last_reset")])
	if past_edge:
		await _past_edge(speed)
	player.flight_override = Vector3.ZERO
	player.input_override = Vector2.ZERO
	player.jetpack_step = 0
	return true


## hover: the player let go FLY_ABOVE_M over the line's start at the top
## step, no key held (it sinks at the slow descent): after 1.5 s the jet
## shows, level (its nose within 0.1 of the horizontal) along the camera's
## heading (within 0.95 of it), not down along the sink.
func _hover(at: Vector2) -> void:
	var player: PlayerController = main.get("player")
	player.jetpack_step = (PlayerController.SPEEDS.jetpack_steps as Array).size() - 1
	player.flight_override = Vector3.ZERO
	player.input_override = Vector2.ZERO
	player.velocity = Vector3.ZERO
	player.global_position = loader.to_scene(Vector3(at.x, loader.water_level + FLY_ABOVE_M, at.y))
	player.set_physics_process(true)
	for k in 90:
		await process_frame
	var jet: JetVisual = player.get_node_or_null("Jet")
	var nose := -jet.global_basis.z if jet != null else Vector3.ZERO
	var heading := player.camera_rig.planar_forward() if player.camera_rig != null else Vector3.FORWARD
	report.hover = {"velocity": [player.velocity.x, player.velocity.y, player.velocity.z], "jet_shown": jet != null and jet.visible, "nose": [nose.x, nose.y, nose.z], "heading": [heading.x, heading.y, heading.z]}
	print("hover: %s" % report.hover)
	if jet == null or not jet.visible:
		_fail("hover: at the top step, hovering, the jet is not shown")
	elif absf(nose.y) > 0.1 or Vector2(nose.x, nose.z).normalized().dot(Vector2(heading.x, heading.z).normalized()) < 0.95:
		_fail("hover: hovering at %.1f m/s the jet points along %s, not level along the heading %s" % [player.velocity.length(), nose, heading])
	player.jetpack_step = 0
	run.done("hover")


## float32's spacing at `m` (metres): the step between neighbouring values.
static func _spacing(m: float) -> float:
	if m < 1.0:
		return pow(2.0, -23.0)
	return pow(2.0, floorf(log(m) / log(2.0)) - 23.0)


func _past_edge(speed: float) -> void:
	var player: PlayerController = main.get("player")
	var resets0: int = main.get("resets")
	var before := loader.lat_lon_at(player.global_position)
	var since := Time.get_ticks_msec()
	var travelled := 0.0
	var goal := EarthLoader.VIEW_MARGIN_M * 2.0
	while travelled < goal and Time.get_ticks_msec() - since < (goal / speed + 30.0) * 1000.0:
		await process_frame
		var now := loader.lat_lon_at(player.global_position)
		travelled = (float(now.lat) - float(before.lat)) * EarthFrame.metres_per_degree(float(before.lat))[1]
		if int(main.get("resets")) != resets0 or main.get("_place_failure") != "":
			_fail("past_edge: unexpected reset or stop: %s %s" % [main.get("last_reset"), main.get("_place_failure")])
			return
	report.past_edge = {"travelled_m": travelled}
	if travelled < goal:
		_fail("past_edge: flew only %.1f of %.1f m" % [travelled, goal])
	run.done("past_edge")


func _summary() -> void:
	var rows := []
	for r: Dictionary in report.flights:
		var row := r.duplicate()
		row.erase("backlog_series")
		rows.append(row)
	report.summary = {"line": report.get("line"), "flights": rows, "past_edge": report.get("past_edge")}
