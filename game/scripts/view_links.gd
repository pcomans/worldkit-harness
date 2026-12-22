class_name ViewLinks
extends RefCounted
## Where the view looks from, as a real-world viewpoint, and the two web
## addresses that open the same viewpoint elsewhere, to compare the built
## world with the real one (docs/HOST.md, `view_links`). Built here only: the
## game (main.gd view_point) measures the camera, this turns it into the
## addresses; the host command and the developer overlay both take them
## from here. Nothing is sent anywhere until a visitor clicks
## (GameUI.open_link): the addresses are only text until then.
##
## A viewpoint (main.gd view_point):
##   {camera: "player" (on foot, running, flying) | "car" | "above",
##    lat, lon, height: the camera (degrees; m above the survey's zero),
##    above_ground: the camera's height over the ground built under it (m), or
##      null where none is built there (water, not loaded, far below the view
##      from above),
##    heading: degrees clockwise from north (0 north, 90 east), of the look,
##    pitch: degrees up from level (negative: down),
##    fov: the vertical field of view, hfov: the horizontal (degrees),
##    look_at: {lat, lon, height, distance}: the point looked at, `distance` m
##      ahead along the look (from above: the middle of the view; on foot and
##      in a car: the camera itself, distance 0)}

## The sites, their names (labels) and address forms: the one place the
## product names are written in the game.
const STREET_VIEW := "street_view"
const GOOGLE_EARTH := "google_earth"
const NAMES := {STREET_VIEW: "Street View", GOOGLE_EARTH: "Google Earth"}
const SITES := [STREET_VIEW, GOOGLE_EARTH]
## Street View: Google's documented Maps URLs form, "Display a Street View
## panorama", https://developers.google.com/maps/documentation/urls/get-started
## (read 2026-11-25): map_action=pano, viewpoint=<lat>,<lng> (the panorama
## photographed closest to it is shown), heading -180 to 360 clockwise from
## north, pitch -90 to 90, fov the horizontal field of view, 10 to 100.
const STREET_VIEW_FORM := "https://www.google.com/maps/@?api=1&map_action=pano&viewpoint=%s,%s&heading=%d&pitch=%d&fov=%d"
const STREET_VIEW_FOV_MIN := 10
const STREET_VIEW_FOV_MAX := 100
## Google Earth on the web: no documented form (none found, 2026-11-25);
## observed (opened in Chrome, 2026-11-25; docs/HOST.md, view_links):
## @<lat>,<lon>,<altitude>a,<distance>d,<vertical fov>y,<heading>h,<tilt>t,<roll>r,
## the point looked at (its altitude in metres above sea level), the camera
## `distance` metres back from it along the look, tilt 0 straight down and 90
## level; with distance 0 the camera is at the point itself.
const EARTH_FORM := "https://earth.google.com/web/@%s,%s,%sa,%sd,%dy,%dh,%dt,0r"


## The site a view of `kind` is compared on (the one the UI offers): from
## the ground ("ground": on foot on the floor; "car") Street View, from the
## air ("air": the jetpack off the floor; "above": the camera from above)
## Google Earth, which lifts a camera at street level well above it
## (docs/HOST.md, view_links); "" for none.
static func site_for(kind: String) -> String:
	match kind:
		"ground", "car":
			return STREET_VIEW
		"air", "above":
			return GOOGLE_EARTH
	return ""


## The offer after `delta` s with `want` the site the view wants now
## (`state`: {offered, pending, held_s}, changed in place): the first want
## is taken at once; a later different one once it has been wanted for
## OFFER_HOLD_S without a break (under half a second off the floor does not
## flip it); "" (no view now, or held) changes nothing. The site
## offered.
const OFFER_HOLD_S := 0.5


static func offer_step(state: Dictionary, want: String, delta: float) -> String:
	if want == "":
		state.pending = ""
	elif state.offered == "":
		state.offered = want
	elif want == state.offered:
		state.pending = ""
	else:
		if want != state.pending:
			state.pending = want
			state.held_s = 0.0
		state.held_s += delta
		if state.held_s >= OFFER_HOLD_S:
			state.offered = want
			state.pending = ""
	return state.offered


