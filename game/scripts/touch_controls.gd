class_name TouchControls
extends Control
## On-screen controls for a touch screen (pattern ported from the owner's
## game; drawn here, no textures). They press the same input actions the keys
## do, so the player, the cars and main.gd read them unchanged:
##
## - The stick (bottom left) presses move_forward / move_back / move_left /
##   move_right with the stick's strength (WASD). In a car its value is taken
##   to the square, so a corner is full throttle and full lock, as W+D.
## - RISE (bottom right) holds jetpack and handbrake (both Space); in a car it
##   reads BRAKE.
## - RUN (left of RISE) holds run (Shift); hidden in a car.
## - The context button above RISE: on the ground beside a car (main's F
##   reach) it shows DRIVE and in a car GET OUT; a tap there is one press of
##   enter_exit (F), sent as an InputEventAction so main's _unhandled_input
##   sees it as it sees the key. In the air (off the ground 0.15 s) it shows
##   DROP: holding it holds fast_drop (C). Hidden otherwise.
## - JET+ and JET- (small, above RUN; on foot only) step the jetpack's speed
##   up and down (PlayerController.step_jetpack, as E and Q).
## - A finger anywhere else turns the on-foot camera (the chase camera in a
##   car follows by itself). A tap on the debug text collapses or expands it.
##
## Laid out inside the page's safe area (notch, home indicator), which the web
## shell reports (window.whSafeArea); natively the whole view.

## Off the ground this long (s) before DROP shows, so a kerb doesn't flash it.
const AIR_SHOW_S := 0.15
## Look turn per viewport pixel dragged (radians).
const LOOK_RAD_PER_PX := 0.0035
const STICK_RADIUS := 100.0
## The stick's touch area: a little more than drawn.
const STICK_TOUCH := STICK_RADIUS + 20.0
const STICK_REACH := 90.0
const BUTTON_RADIUS := 48.0
## Touch area of a button: a little more than drawn.
const HIT_RADIUS := 60.0
const IDLE := Color(0.95, 0.95, 0.95, 0.85)
const ACTIVE := Color(0.0, 0.76, 1.0, 0.95)
const BACKING := Color(0.02, 0.06, 0.09, 0.55)
const MOVE_ACTIONS := [&"move_forward", &"move_back", &"move_left", &"move_right"]

enum Use { HIDDEN, ENTER, EXIT, DROP }
const USE_LABELS := {Use.ENTER: "DRIVE", Use.EXIT: "GET OUT", Use.DROP: "DROP"}

## main.gd (duck-typed: `player`, `driving`, `_nearest_car()`).
var game: Node
## The developer overlay (DeveloperOverlay, an extension) hands its debug
## text to be laid out here, inside the safe area; a tap on
## the text collapses or expands it (the overlay's `hud_compact`). None
## without it.
var overlay: Node
var hud: Label
## The TINT button (top right) is the developer overlay's (its tuning
## group): drawn and touched only while that is shown (the overlay sets it).
var tint_shown := false
var safe_rect := Rect2()
var use_mode := Use.HIDDEN

var _stick_center := Vector2.ZERO
var _rise_center := Vector2.ZERO
var _run_center := Vector2.ZERO
var _use_center := Vector2.ZERO
## The debug tint toggle (main.gd toggle_tint), top right.
var _tint_center := Vector2.ZERO
const TINT_RADIUS := 30.0
## The jetpack's speed steps (PlayerController.step_jetpack), small buttons
## above RUN: JET+ over JET-.
var _jet_up_center := Vector2.ZERO
var _jet_down_center := Vector2.ZERO
## Space between the where indicator (GameUI.indicator, which asks
## indicator_area) and the touch areas beside it.
const INDICATOR_GAP := 16.0
## The look hint's baseline above the safe area's bottom.
const LOOK_HINT_UP := 14.0
## Finger index per control (-1 none).
var _stick_finger := -1
var _rise_finger := -1
var _run_finger := -1
var _use_finger := -1
var _look_finger := -1
var _look_last := Vector2.ZERO
var _stick_value := Vector2.ZERO
var _pressed_moves := {}
var _air_s := 0.0
var _driving := false
var _safe_css := []
var _since_safe_check := 0.0
var _since_publish := 0.0
var _enter_exit_sends := 0


