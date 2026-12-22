class_name WheeledCar
extends Car
## A car whose wheels are rigid bodies that touch the ground: four cylinders
## (or spheres) joined to the chassis by Generic6DOFJoint3D, each free to spin
## about its axle and to slide along the chassis' up within its suspension
## travel; the front pair also turns about the up axis to the steering angle
## lock (the joint's limits closed on the steering angle each tick). Spring,
## damper, drive and brake are forces and torques this script applies between
## chassis and wheel each tick. The tyres' grip is the
## contact friction between wheel and ground: whatever the triangles' edges do
## to a rolling shape, this car feels.

const MASS := 1450.0
const WHEEL_MASS := 25.0
const WHEEL_RADIUS := 0.34
const WHEEL_WIDTH := 0.22
const WHEELS: Array[Vector3] = [Vector3(-0.78, 0.34, -1.35), Vector3(0.78, 0.34, -1.35), Vector3(-0.78, 0.34, 1.45), Vector3(0.78, 0.34, 1.45)]
const RIDE_HZ := 1.35
const DAMPING := 0.5
const TRAVEL_UP_M := 0.12
const TRAVEL_DOWN_M := 0.15
const STEER_MAX := deg_to_rad(32.0)
const STEER_MIN := deg_to_rad(7.0)
const STEER_FULL_SPEED_MPS := 35.0
const STEER_RATE := 2.5
const TOP_MPS := 40.0
const ACCEL_MPS2 := 7.0
const BRAKE_MPS2 := 9.0
const DRAG := 0.00035
const FRICTION := 1.1

## Steering ignores the driver input and takes this angle (rad) when set (tests).
var steer_override := NAN
var spheres := false
var wheels: Array[RigidWheel] = []
var _joints: Array[Generic6DOFJoint3D] = []
var _rate := 0.0
var _damp := 0.0
var _preload := 0.0
var _steer := 0.0


class RigidWheel:
	extends RigidBody3D
	## The ground normal of this tick's contacts (their mean), or zero.
	var normal := Vector3.ZERO

	func _integrate_forces(state: PhysicsDirectBodyState3D) -> void:
		var sum := Vector3.ZERO
		for c in state.get_contact_count():
			sum += state.get_contact_local_normal(c)
		normal = sum.normalized() if sum != Vector3.ZERO else Vector3.ZERO


func _init(sphere_wheels := false) -> void:
	spheres = sphere_wheels
	body = make_chassis(MASS, Color(0.15, 0.35, 0.75), 0.3)
	add_child(body)
	body.center_of_mass_mode = RigidBody3D.CENTER_OF_MASS_MODE_CUSTOM
	body.center_of_mass = Vector3(0.0, 0.45, 0.05)
	var g := float(ProjectSettings.get_setting("physics/3d/default_gravity", 9.8))
	var quarter := (MASS + 4.0 * WHEEL_MASS) * 0.25
	var omega := TAU * RIDE_HZ
	_rate = quarter * omega * omega
	_damp = 2.0 * DAMPING * sqrt(_rate * quarter)
	_preload = MASS * 0.25 * g
	var surface := PhysicsMaterial.new()
	surface.friction = FRICTION
	surface.bounce = 0.0
	var tyre := wheel_mesh(WHEEL_RADIUS, WHEEL_WIDTH)
	for i in 4:
		var wheel := RigidWheel.new()
		wheel.name = "Wheel%d" % i
		wheel.mass = WHEEL_MASS
		wheel.collision_layer = LAYER
		wheel.collision_mask = WorldLoader.WORLD_LAYER | WorldLoader.EDGE_LAYER
		wheel.continuous_cd = true
		wheel.can_sleep = false
		wheel.contact_monitor = true
		wheel.max_contacts_reported = 4
		wheel.physics_material_override = surface
		var collision := CollisionShape3D.new()
		if spheres:
			var sphere := SphereShape3D.new()
			sphere.radius = WHEEL_RADIUS
			collision.shape = sphere
		else:
			var cylinder := CylinderShape3D.new()
			cylinder.radius = WHEEL_RADIUS
			cylinder.height = WHEEL_WIDTH
			collision.shape = cylinder
			collision.rotation = Vector3(0.0, 0.0, PI * 0.5)
		wheel.add_child(collision)
		var visual := MeshInstance3D.new()
		visual.gi_mode = GeometryInstance3D.GI_MODE_DYNAMIC
		visual.mesh = tyre
		visual.rotation = Vector3(0.0, 0.0, PI * 0.5)
		wheel.add_child(visual)
		add_child(wheel)
		wheels.append(wheel)


