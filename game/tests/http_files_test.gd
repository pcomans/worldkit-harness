extends SceneTree
## Tiles3DFiles over HTTP, from a server in this test: connections are kept
## open between files, and a connection dropped while idle or gone silent, a
## body cut short, a gzip body, a stall, a missing file and a downloader freed mid-request
## each end as they should.
const TestRun := preload("res://tests/support/test_run.gd")
var failures := PackedStringArray()
var run: TestRun
var server := Server.new()


## HTTP/1.1 on a free local port, polled once a frame. The path says what to do.
class Server:
	var tcp := TCPServer.new()
	var peers: Array[StreamPeerTCP] = []
	var heard := {}
	var accepted := 0
	## Requests by path.
	var asked := {}
	## Peers that never answer again, as after the machine slept.
	var silent := {}
	## [peer, path] of a first /stall, answered when the next file is asked for.
	var late := []

	func body(path: String) -> PackedByteArray:
		return (path + " ").repeat(3000).to_utf8_buffer()

	func poll() -> void:
		while tcp.is_connection_available():
			var peer := tcp.take_connection()
			accepted += 1
			peers.append(peer)
			heard[peer] = ""
		for peer: StreamPeerTCP in peers.duplicate():
			peer.poll()
			if peer.get_status() != StreamPeerTCP.STATUS_CONNECTED:
				peers.erase(peer)
				continue
			if peer.get_available_bytes() > 0:
				heard[peer] += peer.get_utf8_string(peer.get_available_bytes())
			if heard[peer].contains("\r\n\r\n") and not silent.has(peer):
				var path: String = heard[peer].get_slice(" ", 1)
				heard[peer] = ""
				asked[path] = int(asked.get(path, 0)) + 1
				_answer(peer, path, asked[path] == 1)

	func drop_all() -> void:
		for peer in peers:
			peer.disconnect_from_host()
		peers.clear()

	func _answer(peer: StreamPeerTCP, path: String, first: bool) -> void:
		if not late.is_empty() and late[0] != peer:
			var old: Array = late
			late = []
			_answer(old[0], old[1], false)
		var bytes := body(path)
		var extra := ""
		if path.begins_with("/missing"):
			peer.put_data("HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\n\r\n".to_utf8_buffer())
			return
		if path.begins_with("/stall") and first:
			late = [peer, path]
			return
		if path.begins_with("/gzip"):
			bytes = bytes.compress(FileAccess.COMPRESSION_GZIP)
			extra = "Content-Encoding: gzip\r\n"
		peer.put_data(("HTTP/1.1 200 OK\r\n%sContent-Length: %d\r\n\r\n" % [extra, bytes.size()]).to_utf8_buffer())
		if path.begins_with("/cut") and first:
			peer.put_data(bytes.slice(0, bytes.size() / 2))
			peer.disconnect_from_host()
			return
		peer.put_data(bytes)


func _initialize() -> void:
	run = TestRun.start("http_files_test", ["reuse", "dropped", "silent", "cut", "gzip", "stall", "missing", "freed"], self, func(): return failures, 40.0)
	run.main(_check)


func _files() -> Tiles3DFiles:
	var files := Tiles3DFiles.new("", true)
	root.add_child(files)
	return files


## The bytes each path came with; empty where it failed.
func _fetch_all(files: Tiles3DFiles, paths: Array) -> Dictionary:
	var got := {}
	for path: String in paths:
		files.queue("http://127.0.0.1:%d%s" % [server.tcp.get_local_port(), path],
			func(bytes: PackedByteArray) -> void: got[path] = bytes,
			func() -> void: got[path] = PackedByteArray())
	while got.size() < paths.size():
		await process_frame
	return got


func _expect(section: String, got: Dictionary) -> void:
	for path: String in got:
		if got[path] != server.body(path):
			failures.append("%s: %s came with %d bytes, not its %d" % [section, path, got[path].size(), server.body(path).size()])


func _check() -> void:
	if server.tcp.listen(0, "127.0.0.1") != OK:
		failures.append("no local port to serve from")
		return
	process_frame.connect(server.poll)
	await process_frame
	var files := _files()
	var many := range(40).map(func(i: int) -> String: return "/file%d" % i)
	_expect("reuse", await _fetch_all(files, many))
	if server.accepted > Tiles3DFiles.IN_FLIGHT:
		failures.append("reuse: %d connections for %d files, want at most %d" % [server.accepted, many.size(), Tiles3DFiles.IN_FLIGHT])
	run.done("reuse")

	# The server closes idle connections: every file still comes at its first
	# try (RETRY_S would show as a second request or a longer wait).
	server.drop_all()
	var t0 := Time.get_ticks_msec()
	_expect("dropped", await _fetch_all(files, ["/again0", "/again1", "/again2"]))
	if Time.get_ticks_msec() - t0 >= WorldFiles.RETRY_S * 1000.0:
		failures.append("dropped: %d ms, so a closed idle connection cost a try" % (Time.get_ticks_msec() - t0))
	run.done("dropped")

	# Idle connections gone dead with no word: not used past their idle limit.
	for peer in server.peers:
		server.silent[peer] = true
	for connection in files._idle:
		connection.idle_limit_s = 0.2
	await create_timer(0.4).timeout
	t0 = Time.get_ticks_msec()
	_expect("silent", await _fetch_all(files, ["/woken0", "/woken1", "/woken2"]))
	if Time.get_ticks_msec() - t0 >= WorldFiles.RETRY_S * 1000.0:
		failures.append("silent: %d ms, so a dead connection was waited on" % (Time.get_ticks_msec() - t0))
	for connection in files._idle:
		connection.idle_limit_s = 30.0
	run.done("silent")

	_expect("cut", await _fetch_all(files, ["/cut"]))
	if server.asked["/cut"] != 2:
		failures.append("cut: asked %d times, want 2" % server.asked["/cut"])
	run.done("cut")

	_expect("gzip", await _fetch_all(files, ["/gzip", "/after"]))
	run.done("gzip")

	files.stall_s = 0.4
	_expect("stall", await _fetch_all(files, ["/stall"]))
	if files.stalled != 1:
		failures.append("stall: %d stalls counted, want 1" % files.stalled)
	# The answer given up on, come late, is never taken for another file's.
	_expect("stall", await _fetch_all(files, many))
	files.stall_s = WorldFiles.STALL_S
	run.done("stall")

	run.expect_errors(true)
	var missing := await _fetch_all(files, ["/missing"])
	run.expect_errors(false)
	if not missing["/missing"].is_empty() or files.failed != 1 or server.asked["/missing"] != 1 + WorldFiles.RETRIES:
		failures.append("missing: %d bytes, %d failed, asked %d times" % [missing["/missing"].size(), files.failed, server.asked["/missing"]])
	run.done("missing")

	files.queue("http://127.0.0.1:%d/stall-freed" % server.tcp.get_local_port(), func(_b): pass)
	for i in 5:
		await process_frame
	t0 = Time.get_ticks_msec()
	files.free()
	if Time.get_ticks_msec() - t0 > 200:
		failures.append("freed: %d ms to free a downloader mid-request" % (Time.get_ticks_msec() - t0))
	for i in 5:
		await process_frame
	run.done("freed")
	process_frame.disconnect(server.poll)
	server.drop_all()
	server.tcp.stop()
