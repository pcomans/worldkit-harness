class_name AboveCamera
extends Node
## The camera from above (docs/HOST.md, `camera`): high over the place the
## player is in, looking down at PITCH_DEG towards north, the place's built
## cells in frame, with a pin (a red cone drawn over everything) where the
## player, or the car they drive, is. Drag pans across the built band. The
## wheel, a two-finger scroll and a pinch zoom by their delta, round the point
## under the pointer, from MIN_M out to where the whole of `bounds` is in
## view; a click or tap (not a drag) on built ground moves the pin there
## (tap: never onto known water; leave decides where the ground was not
## built yet). Meanwhile the player is held (main.gd: no physics, hidden, no
## input; the car driven gets no throttle and its handbrake) and the world
## streams round the point looked at (main.gd _focus). leave() goes back to
## the camera on the ground; a pin moved there moves the player (or the car)
## to it first, as a put-back moves the player (main.gd _teleport: held
## until the ground there is built).
##
## Looked at for how it looked: the construction preview's view from above
## (2026-11, a branch since gone); built here on the game's own cameras and
## loader.

const PITCH_DEG := 55.0
const FOV_DEG := 50.0
const MIN_M := 120.0
const FIT_MARGIN := 1.02
## Steps of _fit, and the free part's margin (px).
const FIT_STEPS := 30
const MARGIN_PX := 12.0
## How far the camera from above looks at a start while the world loads (m).
const PREVIEW_M := 1500.0
## The zoom of one wheel notch (an event's factor 1; Godot gives a fraction
## for a part of one: a trackpad's or a browser's pixels times 0.03), as the
## ratio of the distance; a two-finger scroll (a pan gesture's vertical
## delta, the same pixels times 0.03) zooms as that many notches.
const ZOOM_PER_NOTCH := 1.12
## A press and release that moved less than this (px) is a tap, not a drag.
const TAP_PX := 8.0
## The place the player is in: its built cells joined side by side, at most
## this many (the repeat world is built everywhere).
const MAX_CELLS := 900
## The framing's largest side (m): the place's cells within a square this
## wide round the player (a place of more, or the repeat world's cells, built
## everywhere, is framed round the player; the view can be panned over the
## rest). It keeps the point looked at, the loader's focus, a few km from the
## player, well within what the lattice holds.
const FRAME_MAX_M := 4000.0
const PIN_COLOUR := Color(1.0, 0.25, 0.1)
## From above the sun's shadows reach this many times the camera's distance
## to the point looked at (_look_from_above, zoom; a view shot `--above`
## sets the same: ViewShot.build).
const SHADOW_PER_DISTANCE := 2.0

## main.gd (duck-typed: loader, player, driving, chase, cars, touch, pink, sun).
var game: Node
var active := false
## Asked for before the world was in (`camera above` early): entered as soon
## as it is (main.gd), the player's view never shown before.
var pending := false
## The point looked at (scene frame, on the ground) and the camera's distance.
var target := Vector3.ZERO
var distance := 1000.0
## The farthest the view zooms out: the whole of `bounds` in the free part
## of the view.
var max_distance := 1000.0
## The pin (scene frame) and whether a tap moved it off the player.
var pin := Vector3.ZERO
var pin_moved := false
## A held player's scene coordinates lose precision on long pans. Keep
## the original degrees until the ground under the player is back.
var _held_location := PackedFloat64Array()
## Local box used for maximum zoom, carried across rebases.
var bounds := Rect2()
var camera: Camera3D
var marker: MeshInstance3D
var _press_at := Vector2(NAN, NAN)
var _dragged := 0.0
var _touches := {}
var _saved := {}

## The camera mode changed ("above" or "player").
signal changed(mode: String)


func _init(main: Node = null) -> void:
	game = main
	name = "AboveCamera"
	# It keeps world positions of its own (the point looked at, the pin, the
	# place's box): an origin switch carries them (carry_frame), as it
	# carries the player and the cars.
	add_to_group(WorldLoader.MOVES_WITH_FRAME)


