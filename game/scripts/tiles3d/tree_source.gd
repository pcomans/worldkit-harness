class_name TreeSource
extends WorldSource
## The one world tree (docs/TILES3D_FORMAT.md, version 8): a tileset.json with
## two implicit roots (the halving grid's two level-0 tiles, west and east)
## and their subtree files, every built tile at its own grid address. A cell
## no tile covers is not built: nothing is drawn there but the unknown
## ground (EarthLoader).
##
## Only the manifest is read up front. Follow child availability from the
## hemisphere root through level 7 to the level-14 page for a T4 block.
## That page contains every game level of the block (grid levels 14–18).
##
## Refused, naming what (no other reading is tried): another format_version,
## a root other than the contract's two, a subtree file the reader refuses
## (Tiles3DSubtree), content above grid level 14, open water without a level or a
## complete footprint, a
## tile below level 18, a content tile whose tile is not available, a built
## cell without all its 4 quarters and 16 sixteenths, a world with no start.
##
## Placement (WorldSource.steps): a tile's 16-bit positions are decoded by
## Tiles3DBuild over its rectangle (docs/TILES3D_FORMAT.md, Positions) into
## base steps east of its west side and south of its north side (x and z;
## `side` base steps a tile side), heights in metres; per axis the frame
## takes those plus k base steps, k the tile's west (north) side in base
## steps from the frame's origin, times the frame's metres a base step
## (unit 1 at every level: the positions are base steps).

const FORMAT_VERSION := 8
const SUBTREE_LEVELS := 7
const AVAILABLE_LEVELS := 19
## Root geometricError at grid level 0 (halving per level).
const ROOT_ERROR := 26214.4


## The roots: [{name, x_offset (grid x = implicit x + x_offset · 2^L),
## content (template), subtrees (template)}].
var roots: Array = []
var dir := ""
## Page addresses use global grid (level, x, y). Only the URI is root-relative.
const RESOLVED := Vector3i(-1, -1, -1)
var pages: Dictionary[Vector3i, Tiles3DSubtree] = {}
var subtrees_read := 0
## The world metadata's starts: [{name, lat, lon, height, heading}].
var starts: Array = []
var world: Dictionary = {}


func read(data: Dictionary, base_dir: String) -> String:
	kind = "real"
	dir = base_dir
	var asset: Variant = data.get("asset")
	if not asset is Dictionary or not Tiles3DGlb._eq(asset.get("version"), "1.1"):
		return "asset.version is not 1.1 (a 3D Tiles 1.1 tileset)"
	var meta: Variant = data.get("metadata")
	var w: Variant = meta.get("properties") if meta is Dictionary and Tiles3DGlb._eq(meta.get("class"), "world") else null
	if not w is Dictionary:
		return "no world metadata (metadata of class world)"
	if not Tiles3DGlb._eq(w.get("format_version"), float(FORMAT_VERSION)):
		return "format_version %s: this game reads version %d only (docs/TILES3D_FORMAT.md)" % [w.get("format_version"), FORMAT_VERSION]
	world = w
	# The water: water_level_m left out is a world with no water; stated, a
	# number (docs/TILES3D_FORMAT.md, the world metadata).
	has_water = w.has("water_level_m")
	if has_water and not TilesLoader._numbers([w.water_level_m], 1):
		return "water_level_m %s is not a number (leave it out for a world with no water)" % [w.water_level_m]
	water_level = float(w.water_level_m) if has_water else 0.0
	if not TilesLoader._numbers([w.get("draw_hysteresis_m")], 1):
		return "draw_hysteresis_m is not a number"
	draw_hysteresis_m = float(w.draw_hysteresis_m)
	for key in ["level_vertical_tolerance_m", "level_skirt_m"]:
		if not TilesLoader._numbers(w.get(key), 5):
			return "%s is not five numbers (levels 0 to 4)" % key
	var names: Variant = w.get("starts_name")
	var n := (names as Array).size() if names is Array else 0
	if n == 0:
		return "no starts (starts_name and its fields): the world has nowhere to start"
	for key in ["starts_lat", "starts_lon", "starts_height_m", "starts_heading_deg"]:
		if not TilesLoader._numbers(w.get(key), n):
			return "%s is not %d numbers, one per start" % [key, n]
	for k in n:
		if not names[k] is String:
			return "start %d's name is not text" % k
		var problem := EarthFrame.position_problem(float(w.starts_lat[k]), float(w.starts_lon[k]))
		if problem != "":
			return "start %s: %s" % [names[k], problem]
		starts.append({"name": names[k], "lat": float(w.starts_lat[k]), "lon": float(w.starts_lon[k]), "height": float(w.starts_height_m[k]), "heading": float(w.starts_heading_deg[k])})
	for level in 5:
		level_error[level] = ROOT_ERROR / float(1 << (EarthFrame.FINEST_GRID_LEVEL - level))
	var root: Variant = data.get("root")
	var kids: Variant = root.get("children") if root is Dictionary else null
	if not kids is Array or kids.size() != 2 or root.has("content") or root.has("implicitTiling"):
		return "the root is not the contract's: no content, two children (the grid's west and east level-0 tiles)"
	for k in 2:
		var problem := _read_root(kids[k], k)
		if problem != "":
			return "root %s: %s" % ["west" if k == 0 else "east", problem]
	return ""


