extends Node3D
## The game: streams the one world tree's tiles (`--world=real
## --world-file=<the world tree's tileset.json>`; EarthLoader, the one loader
## since PHP-218), every level on the halving grid, around the player, puts a car on its car start with a second
## car (rigid wheels) behind it and the player beside them. WASD, Shift runs, Space jetpack, C drops,
## E and Q step the jetpack's speed up to 1,000 m/s (PlayerController.SPEEDS); F gets into
## the nearest car within reach and out again; in a car W/S drive, A/D steer,
## Space is the handbrake. Click to capture the mouse, Esc to pause. L
## tints the ground and buildings by level (`?tint` or `--tint` starts with it).
## K shows the tile-state map. [ and ] change the draw distance, - and =
## the ring scale (also buttons at the right edge; `?draw=<m>&rings=<scale>`,
## natively `--draw=` and `--rings=`); depth haze closes the view at the
## draw distance.
## On a touch screen (web: the device has touch, or `?touch`; natively
## `--touch`) on-screen controls press the same actions (touch_controls.gd),
## the 2D is laid out for at least 720 px and the mouse is never captured;
## `?touch=0` turns them off.
## With `-- --measure` (on the web `?measure`) it prints its measurements (load per quarter, memory,
## frame time, draw calls, triangles) as one JSON line after loading and
## settling, and with `--quit` quits then. With `-- --drive[=seconds]` (web
## `?drive` or `?drive=seconds`) it gets into the red car as soon as the
## ground is in and drives itself across cell borders at 30 to 40 m/s (the
## build's drive legs, `--drive-legs=<the build's drive.json>`: straight roads over a border), switching cars each
## minute, and prints one `DRIVE {json}` line (lowest height above the
## ground, resets, cell borders crossed).
## With `-- --view=...` or `-- --top=...` and `--shot=<png>` it takes one
## screenshot from an exact camera (a photo's position, heading and field of
## view, or straight down at a rectangle) with a sidecar saying what was
## used and seen, then quits with `--quit` (ViewShot; docs/SHOOTOUTS.md,
## Matched views).
##
## Loading: the level-0 quarters around the start first, then level 1 and
## the far tiles, nearest first; the player and cars go down when the
## level-0 ring is built, while the rest keeps arriving, and the loader keeps
## streaming around the player or the car. Until then an overview camera
## looks at the start and a progress line says what is loading. A car or the
## player that falls 3 m below the lowest point of the last built tile it
## was over (through a hole, off the data: fall_floor) is put back where it
## last stood, once the ground there is built (the loader
## loads around a destination first: `_teleport`); walls along the outer
## edge of the full data stop the cars, and the player too where context
## cells lie beyond (nothing beyond it collides).
##
## Moving origin (docs/TILES3D_LOADER.md): with `--tiles-rebase-m=<m>` the
## loader re-bases when the player or the car is farther than that from the
## scene's origin (one shared value changes; nothing is rebuilt); the player
## and the cars are in WorldLoader.MOVES_WITH_FRAME,
## and the positions this script holds (where the player and the cars last
## stood safely, moves waiting for the ground) move with the frame
## (_frame_changed). Positions given or shown (`--at=`, the position line, the
## car start, drive legs) are in the place's own frame.
## Where on the Earth: WhereIndicator, bottom left (on touch above the stick),
## fed in the place frame each frame (_show_where).
## 2D over the world: GameUI (the one owner of the 2D layer: the base UI, the
## touch controls, the loading panel, player notices and a stop, and its
## extensions, the developer overlay off unless asked for); this script draws
## no 2D itself, it publishes state there (publish_player, notices, loading,
## a stop). A hosting page commands it through HostCommands (docs/HOST.md).

const ENTER_REACH_M := 4.0
## This far below where a fall is measured from (fall_floor: the lowest point
## of the last built tile it was over), a car or the player is put back (m).
const FALL_RESET_M := 3.0
## The meta on a car or the player keeping the last built tile it was over
## (WorldLoader.floor_under; fall_floor).
const FLOOR_META := "fall_floor"
## How long a start (the first, and a held one: a teleport, an Earth
## restart, _hold_at_start) waits for its ground before the place stops,
## saying so (s). The
## ground came in at most 5.2 s at an Earth start and 5.0 s at a restart
## (2026-11-23, earth/ notes, the owner's Mac under load); this is over 20
## times that.
const START_GROUND_S := 120.0
## A player farther than this beyond the data's edge (m; on the Earth the
## world's edge, WorldSource.edge_distance) is put back. Not
## the draw distance (10 km), first tried: with re-basing on the origin
## follows the player out there, and the tiles round the place it is put back
## to were then built some 10 km from the scene's origin, where float32 is
## 1 mm coarse; on the second test place Jolt refused three of their convex
## hulls (2026-11-23, flight_test). 1 km is a second at the top speed.
const OUT_OF_DATA_M := 1000.0

var loader: EarthLoader
var player: PlayerController
var cars: Array[Car] = []
var chase: ChaseCamera
var driving: Car
## The 2D over the world (GameUI) and the host's commands (HostCommands).
var ui: GameUI
var host: HostCommands
## The frame's one reading (_process): {p, speed}, where the player (or the
## car) is and how fast; the UI reads it in the same frame.
var reading := {}
var sun: DirectionalLight3D
var measured := {}
var _frames: PackedFloat32Array = []
var _measure := false
var _quit := false
var _shot := ""
var _drive_s := 0.0
var _drive: Dictionary = {}
## The last drive's report (the DRIVE line), for tests.
var _drive_report: Dictionary = {}
## `--at=x,y,z[,heading]` (web `?at=`): the player held still there.
var _at := PackedFloat32Array()
## Why the loader stopped (WorldLoader.failed), "" while it has not.
var _place_failure := ""
var _overview: Camera3D
## The view the 3D world is drawn in (WorldView): every 3D node of the game is
## in its viewport (add_3d).
var view: WorldView
## The world's environment (sky, haze, light), in the view.
var world_environment: WorldEnvironment
var _marks := {}
var resets := 0
## START_GROUND_S unless a test lowers it.
var start_ground_s := START_GROUND_S
## Why the player was last put back (_guard_player), "" never.
var last_reset := ""


## `node` (3D, or holding a camera) put in the world's view: its cameras draw
## there and see what is in the world (WorldView).
func add_3d(node: Node) -> void:
	view.viewport.add_child(node)


## A notice for the player for GameUI.NOTICE_S (GameUI.notice): why the player
## was put back (`put_back`), why a key does nothing here (`key`).
func show_note(text: String, kind := "key") -> void:
	ui.notice(kind, text)


## Where a put-back returns the player (_guard_player): the last point it
## stood on, or was put at, with something to stand on under it. Set only by
## _set_safe; Vector3.INF until the first.
var _player_safe := Vector3.INF


## `p` (scene frame; `who` says what put the player there) kept as where a
## put-back returns the player, if there is something to stand on under it
## (WorldLoader.top_height from just above it: the ground, a roof, a deck).
## A point with nothing under it (water, a hole, ground not built) is
## refused, with a warning naming it and why: a put-back there drops the
## player into the water, to be put back there again for ever. The last
## point kept stays. True when kept. The one way _player_safe is set.
func _set_safe(p: Vector3, who: String) -> bool:
	if is_nan(loader.top_height(p, p.y + 1.0)):
		push_warning("%s: not kept as where a put-back returns the player: nothing to stand on under %s (%s); a put-back goes to %s" % [who, put_back_where(p), loader.nothing_below(p.x, p.z, p.y + 1.0),
			put_back_where(_player_safe) if _player_safe.is_finite() else "no point yet"])
		return false
	_player_safe = p
	return true
## The touch controls (base UI, in GameUI's `touch` group), null without touch.
var touch: TouchControls
## Moves waiting for the ground at their destination: {target (Vector3),
## apply (Callable)}; the loader loads around each first.
var _teleports: Array = []
## A full reset (_restart_place: an Earth restart) under way.
var _between_places := false
## Full resets done.
var place_teleports := 0
## A full reset has finished: its ground is in, the player and the cars are
## down (tests wait on it).
signal place_ready(tileset: String)
## `--view=` / `--top=` (natively): the matched-camera shot, else null.
var _view: ViewShot


func _ready() -> void:
	# Every start option through RunOptions (one parser: exact names, one
	# rule for flags; a malformed value refused at the start, below).
	_measure = RunOptions.flag("measure")
	_quit = RunOptions.flag("quit")
	_shot = RunOptions.value("shot")
	if RunOptions.has("at"):
		_at = _parse_at(RunOptions.value("at"))
	if RunOptions.has("drive"):
		_drive_s = RunOptions.number("drive", 120.0)
	_view = null if OS.has_feature("web") else ViewShot.from_args(OS.get_cmdline_user_args())
	if _view != null and _view.error != "":
		printerr("VIEW FAILED: " + _view.error)
		get_tree().quit(2)
		return
	if _view != null:
		# No keyboard or mouse input while shooting: a stray key in this
		# window (a detail toggle) must not change the picture.
		ViewShot.hold_input(get_viewport(), true)
		# --shot= is the view's picture: --measure must not write the
		# window's over it.
		_shot = ""
		_view_started_ms = Time.get_ticks_msec()
		_view.stage = "loading the ground round the camera"
		get_tree().create_timer(_view.timeout_s, true, false, true).timeout.connect(_view_timed_out)
	PlayerController.make_inputs()
	ui = GameUI.new()
	add_child(ui)
	view = WorldView.new(ui)
	add_child(view)
	_make_environment()
	print(build_line())
	above = AboveCamera.new(self)
	add_3d(above)
	if _wants_touch():
		_make_touch()
	ui.add_extensions(self)
	host = HostCommands.new(self)
	add_child(host)
	# Every option given checked now (RunOptions.KNOWN: a name the game does
	# not know, or a value not of its kind, refused here, before anything
	# starts).
	RunOptions.check()
	var conflict := RunOptions.conflict()
	if conflict == "" and not RunOptions.problems().is_empty():
		conflict = "start options refused: " + "; ".join(RunOptions.problems())
	if conflict != "":
		printerr("START OPTIONS FAILED: " + conflict)
		_place_failed(conflict)
		if not OS.has_feature("web"):
			get_tree().quit(2)
		return
	ui.set_loading(true, "Loading the world", _loading_counts("the world file"))
	var problem_colour := _read_unknown_ground()
	if problem_colour != "":
		printerr("UNKNOWN GROUND FAILED: " + problem_colour)
		get_tree().quit(2)
		return
	_overview = Camera3D.new()
	_overview.far = 6000.0
	_overview.position = Vector3(0.0, 120.0, 0.0)
	add_3d(_overview)
	_overview.current = true
	_mark("main_ready")
	# The one world (`--world=real --world-file=<the world tree's tileset.json>`;
	# docs/TILES3D_LOADER.md, The Earth): the Earth loader, the one loader
	# (PHP-218: the WHFM place and the --tileset place loader are gone).
	_world = EarthLoader.world_from_run()
	world_file = RunOptions.value("world-file")
	var problem := _read_earth_start()
	if problem != "":
		printerr("EARTH FAILED: %s" % problem)
		_place_failed(problem)
		if not OS.has_feature("web"):
			get_tree().quit(2)
		return
	_make_loader()
	# After the loader exists (before, `--draw=` set a distance on no loader: a
	# script error, and the default stayed).
	_read_distances()
	_apply_distances()
	if _wants_tint():
		loader.set_tint(true)
	if _wants_flag("pink"):
		toggle_pink()
	var started := Time.get_ticks_usec()
	var files := _earth_files()
	if _view != null:
		# The world starts exactly at the camera's point (the loader streams
		# round it; no car start looked for).
		var earth := loader as EarthLoader
		earth.start_lat = float(_view.spec.lat)
		earth.start_lon = float(_view.spec.lon)
		earth.exact_start = true
	var ground_came := [false]
	loader.ground_ready.connect(func() -> void: ground_came[0] = true, CONNECT_ONE_SHOT)
	loader.start(files)
	# The ground at the start within start_ground_s of the start being known,
	# as at a restart (_hold_at_start), or the place stops saying so.
	var since := -1
	while not ground_came[0]:
		if loader._stopped:
			return
		if since < 0 and loader.index.has("car_start"):
			since = Time.get_ticks_msec()
		if since >= 0 and Time.get_ticks_msec() - since > start_ground_s * 1000.0:
			_start_has_no_ground(_player_spot())
			return
		await get_tree().process_frame
	measured.ground_ready_ms = (Time.get_ticks_usec() - started) / 1000.0
	_mark("ground_ready")
	measured.first_ground_ms = loader.first_ground_ms
	_spawn()
	ui.set_loading(false)
	if touch != null:
		ui.show_touch(true)
	# A host asked for the camera from above before the world was in: up
	# there before the first frame with the player (no player view first).
	if above.pending:
		above.enter()
	_overview.queue_free()
	_world_loaded()
	if _view != null:
		await _take_view()
		if _quit:
			return
	if _drive_s > 0.0:
		_start_drive()
	if not _at.is_empty():
		await _hold_at()
	if not loader.is_loaded():
		await loader.loaded
	measured.load_total_ms = (Time.get_ticks_usec() - started) / 1000.0
	_mark("all_loaded")
	if _measure:
		await _settle_and_measure()


