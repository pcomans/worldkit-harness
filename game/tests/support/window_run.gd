extends RefCounted
## A test that reads the pixels of a real window (shadow_test, shots; never
## run --headless, whose dummy renderer draws nothing). Call
## `WindowRun.start(self)` first in the test's body; false (and an error
## logged, which fails the run) when there is no window to draw in.
##
## From then on, every frame:
## - while macOS does not draw the window, the frame is drawn all the same
##   (RenderingServer.force_draw, not shown on screen): Godot stops drawing a
##   window that is minimized or wholly covered by other windows
##   (DisplayServer.window_can_draw), and the test then waited for ever. The
##   pictures are the same either way (measured: the same numbers, most frames
##   byte for byte; game/README.md, Tests).
## - with `--give-focus-to=<bundle id>` (tools/godot-tests.mjs passes the app
##   that was in front when the test started), while the window has the
##   keyboard focus it is handed straight back to that app, at most three
##   times (ViewShot.hand_back_focus, as a matched-view shot does): Godot
##   takes the focus when its window opens, and kept it for the whole test.

static func start(tree: SceneTree) -> bool:
	if DisplayServer.get_name() == "headless":
		push_error("needs a window: run without --headless (headless, nothing is drawn)")
		return false
	var focus := ViewShot.new()
	for arg in OS.get_cmdline_user_args():
		if arg.begins_with("--give-focus-to="):
			focus.focus_back_to = ViewShot.focus_app(arg.trim_prefix("--give-focus-to="))
			if focus.focus_back_to == "":
				print("FOCUS not handed back: %s is not a bundle id (letters, digits, dots and dashes)" % arg.c_escape())
	tree.process_frame.connect(func() -> void:
		focus.hand_back_focus(tree.root)
		if not DisplayServer.window_can_draw():
			RenderingServer.force_draw(false))
	return true
