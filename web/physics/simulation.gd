extends Node3D

var bridge: JavaScriptObject
var open_view: JavaScriptObject
var bodies := {}
var player: PlayerController
var cars: Array[Car] = []
var driving: Car
const ENTER_REACH_M := 4.0
var running := false
var visuals: Array[MeshInstance3D] = []
var chase: ChaseCamera

func _ready() -> void:
	process_priority = 10 # After ChaseCamera._process.
	get_viewport().disable_3d = true
	bridge = JavaScriptBridge.get_interface("window").parent.worldkitSimulation
	# Compare a near and a distant hit on a WorldBoundaryShape3D, as the
	# native game's physics fingerprint does. Jolt's boundary is finite.
	var probe := StaticBody3D.new()
	var test := CollisionShape3D.new()
	test.shape = WorldBoundaryShape3D.new()
	probe.add_child(test)
	add_child(probe)
	await get_tree().physics_frame
	await get_tree().physics_frame
	var jolt := not _ray(0, 0, 10).is_empty() and _ray(5000, 0, 10).is_empty()
	probe.queue_free()
	if not jolt:
		bridge.fail("Godot web physics did not pass the Jolt check")
		return
	running = true
	open_view = JavaScriptBridge.create_callback(_open_view)
	bridge.ready(open_view)


# Read the visible camera at click time. The simulation viewport is only 2x2.
func _open_view(args: Array) -> void:
	var site: String = args[0]
	var forward := Vector3(args[4], args[5], args[6])
	var report := ViewLinks.report({
		"camera": "car" if driving != null else "player",
		"lat": args[1], "lon": args[2], "height": args[3], "above_ground": null,
		"look_at": {"lat": args[1], "lon": args[2], "height": args[3], "distance": 0.0},
		"heading": ViewLinks.heading_of(forward), "pitch": ViewLinks.pitch_of(forward),
		"fov": args[7], "hfov": ViewLinks.hfov_of(args[7], args[8]),
	})
	bridge.openLink(report[site])

func _ray(x: float, z: float, y: float) -> Dictionary:
	var query := PhysicsRayQueryParameters3D.create(Vector3(x,y,z), Vector3(x,y-200,z), WorldLoader.WORLD_LAYER)
	return get_world_3d().direct_space_state.intersect_ray(query)

func _install(job: JavaScriptObject) -> void:
	var body := StaticBody3D.new()
	body.position = Vector3(job.x,0,job.z)
	body.collision_layer = WorldLoader.WORLD_LAYER
	var data := JavaScriptBridge.js_buffer_to_packed_byte_array(job.buffer).to_vector3_array()
	var offset := 0
	for spec in JSON.parse_string(job.shapes):
		var collider := CollisionShape3D.new()
		var count := int(spec[1])
		var points := data.slice(offset,offset+count)
		offset += count
		if spec[0] == "convex":
			var hull := ConvexPolygonShape3D.new()
			hull.points = points
			collider.shape = hull
		else:
			var mesh := ConcavePolygonShape3D.new()
			mesh.backface_collision = spec[0] == "trimesh_backface"
			mesh.set_faces(points)
			collider.shape = mesh
		body.add_child(collider)
	add_child(body)
	bodies[job.id] = body

# Transfer the actual surfaces built by PlayerController and Car once.
# Per frame only transforms cross the bridge, including the wheel suspension.
func _send_meshes(actor: Node3D) -> void:
	for node in actor.find_children("*", "MeshInstance3D", true, false):
		var visual := node as MeshInstance3D
		var mesh := visual.mesh
		for surface in mesh.get_surface_count():
			var material := visual.get_active_material(surface) as StandardMaterial3D
			var arrays := mesh.surface_get_arrays(surface)
			var vertices: PackedVector3Array = arrays[Mesh.ARRAY_VERTEX]
			var normals: PackedVector3Array = arrays[Mesh.ARRAY_NORMAL]
			var indices = arrays[Mesh.ARRAY_INDEX]
			var color := material.albedo_color
			bridge.surface(visuals.size(), JSON.stringify({
				"position": vertices.to_byte_array().to_float32_array(),
				"normal": normals.to_byte_array().to_float32_array(),
				"index": indices if indices != null else [],
				"rgb": [color.r, color.g, color.b],
				"metalness": material.metallic, "roughness": material.roughness,
			}))
			visuals.append(visual)

