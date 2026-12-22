extends SceneTree
## Where the view looks from as a real-world viewpoint, and the Street View
## and Google Earth addresses of it (ViewLinks; docs/HOST.md, view_links),
## headless:
##
##   node tools/godot-test.mjs -- --headless --fixed-fps 60 --path game --script res://tests/view_links_test.gd -- \
##     --world=real --world-file=<real-world.json>
##   ... -- --world=repeat --world-file=<repeat-world.json> --not-applicable=player,offer,car,above,buttons
##   (the real world: --not-applicable=refused)
##
## Sections:
## - rules (no world needed): heading both ways (a direction at each of
##   eight compass bearings gives that bearing, clockwise from north, and the
##   bearing's direction gives the direction back), pitch at known angles,
##   the horizontal field of view, the refusal for a repeat world and a single
##   place, and the addresses of two made-up viewpoints (on foot, from above)
##   and three edge cases equal to strings written out here.
## - player: the player's camera turned to face north, east, south and west
##   and pitched up and down by known angles: view_links (the host command)
##   says that heading and pitch, its position is the camera's (behind the
##   player by the arm, against the heading), north is up the latitude and
##   east up the longitude, and the addresses are made of that viewpoint.
## - offer: the link offered (ViewLinks.site_for, offer_step): Street View on
##   the floor and still just after a take-off with the jetpack, Google Earth
##   once in the air for OFFER_HOLD_S, still just after landing, Street View
##   after; view_links' `offered` the game's. (rules: site_for each view, and
##   the hold step by step; car: Street View; above: Google Earth.)
## - car: in a car turned to four headings, the chase camera's viewpoint:
##   that heading, the camera's rest pitch, behind the car.
## - above: from above, heading 0, pitch -55, the point looked at the view's
##   target at its distance; Street View there level, Google Earth with the
##   view's distance and tilt 35.
## - buttons: the developer overlay's two buttons (shown in a real world)
##   open the addresses view_links gives (a stand-in for the browser
##   records them), a link event sent each time; one the browser refuses
##   shows a notice with the address as text (among the overlay's lines, and
##   the base notice line), which takes no click; there is no copying (the
##   owner's ruling 2026-12-11: the game has no copy feature); the where
##   indicator (the one readout; the overlay has none) shows the view line and
##   takes no click; the viewpoint's cost.
## - refused (in a world without real coordinates: the repeat world):
##   view_links refused saying why, the overlay's buttons absent.
##
## Exit 1 when a check fails, an error is logged or a section does not run.

const TestRun := preload("res://tests/support/test_run.gd")
const Until := preload("res://tests/support/until.gd")
const SECTIONS := ["rules", "player", "offer", "car", "above", "buttons", "refused"]
## Angles compared to this (degrees): the report rounds to 0.1.
const ANGLE_TOL := 0.11

var failures := PackedStringArray()
var run: TestRun
var report := {}
var main: Node
var host: HostCommands
var _next_id := 0


func _initialize() -> void:
	run = TestRun.start("view_links_test", SECTIONS, self, func() -> PackedStringArray: return failures, 900.0) as TestRun
	run.main(_body, func() -> void: print("VIEW_LINKS " + JSON.stringify(report)))


func _fail(text: String) -> void:
	failures.append(text)
	printerr("FAIL " + text)


func _body() -> void:
	_rules()
	var kind := EarthLoader.world_from_run()
	if kind == "":
		for s in ["player", "car", "above", "buttons", "refused"]:
			run.not_run(s, "give --world=real or --world=repeat and --world-file=")
		return
	main = (load("res://main.tscn") as PackedScene).instantiate()
	root.add_child(main)
	await process_frame
	host = main.host
	# Refused before the world is in: no viewpoint yet.
	var early := await _send({"cmd": "view_links"})
	if early.get("ok", true) or not str(early.get("refused", "")).contains("real world" if kind != "real" else "no world yet"):
		_fail("before the world: %s, not refused saying why" % [early])
	var up := await Until.done(self, func() -> bool: return main.player != null and main.loader.is_loaded() or main._place_failure != "", 600.0)
	if main.player == null or main._place_failure != "":
		_fail("the game did not start: %s (%s)" % [main._place_failure, up])
		return
	await Until.done(self, func() -> bool: return main.mode_now() != "held", 60.0)
	await _frames(10)
	if kind == "real":
		await _player()
		await _offer_section()
		await _car()
		await _above()
		await _buttons()
		run.not_run("refused", "a real world: its viewpoint is real (the repeat world's entry checks the refusal)")
	else:
		for section in ["player", "offer", "car", "above", "buttons"]:
			run.not_run(section, "a %s world: no real viewpoint (the real world's entry checks it)" % kind)
		await _refused(kind)


