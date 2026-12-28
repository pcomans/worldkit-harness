# Tree models

The files live in `worldkit-assets` under `trees/`. `assets/trees/`
is an installed copy that Git ignores. `tools/tree-models.mjs` writes to that copy:
bring what it wrote to `worldkit-assets`, commit it there and write the
pins again, as described in [world storage](WORLD_STORAGE.md#assets).

The game draws each tree the build places (docs/CHUNK_FORMAT.md, Street
objects, Trees) with one of a few models of its species, exported from the
study named in [the registry](../pipeline/lib/tree-species.mjs).
A study can grow one species (e.g. [Monterey cypress](../studies/monterey-cypress))
or take the variant as an argument after the seed and output directory
([street trees](../studies/street-trees)). Both use the same Blender export.
The build chooses models by variant. The world host publishes the required
files by hash. The player package contains no tree models. The [player](../player/README.md) reads the chosen GLB on first use and
checks its SHA-256.

## What is in `assets/trees/`

```
assets/trees/
  models.json             the list: format world-harness/tree-models, version 1
  <variant>/<i>.glb       a model: the i-th seed exported of that variant
  unknown/0.glb           the stand-in for a tree of no known species: magenta
```

`models.json` has `variants`, one per tree variant of the kind table
(`OBJECT_KINDS`, `tree`) in its order, each a nonempty list of models:
`file` (`<variant>/<i>.glb`), `bytes`, `sha256`, `seed` (null for the
stand-in), `dbh_cm` (the trunk's diameter at breast height the study grew,
null for the stand-in), `height_m`, `crown_radius_m`, `trunk_radius_m`,
`bark_triangles` and `cards`. `pipeline/lib/tree-models.mjs`
(`readTreeModels`) reads it and refuses another format or version, a
variant missing or extra, a model without its keys, a file missing or of
other bytes, and (`checkHashes`) other content.

## A model

A GLB of exactly two meshes at the origin, in metres, +Y up, the trunk's
foot at the origin:

- `bark`: the tree's wood, reduced to about 40,000 triangles (each large
  piece, the trunk and the scaffold limbs, reduced on its own so the
  trunk keeps its shape), loose twigs under 0.6 m dropped, with one
  1024-pixel texture: the study's bark colour baked unlit.
