class_name TreeModels
extends RefCounted
## The game's tree models (docs/TREE_MODELS.md): game/trees/<variant>/<n>.glb,
## each written by tools/tree-models.mjs with two meshes, `bark` and
## `foliage`, the second UV set holding the wind weights. A model is read
## once and kept as one ArrayMesh of two surfaces (bark, then foliage) drawn
## with the shared Vegetation materials, its own textures in them.
##
## Levels of detail (made here, as the mesh is read, and chosen by the
## renderer by how big the tree is on screen): the bark's from Godot's own
## simplifier; the foliage's keep one leaf card in CARD_LEVELS[i] (by the
## card's place in the file), each kept card grown about its middle and its
## crown shade (the vertex colour) scaled, by the model's own [growth, shade]
## for that level in FAR_FILE. Those are measured, not reckoned: leaves sit in
## clusters that overlap, so how much fewer, larger cards must grow to cover
## what the crown does differs from tree to tree (from 0.6 to 1.3 of the
## square root of the cards left out), and a crown of fewer cards shades
## itself less near the camera. tools/tree-models.mjs has them measured
## after it exports the models (game/tools/tree_far_levels.gd: each level
## drawn as the game lights it against the whole tree drawn sharper,
## TreeFarLevels, until its cover and brightness match);
## tree_far_levels_test checks them. Each level's key is the size one pixel
## spans where it starts (a 1000-pixel-high view of about 60 degrees:
## metres ≈ distance / 960).
##
## Refused, naming the file (the mesh is then null and `error` says why): a
## file that is missing or not glTF, a model without exactly the meshes
## `bark` and `foliage`, a surface without wind weights or texture, wind
## weights out of their range (below); a model FAR_FILE does not list as
## that file (its SHA-256), or lists with levels not CARD_LEVELS.

const DIR := "res://trees"
## The wind weights' ranges, in metres (the shader's plant_motion): sway
## (UV2 x) at most this, flutter (UV2 y) none on the wood and at most this on
## a leaf card. A file outside them was written wrong (a V flipped by a glTF
## exporter reads as about 1 m of flutter everywhere, which throws the mesh
## about).
const MAX_SWAY_M := 2.0
const MAX_FLUTTER_M := 0.2
## The foliage's levels: [keep one card in, from about this far (metres)].
const CARD_LEVELS := [[3, 45.0], [8, 110.0], [20, 220.0]]
## Each model's measured [growth, shade] per level (above), by file.
const FAR_FILE := "far.json"
const FAR_FORMAT := "world-harness/tree-far-levels"
const FAR_VERSION := 1
const PIXEL_PER_M := 1.0 / 960.0

var plants := Vegetation.new()
var _false_colors := RunOptions.flag("false-colors")
var _standins: Array[Dictionary] = []
var _meshes := {}
var _far: Variant = null
var error := ""


func set_false_colors(on: bool) -> void:
	_false_colors = on
	for entry in _standins:
		entry.texture.update(entry.diagnostic if on else entry.normal)



## The mesh of model `n` of `variant` (cached), or null with `error` set.
func mesh(variant: String, n: int) -> ArrayMesh:
	var path := "%s/%s/%d.glb" % [DIR, variant, n]
	if _meshes.has(path):
		return _meshes[path]
	var far := _far_of(path)
	var m := read(path, far, variant) if not far.is_empty() else null
	_meshes[path] = m
	return m


## The [growth, shade] per level FAR_FILE lists for the model at `path`, or
## [] with `error` set.
func _far_of(path: String) -> Array:
	var list_path := "%s/%s" % [DIR, FAR_FILE]
	if _far == null:
		var parsed: Variant = JSON.parse_string(FileAccess.get_file_as_string(list_path))
		_far = parsed if parsed is Dictionary else {}
	var list: Dictionary = _far
	if list.get("format") != FAR_FORMAT or list.get("version") != FAR_VERSION:
		_refuse("%s: format %s version %s, not %s version %d: export the models again (tools/tree-models.mjs)" % [list_path, list.get("format"), list.get("version"), FAR_FORMAT, FAR_VERSION])
		return []
	if not _same_levels(list.get("levels")):
		_refuse("%s: measured for levels %s, the game's are %s: export the models again" % [list_path, JSON.stringify(list.get("levels")), JSON.stringify(CARD_LEVELS)])
		return []
	var entry: Dictionary = (list.get("models", {}) as Dictionary).get(path.trim_prefix(DIR + "/"), {})
	if entry.is_empty():
		_refuse("%s: not in %s: export the models again" % [path, list_path])
		return []
	if entry.get("sha256") != FileAccess.get_sha256(path):
		_refuse("%s: %s measured another file (its SHA-256): export the models again" % [path, list_path])
		return []
	return entry.get("far", [])


