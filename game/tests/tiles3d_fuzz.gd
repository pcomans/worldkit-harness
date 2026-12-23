extends SceneTree
## Seeded fuzzing of the world tree's tile reader (Tiles3DGlb, Tiles3DBuild):
## tiles of a made-up world tree the build's writer writes
## (tests/made-up-world-tree.mjs; meshopt-compressed, as every world tree
## is), one built tile of each level (0 to 4) as the Earth loader built it,
## mutated many ways, each built with that tile's own address and placement
## (EarthLoader._placement) and its outcome written, one line a case (ported
## from the place-mode fuzz of the same name, PHP-218):
##
##   <world>|<tile>|<case>|<kind>|REFUSED|<reason>|<mutation>
##   <world>|<tile>|<case>|<kind>|BUILT <digest>||<mutation>
##
## The same seed gives the same cases in a debug and a release build, so
## their outputs can be compared line by line: the reader must refuse the
## same cases for the same reasons in both (in release a script error stops
## nothing, so no refusal may depend on one). In a debug build script
## errors are counted (a Logger): there must be none. Kinds: json_value (a
## value replaced by another of the review's pool), json_struct (a key or an
## element removed, an element doubled, a container replaced), json_swap (two
## values exchanged), truncate, flip_bin (bits of the BIN chunk), replay (the
## mutations of a review's case list, `--replay=<file>`, applied to the first
## object with those keys). A BUILT line's digest names what was built
## (meshes, triangles, shapes, their bounds), so a mutation that changes the
## drawing without being refused shows as a digest other than the
## unchanged tile's (`<tile>|base` line).
##
## What "refuse loudly" covers (the lead, 2026-12-03): the tile's structure,
## its lengths, bounds, counts and types. A case that builds is structurally
## valid: a flipped bit inside position or index values, or a swapped value
## of the right type, still makes data the contract allows, and drawing it
## differently is by design, not a quiet path. Only a content checksum would
## catch it, and the format has none (the files are the build's own local
## output). So `built_changed` is counted, never failed. What a built case
## must never do is crash or read out of bounds: a built case with a script
## error (in a debug build "Out of bounds get index" is one) or an engine
## error logged (an out-of-range read of a byte array is one) fails the test,
## named (`built_with_errors`).
##
##   Godot --headless --path game --script res://tests/tiles3d_fuzz.gd -- --world-file=<world>/tileset.json \
##     [--n=40] [--seed=7] [--out=<file>] [--replay=<review case list>]
##
## Prints `FUZZ {cases, refused, built, script_errors, debug}` last; exit 1
## when a debug build saw a script error, a level has no built tile, the
## cases did not run (no world, or the decoder not loaded: every world tree
## is compressed), or an error was logged that a case does not explain. The
## only one explained: the native decoder's "meshopt: malformed buffer data"
## for a case refused because a view did not decode. An unchanged tile must
## build and log nothing.

const TestRun := preload("res://tests/support/test_run.gd")
const Fixture := preload("res://tests/support/tree_fixture.gd")
const KINDS := ["json_value", "json_struct", "json_swap", "truncate", "flip_bin"]
const POOL := [0.0, 0.25, 0.5, 1.0, 1.5, 2.0, 3.0, 4.0, -1.0, 1024.0, 65535.0, 65536.0, 65537.0, 8388608.0, 16777216.0,
	4294967295.0, 4294967296.0, 1e20, 1e300, -1e300, "@@INF@@", "@@NINF@@", true, false, null, "x", "SCALAR", [], {}]


class ErrorCount extends Logger:
	var script_errors := 0
	var last := ""
	func _log_error(_function: String, file: String, line: int, code: String, _rationale: String, _editor_notify: bool, error_type: int, _script_backtraces: Array[ScriptBacktrace]) -> void:
		if error_type == ERROR_TYPE_SCRIPT:
			script_errors += 1
			last = "%s:%d %s" % [file.get_file(), line, code]
	func _log_message(_message: String, _error: bool) -> void:
		pass


var _errors := ErrorCount.new()
var _rng := RandomNumberGenerator.new()
var _out: FileAccess
var _tally := {"cases": 0, "refused": 0, "built": 0, "built_changed": 0, "script_errors": 0, "cases_with_script_errors": 0, "built_with_errors": 0}
var _decoder: Callable
var _loader: EarthLoader
var _failures := PackedStringArray()
var _run: TestRun


func _initialize() -> void:
	_run = TestRun.start("tiles3d_fuzz", ["tiles", "cases"], self, func() -> PackedStringArray: return _failures, 3600.0) as TestRun
	_run.main(_fuzz)


