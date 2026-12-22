extends SceneTree
## The view from above across origin switches (re-bases): AboveCamera keeps
## world positions of its own (the point looked at, the pin, the place's box)
## and the switch carries them (WorldLoader.MOVES_WITH_FRAME, carry_frame),
## so the loader's focus, the point looked at, is never left far off in the
## new frame (it switched again every frame until the game stopped).
##
##   node tools/godot-test.mjs -- --headless --fixed-fps 60 --path game --script res://tests/above_rebase_test.gd -- \
##     --world=repeat|real --world-file=<json> [--tiles-rebase-m=<m>]
##
## Sections:
## - framing: entered from above, the framed box is at most FRAME_MAX_M a
##   side round the player (the repeat world is built everywhere), the game
##   goes on (no stop) and no switch runs away.
## - pan: panned east over at least MIN_SWITCHES switches: as many switches
##   as the distance panned implies (at most one more per re-base distance,
##   none a frame after another), and after each the pin and the point
##   looked at are where the switch's map takes them (their latitude and
##   longitude unchanged within 1 cm); the game goes on.
## - land: back to the player: it lands where the pin is (the player's own
##   place), on what it stood on.

const TestRun := preload("res://tests/support/test_run.gd")
const Until := preload("res://tests/support/until.gd")
const SECTIONS := ["framing", "pan", "land"]
const MIN_SWITCHES := 3

var failures := PackedStringArray()
var run: TestRun
var report := {}
var main: Node
var host: HostCommands


func _initialize() -> void:
	run = TestRun.start("above_rebase_test", SECTIONS, self, func() -> PackedStringArray: return failures, 900.0) as TestRun
	run.main(_body, func() -> void: print("ABOVE_REBASE " + JSON.stringify(report)))


func _fail(text: String) -> void:
	failures.append(text)
	printerr("FAIL " + text)


func _frames(n: int) -> void:
	for k in n:
		await physics_frame


func _send(c: Dictionary) -> Dictionary:
	var id := "a%d" % Time.get_ticks_usec()
	c.id = id
	host.send(c)
	var t0 := Time.get_ticks_msec()
	while Time.get_ticks_msec() - t0 < 120000:
		for m: Dictionary in host.sent:
			if m.type == "reply" and m.id == id:
				return m
		await process_frame
	_fail("%s: no reply" % c)
	return {}


