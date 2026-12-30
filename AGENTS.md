# Working agreement

For everyone working in this repository, person or agent.

## Simulator research constitution

On `research/ground-label-oracle`, this direction governs experimental
reconstruction, including work in scratch. Re-read it when resuming work.
It stands until the user changes it.

**We are responsible for getting the world right.** Aim for a convincing
world at global scale. Challenge a local rule when it gets in the way.

- **We decide what needs repair.** Use the supplied map, simulated survey
  and products derived from those observations. A mapped wall with evidence
  of a step is ours to investigate even if Worldkit never lists it in
  `todo.json`. Treat connected structures as a whole.
- **Ignore Worldkit flags and validation when choosing, fitting, scoring
  and ranking experimental repairs.** A missing flag, an overlap warning
  or a failed join check cannot veto a trial or cause a silent return to
  the baseline. If the builder cannot emit geometry, isolate the obstacle
  in research and report any remaining gap. Keep production unchanged.
- **Judge the finished place.** Compare the same fixed geography, including
  buildings, roads, wall ends and neighboring ground. Count damage as well
  as repairs. Inspect matched in-game views. Moving a bump across a boundary
  does not fix it. Report how often the method applies and what it skipped.
- **Keep separate errors separate.** Report the wall's position, face, foot
  and crest independently of terrain height and roughness. Check the ground
  on both sides, around the ends and beneath the structure. Distinguish
  exposed defects from buried geometry. Report whole-scene error alongside
  these measurements. A gain in one cannot erase a regression in another.
- **Keep the comparison honest.** Reserve reference geometry and heights
  for evaluation. Keep unknowns visible, distinguish inference from
  observation and record materials, methods and outcomes. An experimental
  result makes no claim that production checks passed.
- **Step back every hour during active research.** Reconsider which problems
  matter most to the whole world. Give a research subagent those concrete
  problems and ask what others have tried. Check the primary sources and
  log what to test, what to set aside and why. Record the time of the
  review so the next session can pick up the cadence.

## The goal

A durable harness that can model the entire world and, as proof of it, as
much of the world as we can build with that harness. worldkit is a set of
tools, processes and best practices for building playable virtual worlds
from real places: map data, survey terrain and dated photos in; a playable
world out, opened in [the Bevy player](player/README.md). The current goals are in [docs/ROADMAP.md](docs/ROADMAP.md).

Weigh every change, every piece of new information and every breakage
against that goal. What makes the harness stronger is good; a change that
does not generalize is not made.

## Core tenets

Above every other rule here:

1. **There should be only one way to do anything.** Building parallel paths
   requires the user's explicit permission.
2. **Premature optimisation is the root of all evil.**
3. **We build the harness to produce a world at global scale. We build the
   demo to run this world at global scale.**
4. **The harness is the product, the world is the evidence.**
5. **Avoid new app downloads and Apple notarization for world updates.**
   Reuse the signed player by default. If the world needs a new player
   capability, verify the two together first. Then the world goes live and the
   player follows at once: in between, the live player refuses the world. The
   two are separate tracks: whoever has the player neither builds nor publishes
   the world, and whoever has the world does not release the player. What belongs
   to a place comes from the asset store: pinned from `worldkit-assets`,
   published with the world and streamed. The player carries only what every
   world shares, or its download grows with each place we add. See the
   [publishing design](docs/PUBLISHING.md).
6. **Time is precious.** Give every task and run an ambitious but achievable
   goal and a time budget in proportion to the change. Know the question a
   run answers, and take the smallest run, and only the tests, that answer
   it: a full build or a whole city is for what nothing smaller can show.
   Five hours to check a tiny change is a red flag, planned or not. Elapsed
   time is easy to misjudge, so keep it on a real clock. Past the budget,
   reconsider; going on can be right, with a new budget and a reason. The
   budget is a signal and never lowers the bar for done.

## Model in Blender

Blender is the only authoring path for new 3D models, from street furniture
and trees to buildings and landmarks. Keep repeated designs configurable
and preserve what makes them recognizable at play distance.

**We use Blender to create models. We use procedural, deterministic rules
based on location data to place them.**

**Hand-authored Worldkit geometry is deprecated. Do not use it for new
content.** Keep existing building files and geometry generators working
for maintenance and rebuilds. Never copy them as a starting point for a
new model. Site measurements, membership and placement remain Worldkit
inputs. See [detailed content](.claude/skills/detailed-content/SKILL.md).

