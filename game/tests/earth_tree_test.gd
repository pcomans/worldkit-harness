extends SceneTree
## The one world tree loaded by the Earth loader (docs/TILES3D_FORMAT.md,
## version 5; TreeSource), with real tiles read and built: a world the
## build's writer made (pipeline/lib/tiles3d-write.mjs; meshopt-compressed,
## which the game's own fixtures cannot be).
##
##   Godot --headless --path game --script res://tests/earth_tree_test.gd -- --world-file=<world>/tileset.json [--start=<a start's name>]
##
## From the world's first start (or the start named: the loader must start
## there), once everything wanted is built:
## - loaded: the loader loads and settles without stopping, the start's
##   level-0 tiles round it built, level 0 drawn under the start.
## - water: the loader's water as the world states it: water_level_m its
##   water; left out, no water. The loader keeps no fall height of the
##   world's (the guard measures from the tiles: floor).
## - floor: where the fall guard measures from (WorldLoader.floor_under):
##   at the middle of every level-0 tile built, that tile (the deepest built
##   there, not a coarser one over it) and its lowest point, the least
##   translation y of its GLB's mesh nodes (each mesh's quantization: no
##   position lies below it), read here from the tile's file on its own;
##   under the start that point at or below the ground.
## - sixteenths: every cell with its level-2 tile in the bookkeeping has 16
##   level-0 parts (WorldLoader `quarters`), each its own grid address's
##   rectangle, under the right quarter (level 1).
## - placed: every built level 0 to 2 tile's ground spans its rectangle
##   (EarthChecks.rects); the ground under the start is the start's height
##   (the world's starts_height_m: the ground there), within 5 cm.
## - cell lines: round every built cell, points on each of its sides and
##   just either side lie in the cell the halving grid puts them in, and the
##   loader names that cell (its grid id) where it is built
##   (EarthChecks.cell_lines; PHP-252).
## - seams: every pair of built neighbours of one level (0 to 2): the ground
##   vertices each has on their shared line (skirts included) at the same
##   horizontal numbers in both, bit for bit: drawn as the GPU places them in
##   the scene (EarthChecks.drawn: each tile's own numbers moved by its
##   corner's whole base steps from the frame's origin, then scaled, float32)
##   and (level 0) collision in whole base steps; and the same heights within SEAM_HEIGHT_M (each tile
##   quantizes heights over its own range, docs/TILES3D_FORMAT.md,
##   Positions: under half either tile's step, at most 0.36 mm at T0 in
##   PHP-223); at least 8 pairs.
## - drive legs: the build's drive legs beside the tree (the fixture's
##   drive/drive.json, version 2: a leg at the east start and one about 300 m
##   east, 400 m north of it, each start a latitude and longitude) taken into
##   the loader's frame (EarthLoader.drive_legs_from, `--drive-legs`): each
##   where the frame puts its latitude and longitude, within 1 cm, directions
##   kept, no world.json read; a drive.json of version 1 (its starts a
##   build's plan x, z) refused, naming its version.
## - collides: every collision kind the level-0 tiles carry (ground,
##   buildings, each barrier class, pieces, decks; water: none yet, version
##   3's writer builds no water collision) collides where it is drawn: on one
##   shape of each kind in every built level-0 tile (every ground shape), a
##   ray down onto its top (through a ground, piece or deck face's middle; down
##   a hull's middle, from above its highest point), with the player's mask
##   and with the car's (Car's chassis, wheels), hits that very kind first. The
##   fixture's kinds (ground, buildings, barriers_wall, pieces, decks) must
##   all be met; the kinds met are printed (on a built place, its own).

const TestRun := preload("res://tests/support/test_run.gd")
const EarthChecks := preload("res://tests/support/earth_checks.gd")
const SECTIONS := ["loaded", "water", "floor", "sixteenths", "placed", "cell lines", "seams", "drive legs", "collides"]
## How far two tiles' heights of one shared point may differ (m).
const SEAM_HEIGHT_M := 0.001

var failures := PackedStringArray()
var run: TestRun


func _initialize() -> void:
	run = TestRun.start("earth_tree_test", SECTIONS, self, func() -> PackedStringArray: return failures, 1200.0) as TestRun
	run.main(_body)


