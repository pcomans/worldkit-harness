extends RefCounted
## The cars carried by a re-base switch's map (WorldLoader._carry_movers, the
## loader's own movers step), shared by rebase_test (a place) and
## earth_source_test (an Earth scale change): a RaycastCar and a WheeledCar
## parked in MOVES_WITH_FRAME, each with its safe point (where a reset puts
## it) away from it; after the loader carries its movers by `carry`, every
## position a car owns (the chassis, the wheels, the joints between them, the
## safe point) is `carry` of where it was, bit for bit. `fail` is the test's
## own failure callable; returns the positions compared and how many were off.


static func check(root: Node, loader: WorldLoader, carry: Callable, chassis: Array, safes: Array, tag: String, fail: Callable) -> Dictionary:
	var cars: Array[Car] = [RaycastCar.new(), WheeledCar.new()]
	var owned := []
	for k in cars.size():
		var car := cars[k]
		car.name = "CarryCheck%d" % k
		root.add_child(car)
		if not car.is_inside_tree() or not loader.is_inside_tree():
			fail.call("%s: the cars or the loader are not in the scene tree: nothing can be carried, tested nothing" % tag)
			for c in cars:
				c.free()
			return {"compared": 0, "off": -1}
		car.add_to_group(WorldLoader.MOVES_WITH_FRAME)
		car.place(Transform3D(Basis(Vector3.UP, 0.7 + k), chassis[k]))
		car.safe = Transform3D(Basis(Vector3.UP, 0.3), safes[k])
		for b: Node3D in car.frame_bodies():
			owned.append([str(b.name), b, b.global_position])
		for j: Variant in car.get("_joints") if car.get("_joints") != null else []:
			owned.append([str((j as Node3D).name), j, (j as Node3D).global_position])
		owned.append(["%s's safe point" % car.name, car, car.safe.origin])
	loader._carry_movers(carry)
	var off := []
	for o: Array in owned:
		var now: Vector3 = (o[1] as Car).safe.origin if o[0].ends_with("safe point") else (o[1] as Node3D).global_position
		var want: Vector3 = carry.call(o[2])
		if now != want:
			off.append("%s: %s -> %s, want %s" % [o[0], o[2], now, want])
	for car in cars:
		root.remove_child(car)
		car.free()
	if not off.is_empty():
		fail.call("%s: %d of %d positions the cars own not carried by the map bit for bit: %s" % [tag, off.size(), owned.size(), off.slice(0, 4)])
	return {"compared": owned.size(), "off": off.size()}
