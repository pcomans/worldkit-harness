class_name ViewShot
extends RefCounted
## A screenshot from an exact camera, for comparing the game with a dated
## photo of the same spot (docs/SHOOTOUTS.md, Matched views). Natively only,
## with `--shot=<png>`; two kinds:
##
## - `--view=lat=<deg>,lon=<deg>,ground=<m>,heading=<deg>,pitch=<deg>,hfov=<deg>`:
##   a perspective camera at that latitude and longitude, `ground` metres
##   above the ground straight below it (or `alt=<m>`: at that height in the
##   world's frame, the heights of the survey the place was built from),
##   turned to `heading` (degrees clockwise from north: 0 north, 90 east),
##   tilted by `pitch` (degrees up from level: -90 straight down), seeing
##   `hfov` degrees across the image's width (or `vfov=<deg>` across its
##   height). No roll: the horizon is level.
## - `--top=lat=<deg>,lon=<deg>,width=<m>`: straight down, orthographic,
##   north up, east right; the image is `width` metres across, its height in
##   metres set by the image's shape. No haze.
##
## `--above` (with `--view=` and `alt=`, looking down): the view from above
## (AboveCamera), as the where indicator writes it there. The loader streams
## round the point where the look meets the ground (focus_xz), as the game
## does from above (main.gd _focus), not round the camera's point; no haze,
## as the game's view from above.
##
## `--view-timeout=<s>` (default 300) limits the whole shot, from the start
## of loading to the saved picture: past it the run fails (main.gd).
##
## `--size=<w>x<h>` is the image's size in pixels (default 1280x800). The
## image is drawn by a viewport of its own, so the player figure, the cars,
## the debug text and the buttons are never in it (the player and the cars
## are hidden too). The loader streams around the camera's point, and the
## shot is taken once everything wanted there is built.
##
## Beside the png goes a sidecar, `<png without .png>.json`: the camera
## exactly as used (its point in the world's frame, the ground under it,
## both fields of view and the pixel model: focal length and centre, so any
## point can be projected into the image), the request as given, the place
## (its frame, a hash of its world.json and coverage files, the slice
## directory), the build line, the renderer, the loader's level of detail
## and drawing settings, the capture profile as applied (`capture`:
## capture_block), and what was in view: the cell, quarter and level under
## the camera, and the cells and levels a grid of rays through the image hit.
##
## Every shot is drawn by the base look (CAPTURE, below) with objects of its
## own, not the player's: `--draw=` and `--rings=` other than the profile's
## are refused; game lighting that differs from it is refused.
##
## `--pink` is the flag mode (the picture check, tools/picture-check.mjs):
## the ground's and the water's back faces drawn in FLAG_COLOR, unshaded and
## without haze (WorldLoader.set_pink's pass), the sky and everything else
## as the profile draws them. A back face seen means looking at the inside
## of something: the shot counts its flag pixels (flag_count) into the
## sidecar's `flag`, and any flag pixel fails the shot, naming the picture
## and the count (exit 3, the sidecar's `failure`).
##
## Shot mode takes no keyboard or mouse input at all (hold_input), so a
## stray key in the game's window cannot change the picture (a detail
## toggle once did). On macOS take shots with `node tools/shot.mjs`, which
## starts Godot in the background. Godot asks to be the front app when its
## window opens, and macOS sometimes lets it (measured: docs/SHOOTOUTS.md,
## 6.5). `--give-focus-to=<bundle id>` (the tool passes the app that was
## in front) makes the shot hand the focus straight back to that app
## whenever its window has it (hand_back_focus): the game, being the front
## app then, may bring another app forward, which the tool may not. A
## value that is not a bundle id is not taken: the hand-back is skipped,
## said in one `FOCUS not handed back` line, and the shot goes on.
##
## `--marks=<file.json>`, for checking the camera's maths: a JSON list of
## points, each {"name", "lat", "lon"} and either "ground" (metres above the
## ground there, which must be built: within level 0's ring) or "alt"; each
## is drawn as a small magenta ball, on top of everything, and its point and
## the pixel Godot projects it to go into the sidecar.
## (tools/view-camera.mjs check finds the balls in the png and compares them
## with its own projection.)

const DEFAULT_SIZE := Vector2i(1280, 800)
## The top view's camera height above the world's zero and its far plane.
const TOP_ALTITUDE_M := 2000.0
## Rays sampled through the image for "in view": columns × rows.
const RAY_GRID := Vector2i(32, 20)
const RAY_M := 6000.0
## A mark's radius on the image, in pixels.
const MARK_PX := 5.0
const MARK_COLOR := Color(1.0, 0.0, 1.0)
## The flag mode's colour: pure green, which no material, sky or haze draws
## (magenta is unknown ground's and the marks'). Unshaded and unfogged, the
## profile's filmic tonemap leaves it (0, 255, 0) in the png; a pixel counts
## within FLAG_TOLERANCE of that per channel (multisampled edges blend).
const FLAG_COLOR := Color(0.0, 1.0, 0.0)
const FLAG_TOLERANCE := 24
const VIEW_KEYS := ["lat", "lon", "ground", "alt", "heading", "pitch", "hfov", "vfov"]
const TOP_KEYS := ["lat", "lon", "width"]

