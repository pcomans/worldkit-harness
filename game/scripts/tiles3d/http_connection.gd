extends Node
## One HTTP/1.1 connection kept open between requests, on a thread of its own,
## with the calls of HTTPRequest that WorldFiles makes. HTTPRequest opens a new
## TCP and TLS connection for every file and moves it on once a frame: with an
## empty cache that was most of the time a city took to load. One request at a
## time; no redirects, and an answer must state its length or come in chunks.

signal request_completed(result: int, code: int, headers: PackedStringArray, body: PackedByteArray)

## The thread's sleep between looks at its socket while a request runs.
const POLL_USEC := 1000

## The whole time (s) a request may take; 0: no limit.
var timeout := 0.0
## How long (s) a connection may sit idle and still be used: past it, or after
## the machine slept or changed network, it may be dead with nothing to say so,
## and a request on it would wait out the whole stall time.
var idle_limit_s := 30.0
var _thread := Thread.new()
var _wake := Semaphore.new()
## Number of the request wanted now: a higher one gives up the one running.
var _wanted := 0
var _url := ""
var _deadline_ms := 0
var _received := 0
var _quit := false


func request(url: String) -> Error:
	if not (url.begins_with("https://") or url.begins_with("http://")):
		return ERR_INVALID_PARAMETER
	_url = url
	_deadline_ms = Time.get_ticks_msec() + int(timeout * 1000.0) if timeout > 0.0 else 1 << 62
	_received = 0
	_wanted += 1
	if not _thread.is_started():
		var error := _thread.start(_run)
		if error != OK:
			return error
	_wake.post()
	return OK


func cancel_request() -> void:
	_wanted += 1


func get_downloaded_bytes() -> int:
	return _received


func _exit_tree() -> void:
	_quit = true
	_wanted += 1
	_wake.post()
	if _thread.is_started():
		_thread.wait_to_finish()


## On the main thread: a request given up meanwhile says nothing.
func _finish(number: int, result: int, code: int, headers: PackedStringArray, body: PackedByteArray) -> void:
	if number == _wanted:
		request_completed.emit(result, code, headers, body)


# --- On the thread -----------------------------------------------------------------

func _run() -> void:
	var client := HTTPClient.new()
	client.read_chunk_size = 1 << 20
	var host := ""
	var done := 0
	var idle_since := 0.0 # wall clock: the ticks stand still while the machine sleeps
	while true:
		_wake.wait()
		if _quit:
			return
		var number := _wanted
		if number == done:
			continue # woken for a request given up before it began
		done = number
		var slash := _url.find("/", _url.find("://") + 3)
		var path := _url.substr(slash)
		var kept := host == _url.left(slash) and client.get_status() == HTTPClient.STATUS_CONNECTED and Time.get_unix_time_from_system() - idle_since < idle_limit_s
		host = _url.left(slash)
		var got := _fetch(client, host, path, number, kept)
		# The server may have closed a kept connection while it was idle.
		if kept and got[0] == HTTPRequest.RESULT_CONNECTION_ERROR and number == _wanted:
			got = _fetch(client, host, path, number, false)
		if got[0] != HTTPRequest.RESULT_SUCCESS:
			client.close() # stops the transfer now
		idle_since = Time.get_unix_time_from_system()
		_finish.call_deferred(number, got[0], got[1], got[2], got[3])


func _over(number: int) -> bool:
	return number != _wanted or Time.get_ticks_msec() > _deadline_ms


## Moves the client on until it leaves `states`; false when the request is over first.
func _pass(client: HTTPClient, states: Array, number: int) -> bool:
	while client.get_status() in states:
		if _over(number):
			return false
		client.poll()
		OS.delay_usec(POLL_USEC)
	return true


## [result, HTTP status, headers, body] as HTTPRequest gives them.
func _fetch(client: HTTPClient, host: String, path: String, number: int, kept: bool) -> Array:
	var ended := func(result: int, code := 0) -> Array: return [result, code, PackedStringArray(), PackedByteArray()]
	if not kept:
		client.close()
		# HTTPClient takes the port apart from the host (-1: the scheme's own).
		var colon := host.rfind(":")
		var port := int(host.substr(colon + 1)) if colon > host.find("://") else -1
		if client.connect_to_host(host.left(colon) if port != -1 else host, port) != OK:
			return ended.call(HTTPRequest.RESULT_CANT_CONNECT)
		if not _pass(client, [HTTPClient.STATUS_RESOLVING, HTTPClient.STATUS_CONNECTING], number):
			return ended.call(HTTPRequest.RESULT_TIMEOUT)
		if client.get_status() != HTTPClient.STATUS_CONNECTED:
			return ended.call(HTTPRequest.RESULT_CANT_CONNECT)
	if client.request(HTTPClient.METHOD_GET, path, ["Accept-Encoding: gzip"]) != OK:
		return ended.call(HTTPRequest.RESULT_CONNECTION_ERROR)
	if not _pass(client, [HTTPClient.STATUS_REQUESTING], number):
		return ended.call(HTTPRequest.RESULT_TIMEOUT)
	if not client.has_response():
		return ended.call(HTTPRequest.RESULT_CONNECTION_ERROR)
	var code := client.get_response_code()
	var headers := client.get_response_headers()
	var body := PackedByteArray()
	while client.get_status() == HTTPClient.STATUS_BODY:
		if _over(number):
			return ended.call(HTTPRequest.RESULT_TIMEOUT, code)
		client.poll()
		# The poll itself may find the connection lost.
		var chunk := client.read_response_body_chunk() if client.get_status() == HTTPClient.STATUS_BODY else PackedByteArray()
		if chunk.is_empty():
			OS.delay_usec(POLL_USEC)
		else:
			body.append_array(chunk)
			_received = body.size()
	if client.get_status() != HTTPClient.STATUS_CONNECTED:
		return ended.call(HTTPRequest.RESULT_CONNECTION_ERROR, code)
	if Array(headers).any(func(h: String) -> bool: return h.to_lower().replace(" ", "") == "content-encoding:gzip"):
		body = body.decompress_dynamic(-1, FileAccess.COMPRESSION_GZIP)
		if body.is_empty():
			return ended.call(HTTPRequest.RESULT_BODY_DECOMPRESS_FAILED, code)
	return [HTTPRequest.RESULT_SUCCESS, code, headers, body]
