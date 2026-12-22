---
name: detailed-content
description: "Method for adding detailed content to a world built by this harness: building files keyed by map id, window grids filled by a system, rule-placed objects, textures and materials, from dated evidence; family reuse before any new building, five work stages breadth first, mechanical defect checks and short independent reviews. Use before briefing, building or reviewing any detailed content; not for ground, roads or water, which the build makes by rule."
---

# Detailed content

For signs, inscriptions and building names, see [Fonts in hero models](../fonts-in-hero-models/SKILL.md).

Before authoring any new building, compare it with existing families and reuse a suitable one. The method comes from an earlier project that built about two hundred buildings this way; its evidence is in [docs/LEARNINGS.md](../../../docs/LEARNINGS.md) (Content, review and test method). [AGENTS.md](../../../AGENTS.md) holds the rules this rests on; they are not restated here.

**What exists today.** Tiles carry ground, map-built buildings (each surface a palette swatch, every swatch but glass and frame drawn textured: docs/LOOKS.md, Textures), decks and hand-made pieces (docs/PIECES.md). Everything below marked NOT YET BUILT is decided but missing; a task that needs it stops and reports (Stop conditions).

## Decided by the owner (2026-11-25)

1. **Piers are land.** A pier drawn in the map is land at its deck height, and buildings on it are kept (docs/PLACE.md, Piers).
2. **Instancing.** Tiles gain instancing (a shared object library plus per-tile positions), after the first hero building's building file exists. NOT YET BUILT.
3. **Textures from the start.** Detailed content has textures and materials from its first block. Tiles must gain texture coordinates and materials, and the material library and its budget apply from the first detailed block. Built for building surfaces without texture coordinates: a part in a textured swatch is the tile material `swatch_<id>`, mapped face-aligned by the game (docs/TILES3D_FORMAT.md, Swatch materials; docs/LOOKS.md, Textures). NOT YET BUILT: texture coordinates in tiles, and the material library's budget.
4. **Heroes are building files.** A landmark is made like every other building: from a building file (volumes, storeys, a window grid filled by a system, free parts), never a hand-made mesh placed into the world. (This decision said "form"; the file is called a building file since 2026-11-26, [docs/BUILDINGS.md](../../../docs/BUILDINGS.md).)
5. **Evidence.** Public dated imagery first; the owner's own photos fill the gaps when the result is not good enough.

## One way per kind of content

| Kind | Where it lives | Built by |
|---|---|---|
| Decorated | One `look.json` per building in the place | General-purpose procedural renderer |
| Family hero | One `member.json` per building in the place | A building family in the harness, run by the build ([docs/FAMILIES.md](../../../docs/FAMILIES.md)) |
| Unique hero | One fitted `building.json` in the place | Individually modelled, using shared parts where useful |
| Plants, street furniture, poles, markings, rails | map data plus the place's palettes (which species and item types are evidenced where) | harness rules per block, seeded by map id or world position, placing library objects (NOT YET BUILT) |
| Ground the build cannot make | a piece (docs/PIECES.md) | the harness piece builder |

Nothing else: no mesh other than data in a building file (docs/BUILDINGS.md, Solids: never a third-party model), no per-building code, no absolute coordinates repeating the footprint, no overlay that changes tiles after the build, no hand-edited generated tiles. A building file stores its footprint's edge count, lengths and turns; a map snapshot that changes them makes it stale and the build fails, naming it.

