extends SceneTree
## The player's three modes at their stated speeds (PlayerController.SPEEDS)
## and the capsule at the top speed against the ground and a building.
##
## - speeds (no place: a flat box of ground made here): walking, running, the
##   jetpack's normal step (rising at jetpack_ascent_speed_mps, moving across
##   at the walking speed) and every flight step, each held long enough to
##   settle; its speed over the last half second within SPEED_TOLERANCE of
##   the table's. E and Q (jet_faster, jet_slower) step the jetpack up and
##   down, held at the ends. By the camera's own look (no override), every
##   flight step flies level with the camera at rest and climbs as far as
##   the camera is looked up from rest, towards where the camera faces,
##   turned either way. A flight step with nothing held slows to a stop
##   and sinks at the slow descent; a landing at the top speed sheds it. A
##   step down (1,000 to 20, 600 to 150 m/s) is within 10 % of the new
##   step's speed in about FLIGHT_RESPONSE_S.
## - ground (the game itself, main.tscn on a world: --world=real
##   --world-file): the player in the
##   top flight step (JETPACK_TOP_MPS, 16.7 m a physics tick) flies straight down
##   from DROP_M above the ground at the car start, and then down at 45
##   degrees: it must stop on the ground, never more than ON_GROUND_M under
##   it (a ray down from high above, every tick), its position finite, never
##   put back. The 45-degree dive starts inside the data, whatever the place:
##   of 8 headings, the one with the most room inside the data's edge
##   (the loader's edge_distance, at least INSIDE_M in, every 20 m of the
##   way), back as far as the top step's run-up needs (_run_up_m: the speed
##   reached, then held HOLD_S), whose straight path the capsule crosses to
##   the landing untouched once the tiles along it are built (_first_clear).
##   A place too small for that dives at the highest step whose run-up fits,
##   and the output says so ("smaller step"); one too small for any fails.
## - building: it flies level at the top step into a building. The building:
##   the tallest convex piece of the level-0 records round the car start (the
##   tile's own collision, no coordinates here); the heading and height: of 16
##   headings at HEIGHTS of the piece, those whose ray meets that piece first
##   (a piece whose collision is broken meets no ray and fails the section,
##   never skips it), the one with the most room inside the data, up to the
##   top step's run-up, whose path the capsule crosses to the face untouched
##   (_first_clear); the step: the top, or as
##   for the dive the highest that fits, said. It must stop in front of it,
##   never put back: never inside any records piece (a point query each
##   tick), never past the piece's far side, and having got within ARRIVE_M
##   of the face the ray met.
##
## `--walk-run=<walk>,<run>` (m/s) gives the speeds section's player other
## walking and running speeds than SPEEDS' (a run with a person's 1.4,5 shows
## nothing else depends on the table's values).
##
##   node tools/godot-test.mjs -- --headless --fixed-fps 60 --path game --script res://tests/player_speed_test.gd -- --world=real --world-file=<world>/tileset.json [--walk-run=1.4,5]
##
## Exit 1 when a check fails, an error is logged or a section does not run.

const TestRun := preload("res://tests/support/test_run.gd")
## A mode's measured speed against the table's, as a fraction.
const SPEED_TOLERANCE := 0.02
const DROP_M := 1500.0
## How far out the rays that look for the building start (m).
const APPROACH_M := 1500.0
## How long a dive or an approach holds its step's speed before it meets the
## ground or the building (s): 15 physics ticks.
const HOLD_S := 0.25
## A run-up lies at least this far inside the data's edge (m), checked every
## 20 m: nowhere near being put back as out of the data (main.gd OUT_OF_DATA_M).
const INSIDE_M := 20.0
## How far under the ground the capsule's feet may go in a tick (m): its
## floor snap and safe margin are millimetres; a tunnel is metres.
const ON_GROUND_M := 0.1
const ARRIVE_M := 1.5
## The heights the building section flies at, as fractions of the piece's
## (mid-height first): more ways in for the capsule to find a clear one.
const HEIGHTS := [0.5, 0.25, 0.75, 0.9]
## A flight by the camera's look: the camera this far up from rest (degrees),
## and how far the flight's climb may be from what the camera says (degrees).
const CAMERA_UP_DEG := 10.0
const CLIMB_TOLERANCE_DEG := 0.5
## The camera turned this far from north (degrees, either way) for a flight
## by its look; how far the heading flown may be from the camera's.
const CAMERA_TURN_DEG := 120.0
const HEADING_TOLERANCE_DEG := 0.5

var failures := PackedStringArray()
var report := {}
var run: TestRun


