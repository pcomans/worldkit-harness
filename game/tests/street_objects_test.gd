extends SceneTree
## Street objects in the game (docs/TILES3D_FORMAT.md, Street objects;
## docs/TILES3D_LOADER.md, Street objects): a tile's entries checked; the
## library read and refused; a solid and a tree model made, with its levels
## of detail; an object placed
## in its tile at its heading and its size (the tile's scale), hidden until
## its tile shows, drawn to its kind's range, kept at its own size across a
## frame change; its collision at its size, left out of the ground's ray,
## moved with a frame change, gone with its tile.

const TestRun := preload("res://tests/support/test_run.gd")
const SECTIONS := ["entries", "library", "models", "placement"]
var run: TestRun
var failures := PackedStringArray()


class TestLoader extends TilesLoader:
	var offset := Vector3.ZERO

	func steps_to(_addr: Vector3i) -> Vector3:
		return offset


func _initialize() -> void:
	run = TestRun.start("street_objects_test", SECTIONS, self, func() -> PackedStringArray: return failures, 120.0) as TestRun
	run.main(_run)


func _check(ok: bool, what: String) -> void:
	if not ok:
		failures.append(what)


## A made-up library: a post (kind 0, one solid of two colours) and a tree
## kind (index 16) whose one variant is the game's stand-in.
func _library(stand_in: Dictionary) -> Dictionary:
	var post := {
		"positions": [[-0.1, 0, -0.1], [0.1, 0, -0.1], [0, 2, 0], [0, 0, 0.1]],
		"groups": [
			{"colour": "#808080", "roughness": 0.5, "metallic": 0.0, "triangles": [[0, 2, 1], [1, 2, 3]]},
			{"colour": "#ff0000", "roughness": null, "metallic": null, "triangles": [[3, 2, 0]]},
		],
	}
	return {
		"format": "world-harness/object-library", "version": 2.0,
		"kinds": [
			{"kind": "post", "index": 0.0, "draw_m": 100.0, "shadow": false, "variants": [{"name": "a", "index": 0.0, "solid": post}]},
			{"kind": "tree", "index": 16.0, "draw_m": 400.0, "shadow": true, "variants": [{"name": "unknown", "index": 0.0, "models": [stand_in]}]},
		],
	}


