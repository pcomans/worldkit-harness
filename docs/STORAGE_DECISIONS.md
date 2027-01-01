# World storage decisions · PR #56

Keep production data and live channels isolated from rehearsals. [Current contracts](WORLD.md)
and [migration checks](WORLD_STORAGE.md) describe different stages of work.

## Agreed direction

| Decision | Reason and tradeoff | What a reversal would require |
| --- | --- | --- |
| Address authored work and tiles on one WorldCRS84Quad grid. Share authored records across selections and record their frames. | The same feature can occur in two builds with different origins. Selection boundaries must not duplicate approvals or erase a neighbour's work. Local coordinates need explicit projection. | Keep the original place trees until the migration has proven coverage and placement. Return readers, writers and data together. |
| Pin one asset commit in the world repository, and one in the harness for its tests and unpinned builds. Keep the art in plain Git. | The world can adopt new art independently of a game code release. Coordinating two commits costs an extra step. Git LFS downloads count against one shared monthly allowance, which a few public clones would use up. Plain Git keeps every version of a changed file in the history. | Restore the earlier world revision and its exact asset commit. Retain the matching game. |
| Keep one local cache per machine and automatically synchronize with private B2. | Separate scratch directories prevented reuse and alternating revisions could evict each other. A remote-only cache would redownload gigabytes. Shared storage needs immutable identities and trusted writers. | Disable remote access at the machine boundary. Preserve original survey inputs and receipts. Recompute disposable stages if necessary. |
| Archive completed jobs by explicit output list. Give private references a separate root and bucket. | Scratch can contain credentials, unfinished writes and private evidence. Deduplicate within each access boundary. Completion requires identifying safe files. | Retain originals until a verified restore. Restore by manifest into a new directory. |
| Use JPEG only for historical viewing copies. | JPEG is lossy. Preserve transparency, exact-pixel evidence, build inputs and linked originals. Filename patterns cannot prove disuse. | Recover the PNG from retained originals. JPEG cannot reconstruct it. |
| Release the assets, model library and tiles together. | The player refuses another tile format or a tree model whose hash differs. Retaining whole releases costs storage. | Switch new sessions back to the prior verified bundle and keep existing sessions on their selected revision. |

## Publishing direction

[Publishing Worldkit](PUBLISHING.md) describes the publisher and the
release checks.