func _ready() -> void:
	mouse_filter = Control.MOUSE_FILTER_IGNORE
	set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	resized.connect(layout)
	layout()


## Where the where indicator goes while the touch controls are shown (canvas
## units): along the bottom edge, between the stick's touch area and the
## leftmost of the buttons on the right (RUN, the jetpack's above it; BRAKE in a car), its
## bottom just above the look hint ("Drag elsewhere to look", drawn there on
## foot; the same place in a car, so it does not jump). Its height is the
## indicator's own: only the bottom is given.
func indicator_area() -> Rect2:
	var left := _stick_center.x + STICK_TOUCH + INDICATOR_GAP
	var bottom := safe_rect.end.y - LOOK_HINT_UP - ThemeDB.fallback_font.get_ascent(20) - 4.0 - INDICATOR_GAP * 0.5
	# RUN is drawn only on foot; in a car BRAKE (the rise button) is the leftmost.
	var right := (_rise_center if _driving else _run_center).x - HIT_RADIUS - INDICATOR_GAP
	return Rect2(left, bottom, right - left, 0.0)


## Places the controls inside the safe area, at the view's current size.
func layout() -> void:
	release_all()
	safe_rect = Rect2(Vector2.ZERO, size)
	_safe_css = _read_safe_area()
	if _safe_css.size() == 6 and float(_safe_css[4]) > 0.0 and float(_safe_css[5]) > 0.0:
		var css_scale := size / Vector2(float(_safe_css[4]), float(_safe_css[5]))
		var start := Vector2(float(_safe_css[0]), float(_safe_css[1])) * css_scale
		var end := Vector2(float(_safe_css[2]), float(_safe_css[3])) * css_scale
		safe_rect = Rect2(start, size - start - end)
	var end := safe_rect.end
	_stick_center = Vector2(safe_rect.position.x + 30.0 + STICK_RADIUS, end.y - 140.0)
	_rise_center = end - Vector2(100.0, 140.0)
	_run_center = end - Vector2(224.0, 140.0)
	_use_center = end - Vector2(100.0, 290.0)
	_tint_center = Vector2(end.x - 50.0, safe_rect.position.y + 50.0)
	_jet_down_center = _run_center - Vector2(0.0, BUTTON_RADIUS + TINT_RADIUS + 20.0)
	_jet_up_center = _jet_down_center - Vector2(0.0, 2.0 * TINT_RADIUS + 12.0)
	if hud != null:
		hud.position = safe_rect.position + Vector2(12.0, 8.0)
		hud.size = Vector2(minf(safe_rect.size.x - 24.0, 1100.0), 0.0)
	# The debug text re-wrapped for the new size (DeveloperOverlay.set_hud_text).
	if overlay != null:
		overlay.set_hud_text(overlay.hud_source)
	queue_redraw()


## The left edge of the top-right button's touch area (TINT): the debug
## text stays left of it (main.gd hud_width).
func tint_left() -> float:
	return _tint_center.x - TINT_RADIUS - 12.0


## [left, top, right, bottom, innerWidth, innerHeight] in CSS pixels from the
## web shell; empty natively or with another shell.
func _read_safe_area() -> Array:
	if not OS.has_feature("web"):
		return []
	var text := str(JavaScriptBridge.eval("window.whSafeArea ? JSON.stringify(window.whSafeArea()) : '[]'"))
	var parsed: Variant = JSON.parse_string(text)
	return parsed if parsed is Array else []


func _input(event: InputEvent) -> void:
	if not is_visible_in_tree():
		return
	if handle_event(event):
		get_viewport().set_input_as_handled()


