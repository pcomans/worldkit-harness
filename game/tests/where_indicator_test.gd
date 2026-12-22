extends SceneTree
## The where indicator (WhereIndicator): the one readout on screen, bottom
## left (on a touch screen along the bottom edge between the stick and the
## buttons), in no UI group, shown whatever the player does (a key held, a
## mouse turn, Cmd and Shift held as for a screenshot, a finger down),
## carrying exactly what the shot tool needs to draw the frame again
## (ViewLinks.shot_line): the camera as view_shot's own `--view=`, the window
## size, the start options as given (`--force-level1=`, `--unknown-ground=`),
## `--above` from above, and the world file (under the scratch folder as
## `$WK_SCRATCH/...`: ViewLinks.shell_path). Its text, new lines made spaces,
## pasted after `node tools/shot.mjs -- --world=real` in a shell with
## paths.local.sh sourced shoots the frame.
##
##   node tools/godot-test.mjs -- --fixed-fps 60 --path game --script res://tests/where_indicator_test.gd -- \
##     --world=real --world-file=<a made-up world tree's tileset.json> [--touch]
##
## Sections:
## - rules (no world): shot_line for made-up cameras and settings parses with
##   ViewShot's own parser (from_args) back to the same camera within TOL_*,
##   the settings taken, `--above` from above only; nothing else is in it (no
##   `--draw=`, `--rings=`, `--tint`, `--pink`: the shot tool takes none of
##   them as the game draws them). A
##   world file under the scratch folder is `$WK_SCRATCH/<the rest>`, one
##   elsewhere (or in a folder whose name only begins with the scratch's)
##   whole, and each expands in /bin/sh (and /bin/zsh) back to the path.
## - player, jetpack, flight, car, above: in each mode, from several cameras
##   (in the air no key held, physics on: the player sinks),
##   once the indicator shows, the text drawn (the label "WhereIndicator" under the UI layer itself, in
##   no group; shown with the developer overlay on and off and with every
##   group hidden; taking no clicks) parses with ViewShot.from_args, gives the
##   camera's position, look and field of view within TOL_*, the window's
##   size, the start options as given, `--above` exactly from above, and the
##   world file (its word expanding in /bin/sh, with the game's WK_SCRATCH, to
##   the game's); the shot it makes streams round the point the game streams
##   round (ViewShot.focus_xz against main.gd _focus, within FOCUS_M); it is at the bottom left (on a touch screen between the stick
##   and the buttons, clear of every touch area and label, below the view's
##   middle), monospace, its digits at least DIGIT_PX tall on screen, wrapped
##   at spaces with every row but the last full (only a word wider than a row
##   cut), and no other control meets it.
## - settings: the draw distance, the ring scale, the tint and the hole view
##   each changed alone from its default is NOT in the text (the shot tool's
##   `--draw=`/`--rings=` are refused off the profile, `--pink` is its flag
##   mode, it has no `--tint`), and the text still parses; the start options
##   --force-level1= and --unknown-ground= are in it when given.
## - sizes: 640x400 and 1280x800 windows.
## - path: WK_SCRATCH set (for a few frames) to a folder holding the world
##   file: the text's world file is `$WK_SCRATCH/<the rest>` (main.gd reads
##   it each frame), and expands back to the game's.
## - input: Cmd and Shift held (as for Cmd+Shift+3), a small mouse turn and a
##   key held leave it shown every frame, in the UI with its text made; a
##   finger on a touch screen too. In the air (jetpack, flight) physics is on
##   and no key held: the player sinks, and the indicator shows.
##
## The modes are checked with every setting off its default (WHERE_SETTINGS=0:
## at the defaults). WHERE_FRAMES=<dir> (a windowed run): for each camera the
## window's picture as the player sees it (`<what>-as-seen.png`), with every
## UI group hidden (`<what>.png`), the same with the player, the cars and the
## pin from above hidden (`<what>-no-actors.png`) and `<what>.json` ({text:
## the label's text as drawn, rect: its rectangle in the picture's pixels}),
## for the round trip through tools/shot.mjs.
##
## Exit 1 when a check fails, an error is logged or a section does not run.

const TestRun := preload("res://tests/support/test_run.gd")
const Until := preload("res://tests/support/until.gd")
const WindowRun := preload("res://tests/support/window_run.gd")
const HudChecks := preload("res://tests/support/hud_checks.gd")
const SECTIONS := ["rules", "player", "jetpack", "flight", "car", "above", "settings", "sizes", "path", "input"]
## The digits on screen at least this tall (px).
const DIGIT_PX := 12.0
## A notice long enough to run along the whole top left.
const LONG_NOTICE := "A notice long enough to run along the whole top of the view: https://www.google.com/maps/@?api=1&map_action=pano&viewpoint=31.2354679,23.4568288&heading=200&pitch=0 and then some more words so that it wraps"
## The tolerances of a re-shot camera against the live one: position (m;
## the text has 7 decimals of a degree, about 1 cm, and 0.01 m of height),
## angles and field of view (degrees; the text has 0.01).
const TOL_M := 0.03
const TOL_DEG := 0.03

## The shot's streaming point against the game's (m): from above the look
## meets the ground the game set its target on (AboveCamera: target.y the
## ground there), loaded since, at most a few centimetres off.
const FOCUS_M := 0.5

var failures := PackedStringArray()
var run: TestRun
var main: Node
var cameras_seen := {}


func _initialize() -> void:
	run = TestRun.start("where_indicator_test", SECTIONS, self, func() -> PackedStringArray: return failures, 900.0) as TestRun
	run.main(_body, func() -> void: print("WHERE_INDICATOR " + JSON.stringify(cameras_seen)))


