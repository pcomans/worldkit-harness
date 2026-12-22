extends SceneTree
## Cesium's rectangle, longitude-range and tiling tests at the edge lines,
## translated to the game's Earth: the frame (EarthFrame), the world tree
## (TreeSource) and the Earth loader (EarthLoader) on made-up worlds whose
## cells lie across the 180° line, across the prime meridian (the two
## roots' shared side), across the equator, and on the built band's edges
## near 84° N and S. Made-up places only (tests/support/tree_fixture.gd
## writes the source's worlds, their tile files empty; the loader's are the
## writer's edge worlds, --worlds).
##
##   Godot --headless --path game --script res://tests/cesium_earth_test.gd -- --scratch=<an empty directory to write in> --worlds=<dir>
##
## --worlds: the edge worlds of tests/cesium/make-worlds.mjs (the writer's
## meshopt files, which GDScript cannot encode); the frame and source
## sections use tests/support/tree_fixture.gd's worlds in --scratch.
## EDGES below names the same cells as tests/cesium/edge-worlds.mjs's EDGE_WORLDS.
##
## Each section is one translated test, named as in
## docs/CESIUM_TESTS.md; the loader sections are one per edge world.
##
## Translated from CesiumJS 1.148 (https://github.com/CesiumGS/cesium,
## Copyright 2011-2026 CesiumJS Contributors) and cesium-native v0.67.0
## (https://github.com/CesiumGS/cesium-native, Copyright Cesium GS, Inc. and
## Contributors), Apache License 2.0
## (http://www.apache.org/licenses/LICENSE-2.0): packages/core/Specs/
## MathSpec.js, RectangleSpec.js; packages/engine/Specs/Core/
## GeographicTilingSchemeSpec.js; CesiumGeospatial/test/
## TestGlobeRectangle.cpp, TestBoundingRegion.cpp. Changes: our frame,
## cells and loader in place of Cesium's Rectangle and tiling scheme;
## made-up cells in place of degrees; contains across the IDL is
## WorldSource.rect_edge_distance, sides inside; the two rectangles wider
## than half the circle check our chosen behaviour (the short way round);
## the selection's distance is measured on the ground, heights left out (a
## declared convention: selection.region-distance).

const TestRun := preload("res://tests/support/test_run.gd")
const Fixture := preload("res://tests/support/tree_fixture.gd")
const EarthChecks := preload("res://tests/support/earth_checks.gd")
const COLS := EarthFrame.COLS
const ROWS := EarthFrame.ROWS
## A made-up row in the northern latitudes (about 19.9° N).
const ROW := 40000
## Edge worlds: name -> [cells, the start's cell, the pairs of cells that
## share the edge line (west/south first)].
var EDGES := {
	"180": [[Vector2i(COLS - 2, ROW), Vector2i(COLS - 1, ROW), Vector2i(0, ROW), Vector2i(1, ROW)], Vector2i(COLS - 1, ROW), [[Vector2i(COLS - 1, ROW), Vector2i(0, ROW)]]],
	"meridian": [[Vector2i(COLS / 2 - 1, ROW), Vector2i(COLS / 2, ROW)], Vector2i(COLS / 2, ROW), [[Vector2i(COLS / 2 - 1, ROW), Vector2i(COLS / 2, ROW)]]],
	"equator": [[Vector2i(50000, ROWS / 2 - 1), Vector2i(50000, ROWS / 2)], Vector2i(50000, ROWS / 2 - 1), [[Vector2i(50000, ROWS / 2 - 1), Vector2i(50000, ROWS / 2)]]],
	"north-band": [[Vector2i(70000, EarthFrame.ROW_MAX - 2), Vector2i(70000, EarthFrame.ROW_MAX - 1)], Vector2i(70000, EarthFrame.ROW_MAX - 1), [[Vector2i(70000, EarthFrame.ROW_MAX - 2), Vector2i(70000, EarthFrame.ROW_MAX - 1)]]],
	"south-band": [[Vector2i(90000, EarthFrame.ROW_MIN), Vector2i(90000, EarthFrame.ROW_MIN + 1)], Vector2i(90000, EarthFrame.ROW_MIN), [[Vector2i(90000, EarthFrame.ROW_MIN), Vector2i(90000, EarthFrame.ROW_MIN + 1)]]],
	"180-equator": [[Vector2i(COLS - 1, ROWS / 2 - 1), Vector2i(0, ROWS / 2 - 1), Vector2i(COLS - 1, ROWS / 2), Vector2i(0, ROWS / 2)], Vector2i(0, ROWS / 2), [[Vector2i(COLS - 1, ROWS / 2), Vector2i(0, ROWS / 2)], [Vector2i(0, ROWS / 2 - 1), Vector2i(0, ROWS / 2)]]],
}
## A level-0 tile file is handed to the loader this many frames late.
const HOLD_FRAMES := 20


