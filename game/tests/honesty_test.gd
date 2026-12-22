extends SceneTree
## A crash or a part that did not run fails a Godot-side test
## (tests/support/test_run.gd), no data needed:
##
##   godot --headless --path game --script res://tests/honesty_test.gd
##
## Runs this script again, as a child Godot, once per case below
## (`-- --fixture=<case>`): a small test of two sections, a and b, that
## passes, or crashes (in a section, in its main coroutine, writing its
## report), returns early, says a section did not run, logs an error, logs
## an extra error where it expects one, fails a check, hangs awaiting
## something that never comes (ended at its time limit), or hangs in a loop
## that never yields (killed by the watchdog). Each child's exit code and
## output must be the ones
## the case expects: only a clean run, or a section not run that the caller
## declared not applicable, or errors a test expects, exit 0. Exit 1 when
## a case does not behave.

const TestRun := preload("res://tests/support/test_run.gd")

## case: [extra arguments, exit code expected (-1: any but 0), text the
## output must hold].
const CASES := {
	"pass": [[], 0, "fixture: PASS"],
	"crash_before_await": [[], 1, "section b did not complete"],
	"crash_after_await": [[], 1, "section b did not complete"],
	"crash_in_main": [[], 1, "section b did not complete"],
	"early_return": [[], 1, "section b did not complete"],
	"not_run": [[], 1, "not run: b: nothing to check here"],
	"not_run_declared": [["--not-applicable=b"], 0, "not run (declared not applicable): b"],
	"declared_unknown": [["--not-applicable=zzz"], 1, "--not-applicable=zzz: no section of fixture"],
	"push_error": [[], 1, "error: an error pushed"],
	"expected_error": [[], 0, "1 errors expected by the test"],
	"script_error_while_expecting": [[], 1, "script error"],
	"failure": [[], 1, "FAIL a check that failed"],
	"report_crashes": [[], 1, "script error"],
	"hangs_awaiting": [["--time-limit=2"], 1, "time limit: 2 s passed"],
	"hangs_busy": [["--time-limit=1"], -1, "killing the process"],
	"expected_error_other": [[], 1, "expected one error, got 2"],
}

var failures := PackedStringArray()
var run: TestRun
var fixture := ""

## Never emitted: a fixture awaiting it hangs.
signal never


func _initialize() -> void:
	for arg in OS.get_cmdline_user_args():
		if arg.begins_with("--fixture="):
			fixture = arg.trim_prefix("--fixture=")
	if fixture != "":
		run = TestRun.start("fixture", ["a", "b"], self, func() -> PackedStringArray: return failures, 60.0) as TestRun
		run.main(_fixture_run, _fixture_report)
		return
	run = TestRun.start("honesty_test", ["cases"], self, func() -> PackedStringArray: return failures, 240.0) as TestRun
	run.main(_cases)


func _cases() -> void:
	for name: String in CASES:
		var case: Array = CASES[name]
		var args := PackedStringArray(["--headless", "--path", ProjectSettings.globalize_path("res://"), "--script", "res://tests/honesty_test.gd", "--", "--fixture=" + name])
		args.append_array(PackedStringArray(case[0]))
		var output := []
		var code := OS.execute(OS.get_executable_path(), args, output, true)
		var text := "".join(output)
		var ok := (code != 0 if int(case[1]) == -1 else code == int(case[1])) and text.contains(case[2])
		print("%s %s: exit %d (expected %d)" % ["ok  " if ok else "FAIL", name, code, case[1]])
		if not ok:
			failures.append("%s: exit %d, expected %d with \"%s\" in its output; it printed:\n%s" % [name, code, case[1], case[2], text.right(1500)])
	run.done("cases")


# --- The fixture: a test of sections a and b, broken as the case says.

## The fixture's report, written after its sections (as a test writes
## its --out file): a bad path crashes it.
func _fixture_report() -> void:
	if fixture == "report_crashes":
		var file := FileAccess.open("/nonexistent-folder/report.json", FileAccess.WRITE)
		file.store_string("{}")


func _fixture_run() -> void:
	await _section_a()
	if fixture == "crash_in_main":
		var nothing := {}
		print(nothing.missing)
	await _section_b()


func _section_a() -> void:
	await process_frame
	run.done("a")


func _section_b() -> void:
	match fixture:
		"crash_before_await":
			var empty := PackedVector3Array()
			print(empty[0])
			await process_frame
		"crash_after_await":
			await process_frame
			var empty := PackedVector3Array()
			print(empty[0])
		"early_return":
			await process_frame
			if fixture == "early_return":
				return
		"not_run", "not_run_declared":
			run.not_run("b", "nothing to check here")
			return
		"push_error":
			push_error("an error pushed")
		"expected_error":
			run.expect_errors(true)
			push_error("a refusal the test checks for")
			run.expect_errors(false)
		"script_error_while_expecting":
			run.expect_errors(true)
			var empty := PackedVector3Array()
			print(empty[0])
			run.expect_errors(false)
		"failure":
			failures.append("a check that failed")
		"hangs_awaiting":
			await never
		"hangs_busy":
			var n := 0
			while true:
				n += 1
		"expected_error_other":
			run.expect_errors(true)
			push_error("a refusal the test checks for")
			push_error("an error the refusal did not make")
			var pushed := run.expect_errors(false)
			if pushed.size() != 1:
				failures.append("expected one error, got %d" % pushed.size())
	run.done("b")
