class_name Car
extends Node3D
## What the game, the chase camera and the tests need from a car, whatever
## holds its wheels to the ground: the chassis body, driver input, where the
## driver sits and each wheel's ground contact this tick.

const LAYER := 1 << 2

## Driver input: drive -1..1 (S..W), steer -1..1 (A..D, positive right).
var drive_input := 0.0
var steer_input := 0.0
var handbrake := false
var occupied := false
var body: RigidBody3D
var height_m := 1.44
var length_m := 4.6
var width_m := 1.8
## Where the car last stood on all four wheels inside the cell (set by the
## game); a car that falls off the world is put back here.
var safe := Transform3D()


## Puts the car down at `at` (its chassis frame; front -Z) with no motion.
func place(at: Transform3D) -> void:
	body.global_transform = at
	safe = at
	body.linear_velocity = Vector3.ZERO
	body.angular_velocity = Vector3.ZERO


## The bodies that move with the car (WorldLoader's re-base moves them all).
func frame_bodies() -> Array[RigidBody3D]:
	return [body]


## A re-base (WorldLoader.MOVES_WITH_FRAME): every position the car owns
## carried by the switch's map `carry`, as every other position is: each
## body (keeping its motion) and where it last stood safely.
func carry_frame(carry: Callable) -> void:
	for b in frame_bodies():
		b.global_position = carry.call(b.global_position)
		b.reset_physics_interpolation()
	safe.origin = carry.call(safe.origin)


## Sets the car rolling forward at `speed` (m/s), as placed.
func launch(speed: float) -> void:
	body.linear_velocity = -body.global_transform.basis.z * speed


## The bodies the car is made of (for camera arms and queries to skip).
func rids() -> Array[RID]:
	return [body.get_rid()]


## Per wheel (front left, front right, rear left, rear right): the ground's
## normal under it this tick, or Vector3.ZERO in the air.
func wheel_normals() -> Array[Vector3]:
	return [Vector3.ZERO, Vector3.ZERO, Vector3.ZERO, Vector3.ZERO]


func grounded_wheels() -> int:
	var n := 0
	for normal in wheel_normals():
		if normal != Vector3.ZERO:
			n += 1
	return n


func forward_speed() -> float:
	return body.linear_velocity.dot(-body.global_transform.basis.z)


func seat_position() -> Vector3:
	return body.global_transform * Vector3(-0.38, 0.55, -0.15)


## The car's hull: two convex hulls in the chassis frame (front -Z), the lower
## body with its nose and tail raked up so kerbs don't snag, and the cabin
## (the owner's game's sedan profile).
static func hulls(length: float, width: float, bottom: float) -> Array[PackedVector3Array]:
	var half_l := length * 0.5
	var hw := width * 0.49
	var belt := 0.93
	var deck := 1.03
	var cab := [1.42, 2.3, 3.35, 3.98]
	var roof := 1.44
	var lower := PackedVector3Array()
	for sx: float in [-1.0, 1.0]:
		lower.append(Vector3(sx * hw, bottom, -half_l + 0.42))
		lower.append(Vector3(sx * hw, bottom, half_l - 0.36))
		lower.append(Vector3(sx * hw, bottom + 0.17, -half_l))
		lower.append(Vector3(sx * hw, bottom + 0.17, half_l))
		lower.append(Vector3(sx * hw * 0.97, belt, -half_l + 0.06))
		lower.append(Vector3(sx * hw * 0.97, deck, half_l - 0.04))
	var cabin := PackedVector3Array()
	for sx: float in [-1.0, 1.0]:
		cabin.append(Vector3(sx * hw * 0.9, belt - 0.02, -half_l + cab[0]))
		cabin.append(Vector3(sx * hw * 0.9, deck - 0.02, -half_l + cab[3]))
		cabin.append(Vector3(sx * hw * 0.78, roof, -half_l + cab[1]))
		cabin.append(Vector3(sx * hw * 0.78, roof, -half_l + cab[2]))
	return [lower, cabin]


## The chassis body with its hulls and a visual made from them.
func make_chassis(mass: float, color: Color, bottom: float) -> RigidBody3D:
	var chassis := RigidBody3D.new()
	chassis.name = "Chassis"
	chassis.mass = mass
	chassis.collision_layer = LAYER
	chassis.collision_mask = WorldLoader.WORLD_LAYER | WorldLoader.EDGE_LAYER | LAYER | PlayerController.PLAYER_LAYER
	chassis.continuous_cd = true
	chassis.can_sleep = false
	var surface := PhysicsMaterial.new()
	surface.friction = 0.4
	surface.bounce = 0.25
	chassis.physics_material_override = surface
	var material := StandardMaterial3D.new()
	material.albedo_color = color
	for hull in hulls(length_m, width_m, bottom):
		var shape := ConvexPolygonShape3D.new()
		shape.points = hull
		var collision := CollisionShape3D.new()
		collision.shape = shape
		chassis.add_child(collision)
		var visual := MeshInstance3D.new()
		visual.gi_mode = GeometryInstance3D.GI_MODE_DYNAMIC
		var hull_mesh := ArrayMesh.new()
		var st := SurfaceTool.new()
		st.begin(Mesh.PRIMITIVE_TRIANGLES)
		for f in _hull_faces(hull):
			st.add_vertex(f)
		st.generate_normals()
		st.set_material(material)
		st.commit(hull_mesh)
		visual.mesh = hull_mesh
		chassis.add_child(visual)
	return chassis


## A convex hull's triangles, clockwise from outside (Godot's front).
static func _hull_faces(points: PackedVector3Array) -> PackedVector3Array:
	var center := Vector3.ZERO
	for p in points:
		center += p
	center /= points.size()
	var out := PackedVector3Array()
	var n := points.size()
	for i in n:
		for j in range(i + 1, n):
			for k in range(j + 1, n):
				var a := points[i]
				var b := points[j]
				var c := points[k]
				var normal := (b - a).cross(c - a)
				if normal.length_squared() < 1e-8:
					continue
				normal = normal.normalized()
				var d := normal.dot(a)
				var front := 0
				var back := 0
				for m in n:
					var s := normal.dot(points[m]) - d
					if s > 1e-4:
						front += 1
					elif s < -1e-4:
						back += 1
				if front > 0 and back > 0:
					continue
				var outward := normal if back > 0 else -normal
				if outward.dot(a - center) < 0.0:
					outward = -outward
				if (b - a).cross(c - a).dot(outward) > 0.0:
					out.append_array([a, c, b])
				else:
					out.append_array([a, b, c])
	return out


static func wheel_mesh(radius: float, width: float) -> Mesh:
	var mesh := CylinderMesh.new()
	mesh.top_radius = radius
	mesh.bottom_radius = radius
	mesh.height = width
	mesh.radial_segments = 16
	var material := StandardMaterial3D.new()
	material.albedo_color = Color(0.08, 0.08, 0.08)
	mesh.material = material
	return mesh
