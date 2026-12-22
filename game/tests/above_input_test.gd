extends SceneTree
## The view from above under streams of input as a trackpad, a Magic Mouse,
## a wheel and a pinch send them (docs/HOST.md, camera), headless on the real
## world: hundreds of small events each, pushed into the window as the
## platform's input arrives (Viewport.push_input, AboveCamera._unhandled_input).
## The zoom follows each event's delta (proportional), keeps the ground under
## the pointer under it, and stays within MIN_M and all of the bounds in view;
## the point looked at stays within the supported latitude band;
## and the game never stops.
##
##   node tools/godot-test.mjs -- --headless --fixed-fps 60 --path game --script res://tests/above_input_test.gd -- \
##     --world=real --world-file=<real-world.json> --draw=3000
##
## Sections:
## - wheel: a stream of 400 wheel events of decaying factor (a fling's
##   momentum: out to the farthest, no farther), then 100 of factor 0.05
##   in: the distance by exactly ZOOM_PER_NOTCH^-5.
## - scroll: 500 two-finger scroll events (pan gestures, both ways), then 50
##   of vertical delta 0.1: by ZOOM_PER_NOTCH^5; horizontal deltas zoom and
##   pan nothing.
## - pinch: 300 magnify events in (to MIN_M, no nearer) and 300 out (to the
##   farthest).
## - cursor: a zoom at a pixel off the middle keeps the ground under it there.
## - drag: 500 drag motions: the point looked at past the local fit, no tap.
## - edges: the view at each corner of the bounds, the wheel in and out at
##   each corner and edge of the view (the zoom round the pointer pulls the
##   point looked at beyond the fit): it stays inside the latitude band.
## - flood: 3,000 events drawn by a seeded generator (wheel, two-finger
##   scroll, pinch, drag), tiny to huge deltas, anywhere in the view: the
##   distance in range, the target inside the latitude band in every frame,
##   the game going on.
## - bounds: the zoom box holds the pin with
##   5 km round them (the stated margin, a literal here).

const TestRun := preload("res://tests/support/test_run.gd")
const Until := preload("res://tests/support/until.gd")
const SECTIONS := ["wheel", "scroll", "pinch", "cursor", "drag", "edges", "flood", "bounds"]
## The margin the bounds keep round the data and the pin (docs/HOST.md).
const MARGIN_M := 5000.0

var failures := PackedStringArray()
var run: TestRun
var report := {}
var main: Node
var above: AboveCamera
## Every frame: frames out of bounds.
var watch := {"out": [], "far": []}


func _initialize() -> void:
	run = TestRun.start("above_input_test", SECTIONS, self, func() -> PackedStringArray: return failures, 900.0) as TestRun
	run.main(_body, func() -> void: print("ABOVE_INPUT " + JSON.stringify(report)))


func _fail(text: String) -> void:
	failures.append(text)
	printerr("FAIL " + text)


func _frames(n: int) -> void:
	for k in n:
		await process_frame


func _body() -> void:
	if EarthLoader.world_from_run() != "real":
		for s in SECTIONS:
			run.not_run(s, "give --world=real --world-file=<real-world.json>")
		return
	main = (load("res://main.tscn") as PackedScene).instantiate()
	root.add_child(main)
	var up := await Until.done(self, func() -> bool: return main.player != null and main.loader.is_loaded() or main._place_failure != "", 600.0)
	if main.player == null or main._place_failure != "":
		_fail("the game did not start: %s (%s)" % [main._place_failure, up])
		return
	above = main.above
	if above.enter() != "":
		_fail("the camera from above refused")
		return
	await _frames(30)
	process_frame.connect(_watch)
	report.start = {"bounds": [above.bounds.position, above.bounds.size], "max_distance": above.max_distance, "distance": above.distance, "view": _view_size()}
	await _wheel()
	await _scroll()
	await _pinch()
	await _cursor()
	await _drag()
	await _edges()
	await _flood()
	_bounds()
	process_frame.disconnect(_watch)


