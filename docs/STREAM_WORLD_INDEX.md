# Stream the world index in the earlier player

A record of work on the player in `game/`, which the
[Bevy player](../player/README.md) replaces.

Implemented against `c23977b8`. The baseline observations and line references below describe the original loader. See [the loader documentation](TILES3D_LOADER.md) for current behaviour.

## Outcome

A player starting in one place should pay for its nearby index and geometry. Adding a distant city with the same start list should add **zero subtree reads** to that start. Once travelling, retained index memory should depend on current demand plus a measured cache allowance. The manifest still contains all starts, so report its bytes, parsing and start lookup separately.

The baseline keeps the v5 writer, grid, GLBs, subtree files, start selection, terrain semantics, collision rules, level selection and disk/HTTP backends. Use one runtime and one validator. Build memory and alternative engines are separate work.

## Evidence and constraints

- `game/scripts/tiles3d/earth_loader.gd:135–166` serially awaits the entire index. `tree_source.gd:151–215` expands all tiles and cells before checking completeness. `select_near:317–347` scans every cell for every connected cell reached.
- A previous headless 60 FPS disk probe timed just source opening. Sixteen synthetic cells in one T4 block took 161 ms across five files. Sixteen spread over sixteen blocks took 662 ms across twenty files. This isolates file sequencing, not gameplay. The temporary project reported a texture import error. Repeat with a clean import before setting timing targets.
- `EarthLoader._coverage_in` currently checks only for a frame and source. `WorldLoader.ring_ready` and `level1_ready` iterate known full cells. With a partial index, an empty list could pass both checks. `_add_edges` treats anything except full as an outer edge. Changing only the read loop would be unsafe.
- A T4 block is one level-14 subtree covering grid levels 14–18. Its parent relationships down to T0 and completeness of each T2 cell are locally checkable. The two level-0 roots and level-7 pages provide child availability. A missing promised file is an error.

## Agreed scope

Remove the connected-place rectangle from both player resets and overhead camera movement during the index fix. A player who flies past the former five-kilometre margin can keep flying, and the camera can follow or pan farther. Preserve the supported latitude band, longitude wrap, fall recovery and manual restart. Keep current vehicle edge handling until the terrain follow-up. No global component search or new bounds metadata is needed.

**Separate terrain follow-up.** Add flat land with a simple ground texture and collision that cars can drive on, plus basic ocean. Do not require real elevation, seamless transitions or special recovery at rough joins. The index work can ship first. A pending or failed read still cannot establish that detailed coverage is absent.

**Index validation.** Check every advertised page and the global nonempty-world rule during the build. Fail the build on invalid output. At runtime validate pages on demand with the same rules. If a distant page becomes corrupt after the build, report its path when needed. It should not prevent an unrelated start.

## Agreed behaviour for coordinate go_to

Use the existing coordinate conversion. The host currently rejects a missing cell before restart. Simply deleting the check would stop the current loader and then wait for ground on a visual-only plane. The exact-start fallback in `main.gd:531` requires a full cell.

Use the shared page query before restart. A cached result answers immediately. Otherwise keep the command pending until the page resolves or times out. On absence or read failure preserve the session and report the reason. Keep named starts unchanged. Avoid a second loader, a new spawn mode or a temporary floor. Revisit unrestricted coordinate starts when basic terrain supports ordinary spawning.

## Implementation sequence

### 1. Show the current scaling problem

Use the existing harness to compare two worlds with identical starts and nearby cells. Add a distant city to one. Trace subtree paths, time to first safe ground and resident page count. Show the extra reads on main before changing the loader.

### 2. Separate page validation from traversal

In `tiles3d_subtree.gd` and `tree_source.gd`, reuse the existing parser and Morton queries. Key pages by world instance, hemisphere, grid level and implicit x/y. Convert global columns once, wrap at 180°, clamp rows and retain the existing built-band checks. Read the manifest and validate both root descriptors. Follow the child bits along each requested address only. Never enqueue all advertised descendants.

Decode into temporary page-local state. Check sizes, availability and content consistency, level limits, parent links, supported forms and complete cells before publishing anything. Keep the root and level-7 checks appropriate to non-content levels. A sparse level-14 page need not contain a cell by itself. Run global checks in a complete traversal using the same page validator, including malformed and empty-world fixtures. Keep full-audit tests distinct from demand-loading tests. No alternate playable reader.

| Query result | Required handling |
|---|---|
| Unresolved, queued or reading | Request once, register interest and wait. No coverage conclusion. |
| Absent by validated ancestor or local bits | Use existing unbuilt-ground and boundary rules. |
| Present | Answer tile, child and cell queries from the validated page. Collision still requires actual built shapes. |
| Failed | Retain path and reason for active consumers. Report through the agreed failure path. Never return an empty tile or silently retry forever. |

### 3. Reuse the existing file queue

Request each needed page once through `Tiles3DFiles.queue`. Keep the existing concurrency, timeout and failure handling. On completion, refresh selection even if stationary. Ignore results for a discarded loader. Prioritize required ground and the latest camera view over obsolete pan requests. Keep shared requests while another consumer still needs them.

Keep pages needed by active tiles, their ancestors, boundary neighbours and pending moves. Limit the idle cache by page count and drop derived entries with their page. Check that retained pages level off during travel. Add finer memory accounting or separate queue limits only if measurements show a problem.

### 4. Connect the existing callers

- In `EarthLoader._want_areas`, request the T4 path before creating a tile. Only confirmed absence may populate unknown-ground quads or `_missing_cells`.
- Check coverage for the whole physics ring before filtering to full cells. Resolve adjacent cells before building edge walls. A pending page cannot make the ring ready or the loader settled. On a required read failure, report the file and finish the wait through existing failure handling.
- Remove the startup call to `TreeSource.select_near`, the travel-box reset in `main.gd:_guard_player` and the camera’s place clamp. Separate pan limits from zoom. `above_camera.gd` currently uses the same rectangle for both, including after a resize or rebase. Use local framing for zoom. Keep the existing built-ground requirement for placing a pin.
- Query the destination cell before `earth_restart`. A positive result permits the normal restart. Collision and water checks remain in the existing spawn path. Keep independent in-game moves intact.

### 5. Acceptance checks

| Scenario | Pass condition |
|---|---|
| Add a distant city | No extra startup subtree reads. |
| Drive across a page boundary, delay a neighbour, then revisit | No premature readiness or false wall. Resident page count levels off over continued travel. |
| Fly and pan beyond the former margin, zoom, rebase and return | No place clamp or reset. Returning to the player still works. Keep band limits, fall recovery and restart. |
| Request an uncached coordinate | A present cell restarts once. Confirmed absence, timeout or index error leaves the session intact and reports why. |
| Break a distant page in a fixture | Full build validation catches it. Damage introduced after the build leaves an unrelated start usable and is reported when requested. |

Extend the existing tree, drive, above-camera and host tests. Run a real drive and camera session, record any injected failures separately, and update `docs/TILES3D_LOADER.md`.

## Review status

Fable 5.2 reviewed the revised design summary interactively, without repository access. Local source checks confirmed that camera movement changes streaming focus and that multiple pending moves serve different callers. The plan keeps the current file queue, movement and restart semantics. Separate camera quotas, a second collision check before restart and a new timeout policy are outside this change.
