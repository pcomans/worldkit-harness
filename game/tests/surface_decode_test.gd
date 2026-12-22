extends SceneTree
## The lit shader's decode of a surface's roughness and metallic
## (tile_lit.gdshader; docs/CHUNK_FORMAT.md, Tiles, Roughness and
## metallic), in a real window, in the renderer it is started with (the
## runner starts it in both: `--rendering-method forward_plus` and
## `gl_compatibility`). Never run --headless (nothing is drawn there).
##
## A box is drawn the game's way (a vertex-coloured surface whose CUSTOM0
## holds WorldLoader.surface_custom0 in WorldLoader.SURFACE_FORMAT, as
## Tiles3DBuild draws a piece or a deck, with the game's piece material,
## WorldLoader.tile_material(WHITE, 0.92, true)) with a group's
## surface bytes (roughness, metallic), then the same box with no surface
## bytes drawn by REFERENCE, this test's own shader: the game's lighting
## settings with ROUGHNESS and METALLIC set from uniforms to what the bytes
## mean ((byte - 1) / 254; a 0 byte the material's own: roughness 0.92,
## metallic 0). Its source is written here, never read from the game's
## shader file, so a fault in the game's shader cannot reach it.
##
## `decode`: each case draws as its reference, no pixel apart by more than
## 1.5/255 in any channel. `sensitivity`: the check sees a fault: the bytes
## swapped, and a 0 byte read as the value 0, each differ from the
## reference of the right reading. (An off-by-one in the formula, b / 254 or
## b / 255, stays under 1/255 and is not seen; it does not show on screen.)
## A window covered or minimized is drawn all the same (window_run.gd).
## Exit 1 on a failure, an error or a section not run (test_run.gd).
## `--out=<prefix>`: the first case's frames saved.

const TestRun := preload("res://tests/support/test_run.gd")
const WindowRun := preload("res://tests/support/window_run.gd")
## Byte pairs (roughness, metallic) each drawn against its reference.
const CASES := [[14, 204], [255, 0], [1, 255], [128, 128], [0, 0], [0, 204], [14, 0]]
const TOLERANCE := 1.5 / 255.0
## Frames drawn before a picture is taken (the shader compiled, the frame settled).
const SETTLE := 12
## The reference shader: the game's lit material's settings (Burley diffuse,
## Schlick-GGX specular, specular 0.5, the vertex colour as albedo converted
## from sRGB, the lattice's vertex path) with ROUGHNESS and METALLIC from
## uniforms. Written here on purpose (see above).
const REFERENCE := """shader_type spatial;
render_mode skip_vertex_transform, blend_mix, depth_draw_opaque, cull_back, diffuse_burley, specular_schlick_ggx;
#include "res://shaders/tile.gdshaderinc"
uniform float ref_roughness;
uniform float ref_metallic;
void vertex() {
	if (!OUTPUT_IS_SRGB) {
		COLOR.rgb = mix(pow((COLOR.rgb + vec3(0.055)) * (1.0 / (1.0 + 0.055)), vec3(2.4)), COLOR.rgb * (1.0 / 12.92), lessThan(COLOR.rgb, vec3(0.04045)));
	}
	VERTEX = tile_to_view(VERTEX, MODEL_MATRIX, VIEW_MATRIX);
	NORMAL = tile_normal_to_view(NORMAL, VIEW_MATRIX);
	TANGENT = tile_direction_to_view(TANGENT, VIEW_MATRIX);
	BINORMAL = tile_direction_to_view(BINORMAL, VIEW_MATRIX);
}
void fragment() {
	ALBEDO = COLOR.rgb;
	METALLIC = ref_metallic;
	SPECULAR = 0.5;
	ROUGHNESS = ref_roughness;
}
"""

var out := ""
var failures := PackedStringArray()
var run: TestRun
var mesh_node: MeshInstance3D
var game_material: ShaderMaterial
var reference: ShaderMaterial


func _initialize() -> void:
	for arg in OS.get_cmdline_user_args():
		if arg.begins_with("--out="):
			out = arg.trim_prefix("--out=")
	run = TestRun.start("surface_decode_test", ["decode", "sensitivity", "glass"], self, func() -> PackedStringArray: return failures, 120.0) as TestRun
	run.main(_run)