## The game's file reader, with level-0 tiles' reads queued HOLD_FRAMES
## frames late (the test's own: the loader is unchanged).
class HeldFiles extends Tiles3DFiles:
	var held := []
	var frames := 0

	func queue(path: String, done: Callable, on_failed := Callable()) -> void:
		if path.contains("/t/18/"):
			held.append([frames + HOLD_FRAMES, path, done, on_failed])
			var tree := Engine.get_main_loop() as SceneTree
			if not tree.process_frame.is_connected(_release):
				tree.process_frame.connect(_release)
			return
		super(path, done, on_failed)

	func _release() -> void:
		frames += 1
		var due := held.filter(func(h: Array) -> bool: return h[0] <= frames)
		held = held.filter(func(h: Array) -> bool: return h[0] > frames)
		for h: Array in due:
			super.queue(h[1], h[2], h[3])


var failures := PackedStringArray()
var run: TestRun
var scratch := ""
var worlds := ""


func _initialize() -> void:
	var sections := ["math.longitude-range", "rect.contains-across-180", "rect.normalized-across-180", "rect.normalized-wide-across-180", "rect.center-across-180",
		"rect.center-wide-across-180", "rect.box-across-180", "tiling.cells-on-lines", "selection.region-distance"]
	for name: String in EDGES:
		sections.append("loader.%s" % name)
	run = TestRun.start("cesium_earth_test", sections, self, func() -> PackedStringArray: return failures, 900.0) as TestRun
	run.main(_body)


func _check(ok: bool, section: String, what: String) -> void:
	if not ok:
		failures.append("%s: %s" % [section, what])


func _body() -> void:
	for arg in OS.get_cmdline_user_args():
		if arg.begins_with("--scratch="):
			scratch = arg.trim_prefix("--scratch=")
		elif arg.begins_with("--worlds="):
			worlds = arg.trim_prefix("--worlds=")
	_longitude_range()
	_contains()
	_normalized()
	_normalized_wide()
	if scratch == "" or not DirAccess.dir_exists_absolute(scratch):
		failures.append("--scratch=<an existing directory> is required (the made-up worlds are written there): %s" % scratch)
		return
	await _center()
	await _center_wide()
	await _box()
	_cells_on_lines()
	_region_distance()
	for name: String in EDGES:
		await _load(name)
	var by_section := {}
	for f: String in failures:
		by_section[f.get_slice(":", 0)] = int(by_section.get(f.get_slice(":", 0), 0)) + 1
	print("cesium_earth_test failures by section: %s" % JSON.stringify(by_section))


## MathSpec.js:210 (negativePiToPi) and cesium-native TestMath.cpp:79:
## longitudes back from the frame are in [-180, 180) and are the angle given,
## reduced from any number of turns (ours: 180 and -180 are one meridian,
## within float precision either side of it; Cesium keeps +π). The frame is
## local: only longitudes within its reach (a few degrees) are asked, so
## MathSpec.js:210's whole turns, ±2π to ±6π (0, π, 0, π, 0 there), are
## asked of a frame at 0.5° E (the even ones, 0°) and of the frame at
## 179.5° E (the odd ones, ours -180°).
func _longitude_range() -> void:
	const S := "math.longitude-range"
	var f := EarthFrame.at(10.0, 179.5)
	var g := EarthFrame.at(10.0, 0.5)
	var cases := [[f, 179.0, 179.0], [f, 179.9, 179.9], [f, 180.0, -180.0], [f, -180.0, -180.0], [f, 180.1, -179.9], [f, -180.1, 179.9], [f, 181.0, -179.0], [f, -179.0, -179.0], [f, 178.5 - 360.0, 178.5], [f, -179.5 + 360.0, -179.5]]
	for k in range(2, 7):
		for s: float in [1.0, -1.0]:
			cases.append([g if k % 2 == 0 else f, s * 180.0 * k, 0.0 if k % 2 == 0 else -180.0])
	for c: Array in cases:
		var frame: EarthFrame = c[0]
		var lon_in: float = c[1]
		var p := frame.to_frame(10.0, lon_in)
		var back := frame.lat_lon(p.x, p.y)
		var want: float = c[2]
		var off := Fixture.lon_off(back[1], want)
		_check(absf(off) < 1e-6 and back[1] >= -180.0 and back[1] < 180.0, S, "longitude %s from the frame at %s°: %s, not %s (mod 360) in [-180, 180)" % [lon_in, frame.lon, back[1], want])
	run.done(S)