## The loader (the Earth loader at the start asked for), in the tree, not started.
func _make_loader() -> void:
	var earth := EarthLoader.new()
	earth.start_lat = _earth_at[0]
	earth.start_lon = _earth_at[1]
	# `--exact-start` (web `?exact-start`): the start exactly at --at-lat and
	# --at-lon, no car start looked for.
	earth.exact_start = _wants_flag("exact-start")
	loader = earth
	earth.false_colors = false_colors
	loader.name = "Loader"
	# Its materials, made with it, in the colour a host or --unknown-ground
	# chose (every loader: the first, a new start).
	loader.set_unknown_ground(unknown_ground)
	loader.failed.connect(_place_failed)
	loader.frame_changed.connect(_frame_changed)
	# SDFGI voxelizes static geometry when it first sees a camera. A player
	# already waiting at the start would otherwise bake a half-loaded place,
	# including on a restart at the same coordinates.
	if ViewShot.CAPTURE.environment.sdfgi_enabled and RenderingServer.get_current_rendering_method() == "forward_plus":
		world_environment.environment.sdfgi_enabled = false
		loader.loaded.connect(func() -> void: world_environment.environment.sdfgi_enabled = true, CONNECT_ONE_SHOT)
	loader.start_cell = _option("start")
	add_3d(loader)


## The world asked for (`--world=real`).
var _world := ""
## Its world file as given (`--world-file=` or `?world-file=`): relative to
## the page on the web.
var world_file := ""
## The camera from above (a host's `camera` command).
var above: AboveCamera
## Where to start on Earth (lat, lon degrees; NAN: the world's first preset).
var _earth_at := PackedFloat64Array([NAN, NAN])


## `--at-lat= --at-lon=` or `--at-cell=16/x/y` for an Earth world; why
## not, or "".
func _read_earth_start() -> String:
	if _world == "":
		return "no world given: --world=real --world-file=<the world tree's tileset.json>"
	if _world != "real":
		return "--world=%s: only --world=real (the world tree; the repeat world is gone, PHP-218)" % _world
	if EarthLoader.world_file_from_run() == "":
		return "--world=real needs --world-file=<the world tree's tileset.json>"
	var lat := _option("at-lat")
	var lon := _option("at-lon")
	var cell := _option("at-cell")
	if cell != "":
		if lat != "" or lon != "":
			return "Choose --at-cell or a latitude and longitude"
		_earth_at = EarthFrame.cell_middle(cell)
		if is_nan(_earth_at[0]):
			return "--at-cell=%s must be a T2 address 16/x/y" % cell
	elif lat != "" or lon != "":
		if not lat.is_valid_float() or not lon.is_valid_float():
			return "--at-lat=%s --at-lon=%s: both must be numbers (degrees)" % [lat, lon]
		_earth_at = PackedFloat64Array([float(lat), float(lon)])
	if not is_nan(_earth_at[0]):
		var problem := EarthFrame.position_problem(_earth_at[0], _earth_at[1])
		if problem != "":
			return "the start: " + problem
	return ""


const HostedFiles = preload("res://scripts/tiles3d/hosted_files.gd")
## Keep one immutable release through restarts and teleports.
var _hosted_pin := {}

func _earth_files() -> WorldFiles:
	var files: WorldFiles
	if RunOptions.hosted(world_file):
		files = HostedFiles.new(_hosted_pin)
	else:
		files = Tiles3DFiles.new("", OS.has_feature("web"))
	files.set_meta("world_kind", _world)
	files.set_meta("world_file", EarthLoader.world_file_at(world_file))
	return files


## A full reset to (lat, lon) in the same Earth world (F2's presets):
## _restart_place with a new Earth loader started there.
## With `exact`, the start is the point itself, 300 m up until its ground is
## in (as `--exact-start`; a host's go_to a point), not the start near it.
func earth_restart(lat: float, lon: float, exact := false) -> void:
	if loader == null:
		return
	await _restart_place("earth start at %.6f, %.6f" % [lat, lon], "%s:%.6f,%.6f" % [_world, lat, lon], func() -> void:
		_earth_at = PackedFloat64Array([lat, lon])
		_make_loader()
		if exact:
			(loader as EarthLoader).exact_start = true
		_apply_distances()
		if pink:
			_apply_pink()
		loader.start(_earth_files()))


## A re-base carried the scene by `carry` (the switch's map: a shift in a
## place; with an Earth frame also its east-west scale): the positions held
## here are carried too (the player, the cars and the chase camera moved
## themselves: WorldLoader.MOVES_WITH_FRAME), and the loader's `sources`,
## which are this script's alone (one per move waiting for the ground), are
## made again from the moves.
func _frame_changed(carry: Callable) -> void:
	if _player_safe.is_finite():
		_player_safe = carry.call(_player_safe)
	loader.sources.clear()
	for move: Dictionary in _teleports:
		move.target = carry.call(move.target)
		move.at = Vector2(move.target.x, move.target.z)
		loader.sources.append(move.at)
	# The drive test's legs (EarthLoader.load_drive_legs: in the frame).
	for leg: Dictionary in loader.index.get("drive_legs", []):
		var f: Vector3 = carry.call(Vector3(float(leg.from[0]), 0.0, float(leg.from[1])))
		leg.from = [f.x, f.z]
	if not is_nan(_held_source.x):
		var c: Vector3 = carry.call(Vector3(_held_source.x, 0.0, _held_source.y))
		_held_source = Vector2(c.x, c.z)
		loader.sources.append(_held_source)


## A full reset to another start (F2, a host's go_to): everything of the
## place now goes (its loader with every tile, the cars, the chase camera, the
## player), then `begin` makes and starts the new loader. As soon as that
## loader knows its start, a new player is put there and held (no physics,
## its own camera current: the real scene comes in around it) until there is
## ground under it to stand on; then the cars are parked and the player let
## go. No other camera is current at any frame: the old player's camera stays
## current until the new player's takes over. If the new place stops before
## its start is known, the old player stays held where it was, the reason
## shown. Nothing of the place left behind carries over.
func _restart_place(what: String, arrived: String, begin: Callable) -> void:
	if _between_places or player == null or _place_failure != "":
		return
	_between_places = true
	print(what)
	# Nothing said of the place now carries over: a notice (a put-back names
	# a position there); the UI's lines of the place stop while there is no
	# player (no reading).
	ui.clear_notice()
	reading = {}
	_jet_step_seen = -1.0
	# The old loader stops now (it is freed at the end of this frame and must
	# not ask for the player in between).
	loader.focus_of = Callable()
	loader.set_process(false)
	loader.set_physics_process(false)
	var old := player
	player = null
	old.set_physics_process(false)
	old.velocity = Vector3.ZERO
	# From above the view stays above (AboveCamera.on_new_world frames the
	# new place once the player is down).
	if not above.active:
		old.get_camera().current = true
	driving = null
	_drive = {}
	_teleports.clear()
	for car in cars:
		car.queue_free()
	cars = []
	chase.queue_free()
	chase = null
	loader.queue_free()
	loader = null
	ui.set_loading(true, "Loading", _loading_counts("the new start"))
	await get_tree().process_frame
	begin.call()
	var held := await _hold_at_start(old)
	if held == null:
		return
	_spawn(held)
	ui.set_loading(false)
	above.on_new_world()
	place_teleports += 1
	_between_places = false
	place_ready.emit(arrived)
	_world_loaded()


## The new loader's start, once known: a new player there, held (physics
## off, its camera current, the old player freed), returned once the ground
## under it is built, what is under each car's spot is known (_ground_known:
## the cars are parked on it next, _park_cars) and, as at the first start,
## the loader's ground is ready (ground_ready: the level-0 ring round the
## start built and the car start checked, WorldLoader._start_problem; the
## loader follows the player only after this, _spawn, so the check never
## reads a focus moved off the start); null if the place stopped first.
## Any of these not there within start_ground_s of the start being known
## stops the place, naming the position (the loader's failure rule: the
## reason shown, logged as an error), and null is returned.
func _hold_at_start(old: PlayerController) -> PlayerController:
	while not loader.index.has("car_start") and not loader._stopped:
		await get_tree().process_frame
	if loader._stopped:
		return null
	var spot := _player_spot()
	var held := PlayerController.new()
	held.name = "Player"
	held.add_to_group(WorldLoader.MOVES_WITH_FRAME)
	held.set_physics_process(false)
	add_3d(held)
	JetVisual.attach(held)
	held.global_position = spot
	var fw: Array = loader.index.car_start.forward
	held.camera_rig.rotation.y = atan2(-float(fw[0]), -float(fw[2]))
	if not above.active:
		held.get_camera().current = true
	held.camera_rig.set_input_enabled(true)
	old.queue_free()
	var since := Time.get_ticks_msec()
	start_moved = ""
	var searched := false
	_held_source = Vector2(NAN, NAN)
	while not loader._stopped:
		var stands := not is_nan(_ground_under(held.global_position))
		if stands and _car_spots().all(_ground_known) and loader.ground_ready_ms > 0.0:
			if not is_nan(_held_source.x):
				loader.sources.erase(_held_source)
				_held_source = Vector2(NAN, NAN)
			return held
		# A start exactly at a point (a host's go_to) with no ground there
		# (water, or nothing to stand on), once the ground round it is
		# built: the nearest ground within that ring, else the world's start
		# nearest the point (start_moved says which); a point of a host's
		# must not stop the game.
		var at := Vector2(held.global_position.x, held.global_position.z)
		var earth := loader as EarthLoader
		# Only in a cell with tiles (a host's go_to refuses a point in one
		# without; a start there has no ground and stops, as any start).
		var cell := earth.frame.cell_of(at.x, at.y) if earth != null and earth.frame != null else Vector2i(-1, -1)
		if not stands and not searched and earth != null and earth.exact_start and earth.source.cell_kind(cell.x, cell.y) == "full" and loader.ring_ready(at):
			searched = true
			var near := _nearest_ground(held.global_position, loader.ring_of(1))
			if near.is_finite():
				start_moved = "no ground at the point (water, or nothing to stand on): put on the nearest ground, %.0f m away" % Vector2(near.x - at.x, near.z - at.y).length()
				held.global_position = near
				continue
			var ll := loader.lat_lon_at(held.global_position)
			var s: Dictionary = earth.source.start_near(ll.lat, ll.lon)
			var xz := earth.frame.to_frame(float(s.lat), float(s.lon))
			start_moved = "no ground within %.0f m of the point: put at the world's start nearest it (%s)" % [loader.ring_of(1), s.get("name", "")]
			held.global_position = Vector3(xz.x, float(s.height), xz.y)
			_held_source = xz
			loader.sources.append(xz)
			since = Time.get_ticks_msec()
		if Time.get_ticks_msec() - since > start_ground_s * 1000.0:
			var unknown := _car_spots().filter(func(p: Vector3) -> bool: return not _ground_known(p))
			if not stands:
				_start_has_no_ground(held.global_position)
			elif not unknown.is_empty():
				_start_has_no_ground(unknown[0], "a car's spot")
			else:
				_start_has_no_ground(held.global_position, "part of the ring round the player (its level-0 tiles not all built)")
			return null
		await get_tree().process_frame
	return null


