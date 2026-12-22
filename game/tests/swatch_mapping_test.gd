extends SceneTree
## A swatch's face-aligned mapping (tile_lit.gdshader; docs/LOOKS.md,
## Textures) as drawn, in a real window, in the renderer it is started with
## (the runner starts it in both: `--rendering-method forward_plus` and
## `gl_compatibility`). Never run --headless (nothing is drawn there).
##
## The game's textured material (WorldLoader.tile_material with a swatch)
## carries a made-up set: a base colour of two stripes, white then black,
## across the image (for u) or down it (for v), a flat normal map, an even
## roughness map; one tile of it covers TILE_M metres. Quads are drawn the
## game's way (positions in the tile's own metres, the lattice at its
## identity) and seen square-on by an orthographic camera:
## - walls facing 0, 30, 45 and 200 degrees, away from the origin: u runs
##   along the face to the right seen from outside (UP x the outward normal,
##   written here, not read from the shader), measured from the tile's own
##   origin; v runs down the height, the image's top up;
## - a roof: u east, v south.
## `mapping`: at every point where the expected coordinate is a quarter or
## three quarters into a tile, the picture is light at a quarter and dark at
## three quarters. `sensitivity`: the check sees a fault: u mirrored, a tile
## size half the material's, and v upside down each give wrong points.
## `normal map`: the normal map is applied, green up (OpenGL): on each case
## a grey quad whose normal map leans every texel one way (toward u, against
## u, up the image, down it; 30 degrees) is lit by a sun from the face's
## upper right (along u and up the image) with little ambient: the quad
## leaning toward the sun is brighter than the one leaning away, on both
## axes. A normal map not applied draws the two alike; green read down the
## image swaps the pair up and down.
## Exit 1 on a failure, an error or a section not run (test_run.gd).
## `--out=<prefix>`: each case's picture saved.

const TestRun := preload("res://tests/support/test_run.gd")
const WindowRun := preload("res://tests/support/window_run.gd")
const TILE_M := 2.0
## Frames drawn before a picture is taken (the shader compiled, the frame settled).
const SETTLE := 12
## The quad: WIDTH along the face, HEIGHT up (a wall) or south (a roof), metres.
const WIDTH := 9.0
const HEIGHT := 7.0
## The normal map's lean (degrees) and how much brighter the quad leaning
## toward the sun must be than the one leaning away (luminance, 0 to 1).
const LEAN_DEG := 30.0
const LIT_MARGIN := 0.04

var out := ""
var failures := PackedStringArray()
var run: TestRun
var mesh_node: MeshInstance3D
var camera: Camera3D
var materials := {}
var environment: Environment


func _initialize() -> void:
	for arg in OS.get_cmdline_user_args():
		if arg.begins_with("--out="):
			out = arg.trim_prefix("--out=")
	run = TestRun.start("swatch_mapping_test", ["mapping", "sensitivity", "normal map"], self, func() -> PackedStringArray: return failures, 120.0) as TestRun
	run.main(_run)


