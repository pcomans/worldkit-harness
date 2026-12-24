# Generative Victorian box

*Pittosporum undulatum*, as it grows on San Francisco streets. Each seed grows
an editable Blender scene: a tree in a 3 ft sidewalk cutout beside a curb.
The seed sets the tree's size, stem and limb structure, crown shape, pruning
history and fruit load. The leaves, capsules and bark stay the same across
the species.

## How it grows

- **Size from the city's own trees.** The trunk diameter is drawn from the
  DBH distribution of the 5,579 Victorian box in the San Francisco Street
  Tree List (percentiles 10/25/50/75/90: 3/6/9/12/16 in), between the 15th
  and 97th percentile. Height and crown width follow from it: the crown is
  about 20 to 27 times as wide as the trunk, so a young tree has a young
  crown.
- **Sympodial forking (Leeuwenberg's model).** Every shoot of this species
  ends in a flower cluster and a whorl of leaves, and growth carries on from
  two to four buds below it. The generator first spreads leaf-lump targets
  over the crown shell, then grows from the stem by repeatedly splitting
  the remaining targets among two to four new shoots. Each shoot bends
  towards its group. The last two or three flushes form a fan of short
  shoots ending in leaf rosettes, with older whorls lower down.
- **Wood radii by the pipe model.** At every fork r^e of the parent equals
  the sum over its children. The clear stem also tapers about 9% per metre
  up to the fork. The exponent is solved per tree so the stem matches its
  DBH at 1.37 m.
- **Crown.** The crown is an irregular, billowing dome: broad bulges, deep
  bays between them, and sometimes a vigorous shoot standing above it. It
  is lopsided and sits over the trunk's lean. Its underside is an inverted
  bowl kept open over the stem, so the sinuous scaffold limbs show, and the
  crown may be cut flat on the building side. Leaf lumps are spaced so the
  leaf area index comes out at about 5 to 7, a dense outer layer with gaps.
- **Clearance.** Public Works keeps the crown 8 ft (2.44 m) above the
  sidewalk and parking lane and 14 ft (4.27 m) above the travel lane, which
  starts 2.4 m out from the curb. The crown base is drawn per seed from
  8 ft up and the outer sprays hang down to the line. Wood lower than that
  stands only inside the tree well's column round the stem; anything else
  below the line is pruned back, with whatever grew beyond the cut.
- **Habit.** The stem carries callused pruning cuts. Most trees lean a few degrees, some up to 14, and
  the stem wanders. About a quarter fork low into two or three stems, and
  about one in eight is a shrubby tree of three or four stems from below a
  metre. Below a fork lower than 1.37 m, the DBH is measured just under the
  fork.
- **Fused wood.** Branches thicker than about three voxels become one
  surface: spheres along the skeleton become a signed distance field, the
  forks are filleted, and the field is meshed. Smooth grey bark shows every
  seam, so the limbs grow out of each other instead of intersecting.
  Thinner shoots are tubes rooted inside their parent.
- **Foliage.** Twenty-two rosette prototypes are instanced on the shoot
  tips. The current whorls hold 7 to 12 loosely set leaves, and older
  whorls are sparser. Some prototypes carry a winter cluster of 6 to 15
  orange capsules, a few of them split to show the sticky red seeds. A few
  carry new yellow-green leaves. Each leaf is an elliptic to narrowly
  obovate blade on a petiole, widest above the middle, with a wedge base,
  an acute tip and a margin crimped in waves of several millimetres.

## Materials

All textures are procedural. The bark is a cool pale grey, smooth to
finely warty, with lenticels and only a faint crazing. Its colour is
mottled, with dark crotch seams, lichen and algae, and shallow fissures at
the bases of the oldest trunks only.
Young shoots run olive to brown. The leaves are a bright, slightly yellow
mid-green, glossy above, with a waxy
coat, and paler beneath. They have a pale midrib and faint veins, show
translucency in sun, and an old leaf occasionally turns yellow. The scene
also includes concrete with scoring joints, tree-well soil, leaf litter and
asphalt.

## Run

Use Python 3.13 with bpy 5.2.4 and NumPy 2.5.5, the environment from the
Monterey cypress study. Modular Tree is not used. Blender runs as a separate
offline tool. From this folder, with the variables below set (source the
checkout's `paths.local.sh`), run the following. The output directory must
be new.

```sh
"$WK_PYTHON" -B -m unittest
node ../../tools/machine-lock.mjs run --name=victorian-box --budget-min=<minutes> -- "$WK_PYTHON" -B -u render.py 7 "$WK_SCRATCH/trees/victorian-box/seed-7" --views front trunk foliage --width 1400 --samples 96
node ../../tools/machine-lock.mjs run --name=victorian-box --budget-min=<minutes> -- "$WK_PYTHON" -B -u lineup.py "$WK_SCRATCH/trees/victorian-box/lineup.jpg" --seeds 1 2 3 4 5 6 7 8 9 10
```

Change 7 to any nonnegative integer to reproduce that seed. Omit `--views`
to save without rendering. Rendering uses Cycles on the Metal GPU, and
`--device CPU` uses four CPU threads.

- VictorianBox.blend holds the editable scene, with the seed stored on the
  scene as `victorian_box_seed`. The wood is in "Fused wood" and "Shoots",
  and the foliage in "Leaf rosettes", whose geometry-nodes modifier
  instances the "Rosette prototypes" collection. Keep the foliage
  instanced: a mature tree has 20,000 to 45,000 rosettes.
- tree.json records the size and the structure counts.

For a review round, `dev/review.sh r2` renders seeds 1 to 10 (one machine
lock take each) and the lineup, then builds the sheets; `dev/compare.sh r2`
sets them beside reference photos kept in scratch. The scripts read these
variables and stop if one is missing:

- `WK_PYTHON`: the Python above, with bpy and NumPy.
- `WK_LABEL_FONT`: a .ttf file for the sheet labels.
- `WK_SCRATCH`: scratch outside the repository; renders, sheets and photos
  go in `$WK_SCRATCH/trees/victorian-box/`.
- `WK_MACHINE_LOCK`: the machine lock file that `tools/machine-lock.mjs` takes.

## Review

Each review round renders seeds 1 to 10 in order, with no picking: the front
view of every tree, then all ten at one scale beside a 1.75 m figure.

The sheets here are from round 2, the current code. The machine was
contended when the study was closed, so the round-2 seed sheet shows the
seeds that rendered: 1 and 3 to 8. Seed 2's take failed on a GPU watchdog
error and seeds 9 and 10 were not rendered. The lineup shows all ten.

![Round 2: seeds 1 and 3 to 8](seeds.jpg)
![Round 2: seeds 1 to 10 at one scale, with a 1.75 m figure](lineup.jpg)

Since round 1: the crown is lighter (leaf area index about 5 to 7, down
from 15 to 36) and brighter, with bays, an open underside and no flat top;
the crown is tied to the trunk size; trees lean, wander, are lopsided, and
some fork low or grow as shrubby multi-stem trees; leaves are obovate with
wavy margins in looser whorls; bark ownership no longer bands the trunk;
a low fork no longer swells the base; and the 8 ft and 14 ft clearance is
kept.

### Known gaps

From the round-1 botanist review, not fixed:

- The crown is still darker than in photographs: the median luminance of
  green pixels is about 0.2 in the renders against about 0.33 in the
  references.
- No flowering season: the creamy, scented spring flower clusters at the
  shoot tips are not modelled; the seed only sets a winter capsule load.
- Some limbs show a thin ring just above a fork, visible in close trunk
  views. The cause is not found; an attempt to offset codominant children
  made it worse and was reverted.
- The DBH draw was checked against the city's quantiles and left as it is;
  four of ten review seeds above the 80th percentile is within chance.
- Round 2 has not had a botanist's review.

## The city's trees

Victorian box is one of the ten most common street trees in San Francisco.
In the city inventory most of them stand in 3 ft sidewalk cutouts on the
curb side and are maintained by Public Works. That maintenance shows in
their form: a single stem cleared to about 2 m over the walk, three to six
ascending limbs, and a dense, lumpy dome. The foliage reaches down to the
crown base. Some trees are cut back flat where they meet a house front.

## Photographic references

These photographs are references only. Nothing from them is in the
generator or its textures.

- [SelecTree species page](https://selectree.calpoly.edu/tree-detail/pittosporum-undulatum), Cal Poly Urban Forest Ecosystems Institute. It has a San Francisco street tree, a multi-stemmed garden tree, a mature tree, bark, foliage, flowers, winter capsules and a hedge.
- [Stanford trees: *Pittosporum undulatum*](https://trees.stanford.edu/ENCYC/PITTund.htm). Campus specimens, with a leaf and fruit drawing.
- [Cal-IPC plant profile](https://www.cal-ipc.org/plants/profile/pittosporum-undulatum-profile/). Growth habit, leaves and fruit, and its spread in coastal California.
- Wikimedia Commons, [category *Pittosporum undulatum*](https://commons.wikimedia.org/wiki/Category:Pittosporum_undulatum):
  - [SF25080-01](https://commons.wikimedia.org/wiki/File:Pittosporum-undulatum-SF25080-01.jpg), [-02](https://commons.wikimedia.org/wiki/File:Pittosporum-undulatum-SF25080-02.jpg), [-03](https://commons.wikimedia.org/wiki/File:Pittosporum-undulatum-SF25080-03.jpg) and [-04](https://commons.wikimedia.org/wiki/File:Pittosporum-undulatum-SF25080-04.jpg): whorls, capsules and seeds
  - [habit](https://commons.wikimedia.org/wiki/File:Pittosporum_undulatum_(habit).jpg)
  - [Hanbury Gardens](https://commons.wikimedia.org/wiki/File:Pittosporum_undulatum_(Hanbury_Gardens).jpg)
  - [Starr 120319-3959, flowering habit](https://commons.wikimedia.org/wiki/File:Starr-120319-3959-Pittosporum_undulatum-flowering_habit-Lower_Kimo_Kula-Maui_(25111730556).jpg)
  - [Starr 120305-3537, flowers, leaves and fruit](https://commons.wikimedia.org/wiki/File:Starr-120305-3537-Pittosporum_undulatum-flowers_leaves_fruit-Kula-Maui_(24841776620).jpg)
  - Starr 050216 [4047](https://commons.wikimedia.org/wiki/File:Starr_050216-4047_Pittosporum_undulatum.jpg), [4054](https://commons.wikimedia.org/wiki/File:Starr_050216-4054_Pittosporum_undulatum.jpg), [4058](https://commons.wikimedia.org/wiki/File:Starr_050216-4058_Pittosporum_undulatum.jpg) and [4064](https://commons.wikimedia.org/wiki/File:Starr_050216-4064_Pittosporum_undulatum.jpg): stems, bark and crowns
  - [bracket fungus on a branch](https://commons.wikimedia.org/wiki/File:Phaeotrametes_decipiens_on_Pittosporum_undulatum.JPG): bark texture
  - [Botanic Gardens, about 1925](https://commons.wikimedia.org/wiki/File:Pittosporum_Undulatum,_Botanic_Gardens(GN12418).jpg): an old open-grown tree
  - [fruits](https://commons.wikimedia.org/wiki/File:Pittosporum_undulatum_(Fruits).jpg)
- iNaturalist research-grade observations from the Bay Area:
  - in San Francisco: [76915429](https://www.inaturalist.org/observations/76915429), [261509250](https://www.inaturalist.org/observations/261509250), [383451628](https://www.inaturalist.org/observations/383451628), [15436159](https://www.inaturalist.org/observations/15436159), [369040267](https://www.inaturalist.org/observations/369040267) and [144424129](https://www.inaturalist.org/observations/144424129)
  - elsewhere in the Bay Area: [337044231](https://www.inaturalist.org/observations/337044231) (crown with split capsules), [35797388](https://www.inaturalist.org/observations/35797388) (capsule clusters), [369871875](https://www.inaturalist.org/observations/369871875) (limbs under the canopy) and [262745422](https://www.inaturalist.org/observations/262745422) (new growth)
