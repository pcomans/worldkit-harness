# Publishing Worldkit

**Avoid new app downloads and Apple notarization for world updates.**

A hosted [player](../player/README.md) opens a public channel once per session. The channel
selects an immutable release of the compiled world. The release pins the
tile hierarchy, object library and asset index.
A new session picks up an update or rollback. A teleport within an open
session keeps the same release.

## Choose what to ship

| Change | Action |
| --- | --- |
| Geography, building geometry, trees, painted streets or texture maps using supported formats | Publish the verified world. Reuse the installed player. |
| Game logic, UI or performance fixes compatible with the same content | Release the player. Keep the world channel. |
| A format, material or kind of street object the released player does not have | Agree on the change between the two tracks. Verify the new player with the new world, publish the world, then the player at once. Players from before then refuse the world by its version, so the game is down for everyone in between. |

The player and the world are separate tracks that meet at the channel, and
usually different agents have them. The [player release skill](../.claude/skills/player-release/SKILL.md)
is for the first. The rest of this page is mostly for the second. A finding
about the other track is handed over with its evidence.

GitHub Releases carries the player archive and checksum. Keep generated
tiles, world models and world texture maps out of the download.
The playable character ships with the executable: its rig, animations and
shirt artwork are in `player/assets/`. The player carries the basic street
kit. The world supplies detailed cars in `models/cars/` and shared surface
finishes in `textures/swatches/finish.*/`, including fabric and road spray.
It also supplies street paint and the lists of cars, furniture and boulders.
Change the character through a player release. World asset pins cannot
override the avatar. Source art stays
in the asset repository at the revision selected by the world. Private B2 storage
serves the build and evidence archives. Players need no storage credentials.

```mermaid
flowchart TD
  A["Pinned joined build, checked"] --> B["Verify receipt and reachable files"]
  B --> C["Collect tile dependencies and compress the textures"]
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
[Blocks joined as one world](WORLD.md#building-in-blocks) are packed the same
way. If any block fails its own checks the joined world is an early preview:
its `preview-id` names the blocks and every file.
New tree kinds, models or sizes need no build: [update the trees of the
finished world](TREE_MODELS.md#new-trees-in-a-finished-world) and pack the result. Players
then download only [the files](#runtime-files-and-caching) of the tiles with
changed trees and the models they meet.
The same goes for a [landmark in place of a
building](STRUCTURE_MODELS.md#a-landmark-in-a-finished-world).

Before publishing, play the packed world in the player that will open it
and compare the weight of its tiles with the live release. Every session
loads the coarse tiles, wherever it starts. Phone profiling is optional.
See [SAFARI.md](SAFARI.md) for help diagnosing memory problems.

### Early previews

A full graded build can finish with known geometry failures. Inspect
`build.out.log` and `out/todo.json`, and file the defects in the responsible
repositories. The build can go live as an early preview if it has no serious
fault that the live world does not have; otherwise the user decides. A crash,
partial build or missing data is ineligible. The failed verdict stands.

Run `node tools/world-release.mjs preview-id "$JOINED"` under the machine
lock. Record the ID with the review. It binds the receipt, build log, asset
pin, acquisition and the asset and tile hashes. For builds with
`previewInputs`, the inventories must match those saved at completion.
For an older completed build without that field, the first inspection
establishes the output baseline. Check the original files before publishing.

Append `--preview=<reviewed-id>` to the same `pack` or `publish` command
below. Changes require a fresh review. The local and hosted manifests
include `preview.id` and `preview.verdict`. Identify the preview and link
the defects in the release notes. Never publish the build log, private
evidence or input files as part of the runtime graph. The asset, tile,
integrity and channel checks apply to every release.

## Publish to a public Blob store

Use a dedicated public store. Provide the [Blob SDK credentials](https://vercel.com/docs/vercel-blob)
only in the publishing process. A protected CI release job can run the
same command with the joined build and store access.
Keep upload credentials out of pull request jobs, signing jobs, player
builds, command lines and logs.

Confirm redistribution rights and arrange required attribution **before**
uploading. Individual objects are public as soon as they are written.
The publisher follows the runtime graph. It excludes the internal receipt,
build reports, original PNGs, survey inputs, screenshots and private archives.

Set `WK_WORLD_CHANNEL` to the world's public address, as the player takes it:
it names the folder of the store to publish to. Set `EXPECTED` to `new` for an empty channel. For updates, use the full
release ID from the channel you intend to replace. Set `JOINED` to the
completed build directory and `STORE` to the local release store. Run from
the harness checkout with its dependencies and [Rust](https://rustup.rs)
installed.

```sh
node tools/machine-lock.mjs run --name=world-publish --budget-min=<minutes> -- \
  node tools/world-release.mjs publish "$JOINED" "$STORE" "$EXPECTED"