func _initialize() -> void:
	run = TestRun.start("player_speed_test", ["speeds", "ground", "building"], self, func() -> PackedStringArray: return failures, 600.0) as TestRun
	run.main(_run, func() -> void: print("PLAYER SPEEDS " + JSON.stringify(report)))


func _fail(text: String) -> void:
	print("FAIL ", text)
	failures.append(text)


func _run() -> void:
	await _speeds()
	if RunOptions.value("world") != "real" or RunOptions.value("world-file") == "":
		for section in ["ground", "building"]:
			run.not_run(section, "give --world=real --world-file=<the world's tileset.json>")
		return
	var main: Node = (load("res://main.tscn") as PackedScene).instantiate()
	root.add_child(main)
	var until := Time.get_ticks_msec() + 300000
	while (main.get("player") == null or not (main.get("loader") as WorldLoader).is_loaded()) and Time.get_ticks_msec() < until:
		await process_frame
	var loader: WorldLoader = main.get("loader")
	var player: PlayerController = main.get("player")
	if player == null or not loader.is_loaded():
		for section in ["ground", "building"]:
			run.not_run(section, "the place did not load within 300 s (%s)" % ("; ".join(loader.failures) if loader != null else "no loader"))
		return
	await _ground(main, loader, player)
	await _building(main, loader, player)


## Steps the physics until `ticks` have run; the player's mean velocity over
## the last `last` of them.
func _hold(player: PlayerController, ticks: int, last: int) -> Vector3:
	var from := Vector3.ZERO
	for k in ticks:
		if k == ticks - last:
			from = player.global_position
		await physics_frame
	return (player.global_position - from) / (last / float(Engine.physics_ticks_per_second))


func _speed_check(name: String, measured: float, want: float) -> void:
	report[name] = {"measured_mps": measured, "want_mps": want}
	print("%s: %.3f m/s (want %.1f)" % [name, measured, want])
	if absf(measured - want) > want * SPEED_TOLERANCE:
		_fail("speeds: %s at %.3f m/s, not within %.0f %% of %.1f m/s" % [name, measured, SPEED_TOLERANCE * 100.0, want])


func _check_avatar(player: PlayerController, clip: StringName) -> void:
	var animator := player.avatar_pivot.find_child("AnimationPlayer", true, false) as AnimationPlayer
	if animator == null or not animator.is_playing() or animator.current_animation != clip:
		_fail("speeds: expected the avatar to play %s" % clip)
	var exhaust := player.avatar_pivot.find_child("Exhaust", true, false) as Node3D
	if exhaust == null or exhaust.is_visible_in_tree() != (clip == &"Hover"):
		_fail("speeds: exhaust must show during hover or ground boost only")


func _check_ground_clip(player: PlayerController, speed: float) -> void:
	var expected := &"Walk" if speed < 2.2 else (&"Run" if speed <= 5.25 else &"Hover")
	_check_avatar(player, expected)
	var avatar := player.avatar_pivot.get_child(0) as PlayerAvatar
	if expected == &"Hover":
		if avatar.position.y < 0.1 or avatar.rotation.x <= 0.0:
			_fail("boost: expected a low forward glide")
	else:
		var stride := 1.496 if expected == &"Walk" else 2.357
		var rate := avatar._animator.speed_scale
		var pace := stride * rate / avatar._animator.current_animation_length
		if absf(pace - speed) > 0.05:
			_fail("stride speed %s does not match %s" % [pace, speed])


func _check_stride(player: PlayerController) -> void:
	var animator := player.avatar_pivot.find_child("AnimationPlayer", true, false) as AnimationPlayer
	for name in [&"Walk", &"Run"]:
		var clip := animator.get_animation(name)
		var track := clip.find_track(^"Bip01/Skeleton3D:Bip01 Pelvis", Animation.TYPE_POSITION_3D)
		if track < 0:
			_fail("missing pelvis track in %s" % name)
			continue
		for i in clip.track_get_key_count(track):
			var hip: Vector3 = clip.track_get_key_value(track, i)
			if absf(hip.x) > 10.0:
				_fail("%s leaves the capsule at frame %d (%s cm)" % [name, i, hip.x])
				break


