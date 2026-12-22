extends SceneTree
## Measures each tree model's far levels (docs/TREE_MODELS.md, In the game):
## for every model game/trees/models.json lists, each level's growth and
## shade (TreeModels), stepped from the square root of the cards left out
## and no shade until the level, drawn as the game lights it, covers what
## the whole model does and is as bright (TreeFarLevels): growth times the
## square root of the cover still wanted, shade divided by the brightness
## (at most 1: a vertex colour only darkens), at most STEPS times. Writes
## them, with each file's SHA-256 and the game's levels, to --out
## (game/trees/far.json). tools/tree-models.mjs runs it after an export.
## Stops, naming the model, where a level is drawn at full detail, nothing
## is drawn, or the last step leaves a level more than CLOSE out.
## Real window, forward_plus: `godot --path game --script
## res://tools/tree_far_levels.gd -- --out=<file>`. Exit 0 written, 1 not.

const WindowRun := preload("res://tests/support/window_run.gd")
const STEPS := 5
## Good enough to stop stepping, and the most a level may be left out.
const NEAR := 0.03
const CLOSE := 0.15

var out := ""


func _initialize() -> void:
	for arg in OS.get_cmdline_user_args():
		if arg.begins_with("--out="):
			out = arg.trim_prefix("--out=")
	_run.call_deferred()


func _stop(why: String) -> void:
	printerr("tree_far_levels: " + why)
	quit(1)


func _run() -> void:
	if out == "":
		return _stop("--out=<file> not given")
	if not WindowRun.start(self):
		return _stop("no window")
	if RenderingServer.get_current_rendering_method() != "forward_plus":
		return _stop("needs forward_plus (the game's lighting: SSAO, SSIL), not %s" % RenderingServer.get_current_rendering_method())
	var far := TreeFarLevels.new(self)
	var library: Variant = JSON.parse_string(FileAccess.get_file_as_string("%s/models.json" % TreeModels.DIR))
	if not library is Dictionary or not (library as Dictionary).has("variants"):
		return _stop("%s/models.json: missing or not a model list" % TreeModels.DIR)
	var models := TreeModels.new()
	var at_m := TreeFarLevels.distances()
	var written := {}
	for variant: String in library.variants:
		for entry: Dictionary in library.variants[variant]:
			var file: String = entry.file
			var path := "%s/%s" % [TreeModels.DIR, file]
			var levels := []
			for level: Array in TreeModels.CARD_LEVELS:
				levels.append([sqrt(float(level[0])), 1.0])
			var last := []
			for step in STEPS:
				var mesh := models.read(path, levels)
				if mesh == null:
					return _stop(models.error)
				var full := 0
				for s in mesh.get_surface_count():
					full += mesh.surface_get_array_index_len(s) / 3
				last = []
				var settled := true
				for i in at_m.size():
					var got: Dictionary = await far.measure(mesh, at_m[i])
					if got.has("error"):
						return _stop("%s at %d m: %s" % [file, int(at_m[i]), got.error])
					if got.triangles >= full:
						return _stop("%s at %d m: drawn at full detail (%d triangles), not at a level" % [file, int(at_m[i]), got.triangles])
					last.append(got)
					var shade_stuck: bool = levels[i][1] >= 1.0 and got.bright < 1.0
					if absf(got.cover - 1.0) > NEAR or (absf(got.bright - 1.0) > NEAR and not shade_stuck):
						settled = false
				print("%s step %d: %s" % [file, step + 1, ", ".join(last.map(func(g: Dictionary) -> String: return "cover %.2f brightness %.2f" % [g.cover, g.bright]))])
				if settled:
					break
				if step == STEPS - 1:
					break
				for i in levels.size():
					levels[i] = [snappedf(levels[i][0] * sqrt(1.0 / last[i].cover), 0.001), snappedf(clampf(levels[i][1] / last[i].bright, 0.3, 1.0), 0.001)]
			for i in last.size():
				if absf(last[i].cover - 1.0) > CLOSE or absf(last[i].bright - 1.0) > CLOSE:
					return _stop("%s at %d m: cover %.2f, brightness %.2f after %d steps (growth %.3f, shade %.3f): more than %d %% out" % [file, int(at_m[i]), last[i].cover, last[i].bright, STEPS, levels[i][0], levels[i][1], int(CLOSE * 100)])
			written[file] = {"sha256": FileAccess.get_sha256(path), "far": levels}
	var list := {"format": TreeModels.FAR_FORMAT, "version": TreeModels.FAR_VERSION, "levels": TreeModels.CARD_LEVELS, "models": written}
	var f := FileAccess.open(out, FileAccess.WRITE)
	if f == null:
		return _stop("%s: cannot write (%s)" % [out, error_string(FileAccess.get_open_error())])
	f.store_string(JSON.stringify(list, " ", false) + "\n")
	f.close()
	print("tree_far_levels: %d models measured, %s written" % [written.size(), out])
	quit(0)
