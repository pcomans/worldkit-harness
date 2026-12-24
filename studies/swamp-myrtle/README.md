# Generative swamp myrtle (Tristaniopsis laurina)

Each seed grows an editable Blender scene of one swamp myrtle (water gum) as it
stands on a San Francisco sidewalk. It is one of the ten most common street
trees in the city's Street Tree List, about 7,500 trees counting the cultivar
'Elegant'.

The seed decides the specimen. Its trunk diameter at breast height is drawn
from the inventory's distribution (median 4 in, 90th percentile 9 in) unless
`--dbh` sets it, and height and crown spread follow from it. The seed also
picks a habit: a central leader with ascending scaffold limbs, a fork into two
to four co-dominant stems at the crown base, or a low multi-stemmed tree.
Young, staked nursery trees keep a single leader; established trees fork or
turn multi-stemmed more often the older they get. It
shapes a lumpy, rounded crown envelope, grows the scaffold limbs into it and
fills it with fine branching by space colonisation. Bark, leaves and shoots stay
the same across specimens; a per-tree tint moves the foliage between deep green
and a fresher mid-green, as street trees differ.

## What the model follows

- Street clearance on the real street geometry: no wood or leaf lower than
  the city's 8 ft (2.44 m) over the sidewalk and the parking lane, or 14 ft
  (4.27 m) over the travel lane beyond it, checked on every spray's full
  reach; trunks and stems below 8 ft stand within about half a metre of the
  tree's foot. The crown comes down to that line, so an established crown is
  more than half the tree's height, with its outer sprays hanging to the
  drip line; over the parking lane its underside slopes up to the travel
  lane's clearance. A young tree carries a round head (about 26–36 times its
  trunk diameter across) on a straight, staked stem, with only a few short
  temporary shoots below 8 ft, as the city's young tree care allows.
- A clear, slender, tapering trunk that flares into
  short surface roots in a mulched tree well, with healed pruning wounds, and
  often a slight lean or sweep toward the street. Young trees (under about
  3.7 in DBH) stand between two wooden nursery stakes, tied with rubber straps.
  Old wounds close as upright, eye-shaped calluses.
- Street pruning: many specimens have a crown face cut back on the building
  side; cuts are ragged rather than sheared. Co-dominant stems swell out of one trunk at the
  union rather than meeting in a crease.
- Smooth bark, cream-buff to grey-tan with a granular surface, its outer
  layer peeling in patches with crisp, scalloped edges that expose tan,
  cinnamon and red-brown bark, with grey-tan patches about to shed, dark pits
  and dark callus spots; young stems are nearly unmarked. Thick old trunks
  turn scaly low down: weathered plates with curled edges. Limbs stay pale;
  only the thinnest twigs are brown to reddish.
- Pale, sinuous, ascending limbs, and a dense, rounded to upright-oval crown
  of billowing lobes, its sprays bunched into tufts with dark, recessed gaps
  between them, over a sparse interior whose bare twigs have died back. A second growth pass sends short shoots into any gap in the shell.
  Branchlets kink at every flush. Sprays at the edge and under the crown hang
  down. Shoot sites are thinned to a leaf area index of 4.5–7 over the
  crown's footprint, that of an open-grown broadleaf tree.
- Shoots in flushes: each ends in a crowded, nearly whorled star of narrowly
  oblanceolate, glossy, deep green leaves (about 7–9 cm long, under 2 cm wide,
  pointed), widest above the middle, and the next flushes break below it. On
  the crown's flanks the leaves turn their upper sides outward, to the
  light. Undersides are paler, greyish green, finely hairy and matte, with a
  pale midrib; outer sprays carry bronze new growth; a few old leaves turn
  yellow, orange or red.

## Running

Use Python 3.13 with bpy 5.2.4 and NumPy 2.5.5 (the same environment as the
Monterey cypress study; Modular Tree is not needed). Blender runs as a separate
offline tool. From this folder, after sourcing `paths.local.sh`:

```sh
"$WK_PYTHON" -B -m unittest test_skeleton
node ../../tools/machine-lock.mjs run --name=swamp-myrtle --budget-min=<minutes> -- \
  "$WK_PYTHON" -B -u render.py 7 "$WK_SCRATCH/swamp-myrtle-7" --views front side trunk bark foliage
```

Change 7 to any nonnegative integer and choose a new directory. `--bloom 0.5`
adds the small yellow summer flower cymes (0 is none, 1 is full bloom). Omit `--views`
to save without rendering. `--dbh 0.15` fixes the trunk diameter in metres,
for example to match an inventory record. `--gpu` renders on Metal, CUDA or
OptiX when present. `lineup.py out.jpg --seeds 1 2 3` grows several seeds side
by side at one scale beside a 1.75 m figure.

