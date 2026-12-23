class_name Tiles3DGlb
extends RefCounted
## One tile of a 3D Tiles tileset (docs/TILES3D_FORMAT.md): its GLB's JSON and
## BIN chunk, its buffer views (meshopt-decoded on request), and readers for
## exactly the accessors the contract lists: POSITION (uint16, 16-bit
## quantized over the tile's rectangle, version 5), NORMAL (int8), COLOR_0
## (uint16 linear), _FEATURE_ID_0, triangle and hull indices, and the
## feature table. No general glTF.
##
## A tile that does not keep the contract is refused: `error` says why, and
## every reader then returns empty data. Every refusal is an explicit test with its own
## reason: every value read from the JSON has its type tested before it is
## compared or used as an index (in a release export a mistyped value would
## otherwise be read as something else, not stop anything). All of the JSON
## is checked when the tile is parsed (_check_json, one pass over each
## list):
##
## - the GLB's header and chunks (sizes, one JSON and one BIN chunk);
## - asset version; extensions only the contract's; KHR_mesh_quantization
##   and EXT_meshopt_compression required, nothing else;
## - buffers; every buffer view within its buffer and on a multiple of 8
##   bytes; a compressed view's data within the BIN chunk, its codec's first
##   byte, mode, filter and stride, its decoded size at most what its codec
##   can produce from its data (MESHOPT_MAX_RATIO) and buffer 1 at most
##   MAX_DECODED_BYTES (both before anything is allocated);
## - the node graph (version 5): the scene's one root node 0 `placement`
##   with a matrix of 16 finite numbers, kind nodes (each kind once) under
##   it, one mesh node `<kind>_0` under each with its quantization (a
##   translation and a scale of 3 finite numbers each, the scale's all
##   above 0), convex collider nodes under those, hull nodes outside the
##   scene with their collider's mesh node's translation and scale, likewise
##   collision mesh nodes with their mesh node's; children
##   in range, one parent each, the walk bounded (it ends even on a graph
##   with cycles); no other transform anywhere (whether the quantization
##   fits the tile's address is Tiles3DBuild's check);
## - asset.extras.tile, the tile's own address (the caller compares it with
##   the one it asked for: Tiles3DBuild); every material's roughness and
##   metallic factors, numbers in [0, 1];
## - meshes: each used once (a render mesh by its mesh node, a hull mesh by
##   its collider, a collision mesh by the mesh node whose extras.collision
##   names it); primitives typed; every accessor serving exactly one role
##   (POSITION, NORMAL, _FEATURE_ID_0, COLOR_0, triangle indices, hull
##   indices; a hull shares its render primitive's POSITION, a collision
##   mesh's primitive k its mesh node's drawn primitive k's), none unused;
##   per role its component type, type, normalized, byte offset aligned to
##   its component, its view's stride, its bytes within the view; a
##   primitive's attributes all of one count; triangle indices a positive
##   multiple of three, hulls at least four points;
## - the feature table (types, string offsets).
##
## What needs the data is checked when read: triangle indices below the
## vertex count, hull indices ascending below it, feature ids below the
## table's count (all_below: no per-value loop), exact positions finite.
##
## One way in: parse(glb_bytes), a GLB as fetched; its compressed views are
## decoded on request with a decoder Callable (Tiles3DGlb.native_decoder()).
## Every tile is meshopt-compressed (EXT_meshopt_compression required, two
## buffers); one that is not is refused by name.

const GLB_MAGIC := 0x46546C67
const CHUNK_JSON := 0x4E4F534A
const CHUNK_BIN := 0x004E4942
const SHORT := 5123
const BYTE := 5120
const UBYTE := 5121
const UINT := 5125
const FLOAT := 5126
## 2^23: a float32 whose bits are 0x4B00_0000 | q is exactly 2^23 + q (q < 2^23).
const TWO23 := 8388608.0
## The extensions a tile may name, and those it may require (GLB layout).
const KNOWN_EXTENSIONS := ["EXT_mesh_features", "EXT_meshopt_compression", "EXT_structural_metadata", "KHR_mesh_quantization", "KHR_physics_rigid_bodies"]
const REQUIRABLE_EXTENSIONS := ["EXT_meshopt_compression", "KHR_mesh_quantization"]
## The kind nodes (Node tree).
const KINDS := ["ground", "water", "buildings", "barriers_fence", "barriers_wall", "barriers_retaining_wall", "barriers_hedge", "barriers_guard_rail", "pieces", "decks"]
## The roles an accessor serves: per role, per component type (JSON numbers
## are floats) its element's bytes as the views hold it (padding included);
## its type; normalized; whether its view has a byteStride (vertex
## attributes) (Primitives and accessors).
const _ROLES := {
	"POSITION": [{5123.0: 8}, "VEC3", false, true],
	"NORMAL": [{5120.0: 4}, "VEC3", true, true],
	"COLOR_0": [{5123.0: 8}, "VEC4", true, true],
	"_FEATURE_ID_0": [{5121.0: 4, 5123.0: 4}, "SCALAR", false, true],
	"indices": [{5123.0: 2, 5125.0: 4}, "SCALAR", false, false],
	"hull": [{5123.0: 2, 5125.0: 4}, "SCALAR", false, false],
}
## Bytes of each component type.
const _COMPONENT_BYTES := {5120.0: 1, 5121.0: 1, 5123.0: 2, 5125.0: 4, 5126.0: 4}
## Buffer view strides (byteStride, absent: 0).
const _VIEW_STRIDES := {0.0: true, 4.0: true, 8.0: true, 12.0: true}
## Meshopt mode -> filter -> the strides it allows (EXT_meshopt_compression).
const _MESHOPT := {"ATTRIBUTES": {"NONE": {4.0: true, 8.0: true, 12.0: true}, "OCTAHEDRAL": {4.0: true}},
	"TRIANGLES": {"NONE": {2.0: true, 4.0: true}}, "INDICES": {"NONE": {2.0: true, 4.0: true}}}
## The first byte of each codec's data (the contract's: vertex codec version
## 0, index codec version 1, index sequence codec version 1).
const MESHOPT_HEADER := {"ATTRIBUTES": 0xA0, "TRIANGLES": 0xE1, "INDICES": 0xD1}
## The most bytes a codec can decode from one byte of its data: the vertex
## codec spends at least 2 bits of header on every 16 bytes (64); the index
## codec at least a code byte on every triangle of up to 12 bytes (12); the
## index sequence codec at least a byte on every index of up to 4 bytes (4).
## The sample's largest are 62, 6 and 2. A view declaring more is refused
## before anything is allocated.
const MESHOPT_MAX_RATIO := {"ATTRIBUTES": 64.0, "TRIANGLES": 12.0, "INDICES": 4.0}
## The most decoded bytes a tile may declare (buffer 1): 16 MiB, about 12
## times the largest tile of the one built world tree, downtown (1.38 MB of
## its 341 tiles, a level-4 tile; measured 2026-12-03). Checked before
## anything is allocated.
const MAX_DECODED_BYTES := 16 * 1048576
## The most bytes a tile's JSON chunk may have: 4 MiB, about 6.8 times the
## largest of downtown's 341 tiles (618 KB; measured 2026-12-03). Checked
## before the chunk is copied or parsed.
const MAX_JSON_BYTES := 4 * 1048576


var json: Dictionary
var bin := PackedByteArray()
## What went wrong ("" when the tile reads).
var error := ""
## Bytes as fetched.
var size := 0
var _views := {}
var _features: Array = []
var _parents := {}
## Buffer 1's byteLength (the decoded bytes), else -1.
var _fallback_length := -1
## json's lists (checked to be lists of objects).
var _bviews: Array = []
var _accs: Array = []
var _nodes: Array = []
var _meshes: Array = []
var _materials: Array = []
## Per accessor its role ("" none).
var _roles := PackedStringArray()
## asset.extras.tile: the address the tile names itself by.
var tile_address := ""
var lights: Array = []
## The street objects standing in a T0 or T1 tile (docs/TILES3D_FORMAT.md,
## Street objects): [{kind, variant, model, flags, heading, scale, at: [u, height, v]}].
var objects: Array = []
## The scene's nodes depth first; its mesh nodes [{node, kind, name, mesh}];
## its convex collider nodes.
var _scene_order := PackedInt32Array()
var _mesh_nodes: Array = []
var _colliders := PackedInt32Array()
## Per buffer view: 0 unused, 1 one accessor's, 2 hull accessors'.
var _view_users := PackedByteArray()
## Per node 1 when the scene reaches it.
var _in_scene := PackedByteArray()


