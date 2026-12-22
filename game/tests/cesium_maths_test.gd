extends SceneTree
## Cesium's rectangle, longitude-range and tiling-scheme tests (the "maths"
## group), translated to the game's side of the same jobs: the frame
## (EarthFrame: to_frame and lat_lon wrap round the 180° line, cell_at and
## rect_of are the tiles' rectangles and "contains", wrap_diff the shortest
## difference), a place's box and its centre (Fixture.built_cells_box: the
## union of a place's cells round the 180° line; Fixture.view_centre
## round it: its centre)
## and the signed distance to a rectangle (WorldSource.rect_edge_distance).
## Rectangles across 180° are made-up places of the same kind as Cesium's,
## scaled to a place's size (Cesium's 10° as 0.01°, its radians as cells):
## our frame is local, within the lattice's reach. Made-up places only
## (tests/support/tree_fixture.gd writes the worlds, their tile files
## empty: the source reads none). The node side is tests/cesium-maths-*.test.mjs.
##
##   Godot --headless --path game --script res://tests/cesium_maths_test.gd -- --scratch=<an empty directory to write in>
##
## Each section is one translated test, named as in docs/CESIUM_TESTS.md.
##
## Translated from CesiumJS 1.148 (https://github.com/CesiumGS/cesium,
## Copyright 2011-2026 CesiumJS Contributors) and cesium-native v0.67.0
## (https://github.com/CesiumGS/cesium-native, Copyright Cesium GS, Inc. and
## Contributors), Apache License 2.0
## (http://www.apache.org/licenses/LICENSE-2.0): packages/core/Specs/
## RectangleSpec.js, MathSpec.js; packages/engine/Specs/Core/
## GeographicTilingSchemeSpec.js; CesiumGeometry/test/TestRectangle.cpp;
## CesiumGeospatial/test/TestBoundingRegionBuilder.cpp; CesiumUtility/test/
## TestMath.cpp. Sources, copyright and changes in tests/cesium/support.mjs.
## Changes: our frame, cells and place boxes in place of Cesium's Rectangle,
## tiling scheme and bounding-region builder; made-up cells in place of
## degrees; RectangleSpec.js:783, :791, :799 (unions across the IDL)
## scaled, as offsets from the 180° line; contains is
## WorldSource.rect_edge_distance (sides inside, as Cesium's), not cell_at's
## partition; maths.rect-centre's box is 24 x 6 cells, whose view bounds'
## centre is its centre both ways.

const TestRun := preload("res://tests/support/test_run.gd")
const Fixture := preload("res://tests/support/tree_fixture.gd")
const COLS := EarthFrame.COLS
const ROWS := EarthFrame.ROWS
## A made-up row in the northern latitudes (about 19.9° N).
const ROW := 40000
const SECTIONS := ["maths.rect-signed-distance", "maths.rect-corners", "maths.rect-width-across-180", "maths.rect-out-of-range-refused-godot", "maths.rect-intersection-across-180", "maths.rect-subsection-godot", "maths.rect-contains-godot", "maths.tiling-scheme-godot", "maths.lon-range-godot", "maths.rect-centre", "maths.rect-union-across-180"]

var failures := PackedStringArray()
var run: TestRun
var scratch := ""


func _initialize() -> void:
	run = TestRun.start("cesium_maths_test", SECTIONS, self, func() -> PackedStringArray: return failures, 900.0) as TestRun
	run.main(_body)


func _check(ok: bool, section: String, what: String) -> void:
	if not ok:
		failures.append("%s: %s" % [section, what])


func _body() -> void:
	for arg in OS.get_cmdline_user_args():
		if arg.begins_with("--scratch="):
			scratch = arg.trim_prefix("--scratch=")
	_signed_distance()
	_corners()
	_width_across_180()
	_out_of_range()
	_intersection_across_180()
	_subsection()
	_contains()
	_tiling_scheme()
	_lon_range()
	if scratch == "" or not DirAccess.dir_exists_absolute(scratch):
		failures.append("--scratch=<an existing directory> is required (the made-up worlds are written there): %s" % scratch)
		return
	await _centre()
	await _union_across_180()
	var by_section := {}
	for f: String in failures:
		by_section[f.get_slice(":", 0)] = int(by_section.get(f.get_slice(":", 0), 0)) + 1
	print("cesium_maths_test failures by section: %s" % JSON.stringify(by_section))


