extends RefCounted
## Made-up version-4 files for the game's tests (docs/TILES3D_FORMAT.md):
## subtree files, a world tree's tileset.json and subtrees of a few made-up
## cells (broken on request, for the source's refusals), and a writer's tile
## with its JSON changed. And, for the Earth tests of such worlds, a cell's
## middle as a start, longitude differences and the centre of a place's
## view bounds. No tile is written here: every tile comes from the
## build's writer (pipeline/lib/tiles3d-write.mjs; tests/world-tree-tiles.mjs,
## tests/made-up-world-tree.mjs), meshopt-compressed, which GDScript cannot
## write. No real place: the cells are where a test puts them. Positions are
## 16-bit quantized over the tile's rectangle grown by n tiles
## (docs/TILES3D_FORMAT.md, Positions): q 0 and 65535 are its sides at n = 0.
##
## One subtree writer (subtree_file; subtree_bytes is it given bit sets). It
## gives every bitstream and constant an `availableCount` (the bits set),
## which our contract requires (docs/TILES3D_FORMAT.md, Subtrees) and
## Cesium's test inputs leave out (its ImplicitTilingTester and
## cesium-native's subtree tests write none): a translated test that needs
## Cesium's input without it asks `no_count`.

const Q_MAX := 65535.0

## How near a centre must be: a hundredth of a cell (about 3 m east-west at
## the equator); the view bounds are float32 metres (a quarter metre off at
## 2000 km), a cell or half a cell off is far outside it.
const NEAR_DEG := EarthFrame.CELL_DEG / 100.0


## A mesh node's quantization for the tile at `address` grown by `n` tiles,
## heights from `lo` with step `s_y`: {translation, scale} as the writer
## writes them (docs/TILES3D_FORMAT.md, Positions).
static func quantization(address: String, n: int, lo: float, s_y: float) -> Dictionary:
	var size := Tiles3DBuild.tile_size_m(address)
	return {"translation": [-n * size[0], lo, -n * size[1]], "scale": [(2 * n + 1) * size[0] / Q_MAX, s_y, (2 * n + 1) * size[1] / Q_MAX]}


## A subtree file of `levels` levels: `tiles` and `content` sets of bit
## indices (Tiles3DSubtree.tile_index), `children` of child subtree bits;
## an empty set is the constant 0. `count_off` adds to tileAvailability's
## availableCount (a broken file). subtree_file writes it.
static func subtree_bytes(levels: int, tiles: Dictionary, content: Dictionary, children: Dictionary, count_off := 0) -> PackedByteArray:
	var tile_bits := ((1 << (2 * levels)) - 1) / 3
	var described := func(set: Dictionary, n: int) -> Variant:
		if set.is_empty():
			return 0
		var bits := PackedByteArray()
		bits.resize(n)
		bits.fill(0x30)
		for i: int in set:
			bits[i] = 0x31
		return bits.get_string_from_ascii()
	return subtree_file({"levels": levels, "tile": described.call(tiles, tile_bits), "content": described.call(content, tile_bits),
		"child": described.call(children, 1 << (2 * levels)), "count_off": count_off})