## A GLB's bytes; error set when it is not one, or not one the contract allows.
static func parse(bytes: PackedByteArray) -> Tiles3DGlb:
	var glb := Tiles3DGlb.new()
	glb.size = bytes.size()
	if bytes.size() < 28 or bytes.decode_u32(0) != GLB_MAGIC or bytes.decode_u32(4) != 2:
		glb.error = "not a glTF 2 binary (%d bytes)" % bytes.size()
		return glb
	if bytes.decode_u32(8) != bytes.size():
		glb.error = "GLB length %d, %d bytes (truncated or padded)" % [bytes.decode_u32(8), bytes.size()]
		return glb
	var json_length := bytes.decode_u32(12)
	if json_length > MAX_JSON_BYTES:
		glb.error = "a JSON chunk of %d bytes, more than %d" % [json_length, MAX_JSON_BYTES]
		return glb
	if bytes.decode_u32(16) != CHUNK_JSON or json_length == 0 or json_length % 4 != 0 or 20 + json_length + 8 > bytes.size():
		glb.error = "the first chunk is not a JSON chunk of whole words within the file"
		return glb
	var at := 20 + json_length
	var bin_length := bytes.decode_u32(at)
	if bytes.decode_u32(at + 4) != CHUNK_BIN or bin_length % 4 != 0 or at + 8 + bin_length != bytes.size():
		glb.error = "the second chunk is not one BIN chunk of whole words ending the file"
		return glb
	glb.bin = bytes.slice(at + 8, at + 8 + bin_length)
	glb._set_json(bytes.slice(20, 20 + json_length).get_string_from_utf8())
	return glb


## Sets `error` (the first problem stays) and returns false.
func _refuse(why: String) -> bool:
	if error == "":
		error = why
	return false


## A JSON value as a whole number >= 0, else -1 (absent, not a number, not whole).
static func _int(v: Variant) -> int:
	if typeof(v) != TYPE_FLOAT and typeof(v) != TYPE_INT:
		return -1
	var f := float(v)
	if f < 0.0 or f != floorf(f) or f > 4294967295.0:
		return -1
	return int(f)


## Whether `v` is a whole JSON number in [0, below).
static func _index(v: Variant, below: int) -> bool:
	return typeof(v) == TYPE_FLOAT and v >= 0.0 and v < below and v == floorf(v)


## Whether JSON value `a` is `b`: the same type and equal. (GDScript's ==
## between some types stops on a script error in a debug build and means
## something else in a release one: every comparison with a value read from
## the JSON goes through here, or follows a type test.)
static func _eq(a: Variant, b: Variant) -> bool:
	return typeof(a) == typeof(b) and a == b


## Whether `v` is a whole JSON number >= 0.
static func _whole(v: Variant) -> bool:
	return typeof(v) == TYPE_FLOAT and v >= 0.0 and v == floorf(v) and v <= 4294967295.0


func _set_json(text: String) -> void:
	var parsed: Variant = JSON.parse_string(text)
	if not parsed is Dictionary:
		_refuse("its JSON chunk does not parse")
		return
	json = parsed
	if not _check_json() and error == "":
		_refuse("its JSON is not the contract's")


# --- Checking the JSON -----------------------------------------------------------

## The whole JSON (see the class comment). Each part returns false with
## `error` set at the first problem.
func _check_json() -> bool:
	return _check_top() and _check_views() and _check_nodes() and _check_meshes() and _check_accessors() and _check_table()


## A top-level list of objects (empty when absent); false when not one.
func _objects(key: String) -> Variant:
	var v: Variant = json.get(key, [])
	if not v is Array:
		_refuse("%s is not a list" % key)
		return null
	for item: Variant in v:
		if not item is Dictionary:
			_refuse("%s has an entry that is not an object" % key)
			return null
	return v


## Optional T0 lights. Their u and v may overhang the tile just like a
## building mesh. Godot JSON decodes numbers as floats.
static func light_error(light: Variant) -> String:
	if not light is Dictionary:
		return "expected a light object"
	for key in light:
		if key not in ["at", "rgb", "energy", "range_m", "cone_deg"]:
			return "unknown field " + str(key)
	for key in ["at", "rgb"]:
		var values: Variant = light.get(key)
		if not values is Array or values.size() != 3:
			return key + " needs three components"
		for value: Variant in values:
			if typeof(value) not in [TYPE_FLOAT, TYPE_INT] or not is_finite(value):
				return key + " has a non-finite or non-numeric component"
			if key == "rgb" and (value < 0 or value > 255 or value != floorf(value)):
				return "rgb must contain bytes"
	for key in ["range_m", "energy", "cone_deg"]:
		if key == "cone_deg" and not light.has(key):
			continue
		var value: Variant = light.get(key)
		if typeof(value) not in [TYPE_FLOAT, TYPE_INT] or not is_finite(value) or value <= 0:
			return key + " must be finite and positive"
		if key == "cone_deg" and value >= 90:
			return "cone_deg must be less than 90"
	return ""


## A street object of a tile, or why not: whole numbers for kind, variant,
## model, flags and heading (65536ths of a turn, below 65536), a positive
## scale (the model's uniform size), an anchor of three finite numbers.
static func object_error(o: Variant) -> String:
	if not o is Dictionary:
		return "expected an object"
	var keys: Array = (o as Dictionary).keys()
	keys.sort()
	if keys != ["at", "flags", "heading", "kind", "model", "scale", "variant"]:
		return "keys %s, not at, flags, heading, kind, model, scale, variant" % [keys]
	for key in ["kind", "variant", "model", "flags", "heading"]:
		var value: Variant = o.get(key)
		if typeof(value) not in [TYPE_FLOAT, TYPE_INT] or value < 0 or value != floorf(value):
			return key + " is not a whole number of 0 or more"
	if o.heading > 65535:
		return "heading above 65535"
	var scale: Variant = o.get("scale")
	if typeof(scale) not in [TYPE_FLOAT, TYPE_INT] or not is_finite(scale) or scale <= 0:
		return "scale is not a positive number"
	var at: Variant = o.get("at")
	if not at is Array or at.size() != 3:
		return "at needs three components"
	for value: Variant in at:
		if typeof(value) not in [TYPE_FLOAT, TYPE_INT] or not is_finite(value):
			return "at has a non-finite or non-numeric component"
	return ""