func _run() -> void:
	if not WindowRun.start(self):
		return
	var renderer := RenderingServer.get_current_rendering_method()
	print("renderer %s" % renderer)
	_scene()
	# Each case: the outward normal's yaw (degrees from south, +z, toward
	# east, +x), or "roof"; the quad's centre in the tile's own metres.
	var cases := [[0.0, Vector3(7.3, 4.0, -4.1)], [30.0, Vector3(-11.6, 4.0, 5.2)], [45.0, Vector3(3.1, 4.0, 13.7)], [200.0, Vector3(21.4, 4.0, -9.9)], ["roof", Vector3(5.6, 12.0, -3.3)]]
	var wrong := {"u mirrored": 0, "half the tile size": 0, "v upside down": 0}
	for c: Array in cases:
		for axis: String in ["u", "v"]:
			var got: Dictionary = await _case(c[0], c[1], axis)
			print("%s %s %s: %d points, %d wrong; faults seen: %s" % [renderer, c[0], axis, got.points, got.wrong, got.faults])
			if got.points < 20:
				failures.append("%s, %s, %s: only %d points to check" % [renderer, c[0], axis, got.points])
			if got.wrong > 0:
				failures.append("%s, %s, %s: %d of %d points not as mapped (%s)" % [renderer, c[0], axis, got.wrong, got.points, got.detail])
			for f: String in got.faults:
				wrong[f] += got.faults[f]
	run.done("mapping")
	for f: String in wrong:
		print("sensitivity, %s: %d points wrong" % [f, wrong[f]])
		if wrong[f] == 0:
			failures.append("%s, %s: no point wrong: the check would not see this fault" % [renderer, f])
	run.done("sensitivity")
	# The normal map: a sun from each face's upper right, little ambient.
	environment.ambient_light_energy = 0.2
	var sun := DirectionalLight3D.new()
	sun.light_energy = 1.0
	mesh_node.get_parent().add_child(sun)
	for c: Array in cases:
		var lit: Dictionary = await _lean_case(c[0], c[1], sun)
		print("%s %s normal map: lean toward u %.3f, against u %.3f; up the image %.3f, down it %.3f" % [renderer, c[0], lit["+u"], lit["-u"], lit["+v"], lit["-v"]])
		for pair: Array in [["+u", "-u", "toward u"], ["+v", "-v", "up the image"]]:
			if not (lit[pair[0]] - lit[pair[1]] > LIT_MARGIN):
				failures.append("%s, %s, normal map: leaning %s (to the sun) draws %.3f, leaning away %.3f: not brighter by %.2f (the normal map not applied, or read the other way)" % [renderer, c[0], pair[2], lit[pair[0]], lit[pair[1]], LIT_MARGIN])
	run.done("normal map")


## The quad of case `yaw` at `centre`, its material's stripes along `axis`:
## {points, wrong, detail, faults: {fault: points wrong under it}}.
func _case(yaw: Variant, centre: Vector3, axis: String) -> Dictionary:
	var roof := yaw is String
	var normal := Vector3.UP if roof else Vector3(sin(deg_to_rad(yaw)), 0.0, cos(deg_to_rad(yaw)))
	# Along the face and its second direction, as the mapping's contract
	# says: a wall's right seen from outside (UP x normal) and up; a roof's
	# east and south.
	var along := Vector3(1, 0, 0) if roof else Vector3.UP.cross(normal).normalized()
	var across := Vector3(0, 0, 1) if roof else Vector3.UP
	mesh_node.mesh = _quad(centre, along, across, normal, materials[axis])
	camera.size = HEIGHT * 1.6
	var up_hint := Vector3(0, 0, -1) if roof else Vector3.UP
	camera.look_at_from_position(centre + normal * 30.0, centre, up_hint)
	var picture := await _picture()
	if out != "":
		picture.save_png("%s-%s-%s.png" % [out, yaw, axis])
	# The coordinate the contract gives a point: u along / TILE_M from the
	# tile's origin; v down the height (a wall: -y / TILE_M) or south
	# (a roof: z / TILE_M).
	var coord := func(p: Vector3, flip: float, scale: float, v_flip: float) -> float:
		if axis == "u":
			return flip * p.dot(along) / (TILE_M * scale)
		return v_flip * (p.z if roof else -p.y) / (TILE_M * scale)
	var points := []
	for i in range(-40, 41):
		for j in range(-30, 31):
			var p := centre + along * (i * WIDTH / 90.0) + across * (j * HEIGHT / 70.0)
			var f: float = fposmod(coord.call(p, 1.0, 1.0, 1.0), 1.0)
			# Only points well inside a stripe, away from the quad's edge.
			if absf(f - 0.25) < 0.06 or absf(f - 0.75) < 0.06:
				if absi(i) < 38 and absi(j) < 28:
					points.append(p)
	var light := []
	for p: Vector3 in points:
		var px := camera.unproject_position(p)
		light.append(picture.get_pixelv(Vector2i(px.round())).get_luminance())
	var lo: float = light.min()
	var hi: float = light.max()
	var middle := (lo + hi) / 2.0
	var wrong := 0
	var detail := ""
	var faults := {"u mirrored": 0, "half the tile size": 0, "v upside down": 0}
	var under := {"u mirrored": [-1.0, 1.0, 1.0], "half the tile size": [1.0, 0.5, 1.0], "v upside down": [1.0, 1.0, -1.0]}
	for k in points.size():
		var is_light: bool = light[k] > middle
		if (fposmod(coord.call(points[k], 1.0, 1.0, 1.0), 1.0) < 0.5) != is_light:
			wrong += 1
			if detail == "":
				detail = "first at %s, luminance %.3f (light above %.3f)" % [points[k], light[k], middle]
		for f: String in under:
			var a: Array = under[f]
			if (fposmod(coord.call(points[k], a[0], a[1], a[2]), 1.0) < 0.5) != is_light:
				faults[f] += 1
	if hi - lo < 0.2:
		wrong = points.size()
		detail = "no stripes: luminance %.3f to %.3f" % [lo, hi]
	return {"points": points.size(), "wrong": wrong, "detail": detail, "faults": faults}