## Routes one touch event to the controls; true when it was a touch (all
## touches belong to the controls or the look while they are shown).
func handle_event(event: InputEvent) -> bool:
	var touch := event as InputEventScreenTouch
	if touch != null:
		if touch.pressed and not touch.canceled:
			_press(touch.index, touch.position)
		else:
			_lift(touch.index)
		return true
	var drag := event as InputEventScreenDrag
	if drag != null:
		if drag.index == _stick_finger:
			var offset := drag.position - _stick_center
			_stick_value = offset.limit_length(STICK_REACH) / STICK_REACH
			queue_redraw()
		elif drag.index == _look_finger:
			var moved := drag.position - _look_last
			_look_last = drag.position
			_look(moved)
		return true
	return false


func _press(index: int, at: Vector2) -> void:
	if use_mode != Use.HIDDEN and at.distance_to(_use_center) <= HIT_RADIUS:
		if _use_finger == -1:
			_use_finger = index
			if use_mode == Use.DROP:
				Input.action_press(&"fast_drop")
			else:
				# One tap is one F press; deferred out of input dispatch.
				_send_enter_exit.call_deferred()
		queue_redraw()
		return
	if at.distance_to(_rise_center) <= HIT_RADIUS:
		if _rise_finger == -1:
			_rise_finger = index
			Input.action_press(&"jetpack")
			Input.action_press(&"handbrake")
		queue_redraw()
		return
	if not _driving and (at.distance_to(_jet_up_center) <= TINT_RADIUS + 6.0 or at.distance_to(_jet_down_center) <= TINT_RADIUS + 6.0):
		if game != null and game.player != null:
			game.player.step_jetpack(1 if at.distance_to(_jet_up_center) < at.distance_to(_jet_down_center) else -1)
		queue_redraw()
		return
	if not _driving and at.distance_to(_run_center) <= HIT_RADIUS:
		if _run_finger == -1:
			_run_finger = index
			Input.action_press(&"run")
		queue_redraw()
		return
	if at.distance_to(_stick_center) <= STICK_TOUCH:
		if _stick_finger == -1:
			_stick_finger = index
			_stick_value = (at - _stick_center).limit_length(STICK_REACH) / STICK_REACH
		queue_redraw()
		return
	if tint_shown and at.distance_to(_tint_center) <= TINT_RADIUS + 12.0 and game != null and game.has_method("toggle_tint"):
		game.toggle_tint.call_deferred()
		queue_redraw.call_deferred()
		return
	if hud != null and hud.is_visible_in_tree() and hud.get_global_rect().has_point(at) and overlay != null:
		overlay.hud_compact = not overlay.hud_compact
		return
	if _look_finger == -1:
		_look_finger = index
		_look_last = at


func _lift(index: int) -> void:
	if index == _use_finger:
		_use_finger = -1
		if Input.is_action_pressed(&"fast_drop"):
			Input.action_release(&"fast_drop")
	if index == _rise_finger:
		_rise_finger = -1
		Input.action_release(&"jetpack")
		Input.action_release(&"handbrake")
	if index == _run_finger:
		_run_finger = -1
		Input.action_release(&"run")
	if index == _stick_finger:
		_stick_finger = -1
		_stick_value = Vector2.ZERO
		_apply_stick()
	if index == _look_finger:
		_look_finger = -1
	queue_redraw()


func _send_enter_exit() -> void:
	_enter_exit_sends += 1
	for pressed in [true, false]:
		var action := InputEventAction.new()
		action.action = &"enter_exit"
		action.pressed = pressed
		Input.parse_input_event(action)


func _look(moved: Vector2) -> void:
	if _driving or game == null or game.player == null:
		return
	var rig: Variant = game.player.camera_rig
	if rig != null:
		rig.apply_look_delta(moved * (LOOK_RAD_PER_PX / rig.look_sensitivity))