func _frames(n: int) -> void:
	for k in n:
		await physics_frame


## Sends `command` and returns its reply (view_links replies at once).
func _send(command: Dictionary) -> Dictionary:
	_next_id += 1
	command.id = "v%d" % _next_id
	var from := host.sent.size()
	host.send(command)
	for k in range(from, host.sent.size()):
		var m: Dictionary = host.sent[k]
		if m.type == "reply" and m.get("id") == command.id:
			return m
	_fail("%s: no reply at once" % [command])
	return {}


## The signed difference of two angles (degrees), in (-180, 180].
static func _angle_diff(a: float, b: float) -> float:
	return fposmod(a - b + 180.0, 360.0) - 180.0


# --- rules ---------------------------------------------------------------------

func _rules() -> void:
	# Heading both ways: scene x east, z south.
	for bearing in [0.0, 45.0, 90.0, 135.0, 180.0, 225.0, 270.0, 315.0]:
		var dir := Vector3(sin(deg_to_rad(bearing)), 0.0, -cos(deg_to_rad(bearing)))
		var got := ViewLinks.heading_of(dir)
		if absf(_angle_diff(got, bearing)) > 1e-4 or got < 0.0 or got >= 360.0:
			_fail("rules: the direction of bearing %.0f gives heading %.4f" % [bearing, got])
	for named: Array in [["north", Vector3(0, 0, -1), 0.0], ["east", Vector3(1, 0, 0), 90.0], ["south", Vector3(0, 0, 1), 180.0], ["west", Vector3(-1, 0, 0), 270.0]]:
		if absf(_angle_diff(ViewLinks.heading_of(named[1]), named[2])) > 1e-4:
			_fail("rules: facing %s gives heading %.4f, not %.0f" % [named[0], ViewLinks.heading_of(named[1]), named[2]])
	for p in [-55.0, -10.0, 0.0, 20.0]:
		var dir := Vector3(0.0, sin(deg_to_rad(p)), -cos(deg_to_rad(p))) * 3.0
		if absf(ViewLinks.pitch_of(dir) - p) > 1e-4:
			_fail("rules: a look %.0f° up gives pitch %.4f" % [p, ViewLinks.pitch_of(dir)])
	# A square view: the horizontal field the vertical one; twice as wide.
	if absf(ViewLinks.hfov_of(70.0, 1.0) - 70.0) > 1e-4 or absf(ViewLinks.hfov_of(90.0, 2.0) - rad_to_deg(2.0 * atan(2.0))) > 1e-4:
		_fail("rules: hfov %.4f, %.4f" % [ViewLinks.hfov_of(70.0, 1.0), ViewLinks.hfov_of(90.0, 2.0)])
	if ViewLinks.world_problem("real") != "" or not ViewLinks.world_problem("repeat").contains("repeat world") or not ViewLinks.world_problem("").contains("single place"):
		_fail("rules: world_problem real %s, repeat %s, place %s" % [ViewLinks.world_problem("real"), ViewLinks.world_problem("repeat"), ViewLinks.world_problem("")])
	var walk := {"camera": "player", "lat": 12.5, "lon": 45.25, "height": 31.42, "above_ground": 2.1, "heading": 89.6, "pitch": -8.4, "fov": 70.0, "hfov": 76.2,
		"look_at": {"lat": 12.5, "lon": 45.25, "height": 31.42, "distance": 0.0}}
	var from_above := {"camera": "above", "lat": 12.49, "lon": -45.25, "height": 1014.3, "above_ground": null, "heading": 0.0, "pitch": -55.0, "fov": 50.0, "hfov": 60.3,
		"look_at": {"lat": 12.5012345678, "lon": -45.2500001, "height": 3.04, "distance": 1234.56}}
	var cases := [
		[walk, "https://www.google.com/maps/@?api=1&map_action=pano&viewpoint=12.5,45.25&heading=90&pitch=-8&fov=76",
			"https://earth.google.com/web/@12.5,45.25,31.4a,0d,70y,90h,82t,0r"],
		[from_above, "https://www.google.com/maps/@?api=1&map_action=pano&viewpoint=12.5012346,-45.2500001&heading=0&pitch=0&fov=60",
			"https://earth.google.com/web/@12.5012346,-45.2500001,3a,1234.6d,50y,0h,35t,0r"],
		# A heading just short of north is north; a wider view than Street
		# View's opens at its widest; a narrower at its narrowest.
		[walk.merged({"heading": 359.6, "pitch": 20.0, "hfov": 104.0}, true), "https://www.google.com/maps/@?api=1&map_action=pano&viewpoint=12.5,45.25&heading=0&pitch=20&fov=100",
			"https://earth.google.com/web/@12.5,45.25,31.4a,0d,70y,0h,110t,0r"],
		# The player's camera at its highest pitch (PlayerCamera, 25°): 115t.
		[walk.merged({"pitch": 25.0}, true), "https://www.google.com/maps/@?api=1&map_action=pano&viewpoint=12.5,45.25&heading=90&pitch=25&fov=76",
			"https://earth.google.com/web/@12.5,45.25,31.4a,0d,70y,90h,115t,0r"],
		[walk.merged({"heading": 180.4, "hfov": 8.0}, true), "https://www.google.com/maps/@?api=1&map_action=pano&viewpoint=12.5,45.25&heading=180&pitch=-8&fov=10",
			"https://earth.google.com/web/@12.5,45.25,31.4a,0d,70y,180h,82t,0r"],
		[walk.merged({"heading": 270.0, "look_at": {"lat": -12.5, "lon": 45.2500004, "height": -1.04, "distance": 0.0}}, true),
			"https://www.google.com/maps/@?api=1&map_action=pano&viewpoint=-12.5,45.2500004&heading=270&pitch=-8&fov=76",
			"https://earth.google.com/web/@-12.5,45.2500004,-1a,0d,70y,270h,82t,0r"],
	]
	for c: Array in cases:
		var got := [ViewLinks.street_view(c[0]), ViewLinks.google_earth(c[0])]
		if got[0] != c[1]:
			_fail("rules: Street View\n  %s\n  not %s" % [got[0], c[1]])
		if got[1] != c[2]:
			_fail("rules: Google Earth\n  %s\n  not %s" % [got[1], c[2]])
	# The report's addresses are made of its rounded viewpoint.
	var r := ViewLinks.report(walk.merged({"heading": 359.97}, true))
	if r.view.heading != 0.0 or r.street_view != ViewLinks.street_view(r.view) or r.google_earth != ViewLinks.google_earth(r.view):
		_fail("rules: report %s" % [r])
	# The site for each view, and the offer's hold (OFFER_HOLD_S).
	for k: Array in [["ground", ViewLinks.STREET_VIEW], ["car", ViewLinks.STREET_VIEW], ["air", ViewLinks.GOOGLE_EARTH], ["above", ViewLinks.GOOGLE_EARTH], ["", ""]]:
		if ViewLinks.site_for(k[0]) != k[1]:
			_fail("rules: site_for(%s) is %s, not %s" % [k[0], ViewLinks.site_for(k[0]), k[1]])
	var st := {"offered": "", "pending": "", "held_s": 0.0}
	var steps := [["ground", 0.1, "street_view"], ["air", 0.1, "street_view"], ["air", 0.1, "street_view"], ["air", 0.1, "street_view"], ["air", 0.1, "street_view"],
		["ground", 0.1, "street_view"], ["air", 0.2, "street_view"], ["", 0.1, "street_view"], ["air", 0.4, "street_view"], ["air", 0.1, "google_earth"],
		["", 2.0, "google_earth"], ["ground", 0.49, "google_earth"], ["ground", 0.02, "street_view"]]
	for k in steps.size():
		var got := ViewLinks.offer_step(st, ViewLinks.site_for(steps[k][0]), steps[k][1])
		if got != steps[k][2]:
			_fail("rules: offer step %d (%s for %.2f s): %s, not %s" % [k, steps[k][0], steps[k][1], got, steps[k][2]])
	run.done("rules")


