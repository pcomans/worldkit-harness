extends SceneTree
## A held start with no ground under it (main.gd _hold_at_start, with its
## time limit START_GROUND_S): the game stops saying so, naming the position,
## by the loader's failure rule (the reason logged as an error, in the
## loader's `failures`, shown by the game), instead of holding the player
## for ever.
##
## The game (main.tscn, in this process, headless) on the real world
## (`--world=real --world-file=<json>`), as it is started; once the player is
## down, a full reset (main.gd _restart_place, as F2 does) to a start exactly
## at the middle between the world's first two presets (EarthLoader
## exact_start: no car start looked for there), in a cell no place has (no
## tile, no ground; checked, or the case tests nothing), with the limit
## lowered to LIMIT_S. Within LIMIT_S + WAIT_S: the loader stopped, its
## reason and the game's message saying "the start has no ground" and
## naming the position; no player let go there.
##
##   node tools/godot-test.mjs -- --headless --fixed-fps 60 --path game --script res://tests/start_ground_test.gd -- --world=real --world-file=<real-world.json>
##
## first_start (before that): the game's first start, its limit set to 0 s:
## it stops the same way, before any player is let go.
##
## Exit 1 when a check fails, an error is logged (other than the stop's own,
## expected) or the section does not run.

const TestRun := preload("res://tests/support/test_run.gd")
const LIMIT_S := 5.0
const WAIT_S := 60.0

var failures := PackedStringArray()
var report := {}
var run: TestRun


func _initialize() -> void:
	run = TestRun.start("start_ground_test", ["first_start", "no_ground"], self, func() -> PackedStringArray: return failures, 900.0) as TestRun
	run.main(_body, func() -> void: print("START_GROUND " + JSON.stringify(report)))


func _fail(text: String) -> void:
	print("FAIL ", text)
	failures.append(text)


## first_start: the game's first start with its limit set to 0 s (the ground
## cannot be built in the frame the start becomes known): it stops, saying
## the start has no ground and where, as a restart does; no player let go.
func _first_start() -> void:
	var main: Node = (load("res://main.tscn") as PackedScene).instantiate()
	main.start_ground_s = 0.0
	run.expect_errors(true)
	root.add_child(main)
	var t0 := Time.get_ticks_msec()
	while (main.loader == null or not main.loader._stopped) and Time.get_ticks_msec() - t0 < 120000:
		await process_frame
	var errors := run.expect_errors(false)
	var why: String = main.loader.failures[0] if main.loader != null and not main.loader.failures.is_empty() else ""
	report.first_start = {"failure": why, "logged": errors, "player": main.get("player") != null}
	if why == "" or not why.contains("the start has no ground") or not why.contains("place frame"):
		_fail("first_start: with the limit at 0 s the first start did not stop saying it has no ground: %s" % (why if why != "" else "it did not stop within 120 s"))
	if main.get("player") != null:
		_fail("first_start: a player was let go")
	if errors.size() != 1:
		_fail("first_start: the errors logged were %s, not the one stop" % [errors])
	main.queue_free()
	for k in 5:
		await process_frame
	run.done("first_start")


func _body() -> void:
	if EarthLoader.world_from_run() != "real":
		run.not_run("first_start", "give --world=real --world-file=<real-world.json>")
		run.not_run("no_ground", "give --world=real --world-file=<real-world.json>")
		return
	await _first_start()
	var main: Node = (load("res://main.tscn") as PackedScene).instantiate()
	root.add_child(main)
	var t0 := Time.get_ticks_msec()
	while main.get("player") == null and Time.get_ticks_msec() - t0 < 600000:
		if main.loader != null and main.loader._stopped:
			_fail("no_ground: the world stopped while loading: %s" % [main.loader.failures])
			return
		await process_frame
	if main.get("player") == null:
		_fail("no_ground: no player within 600 s")
		return
	var presets: Array = (main.loader as EarthLoader).source.presets()
	if presets.size() < 2:
		run.not_run("no_ground", "the real world has %d presets: no two to start between" % presets.size())
		return
	var lat := (float(presets[0].lat) + float(presets[1].lat)) * 0.5
	var lon := (float(presets[0].lon) + float(presets[1].lon)) * 0.5
	main.start_ground_s = LIMIT_S
	main._restart_place("a start with no ground", "real: between the presets", func() -> void:
		main._earth_at = PackedFloat64Array([lat, lon])
		main._make_loader()
		(main.loader as EarthLoader).exact_start = true
		main._apply_distances()
		run.expect_errors(true)
		main.loader.start(main._earth_files()))
	t0 = Time.get_ticks_msec()
	var checked_cell := false
	while (main.loader == null or not main.loader._stopped) and Time.get_ticks_msec() - t0 < (LIMIT_S + WAIT_S) * 1000.0:
		var l: EarthLoader = main.loader
		if not checked_cell and l != null and l.frame != null and l.source != null:
			var c := l.frame.cell_of(l.focus.x, l.focus.y)
			var kind := l.source.cell_kind(c.x, c.y)
			checked_cell = kind != "pending"
			if kind == "full":
				run.expect_errors(false)
				run.not_run("no_ground", "the middle between the presets is in a place's cell (%s): it has ground, the case tests nothing" % EarthFrame.cell_id(c.x, c.y))
				return
		await process_frame
	var errors := run.expect_errors(false)
	var l: EarthLoader = main.loader
	report.waited_s = (Time.get_ticks_msec() - t0) / 1000.0
	report.failures = l.failures if l != null else []
	report.message = str(main.get("_place_failure"))
	report.logged = errors
	if l == null or not l._stopped:
		_fail("no_ground: %.0f s after the reset to a start with no ground (limit %.0f s) the game has not stopped" % [report.waited_s, LIMIT_S])
		return
	if not checked_cell:
		_fail("no_ground: the start's cell was never checked (the index did not resolve)")
		return
	var why: String = l.failures[0] if not l.failures.is_empty() else ""
	if not why.contains("the start has no ground") or not why.contains("place frame") or not str(main.get("_place_failure")).contains("the start has no ground"):
		_fail("no_ground: the game stopped, but not saying the start has no ground, with the position: %s (shown: %s)" % [why, main.get("_place_failure")])
	if main.get("player") != null:
		_fail("no_ground: a player was let go at the start with no ground")
	if errors.size() != 1 or not str(errors[0]).contains("the start has no ground"):
		_fail("no_ground: the errors logged were %s, not the one stop" % [errors])
	run.done("no_ground")