## A held start's own streaming source (scene x, z; NAN none): the world's
## start it was moved to (_hold_at_start); carried by a re-base
## (_frame_changed) as the waiting moves' sources are.
var _held_source := Vector2(NAN, NAN)
## Why the last start was not where it was asked for ("" when it was):
## _hold_at_start, a host's go_to reply.
var start_moved := ""


## The nearest point with ground to `p` within `radius` (m), on the ground;
## Vector3.INF when there is none (looked for on rings 4 m apart, 32 points
## each).
func _nearest_ground(p: Vector3, radius: float) -> Vector3:
	var r := 4.0
	while r <= radius:
		for k in 32:
			var a := TAU * k / 32.0
			var q := p + Vector3(cos(a), 0.0, sin(a)) * r
			var g := _ground_under(q)
			if not is_nan(g):
				return Vector3(q.x, g + 0.05, q.z)
		r += 4.0
	return Vector3.INF


## The place stopped because the start at scene position `p` (`who`: the
## player's, or a car's spot) got no ground within start_ground_s (the
## loader's failure rule: shown, logged as an error), naming the position.
func _start_has_no_ground(p: Vector3, who := "the player") -> void:
	var place := loader.to_place(p)
	var ll := loader.lat_lon_at(p)
	loader._refuse("the start has no ground: none built under %s at (%.2f, %.2f, %.2f) (m, the loader's place frame; %.6f, %.6f) %.1f s after the start was known" % [who, place.x, place.y, place.z, ll.lat, ll.lon, start_ground_s])


## The ground's height under `p` (NAN where none is built), looked for from
## well above it.
func _ground_under(p: Vector3) -> float:
	return loader.ground_height(p, maxf(200.0, p.y + 50.0))


## Whether what is under scene position `p` is known: ground (_ground_under
## hits it; only built level 0 collides: WorldLoader.solid_at), or none
## there for certain (water, nothing under built level 0, outside the data:
## WorldLoader.nothing_below); not while its level 0 is not built.
func _ground_known(p: Vector3) -> bool:
	return not is_nan(_ground_under(p)) or loader.nothing_below(p.x, p.z) != "not built"


## Where the player goes at the start: beside the car start (3.5 m to its
## left, 3 m back), at the start's height (the ground there may not be in).
func _player_spot() -> Vector3:
	var start: Dictionary = loader.index.car_start
	var at := loader.to_scene(Vector3(start.position[0], start.position[1], start.position[2]))
	var forward := Vector3(start.forward[0], start.forward[1], start.forward[2]).normalized()
	var basis := Basis.looking_at(forward, Vector3.UP)
	return at + basis.x * -3.5 - forward * 3.0


## `--at=x,y,z[,heading]` (web `?at=x,y,z,heading`): once the ground is in,
## the player is held still at x, y, z (metres, as the debug text's position
## line), hovering if y is in the air, the camera turned to the heading
## (degrees clockwise from north) and looking 20 degrees down; streaming
## follows. For measuring and looking at one spot (the 2026-11-12 shadow at
## -50.4,24.9,516.6,330).
static func _parse_at(text: String) -> PackedFloat32Array:
	var parts := text.split(",")
	if parts.size() < 3 or parts.size() > 5 or not Array(parts).all(func(v: String) -> bool: return v.is_valid_float()):
		RunOptions.problem("at=%s: not x,y,z[,heading[,down]] (numbers)" % text)
		return PackedFloat32Array()
	return PackedFloat32Array(Array(parts).map(func(v: String) -> float: return float(v)))


func _hold_at() -> void:
	var at := loader.to_scene(Vector3(_at[0], _at[1], _at[2]))
	player.set_physics_process(false)
	player.velocity = Vector3.ZERO
	player.global_position = at
	if _at.size() > 3:
		player.camera_rig.rotation.y = -deg_to_rad(_at[3])
	player.camera_rig.spring_arm.rotation.x = deg_to_rad(-(_at[4] if _at.size() > 4 else 20.0))
	while not loader.ring_ready(Vector2(player.global_position.x, player.global_position.z)) or not loader.level1_ready(Vector2(player.global_position.x, player.global_position.z)):
		await get_tree().process_frame
	_mark("at_ready")


## The matched-camera shot (ViewShot): the player hidden and held (no cars
## yet: _spawn), the loader streaming round the camera's point; once level 0
## and 1 are in there and nothing wanted is still loading for 30 frames in a row,
## the image and its sidecar are saved. One time limit covers the whole
## shot from the start of loading (`--view-timeout=`, _view_timed_out).
## Exit codes with `--quit`: 0 saved; 2 a bad request (_ready); 3 failed or
## timed out (a picture saved by then is kept, its sidecar's `failure` says
## why); 4 saved, but the point streamed round (the camera's; from above,
## `--above`, the point looked at) is outside the place's data, so the
## picture shows little or none of it (`failure` says so). Without
## `--quit` the game goes on: the player and the cars come back.
func _take_view() -> void:
	# Timed out before the ground was in (and no --quit): the game simply
	# starts, the player and the cars untouched.
	if _view.done:
		return
	var xz := _view.xz_in(loader)
	player.set_enabled(false)
	# Held above the camera's point: the loader streams round it.
	player.global_position = Vector3(xz.x, 500.0, xz.y)
	_view.stage = "waiting for levels 0 and 1 round the camera"
	while not (loader.ring_ready(xz) and loader.level1_ready(xz)):
		await get_tree().process_frame
		if _view.done:
			return
	var error := ""
	# From above (`--above`): round the point looked at, as the game streams
	# there (_focus): where the look meets the ground loaded so far (all that
	# is wanted round the camera built first), again on the ground loaded
	# round that point, until it stays within VIEW_FOCUS_M. The ground is
	# solid only near where the loader streams round: where the look meets
	# none, the loader moves along the look's track a level-1 ring
	# (ring_of(1)) at a time, out to the draw distance.
	var camera_xz := xz
	var tries := 0
	while _view.above and error == "":
		_view.stage = "waiting for loading round %s to settle (from above)" % xz
		var calm := 0
		while calm < VIEW_CALM_FRAMES:
			await get_tree().process_frame
			if _view.done:
				return
			calm = calm + 1 if loader.is_settled() else 0
		var at := _view.focus_xz(loader)
		if not at.is_finite():
			at = xz + _view.look_track() * loader.ring_of(1)
			if at.distance_to(camera_xz) > loader.draw_m:
				error = "--above: the look meets no ground within the draw distance (%s m) of the camera" % loader.draw_m
		elif at.distance_to(xz) <= VIEW_FOCUS_M:
			break
		elif tries == VIEW_FOCUS_TRIES:
			error = "--above: the point looked at still moved %.2f m after %d loads round it" % [at.distance_to(xz), tries]
		else:
			tries += 1
		if error == "":
			xz = at
			player.global_position = Vector3(xz.x, 500.0, xz.y)
			_view.stage = "waiting for levels 0 and 1 round %s (from above)" % xz
			while not (loader.ring_ready(xz) and loader.level1_ready(xz)):
				await get_tree().process_frame
				if _view.done:
					return
	if error == "":
		error = _view.build(self, loader, sun)
	var code := 3
	var failure := ""
	if error == "":
		player.global_position = Vector3(xz.x, _view.world_position.y, xz.y)
		var environment := _view.camera.environment
		var bake := environment.sdfgi_enabled
		environment.sdfgi_enabled = false
		if not loader.is_loaded():
			_view.stage = "waiting for the first load to finish"
			await loader.loaded
			if _view.done:
				return
		_view.stage = "waiting for loading round the camera to settle"
		var calm := 0
		while calm < VIEW_CALM_FRAMES:
			# The shot has its own GI history. Start the bake on the first
			# settled draw, restart it if more tiles arrive, and count actual
			# draws so the indirect lighting has time to converge.
			var settled := loader.is_settled()
			environment.sdfgi_enabled = bake and settled
			await RenderingServer.frame_post_draw
			if _view.done:
				return
			calm = calm + 1 if settled and loader.is_settled() else 0
		if _view.outside_data(loader, xz):
			failure = "the point streamed round (the camera's; from above the point looked at) is outside every cell of the place's data: the picture shows little or none of it"
		error = _view.save(loader, _view_excluded(), _view_extra(true, failure))
		# The flag mode (`--pink`): any flag pixel fails the shot, by its count.
		if error == "" and failure == "" and _view.flagged != "":
			failure = _view.flagged
		code = 0 if error == "" and failure == "" else 4 if error == "" and _view.flagged == "" else 3
	_view.done = true
	if error != "" or failure != "":
		printerr("VIEW FAILED: " + (error if error != "" else failure + " (picture and sidecar saved: %s)" % _view.shot_path))
	else:
		print("VIEW %s" % _view.shot_path)
	if _quit:
		get_tree().quit(code)
	else:
		_end_view()


## The one time limit over a view shot has run out: the picture and its
## sidecar are saved as they are if the camera exists by then, the failure
## printed; exit 3 with `--quit`.
func _view_timed_out() -> void:
	if _view == null or _view.done:
		return
	_view.done = true
	var why := "timed out after %s s while %s" % [_view.timeout_s, _view.stage]
	if _view.viewport != null:
		var error := _view.save(loader, _view_excluded(), _view_extra(false, why))
		why += " (picture and sidecar saved as they were: %s)" % _view.shot_path if error == "" else "; and %s" % error
	printerr("VIEW FAILED: " + why)
	if _quit:
		get_tree().quit(3)
	elif player != null:
		_end_view()
	else:
		# Timed out before the ground was in: the game simply starts, and
		# takes input again.
		ViewShot.hold_input(get_viewport(), false)


func _view_excluded() -> Array[RID]:
	var excluded: Array[RID] = [player.get_rid()]
	for car in cars:
		excluded.append_array(car.rids())
	return excluded