## The base look, stated once: the player's view (main.gd builds its
## environment, sun and 3D view from it, adding only the player's own extras:
## the web build's light and the draw distance
## the player changes) and every view shot (make_camera: the shot's own
## environment, sky, camera attributes and viewport, so nothing the player's
## view adds reaches it) are drawn by it. A change to it changes both, and is
## made with a new `name` so old and new shots are told apart
## (docs/SHOOTOUTS.md 6.5, The capture profile; PHP-36). Godot's own
## property names; what is not named here is Godot 4.7.2's default (the
## sidecar's `engine`).
## - environment, sky: the base environment and its sky; the top view the
##   same without haze (fog off).
## - camera_attributes: depth of field and auto exposure off.
## - viewport: the 3D view's anti-aliasing, TAA, scale and debanding.
## - sun: the game's sun (capture_sun); the shot shares it, so check_sun
##   compares every stored property of it with these, and refuses another
##   light in the world.
## - project: project settings that change every shot (the directional
##   shadow atlas and its filter): checked and recorded, set in the project.
## - draw_m, ring_scale: what is loaded and the haze's end; `--draw=` and
##   `--rings=` other than these are refused in shot mode (from_args).
const HORIZON := Color(0.7, 0.8, 0.9)
## The ambient light, white-balanced as a camera balances daylight (the
## photos the world is compared with): the sky's own colours light the world
## only in part (SKY_SHARE), the rest is a neutral grey as bright as the
## horizon (HORIZON's luminance). The sky alone, its lower half the horizon's
## pale blue (apply_haze), drew a neutral grey wall +25 blue over red in sun,
## +49 in shade, +19 on a roof; matched Street View photos of grey and
## blue-grey siding showed +7 to +25 over the swatch, about +14 the median.
## A third of the sky's colour draws +9, +16 and +3, as bright as before
## (2026-12-19; view_capture_test, neutral).
const SKY_SHARE := 0.3
const NEUTRAL_AMBIENT := Color(0.786, 0.786, 0.786)
const CAPTURE_DRAW_M := 10000.0
const CAPTURE := {
	"name": "view-shot-5",
	"environment": {
		"background_mode": Environment.BG_SKY,
		"ambient_light_source": Environment.AMBIENT_SOURCE_SKY,
		"ambient_light_energy": 0.9,
		"ambient_light_sky_contribution": SKY_SHARE,
		"ambient_light_color": NEUTRAL_AMBIENT,
		"reflected_light_source": Environment.REFLECTION_SOURCE_SKY,
		"tonemap_mode": Environment.TONE_MAPPER_FILMIC,
		"tonemap_exposure": 1.0,
		"fog_enabled": true,
		"fog_mode": Environment.FOG_MODE_DEPTH,
		"fog_light_color": HORIZON,
		"fog_density": 1.0,
		"fog_depth_begin": 0.0,
		"fog_depth_end": CAPTURE_DRAW_M,
		"fog_depth_curve": 1.0,
		"fog_sky_affect": 0.0,
		# Native lighting switches, shared by gameplay and matched shots.
		"ssao_enabled": true,
		"ssr_enabled": true,
		"ssil_enabled": true,
		"sdfgi_enabled": false,
		"glow_enabled": false,
		"volumetric_fog_enabled": false,
		"adjustment_enabled": false,
	},
	"sky": {
		"sky_top_color": Color(0.36, 0.55, 0.82),
		"sky_horizon_color": HORIZON,
		"ground_horizon_color": HORIZON,
		"ground_bottom_color": HORIZON,
	},
	"camera_attributes": {
		"dof_blur_far_enabled": false,
		"dof_blur_near_enabled": false,
		"auto_exposure_enabled": false,
		"exposure_multiplier": 1.0,
	},
	"viewport": {
		"msaa_3d": Viewport.MSAA_4X,
		"screen_space_aa": Viewport.SCREEN_SPACE_AA_DISABLED,
		"use_taa": false,
		"scaling_3d_mode": Viewport.SCALING_3D_MODE_BILINEAR,
		"scaling_3d_scale": 1.0,
		"use_debanding": false,
	},
	"sun": {
		"light_bake_mode": Light3D.BAKE_DYNAMIC,
		"shadow_enabled": true,
		"directional_shadow_max_distance": 250.0,
		# Leave room toward the sun for long roof triangles. Clamping just
		# their far vertices in Forward+ can move the interpolated shadow
		# behind the floor as the camera moves. Compatibility clips instead.
		"directional_shadow_pancake_size": 200.0,
		"rotation_degrees": Vector3(-50.0, -40.0, 0.0),
		"light_energy": 1.1,
	},
	"project": {
		"rendering/lights_and_shadows/directional_shadow/size": 4096,
		"rendering/lights_and_shadows/directional_shadow/soft_shadow_filter_quality": 2,
	},
	"draw_m": CAPTURE_DRAW_M,
	"ring_scale": 1.0,
}


## The step along the look from above (focus_xz, m).
const FOCUS_STEP_M := 2.0
## "view" (perspective) or "top".
var kind := ""
var spec := {}
var size := DEFAULT_SIZE
## `--above`: streamed round the point looked at (focus_xz).
var above := false
var shot_path := ""
var marks_path := ""
var request := ""
## The app to hand the focus back to (macOS bundle id), or "" (hand_back_focus).
var focus_back_to := ""
## Why a `--give-focus-to=` was not taken (not a bundle id), or "".
var focus_skipped := ""
var focus_handed := 0
var _focus_handed_ms := -100000
## Show exposed background below the horizon in the captured PNG.
var hole_checker := false
## The flag mode (`--pink`), the flag pixels counted at save (-1: not
## counted), and the failure they make ("" when none).
var flag := false
var flag_pixels := -1
var flagged := ""
## Why the arguments cannot be used ("" when they can).
var error := ""
## The one time limit over the whole shot (seconds), what it is doing now
## (for the failure message), and whether it has ended (saved or failed).
var timeout_s := 300.0
var stage := "starting"
var done := false

var viewport: SubViewport
var camera: Camera3D
## The game's sun, checked against the capture profile (make_camera).
var _sun: DirectionalLight3D
## The camera's point in the world's frame (for the top view: the centre of
## the rectangle at the camera's height).
var world_position := Vector3.ZERO
var ground_m := NAN
## The camera's height in the world's frame, kept as a 64-bit float.
var alt_m := NAN
var marks: Array = []
var _mark_nodes: Array[MeshInstance3D] = []


## Holds (or lets go of) every input event in the window's viewport: while
## held, no node's _input, _unhandled_input or GUI sees a key, a click or a
## mouse movement, nor an action made from one (Viewport.gui_disable_input
## stops them all before they are passed on). The player is held and no car
## is driven during a shot, so nothing reads the keys' state either.
static func hold_input(viewport: Viewport, held: bool) -> void:
	viewport.gui_disable_input = held


