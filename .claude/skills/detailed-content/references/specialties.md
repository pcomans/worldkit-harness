# Specialized content

## Windows on a grid filled by a system

Use a grid measured from rectified dated photos per face for repeated openings. Model photographed
glazing and spandrel groups, curtain walls and the base as assemblies.
Check one complete ground-to-roof frontage before propagation.
A rectified photograph with columns, sills, heads and groups overlaid
can reveal stacking errors beside a same-scale orthographic render.
See the [window grid design](../../../../docs/WINDOW_GRID.md) for the proposed
system. Check support in the target format before relying on it.

## Rule-placed objects

Per block, from the block's own inputs and its window; seeded by map id, distance along a way or a world lattice, never by a zone name or iteration order; conflicts resolved by hashed priority; an object belongs to the cell holding its anchor. A species or item type is placed only where evidence shows it in that area. Density follows the land (slope, edges, roads, noise), with clusters, gaps and lone plants. Building studies are judged with placed objects off.

## Detail levels

See [tile levels](../../../../docs/SHAPES.md) for distances and ownership.
Levels 0 and 1 use quarter cells, 2 uses cells, 3 uses 2 × 2 blocks and
4 uses 4 × 4 blocks. Simplify openings and trim into coarse relief or
texture before falling back to massing.
Specify what each level contributes, including where an object disappears.
Respect per-level triangle, byte and draw budgets. Real transitions and
shadow continuity are visible in unforced frames across the switch distance.
A forced level alone cannot establish either.

## Materials, shaders and textures

The desktop renderer design uses shared physically based materials.
Keep detail in textures, uniforms and vertex colours within the supported
shader set. Use only the maps the surface needs. Reserve unique images for
distinctive features such as lettering. New materials require a reviewed
branch accounting for program cost.

Budget shader programs by draw situation, including light types, probes,
instancing and pass. The target is a build census, no fallback materials,
startup warmup and no compilation on entering an unvisited block. Streamed
content adds no lights. Verify current support before claiming these checks.

Use [fal PATINA and the palette dial](../../../../docs/LOOKS.md) for shared
swatches. Follow the [research blueprint](research-and-repeat-blueprint.md)
and [material contract](material-contract.md). Homogeneous tiles
can use face mapping. Architectural patterns, module atlases and unique
elevations require texture coordinates. For textures, use two to four candidates and at most one diagnosed
correction round. Require a defensible repeat cell for periodic textures
and test every axis claimed to repeat. Keep dimensions in multiples of four pixels and direct
lighting and shadows out of base colour. Account for sunlight when
matching a photograph.

Storeys, silhouette, setbacks, arches, recesses, cornices and collision
belong in geometry.

## Stencils

The finish design uses projected decals for surface marks. Shared wear
and dirt can vary by placement. Murals and painted signs need dated
evidence of the particular wall. Keep marks out of tiling materials
and geometry. Check decal support before planning around it.
