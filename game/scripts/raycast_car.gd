class_name RaycastCar
extends Car
## The owner's arcade car (ported; its kit bodies, recovery, righting, water,
## fences and place-specific parts left out): a rigid chassis held up by four
## rays, one per wheel. Each tick a ray finds the ground under each wheel
## centre; a spring and damper per wheel hold the body up; tyre forces at each
## contact cancel side slip and drive or brake along the wheel, held to a
## friction circle. The wheels never touch the ground as bodies: only the
## chassis hull collides. Handling numbers are production inference.

const TOP_MPS := 40.0
const ACCEL_MPS2 := 9.0
const REVERSE_TOP_MPS := 10.0
const REVERSE_ACCEL_MPS2 := 6.0
const BRAKE_MPS2 := 14.0
const COAST_MPS2 := 0.6
const DRAG := 0.00035
const DOWNFORCE := 0.004
const RIDE_HZ := 1.35
const DAMPING_BUMP := 0.45
const DAMPING_REBOUND := 0.6
const TRAVEL_BUMP_M := 0.12
const ANTI_ROLL := 0.3
const GRIP_FRONT := 1.35
const GRIP_REAR := 1.25
const LATERAL_STIFFNESS := 16.0
const HANDBRAKE_GRIP := 0.3
const STEER_MAX := deg_to_rad(32.0)
const STEER_MIN := deg_to_rad(7.0)
const STEER_FULL_SPEED_MPS := 35.0
const STEER_RATE_IN := 3.5
const STEER_RATE_IN_FAST := 1.0
const STEER_RATE_OUT := 5.0
const YAW_ASSIST := 1.6
const MASS := 1550.0
const WHEEL_RADIUS := 0.34
## Wheel centres at rest in the chassis frame: front left, front right, rear left, rear right.
const WHEELS: Array[Vector3] = [Vector3(-0.78, 0.34, -1.35), Vector3(0.78, 0.34, -1.35), Vector3(-0.78, 0.34, 1.45), Vector3(0.78, 0.34, 1.45)]

## Steering ignores the driver input and takes this angle (rad) when set (tests).
var steer_override := NAN
var _droop := 0.1
var _rate := 0.0
var _damp_bump := 0.0
var _damp_rebound := 0.0
var _ray := PhysicsRayQueryParameters3D.new()
var _compression := PackedFloat32Array([0.0, 0.0, 0.0, 0.0])
var _contact := [false, false, false, false]
var _normals: Array[Vector3] = [Vector3.ZERO, Vector3.ZERO, Vector3.ZERO, Vector3.ZERO]
var _spin := PackedFloat32Array([0.0, 0.0, 0.0, 0.0])
var _steer := 0.0
var _wheel_nodes: Array[MeshInstance3D] = []


func _init() -> void:
	body = make_chassis(MASS, Color(0.75, 0.15, 0.12), maxf(0.14, WHEEL_RADIUS * 0.6))
	add_child(body)
	var g := float(ProjectSettings.get_setting("physics/3d/default_gravity", 9.8))
	var omega := TAU * RIDE_HZ
	_rate = MASS * 0.25 * omega * omega
	_droop = g / (omega * omega)
	_damp_bump = 2.0 * DAMPING_BUMP * sqrt(_rate * MASS * 0.25)
	_damp_rebound = 2.0 * DAMPING_REBOUND * sqrt(_rate * MASS * 0.25)
	body.center_of_mass_mode = RigidBody3D.CENTER_OF_MASS_MODE_CUSTOM
	body.center_of_mass = Vector3(0.0, height_m * 0.32, 0.05)
	body.inertia = Vector3(
		MASS / 12.0 * (height_m * height_m + length_m * length_m),
		MASS / 12.0 * (width_m * width_m + length_m * length_m),
		MASS / 12.0 * (width_m * width_m + height_m * height_m))
	_ray.collision_mask = WorldLoader.WORLD_LAYER | LAYER
	_ray.hit_back_faces = false
	_ray.exclude = [body.get_rid()]
	var tyre := wheel_mesh(WHEEL_RADIUS, 0.22)
	for i in 4:
		var wheel := MeshInstance3D.new()
		wheel.gi_mode = GeometryInstance3D.GI_MODE_DYNAMIC
		wheel.mesh = tyre
		body.add_child(wheel)
		_wheel_nodes.append(wheel)
		_compression[i] = _droop


func wheel_normals() -> Array[Vector3]:
	return _normals


