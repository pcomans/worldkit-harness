extends SceneTree
## A view shot's capture profile (ViewShot.CAPTURE; docs/SHOOTOUTS.md,
## Matched views): the shot's picture does not follow the game's look. A
## window test (its pixels): never --headless.
##
##   node tools/godot-test.mjs -- --path game --script res://tests/view_capture_test.gd
##
## No place: a made-up scene (a ground plane and boxes from 6 m to 2.5 km
## out, the base look's environment and sun: ViewShot.capture_environment,
## the profile's sun). Sections:
## - arguments: `--draw=` and `--rings=` other than the defaults refused by
##   name; the defaults taken; `--pink` the flag mode, and its count
##   (ViewShot.flag_count) on made-up pixels.
## - commit: the sidecar's `game_commit` (main.gd project_commit) on made-up
##   repositories in the user data folder: a game folder inside another
##   repository that ignores it is "not known", never that repository's
##   commit; a game whose project.godot is tracked names its commit, and its
##   uncommitted changes.
## - sun: the game's lighting checked against the profile (ViewShot.check_sun):
##   any stored property of the sun changed (those the profile names and
##   others: colour, indirect energy, bias, shadow mode, visibility, ...),
##   the sun turned through its parent, a second light in the world and the
##   two directional shadow project settings each refused by name, and no
##   viewport made then.
## - capture_block: the sidecar's `capture` block holds the profile's name and
##   every value of the profile as applied; a value changed on each of the
##   shot's objects after the build shows in it (read back, not echoed); the
##   top view without haze.
## - indirect: two static scenes with the profile versus one with SDFGI.
##   Its effect must exceed the difference between the two controls.
## - isolated: with those meshes now dynamic (no stochastic voxel bake),
##   the shot's picture byte for byte the same after the game's
##   environment (tonemap, ambient, sky colours, SSAO, SSIL, SDFGI, glow,
##   volumetric fog, SSR, adjustments, haze), its camera attributes (depth of
##   field, auto exposure) and the window's anti-aliasing, TAA, 3D scale and
##   debanding are all changed, for a perspective and a top view, each made
##   before the change (what it shares) and after it (what it would copy
##   when made); the window's own picture, the control, changes.
## - neutral: a neutral grey (0.5) wall facing the sun, one in its shade and
##   a roof, under the base look alone, seen square-on: blue over red in the
##   picture at most NEUTRAL_MAX (the light is white-balanced, as a camera's
##   is: Street View photos of light grey and blue-grey siding beside their
##   swatches showed a cast of +7 to +25, about +14 the median; the sky's own
##   colour as all the ambient light drew +25 in sun, +49 in shade and +19 on
##   the roof, 2026-12-19).
## Exits 1 when a check fails, a script error happens or a section does not
## run (tests/support/test_run.gd).

const TestRun := preload("res://tests/support/test_run.gd")
const WindowRun := preload("res://tests/support/window_run.gd")
const SECTIONS := ["arguments", "commit", "sun", "capture_block", "indirect", "isolated", "neutral"]
## Blue over red (0 to 255) a neutral grey may show, by face (section neutral).
const NEUTRAL_MAX := {"sun": 14, "shade": 24, "roof": 10}
const Main := preload("res://scripts/main.gd")
const TOP := "--top=lat=0,lon=0,width=200"
const VIEW := "--view=lat=0,lon=0,ground=1.7,heading=0,pitch=0,hfov=70"
const FRAMES := Main.VIEW_CALM_FRAMES

var failures := PackedStringArray()
var run: TestRun


func _initialize() -> void:
	run = TestRun.start("view_capture_test", SECTIONS, self, func() -> PackedStringArray: return failures, 120.0) as TestRun
	run.main(_run)


func _fail(text: String) -> void:
	failures.append(text)
	printerr("FAIL " + text)


func _shot(request := VIEW) -> ViewShot:
	var shot := ViewShot.from_args(PackedStringArray([request, "--shot=unused.png", "--size=480x300"]))
	if shot.error != "":
		_fail("the test's own view refused: %s" % shot.error)
	return shot