func _view_size() -> Vector2:
	return above.get_viewport().get_visible_rect().size


func _middle() -> Vector2:
	return _view_size() * 0.5


func _in_band() -> bool:
	return above.target.is_finite() and main.loader.edge_distance(above.target.x, above.target.z) >= 0.0


func _watch() -> void:
	if not _in_band():
		watch.out.append(Engine.get_process_frames())
	if above.distance < AboveCamera.MIN_M - 0.01 or above.distance > above.max_distance + 0.01:
		watch.far.append([Engine.get_process_frames(), above.distance])


## Pushes `events` into the window, `per_frame` a frame.
func _push(events: Array, per_frame := 8) -> void:
	for k in events.size():
		# Made in the world's view's units (WorldView), pushed in the
		# window's, as the platform's input arrives there.
		root.push_input(main.view.to_window_event(events[k]), true)
		if k % per_frame == per_frame - 1:
			await process_frame
	await process_frame


func _wheel_event(up: bool, factor: float, at: Vector2) -> InputEventMouseButton:
	var e := InputEventMouseButton.new()
	e.button_index = MOUSE_BUTTON_WHEEL_UP if up else MOUSE_BUTTON_WHEEL_DOWN
	e.factor = factor
	e.pressed = true
	e.position = at
	e.global_position = at
	return e


## Bounded: the distance within its range, the point looked at in the
## bounds, the game going on.
func _bounded(what: String) -> void:
	if above.distance < AboveCamera.MIN_M - 0.01 or above.distance > above.max_distance + 0.01:
		_fail("%s: the distance %.1f m left %.1f to %.1f" % [what, above.distance, AboveCamera.MIN_M, above.max_distance])
	if not _in_band():
		_fail("%s: the point looked at %s left the bounds %s" % [what, above.target, above.bounds])
	if main._place_failure != "":
		_fail("%s: the game stopped: %s" % [what, main._place_failure])


## Puts the distance at the middle of its range (in ratio), the point looked
## at in the middle of the bounds.
func _reset() -> void:
	above.target = Vector3(above.bounds.get_center().x, above.target.y, above.bounds.get_center().y)
	above.distance = sqrt(AboveCamera.MIN_M * above.max_distance)
	above.camera.global_transform = above.view()
	await process_frame


func _ratio_check(what: String, d0: float, want: float) -> void:
	var got := above.distance / d0
	report[what].ratio = {"got": got, "want": want}
	if absf(got / want - 1.0) > 1e-4:
		_fail("%s: the distance went by %.6f, not %.6f (the events' delta)" % [what, got, want])


func _wheel() -> void:
	await _reset()
	# A fling out: momentum events decaying from 3 notches to almost none.
	var fling := []
	for k in 400:
		fling.append(_wheel_event(false, 3.0 * exp(-k / 60.0), _middle() + Vector2(40.0, -30.0)))
	await _push(fling)
	report.wheel = {"after_fling": above.distance, "max": above.max_distance}
	_bounded("wheel")
	if absf(above.distance - above.max_distance) > 0.01:
		_fail("wheel: a fling out left the distance at %.1f m, not the farthest %.1f" % [above.distance, above.max_distance])
	await _reset()
	var d0 := above.distance
	var small := []
	for k in 100:
		small.append(_wheel_event(true, 0.05, _middle()))
	await _push(small)
	_ratio_check("wheel", d0, pow(AboveCamera.ZOOM_PER_NOTCH, -5.0))
	_bounded("wheel")
	run.done("wheel")


func _pan_gesture(delta: Vector2, at: Vector2) -> InputEventPanGesture:
	var e := InputEventPanGesture.new()
	e.delta = delta
	e.position = at
	return e