# --- the cameras -----------------------------------------------------------------

## view_links now, checked for the camera `kind`, `heading` and `pitch`
## (degrees); its addresses those of its viewpoint. The reply's state.
func _check(what: String, kind: String, heading: float, pitch: float) -> Dictionary:
	var reply := await _send({"cmd": "view_links"})
	if not reply.get("ok", false):
		_fail("%s: view_links %s" % [what, reply])
		return {}
	var s: Dictionary = reply.state
	var v: Dictionary = s.view
	if v.camera != kind or absf(_angle_diff(float(v.heading), heading)) > ANGLE_TOL or absf(float(v.pitch) - pitch) > ANGLE_TOL:
		_fail("%s: camera %s heading %.1f pitch %.1f, not %s %.1f %.1f" % [what, v.camera, v.heading, v.pitch, kind, heading, pitch])
	if s.street_view != ViewLinks.street_view(v) or s.google_earth != ViewLinks.google_earth(v):
		_fail("%s: the addresses are not of the viewpoint: %s" % [what, s])
	if not str(s.street_view).contains("&heading=%d&" % posmod(roundi(heading), 360)) or not str(s.google_earth).contains(",%dh," % posmod(roundi(heading), 360)):
		_fail("%s: the addresses do not say heading %d: %s" % [what, posmod(roundi(heading), 360), s])
	report.get_or_add(what.get_slice(" ", 0), []).append({"what": what, "state": s})
	return s


