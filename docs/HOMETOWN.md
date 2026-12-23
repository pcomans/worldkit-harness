# Model your hometown

Open a WorldKit checkout in your coding agent. Pick a walk you know well
enough to spot a missing turn, a steep hill that should be flat, or a shop
entrance on the wrong side of the street.

> Model the walk from [starting point] to [landmark] in [town, country]
> with WorldKit. I want to walk it on this computer. Start from
> public data. My download budget is [size]. Keep the work local and give
> me a command to reopen it.

If you have a map pin, a date you want to recreate, or a limit on time or
cost, include it. The [fetcher](FETCH.md) uses OpenStreetMap and USGS
3DEP. Check terrain coverage early. Outside that coverage, the agent
needs a compatible [local elevation raster](PLACE.md). A small walk can
still require a large regional map download.

## Choose what to refine

**Basic.** Try the route on foot. The map and survey supply the ground,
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

Install Node 26.9+ and osmium-tool, run `npm ci` in the harness and
[set the local paths](PRACTICES.md#setup), including `WK_MACHINE_LOCK` and
`WK_ASSETS`. Run `node tools/world-assets.mjs install` for the tree models
and textures.
The Bevy player [opens published worlds only](../player/README.md#what-still-needs-godot)
so far, so a local preview uses the earlier player. Build its [native mesh decoder](../game/addons/meshopt_decoder/README.md#build)
for your platform. Set `WH_GODOT` to the Godot 4.7.2 executable.
The [fetch plan](FETCH.md) supports `--new` and a dry run before you
commit to a download.

From the repository root, with absolute paths in `PLACE` and `OUT`,
this builds a basic place and opens it from disk. Use a fresh output
directory for a new comparison. [Grading](REFINING.md#run-a-place)
is required for hand-built pieces.

```sh
node tools/machine-lock.mjs run --name=hometown -- npm run build -- "$PLACE/place.json" "$OUT" &&
node tools/machine-lock.mjs run --name=import -- "$WH_GODOT" --headless --editor --import --path game &&
"$WH_GODOT" --path game -- --world=real --world-file="$OUT/tiles/tileset.json"
```

The last line reopens the preview. For a [pinned world](WORLD_STORAGE.md#assets),
use `"$OUT/player"` in place of `game` for both import and launch. The
project supplies the installed tree models and texture swatches. The downloadable
streaming app expects those assets on the world server.

A preview can expose a problem even when the build fails. [Open an
issue](https://github.com/pcomans/worldkit-harness/issues) with the verdict
and the step where you got stuck, or include the verdict with any
[contribution](../CONTRIBUTING.md).
