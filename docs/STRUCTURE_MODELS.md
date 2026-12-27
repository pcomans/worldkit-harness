# Structures in the street

A place identifies a structure. Blender defines how it looks. Many
placements can share one configuration, one set of meshes and one set of
collision shapes.

A member in `place.json` looks like this.

```json
{
  "structures": [
    {
      "id": "w123",
      "variant": "example-canopy",
      "heading_deg": 90,
      "snapshot": "2026-01-01",
      "evidence": "Fuel canopy seen in January 2026. Pump layout inferred."
    }
  ]
}
```

Review the map outline and a dated view before choosing the variant and
street-facing heading clockwise from north. One member replaces one roof.
A shelter can name a separate mapped `bench` node inside it when it supplies
the seat. Keep stop points, adjacent buildings and the surrounding ground.
The build checks the selected outline in the street frame before removing
its proxy. The configured dimensions must match within 35 cm. Stale or
duplicate members stop the build. A member belongs to the tile under the
centre of its roof. Its form is marked as inferred in the build record.

A fuel site can include a reviewed `paving` area on one canopy member.
Record the source in `paving.evidence` and the open ring in `paving.polygon`
as pairs of metres right and forward from the roof centre. It must contain
the anchor, stay in the same cell and keep clear of buildings, water and
other forecourts. The parking pad painter covers bare ground below mapped
roads and paths. The existing ground supplies its heights and collision.

## Make a configuration

Use the Blender family in [forecourt](../studies/forecourt) or
[transit-shelter](../studies/transit-shelter). The recipes in
`worldkit-assets/studies/structures/designs.json` name reusable sizes,
bay or island counts and finishes. Export under the machine lock with
the Blender Python environment and ImageMagick installed.

```sh
"$WK_PYTHON" -B tools/structure-models.py "$WK_ASSETS/models/structures" \
  "$WK_ASSETS/studies/structures/designs.json" "$WK_ASSETS/textures/swatches" \
  "$WK_ASSETS/studies/structures/palette.json"
```

Commit the exported library and GLBs together in the asset repository,
then pin the revision with `tools/world-assets.mjs`. The player needs
only the built files. Check the place in the player from the street,
under the roof and at each handover.

## What crosses the network

Each asset catalogue variant holds its configuration, collision boxes in
metres and four levels in order of increasing `until_m`. Each level names
a GLB, byte count, triangle count and SHA-256. The exporter bakes evaluated
Blender transforms into one indexed mesh in metres, +Y up, with one
primitive per material in material order. The front is +Z. Close levels
can embed colour maps. Flat material colours carry the distant silhouette.

The builder copies this metadata into the street object library, with
`collision` boxes named `colliders` there. Tiles carry the usual object
indices, heading, scale and ground position. The publisher includes only
models of placed variants in the release index. The player requests the
level in range, keeps the previous mesh until its replacement arrives,
and releases the mesh when no instance uses it. A 5% margin reduces
switches at the boundary. Collision belongs to the finest tile, independent
of the visual level.