## Metres east and north of `a` to `b` ({lat, lon}).
static func _en(a: Dictionary, b: Dictionary) -> Vector2:
	var m := EarthFrame.metres_per_degree(float(a.lat))
	return Vector2((float(b.lon) - float(a.lon)) * m[0], (float(b.lat) - float(a.lat)) * m[1])


func _player() -> void:
	var rig: Node3D = main.player.camera_rig
	var arm: SpringArm3D = rig.spring_arm
	var saved := [rig.global_rotation.y, arm.rotation.x]
	for heading in [0.0, 90.0, 180.0, 270.0]:
		for pitch in [-30.0, -8.0, 0.0, 20.0]:
			# The camera rig turned so the look faces `heading`, the arm
			# pitched by `pitch` (the camera looks along it at the player).
			rig.global_rotation = Vector3(0.0, deg_to_rad(-heading), 0.0)
			arm.rotation.x = deg_to_rad(pitch)
			await _frames(2)
			var s := await _check("player %.0f %.0f" % [heading, pitch], "player", heading, pitch)
			if s.is_empty():
				continue
			var v: Dictionary = s.view
			var player: Dictionary = main.loader.lat_lon_at(main.player.global_position)
			# The camera's own position: behind the player, against the look.
			var back := _en(player, v)
			var want := -Vector2(sin(deg_to_rad(heading)), cos(deg_to_rad(heading)))
			if back.length() < 1.0 or back.normalized().dot(want) < 0.99:
				_fail("player %.0f %.0f: the viewpoint is %s m (east, north) of the player, not behind it against the heading" % [heading, pitch, back])
			if v.look_at.lat != v.lat or v.look_at.lon != v.lon or float(v.look_at.distance) != 0.0:
				_fail("player %.0f %.0f: the point looked at %s, not the camera" % [heading, pitch, v.look_at])
			if v.above_ground == null or float(v.above_ground) < 0.0 or float(v.above_ground) > 6.0:
				_fail("player %.0f %.0f: %s m above the ground" % [heading, pitch, v.above_ground])
			# North is up the latitude, east up the longitude: 50 m ahead.
			var cam: Camera3D = main.player.get_camera()
			var ahead := _en(main.loader.lat_lon_at(cam.global_position), main.loader.lat_lon_at(cam.global_position - cam.global_basis.z * 50.0))
			var expect := Vector2(sin(deg_to_rad(heading)), cos(deg_to_rad(heading)))
			if ahead.normalized().dot(expect) < 0.999:
				_fail("player %.0f: 50 m ahead is %s m (east, north)" % [heading, ahead])
			if not str(s.street_view).contains("&pitch=%d&" % roundi(pitch)) or not str(s.google_earth).contains(",%dt," % roundi(90.0 + pitch)):
				_fail("player %.0f %.0f: the addresses' pitch and tilt: %s" % [heading, pitch, s])
	rig.global_rotation = Vector3(0.0, saved[0], 0.0)
	arm.rotation.x = saved[1]
	run.done("player")


