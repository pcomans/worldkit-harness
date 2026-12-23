class_name Tiles3DFiles
extends WorldFiles
## Where a tileset's files come from, for TilesLoader: the same interface as
## WorldFiles (fetch, fetch_json, queue, busy, cell_file and its counters),
## so the loader's queue, priorities and retries are WorldLoader's own.
##
## - files (desktop): every path as the world tree gives it, on disk
##   (`--world-file=<world>/tileset.json`; main.gd _earth_files).
##   Every read, tileset.json (fetch) and tiles (queue) alike, goes one way: on
##   a thread of its own, IN_FLIGHT at a time, so a read that blocks (a stalled
##   disk, a network mount, a pipe) never holds the game. A read not finished
##   within WorldFiles.limit_s(0) (REQUEST_STALLS stall times, 120 s by
##   default) fails loudly, naming the file and the limit, and the tile fails
##   as one that did not arrive. A file missing or empty fails at once (no
##   retry on disk). Threads (`_threads`): every one is joined once its read
##   returns, also after its files node is freed (a teleport, a loader
##   unloaded), and at quit (QUIT_GRACE_MS); while BLOCKED_CAP are left
##   blocked, new reads fail at once (with the reads still waited for, a
##   stalled disk holds at most 15 threads in the game: BLOCKED_CAP). The
##   reads run on the main loop's frames, whether or not this node is in the
##   tree (a loader started before its first frame).
##   The tile's JSON part is capped by Tiles3DGlb.MAX_JSON_BYTES when it is
##   parsed.
## - http (desktop or web): `cell_dir` an absolute http(s) URL; IN_FLIGHT
##   at a time, natively over connections kept open (http_connection.gd; on
##   the web HTTPRequest nodes), RETRIES after
##   RETRY_S.
##
## What arrives is the GLB as stored; TilesLoader decodes it (the native
## meshopt extension: every tile is compressed; the web: docs/TILES3D_LOADER.md,
## Backends).

## A tile request that gets no bytes for its stall time (WorldFiles.STALL_S,
## or the loader's `stall-timeout-s`), while no other request gets any
## either, is given up and tried again (WorldFiles' retries); each retry may
## stall twice as long as the try before. A slow but flowing download never
## stalls; one that has not finished within WorldFiles.limit_s (the
## whole request's timeout) fails all the same.

## Fetch over HTTP (else from disk).
var http := false
## Hosted requests share this queue. Re-evaluate their order at dispatch,
## including retries. Unranked backends retain FIFO ordering.
var http_priority: Callable
## Tiles given up for stalling.
var stalled := 0
## request -> [job, ms when sent, bytes seen, its completion callable]
var _active := {}
## When any request last got bytes (ms).
var _last_bytes_ms := 0
## Tests only: a Callable(path) -> PackedByteArray that reads instead of the
## disk, on the read's thread (tiles3d_folder_test makes a read block).
var read_hook := Callable()
## This node's disk reads in flight: {job, read (its entry in `_threads`)}.
var _reads: Array = []
## Disk reads: finished, failed at the time limit, and per read {path, bytes,
## read_ms (on its thread), wait_ms (from the start of the read until the game
## took the bytes, frame-bound)} for the last READ_LOG.
var reads_done := 0
var reads_timed_out := 0
var read_log: Array = []
const READ_LOG := 1000
## Every disk read's thread from its start until it is joined, whichever files
## node started it: {thread, path, t0 (ms), limit_ms, waited (its files node
## still waits for the bytes), out ([bytes, read ms], once joined)}. Static: a
## read outlives its files node when that is freed mid-read. One joiner,
## _join_returned, each frame of the main loop while any is listed (with or
## without a files node), and _join_at_quit at quit.
static var _threads: Array = []
## Reads nobody waits for any more that have not returned (past their time
## limit, or their files node freed): while this many are, a read is not
## started and fails at once, naming the file, so a stalled disk cannot pile up
## IN_FLIGHT more blocked threads every time limit. The cap is on starting:
## the reads a files node still waits for (up to IN_FLIGHT, within their time
## limit) are not counted, and they may then block too. So the most read
## threads a stalled disk can hold is BLOCKED_CAP - 1 + IN_FLIGHT for each
## files node reading at the same time: 15 in the game, which reads through
## one files node at a time (a teleport frees the old one before the new one
## starts; tiles3d_folder_test blocked_cap checks the count).
const BLOCKED_CAP := IN_FLIGHT
## At quit, how long the reads still running are waited for, all together
## (ms): a read from a working disk takes well under a millisecond.
const QUIT_GRACE_MS := 1000


func _init(base: String, use_http: bool) -> void:
	super(base)
	http = use_http


func _over_http() -> bool:
	return http