## The stick's value as move-action strengths: on foot as it is (get_vector
## applies the actions' deadzone), in a car past a small deadzone and taken to
## the square.
func _apply_stick() -> void:
	var value := _stick_value
	if _driving:
		var strength := value.length()
		value = Vector2.ZERO if strength <= 0.12 else value.normalized() * ((strength - 0.12) / 0.88)
		if not value.is_zero_approx():
			value *= value.length() / maxf(absf(value.x), absf(value.y))
	var strengths := {&"move_forward": maxf(0.0, -value.y), &"move_back": maxf(0.0, value.y),
		&"move_left": maxf(0.0, -value.x), &"move_right": maxf(0.0, value.x)}
	for action: StringName in MOVE_ACTIONS:
		var s: float = clampf(strengths[action], 0.0, 1.0)
		if s > 0.0:
			Input.action_press(action, s)
			_pressed_moves[action] = true
		elif _pressed_moves.has(action):
			Input.action_release(action)
			_pressed_moves.erase(action)


func _process(delta: float) -> void:
	if game == null:
		return
	var driving: bool = game.driving != null
	if driving != _driving:
		_driving = driving
		if driving and _run_finger != -1:
			_lift(_run_finger)
		queue_redraw()
	if _stick_finger != -1 or not _pressed_moves.is_empty():
		_apply_stick()
	_update_use(delta)
	_since_safe_check += delta
	if _since_safe_check > 0.5:
		# Turning the phone can change the insets after the resize.
		_since_safe_check = 0.0
		if OS.has_feature("web") and _read_safe_area() != _safe_css:
			layout()
	_since_publish += delta
	if OS.has_feature("web") and _since_publish > 0.1:
		_since_publish = 0.0
		JavaScriptBridge.eval("window.whTouch = " + JSON.stringify(describe()) + ";")


func _update_use(delta: float) -> void:
	var player: Variant = game.player
	var mode := Use.HIDDEN
	if _driving:
		mode = Use.EXIT
	elif player != null:
		_air_s = 0.0 if player.is_on_floor() else _air_s + delta
		if _air_s >= AIR_SHOW_S:
			mode = Use.DROP
		elif game._nearest_car() != null:
			mode = Use.ENTER
	if mode != use_mode:
		if _use_finger != -1:
			_lift(_use_finger)
		use_mode = mode
		queue_redraw()


## Lets go of every finger and every action this layer holds.
func release_all() -> void:
	for finger in [_use_finger, _rise_finger, _run_finger, _stick_finger, _look_finger]:
		if finger != -1:
			_lift(finger)


func _exit_tree() -> void:
	release_all()


func _notification(what: int) -> void:
	if what == NOTIFICATION_VISIBILITY_CHANGED and not is_visible_in_tree():
		release_all()


## Where the controls are (viewport pixels and CSS pixels) and what they show
## and press; the web page reads it as window.whTouch.
func describe() -> Dictionary:
	var css := Vector2.ONE
	if _safe_css.size() == 6 and float(_safe_css[4]) > 0.0:
		css = Vector2(float(_safe_css[4]), float(_safe_css[5])) / size
	var at := func(point: Vector2) -> Array: return [snappedf(point.x * css.x, 0.1), snappedf(point.y * css.y, 0.1)]
	var state := {
		"view": [size.x, size.y], "css_per_px": [css.x, css.y],
		"safe_css": [safe_rect.position.x * css.x, safe_rect.position.y * css.y, safe_rect.end.x * css.x, safe_rect.end.y * css.y],
		"stick": at.call(_stick_center), "stick_reach": STICK_REACH * css.x,
		"rise": at.call(_rise_center), "run": at.call(_run_center), "use": at.call(_use_center), "tint": at.call(_tint_center),
		"jet_up": at.call(_jet_up_center), "jet_down": at.call(_jet_down_center),
		"hud": [hud.position.x * css.x, hud.position.y * css.y, hud.get_rect().end.x * css.x, hud.get_rect().end.y * css.y] if hud != null else [],
		"use_mode": str(Use.keys()[use_mode]).to_lower(), "rise_label": "BRAKE" if _driving else "RISE",
		"run_visible": not _driving, "look_hint": not _driving, "driving": _driving,
		"stick_value": [_stick_value.x, _stick_value.y], "enter_exit_sends": _enter_exit_sends,
		"actions": {}, "player": [], "camera_yaw": 0.0, "car_speed": 0.0, "fps": Engine.get_frames_per_second(),
	}
	for action in MOVE_ACTIONS + [&"run", &"jetpack", &"handbrake", &"fast_drop"]:
		state.actions[action] = snappedf(Input.get_action_strength(action), 0.01)
	if game != null and game.player != null:
		var p: Vector3 = game.player.global_position
		state.player = [p.x, p.y, p.z]
		if game.player.camera_rig != null:
			state.camera_yaw = game.player.camera_rig.rotation.y
	if game != null and game.driving != null:
		var b: Vector3 = game.driving.body.global_position
		state.car = [b.x, b.y, b.z]
		state.car_speed = game.driving.forward_speed()
	return state


