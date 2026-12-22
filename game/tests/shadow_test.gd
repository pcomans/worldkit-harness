extends SceneTree
## A building's shadow does not depend on where the camera looks (needs a
## window: run without --headless; run it on both renderers):
##
##   Godot --path game --rendering-method gl_compatibility --script res://tests/shadow_test.gd -- --world=real --world-file=<the world tree's tileset.json> [--out=<dir>]
##   Godot --path game --rendering-method forward_plus --script res://tests/shadow_test.gd -- --world=real --world-file=<the world tree's tileset.json> [--out=<dir>]
##
## At a spot chosen from the world round its start (the tallest building
## built once it has loaded: Place.buildings; a tall building's shadow, part of it
## once missing on the web: ViewShot.CAPTURE.sun): 20 m over the
## tallest building's foot (or 35, 50), in its shadow, its radius and 25 m
## (or 40 to 130) from its middle along the sun's light (or 25 degrees
## either side): the first where no camera of the five stands inside a
## building; and 20 m east, west, north and south of it, the camera turns
## in place through seven headings, pitched 25 degrees down. Points on a
## 3 m grid around (the roofs and the ground under them, found by a ray
## down; none within STEP_REACH_M of a step such as a wall's foot or a roof's
## edge, whose pixel is on an edge of the scene even where lit wall and lit
## ground are drawn alike) are read in every frame that sees them unhidden, drawn with the
## game's 2D layer hidden (the 3D view alone; the run stops, not run, while
## any 2D is still drawn). At each heading the same view is drawn a second
## time with the sun's shadows off, and a point's frame is judged only where
## that picture is one colour within EDGE_PX of it: on an edge of the scene
## itself (a wall's foot, one ground colour against another) the pixel a
## point lands on is either side by a fraction of a pixel, whatever the
## shadows do. Shadow edges, acne and swimming are not in that picture, so
## they are never left out. Their brightness
## may not change between frames by more than JUMP_SHARE of the spot's own
## lit-against-shadow difference (a flip between lit and shadowed, not
## shading that moves with the view inside a large shadow). Fails when more
## than MAX_JUMPING of the points judged twice or more do (a shadow cut or
## shown by the view frustum, acne or a swimming shadow flips many; aliasing
## and fog a handful). And each spot must show a shadow: of the points seen,
## between MIN_SHADOWED and 1 - MIN_SHADOWED stand in shadow (a ray to the
## sun meets something) and those are drawn MIN_DARKER darker than the lit
## ones; else the steadiness proves nothing. `--pancake=<m>` overrides the
## sun's pancake size, to see the check fail; `--out=<dir>` saves the
## frames. Exit 1 on failure, on a script error, or when not every spot was
## judged (tests/support/test_run.gd). Drawn while the window is covered or
## minimized, and `--give-focus-to=<bundle id>` hands the keyboard focus back
## (tests/support/window_run.gd).

const Place := preload("res://tests/support/place.gd")
const MOVES := [Vector3.ZERO, Vector3(20, 0, 0), Vector3(-20, 0, 0), Vector3(0, 0, -20), Vector3(0, 0, 20)]
const YAWS := [-90.0, -60.0, -30.0, 0.0, 30.0, 60.0, 90.0]
const PITCH := -25.0
const GRID_M := 3.0
const REACH_M := 70.0
## A point changing with the view by more than this share of its spot's
## lit-against-shadow brightness difference jumps.
const JUMP_SHARE := 0.5
const MAX_JUMPING := 0.02
## A spot must show a shadow: this share of the points judged, at least, in
## shadow (and as much lit), the shadowed ones drawn MIN_DARKER darker.
const MIN_SHADOWED := 0.05
const MIN_DARKER := 0.05
## A point's frame is judged only where the view drawn without shadows is
## one colour within this many pixels of it (_colour_spread under a jump).
const EDGE_PX := 2
## A grid point within this of a step higher or lower than STEP_M is left
## out (_at_step).
const STEP_REACH_M := 0.5
const STEP_M := 0.3
const TestRun := preload("res://tests/support/test_run.gd")
const WindowRun := preload("res://tests/support/window_run.gd")

var out := ""
var pancake := -1.0
var failures := PackedStringArray()
var run: TestRun
## Grid points _points left out at a step, for the last call.
var _left_out := 0