func _view_extra(settled: bool, failure: String) -> Dictionary:
	var extra := {
		"build": build_line(), "game_commit": project_commit(), "args": Array(OS.get_cmdline_user_args()),
		"settled": settled, "waited_s": (Time.get_ticks_msec() - _view_started_ms) / 1000.0, "timeout_s": _view.timeout_s,
	}
	if failure != "":
		extra.failure = failure
	return extra


## Back to the game after a view shot without `--quit`: the view's viewport
## freed; the player on the ground under the camera's point (in the air
## there over water, and then not where a put-back returns it: _set_safe);
## the cars parked at the car start once the ground there is in (it was not
## loaded for the shot: the loader started round the camera; _spawn made
## no cars).
func _end_view() -> void:
	ViewShot.hold_input(get_viewport(), false)
	if _view.viewport != null:
		_view.viewport.queue_free()
	var start: Array = loader.index.car_start.position
	_teleport(loader.to_scene(Vector3(start[0], start[1], start[2])), func(_target: Vector3) -> void: _park_cars())
	var p := player.global_position
	var ground := loader.ground_height(p, 5000.0)
	if not is_nan(ground):
		p.y = ground + 0.05
	player.global_position = p
	_set_safe(p, "back from the view shot")
	player.set_enabled(true)
	player.get_camera().current = true


## Frames in a row with nothing wanted still loading before a view is shot.
const VIEW_CALM_FRAMES := 30
## From above: the point looked at found again on the ground loaded round it
## at most this many times, until it moves less than VIEW_FOCUS_M (m).
const VIEW_FOCUS_TRIES := 4
const VIEW_FOCUS_M := 0.05
var _view_started_ms := 0


## A load milestone: on the web printed with the page's clock
## (performance.now(), ms since the page started loading).
func _mark(name: String) -> void:
	var page := -1.0
	if OS.has_feature("web"):
		page = float(JavaScriptBridge.eval("performance.now()"))
	_marks[name] = {"engine_ms": Time.get_ticks_msec(), "page_ms": snappedf(page, 1.0)}
	if OS.has_feature("web"):
		print("LOAD %s page_ms=%d engine_ms=%d" % [name, page, Time.get_ticks_msec()])


## The mode the indicator and the host are told: "car"; "held" (held still:
## put back until the ground there is in, _guard_player; under the camera
## from above; waiting for a new world's ground; or let go so recently that
## it has not touched anything yet, LET_GO_TICKS); else
## PlayerController.mode() (walk, run, jetpack, flight).
func mode_now() -> String:
	if above.active or _between_places:
		return "held"
	if driving != null:
		return "car"
	if player.get_meta("resetting", false) or not player.is_physics_processing() or landing:
		return "held"
	return player.mode()


## Let go (a start, a move to the pin, a put-back),
## the player is put a few centimetres over the ground and has touched no
## floor yet: PlayerController.mode() would say airborne. Until it touches
## one, or LANDING_TICKS have passed (let go in the air), mode_now says held.
const LANDING_TICKS := 60
var landing := false
var _let_go_tick := -100


## The player let go now (landing until it touches the floor).
func _let_go() -> void:
	_let_go_tick = Engine.get_physics_frames()
	landing = true


## Where scene position `p` is, for a note that stays on screen a while
## (show_note, GameUI.NOTICE_S): its latitude and longitude (the frame moves
## with a re-base, the Earth does not).
func put_back_where(p: Vector3) -> String:
	var ll := loader.lat_lon_at(p)
	return WhereIndicator.lat_lon_text(ll.lat, ll.lon)


## A car in the player's words: by its colour.
static func car_words(car: Node) -> String:
	return "the red car" if car is RaycastCar else "the blue car" if car is WheeledCar else "a car"


## Publishes where the player (or the car being driven) is (GameUI.
## publish_player): in the place frame (WorldLoader.lat_lon_at), so a re-base
## changes nothing it says. `p` and `speed` are the frame's one reading
## (_process): every line the UI draws says the same numbers.
func _show_where(p: Vector3, speed: float) -> void:
	var ll := loader.lat_lon_at(p)
	var mode := mode_now()
	ui.publish_player({"lat": ll.lat, "lon": ll.lon, "height": loader.to_place(p).y, "speed": speed, "mode_text": "above" if above.active else mode,
		"mode": "car" if driving != null else ("held" if mode == "held" else player.mode()), "vehicle": car_words(driving) if driving != null else "",
		"heading": _heading_now(), "jetpack_mps": player.jetpack_speed_mps()})


## Where the view looks from (view_point, ViewLinks.report), published for
## the developer overlay's link button every VIEW_EVERY_S ({} where there is none: not a real world,
## no player yet, the game stopped).
const VIEW_EVERY_S := 0.25
var _since_view := VIEW_EVERY_S


func _publish_view(delta: float) -> void:
	# The view line every frame: a shot of the frame says that frame's camera.
	ui.publish_view_line(view_line())
	ViewLinks.offer_step(_offer, ViewLinks.site_for(view_kind()), delta)
	_since_view += delta
	if _since_view < VIEW_EVERY_S:
		return
	_since_view = 0.0
	var r := view_report()
	ui.publish_view({} if r.has("error") else r)


## The view line now (ViewLinks.shot_line; the where indicator draws it), in
## every mode and world; where the camera is not known (no world yet, a shot,
## the game stopped) it says why instead (view_point's reason). The world file
## under the scratch folder as `$WK_SCRATCH/...` (ViewLinks.shell_path, the
## game's own WK_SCRATCH, read each frame: a game started without
## paths.local.sh sourced writes the path whole).
func view_line() -> String:
	var vp := view_point()
	if vp.has("error"):
		return "no camera: %s" % vp.error
	var world := ViewLinks.shell_path(EarthLoader.world_file_from_run(), OS.get_environment("WK_SCRATCH"))
	return ViewLinks.shot_line(vp.viewpoint, Vector2i(view.viewport.size), drawing_args(), world)


## The start options that change what the view draws, as the shot tool's
## own options, only as given: `--force-level1=`, `--false-colors` and `--unknown-ground=`. The
## draw distance, the ring scale, the tint and the hole view have no argument
## the shot tool takes (ViewShot refuses `--draw=` and `--rings=` off the
## profile; `--pink` is its flag mode), so the view line leaves them out.
func drawing_args() -> PackedStringArray:
	var out := PackedStringArray()
	if false_colors:
		out.append("--false-colors")
	if RunOptions.value("force-level1") != "":
		out.append("--force-level1=" + RunOptions.value("force-level1"))
	if _ground_override != "":
		out.append("--unknown-ground=" + _ground_override)
	return out


## The compare link offered now (ViewLinks.offer_step, every frame): {offered,
## pending, held_s}.
var _offer := {"offered": "", "pending": "", "held_s": 0.0}


## What the view is now, for the link it offers (ViewLinks.site_for): "above"
## (the camera from above), "car", "air" (the player off the floor:
## PlayerController.mode jetpack or flight), "ground" (walking or running on
## the floor); "" with no real viewpoint, or the player held (put back,
## landing, between places: the offer stays as it was).
func view_kind() -> String:
	if ViewLinks.world_problem(_world) != "" or player == null or _place_failure != "":
		return ""
	if above.active:
		return "above"
	match mode_now():
		"car":
			return "car"
		"jetpack", "flight":
			return "air"
		"walk", "run":
			return "ground"
	return ""


## ViewLinks.report of the viewpoint now with the link the UI offers
## (`offered`: street_view or google_earth), or {error}.
func view_report() -> Dictionary:
	var vp := view_point()
	if vp.has("error"):
		return vp
	return ViewLinks.report(vp.viewpoint).merged({"offered": _offer.offered})


## The heading now (degrees clockwise from north): the car's driven, else
## the camera's on foot.
func _heading_now() -> float:
	return ViewLinks.heading_of(-(driving.body.global_transform.basis.z if driving != null else player.camera_rig.global_transform.basis.z))


## Where the view looks from now, as a real-world viewpoint (ViewLinks: its
## fields), from the camera drawing the world's view: its own position and
## look (on foot and in a car the camera's, not the player's or the car's),
## from above also the point it looks at and its distance. {viewpoint} or
## {error}: only in a real world (ViewLinks.world_problem), with the player
## down and the game going.
func view_point() -> Dictionary:
	var why := ViewLinks.world_problem(_world)
	if why == "" and _place_failure != "":
		why = "the game stopped: %s" % _place_failure
	if why == "" and (player == null or _between_places or loader == null):
		why = "no world yet: the viewpoint is known once the player is down (the world event)"
	if why != "":
		return {"error": why}
	var camera := view.viewport.get_camera_3d()
	var kind := ""
	var look_m := 0.0
	if above.active and camera == above.camera:
		kind = "above"
		look_m = above.distance
	elif driving != null and chase != null and camera == chase.camera:
		kind = "car"
	elif camera == player.get_camera():
		kind = "player"
	else:
		return {"error": "the world is drawn by no camera of the player's now (a shot, or a start under way)"}
	var xf := camera.global_transform
	var forward := -xf.basis.z.normalized()
	var at := xf.origin + forward * look_m
	var ll := loader.lat_lon_at(xf.origin)
	var at_ll := loader.lat_lon_at(at)
	var ground := loader.ground_height(xf.origin, xf.origin.y)
	var size := Vector2(view.viewport.size)
	return {"viewpoint": {"camera": kind, "lat": ll.lat, "lon": ll.lon, "height": loader.to_place(xf.origin).y,
		"above_ground": null if is_nan(ground) else xf.origin.y - ground,
		"heading": ViewLinks.heading_of(forward), "pitch": ViewLinks.pitch_of(forward),
		"fov": camera.fov, "hfov": ViewLinks.hfov_of(camera.fov, size.x / maxf(size.y, 1.0)),
		"look_at": {"lat": at_ll.lat, "lon": at_ll.lon, "height": loader.to_place(at).y, "distance": look_m}}}


## The speed now (m/s, never negative): of the car being driven, else of the
## player. The indicator and the debug text's car line both say this one.
func _speed_now() -> float:
	return driving.body.linear_velocity.length() if driving != null else player.velocity.length()


## The loader stopped (WorldLoader.failed: a refused start, or a level-0
## tile that will not come, while loading or later): the cars and the player held where
## they are, so nothing drives onto missing ground, and the reason shown
## over the game until it is closed (owner, 2026-11-21: these fail loudly).
func _place_failed(why: String) -> void:
	_place_failure = why
	for car in cars:
		var bodies: Array = [car.body]
		bodies.append_array(car.get("wheels") if car.get("wheels") != null else [])
		for body: RigidBody3D in bodies:
			body.linear_velocity = Vector3.ZERO
			body.angular_velocity = Vector3.ZERO
			body.freeze = true
	if player != null:
		player.set_enabled(false)
	ui.stop(why)


## What the game waits for while it loads ground (the loading panel and the
## host's `loading` events): {waiting_for, quarters_built, quarters_needed,
## files_arrived, files_queued}.
func _loading_counts(waiting_for: String) -> Dictionary:
	var out := {"waiting_for": waiting_for, "quarters_built": 0, "quarters_needed": 0, "files_arrived": 0, "files_queued": 0}
	if loader == null or loader.files == null or loader.index.is_empty():
		return out
	for q: Dictionary in loader.quarters:
		if q.dist < loader.ring_of(1):
			out.quarters_needed += 1
			out.quarters_built += 1 if q.l0.state == "built" else 0
	out.files_arrived = loader.files.arrived
	out.files_queued = loader.files.queued
	return out


