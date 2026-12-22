extends SceneTree
## The host interface (docs/HOST.md) through its one dispatcher
## (HostCommands.send), headless, on a made-up world tree (below): every command's success
## and its refusals, the UI groups and the state events.
##
## The game (main.tscn, in this process) is started as it is run:
##
##   node tools/godot-test.mjs -- --headless --fixed-fps 60 --path game --script res://tests/host_test.gd -- \
##     --world=real --world-file=<A/tileset.json> --draw=3000
##
## A: a made-up world tree of two places with a pond by the west (last) start
## (tests/made-up-world-tree.mjs --pond), written by the list first.
##
## Sections:
## - ready: the ready event (version, commands, groups, camera) and the
##   first world event with the world's starts (a hidden group's information).
## - refusals: not an object, no id (error events); unknown command, an
##   argument the command does not take, a wrong type, a start the world does
##   not list, a point with no tiles, load_world (deleted 2026-12-04 with the
##   stages demo: an unknown command): each refused, naming it, nothing
##   changed.
## - ui: the developer overlay off by default (none of its nodes drawn); each
##   group hidden and shown alone; every 2D node in a group; every group
##   hidden: nothing drawn over the world; a put-back notice drawn by the base
##   UI with the overlay off and among the overlay's lines with it on, and
##   sent as notice events (shown, cleared); loading progress sent.
## - unknown: neutral when unset; a colour set reaches every loaded
##   tile's unknown ground and the cells with no tiles, and the tiles of a
##   start gone to after.
## - camera: from above the player is hidden and takes no input, the pin
##   stands at the player, the pan keeps within every place of the world and
##   a margin, the zoom from MIN_M to all of that
##   in view, a tap moves the pin; back to the player at the pin.
## - pending_move: back to a pin whose ground is not built, the move waits;
##   a click meanwhile and a go_to are refused; the player lands at the pin.
## - file_failure: a file that did not load (not level 0) is told to the host
##   as an error event and shown to the player as a notice.
## - cell_line: a go_to a point 5 m north of a cell's south side, found from
##   the world's cell grid near the first start (both cells with tiles,
##   ground and no building under the three spots): the second car's spot
##   (8 m south) is across the line from the player's (3 m south), its
##   ground built later; two cars made, no error logged (main.gd parks only
##   once the ground under each car's spot is known), each first seen on its
##   ground (parked_cars).
## - go_to: input the host held is let go; a start by name and a point; the
##   camera above kept.
## - pin_water: from above, a click on water whose ground is built moves
##   nothing (a `key` notice says why) and Walk around leaves the player
##   standing where it was (no put-back for 30 s); far off, where the
##   ground is not built, a click
##   moves the pin and Walk around lands the player there once it is
##   built, or on water is refused (the camera stays above, saying why).
## - input: a pressed action moves the player, released it stops.
## - start_check: a go_to to a named start replies only once the start's
##   check has run (WorldLoader._start_problem, when the level-0 ring round
##   the start is built: ground_ready); the view then moved from above to
##   the start farthest off at once, the start is not refused ("the car
##   start ... lies in no level-0 tile": the check read the focus the view
##   had moved).
## - fall_floor: a fall through a hole is caught within metres: the player,
##   standing, put 2 m under the lowest point of the deepest tile built under
##   it (WorldLoader.floor_under: below everything of that tile, as if fallen
##   through a hole in it) and let go, is put back once by the fall rule
##   ("fell to ... below the lowest point of the last built tile you were over
##   (<that tile>, ...)") before it
##   is more than main.gd FALL_RESET_M (and one tick's fall, FALL_TICK_M)
##   below that point, then stands where it stood, within 2 m.
## - no_put_back_point (last: it stops the game): a player with no put-back
##   point (main.gd _player_safe: it has stood on nothing since the start;
##   set so here, since the game reaches it only by a start or the end of a
##   view shot over water) that falls through the ground stops the game saying
##   so, never a put-back into nothing.
## - parked_cars (over every section before it, from the first start): no car
##   first seen more than ParkedCars.ABOVE_M above the surface under it, nor
##   one not driven moving up or down faster than settling on its wheels on
##   any tick (ParkedCars): after each start, go_to (to a start, a point, a
##   point over water, a point whose cars stand across a cell line) and the
##   move to the pin.
##
## Exit 1 when a check fails, an error is logged or a section does not run.

const TestRun := preload("res://tests/support/test_run.gd")
const Until := preload("res://tests/support/until.gd")
const ParkedCars := preload("res://tests/support/parked_cars.gd")
const SECTIONS := ["ready", "refusals", "ui", "unknown", "camera", "pending_move", "file_failure", "cell_line", "go_to", "pin_water", "input", "start_check", "fall_floor", "no_put_back_point", "parked_cars"]
## How far a falling player may drop in one physics tick past the fall
## rule's line before the rule is read (m): 30 m/s at 60 ticks a second,
## more than it reaches in the few metres it falls here.
const FALL_TICK_M := 0.5
const GREEN := Color("33cc33")

var failures := PackedStringArray()
var run: TestRun
var report := {}
var main: Node
var host: HostCommands
var world_a := ""
var _next_id := 0
## Every message the host sent since the test began listening (_body), in
## order: replies and events are read here by index, never in
## HostCommands.sent, which keeps only the last KEPT (an index taken into
## it points past its end once it is full, and reads nothing).
var _log: Array = []
var parked := ParkedCars.new()


func _initialize() -> void:
	run = TestRun.start("host_test", SECTIONS, self, func() -> PackedStringArray: return failures, 3000.0) as TestRun
	run.main(_body, func() -> void: print("HOST " + JSON.stringify(report)))


func _fail(text: String) -> void:
	failures.append(text)
	printerr("FAIL " + text)


func _arg(name: String) -> String:
	for a in OS.get_cmdline_user_args():
		if a.begins_with("--%s=" % name):
			return a.trim_prefix("--%s=" % name)
	return ""


## Sends `command` (an id given) and waits for its reply (at most `limit_s`).
func _send(command: Dictionary, limit_s := 300.0) -> Dictionary:
	_next_id += 1
	var id := "t%d" % _next_id
	command.id = id
	var from := _log.size()
	host.send(command)
	return await _reply(command, from, limit_s)


func _reply(command: Dictionary, from: int, limit_s: float) -> Dictionary:
	var reply := {}
	var t0 := Time.get_ticks_msec()
	while reply.is_empty() and Time.get_ticks_msec() - t0 < limit_s * 1000.0:
		for k in range(from, _log.size()):
			var m: Dictionary = _log[k]
			if m.type == "reply" and m.get("id") == command.id:
				reply = m
		if reply.is_empty():
			await process_frame
	if reply.is_empty():
		_fail("%s: no reply within %.0f s" % [command, limit_s])
	return reply


## The messages of `type` sent since index `from`.
func _since(from: int, type: String) -> Array:
	return _log.slice(from).filter(func(m: Dictionary) -> bool: return m.type == type)


func _frames(n: int) -> void:
	for k in n:
		await physics_frame


func _player_point() -> Vector3:
	return main._player_point()


## Metres between two {lat, lon}.
static func _metres(a: Dictionary, b: Dictionary) -> float:
	var m := EarthFrame.metres_per_degree(float(a.lat))
	return Vector2((float(b.lat) - float(a.lat)) * m[1], (float(b.lon) - float(a.lon)) * m[0]).length()


