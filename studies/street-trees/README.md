# Street trees

Each row of [species.csv](species.csv) grows three trees for the
[game exporter](../../docs/TREE_MODELS.md). Each has its own skeleton,
procedural bark, shoots, foliage atlas and size. The street, litter and
figure in the Blender scene are for scale and stay out of the game.

From the repository root, with the same environment as the other studies:

```sh
node tools/tree-models.mjs --species=cherry_plum,mayten,queen_palm --budget-min=6
```

To work on one specimen, run from this directory:

```sh
"$WK_PYTHON" -B render.py 2 "$WK_SCRATCH/pear" callery_pear --views front side trunk foliage
"$WK_PYTHON" -B -m unittest test_growth
```

After changing any growth, material or export code, grow the affected
specimens afresh. The exporter's `--reuse` trusts existing scenes and GLBs.

## What the inputs mean

* The variant key joins the scientific names in
  [tree-species.mjs](../../pipeline/lib/tree-species.mjs) to this study.
  Seeds 1–3 use `small_cm`, `medium_cm` and `large_cm` at breast height.
  They approximate the 20th, 50th and 90th percentiles of positive street
  inventory diameters per variant. When two percentiles coincide, use
  the geometric mean of the endpoints for the middle tree. The upper
  date palm example is capped at 101.6 cm. Unmeasured trees do not
  contribute to these sizes.
* Height and width in metres describe a plausible street specimen at
  `reference_cm`. Height above the clear stem and spread scale separately
  with diameter. These dimensions, colours (sRGB) and shapes are estimates.
  The inventory supplies neither a crown survey nor an age for each tree.
* For branching trees, `habit` controls crown envelope, leader dominance
  and branching. `sag` bends the limbs and hanging tips. The
  [blackwood study](../blackwood-acacia) supplies space colonisation,
  pipe radii, pruning for street clearance, root flare, stubs, collars,
  meshing and instancing. The species key and seed drive independent
  skeletons. Leaf type and dimensions in centimetres describe the blade
  or the entire divided leaf. Each prototype includes its twigs. Some
  forms have split lobes, two ranks of leaflets or stamens.
* Palms grow from one apex. Cabbage trees fork into rosettes. For these
  plants the leaf dimensions refer to the whole blade or frond. Sectors
  of a pleated fan, paired ranks of pinnae or tufts of straps are instanced
  along the stem or curved leaf axis. The exporter treats each instance as
  one card exactly as it does a woody shoot.

## Form references

The [street inventory](https://data.sfgov.org/d/tkzw-k3nq) supplies frequency
and size samples. Examples of botanical references used to interpret form
include [flowering cherry](https://plants.ces.ncsu.edu/plants/prunus-serrulata/),
[mayten](https://landscapeplants.oregonstate.edu/plants/maytenus-boaria),
[ginkgo](https://woodyplants.nres.uiuc.edu/plant/ginbi),
[strawberry tree](https://landscapeplants.oregonstate.edu/plants/arbutus-unedo),
[cabbage tree](https://plants.ces.ncsu.edu/plants/cordyline-australis/),
[queen palm](https://hort.ifas.ufl.edu/trees/SYAROMA.pdf) and
[fan and date palms](https://arboretum.arizona.edu/palms).
All geometry and textures are procedural.

For blue gum, [VicFlora](https://vicflora.rbg.vic.gov.au/flora/taxon/1dfdd922-7fa3-4fc4-bb6e-96cfa112337a)
describes the narrow curved adult leaves and shedding bark above the rough
base. The study depicts established trees. The blue-grey paired leaves
of young saplings give way to hanging green foliage.