## RectangleSpec.js:911 (contains across the IDL: its corners and centre
## in, sides inclusive, a point 0.1 rad past each side out) and
## TestGlobeRectangle.cpp:186 (contains: a simple rectangle's corners and
## centre in, a point west of it out; a rectangle across the IDL holds ±π
## and ±3.14, not 0): WorldSource.rect_edge_distance (at least 0 inside or
## on a side, below 0 outside) on frame rectangles. :911 scaled to a place
## (Cesium's degrees × 0.01: 179.9° E to 179.9° W, its 0.1 rad past a side
## as 0.057°) in the frame at 179.95° E; :186's simple rectangle as frame
## metres, and its wrapping one as offsets from the 180° line (λ − π, 0.1°
## a radian).
## Then GeographicTilingSchemeSpec.js:222 (a point on a line is in one
## tile; ours east and north of it): ±180° are one line and its cells are
## column 0 (east of it) and COLS − 1 (west of it); the prime meridian and
## the equator likewise.
func _contains() -> void:
	const S := "rect.contains-across-180"
	var g := EarthFrame.at(0.0, 179.95)
	var sw := g.to_frame(-0.1, 179.9)
	var ne := g.to_frame(0.1, -179.9)
	# The frame's z is south: [x0, z0, x1, z1] is [west, north, east, south].
	var r := [sw.x, ne.y, ne.x, sw.y]
	var out := rad_to_deg(0.1) * 0.01
	for k: Array in [[Vector2(sw.x, sw.y), true, "south-west corner"], [Vector2(sw.x, ne.y), true, "north-west corner"], [Vector2(ne.x, sw.y), true, "south-east corner"], [Vector2(ne.x, ne.y), true, "north-east corner"], [g.to_frame(0.0, 180.0), true, "centre"],
			[g.to_frame(-0.1, 179.9 - out), false, "west of it"], [g.to_frame(0.1 + out, 179.9), false, "north of it"], [g.to_frame(-0.1 - out, -179.9), false, "south of it"], [g.to_frame(0.1, -179.9 + out), false, "east of it"]]:
		var p: Vector2 = k[0]
		var d := WorldSource.rect_edge_distance(float(r[0]), float(r[1]), float(r[2]), float(r[3]), p.x, p.y)
		_check((d >= 0.0) == bool(k[1]), S, "179.9° E to 179.9° W, %s %s: distance %s, %s" % [k[2], p, d, "not inside or on a side" if bool(k[1]) else "not outside"])
	for k: Array in [[0.1, 0.2, true], [0.1, 0.4, true], [0.3, 0.4, true], [0.3, 0.2, true], [0.2, 0.3, true], [0.0, 0.2, false]]:
		var d := WorldSource.rect_edge_distance(0.1, 0.2, 0.3, 0.4, float(k[0]), float(k[1]))
		_check((d >= 0.0) == bool(k[2]), S, "(0.1, 0.2, 0.3, 0.4) and (%s, %s): distance %s" % [k[0], k[1], d])
	var lon := func(lam: float) -> float: return 180.0 + (fposmod(lam, TAU) - PI) * 0.1
	var h := EarthFrame.at(0.03, 179.99)
	var a := h.to_frame(0.02, lon.call(3.0))
	var b := h.to_frame(0.04, lon.call(-3.1))
	for k: Array in [[PI, true], [-PI, true], [3.14, true], [-3.14, true], [0.0, false]]:
		# On the south side (Cesium's latitude 0.2 rad): the rectangle's own south z.
		var x := h.to_frame(0.03, lon.call(k[0])).x
		var d := WorldSource.rect_edge_distance(a.x, b.y, b.x, a.y, x, a.y)
		_check((d >= 0.0) == bool(k[1]), S, "the rectangle (3.0, -3.1) rad across 180° and %s rad (%s°): distance %s" % [k[0], lon.call(k[0]), d])
	for lat in [-60.0, 0.0, 10.0, 83.9]:
		var east := EarthFrame.cell_at(lat, 180.0)
		_check(east == EarthFrame.cell_at(lat, -180.0) and east.x == 0, S, "lat %s: cell at 180° %s, at -180° %s: both column 0" % [lat, east, EarthFrame.cell_at(lat, -180.0)])
		_check(EarthFrame.cell_at(lat, 180.0 - 1e-9).x == COLS - 1 and EarthFrame.cell_at(lat, -180.0 + 1e-9).x == 0, S, "lat %s: just west of 180° is column %d, just east column %d" % [lat, EarthFrame.cell_at(lat, 180.0 - 1e-9).x, EarthFrame.cell_at(lat, -180.0 + 1e-9).x])
	_check(EarthFrame.cell_at(10.0, 0.0).x == COLS / 2 and EarthFrame.cell_at(10.0, -1e-9).x == COLS / 2 - 1, S, "the prime meridian: column %d east of it, %d west" % [EarthFrame.cell_at(10.0, 0.0).x, EarthFrame.cell_at(10.0, -1e-9).x])
	_check(EarthFrame.cell_at(0.0, 10.0).y == ROWS / 2 and EarthFrame.cell_at(-1e-9, 10.0).y == ROWS / 2 - 1, S, "the equator: row %d north of it, %d south" % [EarthFrame.cell_at(0.0, 10.0).y, EarthFrame.cell_at(-1e-9, 10.0).y])
	# A frame at 179.999° E reaches column 0 the short way (east, about 111 m at 10° per 0.001°).
	var f := EarthFrame.at(10.0, 179.999)
	var r0 := f.rect_of(2, 0, EarthFrame.cell_at(10.0, 0.0).y)
	_check(float(r0[0]) > 0.0 and float(r0[0]) < 200.0, S, "column 0 seen from 179.999° E starts %.1f m east, not across the world" % float(r0[0]))
	run.done(S)