## TestRectangle.cpp:12 (computeSignedDistance: rectangles (10, 20, 30, 40)
## and (-30, -40, -10, -20); the centre -10, 15 out on any side 15, past a
## corner sqrt(50)): WorldSource.rect_edge_distance, the distance the
## game's out-of-data rule measures, is the same with the sign the other
## way (ours: positive inside, negative outside).
func _signed_distance() -> void:
	const S := "maths.rect-signed-distance"
	var pos := [10.0, 20.0, 30.0, 40.0]
	var neg := [-30.0, -40.0, -10.0, -20.0]
	var d50 := sqrt(50.0)
	for c: Array in [[pos, Vector2(20, 30), -10.0], [neg, Vector2(-20, -30), -10.0], [pos, Vector2(-5, 30), 15.0], [neg, Vector2(5, -30), 15.0], [pos, Vector2(45, 30), 15.0], [neg, Vector2(-45, -30), 15.0], [pos, Vector2(20, 5), 15.0], [neg, Vector2(-20, -5), 15.0], [pos, Vector2(20, 55), 15.0], [neg, Vector2(-20, -55), 15.0], [pos, Vector2(5, 15), d50], [neg, Vector2(-5, -15), d50], [pos, Vector2(5, 45), d50], [neg, Vector2(-5, -45), d50], [pos, Vector2(35, 15), d50], [neg, Vector2(-35, -15), d50], [pos, Vector2(35, 45), d50], [neg, Vector2(-35, -45), d50]]:
		var r: Array = c[0]
		var p: Vector2 = c[1]
		var got := WorldSource.rect_edge_distance(r[0], r[1], r[2], r[3], p.x, p.y)
		# 1e-6 m, not Cesium's 1e-13: ours measures past a corner in float32
		# (Vector2.length, 1.8e-9 m off at 7 m, measured), and the rule it
		# serves works in metres.
		_check(absf(got - -float(c[2])) <= 1e-6, S, "rectangle %s, point %s: %s, not %s" % [r, p, got, -float(c[2])])
	run.done(S)


## RectangleSpec.js:484, :506, :528, :550 (southwest, northwest, northeast,
## southeast): a tile's rectangle in the frame (rect_of: [min x, min z,
## max x, max z], z south) has its corners where the frame puts the
## tile's corners (to_frame): north-west (min x, min z), south-west (min x,
## max z), north-east (max x, min z), south-east (max x, max z); for cells
## either side of the 180° line, of the prime meridian and of the equator,
## and a level-4 block (millimetres: to_frame is float32).
func _corners() -> void:
	const S := "maths.rect-corners"
	# [level, tile, the frame's longitude]: frames across the 180° line from their tile, beside the prime meridian, on the equator.
	for c: Array in [[2, Vector2i(0, ROW), 179.999], [2, Vector2i(COLS - 1, ROW), -179.999], [2, Vector2i(COLS / 2 - 1, ROW), 0.001], [2, Vector2i(COLS / 2, ROW), -0.001], [2, Vector2i(50000, ROWS / 2 - 1), -42.67], [2, Vector2i(50000, ROWS / 2), -42.67], [4, Vector2i(0, ROW / 4), 179.99], [0, Vector2i(4 * COLS - 1, 4 * ROW + 3), -179.999]]:
		var level: int = c[0]
		var t: Vector2i = c[1]
		var side: float = EarthFrame.SIDE_CELLS[level] * EarthFrame.CELL_DEG
		var west := t.x * side - 180.0
		var south := t.y * side - 90.0
		var f := EarthFrame.at(south + side / 2.0, float(c[2]))
		var r := f.rect_of(level, t.x, t.y)
		for k: Array in [["north-west", south + side, west, r[0], r[1]], ["south-west", south, west, r[0], r[3]], ["north-east", south + side, west + side, r[2], r[1]], ["south-east", south, west + side, r[2], r[3]]]:
			var p := f.to_frame(float(k[1]), float(k[2]))
			_check(absf(p.x - float(k[3])) < 1e-3 and absf(p.y - float(k[4])) < 1e-3, S, "level %d tile %s, %s corner: to_frame %s, rect_of (%s, %s)" % [level, t, k[0], p, k[3], k[4]])
	run.done(S)


## RectangleSpec.js:34 (width of (2, -1, -2, 1) across the IDL is
## e - w + 2π) and :45 (height n - s): a place across 180°, 179.75° E to
## 179.75° W, 0° to 0.5° (made up), is 0.5° wide in the frame (from its
## west side, east), EarthFrame.metres_per_degree(frame latitude) east times
## Δλ metres, and 0.5° high.
func _width_across_180() -> void:
	const S := "maths.rect-width-across-180"
	for lat in [0.0, 38.0, -61.5]:
		var f := EarthFrame.at(lat, 179.75)
		var w := f.to_frame(lat, -179.75).x - f.to_frame(lat, 179.75).x
		var want := EarthFrame.metres_per_degree(f.lat)[0] * 0.5
		_check(absf(w - want) < 0.01, S, "lat %s: 179.75° E to 179.75° W is %.3f m wide, not %.3f (0.5° east across 180°)" % [lat, w, want])
		var h := f.to_frame(lat, 179.75).y - f.to_frame(lat + 0.5, 179.75).y
		_check(absf(h - EarthFrame.metres_per_degree(f.lat)[1] * 0.5) < 0.01, S, "lat %s: 0.5° high is %.3f m" % [lat, h])
	run.done(S)