## The quad of case `yaw` at `centre` in each leaning material, lit by
## `sun` from the face's upper right: {lean: mean luminance of the quad's
## middle}.
func _lean_case(yaw: Variant, centre: Vector3, sun: DirectionalLight3D) -> Dictionary:
	var roof := yaw is String
	var normal := Vector3.UP if roof else Vector3(sin(deg_to_rad(yaw)), 0.0, cos(deg_to_rad(yaw)))
	var along := Vector3(1, 0, 0) if roof else Vector3.UP.cross(normal).normalized()
	var across := Vector3(0, 0, 1) if roof else Vector3.UP
	# Up the image: a wall's up; a roof's north (v runs south).
	var image_up := Vector3(0, 0, -1) if roof else Vector3.UP
	var toward_sun := (normal + along + image_up).normalized()
	sun.look_at_from_position(toward_sun, Vector3.ZERO, normal)
	camera.size = HEIGHT * 1.6
	camera.look_at_from_position(centre + normal * 30.0, centre, Vector3(0, 0, -1) if roof else Vector3.UP)
	var got := {}
	for lean: String in ["+u", "-u", "+v", "-v"]:
		mesh_node.mesh = _quad(centre, along, across, normal, materials[lean])
		var picture := await _picture()
		if out != "":
			picture.save_png("%s-%s-lean%s.png" % [out, yaw, lean])
		var sum := 0.0
		var n := 0
		for i in range(-30, 31, 3):
			for j in range(-20, 21, 3):
				var px := camera.unproject_position(centre + along * (i * WIDTH / 90.0) + across * (j * HEIGHT / 70.0))
				sum += picture.get_pixelv(Vector2i(px.round())).get_luminance()
				n += 1
		got[lean] = sum / n
	return got


func _picture() -> Image:
	for k in SETTLE:
		await process_frame
	return root.get_texture().get_image()


