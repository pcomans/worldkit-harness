# From a map revision to a playable world

[Public walkthrough](https://worldkit.build/pipelines/) · [Spatial contract](WORLD.md) ·
[Storage and recovery](WORLD_STORAGE.md) · [Incremental build measurements](INCREMENTAL_BUILDS.md) · [Decisions](STORAGE_DECISIONS.md)

This guide covers the authoring, build and runtime pipeline. The
public demo runs an earlier build.

## World Authoring → World Build → Runtime

The acceptance target for a base build is continuous, traversable terrain
from public data with **zero agent calls**. WorldKit must expose gaps it
cannot resolve. A region that still fails its checks has work left.
Lower-cost agents can refine ordinary streets across a region. Reserve
higher-cost agents for the landmarks and close views that define a place.
The visual target for those heroes is a modern AAA game.

```mermaid
flowchart TD
  subgraph author["01 · World Authoring"]
    A["Download public data<br/>Map, terrain rasters, LiDAR, inventories"]
    B["Organize and measure<br/>Pin sources, align coordinates, select cells, derive roofs and decks"]
    C["Base inputs<br/>No agents"]
    J["Optional · Lower-cost agents<br/>Read dated views, propose ordinary façades"]
    K["Optional · Higher-cost agents<br/>Model hero structures and materials"]
    L["Review proposals against evidence<br/>Save accepted definitions and pin assets"]
    W["Versioned world inputs"]
    A --> B --> C --> W
    B --> J --> L
    B --> K --> L --> W
  end
  subgraph build["02 · World Build · Graded example with mapped walls and LiDAR"]
    D["Fit connected walls<br/>Locate faces and height changes"]
    E["Fit roads<br/>Minimize survey error subject to grade and tilt limits"]
    F["Fit terrain<br/>Bring ground to road edges, preserve measured slopes"]
    G["Bake tiles<br/>Plan crossings, mesh five levels, seat walls and add collision"]
    H{"Check ground, support,<br/>clearance and seams"}
    D --> E --> F --> G --> H
  end
  D -.- U["Future work · Classify survey points against fitted surfaces"]
  D -.- V["Future work · Recheck uncertain ground at wall ends"]
  F -.- X["Future work · Refine waterfront pier approaches"]
  G -.- Y["Future work · Fit mapped bridge supports"]
  Q -.- Z["Future work · Compare releases automatically"]
  classDef future stroke-dasharray:5 5
  class U,V,X,Y,Z future
  W --> D
  H -->|Investigate failures and rebuild| B
  H -->|Pass| N["Release · Player + assets + tiles"]
  subgraph runtime["03 · Runtime"]
    M["Load one release in the player"]
    P["Stream nearby tiles and choose detail by distance"]
    Q["Play · Walk and drive with terrain collision"]
    M --> P --> Q
  end
  N --> M
  Q -.->|Compare fixed views and routes, refine inputs| B
```

These are quality choices within one build pipeline. A hero can be
commissioned directly. A whole region can ship without agent refinement
if it meets the intended quality bar. Generated tiles are disposable.
Write approved changes to the world or asset library and run the builder
again. For a terrain failure, repair the source or the general fitting rule
before spending time on visual detail.

| Scope | What to improve | Evidence of progress |
| --- | --- | --- |
| Base terrain | Reduce road grade changes and sideways tilt while staying close to measured elevations. Resolve banks, deck clearance and tile joins. | Compare ground displacement, unsupported spans, blocked routes and border failures over the same cells. |
| Ordinary scenery | Infer repeated features such as storey spacing, window rhythm and storefronts from dated views. Encode them as reusable parameters. | Compare the same street before and after, including neighbouring buildings and sightlines. Check cost and coverage per block. |
| Heroes | Reconstruct distinctive silhouettes, structural members and surface details where generic rules fall short. | Inspect close and distant views against dated references. Test collision, clearance, detail transitions and frame time. |

See [the public flowchart](https://worldkit.build/pipelines/),
[the internal execution diagram](build-pipeline.html) and
[how to refine a block or hero](REFINING.md). The wall fit, road solve
and terrain field use separate cached results. Actual output depends on
survey coverage, build flags and the available authored records.

## Where future work could fit

Dashed boxes mark research questions. They do not run in a build.
The optional agent passes above are available independently of this work.

| Phase and point in the flow | Current behavior | Candidate change and how to evaluate it |
| --- | --- | --- |
| World Build · During fitting | The builder reads the pinned survey and fits individual surfaces. | Compare each ambiguous return with candidate ground, wall and deck surfaces. Flag points that fit more than one surface or none. Check proposed labels against independent measurements. |
| World Build · After wall fitting | The [wall fit](MAPPED_WALLS.md) already distinguishes ground on either side of a face. | Reclassify uncertain samples where the two sides meet around a wall end before fitting terrain. Measure error on both sides and around each wall end. Check that the correction leaves nearby roads intact. |
| World Build · Terrain fitting | With a water level, qualifying [waterfront piers](PLACE.md#piers) use the surveyed deck as land. | Fit the transition from shore to pier. Compare the path profile with the survey and check for a step or dip at the join. |
| World Build · Once deck and ground heights are known | Eligible [bridge supports](DECKS.md) use fixed mapped positions. Conflicts can prevent placement. | Fit column width and crossbeam dimensions where measurements support them. Keep the mapped position fixed, verify contact at both ends and recheck traffic clearance. Leave missing locations unresolved. |
| Runtime · Route inspection | Scripted drives already record frame metrics. | Automatically replay the same inputs on two releases and report where the vehicle path, collision or frame time diverges. |

World Authoring preserves the survey and any approved corrections.
World Build interprets the observations against the geometry it fits.
A proposed point label belongs to that build. Recompute it when the
geometry changes and leave the source measurement intact.

For example, a bump beside a retaining wall could come from a survey
point on the wrong side of the face. Check that classification before
changing the road profile. If the baked mesh is continuous and the bump
appears only when a tile streams in, investigate Runtime instead.

## 1. World Authoring

**Input.** Select a region and its source dates. Acquire the public map,
terrain raster and available survey points. Record the coordinate reference
system, vertical datum, attribution and file digests. Keep photographs in
the private evidence archive.

**Process.** Align elevations to the same datum. Select cells on the
[global grid](WORLD.md). Derive roof heights, roof shapes, trees and bridge
deck profiles where the evidence supports them. Keep the measured,
inferred and unknown portions distinguishable. The base path requires no
language model. An agent can propose a correction, a repeatable façade
description or a hero model. A reviewer compares the proposal to the
dated evidence before accepting it.

**Output.** A world commit identifies the selection, source manifests,
measurements, approved records and asset pin. Binary models and textures
remain in the asset repository.

**Acceptance.** Verify the manifests and model hashes. Check that each
shared feature has one owner and that its local coordinates resolve to
the same geographic positions in overlapping selections. Resolve stale
approvals when the mapped geometry changes.

## 2. World Build

**Input.** Use the world revision, its selected survey snapshot, the
pinned asset commit, the harness revision and explicit build options.
The flowchart shows a graded run with mapped walls and a fetched point
cloud. Without grading, the builder uses survey terrain. A place with
authored pieces requires grading. Without suitable wall inputs, the
builder reports why it retained ordinary barriers. An incomplete declared
survey is an error.

**Process.** Solve connected wall traces before grading roads. Minimize
the road profile's deviation from the survey subject to limits on grade
changes and cross-slope. Report any limits the fit cannot meet. Fit the
ground to the roads and authored pieces, plan bridge decks and tunnel
openings, mesh five levels of detail and seat the walls on the finished
surfaces. See [the execution order](build-pipeline.html) and
[the graded build procedure](REFINING.md#terrain-and-structures).

**Output.** The builder writes a tile hierarchy rooted at
`tiles/tileset.json`, a model library and reports including `todo.json`.
A pinned build also stages a matching project for the [earlier player](../game/README.md).

**Acceptance.** Check the exit status and review the reports for ground
displacement, clearance, open edges and unsupported geometry. Inspect
the affected routes. A failed build can produce useful diagnostic tiles.
A completed full build with documented geometry defects is eligible only
for an [approved early preview](PUBLISHING.md#early-previews). Correct the source
record or general rule and rebuild.

### Release handoff

Pack a successful joined build or an approved preview with [the release tool](WORLD_STORAGE.md#local-releases).
Verify the manifest before activation. The release ID binds the player,
assets, library and tiles. Keep the prior ID available for rollback.
Opening a session resolves the active release once.

For [hosted distribution](PUBLISHING.md), publish the verified world
to Vercel Blob. A session pins the active manifest and reads nearby tiles,
tree models and imported textures on demand. Reuse the installed player
for compatible world updates.

## 3. Runtime

**Input.** The [Bevy player](../player/README.md) opens a published release. A build on
your own disk still opens in the [earlier player](../game/README.md).

**Process.** The player requests tiles around the person or the car. It
keeps the parent tile until all required children are ready. The finest
level supplies collision for walking and driving. The end of the built map
fades into haze. If the ground below has not arrived, the person waits
where they are. A tile that fails is named in the log and asked for again.

**Output.** A playable session remains on the release it opened. A new
session picks up an activation or rollback.

**Acceptance.** Repeat a route across a tile boundary. Check for visible
gaps, collision discontinuities and changes in frame time. Compare fixed
views at street level and from a distance against dated evidence. Record
the release ID, camera parameters and location for each discrepancy.
Correct source data in World Authoring, mesh problems in World Build and
streaming or physics issues in Runtime.

## Follow one bridge

Suppose a bridge crosses `16/12/20` and `16/13/20`. Both cells have
parent `15/6/10`. File the hand profile once at
`world/15/6/10/decks/w42/profile.json`. Keep its source `frame.json` and
`coverage.json` beside it. The coverage is exactly
`["16/12/20","16/13/20"]`. Use the full mapped line before clipping.

A build of either shore reads that profile. A station represents a point
along a mapped segment. When a build changes origin, the builder projects
the line and transfers the station along its segment. A changed source
line must pass the profile checks. Sharing an approval does not establish
that a new survey agrees with it.

| Step | What the next step reads | What to check |
| --- | --- | --- |
| [Fetch](FETCH.md) | The world checkout pins `sources.json` and `downloads.lock.json`. The recipe's `data/` selects the snapshot. | Keep both manifests together. A managed link left behind after rollback needs its matching lock. |
| [Derive](DECKS.md) | Survey stations, roof heights, roof shapes and trees belong to the selection. | Distinguish an upper deck return from an unseen lower deck. Resolve disagreements with the original evidence. |
| [Author](WORLD.md) | Global records hold accepted looks, profiles, structures, pieces and decisions. | Overlapping selections read the same records. Generated lists stay under `world/selections/<id>/`. |
| [Grade](GRADING.md) | The wall fit, road elevations and terrain field feed the mesh builder. | Check fitted grades, wall contact and both approaches. A cache hit says nothing about the current build verdict. |
| [Build](REFINING.md) | A pinned asset checkout supplies the models and textures. The harness writes the player project, model library, tile tree and reports. | Read `todo.json` and the exit status. A failed build can still write tiles for inspection. |
| [Release](WORLD_STORAGE.md#local-releases) | A completed pinned build supplies `complete.json` and verified inventories. | Pack, activate, open a fresh session and inspect the same view. Roll back by activating the previous verified release. |

## What repeats on another worktree

Keep the same machine cache root across worktrees. Multiple download
snapshots can share identical files. Each invocation holds its selected
snapshot while another checkout refreshes. Set `WK_CACHE_REMOTE` to the
trusted private rclone target for automatic restore and publication.
A confirmed miss permits a fresh solve. Integrity failures and remote
errors surface to the caller.

The log distinguishes `Saved` from `Reused` for each regional solve and
local terrain window. Compare the [producer dependencies](INCREMENTAL_BUILDS.md#solver-source-identity),
inputs, projection and runtime when a result misses. Moving or renaming
a file cannot establish compatibility. Local terrain windows stay on the machine. On a miss a configured
[contributor reader](CONTRIBUTOR_CACHE_PLAN.md) can reuse a signed mesh
before computing locally. Set `WK_PUBLIC_BUILD_CACHE=off` to disable public requests.
The builder recalculates the partition and shared edges, assembles the
tiles and runs review and drive checks on every build. See
[how to repeat a graded build](REFINING.md#repeating-a-graded-build).

Active work uses the shared scratch root. Archive reviewed outputs only
after writes finish. Keep reference images under the distinct private
reference root and remote. [Archive and restore](WORLD_STORAGE.md#completed-jobs-and-private-evidence)
explains the manifests, access boundaries and verification before eviction.

## Which revision owns a change?

Change a bridge's measured description in the world repository. Change
the reusable mesher in the harness. Change a reusable model in the
asset repository, then update the world's `assets.lock.json` commit and
file digests. Rebuild against that pin. A release binds all three revisions
to one player and tile set. An open session retains the version it opened.

Use [the migration rehearsal](WORLD_STORAGE.md#rehearse-in-a-disposable-world-checkout)
before cutover. Compare the same views, verify changed evidence and keep
the previous world and release available. Keep the public overview in
`worldkit-site/page/pipelines.html` aligned when these boundaries change.