## A subtree file from a description, as Cesium's test helpers
## (ImplicitTilingTester, cesium-native's subtree tests) write it: a
## descriptor is "0"/"1" text (bit i is character i) or a constant 0 or 1;
## each bitstream padded to 8 bytes in the one buffer, its view's byteLength
## ceil(bits / 8), availableCount its bits set. desc: {levels, tile, content
## (absent: none), child, share_content (content's entry a copy of tile's),
## no_count (no availableCount), count_off (added to tileAvailability's
## availableCount: a broken file), omit_offset (a view's index: its
## byteOffset left out)}. The tests' one subtree writer.
static func subtree_file(desc: Dictionary) -> PackedByteArray:
	var levels: int = desc.levels
	var json := {}
	var views := []
	var body := PackedByteArray()
	var no_count: bool = desc.get("no_count", false)
	var entry := func(d: Variant, length: int) -> Dictionary:
		if not d is String:
			return {"constant": int(d)} if no_count else {"constant": int(d), "availableCount": int(d) * length}
		var s: String = d
		var bytes := PackedByteArray()
		bytes.resize((((s.length() + 7) / 8) + 7) / 8 * 8)
		var count := 0
		for i in s.length():
			if s[i] == "1":
				bytes[i >> 3] |= 1 << (i % 8)
				count += 1
		views.append({"buffer": 0, "byteOffset": body.size(), "byteLength": (s.length() + 7) / 8})
		body.append_array(bytes)
		return {"bitstream": views.size() - 1} if no_count else {"bitstream": views.size() - 1, "availableCount": count}
	var tile_bits := ((1 << (2 * levels)) - 1) / 3
	json.tileAvailability = entry.call(desc.tile, tile_bits)
	if int(desc.get("count_off", 0)) != 0:
		json.tileAvailability.availableCount = int(json.tileAvailability.get("availableCount", 0)) + int(desc.count_off)
	if desc.has("content"):
		json.contentAvailability = [json.tileAvailability.duplicate() if desc.get("share_content", false) else entry.call(desc.content, tile_bits)]
	json.childSubtreeAvailability = entry.call(desc.child, 1 << (2 * levels))
	if not views.is_empty():
		json.buffers = [{"byteLength": body.size()}]
		json.bufferViews = views
		if desc.has("omit_offset"):
			(views[int(desc.omit_offset)] as Dictionary).erase("byteOffset")
	return subtree_join(JSON.stringify(json).to_utf8_buffer(), body)


## A subtree file of a JSON chunk (as given, padded to 8 with spaces) and a
## binary body (padded to 8 with zeros).
static func subtree_join(text: PackedByteArray, body: PackedByteArray) -> PackedByteArray:
	var t := text.duplicate()
	while t.size() % 8 != 0:
		t.append(0x20)
	var b := body.duplicate()
	while b.size() % 8 != 0:
		b.append(0)
	var out := PackedByteArray()
	out.resize(24)
	out.encode_u32(0, 0x74627573)
	out.encode_u32(4, 1)
	out.encode_u64(8, t.size())
	out.encode_u64(16, b.size())
	out.append_array(t)
	out.append_array(b)
	return out


## Subtree file `bytes` with its JSON changed by edit(json) (in place);
## `drop_body`: the binary body left out (its bitstreams then lie in no
## buffer of the file).
static func subtree_edited(bytes: PackedByteArray, edit: Callable, drop_body := false) -> PackedByteArray:
	var n := bytes.decode_u64(8)
	var json: Dictionary = JSON.parse_string(bytes.slice(24, 24 + n).get_string_from_utf8())
	edit.call(json)
	return subtree_join(JSON.stringify(json).to_utf8_buffer(), PackedByteArray() if drop_body else bytes.slice(24 + n))


## The GLB `bytes` (a tile the build's writer wrote: tests/world-tree-tiles.mjs)
## with its JSON chunk changed by `edit` (Callable on the JSON Dictionary;
## JSON numbers come back as floats) and its BIN chunk as it was: a broken
## tile for a test. Not a writer: GDScript cannot write a tile's
## meshopt-compressed views, the writer is the one way to make a tile.
static func edited(bytes: PackedByteArray, edit: Callable) -> PackedByteArray:
	var at := 20 + bytes.decode_u32(12)
	var json: Dictionary = JSON.parse_string(bytes.slice(20, at).get_string_from_utf8())
	edit.call(json)
	return glb_with(json, bytes.slice(at + 8))


