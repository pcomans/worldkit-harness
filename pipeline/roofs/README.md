# Flat roofs in a world build

The regular builder places shared roof fixtures on the finished building geometry
before measuring and writing tiles. A block includes copies of its neighbours,
so block builds defer this operation until the join has selected each tile’s owner.
A world update removes earlier fixture references and places them again after
landmark replacement. No terrain build is required for an update.

Run the build with the Python environment in [the build requirements](../walls/requirements.txt).
The roof layout uses NumPy and Shapely. The pinned assets supply 20 Blender
models at four levels of detail and eight finishes from four FAL PATINA materials.
Run kit.py with Blender and Shapely in an empty working directory only when
changing the shared designs. It writes kit/ and kit.json.

## Geometry and evidence

scan.mjs reads level 18 tiles across both grid roots, including the transformed
triangle lists of shared facades. roofs.py groups fragments by feature before
checking slope, height, connectivity and clearances. It checks mapped buildings
for horizontal caps with wall materials and cuts out obstructions above those caps.
The layout uses building use, the feature key and the available surface. The
equipment is invented, has all four guess flags set, and adds no collision.

The build’s flat-roofs.json records the site decisions, missing tile coverage,
material corrections and object counts. Only upward triangles at the selected
height change finish. The assembler checks the original binary data, transforms,
existing instances and triangle counts. The player projects the shared facade
kit’s top finish in building metres across its two near levels. Soffits and
lower levels keep their Blender finishes.

Run the focused checks from the repository root.

```sh
node --test tests/flat-roofs.test.mjs pipeline/roofs/face.test.mjs
python3 -m unittest discover pipeline/roofs
```
