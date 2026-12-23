# Place template: revised plan (v2)

Status: draft v2, 2026-11-07, revised after a staff-engineer review. Nothing has been built yet.

Kept as a record of how WorldKit began. The player is now made with
[Bevy](../player/README.md).

## Goal

A private repo that lets someone (and their agents) turn open map data, public
terrain data and publicly available photographic reference into a playable 3D
place, on a Mac, under a review harness. It ships with **no content from the source
project** and no real place's data. The first real use is a city park (its
data kept outside the repository); what we learn there goes back into the
template.

## Core idea

The template is one contract: **pipeline → versioned chunk records → Godot.**
The Node pipeline does all geometry and ground work and writes chunk records
in a documented, versioned JSON format. The Godot side is a thin consumer
written against that format. Anything that can't be expressed through the
format doesn't belong in the template yet.

## Decisions

| Topic | Decision |
|---|---|
| Home | New private GitHub repo; name confirmed with the owner when we create it. |
| The source project's repo | Unchanged. |
| Example place | Empty `place.json` skeleton plus a "getting started from zero" guide for the agent. |
| Proof | The first real place (a city park), end to end, then lessons fed back. |
| Platform | Native Mac first. Web work is postponed: the browser build and its site tools were removed (the owner, 2026-12-12; game/README.md, Tests, Web is postponed; first public deploy 2026-11-17). |
| Engine slots | Three, using lock directories (macOS has no `flock`). |
| Models | Setup guide tells the agent to ask the human which model(s) to use. Nothing pinned. The template needs two: an agent model, and a model with image generation for textures. |
| Surface methods | In the template from the start: texture generation, procedural plants and street detail, materials and decals. Built in phase 3b, before any real place. Geometry first still governs the order in which a *place* is authored, not what the template contains. |
| Versions | Godot and every library checked for the latest release at creation (Godot 4.7.2 is latest stable on 2026-11-07). |
| Harness | All chosen pieces, but written *after* the first real place's Level 1, from what actually happened. No retro log: agents add a lesson to LEARNINGS when a mistake is repeatable, and round notes go in commit messages. |
| Catalog | Per building: unit ID, anchor OSM key, name/address, references per side, zoom level (1–5), acceptance records. Nothing else. |

## Copy, rewrite, leave

**Copy and strip:**
- Pipeline core: `osm-geometry.mjs`, `terrain-raster.mjs`, `coordinates.mjs`, `mesh-output.mjs`, and the generic part of `build_godot_world.mjs` (roughly a third of it).
- Player controller, camera, recovery.
- `facade_grid.gd` and `facade_assembly.gd` (pure, small, clean).
- Baked-world export: `prebuilt_world.gd` and the export plugin.
- `building_fit` and `building_shots` test drivers, minus the source project's arguments.

