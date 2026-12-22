extends SceneTree
## A light belongs to exactly the same tile as the near mesh, including
## when that tile crosses a world frame switch or unloads mid-build.

const TestRun := preload("res://tests/support/test_run.gd")
const SECTIONS := ["placement", "capture", "lifetime"]
var run: TestRun
var failures := PackedStringArray()


class TestLoader extends TilesLoader:
	var offset := Vector3.ZERO

	func steps_to(_addr: Vector3i) -> Vector3:
		return offset


func _initialize() -> void:
	run = TestRun.start("architectural_lights_test", SECTIONS, self, func() -> PackedStringArray: return failures, 60.0) as TestRun
	run.main(_run)


func _check(ok: bool, what: String) -> void:
	if not ok:
		failures.append(what)


func _run() -> void:
	await process_frame
	var loader := TestLoader.new()
	root.add_child(loader)
	loader.set_process(false)
	loader.set_physics_process(false)
	loader.tiles_s = Vector3(0.01, 1, 0.02)
	var spot := {"at": [1.2, 17.0, -0.25], "rgb": [255, 218, 188], "range_m": 12, "energy": 20, "cone_deg": 60}
	var omni := spot.duplicate()
	omni.erase("cone_deg")
	var t := {"addr": Vector3i(18, 1, 1), "level": 0, "nodes": [], "shown": false, "state": "placing", "generation": 1, "key": "test"}
	loader.tiles[t.key] = t
	t.light_specs = [spot, omni]
	t.light_side = 1000.0
	for light in t.light_specs:
		loader._place_light(t, light, t.light_side)
	var a: SpotLight3D = t.nodes[0]
	var b: OmniLight3D = t.nodes[1]
	_check(not a.visible and not b.visible, "lights visible before their tile")
	_check(a.spot_range == 12 and b.omni_range == 12 and a.spot_angle == 60, "fixture range or cone")
	for lamp: Light3D in [a, b]:
		_check(lamp.distance_fade_enabled and lamp.distance_fade_begin == 50 and lamp.distance_fade_length == 30, "fade on " + lamp.get_class())
	_check(a.position.is_equal_approx(Vector3(12, 17, -5)) and (-a.basis.z).is_equal_approx(Vector3.DOWN), "spot placement")
	loader._set_shown(t, true)
	_check(a.is_visible_in_tree() and b.is_visible_in_tree(), "shown tile has hidden lights")
	run.done("placement")

	var sun := ViewShot.capture_sun()
	root.add_child(sun)
	var why := ViewShot.check_sun(sun)
	_check(why == "", "authored fixtures refused: " + why)
	a.light_energy += 1
	_check("light_energy" in ViewShot.check_sun(sun), "changed energy not identified")
	a.light_energy -= 1
	a.position.x += 1
	_check("placement" in ViewShot.check_sun(sun), "displaced light not identified")
	a.position.x -= 1
	run.done("capture")

	loader.offset = Vector3(-100, 0, 100)
	loader.tiles_s = Vector3(0.02, 1, 0.04)
	loader._place_tile_node(a)
	_check(a.position.is_equal_approx(Vector3(22, 17, -6)) and a.basis.get_scale().is_equal_approx(Vector3.ONE), "rebased spot transform")
	loader._set_shown(t, false)
	_check(not a.visible and not b.visible, "hidden tile has visible lights")
	loader._unload(t)
	_check(t.nodes.is_empty() and not a.is_inside_tree(), "tile kept a light on unload")
	await process_frame
	_check(not is_instance_valid(a) and not is_instance_valid(b), "light survived unload")
	run.done("lifetime")
