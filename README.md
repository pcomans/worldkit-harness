# WorldKit

WorldKit is an open set of tools and conventions for building real places
in 3D. It helps your coding agent turn map and survey data into a playable
world, and keeps track of what was measured, seen or guessed. You can walk,
drive and fly through it in the [WorldKit player](player/README.md), made
with Bevy. [Try it in Chrome](https://worldkit.build/play).

The terrain, roads and walls are worked out by rule. Your agent can spend
its effort on the buildings and details that make a place recognizable.

| From open data | With decorated buildings |
| --- | --- |
| ![Plain pale blocks line Market Street. The Ferry Building at the end is a bare block with a stepped tower](https://worldkit.build/gallery/market-street-1.jpg) | ![The same street with windows and brick on the building at the right. The Ferry Building and the tower at the left are still plain](https://worldkit.build/gallery/market-street-2.jpg) |
| Plain shapes from map outlines and heights | A short record adds windows and materials. Some are estimates |
| **With hero buildings** | **With lived-in streets** |
| ![The same street with the clock and arches of the Ferry Building, the tan Southern Pacific Building at the right and the Hyatt Regency at the left](https://worldkit.build/gallery/market-street-3.jpg) | ![The same street with worn asphalt, lane markings, crosswalks and rows of street trees leading to the Ferry Building](https://worldkit.build/gallery/market-street-4.jpg) |
| Landmarks get detailed models of their own | Trees, lane markings and worn pavement. Preview of what the player gets next |

*Market Street to the Ferry Building, San Francisco, from the same spot in
the game. The trees nearest the camera are left out of the last picture to
keep the view open. Map data © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright).
Elevation: USGS 3D Elevation Program.*

**[Model your hometown](docs/HOMETOWN.md)** ·
[See more pictures](https://worldkit.build) ·
[Tell us where you got stuck](https://github.com/pcomans/worldkit-harness/issues)

## What goes in, what comes out

| You bring | WorldKit makes |
| --- | --- |
| A place you know | Ground, roads, water and building shapes from OpenStreetMap and survey elevation |
| Lidar, where it exists | Better roof, bridge and wall heights |
| Dated photos, for reference only | Evidence for windows, shopfronts and landmarks |
| A coding agent | A world of [3D Tiles](docs/TILES3D_FORMAT.md) to walk, drive and fly through |

## Build your first place

Start with a short walk you know by heart. You'll need
[Node 26.9+](https://nodejs.org), `osmium-tool`
(`brew install osmium-tool` on macOS) and, for now, Godot 4.7.2 to open
your build: the Bevy player
[opens published worlds only](player/README.md#what-still-needs-godot) so far.

```sh
git clone https://github.com/pcomans/worldkit-harness.git
cd worldkit-harness
npm ci
```

Then open the folder in your coding agent and ask:

> Read docs/HOMETOWN.md. Model the walk from [starting point] to
> [landmark] in [town] with WorldKit. I want to walk it on this
> computer. My download budget is [size]. Keep the work local and give me
> a command to reopen it.

[Model your hometown](docs/HOMETOWN.md) covers the remaining setup, the
commands behind that prompt, and how to refine a street or a landmark.

Repeat builds automatically [reuse matching terrain meshes and solver
results](docs/REFINING.md#repeating-a-graded-build) across worktrees on
this machine. No credentials are needed for local reuse. The builder still
assembles and checks the requested tiles. [Contributor mesh downloads](docs/CONTRIBUTOR_CACHE_PLAN.md)
default to on when a release pins a trusted source. This checkout has no
live source. Set `WK_PUBLIC_BUILD_CACHE=off` to keep public reads off.

## The conventions

You can use these in your own project without running WorldKit.

- **Say how you know.** Record whether a value was
  [measured, seen or guessed](docs/TERMINOLOGY.md).
- **Keep gaps visible.** Mark missing data. Don't quietly fill it in.
- **Give every place one address.** Records sit on a
  [global grid](docs/WORLD.md), so places built separately can fit together.
- **Fix the rule, not the output.** Built worlds are never edited by hand.
  Corrections go in as inputs, so the next build keeps them.

## What to expect today

WorldKit is pre-alpha, and its file formats still change.

- **Survey data:** the fetcher gets elevation for places covered by
  [USGS 3DEP](docs/FETCH.md) in the United States. Elsewhere you need to
  supply a [local elevation raster](docs/PLACE.md).
- **Setup:** opening your own build still uses our earlier player, which
  needs a
  [native mesh decoder](game/addons/meshopt_decoder/README.md#build) that
  you compile yourself.
- **Walls:** the [wall solver](docs/MAPPED_WALLS.md) has been tested on
  Linux only. A basic build doesn't use it.
- **Looks:** ordinary buildings start as plain shapes. Street furniture and
  finished bridges are [still to come](docs/ROADMAP.md).

If something stops you, [open an issue](https://github.com/pcomans/worldkit-harness/issues).
Tell us the place, the step and what you saw. That helps even if you don't
finish the build.

## The three repositories

| Repository | What it holds |
| --- | --- |
| **worldkit-harness** (this one) | The tools, solvers and the Bevy player |
| [worldkit-places](https://github.com/pcomans/worldkit-places) | The data behind the shared world, starting with the San Francisco Bay Area |
| [worldkit-assets](https://github.com/pcomans/worldkit-assets) | Tree models and building materials. The harness [installs them from a clone](docs/HOMETOWN.md#open-a-local-preview), and you can reuse them |

## Working on WorldKit itself

Read the [working agreement](AGENTS.md), then
[setup and tests](docs/PRACTICES.md). `npm run tools` lists every command.

- **How it works:** [pipeline](docs/PIPELINES.md),
  [from survey to playable world](docs/REFINING.md),
  [world grid and inputs](docs/WORLD.md), [player](player/README.md)
- **Place inputs:** [building catalog](docs/CATALOG.md),
  [roof heights](docs/HEIGHTS.md), [bridge decks](docs/DECKS.md),
  [hand-made pieces](docs/PIECES.md), [artist handoff](docs/HANDOFF.md)
- **Checking a build:** [likely errors](docs/SUSPECTS.md),
  [visual review](.claude/skills/human-visual-review/SKILL.md),
  [model comparisons](docs/SHOOTOUTS.md)
- **Storage and releases:** [storage](docs/WORLD_STORAGE.md),
  [storage decisions](docs/STORAGE_DECISIONS.md),
  [publishing](docs/PUBLISHING.md), [tool versions](docs/VERSIONS.md)
- **Background:** [roadmap](docs/ROADMAP.md),
  [lessons](docs/LEARNINGS.md), [landing research](docs/LANDING_RESEARCH.md)

## Licences

The code is under the [MIT licence](LICENSE). Assets made from scratch, such
as the tree models, are under [CC BY 4.0](LICENSE-ASSETS.md). Place data
built from OpenStreetMap is under the ODbL and lives in worldkit-places.
