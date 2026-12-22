extends SceneTree
## The world tree read from a folder on disk, as the desktop game reads it
## (EarthLoader over Tiles3DFiles on disk: main.gd _earth_files), headless,
## on a made-up world the build's writer writes (tests/made-up-world-tree.mjs;
## ported from the place-mode test of the same name, PHP-218):
##
## - from_folder: the world loads from the folder; every read (tileset.json,
##   each subtree file and each tile) ran on a thread of its own (the files'
##   read log), none failed, none was cut.
## - json_cap: every level-0 tile read as a GLB whose JSON part is one word
##   over Tiles3DGlb.MAX_JSON_BYTES (4 MiB; Tiles3DFiles.read_hook gives those
##   bytes): the world stops, naming a level-0 tile and the cap.
## - read_limit: the read of the first level-0 tile asked for made to block
##   until the test lets it go (Tiles3DFiles.read_hook: the read on its thread
##   waits on a semaphore; a real stalled disk cannot be made on demand), with
##   a stall time of 0.25 s (the read's limit is REQUEST_STALLS of them, 1.5 s):
##   the world stops naming the tile and the limit, within a few seconds, while
##   frames go on (the read never held the game); the blocked thread is joined
##   once it is let go.
## - read_limit_index: the read of tileset.json made to block so: the start is
##   refused, naming it and the limit.
## - read_limit_subtree: the read of the first subtree file made to block so
##   (the world tree's index, read through the same files: EarthLoader
##   read_source): the start is refused, naming it and the limit.
## - freed_mid_read: a loader freed while its reads of every tile are blocked
##   (a restart mid-read): once they are let go, every thread is joined within
##   a few frames with no files node left to do it (Tiles3DFiles._threads).
## - blocked_cap: every tile read blocked past the time limit until
##   Tiles3DFiles.BLOCKED_CAP threads are blocked: the next read (a new
##   loader's tileset.json) is not started and fails at once, naming the file
##   and the cap; let go, every thread is joined. The read threads alive at
##   any frame of the case: at most BLOCKED_CAP - 1 + IN_FLIGHT (one files
##   node reading; the most Tiles3DFiles states).
## - quit_blocked, last: one read blocked for good (its thread waits on a gate
##   never opened) when the test quits. The quit waits
##   Tiles3DFiles.QUIT_GRACE_MS (1 s) for it, names it in one error ("for
##   1.x s" since the read started) and exits; the test declares that error
##   and Godot's warning of the unjoined thread as expected at exit (EXPECTED
##   AT EXIT lines, tools/lib/godot-run.mjs), so it passes only when both
##   come, and nothing else after its final line.
## After every other case no read thread is left unjoined.
##
##   Godot --headless --path game --script res://tests/tiles3d_folder_test.gd -- --world-file=<made-up world>/tileset.json
##
## Exit 1 when a case fails, an unexpected error is logged or a case does
## not run.

const TestRun := preload("res://tests/support/test_run.gd")
const Until := preload("res://tests/support/until.gd")
## Every wait is for work paced by clock time (a load, a read's time limit,
## a thread's end; support/until.gd): at most this many real seconds, far
## above the longest (the read limit case's limit plus its 10 s margin).
const WAIT_S := 120.0
## Godot's warning at exit for a thread never joined (tools/lib/godot-run.mjs,
## UNJOINED_THREAD).
const UNJOINED_THREAD := "WARNING: A Thread object is being destroyed without its completion having been realized"
const STALL_S := 0.25
## A level-0 tile's file in the world tree: grid level 18 (docs/TILES3D_FORMAT.md).
const LEVEL0 := "/t/18/"

var failures := PackedStringArray()
var report := {}
var source := ""
var run: TestRun


