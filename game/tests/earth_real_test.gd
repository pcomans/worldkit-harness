extends SceneTree
## A world tree of two places far apart in one frame (docs/TILES3D_LOADER.md,
## The Earth; TreeSource), each seen from the other, with real tiles read and
## built at the default draw distance (10 km): the made-up world of two
## places 7.6 km apart (tests/made-up-world-tree.mjs --west-lat --west-lon,
## written by the list first). Was the two-place real world (RealSource), gone
## with it in PHP-218.
##
##   Godot --headless --path game --script res://tests/earth_real_test.gd -- --world-file=<world>/tileset.json [--out=<json>]
##
## From each start (TreeSource.presets), once everything wanted is built:
## - seen: the other place's tiles are drawn: per level how many, their
##   triangles and surfaces (reported); at least one of its tiles drawn.
## - placed: every drawn level 0 to 2 tile of either place lies where its
##   grid square is on Earth: its ground's bounds as the GPU draws them
##   (EarthChecks.drawn) against the square's corners converted from their
##   latitude and longitude (EarthFrame.to_frame, not the placement's
##   arithmetic), within 1 cm; the bearing and distance of the other start
##   reported both ways. (Levels 3 and 4 are counted: the made-up world draws
##   their ground over the whole square, built cells or not.)
## - single: every level-0 part of every built cell within the draw distance
##   drawn by exactly one tile (no hole, nothing doubled); and nothing of
##   levels 0 to 2 drawn in the cells between the places (not built).
## - where: at the lines of every built cell, the loader's cells and the code
##   the indicator shows are one answer (EarthChecks.cell_lines); 50 m
##   outside every outer side of either place, the edge distance is the
##   world's (EarthChecks.edge_outside: 84° N or S, not the place's
##   outline); every unknown quad over its cells (EarthChecks.quads_placed).
## - unknown: the unknown surface (magenta, EarthLoader's class doc) over
##   every point within the draw distance in a cell no place has, once, and
##   over no place's cell (EarthChecks.unknown_cover, a grid every 250 m).

const TestRun := preload("res://tests/support/test_run.gd")
const EarthChecks := preload("res://tests/support/earth_checks.gd")
const SECTIONS := ["seen", "placed", "single", "where", "unknown"]

var failures := PackedStringArray()
var run: TestRun
var out := ""
var report := {"views": []}


func _initialize() -> void:
	run = TestRun.start("earth_real_test", SECTIONS, self, func() -> PackedStringArray: return failures, 1800.0) as TestRun
	run.main(_body, _write)


func _fail(text: String) -> void:
	failures.append(text)
	printerr("FAIL " + text)


func _write() -> void:
	report.failures = run.problems()
	if out != "":
		FileAccess.open(out, FileAccess.WRITE).store_string(JSON.stringify(report, " "))


