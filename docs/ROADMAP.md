# Roadmap

The owner's rule: "The roadmap should literally be for tasks that are too
big or too vague to split them into tickets. For example, model the entire
world or model the inside of buildings." So this file holds only such
goals. Every piece of work that fits a ticket, and every fault, is a
task (docs/PRACTICES.md, Where things go; Linear is read-only history), and
a doc that names such work points at its task, never here. A goal leaves this file when it has been
split into tickets or is done. Evidence named below by file name lies in
the lead's data folder, outside the repository.

## Current goal

In order, each reached by making the harness better (AGENTS.md, The goal):

- every downtown building decorated and textured (PHP-318);
- street furniture (PHP-319);
- the Bay Bridge double decks, and the bridge as an art asset (PHP-21,
  PHP-28);
- drivable from downtown to Treasure Island (PHP-320).

## The world

- **Model the entire world**: the whole planet as one world, fully
  explorable (AGENTS.md, The goal). The steps toward it:
  - **The three-tier plan**: a deep core of a few hundred cells, today's
    fidelity around it where cheap, a coarse backdrop for what is visible
    beyond (AGENTS.md, The goal).
  - **Grow the built area** along the waterfront and toward the bridge to
    the island.
  - **Build and update the world a part at a time.** Rebuild only the blocks
    a change reaches and keep the others as they are. Landmark and tree
    models already reach a finished world without a build
    ([update-world.mjs](../pipeline/update-world.mjs)). Still to come:
    buildings with a road through them, street furniture and other
    decorations.
  - **The next full rebuild of San Francisco waits for the cloud**, from
    1 January 2027 (the owner, 2026-12-27, over about 15 hours on one Mac).
    The owner sets its budget first. Until then landmarks and trees go live
    without it. It brings what is on main by then and needs a build:
    fire hydrants, wider streets, roof heights, planted woods, paving over
    covered water and the ground where a building is gone since the survey.
    Garage openings, the narrow stretch of a terrace and landmarks with a
    road through them join it if they are merged in time.
  - **A land cover map for the ground between detailed places.**
    [Bare land](BARE_LAND.md) knows only land, sea and height, so the whole
    Earth looks green: deserts, ice and high mountains too. An open worldwide
    map of forest, desert, ice and farmland would give each its own ground.
    Green and blue is good enough until then (the owner, 2026-12-31).