func _scroll() -> void:
	await _reset()
	var stream := []
	for k in 500:
		# Both ways, the momentum of each swipe decaying; sideways too.
		var sign := 1.0 if (k / 100) % 2 == 0 else -1.0
		stream.append(_pan_gesture(Vector2(1.5, sign * 2.0 * exp(-(k % 100) / 20.0)), _middle()))
	await _push(stream)
	report.scroll = {"after_stream": above.distance}
	_bounded("scroll")
	await _reset()
	var d0 := above.distance
	var t0 := above.target
	var sideways := []
	for k in 100:
		sideways.append(_pan_gesture(Vector2(3.0, 0.0), _middle()))
	await _push(sideways)
	if above.distance != d0 or above.target != t0:
		_fail("scroll: sideways scrolls moved the view: distance %.3f -> %.3f, target %s -> %s" % [d0, above.distance, t0, above.target])
	var down := []
	for k in 50:
		down.append(_pan_gesture(Vector2(0.0, 0.1), _middle()))
	await _push(down)
	_ratio_check("scroll", d0, pow(AboveCamera.ZOOM_PER_NOTCH, 5.0))
	_bounded("scroll")
	run.done("scroll")


func _pinch() -> void:
	await _reset()
	var stream := []
	for k in 300:
		var e := InputEventMagnifyGesture.new()
		e.factor = 1.03
		e.position = _middle()
		stream.append(e)
	await _push(stream)
	var nearest := above.distance
	stream = []
	for k in 300:
		var e := InputEventMagnifyGesture.new()
		e.factor = 1.0 / 1.03
		e.position = _middle()
		stream.append(e)
	await _push(stream)
	report.pinch = {"nearest": nearest, "farthest": above.distance, "max": above.max_distance}
	if absf(nearest - AboveCamera.MIN_M) > 0.01 or absf(above.distance - above.max_distance) > 0.01:
		_fail("pinch: in to %.1f m (not %.1f), out to %.1f m (not %.1f)" % [nearest, AboveCamera.MIN_M, above.distance, above.max_distance])
	_bounded("pinch")
	run.done("pinch")


func _cursor() -> void:
	await _reset()
	var at := _middle() + Vector2(_view_size().x * 0.3, _view_size().y * 0.2)
	var before := above._on_target_plane(at)
	await _push([_wheel_event(true, 2.0, at), _wheel_event(false, 0.7, at), _wheel_event(true, 1.3, at)])
	var after := above._on_target_plane(at)
	report.cursor = {"at": at, "before": before, "after": after, "off_m": Vector2(after.x - before.x, after.z - before.z).length()}
	if not before.is_finite() or Vector2(after.x - before.x, after.z - before.z).length() > 0.05:
		_fail("cursor: the ground under the pointer moved %.3f m with the zoom (from %s to %s)" % [Vector2(after.x - before.x, after.z - before.z).length(), before, after])
	run.done("cursor")


func _drag() -> void:
	await _reset()
	var notes: int = main.host.sent.size()
	var press := InputEventMouseButton.new()
	press.button_index = MOUSE_BUTTON_LEFT
	press.pressed = true
	press.position = _middle()
	var events := [press]
	for k in 500:
		var m := InputEventMouseMotion.new()
		m.relative = Vector2(60.0, -40.0)
		m.position = _middle()
		m.button_mask = MOUSE_BUTTON_MASK_LEFT
		events.append(m)
	var release := press.duplicate() as InputEventMouseButton
	release.pressed = false
	events.append(release)
	await _push(events)
	report.drag = {"target": above.target, "fit": above.bounds}
	if above.bounds.has_point(Vector2(above.target.x, above.target.z)) or above.pin_moved:
		_fail("drag: expected to pan beyond the local fit without moving the pin: %s" % report.drag)
	_bounded("drag")
	run.done("drag")


