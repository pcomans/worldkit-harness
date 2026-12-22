class_name PlayerController
extends CharacterBody3D
## Third-person walk, run and jetpack (ported from the owner's game, its spray,
## recovery and place-specific parts left out): WASD walks relative to the
## camera, Shift runs, Space holds the jetpack (slow descent when released), C
## drops fast in the air. On the ground with no jetpack the capsule snaps to
## the floor; in the air it sinks at the jetpack's slow descent.
##
## Three modes, their speeds in one table (SPEEDS):
## - walking (WASD) and running (Shift) on the ground;
## - the jetpack (Space; in the air). Its normal step is as before: it rises at
##   jetpack_ascent_speed_mps and moves across at the walking or running
##   speed. E steps it up, Q down (touch: JET+ and JET-), through
##   SPEEDS.jetpack_steps: at a flight step the player flies along the
##   camera's look, level with the camera at rest
##   (PlayerCamera.flight_forward; WASD; Space up, C down) at that speed, up to
##   JETPACK_TOP_MPS (1,000 m/s). With no key held it slows to a stop and
##   sinks at the slow descent. On the ground
##   with no Space held it walks and runs as ever; a landing at speed sheds it
##   within about FLIGHT_RESPONSE_S.
## The capsule moves by move_and_slide, a swept move: it does not pass
## through the ground or a building at any step (player_speed_test).

const PLAYER_LAYER := 1 << 1
## The jetpack's top speed (owner, 2026-11-23): about Mach 3 at sea level
## (340 m/s), 3,600 km/h, 16.7 m a physics tick at 60 Hz. A stress test: the
## nearest detail is not expected to load in time at it.
const JETPACK_TOP_MPS := 1000.0
## The player's speeds (m/s), the one table: walking and running are the
## owner's game's values, kept (a person walks about 1.4 m/s and runs about 5;
## the owner has not chosen): changing them is this one edit, nothing else
## reads 4 or 20 (player_speed_test --walk-run= runs with other values). The
## jetpack's flight steps after its normal one (0: as before, no flight); the
## first, 20, is its own value, not the run speed.
const SPEEDS := {"walk": 4.0, "run": 20.0, "jetpack_steps": [0.0, 20.0, 60.0, 150.0, 300.0, 600.0, JETPACK_TOP_MPS]}
## A flight step reaches its speed, and a stop sheds it, in about this long
## (s): the rate is the selected step's speed over it (at least
## acceleration_mps2). A step down to a slower flight step brakes to the new
## step's speed in the same time: at the speed it had over the new step's,
## over this, held until it is down to the new step's speed (_fly; 1,000 to
## 20 m/s: 980 m/s², never above the top step's speed over this). On foot,
## at the normal step and on landing, speed above the on-foot top is shed at
## the top step's rate (_walk).
const FLIGHT_RESPONSE_S := 1.0

@export_range(0.5, 12.0, 0.25) var walk_speed_mps: float = SPEEDS.walk
@export_range(1.0, 24.0, 0.25) var run_speed_mps: float = SPEEDS.run
@export_range(1.0, 40.0, 0.5) var acceleration_mps2 := 30.0
@export_range(1.0, 50.0, 0.5) var braking_mps2 := 40.0
@export_range(1.0, 20.0, 0.5) var avatar_turn_speed := 10.0
@export_range(0.5, 12.0, 0.25) var jetpack_ascent_speed_mps := 5.0
@export_range(0.25, 6.0, 0.25) var jetpack_descent_speed_mps := 1.5
@export_range(1.0, 30.0, 0.5) var jetpack_vertical_response_mps2 := 12.0
@export_range(2.0, 40.0, 0.5) var fast_drop_speed_mps := 18.0
@export_range(1.0, 60.0, 0.5) var fast_drop_response_mps2 := 30.0

var collision_shape: CollisionShape3D
var avatar_pivot: Node3D
var _avatar := PlayerAvatar.new()
var camera_rig: PlayerCamera
## Input from outside (tests, touch): replaces the keys while not zero.
var input_override := Vector2.ZERO
var run_override := false
## The jetpack's step in SPEEDS.jetpack_steps: 0 normal, else a flight speed.
var jetpack_step := 0
## Flying along this direction instead of the camera's look (tests), while
## not zero.
var flight_override := Vector3.ZERO
## A step down's brake (m/s², _fly): the step it was set for, and the rate.
var _brake_step := 0
var _brake_mps2 := 0.0
var _enabled := true