func _process(_delta: float) -> void:
	# Disk reads run on the main loop's frames (_disk_tick), not here.
	if not http:
		set_process(false)
		return
	var now := Time.get_ticks_msec()
	while not _waiting.is_empty() and _busy < IN_FLIGHT:
		var next := 0
		if http_priority.is_valid():
			var best := INF
			for i in _waiting.size():
				var rank: float = http_priority.call(_waiting[i][0])
				if rank < best:
					next = i
					best = rank
		var job: Array = _waiting.pop_at(next)
		var request: Node = _idle.pop_back() if not _idle.is_empty() else _new_request()
		_busy += 1
		if _active.is_empty():
			_last_bytes_ms = now
		request.timeout = limit_s(int(job[3]))
		var completed := _on_completed.bind(request, job)
		request.request_completed.connect(completed, CONNECT_ONE_SHOT)
		var error: Error = request.request(job[0])
		if error != OK:
			push_warning("%s: the request did not start (error %d)" % [job[0], error])
			request.request_completed.disconnect(completed)
			_busy -= 1
			_idle.append(request)
			_retry_or_fail(job)
			continue
		_active[request] = [job, now, 0, completed]
	_check_stalls(now)
	if _waiting.is_empty() and _busy == 0:
		set_process(false)


func queue(path: String, done: Callable, on_failed := Callable()) -> void:
	super(path, done, on_failed)
	if not http:
		var tree := Engine.get_main_loop() as SceneTree
		if not tree.process_frame.is_connected(_disk_tick):
			tree.process_frame.connect(_disk_tick)


## The disk path, each frame of the main loop while this node has reads:
## returned reads handed over, reads past the time limit failed, new reads
## started (IN_FLIGHT at a time; none past BLOCKED_CAP).
func _disk_tick() -> void:
	_join_returned()
	var now := Time.get_ticks_msec()
	for r: Dictionary in _reads.duplicate():
		var job: Array = r.job
		var read: Dictionary = r.read
		if read.has("out"):
			_reads.erase(r)
			_busy -= 1
			var bytes: PackedByteArray = read.out[0]
			_log_read(job[0], bytes.size(), read.out[1], now - int(read.t0))
			if bytes.is_empty():
				_fail_why(job, "missing or empty on disk")
				continue
			arrived += 1
			job[1].call(bytes)
		elif now - int(read.t0) > float(read.limit_ms):
			_reads.erase(r)
			_busy -= 1
			read.waited = false
			reads_timed_out += 1
			_fail_why(job, "not read within %.1f s (the disk read's time limit, %.0f stall times)" % [limit_s(0), REQUEST_STALLS])
	while not _waiting.is_empty() and _reads.size() < IN_FLIGHT:
		var job: Array = _waiting.pop_front()
		var blocked := blocked_reads()
		if blocked.size() >= BLOCKED_CAP:
			_fail_why(job, "not read: %d disk reads are blocked, the most there may be (BLOCKED_CAP; the oldest: %s, for %.0f s): a stalled disk" % [blocked.size(), blocked[0].path, (now - int(blocked[0].t0)) / 1000.0])
			continue
		_reads.append({"job": job, "read": _start_read(job[0], now)})
		_busy += 1
	if _waiting.is_empty() and _reads.is_empty():
		var tree := Engine.get_main_loop() as SceneTree
		if tree.process_frame.is_connected(_disk_tick):
			tree.process_frame.disconnect(_disk_tick)


## A file from disk, on a thread of its own: [bytes, read ms on the thread].
## Static: the thread holds nothing of the files node, which may be freed
## (a loader unloaded, a teleport) while a read is still running. `hook`
## (read_hook) is the tests' seam: given, it reads instead (a read that blocks).
static func _read_on_thread(path: String, hook: Callable) -> Array:
	var t0 := Time.get_ticks_usec()
	var bytes: PackedByteArray = hook.call(path) if hook.is_valid() else FileAccess.get_file_as_bytes(path.get_slice("?", 0))
	return [bytes, (Time.get_ticks_usec() - t0) / 1000.0]


## Starts a read on its thread; its entry in `_threads`.
func _start_read(path: String, now: int) -> Dictionary:
	var thread := Thread.new()
	thread.start(_read_on_thread.bind(path, read_hook))
	var read := {"thread": thread, "path": path, "t0": now, "limit_ms": limit_s(0) * 1000.0, "waited": true}
	_threads.append(read)
	# The class's own functions, not this node's: they go on after it is freed.
	var tree := Engine.get_main_loop() as SceneTree
	if not tree.process_frame.is_connected(Tiles3DFiles._join_returned):
		tree.process_frame.connect(Tiles3DFiles._join_returned)
	if not tree.root.tree_exiting.is_connected(Tiles3DFiles._join_at_quit):
		tree.root.tree_exiting.connect(Tiles3DFiles._join_at_quit)
	return read