## A GLB of `json` and `bin` (the BIN chunk's data), numbers at full
## precision; "@@INF@@" and "@@NINF@@" become 1e999 and -1e999 (JSON has no
## infinity; a reader parses those as one).
static func glb_with(json: Dictionary, bin: PackedByteArray) -> PackedByteArray:
	var text := JSON.stringify(json, "", false, true).replace("\"@@INF@@\"", "1e999").replace("\"@@NINF@@\"", "-1e999").to_utf8_buffer()
	while text.size() % 4 != 0:
		text.append(0x20)
	var out := PackedByteArray()
	out.resize(20)
	out.encode_u32(0, Tiles3DGlb.GLB_MAGIC)
	out.encode_u32(4, 2)
	out.encode_u32(12, text.size())
	out.encode_u32(16, Tiles3DGlb.CHUNK_JSON)
	out.append_array(text)
	var head := PackedByteArray()
	head.resize(8)
	head.encode_u32(0, bin.size())
	head.encode_u32(4, Tiles3DGlb.CHUNK_BIN)
	out.append_array(head)
	out.append_array(bin)
	out.encode_u32(8, out.size())
	return out


## The tileset.json of a world tree (docs/TILES3D_FORMAT.md), with `world`
## merged into its metadata properties and the properties named in
## `left_out` left out (water_level_m: a world with no water).
static func tileset(world: Dictionary, left_out := []) -> Dictionary:
	var props := {"format_version": TreeSource.FORMAT_VERSION, "water_level_m": 0.0, "level_vertical_tolerance_m": [0.03, 0.15, 0.4, 0.8, 1.6],
		"level_skirt_m": [0.5, 1.0, 2.0, 4.0, 8.0], "draw_hysteresis_m": 440.0,
		"starts_name": ["made-up start"], "starts_lat": [0.0], "starts_lon": [0.0], "starts_height_m": [10.0], "starts_heading_deg": [0.0]}
	props.merge(world, true)
	for key: String in left_out:
		props.erase(key)
	var roots := []
	for k in 2:
		var w := -PI if k == 0 else 0.0
		roots.append({"boundingVolume": {"region": [w, -PI / 2, w + PI, PI / 2, -4096, 12288]}, "geometricError": 26214.4, "refine": "REPLACE",
			"content": {"uri": "%s/t/{level}/{x}/{y}.glb" % ["w", "e"][k]},
			"implicitTiling": {"subdivisionScheme": "QUADTREE", "subtreeLevels": 7, "availableLevels": 19, "subtrees": {"uri": "%s/s/{level}/{x}/{y}.subtree" % ["w", "e"][k]}}})
	return {"asset": {"version": "1.1", "generator": "made-up test fixture"},
		"metadata": {"class": "world", "properties": props}, "geometricError": 52428.8,
		"root": {"boundingVolume": {"region": [-PI, -PI / 2, PI, PI / 2, -4096, 12288]}, "geometricError": 52428.8, "refine": "REPLACE", "children": roots}}