func _body() -> void:
	world_a = _arg("world-file")
	if EarthLoader.world_from_run() != "real" or world_a == "":
		for s in SECTIONS:
			run.not_run(s, "give --world=real --world-file=<A>")
		return
	main = (load("res://main.tscn") as PackedScene).instantiate()
	parked.watch(self, main)
	root.add_child(main)
	await process_frame
	host = main.host
	host.message.connect(func(m: Dictionary) -> void: _log.append(m))
	# The camera from above asked for before the world is in: accepted,
	# pending, and the first frame with the player already from above (the
	# player's own view never shown).
	var early := await _send({"cmd": "camera", "mode": "above"})
	var flashed := [0]
	var up := await Until.done(self, func() -> bool:
		if main.view.viewport.get_camera_3d() != main.above.camera:
			flashed[0] += 1
		return main.player != null and main.loader.is_loaded() or main._place_failure != "", 600.0)
	report.early_camera = {"reply": early, "player_view_frames": flashed[0]}
	if main.player == null or main._place_failure != "":
		_fail("the game did not start: %s (%s)" % [main._place_failure, up])
		return
	await _ready_section()
	# HostCommands.sent keeps only the last KEPT messages: filled now, as a
	# long run fills it, so that every check below meets a full window
	# whatever the machine's speed (a slow run once filled it early).
	while host.sent.size() < HostCommands.KEPT:
		host.sent.append({"type": "filler"})
	await _refusals()
	await _ui()
	await _unknown()
	await _camera()
	await _pending_move()
	await _file_failure()
	await _cell_line()
	await _go_to()
	await _pin_water()
	await _input()
	await _start_check()
	await _fall_floor()
	await _no_put_back_point()
	_parked_cars()


## parked_cars: what ParkedCars saw over every section before.
func _parked_cars() -> void:
	parked.stop()
	report.parked_cars = parked.report()
	if parked.cars_seen < 2 or parked.speed_ticks == 0:
		_fail("parked_cars: %d cars seen, %d car-ticks judged for speed: nothing tested" % [parked.cars_seen, parked.speed_ticks])
	if parked.unjudged() > 0:
		_fail("parked_cars: %d of %d cars seen never had anything built under their first position: not judged" % [parked.unjudged(), parked.cars_seen])
	for problem: String in parked.problems:
		_fail("parked_cars: " + problem)
	run.done("parked_cars")


func _ready_section() -> void:
	var early: Dictionary = report.early_camera.reply
	if not early.get("ok", false) or not early.state.pending or early.state.mode != "above":
		_fail("ready: camera above before the world: %s, not accepted pending" % [early])
	if not main.above.active or main.view.viewport.get_camera_3d() != main.above.camera or int(report.early_camera.player_view_frames) > 0:
		_fail("ready: the early camera above: above %s, %d frames from the player's view first" % [main.above.active, report.early_camera.player_view_frames])
	await _send({"cmd": "camera", "mode": "player"})
	# Back from above, held until the ground round the player is in again.
	await Until.done(self, func() -> bool: return main._teleports.is_empty() and main.player.is_physics_processing(), 60.0)
	await _frames(30)
	var ready: Array = host.sent.filter(func(m: Dictionary) -> bool: return m.type == "ready")
	var world: Array = host.sent.filter(func(m: Dictionary) -> bool: return m.type == "world")
	report.ready = ready
	if ready.size() != 1:
		_fail("ready: %d ready events, not one" % ready.size())
	else:
		var r: Dictionary = ready[0]
		if r.version != HostCommands.VERSION or Array(r.commands) != HostCommands.COMMANDS or r.camera != "player":
			_fail("ready: %s" % [r])
		if not r.ui_groups.base.has("touch") or not r.ui_groups.base.has("notices") or not r.ui_groups.extensions.has("developer"):
			_fail("ready: the groups %s" % [r.ui_groups])
	if world.size() != 1 or (world[0].starts as Array).size() < 2 or world[0].kind != "real" or world[0].world_file != world_a:
		_fail("ready: the world event %s: not one, with the world's starts" % [world])
	run.done("ready")


func _refusals() -> void:
	var before: Vector3 = _player_point()
	var from := _log.size()
	host.send(["not", "an object"])
	host.send({"cmd": "camera", "mode": "above"})
	host.send("{not json")
	var errors := _since(from, "error")
	if errors.size() != 3:
		_fail("refusals: not an object, no id, not JSON: %d error events, not 3: %s" % [errors.size(), errors])
	var cases := [
		[{"cmd": "fly"}, "unknown command fly"],
		[{"cmd": "camera", "mode": "above", "zoom": 2}, "takes no argument zoom"],
		[{"cmd": "camera", "mode": "sideways"}, "mode must be above or player"],
		[{"cmd": "ui", "hide": ["developer.nothing"]}, "no UI group developer.nothing"],
		[{"cmd": "ui", "hide": "developer.text"}, "lists of group names"],
		[{"cmd": "unknown_ground", "color": "green"}, "#rrggbb"],
		[{"cmd": "unknown_ground", "color": "#12345"}, "not a colour"],
		[{"cmd": "go_to", "start": "no such start"}, "no start no such start"],
		[{"cmd": "go_to", "lat": 0.0, "lon": 0.0}, "has no tiles at"],
		[{"cmd": "go_to", "lat": 1.0}, "lat and lon must both be numbers"],
		[{"cmd": "go_to", "start": "x", "lat": 1.0, "lon": 1.0}, "exactly one of start"],
		[{"cmd": "input", "press": {"teleport": 1}}, "no input action teleport"],
		[{"cmd": "input", "press": {"run": 2}}, "at most 1"],
		# Deleted 2026-12-04 with the stages demo it served: unknown now.
		[{"cmd": "load_world", "world_file": "x"}, "unknown command load_world"],
	]
	report.refusals = []
	for case: Array in cases:
		run.expect_errors(true)
		var r := await _send(case[0], 30.0)
		var logged := run.expect_errors(false)
		report.refusals.append({"command": case[0], "reply": r, "logged": logged})
		if r.get("ok", true) or not str(r.get("refused", "")).contains(case[1]):
			_fail("refusals: %s: %s, not refused saying %s" % [case[0], r, case[1]])
	if _player_point().distance_to(before) > 0.5 or main.above.active or main.loader.unknown_ground != Color.html("928d82"):
		_fail("refusals: something changed: the player moved %.2f m, above %s, unknown ground %s" % [_player_point().distance_to(before), main.above.active, main.loader.unknown_ground])
	run.done("refusals")


## Every CanvasItem under `node` drawn now (visible in the tree), but the
## groups' own Controls (plain containers that draw nothing).
func _drawn(node: Node) -> Array:
	var out := []
	for c: Node in node.find_children("*", "CanvasItem", true, false):
		var item := c as CanvasItem
		if item.is_visible_in_tree() and not (item.get_class() == "Control" and item.get_script() == null):
			out.append(str(main.get_path_to(item)))
	return out