## The actions this controller and the cars read, on their keys.
static func make_inputs() -> void:
	var keys := {
		"move_forward": [KEY_W, KEY_UP], "move_back": [KEY_S, KEY_DOWN], "move_left": [KEY_A, KEY_LEFT], "move_right": [KEY_D, KEY_RIGHT],
		"run": [KEY_SHIFT], "jetpack": [KEY_SPACE], "fast_drop": [KEY_C], "enter_exit": [KEY_F], "handbrake": [KEY_SPACE],
		"jet_faster": [KEY_E], "jet_slower": [KEY_Q],
	}
	for action: String in keys:
		if InputMap.has_action(action):
			continue
		InputMap.add_action(action)
		for key: Key in keys[action]:
			var event := InputEventKey.new()
			event.physical_keycode = key
			InputMap.action_add_event(action, event)


func _init(with_camera := true) -> void:
	make_inputs()
	collision_layer = PLAYER_LAYER
	collision_mask = WorldLoader.WORLD_LAYER | WorldLoader.CONTEXT_LAYER | Car.LAYER
	collision_shape = CollisionShape3D.new()
	collision_shape.name = "CollisionShape3D"
	var capsule := CapsuleShape3D.new()
	capsule.radius = 0.35
	capsule.height = 1.8
	collision_shape.shape = capsule
	collision_shape.position = Vector3(0.0, 0.9, 0.0)
	add_child(collision_shape)
	avatar_pivot = Node3D.new()
	avatar_pivot.name = "AvatarPivot"
	add_child(avatar_pivot)
	avatar_pivot.add_child(_avatar)
	if with_camera:
		camera_rig = PlayerCamera.new()
		camera_rig.name = "CameraPivot"
		camera_rig.position = Vector3(0.0, 2.0, 0.0)
		add_child(camera_rig)


func _ready() -> void:
	up_direction = Vector3.UP
	floor_snap_length = 0.35
	floor_max_angle = deg_to_rad(48.0)


## Off while riding in a car (no collision, hidden, no input); on again where
## it was put. The capsule collides again only after one physics step: Jolt
## moves a kinematic body to a new transform as a sweep, so a capsule that
## rode along at the seat and then was put beside the car would shove the car.
func set_enabled(enabled: bool) -> void:
	_enabled = enabled
	visible = enabled
	set_physics_process(enabled)
	if camera_rig != null:
		camera_rig.set_input_enabled(enabled)
	velocity = Vector3.ZERO
	if not enabled:
		collision_shape.disabled = true
		return
	await get_tree().physics_frame
	# Not if it was turned off again meanwhile (out of one car and straight
	# into another): a capsule colliding at the seat shoves the car through
	# the ground.
	if _enabled:
		collision_shape.disabled = false


func get_camera() -> Camera3D:
	return camera_rig.get_camera()


## The fastest the player moves on foot (or at the jetpack's normal step):
## the walking or running speed, whichever is higher. Above it, a landing.
func on_foot_top_mps() -> float:
	return maxf(walk_speed_mps, run_speed_mps)


## The jetpack's flight speed now (m/s), 0 at its normal step.
func jetpack_speed_mps() -> float:
	return float(SPEEDS.jetpack_steps[jetpack_step])


## One step up (+1) or down (-1) through SPEEDS.jetpack_steps, held at the ends.
func step_jetpack(by: int) -> void:
	jetpack_step = clampi(jetpack_step + by, 0, (SPEEDS.jetpack_steps as Array).size() - 1)


## The mode now: "walk", "run", "jetpack" (its normal step, in the air or
## rising) or "flight" (a flight step, in the air or rising).
func mode() -> String:
	var airborne := not is_on_floor() or Input.is_action_pressed("jetpack")
	if airborne:
		return "flight" if jetpack_step > 0 else "jetpack"
	return "run" if (run_override or Input.is_action_pressed("run")) else "walk"


func _unhandled_input(event: InputEvent) -> void:
	if not _enabled:
		return
	if event.is_action_pressed("jet_faster"):
		step_jetpack(1)
	elif event.is_action_pressed("jet_slower"):
		step_jetpack(-1)


