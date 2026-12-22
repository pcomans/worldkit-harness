---
name: browserbase
description: Field notes for using Browserbase to collect and inspect Street View and aerial building references, diagnose unexpected captures, or check which photos reached a vision model in world-harness.
---

# Browserbase field notes

A building can have a perfectly good photograph, a valid map ID and a plausible description of its neighbour. The useful question is where the connection between them got lost.

## Where things live

The upstream skill is called `browser`, pinned in `skills-lock.json`. Its CLI examples live in `.agents/skills/browser/SKILL.md` after installation. A worktree can have the lockfile without the installed skill. [Setup](../../../docs/PRACTICES.md#setup) covers the optional worktree hook.

`WK_BB` points to the wrapper for remote `browse` sessions. The capture functions in `tools/lib/looks-capture.mjs` and `tools/lib/looks-aerial.mjs` work independently. The full `tools/looks-batch.mjs` also runs a writer.

A batch's `captures/<id>/` holds images with their sidecars. The writer's inputs are in `bundles/<id>/`. Folder names and duplicate snapshots say little about which views a writer saw. The stable join is the map key, then the run record, manifest and image hashes. Short building IDs are local to a batch.

Publicly viewable imagery is useful for private visual study even where open data is sparse. The project keeps the images out of assets, textures, repositories and deployments. Access to a reference and permission to send it to another service are separate questions.

## Where a capture can go wrong

**Two sessions can be one browser.** Two overlapping batches once reused the same tag and worker numbers. Their reports shared two Browserbase session IDs. Three dated, official panoramas landed over four kilometres away, one at the other batch’s location. The wrapper addresses a session by name across processes. `workerSession` in `tools/lib/looks-bb.mjs` now gives workers unique names. For older runs the session IDs, timestamps, panorama IDs and final poses are better evidence than a successful exit.

**The request and the photograph describe different cameras.** Maps can move to a nearby panorama. A second load can change it again. The sidecar’s final `pano`, capture date, `pano_from_planned_m` and `heading_error_deg` help reconstruct what was on screen. Several good views came from a modest sideways shift. A dated view down an alley or parking aisle sometimes showed a wall invisible from the main road. Older imagery can show a building where a newer view shows fencing or an empty pad.

**A yellow band is a projection.** `tools/lib/looks-mark.mjs` projects the aimed wall edges. It knows nothing about trees, vans or a closer neighbour. In this harness the 1200 × 860 crop comes from a 1600 × 1000 viewport. Its optical centre is (470, 430), the URL field of view is vertical, and a tilt of 90° is level. Those numbers belong to that crop. A different crop or an old screenshot can make a convincing marker wrong. The unmarked frame, plan and overhead outline often settle a doubtful corner. In a small matched trial, highlighting alone yielded 154 versus 157 catalogue matches across 273 façade choices.

**A stop has a cause.** Four failed loads on one service road once meant there was no panorama there. We kept the original report, reused the valid image and sidecar pairs and continued on the other streets. A persistent challenge, consent wall or access block is a different stopping condition. The harness stops there. `progress.log`, `STOP`, `sessions-*.json` and `captures/captures.jsonl` distinguish those cases from a missing date, failed screenshot or incomplete write.

**A bundle is different from a request.** An early roof trial had street photos on disk but sent only the overhead image. Hashing the image bytes in the serialized request and comparing them in order with the intended inputs exposed the omission. Marked JPEGs have their own hashes. This establishes what was sent, not which pixels influenced an answer.