func _body() -> void:
	var path := ""
	for arg in OS.get_cmdline_user_args():
		if arg.begins_with("--world-file="):
			path = arg.trim_prefix("--world-file=")
		elif arg.begins_with("--out="):
			out = arg.trim_prefix("--out=")
	if path == "" or not FileAccess.file_exists(path):
		for s in SECTIONS:
			run.not_run(s, "no --world-file=<a world tree of two places: tileset.json> (%s)" % path)
		return
	var seen := 0
	var presets := -1
	var k := 0
	while presets < 0 or k < presets:
		var l := EarthLoader.new()
		root.add_child(l)
		var files := Tiles3DFiles.new("", false)
		files.set_meta("world_kind", "real")
		files.set_meta("world_file", path)
		if k > 0:
			l.start_cell = str(report.presets[k].name).trim_prefix("start ")
		var t0 := Time.get_ticks_msec()
		l.start(files)
		var until := t0 + 1200000
		while not (l.is_loaded() and l._settled()) and not l._stopped and Time.get_ticks_msec() < until:
			await process_frame
		if not l.is_loaded() or l._stopped:
			_fail("view %d: not loaded (%s)" % [k, l.failures])
			return
		if k == 0:
			report.presets = l.source.presets()
			presets = report.presets.size()
			if presets < 2:
				_fail("seen: %d starts in the world: two places are needed" % presets)
				return
		var cells := []
		for key: Vector3i in l.source.pages:
			if key.x == 14:
				for entry: Array in l.source.pages[key].available():
					if entry[0] == 2:
						cells.append(Vector2i(key.y * 4 + entry[1], key.z * 4 + entry[2]))
		var view := _view(l, k, cells)
		view.load_ms = Time.get_ticks_msec() - t0
		view.cell_line_points = EarthChecks.cell_lines(l, cells, "where (view %d)" % k, _fail)
		# The world's edge, not a place's: 50 m outside both places.
		view.edge_points = EarthChecks.edge_outside(l, cells, cells, "where (view %d)" % k, _fail)
		view.quads_placed = EarthChecks.quads_placed(l, "unknown (view %d)" % k, _fail)
		if int(view.edge_points) < 8 or int(view.quads_placed) == 0:
			_fail("where (view %d): %d edge points, %d quads checked: tested too little" % [k, view.edge_points, view.quads_placed])
		view.unknown = EarthChecks.unknown_cover(l, l.focus, l.draw_m - 50.0, 250.0, "unknown (view %d)" % k, _fail)
		if int(view.unknown.unknown) == 0 or int(view.unknown.checked) == int(view.unknown.unknown):
			_fail("unknown (view %d): %s: no point unknown, or none known: it tested nothing" % [k, view.unknown])
		if cells.size() < 2:
			_fail("where (view %d): %d cells in the real world: too few to check" % [k, cells.size()])
		report.views.append(view)
		print("EARTH REAL VIEW %s" % JSON.stringify(view))
		seen += 1
		l.queue_free()
		await process_frame
		await process_frame
		k += 1
	if seen >= 2:
		for s in SECTIONS:
			run.done(s)


