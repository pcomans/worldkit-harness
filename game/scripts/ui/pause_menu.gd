extends ColorRect
## Session controls. The game and its input handlers inherit the tree pause.
## Only this branch continues to receive input while the menu owns the pause.

const ACCENT := Color("9bdcff")
var game: Node
var developer: DeveloperOverlay
var saved_mouse: Input.MouseMode
var page := ""
var rows := VBoxContainer.new()
var scroll := ScrollContainer.new()
var panel := PanelContainer.new()


func _init(main: Node, overlay: DeveloperOverlay) -> void:
	name = "PauseMenu"
	game = main
	developer = overlay
	process_mode = Node.PROCESS_MODE_ALWAYS
	color = Color(0.01, 0.025, 0.04, 0.55)
	hide()
	set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	add_child(panel)
	panel.set_anchors_preset(Control.PRESET_CENTER)
	var box := _box(Color("12191f"))
	box.set_content_margin_all(22)
	panel.add_theme_stylebox_override("panel", box)
	panel.add_child(scroll)
	scroll.horizontal_scroll_mode = ScrollContainer.SCROLL_MODE_DISABLED
	scroll.follow_focus = true
	rows.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	rows.add_theme_constant_override("separation", 7)
	scroll.add_child(rows)
	resized.connect(_layout)
	rows.minimum_size_changed.connect(_layout)


func _layout() -> void:
	var extent := Vector2(minf(410, size.x - 24), minf(rows.get_combined_minimum_size().y + 44, size.y - 24))
	panel.size = extent
	panel.position = (size - panel.size) * 0.5


func _input(event: InputEvent) -> void:
	var escape: bool = event is InputEventKey and (event.keycode == KEY_ESCAPE or event.physical_keycode == KEY_ESCAPE)
	var start: bool = event is InputEventJoypadButton and event.button_index == JOY_BUTTON_START
	if not event.is_pressed() or event.is_echo():
		return
	if not (escape or start or (visible and event.is_action_pressed("ui_cancel"))):
		return
	if visible:
		if page == "Paused":
			_resume()
		else:
			_show_page("Paused", page)
	else:
		if get_tree().paused or game.player == null or not game.takes_keys() or game.ui.stopped_reason != "":
			return
		saved_mouse = Input.mouse_mode
		Input.mouse_mode = Input.MOUSE_MODE_VISIBLE
		get_tree().paused = true
		show()
		_show_page("Paused")
	get_viewport().set_input_as_handled()


func _resume() -> void:
	hide()
	get_tree().paused = false
	Input.mouse_mode = saved_mouse


func _exit_tree() -> void:
	if visible:
		_resume()


func _show_page(title: String, focus := "") -> void:
	page = title
	for child in rows.get_children():
		rows.remove_child(child)
		child.queue_free()
	var preview: bool = game.loader.files.has_meta("preview")
	_label("WORLDKIT   /   EARLY PREVIEW" if preview else "W O R L D K I T", 13, ACCENT)
	_label(title, 30)
	match title:
		"Paused":
			_button("Resume", _resume)
			if developer.is_on() and saved_mouse == Input.MOUSE_MODE_CAPTURED:
				_button("Resume with cursor", func():
					saved_mouse = Input.MOUSE_MODE_VISIBLE
					_resume())
			for item: String in ["Controls", "Debug", "Credits"]:
				_button(item, _show_page.bind(item))
			_button("Quit", get_tree().quit)
		"Controls":
			_label("Click to look around with the mouse\nW A S D   Move     ·     Shift   Glide\nSpace   Jetpack     ·     C   Descend\nQ / E   Decrease / increase thrust\n\nF   Enter or leave a car\nW / S   Drive     ·     A / D   Steer\nSpace   Handbrake\n\nEsc   Pause or go back")
		"Credits":
			_label("Map data © OpenStreetMap contributors\nOpen Database License 1.0")
			_button("OpenStreetMap copyright ↗", func(): OS.shell_open("https://www.openstreetmap.org/copyright"))
			_label("USGS 3D Elevation Program\nDataSF · Bureau of Urban Forestry\n\nWorldKit artwork · CC BY 4.0\nMicrosoft Rocketbox · MIT\nGodot Engine · MIT")
			_button("Godot licenses ↗", func(): OS.shell_open("https://godotengine.org/license/"))
		"Debug":
			_debug()
	if title != "Paused":
		_button("Back", _show_page.bind("Paused", title))
	_layout()
	scroll.scroll_vertical = 0
	for child in rows.get_children():
		if child is Button and (focus == "" or child.name == focus):
			child.grab_focus()
			break