**Fit record.** Each authored item records what it was fitted to, and the build names each one a change underneath no longer fits: [docs/REFINING.md](../../../docs/REFINING.md#the-fit-record), which says what exists (for pieces, in part) and what is NOT YET BUILT.

## Evidence

**Words.** Place data uses only the labels of docs/WORLD.md (Photo evidence): `seen` (an identified, dated image or an authoritative source shows it), with `inferred` for the parts of its shape (sizes, spacing) not measured; `guess` (labelled, listed; plain, except a building side's detail by rule). A building file's marks, and why a modelled building is drawn in normal colours whatever they say, are in [docs/BUILDINGS.md](../../../docs/BUILDINGS.md) (Evidence marks). A building side with no dated photo is not unknown ground: the map gives its massing, and it gets detail by rule from the sides that were seen, everything on it marked `guess`; a wall hard against a neighbouring building stays plain up to the neighbour's height (AGENTS.md, Guardrails). It goes on the owner's shot list.

**Plan view first.** Before anything is built, a to-scale top-down plan from the map data: every map member of the building drawn and labelled separately (outline, parts, any other member, with its tags), the outline the build uses laid over it, and the differences in metres. The owner's look at it with the photos is the first gate, before stage 1 ([Rounds](#rounds)); whoever describes, builds or reviews the building receives it. A member that photos show is not a wall (a canopy, a roof) is not built as one. NOT YET BUILT: the harness has no plan-view tool.

**Every side, no invented detail.** Every exterior side is researched ([research reference](references/research-and-repeat-blueprint.md#evidence-gathering)) and reviewed. Doors, windows, roof forms or other architectural detail are taken from a photo only on a side a dated photo shows; a side none shows gets detail by rule from the seen sides, marked `guess` (Words, above); sizes and spacing on a photographed side may be `inferred`, never called measured. Lack of a found photo is not evidence that a side is blank. When a photo of a side turns up, the side may be reworked to it. A building with no usable photo stays at the first stage.

**Sufficiency.** Before a building is built, whoever hands out the work looks at the actual retained photos as a set and records "sufficient for the assigned stage" or "insufficient", with its limits: filenames, notes and counts cannot establish it. Unsupported structural questions get targeted better views ([research reference](references/research-and-repeat-blueprint.md#targeted-reference-questions)), not more of the same.

**Facts from data, form from photos.** Footprints, heights and edge lengths come from the map and the build (docs/HEIGHTS.md), or from a hand input where the source itself is wrong (AGENTS.md, Guardrails); photos give form, rhythm and colour. Never estimate plan shape or depth from pixels.

**Evidence is source too.** Store permitted copies with source, date and licence under private `WK_REFERENCE_ROOT`. If copying is prohibited retain the permitted reference and capture details. Only approved text and provenance belong in the public world. Keep private images out of repositories and releases. See [world storage](../../../docs/WORLD_STORAGE.md).

**When dated photos contradict a footprint.** The map stays the inventory, the identity and the default footprint. Where dated photos clearly show a different plan, the building's visible geometry and its own collision follow the photos; the departure never moves, rotates, merges, splits or removes a building. A proportion estimated from one oblique view, or a sub-metre difference, keeps the footprint. Each departure is recorded with its reason (what the map draws, what the photos show, its size), the photo and the outline, and shown to the owner beside the result; a building the imagery shows demolished likewise, and is left out. NOT YET BUILT: the place's files have no record for a departure.

**Describe before building.** The description is written first, from the dated photos by side, the plan view and the footprint's and the survey's numbers; then the building file is written from it. A description holds, in this order: how the footprint divides into parts and how they attach; the storeys and overhangs of each part; each part's roof form; each side, named by its footprint edge, with the photos that show it, its bay rhythm and its openings; the key form facts, numbered, one checkable statement each; and each side or part no dated photo shows, stated as "not shown". Each statement is marked `seen` (with its photos) or `inferred`; a conflict between the photos and the footprint is reported with both readings, never resolved by guessing; a recognised building's name or what is remembered of it is never evidence. What makes it read as this building comes first; no measurement tables. What what each is written from, and what review is against, is in [docs/BUILDINGS.md](../../../docs/BUILDINGS.md) (Two artefacts, not copies).

**A description is source code.** The description is the reviewed source written from the evidence: keyed by the map id of what it describes plus the date of the map snapshot, never listing cells (the build derives them from the outline), recording the model that wrote it, the date and the evidence used, and kept with the place (NOT YET BUILT, as above; so is built output kept beside it). The building file the generators read (the table above) is a second artefact, not a copy of it (docs/BUILDINGS.md, Two artefacts, not copies). No built output is edited by hand. A building made by a cheaper model is redone whole from the evidence by a better one later. Why (the owner's): agents generate the geometry from it, models get better, and many buildings will be done cheaply first and redone at higher fidelity.

## Compare and reuse before every new building

Compare silhouette, roof sections, openings and structure in dated photos.
Where a catalogue look captures them, use the general renderer. When a
distinctive structure repeats, share the construction and vary the fit,
dimensions and evidence per site. A unique landmark can stand on its own.
Both kinds of hero use the [same building file and checks](../../../docs/BUILDINGS.md#building-fidelity).
A shared colour or catalogue label alone tells little about structural fit.

## Five stages, breadth first

1. **Shape:** footprint and local ground fit, main volumes, proportions, coarse roof silhouette.
2. **Openings and roofs:** complete reference-supported entrances, doors and window groups (on [the grid](#windows-on-a-grid-filled-by-a-system)) and roof forms, from the photos on every photographed side and by rule from them on the others (Evidence).
3. **Secondary detail:** the smaller geometry and junctions; a first pass of flat colours per part, sampled from the dated photos, may come here (the owner approved it, 2026-11-26).
4. **Materials:** shared materials and textures ([Materials, shaders and textures](#materials-shaders-and-textures)).
5. **Finish:** stencils (decals: wear, dirt, murals, painted signs; [Stencils](#stencils)) and final finishing.

Advance the whole block stage by stage, choosing the lowest unfinished stage; a high-recognition landmark may lead within a stage. Do not polish one building while earlier stages are unfinished elsewhere, and return to an earlier stage when the pixels show a gap there. Minimal provisional materials may be used to see architecture.

## Windows on a grid filled by a system

An agent does not place windows one by one. A grid, measured from rectified dated photos and recorded per face, is filled by the family generator; it is checked by drawing it over the photo. NOT YET BUILT: the grid in the building file, the grid record, the generator and the drawing tool; the earlier project's working design for them is in [docs/WINDOW_GRID.md](../../../docs/WINDOW_GRID.md).

**Assemblies.** Model photographed glazing and spandrel groups, curtain walls and the base as assemblies, not punched holes; build and check one complete ground-to-roof frontage before propagating it.

**Checking.** Draw the grid (columns, sills, heads, groups) over the rectified photo with rulers, beside an orthographic render of the built face at the same stations and scale; check columns, storey lines and stacking there before the matched perspective view.

## Landmarks

A landmark is a building file, worked in steps, in this order: grey form against matched reference views; windows on the measured grid with the base and coarse materials; fit and checks. It is reviewed as any other building is ([Rounds](#rounds)), not once per step. Its free parts (a tower, a canopy, an arcade) are volumes and faces in the file's frame: prisms, stacks and free solids (any closed mesh, as data) exist (docs/BUILDINGS.md); faces, grids and elements are NOT YET BUILT.

## Rule-placed objects

Per block, from the block's own inputs and its window; seeded by map id, distance along a way or a world lattice, never by a zone name or iteration order; conflicts resolved by hashed priority; an object belongs to the cell holding its anchor. A species or item type is placed only where evidence shows it in that area. Density follows the land (slope, edges, roads, noise), with clusters, gaps and lone plants. Building studies are judged with placed objects off.

## Detail levels

The world is drawn in five tile levels (docs/SHAPES.md, The levels): 0 and 1 on quarter cells (1 from about 160 to 450 m), 2 on cells, 3 on 2 × 2 blocks, 4 on 4 × 4 blocks. Every kind of content states what it contributes at each level, and content without a far-level form is refused at build time, naming it, so no detail exists only at level 0 and pops in. A building file: full openings and trim at level 0, the grid as texture or coarse relief further out, plain massing at the far levels. A library object: its stepped versions and the level beyond which it is not drawn. A tree: full, simplified, canopy only, nothing. Budgets (triangles, bytes, draw situations) are per level. Check each hand-over from unforced frames at its switch distance, one each side; a forced level shows neither the real switch nor whether a shadow survives it. NOT YET BUILT: levels 1 to 4 carry only the build's shells, fences and ground ("steps, trees and furniture are near only"), and nothing refuses content without a far-level form.

## Materials, shaders and textures

Materials are designed for the native desktop renderer (docs/ROADMAP.md, Won't do for now: web). Content uses only materials in the library: each entry names its shader, feature set, vertex formats, instanced or not, shadow or not. Detail goes into textures, uniforms and vertex colour under a fixed shader, never new shader code. A program compiles per shader and draw situation (light types reaching the object, probes, instanced or not, pass) on first draw, so the budget counts draw situations. The build writes a census of the situations its tiles use and refuses anything outside the library, naming it; there is no fallback material. The game warms every listed situation at start, and a test walks into an unvisited block and must compile no program after load. Streamed content brings no lights of its own. A new material is its own reviewed branch stating its cost in programs. NOT YET BUILT, all of it.

Texture work follows [research-and-repeat-blueprint.md](references/research-and-repeat-blueprint.md) and [godot-material-contract.md](references/godot-material-contract.md). Usable for `homogeneous_material_tile` textures (the swatch library, docs/LOOKS.md, Textures); `architectural_pattern_tile`, `module_atlas` and `unique_elevation` stay NOT YET USABLE until tiles carry texture coordinates. Classify each texture first: `homogeneous_material_tile`, `architectural_pattern_tile`, `module_atlas` or `unique_elevation`; apply repeat and seam gates only to axes that claim repetition. Story count, silhouette, setbacks, arches, recesses, cornices and collision are geometry, never painted. Sides 4-pixel multiples. Two to four candidates per texture and at most one diagnosed correction round; a tiling texture is checked for tiling. No sunlight or shadow baked into a base colour: for colour matching, check whether the wall is in direct sun in the photo before matching its colour.

**Materials are physically based and few.** A small shared set for the whole world (stones, glass, roof metal, concrete, brick), each made once by a strong model, reviewed and kept in the shared kit ([docs/REFINING.md](../../../docs/REFINING.md), The plan for buildings), with the smallest honest set of maps (often a base colour and one roughness value; a normal map only where relief shows). Unique images only where a hero building needs them (a clock face, lettering). A cheap model picks from the shared set and adds none of its own. NOT YET BUILT: the shared set.

**How a texture is made: one way.** Textures are made with fal PATINA and dialled to their palette swatch by our dial (the owner, 2026-12-08: "All in on fal"), as [docs/LOOKS.md](../../../docs/LOOKS.md), Textures, says: read it there for the library, the dial and the checks. The earlier Codex texture tool is withdrawn. Its receiver and channel rules are in [godot-material-contract.md](references/godot-material-contract.md).

### Stencils

Surface marks that sit on a material (wear, dirt, stains, water streaks, graffiti, murals, painted signs) are separate overlay images placed on a surface (the owner, 2026-11-26: "we should use stencils where appropriate, e.g. wear and dirt, murals"): never baked into the shared tiling materials, never modelled as geometry. A mural or a sign is a unique image from dated evidence of that wall; wear and dirt are a small shared set, placed by rule or by the modeller. This is stage 5. They are the engine's projected decals. NOT YET BUILT.

## Checks: mechanical first

A defect a check can find is found by the check, on every building. Until a check exists (NOT YET BUILT, all of them), the reviewer judges its item by eye and says so. Checks find defects; whether a building is right is judged by eye ([Done](#done)), never by a table of residuals. A new check must fail on the old broken state before it counts.

- **Fit and play:** walls reach the ground; a visible top 1 m or more above the ground has collision within 1 m under it; the player can walk up to each side; each walkable flight is walked up and down across speeds and approach angles, in the whole play-through (AGENTS.md, Done is in the built world; a jetpack or contact alone does not show walkability); walked surfaces stay under about 40 degrees.
- **Defects:** broken or missing surfaces, faces seen from behind, see-through gaps (rays into the shell), sky where the building should hide it, floating parts, clipping parts, coplanar flicker, stray lines under eaves, at roof edges and at joints. A count is a list to look at, not a score. Whatever no check covers, the visual review works through this same list by eye.
- **Completeness (advisory):** no identified entrance; a facade with no openings; a roof outline far from the footprint (allowing for courtyards, overhangs and setbacks); one side detailed beside unfinished visible ones (a side with no photo is expected). A flag triggers a comparison with the dated photos, then a fix or a recorded exception; it is not a rejection. Missing or reversed roof triangles are a blocking defect.
- **Clearance** of placed objects from buildings, doors, steps, roads and water edges.
- **Determinism and locality:** two builds give the same tile hashes; a block's tiles depend only on its inputs.
- **Budgets** per cell and level.

## Rounds

Plan view, describe, build, check. The mechanical checks run on every building. The visual review is one per stage, of the block's finished sheet for that stage, not one per building or per round: it samples, says what it sampled, and sends back only defects a player would meet. Those are fixed, and the second look checks only what was sent back. A building that still fails then is left out and written down as a task (docs/PRACTICES.md, Where things go); the rest of the stage lands, with no question to the owner. Rounds inside a stage run on the checks and do not wait for a review or for the owner. The owner's look is the gate before each stage, for now: the plan view with the photos before stage 1 (Evidence), the renders beside the photos and plan view before the block moves to each later stage (the owner, 2026-11-26: "we should not block a stage on owner review; I'm OK for now if we refuse to move to the next stage until the owner reviews"). Reach the first coherent render early. A correction is for what a player would notice ([Done](#done)), given as a target read against the photo, never "more" or "less"; removing or simplifying is as valid as adding. Once the owner likes a look, freeze it. Run the checks the change can break (AGENTS.md, Done is in the built world); content that adds building files and no harness code needs no full suite. The visual review is done by someone who did not make the work, from the fewest images that settle the verdict (the player's view of what changed beside its photo first): first whether it reads as this building at the declared stage, then the defects a player would meet, then every side in gameplay views. It returns PASS or HOLD for the stage's sheet, naming each building held and each finding with its view and place; it changes no asset and claims no walking or collision from pictures. Its gates and questions are in the [visual review reference](references/semantic-art-review.md); the next piece is chosen by the stage rule in [Five stages, breadth first](#five-stages-breadth-first).

## Done

**A building** reads as this building and looks real from the player's viewpoints, judged by eye against the dated photos. The owner (2026-11-26): "The goal is to model buildings in a realistic, recognizable way. The goal is NOT 100% accurate reproduction. Think modern video game, not architectural study." Measured data wins where it is cheap and direct (the footprint, the survey's heights); anything else seen in the photos may be a reasonable estimate with a short evidence note, so a later model can redo it; no feature the photos do not show. Corrections are for what a player would notice, never for residuals. Fitting a camera to a photo is a tool for when something looks wrong ([docs/LEARNINGS.md](../../../docs/LEARNINGS.md), Fit one camera per photo before trusting an overlay), not a gate. Besides: its fit and defect checks pass for every map id the change builds; matched close-ups from each side, views in context and fixed overviews before and after exist; the stage's visual review (not by the author) passes; its verdict is in the commit message. No acceptance packets or per-building scripts.

**A detailed block:** named with its cells and content kinds; built from the harness and the place's files alone, a rebuild giving the same hashes; checks pass for every building and object; four to six fixed viewpoints with dated photos beside matched renders on one sheet, each recognisable to the owner or with what is not named; budgets hold there in the native desktop build on the machine the brief names (frame time, bytes per cell per level, memory, no program compiled after load) (the web build is postponed: docs/ROADMAP.md, Won't do for now); the record says what agents made and what a person made, with hours and tokens per kind.

## Stop conditions

Stop and return a blocker when the map identity of the building or side is unclear; evidence is short for the declared stage; the work needs a format, material, rule or tool outside the brief or NOT YET BUILT; a claimed periodic texture lacks a defensible repeat cell; safe placement cannot be bounded; proceeding needs an unapproved download, account, service or licence assumption; or the stop point is reached. Unknown surveyed counts or dimensions are not blockers when plausible bounds are recorded as `inferred` and geometry integrity does not depend on them.
