class_name EarthFrame
extends RefCounted
## The flat frame the Earth world is drawn in (docs/TILES3D_LOADER.md, The
## Earth): metres east (x) and south (z) of an origin on the world's lattice,
## the halving grid's (WorldCRS84Quad, docs/TILES3D_FORMAT.md, The grid), every
## cell the same rectangle, its size from the frame's latitude on the WGS84
## ellipsoid (metres_per_degree: x = N·cos(frame latitude)·Δlongitude,
## north = M·Δlatitude, N and M the radii of curvature there; the pipeline's
## pipeline/lib/projection.mjs metresPerDegree, both held to one table:
## tests/fixtures/projection-cases.json). The origin moves with the player:
## a re-base makes a new frame (EarthLoader), which is also how the scale
## follows the latitude.
##
## The lattice is the tiles' own: the base step is 180°/2^31 (the step of
## tile levels 0 to 2), LON_STEPS = 2^32 of them round the circle, latitude
## steps counted from 90° S. A cell is a grid tile of level 16 (tile level 2),
## CELL_STEPS = 2^15 base steps a side; tile levels 0 to 4 are grid levels 18
## to 14, SIDE_CELLS cells a side.
##
## Whole numbers, and their bounds (refused beyond, never wrapped or clamped):
## - an origin is (x0, y0), x0 in [0, LON_STEPS) east from 180° W, y0 in
##   [ROW_MIN, ROW_MAX) · CELL_STEPS north from 90° S: the built band, the
##   whole cell rows from about 84° S to 84° N. GDScript ints are 64-bit.
## - cells: col in [0, COLS), row in [ROW_MIN, ROW_MAX); a tile of level L
##   at (i, j) is the grid's (18 − L, i, j).
## - differences across the 180° line the shortest way round (posmod), at
##   most half the circle.
## Floats: rectangles and conversions are float64 (GDScript float), for the
## loader's bookkeeping only; tile positions are placed by whole numbers
## (WorldSource.placement).

## The grid level of tile level 0 (the sixteenth); tile level L is grid level
## FINEST_GRID_LEVEL − L.
const FINEST_GRID_LEVEL := 18
## The grid level of a cell (tile level 2).
const CELL_GRID_LEVEL := 16
const CELL_STEPS := 1 << 15
## Cells round the circle and from pole to pole (grid level 16: 2^17 x 2^16).
const COLS := 1 << 17
const ROWS := 1 << 16
## The built band: whole cell rows, the first whose south side is north of
## 84° S, up to (not including) the first whose north side passes 84° N.
const ROW_MIN := 2185
const ROW_MAX := 63351
## Level-4 tiles round the circle (grid level 14).
const BLOCK_COLS := COLS / 4
const LON_STEPS := COLS * CELL_STEPS
## WGS84: the semi-major axis (m) and the flattening.
const A := 6378137.0
const F := 1.0 / 298.257223563
## Degrees a cell side, both ways (180° / 2^16).
const CELL_DEG := 180.0 / ROWS
## Cells a tile side at levels 0 to 4 (a sixteenth is a quarter cell a side).
const SIDE_CELLS := [0.25, 0.5, 1.0, 2.0, 4.0]

## The origin on the lattice.
var x0 := 0
var y0 := 0
## The origin's longitude and latitude (degrees), from x0, y0.
var lon := 0.0
var lat := 0.0
## Metres a cell side, east-west at the frame's latitude, and north-south.
var k_x := 0.0
var k_z := 0.0
## Why this frame could not be made ("" when it is one).
var error := ""


## The frame with its origin at (lat, lon) degrees, snapped to the nearest
## lattice point inside the band; `error` set (and nothing else) outside the
## built band or for a value that is not a finite number. A latitude within
## half a step below the band's north line gets the band's last lattice point
## (its nearest is the line itself, the first row not built).
static func at(lat_deg: float, lon_deg: float) -> EarthFrame:
	var f := EarthFrame.new()
	f.error = position_problem(lat_deg, lon_deg)
	if f.error != "":
		return f
	var x := posmod(roundi((lon_deg + 180.0) / CELL_DEG * CELL_STEPS), LON_STEPS)
	var y := mini(roundi((lat_deg + 90.0) / CELL_DEG * CELL_STEPS), ROW_MAX * CELL_STEPS - 1)
	f._set_origin(x, y)
	return f