func _ui() -> void:
	var ui: GameUI = main.ui
	var dev: DeveloperOverlay = ui.extensions.developer
	report.ui = {}
	# The overlay off by default: none of its nodes drawn.
	for g: String in DeveloperOverlay.GROUPS:
		if ui.shown["developer." + g] or not _drawn(ui.group("developer." + g)).is_empty():
			_fail("ui: the developer overlay's %s is drawn by default: %s" % [g, _drawn(ui.group("developer." + g))])
	# Every 2D node of the game in a group (or the stop panel): nothing unnamed.
	# The world's view (WorldView) is the 3D world, drawn under the groups.
	for c: Node in main.find_children("*", "CanvasItem", true, false):
		var named: bool = c == main.view
		for g: String in ui.shown:
			named = named or ui.group(g) == c or ui.group(g).is_ancestor_of(c)
		named = named or ui.get_node("Stop") == c or ui.get_node("Stop").is_ancestor_of(c)
		# The where indicator is in no group: nothing hides it.
		named = named or ui.get_node("WhereIndicator") == c
		if not named:
			_fail("ui: %s is drawn in 2D outside every group" % main.get_path_to(c))
	# Each group hidden and shown alone.
	dev.set_on(true)
	await process_frame
	for g: String in ui.shown:
		var r := await _send({"cmd": "ui", "hide": [g]})
		if not r.get("ok", false) or r.state.groups != ui.describe():
			_fail("ui: hide %s: %s" % [g, r])
		if ui.group(g).is_visible_in_tree():
			_fail("ui: %s hidden but its group is drawn" % g)
		for other: String in ui.shown:
			if other != g and not ui.group(other).is_visible_in_tree():
				_fail("ui: hiding %s hid %s too" % [g, other])
		r = await _send({"cmd": "ui", "show": [g]})
		if not ui.group(g).is_visible_in_tree():
			_fail("ui: %s shown again but not drawn" % g)
	# Every group hidden: nothing drawn over the world.
	var all: Array = ui.shown.keys()
	await _send({"cmd": "ui", "hide": all})
	await process_frame
	var drawn := _drawn(ui)
	var where := ui.get_node("WhereIndicator") as Control
	# Always shown, in no group: no hidden group hides it.
	if not where.is_visible_in_tree():
		_fail("ui: every group hidden, the where indicator is hidden too (it is in no group)")
	drawn = drawn.filter(func(p: String) -> bool: return p != "UI/WhereIndicator")
	if not drawn.is_empty():
		_fail("ui: every group hidden, still drawn: %s" % [drawn])
	if not (ui.get_node("Stop") as Control).is_visible_in_tree():
		_fail("ui: every group hidden, the stop panel's place is hidden too (a stop would not show)")
	await _send({"cmd": "ui", "show": ["touch", "loading", "notices"]})
	# A put-back with the overlay off: the base notice line shows it, the
	# host is told (shown, then cleared).
	var from := _log.size()
	# 20 m under the lowest point of the tile under it: fallen through.
	var fell_at: Vector3 = main.player.global_position
	if main.loader.floor_under(fell_at.x, fell_at.z).is_empty():
		_fail("ui: no tile built under the player at %s to fall through: the put-back notice not tested" % fell_at)
	main.player.global_position = Vector3(fell_at.x, float(main.loader.floor_under(fell_at.x, fell_at.z).get("low", NAN)) - 20.0, fell_at.z)
	await Until.done(self, func() -> bool: return not ui.notice_now.is_empty(), 30.0)
	await process_frame
	var base_note: Label = ui.get_node("notices/Notice")
	var notices := _since(from, "notice")
	report.ui.put_back = notices
	if notices.is_empty() or notices[0].kind != "put_back" or not notices[0].shown or not str(notices[0].text).contains("PUT BACK"):
		_fail("ui: a put-back sent no notice event: %s" % [notices])
	if not base_note.is_visible_in_tree() or not base_note.text.contains("PUT BACK"):
		_fail("ui: with the overlay off the put-back notice is not drawn (base notice line: %s, %s)" % [base_note.is_visible_in_tree(), base_note.text])
	# With the overlay's text on, the notice is among its lines, drawn once.
	await _send({"cmd": "ui", "show": ["developer.text"]})
	await process_frame
	await process_frame
	if not dev.hud_source.contains("PUT BACK") or base_note.is_visible_in_tree():
		_fail("ui: with the overlay's text on the notice is not drawn once among its lines (in the text: %s, base line drawn: %s)" % [dev.hud_source.contains("PUT BACK"), base_note.is_visible_in_tree()])
	await Until.done(self, func() -> bool: return ui.notice_now.is_empty(), 20.0)
	notices = _since(from, "notice")
	if not notices.any(func(m: Dictionary) -> bool: return m.kind == "put_back" and not m.shown):
		_fail("ui: the put-back notice was never said cleared: %s" % [notices])
	await _send({"cmd": "ui", "hide": ["developer.text"]})
	# A developer key with the overlay off: said, not silent.
	from = _log.size()
	var key := InputEventKey.new()
	key.physical_keycode = KEY_L
	key.pressed = true
	root.push_input(key)
	await _frames(3)
	var said := _since(from, "notice").filter(func(m: Dictionary) -> bool: return m.shown and str(m.text).contains("F3"))
	if said.is_empty() or main.loader.tint:
		_fail("ui: L with the developer overlay off: no notice saying to press F3 (%s), tint %s" % [_since(from, "notice"), main.loader.tint])
	run.done("ui")


## Albedos of every tile material drawn under the loader: {colour html: count}.
func _albedos() -> Dictionary:
	var out := {}
	for c: Node in main.loader.find_children("*", "MeshInstance3D", true, false):
		var mesh := (c as MeshInstance3D).mesh
		if mesh == null:
			continue
		for k in mesh.get_surface_count():
			var m := mesh.surface_get_material(k) as ShaderMaterial
			if m != null and m.get_shader_parameter("albedo") is Color:
				var key := (m.get_shader_parameter("albedo") as Color).to_html(false)
				out[key] = int(out.get(key, 0)) + 1
	return out


func _unknown() -> void:
	var earth: EarthLoader = main.loader
	var magenta := WorldLoader.UNKNOWN_GROUND.to_html(false)
	var green := GREEN.to_html(false)
	var neutral := "928d82"
	var before := _albedos()
	report.unknown = {"before": before, "quads": earth.unknown_quads.size()}
	if int(before.get(neutral, 0)) == 0 or before.has(green) or before.has(magenta):
		_fail("unknown: unset, the loaded tiles' unknown ground is not neutral: %s" % [before])
	if earth.unknown_quads.is_empty():
		_fail("unknown: no cells with no tiles in view (the real world's gap between its places): the no-tile colour is not tested")
	var r := await _send({"cmd": "unknown_ground", "color": "#" + green})
	var after := _albedos()
	report.unknown.after = after
	if not r.get("ok", false) or r.state.color != "#" + green:
		_fail("unknown: %s" % [r])
	if after.has(neutral) or int(after.get(green, 0)) < int(before.get(neutral, 0)):
		_fail("unknown: after setting it, the loaded tiles: %s (before %s)" % [after, before])
	for quad: MeshInstance3D in earth.unknown_quads.values():
		var m := (quad.mesh as PlaneMesh).material as ShaderMaterial
		if m.get_shader_parameter("albedo") != GREEN:
			_fail("unknown: a cell with no tiles drawn %s" % [m.get_shader_parameter("albedo")])
			break
	run.done("unknown")