func _run() -> void:
	await process_frame
	# Entries: the seven keys, whole numbers, a heading below a full turn, a positive scale.
	var good := {"kind": 16, "variant": 0, "model": 0, "flags": 5, "heading": 16384, "scale": 1.5, "at": [0.25, 12.5, 0.75]}
	_check(Tiles3DGlb.object_error(good) == "", "a good entry refused: " + Tiles3DGlb.object_error(good))
	for bad: Array in [["model", null], ["heading", 65536], ["flags", 1.5], ["kind", -1], ["at", [0, 1]], ["at", [0, NAN, 1]], ["extra", 1], ["scale", null], ["scale", 0], ["scale", -1], ["scale", INF]]:
		var entry := good.duplicate()
		if bad[1] == null:
			entry.erase(bad[0])
		else:
			entry[bad[0]] = bad[1]
		_check(Tiles3DGlb.object_error(entry) != "", "an entry with %s %s not refused" % [bad[0], bad[1]])
	run.done("entries")

	# The library: the stand-in as models.json lists it (its hash from the list, not the file).
	var listed: Dictionary = JSON.parse_string(FileAccess.get_file_as_string("res://trees/models.json"))
	var stand_in: Dictionary = listed.variants.unknown[0].duplicate()
	# Its collision as the build's library gives a tree's (object-models.mjs): its trunk.
	stand_in.collision = {"shape": "cylinder", "radius_m": 0.15, "height_m": 2.8, "centre_m": [0, 1.4, 0]}
	var library := ObjectLibrary.new()
	var problem := library.read(_library(stand_in))
	_check(problem == "", "the library refused: " + problem)
	var old := _library(stand_in)
	old.version = 1.0
	_check("version" in ObjectLibrary.new().read(old), "a version 1 library not refused")
	var shuffled := _library(stand_in)
	shuffled.kinds[0].variants[0].index = 1.0
	_check("index" in ObjectLibrary.new().read(shuffled), "a variant off its index not refused")
	var empty := _library(stand_in)
	empty.kinds[1].variants[0].models = []
	_check("no models" in ObjectLibrary.new().read(empty), "a tree variant without models not refused")
	run.done("library")

	# Models: the solid a surface per colour group; the stand-in its bark and foliage.
	var post := library.mesh(0, 0, 0)
	_check(post is ArrayMesh and post.get_surface_count() == 2, "the solid's mesh")
	if post is ArrayMesh:
		var red := post.surface_get_material(1) as StandardMaterial3D
		_check(red != null and red.albedo_color.is_equal_approx(Color(1, 0, 0)), "the solid's second colour")
	_check(library.mesh(0, 0, 1) == null and "model 1" in library.error, "a solid's model 1 not refused")
	_check(library.mesh(16, 1, 0) == null and "variant 1" in library.error, "a missing variant not refused")
	var tree := library.mesh(16, 0, 0)
	_check(tree is ArrayMesh and tree.get_surface_count() == 2, "the stand-in's mesh: " + library.error)
	_check(library.mesh(16, 0, 0) == tree, "the stand-in read twice, not shared")
	# Its levels of detail, made as it is read (TreeModels): each surface's.
	if tree is ArrayMesh:
		for si in tree.get_surface_count():
			var material := tree.surface_get_material(si) as ShaderMaterial
			var texture := material.get_shader_parameter("albedo_texture") as Texture2D
			var pixel := texture.get_image().get_pixel(0, 0)
			var diagnostic := pixel.r > 0.9 and pixel.b > 0.9 and pixel.g < 0.1
			_check(diagnostic == RunOptions.flag("false-colors"), "unexpected tree colour %s" % pixel)
			var lods: Array = RenderingServer.mesh_get_surface(tree.get_rid(), si).get("lods", [])
			_check(lods.size() == TreeModels.CARD_LEVELS.size(), "surface %d has %d levels of detail, not %d" % [si, lods.size(), TreeModels.CARD_LEVELS.size()])
	var other := stand_in.duplicate()
	other.sha256 = "0".repeat(64)
	var changed := ObjectLibrary.new()
	changed.read(_library(other))
	_check(changed.mesh(16, 0, 0) == null and "SHA-256" in changed.error, "a model of other content not refused")
	run.done("models")

	# Placement: in its tile, hidden, turned, at its own size, its range and shadow its kind's.
	var loader := TestLoader.new()
	root.add_child(loader)
	loader.set_process(false)
	loader.set_physics_process(false)
	loader.tiles_s = Vector3(0.01, 1, 0.02)
	loader.object_library = library
	var t := {"addr": Vector3i(18, 1, 1), "id": "18/1/1", "level": 0, "nodes": [], "shown": false, "state": "placing", "generation": 1, "key": "test"}
	loader.tiles[t.key] = t
	var why := loader._place_object(t, good, 1000.0)
	_check(why == "", "the tree not placed: " + why)
	_check(loader._place_object(t, {"kind": 3, "variant": 0, "model": 0, "flags": 0, "heading": 0, "scale": 1, "at": [0, 0, 0]}, 1000.0) != "", "a kind not in the library placed")
	_check(t.nodes.size() == 2, "the tree and its body: %d nodes" % t.nodes.size())
	if t.nodes.size() == 2:
		var node: MeshInstance3D = t.nodes[0]
		var body: StaticBody3D = t.nodes[1]
		_check(not node.visible, "the tree visible before its tile")
		_check(node.mesh == tree, "the tree not drawn with its model")
		_check(node.visibility_range_end == 400.0 and node.cast_shadow == GeometryInstance3D.SHADOW_CASTING_SETTING_ON, "the tree's range or shadow")
		# At [0.25, 12.5, 0.75] of a 1000-unit tile scaled 0.01 and 0.02: 2.5 east, 12.5 up, 15 south.
		_check(node.position.is_equal_approx(Vector3(2.5, 12.5, 15)), "the tree at %s" % node.position)
		# A quarter turn clockwise from north (-Z): its front toward east (+X), at its size (1.5), not the tile's.
		_check((-node.basis.z).normalized().is_equal_approx(Vector3.RIGHT), "the tree's front %s, not east" % (-node.basis.z))
		_check(node.basis.get_scale().is_equal_approx(Vector3.ONE * 1.5), "the tree at scale %s, not its own 1.5" % node.basis.get_scale())
		# Its collision: the stand-in's trunk at 1.5 its size, standing on the anchor.
		var coll: Dictionary = stand_in.collision
		var shape := body.get_child(0) as CollisionShape3D
		var cyl := shape.shape as CylinderShape3D if shape != null else null
		_check(cyl != null and is_equal_approx(cyl.radius, float(coll.radius_m) * 1.5) and is_equal_approx(cyl.height, float(coll.height_m) * 1.5), "the tree's collision not its trunk at its size: %s" % [cyl])
		if shape != null:
			_check(shape.global_position.is_equal_approx(Vector3(2.5, 12.5 + float(coll.height_m) * 1.5 / 2.0, 15)), "the trunk's collision at %s" % shape.global_position)
		_check(body.collision_layer == WorldLoader.WORLD_LAYER and body.get_rid() in loader.record_rids, "the trunk not on the world layer, or met by the ground's ray")
		loader._set_shown(t, true)
		_check(node.is_visible_in_tree(), "the tree hidden in a shown tile")
		loader.offset = Vector3(-100, 0, 100)
		loader.tiles_s = Vector3(0.02, 1, 0.04)
		loader._place_tile_node(node)
		loader._place_tile_node(body)
		_check(node.position.is_equal_approx(Vector3(3, 12.5, 34)) and node.basis.get_scale().is_equal_approx(Vector3.ONE * 1.5), "the tree after a frame change at %s" % node.position)
		if shape != null:
			_check(Vector2(shape.global_position.x, shape.global_position.z).is_equal_approx(Vector2(3, 34)) and shape.global_basis.get_scale().is_equal_approx(Vector3.ONE), "the trunk after a frame change at %s, scale %s" % [shape.global_position, shape.global_basis.get_scale()])
		var rid := body.get_rid()
		loader._unload(t)
		await process_frame
		_check(not is_instance_valid(node), "the tree survived its tile")
		_check(not is_instance_valid(body) and not rid in loader.record_rids, "the trunk survived its tile")
	run.done("placement")
