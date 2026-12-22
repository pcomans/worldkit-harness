extends SceneTree
## The swatch texture library (docs/LOOKS.md, Textures) as the game holds and
## draws it: every set of game/textures/swatches read whole, the loader's
## swatch materials drawn in their maps with the set's tile size and
## roughness mean, the plain boxes' building in massing.default's set; and a
## tile's swatch primitive taken or refused by the tile reader
## (Tiles3DBuild._check_prim) on made-up tiles the build's own writer wrote
## (tests/swatch-tile.mjs).
##
##   Godot --headless --path game --script res://tests/swatch_test.gd -- --tiles=<folder of tests/swatch-tile.mjs>
##
## Sections: library (every set, each its texture.json's), imported (block-
## compressed, the roughness map lossless grey and its mean texture.json's
## within 0.01), materials (the
## loader's materials), tiles (good taken; a factor off the map's mean and a
## swatch with no set refused, by name).

const TestRun := preload("res://tests/support/test_run.gd")
const SECTIONS := ["library", "imported", "materials", "tiles"]

var failures := PackedStringArray()
var run: TestRun


func _initialize() -> void:
	run = TestRun.start("swatch_test", SECTIONS, self, func() -> PackedStringArray: return failures, 120.0) as TestRun
	run.main(_body)


func _check(ok: bool, what: String) -> void:
	if not ok:
		failures.append(what)