func _camera() -> void:
	var above: AboveCamera = main.above
	var p := _player_point()
	var from := _log.size()
	var r := await _send({"cmd": "camera", "mode": "above"})
	await _frames(5)
	report.camera = {"reply": r}
	if not r.get("ok", false) or main.view.viewport.get_camera_3d() != above.camera or not above.marker.visible:
		_fail("camera: above: %s, camera in use %s" % [r, main.view.viewport.get_camera_3d()])
	if main.player.visible or main.player.is_physics_processing():
		_fail("camera: above, the player is drawn (%s) or moves (%s)" % [main.player.visible, main.player.is_physics_processing()])
	if Vector2(above.marker.global_position.x - p.x, above.marker.global_position.z - p.z).length() > 0.5:
		_fail("camera: the pin at %s, the player at %s" % [above.marker.global_position, p])
	if _since(from, "camera").is_empty():
		_fail("camera: no camera event")
	await _frames(60)
	var held: Array = _since(from, "position")
	if held.is_empty() or held[-1].mode != "held":
		_fail("camera: from above the position events say mode %s, not held" % [held.map(func(m: Dictionary) -> String: return m.mode)])
	# Input ignored: a held move key, the host's input refused.
	Input.action_press("move_forward")
	await _frames(30)
	Input.action_release("move_forward")
	if _player_point().distance_to(p) > 0.01:
		_fail("camera: above, the player moved %.3f m with a move key held" % _player_point().distance_to(p))
	var refused := await _send({"cmd": "input", "press": {"move_forward": 1}})
	if refused.get("ok", true):
		_fail("camera: above, the host's input was taken: %s" % [refused])
	# The local fit still sets the zoom range, but no longer clamps panning.
	var bounds := above.bounds
	var saved := above.target
	var pixels := 2.0 * bounds.size.x / above._metres_per_px()
	above.pan(Vector2(pixels, 0))
	var corner_a := Vector2(above.target.x, above.target.z)
	above.pan(Vector2(-2.0 * pixels, 0))
	var corner_b := Vector2(above.target.x, above.target.z)
	if corner_a.x >= bounds.position.x or corner_b.x <= bounds.end.x:
		_fail("camera: unable to pan past the local fit %s: %s, %s" % [bounds, corner_a, corner_b])
	above.target = saved
	above.zoom(1.0e-6)
	var nearest := above.distance
	above.zoom(1.0e6)
	var farthest := above.distance
	# At the farthest, every corner of the bounds is in view (the point
	# looked at where the fit puts it); the bounds as they are now (panning
	# far moved the origin: a switch carried them).
	bounds = above.bounds
	above._fit(bounds)
	# (_fit stops within 2 % of the fit: FIT_STEPS, its scale's tolerance.)
	if absf(above.distance / above.max_distance - 1.0) > 0.03:
		_fail("camera: the bounds fit at %.1f m, the farthest zoom is %.1f m" % [above.distance, above.max_distance])
	var view: Rect2 = above.free_rect()
	var off := []
	for c: Vector2 in [bounds.position, Vector2(bounds.end.x, bounds.position.y), Vector2(bounds.position.x, bounds.end.y), bounds.end]:
		var px := above.camera.unproject_position(Vector3(c.x, above.target.y, c.y))
		if not view.grow(view.size.y * 0.03).has_point(px):
			off.append(px)
	report.camera.limits = {"nearest": nearest, "farthest": farthest, "max": above.max_distance, "bounds": [bounds.position, bounds.size], "corners": [corner_a, corner_b], "off": off}
	if absf(nearest - AboveCamera.MIN_M) > 0.01 or absf(farthest - above.max_distance) > 0.01 or not off.is_empty():
		_fail("camera: zoom limits %.1f to %.1f m, not %.1f to %.1f, or at the farthest the bounds' corners are out of view: %s" % [nearest, farthest, AboveCamera.MIN_M, above.max_distance, off])
	# A tap where the camera shows a point 40 m east of the player: the pin
	# on the ground there (the player where it is now: the pans moved the
	# origin).
	p = _player_point()
	above.zoom(1.0e-6)
	above.target = Vector3(p.x + 40.0, p.y, p.z)
	# The camera where the view is now (process_frame comes before the
	# nodes' _process, which would set it).
	above.camera.global_transform = above.view()
	await process_frame
	var tap_at := above.camera.unproject_position(above.target)
	var why := above.tap(tap_at)
	report.camera.tap = {"why": why, "pin": above.pin, "at": tap_at, "camera": above.camera.global_transform, "target": above.target, "distance": above.distance, "view": above.get_viewport().get_visible_rect()}
	if why != "" or Vector2(above.pin.x - above.target.x, above.pin.z - above.target.z).length() > 5.0:
		_fail("camera: a tap at the middle: %s, the pin at %s, the target %s" % [why, above.pin, above.target])
	var pin := above.pin
	# A tap on ground with no tiles (a point of the bounds outside every
	# built cell): the pin stays, and why is said.
	var unbuilt := Vector3.INF
	for k in 64:
		var c := Vector3(lerpf(above.bounds.position.x, above.bounds.end.x, (k % 8 + 0.5) / 8.0), p.y, lerpf(above.bounds.position.y, above.bounds.end.y, (k / 8 + 0.5) / 8.0))
		if main.loader.kind_at(c.x, c.z) != "full":
			unbuilt = c
			break
	if unbuilt == Vector3.INF:
		_fail("camera: no point of the bounds without tiles to tap: the case tests nothing")
	else:
		above.target = unbuilt
		above.camera.global_transform = above.view()
		var off_why := above.tap(above.camera.unproject_position(unbuilt))
		report.camera.tap_unbuilt = {"at": unbuilt, "why": off_why, "pin": above.pin}
		if not off_why.contains("built ground") or above.pin != pin:
			_fail("camera: a tap on ground without tiles: %s, the pin %s (was %s)" % [off_why, above.pin, pin])
	# Compared on Earth: the move to the pin (before the reply) may re-base
	# the frame.
	var pin_ll: Dictionary = main.loader.lat_lon_at(pin)
	r = await _send({"cmd": "camera", "mode": "player"})
	await Until.done(self, func() -> bool: return main.player.is_physics_processing() and main.player.visible, 60.0)
	await _frames(30)
	var q := _player_point()
	var q_ll: Dictionary = main.loader.lat_lon_at(q)
	report.camera.back = {"reply": r, "player": q, "pin": pin, "from_pin_m": _metres(q_ll, pin_ll)}
	if not r.get("ok", false) or main.view.viewport.get_camera_3d() != main.player.get_camera() or above.marker.visible:
		_fail("camera: back to the player: %s" % [r])
	if _metres(q_ll, pin_ll) > 1.0 or not main.player.visible:
		_fail("camera: back at the pin %s, the player is %.1f m from it (drawn %s)" % [pin, _metres(q_ll, pin_ll), main.player.visible])
	run.done("camera")


## A point `d` m from `p` in a built cell, inside the data, whose level-0
## ground is not built (a move there waits for it); Vector3.INF if none.
func far_unbuilt(p: Vector3, d: float) -> Vector3:
	var loader: WorldLoader = main.loader
	for k in 16:
		var a := TAU * k / 16.0
		var q := p + Vector3(cos(a), 0.0, sin(a)) * d
		if loader.kind_at(q.x, q.z) == "full" and loader.edge_distance(q.x, q.z) > 50.0 and not loader.ring_ready(Vector2(q.x, q.z)):
			return q
	return Vector3.INF