func _fail(text: String) -> void:
	failures.append(text)
	printerr("FAIL " + text)


func _body() -> void:
	_rules()
	if EarthLoader.world_from_run() == "":
		for s in ["player", "jetpack", "flight", "car", "above", "settings", "sizes", "path", "input"]:
			run.not_run(s, "give --world=real and --world-file=")
		return
	# A real window of a usual size (needs one: the stretch scale is read from it).
	if not WindowRun.start(self):
		_fail("needs a window")
		return
	_window(Vector2i(1280, 800))
	await _frames(5)
	main = (load("res://main.tscn") as PackedScene).instantiate()
	root.add_child(main)
	await process_frame
	main.ui.indicator.show()
	var up := await Until.done(self, func() -> bool: return main.player != null and main.loader.is_loaded() or main._place_failure != "", 600.0)
	if main.player == null or main._place_failure != "":
		_fail("the game did not start: %s (%s)" % [main._place_failure, up])
		return
	await Until.done(self, func() -> bool: return main.mode_now() != "held", 60.0)
	if OS.get_environment("WHERE_SETTINGS") != "0":
		_settings_on(true)
	await _frames(10)
	await _player()
	await _jetpack()
	await _flight()
	await _car()
	await _above()
	await _settings()
	await _sizes()
	await _path()
	await _input()


func _window(size: Vector2i) -> void:
	DisplayServer.window_set_size(size)
	root.size = size


func _frames(n: int) -> void:
	for k in n:
		await physics_frame


func _angle_diff(a: float, b: float) -> float:
	return fposmod(a - b + 180.0, 360.0) - 180.0


## The draw distance and ring scale changed, the tint and the pink view on
## (`on`), or all back at their defaults.
func _settings_on(on: bool) -> void:
	var loader: WorldLoader = main.loader
	if on:
		main.change_distance(6000.0 / loader.draw_m, 1.5 / loader.ring_scale)
	else:
		main.change_distance(ViewShot.CAPTURE.draw_m / loader.draw_m, ViewShot.CAPTURE.ring_scale / loader.ring_scale)
	if loader.tint != on:
		main.toggle_tint()
	if main.pink != on:
		main.toggle_pink()


## What the text must carry besides the camera and the size: the start
## options as given. The draw distance, rings, tint and hole view are not in
## it: the shot tool takes none of them as the game draws them.
func _settings_wanted() -> PackedStringArray:
	var out := PackedStringArray()
	for option in ["force-level1", "unknown-ground"]:
		if RunOptions.value(option) != "":
			out.append("--%s=%s" % [option, RunOptions.value(option)])
	return out


## The shot tool's own reading of the text (new lines made spaces): its
## words as arguments to ViewShot.from_args (with the png it needs).
## {shot, settings, above, world_file} or {error}.
static func parse(text: String) -> Dictionary:
	var line := WhereIndicator.read(text)
	var words := line.split(" ")
	if words.size() < 3 or not words[0].begins_with("--view=") or not words[1].begins_with("--size=") \
			or not words[words.size() - 1].begins_with("--world-file=") or words[words.size() - 1].length() < 20:
		return {"error": "the line is not `--view=... --size=... [settings] [--above] --world-file=<tileset>`: %s" % line}
	var above := words[words.size() - 2] == "--above"
	var settings := words.slice(2, words.size() - (2 if above else 1))
	var shot := ViewShot.from_args(words.slice(0, words.size() - 1) + PackedStringArray(["--shot=x.png"]))
	if shot == null or shot.error != "":
		return {"error": "ViewShot refuses it: %s (%s)" % [shot.error if shot != null else "no shot", line]}
	for s in settings:
		if not RunOptions.KNOWN.has(s.trim_prefix("--").get_slice("=", 0)) or s in ["--above", "--tint", "--pink"] or s.begins_with("--draw=") or s.begins_with("--rings="):
			return {"error": "a setting the game does not know: %s" % s}
	return {"shot": shot, "settings": settings, "above": shot.above, "world_file": words[words.size() - 1].trim_prefix("--world-file=")}


# --- rules ---------------------------------------------------------------------

