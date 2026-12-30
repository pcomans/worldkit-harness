---
name: detailed-content
description: Author or review detailed Worldkit content from dated evidence, including Blender models, family members, individual heroes, window grids, rule-placed objects, textures and materials.
---

# Detailed content

Would someone who knows the street recognize the place from the player's
view? Judge the whole elevation against dated evidence. A cheap preview
in context can expose a missing feature before a shared design spreads.
Preserve placement limits and identify partial results.

For surveys and grouping see [family discovery](../family-discovery/SKILL.md).
Reuse compatible terrain from main. Resolve any unexpected solve of
unchanged ground before rebuilding.

## From Blender to the world

[Model in Blender](../../../AGENTS.md#model-in-blender). Keep one editable
source for the family and its distance models. For scripted models,
[`WK_PYTHON`](../../../paths.example.sh) runs Blender’s `bpy` in a separate
process. For a fuel canopy or transit shelter, [configure the family and
place the exported asset](../../../docs/STRUCTURE_MODELS.md). The [street tree study](../../../studies/street-trees) shows
how one source produces variants for a [tree-specific export](../../../docs/TREE_MODELS.md).

For roof gardens, patios and forecourts, use [landscape surfaces and
asset references](../../../docs/STRUCTURE_MODELS.md#terraces-and-roof-gardens)
for planting and movable furniture. Keep structural planters, parapets and
integrated seats in Blender. Check the walk and the street underneath in play.

**Hand-authored Worldkit geometry is deprecated. Do not use it for new
content.** The existing [building files](../../../docs/BUILDINGS.md) and
[JavaScript generators](../../../docs/FAMILIES.md) document how to maintain
and rebuild existing models. If the target cannot carry a Blender asset,
report the missing capability. Keep the Blender source.

The build still reads `look.json` for decoration, `member.json` for family
membership and fitted `building.json` files for existing individual heroes.
[Street object rules](../../../docs/CHUNK_FORMAT.md#street-objects) place
supported [kinds and variants](../../../pipeline/lib/object-kinds.mjs).
[Pieces](../../../docs/PIECES.md) supply ground the build cannot make.

Choose by structure in dated photos. Use the general renderer where it
captures the building. Share repeated construction through a family with
site-specific fits. See [building families](../../../docs/FAMILIES.md).
Keep per-building code, third-party meshes, duplicated absolute
footprints and edits to built output out of the world. Record the
[fit](../../../docs/REFINING.md#the-fit-record) so stale inputs are visible.
Mapped piers count as land at deck height.

## Evidence

Use dated public imagery first, with owner photos to fill gaps. Keep
permitted copies, dates, sources and licences private in `WK_REFERENCE_ROOT`.
Retain permitted reference details where copying is prohibited. Only
approved text and provenance go into the public world.

Research every side. Judge the retained images together and record their
sufficiency and limits for the stage before handing off work. See
[research and targeted questions](references/research-and-repeat-blueprint.md).
Leave uncertain identities grey. Without usable photos, stop at massing.

Use [place evidence labels](../../../docs/WORLD.md). Mark directly supported
features `seen`, estimated dimensions or spacing `inferred` and rule-based
detail on unseen sides `guess`. List guesses and missing views for follow-up.
An unseen wall need not be blank. Keep shared walls plain up to the
neighbor's height.

Take dimensions from the map and survey. Never derive plan depth from
pixels. For [footprint conflicts and plan review](references/footprints.md),
preserve map identity and record both readings. A mapped roof need not be a wall.

Write the [description](../../../docs/BUILDINGS.md) from the evidence
before modeling. Keep it with the place by map ID and snapshot date,
with author model, date and sources. Describe the defining form, parts,
connections, storeys, overhangs, roofs and opening rhythms by edge.
Identify what each photo supports, uncertainties and unseen sides.
Keep this source independent of the generated geometry.

## Five stages, breadth first

Advance the block together from shape and ground fit through openings
and roofs, secondary detail, materials and finish. Prioritize recognizable
landmarks within the earliest unfinished stage. Return to earlier work
where the result reveals a gap. Provisional colours can clarify form.

## Rounds

The owner reviews the labeled plan with photos before stage one and
matched renders, photos and plan before each later stage. Within a stage,
iterate without waiting for owner approval. Preserve approved looks.

Run applicable [checks](references/checks.md) on every building. An
independent reviewer judges the finished stage sheet once per block
using [matched views](../human-visual-review/SKILL.md) and the
[visual criteria](references/semantic-art-review.md). Identify the sample,
judge recognition and player-visible defects across sides, and return
PASS or HOLD with affected buildings, locations and views. Reviewers
leave assets untouched. Pictures cannot establish collision or walkability.

Recheck only reported defects after corrections. Leave remaining failures
out, record them as tasks and land the passing work with the verdict in
the commit message.

## Done

Verify in the built game against dated photos, with matched close-ups
from each side, context and fixed before/after overviews. Fit and defect
checks must pass for every changed building, alongside independent review.
No acceptance packets or per-building scripts.

Put every finished model in the asset store (`worldkit-assets`), including
the Blender source and the exported game files. Pin the verified revision
in the world. Add the model to the [asset gallery](https://worldkit.build/assets/)
and refresh its preview and links when it changes. Check that the public
Blender and GLB downloads match the verified files. Pack textures and
include the license in the Blender file. Check for local paths before
sharing it.

For a detailed block, name cells and content kinds. Reproduce tile hashes
from harness and place inputs. Check every building and object and verify
native desktop budgets on the specified machine, including frame time,
bytes per cell and level, memory and shader compilation after load.
Show four to six fixed matched viewpoints on one sheet and identify
anything unrecognizable. Record human and agent contributions, hours
and tokens by kind.

## Scope and references

Stop affected work on unclear identity, insufficient evidence, unsafe
placement, unsupported or out-of-scope capabilities, missing permissions
or the agreed stopping point. Report the blocker. Bounded estimates are
acceptable where integrity does not depend on precise measurements.

- [Windows, objects, detail levels, materials and stencils](references/specialties.md)
- [Signs, inscriptions and building names](../fonts-in-hero-models/SKILL.md)
- [Storage and provenance](../../../docs/WORLD_STORAGE.md)