## Back from above to a pin whose ground is not built: the move waits for
## it (main.gd move_to_pin), the camera command's reply with it. A
## go_to sent meanwhile is refused (one long command at a
## time: the camera command is under way); the move then lands the player
## at the pin, on the ground.
func _pending_move() -> void:
	await _send({"cmd": "camera", "mode": "above"})
	await _frames(10)
	var above: AboveCamera = main.above
	var q := far_unbuilt(_player_point(), 600.0)
	if q == Vector3.INF:
		_fail("pending_move: no built cell 600 m from the player without its ground built: the case tests nothing")
		return
	above.pin = q
	above.pin_moved = true
	var resets: int = main.resets
	# Sent, its reply not awaited: it comes once the player is at the pin.
	_next_id += 1
	var back_id := "t%d" % _next_id
	host.send({"id": back_id, "cmd": "camera", "mode": "player"})
	await process_frame
	var pending: bool = not main._teleports.is_empty()
	# A click meanwhile moves nothing: the player goes to the pin it left
	# for (the marker would otherwise show another).
	var tap_why := above.tap(above.camera.unproject_position(above.target))
	if pending and (not tap_why.contains("going back to the player already") or above.pin != q):
		_fail("pending_move: a click while going back to the pin: %s, the pin %s (left for %s)" % [tap_why, above.pin, q])
	var starts: Array = (main.loader as EarthLoader).source.presets()
	var gt := await _send({"cmd": "go_to", "start": starts[0].name}, 30.0)
	report.pending_move = {"pending": pending, "go_to": gt}
	if not pending:
		_fail("pending_move: back to a pin with no ground built, no move waits: the case tests nothing")
		return
	# Refused: the camera command waiting for the ground at the pin is the
	# one long command under way.
	if gt.get("ok", true) or not str(gt.get("refused", "")).contains("camera (id %s) is under way" % back_id):
		_fail("pending_move: go_to while the move to the pin waits for its ground: %s, not refused saying so" % [gt])
	await Until.done(self, func() -> bool: return main._teleports.is_empty() and main.player.is_physics_processing() and not main.landing, 120.0)
	await _frames(60)
	var p := _player_point()
	var ground: float = main.loader.top_height(p, p.y + 1.0)
	report.pending_move.landed = {"at": p, "pin": q, "above_ground": p.y - ground, "resets": main.resets - resets}
	if Vector2(p.x - q.x, p.z - q.z).length() > 2.0 or is_nan(ground) or absf(p.y - ground) > 0.3 or main.resets != resets:
		_fail("pending_move: the player at %s, %.2f m over the ground, the pin at %s, %d resets: not landed at the pin" % [p, p.y - ground, q, main.resets - resets])
	run.done("pending_move")


## A file that did not load (not level 0: the game goes on) is told to the
## host as an error, and shown to the player as a notice.
func _file_failure() -> void:
	await _frames(60)
	var from := _log.size()
	main.loader.failures.append("t/a-test-tile.glb (a failure the test adds)")
	await _frames(10)
	var errors := _since(from, "error")
	var notices := _since(from, "notice")
	report.file_failure = {"errors": errors, "notices": notices}
	if errors.is_empty() or not str(errors[0].text).contains("a-test-tile"):
		_fail("file_failure: a file that failed to load was not told to the host: %s" % [errors])
	if notices.is_empty() or not str(notices[0].text).contains("a-test-tile"):
		_fail("file_failure: a file that failed to load was not shown to the player as a notice: %s" % [notices])
	main.loader.failures.erase("t/a-test-tile.glb (a failure the test adds)")
	run.done("file_failure")


## The unknown ground's colour a host set (the unknown section) on every
## tile of the world now, after a load or a new start: none of them magenta.
func _unknown_kept(what: String) -> void:
	if main.unknown_ground == WorldLoader.UNKNOWN_GROUND:
		return
	var albedos := _albedos()
	var magenta := WorldLoader.UNKNOWN_GROUND.to_html(false)
	if albedos.has(magenta) or not albedos.has(main.unknown_ground.to_html(false)):
		_fail("%s: the host's unknown-ground colour %s is not on the tiles loaded since: %s" % [what, main.unknown_ground.to_html(false), albedos])


func _cell_line() -> void:
	await _send({"cmd": "go_to", "start": (main.loader as EarthLoader).source.presets()[0].name})
	await Until.done(self, func() -> bool: return main.player.is_on_floor(), 20.0)
	await _frames(30)
	var found := _across_cell_line(_player_point())
	report.cell_line = {"found": found}
	if found.is_empty():
		_fail("cell_line: no cell line within 100 m east or west of the first start with both cells' tiles and plain ground under the three spots: nothing tested")
		return
	var seen: int = parked.cars_seen
	var problems: int = parked.problems.size()
	run.expect_errors(true)
	var r := await _send({"cmd": "go_to", "lat": found.lat, "lon": found.lon})
	await _frames(30)
	var errors := run.expect_errors(false)
	report.cell_line.merge({"reply": r, "errors": errors, "cars": main.cars.map(func(car: Car) -> String: return "%s %s" % [car.name, car.body.global_position]), "seen": parked.cars_seen - seen})
	if not r.get("ok", false) or r.get("state", {}).has("moved"):
		_fail("cell_line: go_to %s: %s, not there" % [found, r])
	if main.cars.size() != 2 or parked.cars_seen - seen != 2 or not errors.is_empty():
		_fail("cell_line: go_to with the second car's spot across a cell line from the player's: %d cars (%s), %d seen new, errors %s; want both parked, none logged" % [main.cars.size(), report.cell_line.cars, parked.cars_seen - seen, errors])
	if parked.problems.size() != problems:
		_fail("cell_line: the cars put down there: %s" % [parked.problems.slice(problems)])
	run.done("cell_line")


## A point 5 m north of a cell's south side near `p` (scene), as a go_to
## point ({lat, lon, cells}): the car start there faces north (an exact
## start), so the second car's spot (8 m south) is in the cell south of the
## line and the player's (3 m south, 3.5 m west) and the first car's in the
## cell north of it. Both cells have tiles, and the ground (built now, round
## the player) is under all three spots with no building or deck over it.
## Lines 0 or 1 cells north or south of `p`'s, 0 to 100 m east or west; {}
## if none fits.
func _across_cell_line(p: Vector3) -> Dictionary:
	var earth := main.loader as EarthLoader
	var ll: Dictionary = earth.lat_lon_at(p)
	# The grid's rows (EarthFrame.CELL_DEG a cell, from 90° S: 90° is a
	# whole number of cells, so the equator is a row line).
	var first := floorf(float(ll.lat) / EarthFrame.CELL_DEG) * EarthFrame.CELL_DEG
	for k: int in [0, 1, -1]:
		var line := first + k * EarthFrame.CELL_DEG
		for dx: float in [0.0, 20.0, -20.0, 40.0, -40.0, 60.0, -60.0, 80.0, -80.0, 100.0, -100.0]:
			var lon := float(ll.lon) + dx / EarthFrame.metres_per_degree(line)[0]
			var on := earth.frame.to_frame(line, lon)
			var at := Vector3(on.x, 0.0, on.y - 5.0)
			var spots: Array[Vector3] = [at, at + Vector3(0.0, 0.0, 8.0), at + Vector3(-3.5, 0.0, 3.0)]
			var north := earth.frame.cell_of(at.x, at.z)
			var south := earth.frame.cell_of(spots[1].x, spots[1].z)
			if north == south or earth.frame.cell_of(spots[2].x, spots[2].z) != north:
				continue
			if earth.source.cell_kind(north.x, north.y) != "full" or earth.source.cell_kind(south.x, south.y) != "full":
				continue
			var plain := spots.all(func(q: Vector3) -> bool:
				var g := earth.ground_height(q, 500.0)
				return not is_nan(g) and absf(earth.top_height(q, 500.0) - g) < 0.05)
			if not plain:
				continue
			var there: Dictionary = earth.lat_lon_at(at)
			return {"lat": there.lat, "lon": there.lon, "cells": [EarthFrame.cell_id(north.x, north.y), EarthFrame.cell_id(south.x, south.y)]}
	return {}