func _speeds() -> void:
	await process_frame
	var ground := StaticBody3D.new()
	ground.collision_layer = WorldLoader.WORLD_LAYER
	var shape := CollisionShape3D.new()
	var box := BoxShape3D.new()
	box.size = Vector3(20000.0, 10.0, 20000.0)
	shape.shape = box
	shape.position = Vector3(0.0, -5.0, 0.0)
	ground.add_child(shape)
	root.add_child(ground)
	var player := PlayerController.new(false)
	for arg in OS.get_cmdline_user_args():
		if arg.begins_with("--walk-run="):
			var v := arg.trim_prefix("--walk-run=").split(",")
			if v.size() != 2 or not v[0].is_valid_float() or not v[1].is_valid_float():
				_fail("speeds: --walk-run= takes <walk>,<run> in m/s, not %s" % arg)
			else:
				player.walk_speed_mps = float(v[0])
				player.run_speed_mps = float(v[1])
				report.walk_run_override = [player.walk_speed_mps, player.run_speed_mps]
				print("speeds: walking and running at %s and %s m/s (--walk-run; SPEEDS has %s and %s)" % [v[0], v[1], PlayerController.SPEEDS.walk, PlayerController.SPEEDS.run])
	root.add_child(player)
	_check_stride(player)
	var jet := JetVisual.attach(player)
	player.global_position = Vector3(0.0, 0.05, 0.0)
	await physics_frame
	var jet_seen := []
	var table: Dictionary = PlayerController.SPEEDS
	# Walking and running, on the ground, along -z.
	player.input_override = Vector2(0.0, -1.0)
	var v := await _hold(player, 120, 30)
	_speed_check("walk", Vector2(v.x, v.z).length(), player.walk_speed_mps)
	_check_ground_clip(player, player.walk_speed_mps)
	jet_seen.append(_jet_state("walk", player, jet, false))
	if not player.is_on_floor() or player.mode() != "walk":
		_fail("speeds: walking off the floor or in mode %s" % player.mode())
	player.run_override = true
	v = await _hold(player, 120, 30)
	_speed_check("run", Vector2(v.x, v.z).length(), player.run_speed_mps)
	_check_ground_clip(player, player.run_speed_mps)
	if player.mode() != "run":
		_fail("speeds: running in mode %s" % player.mode())
	# The jetpack's normal step: rising at its ascent speed, across at the walk.
	player.run_override = false
	Input.action_press("jetpack")
	v = await _hold(player, 120, 30)
	_speed_check("jetpack_normal_rise", v.y, player.jetpack_ascent_speed_mps)
	_speed_check("jetpack_normal_across", Vector2(v.x, v.z).length(), player.walk_speed_mps)
	_check_avatar(player, &"Hover")
	jet_seen.append(_jet_state("jetpack normal", player, jet, false))
	if player.mode() != "jetpack":
		_fail("speeds: the jetpack's normal step in mode %s" % player.mode())
	Input.action_release("jetpack")
	# E and Q step up and down, held at the ends.
	var steps: Array = table.jetpack_steps
	var seen := []
	for k in steps.size() + 1:
		seen.append(player.jetpack_step)
		_press("jet_faster")
	_press("jet_slower")
	seen.append(player.jetpack_step)
	for k in steps.size() + 1:
		_press("jet_slower")
	seen.append(player.jetpack_step)
	report.steps_seen = seen
	var want := range(steps.size()) + [steps.size() - 1, steps.size() - 2, 0]
	if seen != want:
		_fail("speeds: E and Q stepped through %s, want %s" % [seen, want])
	if steps[-1] != PlayerController.JETPACK_TOP_MPS or PlayerController.JETPACK_TOP_MPS != 1000.0:
		_fail("speeds: the top step is %s m/s, want JETPACK_TOP_MPS 1000" % steps[-1])
	# Every flight step, high up and level along -z.
	player.global_position = Vector3(0.0, 3000.0, 0.0)
	player.velocity = Vector3.ZERO
	player.flight_override = Vector3(0.0, 0.0, -1.0)
	for k in range(1, steps.size()):
		player.jetpack_step = k
		player.global_position = Vector3(0.0, 3000.0, 0.0)
		await physics_frame
		v = await _hold(player, 120, 30)
		_speed_check("flight_%d" % int(steps[k]), v.length(), float(steps[k]))
		await process_frame
		jet_seen.append(_jet_state("flight %d" % int(steps[k]), player, jet, float(steps[k]) >= JetVisual.SHOW_MPS))
		if player.mode() != "flight" or absf(v.y) > 0.01 * float(steps[k]):
			_fail("speeds: flight step %d in mode %s, vertical %.2f m/s" % [k, player.mode(), v.y])
	await _camera_flight(player)
	# A step down brakes to the new step's speed within about
	# FLIGHT_RESPONSE_S, held at the new step (PlayerController._fly).
	report.step_down = []
	for pair: Array in [[steps.size() - 1, 1], [5, 3]]:
		await _step_down(player, pair[0], pair[1])
	# Back at the top step, as the flight steps left it.
	player.jetpack_step = steps.size() - 1
	player.global_position = Vector3(0.0, 3000.0, 0.0)
	for k in 120:
		await physics_frame
	# Nothing held: it slows to a stop and sinks at the slow descent.
	player.input_override = Vector2.ZERO
	v = await _hold(player, 120, 30)
	report.flight_stop_across_mps = Vector2(v.x, v.z).length()
	if Vector2(v.x, v.z).length() > 0.05:
		_fail("speeds: a flight step with nothing held still moves across at %.3f m/s" % Vector2(v.x, v.z).length())
	_speed_check("flight_stop_sink", -v.y, player.jetpack_descent_speed_mps)
	# A landing at the top speed: down at 45 degrees onto the flat box; on
	# the floor, it sheds its speed within about FLIGHT_RESPONSE_S.
	player.global_position = Vector3(0.0, 1000.0, 0.0)
	player.flight_override = Vector3(0.0, -1.0, -1.0).normalized()
	player.input_override = Vector2(0.0, -1.0)
	var landed := -1
	var fastest := 0.0
	for k in 600:
		await physics_frame
		if player.global_position.y < -ON_GROUND_M or not player.global_position.is_finite():
			_fail("speeds: the 45 degree landing went under the flat ground: %s" % player.global_position)
			break
		if player.is_on_floor() and landed < 0:
			landed = k
			fastest = player.get_real_velocity().length()
			player.input_override = Vector2.ZERO
		if landed >= 0 and k - landed > int(PlayerController.FLIGHT_RESPONSE_S * 60.0) + 6:
			break
	await process_frame
	jet_seen.append(_jet_state("landed at the top step", player, jet, false))
	report.jet = jet_seen
	report.landing = {"landed_tick": landed, "speed_landing": fastest, "speed_after": player.velocity.length()}
	if landed < 0 or fastest < 0.5 * PlayerController.JETPACK_TOP_MPS or player.velocity.length() > 0.5:
		_fail("speeds: the landing at the top speed: landed at tick %d, %.2f m/s a little over %.1f s later" % [landed, player.velocity.length(), PlayerController.FLIGHT_RESPONSE_S])
	player.queue_free()
	ground.queue_free()
	await physics_frame
	run.done("speeds")


