# Flat roofs from playable geometry

This study makes a separate local world from a finished tile tree. It reuses the
tile writer and the existing landmark library. No terrain build or model per
building is involved. The placements and finishes are invented. Equipment and
copings are visual only and add no colliders.

## Replay

Use the repository's Node dependencies, a Python 3.11+ environment with NumPy
and Shapely 2, and the player built from this checkout. Supply absolute paths
to the original world, its matching map sequence, a staged asset directory
containing the world's assets and the pinned roof kit, and a fresh scratch
directory. The four bounds are longitude and latitude in degrees, without
crossing the antimeridian.

```sh
node tools/machine-lock.mjs run --name=flat-roofs --budget-min=10 -- \
  node studies/flat-roofs/run.mjs "$WORLD" "$MAP" "$ASSETS" "$WORK" \
  "$WEST" "$SOUTH" "$EAST" "$NORTH"
"$PLAYER" --world "$WORK/prototype"
```

The prototype links to the supplied assets. Keep them available while playing.
Set PYTHON to select an interpreter. The Blender source in kit.py is only
needed to change the shared designs. Run it with Blender and Shapely in an
empty working directory to emit kit/ and kit.json. The manifest records the
four distance levels, bounds and asset hashes. The eight roof_flat swatches
come from four FAL PATINA materials.

## What to check

* scan.mjs reads level 18 tiles across both grid roots, including the transformed
  triangle lists of shared facades. roofs.py groups all fragments by feature
  before checking slope, height, connectivity and clearances. It also looks
  for horizontal caps with wall materials on mapped buildings. Obstructions
  above those caps cut holes in the available area.
* audit.json records geometry decisions for the input world. layout.json holds
  candidate finishes and model transforms seeded by feature key. assemble.mjs
  selects by roof centroid and lists sites with missing tiles in skipped.json.
  summary.json gives the counts actually written. All four guess flags are set
  on each new object.
* For tile meshes, only upward triangles matching the selected height change
  material. The assembler checks original binary data, node transforms, existing
  instances and triangle counts. corrected.json lists recovered caps.
* The player maps the near levels of the shared facade kit in building metres.
  Its top finish is shared throughout a world with the roof kit installed,
  including outside the placement bounds. Lower levels and inverted soffits
  retain their Blender materials. Worlds without the kit keep their old rendering.
* Review the result at matched cameras against the original and dated reference
  imagery. This is a local study. It does not enable placements in regular
  world builds or publish a world.

```sh
node --test studies/flat-roofs/face.test.mjs
python3 -m unittest discover studies/flat-roofs
```
