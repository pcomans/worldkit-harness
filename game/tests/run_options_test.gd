extends SceneTree
## RunOptions (the game's start options, docs/HOST.md, Start options) without
## a game: options read from given arguments and queries (RunOptions.use),
## names matched whole, flags bare, =1 and =0, numbers, and every value of
## the wrong kind or unknown name refused by name; the options gone with the
## one loader (PHP-218: the place modes', `--lod`, the tiles backend's and
## workers', plain-only) unknown like any other: refused on the command line
## by the strict check, ignored and said in the address.
##
##   node tools/godot-test.mjs -- --headless --path game --script res://tests/run_options_test.gd

const TestRun := preload("res://tests/support/test_run.gd")
## Options gone with the one loader (PHP-218): the place modes', the tiles
## backend's and workers' (web and native names), and the place-mode test's
## plain-only.
const GONE_OPTIONS := ["tileset", "slice", "cell", "teleport-to", "tiles-drive", "drive_legs", "place", "tilesets",
	"backend", "tiles-backend", "workers", "tiles-workers", "plain-only"]

var failures := PackedStringArray()
var run: TestRun


func _initialize() -> void:
	run = TestRun.start("run_options_test", ["parse", "flags", "numbers", "names", "address", "test_options", "gone", "lod"], self, func() -> PackedStringArray: return failures, 60.0) as TestRun
	run.main(_body)


func _fail(text: String) -> void:
	failures.append(text)
	printerr("FAIL " + text)