## Asset, extensions, the top-level lists, buffers.
func _check_top() -> bool:
	var asset: Variant = json.get("asset")
	if not asset is Dictionary or not _eq(asset.get("version"), "2.0"):
		return _refuse("asset.version is not 2.0")
	var extras: Variant = asset.get("extras")
	if not extras is Dictionary or not extras.get("tile") is String:
		return _refuse("asset.extras.tile is missing: not a version-4 tile (its own address)")
	tile_address = extras.tile
	if extras.has("lights"):
		if not tile_address.begins_with("18/") or not extras.lights is Array or extras.lights.is_empty():
			return _refuse("asset.extras.lights requires a nonempty array on a T0 tile")
		for i in extras.lights.size():
			var problem := light_error(extras.lights[i])
			if problem != "":
				return _refuse("asset.extras.lights[%d]: %s" % [i, problem])
		lights = extras.lights
	if extras.has("objects"):
		if not (tile_address.begins_with("18/") or tile_address.begins_with("17/")) or not extras.objects is Array or extras.objects.is_empty():
			return _refuse("asset.extras.objects requires a nonempty array on a T0 or T1 tile")
		for i in extras.objects.size():
			var problem := object_error(extras.objects[i])
			if problem != "":
				return _refuse("asset.extras.objects[%d]: %s" % [i, problem])
		objects = extras.objects
	var used: Variant = json.get("extensionsUsed", [])
	var required: Variant = json.get("extensionsRequired", [])
	if not used is Array or not required is Array:
		return _refuse("extensionsUsed or extensionsRequired is not a list")
	for e: Variant in used:
		if not e is String or not e in KNOWN_EXTENSIONS:
			return _refuse("an unknown extension %s" % [e])
	for e: Variant in required:
		if not e is String or not e in REQUIRABLE_EXTENSIONS or not e in used:
			return _refuse("requires extension %s, which this loader does not read" % [e])
	if not "KHR_mesh_quantization" in required:
		return _refuse("KHR_mesh_quantization is not required (NORMAL is int8)")
	if not "EXT_meshopt_compression" in required:
		return _refuse("not meshopt-compressed: EXT_meshopt_compression is not required (every tile of the format is: docs/TILES3D_FORMAT.md)")
	for key in ["textures", "images", "samplers", "cameras", "skins", "animations"]:
		if json.has(key):
			return _refuse("has %s (the contract has none)" % key)
	if json.has("scene") and not _eq(json.scene, 0.0):
		return _refuse("scene %s, not 0" % [json.scene])
	if json.has("extensions") and not json.extensions is Dictionary:
		return _refuse("extensions is not an object")
	var lists := {}
	for key in ["accessors", "bufferViews", "buffers", "meshes", "nodes", "materials", "scenes"]:
		var list: Variant = _objects(key)
		if list == null:
			return false
		lists[key] = list
	_bviews = lists.bufferViews
	_accs = lists.accessors
	_nodes = lists.nodes
	_meshes = lists.meshes
	_materials = lists.materials
	for m: Dictionary in _materials:
		if not m.get("name") is String:
			return _refuse("a material without a name")
		var pbr: Variant = m.get("pbrMetallicRoughness")
		if not pbr is Dictionary or not _unit(pbr.get("roughnessFactor")) or not _unit(pbr.get("metallicFactor")):
			return _refuse("material %s: no roughnessFactor and metallicFactor in [0, 1]" % m.name)
	var buffers: Array = lists.buffers
	if buffers.size() != 2:
		return _refuse("%d buffers, not two (the BIN chunk and meshopt's decoded buffer)" % buffers.size())
	for i in buffers.size():
		if buffers[i].has("uri") or not _whole(buffers[i].get("byteLength")):
			return _refuse("buffer %d is not an embedded buffer with a byteLength" % i)
	var b0 := int(buffers[0].byteLength)
	if b0 > bin.size() or bin.size() - b0 > 3:
		return _refuse("buffer 0 has %d bytes, the BIN chunk %d" % [b0, bin.size()])
	var exts: Variant = buffers[1].get("extensions")
	var ext: Variant = exts.get("EXT_meshopt_compression") if exts is Dictionary else null
	if not ext is Dictionary or not _eq(ext.get("fallback"), true):
		return _refuse("buffer 1 is not EXT_meshopt_compression's fallback buffer")
	if buffers[1].byteLength > MAX_DECODED_BYTES:
		return _refuse("buffer 1 declares %d decoded bytes, more than %d" % [int(buffers[1].byteLength), MAX_DECODED_BYTES])
	_fallback_length = int(buffers[1].byteLength)
	return true


## Every buffer view: within its buffer, on a multiple of 8 bytes; a
## compressed one (buffer 1) with its data within the BIN chunk on a
## multiple of 8, its codec's first byte, a mode, filter and stride the
## contract names, decoding to its byteLength, and no more than its codec
## can produce from its data.
func _check_views() -> bool:
	var bin_size := float(bin.size())
	var fallback_size := float(_fallback_length)
	# [start, end) of every view and every compressed view's data, per buffer:
	# none may overlap another (a view moved onto another's bytes).
	var ranges := [[], []]
	for i in _bviews.size():
		var v: Dictionary = _bviews[i]
		var buffer: Variant = v.get("buffer")
		var at: Variant = v.get("byteOffset", 0.0)
		var length: Variant = v.get("byteLength")
		var stride: Variant = v.get("byteStride", 0.0)
		if typeof(buffer) != TYPE_FLOAT or typeof(at) != TYPE_FLOAT or typeof(length) != TYPE_FLOAT or typeof(stride) != TYPE_FLOAT \
				or at < 0.0 or fmod(at, 8.0) != 0.0 or length <= 0.0 or length != floorf(length) or not _VIEW_STRIDES.has(stride):
			return _refuse("buffer view %d: buffer %s, offset %s, length %s, stride %s" % [i, buffer, at, length, stride])
		var exts: Variant = v.get("extensions")
		if buffer == 0.0:
			if v.has("extensions") or at + length > bin_size:
				return _refuse("buffer view %d: %s bytes at %s outside the BIN chunk's %d (or compressed in buffer 0)" % [i, length, at, bin.size()])
			ranges[0].append(Vector2i(int(at), int(at + length)))
			continue
		if buffer != 1.0 or fallback_size < 0.0 or not exts is Dictionary or not exts.get("EXT_meshopt_compression") is Dictionary or at + length > fallback_size:
			return _refuse("buffer view %d: buffer %s, %s bytes at %s: outside buffer 1's %d bytes, or not compressed there" % [i, buffer, length, at, _fallback_length])
		var ext: Dictionary = exts.EXT_meshopt_compression
		var src_at: Variant = ext.get("byteOffset", 0.0)
		var src_length: Variant = ext.get("byteLength")
		var count: Variant = ext.get("count")
		var mstride: Variant = ext.get("byteStride")
		var mode: Variant = ext.get("mode")
		var filter: Variant = ext.get("filter", "NONE")
		var src_buffer: Variant = ext.get("buffer")
		if typeof(src_buffer) != TYPE_FLOAT or typeof(src_at) != TYPE_FLOAT or typeof(src_length) != TYPE_FLOAT or src_buffer != 0.0 \
				or src_at < 0.0 or fmod(src_at, 8.0) != 0.0 or src_length <= 0.0 or src_length != floorf(src_length) or src_at + src_length > bin_size:
			return _refuse("buffer view %d: meshopt data outside the BIN chunk" % i)
		if typeof(count) != TYPE_FLOAT or typeof(mstride) != TYPE_FLOAT or count <= 0.0 or count != floorf(count) or count * mstride != length or (stride != 0.0 and stride != mstride):
			return _refuse("buffer view %d: meshopt count %s × stride %s is not its %s bytes" % [i, count, mstride, length])
		var filters: Variant = _MESHOPT.get(mode) if mode is String else null
		var allowed: Variant = filters.get(filter) if filters != null and filter is String else null
		if allowed == null or not allowed.has(mstride) or (mode == "TRIANGLES" and fmod(count, 3.0) != 0.0):
			return _refuse("buffer view %d: meshopt mode %s, filter %s, stride %s" % [i, mode, filter, mstride])
		if bin[int(src_at)] != MESHOPT_HEADER[mode]:
			return _refuse("buffer view %d: meshopt %s data starting 0x%02x, not 0x%02x" % [i, mode, bin[int(src_at)], MESHOPT_HEADER[mode]])
		if length > src_length * MESHOPT_MAX_RATIO[mode]:
			return _refuse("buffer view %d: %s decoded bytes from %s, more than meshopt %s can produce" % [i, length, src_length, mode])
		ranges[1].append(Vector2i(int(at), int(at + length)))
		ranges[0].append(Vector2i(int(src_at), int(src_at + src_length)))
	for b in 2:
		var list: Array = ranges[b]
		list.sort()
		for k in range(1, list.size()):
			if list[k].x < list[k - 1].y:
				return _refuse("buffer %d: two views over the same bytes (at %d)" % [b, list[k].x])
	return true


