---
name: human-visual-review
description: Prepare and evaluate built-world screenshots for human, AI or mixed review, including defect triage, blind comparisons and artist dossiers.
---

# Human visual review

For each real location, capture the public reference images before review.
Show those same images beside the in-game screenshots, with the imagery
date and attribution visible. The comparison must still work if the
provider goes offline. If a view is missing, say which one and leave that
comparison open. Keep captures private and outside the repository, game
and deployments.

Always include separate **Google Street View** and **Google Earth** links
at each real location for people who want to explore further. Open them
in a new tab so the review stays in place. Aim at the subject and include
viewpoint coordinates even with a panorama ID. Label nearby views and
coverage gaps. Keep a map pin for orientation and link the mapped feature
when its identity matters.

Show what the reviewer needs to judge. Match viewpoints for comparisons.
If the subject is hidden, find a clearer angle or label the limitation.

For a batch, give each spot a stable number. Keep “can’t tell” and missing
votes distinct from a verdict. Make the review usable after the session ends.

Save the reviewer clicks. When one vote completes a decision, save it and
advance to the next applicable item automatically. Keep comments optional
and make it easy to go back and revise a vote without losing notes.

For terrain and ground contact, start with `--hole-checker`. Add `--false-colors` to inspect unknown ground and trees.
Include a matched clean copy with both flags omitted. Make both available to people and AI judges.
Black and green squares show a downward view through to the background.
Check the map boundary and loaded coverage before calling it a mesh hole.
A pit with a floor or geometry behind a hole can hide the pattern.
See [Matched views](../../../docs/SHOOTOUTS.md) for the separate back-face check.

For [blind comparisons and AI judging](comparisons.md), keep ordinary views
separate from known defects. Report what changed, where it regressed and
which conclusions the evidence supports. A preferred image can still be broken.

For rating jobs, persist decisions and comments to a private local file as
the reviewer works. Show save failures and keep JSON export available.
Preserve existing votes and stable IDs across page updates. For matched
screenshots offer a toggleable difference overlay and a way to flip
between originals without voting. Pixel changes include lighting and materials.

For a static page, run `node scripts/ratings.mjs PRIVATE_DIRECTORY PORT`
from this skill with a dedicated scratch directory and a stable loopback
port. Keep the generated endpoint and votes private. Load its endpoint.js
and this skill’s scripts/save.js locally. Call the function returned by
`ratingStore({endpoint: window.ratingEndpoint, snapshot, restore, status})`
on load and after saving edits in the browser. Use a unique job key.
Return null for an untouched browser, validate restored data against the
job and display the supplied status. Restart with the same directory and
port to resume. The latest disk snapshot is in ratings.json. If browser
and disk disagree on load, preserve both. Export the local copy and compare
it with the disk snapshot before reconciling. Reloading cannot resolve a
conflict.

For opaque matched frames, scripts/difference.js provides
`const overlay = compareScreenshots(leftImage, rightImage)` after both
images load. Position the transparent canvas returned by `overlay(18)` over
either original. Call it again to change the RGB threshold. Use same-origin
images or embedded data URLs so the browser allows pixel reads.
