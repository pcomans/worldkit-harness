# Tree models

Paths in `game/` describe development and generation. For a pinned world,
commit redistributable GLBs and PNGs with Git LFS in `worldkit-assets`,
keep `trees/models.json` in that revision and update the world's
`assets.lock.json` with the commit and digests. Rebuild the staged player
as described in [world storage](WORLD_STORAGE.md).

The game draws each tree the build places (docs/CHUNK_FORMAT.md, Street
objects, Trees) with one of a few models of its species, exported from the
species' study (`studies/<species>`, a seeded Blender generator). They live
in the staged project under `trees/`. The build chooses models by
variant. A [hosted player](PUBLISHING.md) retrieves the selected GLB on
first use and verifies it against the object library. The asset index
supplies the matching far-detail measurements.

## What is in `game/trees/`

```
game/trees/
  models.json             the list: format world-harness/tree-models, version 1
  far.json                each model's far levels, measured: format world-harness/tree-far-levels, version 1
  <variant>/<i>.glb       a model: the i-th seed exported of that variant
  unknown/0.glb           the stand-in for a tree of no known species: magenta
  .gdignore               Godot does not import them; the game reads the files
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
game draws them with the vegetation shaders (`game/shaders/vegetation_*`,
`Vegetation` in `game/scripts/vegetation.gd`), lit like the world, swaying
in the `vegetation_wind` global. `TreeModels` (`game/scripts/tree_models.gd`)
reads a model and refuses one without exactly those two meshes, each one
surface with its texture and the wind set, or with wind weights out of
their range: sway 0 to 2 m, flutter none on the wood and at most 0.2 m on
a card. (The glTF exporter writes a UV's v as 1 - v; the exporter stores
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
node tools/tree-models.mjs [--species=<variant>,...] [--seeds=1,2,3] [--reuse]
```

For each variant named (all by default) it grows each seed with the study's
own `render.py`, exports it with `tools/lib/tree_export.py`, copies the
model in, then writes `models.json` and reads it back, and has the game
measure every model's far levels into `far.json` (below, In the game; a
real window, `$WH_GODOT`, under the lock). Blender runs as a
separate program (`$WK_PYTHON`, Python with the `bpy` module, SciPy and
scikit-image, which some studies use; paths.example.sh), each run under
the machine lock, three at once. Scenes and exports stay in
`$WK_SCRATCH/tree-models/`.

Exporting again after a study changes is the one way to bring a new form
into the game: the models' hashes change, so every place is built again
(the game refuses a world whose library names other content).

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
flag 4). The player displays the stand-in with brown bark and green foliage. Use `--false-colors` to see the magenta source materials. The stand-in has no size of its own: with a trunk size it
is drawn at the height that trunk gives on every species model together, a
guess. A scale outside ×0.6 to ×1.6 (a trunk far from every model's, or an
inventory's slip) is drawn at the range's end, a guess, and `model_from`
says what the trunk asked. The game scales the model, its wind (the shader
divides by the scale) and its collision.

## In the game

- **Levels of detail.** Made as a model is read (`TreeModels`), chosen by
  the renderer by the tree's size on screen: the bark's three from Godot's
  simplifier; the foliage's keep one card in 3, 8 and 20, each kept card
  grown about its middle and its crown shade scaled by that model's own
  growth and shade for the level, from `far.json`. They start at about 45,
  110 and 220 m in a 1000-pixel-high view. Five trees at 20 to 300 m:
  328,000 triangles to 172,000. Reading a model takes 0.05 to 0.35 s.
- **Far levels, measured.** `game/tools/tree_far_levels.gd` (run by the
  export) draws each level at the middle of its range as the game lights
  it (sun and shadows, SSAO, SSIL, fog) beside the whole model drawn at
  four times the resolution (`TreeFarLevels`), and steps the level's
  growth and shade until its cover and brightness match. Leaves sit in
  clusters that overlap, so how far fewer cards must grow differs from tree
  to tree: from 0.56 to 1.0 of the square root of the cards left out
  (the rule used before, which made sparse crowns up to twice as full at
  300 m); and a crown of fewer cards shades itself less within the sun's
  shadow range, so the first two levels are darkened by 0 to 26 %. The
  game refuses a model `far.json` does not list as that file (SHA-256) or
  lists for other levels. `far.json` has `levels` (`[[keep one card in,
  from metres], ...]`) and `models`, by file: `sha256` and `far`, a
  `[growth, shade]` per level.
- **Checked.** `tree_far_levels_test` (a window test) draws every model so:
  each level's cover and brightness within 20 % of the whole model's. On
  the models and rule before (2026-12-21) 87 of 90 levels were outside;
  now cover is 0.96 to 1.13 and brightness 0.88 to 1.02.
- **Far leaves.** The foliage shader raises a leaf's alpha by a quarter
  per mip level, so a far crown keeps its coverage: a fig at 100 to 300 m
  no longer thins to bare branches.
- **Collision.** At level 0 each tree has its trunk cylinder from the
  library at its scale, on the world layer (a car or a walker stops at
  it), left out of the ground's ray as a building is.

## Not yet

- A far level brighter than the whole model cannot be darkened past its
  shade and one darker cannot be lightened (a vertex colour only darkens):
  the darkest now, 0.88, is a level past the sun's shadow range.
- Some real trees are wider than their model at any scale: the Bryant St
  figs' crowns meet over the sidewalk; the fig model's crown is narrower.
