# Talking to the game from the page that hosts it

Interface version **1**, of the earlier player in `game/`. The
[Bevy player](../player/README.md) has no such interface.

The commands the running game takes and the replies and events it sends.
They go through one dispatcher (`game/scripts/host/host_commands.gd`,
`HostCommands.send`), which is how the headless tests drive it
(`game/tests/host_test.gd`). There is no transport: the web page's
(`window.whHost` and the `wh-host` DOM event, `host_web.gd`) was removed
with the web build (the owner, 2026-12-12: game/README.md, Tests, Web is
postponed). What this page says of a page or of the web is how the
interface was reached there, kept for when web work comes back.

## Start options

The game's start options (`world`, `world-file`, `at-lat`, `dev-overlay`,
`unknown-ground`, ...: game/README.md) are read on the web from the page's
address (`?world=real&world-file=...`) **and** from the engine's start
arguments, as one set (`game/scripts/run_options.gd`): a page may leave its
own address alone and pass them in the engine config,

```js
config.args = ["--", "--world=real", "--world-file=data/earth/a/tiles/tileset.json", "--dev-overlay"];
```

(`--name=value` or `--flag`, the address's names). A name given both ways
with different values stops the game at the start, naming it. One rule
everywhere (natively too): names match whole; a flag is the name alone,
`=1` (on) or `=0` (off); a number option must be a number; a bad value, or
an unknown name on the command line or in the engine arguments, stops the
game at the start, naming it. The page's address is not the game's alone (a
site that shares a link adds `utm_source`, `fbclid` and the like): an
unknown name there is ignored, said on one console line ("ignored address
parameter ..."); a known one with a bad value still stops it. A host that
wants its address checked strictly passes its options as engine arguments.
Options only the tests read (`--out=`, `--not-applicable=`, ...) are options
only of a run started by a test (`res://tests/` on Godot's command line).

## Commands

Every command is an object `{id, cmd, ...arguments}`. `id` is chosen by the
page (a string or a number) and copied into every message about that command.
Every command gets exactly one `reply`:

```js
{ type: "reply", id, cmd, ok: true,  state: { ... } }        // done: the resulting state
{ type: "reply", id, cmd, ok: false, refused: "<reason>" }   // refused, nothing changed
```

A command that is not an object (or not JSON), or has no `id`, cannot be
answered by id: it is reported as an `error` event naming it. A command with
no `cmd`, an unknown command, an argument the command does not take, a
missing one, or one of the wrong type or range is refused, naming what and
where. Nothing is ever ignored or approximated. A command the game cannot
carry out now (the game stopped, another long command under way) is refused,
saying why.

Commands that take time (`go_to`) send `progress` messages with
their `id` while they run (below), then their `reply`. One long command runs
at a time: another long command, or a `camera`, sent meanwhile is refused;
so is a long command while a move waits for its ground (a put-back, or the
player going back from above to the pin: `camera player`, itself a long
command until it replies): send it once the player has landed.

`load_world` (another world file loaded in place) was deleted on 2026-12-04
with the stages demo it served: one build, one world. It is refused as an
unknown command.

### `go_to`: a start or a point in the current world

```js
{ id, cmd: "go_to", start: "<start name>" }     // a name from the world's starts (world event)
{ id, cmd: "go_to", lat: 12.5, lon: 45.25 }     // a point (degrees)
```

Exactly one of `start`, or `lat` and `lon`. Only in an Earth world.
Coordinates are checked against the streamed index before restart. On a
cache miss the command waits for the relevant pages. Missing coverage or a
failed destination lookup leaves the current session intact. As F2's
starts and `--exact-start` do (the same code): everything of the world now is
dropped and the player starts afresh there, held until the ground there is
built. At a point the cars are parked at the point and the player stands
beside them (3.5 m to the side, 3 m back), as at any start. A start name the
world does not list, or a point in a cell the world has no tiles for, is
refused naming it. A point with no ground to stand on (water in a built
cell): once the ground round it is built, the player is put on the nearest
ground within that ring, else at the world's start nearest the point, and
the reply's `moved` says which and how far.
The camera mode is kept: from above, the view frames the new place and the
pin moves to the player.

```js
state: { lat, lon, height, mode, start: "<name or 'exactly there'>", moved?: "<why not exactly there>" }
```

### `camera`: from above or the player's

```js
{ id, cmd: "camera", mode: "above" }
{ id, cmd: "camera", mode: "player" }
```

`above`: a camera high over the place the player is in, looking down at 55°
towards north, framing the place's built cells (those joined to the player's,
at most 900, found nearest first) within a square 4 km a side round the
player (a larger area is framed round the player and can be panned over; an
origin switch carries the view, the pin and the bounds), with a pin (a red cone drawn over everything)
where the player (or the car they drive) is; the player's figure is hidden.
It moves as a map:

- Drag pans across the supported latitude band and wraps in longitude.
  The local framing box and its 5 km margin set the zoom range only.
- The wheel, a two-finger scroll (a trackpad, a Magic Mouse) and a pinch
  zoom round the point under the pointer (the ground there stays under it),
  by each event's delta: one wheel notch (Godot's factor 1) is ×1.12 of the
  distance, a fraction of a notch that fraction (a browser's or a trackpad's
  pixels × 0.03, a pan gesture's vertical delta likewise, a pinch by its
  magnification), so a fling's momentum is many small steps; sideways
  scrolls do nothing. From 120 m out to where the whole of the bounds is in
  view, no farther. On the web the
  page around the game neither scrolls nor zooms by them: the engine's own
  wheel handler prevented the event over the canvas (measured before web was unshipped).
- A click or tap (moving less than 8 px between press and release, so a
  trackpad's click with a little movement is a click; more is a drag) in a
  built cell with resolved coverage moves the pin there; outside the built
  cells the pin stays and a `key` notice says why. Only the finest ground
  (level 0) tells water from ground, and it is built only near where the
  view looks: where it is built, a click on water (or where there is
  neither ground nor water) leaves the pin where it was ("pin not moved:
  nothing to stand on there: water"), and a click on ground puts the pin on
  top of what stands there (the ground, a roof, a deck); where it is not
  built yet, the pin moves there, and `camera player` decides (below).

No distance or latitude in the built band is out of the frame's reach (a
re-base follows the point looked at: docs/TILES3D_LOADER.md, Moving
origin), so nothing from above is refused for where it looks. The player does not move and takes no input (keys, the touch
controls, which are hidden meanwhile, and the host's `input`); the car driven
gets no throttle and its handbrake; the world loads round the point looked
at.

`player`: back to the normal camera at
the pin, wherever the view looks; leaving the view is the one place that
decides where the player stands. If the pin was not moved, the player
stays where it was (held until the ground round it is built again).
Otherwise (a click moved the pin) the player (or the car) is put on top of
what stands at the pin (the
ground, a roof, a deck) once that ground is built, the camera above
meanwhile (a `loading` notice; the reply comes then, and other long
commands are refused until it does). With nothing to stand on at the pin
(water, known once its ground is built) `player` is refused: the camera
stays above, nothing moves, and a `key` notice says why ("nothing to stand
on at the pin: water; click the ground to set where you walk"). Where a
put-back returns the player is only ever a point with something to stand
on under it (main.gd `_set_safe`: a point with none is refused, with a
warning in the log, and the last such point stays).

```js
state: { mode, pin: { lat, lon }, view?: { lat, lon, distance } }   // view: above only, where it looks and from how far (m)
state: { mode: "above", pending: true }   // sent before the first world: see below
```

Sent before the first world has loaded, `camera` is accepted and the reply
says `pending: true`; the game then starts with it: that camera is used from
then on (looking at the start while the world loads), never the player's or
another first. The place is framed in the world's view (the window less
the sides an extension's panels take: UI groups below), and framed again
when that view's size changes, unless the view is kept: the visitor panned
or zoomed. Sent while above, `camera above` changes nothing
and its reply says where the view looks. A moved pin lands the
player on top of what stands there (the ground, or a roof). A `camera` event follows when it applies. During a
`go_to` it is refused (send it after the `world` event).

### `ui`: show or hide groups of what is drawn over the world

```js
{ id, cmd: "ui", hide: ["developer.text", "developer.tuning"] }
{ id, cmd: "ui", show: ["developer.states"] }
```

`show` and `hide` are lists of group names (below); either or both, at least
one name, no name in both. An unknown name is refused, listing the groups.
`state: { groups: { base: { <name>: <shown> }, extensions: { <extension>: { <group>: <shown> } } } }`.

### `unknown_ground`: the colour of unknown ground

```js
{ id, cmd: "unknown_ground", color: "#33cc33" }
```

The colour of ground the map says nothing about and of cells with no tiles,
in both places that draw it (the tiles' `terrain` material and the Earth's
no-tile surfaces), applied to the tiles already loaded and to those loaded
later, and kept across `go_to` (every loader made since
is made in it). `#rrggbb` only. The colour is a surface colour (the ground's
albedo, sRGB), lit and shaded like any other ground (sun, sky light, haze,
tone mapping): on screen it reads lighter or darker than the value, so a page
should pick it by looking at the game, not expect a swatch of the value to
match. The player uses warm grey (`#928d82`) by default. For a diagnostic view
of unmapped ground, set `#ff00ff`. Choose the colour at startup with
`?unknown-ground=rrggbb` (natively `--unknown-ground=rrggbb`), through the
same setter (so the first frames already use it). `state: { color: "#rrggbb" }`.

### `input`: press the game's input actions (a host that hides the touch controls)

```js
{ id, cmd: "input", press: { move_forward: 0.6, run: 1 }, release: ["jetpack"] }
{ id, cmd: "input", look: [dx, dy] }     // turn the on-foot camera, in view pixels as a touch drag would
{ id, cmd: "input", tap: "enter_exit" }  // one press and release (F: get into or out of a car)
```

The actions are the game's own (`PlayerController.make_inputs`), pressed as
the keys and the touch controls press them: `move_forward`, `move_back`,
`move_left`, `move_right`, `run`, `jetpack`, `fast_drop`, `enter_exit`,
`handbrake`, `jet_faster`, `jet_slower`. `press` holds each at its strength
(0 < strength ≤ 1) until released; `tap` sends one press and release. The
host's held actions are released when the camera goes above and on
`go_to`. Refused from above and before the player is down.
`state: { held: { <action>: <strength> } }`.

### `view_links`: where the view looks from, and the same view on Street View and Google Earth

```js
{ id, cmd: "view_links" }
```

Reads only; nothing is opened and nothing is sent anywhere. It is refused,
saying why, before the player is down, during a `go_to`,
and once the game stopped. The viewpoint is the camera drawing the
world's view (`game/scripts/main.gd` `view_point`; the addresses are made in
one place, `game/scripts/view_links.gd`):

```js
state: {
  view: { camera: "player" | "car" | "above",   // the player's own camera (walking, running, flying), the car's, from above
          lat, lon, height,                    // the camera itself: degrees (7 decimals), m above the survey's zero
          above_ground,                        // m over the ground built under the camera, or null (none built there: water, not loaded)
          heading, pitch,                      // of the look: degrees clockwise from north (0 north, 90 east), degrees up from level
          fov, hfov,                           // the view's vertical and horizontal field of view (degrees)
          look_at: { lat, lon, height, distance } },  // from above: the middle of the view, `distance` m ahead along the look;
                                               // on foot and in a car: the camera itself, distance 0
  street_view: "<address>", google_earth: "<address>",   // both, whichever the UI offers
  offered: "street_view" | "google_earth",     // the one the developer overlay offers now (below)
  cell: "16/x/y",
  readout: "<the readout's text>"              // the host's alone: the game does not draw it (below)
}
```

On foot and in a car it is the camera's own position and look (the camera
behind the player on its arm, behind and above the car), not the player's or
the car's: the `position` event's `heading` is the car's in a car, this is
the camera's. Angles to 0.1, metres to 0.01; the addresses are made from
these rounded values.

**Street View**: Google's documented Maps URLs form ("Display a Street View
panorama", https://developers.google.com/maps/documentation/urls/get-started,
read 2026-11-25):
`https://www.google.com/maps/@?api=1&map_action=pano&viewpoint=<lat>,<lon>&heading=<h>&pitch=<p>&fov=<f>`.
`viewpoint` is `look_at` (7 decimals), `heading` the view's in whole degrees
(0 to 359), `pitch` the view's in whole degrees (from above 0: a panorama is
taken in the street, and 55° down from there shows only the road under it),
`fov` the view's horizontal field of view in whole degrees within Street
View's 10 to 100 (a wider view opens at 100). Street View shows the
panorama photographed closest to the viewpoint (Google's words), so it
stands where its car drove, not necessarily where the game's camera is.

**Google Earth** (on the web): no documented form was found (2026-11-25);
this one is observed, by opening addresses in Chrome on 2026-11-25 and
reading what Earth shows and the address it rewrites itself to:
`https://earth.google.com/web/@<lat>,<lon>,<alt>a,<distance>d,<fov>y,<heading>h,<tilt>t,0r`:
the point looked at (`look_at`, its height as `alt`, the survey's height
sent as Earth's metres above sea level), the camera `distance` metres back
from it along the look (0 on foot and in a car: the camera at the point
itself; from above the view's own distance), the vertical field of view, the
heading, and the tilt (90 + pitch: 0 straight down, 90 level; from above 35;
the game's cameras pitch from -60° to 25°, so 30 to 115). This is the form
`tools/view-camera.mjs globe` reads (docs/SHOOTOUTS.md).

What Earth makes of it (measured in Chrome, 2026-11-25 and 26): the position
and the bearing match, and from above the framing matches (the same point,
distance, heading and tilt). From the ground it does not stay at street
level: Earth keeps its camera clear of its own 3D mesh and opens 14 to 32 m
above the game's camera in the streets tried (asked for 9.3 m, it settled
at about 41 m; an altitude of -22.9 m settles to the same view, so the
altitude sent makes no difference there), the higher the more the view looks
up (about 157 m at 115t, about 300 m at 130t and more; it keeps the tilt
asked for, up to 180t). Street View is the ground-level comparison.

## Messages from the game

Every message has `type`. Besides `reply` and `progress`:

| type | when | fields |
|---|---|---|
| `ready` | once, when `window.whHost` is installed | `version` (1), `commands` (the names), `ui_groups` (as the `ui` reply's `groups`), `camera` |
| `world` | a world has loaded: at the first start and after `go_to` | `world_file` (as given), `kind` (`real`), `starts` ([{name, lat, lon}]) |
| `position` | at most twice a second, while it changes | `lat`, `lon`, `height` (m above the survey's zero), `mode` (`walk`, `run`, `jetpack` (in the air on the jetpack's normal step, falling too), `flight`, `car`, `held`: held still under the camera from above (in a car too), waiting for the ground (a put-back, a new world or start), or let go and not yet landed), `vehicle` ("" or "the red car", "the blue car"), `speed` (m/s), `heading` (degrees clockwise from north: the car's, else the camera's) |
| `camera` | the camera mode changed | `mode` |
| `ui` | a group was shown or hidden | `groups` |
| `loading` | while the game waits for its first ground or a new start's (start, `go_to`), at most four times a second, and once when done | `waiting_for` (text), `quarters_built`, `quarters_needed`, `files_arrived`, `files_queued`, `text` (the loading panel's), `done` |
| `notice` | a notice for the player is shown or cleared | `kind`, `text`, `shown` (true, then false when cleared) |
| `stopped` | the game stopped (a refusal it cannot go on from) | `reason` |
| `error` | something failed without stopping the game (a file that did not load; a message the game could not read) | `text` |
| `link` | the visitor clicked Street View or Google Earth (the developer overlay) | `site` (`street_view`, `google_earth`), `url`, `opened` (false: the browser refused a new tab; a `link` notice then shows the address) |

`progress` messages belong to a long command: `{type: "progress", id, cmd,
stage}` when it moves to another step, and with the `loading` fields while it
waits for ground.

Notice kinds: `put_back` (the player was put back, and why), `key` (why a key
or a click does nothing here, a developer key pressed with the overlay off),
`loading` (a move waiting for its ground), `jetpack` (the jetpack's speed step
changed), `error` (a part of the world did not load; also an `error` event),
`link` (a link the browser did not open, with its address as text).

## UI groups

Everything the game draws in 2D over the world belongs to exactly one group
(`game/scripts/ui/game_ui.gd`, the one owner of the 2D layer). The game,
the player and the cameras draw no 2D: they publish state there, which the
groups and the events above both read. A host may hide any group and draw its
own from the events.

The **base** UI, what a player needs, shown unless a host hides it:

| group | what |
|---|---|
| `touch` | the touch controls (stick, RISE, RUN, DRIVE / GET OUT / DROP, JET+ / JET-), on a touch screen |
| `loading` | the loading panel in the middle of the world's view, while the game waits for ground |
| `notices` | the player notice (`notice` events) and the F key's hint near or in a car (desktop), as lines at the top left |

A stopping refusal ("The game stopped." and why) is always drawn by the game,
in a panel of its own in no group, in the middle of the world's view: a host
cannot hide that the game has stopped. It is also sent as `stopped`.

The world's view is the window (`WorldView`, a viewport the window's
pixels, its 2D in the window's units). Input over it reaches the window's
`_unhandled_input` (a click there captures the mouse for looking round on
foot) and the world. An extension may draw the notice and the hint
(`GameUI.notice_drawn_in`) in a group of its own: while such a group is
shown, the base UI does not draw them.

**Extensions** add groups named `<extension>.<group>`. The game has one, the
**developer overlay** (`game/scripts/ui/developer_overlay.gd`):

| group | what |
|---|---|
| `developer.text` | the top-left debug text and its dark backing (build, frame rate, tiles, unknown ground share, distances, re-bases, the car, position, legends, failures to load), with the F2 list of starts in its place while open; the player notice among its lines while it is shown (then not drawn twice) |
| `developer.tuning` | the distance buttons and their label at the right edge, Street View or Google Earth under them (the one the view offers; a real world only), and the touch TINT button |
| `developer.states` | the tile-state map (K), when open |

The developer overlay is **off by default** everywhere: the desktop game,
the web build without a host and with one. It is switched on (all its groups)
by the start option `--dev-overlay` (web `?dev-overlay`, or the engine
argument), by F3 while playing (on and off), or group by group by the `ui`
command; one code path (`GameUI.set_groups`). Its keys (L, P, O, K, F2
and 1 to 9, `[ ] - =`) work only while one of its groups is shown; pressed
with the overlay off they show a notice saying to press F3. F2's starts go
through `go_to`.

## Extensions on the page

An extension of the game's UI can also live on the hosting page, outside the
game: it listens for the events, sends commands, and draws its own controls
in the page. A page-side extension

- keeps what it shows from the events (`world` for the starts and the world
  file now, `position`, `loading`, `notice`, `camera`, `ui`), never from
  guesses;
- acts only through the seven commands, and shows a refusal's reason;
- hides the game's groups it replaces (`ui`) and leaves the stop panel alone.

## Comparing with the real place: the links and the readout

The developer overlay (`developer.tuning`) offers one link at a time, the one that compares fairly
from the view now (`view_links`' `offered`; main.gd `view_kind`,
ViewLinks `site_for`, `offer_step`):

- **Street View** while the view is from the ground: walking or running on
  the floor, or in a car (the camera at street level; Street View is a
  street-level photograph);
- **Google Earth** while it is from the air: the camera from above, or the
  player off the floor with the jetpack (PlayerController `mode` jetpack or
  flight). From the ground Earth would open 14 to 32 m above the game's
  camera (below), so it is not offered there.

The switch is the game's own state, not a height: a new choice is taken
once it has held for half a second without a break (`OFFER_HOLD_S`), so
under half a second off the floor does not flip it;
while the player is held (put back, landing, a move under way) the link
stays as it was. A click takes the addresses from `view_links` (through
the dispatcher, as a host reads them) and opens the one clicked (GameUI
`open_link`): natively in the
system's default browser (`OS.shell_open`), on the web in a new tab
(`window.open`). Measured in Chrome (2026-11-25 and 26): the game handles
the click inside the browser's own `mouseup` event, so `window.open` is
called inside that event's
dispatch with the visitor's user activation active, and Chrome opens the tab
with its pop-up blocker on (a `window.open` at the page's load, with no
click, was blocked). Safari was not measured (driving it needs Safari's
"Allow remote automation" setting). The game asks nothing of the page for
it, so the plain export and any hosting page work the same. If the browser
refuses the tab (`window.open` returns nothing), a `link` notice shows the
address as text (nothing copies it: the game has no copy feature, the
owner's ruling 2026-12-11); the `link` event
says `opened: false`, and a hosting page can open the event's `url` from a
click of its own.

`view_links` also carries a **readout** of the viewpoint, published a few
times a second (main.gd `VIEW_EVERY_S`, 0.25 s). The game does not draw it:
the one readout on screen is the where indicator (game/README.md, The where
indicator). Esc → Debug → Camera command enables it. The host receives updates even when it is hidden. The host's text:

```
<lat>, <lon> · <h> m above ground · <heading>° · <16/x/y>        on foot, in a car (the camera)
looking at <lat>, <lon> · <d> m away · <heading>° · <16/x/y>     from above (the middle of the view, the camera's distance from it)
```

degrees to 6 decimals, metres and the bearing (0 north, clockwise) in whole
numbers, "no ground under it" where none is built under the camera. Nothing copies it
(the game has no copy feature, the owner's ruling 2026-12-11). The readout
is only in a real world; in any other the links and the readout are absent. It is also absent while there is
no viewpoint: before the first world, and during a `go_to`, until the
player is let go. "Above ground" is
above the ground under the camera (the terrain built there), not above a
roof or deck the camera may be over.

**Privacy.** Nothing is sent anywhere until the visitor clicks Street View or
Google Earth: the addresses are only text in the game until then. The click
opens the other site, which then receives the viewpoint in its address
(the latitude, longitude, height and direction of the view).

## State events

A hidden group's information still arrives: loading progress as `loading`
(and `progress`), each notice as `notice` (shown and cleared), where the
player is, how fast and in what as `position`, the starts of the world as
`world`, the stop as `stopped`. These are sent whether or not their group is
shown.
