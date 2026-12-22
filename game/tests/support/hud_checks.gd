extends RefCounted
## What the game's 2D says, checked for truth and for words that read as a
## contradiction, shared by indicator_test (a place) and earth_drive_test
## (the Earth): the debug text (main.gd make_hud: the position line, the
## scene frame's line, the unknown-ground legend; no negative zero; on the Earth
## the frame line's distance and the position line from one reading, also
## flight_test's every frame) and the debug text's readability. `fail` is the test's own failure callable;
## each returns the checks made.

## Grounds the 2D may stand over: magenta (unknown), white (a roof),
## black, the sky's horizon and mid grey (a road).
const GROUNDS := [Color(1.0, 0.0, 1.0), Color.WHITE, Color.BLACK, Color(0.7, 0.8, 0.9), Color(0.5, 0.5, 0.5)]
## The game's developer overlay (DeveloperOverlay), switched on: it is off
## by default (docs/HOST.md, UI groups); every test that reads it asks for it.
static func overlay(main: Node) -> DeveloperOverlay:
	var dev: DeveloperOverlay = main.ui.extensions[DeveloperOverlay.EXTENSION]
	dev.set_on(true)
	return dev


## WCAG's contrast for normal text.
const MIN_CONTRAST := 4.5


## The debug text (`text`, all its lines) as the running game shows it.
static func debug_text(text: String, earth: bool, tag: String, fail: Callable) -> int:
	var n := 0
	var lines := text.split("\n")
	# The build as it is: here a native run from the project (headless tests).
	n += 1
	var want_build := "build: native export" if OS.has_feature("template") else "build: native, run from the project"
	if lines[0] != want_build and not lines[0].begins_with("build "):
		fail.call("%s: the first line says %s, not %s" % [tag, lines[0], want_build])
	# The cars in the player's words: the prompt to drive the car beside the
	# start is on screen (else this tested nothing), and no car class of the
	# code (every global class that is Car or extends it) is named.
	n += 1
	var names := car_class_names()
	var prompt := Array(lines).filter(func(l: String) -> bool: return l.begins_with("F: drive "))
	if prompt.is_empty():
		fail.call("%s: no car prompt on screen (the player starts beside the cars): the car words tested nothing" % tag)
	var named := names.filter(func(c: String) -> bool: return text.contains(c))
	if names.size() < 3 or not named.is_empty():
		fail.call("%s: car class names %s on screen (of %s): %s" % [tag, named, names, prompt])
	# Re-bases are told once, on one line: those done (a re-base is one switch
	# the tick it is due: none is ever under way).
	var rebase_lines := Array(lines).filter(func(l: String) -> bool: return l.contains("re-base"))
	n += 1
	if rebase_lines.size() != 1 or not rebase_lines[0].contains("re-bases done") or rebase_lines[0].contains("under way"):
		fail.call("%s: the re-bases are told on %d lines, not one saying those done: %s" % [tag, rebase_lines.size(), rebase_lines])
	# No scene origin "(0, 0)" (it means nothing on the Earth; in a place it
	# is given in metres east and north).
	n += 1
	if RegEx.create_from_string("origin \\(-?\\d").search(text) != null or (earth and text.contains("scene origin")):
		fail.call("%s: an origin as bare numbers, or the scene's origin on the Earth: %s" % [tag, Array(lines).filter(func(l: String) -> bool: return l.contains("origin"))])
	# The position: non-negative distances with their compass letters.
	var pos := Array(lines).filter(func(l: String) -> bool: return l.begins_with("you ") or l.begins_with("car "))
	n += 1
	if pos.size() != 1:
		fail.call("%s: %d position lines" % [tag, pos.size()])
		return n
	var line: String = pos[0]
	var compass := RegEx.create_from_string("^(you|car)  \\d+\\.\\d m [EW]  \\d+\\.\\d m [NS]  -?\\d+\\.\\d m up, of the (place|Earth frame)'s origin")
	n += 1
	if compass.search(line) == null:
		fail.call("%s: the position is not east/west and north/south as distances with their letters: %s" % [tag, line])
	n += 1
	if not RegEx.create_from_string("over (quarter \\S+ of cell \\S+|a \\S+ cell|a cell with no tiles \\(unknown\\)), (drawn there at level \\d|nothing drawn there)").search(line):
		fail.call("%s: what the player is over and the level drawn there are not told apart: %s" % [tag, line])
	n += 1
	var edge := RegEx.create_from_string("(\\d+\\.?\\d*) (m|km) (to|beyond) the (data's|world's) edge").search(line)
	if edge == null:
		fail.call("%s: no distance to the data's or world's edge: %s" % [tag, line])
	elif edge.get_string(2) == "m" and float(edge.get_string(1)) >= 10000.0:
		fail.call("%s: %s m to the edge: kilometres from 10 km" % [tag, edge.get_string(1)])
	# The unknown-ground legend says what its number covers.
	var magenta := Array(lines).filter(func(l: String) -> bool: return l.contains(" = unknown: ground the map says nothing about"))
	n += 1
	if magenta.size() != 1 or not magenta[0].contains("can show it too, not counted") or magenta[0].contains("none shown") or (earth and not magenta[0].contains("cells with no tiles")):
		fail.call("%s: the unknown-ground legend does not say what it counts: %s" % [tag, magenta])
	# Level 0 not built below where level 0 is drawn: one of them is false
	# (over water the quarter is built: there is water below, no ground).
	n += 1
	if line.contains("no level-0 ground built below") and RegEx.create_from_string("drawn there at level 0\\b").search(line) != null:
		fail.call("%s: the position line says level 0 is not built below and is drawn there: %s" % [tag, line])
	n += no_negative_zero(text, tag + " (the debug text)", fail)
	if earth:
		n += frame_distance(text, tag, fail)
	return n