func _body() -> void:
	var tiles := ""
	for arg in OS.get_cmdline_user_args():
		if arg.begins_with("--tiles="):
			tiles = arg.trim_prefix("--tiles=")
	# The library, against the files read here as text.
	var ids := DirAccess.get_directories_at(WorldLoader.SWATCH_DIR)
	_check(WorldLoader.SWATCHES.size() == ids.size(), "library: the loader holds %d sets, the folder %d" % [WorldLoader.SWATCHES.size(), ids.size()])
	for id: String in ids:
		var t: Dictionary = JSON.parse_string(FileAccess.get_file_as_string(WorldLoader.SWATCH_DIR.path_join(id).path_join("texture.json")))
		var s: Dictionary = WorldLoader.SWATCHES.get(id, {})
		_check(not s.is_empty() and s.tile_m == float(t.tile_m) and s.roughness_mean == float(t.roughness_mean), "library: %s is %s in the loader, %s in texture.json" % [id, s, t])
		for map: String in WorldLoader.SWATCH_MAPS:
			_check(s.get(map) is Texture2D and (s.get(map) as Texture2D).get_width() == 1024, "library: %s's %s is not a 1024-wide texture" % [id, map])
	run.done("library")
	# As imported (project.godot [importer_defaults]; docs/LOOKS.md, Textures):
	# base colour and normal block-compressed with mipmaps, the roughness map
	# lossless grey (L8) with mipmaps, and the roughness the game samples (the
	# imported map's mean, mip 0) texture.json's within 0.01, so the tile
	# reader's factor check (Tiles3DBuild, SWATCH_ROUGHNESS) holds on what
	# is drawn.
	for id: String in ids:
		var s: Dictionary = WorldLoader.SWATCHES.get(id, {})
		if s.is_empty():
			continue
		for map: String in WorldLoader.SWATCH_MAPS:
			var img: Image = (s[map] as Texture2D).get_image()
			if img == null or img.is_empty():
				_check(false, "imported: %s's %s has no image to read" % [id, map])
				continue
			_check(img.has_mipmaps(), "imported: %s's %s has no mipmaps" % [id, map])
			if map == "roughness":
				_check(img.get_format() == Image.FORMAT_L8, "imported: %s's roughness is format %d, not L8 (lossless grey)" % [id, img.get_format()])
				# The mean of what is drawn, whatever the import made it.
				if img.is_compressed():
					img.decompress()
				img.clear_mipmaps()
				img.convert(Image.FORMAT_R8)
				var bytes := img.get_data()
				var sum := 0
				for i in 1024 * 1024:
					sum += bytes[i]
				var mean := sum / (1024.0 * 1024.0 * 255.0)
				_check(absf(mean - float(s.roughness_mean)) <= 0.01, "imported: %s's roughness map's mean %.4f, texture.json's %s: past 0.01" % [id, mean, s.roughness_mean])
			else:
				_check(img.is_compressed(), "imported: %s's %s is not block-compressed (format %d)" % [id, map, img.get_format()])
	run.done("imported")
	# The loader's materials (made in WorldLoader._init).
	var loader := WorldLoader.new()
	for id: String in WorldLoader.SWATCHES:
		var mat: Material = loader._materials[0].get(WorldLoader.SWATCH_PREFIX + id)
		var set: Dictionary = WorldLoader.SWATCHES[id]
		_check(mat is ShaderMaterial and mat.get_shader_parameter("textured") == true and mat.get_shader_parameter("albedo_map") == set.basecolor and mat.get_shader_parameter("normal_map") == set.normal and mat.get_shader_parameter("roughness_map") == set.roughness and float(mat.get_shader_parameter("tile_m")) == set.tile_m and absf(float(mat.get_shader_parameter("roughness_mean")) - set.roughness_mean) < 1e-6 and mat.get_shader_parameter("albedo") == Color.WHITE,
			"materials: swatch_%s is not drawn in its set (tile %s m, roughness mean %s, albedo white)" % [id, set.tile_m, set.roughness_mean])
	var building: Material = loader._materials[0].get("building")
	var md: Dictionary = WorldLoader.SWATCHES.get("massing.default", {})
	_check(building is ShaderMaterial and building.get_shader_parameter("textured") == true and building.get_shader_parameter("albedo_map") == md.get("basecolor") and building.get_shader_parameter("albedo") == Color.WHITE, "materials: building is not drawn in massing.default's set")
	var road: Material = loader._materials[0].get("road_vehicle")
	_check(road is ShaderMaterial and road.get_shader_parameter("textured") != true, "materials: road_vehicle drawn textured")
	# The level tint multiplies a textured material's white albedo, not its colour.
	loader.set_tint(true)
	var tinted: Color = (loader._materials[1].get("swatch_brick.0") as ShaderMaterial).get_shader_parameter("albedo")
	_check(tinted.is_equal_approx(Color(WorldLoader.TINTS[1] * WorldLoader.TINTS[1], 1.0)), "materials: swatch_brick.0 tinted %s at level 1" % tinted)
	loader.set_tint(false)
	run.done("materials")
	if tiles == "" or not DirAccess.dir_exists_absolute(tiles):
		failures.append("--tiles=<the folder tests/swatch-tile.mjs wrote> is required: %s" % tiles)
		loader.free()
		return
	var want := {
		"good": "",
		"off": "material swatch_brick.0: roughness 0.5, metallic ",
		"unknown": "material swatch_brick.9 is not one of the game's",
	}
	for name: String in want:
		var bytes := FileAccess.get_file_as_bytes(tiles.path_join(name + ".glb"))
		_check(bytes.size() > 0, "tiles: %s.glb not read" % name)
		# A build with no placement stops before parsing; its checks run here
		# on the parsed tile directly.
		var b := Tiles3DBuild.new(bytes, Tiles3DGlb.native_decoder(), false, func(n: String) -> Material: return loader._materials[0].get(n), {})
		b.glb = Tiles3DGlb.parse(bytes)
		_check(b.glb.error == "", "tiles: %s.glb does not parse: %s" % [name, b.glb.error])
		var problems := PackedStringArray()
		var swatch_prims := 0
		for m: Dictionary in b.glb.mesh_nodes():
			for prim: Dictionary in b.glb.json.meshes[m.mesh].primitives:
				if b.glb.material_name(prim).begins_with(WorldLoader.SWATCH_PREFIX):
					swatch_prims += 1
				var p := b._check_prim(prim, m)
				if p != "":
					problems.append(p)
		_check(swatch_prims == 1, "tiles: %s.glb has %d swatch primitives, not 1" % [name, swatch_prims])
		var w: String = want[name]
		if w == "":
			_check(problems.is_empty(), "tiles: %s.glb refused: %s" % [name, problems])
		else:
			_check(problems.size() == 1 and problems[0].begins_with(w), "tiles: %s.glb: %s, not one refusal beginning \"%s\"" % [name, problems, w])
	loader.free()
	run.done("tiles")