## Whether `levels` (as JSON reads them) are CARD_LEVELS.
static func _same_levels(levels: Variant) -> bool:
	if not levels is Array or (levels as Array).size() != CARD_LEVELS.size():
		return false
	for i in CARD_LEVELS.size():
		var l: Variant = levels[i]
		if not l is Array or (l as Array).size() != 2 or float(l[0]) != float(CARD_LEVELS[i][0]) or float(l[1]) != float(CARD_LEVELS[i][1]):
			return false
	return true


## The model in the file at `path` (not cached), its far levels made with
## `far` ([growth, shade] per CARD_LEVELS), or null with `error` set.
func read(path: String, far: Array, variant := "") -> ArrayMesh:
	if far.size() != CARD_LEVELS.size():
		return _refuse("%s: %d far levels given, the game has %d" % [path, far.size(), CARD_LEVELS.size()])
	for f: Variant in far:
		if not (f is Array and (f as Array).size() == 2 and float(f[0]) > 0.0 and float(f[1]) > 0.0 and float(f[1]) <= 1.0):
			return _refuse("%s: far level %s, not [growth above 0, shade above 0 to 1]" % [path, JSON.stringify(f)])
	var bytes := FileAccess.get_file_as_bytes(path)
	if bytes.is_empty():
		return _refuse("%s: missing or empty" % path)
	var doc := GLTFDocument.new()
	var state := GLTFState.new()
	if doc.append_from_buffer(bytes, "", state) != OK:
		return _refuse("%s: not a glTF binary Godot can read" % path)
	var root := doc.generate_scene(state)
	var parts := {}
	for node in root.find_children("*", "MeshInstance3D", true, false):
		parts[String(node.name)] = node
	if parts.keys().size() != 2 or not parts.has("bark") or not parts.has("foliage"):
		root.free()
		return _refuse("%s: meshes %s, not exactly bark and foliage" % [path, parts.keys()])
	var out := ArrayMesh.new()
	for part in ["bark", "foliage"]:
		var mi: MeshInstance3D = parts[part]
		if mi.mesh.get_surface_count() != 1:
			root.free()
			return _refuse("%s: %s has %d surfaces, not 1" % [path, part, mi.mesh.get_surface_count()])
		var arrays := mi.mesh.surface_get_arrays(0)
		if arrays[Mesh.ARRAY_TEX_UV2] == null or (arrays[Mesh.ARRAY_TEX_UV2] as PackedVector2Array).is_empty():
			root.free()
			return _refuse("%s: %s has no wind weights (UV2)" % [path, part])
		var top_flutter := 0.0 if part == "bark" else MAX_FLUTTER_M
		for w: Vector2 in arrays[Mesh.ARRAY_TEX_UV2]:
			if w.x < 0.0 or w.x > MAX_SWAY_M or w.y < 0.0 or w.y > top_flutter:
				root.free()
				return _refuse("%s: %s has wind weights %s, outside sway 0 to %s m and flutter 0 to %s m" % [path, part, w, MAX_SWAY_M, top_flutter])
		var src := mi.mesh.surface_get_material(0) as BaseMaterial3D
		if src == null or src.albedo_texture == null:
			root.free()
			return _refuse("%s: %s has no texture" % [path, part])
		# Placed under its node's transform in the file (the exporter writes identity).
		var xf: Transform3D = mi.global_transform if mi.is_inside_tree() else mi.transform
		if not xf.is_equal_approx(Transform3D.IDENTITY):
			root.free()
			return _refuse("%s: %s is not at the model's origin" % [path, part])
		var tex := _mipmapped(src.albedo_texture)
		# The unknown model has two flat magenta textures. Preserve the
		# verified file, dimensions, movement and collision in both modes.
		if variant == "unknown":
			var diagnostic := tex.get_image()
			var image := tex.get_image()
			image.fill(Color.html("705440" if part == "bark" else "598044"))
			image.generate_mipmaps()
			tex = ImageTexture.create_from_image(diagnostic if _false_colors else image)
			_standins.append({"texture": tex, "normal": image, "diagnostic": diagnostic})
		var lods := _bark_lods(arrays) if part == "bark" else _card_lods(arrays, far)
		if lods.is_empty():
			root.free()
			return _refuse("%s: %s has no levels of detail (%s)" % [path, part, error])
		out.add_surface_from_arrays(Mesh.PRIMITIVE_TRIANGLES, arrays, [], lods)
		out.surface_set_material(out.get_surface_count() - 1, plants.bark(tex) if part == "bark" else plants.foliage(tex))
	root.free()
	return out