## A read that blocks until released: for a path containing `blocked` (only
## the first such path with `first_only`), the read's thread waits on a
## semaphore (Tiles3DFiles.read_hook); `waiting` counts the reads blocked now.
## With `swap` set, a path containing `swap_at` reads as those bytes instead.
class Gate extends RefCounted:
	var blocked := ""
	var first_only := false
	var chosen := ""
	var swap := PackedByteArray()
	var swap_at := ""
	var gate := Semaphore.new()
	var waiting := 0
	var mutex := Mutex.new()

	func read(path: String) -> PackedByteArray:
		var file := path.get_slice("?", 0)
		if swap_at != "" and file.contains(swap_at):
			return swap
		var hold := false
		mutex.lock()
		if blocked != "" and file.contains(blocked) and (not first_only or chosen == "" or chosen == file):
			chosen = file
			hold = true
			waiting += 1
		mutex.unlock()
		if hold:
			gate.wait()
			mutex.lock()
			waiting -= 1
			mutex.unlock()
			# A later batch can still be within its timeout when released.
			# This gate delays a read without injecting a second missing-file fault.
		return FileAccess.get_file_as_bytes(file)


func _initialize() -> void:
	for arg in OS.get_cmdline_user_args():
		if arg.begins_with("--world-file="):
			source = arg.trim_prefix("--world-file=")
	run = TestRun.start("tiles3d_folder_test", ["from_folder", "json_cap", "read_limit", "read_limit_index", "read_limit_subtree", "freed_mid_read", "blocked_cap", "quit_blocked"], self, func() -> PackedStringArray: return failures, 600.0) as TestRun
	run.main(_run, func() -> void: print("FOLDER " + JSON.stringify(report)))


func _fail(text: String) -> void:
	print("FAIL ", text)
	failures.append(text)


func _run() -> void:
	if source == "":
		for section in run.required:
			run.not_run(section, "no --world-file=<world>/tileset.json given")
		return
	if not FileAccess.file_exists(source):
		_fail("--world-file=%s: no such file" % source)
		return
	await process_frame
	await _from_folder()
	run.done("from_folder")
	await _json_cap()
	run.done("json_cap")
	await _read_limit("read_limit", LEVEL0, "@0: ")
	run.done("read_limit")
	await _read_limit("read_limit_index", "tileset.json", "tileset.json did not load")
	run.done("read_limit_index")
	await _read_limit("read_limit_subtree", ".subtree", ".subtree did not load")
	run.done("read_limit_subtree")
	await _freed_mid_read()
	run.done("freed_mid_read")
	await _blocked_cap()
	run.done("blocked_cap")
	await _quit_blocked()
	run.done("quit_blocked")


## Frames until `done` returns true, at most WAIT_S real seconds: whether it did.
func _until(done: Callable) -> bool:
	var waited: Dictionary = await Until.done(self, done, WAIT_S)
	return waited.done


## An Earth loader over the world on disk files (as main.gd _earth_files),
## its reads through `gate` when given; its files.
func _start(loader: EarthLoader, gate: Gate = null) -> Tiles3DFiles:
	var files := Tiles3DFiles.new("", false)
	files.set_meta("world_kind", "real")
	files.set_meta("world_file", source)
	if gate != null:
		files.read_hook = gate.read
		files.set_meta("gate", gate)
	root.add_child(loader)
	loader.start(files)
	return files


func _expected_errors(case: String, what: String) -> void:
	var caught := run.expect_errors(false)
	report.get_or_add("expected_errors", {})[case] = caught
	if caught.is_empty():
		_fail("%s: no error logged" % case)
	for e in caught:
		if not e.contains(what):
			_fail("%s: an error other than the expected one: %s" % [case, e])


## Lets every blocked read of `gate` go; waits until no read thread is left
## unjoined (Tiles3DFiles._threads, whichever files node started it).
func _unblock(gate: Gate, case: String) -> void:
	for i in 64:
		gate.gate.post()
	var joined: bool = await _until(func() -> bool: return Tiles3DFiles.reads_unjoined() == 0)
	if not joined:
		_fail("%s: %d read threads not joined after the blocked reads were let go" % [case, Tiles3DFiles.reads_unjoined()])


