# Generative New Zealand Christmas tree

*Metrosideros excelsa* (pōhutukawa), as it grows on San Francisco streets:
about 7,000 trees in the city's Street Tree List, most of them in sidewalk
cutouts with a trunk 15-45 cm across.

Each seed grows an editable Blender scene: one tree standing in a square
cutout in a concrete sidewalk, road on the -Y side. The seed sets the size,
the form (single trunk, low fork or stems from the base), the lean toward
the road and the lumpy dome of the crown. The bark, leaf, shoot and flower
designs stay the same across specimens.

Sizes follow the city's trunk-diameter quantiles (3/6/11/14/18 in at
p10/25/50/75/90). Consecutive seeds step through those quantiles by the
golden ratio, so any run of ten seeds is a fair sample: two or three under
15 cm, about one over 46 cm. Trees under 10 cm (about a sixth of the city's)
are staked nursery standards with a clear stem and a small, dense crown.

How it grows (`growth.py`, NumPy only):

- The crown's spread follows the trunk: about 19.5 trunk diameters across,
  up to half again more on young trees (SF photos show 17-20 on mature
  ones). Height grows with the trunk as well.
- The crown is one closed mound with lobes, widest low down, filled at its
  surface with rounded foliage masses: the "cumulus" look of a pruned
  pōhutukawa, two thirds or more of the tree's height on trees of 20 cm
  and up. Its underside is the crews' flat cut at the city's clearances:
  8 ft over the sidewalk and the parking lane, 14 ft over the travel lane
  (from 2.4 m out from the curb). Shoots, aerial roots and wood all clear
  them; under them there is only wood standing over the 1.2 m cutout.
- Below the clearance the stems rise steeply inside the cutout: one trunk,
  two or three stems from a low fork (under 1.1 m, about a third of older
  trees), or two to four stems from the base (another third). The trunk
  leans inside the cutout; the crown carries the rest of a lean of up to
  20 degrees toward the road. From about 8 ft three to five thick scaffold
  limbs spread, crooked at every growth unit, often with a central leader.
  Then each limb forks again and again, each fork turned about a quarter
  turn from the last (leaves and shoots are opposite and decussate), with
  no fixed handedness. Where the crown is left with a gap, a shoot from the
  nearest wood grows into it, and the inner limbs keep short twiggy
  branchlets, so no sky shows through the middle.
- Every branch keeps the heading it set out on: the shoots that carry it
  on stay within 45 degrees of it, and none heads back in over the trunk.
  So no branch ends heading the opposite way from how it started (no
  hooks, coils or loops). Upper shoots turn up to the light; long low limbs
  bow outward and down, their shoots still upright. Internodes shorten
  toward the periphery. A branch stops at the crown surface or where the
  crown is already crowded.
- Radii follow the pipe model with the exponent fitted so that the trunk
  diameter, measured at breast height (or below a lower fork; several stems
  as one of equal cross-section), equals the drawn one. The leading shoot
  carries each axis on; thickness changes smoothly along it, the stems
  taper up to the fork, the trunk flares by about half again into the
  cutout and runs out in buttresses and surface roots, and codominant forks
  swell into a union. Twigs taper with their distance to the farthest tip.
- Shoot clusters (`shoot.py`) go on the twig ends, turned out of their own
  foliage mass and fuller on its sunny side. Each cluster forks two or three
  times and every final shoot ends in a rosette of 4-6 leaf pairs crowding
  toward the tip, the youngest pair small, upright and felted.
- Older trees (trunks over about 20 cm) often carry brooms of aerial roots
  under the trunk and low limbs: bundles of fibrous strands fanning out as
  they hang, trimmed to the clearance over whatever they hang over.

`tree.json` records what was grown, measured on the skeleton: trunk
diameter and where it was taken, the fork height (the lowest junction where
a limb a quarter as thick as the trunk leaves it; 0 for stems from the
base), crown width, crown base and clearances.

Materials (`surface.py`) are original node networks: thick grey-brown
fibrous bark in long rounded stringy ridges that merge and split around
deep rusty-brown furrows, with rusty inner bark where strips have shed; the
ridges widen as the wood thickens, and the relief is real geometry (the
thick wood is diced to about a pixel at render time). Younger stems are
already finely fissured in the same colour. Leathery dark green leaves with a waxy sheen and a pale midrib,
thick near-white felt beneath; the youngest leaves felted on both faces,
and on shoots in fresh flush the next pair too, which gives the crown its
grey-silver cast. Felted shoots; rust-brown aerial roots with red growing
tips; crimson stamen brushes for the summer bloom.

## Run

Python 3.13 with bpy 5.2.4 and NumPy 2.5.5 (no Modular Tree needed). Blender
runs as a separate offline tool. Source the main checkout's `paths.local.sh`
(it sets `WK_PYTHON`, `WK_SCRATCH`, `WK_MACHINE_LOCK` and `WK_LABEL_FONT`),
then from this folder:

```sh
"$WK_PYTHON" -B -m unittest test_growth
node ../../tools/machine-lock.mjs run --name=nzxmas --budget-min=<minutes> -- \
  "$WK_PYTHON" -B -u render.py 7 "$WK_SCRATCH/nzxmas-7" --views front side bare trunk bark foliage scale
```

A review round renders seeds 1-10 into
`$WK_SCRATCH/trees/new-zealand-christmas-tree/runs/TAG`, in lock takes of
three seeds, then makes the sheets:

```sh
dev/review.sh TAG          # or dev/round.sh TAG "4 5 6" for one take
dev/sheets.sh TAG          # whole-tree, bare, trunk, bark, foliage sheets and the lineup
dev/compare.sh TAG         # beside reference photos kept in scratch (not in the repo)
"$WK_PYTHON" -B dev/metrics.py 1 2 3   # crown width per trunk diameter, crown base,
                                       # fork height, reversing branches, flare
"$WK_PYTHON" -B dev/crowncheck.py 1 10 # crown share of height, see-through gaps
"$WK_PYTHON" -B dev/clearcheck.py 1 10 # clearance by zone: wood, shoots, roots
```

The output directory must be new. Any nonnegative seed works. `--bloom 0.8`
puts the tree in its May-July flowering (default 0: the rest of the year).
`--width` (1600) and `--samples` (64) set the render size and quality; the
review sheets used `--width 960 --samples 32`.

- `NZChristmasTree.blend`: the editable scene, seed stored on the scene as
  `nzxmas_seed`. Collections: tree wood, tree foliage (instanced shoot
  clusters; keep them instanced), aerial roots (hair curves), sidewalk,
  scale figure (hidden except in the scale view).
- `tree.json`: seed, form, trunk diameter, height, crown width, fork height,
  lean, clearance, node, tip, shoot-cluster and aerial-root counts, bounds.
- Views: `front` and `side` (whole tree), `bare` (front without foliage),
  `trunk`, `bark` (the trunk at chest height, close), `foliage` (a sunlit
  outer shoot, from outside the crown), and
  `scale` (orthographic, 17 m tall frame for every seed, with a 1.75 m
  figure) for lineups at one scale.

## Sheets

`seeds.jpg` (seeds 1-10, front view) and `lineup.jpg` (all ten at one scale
with a 1.75 m figure) show review round r5, rendered from this code at
`--width 960 --samples 32`. Nothing in the generator has changed since.

## Known gaps

From the last review, not yet fixed:

- Height: crowns are too tall for their width. SF trees run about 2 times
  as tall as wide when staked, 1.4-1.7 at 10-20 cm trunk diameter, falling
  to about 1 at 40 cm and over; here many seeds are 1.3-2.3. The height
  should follow the crown width, and the crown-share test should become a
  height-over-width band.
- Envelope: every seed is the same egg, widest low (14-26% of the crown
  depth) with a pointed top. It should be an oblate dome, widest about
  halfway, still three quarters as wide at 80% of the depth, with a flat,
  full top; small staked trees may stay ovoid. It needs a profile test.
- Foliage masses: clumps are 0.4-0.8 m cauliflower lumps; they should be
  fewer, larger (0.15-0.25 of crown width) and smoother.
- Leaves: too light and yellow-green (hue about 95 degrees against 150-160
  in photos), too matte, too much felted sheen; the felted second pair
  should be mostly on the spring flush.
- Limbs: too many dense upright whips; photos show 3-5 long sinuous limbs
  from below.
- Multi-stem seeds (1, 9) have parallel straight stems.
- Young stems (seeds 5, 10) are too fissured.
- Aerial-root brooms hang as blocky columns mid-crown (seed 4).
- `tree.json` `crown_base_m` is the 10th percentile of the walk-side
  shoots, not the lowest.
- The bloom render (`--bloom 0.8`) was not re-rendered with the latest
  round.

## References

Photographs of San Francisco specimens on iNaturalist were the artistic
reference. None is copied, traced or sampled into the generator or its
textures.

- https://www.inaturalist.org/observations/30779700: mature tree beside a lawn: short trunk, many ascending limbs, cumulus crown
- https://www.inaturalist.org/observations/36205618: broad dome on a short trunk; aerial-root tufts; buds and flowers
- https://www.inaturalist.org/observations/293854988: street tree with a leaning trunk and a dense lumpy crown over a wall
- https://www.inaturalist.org/observations/15212716: sidewalk-cutout street tree, single trunk, crown raised over cars
- https://www.inaturalist.org/observations/137947397: street row on Arguello Blvd; leaf undersides; trunk base with an old pruning wound
- https://www.inaturalist.org/observations/173900: street tree with a person for scale
- https://www.inaturalist.org/observations/135609264: young street tree: open fork structure, crown not yet closed
- https://www.inaturalist.org/observations/29259870: median tree: fluted, buttressed trunk under a wide crown
- https://www.inaturalist.org/observations/21576150: large rounded crown in bloom
- https://www.inaturalist.org/observations/132518507: large specimen: sinuous limbs, aerial roots
- https://www.inaturalist.org/observations/351882711: street trees in front of a building, 2026
- https://www.inaturalist.org/observations/148719891: leaning young street tree over a parking lot
- https://www.inaturalist.org/observations/26781462: bark close-up: furrows, plates, rusty inner bark; flowering crown
- https://www.inaturalist.org/observations/14738105: trunk bark close-up; leaves
- https://www.inaturalist.org/observations/13843781: leaves and flowers close-up
- https://www.inaturalist.org/observations/35870531: leaves, felted buds, seed capsules, shrubby crown
- https://www.inaturalist.org/observations/13750219: curtain of aerial roots under a limb
- https://www.inaturalist.org/observations/233822363: aerial roots with red tips, Golden Gate Park
- https://www.inaturalist.org/observations/12678999: red aerial roots on a trunk
- https://www.inaturalist.org/observations/289687702: 17th St street trees, crown from below
- https://www.inaturalist.org/observations/328837790: multi-stem trunk structure
- https://www.inaturalist.org/observations/122088413: Leavenworth St street trees: trunks and crown
