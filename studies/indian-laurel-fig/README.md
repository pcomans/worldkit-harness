# Generative Indian laurel fig

*Ficus microcarpa nitida* ('Green Gem', also listed as *Ficus retusa nitida*
and *Ficus microcarpa*), as it grows on San Francisco sidewalks: one of the
ten most common street trees in the city's Street Tree List, about 6,600
trees. Each seed grows an editable Blender scene with its own specimen. Bark,
leaves and shoots stay the same across the species; size, crown, pruning
and branching change with the seed.

## What a seed decides

- **Size** from the city's inventory: trunk diameter at breast height is
  drawn from the species' quantiles there (p10/25/50/75/90 = 5, 9, 13, 16,
  19 in), down to young trees of under 3 in. Height, crown width and how
  fluted the trunk is follow from it.
- **Habit**: trees under 6 in are young nursery trees: a staked, straight
  single stem clear to head height and a small tidy crown. Larger trees are
  standard (one trunk forking at 1.3-2.2 m), multi-stemmed (two or three
  stems from below 0.8 m) or, when older, lifted: the crown raised 2-3.5 m
  above the fork on long candelabra limbs.
- **Pruning**: a sheared crown envelope, either a dome (the mushroom
  shape), flat-topped with vertical sides, or a looser lumpy crown that has
  gone longer between cuts. The underside is lifted for sidewalk clearance,
  higher over the roadway (toward -Y), and some crowns are cut flat on the
  building side (toward +Y).
- **Structure**: the envelope's outer shell is filled with leafy sprays.
  The skeleton grows from the trunk by dividing those sprays between forks:
  scaffolds split the crown into unequal wedges (three to five
  codominants of different sizes on a standard tree), and every limb after
  that runs a stretch set by the size of the crown patch it feeds and its
  own random reach, so forks are irregularly spaced. Then it forks, throws
  a lateral toward the nearest part of the crown, or, near the clipped
  surface, swells into a knuckle with several shoots. Each crown draws its
  own taste for laterals, three-way splits and fork angles. Groups are
  spatially compact, so the last twigs are short, and thin limbs throw a
  short leafy side twig every 0.2-0.5 m. Limbs run long and fairly
  straight with at most one slow sway; no bend is tighter than about twice
  the limb's diameter, so changes of direction read as kinks at forks. Radii follow a pipe model
  whose exponent is fitted per tree, so a one-spray twig is about 8 mm
  across on any tree while the trunk keeps its inventory diameter. Thin
  wood carries leafy shoots along its length as well as at its tips.
  Older trees have pruning stubs with a sunken face inside a woundwood rim
  (some resprouted), epicormic sprouts on the trunk, and occasionally small
  tufts of aerial roots.
- **Trunk**: the scaffold limbs run down the trunk as fused stems and leave
  it at staggered heights, so older trunks are lobed and fluted and the
  unions are tight V's; a buttressed flare spreads into the basin, and
  roots stop at the curb.

## Method

- `form.py` (NumPy only) grows the skeleton, envelope and spray sites.
- `wood.py` meshes the wood. Thick wood is one signed distance field of
  round cones: a hard union along each branch and a small smooth union
  between branches, so unions stay tight; marching cubes turns it into a
  mesh. Twigs are swept tubes. Every vertex carries bark coordinates across
  and along its branch; where stems run fused inside the trunk they share
  the trunk's coordinates, so the bark runs on across the lobes.
- `leaf.py` builds twelve spray prototypes: alternate leaves in a near-2/5
  spiral, elliptic blades widest near the middle (5-8 cm, length 1.9-2.4
  times the width) tapering to an acute, short-acuminate tip, folded and
  arched, stipule sheaths, and
  6-10 mm figs in pairs.
- `surface.py` holds the procedural materials (no image textures): pale
  warm mid-grey bark with pale raised lenticels across the grain in loose
  horizontal rows, fine creases, paler and darker patches, small scaly
  tan-brown rough patches low on old trunks (never a network of cracks),
  folds in the
  forks, soil splash, grey wood from about a centimetre across with
  olive-tan only on the thinnest twigs; glossy yellow-green leaves, paler
  beneath, with lime new growth in patches; a sidewalk with a tree basin;
  nursery stakes and ties.
- `model.py` assembles the scene; sprays stay instanced.
- `render.py` grows, saves and renders one seed.

## Run

Use Python 3.13 with bpy 5.2.4 and NumPy 2.5.5, plus SciPy and
scikit-image (marching cubes); Pillow for `sheet.py`. Blender runs as a
separate offline tool. From this folder, with the repository machine lock
configured:

```sh
python -B -m unittest test_form
node ../../tools/machine-lock.mjs run --name=fig --budget-min=<minutes> -- python -B -u render.py 7 "$WK_SCRATCH/fig-7" --width 1000 --samples 40 --gpu --views front side trunk bark foliage up lineup
```

Any nonnegative integer is a seed; the output directory must be new. Omit
`--views` to save the scene without rendering. `--gpu` renders with Metal
(about four minutes for all seven views at the settings above); without it
Cycles uses the CPU. A shared GPU can drop a render when the machine is
busy and then writes black frames; `render.py` checks each saved view and
renders the rest on the CPU after the first failure. Defaults: 1600 px
wide, 96 samples.