## Every listed thread whose read has returned, joined (its bytes kept in its
## entry for the files node waiting, if any).
static func _join_returned() -> void:
	for read: Dictionary in _threads.duplicate():
		if not (read.thread as Thread).is_alive():
			read.out = (read.thread as Thread).wait_to_finish()
			_threads.erase(read)
	var tree := Engine.get_main_loop() as SceneTree
	if _threads.is_empty() and tree.process_frame.is_connected(Tiles3DFiles._join_returned):
		tree.process_frame.disconnect(Tiles3DFiles._join_returned)


## At quit (the root leaving the tree, before any node is freed): the reads
## still running are waited for, all together, for QUIT_GRACE_MS at most (not
## their time limit: a stalled disk held the quit 120 s); every thread whose
## read returned is joined. The reads still blocked then cannot be joined:
## they are named in one error, and the engine warns of each thread at exit
## (that warning is the record; a test that quits so declares both,
## tools/lib/godot-run.mjs).
static func _join_at_quit() -> void:
	var t0 := Time.get_ticks_msec()
	while _threads.any(func(read: Dictionary) -> bool: return (read.thread as Thread).is_alive()) and Time.get_ticks_msec() - t0 < QUIT_GRACE_MS:
		OS.delay_msec(1)
	var blocked := PackedStringArray()
	for read: Dictionary in _threads.duplicate():
		var thread: Thread = read.thread
		if thread.is_alive():
			blocked.append("%s (for %.1f s)" % [read.path, (Time.get_ticks_msec() - int(read.t0)) / 1000.0])
			continue
		thread.wait_to_finish()
		_threads.erase(read)
	if not blocked.is_empty():
		push_error(quit_message(blocked))


## The error naming the reads still blocked at quit ("<path> (for N s)" each).
static func quit_message(blocked: PackedStringArray) -> String:
	return "Tiles3DFiles: at quit, disk reads still blocked after %.1f s of grace, their threads not joined: %s" % [QUIT_GRACE_MS / 1000.0, ", ".join(blocked)]


## The reads nobody waits for that have not returned (blocked): their entries,
## oldest first.
static func blocked_reads() -> Array:
	return _threads.filter(func(read: Dictionary) -> bool: return not read.waited and (read.thread as Thread).is_alive())


## Every disk read whose thread is not joined yet, with or without a files
## node waiting (tests: none may be left).
static func reads_unjoined() -> int:
	return _threads.size()


func _notification(what: int) -> void:
	if what == NOTIFICATION_UNPAUSED:
		# Pause time is not evidence of a stalled download.
		_last_bytes_ms = Time.get_ticks_msec()
	if what == NOTIFICATION_PREDELETE:
		# Freed mid-read: nobody waits for those bytes; _join_returned joins
		# the threads as they return, and they count as blocked until then.
		for r: Dictionary in _reads:
			r.read.waited = false
		_reads.clear()


func last_read() -> Dictionary:
	return read_log[-1] if not read_log.is_empty() else {}


func _log_read(path: String, size: int, read_ms: float, wait_ms: int) -> void:
	reads_done += 1
	read_log.append({"path": path.get_file().get_slice("?", 0), "bytes": size, "read_ms": snappedf(read_ms, 0.001), "wait_ms": wait_ms})
	if read_log.size() > READ_LOG:
		read_log.pop_front()


## A job that failed for `why`: logged with it, its caller told (no retry).
func _fail_why(job: Array, why: String) -> void:
	reasons[job[0]] = why
	_give_up(job)


## One file, awaited: over HTTP WorldFiles' way; from disk as a tile is read
## (queue: the same thread, time limit, log and failure). Empty (and failed,
## logged with the reason) when it does not come.
func fetch(path: String) -> PackedByteArray:
	if http:
		return await super(path)
	var got := []
	queue(path, func(bytes: PackedByteArray) -> void: got.append(bytes), func() -> void: got.append(PackedByteArray()))
	var tree := Engine.get_main_loop() as SceneTree
	while got.is_empty():
		await tree.process_frame
	return got[0]


## Requests that got no bytes for their stall time, while none got any:
## cancelled and tried again.
func _check_stalls(now: int) -> void:
	for request: Node in _active:
		var seen: int = request.get_downloaded_bytes()
		if seen != int(_active[request][2]):
			_active[request][2] = seen
			_last_bytes_ms = now
	for request: Node in _active.keys():
		var job: Array = _active[request][0]
		if now - maxi(int(_active[request][1]), _last_bytes_ms) > stall_s * 1000.0 * pow(2.0, int(job[3])):
			var completed: Callable = _active[request][3]
			_active.erase(request)
			request.cancel_request()
			request.request_completed.disconnect(completed)
			_busy -= 1
			_idle.append(request)
			stalled += 1
			push_warning("tile %s: no bytes for %.0f s" % [job[0], stall_s * pow(2.0, int(job[3]))])
			_retry_or_fail(job)


func _on_completed(result: int, code: int, headers: PackedStringArray, body: PackedByteArray, request: Node, job: Array) -> void:
	_active.erase(request)
	_last_bytes_ms = Time.get_ticks_msec()
	super(result, code, headers, body, request, job)
