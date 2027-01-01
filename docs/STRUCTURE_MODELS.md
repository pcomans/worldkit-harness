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
its orientation. The player measures `heading_deg` clockwise from north
along Blender +Y (GLB −Z). At zero the +X axis runs east. The open side
of a shelter faces Blender −Y, so a west-facing shelter takes 90 degrees.
Each member uses one mapped feature.
A shelter can name a separate mapped `bench` node inside it when it supplies
the seat. Keep stop points, adjacent buildings and the surrounding ground.
The build checks the selected outline in the street frame before removing
its proxy. The configured dimensions must match within 35 cm. Stale or
duplicate members stop the build. A member belongs to the tile under the
centre of its outline. Its form is marked as inferred in the build record.

A `sculpture` takes a reviewed `tourism=artwork` outline tagged
`artwork_type=sculpture`. Fit width and depth to the mapped footprint.
Measure the projecting parts separately and check clearance over nearby
paths. Export the four levels and collision boxes from the individual
Blender source with `structure_export.export`.

For a finished joined world, the [world updater](#a-landmark-in-a-finished-world)
also places newly listed sculptures when the recipe change consists only of
those additions. The map must match the built one and the artwork must have
no other drawn use. It fits the reviewed outline as a build does and samples
each of the two finished ground meshes under the anchor. Moving or removing
a standing sculpture needs a build.

A `dock` fits a mapped bicycle rental docking station. Set `count` from
capacity where known. `pitch` is the spacing between adjacent docks in
metres. The extra width leaves room for the kiosk and end markers.
`occupied` and `seed` stage a repeatable sample of parked bikes. A
`parklet` fits a mapped parklet. Its `tables` divide the frontage into
bays and its `seed` varies the planting. For both, face the front toward
the road so bikes point toward the sidewalk and tables open onto it.
Both take an optional `grade`, the rise in metres per metre along local
+X. Estimate it from the ground across the frontage. The same Blender
transform places the deck, hardware and collision on that incline.

A `trolley` follows the line of a straight mapped road with
`trolley_wire=yes`. Set the heading so Blender +X runs along the street.
The model width follows the mapped segment. Account for the road width
and inspect both sidewalks at each support. The road and its crossings
remain. Review the contact pairs, pole setbacks and slope independently.
One span models the wires between two supports. Curves and switchwork
need separate review.

A `garage` replaces the massing of a mapped multi-storey parking
building. The measured footprint stays in the land pass for grading
and wall checks. Only the final draw omits the massing. A building
file for the same outline is an error.
Match the storey count and measure both gate heights against
the ground at the centre. Point −Y toward the entrances. Confirm the
openings are clear from the street and check the deck edges from above.
The gate arms are fixed. This family has no interior driving route.

A fuel site can include a reviewed `paving` area on one canopy member.
Record the source in `paving.evidence` and the open ring in `paving.polygon`
as pairs of metres along Blender +X and +Y from the roof centre. It must contain
the anchor, stay in the same cell and keep clear of buildings, water and
other forecourts. The parking pad painter covers bare ground below mapped
roads and paths. The existing ground supplies its heights and collision.

An island adds a boarding surface to an existing bus platform. Its highway
area stays in the ground, and the stop, railings and shelters keep their
own map identities. Face Blender −Y toward the bus and put the crossing
at −X. Check the grade against both ends and where each shelter stands.

## Make a configuration

The Blender families cover [fuel stations](../studies/forecourt),
[transit shelters](../studies/transit-shelter) and
[boarding islands, bike docks and parklets](../studies/street-furniture/curb.py), plus
[bleachers and playgrounds](../studies/street-furniture/recreation.py).
A stand faces the field along Blender −Y. Set its row count and the number
of support bays independently. A play structure replaces just the equipment
outline. The surrounding playground remains. Its slide runs toward −X.

The recipes in
`worldkit-assets/studies/structures/designs.json` name reusable sizes,
bay or island counts and finishes. Export under the machine lock with
the Blender Python environment and ImageMagick installed.

```sh
"$WK_PYTHON" -B tools/structure-models.py "$WK_ASSETS/models/structures" \
  "$WK_ASSETS/studies/structures/designs.json" "$WK_ASSETS/textures/swatches" \
  "$WK_ASSETS/studies/structures/palette.json"
```

The street export replaces the street catalogue and retains each landmark and sculpture.
Both share one namespace for model names and GLB files.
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

Each level may be at most **10 MiB (10,485,760 bytes)** on every platform.
The v12 exporter uses the tile writer’s lossless `EXT_meshopt_compression`
for geometry. It preserves triangle order and every corner’s attributes.
Run `npm ci` for the encoder dependencies. The exporter checks each GLB
before writing it. To inspect existing files, run
`"$WK_PYTHON" -B tools/lib/model_budget.py <files.glb...>`.

For a shared model with many small parts, `write_glb(..., surface_bits=16)`
rounds normal components and texture coordinates to a grid of 1/65536
before packing. The maximum rounding error is half a grid step per
component, less than 0.002 texel on a 256-pixel swatch. Check the finish
in the player after changing the grid. Positions, indices, vertex colours
and images stay exact. Omit `surface_bits` to keep full precision.

Only the file size is a budget. The report includes triangles and material
count, plus two estimates. Decoded bytes count vertex and index data and
RGBA texture mip chains. GPU bytes count the same geometry with block
compression for colour textures. Neither estimates peak process memory,
driver allocations or additional meshes generated at runtime.

Distance is measured from the origin of a street object. For long rows,
islands, wire spans and garages, the exporter keeps the closest mesh in
range for a pedestrian at the corners of the footprint.

The builder copies this metadata into the street object library, with
`collision` boxes named `colliders` there. Tiles carry the usual object
indices, heading, scale and ground position. The publisher includes only
models of placed variants in the release index. The player requests the
level in range, keeps the previous mesh until its replacement arrives,
and releases the mesh when no instance uses it. A 5% margin reduces
switches at the boundary. Collision belongs to the finest tile, independent
of the visual level.

## Landmarks

A [piece](PIECES.md#a-blender-landmark-on-a-piece) or a single building can take its drawing from the same library. Its model is a
variant of the family `landmark`: four levels as above, `bounds_m` (what it
fills in its own frame, Y up) and no collision boxes.

- **Which building:** its [building file](BUILDINGS.md) names the model in
  `model`. The file's outline check, frame, base height and lights work as
  before. Its volumes are only what a player collides with, as closed solids:
  the finest tile holds them as a collider without a drawn mesh, and there is
  no far form.
- **In the tiles:** one object of kind `landmark` at every tile level, in the
  tile of the building's middle, however far the building reaches. So it is
  drawn once and belongs to one block of a joined world.
- **Distance** counts from the nearest part of `bounds_m`, not from the
  origin. The last level's `until_m` is how far the building stays in view.

`tools/landmark-models.py` makes all of this from a landmark's Blender source:
the GLBs, the catalogue entry and `placed.json`, the building file to put in
the place. It refuses a source whose `building.json` is not its level 0.

### Terraces and roof gardens

Keep the deck, walls and built-in fittings in the four Blender models.
Give the planting, paving and reusable props their own editable objects.
The landmark exporter calls the optional `landscape()` in a clean Blender
scene and applies the same origin shift as it does to level zero.

```python
from landscape import surface, anchor

def landscape():
    garden = surface("garden", [(0,0,8), (8,0,8), (8,5,8), (0,5,8)],
                     "inferred: planting and tree sizes from the upper terrace view")
    anchor(garden, "tree", "olive", (4,2,8), 70, model=1, scale=0.9)
    yield garden
    patio = surface("paved", [(0,5,8), (8,5,8), (8,9,8), (0,9,8)],
                    "seen: chairs on the upper terrace")
    anchor(patio, "structure", "terrace-chair", (3,7,8), 90)
    yield patio
```

A surface is one horizontal Blender face. An anchor is a child Empty
standing on that face. Turn it about Z. Its heading in degrees runs clockwise
from local +Y. Keep the visible finish clear of the underlying structural
slab to avoid flicker. Allow for a mature crown, the full footprint of a
seat, doors and the walking route. Check the level below from the street.

In `placed.json`, each entry of `landscape` has a simple open `ring` of
[u, v] pairs, `height_m` above the building base, `cover` and evidence `ev`.
The optional `assets` list gives `kind`, `variant`, `at` ([u, v]) and
`heading_deg`. A tree can also specify a zero-based `model` and positive
uniform `scale`. The build resolves names against the world pin and keeps
the height of the supporting surface. A `structure` uses the street
structure catalogue. Other kinds use the same variants as street objects.

The finishes `lawn`, `garden`, `scrub` and `paved` use grass, woodland,
scrub and paving materials on pieces in the two nearest tile levels.
The player grows vegetation at the finest level. These faces participate
in collision and stay out of street ground queries. Each asset streams
with its own kind and distance rules. A moved terrace needs a tile build
because surfaces and objects can span many tiles. An unchanged tree with
an inferred position and explicitly authored rotation keeps its seed on
a tree refresh. Changes to that seed or its dimensions require a rebuild.

### Raised lettering

Set signs in a font that matches dated photographs. Drawing an alphabet from
bars loses the shapes of the letters up close. In a landmark's `model.py`,
use [lettering](../tools/lib/export_building.py) with a Blender material
named for the swatch. The landmark exporter puts `tools/lib` on the Python
path. Standalone scripts need that directory too.

```python
from math import radians
from export_building import lettering

sign = lettering("HALL 08", font="~/.worldkit-cache/fonts/OpenSans-SemiBold.ttf",
                 material=brass, height=0.6, depth=0.06, spacing=1.1, resolution=3)
sign.rotation_euler.x = radians(90)  # reads from the -Y side
sign.location = (0, -2, 4)
```

The helper uses a Blender text object and returns a linked mesh. Include it
in `build(level)` where legible and omit it from `collision()`. Edit the line
in the source and regenerate. Height measures visible ink in metres. Before
rotation the back is centred at the origin in XY and the face is at +Z depth.
Spacing is Blender character spacing (1 by default). Resolution controls
curve subdivisions. Inspect the counters and spacing after reducing detail.
Run the usual `solid()` check on the placed sign for the level 0 building file.
Touching strokes can fail it. Check the offending glyph and font or increase
spacing between letters. Keep the check intact.

Install `fonttools` alongside `bpy` in the authoring Python for glyph checks.
Use a licensed local TTF and record its source, version and SHA-256 with the
model. Only regeneration needs the font. To check the example font through
both the closed-solid and GLB exporters, run

```sh
"$WK_PYTHON" tests/blender_lettering.py ~/.worldkit-cache/fonts/OpenSans-SemiBold.ttf
```

### A landmark in a finished world

A building's design never changes the land, so a new landmark needs no build.
Merge its models into the asset library and its building file and the new
`assets.lock.json` into the places repository. Then give the finished world both:

```
WK_WORLD_ROOT=<places checkout> node pipeline/update-world.mjs <finished world> <output-dir>
```

The [update](../pipeline/lib/update-world.mjs) reads and fits the building file
as the build does. In the tile of the building's middle at each of the five
levels it takes out what was drawn of the building, near and far, with its
collision and lights, and puts in the model, its collision and its lights
([replace-building.mjs](../pipeline/lib/replace-building.mjs)). A mapped
building of its own inside the outline stays. A landmark that already stands
is replaced the same way when its building file changed: it can stand higher,
turn or take another model. The tile must hold it exactly as the file of then
puts it there. The place's map (`osm` in
`place.json`) is needed; its survey is not.

Buildings beside the landmark keep the look they had. A build would choose a
guessed look again, because windows leave out a wall that a neighbour covers.

These need a build, and the command says so: a passage through the building, a
building drawn as one with its neighbour, a landmark that is a plain building
again, and one that left the library or changed its place in it.
