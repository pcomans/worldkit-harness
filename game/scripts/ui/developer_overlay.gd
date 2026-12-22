class_name DeveloperOverlay
extends Node
## The developer overlay: an extension of the game's UI (GameUI), off unless
## asked for: `--dev-overlay` (web `?dev-overlay`) at the start, the host's
## `ui` command, or F3 while playing, all through GameUI.set_groups on its
## groups. Its groups:
##
## - `text`: the debug text, top left: one line per fact (build, frame rate,
##   tiles drawn, magenta share, distances, re-bases, the car, where you
##   are), each with a dark backing; the player notice among its lines while
##   it is shown (GameUI.notice_drawn_in), else the base UI draws the notice.
## - `tuning`: the column of buttons at the right edge (draw distance, ring
##   scale, states) with their label, and the touch TINT button.
##   The F2 list of the Earth world's starts (1 to 9 to go) takes the place
##   of the debug text's lines while it is open: it is part of `text`.
## - `states`: the tile-state map (K).
##
## Its keys (L tint, P pink, K states, [ ] - = distances, F2 and
## 1 to 9 the starts) work while any of its
## groups is shown; F3 shows or hides all its groups.
##
## It reads what the game publishes (GameUI.player_state, the frame's one
## reading) and the game's own state (main.gd: the loader, the player, the
## cars); the game never reaches into these nodes.

const EXTENSION := "developer"
const GROUPS := ["text", "tuning", "states"]
const HUD_PANEL := Color(0.0, 0.0, 0.0, 0.6)
const HUD_PAD := 4.0
const TINT_LEGEND := "tint by level (L): 0 none, 1 blue, 2 orange, 3 pink, 4 green, context violet"
const PINK_LEGEND := "green under the ground (P): a hole in it shows green"

## main.gd (duck-typed: loader, player, driving, cars, touch, pink, ...).
var game: Node
var ui: GameUI
var _groups := {}

var hud: Label
var hud_source := ""
var _hud_backing: HudBacking
## The debug text shows only the build and position lines (a tap on it
## toggles this on a touch screen).
var hud_compact := false
var _hud_lines := PackedStringArray()
var _distance_bar: VBoxContainer
var _distance_label: Label
## Street View and Google Earth at the view's viewpoint (ViewLinks), in a
## real world only: {site: Button}.
var link_buttons := {}
## The link offered when the overlay last had a viewpoint.
var _offered_last: String = ViewLinks.STREET_VIEW
## The preset list (key F2) while open, as lines of the debug text (empty:
## closed): set_hud_text lays them out with the rest.
var _presets_lines := PackedStringArray()
var _states_asked := false


func _init(main: Node = null) -> void:
	game = main


func ui_groups() -> Array:
	return GROUPS


## The groups made for it (GameUI.add_extension): its nodes go under them.
func attach(owner_ui: GameUI, groups: Dictionary) -> void:
	ui = owner_ui
	_groups = groups
	make_hud(groups.text)
	ui.notice_drawn_in.append("%s.text" % EXTENSION)
	_make_distance_bar(groups.tuning)
	ui.groups_changed.connect(func(_g: Dictionary) -> void: _on_groups())
	# Its text in the world's view (GameUI.view_rect).
	ui.view_changed.connect(func() -> void:
		hud.position = ui.top_left()
		set_hud_text(hud_source))
	hud.position = ui.top_left()
	set_hud_text(hud_source)
	if game != null and game.get("touch") != null:
		use_touch(game.touch)
	set_on(_wanted_at_start())


## `--dev-overlay` (web `?dev-overlay` or `?dev-overlay=1`).
static func _wanted_at_start() -> bool:
	return RunOptions.flag("dev-overlay")


## Every group of the overlay shown or hidden (the start option and F3; the
## host's `ui` command names the groups itself): GameUI.set_groups.
func set_on(on: bool) -> void:
	var names := GROUPS.map(func(g: String) -> String: return "%s.%s" % [EXTENSION, g])
	ui.set_groups(names if on else [], [] if on else names)