# --- Cases ----------------------------------------------------------------------------

func _from_folder() -> void:
	var loader := EarthLoader.new()
	var said := []
	loader.failed.connect(func(why: String) -> void: said.append(why))
	var files := _start(loader)
	var loaded: bool = await _until(func() -> bool: return (loader.is_loaded() and loader._settled()) or not said.is_empty())
	var names := files.read_log.map(func(r: Dictionary) -> String: return str(r.path))
	report.from_folder = {"loaded": loader.is_loaded(), "said": said, "http": files.http, "reads": files.reads_done, "arrived": files.arrived, "failed": files.failed,
		"timed_out": files.reads_timed_out, "tiles_built": loader.stats.built, "subtrees": names.filter(func(n: String) -> bool: return n.ends_with(".subtree")).size(),
		"tiles": names.filter(func(n: String) -> bool: return n.ends_with(".glb")).size()}
	if not loaded or not loader.is_loaded():
		_fail("from_folder: the world did not load from %s (%s)" % [source, said])
	if files.http:
		_fail("from_folder: the files came over HTTP, not from the folder")
	# Every read went the one threaded way: tileset.json once, the subtrees and every tile.
	if files.reads_done != files.arrived or names.count("tileset.json") != 1 or report.from_folder.subtrees < 1 or report.from_folder.tiles < 1:
		_fail("from_folder: %d reads on threads for %d files arrived (tileset.json %d times, %d subtrees, %d tiles)" % [files.reads_done, files.arrived, names.count("tileset.json"), report.from_folder.subtrees, report.from_folder.tiles])
	if files.failed != 0 or files.reads_timed_out != 0:
		_fail("from_folder: %d reads failed, %d cut" % [files.failed, files.reads_timed_out])
	loader.queue_free()
	await process_frame


func _json_cap() -> void:
	# A GLB header, a JSON chunk one word over the cap (spaces: valid JSON
	# padding), an empty BIN chunk.
	var n := Tiles3DGlb.MAX_JSON_BYTES + 4
	var bytes := PackedByteArray()
	bytes.resize(12 + 8 + n + 8)
	bytes.encode_u32(0, 0x46546C67)
	bytes.encode_u32(4, 2)
	bytes.encode_u32(8, bytes.size())
	bytes.encode_u32(12, n)
	bytes.encode_u32(16, 0x4E4F534A)
	for i in range(20, 20 + n):
		bytes[i] = 0x20
	bytes.encode_u32(20 + n, 0)
	bytes.encode_u32(24 + n, 0x004E4942)
	var gate := Gate.new()
	gate.swap = bytes
	gate.swap_at = LEVEL0
	var loader := EarthLoader.new()
	var said := []
	loader.failed.connect(func(why: String) -> void: said.append(why))
	run.expect_errors(true)
	_start(loader, gate)
	var stopped: bool = await _until(func() -> bool: return not said.is_empty())
	report.json_cap = {"said": said}
	_expected_errors("json_cap", "more than %d" % Tiles3DGlb.MAX_JSON_BYTES)
	var want := "a JSON chunk of %d bytes, more than %d" % [Tiles3DGlb.MAX_JSON_BYTES + 4, Tiles3DGlb.MAX_JSON_BYTES]
	if not stopped or said.size() != 1 or not (said[0] as String).contains("@0: ") or not (said[0] as String).contains(want):
		_fail("json_cap: the world did not stop once naming a level-0 tile and '%s': %s" % [want, said])
	loader.queue_free()
	await process_frame


