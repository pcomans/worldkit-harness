# Hand-made pieces: how spots are handed to an artist

Problems are allowed; hidden problems are not.

This page is for whoever makes the next piece, agent or person. It says
how the hand-off works, what it cost the first time, what went wrong and
what a piece cannot do yet. It is written from the first piece, a tunnel
mouth at the first test place, not from hope. The rules themselves are in
[PIECES.md](PIECES.md) (what a piece is and what the build checks) and
[WORLD.md](WORLD.md) (where its files live, the evidence labels, the lists).

## The hand-off

- **It is not a phase.** Every build writes a standing list of the spots no
  general rule solves (`todo.json`, and each cell's `open.md` in the world
  tree), by kind: tunnel mouths, bridge ends, retaining walls, roads under
  a structure, ground moved too far, odd water. A spot goes on the list
  only where a general rule was considered and rejected.
- **The artist picks a spot.** The artist is usually an agent.
- **Imagery first.** Before shaping anything, the artist looks at dated
  public imagery of the spot (street-level photos, map photos, a top view)
  and records every source searched in the piece's `evidence.json`, with
  what it showed or why it fell short.
- **Plain declarative shapes.** A piece is a small file of ground patches
  and solids (prisms and faces), usually written by a short script beside
  it. No modelling tool, no meshes.
- **Every part is labelled**: `seen` (a dated photo shows it), `seen` with
  its shape `inferred` (the photo shows it is there, its sizes are not
  measured), or `guess` (no photo shows it). Each inferred shape and each
  guess says what photo would settle it.
- **The artist signs the decision**: a `decision.json` naming the piece and
  its largest move off the survey.
- **The build checks the rest**: that the piece's ground meets the ground
  round it, that it moves the ground no more than it declares, that it
  acknowledges every spot it touches, and that nothing is hidden (no part
  unlabelled, no guess without a search, no hand-edited list).
- **The shot list goes to the owner.** Every guess and every inferred shape
  is listed with where it is and what would settle it: the photos the owner
  can take.
- **Suspects point at what the list does not name.** The build lists only
  what it knows it did not solve. The suspect finder
  ([SUSPECTS.md](SUSPECTS.md)), run after a build, lists the places where a
  measurement says the drawn world may be wrong (ground off the survey,
  map tags drawn as plain ground, roads steeper than they should be,
  buildings off the ground), with what is declared known to be missing set
  apart and what a piece or a decision declares listed as explained, each
  with its numbers. Its top lists are what get comparison pictures first;
  a suspect a photo confirms becomes an artist's spot like any other. A
  tree holding its lists or a `stage.json` is refused by harness versions
  older than the finder: run it on a copy of a shared tree until every
  version building from it has the change.

## What it cost

- The first piece took about 75 minutes of agent time, about 42 of them
  waiting on builds. Most of that was once-only work on the mechanism.
  That is the piece alone.
- The agent's estimate for a second piece is 30 to 45 minutes, plus someone
  looking at imagery. It is untested.
- Afterwards, as a separate, once-only cost, the rules around pieces needed
  four review rounds before an independent reviewer passed them: each fix
  opened a neighbouring gap. One fix ordered by the orchestrator hid a
  problem (it moved a step out to a road's edge, where no check saw it) and
  was reverted.
- That cost is paid once. The next piece starts from rules that hold.

## What went wrong, and the rule that came out of it

- **Shapes guessed from the survey.** The side walls were first read from
  the survey's slopes as a staircase of blocks. The owner rejected them:
  "the tunnel is just concrete". The rule: the survey and the map say where
  a part is and how big; photos say what it is. Guesses are labelled, kept
  plain, and listed.
- **"Seen" with every size guessed.** A part marked `seen`, with all its
  dimensions guessed, stayed off the shot list. The rule: an inferred shape
  is listed too, with what would settle it.
- **A piece swallowed its neighbours.** A footprint silently covered nearby
  spots and decided them. The rule: every spot a footprint touches must be
  acknowledged, and each is shown with its size without the piece and with
  it.

## What a piece cannot do yet, in order of need

1. **Ground over ground**: decks, overpasses, a real tunnel under its hill.
   The ground is one height per point. Of the six spots still failing at
   the first test place, two involve a bridge or a deck (one bridge end, one
   road under a structure) and four are retaining walls.
2. **A material per ground patch**: a piece's floor cannot be road yet.
3. **Solids at the far levels**: levels 3 and 4 draw only a piece's
   ground, not its solids.
4. **A point start for testing a piece**: the car starts per cell, not at a
   piece.
5. **glTF**, only if detailed art ever needs it.

## Working practice

- Iterate on a few grid cells (`--cells=16/<x>/<y>,...`; the build's
  "grid cells" line names a place's) and keep full builds for the end. A
  cut-down build finds and measures every spot as a full one, and its exit
  code covers only the cells it builds (WORLD.md, Cut-down builds).
- Batch several spots so they share full builds.
- Every piece keeps its own drive points (from the road in front of it
  to where a car must stop) in its notes. The piece test does not read
  notes: run it with them, `game/tests/piece_test.gd --drive=<x>,<z>,<x>,<z>`;
  without `--drive=` it drives at each piece by a rule (an upright face of
  the piece, head on and at a slant, never onto a ramp or deck) and says
  so, and it fails at a piece the rule finds no drive for (on a real place
  whose only head-on approach starts on a road deck, for one): give
  `--drive=` there (docs/PIECES.md, Tests, with the proposed `drives` field
  that would carry a piece's own drives in the place's data).
- One build per checkout of the world tree at a time.
- Never hand-merge a generated list: take either side, then run
  `node pipeline/world-lists.mjs <tree>/selections/<id>` (WORLD.md, Working in one tree at
  once).