## A flight by the camera's own look, as the keys fly it (no flight_override;
## `player`, which has no camera, paused meanwhile): a player with its camera,
## high up, forward held, at every flight step. The camera at rest
## (PlayerCamera.REST_PITCH_DEG) flies level (a flight at rest once sank 8
## degrees, into the water short of land across it); looked CAMERA_UP_DEG up
## from rest it climbs at that angle, so the look still steers; turned
## CAMERA_TURN_DEG either way from north it flies where the camera faces.
func _camera_flight(player: PlayerController) -> void:
	player.process_mode = Node.PROCESS_MODE_DISABLED
	var flyer := PlayerController.new()
	root.add_child(flyer)
	flyer.global_position = Vector3(500.0, 3000.0, 0.0)
	flyer.input_override = Vector2(0.0, -1.0)
	var steps: Array = PlayerController.SPEEDS.jetpack_steps
	report.camera_flight = []
	for look: Vector2 in [Vector2(0.0, 0.0), Vector2(0.0, CAMERA_TURN_DEG), Vector2(CAMERA_UP_DEG, -CAMERA_TURN_DEG)]:
		var up := look.x
		flyer.camera_rig.spring_arm.rotation.x = deg_to_rad(PlayerCamera.REST_PITCH_DEG + up)
		flyer.camera_rig.rotation.y = deg_to_rad(look.y)
		for k in range(1, steps.size()):
			flyer.jetpack_step = k
			flyer.global_position = Vector3(500.0, 3000.0, 0.0)
			await physics_frame
			var v := await _hold(flyer, 120, 30)
			var angle := rad_to_deg(atan2(v.y, Vector2(v.x, v.z).length()))
			# The heading flown against the camera's own (its view's -z, on
			# the level), degrees.
			var facing := -flyer.get_camera().global_transform.basis.z
			var off := rad_to_deg(absf(Vector2(facing.x, facing.z).angle_to(Vector2(v.x, v.z))))
			(report.camera_flight as Array).append({"step_mps": steps[k], "camera_up_from_rest_deg": up, "camera_turn_deg": look.y, "climb_deg": angle, "heading_off_deg": off})
			if flyer.mode() != "flight" or absf(angle - up) > CLIMB_TOLERANCE_DEG or off > HEADING_TOLERANCE_DEG:
				_fail("speeds: by the camera's look at %d m/s, the camera %.0f degrees up from rest and turned %.0f degrees: mode %s, climbing at %.2f degrees (want %.0f), heading %.2f degrees off the camera's" % [int(steps[k]), up, look.y, flyer.mode(), angle, up, off])
	print("camera flight: %s" % [report.camera_flight])
	flyer.queue_free()
	player.process_mode = Node.PROCESS_MODE_INHERIT
	await physics_frame