## Whether any of its groups is shown (its keys work then).
func is_on() -> bool:
	for g: String in GROUPS:
		if ui.shown["%s.%s" % [EXTENSION, g]]:
			return true
	return false


func _on_groups() -> void:
	var touch: TouchControls = game.get("touch") if game != null else null
	if touch != null:
		touch.tint_shown = ui.shown["%s.tuning" % EXTENSION]
		touch.queue_redraw()


## The touch layer is there (TouchControls, base UI): the debug text set for
## it (a larger font, collapsed to start with) and laid out by it.
func use_touch(touch: TouchControls) -> void:
	hud.add_theme_font_size_override("font_size", 20)
	hud_compact = true
	touch.hud = hud
	touch.overlay = self
	touch.tint_shown = ui.shown["%s.tuning" % EXTENSION] if ui != null else true
	touch.layout()


# --- The debug text ----------------------------------------------------------------

## The debug text, top left (indicator_test's layout section builds it the same way).
func make_hud(parent: Control) -> void:
	_hud_backing = HudBacking.new()
	_hud_backing.name = "HudBacking"
	_hud_backing.color = HUD_PANEL
	parent.add_child(_hud_backing)
	parent.get_viewport().size_changed.connect(func() -> void: set_hud_text(hud_source))
	hud = Label.new()
	hud.name = "Hud"
	hud.position = Vector2(12, 8)
	hud.add_theme_color_override("font_color", Color.WHITE)
	hud.add_theme_color_override("font_shadow_color", Color.BLACK)
	parent.add_child(hud)
	set_hud_text(game.build_line() if game != null else "")


## The debug text set: each line wrapped at words to hud_width() (so no
## line runs under the buttons on the right), and a box drawn behind each
## line, as wide as it.
func set_hud_text(text: String) -> void:
	hud_source = text
	if hud == null:
		return
	var font := hud.get_theme_font("font")
	var size := hud.get_theme_font_size("font_size")
	var limit := hud_width()
	var out := PackedStringArray()
	for line in text.split("\n"):
		var now := ""
		for word in line.split(" "):
			var next := word if now == "" else now + " " + word
			if now != "" and font.get_string_size(next, HORIZONTAL_ALIGNMENT_LEFT, -1, size).x > limit:
				out.append(now)
				now = "  " + word
			else:
				now = next
		out.append(now)
	hud.text = "\n".join(out)
	var step := font.get_height(size) + hud.get_theme_constant("line_spacing")
	var rects: Array[Rect2] = []
	for k in out.size():
		var w := font.get_string_size(out[k], HORIZONTAL_ALIGNMENT_LEFT, -1, size).x
		if w > 0.0:
			rects.append(Rect2(hud.position + Vector2(-HUD_PAD, k * step - HUD_PAD * 0.5), Vector2(w + 2.0 * HUD_PAD, step + HUD_PAD * 0.5)))
	_hud_backing.rects = rects
	_hud_backing.queue_redraw()


## How wide a debug-text line may be (px): to the left of the distance
## buttons on the right (_make_distance_bar: 112 px from the right edge), or
## of the touch layer's top-right button, with 12 px between.
func hud_width() -> float:
	var view := hud.get_viewport_rect().size if hud.is_inside_tree() else Vector2(1440.0, 900.0)
	var right := view.x - 112.0 - 12.0
	var touch: TouchControls = game.get("touch") if game != null else null
	if touch != null:
		right = minf(right, touch.tint_left() - 12.0)
	return maxf(200.0, right - hud.position.x - HUD_PAD)


## The boxes behind the debug text's lines (canvas pixels).
func hud_line_rects() -> Array[Rect2]:
	return _hud_backing.rects


class HudBacking extends Control:
	var rects: Array[Rect2] = []
	var color := Color.BLACK

	func _ready() -> void:
		mouse_filter = Control.MOUSE_FILTER_IGNORE

	func _draw() -> void:
		for r in rects:
			draw_rect(r, color)