func _go_to() -> void:
	var starts: Array = (main.loader as EarthLoader).source.presets()
	# Input the host holds, then a go_to: it is let go.
	await _send({"cmd": "input", "press": {"move_left": 1}})
	var r := await _send({"cmd": "go_to", "start": starts[-1].name})
	var still_held: Dictionary = host.held.duplicate()
	var still_pressed := Input.is_action_pressed("move_left")
	report.go_to = {"start": r, "held_after": still_held, "pressed_after": still_pressed}
	if not still_held.is_empty() or still_pressed:
		_fail("go_to: input the host held before a go_to: after it held %s, pressed %s" % [still_held, still_pressed])
	if not r.get("ok", false) or _metres(r.state, starts[-1]) > 50.0:
		_fail("go_to: the start %s: %s" % [starts[-1].name, r])
	_unknown_kept("go_to")
	var from := _log.size()
	await _frames(90)
	var pos := _since(from, "position")
	if not pos.is_empty() and pos[-1].mode != "walk" or r.get("state", {}).get("mode") != "walk":
		_fail("go_to: standing at the start, the reply says mode %s and the position events %s, not walk" % [r.get("state", {}).get("mode"), pos.map(func(m: Dictionary) -> String: return m.mode)])
	# Start a ground wait while the other place's index is loading.
	# A restart would discard the move before its callback could run.
	var earth: EarthLoader = main.loader
	var far: Dictionary = starts[0]
	var at := earth.frame.to_frame(far.lat, far.lon)
	var cell := EarthFrame.cell_at(far.lat, far.lon)
	earth.source.pages.erase(Vector3i(14, cell.x >> 2, cell.y >> 2))
	var move := {"done": false}
	from = _log.size()
	var command := {"cmd": "go_to", "id": "during_move", "lat": far.lat, "lon": far.lon}
	host.send(command)
	main._teleport(Vector3(at.x, 0.0, at.y), func(_p: Vector3) -> void: move.done = true)
	r = await _reply(command, from, 60.0)
	if not str(r.get("refused", "")).contains("a move waiting for its ground") or main.loader != earth:
		_fail("go_to: a move started during the destination lookup, expected refusal without restart: %s" % [r])
		return
	await Until.done(self, func() -> bool: return move.done, 60.0)
	if not move.done:
		_fail("go_to: the pending move never completed")
	# A point 30 m east of the player, from above: the view stays above.
	await _send({"cmd": "camera", "mode": "above"})
	var here: Dictionary = main.loader.lat_lon_at(_player_point())
	var to := {"lat": here.lat, "lon": here.lon + 30.0 / EarthFrame.metres_per_degree(here.lat)[0]}
	r = await _send({"cmd": "go_to", "lat": to.lat, "lon": to.lon})
	await _frames(10)
	report.go_to.point = r
	# The player stands beside the cars parked at the point, as at any start
	# (main.gd _player_spot: 3.5 m to the side, 3 m back).
	if not r.get("ok", false) or _metres(r.state, to) > 6.0:
		_fail("go_to: the point %s: %s" % [to, r])
	if not main.above.active or main.view.viewport.get_camera_3d() != main.above.camera or Vector2(main.above.pin.x - _player_point().x, main.above.pin.z - _player_point().z).length() > 0.5:
		_fail("go_to: from above, the camera did not stay above with the pin at the player")
	await _send({"cmd": "camera", "mode": "player"})
	# Back from above, held until the ground round the player is in again.
	await Until.done(self, func() -> bool: return main._teleports.is_empty() and main.player.is_physics_processing(), 60.0)
	await _frames(30)
	# A point over water inside a built cell (found in the level-0 ground
	# built round the player): not a stop, the nearest ground, said.
	var water := _water_near(_player_point())
	if water == Vector3.INF:
		_fail("go_to: no water within 150 m of the first place's start: the point over water is not tested")
	else:
		var wl: Dictionary = main.loader.lat_lon_at(water)
		r = await _send({"cmd": "go_to", "lat": wl.lat, "lon": wl.lon}, 200.0)
		await _frames(60)
		report.go_to.water = r
		if not r.get("ok", false) or main._place_failure != "" or not str(r.get("state", {}).get("moved", "")).contains("no ground at the point") or not main.player.is_on_floor():
			_fail("go_to: a point over water: %s, the game says %s, on the floor %s: not put on the nearest ground, saying so" % [r, main._place_failure, main.player.is_on_floor()])
		# The car start is the point itself: no car parked over the water
		# there; every car parked stands over ground.
		var start: Array = main.loader.index.car_start.position
		var spot: Vector3 = main.loader.to_scene(Vector3(start[0], start[1], start[2]))
		report.go_to.water_cars = main.cars.map(func(car: Car) -> Dictionary: return {"name": car.name, "at": car.body.global_position, "ground": main.loader.ground_height(car.body.global_position, car.body.global_position.y + 1.0)})
		for car: Car in main.cars:
			var c := car.body.global_position
			if Vector2(c.x - spot.x, c.z - spot.z).length() < 1.0 or is_nan(main.loader.ground_height(c, c.y + 1.0)):
				_fail("go_to: a point over water: %s parked at (%.2f, %.2f, %.2f) over no ground (the point at %.2f, %.2f)" % [car.name, c.x, c.y, c.z, spot.x, spot.z])
	run.done("go_to")


## A point over water within 150 m of `p` (its level-0 ground built:
## WorldLoader.solid_at, and nothing_below says water there), the nearest
## on a 10 m grid; Vector3.INF if none. Nearest first: taken from the
## grid's first corner, 212 m off at the edge of level 0's reach, a click on
## it once moved the pin instead of being refused (2026-11-26).
func _water_near(p: Vector3) -> Vector3:
	var points := []
	for dz in range(-150, 151, 10):
		for dx in range(-150, 151, 10):
			points.append(Vector2(dx, dz))
	points.sort_custom(func(a: Vector2, b: Vector2) -> bool: return a.length() < b.length())
	for d: Vector2 in points:
		if main.loader.solid_at(p.x + d.x, p.z + d.y) and main.loader.nothing_below(p.x + d.x, p.z + d.y, 100.0) == "water":
			return Vector3(p.x + d.x, 0.0, p.z + d.y)
	return Vector3.INF


## From above, the view looking at `look` from `distance`, a click (press
## and release, as the mouse sends them) on scene (x, z) at the level of
## `look`: "" or why it could not be clicked (out of view). The point is
## held on Earth across the frame waited for: looking kilometres off moves
## the loader's focus there, and the frame may re-base meanwhile (carrying
## the view's target with it).
func _click_above(x: float, z: float, look: Vector3, distance: float) -> String:
	var above: AboveCamera = main.above
	var on_earth: Dictionary = main.loader.lat_lon_at(Vector3(x, look.y, z))
	above.target = look
	above.distance = distance
	above.camera.global_transform = above.view()
	await process_frame
	above.camera.global_transform = above.view()
	var xz: Vector2 = (main.loader as EarthLoader).frame.to_frame(float(on_earth.lat), float(on_earth.lon))
	var at := above.camera.unproject_position(Vector3(xz.x, look.y, xz.y))
	if not above.get_viewport().get_visible_rect().grow(-20.0).has_point(at):
		return "(%.0f, %.0f) is out of view, at %s" % [x, z, at]
	var press := InputEventMouseButton.new()
	press.button_index = MOUSE_BUTTON_LEFT
	press.pressed = true
	press.position = at
	press.button_mask = MOUSE_BUTTON_MASK_LEFT
	# In the window's units (the view's own are offset by WorldView).
	root.push_input(main.view.to_window_event(press), true)
	var release := press.duplicate() as InputEventMouseButton
	release.pressed = false
	release.button_mask = 0
	root.push_input(main.view.to_window_event(release), true)
	await process_frame
	return ""