## The game's sun as main.gd makes it: the profile's.
func _sun() -> DirectionalLight3D:
	return ViewShot.capture_sun()


func _run() -> void:
	# Nodes added before the first frame are not in the tree yet.
	await process_frame
	_arguments()
	run.done("arguments")
	_commit()
	run.done("commit")
	_sun_checks()
	run.done("sun")
	var scene := _scene()
	root.add_child(scene)
	_capture_block(scene)
	run.done("capture_block")
	if not WindowRun.start(self):
		return
	await _holes(scene)
	await _indirect(scene)
	run.done("indirect")
	for child in scene.get_children():
		if child is MeshInstance3D:
			child.gi_mode = GeometryInstance3D.GI_MODE_DYNAMIC
	await _isolated(scene)
	run.done("isolated")
	scene.queue_free()
	await _neutral()
	run.done("neutral")
	print("view capture: %s" % ("ok" if failures.is_empty() else "%d failures" % failures.size()))


func _arguments() -> void:
	for refused: Array in [["--draw=5000", "--draw="], ["--rings=2", "--rings="]]:
		var shot := ViewShot.from_args(PackedStringArray([VIEW, "--shot=unused.png", refused[0]]))
		if shot.error.find(refused[1]) < 0:
			_fail("arguments: %s not refused by name (error: '%s')" % [refused[0], shot.error])
	for taken: String in ["--draw=10000", "--rings=1", "--pink=0"]:
		var shot := ViewShot.from_args(PackedStringArray([VIEW, "--shot=unused.png", taken]))
		if shot.error != "":
			_fail("arguments: %s (the default) refused: %s" % [taken, shot.error])
	for options: Array in [[[], false], [["--hole-checker"], true], [["--hole-checker=0"], false], [["--pink"], false], [["--pink=0"], false]]:
		var shot := ViewShot.from_args(PackedStringArray([VIEW, "--shot=unused.png"] + options[0]))
		if shot.error != "" or shot.hole_checker != options[1]:
			_fail("hole checker default for %s" % [options[0]])
	# The flag mode (`--pink`): taken, on with --pink and --pink=1, off with --pink=0.
	for flagged: Array in [["--pink", true], ["--pink=1", true], ["--pink=0", false]]:
		var shot := ViewShot.from_args(PackedStringArray([VIEW, "--shot=unused.png", flagged[0]]))
		if shot.error != "" or shot.flag != flagged[1]:
			_fail("arguments: %s: the flag mode %s, error '%s'" % [flagged[0], shot.flag, shot.error])
	# Its count: pure green and green within the tolerance counted; the sky,
	# magenta, a bright grass and green past the tolerance not.
	var image := Image.create(6, 1, false, Image.FORMAT_RGB8)
	var colours := [Color8(0, 255, 0), Color8(20, 235, 18), Color8(0, 230, 0), Color8(255, 0, 255), Color8(92, 140, 196), Color8(60, 200, 40)]
	for i in colours.size():
		image.set_pixel(i, 0, colours[i])
	if ViewShot.flag_count(image) != 2:
		_fail("arguments: flag_count counts %d of [pure green, green within the tolerance, green past it, magenta, sky, grass], not 2" % ViewShot.flag_count(image))


func _git(dir: String, args: Array) -> int:
	var out := []
	var code := OS.execute("git", PackedStringArray(["-C", dir, "-c", "user.name=test", "-c", "user.email=test@example.invalid"] + args), out, true)
	if code != 0:
		_fail("commit: git %s in %s: %s" % [" ".join(args), dir, out])
	return code


