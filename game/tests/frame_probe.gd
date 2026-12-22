extends SceneTree
## Runs the game's main scene (res://main.tscn) with the same user arguments
## and records every frame's delta (ms, as main.gd's own frame times) for
## measuring a run from outside the game: all frames, the frames while
## `--drive` runs (main's `_drive` not empty) and of those the ones in a
## leg's run phase (what main.gd's DRIVE max_frame_ms covers). Prints
## `FRAMES {json}` (count, p50, p95, p99, max, mean per window) when the run
## ends (main quits with `--quit`) or, with `--probe-quit-after-drive`, as
## soon as the drive has ended.
##
##   godot --headless --path game --script res://tests/frame_probe.gd -- <the game's arguments> [--probe-quit-after-drive]

var _main: Node
var _all := PackedFloat32Array()
var _drive := PackedFloat32Array()
var _run := PackedFloat32Array()
var _drive_seen := false
var _printed := false
var _quit_after_drive := false


func _initialize() -> void:
	_quit_after_drive = "--probe-quit-after-drive" in OS.get_cmdline_user_args()
	_start.call_deferred()


func _start() -> void:
	_main = (load("res://main.tscn") as PackedScene).instantiate()
	root.add_child(_main)
	current_scene = _main


func _process(delta: float) -> bool:
	if _main == null:
		return false
	var ms := delta * 1000.0
	_all.append(ms)
	var d: Variant = _main.get("_drive")
	if d is Dictionary and not (d as Dictionary).is_empty():
		_drive_seen = true
		_drive.append(ms)
		if str(d.get("phase", "")) == "run":
			_run.append(ms)
	elif _drive_seen and _quit_after_drive:
		_report()
		return true
	return false


func _finalize() -> void:
	_report()


func _report() -> void:
	if _printed:
		return
	_printed = true
	print("FRAMES " + JSON.stringify({"all": _stats(_all), "drive": _stats(_drive), "drive_run": _stats(_run)}))


static func _stats(a: PackedFloat32Array) -> Dictionary:
	if a.is_empty():
		return {"n": 0}
	var s := a.duplicate()
	s.sort()
	var sum := 0.0
	for x in s:
		sum += x
	return {"n": s.size(), "mean": sum / s.size(), "p50": s[int(s.size() * 0.5)], "p95": s[mini(int(s.size() * 0.95), s.size() - 1)],
		"p99": s[mini(int(s.size() * 0.99), s.size() - 1)], "max": s[-1], "over_33ms": Array(s).filter(func(x: float) -> bool: return x > 33.4).size()}
