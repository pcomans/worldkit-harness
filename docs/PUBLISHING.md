# Publishing WorldKit

**Avoid new app downloads and Apple notarization for world updates.**

The [Bevy player](../player/README.md) and the Godot app people download today read the
same published world. Preparing textures and making that download
[still need Godot](../player/README.md#what-still-needs-godot).

A hosted player opens a public channel once per session. The channel
selects an immutable release of the compiled world. The release pins the
tile hierarchy, object library, asset index and material contract.
A new session picks up an update or rollback. A teleport within an open
session keeps the same release.

## Choose what to ship

| Change | Action |
| --- | --- |
| Geography, building geometry, trees or texture maps using supported formats | Publish the verified world. Reuse the installed player. |
| Game logic, UI or performance fixes compatible with the same content | Export and distribute the player. Keep the world channel. |
| Required decoder, material contract or incompatible format | Prepare and verify a compatible player and world together. Give the pair a separate channel and keep the earlier one available. |

GitHub Releases carries the player archive and checksum. Keep generated
tiles, world models and world texture maps out of the download.
The playable character ships with the executable. Its rig, animations and
shirt artwork under `game/textures/player/` load before the world is available.
Change the character through a player release. World asset pins cannot
override the avatar. Source art stays
in the asset repository at the revision selected by the world. Private B2 storage
serves the build and evidence archives. Players need no storage credentials.

```mermaid
flowchart TD
  A["Pinned joined build with release approval"] --> B["Verify receipt and reachable files"]
  I["Matching texture imports"] --> B
  B --> C["Collect tile dependencies and compressed assets"]
  C --> D["Upload missing objects to Vercel Blob"]
  D --> E["Verify public bytes and immutable manifest"]
  E --> M{"Signed contributor meshes supplied?"}
  M -->|Yes| N["Verify and publish approved mesh areas"]
  M -->|No| F["Update channel if the expected release is still active"]
  N --> F
  F --> G["Confirm public readback"]
  P["Installed player"] --> H["Resolve channel once on startup"]
  G --> H
  H --> J["Read nearby index pages"]
  J --> K["Reuse verified cache entries or fetch missing tiles and assets"]
  K --> L["Decode, draw and enable collision"]
```

## Prepare a world

Use the [joined build and local release requirements](WORLD_STORAGE.md#local-releases).
A normal publication requires a successful `complete.json`, pinned
assets and an acquisition receipt. Keep the release store outside the build.

### Early previews

A full graded build can finish with known geometry failures. Inspect
`build.out.log` and `out/todo.json`, file the defects in the responsible
repositories and obtain approval to release an early preview. A crash,
partial build or missing data is ineligible. The failed verdict stands.

Run `node tools/world-release.mjs preview-id "$JOINED"` under the machine
lock. Record the ID with the review. It binds the receipt, build log, asset
pin, acquisition and player and tile hashes. For builds with
`previewInputs`, the inventories must match those saved at completion.
For an older completed build without that field, the first inspection
establishes the output baseline. Check the original files before approval.

Append `--preview=<reviewed-id>` to the same `pack` or `publish` command
below. Changes require a fresh review. The local and hosted manifests
include `preview.id` and `preview.verdict`. Identify the preview and link
the defects in the release notes. Never publish the build log, private
evidence or input files as part of the runtime graph. The player, decoder,
asset, tile, integrity and channel checks apply to every release.

### Import the player project

Publishing uses Godot to compress the textures. Use a fresh copy for its imports. Set `JOINED` to the completed build
directory, `STORE` to the local release store and `IMPORT` to a fresh
project directory in scratch. Run heavy steps under the machine lock.

```sh
cp -R "$JOINED/out/player" "$IMPORT"
node tools/machine-lock.mjs run --name=world-import -- \
  "$WH_GODOT" --headless --editor --import --path "$IMPORT"
```

The importer must produce S3TC and ETC2 variants of base color and normal
maps, plus the shared lossless roughness map. The publisher checks the
import settings and Godot's source and output checksums against the
packed inputs. A stale or missing dependency stops publication.

## Publish to a public Blob store

Use a dedicated public store. Provide the [Blob SDK credentials](https://vercel.com/docs/vercel-blob)
only in the publishing process. A protected CI release job can run the
same command with the joined build, imported project and store access.
Keep upload credentials out of pull request jobs, signing jobs, player
exports, command lines and logs.

Confirm redistribution rights and arrange required attribution **before**
uploading. Individual objects are public as soon as they are written.
The publisher follows the runtime graph. It excludes the internal receipt,
build reports, original PNGs, survey inputs, screenshots and private archives.

Set `EXPECTED` to `new` for an empty channel. For updates, use the full
release ID from the channel you intend to replace. Run from the harness
checkout with dependencies installed.

```sh
node tools/machine-lock.mjs run --name=world-publish -- \
  node tools/world-release.mjs publish "$JOINED" "$STORE" "$IMPORT" "$EXPECTED"
```

Record the printed release ID and channel URL. Publication verifies the
packed world, checks material compatibility, uploads missing content,
then verifies public reads. Local verification receipts under
`$STORE/.host-verified` bind a public URL and ETag to a verified SHA-256.
A repeat run checks metadata and skips matching payloads. A fresh machine
may need to read back all existing objects once.

The final channel write uses the previous ETag, or create-only semantics
on first publication. If another publisher wins, inspect the new release
before retrying. A failed upload can leave unreachable objects. Rerunning
the command reuses verified objects. Never delete content used by open
sessions or rollback targets.

Public channel changes can take [up to 60 seconds to propagate](https://vercel.com/docs/vercel-blob).
A fresh session may briefly open the complete previous release. The
publisher checks the channel after writing. If confirmation times out,
inspect the public reference before retrying. A successful read from one
location does not establish simultaneous propagation worldwide.

## Launch and distribute the player

Set `CHANNEL` to the public HTTPS URL ending in `/channels/v1.json`.
Test the channel directly with the Bevy player:

```sh
(cd player && cargo run --release -- --world "$CHANNEL")
```

Test it with the player people download today, too:

```sh
"$WH_GODOT" --path game -- --world=real --world-file="$CHANNEL"
```

The rest of this section makes that download, which is still the Godot
app. For distribution, stage a fresh project from the compatible game directory
with the native decoder built. Set `PLAYER` to a new directory. The
stager includes game code, shaders, material definitions and the decoder.
It embeds the public channel as the startup default. Inspect the export
preset and package the staged project with the platform's signing process.

```sh
node tools/world-release.mjs stage-player game "$PLAYER" "$CHANNEL"
"$WH_GODOT" --headless --editor --import --path "$PLAYER"
"$WH_GODOT" --path "$PLAYER"
```

The Mac release workflow embeds the public repository variable
`WK_WORLD_CHANNEL`. It starts the exported Apple Silicon app and requires
one hosted release, a loaded player and collision before signing. Only
main can use the `mac-signing` environment. GitHub stores the signed,
notarized and stapled ZIP and checksum as workflow artifacts.
Setting the public variable `WK_SMOKE_CHANNEL` launches a fixture during
verification and suppresses the GitHub release. The embedded URL remains
unchanged. Remove the variable before a production push. Releases require
a successful launch with the embedded channel. Reuse the app for compatible world updates.

A future GitHub world publishing job can run the same publish command
with a private write credential scoped to that job. Keep the website,
player, signing job and pull requests free of Blob write credentials.

## Roll back

Use the target release ID and the ID currently selected by the channel.
The command walks the retained public graph and verifies its dependencies
before changing the channel. It needs no source checkout of the old world,
texture imports or rebuilt tiles.

```sh
node tools/world-release.mjs rollback "$STORE" "$TARGET" "$EXPECTED"
```

Open a fresh session. Check the `HOSTED RELEASE` line against the target.
Keep the existing session open to confirm it remains on its original ID.

## Runtime files and caching

| Blob path | Contents |
| --- | --- |
| `channels/v1.json` | Mutable reference with channel schema version and release ID |
| `releases/<sha256>.json` | Immutable manifest with source revisions, material digest, two hemisphere roots, tileset, library and asset index digests |
| `objects/<sha256>` | Immutable JSON, subtree page, GLB or imported texture |

Each sparse page contains its subtree availability bytes, child page
hashes and tile entries keyed by [grid address](WORLD.md). Each tile names
its own dependencies. Changing a single level-18 tile changes that object
and its three index pages. The new manifest and channel bring the total to
six writes when other files stay identical. A geometry change can also
change coarser meshes. Those changed bytes get new identities too.

The asset index maps model files to GLB hashes and far-detail measurements,
and swatches to scale, roughness and platform-specific texture hashes.
The loader fetches only the dependencies of requested tiles. Embedded
tree textures and baked geometry stay inside their GLBs. Repeated uses
share the same objects.

The Bevy player keeps verified files in the system's cache folder, 4 GB at
most. In a browser it relies on the browser's own cache.

The rest of this section describes the Godot app's
[loader](TILES3D_LOADER.md#backends). It schedules geometry and maps together, prioritizing nearby detail as the
camera moves. Meshes can appear in baked colours while the material maps
download. The player verifies SHA-256 before installation, shares concurrent reads and
stores verified bytes under `user://world-objects-v1` across launches and releases.
There is no size cap or automatic eviction. Disk use grows with the
distinct content visited. A damaged cache entry triggers a fresh read. Missing content or
a persistent digest mismatch reports the failed object. The player
requires a reachable channel at startup, even with a warm disk cache.

## Contributor terrain meshes

A normal world publication leaves the contributor cache alone. To supply
verified terrain meshes alongside a world, use the three jobs below.
Keep them separate from the Mac release. The player never reads the mesh
index. A world-only change needs no new player download or notarization.

The signing and upload steps require a reviewed verification key, Blob
prefix and minimum generation in [the release pin](../pipeline/lib/window-source.mjs).
This checkout has no live pin. Both steps refuse an unconfigured release.
Never take a key or host from the world checkout or the package being signed.

### 1. Capture a clean release

Use an empty store outside source control. Run the trusted producer with
no signing key or Blob credentials. The joined build selects both main
revisions, requires pinned assets and downloads, and records the toolchain.

```sh
node tools/main-build.mjs "${WK_MAIN_BUILD_ARGS[@]}" --store="$FRESH_STORE" --capture-meshes
```

Capture deliberately recomputes regional solves and meshes. Budget for
a cold build. It uses hard links to the existing pinned downloads in a
temporary cache on the same volume. Solver and public cache reads and
writes are disabled for that child. Normal acquisition can still use
the configured private mirror during setup. The temporary cache is
removed on normal exit.

Use the completed directory printed by the command as `$JOINED`.
Check the verdict and compare the tiles against the clean reference.
Every recorded window must have been computed. A failed build, partial
selection, preview or reused run cannot supply the release. Keep
`meshes/inventory.json`, the selected archives and `complete.json`
private. They sit beside `out/`, outside the playable content.

### 2. Review and sign

Review redistribution rights and attribution independently. Approve
only entire level 14 areas. For tile `L/x/y`, divide both coordinates by
`2^(L-14)` and round down to find its area. A signed page replaces the
previous page for that area. Review coverage as well as additions.

The protected approval JSON contains the SHA-256 of the exact
`complete.json` bytes in `receipt`, a future Unix millisecond timestamp
in `expires` and an `areas` array. Each element gives the next positive
`generation` for that area (start at 1) and a `windows` array with
the reviewed `name`, `key` and archive `sha` from the private inventory.
Keep approval independent of the build job. Never generate consent by
scanning the machine cache.

The signing job reads the Ed25519 private key from standard input.
Use a protected secret provider. Keep Blob credentials and fork jobs
out of this environment. The destination must be new.

```sh
node tools/world-release.mjs sign-meshes "$JOINED" "$APPROVAL" "$SIGNED" < "$SIGNING_KEY_FILE"
```

The signer checks each approved file against its digest, task key and
geometry schema. It signs the area indexes and a private proof binding
the payload to the exact receipt and pinned host. Transfer the signed
directory to the publisher. Never pass the private key to the publisher.

### 3. Publish with the world

Use the existing protected Blob writer and the same joined directory.
The option cannot be combined with `--preview`.

```sh
node tools/machine-lock.mjs run --name=world-publish -- \
  node tools/world-release.mjs publish "$JOINED" "$STORE" "$IMPORT" "$EXPECTED" --meshes="$SIGNED"
```

The publisher verifies the proof, receipt, areas, file inventory and
Blob host before upload. After verifying the playable objects it writes
the signed meshes, then conditionally updates the player channel.
The proof stays private. Any mesh verification or upload failure stops
the channel update. Individual objects are public upon upload. Multiple
area updates are independent. A late failure or channel race can leave
some new indexes visible while the player still uses the previous world.
Exact mesh keys still govern reuse.

Under `build-cache/v1/<verification-key-digest>/`, the writer verifies
`objects/<sha256>`, retains `history/<area>/<generation>` and updates
`indexes/<area>` using the prior ETag. Retry an interrupted upload with
the same signed files. If an index expired after the history write, use
the next generation. Existing task keys must retain identical archive
bytes. A new signing key starts a separate namespace.

See [contributor reads and opt-out](CONTRIBUTOR_CACHE_PLAN.md) for
privacy and troubleshooting. To rehearse locally with a disposable key
and an in-memory store, set the usual asset, scratch and lock paths and
run the [synthetic comparison](../tests/bench/release-windows.mjs).

```sh
node tools/machine-lock.mjs run --name=mesh-release-fixture -- node tests/bench/release-windows.mjs
```
