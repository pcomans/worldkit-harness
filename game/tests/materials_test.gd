extends SceneTree
## game/materials.json is the one table of the game's materials (colour,
## roughness, metallic; docs/TILES3D_FORMAT.md, Materials): the loader's
## colours and roughness are the file's, and a table that does not read is
## refused loudly (empty), never replaced by another list.
##
##   Godot --headless --path game --script res://tests/materials_test.gd -- --scratch=<an empty directory to write in>
##
## Sections: table (every material of the file, as the loader holds it),
## drawn (the loader's materials carry the table's roughness), refused
## (broken tables read as nothing).

const TestRun := preload("res://tests/support/test_run.gd")
const SECTIONS := ["table", "drawn", "refused"]

var failures := PackedStringArray()
var run: TestRun
var scratch := ""


func _initialize() -> void:
	run = TestRun.start("materials_test", SECTIONS, self, func() -> PackedStringArray: return failures, 60.0) as TestRun
	run.main(_body)


func _check(ok: bool, what: String) -> void:
	if not ok:
		failures.append(what)


func _body() -> void:
	for arg in OS.get_cmdline_user_args():
		if arg.begins_with("--scratch="):
			scratch = arg.trim_prefix("--scratch=")
	# The file read here as text, apart from the loader's reading.
	var text := FileAccess.get_file_as_string("res://materials.json")
	var file: Dictionary = JSON.parse_string(text).materials
	_check(file.size() >= 20, "table: game/materials.json has %d materials" % file.size())
	_check(WorldLoader.MATERIALS.size() == file.size() and WorldLoader.COLORS.size() == file.size(), "table: the loader holds %d materials and %d colours, the file %d" % [WorldLoader.MATERIALS.size(), WorldLoader.COLORS.size(), file.size()])
	for name: String in file:
		var f: Dictionary = file[name]
		var m: Dictionary = WorldLoader.MATERIALS.get(name, {})
		var c := Color(f.colour[0], f.colour[1], f.colour[2])
		_check(not m.is_empty() and m.colour == c and WorldLoader.COLORS.get(name) == c and m.roughness == float(f.roughness) and m.metallic == float(f.metallic), "table: %s is %s in the loader, %s in the file" % [name, m, f])
	run.done("table")
	# Its materials are made when it is made (WorldLoader._init).
	var loader := WorldLoader.new()
	for name: String in ["water", "road_vehicle", "building"]:
		var mat: Material = loader._materials[0].get(name)
		var r: Variant = mat.get_shader_parameter("roughness") if mat is ShaderMaterial else null
		_check(r != null and absf(float(r) - float(file[name].roughness)) < 1e-6, "drawn: %s drawn with roughness %s, the file's %s" % [name, r, file[name].roughness])
	loader.free()
	run.done("drawn")
	if scratch == "" or not DirAccess.dir_exists_absolute(scratch):
		failures.append("--scratch=<an existing directory> is required: %s" % scratch)
		return
	var good: Dictionary = JSON.parse_string(text)
	var cases := {
		"version": func(d: Dictionary) -> void: d.version = 2,
		"colour": func(d: Dictionary) -> void: d.materials.water.colour = [0.1, 0.2],
		"roughness": func(d: Dictionary) -> void: d.materials.water.roughness = 1.5,
		"terrain": func(d: Dictionary) -> void: d.materials.terrain.colour = [0.5, 0.5, 0.5],
	}
	_check(not WorldLoader.read_materials(_write("good", good)).is_empty(), "refused: the file's own table written out refused")
	# Each refusal is said loudly (an error naming the table): expected here.
	run.expect_errors(true)
	for c: String in cases:
		var d: Dictionary = good.duplicate(true)
		(cases[c] as Callable).call(d)
		_check(WorldLoader.read_materials(_write(c, d)).is_empty(), "refused: a table with a bad %s read" % c)
	_check(WorldLoader.read_materials(scratch.path_join("none.json")).is_empty(), "refused: no table read as one")
	var said := run.expect_errors(false)
	_check(said.size() == cases.size() + 1 and Array(said).all(func(e: String) -> bool: return e.contains("MATERIALS FAILED")), "refused: %d refusals said, not %d: %s" % [said.size(), cases.size() + 1, said])
	run.done("refused")


func _write(name: String, d: Dictionary) -> String:
	var path := scratch.path_join(name + ".json")
	var f := FileAccess.open(path, FileAccess.WRITE)
	f.store_string(JSON.stringify(d))
	f.close()
	return path