func _fail(text: String) -> void:
	failures.append(text)


func _body() -> void:
	var path := ""
	var start_name := ""
	for arg in OS.get_cmdline_user_args():
		if arg.begins_with("--world-file="):
			path = arg.trim_prefix("--world-file=")
		elif arg.begins_with("--start="):
			start_name = arg.trim_prefix("--start=")
	if path == "" or not FileAccess.file_exists(path):
		_fail("--world-file=<world>/tileset.json is required: %s" % path)
		return
	var l := EarthLoader.new()
	l.start_cell = start_name
	root.add_child(l)
	var files := Tiles3DFiles.new("", false)
	files.set_meta("world_kind", "real")
	files.set_meta("world_file", path)
	l.start(files)
	var until := Time.get_ticks_msec() + 900000
	while not (l.is_loaded() and l._settled()) and not l._stopped and Time.get_ticks_msec() < until:
		await process_frame
	if not l.is_loaded() or l._stopped:
		_fail("loaded: not loaded (%s)" % [l.failures])
		return
	if start_name != "" and l.start_info.get("name", "") != "start %s" % start_name:
		_fail("loaded: started at %s, not the start named %s" % [l.start_info.get("name", ""), start_name])
	var start: Vector2 = l.frame.to_frame(float(l.start_info.lat), float(l.start_info.lon))
	if not l.ring_ready(start):
		_fail("loaded: the level-0 tiles round the start are not built")
	if l.level_at(start.x, start.y) != 0:
		_fail("loaded: level %d drawn under the start, not 0" % l.level_at(start.x, start.y))
	print("EARTH TREE %s" % JSON.stringify({"start": l.start_info.get("name", ""), "tiles": l.tiles.size(), "quarters": l.quarters.size(), "cells": l.cells.size(), "frame": [l.frame.lat, l.frame.lon]}))
	# This fixture has one block in each hemisphere, thousands of km apart.
	# Only the three pages leading to the chosen block may be opened.
	if l.source.subtrees_read != 3 or l.source.pages.size() != 3:
		_fail("loaded: expected three local pages, read %d, resident %s" % [l.source.subtrees_read, l.source.pages.keys()])
	run.done("loaded")

	# The water as the world's tileset.json states it, read here on its own.
	var data: Variant = JSON.parse_string(FileAccess.get_file_as_string(path))
	var props: Dictionary = data.metadata.properties
	var wet: bool = props.has("water_level_m")
	print("EARTH TREE WATER %s" % JSON.stringify({"has_water": l.has_water, "water_level": l.water_level, "stated": props.get("water_level_m", "left out"), "fall_height": "fall_height" in l}))
	if l.has_water != wet or (wet and l.water_level != float(props.water_level_m)) or "fall_height" in l:
		_fail("water: the loader's water %s at %s, a fall height of the world's kept %s; the world states %s" % [l.has_water, l.water_level, "fall_height" in l, props.get("water_level_m", "no water_level_m")])
	run.done("water")

	_floor(l, start)

	var per_cell := {}
	for q: Dictionary in l.quarters:
		per_cell[q.cell] = int(per_cell.get(q.cell, 0)) + 1
		var a: Vector3i = q.l0.addr
		if q.rect != l.frame.rect_of(0, a.y, a.z):
			_fail("sixteenths: %s's rectangle %s, not its address's %s" % [q.id, q.rect, l.frame.rect_of(0, a.y, a.z)])
		if q.l1.addr != Vector3i(1, a.y >> 1, a.z >> 1) or q.cell != EarthFrame.cell_id(a.y >> 2, a.z >> 2):
			_fail("sixteenths: %s under %s in cell %s" % [q.id, q.l1.id, q.cell])
	for code: String in l.cells:
		if int(per_cell.get(code, 0)) != 16:
			_fail("sixteenths: cell %s has %d level-0 parts, not 16" % [code, int(per_cell.get(code, 0))])
	if per_cell.is_empty():
		_fail("sixteenths: no level-0 parts at all")
	run.done("sixteenths")

	print("EARTH TREE RECTS %s" % JSON.stringify(EarthChecks.rects(l, "placed", _fail)))
	var ground := l.ground_height(Vector3(start.x, 0.0, start.y), 5000.0)
	var want := float(l.start_info.height) - 1.0
	if is_nan(ground) or absf(ground - want) > 0.05:
		_fail("placed: the ground under the start is %s m, the world says %s m" % [ground, want])
	print("EARTH TREE START GROUND %s (world %s)" % [ground, want])
	run.done("placed")

	# The grid's own cell lines (PHP-252): round every built cell, a point on
	# each side and just either side of it lies in the cell the halving grid
	# puts it in, and the loader names that cell (its grid id) where it is built.
	var built_cells: Array = []
	for code: String in l.cells:
		built_cells.append(EarthFrame.cell_of_id(code))
	var line_points := EarthChecks.cell_lines(l, built_cells, "cell lines", _fail)
	if line_points == 0:
		_fail("cell lines: no point checked")
	print("EARTH TREE CELL LINE POINTS %d" % line_points)
	run.done("cell lines")

	_seams(l)
	run.done("seams")

	_drive_legs(l, path.get_base_dir())
	run.done("drive legs")

	await _collides(l)
	run.done("collides")
	l.queue_free()
	await process_frame