## The debug text from its lines now (`lines`) and those always shown below
## them (`tail`: legends, a failure, a note): while the F2 list is open the
## list takes the place of `lines` (a menu: the rest comes back when it
## closes), so its up to nine starts fit above the indicator on a small view
## (the full lines and the list together ran into it at 1152 x 648 and on a
## phone in landscape: indicator_test, layout).
func compose_hud(lines: PackedStringArray, tail: PackedStringArray) -> String:
	return "\n".join((_presets_lines if not _presets_lines.is_empty() else lines) + tail)


## The preset list opened in the debug text: `list` is the world's presets
## ({name, lat, lon}, WorldSource.presets), one line each, what the keys do
## said on the first (no line of its own: nine starts then fit above the
## indicator on a phone in landscape, 720 px tall after the content scale).
func open_presets(list: Array) -> void:
	_presets_lines = PackedStringArray()
	for k in list.size():
		_presets_lines.append("%s%d  %s  (%.4f, %.4f)%s" % ["Starts: " if k == 0 else "", k + 1, list[k].name, list[k].lat, list[k].lon, "   (press a number; F2 closes)" if k == 0 else ""])
	if list.is_empty():
		_presets_lines.append("Starts: NONE: the world lists no preset starts (F2 closes)")


## The list closed (a full reset: nothing of the place before carries over).
func close_presets() -> void:
	_presets_lines = PackedStringArray()


## F2: the preset starts of the Earth world, 1 to 9 to go (a full reset there,
## as a fresh start would be); F2 closes the list.
func _toggle_presets() -> void:
	var earth := game.loader as EarthLoader
	if earth == null or earth.source == null:
		return
	if not _presets_lines.is_empty():
		_presets_lines = PackedStringArray()
		return
	open_presets(earth.source.presets())


# --- The tuning buttons ------------------------------------------------------------

## Buttons for the distances and the state view: a column at the right
## edge, below the debug text's first lines and the touch TINT button, big
## enough for a finger.
func _make_distance_bar(parent: Control) -> void:
	_distance_bar = VBoxContainer.new()
	_distance_bar.name = "DistanceBar"
	_distance_bar.anchor_left = 1.0
	_distance_bar.anchor_right = 1.0
	_distance_bar.offset_left = -GameUI.RIGHT_COLUMN
	_distance_bar.offset_right = -12.0
	_distance_bar.offset_top = 250.0
	_distance_bar.grow_horizontal = Control.GROW_DIRECTION_BEGIN
	_distance_bar.add_theme_constant_override("separation", 6)
	for spec: Array in [["draw -", 0.8, 1.0], ["draw +", 1.25, 1.0], ["rings -", 1.0, 0.8], ["rings +", 1.0, 1.25]]:
		var button := Button.new()
		button.text = spec[0]
		button.custom_minimum_size = Vector2(100, 44)
		button.focus_mode = Control.FOCUS_NONE
		var draw_factor: float = spec[1]
		var ring_factor: float = spec[2]
		button.pressed.connect(func() -> void: game.change_distance(draw_factor, ring_factor))
		_distance_bar.add_child(button)
	var states := Button.new()
	states.text = "states"
	states.custom_minimum_size = Vector2(100, 44)
	states.focus_mode = Control.FOCUS_NONE
	states.pressed.connect(toggle_states)
	_distance_bar.add_child(states)
	# The viewpoint on the two sites (a real world only: _show_distances).
	for site: String in ViewLinks.SITES:
		var link := Button.new()
		link.name = "Link_" + site
		link.text = ViewLinks.NAMES[site]
		link.custom_minimum_size = Vector2(100, 44)
		link.focus_mode = Control.FOCUS_NONE
		link.visible = false
		link.pressed.connect(open_view.bind(site))
		_distance_bar.add_child(link)
		link_buttons[site] = link
	_distance_label = Label.new()
	_distance_label.horizontal_alignment = HORIZONTAL_ALIGNMENT_RIGHT
	_distance_label.add_theme_color_override("font_shadow_color", Color.BLACK)
	_distance_bar.add_child(_distance_label)
	parent.add_child(_distance_bar)