- `foliage`: one card per leaf cluster (each instance the study scattered,
  in the plane of its prototype's two widest directions), textured from
  one atlas of every prototype rendered square-on and unlit, alpha-cut;
  every clear texel holds the colour of the nearest leaf, so a small mip
  averages leaf with leaf (a gap left dark showed at the leaves' edges at
  range, darkening far crowns by up to half).
  Normals lean 75 % toward the crown's outside, so the crown shades as a
  mass. A vertex colour darkens cards deep in the crown (to 45 % at its
  centre, from 30 % of the way out), since a crown of cards has no
  shadow inside it.

Both carry a second UV set, the wind: x the sway (growing with height above
1 m), y the flutter (a card's corners away from where it is attached). The
player does not move trees in the wind yet, so it does not read this set. (The glTF exporter writes a UV's v as 1 - v; the exporter stores
the wind's flutter flipped so the file holds it.)

Unlit means each material's own colour, read through its graph: every
BSDF becomes an emission of its base colour, the graph's mixing kept (a
leaf's front and back by `Backfacing`), translucency dropped. A colour
the study varies per instance (its scatter's point attributes) is the
crown's median of that attribute. The PNGs lose Blender's text chunks,
which hold the scene's path, before they go into the GLB.

The study's street (pavement, kerb, soil, litter, the scale figure) is left
out by its material names (`STREET` in `tools/lib/tree_export.py`); an
object mixing street and tree materials stops the export, named.

## Making them

```
node tools/tree-models.mjs [--species=<variant>,...] [--seeds=1,2,3] [--reuse] --budget-min=<minutes>
```

For each variant named (all by default) it grows each seed with the study's
own `render.py`, exports it with `tools/lib/tree_export.py`, copies the
model in, then writes `models.json` and reads it back. Blender runs as a
separate program (`$WK_PYTHON`, Python with the `bpy` module, SciPy and
scikit-image, which some studies use; paths.example.sh), each run under
the machine lock, three at once. Scenes and exports stay in
`$WK_SCRATCH/tree-models/`.

Watch each changed specimen recede through the player's wood and foliage
detail levels from several angles. The trunk should stay rooted and meet
the crown without a gap or a sudden change in silhouette.

Exporting again after a study changes is the one way to bring a new form
into the game: the models' hashes change, and the game refuses a world
whose library names other content. A finished world is given the new models
as below, without building it again.

## New trees in a finished world

New kinds, new models and new sizes need no build. Commit the kinds
([tree-species.mjs](../pipeline/lib/tree-species.mjs)) here, and in the
places repository the new `assets.lock.json` and any corrected species or
trunk sizes. Then:

```
WK_WORLD_ROOT=<places checkout> node pipeline/update-world.mjs <finished world> <output-dir>
```

A tree's spot and heading come from the place's tree list and its id, not
from its kind. So the [update](../pipeline/lib/update-world.mjs) finds each
tree of the tiles again in the list and chooses its kind, model and size
with the function the build uses (`drawnAs` in
[street-objects.mjs](../pipeline/lib/street-objects.mjs)). Where only the
trees changed since the build, the result is, file for file, the world a new
build gives. Only these files change:

- the trees' entries in the finest two levels of tiles, where a tree changed
- `tiles/library.json`
- `assets/trees/`

A tree planted by rule in a wood is in no list: it keeps its kind and the
number of its model, and gets that model as it is now.

The same command puts [new landmarks](STRUCTURE_MODELS.md#a-landmark-in-a-finished-world)
in. Ground, all other buildings and all other assets stay as they were built.
Where the places repository has newer ones, the command names them at the end:
they wait for the next build. `complete.json` keeps the record of the build and
names in `updated` the commits the trees and landmarks are from. The finished
world is [blocks joined as one](WORLD.md#building-in-blocks).
[Publish](PUBLISHING.md) it as you would the build. A world can be updated again
and again.

It stops, naming the reason, at what only a build can answer:

- A tree was added, taken out or moved: the build decides which of those are
  drawn and how high they stand.
- A planted tree's kind has more or fewer models than when the world was
  built, or one whose crown reaches further or less: a build may give the
  tree another.
- How far off trees are drawn differs from the world's, or a kind's number.
  Benches, hydrants and the other street objects stay as the world has them.
- The world's tiles are of another format than this checkout writes. Run the
  update from a checkout that writes the world's format and has the new kinds.

It takes minutes for a whole city, most of it copying files and unpacking
the pinned models. The trees themselves take seconds.

## Choosing a model

The build gives each tree it draws a model of its variant
(`chooseTreeModel`): the one with the nearest trunk size to the tree's
`dbh_cm`, and among those within 1.35 times of it one by a hash of the
tree's id, so neighbours of one size differ and a rebuild chooses the
same. A tree's heading is a hash of its id too (a guess). The chosen
model's index and its scale go into the tile; the world's `library.json`
lists the models with their hashes.

## Sizes

A tree is drawn at the size its trunk gives, a uniform scale of its model
(`chooseTreeModel`): the inventory's trunk size is trusted, a tree's height
is not measured. Each variant's height against its trunk is fitted to its
three models (height ∝ dbh^b, least squares in logs: the curve each study
grew its seeds on, b from about 0.3 to 0.8), and the chosen model is scaled
by (dbh / model's dbh)^b. A tree without a trunk size is drawn at its
model's own size varied by its id within ±15 % (`evidence.size` `guess`,
flag 4). The player draws such a tree as a generic street tree. `--debug unknown` shows a plain ball for each instead. The stand-in has no size of its own: with a trunk size it
is drawn at the height that trunk gives on every species model together, a
guess. A scale outside ×0.6 to ×1.6 (a trunk far from every model's, or an
inventory's slip) is drawn at the range's end, a guess, and `model_from`
says what the trunk asked. The player scales the model and its collision.

## In the player

`player/src/props.rs` draws the trees.

- **Levels of detail.** Full leaves to 30 m, then one card in 4 to 80 m and
  one in 16 beyond. The cards kept grow so that they cover what the whole
  crown did, but no leaf grows past two fifths of the crown, and a crown of
  under 1,000 cards is never thinned. Beyond 25 m a tapered trunk replaces
  the full wood. The player fits it once per model, from the foot into the
  crown, so it follows the tree's lean. Collision stays the same.
- **Far leaves.** Each smaller size of a leaf texture raises its alpha
  (`player/src/mips.rs`), so a far crown does not thin to bare branches.
- **Collision.** Each tree has its trunk cylinder from the library at its
  scale: a car or a walker stops at it.

## Not yet

- Trees do not move in the wind.
- Some real trees are wider than their model at any scale: a fig whose crown
  meets the next one's over the sidewalk is drawn narrower.