## RectangleSpec.js:452, :460, :468, :476 (a side of 2π refused): a frame
## at a longitude of 360° or -360° (2π), or a latitude of 360°, is refused
## by name (EarthFrame.at, position_problem), never wrapped.
func _out_of_range() -> void:
	const S := "maths.rect-out-of-range-refused-godot"
	for c: Array in [[10.0, 360.0, "longitude"], [10.0, -360.0, "longitude"], [360.0, 10.0, "latitude"], [-360.0, 10.0, "latitude"]]:
		var f := EarthFrame.at(c[0], c[1])
		_check(f.error.contains(c[2]), S, "(%s, %s): frame error %s, not a refused %s" % [c[0], c[1], JSON.stringify(f.error), c[2]])
		_check(EarthFrame.position_problem(c[0], c[1]).contains(c[2]), S, "(%s, %s): position_problem %s" % [c[0], c[1], JSON.stringify(EarthFrame.position_problem(c[0], c[1]))])
	run.done(S)


## A [w, s, e, n] degree rectangle in frame f: [min x, min z, max x, max z].
static func _frame_rect(f: EarthFrame, r: Array) -> Array:
	var sw := f.to_frame(float(r[1]), float(r[0]))
	var ne := f.to_frame(float(r[3]), float(r[2]))
	return [sw.x, ne.y, ne.x, sw.y]


## RectangleSpec.js:644, :652, :660 (intersections across the IDL), :668
## (a tile flush on -180°, its -π kept), :727, :739 (touching at the IDL
## rectangle's sides: none): Cesium's rectangles scaled to a place (10° as
## 0.1°) round 180°, in the frame at 179.95° E: the intersection of their
## frame rectangles, back through lat_lon, is Cesium's (1e-7°, longitudes
## in [-180, 180)); rectangles touching at a side have none.
func _intersection_across_180() -> void:
	const S := "maths.rect-intersection-across-180"
	var f := EarthFrame.at(0.0, 179.95)
	var a := [179.9, -0.1, -179.9, 0.1]
	var ra := _frame_rect(f, a)
	_check(float(ra[2]) > float(ra[0]), S, "the rectangle 179.9° E to 179.9° W runs east in the frame: %s" % [ra])
	for c: Array in [[[-179.95, 0.05, -179.8, 0.15], [-179.95, 0.05, -179.9, 0.1]], [[179.8, 0.05, 179.95, 0.15], [179.9, 0.05, 179.95, 0.1]], [[179.95, 0.05, -179.95, 0.15], [179.95, 0.05, -179.95, 0.1]], [[-180.0, -0.45, -179.5, 0.45], [-180.0, -0.1, -179.9, 0.1]]]:
		for order in 2:
			var r1 := ra if order == 0 else _frame_rect(f, c[0])
			var r2 := _frame_rect(f, c[0]) if order == 0 else ra
			var i := [maxf(r1[0], r2[0]), maxf(r1[1], r2[1]), minf(r1[2], r2[2]), minf(r1[3], r2[3])]
			if not (float(i[2]) > float(i[0]) and float(i[3]) > float(i[1])):
				_check(false, S, "%s and %s: no intersection in the frame" % [a, c[0]])
				continue
			var sw := f.lat_lon(float(i[0]), float(i[3]))
			var ne := f.lat_lon(float(i[2]), float(i[1]))
			var got := [sw[1], sw[0], ne[1], ne[0]]
			var want: Array = c[1]
			var ok := absf(Fixture.lon_off(got[0], want[0])) < 1e-7 and absf(got[1] - want[1]) < 1e-7 and absf(Fixture.lon_off(got[2], want[2])) < 1e-7 and absf(got[3] - want[3]) < 1e-7
			ok = ok and float(got[0]) >= -180.0 and float(got[0]) < 180.0 and float(got[2]) >= -180.0 and float(got[2]) < 180.0
			_check(ok, S, "%s ∩ %s: %s, not %s" % [a, c[0], got, want])
	for b: Array in [[-179.9, -0.1, -179.8, 0.1], [179.8, -0.1, 179.9, 0.1]]:
		var rb := _frame_rect(f, b)
		var overlap := minf(ra[2], rb[2]) - maxf(ra[0], rb[0])
		_check(absf(overlap) < 1e-3, S, "%s touches %s at its side: %.6f m in common east-west, not none" % [b, a, overlap])
	run.done(S)