func _show_progress() -> void:
	if _place_failure != "":
		return
	var files := loader.files
	if loader.index.is_empty() or files == null:
		ui.set_loading(true, "Loading", _loading_counts("the world's start"))
		return
	var counts := _loading_counts("the ground round the start: level-0 quarters")
	# The player's words: what loads and a count that moves (the tile
	# detail is the developer overlay's and the host's loading events').
	var text := "Loading the world\n%d of %d pieces of ground" % [counts.quarters_built, counts.quarters_needed] if counts.quarters_needed > 0 else "Loading the world"
	ui.set_loading(true, text, counts)
	# With the camera from above asked for, that camera looks at the start
	# (never another camera first).
	if above.pending:
		var at: Array = loader.index.car_start.position
		above.preview(loader.to_scene(Vector3(at[0], at[1], at[2])))
		return
	# Once the start is known, look at it from above, south of it (the
	# first start only: a teleport keeps the player's own camera).
	if is_instance_valid(_overview) and _overview.position.z == 0.0:
		var start: Array = loader.index.car_start.position
		var center := Vector3(start[0], start[1], start[2])
		_overview.position = center + Vector3(0.0, 180.0, 300.0)
		_overview.look_at(center, Vector3.UP)


## The game's look: the base look (ViewShot.CAPTURE, the one statement of
## it, which every view shot is drawn by too), and on top only the
## player's own: the web build's lower light (the Compatibility renderer
## comes out much brighter with the same light). A change to the base look changes
## CAPTURE under a new profile name (docs/SHOOTOUTS.md 6.5).
func _make_environment() -> void:
	var environment := ViewShot.capture_environment()
	if OS.has_feature("web"):
		environment.ambient_light_energy = 0.35
	world_environment = WorldEnvironment.new()
	world_environment.environment = environment
	add_3d(world_environment)
	# The world's 3D view: the base look's anti-aliasing, TAA, scale and
	# debanding (not the project's: one statement, CAPTURE.viewport).
	for key: String in ViewShot.CAPTURE.viewport:
		view.viewport.set(key, ViewShot.CAPTURE.viewport[key])
	sun = ViewShot.capture_sun()
	if OS.has_feature("web"):
		sun.light_energy = 0.5
	add_3d(sun)


## The runtime distances (WorldLoader.draw_m, ring_scale) from `?draw=<m>`
## and `?rings=<scale>` (natively `--draw=` and `--rings=`).
func _read_distances() -> void:
	var draw := RunOptions.number("draw", NAN)
	var rings := RunOptions.number("rings", NAN)
	if not is_nan(draw):
		loader.draw_m = clampf(draw, WorldLoader.DRAW_MIN_M, WorldLoader.DRAW_MAX_M)
	if not is_nan(rings):
		loader.ring_scale = clampf(rings, 0.25, 4.0)


## Changes the draw distance or the ring scale by a factor (keys [ ] - =
## and the buttons at the right edge).
func change_distance(draw_factor: float, ring_factor: float) -> void:
	loader.draw_m = clampf(loader.draw_m * draw_factor, WorldLoader.DRAW_MIN_M, WorldLoader.DRAW_MAX_M)
	loader.ring_scale = clampf(loader.ring_scale * ring_factor, 0.25, 4.0)
	_apply_distances()


## The draw distance's haze and far plane on the cameras; see apply_haze.
func _apply_distances() -> void:
	apply_haze(world_environment.environment, loader.draw_m)
	if pink:
		_apply_pink()
	var far := loader.draw_m + 1000.0
	# Untyped first: the overview camera is freed once the ground is in, and a
	# freed object in a typed loop variable is an error each time.
	for camera: Variant in [_overview, player.get_camera() if player != null else null, chase.camera if chase != null and chase.camera != null else null]:
		if camera != null and is_instance_valid(camera):
			(camera as Camera3D).far = far
	loader._dirty = true


## Depth haze in the horizon's colour on `environment`, full at `draw_m`,
## so the view closes where loading stops, without touching its other
## settings (the fly-out test uses it too). It builds from the camera on
## (amount smoothstep(0, draw_m, d) ^ HAZE_CURVE: 1 % at a twentieth of the
## draw distance, 22 % at 0.3, 50 % at half) rather than from half the draw
## distance: from 150 m up the sea between half the draw distance and the
## horizon is a few pixels high, so a haze that started there met the sky in
## a hard line (2026-11-12). The sky's ground below the horizon, seen past
## the camera's far plane, takes the same colour: the sky's default ground
## showed there as a dark grey band.
const HAZE_CURVE := 1.0


static func apply_haze(environment: Environment, draw_m: float) -> void:
	environment.fog_enabled = true
	environment.fog_mode = Environment.FOG_MODE_DEPTH
	environment.fog_density = 1.0
	environment.fog_depth_begin = 0.0
	environment.fog_depth_end = draw_m
	environment.fog_depth_curve = HAZE_CURVE
	environment.fog_sky_affect = 0.0
	if environment.sky != null and environment.sky.sky_material is ProceduralSkyMaterial:
		var sky_material := environment.sky.sky_material as ProceduralSkyMaterial
		environment.fog_light_color = sky_material.sky_horizon_color
		sky_material.ground_horizon_color = sky_material.sky_horizon_color
		sky_material.ground_bottom_color = sky_material.sky_horizon_color


## Moves something once the ground at `target` (scene frame) is built: the
## loader loads around the target first (a second streaming source), and
## `apply(target)` runs when its level-0 ring is in; until then `hold(target)`
## runs each tick (keep the thing still). Immediately if it is in already. The
## target moves with a re-base (_frame_changed), so both get it as it is then.
func _teleport(target: Vector3, apply: Callable, hold := Callable()) -> void:
	var at := Vector2(target.x, target.z)
	if loader.ring_ready(at):
		apply.call(target)
		return
	loader.sources.append(at)
	_teleports.append({"at": at, "target": target, "apply": apply, "hold": hold})


func _run_teleports() -> void:
	for move: Dictionary in _teleports.duplicate():
		if loader.ring_ready(move.at):
			_teleports.erase(move)
			loader.sources.erase(move.at)
			move.apply.call(move.target)
		elif (move.hold as Callable).is_valid():
			move.hold.call(move.target)


## The cars at the car start and the player beside it: `held` (a player
## already there, held until its ground and the cars' came: _restart_place)
## is let go on that ground; without it a new player is made (the first
## start, after ground_ready: the level-0 ring round the car start). Before
## a view shot no cars: the loader loads round the camera, not the car
## start; they are parked after the shot (_end_view).
func _spawn(held: PlayerController = null) -> void:
	var start: Dictionary = loader.index.car_start
	var forward := Vector3(start.forward[0], start.forward[1], start.forward[2]).normalized()
	if _view == null or _view.done:
		_park_cars()
	if held != null:
		# Let go on the ground under it (_hold_at_start waited for it).
		player = held
		var p := player.global_position
		player.global_position = Vector3(p.x, _ground_under(p) + 0.05, p.z)
		player.velocity = Vector3.ZERO
		player.set_physics_process(true)
		_let_go()
		_set_safe(player.global_position, "the start")
	else:
		player = PlayerController.new()
		player.name = "Player"
		player.add_to_group(WorldLoader.MOVES_WITH_FRAME)
		add_3d(player)
		JetVisual.attach(player)
		var side := _player_spot()
		var ground := loader.ground_height(side)
		side.y = ground + 0.05 if not is_nan(ground) else side.y
		player.global_position = side
		_set_safe(side, "the start")
		player.camera_rig.rotation.y = atan2(-forward.x, -forward.z)
		player.get_camera().current = true
		player.camera_rig.set_input_enabled(true)
	loader.focus_of = _focus
	_let_go()
	chase = ChaseCamera.new()
	# It holds a position of its own (top_level): a re-base carries it with
	# the other movers.
	chase.add_to_group(WorldLoader.MOVES_WITH_FRAME)
	add_3d(chase)
	_apply_distances()


## The two cars made at the car start (_car_spots: the red one at the
## start, the blue one 8 m behind it), each 0.5 m above the ground under its
## own spot (_ground_under, as the player's), facing the start's way; never
## at the start's stated height (an exact start's is a placeholder until its
## ground is in: EarthLoader EXACT_HEIGHT_M). A spot with no ground (water,
## nothing under built level 0, outside the data) gets no car, said in the
## log; `cars` lists the cars made. Its callers wait until what is under
## every spot is known (_hold_at_start; the first start's ground_ready, the
## ring round the car start; _end_view); a spot not known yet is refused
## loudly (an error), its car not made.
func _park_cars() -> void:
	if not cars.is_empty():
		push_error("_park_cars: %d cars are parked already; not parked again" % cars.size())
		return
	var start: Dictionary = loader.index.car_start
	var forward := Vector3(start.forward[0], start.forward[1], start.forward[2]).normalized()
	var basis := Basis.looking_at(forward, Vector3.UP)
	var spots := _car_spots()
	for k in spots.size():
		var spot: Vector3 = spots[k]
		var car_name := "RaycastCar" if k == 0 else "WheeledCar"
		var ground := _ground_under(spot)
		if is_nan(ground):
			var below := loader.nothing_below(spot.x, spot.z)
			var ll := loader.lat_lon_at(spot)
			var text := "CARS: %s not parked: %s under its spot at the car start (%.6f, %.6f)" % [car_name, below, ll.lat, ll.lon]
			if below == "not built":
				push_error(text + ": parked before its ground was known")
			else:
				print(text)
			continue
		var car: Car = RaycastCar.new() if k == 0 else WheeledCar.new()
		car.name = car_name
		add_3d(car)
		car.add_to_group(WorldLoader.MOVES_WITH_FRAME)
		car.place(Transform3D(basis, Vector3(spot.x, ground + 0.5, spot.z)))
		cars.append(car)
	loader.cars = cars


## The cars' spots (scene frame, at the car start's height): the start, and
## 8 m behind it.
func _car_spots() -> Array[Vector3]:
	var start: Dictionary = loader.index.car_start
	var at := loader.to_scene(Vector3(start.position[0], start.position[1], start.position[2]))
	var forward := Vector3(start.forward[0], start.forward[1], start.forward[2]).normalized()
	return [at, at - forward * 8.0]


## Where the loader streams around: the car being driven, else the player.
func _focus() -> Vector3:
	if above.active:
		# From above: round the point looked at (AboveCamera).
		return above.target
	return driving.body.global_position if driving != null else player.global_position


## Whether the game's keys act now: not while a shot is under way
## (ViewShot.hold_input stops input before it gets here; this is the same
## rule, said where the keys are read), nor while the camera is above (the
## player takes no input there). The developer overlay's keys ask it too.
func takes_keys() -> bool:
	return (_view == null or _view.done) and (above == null or not above.active)


func _unhandled_input(event: InputEvent) -> void:
	if not takes_keys():
		return
	if event is InputEventMouseButton and event.pressed and touch == null:
		Input.mouse_mode = Input.MOUSE_MODE_CAPTURED
	elif event.is_action_pressed("enter_exit") and player != null:
		if driving != null:
			exit_car()
		else:
			var nearest := _nearest_car()
			if nearest != null:
				enter_car(nearest)


func _nearest_car() -> Car:
	var best: Car = null
	var best_distance := ENTER_REACH_M + 2.5
	for car in cars:
		var distance := car.body.global_position.distance_to(player.global_position)
		if distance < best_distance:
			best = car
			best_distance = distance
	return best


