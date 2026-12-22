extends RefCounted
## Checks of an Earth loader's built tiles, shared by the Earth tests. Every
## drawn node's own numbers are its tile's frame (base steps east and south
## of its tile's north-west corner, metres up); the GPU puts them in the
## scene by the tile shader, (v + tile_k) * tiles_s (shaders/tile.gdshaderinc:
## tile_k its tile's corner in whole base steps from the scene frame's
## origin, read back from the node's transform; tiles_s the frame's metres a
## base step),
## emulated here in float32 (drawn):
##
## - rects: every built level 0-2 tile's ground mesh, as drawn, spans its
##   rectangle in the frame now (x, within 2 base steps and 1 mm); fails with
##   fewer than 20 tiles checked.
## - unknown_cover: the unknown surface (EarthLoader's class doc) where the
##   source has no cell, and only there.
## - nodes_placed: every node of every tile and of the unknown surface at its
##   tile's corner in the frame now (WorldLoader.tile_xform of its address,
##   meta TILE_AT), bit for bit: what culling and collision see; a drawn one's
##   tile_k its tile's corner in whole base steps (EarthLoader.steps_to).
##
## `fail` is the test's own failure callable (one String). The loader is
## untyped where these read what WorldLoader and EarthLoader name (tiles_s,
## steps_to, tile_xform), so the checks parse against any loader.

## The meta a node keeps its tile's address in, and its own transform after
## its tile corner's (WorldLoader.TILE_AT, TILE_LOCAL).
const TILE_AT := &"tile_at"
const TILE_LOCAL := &"tile_local"


## The tile corner the GPU reads for `node` (tile.gdshaderinc tile_k: its
## model matrix's origin over tiles_s, rounded to a multiple of 2^13 base
## steps; the origin float32 as the GPU is given it), NAN for a node not
## drawn.
static func tile_k(node: Node, l: Variant) -> Vector3:
	if not node is GeometryInstance3D:
		return Vector3(NAN, NAN, NAN)
	var o: Vector3 = (node as Node3D).global_transform.origin
	var s: Vector3 = l.tiles_s
	return Vector3(roundf(o.x / s.x / 8192.0) * 8192.0, 0.0, roundf(o.z / s.z / 8192.0) * 8192.0)


## Where the GPU draws `node`'s own point `v` (the tile shader's line,
## float32 as there: Vector3 arithmetic is float32).
static func drawn(l: Variant, node: Node, v: Vector3) -> Vector3:
	var s: Vector3 = l.tiles_s
	return (v + tile_k(node, l)) * s


static func built(l: EarthLoader) -> Dictionary:
	var by := {}
	for key: String in l.tiles:
		var t: Dictionary = l.tiles[key]
		if t.state == "built" and t.level <= 2:
			by[t.addr] = t
	return by


## Points of tile t's ground and water meshes as drawn (drawn: the scene,
## float32), or of its level-0 ground collision faces in its tile's frame
## moved by its corner's whole base steps (float32: exact on the grid lines),
## for which `on` holds, as a set.
static func points(l: Variant, t: Dictionary, collision: bool, on: Callable) -> Dictionary:
	var set := {}
	for node: Node in t.nodes:
		var verts := PackedVector3Array()
		if collision and node is CollisionShape3D and node.get_parent() == l.ground:
			var k: Vector3 = l.steps_to(node.get_meta(TILE_AT))
			for f in (node as CollisionShape3D).shape.get_faces():
				verts.append(f + k)
		elif not collision and node is MeshInstance3D and str(node.get_meta("kind", "")) in ["ground", "water"]:
			var mesh := (node as MeshInstance3D).mesh as ArrayMesh
			for s in mesh.get_surface_count():
				for v: Vector3 in mesh.surface_get_arrays(s)[Mesh.ARRAY_VERTEX]:
					verts.append(drawn(l, node, v))
		for v in verts:
			if on.call(v):
				set[v] = true
	return set


## The shared side of tile `t` and its neighbour along `axis` (0: east, 2:
## south) as each gives it: drawn (the scene, float32: (side + k) * s) or in
## whole base steps (collision: side + k).
static func side_line(l: Variant, t: Dictionary, axis: int, collision: bool) -> float:
	var a: Vector3i = t.addr
	var v := Vector3.ZERO
	v[axis] = float(int(EarthFrame.SIDE_CELLS[a.x] * EarthFrame.CELL_STEPS))
	var k: Vector3 = l.steps_to(a)
	var s: Vector3 = l.tiles_s
	return (v + k)[axis] if collision else ((v + k) * s)[axis]