## RectangleSpec.js:1071, :1142, :1176 (subsection at fractions; the
## empty and the full range): a tile's children (rect_of a level down) are
## its rectangle at fractions 0, 1/2 and 1, exactly, on tiles at the 180°
## line, the prime meridian and the equator. :1246, :1280, :1314 (a
## rectangle across the IDL, its subsection 0.25-0.75 across the line,
## 0.75-1 and 0-1): a place across 180° (179.75° E to 179.75° W) in the frame at its
## south-west corner: the frame points at those fractions of its width,
## through lat_lon, are 179.875° E to 179.875° W, 179.875° W to 179.75° W,
## and the place itself.
func _subsection() -> void:
	const S := "maths.rect-subsection-godot"
	for c: Array in [[Vector2i(0, ROW), 180.0], [Vector2i(COLS - 1, ROW), 180.0], [Vector2i(COLS / 2, ROWS / 2), 0.0], [Vector2i(COLS / 2 - 1, ROWS / 2 - 1), 0.0]]:
		var cell: Vector2i = c[0]
		var f := EarthFrame.at((cell.y + 0.5) * EarthFrame.CELL_DEG - 90.0, float(c[1]))
		for level in range(1, 5):
			var i := floori(cell.x / EarthFrame.SIDE_CELLS[level])
			var j := floori(cell.y / EarthFrame.SIDE_CELLS[level])
			var p := f.rect_of(level, i, j)
			var mx := (float(p[0]) + float(p[2])) / 2.0
			var mz := (float(p[1]) + float(p[3])) / 2.0
			# Children (di, dj): dj = 0 the southern (larger z), di = 0 the western.
			for dj in 2:
				for di in 2:
					var ch := f.rect_of(level - 1, 2 * i + di, 2 * j + dj)
					var want := [p[0] if di == 0 else mx, p[1] if dj == 1 else mz, mx if di == 0 else p[2], mz if dj == 1 else p[3]]
					var ok := true
					for k in 4:
						ok = ok and absf(float(ch[k]) - float(want[k])) <= 1e-6
					_check(ok, S, "level %d tile (%d, %d), child (%d, %d): %s, not the parent's %s" % [level, i, j, di, dj, ch, want])
	var f0 := EarthFrame.at(0.0, 179.75)
	var width := f0.to_frame(0.0, -179.75).x
	var height := -f0.to_frame(0.5, 179.75).y
	for c: Array in [[0.25, 0.75, 179.875, -179.875], [0.75, 1.0, -179.875, -179.75], [0.0, 1.0, 179.75, -179.75], [0.0, 0.0, 179.75, 179.75]]:
		var w := f0.lat_lon(float(c[0]) * width, 0.0)
		var e := f0.lat_lon(float(c[1]) * width, -height)
		_check(absf(Fixture.lon_off(w[1], c[2])) < 1e-7 and absf(Fixture.lon_off(e[1], c[3])) < 1e-7 and absf(e[0] - 0.5) < 1e-7 and absf(w[0]) < 1e-7, S, "subsection %s-%s of 179.75° E to 179.75° W: %s to %s, not %s to %s" % [c[0], c[1], w, e, c[2], c[3]])
	run.done(S)


## RectangleSpec.js:880 (contains: the four corners and the centre in,
## every side inclusive; a point 0.1 west, north, south or east of it
## out): WorldSource.rect_edge_distance, the distance the game's
## out-of-data rule measures (positive inside, 0 on a side, negative
## outside), is at least 0 for the corners and the centre and below 0 for
## the points outside, on Cesium's rectangle (-0.9, 0.5, 1.4, 1.0) as
## [x0, z0, x1, z1] in frame metres. (Which cell a point on a cell line
## is in, cell_at's rule, is GeographicTilingSchemeSpec.js:222's:
## rect.contains-across-180 and maths.tiling-scheme-godot.)
func _contains() -> void:
	const S := "maths.rect-contains-godot"
	var w := -0.9
	var s := 0.5
	var e := 1.4
	var n := 1.0
	for k: Array in [[w, s, true, "south-west corner"], [w, n, true, "north-west corner"], [e, s, true, "south-east corner"], [e, n, true, "north-east corner"], [(w + e) / 2.0, (s + n) / 2.0, true, "centre"], [w - 0.1, s, false, "west of it"], [w, n + 0.1, false, "north of it"], [e, s - 0.1, false, "south of it"], [e + 0.1, n, false, "east of it"]]:
		var d := WorldSource.rect_edge_distance(w, s, e, n, float(k[0]), float(k[1]))
		_check((d >= 0.0) == bool(k[2]), S, "(%s, %s), %s: distance %s, %s" % [k[0], k[1], k[3], d, "not inside or on a side" if bool(k[2]) else "not outside"])
	run.done(S)


