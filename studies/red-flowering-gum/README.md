# Generative red flowering gum

*Corymbia ficifolia* as it grows on San Francisco streets: 2,474 trees in the
city's street tree list, DBH percentiles 10/25/50/75/90 of 6/12/18/23/30 in.
Each seed grows an editable Blender scene of one street tree, from a slim
young tree still on its nursery stakes to an old one: a short, often leaning
bole, or several stems from a low fork, a fork into crooked scaffold limbs,
and a crown of foliage clumps over a bare interior, a broad dome, an upright
crown taller than wide, or a few big irregular clumps. Bark, leaves, flowers
and gumnuts are shared by the species; size, crown form, structure, lean,
stem count, bole and crown height, crown lobes, pruning, bloom and flower
colour come from the seed.
Size, form and bloom step through their ranges from seed to seed, so any ten
consecutive seeds span young and old trees and light and heavy bloom.

## How it grows

- `architecture.py` (NumPy only) draws the specimen's plan from the seed
  (a young tree upright, one from about 25 cm DBH as wide as tall or
  wider; its tree well drawn from the city's curb-side cutouts, which do
  not grow with the tree), builds a lobed crown envelope (an ellipsoid with cumulus lobes, sometimes
  cut back on the road or building side), scaled so the built crown,
  foliage included, keeps the planned spread and height, and raised over
  the sidewalk and the road to where the city last pruned it; lays out the
  bole and the stems of a low fork (straightened, sweep first, until
  their axes stand over the tree well up to the sidewalk's clearance; a
  stem ends under the crown it carries) and scaffold limbs (rising over
  the well until clear when they leave below it, and homing into the
  crown where they start outside it); and fills the crown by space colonisation toward
  points clustered in its outer shell. A growing shoot runs on with a
  turn of at most 15 degrees per step and leaves a fork at no more than
  50, and each chain follows the straighter of two near-equal children, so
  limbs curve instead of kinking. Radii follow the pipe model with the
  exponent solved so the trunk matches the specimen's DBH. The street's
  clearance holds for everything, wood included: 8 ft (2.44 m) over the
  sidewalk and the 2.4 m parking lane, 14 ft (4.27 m) over the travel lane
  beyond it, none behind the property line. Only wood whose axis stands
  over the tree well is exempt: the bole and stems, and the bases of
  limbs before they rise clear, whose bark may outgrow the well. Stems,
  scaffolds and shoots are trained up or left out where they would reach
  into it. It also places the
  sprays, gumnut clusters (on the underside of twigs) and epicormic
  sprouts, picks each one's prototype and turn, and checks the placed
  geometry itself against the clearance: a spray or sprout that reaches
  into it is turned up, then left out; a gumnut cluster is left out.
