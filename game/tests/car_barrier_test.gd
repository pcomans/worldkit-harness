extends SceneTree
## Cars against thin barriers, headless, no place and no tileset:
##   Godot --headless --fixed-fps 60 --path game --script res://tests/car_barrier_test.gd
## Flat ground built here, and barriers as a level-0 tile of the world tree
## carries them: one box per segment of a barrier line by the writer's rule
## (pipeline/lib/tile-meshes.mjs barrierBoxes: sheared so its ends and sides
## stay vertical, run on half its thickness past each end; _boxes here), each
## box's eight corners a ConvexPolygonShape3D in a StaticBody3D on the world
## layer, as TilesLoader stands a tile's barrier hulls: a straight
## fence (FENCE), a straight hedge (HEDGE) and a fence turning 90 degrees
## (CORNER), each line in 5 m segments, its boxes overlapping at the joints
## as in the game. Both cars (raycast suspension, rigid wheels) are settled
## on their wheels, then set going at 0.5, 1 and 1.5 times their TOP_MPS
## with full throttle and the wheel straight, RUNUP_M of flat ground short
## of the barrier: at the straight barriers at 90, 45 and 15 degrees to the
## line from both sides, and into the corner's inner side along its
## bisector. Every run must: settle on four wheels; reach the barrier (its
## hulls' part under the barrier's top at a box's near face) within
## RUN_TICKS of setting off, at IMPACT_SHARE of its speed or more on the
## tick before; then, on every physics tick for AFTER_TICKS: keep the centre
## of its lower hull off the barrier's far side, and keep no part of its
## hulls more than SLOP_UNDER_TOP_M under the barrier's top more than half
## the box and PAST_SLOP_M past the line on the far side for more than
## OVERLAP_TICKS ticks in a row (a tick or two of overlap while the solver
## pushes the car back out is contact, not a fault). A run that does not
## get there at speed fails; nothing is skipped. Prints one line per run
## with its impact and its worst overlap (how far its hulls got past the
## far face, and for how many ticks in a row). Sections:
## `build`, `fence`, `hedge`, `corner`. Exit 1 when a check fails, a script
## error happens or a section does not run (tests/support/test_run.gd).

const TestRun := preload("res://tests/support/test_run.gd")

## The barriers, as a tile's barrier lines: {kind, height, thickness, points}.
## The thinnest collision box seen in the data is 0.09 m.
const FENCE := {"kind": "fence", "height": 1.7, "thickness": 0.09}
## The pipeline's default hedge (pipeline/lib/classify.mjs, BARRIER_CLASSES).
const HEDGE := {"kind": "hedge", "height": 1.2, "thickness": 0.8}
const SEGMENT_M := 5.0
## The straight barriers run along +x from STRAIGHT_FROM_X to STRAIGHT_TO_X
## (a car glancing off at 15 degrees slides on along +x), aimed at the
## middle of the segment from 0 to SEGMENT_M.
const STRAIGHT_FROM_X := -50.0
const STRAIGHT_TO_X := 300.0
## The corner fence's legs: from (-CORNER_LEG_M, 0) to the corner, then to
## (0, -CORNER_LEG_M) (plan x, z about the corner); its inner side is x < 0, z < 0.
const CORNER_LEG_M := 60.0
## Where each barrier stands, far enough apart that a car meets only its own.
const FENCE_AT := Vector3(0.0, 0.0, 0.0)
const HEDGE_AT := Vector3(0.0, 0.0, 400.0)
const CORNER_AT := Vector3(0.0, 0.0, -400.0)
## Clear flat run, along the heading, from the car's hulls to the barrier's
## near face (at least: measured against the barrier lines' full planes).
const RUNUP_M := 10.0
const SETTLE_TICKS := 120
## From setting off: the barrier must be reached within this many ticks.
const RUN_TICKS := 120
## Ticks judged after the car reaches the barrier.
const AFTER_TICKS := 90
const IMPACT_SHARE := 0.85
const SLOP_UNDER_TOP_M := 0.1
const PAST_SLOP_M := 0.15
const OVERLAP_TICKS := 2
## How far either side of its line a segment's measure reaches; a segment
## whose line is more than half of it from the car's centre is not measured
## (a car's hulls lie within 2.5 m of their centre, a box's half thickness
## is under 0.5 m).
const STRIP_M := 6.0
const SPEED_SHARES := [0.5, 1.0, 1.5]
const ANGLES := [90.0, 45.0, 15.0]