func _physics_process(delta: float) -> void:
	var input_vector := input_override if not input_override.is_zero_approx() else Input.get_vector("move_left", "move_right", "move_forward", "move_back")
	if input_vector.length_squared() > 1.0:
		input_vector = input_vector.normalized()
	if mode() == "flight":
		_fly(input_vector, delta)
	else:
		_walk(input_vector, delta)
	_avatar.update_motion(get_real_velocity(), is_on_floor(), delta)


## On the ground, and the jetpack's normal step (as before).
func _walk(input_vector: Vector2, delta: float) -> void:
	var direction := Vector3(input_vector.x, 0.0, input_vector.y)
	if camera_rig != null:
		direction = camera_rig.planar_right() * input_vector.x + camera_rig.planar_forward() * -input_vector.y
	if direction.length_squared() > 0.0001:
		direction = direction.normalized()
	var target_speed := run_speed_mps if (run_override or Input.is_action_pressed("run")) else walk_speed_mps
	var target_velocity := direction * target_speed
	var rate := acceleration_mps2 if not direction.is_zero_approx() else braking_mps2
	# Faster than anyone moves on foot (a landing from flight, or the jetpack
	# stepped down in the air): shed at the top flight step's rate, from the
	# top speed within FLIGHT_RESPONSE_S.
	if Vector2(velocity.x, velocity.z).length() > on_foot_top_mps():
		rate = maxf(rate, JETPACK_TOP_MPS / FLIGHT_RESPONSE_S)
	velocity.x = move_toward(velocity.x, target_velocity.x, rate * delta)
	velocity.z = move_toward(velocity.z, target_velocity.z, rate * delta)
	_update_jetpack_velocity(delta)
	move_and_slide()
	_turn_avatar(direction, delta)


## A flight step: along the camera's look (PlayerCamera.flight_forward, or
## flight_override) at the step's
## speed; Space up, C down; nothing held, it slows to a stop and sinks at the
## slow descent.
func _fly(input_vector: Vector2, delta: float) -> void:
	var speed := jetpack_speed_mps()
	var forward := flight_override if not flight_override.is_zero_approx() else (camera_rig.flight_forward() if camera_rig != null else Vector3.FORWARD)
	var right := forward.cross(Vector3.UP)
	right = right.normalized() if right.length_squared() > 0.0001 else Vector3.RIGHT
	var vertical := (1.0 if Input.is_action_pressed("jetpack") else 0.0) - (1.0 if Input.is_action_pressed("fast_drop") else 0.0)
	var direction := forward.normalized() * -input_vector.y + right * input_vector.x + Vector3.UP * vertical
	var target := direction.normalized() * speed if direction.length_squared() > 0.0001 else Vector3.DOWN * jetpack_descent_speed_mps
	# A new step: faster than it, brake to it within FLIGHT_RESPONSE_S at a
	# rate held until there (0 when not faster).
	if jetpack_step != _brake_step:
		_brake_step = jetpack_step
		_brake_mps2 = maxf(0.0, velocity.length() - speed) / FLIGHT_RESPONSE_S
	if velocity.length() <= speed:
		_brake_mps2 = 0.0
	velocity = velocity.move_toward(target, maxf(maxf(acceleration_mps2, speed / FLIGHT_RESPONSE_S), _brake_mps2) * delta)
	move_and_slide()
	_turn_avatar(Vector3(direction.x, 0.0, direction.z), delta)


func _turn_avatar(direction: Vector3, delta: float) -> void:
	if direction.length_squared() > 0.01:
		var target_yaw := atan2(direction.x, direction.z)
		avatar_pivot.rotation.y = lerp_angle(avatar_pivot.rotation.y, target_yaw, minf(1.0, avatar_turn_speed * delta))


func _update_jetpack_velocity(delta: float) -> void:
	if Input.is_action_pressed("jetpack"):
		velocity.y = move_toward(velocity.y, jetpack_ascent_speed_mps, jetpack_vertical_response_mps2 * delta)
	elif is_on_floor() and velocity.y <= 0.0:
		velocity.y = 0.0
	elif Input.is_action_pressed("fast_drop"):
		velocity.y = move_toward(velocity.y, -fast_drop_speed_mps, fast_drop_response_mps2 * delta)
	else:
		velocity.y = move_toward(velocity.y, -jetpack_descent_speed_mps, jetpack_vertical_response_mps2 * delta)