## What a surface byte means: (byte - 1) / 254, or `own` for 0.
static func value(byte: int, own: float) -> float:
	return own if byte == 0 else (byte - 1) / 254.0


func _run() -> void:
	if not WindowRun.start(self):
		return
	var renderer := RenderingServer.get_current_rendering_method()
	print("renderer %s" % renderer)
	_scene()
	for pair: Array in CASES:
		var differ: Vector2 = await _compare(pair, [value(pair[0], 0.92), value(pair[1], 0.0)], pair == CASES[0])
		print("decode %s: %d px apart (max %d/255)" % [pair, differ.x, differ.y])
		if differ.x > 0:
			failures.append("%s, bytes %s: %d pixels apart from the reference of roughness %.4f, metallic %.4f (max %d/255)" % [renderer, pair, differ.x, value(pair[0], 0.92), value(pair[1], 0.0), differ.y])
	run.done("decode")
	# The faults the check must see.
	var faults := {
		"bytes (204, 14) against the reference of (14, 204)": [[204, 14], [value(14, 0.92), value(204, 0.0)]],
		"bytes (0, 0) against roughness 0, metallic 0 (a 0 byte read as the value 0)": [[0, 0], [0.0, 0.0]],
	}
	for name: String in faults:
		var differ: Vector2 = await _compare(faults[name][0], faults[name][1], false)
		print("sensitivity, %s: %d px apart (max %d/255)" % [name, differ.x, differ.y])
		if differ.x == 0:
			failures.append("%s, %s: no pixel apart: the check would not see this fault" % [renderer, name])
	run.done("sensitivity")
	await _glass()
	run.done("glass")


## A closed box against black and white. Clear panes transmit the background,
## tinted panes have a dark backing, and both differ from opaque frames.
func _glass() -> void:
	var loader := WorldLoader.new()
	var env := root.get_camera_3d().get_world_3d().environment
	env.background_mode = Environment.BG_COLOR
	var samples := {}
	for key in ["piece", "glass", "glass_clear"]:
		var material: Material = loader._materials[0].get(key)
		if material == null:
			failures.append("missing " + key)
			loader.free()
			return
		mesh_node.mesh = _mesh(_box(26, 1), material)
		var values := []
		for bg in [Color.BLACK, Color.WHITE]:
			env.background_color = bg
			var image := await _picture()
			if out != "":
				image.save_png(out + "-" + key + str(values.size()) + ".png")
			values.append(image.get_pixel(image.get_width() >> 1, image.get_height() >> 1).get_luminance())
		samples[key] = values
	loader.free()
	print("glass luminance over black and white ", samples)
	if samples.glass_clear[1] - samples.glass_clear[0] < 0.3 or samples.glass_clear[0] < 0.01:
		failures.append("clear pane missing or obscuring the background")
	if absf(samples.glass[1] - samples.glass[0]) > 0.01 or samples.glass[0] < 0.04 or samples.glass[0] > samples.piece[0] - 0.02:
		failures.append("expected backed tint darker than the frame")
	if absf(samples.piece[1] - samples.piece[0]) > 0.01:
		failures.append("frame became transparent")


## The game's box with `bytes` against the reference's box at `values`:
## Vector2(pixels apart by more than TOLERANCE, the largest difference in 255ths).
func _compare(bytes: Array, values: Array, save: bool) -> Vector2:
	mesh_node.mesh = _mesh(_box(bytes[0], bytes[1]), game_material)
	var game := await _picture()
	reference.set_shader_parameter("ref_roughness", values[0])
	reference.set_shader_parameter("ref_metallic", values[1])
	mesh_node.mesh = _mesh(_box(0, 0), reference)
	var ref := await _picture()
	if save and out != "":
		game.save_png(out + "-game.png")
		ref.save_png(out + "-reference.png")
	var apart := 0
	var most := 0.0
	for y in game.get_height():
		for x in game.get_width():
			var p := game.get_pixel(x, y)
			var q := ref.get_pixel(x, y)
			var d := maxf(maxf(absf(p.r - q.r), absf(p.g - q.g)), absf(p.b - q.b))
			if d > TOLERANCE:
				apart += 1
			most = maxf(most, d)
	return Vector2(apart, roundi(most * 255.0))


func _picture() -> Image:
	for k in SETTLE:
		await process_frame
	return root.get_texture().get_image()


