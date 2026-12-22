class_name GameUI
extends CanvasLayer
## The one owner of everything drawn in 2D over the world (docs/HOST.md, UI
## groups). The game (main.gd: the world, the player, the cameras) draws no 2D
## itself: it publishes state here (where the player is, notices, loading,
## a stop, a world loaded, an error), and the groups drawn here and the
## host's events (HostCommands) both read it.
##
## The base UI is what a player needs: the touch controls (`touch`), the
## loading panel (`loading`) and the player notices (`notices`: put back, why
## a key does nothing, a move waiting for its ground). A stop (the game
## cannot go on) is always drawn, in a panel of its own that no group hides.
## Everything else is an extension (an object with `ui_groups()`, added with
## add_extension): today the developer overlay (DeveloperOverlay). Each
## group is a full-view Control that its owner puts its nodes under; showing
## or hiding a group shows or hides that Control, nothing else. What a node
## shows inside its group (the indicator only once the player is down, the
## touch controls only after loading) stays its owner's.
##
## The base groups are shown unless a host hides them (`ui` command); an
## extension says which of its groups are shown at its start (the developer
## overlay: none, unless asked for).

## The base groups.
const BASE := ["touch", "loading", "notices"]
## How long a notice stays (s), unless cleared sooner.
const NOTICE_S := 6.0
## The loading panel's and the stop panel's look.
const PANEL_BG := Color(0.0, 0.0, 0.0, 0.55)
## Events to the host at most this often while loading (s).
const LOADING_EVERY_S := 0.25
## Text drawn by the base UI: at least this far from the view's sides, and
## at most this wide (px) however wide the view.
## The developer overlay's column of buttons at the right edge, from the edge
## (its buttons and margin): the where indicator stays left of it.
const RIGHT_COLUMN := 112.0
const TEXT_MARGIN := 24.0
const TEXT_MAX_W := 1100.0

## Information for the host, whether or not a group shows it: {type, ...}
## (docs/HOST.md, State events).
signal info(event: Dictionary)
## A group was shown or hidden.
signal groups_changed(groups: Dictionary)

## group name -> its Control.
var _groups := {}
## group name -> shown.
var shown := {}
## Extension name -> the extension (a Node, a child of this layer).
var extensions := {}

## The loading panel (group `loading`) and its text.
var loading_panel: PanelContainer
var loading_label: Label
## The stop panel: never in a group.
var stop_panel: PanelContainer
var stop_label: Label
## Why the game stopped, "" while it has not.
var stopped_reason := ""

## The notice now: {kind, text, until_ms} or {}.
var notice_now := {}
## The groups that draw the notice and the hint in their own text while
## they are shown (extensions', added by them: DeveloperOverlay draws the
## notice among its lines); while none of them is shown the base notice
## line draws them.
var notice_drawn_in: Array[String] = []
var _notice_label: Label
var _notice_backing: ColorRect
## view_rect() changed (the window's size).
signal view_changed

## Where the player is, as the game last published it (publish_player):
## {lat, lon, height, mode, vehicle, speed, heading}; {} before the player
## is down.
var player_state := {}
## Loading: whether the game waits for ground now, the text and counts.
var loading_now := {}
var _loading_sent_ms := -100000
var _loading_sent := {}


func _init() -> void:
	name = "UI"
	for g in BASE:
		_add_group(g)
	loading_panel = _panel()
	loading_panel.name = "LoadingPanel"
	loading_label = loading_panel.get_child(0)
	loading_label.text = "Loading"
	_groups.loading.add_child(loading_panel)
	# The notice line drawn by the base UI (when no shown group draws it):
	# top left, as the developer text draws its lines.
	_notice_backing = ColorRect.new()
	_notice_backing.name = "NoticeBacking"
	_notice_backing.color = Color(0.0, 0.0, 0.0, 0.6)
	_notice_backing.mouse_filter = Control.MOUSE_FILTER_IGNORE
	_notice_backing.visible = false
	_groups.notices.add_child(_notice_backing)
	_notice_label = Label.new()
	_notice_label.name = "Notice"
	_notice_label.position = top_left()
	_notice_label.add_theme_color_override("font_color", Color.WHITE)
	_notice_label.add_theme_color_override("font_shadow_color", Color.BLACK)
	_notice_label.visible = false
	_groups.notices.add_child(_notice_label)
	# The where indicator, the one readout: in no group, so no `ui` command and
	# no overlay switch hides it.
	indicator = WhereIndicator.new(self)
	indicator.hide()
	add_child(indicator)
	# The stop panel: last, so drawn over every group.
	var stop := Control.new()
	stop.name = "Stop"
	_full(stop)
	add_child(stop)
	stop_panel = _panel()
	stop_panel.name = "StopPanel"
	stop_label = stop_panel.get_child(0)
	stop_panel.visible = false
	stop.add_child(stop_panel)