var failures: PackedStringArray = []
var run: TestRun
## Planned runs, and the runs that reached their verdict.
var planned := 0
var judged := 0
## The worst overlap of all runs: {depth, ticks, run}.
var worst := {"depth": -INF, "ticks": 0, "run": ""}


func _initialize() -> void:
	run = TestRun.start("car_barrier_test", ["build", "fence", "hedge", "corner"], self, func() -> PackedStringArray: return failures, 600.0) as TestRun
	run.main(_run)


func _run() -> void:
	var ground := StaticBody3D.new()
	ground.collision_layer = WorldLoader.WORLD_LAYER
	ground.collision_mask = 0
	var box := BoxShape3D.new()
	box.size = Vector3(2000.0, 2.0, 2000.0)
	var collision := CollisionShape3D.new()
	collision.shape = box
	collision.position = Vector3(100.0, -1.0, 0.0)
	ground.add_child(collision)
	root.add_child(ground)
	var lines := [_line(FENCE, _straight(FENCE_AT)), _line(HEDGE, _straight(HEDGE_AT)), _line(FENCE, _corner(CORNER_AT))]
	var body := StaticBody3D.new()
	body.collision_layer = WorldLoader.WORLD_LAYER
	body.collision_mask = 0
	for corners: PackedVector3Array in _boxes(lines):
		var hull := ConvexPolygonShape3D.new()
		hull.points = corners
		var shape := CollisionShape3D.new()
		shape.shape = hull
		shape.set_meta("kind", "barriers")
		body.add_child(shape)
	root.add_child(body)
	var boxes := 0
	for line: Dictionary in lines:
		boxes += (line.points as PackedVector3Array).size() - 1
	var shapes := body.get_children().filter(func(c: Node) -> bool: return c is CollisionShape3D).size() if body != null else 0
	if shapes != boxes:
		failures.append("build: %d collision shapes for %d barrier boxes" % [shapes, boxes])
	run.done("build")
	await physics_frame
	for kind: String in ["raycast", "wheeled"]:
		for share: float in SPEED_SHARES:
			for angle: float in ANGLES:
				for side: String in ["A", "B"]:
					planned += 2
					await _drive(kind, "fence", FENCE, FENCE_AT, _straight_segments(FENCE_AT), _heading(angle, side), share, "%.0f deg to the line from side %s" % [angle, side])
					await _drive(kind, "hedge", HEDGE, HEDGE_AT, _straight_segments(HEDGE_AT), _heading(angle, side), share, "%.0f deg to the line from side %s" % [angle, side])
			planned += 1
			await _drive(kind, "corner", FENCE, CORNER_AT, _corner_segments(CORNER_AT), Vector3(1.0, 0.0, 1.0).normalized(), share, "into the inner corner")
	if judged != planned:
		failures.append("%d of %d runs reached a verdict" % [judged, planned])
	print("worst overlap of %d runs: %s" % [judged, "%.3f m past the far face, %d ticks in a row (%s)" % [worst.depth, worst.ticks, worst.run] if worst.depth > -INF else "none past the far face"])
	for section in ["fence", "hedge", "corner"]:
		run.done(section)


## The barrier lines' boxes, each its eight corners (the writer's rule,
## pipeline/lib/tile-meshes.mjs barrierBoxes): per segment from a to c, the
## unit box under the transform whose columns are the segment run on by the
## thickness, straight up by the height, across by the thickness, about the
## segment's middle lifted half the height. A segment under a centimetre in
## plan stands none.
static func _boxes(lines: Array) -> Array:
	var out := []
	for line: Dictionary in lines:
		var points: PackedVector3Array = line.points
		for k in points.size() - 1:
			var a := points[k]
			var c := points[k + 1]
			var along := c - a
			var length := along.length()
			if Vector2(along.x, along.z).length() < 0.01:
				continue
			var across := Vector3(along.x, 0.0, along.z).normalized().cross(Vector3.UP).normalized()
			var t := Transform3D(Basis(along * ((length + float(line.thickness)) / length), Vector3.UP * float(line.height), across * float(line.thickness)), (a + c) * 0.5 + Vector3.UP * (float(line.height) * 0.5))
			var corners := PackedVector3Array()
			for x in [-0.5, 0.5]:
				for y in [-0.5, 0.5]:
					for z in [-0.5, 0.5]:
						corners.append(t * Vector3(x, y, z))
			out.append(corners)
	return out