## Why a world of `kind` (main.gd's: "real", "repeat"; "" a single place)
## has no real-world viewpoint, or "" (a real world).
static func world_problem(kind: String) -> String:
	match kind:
		"real":
			return ""
		"repeat":
			return "the repeat world repeats its tiles everywhere: what is drawn is not what stands at its coordinates, so there is nothing real to compare with (a real world only: --world=real)"
		"":
			return "a single place has no real-world coordinates here (a real world only: --world=real)"
	return "a %s world has no real-world viewpoint (a real world only: --world=real)" % kind


## The heading (degrees clockwise from north, [0, 360)) of a direction in the
## scene (x east, z south): the game's one rule (main.gd _heading_now too).
static func heading_of(forward: Vector3) -> float:
	return fposmod(rad_to_deg(atan2(forward.x, -forward.z)), 360.0)


## The pitch (degrees up from level) of a direction in the scene.
static func pitch_of(forward: Vector3) -> float:
	var f := forward.normalized()
	return rad_to_deg(asin(clampf(f.y, -1.0, 1.0)))


## The horizontal field of view (degrees) of a view `aspect` (width over
## height) wide with vertical field of view `vfov` (degrees).
static func hfov_of(vfov: float, aspect: float) -> float:
	return rad_to_deg(2.0 * atan(tan(deg_to_rad(vfov) * 0.5) * aspect))


## A heading in whole degrees, [0, 360).
static func _whole_heading(h: float) -> int:
	return posmod(roundi(h), 360)


## Degrees to 7 decimals (about a centimetre), no trailing zeros.
static func _deg(v: float) -> String:
	return _trim("%.7f" % v)


static func _trim(s: String) -> String:
	if s.contains("."):
		s = s.rstrip("0").trim_suffix(".")
	return "0" if s == "-0" else s


## Street View for viewpoint `vp`: standing at the point looked at (the camera
## itself on foot and in a car; from above, the middle of the view), facing
## the view's heading; its pitch the view's, level from above (a panorama is
## taken in the street: 55° down from there shows only the road under it);
## the field of view the view's horizontal one, within Street View's 10 to
## 100 (a wider view opens at 100).
static func street_view(vp: Dictionary) -> String:
	var pitch := 0 if vp.camera == "above" else roundi(float(vp.pitch))
	var fov := clampi(roundi(float(vp.hfov)), STREET_VIEW_FOV_MIN, STREET_VIEW_FOV_MAX)
	return STREET_VIEW_FORM % [_deg(vp.look_at.lat), _deg(vp.look_at.lon), _whole_heading(vp.heading), pitch, fov]


## Google Earth for viewpoint `vp`: the point looked at, the camera its
## distance back along the look (from above: the view's own target and
## distance; on foot and in a car: the camera itself, distance 0), its
## altitude the survey's height (the survey's datum and Earth's sea level
## taken as one: they may differ by about a metre), the view's vertical field
## of view, heading, and tilt (90 + pitch: 0 straight down, 90 level).
static func google_earth(vp: Dictionary) -> String:
	var at: Dictionary = vp.look_at
	return EARTH_FORM % [_deg(at.lat), _deg(at.lon), _trim("%.1f" % float(at.height)), _trim("%.1f" % float(at.distance)),
		roundi(float(vp.fov)), _whole_heading(vp.heading), roundi(90.0 + float(vp.pitch))]


## What a host is told (docs/HOST.md, view_links): {view, street_view,
## google_earth}, the viewpoint rounded (degrees of position to 7 decimals,
## metres to 0.01, angles to 0.1) and both addresses made from that rounded
## viewpoint, so the two say the same.
static func report(vp: Dictionary) -> Dictionary:
	var at: Dictionary = vp.look_at
	var view := {"camera": vp.camera, "lat": snappedf(vp.lat, 1e-7), "lon": snappedf(vp.lon, 1e-7), "height": snappedf(vp.height, 0.01),
		"above_ground": null if vp.above_ground == null else snappedf(vp.above_ground, 0.01),
		"heading": snappedf(vp.heading, 0.1), "pitch": snappedf(vp.pitch, 0.1), "fov": snappedf(vp.fov, 0.1), "hfov": snappedf(vp.hfov, 0.1),
		"look_at": {"lat": snappedf(at.lat, 1e-7), "lon": snappedf(at.lon, 1e-7), "height": snappedf(at.height, 0.01), "distance": snappedf(at.distance, 0.01)}}
	if view.heading >= 360.0:
		view.heading = 0.0
	var cell := WhereIndicator.cell_id(view.look_at.lat, view.look_at.lon)
	return {"view": view, STREET_VIEW: street_view(view), GOOGLE_EARTH: google_earth(view), "cell": cell, "readout": readout(view, cell)}