func _body() -> void:
	# parse: the command line and an address, the same options.
	var a := RunOptions.parse_args(PackedStringArray(["--world=real", "--measure", "--draw=3000", "not-an-option", "--world-file=a b.json"]))
	var q := RunOptions.parse_query("?world=real&measure&draw=3000&world-file=a%20b.json")
	if a != q or a != {"world": "real", "measure": "", "draw": "3000", "world-file": "a b.json"}:
		_fail("parse: arguments %s and the query %s are not the same options" % [a, q])
	run.done("parse")
	# flags: bare and =1 on, =0 off, absent off, anything else refused.
	for c: Array in [[{"pink": ""}, true, ""], [{"pink": "1"}, true, ""], [{"pink": "0"}, false, ""], [{}, false, ""], [{"pink": "yes"}, false, "pink=yes"], [{"pink": "true"}, false, "pink=true"]]:
		RunOptions.use(c[0])
		var on := RunOptions.flag("pink")
		var problems := RunOptions.problems()
		if on != c[1] or (c[2] == "" and not problems.is_empty()) or (c[2] != "" and (problems.size() != 1 or not problems[0].begins_with(c[2]))):
			_fail("flags: %s: %s with problems %s, not %s%s" % [c[0], on, problems, c[1], " refused naming " + c[2] if c[2] != "" else ""])
	run.done("flags")
	# numbers: a number read, bare or absent the default, anything else refused.
	for c: Array in [[{"draw": "2500"}, 2500.0, ""], [{"draw": "-1.5e3"}, -1500.0, ""], [{}, 7.0, ""], [{"draw": ""}, 7.0, ""], [{"draw": "far"}, 7.0, "draw=far"], [{"draw": "inf"}, 7.0, "draw=inf"]]:
		RunOptions.use(c[0])
		var v := RunOptions.number("draw", 7.0)
		var problems := RunOptions.problems()
		if v != c[1] or (c[2] == "" and not problems.is_empty()) or (c[2] != "" and (problems.size() != 1 or not problems[0].begins_with(c[2]))):
			_fail("numbers: %s: %s with problems %s, not %s%s" % [c[0], v, problems, c[1], " refused naming " + c[2] if c[2] != "" else ""])
	run.done("numbers")
	# names: whole names only; an unknown name, and a known one of the wrong
	# kind, refused by check(); known ones of the right kind pass.
	RunOptions.use({"draw": "2000"})
	if RunOptions.value("dra") != "" or RunOptions.has("draw-m") or RunOptions.value("draw") != "2000":
		_fail("names: names are not matched whole")
	RunOptions.use({"world": "real", "measure": "", "draw": "3000", "dev-overlay": "1"})
	if not RunOptions.check().is_empty():
		_fail("names: known options of the right kind refused: %s" % [RunOptions.problems()])
	RunOptions.use({"wrold": "real", "measure": "maybe", "draw": "x"})
	var p := RunOptions.check()
	for want: String in ["--wrold", "measure=maybe", "draw=x"]:
		if not Array(p).any(func(t: String) -> bool: return t.begins_with(want)):
			_fail("names: %s not refused by name: %s" % [want, p])
	RunOptions.use(null)
	run.done("names")
	# address: a link a sharing site added its parameters to starts, the
	# foreign names ignored and said; the same name as an engine argument or
	# on the command line stops; a known name with a bad value in the address
	# stops.
	var link := RunOptions.parse_query("?world=real&world-file=data/w.json&utm_source=feed&fbclid=x1&s=20&t=abc")
	RunOptions.use(link, link.keys())
	p = RunOptions.check()
	if not p.is_empty() or Array(RunOptions.ignored()) != ["utm_source", "fbclid", "s", "t"] or RunOptions.value("world") != "real":
		_fail("address: a shared link's foreign parameters: problems %s, ignored %s, not none and the four said" % [p, RunOptions.ignored()])
	RunOptions.use({"world": "real", "utm_source": "feed"}, ["world"])
	p = RunOptions.check()
	if p.size() != 1 or not p[0].begins_with("--utm_source") or not RunOptions.ignored().is_empty():
		_fail("address: utm_source as an engine argument or on the command line: %s, not refused by name" % [p])
	RunOptions.use({"draw": "far", "utm_source": "feed"}, ["draw", "utm_source"])
	p = RunOptions.check()
	if p.size() != 1 or not p[0].begins_with("draw=far"):
		_fail("address: draw=far in the address: %s, not refused" % [p])
	RunOptions.use(null)
	run.done("address")
	# test_options: the tests' own options are unknown in a normal run and
	# options of a run started by a test.
	RunOptions.use({"out": "x.json", "not-applicable": "a"}, [], false)
	p = RunOptions.check()
	if p.size() != 2:
		_fail("test_options: --out and --not-applicable in a normal run: %s, not both refused" % [p])
	RunOptions.use({"out": "x.json", "not-applicable": "a", "time-limit": "soon"}, [], true)
	p = RunOptions.check()
	if p.size() != 1 or not p[0].begins_with("time-limit=soon"):
		_fail("test_options: in a test run: %s, not only time-limit=soon refused" % [p])
	RunOptions.use(null)
	if not RunOptions.under_test():
		_fail("test_options: this run, started by a test script, is not seen as one")
	run.done("test_options")
	# gone: the options gone with the one loader are no options of the game:
	# on the command line the strict check refuses each by name, as any
	# unknown name; in the address it is ignored and said, as any unknown
	# name (a site's own parameters: address above). In a run started by a
	# test, where the tests' own options are known too (plain-only was one).
	for name: String in GONE_OPTIONS:
		for address: bool in [false, true]:
			RunOptions.use({name: "x"}, [name] if address else [], true)
			p = RunOptions.check()
			if address and (not p.is_empty() or Array(RunOptions.ignored()) != [name]):
				_fail("gone: --%s in the address: problems %s, ignored %s, not ignored and said" % [name, p, RunOptions.ignored()])
			if not address and (p.size() != 1 or p[0] != "--%s: not an option of the game (a misspelling?)" % name):
				_fail("gone: --%s: %s, not refused as no option of the game" % [name, p])
			RunOptions.use(null)
	run.done("gone")
	# lod: `--lod` (all L0, which the Earth does not have) is no option of
	# the game either: refused on the command line as any unknown name.
	for value: String in ["off", "on"]:
		RunOptions.use({"lod": value}, [])
		p = RunOptions.check()
		if p.size() != 1 or p[0] != "--lod: not an option of the game (a misspelling?)":
			_fail("lod: --lod=%s: %s, not refused as no option of the game" % [value, p])
	RunOptions.use(null)
	run.done("lod")