## The link offered as the player takes off with the jetpack and lands: Street
## View on the floor; still Street View just after take-off (the hold), Google
## Earth once in the air for OFFER_HOLD_S; Street View again once landed for
## it; the host's view_links says the same.
func _offer_section() -> void:
	await Until.done(self, func() -> bool: return main.mode_now() in ["walk", "run"], 30.0)
	await _seconds(ViewLinks.OFFER_HOLD_S + 0.2)
	var seen := {"floor": _offered()}
	Input.action_press("jetpack", 1.0)
	await _seconds(0.2)
	seen.took_off = [main.mode_now(), _offered()]
	await _seconds(ViewLinks.OFFER_HOLD_S + 0.4)
	seen.in_air = [main.mode_now(), _offered()]
	Input.action_release("jetpack")
	var landed := await Until.done(self, func() -> bool: return main.mode_now() in ["walk", "run"], 60.0)
	seen.landed = [main.mode_now(), _offered(), landed]
	await _seconds(ViewLinks.OFFER_HOLD_S + 0.2)
	seen.after = [main.mode_now(), _offered()]
	report.offer = seen
	if seen.floor != "street_view" or seen.took_off[0] not in ["jetpack", "flight"] or seen.took_off[1] != "street_view" \
			or seen.in_air[0] not in ["jetpack", "flight"] or seen.in_air[1] != "google_earth" or seen.landed[1] != "google_earth" or seen.after[1] != "street_view":
		_fail("offer: on the floor, just after take-off, in the air, just landed, after: %s" % [seen])
	run.done("offer")


## The link offered as view_links says it (it must agree with the game's).
func _offered() -> String:
	var r := _send({"cmd": "view_links"})
	var said := str(r.get("state", {}).get("offered", "?"))
	if said != str(main._offer.offered):
		_fail("offer: view_links offers %s, the game %s" % [said, main._offer.offered])
	return said


## `s` seconds of the game's time (--fixed-fps 60: a frame is 1/60 s of it,
## however fast the frames run headless; the hold counts the game's time).
func _seconds(s: float) -> void:
	for k in ceili(s * 60.0):
		await process_frame


func _car() -> void:
	var car: Car = main.cars[0]
	main.player.global_position = car.body.global_position + Vector3(2.0, 0.0, 0.0)
	main.enter_car(car)
	car.body.freeze = true
	var start := car.body.global_transform
	for heading in [0.0, 90.0, 180.0, 270.0]:
		car.body.global_transform = Transform3D(Basis(Vector3.UP, deg_to_rad(-heading)), start.origin)
		car.body.reset_physics_interpolation()
		main.chase._place(0.0)
		await process_frame
		main.chase._place(0.0)
		var s := await _check("car %.0f" % heading, "car", heading, rad_to_deg(ChaseCamera.PITCH_REST))
		if s.is_empty():
			continue
		var back := _en(main.loader.lat_lon_at(car.body.global_position), s.view)
		var want := -Vector2(sin(deg_to_rad(heading)), cos(deg_to_rad(heading)))
		if back.length() < 3.0 or back.normalized().dot(want) < 0.99:
			_fail("car %.0f: the viewpoint is %s m (east, north) of the car, not behind it" % [heading, back])
	await _seconds(ViewLinks.OFFER_HOLD_S + 0.2)
	if await _offered() != ViewLinks.STREET_VIEW:
		_fail("car: the link offered in a car is %s, not street_view" % main._offer.offered)
	car.body.global_transform = start
	car.body.freeze = false
	main.exit_car()
	await _frames(30)
	run.done("car")


