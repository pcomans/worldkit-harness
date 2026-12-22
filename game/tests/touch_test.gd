extends SceneTree
## The touch layer presses the same input actions as the keys: the stick the
## move actions (on foot as Input.get_vector reads them, in a car as main.gd's
## get_axis reads them, a corner full throttle and lock), RISE jetpack and
## handbrake, RUN run, the context button one enter_exit press (F, as an
## InputEventAction main's _unhandled_input sees) or, in the air, fast_drop
## held; a drag elsewhere turns the on-foot camera. No cell needed:
##
##   godot --headless --path game --script res://tests/touch_test.gd
##
## Exit 1 when a check fails, a script error happens or the checks do not
## all run (tests/support/test_run.gd).

const TestRun := preload("res://tests/support/test_run.gd")

var failures := PackedStringArray()
var checks := 0
var run: TestRun


class FakeGame extends Node:
	var player: Variant = null
	var driving: Variant = null
	var hud_compact := false
	var near_car: Variant = null
	var enter_exit_presses := 0

	func _nearest_car() -> Variant:
		return near_car

	func _unhandled_input(event: InputEvent) -> void:
		if event.is_action_pressed("enter_exit"):
			enter_exit_presses += 1


class FakePlayer extends Node3D:
	var on_floor := true
	var camera_rig: Variant = null

	func is_on_floor() -> bool:
		return on_floor


class FakeRig extends Node3D:
	var look_sensitivity := 0.003
	var turned := Vector2.ZERO

	func apply_look_delta(relative: Vector2) -> void:
		turned += relative


func _initialize() -> void:
	run = TestRun.start("touch_test", ["touch"], self, func() -> PackedStringArray: return failures, 30.0) as TestRun
	PlayerController.make_inputs()
	run.main.call_deferred(_run)


func _touch(t: TouchControls, index: int, at: Vector2, pressed: bool) -> void:
	var e := InputEventScreenTouch.new()
	e.index = index
	e.position = at
	e.pressed = pressed
	t.handle_event(e)


func _drag(t: TouchControls, index: int, at: Vector2) -> void:
	var e := InputEventScreenDrag.new()
	e.index = index
	e.position = at
	t.handle_event(e)


func _check(name: String, ok: bool, detail: Variant = "") -> void:
	checks += 1
	print("%s %s %s" % ["ok  " if ok else "FAIL", name, detail])
	if not ok:
		failures.append(name)


func _frames(n: int) -> void:
	for i in n:
		await process_frame