func _fuzz() -> void:
	var args := {"n": "40", "seed": "7", "out": "", "replay": "", "world-file": ""}
	for a in OS.get_cmdline_user_args():
		if a.begins_with("--") and a.contains("="):
			var key := a.substr(2, a.find("=") - 2)
			if not args.has(key):
				_failures.append("%s: not an option of this test" % a)
				return
			args[key] = a.substr(a.find("=") + 1)
		else:
			_failures.append("%s: not an option of this test" % a)
			return
	var path: String = args["world-file"]
	if path == "":
		_run.not_run("tiles", "no --world-file=<world>/tileset.json given")
		_run.not_run("cases", "no --world-file=<world>/tileset.json given")
		return
	if not FileAccess.file_exists(path):
		_failures.append("--world-file=%s: no such file" % path)
		return
	_decoder = Tiles3DGlb.native_decoder()
	if not _decoder.is_valid():
		_failures.append("the meshopt_decoder extension is not loaded (every world tree is meshopt-compressed)")
		return
	if args.out != "":
		_out = FileAccess.open(args.out, FileAccess.WRITE)
	var tiles := await _pick_tiles(path)
	_run.done("tiles")
	if tiles.is_empty():
		return
	OS.add_logger(_errors)
	var world: String = path.get_base_dir().get_file()
	_line("debug_build %s" % OS.is_debug_build())
	var replays := _read_replays(args.replay)
	for t in tiles.size():
		var tile: Dictionary = tiles[t]
		var base := _build(tile.bytes, tile)
		_line("%s|%s|base|%s" % [world, tile.id, base.outcome])
		if not str(base.outcome).begins_with("BUILT") or not (base.logged as PackedStringArray).is_empty():
			_failures.append("%s %s unchanged: %s, logged %s" % [world, tile.id, base.outcome, base.logged])
		_rng.seed = hash("%s/%s" % [args.seed, tile.id])
		for kind: String in KINDS:
			for c in int(args.n):
				_case(world, tile, base, kind, c)
		for r in replays.size():
			_replay(world, tile, base, replays[r], r)
	OS.remove_logger(_errors)
	_tally.debug = OS.is_debug_build()
	print("FUZZ " + JSON.stringify(_tally))
	_line("FUZZ " + JSON.stringify(_tally))
	if _tally.script_errors > 0:
		_failures.append("%d script errors while fuzzing (the last: %s)" % [_tally.script_errors, _errors.last])
	if _tally.cases == 0:
		_failures.append("no case ran")
	_run.done("cases")


func _line(text: String) -> void:
	if _out != null:
		_out.store_line(text)
	else:
		print(text)


## One built tile of each level 0 to 4, as the Earth loader built them from
## the world (the first by key): {id, level, bytes, expect (Tiles3DBuild's:
## the tile's address, its placement), material (the loader's for
## its level)}. [] and a failure when the world does not load or a level
## has no built tile.
func _pick_tiles(path: String) -> Array:
	_loader = EarthLoader.new()
	root.add_child(_loader)
	var files := Tiles3DFiles.new("", false)
	files.set_meta("world_kind", "real")
	files.set_meta("world_file", path)
	_loader.start(files)
	var until := Time.get_ticks_msec() + 600000
	while not (_loader.is_loaded() and _loader._settled()) and not _loader._stopped and Time.get_ticks_msec() < until:
		await process_frame
	if not _loader.is_loaded() or _loader._stopped:
		_failures.append("tiles: the world did not load (%s)" % [_loader.failures])
		return []
	_loader.set_process(false)
	var keys := _loader.tiles.keys()
	keys.sort()
	var out := []
	for level in 5:
		var picked := false
		for key: String in keys:
			var t: Dictionary = _loader.tiles[key]
			if int(t.level) != level or t.state != "built" or not t.src.has("file"):
				continue
			var placed: Dictionary = _loader._placement(t)
			if placed.has("error"):
				_failures.append("tiles: %s: %s" % [key, placed.error])
				break
			var set := level
			out.append({"id": key, "level": level, "bytes": FileAccess.get_file_as_bytes(str(t.src.file)),
				"expect": {"tile": str(t.src.get("tile", "")), "placement": placed},
				"material": func(name: String) -> Material: return _loader._material(set, name)})
			picked = true
			break
		if not picked:
			_failures.append("tiles: no built tile of level %d to fuzz" % level)
	print("FUZZ TILES " + JSON.stringify(out.map(func(t: Dictionary) -> String: return "%s (%d bytes)" % [t.id, (t.bytes as PackedByteArray).size()])))
	return out if out.size() == 5 else []