## While the shot's window has the focus (its app is in front), on macOS
## with a window (not headless) and with `--give-focus-to=`: the focus handed back to that app
## (`open -b <bundle id>`), at most three times, half a second apart, each
## said on the output (`FOCUS handed back to ...`). Returns whether it did.
func hand_back_focus(window: Window) -> bool:
	if focus_back_to == "" or OS.get_name() != "macOS" or DisplayServer.get_name() == "headless" or not window.has_focus() or focus_handed >= 3:
		return false
	if Time.get_ticks_msec() - _focus_handed_ms < 500:
		return false
	_focus_handed_ms = Time.get_ticks_msec()
	focus_handed += 1
	OS.create_process("open", ["-b", focus_back_to])
	print("FOCUS handed back to %s (%d) at %.2f s" % [focus_back_to, focus_handed, Time.get_ticks_msec() / 1000.0])
	return true


## `id` when it is a bundle id (letters, digits, dots and dashes, the same
## pattern as tools/lib/shot-launch.mjs), else "".
static func focus_app(id: String) -> String:
	return id if RegEx.create_from_string("^[A-Za-z0-9][A-Za-z0-9.-]*$").search(id) else ""


## The shot asked for by the command line, or null if none was.
static func from_args(args: PackedStringArray) -> ViewShot:
	var shot := ViewShot.new()
	var checker_requested := false
	for arg in args:
		if arg.begins_with("--view=") or arg.begins_with("--top="):
			if shot.kind != "":
				shot.error = "give one of --view= and --top=, once"
			shot.kind = "view" if arg.begins_with("--view=") else "top"
			shot.request = arg
			shot.spec = parse_spec(arg.get_slice("=", 0).length() + 1, arg)
		elif arg.begins_with("--size="):
			var parts := arg.trim_prefix("--size=").split("x")
			shot.size = Vector2i(int(parts[0]), int(parts[1])) if parts.size() == 2 else Vector2i.ZERO
		elif arg == "--above":
			shot.above = true
		elif arg.begins_with("--shot="):
			shot.shot_path = arg.trim_prefix("--shot=")
		elif arg.begins_with("--marks="):
			shot.marks_path = arg.trim_prefix("--marks=")
		elif arg.begins_with("--give-focus-to="):
			# Not a bundle id (the same pattern as tools/lib/shot-launch.mjs):
			# the hand-back is skipped, said in one line; the shot goes on.
			var id := arg.trim_prefix("--give-focus-to=")
			if focus_app(id) != "":
				shot.focus_back_to = id
				shot.focus_skipped = ""
			else:
				shot.focus_back_to = ""
				shot.focus_skipped = "FOCUS not handed back: --give-focus-to=%s is not a bundle id (letters, digits, dots and dashes)" % id.c_escape()
				print(shot.focus_skipped)
		elif arg.begins_with("--view-timeout="):
			var text := arg.trim_prefix("--view-timeout=")
			shot.timeout_s = float(text) if text.is_valid_float() else -1.0
		elif (arg.begins_with("--draw=") or arg.begins_with("--rings=")) and shot.error == "":
			# What is loaded, and the haze, are the capture profile's.
			var option := arg.get_slice("=", 0)
			var text := arg.trim_prefix(option + "=")
			var profile: float = CAPTURE.draw_m if option == "--draw" else CAPTURE.ring_scale
			if not text.is_valid_float() or float(text) != profile:
				shot.error = "%s: a view shot loads and hazes by the capture profile (%s), %s=%s; another changes what is drawn" % [arg, CAPTURE.name, option, profile]
		elif arg in ["--hole-checker", "--hole-checker=1", "--hole-checker=0"]:
			shot.hole_checker = arg != "--hole-checker=0"
			checker_requested = shot.hole_checker
		elif arg == "--pink" or arg == "--pink=1":
			# The flag mode (any other value: RunOptions refuses it).
			shot.flag = true
		elif arg == "--pink=0":
			shot.flag = false
	if shot.flag and checker_requested:
		shot.error = "--hole-checker and --pink use the same green. Take separate shots."
	if shot.flag:
		shot.hole_checker = false
	if shot.kind == "":
		if shot.above:
			shot.error = "--above: only with --view= (a view shot from above)"
			return shot
		return null
	if shot.error == "":
		shot.error = shot.check()
	return shot


## `key=value,key=value` after the option's `=` (at `start`) as numbers;
## a key that does not parse as a number is kept as NAN.
static func parse_spec(start: int, arg: String) -> Dictionary:
	var out := {}
	for pair in arg.substr(start).split(",", false):
		var kv := pair.split("=")
		out[kv[0].strip_edges()] = float(kv[1]) if kv.size() == 2 and kv[1].strip_edges().is_valid_float() else NAN
	return out


## What is wrong with the request, or "".
func check() -> String:
	if shot_path == "" or not shot_path.ends_with(".png"):
		return "--%s needs --shot=<file.png>" % kind
	if timeout_s <= 0.0:
		return "--view-timeout=<seconds> above 0"
	if size.x < 16 or size.y < 16 or size.x > 8192 or size.y > 8192:
		return "--size=<w>x<h>: 16 to 8192 pixels each way"
	var allowed: Array = VIEW_KEYS if kind == "view" else TOP_KEYS
	for key: String in spec:
		if not allowed.has(key):
			return "--%s: unknown key '%s' (keys: %s)" % [kind, key, ", ".join(allowed)]
		if is_nan(float(spec[key])):
			return "--%s: %s is not a number" % [kind, key]
	for key: String in ["lat", "lon"]:
		if not spec.has(key):
			return "--%s needs %s=" % [kind, key]
	if absf(spec.lat) > 89.0 or absf(spec.lon) > 180.0:
		return "--%s: lat or lon out of range" % kind
	if kind == "top":
		if above:
			return "--above: only with --view=, not --top="
		return "" if spec.has("width") and spec.width > 0.0 else "--top needs width=<metres> above 0"
	if spec.has("ground") == spec.has("alt"):
		return "--view needs one of ground=<m above the ground> and alt=<m>"
	if spec.has("hfov") == spec.has("vfov"):
		return "--view needs one of hfov=<deg> and vfov=<deg>"
	if not spec.has("heading") or not spec.has("pitch"):
		return "--view needs heading= and pitch="
	if absf(spec.pitch) > 90.0:
		return "--view: pitch is -90 (straight down) to 90"
	if above and (not spec.has("alt") or spec.pitch >= 0.0):
		return "--above needs alt= and a look down (pitch below 0): it streams round where the look meets the ground"
	var fov: float = spec.get("hfov", spec.get("vfov", 0.0))
	if fov < 1.0 or fov > 170.0:
		return "--view: the field of view is 1 to 170 degrees"
	return ""