## A re-base (WorldLoader.MOVES_WITH_FRAME): every position it keeps carried
## by the switch's map `carry`, the camera and the pin placed from them.
func carry_frame(carry: Callable) -> void:
	# Off (not above, nothing pending) it keeps no position: the next enter
	# frames the place afresh. Its camera and pin then hold none either, and
	# are left where they are.
	if not active and not pending:
		return
	target = carry.call(target)
	pin = carry.call(pin)
	var a: Vector3 = carry.call(Vector3(bounds.position.x, 0.0, bounds.position.y))
	var b: Vector3 = carry.call(Vector3(bounds.end.x, 0.0, bounds.end.y))
	bounds = Rect2(Vector2(minf(a.x, b.x), minf(a.z, b.z)), Vector2(absf(b.x - a.x), absf(b.z - a.z)))
	if camera != null:
		camera.global_transform = view()
		camera.reset_physics_interpolation()
	if marker != null:
		marker.global_position = carry.call(marker.global_position)
		marker.reset_physics_interpolation()


func _ready() -> void:
	# Its viewport is the world's view (WorldView): the part of the window the
	# UI leaves to the world.
	get_viewport().size_changed.connect(_on_view_resized)
	camera = Camera3D.new()
	camera.name = "AboveCamera3D"
	# It moves outside the physics tick (_process): not interpolated, as the
	# chase and walking cameras (else it is drawn, and unproject_position
	# answers, from a transform a tick old).
	camera.physics_interpolation_mode = Node.PHYSICS_INTERPOLATION_MODE_OFF
	camera.fov = FOV_DEG
	camera.near = 1.0
	camera.far = 30000.0
	add_child(camera)
	marker = MeshInstance3D.new()
	marker.gi_mode = GeometryInstance3D.GI_MODE_DISABLED
	marker.name = "Pin"
	marker.physics_interpolation_mode = Node.PHYSICS_INTERPOLATION_MODE_OFF
	var cone := CylinderMesh.new()
	cone.top_radius = 0.5
	cone.bottom_radius = 0.0
	cone.height = 1.0
	var material := StandardMaterial3D.new()
	material.shading_mode = BaseMaterial3D.SHADING_MODE_UNSHADED
	material.albedo_color = PIN_COLOUR
	material.no_depth_test = true
	material.render_priority = 10
	cone.material = material
	marker.mesh = cone
	marker.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
	marker.visible = false
	add_child(marker)


func mode() -> String:
	return "above" if active else "player"


## Where the player is, or the car they drive.
func _player_point() -> Vector3:
	return game.driving.body.global_position if game.driving != null else game.player.global_position


## Up over the place the player is in; "" or why not.
func enter() -> String:
	if active:
		return ""
	if game.player == null:
		return "no player yet"
	var why := bounds_problem(_player_point())
	if why != "":
		return why
	active = true
	pending = false
	_hold(true)
	frame_place()
	camera.current = true
	_look_from_above(true)
	marker.visible = true
	changed.emit(mode())
	return ""


## Back to the camera on the ground, at the pin; "" or why not. Leaving is
## the one authority for where the player stands (while above its position
## means nothing: it is hidden and takes no input). A pin a click moved: the
## player (or the car) is put on top of what stands there once that ground
## is built (main.gd
## move_to_pin; the camera stays above meanwhile); with nothing to stand on
## there (water) leaving is refused, the camera stays above and a `key`
## notice says why. Otherwise the player stays where it is, held until the
## ground round it is built again (main.gd hold_at_player).
func leave() -> String:
	pending = false
	if not active:
		return ""
	if _leaving:
		return "already going back to the player: waiting for the ground at the pin"
	var moved := pin_moved
	if moved:
		_leaving = true
		var why: String = await game.move_to_pin(pin)
		_leaving = false
		if why != "":
			game.show_note(why + "; click the ground to set where you walk")
			return why
	active = false
	pin_moved = false
	marker.visible = false
	_look_from_above(false)
	var car: Car = game.driving
	(game.chase.camera if car != null and game.chase != null else game.player.get_camera()).current = true
	if moved:
		_hold(false)
	else:
		_restore_location()
		game.hold_at_player(_player_point(), func() -> void:
			if not active:
				# The origin is now near the player again.
				_restore_location()
				_hold(false))
	changed.emit(mode())
	return ""