## The distances' label as the loader has them now.
func _show_distances() -> void:
	var loader: WorldLoader = game.loader if game != null else null
	if loader == null or _distance_label == null:
		return
	var text := "draw %.1f km\nrings x%.2f" % [loader.draw_m / 1000.0, loader.ring_scale]
	if _distance_label.text != text:
		_distance_label.text = text
	# Only where the coordinates are real (ViewLinks.world_problem), the one
	# the view offers now (GameUI.view_now's `offered`; with none, the one
	# shown last).
	var real := ViewLinks.world_problem(str(game.get("_world"))) == ""
	var offered := str(ui.view_now.get("offered", _offered_last))
	_offered_last = offered
	for site: String in link_buttons:
		link_buttons[site].visible = real and site == offered


## The tile-state view (K, the states button): the loader's map, under the
## overlay's `states` group.
func toggle_states() -> void:
	if game.loader != null:
		game.loader.set_state_view(not game.loader.state_view, _groups.states)


# --- Keys --------------------------------------------------------------------------

func _unhandled_input(event: InputEvent) -> void:
	var key := event as InputEventKey
	if key == null or not key.pressed or game == null:
		return
	if not key.echo and key.physical_keycode == KEY_F3:
		set_on(not is_on())
		get_viewport().set_input_as_handled()
		return
	# Its keys with the overlay off: said, not silent.
	if not is_on() and not key.echo and key.physical_keycode in [KEY_L, KEY_P, KEY_K, KEY_F2, KEY_BRACKETLEFT, KEY_BRACKETRIGHT, KEY_MINUS, KEY_EQUAL]:
		ui.notice("key", "Press F3 for the developer overlay: %s is its key" % OS.get_keycode_string(key.physical_keycode))
		return
	# A shot under way takes no input; neither does the view from above.
	if not is_on() or not game.takes_keys():
		return
	var handled := true
	if key.echo and not key.physical_keycode in [KEY_BRACKETLEFT, KEY_BRACKETRIGHT, KEY_MINUS, KEY_EQUAL]:
		return
	match key.physical_keycode:
		KEY_L:
			game.toggle_tint()
		KEY_P:
			game.toggle_pink()
		KEY_K:
			toggle_states()
		KEY_F2:
			_toggle_presets()
		KEY_BRACKETLEFT:
			game.change_distance(0.8, 1.0)
		KEY_BRACKETRIGHT:
			game.change_distance(1.25, 1.0)
		KEY_MINUS:
			game.change_distance(1.0, 0.8)
		KEY_EQUAL:
			game.change_distance(1.0, 1.25)
		_:
			handled = false
			if not _presets_lines.is_empty() and key.physical_keycode >= KEY_1 and key.physical_keycode <= KEY_9:
				var list: Array = (game.loader as EarthLoader).source.presets()
				var k: int = key.physical_keycode - KEY_1
				if k < list.size():
					handled = true
					# As any host goes to a start: through the dispatcher
					# (its refusals as a notice).
					_presets_lines = PackedStringArray()
					_go_to(str(list[k].name))
	if handled:
		get_viewport().set_input_as_handled()


var _sent := 0


## A start of the Earth world, by name, through the dispatcher
## (HostCommands.send, go_to), as a host's; a refusal shown as a notice.
func _go_to(start: String) -> void:
	_sent += 1
	var id := "developer-%d" % _sent
	var done := func(msg: Dictionary) -> void:
		if msg.get("type") == "reply" and msg.get("id") == id and not msg.ok:
			ui.notice("key", "go_to refused: %s" % msg.refused)
	game.host.message.connect(done)
	game.host.send({"id": id, "cmd": "go_to", "start": start})
	# One reply: done listens until the reply came (long commands answer later).
	while true:
		var m: Dictionary = await game.host.message
		if m.get("type") == "reply" and m.get("id") == id:
			break
	game.host.message.disconnect(done)