## {outcome: "REFUSED|reason" or "BUILT <digest>|", script errors}.
func _build(bytes: PackedByteArray, tile: Dictionary) -> Dictionary:
	var before := _errors.script_errors
	_run.expect_errors(true)
	var b := Tiles3DBuild.new(bytes, _decoder, tile.level == 0, tile.material, tile.expect).run()
	var out := {"errors": _errors.script_errors - before, "logged": _run.expect_errors(false)}
	if b.error != "":
		out.outcome = "REFUSED|" + b.error.replace("|", "/").replace("\n", " ")
		return out
	var parts := PackedStringArray()
	for m: Dictionary in b.meshes:
		var mesh: ArrayMesh = m.mesh
		for i in mesh.get_surface_count():
			var arrays := mesh.surface_get_arrays(i)
			parts.append("%s:%d:%d:%d:%d" % [m.kind, i, hash(arrays[Mesh.ARRAY_VERTEX]), hash(arrays[Mesh.ARRAY_NORMAL]), hash(arrays[Mesh.ARRAY_INDEX])])
	for s: Dictionary in b.shapes:
		var shape: Shape3D = s.shape
		parts.append("%s/%s/%s:%d" % [s.body, s.layer, s.type, hash((shape as ConvexPolygonShape3D).points) if shape is ConvexPolygonShape3D else hash((shape as ConcavePolygonShape3D).get_faces())])
	out.outcome = "BUILT %s|" % "\n".join(parts).sha256_text().left(12)
	return out


func _record(variant: String, tile: Dictionary, base: Dictionary, case_id: String, kind: String, bytes: PackedByteArray, what: String) -> void:
	var r := _build(bytes, tile)
	_tally.cases += 1
	if str(r.outcome).begins_with("REFUSED"):
		_tally.refused += 1
	else:
		_tally.built += 1
		if r.outcome != base.outcome:
			_tally.built_changed += 1
	if r.errors > 0:
		_tally.script_errors += r.errors
		_tally.cases_with_script_errors += 1
	# Built, so structurally valid: it must not have crashed or read out of
	# bounds (a script error, or any error logged, while building it).
	if str(r.outcome).begins_with("BUILT") and (r.errors > 0 or not (r.logged as PackedStringArray).is_empty()):
		_tally.built_with_errors += 1
		_failures.append("%s %s %s (%s): built with %d script errors (the last: %s) and errors logged %s: it crashed or read out of bounds" % [variant, tile.id, case_id, kind, r.errors, _errors.last if r.errors > 0 else "none", r.logged])
	# The one error a refusal may log: the native decoder's own, for a
	# compressed view it cannot decode (refused as "did not decode").
	for e: String in r.logged:
		if not (str(r.outcome).contains("did not decode") and e.contains("meshopt: malformed buffer data")):
			_failures.append("%s %s %s (%s): an error the case does not explain: %s" % [variant, tile.id, case_id, str(r.outcome).left(80), e])
	_line("%s|%s|%s|%s|%s|%s%s%s" % [variant, tile.id, case_id, kind, r.outcome, what.replace("|", "/"), (" SCRIPT_ERROR " + _errors.last) if r.errors > 0 else "",
		(" LOGGED " + " / ".join(r.logged).replace("|", "/").replace("\n", " ")) if not (r.logged as PackedStringArray).is_empty() else ""])


# --- Mutations -----------------------------------------------------------------------