| Decision | Reason and tradeoff | Recovery |
| --- | --- | --- |
| Version the installed player and compiled world independently. Pin compatible revisions in one release. | Reusing the signed player avoids downloads and repeat notarization. A new format or bundled model may require a coordinated release. Check bundled model hashes before activation. | Reject incompatible pairs before activation. Restore the previous compatible release for new sessions. |
| Keep geography out of GitHub downloads. Serve immutable world data from public object storage. | Players fetch nearby data. Sharing unchanged objects reduces uploads but requires a mapping from grid addresses to hashes. | Retain objects referenced by supported releases and active sessions. Roll back the release pointer without rewriting tiles. |
| Fetch over one HTTP/2 connection in the desktop player. | A connection per file is slow: a downtown load from an empty cache took about 61 s that way, 19 s with connections kept open and 18 s over HTTP/2 (December 2026, M1 Pro). | Revisit the transport if streaming problems arise. Keep the published world format stable. |
| Put sparse content references in small index pages, one per subtree, or per square of the coarsest tiles. | Reuse unchanged geometry without downloading a global tile list. A changed tile rewrites its ancestor pages. | Reopen the prior release by its immutable ID. |
| Let the tiles of a square share a file, and fetch it whole (December 2026). | The store [bills each upload](https://vercel.com/docs/vercel-blob/usage-and-pricing), and a file for each tile of the whole Earth would cost some $2,000. A player also gets tiles it does not need, at the edge of what it sees. Ranges of a larger file would spare it those, but a part of a compressed file cannot be unpacked by itself. The store also refuses the question a browser may ask before a range (a CORS preflight, 405). A whole file is checked and cached as before. | Change the limits in [tile-bundles.mjs](../tools/lib/tile-bundles.mjs): players read any grouping. |
| Keep every file deflated, under the digest of what it holds (December 2026). | The store bills what it keeps, and uncompressed the whole Earth's coarsest tiles would take about 1,200 GB, not 250. Index pages repeat the same text, so this also does away with their bulk. Two machines can deflate the same bytes differently, so the name comes from the bytes before. The player has to unpack each file. | Change the release version, and publish world and player together. |
| Stream reusable models and compressed texture maps from a separate asset index. | Keep the application small. Publishing compresses the maps once, so the player only uploads them. A first visit needs network access. | Retain the objects of supported releases and the pinned model revision. |
| Activate through a conditional Blob channel write. | A concurrent publisher cannot silently replace a newer release. CDN propagation delays visibility. | Verify the public reference and switch to a retained release using its ID. |
| Keep verified objects across launches, up to 4 GB. | Revisiting a location reuses unchanged downloads. What was used longest ago goes first. | Remove damaged objects and verify the new bytes before use. |

## Implementation choices

- **Input integrity.** Hash and decode one survey buffer. A second path
  lookup could read a replacement node. The synthetic replacement test
  failed before the fix and passed afterward. A buffer costs memory for
  one compressed node. Keep a trusted acquisition manifest with world
  history because the EPT node-name digest alone cannot identify the data.
- **Cache identity.** Address solutions by stage inputs, solver source and
  toolchain. A mutable latest file would let alternating branches evict
  each other. Multiple revisions consume more disk. Discard only results
  that can be rebuilt. Keep these files private to trusted builders.
- **Asset staging.** Read the files from the pinned commit, verify their
  digests, then stage a fresh folder for each output. This costs a copy but
  prevents a failed update from changing another build's models. A repeat
  may reuse an identical folder. Never overwrite edited files.
- **Scope of verification.** Synthetic fixtures and isolated rclone remotes
  test the implementation. They cannot establish live B2 performance,
  redistribution rights or visual correctness. A live migration needs
  separate authorization.
- **Historical coordinates.** Preserve the original coordinate convention,
  projection revision and origin for any local measurements. Commit
  `a7fb531e` converted piece version 1 (east, south) using the spherical
  projection. Commit `2419a05e` subsequently changed the projection to
  ellipsoidal scales. Using today's projection to recover those old metres
  can move a corner by metres. A read-only rehearsal using the earlier
  formula matched all seven old copies to one existing version 2 record,
  with every field equal. This demonstrates one distinct piece. Preserve
  unresolved revisions and stop on conflicting versions of the same ID.
- **Release isolation.** The player selects one immutable release per
  session and never writes to it. This preserves rollback and the original
  hashes.
- **Wall reviews.** Version 3 shares geographic endpoints and a
  fingerprint of the mapped evidence. Hash equality alone lost a valid
  label in a synthetic reprojection after solver rounding. Compare every
  endpoint within 0.2 mm, just above the combined rounding error of two
  positions rounded to 0.1 mm per axis. Reject ambiguous matches. Old
  hashes require their source reports. Keep the original records until
  migration has been reconciled. Use one global registry and filter reviews by geographic coverage.
- **Build identity.** Include the host target in the joined-build key.
  Record the acquisition digest separately from
  the digest of the full local data folder. Every release requires an acquisition receipt.
- **Early previews.** Require an explicit reviewed ID to publish a completed
  full graded build with known geometry failures. Bind the failed verdict to
  the hosted release and record the defects in issue trackers. This lets
  users try the world while preserving the normal pass requirement, file
  integrity checks and a record of what was reviewed.

## Roll forward and preserve history

A read-only check of the current world revision found valid authored
model inputs alongside older generated roof shapes and a different
local survey snapshot. Keep the method checks and regenerate derived
shapes from the matching survey. A place ID alone cannot select a
survey revision. The approved cache layout replaces the mutable place
directory with snapshot directories keyed by manifest digest. Two
checkouts on different surveys share identical data through read-only
hard links to SHA-256 objects. This requires a filesystem supporting hard
links within the cache. Fetch stages writes away from live data and
checks for concurrent metadata edits before switching the checkout.
A failed transfer can be retried from the retained local snapshot.

The acquisition manifest remains in world history. Remote storage holds
objects by content digest so a second survey does not upload matching
nodes again. The cache trusts its private writers. A verified receipt
suppresses repeat publication for a given remote and snapshot. Retain
objects referenced by any supported revision. Automatic deletion would
need a complete reference inventory and is outside this change.

## Roll-forward rehearsal

The current map and survey planner accepted a newer acquisition for
the same place definition. In an isolated copy, the current method
regenerated roof shapes that all passed the reader. Every building
with a recorded height had a matching shape outline. The refreshed height run read
686,420,832 survey points. All 1,046 earlier outlines survived. Eight more
now have matching records, five with flags. Of 1,054 readings, 1,050
have a roof height. Comparing the common records, 426 roof heights
changed by up to 0.318 m, 427 ground readings changed, 50 point counts
changed and one roof cell count changed. No earlier flags changed.
The second pass regrouped the method 4 shapes by verified outline and
survey. Retain the source snapshot for rollback and visual comparison.

The extended survey covered two previously interpolated stretches.
The agreement check rejected 1,649 stations more than 1 m from their
prior guesses. Every previously measured station matched. For the
rehearsal, use trusted returns and retain the hidden approach until
the first visible station. Keep the originals and the 1 m check.

## Spatial ownership

The common ancestor of all touched T2 cells owns the record. At the
hemisphere boundary that can be the world root. Record exact membership
in `coverage.json` for multi-cell features so a distant selection sharing
only the ancestor cannot load or retire them. Determine ownership from
the complete mapped feature before clipping or rounding. This costs a
coverage check and keeps ownership stable across selection boundaries.

The selection ID owns its projection, derived measurements and lists.
Changing a frame requires regenerating these products. A partial run
may refresh only its selection. The player starts at a latitude and
longitude.

## Integration review

- Keep a single immutable acquisition open for the lifetime of each build,
  derivation and migration. A checkout can switch pins while its ignored
  data link still points at the previous revision. Re-resolve managed
  input paths through the snapshot and preserve authored paths in the
  checkout. A regression switches revisions both before and during use.
- Include accepted offshore cells when resolving measurements and
  authored deck inputs. A bridge can have ways wholly over water.
  Land cells still determine start eligibility and generated land lists.
- Preserve line digests in their source frame and convert station
  distances segment by segment. A single ratio over the whole line
  would move points through bends when latitude changes.
- Commit a spanning appearance record and its coverage together. A
  failed local write must roll both back. Test this by interrupting
  the second rename. This is a simulated failure.

## Rollback and legacy decisions

A checkout can retain an ignored `data/` link when Git removes the
download lock. Refuse that combination before reading any survey files.
Restore the matching lock or detach only the link before using standalone
data. This preserves the shared snapshot for other checkouts.

A legacy wall approval on a single mapped way follows the full way.
Where source geometry or review evidence is ambiguous, migration stops
before publishing a tree. Reconcile those records against the original
reports as described in [the rehearsal](WORLD_STORAGE.md). This adds
manual work for affected trees and avoids silently transferring an
approval to a different feature.

## Checking bridges on the halving grid

The width check excludes tile cuts under [the existing drive rules](DRIVE-CHECK.md).
Moving a synthetic span onto a longitudinal seam produced a false 6.85 m
reading on a 12 m deck. Decoding both tiles confirmed the top continued
at the same height. Check the adjacent tile within the existing 5 mm
seam allowance before excluding a sample. A missing, separated or
elevated neighbour still leaves the exposed edge measurable.

## Rehearsal cache and large buildings

The full-world rehearsal used a private temporary cache shared by its
diagnostic and build checkouts. This kept experimental data out of the
machine cache and B2 at the cost of a cold solve. The first road fit took
5,145.526 seconds. With the same inputs and code, reuse took 1.273 seconds.
The normal shared cache remains the default. Cache keys currently include
all pipeline library modules, so even unrelated edits can invalidate a
result. Preserve the recorded keys. Never relabel a solve for another
revision.

Four façades failed on the default Node stack while finding a neighbouring
hero's top. Scan the model vertices for the maximum height. The number of
vertices no longer determines the number of arguments in one call, and
the party-wall rule is unchanged.