func _line(spec: Dictionary, points: PackedVector3Array) -> Dictionary:
	return {"kind": spec.kind, "height": spec.height, "thickness": spec.thickness, "points": points}


func _straight(at: Vector3) -> PackedVector3Array:
	var points := PackedVector3Array()
	var x := STRAIGHT_FROM_X
	while x <= STRAIGHT_TO_X:
		points.append(at + Vector3(x, 0.0, 0.0))
		x += SEGMENT_M
	return points


func _corner(at: Vector3) -> PackedVector3Array:
	var points := PackedVector3Array()
	for k in range(int(CORNER_LEG_M / SEGMENT_M), 0, -1):
		points.append(at + Vector3(-k * SEGMENT_M, 0.0, 0.0))
	for k in int(CORNER_LEG_M / SEGMENT_M) + 1:
		points.append(at + Vector3(0.0, 0.0, -k * SEGMENT_M))
	return points


## A line's segments in plan: [{a, b}], as the boxes stand on them.
func _segments_of(points: PackedVector3Array) -> Array:
	var out := []
	for k in points.size() - 1:
		out.append({"a": Vector2(points[k].x, points[k].z), "b": Vector2(points[k + 1].x, points[k + 1].z)})
	return out


func _straight_segments(at: Vector3) -> Array:
	return _segments_of(_straight(at))


func _corner_segments(at: Vector3) -> Array:
	return _segments_of(_corner(at))


## Plan heading at `angle` degrees to a line along +x, from side A (z > 0,
## heading -z) or B (z < 0, heading +z), running on along +x.
func _heading(angle: float, side: String) -> Vector3:
	var r := deg_to_rad(angle)
	return Vector3(cos(r), 0.0, -sin(r) if side == "A" else sin(r)).normalized()


func _make_car(kind: String) -> Car:
	var car: Car = WheeledCar.new() if kind == "wheeled" else RaycastCar.new()
	root.add_child(car)
	return car


## The car's body as it collides: each chassis hull's points in the world
## (the first is the lower body).
static func _hulls(car: Car) -> Array[PackedVector3Array]:
	var out: Array[PackedVector3Array] = []
	for child in car.body.get_children():
		if child is CollisionShape3D and (child as CollisionShape3D).shape is ConvexPolygonShape3D:
			var xf := (child as CollisionShape3D).global_transform
			var points := PackedVector3Array()
			for v in ((child as CollisionShape3D).shape as ConvexPolygonShape3D).points:
				points.append(xf * v)
			out.append(points)
	return out


## The middle of the lower body's hull (its points' mean).
static func _centre(hulls: Array[PackedVector3Array]) -> Vector3:
	var sum := Vector3.ZERO
	for v in hulls[0]:
		sum += v
	return sum / float(hulls[0].size())


## The plan outline of each hull's part under `level` (y): the convex hull
## in plan of the hull points under the level and of the crossings of the
## level by the lines between them (the part of a convex hull under a plane
## is spanned by those). Empty where the part has no plan area.
static func _under(hulls: Array[PackedVector3Array], level: float) -> Array[PackedVector2Array]:
	var out: Array[PackedVector2Array] = []
	for points in hulls:
		var plan := PackedVector2Array()
		for i in points.size():
			var oi := points[i].y - level
			if oi <= 0.0:
				plan.append(Vector2(points[i].x, points[i].z))
			for j in range(i + 1, points.size()):
				var oj := points[j].y - level
				if oi * oj < 0.0:
					var x := points[i].lerp(points[j], oi / (oi - oj))
					plan.append(Vector2(x.x, x.z))
		var outline := Geometry2D.convex_hull(plan)
		if outline.size() > 3:
			outline.remove_at(outline.size() - 1)
			out.append(outline)
	return out


