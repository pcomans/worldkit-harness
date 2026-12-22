class_name ObjectLibrary
extends RefCounted
## The street objects' models of a world (docs/CHUNK_FORMAT.md, Street
## objects): the build's library.json beside the world tree's tileset.json
## (version 2), read once. A tile names an object by kind, variant and model
## (docs/TILES3D_FORMAT.md, Street objects); `mesh` gives its mesh: a
## harness model's solid (a surface per colour group), or a tree's model
## from res://trees (TreeModels), checked against the library's SHA-256 (the
## build chose each tree's model from the same list).
##
## Refused, naming what (`read` returns why): another format or version, a
## kind or variant out of its index, a solid or a tree model without its
## fields, a tree model file the game does not have or of other content.

const FORMAT := "world-harness/object-library"
const VERSION := 2

## Per kind index: {kind, draw_m, shadow, variants: [{name, solid?, models?}]}.
var kinds := {}
var trees := TreeModels.new()
var _hosted := {}
var hosted := false


func install_tree(file: String, spec: Dictionary, path: String) -> bool:
	if _hosted.has(file):
		return _hosted[file].hash == spec.hash
	if not spec.get("far") is Array:
		return false
	var model := trees.read(path, spec.far, file.get_base_dir())
	if model == null:
		return false
	_hosted[file] = {"hash":spec.hash,"mesh":model}
	return true
var _solids := {}
var _checked := {}


## Read the library (a parsed library.json): "" or why not.
func read(data: Variant) -> String:
	if not data is Dictionary:
		return "not a JSON object"
	if data.get("format") != FORMAT or not Tiles3DGlb._eq(data.get("version"), float(VERSION)):
		return "format %s version %s: this game reads %s version %d (build the place again)" % [data.get("format"), data.get("version"), FORMAT, VERSION]
	var list: Variant = data.get("kinds")
	if not list is Array or list.is_empty():
		return "no kinds"
	for k: Variant in list:
		if not k is Dictionary or typeof(k.get("index")) != TYPE_FLOAT or not k.get("variants") is Array or not k.get("draw_m") is float:
			return "a kind without index or variants: %s" % [str(k).left(120)]
		for i in k.variants.size():
			var v: Variant = k.variants[i]
			if not v is Dictionary or not Tiles3DGlb._eq(v.get("index"), float(i)):
				return "%s variant %d is not at its index" % [k.get("kind"), i]
			if not v.has("solid") and not v.has("models"):
				return "%s variant %s has neither a solid nor models" % [k.get("kind"), v.get("name")]
			if v.has("models") and (not v.models is Array or v.models.is_empty()):
				return "%s variant %s has no models" % [k.get("kind"), v.get("name")]
		kinds[int(k.index)] = k
	return ""


## The kind's entry, or {} (not in the library).
func kind(index: int) -> Dictionary:
	return kinds.get(index, {})


## Why the last `mesh` gave null.
var error := ""


## The mesh of an object (a tile's kind, variant and model): null with
## `error` set when the library has no such model.
func mesh(kind_index: int, variant: int, model: int) -> Mesh:
	var k: Dictionary = kinds.get(kind_index, {})
	if k.is_empty() or variant < 0 or variant >= (k.variants as Array).size():
		return _refuse("no kind %d variant %d in the library" % [kind_index, variant])
	var v: Dictionary = k.variants[variant]
	if v.has("solid"):
		if model != 0:
			return _refuse("%s %s: model %d (a solid has model 0 only)" % [k.kind, v.name, model])
		var key := Vector2i(kind_index, variant)
		if not _solids.has(key):
			_solids[key] = solid_mesh(v.solid)
		return _solids[key]
	if model < 0 or model >= (v.models as Array).size():
		return _refuse("%s %s: no model %d" % [k.kind, v.name, model])
	var m: Dictionary = v.models[model]
	if _hosted.has(m.file):
		if _hosted[m.file].hash != m.sha256:
			return _refuse("Wrong hosted model " + str(m.file))
		return _hosted[m.file].mesh
	if hosted:
		return _refuse("Missing hosted model " + str(m.file))
	var path := "%s/%s" % [TreeModels.DIR, m.get("file", "")]
	if not _checked.has(path):
		var sha := FileAccess.get_sha256(path)
		_checked[path] = sha == m.get("sha256")
		if not _checked[path]:
			return _refuse("%s: not the model the world was built with (SHA-256 %s, the library's %s): build the place again with this checkout's game/trees" % [path, sha.left(12), str(m.get("sha256")).left(12)])
	if not _checked[path]:
		return _refuse("%s: not the model the world was built with" % path)
	var file := str(m.file)
	var made := trees.mesh(file.get_base_dir(), int(file.get_file().get_basename()))
	if made == null:
		return _refuse(trees.error)
	return made


