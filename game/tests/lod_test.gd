extends SceneTree
## Which level each tile wants (WorldLoader._update/_visit), the level of
## detail the Earth loader uses (its _update calls these), on a synthetic tile
## tree: no place needed. (All L0, level 0 at any distance, is gone: the Earth,
## the one world, has no such mode, and `--lod` is no option of the game.)
##
##   godot --headless --path game --script res://tests/lod_test.gd
##
## Three x4 blocks east of the focus: one 3 km away and one 20 km away (past
## the 10 km draw distance), each a full chain x4 > x2 > cell > quarter at 1 >
## quarter at 0, and one 3 km away with no finer tiles (coarse only), plus a
## context part. Exit 1 when a check fails, a script error happens or the
## checks do not all run (tests/support/test_run.gd).

const TestRun := preload("res://tests/support/test_run.gd")

var failures := PackedStringArray()
var checks := 0
var run: TestRun


func _init() -> void:
	run = TestRun.start("lod_test", ["levels"], self, func() -> PackedStringArray: return failures, 30.0) as TestRun
	run.main(_levels)


func _levels() -> void:
	var loader := WorldLoader.new()
	loader.files = WorldFiles.new("")
	loader.focus = Vector2.ZERO
	var near := _chain(loader, "N", 3000.0)
	var far := _chain(loader, "F", 20000.0)
	var coarse := loader._tile("C@4", "C", 4, [3000.0, 1000.0, 3200.0, 1200.0], {}, "")
	coarse.children = []
	coarse.state = "built"
	var context := loader._tile("N@5", "N", WorldLoader.CONTEXT, near[0].rect, {}, "")
	context.state = "built"

	loader._update()
	_check(_shown(near) == [true, false, false, false, false], "the near block drawn at level 4, not finer: %s" % [_shown(near)])
	_check(far[0].state == "" and not far[0].shown, "the block past the draw distance not wanted (%s)" % far[0].state)
	_check(coarse.shown and context.shown, "the coarse-only block and the context part drawn")

	loader.files.free()
	loader.free()
	print("LOD_TEST %d checks, %d failed" % [checks, failures.size()])
	run.done("levels")


## x4 > x2 > cell > quarter@1 > quarter@0, all built, a 200 m square `east`
## metres east of the origin. Returns the tiles coarse to fine.
func _chain(loader: WorldLoader, id: String, east: float) -> Array:
	var rect := [east, 0.0, east + 200.0, 200.0]
	var keys := [id + "@4", id + "x2@3", id + "c@2", id + "q@1", id + "q@0"]
	var out := []
	for i in keys.size():
		var t := loader._tile(keys[i], id if i == 0 else keys[i].get_slice("@", 0), 4 - i, rect, {"file": keys[i]}, keys[i - 1] if i > 0 else "")
		t.children = [keys[i + 1]] if i + 1 < keys.size() else []
		t.state = "built"
		out.append(t)
	return out


func _shown(chain: Array) -> Array:
	return chain.map(func(t: Dictionary) -> bool: return t.shown)


func _check(ok: bool, what: String) -> void:
	checks += 1
	if not ok:
		failures.append(what)
