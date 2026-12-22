extends SceneTree
## The desktop meshopt decoder (the game's native extension,
## game/addons/meshopt_decoder, through Tiles3DGlb.decode_view, the way every
## world-tree tile is decoded) against the official one, byte for byte: every
## compressed buffer view of every tile of a made-up world tree the build's
## writer writes (tests/made-up-world-tree.mjs) is decoded with the extension
## and its sha256 compared with the reference digest tests/decode-digests.mjs
## wrote with the npm `meshoptimizer` decoder from the same file (ported from
## the place-mode test of the same name, PHP-218).
##
##   node tests/decode-digests.mjs <world folder> --out=<digests.json>
##   Godot --headless --path game --script res://tests/tiles3d_decoder_test.gd -- --world-file=<world folder>/tileset.json --digests=<digests.json>
##
## Exit 1 when a view differs, a view or tile is missing on either side, no
## view was compared, the extension is not loaded, a script error happens,
## or the comparison does not run (no arguments: "not run", a failure;
## tests/support/test_run.gd).

const TestRun := preload("res://tests/support/test_run.gd")

var failures := PackedStringArray()
var run: TestRun


func _initialize() -> void:
	run = TestRun.start("tiles3d_decoder_test", ["views"], self, func() -> PackedStringArray: return failures, 600.0) as TestRun
	run.main(_compare)


func _compare() -> void:
	var path := ""
	var digests_path := ""
	for arg in OS.get_cmdline_user_args():
		if arg.begins_with("--world-file="):
			path = arg.trim_prefix("--world-file=")
		elif arg.begins_with("--digests="):
			digests_path = arg.trim_prefix("--digests=")
	if path == "" or digests_path == "":
		run.not_run("views", "give --world-file=<world folder>/tileset.json --digests=<file from tests/decode-digests.mjs>")
		return
	for file in [path, digests_path]:
		if not FileAccess.file_exists(file):
			failures.append("%s: no such file" % file)
			return
	var decoder := Tiles3DGlb.native_decoder()
	if not decoder.is_valid():
		failures.append("the meshopt_decoder extension is not loaded")
		return
	var reference: Variant = JSON.parse_string(FileAccess.get_file_as_string(digests_path))
	if not reference is Dictionary or not reference.get("tiles") is Dictionary:
		failures.append("%s: not the digests tests/decode-digests.mjs writes" % digests_path)
		return
	var dir := path.get_base_dir()
	var files := _tiles(dir, "")
	files.sort()
	var views := 0
	var bytes := 0
	for file: String in files:
		if not reference.tiles.has(file):
			failures.append("%s: no reference digests" % file)
			continue
		var want: Dictionary = reference.tiles[file]
		var glb := Tiles3DGlb.parse(FileAccess.get_file_as_bytes(dir.path_join(file)))
		if glb.error != "":
			failures.append("%s: %s" % [file, glb.error])
			continue
		var pending := glb.pending_views()
		if pending.size() != want.size():
			failures.append("%s: %d compressed views, the reference %d" % [file, pending.size(), want.size()])
		for i in pending:
			if not glb.decode_view(i, decoder):
				failures.append("%s view %d: %s" % [file, i, glb.error])
				continue
			var data := glb.view(i)
			var hash := HashingContext.new()
			hash.start(HashingContext.HASH_SHA256)
			hash.update(data)
			var got := hash.finish().hex_encode()
			views += 1
			bytes += data.size()
			if got != str(want.get(str(i), "")):
				failures.append("%s view %d: decoded bytes differ from the official decoder's" % [file, i])
	for file: String in reference.tiles:
		if not file in files:
			failures.append("%s: in the reference, not under %s" % [file, dir])
	if views == 0:
		failures.append("no compressed view was compared")
	print("DECODER {\"tiles\": %d, \"views\": %d, \"bytes\": %d, \"failures\": %d}" % [files.size(), views, bytes, failures.size()])
	run.done("views")


## Every .glb under `dir` (paths relative to it).
static func _tiles(dir: String, under: String) -> Array:
	var out := []
	var here := dir.path_join(under)
	for f in DirAccess.get_files_at(here):
		if f.ends_with(".glb"):
			out.append(under.path_join(f) if under != "" else f)
	for d in DirAccess.get_directories_at(here):
		out.append_array(_tiles(dir, under.path_join(d) if under != "" else d))
	return out