func _rules() -> void:
	var cases := [
		{"camera": "player", "lat": 31.2345678, "lon": -61.2345678, "height": 123.45, "heading": 0.0, "pitch": -8.4, "fov": 70.0},
		{"camera": "car", "lat": -17.6543210, "lon": 23.5367012, "height": -3.0, "heading": 359.996, "pitch": 25.0, "fov": 50.5},
		{"camera": "above", "lat": 12.5, "lon": 45.25, "height": 1014.3, "heading": 0.0, "pitch": -55.0, "fov": 50.0},
	]
	var settings := PackedStringArray(["--force-level1=2", "--unknown-ground=1"])
	var world := "/w/tileset.json-of-a-made-up-world.json"
	for vp: Dictionary in cases:
		var line := ViewLinks.shot_line(vp, Vector2i(1280, 800), settings, world)
		var got := parse(line)
		if got.has("error"):
			_fail("rules: %s" % got.error)
			continue
		var s: ViewShot = got.shot
		if s.size != Vector2i(1280, 800) or got.world_file != world or got.settings != settings or got.above != (vp.camera == "above"):
			_fail("rules: size %s settings %s above %s world %s in %s" % [s.size, got.settings, got.above, got.world_file, line])
		var want_heading := fposmod(snappedf(float(vp.heading), 0.01), 360.0)
		if absf(s.spec.lat - vp.lat) > 1e-7 or absf(s.spec.lon - vp.lon) > 1e-7 or absf(s.spec.alt - vp.height) > 0.01 \
				or absf(_angle_diff(s.spec.heading, want_heading)) > 0.006 or absf(s.spec.pitch - vp.pitch) > 0.006 or absf(s.spec.vfov - vp.fov) > 0.006:
			_fail("rules: %s read back as %s" % [line, s.spec])
		# Nothing but the shot's arguments: no mode, speed, T2 address, build or --world=.
		for word in ["·", "m/s", "--world=", "+", "--speed", "--draw", "--rings", "--tint", "--pink"]:
			if line.contains(word):
				_fail("rules: `%s` is in the line: %s" % [word, line])
	# No settings: none in the line, and it still parses.
	var plain := ViewLinks.shot_line(cases[0], Vector2i(1280, 800), PackedStringArray(), world)
	if parse(plain).has("error") or plain.contains("--force"):
		_fail("rules: with no settings: %s (%s)" % [plain, parse(plain).get("error", "")])
	# `--above` only with --view=, alt= and a look down.
	for bad: Array in [["--above", "--shot=x.png"], ["--top=lat=1,lon=2,width=100", "--above", "--shot=x.png"],
			["--view=lat=1,lon=2,ground=5,heading=0,pitch=-55,vfov=50", "--above", "--shot=x.png"],
			["--view=lat=1,lon=2,alt=500,heading=0,pitch=0,vfov=50", "--above", "--shot=x.png"]]:
		var shot := ViewShot.from_args(PackedStringArray(bad))
		if shot == null or shot.error == "":
			_fail("rules: %s taken" % [bad])
	# The world file under the scratch folder as `$WK_SCRATCH/<the rest>`
	# (ViewLinks.shell_path), anywhere else whole (in a folder whose name only
	# begins with the scratch's too); each word expands in a shell with that
	# WK_SCRATCH back to the path.
	for c: Array in [["/data/scratch", "/data/scratch/readout-r3/where-world/tileset.json", "$WK_SCRATCH/readout-r3/where-world/tileset.json"],
			["/data/scratch", "/data/scratch2/where-world/tileset.json", "/data/scratch2/where-world/tileset.json"],
			["/data/scratch", "/elsewhere/where-world/tileset.json", "/elsewhere/where-world/tileset.json"],
			["", "/data/scratch/readout-r3/where-world/tileset.json", "/data/scratch/readout-r3/where-world/tileset.json"]]:
		var word := ViewLinks.shell_path(c[1], c[0])
		if word != c[2]:
			_fail("rules: %s with WK_SCRATCH '%s' is written %s, wanted %s" % [c[1], c[0], word, c[2]])
		var line := ViewLinks.shot_line(cases[0], Vector2i(1280, 800), PackedStringArray(), word)
		for shell in _shells():
			var back := _shell_expand(line.get_slice(" ", line.get_slice_count(" ") - 1), c[0], shell)
			if back != "--world-file=" + c[1]:
				_fail("rules: %s, in %s with WK_SCRATCH '%s', expands to %s, not the path %s" % [word, shell, c[0], back, c[1]])
	run.done("rules")


## The shells a pasted line is checked in: /bin/sh (always: missing, the
## check fails) and /bin/zsh where there is one (macOS's own).
func _shells() -> PackedStringArray:
	var out := PackedStringArray(["/bin/sh"])
	if FileAccess.file_exists("/bin/zsh"):
		out.append("/bin/zsh")
	return out


## `word` as `shell` expands it with WK_SCRATCH set to `scratch`; when the
## shell does not run, what happened (never the word). The line goes in a
## script file: OS.execute reading the output runs its command through a
## shell of its own, which would expand `$WK_SCRATCH` first with the test's.
static func _shell_expand(word: String, scratch: String, shell := "/bin/sh") -> String:
	var script := ProjectSettings.globalize_path("user://where_indicator_expand.sh")
	var f := FileAccess.open(script, FileAccess.WRITE)
	if f == null:
		return "(could not write %s)" % script
	f.store_string("printf '%s' " + word + "\n")
	f.close()
	var out := []
	var code := OS.execute("/usr/bin/env", PackedStringArray(["WK_SCRATCH=" + scratch, shell, script]), out, true)
	return str(out[0]) if code == 0 and out.size() == 1 else "(%s exited %d: %s)" % [shell, code, out]


# --- the live game ---------------------------------------------------------------

func _indicator() -> WhereIndicator:
	return main.ui.find_child("WhereIndicator", true, false) as WhereIndicator


## The indicator as drawn now, checked against `camera` (the one drawing the
## world) and `mode`, with the developer overlay on and off, a long notice
## and a hint shown, and with every UI group hidden.
func _check(what: String, camera: Camera3D, mode: String, tol_m := TOL_M) -> void:
	main.ui.notice("put_back", LONG_NOTICE, 0.0)
	main.ui.set_hint("A hint under the notice, as long as a hint can be on a small screen: press E to drive")
	var dev := main.ui.extensions[DeveloperOverlay.EXTENSION] as DeveloperOverlay
	for debug_on in [true, false]:
		dev.set_on(debug_on)
		await process_frame
		await process_frame
		await _check_shown("%s%s" % [what, "" if debug_on else " (overlay off)"], camera, mode, tol_m)
	main.ui.set_hint("")
	main.ui.clear_notice()
	# Every group hidden (the host's `ui` command): still shown.
	var groups := Array(main.ui.shown.keys())
	main.ui.set_groups([], groups)
	await process_frame
	var node := _indicator()
	if node == null or not node.is_visible_in_tree():
		_fail("%s: every UI group hidden hides the indicator" % what)
	main.ui.set_groups(groups, [])
	dev.set_on(false)
	await _save_frames(what, camera)