## The node graph (see the class comment); the scene's order, mesh nodes,
## colliders.
func _check_nodes() -> bool:
	var count := _nodes.size()
	for i in count:
		var node: Dictionary = _nodes[i]
		if node.has("rotation") or (node.has("matrix") and i != 0):
			return _refuse("node %d has a transform the contract does not allow (a rotation, or a matrix not node 0's)" % i)
		if node.has("name") and not node.name is String:
			return _refuse("node %d: a name that is not text" % i)
		# A key with null is a key: it must hold what the contract says.
		var mesh: Variant = node.get("mesh")
		if node.has("mesh") and (typeof(mesh) != TYPE_FLOAT or mesh < 0.0 or mesh >= _meshes.size() or mesh != floorf(mesh)):
			return _refuse("node %d: mesh %s does not exist" % [i, node.mesh])
		if node.has("extras") and not node.extras is Dictionary:
			return _refuse("node %d: extras is not an object" % i)
		if not node.has("children"):
			continue
		var kids: Variant = node.children
		if not kids is Array:
			return _refuse("node %d: children is not a list" % i)
		for c: Variant in kids:
			if typeof(c) != TYPE_FLOAT or c < 0.0 or c >= count or c != floorf(c) or c == i:
				return _refuse("node %d has child %s, not a node" % [i, c])
			var k := int(c)
			if _parents.has(k):
				return _refuse("node %d has two parents" % k)
			_parents[k] = i
	var scenes: Array = json.get("scenes", [])
	if scenes.size() != 1 or not scenes[0].get("nodes") is Array or not _eq(scenes[0].nodes, [0.0]):
		return _refuse("not exactly one scene whose nodes are [0] (the placement node)")
	var placement: Dictionary = _nodes[0] if count > 0 else {}
	if not _eq(placement.get("name"), "placement") or placement.has("mesh") or placement.has("extras") or not TilesLoader._numbers(placement.get("matrix"), 16):
		return _refuse("node 0 is not the placement node (named placement, a matrix of 16 finite numbers, no mesh)")
	# The walk from the placement: kind nodes, their mesh node, colliders,
	# nothing deeper; each node at most once (it ends whatever the graph).
	var visited := _in_scene
	visited.resize(count)
	visited[0] = 1
	_scene_order.append(0)
	var kinds := {}
	for r: Variant in placement.get("children", []):
		var k := int(r)
		if visited[k] != 0:
			return _refuse("node %d is reached twice" % k)
		visited[k] = 1
		_scene_order.append(k)
		var kind_node: Dictionary = _nodes[k]
		var kind: Variant = kind_node.get("name")
		if not kind in KINDS or kinds.has(kind) or kind_node.has("mesh") or kind_node.has("extras"):
			return _refuse("node %d under the placement is not a kind node, or its kind twice (%s)" % [k, kind])
		if kind_node.has("translation") or kind_node.has("scale"):
			return _refuse("kind node %d (%s) has a transform (only mesh nodes carry one, their quantization)" % [k, kind])
		kinds[kind] = true
		var meshes: Variant = kind_node.get("children", [])
		if (meshes as Array).size() != 1:
			return _refuse("kind node %s has %d mesh nodes, not exactly one" % [kind, (meshes as Array).size()])
		for c: Variant in meshes:
			var m := int(c)
			if visited[m] != 0:
				return _refuse("node %d is reached twice" % m)
			visited[m] = 1
			_scene_order.append(m)
			if not _check_mesh_node(m, kind):
				return false
			for cc: Variant in _nodes[m].get("children", []):
				var h := int(cc)
				if visited[h] != 0:
					return _refuse("node %d is reached twice" % h)
				visited[h] = 1
				_scene_order.append(h)
				if not _check_collider_node(h):
					return false
	# Outside the scene only hull nodes: a mesh, nothing else of the scene's.
	for i in count:
		if visited[i] != 0:
			continue
		var node: Dictionary = _nodes[i]
		# (Nothing of a hull node is read: its mesh is its collider's.)
		if _parents.has(i) or node.has("children") or not node.has("mesh") or node.has("extras"):
			return _refuse("node %d lies outside the scene and is not a hull or collision mesh node" % i)
	return true


## A mesh node `m` under kind node `kind`: `<kind>_0`, a mesh,
## collision extras typed.
func _check_mesh_node(m: int, kind: String) -> bool:
	var node: Dictionary = _nodes[m]
	var name: Variant = node.get("name")
	if not node.has("mesh") or not _eq(name, kind + "_0"):
		return _refuse("node %d under %s is not the mesh node %s_0 (%s)" % [m, kind, kind, name])
	if node.has("extras") and not _check_collision_extras(m):
		return false
	var t := _three(node, "translation")
	var s := _three(node, "scale")
	if t.is_empty() or s.is_empty() or not (s[0] > 0.0 and s[1] > 0.0 and s[2] > 0.0):
		return _refuse("mesh node %d (%s): its quantization is not a translation and a scale of 3 finite numbers, the scale's above 0 (translation %s, scale %s)" % [m, name, node.get("translation"), node.get("scale")])
	_mesh_nodes.append({"node": m, "kind": kind, "name": name, "mesh": int(node.mesh), "translation": t, "scale": s})
	return true


## Node `node`'s `key` (translation or scale) as 3 finite float64 numbers,
## else empty.
static func _three(node: Dictionary, key: String) -> PackedFloat64Array:
	var v: Variant = node.get(key)
	if not v is Array or v.size() != 3:
		return PackedFloat64Array()
	for c: Variant in v:
		if typeof(c) != TYPE_FLOAT or not is_finite(c):
			return PackedFloat64Array()
	return PackedFloat64Array(v)


## A convex collider node `h`: no mesh, children or transform of its own,
## collision extras.
func _check_collider_node(h: int) -> bool:
	var node: Dictionary = _nodes[h]
	if node.has("mesh") or node.has("children") or not node.has("extras") or not node.extras.has("collision") or node.has("translation") or node.has("scale"):
		return _refuse("node %d under a mesh node is not a collider node (no mesh, children or transform; collision extras)" % h)
	if not _check_collision_extras(h):
		return false
	_colliders.append(h)
	return true


## extras.collision's types: shape, layer and body text, mesh an index.
func _check_collision_extras(i: int) -> bool:
	if not _nodes[i].extras.has("collision"):
		return true
	var c: Variant = _nodes[i].extras.collision
	if not c is Dictionary or not c.get("shape") is String or not c.get("layer") is String or not c.get("body") is String or not _index(c.get("mesh"), _meshes.size()):
		return _refuse("node %d: extras.collision is not a shape, layer and body with a mesh" % i)
	return true


## Whether `v` is a JSON number in [0, 1].
static func _unit(v: Variant) -> bool:
	return typeof(v) == TYPE_FLOAT and v >= 0.0 and v <= 1.0


## Whether `s` is 2^e for a whole e in [-30, 30].
static func _power_of_two(s: float) -> bool:
	if not (s > 0.0) or not is_finite(s):
		return false
	var e := roundf(log(s) / log(2.0))
	return absf(e) <= 30.0 and pow(2.0, e) == s


