extends RefCounted
## Watches main.gd's parked cars (main.cars, the one driven left out) every
## physics tick from the tick `watch` is called on, for the fault of a car
## put down in the air:
## - first seen: on the first tick a car is in the list, its origin (the
##   chassis frame, at the surface when it rests) is no more than ABOVE_M
##   above the surface under it (WorldLoader.top_height from just above it:
##   the ground, a deck, or a building's or barrier's top, whatever its
##   wheels can stand on). The game parks a car 0.5 m above the ground under
##   its spot (main.gd _park_cars). Where nothing is under it then (its
##   ground let go in the frame it was parked: from above the loader loads
##   round the view, and a parked car stays frozen, unmoved, over its
##   unbuilt quarter), it is judged at that first position on the first
##   tick something is built under it again; moved before that, it fails.
## - every tick: it never moves up or down faster than SETTLE_MPS (settling
##   onto its wheels from 0.5 m up gives sqrt(2 g 0.5) = 3.1 m/s).
## Its height is not judged after the first tick: where a car tips over
## after it is parked (measured on a real world, 2026-11-26: one on its roof,
## its origin 1.42 m above the ground; one on its side, 0.9 to 1.0 m) its
## origin rests that far above the ground, a fault of its own, not one of
## parking; and where its quarter is no longer loaded nothing is under it.
## Neither the first sight nor the speed needs that: every car seen is
## judged once, every car-tick for its speed.
## `problems` lists what broke (each kind once per car), `report` the counts.
##
##   var cars := ParkedCars.new(); cars.watch(tree, main) ... cars.stop(); cars.problems

const ABOVE_M := 1.0
const SETTLE_MPS := 4.0

var problems := PackedStringArray()
## Cars seen (each judged on its first tick), car-ticks judged for speed.
var cars_seen := 0
## Of those, judged at their first position (all, or `unjudged` fails).
var first_judged := 0
var speed_ticks := 0
var most_above_first := -INF
var fastest := 0.0
var _tree: SceneTree
var _main: Node
var _said := {}
var _seen := {}
## Cars first seen over nothing: instance id -> {car, at}.
var _waiting := {}


func watch(tree: SceneTree, main: Node) -> void:
	_tree = tree
	_main = main
	tree.physics_frame.connect(_tick)


func stop() -> void:
	if _tree.physics_frame.is_connected(_tick):
		_tree.physics_frame.disconnect(_tick)


func report() -> Dictionary:
	return {"cars_seen": cars_seen, "first_judged": first_judged, "first_waited": _first_waited, "speed_ticks": speed_ticks, "most_above_first_m": most_above_first, "fastest_mps": fastest, "problems": problems}


## Cars seen whose first position nothing has been built under yet.
func unjudged() -> int:
	return _waiting.size()


var _first_waited := 0


func _first(car: Car, at: Vector3, loader: WorldLoader) -> bool:
	var under := loader.top_height(at, at.y + 1.0)
	if is_nan(under):
		return false
	first_judged += 1
	most_above_first = maxf(most_above_first, at.y - under)
	if at.y - under > ABOVE_M:
		_once(car, "first", "%s first seen at (%.2f, %.2f, %.2f), %.1f m above the surface under it (judged at physics frame %d; at most %.1f m)" % [car.name, at.x, at.y, at.z, at.y - under, Engine.get_physics_frames(), ABOVE_M])
	return true


func _once(car: Node, kind: String, text: String) -> void:
	var key := "%d %s" % [car.get_instance_id(), kind]
	if not _said.has(key):
		_said[key] = true
		problems.append(text)
		print("PARKED CARS: " + text)


func _tick() -> void:
	var loader: WorldLoader = _main.get("loader")
	if loader == null or not loader.is_inside_tree():
		return
	for car: Car in _main.get("cars"):
		if not is_instance_valid(car) or car.is_queued_for_deletion() or car == _main.get("driving"):
			continue
		var p := car.body.global_position
		var id := car.get_instance_id()
		if not _seen.has(id):
			_seen[id] = true
			cars_seen += 1
			if not _first(car, p, loader):
				_waiting[id] = {"car": car, "at": p}
				_first_waited += 1
		elif _waiting.has(id):
			var at: Vector3 = _waiting[id].at
			if p.distance_to(at) > 0.05:
				_waiting.erase(id)
				_once(car, "first", "%s first seen at (%.2f, %.2f, %.2f) over nothing built, then moved to (%.2f, %.2f, %.2f) before anything was built under it" % [car.name, at.x, at.y, at.z, p.x, p.y, p.z])
			elif _first(car, at, loader):
				_waiting.erase(id)
		var vy := car.body.linear_velocity.y
		speed_ticks += 1
		fastest = maxf(fastest, absf(vy))
		if absf(vy) > SETTLE_MPS:
			_once(car, "speed", "%s at (%.2f, %.2f, %.2f) moving %.2f m/s %s at physics frame %d (settling on its wheels: at most %.1f m/s)" % [car.name, p.x, p.y, p.z, absf(vy), "down" if vy < 0.0 else "up", Engine.get_physics_frames(), SETTLE_MPS])