## TestGlobeRectangle.cpp:203 (computeNormalizedCoordinates, wrapping
## 175° E to 175° W, 0° to 10°): with the frame at the rectangle's
## south-west corner, frame x over the rectangle's width gives 0 at 175°,
## 0.5 at 180° and at −180°, 0.75 at −177.5°, 1 at −175°; latitude 5° and
## 10° give 0.5 and 1 north (EPSILON6). And its tile case (0.5° to 1°, 0°
## to 0.5°, points outside it too): (0.25°, 0.25°) is (-0.5, 0.5), (0.5°,
## 0.75°) is (0, 1.5), (0.75°, 0.25°) is (0.5, 0.5). Left out: its simple
## rectangle (0 to 1 rad, 57° wide: no place of ours) and bigWrapping
## (191° wide: rect.normalized-wide-across-180, where ours differs).
func _normalized() -> void:
	const S := "rect.normalized-across-180"
	var f := EarthFrame.at(0.0, 175.0)
	_check(f.error == "", S, "no frame at (0, 175): %s" % f.error)
	var width := f.to_frame(0.0, -175.0).x
	_check(width > 1.0e6, S, "the rectangle 175° E to 175° W is %.1f m wide from its west side, not about 1113 km east" % width)
	for c: Array in [[175.0, 0.0, 0.0, 0.0], [180.0, 10.0, 0.5, 1.0], [-180.0, 0.0, 0.5, 0.0], [-177.5, 0.0, 0.75, 0.0], [-175.0, 0.0, 1.0, 0.0], [175.0, 5.0, 0.0, 0.5]]:
		var p := f.to_frame(c[1], c[0])
		var u := p.x / width
		var v := -p.y / (10.0 / EarthFrame.CELL_DEG * f.k_z)
		_check(absf(u - float(c[2])) < 1e-6 and absf(v - float(c[3])) < 1e-6, S, "(%s, %s): (%s, %s), not (%s, %s)" % [c[0], c[1], u, v, c[2], c[3]])
	var t := EarthFrame.at(0.0, 0.5)
	_check(t.error == "", S, "no frame at (0, 0.5): %s" % t.error)
	var tile_width := t.to_frame(0.0, 1.0).x
	for c: Array in [[0.25, 0.25, -0.5, 0.5], [0.5, 0.75, 0.0, 1.5], [0.75, 0.25, 0.5, 0.5]]:
		var p := t.to_frame(c[1], c[0])
		var u := p.x / tile_width
		var v := -p.y / (0.5 / EarthFrame.CELL_DEG * t.k_z)
		_check(absf(u - float(c[2])) < 1e-6 and absf(v - float(c[3])) < 1e-6, S, "tile (0.5°, 0°, 1°, 0.5°), (%s, %s): (%s, %s), not (%s, %s)" % [c[0], c[1], u, v, c[2], c[3]])
	run.done(S)


## TestGlobeRectangle.cpp:203, its bigWrapping case (line 249: 179° E to 10° E across 180°,
## 10° S to 10° N, 191° wide: (5° E, 0°) is (186/191, 0.5)). A deliberate
## difference (game behaviour, chosen): our frame is local and measures a
## difference the short way round (EarthFrame.to_frame), as a place spans at
## most the lattice's reach (about 84 km at 38°), never half the circle.
## Cesium measures the rectangle east from its west side, 191°. Ours, from
## the frame at its south-west corner: the east side (10° E) lies 169° west,
## (5° E, 0°) 174° west, so x over the side's x is 174/169, not 186/191;
## north it is 0.5, as Cesium's. (float32 frame metres: 1e-4° and 1e-5.)
func _normalized_wide() -> void:
	const S := "rect.normalized-wide-across-180"
	var f := EarthFrame.at(-10.0, 179.0)
	if f.error != "":
		_check(false, S, "no frame at (-10, 179): %s" % f.error)
		run.done(S)
		return
	var east := f.to_frame(-10.0, 10.0)
	var p := f.to_frame(0.0, 5.0)
	var east_deg := east.x / f.k_x * EarthFrame.CELL_DEG
	var p_deg := p.x / f.k_x * EarthFrame.CELL_DEG
	_check(absf(east_deg + 169.0) < 1e-4, S, "the east side (10° E) from the frame at 179° E: %.6f°, not 169° west (the short way round)" % east_deg)
	_check(absf(p_deg + 174.0) < 1e-4 and absf(p.x / east.x - 174.0 / 169.0) < 1e-5, S, "(5° E, 0°): %.6f°, x over the east side's %.7f, not 174° west and 174/169" % [p_deg, p.x / east.x])
	var v := -p.y / (20.0 / EarthFrame.CELL_DEG * f.k_z)
	_check(absf(v - 0.5) < 1e-6, S, "(5° E, 0°) north: %s, not 0.5" % v)
	run.done(S)


## The world in `dir` read as the game reads it: {source} or {error}.
func _read(dir: String) -> Dictionary:
	var files := Tiles3DFiles.new("", false)
	root.add_child(files)
	var out: Dictionary = await Fixture.read_all(files, "real", dir.path_join("tileset.json"))
	files.queue_free()
	return out


## A made-up world of `cells` (and its start in `start`) written and read.
func _world(name: String, cells: Array, start: Vector2i) -> Dictionary:
	var dir := scratch.path_join("world-" + name)
	if not DirAccess.dir_exists_absolute(dir):
		Fixture.write_world(dir, cells, Fixture.middle(start))
	var r := await _read(dir)
	r.dir = dir
	return r


