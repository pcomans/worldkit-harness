# The earlier player

The [Bevy player](../player/README.md) replaces this one, which was made with
Godot. It stays until
[a few jobs have moved](../player/README.md#what-still-needs-godot): opening
worlds you build yourself, preparing textures and the Mac app people download
today. New player features go into the Bevy player.

A [hosted player](../docs/PUBLISHING.md) opens its configured channel at
startup. To test a public release from this checkout, run
`godot --path game -- --world=real --world-file="$CHANNEL"` with an
HTTPS channel URL ending in `/channels/v1.json`. Each session pins the
release printed at startup. The player streams nearby tiles, tree models
and compressed world textures into a shared disk cache. The executable
includes the playable character and its textures in `textures/player/`.

For a pinned world (`WK_WORLD_ROOT`), launch the staged project with
`godot --path "$OUT/player" -- --world=real --world-file="$OUT/tiles/tileset.json"`.
Set `OUT` to an absolute build path. Commands using `--path game` below
are for unpinned development builds only.

The Godot half: it streams the Earth from a world tree (the 3D Tiles
tileset `pipeline/build-slice.mjs <place> <dir>` writes,
`<dir>/tiles/tileset.json`; docs/TILES3D_LOADER.md, The Earth) around the
player, draws it, collides with level 0's triangles, and lets you walk and
drive on it. Godot 4.7.2, GDScript, Jolt physics; Forward+ on the desktop,
no web build (unshipped 2026-12-12: Tests, Web is postponed). No
world data lives here: the game reads a world tree given at run time.

## The world

One loader, `EarthLoader` over the world tree (`TreeSource`;
docs/TILES3D_LOADER.md, The Earth, Moving origin):

```
godot --path game -- --world=real --world-file=/path/to/<dir>/tiles/tileset.json \
  [--start=<a start's name> | --at-lat=<deg> --at-lon=<deg> | --at-cell=16/x/y]
```

The place modes are gone (PHP-218): `--tileset=`, `--slice=`, `--cell=`,
`--teleport-to=`, `--tiles-drive=`, `--drive_legs=`, the converter
comparison's `--place=` and `--tilesets=`, and `--tiles-backend=` and
`--tiles-workers=` are no options of the game: on the command line the
strict check stops the game at the start naming each, as any unknown option
(`scripts/run_options.gd`, `check`; in an address an unknown name is
ignored and said). A `--world=` other than `real` is refused. The start is the world's
start nearest the point given (its first start with none given); with
`--exact-start` (web `?exact-start`) it is the point itself, 300 m up (no
start looked for).

In a web build (none since 2026-12-12: Tests, Web is postponed) it was `?world=real&world-file=<path>`, the world
file's path relative to the page and every path in it relative to the
world file: the page reads only its own origin, so a path with a scheme or
from the root is refused, naming it.

The world's starts are the world tree's named starts (its metadata's
`starts_name`, `starts_lat`, ...). With the developer overlay on (F3),
F2 lists them in the debug text, in place of its other lines (F2 again closes the list and
they come back), 1 to 9 goes to one. The optional where indicator (bottom left) says where the view looks from;
the debug text's frame lines give the Earth frame's origin, your
distance from it and the east-west scale error where you are (from the same
reading of where you are as the position line, in the same frame), and, on
the next line, the re-bases done. A put-back note gives where
you fell as latitude and longitude (they stay true when the frame moves). "All L0" is not offered: O is bound to nothing. A start beyond 84° is refused (exit
2); flying more than 1 km beyond the world's edge, 84° N or S, puts you
back; the cells between the world's places are inside the world (fly
across; come down there and the fall puts you back). The jetpack's steps
and the jet work everywhere alike.
`--tiles-rebase-m=<m>` (default 2000 m) re-bases the scene's origin when
the player or the car is farther than that from it (0 is refused: the
Earth must re-base). Each tile is placed from its own address in the frame
of the moment, in true metres, as Cesium does (PHP-245: no fixed-anchor
lattice and no reach; docs/TILES3D_LOADER.md, Moving origin): a drive or
a flight of any length re-bases and goes on (`long_drive_test`: 200 km
along 80° N). A preset start holds you at the new start, looking at the
scene as it comes in, until the ground there is built (at most 120 s; then
the game stops, saying the start has no ground). Cells the world has no
tiles for (between its places, beyond 84°) are drawn as unknown, flat
warm grey at the world's zero, with nothing to stand on.

## What is drawn over the world, and a hosting page

The game draws its 2D through one owner, `scripts/ui/game_ui.gd` (GameUI):
the base UI a player needs (the touch controls, the loading panel, a line
for player notices: put back, why a key does nothing, a move waiting for its
ground, the jetpack's step), a stop ("The game stopped." and why) and a
pause menu with an optional camera command. Everything else is an
extension. The first is the **developer overlay**
(`scripts/ui/developer_overlay.gd`): the debug text with its backing, the
tuning buttons, the F2 list of starts and the tile-state map. **It is off by default**, on the desktop and on
the web alike; `-- --dev-overlay` (web `?dev-overlay`) starts with it on, F3
switches it on and off while playing. Its keys (L, P, O, K, F2 and 1 to 9,
`[ ] - =`) work only while it is shown. The sections below that speak of the
debug text or those keys mean the overlay switched on.

The running game takes commands (go to a
start or a point, the camera from above, the UI
groups, the colour of unknown ground, input) and sends its state as
events through one dispatcher, which the tests drive (no web page
since 2026-12-12): docs/HOST.md. `--unknown-ground=rrggbb` (web `?unknown-ground=`) draws
unknown ground in that colour instead of warm grey. Every start option is in one
table (`scripts/run_options.gd`, KNOWN): a misspelt or unknown option, or a
value of the wrong kind, stops the game at the start naming it, except an
unknown parameter in the web page's address (a sharing site's `utm_source`,
`fbclid`, ...), which is ignored with a console line (docs/HOST.md, Start
options).

## Run natively

```
godot --path game -- --world=real --world-file=/path/to/<dir>/tiles/tileset.json
```

(The world, above.)
Keys: WASD, Shift runs, Space jetpack, C drops fast; F gets into the
nearest car and out again; in a car W/S drive, A/D steer, Space is the
handbrake. Click captures the mouse. Esc pauses and releases it. The red car is the
owner's raycast car, the blue one has rigid wheels. Near a car (and in one)
a line at the top left says the F key (base UI; on touch the DRIVE / GET OUT
button). F3 switches the developer overlay on and off; its keys (L, P, O, K,
F2 and 1 to 9 in its list, `[ ] - =`) work only while it is on, and
pressed with it off they say so.

**Pause menu.** Press Esc or controller Start during play. Choose Resume
to return with the previous mouse mode. In Controls, Debug or Credits,
Esc goes back one page. Use the arrow keys and Enter or click a row.
Quit closes the native player.

**Debug.** Turn on Camera command to show the current shot command.
This setting is independent of the F3 overlay. Use False colors to identify
unknown surfaces and trees, Detail level tint to inspect streaming levels,
and Highlight holes or Hole checkerboard to inspect gaps. Tile states opens
the tile map with the overlay. Preset starts resumes play with the F2 list.
With the overlay on, choose Resume with cursor to click its buttons.
Changing starts resets the tile map and detail tint.

