extends RefCounted
## What a test takes from the built world itself, by general rules, so that
## no test carries one place's coordinates: the level-0 ring moved to a
## point, the buildings built (their hulls) with their size and height, the
## edge walls missing.
##   `const Place := preload("res://tests/support/place.gd")`


## Moves the loader's focus to `at` and waits (at most `seconds`, real time)
## for its level-0 ring to be built and in the physics world. Whether it was.
static func ring_at(tree: SceneTree, loader: WorldLoader, at: Vector2, seconds := 30.0) -> bool:
	loader.focus = at
	loader._update()
	var until := Time.get_ticks_msec() + int(seconds * 1000.0)
	while Time.get_ticks_msec() < until:
		if loader.ring_ready(at):
			for k in 5:
				await tree.physics_frame
			return true
		await tree.process_frame
	return false


## Every building built so far, from the level-0 tiles' building hulls
## (each a convex hull, one per building or part, a CollisionShape3D of kind
## "buildings" under the loader's records): {quarter, rings (its plan hull),
## center, lo, hi, radius, area, base, height}, scene frame.
static func buildings(loader: WorldLoader) -> Array:
	var found := []
	for q: Dictionary in loader.quarters:
		for n: Variant in q.l0.nodes:
			if not is_instance_valid(n) or not n is StaticBody3D:
				continue
			for c: Node in (n as Node).get_children():
				if not c is CollisionShape3D or str(c.get_meta("kind", "")) != "buildings" or not (c as CollisionShape3D).shape is ConvexPolygonShape3D:
					continue
				var xf := (c as CollisionShape3D).global_transform
				var plan := PackedVector2Array()
				var y0 := INF
				var y1 := -INF
				for p: Vector3 in ((c as CollisionShape3D).shape as ConvexPolygonShape3D).points:
					var w := xf * p
					plan.append(Vector2(w.x, w.z))
					y0 = minf(y0, w.y)
					y1 = maxf(y1, w.y)
				var ring := Geometry2D.convex_hull(plan)
				var lo := Vector2(INF, INF)
				var hi := Vector2(-INF, -INF)
				for p in ring:
					lo = lo.min(p)
					hi = hi.max(p)
				found.append({"quarter": q.name, "rings": [ring], "center": (lo + hi) / 2.0, "lo": lo, "hi": hi, "radius": (hi - lo).length() / 2.0,
					"area": ring_area(ring), "base": y0, "height": y1 - y0})
	return found


static func ring_area(ring: PackedVector2Array) -> float:
	var s := 0.0
	for k in ring.size():
		s += ring[k].cross(ring[(k + 1) % ring.size()])
	return absf(s) / 2.0


static func footprint_area(rings: Array) -> float:
	var a := ring_area(rings[0])
	for h in range(1, rings.size()):
		a -= ring_area(rings[h])
	return a


## The building with the largest `key` ("height" or "area"), leaving out
## those in `besides` (by centre); {} when none.
static func most(all: Array, key: String, besides: Array = []) -> Dictionary:
	var best := {}
	for b: Dictionary in all:
		if besides.any(func(o: Dictionary) -> bool: return (o.center as Vector2).is_equal_approx(b.center)):
			continue
		if best.is_empty() or float(b[key]) > float(best[key]):
			best = b
	return best


## The level-0 tiles with ground or water collision in the world on the
## outer edge of the data (a side of their rectangle on an outer side of their
## cell, WorldLoader._outer_of) while that side's wall is not in the world:
## "<tile> side <n> (<what collides>)". There a player or car could leave the
## data. Water counts as ground does: a coast tile's side may be all water,
## and its wall stands there all the same (WorldLoader._edge_heights). For a
## check every physics frame while a place loads and plays.
static func edge_wall_gaps(loader: WorldLoader) -> Array:
	var gaps := []
	for q: Dictionary in loader.quarters:
		var t: Dictionary = q.l0
		var kinds := []
		for n: Variant in t.nodes:
			if not is_instance_valid(n) or not n is CollisionShape3D or not (n as Node).is_inside_tree():
				continue
			var body := (n as Node).get_parent()
			var kind := "ground" if body == loader.ground else "water" if body == loader.water else ""
			if kind != "" and not kind in kinds:
				kinds.append(kind)
		if kinds.is_empty():
			continue
		for pair: Array in loader._outer_of(t):
			# The wall's node name as the loader set it (a grid id's slashes made
			# underscores: a node name holds no "/").
			if loader.edges.get_node_or_null(("Edge_%s_%d" % [t.id, pair[0]]).validate_node_name()) == null:
				gaps.append("%s side %d (%s)" % [t.id, pair[0], " and ".join(kinds)])
	return gaps