static func rects(l: Variant, tag: String, fail: Callable) -> Dictionary:
	var worst := 0.0
	var checked := 0
	for key: String in l.tiles:
		var t: Dictionary = l.tiles[key]
		if t.state != "built" or t.level > 2:
			continue
		var tol: float = 2.0 * float(l.tiles_s.x) + 0.001
		for node: Node in t.nodes:
			if node is MeshInstance3D and str(node.get_meta("kind", "")) == "ground":
				var own := (node as MeshInstance3D).mesh.get_aabb()
				var box := AABB(drawn(l, node, own.position), Vector3.ZERO).expand(drawn(l, node, own.end))
				var r: Array = t.rect
				var off := maxf(absf(box.position.x - float(r[0])), absf(box.end.x - float(r[2])))
				worst = maxf(worst, off)
				checked += 1
				if off > tol:
					fail.call("%s: %s's ground spans x %.4f to %.4f, its rectangle %.4f to %.4f in the frame now (%.4f off, tolerance %.4f)" % [tag, key, box.position.x, box.end.x, r[0], r[2], off, tol])
	if checked < 20:
		fail.call("%s: only %d tiles' ground checked against their rectangle" % [tag, checked])
	return {"checked": checked, "worst_off_m": worst}


## The halving grid's cell lines (PHP-252): for each cell (col, row)
## given, at its rectangle's corners and side middles in the loader's frame
## (rect_of: the lattice arithmetic the tiles are placed by), exactly on the
## lines (64-bit floats) and 1 cm inside and outside, the frame's own lattice
## (cell_of: its latitude and longitude there) puts the point in the grid
## cell the lines say (a line belongs to the cell east and north of it), and
## the loader's own cell there (cell_at: the source's cells) is that cell's
## grid id where the source has it, "" where not. Returns the points checked.
static func cell_lines(l: EarthLoader, cells: Array, tag: String, fail: Callable) -> int:
	var n := 0
	for c: Vector2i in cells:
		var r := l.frame.rect_of(2, c.x, c.y)
		var x0: float = r[0]
		var zn: float = r[1]
		var x1: float = r[2]
		var zs: float = r[3]
		var mx := (x0 + x1) * 0.5
		var mz := (zn + zs) * 0.5
		# [x, z, columns east, rows north] of the cell the point is in.
		var cases := [[x0, zs, 0, 0], [x0, mz, 0, 0], [mx, zs, 0, 0], [x1, mz, 1, 0], [mx, zn, 0, 1], [x1, zn, 1, 1],
			[x0 + 0.01, zs - 0.01, 0, 0], [x1 - 0.01, zn + 0.01, 0, 0], [x0 - 0.01, mz, -1, 0], [mx, zs + 0.01, 0, -1],
			[x1 + 0.01, mz, 1, 0], [mx, zn - 0.01, 0, 1]]
		for k: Array in cases:
			var want := Vector2i(posmod(c.x + int(k[2]), EarthFrame.COLS), c.y + int(k[3]))
			var id := EarthFrame.cell_id(want.x, want.y)
			var put := l.frame.cell_of(k[0], k[1])
			var own := l.cell_at(k[0], k[1])
			var full := l.source.cell_kind(want.x, want.y) == "full"
			n += 1
			if put != want or own != (id if full else ""):
				fail.call("%s: cell %s, point (%.4f, %.4f) of the frame at %.6f, %.6f: the grid's lines put it in %s, the frame's lattice in %s, the loader's cell is \"%s\" (the source has it: %s)" % [
					tag, EarthFrame.cell_id(c.x, c.y), k[0], k[1], l.frame.lat, l.frame.lon, id, EarthFrame.cell_id(put.x, put.y), own, full])
	return n