func enter_car(car: Car) -> void:
	driving = car
	car.occupied = true
	player.set_enabled(false)
	chase.attach(car)


func exit_car() -> void:
	var car := driving
	driving = null
	car.occupied = false
	car.drive_input = 0.0
	car.steer_input = 0.0
	var xf := car.body.global_transform
	var out := xf.origin - xf.basis.x * (car.width_m * 0.5 + 1.0)
	out.y = loader.ground_height(out, xf.origin.y + 3.0) + 0.05
	if is_nan(out.y):
		# No ground beside the car (sea, or past the cell's edge): beside it
		# at its height, and the fall guard takes over from there.
		out.y = xf.origin.y + 0.5
	player.global_position = out
	player.set_enabled(true)
	chase.car = null
	player.get_camera().current = true


func _physics_process(delta: float) -> void:
	if player == null:
		return
	_run_teleports()
	if _between_places:
		return
	if not _drive.is_empty():
		_drive_tick(delta)
	elif driving != null and above.active:
		# From above the car takes no input: no throttle, handbrake on.
		driving.drive_input = 0.0
		driving.steer_input = 0.0
		driving.handbrake = true
	elif driving != null:
		driving.drive_input = Input.get_axis("move_back", "move_forward")
		driving.steer_input = Input.get_axis("move_left", "move_right")
		driving.handbrake = Input.is_action_pressed("handbrake")
	for car in cars:
		_guard_car(car)
	if driving != null:
		player.global_position = driving.seat_position()
	else:
		_guard_player()
	if landing and (player.is_on_floor() or driving != null or Engine.get_physics_frames() - _let_go_tick > LANDING_TICKS):
		landing = false


## Remembers where a car last stood on four wheels inside the data, and puts
## it back there (upright, still) when it has fallen FALL_RESET_M below the
## lowest point of the last built tile it was over (fall_floor).
func _guard_car(car: Car) -> void:
	var p := car.body.global_position
	if car.grounded_wheels() == 4 and loader.edge_distance(p.x, p.z) > 4.0:
		var forward := -car.body.global_transform.basis.z
		forward.y = 0.0
		if forward.length_squared() > 0.01:
			car.safe = Transform3D(Basis.looking_at(forward.normalized(), Vector3.UP), p)
	var fall := fall_floor(p, car)
	if not fall.is_empty() and float(fall.below) > FALL_RESET_M and not car.get_meta("resetting", false):
		resets += 1
		print("reset %s: fell to y %.1f at x %.1f z %.1f, %s; back at %s" % [car.name, p.y, p.x, p.z, fall_text(fall), car.safe.origin])
		var safe := car.safe
		car.set_meta("resetting", true)
		_teleport(safe.origin, func(target: Vector3) -> void:
			car.place(Transform3D(safe.basis, target + Vector3.UP * 0.6))
			car.set_meta("resetting", false),
			func(target: Vector3) -> void: car.place(Transform3D(safe.basis, target + Vector3.UP * 30.0)))


## Where a fall at `p` of `who` (a car, the player) is measured from, one
## rule (the lead, 2026-12-03): the lowest point of the last built tile it
## was over. The deepest tile built under `p` (WorldLoader.floor_under), when
## there is one, is that tile now and is kept on `who` (FLOOR_META); where
## none is built (a hole in the data, the cells between places) the one kept
## stays the last. {} before it has been over any (nothing built under it
## yet). The water has nothing to do with it. {key, level, low, below (m)}.
func fall_floor(p: Vector3, who: Object) -> Dictionary:
	var over: Dictionary = loader.floor_under(p.x, p.z)
	if not over.is_empty():
		who.set_meta(FLOOR_META, over)
	var f := (who.get_meta(FLOOR_META, {}) as Dictionary).duplicate()
	if f.is_empty():
		return {}
	f.below = float(f.low) - p.y
	return f


## A fall_floor as said in a put-back: "fell to <m> below the lowest point of
## the last built tile you were over (<tile>, <m>)".
static func fall_text(f: Dictionary) -> String:
	return "fell to %.1f m below the lowest point of the last built tile you were over (%s, %.1f m)" % [f.below, f.key, f.low]


## Puts the player back where it last stood on the ground inside the data
## when it has fallen FALL_RESET_M below the lowest point of the last built
## tile it was over (fall_floor), or flown farther than OUT_OF_DATA_M
## beyond the supported latitude band.
func _guard_player() -> void:
	var p := player.global_position
	var edge := loader.edge_distance(p.x, p.z)
	# On the ground for real: is_on_floor() is the last move's, so a player put
	# somewhere (held at --at, put in the air) still reads on the floor until
	# it moves, and the air there was taken for a safe place.
	var ground := loader.ground_height(p, p.y + 1.0) if player.is_on_floor() and edge > 2.0 else NAN
	if not is_nan(ground) and p.y - ground < 0.5:
		_set_safe(p, "standing")
	var why := ""
	var fall := fall_floor(p, player) if p.is_finite() else {}
	if not p.is_finite():
		why = "lost your position (it is not a finite number: %s)" % p
	elif not fall.is_empty() and float(fall.below) > FALL_RESET_M:
		why = "%s at %s" % [fall_text(fall), put_back_where(p)]
	elif -edge > OUT_OF_DATA_M:
		why = "flew %s beyond %s (more than %.0f m) at %s" % [distance_text(edge), edge_name(), OUT_OF_DATA_M, put_back_where(p)]
	if why != "" and not player.get_meta("resetting", false) and not _player_safe.is_finite():
		# Nothing it stood on since the start (_set_safe refused every point):
		# nowhere to put it back to.
		loader._refuse("the player %s, and has stood on nothing since the start: nowhere to put it back to" % why)
		return
	if why != "" and not player.get_meta("resetting", false):
		resets += 1
		last_reset = why
		show_note("PUT BACK: you " + why, "put_back")
		print("reset player: %s" % why)
		var safe := _player_safe
		player.set_meta("resetting", true)
		player.set_enabled(false)
		_teleport(safe, func(target: Vector3) -> void:
			player.global_position = target + Vector3.UP * 0.3
			player.velocity = Vector3.ZERO
			player.set_enabled(true)
			_let_go()
			player.set_meta("resetting", false),
			func(target: Vector3) -> void: player.global_position = target + Vector3.UP * 30.0)


func _process(delta: float) -> void:
	if hole_checker:
		var active_camera := view.viewport.get_camera_3d()
		if active_camera != null:
			if not is_instance_valid(_checker):
				_checker = ViewShot.checker(false)
				active_camera.add_child(_checker)
			elif _checker.get_parent() != active_camera:
				_checker.reparent(active_camera, false)
	# A shot whose window took the focus hands it back (ViewShot).
	if _view != null and not _view.done:
		_view.hand_back_focus(get_window())
	# Godot stops drawing while macOS has its window covered or minimized. A
	# shot waits for rendered frames (also tests/support/window_run.gd), and
	# --measure would report the last frame drawn, often of a half-built city.
	if (_measure or (_view != null and not _view.done and _view.viewport != null)) and not DisplayServer.window_can_draw():
		RenderingServer.force_draw(false)
	_frames.append(delta * 1000.0)
	if not _drive.is_empty() and _drive.phase == "run":
		_drive.max_frame_ms = maxf(_drive.max_frame_ms, delta * 1000.0)
		_drive.drive_frames += 1
		_drive.frames_over_33ms += 1 if delta > 0.0334 else 0
	if _frames.size() > 240:
		_frames = _frames.slice(_frames.size() - 240)
	_publish_view(delta)
	if player == null or _between_places:
		if loader != null:
			_show_progress()
		return
	# One reading a frame: where the player (or the car) is and how fast,
	# for everything the UI says of them (GameUI.publish_player, reading).
	var p := _player_point()
	var speed := _speed_now()
	reading = {"p": p, "speed": speed}
	_show_where(p, speed)
	# The F key's hint near a car and in one (the touch controls show their
	# own DRIVE / GET OUT button).
	var near := _nearest_car() if driving == null and touch == null else null
	ui.set_hint("" if touch != null or above.active else "F: get out of %s" % car_words(driving) if driving != null else "F: drive %s" % car_words(near) if near != null else "")
	# The jetpack's step changed (E, Q, JET+ and JET-): said to the player
	# (the developer overlay's indicator shows it too, but it is off by
	# default).
	var step := player.jetpack_speed_mps()
	if step != _jet_step_seen and _jet_step_seen >= 0.0:
		ui.notice("jetpack", "jetpack step: %.0f m/s" % step)
	_jet_step_seen = step
	if loader.failures.size() > _failures_told:
		for k in range(_failures_told, loader.failures.size()):
			ui.error("failed to load: %s" % loader.failures[k])
		# Shown to the player too, whatever is drawn (the tile's red box in
		# the world; a level-0 tile that does not come stops the game).
		ui.notice("error", "Part of the world did not load: %s" % str(loader.failures[-1]).left(160))
		_failures_told = loader.failures.size()


## Where the player is, or the car being driven (not the point the camera
## from above looks at: _focus).
func _player_point() -> Vector3:
	return driving.body.global_position if driving != null else player.global_position


## Loader failures already told the host (GameUI.error).
var _failures_told := 0
## The jetpack step last seen (_process), -1 before the first.
var _jet_step_seen := -1.0
# --- What a host asks for (HostCommands; docs/HOST.md) --------------------------

## The colour unknown ground is drawn in (WorldLoader.unknown_ground), kept
## across loaders: `--unknown-ground=rrggbb` (web `?unknown-ground=`) or a
## host's `unknown_ground`. Keep the diagnostic material in the data.
const NORMAL_GROUND := Color("928d82")
var unknown_ground := NORMAL_GROUND
var _ground_override := ""
var false_colors := RunOptions.flag("false-colors")
var hole_checker := false
var _checker: MeshInstance3D


func set_false_colors(on: bool) -> void:
	false_colors = on
	if _ground_override == "":
		_apply_ground(WorldLoader.UNKNOWN_GROUND if on else NORMAL_GROUND)
	loader.false_colors = on
	loader.object_library.trees.set_false_colors(on)


func set_hole_checker(on: bool) -> void:
	hole_checker = on
	if not on and is_instance_valid(_checker):
		_checker.queue_free()
		_checker = null



## `--unknown-ground=` read at the start (set_unknown_ground); "" or why not.
func _read_unknown_ground() -> String:
	if RunOptions.flag("false-colors"):
		_apply_ground(WorldLoader.UNKNOWN_GROUND)
	var given := _option("unknown-ground")
	if given == "":
		return ""
	var c: Variant = parse_colour(given)
	if c is String:
		return "--unknown-ground=%s: %s" % [given, c]
	set_unknown_ground(c)
	_ground_override = given
	return ""


## `text` as a colour: "rrggbb" or "#rrggbb"; why not (a String) otherwise.
static func parse_colour(text: String) -> Variant:
	var hex := text.trim_prefix("#")
	if hex.length() != 6 or not hex.is_valid_hex_number():
		return "%s is not a colour #rrggbb (six hex digits)" % text
	return Color.html(hex)


## Unknown ground in `c` in the loader now (its tiles loaded and to come)
## and every loader made after it.
func set_unknown_ground(c: Color) -> void:
	_ground_override = c.to_html(false)
	_apply_ground(c)


func _apply_ground(c: Color) -> void:
	unknown_ground = c
	if loader != null:
		loader.set_unknown_ground(c)