func _read_root(r: Variant, x_offset: int) -> String:
	if not r is Dictionary:
		return "not an object"
	var it: Variant = r.get("implicitTiling")
	var content: Variant = r.get("content")
	if not it is Dictionary or not Tiles3DGlb._eq(it.get("subdivisionScheme"), "QUADTREE") or not Tiles3DGlb._eq(it.get("subtreeLevels"), float(SUBTREE_LEVELS)) \
			or not Tiles3DGlb._eq(it.get("availableLevels"), float(AVAILABLE_LEVELS)) or not it.get("subtrees") is Dictionary:
		return "implicitTiling is not QUADTREE, subtreeLevels %d, availableLevels %d, with subtrees" % [SUBTREE_LEVELS, AVAILABLE_LEVELS]
	if not content is Dictionary or not content.get("uri") is String or not it.subtrees.get("uri") is String:
		return "no content or subtrees uri template"
	for uri: String in [content.uri, it.subtrees.uri]:
		if not TilesLoader._relative_uri(uri) or not ("{level}" in uri and "{x}" in uri and "{y}" in uri):
			return "uri template %s: not relative to tileset.json with {level}, {x} and {y}" % uri
	if not Tiles3DGlb._eq(r.get("geometricError"), ROOT_ERROR) or not Tiles3DGlb._eq(r.get("refine"), "REPLACE"):
		return "geometricError %s, refine %s: not %s, REPLACE" % [r.get("geometricError"), r.get("refine"), ROOT_ERROR]
	var root := {"name": "west" if x_offset == 0 else "east", "x_offset": x_offset, "content": content.uri, "subtrees": it.subtrees.uri}
	roots.append(root)
	return ""


static func _fill(template: String, level: int, x: int, y: int) -> String:
	return template.replace("{level}", str(level)).replace("{x}", str(x)).replace("{y}", str(y))


func page_path(key: Vector3i) -> String:
	var half := 1 << key.x
	return dir.path_join(_fill(roots[key.y / half].subtrees, key.x, key.y % half, key.z))


## First missing page on a block's path. An unset child bit is a definitive
## negative answer, so it never results in a file request.
func missing_page(i: int, j: int, keep := {}) -> Vector3i:
	var key := Vector3i(0, i >> 14, j >> 14)
	for shift: int in [7, 0]:
		keep[key] = true
		var parent: Tiles3DSubtree = pages.get(key)
		if parent == null:
			return key
		var x := i >> shift
		var y := j >> shift
		if not parent.child_subtree(x & 127, y & 127):
			return RESOLVED
		key = Vector3i(key.x + SUBTREE_LEVELS, x, y)
	keep[key] = true
	return RESOLVED if pages.has(key) else key


## Publish only a fully checked page. All game-level parents and all
## descendants of a built cell are in this same file.
func install(key: Vector3i, data: PackedByteArray) -> String:
	var path := page_path(key)
	var s := Tiles3DSubtree.parse(data, SUBTREE_LEVELS)
	if s.error != "":
		return "%s: %s" % [path, s.error]
	var orphans := s.content_without_tile()
	if not orphans.is_empty():
		return "%s: %d tiles have content but are not available (bit %d first)" % [path, orphans.size(), orphans[0]]
	for entry: Array in s.available():
		var d: int = entry[0]
		var gl := key.x + d
		var x: int = entry[1]
		var y: int = entry[2]
		var gx := (key.y << d) + x
		var gy := (key.z << d) + y
		var name := "%d/%d/%d" % [gl, gx, gy]
		if gl >= AVAILABLE_LEVELS:
			return "%s: tile %s is below the finest level %d" % [path, name, AVAILABLE_LEVELS - 1]
		if gl < 14:
			if entry[3]:
				return "%s: tile %s has content above grid level 14 (the contract has none)" % [path, name]
			continue
		if not entry[3]:
			if not has_water or world.level_skirt_m[18 - gl] <= 0:
				return "%s: open water %s requires water_level_m and a positive skirt" % [path, name]
			# A coarse sheet must never bridge an unbuilt cell.
			if gl < 16:
				var width := 1 << (16 - gl)
				for j in width:
					for i in width:
						if not s.tile(2, x * width + i, y * width + j):
							return "%s: incomplete open water footprint at %s" % [path, name]
		if d > 0 and not s.tile(d - 1, x >> 1, y >> 1):
			return "%s: tile %s has no parent built" % [path, name]
		if gl == 16:
			for depth in [1, 2]:
				var n := 1 << int(depth)
				for dj in n:
					for di in n:
						if not s.tile(d + depth, x * n + di, y * n + dj):
							return "%s: cell %s is built without its tile %s: a cell is built whole" % [path, name, EarthFrame.tile_id(2 - depth, gx * n + di, gy * n + dj)]
	if key.x == 14 and not s.child_subtrees().is_empty():
		return "%s: a child subtree at level 21, below the finest level 18" % path
	pages[key] = s
	subtrees_read += 1
	return ""