## Flies level at step `from` until settled, steps down to `to` and counts
## the time until the speed is within 10 % of the new step's: about
## FLIGHT_RESPONSE_S (0.75 to 1.25 of it), else a failure.
func _step_down(player: PlayerController, from: int, to: int) -> void:
	var steps: Array = PlayerController.SPEEDS.jetpack_steps
	player.global_position = Vector3(0.0, 3000.0, 0.0)
	player.jetpack_step = from
	for k in 120:
		await physics_frame
	var start := player.velocity.length()
	player.step_jetpack(to - from)
	var want := float(steps[to])
	var ticks := -1
	for k in int(PlayerController.FLIGHT_RESPONSE_S * 60.0 * 3.0):
		await physics_frame
		if player.velocity.length() <= want * 1.1:
			ticks = k + 1
			break
	var seconds := ticks / 60.0 if ticks > 0 else INF
	var name := "step down %d to %d m/s" % [int(steps[from]), int(want)]
	(report.step_down as Array).append({"case": name, "from_mps": start, "seconds_to_within_10_percent": seconds})
	print("%s: from %.1f m/s, within 10 %% in %.3f s" % [name, start, seconds])
	if start < float(steps[from]) * 0.98 or absf(seconds - PlayerController.FLIGHT_RESPONSE_S) > 0.25 * PlayerController.FLIGHT_RESPONSE_S:
		_fail("speeds: %s: from %.1f m/s, within 10 %% of the new step in %.3f s, want about %.1f s" % [name, start, seconds, PlayerController.FLIGHT_RESPONSE_S])


## The jet (JetVisual) shows, and the capsule hides, exactly when `fast`.
func _jet_state(name: String, player: PlayerController, jet: JetVisual, fast: bool) -> Array:
	var state := [name, jet.visible, player.avatar_pivot.visible]
	if jet.visible != fast or player.avatar_pivot.visible == fast or jet.get_child_count() < 5:
		_fail("speeds: %s: jet shown %s, avatar shown %s (want the %s)" % [name, jet.visible, player.avatar_pivot.visible, "jet" if fast else "avatar"])
	return state


func _press(action: String) -> void:
	var event := InputEventAction.new()
	event.action = action
	event.pressed = true
	Input.parse_input_event(event)
	Input.flush_buffered_events()
	event = InputEventAction.new()
	event.action = action
	event.pressed = false
	Input.parse_input_event(event)
	Input.flush_buffered_events()


## The ground under (x, z) from high above: a ray against the world's ground
## (WorldLoader.ground_height), NAN where none.
func _ground_at(loader: WorldLoader, p: Vector3) -> float:
	return loader.ground_height(p, 5000.0)


## The run-up a flight step needs along its path (m): it reaches the step's
## speed within FLIGHT_RESPONSE_S (at least speed / FLIGHT_RESPONSE_S a
## second, PlayerController._fly: at most half that time's travel at the
## speed) and then holds it HOLD_S.
static func _run_up_m(speed: float) -> float:
	return speed * (PlayerController.FLIGHT_RESPONSE_S * 0.5 + HOLD_S)


## The highest flight step whose run-up fits in `path_m` (m along the path):
## its index in SPEEDS.jetpack_steps, 0 when none does.
static func _step_fitting(path_m: float) -> int:
	var steps: Array = PlayerController.SPEEDS.jetpack_steps
	for k in range(steps.size() - 1, 0, -1):
		if _run_up_m(steps[k]) <= path_m:
			return k
	return 0


## How far back from scene `to` against the level direction `heading` the
## data reaches, up to `most` (m): every 20 m of the way at least INSIDE_M
## inside its edge.
func _room(loader: WorldLoader, to: Vector3, heading: Vector3, most: float) -> float:
	var flat := Vector3(heading.x, 0.0, heading.z).normalized()
	var d := 0.0
	while d < most:
		var next := minf(d + 20.0, most)
		var p := to - flat * next
		if loader.edge_distance(p.x, p.z) < INSIDE_M:
			break
		d = next
	return d


## Whether the player's capsule, its middle moved in a straight line from
## `from` to `to` (scene), meets nothing of the world on the way: no more
## than 2 m short of `to` (where it touches what it lands on or flies into).
## Only what is built then: the tiles round the place it heads for are.
func _capsule_clear(player: PlayerController, from: Vector3, to: Vector3) -> bool:
	var query := PhysicsShapeQueryParameters3D.new()
	query.shape = player.collision_shape.shape
	query.transform = Transform3D(Basis.IDENTITY, from)
	query.motion = to - from
	query.collision_mask = WorldLoader.WORLD_LAYER
	query.exclude = [player.get_rid()]
	var safe := player.get_world_3d().direct_space_state.cast_motion(query)
	return safe[0] * (to - from).length() >= (to - from).length() - 2.0