## WHERE_FRAMES: the window as the player sees it (the overlay off, no
## notice), and again with the player and the cars hidden.
func _save_frames(what: String, camera: Camera3D) -> void:
	var dir := OS.get_environment("WHERE_FRAMES")
	if dir == "" or DisplayServer.get_name() == "headless":
		return
	var name := what.replace(" ", "-")
	# As the player sees it (`<what>-as-seen.png`), then with every UI group hidden
	await process_frame
	await RenderingServer.frame_post_draw
	root.get_texture().get_image().save_png("%s/%s-as-seen.png" % [dir, name])
	# Every UI group hidden (a hint, the touch controls): the indicator alone over the world.
	var groups := Array(main.ui.shown.keys())
	main.ui.set_groups([], groups)
	await process_frame
	await RenderingServer.frame_post_draw
	var node := _indicator()
	var text := node.text
	var rect := root.get_final_transform() * node.get_global_rect()
	root.get_texture().get_image().save_png("%s/%s.png" % [dir, name])
	# The actors: every mesh of the player and the cars (a car's wheels are not under its body).
	var actors: Array[Node] = []
	for who: Node in [main.player] + Array(main.cars):
		actors.append_array(who.find_children("*", "GeometryInstance3D", true, false))
		if who is Car:
			actors.append_array((who as Car).body.find_children("*", "GeometryInstance3D", true, false))
	# From above the pin (a red cone over everything): not the world, no shot draws it.
	if main.above.marker != null:
		actors.append(main.above.marker)
	var was := actors.map(func(a: Node) -> bool: return (a as GeometryInstance3D).visible)
	for a in actors:
		(a as GeometryInstance3D).visible = false
	await process_frame
	await RenderingServer.frame_post_draw
	root.get_texture().get_image().save_png("%s/%s-no-actors.png" % [dir, name])
	for k in actors.size():
		(actors[k] as GeometryInstance3D).visible = was[k]
	main.ui.set_groups(groups, [])
	var f := FileAccess.open("%s/%s.json" % [dir, name], FileAccess.WRITE)
	f.store_string(JSON.stringify({"text": text, "rect": [rect.position.x, rect.position.y, rect.size.x, rect.size.y], "window": [root.size.x, root.size.y]}, "  "))
	f.close()


func _check_shown(what: String, camera: Camera3D, mode: String, tol_m: float) -> void:
	var node := _indicator()
	if node == null:
		_fail("%s: no WhereIndicator in the UI" % what)
		return
	if not node.is_visible_in_tree() or node.text.strip_edges() == "":
		_fail("%s: the indicator is not shown (visible %s, text '%s')" % [what, node.is_visible_in_tree(), node.text])
		return
	if node.get_parent() != main.ui:
		_fail("%s: the indicator is under %s, not the UI layer itself (a group hides what is under it)" % [what, node.get_parent().get_path()])
	if node.mouse_filter != Control.MOUSE_FILTER_IGNORE:
		_fail("%s: the indicator takes clicks (mouse_filter %d): nothing is copied" % [what, node.mouse_filter])
	var view: Rect2 = main.ui.view_rect()
	var rect := node.get_global_rect()
	if not view.encloses(rect):
		_fail("%s: the indicator %s is not inside the view %s" % [what, rect, view])
	# The bottom left; on a touch screen along the bottom between the stick and
	# the buttons, clear of every touch area and label, below the view's middle.
	var left := view.position.x
	var bottom := view.end.y
	var touching: bool = main.touch != null and main.touch.is_visible_in_tree()
	if touching:
		var area: Rect2 = main.touch.indicator_area()
		left = area.position.x
		bottom = area.position.y
		if rect.end.y < view.end.y - 80.0:
			_fail("%s: the indicator %s is not on the bottom edge %.0f" % [what, rect, view.end.y])
		for name: String in main.touch.control_rects():
			var r: Rect2 = main.touch.control_rects()[name]
			if r.intersects(rect):
				_fail("%s: the indicator %s meets the touch %s %s" % [what, rect, name, r])
		if rect.position.y < view.get_center().y:
			_fail("%s: the indicator %s reaches above the view's middle (%.0f)" % [what, rect, view.get_center().y])
	if rect.position.x - left > 40.0 or rect.position.x < left - 1.0 or absf(bottom - rect.end.y) > 40.0:
		_fail("%s: the indicator %s is not at the bottom left %s (left %.0f, bottom %.0f)" % [what, rect, view, left, bottom])
	_check_rows(what, node)
	var got := parse(node.text)
	if got.has("error"):
		_fail("%s: %s" % [what, got.error])
		return
	var s: ViewShot = got.shot
	var xz := s.xz_in(main.loader)
	var at := camera.global_position
	var live_forward := -camera.global_basis.z
	var shot_forward := Basis.from_euler(Vector3(deg_to_rad(s.spec.pitch), -deg_to_rad(s.spec.heading), 0.0)) * Vector3(0, 0, -1)
	var off_m := Vector3(xz.x, s.spec.alt - main.loader.to_place(Vector3.ZERO).y, xz.y).distance_to(at)
	var off_deg := rad_to_deg(live_forward.angle_to(shot_forward))
	var vfov: float = s.fields_of_view().vfov
	var viewport_size := Vector2i(main.view.viewport.size)
	if off_m > tol_m or off_deg > TOL_DEG or absf(vfov - camera.fov) > TOL_DEG:
		_fail("%s: the text re-shoots %.3f m and %.3f° off the camera, vfov %.3f vs %.3f: %s" % [what, off_m, off_deg, vfov, camera.fov, node.text])
	if s.size != viewport_size or got.above != (mode == "above"):
		_fail("%s: size %s (window %s), --above %s in mode '%s'" % [what, s.size, viewport_size, got.above, mode])
	if got.settings != _settings_wanted():
		_fail("%s: the settings %s, the game draws with %s" % [what, got.settings, _settings_wanted()])
	# The shot streams round the point the game streams round (from above the
	# point looked at, main.gd _focus; else the camera's point, which is not the
	# player's on foot: there only from above is it checked).
	if mode == "above":
		var focus: Vector3 = main._focus()
		var shot_focus := s.focus_xz(main.loader)
		if not shot_focus.is_finite() or shot_focus.distance_to(Vector2(focus.x, focus.z)) > FOCUS_M:
			_fail("%s: the shot streams round %s, the game round %s (%.2f m apart)" % [what, shot_focus, Vector2(focus.x, focus.z), shot_focus.distance_to(Vector2(focus.x, focus.z))])
	var scratch := OS.get_environment("WK_SCRATCH")
	var file := EarthLoader.world_file_from_run()
	var expanded := _shell_expand("--world-file=" + got.world_file, scratch)
	if got.world_file != ViewLinks.shell_path(file, scratch) or expanded != "--world-file=" + file:
		_fail("%s: world file '%s', expanding to '%s' (game: '%s', WK_SCRATCH '%s')" % [what, got.world_file, expanded, file, scratch])
	_check_readable(what, node)
	_check_clear(what, node)
	cameras_seen.get_or_add(what.get_slice(" ", 0), []).append({"what": what, "text": node.text, "rows": node.get_line_count(), "off_m": off_m, "off_deg": off_deg})


