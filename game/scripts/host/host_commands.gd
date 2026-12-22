class_name HostCommands
extends Node
## The one dispatcher of a hosting page's commands (docs/HOST.md, interface
## VERSION): every command goes through send(), whatever brings it (a test
## directly; the web page's transport was removed with web, 2026-12-12), and every answer and event leaves
## through the `message` signal. Each command gets exactly one reply: done,
## with the resulting state, or refused, with a plain reason; nothing is
## ignored or approximated. Where a start option does the same thing (a
## start, the unknown ground's colour) the command runs the
## same code (main.gd).
##
## The events are what the game publishes (GameUI.info: loading, notices, a
## stop, a world loaded, errors), the UI groups and the camera mode as they
## change, and where the player is at most twice a second while it changes.
## Unused, it costs a comparison twice a second.

const VERSION := 1
const COMMANDS := ["go_to", "camera", "ui", "unknown_ground", "input", "view_links"]
## The arguments each command takes besides id and cmd (the type each must
## have is checked in the command).
const ARGS := {
	"go_to": ["start", "lat", "lon"],
	"camera": ["mode"],
	"ui": ["show", "hide"],
	"unknown_ground": ["color"],
	"input": ["press", "release", "look", "tap"],
	"view_links": [],
}
## The input actions a host may press (PlayerController.make_inputs).
const ACTIONS := ["move_forward", "move_back", "move_left", "move_right", "run", "jetpack", "fast_drop", "enter_exit", "handbrake", "jet_faster", "jet_slower"]
## Where the player is: at most this often (s).
const POSITION_EVERY_S := 0.5
## A look of one view pixel turns the on-foot camera as a touch drag does.
const LOOK_RAD_PER_PX := TouchControls.LOOK_RAD_PER_PX

## Every message to the host: a reply, a progress, an event (docs/HOST.md).
signal message(msg: Dictionary)

## main.gd.
var game: Node
## The long command under way ({id, cmd, stage}) or {}.
var _long := {}
## Actions the host holds pressed: {action: strength}.
var held := {}
var _position_sent := {}
var _since_position := 0.0
## The last KEPT messages sent (a test reads them: the ready event is sent
## before anything outside can listen).
var sent: Array = []
const KEPT := 400


func _init(main: Node = null) -> void:
	game = main
	name = "HostCommands"


func _ready() -> void:
	game.ui.info.connect(_on_info)
	game.ui.groups_changed.connect(func(groups: Dictionary) -> void: _emit({"type": "ui", "groups": groups}))
	game.above.changed.connect(func(mode: String) -> void: _emit({"type": "camera", "mode": mode}))
	_emit({"type": "ready", "version": VERSION, "commands": COMMANDS, "ui_groups": game.ui.describe(), "camera": game.above.mode()})


func _emit(msg: Dictionary) -> void:
	sent.append(msg)
	if sent.size() > KEPT:
		sent = sent.slice(sent.size() - KEPT)
	message.emit(msg)


func _on_info(event: Dictionary) -> void:
	_emit(event)
	if not _long.is_empty() and event.type == "loading" and not event.done:
		_emit(event.merged({"type": "progress", "id": _long.id, "cmd": _long.cmd, "stage": _long.stage}, true))


func _reply(id: Variant, cmd: String, state: Dictionary) -> void:
	_emit({"type": "reply", "id": id, "cmd": cmd, "ok": true, "state": state})


func _refuse(id: Variant, cmd: Variant, why: String) -> void:
	_emit({"type": "reply", "id": id, "cmd": cmd, "ok": false, "refused": why})