func _add_group(group: String) -> Control:
	var c := Control.new()
	c.name = group.replace(".", "_")
	_full(c)
	add_child(c)
	_groups[group] = c
	shown[group] = true
	return c


static func _full(c: Control) -> void:
	c.mouse_filter = Control.MOUSE_FILTER_IGNORE
	c.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)


func _panel() -> PanelContainer:
	var panel := PanelContainer.new()
	panel.set_anchors_and_offsets_preset(Control.PRESET_CENTER)
	panel.grow_horizontal = Control.GROW_DIRECTION_BOTH
	panel.grow_vertical = Control.GROW_DIRECTION_BOTH
	var style := StyleBoxFlat.new()
	style.bg_color = PANEL_BG
	style.set_corner_radius_all(6)
	style.set_content_margin_all(16)
	panel.add_theme_stylebox_override("panel", style)
	var label := Label.new()
	label.add_theme_font_size_override("font_size", 26)
	label.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	label.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
	panel.add_child(label)
	return panel


## The part of the window the 3D world is drawn in (its 2D units): the
## whole of it.
func view_rect() -> Rect2:
	var window := get_viewport().get_visible_rect().size if is_inside_tree() else Vector2(1440.0, 900.0)
	return Rect2(Vector2.ZERO, window)


## The widest a line of text may be in the view now (its 2D units): its
## width less a margin each side (and less a panel's own margins), at most
## TEXT_MAX_W.
func text_width(panel_margins := 0.0) -> float:
	return clampf(view_rect().size.x - 2.0 * TEXT_MARGIN - panel_margins, 120.0, TEXT_MAX_W)


## `label` given `text`, as wide as its longest line or `max_w` if that is
## less (then it wraps: at words, and inside a word too long for a line,
## AUTOWRAP_WORD_SMART), as tall as its lines.
static func fit_label(label: Label, text: String, max_w: float) -> void:
	label.text = text
	label.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
	var font := label.get_theme_font("font")
	var size := label.get_theme_font_size("font_size")
	var natural := 0.0
	for line in text.split("\n"):
		natural = maxf(natural, font.get_string_size(line, HORIZONTAL_ALIGNMENT_LEFT, -1, size).x)
	var w := minf(ceilf(natural) + 2.0, max_w)
	label.custom_minimum_size = Vector2(w, 0.0)
	# Wrapped at that width (Label shapes at its maximum width when it has
	# one; at its size it would shape at whatever width it has before it is
	# laid out, one letter a line at first, measured 10,325 px tall).
	label.custom_maximum_size = Vector2(w, -1.0)
	label.reset_size()


## A panel in the middle of the view (view_rect), its size its content's.
func centre_panel(panel: PanelContainer) -> void:
	panel.reset_size()
	panel.set_anchors_preset(Control.PRESET_TOP_LEFT)
	panel.position = (view_rect().get_center() - panel.size * 0.5).round()


func _ready() -> void:
	get_viewport().size_changed.connect(func() -> void:
		_relayout()
		view_changed.emit())


## The panels' and the notice line's text laid out for the view's width.
func _relayout() -> void:
	fit_label(stop_label, stop_label.text, text_width(32.0))
	centre_panel(stop_panel)
	fit_label(loading_label, loading_label.text, text_width(32.0))
	centre_panel(loading_panel)
	_draw_notice()


## The Control of `group` (its owner puts its nodes under it).
func group(name_: String) -> Control:
	return _groups[name_]


## Adds an extension: `ext` names its groups (`ext.ui_groups()`, names
## without its prefix) and gets them as "<extension>.<group>" Controls,
## made before the where indicator and the stop panel (drawn over them), through
## `ext.attach(ui, {group: Control})`.
func add_extension(ext_name: String, ext: Node) -> void:
	var made := {}
	for g: String in ext.ui_groups():
		var c := _add_group("%s.%s" % [ext_name, g])
		# Under the where indicator (and so the stop panel): nothing is drawn over it.
		move_child(c, indicator.get_index())
		made[g] = c
	ext.name = ext_name
	extensions[ext_name] = ext
	add_child(ext)
	ext.attach(self, made)


