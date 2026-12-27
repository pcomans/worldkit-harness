# World storage

[Decision log](STORAGE_DECISIONS.md) · [Current addressing](WORLD.md) ·
[Tile contract](TILES3D_FORMAT.md)

WorldKit implements asset staging, a shared cache and local release
verification. Verify B2 against the pinned snapshot and solver keys for each build.
The global tree uses one frame per selection.

## Three repositories

See [Contribute a place](../CONTRIBUTING.md) for access and pull requests.

| Repository | What belongs there |
| --- | --- |
| `worldkit` | Pipeline, reusable generators, the [player](../player/README.md) and tests |
| World data (currently `worldkit-places`) | Accepted annotations, building definitions, corrections, placements, source manifests, attribution and region selections |
| `worldkit-assets` | Redistributable models, textures, editable art sources and their provenance, all in plain Git |

A hero building can involve all three. The generator lives in the harness.
The building dimensions, accepted model description and placement live
in the world. A custom mesh and its materials live together in the asset
library. A procedural building may need no custom binary at all. A tree
model can serve thousands of placements.

## Assets

The world root owns `assets.lock.json`. Its `commit` is the full Git
revision of the asset repository. Its `files` object maps relative paths
under `trees/`, `textures/`, `models/cars/` and `streets/` to lowercase SHA-256 digests: every
file that revision holds there, the models and textures with their metadata
and the street files. The world supplies close car bodies and wheels, together
with shared surface finishes. The character mesh and animation stay in the harness.

The harness has an `assets.lock.json` of its own in the same form. Its
tests, its tools and builds of a place without a world pin use those
assets. Git ignores them in `assets/trees/`, `assets/models/cars/`, `assets/textures/swatches/` and
`player/streets/`. Of the street files it installs only what every world
shares. The painted maps and the lists of what stands on the streets belong to
a place, so they are staged with the world that pins them:

```sh
git clone https://github.com/pcomans/worldkit-assets.git "$WK_ASSETS"
node tools/world-assets.mjs install
```

A pin's files are read from the asset repository's history at the pinned
commit, so one clone serves every pin and its checkout is never read.
Run `git fetch` there when a pin names a commit it does not hold.
Run `node tools/world-assets.mjs install` in each worktree after setup or a
pin change. Share `WK_ASSETS` across worktrees. Each install verifies local
files against that worktree's pin and adds missing files. A standalone
build checks that the trees and swatches are present before solving.

If the installer reports a conflict, move the affected directory outside
the checkout and reinstall. This example saves an old swatch collection.

```sh
previous=$(mktemp -d "$HOME/previous-assets.XXXXXX") &&
mv assets/textures/swatches "$previous/" &&
node tools/world-assets.mjs install
```

Review the saved files in `$previous` for local edits before discarding them.

Set `WK_WORLD_ROOT` and `WK_ASSETS` to the respective checkouts.
The builder stages `<out>/assets` before reading models. To stage a pin on its
own, run `node tools/world-assets.mjs stage <world-root> <asset-checkout> <fresh-folder>`.
A file missing from the pin or from its commit, other content and an edited
staged folder stop the build. A build without a world pin cannot produce
a release receipt.

To change an asset, commit it in `worldkit-assets`, then write the pin in
each repository that adopts it:

```sh
node tools/world-assets.mjs pin "$WK_ASSETS" <world-root>/assets.lock.json
```

## Global ownership

