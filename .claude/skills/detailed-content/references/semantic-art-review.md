# Absolute semantic and art review

The texture gates here are NOT YET USABLE until tiles carry texture coordinates. What a visual review covers, and when, is in the skill ([Rounds](../SKILL.md#rounds)); this reference adds only the gates and questions below.

Read this reference for independent visual review; texture repeat proofs apply only when the asset claims repetition. Review coherent source renders before export. The reviewer did not make the candidate.

## Asset-kind applicability

- `homogeneous_material_tile`: review field continuity, material identity, physical scale, and macro repetition. No facade-scale motif is allowed.
- `architectural_pattern_tile`: apply every semantic-repeat and edge-composition gate on each claimed tileable axis.
- `module_atlas`: review each complete motif for completeness, proportion, material response, placement plausibility, and contact. A complete module does not need to be seamless or repeat as a whole-wall tile.
- `unique_elevation`: review the finite composition, region ownership, edges, and recognizability. Require periodic proof only for an internal region that actually claims repetition.

## Verdict separation

Report each gate as `pass`, `fail`, or `unreviewed`:

- numeric opposite-edge screen;
- semantic repeat;
- material identity and neutral-light behavior;
- physical scale and map/channel coherence;
- exact game surface at close and ordinary gameplay views;
- whole-object resemblance when the request names a building;
- overall acceptance.

A numeric repeat proof (the earlier project's helper is not yet ported) reports semantic, art, surface and overall verdicts as unreviewed/not accepted. Numeric passage can only keep a candidate in review. It cannot set any other verdict to pass.

Record evidence with the skill's labels (`seen`, `inferred`). A reversible `inferred` value may pass game-art acceptance without becoming a measured or as-built claim.

## Semantic repeat hard gate

Use this hard gate only for assets or axes that claim repetition. Use the predeclared motif inventory and legal seams, not labels invented after seeing the candidate.

1. Inspect the borderless native-scale 3×3 and the boundary-overlay 3×3.
2. Inspect half-X, half-Y, and half-XY circular rolls so each original outer join appears centrally.
3. Tokenize every complete motif in the center tile, across both axis seams, and across the four-corner composition.
4. Compare token kind, width, height, aspect ratio, frame/joint/trim thickness, pitch, alignment, order, and cadence with the blueprint.
5. Hard-fail if any boundary creates, resizes, duplicates, or deletes any motif. Smooth pixels do not mitigate this failure.
6. Inspect the macro proof for visible grids, synchronized stains, clone echoes, exposure bands, four-way crosses, or a larger accidental motif.

This rule is not window-specific. It applies equally to masonry courses, panels, ribs, vents, louvers, doors, balconies, trim, joints, and stains. A legal cross-edge motif must reconstruct the same declared canonical motif; otherwise place complete motifs inside the cell or use a module atlas/unique elevation.

### Worked failure, not a universal template

In a rejected experiment of an earlier project, two partial edge fragments joined into a narrow slit window absent from the selected facade region, creating a false narrow/wide cadence. The general lesson is that a low-error seam can invent architecture. It does **not** mean building textures cannot contain windows or that every building requires that building's grammar.

## Absolute art gate

Compare actual dated exterior-reference pixels with native gameplay captures; notes alone cannot pass a recognition claim, and if the reference pixels cannot be inspected the claim stays unresolved.

Judge against the researched target and the intended gameplay view:

- Does the candidate read as the declared material, coating, finish, relief scale, and weathering state?
- Is albedo neutral, without fixed scene lighting, reflection, or facade-depth shadows?
- Are normal and roughness effects plausible under changed lighting and aligned at one physical scale?
- Does the exact game surface preserve UV phase, placement, and plausible size at close and ordinary third-person distances?
- Is macro repetition subordinate rather than a visible grid or focal pattern?
- For an architectural pattern, atlas, or unique elevation, does the selected region preserve the observed motif families and any cadence actually established by the references?
- Does the window grid's alignment, counts and rhythm (column lines, sills, heads, stacking) match the rectified photo, with photographed irregularities made by blank cells, groups and features, and are photographed glazing/spandrel groups, curtain walls and base modelled as the right assemblies? See the skill's [window grid](specialties.md#windows-on-a-grid-filled-by-a-system).
- If count, cadence, dimensions, or anchors are `inferred`, are they plausible, reversible, clearly labelled, within the identified region, and not contradicted by the photos? Missing survey data alone is not an art failure.
- For a named building, does the combined view read recognizably and remain honest about its evidence status? Report geometry/massing mismatches to the whole-building art owner for correction within the approved scope; for texture-only work, identify the geometry limitation instead of painting around it.

A gray placeholder may be shown at the same pose as a diagnostic baseline, but “better than gray,” “more detailed,” a green automated test, or a single attractive isolated tile is never acceptance evidence. Report visible reference matches and substantive gaps separately from finish and mechanical results. Unresolved substantive fidelity gaps keep whole-unit acceptance open; a scoped finish PASS does not clear them. Game-art acceptance need not claim survey-level as-built precision, but an `inferred` value cannot excuse a visible contradiction of the reference.

Review the first coherent native result early. Earlier accepted assets are a floor, so require substantive target recognition, coherent composition and believable geometry at ordinary play distance. Inspect actual originals, not only manifests. Describe sampled motion as sampled. Keep each target's verdict separate.

Lead with the verdict, grounded in the pixels. Name a next change only if a player would notice it; otherwise say "nothing a player would notice". If the compared images are nearly indistinguishable, say so plainly; do not substitute a feature list or let caveats dominate the verdict. Keep uncertainty honest and proportionate to the evidence.

## Evidence record

For each candidate, record source/prompt, tool mode, dimensions, physical-span status, placement basis/confidence, correction count, applicable proof paths, numeric values, annotated semantic findings, exact-surface captures, game-art and as-built verdicts, and rejection reasons, in the brief's notes (not a new report). For generated raster candidates, use one small initial batch and at most one diagnosed correction round. Whole-building procedural iteration instead follows the brief's budget and stop point. Neither permits indefinite generation.