## The first of `candidates` ({room, from, to}: the capsule's middle, scene),
## most room first, whose path the capsule crosses untouched
## (_capsule_clear) once the level-0 ring is built all along it (streaming
## sources every ring_of(1), kept while the section flies; a candidate whose
## tiles were not all built within 60 s counts as not clear), or {}.
func _first_clear(loader: WorldLoader, player: PlayerController, candidates: Array) -> Dictionary:
	candidates.sort_custom(func(x: Dictionary, y: Dictionary) -> bool: return x.room > y.room)
	for c: Dictionary in candidates:
		var a := Vector2(c.from.x, c.from.z)
		var b := Vector2(c.to.x, c.to.z)
		var n := maxi(1, ceili(a.distance_to(b) / maxf(25.0, loader.ring_of(1))))
		var points: Array[Vector2] = []
		for k in n + 1:
			points.append(a.lerp(b, float(k) / n))
		loader.sources.append_array(points)
		loader._dirty = true
		var until := Time.get_ticks_msec() + 60000
		while not points.all(func(p: Vector2) -> bool: return loader.ring_ready(p)) and Time.get_ticks_msec() < until:
			await process_frame
		for k in 5:
			await physics_frame
		if points.all(func(p: Vector2) -> bool: return loader.ring_ready(p)) and _capsule_clear(player, c.from, c.to):
			return c
		for p in points:
			loader.sources.erase(p)
	return {}


## Says a section flies at a smaller step than the top, why, in the output
## and the report.
func _smaller_step(section: String, room: float, step: int) -> void:
	var speed := float(PlayerController.SPEEDS.jetpack_steps[step])
	var text := "%s: smaller step: the data leaves %.0f m of run-up at best, the top step's needs %.0f m; flown at %.0f m/s, the highest that fits" % [section, room, _run_up_m(PlayerController.JETPACK_TOP_MPS), speed]
	print(text)
	(report.get_or_add("smaller_steps", []) as Array).append(text)


## Keeps the level-0 ring at scene (x, z) built while a section flies at it
## from afar (a streaming source, as main.gd's moves waiting for the ground
## are) and waits until it is: whether it is, within 60 s.
func _hold_ring(loader: WorldLoader, at: Vector3) -> bool:
	var xz := Vector2(at.x, at.z)
	loader.sources.append(xz)
	loader._dirty = true
	var until := Time.get_ticks_msec() + 60000
	while not loader.ring_ready(xz) and Time.get_ticks_msec() < until:
		await process_frame
	for k in 5:
		await physics_frame
	return loader.ring_ready(xz)