## Meshes and the roles of their accessors (see the class comment).
func _check_meshes() -> bool:
	_roles.resize(_accs.size())
	var used := PackedByteArray()
	used.resize(_meshes.size())
	for m: Dictionary in _mesh_nodes:
		var mesh: int = m.mesh
		if used[mesh] != 0:
			return _refuse("mesh %d is drawn by two nodes" % mesh)
		used[mesh] = 1
		var prims: Variant = _meshes[mesh].get("primitives")
		if not prims is Array or prims.is_empty():
			return _refuse("node %d: a mesh without primitives" % m.node)
		for prim: Variant in prims:
			if not _check_render_prim(prim, m):
				return false
	# Hull meshes: one primitive of points, the POSITION of a render
	# primitive, indices of their own; each hull mesh one collider's.
	for h in _colliders:
		var c: Dictionary = _nodes[h].extras.collision
		var mesh := int(c.mesh)
		if c.shape != "convex":
			continue
		if used[mesh] != 0:
			return _refuse("node %d: hull mesh %d is used twice or drawn" % [h, mesh])
		used[mesh] = 2
		var prims: Variant = _meshes[mesh].get("primitives")
		var prim: Variant = prims[0] if prims is Array and prims.size() == 1 else null
		if not prim is Dictionary or not _eq(prim.get("mode"), 0.0) or prim.has("material") or not prim.get("attributes") is Dictionary or prim.attributes.size() != 1 \
				or not _index(prim.attributes.get("POSITION"), _accs.size()) or not _index(prim.get("indices"), _accs.size()):
			return _refuse("node %d: a hull mesh that is not one primitive of points with POSITION and indices" % h)
		if _roles[int(prim.attributes.POSITION)] != "POSITION":
			return _refuse("node %d: a hull whose POSITION is no render primitive's" % h)
		if not _assign(int(prim.indices), "hull"):
			return false
	# The mesh node whose quantization each hull or collision mesh is in.
	var owner_of := {}
	for h in _colliders:
		var c: Dictionary = _nodes[h].extras.collision
		if c.shape == "convex":
			owner_of[int(c.mesh)] = parent_of(h)
	# Collision meshes (ground and water collide without their skirts:
	# docs/TILES3D_FORMAT.md, Primitives, accessors, features, collision): a
	# trimesh another than its mesh node's drawn one, per drawn primitive k
	# one triangle primitive with drawn primitive k's POSITION, indices of
	# its own and nothing else. (Which kinds collide so: Tiles3DBuild.)
	for m: Dictionary in _mesh_nodes:
		var c: Variant = _nodes[m.node].get("extras", {}).get("collision")
		if not c is Dictionary or c.shape == "convex" or int(c.mesh) == m.mesh:
			continue
		var mesh := int(c.mesh)
		if used[mesh] != 0:
			return _refuse("node %d: collision mesh %d is used twice or drawn" % [m.node, mesh])
		used[mesh] = 3
		owner_of[mesh] = m.node
		var drawn: Array = _meshes[m.mesh].primitives
		var prims: Variant = _meshes[mesh].get("primitives")
		if not prims is Array or prims.size() != drawn.size():
			return _refuse("node %d: collision mesh %d has not one primitive per drawn primitive (%d)" % [m.node, mesh, drawn.size()])
		for k in drawn.size():
			var prim: Variant = prims[k]
			if not prim is Dictionary or not _eq(prim.get("mode", 4.0), 4.0) or prim.size() != (3 if prim.has("mode") else 2) \
					or not prim.get("attributes") is Dictionary or prim.attributes.size() != 1 or not _index(prim.get("indices"), _accs.size()):
				return _refuse("node %d: collision mesh %d primitive %d is not triangles of POSITION and indices only" % [m.node, mesh, k])
			if not _eq(prim.attributes.get("POSITION"), drawn[k].attributes.POSITION):
				return _refuse("node %d: collision mesh %d primitive %d has POSITION %s, not its drawn primitive's POSITION %s" % [m.node, mesh, k, prim.attributes.get("POSITION"), drawn[k].attributes.POSITION])
			if not _assign(int(prim.indices), "indices"):
				return false
	# Nodes outside the scene name hull or collision meshes only, each with
	# its mesh node's quantization; no mesh unused.
	for i in _nodes.size():
		var node: Dictionary = _nodes[i]
		if node.has("mesh") and _in_scene[i] == 0 and not owner_of.has(int(node.mesh)):
			return _refuse("node %d outside the scene names mesh %d, not a hull or collision mesh" % [i, int(node.mesh)])
		if node.has("mesh") and _in_scene[i] == 0:
			var owner: Dictionary = _nodes[owner_of[int(node.mesh)]]
			if _three(node, "translation") != PackedFloat64Array(owner.translation) or _three(node, "scale") != PackedFloat64Array(owner.scale):
				return _refuse("node %d (mesh %d, outside the scene): its translation %s and scale %s are not its mesh node's %s and %s" % [i, int(node.mesh), node.get("translation"), node.get("scale"), owner.translation, owner.scale])
	for mesh in _meshes.size():
		if used[mesh] == 0:
			return _refuse("mesh %d is used by nothing" % mesh)
	return true


## A drawn primitive's types and its accessors' roles; its attributes all
## of one count.
func _check_render_prim(prim: Variant, m: Dictionary) -> bool:
	if not prim is Dictionary:
		return _refuse("node %d: a primitive that is not an object" % m.node)
	if not _eq(prim.get("mode", 4.0), 4.0):
		return _refuse("node %d: a drawn primitive of mode %s" % [m.node, prim.get("mode")])
	var attrs: Variant = prim.get("attributes")
	if not attrs is Dictionary or not _index(prim.get("indices"), _accs.size()) or not _index(prim.get("material"), _materials.size()):
		return _refuse("node %d: a primitive without attributes, indices or material" % m.node)
	if prim.has("extensions"):
		var exts: Variant = prim.extensions
		var features: Variant = exts.get("EXT_mesh_features") if exts is Dictionary else null
		var ids: Variant = features.get("featureIds") if features is Dictionary else null
		if not ids is Array:
			return _refuse("node %d: a primitive's extensions without EXT_mesh_features featureIds" % m.node)
		for f: Variant in ids:
			if not f is Dictionary or not _whole(f.get("featureCount")) or not _whole(f.get("attribute")) or not _whole(f.get("propertyTable")):
				return _refuse("node %d: a feature id set that is not featureCount, attribute and propertyTable" % m.node)
	var count := -1
	for key: Variant in attrs:
		if not key is String or not _ROLES.has(key) or key == "indices" or key == "hull":
			return _refuse("node %d: attribute %s, which the contract does not have" % [m.node, key])
		var a: Variant = attrs[key]
		if not _index(a, _accs.size()):
			return _refuse("node %d: attribute %s: accessor %s does not exist" % [m.node, key, a])
		if not _assign(int(a), key):
			return false
		var n: Variant = _accs[int(a)].get("count")
		if not _whole(n) or (count >= 0 and n != count):
			return _refuse("node %d: attribute %s has %s elements, the primitive's others %d" % [m.node, key, n, count])
		count = int(n)
	return _assign(int(prim.indices), "indices")


## Accessor `a` serves `role`; false when it already serves one.
func _assign(a: int, role: String) -> bool:
	if _roles[a] != "":
		return _refuse("accessor %d serves both %s and %s" % [a, _roles[a], role])
	_roles[a] = role
	return true


## Every accessor: a role; per role its component type, type, normalized,
## no sparse, offsets aligned to its component, its view's stride, its
## bytes within its view; triangle indices a positive multiple of three,
## hulls at least four points. Each view holds one accessor from its start
## (Primitives and accessors), except that hulls share views, hull
## accessors only, none overlapping another.
func _check_accessors() -> bool:
	_view_users.resize(_bviews.size())
	var hull_ranges := {}
	for a in _accs.size():
		var role := _roles[a]
		if role == "":
			return _refuse("accessor %d is used by nothing" % a)
		var acc: Dictionary = _accs[a]
		var spec: Array = _ROLES[role]
		var component: Variant = acc.get("componentType")
		var element: Variant = spec[0].get(component) if typeof(component) == TYPE_FLOAT else null
		var type: Variant = acc.get("type")
		var normalized: Variant = acc.get("normalized", false)
		if element == null or typeof(type) != TYPE_STRING or type != spec[1] or typeof(normalized) != TYPE_BOOL or normalized != spec[2] or acc.has("sparse"):
			return _refuse("%s accessor %d is %s %s, normalized %s, not %s %s" % [role, a, acc.get("type"), component, acc.get("normalized", false), spec[1], spec[0].keys()])
		var count: Variant = acc.get("count")
		var at: Variant = acc.get("byteOffset", 0.0)
		var bv: Variant = acc.get("bufferView")
		if typeof(count) != TYPE_FLOAT or typeof(at) != TYPE_FLOAT or typeof(bv) != TYPE_FLOAT or count < 0.0 or count != floorf(count) \
				or at < 0.0 or bv < 0.0 or bv >= _bviews.size() or bv != floorf(bv):
			return _refuse("%s accessor %d: count %s, offset %s, view %s" % [role, a, count, at, bv])
		var v: Dictionary = _bviews[int(bv)]
		var stride: float = v.get("byteStride", 0.0)
		var component_bytes: float = _COMPONENT_BYTES[component]
		if fmod(at, component_bytes) != 0.0 or fmod(float(v.get("byteOffset", 0.0)) + at, component_bytes) != 0.0:
			return _refuse("%s accessor %d: offset %s is not on a multiple of its %d-byte components" % [role, a, at, int(component_bytes)])
		if (spec[3] and stride != element) or (not spec[3] and stride != 0.0) or at + count * element > float(v.byteLength):
			return _refuse("%s accessor %d needs %s bytes at %s of view %s (%s bytes, stride %s)" % [role, a, count * element, at, bv, v.byteLength, stride])
		if (role == "indices" and (count == 0.0 or fmod(count, 3.0) != 0.0)) or (role == "hull" and count < 4.0):
			return _refuse("%s accessor %d: %s indices" % [role, a, count])
		var users := _view_users[int(bv)]
		if role != "hull":
			if users != 0 or at != 0.0:
				return _refuse("%s accessor %d: view %d is not its own from its start" % [role, a, int(bv)])
			_view_users[int(bv)] = 1
		else:
			if users == 1:
				return _refuse("hull accessor %d: view %d is another accessor's" % [a, int(bv)])
			_view_users[int(bv)] = 2
			hull_ranges.get_or_add(int(bv), []).append(Vector2i(int(at), int(at + count * element)))
	for bv: int in hull_ranges:
		var list: Array = hull_ranges[bv]
		list.sort()
		for k in range(1, list.size()):
			if list[k].x < list[k - 1].y:
				return _refuse("hull accessors over the same bytes of view %d" % bv)
	return true


