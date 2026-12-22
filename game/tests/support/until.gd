extends RefCounted
## Waiting in a test for work that is paced by clock time, not by frames:
## the loaders build for BUILD_BUDGET_MS of clock time a frame
## (scripts/world_loader.gd), and reads and threads take the time they take.
## Headless frames are not paced, so how many frames such work takes
## depends on the machine and on how busy it is (the first place's whole
## level 0 loading: about 3,200 frames, 23 s, on a quiet machine,
## 2026-11-23, past a cap of 3,000 frames). A wait is bounded by real
## seconds, never by a frame count.
##   `const Until := preload("res://tests/support/until.gd")`


## Frames until `done` returns true (checked after each frame), or until
## `limit_s` real seconds have passed: {done, frames, s}.
static func done(tree: SceneTree, check: Callable, limit_s: float) -> Dictionary:
	var t0 := Time.get_ticks_msec()
	var frames := 0
	var met := false
	while not met and Time.get_ticks_msec() - t0 < limit_s * 1000.0:
		await tree.process_frame
		frames += 1
		met = check.call()
	return {"done": met, "frames": frames, "s": snappedf((Time.get_ticks_msec() - t0) / 1000.0, 0.001)}