## The first read of a path containing `blocked` made to block: the world
## stops once, within the read's limit plus 10 s, naming `names` and the
## limit, frames going on meanwhile; one read cut and kept blocked until let go.
func _read_limit(case: String, blocked: String, names: String) -> void:
	ProjectSettings.set_setting("worldkit/tiles3d/stall-timeout-s", str(STALL_S))
	var gate := Gate.new()
	gate.blocked = blocked
	gate.first_only = true
	var loader := EarthLoader.new()
	var said := []
	loader.failed.connect(func(why: String) -> void: said.append(why))
	run.expect_errors(true)
	var t0 := Time.get_ticks_msec()
	var files := _start(loader, gate)
	var frames := [0]
	var stopped: bool = await _until(func() -> bool:
		frames[0] += 1
		return not said.is_empty())
	var took_s := (Time.get_ticks_msec() - t0) / 1000.0
	ProjectSettings.set_setting("worldkit/tiles3d/stall-timeout-s", null)
	var limit := files.limit_s(0)
	report[case] = {"blocked_file": gate.chosen.get_file(), "said": said, "took_s": took_s, "frames_while_waiting": frames[0], "limit_s": limit, "blocked": Tiles3DFiles.blocked_reads().size(), "timed_out": files.reads_timed_out}
	_expected_errors(case, "not read within")
	var want := "not read within %.1f s" % limit
	if not stopped or said.size() != 1 or not (said[0] as String).contains(names) or not (said[0] as String).contains(want):
		_fail("%s: the world did not stop once naming '%s' and '%s': %s" % [case, names, want, said])
	if took_s < limit or took_s > limit + 10.0:
		_fail("%s: stopped after %.1f s for a limit of %.1f s" % [case, took_s, limit])
	# The game ran on while the read was blocked: at least a frame every 0.1 s.
	if frames[0] < int(limit * 10.0):
		_fail("%s: only %d frames in %.1f s while the read was blocked: it held the game" % [case, frames[0], took_s])
	if files.reads_timed_out != 1 or Tiles3DFiles.blocked_reads().size() != 1:
		_fail("%s: %d reads cut, %d threads kept blocked (want 1, 1)" % [case, files.reads_timed_out, Tiles3DFiles.blocked_reads().size()])
	await _unblock(gate, case)
	loader.queue_free()
	await process_frame


func _freed_mid_read() -> void:
	var gate := Gate.new()
	gate.blocked = ".glb"
	var loader := EarthLoader.new()
	_start(loader, gate)
	var blocked: bool = await _until(func() -> bool: return gate.waiting >= Tiles3DFiles.IN_FLIGHT)
	if not blocked:
		_fail("freed_mid_read: %d tile reads blocked, want %d" % [gate.waiting, Tiles3DFiles.IN_FLIGHT])
	loader.queue_free()
	await process_frame
	await process_frame
	var after_free := Tiles3DFiles.reads_unjoined()
	var blocked_after_free := Tiles3DFiles.blocked_reads().size()
	for i in 64:
		gate.gate.post()
	var frames := [0]
	var joined: bool = await _until(func() -> bool:
		frames[0] += 1
		return Tiles3DFiles.reads_unjoined() == 0)
	report.freed_mid_read = {"unjoined_after_free": after_free, "blocked_after_free": blocked_after_free, "frames_to_join": frames[0]}
	if after_free < Tiles3DFiles.IN_FLIGHT or blocked_after_free != after_free:
		_fail("freed_mid_read: after the loader was freed %d read threads are listed, %d of them blocked (want %d, all)" % [after_free, blocked_after_free, Tiles3DFiles.IN_FLIGHT])
	if not joined or frames[0] > 10:
		_fail("freed_mid_read: %d read threads still unjoined %d frames after they were let go, with no files node" % [Tiles3DFiles.reads_unjoined(), frames[0]])