func _view(l: EarthLoader, k: int, cells: Array) -> Dictionary:
	var me_ll: Dictionary = report.presets[k]
	var other_ll: Dictionary = report.presets[1 - k] if k <= 1 else report.presets[0]
	var me := l.frame.to_frame(float(me_ll.lat), float(me_ll.lon))
	var other := l.frame.to_frame(float(other_ll.lat), float(other_ll.lon))
	var view := {"from": l.start_info.get("name", ""), "frame": [l.frame.lat, l.frame.lon], "other": {}, "own": {},
		"ring_start_m": [1, 2, 3, 4].map(func(level: int) -> float: return l.ring_of(level)), "draw_m": l.draw_m}
	var tol := 0.01
	view.tolerance_m = tol
	var worst := 0.0
	var placed := 0
	var d := EarthFrame.CELL_DEG
	for key: String in l.tiles:
		var t: Dictionary = l.tiles[key]
		if not t.shown:
			continue
		var r: Array = t.rect
		var mid := Vector2((float(r[0]) + float(r[2])) * 0.5, (float(r[1]) + float(r[3])) * 0.5)
		var whose := "own" if mid.distance_to(me) < mid.distance_to(other) else "other"
		var per: Dictionary = view[whose].get_or_add(str(t.level), {"tiles": 0, "triangles": 0, "surfaces": 0})
		per.tiles += 1
		per.triangles += int(t.get("triangles", 0))
		var lo := Vector2(INF, INF)
		var hi := Vector2(-INF, -INF)
		for node: Node in t.nodes:
			if not node is MeshInstance3D:
				continue
			var mesh := (node as MeshInstance3D).mesh as ArrayMesh
			per.surfaces += mesh.get_surface_count()
			if str(node.get_meta("kind", "")) == "ground":
				# Its own numbers, where the GPU draws them now.
				var own := mesh.get_aabb()
				var a0 := EarthChecks.drawn(l, node, own.position)
				var a1 := EarthChecks.drawn(l, node, own.end)
				lo = Vector2(minf(lo.x, minf(a0.x, a1.x)), minf(lo.y, minf(a0.z, a1.z)))
				hi = Vector2(maxf(hi.x, maxf(a0.x, a1.x)), maxf(hi.y, maxf(a0.z, a1.z)))
		if not lo.is_finite() or int(t.level) > 2:
			continue
		# Where its grid square is on Earth: its corners by latitude and
		# longitude (the halving grid: CELL_DEG a cell, rows from 90° S,
		# columns from 180° W), converted to the frame. Ground has skirts
		# hanging under its sides, never past them.
		var a: Vector3i = t.addr
		var side: float = EarthFrame.SIDE_CELLS[a.x]
		var w := float(a.y) * side * d - 180.0
		var south := float(a.z) * side * d - 90.0
		var sw := l.frame.to_frame(south, w)
		var ne := l.frame.to_frame(south + side * d, w + side * d)
		var exp_lo := Vector2(sw.x, ne.y)
		var exp_hi := Vector2(ne.x, sw.y)
		var off := maxf(maxf(absf(lo.x - exp_lo.x), absf(hi.x - exp_hi.x)), maxf(absf(lo.y - exp_lo.y), absf(hi.y - exp_hi.y)))
		worst = maxf(worst, off)
		placed += 1
		if off > tol:
			_fail("placed: view %d: %s's ground spans %s to %s, its square on Earth %s to %s (%.4f m off, allowed %.3f)" % [k, key, lo, hi, exp_lo, exp_hi, off, tol])
	view.placed = placed
	view.worst_off_m = worst
	if placed == 0:
		_fail("placed: view %d: no level 0 to 2 tile checked" % k)
	if view.other.is_empty():
		_fail("seen: view %d: nothing of the other place drawn" % k)
	# The other start: bearing and distance, on Earth and in the frame.
	var dd := other - me
	var kk := EarthFrame.metres_per_degree((float(other_ll.lat) + float(me_ll.lat)) * 0.5)
	var de := (float(other_ll.lon) - float(me_ll.lon)) * kk[0]
	var dn := (float(other_ll.lat) - float(me_ll.lat)) * kk[1]
	view.other_start = {"frame_m": dd.length(), "frame_bearing": rad_to_deg(atan2(dd.x, -dd.y)), "earth_m": Vector2(de, dn).length(), "earth_bearing": rad_to_deg(atan2(de, dn))}
	# Single: every level-0 part of every built cell within the draw distance.
	var checked := 0
	for cell: Vector2i in cells:
		var col := cell.x
		var row := cell.y
		for q in 16:
			var r := l.frame.rect_of(0, 4 * col + (q & 3), 4 * row + (q >> 2))
			var p := Vector2((float(r[0]) + float(r[2])) * 0.5, (float(r[1]) + float(r[3])) * 0.5)
			if p.distance_to(l.focus) >= l.draw_m:
				continue
			var drawn := l.drawn_at(p.x, p.y)
			checked += 1
			if drawn.size() != 1:
				_fail("single: view %d: %d tiles drawn at level-0 part %s: %s" % [k, drawn.size(), EarthLoader.tile_id(0, 4 * col + (q & 3), 4 * row + (q >> 2)), drawn])
	view.parts_checked = checked
	if checked == 0:
		_fail("single: view %d: no level-0 part within the draw distance checked" % k)
	# Between the places: a line of points from here to the other start;
	# where no cell is built, nothing of levels 0 to 2 is drawn.
	var empty := 0
	for st in 200:
		var p := l.focus.lerp(other, st / 200.0)
		if l._kind_at_place(p.x, p.y) == "none":
			empty += 1
			for key: String in l.tiles:
				var t: Dictionary = l.tiles[key]
				if t.shown and WorldLoader._inside(t.rect, p.x, p.y) and t.level <= 2:
					_fail("single: view %d: tile %s drawn over a cell no place has, at %s" % [k, key, p])
	view.points_between_not_built = empty
	if empty == 0:
		_fail("single: view %d: no point between the places outside every built cell: the places are not apart" % k)
	return view
