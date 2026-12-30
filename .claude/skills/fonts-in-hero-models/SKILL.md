---
name: fonts-in-hero-models
description: Use when matching, building or reviewing lettering on Worldkit hero models.
---

# Fonts in hero models

Find a font that matches the sign in dated photographs. Judge the actual
wording in game at its intended viewing distance. Identify any approximation.

Author new lettering with the [Blender model](../../../AGENTS.md#model-in-blender).
Keep the font source, version and file hash with the design.

Use [Blender lettering](../../../docs/STRUCTURE_MODELS.md#raised-lettering)
for raised signs. Avoid building an alphabet from strokes. Check the lettering
as a closed solid and inspect the spaces inside letters at each visible level.

## Maintaining existing Worldkit signs

[Worldkit’s lettering functions](../../../pipeline/lib/hero-lettering.mjs)
baked signs into ordinary solids. The [raised letter and printed sign examples](../../../docs/BUILDINGS.md#raised-letters-and-printed-signs)
explain placement, materials and tile rounding for those models.

`fontOutlines` accepts a local font path. Cache licensed downloads in
`~/.worldkit-cache/fonts` and record the source, version and file
hash so the generator can reproduce the sign. Only the generator needs the font.