func _physics_process(_dt: float) -> void:
	if not running:
		return
	var job = bridge.next()
	if job != null:
		match str(job.type):
			"put":
				_install(job)
			"drop":
				if bodies.has(job.id):
					bodies[job.id].queue_free()
					bodies.erase(job.id)
			"spawn":
				_spawn(job)
	if player == null:
		return
	var key = bridge.key()
	while key != null:
		var event := InputEventKey.new()
		event.physical_keycode = OS.find_keycode_from_string(key.name)
		event.pressed = key.pressed
		Input.parse_input_event(event)
		key = bridge.key()
	if driving == null:
		player.camera_rig.apply_look_delta(Vector2(bridge.look_x,bridge.look_y))
	else:
		driving.drive_input = Input.get_axis("move_back", "move_forward")
		driving.steer_input = Input.get_axis("move_left", "move_right")
		driving.handbrake = Input.is_action_pressed("handbrake")
		player.global_position = driving.seat_position()
	bridge.look_x = 0
	bridge.look_y = 0


func _spawn(job: JavaScriptObject) -> void:
	var at := Vector3(job.x,job.y,job.z)
	var basis := Basis(Vector3.UP, job.yaw)
	var side := at - basis.x * 3.5 + basis.z * 3.0
	var hit := _ray(side.x,side.z,side.y + 2.0)
	if hit.is_empty():
		bridge.fail("No ground beside the car start")
		return
	player = PlayerController.new()
	add_child(player)
	JetVisual.attach(player)
	player.global_position = hit.position + Vector3.UP * 0.05
	player.camera_rig.rotation.y = job.yaw
	player.get_camera().current = true
	player.reset_physics_interpolation()
	_send_meshes(player)
	chase = ChaseCamera.new()
	add_child(chase)
	for k in 2:
		var spot := at + basis.z * (8.0 * k)
		hit = _ray(spot.x,spot.z,spot.y + 2.0)
		if hit.is_empty():
			continue
		var car: Car = RaycastCar.new() if k == 0 else WheeledCar.new()
		add_child(car)
		car.place(Transform3D(basis, hit.position + Vector3.UP * 0.5))
		cars.append(car)
		_send_meshes(car)


func _unhandled_input(event: InputEvent) -> void:
	if player == null or not event.is_action_pressed("enter_exit"):
		return
	if driving != null:
		exit_car()
	else:
		var nearest := _nearest_car()
		if nearest != null:
			enter_car(nearest)


func _nearest_car() -> Car:
	var best: Car = null
	var best_distance := ENTER_REACH_M + 2.5
	for car in cars:
		var distance := car.body.global_position.distance_to(player.global_position)
		if distance < best_distance:
			best = car
			best_distance = distance
	return best


func enter_car(car: Car) -> void:
	driving = car
	car.occupied = true
	player.set_enabled(false)
	chase.attach(car)


func exit_car() -> void:
	var car := driving
	driving = null
	car.occupied = false
	car.drive_input = 0.0
	car.steer_input = 0.0
	car.handbrake = false
	var xf := car.body.global_transform
	var out := xf.origin - xf.basis.x * (car.width_m * 0.5 + 1.0)
	var hit := _ray(out.x,out.z,xf.origin.y + 3.0)
	out.y = xf.origin.y + 0.5 if hit.is_empty() else hit.position.y + 0.05
	player.global_position = out
	player.set_enabled(true)
	chase.car = null
	player.get_camera().current = true


func _process(_delta: float) -> void:
	if player == null:
		return
	for i in visuals.size():
		var xf := visuals[i].get_global_transform_interpolated()
		var rot := xf.basis.get_rotation_quaternion()
		var pos := xf.origin
		bridge.part(i,pos.x,pos.y,pos.z,rot.x,rot.y,rot.z,rot.w,visuals[i].is_visible_in_tree())
	var camera := player.get_camera() if driving == null else chase.camera
	var focus := player.global_position if driving == null else driving.body.global_position
	var view := camera.get_global_transform_interpolated()
	var q := view.basis.get_rotation_quaternion()
	var p := view.origin
	bridge.pose(p.x,p.y,p.z,q.x,q.y,q.z,q.w,camera.fov,camera.near,focus.x,focus.y,focus.z)
