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
- `npx skills install` restores the third-party skills in
  `skills-lock.json`. Once they are in the main checkout,
  `node tools/lib/worktree-skills.mjs` installs this clone's optional
  `post-checkout` hook. New linked worktrees get local copies verified
  against their own lockfile and matching Claude links. The hook skips
  ordinary switches and file checkouts. Missing or changed skills produce
  a warning and leave the checkout usable. The installer preserves an
  existing hook and refuses a custom hooks directory.
- `node tools/lib/worktree-setup.mjs` lists what a fresh worktree can need,
  each piece with its fix command. Fix only the pieces your checks use.
- Work in a worktree from `origin/main`.

## Running the tests

- `npm test`: the pipeline and tool tests, about 5 minutes.
- `cargo test` in `player/`: the Bevy player's tests.
- The full suite with the earlier player's tests, about an hour:
  `node tools/godot-tests.mjs "${WK_SUITE_ARGS[@]}" --out="$WK_SCRATCH/suite-<name>"`;
  one entry with `--only=<entry>`.
- Known reds on main are listed in [game/README.md](../game/README.md),
  Tests. A failure not on that list is yours until shown otherwise.
- A heavy step runs as
  `node tools/machine-lock.mjs run --name=<who> -- <command…>`, with
  `WK_MACHINE_LOCK` set (paths.local.sh). Heavy commands refuse to run
  outside the lock and print the command to run.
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