## Writes a world tree into `dir`: the given cells (grid level 16 (x, y))
## built whole, with their level-3 and level-4 tiles (empty files: the
## source reads none);
## `world` into the metadata; `drop` tile ids ("L/x/y") left out of the
## subtrees and files (a broken world); `sea` tile ids available without
## content. Returns the tile ids written.
static func write_world(dir: String, cells: Array, world := {}, drop := [], sea := [], left_out := []) -> Array:
	var tiles := {}
	for c: Vector2i in cells:
		for gl in range(14, 19):
			var shift := gl - 16
			if shift <= 0:
				tiles["%d/%d/%d" % [gl, c.x >> -shift, c.y >> -shift]] = true
			else:
				for dy in 1 << shift:
					for dx in 1 << shift:
						tiles["%d/%d/%d" % [gl, (c.x << shift) + dx, (c.y << shift) + dy]] = true
	for id: String in drop:
		tiles.erase(id)
	DirAccess.make_dir_recursive_absolute(dir)
	var f := FileAccess.open(dir.path_join("tileset.json"), FileAccess.WRITE)
	f.store_string(JSON.stringify(tileset(world, left_out), "  "))
	f.close()
	# Subtrees: per root, L0 -> L7 -> L14, by grid tiles (implicit x = grid x
	# less 2^L for the east root).
	# "root/L/x/y" -> {tiles, content, children}; both roots' level-0
	# subtrees always (the contract's: one per root, empty or not).
	var subtrees := {"0/0/0/0": {"tiles": {}, "content": {}, "children": {}}, "1/0/0/0": {"tiles": {}, "content": {}, "children": {}}}
	var all := tiles.duplicate()
	for id: String in sea:
		all[id] = false
	for id: String in all:
		var p := id.split("/")
		var gl := int(p[0])
		var gx := int(p[1])
		var gy := int(p[2])
		# The tile and every ancestor available.
		for up in range(gl, -1, -1):
			var x := gx >> (gl - up)
			var yy := gy >> (gl - up)
			var root := 0 if x < (1 << up) else 1
			var ix := x - root * (1 << up)
			var sl := up - up % 7
			var d := up - sl
			var key := "%d/%d/%d/%d" % [root, sl, ix >> d, yy >> d]
			var s: Dictionary = subtrees.get_or_add(key, {"tiles": {}, "content": {}, "children": {}})
			var bit := Tiles3DSubtree.tile_index(d, ix - ((ix >> d) << d), yy - ((yy >> d) << d))
			s.tiles[bit] = true
			if up == gl and all[id]:
				s.content[bit] = true
			if d == 0 and sl > 0:
				var parent_key := "%d/%d/%d/%d" % [root, sl - 7, ix >> 7, yy >> 7]
				var ps: Dictionary = subtrees.get_or_add(parent_key, {"tiles": {}, "content": {}, "children": {}})
				ps.children[Tiles3DSubtree.morton(ix - ((ix >> 7) << 7), yy - ((yy >> 7) << 7))] = true
	for key: String in subtrees:
		var p := key.split("/")
		var path := dir.path_join("%s/s/%s/%s/%s.subtree" % [["w", "e"][int(p[0])], p[1], p[2], p[3]])
		DirAccess.make_dir_recursive_absolute(path.get_base_dir())
		var s: Dictionary = subtrees[key]
		var out := FileAccess.open(path, FileAccess.WRITE)
		out.store_buffer(subtree_bytes(7, s.tiles, s.content, s.children))
		out.close()
	for id: String in tiles:
		if id in sea:
			continue
		var p := id.split("/")
		var gl := int(p[0])
		var x := int(p[1])
		var root := 0 if x < (1 << gl) else 1
		var path := dir.path_join("%s/t/%d/%d/%s.glb" % [["w", "e"][root], gl, x - root * (1 << gl), p[2]])
		DirAccess.make_dir_recursive_absolute(path.get_base_dir())
		# Empty: the source names tile files and reads none (a test that
		# builds tiles uses the writer's, tests/world-tree-tiles.mjs).
		FileAccess.open(path, FileAccess.WRITE).close()
	return tiles.keys()


## The middle of a cell (grid level 16), as a world's start (made-up).
static func middle(cell: Vector2i) -> Dictionary:
	return {"starts_lat": [(cell.y + 0.5) * EarthFrame.CELL_DEG - 90.0], "starts_lon": [(cell.x + 0.5) * EarthFrame.CELL_DEG - 180.0], "starts_name": ["16/%d/%d" % [cell.x, cell.y]]}


## The shortest difference a - b of two longitudes (degrees), in [-180, 180).
static func lon_off(a: float, b: float) -> float:
	return fposmod(a - b + 180.0, 360.0) - 180.0