func _initialize() -> void:
	for arg in OS.get_cmdline_user_args():
		if arg.begins_with("--out="):
			out = arg.trim_prefix("--out=")
		if arg.begins_with("--pancake="):
			pancake = float(arg.trim_prefix("--pancake="))
	if out != "":
		DirAccess.make_dir_recursive_absolute(out)
	run = TestRun.start("shadow_test", MOVES.map(func(m: Vector3) -> String: return "at%+d%+d" % [m.x, m.z]), self, func() -> PackedStringArray: return failures, 600.0) as TestRun
	run.main(_run)


func _run() -> void:
	if not WindowRun.start(self):
		return
	var main: Node3D = (load("res://main.tscn") as PackedScene).instantiate()
	root.add_child(main)
	while main.player == null or not main.loader.is_loaded():
		await process_frame
	var loader: WorldLoader = main.loader
	if pancake >= 0.0:
		main.sun.directional_shadow_pancake_size = pancake
	# No 2D over the frames: the game's whole 2D layer (debug text and its
	# backing, distance buttons, the where-on-Earth panel, any panel added
	# later) hidden, so the frames are the 3D view alone; 2D pixels over a
	# point read as the point changing with the view (2026-11-24: the backing
	# and the indicator, left drawn, made 100 of 143 jumping points).
	main.ui.visible = false
	var drawn_2d := _visible_2d(main)
	if not drawn_2d.is_empty():
		for move: Vector3 in MOVES:
			run.not_run("at%+d%+d" % [move.x, move.z], "2D still drawn over the 3D view: %s" % ", ".join(drawn_2d))
		return
	main.player.set_enabled(false)
	var camera := Camera3D.new()
	camera.fov = 70.0
	camera.near = 0.08
	camera.far = 6000.0
	main.add_3d(camera)
	print("renderer %s, pancake %.0f m" % [RenderingServer.get_current_rendering_method(), main.sun.directional_shadow_pancake_size])
	var buildings := Place.buildings(loader)
	var tallest := Place.most(buildings, "height")
	if tallest.is_empty():
		for move: Vector3 in MOVES:
			run.not_run("at%+d%+d" % [move.x, move.z], "the place has no building to cast a shadow")
		return
	var light: Vector3 = -main.sun.global_transform.basis.z
	var shade := Vector2(light.x, light.z).normalized()
	# The nearest of these distances out along the light where no eye of the
	# five stands inside a building (the camera would see its inside).
	var spot := Vector3.INF
	for lift: float in [20.0, 35.0, 50.0]:
		for out_m: float in [25.0, 40.0, 60.0, 80.0, 100.0, 130.0]:
			for turn: float in [0.0, 25.0, -25.0]:
				var spot2: Vector2 = tallest.center + shade.rotated(deg_to_rad(turn)) * (float(tallest.radius) + out_m)
				var at := Vector3(spot2.x, float(tallest.base) + lift, spot2.y)
				if spot == Vector3.INF and MOVES.all(func(m: Vector3) -> bool: return not _in_building(buildings, at + m)):
					spot = at
	if spot == Vector3.INF:
		for move: Vector3 in MOVES:
			run.not_run("at%+d%+d" % [move.x, move.z], "every spot tried in the tallest building's shadow has a camera inside a building")
		return
	print("spot (%.1f, %.1f, %.1f): in the shadow of the tallest building (%.0f m) at (%.1f, %.1f)" % [spot.x, spot.y, spot.z, tallest.height, tallest.center.x, tallest.center.y])
	for move: Vector3 in MOVES:
		var eye: Vector3 = spot + move
		while not loader.ring_ready(Vector2(eye.x, eye.z)) or not loader.level1_ready(Vector2(eye.x, eye.z)):
			main.player.global_position = eye
			await process_frame
		main.player.global_position = eye
		await _frames(10)
		var points := _points(main, eye)
		print("at %+d,%+d: %d grid points on roofs and ground, %d more left out at a step" % [move.x, move.z, points.size(), _left_out])
		# Which points stand in a shadow: a ray from each towards the sun
		# meets something.
		var space0 := main.get_world_3d().direct_space_state
		var shadowed := []
		for p: Vector3 in points:
			shadowed.append(not space0.intersect_ray(PhysicsRayQueryParameters3D.create(p + Vector3.UP * 0.1, p - light * 600.0, WorldLoader.WORLD_LAYER)).is_empty())
		var seen := {}
		# Per point and frame, how much the colour of the view drawn without
		# shadows varies round its pixel (_colour_spread): on an edge of the
		# scene itself its pixel is not one value.
		var spread := {}
		for yaw: float in YAWS:
			camera.global_transform = Transform3D(Basis.from_euler(Vector3(deg_to_rad(PITCH), deg_to_rad(yaw), 0.0)), eye)
			camera.current = true
			var image := await _frame()
			var shadows: bool = main.sun.shadow_enabled
			main.sun.shadow_enabled = false
			var plain := await _frame()
			main.sun.shadow_enabled = shadows
			if out != "":
				image.save_png(out.path_join("at%+d%+d_yaw%+d.png" % [move.x, move.z, yaw]))
				plain.save_png(out.path_join("at%+d%+d_yaw%+d_no_shadows.png" % [move.x, move.z, yaw]))
			var space := main.get_world_3d().direct_space_state
			for i in points.size():
				var p: Vector3 = points[i]
				if camera.is_position_behind(p):
					continue
				var px := camera.unproject_position(p)
				if px.x < EDGE_PX or px.y < EDGE_PX or px.x >= image.get_width() - EDGE_PX or px.y >= image.get_height() - EDGE_PX:
					continue
				var hit := space.intersect_ray(PhysicsRayQueryParameters3D.create(eye, p, WorldLoader.WORLD_LAYER))
				if not hit.is_empty() and (hit.position as Vector3).distance_to(p) > 0.3:
					continue
				var at_px := Vector2i(px)
				seen.get_or_add(i, []).append(image.get_pixelv(at_px).get_luminance())
				spread.get_or_add(i, []).append(_colour_spread(plain, at_px))
		var twice := 0
		var jumping := 0
		var in_shadow := 0
		var shadow_luma := 0.0
		var lit_luma := 0.0
		for i: int in seen:
			var lumas: Array = seen[i]
			if lumas.size() < 2:
				continue
			twice += 1
			var mean: float = lumas.reduce(func(a: float, b: float) -> float: return a + b, 0.0) / lumas.size()
			if shadowed[i]:
				in_shadow += 1
				shadow_luma += mean
			else:
				lit_luma += mean
		# A shadow is in view: enough of the points judged stand in one, and
		# they are drawn darker than the lit ones (else this spot shows no
		# shadow and the steadiness above proves nothing about shadows).
		var share := float(in_shadow) / maxf(1.0, float(twice))
		var darker := (lit_luma / maxf(1.0, float(twice - in_shadow))) - (shadow_luma / maxf(1.0, float(in_shadow)))
		var shade_line := "at %+d,%+d: %d of %d points seen twice or more in a shadow (%.0f%%), drawn %.2f darker than the lit ones" % [move.x, move.z, in_shadow, twice, 100.0 * share, darker]
		print(shade_line)
		if share < MIN_SHADOWED or share > 1.0 - MIN_SHADOWED:
			failures.append(shade_line + ": no shadow edge in view (needs %.0f%% to %.0f%% in shadow)" % [100.0 * MIN_SHADOWED, 100.0 * (1.0 - MIN_SHADOWED)])
			run.done("at%+d%+d" % [move.x, move.z])
			continue
		elif darker < MIN_DARKER:
			# No lit-against-shadow difference to measure jumps against: failed
			# for that alone.
			failures.append(shade_line + ": the shadow is not drawn (needs %.2f darker)" % MIN_DARKER)
			run.done("at%+d%+d" % [move.x, move.z])
			continue
		# A point jumps when its brightness changes with the view by a good
		# share of this spot's own lit-against-shadow difference: a shadow cut
		# or shown by the view flips it by about that much; shading that moves
		# with the view inside a large shadow does not.
		# Only frames where the view drawn without shadows is one colour round
		# the point (varies by less than a jump within EDGE_PX, in any colour
		# channel) are judged: on an edge of the scene (a wall's foot, magenta
		# against a pavement; a lit wall and lit ground can be equally bright
		# in different colours) the pixel a point lands on is either side by a
		# fraction of a pixel. Shadow edges and acne are not in that picture,
		# so frames on them are always judged.
		var jump := JUMP_SHARE * darker
		var judged := 0
		for i: int in seen:
			var flat := []
			for k in (seen[i] as Array).size():
				if float(spread[i][k]) <= jump:
					flat.append(seen[i][k])
			if flat.size() < 2:
				continue
			judged += 1
			if flat.max() - flat.min() > jump:
				jumping += 1
		var fraction := float(jumping) / maxf(1.0, float(judged))
		var line := "at %+d,%+d: %d points judged twice or more (%d more seen only on an edge of the scene), %d change brightness with the view by over %.2f (%.0f%% of its lit-against-shadow %.2f) (%.1f%%)" % [move.x, move.z, judged, twice - judged, jumping, jump, 100.0 * JUMP_SHARE, darker, 100.0 * fraction]
		print(line)
		if judged < 200:
			failures.append(line + ": too few points to judge")
		elif fraction > MAX_JUMPING:
			failures.append(line)
		run.done("at%+d%+d" % [move.x, move.z])