## Never cut: the label shows every row of its text, each row no wider than
## the view (less the margins), every row but the last full against the room
## on screen (_room), and the text read back (WhereIndicator.read: a backslash
## ending a row joins it to the next, any other new line is a space) is the
## line it was made from.
func _check_rows(what: String, node: WhereIndicator) -> void:
	if node.get_visible_line_count() < node.get_line_count() or node.clip_text or node.text_overrun_behavior != TextServer.OVERRUN_NO_TRIMMING \
			or node.autowrap_mode != TextServer.AUTOWRAP_OFF or node.get_line_count() != node.text.split("\n").size():
		_fail("%s: the label shows %d of its %d lines, %d rows in its text (clip %s, overrun %d, wrap %d)" % [what, node.get_visible_line_count(), node.get_line_count(),
			node.text.split("\n").size(), node.clip_text, node.text_overrun_behavior, node.autowrap_mode])
	var width: float = main.ui.view_rect().size.x - 2.0 * WhereIndicator.MARGIN
	var font := node.get_theme_font("font")
	var font_size := node.get_theme_font_size("font_size")
	for row in node.text.split("\n"):
		if font.get_string_size(row, HORIZONTAL_ALIGNMENT_LEFT, -1, font_size).x > width:
			_fail("%s: the row `%s` is wider than the view (%.0f)" % [what, row, width])
	# Every row but the last is full, whatever the line's length (the world
	# file's path is as long as its folder): the start of the next row could not
	# have joined it in the room on screen, worked out here, not read from the
	# indicator (a narrower wrap would pass a check at its own width). After a cut (a row
	# ending in a backslash) not one more character fits; after a space, not the
	# next word, or, when that word is itself cut (wider than a row), not even
	# its first character and a backslash.
	var room := _room(node)
	var rows := node.text.split("\n")
	for i in rows.size() - 1:
		var row: String = rows[i]
		var first := rows[i + 1].get_slice(" ", 0)
		var joined: String = row.trim_suffix("\\") + rows[i + 1].left(1) + "\\" if row.ends_with("\\") \
			else row + " " + (first.left(1) + "\\" if first.ends_with("\\") else first)
		if font.get_string_size(joined, HORIZONTAL_ALIGNMENT_LEFT, -1, font_size).x <= room:
			_fail("%s: row %d of %d is not full: `%s` fits in the room on screen %.0f" % [what, i + 1, rows.size(), joined, room])
	if WhereIndicator.read(node.text) != node.shown:
		_fail("%s: the text read back is not the line it shows:\n%s\n%s" % [what, WhereIndicator.read(node.text), node.shown])


## The room on screen for the indicator's rows (its units), from the screen
## itself: as wide as the base UI's text (GameUI.text_width) and left of the
## developer overlay's column at the right edge (GameUI.RIGHT_COLUMN), its
## backing's margins left out; on a touch screen also no wider than the bottom
## edge between the stick and the buttons (TouchControls.indicator_area).
func _room(node: WhereIndicator) -> float:
	var view: Rect2 = main.ui.view_rect()
	var backing: float = node.get_theme_stylebox("normal").get_minimum_size().x
	var room: float = minf(main.ui.text_width(backing), view.size.x - 2.0 * WhereIndicator.MARGIN - GameUI.RIGHT_COLUMN - backing)
	if main.touch != null and main.touch.is_visible_in_tree():
		room = minf(room, main.touch.indicator_area().size.x)
	return room