## A sky, a sun and a camera as the game's (main.gd _make_environment's sky,
## ambient source and sun angle), the lattice at its identity.
func _scene() -> void:
	var world := Node3D.new()
	root.add_child(world)
	var sky_material := ProceduralSkyMaterial.new()
	sky_material.sky_top_color = Color(0.36, 0.55, 0.82)
	sky_material.sky_horizon_color = Color(0.7, 0.8, 0.9)
	sky_material.ground_horizon_color = Color(0.7, 0.8, 0.9)
	sky_material.ground_bottom_color = Color(0.3, 0.4, 0.5)
	var sky := Sky.new()
	sky.sky_material = sky_material
	var environment := Environment.new()
	environment.background_mode = Environment.BG_SKY
	environment.sky = sky
	environment.ambient_light_source = Environment.AMBIENT_SOURCE_SKY
	environment.ambient_light_energy = 0.9
	environment.tonemap_mode = Environment.TONE_MAPPER_FILMIC
	var we := WorldEnvironment.new()
	we.environment = environment
	world.add_child(we)
	var sun := DirectionalLight3D.new()
	sun.rotation_degrees = Vector3(-50.0, -40.0, 0.0)
	sun.light_energy = 1.1
	world.add_child(sun)
	RenderingServer.global_shader_parameter_set(&"tiles_s", Vector3.ONE)
	game_material = WorldLoader.tile_material(Color.WHITE, 0.92, true)
	var shader := Shader.new()
	shader.code = REFERENCE
	reference = ShaderMaterial.new()
	reference.shader = shader
	mesh_node = MeshInstance3D.new()
	world.add_child(mesh_node)
	var camera := Camera3D.new()
	camera.far = 4000.0
	world.add_child(camera)
	camera.look_at_from_position(Vector3(30, 20, 40), Vector3(0, 12, 0))
	camera.current = true


## A 20 x 30 x 20 m box turned 30 degrees, light sky-grey, one group with
## surface bytes (r, m): {positions, groups: [{color, roughness_byte,
## metallic_byte, indices}]}.
func _box(r: int, m: int) -> Dictionary:
	var p := PackedVector3Array()
	var lo := Vector3(-10, 0, -10)
	var hi := Vector3(10, 30, 10)
	var turn := Basis(Vector3.UP, deg_to_rad(30.0))
	for i in 8:
		p.append(turn * Vector3(hi.x if i & 4 else lo.x, hi.y if i & 2 else lo.y, hi.z if i & 1 else lo.z))
	var indices := PackedInt32Array()
	for q: Array in [[0, 1, 3, 2], [4, 6, 7, 5], [0, 4, 5, 1], [2, 3, 7, 6], [0, 2, 6, 4], [1, 5, 7, 3]]:
		var a := p[q[0]]
		var middle := (p[q[0]] + p[q[1]] + p[q[2]] + p[q[3]]) / 4.0
		if (p[q[1]] - a).cross(p[q[2]] - a).dot(middle) < 0.0:
			q = [q[0], q[3], q[2], q[1]]
		indices.append_array(PackedInt32Array([q[0], q[1], q[2], q[0], q[2], q[3]]))
	return {"positions": p, "groups": [{"color": Color(0.55, 0.62, 0.63), "roughness_byte": r, "metallic_byte": m, "indices": indices}]}


## A box as one flat-shaded, vertex-coloured surface (Godot's front faces are
## clockwise: two corners swap), each vertex's CUSTOM0 its group's surface
## bytes in the game's format (WorldLoader.surface_custom0, SURFACE_FORMAT:
## what Tiles3DBuild gives a vertex-coloured primitive).
func _mesh(box: Dictionary, material: Material) -> ArrayMesh:
	var verts := PackedVector3Array()
	var normals := PackedVector3Array()
	var colors := PackedColorArray()
	var surface := PackedByteArray()
	var positions: PackedVector3Array = box.positions
	for group: Dictionary in box.groups:
		var indices: PackedInt32Array = group.indices
		for t in range(0, indices.size(), 3):
			var a := positions[indices[t]]
			var b := positions[indices[t + 2]]
			var c := positions[indices[t + 1]]
			var n := (c - a).cross(b - a).normalized()
			for q: Vector3 in [a, b, c]:
				verts.append(q)
				normals.append(n)
				colors.append(group.color)
				surface.append_array(WorldLoader.surface_custom0(group.roughness_byte, group.metallic_byte))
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
