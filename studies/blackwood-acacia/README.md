# Generative blackwood acacia

Blackwood acacia (*Acacia melanoxylon*) as it grows on San Francisco
streets: a dense, closed, coarsely lumpy crown of dull olive green on a
crown-raised trunk in a sidewalk cutout. Each seed grows an editable Blender scene with its own structure;
bark, phyllodes and pods stay consistent across specimens.

## How a seed grows

`structure.py` (NumPy only) draws the specimen:

- **Size.** Trunk diameter comes from the city inventory's distribution for
  the species (2,789 trees; p10/p50/p90 of 5/13/24 in). Consecutive seeds step
  through that distribution on a golden-ratio sequence, so any ten seeds hold
  young, middle-aged and old trees. Height, spread and crown base follow from
  it with noise.
- **Habit.** Saplings, under 6.5 in, are one straight leader in a
  continuous narrow pyramid of many short laterals, every twig and the
  leader itself in leaf up to one pointed tip, coming down to the clearance
  line on every side. Below it the stem keeps a few short temporary shoots
  cut back to a few buds, as San Francisco lets young street trees do.
  Trees under about 4 in are still staked with two posts and rubber ties.
  Up to the 30th size percentile the tree keeps its single leader but
  opens and broadens with size, with ascending laterals, a visible stem and
  loose, layered sprays. Older trees break into two to five sinuous
  ascending limbs: an upright oval, a rounded flat-topped crown about three
  quarters as wide as it is tall, or (rarely, on big trees) a wider
  spreading one. The form walks its own low-discrepancy sequence, so any
  ten seeds hold several. Crowns are lopsided, and about one tree in three
  leans for light. The trunk flares at the ground and tapers above breast
  height; big trunks get wider wells and lift the sidewalk slab beside them.
- **Street pruning.** San Francisco's clearance holds for leaves and wood:
  8 ft over the sidewalk and the parking lane, and 14 ft over the travel
  lane from 2.4 m out from the curb. Each shoot system keeps the highest
  floor it can reach across, and the tests measure every vertex of the
  instanced shoots. Wood over the soil cutout is exempt: some trees fork
  low into a codominant pair whose stems rise steeply over the cutout until
  they clear 8 ft; where the trunk leans too far for that, or more stems
  divide, the tree forks at the 8 ft line. Older trees are often raised
  further on the street side. Lower limbs leave cut stubs, sprouts below
  8 ft are removed, and some trees carry line clearance over the curb.
- **Crown wood.** Space colonisation fills a lumpy envelope with shallow
  bites taken out of its outline, from the scaffold; pipe-model radii are
  fitted to the inventory diameter, and all wood tapers alike above breast
  height. Live wood ends in foliage: limbs and twigs that lead to no shoot
  are cut away, so no bare pole runs past the leaves.
- **Foliage.** Blackwood carries its phyllodes in layered sprays along the
  ends of its branch systems, which build one continuous, irregular crown
  surface. Shoot systems start on the twigs of the outer crown and the
  crown top, spread outward along their twigs and are held near the
  horizontal (rising at the top). Smooth random fields at two scales thin
  them: tiers of foliage masses metres across with dark recesses between
  them where the limbs show, and smaller openings onto sky within each
  mass, with a few shoots further in for depth.
- **Extras.** Surface roots in the cutout, and on some trees epicormic sprouts
  on the trunk with the feathery bipinnate juvenile leaves.

`shoots.py` builds ten compact shoot-system prototypes (0.32-0.46 m long,
about 150-230 phyllodes each,
edge-on, sickle-curved, with parallel veins; clusters of flat, twisted
brown pods 7-13 cm long toward the tips of half of them, about half split
open with black seeds circled by their pink-red funicles) and two juvenile sprouts. `wood.py` turns branch chains into closed
tubes with a seamless bark coordinate, branch collars, root buttresses and
callused cut faces; at an even fork each stem is its own tube, starting at
the full girth below and slimming over half a metre, so the union shows no
sleeve or shoulder. `surface.py` holds the procedural materials: the bark
is grey-brown, smooth on saplings and on old trunks deeply fissured
lengthwise into long, hard, scaly grey ridges over darker grey-brown
furrows, broken into blocks by short cross-breaks; the phyllodes are a dull olive green. `model.py`
builds the scene; `stage.py` adds the sidewalk, light and a 1.75 m figure.