## The view's viewpoint opened on `site` (ViewLinks: Street View, Google
## Earth): its addresses from the dispatcher (view_links, as a host reads
## them; it replies at once), opened by GameUI.open_link; a refusal shown as
## a notice.
func open_view(site: String) -> void:
	_sent += 1
	var id := "developer-%d" % _sent
	var reply := {}
	var take := func(m: Dictionary) -> void:
		if m.get("type") == "reply" and m.get("id") == id:
			reply.merge(m)
	game.host.message.connect(take)
	game.host.send({"id": id, "cmd": "view_links"})
	game.host.message.disconnect(take)
	if reply.is_empty():
		ui.notice("error", "view_links gave no reply (id %s)" % id)
	elif not reply.ok:
		ui.notice("key", "view_links refused: %s" % reply.refused)
	else:
		ui.open_link(site, str(reply.state[site]))


# --- Every frame -------------------------------------------------------------------

func _process(delta: float) -> void:
	if game == null or ui == null:
		return
	if not _states_asked and game.loader != null:
		# `?states` (natively `--states`): the tile-state map from the start.
		_states_asked = true
		if RunOptions.flag("states"):
			toggle_states()
	if game.player == null:
		# A full reset under way: nothing of the place before carries over.
		close_presets()
	_show_distances()
	var reading: Dictionary = game.reading
	if game.player == null or reading.is_empty():
		if hud_source != game.build_line() and _presets_lines.is_empty():
			set_hud_text(game.build_line())
		return
	var p: Vector3 = reading.p
	var speed: float = reading.speed
	var loader: WorldLoader = game.loader
	if not ui.shown["%s.text" % EXTENSION]:
		return
	if Engine.get_process_frames() % 15 == 0 or _hud_lines.is_empty():
		_hud_lines = _stats_lines(delta)
	var tail := PackedStringArray([TINT_LEGEND]) if loader.tint else PackedStringArray()
	if game.pink:
		tail.append(PINK_LEGEND)
	if not loader.failures.is_empty():
		tail.append("FAILED TO LOAD %d files, first: %s" % [loader.failures.size(), loader.failures[0]])
	var note: String = ui.notice_text()
	if note != "":
		tail.append(note)
	if hud_compact:
		set_hud_text(compose_hud(PackedStringArray([game.build_line(), _position_line(p)]), tail + PackedStringArray(["(tap for details)"])))
	else:
		# The frame's lines, the car line and the position line every frame,
		# from the one reading (the stats above every 15 frames).
		set_hud_text(compose_hud(PackedStringArray([game.build_line()]) + _hud_lines + _car_lines(speed) + _frame_lines(p) + PackedStringArray([_position_line(p)]), tail))


## Where the player (or the car being driven) is, at scene position `p` (the
## frame's one reading): x east, y up, z south (all metres, world frame),
## what is below (the height above the ground, or why there is none:
## below_text), quarter and its level, distance to the outer edge of the data.
func _position_line(p: Vector3) -> String:
	var loader: WorldLoader = game.loader
	var place := loader.to_place(p)
	return "%s  %s  %s m up, of the %s   %s   %s   %s" % [
		"car" if game.driving != null else "you", game.compass_text(place.x, -place.z), WhereIndicator.fixed(place.y, 1), "Earth frame's origin" if loader is EarthLoader else "place's origin",
		below_text(p), _over_text(p), game.edge_text(loader.edge_distance(p.x, p.z), game.edge_name())]


## What is below scene position `p`: its height above the ground built
## there, else why there is none, as WorldLoader.nothing_below finds it.
func below_text(p: Vector3) -> String:
	var loader: WorldLoader = game.loader
	var ground := loader.ground_height(p, p.y + 1.0)
	if not is_nan(ground):
		return "%s m above ground" % WhereIndicator.fixed(p.y - ground, 2)
	match loader.nothing_below(p.x, p.z, p.y + 1.0):
		"water":
			return "level 0 built here: water below, nothing to stand on"
		"nothing":
			return "level 0 built here: no ground and no water below, nothing to stand on"
		"not built":
			return "no level-0 ground built below"
		"outside":
			return "outside the data's cells: nothing below"
	return "UNKNOWN what is below: WorldLoader.nothing_below said %s" % loader.nothing_below(p.x, p.z, p.y + 1.0)