**On foot.** The player wears a black WorldKit shirt and a small jetpack.
W moves the character at a 4 m/s jog. Holding Shift at speed shows a
low jetpack glide at 20 m/s. This stays in ground mode, so the same 1.8 m
capsule handles obstacles and slopes. Space controls ascent. The player
removes forward travel from the walk and run clips and matches their
cadence to measured ground speed. Slower movement uses the walk clip.

**Speeds** (`scripts/player_controller.gd`, one table, `SPEEDS`): walking
4 m/s, running (Shift) 20 m/s (the owner's game's values, kept), and the
jetpack. Its normal step is as before (rises at 5 m/s, moves across at the
walking or running speed); E steps it up and Q down (touch: JET+ and JET-,
above RUN) through 20, 60, 150, 300, 600 and 1,000 m/s (`JETPACK_TOP_MPS`,
about Mach 3). At a flight step, in the air, the player flies where the
camera looks (W; S back, A/D sideways, Space up, C down) at that speed;
nothing held, it slows to a stop and sinks slowly. Speed changes at the
selected step's speed per second (at least 30 m/s²): from standstill a step
is reached in about a second, and so is a stop from the step's own speed.
A step down brakes to the new step's speed in about a second, at a steady
rate of the speed it had over the new step's per second (from 1,000 m/s:
980 m/s² to 20 m/s, 400 m/s² to 600; never above 1,000 m/s², the top
step's own), held or let go.
Stepped down to the normal step in the air, or on landing, the speed is
shed at the top step's rate, 1,000 m/s² (from 1,000 m/s in about a second). The capsule moves by
`move_and_slide`, a swept move: it stops at the ground and at a building at
1,000 m/s (16.7 m a physics tick; `tests/player_speed_test.gd`). From
150 m/s up a fighter jet built from boxes in code (`scripts/jet_visual.gd`,
only a picture) stands in for the avatar and the camera pulls back. A player
who flies more than 1 km beyond the supported latitude band
(`OUT_OF_DATA_M`) is put back where
it last stood on the ground: on top of what stands there now (a world loaded
in place since may have its ground higher or lower), or, with nothing to
stand on there any more, on the nearest ground within the level-1 ring (as
`go_to` a point over water), else the game stops saying so; the debug text
says why for a few seconds.

**The where indicator** (`scripts/where_indicator.gd`): the one readout on screen, at the bottom left
(on touch, on the bottom edge between the stick and the buttons on the right, just above the look hint:
`TouchControls.indicator_area`), hidden until enabled in Debug. Its text is made every frame. In no UI group, so neither the developer
overlay nor a host's `ui` command hides it. It takes no clicks. Its text is the view line (below), the
camera's, not the player's: exactly what the shot tool needs to draw the frame again, nothing else. Monospace, its type 17 px on the screen whatever the window (digits about 12 px: `digit_height`),
wrapped to the view's width at spaces only; a word wider than a row (a long path in a small window) is cut
with a backslash ending each piece, as a shell continues a line, its first piece filling the row it starts on,
so every row but the last is full: as many rows as the line needs, however long the path. `WhereIndicator.read` gives the line back: a
backslash ending a row joins it to the next, any other new line is a space. So the lead reads a screenshot's
indicator and pastes it after `node tools/shot.mjs -- --world=real` (with `--shot=<png>`), in a shell with
`paths.local.sh` sourced: a world file under the scratch folder is written `$WK_SCRATCH/...`.
`-- --force-level1=<code>,...` draws those cells at level 1 at most, to
look at a border between the levels. `?start=<name>` (natively
`-- --start=<name>`) starts at another of the world's named starts (The
world, above; the first is the default).

**Distances, live**: `[` and `]` shrink and grow the draw distance (×0.8,
×1.25; default 10 km), `-` and `=` the ring scale (every level's ring start;
default 1); the same as a column of buttons at the right edge (big enough for a
finger), shown in the debug text. Start with `?draw=<m>&rings=<scale>`
(natively `-- --draw=<m> --rings=<scale>`). Depth haze in the horizon's
colour closes the view at the draw distance: it builds from the camera
(smoothstep from 0 to the draw distance: 22 % at 0.3 of it, 50 % at half),
so from the air the sea pales into the sky over a band rather than meeting
it in a line, and the sky's ground below the horizon (seen past the far
plane) has the haze's colour, not the sky's default dark ground.

Streaming (`scripts/tiles3d/earth_loader.gd` over `scripts/world_loader.gd`;
docs/TILES3D_LOADER.md, The Earth), single-threaded, around the player or
the car being driven (and where it will be in 2 s): every level-4 tile the
world tree has within the draw distance, each tile refining into its
children while nearer than 1125 × its geometric error (level 4 from 1.8 km,
3 from 900 m, 2 from 450 m, 1 from 225 m, 0 nearer; times the ring scale),
back beyond it plus an eighth. A refining tile stays drawn until all its
children are built, then they swap in the same frame; it stays loaded,
hidden. Each point is drawn by exactly one tile; every tile hangs skirts
under its sides. Builds are cut into units (parse, a meshopt view, arrays,
a mesh, collision faces, hulls) under 4 ms a frame. A cell the world tree
has no tile for is drawn as unknown ground (warm grey, no collision). A
level-0 tile that does not load (after the retries) or is refused stops
the game, naming it; a tile of another level is shown as a red box over its
place and a FAILED line in the debug text, never as empty ground. Level 0
is kept under the player and under a car driven or moving; a parked car on
a quarter without level 0 is frozen until it is back. Until the level-0
ring around the start is built a camera looks at the start from above and
a panel says what is loading; a put-back (a fall 3 m below the lowest point of the
last built tile the player was over) loads around the destination first and moves the
player there once its ground is built.

Buildings: each belongs to one quarter (docs/SHAPES.md, The slice) and is
drawn whole by the one tile over it that is drawn, at that tile's level
(levels 2 to 4 ship simplified shells, never merged). Roofs with holes are
cut in so their slits stay inside the footprint. At levels 0 and 1 every
building's underside is drawn, facing down (under the ground it is
hidden); the far levels (2 to 4) leave it open, saving its triangles
there, so from far off a raised building is open from below. Every
building collides from its base up: a building on a raised base
(docs/SHAPES.md, Buildings) is closed from below near the player and a
road under it is open; a building
with a passage through it ships at levels 0 and 1 as its outline less the
opening and raised boxes over the opening (their undersides the ceiling),
at levels 2 to 4 closed.

**Unknown ground.** The player and screenshots use warm grey (`#928d82`)
where no mapped area or way provides a ground material. At distant levels
small mapped areas can also fall back to this material. The debug overlay
reports the share of level-0 ground that uses it. The build retains the
`terrain` key and diagnostic colour regardless of the display setting.

Start with `--false-colors` to highlight unknown ground and trees without
a matching model in magenta. The player otherwise draws those trees with
brown trunks and green crowns. An explicit `--unknown-ground=rrggbb`
takes precedence for ground only. For view and top shots, add `--hole-checker`
to mark exposed background below the horizon with black and green squares.
Use a separate shot for `--pink`, which counts green back-face pixels.