func _commit() -> void:
	var base := OS.get_user_data_dir().path_join("view_capture_test_commit")
	if DirAccess.dir_exists_absolute(base):
		OS.move_to_trash(base)
	# An outer repository that ignores the game folder inside it.
	var game := base.path_join("game")
	DirAccess.make_dir_recursive_absolute(game)
	FileAccess.open(base.path_join(".gitignore"), FileAccess.WRITE).store_string("game/\n")
	FileAccess.open(base.path_join("README"), FileAccess.WRITE).store_string("outer\n")
	FileAccess.open(game.path_join("project.godot"), FileAccess.WRITE).store_string("; made up\n")
	_git(base, ["init", "-q"])
	_git(base, ["add", ".gitignore", "README"])
	_git(base, ["commit", "-q", "-m", "outer"])
	var said: String = Main.project_commit(game + "/")
	if not said.begins_with("commit not known"):
		_fail("commit: a game folder ignored by the repository around it named as '%s'" % said)
	# The game tracked: its commit; then a change in it.
	FileAccess.open(base.path_join(".gitignore"), FileAccess.WRITE).store_string("")
	_git(base, ["add", "-A"])
	_git(base, ["commit", "-q", "-m", "game"])
	var out := []
	OS.execute("git", ["-C", base, "rev-parse", "HEAD"], out)
	var sha := str(out[0]).strip_edges()
	said = Main.project_commit(game + "/")
	if said != "commit %s" % sha:
		_fail("commit: a tracked, clean game named as '%s', not 'commit %s'" % [said, sha])
	FileAccess.open(game.path_join("project.godot"), FileAccess.WRITE).store_string("; changed\n")
	said = Main.project_commit(game + "/")
	if said != "commit %s and uncommitted changes in the game" % sha:
		_fail("commit: a changed game named as '%s'" % said)
	OS.move_to_trash(base)


func _sun_checks() -> void:
	var scene := Node3D.new()
	root.add_child(scene)
	var good := _sun()
	scene.add_child(good)
	if ViewShot.check_sun(good) != "":
		_fail("sun: the profile's own sun refused: %s" % ViewShot.check_sun(good))
	good.free()
	const SIZE := "rendering/lights_and_shadows/directional_shadow/size"
	const SOFT := "rendering/lights_and_shadows/directional_shadow/soft_shadow_filter_quality"
	# name expected in the refusal: what to change.
	var changes := {
		"shadow_enabled": func(s: DirectionalLight3D) -> void: s.shadow_enabled = false,
		"directional_shadow_max_distance": func(s: DirectionalLight3D) -> void: s.directional_shadow_max_distance = 2000.0,
		"global basis": func(s: DirectionalLight3D) -> void: s.rotation_degrees = Vector3(-30.0, -40.0, 0.0),
		"light_energy": func(s: DirectionalLight3D) -> void: s.light_energy = 0.5,
		"light_color": func(s: DirectionalLight3D) -> void: s.light_color = Color(1.0, 0.9, 0.8),
		"light_indirect_energy": func(s: DirectionalLight3D) -> void: s.light_indirect_energy = 0.5,
		"light_specular": func(s: DirectionalLight3D) -> void: s.light_specular = 0.2,
		"light_angular_distance": func(s: DirectionalLight3D) -> void: s.light_angular_distance = 2.0,
		"shadow_bias": func(s: DirectionalLight3D) -> void: s.shadow_bias = 0.3,
		"shadow_blur": func(s: DirectionalLight3D) -> void: s.shadow_blur = 2.0,
		"directional_shadow_mode": func(s: DirectionalLight3D) -> void: s.directional_shadow_mode = DirectionalLight3D.SHADOW_PARALLEL_2_SPLITS,
		"directional_shadow_pancake_size": func(s: DirectionalLight3D) -> void: s.directional_shadow_pancake_size = 20.0,
		"sky_mode": func(s: DirectionalLight3D) -> void: s.sky_mode = DirectionalLight3D.SKY_MODE_LIGHT_ONLY,
		"visible": func(s: DirectionalLight3D) -> void: s.visible = false,
		"turned by its parent": func(s: DirectionalLight3D) -> void: (s.get_parent() as Node3D).rotation_degrees.y = 20.0,
		"SecondLight": func(s: DirectionalLight3D) -> void:
			var other := OmniLight3D.new()
			other.name = "SecondLight"
			s.get_parent().add_child(other),
		SIZE: func(_s: DirectionalLight3D) -> void: ProjectSettings.set_setting(SIZE, 2048),
		SOFT: func(_s: DirectionalLight3D) -> void: ProjectSettings.set_setting(SOFT, 5),
	}
	var settings := {SIZE: ProjectSettings.get_setting(SIZE), SOFT: ProjectSettings.get_setting(SOFT)}
	for name: String in changes:
		var holder := Node3D.new()
		scene.add_child(holder)
		var sun := _sun()
		holder.add_child(sun)
		(changes[name] as Callable).call(sun)
		var expect := "global basis" if name == "turned by its parent" else name
		var why := ViewShot.check_sun(sun)
		if why.find(expect) < 0:
			_fail("sun: %s, not refused by name (check_sun: '%s')" % [name, why])
		var shot := _shot()
		var error := shot.make_camera(scene, sun, Vector2.ZERO, 1.7)
		if error.find(expect) < 0 or shot.viewport != null:
			_fail("sun: %s, the shot made anyway or not refused by name ('%s')" % [name, error])
		holder.free()
		for key: String in settings:
			ProjectSettings.set_setting(key, settings[key])
	scene.free()