## GeographicTilingSchemeSpec.js:16 (the level-0 tiles are the world), :68
## (rows share north and south, columns west and east; ours from the
## south-west), :187 (outside the scheme's rectangle: none; ours the built
## band, refused), :202 (the western root's centre is its tile; the north
## pole is in the last row: ours, its column in a row outside the band,
## which cell_at may give and EarthFrame.at refuses), :231 (180°, the south pole: the first column
## and row): the frame's lattice and cells.
func _tiling_scheme() -> void:
	const S := "maths.tiling-scheme-godot"
	_check(COLS * EarthFrame.CELL_DEG == 360.0 and ROWS * EarthFrame.CELL_DEG == 180.0, S, "%d columns and %d rows of %s° are not the world" % [COLS, ROWS, EarthFrame.CELL_DEG])
	_check(EarthFrame.row_lat(0) == -90.0 and EarthFrame.row_lat(ROWS) == 90.0, S, "rows from %s to %s, not the poles" % [EarthFrame.row_lat(0), EarthFrame.row_lat(ROWS)])
	_check(EarthFrame.cell_at(0.0, 0.0).x == COLS / 2, S, "the east root's first column is not the one east of 0°")
	var f := EarthFrame.at(1.0, 179.99)
	for level in 5:
		var count := roundi(COLS / EarthFrame.SIDE_CELLS[level])
		var i := count - 1
		var j := roundi(ROW / EarthFrame.SIDE_CELLS[level])
		var a := f.rect_of(level, i, j)
		var north := f.rect_of(level, i, j + 1)
		var east := f.rect_of(level, posmod(i + 1, count), j)
		_check(absf(float(north[3]) - float(a[1])) < 1e-6 and north[0] == a[0] and north[2] == a[2], S, "level %d: (%d, %d + 1) %s is not north of (%d, %d) %s, sharing its columns" % [level, i, j, north, i, j, a])
		_check(absf(float(east[0]) - float(a[2])) < 1e-6 and east[1] == a[1] and east[3] == a[3], S, "level %d: the tile east of (%d, %d) across 180° %s does not start where it ends %s" % [level, i, j, east, a])
	for c: Array in [[EarthFrame.row_lat(EarthFrame.ROW_MAX), 10.0], [EarthFrame.row_lat(EarthFrame.ROW_MIN) - 1e-6, 10.0], [90.0, 135.0], [-90.0, 180.0]]:
		_check(EarthFrame.at(c[0], c[1]).error != "", S, "(%s, %s), outside the built band: a frame" % [c[0], c[1]])
	_check(EarthFrame.at_lattice(0, EarthFrame.ROW_MAX * EarthFrame.CELL_STEPS).error != "" and EarthFrame.at_lattice(EarthFrame.LON_STEPS, ROW * EarthFrame.CELL_STEPS).error != "", S, "a lattice point outside the band or the circle: a frame")
	_check(EarthFrame.cell_at(0.0, -90.0) == Vector2i(COLS / 4, ROWS / 2), S, "the western root's centre (0°, -90°): cell %s, not %s" % [EarthFrame.cell_at(0.0, -90.0), Vector2i(COLS / 4, ROWS / 2)])
	var pole := EarthFrame.cell_at(90.0, 135.0)
	_check(pole.x == COLS / 8 * 7 and pole.y >= EarthFrame.ROW_MAX, S, "the north pole at 135°: cell %s, not column %d in a row outside the band (at %d or north)" % [pole, COLS / 8 * 7, EarthFrame.ROW_MAX])
	_check(EarthFrame.cell_at(-90.0, 180.0) == Vector2i(0, 0), S, "(-90°, 180°): cell %s, not (0, 0)" % EarthFrame.cell_at(-90.0, 180.0))
	run.done(S)