## Run

Use Python 3.13 with bpy 5.2.4 and NumPy 2.5.5 (the same environment as the
Monterey cypress study; Modular Tree is not used). Blender runs as a separate
offline tool. From this folder, with the repository machine lock configured:

```sh
. ../../paths.local.sh   # from paths.example.sh: WK_PYTHON, WK_SCRATCH, WK_MACHINE_LOCK, WK_LABEL_FONT
"$WK_PYTHON" -B -m unittest
dev/locked.sh blackwood-7 "$WK_PYTHON" -B -u render.py 7 "$WK_SCRATCH/blackwood-7" \
  --views front side trunk foliage lineup
```

Any nonnegative integer is a seed; the output directory must be new. Omit
`--views` to save the scene without rendering. Defaults are 1600 pixels wide
and 64 samples (Cycles, denoised, AgX with its base contrast look,
exposure +0.15).

- `blackwood.blend` is the editable scene; the seed is stored on the scene
  as `blackwood_seed`. Wood is three meshes (trunk and roots, limbs, crown
  wood); foliage is instanced from the hidden prototypes. Keep it instanced.
- `tree.json` records the drawn traits: diameter, height, spread, habit,
  leaders, lean, line-clearance trim, staking, sprays, temporary shoots.
- `lineup` uses one fixed camera for every seed, so lineups share a scale.
- `foliage` looks at a mass on the crown's edge, lit from the side, from
  just outside it at its own height.

`dev/` holds the working scripts for review rounds: `locked.sh NAME CMD…`
checks free disk and runs a command under the machine lock; `batch.sh RUN_DIR
WIDTH SAMPLES "VIEWS" SEED…` renders several seeds into `RUN_DIR/seed-N`;
`sheets.sh RUN_DIR` makes contact sheets; `barktest.py OUT.jpg` renders the
bark alone. They read these environment variables and stop if one is unset:

- `WK_PYTHON`: the Python with bpy and NumPy (`batch.sh`).
- `WK_SCRATCH`: the scratch folder; `locked.sh` refuses to start with under
  8 GB free on its volume.
- `WK_MACHINE_LOCK`: the machine's one lock file (`locked.sh`).
- `WK_LABEL_FONT`: a .ttf font for the sheet labels (`sheets.sh`).

```sh
dev/locked.sh blackwood-r2 dev/batch.sh "$WK_SCRATCH/trees/blackwood-acacia/runs/r2" \
  1600 64 "front trunk foliage lineup" 1 2 3 4 5
dev/sheets.sh "$WK_SCRATCH/trees/blackwood-acacia/runs/r2"
```

## Images

`seeds.jpg` (seeds 1-10, front) and `lineup.jpg` (one shared camera) show
review round 6, rendered from the code in this folder.

## Known gaps

From the last review, not fixed:

- Seed 3 shows a pale, straight limb across its shaded interior: interior
  limbs run about 3 m unbranched and evenly thick, where they should be
  sinuous, taper, branch and read dark.
- The brown pods are hard to see; only the red seed stalks read. The pods
  were lightened this round, but not checked in a close-up.
- Mature crowns were measured as hedge-like (0.88-0.92 of the upper hull
  filled). Round 6 adds metre-scale tiers and recesses; the hull fill was
  not measured again.
- Saplings (under 6.5 in) still share one cone recipe and may look alike.
- Seed 10 (8 in, an opening single-leader tree) reads thin and see-through
  in its upper crown next to the denser mature crowns.
- The tests measure every vertex of the adult shoot systems and all wood
  off the trunk; the juvenile leaves on epicormic sprouts (which start
  above 8 ft) are not measured vertex by vertex.

## Reference

Real photography is the artistic reference; none of it is copied into this
folder or the materials. `REFERENCES.md` lists the photographs used: San
Francisco street trees in Street View, San Francisco observations on
iNaturalist, and close-ups of the species on Wikimedia Commons.