## The readout of viewpoint `view` (a host gets it in view_links; nothing in
## the game draws it: the where indicator shows the view line): the point the links
## open at (on foot and in a car the camera; from above the point looked at,
## said so), to 6 decimals; the camera's height above the ground under it
## (on foot, in a car) or its distance from the point looked at (from
## above); the view's bearing in whole degrees clockwise from north; `cell`,
## the T2 address of the cell there.
static func readout(view: Dictionary, cell: String) -> String:
	var at: Dictionary = view.look_at
	var where := "%.6f, %.6f" % [at.lat, at.lon]
	var how := ""
	if view.camera == "above":
		where = "looking at " + where
		how = "%d m away" % roundi(float(at.distance))
	elif view.above_ground == null:
		how = "no ground under it"
	else:
		how = "%d m above ground" % roundi(float(view.above_ground))
	return "%s · %s · %d° · %s" % [where, how, _whole_heading(view.heading), cell]



## The view line (docs/SHOOTOUTS.md, Matched views; the where indicator draws
## it): exactly what the shot tool needs to shoot this frame again, in its own
## words, and nothing else: `--view=` (ViewShot: lat, lon, alt in the world's
## heights, heading, pitch, and `vfov`, the camera's vertical field of view,
## whatever its window); `--size=` (the view's pixels: a screenshot's own are
## not the game's, twice them on a Retina screen, or cropped); the drawing
## `settings` (main.gd drawing_args: the start options as given);
## `--above` from above (the shot streams round the point where the look meets
## the ground, as the game does: ViewShot.focus_xz); and `--world-file=<the
## tileset>`, the one name of the world (the game's build id names its code,
## not its world; on a main build the tileset's path holds the store key),
## `world_file` as given (main.gd gives it through shell_path). Pasted after
## `node tools/shot.mjs -- --world=real` (the one world kind) in a shell with
## paths.local.sh sourced it shoots the frame, its actors aside
## (game/README.md, The where indicator).
## `vp` is a viewpoint (main.gd view_point); position to 7 decimals of a degree
## and 0.01 m, angles to 0.01.
## The world file's `path` as the view line writes it: under the scratch
## folder (`scratch`, the WK_SCRATCH that paths.local.sh exports) as
## `$WK_SCRATCH/<the rest>`, which a shell with paths.local.sh sourced
## expands back to `path` (shorter on screen: the folder is some 46
## characters here); any other path, or with no `scratch`, whole. The one
## shortening: no other folder is named.
static func shell_path(path: String, scratch: String) -> String:
	if scratch != "" and path.begins_with(scratch + "/"):
		return "$WK_SCRATCH/" + path.trim_prefix(scratch + "/")
	return path


static func shot_line(vp: Dictionary, size: Vector2i, settings: PackedStringArray, world_file: String) -> String:
	var heading := snappedf(float(vp.heading), 0.01)
	if heading >= 360.0:
		heading = 0.0
	var args := "--view=lat=%s,lon=%s,alt=%s,heading=%s,pitch=%s,vfov=%s --size=%dx%d" % [_deg(vp.lat), _deg(vp.lon), _trim("%.2f" % float(vp.height)),
		_trim("%.2f" % heading), _trim("%.2f" % float(vp.pitch)), _trim("%.2f" % float(vp.fov)), size.x, size.y]
	for s in settings:
		args += " " + s
	if vp.camera == "above":
		args += " --above"
	return args + " --world-file=" + world_file
