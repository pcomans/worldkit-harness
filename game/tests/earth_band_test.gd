extends SceneTree
## The Earth loader near the built band's edges (PHP-245): a made-up place
## at 80° N loads and settles with the largest draw distance
## (WorldLoader.DRAW_MAX_M, 40 km), and one at 70° S too. Every tile is
## placed in the scene frame in true metres from its own address (no fixed
## anchor, so nothing poleward of a latitude is out of reach). On a made-up
## world the build's writer writes (tests/made-up-world-tree.mjs
## --east-lat=80 --west-lat=-70).
##
##   Godot --headless --path game --script res://tests/earth_band_test.gd -- --world-file=<world>/tileset.json
##
## Sections: north (the start "made-up east", at 80° N, draw 40 km: loaded,
## settled, nothing refused or failed), south (the start "made-up west", at
## 70° S, draw 40 km: the same).

const TestRun := preload("res://tests/support/test_run.gd")
const SECTIONS := ["north", "south"]

var failures := PackedStringArray()
var run: TestRun


func _initialize() -> void:
	run = TestRun.start("earth_band_test", SECTIONS, self, func() -> PackedStringArray: return failures, 900.0) as TestRun
	run.main(_body)


func _fail(text: String) -> void:
	failures.append(text)


func _load(path: String, start_name: String) -> EarthLoader:
	var l := EarthLoader.new()
	l.start_cell = start_name
	l.draw_m = WorldLoader.DRAW_MAX_M
	root.add_child(l)
	var files := Tiles3DFiles.new("", false)
	files.set_meta("world_kind", "real")
	files.set_meta("world_file", path)
	l.start(files)
	var until := Time.get_ticks_msec() + 300000
	while not (l.is_loaded() and l._settled()) and not l._stopped and Time.get_ticks_msec() < until:
		await process_frame
	return l


func _body() -> void:
	var path := ""
	for arg in OS.get_cmdline_user_args():
		if arg.begins_with("--world-file="):
			path = arg.trim_prefix("--world-file=")
	if path == "" or not FileAccess.file_exists(path):
		_fail("--world-file=<world>/tileset.json is required: %s" % path)
		return

	for side: Array in [["north", "made-up east", "80° N"], ["south", "made-up west", "70° S"]]:
		var l := await _load(path, side[1])
		if l._stopped or not l.is_loaded() or not l._settled() or not l.failures.is_empty():
			_fail("%s: the world at %s with the draw distance %.0f m did not load and settle: stopped %s, loaded %s, failures %s" % [side[0], side[2], l.draw_m, l._stopped, l.is_loaded(), l.failures])
		print("EARTH BAND %s %s" % [side[0], JSON.stringify({"draw_m": l.draw_m, "loaded": l.is_loaded(), "stopped": l._stopped, "tiles": l.tiles.size(), "lat": l.frame.lat if l.frame != null else NAN})])
		l.queue_free()
		await process_frame
		run.done(side[0])