## leave() is waiting for the ground at the pin.
var _leaving := false


## The world under the camera changed by a full reset to another start
## (go_to, F2): the pin back on the player, the place framed again there,
## the player held again.
func on_new_world() -> void:
	if not active:
		return
	pin_moved = false
	_hold(true)
	frame_place()
	camera.current = true
	_look_from_above(true)


func _restore_location() -> void:
	if _held_location.is_empty():
		return
	var xz := (game.loader as EarthLoader).frame.to_frame(_held_location[0], _held_location[1])
	game.player.global_position = Vector3(xz.x, game.player.global_position.y, xz.y)
	game.player.reset_physics_interpolation()


## The player held still and hidden (or let go): no physics, no input, no
## collision; the car driven gets no throttle (main.gd reads `active`); the
## touch controls hidden (a drag here pans).
func _hold(on: bool) -> void:
	_held_location.clear()
	if on and game.driving == null and game.loader is EarthLoader:
		var p := _player_point()
		_held_location = (game.loader as EarthLoader).frame.lat_lon(p.x, p.z)
	if game.driving == null and game.player != null:
		game.player.set_enabled(not on)
	if game.player != null:
		game.player.visible = not on and game.driving == null
	game.ui.show_touch(not on)
	if on:
		game.release_host_input()
		Input.mouse_mode = Input.MOUSE_MODE_VISIBLE


## The view is kept since the place was framed: the visitor panned or
## zoomed.
## It is then not framed again when the view's size changes.
var _view_kept := false


## The view's size changed (the window): the place framed again in it, unless the view
## is kept; the farthest zoom out measured again in it either way.
func _on_view_resized() -> void:
	if not active:
		return
	if not _view_kept:
		var keep := pin
		var moved := pin_moved
		frame_place()
		pin = keep
		pin_moved = moved
	else:
		max_distance = _fit_distance(bounds)


## While the world loads with the camera from above asked for: this
## camera, looking at `at` (the start, scene frame) from PREVIEW_M, so no
## frame comes from another camera before the place is framed (enter).
func preview(at: Vector3) -> void:
	target = at
	distance = PREVIEW_M
	camera.global_transform = view()
	camera.current = true


## The place the player is in framed: its built cells (joined side by side,
## at most MAX_CELLS) in view, the target at their middle.
func frame_place() -> void:
	var p := _player_point()
	pin = p
	_view_kept = false
	var local := _place_box(p)
	bounds = local.expand(Vector2(p.x, p.z)).grow(EarthLoader.VIEW_MARGIN_M)
	# Framed: the place's cells within FRAME_MAX_M round the player.
	var square := Rect2(p.x - FRAME_MAX_M * 0.5, p.z - FRAME_MAX_M * 0.5, FRAME_MAX_M, FRAME_MAX_M)
	var box := local.intersection(square)
	var middle := box.get_center()
	var ground: float = game.loader.ground_height(Vector3(middle.x, 0.0, middle.y), 5000.0)
	target = Vector3(middle.x, p.y if is_nan(ground) else ground, middle.y)
	max_distance = _fit_distance(bounds)
	_fit(box)


## Why the camera from above cannot look round `p` (the player), or "":
## nothing limits it (every tile is placed from its own address, so no point
## in the band is out of reach: EarthLoader, Placement).
func bounds_problem(_p: Vector3) -> String:
	return ""


## The distance at which the whole of `box` is in the free part of the view
## (_fit on it; the view itself left as it was).
func _fit_distance(box: Rect2) -> float:
	var keep_target := target
	var keep_distance := distance
	_fit(box)
	var d := distance
	target = keep_target
	distance = keep_distance
	camera.global_transform = view()
	return maxf(d, MIN_M)