## The rectangles drawn and touched now (viewport pixels), by name: each
## button's disc (its touch area where larger) and the label under it, the
## stick's disc, the look hint (indicator_test's layout section checks the
## indicator against them).
func control_rects() -> Dictionary:
	var font := ThemeDB.fallback_font
	var disc := func(center: Vector2, radius: float) -> Rect2: return Rect2(center - Vector2(radius, radius), Vector2(2.0 * radius, 2.0 * radius))
	var label := func(center_bottom: Vector2, text: String) -> Rect2:
		var s := font.get_string_size(text, HORIZONTAL_ALIGNMENT_LEFT, -1, 20)
		return Rect2(center_bottom - Vector2(s.x * 0.5 + 4.0, font.get_ascent(20) + 4.0), s + Vector2(8.0, 8.0))
	var out := {
		"stick": disc.call(_stick_center, STICK_TOUCH), "stick_label": label.call(_stick_center + Vector2(0.0, STICK_RADIUS + 26.0), "DRIVE / STEER"),
		"rise": disc.call(_rise_center, HIT_RADIUS), "rise_label": label.call(_rise_center + Vector2(0.0, BUTTON_RADIUS + 26.0), "BRAKE"),
		"run": disc.call(_run_center, HIT_RADIUS), "run_label": label.call(_run_center + Vector2(0.0, BUTTON_RADIUS + 26.0), "RUN"),
		"use": disc.call(_use_center, HIT_RADIUS), "use_label": label.call(_use_center + Vector2(0.0, BUTTON_RADIUS + 26.0), "GET OUT"),
		"tint": disc.call(_tint_center, TINT_RADIUS + 12.0),
		"jet_up": disc.call(_jet_up_center, TINT_RADIUS + 6.0), "jet_down": disc.call(_jet_down_center, TINT_RADIUS + 6.0),
		"look_hint": label.call(Vector2(safe_rect.get_center().x, safe_rect.end.y - LOOK_HINT_UP), "Drag elsewhere to look"),
	}
	# RUN and the jetpack's steps are drawn on foot only.
	if _driving:
		for gone in ["run", "run_label", "jet_up", "jet_down"]:
			out.erase(gone)
	return out


