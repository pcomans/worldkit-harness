# Interactive ratings

Give each spot a stable number. Keep “can’t tell” and missing
votes distinct from a verdict. Make the review usable after the session ends.

Save the reviewer clicks. When one vote completes a decision, save it and
advance to the next applicable item automatically. Keep comments optional
and make it easy to go back and revise a vote without losing notes.

For rating jobs, persist decisions and comments to a private local file as
the reviewer works. Show save failures and keep JSON export available.
Preserve existing votes and stable IDs across page updates. For matched
screenshots offer a toggleable difference overlay and a way to flip
between originals without voting. Pixel changes include lighting and materials.

## Local persistence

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

## Difference overlay

For opaque matched frames, scripts/difference.js provides
`const overlay = compareScreenshots(leftImage, rightImage)` after both
images load. Position the transparent canvas returned by `overlay(18)` over
either original. Call it again to change the RGB threshold. Use same-origin
images or embedded data URLs so the browser allows pixel reads.