## Both fields of view (degrees): {hfov, vfov}.
func fields_of_view() -> Dictionary:
	var aspect := float(size.x) / float(size.y)
	if spec.has("hfov"):
		return {"hfov": spec.hfov, "vfov": rad_to_deg(2.0 * atan(tan(deg_to_rad(spec.hfov) * 0.5) / aspect))}
	return {"hfov": rad_to_deg(2.0 * atan(tan(deg_to_rad(spec.vfov) * 0.5) * aspect)), "vfov": spec.vfov}


## The camera's scene (x, z) in `loader`'s world: its frame (EarthFrame.to_frame).
func xz_in(loader: WorldLoader) -> Vector2:
	return point_in(loader, spec.lat, spec.lon)


## Where the loader streams round for this shot (scene x, z): the camera's
## point; from above (`--above`) the point where the look meets the ground
## loaded in `loader` now, as AboveCamera.view sets the camera `distance`
## back along the look from its target on the ground (main.gd _focus streams
## round that target): the look walked in FOCUS_STEP_M steps out to the draw
## distance until it is below the ground, the crossing then halved down to a
## millimetre. NAN, NAN where it meets no ground loaded within that reach
## (the ground is solid only near where the loader streams round: main.gd
## then streams further along the look, look_track).
func focus_xz(loader: WorldLoader) -> Vector2:
	var xz := xz_in(loader)
	if not above:
		return xz
	var reach := focus_reach(loader)
	if is_nan(reach):
		return Vector2(NAN, NAN)
	var at := Vector3(xz.x, spec.alt, xz.y) + _look() * reach
	return Vector2(at.x, at.z)


## From above (`--above`): the camera's distance along the look to where it
## meets the ground loaded in `loader` now (m; AboveCamera's `distance`), as
## focus_xz finds it; NAN where it meets none within the draw distance.
func focus_reach(loader: WorldLoader) -> float:
	var xz := xz_in(loader)
	var from := Vector3(xz.x, spec.alt, xz.y)
	var look := _look()
	var below := func(t: float) -> bool:
		var p: Vector3 = from + look * t
		var ground := loader.ground_height(p, 5000.0)
		return not is_nan(ground) and p.y <= ground
	var near := 0.0
	var far := FOCUS_STEP_M
	while not below.call(far):
		near = far
		far += FOCUS_STEP_M
		if far > loader.draw_m:
			return NAN
	while far - near > 0.001:
		var mid := 0.5 * (near + far)
		if below.call(mid):
			far = mid
		else:
			near = mid
	return far


## The look's direction on the ground (scene x, z, unit length).
func look_track() -> Vector2:
	var look := _look()
	return Vector2(look.x, look.z).normalized()


func _look() -> Vector3:
	return Basis.from_euler(Vector3(deg_to_rad(spec.pitch), -deg_to_rad(spec.heading), 0.0)) * Vector3(0.0, 0.0, -1.0)


## Scene (x, z) of (lat, lon) in `loader`'s world.
static func point_in(loader: WorldLoader, lat: float, lon: float) -> Vector2:
	return (loader as EarthLoader).frame.to_frame(lat, lon) - Vector2(loader.origin_x, loader.origin_z)


## Makes the viewport and its camera, once the ground under the camera's
## point is built (`ground=` needs it). Returns "" or what went wrong.
## From above (`--above`) the game's shadow reach there: the shared sun's
## shadows out to AboveCamera.SHADOW_PER_DISTANCE times the camera's distance
## to the point looked at (focus_reach), as AboveCamera sets them; save puts
## the sun back (restore_sun). Refused where the look meets no ground.
func build(parent: Node, loader: WorldLoader, sun: DirectionalLight3D) -> String:
	var error := _build(parent, loader, sun)
	if error != "" or not above:
		return error
	var reach := focus_reach(loader)
	if is_nan(reach):
		return "--above: the look meets no ground loaded within the draw distance (%s m): no shadow reach to set, as the game sets it from above" % loader.draw_m
	_sun_shadow_was = sun.directional_shadow_max_distance
	sun.directional_shadow_max_distance = reach * AboveCamera.SHADOW_PER_DISTANCE
	return ""


## The shared sun's shadow reach before build set it from above (NAN: not set).
var _sun_shadow_was := NAN


## Puts the shared sun's shadow reach back as it was before build (from
## above); nothing otherwise.
func restore_sun() -> void:
	if not is_nan(_sun_shadow_was) and _sun != null:
		_sun.directional_shadow_max_distance = _sun_shadow_was
		_sun_shadow_was = NAN


func _build(parent: Node, loader: WorldLoader, sun: DirectionalLight3D) -> String:
	var xz := xz_in(loader)
	ground_m = loader.ground_height(Vector3(xz.x, 0.0, xz.y), 5000.0)
	if kind == "view" and spec.has("ground") and is_nan(ground_m):
		return no_ground_reason(loader, xz, "the camera") + ": give alt= instead"
	# What is loaded and the haze: the profile's (`--draw=`, `--rings=` are
	# refused in from_args; this catches a loader whose defaults changed).
	if loader.draw_m != CAPTURE.draw_m or loader.ring_scale != CAPTURE.ring_scale:
		return "the loader draws to %s m at ring scale %s, the capture profile (%s) to %s m at %s" % [loader.draw_m, loader.ring_scale, CAPTURE.name, CAPTURE.draw_m, CAPTURE.ring_scale]
	var y: float = ground_m + spec.get("ground", 0.0) if spec.has("ground") else spec.get("alt", 0.0)
	var error := make_camera(parent, sun, xz, y)
	if error != "":
		return error
	return _add_marks(loader)