## The feature table (types, offsets), read into `_features`; none is fine
## for a tile with no feature ids.
func _check_table() -> bool:
	var exts: Variant = json.get("extensions")
	if not exts is Dictionary or not exts.has("EXT_structural_metadata"):
		return true
	var meta: Variant = exts.EXT_structural_metadata
	var tables: Variant = meta.get("propertyTables") if meta is Dictionary else null
	if not tables is Array or tables.size() != 1 or not tables[0] is Dictionary:
		return _refuse("not one property table")
	var table: Dictionary = tables[0]
	var count: Variant = table.get("count")
	var props: Variant = table.get("properties")
	if not _whole(count) or not props is Dictionary or not props.get("key") is Dictionary or not props.get("material") is Dictionary:
		return _refuse("a property table without count, key and material")
	var keys := _strings(props.key, int(count))
	var materials := _strings(props.material, int(count))
	if error != "":
		return false
	for i in int(count):
		_features.append({"key": keys[i], "material": materials[i]})
	return true


func _strings(prop: Dictionary, count: int) -> PackedStringArray:
	var out := PackedStringArray()
	if not _eq(prop.get("stringOffsetType"), "UINT32") or not _index(prop.get("values"), _bviews.size()) or not _index(prop.get("stringOffsets"), _bviews.size()):
		_refuse("string property without UINT32 offsets, values and offsets views")
		return out
	if _bviews[int(prop.values)].buffer != 0.0 or _bviews[int(prop.stringOffsets)].buffer != 0.0 or _view_users[int(prop.values)] != 0 or _view_users[int(prop.stringOffsets)] != 0:
		_refuse("a property table's view is compressed or an accessor's")
		return out
	var values := view(int(prop.values))
	var offsets_raw := view(int(prop.stringOffsets))
	if offsets_raw.size() < 4 * (count + 1):
		_refuse("%d string offsets for %d strings" % [offsets_raw.size() / 4, count])
		return out
	var offsets := offsets_raw.slice(0, 4 * (count + 1)).to_int32_array()
	for i in count:
		if offsets[i] < 0 or offsets[i + 1] < offsets[i] or offsets[i + 1] > values.size():
			_refuse("string %d's offsets %d..%d outside %d bytes" % [i, offsets[i], offsets[i + 1], values.size()])
			return PackedStringArray()
		out.append(values.slice(offsets[i], offsets[i + 1]).get_string_from_utf8())
	return out


# --- Views ---------------------------------------------------------------------------

## The meshopt decoder of the native extension (game/addons/meshopt_decoder),
## or an invalid Callable when the class is not loaded (the standard web
## preset, or a desktop run without its binaries). Called by name: GDScript
## must not name the class, which may not exist.
static func native_decoder() -> Callable:
	if not ClassDB.class_exists("MeshoptDecoder"):
		return Callable()
	return func(source: PackedByteArray, count: int, stride: int, mode: String, filter: String) -> PackedByteArray:
		return ClassDB.class_call_static("MeshoptDecoder", "decode_gltf_buffer", source, count, stride, mode, filter)


## The compressed views not decoded yet.
func pending_views() -> PackedInt32Array:
	var out := PackedInt32Array()
	if error != "":
		return out
	for i in _bviews.size():
		if _bviews[i].buffer == 1.0 and not _views.has(i):
			out.append(i)
	return out


## Decodes compressed view `i` (checked by _check_views) with `decoder`
## (native_decoder()); false and `error` set when it fails.
func decode_view(i: int, decoder: Callable) -> bool:
	if error != "" or i < 0 or i >= _bviews.size() or _bviews[i].buffer != 1.0:
		return _refuse("view %d is not a compressed view of a tile that reads" % i)
	if not decoder.is_valid():
		return _refuse("view %d is meshopt-compressed and no decoder is loaded" % i)
	var mo: Dictionary = _bviews[i].extensions.EXT_meshopt_compression
	var at := int(mo.get("byteOffset", 0.0))
	var count := int(mo.count)
	var stride := int(mo.byteStride)
	var out: PackedByteArray = decoder.call(bin.slice(at, at + int(mo.byteLength)), count, stride, mo.mode, mo.get("filter", "NONE"))
	if out.size() != count * stride:
		return _refuse("view %d did not decode (%s, %d bytes out)" % [i, mo.mode, out.size()])
	_views[i] = out
	return true


## A buffer view's bytes (decoded first if compressed); empty with `error`
## set when the tile does not read or the view is not decoded.
func view(i: int) -> PackedByteArray:
	if _views.has(i):
		return _views[i]
	if i < 0 or i >= _bviews.size():
		_refuse("view %d does not exist" % i)
		return PackedByteArray()
	var v: Dictionary = _bviews[i]
	var at := int(v.get("byteOffset", 0.0))
	var out: PackedByteArray
	if v.buffer == 0.0:
		out = bin.slice(at, at + int(v.byteLength))
	else:
		_refuse("view %d is compressed and not decoded" % i)
		return PackedByteArray()
	_views[i] = out
	return out


# --- Accessors -------------------------------------------------------------------

## Accessor `a` if it serves `what` (a role of _ROLES; all checked by
## _check_accessors), else {} with `error` set.
func accessor(a: int, what: String) -> Dictionary:
	if error != "" or a < 0 or a >= _roles.size() or _roles[a] != what:
		_refuse("accessor %d is not a %s accessor" % [a, what])
		return {}
	return _accs[a]


## The bytes of one element of accessor `a` as its view holds it, else 0.
func element_bytes(a: int) -> int:
	if a < 0 or a >= _roles.size() or _roles[a] == "":
		return 0
	return _ROLES[_roles[a]][0][_accs[a].componentType]


## An accessor's bytes, tight from its first element (byteOffset 0 in its view
## in every tile here, but hull indices share one view at their own offsets).
## Empty with `error` set when the view holds fewer.
func accessor_bytes(a: int, element_bytes: int) -> PackedByteArray:
	var acc: Dictionary = _accs[a]
	var raw := view(int(acc.bufferView))
	var at := int(acc.get("byteOffset", 0.0))
	var n := int(acc.count) * element_bytes
	if at + n > raw.size():
		_refuse("accessor %d: %d bytes at %d of a view of %d" % [a, n, at, raw.size()])
		return PackedByteArray()
	return raw.slice(at, at + n)


## Accessor `a`'s count (0 when it does not exist).
func accessor_count(a: int) -> int:
	if a < 0 or a >= _accs.size():
		_refuse("accessor %d does not exist" % a)
		return 0
	return maxi(_int(_accs[a].get("count")), 0)


## Accessor `a`'s component type (0 when it does not exist).
func _component(a: int) -> int:
	return _int(_accs[a].get("componentType")) if a >= 0 and a < _accs.size() else 0


