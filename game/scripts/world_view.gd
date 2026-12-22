class_name WorldView
extends SubViewportContainer
## The 3D world's view: the part of the window the UI leaves to it
## (GameUI.view_rect: the whole window), and the world is drawn there only. The game (main.gd) puts every
## 3D node of its own in `viewport`, so its cameras draw into it and their
## projections (unproject_position, project_ray_*) are those of this part of
## the window.
##
## Input: the window's GUI never takes the pointer over this view (its mouse
## filter is IGNORE: a GUI control that takes a click marks it handled, and
## the click would never reach the window's _unhandled_input, where main.gd
## captures the mouse for looking round). A pointer event the GUI leaves
## (none of the UI's controls under it) reaches the window's
## _unhandled_input, main.gd's among them, and is passed in here (in the
## view's units) when it is over the view; once a press was passed in, its
## drags and its release are passed in wherever they are (a drag that ends
## over a panel), and while the mouse is captured every mouse movement is
## (the look round). Keys go in as SubViewportContainer passes them (its
## mouse filter plays no part in that).
##
## The viewport shares the window's World3D (the physics space, the
## environment): what is in it is in the one world, whoever asks.
##
## It renders at the window's pixels, and measures in the window's 2D units,
## as the window's own viewport does: the window scales its 2D by its
## content scale (project.godot: canvas_items, 1440 x 900, expand), and the
## cameras' projections, the input's positions and its movements (the mouse
## look's) are in those units. So the viewport is as many pixels as its
## part of the window covers (this container sized in pixels and scaled
## back to the window's units) and its own 2D is that part's units
## (size_2d_override): one of its units is one of the window's, at the
## window's offset (to_window).

## The window's 3D rendering settings (project.godot, rendering/) a
## SubViewport does not take from the project: copied from the window's own
## viewport.
const RENDER_SETTINGS := ["msaa_3d", "screen_space_aa", "use_taa", "use_debanding", "use_occlusion_culling", "mesh_lod_threshold",
	"scaling_3d_mode", "scaling_3d_scale", "fsr_sharpness", "texture_mipmap_bias", "anisotropic_filtering_level",
	"positional_shadow_atlas_size", "positional_shadow_atlas_16_bits", "positional_shadow_atlas_quad_0", "positional_shadow_atlas_quad_1",
	"positional_shadow_atlas_quad_2", "positional_shadow_atlas_quad_3", "vrs_mode", "vrs_update_mode", "vrs_texture",
	"audio_listener_enable_3d", "physics_object_picking"]

var ui: GameUI
var viewport: SubViewport


func _init(owner_ui: GameUI) -> void:
	ui = owner_ui
	name = "WorldView"
	stretch = true
	mouse_filter = Control.MOUSE_FILTER_IGNORE
	viewport = SubViewport.new()
	viewport.name = "World"
	viewport.render_target_update_mode = SubViewport.UPDATE_ALWAYS
	add_child(viewport)
	# Its pixels drawn on the window's as they are (a part of the window
	# whose size in units is not whole is drawn a fraction of a pixel
	# narrower or wider: never smoothed for that).
	texture_filter = CanvasItem.TEXTURE_FILTER_NEAREST


func _ready() -> void:
	var window := get_viewport()
	viewport.world_3d = window.world_3d
	for p: String in RENDER_SETTINGS:
		viewport.set(p, window.get(p))
	# The window draws no 3D of its own: everything 3D is drawn here.
	window.disable_3d = true
	# GameUI says when its view_rect changes (an inset, the window's size).
	ui.view_changed.connect(place)
	place()


## Pixels of the window per unit of its 2D (its content scale).
func px_per_unit() -> float:
	return get_viewport().get_final_transform().get_scale().x


## Placed on GameUI.view_rect: its viewport the size of that rectangle in
## the window's pixels, its 2D in whole units of the window's (the
## rectangle's size rounded), drawn over them.
func place() -> void:
	var r := ui.view_rect()
	var s := px_per_unit()
	var px := (r.size * s).round().max(Vector2.ONE)
	var units := r.size.round().max(Vector2.ONE)
	# Its units first: the viewport's size_changed (the camera from above
	# frames the place again on it) comes with both in place.
	viewport.size_2d_override = Vector2i(units)
	viewport.size_2d_override_stretch = true
	set_anchors_preset(Control.PRESET_TOP_LEFT)
	# Starting on a whole pixel.
	position = (r.position * s).round() / s
	scale = units / px
	size = px


## The buttons and touches whose press was passed in: a mouse button's
## index, a touch's index + TOUCH.
var _held := {}
const TOUCH := 100


## Before the GUI: a drag or a release of what was pressed in the view,
## wherever it is; the mouse's movement while it is captured (where the GUI
## may think the pointer is does not matter then).
func _input(event: InputEvent) -> void:
	var b := event as InputEventMouseButton
	var t := event as InputEventScreenTouch
	if b != null and not b.pressed and _held.has(b.button_index):
		_held.erase(b.button_index)
		_pass(event)
	elif event is InputEventMouseMotion and (Input.mouse_mode == Input.MOUSE_MODE_CAPTURED or _held.keys().any(func(k: int) -> bool: return k < TOUCH)):
		_pass(event)
	elif t != null and not t.pressed and _held.has(t.index + TOUCH):
		_held.erase(t.index + TOUCH)
		_pass(event)
	elif event is InputEventScreenDrag and _held.has((event as InputEventScreenDrag).index + TOUCH):
		_pass(event)


## What the GUI left, over the view: presses (noted, their drags and
## releases then go in from _input), the wheel's steps, gestures, the
## pointer's movement while nothing is held and the mouse is free.
func _unhandled_input(event: InputEvent) -> void:
	if not (event is InputEventMouse or event is InputEventScreenTouch or event is InputEventGesture):
		return
	if not get_global_rect().has_point(event.get("position")):
		return
	var b := event as InputEventMouseButton
	var t := event as InputEventScreenTouch
	if b != null:
		if b.button_index in [MOUSE_BUTTON_LEFT, MOUSE_BUTTON_RIGHT, MOUSE_BUTTON_MIDDLE]:
			if not b.pressed:
				return
			_held[b.button_index] = true
		_pass(event)
	elif event is InputEventMouseMotion:
		if Input.mouse_mode != Input.MOUSE_MODE_CAPTURED and _held.is_empty():
			_pass(event)
	elif t != null:
		if t.pressed:
			_held[t.index + TOUCH] = true
			_pass(event)
	elif event is InputEventGesture:
		_pass(event)


## `event` (the window's units) into the view, in its own; at the end of
## the frame's input (a viewport's input pushed while the window's own is
## being handed out ends the window's: main.gd's _unhandled_input, after
## this, would not get the click), in the order they came.
func _pass(event: InputEvent) -> void:
	viewport.push_input.call_deferred(event.xformed_by(get_global_transform().affine_inverse()))


## A point of the viewport (its units: a camera's unproject_position) in the
## window's 2D units (an event's position there).
func to_window(at: Vector2) -> Vector2:
	return position + at


## `event` made in the viewport's units, as the window gets it (its
## positions moved by the view's offset).
func to_window_event(event: InputEvent) -> InputEvent:
	return event.xformed_by(Transform2D(0.0, position))
