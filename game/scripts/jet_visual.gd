class_name JetVisual
extends Node3D
## A fighter jet drawn in place of the player's avatar while it flies fast
## (owner, 2026-11-23: for fun; how it looks does not matter). Only a picture:
## the player's collision is unchanged. Built here from a few boxes and cones,
## one grey and a dark nose; no asset file. It hangs under the player (so it
## moves with it at a re-base and goes with it at a teleport) and shows while
## the player is in a flight step of at least SHOW_MPS, in the air: it hides
## the avatar (the player's avatar_pivot), points along the flight, pitches
## with climb and dive and banks a little into turns, and pulls the camera
## back to CAMERA_M so it stays in view. Below that it hides and puts both
## back. To delete it: this file, the one line in main.gd's _spawn
## (JetVisual.attach), its checks in tests/player_speed_test.gd (JetVisual.attach,
## JetVisual.SHOW_MPS and _jet_state in the speeds section) and its sentence in
## game/README.md (Speeds).

const SHOW_MPS := 150.0
## Faster than this (m/s, the lowest flight step and the run speed) the jet
## points along the flight; slower, level along the camera's heading.
const FAST_MPS := 20.0
## The camera's spring length while the jet shows (the player's own: 5.5 m).
const CAMERA_M := 18.0
## Most bank in a turn (degrees), and how much per radian a second of turn.
const MAX_BANK_DEG := 40.0
const BANK_PER_TURN := 0.6

var player: PlayerController
var _camera_m := 0.0
var _bank := 0.0
var _last_dir := Vector3.ZERO


## Hangs a jet under `player` (main.gd's _spawn; the tests).
static func attach(to: PlayerController) -> JetVisual:
	var jet := JetVisual.new()
	jet.name = "Jet"
	jet.player = to
	jet.visible = false
	to.add_child(jet)
	return jet


func _ready() -> void:
	position = Vector3(0.0, 0.9, 0.0)
	var grey := StandardMaterial3D.new()
	grey.albedo_color = Color(0.55, 0.58, 0.62)
	var dark := StandardMaterial3D.new()
	dark.albedo_color = Color(0.15, 0.17, 0.2)
	# Forward is -z: the fuselage, the nose cone and the canopy.
	_part(_box(Vector3(1.1, 1.0, 9.0), grey), Vector3(0.0, 0.0, 0.5), Vector3.ZERO)
	var nose := CylinderMesh.new()
	nose.top_radius = 0.0
	nose.bottom_radius = 0.55
	nose.height = 2.6
	nose.material = dark
	_part(nose, Vector3(0.0, 0.0, -5.3), Vector3(-90.0, 0.0, 0.0))
	_part(_box(Vector3(0.6, 0.5, 2.0), dark), Vector3(0.0, 0.6, -2.4), Vector3.ZERO)
	# Swept wings, tailplanes and two fins.
	for side: float in [-1.0, 1.0]:
		_part(_box(Vector3(4.5, 0.15, 2.4), grey), Vector3(side * 2.6, -0.1, 1.0), Vector3(0.0, side * 32.0, 0.0))
		_part(_box(Vector3(2.0, 0.12, 1.2), grey), Vector3(side * 1.4, 0.0, 4.4), Vector3(0.0, side * 35.0, 0.0))
		_part(_box(Vector3(0.12, 1.8, 1.6), grey), Vector3(side * 0.5, 1.2, 4.1), Vector3(0.0, 0.0, side * 15.0))


func _box(size: Vector3, material: Material) -> BoxMesh:
	var box := BoxMesh.new()
	box.size = size
	box.material = material
	return box


func _part(mesh: Mesh, at: Vector3, degrees: Vector3) -> void:
	var part := MeshInstance3D.new()
	part.gi_mode = GeometryInstance3D.GI_MODE_DYNAMIC
	part.mesh = mesh
	part.position = at
	part.rotation_degrees = degrees
	add_child(part)


## Whether the jet shows: a flight step of at least SHOW_MPS, in the air.
func wanted() -> bool:
	return player.mode() == "flight" and player.jetpack_speed_mps() >= SHOW_MPS


func _process(delta: float) -> void:
	var show := wanted()
	if show != visible:
		visible = show
		player.avatar_pivot.visible = not show
		if player.camera_rig != null:
			var arm := player.camera_rig.spring_arm
			if show:
				_camera_m = arm.spring_length
				arm.spring_length = CAMERA_M
			elif _camera_m > 0.0:
				arm.spring_length = _camera_m
	if not show:
		_last_dir = Vector3.ZERO
		return
	# Along the flight while the player moves fast (FAST_MPS or more); else
	# level along the camera's heading, where W flies (hovering it sinks
	# slowly, and the jet pointed down along that).
	var v := player.velocity
	var dir := v.normalized() if v.length() >= FAST_MPS else (player.camera_rig.planar_forward() if player.camera_rig != null else -player.global_basis.z)
	# Bank into the turn: the heading's change a second, to the side.
	var turn := 0.0
	if _last_dir != Vector3.ZERO and delta > 0.0:
		var a := Vector2(_last_dir.x, _last_dir.z)
		var b := Vector2(dir.x, dir.z)
		if a.length() > 0.01 and b.length() > 0.01:
			turn = a.angle_to(b) / delta
	_last_dir = dir
	var target := clampf(-turn * BANK_PER_TURN, -deg_to_rad(MAX_BANK_DEG), deg_to_rad(MAX_BANK_DEG))
	_bank = lerpf(_bank, target, minf(1.0, 4.0 * delta))
	var up := Vector3.UP if absf(dir.y) < 0.99 else Vector3.FORWARD
	global_basis = Basis.looking_at(dir, up) * Basis(Vector3.FORWARD, _bank)