```

Publishing compresses the shared finishes and every swatch the tiles use
into KTX2 files with mipmaps. Base colour uses sRGB BC1 for opaque images
and sRGB BC3 for images with transparency. Normals use BC5 and roughness
uses BC1. A map whose sides are not multiples of 4 pixels stops
the publication. Each is stored a second time without its largest level,
which is three quarters of the file: phones fetch only that one. A phone's
browser refuses a release without them, so publish the world before a player
that needs more of it. The compressed files live in a temporary folder and are
never written to the build.

Record the printed release ID and channel URL. Publication verifies the
packed world, compresses its textures, uploads missing content,
then verifies public reads. Local verification receipts under
`$STORE/.host-verified` bind a public URL and ETag to a verified SHA-256.
A repeat run checks metadata and skips matching payloads. A machine without
the receipts looks up and downloads every object already in the store once.
For a large world that is most of the cost: when publishing from a sandbox,
keep this folder somewhere that outlives it.

The final channel write uses the previous ETag, or create-only semantics
on first publication. If another publisher wins, inspect the new release
before retrying. A failed upload can leave unreachable objects. Rerunning
the command reuses verified objects. Never delete content used by open
sessions or rollback targets.

Nothing removes files that no release needs any more. After a change of the
release version, publish into a new folder of the store, so the old one can go
as a whole once no player reads it.

Public channel changes can take [up to 60 seconds to propagate](https://vercel.com/docs/vercel-blob).
A fresh session may briefly open the complete previous release. The
publisher checks the channel after writing. If confirmation times out,
inspect the public reference before retrying. A successful read from one
location does not establish simultaneous propagation worldwide.

## Launch and distribute the player

Set `CHANNEL` to the public HTTPS URL ending in `/channels/v1.json` and open
it:

```sh
(cd player && cargo run --release -- --world "$CHANNEL")
```

The [Mac release workflow](../.github/workflows/mac-release.yml) makes the
download, in the public `worldkit-harness` only: it is switched off in the
development repository, whose releases end at build 22. A player change
reaches people in two steps:

1. **Main is mirrored to `worldkit-harness`.** This is not automatic. A
   Claude session does it after each merge, once a scan finds nothing private,
   and it stops when that session does.
2. **The workflow releases it.** This needs nobody. On every push to the
   public main, and every three hours, it compares main with the commit of the
   newest release. If something that goes into the app differs, it builds and
   releases it. A release that failed or was skipped is made by a later run.
   Never re-run an old one: it would publish its old code as the newest.
   A run by hand from the Actions page builds even if nothing differs, unless
   another run replaces it in the queue. A new list of places in
   `worldkit-places` needs one, or goes out with the next player change.

It builds `WorldKit.app` with [`mac-app.sh`](../player/mac-app.sh) and the
public repository variable `WK_WORLD_CHANNEL` as the world it opens. It then
starts the app and requires one opened release, ground under the player,
every tree and texture loaded, no error in the log and a picture. A player
that needs a world which is not live yet fails here, before it is signed, and
comes out by itself once that world is live. So nothing is held back by hand.
Only main can use the `mac-signing` environment, which signs, notarizes and
staples the app. The GitHub release holds the ZIP and its checksum.

The installed app does not update itself or say that it is old. Its build
number is in the menu bar, under About. The newest is the number in the title
of the [latest release](https://github.com/pcomans/worldkit-harness/releases/latest).

Setting the public variable `WK_SMOKE_CHANNEL` launches a fixture during
verification and suppresses the GitHub release. The embedded URL remains
unchanged. Remove the variable as soon as the test is done: until then no
release comes out, and a player change is signed again every three hours.
Reuse the app for compatible world updates.

A future GitHub world publishing job can run the same publish command
with a private write credential scoped to that job. Keep the website,
player, signing job and pull requests free of Blob write credentials.

## Roll back

Use the target release ID and the ID currently selected by the channel.
The command walks the retained public graph and verifies its dependencies
before changing the channel. It needs no source checkout of the old world
and no rebuilt tiles. `WK_WORLD_CHANNEL` names the world, as for publishing.
A release of an earlier version is refused, and so is one without the small
maps phones need. Going back past a new version takes the harness checkout and
the player of that time, both together.

```sh
node tools/world-release.mjs rollback "$STORE" "$TARGET" "$EXPECTED"
```

Open a fresh session. Check the release ID in its log against the target.
Keep the existing session open to confirm it remains on its original ID.

## Runtime files and caching

| Blob path | Contents |
| --- | --- |
| `channels/v1.json` | Mutable reference with channel schema version and release ID |
| `releases/<sha256>.json` | Immutable manifest with source revisions, the world tree's roots, tileset, library and asset index digests |
| `objects/<sha256>.deflate` | Immutable JSON, index page, file of tiles, model or compressed texture, stored deflated |

**Objects are stored compressed**, as raw deflate, and the name is the digest of
what the file holds, not of the compressed bytes: two machines can compress the
same file differently, and it must not be uploaded again for that. Bare tiles and
index pages are mostly the same text over and over. Compressed, a page is a
hundredth of its size. The player checks the digest after it has unpacked a file.

**Small tiles share a file.** An upload costs the same whatever its size, and
the coarsest tiles of all land on Earth are many millions of a few kilobytes
each. So [the publisher](../tools/lib/tile-bundles.mjs) puts the tiles of one
level that lie in one square of the [grid](WORLD.md), each with the pictures of
its street map, one after the other into one file. The square is the largest, of
16 by 16 tiles at most, whose file holds at most 2 MB and takes about 640 KB at
most on the way to a player, as the quickest deflate estimates it. A tile that is
larger by itself has a file of its own. Nothing outside a square decides about it,
so where nothing changed the files are the same and are not uploaded again. A new
Node with another zlib can divide a square at the limit differently: a few uploads more.

A page of the index lists, by [grid address](WORLD.md):

| Entry | Contents |
| --- | --- |
| `subtrees` | The availability bytes of each subtree it covers |
| `children` | The hashes of the pages below it, each under the square it covers |
| `files` | The hashes of the files its tiles are in |
| `tiles` | Where each tile is: `[file, first byte, bytes]`, or `[file]` for all of it. `file` counts in `files` |
| `streets` | The same for the pictures of a painted tile: `paint` (WebP), `direction` (PNG) and `detail` (RGBA PNG) |

There is a page for each root and each level 7 square. The pages of the coarsest
tiles, level 14, share files by square as the tiles do, up to 96 KB on the way.
The shared artwork for the detail map lives in the world's `finish.street` swatch.

The player fetches a whole file, checks it against its hash and takes the tile
out. It keeps the files used last in memory, 16 MB at most, for the tiles it asks for next.
Changing a single level-18 tile changes its file, which holds the tiles beside
it, and its index pages: three, or two where tiles are widened. The new manifest
and channel bring the total to six writes, or five, when other files stay identical. A geometry change can also
change coarser meshes. Those changed bytes get new identities too.
`node tests/bench/tile-bundles.mjs` counts uploads and downloads in made-up worlds.

The asset index maps tree model files to GLB hashes, and swatches to the
metres one repeat covers, the hashes of their three maps, and under `small`
those of the maps for phones. Its `streets` names the lists of what stands on
the streets when they have been painted. `streets.models` maps each
close car body and wheel filename to a GLB hash. The player requests
these as the car comes into view and retains the basic model until both
files arrive. The release check follows every model hash during rollback.
The player fetches only the files and models of requested tiles. Embedded
tree textures and baked geometry stay inside their GLBs. Repeated uses
share the same objects.

The player keeps verified files in the system's cache folder, 4 GB at most.
When the store cannot be reached it opens the release it last saw there. In a
browser it relies on the browser's own cache.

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
node tools/main-build.mjs "${WK_MAIN_BUILD_ARGS[@]}" --store="$FRESH_STORE" --budget-min=<minutes> --capture-meshes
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
node tools/machine-lock.mjs run --name=world-publish --budget-min=<minutes> -- \
  node tools/world-release.mjs publish "$JOINED" "$STORE" "$EXPECTED" --meshes="$SIGNED"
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
node tools/machine-lock.mjs run --name=mesh-release-fixture --budget-min=<minutes> -- node tests/bench/release-windows.mjs
```