- `wood.py` sweeps every branch chain into a bark tube with a seamless
  straightened-branch coordinate, basal flare and buttresses (an old
  trunk's overrun its well), burls, a gentle flare where a branch clearly
  smaller than its parent leaves its surface (narrowing from there, no
  collar), smooth unions where a limb of nearly its parent's size leaves
  (it starts as wide as the parent there as swept and narrows into its
  own girth), an included-bark seam where codominant stems meet, and
  surface roots on established trees within the well. Where a limb
  leaves its parent it carries the parent's bark coordinate, read in the
  parent's frame, fading into its own past the parent's surface, so one
  bark runs across the union. Twigs taper to the shoots their sprays
  carry. No radius falls faster than 0.2 m per metre
  along a branch, and no tube bends tighter than 2.5 of its radii (its
  centreline is eased where it would). Every branch and root starts
  inside its parent, on its axis, with a closed end.
- `parts.py` builds the species prototypes from the botanical description
  (Euclid): broad-lanceolate discolorous leaves on petioles, leafy shoots,
  sprays of shoots, terminal corymbs of seven-flowered umbels with stamen
  mops, buds with opercula, and urceolate gumnuts on pedicels.
- `surface.py` holds the procedural materials: rough, fibrous bloodwood
  bark of short fibrous plates a few centimetres long, split by furrows
  and cross-checks into a coarse tessellated surface with lifting flakes,
  grey-brown, orange-brown where a flake has come away, with red kino,
  grading into finely rough red-brown twigs, with displacement out to the
  small branches; glossy, paler-below leaves with dense pinnate venation
  and bronze flush; stamens in the tree's colour; matte woody capsules,
  green-brown young and dark grey-brown old, most of them old; and the
  sidewalk.
- `model.py` assembles the scene; foliage, flowers and fruit stay instanced
  through Geometry Nodes. `stage.py` adds a sidewalk with a tree well, curb
  and road, litter, stakes and ties for a staked young tree, sky, sun, a
  1.75 m figure and cameras. The close-up cameras only take a view with
  nothing in front of the spray or gumnuts they frame.

## Run

Use Python 3.13 with bpy 5.2.4 and NumPy 2.5.5 (the environment of the
Monterey cypress study). Blender runs as a separate offline tool. The scripts
read these environment variables:

- `WK_PYTHON`: the Python interpreter that has bpy and NumPy installed.
- `WK_SCRATCH`: durable scratch outside the repository, for renders and scenes.
- `WK_MACHINE_LOCK`: the machine lock file for heavy jobs (`tools/machine-lock.mjs`).

From this folder:

```sh
"$WK_PYTHON" -B -m unittest test_architecture
node ../../tools/machine-lock.mjs run --name=gum --budget-min=<minutes> -- "$WK_PYTHON" -B -u render.py 7 "$WK_SCRATCH/gum-7" --views front trunk bark foliage fruit
```

`dev/batch.sh RUNDIR "1 2 3"` grows several seeds in turn (run it under the
lock), and `dev/sheets.sh RUNDIR` puts their views side by side.

The output directory must be new. Omit `--views` to save the scene without
rendering. Views: `front`, `side`, `trunk`, `bark`, `foliage`, `fruit` and
`lineup` (an orthographic frame of fixed 20 m size, so lineups from different
seeds share one scale). Rendering uses Cycles on the Metal GPU; `--cpu`
renders on four CPU threads instead.

- `red-flowering-gum.blend` is the editable scene, with the seed stored on the
  scene as `gum_seed`. The stamen colour is one RGB node, `Stamen colour`, in
  the `Gum flowers` material. Keep the sprays instanced.
- `tree.json` records the plan (DBH, height, spread, form, staked, bole,
  stems, crown base, lift above the clearance, lean, scaffolds, pruning,
  bloom, colour), counts of nodes, tips, sprays, flowering sprays, gumnut
  clusters and wood vertices, and, measured on the placed geometry, the
  lowest leaf, flower, fruit or sprout (`leaves_over_walk`,
  `leaves_over_parking`, `leaves_over_travel`) and the lowest wood the
  clearance holds, outside the tree well and off its axis
  (`wood_over_walk`, `wood_over_parking`,
  `wood_over_travel`; null where there is none), the tree well's half
  sizes (`well`), and the foliage's spread and top, in metres; and whether
  the `fruit` view's cluster is in sun. The `foliage` and `fruit`
  close-ups are framed by casting rays through the built scene: a clear
  sight line, and a spray or cluster in sun when the crown has one.

## Images

`seeds.jpg` (front views of seeds 1 to 10) and `lineup.jpg` (the same ten
seeds at one scale) show **round 4**, not this code. Changed since, and not
yet rendered:

- crown width grows with DBH: from about 25 cm DBH a crown is as wide as
  tall or wider (round 4's mid-size trees were narrow);
- tree wells are drawn from the street tree list's plot sizes (most are
  3 × 3 ft); the root flare may overrun the well, but only wood whose axis
  stands over the well is exempt from the clearance, and the bole and low
  scaffolds are steered to stay over it;
- forks: the collar ring and fork swell are gone; a side limb flares
  smoothly out of its parent and carries the parent's bark across the union;
  the test now checks every union on the built surface (it failed on
  round 4's rings);
- twigs end at the shoot radius, not as blunt stubs;
- bark rebuilt as short fibrous plates with cross-checks, grey-brown with
  orange-brown flakes and no pale blotches; old gumnuts darker and varied.
  The bark and gumnut materials compile in Blender, but no render shows them.

## References

- Euclid, *Corymbia ficifolia*:
  https://keys.lucidcentral.com/euclid/pdf/entities/corymbia_ficifolia.pdf
- UF/IFAS fact sheet ST-239: https://edis.ifas.ufl.edu/publication/ST239
- SelecTree: https://selectree.calpoly.edu/tree-detail/corymbia-ficifolia
- San Francisco Street Tree List (DataSF `tkzw-k3nq`): sizes, DBH and
  plot sizes.

## Known gaps

- Round 5 was seen only in a quick render of seeds 3 and 4: crown width,
  gumnuts, wells and fork unions still need a ten-seed render and a look
  against dated photos.
- Bark reads close up as a regular tile mosaic: flat pale grey cells with
  even black outlines and flat orange fills, little fibre or cross-checking.
  Real bark is darker, fibrous and irregularly checked.
- Seed 3 is still a round ball on a single bole (6.6 m wide by 7 m tall).
- Noodle wood: the bend limit scales with radius, so thin limbs can still
  curl into smooth hooks (up to 149° on seed 2 in round 4).
- Paving has no heave around older trees (seed 4).
- Seed 6's bare scaffold outside the crown was not re-checked; on the
  plans, seed 4 has scaffold up to 0.5 m outside the crown envelope at
  6 m, and seed 10 up to 1.4 m low down.
- Foliage and fruit close-ups render dark.