func _has(level: int, i: int, j: int) -> bool:
	var depth := 4 - level
	var page: Tiles3DSubtree = pages.get(Vector3i(14, i >> depth, j >> depth))
	var mask := (1 << depth) - 1
	return page != null and page.tile(depth, i & mask, j & mask)


func tile(level: int, i: int, j: int) -> Dictionary:
	if not _has(level, i, j):
		return {}
	var gl := EarthFrame.FINEST_GRID_LEVEL - level
	var t := {"error": level_error[level], "addr": Vector3i(level, i, j), "tile": "%d/%d/%d" % [gl, i, j], "box": []}
	var depth := 4 - level
	var page := pages[Vector3i(14, i >> depth, j >> depth)]
	var mask := (1 << depth) - 1
	if page.content(depth, i & mask, j & mask):
		var root := 0 if i < (1 << gl) else 1
		t.file = dir.path_join(_fill(roots[root].content, gl, i - int(roots[root].x_offset) * (1 << gl), j))
	else:
		t.open_water = {"height": water_level, "skirt": world.level_skirt_m[level]}
	return t


func children(level: int, i: int, j: int) -> Array:
	var out := []
	if level == 0:
		return out
	for dj in 2:
		for di in 2:
			if _has(level - 1, 2 * i + di, 2 * j + dj):
				out.append([level - 1, 2 * i + di, 2 * j + dj])
	return out


func cell_kind(col: int, row: int) -> String:
	if row < EarthFrame.ROW_MIN or row >= EarthFrame.ROW_MAX:
		return "none"
	if _has(2, col, row):
		return "full"
	return "none" if missing_page(col >> 2, row >> 2) == RESOLVED else "pending"


## The tile's whole numbers in `frame` (WorldSource.steps): per axis k, the
## tile's west side (north side) in base steps from the frame's origin, and m
## the frame's metres a base step; unit 1 (positions decode to base steps);
## side the tile's side in base steps.
func steps(t: Dictionary, frame: EarthFrame) -> Dictionary:
	var a: Vector3i = t.addr
	var side := int(EarthFrame.SIDE_CELLS[a.x] * EarthFrame.CELL_STEPS)
	var kx := EarthFrame.wrap_diff(a.y * side - frame.x0, EarthFrame.LON_STEPS)
	var kz := frame.y0 - (a.z + 1) * side
	var m := Vector3(frame.k_x / EarthFrame.CELL_STEPS, 1.0, frame.k_z / EarthFrame.CELL_STEPS)
	return {"sign": Vector3.ONE, "unit": 1.0, "side": float(side), "kx": kx, "kz": kz, "m": m, "what": "tile %s" % EarthFrame.tile_id(a.x, a.y, a.z)}


func notes(_frame: EarthFrame) -> PackedStringArray:
	return PackedStringArray(["EARTH TREE: streaming availability by block"])


## The start nearest (lat, lon), facing its heading.
func start_near(lat: float, lon: float) -> Dictionary:
	var best: Dictionary = {}
	var best_d := INF
	for s: Dictionary in starts:
		var m := EarthFrame.metres_per_degree(lat)
		var d := Vector2((float(s.lat) - lat) * m[1], (fposmod(float(s.lon) - lon + 180.0, 360.0) - 180.0) * m[0]).length()
		if d < best_d:
			best_d = d
			best = s
	var h := deg_to_rad(float(best.heading))
	return {"lat": best.lat, "lon": best.lon, "height": float(best.height) + 1.0, "forward": Vector2(sin(h), -cos(h)), "name": "start %s" % best.name}


func presets() -> Array:
	var out := []
	for s: Dictionary in starts:
		out.append({"name": "start %s" % s.name, "lat": s.lat, "lon": s.lon, "heading": s.heading})
	return out