**Level of detail off** (all L0, level 0 at any distance) does not exist: in
the Earth, the one world, it would want every level-0 tile at once, with
nothing bounding loading. `--lod` is no option of the game (the strict
check refuses it at the start, as any unknown option) and O is bound to
nothing.
The debug text's "drawn" line counts the tiles
shown and the triangles their meshes hold (ground, skirts, buildings,
barriers), in view or not. Its memory figure is Godot's static memory where
Godot counts it (a debug build, e.g. a native run from the editor binary);
an exported release counts none, so there it shows n/a.

`P` (`?pink`, natively `-- --pink`, to start with it on) is the hole
view: everything behind and under the ground is painted the flag colour,
pure green (a flat green background without haze, the open sea plane under
the water hidden, the ground's back faces green: `ViewShot.FLAG_COLOR`, the
back-face diagnostic colour), so a hole or crack
in the ground shows as green; the debug text says so while it is on. The
ground keeps its own colours and shading. In a view shot `--pink` is the
flag mode (below).

`L` (on touch the TINT button top right; `?tint` or `-- --tint` to start
with it on) tints the ground and buildings by level: level 0 as it is, 1
blue, 2 orange, 3 pink, 4 green, context parts violet (the viewer's "tint
levels" colours, squared and multiplied, so they read over the web build's
pale lighting); water is never tinted (the coarse levels' sea read as
dark grey slabs beside the open sea), nor is unknown ground; the debug text says so while it is on. `K` (the "states"
button, `?states`) shows a map of the tiles wanted around you by state:
grey wanted, yellow loading, blue outline built but hidden, green drawn,
red failed.

Touch (a phone or tablet in the browser): when the device reports touch
(or the address has `?touch`; `?touch=0` turns it off; natively `-- --touch`)
on-screen controls appear (`scripts/touch_controls.gd`). They press the same
input actions as the keys, so the player and the cars read them unchanged: a
stick bottom left (WASD; in a car it drives and steers, a corner is full
throttle and lock), RISE bottom right (Space: jetpack, in a car BRAKE, the
handbrake), RUN beside it (Shift; hidden in a car) and a context button above
RISE: DRIVE beside a car and GET OUT in one (one tap is one F), DROP in the air
(held, C); JET+ and JET- above RUN step the jetpack's speed (E and Q). A drag anywhere else turns the on-foot camera; the mouse is never
captured (no pointer lock on iOS). The 2D is laid out for at least 720 px
(`content_scale_size`), the debug text is wrapped and starts collapsed to the
build line and the position line (below); a tap on it shows the rest. (The
web page that held them, with its safe area and `window.whTouch`, was
removed with web, 2026-12-12: Tests, Web is postponed.)
`tests/touch_test.gd` checks the mapping (no cell needed):
`node tools/godot-test.mjs -- --headless --path game --script res://tests/touch_test.gd`.
`tests/lod_test.gd` checks which level the loader wants (the level of
detail), on a synthetic tile tree (no cell needed):
`node tools/godot-test.mjs -- --headless --path game --script res://tests/lod_test.gd`.

Only level 0 collides: invisible walls along the outer edge of the full
data (each full cell's side with no full cell beyond) stop the cars (layer
4, "edge"); where a context cell lies beyond, they stop the player too
(layer 6, "context"). A car or the player that drops more than 3 m
below the sea (off the seawall into the bay, or through anything) is put
back where it last stood on the ground.

The debug text's position line is where you are, every frame: east or west and
north or south as distances with their letters, and up, in metres from the
place's origin (on the Earth the frame's origin); the height of the
player's feet, or of the car's chassis origin (about wheel-bottom level),
above the ground straight below, or, where there is none, why: level 0 built
there with water below (nothing to stand on), built with neither ground nor
water, not built, or outside the data's cells; the quarter and cell you are over, and,
apart, the level drawn there; the distance to the outer edge of the full
data (metres below 10 km, then kilometres). The lines above count the tiles
drawn at each level and their triangles, files fetched and dropped; the
unknown-ground legend (the share of unknown ground in the level-0 ground shown,
the far levels not counted, and on the Earth the area of the cells with no
tiles); the distances and the tiles by state; and, with re-basing on, the
scene frame's line: where its origin is and the re-bases done (by cause;
a re-base is one switch of milliseconds, never under way). In a car its
line gives the car's speed as the indicator does, from one reading in the
same frame (never negative; "reversing" when it rolls backwards). Below the
position line: a note (why you were put back, or why a key does nothing;
a teleport or an F2 start clears it). While the F2 list is open it takes
the place of the lines above. No number is written as a negative zero.

`-- --drive[=seconds]` (web `?drive` or `?drive=seconds`; default 120) gets
into the red car as soon as the ground is in and drives itself across cell
borders: the index's drive legs (straight roads over a border) in order
round the island (`drive.json`), each from 40 m before the border at 30, 35 or 40 m/s in
turn for 3.5 s; before each, the car waits above the start until the
level-0 ring there is built (the wait is recorded). It switches car each
minute and prints one `DRIVE {json}` line: lowest height above the
ground's top surface, ticks more than a metre under it, cell borders
crossed, resets, the longest frame while driving, memory at the end. With
`--quit` it exits 1 when a car went under the ground or was reset.

`-- --at=x,y,z[,heading]` (web `?at=x,y,z,heading`) holds the player still
at that point once the ground is in (hovering if it is in the air), the
camera turned to the heading (degrees clockwise from north) and looking 20
degrees down (a fifth value: that many degrees down instead); with
`--measure` it measures there. The owner's shadow spot
of 2026-11-12 is `-50.4,24.9,516.6,330`.

Shadows: one sun, four shadow splits out to 250 m, fading from 200 m. Both
renderers give shadow casters 200 m toward the sun in each split. With
20 m, Compatibility clipped tall buildings and Forward+ could distort
the shadows of long roof triangles as the camera moved, letting sunlight
through a solid roof. The extra depth leaves the 250 m draw range unchanged.