## Base steps a level-0 tile side (the grid's finest tile, a sixteenth).
const TILE0_STEPS := CELL_STEPS / 4


## The scene's frame near (lat, lon) degrees: its origin the level-0 tile
## corner nearest there inside the band (EarthLoader: every tile's corner is
## then a whole multiple of TILE0_STEPS from it, exact in float32 to 2^37
## steps, so tiles of one level meet on the same bits: tile.gdshaderinc); at
## most half a sixteenth (about 38 m north-south) from the point. `error`
## as at().
static func scene_at(lat_deg: float, lon_deg: float) -> EarthFrame:
	var f := at(lat_deg, lon_deg)
	if f.error != "":
		return f
	var x := posmod(roundi(float(f.x0) / TILE0_STEPS) * TILE0_STEPS, LON_STEPS)
	var y := clampi(roundi(float(f.y0) / TILE0_STEPS) * TILE0_STEPS, ROW_MIN * CELL_STEPS, ROW_MAX * CELL_STEPS - TILE0_STEPS)
	f._set_origin(x, y)
	return f


## The frame at a lattice point (refused outside the band).
static func at_lattice(x: int, y: int) -> EarthFrame:
	var f := EarthFrame.new()
	if x < 0 or x >= LON_STEPS or y < ROW_MIN * CELL_STEPS or y >= ROW_MAX * CELL_STEPS:
		f.error = "lattice point (%d, %d) outside [0, %d) x [%d, %d) (the built band, about 84° S to 84° N)" % [x, y, LON_STEPS, ROW_MIN * CELL_STEPS, ROW_MAX * CELL_STEPS]
		return f
	f._set_origin(x, y)
	return f


func _set_origin(x: int, y: int) -> void:
	x0 = x
	y0 = y
	lon = float(x) / CELL_STEPS * CELL_DEG - 180.0
	lat = float(y) / CELL_STEPS * CELL_DEG - 90.0
	var m := metres_per_degree(lat)
	k_x = m[0] * CELL_DEG
	k_z = m[1] * CELL_DEG


## Metres a degree at latitude `lat_deg` on WGS84, [east, north]: east
## N·cos(lat)·π/180, north M·π/180 (the pipeline's metresPerDegree).
static func metres_per_degree(lat_deg: float) -> PackedFloat64Array:
	var e2 := F * (2.0 - F)
	var s := sin(deg_to_rad(lat_deg))
	var w := 1.0 - e2 * s * s
	var d := PI / 180.0
	return PackedFloat64Array([A / sqrt(w) * cos(deg_to_rad(lat_deg)) * d, A * (1.0 - e2) / (w * sqrt(w)) * d])


## The latitude (degrees) of the south side of cell row `row`.
static func row_lat(row: int) -> float:
	return row * CELL_DEG - 90.0


## Why (lat, lon) is not a place in the built world, or "": finite, longitude
## in [-180, 180], latitude in the band [row_lat(ROW_MIN), row_lat(ROW_MAX)).
static func position_problem(lat_deg: float, lon_deg: float) -> String:
	if not is_finite(lat_deg) or not is_finite(lon_deg):
		return "(%s, %s) is not a latitude and longitude" % [lat_deg, lon_deg]
	if lon_deg < -180.0 or lon_deg > 180.0:
		return "longitude %s is outside -180 to 180" % lon_deg
	if lat_deg < row_lat(ROW_MIN) or lat_deg >= row_lat(ROW_MAX):
		return "latitude %.6f is outside the built band, %.4f° to %.4f° (about 84° S to 84° N): the world is not built there" % [lat_deg, row_lat(ROW_MIN), row_lat(ROW_MAX)]
	return ""


## The shortest difference a - b on the circle of `n`.
static func wrap_diff(d: int, n: int) -> int:
	return posmod(d + n / 2, n) - n / 2