Review rounds use the helpers in `dev/`. `dev/batch.sh` renders several
seeds in one lock take from a snapshot of this folder (it needs
`WK_PYTHON`, `WK_SCRATCH` and `WK_MACHINE_LOCK`); `sheet.py` lays the
results out as a numbered grid and a lineup strip; `dev/compare.py` puts
renders beside reference photos, and that sheet stays in scratch.

Environment, usually set by sourcing the checkout's `paths.local.sh`:

- `WK_PYTHON`: a Python 3.13 with bpy as a module (and NumPy).
- `WK_SCRATCH`: scratch root; renders go under it, and extra packages are
  read from `$WK_SCRATCH/trees/indian-laurel-fig/pylib`.
- `WK_MACHINE_LOCK`: the shared machine lock that heavy renders wait on.
- `WK_LABEL_FONT`: path to a .ttf font for the labels on review sheets.

```sh
dev/batch.sh r3a "$WK_SCRATCH/trees/indian-laurel-fig/renders/r3" "1 2 3 4 5" --width 1000 --samples 40 --gpu --views front side trunk bark foliage up lineup
```

- `Fig.blend`: the editable scene, seed stored on the scene as `fig_seed`.
  Collections: Wood (trunk and limbs, twigs), Crown (instanced sprays,
  inner shoots and sprouts), Street (with stakes on young trees), and the
  hidden prototype collections. Keep the sprays instanced.
- `tree.json`: seed, habit, style, DBH, height, crown size, clearance, fork
  height, counts of sprays, inner shoots, branches, knuckles, stubs,
  sprouts and aerial tufts, and the fitted pipe exponent.
- Views: `front` and `side` whole tree from the street and along it,
  `trunk`, `bark` (close on the trunk at chest height), `foliage`, `up` (into the crown from the sidewalk), `lineup`
  (orthographic, 15 m frame, for comparing seeds at one scale). A 1.75 m
  figure stands beside the basin.

## Review

`seeds.jpg` shows seeds 1 to 10 in order, `lineup.jpg` the same seeds at
one scale, and `closeups.jpg` the limbs from below and the trunks of seeds
4, 5, 6 and 9. They were rendered from this code.

The generator went through six review rounds. Each round was judged by an
independent reviewer working as a botanist and urban arborist, who measured
the .blend files against the floras and the city's tree inventory (DBH
5/9/13/16/19 in at p10/25/50/75/90). The reviewer accepted round 5 as
*F. microcarpa* from both the whole tree and the close-ups, with two
defects to fix, corkscrew limbs on lifted trees and roots crossing the
curb; round 6 fixes both, with tests. Known gaps, left for later: the
epicormic sprout tufts on some trunks look pasted on, the crown interior is
a little dark against sunlit photos, and the multi-stem seed 1's stems all
leave at one height.

## Photographic references

Street trees photographed in San Francisco, from iNaturalist (cultivated
trees are graded casual there). They are reference only; nothing in this
folder is derived from them.

Crown and pruning
- [Union St, Jun 2022: sheared mushroom dome over a fan of pale limbs](https://www.inaturalist.org/observations/123540655)
- [Lower Pacific Heights, Jun 2023: wide domes, many upright limbs, lime new growth on top](https://www.inaturalist.org/observations/170039849)
- [Fisherman's Wharf, Dec 2019: flat-topped umbrellas on candelabra limbs](https://www.inaturalist.org/observations/66175324)
- [Waller St, Feb 2020: dense dome filling the sidewalk](https://www.inaturalist.org/observations/38849774)
- [San Francisco, Nov 2019: single trunk under a rounded, lumpy crown](https://www.inaturalist.org/observations/35983030)
- [Bemis St, Apr 2020: young tree, lollipop crown](https://www.inaturalist.org/observations/43231141)
- [Mission St, Jan 2024: boxy sheared crown against the facades](https://www.inaturalist.org/observations/197551909)
- [Dolores Park, Jul 2024: loose spreading crown](https://www.inaturalist.org/observations/227171443)

Branching
- [Waller St, Jan 2021: sinuous upright limbs, knuckles at old cuts](https://www.inaturalist.org/observations/68072525)
- [Fillmore St, Mar 2026: pale limbs rising in parallel](https://www.inaturalist.org/observations/346037908)
- [Drumm St, Jul 2024: fork with a small tuft of aerial roots](https://www.inaturalist.org/observations/228353630)
- [North Point St, Mar 2026: many-limbed vase under the crown](https://www.inaturalist.org/observations/342664111)

Bark and base
- [Mission Dolores, Apr 2020: pale bark, lenticels, weathered patch](https://www.inaturalist.org/observations/43011511)
- [Lombard St, Sep 2026: buttressed base in a sidewalk basin](https://www.inaturalist.org/observations/405456112)
- [16th St, Apr 2026: branch-shed scars and callus knobs](https://www.inaturalist.org/observations/348133350)

Leaves and figs
- [Stockton St, Dec 2025: leaves with paired axillary figs](https://www.inaturalist.org/observations/331245103)
- [20th St, Feb 2025: shoot, petioles, ripening figs](https://www.inaturalist.org/observations/263559484)
- [18th St, Aug 2024: elliptic glossy leaves with a short tip](https://www.inaturalist.org/observations/237933763)

Background: [SelecTree, Cal Poly](https://selectree.calpoly.edu/tree-detail/ficus-microcarpa-nitida);
[Wikimedia Commons, trunks of the species](https://commons.wikimedia.org/wiki/Category:Ficus_microcarpa_(trunks)).