## RectangleSpec.js:586 (centre across the IDL: 170° to −170° is 180°,
## 160° to −170° is 175°, 170° to −160° is −175°) and
## TestGlobeRectangle.cpp:157 (computeCenter, wrapping both ways): the
## centre of a place's view bounds (its box of built cells round the 180°
## line, Fixture.view_centre) is on the line for a symmetric place,
## west of it when more cells lie west, east of it when more lie east. Each
## box is two rows tall, so its centre's latitude is the line between them.
## The place across the prime meridian is checked in longitude only.
func _center() -> void:
	const S := "rect.center-across-180"
	# [west cells, east cells, the centre's column line]: 2 + 2 -> column 0 (on the line); 4 + 2 -> COLS − 1; 2 + 4 -> 1.
	for c: Array in [[2, 2, 0], [4, 2, COLS - 1], [2, 4, 1]]:
		var cells := []
		for k in int(c[0]):
			cells.append(Vector2i(COLS - 1 - k, ROW))
		for k in int(c[1]):
			cells.append(Vector2i(k, ROW))
		cells.append(Vector2i(0, ROW + 1))
		var r := await _world("center2-%d-%d" % [c[0], c[1]], cells, Vector2i(0, ROW))
		if r.has("error"):
			_check(false, S, "%s + %s cells across 180°: refused: %s" % [c[0], c[1], r.error])
			continue
		var src: Fixture.Audit = r.source
		var at: Dictionary = Fixture.middle(Vector2i(0, ROW))
		var a := Fixture.view_centre(src, float(at.starts_lat[0]), float(at.starts_lon[0]))
		var want_lon := float(c[2]) * EarthFrame.CELL_DEG - 180.0
		var want_lat := (ROW + 1) * EarthFrame.CELL_DEG - 90.0
		_check(a.size() == 2 and absf(Fixture.lon_off(a[1], want_lon)) < Fixture.NEAR_DEG and absf(a[0] - want_lat) < Fixture.NEAR_DEG, S,
			"%d cells west of 180° and %d east, two rows: the view bounds' centre %s, not (%s, %s)" % [c[0], c[1], a, want_lat, want_lon])
	# The prime meridian (the two roots' shared side): 2 + 2 cells -> centred on it.
	var m := await _world("center-meridian", [Vector2i(COLS / 2 - 2, ROW), Vector2i(COLS / 2 - 1, ROW), Vector2i(COLS / 2, ROW), Vector2i(COLS / 2 + 1, ROW)], Vector2i(COLS / 2, ROW))
	if m.has("error"):
		_check(false, S, "a place across the prime meridian refused: %s" % m.error)
	else:
		var mid: Dictionary = Fixture.middle(Vector2i(COLS / 2, ROW))
		var am := Fixture.view_centre(m.source as Fixture.Audit, float(mid.starts_lat[0]), float(mid.starts_lon[0]))
		_check(am.size() == 2 and absf(Fixture.lon_off(am[1], 0.0)) < Fixture.NEAR_DEG, S, "a place across the prime meridian: the view bounds' centre %s, not on 0°" % [am])
	run.done(S)


## RectangleSpec.js:586, its case at line 608 (160° to 140°, the long way round across 180°: its
## centre is 30° W). A deliberate difference (game behaviour, chosen): a
## place spans at most the lattice's reach, so Fixture.built_cells_box
## takes the widest gap between built columns as outside. Cesium's box is
## 340° wide. Ours, a world of a cell at 160° E and one at 140° E, read
## (no place selected: all its cells): the box from 140° E to 160° E, 20°
## the short way, its view bounds' centre (Fixture.view_centre)
## about 150° E, not 30° W.
func _center_wide() -> void:
	const S := "rect.center-wide-across-180"
	var lat := (ROW + 0.5) * EarthFrame.CELL_DEG - 90.0
	var w := EarthFrame.cell_at(lat, 140.0).x
	var e := EarthFrame.cell_at(lat, 160.0).x
	var r := await _world("center-wide", [Vector2i(e, ROW), Vector2i(w, ROW)], Vector2i(e, ROW))
	if r.has("error"):
		_check(false, S, "cells at 160° E and 140° E: refused: %s" % r.error)
		run.done(S)
		return
	var src: Fixture.Audit = r.source
	var box := Fixture.built_cells_box(src)
	_check(box == Rect2i(Vector2i(w, ROW), Vector2i(e - w + 1, 1)), S, "cells at 160° E and 140° E: the box %s, not from column %d (140° E), %d columns (the short way)" % [box, w, e - w + 1])
	var mid: Dictionary = Fixture.middle(Vector2i(e, ROW))
	var a := Fixture.view_centre(src, float(mid.starts_lat[0]), float(mid.starts_lon[0]))
	var want := (w + (e - w + 1) / 2.0) * EarthFrame.CELL_DEG - 180.0
	_check(a.size() == 2 and absf(Fixture.lon_off(a[1], want)) < Fixture.NEAR_DEG, S, "the view bounds' centre %s, not at longitude %s (about 150° E; Cesium's centre is 30° W)" % [a, want])
	run.done(S)


