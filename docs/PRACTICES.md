# Practices

The facts you need to run things here, and where things go. What is decided
for you is in [AGENTS.md](../AGENTS.md); the rest is your judgement.

## Setup

- Install what [README.md](../README.md) names (Node, osmium-tool). Copy
  [paths.example.sh](../paths.example.sh) to `paths.local.sh` (git-ignored),
  fill in this machine's paths and `. ./paths.local.sh`.
- Clone `worldkit-assets`, set `WK_ASSETS` to it and run
  `node tools/world-assets.mjs install`: the tree models and textures,
  which Git ignores here ([Assets](WORLD_STORAGE.md#assets)).
- For the whole test suite also install `rclone` and ImageMagick 7 (`magick`),
  and run `npm ci --ignore-scripts && npm rebuild sharp` in `tools/validate/`.
  Without them 44 tests fail, most without naming what is missing.
- A place with a survey point cloud fits its walls in Python and C++:
  [MAPPED_WALLS.md](MAPPED_WALLS.md) lists what that needs.
- `npx skills install` restores the third-party skills in
  `skills-lock.json`. Once they are in the main checkout,
  `node tools/lib/worktree-skills.mjs` installs this clone's optional
  `post-checkout` hook. New linked worktrees get local copies verified
  against their own lockfile and matching Claude links. The hook skips
  ordinary switches and file checkouts. Missing or changed skills produce
  a warning and leave the checkout usable. The installer preserves an
  existing hook and refuses a custom hooks directory.
- Work in a worktree from `origin/main`.

## Running the tests

Run the tests your change can break. The others say nothing about it, and
everyone waits for them.

- The player: `cargo test` in `player/`. It needs no world build and no
  pipeline tests. To see it run, open the live world.
- The pipeline and the tools: `node --test` with the test files your change
  reaches. Some reach a module only through a whole made-up build, so an
  import search does not find them all. If you cannot tell which, run
  `npm test` once, on the final version.
- A change to a format the pipeline writes and the player reads, such as
  [tiles](TILES3D_FORMAT.md), street lists and the
  [release](PUBLISHING.md#runtime-files-and-caching): the tests of both.
- `npm test`: every pipeline and tool test, about 5 minutes on a quiet machine
  and far longer on a busy one.
- Known reds of `npm test` are listed in
  [tests/declared.mjs](../tests/declared.mjs). A failure not on that list is yours until shown otherwise.
- A heavy step runs as
  `node tools/machine-lock.mjs run --name=<who> --budget-min=<minutes> -- <command…>`,
  with `WK_MACHINE_LOCK` set (paths.local.sh). Heavy commands refuse to run
  outside the lock and print the command to run. Past its budget a run
  prints `OVER BUDGET` and goes on: what to do about it is yours to judge.
  In a background run the line wakes nobody by itself.
- A build meshes its tiles on every core. On a machine with other work, set
  `WK_BUILD_WORKERS` to the number of cores it may take.
- Some tests depend on how fast the machine runs
  (tools/lib/timed-tests.mjs). On a busy machine, `--skip-timed` leaves
  them out, by name.

## Changing what a build draws

A change meant to alter output names the outputs it may change. Every
other output still compares byte for byte with main
(`tools/compare-builds.mjs`). A change to roads, decks or ground is also
built on a real place before and after, to show what changed there and
that nothing else did.

[Landing research](LANDING_RESEARCH.md) covers the extra comparison with
the experiment people reviewed.

## Where things go

- A fault, or work noticed but not done: a GitHub issue, in the same turn.
- A technical lesson: [LEARNINGS.md](LEARNINGS.md). A decision: the doc of
  the thing it decides, with what, why and when.
- Facts about one place: that place's files, never this repository.
- To the user: plain JPG or PNG images, or a page as a link. One
  recommendation and one decision per question.