## The world now, as the host's `world` event says it.
func world_state() -> Dictionary:
	var earth := loader as EarthLoader
	if earth == null or earth.source == null:
		return {"world_file": "", "kind": "place", "starts": []}
	return {"world_file": world_file, "kind": _world, "starts": earth.source.presets().map(func(p: Dictionary) -> Dictionary: return {"name": p.name, "lat": p.lat, "lon": p.lon})}


func _world_loaded() -> void:
	ui.world_loaded(world_state())


## The host's held input actions let go (HostCommands; the camera going
## above, a world loaded, a new start).
func release_host_input() -> void:
	if host != null:
		host.release_all()


## Back from above with the pin not moved (AboveCamera.leave): the player (or the car driven) stays where it
## is, held until the ground round it is built again (from above the world
## streamed round the point looked at, and may have let it go), then `done`.
func hold_at_player(at: Vector3, done: Callable) -> void:
	if loader.ring_ready(Vector2(at.x, at.z)):
		done.call()
		return
	ui.notice("loading", "back to the player: waiting for the ground there", 0.0)
	_teleport(at, func(_target: Vector3) -> void:
		ui.clear_notice()
		done.call())


## The player (or the car driven) to the pin AboveCamera leaves at `at`
## (scene x, z: its height is not used), once the ground there is built
## (_teleport, a `loading` notice meanwhile; the player stays hidden and
## held, the car where it is, until then): on top of what stands there (the
## ground, a roof, a deck, as seen from above), the put-back point set there
## (_set_safe). "" when moved; else why not, nothing moved: nothing to stand
## on there (no_ground_why).
func move_to_pin(at: Vector3) -> String:
	var car := driving
	ui.notice("loading", "moving to the pin: waiting for the ground there", 0.0)
	var why := [null]
	var apply := func(target: Vector3) -> void:
		var top := loader.top_height(target, 5000.0)
		if is_nan(top):
			why[0] = "nothing to stand on at the pin: " + no_ground_why(target)
			return
		if car != null:
			car.place(Transform3D(car.body.global_transform.basis, Vector3(target.x, top + 0.6, target.z)))
		else:
			player.global_position = Vector3(target.x, top + 0.05, target.z)
			player.velocity = Vector3.ZERO
			_set_safe(player.global_position, "moved to the pin")
		_let_go()
		why[0] = ""
	_teleport(at, apply)
	while why[0] == null:
		await get_tree().physics_frame
		if why[0] == null and (_place_failure != "" or not _teleports.any(func(m: Dictionary) -> bool: return m.apply == apply)):
			# The game stopped, or a new start dropped the move.
			why[0] = "the move to the pin was dropped: %s" % (_place_failure if _place_failure != "" else "a new start")
	ui.clear_notice()
	return why[0]


## What is at scene (p.x, p.z), whose level-0 ground is built, where there
## is nothing to stand on: "water", or neither ground nor water (WorldLoader
## nothing_below).
func no_ground_why(p: Vector3) -> String:
	var below := loader.nothing_below(p.x, p.z)
	return "water" if below == "water" else "no ground (%s)" % below


## Whether the game can take a move now (a host's go_to): ""
## or why not.
func move_problem() -> String:
	if _place_failure != "":
		return "the game stopped: %s" % _place_failure
	if player == null:
		return "no world loaded yet (wait for the world event)"
	if _between_places:
		return "a move to another start is under way"
	# A move waiting for its ground (_teleport: a put-back, back from above
	# to the pin) holds the player switched off; a new start would
	# drop it and let the player go over no ground.
	if not _teleports.is_empty():
		return "a move waiting for its ground is under way (a put-back, or back from above to the pin): send it once the player has landed"
	return ""


## The mode a host is told: car, held (put back, waiting for the ground),
## or PlayerController.mode().
func player_mode() -> String:
	return mode_now() if player != null else ""


## The hole view (P, `?pink`, natively `--pink`): everything behind and
## under the ground in the flag colour (ViewShot.FLAG_COLOR, pure green: the
## one colour of back faces, in this view and in a shot's flag mode), so any
## hole or crack in it shows. The background is a flat flag colour with no
## haze, the open sea plane under the water beyond the data is hidden, and
## the ground's back faces are drawn in it (WorldLoader.set_pink); ambient
## light still comes from the sky, so the ground keeps its shading. In a
## view shot only the back faces are (the shot has its own sky).
var pink := false
const PINK := ViewShot.FLAG_COLOR


func toggle_pink() -> void:
	pink = not pink
	_apply_pink()


func _apply_pink() -> void:
	var environment := world_environment.environment
	environment.background_mode = Environment.BG_COLOR if pink else Environment.BG_SKY
	environment.background_color = PINK
	environment.fog_enabled = not pink
	if loader != null:
		loader.set_pink(pink, PINK)


## The debug tint of ground and buildings by detail level (WorldLoader.set_tint):
## L, the touch TINT button, or `?tint` (natively `--tint`) to start with it.
func toggle_tint() -> void:
	if loader != null:
		loader.set_tint(not loader.tint)


func _wants_tint() -> bool:
	return _wants_flag("tint")


## `?<name>=<value>` on the web, natively `--<name>=<value>`; "" if not given.
## `start`: the car start's cell (world.json car_starts), e.g.
## `?start=<cell code>` (one of world.json's car_starts); the default is
## car_start.
func _option(name: String) -> String:
	return RunOptions.value(name)


## `?<flag>` on the web (or `?<flag>=1`), natively `--<flag>`.
func _wants_flag(flag: String) -> bool:
	return RunOptions.flag(flag)


## Touch controls wanted: on the web when the device reports touch points or
## the address has `?touch` (`?touch=0` never), natively with `--touch` or a
## touch screen.
func _wants_touch() -> bool:
	if RunOptions.has("touch"):
		return RunOptions.flag("touch")
	if OS.has_feature("web"):
		return bool(JavaScriptBridge.eval("navigator.maxTouchPoints > 0"))
	return DisplayServer.is_touchscreen_available()


## The touch controls (base UI, GameUI's `touch` group); the 2D (controls,
## text, loading panel) laid out for at least 720 px so the controls are
## thumb-sized on a phone. On a device without touch (`?touch` on a desktop)
## the mouse stands in for a finger.
func _make_touch() -> void:
	get_window().content_scale_size = Vector2i(720, 720)
	var real_touch := DisplayServer.is_touchscreen_available()
	if OS.has_feature("web"):
		real_touch = bool(JavaScriptBridge.eval("navigator.maxTouchPoints > 0"))
	if not real_touch:
		Input.emulate_touch_from_mouse = true
	make_touch_layer(ui.group("touch"))


## The touch layer itself (TouchControls) under `parent` (indicator_test's
## layout section builds it the same way); hidden until the player is down.
## The developer overlay, when there, hands it its text and indicator to lay
## out (DeveloperOverlay.use_touch).
func make_touch_layer(parent: Control) -> void:
	touch = TouchControls.new()
	touch.name = "TouchControls"
	touch.game = self
	touch.visible = false
	parent.add_child(touch)


## Which build is running: `--build=<content hash> <build time> <commit>` when
## given (the web stamp gave it; the web build was removed 2026-12-12), natively "native".
static func build_line() -> String:
	if RunOptions.value("build") != "":
		return "build " + RunOptions.value("build")
	if OS.has_feature("web"):
		return "build: web export, not stamped (the page passed no --build=)"
	return "build: native export" if OS.has_feature("template") else "build: native, run from the project"


## The commit the game's own directory is at (`git -C <game dir>`):
## "commit <sha>", with "and uncommitted changes in the game" when it has
## any, or why it is not known (not a git checkout, an export, no git, a
## game folder its repository does not track). The
## view shot's sidecar records it (`game_commit`, beside `build`), so two
## shots of different game code are told apart. Runs git: not for every
## frame.
static func project_commit(dir := "") -> String:
	if dir == "":
		dir = ProjectSettings.globalize_path("res://")
	var out := []
	if OS.execute("git", ["-C", dir, "rev-parse", "HEAD"], out, true) != 0:
		return "commit not known: git rev-parse in %s said %s" % [dir, str(out[0] if out.size() > 0 else "nothing").strip_edges()]
	var sha := str(out[0]).strip_edges()
	out.clear()
	# A game folder inside another repository that does not track it (a copy
	# in a data folder that is itself a repository) would get that
	# repository's commit: only a game whose own project.godot is tracked
	# there is named.
	if OS.execute("git", ["-C", dir, "ls-files", "--error-unmatch", "project.godot"], out, true) != 0:
		return "commit not known: the game's project.godot in %s is not tracked by the git repository around it (at %s)" % [dir, sha]
	out.clear()
	if OS.execute("git", ["-C", dir, "status", "--porcelain", "--", "."], out, true) != 0:
		return "commit %s, its changes not known: git status in %s said %s" % [sha, dir, str(out[0] if out.size() > 0 else "nothing").strip_edges()]
	return "commit %s%s" % [sha, " and uncommitted changes in the game" if str(out[0]).strip_edges() != "" else ""]


## East and north (m) as non-negative distances with their compass letters:
## "12.3 m E  9306.0 m N".
static func compass_text(east: float, north: float) -> String:
	return "%.1f m %s  %.1f m %s" % [absf(east), "E" if east >= 0.0 else "W", absf(north), "N" if north >= 0.0 else "S"]


## A distance: metres below 10 km (0.1 m), kilometres from there (0.01 km
## up to 100 km, then whole kilometres).
static func distance_text(m: float) -> String:
	var a := absf(m)
	if a < 10000.0:
		return "%.1f m" % a
	if a < 100000.0:
		return "%.2f km" % (a / 1000.0)
	return "%.0f km" % (a / 1000.0)


## The edge from edge_distance (negative outside), named `name`: "103.2 m to
## the data's edge", "1.50 km beyond the data's edge"; no edge at all: said so.
static func edge_text(edge: float, name := "the data's edge") -> String:
	if is_inf(edge):
		return "inside the data, no edge of it known" if edge > 0.0 else "outside the data, no edge of it known"
	return "%s to %s" % [distance_text(edge), name] if edge >= 0.0 else "%s beyond %s" % [distance_text(edge), name]


## What edge_distance measures to: a place's data, or on the Earth the
## world's edge (84° S and N, WorldSource.edge_distance), which a cell without
## tiles does not end.
func edge_name() -> String:
	return "the world's edge"


## Which physics engine runs, by behaviour: Jolt makes a world boundary a
## finite box (physics/jolt_physics_3d/limits/world_boundary_shape_size,
## 2000 m), Godot Physics an endless plane. A ray 5 km out tells them apart.
func _physics_fingerprint() -> String:
	var body := StaticBody3D.new()
	var collision := CollisionShape3D.new()
	collision.shape = WorldBoundaryShape3D.new()
	body.add_child(collision)
	body.position = Vector3(0.0, -1000.0, 0.0)
	add_3d(body)
	await get_tree().physics_frame
	await get_tree().physics_frame
	var query := PhysicsRayQueryParameters3D.create(Vector3(5000.0, -990.0, 0.0), Vector3(5000.0, -1010.0, 0.0))
	var far_hit := not get_world_3d().direct_space_state.intersect_ray(query).is_empty()
	query = PhysicsRayQueryParameters3D.create(Vector3(0.0, -990.0, 0.0), Vector3(0.0, -1010.0, 0.0))
	var near_hit := not get_world_3d().direct_space_state.intersect_ray(query).is_empty()
	body.queue_free()
	return "jolt (finite world boundary)" if near_hit and not far_hit else "godot physics (endless world boundary)" if near_hit else "unknown"