## A made-up scene as the game's: its environment in a WorldEnvironment,
## the profile's sun, a ground plane, boxes out to 2.5 km and the game's
## camera (the window's) where the shot's is.
func _scene() -> Node3D:
	var scene := Node3D.new()
	# The game's base look (main.gd reads the same).
	var environment := ViewShot.capture_environment()
	var world := WorldEnvironment.new()
	world.name = "World"
	world.environment = environment
	scene.add_child(world)
	scene.add_child(_sun())
	var ground := MeshInstance3D.new()
	var plane := PlaneMesh.new()
	plane.size = Vector2(8000.0, 8000.0)
	ground.mesh = plane
	scene.add_child(ground)
	for box: Array in [[Vector3(1.5, 0, -6), 1.0], [Vector3(-4, 0, -25), 4.0], [Vector3(10, 0, -120), 20.0], [Vector3(-60, 0, -600), 80.0], [Vector3(300, 0, -2500), 300.0]]:
		var node := MeshInstance3D.new()
		var mesh := BoxMesh.new()
		mesh.size = Vector3.ONE * float(box[1])
		var material := StandardMaterial3D.new()
		material.albedo_color = Color(0.8, 0.45, 0.3)
		mesh.material = material
		node.mesh = mesh
		node.position = box[0] + Vector3(0, float(box[1]) * 0.5, 0)
		node.rotation_degrees.y = 30.0
		scene.add_child(node)
	var camera := Camera3D.new()
	camera.name = "GameCamera"
	camera.position = Vector3(0, 1.7, 0)
	camera.fov = 70.0
	camera.far = 11000.0
	scene.add_child(camera)
	return scene


func _plain(v: Variant) -> Variant:
	if v is Color:
		return [v.r, v.g, v.b, v.a]
	if v is Vector3:
		return [v.x, v.y, v.z]
	return v


func _same(a: Variant, b: Variant) -> bool:
	a = _plain(a)
	b = _plain(b)
	if a is Array and b is Array:
		if a.size() != b.size():
			return false
		for i in a.size():
			if not _same(a[i], b[i]):
				return false
		return true
	if (a is float or a is int) and (b is float or b is int) and not (a is bool or b is bool):
		return is_equal_approx(float(a), float(b))
	return typeof(a) == typeof(b) and a == b


