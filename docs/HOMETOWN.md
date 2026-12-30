# Build someone's hometown

For the coding agent. They choose the neighborhood and the places that
matter most. You find out what it looks like and build it. Get them into a
first world early, then keep going: look up current photos of its streets
and landmarks, compare them with the game from the same spots, and fix what
differs most. Don't ask them to describe the place or send photos, and
don't wait for them to notice what is wrong.

A round is finished when the places they named are recognizable beside
dated photos, they can open the world themselves with a command you gave
them, and they know what is measured, what is guessed and what is still
wrong.

## What must stay true

- **It stays theirs and local.** The place and its output live outside the
  harness, with `WK_WORLD_ROOT`, `WK_CACHE_REMOTE` and `WK_INPUTS_REMOTE`
  unset. Publishing, forks, accounts and paid services are their choice.
- **Photos are reference only.** Work from dated views, and copy none into
  the world.
- **Gaps stay visible.** Report the build verdict even when the player
  opens: a failed build can still leave a world worth walking.

## What is easy to miss

- They play in Worldkit's own [Bevy player](../player/README.md), a native
  window. It needs a GPU, for screenshots too. Check before the downloads.
- Playing a place of one's own has only been tried on Macs with Apple
  silicon. On anything else, tell them so before you start.
- [Setup](PRACTICES.md#setup) includes `WK_ASSETS`,
  `WK_MACHINE_LOCK` and `node tools/world-assets.mjs install`.
- The fetcher works only where 3DEP has elevation, so the United States.
  Elsewhere you prepare the place by hand: write [place.json](PLACE.md), cut
  the map with `osmium extract --strategy smart --set-bounds`, and turn open
  elevation data into the raster that page describes, with the margin it
  asks for. Lidar measurements accept only the US height datum (NAVD88), so
  leave them out there.
- A small place can still need a large regional map. The
  [dry run](FETCH.md) tells you the size.
- Measured roofs need lidar: `--ept` in the fetch, `"world": "world"` in
  `place.json`, and the [measurement](HEIGHTS.md#deriving-the-heights)
  before the build. Without lidar, leave `world` out of the first build.
- Looks, families and heroes live in that world tree. If no measurement made
  one, write its [frame](WORLD.md#coordinate-frames) yourself and set `world`.
- No tool selects the buildings for a batch of looks yet. You write
  `plan/batch.json` and gather the inputs listed at the top of
  [looks-make.mjs](../tools/looks-make.mjs).
- Looks, families and heroes are drawn close up. Compare them at street
  level; distant tiles use simpler shapes.

## The first world

Turn the neighborhood into an outline and plan the fetch with
`node tools/fetch_place.mjs --new … --clip=… --place-dir "$PLACE" --dry-run`
([all options](FETCH.md)). It writes `place.json` for you. Repeat it with
`--download --max-bytes <n>`, at least the total the dry run gives.
With absolute paths in `PLACE` and `OUT`, from the repository root:

```sh
node tools/machine-lock.mjs run --name=hometown --budget-min=<minutes> -- npm run build -- "$PLACE/place.json" "$OUT" --grade
(cd player && cargo run --release -- --world "$OUT")
```

`--grade` fits the roads and the ground beside them. Without it they follow
the raw survey. With lidar and mapped walls it also fits the walls, which
needs the [solver setup](MAPPED_WALLS.md#running-a-surveyed-build).

The first run also compiles the player. The second line alone reopens the
world. `--at` and `--shot` take
[pictures](../player/README.md) from a fixed spot: keep a few, and
use the same ones before and after each change.

## What to improve next, and where it lives

| What differs from the photos | Start at |
| --- | --- |
| A hill, road, bridge or wall | [Terrain and structures](REFINING.md#terrain-and-structures) |
| Ordinary buildings along a street | [Looks](LOOKS.md#local-authoring): evidence you prepare, answers you write |
| Many similar houses at once | [Family discovery](../.claude/skills/family-discovery/SKILL.md), then [families](FAMILIES.md) |
| A landmark | [Detailed content](../.claude/skills/detailed-content/SKILL.md) |
| Lane markings, parked cars, street furniture | [Street paint](../tools/street-study/README.md#standalone-place) |

The landmark guide stops for the owner's review before each stage. That is
for the shared world. Here, keep going and show them the result.

Look places up with whatever browser or search you have. Only the automatic
photo capture for looks needs Browserbase, a paid service.

If they want to share the result, see [Contributing](../CONTRIBUTING.md).

Tell us where the path broke: [open an issue](https://github.com/pcomans/worldkit-harness/issues)
with the verdict and the step, if they agree.
