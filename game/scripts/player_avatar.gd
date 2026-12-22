class_name PlayerAvatar
extends Node3D
## Visual only. The controller owns movement, collision and facing.
const MODEL := preload("res://textures/player/avatar.glb")
var _animator: AnimationPlayer
var _exhaust := Node3D.new()
var _stride_m := {}
var _glide := 0.0


func _init() -> void:
	var model := MODEL.instantiate()
	add_child(model)
	# The scene importer leaves vertex tint off on the first surface.
	var body: MeshInstance3D = model.get_node("Bip01/Skeleton3D/m019_hipoly_81_bones")
	for i in body.mesh.get_surface_count():
		var material := body.mesh.surface_get_material(i) as StandardMaterial3D
		material.vertex_color_use_as_albedo = true
	_animator = model.get_node("AnimationPlayer")
	# Imported resources are shared across players. Keep the unmodified
	# clips available to the next instance, including after a teleport.
	var library := AnimationLibrary.new()
	for name in [&"Idle", &"Walk", &"Run", &"Hover"]:
		var clip := _animator.get_animation(name).duplicate() as Animation
		clip.loop_mode = Animation.LOOP_LINEAR
		if name in [&"Walk", &"Run"]:
			_stride_m[name] = _make_in_place(clip)
		library.add_animation(name, clip)
	_animator.remove_animation_library(&"")
	_animator.add_animation_library(&"", library)
	_animator.play(&"Idle")
	var spine := BoneAttachment3D.new()
	var skeleton: Skeleton3D = model.get_node("Bip01/Skeleton3D")
	skeleton.add_child(spine)
	spine.bone_name = "Bip01 Spine2"
	var pack := Node3D.new()
	spine.add_child(pack)
	# Rocketbox bones use centimetres with X up and Y facing forward.
	pack.transform = Transform3D(Basis(Vector3.BACK, Vector3.RIGHT, Vector3.UP).scaled(Vector3.ONE * 100.0), Vector3(0, -16, 0))
	_build_pack(pack)


# The retargeted pelvis advances along local X in centimetres. Remove
# only the linear travel, keeping sway and vertical movement in the cycle.
static func _make_in_place(clip: Animation) -> float:
	var track := clip.find_track(^"Bip01/Skeleton3D:Bip01 Pelvis", Animation.TYPE_POSITION_3D)
	var last := clip.track_get_key_count(track) - 1
	var start: Vector3 = clip.track_get_key_value(track, 0)
	var finish: Vector3 = clip.track_get_key_value(track, last)
	var travel := finish.x - start.x
	for i in last + 1:
		var hip: Vector3 = clip.track_get_key_value(track, i)
		hip.x -= travel * clip.track_get_key_time(track, i) / clip.length
		clip.track_set_key_value(track, i, hip)
	return travel * 0.01


func update_motion(velocity: Vector3, grounded: bool, delta: float) -> void:
	var speed := Vector2(velocity.x, velocity.z).length()
	var boost := grounded and speed > 5.25
	var clip := &"Idle"
	var rate := 1.0
	if not grounded or boost:
		clip = &"Hover"
	elif speed > 0.1:
		clip = &"Walk" if speed < 2.2 else &"Run"
		rate = speed * _animator.get_animation(clip).length / float(_stride_m[clip])
	if _animator.current_animation != clip:
		_animator.play(clip, 0.12)
	_animator.speed_scale = rate
	# Lift the picture only. Ground contact and steering stay with the controller.
	_glide = move_toward(_glide, 1.0 if boost else 0.0, 6.0 * delta)
	position.y = 0.17 * _glide
	rotation.x = deg_to_rad(15.0) * _glide
	_exhaust.visible = boost or (not grounded and velocity.y >= -0.1)


func _build_pack(pack: Node3D) -> void:
	var shell := BoxMesh.new()
	shell.size = Vector3(0.21, 0.35, 0.12)
	_part(pack, shell, Vector3.ZERO, Color("252931"))
	var panel := BoxMesh.new()
	panel.size = Vector3(0.16, 0.24, 0.035)
	_part(pack, panel, Vector3(0, 0, -0.06), Color("404854"))
	_exhaust.name = "Exhaust"
	_exhaust.visible = false
	pack.add_child(_exhaust)
	for side in [-1.0, 1.0]:
		var x: float = side * 0.135
		var tank := CapsuleMesh.new()
		tank.radius = 0.057
		tank.height = 0.41
		_part(pack, tank, Vector3(x, 0, 0), Color("68737f"))
		var nozzle := CylinderMesh.new()
		nozzle.top_radius = 0.04
		nozzle.bottom_radius = 0.06
		nozzle.height = 0.08
		_part(pack, nozzle, Vector3(x, -0.20, 0), Color("22252b"))
		var flame := CylinderMesh.new()
		flame.top_radius = 0.046
		flame.bottom_radius = 0.0
		flame.height = 0.32
		_part(_exhaust, flame, Vector3(x, -0.4, 0), Color("84dbff"), true)


func _part(parent: Node3D, mesh: PrimitiveMesh, at: Vector3, color: Color, unlit := false) -> void:
	var material := StandardMaterial3D.new()
	material.albedo_color = color
	var part := MeshInstance3D.new()
	if unlit:
		material.shading_mode = BaseMaterial3D.SHADING_MODE_UNSHADED
		part.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
	mesh.material = material
	part.mesh = mesh
	part.position = at
	parent.add_child(part)