`-- --view=lat=<deg>,lon=<deg>,ground=<m>,heading=<deg>,pitch=<deg>,hfov=<deg>
--size=<w>x<h> --shot=<png> --quit` (natively only) takes one screenshot
from an exact camera, a photo's, for comparing the game with it
(scripts/view_shot.gd; docs/SHOOTOUTS.md, 6.5). Take it with
`node tools/shot.mjs --godot=<Godot.app> -- <these arguments>`: on macOS it
starts Godot in the background through `open` (Godot can still come to
the front when its window opens, for up to about 2 s as measured; the shot
then hands the focus back to the app that was in front, docs/SHOOTOUTS.md
6.5), and reads the outcome from the picture and its sidecar (`--direct`, and other platforms, run
Godot itself). A shot takes no keyboard or mouse input until it is saved,
so a stray key cannot change the picture: `alt=<m>` instead of
`ground=` for a height in the world's frame, `vfov=` instead of `hfov=`
for the field of view across the height; heading clockwise from north,
pitch up from level. `--top=lat=<deg>,lon=<deg>,width=<m>` instead looks
straight down, orthographic, north up. The picture is drawn by a viewport
of its own (no player figure, cars, debug text or buttons) once loading
round the camera has settled, and `<png without .png>.json` beside it
records the camera, the place's data hash, the build line, the game's
commit, the loader's drawing settings, the capture profile as applied and
what was in view. The game's base look is stated once, in
`ViewShot.CAPTURE` (environment, sky, camera attributes, 3D view, sun):
the player's view is built from it plus the player's own extras (the web
build's light and the draw
distance), and every shot is drawn by it with objects of its own, so
nothing the player's view adds reaches a shot; the shared lighting (the
sun, any other light, two project shadow settings) is checked and the shot
refused when it differs (docs/SHOOTOUTS.md 6.5, The capture profile);
`--draw=` and `--rings=` other than the profile's are refused in shot
mode; `--pink` is its flag mode: the back faces green, the sky untouched,
the green pixels counted into the sidecar's `flag` and any of them failing
the shot (exit 3; the picture check, `tools/picture-check.mjs`). `--marks=<file.json>` draws magenta balls at given latitudes and
longitudes for checking the camera's maths (`node tools/view-camera.mjs
check <png>`). One time limit covers the whole shot (`--view-timeout=<s>`,
default 300). With `--quit` it exits 0 when saved, 2 for a bad request, 3
when the shot failed or timed out (a failed tile above T0 makes the shot
wait out its time limit, no picture, the tile not named: PHP-163), 4 when saved but the camera's point is
outside the place's data (the sidecar's `failure` says why); `--measure`
does not run then. Without `--quit` the game goes on afterwards.

`-- --measure --quit` prints one `MEASURE {json}` line after loading and
settling: build time per level-0 quarter (parse, mesh, shape, records),
the loader's counts (tiles per level and state, files and bytes,
builds and their times), frames while loading, frame time, draw calls,
triangles, memory (static, video; on the web the JavaScript heap and the
WebAssembly memory), which physics engine runs (by behaviour), and the
load milestones (`load_marks`; on the web with the page's clock,
`performance.now()`). `--shot=<png>` saves the frame too.

## Tests

**Every test at once, the way a release is checked:** `tools/godot-tests.mjs`
runs, one at a time and each with a deadline, the root `npm test` and every
Godot test (the 3D Tiles converter and its node test are gone, PHP-218); no web test (Web is postponed,
below). Its list (in the script) holds each test's command and
arguments; the sections below say what each test checks and give the options
the list does not use. It prints one line per entry (`PASSED`, `FAILED`,
`NOT RUN`, `RED`) and a last line that says how the run went:

```
caffeinate -s -i node tools/godot-tests.mjs --godot=<binary> --earth-real=<the world tree's tileset.json> \
  --out=<dir for logs and the worlds built first> [--only=<entry or test>,...] [--fail-fast]