## Zoom uses the local fit. Panning can cross any longitude but must
## leave the focus inside the latitude band where rebasing is defined.
func _keep_in_bounds() -> void:
	var earth := game.loader as EarthLoader
	if earth != null:
		var f := earth.frame
		var north := f.frame_of_lattice(f.x0, EarthFrame.ROW_MAX * EarthFrame.CELL_STEPS)[1]
		var south := f.frame_of_lattice(f.x0, EarthFrame.ROW_MIN * EarthFrame.CELL_STEPS)[1]
		target.z = clampf(target.z, north + 1.0, south - 1.0)
	distance = clampf(distance, MIN_M, max_distance)


## The part of the view the place is framed in (its pixels): the whole view
## (the world's, WorldView: what the UI leaves to it), MARGIN_PX in from
## every side.
func free_rect() -> Rect2:
	return get_viewport().get_visible_rect().grow(-MARGIN_PX)


## The box's corners (scene x, z, on the target's height) as the camera
## draws them, fitted in the free part of the view: the target moved and the
## distance changed until their outline fills it (at most FIT_STEPS).
func _fit(box: Rect2) -> void:
	var free := free_rect()
	var t := tan(deg_to_rad(FOV_DEG) * 0.5)
	var size := get_viewport().get_visible_rect().size
	distance = maxf(MIN_M, maxf(box.size.x, box.size.y) * 0.5 / t)
	for k in FIT_STEPS:
		camera.global_transform = view()
		var outline := Rect2()
		for c: Vector2 in [box.position, Vector2(box.end.x, box.position.y), Vector2(box.position.x, box.end.y), box.end]:
			var px := camera.unproject_position(Vector3(c.x, target.y, c.y))
			outline = Rect2(px, Vector2.ZERO) if outline.size == Vector2.ZERO and outline.position == Vector2.ZERO else outline.expand(px)
		var shift := outline.get_center() - free.get_center()
		if not (outline.position.is_finite() and outline.size.is_finite()):
			break
		var m := _metres_per_px()
		target.x += shift.x * m
		target.z += shift.y * m / sin(deg_to_rad(PITCH_DEG))
		var scale := maxf(outline.size.x / maxf(free.size.x, 1.0), outline.size.y / maxf(free.size.y, 1.0)) * FIT_MARGIN
		distance = maxf(MIN_M, distance * clampf(scale, 0.6, 1.6))
		if absf(scale - 1.0) < 0.02 and shift.length() < 2.0:
			break
	camera.global_transform = view()


## The built cells round `p` (scene frame): in an Earth world those joined to
## the player's cell (EarthLoader's source), in a place all its full cells.
func _place_box(p: Vector3) -> Rect2:
	var loader: WorldLoader = game.loader
	var box := Rect2(p.x - 250.0, p.z - 250.0, 500.0, 500.0)
	var first := true
	var earth := loader as EarthLoader
	if earth != null and earth.frame != null:
		var start := earth.frame.cell_of(p.x, p.z)
		var seen := {start: true}
		var todo: Array[Vector2i] = [start]
		while not todo.is_empty() and seen.size() <= MAX_CELLS:
			var c: Vector2i = todo.pop_front()
			if earth.source.cell_kind(c.x, c.y) != "full":
				continue
			var r := earth.frame.rect_of(2, c.x, c.y)
			var cell := Rect2(float(r[0]), float(r[1]), float(r[2]) - float(r[0]), float(r[3]) - float(r[1]))
			box = cell if first else box.merge(cell)
			first = false
			for d: Vector2i in [Vector2i(1, 0), Vector2i(-1, 0), Vector2i(0, 1), Vector2i(0, -1)]:
				var n := Vector2i(posmod(c.x + d.x, EarthFrame.COLS), c.y + d.y)
				if not seen.has(n):
					seen[n] = true
					todo.append(n)
		return box
	for code: String in loader.cells:
		if loader.cells[code].kind != "full":
			continue
		var r: Array = loader.cells[code].rect
		var a := loader.to_scene(Vector3(float(r[0]), 0.0, float(r[1])))
		var b := loader.to_scene(Vector3(float(r[2]), 0.0, float(r[3])))
		var cell := Rect2(a.x, a.z, b.x - a.x, b.z - a.z)
		box = cell if first else box.merge(cell)
		first = false
	return box


