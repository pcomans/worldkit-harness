extends RefCounted
## Watches main.gd's full resets (T to the other place, F2's Earth starts;
## main.gd _restart_place) from the frame `watch` is called on:
## - every frame, the camera the game is drawn with is a player's own (no
##   overview or other camera, not none);
## - for ARRIVAL_TICKS physics ticks after each arrival (place_teleports
##   counted up), or until the next reset starts, the player stands on built
##   ground: ground under it, the player no more than FALL_M below it, and no
##   fall reset.
## `problems` lists what broke (each kind once a reset), `frames` and
## `arrivals` what was watched.
##
##   var held := HeldStart.new(); held.watch(tree, main) ... held.stop(); held.problems

const ARRIVAL_TICKS := 180
const FALL_M := 0.5

var problems := PackedStringArray()
var frames := 0
var arrivals := 0
var _tree: SceneTree
var _main: Node
var _teleports := 0
var _resets := 0
var _ticks_left := 0
var _said := {}


func watch(tree: SceneTree, main: Node) -> void:
	_tree = tree
	_main = main
	_teleports = int(main.get("place_teleports"))
	_resets = int(main.get("resets"))
	tree.process_frame.connect(_frame)
	tree.physics_frame.connect(_tick)


func stop() -> void:
	if _tree.process_frame.is_connected(_frame):
		_tree.process_frame.disconnect(_frame)
		_tree.physics_frame.disconnect(_tick)


func _once(kind: String, text: String) -> void:
	if not _said.has(kind):
		_said[kind] = true
		problems.append(text)


func _frame() -> void:
	frames += 1
	var camera: Camera3D = (_main.get("view") as WorldView).viewport.get_camera_3d()
	var owner: Node = camera
	while owner != null and not owner is PlayerController:
		owner = owner.get_parent()
	if owner == null:
		_once("camera %d" % arrivals, "reset %d: frame %d drawn with %s, not a player's camera" % [arrivals + 1, Engine.get_process_frames(), camera.get_path() if camera != null else "no camera"])


func _tick() -> void:
	var now := int(_main.get("place_teleports"))
	if now != _teleports:
		_teleports = now
		arrivals += 1
		_ticks_left = ARRIVAL_TICKS
		_resets = int(_main.get("resets"))
	if _ticks_left <= 0:
		return
	# The next reset under way ends the watch of this arrival.
	if _main.get("_between_places"):
		_ticks_left = 0
		return
	_ticks_left -= 1
	var player: Node3D = _main.get("player")
	var loader: WorldLoader = _main.get("loader")
	if player == null or loader == null:
		_once("gone %d" % arrivals, "arrival %d: no player or loader %d ticks after it" % [arrivals, ARRIVAL_TICKS - _ticks_left])
		return
	var p := player.global_position
	var ground := loader.ground_height(p, maxf(200.0, p.y + 50.0))
	if is_nan(ground):
		_once("nothing %d" % arrivals, "arrival %d: the player at (%.2f, %.2f, %.2f) over no ground %d ticks after it" % [arrivals, p.x, p.y, p.z, ARRIVAL_TICKS - _ticks_left])
	elif p.y < ground - FALL_M:
		_once("fell %d" % arrivals, "arrival %d: the player at y %.2f, %.2f below the ground, %d ticks after it" % [arrivals, p.y, ground - p.y, ARRIVAL_TICKS - _ticks_left])
	if int(_main.get("resets")) != _resets:
		_once("reset %d" % arrivals, "arrival %d: the player or a car fell and was reset" % arrivals)