**A building's levels of detail are to be modeled in Blender: four meshes
per model, each with the distance up to which it is used. The player loads
the one in range.** Street structures work this way once
[worldkit#289](https://github.com/pcomans/worldkit/pull/289) lands. Unique
buildings follow, so [new ones bring their four
levels](.claude/skills/sandbox-agents/landmark.md). Today a building file has
two forms, switched with the tiles: whole in the finest tiles, which reach at
least 200 m ([more by setting](player/README.md#level-of-detail)), and beyond
with each solid replaced by what its [`far`](docs/BUILDINGS.md#volumes) names.

## Done is in the built world

For a [building survey or grouping proposal](.claude/skills/family-discovery/SKILL.md),
the result is the photographic evidence and recommendations. Built-world
review applies when implementing changes to the world.

A fix or a feature is done when you have looked at it in the built world:
the place built, the game run, the view shot, and compared with dated real
images of the spot. Numbers and passing tests are proxies; they tell you
where to look, not that it is right. For map imagery use the `browser`
skill (Browserbase); the imagery is reference only and is never copied into
an asset, a texture, the repository or a deploy.

For [visual review](.claude/skills/human-visual-review/SKILL.md) by people or AI,
show each real location’s captured public images beside its in-game
screenshots. Include a map pin and separate Google Street View and Google
Earth links for further exploration. The review must work without them.

Pictures and films that present the world, on the website or in a post,
need a much longer view distance than play does. The player's defaults
trade distance for speed: far buildings lose their windows and facades,
and far trees disappear. [Level of detail](player/README.md#level-of-detail)
raises both, at a price in loading time and memory: a view that has not
loaded in time saves an incomplete picture and reports an error.

A new test must be able to fail: see it red once before the change. Fix
what produces a wrong output, not the output.

## You decide

How to do the work, what to check and how, and when to land it on main.
Find faults and fix them. Say what you verified and what you did not. We
choose the best model for each task: [docs/MODELS.md](docs/MODELS.md).

## Guardrails

These hold on every task, because what they protect can be harmed by any
change.

- **The data.**
  - No quiet fallbacks: code that meets something wrong stops and says what
    and where. No check is loosened to make a build pass, and a check that
    did not run is not a pass.
  - What the harness does not know (unknown, magenta) and what it adds that
    the data does not show (invented, orange) is drawn to stand out while
    building, not to blend in, and is listed in the build's data. It can be
    hidden during gameplay. Where invented and measured meet, invented
    yields.
  - No built output is edited by hand: hand work goes in as an input.
  - Pre-alpha: when a format changes, its writer and every reader change
    together, and the old form is refused by name.
- **The repository.**
  - Nothing place-specific in harness code, tests or fixtures: made-up
    places only. A fault is fixed by a general rule; where a source is
    wrong about one real thing, the correction is an input in that place's
    files.
  - No third-party text or images. No machine paths, secrets, account names
    or personal details.
  - No force pushes.
- **Build and test scope.** Run the [tests your change can break](docs/PRACTICES.md#running-the-tests), not all there are: a player change needs no world build.
  A complete release can reuse verified outputs. If a small change forces unrelated work, fix what prevents reuse.
- **User time.** Never keep the user waiting unless a technical constraint makes the delay unavoidable. Interactive launches bypass the machine lock.
- **The machine.** Heavy steps run under the machine lock, five at once at
  most. Never `pkill` or `killall`: stop only processes you started, by
  PID.
- **Disk space.** Keep temporary work, including builds and intermediate renders, in your
  scratch folder. Reserve visualization folders for final deliverables and
  the files they need. After the task, remove your own disposable outputs
  once no active job, review or handoff depends on them. Preserve source
  files, evidence and shared caches.
- **Downloaded data lives once, in `~/.worldkit-cache`.** Share this root
  across worktrees. Regional extracts live in `geofabrik/`. Each pinned
  checkout links `data/` to `snapshots/<manifest digest>/data`. Identical
  files share read-only objects in `objects/<sha256>`. Never edit through
  a data link. Fetch into staging and commit `downloads.lock.json` with
  `sources.json`. Preserve legacy data until its contents are verified.
  Solver results in `solutions/` also belong to the machine. See
  [storage](docs/WORLD_STORAGE.md) for automatic private remote sync.

## Ask first

If a decision NEEDS the human, ask using your tool. Questions to the human
raised without tool use will not be seen.

If a system failure blocks completion, including automatic approval review
denying a required action such as a push, immediately use the ask tool to
tell the user what failed, why, and what you need to proceed.

Only what you cannot decide or cannot undo:

- **Direction and taste:** a change of goal, or whether the world looks
  right.
- **A second way to do something** (Core tenets, 1).
- **Accounts:** opening an account, changing a plan or making a commitment
  in the user's name.
- Deleting data that cannot be rebuilt.

Use configured APIs as needed for the task. The user sets spending limits
with the providers.

Publishing is not on this list. A checked world, player, website change or
update of the public repository goes live, and the user hears about it
afterwards, with pictures. A world may have known faults if none is serious
and new compared with the live one. The user's worries are crashes and slow
phones, a world that looks bad, and one that changes while they show it to
people: ask if you doubt how it looks, and publish nothing while the user has
asked to hold. See [publishing](docs/PUBLISHING.md).

Everything else: act, land small, and report. A wrong call is reverted.
When work turns out larger than expected, re-prioritise: raise the budget,
get a second opinion from a strong model, or decide it is not worth it.

## What is offered

- `npm run tools` lists every command, with what it does and how to run it.
- Skills load when a task calls for them; `npx skills install` restores the
  third-party ones. Before changing the harness itself, read the
  [harness-improvements skill](.claude/skills/harness-improvements/SKILL.md).
- [docs/PRACTICES.md](docs/PRACTICES.md): setup, running the tests, and
  where things go. [docs/TERMINOLOGY.md](docs/TERMINOLOGY.md): the words.
  [docs/LEARNINGS.md](docs/LEARNINGS.md): technical lessons.