- `SwampMyrtle.blend` is the editable scene. The tree is in the collection
  *Swamp myrtle*: the fused trunk and limbs (*Wood*), the thin branches
  (*Branches*) and the shoot sites (*Shoot sites*), which instance the twelve
  leafy shoot prototypes kept in the hidden collection *Shoot prototypes*. Keep
  the foliage instanced. The street is in *Street*. The seed is stored on the
  scene as `myrtle_seed`, the leaf tint on the leaf material's *Crown tint*
  node.
- `tree.json` records the seed, trunk diameter, height, habit, crown, counts
  of nodes, branches, shoots and estimated leaves, and the bounds.

## Files

- `skeleton.py`: the woody skeleton, NumPy only. Inventory-driven size, habit,
  crown envelope, scaffold, space colonisation, pipe-model radii, roots, wounds
  and shoot sites.
- `shoots.py`: leaf and leafy-shoot prototypes, NumPy only.
- `model.py`: builds the Blender objects; fuses the thick wood with a voxel
  remesh so side limbs have collars and co-dominant stems grow out of their
  union without a knob.
- `surface.py`: procedural materials (bark, leaf, shoot, street).
- `render.py`, `lineup.py`: scenes, cameras and renders.
- `dev/`: review-round scripts. `round.sh <dir>` renders seeds 1-10 (five
  views each) and the lineup as three short machine-lock takes, then
  `sheets.sh` builds one contact sheet per view; `compare.sh` sets renders
  beside reference photos kept outside the repository. Source `paths.local.sh`
  first: it sets `WK_PYTHON`, `WK_LABEL_FONT`, `WK_SCRATCH` and
  `WK_MACHINE_LOCK`.

## Review

Seven rounds, each judged by an independent botanist and arborist reviewer
against photographs of San Francisco street trees and measured on the built
geometry. Round 7 was accepted as *Tristaniopsis laurina* street trees:
clearance holds on wood and leaves (2.50 to 2.71 m over the walk, 4.45 m over
the travel lane), established crowns are deep and fill down to the clearance
line, and the bark reads as mottled grey-brown with salmon patches. `seeds.jpg`
and `lineup.jpg` show round 7.

Known gaps:

- Young heads are flattened lollipops (1.3 to 1.6 times wider than deep);
  young SF trees are upright ovals about 22 to 28 times DBH across. Seeds 1
  and 3 trail wiry bare twigs under the head.
- Seed 2 has a collar step at about 1.5 m below the fork; seed 9's three stems
  braid and swell at 0.5 to 1.2 m.
- Every crown floor sits at the clearance minimum; real trees vary above it.
- Shed bark varies too much from seed to seed and comes as large soft bands,
  not small sharp flakes with dark pits.
- The sunlit crown is a little muted against sunlit photographs.

## References

Photographs used for study only; nothing from them is in this folder. Most are
iNaturalist observations of San Francisco street and park trees (casual grade,
as the trees are cultivated):

- https://www.inaturalist.org/observations/104043611
- https://www.inaturalist.org/observations/10573810
- https://www.inaturalist.org/observations/113120709
- https://www.inaturalist.org/observations/129196443
- https://www.inaturalist.org/observations/142029080
- https://www.inaturalist.org/observations/181290298
- https://www.inaturalist.org/observations/183752471
- https://www.inaturalist.org/observations/302463211
- https://www.inaturalist.org/observations/306144795
- https://www.inaturalist.org/observations/313250348
- https://www.inaturalist.org/observations/313766739
- https://www.inaturalist.org/observations/32302449
- https://www.inaturalist.org/observations/331097037
- https://www.inaturalist.org/observations/36172053
- https://www.inaturalist.org/observations/399938632
- https://www.inaturalist.org/observations/50073281
- https://www.inaturalist.org/observations/53797712
- https://www.inaturalist.org/observations/70178061
- https://www.inaturalist.org/observations/76372459
- https://www.inaturalist.org/observations/87945598
- https://www.inaturalist.org/observations/94282440
- https://www.inaturalist.org/observations/95183942

Habit and bark notes: Australian National Botanic Gardens (anbg.gov.au) species
notes, Cal Poly SelecTree (selectree.calpoly.edu) and the University of Florida
Environmental Horticulture fact sheet for 'Elegant'.

Clearance and young tree pruning follow San Francisco Public Works' guide:
https://sfpublicworks.org/sites/default/files/Pruning%20and%20Young%20Tree%20Care.pdf
