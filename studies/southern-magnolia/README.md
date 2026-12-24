# Generative southern magnolia

Each seed grows one southern magnolia (*Magnolia grandiflora*) as an
editable Blender scene, in the form it takes on San Francisco streets: a
grey-brown trunk in a sidewalk tree well, cleared to head height. Young
trees carry an upright-ovate crown on a leader that runs up through it;
most from about 20 cm fork low into a few stout limbs under a dome of
separate leaf masses. About one in seven is the narrow, upright,
small-leaved cultivar 'Little Gem'. The seed sets the trunk diameter, and
with it height and spread, the form and cultivar, the crown's outline,
its open windows and clumping, the lean, one-sided pruning, the season
(buds, flowers or cones), leaf size and how early the bark turns scaly.

How it grows (`growth.py`, NumPy only):

- **Size.** Unless `--dbh` is given, the seed draws a diameter at breast
  height from San Francisco's street magnolias (DataSF Street Tree List,
  p10/25/50/75/90 = 3/3/4/8/13 in): half are young trees of 10 cm or less.
  Height and crown width follow with urban allometry and seeded scatter:
  a young crown deeper than it is wide, an older one, widest low, whose
  leaves spread about 0.75-0.95 times the tree's height (urban M.
  grandiflora, mean width to height 0.73) and at most about 1.3 times
  the crown's depth. 'Little Gem' (drawn from its own stream, 15 %) stays
  under about 8 m, half as wide as tall, with leaves a quarter smaller.
  Trees under 11 cm stand between two nursery stakes, tied with sagging
  straps.
- **Frame.** A trunk with sweep and lean, tapering from breast height to
  the crown. Young trees keep a leader carrying 4-10 scaffold limbs that
  spiral up the lower crown and curve upward, the leader running on as
  the topmost. From about 20 cm most trees have forked low, at 1.5-2.5 m,
  into three to five stout limbs that ascend and spread out to the
  crown's edge, each dividing once or twice; a big tree that kept its
  leader has four to six such scaffolds. Limbs over the sidewalk and
  street are trained up out of the clearance space, and end inside the
  crown. Shoots grow from the limbs, not straight off the trunk, and in
  a big crown not off the limbs' inner, lower part. The cleared trunk
  carries none to two small, nearly closed pruning wounds.
- **Crown.** Space colonization (Runions et al. 2007) grows shoots from
  the limbs toward attraction points that fill a lumpy outline: about
  half in flattened pads that make the outline billow, the rest filling
  the crown, with one to three small windows. A big crown is the leaf
  masses its limbs carry: most of its foliage in a mass over each limb's
  end, little in the lower middle, so limbs show in the dark gaps
  between masses, and its underside follows the masses, not a ceiling. It is nearly opaque, as street magnolias
  are: leaf area about 5 times the footprint, a few per cent sky seen
  through it (`measure.py`, held by the tests). A young crown hangs to
  just above the cleared trunk; a forked tree's starts a metre or so over
  its fork, so the limbs show beneath, and its skirt sags toward the rim,
  down to San Francisco's clearance: 8 ft over all the sidewalk's
  concrete, kerb side of the trunk included, 14 ft over the travel lane;
  over the tree well itself and the property side it hangs as low as that
  tree's pruning left it, along an uneven cut. Shoots that
  grew into that space are cut back to the lateral they came from, wood
  and leaves alike (held by the tests).
- **Radii.** Pipe model, with the exponent solved so the trunk matches the
  seed's diameter at breast height.

`leaves.py` places leaves in a loose pseudo-whorl at each shoot tip (the
current flush) and sparser older flushes on the two years of wood behind
it, as many per shoot as bring the crown to its leaf area; 13-20 cm long,
upper faces turned up and out of the crown, so from the side it reads
glossy green; the rust undersides show in patches where wind has turned
a few shoots' leaves over, and a little on new growth; old leaves droop.
Leaves in the
clearance space are pruned. Twelve modelled leaf prototypes are instanced by geometry nodes.
`flowers.py` adds buds, cups, open flowers or seed cones to a share of
shoot tips by season (`--bloom`, default 3 % at the peak; 0 for none).
`wood.py` makes the tubes: collars where branches leave their parent,
limbs rising out of the trunk, buttress lobes over short surface roots,
pointed terminal buds.

All materials are procedural (`surface.py`): grey-brown bark, smooth with
lenticels on young wood and breaking with girth into small thin scales
lifted at their lower edges, with short shallow fissures and lichen;
leaves glossy dark green above and rust-felted below, young flush paler,
a few yellowing; thick waxy creamy tepals in a bowl round a green cone
and a ring of tan stamens; knobbly rust-felted seed cones, some split
open on scarlet seeds;
weathered stakes; a concrete sidewalk with a mulched tree well.

## Run