## How far the outlines (_under) reach past segment `seg`'s line towards
## `far` (a unit plan normal), within the segment's length run on by `ends`
## at both ends (the outlines cut to that strip across the line, so exact).
## -INF when no part of them is in the strip. With `ends` half the
## thickness, the strip of the segment's box as it stands
## (_boxes runs each box on by that much): whether the car
## touches the box; with 0, the line's own: how far through the line.
static func _past(outlines: Array[PackedVector2Array], seg: Dictionary, far: Vector2, ends: float) -> float:
	var a: Vector2 = seg.a
	var dir: Vector2 = (seg.b - a).normalized()
	var length: float = a.distance_to(seg.b)
	var strip := PackedVector2Array([a - dir * ends - far * STRIP_M, a + dir * (length + ends) - far * STRIP_M, a + dir * (length + ends) + far * STRIP_M, a - dir * ends + far * STRIP_M])
	var best := -INF
	for outline in outlines:
		for piece: PackedVector2Array in Geometry2D.intersect_polygons(outline, strip):
			for p in piece:
				best = maxf(best, (p - a).dot(far))
	return best


## The plan normal of `seg` pointing away from `from` (the side the car starts on).
static func _far(seg: Dictionary, from: Vector2) -> Vector2:
	var dir: Vector2 = (seg.b - seg.a).normalized()
	var n := Vector2(-dir.y, dir.x)
	return -n if (from - seg.a).dot(n) > 0.0 else n


## The farthest the hulls' part under the barrier's top stands towards its
## far side over all its segments' full lines (no length limit): how far
## short of the near face it is, as a plan distance along `heading`.
static func _gap(hulls: Array[PackedVector3Array], segments: Array, fars: Array, half: float, top: float, heading: Vector3) -> float:
	var gap := INF
	var h := Vector2(heading.x, heading.z)
	for k in segments.size():
		var seg: Dictionary = segments[k]
		var far: Vector2 = fars[k]
		var closing := h.dot(far)
		if closing <= 0.0:
			continue
		for points in hulls:
			for x in points:
				if x.y <= top:
					var s: float = (Vector2(x.x, x.z) - seg.a).dot(far)
					gap = minf(gap, (-half - s) / closing)
	return gap