func _above() -> void:
	var r := await _send({"cmd": "camera", "mode": "above"})
	if not r.get("ok", false):
		_fail("above: camera above %s" % [r])
		return
	await _frames(5)
	var above: AboveCamera = main.above
	await _seconds(ViewLinks.OFFER_HOLD_S + 0.2)
	if await _offered() != ViewLinks.GOOGLE_EARTH:
		_fail("above: the link offered from above is %s, not google_earth" % main._offer.offered)
	var s := await _check("above", "above", 0.0, -AboveCamera.PITCH_DEG)
	if not s.is_empty():
		var v: Dictionary = s.view
		var target: Dictionary = main.loader.lat_lon_at(above.target)
		if _en(target, v.look_at).length() > 0.05 or absf(float(v.look_at.distance) - above.distance) > 0.01:
			_fail("above: the point looked at %s, not the target %s at %.2f m" % [v.look_at, target, above.distance])
		# The camera south of the target by distance · cos 55°.
		var south := _en(v.look_at, v)
		if absf(south.x) > 0.1 or absf(-south.y - above.distance * cos(deg_to_rad(AboveCamera.PITCH_DEG))) > 0.1:
			_fail("above: the camera %s m (east, north) of the point looked at" % [south])
		if not str(s.street_view).contains("&pitch=0&") or not str(s.google_earth).contains(",%sd,50y,0h,35t,0r" % ViewLinks._trim("%.1f" % float(v.look_at.distance))):
			_fail("above: %s" % [s])
	r = await _send({"cmd": "camera", "mode": "player"})
	await Until.done(self, func() -> bool: return main.mode_now() != "held", 60.0)
	run.done("above")


