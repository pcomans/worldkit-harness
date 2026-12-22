extends Logger
## Keeps a Godot-side test honest: a crash, a hang or a part that did not
## run is a failure, never a quiet pass.
##
## A GDScript error (an index out of range, a missing key, a failed assert)
## does not stop Godot: it ends only the function it happened in, the
## caller carries on, and a test went on to print "FAILURES: 0" and exit 0
## with whole checks never run. So a test:
##
## - starts a run, naming the sections it must complete and how it reads
##   its own failures:
##     run = TestRun.start("slice_test", ["a.counts", "b.walkers"], self,
##         func() -> PackedStringArray: return failures, 1800.0) as TestRun
##   (`const TestRun := preload("res://tests/support/test_run.gd")`);
## - calls `run.done(section)` at the end of each, or `run.not_run(section,
##   reason)` when the place lacks what it needs;
## - hands its body to `run.main(_run, _write_report)`: the body is awaited
##   (an error in it returns here), then `finish` writes the report (an
##   error there is logged, so it fails the run, and finish goes on) and
##   quits. Nothing that can fail runs between the body and finish.
##
## finish fails the run (exit 1) for each of the test's own failures, each
## error logged while it ran (script errors, push_error, engine errors; the
## run is a Logger), each section neither done nor reported not run (a crash
## or an early return), and each section not run, unless the caller
## declared it not applicable: `--not-applicable=<section>,<section>` (a
## name that is no section of the test is a failure too).
##
## A time limit (the test's own, or `--time-limit=<s>`, real seconds) ends
## a run that hangs: an await that never returns fails it with the sections
## still open named; a loop that never yields (no frame comes) is ended by a
## watchdog thread a little later, the process killed (a non-zero exit).
##
## A part of a test that checks for errors (a reader's refusals) wraps each
## one in `expect_errors(true)` ... `expect_errors(false)`, which returns
## the errors logged in between (those are not failed; the test checks they
## are the ones it wanted). Script errors still fail.

## How long past the time limit, with no frame to end the run cleanly, the
## watchdog thread waits before it kills the process.
const KILL_GRACE_S := 15.0

var test_name := ""
var required := PackedStringArray()
var completed := {}
var skipped := {}
var not_applicable := {}
var expected_errors := 0
var time_limit_s := 0.0
var _errors := []
var _expecting := false
var _expected_now := PackedStringArray()
var _finished := false
var _mutex := Mutex.new()
var _tree: SceneTree
var _failures_of: Callable
var _report := Callable()
var _deadline_ms := 0
var _watchdog := Thread.new()


static func start(name: String, sections: Array, tree: SceneTree, failures_of: Callable, limit_s: float) -> Logger:
	var run: Logger = load("res://tests/support/test_run.gd").new()
	run.test_name = name
	run._tree = tree
	run._failures_of = failures_of
	run.time_limit_s = limit_s
	for s: String in sections:
		run.require(s)
	for arg in OS.get_cmdline_user_args():
		if arg.begins_with("--not-applicable="):
			for s in arg.trim_prefix("--not-applicable=").split(",", false):
				run.not_applicable[s.strip_edges()] = true
		elif arg.begins_with("--time-limit="):
			run.time_limit_s = float(arg.trim_prefix("--time-limit="))
	OS.add_logger(run)
	run._deadline_ms = Time.get_ticks_msec() + int(run.time_limit_s * 1000.0)
	tree.process_frame.connect(run._tick)
	run._watchdog.start(run._watch)
	return run


## Runs the test's body, then finishes: `report` (optional) writes its
## report; it runs inside finish, so an error in it still ends the run.
func main(body: Callable, report := Callable()) -> void:
	_report = report
	await body.call()
	finish()


## A section this run must complete (or report not run).
func require(section: String) -> void:
	if not section in required:
		required.append(section)


func done(section: String) -> void:
	require(section)
	completed[section] = true


## The section did not run: why. A failure unless declared not applicable.
func not_run(section: String, reason: String) -> void:
	require(section)
	skipped[section] = reason
	print("not run: %s: %s" % [section, reason])