## One command: a Dictionary, or its JSON text. Its reply (and, for a long
## one, its progress) comes as messages.
func send(command: Variant) -> void:
	var c: Variant = command
	if c is String:
		var json := JSON.new()
		if json.parse(c) != OK:
			_emit({"type": "error", "text": "a command that is not JSON (%s at line %d): %s" % [json.get_error_message(), json.get_error_line(), str(command).left(200)]})
			return
		c = json.data
	if not c is Dictionary:
		_emit({"type": "error", "text": "a command that is not an object: %s" % str(command).left(200)})
		return
	var id: Variant = c.get("id")
	if not (id is String or id is float or id is int):
		_emit({"type": "error", "text": "a command without an id (a string or a number): %s" % JSON.stringify(c).left(200)})
		return
	var cmd: Variant = c.get("cmd")
	if not cmd is String:
		_refuse(id, cmd, "no cmd (a string): the commands are %s" % ", ".join(PackedStringArray(COMMANDS)))
		return
	if not cmd in COMMANDS:
		_refuse(id, cmd, "unknown command %s: the commands are %s" % [cmd, ", ".join(PackedStringArray(COMMANDS))])
		return
	for key: Variant in c:
		if not key in ["id", "cmd"] and not key in ARGS[cmd]:
			_refuse(id, cmd, "%s takes no argument %s (it takes %s)" % [cmd, key, ", ".join(PackedStringArray(ARGS[cmd]))])
			return
	if game.get("_place_failure") != "":
		_refuse(id, cmd, "the game stopped: %s" % game._place_failure)
		return
	match cmd:
		"go_to":
			_go_to(id, c)
		"camera":
			_camera(id, c)
		"ui":
			_ui(id, c)
		"unknown_ground":
			_unknown_ground(id, c)
		"input":
			_input_cmd(id, c)
		"view_links":
			_view_links(id)


## Why a long command cannot start now, or "".
func _busy(cmd: String) -> String:
	if not _long.is_empty():
		return "%s (id %s) is under way: one long command at a time" % [_long.cmd, _long.id]
	return game.move_problem()


func _stage(text: String) -> void:
	if _long.is_empty():
		return
	_long.stage = text
	_emit({"type": "progress", "id": _long.id, "cmd": _long.cmd, "stage": text})


func _go_to(id: Variant, c: Dictionary) -> void:
	var has_start := c.has("start")
	var has_point := c.has("lat") or c.has("lon")
	if has_start == has_point:
		_refuse(id, "go_to", "give exactly one of start, or lat and lon")
		return
	var busy := _busy("go_to")
	if busy != "":
		_refuse(id, "go_to", busy)
		return
	var earth: EarthLoader = game.loader
	var lat := 0.0
	var lon := 0.0
	var exact := false
	var name := ""
	if has_start:
		if not c.start is String:
			_refuse(id, "go_to", "start must be a start's name (a string)")
			return
		var names := PackedStringArray()
		var found := false
		for p: Dictionary in earth.source.presets():
			names.append(str(p.name))
			if str(p.name) == c.start:
				lat = float(p.lat)
				lon = float(p.lon)
				name = c.start
				found = true
		if not found:
			_refuse(id, "go_to", "no start %s in this world (its starts: %s)" % [c.start, "; ".join(names)])
			return
	else:
		if not (c.get("lat") is float or c.get("lat") is int) or not (c.get("lon") is float or c.get("lon") is int):
			_refuse(id, "go_to", "lat and lon must both be numbers (degrees)")
			return
		lat = float(c.lat)
		lon = float(c.lon)
		var problem := EarthFrame.position_problem(lat, lon)
		if problem != "":
			_refuse(id, "go_to", "%.6f, %.6f: %s" % [lat, lon, problem])
			return
		var cell := EarthFrame.cell_at(lat, lon)
		_long = {"id": id, "cmd": "go_to", "stage": "checking destination"}
		problem = await earth.destination_problem(cell)
		_long = {}
		if problem != "":
			_refuse(id, "go_to", problem)
			return
		if earth.source.cell_kind(cell.x, cell.y) != "full":
			_refuse(id, "go_to", "the world has no tiles at %.6f, %.6f (cell %s)" % [lat, lon, EarthFrame.cell_id(cell.x, cell.y)])
			return
		# A put-back can start while the index loads. Restarting would drop it.
		busy = game.move_problem()
		if busy != "":
			_refuse(id, "go_to", busy)
			return
		exact = true
		name = "exactly there"
	_long = {"id": id, "cmd": "go_to", "stage": "starting afresh there"}
	release_all()
	_stage("starting afresh there")
	await game.earth_restart(lat, lon, exact)
	await _let_go_ticks()
	_long = {}
	if game.player == null or game._place_failure != "":
		_refuse(id, "go_to", "the game stopped at the new start: %s" % game._place_failure)
		return
	var now: Dictionary = game.loader.lat_lon_at(game._player_point())
	var state := {"lat": now.lat, "lon": now.lon, "height": game._player_point().y, "mode": game.player_mode(), "start": name}
	if game.start_moved != "":
		state.moved = game.start_moved
	_reply(id, "go_to", state)


