class_name RunOptions
extends RefCounted
## The game's start options, read one way (docs/HOST.md, Start options).
## Natively the command line after `--`: `--name=value`, `--name`. On the web
## the page's address (`?name=value`, `?name`) and the engine's start
## arguments (the export config's `args`: `--name=value`, `--name`) as one
## query (query()); the same name given both ways with different values is a
## conflict (conflict()). Names are matched whole. A flag is the name alone
## or `name=1` (on), `name=0` (off); any other value, or a number option that
## is not a number, is a problem (problems()): the game refuses to start,
## naming it (main.gd).

## Every start option the game knows, and its kind: "flag" (alone, =1,
## =0), "number", "text". An option given that is not here stops the game at
## the start, naming it (check()). The tests and tools share the command
## line with the game (one process): their own options are listed too.
const KNOWN := {
	# The world and where to start.
	"world": "text", "world-file": "text", "at-lat": "number", "at-lon": "number", "at-cell": "text", "exact-start": "flag",
	"start": "text", "at": "text",
	# Drawing and loading.
	"draw": "number", "rings": "number", "pink": "flag", "hole-checker": "flag", "tint": "flag", "states": "flag", "force-level1": "text",
	"false-colors": "flag", "unknown-ground": "text", "data-version": "text", "v": "text", "build": "text",
	# The 3D Tiles loader (on the web by these names, natively with tiles- before them).
	"rebase-m": "number", "stall-timeout-s": "number", "error-k": "number", "error-hysteresis": "number",
	"tiles-rebase-m": "number", "tiles-stall-timeout-s": "number", "tiles-error-k": "number", "tiles-error-hysteresis": "number",
	# The UI and a host.
	"touch": "flag", "dev-overlay": "flag",
	# Measuring, driving, shots, checks.
	"measure": "flag", "quit": "flag", "drive": "number", "drive-legs": "text", "shot": "text", "view": "text", "above": "flag", "top": "text", "size": "text", "marks": "text",
	"view-timeout": "number", "give-focus-to": "text",
	# The tests' own (game/tests: they read these themselves): "test <kind>",
	# options only of a run started by a test script (under_test()).
	"not-applicable": "test text", "time-limit": "test number", "out": "test text", "shots": "test text", "stats": "test text", "todo": "test text", "digests": "test text",
	"spots": "test text", "spots-only": "test flag", "view-only": "test flag", "route": "test text",
	"ground": "test text", "only": "test text", "draws": "test text", "every": "test number", "n": "test number", "pancake": "test number", "speeds": "test text", "speed": "test number",
	"walk-run": "test text", "past-edge": "test flag", "moves": "test number", "cycles": "test number", "warm-up": "test number", "teleport-every": "test number",
	"mode": "test text", "heading": "test number", "block-point": "test text", "km": "test number", "altitude": "test number", "expect-limit": "test flag",
	"expect-scale": "test flag", "until-switch": "test flag", "measure-switch": "test flag", "min-switches": "test number", "probe-quit-after-drive": "test flag",
	"fixture": "test text", "goto": "test text", "child": "test text",
}

static func hosted(path: String) -> bool:
	return not OS.has_feature("web") and (path.begins_with("https://") or path.begins_with("http://"))


static var _query := ""
static var _read := false
static var _problems := PackedStringArray()


## The page's address query and the engine's start arguments as one query
## string ("?a=1&b=2"), on the web; "" natively.
static func query() -> String:
	if not OS.has_feature("web"):
		return ""
	if not _read:
		_read = true
		_query = str(JavaScriptBridge.eval("window.location.search"))
		var more := PackedStringArray()
		for arg in OS.get_cmdline_user_args():
			if arg.begins_with("--") and arg.length() > 2:
				var name := arg.substr(2).get_slice("=", 0)
				more.append(name + ("=" + arg.substr(3 + name.length()).uri_encode() if arg.contains("=") else ""))
		if not more.is_empty():
			_query += ("&" if _query.begins_with("?") else "?") + "&".join(more)
	return _query


## Every option given: {name: value} ("" for a bare name), the last one of
## a name winning (natively; on the web conflict() refuses two that differ).
static func _all() -> Dictionary:
	if _given is Dictionary:
		return _given
	return parse_query(query()) if OS.has_feature("web") else parse_args(OS.get_cmdline_user_args())


## Options given as a test sets them (use()), else null: the run's own; and
## which of them it says came from the address, and whether it plays a run
## started by a test.
static var _given: Variant = null
static var _given_address: Array = []
static var _given_test := false


## The options read from `given` ({name: value}, "" for a bare name) instead
## of the run's, the problems found so far forgotten; null: the run's again
## (run_options_test). `from_address`: the names that came from the page's
## address; `by_test`: as if the run was started by a test.
static func use(given: Variant, from_address: Array = [], by_test := false) -> void:
	_given = given
	_given_address = from_address
	_given_test = by_test
	_problems = PackedStringArray()
	_ignored = PackedStringArray()