## Whether a shown notice of `kind` whose text holds `text` is among `notes`
## (notice events).
static func _said(notes: Array, kind: String, text: String) -> bool:
	return notes.any(func(m: Dictionary) -> bool: return m.shown and m.kind == kind and str(m.text).contains(text))


## The player's put-backs among `notes` (each shows a put_back notice; the
## cars' resets, also in main.resets, show none).
static func _put_backs(notes: Array) -> int:
	return notes.filter(func(m: Dictionary) -> bool: return m.shown and m.kind == "put_back").size()


## Whether there is something to stand on under `p` (the ground, a roof).
func _stands(p: Vector3) -> bool:
	return p.is_finite() and not is_nan(main.loader.top_height(p, p.y + 1.0))


func _pin_water() -> void:
	await Until.done(self, func() -> bool: return main.player.is_on_floor(), 20.0)
	var above: AboveCamera = main.above
	# Every notice event from here (host.sent keeps only the last few).
	var notes := []
	var keep := func(m: Dictionary) -> void:
		if m.type == "notice":
			notes.append(m)
	main.ui.info.connect(keep)
	var stood := _player_point()
	var w := _water_near(stood)
	report.pin_water = {"stood": stood, "water": w}
	if w == Vector3.INF:
		_fail("pin_water: no water within 150 m of the player: nothing tested")
		return
	var stood_ll: Dictionary = main.loader.lat_lon_at(stood)
	var w_ll: Dictionary = main.loader.lat_lon_at(w)
	# Water whose ground is built (beside the player): refused at once. From
	# above the loader loads round the point looked at, not the player:
	# looked at, and its level 0 built again first (measured: a point 10 m
	# off, built walking, was not 10 frames after going above).
	await _send({"cmd": "camera", "mode": "above"})
	above.target = Vector3(w.x, stood.y, w.z)
	above.distance = AboveCamera.MIN_M
	var looked := await Until.done(self, func() -> bool: return main.loader.solid_at(w.x, w.z), 60.0)
	if not looked.done:
		_fail("pin_water: looked at from above, the level 0 under the water at %s was not built within 60 s: nothing tested" % w)
	notes.clear()
	var off := await _click_above(w.x, w.z, Vector3(w.x, stood.y, w.z), AboveCamera.MIN_M)
	report.pin_water.built = {"click": off, "pin_moved": above.pin_moved, "pin": above.pin, "notices": notes.duplicate()}
	if off != "" or above.pin_moved or not _said(notes, "key", "pin not moved: nothing to stand on there: water"):
		_fail("pin_water: a click on water beside the player (%s): the pin moved %s, notices %s: not refused at once with a key notice saying water" % [off, above.pin_moved, notes])
	# Walk around: the player where it stood, on the floor, and no put-back
	# for 30 s.
	notes.clear()
	await _send({"cmd": "camera", "mode": "player"})
	await Until.done(self, func() -> bool: return main._teleports.is_empty() and main.player.is_physics_processing(), 60.0)
	await _frames(1800)
	var q := _player_point()
	report.pin_water.walk_around = {"at": q, "from_stood_m": Vector2(q.x - stood.x, q.z - stood.z).length(), "on_floor": main.player.is_on_floor(), "put_backs": _put_backs(notes), "safe": main._player_safe}
	if Vector2(q.x - stood.x, q.z - stood.z).length() > 1.0 or not main.player.is_on_floor() or _put_backs(notes) != 0 or not _stands(main._player_safe):
		_fail("pin_water: Walk around after the click on water: the player at %s (stood at %s), on the floor %s, %d put-backs in 30 s, the put-back point %s: not standing where it was" % [q, stood, main.player.is_on_floor(), _put_backs(notes), main._player_safe])
	var r: Dictionary = {}
	# Far off, where the ground is not built: from the start farthest from
	# here (a new start: every tile dropped), a click on the ground the
	# player stood on moves the pin, and Walk around lands the player there
	# once that ground is in; again from that start, a click on the water
	# moves the pin too (its ground not built: not known to be water), and
	# Walk around is refused once it is: the camera stays above, a key notice
	# and the reply say why, nothing moved.
	var far := {}
	for s: Dictionary in (main.loader as EarthLoader).source.presets():
		if far.is_empty() or _metres(stood_ll, s) > _metres(stood_ll, far):
			far = s
	report.pin_water.far_start = far
	for case: String in ["ground", "water"]:
		r = await _send({"cmd": "go_to", "start": far.name}, 200.0)
		await _frames(30)
		var earth: EarthLoader = main.loader
		var ll: Dictionary = stood_ll if case == "ground" else w_ll
		var xz := earth.frame.to_frame(float(ll.lat), float(ll.lon))
		var p := Vector3(xz.x, stood.y, xz.y)
		var here := _player_point()
		var here_ll: Dictionary = earth.lat_lon_at(here)
		await _send({"cmd": "camera", "mode": "above"})
		await _frames(10)
		var built := earth.solid_at(p.x, p.z) or earth.ring_ready(xz)
		notes.clear()
		# The view looks 800 m east of it (the world loads round where it
		# looks), from 2.5 km.
		off = await _click_above(p.x, p.z, p + Vector3(800.0, 0.0, 0.0), 2500.0)
		var pin := above.pin
		var pin_ll: Dictionary = earth.lat_lon_at(pin)
		var moved := above.pin_moved
		var back := await _send({"cmd": "camera", "mode": "player"}, 120.0)
		var back_notes := notes.duplicate()
		report.pin_water[case] = {"go_to": r, "point": p, "built": built, "click": off, "pin": pin, "pin_moved": moved, "back": back, "notices": back_notes}
		if not r.get("ok", false) or built or off != "":
			_fail("pin_water: far off on %s: go_to %s, its ground built already %s, the click %s: nothing tested" % [case, r, built, off])
			continue
		# Compared on Earth: looking there may have re-based the frame.
		if not moved or _metres(pin_ll, ll) > 3.0:
			_fail("pin_water: a click far off on %s whose ground is not built: the pin at %s (moved %s), %.2f m from the point %s" % [case, pin, moved, _metres(pin_ll, ll), ll])
		if case == "water":
			var why := "nothing to stand on at the pin: water"
			if back.get("ok", true) or not str(back.get("refused", "")).contains(why) or not above.active or not _said(back_notes, "key", why) or main.player.is_physics_processing():
				_fail("pin_water: Walk around to a pin on water: %s; above %s, notices %s: not refused, the camera above, saying why" % [back, above.active, back_notes])
			# Then a click where the player stands (its ground not built from
			# here either: the pin moves) and Walk around: on the ground there.
			var here_xz := earth.frame.to_frame(float(here_ll.lat), float(here_ll.lon))
			off = await _click_above(here_xz.x, here_xz.y, Vector3(here_xz.x + 800.0, here.y, here_xz.y), 2500.0)
			pin_ll = earth.lat_lon_at(above.pin)
			back = await _send({"cmd": "camera", "mode": "player"}, 120.0)
			report.pin_water[case].then = {"click": off, "back": back}
			if off != "" or not back.get("ok", false):
				_fail("pin_water: after the refusal, a click where the player stood (%s) and Walk around: %s" % [off, back])
		await Until.done(self, func() -> bool: return main._teleports.is_empty() and main.player.is_physics_processing() and not main.landing, 120.0)
		notes.clear()
		await _frames(300)
		# Compared on Earth: the move there may re-base the frame.
		q = _player_point()
		var q_ll: Dictionary = main.loader.lat_lon_at(q)
		report.pin_water[case].landed = {"at": q, "put_backs": _put_backs(notes), "on_floor": main.player.is_on_floor(), "from_pin_m": _metres(q_ll, pin_ll), "from_before_m": _metres(q_ll, here_ll), "safe": main._player_safe}
		if _metres(q_ll, pin_ll) > 2.0 or not main.player.is_on_floor() or _put_backs(notes) != 0 or main._player_safe.distance_to(q) > 0.5 or not _stands(main._player_safe):
			_fail("pin_water: far off on %s, Walk around: the player %.1f m from the pin, on the floor %s, %d put-backs, the put-back point %s (the player at %s): not landed at the pin" % [case, _metres(q_ll, pin_ll), main.player.is_on_floor(), _put_backs(notes), main._player_safe, q])
	main.ui.info.disconnect(keep)
	run.done("pin_water")