func _in_building(buildings: Array, p: Vector3) -> bool:
	for b: Dictionary in buildings:
		if p.y > float(b.base) + float(b.height) or p.x < b.lo.x - 2.0 or p.x > b.hi.x + 2.0 or p.z < b.lo.y - 2.0 or p.z > b.hi.y + 2.0:
			continue
		for ring: PackedVector2Array in b.rings:
			if Geometry2D.is_point_in_polygon(Vector2(p.x, p.z), ring):
				return true
	return false


## The grid's points on whatever is uppermost (roofs, ground), a few
## centimetres above it.
func _points(main: Node3D, eye: Vector3) -> PackedVector3Array:
	var space := main.get_world_3d().direct_space_state
	var points := PackedVector3Array()
	_left_out = 0
	var steps := int(REACH_M / GRID_M)
	for ix in range(-steps, steps + 1):
		for iz in range(-steps, steps + 1):
			var x := eye.x + ix * GRID_M + 0.37
			var z := eye.z + iz * GRID_M + 0.61
			var hit := space.intersect_ray(PhysicsRayQueryParameters3D.create(Vector3(x, 300.0, z), Vector3(x, -100.0, z), WorldLoader.WORLD_LAYER))
			if hit.is_empty() or (hit.normal as Vector3).y <= 0.9:
				continue
			if _at_step(space, hit.position):
				_left_out += 1
			else:
				points.append((hit.position as Vector3) + Vector3.UP * 0.05)
	return points