## TestMath.cpp:50, MathSpec.js:166, :172, :179 (convertLongitudeRange:
## 270° -> -90°, 3π/2 -> -π/2, ±π -> -π); MathSpec.js:245, TestMath.cpp:103
## (zeroToTwoPi; ours: 2π is column 0 again, not past the last); MathSpec.js
## :283, TestMath.cpp:129 (mod with the divisor's sign; ours a positive
## divisor, the circle): the frame's longitudes (to_frame, lat_lon) are in
## [-180, 180), cell_at's column is the offset east of 180° W reduced into
## [0, 360°), wrap_diff is the shortest difference.
func _lon_range() -> void:
	const S := "maths.lon-range-godot"
	var f := EarthFrame.at(10.0, -90.0)
	for c: Array in [[270.0, -90.0], [rad_to_deg(3.0 * PI / 2.0), -90.0], [-90.0 - 360.0, -90.0]]:
		var p := f.to_frame(10.0, c[0])
		var back := f.lat_lon(p.x, p.y)
		_check(absf(p.x) < 1e-3 and absf(back[1] - float(c[1])) < 1e-9, S, "longitude %s from the frame at -90°: x %s, back %s, not %s" % [c[0], p.x, back[1], c[1]])
	# Across the 180° line from a frame 0.1° west of it: to_frame is float32
	# (a point 11 km out comes back within about a millimetre, 1e-8°), so
	# the line itself may come back a hair west of it; past it, east of
	# -180° (never above 180°).
	var g := EarthFrame.at(10.0, 179.9)
	for c: Array in [[180.0, -180.0], [-180.0, -180.0], [180.001, -179.999], [-179.95, -179.95], [540.05, -179.95]]:
		var p := g.to_frame(10.0, c[0])
		var back := g.lat_lon(p.x, p.y)
		_check(absf(Fixture.lon_off(back[1], c[1])) < 1e-7 and back[1] >= -180.0 and back[1] < 180.0, S, "longitude %s back as %s, not %s in [-180, 180)" % [c[0], back[1], c[1]])
	# Cesium's angles in degrees (its multiples of π exactly): [offset east of 180° W, zeroToTwoPi of it].
	for c: Array in [[0.0, 0.0], [180.0, 180.0], [-180.0, 180.0], [rad_to_deg(PI - 1.0), rad_to_deg(PI - 1.0)], [rad_to_deg(-PI + 1.0), 360.0 + rad_to_deg(-PI + 1.0)], [rad_to_deg(-PI + 0.1), 360.0 + rad_to_deg(-PI + 0.1)], [rad_to_deg(-PI - 0.1), 360.0 + rad_to_deg(-PI - 0.1)], [360.0, 360.0], [-360.0, 360.0], [540.0, 180.0], [-540.0, 180.0], [720.0, 360.0], [-1080.0, 360.0]]:
		var ours: float = 0.0 if float(c[1]) == 360.0 else float(c[1])
		var col := EarthFrame.cell_at(0.0, float(c[0]) - 180.0).x
		_check(col == floori(ours / EarthFrame.CELL_DEG + 1e-9), S, "offset %s° east of 180° W: column %d, not that of %s°" % [c[0], col, ours])
	for c: Array in [[0.0, 0.0], [0.1, 0.1], [0.5, 0.5], [1.0, 0.0], [1.1, 0.1], [-0.1, 0.9], [-0.5, 0.5], [-1.0, 0.0], [-1.1, 0.9]]:
		var col := EarthFrame.cell_at(0.0, -180.0 + 360.0 * float(c[0]) + 1e-7).x
		_check(col == floori((360.0 * float(c[1]) + 1e-7) / EarthFrame.CELL_DEG), S, "%s turns east of 180° W: column %d, not %s of a turn" % [c[0], col, c[1]])
	var n := EarthFrame.LON_STEPS
	for c: Array in [[0, 0], [1, 1], [-1, -1], [n / 2, -n / 2], [-n / 2, -n / 2], [n / 2 + 1, -n / 2 + 1], [n - 1, -1], [-(n - 1), 1], [3 * n + 5, 5]]:
		_check(EarthFrame.wrap_diff(c[0], n) == c[1], S, "wrap_diff(%d) = %d, not %d" % [c[0], EarthFrame.wrap_diff(c[0], n), c[1]])
	run.done(S)


## The world of `cells`, written (tree_fixture) and read as the game reads
## it: its TreeSource, or null (a failure in `section`).
func _source(section: String, name: String, cells: Array) -> Fixture.Audit:
	var dir := scratch.path_join("maths-" + name)
	if not DirAccess.dir_exists_absolute(dir):
		Fixture.write_world(dir, cells, Fixture.middle(cells[0]))
	var files := Tiles3DFiles.new("", false)
	root.add_child(files)
	var out: Dictionary = await Fixture.read_all(files, "real", dir.path_join("tileset.json"))
	files.queue_free()
	if out.has("error"):
		_check(false, section, "world %s refused: %s" % [name, out.error])
		return null
	return out.source as Fixture.Audit