Use Python 3.13 with bpy 5.2.4 and NumPy 2.5.5 (the environment of the
Monterey cypress study). Blender runs as a separate offline tool. From this
folder, with the repository machine lock configured:

```sh
python -B -m unittest test_growth      # structure, size, density and colour
node ../../tools/machine-lock.mjs run --name=magnolia --budget-min=<minutes> -- python -B -u render.py 7 "$WK_SCRATCH/magnolia-7" --views front side trunk bark foliage lineup
```

Change 7 to any nonnegative integer; the output directory must be new.
`--dbh 25` fixes the trunk diameter in cm, `--bloom 0` leaves the tree out
of flower. Omit `--views` to save the scene without rendering. Defaults are
1600 pixels wide and 96 samples on the GPU (`--device CPU` otherwise).

- `Magnolia.blend` is the editable scene, seed and diameter stored on the
  scene. Collections: wood, leaves and flowers (instanced from the excluded
  prototype collections; keep them instanced), ground (with any stakes),
  and a 1.75 m scale figure shown only in the lineup view.
- `tree.json` records the seed, form, diameter, height, crown width,
  clear trunk, lowest leaf, fork, limb count, season, whether staked, and
  node, shoot, leaf and flower counts.
- `lineup` is orthographic at one fixed scale (16 m of height) for
  comparing seeds; the other views frame the specimen.

For review rounds, `dev/` holds the scripts: `batch.sh ROUND FIRST LAST
[render args]` renders a run of seeds in one lock take, `sheets.sh ROUND`
makes contact sheets, `fetch_refs.sh` fetches the reference photos and
`compare.sh ROUND` sets renders beside them. All output stays in scratch.
They read these variables:

- `WK_PYTHON`: a Python 3.13 with the bpy and NumPy versions above.
- `WK_SCRATCH`: the scratch folder; output goes in `trees/southern-magnolia/`.
- `WK_MACHINE_LOCK`: the machine lock file shared by every heavy job.
- `WK_LABEL_FONT`: a `.ttf` font file for the labels on sheets and comparisons.

## Review

`seeds.jpg` shows seeds 1 to 10 in order, `lineup.jpg` the same seeds at
one scale, and `closeups.jpg` their trunks and foliage. They were rendered
from this code.

The generator went through five review rounds. Each round was judged by an
independent reviewer working as a botanist and urban arborist, who measured
the .blend files against the floras, urban crown data and the city's tree
inventory (DBH 3/3/4/8/13 in at p10/25/50/75/90). The reviewer accepted
round 4 as *M. grandiflora*, with two defects to fix: young trees leafy
below 8 ft over the concrete by the kerb, and big crowns too wide. Round 5
fixes both, with tests, and the reviewer measured clearance and crown
proportions on its geometry before it landed. Known gaps, left for later:
big crowns are too solid, with too few windows and limbs showing; 'Little
Gem' is too sparse on a bare trunk; seed cones are too smooth; bark close
up reads as plates rather than fine scales; a shoot whose leaves are all
pruned for clearance is left as a bare wand; the clearance test checks
only each leaf's base and tip.

## References

Studied photographs (reference only; nothing from them is in the code or
the materials). San Francisco street and park trees on iNaturalist:
[decurrent crown, Chenery St](https://www.inaturalist.org/observations/370661713),
[rounded crown, 33rd Ave](https://www.inaturalist.org/observations/401677225),
[young leader form, Octavia St](https://www.inaturalist.org/observations/344446403),
[young street tree, Murray St](https://www.inaturalist.org/observations/347964556),
[decurrent limbs, Page St](https://www.inaturalist.org/observations/38408037),
[broad crown, 19th St](https://www.inaturalist.org/observations/377060607),
[old tree, Portsmouth Square](https://www.inaturalist.org/observations/268981224),
[trunk in a tree well, Frida Kahlo Way](https://www.inaturalist.org/observations/314239261),
[trunk bark, 17th St](https://www.inaturalist.org/observations/48870048),
[bark scales and lichen, SF State](https://www.inaturalist.org/observations/309051282),
[fork and bark, Mission Dolores](https://www.inaturalist.org/observations/43016303),
[limbs from below, SF State](https://www.inaturalist.org/observations/249776303),
[foliage with rust undersides, Francisco St](https://www.inaturalist.org/observations/381879757),
[shoot whorl, West Sunset](https://www.inaturalist.org/observations/201646116),
[foliage from below, Sacramento St](https://www.inaturalist.org/observations/326116606).
Research-grade observations for flowers, buds and cones:
[open flower](https://www.inaturalist.org/observations/349863671),
[bud](https://www.inaturalist.org/observations/77259359),
[seed cone](https://www.inaturalist.org/observations/93198693).
Size ranges come from San Francisco's Street Tree List (DataSF tkzw-k3nq);
the habit from the University of Florida IFAS fact sheet ENH-530, and the
clearance heights from San Francisco Public Works' street tree rules.