## The game's extensions: the developer overlay. The game (main.gd) names
## none of them.
func add_extensions(game: Node) -> void:
	var developer := DeveloperOverlay.new(game)
	add_extension(DeveloperOverlay.EXTENSION, developer)
	var menu := preload("res://scripts/ui/pause_menu.gd").new(game, developer)
	add_child(menu)
	move_child(menu, get_node("Stop").get_index())


## The touch controls (the base `touch` group's) shown or not by the game's
## state (none until the player is down; none from above), apart from the
## group a host shows or hides; their fingers let go when hidden.
func show_touch(on: bool) -> void:
	for c: Node in group("touch").get_children():
		if c is TouchControls:
			(c as TouchControls).visible = on
			if not on:
				(c as TouchControls).release_all()


## The groups: {base: {name: shown}, extensions: {extension: {group: shown}}}.
func describe() -> Dictionary:
	var out := {"base": {}, "extensions": {}}
	for g: String in shown:
		if g in BASE:
			out.base[g] = shown[g]
		else:
			out.extensions.get_or_add(g.get_slice(".", 0), {})[g.get_slice(".", 1)] = shown[g]
	return out


## Shows the groups in `show_list` and hides those in `hide_list` (names as
## describe() gives them: a base group, or "<extension>.<group>"); "" or
## why not (nothing changed then).
func set_groups(show_list: Array, hide_list: Array) -> String:
	for g: Variant in show_list + hide_list:
		if not g is String or not shown.has(g):
			return "no UI group %s (the groups: %s)" % [g, ", ".join(PackedStringArray(shown.keys()))]
	for g: String in show_list:
		if g in hide_list:
			return "%s is both shown and hidden" % g
	for g: String in show_list:
		shown[g] = true
	for g: String in hide_list:
		shown[g] = false
	for g: String in shown:
		(_groups[g] as Control).visible = shown[g]
	_draw_notice()
	_draw_loading()
	groups_changed.emit(describe())
	return ""


# --- What the game publishes --------------------------------------------------------

## A notice for the player (`kind`: put_back, key, loading), shown for
## NOTICE_S (or until cleared, `seconds` 0); a new one takes the place of the
## one before (which is said cleared first).
func notice(kind: String, text: String, seconds := NOTICE_S) -> void:
	clear_notice()
	notice_now = {"kind": kind, "text": text, "until_ms": Time.get_ticks_msec() + int(seconds * 1000.0) if seconds > 0.0 else -1}
	info.emit({"type": "notice", "kind": kind, "text": text, "shown": true})
	_draw_notice()


## The notice now cleared (said so), if there is one.
func clear_notice() -> void:
	if notice_now.is_empty():
		return
	var was := notice_now
	notice_now = {}
	info.emit({"type": "notice", "kind": was.kind, "text": was.text, "shown": false})
	_draw_notice()


## The notice's text while one is shown and the notices group is shown, else
## "" (the extension that draws it in its own text asks this).
func notice_text() -> String:
	return str(notice_now.text) if not notice_now.is_empty() and shown.notices else ""


## A standing hint for the player (the key that drives the car near it, or
## gets out of it): drawn under the notice by the base UI (group `notices`)
## while no shown group draws it (notice_drawn_in); "" for none.
var hint := ""


func set_hint(text: String) -> void:
	if text != hint:
		hint = text
		_draw_notice()


## Whether one of `groups` is shown now.
func _any_shown(groups: Array[String]) -> bool:
	return groups.any(func(g: String) -> bool: return shown.get(g, false))


func _draw_notice() -> void:
	var elsewhere := _any_shown(notice_drawn_in)
	var lines := PackedStringArray()
	if notice_text() != "":
		lines.append(notice_text())
	if hint != "" and shown.notices:
		lines.append(hint)
	var own: bool = not lines.is_empty() and not elsewhere
	_notice_label.visible = own
	_notice_backing.visible = own
	if own:
		_notice_label.position = top_left()
		# Wrapped to the view (a long path or number breaks inside itself).
		fit_label(_notice_label, "\n".join(lines), text_width() - 12.0)
		_notice_backing.position = _notice_label.position - Vector2(4.0, 2.0)
		_notice_backing.size = _notice_label.size + Vector2(8.0, 4.0)