func _camera(id: Variant, c: Dictionary) -> void:
	var mode: Variant = c.get("mode")
	if not mode in ["above", "player"]:
		_refuse(id, "camera", "mode must be above or player, not %s" % [mode])
		return
	var above: AboveCamera = game.above
	if game.player == null and not game._between_places:
		# Before the first world: the camera it starts with (main.gd enters
		# it before the first frame with the player).
		above.pending = mode == "above"
		# From now on that camera (looking down until the start is known),
		# never the overview first.
		if above.pending:
			above.preview(Vector3(0.0, 0.0, 0.0))
		elif game._overview != null and is_instance_valid(game._overview):
			game._overview.current = true
		_reply(id, "camera", {"mode": mode, "pending": true})
		return
	if not _long.is_empty() or game._between_places:
		_refuse(id, "camera", "%s is under way: send it after its reply" % (_long.cmd if not _long.is_empty() else "a move to another start"))
		return
	var why := ""
	if mode == "above":
		why = above.enter()
	else:
		# Back to the player can wait for the ground at the pin (one long
		# command at a time meanwhile), and be refused there (nothing to
		# stand on: the camera stays above).
		_long = {"id": id, "cmd": "camera"}
		why = await above.leave()
		_long = {}
	if why != "":
		_refuse(id, "camera", why)
		return
	var ll: Dictionary = game.loader.lat_lon_at(above.pin if mode == "above" else game._player_point())
	var state := {"mode": mode, "pin": {"lat": ll.lat, "lon": ll.lon}}
	if mode == "above":
		# Where the view looks and from how far (a host that draws its own
		# map, or checks the view; sent again above, it says it again).
		var at: Dictionary = game.loader.lat_lon_at(above.target)
		state.view = {"lat": at.lat, "lon": at.lon, "distance": above.distance}
	_reply(id, "camera", state)


func _ui(id: Variant, c: Dictionary) -> void:
	var show_list: Variant = c.get("show", [])
	var hide_list: Variant = c.get("hide", [])
	if not show_list is Array or not hide_list is Array:
		_refuse(id, "ui", "show and hide must be lists of group names")
		return
	if (show_list as Array).is_empty() and (hide_list as Array).is_empty():
		_refuse(id, "ui", "name at least one group in show or hide")
		return
	var why: String = game.ui.set_groups(show_list, hide_list)
	if why != "":
		_refuse(id, "ui", why)
		return
	_reply(id, "ui", {"groups": game.ui.describe()})


func _unknown_ground(id: Variant, c: Dictionary) -> void:
	var given: Variant = c.get("color")
	if not given is String or not (given as String).begins_with("#"):
		_refuse(id, "unknown_ground", "color must be a string #rrggbb, not %s" % [given])
		return
	var colour: Variant = game.parse_colour(given)
	if colour is String:
		_refuse(id, "unknown_ground", colour)
		return
	game.set_unknown_ground(colour)
	_reply(id, "unknown_ground", {"color": "#" + (colour as Color).to_html(false)})