## Whether a box (columns round the circle) holds a cell.
static func _holds(box: Rect2i, c: Vector2i) -> bool:
	return posmod(c.x - box.position.x, COLS) < box.size.x and c.y >= box.position.y and c.y < box.end.y


## RectangleSpec.js:572 (the centre of (-0.9, 0.5, 1.4, 1.0) is ((w + e)/2,
## (s + n)/2)): the centre of a place's view bounds (its box round the 180°
## line, Fixture.view_centre) for a made-up box of 24 x 6 cells
## across the prime meridian is ((w + e)/2, (s + n)/2) of the box.
func _centre() -> void:
	const S := "maths.rect-centre"
	var west := COLS / 2 - 9
	var src := await _source(S, "centre-24x6", [Vector2i(west, ROW), Vector2i(west + 23, ROW + 5)])
	if src != null:
		var box := Fixture.built_cells_box(src)
		_check(box == Rect2i(west, ROW, 24, 6), S, "the box %s, not (%d, %d) 24 x 6" % [box, west, ROW])
		var w := west * EarthFrame.CELL_DEG - 180.0
		var e := (west + 24) * EarthFrame.CELL_DEG - 180.0
		var s := ROW * EarthFrame.CELL_DEG - 90.0
		var n := (ROW + 6) * EarthFrame.CELL_DEG - 90.0
		var at: Dictionary = Fixture.middle(Vector2i(west, ROW))
		var a := Fixture.view_centre(src, float(at.starts_lat[0]), float(at.starts_lon[0]))
		_check(a.size() == 2 and absf(Fixture.lon_off(a[1], (w + e) / 2.0)) < Fixture.NEAR_DEG and absf(a[0] - (s + n) / 2.0) < Fixture.NEAR_DEG, S, "the view bounds' centre %s, not the centre (%s, %s)" % [a, (s + n) / 2.0, (w + e) / 2.0])
	run.done(S)