## Walk the whole fixture for tests of the file contract, including pages
## outside the starting view. Runtime selection never needs this enumeration.
class Audit extends TreeSource:
	var pending := {}
	var _tiles := {}
	var _cells := {}

	func read(data: Dictionary, base_dir: String) -> String:
		var problem := super(data, base_dir)
		if problem == "":
			for i in 2:
				var key := Vector3i(0, i, 0)
				pending[page_path(key)] = key
		return problem

	func more_files() -> Array:
		return pending.keys()

	func add_file(path: String, bytes: PackedByteArray) -> String:
		var key: Vector3i = pending[path]
		pending.erase(path)
		var problem := install(key, bytes)
		if problem != "":
			return problem
		for xy: Vector2i in pages[key].child_subtrees():
			var child := Vector3i(key.x + 7, key.y * 128 + xy.x, key.z * 128 + xy.y)
			pending[page_path(child)] = child
		if key.x == 14:
			for e: Array in pages[key].available():
				var level: int = 4 - e[0]
				var x: int = (key.y << e[0]) + e[1]
				var y: int = (key.z << e[0]) + e[2]
				_tiles["%d/%d/%d" % [level, x, y]] = true
				if level == 2:
					_cells["%d/%d" % [x, y]] = true
		if pending.is_empty() and _cells.is_empty():
			return "no built cell (no level-2 tile with content) in the world"
		return ""


static func read_all(files: WorldFiles, kind: String, path: String) -> Dictionary:
	var src := Audit.new()
	var data: Variant = await EarthLoader._read_object(files, path)
	if data is String:
		return {"error": data}
	var problem := src.read(data, path.get_base_dir())
	while problem == "" and not src.pending.is_empty():
		for file: String in src.more_files():
			var bytes := await files.fetch(file)
			if bytes.is_empty():
				return {"error": "%s did not load: %s%s" % [file.get_file(), file, files.reason(file)]}
			problem = src.add_file(file, bytes)
			if problem != "":
				break
	if problem != "":
		return {"error": "the %s world %s refused: %s" % [kind, path, problem]}
	return {"source": src, "files": 1 + src.subtrees_read}


## Wrapped extent of the cells in a complete geometry fixture.
static func built_cells_box(src: Audit) -> Rect2i:
	var cells := src._cells
	if cells.is_empty():
		return Rect2i()
	var cols := {}
	var lo_y := EarthFrame.ROW_MAX
	var hi_y := -1
	for key: String in cells:
		cols[int(key.get_slice("/", 0))] = true
		var y := int(key.get_slice("/", 1))
		lo_y = mini(lo_y, y)
		hi_y = maxi(hi_y, y)
	var xs: Array = cols.keys()
	xs.sort()
	# The gap after xs[g] (the last one's wraps to the first).
	var widest := -1
	var after := xs.size() - 1
	for g in xs.size():
		var gap: int = (xs[(g + 1) % xs.size()] - xs[g] + EarthFrame.COLS) % EarthFrame.COLS if xs.size() > 1 else EarthFrame.COLS
		if gap > widest:
			widest = gap
			after = g
	var west: int = xs[(after + 1) % xs.size()]
	var east: int = xs[after]
	var width := (east - west + EarthFrame.COLS) % EarthFrame.COLS + 1
	return Rect2i(Vector2i(west, lo_y), Vector2i(width, hi_y - lo_y + 1))


static func view_centre(src: Audit, lat: float, lon: float) -> PackedFloat64Array:
	var f := EarthFrame.scene_at(lat, lon)
	var box := built_cells_box(src)
	if f.error != "" or box.size == Vector2i.ZERO:
		return PackedFloat64Array()
	var a := f.frame_of_lattice(box.position.x * EarthFrame.CELL_STEPS, box.position.y * EarthFrame.CELL_STEPS)
	var b := f.frame_of_lattice(box.end.x * EarthFrame.CELL_STEPS, box.end.y * EarthFrame.CELL_STEPS)
	return f.lat_lon((a[0] + b[0]) * 0.5, (a[1] + b[1]) * 0.5)