- **One set of names for the levels of detail.** The
  [grid's levels](TILES3D_FORMAT.md#the-grid) count from 0, the whole Earth,
  to 18, the finest, as Cesium's do. T0 to T4 name levels 18 to 14 a second
  time and the other way round, so the whole Earth would be T18. Replace the
  T names by the level numbers everywhere, in code, tests and docs.
- **Unknown ground where the map has no area**: most of every city block,
  pier decks, about half of one island place (`scale-plan/issues/seen.tsv`).
- **Bridges and interchanges as a player expects them.** The kinds of
  failure the studies found that are not yet tickets of their own
  (`world-test-plan/study-deck-solve/` and `study-deck-solve-2/`; the study
  agents' counts, not independently checked): misreads of branching and
  stacked decks; slabs through each other at forks and merges (7
  downtown); roads tilted across where a deck lands (10); plan, width and
  crossfall faults (16). The owner wants to talk bridges through before
  more bridge work ("We need to talk about this in more detail"), so these
  counts wait here for that talk rather than in tickets.
- **Landmark structures by an artist from dated photos** (a suspension
  bridge and its towers, a viaduct, a transit ramp): an artistic rendition
  on the measured frame (deck top, edges, lidar columns, the inventory's
  spans) (REFINING.md, Sources in priority order; DECKS.md, A landmark).
- **Rule-placed plants and street objects**, from the place's palettes (the
  detailed-content skill, Rule-placed objects).
- **Make typography a first-class capability of the harness.** Match letter
  shapes, spacing and placement to dated references. Keep signs legible
  on foot and while driving as tiles stream and levels of detail change.
  - [Raised lettering](STRUCTURE_MODELS.md#raised-lettering) is available in
    Blender. [Existing signs](KNOWN_LIMITATIONS.md#hand-drawn-letters-on-landmarks)
    still need matching fonts.
  - **Sharp text throughout the world.** [World tiles](TILES3D_FORMAT.md) have no text field. If tiles gain text
    support, render their labels from distance fields (MSDF).
    This should work for any tile, including freestanding street signs
    and transit wayfinding, without requiring a hero model. Changing text
    on digital displays is a longer-term goal.
- **Agents, not the owner, find what looks wrong** (the owner: "whack-a-mole"
  as the working mode is to end): harness improvements driven by agents in
  the loop instead of the owner bringing each fault. The loop, from pieces
  that exist:
  - **Look.** Scout agents walk, drive and fly the built world natively
    and write down what does not look right, each with a picture, a
    position and one sentence, compared with dated reference pictures
    where the place has them. They list; they do not fix. The camera
    positions come from the harness, never from the scout: a seeded random
    walk (the seed recorded, so a finding can be revisited) over a coverage
    floor (every cell from above, every street and shore at eye height,
    every landmark from its usual viewpoints). The scout only judges
    pictures.
  - **Sort.** The findings go into the fault list (`seen.tsv` today, to
    move into the place's records), grouped by kind and counted, so one
    cause seen forty times is one item (the store: PHP-27).
  - **Explain.** For each kind a diagnosis agent finds the cause with
    measurements and tries its explanation on a second, different case.
    It gives two things: the smallest patch, and the missing capability
    behind it (for paths drooping at a pier: clipping paths on steep
    ground, against a ground that can hold a vertical face), with what
    each leaves wrong and how many kinds of fault each removes. Group by
    cause, not by symptom; the owner: "simplest possible solution" is the
    wrong target. A fix that special-cases one tag, one place or one spot
    is refused unless the owner asks for it.
  - **Check.** An independent agent tries to break the diagnosis and the
    proposed rule on other places (LEARNINGS.md, A rule that held on one
    place failed on the next). It only rejects what breaks; the rule on
    special cases above is what pushes toward the deeper fix.
  - **Decide.** The owner gets a ranked digest (kind, count, pictures,
    cause, proposed fixes, their cost) and decides only what is his:
    priorities and rules. Fixes then go through the normal branch, review
    and gate.
  - **Remember.** Verdicts on single spots are kept with the place and
    obeyed by the next build (the loop the vertical-faces work, PHP-24,
    needs for walls inserted by rule).
  - **Measure the scouts.** Run them first on cells where the owner's own
    findings are known (paths drooping at the pier, water too low, bridge
    to ground transitions, cut buildings, the trench at the place's edge)
    and count finds and false alarms; start with one row of cells. Whether
    a cheap model can do the visual flagging is measured there, not
    assumed (the judge's calibration: PHP-26): the same pictures to cheap
    and strong models, finds and false alarms counted; a cheap first pass
    with a strong confirm is the likely shape if its recall is high.
    Earlier evidence from the earlier project: cheap models described
    buildings from photos much worse (42 to 58 % against 88 to 93 %).

## Buildings

- **The fidelity ladder**. Massing gives the building its shape. A
  rule-based dressing can help at a distance. The three approaches for
  detailed buildings are [decorated, family hero and unique hero](BUILDINGS.md#building-fidelity).
  Use the general renderer where it captures the architecture. A repeated
  distinctive design can justify one shared builder even when no individual
  building is a landmark. Judge the result from the street and at a distance
  against dated evidence. Record the uncertainty on unseen sides and keep
  measured heights. [Terminology](TERMINOLOGY.md) relates the names to build
  counts. [Looks](LOOKS.md) covers selection and the catalogue.
- **The shared kit of parts**, its first entries lifted from the first hero
  building (REFINING.md, The plan for buildings).
- **Procedural roofs, doors and windows by building type** (REFINING.md,
  The plan for buildings).
- **Port of the earlier project's ~174 island buildings**, rebuilt as
  building families in the harness, not exported as baked meshes: each
  family a configurable unique hero, held to a unique hero's bar and
  aiming at twice the earlier project's visual fidelity, housing first.
  It no longer waits for the kit: the families drive it, their repeated
  parts its first entries (the owner, 2026-12-17, replacing "Wait for the
  kit" of 2026-11-27). The order and what step 1 built: [FAMILIES.md](FAMILIES.md).
  They were made by a strong model, so the rule that cheap-model assets
  are not reused does not exclude them.
- **Model the inside of buildings** (the owner's example of a goal for
  this file). Nothing is designed yet.

## Platforms

- **Platforms after the desktop**: iPhone and iPad.
  From the first roadmap; whether it is still wanted is not confirmed.