func _body() -> void:
	if EarthLoader.world_from_run() == "":
		for s in SECTIONS:
			run.not_run(s, "give --world=repeat|real --world-file=<json>")
		return
	main = (load("res://main.tscn") as PackedScene).instantiate()
	root.add_child(main)
	var up := await Until.done(self, func() -> bool: return main.player != null and main.loader.is_loaded() or main._place_failure != "", 600.0)
	if main.player == null or main._place_failure != "":
		_fail("the game did not start: %s (%s)" % [main._place_failure, up])
		return
	host = main.host
	var loader: EarthLoader = main.loader
	report.rebase_m = loader.rebase_m
	# framing
	var switches0 := _switches()
	var r := await _send({"cmd": "camera", "mode": "above"})
	await _frames(120)
	var above: AboveCamera = main.above
	var p: Vector3 = main._player_point()
	var home := loader.lat_lon_at(p)
	var framed := Rect2(above.target.x, above.target.z, 0.0, 0.0)
	report.framing = {"reply": r, "bounds": [above.bounds.position, above.bounds.size], "target_from_player_m": Vector2(above.target.x - p.x, above.target.z - p.z).length(), "switches": _switches() - switches0}
	if not r.get("ok", false) or main._place_failure != "":
		_fail("framing: from above the game stopped or refused: %s %s" % [r, main._place_failure])
		return
	if Vector2(above.target.x - p.x, above.target.z - p.z).length() > AboveCamera.FRAME_MAX_M * 0.75 or _switches() - switches0 > 2:
		_fail("framing: the point looked at is %.0f m from the player (the framing at most %.0f m a side), %d switches meanwhile" % [Vector2(above.target.x - p.x, above.target.z - p.z).length(), AboveCamera.FRAME_MAX_M, _switches() - switches0])
	run.done("framing")
	# pan
	var checks := {"before": {}, "bad": [], "n": 0, "frames": []}
	var lat_lon := func(v: Vector3) -> Dictionary: return loader.lat_lon_at(v)
	var on_switching := func(_carry: Callable) -> void:
		checks.before = {"pin": lat_lon.call(above.pin), "target": lat_lon.call(above.target)}
	var on_changed := func(_carry: Callable) -> void:
		checks.n += 1
		checks.frames.append(Engine.get_physics_frames())
		for k: String in ["pin", "target"]:
			var was: Dictionary = checks.before[k]
			var now: Dictionary = lat_lon.call(above.pin if k == "pin" else above.target)
			var m := EarthFrame.metres_per_degree(float(was.lat))
			var d := Vector2((float(now.lat) - float(was.lat)) * m[1], (float(now.lon) - float(was.lon)) * m[0]).length()
			if d > 0.01:
				checks.bad.append("%s moved %.3f m on Earth at switch %d" % [k, d, checks.n])
	loader.switching.connect(on_switching)
	loader.frame_changed.connect(on_changed)
	# Pan past the old margin. There is no longer a west edge to wait for.
	var t0 := Time.get_ticks_msec()
	var west := 0.0
	while west < EarthLoader.VIEW_MARGIN_M * 1.5 and Time.get_ticks_msec() - t0 < 60000 and main._place_failure == "":
		var x0 := above.target.x
		above.pan(Vector2(200.0, 0.0))
		west += x0 - above.target.x
		await _frames(1)
	if west <= EarthLoader.VIEW_MARGIN_M:
		_fail("pan: only %.1f m west, did not cross the former margin" % west)
	await _frames(60)
	checks.n = 0
	checks.frames = []
	checks.bad = []
	var start: Dictionary = loader.lat_lon_at(above.target)
	var need := loader.rebase_m * (MIN_SWITCHES + 0.5)
	t0 = Time.get_ticks_msec()
	var panned := 0.0
	while panned < maxf(need, west * 2.0) and Time.get_ticks_msec() - t0 < 120000 and main._place_failure == "":
		var before_x := above.target.x
		above.pan(Vector2(-40.0, 0.0))
		panned += absf(above.target.x - before_x)
		if absf(above.target.x - before_x) < 0.001:
			break
		await _frames(1)
	await _frames(60)
	# The pan's checks end here: from now on the view is left (land), and a
	# switch then carries no pin (AboveCamera is off), which is not the pan's
	# to judge (it was recorded after the verdict and printed as `bad`).
	loader.switching.disconnect(on_switching)
	loader.frame_changed.disconnect(on_changed)
	var end: Dictionary = loader.lat_lon_at(above.target)
	var m := EarthFrame.metres_per_degree(float(start.lat))
	var km := Vector2((float(end.lat) - float(start.lat)) * m[1], (float(end.lon) - float(start.lon)) * m[0]).length()
	var quick := 0
	for k in range(1, checks.frames.size()):
		quick += 1 if checks.frames[k] - checks.frames[k - 1] <= 1 else 0
	report.pan = {"switches": checks.n, "panned_m": km, "bad": checks.bad, "back_to_back": quick, "failure": main._place_failure, "need_m": need}
	if main._place_failure != "":
		_fail("pan: the game stopped: %s" % main._place_failure)
	if checks.n < MIN_SWITCHES:
		_fail("pan: %d switches over %.0f m panned (re-base at %.0f m): fewer than %d, the case tests little (the place cannot be panned that far?)" % [checks.n, km, loader.rebase_m, MIN_SWITCHES])
	if checks.n > int(km / loader.rebase_m) + 2 or quick > 0:
		_fail("pan: %d switches over %.0f m panned with a re-base at %.0f m (%d back to back): a runaway" % [checks.n, km, loader.rebase_m, quick])
	for b: String in checks.bad:
		_fail("pan: " + b)
	run.done("pan")
	# land
	# At continental distances the scene's float32 pin cannot represent
	# centimetres. Returning must still land at the original coordinates.
	above.pan(Vector2(-600000.0 / above._metres_per_px(), 0.0))
	await _frames(5)
	for step in 100:
		above.pan(Vector2(-500.0 / above._metres_per_px(), 0.0))
		await _frames(1)
	var pin_ll := home
	r = await _send({"cmd": "camera", "mode": "player"})
	await Until.done(self, func() -> bool: return main._teleports.is_empty() and main.player.is_physics_processing() and not main.landing, 120.0)
	await _frames(60)
	var now: Dictionary = loader.lat_lon_at(main._player_point())
	var mp := EarthFrame.metres_per_degree(float(pin_ll.lat))
	var off := Vector2((float(now.lat) - float(pin_ll.lat)) * mp[1], (float(now.lon) - float(pin_ll.lon)) * mp[0]).length()
	report.land = {"reply": r, "off_m": off, "on_floor": main.player.is_on_floor(), "failure": main._place_failure}
	if not r.get("ok", false) or off > 0.1 or not main.player.is_on_floor() or main._place_failure != "":
		_fail("land: back to the player %.2f m from the pin, on the floor %s, %s %s" % [off, main.player.is_on_floor(), r, main._place_failure])
	run.done("land")


## The player moved to `at` (scene frame) as a moved pin moves it (main.gd
## move_to_pin: on top of what stands there once it is built), landed.
func _move_player(at: Vector3) -> bool:
	var why: String = await main.move_to_pin(at)
	if why != "":
		_fail("far: the move to %s: %s" % [at, why])
		return false
	await Until.done(self, func() -> bool: return main._teleports.is_empty() and main.player.is_physics_processing() or main._place_failure != "", 300.0)
	await _frames(60)
	return main._place_failure == ""


func _switches() -> int:
	var n := 0
	for k: String in main.loader.rebase_causes:
		n += int(main.loader.rebase_causes[k])
	return n