func _debug() -> void:
	var overlay := _toggle("Developer overlay    F3", developer.is_on(), developer.set_on)
	_toggle("Camera command", game.ui.indicator.visible, game.ui.indicator.set_visible).name = "CameraCommand"
	_toggle("False colors", game.false_colors, game.set_false_colors)
	_toggle("Detail level tint    L", game.loader.tint, func(_on): game.toggle_tint())
	_toggle("Highlight holes    P", game.pink, func(_on): game.toggle_pink())
	_toggle("Hole checkerboard", game.hole_checker, game.set_hole_checker)
	var states := _toggle("Tile states    K", game.loader.state_view and developer.is_on(), func(on):
		if game.loader.state_view != on:
			developer.toggle_states()
		if on:
			overlay.button_pressed = true)
	overlay.toggled.connect(func(on): states.set_pressed_no_signal(on and game.loader.state_view))
	_button("Preset starts    F2", func():
		developer.set_on(true)
		developer.open_presets(game.loader.source.presets())
		_resume())
	_distance_row(true)
	_distance_row(false)


func _distance_row(draw: bool) -> void:
	var row := HBoxContainer.new()
	rows.add_child(row)
	var value := Label.new()
	value.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	value.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	var update := func(factor: float):
		if factor != 1.0:
			game.change_distance(factor if draw else 1.0, 1.0 if draw else factor)
		value.text = ("Draw distance   %.1f km" % (game.loader.draw_m / 1000.0)
				if draw else "Detail range   ×%.2f" % game.loader.ring_scale)
	update.call(1.0)
	for factor in [0.8, 1.25]:
		var button := _button("−" if factor < 1 else "+", update.bind(factor))
		button.custom_minimum_size.x = 50
		button.reparent(row)
		if factor < 1:
			row.add_child(value)


func _box(tone: Color) -> StyleBoxFlat:
	var style := StyleBoxFlat.new()
	style.bg_color = tone
	style.set_corner_radius_all(7)
	style.set_content_margin_all(8)
	return style


func _label(value: String, pixels := 17, tone := Color.WHITE) -> void:
	var label := Label.new()
	label.text = value
	label.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	label.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
	label.add_theme_font_size_override("font_size", pixels)
	label.add_theme_color_override("font_color", tone)
	rows.add_child(label)


func _button(title: String, action: Callable, toggle := false) -> Button:
	var button := CheckBox.new() if toggle else Button.new()
	button.name = title.get_slice("    ", 0).replace(" ", "")
	button.text = title
	button.custom_minimum_size.y = 42
	button.add_theme_font_size_override("font_size", 17)
	button.add_theme_stylebox_override("normal", _box(Color("22303a")))
	button.add_theme_stylebox_override("hover", _box(Color("344e60")))
	button.add_theme_stylebox_override("pressed", _box(Color("285570")))
	var outline := _box(Color.TRANSPARENT)
	outline.set_border_width_all(2)
	outline.border_color = ACCENT
	button.add_theme_stylebox_override("focus", outline)
	rows.add_child(button)
	if toggle:
		button.toggled.connect(action)
	else:
		button.pressed.connect(action)
	return button


func _toggle(title: String, active: bool, action: Callable) -> Button:
	var button := _button(title, action, true)
	button.set_pressed_no_signal(active)
	return button