## The unknown surface round `at` (frame): on a grid every `grid_m` out to
## `reach` (off the round numbers, as a point on a line is inside both
## rectangles), a point in a cell the source has none for is under exactly
## one unknown quad, a point in a cell it has under none. A tile's ground
## and water lie only in the cells it was built for (its buildings and decks
## may reach over a neighbouring cell, as at level 2), so a shown far tile
## over the point changes nothing. Returns the points checked, how many
## were unknown and how many of those lay inside a shown level-3 tile's
## rectangle (in_level3_block) and inside a shown level-4 tile's
## (in_level4_block).
static func unknown_cover(l: EarthLoader, at: Vector2, reach: float, grid_m: float, tag: String, fail: Callable) -> Dictionary:
	var rects := l.unknown_quads.keys().map(func(key: String) -> Array: return l.unknown_rect(key))
	var far := {3: [], 4: []}
	for t: Dictionary in l.tiles.values():
		if t.shown and t.level >= 3:
			far[t.level].append(t)
	var out := {"checked": 0, "unknown": 0, "in_level3_block": 0, "in_level4_block": 0, "quads": rects.size(), "wrong": 0}
	var g := -reach
	while g <= reach:
		var h := -reach
		while h <= reach:
			var p := at + Vector2(g + 7.31, h + 3.17)
			h += grid_m
			if p.distance_to(at) >= reach:
				continue
			var c := l.frame.cell_of(p.x, p.y)
			var full := l.source.cell_kind(c.x, c.y) == "full"
			var in_3: bool = not full and far[3].any(func(t: Dictionary) -> bool: return WorldLoader._inside(t.rect, p.x, p.y))
			var in_4: bool = not full and far[4].any(func(t: Dictionary) -> bool: return WorldLoader._inside(t.rect, p.x, p.y))
			var in_far := in_3 or in_4
			var under := rects.filter(func(r: Array) -> bool: return p.x >= float(r[0]) and p.x <= float(r[2]) and p.y >= float(r[1]) and p.y <= float(r[3])).size()
			out.checked += 1
			out.unknown += 0 if full else 1
			out.in_level3_block += 1 if in_3 else 0
			out.in_level4_block += 1 if in_4 else 0
			if under != (0 if full else 1):
				out.wrong += 1
				if out.wrong <= 10:
					fail.call("%s: at %s (cell %s, %s), %d unknown quads over it, not %d" % [tag, p, EarthFrame.cell_id(c.x, c.y), "the source has it" if full else "the source has none, in a shown far tile's block" if in_far else "the source has none", under, 0 if full else 1])
		g += grid_m
	return out


## The unknown quads where they are drawn: every quad's rectangle (its mesh
## as drawn: what the shader draws) against the cells its key names, those
## cells' corners taken from their latitude and longitude into the frame now
## (EarthFrame.to_frame, not the whole-step arithmetic the loader placed them
## by), within 1 cm. Returns the quads checked.
static func quads_placed(l: EarthLoader, tag: String, fail: Callable) -> int:
	var n := 0
	var bad := 0
	for key: String in l.unknown_quads:
		var quad: MeshInstance3D = l.unknown_quads[key]
		var p := key.split("/")
		var side: float = EarthFrame.SIDE_CELLS[int(p[0])]
		var row := int(p[1])
		# The halving grid's cells (EarthFrame.CELL_DEG a side, rows from 90° S,
		# columns from 180° W).
		var d := EarthFrame.CELL_DEG
		var west := l.frame.to_frame((row * side) * d - 90.0, (int(p[2]) * side) * d - 180.0)
		var east := l.frame.to_frame((row * side) * d - 90.0, ((int(p[3]) + 1) * side) * d - 180.0)
		var north := l.frame.to_frame(((row + 1) * side) * d - 90.0, (int(p[2]) * side) * d - 180.0)
		var want := Rect2(Vector2(west.x, north.y), Vector2(east.x - west.x, west.y - north.y))
		var own := quad.mesh.get_aabb()
		var a := drawn(l, quad, own.position)
		var b := drawn(l, quad, own.end)
		var got := Rect2(Vector2(a.x, a.z), Vector2(b.x - a.x, b.z - a.z))
		n += 1
		if absf(got.position.x - want.position.x) > 0.01 or absf(got.position.y - want.position.y) > 0.01 or absf(got.end.x - want.end.x) > 0.01 or absf(got.end.y - want.end.y) > 0.01:
			bad += 1
			if bad <= 5:
				fail.call("%s: unknown quad %s stands over %s, its cells are over %s in the frame now" % [tag, key, got, want])
	return n