func _buttons() -> void:
	var dev: DeveloperOverlay = main.ui.extensions[DeveloperOverlay.EXTENSION]
	dev.set_on(true)
	# Back on the floor from above: the offer held and published.
	await _seconds(ViewLinks.OFFER_HOLD_S + main.VIEW_EVERY_S + 0.2)
	var opened := []
	main.ui.open_with = func(url: String) -> bool:
		opened.append(url)
		return true
	for site: String in ViewLinks.SITES:
		# Only the link offered (on the floor: Street View) shown; each
		# opens its own address when pressed.
		var button: Button = dev.link_buttons[site]
		if button.is_visible_in_tree() != (site == ViewLinks.STREET_VIEW) or button.text != ViewLinks.NAMES[site]:
			_fail("buttons: %s: shown %s (offered %s), text %s" % [site, button.is_visible_in_tree(), main._offer.offered, button.text])
		var from := host.sent.size()
		button.pressed.emit()
		var want: Dictionary = (await _send({"cmd": "view_links"})).state
		var links := host.sent.slice(from).filter(func(m: Dictionary) -> bool: return m.type == "link")
		if opened.is_empty() or opened[-1] != want[site] or links.size() != 1 or links[0].url != want[site] or not links[0].opened or links[0].site != site:
			_fail("buttons: %s opened %s (events %s), not %s" % [site, opened, links, want[site]])
	# The browser refusing: a notice with the address, the event says so.
	main.ui.open_with = func(_url: String) -> bool: return false
	var from := host.sent.size()
	dev.link_buttons[ViewLinks.GOOGLE_EARTH].pressed.emit()
	var want: Dictionary = (await _send({"cmd": "view_links"})).state
	var notices := host.sent.slice(from).filter(func(m: Dictionary) -> bool: return m.type == "notice" and m.shown)
	var links := host.sent.slice(from).filter(func(m: Dictionary) -> bool: return m.type == "link")
	if notices.is_empty() or notices[-1].kind != "link" or not str(notices[-1].text).contains(want.google_earth) or links.size() != 1 or links[0].opened:
		_fail("buttons: refused by the browser: notices %s, events %s" % [notices, links])
	# The notice says the address as text, drawn among the overlay's lines
	# (the overlay on), then by the base notice line (the overlay off); the
	# line takes no click and offers no copying.
	for where: String in ["overlay", "base"]:
		if where == "base":
			dev.set_on(false)
			await process_frame
			dev.link_buttons[ViewLinks.GOOGLE_EARTH].pressed.emit()
		var line: Control = dev.hud if where == "overlay" else main.ui._notice_label
		if not line.is_visible_in_tree() or line.mouse_filter != Control.MOUSE_FILTER_IGNORE or line.mouse_default_cursor_shape != Control.CURSOR_ARROW \
				or not main.ui.notice_text().contains(want.google_earth) or main.ui.notice_text().to_lower().contains("copy"):
			_fail("buttons: the refused link's notice (%s): drawn %s, click filter %d, cursor %d, says %s" % [where, line.is_visible_in_tree(), line.mouse_filter, line.mouse_default_cursor_shape, main.ui.notice_text()])
	dev.set_on(true)
	await process_frame
	main.ui.open_with = Callable()
	main.ui.indicator.show()
	# The one readout, the where indicator (the overlay has none of its own):
	# on screen with the overlay on, showing the view line the game published,
	# taking no click, with no copying anywhere.
	await _frames(30)
	var r: WhereIndicator = main.ui.indicator
	var rect := r.get_global_rect()
	if not r.is_visible_in_tree() or r.shown != main.ui.view_line or not r.shown.begins_with("--view=") or not main.ui.view_rect().encloses(rect) or dev.get("readout") != null:
		_fail("buttons: the where indicator %s at %s (shown %s), the game's %s; the overlay has a readout of its own: %s" % [r.shown, rect, r.is_visible_in_tree(), main.ui.view_line, dev.get("readout")])
	if r.mouse_filter != Control.MOUSE_FILTER_IGNORE or r.mouse_default_cursor_shape != Control.CURSOR_ARROW or r.tooltip_text != "" \
			or main.ui.has_method("copy_text") or "copy_with" in main.ui:
		_fail("buttons: the where indicator takes clicks (filter %d, cursor %d, tooltip '%s') or the UI still has copying" % [r.mouse_filter, r.mouse_default_cursor_shape, r.tooltip_text])
	# Its cost: the viewpoint measured and its report made, as main.gd does
	# VIEW_EVERY_S (4 times a second).
	var t0 := Time.get_ticks_usec()
	for k in 200:
		ViewLinks.report(main.view_point().viewpoint)
	var us := (Time.get_ticks_usec() - t0) / 200.0
	report.buttons = {"opened": opened, "readout": r.text, "readout_rect": rect, "publish_us": us, "publish_us_per_s": us / main.VIEW_EVERY_S}
	print("a viewpoint and its report: %.1f µs each, %.1f µs a second" % [us, us / main.VIEW_EVERY_S])
	if us > 2000.0:
		_fail("buttons: a viewpoint and its report take %.0f µs (at most 2000)" % us)
	run.done("buttons")


func _refused(kind: String) -> void:
	var reply := await _send({"cmd": "view_links"})
	report.refused = reply
	if reply.get("ok", true) or str(reply.get("refused", "")) != ViewLinks.world_problem(kind):
		_fail("refused: in a %s world view_links %s, not refused saying %s" % [kind, reply, ViewLinks.world_problem(kind)])
	var dev: DeveloperOverlay = main.ui.extensions[DeveloperOverlay.EXTENSION]
	dev.set_on(true)
	await _frames(3)
	for site: String in ViewLinks.SITES:
		if dev.link_buttons[site].is_visible_in_tree():
			_fail("refused: the overlay's %s button shown in a %s world" % [site, kind])
	run.done("refused")