## Monospace (every digit, the dot, the minus and the letters as wide), its
## digits at least DIGIT_PX tall on screen (the font's own digit height at
## its size, in the window's pixels whatever the stretch), inside the window,
## its white readable on its backing over every ground (HudChecks.panel_contrast).
func _check_readable(what: String, node: Label) -> void:
	var font := node.get_theme_font("font")
	var font_size := node.get_theme_font_size("font_size")
	var widths := {}
	for ch in "0123456789.-=,abcxyzW".split(""):
		widths[snappedf(font.get_char_size(ch.unicode_at(0), font_size).x, 0.01)] = true
	if widths.size() != 1:
		_fail("%s: the indicator's font is not monospace: widths %s" % [what, widths.keys()])
	var scale: float = root.get_final_transform().get_scale().x
	var digit := WhereIndicator.digit_height(font, font_size) * scale
	if digit < DIGIT_PX - 0.01:
		_fail("%s: the digits are %.1f px tall on screen (font %d at scale %.3f), at least %.0f" % [what, digit, font_size, scale, DIGIT_PX])
	var window := Rect2(Vector2.ZERO, root.get_visible_rect().size)
	if not window.encloses(node.get_global_rect()):
		_fail("%s: the indicator %s is not inside the window %s" % [what, node.get_global_rect(), window])
	# White on its backing, readable over every ground (magenta, white, black, sky, grey).
	HudChecks.panel_contrast(node.get_theme_color("font_color"), (node.get_theme_stylebox("normal") as StyleBoxFlat).bg_color, what, _fail)


## Every visible control that draws something, the indicator aside.
func _drawing_controls(node: Node, into: Array) -> void:
	for child in node.get_children():
		var c := child as Control
		if c != null and not c.is_visible_in_tree():
			continue
		if c != null and c.name != "WhereIndicator" and c.modulate.a > 0.0 and (c is BaseButton or c is TextureRect or c is ColorRect or c is Panel or c is PanelContainer \
				or (c is Label and (c as Label).text != "")):
			into.append(c)
		if c == null or c.name != "WhereIndicator":
			_drawing_controls(child, into)


## No other visible control's rectangle meets the indicator's, but for a
## label drawn under it on the same canvas (its backing covers that: the
## developer text at a touch 640x400, where the stick lifts the indicator).
func _check_clear(what: String, node: Label) -> void:
	var rect := node.get_global_rect()
	var drawn := []
	_drawing_controls(main.ui, drawn)
	if main.touch != null:
		_drawing_controls(main.touch, drawn)
	for c: Control in drawn:
		if c.get_global_rect().intersects(rect):
			if c is Label and c.get_canvas() == node.get_canvas() and node.is_greater_than(c):
				continue
			_fail("%s: %s %s meets the indicator %s" % [what, main.get_path_to(c), c.get_global_rect(), rect])


func _player() -> void:
	var rig: Node3D = main.player.camera_rig
	var arm: SpringArm3D = rig.spring_arm
	var saved := [rig.global_rotation.y, arm.rotation.x]
	for k: Array in [[0.0, -30.0], [90.0, -8.0], [200.0, 0.0], [315.0, 20.0]]:
		rig.global_rotation = Vector3(0.0, deg_to_rad(-k[0]), 0.0)
		arm.rotation.x = deg_to_rad(k[1])
		await _frames(2)
		await _check("player %.0f %.0f" % [k[0], k[1]], main.player.get_camera(), main.mode_now())
	rig.global_rotation = Vector3(0.0, saved[0], 0.0)
	arm.rotation.x = saved[1]
	run.done("player")


## On the jetpack at its normal step (mode jetpack).
func _jetpack() -> void:
	Input.action_press("jetpack", 1.0)
	await Until.done(self, func() -> bool: return main.mode_now() == "jetpack", 30.0)
	# Up a way, so that the sinking after the key is let go lasts through the checks.
	await _frames(600)
	Input.action_release("jetpack")
	# No input, physics on (as a player is): the player sinks at the jetpack's
	# slow descent once the lift is spent (half a second), and the indicator shows.
	await _frames(30)
	var rig: Node3D = main.player.camera_rig
	var saved: float = rig.global_rotation.y
	rig.global_rotation = Vector3(0.0, deg_to_rad(-60.0), 0.0)
	await _check("jetpack 60", main.player.get_camera(), main.mode_now())
	await _check_sinking("jetpack")
	rig.global_rotation = Vector3(0.0, saved, 0.0)
	await Until.done(self, func() -> bool: return main.mode_now() in ["walk", "run"], 120.0)
	run.done("jetpack")


## The player sinks (physics on, no key held: the test is not held still):
## over the next second at least 0.5 m, and the indicator stays shown.
func _check_sinking(what: String) -> void:
	var y0: float = main.player.global_position.y
	await _frames(60)
	var sank: float = y0 - main.player.global_position.y
	if sank < 0.5:
		_fail("%s: the player sank only %.2f m in a second (physics must be on, no key held)" % [what, sank])
	if not _indicator().is_visible_in_tree():
		_fail("%s: the indicator is hidden while the player sinks with no input" % what)


## Flying (the jetpack a step up: mode flight).
func _flight() -> void:
	main.player.step_jetpack(1)
	Input.action_press("jetpack", 1.0)
	await Until.done(self, func() -> bool: return main.mode_now() == "flight", 30.0)
	await _frames(300)
	Input.action_release("jetpack")
	# No input, physics on, as in the jetpack, once the flight's speed is shed
	# (the text is made once a frame: a camera racing on is off it by a frame's way).
	await Until.done(self, func() -> bool: return main.player.velocity.length() < 2.0, 30.0)
	var rig: Node3D = main.player.camera_rig
	var saved: float = rig.global_rotation.y
	for heading in [10.0, 140.0]:
		rig.global_rotation = Vector3(0.0, deg_to_rad(-heading), 0.0)
		await _frames(2)
		await _check("flight %.0f" % heading, main.player.get_camera(), main.mode_now())
	await _check_sinking("flight")
	rig.global_rotation = Vector3(0.0, saved, 0.0)
	main.player.step_jetpack(-1)
	await Until.done(self, func() -> bool: return main.mode_now() in ["walk", "run"], 120.0)
	run.done("flight")


