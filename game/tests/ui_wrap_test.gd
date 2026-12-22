extends SceneTree
## The base UI's text inside the view (GameUI: the stop panel and the notice
## line wrap to the view's width), headless: a GameUI in a SubViewport of
## 1280 x 720 and one of 1920 x 1080, given the lattice's stop (the longest
## stop the game says, with its numbers) and a long notice (a path with no
## spaces in it, and words); then the window narrowed to 1280 x 720 from
## 1920 x 1080 (laid out again). The stop panel's and the notice line's
## rectangles must be inside the view, and their text drawn on more than one
## line where it is wider than the view.
##
##   node tools/godot-test.mjs -- --headless --path game --script res://tests/ui_wrap_test.gd

const TestRun := preload("res://tests/support/test_run.gd")
const SECTIONS := ["1280x720", "1920x1080", "resized"]
const STOP := "the view reached past the lattice at 12.500000, 45.250000: 131.2 km east-west and 0.4 km north-south of its anchor at 12.500000, 43.040000, 131072 lattice metres (2^24 base steps) with the view's 3000 m; tiles there cannot be baked exactly and the anchor does not move: the game stops here"
const NOTICE := "Part of the world did not load: data/earth/a/places/a-very-long-folder-name/tiles/level-2/2222XQ00-x4/2222XQ00-x4-level-two-tile-with-a-long-name.glb (HTTP 404) and then some words after the path so the line goes on past any desktop window's width"

var failures := PackedStringArray()
var run: TestRun
var report := {}


func _initialize() -> void:
	run = TestRun.start("ui_wrap_test", SECTIONS, self, func() -> PackedStringArray: return failures, 120.0) as TestRun
	run.main(_body, func() -> void: print("UI_WRAP " + JSON.stringify(report)))


func _fail(text: String) -> void:
	failures.append(text)
	printerr("FAIL " + text)


func _body() -> void:
	for size: Vector2i in [Vector2i(1280, 720), Vector2i(1920, 1080)]:
		var view := SubViewport.new()
		view.size = size
		root.add_child(view)
		var ui := GameUI.new()
		view.add_child(ui)
		await process_frame
		ui.notice("error", NOTICE, 0.0)
		ui.stop(STOP)
		for k in 3:
			await process_frame
		_check(ui, size, "%dx%d" % [size.x, size.y])
		if size == Vector2i(1920, 1080):
			# Narrowed: laid out again for the new width.
			view.size = Vector2i(1280, 720)
			for k in 3:
				await process_frame
			_check(ui, view.size, "resized")
		view.queue_free()
		await process_frame


func _check(ui: GameUI, size: Vector2i, what: String) -> void:
	var inside := Rect2(Vector2.ZERO, Vector2(size))
	var stop := ui.stop_panel.get_global_rect()
	var notice := ui._notice_label.get_global_rect()
	var backing := ui._notice_backing.get_global_rect()
	var lines := {"stop": ui.stop_label.get_line_count(), "notice": ui._notice_label.get_line_count()}
	report[what] = {"stop": stop, "notice": notice, "backing": backing, "lines": lines, "stop_shown": ui.stop_panel.visible, "notice_shown": ui._notice_label.visible}
	if not ui.stop_panel.visible or not ui._notice_label.visible:
		_fail("%s: the stop panel (%s) or the notice (%s) is not shown: the case tests nothing" % [what, ui.stop_panel.visible, ui._notice_label.visible])
	for r: Array in [["the stop panel", stop], ["the notice line", notice], ["the notice's backing", backing]]:
		if not inside.encloses(r[1]):
			_fail("%s: %s at %s is not inside the view %s" % [what, r[0], r[1], inside])
	# Each wider than the view: drawn on more lines than its own.
	if int(lines.notice) < 2 or int(lines.stop) <= STOP.count(": ") + 2:
		_fail("%s: the text is not wrapped: the notice on %d lines, the stop on %d" % [what, lines.notice, lines.stop])
	run.done(what)