## Whether a point stands within STEP_REACH_M of a step: a wall's foot, a
## roof's edge, a kerb (the uppermost surface there more than STEP_M higher
## or lower). Its pixel is on an edge of the scene however the scene is
## coloured: lit wall and lit pavement can be drawn alike, so the view
## without shadows does not always show that edge.
func _at_step(space: PhysicsDirectSpaceState3D, at: Vector3) -> bool:
	for d: Vector2 in [Vector2(1, 0), Vector2(-1, 0), Vector2(0, 1), Vector2(0, -1)]:
		var x := at.x + d.x * STEP_REACH_M
		var z := at.z + d.y * STEP_REACH_M
		var hit := space.intersect_ray(PhysicsRayQueryParameters3D.create(Vector3(x, 300.0, z), Vector3(x, -100.0, z), WorldLoader.WORLD_LAYER))
		if hit.is_empty() or absf((hit.position as Vector3).y - at.y) > STEP_M:
			return true
	return false


## How much the picture's colour varies within EDGE_PX of a pixel: the
## largest of the red, green and blue ranges (largest less smallest).
func _colour_spread(image: Image, at: Vector2i) -> float:
	var lo := Color(INF, INF, INF)
	var hi := Color(-INF, -INF, -INF)
	for dy in range(-EDGE_PX, EDGE_PX + 1):
		for dx in range(-EDGE_PX, EDGE_PX + 1):
			var c := image.get_pixel(at.x + dx, at.y + dy)
			lo = Color(minf(lo.r, c.r), minf(lo.g, c.g), minf(lo.b, c.b))
			hi = Color(maxf(hi.r, c.r), maxf(hi.g, c.g), maxf(hi.b, c.b))
	return maxf(hi.r - lo.r, maxf(hi.g - lo.g, hi.b - lo.b))


## The 2D drawn over the 3D view (each visible Control or Node2D's path),
## none once the game's layer is hidden.
func _visible_2d(main: Node) -> PackedStringArray:
	var drawn := PackedStringArray()
	for node in main.find_children("*", "CanvasItem", true, false):
		# The world's view (WorldView) is the 3D view itself.
		if node != main.view and (node as CanvasItem).is_visible_in_tree():
			drawn.append(str(main.get_path_to(node)))
	return drawn


func _frame() -> Image:
	await _frames(6)
	for i in 2:
		await RenderingServer.frame_post_draw
	return root.get_viewport().get_texture().get_image()


func _frames(n: int) -> void:
	for i in n:
		await process_frame