# --- Nodes ---------------------------------------------------------------------

func parent_of(node: int) -> int:
	return _parents.get(node, -1)


## The nodes of the scene, depth first (as _check_nodes walked them).
func scene_nodes() -> PackedInt32Array:
	return _scene_order if error == "" else PackedInt32Array()


## The mesh nodes in the scene, kind node by kind node: [{node, kind, name,
## mesh, translation, scale}] (the quantization, PackedFloat64Array each).
func mesh_nodes() -> Array:
	return _mesh_nodes if error == "" else []


## The scene's convex collider nodes.
func collider_nodes() -> PackedInt32Array:
	return _colliders if error == "" else PackedInt32Array()


# --- Reading accessors -----------------------------------------------------------

## A POSITION accessor's quantized values q (uint16 x, y, z, 2 bytes of
## padding) as floats, exactly (docs/TILES3D_FORMAT.md, Positions), without
## a loop: each value's two bytes blitted into a word 0x4B00_0000 make the
## float32 2^23 + q, then 2^23 off (exact). Every q in [0, 65535] is
## allowed, so nothing is refused here; the caller places them by the mesh
## node's quantization and the tile's address (Tiles3DBuild).
func positions(a: int) -> PackedVector3Array:
	var acc := accessor(a, "POSITION")
	if acc.is_empty():
		return PackedVector3Array()
	var count := int(acc.count)
	if count == 0:
		return PackedVector3Array()
	var raw := accessor_bytes(a, 8)
	if raw.is_empty():
		return PackedVector3Array()
	var dst := Image.create_from_data(12, count, false, Image.FORMAT_R8, _high_bytes(12 * count))
	var src := Image.create_from_data(8, count, false, Image.FORMAT_R8, raw)
	for c in 3:
		dst.blit_rect(src, Rect2i(2 * c, 0, 2, count), Vector2i(4 * c, 0))
	return Transform3D(Basis.IDENTITY, -Vector3.ONE * TWO23) * dst.get_data().to_vector3_array()


## Whether every component is a finite number: under a zero transform a
## finite vector becomes (±0, ±0, ±0), equal to Vector3.ZERO, and one with a
## NaN or an infinity a NaN, equal to nothing.
static func all_finite(p: PackedVector3Array) -> bool:
	return (Transform3D(Basis.from_scale(Vector3.ZERO), Vector3.ZERO) * p).count(Vector3.ZERO) == p.size()


## How many coordinates of `p` lie outside [lo, hi] on their axis (one on a
## limit counts as outside), without a loop over the positions: (v − lo) · 2^20
## and (hi − v) · 2^20 per axis (one Transform3D each; v · 2^20 and lo · 2^20
## are exact, and a rounded sum keeps the sign of the exact one, zero only when
## it is zero), as float32 pixels converted to 8 bits (Image.convert clamps
## below 0 to 0 and truncates, so a value at or outside its limit, or less than
## 4e-9 m inside it, becomes 0): the zero bytes counted. Measured 2026-11-23:
## 0.64 ms for a level-4 tile of 53 303 positions (sorting each axis for its
## bounds: 6.6 ms). For finite positions only: a NaN becomes 0 on both
## limits (counted twice); callers check all_finite first and say so.
static func outside_count(p: PackedVector3Array, lo: Vector3, hi: Vector3) -> int:
	if p.is_empty():
		return 0
	const H := 1048576.0
	var out := 0
	for x: Transform3D in [Transform3D(Basis.from_scale(Vector3.ONE * H), -lo * H), Transform3D(Basis.from_scale(Vector3.ONE * -H), hi * H)]:
		var image := Image.create_from_data(1, p.size(), false, Image.FORMAT_RGBF, (x * p).to_byte_array())
		image.convert(Image.FORMAT_RGB8)
		out += image.get_data().count(0)
	return out


## The bounds of `p` (for a refusal's message: a sort per axis, slow).
static func bounds_of(p: PackedVector3Array) -> AABB:
	if p.is_empty():
		return AABB()
	var image := Image.create_from_data(3, p.size(), false, Image.FORMAT_RF, p.to_byte_array())
	var lo := Vector3.ZERO
	var hi := Vector3.ZERO
	for c in 3:
		var column := Image.create(1, p.size(), false, Image.FORMAT_RF)
		column.blit_rect(image, Rect2i(c, 0, 1, p.size()), Vector2i.ZERO)
		var f := column.get_data().to_float32_array()
		f.sort()
		lo[c] = f[0]
		hi[c] = f[f.size() - 1]
	return AABB(lo, hi - lo)


static var _high := PackedByteArray()


## 12·n bytes of [0, 0, 0, 0x4B] words: the high halves of float32 2^23 + q.
static func _float_high(n: int) -> PackedByteArray:
	return _high_bytes(12 * n)


## `count` bytes (a multiple of 4) of [0, 0, 0, 0x4B] words.
static func _high_bytes(count: int) -> PackedByteArray:
	if _high.size() < count:
		var b := PackedByteArray([0, 0, 0, 0x4B])
		while b.size() < count:
			b.append_array(b)
		_high = b
	return _high.slice(0, count)


## Whether each of `count` unsigned values (`width` 1 or 2 bytes, little-endian,
## one every `stride` bytes of `raw`) is below `limit` (1 to 65536), without a
## loop: each value v becomes the float 2^23 + v (its bytes blitted into
## words 0x4B00_0000; three a Vector3, the last padded with 0), then
## 2^103 · (2^23 + v) − 2^103 · (2^23 + limit) = 2^103 · (v − limit), exact
## (both terms representable, within a factor of two of each other), is at
## most −2^103 for a value below the limit and at least 0 otherwise, and that
## times 2^127 is −inf below the limit and +0 or +inf otherwise: every vector
## must equal (−inf, −inf, −inf).
static func all_below(raw: PackedByteArray, count: int, stride: int, width: int, limit: int) -> bool:
	if count == 0:
		return true
	if limit <= 0 or limit > 65536 or raw.size() != stride * count:
		return false
	var rows := (count + 2) / 3 * 3
	var dst := Image.create_from_data(4, rows, false, Image.FORMAT_R8, _high_bytes(4 * rows))
	dst.blit_rect(Image.create_from_data(stride, count, false, Image.FORMAT_R8, raw), Rect2i(0, 0, width, count), Vector2i.ZERO)
	return _below_biased(dst.get_data().to_vector3_array(), limit)


const _TWO103 := 10141204801825835211973625643008.0
const _TWO127 := 170141183460469231731687303715884105728.0
const _ALL_BELOW := Vector3(-INF, -INF, -INF)


## Floats 2^23 + v (v < 2^23): whether every v is below `limit` (all_below).
static func _below_biased(biased: PackedVector3Array, limit: int) -> bool:
	var shifted := Transform3D(Basis.from_scale(Vector3.ONE * _TWO103), Vector3.ONE * (-_TWO103 * (TWO23 + float(limit)))) * biased
	var flagged := Transform3D(Basis.from_scale(Vector3.ONE * _TWO127), Vector3.ZERO) * shifted
	return flagged.count(_ALL_BELOW) == flagged.size()