```

`--fail-fast` ends the run at the first entry `FAILED` or `NOT RUN` (a
declared red goes on): its log's last lines printed, every later entry
`NOT RUN` (interrupted), exit 1.

`--earth-real` is a built world tree (`pipeline/build-slice.mjs <place>
<dir>`: `<dir>/tiles/tileset.json`, its `stats.json`, `drive/` and
`world.json` two directories up), the one world every Earth test loads; the
tests that need what one place cannot give build a made-up world tree first
(`tests/made-up-world-tree.mjs`: two places, a band at 80° N and 70° S, a
200 km strip along 80° N, a world with no water level).

| Exit | The run |
|---|---|
| 0 | a whole run: every entry ran and passed (`ALL RAN AND PASSED`) |
| 1 | not green (`NOT GREEN`): an entry `FAILED` or `NOT RUN`, the run interrupted, or an entry chosen without a result (named); or a run limited by `--only` with an entry `RED` |
| 2 | bad arguments: nothing ran |
| 3 | a run limited by `--only` (the entries named): every entry it ran passed (`PASSED, ONLY <names>`) |
| 4 | a whole run, every entry ran, none `FAILED` or `NOT RUN`, declared reds among them (`ALL RAN, ONLY DECLARED REDS FAILED`) |

A declared known failure (`RED`: the list names its reason and the exact
failures it may have, the test place's) is no pass. An entry whose input
is not given, or names a directory that is not there, is `NOT RUN`, naming
the input. A declared red that fails
in any other way (a failure not declared, one missing or listed twice,
anything printed after its final line), or passes, is `FAILED`: update the
list. A file under `game/tests/` that Git sees and the list does not
name fails it before anything runs, and fails `npm test`
(`tests/godot-tests.test.mjs`).

**Web is postponed** (the owner, 2026-12-12: unshipped; postponed since 2026-12-02,
"with no web check kept running meanwhile"): no web check runs, and the
web build is gone with its tests (the suite's web group and `game/tests/web/`,
the suite's `--web` and `--playwright`, which the suite refuses
as unknown, and the node tests of the web build), the game's web page and
transport, the web export presets, the export script and the site tools.
The existing web demo stays frozen. Static documentation updates on
worldkit.build leave its player and data unchanged. Web game work is postponed, and bringing it back is a
ticket of its own, starting from the history (`git log --grep=PHP-227` and
the unship commit on main).

**Choosing checks.** No tool chooses them: run what the change can break.
Beside whole `npm test` and the suite's
entries (above) there are two more checks.

The validators, for a change to what a world tree's files hold: the six
made-up edge worlds written fresh, then each run through the 3D Tiles and
glTF validators (one world tree a run; its last line `OK: no validator
errors`):

```
node tests/cesium/make-worlds.mjs --out=<dir>
node tools/validate/validate.mjs <dir>/<world>
```

The build comparison, for a change to the pipeline that should leave its
output alone, or change only named files:

```
node tools/compare-builds.mjs --base=origin/main --head=<branch> --out=<dir>
```

It writes the made-up places itself, from the checkout's fixtures
(`MADE_UP_PLACES` in tools/compare-builds.mjs, into `<out>/inputs`).
`--places=<places.json>` gives another list: `{"places": [{"name":
"parts", "place": "<dir>/place.json", "args": ["--grade"]}, ...]}`, a name
one plain path segment (letters, digits, `_`, `-`; not `src-base` or
`src-head`).

Not in it: the world tree given as `--earth-real` and the made-up world
trees the tests write first: an `IDENTICAL` says nothing about them
(PHP-181).

The tool takes each commit's tree with `git archive`, installs its
dependencies (`npm ci`), builds every place with both and compares every
file the builds write, dot-files too. It refuses the same commit on both
sides. Its lines: `SAME`, `DIFFERS <file>` per file, `NOT BUILT <side>:
<why>` (a crash, a place not there, no files), `FAILS ITS CHECKS` (below),
then `IDENTICAL` (exit 0) or `NOT IDENTICAL` (exit 1). A build that fails its own checks (exit 1, its verdict, `the
build fails: N reasons (above)`, its last line) is still compared, its
verdict with it: a verdict on one side only or a different one is
`DIFFERS`; the same on both sides is said on its own line and in the last.
Left out, by name, only the build's own clock and memory readings, which
differ between two builds of the same inputs (measured: a made-up place
built twice from one commit differed only there): `fit.json` `seconds` and
`field.seconds`, `stats.json` `seconds`, `peak_resident_mb` and every
tile's `quarter_seconds`. Those two files are compared as parsed JSON with
those fields removed (written again and compared); every other file byte
for byte. What the game tests read of a built place (read from the code):
`tiles/` (the world tree), `drive/drive.json` (the drive tests; version 2,
each start a latitude and longitude, read with no world.json), `stats.json` (earth_place_test `--stats`). The other
files are read by no game test and compared anyway.
Measured on 2026-11-27: the five places, 249 files, in 50 s for both
commits at load 4 to 7, and in 97 s at load 10 to 33.

**Main builds.** After a landing whose plan requests a build, the
lead runs, by hand, `node tools/main-build.mjs "${WK_MAIN_BUILD_ARGS[@]}"`
(paths.example.sh) in the background; it builds origin/main of the harness
and the places, joined, `--grade` (and the arguments' `--start=<code>`, where the
place's default start cell has no road for the car), under the lock, into a
store keyed by its inputs (the commits, the data's bytes, node's and
osmium's versions, the options; reused when built; the newest 3 kept). The
same arguments with `--print-latest` name the build of main now, and with
`--for=<harness commit> --places-sha=<places commit>` (both named, never
guessed) a branch's base: the "before" a branch or review compares with;
when that build is in progress, not complete or never built, it refuses,
saying which, and never names another (the tool's header). When a later task needs a skipped baseline, build those exact inputs
before comparing. Never substitute a different commit. A queued build
takes the first slot free (the second or third before the first) whatever
else is running, and is a joined build: it adds to the memory risk below.

**The known-red list**: only the reds declared, each with its ticket.

- Godot tests: the entry's `red` in tools/godot-tests.mjs, shown as `RED`.
  A whole run on main exits 4 while one stands.
- `npm test`: tests/declared.mjs. A known red is node's own todo,
  `test(id, { todo: "KNOWN RED <ticket>" }, fn)`, which does not fail the
  run; a skip is node's own skip, `test(id, { skip: "NOT RUN: <reason>" })`,
  for a thing we never intend to build. "Not yet" is a known red, never a
  skip.

**This machine's practice** (one laptop shared by several agents):

- At most three heavy jobs on the machine at once. Run a heavy job as
  `node tools/machine-lock.mjs run --name=<who> -- <command…>`, with
  `WK_MACHINE_LOCK` set to the machine's one lock file (paths.local.sh).
  It takes the first free of three slots, or waits for one (saying who
  holds them once a minute, giving up after 60 minutes), waits until the
  machine's CPU usage is below 50%, runs the command, ends what the
  command leaves running and releases the slot. `status` names each slot's
  holder. A heavy command run outside the lock refuses (exit 2) and prints
  itself wrapped in that `run`.
- **Known risk, memory:** three joined builds at once may not fit
  (measured: 10 cores, 32 GB, 2.6 of 4 GB swap in use with two cell builds
  of about 3.5 GB RSS each; build-slice runs with
  `--max-old-space-size=14336`). Nothing guards memory: do not start a
  third build beside two.
- **Timed tests.** Some tests' verdicts depend on how fast the machine
  runs (the list: tools/lib/timed-tests.mjs). On a busy machine run whole
  `npm test` as `npm test -- --skip-timed` and the suite with
  `--skip-timed`; both name what they left out.
- Window tests open one Godot window at a time.
- The suite runs under `caffeinate -s -i`, on mains with the lid open: it
  holds off idle sleep, not a lid closed on battery.

**The window tests** (`surface_decode_test:forward_plus` and
`:gl_compatibility`, `swatch_mapping_test:forward_plus` and
`:gl_compatibility`, `shadow_test:forward_plus`,
`shadow_test:gl_compatibility`, `view_capture_test`, `shots`, which read
the pixels of a real window, and `capture_test`, which clicks in one: the
mouse captured, the camera turned, Esc freeing it) run without `--headless`, one at a time like every entry. Where no
window can open they are `NOT RUN`, naming why, and the run is not green:
`WH_NO_WINDOW` set (to see that case on a machine with a desktop; it never
passes them), on macOS a session without the desktop (`launchctl
managername` not `Aqua`: over ssh, a launchd job), on Linux neither
`DISPLAY` nor `WAYLAND_DISPLAY` set. On macOS Godot takes the keyboard
focus when its window opens. The list passes each window test the app in
front at its start (`--give-focus-to=<bundle id>`), and the test hands the
focus straight back (`tests/support/window_run.gd`, as a matched-view shot
does): Godot was in front about 0.6 to 1.2 s per test instead of the whole
test (measured 2026-11-24, polling every 0.1 s). The window then stays
behind the app in front, and macOS stops drawing a window that is wholly
covered or minimized; the test then draws each frame itself
(`RenderingServer.force_draw`), off screen. The pictures are the same:
measured, shadow_test's numbers identical on both renderers, and 48 to 70
of its 70 frames identical byte for byte with a normal window's.
Tried and dropped (2026-11-24, macOS 26, Godot 4.7.2): every window opened
took the focus for the whole test: a normal one, `display/window/size/no_focus`
(the window unfocused, its app still in front), borderless, placed far
off screen (macOS keeps it on screen), started with `open -g -j`; a
minimized start (`display/window/size/mode=1`) kept the focus away but came
up minimized once in six; minimized from the script stopped drawing (the test
hung); a small window makes small frames (the tests read the window's own
pixels); `--embedded` (undocumented, for the editor's game view) crashes
without the editor. Godot 4.7 has no GPU drawing without a window on macOS
(`--headless` is the dummy renderer).

**One Godot test:** `tools/godot-test.mjs` (from the repository root; the
Godot binary is `--godot=<binary>` or `WH_GODOT`):

```
node tools/godot-test.mjs [--godot=<binary>] [--deadline-s=<s>] -- --headless --path game --script res://tests/<test>.gd [-- <the test's options>]
```

Both commands judge a Godot test the same way (`tools/lib/godot-run.mjs`):
it passes only when the test's own final `<test>: PASS` line is there,
Godot exits 0, no error is logged after that line and Godot never warns of
a thread left unjoined. A test that quits on purpose with something left at
exit declares each line it expects after its final line (`EXPECTED AT
EXIT: <start of the line>`, printed before it); each declaration excuses one
such line and must be met. Godot exits 0 when a
test's script, or a script it loads, fails to parse: the test never ran,
and only the missing line shows it ("did not run to its end"); a bare
`godot ... --script` run, judged by its exit code alone, can pass a test
that never ran. Godot runs in a process group of its own with the Godots a
test starts (`honesty_test` and `view_capture_test` start child Godots); past the deadline, or when the run is interrupted,
that group is ended (SIGTERM, then SIGKILL) and the run is "not run". A
test that exits leaving a process of its group running fails. The deadline
is `--deadline-s=<s>` (a positive number of seconds up to 2147483, what a
timer holds; anything else is refused), else 3900 s: above the longest
time limit a test sets itself (the fuzzing's 3600 s, plus `test_run.gd`'s
15 s kill grace), so that a test's own limit, which names the sections
still open, ends a hang first; the runner's deadline ends what that one
cannot see (a hang before the test's run starts or after it ends, and its
child Godots).

Both commands end the group too when their own output closes (a reader
gone: EPIPE) or they meet an error of their own; a process of the group
that could not be confirmed gone fails the run with its pid, and
`godot-tests.mjs` starts no next test while it runs.

Known limits: a process that leaves the group (a session of its own) AND
closes its output is not seen (one that keeps the output open fails the
run); the runner does not judge
engine `ERROR` lines before a test's final line (only `ERROR`, `SCRIPT
ERROR` and `USER ERROR` lines after it): the test's own run fails for the
errors it sees, but one printed before it starts (a GDExtension that does
not load) fails nothing; the list check does not see a test file Git
ignores, and counts a tracked test deleted from disk as there (its entry
then fails when run).

A world without a water level (its tileset's `water_level_m` left out,
docs/TILES3D_FORMAT.md) has no water (`TreeSource.has_water` false; one that
is not a number is refused, naming it). The fall resets of the player and
the cars (`main.gd`, `_guard_player`, `_guard_car`, `fall_floor`: 3 m below
it) follow one rule in every world, water or not: the lowest point of the
last built tile they were over (while over one, the deepest built there,
`WorldLoader.floor_under`; a tile's lowest point is its meshes' least
quantization `t_y`, `Tiles3DBuild.low`, skirts included). On flat ground a
fall through a hole is caught within metres; on a slope the tile's lowest
point can lie far below the hole (the tile's whole drop, plus its skirt),
and the fall runs that far first. The sidecar's `water_level_m` is null without
water; the red box over a failed tile and the overview camera's aim stand
at the start's height. The edge walls do not read it: they follow the
ground.

Every test below fails (exit 1) when a script error happens or one of its
sections does not run, never only when a check finds a fault. A GDScript
error ends only the function it happens in and the caller carries on, so a
test once printed `FAILURES: 0` and exited 0 with a whole check never run.
`tests/support/test_run.gd` stops that: a test names the sections it must
complete; each section either says it is done or says
`not run: <section>: <reason>` (the place lacks what it needs: no wall, no
context cells, no pieces); and at the end the run fails for every error
logged while it ran (script errors, `push_error`, engine errors), every
section that neither finished nor said why (a crash, an early return) and
every section not run, unless the caller declares it not applicable:
`-- --not-applicable=<section>,<section>` (a name that is no section of the
test fails too). Each test hands its body to the run, which writes the
test's report (`--out`) after it: an error there fails the run too, and
the run still ends. A time limit (each test's own, `--time-limit=<s>` to
change it, real seconds) ends a run that hangs, failed, naming the
sections still open; one stuck in a loop that never yields is killed by a
watchdog shortly after (a non-zero exit). A test that checks for errors (a
reader's refusals) expects them one refusal at a time and checks that each
made exactly its own error. Each test prints its sections at the end, then
`FAILURES: <n>` and `<test>: PASS` or `FAIL`. No test carries one place's
coordinates: what a test needs from a place (a wall, a piece, the tallest
building) it finds in the place's own data by a rule, and a check that
gets nowhere near its target (a car stopped short, a player blocked) has
tested nothing and fails.

`tests/honesty_test.gd` (run by the list)
checks that mechanism without data: it runs a small test as a child Godot
that passes, crashes (before or after an `await`, in its main coroutine,
writing its report), returns early, says a section did not run (declared
not applicable and not), logs an error, logs an error it expects and an
extra one beside it, fails a check, hangs awaiting (ended at its time
limit) and hangs in a loop (killed), and each must exit as it should.

`tests/car_barrier_test.gd` (run by the list; no world)
drives both cars at thin barriers on flat ground the test builds. The
barriers are boxes as a level-0 tile of the world tree carries them (one
per segment by the writer's rule, `pipeline/lib/tile-meshes.mjs`
`barrierBoxes`), each standing as the convex hull of its eight corners on
the barrier layer, as TilesLoader stands a tile's barrier hulls: a straight
fence 0.09 m thick and 1.7 m tall, a straight hedge 0.8 m thick and 1.2 m
tall, and a fence turning 90 degrees, all in 5 m segments. Each car, settled
on its wheels, is set going at 0.5, 1 and 1.5 times its `TOP_MPS` with full
throttle, 10 m short of the barrier: at the straight ones at 90, 45 and 15
degrees from both sides, and into the corner's inner side. A run fails when
it does not reach the barrier within 2 s, or reaches it under 85 % of the
speed asked, so nothing is skipped; and, on every physics tick for 1.5 s
after it reaches it, when the centre of its lower hull is on the barrier's
far side, or when any part of its hulls more than 0.1 m under the barrier's
top stays more than half the box and 0.15 m past the line for more than 2
ticks in a row. A one- or two-tick overlap while the solver pushes the car
back out is contact, not a fault; going through, or an overlap that lasts,
is. It prints each run's impact and worst overlap (how far its hulls got
past the far face, for how many ticks), and the worst of all runs. Its
sections: `build`, `fence`, `hedge`, `corner`.

Faults the review of the earlier barrier check found that this test does
not cover (it is flat ground, cars on their wheels):

- the raycast car's suspension rays take a fence's top for ground;
- wheels, and a body tipping over, cut 0.17 to 0.45 m into a fence's top,
  measured from starts in the air only;
- a fence at the foot of an embankment stands too low on its uphill side;
- ground shapes join one shared body in the order they arrive, so the
  physics varies from run to run on a place.

`tests/shot_input_test.gd` (run by the list; its options: `[--world=real --world-file=<tileset.json> --view=<a view in it> --shot=<file.png>]`)
checks that a shot takes no keyboard or mouse input
(`ViewShot.hold_input`): input held reaches no node, let go it does; with
a built place and a view, that the game in shot mode holds input from its
first frame and the keys that change the drawing (O, L, P, `[`) and a click
change nothing (it stops before the picture; nothing is saved). Exit 1
when a check fails.

`tests/view_capture_test.gd` (run by the list; a window, never
`--headless`; no place) checks the capture profile (`ViewShot.CAPTURE`;
docs/SHOOTOUTS.md 6.5) on a made-up scene: `--draw=`, `--rings=` other
than the profile's refused by name, `--pink` taken as the flag mode and
its pixel count on made-up pixels (`arguments`); the game's
sun with any stored property changed (colour, energy, bias, shadow mode,
visibility, ...), turned through its parent, a second light in the world
and each of the two project shadow settings refused by name and no
viewport made (`sun`); the sidecar's `capture` block holding the profile's
name and every value of it as applied and nothing else, a value changed
after the build on each object shown in it, the top view without haze
(`capture_block`). On static meshes, turning on SDFGI must change more
than five times as many pixels as two identical shots differ by
(`indirect`). On the same meshes made dynamic to exclude voxel bake
noise, the profile and picture of a perspective and a top view, each
made before and after the change, must stay byte for byte unchanged when the
game's environment, its camera attributes (depth of field, auto exposure)
and the window's anti-aliasing, TAA, 3D scale and debanding are changed,
while the window's own picture changes
(`isolated`). Exit 1 when a check fails.

```
node tools/godot-test.mjs -- --path game --rendering-method gl_compatibility --script res://tests/surface_decode_test.gd [-- --out=<prefix>]
```

(run by the list on both renderers, `surface_decode_test:forward_plus` and
`:gl_compatibility`, with a window; no data, about 5 s) draws a box the
game's way with a surface's roughness and metallic bytes and compares it,
pixel for pixel, with a reference shader written in the test given the
values the bytes mean (docs/CHUNK_FORMAT.md, Tiles, Roughness and
metallic); the bytes swapped and a 0 byte read as the value 0 must differ.
It is the only test that sees the shader's decode.

```
node tools/godot-test.mjs -- --path game --rendering-method gl_compatibility --script res://tests/swatch_mapping_test.gd [-- --out=<prefix>]
```

(run by the list on both renderers, `swatch_mapping_test:forward_plus` and
`:gl_compatibility`, with a window; no data, a few seconds) draws quads
the game's way in its textured material with a made-up swatch of white and
black stripes (walls facing 0, 30, 45 and 200 degrees, a roof) and checks,
at points a quarter and three quarters into a tile, that the picture is
light and dark as the face-aligned mapping says (docs/LOOKS.md, Textures):
u to the right seen from outside, v down the height, a roof's u east and v
south, one tile TILE_M metres from the tile's own origin. u mirrored, half
the tile size and v upside down must each give wrong points.

```
node tools/godot-test.mjs -- --path game --rendering-method gl_compatibility --script res://tests/shadow_test.gd -- --world=real --world-file=<tileset.json> [--out=<dir>]
```

(run by the list on both renderers, `shadow_test:forward_plus` and
`shadow_test:gl_compatibility`, with a window: the window tests above; by
hand, add `--give-focus-to=<bundle id>` after the second `--` to have the
focus handed back to that app) turns the camera
in place through seven headings at a spot in the tallest building's
shadow (chosen by rule, in the script) and 20 m east, west, north and south
of it, and reads points on a 3 m grid on the roofs and ground around in
every frame that sees them: a point's brightness may not change with the
view (a point jumps when its range is over half of that viewpoint's own
lit-against-shadow brightness difference; more than 2 % of points jumping
fails), and each spot must show a shadow (5 to 95 % of its points in one,
drawn 0.05 darker than the lit ones; with no shadow drawn there is no
difference to measure jumps against, and the spot fails for that alone).
The frames are the 3D view alone (the game's 2D layer hidden; any 2D still
drawn stops the run, not run). Edges of the scene itself put a point's pixel
either side by a fraction of a pixel, whatever the shadows do, so they are
left out, never shadow edges: grid points within 0.5 m of a step (a wall's
foot, a roof's edge, a kerb: the surface there over 0.3 m higher or lower)
are not used, and at each heading the view is drawn again with the sun's
shadows off and a point's frame is judged only where that picture is one
colour within 2 px of it (any colour channel varying by less than a jump:
lit wall and lit ground can be equally bright in different colours). Acne,
swimming and cut shadows are not in that picture and are always judged.
On one place on 2026-11-24, Forward+ healthy: 0.0 to 0.7 % jumping;
Compatibility healthy: 0.0 to 0.7 %. Broken on purpose, Forward+ fails by
its jumping share: shadow bias 0 and normal bias 0, 23.5 to 41.8 % at every
viewpoint; bias 0 and normal bias 0.5, 9.2 to 18.0 % at every viewpoint;
the sun's shadow cut at 70 m, 4.2 to 19.7 % at every viewpoint; one
orthogonal split with a 256 px atlas, 2.5 to 3.5 % at three viewpoints (0.8
and 1.9 % at the other two); shadows off fails as no shadow drawn at every
viewpoint. Before this, the debug text's backing and the where-on-Earth
panel drawn over the frames made it fail on main at every viewpoint (5 to
11 %), and scene edges at one to three (2.4 to 3.8 % on Forward+; one,
3.2 %, before the magenta ground too).

`tests/player_speed_test.gd` (run by the list on the world tree;
`--world=real --world-file= [--walk-run=<walk>,<run>]`) holds each mode
and step on a flat box made in the test and checks its speed within 2 % of
the table's, E and Q through the steps, the jet shown from 150 m/s and the
capsule below; then in the game, at 1,000 m/s, flies straight down and at 45
degrees onto the ground at the player's start and level square into the
tallest building piece round the car start (chosen from the level-0 records,
the heading by a ray that must meet that piece): stopped, never under the
ground by more than 0.1 m, never inside a piece, position finite, never put
back. The dive and the approach start inside the data, whatever the place:
the heading with the most room inside the data's edge whose path the
capsule crosses untouched; a place too small for the top step's run-up is
flown at the highest step that fits, and the output says so ("smaller
step"). `--walk-run=1.4,5` runs the speeds with a person's walking and
running speeds instead of `SPEEDS`' (nothing else reads those numbers).

`tests/flight_test.gd` (run by the list with `--max-fps 60`; `--world=real
--world-file= --tiles-rebase-m= --speeds=<steps> [--past-edge] [--out=<jsonl>]`) flies the
player level across the place at each step given and reports what streaming
did (level 0 drawn under the player, the level-0 ring built, the backlog,
level-0 tiles requested and let go unseen, frame times, re-bases, memory);
it fails when the place stops or an error is logged, when the jet is not
shown (and the capsule hidden) on every frame of a flight at 150 m/s or more
or is shown below. With `--past-edge` it continues north another 10 km
and checks that leaving the former place rectangle causes no reset.

`tests/start_ground_test.gd` (run by the list on the real world) resets the
game to a start between the places, where nothing is built, with the held
start's limit lowered to 5 s: the game must stop, saying the start has no
ground and where, with no player let go.

`tests/host_test.gd` (run by the list on a made-up world tree of two places
with a pond, written first by `tests/made-up-world-tree.mjs`;
`--world=real --world-file=`) drives the host interface (docs/HOST.md)
through its dispatcher: every command and its refusals (`load_world`,
deleted with the stages demo, refused as an unknown command), the camera
asked for from above before the world is in (never the player's view
first), the UI groups (the developer overlay off by default, each group
alone, all hidden draws nothing, a put-back notice drawn by the base UI and
sent), the unknown ground's colour on loaded and later tiles and the cells
with no tiles, the camera from above (input ignored, the pin, pan and zoom
limits, a tap), a file that did not load told and shown, go_to a start and
a point (input the host held let go), from above a click on water (the pin
stays, said; no put-back after), far off a click on ground and on water not
loaded yet (Walk around lands there, or is refused on water, the view
staying above), input, and a fall with no put-back point (the game stops,
saying so).

The view line (`ViewLinks.shot_line`, made every frame by main.gd `view_line`, drawn by the where indicator):
`--view=lat=..,lon=..,alt=..,heading=..,pitch=..,vfov=.. --size=<w>x<h> [settings] [--above] --world-file=<tileset>`,
in every mode: the shot tool's own arguments and nothing else (`alt` is the world's height, `vfov` the
camera's). Pasted after `node tools/shot.mjs -- --world=real` (the one world kind, so the line leaves it out)
it draws the frame again. Where no camera is known (loading, a stop) it says why. What changes a frame, and
whether the line carries it (the round trip below, 2026-12-11):

- **The camera** (`--view=`) and **the view's size in pixels** (`--size=`): the shot tool needs a size (its
  default is 1280x800, not the window's), and a screenshot's own size is not the game's: twice it on a Retina
  screen, or cropped.
- **The world, named once:** `--world-file=<tileset>`, its path. On a main build the path holds the store key
  (tools/main-build.mjs). The game's build id is not carried: it names the code (the commit, or the web
  pack's hash), not the world. A path under the scratch folder is written `$WK_SCRATCH/<the rest>`
  (`ViewLinks.shell_path`, with the game's own `WK_SCRATCH`, the one paths.local.sh exports), which a shell
  with paths.local.sh sourced expands back to the path; any other path, or a game started without
  `WK_SCRATCH` set, is written whole. No other folder is shortened.
- **Carried: the start options** `--force-level1=`, `--false-colors` and `--unknown-ground=`, as given (main.gd `drawing_args`).
- **Left out: the drawing settings the shot tool has no argument for** (docs/SHOOTOUTS.md, Refused options and
  The flag mode): the draw distance and the ring scale (`--draw=`, `--rings=`: the shot tool refuses any but the
  profile's), the tint (`--tint`, L: it has no such argument), the hole view (`--pink`, P: the shot tool's `--pink`
  is its flag mode, not the hole view). A frame drawn with one of them is not reproduced exactly by the line.
- **From above, `--above`** (a view shot's own argument, on top of main's view_shot.gd): the same six camera
  numbers on the jetpack are streamed round the player, from above round the point looked at (main.gd `_focus`).
  With `--above` the shot streams round where the look meets the ground (ViewShot `focus_xz`, AboveCamera's
  geometry) and draws no haze, as the game's view from above (docs/SHOOTOUTS.md, 6.5), with the game's shadow
  reach from above (`AboveCamera.SHADOW_PER_DISTANCE`; ViewShot `build` sets it, `save` puts the sun back).
- **Left out: the actors** (the player, the cars, the pin from above). The shot tool draws none: they are not
  the world, they move, and drawing them would need their poses in the line.
- **Left out: the web's lighting** (lower ambient and sun on the Compatibility renderer). Web is postponed
  (Tests: Web is postponed): no screenshot comes from it now. Not measured.
- **Dropped (not needed to draw the frame):** the mode, the speed, the T2 address of the point looked at (it
  repeats `--view=`'s latitude and longitude, coarser), `--world=real`, the build id.

`tests/where_indicator_test.gd` reads the indicator's label text, parses it back with `ViewShot.from_args` on
a made-up world tree, on foot, on the jetpack, flying (the player held still in the air), in a car and from
above, once the indicator shows, with the drawing settings changed and not, and checks the camera within 0.03 m and 0.03 degrees, the settings, the world file (expanding in
`/bin/sh` with the game's `WK_SCRATCH` to the game's; with `WK_SCRATCH` set to a folder holding it, written
`$WK_SCRATCH/...`), `--above` exactly from above and the point the shot streams round against the game's (within 0.5 m); that the line holds nothing else (no `--draw=`, `--rings=`, `--tint`, `--pink`); that the indicator is in no group
(shown with the overlay off and every group hidden), takes no clicks, is monospace, never cut, its digits at
least 12 px on screen at 640x400 and 1280x800, and that no other visible control meets it with a long notice
and the debug text shown; it runs on a desktop and on a touch screen (`where_indicator_test:touch`: the
indicator on the bottom edge between the stick and the buttons, clear of every touch area and label, below the
view's middle). Its `input` section: Cmd and Shift held (as for Cmd+Shift+3), a small mouse turn and a key held
leave it shown every frame, in the UI with its line made; a finger on a touch screen too. On the jetpack and in
flight (physics on, no key held: the player sinks) it shows.

The round trip, measured 2026-12-11 at the default settings (made-up world, 1280x800, the frames the
indicator shows in: held still): the label's text read back, pasted into zsh with paths.local.sh sourced after
`node tools/shot.mjs -- --world=real`, and the shot compared with the game's frame (its actors
hidden, the indicator's rectangle blacked out in both; pixels differing at 5 % of 1,024,000): walking 28 to 67, jetpack 60, flight 20 and 46, car 23 to 51, 640x400 4; every shot exit 0 and from above with `--above` 100 at 400 m and 32 at 800 m, exit 0 (without `--above`: 44,057 and 44,920, exit 4; measured 2026-12-12 on main's view_shot.gd). The drawing settings changed (`--draw=`, `--rings=`, `--tint`, `--pink`) are not in the line and the shot does not draw them.
Rows at 1280x800 (a world under the scratch folder, `$WK_SCRATCH/<run>/where-world/tileset.json`): 2 on a desktop, the path whole on its own row; 3 on a touch screen in a car (its right edge is BRAKE's, the button drawn there: the path whole); 4 at 640x400. A main build's world word is 124 characters (`$WK_SCRATCH/main-builds/<64-digit key>/out/tiles/tileset.json`), a desktop row at 1280x800 about 91: there it is cut once, 3 rows (counted, not shot).

`tests/view_links_test.gd` (run by the list on the world tree) checks the view's viewpoint and its Street View and Google
Earth addresses (docs/HOST.md, `view_links`): the heading both ways, the
pitch and the addresses of made-up viewpoints written out; on foot facing
north, east, south and west at four pitches, in a car at four headings, and
from above (heading, pitch, the camera's own position, the point looked
at); the link offered (Street View on the floor and in a car, Google Earth
in the air and from above, switched after half a second held); the developer
overlay's buttons (a stand-in for the browser; it has no readout of its own: the where indicator is the one), and the cost of a published viewpoint (its `refused` section does not apply:
every world has a viewpoint; `--not-applicable=refused`).

## Provisional

- One file per tile and level: on the web each `HTTPRequest` needs several
  frames, so eight in flight fetch about 80 files a second. Packs would cut
  the requests.
- Far buildings are individual shells at every level (no merging yet).
- No context-margin data yet: `--context-beyond` demotes cells of the
  place's own data to stand in for one.
- Only level 0 collides; the walls along the data's outer edge and the
  fall reset stand in for what lies beyond it.
- Normals: area-weighted per surface in GDScript (`SurfaceTool`'s
  `generate_normals()` weights faces equally), one-sided at quarter edges.
- Buildings are flat-roofed prisms, collision by convex pieces of the
  footprint; barriers are boxes per segment, overlapping by their
  thickness at bends, sheared so their ends stand vertical, each colliding
  as the convex hull of its eight drawn corners (`pipeline/lib/tile-meshes.mjs`
  `barrierBoxes`; car_barrier_test).
- The rigid-wheel car's spring, damper, drive and brake are forces this
  script applies; its steering closes the front joints' limits on the angle
  each tick.