func _physics_process(dt: float) -> void:
	var state := PhysicsServer3D.body_get_direct_state(body.get_rid())
	var xf := body.global_transform
	var basis := xf.basis
	var up := basis.y
	var origin := xf.origin
	var space := body.get_world_3d().direct_space_state
	var velocity := body.linear_velocity
	var forward := -basis.z
	var forward_speed_now := velocity.dot(forward)
	var pace := clampf(absf(forward_speed_now) / STEER_FULL_SPEED_MPS, 0.0, 1.0)
	var lock := lerpf(STEER_MAX, STEER_MIN, pace)
	var target := -steer_input * lock if occupied else 0.0
	var turning_in := absf(target) > absf(_steer) and (signf(target) == signf(_steer) or _steer == 0.0)
	var rate := lerpf(STEER_RATE_IN, STEER_RATE_IN_FAST, pace) if turning_in else STEER_RATE_OUT
	_steer = move_toward(_steer, target, rate * dt)
	if not is_nan(steer_override):
		_steer = steer_override
	var throttle := 0.0
	var braking := not occupied
	if occupied:
		if drive_input > 0.1:
			if forward_speed_now < -1.0:
				braking = true
			else:
				throttle = drive_input
		elif drive_input < -0.1:
			if forward_speed_now > 1.0:
				braking = true
			else:
				throttle = drive_input
	var hand := handbrake or not occupied
	var travel := TRAVEL_BUMP_M + _droop
	var reach := travel + WHEEL_RADIUS
	var hits: Array = [null, null, null, null]
	var grounded := 0
	for i in 4:
		var mount := xf * (WHEELS[i] + Vector3.UP * TRAVEL_BUMP_M)
		_ray.from = mount
		_ray.to = mount - up * reach
		var hit := space.intersect_ray(_ray)
		if hit.is_empty():
			_compression[i] = 0.0
			_contact[i] = false
			_normals[i] = Vector3.ZERO
			continue
		var point: Vector3 = hit.position
		var distance := (mount - point).dot(up)
		_compression[i] = clampf(reach - distance, 0.0, travel + 0.08)
		_contact[i] = true
		_normals[i] = hit.normal
		hits[i] = {"point": point, "normal": hit.normal}
		grounded += 1
	var driven := 4
	for i in 4:
		if hits[i] == null:
			continue
		var front := i < 2
		var x := _compression[i]
		var mount_velocity := state.get_velocity_at_local_position(xf * WHEELS[i] - origin)
		var speed_x := -mount_velocity.dot(up)
		var force := _rate * x + (_damp_bump if speed_x > 0.0 else _damp_rebound) * speed_x
		var stop := x - travel * 0.85
		if stop > 0.0:
			force += _rate * 8.0 * stop + _damp_bump * 2.0 * maxf(speed_x, 0.0)
		var pair := i ^ 1
		force += ANTI_ROLL * _rate * (x - _compression[pair]) * (1.0 if _contact[pair] else 0.0)
		force = clampf(force, 0.0, MASS * 12.0 * 9.8)
		var contact: Vector3 = hits[i].point
		var normal: Vector3 = (hits[i].normal as Vector3).normalized()
		body.apply_force(up * force, contact - origin)
		var heading := forward.rotated(up, _steer) if front else forward
		var along := (heading - normal * heading.dot(normal)).normalized()
		var side := along.cross(normal)
		var contact_velocity := state.get_velocity_at_local_position(contact - origin)
		var v_long := contact_velocity.dot(along)
		var v_lat := contact_velocity.dot(side)
		var quarter := MASS * 0.25
		var grip := GRIP_FRONT if front else GRIP_REAR
		var locked := false
		if hand and not front:
			grip *= HANDBRAKE_GRIP
			locked = true
		var lateral := -v_lat * LATERAL_STIFFNESS * quarter
		var longitudinal := 0.0
		if throttle > 0.0 and not (locked and occupied):
			var share := maxf(0.0, 1.0 - pow(maxf(forward_speed_now, 0.0) / TOP_MPS, 2.0))
			longitudinal += throttle * MASS * ACCEL_MPS2 * share / float(driven)
		elif throttle < 0.0:
			var share_back := maxf(0.0, 1.0 - pow(maxf(-forward_speed_now, 0.0) / REVERSE_TOP_MPS, 2.0))
			longitudinal += throttle * MASS * REVERSE_ACCEL_MPS2 * share_back / float(driven)
		var stopping := 0.0
		if braking or locked:
			stopping = BRAKE_MPS2 * quarter
		elif is_zero_approx(throttle):
			stopping = COAST_MPS2 * quarter
		if stopping > 0.0:
			longitudinal -= signf(v_long) * minf(stopping, absf(v_long) * quarter / dt)
		var tyre := Vector2(lateral, longitudinal)
		var limit := grip * force
		if tyre.length() > limit:
			tyre *= limit / maxf(tyre.length(), 0.001)
		body.apply_force(side * tyre.x + along * tyre.y, contact - origin)
		_spin[i] = 0.0 if locked else _spin[i] - v_long / WHEEL_RADIUS * dt
	var speed_now := velocity.length()
	if speed_now > 0.1:
		body.apply_central_force(-velocity * speed_now * DRAG * MASS)
	if grounded >= 2:
		body.apply_central_force(-up * DOWNFORCE * forward_speed_now * forward_speed_now * MASS)
	if grounded >= 3 and not hand and occupied:
		var wanted := forward_speed_now * tan(_steer) / 2.8
		var yaw_rate := body.angular_velocity.dot(up)
		var excess := yaw_rate - wanted
		if signf(excess) == signf(yaw_rate) and absf(yaw_rate) > absf(wanted):
			body.apply_torque(-up * excess * YAW_ASSIST * body.inertia.y)
	for i in 4:
		var y := WHEELS[i].y + TRAVEL_BUMP_M - (travel - _compression[i]) if _contact[i] else WHEELS[i].y - _droop
		var steer_basis := Basis(Vector3.UP, _steer if i < 2 else 0.0)
		_wheel_nodes[i].transform = Transform3D(steer_basis * Basis(Vector3.RIGHT, _spin[i]) * Basis(Vector3.BACK, PI * 0.5), Vector3(WHEELS[i].x, y, WHEELS[i].z))