## Triangle indices with Godot's winding (second and third corner of every
## triangle swapped), as int32, by byte shuffles (Image.blit_rect): no loop.
## Every index must be below `vertex_count` (else `error`).
func triangle_indices(a: int, vertex_count: int) -> PackedInt32Array:
	var acc := accessor(a, "indices")
	if acc.is_empty():
		return PackedInt32Array()
	var n := int(acc.count)
	var t := n / 3
	if acc.componentType == 5123.0:
		var raw := accessor_bytes(a, 2)
		if raw.is_empty():
			return PackedInt32Array()
		var src := Image.create_from_data(3, t, false, Image.FORMAT_RG8, raw)
		# Into words 0x4B00_0000: floats 2^23 + index, checked (_below_biased),
		# then the high halves cleared: the int32 indices.
		var dst := Image.create_from_data(6, t, false, Image.FORMAT_RG8, _float_high(t))
		dst.blit_rect(src, Rect2i(0, 0, 1, t), Vector2i(0, 0))
		dst.blit_rect(src, Rect2i(2, 0, 1, t), Vector2i(2, 0))
		dst.blit_rect(src, Rect2i(1, 0, 1, t), Vector2i(4, 0))
		if not _below_biased(dst.get_data().to_vector3_array(), mini(vertex_count, 65536)):
			_refuse("a triangle index of accessor %d is not below the vertex count %d" % [a, vertex_count])
			return PackedInt32Array()
		for column in [1, 3, 5]:
			dst.fill_rect(Rect2i(column, 0, 1, t), Color(0, 0, 0, 0))
		return dst.get_data().to_int32_array()
	var raw32 := accessor_bytes(a, 4)
	if raw32.is_empty():
		return PackedInt32Array()
	# Never in the sample (docs/TILES3D_FORMAT.md): a loop is fine.
	for v in raw32.to_int32_array():
		if v < 0 or v >= vertex_count:
			_refuse("a triangle index of accessor %d is not below the vertex count %d" % [a, vertex_count])
			return PackedInt32Array()
	var src := Image.create_from_data(3, t, false, Image.FORMAT_RGBA8, raw32)
	var dst := Image.create(3, t, false, Image.FORMAT_RGBA8)
	dst.blit_rect(src, Rect2i(0, 0, 1, t), Vector2i(0, 0))
	dst.blit_rect(src, Rect2i(2, 0, 1, t), Vector2i(1, 0))
	dst.blit_rect(src, Rect2i(1, 0, 1, t), Vector2i(2, 0))
	return dst.get_data().to_int32_array()


## A hull's point indices as they are, int32: below `vertex_count` and
## strictly ascending (each point once) (else `error`).
func plain_indices(a: int, vertex_count: int) -> PackedInt32Array:
	var acc := accessor(a, "hull")
	if acc.is_empty():
		return PackedInt32Array()
	var n := int(acc.count)
	var out := PackedInt32Array()
	if acc.componentType == 5125.0:
		out = accessor_bytes(a, 4).to_int32_array()
	else:
		var raw := accessor_bytes(a, 2)
		if raw.is_empty():
			return out
		var src := Image.create_from_data(1, n, false, Image.FORMAT_RG8, raw)
		var dst := Image.create(2, n, false, Image.FORMAT_RG8)
		dst.blit_rect(src, Rect2i(0, 0, 1, n), Vector2i(0, 0))
		out = dst.get_data().to_int32_array()
	var last := -1
	for v in out:
		if v <= last or v >= vertex_count:
			_refuse("hull accessor %d: point %d is not ascending below the vertex count %d" % [a, v, vertex_count])
			return PackedInt32Array()
		last = v
	return out


## NORMAL (int8 x, y, z, pad) of vertices [from, to) into `out` (sized by the
## caller): each component max(c / 127, −1), times `scale` (a placement's
## inverse transpose: mirror and east-west scale; ONE for none), the vector
## normalized.
func normals_into(a: int, out: PackedVector3Array, from: int, to: int, words: PackedInt32Array, scale := Vector3.ONE) -> void:
	for i in range(from, to):
		var w := words[i]
		out[i] = (Vector3(maxf(((w << 56) >> 56) / 127.0, -1.0), maxf(((w << 48) >> 56) / 127.0, -1.0), maxf(((w << 40) >> 56) / 127.0, -1.0)) * scale).normalized()


## Triangle indices with the second and third corner of every triangle
## swapped (a mirrored placement turns the winding over; this turns it back),
## by byte shuffles: no loop.
static func swap_winding(indices: PackedInt32Array) -> PackedInt32Array:
	var t := indices.size() / 3
	if t == 0:
		return indices
	var src := Image.create_from_data(3, t, false, Image.FORMAT_RGBA8, indices.to_byte_array())
	var dst := Image.create(3, t, false, Image.FORMAT_RGBA8)
	dst.blit_rect(src, Rect2i(0, 0, 1, t), Vector2i(0, 0))
	dst.blit_rect(src, Rect2i(2, 0, 1, t), Vector2i(1, 0))
	dst.blit_rect(src, Rect2i(1, 0, 1, t), Vector2i(2, 0))
	return dst.get_data().to_int32_array()


## The NORMAL accessor's words (one int32 a vertex) for normals_into.
func normal_words(a: int) -> PackedInt32Array:
	if accessor(a, "NORMAL").is_empty():
		return PackedInt32Array()
	return accessor_bytes(a, 4).to_int32_array()


## COLOR_0 (uint16 linear RGBA, normalized) as today's 8-bit sRGB colours
## (Color8): round(linear_to_srgb(v / 65535) · 255) gives today's byte back.
func colors(a: int) -> PackedColorArray:
	var out := PackedColorArray()
	var acc := accessor(a, "COLOR_0")
	if acc.is_empty():
		return out
	var n := int(acc.count)
	var raw := accessor_bytes(a, 8)
	if raw.size() != 8 * n:
		return out
	out.resize(n)
	var cache := {}
	for i in n:
		var key := raw.decode_u32(8 * i) | (raw.decode_u32(8 * i + 4) << 32)
		var c: Variant = cache.get(key)
		if c == null:
			c = Color8(_srgb8(raw.decode_u16(8 * i)), _srgb8(raw.decode_u16(8 * i + 2)), _srgb8(raw.decode_u16(8 * i + 4)), _srgb8_alpha(raw.decode_u16(8 * i + 6)))
			cache[key] = c
		out[i] = c
	return out


static func _srgb8(v: int) -> int:
	var x := v / 65535.0
	var s := x * 12.92 if x <= 0.0031308 else 1.055 * pow(x, 1.0 / 2.4) - 0.055
	return roundi(s * 255.0)


static func _srgb8_alpha(v: int) -> int:
	return roundi(v / 65535.0 * 255.0)


## _FEATURE_ID_0 (uint8 or uint16, 4 bytes a vertex) as int32.
func feature_ids(a: int) -> PackedInt32Array:
	var acc := accessor(a, "_FEATURE_ID_0")
	if acc.is_empty():
		return PackedInt32Array()
	var words := accessor_bytes(a, 4).to_int32_array()
	var mask := 0xFF if acc.componentType == 5121.0 else 0xFFFF
	for i in words.size():
		words[i] = words[i] & mask
	return words


## Whether every _FEATURE_ID_0 of accessor `a` names a feature of the tile's
## table (below its count), without reading them one by one (all_below);
## `error` set when not.
func check_feature_ids(a: int) -> bool:
	var acc := accessor(a, "_FEATURE_ID_0")
	if acc.is_empty():
		return false
	var table := _features.size()
	var raw := accessor_bytes(a, 4)
	if not all_below(raw, int(acc.count), 4, 1 if acc.componentType == 5121.0 else 2, mini(table, 65536)):
		return _refuse("a feature id of accessor %d is not below the feature table's %d" % [a, table])
	return true


## The property table: per feature id {key, material} (read by _check_table).
func features() -> Array:
	return _features


## A primitive's material name ("" when it has none; checked by _check_meshes).
func material_name(prim: Dictionary) -> String:
	var m: Variant = prim.get("material")
	if not _index(m, _materials.size()):
		return ""
	return _materials[int(m)].name


## The GLB supplies the linear colour while the verified maps are on the way.
func material_colour(prim: Dictionary) -> Color:
	var v: Variant = _materials[int(prim.material)].pbrMetallicRoughness.get("baseColorFactor")
	if v is Array and v.size() == 4 and _unit(v[0]) and _unit(v[1]) and _unit(v[2]):
		return Color(v[0], v[1], v[2]).linear_to_srgb()
	return Color.WHITE


## A primitive's material's [roughness, metallic] factors (checked by
## _check_top), [NAN, NAN] when it has none.
func material_factors(prim: Dictionary) -> Array:
	var m: Variant = prim.get("material")
	if not _index(m, _materials.size()):
		return [NAN, NAN]
	var pbr: Dictionary = _materials[int(m)].pbrMetallicRoughness
	return [float(pbr.roughnessFactor), float(pbr.metallicFactor)]