func _blocked_cap() -> void:
	ProjectSettings.set_setting("worldkit/tiles3d/stall-timeout-s", str(STALL_S))
	var gate := Gate.new()
	gate.blocked = ".glb"
	var first := EarthLoader.new()
	var said := []
	first.failed.connect(func(why: String) -> void: said.append(why))
	run.expect_errors(true)
	_start(first, gate)
	var most := [0]
	var capped: bool = await _until(func() -> bool:
		most[0] = maxi(most[0], _alive())
		return Tiles3DFiles.blocked_reads().size() >= Tiles3DFiles.BLOCKED_CAP)
	ProjectSettings.set_setting("worldkit/tiles3d/stall-timeout-s", null)
	var second := EarthLoader.new()
	var said2 := []
	second.failed.connect(func(why: String) -> void: said2.append(why))
	var files2 := _start(second)
	var refused: bool = await _until(func() -> bool:
		most[0] = maxi(most[0], _alive())
		return not said2.is_empty())
	report.blocked_cap = {"blocked": Tiles3DFiles.blocked_reads().size(), "cap": Tiles3DFiles.BLOCKED_CAP, "first": said, "second": said2, "second_reads_started": files2.reads_done,
		"most_threads_alive": most[0]}
	var most_allowed := Tiles3DFiles.BLOCKED_CAP - 1 + Tiles3DFiles.IN_FLIGHT
	if most[0] > most_allowed:
		_fail("blocked_cap: %d read threads alive at once, more than the stated most of %d (BLOCKED_CAP - 1 + IN_FLIGHT, one files node reading)" % [most[0], most_allowed])
	_expected_errors("blocked_cap", "not read")
	var want := "not read: %d disk reads are blocked" % Tiles3DFiles.BLOCKED_CAP
	if not capped:
		_fail("blocked_cap: %d reads blocked, never the cap of %d" % [Tiles3DFiles.blocked_reads().size(), Tiles3DFiles.BLOCKED_CAP])
	if Tiles3DFiles.blocked_reads().size() > Tiles3DFiles.BLOCKED_CAP:
		_fail("blocked_cap: %d reads blocked, more than the cap of %d" % [Tiles3DFiles.blocked_reads().size(), Tiles3DFiles.BLOCKED_CAP])
	if not refused or said2.size() != 1 or not (said2[0] as String).contains("tileset.json") or not (said2[0] as String).contains(want):
		_fail("blocked_cap: the second loader's tileset.json was not refused at once naming it and '%s': %s" % [want, said2])
	if files2.reads_done != 0:
		_fail("blocked_cap: the second loader started %d reads past the cap" % files2.reads_done)
	await _unblock(gate, "blocked_cap")
	first.queue_free()
	second.queue_free()
	await process_frame


## The read threads alive now (any files node's).
static func _alive() -> int:
	return Tiles3DFiles._threads.filter(func(read: Dictionary) -> bool: return (read.thread as Thread).is_alive()).size()


## Last: a read blocked for good as the test quits. Declares the lines it
## expects after its final line: the quit's error naming the read, and
## Godot's warning of the thread (tools/lib/godot-run.mjs).
func _quit_blocked() -> void:
	var gate := Gate.new()
	gate.blocked = "quit_blocked.glb"
	var path := OS.get_user_data_dir().path_join("quit_blocked.glb")
	var files := Tiles3DFiles.new(OS.get_user_data_dir(), false)
	files.read_hook = gate.read
	root.add_child(files)
	files.queue(path, func(_bytes: PackedByteArray) -> void: _fail("quit_blocked: the blocked read returned"),
		func() -> void: _fail("quit_blocked: the blocked read failed before the quit"))
	var blocked: bool = await _until(func() -> bool: return gate.waiting == 1)
	report.quit_blocked = {"blocked": gate.waiting, "unjoined": Tiles3DFiles.reads_unjoined(), "quit_at_ms": Time.get_ticks_msec()}
	if not blocked or Tiles3DFiles.reads_unjoined() != 1:
		_fail("quit_blocked: %d reads blocked, %d threads unjoined (want 1, 1)" % [gate.waiting, Tiles3DFiles.reads_unjoined()])
		return
	# "(for 1.": the read named 1.0 to 1.9 s after it started (it started a
	# frame or two before the quit): the quit waited its grace, not the
	# read's time limit (120 s before).
	print("EXPECTED AT EXIT: ERROR: " + Tiles3DFiles.quit_message(PackedStringArray([path + " (for 1."])))
	print("EXPECTED AT EXIT: " + UNJOINED_THREAD)