## Command-line arguments as options: `--name=value`, `--name` ("");
## anything not starting with `--` is no option (skipped).
static func parse_args(args: PackedStringArray) -> Dictionary:
	var out := {}
	for arg in args:
		if arg.begins_with("--") and arg.length() > 2:
			var name := arg.substr(2).get_slice("=", 0)
			out[name] = arg.substr(3 + name.length()) if arg.contains("=") else ""
	return out


## An address query (`?a=1&b`) as options, values URL-decoded.
static func parse_query(search: String) -> Dictionary:
	var out := {}
	for part in search.trim_prefix("?").split("&", false):
		var name := part.get_slice("=", 0).uri_decode()
		out[name] = part.substr(part.find("=") + 1).uri_decode() if part.contains("=") else ""
	return out


## Whether option `name` is given (with a value or bare).
static func has(name: String) -> bool:
	return _all().has(name)


## `name`'s value ("" when not given, or given bare).
static func value(name: String) -> String:
	var options := _all()
	if not OS.has_feature("web") and not options.has("world-file") and ProjectSettings.has_setting("worldkit/channel"):
		if name == "world-file":
			return str(ProjectSettings.get_setting("worldkit/channel"))
		if name == "world" and not options.has("world"):
			return "real"
	return str(options.get(name, ""))


## Flag `name`: given bare or `=1` on, `=0` or not given off; any other
## value is a problem.
static func flag(name: String) -> bool:
	var all := _all()
	if not all.has(name):
		return false
	match str(all[name]):
		"", "1":
			return true
		"0":
			return false
	problem("%s=%s: a flag is given alone, =1 or =0" % [name, all[name]])
	return false


## Number option `name`: `default` when not given (or given bare); a value
## that is not a finite number is a problem (and `default` returned).
static func number(name: String, default: float) -> float:
	var text := value(name)
	if text == "":
		return default
	if not text.is_valid_float() or not is_finite(float(text)):
		problem("%s=%s: not a number" % [name, text])
		return default
	return float(text)


## Every option given checked against KNOWN: its name, and its value by
## its kind; the problems found (with those found by the readers so far).
##
## The page's address is not the game's alone (a site that shares a link
## adds its own parameters: utm_source, fbclid, ...): a name the game does
## not know that comes only from the address is ignored, said on one
## console line ("ignored address parameter ..."), never a stop. A known
## name in the address with a bad value still stops the game. The command
## line and a host's engine arguments stay strict.
static func check() -> PackedStringArray:
	var all := _all()
	var test := under_test()
	for name: String in all:
		var kind := str(KNOWN.get(name, ""))
		if kind.begins_with("test "):
			kind = kind.trim_prefix("test ") if test else ""
		match kind:
			"":
				if name in _from_address() and not name in _from_args():
					if not name in _ignored:
						_ignored.append(name)
						print("ignored address parameter %s (not an option of the game)" % name)
				else:
					problem("--%s: not an option of the game (a misspelling?)" % name)
			"flag":
				flag(name)
			"number":
				number(name, 0.0)
	return problems()


## Address parameters ignored by check() (unknown names from the address).
static var _ignored := PackedStringArray()


static func ignored() -> PackedStringArray:
	return _ignored


## Names given in the page's address (the web; a test's use()).
static func _from_address() -> Array:
	if _given is Dictionary:
		return _given_address
	return parse_query(str(JavaScriptBridge.eval("window.location.search"))).keys() if OS.has_feature("web") else []


## Names given as engine arguments or on the command line.
static func _from_args() -> Array:
	if _given is Dictionary:
		return (_given as Dictionary).keys().filter(func(n: String) -> bool: return not n in _given_address)
	return parse_args(OS.get_cmdline_user_args()).keys()


## Whether the run was started by a test (a script or scene of
## res://tests/ on Godot's own command line): the tests' own options are
## options then, and unknown in a normal run.
static func under_test() -> bool:
	if _given is Dictionary:
		return _given_test
	for arg in OS.get_cmdline_args():
		if arg.begins_with("res://tests/"):
			return true
	return false


## A start option refused (main.gd stops the game at the start, naming it).
static func problem(text: String) -> void:
	if not text in _problems:
		_problems.append(text)


## The start options refused so far.
static func problems() -> PackedStringArray:
	return _problems


## On the web: a name given in the address and in the engine's start
## arguments with different values, said; "" when there is none (and
## natively).
static func conflict() -> String:
	if not OS.has_feature("web"):
		return ""
	var address := _pairs(str(JavaScriptBridge.eval("window.location.search")))
	var args := {}
	for arg in OS.get_cmdline_user_args():
		if arg.begins_with("--") and arg.length() > 2:
			var name := arg.substr(2).get_slice("=", 0)
			args[name] = arg.substr(3 + name.length()) if arg.contains("=") else "1"
	for name: String in args:
		if address.has(name) and address[name] != args[name]:
			return "start option %s is given twice with different values: %s in the page address, %s in the engine's start arguments" % [name, address[name], args[name]]
	return ""


static func _pairs(search: String) -> Dictionary:
	var out := {}
	for part in search.trim_prefix("?").split("&", false):
		out[part.get_slice("=", 0).uri_decode()] = part.substr(part.find("=") + 1).uri_decode() if part.contains("=") else "1"
	return out
