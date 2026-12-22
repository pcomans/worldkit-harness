class_name WhereIndicator
extends Label
## The where indicator: the one readout on screen, at the view's bottom left
## (on a touch screen along the bottom edge between the stick and the buttons
## on the right: TouchControls.indicator_area), in every mode: in no UI group (GameUI adds it
## itself), so neither the developer overlay nor a host's `ui` command hides
## it. It takes no clicks (nothing is copied: the owner, 2026-12-11, "rip out
## the clipboard thing").
##
## Always shown, whatever the player does: a screenshot taken with the keys
## has it (Cmd and Shift are held before the 3 of Cmd+Shift+3, and any input
## hid it once: measured 2026-12-12, Board msg_cc444603 _36). Its text is made
## every frame (it changes when the camera, a setting or the window does).
##
## Its text is the view line (ViewLinks.shot_line, made by main.gd
## view_line every frame): exactly what the shot tool needs to draw this
## frame again, nothing else. Where no camera is known it says why (never
## empty).
##
## Monospace (a digit, a dot and a dash each as wide: no `--` that reads as
## one dash), its type a fixed size on the screen whatever the window (the
## stretch scales the base window down: its font is made as many units as
## give SCREEN_FONT_PX pixels), down to MIN_SCALE. Never cut: wrapped to its
## width (rows_at_spaces), so that read(its text) is the view line.

## Pixels on the screen of the font: its digits about 12 px (digit_height).
const SCREEN_FONT_PX := 17.0
## Below this stretch scale (a window under 576 px wide: a headless 64x64 one)
## its type stops growing in the base window's units, else it covers the
## whole window: under it the digits shrink with the window.
const MIN_SCALE := 0.4
const MARGIN := 8.0
const BACKING := Color(0.02, 0.06, 0.09, 0.72)
## The monospace fonts asked of the system, in order (SystemFont); the
## generic "monospace" last.
const MONO_FONTS := ["Menlo", "SF Mono", "Consolas", "DejaVu Sans Mono", "Liberation Mono", "monospace"]

var ui: GameUI
## The view line its text was last made from (read(text) gives it back).
var shown := ""
var _laid_out := ""


func _init(owner_ui: GameUI) -> void:
	ui = owner_ui
	name = "WhereIndicator"
	var mono := SystemFont.new()
	mono.font_names = PackedStringArray(MONO_FONTS)
	add_theme_font_override("font", mono)
	add_theme_color_override("font_color", Color.WHITE)
	var box := StyleBoxFlat.new()
	box.bg_color = BACKING
	box.set_corner_radius_all(4)
	box.content_margin_left = 6
	box.content_margin_right = 6
	box.content_margin_top = 3
	box.content_margin_bottom = 3
	add_theme_stylebox_override("normal", box)
	mouse_filter = Control.MOUSE_FILTER_IGNORE
	autowrap_mode = TextServer.AUTOWRAP_OFF


func _current() -> String:
	return ui.view_line if ui.view_line != "" else "where: the game has not published a view line yet"


func _process(_delta: float) -> void:
	var touch := _touch()
	var now := _current()
	var scale := maxf(get_viewport().get_final_transform().get_scale().x, MIN_SCALE)
	var font_size := ceili(SCREEN_FONT_PX / scale)
	var view := ui.view_rect()
	var touching := touch != null and touch.is_visible_in_tree()
	# As wide as the base UI's text (GameUI.text_width: at most 1100 units) and
	# left of the developer overlay's column at the right edge (GameUI.RIGHT_COLUMN);
	# on a touch screen between the stick and the buttons (TouchControls.indicator_area).
	var left := view.position.x + MARGIN
	var bottom := view.end.y - MARGIN
	var width := minf(ui.text_width(12.0), view.size.x - 2.0 * MARGIN - GameUI.RIGHT_COLUMN - 12.0)
	if touching:
		var area := touch.indicator_area()
		left = area.position.x
		bottom = area.position.y
		width = minf(width, area.size.x)
	var key := "%s|%d|%f" % [now, font_size, width]
	if key != _laid_out:
		_laid_out = key
		add_theme_font_size_override("font_size", font_size)
		shown = now
		text = rows_at_spaces(now, width)
		custom_minimum_size = Vector2.ZERO
		reset_size()
	position = Vector2(left, bottom - size.y).round()