func _start_check() -> void:
	var starts: Array = (main.loader as EarthLoader).source.presets()
	var from: Dictionary = starts[0]
	var far := {}
	for s: Dictionary in starts:
		if far.is_empty() or _metres(from, s) > _metres(from, far):
			far = s
	var r := await _send({"cmd": "go_to", "start": from.name}, 200.0)
	var earth: EarthLoader = main.loader
	var checked := earth.ground_ready_ms > 0.0
	# At once from above, looking at the far start.
	var xz := earth.frame.to_frame(float(far.lat), float(far.lon))
	await _send({"cmd": "camera", "mode": "above"})
	main.above.target = Vector3(xz.x, _player_point().y, xz.y)
	main.above.distance = AboveCamera.MIN_M
	var there := await Until.done(self, func() -> bool: return main._place_failure != "" or earth.ring_ready(xz), 120.0)
	report.start_check = {"go_to": r, "from": from.name, "far": far.name, "far_m": _metres(from, far), "checked_at_reply": checked, "ground_ready_ms": earth.ground_ready_ms, "far_ring_ready": there.done, "failure": main._place_failure}
	if not r.get("ok", false):
		_fail("start_check: go_to %s: %s" % [from.name, r])
	elif not checked:
		_fail("start_check: the go_to reply came before the start was checked (ground_ready not yet)")
	if main._place_failure != "":
		_fail("start_check: the view moved %.0f m off at once after the go_to: the game stopped: %s" % [_metres(from, far), main._place_failure])
		return
	if not there.done:
		_fail("start_check: the level-0 ring round the far start not built within 120 s: nothing tested")
	await _send({"cmd": "camera", "mode": "player"})
	await Until.done(self, func() -> bool: return main._teleports.is_empty() and main.player.is_physics_processing() and not main.landing, 120.0)
	await _frames(30)
	run.done("start_check")


func _fall_floor() -> void:
	await Until.done(self, func() -> bool: return main.player.is_on_floor(), 20.0)
	await _frames(30)
	var stood := _player_point()
	var under: Dictionary = main.loader.floor_under(stood.x, stood.z)
	if under.is_empty() or not main.player.is_on_floor():
		_fail("fall_floor: standing %s at %s, the tile under it %s: nothing tested" % [main.player.is_on_floor(), stood, under])
		run.done("fall_floor")
		return
	var low := float(under.low)
	var resets: int = main.resets
	var from := _log.size()
	main.player.global_position = Vector3(stood.x, low - 2.0, stood.z)
	main.player.velocity = Vector3.ZERO
	var lowest := low - 2.0
	var ticks := 0
	while main.resets == resets and ticks < 30 * Engine.physics_ticks_per_second:
		lowest = minf(lowest, main.player.global_position.y)
		ticks += 1
		await physics_frame
	var why := str(main.last_reset)
	await Until.done(self, func() -> bool: return not main.player.get_meta("resetting", false) and main.player.is_on_floor(), 30.0)
	await _frames(30)
	var q := _player_point()
	report.fall_floor = {"tile": under, "ground_above_m": stood.y - low, "lowest_below_m": low - lowest, "s": float(ticks) / Engine.physics_ticks_per_second, "resets": main.resets - resets, "why": why, "at": q, "from_stood_m": Vector2(q.x - stood.x, q.z - stood.z).length(), "notices": _since(from, "notice").size()}
	print("HOST FALL FLOOR " + JSON.stringify(report.fall_floor))
	if main.resets != resets + 1 or not why.begins_with("fell to") or not why.contains("below the lowest point of the last built tile you were over (%s, " % under.key):
		_fail("fall_floor: let go under the tile it stood on: %d put-backs in %.1f s, the last %s (want one, by the fall rule from the tile under it)" % [main.resets - resets, float(ticks) / Engine.physics_ticks_per_second, why])
	elif low - lowest > main.FALL_RESET_M + FALL_TICK_M:
		_fail("fall_floor: fell %.2f m below the tile's lowest point %.2f m before the put-back, more than %.1f m and one tick's %.1f m" % [low - lowest, low, main.FALL_RESET_M, FALL_TICK_M])
	elif not main.player.is_on_floor() or Vector2(q.x - stood.x, q.z - stood.z).length() > 2.0:
		_fail("fall_floor: after the put-back at %s, on the floor %s, %.2f m from where it stood (%s)" % [q, main.player.is_on_floor(), Vector2(q.x - stood.x, q.z - stood.z).length(), stood])
	run.done("fall_floor")


func _no_put_back_point() -> void:
	var p := _player_point()
	var resets: int = main.resets
	main._player_safe = Vector3.INF
	run.expect_errors(true)
	if main.loader.floor_under(p.x, p.z).is_empty():
		_fail("no_put_back_point: no tile built under the player at %s to fall through: nothing tested" % p)
	main.player.global_position = Vector3(p.x, float(main.loader.floor_under(p.x, p.z).get("low", NAN)) - 20.0, p.z)
	await Until.done(self, func() -> bool: return main._place_failure != "", 20.0)
	var logged := run.expect_errors(false)
	report.no_put_back_point = {"failure": main._place_failure, "logged": logged, "resets": main.resets - resets}
	if not str(main._place_failure).contains("has stood on nothing since the start: nowhere to put it back to") or main.resets != resets:
		_fail("no_put_back_point: fallen through the ground with no put-back point: the game says %s, %d put-backs" % [main._place_failure, main.resets - resets])
	run.done("no_put_back_point")


func _input() -> void:
	await Until.done(self, func() -> bool: return main.player.is_on_floor(), 20.0)
	var p := _player_point()
	var r := await _send({"cmd": "input", "press": {"move_forward": 1}})
	await _frames(60)
	var moved := _player_point().distance_to(p)
	r = await _send({"cmd": "input", "release": ["move_forward"]})
	await _frames(60)
	var q := _player_point()
	await _frames(30)
	var after := Vector2(_player_point().x - q.x, _player_point().z - q.z).length()
	report.input = {"moved_m": moved, "after_release_m": after, "reply": r, "velocity": main.player.velocity, "on_floor": main.player.is_on_floor()}
	if moved < 1.0:
		_fail("input: move_forward held for a second moved the player %.2f m" % moved)
	if after > 0.05 or not (r.state.held as Dictionary).is_empty():
		_fail("input: released, the player still moves across (%.2f m in half a second; velocity %s) or the host holds %s" % [after, main.player.velocity, r.state.held])
	run.done("input")