func _run() -> void:
	var game := FakeGame.new()
	root.add_child(game)
	var player := FakePlayer.new()
	var rig := FakeRig.new()
	player.camera_rig = rig
	player.add_child(rig)
	game.add_child(player)
	game.player = player
	var t := TouchControls.new()
	t.game = game
	root.add_child(t)
	await _frames(2)
	print("view %s" % t.size)
	var stick: Vector2 = t._stick_center
	var reach := TouchControls.STICK_REACH

	# On foot: stick up-right, as W+D.
	_touch(t, 0, stick, true)
	_drag(t, 0, stick + Vector2(0.0, -reach))
	await _frames(1)
	var v := Input.get_vector("move_left", "move_right", "move_forward", "move_back")
	_check("stick up = move_forward", v.is_equal_approx(Vector2(0, -1)) and Input.is_action_pressed("move_forward"), v)
	_drag(t, 0, stick + Vector2(reach, 0.0) * 0.5)
	await _frames(1)
	v = Input.get_vector("move_left", "move_right", "move_forward", "move_back")
	_check("stick half right = move_right, scaled past the deadzone", v.y == 0.0 and v.x > 0.3 and v.x < 0.5 and not Input.is_action_pressed("move_forward"), v)
	_touch(t, 0, stick, false)
	await _frames(1)
	v = Input.get_vector("move_left", "move_right", "move_forward", "move_back")
	var none_pressed := true
	for a in TouchControls.MOVE_ACTIONS:
		none_pressed = none_pressed and not Input.is_action_pressed(a)
	_check("stick released = no move", v == Vector2.ZERO and none_pressed, v)

	# RISE and RUN.
	_touch(t, 1, t._rise_center, true)
	_check("RISE = jetpack (and handbrake)", Input.is_action_pressed("jetpack") and Input.is_action_pressed("handbrake"))
	_touch(t, 1, t._rise_center, false)
	_check("RISE released", not Input.is_action_pressed("jetpack") and not Input.is_action_pressed("handbrake"))
	_touch(t, 2, t._run_center, true)
	_check("RUN = run", Input.is_action_pressed("run"))
	_touch(t, 2, t._run_center, false)
	_check("RUN released", not Input.is_action_pressed("run"))

	# Look: a drag away from the controls turns the camera; one over the stick doesn't.
	_touch(t, 3, Vector2(900, 300), true)
	_drag(t, 3, Vector2(960, 280))
	_touch(t, 3, Vector2(960, 280), false)
	_check("drag elsewhere turns the camera", rig.turned.x > 0.0 and rig.turned.y < 0.0, rig.turned)

	var car_near := Node.new()
	game.add_child(car_near)
	# Context button: hidden with no car near, DRIVE beside one, a tap = one F.
	await _frames(1)
	_check("context hidden with no car near", t.use_mode == TouchControls.Use.HIDDEN)
	game.near_car = car_near

	await _frames(1)
	_check("context DRIVE beside a car", t.use_mode == TouchControls.Use.ENTER)
	_touch(t, 4, t._use_center, true)
	await _frames(2)
	_touch(t, 4, t._use_center, false)
	await _frames(2)
	_check("DRIVE tap = one enter_exit press", game.enter_exit_presses == 1 and not Input.is_action_pressed("enter_exit"), game.enter_exit_presses)

	# In a car: GET OUT, the stick drives and steers as main.gd reads it, RISE brakes, RUN gone.
	var car := Node3D.new()
	game.driving = car
	await _frames(1)
	_check("context GET OUT in a car", t.use_mode == TouchControls.Use.EXIT)
	_touch(t, 5, stick, true)
	_drag(t, 5, stick + Vector2(reach, -reach) * 0.7071)
	await _frames(1)
	var drive := Input.get_axis("move_back", "move_forward")
	var steer := Input.get_axis("move_left", "move_right")
	_check("car: stick up-right corner = full throttle, full lock", absf(drive - 1.0) < 0.001 and absf(steer - 1.0) < 0.001, [drive, steer])
	_drag(t, 5, stick + Vector2(0.0, reach))
	await _frames(1)
	drive = Input.get_axis("move_back", "move_forward")
	_check("car: stick down = reverse", is_equal_approx(drive, -1.0), drive)
	_touch(t, 5, stick, false)
	await _frames(1)
	_check("car: stick released = coast", Input.get_axis("move_back", "move_forward") == 0.0)
	_touch(t, 6, t._rise_center, true)
	_check("car: BRAKE = handbrake", Input.is_action_pressed("handbrake"))
	_touch(t, 6, t._rise_center, false)
	_touch(t, 7, t._run_center, true)
	_check("car: RUN hidden, no run", not Input.is_action_pressed("run"))
	_touch(t, 7, t._run_center, false)
	var turned := rig.turned
	_touch(t, 8, Vector2(900, 300), true)
	_drag(t, 8, Vector2(1000, 300))
	_touch(t, 8, Vector2(1000, 300), false)
	_check("car: no on-foot look", rig.turned == turned)
	_touch(t, 9, t._use_center, true)
	await _frames(2)
	_touch(t, 9, t._use_center, false)
	await _frames(1)
	_check("GET OUT tap = one more enter_exit press", game.enter_exit_presses == 2, game.enter_exit_presses)

	# In the air: DROP holds fast_drop while held.
	game.driving = null
	game.near_car = null
	player.on_floor = false
	await create_timer(0.3).timeout
	_check("context DROP in the air", t.use_mode == TouchControls.Use.DROP)
	_touch(t, 10, t._use_center, true)
	_check("DROP held = fast_drop", Input.is_action_pressed("fast_drop"))
	player.on_floor = true
	await _frames(2)
	_check("landing hides DROP and lets go of fast_drop", t.use_mode == TouchControls.Use.HIDDEN and not Input.is_action_pressed("fast_drop"))
	_touch(t, 10, t._use_center, false)
	_check("no F press from DROP", game.enter_exit_presses == 2)

	# A real key still works alongside (the layer only presses what it holds).
	var key := InputEventKey.new()
	key.physical_keycode = KEY_W
	key.pressed = true
	Input.parse_input_event(key)
	await _frames(1)
	_check("keyboard W still reads move_forward", Input.is_action_pressed("move_forward"))
	key = key.duplicate()
	key.pressed = false
	Input.parse_input_event(key)

	t.queue_free()
	game.queue_free()
	await _frames(1)
	print("TOUCH %d checks, %d failed" % [checks, failures.size()])
	run.done("touch")
