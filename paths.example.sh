# This machine's paths for running the tests (docs/PRACTICES.md, Running the tests).
# Copy this file to paths.local.sh (git-ignored), fill in your paths, and
# source it: `. ./paths.local.sh`. Nothing in the repository reads it; it
# exists so that machine paths stay out of tracked files.

# The Godot 4.7.2 binary, for what still needs it (player/README.md;
# tools/godot-test.mjs and tools/godot-tests.mjs read WH_GODOT).
export WH_GODOT=/path/to/Godot.app/Contents/MacOS/Godot
# A godot-cpp 10.0.0-stable checkout, for building the meshopt decoder
# (game/addons/meshopt_decoder/README.md, Build).
export GODOT_CPP=/path/to/godot-cpp
# Durable scratch outside every repository (logs, builds, review evidence),
# used in the suite command in docs/PRACTICES.md. Not the system temp folder, which a
# restart can wipe.
export WK_SCRATCH=/path/to/scratch
# Use one private cache for all worktrees. Configure a trusted rclone
# destination once per machine to enable automatic transfers.
# export WK_CACHE_REMOTE=remote:bucket
# export WK_WORLD_ROOT=/path/to/world
# A clone of worldkit-assets, the models and textures every build and test uses
# (node tools/world-assets.mjs install; docs/WORLD_STORAGE.md, Assets).
export WK_ASSETS=/path/to/worldkit-assets
# Python 3.13 with the bpy 5.2.4 module, NumPy, SciPy and scikit-image: Blender
# as a separate program, for the species studies and tools/tree-models.mjs
# (docs/TREE_MODELS.md).
export WK_PYTHON=/path/to/python
# The machine lock for heavy jobs (tools/machine-lock.mjs):
# required, and the same path for every heavy job on the machine, in a
# folder that exists. Its other slots are the files beside it, <this>.second
# and <this>.third.
export WK_MACHINE_LOCK=/path/to/the/machines/one/machine.lock

# The full suite's data arguments (game/README.md, Tests): the one world the
# Earth tests load, a world tree the build wrote (pipeline/build-slice.mjs
# <place> <out>: <out>/tiles/tileset.json, its stats.json two folders up),
# made outside the repository. The made-up worlds the other tests load are
# written by the runner's first steps (tests/made-up-world-tree.mjs). Since
# PHP-218 the runner takes no other inputs (--tilesets, --place,
# --other-tilesets, --other-place and --earth-repeat are gone with the
# place modes).
WK_SUITE_ARGS=(
  --godot="$WH_GODOT"
  --earth-real=/path/to/build-out/tiles/tileset.json
)

# The always-built main (tools/main-build.mjs, game/README.md, Tests): the
# places checkout whose origin/main is built, the place's folder in it, its
# downloaded data folder, and the store of builds (outside every repository);
# --start=<code> when the place's default start cell has no road for the car.
WK_MAIN_BUILD_ARGS=(
  --places=/path/to/places-checkout
  --place=the-place-folder
  --data=/path/to/the/place/data
  --store="$HOME/.worldkit-cache/main-builds"
)
# Separate private evidence from completed scratch job outputs (docs/WORLD_STORAGE.md).
# export WK_REFERENCE_ROOT=/path/to/private-references
# export WK_REFERENCE_REMOTE=private:reference-bucket