## RectangleSpec.js:126 (fromCartographicArray across the IDL: west is the
## eastern-most longitude west of the line, east the western-most east of
## it): a place's box of cells either side of 180° starts in the last
## columns and is as wide as its cells, the short way across the line.
## (Cesium's unions across the IDL, :783-799, are translated, scaled, by
## cesium_maths_test.gd's maths.rect-union-across-180.)
func _box() -> void:
	const S := "rect.box-across-180"
	var r := await _world("box", [Vector2i(COLS - 3, ROW), Vector2i(COLS - 1, ROW), Vector2i(1, ROW - 1), Vector2i(2, ROW + 1)], Vector2i(1, ROW - 1))
	if r.has("error"):
		_check(false, S, "refused: %s" % r.error)
	else:
		var src: Fixture.Audit = r.source
		var box := Fixture.built_cells_box(src)
		_check(box == Rect2i(Vector2i(COLS - 3, ROW - 1), Vector2i(6, 3)), S, "the box of cells COLS-3, COLS-1, 1, 2 across 180°: %s, not from COLS-3, 6 x 3" % box)
		for c: Vector2i in [Vector2i(COLS - 3, ROW), Vector2i(COLS - 1, ROW), Vector2i(1, ROW - 1), Vector2i(2, ROW + 1)]:
			_check(src.cell_kind(c.x, c.y) == "full", S, "cell %s not full" % c)
		_check(src.cell_kind(0, ROW) == "none" and src.cell_kind(COLS - 2, ROW) == "none", S, "a cell between them is built")
	run.done(S)


## TestBoundingRegion.cpp:20 (the distance from a point to a region: the
## region (-0.001, -0.001) to (0.001, 0.001) rad, heights 0 to 10, on WGS84;
## a point on its south side 1e-6 rad east of its west side at height 0, and
## the centre at height 5, are at 0; a point 0.0001 rad north-east of its
## north-east corner, or south-west of its south-west corner, at height 0,
## is the straight line to that corner away, 898.99 m). Ours: the
## selection's distance (WorldLoader._dist, from a focus to a rectangle in
## the frame), the region's corners and the points put in the frame at (0°,
## 0°) by EarthFrame.to_frame. A declared convention (docs/CESIUM_TESTS.md,
## Conventions): the selection's distance is measured on the ground, from a
## focus (x, z) to a tile's rectangle; heights are no part of it. So
## Cesium's two points above the region, its south-west corner at height 11
## (1 m away there) and its centre at height 20 (10 m away), are asked as
## those points on the ground: 0 m. The frame takes WGS84's two radii at its
## origin (docs/TILES3D_LOADER.md, The Earth), so the corner points are
## 898.99 m away, as Cesium's (a known red on PHP-251 until 2026-12-05, when
## the frame was a sphere and they were 902.00 m away).
func _region_distance() -> void:
	const S := "selection.region-distance"
	var f := EarthFrame.at(0.0, 0.0)
	var sw := f.to_frame(rad_to_deg(-0.001), rad_to_deg(-0.001))
	var ne := f.to_frame(rad_to_deg(0.001), rad_to_deg(0.001))
	var rect := [sw.x, ne.y, ne.x, sw.y]
	var corner_ne := _wgs84(0.001, 0.001)
	var corner_sw := _wgs84(-0.001, -0.001)
	for c: Array in [["a point on the south side, 1e-6 rad east of the west side", -0.001, -0.001 + 1e-6, 0.0],
			["the south-west corner at height 11 (Cesium: 1 m; ours on the ground)", -0.001, -0.001, 0.0],
			["the centre at height 20 (Cesium: 10 m; ours on the ground)", 0.0, 0.0, 0.0],
			["the centre (at height 5)", 0.0, 0.0, 0.0],
			["a point 0.0001 rad north-east of the north-east corner, at height 0", 0.0011, 0.0011, _chord(_wgs84(0.0011, 0.0011), corner_ne)],
			["a point 0.0001 rad south-west of the south-west corner, at height 0", -0.0011, -0.0011, _chord(_wgs84(-0.0011, -0.0011), corner_sw)]]:
		var d := WorldLoader._dist(rect, [f.to_frame(rad_to_deg(float(c[1])), rad_to_deg(float(c[2])))])
		var want := float(c[3])
		_check(absf(d - want) <= 1e-6 * maxf(1.0, maxf(d, want)), S, "%s: %.2f m, not %.2f m (Cesium, on WGS84)" % [c[0], d, want])
	run.done(S)


## WGS84 Earth-centred coordinates of (lon, lat) radians at height 0, as
## Cesium's cartographicToCartesian gives them (float64).
static func _wgs84(lon: float, lat: float) -> PackedFloat64Array:
	const A := 6378137.0
	const B := 6356752.3142451793
	var e2 := 1.0 - B * B / (A * A)
	var n := A / sqrt(1.0 - e2 * sin(lat) * sin(lat))
	return PackedFloat64Array([n * cos(lat) * cos(lon), n * cos(lat) * sin(lon), n * (1.0 - e2) * sin(lat)])


static func _chord(p: PackedFloat64Array, q: PackedFloat64Array) -> float:
	return sqrt((p[0] - q[0]) * (p[0] - q[0]) + (p[1] - q[1]) * (p[1] - q[1]) + (p[2] - q[2]) * (p[2] - q[2]))


