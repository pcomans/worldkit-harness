class_name PlayerCamera
extends Node3D
## The on-foot camera (ported from the owner's game): a pivot over the player,
## a SpringArm3D that stops at the world and a Camera3D; the mouse turns it
## while the pointer is captured. The pivot itself is swept out from inside
## the player's capsule, so a low ceiling cannot put it above the ceiling.

@export_range(0.0005, 0.01, 0.0001) var look_sensitivity := 0.003
@export_range(-89.0, 0.0, 1.0) var minimum_pitch_degrees := -60.0
@export_range(0.0, 89.0, 1.0) var maximum_pitch_degrees := 25.0
## The camera's pitch at rest (degrees): above and behind the player, looking
## a little down at it. The jetpack's flight counts it as level
## (flight_forward).
const REST_PITCH_DEG := -8.0

var spring_arm: SpringArm3D
var camera: Camera3D

var _input_enabled := false
var _rest_position := Vector3.ZERO
var _player_collision: CollisionShape3D
var _pivot_clearance := SphereShape3D.new()
var _pivot_query := PhysicsShapeQueryParameters3D.new()


func _init() -> void:
	# Turned by the mouse outside the physics tick, so not interpolated
	# itself; the player under it still is, and carries it smoothly.
	physics_interpolation_mode = Node.PHYSICS_INTERPOLATION_MODE_OFF
	spring_arm = SpringArm3D.new()
	spring_arm.name = "SpringArm3D"
	spring_arm.rotation_degrees = Vector3(REST_PITCH_DEG, 0.0, 0.0)
	spring_arm.spring_length = 5.5
	spring_arm.margin = 0.15
	spring_arm.collision_mask = WorldLoader.WORLD_LAYER
	add_child(spring_arm)
	camera = Camera3D.new()
	camera.name = "Camera3D"
	camera.fov = 70.0
	camera.near = 0.08
	camera.far = 6000.0
	spring_arm.add_child(camera)


func _ready() -> void:
	set_process_unhandled_input(false)
	_rest_position = position
	var player := get_parent() as CollisionObject3D
	spring_arm.add_excluded_object(player.get_rid())
	_player_collision = player.get_node("CollisionShape3D") as CollisionShape3D
	_pivot_query.exclude = [player.get_rid()]
	process_physics_priority = player.process_physics_priority + 1
	spring_arm.process_physics_priority = process_physics_priority + 1
	_pivot_query.shape = _pivot_clearance
	_pivot_query.margin = 0.001
	_pivot_clearance.radius = spring_arm.margin
	spring_arm.shape = _pivot_clearance


func _physics_process(_delta: float) -> void:
	var size := camera.get_viewport().get_visible_rect().size
	var aspect := size.x / maxf(size.y, 1.0)
	var half_height := camera.near * tan(deg_to_rad(camera.fov * 0.5))
	var half_width := half_height * aspect
	_pivot_clearance.radius = maxf(spring_arm.margin, Vector3(half_width, half_height, camera.near).length() + 0.01)
	var anchor := _player_collision.global_position
	var desired := get_parent_node_3d().to_global(_rest_position)
	_pivot_query.transform = Transform3D(Basis.IDENTITY, anchor)
	_pivot_query.motion = desired - anchor
	_pivot_query.collision_mask = spring_arm.collision_mask
	var fractions := get_world_3d().direct_space_state.cast_motion(_pivot_query)
	if fractions[0] >= 1.0:
		position = _rest_position
	else:
		var distance := _pivot_query.motion.length()
		global_position = anchor + _pivot_query.motion * maxf(0.0, fractions[0] - 0.005 / maxf(distance, 0.001))


func set_input_enabled(enabled: bool) -> void:
	_input_enabled = enabled
	set_process_unhandled_input(enabled)


func planar_forward() -> Vector3:
	var forward := -global_transform.basis.z
	forward.y = 0.0
	return forward.normalized()


func planar_right() -> Vector3:
	var right := global_transform.basis.x
	right.y = 0.0
	return right.normalized()


## The jetpack's flight direction (a unit vector): where the camera looks,
## its pitch counted from REST_PITCH_DEG, so the camera at rest flies level
## and looking up or down from there climbs or dives. Counted from level
## instead, a flight with the camera at rest sank 8 degrees, 21 m/s at
## 150 m/s, into the water short of land across it.
func flight_forward() -> Vector3:
	var pitch := spring_arm.rotation.x - deg_to_rad(REST_PITCH_DEG)
	return -(global_transform.basis * Basis(Vector3.RIGHT, pitch)).z.normalized()


func get_camera() -> Camera3D:
	return camera


func apply_look_delta(relative: Vector2) -> void:
	rotation.y -= relative.x * look_sensitivity
	spring_arm.rotation.x = clampf(spring_arm.rotation.x - relative.y * look_sensitivity, deg_to_rad(minimum_pitch_degrees), deg_to_rad(maximum_pitch_degrees))


func _unhandled_input(event: InputEvent) -> void:
	if not _input_enabled or Input.mouse_mode != Input.MOUSE_MODE_CAPTURED:
		return
	if event is InputEventMouseMotion:
		apply_look_delta((event as InputEventMouseMotion).relative)