## Frame [x, z] of a lattice point (float64: Vector2 is float32).
func frame_of_lattice(x: int, y: int) -> PackedFloat64Array:
	return PackedFloat64Array([float(wrap_diff(x - x0, LON_STEPS)) / CELL_STEPS * k_x, -float(y - y0) / CELL_STEPS * k_z])


## Frame (x, z) of (lat, lon) degrees (float32 metres: millimetres within the
## view; latitudes and longitudes themselves never go through a Vector2).
func to_frame(lat_deg: float, lon_deg: float) -> Vector2:
	var dx := fposmod((lon_deg + 180.0) / CELL_DEG - float(x0) / CELL_STEPS + COLS / 2.0, float(COLS)) - COLS / 2.0
	var dy := (lat_deg + 90.0) / CELL_DEG - float(y0) / CELL_STEPS
	return Vector2(dx * k_x, -dy * k_z)


## [lat, lon] degrees (float64) of frame (x, z), the longitude in [-180, 180).
func lat_lon(x: float, z: float) -> PackedFloat64Array:
	var la := lat - z / k_z * CELL_DEG
	var lo := fposmod(lon + x / k_x * CELL_DEG + 180.0, 360.0) - 180.0
	return PackedFloat64Array([la, lo])


## The cell (col, row) holding (lat, lon) degrees, the row possibly outside
## the band. A point on a cell line belongs to the cell east and north of it,
## as rect_of's rectangles have their west and south sides on it.
static func cell_at(lat_deg: float, lon_deg: float) -> Vector2i:
	return Vector2i(posmod(floori((lon_deg + 180.0) / CELL_DEG), COLS), floori((lat_deg + 90.0) / CELL_DEG))


## The cell (col, row) under frame (x, z).
func cell_of(x: float, z: float) -> Vector2i:
	var ll := lat_lon(x, z)
	return cell_at(ll[0], ll[1])


## A tile's id: its grid address "L/x/y" (docs/TILES3D_FORMAT.md, The grid).
static func tile_id(level: int, i: int, j: int) -> String:
	return "%d/%d/%d" % [FINEST_GRID_LEVEL - level, i, j]


## A cell's id (its level-2 tile's).
static func cell_id(col: int, row: int) -> String:
	return tile_id(2, col, row)


## The cell (col, row) of a cell id; Vector2i(-1, -1) for a text that is none.
static func cell_of_id(id: String) -> Vector2i:
	var p := id.split("/")
	if p.size() != 3 or p[0] != str(CELL_GRID_LEVEL) or not p[1].is_valid_int() or not p[2].is_valid_int():
		return Vector2i(-1, -1)
	var cell := Vector2i(int(p[1]), int(p[2]))
	if cell.x < 0 or cell.x >= COLS or cell.y < 0 or cell.y >= ROWS or cell_id(cell.x, cell.y) != id:
		return Vector2i(-1, -1)
	return cell


## The rectangle [min x, min z, max x, max z] (frame metres) of the tile of
## `level` at (i, j).
func rect_of(level: int, i: int, j: int) -> Array:
	var side := int(SIDE_CELLS[level] * CELL_STEPS)
	var a := frame_of_lattice(i * side, j * side)
	var w: float = SIDE_CELLS[level] * k_x
	var h: float = SIDE_CELLS[level] * k_z
	return [a[0], a[1] - h, a[0] + w, a[1]]


## How far the frame's east-west scale is from the true one at `lat_deg`:
## |metres a degree east there / the frame's - 1| (east-west lengths drawn
## too long or too short by that fraction; north-south ones drift far less).
func scale_error(lat_deg: float) -> float:
	return absf(metres_per_degree(lat_deg)[0] / metres_per_degree(lat)[0] - 1.0)

## The geographic centre of a canonical T2 address.
static func cell_middle(id: String) -> PackedFloat64Array:
	var c := cell_of_id(id)
	if c.x < 0:
		return PackedFloat64Array([NAN, NAN])
	return PackedFloat64Array([(c.y + 0.5) * CELL_DEG - 90.0, (c.x + 0.5) * CELL_DEG - 180.0])