func _capture_block(scene: Node3D) -> void:
	var sun: DirectionalLight3D = scene.get_child(1)
	var shot := _shot()
	var error := shot.make_camera(scene, sun, Vector2.ZERO, 1.7)
	if error != "":
		_fail("capture_block: the shot refused: %s" % error)
		return
	var block := shot.capture_block()
	var name: String = block.get("profile", "")
	if not is_equal_approx(sun.directional_shadow_pancake_size, 200.0):
		_fail("capture_block: long roof triangles need 200 m of shadow caster depth, got %s" % sun.directional_shadow_pancake_size)
	if name != "view-shot-5":
		_fail("capture_block: native lighting and the white-balanced ambient require view-shot-5, got %s" % name)
	if not is_equal_approx(snappedf(ViewShot.HORIZON.get_luminance(), 0.001), ViewShot.NEUTRAL_AMBIENT.r) or ViewShot.NEUTRAL_AMBIENT.r != ViewShot.NEUTRAL_AMBIENT.g or ViewShot.NEUTRAL_AMBIENT.r != ViewShot.NEUTRAL_AMBIENT.b:
		_fail("capture_block: the neutral ambient %s is not a grey of the horizon's luminance %.3f" % [ViewShot.NEUTRAL_AMBIENT, ViewShot.HORIZON.get_luminance()])
	for key: String in ["ssao_enabled", "ssil_enabled", "sdfgi_enabled", "ssr_enabled", "volumetric_fog_enabled", "glow_enabled"]:
		var enabled := key not in ["sdfgi_enabled", "volumetric_fog_enabled", "glow_enabled"]
		if block.environment.get(key) != enabled or (scene.get_node("World") as WorldEnvironment).environment.get(key) != enabled:
			_fail("capture_block: native game and shot must both set %s to %s" % [key, enabled])
	if name == "" or name != str(ViewShot.CAPTURE.get("name", "")):
		_fail("capture_block: profile '%s', not the profile's name '%s'" % [name, ViewShot.CAPTURE.get("name", "")])
	# Every value of the profile appears as applied, and nothing else: the
	# loader's settings and the renderer are the sidecar's own fields.
	for group: String in ["environment", "sky", "camera_attributes", "viewport", "sun", "project"]:
		var values: Dictionary = ViewShot.CAPTURE.get(group, {})
		var got_group: Dictionary = block.get(group, {})
		if values.is_empty() or got_group.keys() != values.keys():
			_fail("capture_block: %s holds %s, the profile %s" % [group, got_group.keys(), values.keys()])
		for key: String in values:
			if not _same(got_group.get(key, null), values[key]):
				_fail("capture_block: %s.%s applied as %s, the profile's %s" % [group, key, got_group.get(key, null), values[key]])
	for extra: String in ["streaming", "renderer", "loader"]:
		if block.has(extra):
			_fail("capture_block: holds %s, a field the sidecar has elsewhere" % extra)
	var text := JSON.stringify(ViewShot.json_safe(block))
	if text.find("(") >= 0 or not JSON.parse_string(text) is Dictionary:
		_fail("capture_block: not plain JSON: %s" % text.left(200))
	# Read back, not echoed: one value changed on each object after the build.
	shot.camera.environment.tonemap_mode = Environment.TONE_MAPPER_LINEAR
	(shot.camera.environment.sky.sky_material as ProceduralSkyMaterial).sky_top_color = Color(1.0, 0.0, 0.0)
	(shot.camera.attributes as CameraAttributesPractical).dof_blur_far_enabled = true
	shot.viewport.msaa_3d = Viewport.MSAA_DISABLED
	sun.light_energy = 0.25
	ProjectSettings.set_setting("rendering/lights_and_shadows/directional_shadow/size", 1024)
	var later := shot.capture_block()
	var shown := {
		"environment.tonemap_mode": later.environment.tonemap_mode == Environment.TONE_MAPPER_LINEAR,
		"sky.sky_top_color": _same(later.sky.sky_top_color, Color(1.0, 0.0, 0.0)),
		"camera_attributes.dof_blur_far_enabled": later.camera_attributes.dof_blur_far_enabled == true,
		"viewport.msaa_3d": later.viewport.msaa_3d == Viewport.MSAA_DISABLED,
		"sun.light_energy": _same(later.sun.light_energy, 0.25),
		"project.directional_shadow/size": later.project["rendering/lights_and_shadows/directional_shadow/size"] == 1024,
	}
	for key: String in shown:
		if not shown[key]:
			_fail("capture_block: %s changed after the build, the block does not show it (it echoes, not reads back)" % key)
	sun.light_energy = float(ViewShot.CAPTURE.sun.light_energy)
	ProjectSettings.set_setting("rendering/lights_and_shadows/directional_shadow/size", ViewShot.CAPTURE.project["rendering/lights_and_shadows/directional_shadow/size"])
	shot.viewport.free()
	# The top view: the same profile but no haze.
	var top := _shot(TOP)
	error = top.make_camera(scene, sun, Vector2.ZERO, 0.0)
	if error != "":
		_fail("capture_block: the top view refused: %s" % error)
		return
	var top_block := top.capture_block()
	if (top_block.get("environment", {}) as Dictionary).get("fog_enabled", null) != false:
		_fail("capture_block: the top view's fog_enabled is %s, not false" % (top_block.get("environment", {}) as Dictionary).get("fog_enabled", null))
	if (top_block.get("environment", {}) as Dictionary).get("tonemap_mode", null) != ViewShot.CAPTURE.environment.tonemap_mode:
		_fail("capture_block: the top view's tonemap is not the profile's")
	top.viewport.free()