## The game waits for ground (`waiting`), saying `text` and the counts
## ({waiting_for, quarters_built, quarters_needed, files_arrived,
## files_queued}); the loading panel shows it, the host is told (at most
## every LOADING_EVERY_S, and once when it is done).
func set_loading(waiting: bool, text := "", counts := {}) -> void:
	var was := not loading_now.is_empty()
	loading_now = counts.merged({"text": text}) if waiting else {}
	if waiting and text != loading_label.text:
		fit_label(loading_label, text, text_width(32.0))
		centre_panel(loading_panel)
	_draw_loading()
	var now := Time.get_ticks_msec()
	if waiting and (now - _loading_sent_ms >= LOADING_EVERY_S * 1000.0) and counts != _loading_sent:
		_loading_sent_ms = now
		_loading_sent = counts
		info.emit({"type": "loading", "done": false}.merged(counts))
	elif not waiting and was:
		_loading_sent = {}
		info.emit({"type": "loading", "done": true, "waiting_for": "", "quarters_built": 0, "quarters_needed": 0, "files_arrived": 0, "files_queued": 0})


## The loading panel drawn while the game asked for it and it has not
## stopped.
func _draw_loading() -> void:
	loading_panel.visible = not loading_now.is_empty() and stopped_reason == ""


## The game stopped (it cannot go on): the reason drawn whatever is hidden,
## and the host told. Once stopped, the first reason stays.
func stop(reason: String) -> void:
	if stopped_reason != "":
		return
	stopped_reason = reason
	_draw_loading()
	fit_label(stop_label, "The game stopped.\n%s" % reason.replace(": ", ":\n"), text_width(32.0))
	centre_panel(stop_panel)
	stop_panel.visible = true
	info.emit({"type": "stopped", "reason": reason})


## Where the player is now ({lat, lon, height, mode, vehicle, speed,
## heading}): the indicator and the host read it.
func publish_player(state: Dictionary) -> void:
	player_state = state


## A world (or place) has loaded: {world_file, kind, starts}.
func world_loaded(state: Dictionary) -> void:
	info.emit({"type": "world"}.merged(state))


## A test's stand-in for the browser (open_link): `func(url) -> bool`; unset,
## the browser itself.
var open_with := Callable()

## Where the view looks from, as the game last published it (publish_view,
## a few times a second; ViewLinks.report: {view, street_view, google_earth,
## cell, readout}); {} where there is none (no real world, no player yet).
## The developer overlay's link button reads it (`offered`); nothing draws
## its `readout` (a host gets its own: view_links; the where indicator draws
## the view line).
var view_now := {}


func publish_view(state: Dictionary) -> void:
	view_now = state


## Where the first line of text at the view's top left starts (its 2D units).
func top_left() -> Vector2:
	return view_rect().position + Vector2(12.0, 8.0)


## The view line the game last published (ViewLinks.shot_line), "" before the
## first; the where indicator draws it.
var view_line := ""
## The where indicator (WhereIndicator), the one readout.
var indicator: WhereIndicator


func publish_view_line(text: String) -> void:
	view_line = text


## The visitor clicked to open `url`, the address of ViewLinks site `site`
## (the developer overlay's buttons): natively in the
## system's default browser (OS.shell_open), on the web in a new tab
## (window.open, while the click is handled). The host is told ({type: "link",
## site, url, opened}); when no tab or browser opened, a notice says so with
## the address. Whether it opened.
func open_link(site: String, url: String) -> bool:
	var opened := false
	if open_with.is_valid():
		opened = bool(open_with.call(url))
	elif OS.has_feature("web"):
		opened = bool(JavaScriptBridge.eval("(function (u) { var w = window.open(u, '_blank'); if (!w) return false; try { w.opener = null; } catch (e) {} return true; })(%s)" % JSON.stringify(url), true))
	else:
		opened = OS.shell_open(url) == OK
	info.emit({"type": "link", "site": site, "url": url, "opened": opened})
	if not opened:
		notice("link", "%s did not open (the browser refused a new tab): %s" % [ViewLinks.NAMES[site], url], 30.0)
	return opened


## Something failed without stopping the game.
func error(text: String) -> void:
	info.emit({"type": "error", "text": text})


func _process(_delta: float) -> void:
	if not notice_now.is_empty() and int(notice_now.until_ms) >= 0 and Time.get_ticks_msec() >= int(notice_now.until_ms):
		clear_notice()