## No number written as a negative zero ("-0", "-0.0", "-0.00"): a value
## that rounds to zero has no side (WhereIndicator.fixed).
static func no_negative_zero(text: String, tag: String, fail: Callable) -> int:
	var found := RegEx.create_from_string("(^|[^\\w.])-0(\\.0+)?(?![0-9.])").search(text)
	if found != null:
		var at := text.find(found.get_string())
		fail.call("%s: a negative zero %s in: %s" % [tag, found.get_string().strip_edges(), text.substr(maxi(0, at - 60), 120).replace("\n", " | ")])
	return 1


## On the Earth: the frame line's distance from you against the position
## line's east and north (main.gd _frame_lines, _position_line: both from the
## frame's one reading), within their rounding (0.005 km and 0.05 m each way).
## Lines missing fail: the check did not run.
static func frame_distance(text: String, tag: String, fail: Callable) -> int:
	var km := RegEx.create_from_string("Earth frame's origin at .*, ([0-9.]+) km from you").search(text)
	var pos := RegEx.create_from_string("(?m)^(you|car)  ([0-9.]+) m [EW]  ([0-9.]+) m [NS] ").search(text)
	if km == null or pos == null:
		fail.call("%s: no frame line with the distance from you, or no position line, to compare: %s" % [tag, text.replace("\n", " | ")])
		return 1
	var d := Vector2(float(pos.get_string(2)), float(pos.get_string(3))).length()
	var shown := float(km.get_string(1)) * 1000.0
	if absf(d - shown) > 5.0 + 0.08:
		fail.call("%s: the frame line says %s km from you, the position line %.1f m (east %s, north %s): not the same reading" % [tag, km.get_string(1), d, pos.get_string(2), pos.get_string(3)])
	return 1


## The car classes of the code: Car and every global class extending it.
static func car_class_names() -> Array:
	var bases := {}
	for c: Dictionary in ProjectSettings.get_global_class_list():
		bases[str(c["class"])] = str(c["base"])
	var out := []
	for name: String in bases:
		var b := name
		while b != "" and b != "Car" and bases.has(b):
			b = bases[b]
		if b == "Car":
			out.append(name)
	return out


## Text of `color` over a translucent `panel` readable over every ground
## in GROUNDS: the lowest contrast (fails under MIN_CONTRAST).
static func panel_contrast(color: Color, panel: Color, tag: String, fail: Callable) -> float:
	var worst := INF
	for ground: Color in GROUNDS:
		worst = minf(worst, contrast(color, ground.lerp(Color(panel.r, panel.g, panel.b), panel.a)))
	if worst < MIN_CONTRAST:
		fail.call("%s: text against its backing over the grounds reaches a contrast of only %.2f (at least %.1f wanted; backing %s)" % [tag, worst, MIN_CONTRAST, panel])
	return worst


## WCAG 2 contrast ratio of two colours (sRGB).
static func contrast(a: Color, b: Color) -> float:
	var la := _luminance(a)
	var lb := _luminance(b)
	return (maxf(la, lb) + 0.05) / (minf(la, lb) + 0.05)


static func _luminance(c: Color) -> float:
	var lin := func(v: float) -> float: return v / 12.92 if v <= 0.04045 else pow((v + 0.055) / 1.055, 2.4)
	return 0.2126 * lin.call(c.r) + 0.7152 * lin.call(c.g) + 0.0722 * lin.call(c.b)
