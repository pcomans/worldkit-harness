extends SceneTree
## Every tree model's far levels of detail as the game makes them (TreeModels:
## each model's measured growth and shade, game/trees/far.json) against the
## model itself, as the game lights them (TreeFarLevels), in a real window
## and forward_plus. Never run --headless (nothing is drawn there).
##
## `levels`: at the middle of each level's range, the level drawn with fewer
## triangles than the whole model, its cover and its brightness each within
## TOLERANCE of the whole model's. A model with nothing drawn is a failure,
## named.
## Exit 1 on a failure, an error or a section not run (test_run.gd).
## `--out=<prefix>`: each case's two pictures saved. `--only=<variant or
## variant:n>,...`: those models alone (to look at a few).

const TestRun := preload("res://tests/support/test_run.gd")
const WindowRun := preload("res://tests/support/window_run.gd")
## How far a level's cover or brightness may stray from the whole model's
## (a ratio): what a viewer does not see change at a switch.
const TOLERANCE := 0.2

var out := ""
var only := ""
var failures := PackedStringArray()
var run: TestRun


func _initialize() -> void:
	for arg in OS.get_cmdline_user_args():
		if arg.begins_with("--out="):
			out = arg.trim_prefix("--out=")
		elif arg.begins_with("--only="):
			only = arg.trim_prefix("--only=")
	run = TestRun.start("tree_far_levels_test", ["levels"], self, func() -> PackedStringArray: return failures, 900.0) as TestRun
	run.main(_run)


func _run() -> void:
	if not WindowRun.start(self):
		return
	if RenderingServer.get_current_rendering_method() != "forward_plus":
		failures.append("the game's lighting (SSAO, SSIL) needs forward_plus, not %s" % RenderingServer.get_current_rendering_method())
		run.done("levels")
		return
	var far := TreeFarLevels.new(self)
	var library: Dictionary = JSON.parse_string(FileAccess.get_file_as_string("%s/models.json" % TreeModels.DIR))
	var models := TreeModels.new()
	var picked := only.split(",", false)
	var cases := 0
	for variant: String in library.variants:
		for n in (library.variants[variant] as Array).size():
			if not picked.is_empty() and not (variant in picked or "%s:%d" % [variant, n] in picked):
				continue
			var mesh := models.mesh(variant, n)
			if mesh == null:
				failures.append(models.error)
				continue
			var full := 0
			for s in mesh.get_surface_count():
				full += mesh.surface_get_array_index_len(s) / 3
			var at_m := TreeFarLevels.distances()
			for i in at_m.size():
				var at: float = at_m[i]
				var name := "%s %d at %d m (level %d)" % [variant, n, int(at), i + 1]
				var got: Dictionary = await far.measure(mesh, at, "%s-%s-%d-%d" % [out, variant, n, int(at)] if out != "" else "")
				cases += 1
				if got.has("error"):
					failures.append("%s: %s" % [name, got.error])
					continue
				print("%s: cover %.2f, brightness %.2f (reference %.0f px, luminance %.3f), %d of %d triangles" % [name, got.cover, got.bright, got.reference.cover, got.reference.bright, got.triangles, full])
				if got.triangles >= full:
					failures.append("%s: drawn at full detail (%d triangles), not at a level" % [name, got.triangles])
				if absf(got.cover - 1.0) > TOLERANCE:
					failures.append("%s: cover %.2f of the tree's" % [name, got.cover])
				if absf(got.bright - 1.0) > TOLERANCE:
					failures.append("%s: brightness %.2f of the tree's" % [name, got.bright])
	if cases == 0:
		failures.append("no model measured%s" % (" in %s" % only if only != "" else ""))
	print("%d cases" % cases)
	run.done("levels")
