class_name WorldFiles
extends Node
## Where the world tree's files come from (the base of Tiles3DFiles, natively
## or over HTTP): fetch() is awaited; queue() hands many files to a
## callback as they arrive, IN_FLIGHT at a time over HTTP (one node per request
## in flight, _new_request; a node does one request at a time), in the
## order queued. A file that does not come is tried RETRIES more times
## (on the web after RETRY_S), then reported to the caller's `failed`
## (docs/CHUNK_FORMAT.md, Coverage: a promised file that fails is an error,
## never empty ground).

## Requests in flight at once, so natively also the connections kept open
## (browsers allow six per host over HTTP/1.1).
const IN_FLIGHT := 8
## Files read per frame natively (disk reads are fast; this only keeps one
## frame from reading everything).
const NATIVE_PER_FRAME := 64
## Further tries of a file that did not come, and the wait before each (web).
const RETRIES := 2
const RETRY_S := 0.5
## The stall time (s): Tiles3DFiles gives up a tile that
## gets no bytes for this long (each retry twice as long). `stall_s` is it,
## or the loader's `stall-timeout-s`.
const STALL_S := 20.0
## The ceiling: a request (any file, any backend) not finished after this
## many of its stall times in all fails as a stalled one does, and is tried
## again (each try allowed twice as long): a download that keeps trickling
## bytes never stalls, so without it it could hold loading for ever. The
## one time limit of every request (limit_s).
const REQUEST_STALLS := 6.0
## The ceiling of a tile's build, beside the download's: a tile whose build
## has taken this much of its own build time (its steps' time, summed: the
## largest real one takes well under 0.1 s) without finishing fails as one
## that did not arrive (WorldLoader._build): a build that never ends would
## otherwise hold its place, and every build behind it, for ever.
const BUILD_LIMIT_S := 5.0

const HttpConnection := preload("res://scripts/tiles3d/http_connection.gd")

var cell_dir := ""
var stall_s := STALL_S
## On the web `?v=<hash of the cell's files>` (`--data-version=`; the web
## export that passed it was removed 2026-12-12): the cell's files are not named by content, so this
## keeps a browser from using an older copy after a rebuild. Far tiles are.
var cell_query := ""
## Files queued, arrived, failed (after the retries), and each failure.
var queued := 0
var arrived := 0
var failed := 0
var failures: Array[String] = []
## Why a file failed, by path, where the backend knows more than "could not
## load" (Tiles3DFiles: missing on disk, past the read's time limit).
var reasons := {}

var _waiting: Array = []
var _idle: Array[Node] = []
var _busy := 0


func _init(cell: String) -> void:
	cell_dir = cell
	set_process(false)


## The whole time (s) a request on try `retry` (0 the first) may take.
func limit_s(retry: int) -> float:
	return REQUEST_STALLS * stall_s * pow(2.0, retry)


## Whether files come over HTTP (the web; Tiles3DFiles with an http base).
func _over_http() -> bool:
	return OS.has_feature("web")


## One file, awaited; empty (and counted as failed, logged) when it does not
## come after the retries: a request that cannot start (a bad address) or does not finish within limit_s counts as a try.
func fetch(path: String) -> PackedByteArray:
	for attempt in RETRIES + 1:
		var bytes := PackedByteArray()
		if _over_http():
			var request := _new_request()
			request.timeout = limit_s(attempt)
			var error: Error = request.request(path)
			if error != OK:
				push_warning("%s: the request did not start (error %d)" % [path, error])
			else:
				var result: Array = await request.request_completed
				if result[0] == HTTPRequest.RESULT_TIMEOUT:
					push_warning("%s: not finished after %.0f s" % [path, request.timeout])
				# A timeout may come with the headers' 200 and part of the body.
				if result[0] == HTTPRequest.RESULT_SUCCESS and result[1] == 200:
					bytes = result[3]
			request.queue_free()
		else:
			bytes = _read(path)
		if not bytes.is_empty():
			return bytes
		# (Outside the tree, as before a test's first frame, nothing to wait on.)
		if _over_http() and attempt < RETRIES and is_inside_tree():
			await get_tree().create_timer(RETRY_S).timeout
	_fail(path)
	return PackedByteArray()


func fetch_json(path: String) -> Variant:
	var bytes: PackedByteArray = await fetch(path)
	return null if bytes.is_empty() else JSON.parse_string(bytes.get_string_from_utf8())


## Files queued or in flight, not yet handed over.
func busy() -> int:
	return _waiting.size() + _busy


## Fetches `path` in the background and calls `done(bytes)` when it is in,
## or `on_failed()` when it has not come after the retries.
func queue(path: String, done: Callable, on_failed := Callable()) -> void:
	_waiting.append([path, done, on_failed, 0])
	queued += 1
	set_process(true)


func _process(_delta: float) -> void:
	if not OS.has_feature("web"):
		for i in mini(NATIVE_PER_FRAME, _waiting.size()):
			var job: Array = _waiting.pop_front()
			var bytes := _read(job[0])
			if bytes.is_empty():
				# Natively a missing file stays missing: no retry.
				_give_up(job)
				continue
			arrived += 1
			job[1].call(bytes)
	else:
		while not _waiting.is_empty() and _busy < IN_FLIGHT:
			var job: Array = _waiting.pop_front()
			var request: Node = _idle.pop_back() if not _idle.is_empty() else _new_request()
			_busy += 1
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
	if _waiting.is_empty() and _busy == 0:
		set_process(false)


func _on_completed(result: int, code: int, _headers: PackedStringArray, body: PackedByteArray, request: Node, job: Array) -> void:
	_busy -= 1
	_idle.append(request)
	set_process(true)
	if result == HTTPRequest.RESULT_TIMEOUT:
		push_warning("%s: not finished after %.0f s" % [job[0], request.timeout])
	# A timeout may come with the headers' 200 and part of the body.
	if result != HTTPRequest.RESULT_SUCCESS or code != 200:
		_retry_or_fail(job)
		return
	arrived += 1
	job[1].call(body)


func _retry_or_fail(job: Array) -> void:
	if int(job[3]) < RETRIES:
		job[3] = int(job[3]) + 1
		get_tree().create_timer(RETRY_S).timeout.connect(func() -> void:
			_waiting.append(job)
			set_process(true))
		return
	_give_up(job)


func _give_up(job: Array) -> void:
	_fail(job[0])
	if (job[2] as Callable).is_valid():
		job[2].call()


func _fail(path: String) -> void:
	failed += 1
	failures.append(path)
	push_error("could not load %s%s" % [path, (": " + str(reasons[path])) if reasons.has(path) else ""])


## The read that just handed its bytes over (Tiles3DFiles: {path, bytes,
## read_ms, wait_ms}); {} where reads are not logged.
func last_read() -> Dictionary:
	return {}


## Why `path` failed, for the caller's message ("" when nothing more is known).
func reason(path: String) -> String:
	return (": " + str(reasons[path])) if reasons.has(path) else ""


## What does one request at a time: natively a connection kept open between
## them; on the web, where the browser keeps them, an HTTPRequest.
func _new_request() -> Node:
	var request: Node
	if OS.has_feature("web"):
		request = HTTPRequest.new()
		# Larger reads, fewer frames per file (the default is 64 KiB).
		request.download_chunk_size = 1 << 20
	else:
		request = HttpConnection.new()
	add_child(request)
	return request


func _read(path: String) -> PackedByteArray:
	return FileAccess.get_file_as_bytes(path.get_slice("?", 0))


func cell_file(name: String) -> String:
	return cell_dir.path_join(name) + cell_query
