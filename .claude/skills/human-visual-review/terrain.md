# Terrain and ground contact

For terrain and ground contact, start with `--hole-checker`. Add `--false-colors` to inspect unknown ground and trees.
Include a matched clean copy with both flags omitted. Make both available to people and AI judges.
Black and green squares show a downward view through to the background.
Check the map boundary and loaded coverage before calling it a mesh hole.
A pit with a floor or geometry behind a hole can hide the pattern.
See [Matched views](../../../docs/SHOOTOUTS.md) for the separate back-face check.