## The view pixels at each corner and each edge's middle, 3 px in.
func _rim() -> Array:
	var v := _view_size()
	var out := []
	for x: float in [3.0, v.x * 0.5, v.x - 3.0]:
		for y: float in [3.0, v.y * 0.5, v.y - 3.0]:
			if x != v.x * 0.5 or y != v.y * 0.5:
				out.append(Vector2(x, y))
	return out


func _edges() -> void:
	var outside := []
	for k in 4:
		for at: Vector2 in _rim():
			var b := above.bounds
			var c: Vector2 = [b.position, Vector2(b.end.x, b.position.y), Vector2(b.position.x, b.end.y), b.end][k]
			above.target = Vector3(c.x, above.target.y, c.y)
			above.distance = sqrt(AboveCamera.MIN_M * above.max_distance)
			above.camera.global_transform = above.view()
			for e: InputEventMouseButton in [_wheel_event(true, 3.0, at), _wheel_event(true, 3.0, at), _wheel_event(false, 3.0, at), _wheel_event(false, 3.0, at)]:
				root.push_input(main.view.to_window_event(e), true)
				if not _in_band():
					outside.append({"corner": k, "at": at, "target": above.target, "bounds": above.bounds})
		await process_frame
	report.edges = {"outside": outside.slice(0, 5), "n": outside.size()}
	if not outside.is_empty():
		_fail("edges: a zoom at the pointer near the edge took the point looked at out of the bounds %d times: %s" % [outside.size(), outside.slice(0, 3)])
	_bounded("edges")
	run.done("edges")


func _flood() -> void:
	await _reset()
	var rng := RandomNumberGenerator.new()
	rng.seed = 20261125
	var v := _view_size()
	var events := []
	while events.size() < 3000:
		var at := Vector2(rng.randf_range(0.0, v.x), rng.randf_range(0.0, v.y))
		match rng.randi_range(0, 3):
			0:
				events.append(_wheel_event(rng.randf() < 0.5, exp(rng.randf_range(-9.0, 5.0)), at))
			1:
				events.append(_pan_gesture(Vector2(rng.randf_range(-40.0, 40.0), (1.0 if rng.randf() < 0.5 else -1.0) * exp(rng.randf_range(-9.0, 4.0))), at))
			2:
				var e := InputEventMagnifyGesture.new()
				e.factor = exp(rng.randf_range(-3.0, 3.0))
				e.position = at
				events.append(e)
			3:
				var press := InputEventMouseButton.new()
				press.button_index = MOUSE_BUTTON_LEFT
				press.pressed = true
				press.position = at
				events.append(press)
				for k in rng.randi_range(1, 30):
					var m := InputEventMouseMotion.new()
					m.relative = Vector2(rng.randf_range(-900.0, 900.0), rng.randf_range(-900.0, 900.0))
					m.position = at
					m.button_mask = MOUSE_BUTTON_MASK_LEFT
					events.append(m)
				var release := press.duplicate() as InputEventMouseButton
				release.pressed = false
				events.append(release)
	var out_before: int = watch.out.size()
	var outside := 0
	for k in events.size():
		root.push_input(main.view.to_window_event(events[k]), true)
		if not _in_band() or above.distance > above.max_distance + 0.01 or above.distance < AboveCamera.MIN_M - 0.01:
			outside += 1
		if k % 20 == 19:
			await process_frame
	await _frames(30)
	report.flood = {"events": events.size(), "outside": outside, "frames_out": watch.out.size() - out_before, "distance": above.distance, "failure": main._place_failure}
	if outside > 0:
		_fail("flood: after %d of %d events the view was out of the bounds or its range" % [outside, events.size()])
	_bounded("flood")
	run.done("flood")


func _bounds() -> void:
	var b := above.bounds
	report.bounds = {"bounds": b, "pin": above.pin}
	if not b.grow(-MARGIN_M * 0.99).has_point(Vector2(above.pin.x, above.pin.z)):
		_fail("bounds: the zoom box %s lost the margin around the pin %s" % [b, above.pin])
	run.done("bounds")
