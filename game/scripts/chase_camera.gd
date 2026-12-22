class_name ChaseCamera
extends Node3D
## The chase camera while driving (ported in part from the owner's game): a
## pivot over the car, a SpringArm3D that stops at the world (the car itself
## left out) and a Camera3D. Its yaw swings behind the car's heading, slowly
## when the car creeps and briskly at speed; with speed the view widens and
## the arm lengthens a little.

const PITCH_REST := deg_to_rad(-10.0)
const FOLLOW_SLOW_S := 1.0
const FOLLOW_FAST_S := 0.3
const FOLLOW_SPEED_MPS := 10.0
const FOV := 70.0
const FOV_WIDEN := 10.0
const PULL_BACK_M := 1.2
const SPEED_FULL_MPS := 30.0

var spring_arm: SpringArm3D
var camera: Camera3D
var car: Car
var _yaw := 0.0
var _speed_share := 0.0


func _init() -> void:
	top_level = true
	# Placed every frame from the car's interpolated transform, so not
	# interpolated itself (the engine's camera recipe; else it judders).
	physics_interpolation_mode = Node.PHYSICS_INTERPOLATION_MODE_OFF
	spring_arm = SpringArm3D.new()
	spring_arm.margin = 0.15
	spring_arm.spring_length = 6.0
	spring_arm.collision_mask = WorldLoader.WORLD_LAYER
	spring_arm.rotation = Vector3(PITCH_REST, 0.0, 0.0)
	add_child(spring_arm)
	camera = Camera3D.new()
	camera.fov = FOV
	camera.near = 0.08
	camera.far = 6000.0
	spring_arm.add_child(camera)


func attach(to: Car) -> void:
	car = to
	for rid in car.rids():
		spring_arm.add_excluded_object(rid)
	var forward := -car.body.global_transform.basis.z
	_yaw = atan2(-forward.x, -forward.z)
	_place(0.0)
	camera.current = true


func _process(delta: float) -> void:
	if car != null:
		_place(delta)


func _place(delta: float) -> void:
	var xf := car.body.get_global_transform_interpolated()
	var velocity := car.body.linear_velocity
	var planar := Vector2(velocity.x, velocity.z).length()
	var forward := -xf.basis.z
	var target := _yaw
	if Vector2(forward.x, forward.z).length() > 0.2:
		target = atan2(-forward.x, -forward.z)
	var tau := lerpf(FOLLOW_SLOW_S, FOLLOW_FAST_S, clampf(planar / FOLLOW_SPEED_MPS, 0.0, 1.0))
	_yaw = target if delta == 0.0 else lerp_angle(_yaw, target, 1.0 - exp(-delta / tau))
	_speed_share = lerpf(_speed_share, clampf(planar / SPEED_FULL_MPS, 0.0, 1.0), 1.0 - exp(-delta / 0.5))
	global_position = xf.origin + Vector3.UP * (car.height_m + 0.5)
	rotation = Vector3(0.0, _yaw, 0.0)
	spring_arm.spring_length = 6.0 + PULL_BACK_M * _speed_share
	camera.fov = FOV + FOV_WIDEN * _speed_share
