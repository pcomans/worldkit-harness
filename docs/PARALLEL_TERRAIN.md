# Parallel terrain solving

How several people, or agents, can change the ground of one place at the
same time without losing or disturbing each other's work (issue #97).

## The rule

The graded ground is a function of the inputs near it. The roads are
fitted in sections ([GRADING.md](GRADING.md), Spans and joints); each
section reads its own drawing, the survey under it and the fitted ground
of the roads it gives way to. The field round the roads reads what lies
within a fixed distance (`fieldReach`, ground-field.mjs: twice the brush's
20 m reach, half the widest road and the travel grid window). Nothing reads the rest of the
place. So:

- **An edit stops at a known line.** Outside the cells named before the
  solve, the ground is the same bit for bit.
- **An edit is made in full.** Nothing is held back at a cell's border. A
  change that reaches a crossing moves the crossing, and every section
  that meets it is named.
- **Edits compose by their inputs.** Put both edits in the place's inputs
  and build: the result is the same whichever was made first, wherever
  each was solved. Solved ground is never merged.

## Before a solve

    node pipeline/terrain-scope.mjs <base place.json> <edited place.json> [<another>…]

names, for each edited place, the level-16 cells whose ground can change
and the road sections to be fitted again, and for each two edits the
ones both can change. It reads the inputs and solves nothing, but it
reads whole places: run it under the machine lock, as a build. An edit
of the map, the survey, a building, an inland water, a piece or the
outline is followed, and so is a survey edit at the end of a stretch of
road under a bridge, which moves the whole stretch; an edit of the
place's grading settings or origin is refused, as it changes everything.

Two edits that share no cell can be accepted as they were seen, in either
order. Where they share some, the place with both is a new result there:
look at those cells again before accepting it.

## Solving and reuse

A build keeps every section it fits in the solution store, under a digest
of all that section reads. Builds running at once on one machine share
the store. A build of two edits finds the sections either edit solved and
fits only those both reach. A build that is stopped has lost only the
section it was on. A file is written whole or not at all, and two
different results for one digest stop the build by name (solve-cache.mjs).

A section whose host is fitted again to the same heights near it is not
fitted again: the digest is of the ground read, not of what was edited.

## Measured

On a real downtown and two islands (1,121 ways, 974 sections, December
2026), and on San Francisco's road map:

| | |
|---|---|
| Road heights against the fit in one piece, over 650,000 m² | half unchanged, 99 % within 3.6 mm, 99.9 % within 16 mm, at most 96 mm |
| Road left unbuilt | 591 m, against 641 m |
| Two edits of 0.3 m, solved at once, then built together | nothing left to solve; the same bits as a solve from nothing |
| Sections fitted again for one such edit | 3 and 4 of 974 |
| Cells whose road ground an edit can reach, over a whole city | half the sections 2, one in a hundred over 11, at most 21 |
| Road fit from nothing, and with everything reused | 123 s, and 32 s |
| A made-up network with hundreds of conflicts (2,264 ways) | 888 s, against 6,263 s in one piece; 277 conflicts, against 292 |

The largest differences lie where two roads overlap and now give way to
each other elsewhere. The fit in one piece is not the truth either: over
the first area measured, both lie 37 mm (root mean square) off the survey.

## What it does not do

- **Mapped walls** are fitted for the whole place, from the place's whole
  survey (steps/fit-mapped-walls.mjs). Any edit of the map or the survey
  fits them all again.
- **The field** is computed for the whole place in each build. Its result
  is local; its cost is not.
- **A place's origin** fixes the grid roads are cut on. Two places with
  different origins or ids do not share sections, and a road crossing from one to
  the other is fitted in each.
- The scope is of the ground. What stands on it (decks, buildings, walls)
  follows the ground under it, and a far tile holds the ground of many
  cells.
