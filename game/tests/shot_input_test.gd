extends SceneTree
## A shot takes no keyboard or mouse input (ViewShot.hold_input; main.gd),
## headless:
##   Godot --headless --path game --script res://tests/shot_input_test.gd
##   Godot --headless --path game --script res://tests/shot_input_test.gd -- --slice=<dir> --view=<a view in it> --shot=<file.png>
## Without arguments, no data: a key, a click, a mouse movement and an action
## (as the touch buttons send) pushed into the window's viewport, and a key
## through Input as the window would send it, reach a node's _input and
## _unhandled_input when input is not held and none of them while it is.
## With a shot's arguments (any built slice; nothing is saved, and the test
## stops before the picture): the game in shot mode, as soon as it starts,
## holds input, and the keys that change the drawing (O all level 0, L the
## level tint, P the hole view, [ the draw distance), each sent once,
## and a click (it captures the mouse) change nothing. And `--give-focus-to=`
## takes a bundle id only (anything else skipped, the shot going on), and
## headless nothing is handed back. Exits 1
## when a check fails, a script error happens or a section does not run
## (tests/support/test_run.gd): held, focus, and with a shot's arguments
## shot_mode.

const TestRun := preload("res://tests/support/test_run.gd")

var failures: PackedStringArray = []
var run: TestRun


class Counter extends Node:
	var seen := 0
	var unhandled := 0

	func _input(_event: InputEvent) -> void:
		seen += 1

	func _unhandled_input(_event: InputEvent) -> void:
		unhandled += 1


func _key(code: Key) -> InputEventKey:
	var key := InputEventKey.new()
	key.physical_keycode = code
	key.keycode = code
	key.pressed = true
	return key


func _events() -> Array[InputEvent]:
	var click := InputEventMouseButton.new()
	click.button_index = MOUSE_BUTTON_LEFT
	click.pressed = true
	var motion := InputEventMouseMotion.new()
	motion.relative = Vector2(40, 10)
	var action := InputEventAction.new()
	action.action = &"ui_accept"
	action.pressed = true
	return [_key(KEY_O), click, motion, action]


func _initialize() -> void:
	var shot := Array(OS.get_cmdline_user_args()).any(func(arg: String) -> bool: return arg.begins_with("--view=") or arg.begins_with("--top="))
	run = TestRun.start("shot_input_test", ["held", "focus"] + (["shot_mode"] if shot else []), self, func() -> PackedStringArray: return failures, 60.0) as TestRun
	run.main(_run.bind(shot))


func _run(shot: bool) -> void:
	var counter := Counter.new()
	root.add_child(counter)
	await process_frame
	for event in _events():
		root.push_input(event)
	Input.parse_input_event(_key(KEY_L))
	await process_frame
	if counter.seen != 5 or counter.unhandled != 5:
		failures.append("not held: %d of 5 events seen, %d unhandled" % [counter.seen, counter.unhandled])
	ViewShot.hold_input(root, true)
	for event in _events():
		root.push_input(event)
	Input.parse_input_event(_key(KEY_P))
	await process_frame
	if counter.seen != 5 or counter.unhandled != 5:
		failures.append("held: %d events seen past it, %d unhandled" % [counter.seen - 5, counter.unhandled - 5])
	ViewShot.hold_input(root, false)
	root.push_input(_key(KEY_O))
	if counter.seen != 6:
		failures.append("let go: a key not seen again")
	counter.queue_free()
	run.done("held")
	# The app to hand the focus back to: a bundle id only, anything else
	# skipped without failing the shot; never handed without a window
	# (headless).
	var base := PackedStringArray(["--view=lat=1,lon=2,ground=3,heading=4,pitch=-5,hfov=60", "--shot=/tmp/x.png"])
	var good := ViewShot.from_args(base + PackedStringArray(["--give-focus-to=org.example.app"]))
	if good.error != "" or good.focus_back_to != "org.example.app":
		failures.append("--give-focus-to=org.example.app: %s" % good.error)
	# Not a bundle id: not taken, said, and the shot still goes on.
	for odd: String in ["x; rm -rf", "org.example.my_app", ""]:
		var skipped := ViewShot.from_args(base + PackedStringArray(["--give-focus-to=" + odd]))
		if skipped.error != "":
			failures.append("--give-focus-to=%s failed the shot: %s" % [odd, skipped.error])
		if skipped.focus_back_to != "" or skipped.focus_skipped == "":
			failures.append("--give-focus-to=%s taken, or its skipping not said" % odd)
	if good.hand_back_focus(root) or good.focus_handed != 0:
		failures.append("focus handed back without a window")
	run.done("focus")
	if shot:
		await _main_in_shot_mode()
	print("shot input: %s" % ("ok" if failures.is_empty() else "%d failures" % failures.size()))


## The game itself, started with the shot's arguments: input held from its
## first frame, and the drawing toggles and the mouse untouched by keys.
func _main_in_shot_mode() -> void:
	var main: Node = (load("res://main.tscn") as PackedScene).instantiate()
	root.add_child(main)
	await process_frame
	if not root.gui_disable_input:
		failures.append("shot mode: input not held")
	var loader: Node = main.get("loader")
	if loader == null:
		failures.append("shot mode: no loader (is --slice= a built slice?)")
		return
	var before := [loader.get("tint"), main.get("pink"), loader.get("draw_m"), Input.mouse_mode]
	# Each key once (twice would toggle back): some pushed into the window's
	# viewport, some through Input as the window sends them.
	for code: Key in [KEY_O, KEY_P, KEY_BRACKETLEFT]:
		root.push_input(_key(code))
	for code: Key in [KEY_L]:
		Input.parse_input_event(_key(code))
	var click := InputEventMouseButton.new()
	click.button_index = MOUSE_BUTTON_LEFT
	click.pressed = true
	root.push_input(click)
	await process_frame
	await process_frame
	var after := [loader.get("tint"), main.get("pink"), loader.get("draw_m"), Input.mouse_mode]
	if after != before:
		failures.append("shot mode: keys changed the drawing: %s -> %s" % [before, after])
	run.done("shot_mode")