## Every drawn or colliding node of the tiles (their MeshInstance3D nodes,
## the collision shapes of their bodies) and every other node under the
## loader with a tile address (the unknown quads; found in the tree, not by
## the loader's list): its transform is tile_xform of its address (meta
## TILE_AT) and its own (meta TILE_LOCAL), as the last switch must have set
## it, and a drawn one's tile_k is its tile's corner in whole base steps now
## (EarthLoader.steps_to). A node without its address fails. Returns the
## nodes checked; none checked fails (it tested nothing).
static func nodes_placed(l: Variant, tag: String, fail: Callable) -> int:
	var nodes: Array = []
	for key: String in l.tiles:
		for node: Variant in l.tiles[key].nodes:
			if is_instance_valid(node):
				nodes.append(node)
	# The extras found in the tree, not taken from the loader's own list
	# (_tile_extras: a node left off it is the fault looked for): every node
	# under the loader with a tile address that is no tile's.
	var of_tiles := {}
	for node: Node in nodes:
		of_tiles[node.get_instance_id()] = true
		for child: Node in node.find_children("*", "", true, false):
			of_tiles[child.get_instance_id()] = true
	var extras: Array = (l as Node).find_children("*", "Node3D", true, false).filter(func(n: Node) -> bool:
		return n.has_meta(TILE_AT) and not of_tiles.has(n.get_instance_id()))
	var n := 0
	var bad := 0
	var kinds := {}
	while not nodes.is_empty() or not extras.is_empty():
		var extra := nodes.is_empty()
		var node: Node = extras.pop_back() if extra else nodes.pop_back()
		if node is StaticBody3D:
			nodes.append_array(node.get_children())
			continue
		if not (node is MeshInstance3D or node is CollisionShape3D):
			continue
		var what := "%s %s" % ["extra" if extra else "tile node", node.name]
		if not node.has_meta(TILE_AT):
			bad += 1
			if bad <= 5:
				fail.call("%s: %s has no tile address" % [tag, what])
			continue
		n += 1
		var kind := "%s %s" % ["extra" if extra else "tile", node.get_class()]
		kinds[kind] = int(kinds.get(kind, 0)) + 1
		var addr: Vector3i = node.get_meta(TILE_AT)
		var local: Transform3D = node.get_meta(TILE_LOCAL) if node.has_meta(TILE_LOCAL) else Transform3D.IDENTITY
		var want: Transform3D = l.tile_xform(addr) * local
		if (node as Node3D).transform != want:
			bad += 1
			if bad <= 5:
				fail.call("%s: %s stands at %s, its tile %s's corner is at %s in the frame now (s %s)" % [tag, what, (node as Node3D).transform.origin, addr, want.origin, l.tiles_s])
		if node is MeshInstance3D and tile_k(node, l) != l.steps_to(addr):
			bad += 1
			if bad <= 5:
				fail.call("%s: %s is drawn with tile_k %s, its tile %s's corner is %s base steps from the origin now" % [tag, what, tile_k(node, l), addr, l.steps_to(addr)])
	if n == 0:
		fail.call("%s: no node of a tile or the unknown surface to check" % tag)
	return n


## Outside the places the world goes on: 50 m outside each outer side of
## every cell given (a place's cells; `all_cells` every place's), the
## loader's edge_distance is not the place's but the world's edge, the built
## band's nearer line (84° N or S), worked out here from the point's latitude
## (degrees to the line times the frame's metres a degree north,
## EarthFrame.metres_per_degree), within 0.1 %. Returns the points checked.
static func edge_outside(l: EarthLoader, cells: Array, all_cells: Array, tag: String, fail: Callable) -> int:
	var n := 0
	var bad := 0
	for c: Vector2i in cells:
		var r := l.frame.rect_of(2, c.x, c.y)
		var mx := (float(r[0]) + float(r[2])) * 0.5
		var mz := (float(r[1]) + float(r[3])) * 0.5
		for s: Array in [[Vector2i(-1, 0), Vector2(float(r[0]) - 50.0, mz)], [Vector2i(1, 0), Vector2(float(r[2]) + 50.0, mz)],
				[Vector2i(0, 1), Vector2(mx, float(r[1]) - 50.0)], [Vector2i(0, -1), Vector2(mx, float(r[3]) + 50.0)]]:
			var beyond: Vector2i = c + s[0]
			if beyond in all_cells:
				continue
			var q: Vector2 = s[1]
			var lat: float = l.lat_lon_at(Vector3(q.x, 0.0, q.y)).lat
			var want := (84.0 - absf(lat)) * EarthFrame.metres_per_degree(l.frame.lat)[1]
			var got := l.edge_distance(q.x, q.y)
			n += 1
			if absf(got - want) > 0.001 * want:
				bad += 1
				if bad <= 5:
					fail.call("%s: 50 m outside cell %s at %s (%.6f°) the loader says %.2f m to the world's edge, want %.2f m (84° %s): a place's outline is not the world's edge" % [tag, EarthFrame.cell_id(c.x, c.y), q, lat, got, want, "N" if lat >= 0.0 else "S"])
	return n