## On: errors logged from now (not script errors) are expected. Off: returns
## those logged since it was turned on.
func expect_errors(on: bool) -> PackedStringArray:
	_mutex.lock()
	_expecting = on
	var caught := _expected_now
	_expected_now = PackedStringArray()
	_mutex.unlock()
	return caught


func _log_error(function: String, file: String, line: int, code: String, rationale: String, _editor_notify: bool, error_type: int, _script_backtraces: Array[ScriptBacktrace]) -> void:
	if error_type == ERROR_TYPE_WARNING:
		return
	var text := code if rationale == "" else "%s (%s)" % [rationale, code]
	_mutex.lock()
	if _expecting and error_type != ERROR_TYPE_SCRIPT:
		expected_errors += 1
		_expected_now.append(text)
	elif not _finished:
		var kind := "script error" if error_type == ERROR_TYPE_SCRIPT else ("shader error" if error_type == ERROR_TYPE_SHADER else "error")
		_errors.append("%s: %s at %s:%d in %s" % [kind, text, file, line, function])
	_mutex.unlock()


func _log_message(_message: String, _error: bool) -> void:
	pass


func _open_sections() -> PackedStringArray:
	var open := PackedStringArray()
	for s in required:
		if not completed.has(s) and not skipped.has(s):
			open.append(s)
	return open


## Every frame: past the time limit, the run ends, failed.
func _tick() -> void:
	if _finished or Time.get_ticks_msec() < _deadline_ms:
		return
	_mutex.lock()
	_errors.append("time limit: %.0f s passed (--time-limit=<s> to change it) with sections still open: %s" % [time_limit_s, ", ".join(_open_sections())])
	_mutex.unlock()
	finish()


## The watchdog thread: past the time limit and its grace with the run not
## finished (no frame came to end it), the process is killed.
func _watch() -> void:
	while not _finished:
		OS.delay_msec(100)
		if not _finished and Time.get_ticks_msec() > _deadline_ms + int(KILL_GRACE_S * 1000.0):
			printerr("%s: FAIL: time limit of %.0f s passed and the test is stuck without frames (sections still open: %s); killing the process" % [test_name, time_limit_s, ", ".join(_open_sections())])
			OS.kill(OS.get_process_id())
			return


## Every problem: the test's own failures, the errors logged, the sections
## not completed, the sections not run (not declared not applicable).
func problems() -> PackedStringArray:
	var all := PackedStringArray(_failures_of.call()) if _failures_of.is_valid() else PackedStringArray()
	_mutex.lock()
	all.append_array(PackedStringArray(_errors))
	_mutex.unlock()
	for s in required:
		if skipped.has(s):
			if not not_applicable.has(s):
				all.append("not run: %s: %s (pass --not-applicable=%s if it does not apply to this place)" % [s, skipped[s], s])
		elif not completed.has(s):
			all.append("section %s did not complete (a script error or an early return stopped it)" % s)
	for s: String in not_applicable:
		if not s in required:
			all.append("--not-applicable=%s: no section of %s is called that (its sections: %s)" % [s, test_name, ", ".join(required)])
	return all


## Writes the report (if any), prints the outcome and quits: 0 only with no
## problem at all.
func finish() -> void:
	if _finished:
		return
	if _report.is_valid():
		var report := _report
		_report = Callable()
		report.call()
	var all := problems()
	_finished = true
	if _watchdog.is_started():
		_watchdog.wait_to_finish()
	OS.remove_logger(self)
	var ran := PackedStringArray()
	for s in required:
		if completed.has(s) and not skipped.has(s):
			ran.append(s)
	print("%s sections: %d of %d completed (%s)" % [test_name, ran.size(), required.size(), ", ".join(ran)])
	for s: String in skipped:
		print("  not run%s: %s: %s" % [" (declared not applicable)" if not_applicable.has(s) else "", s, skipped[s]])
	if expected_errors > 0:
		print("  %d errors expected by the test (refusals it checks)" % expected_errors)
	print("FAILURES: %d" % all.size())
	for k in mini(all.size(), 60):
		print("  FAIL ", all[k])
	if all.size() > 60:
		print("  ... and %d more" % (all.size() - 60))
	print("%s: %s" % [test_name, "PASS" if all.is_empty() else "FAIL"])
	_tree.quit(0 if all.is_empty() else 1)