## GeographicTilingSchemeSpec.js:99 (adjacent tiles share their sides) at
## cell lines, with the loader's frame: tiles either side of the 180° line
## and of the prime meridian are side by side in the frame (their shared
## side one line), at every tile level.
func _cells_on_lines() -> void:
	const S := "tiling.cells-on-lines"
	for c: Array in [[Vector2i(COLS - 1, ROW), Vector2i(0, ROW), 179.9999], [Vector2i(COLS / 2 - 1, ROW), Vector2i(COLS / 2, ROW), 0.0001]]:
		var f := EarthFrame.at(ROW * EarthFrame.CELL_DEG - 90.0 + 0.001, float(c[2]))
		var w: Vector2i = c[0]
		var e: Vector2i = c[1]
		for level in 5:
			var side: float = EarthFrame.SIDE_CELLS[level]
			var wi := int(floor((w.x + 1) / side)) - 1
			var ei := int(floor(e.x / side))
			var j := int(floor(w.y / side))
			var rw := f.rect_of(level, posmod(wi, int(COLS / side)), j)
			var re := f.rect_of(level, ei, j)
			_check(absf(float(rw[2]) - float(re[0])) < 1e-6 and float(rw[2]) - float(rw[0]) > 0.0, S, "level %d across %s°: the west tile %s ends at %.6f, the east tile %s starts at %.6f" % [level, c[2], rw, float(rw[2]), re, float(re[0])])
	run.done(S)


## One edge world loaded by the Earth loader from its start: it loads and
## settles without stopping, nothing failed, level 0 drawn under the start;
## every built level 0-2 tile's ground spans its rectangle in the frame
## (EarthChecks.rects; fewer than 20 tiles is a failure), cell lines on both
## sides of the edge answer the right cell (_cell_lines:
## GeographicTilingSchemeSpec.js:222's line rule, on the lines and 1 cm
## either side),
## and the cells either side of the edge line are side by side in the
## frame: their level-0 tiles on the line built and touching
## (GeographicTilingSchemeSpec.js:99).
func _load(name: String) -> void:
	var S := "loader.%s" % name
	var e: Array = EDGES[name]
	var path := worlds.path_join(name).path_join("tileset.json")
	if not FileAccess.file_exists(path):
		_check(false, S, "no edge world %s: --worlds=<dir> must hold tests/cesium/make-worlds.mjs's worlds" % path)
		run.done(S)
		return
	var l := EarthLoader.new()
	root.add_child(l)
	# Level-0 (T0) tile files held back HOLD_FRAMES frames each, so parents
	# are built and shown well before their children: the frames in which a
	# replacement could leave a hole (the selection check below).
	var files := HeldFiles.new("", false)
	files.set_meta("world_kind", "real")
	files.set_meta("world_file", path)
	l.start(files)
	var until := Time.get_ticks_msec() + 240000
	var covered := {}
	var sel := {"frames": 0, "overlaps": 0, "holes": 0, "first": PackedStringArray()}
	while not (l.is_loaded() and l._settled()) and not l._stopped and Time.get_ticks_msec() < until:
		await process_frame
		_selection(l, e[0], covered, sel, false)
	if l.is_loaded() and not l._stopped:
		_selection(l, e[0], covered, sel, true)
		_check(sel.overlaps == 0 and sel.holes == 0, S, "REPLACE selection over %d frames: %d points under two shown tiles at once, %d under none where a tile was built or drawn; first: %s" % [sel.frames, sel.overlaps, sel.holes, sel.first])
	if not l.is_loaded() or l._stopped or not l.failures.is_empty():
		_check(false, S, "not loaded: stopped %s, failures %s" % [l._stopped, l.failures.slice(0, 3)])
		l.queue_free()
		await process_frame
		run.done(S)
		return
	var start: Vector2 = l.frame.to_frame(float(l.start_info.lat), float(l.start_info.lon))
	_check(l.ring_ready(start), S, "the level-0 tiles round the start are not built")
	_check(l.level_at(start.x, start.y) == 0, S, "level %d drawn under the start, not 0" % l.level_at(start.x, start.y))
	EarthChecks.rects(l, S, func(t: String) -> void: failures.append(t))
	_cell_lines(l, e[0], S)
	var by := EarthChecks.built(l)
	for pair: Array in e[2]:
		var a: Vector2i = pair[0]
		var b: Vector2i = pair[1]
		var across_cols := a.y == b.y
		# The level-0 tiles of a and b on their shared line, the middle ones of it.
		var ta := Vector3i(0, 4 * a.x + (3 if across_cols else 1), 4 * a.y + (1 if across_cols else 3))
		var tb := Vector3i(0, 4 * b.x + (0 if across_cols else 1), 4 * b.y + (1 if across_cols else 0))
		if not by.has(ta) or not by.has(tb):
			_check(false, S, "the level-0 tiles %s and %s either side of the line not both built (%s, %s)" % [ta, tb, by.has(ta), by.has(tb)])
			continue
		var ra: Array = by[ta].rect
		var rb: Array = by[tb].rect
		if across_cols:
			_check(absf(float(ra[2]) - float(rb[0])) < 1e-3 and absf(float(ra[1]) - float(rb[1])) < 1e-3, S, "%s ends at x %.4f, %s starts at x %.4f: not side by side" % [ta, float(ra[2]), tb, float(rb[0])])
		else:
			_check(absf(float(ra[1]) - float(rb[3])) < 1e-3 and absf(float(ra[0]) - float(rb[0])) < 1e-3, S, "%s's north side at z %.4f, %s's south side at z %.4f: not side by side" % [ta, float(ra[1]), tb, float(rb[3])])
	print("CESIUM EARTH %s %s" % [name, JSON.stringify({"tiles": l.tiles.size(), "built_0_2": by.size(), "frame": [l.frame.lat, l.frame.lon], "start": l.start_info.get("name", ""), "selection_frames": sel.frames})])
	l.queue_free()
	await process_frame
	run.done(S)