func _frames() -> void:
	for i in FRAMES:
		await RenderingServer.frame_post_draw


## Equal-age fresh viewports. Two control renders of the same static
## meshes can differ even in the same frame. Measure that noise separately
## from the byte-exact isolation check on dynamic meshes.
func _indirect(scene: Node3D) -> void:
	var sun: DirectionalLight3D = scene.get_child(1)
	var images: Array[Image] = []
	for i in 3:
		var shot := _shot()
		var error := shot.make_camera(scene, sun, Vector2.ZERO, 1.7)
		if error != "":
			_fail("indirect: the shot refused: %s" % error)
			return
		if i == 2:
			shot.camera.environment.sdfgi_enabled = true
		await _frames()
		images.append(shot.viewport.get_texture().get_image())
		shot.viewport.free()
	var noise := _changed(images[0], images[1])
	var effect := mini(_changed(images[0], images[2]), _changed(images[1], images[2]))
	print("indirect: %d px changed with SDFGI, %d px between controls" % [effect, noise])
	if noise < 0 or effect <= 5 * noise:
		_fail("indirect: SDFGI made no change beyond the difference between controls")


func _shots(scene: Node3D) -> Dictionary:
	var sun: DirectionalLight3D = scene.get_child(1)
	var shots := {}
	for request: String in [VIEW, TOP]:
		var shot := _shot(request)
		var error := shot.make_camera(scene, sun, Vector2.ZERO, 1.7)
		if error != "":
			_fail("isolated: the shot refused: %s" % error)
			return {}
		shots[request] = shot
	return shots