## TestBoundingRegionBuilder.cpp:78
## (expandToIncludeGlobeRectangle: a simple rectangle kept, one inside it
## changes nothing; unions across the antimeridian from the west, the east,
## with a simple rectangle to either side, with another across it) and
## :14 (expandToIncludePosition: grows to hold each position, the short
## way across 180°): a place's box (built_cells_box) of the corner cells of
## the rectangles is their union round the 180° line. Cesium's degrees are
## cells here (one a degree from the 180° line; its radians 8 cells
## each); a rectangle (w, s, e, n) is its south-west and north-east
## cells. RectangleSpec.js:783, :791, :799 (unions with the first, the
## second or both rectangles across the IDL): Cesium's radians as offsets
## from the 180° line (λ − π, into [-π, π)), 8 cells a radian, latitudes 8
## cells a radian north of ROW: every rectangle is then a short run of
## columns across our 180° line, and the box is Cesium's union. Left out:
## TestBoundingRegionBuilder.cpp:78's rectangle wider than half the circle
## (175° to 173°): no place of ours is (the box takes the widest gap as
## outside); and :14's check that the wrapped box does not hold -1 rad:
## scaled to a place, Cesium's circle is not ours, so its short way round
## past π to -3 is ours west across our 180° line, through -1 (ours holds
## it).
func _union_across_180() -> void:
	const S := "maths.rect-union-across-180"
	# Cells of a degree rectangle near the 180° line: column 0 is 180° to 181° (−180° to −179°).
	var col := func(lon: float) -> int: return posmod(roundi(lon + 180.0), COLS) if lon <= 0.0 else COLS - roundi(180.0 - lon)
	var corners := func(r: Array) -> Array: return [Vector2i(col.call(r[0]), ROW + int(r[1])), Vector2i(posmod(col.call(r[2]) - 1, COLS), ROW + int(r[3]) - 1)]
	var cases := [
		["brb-78-simple", [[10.0 - 180.0, 20.0, 30.0 - 180.0, 40.0], [15.0 - 180.0, 25.0, 25.0 - 180.0, 35.0]], [10.0 - 180.0, 20.0, 30.0 - 180.0, 40.0]],
		["brb-78-from-west", [[170.0, -10.0, 175.0, 20.0], [176.0, -10.0, -175.0, 20.0]], [170.0, -10.0, -175.0, 20.0]],
		["brb-78-from-east", [[-175.0, -10.0, -170.0, 20.0], [175.0, -10.0, -176.0, 20.0]], [175.0, -10.0, -170.0, 20.0]],
		["brb-78-simple-west", [[175.0, -10.0, -170.0, 20.0], [165.0, -20.0, 170.0, 30.0]], [165.0, -20.0, -170.0, 30.0]],
		["brb-78-simple-east", [[175.0, -10.0, -170.0, 20.0], [-165.0, -20.0, -160.0, 30.0]], [175.0, -20.0, -160.0, 30.0]],
		["brb-78-both-across", [[175.0, -10.0, -170.0, 20.0], [170.0, -20.0, -160.0, 30.0]], [170.0, -20.0, -160.0, 30.0]],
	]
	for c: Array in cases:
		var cells := []
		for r: Array in c[1]:
			cells.append_array(corners.call(r))
		var src := await _source(S, c[0], cells)
		if src == null:
			continue
		var want: Array = c[2]
		var w: int = col.call(want[0])
		var width: int = posmod(col.call(want[2]) - w, COLS)
		var box := Fixture.built_cells_box(src)
		_check(box == Rect2i(w, ROW + int(want[1]), width, int(want[3]) - int(want[1])), S, "%s: box %s, not from column %d, %d wide, rows %s to %s" % [c[0], box, w, width, ROW + int(want[1]), ROW + int(want[3]) - 1])
	# RectangleSpec.js:783, :791, :799: [name, rectangles (w, s, e, n) in radians, their union].
	var rc := func(lam: float) -> int: return posmod(roundi((fposmod(lam, TAU) - PI) * 8.0), COLS)
	var rr := func(phi: float) -> int: return ROW + roundi(phi * 8.0)
	for c: Array in [["rs-783-first-across", [[0.5, 0.1, -0.5, 0.9], [-0.85, 0.0, -0.4, 0.8]], [0.5, 0.0, -0.4, 0.9]], ["rs-791-second-across", [[0.5, 0.1, 0.75, 0.9], [0.6, 0.0, -0.2, 0.8]], [0.5, 0.0, -0.2, 0.9]], ["rs-799-both-across", [[0.5, 0.1, -0.4, 0.9], [0.4, 0.0, -0.5, 0.8]], [0.4, 0.0, -0.4, 0.9]]]:
		var cells := []
		for r: Array in c[1]:
			var ne_col: int = rc.call(r[2])
			var ne_row: int = rr.call(r[3])
			var sw_col: int = rc.call(r[0])
			var sw_row: int = rr.call(r[1])
			cells.append_array([Vector2i(sw_col, sw_row), Vector2i(posmod(ne_col - 1, COLS), ne_row - 1)])
		var src := await _source(S, c[0], cells)
		if src == null:
			continue
		var want: Array = c[2]
		var w: int = rc.call(want[0])
		var e: int = rc.call(want[2])
		var width := posmod(e - w, COLS)
		var s0: int = rr.call(want[1])
		var n0: int = rr.call(want[3])
		var box := Fixture.built_cells_box(src)
		_check(box == Rect2i(w, s0, width, n0 - s0), S, "%s: box %s, not from column %d, %d wide, rows %d to %d" % [c[0], box, w, width, s0, n0 - 1])
	# :14, positions in radians at 8 cells each, from column 10 (just east of 180°) and row ROW.
	var at := func(lon: float, lat: float) -> Vector2i: return Vector2i(posmod(10 + roundi(lon * 8.0), COLS), ROW + roundi(lat * 8.0))
	var base := [at.call(0.0, 0.0), at.call(PI, 1.0)]
	for c: Array in [["brb-14-two", [], [Vector2(0, 0), Vector2(1, 0), Vector2(0, 1)], [Vector2(-1, 0), Vector2(0, -1)]], ["brb-14-simple", [at.call(-1.0, 1.0)], [Vector2(0, 0), Vector2(1, 0), Vector2(-1, 0), Vector2(0, 1)], [Vector2(-3, 0), Vector2(0, -1)]], ["brb-14-wrapped", [at.call(-3.0, 1.0)], [Vector2(0, 0), Vector2(1, 0), Vector2(-3, 0), Vector2(0, 1)], [Vector2(0, -1)]]]:
		var src := await _source(S, c[0], base + c[1])
		if src == null:
			continue
		var box := Fixture.built_cells_box(src)
		for p: Vector2 in c[2]:
			_check(_holds(box, at.call(p.x, p.y)), S, "%s: box %s does not hold (%s, %s) rad" % [c[0], box, p.x, p.y])
		for p: Vector2 in c[3]:
			_check(not _holds(box, at.call(p.x, p.y)), S, "%s: box %s holds (%s, %s) rad" % [c[0], box, p.x, p.y])
		if c[0] == "brb-14-wrapped":
			_check(box.position.x == at.call(-3.0, 1.0).x and box.size.x == 10 + 25 - (at.call(-3.0, 1.0).x - COLS) + 1, S, "the box with -3 rad starts at its column, across 180°, the short way: %s" % box)
	run.done(S)