func _ground(main: Node, loader: WorldLoader, player: PlayerController) -> void:
	# Where the player was put down: ground, clear of the cars.
	var at := player.global_position
	if not await _hold_ring(loader, at):
		_fail("ground: the level-0 ring where the player started was not built within 60 s")
		return
	var results := []
	var top_step := (PlayerController.SPEEDS.jetpack_steps as Array).size() - 1
	var ground := _ground_at(loader, at)
	if is_nan(ground):
		_fail("ground: no ground under the car start")
		return
	for case_name: String in ["straight down", "45 degrees down"]:
		var dir := Vector3.DOWN
		var start := Vector3(at.x, ground + DROP_M, at.z)
		var step := top_step
		var room := -1.0
		if case_name == "45 degrees down":
			# The heading with the most room inside the data, of those whose
			# straight path down to the landing is clear (a building in the
			# way would land it on a roof).
			var need := _run_up_m(PlayerController.JETPACK_TOP_MPS) / sqrt(2.0)
			var land := Vector3(at.x, ground, at.z) + player.collision_shape.position
			var candidates := []
			for k in 8:
				var heading := Vector3(sin(k * TAU / 8.0), 0.0, cos(k * TAU / 8.0))
				var r := _room(loader, at, heading, need)
				candidates.append({"room": r, "heading": heading, "from": land - heading * r + Vector3.UP * r, "to": land})
			var chosen := await _first_clear(loader, player, candidates)
			room = chosen.get("room", 0.0)
			var best: Vector3 = chosen.get("heading", Vector3.ZERO)
			step = _step_fitting(room * sqrt(2.0)) if not chosen.is_empty() else 0
			if step == 0:
				_fail("ground: 45 degrees down: no heading of 8 with a clear path leaves room inside the data for the smallest step's run-up (%.0f m at best): tested nothing" % maxf(room, 0.0))
				continue
			var h := minf(room, need)
			if step < top_step:
				_smaller_step("ground: 45 degrees down", room * sqrt(2.0), step)
				h = _run_up_m(float(PlayerController.SPEEDS.jetpack_steps[step])) / sqrt(2.0)
			dir = (best + Vector3.DOWN).normalized()
			start = Vector3(at.x, ground + h, at.z) - best * h
		var speed := float(PlayerController.SPEEDS.jetpack_steps[step])
		player.velocity = Vector3.ZERO
		player.global_position = start
		player.jetpack_step = step
		player.flight_override = dir
		player.input_override = Vector2(0.0, -1.0)
		var lowest := INF
		var top_speed := 0.0
		var stopped := -1
		var resets: int = main.get("resets")
		for k in 900:
			await physics_frame
			var p := player.global_position
			if not p.is_finite():
				_fail("ground: %s: the position is not finite at tick %d" % [case_name, k])
				break
			top_speed = maxf(top_speed, player.velocity.length())
			var g := _ground_at(loader, p)
			if not is_nan(g):
				lowest = minf(lowest, p.y - g)
			if player.is_on_floor() and stopped < 0:
				stopped = k
				player.input_override = Vector2.ZERO
			if stopped >= 0 and k - stopped > 90:
				break
		var end := player.global_position
		var g_end := _ground_at(loader, end)
		var r := {"case": case_name, "step_mps": speed, "room_m": room, "start_edge_m": loader.edge_distance(start.x, start.z), "top_speed_mps": top_speed, "lowest_above_ground_m": lowest, "landed_tick": stopped, "end_above_ground_m": end.y - g_end, "resets": int(main.get("resets")) - resets}
		results.append(r)
		print("ground: %s" % r)
		if top_speed < speed * 0.98:
			_fail("ground: %s: never reached its step's speed, %.0f m/s (%.1f m/s): tested nothing" % [case_name, speed, top_speed])
		if stopped < 0 or lowest < -ON_GROUND_M or is_nan(g_end) or absf(end.y - g_end) > 0.5 or int(r.resets) != 0 or float(r.start_edge_m) < INSIDE_M:
			_fail("ground: %s: %s" % [case_name, r])
	report.ground = results
	loader.sources.clear()
	player.flight_override = Vector3.ZERO
	player.input_override = Vector2.ZERO
	player.jetpack_step = 0
	run.done("ground")


## The level-0 records pieces (convex shapes) in the world: {shape node,
## points in the scene, lo, hi}.
func _pieces(loader: WorldLoader) -> Array:
	var out := []
	for q: Dictionary in loader.quarters:
		var body: Variant = q.l0.get("body")
		if body == null or not is_instance_valid(body):
			continue
		for child: Node in (body as Node).get_children():
			if child is CollisionShape3D and (child as CollisionShape3D).shape is ConvexPolygonShape3D:
				var xf := (child as CollisionShape3D).global_transform
				var lo := Vector3.INF
				var hi := -Vector3.INF
				for p: Vector3 in ((child as CollisionShape3D).shape as ConvexPolygonShape3D).points:
					var w := xf * p
					lo = lo.min(w)
					hi = hi.max(w)
				out.append({"node": child, "body": body, "lo": lo, "hi": hi})
	return out


## Whether a ray's hit is on the target piece (its body and its shape).
func _is_target(hit: Dictionary, target: Dictionary) -> bool:
	if hit.is_empty() or hit.collider != target.body:
		return false
	var body := target.body as CollisionObject3D
	return body.shape_owner_get_owner(body.shape_find_owner(hit.shape)) == target.node


