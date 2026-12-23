class_name WorldSource
extends RefCounted
## The one question the Earth loader asks (EarthLoader; docs/TILES3D_LOADER.md,
## The Earth): what is at this tile address, and how is it placed? An address
## is (level, i, j) on the halving grid (EarthFrame): level L is grid level
## 18 − L, level 2 a cell, 1 a quarter, 0 a sixteenth (i east, j north).
##
## TreeSource (the one world tree, tileset.json and its subtrees,
## docs/TILES3D_FORMAT.md version 8) implements it. EarthLoader requests
## availability pages before asking for a block and its children.
##
## A tile's content holds no position of the world: its address says where
## it goes. steps(tile, frame) gives its sign and side (how it decodes, in
## its own frame: base steps from its north-west corner) and its corner's
## whole steps from the frame's origin; EarthLoader places it by its address
## (steps_to, tile.gdshaderinc). Heights are not touched.

## What the source is ("real": TreeSource).
var kind := ""
## Why the source cannot be used ("" when it can).
var error := ""
## Per level 0 to 4, the tiles' geometricError (the selection rule's).
var level_error: Array[float] = [0.03, 0.15, 0.4, 0.8, 1.6]
## The draw distance's hysteresis (m).
var draw_hysteresis_m := 440.0
## Whether the world has water (its water_level_m stated; docs/TILES3D_FORMAT.md:
## left out, no water).
var has_water := true
## The water's height (m), with has_water.
var water_level := 0.0


## Why `path` (as a world file gives it) cannot be read `on_web`, or "": on
## the web the page reads its own origin only, so a path with a scheme or
## from the root (another host, or anything but the world file's own
## neighbours) is refused, naming it. Natively any path is a file.
## Why `path`, given relative to `base` (a folder relative to the page: ""
## for the page's own), cannot be read `on_web`, or "": the one rule for the
## paths a page names (`?world-file=`):
## off the page's origin
## (web_path_problem), or, resolved, out of the page's folder (`..` past it).
static func page_path_problem(base: String, path: String, on_web: bool) -> String:
	var off := web_path_problem(path, on_web)
	if off != "" or not on_web:
		return off
	if base.path_join(path).simplify_path().begins_with(".."):
		return "%s: leaves the page's folder (the page reads only its own folder)" % path
	return ""


static func web_path_problem(path: String, on_web: bool) -> String:
	if on_web and (path.contains("://") or path.begins_with("/")):
		return "%s: on the web a path must be relative to the world file (the page reads only its own origin)" % path
	return ""


## Reads the source's description (`data`, its JSON; `dir` the directory it
## was read from); "" when it can be used, else why not.
func read(_data: Dictionary, _dir: String) -> String:
	return "WorldSource.read: not implemented"


## The tile at (level, i, j): {} when there is none (not built), else
## {file (a GLB path) or open_water (height and skirt), box (its boundingVolume.box, in
## the tile's own frame), error (geometricError)} and what `placement` needs.
func tile(_level: int, _i: int, _j: int) -> Dictionary:
	return {}


## The addresses [level, i, j] of the tiles under (level, i, j) that exist.
func children(_level: int, _i: int, _j: int) -> Array:
	return []


## "full", "none" (unbuilt), or "pending" until availability is resolved.
func cell_kind(_col: int, _row: int) -> String:
	return "none"


## Distance (m) from frame (x, z) to the world's edge, negative beyond it:
## the edge the game's out-of-data rule measures from (main.gd,
## OUT_OF_DATA_M; WorldLoader edge_distance). The world is the Earth, not its
## places: a cell no tile covers is part of it (drawn as unknown ground), so
## its edge is where the Earth frame cannot go, the built band's lines at
## 84° S and 84° N (EarthFrame.ROW_MIN, ROW_MAX; EarthFrame.at refuses beyond).
func edge_distance(frame: EarthFrame, x: float, z: float) -> float:
	# North is -z: the band's north line is the smaller z.
	var z_north := frame.frame_of_lattice(0, EarthFrame.ROW_MAX * EarthFrame.CELL_STEPS)[1]
	var z_south := frame.frame_of_lattice(0, EarthFrame.ROW_MIN * EarthFrame.CELL_STEPS)[1]
	return rect_edge_distance(-INF, z_north, INF, z_south, x, z)


## The signed distance from (x, z) to the edge of the rectangle [x0, x1] x
## [z0, z1] (frame metres; a side may be ±INF): positive inside (to the
## nearest side), negative outside (to the rectangle).
static func rect_edge_distance(x0: float, z0: float, x1: float, z1: float, x: float, z: float) -> float:
	if x >= x0 and x <= x1 and z >= z0 and z <= z1:
		return minf(minf(x - x0, x1 - x), minf(z - z0, z1 - z))
	var dx := maxf(maxf(x0 - x, x - x1), 0.0)
	var dz := maxf(maxf(z0 - z, z - z1), 0.0)
	return -Vector2(dx, dz).length()


## The whole numbers of `t`'s placement in `frame`, unbounded: {sign:
## Vector3, unit: float, kx, kz (64-bit ints), m: Vector3, what (the tile or
## place, for a refusal)}; or {error}. EarthLoader takes a tile's sign and
## side from it (its own frame) and works its corner's steps from its
## address (EarthLoader.steps_to).
func steps(_t: Dictionary, _frame: EarthFrame) -> Dictionary:
	return {"error": "WorldSource.steps: not implemented"}


## Lines the loader logs at start: the source's stated limits in `frame`.
func notes(_frame: EarthFrame) -> PackedStringArray:
	return PackedStringArray()


## Where to start near (lat, lon): {lat, lon, height (m, where the car goes
## before the ground is in), forward (Vector2 east, south), name}.
func start_near(_lat: float, _lon: float) -> Dictionary:
	return {}


## The preset starts: [{name, lat, lon, heading (degrees from north, or NAN
## for the start's own)}].
func presets() -> Array:
	return []


## A position x (tile content, metres) placed as `p` (placement) puts it, in
## float64 (for starts and tests; tiles go through Tiles3DBuild).
static func place_point(p: Dictionary, x: Vector3) -> Vector3:
	var s: Vector3 = p.sign
	var k: Vector3 = p.k
	var m: Vector3 = p.m
	var u: float = p.unit
	return Vector3((s.x * x.x / u + k.x) * m.x, x.y, (s.z * x.z / u + k.z) * m.z)


## A direction placed as `p` puts a position (the content's east-west and
## north-south scales and mirrors), normalized.
static func place_direction(p: Dictionary, d: Vector3) -> Vector3:
	var s: Vector3 = p.sign
	var m: Vector3 = p.m
	var u: float = p.unit
	return Vector3(s.x * d.x * m.x / u, d.y, s.z * d.z * m.z / u).normalized()