## Every level-0 tile's collision shapes, by kind (the shape node's "kind"
## meta, TilesLoader._step_tile), probed with short rays down through their
## tops with the player's and the cars' masks.
## The floor section (above): every built level-0 tile's middle, and the start.
func _floor(l: EarthLoader, start: Vector2) -> void:
	var checked := 0
	var lows := {}
	for q: Dictionary in l.quarters:
		var t: Dictionary = q.l0
		if t.state != "built":
			continue
		var want: float
		if t.src.has("open_water"):
			want = floorf(float(l.water_level) * 10000.0 + 0.5) / 10000.0 - float(l.source.world.level_skirt_m[0])
		else:
			want = _lowest_in_file(str(t.src.file))
		if is_nan(want):
			_fail("floor: %s's file %s: no mesh node with a translation read" % [t.key, t.src.file])
			continue
		lows[t.key] = want
		var r: Array = q.rect
		var f := l.floor_under((float(r[0]) + float(r[2])) * 0.5, (float(r[1]) + float(r[3])) * 0.5)
		checked += 1
		if f.get("key", "") != t.key or f.get("low", NAN) != want:
			_fail("floor: at the middle of %s (built): the guard measures from %s, not that tile and its lowest point %s" % [t.key, f, want])
	var under := l.floor_under(start.x, start.y)
	var ground := l.ground_height(Vector3(start.x, 0.0, start.y), 5000.0)
	print("EARTH TREE FLOOR %s" % JSON.stringify({"checked": checked, "start": under, "ground": ground, "ground_above_m": ground - float(under.get("low", NAN)), "lowest": lows.values().min() if not lows.is_empty() else null, "highest": lows.values().max() if not lows.is_empty() else null}))
	if checked == 0:
		_fail("floor: no level-0 tile built: nothing checked")
	if under.get("level", -1) != 0 or is_nan(ground) or float(under.get("low", NAN)) > ground:
		_fail("floor: under the start the guard measures from %s; the ground there %s m (want a level-0 tile's lowest point at or below it)" % [under, ground])
	run.done("floor")


## The least translation y of the mesh nodes of a tile's GLB at `path` (its
## JSON chunk read here, on its own); NAN for none.
static func _lowest_in_file(path: String) -> float:
	var bytes := FileAccess.get_file_as_bytes(path)
	if bytes.size() < 20 or bytes.decode_u32(0) != 0x46546C67:
		return NAN
	var json: Variant = JSON.parse_string(bytes.slice(20, 20 + bytes.decode_u32(12)).get_string_from_utf8())
	var low := NAN
	if json is Dictionary:
		for node: Dictionary in json.get("nodes", []):
			if node.has("mesh") and node.has("translation"):
				var y := float(node.translation[1])
				low = y if is_nan(low) else minf(low, y)
	return low


