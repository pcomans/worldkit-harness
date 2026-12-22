class_name TreeFarLevels
extends RefCounted
## A tree model's far levels of detail (TreeModels, CARD_LEVELS) against the
## model itself, as the game lights them (ViewShot's capture lighting: the
## sun with its shadows, SSAO, SSIL, fog). Draws in a real window, never
## --headless (nothing is drawn there); forward_plus only (the lighting's
## SSAO and SSIL).
##
## A model stands at the middle of a level's range (distances()), seen
## level from eye height by two views of the same scene, each with a clear
## background:
## - the level as the game draws it: a view whose pixels span what the
##   game's window's do (TreeModels.PIXEL_PER_M), so the renderer picks the
##   level the game would (its triangles counted);
## - the reference: the model at full detail drawn at SUPER times the
##   resolution, so a leaf no wider than a pixel is still drawn whole (a
##   level keeps a crown as full as the tree, not as thin as the full
##   model's small mips leave it; at 8 times it differs by 3 % at most).
## For each: the crown's cover (alpha summed, in the level view's pixels)
## and its brightness (the mean linear luminance of the pixels it covers
## whole: an edge pixel is blended with the cleared background, and a
## sparse crown's many edges would read darker than its leaves are).
## Used by tree_far_levels_test (checks) and game/tools/tree_far_levels.gd
## (measures each model's growth and shade, FAR_FILE).

## The level's view, pixels square; the reference's is SUPER times it.
const SIZE := 256
const SUPER := 4
## Frames drawn before the pictures are read, and at most while nothing is
## drawn yet (a model's first use compiles its shaders).
const SETTLE := 10
const MAX_FRAMES := 240
const EYE_M := 1.6

var tree: MeshInstance3D
var _scene: SceneTree
var _level_view: SubViewport
var _reference_view: SubViewport
var _level_camera: Camera3D
var _reference_camera: Camera3D
var _linear := PackedFloat32Array()


## The lighting, the tree and the two views, added to `scene`'s root.
func _init(scene: SceneTree) -> void:
	_scene = scene
	for i in 256:
		_linear.append(Color(i / 255.0, 0, 0).srgb_to_linear().r)
	var world := Node3D.new()
	scene.root.add_child(world)
	var environment := WorldEnvironment.new()
	environment.environment = ViewShot.capture_environment()
	world.add_child(environment)
	world.add_child(ViewShot.capture_sun())
	tree = MeshInstance3D.new()
	world.add_child(tree)
	var fov := rad_to_deg(2.0 * atan(SIZE * 0.5 * TreeModels.PIXEL_PER_M))
	_level_view = _view(SIZE, 1.0)
	_level_camera = _camera(_level_view, fov)
	_reference_view = _view(SIZE * SUPER, 0.0)
	_reference_camera = _camera(_reference_view, fov)


## Where each level is measured: the geometric mean of where it starts and
## where the next starts (the last's range taken as twice its start).
static func distances() -> Array:
	var out := []
	for i in TreeModels.CARD_LEVELS.size():
		var start: float = TreeModels.CARD_LEVELS[i][1]
		var next: float = TreeModels.CARD_LEVELS[i + 1][1] if i + 1 < TreeModels.CARD_LEVELS.size() else start * 2.0
		out.append(sqrt(start * next))
	return out


## `mesh` `at` metres away, both views read once it is drawn:
## {level, reference: {cover, bright, whole}, cover, bright (the level's
## over the reference's), triangles (the level view's)} or {error}.
## `save`: the two pictures written to <save>-level.png and
## <save>-reference.png.
func measure(mesh: ArrayMesh, at: float, save := "") -> Dictionary:
	tree.mesh = mesh
	var aim := Vector3(0, mesh.get_aabb().get_center().y, 0)
	for c: Camera3D in [_level_camera, _reference_camera]:
		c.look_at_from_position(Vector3(0, EYE_M, at), aim)
	var frames := 0
	while true:
		await _scene.process_frame
		frames += 1
		if frames < SETTLE:
			continue
		var level := _measure(_level_view.get_texture().get_image(), 1.0)
		var reference := _measure(_reference_view.get_texture().get_image(), 1.0 / (SUPER * SUPER))
		if level.whole > 0 and reference.whole > 0:
			if save != "":
				_level_view.get_texture().get_image().save_png(save + "-level.png")
				_reference_view.get_texture().get_image().save_png(save + "-reference.png")
			return {
				"level": level, "reference": reference,
				"cover": level.cover / reference.cover, "bright": level.bright / reference.bright,
				"triangles": _level_view.get_render_info(Viewport.RENDER_INFO_TYPE_VISIBLE, Viewport.RENDER_INFO_PRIMITIVES_IN_FRAME),
			}
		if frames >= MAX_FRAMES:
			return {"error": "nothing drawn whole after %d frames (level %.0f px, reference %.0f px)" % [frames, level.cover, reference.cover]}
	return {}


func _view(size: int, lod_threshold: float) -> SubViewport:
	var v := SubViewport.new()
	v.size = Vector2i(size, size)
	v.transparent_bg = true
	v.msaa_3d = Viewport.MSAA_4X
	v.mesh_lod_threshold = lod_threshold
	v.render_target_update_mode = SubViewport.UPDATE_ALWAYS
	_scene.root.add_child(v)
	return v


func _camera(v: SubViewport, fov: float) -> Camera3D:
	var c := Camera3D.new()
	c.fov = fov
	c.far = 2000.0
	v.add_child(c)
	c.current = true
	return c


## A view's crown: {cover (alpha summed, times `scale`: in the level view's
## pixels), bright (the mean linear luminance of the pixels covered whole),
## whole (how many)}.
func _measure(image: Image, scale: float) -> Dictionary:
	image.convert(Image.FORMAT_RGBA8)
	var data := image.get_data()
	var cover := 0.0
	var light := 0.0
	var whole := 0
	for p in range(0, data.size(), 4):
		var a := data[p + 3]
		if a == 0:
			continue
		cover += a / 255.0
		if a == 255:
			whole += 1
			light += 0.2126 * _linear[data[p]] + 0.7152 * _linear[data[p + 1]] + 0.0722 * _linear[data[p + 2]]
	return {"cover": cover * scale, "bright": light / maxi(whole, 1), "whole": whole}