## The viewport and its camera at (x, z) and height `y` (the top view: its
## own height), under `parent`, drawn by the capture profile (CAPTURE):
## their own environment, camera attributes and viewport values, nothing
## taken from the game's. The shared `sun` is checked first: "" or why the
## shot is refused (no viewport made then).
func make_camera(parent: Node, sun: DirectionalLight3D, xz: Vector2, y: float) -> String:
	# Compatibility shares the shadow depth but lacks the profile's lighting.
	if RenderingServer.get_current_rendering_method() == "gl_compatibility":
		return "the Compatibility renderer cannot reproduce the lighting of capture profile %s" % CAPTURE.name
	var wrong := check_sun(sun)
	if wrong != "":
		return wrong
	_sun = sun
	viewport = SubViewport.new()
	viewport.name = "ViewShot"
	viewport.size = size
	viewport.render_target_update_mode = SubViewport.UPDATE_ALWAYS
	_set_all(viewport, CAPTURE.viewport)
	camera = Camera3D.new()
	camera.far = CAPTURE.draw_m + 1000.0
	camera.environment = capture_environment()
	if above:
		# From above no depth haze, as the game's view there (AboveCamera
		# _look_from_above: it pales the whole place from far up).
		camera.environment.fog_enabled = false
	var attributes := CameraAttributesPractical.new()
	_set_all(attributes, CAPTURE.camera_attributes)
	camera.attributes = attributes
	if kind == "view":
		alt_m = y
		world_position = Vector3(xz.x, y, xz.y)
		camera.keep_aspect = Camera3D.KEEP_WIDTH if spec.has("hfov") else Camera3D.KEEP_HEIGHT
		camera.fov = spec.get("hfov", spec.get("vfov", 70.0))
		camera.near = 0.05
		camera.rotation = Vector3(deg_to_rad(spec.pitch), -deg_to_rad(spec.heading), 0.0)
	else:
		world_position = Vector3(xz.x, TOP_ALTITUDE_M, xz.y)
		camera.projection = Camera3D.PROJECTION_ORTHOGONAL
		camera.keep_aspect = Camera3D.KEEP_WIDTH
		camera.size = spec.width
		camera.near = 1.0
		camera.far = TOP_ALTITUDE_M + 500.0
		camera.rotation = Vector3(-PI * 0.5, 0.0, 0.0)
		# No haze from 2 km up: the same light, no fog.
		camera.environment.fog_enabled = false
	if hole_checker:
		camera.add_child(checker(kind == "top"))
	camera.position = world_position
	viewport.add_child(camera)
	parent.add_child(viewport)
	camera.current = true
	return ""


## Draw at the far plane (reverse Z). Only downward rays with no nearer
## opaque surface show the pattern. This includes open map boundaries.
static func checker(top: bool) -> MeshInstance3D:
	var quad := QuadMesh.new()
	quad.size = Vector2(2, 2)
	var shader := Shader.new()
	shader.code = """
shader_type spatial;
render_mode unshaded, fog_disabled, cull_disabled, shadows_disabled, depth_draw_never;
uniform bool top_view;
void vertex() {
	POSITION = vec4(VERTEX.xy, 0.0, 1.0);
}
void fragment() {
	vec3 ray = (INV_PROJECTION_MATRIX * vec4(SCREEN_UV * 2.0 - 1.0, 1.0, 1.0)).xyz;
	if (!top_view && (mat3(INV_VIEW_MATRIX) * ray).y >= 0.0) discard;
	vec2 cell = floor(FRAGCOORD.xy / 20.0);
	ALBEDO = vec3(0.0, mod(cell.x + cell.y, 2.0), 0.0);
}
"""
	var material := ShaderMaterial.new()
	material.shader = shader
	material.set_shader_parameter("top_view", top)
	var plane := MeshInstance3D.new()
	plane.mesh = quad
	plane.material_override = material
	plane.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
	plane.gi_mode = GeometryInstance3D.GI_MODE_DISABLED
	plane.position.z = -2.0
	return plane


## The capture profile's environment, with a sky of its own.
static func capture_environment() -> Environment:
	var sky_material := ProceduralSkyMaterial.new()
	_set_all(sky_material, CAPTURE.sky)
	var environment := Environment.new()
	environment.sky = Sky.new()
	environment.sky.sky_material = sky_material
	# Keep Compatibility's previous lighting. Do not enable unsupported
	# effects even briefly while constructing the environment.
	var settings: Dictionary = CAPTURE.environment
	if RenderingServer.get_current_rendering_method() != "forward_plus":
		settings = settings.duplicate()
		for key: String in ["ssao_enabled", "ssr_enabled", "ssil_enabled", "sdfgi_enabled"]:
			settings[key] = false
	_set_all(environment, settings)
	return environment


static func _set_all(object: Object, values: Dictionary) -> void:
	for key: String in values:
		object.set(key, values[key])


## The sun as the profile states it: the game's sun (main.gd) is made by
## this, and check_sun compares the game's with a fresh one.
static func capture_sun() -> DirectionalLight3D:
	var sun := DirectionalLight3D.new()
	_set_all(sun, CAPTURE.sun)
	return sun


## Node properties of a light that do not change what it lights: its place
## (a directional light's position does nothing; its direction is checked
## by its global basis) and the node's bookkeeping.
const LIGHT_NOT_COMPARED := ["name", "owner", "script", "scene_file_path", "unique_name_in_owner", "editor_description",
	"process_mode", "process_priority", "process_physics_priority", "process_thread_group", "process_thread_group_order",
	"process_thread_messages", "physics_interpolation_mode", "auto_translate_mode",
	"transform", "position", "rotation", "rotation_degrees", "quaternion", "basis", "scale", "rotation_edit_mode", "rotation_order", "top_level"]