func _collides(l: EarthLoader) -> void:
	for k in 3:
		await physics_frame
	var space := l.get_world_3d().direct_space_state
	var masks := {"player": WorldLoader.WORLD_LAYER | WorldLoader.CONTEXT_LAYER | Car.LAYER, "car": WorldLoader.WORLD_LAYER | WorldLoader.EDGE_LAYER}
	var met := {}
	var probed := 0
	for owner: Node in [l.ground, l.water] + l.records.get_children():
		var seen := {}
		for n: Node in owner.get_children():
			if not n is CollisionShape3D or not n.has_meta("kind"):
				continue
			var kind := str(n.get_meta("kind"))
			# One shape of each kind per body (a records body is one tile's).
			if seen.has(kind) and owner != l.ground and owner != l.water:
				continue
			var ray := _top_ray(n as CollisionShape3D)
			if ray.is_empty():
				continue
			seen[kind] = true
			var top: Vector3 = ray[0]
			for who: String in masks:
				var q := PhysicsRayQueryParameters3D.create(ray[0], ray[1], masks[who])
				var hit := space.intersect_ray(q)
				var got := ""
				if not hit.is_empty():
					var body := hit.collider as CollisionObject3D
					var shape_node: Node = body.shape_owner_get_owner(body.shape_find_owner(int(hit.shape))) if body != null else null
					got = str(shape_node.get_meta("kind", "?")) if shape_node != null else "?"
				probed += 1
				if got != kind:
					_fail("collides: the %s's ray down through a %s top at %s hit %s" % [who, kind, top, "nothing" if got == "" else got])
				else:
					met[kind] = int(met.get(kind, 0)) + 1
	print("EARTH TREE COLLIDES %s" % JSON.stringify({"met": met, "probes": probed}))
	var path := ""
	for arg in OS.get_cmdline_user_args():
		if arg.begins_with("--world-file="):
			path = arg.trim_prefix("--world-file=")
	# The made-up world (tests/made-up-world-tree.mjs) has each of these.
	if FileAccess.file_exists(path.get_base_dir().path_join("drive/drive.json")):
		for kind in ["ground", "buildings", "barriers_wall", "pieces", "decks"]:
			if not met.has(kind):
				_fail("collides: no %s shape met in the made-up world" % kind)


## A short ray down onto the top of collision shape `n` in the world, [from,
## to]: through a face pointing up's middle (a trimesh), 25 cm either side;
## down the middle of a hull's points from 25 cm above its highest to 25 cm
## below its lowest (a sloping fence's top corner alone would graze its
## edge). [] when there is none.
func _top_ray(n: CollisionShape3D) -> Array:
	var xf := n.global_transform
	if n.shape is ConcavePolygonShape3D:
		var f := (n.shape as ConcavePolygonShape3D).get_faces()
		for i in range(0, f.size(), 3):
			var a := xf * f[i]
			var b := xf * f[i + 1]
			var c := xf * f[i + 2]
			var nrm := (b - a).cross(c - a)
			if nrm.length() > 0.5 and absf(nrm.normalized().y) > 0.7:
				var m := (a + b + c) / 3.0
				return [m + Vector3.UP * 0.25, m + Vector3.DOWN * 0.25]
		return []
	if n.shape is ConvexPolygonShape3D:
		var pts := (n.shape as ConvexPolygonShape3D).points
		var lo := INF
		var hi := -INF
		var sum := Vector3.ZERO
		for p in pts:
			var w := xf * p
			lo = minf(lo, w.y)
			hi = maxf(hi, w.y)
			sum += w
		var mid := sum / pts.size()
		return [Vector3(mid.x, hi + 0.25, mid.z), Vector3(mid.x, lo - 0.25, mid.z)]
	return []