## The touch controls while there are any (the base `touch` group's).
func _touch() -> TouchControls:
	for c: Node in ui.group("touch").get_children():
		if c is TouchControls:
			return c
	return null


## `line` in rows no wider than `width` (this label's font and size): a new
## line in place of each space where the next word would not fit; a word
## wider than `width` (a long path) is cut into pieces, each but the last
## ending in a backslash, as a shell continues a line, its first piece filling
## the row it starts on (it is cut wherever it starts), so every row but the
## last is full however long the line. A word that fits a row is never cut.
## read() undoes both.
func rows_at_spaces(line: String, width: float) -> String:
	var font := get_theme_font("font")
	var font_size := get_theme_font_size("font_size")
	var w_of := func(s: String) -> float: return font.get_string_size(s, HORIZONTAL_ALIGNMENT_LEFT, -1, font_size).x
	var rows := PackedStringArray()
	var row := ""
	for word in line.split(" "):
		var joined := word if row == "" else row + " " + word
		var cut_anyway: bool = w_of.call(word) > width and w_of.call(row + " " + word.left(1) + "\\") <= width
		if row == "" or w_of.call(joined) <= width or cut_anyway:
			row = joined
		else:
			rows.append(row)
			row = word
		while w_of.call(row) > width and row.length() > 1:
			var n := row.length() - 1
			while n > 1 and w_of.call(row.substr(0, n) + "\\") > width:
				n -= 1
			rows.append(row.substr(0, n) + "\\")
			row = row.substr(n)
	rows.append(row)
	return "\n".join(rows)


## The view line a text drawn by rows_at_spaces gives back: a backslash
## ending a row joins it to the next as one word, any other new line is a
## space. How the lead reads it off a screenshot.
static func read(drawn: String) -> String:
	return drawn.replace("\\\n", "").replace("\n", " ")


## The height of a digit in `font` at `size` (its units): the top of the
## glyph "0" above the baseline, less the one pixel of padding round each
## glyph the font's cache adds (Menlo at 18: 13, its digits being 0.73 of its size).
static func digit_height(font: Font, size: int) -> float:
	var server := TextServerManager.get_primary_interface()
	var rid: RID = font.get_rids()[0]
	var glyph := server.font_get_glyph_index(rid, size, "0".unicode_at(0), 0)
	return -server.font_get_glyph_offset(rid, Vector2i(size, 0), glyph).y - 1.0


## T2 address for a geographic point.
static func cell_id(la: float, lo: float) -> String:
	var c := EarthFrame.cell_at(WorldLoader.clip_lat(la), WorldLoader.wrap_lon(lo))
	return EarthFrame.cell_id(c.x, mini(c.y, EarthFrame.ROWS - 1))


## `v` to `decimals` decimals, never a negative zero ("-0.00" is "0.00": a
## value that rounds to zero has no side).
static func fixed(v: float, decimals: int) -> String:
	var text := ("%." + str(decimals) + "f") % v
	var digits := text.trim_prefix("-").replace("0", "").replace(".", "")
	return text.trim_prefix("-") if digits == "" else text


## "12.50000° N  20.50000° W" (five decimals), the latitude clipped and the
## longitude wrapped first (a put-back's note: main.gd put_back_where).
static func lat_lon_text(la: float, lo: float) -> String:
	la = WorldLoader.clip_lat(la)
	lo = WorldLoader.wrap_lon(lo)
	return "%.5f° %s  %.5f° %s" % [absf(la), "N" if la >= 0.0 else "S", absf(lo), "E" if lo >= 0.0 else "W"]
