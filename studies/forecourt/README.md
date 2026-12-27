# Fuel canopy family

Each canopy is one independent model. Use one or more canopies at a site.
The configuration sets the width, depth and height in metres, the number
of islands, brand, paint and accent swatches. The generator lays out two
dispensers per island. The raised lettering and original seven-segment
display font are local to the family. The colour maps are shared swatches.

`family.py` builds the close model in Blender. `levels.py` derives three
lighter meshes from its parts. The [shared exporter](../../docs/STRUCTURE_MODELS.md)
writes the four GLBs and collision boxes for a single placement.