## A sky and a sun as the game's, an orthographic camera, the lattice at its
## identity; the two textured materials (stripes across for u, down for v).
func _scene() -> void:
	var world := Node3D.new()
	root.add_child(world)
	environment = Environment.new()
	environment.background_mode = Environment.BG_COLOR
	environment.background_color = Color(0.5, 0.5, 0.5)
	environment.ambient_light_source = Environment.AMBIENT_SOURCE_COLOR
	environment.ambient_light_color = Color.WHITE
	environment.ambient_light_energy = 1.0
	var we := WorldEnvironment.new()
	we.environment = environment
	world.add_child(we)
	RenderingServer.global_shader_parameter_set(&"tiles_s", Vector3.ONE)
	var flat := Image.create(64, 64, false, Image.FORMAT_RGB8)
	flat.fill(Color(0.5, 0.5, 1.0))
	flat.generate_mipmaps()
	var rough := Image.create(64, 64, false, Image.FORMAT_L8)
	rough.fill(Color(0.8, 0.8, 0.8))
	rough.generate_mipmaps()
	for axis: String in ["u", "v"]:
		var stripes := Image.create(64, 64, false, Image.FORMAT_RGB8)
		for y in 64:
			for x in 64:
				stripes.set_pixel(x, y, Color.WHITE if (x if axis == "u" else y) < 32 else Color.BLACK)
		stripes.generate_mipmaps()
		var swatch := {"basecolor": ImageTexture.create_from_image(stripes), "normal": ImageTexture.create_from_image(flat), "roughness": ImageTexture.create_from_image(rough), "tile_m": TILE_M, "roughness_mean": 0.8}
		materials[axis] = WorldLoader.tile_material(Color.WHITE, 0.8, false, swatch)
	# Grey quads whose normal map leans every texel LEAN_DEG one way: toward
	# u (red up), against it, up the image (green up: OpenGL) or down it.
	var grey := Image.create(64, 64, false, Image.FORMAT_RGB8)
	grey.fill(Color(0.4, 0.4, 0.4))
	grey.generate_mipmaps()
	var s := sin(deg_to_rad(LEAN_DEG))
	var z := cos(deg_to_rad(LEAN_DEG))
	for lean: String in ["+u", "-u", "+v", "-v"]:
		var d := Vector2(s if lean == "+u" else -s if lean == "-u" else 0.0, s if lean == "+v" else -s if lean == "-v" else 0.0)
		var leaning := Image.create(64, 64, false, Image.FORMAT_RGB8)
		leaning.fill(Color(0.5 + d.x / 2.0, 0.5 + d.y / 2.0, 0.5 + z / 2.0))
		leaning.generate_mipmaps()
		var swatch := {"basecolor": ImageTexture.create_from_image(grey), "normal": ImageTexture.create_from_image(leaning), "roughness": ImageTexture.create_from_image(rough), "tile_m": TILE_M, "roughness_mean": 0.8}
		materials[lean] = WorldLoader.tile_material(Color.WHITE, 0.8, false, swatch)
	mesh_node = MeshInstance3D.new()
	world.add_child(mesh_node)
	camera = Camera3D.new()
	camera.projection = Camera3D.PROJECTION_ORTHOGONAL
	camera.far = 100.0
	world.add_child(camera)
	camera.current = true


## A WIDTH x HEIGHT quad at `centre` spanning `along` and `across`, facing
## `normal`, in the game's surface format (no surface bytes).
func _quad(centre: Vector3, along: Vector3, across: Vector3, normal: Vector3, material: Material) -> ArrayMesh:
	var a := centre - along * WIDTH / 2.0 - across * HEIGHT / 2.0
	var b := centre + along * WIDTH / 2.0 - across * HEIGHT / 2.0
	var c := centre + along * WIDTH / 2.0 + across * HEIGHT / 2.0
	var d := centre - along * WIDTH / 2.0 + across * HEIGHT / 2.0
	var verts := PackedVector3Array()
	for tri: Array in [[a, b, c], [a, c, d]]:
		# Godot's front faces are clockwise seen from the front.
		if (tri[1] - tri[0]).cross(tri[2] - tri[0]).dot(normal) > 0.0:
			tri = [tri[0], tri[2], tri[1]]
		verts.append_array(PackedVector3Array(tri))
	var normals := PackedVector3Array()
	var colors := PackedColorArray()
	var surface := PackedByteArray()
	for v in verts.size():
		normals.append(normal)
		colors.append(Color.WHITE)
		surface.append_array(WorldLoader.surface_custom0(0, 0))
	var arrays := []
	arrays.resize(Mesh.ARRAY_MAX)
	arrays[Mesh.ARRAY_VERTEX] = verts
	arrays[Mesh.ARRAY_NORMAL] = normals
	arrays[Mesh.ARRAY_COLOR] = colors
	arrays[Mesh.ARRAY_CUSTOM0] = surface
	var mesh := ArrayMesh.new()
	mesh.add_surface_from_arrays(Mesh.PRIMITIVE_TRIANGLES, arrays, [], {}, WorldLoader.SURFACE_FORMAT)
	mesh.surface_set_material(0, material)
	return mesh
