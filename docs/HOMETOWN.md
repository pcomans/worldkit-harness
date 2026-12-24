# Model your hometown

Open a WorldKit checkout in your coding agent. WorldKit builds an area: you
outline it on the map, and everything inside gets its ground, roads, water
and buildings. Start with a neighborhood you know well enough to spot a
missing street, a steep hill that should be flat, or a shop entrance on the
wrong side of the street.

> Build [neighborhood] in [town, country] with WorldKit, starting from
> public data. The landmarks that matter most are [two or three places].
> My download budget is [size]. Keep the work local and give me a command
> to reopen it.

Your agent turns the neighborhood into an [outline](PLACE.md). If you know
the exact edges, a date you want to recreate, or a limit on time or cost,
include it. The [fetcher](FETCH.md) uses OpenStreetMap and USGS
3DEP. Check terrain coverage early. Outside that coverage, the agent
needs a compatible [local elevation raster](PLACE.md). A small area can
still require a large regional map download.

## Choose what to refine

**Basic.** Explore the area on foot. The map and survey supply the ground,
roads and building shapes. A ramp that ends in midair or a doorway buried
in the sidewalk is worth fixing before spending time on the façade.

**Decorated.** Ask for the character of a street.

> Make the block around [intersection] recognizable from the sidewalk.
> Use dated views to match the shopfronts, windows and rooflines. Show me
> the difference from the same corner and reopen the local preview.

**Hero.** Pick a building whose shape matters up close.

> Model [landmark] as a hero. What I remember most is [detail]. Let me
> approach it from [street], walk around it and see how it meets the ground.

These are choices per building. A landmark can go directly from basic to
hero. The [building input table](REFINING.md#refining-a-block) explains
which record owns each result. A hero replaces the building's decoration
record. Compare the same view at street level because distant tiles use
simpler shapes. The build reports the mix in `todo.json` under
`fidelity.counts`.

## Open a local preview

A harness checkout and a clone of `worldkit-assets` are enough to start a
new place. No fork, cloud cache, publishing credentials or Apple
signing account is needed. Keep the place and output outside the harness.
For a new standalone place leave `WK_WORLD_ROOT` and `WK_CACHE_REMOTE`
unset.

Install Node 26.9+, osmium-tool and [Rust](https://rustup.rs), run `npm ci` in the harness and
[set the local paths](PRACTICES.md#setup), including `WK_MACHINE_LOCK` and
`WK_ASSETS`. Run `node tools/world-assets.mjs install` for the tree models
and textures.
The [fetch plan](FETCH.md) supports `--new` and a dry run before you
commit to a download.

For [measured roof heights](HEIGHTS.md#deriving-the-heights), include
`--ept <URL of ept.json>` in the fetch and set `"world": "world"` in
`place.json`. Run the measurement before building. It creates the
[selection frame](WORLD.md#coordinate-frames) in that new or empty
directory. For a basic preview without measurements, omit `world`.

To add [street paint](../tools/street-study/README.md#standalone-place),
use the installed assets and the new place's map. For building details,
you can [author looks locally](LOOKS.md#local-authoring) from prepared
evidence and check them with the batch validator.

From the repository root, with absolute paths in `PLACE` and `OUT`,
this builds a basic place and opens it from disk. Use a fresh output
directory for a new comparison. [Grading](REFINING.md#run-a-place)
is required for hand-built pieces.

```sh
node tools/machine-lock.mjs run --name=hometown -- npm run build -- "$PLACE/place.json" "$OUT" &&
(cd player && cargo run --release -- --world "$OUT")
```

The last line reopens the preview in the [Bevy player](../player/README.md). The
first time, it also compiles the player. A [pinned world](WORLD_STORAGE.md#assets)
brings its own tree models and textures in `"$OUT/assets"`, and the player
uses those.

A preview can expose a problem even when the build fails. [Open an
issue](https://github.com/pcomans/worldkit-harness/issues) with the verdict
and the step where you got stuck, or include the verdict with any
[contribution](../CONTRIBUTING.md).