func _settle_and_measure() -> void:
	measured.physics_fingerprint = await _physics_fingerprint()
	for i in 120:
		await get_tree().process_frame
	_frames.clear()
	for i in 240:
		await get_tree().process_frame
	var sorted := _frames.duplicate()
	sorted.sort()
	var sum := 0.0
	for f in _frames:
		sum += f
	measured.merge({
		"platform": OS.get_name(), "web": OS.has_feature("web"), "renderer": RenderingServer.get_current_rendering_method(),
		"adapter": RenderingServer.get_video_adapter_name(), "physics_engine": ProjectSettings.get_setting("physics/3d/physics_engine"),
		"physics_server": PhysicsServer3D.get_class(), "threads": OS.has_feature("threads"),
		"quarters": loader.quarter_times, "loader": loader.summary(), "tiles3d": loader.describe(), "loader_stats": loader.stats, "load_frames": loader.load_frames,
		"load_marks": _marks, "loader_first_ground_ms": loader.first_ground_ms, "loader_ground_ready_ms": loader.ground_ready_ms, "loader_all_built_ms": loader.all_built_ms,
		"in_flight": WorldFiles.IN_FLIGHT, "files": loader.files.arrived,
		"frame_ms_mean": sum / _frames.size(), "frame_ms_p95": sorted[int(sorted.size() * 0.95)], "frame_ms_max": sorted[-1],
		"draw_calls": Performance.get_monitor(Performance.RENDER_TOTAL_DRAW_CALLS_IN_FRAME),
		"primitives_in_frame": Performance.get_monitor(Performance.RENDER_TOTAL_PRIMITIVES_IN_FRAME),
		"objects_in_frame": Performance.get_monitor(Performance.RENDER_TOTAL_OBJECTS_IN_FRAME),
		"static_memory_mb": Performance.get_monitor(Performance.MEMORY_STATIC) / 1048576.0,
		"static_memory_max_mb": Performance.get_monitor(Performance.MEMORY_STATIC_MAX) / 1048576.0,
		"video_memory_mb": Performance.get_monitor(Performance.RENDER_VIDEO_MEM_USED) / 1048576.0,
		"texture_memory_mb": Performance.get_monitor(Performance.RENDER_TEXTURE_MEM_USED) / 1048576.0,
		"buffer_memory_mb": Performance.get_monitor(Performance.RENDER_BUFFER_MEM_USED) / 1048576.0,
		"physics_active_objects": Performance.get_monitor(Performance.PHYSICS_3D_ACTIVE_OBJECTS),
		"physics_collision_pairs": Performance.get_monitor(Performance.PHYSICS_3D_COLLISION_PAIRS),
		"physics_ms": Performance.get_monitor(Performance.TIME_PHYSICS_PROCESS) * 1000.0,
		"process_ms": Performance.get_monitor(Performance.TIME_PROCESS) * 1000.0,
	})
	measured.merge(_memory())
	# Whether the player and the cars are in play (after a view shot, too).
	measured.player = {"enabled": player.is_physics_processing(), "visible": player.visible,
		"collides": not player.collision_shape.disabled, "position": [player.global_position.x, player.global_position.y, player.global_position.z]}
	measured.cars = cars.map(func(car: Car) -> Dictionary: return {"visible": car.visible, "frozen": car.body.freeze,
		"position": [car.body.global_position.x, car.body.global_position.y, car.body.global_position.z]})
	print("MEASURE " + JSON.stringify(measured))
	if _shot != "":
		get_viewport().get_texture().get_image().save_png(_shot)
	if _quit:
		get_tree().quit()


## Memory now: Godot's static memory and the GPU's (Godot's own count of
## what it allocated), and on the web the page's JavaScript heap (Chrome's
## performance.memory) and the engine's WebAssembly memory (the page records
## it when it is created: window.__wh_wasm_bytes, set by the test harness).
func _memory() -> Dictionary:
	var out := {
		"static_memory_mb": Performance.get_monitor(Performance.MEMORY_STATIC) / 1048576.0,
		"video_memory_mb": Performance.get_monitor(Performance.RENDER_VIDEO_MEM_USED) / 1048576.0,
		"buffer_memory_mb": Performance.get_monitor(Performance.RENDER_BUFFER_MEM_USED) / 1048576.0,
		"texture_memory_mb": Performance.get_monitor(Performance.RENDER_TEXTURE_MEM_USED) / 1048576.0,
	}
	if OS.has_feature("web"):
		out.js_heap_mb = float(str(JavaScriptBridge.eval("performance.memory ? performance.memory.usedJSHeapSize : -1"))) / 1048576.0
		out.wasm_memory_mb = float(str(JavaScriptBridge.eval("window.__wh_wasm_bytes ? window.__wh_wasm_bytes() : -1"))) / 1048576.0
	return out


## Self-driving (`--drive`): the index's drive legs, straight roads over a
## cell border, in order round the island (a lap), each started 40 m before
## the border at 30, 35 or 40 m/s in turn with full throttle for 3.5 s (or
## until stopped for a second). Before each leg the car waits at the start,
## held above it, until the level-0 ring around it is built (the loader
## streams there as it would for a driver; the time is recorded). Switches
## car every minute. Records per tick the car's height above the ground's
## top surface straight below (the chassis origin sits about at ground
## level at rest), ticks more than a metre under it, cell borders crossed,
## resets, the longest frame while driving, and memory at the end. Exit 1
## (with --quit) when the car went under the ground or was reset.
func _start_drive() -> void:
	if cars.is_empty():
		push_error("drive: no car at the car start to drive (%s)" % ("after a view shot the cars are parked once the ground at the car start is in: _end_view" if _view != null else "none had ground under its spot: the CARS lines say what is there"))
		if _quit:
			get_tree().quit(1)
		return
	var legs: Array = (await loader.load_drive_legs()).duplicate()
	if legs.is_empty():
		var why := str(loader.get("drive_legs_problem")) if loader.get("drive_legs_problem") else "the build's drive.json has no legs"
		push_error("DRIVE FAILED: " + why)
		printerr("DRIVE FAILED: " + why)
		if _quit:
			get_tree().quit(1)
		return
	var start: Array = loader.index.car_start.position
	var center := Vector2.ZERO
	for leg: Dictionary in legs:
		center += Vector2(leg.from[0], leg.from[1]) / legs.size()
	legs.sort_custom(func(a: Dictionary, b: Dictionary) -> bool:
		return (Vector2(a.from[0], a.from[1]) - center).angle() < (Vector2(b.from[0], b.from[1]) - center).angle())
	# Begin with the leg nearest the start.
	var first := 0
	for k in legs.size():
		if Vector2(legs[k].from[0], legs[k].from[1]).distance_to(Vector2(start[0], start[2])) < Vector2(legs[first].from[0], legs[first].from[1]).distance_to(Vector2(start[0], start[2])):
			first = k
	legs = legs.slice(first) + legs.slice(0, first)
	_drive = {"seconds": _drive_s, "t": 0.0, "legs": legs, "leg": -1, "phase": "next", "leg_t": 0.0, "stopped": 0.0, "switch": 60.0, "speed": 0.0,
		"ticks": 0, "lowest_above_ground": INF, "below_ground_ticks": 0, "over_sea_ticks": 0, "unloaded_ticks": 0, "borders": 0, "border_list": [], "cell": "",
		"max_speed": 0.0, "resets_before": resets, "legs_driven": 0, "cars": [], "wait_ms": [], "max_frame_ms": 0.0, "frames_over_33ms": 0, "drive_frames": 0}
	enter_car(cars[0])
	_drive.cars.append(cars[0].name)
	print("drive: %d legs" % legs.size())


func _drive_tick(delta: float) -> void:
	var d := _drive
	d.t += delta
	var car := driving
	if d.phase == "next":
		d.leg += 1
		if d.leg >= d.legs.size() or d.t >= d.seconds:
			_end_drive()
			return
		d.phase = "wait"
		d.wait_t0 = Time.get_ticks_msec()
	var leg: Dictionary = d.legs[d.leg]
	var from := loader.to_scene(Vector3(leg.from[0], 0.0, leg.from[1]))
	var dir := Vector3(leg.dir[0], 0.0, leg.dir[1]).normalized()
	if d.phase == "wait":
		# Held high above the start, still, until the ring around it is in.
		car.place(Transform3D(Basis.looking_at(dir, Vector3.UP), from + Vector3.UP * 150.0))
		if not loader.ring_ready(Vector2(from.x, from.z)):
			return
		from.y = loader.ground_height(from)
		if is_nan(from.y):
			d.phase = "next"
			return
		d.wait_ms.append(Time.get_ticks_msec() - d.wait_t0)
		car.place(Transform3D(Basis.looking_at(dir, Vector3.UP), from + Vector3.UP * 0.6))
		d.speed = [30.0, 35.0, 40.0][d.legs_driven % 3]
		car.launch(d.speed)
		for wheel in (car.get("wheels") if car is WheeledCar else []):
			(wheel as RigidBody3D).linear_velocity = dir * d.speed
		d.phase = "run"
		d.leg_t = 0.0
		d.stopped = 0.0
		d.cell = loader.cell_at(from.x, from.z)
		d.legs_driven += 1
		d.resets_seen = resets
	car.drive_input = 1.0
	car.steer_input = 0.0
	car.handbrake = false
	d.leg_t += delta
	var p := car.body.global_position
	var speed := car.body.linear_velocity.length()
	d.stopped = d.stopped + delta if speed < 1.0 and d.leg_t > 0.5 else 0.0
	# The ground's top surface here (a ray from high up; NAN over the sea or
	# where nothing is loaded): a car more than a metre under it has gone through.
	var ground := loader.ground_height(p)
	if not is_nan(ground):
		d.lowest_above_ground = minf(d.lowest_above_ground, p.y - ground)
		if p.y < ground - 1.0:
			d.below_ground_ticks += 1
	elif loader.solid_at(p.x, p.z):
		d.over_sea_ticks += 1
	else:
		d.unloaded_ticks += 1
	d.ticks += 1
	d.max_speed = maxf(d.max_speed, speed)
	var cell := loader.cell_at(p.x, p.z)
	if cell != "" and cell != d.cell:
		d.borders += 1
		if d.border_list.size() < 100:
			d.border_list.append("%s>%s at %.0f m/s" % [d.cell, cell, speed])
		d.cell = cell
	if d.leg_t > 3.5 or d.stopped > 1.0 or resets != d.resets_seen:
		d.phase = "next"
	if d.t >= d.switch:
		d.switch += 60.0
		var other := cars[(cars.find(car) + 1) % cars.size()]
		exit_car()
		enter_car(other)
		d.cars.append(other.name)
		d.phase = "next"


func _end_drive() -> void:
	var report := _drive.duplicate()
	report.erase("legs")
	report.legs = _drive.legs.size()
	report.resets = resets - _drive.resets_before
	report.web = OS.has_feature("web")
	report.loader = loader.summary()
	report.loader_stats = loader.stats
	report.merge(_memory())
	var waits: Array = report.wait_ms.duplicate()
	waits.sort()
	report.wait_ms = {"median": waits[waits.size() / 2] if not waits.is_empty() else 0, "max": waits[-1] if not waits.is_empty() else 0, "n": waits.size()}
	_drive = {}
	_drive_report = report
	exit_car()
	print("DRIVE " + JSON.stringify(report))
	if _quit and not _measure:
		get_tree().quit(0 if report.below_ground_ticks == 0 and report.resets == 0 else 1)
