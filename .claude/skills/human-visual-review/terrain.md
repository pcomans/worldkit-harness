# Terrain and ground contact

For terrain and ground contact, take the view with the [player](../../../player/README.md#debug)'s `--debug holes`. Use `--debug holes,unknown` to inspect guessed ground and unknown trees too.
Include a matched clean copy without `--debug`. Make both available to people and AI judges.
Bright green shows where the ground is missing.
Check the map boundary and loaded coverage before calling it a mesh hole.
A pit with a floor or geometry behind a hole can hide the green.
See [Matched views](../../../docs/SHOOTOUTS.md) for placing the camera.
