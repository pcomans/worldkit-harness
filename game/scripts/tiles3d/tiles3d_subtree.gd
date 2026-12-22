class_name Tiles3DSubtree
extends RefCounted
## One binary subtree file of 3D Tiles 1.1 implicit tiling
## (docs/TILES3D_FORMAT.md, Subtrees): "subt", version 1, a 24-byte header,
## JSON, then the binary body; tileAvailability, one contentAvailability and
## childSubtreeAvailability, each a `constant` (0 or 1) or a `bitstream` (a
## buffer view of the one internal buffer) with `availableCount`. Bits are in
## Morton order per level (x in the even bits), levels one after another from
## the subtree's root, bit i in byte i / 8 at bit i mod 8.
##
## Anything else is refused (`error` says why; every question then answers
## false): another magic or version, sizes past the file, a buffer with a uri
## (an external file), a view off its buffer or not on a multiple of 8 bytes,
## a bitstream shorter than its bits, an availableCount that is not the
## number of bits set, a constant other than 0 or 1.

const MAGIC := 0x74627573
var error := ""
## Levels in the subtree (the tileset's subtreeLevels).
var levels := 0
var _tile := {}
var _content := {}
var _child := {}
var _body := PackedByteArray()
var _views: Array = []


## The subtree in `bytes`, of `subtree_levels` levels.
static func parse(bytes: PackedByteArray, subtree_levels: int) -> Tiles3DSubtree:
	var s := Tiles3DSubtree.new()
	s.levels = subtree_levels
	s._read(bytes)
	return s


func _refuse(why: String) -> void:
	if error == "":
		error = why


## Bits in the tile and content availability: (4^levels − 1) / 3.
func tile_bits() -> int:
	return ((1 << (2 * levels)) - 1) / 3


## Bits in the child subtree availability: 4^levels.
func child_bits() -> int:
	return 1 << (2 * levels)


func _read(bytes: PackedByteArray) -> void:
	if bytes.size() < 24 or bytes.decode_u32(0) != MAGIC:
		return _refuse("not a subtree file (no \"subt\" header)")
	if bytes.decode_u32(4) != 1:
		return _refuse("subtree version %d, not 1" % bytes.decode_u32(4))
	var json_len := bytes.decode_u64(8)
	var bin_len := bytes.decode_u64(16)
	if json_len < 0 or bin_len < 0 or 24 + json_len + bin_len > bytes.size():
		return _refuse("JSON %d and binary %d bytes past the file's %d" % [json_len, bin_len, bytes.size()])
	var data: Variant = JSON.parse_string(bytes.slice(24, 24 + json_len).get_string_from_utf8())
	if not data is Dictionary:
		return _refuse("its JSON is not an object")
	_body = bytes.slice(24 + json_len, 24 + json_len + bin_len)
	var buffers: Variant = data.get("buffers", [])
	if not buffers is Array or buffers.size() > 1:
		return _refuse("buffers is not a list of at most one")
	var buffer_len := 0
	if buffers.size() == 1:
		var b: Variant = buffers[0]
		if not b is Dictionary or b.has("uri") or not Tiles3DGlb._whole(b.get("byteLength")) or int(b.byteLength) > _body.size():
			return _refuse("buffer 0 is not the internal buffer with a byteLength within the body (%d bytes)" % _body.size())
		buffer_len = int(b.byteLength)
	var views: Variant = data.get("bufferViews", [])
	if not views is Array:
		return _refuse("bufferViews is not a list")
	for v: Variant in views:
		if not v is Dictionary or not Tiles3DGlb._eq(v.get("buffer"), 0.0) or not Tiles3DGlb._whole(v.get("byteOffset", 0.0)) or not Tiles3DGlb._whole(v.get("byteLength")):
			return _refuse("a buffer view that is not buffer 0 with an offset and length")
		var at := int(v.get("byteOffset", 0.0))
		if at % 8 != 0 or at + int(v.byteLength) > buffer_len:
			return _refuse("a buffer view at %d of %d bytes: not on a multiple of 8, or past the buffer's %d" % [at, int(v.byteLength), buffer_len])
		_views.append(_body.slice(at, at + int(v.byteLength)))
	var contents: Variant = data.get("contentAvailability")
	if not contents is Array or contents.size() != 1:
		return _refuse("contentAvailability is not a list of one")
	_tile = _availability(data.get("tileAvailability"), tile_bits(), "tileAvailability")
	_content = _availability(contents[0], tile_bits(), "contentAvailability")
	_child = _availability(data.get("childSubtreeAvailability"), child_bits(), "childSubtreeAvailability")