## The camera's transform: south of the target, looking north and down.
func view() -> Transform3D:
	var pitch := deg_to_rad(PITCH_DEG)
	var at := target + Vector3(0.0, sin(pitch), cos(pitch)) * distance
	return Transform3D(Basis.IDENTITY, at).looking_at(target, Vector3.UP)


## The place's own colours from above: no depth haze (it pales the whole
## place from kilometres up), shadows over the view; restored on the ground.
func _look_from_above(on: bool) -> void:
	var environment: Environment = game.world_environment.environment
	var sun: DirectionalLight3D = game.sun
	if on:
		if _saved.is_empty():
			_saved = {"fog": environment.fog_enabled if environment != null else false, "shadow_m": sun.directional_shadow_max_distance}
		if environment != null:
			environment.fog_enabled = false
		sun.directional_shadow_max_distance = distance * SHADOW_PER_DISTANCE
	elif not _saved.is_empty():
		if environment != null:
			environment.fog_enabled = _saved.fog and not bool(game.pink)
		sun.directional_shadow_max_distance = _saved.shadow_m
		_saved = {}


## Metres on the ground per pixel of the view at the target.
func _metres_per_px() -> float:
	return 2.0 * distance * tan(deg_to_rad(FOV_DEG) * 0.5) / maxf(get_viewport().get_visible_rect().size.y, 1.0)


## Drags the ground by `pixels` (it follows the finger; north is up the
## view), within the supported latitude band.
func pan(pixels: Vector2) -> void:
	var m := _metres_per_px()
	target.x -= pixels.x * m
	target.z -= pixels.y * m / sin(deg_to_rad(PITCH_DEG))
	_keep_in_bounds()
	var ground: float = game.loader.ground_height(target, 5000.0)
	if not is_nan(ground):
		target.y = ground
	camera.global_transform = view()


## Zooms by `ratio` of the distance (below 1 nearer), within MIN_M and
## max_distance, round view pixel `at` when given (the ground under it
## stays under it: the camera and the point looked at scaled about that
## ground point), else round the point looked at; the point looked at kept
## within the supported latitude band.
func zoom(ratio: float, at := Vector2(NAN, NAN)) -> void:
	var d := clampf(distance * ratio, MIN_M, max_distance)
	if not is_nan(at.x) and d != distance:
		var g := _on_target_plane(at)
		if g.is_finite():
			var k := d / distance
			target.x = g.x + (target.x - g.x) * k
			target.z = g.z + (target.z - g.z) * k
	distance = d
	_keep_in_bounds()
	camera.global_transform = view()
	if active:
		game.sun.directional_shadow_max_distance = distance * SHADOW_PER_DISTANCE


## Zooms by `notches` wheel notches (ZOOM_PER_NOTCH each, out when
## positive), round view pixel `at`.
func zoom_notches(notches: float, at: Vector2) -> void:
	zoom(pow(ZOOM_PER_NOTCH, notches), at)


## Where the ray through view pixel `at` meets the level of the point looked
## at (Vector3.INF above the horizon).
func _on_target_plane(at: Vector2) -> Vector3:
	var origin := camera.project_ray_origin(at)
	var dir := camera.project_ray_normal(at)
	if dir.y > -1e-4:
		return Vector3.INF
	return origin + dir * ((target.y - origin.y) / dir.y)


## A tap at view pixel `at`: the pin there; "" or why not. Outside the
## world's built cells (or past its edge): refused. Where the finest ground
## (level 0) is built, which alone tells water from ground
## (WorldLoader.nothing_below): on top of what stands there (the ground, a
## roof, a deck), and refused where there is nothing to stand on (water).
## Where it is not built yet: moved there for now; leaving decides once that
## ground is built (leave, main.gd move_to_pin).
func tap(at: Vector2) -> String:
	if _leaving:
		return "going back to the player already: waiting for the ground at the pin"
	var origin := camera.project_ray_origin(at)
	var dir := camera.project_ray_normal(at)
	if absf(dir.y) < 1e-4:
		return "the tap is level with the horizon"
	var k := (target.y - origin.y) / dir.y
	if k <= 0.0:
		return "the tap is above the horizon"
	var p := origin + dir * k
	var loader: WorldLoader = game.loader
	if loader.kind_at(p.x, p.z) != "full" or loader.edge_distance(p.x, p.z) <= 0.0:
		return "the pin goes on built ground only (a cell of the data)"
	if loader.solid_at(p.x, p.z):
		var top := loader.top_height(p, 5000.0)
		if is_nan(top):
			return "nothing to stand on there: " + game.no_ground_why(p)
		p.y = top
	pin = p
	pin_moved = true
	return ""