## "" when the game's lighting is the capture profile's, else the first
## thing that differs, named. The sun lights every camera in the world, so
## the shot cannot have its own: every stored property of the game's sun is
## compared with a fresh capture_sun(), its direction by its global basis
## (a turned parent counts), whether it is visible in the tree; any other
## light must match a streamed fixture. Check the project's directional
## shadow settings here too. Recheck local lights at save after streaming.
static func check_sun(sun: DirectionalLight3D) -> String:
	var refused := ": the shot shares the game's lighting, and a different one changes every picture (the capture profile %s; ViewShot.CAPTURE)" % CAPTURE.name
	if sun == null or not sun.is_inside_tree():
		return "no game sun in the scene" + refused
	var want := capture_sun()
	var why := ""
	for p: Dictionary in want.get_property_list():
		if why == "" and p.usage & PROPERTY_USAGE_STORAGE and not LIGHT_NOT_COMPARED.has(p.name) and not _same(sun.get(p.name), want.get(p.name)):
			why = "the game's sun's %s is %s, the profile's %s" % [p.name, sun.get(p.name), want.get(p.name)]
	if why == "" and not sun.global_basis.is_equal_approx(want.basis):
		why = "the game's sun's direction (its global basis, %s) is not the profile's (%s)" % [sun.global_basis.get_euler() * (180.0 / PI), want.basis.get_euler() * (180.0 / PI)]
	want.free()
	if why == "" and not sun.is_visible_in_tree():
		why = "the game's sun is not visible in the tree"
	if why == "":
		why = _check_fixtures(sun)
	if why == "":
		for key: String in CAPTURE.project:
			if not _same(ProjectSettings.get_setting(key), CAPTURE.project[key]):
				why = "the project setting %s is %s, the profile's %s" % [key, ProjectSettings.get_setting(key), CAPTURE.project[key]]
				break
	return "" if why == "" else why + refused


## Only fixtures from the decoded tile may accompany the sun. Recreate
## each from its source, independent of any edits to the live instance.
static func _check_fixtures(sun: DirectionalLight3D) -> String:
	var root := sun.get_tree().root
	var allowed := {}
	for node in root.find_children("*", "TilesLoader", true, false):
		var loader := node as TilesLoader
		if loader.get_world_3d() != sun.get_world_3d():
			continue
		for t: Dictionary in loader.tiles.values():
			if not t.has("light_specs"):
				continue
			var i := 0
			for child in t.nodes:
				if not child is Light3D:
					continue
				var light := child as Light3D
				if i >= t.light_specs.size() or light.get_parent() != loader:
					return "unexpected light in tile " + t.key
				var want := TilesLoader.fixture(t.light_specs[i], t.light_side)
				want.visible = t.shown
				var expected := Transform3D(want.basis, loader.tile_xform(t.addr) * want.position)
				var why := ""
				if want.get_class() != light.get_class():
					why = "kind"
				elif not light.global_transform.is_equal_approx(expected) or light.is_visible_in_tree() != t.shown:
					why = "placement or visibility"
				else:
					for p: Dictionary in want.get_property_list():
						if p.usage & PROPERTY_USAGE_STORAGE and not LIGHT_NOT_COMPARED.has(p.name) and not _same(light.get(p.name), want.get(p.name)):
							why = str(p.name)
							break
				want.free()
				if why != "":
					return "tile %s light %d differs in %s" % [t.key, i, why]
				allowed[light] = true
				i += 1
			if t.state == "built" and i != t.light_specs.size():
				return "missing lights in tile " + t.key
	for light: Node in root.find_children("*", "Light3D", true, false):
		if light != sun and not allowed.has(light) and (light as Light3D).get_world_3d() == sun.get_world_3d():
			return "another light in the world: %s (%s)" % [light.get_path(), light.get_class()]
	return ""


## Whether two stored values are the same, floats and float vectors within
## is_equal_approx.
static func _same(a: Variant, b: Variant) -> bool:
	if (a is float or a is int) and (b is float or b is int) and not (a is bool or b is bool):
		return is_equal_approx(float(a), float(b))
	if typeof(a) != typeof(b):
		return false
	if a is Color or a is Vector2 or a is Vector3 or a is Basis or a is Quaternion:
		return a.is_equal_approx(b)
	return a == b


## The sidecar's `capture` block: the profile's name and every value of the
## profile as applied, read back from the shot's own environment, sky,
## camera attributes and viewport, from the game's sun and from the project
## settings (CAPTURE.project). Only these: the loader's settings, the
## renderer and the build are the sidecar's own fields (docs/SHOOTOUTS.md
## 6.5 names what a comparison must find equal).
func capture_block() -> Dictionary:
	return {
		"profile": CAPTURE.name,
		"environment": _read_all(camera.environment, CAPTURE.environment),
		"sky": _read_all(camera.environment.sky.sky_material, CAPTURE.sky),
		"camera_attributes": _read_all(camera.attributes, CAPTURE.camera_attributes),
		"viewport": _read_all(viewport, CAPTURE.viewport),
		"sun": _read_all(_sun, CAPTURE.sun),
		"project": _project_values(),
	}


## The project settings the profile names (CAPTURE.project), as they are now.
static func _project_values() -> Dictionary:
	var out := {}
	for key: String in CAPTURE.project:
		out[key] = ProjectSettings.get_setting(key)
	return out


static func _read_all(object: Object, values: Dictionary) -> Dictionary:
	var out := {}
	for key: String in values:
		var v: Variant = object.get(key)
		out[key] = [v.r, v.g, v.b, v.a] if v is Color else [v.x, v.y, v.z] if v is Vector3 else v
	return out


func _add_marks(loader: WorldLoader) -> String:
	if marks_path == "":
		return ""
	var data: Variant = JSON.parse_string(FileAccess.get_file_as_string(marks_path))
	if not data is Array:
		return "--marks: %s is not a JSON list" % marks_path
	var material := StandardMaterial3D.new()
	material.shading_mode = BaseMaterial3D.SHADING_MODE_UNSHADED
	material.albedo_color = MARK_COLOR
	material.no_depth_test = true
	material.disable_fog = true
	material.render_priority = 100
	for entry: Dictionary in data:
		var xz := point_in(loader, float(entry.lat), float(entry.lon))
		var mark := {"name": str(entry.get("name", "")), "lat": float(entry.lat), "lon": float(entry.lon)}
		var y := NAN
		if entry.has("alt"):
			y = float(entry.alt)
		else:
			var ground := loader.ground_height(Vector3(xz.x, 0.0, xz.y), 5000.0)
			mark.ground_m = ground
			y = ground + float(entry.get("ground", 0.0))
		if is_nan(y):
			mark.skipped = no_ground_reason(loader, xz, "the mark") + "; give alt="
			marks.append(mark)
			continue
		var at := Vector3(xz.x, y, xz.y)
		mark.alt = y
		mark.world = [at.x, at.y, at.z]
		var radius: float = MARK_PX * spec.width / size.x if kind == "top" else MARK_PX * maxf(0.1, -(camera.global_transform.affine_inverse() * at).z) / focal_px()
		var sphere := SphereMesh.new()
		sphere.radius = radius
		sphere.height = radius * 2.0
		sphere.radial_segments = 16
		sphere.rings = 8
		sphere.material = material
		var node := MeshInstance3D.new()
		node.mesh = sphere
		node.gi_mode = GeometryInstance3D.GI_MODE_DISABLED
		node.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
		node.position = at
		viewport.add_child(node)
		_mark_nodes.append(node)
		mark.in_front = not camera.is_position_behind(at)
		var pixel := camera.unproject_position(at)
		mark.godot_pixel = [pixel.x, pixel.y]
		marks.append(mark)
	return ""


