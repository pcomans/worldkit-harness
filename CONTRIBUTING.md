# Contribute a place

You can [model and play a town](docs/HOMETOWN.md) before deciding to
contribute it. For a typical street, the only pull request is in
`worldkit-places`.

| What you changed | Where to open a pull request |
| --- | --- |
| A place recipe, map correction, building design, tree placement or survey record | `worldkit-places` |
| A reusable model or texture, with its source, licence and attribution | `worldkit-assets` |
| A general building generator, solver, renderer or game behavior | `worldkit-harness` |

A tree on a particular corner is a placement. A new tree model shared
by many streets is an asset. A procedural landmark using existing
materials can live entirely in the world data.

## Propose the change

All three repositories are public. Fork only the ones you need to change,
push a branch to your fork and open a PR against the upstream
repository's `main`. `worldkit-harness` is published as snapshots of the
development repository, so a maintainer carries an accepted harness
change into the next snapshot.

For a place, include the recipe, [source and download records](docs/FETCH.md),
attribution and relevant [world inputs](docs/WORLD.md). Check for an
existing record where selections overlap. Keep private reference images,
downloaded datasets, the `data/` link, solver caches and compiled tiles
out of Git.

Link related PRs. For a world using [pinned assets](docs/WORLD_STORAGE.md#assets),
the world PR references the accepted asset commit and file digests in
`assets.lock.json`. A new asset needs a supported consumer in the harness.
An assets PR alone does not make it appear in a build.

## Give reviewers a route

Describe what changed, where to start and what to look for. Include the
harness revision, build command and verdict, known gaps and comparable
in-game views. For a new town, give reviewers a recognizable approach
to the landmark. For a change to an existing street, show the same
corner before and after. Share only material you can redistribute.

Reviewers can [rebuild and play from disk](docs/HOMETOWN.md#open-a-local-preview).
A contributor's screenshots illustrate the change. The project builds
from accepted inputs for [publication](docs/PUBLISHING.md).