## What the player is over: the level-0 quarter (and its cell) or the cell
## and its kind, and, apart, the level drawn there.
func _over_text(p: Vector3) -> String:
	var loader: WorldLoader = game.loader
	var quarter := loader.quarter_at(p.x, p.z)
	var level := loader.level_at(p.x, p.z)
	var over := "over quarter %s of cell %s" % [quarter.get_slice("-", 1), quarter.get_slice("-", 0)] if quarter != "" else "over a %s cell" % loader.kind_at(p.x, p.z)
	if loader.kind_at(p.x, p.z) == "none":
		over = "over a cell with no tiles (unknown)"
	return "%s, %s" % [over, "drawn there at level %d" % level if level >= 0 else "nothing drawn there"]


## The scene frame's lines of the debug text, in a place and on the Earth
## alike: where its origin is (a place: east/north metres of the place's
## origin; the Earth: the frame's origin as latitude and longitude, how far
## `p` is from it, and the east-west scale's error there), then the
## re-bases done, by cause (rebase_causes, not capped; a re-base is one
## switch the tick it is due: none is ever under way), on a line of their
## own. None without re-basing. `p` is the frame's one reading, the position
## line's: the scene frame's origin is the scene's 0, so `p`'s own x and z
## are its offset from it.
func _frame_lines(p: Vector3) -> PackedStringArray:
	var loader: WorldLoader = game.loader
	var causes := PackedStringArray()
	var done := 0
	for cause: String in ["distance", "scale"]:
		var n := int(loader.rebase_causes.get(cause, 0))
		done += n
		if cause == "distance" or loader is EarthLoader:
			causes.append("%s %d" % [cause, n])
	var rebases := "re-bases done %d (%s)" % [done, ", ".join(causes)]
	var earth := loader as EarthLoader
	if earth != null:
		if earth.frame == null:
			return PackedStringArray()
		return PackedStringArray(["Earth frame's origin at %s, %s km from you; east-west scale off by %s %% here   F2: starts" % [WhereIndicator.lat_lon_text(earth.frame.lat, earth.frame.lon),
			WhereIndicator.fixed(Vector2(p.x, p.z).length() / 1000.0, 2), WhereIndicator.fixed(100.0 * earth.scale_error_at(p), 3)], rebases])
	if loader.rebase_m <= 0.0:
		return PackedStringArray()
	return PackedStringArray(["scene origin at %s of the place's origin (it moves when you are %.0f m from it)" % [game.compass_text(loader.origin_x, -loader.origin_z), loader.rebase_m], rebases])


## The legend of unknown ground (the unknown ground colour, WorldLoader.unknown_ground),
## with what is counted: the share of unknown ground in the level-0 tiles
## shown (their triangles' plan area, measured as they are built); the far
## levels (1 to 4) can show it too and are not counted (that would mean
## measuring every far tile's triangles as it is built); on the Earth also
## the cells no source covers, drawn as flat surfaces of that colour
## (EarthLoader.unknown_quads: their area).
func _magenta_line(s: Dictionary) -> String:
	var loader: WorldLoader = game.loader
	var level0 := "%.0f %% of the level-0 ground shown" % [100.0 * s.unknown_ground_m2 / s.level0_ground_m2] if s.level0_ground_m2 > 0.0 else "no level-0 ground shown, so no share"
	var colour := "magenta" if loader.unknown_ground == WorldLoader.UNKNOWN_GROUND else "#" + loader.unknown_ground.to_html(false)
	var line := "%s = unknown: ground the map says nothing about, %s (levels 1 to 4 can show it too, not counted)" % [colour, level0]
	var earth := loader as EarthLoader
	if earth != null and earth.frame != null:
		var area := 0.0
		for key: String in earth.unknown_quads:
			var r: Array = earth.unknown_rect(key)
			area += (float(r[2]) - float(r[0])) * (float(r[3]) - float(r[1]))
		line += "; cells with no tiles: %s" % ("%d surfaces, %.1f km²" % [earth.unknown_quads.size(), area / 1.0e6] if not earth.unknown_quads.is_empty() else "none within the view")
	return line