func _draw() -> void:
	var font := ThemeDB.fallback_font
	# Stick: a dark disc, its reach ring and the knob where the thumb is.
	draw_circle(_stick_center, STICK_RADIUS, BACKING)
	draw_arc(_stick_center, STICK_REACH, 0.0, TAU, 64, Color(0.75, 0.9, 0.95, 0.75), 2.0, true)
	var knob := _stick_center + _stick_value * STICK_REACH
	draw_circle(knob, 30.0, ACTIVE if _stick_finger != -1 else Color(0.85, 0.92, 0.95, 0.8))
	_label(font, _stick_center + Vector2(0.0, STICK_RADIUS + 26.0), "MOVE" if not _driving else "DRIVE / STEER")
	_button(_rise_center, _rise_finger != -1, "BRAKE" if _driving else "RISE", "brake" if _driving else "up")
	if not _driving:
		_button(_run_center, _run_finger != -1, "RUN", "run")
		for spec: Array in [[_jet_up_center, "JET+"], [_jet_down_center, "JET-"]]:
			draw_circle(spec[0], TINT_RADIUS, BACKING)
			draw_arc(spec[0], TINT_RADIUS - 2.0, 0.0, TAU, 32, IDLE, 3.0, true)
			draw_string(font, spec[0] + Vector2(-TINT_RADIUS, 6.0), spec[1], HORIZONTAL_ALIGNMENT_CENTER, 2.0 * TINT_RADIUS, 16, Color.WHITE)
		_label(font, Vector2(safe_rect.get_center().x, safe_rect.end.y - LOOK_HINT_UP), "Drag elsewhere to look")
	if use_mode != Use.HIDDEN:
		_button(_use_center, _use_finger != -1, USE_LABELS[use_mode], "down" if use_mode == Use.DROP else "car")
	if not tint_shown:
		return
	var tinted: bool = game != null and "loader" in game and game.loader != null and game.loader.tint
	draw_circle(_tint_center, TINT_RADIUS, BACKING)
	draw_arc(_tint_center, TINT_RADIUS - 2.0, 0.0, TAU, 32, ACTIVE if tinted else IDLE, 3.0, true)
	draw_string(font, _tint_center + Vector2(-TINT_RADIUS, 6.0), "TINT", HORIZONTAL_ALIGNMENT_CENTER, 2.0 * TINT_RADIUS, 16, ACTIVE if tinted else Color.WHITE)


func _label(font: Font, center_bottom: Vector2, text: String) -> void:
	draw_string_outline(font, center_bottom - Vector2(150.0, 0.0), text, HORIZONTAL_ALIGNMENT_CENTER, 300.0, 20, 4, Color(0, 0, 0, 0.7))
	draw_string(font, center_bottom - Vector2(150.0, 0.0), text, HORIZONTAL_ALIGNMENT_CENTER, 300.0, 20, Color.WHITE)


func _button(center: Vector2, touched: bool, text: String, glyph: String) -> void:
	var tint := ACTIVE if touched else IDLE
	draw_circle(center, BUTTON_RADIUS, BACKING)
	draw_arc(center, BUTTON_RADIUS - 2.0, 0.0, TAU, 48, tint, 4.0, true)
	match glyph:
		"up":
			draw_colored_polygon(PackedVector2Array([center + Vector2(0, -22), center + Vector2(20, 4), center + Vector2(-20, 4)]), tint)
			draw_rect(Rect2(center + Vector2(-7, 4), Vector2(14, 16)), tint)
		"down":
			draw_colored_polygon(PackedVector2Array([center + Vector2(0, 22), center + Vector2(20, -4), center + Vector2(-20, -4)]), tint)
			draw_rect(Rect2(center + Vector2(-7, -20), Vector2(14, 16)), tint)
		"run":
			for k in 2:
				var o := center + Vector2(-12 + k * 16, 0)
				draw_polyline(PackedVector2Array([o + Vector2(-8, -16), o + Vector2(8, 0), o + Vector2(-8, 16)]), tint, 5.0, true)
		"car":
			draw_rect(Rect2(center + Vector2(-24, -4), Vector2(48, 14)), tint)
			draw_colored_polygon(PackedVector2Array([center + Vector2(-14, -4), center + Vector2(-8, -16), center + Vector2(10, -16), center + Vector2(16, -4)]), tint)
			draw_circle(center + Vector2(-13, 12), 6.0, BACKING)
			draw_circle(center + Vector2(13, 12), 6.0, BACKING)
			draw_circle(center + Vector2(-13, 12), 4.0, tint)
			draw_circle(center + Vector2(13, 12), 4.0, tint)
		"brake":
			draw_arc(center, 18.0, 0.0, TAU, 32, tint, 4.0, true)
			draw_string(ThemeDB.fallback_font, center + Vector2(-30, 8), "P", HORIZONTAL_ALIGNMENT_CENTER, 60.0, 24, tint)
	_label(ThemeDB.fallback_font, center + Vector2(0.0, BUTTON_RADIUS + 26.0), text)
