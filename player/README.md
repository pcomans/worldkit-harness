# The WorldKit player

The game you walk, drive and fly through a WorldKit world in. It is written
in Rust with [Bevy](https://bevy.org) and [Rapier](https://rapier.rs), and
the same code runs natively on macOS and in a browser with WebGPU.
[Try it in Chrome](https://worldkit.build/play) on a computer with a
keyboard and mouse.

| Key | On foot and in the air | In the car |
| --- | --- | --- |
| W A S D | Walk, or steer the jetpack | Drive |
| Shift | Run | |
| Space / C | Fly up / down | Space is the handbrake |
| F | Get in the nearest car | Get out |
| Esc | Menu: teleport, graphics, controls, credits | The same |

## Run it

You need [Rust](https://rustup.rs); `rust-toolchain.toml` picks the version.
The player opens a [published world](../docs/PUBLISHING.md) by the address of
its channel:

```sh
cd player
cargo run --release -- --world "$CHANNEL"
```

`CHANNEL` is an HTTPS address ending in `/channels/v1.json`. You can also
set it as `WK_WORLD_CHANNEL`. Downloaded files are checked and kept in the
system's cache folder, 4 GB at most.

The lived-in streets come from files that are not in this repository.
[How to get them](../tools/street-study/README.md). Without them, add
`--streets off`.

| Option | What it does |
| --- | --- |
| `--at <lat,lon[,height\|ground[,heading[,pitch]]]>` | Starts there. Without it, the world's own first start |
| `--graphics <percent>,<off\|low\|medium\|high>` | Resolution and shadows for this run |
| `--size <width>x<height>` | Window size |
| `--shot <png>` | Takes a picture once everything has loaded, prints loading and frame times, and quits |
| `--tour <folder>` | Plays a fixed route with the real keys, with a picture of each stage |
| `--streets off` | Plays without the lived-in streets: road textures, markings, parked cars and street furniture |
| `--unknown` | Shows the stand-in for trees of unknown species |

`WK_PLACES` lists where the Teleport menu can go, one
`name: lat,lon[,height|ground[,heading[,pitch]]]` on each line.

Run the tests with `cargo test`. [`mac-app.sh`](mac-app.sh) builds a Mac app
for this computer only, and [`web/build.sh`](web/build.sh) the browser
version.

## What still needs Godot

WorldKit's first player was made with Godot, in [`game/`](../game/README.md).
This player replaces it. Until these are done, Godot is still needed to:

- **open a world you built yourself.** This player opens published worlds
  only.
- **prepare building materials for publishing.** Publishing uses Godot's
  texture import.
- **make the raised letters of some landmarks,** when their model is made
  again.
- **build the Mac app people download today,** and run the older game's tests.