func _input_cmd(id: Variant, c: Dictionary) -> void:
	if c.size() == 2:
		_refuse(id, "input", "give press, release, look or tap")
		return
	if game.player == null:
		_refuse(id, "input", "no player yet (wait for the world event)")
		return
	if game.above.active:
		_refuse(id, "input", "the camera is above: the player takes no input there")
		return
	var press: Variant = c.get("press", {})
	var release: Variant = c.get("release", [])
	if not press is Dictionary or not release is Array:
		_refuse(id, "input", "press must be {action: strength}, release a list of actions")
		return
	for a: Variant in (press as Dictionary).keys() + release:
		if not a in ACTIONS:
			_refuse(id, "input", "no input action %s (the actions: %s)" % [a, ", ".join(PackedStringArray(ACTIONS))])
			return
	for a: String in press:
		var s: Variant = press[a]
		if not (s is float or s is int) or float(s) <= 0.0 or float(s) > 1.0:
			_refuse(id, "input", "%s: a strength above 0 and at most 1, not %s" % [a, s])
			return
	var look: Variant = c.get("look")
	if look != null and (not look is Array or (look as Array).size() != 2 or not (look as Array).all(func(v: Variant) -> bool: return v is float or v is int)):
		_refuse(id, "input", "look must be [dx, dy] (view pixels)")
		return
	var tap: Variant = c.get("tap")
	if tap != null and not tap in ACTIONS:
		_refuse(id, "input", "tap must be an input action (the actions: %s)" % ", ".join(PackedStringArray(ACTIONS)))
		return
	for a: String in release:
		Input.action_release(a)
		held.erase(a)
	for a: String in press:
		Input.action_press(a, float(press[a]))
		held[a] = float(press[a])
	if look != null:
		var rig: Variant = game.player.camera_rig
		rig.apply_look_delta(Vector2(float(look[0]), float(look[1])) * (LOOK_RAD_PER_PX / rig.look_sensitivity))
	if tap != null:
		for pressed in [true, false]:
			var action := InputEventAction.new()
			action.action = tap
			action.pressed = pressed
			Input.parse_input_event(action)
	_reply(id, "input", {"held": held.duplicate()})


## Where the view looks from and the addresses of the same viewpoint on
## Street View and Google Earth (ViewLinks.report); refused outside a real
## world, before the player is down, during a long command (a move: the view
## is not where it will be), saying why. Reads only: nothing is opened.
func _view_links(id: Variant) -> void:
	if not _long.is_empty():
		_refuse(id, "view_links", "%s is under way: send it after its reply" % _long.cmd)
		return
	var r: Dictionary = game.view_report()
	if r.has("error"):
		_refuse(id, "view_links", r.error)
		return
	_reply(id, "view_links", r)


## Until the player just let go has landed (main.gd `landing`, at most
## LANDING_TICKS): the reply then says the mode it stands in.
func _let_go_ticks() -> void:
	for k in game.LANDING_TICKS + 2:
		if not game.landing:
			return
		await get_tree().physics_frame


## Every action the host holds let go (the camera going above, a move).
func release_all() -> void:
	for a: String in held:
		Input.action_release(a)
	held.clear()


func _process(delta: float) -> void:
	_since_position += delta
	if _since_position < POSITION_EVERY_S:
		return
	_since_position = 0.0
	var s: Dictionary = game.ui.player_state
	if s.is_empty() or game.player == null:
		return
	var now := {"type": "position", "lat": snappedf(s.lat, 1e-7), "lon": snappedf(s.lon, 1e-7), "height": snappedf(s.height, 0.01),
		"mode": s.mode, "vehicle": s.vehicle, "speed": snappedf(s.speed, 0.01), "heading": snappedf(s.heading, 0.1)}
	if now != _position_sent:
		_position_sent = now
		_emit(now)