func _case(variant: String, tile: Dictionary, base: Dictionary, kind: String, c: int) -> void:
	var bytes: PackedByteArray = tile.bytes
	var at := 20 + bytes.decode_u32(12)
	var json: Dictionary = JSON.parse_string(bytes.slice(20, at).get_string_from_utf8())
	var bin := bytes.slice(at + 8)
	var what := ""
	var out := PackedByteArray()
	match kind:
		"json_value":
			var leaves := _paths(json, [], false)
			var path: Array = leaves[_rng.randi_range(0, leaves.size() - 1)]
			var value: Variant = POOL[_rng.randi_range(0, POOL.size() - 1)]
			what = "%s: %s -> %s" % [_path_text(path), JSON.stringify(_at(json, path)), JSON.stringify(value)]
			_put(json, path, value)
			out = Fixture.glb_with(json, bin)
		"json_struct":
			var containers := _paths(json, [], true)
			var path: Array = containers[_rng.randi_range(0, containers.size() - 1)]
			var target: Variant = _at(json, path)
			var how := _rng.randi_range(0, 2)
			if how == 0 and target is Dictionary and not target.is_empty():
				var key: Variant = target.keys()[_rng.randi_range(0, target.size() - 1)]
				what = "remove %s.%s" % [_path_text(path), key]
				target.erase(key)
			elif how == 0 and target is Array and not target.is_empty():
				var i := _rng.randi_range(0, target.size() - 1)
				what = "remove %s[%d]" % [_path_text(path), i]
				target.remove_at(i)
			elif how == 1 and target is Array and not target.is_empty():
				var i := _rng.randi_range(0, target.size() - 1)
				what = "double %s[%d]" % [_path_text(path), i]
				target.append(target[i])
			elif not path.is_empty():
				var value: Variant = POOL[_rng.randi_range(0, POOL.size() - 1)]
				what = "replace %s with %s" % [_path_text(path), JSON.stringify(value)]
				_put(json, path, value)
			else:
				what = "unchanged"
			out = Fixture.glb_with(json, bin)
		"json_swap":
			var leaves := _paths(json, [], false)
			var a: Array = leaves[_rng.randi_range(0, leaves.size() - 1)]
			var b: Array = leaves[_rng.randi_range(0, leaves.size() - 1)]
			var va: Variant = _at(json, a)
			var vb: Variant = _at(json, b)
			what = "%s <-> %s" % [_path_text(a), _path_text(b)]
			_put(json, a, vb)
			_put(json, b, va)
			out = Fixture.glb_with(json, bin)
		"truncate":
			var cut := _rng.randi_range(1, bytes.size() - 1)
			what = "cut to %d of %d bytes" % [cut, bytes.size()]
			out = bytes.slice(0, cut)
		"flip_bin":
			out = bytes.duplicate()
			var flips := PackedInt32Array()
			for f in _rng.randi_range(1, 4):
				var i := _rng.randi_range(at + 8, bytes.size() - 1)
				out[i] = out[i] ^ (1 << _rng.randi_range(0, 7))
				flips.append(i)
			what = "flip bytes %s" % flips
	_record(variant, tile, base, str(c), kind, out, what)


## The review's cases: lines "<variant>|<tile>|<case>|<outcome>|<reason>|<keys>.<field>=<value>|...".
func _read_replays(path: String) -> Array:
	var out := []
	if path == "" or not FileAccess.file_exists(path):
		return out
	var seen := {}
	for line in FileAccess.get_file_as_string(path).split("\n"):
		var cols := line.split("|")
		if cols.size() < 6 or not cols[5].begins_with("[\""):
			continue
		var spec := cols[5]
		if seen.has(spec):
			continue
		seen[spec] = true
		var close := spec.find("].")
		var eq := spec.find("=", close)
		if close < 0 or eq < 0:
			continue
		var keys: Variant = JSON.parse_string(spec.substr(0, close + 1))
		var field := spec.substr(close + 2, eq - close - 2)
		var text := spec.substr(eq + 1)
		var value: Variant = null if text == "<null>" else {} if text.strip_edges() == "{  }" or text.strip_edges() == "{}" else JSON.parse_string(text) if JSON.parse_string(text) != null else text
		if keys is Array:
			out.append({"keys": keys, "field": field, "value": value, "text": spec})
	return out


func _replay(variant: String, tile: Dictionary, base: Dictionary, r: Dictionary, index: int) -> void:
	var bytes: PackedByteArray = tile.bytes
	var at := 20 + bytes.decode_u32(12)
	var json: Dictionary = JSON.parse_string(bytes.slice(20, at).get_string_from_utf8())
	var target: Variant = _find(json, r.keys)
	if target == null:
		return
	target[r.field] = r.value
	_record(variant, tile, base, "r%d" % index, "replay", Fixture.glb_with(json, bytes.slice(at + 8)), r.text)


## The first object (depth first) whose first keys are `keys`.
static func _find(v: Variant, keys: Array) -> Variant:
	if v is Dictionary:
		var k: Array = v.keys()
		if k.size() >= keys.size() and k.slice(0, keys.size()) == keys:
			return v
		for x: Variant in v.values():
			var f: Variant = _find(x, keys)
			if f != null:
				return f
	elif v is Array:
		for x: Variant in v:
			var f: Variant = _find(x, keys)
			if f != null:
				return f
	return null


## Every path (a list of keys and indices) to a leaf, or with `containers`
## to a container (the root included), depth first.
static func _paths(v: Variant, path: Array, containers: bool) -> Array:
	var out := []
	if v is Dictionary or v is Array:
		if containers:
			out.append(path)
		var keys: Array = v.keys() if v is Dictionary else range(v.size())
		for k: Variant in keys:
			out.append_array(_paths(v[k], path + [k], containers))
	elif not containers:
		out.append(path)
	return out


static func _at(v: Variant, path: Array) -> Variant:
	for k: Variant in path:
		v = v[k]
	return v


static func _put(v: Variant, path: Array, value: Variant) -> void:
	for k: Variant in path.slice(0, path.size() - 1):
		v = v[k]
	v[path.back()] = value


static func _path_text(path: Array) -> String:
	return ".".join(PackedStringArray(path.map(func(k: Variant) -> String: return str(k))))