## One run: `kind` at `share` of its TOP_MPS along `heading` at a barrier
## (`spec`, standing at `at` on `segments`), aimed at the barrier's aim point.
func _drive(kind: String, barrier: String, spec: Dictionary, at: Vector3, segments: Array, heading: Vector3, share: float, approach: String) -> void:
	var car := _make_car(kind)
	var top_mps: float = RaycastCar.TOP_MPS if kind == "raycast" else WheeledCar.TOP_MPS
	var speed := share * top_mps
	var what := "%s: %s at %.0f m/s, %s" % [barrier, kind, speed, approach]
	var aim := at + (Vector3(SEGMENT_M * 0.5, 0.0, 0.0) if barrier != "corner" else Vector3.ZERO)
	var half: float = spec.thickness * 0.5
	var top: float = at.y + float(spec.height)
	var basis := Basis.looking_at(heading, Vector3.UP)
	# Placed with the centre on the aim, then moved back so the hulls stand
	# RUNUP_M short of the near face along the heading.
	var start := aim - heading * (RUNUP_M + car.length_m)
	car.place(Transform3D(basis, start + Vector3.UP * 0.05))
	var from := Vector2(start.x, start.z)
	var fars := segments.map(func(seg: Dictionary) -> Vector2: return _far(seg, from))
	var gap := _gap(_hulls(car), segments, fars, half, top, heading)
	start -= heading * (RUNUP_M - gap)
	car.place(Transform3D(basis, start + Vector3.UP * 0.05))
	for i in SETTLE_TICKS:
		await physics_frame
	var settled_speed := car.body.linear_velocity.length()
	var wheels_down := car.grounded_wheels()
	if wheels_down != 4 or settled_speed > 0.05:
		failures.append("%s: did not settle on its wheels before setting off (%d wheels down, %.3f m/s, at %s)" % [what, wheels_down, settled_speed, _at(car.body.global_position)])
	car.occupied = true
	car.launch(speed)
	var impact := -1.0
	var contact_tick := -1
	var closest := INF
	var centre_past := ""
	var over_bound_ticks := 0
	var longest_over_bound := 0
	var deep := ""
	var overlap := {"depth": -INF, "ticks": 0, "run_depth": -INF, "run_ticks": 0}
	var tick := 0
	while (contact_tick < 0 and tick < RUN_TICKS) or (contact_tick >= 0 and tick - contact_tick < AFTER_TICKS):
		car.drive_input = 1.0
		car.set("steer_override", 0.0)
		var before := car.body.linear_velocity.length()
		await physics_frame
		tick += 1
		var hulls := _hulls(car)
		var centre := _centre(hulls)
		var c2 := Vector2(centre.x, centre.z)
		var under_top := _under(hulls, top)
		var under_slop := _under(hulls, top - SLOP_UNDER_TOP_M)
		var touch := -INF
		var past := -INF
		for k in segments.size():
			var seg: Dictionary = segments[k]
			var dir: Vector2 = (seg.b - seg.a).normalized()
			var t: float = (c2 - seg.a).dot(dir)
			var s: float = (c2 - seg.a).dot(fars[k] as Vector2)
			if centre_past == "" and s > 0.0 and t >= 0.0 and t <= (seg.a as Vector2).distance_to(seg.b):
				centre_past = "its centre %.2f m past the line at tick %d, at %s" % [s, tick, _at(centre)]
			var off := c2.distance_to(Geometry2D.get_closest_point_to_segment(c2, seg.a, seg.b))
			closest = minf(closest, off)
			# Segments out of the car's reach are left out (its outlines lie
			# within its half diagonal of its centre).
			if off > STRIP_M * 0.5:
				continue
			touch = maxf(touch, _past(under_top, seg, fars[k], half))
			past = maxf(past, _past(under_slop, seg, fars[k], 0.0))
		if contact_tick < 0 and touch >= -half:
			contact_tick = tick
			impact = before
		# The worst overlap: the deepest past the far face, and how many
		# ticks in a row the hulls stood past it then.
		if past > half:
			overlap.run_ticks += 1
			overlap.run_depth = maxf(overlap.run_depth, past - half)
		else:
			_end_overlap(overlap)
		if past > half + PAST_SLOP_M:
			over_bound_ticks += 1
			longest_over_bound = maxi(longest_over_bound, over_bound_ticks)
			if over_bound_ticks > OVERLAP_TICKS and deep == "":
				deep = "its hulls %.2f m past the line (over %.2f m: half the box and %.2f m) for %d ticks in a row, from tick %d, centre at %s" % [past, half + PAST_SLOP_M, PAST_SLOP_M, over_bound_ticks, tick - over_bound_ticks + 1, _at(centre)]
		else:
			over_bound_ticks = 0
	_end_overlap(overlap)
	var end := car.body.global_position
	car.queue_free()
	await physics_frame
	judged += 1
	if overlap.depth > worst.depth:
		worst = {"depth": overlap.depth, "ticks": overlap.ticks, "run": what}
	if contact_tick < 0:
		failures.append("%s: never reached the barrier in %d ticks (its centre %s, ended at %s): nothing tested" % [what, tick, "%.2f m from the line at the closest" % closest if tick > 0 else "never measured", _at(end)])
	elif impact < IMPACT_SHARE * speed:
		failures.append("%s: reached the barrier at tick %d at %.1f m/s, under %.0f %% of %.0f m/s: not the crash asked for" % [what, contact_tick, impact, IMPACT_SHARE * 100.0, speed])
	if centre_past != "":
		failures.append("%s: went through: %s" % [what, centre_past])
	if deep != "":
		failures.append("%s: stayed in the barrier: %s" % [what, deep])
	print("%-62s hit at tick %3d at %5.1f m/s; worst past the far face %s; longest over the bound %d ticks; ended at %s" % [what, contact_tick, maxf(impact, 0.0),
		"%.3f m (%d ticks in a row)" % [overlap.depth, overlap.ticks] if overlap.depth > -INF else "none", longest_over_bound, _at(end)])


## Ends a run of ticks with the hulls past the far face: the deepest run so
## far is the worst overlap.
static func _end_overlap(o: Dictionary) -> void:
	if o.run_depth > o.depth:
		o.depth = o.run_depth
		o.ticks = o.run_ticks
	o.run_depth = -INF
	o.run_ticks = 0


static func _at(p: Vector3) -> String:
	return "(%.2f, %.2f, %.2f)" % [p.x, p.y, p.z]