**Rewrite against the chunk format:**
- Chunk builder: record → mesh + material + collision + parent (~300 lines).
- Loader: one list of builders and one staged array, attached atomically. No hand-written cleanup ladders.
- One family interface, `build(record, config, ground) -> Node3D`, called by the builder as the primary producer. No overlay installers, nothing built and then hidden.
- A first row-house family written to that interface, using `facade_grid`, with **mesh merging per family from day one**.
- Shape validation of chunk records (no runtime file hashing; determinism is checked by the pipeline's own test).

**Leave behind:**
- All per-building scripts, `*_live_replacement` / `*_live_factory` adapters, live attachments, prototypes and dead studies.
- `world_chunk_builder.gd` and `world_loader.gd` as written.
- `midrise_family.gd`, `pier_canopy_family.gd`, `housing_site_family.gd` (it imports a bespoke landmark). Mine them for ideas when writing the new family.
- `generated_world_contract.gd` and the bookkeeping "contract" tests.
- The source project's own pipeline modules: shoreline, terrain overrides, the bridge. (Street detail's generators come back in phase 3b, without the source project's data.)

## Phases

Named subagents do the work; the orchestrator reviews. **STOP** marks a check-in with the owner.

1. **Pipeline core on the Mac and the chunk format.**
   - Create the repo (owner names it), check latest versions.
   - Copy and strip the pipeline core; write `CHUNK_FORMAT.md` with a version number.
   - **Ground profiles in the pipeline:** each building record carries its ground elevation at footprint vertices and along each edge. This is the slope design; families never sample terrain themselves.
   - Pipeline tests: determinism, record shape.
2. **Minimal `place.json` and fetch dry run.**
   - Fields: id, display name, origin, clip polygon, OSM and terrain paths, spawn. Add fields only when a place needs them.
   - `tools/fetch_place`: osmium extract, 3DEP crop, skeleton catalog, attribution file. Dry run only.
3. **Godot rewrite, rendering on the Mac.**
   - Chunk builder, loader, family interface, row-house family, baked export, player.
   - `building_fit` and `building_shots` running on the Mac GPU (Metal), plus three lock-directory engine slots and `tools/test.sh`.
   - Tested on a tiny synthetic place built by hand from the chunk format.
   - **STOP** to show it running.
3b. **Surface methods in the template.** Tested on the synthetic place; no real place yet.
   - **Textures:** a `tools/generate-texture "<description>" <out.png>` script with one swappable backend. Setup asks the human which image-generation model or service to use (the source project uses Codex image generation). Generated textures are original, never copies of reference photos. The `building-texture` skill's generic method comes with it.
   - **Plants and street detail:** the procedural generators from the source project's vegetation, furniture, fence and clutter kits, minus its species and zone data. Each place declares its observed species and zones; placement stays rule-based (OSM items, zone scatter, a short set-piece list). The pipeline emits what they need through the chunk format.
   - **Materials and decals:** shared PBR materials and the decal approach (zoom levels 4 and 5).
   - Street-detail layers switch off for building work, as in the source project.
4. **The first real place (a city park), Level 1.**
   - **STOP** before downloading any data: the owner approves the area and the fetch.
     (Superseded by docs/FETCH.md.)
   - Massing across the park and the blocks facing it, on the real slopes.
   - Mainland edge treatment: clip boundary, surrounding blocks as plain massing, roads that run past the edge.
5. **Harness, written from experience.**
   - `METHOD.md`: zoom-in levels, orchestrator-only root, independent code/visual reviewers, progress review, photo-evidence rule, fit and screenshot tests, engine slots.
   - Role files, setup step that asks for models, empty `DECISIONS.md`, `LEARNINGS.md` seeded with what the first real place taught us.
6. **README and credits.** "Model your own place in N steps", the getting-started guide, an in-game credits screen and the attribution file (OSM ODbL share-alike, USGS public domain, CC BY assets).
7. **Feed back.** Template fixes from the first real place; add `place.json` fields (backdrop, building height/levels) only where a place needed them.

## How we know it works

- The pipeline's determinism and shape tests pass.
- The synthetic place loads, fits and renders on the Mac.
- The first real place's Level 1 passes `building_fit` and independent visual review.
- An independent code review passes each phase.

## Deferred until measured

- Threaded chunk building (exports load a baked world; only the dev path would gain).
- World streaming: no longer deferred. Its design, with the chunk format
  this branch writes, is `docs/TERRAIN_AND_STREAMING.md` on the
  `design/terrain-streaming` branch.
- A test framework (GUT, gdUnit4): the issue was what got tested, not the runner.

## Risks

- **Slopes:** stepped foundations and walkable stairs on steep ground. Ground profiles address the data side; fit tests prove it.
- **Density:** hundreds of row houses. Mesh merging per family is required, not optional.
- **Mac rendering for screenshots:** first proven in phase 3.
- **Export inclusion:** families loaded through a registry with `load()` are invisible to Godot's dependency scan; check the exported build.
- **Licence:** derived OSM data is share-alike (ODbL). Fine privately; anyone sharing a place pack must know.

## Still open

- Repo name.
- Licence for the template's own code (only if it's ever shared).