func _car() -> void:
	var car: Car = main.cars[0]
	main.player.global_position = car.body.global_position + Vector3(2.0, 0.0, 0.0)
	main.enter_car(car)
	car.body.freeze = true
	var start := car.body.global_transform
	for heading in [0.0, 100.0, 250.0]:
		car.body.global_transform = Transform3D(Basis(Vector3.UP, deg_to_rad(-heading)), start.origin)
		# Parked: a frozen body keeps the velocity it had, which the chase
		# camera reads (its view widens with speed, so it never settles).
		car.body.linear_velocity = Vector3.ZERO
		car.body.angular_velocity = Vector3.ZERO
		car.body.reset_physics_interpolation()
		main.chase._place(0.0)
		await process_frame
		main.chase._place(0.0)
		await _check("car %.0f" % heading, main.chase.camera, main.mode_now())
		if main.touch != null and main.touch.is_visible_in_tree():
			# Touch in a car: the box ends left of BRAKE (the button drawn
			# there), not of RUN's place. Its rows are as many as the line
			# needs at that width (_check_rows: every row but the last full).
			# (The indicator takes its place a frame after the groups are back.)
			await process_frame
			await process_frame
			var node := _indicator()
			var brake: Rect2 = main.touch.control_rects()["rise"]
			_check_rows("car %.0f (touch, groups back)" % heading, node)
			if node.get_global_rect().end.x > brake.position.x:
				_fail("car %.0f: the indicator %s reaches BRAKE %s" % [heading, node.get_global_rect(), brake])
			if main.touch.indicator_area().end.x < brake.position.x - TouchControls.INDICATOR_GAP - 1.0:
				_fail("car %.0f: the indicator's area ends at %.0f, short of BRAKE (%.0f)" % [heading, main.touch.indicator_area().end.x, brake.position.x])
	car.body.global_transform = start
	car.body.freeze = false
	main.exit_car()
	await _frames(30)
	run.done("car")


func _above() -> void:
	main.host.send({"cmd": "camera", "mode": "above", "id": "a1"})
	await _frames(5)
	for d in [800.0, 400.0]:
		# Zoomed as the player zooms (AboveCamera.zoom, round the point looked
		# at): the game's shadow reach follows the distance there.
		main.above.zoom(d / main.above.distance)
		if not is_equal_approx(main.above.distance, d) or not is_equal_approx(main.sun.directional_shadow_max_distance, d * AboveCamera.SHADOW_PER_DISTANCE):
			_fail("above: zoomed to %.0f m: the distance is %.1f m, the shadow reach %.1f m" % [d, main.above.distance, main.sun.directional_shadow_max_distance])
		await _frames(5)
		await _check("above %.0f" % d, main.above.camera, "above")
	main.host.send({"cmd": "camera", "mode": "player", "id": "a2"})
	await Until.done(self, func() -> bool: return main.mode_now() != "held", 60.0)
	# Its cost, made every frame.
	var t0 := Time.get_ticks_usec()
	for k in 200:
		main.view_line()
	var us := (Time.get_ticks_usec() - t0) / 200.0
	print("the indicator's text: %.1f µs a frame" % us)
	if us > 500.0:
		_fail("cost: the indicator's text takes %.0f µs a frame (at most 500)" % us)
	run.done("above")


## Each drawing setting alone off its default is NOT in the text (the shot
## tool has no argument for it as the game draws it), and the shot tool
## still takes the text; the start options are in it as given.
func _settings() -> void:
	_settings_on(false)
	await _frames(3)
	var got := parse(_indicator().text)
	if got.has("error") or got.settings != _settings_wanted():
		_fail("settings: at the defaults: %s, wanted %s (%s)" % [got.get("settings", []), _settings_wanted(), got.get("error", "")])
	var loader: WorldLoader = main.loader
	var steps := [
		["--draw=", func() -> void: main.change_distance(0.5, 1.0), func() -> void: main.change_distance(2.0, 1.0)],
		["--rings=", func() -> void: main.change_distance(1.0, 2.0), func() -> void: main.change_distance(1.0, 0.5)],
		["--tint", func() -> void: main.toggle_tint(), func() -> void: main.toggle_tint()],
		["--pink", func() -> void: main.toggle_pink(), func() -> void: main.toggle_pink()],
	]
	for step: Array in steps:
		(step[1] as Callable).call()
		await _frames(2)
		got = parse(_indicator().text)
		var carried: bool = got.has("error") or _indicator().text.contains(step[0])
		if carried or got.settings != _settings_wanted():
			_fail("settings: %s changed, the text carries %s (%s) (it must not carry it); wanted %s" % [step[0], got.get("settings", []), got.get("error", ""), _settings_wanted()])
		(step[2] as Callable).call()
		await _frames(2)
	if loader.draw_m != ViewShot.CAPTURE.draw_m or loader.ring_scale != ViewShot.CAPTURE.ring_scale:
		_fail("settings: not back at the defaults: %s m, rings %s" % [loader.draw_m, loader.ring_scale])
	run.done("settings")