## Why there is no ground under (x, z), `what` (the camera, a mark) being
## there: outside the place's cells, over water, or level 0 not built there.
static func no_ground_reason(loader: WorldLoader, xz: Vector2, what: String) -> String:
	var at := "(x %.1f, z %.1f)" % [xz.x, xz.y]
	var below := loader.nothing_below(xz.x, xz.y)
	match below:
		"outside":
			return "%s %s is outside every cell of the place's data" % [what, at]
		"water":
			return "%s %s is over water: there is no ground under it (the water's surface is at %.2f m)" % [what, at, loader.water_level]
		"nothing":
			return "nothing to stand on under %s %s, though level 0 is built there: open water beyond the shore, or a hole in the ground" % [what, at]
		"not built":
			return "no ground built under %s %s: level 0 is not in there (beyond its ring round the camera?)" % [what, at]
	return "UNKNOWN why there is no ground under %s %s: WorldLoader.nothing_below said %s" % [what, at, below]


## Whether the point streamed round, `xz` (focus_xz), lies outside every cell
## of the place's data (the picture then shows little or none of it).
func outside_data(loader: WorldLoader, xz: Vector2) -> bool:
	return loader.kind_at(xz.x, xz.y) == "none"


## The focal length in pixels (perspective).
func focal_px() -> float:
	return size.x * 0.5 / tan(deg_to_rad(fields_of_view().hfov) * 0.5)


## Saves the image and its sidecar (its capture block reads the sun as it
## drew, from above with build's shadow reach), then puts the shared sun back
## (restore_sun), saved or not. `extra` goes into the sidecar as it is.
func save(loader: WorldLoader, excluded: Array[RID], extra: Dictionary) -> String:
	var error := _save(loader, excluded, extra)
	restore_sun()
	return error


func _save(loader: WorldLoader, excluded: Array[RID], extra: Dictionary) -> String:
	var mismatch := _check_fixtures(_sun)
	if mismatch != "":
		return mismatch
	var image := viewport.get_texture().get_image()
	image.convert(Image.FORMAT_RGB8)
	if flag:
		flag_pixels = flag_count(image)
		if flag_pixels > 0:
			flagged = "%d flag pixels in %s: back faces seen, the inside of something (the flag mode, --pink)" % [flag_pixels, shot_path.get_file()]
			if not extra.has("failure"):
				extra.failure = flagged
	var err := image.save_png(shot_path)
	if err != OK:
		return "could not write %s (error %d)" % [shot_path, err]
	var sidecar := sidecar(loader, excluded)
	sidecar.merge(extra)
	var file := FileAccess.open(shot_path.trim_suffix(".png") + ".json", FileAccess.WRITE)
	if file == null:
		return "could not write the sidecar beside %s" % shot_path
	file.store_string(JSON.stringify(json_safe(sidecar), "  ", false) + "\n")
	file.close()
	return ""


func sidecar(loader: WorldLoader, excluded: Array[RID]) -> Dictionary:
	var earth := loader as EarthLoader
	var out := {
		"format": "world-harness/view-shot",
		"version": 1,
		"kind": kind,
		"request": request,
		"image": shot_path.get_file(),
		"hole_checker": hole_checker,
		"size": [size.x, size.y],
		"place": {
			"world_file": str(loader.files.get_meta("world_file", "")),
			"release_id": str(loader.files.get_meta("release_id", "")),
			"frame": [earth.frame.lat, earth.frame.lon],
			"water_level_m": loader.water_level if loader.has_water else null,
			"data_hash": str(loader.files.get_meta("tileset_digest")).left(16) if loader.files.has_meta("tileset_digest") else file_hash(str(loader.files.get_meta("world_file", ""))),
			"data_hash_of": "SHA-256 of the world's tileset.json, first 16 hex digits (the subtrees and tiles are not hashed)",
		},
		# The loader's drawing settings, each changes the picture: the draw
		# distance, ring scale, the level tint
		# (`--tint`), the cells held at T1 (`--force-level1=`) and the
		# unknown ground's colour (`--unknown-ground=`).
		"loader": {"draw_m": loader.draw_m, "ring_scale": loader.ring_scale,
			"false_colors": RunOptions.flag("false-colors"), "tint": loader.tint, "force_level1": Array(loader.force_level1), "unknown_ground": loader.unknown_ground.to_html(false),
			"summary": loader.summary()},
		"hidden": ["player figure", "cars", "debug text", "buttons and touch controls"],
		"marks": marks,
		"mark_px": MARK_PX,
		"time": Time.get_datetime_string_from_system(true) + "Z",
		"engine": Engine.get_version_info().string,
		"renderer": RenderingServer.get_current_rendering_method(),
		"adapter": RenderingServer.get_video_adapter_name(),
		"capture": capture_block(),
	}
	if flag:
		out.flag = {"colour": [0, 255, 0], "tolerance": FLAG_TOLERANCE, "pixels": flag_pixels,
			"is": "the ground's and the water's back faces drawn in this colour, unshaded, without haze; any such pixel fails the shot"}
	if kind == "view":
		var fov := fields_of_view()
		var f := focal_px()
		out.camera = {
			"lat": spec.lat, "lon": spec.lon, "heading_deg": spec.heading, "pitch_deg": spec.pitch, "roll_deg": 0.0,
			"height_from": "ground" if spec.has("ground") else "alt",
			"ground_m": ground_m, "alt_m": alt_m, "above_ground_m": alt_m - ground_m,
			"world": [world_position.x, world_position.y, world_position.z],
			"hfov_deg": fov.hfov, "vfov_deg": fov.vfov, "near_m": camera.near, "far_m": camera.far,
			"pixel_model": {
				"fx": f, "fy": f, "cx": size.x * 0.5, "cy": size.y * 0.5,
				"rule": "a point at camera-frame (right r, up u, forward d) lands at pixel (cx + fx r/d, cy - fy u/d), from the image's top-left corner",
				"camera_frame": "forward is the heading tilted by pitch; right is level, 90 degrees clockwise of the heading; up completes it",
			},
			"heights": "alt_m and ground_m are the world's y: the heights of the survey the place was built from (world.json, water_level_m)",
		}
	else:
		var height_m: float = spec.width * size.y / size.x
		out.camera = {
			"lat": spec.lat, "lon": spec.lon, "projection": "orthographic, straight down, north up, east right",
			"width_m": spec.width, "height_m": height_m, "metres_per_pixel": spec.width / size.x,
			"world_rect": [world_position.x - spec.width * 0.5, world_position.z - height_m * 0.5, world_position.x + spec.width * 0.5, world_position.z + height_m * 0.5],
			"world_rect_is": "[x west, z north, x east, z south]: pixel (u, v) is world x = west + u * metres_per_pixel, z = north + v * metres_per_pixel",
			"camera_y_m": TOP_ALTITUDE_M, "haze": "off",
		}
	out.in_view = in_view(loader, excluded)
	return out