Use the [halving grid](TILES3D_FORMAT.md#the-grid) for authored work.
A building inside one T2 cell belongs at
`world/16/<x>/<y>/buildings/<key>/building.json`. Walk up with
`(L-1, floor(x/2), floor(y/2))` until every point fits. The two level-zero
roots share only `world/`. A selection references records. It owns its
generated lists and cannot prune another selection. Retain source frames
for local measurements. [WORLD.md](WORLD.md) defines the selection and coverage contracts.

## Rehearse in a disposable world checkout

Use the source recipe and its original frame. The destination must be
fresh. Preserve the original tree and source reports for comparison.

```sh
node tools/migrate-world.mjs "$PLACE/place.json" "$FRESH_TREE"
```

The migrator can resolve tunnel mouths, bridge ends, single mapped wall
ways, building-height spots and deck landmarks from their source geometry.
It stops before publishing a tree if it cannot locate a decision. This
includes joined wall ways, road-under-structure, odd-water and moved-road or ground spots.
Keep their folders and original reports separate in the disposable copy.
Rebuild the complete selection, match each ID and geometry to the new
report and refile the decision and evidence at the reported owner with
its exact coverage. Leave ambiguous records pending review.

For a legacy `wall-purposes.json`, retain the original file and report
outside the migration input. Match each span against its original evidence
and the new report using [the wall review rules](MAPPED_WALLS.md).
Only confirmed reviews belong in the global version 3 file. Account for
every source decision, including unresolved records, before cutover.

Inspect the new owners, per-record frames and coverage before building.
Regenerate selection measurements from the matching acquisition. Use
`--world="$FRESH_TREE"` for the rehearsal build. Check changed survey
readings against existing profiles and rerun the review lists. Retain
the previous world, assets and tiles together until the rehearsal
passes. Roll back by selecting the prior release and matching checkouts.

## Completed jobs and private evidence

Keep original screenshots, crops, camera metadata and private research
in a separate backed-up private archive. Store approved descriptions and
permitted provenance in the world. Exclude private captures from assets,
Git, build caches and releases.

Use a single machine-wide `WK_SCRATCH` for active jobs. Set
`WK_REFERENCE_ROOT` to a separate private directory. Configure
`WK_CACHE_REMOTE` and `WK_REFERENCE_REMOTE` as distinct private rclone
buckets with separate access controls. The operator must check permissions
and aliases. A remote name alone cannot establish who can read it.

After a job stops writing, put the reviewed, cache-safe relative filenames
in `$WK_SCRATCH/<job>/.archive-files.json`, for example
`["result.bin","summary.json"]`. Review contents for secrets and private
annotations. The tool checks paths and types, not the meaning of the data.
For references, curate a dedicated folder under `WK_REFERENCE_ROOT`.
Every regular file in that folder is included. Only historical viewing
copies qualify for JPEG. Keep build inputs, alpha, pixel comparisons,
referenced files and uncertain uses lossless.

```sh
node tools/scratch-archive.mjs complete job finished-run
node tools/scratch-archive.mjs complete reference historical-captures
node tools/scratch-archive.mjs restore job "$job_digest" restored-run
node tools/scratch-archive.mjs restore reference "$reference_digest" restored-captures
```

Completion triggers upload. Each command prints the digest of its manifest.
Receipts live under `.receipts/<kind>/` in the corresponding local root.
Remote `archives/<kind>/objects/` stores one object per distinct SHA-256
within that bucket. The manifest follows the object check. Restore verifies
the manifest digest and file bytes before exposing a fresh directory.
Restore preserves executable status. Empty directories, timestamps and
other metadata are outside this format. Staging uses filesystem clones
where available and may require temporary space for a full copy elsewhere.
There is no background sweep or automatic eviction. Verify a restore
before retiring the local originals.

The optional [mesh release capture](PUBLISHING.md#contributor-terrain-meshes)
uses a fresh joined store. Its private `meshes/` directory and approval
proof stay outside player releases. Only signed indexes and approved
window bundles go to the public cache.

## Shared build cache

All worktrees use one `~/.worldkit-cache` per user. `WK_CACHE_ROOT` is an
absolute override for an isolated test or a different shared volume.
`WK_SCRATCH` may vary independently.

| Directory | Contents and reuse |
| --- | --- |
| `geofabrik/` | Regional map extracts used by [fetch](FETCH.md). Kept elsewhere only by [an inputs backup](#backing-up-inputs). |
| `objects/<sha256>` | One read-only file per distinct content digest. Remote objects use the same key. |
| `snapshots/<manifest digest>/data/` | The relative paths a recipe reads, hard-linked to the objects. A checkout’s `data/` symlink selects its snapshot. |
| `solutions/` | [Regional solves and terrain meshes](REFINING.md#repeating-a-graded-build) keyed by stage, inputs, source and toolchain. Multiple revisions coexist. |
| `main-builds/` | Recommended local store for [joined builds](../tools/main-build.mjs). Their identity includes both commits, data, flags and toolchain. |

Set `WK_CACHE_REMOTE` once on the machine to a private rclone target such
as `remote:bucket`. Leave it unset during local-only rehearsal. Use an
absolute temporary directory as the test remote. Restrict writes to
trusted builders because restored solutions include serialized runtime
objects. Checksums detect damage and cannot authenticate an untrusted writer.

- Fetch records `downloads.lock.json` alongside `sources.json`. Commit
  both. Builds verify local bytes, restore missing pinned files through
  scratch and check them before installation. Changed files stop the build.
  Each build retains its resolved snapshot until exit, even during a
  concurrent fetch. The world repository holds the manifest. Identical files have one
  object across all snapshots. Compare a filtered listing for uploads and
  verify the selected checksums. Restores request only missing hashes.
  A local receipt records a successful
  upload for that remote and snapshot. Existing
  unpinned data needs verified acquisition before it can be synchronized.
- Terrain windows use `solutions/<digest>.window` across worktrees.
  Private synchronization skips them. Verified [public imports](CONTRIBUTOR_CACHE_PLAN.md)
  stay separate in `public-windows/<verification-key-digest>/` and are never promoted
  to local producer results. Entries accumulate across revisions without automatic eviction.
- Saved wall solutions take at most 10 GiB: after a wall fit, the build removes
  [those used longest ago](../pipeline/lib/saved-walls.mjs). Each holds up to
  a gigabyte. Nothing else in `solutions/` is removed.
- On a regional solver miss, try `solutions/<stage>/<fingerprint>` remotely.
  A missing result triggers computation. Offer local results without
  replacing an existing remote key. Corrupt entries fail by name.
  Road and field cache writers recheck their inputs before committing.
  Concurrent local writers compare decoded results. A disagreement leaves a
  `.conflict` marker next to the entry and stops reuse of that key locally.
  Preserve both files and investigate the producer before trusting that
  result. This marker cannot revoke previously synchronized objects.
  Wall publication requires a verified survey ledger. The survey reader
  hashes and decodes one buffer. The node-name digest alone is insufficient.
- Remote failures can stop a build. A sync failure after acquisition leaves
  local files and metadata in place. Repair remote access and rebuild.
  Only configure sync where the source terms allow private remote copies.

## Backing up inputs

Sources remove files: Geofabrik keeps most dated maps for days or months.
To keep your own copy of what you fetch, set `WK_INPUTS_REMOTE` to an
rclone target such as `remote:bucket`. It is optional. Without it nothing
is backed up and nothing else changes.

After each download, [fetch](FETCH.md) adds what the target does not hold:

- `geofabrik/<dated name>`: the regional map.
- `objects/<sha256>`: the files `downloads.lock.json` pins (the clipped
  map, terrain, point cloud and any structure inventory).

It never replaces or deletes a file there. If the backup fails, the fetch
says so and exits as failed, with its files saved locally. Fetching the
place again retries it, and downloads its terrain again. A place fetched
before the backup was set is backed up by its next fetch.

When Geofabrik no longer has a place's recorded map, the fetch takes it from
the backup and checks it against the recorded MD5. Only the regional map is
taken back this way. The `objects/` copies are for restoring by hand: point
`WK_CACHE_REMOTE` at the same target, and a build restores the files its
lock pins. Builds never read `WK_INPUTS_REMOTE`.

A world pinned to a map that only your backup holds cannot be fetched by
anyone else. To share such a world, publish the map or pin one Geofabrik
still has.

## Local releases

A successful pinned joined build records
the asset and tile inventories in `complete.json`. A completed pinned
build with a failed verdict records them under `previewInputs`. Only an
[approved early preview](PUBLISHING.md#early-previews) can use those files.
Packing also requires
a verified acquisition receipt from `downloads.lock.json`. Keep the release store
outside the joined build store so retention cannot remove active releases.

```sh
node tools/world-release.mjs pack <joined-build-directory> <store>
(cd player && cargo run --release -- --world <store>/<id>)
```

The ID hashes a manifest of harness, world and asset commits, input
digest, acquisition ID, toolchain, flags and file hashes. The packer checks the
asset files, library, reachable subtrees, GLBs and model references. A packed
release is a folder with `assets/` and `tiles/`, so the player opens it as it
opens a build. Keep every release still in use: going back is opening an
earlier one. Use [Publishing WorldKit](PUBLISHING.md) to publish the verified
runtime graph and to roll back the public channel, which is independent of
these folders.

## Cutover evidence still required

Reconcile conflicting worktree revisions before migration. Compare every
record's placement across overlapping selections. Exercise a clipped wall,
a changed height and a gate. Verify a cold build and a warm build produce
the same world. Compare fixed views against the baseline and dated
evidence. Retain the original inputs and matching player until verified.
