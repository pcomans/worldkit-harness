extends SceneTree
## Delay every map. Geometry must arrive first, and shared maps must start once.
const TestRun := preload("res://tests/support/test_run.gd")
var failures := PackedStringArray()
var run: TestRun

class Delayed:
	extends "res://scripts/tiles3d/hosted_files.gd"
	var reads := []
	signal release_maps
	signal release_tree

	func _fail(_path: String) -> void:
		failed += 1

	func _object(id: Variant, _release := false, _refresh := false) -> PackedByteArray:
		reads.append(id)
		if id == "a".repeat(64):
			return PackedByteArray([7])
		if id == "e".repeat(64):
			await release_tree
			return PackedByteArray([8])
		else:
			await release_maps
		return PackedByteArray()


func _initialize() -> void:
	run = TestRun.start("hosted_stream_test", ["parallel", "priority"], self, func(): return failures, 15.0)
	run.main(_check)


func _check() -> void:
	await process_frame
	var loader := EarthLoader.new()
	root.add_child(loader)
	var f := Delayed.new({})
	loader.add_child(f)
	f._install = func(asset, spec, data): return asset == "trees/test" or loader._install_asset(asset, spec, data)
	var maps := {"basecolor":"b".repeat(64), "normal":"c".repeat(64), "roughness":"d".repeat(64)}
	f.assets = {"swatches":{"test":{"s3tc":maps, "etc2":maps, "tile_m":2.0, "roughness_mean":0.5}}}
	f.tiles["one"] = {"hash":"a".repeat(64), "assets":["swatches/test"]}
	var result := []
	f.queue("one", func(b): result.append(b))
	for i in 4:
		await process_frame
	if result != [PackedByteArray([7])] or f.reads.size() != 4:
		failures.append("tile and three map reads must overlap, got %s, geometry %s" % [f.reads,result])
	f.tiles["two"] = {"hash":"a".repeat(64), "assets":["swatches/test","trees/test"]}
	f.assets.trees = {"test":{"hash":"e".repeat(64)}}
	f.queue("two", func(b): result.append(b), func(): result.append([]))
	await process_frame
	await process_frame
	if f.reads.size() != 6:
		failures.append("shared maps downloaded twice")
	f.release_maps.emit()
	f.release_tree.emit()
	await process_frame
	await process_frame
	if not f.reason("two").contains("swatches/test"):
		failures.append("missed map failure while awaiting a tree: " + f.reason("two"))
	f.reprioritize({"one":1.0, "two":9.0})
	if f._rank("http://test/" + "a".repeat(64)) != 1.0:
		failures.append("shared geometry lost its nearest consumer")
	for i in WorldFiles.IN_FLIGHT:
		f.queue("old%d" % i, func(_b): pass)
	f.reprioritize({"one":1.0})
	if f.busy() >= WorldFiles.IN_FLIGHT:
		failures.append("old view still blocks new admissions")
	await process_frame
	var material: ShaderMaterial = loader._materials[0]["swatch_test"]
	var texture := ImageTexture.new()
	var ready := {"basecolor":texture, "normal":texture, "roughness":texture}
	loader._install_asset("swatches/test", f.assets.swatches.test, ready)
	if material != loader._materials[0]["swatch_test"] or material.has_meta("awaiting_maps") or material.get_shader_parameter("albedo_map") != texture or not material.get_shader_parameter("textured"):
		failures.append("existing surfaces did not receive maps")
	run.done("parallel")
	var here := {"level":1,"rect":[-2,-2,2,2],"parent":""}
	var far := {"level":4,"rect":[200,200,300,300],"parent":""}
	loader.focus = Vector2.ZERO
	if loader._priority({"tile":here}) >= loader._priority({"tile":far}):
		failures.append("a distant coarse tile beats the nearby parent needed to show detail")
	loader.focus = Vector2(250,250)
	if loader._priority({"tile":here}) <= loader._priority({"tile":far}):
		failures.append("moving the focus did not reverse priority")
	var camera := Camera3D.new()
	root.add_child(camera)
	camera.make_current()
	loader.focus = Vector2.ZERO
	var north := {"tile":{"level":0,"rect":[-5,-60,5,-50],"parent":""}}
	var south := {"tile":{"level":0,"rect":[-5,50,5,60],"parent":""}}
	if loader._priority(north) >= loader._priority(south):
		failures.append("forward tile should win")
	camera.rotation.y = PI
	if loader._priority(south) >= loader._priority(north):
		failures.append("turn did not reorder tiles")
	camera.free()
	run.done("priority")
	loader.free()