func _stats_lines(delta: float) -> PackedStringArray:
	var lines := PackedStringArray()
	lines.append("%d fps  %.1f ms  draw calls %d  primitives %d  %s  video %.0f MB" % [
		Engine.get_frames_per_second(), delta * 1000.0, Performance.get_monitor(Performance.RENDER_TOTAL_DRAW_CALLS_IN_FRAME),
		Performance.get_monitor(Performance.RENDER_TOTAL_PRIMITIVES_IN_FRAME), _host_memory_text(),
		Performance.get_monitor(Performance.RENDER_VIDEO_MEM_USED) / 1048576.0])
	var loader: WorldLoader = game.loader
	if loader != null:
		var s := loader.summary()
		var per_level := PackedStringArray()
		for level in 6:
			per_level.append("%s %d (%d k)" % ["ctx" if level == WorldLoader.CONTEXT else "L%d" % level, s.shown[level], s.triangles_shown[level] / 1000])
		# Tiles shown and the triangles their meshes hold (ground, skirts,
		# buildings, barriers), whether in view or not; primitives above is
		# what the frame drew after culling.
		lines.append("drawn: %s; files %d (%.1f MB), dropped %d" % [", ".join(per_level), s.files, s.bytes / 1048576.0, s.dropped])
		lines.append(_magenta_line(s))
		# Two lines: as one it ran past the right edge of a 1440 px view.
		lines.append("distances ([ ] - =): draw %.1f km, rings x%.2f (L1 %.0f m, L2 %.0f, L3 %.0f, L4 %.0f)" % [
			loader.draw_m / 1000.0, loader.ring_scale, loader.ring_of(1), loader.ring_of(2), loader.ring_of(3), loader.ring_of(4)])
		lines.append("tiles by state (K): %s" % str(s.states))
		if not loader.failures.is_empty():
			lines.append("FAILED TO LOAD %d files, first: %s" % [loader.failures.size(), loader.failures[0]])
		if not loader.quarter_times.is_empty():
			var q: Dictionary = loader.quarter_times[-1]
			lines.append("last level 0: %s  %d tris  parse %.1f  mesh %.1f  shape %.1f  records %.1f  = %.1f ms" % [q.name, q.triangles, q.parse_ms, q.mesh_ms, q.shape_ms, q.records_ms, q.total_ms])
	return lines


## The car's line (driving: its speed, `speed` from the frame's one reading,
## as the indicator says it; backwards said in words, not by a sign), or the
## prompt to drive the nearest car; every frame.
func _car_lines(speed: float) -> PackedStringArray:
	var driving: Car = game.driving
	if driving != null:
		return PackedStringArray(["%s  %s m/s%s  wheels on ground %d   F: get out" % [game.car_words(driving), WhereIndicator.fixed(speed, 1), " reversing" if driving.forward_speed() < 0.0 and WhereIndicator.fixed(speed, 1) != "0.0" else "", driving.grounded_wheels()]])
	if game.player != null and game._nearest_car() != null:
		return PackedStringArray(["F: drive " + game.car_words(game._nearest_car())])
	return PackedStringArray()


## The host memory for the debug text: Godot's static memory where it counts
## it (debug builds: an exported release, like the web build, counts none and
## reads 0), else on the web the WebAssembly memory (the page's
## window.__wh_wasm_bytes; it only ever grows), else n/a.
func _host_memory_text() -> String:
	if OS.is_debug_build():
		return "static %.0f MB" % (Performance.get_monitor(Performance.MEMORY_STATIC) / 1048576.0)
	if OS.has_feature("web"):
		var wasm := float(str(JavaScriptBridge.eval("window.__wh_wasm_bytes ? window.__wh_wasm_bytes() : -1")))
		if wasm > 0.0:
			return "wasm %.0f MB" % (wasm / 1048576.0)
	return "static n/a (release build)"