## What the image shows, by sampling: perspective, a grid of rays through
## the image against what collides (level 0, only round the camera);
## top, a grid of points over the rectangle.
func in_view(loader: WorldLoader, excluded: Array[RID]) -> Dictionary:
	var under := Vector2(world_position.x, world_position.z)
	var ll := loader.lat_lon_at(Vector3(under.x, 0.0, under.y))
	var camera_cell := EarthFrame.cell_at(ll.lat, ll.lon)
	var out := {
		"cell_at_camera": EarthFrame.cell_id(camera_cell.x, camera_cell.y),
		"cell_kind_at_camera": loader.kind_at(under.x, under.y),
		"quarter_at_camera": loader.quarter_at(under.x, under.y),
		"level_at_camera": loader.level_at(under.x, under.y),
	}
	var cells := {}
	var levels := {}
	var space := camera.get_world_3d().direct_space_state
	var hits := 0
	var water := 0
	for j in RAY_GRID.y:
		for i in RAY_GRID.x:
			var pixel := Vector2((i + 0.5) * size.x / RAY_GRID.x, (j + 0.5) * size.y / RAY_GRID.y)
			var p := Vector2.ZERO
			if kind == "top":
				p = under + (pixel - Vector2(size) * 0.5) * (spec.width / size.x)
			else:
				var from := camera.project_ray_origin(pixel)
				var query := PhysicsRayQueryParameters3D.create(from, from + camera.project_ray_normal(pixel) * RAY_M, WorldLoader.WORLD_LAYER | WorldLoader.WATER_LAYER, excluded)
				var hit := space.intersect_ray(query)
				if hit.is_empty():
					continue
				hits += 1
				water += 1 if hit.collider == loader.water else 0
				p = Vector2(hit.position.x, hit.position.z)
			var pll := loader.lat_lon_at(Vector3(p.x, 0.0, p.y))
			var c := EarthFrame.cell_at(pll.lat, pll.lon)
			var code := EarthFrame.cell_id(c.x, c.y)
			cells[code] = int(cells.get(code, 0)) + 1
			var level := str(loader.level_at(p.x, p.y))
			levels[level] = int(levels.get(level, 0)) + 1
	out.samples = RAY_GRID.x * RAY_GRID.y
	out.cells = cells
	out.levels = levels
	out.levels_are = "the detail level drawn at each sample: 0 to 4, 5 a context part, -1 nothing"
	if kind == "view":
		out.rays_hit = hits
		out.rays_hit_water = water
		out.rays_note = "rays through a %d x %d grid of the image; a ray hits only what collides (level 0, within its ring round the camera); one hitting nothing saw sky, or ground beyond that ring" % [RAY_GRID.x, RAY_GRID.y]
		var centre := Vector2(size) * 0.5
		var from := camera.project_ray_origin(centre)
		var hit := space.intersect_ray(PhysicsRayQueryParameters3D.create(from, from + camera.project_ray_normal(centre) * RAY_M, WorldLoader.WORLD_LAYER | WorldLoader.WATER_LAYER, excluded))
		if not hit.is_empty():
			var hll := loader.lat_lon_at(hit.position)
			out.centre_hit = {"world": [hit.position.x, hit.position.y, hit.position.z], "lat": hll.lat, "lon": hll.lon, "distance_m": from.distance_to(hit.position)}
	return out


## `value` with every NaN or infinity replaced by null: JSON has neither,
## and Godot would write a bare `nan` (a skipped mark's ground, the ground
## under a camera given by alt= over water).
static func json_safe(value: Variant) -> Variant:
	if value is float:
		return null if is_nan(value) or is_inf(value) else value
	if value is Dictionary:
		var out := {}
		for key: Variant in value:
			out[key] = json_safe(value[key])
		return out
	if value is Array:
		var out := []
		for item: Variant in value:
			out.append(json_safe(item))
		return out
	return value


## The pixels of an RGB8 image within FLAG_TOLERANCE of (0, 255, 0) in
## every channel.
static func flag_count(image: Image) -> int:
	var data := image.get_data()
	var count := 0
	var low := FLAG_TOLERANCE
	var high := 255 - FLAG_TOLERANCE
	for i in range(0, data.size(), 3):
		if data[i + 1] >= high and data[i] <= low and data[i + 2] <= low:
			count += 1
	return count


## A short hash of one file's bytes.
static func file_hash(path: String) -> String:
	var context := HashingContext.new()
	context.start(HashingContext.HASH_SHA256)
	context.update(FileAccess.get_file_as_bytes(path))
	return context.finish().hex_encode().substr(0, 16)