## Two window sizes (the stretch scales the base 1440x900 down at the small
## one): the digits at least DIGIT_PX tall on screen, the indicator in the
## window and clear of the other controls, in each; the text carries the
## window's own size.
func _sizes() -> void:
	var was := root.size
	for size: Vector2i in [Vector2i(640, 400), Vector2i(1280, 800)]:
		_window(size)
		await _frames(8)
		await _check("size %dx%d" % [size.x, size.y], main.player.get_camera(), main.mode_now())
		var node := _indicator()
		var got := parse(node.text)
		if not got.has("error") and got.shot.size != Vector2i(main.view.viewport.size):
			_fail("size %s: the text says %s" % [size, got.shot.size])
		if size == Vector2i(1280, 800):
			var first: String = node.text.split("\n")[0].split(" ")[0]
			if not first.begins_with("--view=") or first.ends_with("\\"):
				_fail("size %s: the `--view=` word is not whole on the first row: %s" % [size, node.text])
		var scale: float = root.get_final_transform().get_scale().x
		print("size %s: scale %.3f, %d rows, %.0f px tall on screen, digits %.1f px" % [size, scale, node.get_line_count(), node.get_global_rect().size.y * scale,
			WhereIndicator.digit_height(node.get_theme_font("font"), node.get_theme_font_size("font_size")) * scale])
		# No bound on its height but the view's (checked with the rest): its rows
		# follow the world file's path, which the line must carry whole (8 to 9
		# rows, half the view, at 640x400 with every setting given; measured 2026-12-11).
	_window(was)
	await _frames(5)
	run.done("sizes")


## With WK_SCRATCH set to a folder holding the world file, the text's world
## file is `$WK_SCRATCH/<the rest>` (main.gd reads it each frame) and expands
## back to the game's; a folder whose name only begins with that folder's
## leaves it whole. WK_SCRATCH is put back as it was.
func _path() -> void:
	var file := EarthLoader.world_file_from_run()
	var had := OS.has_environment("WK_SCRATCH")
	var was := OS.get_environment("WK_SCRATCH")
	var folder := file.get_base_dir().get_base_dir()
	for c: Array in [[folder, "$WK_SCRATCH/" + file.trim_prefix(folder + "/")], [folder.left(folder.length() - 1), file]]:
		OS.set_environment("WK_SCRATCH", c[0])
		await process_frame
		await process_frame
		var got := parse(_indicator().text)
		var back := _shell_expand("--world-file=" + str(got.get("world_file", "")), c[0])
		if got.has("error") or got.world_file != c[1] or back != "--world-file=" + file:
			_fail("path: WK_SCRATCH %s: the world file is '%s' (wanted '%s'), expanding to '%s' (%s)" % [c[0], got.get("world_file", ""), c[1], back, got.get("error", "")])
	if had:
		OS.set_environment("WK_SCRATCH", was)
	else:
		OS.unset_environment("WK_SCRATCH")
	run.done("path")


## Shown whatever the player does, so a screenshot taken with the keys has
## it (Cmd and Shift are held before the 3 of Cmd+Shift+3): Cmd and Shift
## pressed (as macOS sends them), a small mouse turn and a key held (walking),
## then a finger down on a touch screen; in the UI with its line made all the
## while.
func _input() -> void:
	var node := _indicator()
	# The player's own view (the moving frame saved below is as a player sees it).
	(main.ui.extensions[DeveloperOverlay.EXTENSION] as DeveloperOverlay).set_on(false)
	await _frames(2)
	var keys: Array[InputEventKey] = []
	for k: Array in [[KEY_META, true, false], [KEY_SHIFT, true, true]]:
		var e := InputEventKey.new()
		e.keycode = k[0]
		e.physical_keycode = k[0]
		e.meta_pressed = k[1]
		e.shift_pressed = k[2]
		e.pressed = true
		keys.append(e)
		Input.parse_input_event(e)
	var motion := InputEventMouseMotion.new()
	motion.relative = Vector2(1.0, 0.0)
	motion.position = Vector2(300.0, 300.0)
	Input.parse_input_event(motion)
	Input.action_press("move_forward", 1.0)
	var hidden_frames := 0
	for k in 60:
		await process_frame
		hidden_frames += 0 if node.is_visible_in_tree() else 1
	if hidden_frames > 0:
		_fail("input: Cmd and Shift held, a mouse turn and a key held, the indicator hidden in %d of 60 frames" % hidden_frames)
	if node.get_parent() != main.ui or not node.shown.begins_with("--view=") or node.shown != main.ui.view_line:
		_fail("input: a key held, the indicator is not in the UI with the line made (parent %s, shown '%s')" % [node.get_parent(), node.shown])
	var dir := OS.get_environment("WHERE_FRAMES")
	if dir != "" and DisplayServer.get_name() != "headless":
		await RenderingServer.frame_post_draw
		root.get_texture().get_image().save_png("%s/moving-as-seen.png" % dir)
	Input.action_release("move_forward")
	for e in keys:
		var up := e.duplicate() as InputEventKey
		up.pressed = false
		up.meta_pressed = false
		up.shift_pressed = false
		Input.parse_input_event(up)
	# A finger on a touch screen.
	if main.touch != null and main.touch.is_visible_in_tree():
		var touch := InputEventScreenTouch.new()
		touch.index = 0
		touch.position = root.get_visible_rect().size * Vector2(0.5, 0.3)
		touch.pressed = true
		Input.parse_input_event(touch)
		for k in 3:
			await process_frame
		if not node.is_visible_in_tree():
			_fail("input: a finger down hid the indicator")
		touch = touch.duplicate()
		touch.pressed = false
		Input.parse_input_event(touch)
		await process_frame
	run.done("input")
