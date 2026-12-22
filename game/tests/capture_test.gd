extends SceneTree
## The mouse in a real window (the platform's own input path, which a
## headless run does not take): walking, a click in the world's view
## (WorldView) captures the mouse, and a mouse movement then turns the
## walking camera; Esc frees it. A window test: never --headless.
##
##   node tools/godot-test.mjs -- --path game --script res://tests/capture_test.gd -- \
##     --world=real --world-file=<real-world.json>

const TestRun := preload("res://tests/support/test_run.gd")
const WindowRun := preload("res://tests/support/window_run.gd")
const Until := preload("res://tests/support/until.gd")
const SECTIONS := ["world_click", "look", "esc"]

var failures := PackedStringArray()
var run: TestRun
var report := {}
var main: Node


func _initialize() -> void:
	run = TestRun.start("capture_test", SECTIONS, self, func() -> PackedStringArray: return failures, 300.0) as TestRun
	run.main(_body, func() -> void: print("CAPTURE " + JSON.stringify(report)))


func _fail(text: String) -> void:
	failures.append(text)
	printerr("FAIL " + text)


func _arg(name: String) -> String:
	for a in OS.get_cmdline_user_args():
		if a.begins_with("--%s=" % name):
			return a.trim_prefix("--%s=" % name)
	return ""


## `event` (the window's units) as the platform gives it to the engine.
func _send(event: InputEvent) -> void:
	Input.parse_input_event(event)
	Input.flush_buffered_events()


func _click(at: Vector2) -> void:
	var m := InputEventMouseMotion.new()
	m.position = at
	m.global_position = at
	_send(m)
	await process_frame
	for pressed: bool in [true, false]:
		var b := InputEventMouseButton.new()
		b.button_index = MOUSE_BUTTON_LEFT
		b.pressed = pressed
		b.button_mask = MOUSE_BUTTON_MASK_LEFT if pressed else 0
		b.position = at
		b.global_position = at
		_send(b)
		await process_frame
	for k in 3:
		await process_frame


func _body() -> void:
	if not WindowRun.start(self):
		for s in SECTIONS:
			run.not_run(s, "no window")
		return
	if _arg("world-file") == "":
		for s in SECTIONS:
			run.not_run(s, "give --world=real --world-file=<real-world.json>")
		return
	await process_frame
	root.size = Vector2i(1440, 900)
	main = (load("res://main.tscn") as PackedScene).instantiate()
	root.add_child(main)
	await Until.done(self, func() -> bool: return main.player != null and main.loader.is_loaded() and not main.above.active and main._teleports.is_empty() or main._place_failure != "", 240.0)
	if main.player == null or main._place_failure != "":
		_fail("the game did not start: %s" % main._place_failure)
		return
	for k in 30:
		await physics_frame
	Input.mouse_mode = Input.MOUSE_MODE_VISIBLE
	# The middle of the world's view.
	var view: Rect2 = main.view.get_global_rect()
	var at := view.get_center()
	await _click(at)
	report.world_click = {"view": view, "at": at, "mode": Input.mouse_mode}
	if Input.mouse_mode != Input.MOUSE_MODE_CAPTURED:
		_fail("world_click: a click at %s in the world's view %s left the mouse %d, not captured" % [at, view, Input.mouse_mode])
		for s in ["look", "esc"]:
			run.not_run(s, "the mouse was not captured")
		return
	run.done("world_click")
	# The mouse moved 100 units to the right: the walking camera turns.
	var rig: Node3D = main.player.camera_rig
	var yaw := rig.rotation.y
	var m := InputEventMouseMotion.new()
	m.relative = Vector2(100.0, 0.0)
	m.position = at
	m.global_position = at
	_send(m)
	for k in 3:
		await process_frame
	var turned := rig.rotation.y - yaw
	var want: float = -100.0 * float(rig.get("look_sensitivity"))
	report.look = {"turned": turned, "want": want}
	if absf(turned - want) > absf(want) * 0.05:
		_fail("look: 100 units of mouse movement turned the camera %.4f rad, not %.4f" % [turned, want])
	run.done("look")
	var esc := InputEventKey.new()
	esc.keycode = KEY_ESCAPE
	esc.physical_keycode = KEY_ESCAPE
	esc.pressed = true
	if main.ui.indicator.visible:
		_fail("camera command visible at startup")
	_send(esc)
	await process_frame
	var freed := Input.mouse_mode
	report.esc = {"freed": freed}
	if freed != Input.MOUSE_MODE_VISIBLE:
		_fail("esc: Esc left the mouse %d, not free" % freed)
	var menu: Node = main.ui.get_node_or_null("PauseMenu")
	if not paused or menu == null or not menu.visible:
		_fail("Esc did not pause and open the menu")
	else:
		menu.find_child("Debug", true, false).pressed.emit()
		menu.find_child("CameraCommand", true, false).button_pressed = true
		var states: Button = menu.find_child("Tilestates", true, false)
		states.button_pressed = true
		if not states.button_pressed or not main.loader.state_view:
			_fail("Tile states must show its active checkmark when it opens the overlay")
		main.set_unknown_ground(Color("123456"))
		var colors: Button = menu.find_child("Falsecolors", true, false)
		colors.button_pressed = true
		colors.button_pressed = false
		if main.unknown_ground != Color("123456") or not "--unknown-ground=123456" in main.drawing_args():
			_fail("False colors lost the explicit ground override")
		_send(esc)
		await process_frame
		if not paused or not main.ui.indicator.visible:
			_fail("Debug selection or Back failed")
		_send(esc)
		await process_frame
		if paused or menu.visible or Input.mouse_mode != Input.MOUSE_MODE_CAPTURED:
			_fail("Resume did not restore play and mouse capture")
	run.done("esc")