func _process(_delta: float) -> void:
	if not active or game.player == null:
		return
	if not pin_moved:
		pin = _player_point()
	camera.global_transform = view()
	var scale := distance * 0.03
	marker.scale = Vector3(scale, scale * 2.0, scale)
	marker.global_position = pin + Vector3.UP * scale


func _unhandled_input(event: InputEvent) -> void:
	if not active:
		return
	# Touch emulated from the mouse, or the mouse from touch, is the same
	# gesture twice: each read from its own source only.
	if event.device == InputEvent.DEVICE_ID_EMULATION:
		return
	var handled := true
	if event is InputEventMouseButton:
		var button := event as InputEventMouseButton
		if button.button_index == MOUSE_BUTTON_LEFT:
			if button.pressed:
				_press_at = button.position
				_dragged = 0.0
			elif not is_nan(_press_at.x):
				if _dragged < TAP_PX:
					_tapped(button.position)
				_press_at = Vector2(NAN, NAN)
		elif button.pressed and button.button_index in [MOUSE_BUTTON_WHEEL_UP, MOUSE_BUTTON_WHEEL_DOWN]:
			# The wheel, and on the web a trackpad's scroll and pinch (the
			# browser sends both as wheel events): by the event's factor.
			_view_kept = true
			zoom_notches(button.factor if button.button_index == MOUSE_BUTTON_WHEEL_DOWN else -button.factor, button.position)
	elif event is InputEventMouseMotion:
		if not is_nan(_press_at.x):
			_dragged += (event as InputEventMouseMotion).relative.length()
			_view_kept = true
			pan((event as InputEventMouseMotion).relative)
	elif event is InputEventMagnifyGesture:
		# A trackpad's pinch (macOS): by its factor.
		var magnify := event as InputEventMagnifyGesture
		_view_kept = true
		if magnify.factor > 0.0:
			zoom_notches(-log(magnify.factor) / log(ZOOM_PER_NOTCH), magnify.position)
	elif event is InputEventPanGesture:
		# A trackpad's or Magic Mouse's two-finger scroll (macOS sends it so,
		# its momentum too): its vertical delta zooms as wheel notches.
		var gesture := event as InputEventPanGesture
		_view_kept = true
		zoom_notches(gesture.delta.y, gesture.position)
	elif event is InputEventScreenTouch:
		var touch := event as InputEventScreenTouch
		if touch.pressed:
			_touches[touch.index] = touch.position
			if _touches.size() == 1:
				_press_at = touch.position
				_dragged = 0.0
		else:
			_touches.erase(touch.index)
			if _touches.is_empty() and not is_nan(_press_at.x):
				if _dragged < TAP_PX:
					_tapped(touch.position)
				_press_at = Vector2(NAN, NAN)
	elif event is InputEventScreenDrag:
		var drag := event as InputEventScreenDrag
		if _touches.size() >= 2 and _touches.has(drag.index):
			_dragged = TAP_PX
			var other: Vector2 = _touches[_touches.keys().filter(func(k: int) -> bool: return k != drag.index)[0]]
			var before := other.distance_to(_touches[drag.index])
			var after := other.distance_to(drag.position)
			if before > 1.0 and after > 1.0:
				_view_kept = true
				zoom(before / after, (other + drag.position) * 0.5)
		elif _touches.has(drag.index):
			_dragged += drag.relative.length()
			_view_kept = true
			pan(drag.relative)
		_touches[drag.index] = drag.position
	else:
		handled = false
	if handled:
		get_viewport().set_input_as_handled()


func _tapped(at: Vector2) -> void:
	var why := tap(at)
	if why != "":
		game.show_note("pin not moved: " + why)