## GeographicTilingSchemeSpec.js:222 (positionToTileXY: a point on a line
## is in one tile; Cesium's the one east and south of it, ours east and
## north, documented) with the loader: for each built cell, its corners,
## side middles, 1 cm inside its corners and 1 cm outside each side, the
## loader's cell there (cell_at) is the grid cell the point is in (a line
## belongs to the cell east and north of it; across 180° column COLS − 1 is
## beside column 0), or "" where that cell is not built. Not contains
## (RectangleSpec.js:911, TestGlobeRectangle.cpp:186: sides inside), which
## is rect.contains-across-180's.
func _cell_lines(l: EarthLoader, cells: Array, S: String) -> void:
	for c: Vector2i in cells:
		var r := l.frame.rect_of(2, c.x, c.y)
		var x0: float = r[0]
		var zn: float = r[1]
		var x1: float = r[2]
		var zs: float = r[3]
		var mx := (x0 + x1) * 0.5
		var mz := (zn + zs) * 0.5
		# [x, z, columns east, rows north] of the cell the point is in.
		for k: Array in [[x0, zs, 0, 0], [x0, mz, 0, 0], [mx, zs, 0, 0], [x1, mz, 1, 0], [mx, zn, 0, 1], [x1, zn, 1, 1],
				[x0 + 0.01, zs - 0.01, 0, 0], [x1 - 0.01, zn + 0.01, 0, 0], [x0 - 0.01, mz, -1, 0], [mx, zs + 0.01, 0, -1],
				[x1 + 0.01, mz, 1, 0], [mx, zn - 0.01, 0, 1]]:
			var want := Vector2i(posmod(c.x + int(k[2]), COLS), c.y + int(k[3]))
			var full := l.source.cell_kind(want.x, want.y) == "full"
			var expect := EarthFrame.cell_id(want.x, want.y) if full else ""
			var own := l.cell_at(k[0], k[1])
			_check(own == expect, S, "cell %s, point (%.4f, %.4f) of the frame at %.6f, %.6f: the loader's cell \"%s\", not \"%s\" (grid cell %s)" % [c, k[0], k[1], l.frame.lat, l.frame.lon, own, expect, want])


## Replacement refinement over a whole load (Cesium's cases of it are
## selection.parent-until-children-ready, in cesium_tileset_test.gd; this
## is not their translation): a tile is replaced only
## when all its children are ready, so the
## ground never shows a hole where a tile was drawn, and a parent and its
## child are never drawn at once. On a 4 x 4 grid of points inside each
## built cell, every frame of the load: at most one shown tile over a point
## (overlap); a point under a built tile, or once under a shown tile, is
## under a shown one (hole: a loaded tile is drawn until its children are
## ready); once settled (`last`), every point under exactly one.
func _selection(l: EarthLoader, cells: Array, covered: Dictionary, sel: Dictionary, last: bool) -> void:
	if l.frame == null:
		return  # before the source is read: nothing drawn, no frame to place points in
	sel.frames += 1
	var shown := []
	var built := []
	for key: String in l.tiles:
		var t: Dictionary = l.tiles[key]
		if t.get("shown", false):
			shown.append(t)
		if t.state == "built":
			built.append(t)
	for c: Vector2i in cells:
		var r := l.frame.rect_of(2, c.x, c.y)
		for i in 4:
			for j in 4:
				var x := lerpf(float(r[0]), float(r[2]), (i + 0.5) / 4.0)
				var z := lerpf(float(r[1]), float(r[3]), (j + 0.5) / 4.0)
				var over := []
				for t: Dictionary in shown:
					var tr: Array = t.rect
					if x > minf(tr[0], tr[2]) and x < maxf(tr[0], tr[2]) and z > minf(tr[1], tr[3]) and z < maxf(tr[1], tr[3]):
						over.append("%d/%s" % [t.level, t.addr])
				var id := "%s/%d/%d" % [c, i, j]
				if over.size() > 1:
					sel.overlaps += 1
					if sel.first.size() < 3:
						sel.first.append("frame %d: point %s under %s" % [sel.frames, id, over])
				var under_built := ""
				if over.is_empty():
					for t: Dictionary in built:
						var tr: Array = t.rect
						if x > minf(tr[0], tr[2]) and x < maxf(tr[0], tr[2]) and z > minf(tr[1], tr[3]) and z < maxf(tr[1], tr[3]):
							under_built = "%d/%s" % [t.level, t.addr]
							break
				if over.is_empty() and (covered.has(id) or last or under_built != ""):
					sel.holes += 1
					if sel.first.size() < 3:
						sel.first.append("frame %d: point %s under no shown tile%s" % [sel.frames, id, " (settled)" if last else (", tile %s built over it" % under_built if under_built != "" else " after being drawn")])
				if not over.is_empty():
					covered[id] = true