func _isolated(scene: Node3D) -> void:
	(scene.get_node("GameCamera") as Camera3D).current = true
	# Compare the same rendered frame in fresh viewports. GI accumulates
	# light over time, so frames 30 and 60 can differ in one viewport.
	var before := {}
	var profiles := {}
	for i in 2:
		var controls := _shots(scene)
		if controls.is_empty():
			return
		await _frames()
		for request: String in controls:
			var viewport := (controls[request] as ViewShot).viewport
			var image := viewport.get_texture().get_image()
			if i == 0:
				profiles[request] = (controls[request] as ViewShot).capture_block()
				before[request] = image
			elif (before[request] as Image).get_data() != image.get_data():
				_fail("isolated: two pictures of the same scene differ (%s, %d px): the noise floor is not zero here" % [request, _changed(before[request], image)])
			viewport.free()
	var window_before := root.get_texture().get_image()
	var shots := _shots(scene)
	if shots.is_empty():
		return
	# The game's look changed, everything the profile pins.
	var world: WorldEnvironment = scene.get_node("World")
	var environment := world.environment
	environment.tonemap_mode = Environment.TONE_MAPPER_LINEAR
	environment.tonemap_exposure = 1.6
	environment.ambient_light_energy = 0.0
	environment.reflected_light_source = Environment.REFLECTION_SOURCE_DISABLED
	(environment.sky.sky_material as ProceduralSkyMaterial).sky_top_color = Color(0.9, 0.2, 0.2)
	(environment.sky.sky_material as ProceduralSkyMaterial).sky_horizon_color = Color(0.2, 0.9, 0.2)
	environment.ssao_enabled = false
	environment.ssil_enabled = false
	environment.sdfgi_enabled = true
	environment.glow_enabled = true
	environment.volumetric_fog_enabled = true
	environment.ssr_enabled = false
	environment.adjustment_enabled = true
	environment.adjustment_saturation = 0.2
	environment.fog_enabled = true
	environment.fog_mode = Environment.FOG_MODE_DEPTH
	environment.fog_depth_end = 300.0
	var attributes := CameraAttributesPractical.new()
	attributes.dof_blur_far_enabled = true
	attributes.dof_blur_far_distance = 20.0
	attributes.dof_blur_far_transition = 10.0
	attributes.dof_blur_near_enabled = true
	attributes.auto_exposure_enabled = true
	world.camera_attributes = attributes
	root.msaa_3d = Viewport.MSAA_DISABLED
	root.screen_space_aa = Viewport.SCREEN_SPACE_AA_FXAA
	root.use_taa = true
	root.scaling_3d_mode = Viewport.SCALING_3D_MODE_BILINEAR
	root.scaling_3d_scale = 0.5
	root.use_debanding = true
	# Shots made after the change (what each would copy when made).
	var later := _shots(scene)
	if later.is_empty():
		return
	await _frames()
	var window_after := root.get_texture().get_image()
	if window_before.get_data() == window_after.get_data():
		_fail("isolated: the control failed: the window's own picture did not change with the game's look")
	for request: String in [VIEW, TOP]:
		var kind := "top view" if request == TOP else "perspective view"
		for pair: Array in [["made before the change", shots[request]], ["made after the change", later[request]]]:
			if profiles[request] != (pair[1] as ViewShot).capture_block():
				_fail("isolated: the %s %s changed its capture settings" % [kind, pair[0]])
			var after: Image = (pair[1] as ViewShot).viewport.get_texture().get_image()
			var was: Image = before[request]
			if was.get_size() != after.get_size() or was.get_data() != after.get_data():
				_fail("isolated: the %s %s differs from the shot as shipped: %d of %d px" % [kind, pair[0], _changed(was, after), was.get_width() * was.get_height()])
			else:
				print("isolated: the %s %s unchanged (%d x %d); the window's picture changed (%d px)" % [kind, pair[0], was.get_width(), was.get_height(), _changed(window_before, window_after)])


## Pixels where any channel differs (sizes alike), or -1 when sizes differ.
func _changed(a: Image, b: Image) -> int:
	if a.get_size() != b.get_size():
		return -1
	a.convert(Image.FORMAT_RGBA8)
	b.convert(Image.FORMAT_RGBA8)
	var da := a.get_data()
	var db := b.get_data()
	var n := 0
	for i in range(0, da.size(), 4):
		if da[i] != db[i] or da[i + 1] != db[i + 1] or da[i + 2] != db[i + 2]:
			n += 1
	return n


