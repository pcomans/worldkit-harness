# Known limitations

Limits the harness has today that stand between it and its goals. A design
may not add one or make one here harder to lift (AGENTS.md, Core tenets).
An entry leaves this file when the limit is lifted.

## World size

A world reaches about 84 km each way from its anchor at a 40 km view, and
131.072 km in principle. It is the one known gap to global scale.

Not checked: this entry was moved from AGENTS.md as it stood. The section
it cited (docs/LEARNINGS.md, The grid and the anchor) does not exist, and
the figures have not been measured again. `pipeline/lib/projection.mjs`
relies on the 84 km figure for its error bound.

## Buildings that are nearly round

A building's record finds its first wall by the outline's lengths and turns.
On a nearly round outline of short walls, rounding to the millimetre can move
the corners as much as the shape itself varies. A record made in one place's
frame and read in another's can then find the wrong first wall, or be refused
as stale, though the map has not changed. In a simulation of 10,000 made-up
outlines of this kind, 67 took a wrong first wall. Three other families of
outline, 30,000 in all, had none. See
[the fit check](BUILDINGS.md), `outlineMatches` in
`pipeline/lib/building-file.mjs`.

## Hand-drawn letters on landmarks

Many landmarks have names and signs whose letters are drawn from strokes in
their `model.py`, not set in a font, so they look crude up close. On
2026-12-27 at least 40 of 103 models had such an alphabet of their own, and
25 used a real font. The owner wants this fixed, but not now.

Why it happened: the modelers worked from a brief and a copy of `docs/`,
`pipeline/` and `tools/`. Neither the brief nor those docs asked for a font.
The advice against drawn alphabets had left the
[lettering skill](../.claude/skills/fonts-in-hero-models/SKILL.md) in an
earlier shortening, and since new models are made in Blender the skill names
[hero-lettering.mjs](../pipeline/lib/hero-lettering.mjs) for old signs only,
without saying what to use instead.

What to use: Blender's own text objects, which take a font file and give the
letters depth. Not checked yet: that such text passes the build's checks for
closed solids. To lift this, say so in that skill and under Landmarks in
[STRUCTURE_MODELS.md](STRUCTURE_MODELS.md), then set the signs of the affected
models again in fonts that match their dated photos.
