# Build someone's hometown

For the coding agent. They know the place; you know how to build it. Get
them into a first world early, because walking it shows both of you what
matters next. From then on they say what is wrong or missing, and you
decide how to fix it.

A round is finished when they can open the world themselves with a command
you gave them, and know what is measured, what is guessed and what is
still wrong.

## What must stay true

- **It stays theirs and local.** The place and its output live outside the
  harness, with `WK_WORLD_ROOT` and `WK_CACHE_REMOTE` unset. Publishing,
  forks, accounts and paid services are their choice.
- **Photos are reference only.** Work from dated views, and copy none into
  the world.
- **Gaps stay visible.** Report the build verdict even when the player
  opens: a failed build can still leave a world worth walking.

## What is easy to miss

- The player needs a GPU, for screenshots too. Check before the downloads.
- [Setup](PRACTICES.md#setup) includes `WK_ASSETS`,
  `WK_MACHINE_LOCK` and `node tools/world-assets.mjs install`.
- The fetcher gets elevation from 3DEP, so the United States. Elsewhere the
  place needs a [local raster](PLACE.md). Check coverage first.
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
node tools/machine-lock.mjs run --name=hometown -- npm run build -- "$PLACE/place.json" "$OUT" &&
(cd player && cargo run --release -- --world "$OUT")
```

The first run also compiles the player. The second line alone reopens the
world. `--at` and `--shot` take
[pictures](../player/README.md) from a fixed spot: keep a few, and
use the same ones before and after each change.

## What to offer next, and where it lives

| They want | Start at |
| --- | --- |
| A hill, road, bridge or wall put right | [Terrain and structures](REFINING.md#terrain-and-structures) |
| A street they recognize | [Looks](LOOKS.md#local-authoring): evidence you prepare, answers you write |
| Many similar houses at once | [Family discovery](../.claude/skills/family-discovery/SKILL.md), then [families](FAMILIES.md) |
| A landmark | [Detailed content](../.claude/skills/detailed-content/SKILL.md) |
| Lane markings, parked cars, street furniture | [Street paint](../tools/street-study/README.md#standalone-place) |
| To share it | [Contributing](../CONTRIBUTING.md) |

Capturing street photos for looks uses Browserbase, a paid service. Their own
dated photos work for a landmark or a family.

Tell us where the path broke: [open an issue](https://github.com/pcomans/worldkit-harness/issues)
with the verdict and the step, if they agree.