func _holes(scene: Node3D) -> void:
	var shot := ViewShot.from_args(PackedStringArray([VIEW, "--shot=unused.png", "--size=480x300", "--hole-checker"]))
	var error := shot.make_camera(scene, scene.get_child(1), Vector2.ZERO, 1.7)
	if error != "":
		_fail(error)
		return
	var floor_mesh := scene.get_child(2) as MeshInstance3D
	for covered in [true, false]:
		floor_mesh.visible = covered
		await _frames()
		var image := shot.viewport.get_texture().get_image()
		var green := 0
		var black := 0
		for x in range(40, 440):
			var c := image.get_pixel(x, 250)
			if c.g > 0.65 and c.r < 0.2 and c.b < 0.2:
				green += 1
			if c.g < 0.12 and c.r < 0.12 and c.b < 0.12:
				black += 1
			var sky := image.get_pixel(x, 30)
			if sky.g > 0.65 and sky.r < 0.2 and sky.b < 0.2:
				_fail("hole checker crossed the horizon")
				break
		if (covered and green > 0) or (not covered and (green < 130 or black < 130)):
			_fail("hole checker: covered=%s green=%d black=%d" % [covered, green, black])
	floor_mesh.visible = true
	shot.viewport.free()


## Section neutral: a neutral grey under the base look alone (its
## environment and sun as the game makes them), on a ground of dull grey.
func _neutral() -> void:
	var scene := Node3D.new()
	var world := WorldEnvironment.new()
	world.environment = ViewShot.capture_environment()
	scene.add_child(world)
	var sun := _sun()
	scene.add_child(sun)
	var ground := MeshInstance3D.new()
	var plane := PlaneMesh.new()
	plane.size = Vector2(400.0, 400.0)
	var dirt := StandardMaterial3D.new()
	dirt.albedo_color = Color(0.35, 0.35, 0.33)
	dirt.roughness = 0.95
	plane.material = dirt
	ground.mesh = plane
	scene.add_child(ground)
	var face := MeshInstance3D.new()
	scene.add_child(face)
	var camera := Camera3D.new()
	camera.fov = 40.0
	scene.add_child(camera)
	root.add_child(scene)
	camera.current = true
	var grey := StandardMaterial3D.new()
	grey.albedo_color = Color(0.5, 0.5, 0.5)
	grey.roughness = 0.85
	# The sun's light falls along its -z: its +z points to the sun.
	var toward := sun.global_transform.basis.z
	var level := Vector3(toward.x, 0.0, toward.z).normalized()
	for side: Array in [["sun", level], ["shade", -level], ["roof", Vector3.UP]]:
		var normal: Vector3 = side[1]
		var roof := normal == Vector3.UP
		var along := Vector3(1, 0, 0) if roof else Vector3.UP.cross(normal).normalized()
		var across := Vector3(0, 0, 1) if roof else Vector3.UP
		var centre := Vector3(0, 6, 0) if roof else Vector3(0, 4, 0)
		var tool := SurfaceTool.new()
		tool.begin(Mesh.PRIMITIVE_TRIANGLES)
		tool.set_material(grey)
		var a := along * 4.5
		var b := across * 3.5
		for p: Vector3 in [centre - a - b, centre + a + b, centre + a - b, centre - a - b, centre - a + b, centre + a + b]:
			tool.set_normal(normal)
			tool.add_vertex(p)
		face.mesh = tool.commit()
		camera.look_at_from_position(centre + normal * 20.0 + (Vector3(0, 0, 0.01) if roof else Vector3.ZERO), centre, Vector3(0, 0, -1) if roof else Vector3.UP)
		await _frames()
		var picture := root.get_texture().get_image()
		var middle := picture.get_size() / 2
		var sum := Color(0, 0, 0)
		var n := 0
		for dx in range(-20, 21, 4):
			for dy in range(-20, 21, 4):
				sum += picture.get_pixel(middle.x + dx, middle.y + dy)
				n += 1
		var c := sum / float(n)
		var cast := c.b8 - c.r8
		print("neutral: %s rgb(%d, %d, %d), blue over red %d (at most %d)" % [side[0], c.r8, c.g8, c.b8, cast, NEUTRAL_MAX[side[0]]])
		if cast > NEUTRAL_MAX[side[0]]:
			_fail("neutral: a neutral grey %s draws rgb(%d, %d, %d), blue over red %d: more than %d (the light is not white-balanced)" % [side[0], c.r8, c.g8, c.b8, cast, NEUTRAL_MAX[side[0]]])
	scene.queue_free()