## The fixture's drive legs (made-up-world-tree.mjs) in `l`'s frame.
func _drive_legs(l: EarthLoader, dir: String) -> void:
	var path := dir.path_join("drive/drive.json")
	var raw: Variant = JSON.parse_string(FileAccess.get_file_as_string(path)) if FileAccess.file_exists(path) else null
	if not raw is Dictionary or not raw.get("drive_legs") is Array or (raw.drive_legs as Array).size() != 2:
		_fail("drive legs: no drive/drive.json with two legs beside the world (the made-up world's, tests/made-up-world-tree.mjs)")
		return
	# Where the frame puts each start's latitude and longitude.
	var want := []
	for leg: Dictionary in raw.drive_legs:
		want.append(l.frame.to_frame(float(leg.from.lat), float(leg.from.lon)))
	var got := l.drive_legs_from(path)
	if got.has("error"):
		_fail("drive legs: refused: %s" % got.error)
		return
	var legs: Array = got.legs
	if legs.size() != 2:
		_fail("drive legs: %d legs, not 2" % legs.size())
		return
	for i in 2:
		var at := Vector2(float(legs[i].from[0]), float(legs[i].from[1]))
		if at.distance_to(want[i]) > 0.01:
			_fail("drive legs: leg %d at %s in the frame, its latitude and longitude put it at %s" % [i, at, want[i]])
	if (want[1] as Vector2).distance_to(want[0]) < 400.0:
		_fail("drive legs: the second leg %s m from the first, not about 500 m" % (want[1] as Vector2).distance_to(want[0]))
	if Vector2(float(legs[1].dir[0]), float(legs[1].dir[1])) != Vector2(0, -1) or str(legs[1].border) != "made-up b":
		_fail("drive legs: leg 1 lost its direction or border: %s" % [legs[1]])
	var old := l.drive_legs_from(dir.path_join("drive-v1/drive.json"))
	if not str(old.get("error", "")).contains("version 1"):
		_fail("drive legs: a drive.json of version 1 gave %s, not a refusal naming its version" % [old])
	print("EARTH TREE DRIVE LEGS %s" % JSON.stringify({"legs": legs.map(func(g: Dictionary) -> Array: return g.from), "refused": old.get("error", "")}))


## Neighbours east and south of each built level 0-2 tile.
func _seams(l: EarthLoader) -> void:
	var by := EarthChecks.built(l)
	var pairs := 0
	var collision_pairs := 0
	for a: Vector3i in by:
		var t: Dictionary = by[a]
		# East: the next column; south: the row below (z grows south).
		for dir in [[Vector3i(a.x, a.y + 1, a.z), 0], [Vector3i(a.x, a.y, a.z - 1), 2]]:
			if not by.has(dir[0]):
				continue
			var u: Dictionary = by[dir[0]]
			var axis: int = dir[1]
			for collision in [false, true]:
				if collision and a.x != 0:
					continue
				var line := EarthChecks.side_line(l, t, axis, collision)
				var on := func(v: Vector3) -> bool: return v[axis] == line
				var pa := _by_place(EarthChecks.points(l, t, collision, on))
				var pb := _by_place(EarthChecks.points(l, u, collision, on))
				if pa.is_empty() or pb.is_empty():
					_fail("seams: %s and %s: %d and %d %s points on their shared line" % [t.key, u.key, pa.size(), pb.size(), "collision" if collision else "drawn"])
					continue
				var only_a := pa.keys().filter(func(v: Vector2) -> bool: return not pb.has(v))
				var only_b := pb.keys().filter(func(v: Vector2) -> bool: return not pa.has(v))
				if not only_a.is_empty() or not only_b.is_empty():
					_fail("seams: %s | %s (%s): %d of %d points only in the first (%s), %d of %d only in the second (%s)" % [t.key, u.key, "collision" if collision else "drawn", only_a.size(), pa.size(), only_a.slice(0, 2), only_b.size(), pb.size(), only_b.slice(0, 2)])
				for v: Vector2 in pa:
					var ya: Array = pa[v]
					var yb: Array = pb.get(v, [])
					if ya.size() != yb.size() or range(ya.size()).any(func(i: int) -> bool: return absf(float(ya[i]) - float(yb[i])) > SEAM_HEIGHT_M):
						_fail("seams: %s | %s (%s): at %s heights %s against %s (more than %s m apart)" % [t.key, u.key, "collision" if collision else "drawn", v, ya, yb, SEAM_HEIGHT_M])
						break
				if collision:
					collision_pairs += 1
				else:
					pairs += 1
	print("EARTH TREE SEAMS %d drawn, %d collision pairs" % [pairs, collision_pairs])
	if pairs < 8 or collision_pairs < 2:
		_fail("seams: too few pairs compared (%d drawn, %d collision)" % [pairs, collision_pairs])


## A set of points (EarthChecks.points) as horizontal place -> its heights, sorted.
func _by_place(points: Dictionary) -> Dictionary:
	var out := {}
	for v: Vector3 in points:
		(out.get_or_add(Vector2(v.x, v.z), []) as Array).append(v.y)
	for k: Vector2 in out:
		(out[k] as Array).sort()
	return out