## {constant} or {bits: PackedByteArray}; {} with `error` set.
func _availability(a: Variant, bits: int, what: String) -> Dictionary:
	if error != "":
		return {}
	if not a is Dictionary:
		_refuse("%s is missing" % what)
		return {}
	if a.has("constant"):
		if a.has("bitstream") or not (Tiles3DGlb._eq(a.constant, 0.0) or Tiles3DGlb._eq(a.constant, 1.0)):
			_refuse("%s: constant %s, not 0 or 1 (or with a bitstream too)" % [what, a.constant])
			return {}
		return {"constant": int(a.constant)}
	if not Tiles3DGlb._index(a.get("bitstream"), _views.size()):
		_refuse("%s: no constant and no bitstream view" % what)
		return {}
	var view: PackedByteArray = _views[int(a.bitstream)]
	if view.size() * 8 < bits:
		_refuse("%s: %d bytes for %d bits" % [what, view.size(), bits])
		return {}
	var set := 0
	for i in bits:
		set += (view[i >> 3] >> (i & 7)) & 1
	if not Tiles3DGlb._eq(a.get("availableCount"), float(set)):
		_refuse("%s: availableCount %s, %d bits set" % [what, a.get("availableCount"), set])
		return {}
	return {"bits": view}


static func _bit(a: Dictionary, i: int) -> bool:
	if a.is_empty():
		return false
	if a.has("constant"):
		return a.constant == 1
	var b: PackedByteArray = a.bits
	return (b[i >> 3] >> (i & 7)) & 1 == 1


## Morton index of (x, y): x in the even bits, y in the odd.
static func morton(x: int, y: int) -> int:
	var out := 0
	for b in 31:
		out |= ((x >> b) & 1) << (2 * b)
		out |= ((y >> b) & 1) << (2 * b + 1)
	return out


## The bit of the tile at relative level `d` and (x, y) within the subtree
## (0 <= x, y < 2^d).
static func tile_index(d: int, x: int, y: int) -> int:
	return ((1 << (2 * d)) - 1) / 3 + morton(x, y)


func tile(d: int, x: int, y: int) -> bool:
	return error == "" and _bit(_tile, tile_index(d, x, y))


func content(d: int, x: int, y: int) -> bool:
	return error == "" and _bit(_content, tile_index(d, x, y))


## The child subtree at (x, y) of relative level `levels` (0 <= x, y < 2^levels).
func child_subtree(x: int, y: int) -> bool:
	return error == "" and _bit(_child, morton(x, y))


## (x, y) of Morton index `i`.
static func demorton(i: int) -> Vector2i:
	var x := 0
	var y := 0
	for b in 16:
		x |= ((i >> (2 * b)) & 1) << b
		y |= ((i >> (2 * b + 1)) & 1) << b
	return Vector2i(x, y)


## The indices of the bits set in `a` below `bits` (zero bytes skipped).
static func _set_bits(a: Dictionary, bits: int) -> PackedInt32Array:
	var out := PackedInt32Array()
	if a.is_empty() or (a.has("constant") and a.constant == 0):
		return out
	if a.has("constant"):
		for i in bits:
			out.append(i)
		return out
	var b: PackedByteArray = a.bits
	for byte in (bits + 7) / 8:
		if b[byte] == 0:
			continue
		for k in 8:
			var i := byte * 8 + k
			if i < bits and (b[byte] >> k) & 1 == 1:
				out.append(i)
	return out


## Every available tile: [d, x, y, has content] (relative level, place
## within the subtree), by walking the set bits only.
func available() -> Array:
	var out := []
	if error != "":
		return out
	for i in _set_bits(_tile, tile_bits()):
		var d := 0
		while ((1 << (2 * (d + 1))) - 1) / 3 <= i:
			d += 1
		var xy := demorton(i - ((1 << (2 * d)) - 1) / 3)
		out.append([d, xy.x, xy.y, _bit(_content, i)])
	return out


## Content bits whose tile bit is not set (a broken file): their indices.
func content_without_tile() -> PackedInt32Array:
	var out := PackedInt32Array()
	if error != "":
		return out
	for i in _set_bits(_content, tile_bits()):
		if not _bit(_tile, i):
			out.append(i)
	return out


## Every child subtree available: (x, y) at relative level `levels`.
func child_subtrees() -> Array:
	var out := []
	if error != "":
		return out
	for i in _set_bits(_child, child_bits()):
		out.append(demorton(i))
	return out