func _building(main: Node, loader: WorldLoader, player: PlayerController) -> void:
	var pieces := _pieces(loader)
	var target := {}
	for piece: Dictionary in pieces:
		if target.is_empty() or (piece.hi.y - piece.lo.y) > (target.hi.y - target.lo.y):
			target = piece
	if target.is_empty():
		_fail("building: no records piece (building or barrier) in the level-0 tiles round the car start")
		return
	var center: Vector3 = (target.lo + target.hi) * 0.5
	var space := player.get_world_3d().direct_space_state
	var met := 0
	var need := _run_up_m(PlayerController.JETPACK_TOP_MPS)
	var candidates := []
	for height: float in HEIGHTS:
		var y: float = lerpf(target.lo.y, target.hi.y, height)
		for k in 16:
			var dir := Vector3(sin(k * TAU / 16.0), 0.0, cos(k * TAU / 16.0))
			var from := Vector3(center.x, y, center.z) - dir * APPROACH_M
			var query := PhysicsRayQueryParameters3D.create(from, Vector3(center.x, y, center.z), WorldLoader.WORLD_LAYER, [player.get_rid()])
			var hit := space.intersect_ray(query)
			if not _is_target(hit, target):
				continue
			# Square on to the face it met: along its normal, which must meet
			# that piece first too (a glancing hit slides along the wall).
			var square := -Vector3(hit.normal.x, 0.0, hit.normal.z).normalized()
			query = PhysicsRayQueryParameters3D.create(hit.position - square * APPROACH_M, hit.position + square, WorldLoader.WORLD_LAYER, [player.get_rid()])
			var again := space.intersect_ray(query)
			if not (_is_target(again, target) and (again.position as Vector3).distance_to(hit.position) < 0.05):
				continue
			met += 1
			var r := _room(loader, hit.position, square, need)
			candidates.append({"room": r, "heading": square, "face": hit.position, "height": height, "from": hit.position - square * r, "to": hit.position})
	if met == 0:
		report.building = {"piece_height_m": target.hi.y - target.lo.y, "pieces": pieces.size(), "headings_meeting": 0}
		_fail("building: no heading of 16 whose ray at any of %s of its height meets the tallest piece first (%s to %s): its collision may be missing" % [HEIGHTS, target.lo, target.hi])
		return
	# Of the headings that meet it, the one with the most room inside the data
	# (up to the top step's run-up) whose path the capsule itself crosses to
	# the face untouched (a ray is thinner: a capsule that grazes a roof on the
	# way slides off and misses a thin piece).
	var chosen := await _first_clear(loader, player, candidates)
	var room: float = chosen.get("room", 0.0)
	var heading: Vector3 = chosen.get("heading", Vector3.ZERO)
	var face: Vector3 = chosen.get("face", Vector3.ZERO)
	report.building = {"piece_height_m": target.hi.y - target.lo.y, "pieces": pieces.size(), "headings_meeting": met, "room_m": room, "height": chosen.get("height", -1.0)}
	var top_step := (PlayerController.SPEEDS.jetpack_steps as Array).size() - 1
	var step := _step_fitting(room)
	if chosen.is_empty() or step == 0:
		_fail("building: of %d headings and heights that meet the piece none leaves the capsule a clear run-up inside the data for the smallest step (%.0f m at best): tested nothing" % [met, maxf(room, 0.0)])
		return
	if step < top_step:
		_smaller_step("building", room, step)
	var speed := float(PlayerController.SPEEDS.jetpack_steps[step])
	var approach := minf(room, _run_up_m(speed))
	report.building.step_mps = speed
	if not await _hold_ring(loader, face):
		_fail("building: the level-0 ring round the building was not built within 60 s")
		return
	# The capsule's middle at the ray's height.
	player.velocity = Vector3.ZERO
	player.global_position = face - heading * approach - Vector3.UP * 0.9
	player.jetpack_step = step
	player.flight_override = heading
	player.input_override = Vector2(0.0, -1.0)
	var resets: int = main.get("resets")
	var start_edge := loader.edge_distance(player.global_position.x, player.global_position.z)
	var top_speed := 0.0
	var inside := 0
	var still := 0
	var deepest := -INF
	var query := PhysicsPointQueryParameters3D.new()
	query.collision_mask = WorldLoader.WORLD_LAYER
	query.exclude = [loader.ground.get_rid(), loader.water.get_rid()]
	for k in 600:
		await physics_frame
		var p := player.global_position
		if not p.is_finite():
			_fail("building: the position is not finite at tick %d" % k)
			break
		top_speed = maxf(top_speed, player.velocity.length())
		query.position = p + Vector3.UP * 0.9
		if not space.intersect_point(query).is_empty():
			inside += 1
		deepest = maxf(deepest, (query.position - face).dot(heading))
		still = still + 1 if player.get_real_velocity().length() < 1.0 else 0
		if still > 30:
			break
	var end := player.global_position + Vector3.UP * 0.9
	var past: float = (end - face).dot(heading)
	var far_side: float = maxf(absf(target.hi.x - target.lo.x), absf(target.hi.z - target.lo.z))
	var r := {"top_speed_mps": top_speed, "ticks_inside_a_piece": inside, "end_past_face_m": past, "deepest_past_face_m": deepest, "piece_size_m": far_side, "stopped": still > 30, "resets": int(main.get("resets")) - resets, "start_edge_m": start_edge}
	report.building.merge(r)
	print("building: %s" % r)
	if top_speed < speed * 0.98:
		_fail("building: never reached its step's speed, %.0f m/s (%.1f m/s): tested nothing" % [speed, top_speed])
	if inside > 0 or deepest > 0.0 or past < -ARRIVE_M or still <= 30 or int(r.resets) != 0 or start_edge < INSIDE_M:
		_fail("building: %s" % r)
	loader.sources.clear()
	player.flight_override = Vector3.ZERO
	player.input_override = Vector2.ZERO
	run.done("building")
