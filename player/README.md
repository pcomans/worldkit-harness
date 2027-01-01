# The Worldkit player

The game you walk, drive and fly through a Worldkit world in. It is written
in Rust with [Bevy](https://bevy.org) and [Rapier](https://rapier.rs), and
the same code runs natively on macOS and in a browser with WebGPU.
[Try it in Chrome](https://worldkit.build/play) on a computer with a
keyboard and mouse.

The player requires a GPU for play, screenshots and films. If the graphics
backend selects a CPU adapter, startup stops before the world opens and names
the adapter. In a container, expose the GPU device and install its driver.

On a Linux machine with no screen, `--shot` still needs a display that can
show GPU frames. Weston's headless backend is one. Xvfb is not: the player
stops there with "Fallback system failed to choose present mode".

```sh
export XDG_RUNTIME_DIR="$(mktemp -d)"
weston --backend=headless --renderer=gl --width=1920 --height=1080 --socket=shots --idle-time=0 &
sleep 3 # its socket has to be there first
WAYLAND_DISPLAY=shots cargo run --release -- --world "$OUT" --size 1600x900 --shot view.png
kill %1
```

| Key | On foot and in the air | In the car |
| --- | --- | --- |
| W A S D | Walk, or steer the jetpack | Drive |
| Shift | Run | |
| Space / C | Fly up / down | Space is the handbrake |
| F | Get in the nearest car | Get out |
| Esc | Menu: teleport, time of day, graphics, controls, credits | The same |

While buildings close by are still loading, a small sign in the top right corner says so and blinks
softly: "Loading buildings", beside three of them. A plain or missing building is then still on its way.
A landmark stands in its simplest version until the one for this distance is ready. Loads of less than a second do not show it, nor do pictures and films. For what could not be loaded
there is a message at the top instead.

## Run it

You need [Rust](https://rustup.rs); `rust-toolchain.toml` picks the version.
It opens a world you built, by the folder the build wrote:

```sh
cd player
cargo run --release -- --world "$OUT"
```

`OUT` is the build's absolute output path, the folder that holds `tiles/`.
The tree models and textures come from `$OUT/assets` when the build made
one, and otherwise from this checkout, where
`node tools/world-assets.mjs install` puts them.

It also opens a [published world](../docs/PUBLISHING.md), by its channel: an
HTTPS address ending in `/channels/v1.json`. Either can be set as
`WK_WORLD_CHANNEL` instead. Downloaded files are checked and kept in the
system's cache folder, 4 GB at most.

The player carries ground textures, the undergrowth of woods and the basic
car and street furniture models in `player/streets/`. The world supplies paint and object placement
in `assets/streets/`, material maps in `assets/textures/swatches/`, and
close car bodies and wheels in `assets/models/cars/`. The player requests
a kind of car within 25 m, switches the whole car to full detail within
9 m, and switches back beyond 10 m. The driven car keeps its full detail.
The basic car stays visible while both files arrive. `--streets off` disables
street dressing and uses the simple driveable car.

| Option | What it does |
| --- | --- |
| `--at <lat,lon[,height\|ground[,heading[,pitch]]]>` | Starts there. Without it, the world in `WK_WORLD_CHANNEL` starts at the first place in `WK_PLACES`, and any other at its own first start. A number for `height` is an elevation in the world's own heights (`y`, docs/CHUNK_FORMAT.md, Units and coordinates), not a height above the ground: from inside a hill, `--shot` can save a blank, sky-coloured picture and reports no error |
| `--time <hours>:<minutes>` | The [time of day](#time-of-day), from `06:06` to `17:54`; `16:30` without it. `?time=` in the browser. A `--shot`, `--tour` or `--film` keeps it, and in play it runs on from there |
| `--graphics <name>=<value>,...` | [Graphics and detail](#level-of-detail) for a `--shot`, `--tour` or `--film`, which ignore what the menu saved |
| `--size <width>x<height>` | Window size |
| `--shot <png>` | Saves a picture and reports load and frame times. If the scene is still loading after 90 seconds, it saves a diagnostic picture and exits with an error. Settling and timing a loaded scene can take longer. |
| `--film <route.json> --output <movie.mp4> [--fps <rate>]` | [Record a camera path](#record-a-camera-path) in the native player |
| `--tour <folder>` | Plays a fixed route with the real keys, with a picture of each stage |
| `--streets off` | Plays without the lived-in streets: road textures, markings, parked cars and street furniture |
| `--debug <text,camera,tiles,holes,unknown,reflections>` | Starts with these parts of the [Debug menu](#debug) on, any of them, with commas between |

A teleport flies: up until both places are in view, across, and down, in 1.6 to 6 seconds. The farther, the
higher. Any key or touch skips the rest. Above 5 km it takes a world [seen from
space](../docs/BARE_LAND.md#seen-from-space); in any other, a jump that leads higher is a cut.

`WK_PLACES` lists where play begins, on its first line, and where the Teleport menu can go, one
`name: lat,lon[,height|ground[,heading[,pitch]]]` on each line. A line `[heading]` groups the places
below it: the menu lists the heading, which opens its places. The shared
world's list is kept in worldkit-places, so that every build of the player gets
the same one; the Mac app and the browser version are not built without a list. They also
need `WK_PICTURES`, a folder of JPEGs that the player shows in turn until there is ground to stand on:

```sh
export WK_PLACES="$(cat path/to/worldkit-places/teleports.txt)"
export WK_PICTURES=/full/path/to/worldkit-assets/opening
```

Each is seen for 5 seconds, and which one comes first is left to chance. Name them like `city-hall.jpg`, 1920 by
1080: a phone holds two at a time. Choose views from above or afar. One that looks like play makes people
try the keys too soon. The window's shape decides what is cut off, so keep what matters near the middle,
below the wordmark. The player draws that itself, over a dark shade: leave it out of the pictures.
A run from this folder opens without pictures.

Run the tests with `cargo test`. [`mac-app.sh`](mac-app.sh) builds a Mac app
for this computer only, and [`web/build.sh`](web/build.sh) the browser
version.

Two of Bevy's crates come from our own fork. [BEVY.md](../docs/BEVY.md) says why, how to change them, and
what an upgrade of Bevy touches.

On a phone or tablet the browser version is played by touch: a stick at the lower left, a drag anywhere
else to look around, and buttons for the jetpack, the car and the menu. An iPhone ends a page that uses
more than 2 GB, graphics included, so memory matters there more than speed.

Serve the page with the header `Cross-Origin-Opener-Policy: same-origin`. Safari otherwise opens it in the
process of the page before it. If that was the player too, its memory may still be there, and the two
together can pass the limit. What else is different there, and how to find faults on a phone, is in
[SAFARI.md](../docs/SAFARI.md).

The build is a page and two folders, `program-<digest>` and `files-<digest>`, each named by what is in it.
Serve the folders with `Cache-Control: public, max-age=31536000, immutable`: a second visit then asks only
for the page, and a new worker for nothing. The page itself must be asked for anew every time.

## Time of day

Play begins in the late afternoon and time passes at its real pace, until the sun
is about to set. There it stops: night is not drawn. Esc, then Time of day, moves the
sun to any moment from sunrise to sunset.

It is the day of an equinox everywhere, by the sun's own time: the sun rises at 6,
stands highest at 12 and sets at 18, whatever the latitude, the date and the time zone.
So a time names the same light on every day and in every run. To compare
with a dated photo, pick the time that puts the sun where the photo has it.
[`day.rs`](src/day.rs) holds the sun, the air and what follows from them.

## Debug

Esc, then Debug, shows what helps to find faults in the world. In the browser,
`?debug=text,tiles` stands for `--debug text,tiles`.

| Choice | What it shows |
| --- | --- |
| Demo | Plays by itself: walks, runs, drives and flies at one place of the Teleport menu after another, until a key or a touch takes over |
| Debug text (`text`, F3) | Frame times, tiles by level, tiles still to come or failed, and where you are |
| Camera command (`camera`) | Where the camera is and the time of day, as `--at` and `--time` take them (`?at=` and `&time=` in the browser). With `--shot` it takes this view again; without, you start there on foot |
| Tile outlines (`tiles`, L) | The tiles drawn now, a color for each level |
| Highlight holes (`holes`, P) | Bright green where the ground is missing |
| False colors (`unknown`) | A plain ball for trees of unknown species, and orange for trees and ground the build guessed |
| Jetpack speed | How fast the jetpack flies, from the usual 30 to 1,000 m/s. The world may load more slowly than you fly |
| Level of detail | [How far away things are drawn how finely](#level-of-detail) |
| Open this view in | Street View or Google Earth, in the web browser |

L and P work while the debug text is up.

In Graphics, **Screen-space reflections** lets smooth building surfaces
reflect nearby architecture visible on screen. It starts off. Use
`--debug reflections` (also with `--film`) or `?debug=reflections` to
start with it on. Safari on iPhone hides the switch and ignores the
reflections flag because the graphics device can be lost. Transparent panes stay clear. The switch lasts for the
session. Turning it off stops reflection tracing. The player keeps the
deferred pass until restart.

Near a building the player draws its authored point lights and downward
spotlights. They fade out between 50 and 80 metres from the camera.

### Level of detail

This page of the Debug menu says how far away things are drawn how finely. `--graphics` sets the same for
a scripted run, together with the Graphics menu's `resolution` (percent) and `shadows` (`off`, `low`,
`medium` or `high`, for how sharp they are).

| Choice | `--graphics` | What it does |
| --- | --- | --- |
| Detail | `detail` | How far away each finer level of tiles is used, in percent of the usual. Resolution does not change it |
| Full detail within | `full_detail_m` | The finest tiles are used this near at least. Only they have the windows and facades of ordinary buildings; the next level has plain boxes |
| Trees, cars and street objects | `objects` | How far each is drawn, and drawn finely, in percent of the usual. Finer tiles follow as far as these things need them |
| Shadows within | `shadows_m` | How far shadows are drawn |

These are kept from one run to the next, except on a phone or tablet. There, too much ends the page for want
of memory, so every start begins with the usual again, at half the detail. Debug text shows the distances
that result, for the finest tiles first.

## Record a camera path

The native player renders a silent H.264 MP4 offscreen. It uses the same
world, lighting and camera lens as the game, without the avatar or menus.
Install FFmpeg with the `libx264` encoder and put `ffmpeg` on your PATH.
From `player/`, with `CHANNEL` set to a build folder or channel URL, run

```sh
cargo run --release -- --world "$CHANNEL" --streets off \
  --film route.json --size 3840x2160 --fps 60 --output flight.mp4
```

Omit `--streets off` to draw the streets. For a quick preview,
use `--size 640x360 --fps 15` and a different output name. Defaults are
1920×1080 and 30 fps. Both dimensions must be even. Use
`--graphics shadows=high,shadows_m=500` for sharp shadows that reach far. The camera always renders at the requested pixel size.
The first frame waits for the sky lighting to finish updating.

Save a JSON array like this as `route.json`. Replace the example coordinates
and heights with positions above your world.

```json
[
  {"seconds": 0, "lat": 1.5000, "lon": 2.5000, "height": 100, "heading": 350, "pitch": -25},
  {"seconds": 3, "lat": 1.5006, "lon": 2.5000, "height":  85, "heading":  10, "pitch": -20},
  {"seconds": 7, "lat": 1.5010, "lon": 2.5005, "height":  65, "heading":  45, "pitch": -15},
  {"seconds": 8, "lat": 1.5010, "lon": 2.5005, "height":  65, "heading":  45, "pitch": -15}
]
```

- Use at least two keys. Start at zero and increase time in seconds. The last
  time sets the duration and must give a whole frame count at the chosen rate.
  This example writes 480 frames at 60 fps, with a one-second hold at the end.
- Latitude and longitude are in degrees. Height is an elevation in the world's
  own heights, as in a fixed `--at` view. The camera does not avoid obstacles.
  Heading turns clockwise from north. Pitch is positive looking up.
- Motion eases into and out of the route and follows the shorter turn between
  headings. Add intermediate keys for a long turn. Repeat a pose to hold it.
- For distant buildings, add `--graphics full_detail_m=1500` to keep the
  finest available tiles within 1,500 metres of the camera. This can
  require significantly more memory and loading time.
- The player waits for tiles, textures and props, then advances scene time by
  one frame per capture. A slow renderer increases export time. It needs a
  GPU but no display. A failed asset or a scene or GPU readback taking
  over 180 seconds stops the run. This timeout does not cover FFmpeg.
  A completed take never replaces an existing
  file. Use a new file in an existing directory.

### Inspect a flight

Use the final aspect ratio and frame rate for a small preview. The camera
can pass a wall or lose the top of a building between route keys.

```sh
cargo run --release -- --world "$CHANNEL" --film route.json \
  --size 640x360 --fps 60 --output preview.mp4 --debug camera
```

The player prints one `CAMERA` line of JSON per settled frame, starting
at frame zero. `pose` is the interpolated route key at that instant.
`vertical_fov_deg` and `aspect` describe the lens. Check the matching
preview frames for composition. The picture has no debug overlay.

- `ground_m` and `architecture_m` are unsigned distances from the camera
  to the nearest ground and architectural surfaces in the current tile
  meshes, including neighbouring walls behind the camera. A missing category
  gives `null`. These distances exclude cars, props and trees and do not
  distinguish the inside of a building from the outside.
- `edge_m` is the distance in plan from the camera to the nearest place
  outside the built world, or `null` if none is within reach. Everything
  within 220 m of such a place fades into haze. Inspect the preview for how
  much of that is in the picture.

Tile detail depends on resolution. Use the final size for measurements
of the final meshes. Inspection retains triangle data in memory during the
run and leaves camera positions and timing unchanged.
