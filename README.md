# worldkit

WorldKit builds a playable Godot world from OpenStreetMap, survey terrain
and dated photographic evidence. The harness ships without place data.

Follow [the build and release pipeline](docs/PIPELINES.md) from one bridge
to a playable world. See [the global grid and authored inputs](docs/WORLD.md) for the current
addressing rules and the [storage contracts](docs/WORLD_STORAGE.md) for the repository
layout and [decision log](docs/STORAGE_DECISIONS.md).

**Avoid new app downloads and Apple notarization for world updates.**
See [Publishing WorldKit](docs/PUBLISHING.md) for the Blob publishing workflow
and the checks that keep a world compatible with an installed player.

**[From a survey to a playable world](docs/REFINING.md)** covers the
[terrain and wall fit](docs/REFINING.md#terrain-and-structures),
[decorating a block](docs/REFINING.md#refining-a-block) and
[hero buildings and bridges](docs/REFINING.md#heroes). Open the
[build diagram](docs/build-pipeline.html) locally to follow the steps.

[Project site](https://worldkit.build) · [Roadmap](docs/ROADMAP.md) ·
[Lessons from earlier builds](docs/LEARNINGS.md)

## Building a place

Read the [working agreement](AGENTS.md) first. Install Node 26.9+ and
`osmium-tool` (`brew install osmium-tool` on macOS), run `npm ci` and
[set up your paths](docs/PRACTICES.md#setup). Check the
[tool versions](docs/VERSIONS.md). Run `npm run tools` to see the commands.

1. Define the place in [`place.json`](docs/PLACE.md).
   [Plan the fetch](docs/FETCH.md) with `tools/fetch_place.mjs`. It covers
   map data, terrain, attribution, a [building catalog](docs/CATALOG.md)
   and, with `--ept`, the survey point cloud. Downloads require
   `--download` and a byte limit.
2. Prepare any [roof measurements](docs/HEIGHTS.md),
   [deck measurements](docs/DECKS.md) and
   [authored inputs](docs/WORLD.md) in the place's world tree.
   A graded build with mapped walls and a fetched cloud also needs the
   [connected wall solver](docs/MAPPED_WALLS.md#running-a-surveyed-build).
3. [Build and play](docs/REFINING.md#run-a-place).
   `npm run build -- <place.json> <output-dir> [--grade]` runs
   [the place builder](pipeline/build-slice.mjs). Use the machine lock
   for heavy runs. A place with pieces needs `--grade`. The native
   [Godot game](game/README.md) streams the resulting
   [3D Tiles](docs/TILES3D_FORMAT.md). Web work is postponed.

## Checking the result

The builder records guesses, open problems and missing photos. Keep failures
visible. Check the game against dated views, fix the input or the rule,
then rebuild. Keep place data and imagery outside the harness repository.

- `node pipeline/suspects.mjs <place.json> <build-dir>` ranks
  [likely errors](docs/SUSPECTS.md) by family. Explained cases and
  known omissions stay in the lists.
- Record decisions and [hand-made pieces](docs/PIECES.md) in the place's
  [world tree](docs/WORLD.md). The [artist handoff](docs/HANDOFF.md)
  describes how to take on a spot. Recompute summaries after a merge with
  `node pipeline/world-lists.mjs <tree>/selections/<id>`.
- Use `node tools/shot.mjs` for [matched game views](.claude/skills/human-visual-review/SKILL.md).
  For model selection, see the [blind comparisons](docs/SHOOTOUTS.md)
  and [dated results](docs/model-notes/README.md).
- [Run the tests](docs/PRACTICES.md#running-the-tests) with `npm test`.
  `node tools/godot-tests.mjs` includes the Godot checks.
  `npm run fuzz -- <seed> <trials>` exercises the ground partition.
  See [Landing research](docs/LANDING_RESEARCH.md) for bringing a verified
  experiment into the regular build.

## Licences

The code is under the [MIT licence](LICENSE). Assets made from scratch, such
as the tree models, are under [CC BY 4.0](LICENSE-ASSETS.md). Place data
built from OpenStreetMap is under the ODbL and lives outside this repository.