## Puts chassis and wheels down at `at` with no motion, and joins them anew
## (the car node itself stays at the world origin).
func place(at: Transform3D) -> void:
	for joint in _joints:
		remove_child(joint)
		joint.free()
	_joints.clear()
	body.transform = at
	body.linear_velocity = Vector3.ZERO
	body.angular_velocity = Vector3.ZERO
	for i in 4:
		var wheel := wheels[i]
		wheel.transform = Transform3D(at.basis, at * WHEELS[i])
		wheel.linear_velocity = Vector3.ZERO
		wheel.angular_velocity = Vector3.ZERO
		var joint := Generic6DOFJoint3D.new()
		joint.transform = wheel.transform
		add_child(joint)
		joint.node_a = joint.get_path_to(body)
		joint.node_b = joint.get_path_to(wheel)
		for axis in ["x", "z"]:
			joint.set("linear_limit_%s/upper_distance" % axis, 0.0)
			joint.set("linear_limit_%s/lower_distance" % axis, 0.0)
		joint.set("linear_limit_y/lower_distance", -TRAVEL_DOWN_M)
		joint.set("linear_limit_y/upper_distance", TRAVEL_UP_M)
		joint.set("angular_limit_x/enabled", false)
		joint.set("angular_limit_z/upper_angle", 0.0)
		joint.set("angular_limit_z/lower_angle", 0.0)
		joint.set("angular_limit_y/upper_angle", 0.0)
		joint.set("angular_limit_y/lower_angle", 0.0)
		_joints.append(joint)
	_steer = 0.0


func frame_bodies() -> Array[RigidBody3D]:
	var out: Array[RigidBody3D] = [body]
	out.append_array(wheels)
	return out


## A re-base: the bodies (Car.carry_frame) and the joints between them, which
## stand where place() made them (rebase_test's frame check found them left).
func carry_frame(carry: Callable) -> void:
	super(carry)
	for joint in _joints:
		joint.global_position = carry.call(joint.global_position)
		joint.reset_physics_interpolation()


func launch(speed: float) -> void:
	var velocity := -body.global_transform.basis.z * speed
	body.linear_velocity = velocity
	for wheel in wheels:
		wheel.linear_velocity = velocity
		wheel.angular_velocity = body.global_transform.basis.x * (-speed / WHEEL_RADIUS)


func rids() -> Array[RID]:
	var list: Array[RID] = [body.get_rid()]
	for wheel in wheels:
		list.append(wheel.get_rid())
	return list


func wheel_normals() -> Array[Vector3]:
	var list: Array[Vector3] = []
	for wheel in wheels:
		list.append(wheel.normal)
	return list


func _physics_process(dt: float) -> void:
	var xf := body.global_transform
	var up := xf.basis.y
	var axle := xf.basis.x
	var forward_speed_now := forward_speed()
	var pace := clampf(absf(forward_speed_now) / STEER_FULL_SPEED_MPS, 0.0, 1.0)
	var target := -steer_input * lerpf(STEER_MAX, STEER_MIN, pace) if occupied else 0.0
	_steer = move_toward(_steer, target, STEER_RATE * dt)
	if not is_nan(steer_override):
		_steer = clampf(steer_override, -STEER_MAX, STEER_MAX)
	var throttle := 0.0
	var braking := not occupied or handbrake
	if occupied:
		if drive_input > 0.1:
			braking = braking or forward_speed_now < -1.0
			throttle = drive_input if forward_speed_now >= -1.0 else 0.0
		elif drive_input < -0.1:
			braking = braking or forward_speed_now > 1.0
			throttle = drive_input if forward_speed_now <= 1.0 else 0.0
	for i in 4:
		var wheel := wheels[i]
		var mount := xf * WHEELS[i]
		var offset := (wheel.global_position - mount).dot(up)
		var mount_velocity := body.linear_velocity + body.angular_velocity.cross(mount - (xf * body.center_of_mass))
		var closing := (wheel.linear_velocity - mount_velocity).dot(up)
		# The damper's force never more than stops the wheel's motion relative
		# to the chassis in one tick: explicit damping on a light wheel would
		# otherwise overshoot and pump energy in.
		var damping := clampf(_damp * closing, -absf(closing) * WHEEL_MASS / dt, absf(closing) * WHEEL_MASS / dt)
		var force := maxf(0.0, _preload + _rate * offset + damping)
		body.apply_force(up * force, mount - xf.origin)
		wheel.apply_central_force(-up * force)
		# Steering: the joint's turning limits closed on the angle (the joint
		# measures the wheel's turn the other way round).
		var spin_axis := wheel.global_transform.basis.x
		if i < 2:
			var joint := _joints[i]
			joint.set("angular_limit_y/upper_angle", -_steer)
			joint.set("angular_limit_y/lower_angle", -_steer)
		# Drive on all four and brakes: torque about the wheel's own axle;
		# rolling forward is a negative spin about it.
		var spin := (wheel.angular_velocity - body.angular_velocity).dot(spin_axis)
		var drive := 0.0
		if throttle > 0.0:
			drive = -throttle * MASS * ACCEL_MPS2 * WHEEL_RADIUS * 0.25 * maxf(0.0, 1.0 - pow(maxf(forward_speed_now, 0.0) / TOP_MPS, 2.0))
		elif throttle < 0.0:
			drive = -throttle * MASS * ACCEL_MPS2 * 0.5 * WHEEL_RADIUS * 0.25
		elif braking:
			var inertia := WHEEL_MASS * WHEEL_RADIUS * WHEEL_RADIUS * 0.5
			var limit := MASS * BRAKE_MPS2 * WHEEL_RADIUS * 0.25
			drive = -signf(spin) * minf(limit, absf(spin) * (inertia + MASS * 0.25 * WHEEL_RADIUS * WHEEL_RADIUS) / dt)
		wheel.apply_torque(spin_axis * drive)
		body.apply_torque(-spin_axis * drive)
	var velocity := body.linear_velocity
	if velocity.length() > 0.1:
		body.apply_central_force(-velocity * velocity.length() * DRAG * MASS)