## The bark's levels: Godot's simplifier's (by an ImporterMesh), most detailed
## first, at the foliage's ranges (its own keys are its error measure, not
## the pixel size the renderer compares): {key: indices}.
func _bark_lods(arrays: Array) -> Dictionary:
	var im := ImporterMesh.new()
	im.add_surface(Mesh.PRIMITIVE_TRIANGLES, arrays)
	im.generate_lods(60.0, 0.0, [])
	var made := []
	for i in im.get_surface_lod_count(0):
		made.append([im.get_surface_lod_size(0, i), im.get_surface_lod_indices(0, i)])
	made.sort_custom(func(a: Array, b: Array) -> bool: return a[0] < b[0])
	var lods := {}
	for i in mini(made.size(), CARD_LEVELS.size()):
		lods[float(CARD_LEVELS[i][1]) * PIXEL_PER_M] = made[i][1]
	if lods.is_empty():
		# A small wood (the stand-in's) the simplifier cannot reduce: drawn whole at every range.
		lods[float(CARD_LEVELS[0][1]) * PIXEL_PER_M] = arrays[Mesh.ARRAY_INDEX]
	return lods


## The foliage's levels (CARD_LEVELS), their grown cards appended to `arrays`
## (which it changes): {key: indices}. A card: the triangles sharing corners.
func _card_lods(arrays: Array, far: Array) -> Dictionary:
	var index: PackedInt32Array = arrays[Mesh.ARRAY_INDEX]
	var verts: PackedVector3Array = arrays[Mesh.ARRAY_VERTEX]
	if index.is_empty() or index.size() % 3 != 0:
		error = "no triangles"
		return {}
	# The cards: corners joined by the triangles (union-find over the vertices).
	var up: Array[int] = []
	up.resize(verts.size())
	for v in verts.size():
		up[v] = v
	for i in range(0, index.size(), 3):
		var a := _root(up, index[i])
		for j in [1, 2]:
			var b := _root(up, index[i + j])
			if a != b:
				up[b] = a
	var card_of := {}
	var cards: Array = []  # [[triangle starts], {corner: true}]
	for i in range(0, index.size(), 3):
		var r := _root(up, index[i])
		if not card_of.has(r):
			card_of[r] = cards.size()
			cards.append([[], {}])
		var c: Array = cards[card_of[r]]
		(c[0] as Array).append(i)
		for j in 3:
			(c[1] as Dictionary)[index[i + j]] = true
	# The grown cards' corners, appended to every array at the end.
	var slots := [Mesh.ARRAY_NORMAL, Mesh.ARRAY_COLOR, Mesh.ARRAY_TEX_UV, Mesh.ARRAY_TEX_UV2]
	var src := {}
	var add := {}
	for slot: int in slots:
		if arrays[slot] != null and arrays[slot].size() == verts.size():
			src[slot] = arrays[slot]
			add[slot] = arrays[slot].duplicate()
			add[slot].resize(0)
	var tangents: PackedFloat32Array = arrays[Mesh.ARRAY_TANGENT] if arrays[Mesh.ARRAY_TANGENT] != null else PackedFloat32Array()
	var has_tangents := tangents.size() == verts.size() * 4
	var add_tangents := PackedFloat32Array()
	var add_verts := PackedVector3Array()
	var lods := {}
	for li in CARD_LEVELS.size():
		var level: Array = CARD_LEVELS[li]
		var keep: int = level[0]
		var grow := float(far[li][0])
		var shade := float(far[li][1])
		var out := PackedInt32Array()
		for k in range(0, cards.size(), keep):
			var card: Array = cards[k]
			var corners: Array = (card[1] as Dictionary).keys()
			var middle := Vector3.ZERO
			for v: int in corners:
				middle += verts[v]
			middle /= corners.size()
			var moved := {}
			for v: int in corners:
				moved[v] = verts.size() + add_verts.size()
				add_verts.append(middle + (verts[v] - middle) * grow)
				for slot: int in src:
					if slot == Mesh.ARRAY_COLOR:
						var c: Color = src[slot][v]
						add[slot].append(Color(c.r * shade, c.g * shade, c.b * shade, c.a))
					else:
						add[slot].append(src[slot][v])
				if has_tangents:
					add_tangents.append_array(tangents.slice(v * 4, v * 4 + 4))
			for i: int in card[0]:
				out.append_array([moved[index[i]], moved[index[i + 1]], moved[index[i + 2]]])
		lods[float(level[1]) * PIXEL_PER_M] = out
	verts.append_array(add_verts)
	arrays[Mesh.ARRAY_VERTEX] = verts
	for slot: int in src:
		var whole: Variant = src[slot]
		whole.append_array(add[slot])
		arrays[slot] = whole
	if has_tangents:
		tangents.append_array(add_tangents)
		arrays[Mesh.ARRAY_TANGENT] = tangents
	return lods


static func _root(up: Array[int], v: int) -> int:
	while up[v] != v:
		up[v] = up[up[v]]
		v = up[v]
	return v


## The texture with mipmaps (a texture read at run time has none), for cutout leaves at range.
static func _mipmapped(t: Texture2D) -> Texture2D:
	var img := t.get_image()
	if img.is_compressed():
		img.decompress()
	img.generate_mipmaps()
	return ImageTexture.create_from_image(img)


func _refuse(why: String) -> ArrayMesh:
	error = why
	push_error("TreeModels: " + why)
	return null