## The collision shape of an object (a tile's kind, variant and model) at
## `scale`, and where it stands in the object's frame: {shape, centre}, or {}
## where the library gives none. Cylinder, capsule and box (metres); a box's
## corners are the shape's own points, its centre in them (centre then 0), so
## a box may stand off the anchor's vertical.
func collision(kind_index: int, variant: int, model: int, scale: float) -> Dictionary:
	var k: Dictionary = kinds.get(kind_index, {})
	if k.is_empty() or variant < 0 or variant >= (k.variants as Array).size():
		return {}
	var v: Dictionary = k.variants[variant]
	var c: Variant = v.get("collision")
	if v.has("models") and model >= 0 and model < (v.models as Array).size():
		c = v.models[model].get("collision")
	if not c is Dictionary:
		return {}
	var shape: Shape3D
	match str(c.get("shape")):
		"cylinder":
			var cyl := CylinderShape3D.new()
			cyl.radius = float(c.radius_m) * scale
			cyl.height = float(c.height_m) * scale
			shape = cyl
		"capsule":
			var cap := CapsuleShape3D.new()
			cap.radius = float(c.radius_m) * scale
			cap.height = maxf(float(c.height_m) * scale, cap.radius * 2.0)
			shape = cap
		"box":
			var half := Vector3(float(c.size_m[0]), float(c.size_m[1]), float(c.size_m[2])) * scale / 2.0
			var mid := Vector3(float(c.centre_m[0]), float(c.centre_m[1]), float(c.centre_m[2])) * scale
			var corners := PackedVector3Array()
			for x in [-1, 1]:
				for y in [-1, 1]:
					for z in [-1, 1]:
						corners.append(mid + half * Vector3(x, y, z))
			var box := ConvexPolygonShape3D.new()
			box.points = corners
			return {"shape": box, "centre": Vector3.ZERO}
		_:
			return {}
	var at: Array = c.get("centre_m", [0, 0, 0])
	return {"shape": shape, "centre": Vector3(float(at[0]), float(at[1]), float(at[2])) * scale}


## A harness solid (positions, groups of colour, roughness, metallic and
## triangles counter-clockwise from outside) as one ArrayMesh, a surface per
## group, each face flat-shaded.
static func solid_mesh(solid: Dictionary) -> ArrayMesh:
	var out := ArrayMesh.new()
	var pos: Array = solid.positions
	for g: Dictionary in solid.groups:
		var verts := PackedVector3Array()
		var normals := PackedVector3Array()
		for t: Array in g.triangles:
			var a := Vector3(pos[t[0]][0], pos[t[0]][1], pos[t[0]][2])
			var b := Vector3(pos[t[1]][0], pos[t[1]][1], pos[t[1]][2])
			var c := Vector3(pos[t[2]][0], pos[t[2]][1], pos[t[2]][2])
			var n := (b - a).cross(c - a).normalized()
			# Godot draws a clockwise triangle's front: the corners reversed.
			verts.append_array([a, c, b])
			normals.append_array([n, n, n])
		var arrays := []
		arrays.resize(Mesh.ARRAY_MAX)
		arrays[Mesh.ARRAY_VERTEX] = verts
		arrays[Mesh.ARRAY_NORMAL] = normals
		out.add_surface_from_arrays(Mesh.PRIMITIVE_TRIANGLES, arrays)
		var mat := StandardMaterial3D.new()
		mat.albedo_color = Color.html(str(g.colour))
		if g.get("roughness") != null:
			mat.roughness = float(g.roughness)
		if g.get("metallic") != null:
			mat.metallic = float(g.metallic)
		out.surface_set_material(out.get_surface_count() - 1, mat)
	return out


func _refuse(why: String) -> Mesh:
	error = why
	return null
